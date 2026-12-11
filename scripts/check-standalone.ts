/** 认证与安装回归：只调用处理器 / 配置模块，不启动应用、不监听端口、不访问真实上游。 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes, scryptSync } from 'node:crypto'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-auth-check-'))
for (const k of Object.keys(process.env)) if (/^(DATA_DIR|PORT|POPX_MODE|STANDALONE_PASSWORD|OIDC_|POPX_CONFIG_|POPX_SOURCE_|POPX_LLM_CHANNEL|POPX_MEDIA_CHANNEL|LLM_|POPX_API_|POPX_GENERATION_API_KEY)/.test(k)) delete process.env[k]
process.env.DATA_DIR = dir
process.env.POPX_SOURCE_CONFIG_KEY = 'mock-config-encryption-only'
const { config } = await import('../src/config.ts')
const { db, users, sessions } = await import('../src/db/index.ts')
const { handleSetup, SETUP_LOGIN_REDIRECT } = await import('../src/setup/index.ts')
const { standaloneLogin } = await import('../src/auth/standalone.ts')
const { saveInstanceConfig, loadInstanceConfig } = await import('../src/setup/state.ts')
const { defaultHost, oidcConfigured } = await import('../src/mode.ts')
const { credentialsRoute } = await import('../src/auth/credentials-route.ts')
const { createOwnerAccount, isValidPassword, MIN_PASSWORD_LENGTH, PASSWORD_PATTERN, PASSWORD_RULE } = await import('../src/setup/single.ts')
const { hasOwnerCredential, ownerCredential, setOwnerCredential } = await import('../src/db/users-ext.ts')

type Result = { status: number; headers: Record<string, string>; body: string }
function exchange(path: string, method = 'GET', body: unknown = {}, contentType = 'application/json') {
  const out: Result = { status: 200, headers: {}, body: '' }
  const req = { url: path, method, headers: { 'content-type': contentType } } as IncomingMessage
  const res = {
    setHeader(k: string, v: string) { out.headers[k.toLowerCase()] = String(v) },
    writeHead(status: number, headers: Record<string, string> = {}) { out.status = status; Object.assign(out.headers, headers) },
    end(value = '') { out.body = String(value) },
  } as unknown as ServerResponse
  const readJson = async <T>(): Promise<T> => body as T
  const json = (_res: ServerResponse, data: unknown, status = 200) => { out.status = status; out.body = JSON.stringify(data) }
  const url = new URL(path, 'http://localhost')
  return { req, res, url, path: url.pathname, method, readJson, json, out }
}
const attempts = new Map<string, number>()
async function login(path: string, body: Record<string, unknown> = {}, hasUser = false, ip = 'mock') {
  const c = exchange(path, path === '/login' && Object.keys(body).length ? 'POST' : 'GET', body)
  await standaloneLogin({ ...c, hasUser, clientIp: ip,
    limited: (k, max) => { const n = (attempts.get(k) ?? 0) + 1; attempts.set(k, n); return n > max },
    setSession: sid => 'pop_sid=' + sid + '; HttpOnly; SameSite=Lax', readForm: async () => new URLSearchParams(),
  })
  return c.out
}
function freshConfig(expectedSecret: string) {
  // 子进程只加载配置，验证“重启后”磁盘配置生效，绝不 import server.ts。
  const code = "import assert from 'node:assert/strict'; const {config}=await import('./src/config.ts'); const {oidcConfigured}=await import('./src/mode.ts'); assert.equal(config.mode,'multi'); assert.equal(config.loginReady,true); assert.equal(oidcConfigured(),true); assert.equal(config.oidc.clientSecret,process.env.MOCK_EXPECT_SECRET); console.log('config-ok')"
  assert.match(execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: new URL('..', import.meta.url), env: { ...process.env, MOCK_EXPECT_SECRET: expectedSecret }, encoding: 'utf8' }), /config-ok/)
}
try {
  assert.equal(defaultHost(), '0.0.0.0')
  assert.equal(config.port, 3000)
  const form = exchange('/setup')
  await handleSetup(form)
  assert.equal(form.out.status, 200)
  assert.equal(form.out.headers['set-cookie'], undefined)
  assert.equal(MIN_PASSWORD_LENGTH, 4)
  assert.ok(form.out.body.includes(PASSWORD_RULE), '安装页显示完整密码规则')
  assert.ok(!form.out.body.includes('至少 12 位'), '不保留旧提示')
  const inputs = [...form.out.body.matchAll(/<input\b[^>]*name="(?:password|passwordConfirm)"[^>]*>/g)]
  assert.equal(inputs.length, 2)
  const browserPatterns = inputs.map(([input]) => {
    assert.ok(input.includes('minlength="4"'), '密码和确认密码均允许四位')
    const pattern = /\bpattern="([^"]+)"/.exec(input)?.[1]
    assert.equal(pattern, PASSWORD_PATTERN, '前后端使用同一规则')
    return new RegExp('^(?:' + pattern + ')$', 'v')
  })
  const validPasswords = ['A1!a', 'Z0!!', 'A_12', 'A1 !', 'B2!longASCII', 'Q9[]', 'M2{~']
  const invalidPasswords = ['', 'A1!', 'a1!a', '11!A', '!1Ab', 'Abcd', 'Ab12', 'Ab!?', 'A1 a', 'A1!中', 'A1!é', 'Ａ1!a', 'A１!a', 'A1！a', 'A1!😀', 'A1!a\n', 'A1!a\r', 'A1!\t', 'A1!\0', 'A1!\x7f']
  for (const [values, expected] of [[validPasswords, true], [invalidPasswords, false]] as const) {
    for (const value of values) {
      assert.equal(isValidPassword(value), expected, '服务端规则校验')
      for (const pattern of browserPatterns) {
        const match = pattern.exec(value)
        assert.equal(Boolean(match && match[0].length === value.length), expected, '浏览器 pattern 完整匹配与服务端一致')
      }
      if (!expected) await assert.rejects(createOwnerAccount('mock_owner', value), error => error instanceof Error && error.message === PASSWORD_RULE)
    }
  }
  assert.equal(hasOwnerCredential(), false, '不合规密码不会写入所有者凭据')
  const rejected = exchange('/setup/single', 'POST', { username: 'mock_owner', password: 'a1!a' })
  const originalError = console.error
  try {
    console.error = () => {} // 预期的 422 不打印堆栈；不影响其他回归输出。
    await handleSetup(rejected)
  } finally { console.error = originalError }
  assert.equal(rejected.out.status, 422, '直接调用安装接口也不能绕过密码规则')
  assert.equal(JSON.parse(rejected.out.body).error, PASSWORD_RULE)
  assert.equal(hasOwnerCredential(), false)
  assert.equal(loadInstanceConfig().initialized, false)
  const wrongType = exchange('/setup/single', 'POST', {}, 'text/plain')
  await handleSetup(wrongType)
  assert.equal(wrongType.out.status, 415)
  const password = 'A1!a' // 仅临时测试账号：验证四位边界。
  const setup = exchange('/setup/single', 'POST', { username: 'mock_owner', password })
  await handleSetup(setup)
  assert.equal(setup.out.status, 200)
  assert.equal(JSON.parse(setup.out.body).redirect, SETUP_LOGIN_REDIRECT)
  const loginUrl = new URL(SETUP_LOGIN_REDIRECT, 'http://localhost')
  const next = loginUrl.searchParams.get('returnTo')!
  assert.equal(next, '/canvas?admin=1&tab=keys&firstSetup=1', '安装完成先登录，再进入真实的 AI 渠道页面')
  assert.equal(users.get('local:owner')?.role, 'owner')
  const locked = exchange('/setup/multi', 'POST', {})
  await handleSetup(locked)
  assert.equal(locked.out.status, 409)
  const home = await login('/')
  const accountHistory = await login('/shop?back=admin')
  assert.equal(accountHistory.status, 302, '账户明细按页面进行登录保护')
  assert.equal(accountHistory.headers.location, '/login?returnTo=%2Fshop%3Fback%3Dadmin', '登录后保留后台账户明细入口')
  assert.equal(home.status, 302)
  assert.match(home.headers.location!, /^\/login\?/)
  assert.equal(home.headers['set-cookie'], undefined)
  const bad = await login('/login', { username: 'mock_owner', password: 'wrong' })
  assert.equal(bad.status, 401)
  assert.equal((await login('/login', { username: 'unknown', password: 'wrong' })).body, bad.body)
  const good = await login('/login', { username: 'mock_owner', password, returnTo: '//evil.example' })
  assert.equal(good.status, 200)
  assert.equal(JSON.parse(good.body).redirect, '/')
  const sid = /^pop_sid=([^;]+)/.exec(good.headers['set-cookie']!)![1]!
  assert.equal(sessions.user(sid)?.sub, 'local:owner')
  assert.match(good.headers['set-cookie']!, /HttpOnly; SameSite=Lax/)
  for (const target of ['//evil.example', '/\\evil.example']) assert.equal((await login('/login?returnTo=' + encodeURIComponent(target), {}, true)).headers.location, '/')
  assert.equal((await login('/login?returnTo=/project', {}, true)).headers.location, '/project')
  assert.equal((await login('/login', { username:'mock_owner', password, returnTo:next }, false, 'onboarding')).status, 200)
  assert.equal(JSON.parse((await login('/login', { username:'mock_owner', password, returnTo:next }, false, 'onboarding')).body).redirect, next, '登录保留首次配置入口')
  let last = 0
  for (let i = 0; i < 11; i++) last = (await login('/login', { username: 'mock_owner', password: 'wrong' }, false, 'limited')).status
  assert.equal(last, 429)
  // 仅临时数据库：模拟旧版本保存的、不满足新建规则的密码，升级不能锁住原所有者。
  const previousHash = ownerCredential('mock_owner')!.passwordHash
  const legacyPassword = 'legacy-password-2026'
  const salt = randomBytes(32)
  const params = { N: 16384, r: 8, p: 1, keylen: 64 }
  const hash = scryptSync(legacyPassword, salt, params.keylen, params)
  try {
    setOwnerCredential('mock_owner', JSON.stringify({ hash: hash.toString('base64'), salt: salt.toString('base64'), params }))
    assert.equal(isValidPassword(legacyPassword), false)
    assert.equal((await login('/login', { username: 'mock_owner', password: legacyPassword }, false, 'legacy')).status, 200, '旧密码仍按原哈希登录，不应用新建规则')
  } finally { setOwnerCredential('mock_owner', previousHash) }
  const read = exchange('/api/admin/credentials')
  await credentialsRoute({ ...read, me: null, viaToken: false })
  assert.equal(read.out.status, 401)
  const owner = users.get('local:owner')!
  const token = exchange('/api/admin/credentials')
  await credentialsRoute({ ...token, me: owner, viaToken: true })
  assert.equal(token.out.status, 403)
  process.env.LLM_API_KEY = 'mock-environment-key-only'
  const put = exchange('/api/admin/credentials', 'PUT', { kind: 'llm', key: 'mock-other-key' })
  await credentialsRoute({ ...put, me: owner, viaToken: false })
  assert.equal(put.out.status, 409)
  assert.ok(!put.out.body.includes(process.env.LLM_API_KEY))
  delete process.env.LLM_API_KEY
  const secret = 'mock-oidc-secret-at-least-16'
  saveInstanceConfig({ initialized: true, mode: 'multi', createdAt: Date.now(), oidc: {
    issuer: 'https://oidc.example.invalid', clientId: 'mock-id', clientSecret: secret,
    redirectUri: 'https://local.example.invalid/oauth/callback', scope: 'openid profile',
  } })
  assert.equal(config.mode, 'multi')
  assert.equal(config.loginReady, true)
  assert.equal(oidcConfigured(), true)
  assert.equal(config.oidc.clientSecret, secret)
  assert.ok(!readFileSync(join(dir, 'instance.json'), 'utf8').includes(secret))
  assert.equal(statSync(join(dir, 'instance.json')).mode & 0o777, 0o600)
  freshConfig(secret)
  process.env.OIDC_CLIENT_SECRET = 'mock-environment-oidc-secret'
  freshConfig(process.env.OIDC_CLIENT_SECRET)
  delete process.env.OIDC_CLIENT_SECRET
  process.env.POPX_SOURCE_CONFIG_KEY = 'mock-wrong-encryption-key'
  assert.equal(loadInstanceConfig().initialized, true)
  assert.equal(config.loginReady, false)
  writeFileSync(join(dir, 'instance.json'), '{broken-json', { mode: 0o600 })
  assert.equal(loadInstanceConfig().initialized, true, '坏文件不能重新开放安装入口')
  assert.equal(config.mode, 'multi')
  assert.equal(config.loginReady, false)
  console.log('✓ 安装、前后端密码规则、四位边界、旧密码登录兼容、权限、限频、OIDC 持久化与重读回归通过（未启动应用）')
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
