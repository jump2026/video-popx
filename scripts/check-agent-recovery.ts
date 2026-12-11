/** 画布 Agent 断线/重启自动恢复回归：纯状态机 + 前端真实代码结构检查，不碰生产数据库。 */
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { agentHistoryNeedsContinuation } from '../src/domain/agent-history.ts'
import { AgentRunRegistry } from '../src/domain/agent-run.ts'
import { claimsWrote, isAgentStatusQuestion, recoveryAllowsTool } from '../src/domain/agent.ts'

// Production tasks are independent of browser lifetime, even beyond the old grace window.
const detached = new AgentRunRegistry(1000, true)
const persistent = detached.start('background')!
detached.detach('background', 100)
assert.deepEqual(detached.sweep(10_000_000), [])
assert.equal(persistent.signal.aborted, false)
assert.equal(detached.abort('background', 'user-stop'), true)
assert.equal(persistent.signal.reason, 'user-stop')

const runs = new AgentRunRegistry(1000)
const first = runs.start('session-a')!
assert.ok(first)
assert.equal(runs.start('session-a'), null, '同一 running 会话不能被恢复两次')

// 浏览器断开后，宽限期内任务不 abort；GET 心跳把期限继续往后推。
assert.equal(runs.detach('session-a', 100), true)
assert.deepEqual(runs.sweep(1099), [])
assert.equal(first.signal.aborted, false)
assert.equal(runs.touch('session-a', 500), true)
assert.deepEqual(runs.sweep(1499), [])
assert.equal(first.signal.aborted, false)

// 整个宽限期没人回来才停，并带明确原因供服务端区分“用户停止”和“断线过久”。
assert.deepEqual(runs.sweep(1500), ['session-a'])
assert.equal(first.signal.aborted, true)
assert.equal(first.signal.reason, 'reconnect-timeout')
assert.equal(runs.start('session-a'), null, '旧执行退栈前不能让恢复执行插进来')

// 旧执行者的 finally 不能误删后来接棒的新执行者。
assert.deepEqual(runs.finish('session-a', first), { next: null })
const second = runs.start('session-a')!
assert.equal(runs.finish('session-a', first), null)
assert.equal(runs.has('session-a'), true)
assert.equal(runs.abort('session-a', 'user-stop'), true)
assert.equal(second.signal.reason, 'user-stop')
assert.deepEqual(runs.finish('session-a', second), { next: null })

// 跑动中再发一句会立刻 abort 旧执行，但接棒前仍占着互斥；finish 原子换上新 controller。
const old = runs.start('session-steer')!
const steer = { id: 'turn-2', text: '先做这件', skillIds: ['skill-a'], fileRefs: ['notes/a.md'] }
assert.equal(runs.interject('session-steer', steer), 'ok')
assert.equal(old.signal.aborted, true, '转向必须立刻打断正在飞的模型请求')
assert.equal(old.signal.reason, 'steer')
assert.equal(runs.start('session-steer'), null, '旧执行退栈前不能并发启动第二个执行者')
assert.equal(runs.interject('session-steer', steer), 'replay', '同一次 HTTP 重发不能再次打断')
assert.equal(runs.interject('session-steer', { ...steer, text: '偷换正文' }), 'conflict')
assert.equal(runs.interject('session-steer', { ...steer, id: 'turn-3' }), 'full',
  '接棒窗口里第二条新消息应留给前端队列')
const handoff = runs.finish('session-steer', old)?.next
assert.ok(handoff)
assert.deepEqual(handoff.steer, steer)
assert.equal(handoff.controller.signal.aborted, false)
assert.equal(runs.has('session-steer'), true)
assert.equal(runs.finish('session-steer', old), null, '旧 finally 不能删除接棒后的新执行者')
assert.equal(runs.interject('session-steer', steer), 'replay', '接棒后的自动重发也必须被吞掉')
assert.equal(runs.abort('session-steer', 'user-stop'), true)
assert.equal(handoff.controller.signal.reason, 'user-stop')
assert.deepEqual(runs.finish('session-steer', handoff.controller), { next: null })

// 用户在旧执行退栈前又点停止：尚未开跑的接棒必须一起取消。
const cancelling = runs.start('session-cancel-steer')!
assert.equal(runs.interject('session-cancel-steer', { ...steer, id: 'cancel-me' }), 'ok')
assert.equal(runs.abort('session-cancel-steer', 'user-stop'), true)
assert.deepEqual(runs.finish('session-cancel-steer', cancelling), { next: null })

const row = (role: string, items: unknown[] = []) => ({ role, folded: 0, text: '', items: JSON.stringify(items) })
assert.equal(agentHistoryNeedsContinuation([row('user')]), true)
assert.equal(agentHistoryNeedsContinuation([
  row('user'), row('assistant', [{ type: 'function_call', call_id: 'unfinished' }]),
]), true)
assert.equal(agentHistoryNeedsContinuation([
  row('user'), row('assistant', [{ type: 'message', role: 'assistant', content: [] }]),
]), false, '最终答复已经落库时只修 idle，不应再多问模型一轮')

