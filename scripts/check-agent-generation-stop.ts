// agent.ts opens the database on import; keep this offline check away from business data.
import './gate-env.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AUTO_RERUN_MAX, generationConcurrency, generationFailureMessage, runFailedAny, toolFailureMessage, publicAgentMessage } from '../src/domain/agent.ts'

/*
 * 10-08 起：卡级失败还有重跑次数就不收口（她照「怎么重试」在原卡上重跑），
 * 同一张卡这条消息里真发出去失败超过 1 + AUTO_RERUN_MAX 次、或归类是 never（额度 / 凭据）才收口。
 */
const fresh = new Map<string, number>()
const spent = new Map([['a', AUTO_RERUN_MAX + 1], ['b', AUTO_RERUN_MAX + 1], ['c', AUTO_RERUN_MAX + 1]])
const batch = (rows: Record<string, unknown>[]) => [{ tool: 'run_nodes', out: { 每张: rows } }]
const allBad = [
  { id: 'a', 状态: 'failed', 说明: '无效参数', 扣了: 0 },
  { id: 'b', 状态: 'failed', 说明: '无效参数', 扣了: 0 },
  { id: 'c', 状态: 'failed', 说明: '无效参数', 扣了: 0 },
]
assert.equal(generationFailureMessage(batch(allBad), fresh), null, '还有重跑次数的卡级失败不收口')
assert.equal(generationFailureMessage(batch(allBad), new Map([['a', AUTO_RERUN_MAX]])), null, '刚好用到第 AUTO_RERUN_MAX 次失败仍可再跑一次')
const allFailed = generationFailureMessage(batch(allBad), spent)
assert.match(allFailed ?? '', /3 张全部生成失败，失败项本站未扣点/)
assert.match(allFailed ?? '', new RegExp('自动重跑 ' + AUTO_RERUN_MAX + ' 次仍失败'))
assert.match(allFailed ?? '', /原因：/)
assert.doesNotMatch(allFailed ?? '', /调用ID|台账|继续思考/)

const partial = generationFailureMessage(batch([
  { id: 'a', 状态: 'done', 说明: '完成', 扣了: 6 },
  { id: 'b', 状态: 'failed', 说明: '参考图无效', 扣了: 0 },
  { id: 'c', 状态: 'running', 说明: '已有 jobId', 扣了: null },
]), spent)
assert.match(partial ?? '', /成功 1、失败 1、仍在跑 1，失败项本站未扣点/)

const quota = generationFailureMessage(batch([{ id: 'a', 状态: 'failed', 说明: 'insufficient_quota: 额度不足', 扣了: 0 }]), fresh)
assert.ok(quota, '额度类（retry never）第一次就收口：重跑哪张都过不去')

assert.equal(generationFailureMessage([{ tool: 'run_node', out: { 状态: 'done', 说明: '完成', 扣了: 2 }, ids: ['a'] }], fresh), null)
assert.equal(generationFailureMessage([{ tool: 'run_node', out: { 状态: 'failed', 说明: '上游超时', 扣了: 0 }, ids: ['a'] }], fresh), null)
assert.ok(generationFailureMessage([{ tool: 'run_node', out: { 状态: 'failed', 说明: '上游超时', 扣了: 0 }, ids: ['a'] }], spent))
assert.match(generationFailureMessage([{ tool: 'run_node', out: { 出错了: '节点不存在' } }], fresh) ?? '', /这张卡生成失败/, '工具层报错照旧收口')
assert.ok(generationFailureMessage([{ tool: 'run_nodes', out: { 出错了: '兜底', 未执行: true, code: 'rerun_exhausted' } }], spent), '次数用完那道兜底闸收口')
assert.equal(generationFailureMessage([{ tool: 'task_update', out: { 出错了: '台账不存在' } }], fresh), null, '非生成工具失败不走生成熔断')

// 串行截断不看次数：首帧那张失败了，同一发里排在后面的视频不能照样下单
assert.equal(runFailedAny('run_nodes', { 每张: allBad }), true)
assert.equal(runFailedAny('run_node', { 状态: 'failed' }), true)
assert.equal(runFailedAny('run_node', { 出错了: 'concurrency 不对', 未执行: true, 可修正: true }), false)
assert.equal(runFailedAny('apply_ops', { 出错了: 'x' }), false)

// 10-08《废土拾遗》：glm-5.3 把 concurrency 写成 "null" / "3"
assert.equal(generationConcurrency('null', 14), 3)
assert.equal(generationConcurrency('3', 14), 3)
assert.equal(generationConcurrency(' ALL ', 14), 14)
assert.equal(generationConcurrency(null, 2), 2)
assert.throws(() => generationConcurrency('abc', 14))
assert.throws(() => generationConcurrency('0', 14))

// 结构闸：生成失败的判断必须在下一轮 Think 之前，并且混合写工具不能再与生成并跑。
const source = readFileSync(new URL('../src/domain/agent.ts', import.meta.url), 'utf8')
const settleAt = source.indexOf('const generationFailed = generationFailureMessage(')
const nextThinkAt = source.indexOf(`ctx.emit({ type: 'status', message: rounds === 1`, settleAt)
assert.ok(settleAt > 0, '工具落库后应有生成失败熔断')
assert.equal(nextThinkAt, -1, '熔断之后不应在同一段尾部另开 Think；下一次 Think 只由 while 回到顶部触发')
assert.ok(source.includes('if (generationFailed) return finishGenerationFailure(generationFailed)'))
assert.match(source, /if \(!switchedProject && runFailedAny\(call\.name, one\.out\)\) break/,
  '串行工具批次在生成失败后应立即截断后续调用')
assert.ok(!source.includes('mixedParallelOk'), 'apply_ops 不能和生成混跑，否则失败时来不及截断剩余写工具')
// 记次数只记真发出去的：参数没过（未执行）不算失败过
assert.match(source, /const noteRunFailures = [^\n]*\n\s*if \(!out \|\| typeof out !== 'object' \|\| \(out as Record<string, unknown>\)\['未执行'\] === true\) return/)

console.log('✓ 生成失败：有重跑次数就交回她在原卡上重跑；用完 / 额度类 / 结果未确认由服务端收口')
for (const tool of ['run_node', 'run_nodes']) {
  assert.equal(generationFailureMessage([{ tool, out: { 出错了: '尚未加载', 未执行: true, 可修正: true } }], fresh), null)
  assert.ok(generationFailureMessage([{ tool, out: { 出错了: '恢复只读', 未执行: true, 可修正: false } }], fresh))
  const paused = generationFailureMessage([{ tool, out: { 出错了: '本条指令有结果未确认的工具调用，禁止换调用ID重试' } }], fresh)!
  assert.match(paused, /操作已暂停/)
  assert.doesNotMatch(paused, /生成失败|调用ID|台账/)
}
assert.equal(toolFailureMessage('apply_ops', { 出错了: 'bad op', 未执行: true }), '画布修改未保存，尚未提交生成')
assert.equal(toolFailureMessage('apply_ops', { 出错了: 'network' }), undefined, 'Unknown effects must not be called unsaved')
const legacy = '这张卡生成失败。已停止本轮，不会继续思考、更新台账或自动重试。错误：禁止换调用ID重试。当前进度已保留；只有你下一条明确要求重试时才会重新下单。'
assert.match(publicAgentMessage(legacy), /操作已暂停/)
assert.doesNotMatch(publicAgentMessage(legacy), /生成失败|调用ID|台账/)
assert.equal(publicAgentMessage('用户提到调用ID，请解释'), '用户提到调用ID，请解释')
