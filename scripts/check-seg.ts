#!/usr/bin/env node
/*
 * 片段重拍那条胶片条的几何，跑一遍。
 *
 * 为什么要有这个脚本：`canvas.ts` 里那几个 `seg*` 函数的每个边界
 * （4.1 / 4 / 30 / 5 / 排序 / 不重叠）都是有讲究的。
 * 可这些数看着都像"随手挑的"，下一个人很容易顺手改成自己觉得顺眼的值 ——
 * 而改坏的症状不是报错，是**能在画布上拖出一个下单必被拒的段**，
 * 或者更糟：拖出一对重叠段，服务端整单拒，人还以为是网关的毛病。
 *
 * 它不是每轮必跑的闸（那四道在 CLAUDE.md 里），是动过 `canvas.ts` 里
 * `SEG_*` 常量或 `seg*` 函数之后该跑的一次回归。跑法：
 *
 *     node scripts/check-seg.ts
 *
 * 做法是把那一整块从 `canvas.ts` 里按标记行抠出来动态 import ——
 * 不另写一份，否则这份和真代码迟早两张皮，那比没有还坏。
 */
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const lines = readFileSync(resolve(root, 'src/web/canvas.ts'), 'utf8').split('\n')

const from = lines.findIndex((l) => l.startsWith('const SEG_LEN = '))
const last = lines.findIndex((l, i) => i > from && l.startsWith('function segDragEdge('))
const to = lines.findIndex((l, i) => i > last && l === '}')
if (from < 0 || last < 0 || to < 0) {
  console.error('× 在 canvas.ts 里找不到段落几何那一块（从 const SEG_LEN 到 segDragEdge 结尾）')
  console.error('  这块被改过名或挪走了，先把上面三行定位改对，别把这个脚本删了')
  process.exit(1)
}

const names = ['SEG_LEN', 'SEG_MAX', 'SEG_MIN', 'SEG_UI_MIN', 'SEG_CAP', 'SEG_SRC_MIN', 'segSnap', 'segCenti', 'segDownTenth', 'segDownCenti', 'segPin', 'segOrdered', 'segHoles', 'segRoomy', 'segAddAt', 'segEdgeWindow', 'segDragEdge']
const file = resolve(tmpdir(), `popxtv-seg-${process.pid}.mjs`)
writeFileSync(file, lines.slice(from, to + 1).join('\n') + `\nexport {${names.join(',')}}\n`)

let m: Record<string, any>
try {
  m = await import('file://' + file)
} finally {
  rmSync(file, { force: true })
}

let bad = 0
let ran = 0
const eq = (what: string, got: unknown, want: unknown) => {
  ran++
  const a = JSON.stringify(got)
  const b = JSON.stringify(want)
  if (a === b) return
  bad++
  console.error(`× ${what}\n    拿到 ${a}\n    该是 ${b}`)
}
/** 段列表写成紧凑的 `起-止` 串，省得断言里全是大括号 */
const s = (list: { a: number; b: number }[]) => list.map((r) => `${r.a}-${r.b}`).join(' ')
/** 空缝是 [起, 止] 一对，换成同一种串 */
const h = (holes: [number, number][]) => s(holes.map(([a, b]) => ({ a, b })))

// —— 常量：数本身就是规格，改了要连着出处一起改 ——
eq('点一下加出来的段长（缝够 5 秒时）', m.SEG_LEN, 5)
eq('最多几段（第 6 下静静吞掉）', m.SEG_MAX, 5)
eq('下单那道硬下限，秒（不足 4 秒该段不合格）', m.SEG_MIN, 4)
eq('UI 侧下限，比硬线多留 0.1', m.SEG_UI_MIN, 4.1)
eq('一段上限，秒（超过 30 秒该段不合格）', m.SEG_CAP, 30)
eq('源片最短几秒才给做', m.SEG_SRC_MIN, 4)

// —— 取整：全程 0.1 秒网格 + 0.01 秒地板 ——
eq('segSnap 四舍五入到 0.1', m.segSnap(4.23), 4.2)
eq('segSnap 半档向上', m.segSnap(4.25), 4.3)
eq('segDownTenth 向下取到 0.1', m.segDownTenth(4.29), 4.2)
eq('segDownTenth 正好在格上不往下掉一格（1e-6 那个补偿）', m.segDownTenth(4.2), 4.2)
eq('segDownCenti 向下取到 0.01', m.segDownCenti(4.2999), 4.29)

// —— 空缝 ——
eq('空画布上整条都是空缝', h(m.segHoles([], 30)), '0-30')
eq('一段在中间，左右各一条空缝', h(m.segHoles([{ a: 10, b: 15 }], 30)), '0-10 15-30')
/* 这一条两侧都要压到：0–4.2 刚好够得着 4.1（留），9–12 只有 3 秒（滤）。
   只写"不够的那侧"的话，把阈值误改大一截也照样过。 */
