import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-batch-')
process.env.DATA_DIR = dir
process.env.POINT_COST_YUAN = '0.01'
process.env.LLM_API_KEY = 'local-test'
process.env.LLM_DEFAULT_API_KEY = 'local-test'
const run = await import('../src/domain/run.ts')
const store = await import('../src/db/index.ts')
const { films, nodes, users, agentSessions, db } = store
let active = 0, peak = 0
const started: string[] = [], finished: string[] = [], events: any[] = []
let releaseSlow: () => void = () => {}
const slow = new Promise<void>((resolve) => { releaseSlow = resolve })
mock.module('../src/domain/run.ts', { namedExports: { ...run, quoteNode: async () => 1, runNode: async (id: string) => {
  started.push(id); active++; peak = Math.max(peak, active)
  if (id === started[0]) await slow
  await new Promise((resolve) => setTimeout(resolve, 5))
  active--; finished.push(id)
  return { status: 'done', points: 1, message: '', artifactId: null }
} } })
const { AGENT_TOOLS, runAgent } = await import('../src/domain/agent.ts')
const nativeFetch = globalThis.fetch
globalThis.fetch = async () => { throw new Error('Network forbidden') }
try {
  users.upsert({ sub: 'batch', username: 'batch', name: 'batch', picture: '' }, 'batch')
  const film = films.create({ title: '模拟批量', ownerSub: 'batch' })
  const session = agentSessions.create('batch', film.id, '批量回归')
  const ids = Array.from({ length: 12 }, (_, i) => nodes.create(film.id, { type: 'image', name: '图' + i, x: 0, y: 0, params: { prompt: '模拟' } }).id)
  let gates = 0
  const ctx = { user: users.get('batch')!, session, signal: new AbortController().signal, gate: () => { gates++; return { ok: true } }, emit: (e: any) => events.push(e) }
  const batch = AGENT_TOOLS.find((t) => t.name === 'run_nodes')!
  const pending = batch.run({ nodeIds: ids }, ctx)
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(finished.length, 11, 'Slow first task must not block later jobs')
  assert.equal(events.filter((e) => e.dirty).length, 11, 'Refresh every finished item before the batch returns')
  assert.equal(peak, 3)
  releaseSlow()
  const result = await pending as any
  assert.equal(result.每张.length, 12)
  assert.deepEqual(result.每张.map((x: any) => x.id), ids)
  assert.equal(gates, 12)
  assert.equal(new Set(started).size, 12)
  assert.equal(events.filter((e) => e.dirty).length, 12)
  const concurrencyResults: Record<string, number> = {}
  for (const [requested, expected] of [[null, 3], [1, 1], [5, 5], ['all', 12]] as const) {
    started.length = 0; finished.length = 0; peak = 0
    const quoted = await batch.quote!({ nodeIds: ids, concurrency: requested }, ctx)
    assert.ok(quoted.label.includes('同时 ' + expected + ' 张'))
    const completed = await batch.run({ nodeIds: ids, concurrency: requested }, ctx) as any
    assert.equal(peak, expected)
    assert.equal(new Set(started).size, 12)
    assert.equal(completed.每张.length, 12)
    concurrencyResults[String(requested)] = peak
  }
  // 字符串数字（'5'）是有意收下的：底座常把数字写成字符串（agent.ts 的 generationConcurrency 注释），不算非法
  for (const invalid of [0, -1, 65, 2.5, 'invalid']) {
    const count = started.length
    await assert.rejects(batch.run({ nodeIds: ids, concurrency: invalid }, ctx), /concurrency/)
    assert.equal(started.length, count)
  }
  const cancelled = new AbortController(); cancelled.abort()
  const countBeforeCancel = started.length
  await batch.run({ nodeIds: ids, concurrency: 'all' }, { ...ctx, signal: cancelled.signal })
  assert.equal(started.length, countBeforeCancel)
  let deniedRuns = started.length
  const denied = await batch.run({ nodeIds: ids }, { ...ctx, gate: () => ({ ok: false, reason: '额度不足' }) }) as any
  assert.equal(started.length, deniedRuns)
  assert.ok(denied.每张.every((x: any) => x.状态 === 'skipped'))
  // Actual model loop, mocked responses: failed writes must never submit a paid task.
  session.autoSpend = 1
  let modelCalls = 0
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/pricing')) return Response.json({ data: [{ model_name: 'doubao-seed-2.1-pro', model_ratio: 1, completion_ratio: 1 }], group_ratio: { auto: 1 } })
    if (url.pathname.endsWith('/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
    assert.ok(url.pathname.endsWith('/responses'))
    modelCalls++
    const output = modelCalls === 1 ? [
      { type: 'function_call', call_id: 'write', name: 'apply_ops', arguments: JSON.stringify({ ops: [{ op: 'invalid-op' }] }) },
      { type: 'function_call', call_id: 'generate', name: 'run_node', arguments: JSON.stringify({ nodeId: ids[0] }) },
    ] : [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '写入失败，未生成。' }] }]
    return Response.json({ status: 'completed', output, usage: { input_tokens: 100, output_tokens: 10 } })
  }
  const before = started.length
  await runAgent(ctx, '修改这张图片提示词并生成')
  assert.equal(started.length, before, 'Failed apply_ops must block the following run_node')
  // 10-11 夜起一轮只准一种工具：混着的 run_node 根本不并排执行（退回「下一轮单独再调」），不再走「前置写入失败」那条
  assert.ok(store.agentMessages.list(session.id).some((m) => /前置写入失败|并排调了不同的工具/.test(m.text)))
  // Reproduce the mixed update/run operation, then let the model correct it.
  modelCalls = 0
  globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    if (!url.pathname.endsWith('/responses')) throw new Error('No external service allowed')
    modelCalls++
    let output: any[]
    const update = { op: 'updateNode', id: ids[0], patch: { params: { prompt: '橙色 X，高级字体' } } }
    if (modelCalls === 1) {
      output = [{ type: 'function_call', call_id: 'mixed', name: 'apply_ops', arguments: JSON.stringify({ ops: [update, { op: 'run_node', nodeId: ids[0] }] }) },
        { type: 'function_call', call_id: 'premature', name: 'run_node', arguments: JSON.stringify({ nodeId: ids[0] }) }]
    } else if (modelCalls === 2) {
      assert.equal(started.length, before, 'Rejected batch must not submit generation')
      assert.equal(nodes.get(ids[0])!.params.prompt, '模拟', 'Rejected batch must not save prompt')
      output = [{ type: 'function_call', call_id: 'corrected', name: 'apply_ops', arguments: JSON.stringify({ ops: [update] }) }]
    } else if (modelCalls === 3) {
      assert.equal(nodes.get(ids[0])!.params.prompt, '橙色 X，高级字体', 'Save must finish before generation')
      output = [{ type: 'function_call', call_id: 'generate-after-save', name: 'run_node', arguments: JSON.stringify({ nodeId: ids[0] }) }]
    } else {
      output = [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '提示词已保存，生成已完成。' }] }]
    }
    return Response.json({ status: 'completed', output, usage: { input_tokens: 100, output_tokens: 10 } })
  }
  await runAgent(ctx, '修改这张图片提示词，X 改为橙色，然后生成')
  assert.equal(modelCalls, 4, 'The same turn must be able to correct validation errors')
  assert.equal(started.length, before + 1, 'Only the corrected generation is submitted, exactly once')
  console.log(JSON.stringify({ passed: true, submitted: 12, concurrencyResults, completedBeforeSlowTask: 11, correctionRounds: modelCalls, correctedMockSubmissions: started.length - before, realGenerationRequests: 0 }))
} finally { releaseSlow(); globalThis.fetch = nativeFetch; mock.restoreAll(); db.close(); rmSync(dir, { recursive: true, force: true }) }
