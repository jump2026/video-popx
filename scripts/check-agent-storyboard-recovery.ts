/** Real executor and storyboard writes; isolated SQLite and mocked model only. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-storyboard-recovery-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-test'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.POINT_COST_YUAN = '0.01'
const nativeFetch = globalThis.fetch
let mode = '', requests = 0, generated = 0, laterWrites = 0
const item = (name: string, id: string, args: unknown = {}) => ({ type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) })
const reply = (output: unknown[]) => Response.json({ status: 'completed', output, usage: { input_tokens: 50, output_tokens: 10 } })
const good = '主舞B·麻花辫耳机', bad = '主舞B·麻花辣耳机'
const args = (name: string) => ({ shots: [JSON.stringify({ plotDescription: '起舞', characters: [name], durationSeconds: 30 })] })
globalThis.fetch = async (url, init) => {
  const path = new URL(String(url)).pathname
  if (path.endsWith('/pricing')) return Response.json({ data: [{ model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K', enable_groups: ['auto'] }], group_ratio: { auto: 1 } })
  if (path.endsWith('/status')) return Response.json({ data: { quota_per_unit: 500000, price: 7.3 } })
  assert.ok(path.endsWith('/responses'), `Unexpected network call: ${path}`)
  requests++
  const body = JSON.parse(String(init?.body))
  assert.ok(body.tools.some((t: any) => t.name === 'write_storyboard'))
  if (mode === 'uncertain' || mode === 'partial-write') return reply([item('write_storyboard', 'new-write', args(good)), item('task_update', 'later-write'), item('run_node', 'later-generation')])
  if (requests <= 2) {
    const name = mode === 'correct' && requests === 2 ? good : bad
    return reply([item('write_storyboard', `write-${requests}`, args(name)),
      ...(mode === 'repeat' && requests === 2 ? [item('task_update', 'later-write'), item('run_node', 'later-generation')] : [])])
  }
  assert.equal(mode, 'correct', 'Failure must stop before another model turn')
  return reply([{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '分镜已写入。' }] }])
}
const { db, users, films, assets, shots, agentSessions, agentMessages } = await import('../src/db/index.ts')
const { deliveries } = await import('../src/domain/agent-delivery.ts')
const { AGENT_TOOLS, runAgent, toolFailureMessage, toolFailureFromItems } = await import('../src/domain/agent.ts')
const originals = AGENT_TOOLS.map(tool => ({ tool, run: tool.run }))
const storyboard = AGENT_TOOLS.find(t => t.name === 'write_storyboard')!
try {
  const user = users.upsert({ sub: 'storyboard-test', username: 'test', name: 'test', picture: '' }, '')
  AGENT_TOOLS.find(t => t.name === 'run_node')!.run = async () => { generated++; return {} }
  AGENT_TOOLS.find(t => t.name === 'task_update')!.run = async () => { laterWrites++; return {} }
  for (const scenario of ['correct', 'repeat', 'uncertain', 'partial-write']) {
    mode = scenario; requests = 0
    const film = films.create({ title: scenario, ownerSub: user.sub })
    const session = agentSessions.create(user.sub, film.id, scenario, 'gpt-5.6-sol', 'auto')
    assets.create({ kind: 'character', name: good, ownerSub: user.sub, filmId: film.id })
    agentMessages.add(session.id, 'assistant', '', [item('load_tools', 'prior-load')])
    agentMessages.add(session.id, 'tool', '', [{ type: 'function_call_output', call_id: 'prior-load', output: '{}' }])
    const events: any[] = []
    const ctx = { user, session, emit: (e: any) => events.push(e), signal: new AbortController().signal, gate: () => ({ ok: true }), deliveryId: 'request' }
    deliveries.claim(session.id, 'request', 'message', { text: '写分镜' }, 'test')
    if (scenario === 'uncertain') {
      // 真的「写完断连」发生在等过上游之后；第一次 await 之前就抛、库没动的，09-29 起算预检失败（agent-delivery.ts 的 earlyOutcome）
      await assert.rejects(deliveries.tool(session.id, 'request:unknown', {}, async () => { await new Promise((r) => setTimeout(r, 1)); throw Error('Connection lost after write') }))
    }
    if (scenario === 'partial-write') storyboard.run = async () => {
      shots.create(film.id, { plotDescription: 'partial write' })
      throw Error('Simulated failure after mutation')
    }
    await runAgent(ctx, '写分镜', {})
    const history = agentMessages.list(session.id)
    assert.equal(requests, scenario === 'correct' ? 3 : scenario === 'repeat' ? 2 : 1)
    assert.equal(shots.list(film.id).length, scenario === 'correct' || scenario === 'partial-write' ? 1 : 0)
    if (scenario === 'partial-write') {
      assert.equal(db.prepare("SELECT count(*) n FROM agent_tool_delivery WHERE sessionId=? AND state='started'").get(session.id)!.n, 1)
    }
    if (scenario === 'correct') {
      assert.equal(shots.list(film.id)[0]!.durationSeconds, 30)
      assert.equal(db.prepare("SELECT count(*) n FROM agent_tool_delivery WHERE sessionId=? AND state='started'").get(session.id)!.n, 0)
      const failure = history.find(m => m.role === 'tool' && m.text.startsWith('write_storyboard') && m.text.includes('出错了'))!
      const publicMessage = toolFailureFromItems('write_storyboard', failure.items)
      assert.match(publicMessage!, /麻花辣/)
      assert.match(publicMessage!, /麻花辫/)
      assert.ok(events.some(e => e.type === 'result' && e.message === publicMessage), 'Live and replay failure reasons match')
    } else {
      assert.match(history.at(-1)!.text, scenario === 'repeat' ? /相同的无效内容/ : /本轮已停止/)
      for (const id of ['later-write', 'later-generation']) assert.ok(history.some(m => m.role === 'tool' && m.items.includes(id) && m.items.includes('未执行')), 'Skipped calls keep paired history')
    }
    if (scenario === 'repeat') {
      // Definite failures are durable results, replay safely, and do not freeze writes.
      const out = await deliveries.tool(session.id, 'validation:bad', args(bad), () => storyboard.run(args(bad), ctx)) as any
      assert.equal(out.未执行, true)
      assert.deepEqual(await deliveries.tool(session.id, 'validation:bad', args(bad), async () => { throw Error('must replay') }), out)
      for (const [id, invalid] of Object.entries({ empty: { shots: [] }, json: { shots: ['{'] }, refs: { shots: [JSON.stringify({ characters: 'wrong' })] } })) {
        const result = await deliveries.tool(session.id, `validation:${id}`, invalid, () => storyboard.run(invalid, ctx)) as any
        assert.equal(result.code, 'storyboard_validation')
        assert.equal(result.未执行, true)
      }
      await deliveries.tool(session.id, 'validation:fixed', args(good), () => storyboard.run(args(good), ctx))
      const before = shots.list(film.id)
      await deliveries.tool(session.id, 'validation:bad-again', args(bad), () => storyboard.run(args(bad), ctx))
      assert.deepEqual(shots.list(film.id), before, 'Rejected overwrite preserves existing rows')
    }
  }
  assert.equal(generated, 0)
  assert.equal(laterWrites, 0)
  assert.equal(toolFailureMessage('write_storyboard', { 出错了: 'unknown exception' }), undefined, 'Do not claim unknown writes were unapplied')
  assert.equal(toolFailureFromItems('write_storyboard', 'broken'), undefined)
  console.log('PASS: corrected storyboard writes; safe replay; malformed input; existing rows preserved; repeated validation and uncertain writes stop; skipped calls paired; live/replay reasons; zero generations')
} finally {
  originals.forEach(({ tool, run }) => tool.run = run)
  globalThis.fetch = nativeFetch
  db.close(); rmSync(dir, { recursive: true, force: true })
}
