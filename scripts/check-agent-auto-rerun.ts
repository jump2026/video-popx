/**
 * 隔离执行器回归：生成失败后莎莎能在原卡上自己重跑，最多 AUTO_RERUN_MAX 次（10-08 放开）。
 *
 * 事故（10-08《废土拾遗》，glm-5.3）：run_nodes 的 concurrency 写成 "null" 被拒（一张没发），
 * 执行器却把 14 张全记成「失败过」，改对再发被拦，服务端回「这张卡生成失败」—— 换模型、换会话都一样。
 * 临时库 + 假模型 + 桩工具，不发真请求、不花钱。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-auto-rerun-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-only'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'
const originalFetch = globalThis.fetch
let seq = 0
const call = (name: string, args: unknown) => ({
  type: 'function_call', call_id: 'c' + (++seq), name, arguments: JSON.stringify(args),
})
const say = (text: string) => [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }]
let script: Record<string, unknown>[][] = []
let requests = 0
globalThis.fetch = async (url) => {
  if (String(url).endsWith('/api/pricing')) return Response.json({ data: [{ model_name: 'gpt-5.6-sol',
    model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K', enable_groups: ['auto'] }], group_ratio: { auto: 1 } })
  if (String(url).endsWith('/api/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
  assert.ok(String(url).endsWith('/responses'))
  const output = script[requests++] ?? say('好了。')
  return Response.json({ status: 'completed', output })
}
const { users, films, agentSessions, agentMessages, db } = await import('../src/db/index.ts')
const { AGENT_TOOLS, AUTO_RERUN_MAX, generationConcurrency, runAgent } = await import('../src/domain/agent.ts')
const user = users.upsert({ sub: 'rerun-test', username: 'rerun-test', name: 'test', picture: '' }, '')
const film = films.create({ title: 'rerun-test', ownerSub: user.sub })
const saved = AGENT_TOOLS.map(t => ({ tool: t, run: t.run, quote: t.quote }))
/** 每张卡第几次跑回什么；没写的回 done */
let plan: Record<string, string[]> = {}
let ran: string[] = []
let backendReceipt: Record<string, unknown> | undefined
const card = (id: string) => {
  ran.push(id)
  const n = ran.filter(x => x === id).length
  const s = plan[id]?.[n - 1] ?? 'done'
  const receipt = backendReceipt ? { generationRetry: backendReceipt } : {}
  return s === 'done' ? { 状态: 'done', 扣了: 1, 说明: null, ...receipt } : { 状态: 'failed', 扣了: 0, 说明: s, ...receipt }
}
for (const name of ['run_node', 'run_nodes', 'apply_ops']) {
  const tool = AGENT_TOOLS.find(t => t.name === name)!
  tool.quote = async () => ({ label: name, points: 1 })
  tool.run = async (a: Record<string, unknown>) => {
    if (name === 'apply_ops') return { 做了: '1 条' }
    if (name === 'run_node') return card(String(a.nodeId))
    const ids = a.nodeIds as string[]
    generationConcurrency(a.concurrency, ids.length)  // 真校验：第一次 await 之前抛 = 什么都没做（未执行 + 可修正）
    return { 每张: ids.map(id => ({ id, ...card(id) })) }
  }
}
const run = async (turns: Record<string, unknown>[][]) => {
  script = turns; requests = 0; ran = []
  const session = agentSessions.create(user.sub, film.id, 'test', 'gpt-5.6-sol', 'auto')
  session.autoSpend = 1
  agentSessions.patch(session.id, { autoSpend: 1 })
  agentMessages.add(session.id, 'assistant', '', [call('load_tools', { names: ['run_node', 'run_nodes', 'apply_ops'] })])
  agentMessages.add(session.id, 'tool', '', [{ type: 'function_call_output', call_id: 'c' + seq, output: 'loaded' }])
  const events: any[] = []
  const ctx = { user, session, emit: (e: unknown) => events.push(e), signal: new AbortController().signal, gate: () => ({ ok: true }) }
  await runAgent(ctx, '把这批跑了', {})
  const outs = agentMessages.list(session.id).flatMap(m => JSON.parse(m.items))
    .filter((i: any) => i.type === 'function_call_output' && i.output !== 'loaded').map((i: any) => JSON.parse(i.output))
  const texts = events.filter(e => e.type === 'text').map(e => String(e.message))
  return { outs, texts }
}
const ids = Array.from({ length: 14 }, (_, i) => 'n' + i)
try {
  // ① 事故原样：先发写坏的 concurrency（一张没发），改对再发必须真跑
  plan = {}
  let r = await run([
    [call('run_nodes', { nodeIds: ids, concurrency: 'abc' })],
    [call('run_nodes', { nodeIds: ids, concurrency: 3 })],
  ])
  assert.equal(r.outs[0].未执行, true)
  assert.equal(ran.length, 14, '参数没过那一发不算失败过，改对之后 14 张都要真发')
  assert.ok(!r.texts.some(t => /生成失败/.test(t)))
  assert.equal(requests, 3)
  // 字符串 "null" / "3" 直接收
  r = await run([[call('run_nodes', { nodeIds: ids, concurrency: 'null' })]])
  assert.equal(ran.length, 14)
  r = await run([[call('run_nodes', { nodeIds: ids, concurrency: '3' })]])
  assert.equal(ran.length, 14)

  // ② 失败一次、原卡重跑成功：不收口，她接着说话
  plan = { a: ['上游超时'] }
  r = await run([[call('run_node', { nodeId: 'a' })], [call('run_node', { nodeId: 'a' })]])
  assert.deepEqual(ran, ['a', 'a'])
  assert.equal(requests, 3, '失败后交回模型重跑，重跑成了再说一句')
  assert.ok(!r.texts.some(t => /生成失败/.test(t)))

  // ③ 一直失败：原来那一次 + 重跑 AUTO_RERUN_MAX 次，然后服务端收口，不再开下一轮
  plan = { a: Array(10).fill('上游超时') }
  r = await run(Array.from({ length: 8 }, () => [call('run_node', { nodeId: 'a' })]))
  assert.equal(ran.length, 1 + AUTO_RERUN_MAX)
  assert.equal(requests, 1 + AUTO_RERUN_MAX, '用完次数那一发之后不再问模型')
  assert.ok(r.texts.some(t => t.includes('自动重跑 ' + AUTO_RERUN_MAX + ' 次仍失败')))

  // ④ 批里有一张失败：只重跑那一张，别的不受影响
  plan = { n2: ['上游超时'] }
  r = await run([[call('run_nodes', { nodeIds: ids.slice(0, 5), concurrency: null })], [call('run_nodes', { nodeIds: ['n2'], concurrency: null })]])
  assert.deepEqual(ran, [...ids.slice(0, 5), 'n2'])
  assert.ok(!r.texts.some(t => /生成失败/.test(t)))

  // ⑤ 额度类（重跑没用）：第一次就收口
  plan = { a: ['insufficient_quota'] }
  r = await run([[call('run_node', { nodeId: 'a' })], [call('run_node', { nodeId: 'a' })]])
  assert.deepEqual(ran, ['a'])
  assert.equal(requests, 1)
  assert.ok(r.texts.some(t => /生成失败/.test(t)))

  // 源站任务失败/本地旧适配拦截：第一发就收口，不能换模型或另起任务自动重试。
  for (const message of [
    'generation_failed: 源站任务失败（generation_failed；任务号：pj_mock_failed）：状态查询持续异常，上游结果未确认。源站预留已退回，实收 0 点。请保留原任务，联系源站核对；不要自动重试或换模型重新下单。',
    'generation_timeout: 源站任务失败（generation_timeout；任务号：pj_mock_timeout）：上游明确报告生成任务超时。源站实际扣费尚待核对。请保留原任务，不要自动重发。',
    '源站生成失败，请按任务号联系管理员核对',
    '源站暂不支持同期声开关、采样步数、联网搜索或自动时长',
    '源站暂不支持此参考方式',
    '本地下单前校验：当前卡片选择了超长续拍（longVideo），但源站目录未声明该模型支持 extend；本次未提交生成。',
    '连进来的参考素材还没有产物：「人物图」。先生成或上传这些素材，本次未提交生成。',
  ]) {
    plan = { a: [message] }
    r = await run([[call('run_node', { nodeId: 'a' })], [call('run_node', { nodeId: 'new-model-card' })]])
    assert.deepEqual(ran, ['a'])
    assert.equal(requests, 1, '错误后不能再让模型选择另一单收费生成')
    assert.ok(r.texts.some(t => message.startsWith('源站暂不支持') ? t.includes('尚未提交源站') : t.includes(message)))
  }
  plan = { a: ['content_rejected: 源站任务失败（content_rejected；任务号：pj_mock_content）：内容审核未通过。源站预留已退回，实收 0 点。请调整内容后由用户手动重试；不要由 Agent 自动重试或换模型重新下单。'] }
  r = await run([[call('run_node', { nodeId: 'a' })], [call('run_node', { nodeId: 'new-model-card' })]])
  assert.deepEqual(ran, ['a'])
  assert.equal(requests, 1, '审核拒绝后不能由 Agent 自动重试或换模型')
  assert.ok(r.texts.some(t => t.includes('内容审核未通过') && t.includes('pj_mock_content')))
  plan = { a: ['content_rejected: 源站任务失败（content_rejected；任务号：pj_mock_realperson）：参考图片可能含有当前模型不接受的真人内容。源站预留已退回，实收 0 点。'] }
  r = await run([[call('run_node', { nodeId: 'a' })], [call('run_node', { nodeId: 'new-model-card' })]])
  assert.deepEqual(ran, ['a'])
  assert.equal(requests, 1, '具体审核原因不得授权 Agent 自动修改提示词或换模型重发')
  assert.ok(r.texts.some(t => t.includes('参考图片可能含有当前模型不接受的真人内容')))
  plan = { a: ['parameter_unsupported: 源站任务失败（parameter_unsupported；任务号：pj_mock_parameter）：当前生成渠道不支持所选参数组合。源站预留已退回，实收 0 点。请调整卡片参数后由用户手动重试；不要由 Agent 自动删字段、换模型或重新下单。'] }
  r = await run([[call('run_node', { nodeId: 'a' })], [call('run_node', { nodeId: 'new-model-card' })]])
  assert.deepEqual(ran, ['a'])
  assert.equal(requests, 1, '参数组合拒绝后不能由 Agent 自动删字段、换模型或重发')
  assert.ok(r.texts.some(t => t.includes('当前生成渠道不支持所选参数组合') && t.includes('pj_mock_parameter')))
  plan = { a: ['源站任务失败（generation_failed；任务号：pj_mock_batch）：状态查询持续异常，上游结果未确认'] }
  r = await run([[call('run_nodes', { nodeIds: ['a', 'b'], concurrency: 2 })], [call('run_node', { nodeId: 'a' })]])
  assert.deepEqual(ran, ['a', 'b'])
  assert.equal(requests, 1, '批量返回也必须停止后续自动重试')

  // ⑥ 串行批次：首帧那张失败，同一发里排在后面的视频不下单，但这一轮不结束
  plan = { img: ['上游超时'] }
  r = await run([[call('apply_ops', { ops: [] }), call('run_node', { nodeId: 'img' }), call('run_node', { nodeId: 'vid' })]])
  assert.deepEqual(ran, [], 'No order placed from a mixed batch')
  assert.equal(r.outs[1].未执行, true)
  assert.equal(r.outs[2].未执行, true)
  assert.equal(requests, 2, '退回之后交回模型，不是整轮结束')
  // 后端已经串行换模的回执优先于旧文本模型重跑预算，成功也不能再跑同一张。
  plan = {}
  backendReceipt = { version: 1, retries: 1, maxRetries: 10, stop: 'done', models: ['v0', 'v1'] }
  r = await run([[call('run_node', { nodeId: 'a' })], [call('run_node', { nodeId: 'a' })]])
  assert.deepEqual(ran, ['a'], '最终成功回执也禁止助手为同卡重新开启生成预算')
  assert.equal(r.outs[1].code, 'generation_finalized')
  assert.equal(r.outs[1].未执行, true)
  r = await run([[call('run_nodes', { nodeIds: ['a', 'b'], concurrency: 1 })], [call('run_nodes', { nodeIds: ['a', 'c'], concurrency: 1 })]])
  assert.deepEqual(ran, ['a', 'b'], '批量最终回执在下一轮对重复卡生效，整批不重新下单')
  assert.equal(r.outs[1].code, 'generation_finalized')
  plan = { a: ['明确服务故障且已退款'] }
  backendReceipt = { ...backendReceipt, stop: 'exhausted', retries: 10, models: Array.from({ length: 11 }, (_, i) => 'v' + i) }
  r = await run([[call('run_node', { nodeId: 'a' })], [call('run_node', { nodeId: 'a' })]])
  assert.deepEqual(ran, ['a'], '后端重试用尽立即收口，不叠加旧助手重跑次数')
  assert.equal(requests, 1)
  backendReceipt = undefined
  console.log('PASS: 参数没过不算失败；旧执行器重跑最多 ' + AUTO_RERUN_MAX + ' 次；后端最终回执阻止嵌套重试；源站失败/旧适配/额度类立即停止；混批只执行第一种工具')
} finally {
  for (const { tool, run, quote } of saved) { tool.run = run; tool.quote = quote }
  globalThis.fetch = originalFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
