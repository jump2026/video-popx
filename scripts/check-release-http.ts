/** Real HTTP and process restart against a deterministic fake model. */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
const dir = mkdtempSync('/tmp/popxtv-hell-ui-release-')
const portServer = createServer().listen(0, '127.0.0.1')
await once(portServer, 'listening')
const port = (portServer.address() as { port: number }).port
await new Promise<void>(r => portServer.close(() => r()))
const base = 'http://127.0.0.1:' + port
let child: ChildProcess | undefined
let logs = ''
async function start() {
  child = spawn(process.execPath, ['scripts/hell-fault-server.ts'], { env: { ...process.env, DATA_DIR: dir, HOST: '127.0.0.1', PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout!.on('data', b => { logs += b })
  child.stderr!.on('data', b => { logs += b })
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error('Fixture failed: ' + logs.slice(-1500))
    try { if ((await fetch(base)).status < 500 && existsSync(dir + '/fixture.json')) return } catch {}
    await delay(100)
  }
  throw Error('Fixture startup timeout')
}
async function stop() {
  if (child && child.exitCode === null) { const end = once(child, 'exit'); child.kill('SIGKILL'); await end }
}
try {
  await start()
  const fixture = JSON.parse(readFileSync(dir + '/fixture.json', 'utf8'))
  const cookie = 'pop_sid=' + fixture.cookie
  const request = (path: string, method = 'GET', body?: unknown) => fetch(base + path, { method, headers: { cookie, 'x-release-id': 'release-test-identity', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const count = () => existsSync(dir + '/requests.jsonl') ? readFileSync(dir + '/requests.jsonl', 'utf8').trim().split('\n').filter(Boolean).length : 0
  const sid = fixture.sessions[0].id
  const route = '/api/agent/sessions/' + sid
  const version = await (await request('/api/release')).json() as any
  const html = await (await request('/canvas')).text()
  assert.ok(html.includes('content=' + version.version), 'HTML pins actual initial release')
  const beforePoll = count()
  for (let i = 0; i < 3; i++) await request('/api/release')
  assert.equal(count(), beforePoll, 'Polling causes zero model starts')
  const body = { requestId: 'http-once', text: '检查画布并汇报', skillIds: ['builtin-film-director'] }
  const first = await request(route + '/message', 'POST', body)
  assert.equal(first.status, 200)
  const duplicate = await request(route + '/message', 'POST', body)
  assert.equal(duplicate.status, 202)
  assert.equal((await duplicate.json() as any).replayed, true)
  assert.equal((await request(route + '/message', 'POST', { ...body, text: '改正文' })).status, 409)
  const gate = await request('/api/admin/release', 'POST')
  assert.equal(gate.status, 200)
  assert.ok((await gate.json() as any).active > 0)
  assert.equal((await fetch(base + '/api/admin/release', { method: 'POST', headers: { cookie, 'x-release-id': 'other-release-identity' } })).status, 409)
  assert.equal((await request(route + '/message', 'POST', { text: '新任务', requestId: 'new' })).status, 503)
  assert.equal((await request(route + '/message', 'POST', body)).status, 202, 'Drain still acknowledges already accepted identity')
  await first.text()
  let status: any
  for (let i = 0; i < 100; i++) {
    status = await (await request('/api/admin/release')).json()
    if (status.active === 0) break
    await delay(100)
  }
  assert.equal(status.active, 0, 'Existing work can finish under drain')
  assert.equal(status.draining, true, 'Zero does not reopen admission')
  await request('/api/admin/release', 'DELETE')
  const history = await (await request(route)).json() as any
  assert.equal(history.messages.filter((m: any) => m.role === 'user' && m.text === body.text).length, 1)
  assert.equal((await request(route + '/confirm', 'POST', { tool: 'run_node', args: {}, confirmationId: 'forged' })).status, 409)
  // A server-issued persisted confirmation keeps its identity even with a different requestId.
  const fixtureDb = new DatabaseSync(dir + '/popxtv.db')
  const confirmed = { tool: 'run_node', args: { nodeId: 'simulation-not-generated' } }
  fixtureDb.prepare('INSERT INTO agent_approval VALUES (?,?,?,?)').run(sid, 'approved-test', JSON.stringify({ request: confirmed, display: { label: '模拟，不生成', points: 0 } }), version.version)
  fixtureDb.prepare('INSERT INTO agent_approval VALUES (?,?,?,?)').run(sid, 'stale-test', JSON.stringify({ request: confirmed }), 'old-version')
  assert.equal((await request(route + '/confirm', 'POST', { ...confirmed, confirmationId: 'stale-test' })).status, 409)
  const runConfirm = await request(route + '/confirm', 'POST', { ...confirmed, confirmationId: 'approved-test', requestId: 'confirm-client-1' })
  assert.equal(runConfirm.status, 200)
  await runConfirm.text()
  const again = await request(route + '/confirm', 'POST', { ...confirmed, confirmationId: 'approved-test', requestId: 'confirm-client-2' })
  assert.equal(again.status, 202)
  assert.equal(fixtureDb.prepare("SELECT COUNT(*) n FROM agent_tool_delivery WHERE sessionId=? AND id='confirm%3Aapproved-test:confirmed'").get(sid)!.n, 1)
  fixtureDb.close()
  // Kill while a steering instruction is being handed off; same id survives restart.
  const active = await request(route + '/message', 'POST', { requestId: 'before-crash', text: '查看当前画布' })
  void active.text().catch(() => {})
  const steer = { steerId: 'durable-steer', text: '剧情改成雨夜，只核对不要生成', skillIds: ['builtin-film-director'] }
  assert.equal((await request(route + '/interject', 'POST', steer)).status, 200)
  await stop()
  await start()
  const replay = await request(route + '/interject', 'POST', steer)
  assert.equal(replay.status, 200)
  assert.equal((await replay.json() as any).replayed, true)
  const restored = await (await request(route)).json() as any
  assert.equal(restored.messages.filter((m: any) => m.role === 'user' && m.text === steer.text).length, 1)
  const entries = readFileSync(dir + '/requests.jsonl', 'utf8').trim().split('\n').map(s => JSON.parse(s))
  assert.ok(entries.filter(e => e.main).every(e => e.guidance), 'Director guidance retained')
  console.log('✓ 真实HTTP：重复提交、发布闸门、零任务闭闸、版本轮询零调用、伪确认拒绝、强杀重启插话不丢不重发')
} finally { await stop(); rmSync(dir, { recursive: true, force: true }) }
