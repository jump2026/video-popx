/*
 * 运镜参考怎么挑的那道闸（`src/pipeline/breakdown.ts` 的 planMoves）。
 *
 * 为什么值得单独一道：**这段逻辑的输入是模型吐的，错法是「看着像对的」。**
 * 2026-09-19 实跑发现，我们原来把 68.8s 的片子切成 20 段运镜参考，
 * 最短 1.3 秒 —— 卡上写着「绕红色光束横移」，而 1.3 秒里根本读不出任何运镜。
 * 合理的是 5–8 段，段长在 4.5–9s。
 *
 * 所以这道闸判的不是「跑没跑通」，是**挑出来的东西还像不像运镜参考**：
 * 段数、段长上下限、不重叠、落在场景边界上。改 planMoves 的三个常数
 * （MOVE_MIN / MOVE_MAX / MOVE_CAP）或者合并那两道，跑一遍这个。
 *
 * 用例里那 20 段边界和那 5 条 moves **是真数据**，不是编的 ——
 * 2026-09-19 那一跑落下来的 S01–S20 和模型真圈的五条，照抄的。
 */
import { planMoves, type Naming, type Segment } from '../src/pipeline/breakdown.ts'

const MIN = 4, MAX = 10, CAP = 8

const bounds: [number, number][] = [
  [0, 6.45], [6.45, 12.9], [12.9, 15.63], [15.63, 18.97], [18.97, 20.6], [20.6, 22.13],
  [22.13, 24], [24, 26.97], [26.97, 33.7], [33.7, 36.33], [36.33, 39.03], [39.03, 42.57],
  [42.57, 45.17], [45.17, 46.67], [46.67, 52.07], [52.07, 54.97], [54.97, 57.37],
  [57.37, 58.7], [58.7, 63.23], [63.23, 68.82],
]
const segments: Segment[] = bounds.map(([a, b], i) => ({ index: i + 1, in: a, out: b }))
const DUR = 68.82
const naming = (moves: Naming['moves']): Naming =>
  ({ shots: [], groups: [], moves, music: { style: '', section: '', texture: '', role: '' }, summary: '' })
const mv = (from: number, to: number, camera = '推') => ({ from, to, camera, content: '内容', role: '作用' })

let bad = 0
function check(title: string, spans: ReturnType<typeof planMoves>, opts: { minLen?: number } = {}) {
  const lens = spans.map((s) => Math.round((s.out - s.in) * 100) / 100)
  const errs: string[] = []
  if (spans.length > CAP) errs.push(`挑了 ${spans.length} 段，超过 ${CAP}`)
  if (!spans.length) errs.push('一段都没挑出来')
  for (const [i, s] of spans.entries()) {
    const len = lens[i]!
    if (len > MAX + 0.001) errs.push(`第 ${i + 1} 段 ${len}s 超过上限 ${MAX}`)
    if (len < (opts.minLen ?? MIN) - 0.001) errs.push(`第 ${i + 1} 段 ${len}s 短于下限 ${opts.minLen ?? MIN}`)
    const prev = spans[i - 1]
    if (prev && s.in < prev.out - 0.001) errs.push(`第 ${i + 1} 段和上一段重叠`)
    if (s.out > DUR + 0.001 || s.in < -0.001) errs.push(`第 ${i + 1} 段越出片长`)
  }
  console.log(`${errs.length ? '✗' : '·'} ${title}：${spans.length} 段 [${lens.join(' / ')}]`)
  for (const e of errs) console.log(`    ${e}`)
  bad += errs.length
}

// ① 2026-09-19 模型真圈的五条。改之前切出 19.0 / 8.0 / 19.7 / 12.0 / 10.1s，两条破 10s
check('真实那五条', planMoves(naming([mv(1, 4), mv(5, 8), mv(9, 14), mv(15, 18), mv(19, 20)]), segments, DUR))
// ② 脏输入：段号越界、from>to、范围重叠、camera 空
check('脏输入', planMoves(naming([
  { from: 0, to: 2, camera: '', content: 'a', role: '' },
  { from: 5, to: 3, camera: '摇', content: 'b', role: '' },
  { from: 2, to: 4, camera: '推', content: '重叠', role: '' },
  { from: 99, to: 120, camera: '拉', content: '越界', role: '' },
]), segments, DUR))
// ③ 每段来一条 —— 正是要改掉的那个形状，闸必须把它收敛回 CAP 段之内
check('模型一段一条', planMoves(naming(segments.map((s) => mv(s.index, s.index))), segments, DUR))
// ④ 模型一条没给 / 压根没配中转：退回自己并，不许退回「每个场景一段」
check('空 moves', planMoves(naming([]), segments, DUR))
check('naming=null', planMoves(null, segments, DUR))
// ⑤ 片子比一段还短：撑不到 MIN 是允许的，但不许崩、不许越界
const tiny: Segment[] = [{ index: 1, in: 0, out: 2.4 }]
check('两秒的片子', planMoves(naming([mv(1, 1)]), tiny, 2.4), { minLen: 0 })

if (bad) { console.log(`\n${bad} 条不合格`); process.exit(1) }
console.log('\n运镜参考的挑法没问题')
