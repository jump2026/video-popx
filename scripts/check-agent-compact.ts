/** 用 2026-08-18 真故障的消息形状回归：压缩不能留下孤立 function_call_output。 */
import { strict as assert } from 'node:assert'
import {
  compactablePrefix, FIRST_MESSAGE_KEEP_CHARS, firstUserMessageCarry, historyOrder, hoistSummary, INTERRUPTED_CALL_OUTPUT, rebuildAgentInput,
  SYSTEM_ONCE_PREFIX, type StoredAgentMessageLike,
} from '../src/domain/agent-history.ts'

const msg = (role: string, items: Record<string, unknown>[] = [], text = ''): StoredAgentMessageLike => ({
  role, folded: 0, text, items: JSON.stringify(items),
})
const call = (id: string) => ({ type: 'function_call', call_id: id, name: 'list_nodes', arguments: '{}' })
const output = (id: string) => ({ type: 'function_call_output', call_id: id, output: '{}' })

// 名义切点正好落在 assistant/tool 中间；修复后会向后挪到下一条 user，把两组工具调用整个压掉。
const live = [
  msg('user', [], '旧任务'),
  msg('assistant', [call('call_A')]),
  msg('tool', [output('call_A')]),
  msg('assistant', [call('call_B')]),
  msg('tool', [output('call_B')]),
  msg('user', [], '为什么直接生成视频？'),
  msg('user', [], '当前重试'),
]
const old = compactablePrefix(live, 6)
assert.equal(old.length, 5)
const kept = live.slice(old.length)
const rebuilt = rebuildAgentInput(kept)
assert.deepEqual(rebuilt.orphanCallIds, [])
assert.deepEqual(rebuilt.danglingCallIds, [])
assert.equal(rebuilt.input.length, 2)

// 旧版已经切坏的会话也不能再把 400 传给用户：孤立结果跳过，后面的用户问题照常保留。
const dirty = rebuildAgentInput([
  msg('tool', [output('missing_call')]),
  msg('user', [], '接着做'),
])
assert.deepEqual(dirty.orphanCallIds, ['missing_call'])
assert.deepEqual(dirty.danglingCallIds, [])
assert.equal(dirty.input.length, 1)
assert.equal((dirty.input[0].content as { text: string }[])[0].text, '接着做')

/*
 * 部署重启可能落下 assistant function_call、来不及落 tool output；后续用户消息必须还能继续。
 * 2026-09-23 起不再整条丢掉调用，补一条「结果未确认」（抄 Codex）：丢掉的话模型下一轮
 * 看不见自己发过它，跨轮之后执行层那道同 ID 闸也不在了，能拦住重复下单的只剩它自己知道。
 */
const outText = (it: Record<string, unknown>) => String(it.output)
const interrupted = rebuildAgentInput([
  msg('user', [], '开始任务'),
  msg('assistant', [call('call_interrupted')]),
  msg('user', [], '继续'),
])
assert.deepEqual(interrupted.orphanCallIds, [])
assert.deepEqual(interrupted.danglingCallIds, [])
assert.deepEqual(interrupted.interruptedCallIds, ['call_interrupted'])
assert.deepEqual(interrupted.input.map((it) => it.type ?? it.role),
  ['user', 'function_call', 'function_call_output', 'user'])
assert.equal(interrupted.input[2].call_id, 'call_interrupted')
assert.equal(outText(interrupted.input[2]), INTERRUPTED_CALL_OUTPUT)
assert.equal((interrupted.input[3].content as { text: string }[])[0].text, '继续')
// 历史最末尾就是悬着的调用（续跑那条路）也得补上，不能等下一条 user 才结算
const tail = rebuildAgentInput([msg('user', [], '开始'), msg('assistant', [call('call_tail')])])
assert.deepEqual(tail.input.map((it) => it.type ?? it.role), ['user', 'function_call', 'function_call_output'])

/*
 * 并行一批只落了一部分结果：补的那条排在**这一串工具项的最后**，不插在调用和别的结果中间 ——
 * 转 chat/completions 的线路要求 tool_calls 后面紧跟一整组 tool 消息。
 */
const partial = rebuildAgentInput([
  msg('user', [], '三张一起跑'),
  msg('assistant', [call('p1'), call('p2'), call('p3')]),
  msg('tool', [output('p1')]),
  msg('tool', [output('p3')]),
  msg('user', [], '怎么样了'),
])
assert.deepEqual(partial.interruptedCallIds, ['p2'])
assert.deepEqual(partial.input.map((it) => `${it.type ?? it.role}:${it.call_id ?? ''}`), [
  'user:', 'function_call:p1', 'function_call:p2', 'function_call:p3',
  'function_call_output:p1', 'function_call_output:p3', 'function_call_output:p2', 'user:',
])
assert.equal(outText(partial.input[6]), INTERRUPTED_CALL_OUTPUT)

