/** Isolated executor regression: failed/missing visual prerequisites cannot reach writes or generation. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-look-stop-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-only'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'
const originalFetch = globalThis.fetch
const call = (name: string, id: string, args: unknown = {}) => ({
  type: 'function_call', call_id: id, name, arguments: JSON.stringify(args),
})
const look = (id: string) => call('look_at', id, { nodeIds: [id], mediaIds: null, question: '描述画面' })
let batch: Record<string, unknown>[] = []
let followingBatch: Record<string, unknown>[] | undefined
let requests = 0
let attempted: string[] = []
let lookFails = false
let finalInput: Record<string, unknown>[] = []
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith('/api/pricing')) return Response.json({ data: [{ model_name: 'gpt-5.6-sol',
    model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K', enable_groups: ['auto'] }], group_ratio: { auto: 1 } })
  if (String(url).endsWith('/api/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
  assert.ok(String(url).endsWith('/responses'))
  finalInput = JSON.parse(String(init?.body)).input
  const output = ++requests === 1 ? batch : requests === 2 && followingBatch ? followingBatch : [{ type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: '画面已核对。' }] }]
  return Response.json({ status: 'completed', output })
}
const { users, films, agentSessions, agentMessages, db } = await import('../src/db/index.ts')
const { AGENT_TOOLS, runAgent, blindLookMessage, toolFailureMessage, toolFailureFromItems, uncertainToolMessage } = await import('../src/domain/agent.ts')
const { ToolPreflightError } = await import('../src/domain/tool-execution.ts')
const user = users.upsert({ sub: 'look-test', username: 'look-test', name: 'test', picture: '' }, '')
const film = films.create({ title: 'look-test', ownerSub: user.sub })
const saved = AGENT_TOOLS.map(t => ({ tool: t, run: t.run, quote: t.quote }))
for (const name of ['look_at', 'apply_ops', 'run_node', 'task_update', 'write_file']) {
  const tool = AGENT_TOOLS.find(t => t.name === name)!
  tool.run = async (args) => {
    attempted.push(name)
    if (name === 'look_at') {
      // 校验没过（id 不对、卡还没画面）：图一张没送出去，是「未执行、可修正」
      if (String(args.nodeIds) === 'missing') throw new ToolPreflightError('这张画布上没有 missing 这个 id')
      // 真的看图失败发生在送图之后（先抽帧、再问模型），不是第一个 await 之前
      if (lookFails) { await new Promise((r) => setTimeout(r, 1)); throw Error('图像服务失败') }
      return { 看到的: String(args.nodeIds), 送了几帧: 1 }
    }
    return { 状态: 'done' }
  }
  if (name === 'look_at') tool.quote = async () => ({ label: '查看参考图', points: 1 })
}
const run = async (calls: Record<string, unknown>[], opt: { fail?: boolean; manual?: boolean; following?: Record<string, unknown>[] } = {}) => {
  batch = calls; requests = 0; attempted = []; finalInput = []; lookFails = opt.fail === true
  followingBatch = opt.following
  const session = agentSessions.create(user.sub, film.id, 'test', 'gpt-5.6-sol', 'auto')
  session.autoSpend = opt.manual ? 0 : 1
  agentSessions.patch(session.id, { autoSpend: session.autoSpend })
  const events: any[] = []
  const ctx = { user, session, emit: (e: unknown) => events.push(e), signal: new AbortController().signal, gate: () => ({ ok: true }) }
  await runAgent(ctx, '根据参考图修改分镜', {})
  const items = agentMessages.list(session.id).flatMap(m => JSON.parse(m.items))
  for (const c of calls) assert.equal(items.filter(i => i.type === 'function_call_output' && i.call_id === c.call_id).length, 1,
    'Every issued call must receive exactly one persisted result, including skipped calls')
  return { ctx, events, items }
}
try {
  const uncertainLook = { 出错了: '工具执行结果未确认：助手大模型请求失败（HTTP 502，provider_unavailable）' }
  const lookLabel = toolFailureMessage('look_at', uncertainLook)!
  assert.match(lookLabel, /看图验收未完成.*已有生成结果保留/)
  assert.doesNotMatch(lookLabel, /避免重复提交|生成失败/)
  assert.equal(toolFailureFromItems('look_at', JSON.stringify([{ type: 'function_call_output', call_id: 'old-look', output: JSON.stringify(uncertainLook) }])), lookLabel, '旧记录回放也按验收失败展示，不改历史数据')
  const reviewStop = uncertainToolMessage([{ tool: 'look_at', out: uncertainLook }])!
  assert.match(reviewStop, /不代表视频生成失败/)
  assert.match(reviewStop, /看图请求的受理和计费状态仍需核对/)
  assert.match(uncertainToolMessage([{ tool: 'look_at', out: uncertainLook }, { tool: 'run_node', out: { 出错了: '结果未确认' } }])!, /避免重复写入或生成/, '真实生成未确认时继续使用原暂停保护')
  const generatedThenReviewFailed = await run([call('run_node', 'completed-video', { nodeId: 'target' })], { fail: true, following: [look('review-completed-video')] })
  assert.deepEqual(attempted, ['run_node', 'look_at'], '视频成功后验收失败不得再次生成或继续写入')
  assert.equal(requests, 2, '验收异常后不再请求模型解释或自动重试')
  const generationEvent = generatedThenReviewFailed.events.find(e => e.type === 'result' && e.tool === 'run_node')
  assert.equal(generationEvent.failed, false)
  assert.equal(generationEvent.count, 1)
  assert(generatedThenReviewFailed.events.some(e => e.type === 'result' && e.tool === 'look_at' && e.failed && e.message.includes('看图验收未完成')))
  assert(generatedThenReviewFailed.events.some(e => e.type === 'text' && e.message.includes('不代表视频生成失败')))
  const receipts = db.prepare('SELECT state FROM agent_tool_delivery WHERE sessionId=? ORDER BY createdAt,rowid').all(generatedThenReviewFailed.ctx.session.id)
  assert.deepEqual(receipts.map(r => r.state), ['completed', 'started'], '保留已完成生成回执和未确认看图回执，不改写接单或计费状态')
  // Incident: after compaction the model split seven stills into concurrent
  // look_at calls (4 + 3). Both results must reach the next model round.
  const seven = await run([
    call('look_at', 'first-four', { nodeIds: ['S01', 'S02', 'S03', 'S04'], mediaIds: null, question: '验收' }),
    call('look_at', 'last-three', { nodeIds: ['S05', 'S06', 'S07'], mediaIds: null, question: '验收' }),
  ])
  assert.deepEqual(attempted, ['look_at', 'look_at'])
  assert.equal(requests, 2, 'Successful concurrent inspection must continue to the model answer')
  for (const id of ['first-four', 'last-three']) {
    const out = finalInput.find(i => i.type === 'function_call_output' && i.call_id === id)!
    assert.ok(JSON.parse(String(out.output)).看到的)
  }
  assert.ok(!seven.events.some(e => e.failed || (e.type === 'text' && e.message.includes('暂停'))))
  const writes = () => [call('apply_ops', 'edit'), call('task_update', 'task'), call('write_file', 'file'), call('run_node', 'generate', { nodeId: 'target' })]
  const failed = await run([look('A'), ...writes()], { fail: true })
  assert.deepEqual(attempted, ['look_at'])
  assert.equal(requests, 1, 'Do not spend another model turn explaining visual failure')
  assert.ok(failed.events.some(e => e.type === 'text' && e.message.includes('暂停')))
  for (const id of ['edit', 'task', 'file', 'generate']) {
    assert.equal(JSON.parse(failed.items.find(i => i.call_id === id && i.type === 'function_call_output').output).未执行, true)
  }
  // Resume/new turn must carry paired outputs and must not replay blocked writes.
  await runAgent(failed.ctx, '只说明当前状态', {})
  assert.equal(requests, 2)
  assert.deepEqual(attempted, ['look_at'])
  for (const id of ['A', 'edit', 'task', 'file', 'generate']) {
    assert.ok(finalInput.some(i => i.type === 'function_call_output' && i.call_id === id))
  }
  // Both generation and look_at are parallel-capable: visual prerequisites still come first.
  await run([look('A'), call('run_node', 'generate', { nodeId: 'target' })], { fail: true })
  assert.deepEqual(attempted, ['look_at'])
  // 10-11 夜起一轮只准一种工具：写入排在看图前面的混批，只执行第一种（apply_ops），看图和其余写入都退回
  const writesFirst = await run([...writes(), look('A')], { fail: true })
  assert.deepEqual(attempted, ['apply_ops'], 'A mixed batch runs only its first tool')
  for (const id of ['task', 'file', 'generate', 'A']) {
    assert.equal(JSON.parse(writesFirst.items.find(i => i.call_id === id && i.type === 'function_call_output').output).未执行, true)
  }
  assert.ok(blindLookMessage([{ tool: 'look_at', out: { 看到的: 'B' } }, { tool: 'look_at', out: { 出错了: 'A failed' } }]),
    'Another image succeeding cannot erase a failure')
  assert.equal(blindLookMessage([{ tool: 'look_at', out: { 看到的: 'A' } }]), null)
  /*
   * 10-10 / 10-11 两次误伤：look_at 根本没执行（没加载 / 参数坏 / id 不对），回包「未执行、可修正」，
   * 被当成看图失败整轮停掉。这种得回给模型改了重发，同批写入照旧扣着不跑。
   */
  assert.equal(blindLookMessage([{ tool: 'look_at', out: { 出错了: '这件工具本轮不可用，没有执行。', 未执行: true, 可修正: true } }]), null,
    'A look that never ran is a correctable call, not a blind answer')
  assert.ok(blindLookMessage([{ tool: 'look_at', out: { 出错了: '连不上模型服务，等会儿再来' } }]), 'A vision failure still stops the turn')
  const malformed = { ...look('A'), arguments: '{invalid JSON' }
  await run([malformed, look('B')])
  assert.equal(requests, 2, 'A malformed look goes back to the model to resend')
  assert.ok(attempted.includes('look_at'))
  assert.equal(JSON.parse(String(finalInput.find(i => i.call_id === 'A' && i.type === 'function_call_output')!.output)).可修正, true)
  const notRun = await run([look('missing'), ...writes()])
  assert.deepEqual(attempted, ['look_at'], 'Writes in the same batch still wait for a successful look')
  assert.equal(requests, 2, 'A look that failed its precheck continues to the next model turn')
  assert.ok(!notRun.events.some(e => e.type === 'text' && e.message.includes('有参考画面没能读取')))
  for (const id of ['edit', 'task', 'file', 'generate']) {
    assert.equal(JSON.parse(notRun.items.find(i => i.call_id === id && i.type === 'function_call_output').output).未执行, true)
  }
  // 看图成功也只执行看图这一种：同一轮里的写入退回「下一轮单独再调」（一轮只准一种工具），交回模型接着做
  const lookOk = await run([look('A'), ...writes()])
  assert.deepEqual(attempted, ['look_at'])
  assert.equal(requests, 2, 'Successful look continues to the next model turn')
  assert.match(JSON.parse(lookOk.items.find(i => i.call_id === 'edit' && i.type === 'function_call_output').output).出错了, /下一轮单独再调/)
  const manual = await run([look('A'), ...writes()], { manual: true })
  assert.deepEqual(attempted, [])
  assert.equal(requests, 1)
  assert.equal(manual.events.filter(e => e.type === 'confirm').length, 1, 'Only offer the visual confirmation, not dependent generation')
  assert.ok(!manual.events.some(e => e.type === 'text' && e.message.includes('失败')), 'Pending confirmation is not a failed image')
  console.log('PASS: look failure/partial failure/order/confirmation stop writes, retain call pairing and allow successful continuation')
} finally {
  for (const { tool, run, quote } of saved) { tool.run = run; tool.quote = quote }
  globalThis.fetch = originalFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