eq('4.1 秒是"能插"的分界线，两侧各压一个',
  h(m.segRoomy([{ a: 4.2, b: 9 }, { a: 12, b: 17 }], 30)), '0-4.2 17-30')
eq('  （正好 4 秒的缝也插不进去 —— 差的是那 0.1）',
  h(m.segRoomy([{ a: 4, b: 9 }, { a: 12, b: 17 }], 30)), '17-30')

// —— 点一下加一段 ——
eq('点在正中间：以落点为心，5 秒', s(m.segAddAt([], 15, 30)), '12.5-17.5')
eq('点在片头：夹进空缝，不出界', s(m.segAddAt([], 0.5, 30)), '0-5')
eq('点在片尾：夹进空缝，不出界', s(m.segAddAt([], 29.8, 30)), '25-30')
eq('源片只有 6 秒：段长是 min(5, 空缝) 不是写死 5', s(m.segAddAt([], 3, 6)), '0.5-5.5')
eq('空缝只有 4.5 秒：段长跟着缩到 4.5', s(m.segAddAt([{ a: 0, b: 10 }, { a: 14.5, b: 20 }], 12, 20)), '0-10 10-14.5 14.5-20')
eq('点在已有段上：什么都不加', s(m.segAddAt([{ a: 10, b: 15 }], 12, 30)), '10-15')
eq('点在不足 4.1 秒的缝里：什么都不加', s(m.segAddAt([{ a: 4, b: 9 }, { a: 12, b: 17 }], 10.5, 30)), '4-9 12-17')
{
  const l0 = [{ a: 10, b: 15, p: '' }]
  eq('没加时回的是传进去的那个数组本身（指针那边拿 === 判）', m.segAddAt(l0, 12, 30) === l0, true)
}
{
  let l: any[] = []
  for (const t of [3, 9, 15, 21, 27, 2]) l = m.segAddAt(l, t, 40)
  eq('第 6 下静静吞掉，还是 5 段', l.length, 5)
}
eq('从右往左点两段，存下来是排好序的（每加一段都重排）',
  s(m.segAddAt(m.segAddAt([], 25, 40), 8, 40)), '5.5-10.5 22.5-27.5')

// —— 拖把手 ——
eq('拖起点：落到 0.1 网格上', s(m.segDragEdge([{ a: 10, b: 20 }], 0, 'a', 12.34, 30)), '12.3-20')
eq('拖起点收到 4.1 秒就停（不是 0.1）', s(m.segDragEdge([{ a: 10, b: 20 }], 0, 'a', 19.5, 30)), '15.9-20')
eq('拖终点撑到 30 秒就停', s(m.segDragEdge([{ a: 0, b: 10 }], 0, 'b', 39, 40)), '0-30')
eq('拖起点不许越过前一段', s(m.segDragEdge([{ a: 0, b: 8 }, { a: 12, b: 20 }], 1, 'a', 5, 30)), '0-8 8-20')
eq('拖终点不许越过后一段', s(m.segDragEdge([{ a: 0, b: 8 }, { a: 12, b: 20 }], 0, 'b', 18, 30)), '0-12 12-20')
eq('拖终点不许越过片尾', s(m.segDragEdge([{ a: 20, b: 26 }], 0, 'b', 35, 30)), '20-30')

/*
 * 最后一组：**这几个数在代码里有两份** —— 画布一份（上面那些）、服务端一份
 * （`pipeline/generate.ts` 的 `RETAKE_*`）。两处注释都写了"改一处就得改另一处",
 * 可注释拦不住任何人。分叉的症状不是报错，是**画布上拖得出来、下单时被拒**，
 * 而那时人会去怪网关。所以这里把服务端那份读出来对一遍。
 */
const srv = readFileSync(resolve(root, 'src/pipeline/generate.ts'), 'utf8')
const num = (name: string) => {
  const m = srv.match(new RegExp(`^const ${name} = (-?[0-9.]+)$`, 'm'))
  return m ? Number(m[1]) : `在 generate.ts 里找不到 ${name}`
}
eq('服务端 RETAKE_SEG_MIN 跟画布 SEG_MIN 是同一个数', num('RETAKE_SEG_MIN'), m.SEG_MIN)
eq('服务端 RETAKE_SEG_CAP 跟画布 SEG_CAP 是同一个数', num('RETAKE_SEG_CAP'), m.SEG_CAP)
eq('服务端 RETAKE_SRC_MIN 跟画布 SEG_SRC_MIN 是同一个数', num('RETAKE_SRC_MIN'), m.SEG_SRC_MIN)

if (bad) {
  console.error(`\n× ${bad} 条对不上。这些数画布和下单闸要一致，`)
  console.error('  改数之前两边一起改 —— 不然就是"画布上拖得出来、下单时被拒"。')
  process.exit(1)
}
console.log(`✓ 片段重拍几何 ${ran} 条断言全过（常量、0.1/0.01 取整、空缝、点一下加段、拖把手）`)
