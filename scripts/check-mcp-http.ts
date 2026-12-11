/**
 * 连接你的 AI —— /connect 授权流程 + /mcp 地基（2026-10-11，P0）。真起一份服务（临时库），不联网、不花钱：
 *
 * 授权：发起 → 没登录跳登录 → 同意页 → 来源不对 403 / csrf 不对拒 → 允许出码 → 错的 PKCE 计次 → 对的换到授权 → 重用拒
 *       → 错 5 次锁 → 过期拒；授权和令牌互不吊销；令牌不能列授权；撤销后 /mcp 401。
 * /mcp：没授权 401（带 WWW-Authenticate）、GET 405、新版协议探测 400、坏 Origin 403、initialize / 通知 202 / tools/list / 四件工具。
 * 工具回调的权限闸：签名头只放范围里的路由，令牌管理、改每日上限 403；授权原文打到别的路由 401。
 * 安装脚本：start 打出链接 → 用户允许 → finish 用假 claude 写配置，授权原文不出现在输出里。
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'

const dir = mkdtempSync('/tmp/popxtv-mcp-')
const port = await new Promise<number>((ok) => { const s = createServer().listen(0, () => { const p = (s.address() as any).port; s.close(() => ok(p)) }) })
const SECRET = randomBytes(24).toString('base64url')
process.env.DATA_DIR = dir
const { users, films, sessions, tokens, db } = await import('../src/db/index.ts')
users.upsert({ sub: 'mcp-owner', username: 'mcpowner', name: '连接测试', picture: '' }, 'owner')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
const film = films.create({ title: '雨夜', ownerSub: 'mcp-owner' })
const cookie = 'pop_sid=' + sessions.create('mcp-owner')
db.close()

const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
  env: { ...process.env, DATA_DIR: dir, HOST: '127.0.0.1', PORT: String(port), POPX_SIGNING_SECRET: SECRET, HTTPS_PROXY: '', HTTP_PROXY: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
server.stdout.on('data', (x) => { log += x }); server.stderr.on('data', (x) => { log += x })
const base = `http://127.0.0.1:${port}`
const req = async (method: string, path: string, o: { body?: unknown; form?: Record<string, string>; headers?: Record<string, string> } = {}) => {
  const headers: Record<string, string> = { ...(o.headers ?? {}) }
  let body: string | undefined
  if (o.form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(o.form).toString() }
  else if (o.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(o.body) }
  const r = await fetch(base + path, { method, headers, body, redirect: 'manual' })
  const text = await r.text()
  let json: any = null; try { json = JSON.parse(text) } catch { /* html / text */ }
  return { status: r.status, text, json, headers: r.headers }
}
const pkce = () => { const verifier = randomBytes(32).toString('base64url'); return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') } }
const start = async (client = '测试AI') => { const p = pkce(); const r = await req('POST', '/connect/start', { body: { client, code_challenge: p.challenge, code_challenge_method: 'S256' } }); assert.equal(r.status, 200, r.text); return { ...p, id: r.json.request_id as string, url: r.json.url as string } }
const csrfOf = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)![1]!
const approve = async (id: string) => {
  const page = await req('GET', '/connect/' + id, { headers: { cookie } })
  const r = await req('POST', '/connect/' + id + '/decision', { headers: { cookie, origin: base }, form: { csrf: csrfOf(page.text), decision: 'allow' } })
  assert.equal(r.status, 200, r.text)
  return /([0-9A-Z]{4}-[0-9A-Z]{4})/.exec(r.text)![1]!
}
const mcp = (cred: string, msg: unknown, headers: Record<string, string> = {}) =>
  req('POST', '/mcp', { body: msg, headers: { authorization: 'Bearer ' + cred, accept: 'application/json, text/event-stream', ...headers } })

