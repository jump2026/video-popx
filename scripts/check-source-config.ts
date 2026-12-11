/** 连接与渠道回归：只启动 127.0.0.1 mock，使用 /tmp 数据，不加载应用或 .env。 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-source-config-'))
for (const k of Object.keys(process.env)) if (/^(DATA_DIR|POPX_|LLM_|OIDC_|QWEN_|OPENGW_|BYTEPLUS_)/.test(k)) delete process.env[k]
Object.assign(process.env, { DATA_DIR: dir, POPX_SOURCE_ALLOW_INSECURE: '1', POPX_SOURCE_CONFIG_KEY: 'mock-config-encryption-only' })
const key = () => 'skey_live_' + randomBytes(8).toString('hex') + '_' + randomBytes(32).toString('base64url')
const oldKey = key(), candidateKey = key()
let scenario = 'ok', requests = 0
const server = createServer((req, res) => {
  requests++
  res.setHeader('content-type', 'application/json')
  if (scenario === 'redirect') { res.writeHead(302, { location: 'http://127.0.0.1:1/never' }); return res.end() }
  if (scenario === '401') { res.writeHead(401); return res.end(JSON.stringify({ error: { code: 'invalid_skey', message: 'mock' } })) }
  if (req.url === '/v1/agent/self') return res.end(JSON.stringify({ keyId: 'mock-key-id', instanceId: 'mock-instance', status: scenario === 'inactive' ? 'revoked' : 'active',
    scopes: scenario === 'scope' ? ['catalog:read'] : ['catalog:read', 'agent:use', 'media:submit', 'media:read'], expiresAt: null,
    workspace: { id: 'mock-workspace', label: 'mock' }, balance: { points: 0 }, sourceVersion: 'mock' }))
  if (req.url === '/v1/images/models' || req.url === '/v1/models') return res.end(JSON.stringify({ items: [], data: [] }))
  res.writeHead(404); res.end('{}')
})
const logs: string[] = [], originalConsole = { log: console.log, warn: console.warn, error: console.error }
for (const level of ['log', 'warn', 'error'] as const) console[level] = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
const originalFetch = globalThis.fetch
let data: typeof import('../src/db/index.ts') | undefined
try {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address(); assert(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port
  globalThis.fetch = (input, init) => { assert.equal(new URL(input instanceof Request ? input.url : String(input)).origin, base, '只许访问本机 mock'); return originalFetch(input, init) }
  const source = await import('../src/source/config.ts')
  const { handleSourceApi } = await import('../src/api/source.ts')
  const { config } = await import('../src/config.ts')
  const credentials = await import('../src/credentials.ts')
  const { credentialsRoute } = await import('../src/auth/credentials-route.ts')
  const client = await import('../src/source/client.ts')
  const gateway = await import('../src/gateway/client.ts')
  data = await import('../src/db/index.ts')
  data.users.upsert({ sub: 'mock:owner', username: 'mock-owner', name: 'Mock', picture: '' }, 'mock:owner')
  data.db.prepare("UPDATE users SET role='owner' WHERE sub=?").run('mock:owner')
  const owner = data.users.get('mock:owner')!
  const self = (await client.checkCandidate({ baseUrl: base, skey: oldKey })); assert(self.ok)
  source.saveConnection(base, oldKey, self.self)
  const file = join(dir, 'source.json')
  const initial = readFileSync(file, 'utf8')
  assert(!initial.includes(oldKey))
  assert.equal(statSync(file).mode & 0o777, 0o600)
  async function invoke(path: string, method: string, body: unknown = {}) {
    const out = { status: 200, text: '' }
    const req = { url: path, method, headers: { 'content-type': 'application/json' } } as IncomingMessage
    const res = { setHeader() {} } as unknown as ServerResponse
    const c = { req, res, readJson: async <T>() => body as T, json: (_: ServerResponse, value: unknown, status = 200) => { out.status = status; out.text = JSON.stringify(value) } }
    if (path.startsWith('/api/admin/')) await credentialsRoute({ ...c, path, method, me: owner, viaToken: false })
    else assert.equal(await handleSourceApi(c), true)
    assert(!out.text.includes(oldKey) && !out.text.includes(candidateKey))
    return out
  }
  assert.equal((await invoke('/api/source/verify', 'POST', { baseUrl: base, skey: candidateKey })).status, 200)
  assert.equal(readFileSync(file, 'utf8'), initial, '候选校验不落盘')
  for (scenario of ['401', 'scope', 'inactive', 'redirect']) {
    const before = requests
    assert.equal((await invoke('/api/source/save', 'POST', { baseUrl: base, skey: candidateKey })).status, 422)
    assert.equal(requests, before + 1, '失败或跳转不重试')
    assert.equal(readFileSync(file, 'utf8'), initial, '失败不能覆盖旧连接')
    assert.equal(source.currentConnection()!.skey, oldKey)
  }
  scenario = 'ok'
  assert.equal((await invoke('/api/source/save', 'POST', { baseUrl: base, skey: candidateKey })).status, 200)
  assert.equal(source.currentConnection()!.skey, candidateKey)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert(!readFileSync(file, 'utf8').includes(candidateKey))
  process.env.POPX_SOURCE_SKEY = oldKey
  process.env.POPX_SOURCE_BASE_URL = base
  assert.equal((await invoke('/api/source/save', 'POST', { baseUrl: base, skey: candidateKey })).status, 409)
  assert.equal((await invoke('/api/source', 'DELETE')).status, 409)
  assert.equal(source.currentConnection()!.skey, oldKey)
  delete process.env.POPX_SOURCE_SKEY; delete process.env.POPX_SOURCE_BASE_URL
  assert.equal((await invoke('/api/admin/credentials', 'PUT', { kind: 'llm', key: 'mock-custom-llm-key', baseUrl: base + '/v1' })).status, 200)
  assert.equal((await invoke('/api/admin/credentials', 'PUT', { kind: 'generation', key: 'mock-custom-media-key', baseUrl: base })).status, 200)
  for (const kind of ['llm', 'generation'] as const) {
    assert.equal((await invoke('/api/admin/credentials', 'PUT', { kind, channel: 'custom' })).status, 200)
    assert.equal(credentials.channelOf(kind), 'custom')
    assert.equal((await invoke('/api/admin/credentials', 'PUT', { kind, channel: 'popxtv' })).status, 200)
    assert.equal(credentials.channelOf(kind), 'popxtv')
  }
  Object.assign(process.env, { QWEN_IMAGE_API_KEY: 'mock-qwen-key', OPENGW_API_KEY: 'mock-opengw-key', BYTEPLUS_ARK_API_KEY: 'mock-byteplus-key', BYTEPLUS_ACCESS_KEY_ID: 'mock-ak', BYTEPLUS_SECRET_ACCESS_KEY: 'mock-sk' })
  assert.equal(config.qwenImage.apiKey + config.opengw.apiKey + config.byteplus.apiKey + config.byteplus.accessKeyId + config.byteplus.secretAccessKey, '')
  assert.throws(() => config.generation.apiKey, /PopxTV/)
  process.env.POPX_LLM_CHANNEL = 'custom'
  assert.equal((await invoke('/api/admin/credentials', 'PUT', { kind: 'llm', channel: 'popxtv' })).status, 409)
  assert.equal(credentials.channelOf('llm'), 'custom')
  assert.equal(credentials.channelOf('generation'), 'popxtv', '两类渠道独立')
  delete process.env.POPX_LLM_CHANNEL
  assert.equal((await invoke('/api/source', 'DELETE')).status, 200)
  assert.equal(source.currentConnection(), null)
  const before = requests
  await assert.rejects(client.sourceModels('llm'), { code: 'SOURCE_NOT_CONFIGURED' })
  await assert.rejects(gateway.discover(), { code: 'SOURCE_NOT_CONFIGURED' })
  assert.equal(requests, before, '清除源站后不回退已保存的 custom')
  assert(!logs.join('\n').includes(oldKey) && !logs.join('\n').includes(candidateKey))
  assert(!/Bearer\s+\S+/i.test(logs.join('\n')))
} finally {
  globalThis.fetch = originalFetch
  server.closeAllConnections()
  await new Promise<void>(resolve => server.close(() => resolve()))
  data?.db.close()
  rmSync(dir, { recursive: true, force: true })
  Object.assign(console, originalConsole)
}
console.log('✓ mock 源站配置：候选不落盘、失败保留原连接、加密与600权限、环境只读、独立切换渠道、清除后不回退')
