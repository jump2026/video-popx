/*
 * 首字延迟的阶梯拆解 —— 回答「一轮 12.9 秒的固定开销花在哪」。
 *
 * 生产库 1446 个样本回归出来：一轮 = 固定开销 a + 输出 tok × b。
 * doubao-seed-2.1-pro 的 a = 12.9s，占一轮 79%。这脚本把 a 再拆开。
 *
 * 每一级只加一样东西，差值就是那样东西的账：
 *   L0  裸问一句       → 网络 + 中转排队 + 模型最小 prefill
 *   L1  + 指令 28 KB   → 指令的 prefill
 *   L2  + 54 件工具    → 工具表的 prefill（合计 91 KB）
 *   L3  重打一次 L2    → 缓存热了之后还剩多少
 *   L4  + 3 万 token 历史 → 真实画布会话的样子
 *
 * 三个时间戳，别混：
 *   headers  = fetch() 落地（响应头到手）—— 网络 + 中转 + 模型 prefill 全在里面
 *   first    = 第一个 delta（含 reasoning）—— 模型真正开口
 *   done     = 整条流收完
 *
 * **不测「一轮」，只测「开口前」。** maxOutputTokens 压到 64，
 * 吐字那一段（b）在回归里已经量准了，这里再量一次只是浪费钱。
 */
import { converse } from '../src/gateway/llm.ts'
import { AGENT_TOOLS, instructions } from '../src/domain/agent.ts'
import { agentSessions, films, users } from '../src/db/index.ts'
import { config } from '../src/config.ts'

const MODEL = process.argv[2] ?? 'doubao-seed-2.1-pro'
const REPS = Number(process.argv[3] ?? 2)

/* 工具表照 agent.ts 的形状重建（toolDefs 是模块私有的） */
const tools = AGENT_TOOLS.map((t: any) => ({
  name: t.name, description: t.description, parameters: t.parameters, strict: true,
}))
/** 网络地板：跟中转握一次手，什么都不算 */
async function netFloor() {
  const t = Date.now()
  try { await fetch(new URL(config.llm.baseUrl).origin, { method: 'HEAD' }) } catch {}
  return Date.now() - t
}

interface Mark { headers: number; first: number; done: number; inTok: number; cached: number; outTok: number }

async function shot(label: string, opts: { instr?: string; withTools?: boolean; pad?: number }): Promise<Mark> {
  const t0 = Date.now()
  let headers = -1
  const real = globalThis.fetch
  globalThis.fetch = (async (u: any, i: any) => {
    const r = await real(u, i)
    if (headers < 0 && String(u).includes('/responses')) headers = Date.now() - t0
    return r
  }) as typeof fetch
  let first = -1
  const filler = opts.pad ? '。'.repeat(opts.pad) : ''
  const input: Record<string, unknown>[] = []
  if (filler) input.push({ role: 'user', content: [{ type: 'input_text', text: '以下是背景资料，不用回应：' + filler }] })
  input.push({ role: 'user', content: [{ type: 'input_text', text: '只回两个字：收到' }] })
  try {
    const r = await converse({
      model: MODEL,
      instructions: opts.instr,
      input,
      tools: opts.withTools ? tools : undefined,
      toolChoice: opts.withTools ? 'auto' : undefined,
      maxOutputTokens: 64,
      effort: 'low',
      onDelta: () => { if (first < 0) first = Date.now() - t0 },
    })
    return { headers, first, done: Date.now() - t0, inTok: r.usage.inputTokens ?? 0, cached: r.usage.cachedTokens ?? 0, outTok: r.usage.outputTokens ?? 0 }
  } finally { globalThis.fetch = real }
}

/* 指令要真的 —— 它随工程变（画布上有什么节点会写进去）。
   **拿快照库建会话**，别在生产库上写行：这脚本要跑很多遍。 */
const film = films.get(process.argv[4] ?? '')!
if (!film) { console.error('用法: ttft-ladder.ts <model> <reps> <filmId>（DATA_DIR 指到快照）'); process.exit(1) }
const user = users.get(film.ownerSub!)!
const sid = agentSessions.create(user.sub, film.id, '', '')
const ctx = { user, session: agentSessions.get(sid.id)!, emit: () => {}, gate: () => ({ ok: true }), signal: AbortSignal.timeout(600000) }
const instr = instructions(ctx as never)
console.log(`模型 ${MODEL}   指令 ${Buffer.byteLength(instr)} B   工具 ${tools.length} 件 / ${Buffer.byteLength(JSON.stringify(tools))} B`)
console.log(`中转握手地板 ${await netFloor()}ms\n`)

const LADDER: [string, any][] = [
  ['L0 裸问一句', {}],
  ['L1 +指令', { instr }],
  ['L2 +指令+工具', { instr, withTools: true }],
  ['L3 L2 重打(热缓存)', { instr, withTools: true }],
  ['L4 +3万 token 历史', { instr, withTools: true, pad: 20000 }],
]
console.log('级别                  响应头    首字    收完   输入tok  缓存tok  输出tok')
for (const [label, o] of LADDER) {
  const runs: Mark[] = []
  for (let i = 0; i < REPS; i++) runs.push(await shot(label, o))
  const med = (f: (m: Mark) => number) => Math.round(runs.map(f).sort((a, b) => a - b)[Math.floor(runs.length / 2)])
  console.log(`${label.padEnd(20)} ${String(med((m) => m.headers)).padStart(6)}ms ${String(med((m) => m.first)).padStart(6)}ms ${String(med((m) => m.done)).padStart(6)}ms ${String(med((m) => m.inTok)).padStart(8)} ${String(med((m) => m.cached)).padStart(8)} ${String(med((m) => m.outTok)).padStart(7)}`)
}