try {
  for (let i = 0; i < 150; i++) { try { await fetch(base + '/api/release'); break } catch { await delay(200) } }

  /* ── 授权流程 ── */
  const a = await start()
  assert.match(a.url, new RegExp('^' + base + '/connect/'))
  const anon = await req('GET', '/connect/' + a.id)
  assert.equal(anon.status, 302)
  assert.match(String(anon.headers.get('location')), /^\/oauth\/login\?returnTo=%2Fconnect%2F/)
  const consent = await req('GET', '/connect/' + a.id, { headers: { cookie } })
  assert.equal(consent.status, 200)
  assert.match(consent.text, /测试AI/); assert.match(consent.text, /出图出片/); assert.match(consent.text, /连接测试/)
  assert.equal(consent.headers.get('x-frame-options'), 'DENY')
  const noOrigin = await req('POST', '/connect/' + a.id + '/decision', { headers: { cookie }, form: { csrf: csrfOf(consent.text), decision: 'allow' } })
  assert.equal(noOrigin.status, 403, 'Cross-site / origin-less form posts are refused')
  const crossSite = await req('POST', '/connect/' + a.id + '/decision', { headers: { cookie, origin: 'null', 'sec-fetch-site': 'cross-site' }, form: { csrf: csrfOf(consent.text), decision: 'allow' } })
  assert.equal(crossSite.status, 403)
  // 真浏览器：同意页 no-referrer，表单提交的 Origin 是 "null"，靠 Sec-Fetch-Site 认出是同站（这里用错的 csrf，只验过了来源这一关）
  const realBrowser = await req('POST', '/connect/' + a.id + '/decision', { headers: { cookie, origin: 'null', 'sec-fetch-site': 'same-origin' }, form: { csrf: 'y'.repeat(22), decision: 'allow' } })
  assert.equal(realBrowser.status, 400, 'Same-origin browser submit passes the origin gate (then fails on the bad csrf)')
  const badCsrf = await req('POST', '/connect/' + a.id + '/decision', { headers: { cookie, origin: base }, form: { csrf: 'x'.repeat(22), decision: 'allow' } })
  assert.equal(badCsrf.status, 400)
  const code = await approve(a.id)
  const wrong = await req('POST', '/connect/token', { body: { request_id: a.id, code, code_verifier: pkce().verifier } })
  assert.equal(wrong.status, 400); assert.match(wrong.json.error, /码不对/)
  const got = await req('POST', '/connect/token', { body: { request_id: a.id, code: code.toLowerCase(), code_verifier: a.verifier } })
  assert.equal(got.status, 200, got.text)
  const cred = got.json.credential as string
  assert.match(cred, /^popxmcp_/); assert.equal(got.json.mcp_url, base + '/mcp'); assert.equal(got.json.scopes.length, 6)
  const reuse = await req('POST', '/connect/token', { body: { request_id: a.id, code, code_verifier: a.verifier } })
  assert.equal(reuse.status, 400, 'Single use')
  const b = await start(); const codeB = await approve(b.id)
  for (let i = 0; i < 5; i++) await req('POST', '/connect/token', { body: { request_id: b.id, code: 'AAAA-AAAA', code_verifier: b.verifier } })
  const locked = await req('POST', '/connect/token', { body: { request_id: b.id, code: codeB, code_verifier: b.verifier } })
  assert.match(locked.json.error, /锁定/, 'Five wrong tries lock the request')
  const c = await start(); const codeC = await approve(c.id)
  const raw = new DatabaseSync(join(dir, 'popxtv.db')); raw.prepare('UPDATE agent_grant_requests SET expiresAt=? WHERE id=?').run(Date.now() - 1, c.id); raw.close()
  assert.match((await req('POST', '/connect/token', { body: { request_id: c.id, code: codeC, code_verifier: c.verifier } })).json.error, /过期/)

  /* ── /mcp ── */
  assert.equal((await req('POST', '/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status, 401)
  const unauth = await mcp('popxmcp_nope', { jsonrpc: '2.0', id: 1, method: 'ping' })
  assert.equal(unauth.status, 401); assert.match(String(unauth.headers.get('www-authenticate')), /invalid_token/)
  assert.equal((await req('GET', '/mcp', { headers: { authorization: 'Bearer ' + cred } })).status, 405)
  assert.equal((await mcp(cred, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'mcp-protocol-version': '2026-07-28' })).status, 400, 'New-version probe falls back')
  assert.equal((await mcp(cred, { jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'https://evil.example' })).status, 403)
  const init = await mcp(cred, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } })
  assert.equal(init.json.result.protocolVersion, '2025-06-18'); assert.equal(init.json.result.serverInfo.name, 'popxtv')
  assert.ok(init.json.result.instructions.length > 50 && init.json.result.instructions.length <= 2048)
  assert.equal((await mcp(cred, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202)
  const list = await mcp(cred, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
  const toolNames: string[] = list.json.result.tools.map((t: any) => t.name)
  for (const n of ['account_user', 'doctor', 'get_capabilities', 'list_projects']) assert.ok(toolNames.includes(n), n)
  for (const t of list.json.result.tools) assert.ok(t.description.length > 10 && t.description.length <= 2048, t.name)
  const call = async (name: string, args: unknown = {}) => (await mcp(cred, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } })).json.result
  const acct = await call('account_user'); assert.ok(!acct.isError, acct.content[0].text); assert.equal(acct.structuredContent.username, 'mcpowner')
  const doc = await call('doctor'); assert.equal(doc.structuredContent.connection.client, '测试AI')
  const projs = await call('list_projects', { name: '雨' }); assert.equal(projs.structuredContent.items[0].id, film.id); assert.equal(projs.structuredContent.total, 1)
  const caps = await call('get_capabilities')
  for (const c of caps.structuredContent.categories) {
    for (const n of c.tools) assert.ok(toolNames.includes(n), 'Listed as live but missing: ' + n)
    for (const n of c.comingSoon) assert.ok(!toolNames.includes(n), 'Listed as coming but live: ' + n)
  }
  assert.equal((await mcp(cred, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } })).json.error.code, -32602)

  /* ── 工具回调的权限闸 ── */
  const grantId = got.json.grant_id as string
  const ts = Date.now()
  const sig = grantId + '.' + ts + '.' + createHmac('sha256', SECRET).update('dispatch\n' + grantId + '\n' + ts).digest('base64url')
  assert.equal((await req('GET', '/api/me', { headers: { 'x-popx-dispatch': sig } })).status, 200)
  assert.equal((await req('GET', '/api/tokens', { headers: { 'x-popx-dispatch': sig } })).status, 403, 'Token management is never reachable')
  assert.equal((await req('PATCH', '/api/me', { headers: { 'x-popx-dispatch': sig }, body: { dailyCap: 0 } })).status, 403, 'Cannot lift the daily cap')
  assert.equal((await req('DELETE', '/api/films/' + film.id, { headers: { 'x-popx-dispatch': sig } })).status, 403, 'Routes outside the table are refused (deleting a film is not a tool)')
  assert.equal((await req('GET', '/api/me', { headers: { 'x-popx-dispatch': grantId + '.' + ts + '.forged' } })).status, 401)
  assert.equal((await req('GET', '/api/me', { headers: { authorization: 'Bearer ' + cred } })).status, 401, 'Grants only work on /mcp')

  /* ── 令牌和授权互不影响；令牌不能管授权；撤销 ── */
  const tok = await req('POST', '/api/tokens', { headers: { cookie } })
  assert.equal(tok.status, 201)
  assert.ok(!(await call('account_user')).isError, 'Issuing a token does not cut connected AIs')
  assert.equal((await req('GET', '/api/agent-grants', { headers: { authorization: 'Bearer ' + tok.json.token } })).status, 403)
  const grants = await req('GET', '/api/agent-grants', { headers: { cookie } })
  assert.equal(grants.json.length, 1); assert.equal(grants.json[0].client, '测试AI'); assert.ok(!JSON.stringify(grants.json).includes(cred))
  assert.equal((await req('DELETE', '/api/agent-grants/' + grantId, { headers: { cookie } })).status, 200)
  assert.equal((await mcp(cred, { jsonrpc: '2.0', id: 5, method: 'ping' })).status, 401, 'Revoked grant is cut off at once')
  assert.equal((await req('GET', '/api/me', { headers: { authorization: 'Bearer ' + tok.json.token } })).status, 200, 'Revoking a grant leaves the token alone')

  /* ── 安装脚本：start → 允许 → finish，假 claude 记参数，授权原文不出现在输出里 ── */
  const inst = await req('GET', '/connect/install.mjs')
  assert.match(inst.text, new RegExp(base.replace(/[.]/g, '\\.')))
  const work = mkdtempSync('/tmp/popxtv-mcp-inst-')
  writeFileSync(join(work, 'connect.mjs'), inst.text)
  const fakeLog = join(work, 'claude.log')
  writeFileSync(join(work, 'claude'), '#!/bin/sh\necho "$@" >> ' + fakeLog + '\nexit 0\n'); chmodSync(join(work, 'claude'), 0o755)
  const env = { ...process.env, POPXTV_CONFIG_DIR: join(work, 'cfg'), PATH: work + ':' + process.env.PATH }
  const s1 = spawnSync(process.execPath, [join(work, 'connect.mjs'), 'start', '--client', 'Claude Code'], { env, encoding: 'utf8' })
  assert.equal(s1.status, 0, s1.stderr)
  const link = /(http:\/\/127\.0\.0\.1:\d+\/connect\/[A-Za-z0-9_-]+)/.exec(s1.stdout)![1]!
  const instCode = await approve(link.split('/connect/')[1]!)
  const s2 = spawnSync(process.execPath, [join(work, 'connect.mjs'), 'finish', '--code', instCode], { env, encoding: 'utf8' })
  assert.equal(s2.status, 0, s2.stderr)
  assert.match(s2.stdout, new RegExp('已连上 PopxTV（' + toolNames.length + ' 件工具'))
  assert.ok(!/popxmcp_/.test(s2.stdout + s2.stderr), 'The credential is never printed')
  const argv = readFileSync(fakeLog, 'utf8')
  assert.match(argv, /mcp add --transport http --scope user popxtv http:\/\/127\.0\.0\.1:\d+\/mcp --header Authorization: Bearer popxmcp_/)
  // finish 顺手装插件：本地目录当市场，再装 popxtv@popxtv
  assert.match(argv, /plugin marketplace add \S+\/marketplace --scope user/); assert.match(argv, /plugin install popxtv@popxtv --scope user/)
  assert.match(s2.stdout, /插件 popxtv 也装好了/)
  const mk = JSON.parse(readFileSync(join(work, 'cfg', 'marketplace', '.claude-plugin', 'marketplace.json'), 'utf8'))
  assert.equal(mk.plugins[0].source, './plugins/popxtv')

  /* ── 插件包：四条 Skill、站点地址已换好、不带任何凭据 ── */
  const pj = (await req('GET', '/connect/plugin.json')).json
  const paths: string[] = pj.files.map((f: any) => f.path)
  for (const sk of ['popxtv-connect', 'popxtv-to-treatment', 'popxtv-blender-live-action', 'music-driven-product-ad']) assert.ok(paths.includes('plugins/popxtv/skills/' + sk + '/SKILL.md'), sk)
  const all = pj.files.map((f: any) => Buffer.from(f.base64, 'base64').toString('utf8')).join('\n')
  assert.ok(!all.includes('{{BASE}}') && all.includes(base + '/connect.md'), 'Site origin substituted')
  assert.ok(!/popxmcp_[A-Za-z0-9_-]{20,}/.test(all), 'No credential in the plugin')
  const zip = await fetch(base + '/connect/plugin.zip')
  assert.equal(zip.status, 200); assert.equal(Number(zip.headers.get('content-length')), (await zip.arrayBuffer()).byteLength)
  rmSync(work, { recursive: true, force: true })
  console.log('PASS: connect flow (consent, origin/csrf, PKCE, single use, lock, expiry, revoke, token independence), /mcp transport + tool list, dispatch scope gate, installer writes Claude config without printing the credential and installs the plugin (local marketplace), plugin bundle has the four skills with the site origin and no credential')
} catch (e) {
  console.error(log.split('\n').slice(-30).join('\n'))
  throw e
} finally {
  server.kill('SIGKILL')
  rmSync(dir, { recursive: true, force: true })
}
