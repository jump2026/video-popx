/** Regression: a stalled best-effort session title request is cancelled quickly. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(`${tmpdir()}/popxtv-agent-title-timeout-`)
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'title-timeout-key'
process.env.POINTS_PER_YUAN = '10'
process.env.LLM_BASE_URL = 'http://title-timeout.test/v1'
process.env.LLM_MODEL = 'title-test'
process.env.LLM_AGENTS = '莎莎:title-test'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_TITLE_TIMEOUT_MS = '1000'
process.env.LLM_ATTEMPT_TIMEOUT_MS = '5000'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'

let titleRequests = 0
let titleAborted = false
const nativeFetch = globalThis.fetch
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  if (url.endsWith('/api/pricing')) return Response.json({
    data: [{ model_name: 'title-test', model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '128K', enable_groups: ['auto'] }],
    group_ratio: { auto: 1 },
  })
  if (url.endsWith('/api/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
  if (!url.endsWith('/responses')) return new Response('{}', { status: 404 })
  const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
  if (String(body.instructions ?? '').startsWith('你在给一条对话起名字')) {
    titleRequests++
    await new Promise<never>((_resolve, reject) => {
      const signal = init?.signal
      const abort = () => { titleAborted = true; reject(signal?.reason ?? new DOMException('cancelled', 'AbortError')) }
      if (signal?.aborted) abort()
      else signal?.addEventListener('abort', abort, { once: true })
    })
  }
  return Response.json({ output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '收到' }] }], usage: { input_tokens: 10, output_tokens: 2 } })
}) as typeof fetch

const { db, users, films, agentSessions } = await import('../src/db/index.ts')
const { runAgent } = await import('../src/domain/agent.ts')
const { releaseGate } = await import('../src/release.ts')
const user = users.upsert({ sub: 'title-user', username: 'title-user', name: '标题回归', picture: '' }, '')
const film = films.create({ title: '标题回归', ownerSub: user.sub })
const session = agentSessions.create(user.sub, film.id, '', 'title-test', 'auto')
const controller = new AbortController()

try {
  const started = Date.now()
  const result = await runAgent({
    user, session, signal: controller.signal, gate: () => ({ ok: true }), emit: () => {},
  }, '请回复一句话', {})
  assert.equal(result.stopped, false)
  const mainElapsed = Date.now() - started
  const titleStartDeadline = Date.now() + 500
  while (!titleRequests && Date.now() < titleStartDeadline) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(titleRequests, 1)
  // The main turn completes immediately; title work remains in the background.
  assert.ok(mainElapsed < 900, 'main Agent turn must not wait for title generation')
  const deadline = Date.now() + 2500
  while (releaseGate.background > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(titleAborted, true)
  assert.equal(releaseGate.background, 0, 'stalled title request must release the background gate')
  console.log('PASS: session title request times out independently without delaying the main Agent turn')
} finally {
  globalThis.fetch = nativeFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