// 恢复不是新用户指令：读操作照常，所有普通画布写操作硬禁；只放行已有 jobId 的收取。
assert.equal(recoveryAllowsTool({}), true)
assert.equal(recoveryAllowsTool({ mutates: true }), false)
assert.equal(recoveryAllowsTool({ mutates: true, recoverySafe: true }), true)

// 模型没调写工具却用完成态措辞时必须被硬闸抓住；读完/用户自己改好不能误报。
assert.equal(claimsWrote('已建卡连线填词。'), true)
assert.equal(claimsWrote('卡已摆好，参考图已连。'), true)
assert.equal(claimsWrote('已经新建节点并填好提示词。'), true)
assert.equal(claimsWrote('已完成画布读取。'), false)
assert.equal(claimsWrote('我已经认全你改好名的图了。'), false)

// 运行中的短状态追问必须走无工具快答；带新动作的长句仍交给正常工具轮。
for (const text of ['在做什么这么慢？', '怎么这么慢', '做到哪了？', '还有没完成的任务吗？', '卡住了吗']) {
  assert.equal(isAgentStatusQuestion(text), true, `应该认成状态追问：${text}`)
}
for (const text of ['继续', '重试', '把第3镜改短', '为什么这么慢，顺便把第3镜改短']) {
  assert.equal(isAgentStatusQuestion(text), false, `不能吞掉新动作：${text}`)
}

const canvas = readFileSync('src/web/canvas.ts', 'utf8')
const recoverAt = canvas.indexOf('async function agtRecover(controller)')
const attachAt = canvas.indexOf('function agtAttachRecovery()', recoverAt)
assert.ok(recoverAt >= 0 && attachAt > recoverAt, '前端自动恢复函数不存在')
const recover = canvas.slice(recoverAt, attachAt)
assert.match(recover, /method: 'GET'/)
assert.doesNotMatch(recover, /\/message|\/confirm/, '恢复循环禁止重复 POST 原用户消息')
assert.match(canvas, /status === 'running'\) agtAttachRecovery\(\)/, '刷新页面后要自动认领 running 会话')
assert.match(canvas, /if \(!streamDone[^\n]+agtRecover\(controller\)/, '正常 EOF 但没有 done 也必须恢复')

const llm = readFileSync('src/gateway/llm.ts', 'utf8')
assert.doesNotMatch(llm, /原因记在服务端日志里了/)
const server = readFileSync('src/server.ts', 'utf8')
assert.match(server, /s\.status === 'running' && !agentRuns\.has\(s\.id\)\) resumeAgentSession\(s\)/,
  '断线超过宽限后，用户回来也必须自动接棒')
// 技术错误串只允许出现在文档/注释之外；实际 UI 文案已经统一成自动恢复状态。
assert.doesNotMatch(recover, /network error|断了：/i)
const agent = readFileSync('src/domain/agent.ts', 'utf8')
assert.match(agent, /恢复阶段画布只读/)
// 工具表的形状 2026-09-16 换成了 offered()（一次升满、之后前缀不再变，见 check-tool-access.ts）。
// 这儿守的实质没变、也不该由这道闸来守全：**恢复时必须按 recoveryAllowsTool 收窄**，
// 而「升满不会把 allowed 挡掉的工具放进来」逐条验在 check-tool-access.ts 第 4 组。
assert.ok(agent.includes('tools: answerOnly ? [] : toolAccess.offered()') && agent.includes('!opt.resume || recoveryAllowsTool'), '恢复/状态快答必须从工具表摘掉不该执行的工具')
assert.ok(!agent.includes('mixedParallelOk'), '生成失败要能截断后续写工具，apply_ops 不能再和生成混跑')
assert.ok(agent.includes('if (generationFailed) return finishGenerationFailure(generationFailed)'),
  '生成失败必须在服务端直接收口，不再进入下一轮 Think')

const sendAt = canvas.indexOf('window.agtSend = () => {')
const composeAt = canvas.indexOf('function agtCompose(text)', sendAt)
const send = canvas.slice(sendAt, composeAt)
assert.ok(send.includes('void agtInterject(it)'), '运行中按发送应直接要求当前任务转向')
const runningSend = send.slice(send.indexOf('if (agtRun)'), send.indexOf('agtRefIds = refs'))
assert.doesNotMatch(runningSend, /agtPendQ\.push/, '正常追加不应要求用户二次操作')

assert.match(canvas, /agtSteerVisual/, '原流断开时也要凭 HTTP 回执立刻画出新 Think')
assert.match(canvas, /steerId: bubble/, '转向必须带稳定身份牌以防自动重发二次打断')
assert.match(server, /reason === 'steer'/, '服务端必须把转向当成正常接棒而不是停止错误')

console.log('✓ Agent 自动恢复与即时转向：断线续跑互斥、单执行器原子接棒、停止取消接棒均通过')
