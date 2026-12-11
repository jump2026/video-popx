/**
 * 一轮只准一种工具（2026-10-11 夜，HOMOGENEOUS_BATCH_GUARD:mixed_tools）。
 * 隔离库、假中转，不花钱。
 *
 * 1. 一轮里并排调了 list_nodes 和 read_film：只执行第一个调用那一种（list_nodes），read_film 回「没执行，下一轮单独再调」；
 *    每个 call_id 都有回包（不留悬空调用）。
 * 2. 同一件调两次：两次都执行。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-one-tool-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-only'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'
const originalFetch = globalThis.fetch
const bodies: any[] = []
let script: (n: number) => any[] = () => []
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith('/api/pricing')) return Response.json({ data: [{ model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K', enable_groups: ['auto'] }], group_ratio: { auto: 1 } })
  if (String(url).endsWith('/api/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
  if (!String(url).endsWith('/responses')) return new Response('offline', { status: 503 })
  bodies.push(JSON.parse(String(init?.body)))
  const out = script(bodies.length)
  return Response.json({ status: 'completed', output: out.length ? out : [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '好。' }] }] })
}
const { users, films, agentSessions, db } = await import('../src/db/index.ts')
const { runAgent } = await import('../src/domain/agent.ts')
const user = users.upsert({ sub: 'one-tool', username: 'one-tool', name: 't', picture: '' }, '')
const film = films.create({ title: 'one-tool', ownerSub: user.sub })
const fc = (id: string, name: string, args: unknown) => ({ type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) })
const outputs = (body: any) => new Map((body.input as any[]).filter((i) => i.type === 'function_call_output').map((i) => [i.call_id, String(i.output)]))
const ctxOf = () => ({ user, session: agentSessions.create(user.sub, film.id, 'one', 'gpt-5.6-sol', 'auto'), emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }) })
try {
  /* 1 */
  let from = bodies.length
  script = (n) => (n === from + 1 ? [fc('a1', 'list_nodes', {}), fc('a2', 'read_film', {})] : [])
  await runAgent(ctxOf() as any, '看看画布和片子设定', {})
  const o1 = outputs(bodies[from + 1])
  assert.ok(o1.has('a1') && o1.has('a2'), 'Every call_id gets an output')
  assert.doesNotMatch(o1.get('a1')!, /没执行/, 'The first tool runs')
  assert.match(o1.get('a2')!, /并排调了不同的工具.*只执行了 list_nodes.*下一轮单独再调/, 'The other tool is sent back')
  /* 2 */
  from = bodies.length
  script = (n) => (n === from + 1 ? [fc('b1', 'list_nodes', {}), fc('b2', 'list_nodes', { type: 'image' })] : [])
  await runAgent(ctxOf() as any, '列两遍', {})
  const o2 = outputs(bodies[from + 1])
  assert.doesNotMatch(o2.get('b1')!, /没执行/)
  assert.doesNotMatch(o2.get('b2')!, /没执行/, 'Same tool twice: both run')
  console.log('PASS: one tool per turn — mixed batch runs only the first tool, others sent back; same tool repeated runs')
} finally {
  globalThis.fetch = originalFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