// 上一组欠着、下一组调用又开了：欠的那条要在下一组调用之前结清，不能拖到后面那组里去
const nextBatch = rebuildAgentInput([
  msg('assistant', [call('q1'), call('q2')]),
  msg('tool', [output('q1')]),
  msg('assistant', [call('q3')]),
  msg('tool', [output('q3')]),
])
assert.deepEqual(nextBatch.input.map((it) => `${it.type}:${it.call_id}`), [
  'function_call:q1', 'function_call:q2', 'function_call_output:q1', 'function_call_output:q2',
  'function_call:q3', 'function_call_output:q3',
])

// 空 / 重复 call_id 没法唯一配对：照旧丢掉，不补
const dup = rebuildAgentInput([
  msg('assistant', [call('d1')]),
  msg('tool', [output('d1')]),
  msg('assistant', [call('d1')]),
  msg('assistant', [{ type: 'function_call', call_id: '', name: 'list_nodes', arguments: '{}' }]),
  msg('user', [], '下一步'),
])
assert.deepEqual(dup.danglingCallIds, ['d1', '（空 call_id）'])
assert.deepEqual(dup.interruptedCallIds, [])
assert.deepEqual(dup.input.map((it) => it.type ?? it.role), ['function_call', 'function_call_output', 'user'])

// 被停下那一轮的打断标记（server.ts markInterrupted）：text 空、items 是一条 user 文本，
// 补的结果要落在它前面，标记本身原样进上下文
const stopped = rebuildAgentInput([
  msg('user', [], '出片'),
  msg('assistant', [call('s1')]),
  msg('tool', [{ role: 'user', content: [{ type: 'input_text', text: '［系统］上一项任务被用户手动停止' }] }]),
  msg('user', [], '换个颜色'),
])
assert.deepEqual(stopped.input.map((it) => it.type ?? it.role),
  ['user', 'function_call', 'function_call_output', 'user', 'user'])
assert.match((stopped.input[3].content as { text: string }[])[0].text, /手动停止/)

// 同一份历史重建两次必须逐字相同：补的结果不落库，前缀缓存靠它每次一样
assert.equal(JSON.stringify(rebuildAgentInput([
  msg('user', [], '开始任务'), msg('assistant', [call('call_interrupted')]), msg('user', [], '继续'),
]).input), JSON.stringify(interrupted.input))

// 确认卡恢复没有新 user 时，向前找到当前完整回合，仍不拆工具对。
const pending = [
  msg('user', [], '跑这个节点'),
  msg('assistant', [call('call_C')]),
  msg('tool', [output('call_C')]),
  msg('assistant', [call('call_D')]),
  msg('tool', [output('call_D')]),
]
assert.equal(compactablePrefix(pending, 2).length, 0)

/*
 * 2026-08-31 的真故障形状：轮数上限那条 assistant 消息是我们**自己捏的**，
 * 少写了 `status`。gpt-5.6-sol 不校验，doubao 的 /responses 直接
 * 400 `MissingParameter param=input.status` —— 而它已经落库，此后**每一轮都重放它**，
 * 于是那条会话每发一句都要空转十一分钟（22 发退避重试）。
 * 源头已在 agent.ts 补上，但库里的存量只能在回放这一侧救，所以这一条盯的是回放。
 */
const poisoned = rebuildAgentInput([
  msg('user', [], '接着做'),
  msg('assistant', [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '要我继续吗？' }] }]),
  msg('user', [], '可以并发出图吗？'),
])
assert.equal(poisoned.input.length, 3)
assert.equal(poisoned.input[1].status, 'completed', '自己捏的 assistant 项必须带 status，否则 doubao 整包 400')
// 模型自己吐回来的项本来就带 status，回放不许改动它
const intact = rebuildAgentInput([
  msg('assistant', [{ type: 'message', role: 'assistant', status: 'completed', content: [] }]),
])
assert.equal(intact.input[0].status, 'completed')
// 工具项实测不需要 status（2026-08-31 对照实验），不许顺手塞
const tools = rebuildAgentInput([msg('assistant', [call('call_E')]), msg('tool', [output('call_E')])])
assert.equal(tools.input[0].status, undefined)
assert.equal(tools.input[1].status, undefined)

