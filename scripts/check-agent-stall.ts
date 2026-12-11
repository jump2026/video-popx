/**
 * 卡死兜底的闸。**这是整轮唯一的上限，坏了不会有任何症状 —— 只会变回「没反应」。**
 *
 * 为什么要有它：2026-09-16 查 某用户「和媞米对话卡顿」时量到一段 1761 秒
 * （29.4 分钟）的死寂。每一层都是有界的（模型 10 分钟、`waitForJob` 20 分钟），
 * 可整轮没人兜底，而续跑被 `!agentRuns.has()` 永久挡着。
 *
 * 这条闸盯的是最容易写坏的那几处：
 *   · 两档阈值别搞反 —— 反了就是「等视频被误杀 / 等模型要等半小时」
 *   · 进出工具相位要对称，**异常路径也得出来**（出不来就永远按宽的那档量）
 *   · 掐过的不能反复掐
 *   · 接棒（steer）要把活性重新计时，否则新一轮一出生就算卡死
 */
import assert from 'node:assert'
import { AgentRunRegistry } from '../src/domain/agent-run.ts'

const IDLE = 13 * 60_000
const TOOL = 24 * 60_000
const LIMITS = { idleMs: IDLE, toolMs: TOOL }
const S = 'sess-1'

// —— 空闲相位：13 分钟那档 ——
{
  const r = new AgentRunRegistry(60_000, true)
  const t0 = 1_000_000
  const c = r.start(S)!
  r.progress(S, t0)
  assert.deepEqual(r.stalled(LIMITS, t0 + IDLE), [], '刚好压线不该掐')
  assert.deepEqual(r.stalled(LIMITS, t0 + IDLE + 1), [S], '空闲超 13 分钟必须掐')
  // 期间有一帧事件 = 还活着
  r.progress(S, t0 + IDLE)
  assert.deepEqual(r.stalled(LIMITS, t0 + IDLE + 1), [], '报过活性就不该掐')
  assert.equal(c.signal.aborted, false)
}

// —— 工具相位：宽到 24 分钟，正好盖住 waitForJob 的 20 分钟 ——
{
  const r = new AgentRunRegistry(60_000, true)
  const t0 = 2_000_000
  r.start(S)
  r.markTool(S, true, t0)
  const videoDone = t0 + 20 * 60_000          // 一支视频等满 waitForJob 的上限
  assert.deepEqual(r.stalled(LIMITS, videoDone), [], '等视频等满 20 分钟不许误杀')
  assert.deepEqual(r.stalled(LIMITS, t0 + TOOL + 1), [S], '工具相位超 24 分钟才掐')
  // 出了工具就回到窄的那档
  r.markTool(S, false, t0)
  assert.deepEqual(r.stalled(LIMITS, t0 + IDLE + 1), [S], '出工具后必须回到 13 分钟那档')
}

// —— 掐过的不再重复上报 ——
{
  const r = new AgentRunRegistry(60_000, true)
  const t0 = 3_000_000
  const c = r.start(S)!
  r.progress(S, t0)
  const at = t0 + IDLE + 1
  assert.deepEqual(r.stalled(LIMITS, at), [S])
  assert.equal(r.abort(S, 'stalled'), true)
  assert.equal(c.signal.reason, 'stalled', '中止原因要如实写成 stalled，别蹭 reconnect-timeout')
  assert.equal(r.aborted(S), true)
  assert.deepEqual(r.stalled(LIMITS, at + 60_000), [], '已经掐过的不该每 30 秒再掐一次')
}

// —— 接棒要重新计时 ——
{
  const r = new AgentRunRegistry(60_000, true)
  const t0 = 4_000_000
  const c = r.start(S)!
  r.markTool(S, true, t0)                     // 旧一轮死在工具相位里
  r.progress(S, t0)
  assert.equal(r.interject(S, { id: 'x', text: '换个方向', skillIds: [], fileRefs: [] }), 'ok')
  const fin = r.finish(S, c)
  assert.ok(fin?.next, '应当接棒')
  assert.deepEqual(r.stalled(LIMITS, t0 + IDLE + 1), [], '新一轮不该继承旧一轮攒下的静默')
  assert.equal(r.aborted(S), false, '新一轮没被掐过，不是僵尸')
}

// —— 退栈之后表里没人，看门狗无事可做 ——
{
  const r = new AgentRunRegistry(60_000, true)
  const c = r.start(S)!
  r.finish(S, c)
  assert.deepEqual(r.stalled(LIMITS, Date.now() + 10 * 60 * 60_000), [])
  assert.equal(r.aborted(S), false)
}

console.log(`✓ 卡死兜底：空闲 ${IDLE / 60_000} 分钟 / 工具 ${TOOL / 60_000} 分钟两档分得开，接棒重新计时，掐过不重复掐`)
