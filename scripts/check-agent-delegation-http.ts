/**
 * 用户自己的 AI 把活交给画布助手（2026-10-11 夜，run_agent / get_agent_status）。
 * 真起一份服务（临时库 + 假底座），拿令牌走 HTTP，不花钱：
 *
 * 1. 令牌开一条会话，POST …/message 带 detach:true —— 立刻回 202 和运行身份，不挂流；
 * 2. 后台照样跑完：GET …?status=1 读到 running=false、她说的那句话；
 * 3. 同一个 requestId 再发一次是重放，不再跑一轮；
 * 4. 她问用户的时候，status=1 里有那道题（回答就是再发一句 message）。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const dir = mkdtempSync('/tmp/popxtv-delegation-')
const port = 25000 + Math.floor(Math.random() * 4000)
let replies: (() => unknown[])[] = []
let llmCalls = 0
const llm = createServer(async (req, res) => {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  const url = req.url ?? ''
  res.setHeader('content-type', 'application/json')
  if (url.endsWith('/api/pricing')) return res.end(JSON.stringify({ data: [{ model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K', enable_groups: ['auto'] }], group_ratio: { auto: 1 } }))
  if (url.endsWith('/api/status')) return res.end(JSON.stringify({ data: { quota_per_unit: 1, price: 1 } }))
  if (!url.endsWith('/responses')) { res.statusCode = 503; return res.end('offline') }
  llmCalls++
  await delay(300)
  const out = (replies.shift() ?? (() => [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '好，已经看过画布了。' }] }]))()
  res.end(JSON.stringify({ status: 'completed', output: out, usage: { input_tokens: 10, output_tokens: 5 } }))
})
llm.listen(0, '127.0.0.1')
await once(llm, 'listening')
const llmPort = (llm.address() as { port: number }).port

process.env.DATA_DIR = dir
const { users, films, tokens, db } = await import('../src/db/index.ts')
users.upsert({ sub: 'deleg', username: 'deleg', name: 'deleg', picture: '' }, 'owner')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
const film = films.create({ title: '委托', ownerSub: 'deleg' })
const token = tokens.issue('deleg').id
db.close()

const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
  env: { ...process.env, DATA_DIR: dir, HOST: '127.0.0.1', PORT: String(port), LLM_BASE_URL: `http://127.0.0.1:${llmPort}/v1`, LLM_API_KEY: 'local-only',
    LLM_MODEL: 'gpt-5.6-sol', LLM_AGENTS: '莎莎:gpt-5.6-sol', LLM_AGENT_GROUP: 'auto', LLM_RETRY_MAX_ATTEMPTS: '1', HTTPS_PROXY: '', HTTP_PROXY: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
server.stdout.on('data', (x) => { log += x }); server.stderr.on('data', (x) => { log += x })
const base = `http://127.0.0.1:${port}`
const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, json: await r.json().catch(() => null) as any }
}
const until = async (sid: string) => {
  for (let i = 0; i < 100; i++) {
    const s = await api('GET', `/api/agent/sessions/${sid}?status=1`)
    if (s.json && !s.json.running) return s.json
    await delay(200)
  }
  throw new Error('run never finished')
}
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base + '/api/me'); break } catch { await delay(200) } }

  /* 1 + 2 */
  const opened = await api('POST', '/api/agent/sessions', { filmId: film.id })
  assert.equal(opened.status, 200, JSON.stringify(opened.json))
  const sid = opened.json.id
  const t0 = Date.now()
  const started = await api('POST', `/api/agent/sessions/${sid}/message`, { text: '看看画布上有什么', detach: true, requestId: 'deleg-req-0001' })
  assert.equal(started.status, 202, JSON.stringify(started.json))
  assert.equal(started.json.started, true)
  assert.equal(started.json.requestId, 'deleg-req-0001')
  assert.ok(Date.now() - t0 < 1500, 'detach returns before the model answers')
  const done = await until(sid)
  assert.match(String(done.reply), /已经看过画布/)
  assert.deepEqual(done.approvals, [])
  assert.equal(done.question, null)

  /* 3 */
  const calls = llmCalls
  const again = await api('POST', `/api/agent/sessions/${sid}/message`, { text: '看看画布上有什么', detach: true, requestId: 'deleg-req-0001' })
  assert.equal(again.json?.replayed, true, 'Same requestId is a replay')
  await delay(500)
  assert.equal(llmCalls, calls, 'No second run')

  /* 4 */
  replies = [() => [{ type: 'function_call', call_id: 'q1', name: 'ask_human', arguments: JSON.stringify({ question: '竖屏还是横屏？', options: ['竖屏', '横屏'], why: null, questions: null }) }]]
  await api('POST', `/api/agent/sessions/${sid}/message`, { text: '做一支短片', detach: true, requestId: 'deleg-req-0002' })
  const asked = await until(sid)
  assert.match(JSON.stringify(asked.question), /竖屏还是横屏/, 'The pending question is in the status view: ' + JSON.stringify(asked).slice(0, 300))
  console.log('PASS: detach start returns 202 at once and runs in the background; status=1 shows reply / question / approvals; same requestId replays')
} catch (e) {
  console.error(log.split('\n').slice(-30).join('\n'))
  throw e
} finally {
  server.kill('SIGKILL'); llm.close()
  rmSync(dir, { recursive: true, force: true })
}