// 压缩之后原样带回第一条用户消息（2026-10-12）
const script = '《灯塔换班》\n阿岚：迟了一刻钟。\n小舟：路上看见一条搁浅的鲸。'
const at = (role: string, seq: number, folded: number, text: string, items: Record<string, unknown>[] = []): StoredAgentMessageLike => ({ role, seq, folded, text, items: JSON.stringify(items) })
const afterCompact = rebuildAgentInput([
  at('user', 1, 1, '给人看的那一句', [{ role: 'user', content: [{ type: 'input_text', text: script }] }]),
  at('assistant', 2, 1, '好'),
  at('summary', 3, 0, '［之前对话的摘要］……'),
  at('user', 4, 0, '接着写分镜 2'),
])
const first = (afterCompact.input[0].content as { text: string }[])[0].text
assert.ok(first.includes(script), '第一条用户消息被折叠了，回放最前面要原样带回它（取模型当时看到的 items 正文，不是给人看的 text）')
assert.ok(first.includes('#1') && first.includes('不是新的要求'), '带回的那条要标出处、说明不是新指令')
assert.equal(afterCompact.input.length, 3, '首条 + 摘要 + 新的一句')
assert.equal(firstUserMessageCarry([at('user', 1, 0, script), at('user', 2, 0, '再来')]), null, '没被压缩过就不补（它本来就在）')
assert.equal(rebuildAgentInput([at('user', 1, 0, script)]).input.length, 1)
const huge = 'x'.repeat(FIRST_MESSAGE_KEEP_CHARS + 500)
const carried = firstUserMessageCarry([at('user', 7, 1, huge)])!
assert.ok(carried.length < huge.length + 200 && carried.includes('还有 500 字') && carried.includes('read_conversation'), '超长的首条截头，并说清剩多少、怎么回读')

// 压缩后的先后顺序：首条 → 摘要 → 触发压缩的那句 → 之后
// 形状取自真库：用户刚说完就压（10-01 以来 114 次里 33 次），落库是「这句 → 摘要 → 只送一次的规则」
const textOf = (it: Record<string, unknown>) => ((it.content as { text: string }[] | undefined)?.[0]?.text) ?? String(it.type)
const once = at('tool', 13, 0, SYSTEM_ONCE_PREFIX + '做片编排', [{ role: 'user', content: [{ type: 'input_text', text: '编排全文' }] }])
const turnStart = [
  at('user', 1, 1, script),
  at('assistant', 2, 1, '好'),
  at('user', 11, 0, '重抽'),
  at('summary', 12, 0, '［之前对话的摘要］……'),
  once,
]
assert.deepEqual(hoistSummary(turnStart).map((m) => m.seq), [1, 2, 12, 11, 13], '摘要挪到它保留的那段尾巴最前面')
const ordered = rebuildAgentInput(historyOrder(turnStart)).input.map(textOf)
assert.ok(ordered[0].includes(script), '首条照旧在最前')
assert.ok(ordered[1].startsWith('［之前对话的摘要］'), '摘要紧跟首条')
assert.deepEqual(ordered.slice(2), ['编排全文', '重抽'], '只送一次的规则挪过摘要、排在这句前面；这句是最后一项，takeTurnUser 才拿得到它')
// 工具循环中途压的（保留尾巴里有成对的工具项）：摘要也排到尾巴前面，配对不受影响
const midLoop = rebuildAgentInput(historyOrder([
  at('user', 1, 1, script),
  at('user', 20, 0, '做第 3 镜'),
  at('assistant', 21, 0, '', [call('call_M')]),
  at('tool', 22, 0, 'list_nodes → {}', [output('call_M')]),
  at('summary', 23, 0, '［之前对话的摘要］……'),
]))
assert.deepEqual(midLoop.input.map(textOf).slice(1), ['［之前对话的摘要］……', '做第 3 镜', 'function_call', 'function_call_output'])
assert.deepEqual(midLoop.orphanCallIds, [])
// 更早的摘要已经折叠，只挪最新那份；没有摘要、或摘要前面没有没折叠的行，原样
const twice = [at('summary', 5, 1, '旧摘要'), at('user', 30, 0, '再改'), at('summary', 31, 0, '新摘要'), at('assistant', 32, 0, '好')]
assert.deepEqual(hoistSummary(twice).map((m) => m.seq), [5, 31, 30, 32])
assert.deepEqual(hoistSummary([at('user', 1, 0, 'a'), at('assistant', 2, 0, 'b')]).map((m) => m.seq), [1, 2])
assert.deepEqual(hoistSummary([at('user', 1, 1, 'a'), at('summary', 2, 0, 's'), at('user', 3, 0, 'c')]).map((m) => m.seq), [1, 2, 3])

console.log('✓ 工具调用只成对进入历史；孤立结果丢掉，悬着的调用补「结果未确认」，都不会再打出 Responses 400')
console.log('✓ 压缩之后第一条用户消息原样带回；超长的截头并给回读办法')
console.log('✓ 自己捏的 assistant 项回放时补 status —— 存量被毒死的会话下一句话就能活')
console.log('✓ 压缩后摘要排在它保留的那段尾巴前面：首条 → 摘要 → 触发压缩的那句；规则行挪得过去，这句仍是最后一项')
