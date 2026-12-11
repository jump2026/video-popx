import {normalizeSmartTimeline} from './smart-cut.ts'
import { graphInverse } from './graph-history.ts'
import { validateDirectorScene } from './director.ts'
import {applyDirectorCommands} from './director-commands.ts'
import {ensureDirectorIdentity} from '../web/director-identity.js'
import { randomUUID } from 'node:crypto'
import { artifacts, assets as assetsDb, canvases, db, edges, films, nodes, shots } from '../db/index.ts'
import {
  boxOf, fitFrame, GRID_GAP_X, GROUP_LAYOUTS, gridPositions, griddedGroup, GROUP_HEAD, GROUP_PAD, groupHasPorts, storyboardKind, type Box, type GroupLayout,
} from './groups.ts'
import { expandGroupSources } from './group-sources.ts'
import { hasMentions, remapInputMentions, repairUnambiguousNodeMentionNames, resolveMentions, slotsOf } from './mentions.ts'
import { recomputeModes, type Mode } from './modes.ts'
import { isNodeType, NODE_SPECS, validateParams } from './nodeTypes.ts'
import { isHidden } from './models.ts'
import { adoptModel3dScheme } from './model3d-land.ts'
import { gatewayModeFor, refusedVideoModes } from './refusals.ts'
import type { GraphEdge, GraphNode, NodeType, Shot } from './types.ts'

/** 节点图的读写与布局。读取画布不再根据分镜行自动铺旧流水线。 */

/**
 * 这部片的画幅。出画面的卡没自己设 `aspectRatio` 时按它算尺寸 ——
 * 见 `groups.ts` 的 `boxOf`（竖片组框包不齐那件事）。
 */
export const filmRatio = (filmId: string): string | null => films.get(filmId)?.aspectRatio ?? null

const COL_GAP = 90
const ROW_GAP = 60

/**
 * 新卡落点：**源卡右边，间隙 100，上边对齐，压着人就往下让。**
 *
 * 新落点一律用 100 这一档，竖向偏移 0。原来的 `COL_GAP` 是 90，
 * 留给「重新布局」那条路（改它会让每张老图重排一遍，不值）。
 *
 * 为什么必须有这道计算：**摆放这件事我们放在模型手里，而模型两样都不知道** ——
 * `read_canvas` 以前不报坐标，`apply_ops` 的例子写着 `"x":0,"y":0`，
 * `nodes.create` 缺省也是 (0,0)，`z = max+1` 保证新卡画在最上面。
 * 于是 Agent 每出一张卡都盖在别人身上（2026-08-17 现场：《朽木露琪亚PV.》
 * 15:03:41 那张落在 (1660,300)，和 14:25:08 那张 (1620,320) 重叠 280×330）。
 * **摆放在打开着的那一页算**最稳，页面知道视口也知道每张卡的矩形。
 * 而是因为**摆放在打开着的那一页算**，页面知道视口也知道每张卡的矩形。
 * 我们没有那一页，那就让服务端来算。
 */
const NEW_GAP_X = 100

const hits = (a: Box, b: Box, pad = 0) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad

/**
 * 找一块不压着别人的空地。
 *
 * 占用表里**组框也算**（`type === 'group'`）—— 这是和 `breakdownLand.clearY()` 的差别，
 * 那一条 `filter(n.type !== 'group')` 把面板排除在外，所以它躲卡不躲框。
 * 用户 2026-08-17 报的「新卡叠在我原来素材卡的面板之上」说的正是框：
 * 《未命名项目 2》的「视频组」是 710×2928 一条竖板，横扫画布上别的东西。
 *
 * 扫的顺序是「先往下让、让不开再往右挪一列」，两个方向都有上限；
 * 全撞光了就落到整张图右缘外面 —— 那儿一定是空的，不会为了「找得到」而返回一个压人的位置。
 *
 * @param near 锚在谁右边。传 null = 从整张图的右缘外面开始
 * @param canvasId 只跟**这一张画布**上的卡片比位置。不给 = 整部片 ——
 *   多画布之后那是错的（会为了躲开另一张画布上的卡而空出一大片），
 *   但留着不给的那一支，是因为 agent 那一处传的锚本来就在默认画布上（脚本卡建卡时显式传画布，见 scriptCard.ts）。
 */
export function findFreeSpot(
  filmId: string,
  size: { w: number; h: number },
  near?: GraphNode | null,
  canvasId?: string | null,
): { x: number; y: number } {
  const fr = filmRatio(filmId)
  const cid = canvasId ?? near?.canvasId ?? null
  const taken = nodes.list(filmId, cid).map((n) => boxOf(n, fr))
  const bbox = taken.length
    ? {
        x2: Math.max(...taken.map((b) => b.x + b.w)),
        y1: Math.min(...taken.map((b) => b.y)),
      }
    : { x2: 0, y1: 0 }
  const anchor = near
    ? { x: near.x + (near.w ?? NODE_SPECS[near.type].size.w) + NEW_GAP_X, y: near.y }
    : taken.length
      ? { x: bbox.x2 + NEW_GAP_X, y: bbox.y1 }
      : { x: 0, y: 0 }

  const colStep = size.w + NEW_GAP_X
  for (let c = 0; c < 8; c++) {
    for (let r = 0; r < 12; r++) {
      const box = { x: anchor.x + c * colStep, y: anchor.y + r * (size.h + ROW_GAP), ...size }
      if (!taken.some((t) => hits(box, t))) return { x: box.x, y: box.y }
    }
  }
  return { x: bbox.x2 + NEW_GAP_X, y: bbox.y1 }
}

/**
 * 一批新卡的落点计划：**建卡的时候就按「整理画布」那套摆，不是摆完再整理。**
 *
 * 2026-08-24 用户拍板。原来一批卡是一张一张走 `findFreeSpot` 的 ——
 * 每张各自「先往下让、让不开再往右挪一列」，从自己的锚点起算。事务里 `nodes.list`
 * 读得到前一张，所以它们不会重叠，但**每张的起算点不一样**：列不对齐、行不同高，
 * 十张卡出来是十个台阶。用户看到的就是「Agent 干活放得不整齐」。
 *
 * 这里改成整批共用一个网格，网格的讲究直接抄 `chooseLayout` 那套（同一组常数）：
 * 一列 `CAP` 张封顶、列内行距 `ROW_GAP`、列宽 = 这一列最宽那张 + `COL_GAP`。
 * 于是同一批卡出来就是整理完的样子，事后再点一次「整理画布」也不会再动它们。
 *
 * **老卡一个都不动。** 整理画布那条路会重排全图（还有 `MARGIN` 那道闸挡着，
 * 免得为了赢 1 分把用户手摆的 56 张洗一遍），这里只决定新卡落在哪，
 * 所以不需要那道闸 —— 撞上老卡就跳一行，跳满一列就换下一列。
 *
 * @param near 锚在谁右边。null = 从整张图的右缘外面开始（和 `findFreeSpot` 同口径）
 */
export interface BatchPlan {
  /** 当前列的左缘 */
  x: number
  /** 当前列内下一张卡的上缘 */
  y: number
  /** 每一列都从这条基线开始，列与列之间才对得齐 */
  top: number
  /** 当前列已知最宽的那张，收列时用来算下一列的左缘 */
  colW: number
  /** 当前列已经放了几张 */
  n: number
  /** 批前就占着的格子 + 这一批已经落下的，用来躲 */
  taken: Box[]
}

/**
 * @param taken 占用表。**同一批里的几块网格要共用同一个数组** ——
 *   各建各的会让两块网格互相压上（各自只看得见自己落下的卡）。
 */
export function startBatchPlan(
  filmId: string,
  near?: GraphNode | null,
  /** 缺省是整部片。多画布下调用方要自己按画布算好传进来（applyOps 就是这么干的） */
  taken = nodes.list(filmId).map((n) => boxOf(n, filmRatio(filmId))),
): BatchPlan {
  const bbox = taken.length
    ? {
        x2: Math.max(...taken.map((b) => b.x + b.w)),
        y1: Math.min(...taken.map((b) => b.y)),
      }
    : { x2: 0, y1: 0 }
  /*
   * 间隙这里用 `COL_GAP`（90）而不是 `findFreeSpot` 那个 `NEW_GAP_X`（100）。
   * `findFreeSpot` 那条路照旧用 100；
   * 但这条路的整件事就是「按整理画布的逻辑摆」，而整理画布的列距是 90 ——
   * 两个数混着用，第二批的列会比第一批的列差 10px，看着就是没对齐（当场量到 712 vs 722）。
   * 这一件图的是整齐，那就整齐到底，全图一个节拍。
   */
  const origin = near
    ? { x: near.x + (near.w ?? NODE_SPECS[near.type].size.w) + COL_GAP, y: near.y }
    : taken.length
      ? { x: bbox.x2 + COL_GAP, y: bbox.y1 }
      : { x: 0, y: 0 }
  return { x: origin.x, y: origin.y, top: origin.y, colW: 0, n: 0, taken }
}

/** 收掉当前列，把游标挪到下一列的顶上 */
const nextColumn = (p: BatchPlan) => {
  p.x += (p.colW || 0) + COL_GAP
  p.y = p.top
  p.colW = 0
  p.n = 0
}

export function nextBatchSpot(plan: BatchPlan, size: { w: number; h: number }): { x: number; y: number } {
  /*
   * 上限 = CAP 列 × CAP 行。撞满了说明这一片全是老卡，
   * 退回整张图右缘外面（那儿一定是空的），宁可摆远也不摆在别人身上。
   */
  for (let guard = 0; guard < CAP * CAP; guard++) {
    if (plan.n >= CAP) nextColumn(plan)
    const box = { x: plan.x, y: plan.y, ...size }
    if (plan.taken.some((t) => hits(box, t))) {
      // 跳一行（保住列内的行距），跳满一列换下一列
      plan.y += size.h + ROW_GAP
      plan.n++
      continue
    }
    plan.taken.push(box)
    plan.y += size.h + ROW_GAP
    plan.colW = Math.max(plan.colW, size.w)
    plan.n++
    return { x: box.x, y: box.y }
  }
  const x2 = plan.taken.length ? Math.max(...plan.taken.map((b) => b.x + b.w)) : 0
  const at = { x: x2 + COL_GAP, y: plan.top }
  plan.taken.push({ ...at, ...size })
  return at
}

/**
 * 一列最多几张卡。超过就折行 —— 见 `wrapColumns`。
 *
 * 取 8，因为一列 8 张卡在 100% 下已经要滚两屏才看得完。
 */
const CAP = 8

/**
 * 一种排法。四个旋钮，组合出 `PLANS` 那 8 种：
 *
 * - `order: false` —— 老规矩，同列内保持原有上下顺序。
 * - `order: true` —— 重心法：按上游（回扫那遍按下游）在各自列里的名次均值重排。
 *   这是分层布局的第三步（交叉削减），我们一直缺这一步。
 * - `lanes: true` —— 跨了列的边在中间每一列插一个**虚位**，让这条长线也参与
 *   上面那个均值，于是实卡会自动从它的路上让开。
 * - `laneH > 0` —— 虚位还占一段高度，等于给这条长线留出一条道。
 *   占了更空、但超密的图（一列十几张卡）靠它才排得开。
 * - `layer` —— 列号本身换一种算法：`left` 是最长路径（尽量靠左），
 *   `right` 是贴着下游倒推（尽量靠右）。两种都保证边的两端至少差 1 列。
 * - `cap` —— 太高的列折进右边几条子列，见 `wrapColumns`。
 *
 * 八种都算一遍再挑，是因为**没有一种在所有图上都最好** ——
 * 拿用户 18 部真片量过（2026-08-17）：`同列排序` 在 4 部上赢、`老规矩` 3 部、
 * `折行` 3 部、`长线占位` / `靠右分层` / `靠右折行` 各 1 部，
 * `长线留道`、`靠右留道` 一部没赢（留着是因为它们在超密图上是唯一排得开的那条路，
 * 而超密图正是最需要整理的那种），剩下 5 部是「本来就整齐，谁也别动它」。
 */
interface Plan {
  name: string
  order: boolean
  lanes: boolean
  laneH: number
  /** 列号用哪一种：`left` = 尽量靠左（最长路径），`right` = 尽量靠右（贴着下游） */
  layer?: 'left' | 'right'
  /** 一列最多几张卡，超了就折进右边一条新的子列。0 = 不折 */
  cap?: number
}
const PLANS: Plan[] = [
  { name: '老规矩', order: false, lanes: false, laneH: 0 },
  { name: '同列排序', order: true, lanes: false, laneH: 0 },
  { name: '长线占位', order: true, lanes: true, laneH: 0 },
  { name: '长线留道', order: true, lanes: true, laneH: 200 },
  { name: '靠右分层', order: true, lanes: false, laneH: 0, layer: 'right' },
  { name: '靠右留道', order: true, lanes: true, laneH: 200, layer: 'right' },
  { name: '折行', order: true, lanes: false, laneH: 0, cap: CAP },
  { name: '靠右折行', order: true, lanes: false, laneH: 0, layer: 'right', cap: CAP },
]

/**
 * 太高的列折进右边几条子列。
 *
 * 为什么非折不可：列号是 DAG 的深度，**图有多深就只能有多少列**。
 * 「白瓷·伊莎登场战」58 个节点、深度只有 4 —— 那 58 张卡无论怎么排序、
 * 怎么给长线让道，都只能挤在 4 列里，平均一列 14 张。截图（`/tmp/a-白瓷.png`）
 * 上就是一面 25 张卡高的墙，一屏装十几张，用户得上下滚着找。
 *
 * 同一列里的两个节点之间**不可能有边**（两种列号算法都保证边的两端至少差 1 列），
 * 所以把一列切成几条挨着的子列，「排在所有上游右边」这条规矩一根边都碰不到。
 * 切完之后深一层的列号整体右移，长线借虚位那一套照旧按新列号算。
 *
 * 切法是「按当前上下顺序切成均匀几段」：本来上下挨着的卡还是挨着，
 * 而段内的上下顺序随后照旧交给重心法排。更聪明的切法（按下游聚类）留给分数去判 ——
 * 折行只是 8 种排法里的 2 种，赢不过别的就不会被选中。
 */
function wrapColumns(laid: GraphNode[], depth: Map<string, number>, cap: number, seed: Map<string, { x: number; y: number }>) {
  const out = new Map<string, number>()
  const cols = new Map<number, GraphNode[]>()
  for (const n of laid) {
    const d = depth.get(n.id) ?? 0
    cols.set(d, [...(cols.get(d) ?? []), n])
  }
  let slot = 0
  for (const d of [...cols.keys()].sort((a, b) => a - b)) {
    const col = cols.get(d)!
    col.sort((a, b) =>
      (seed.get(a.id)?.y ?? a.y) - (seed.get(b.id)?.y ?? b.y) || a.createdAt - b.createdAt)
    const parts = Math.ceil(col.length / cap)
    const each = Math.ceil(col.length / parts) // 均分，别切出一条只剩 1 张的尾巴
    col.forEach((n, i) => out.set(n.id, slot + Math.floor(i / each)))
    slot += parts
  }
  return out
}

/**
 * 这张图看起来有多难读。**分越低越好**，用来在几种排法之间挑一个。
 *
 * 四项的权重按「一眼看上去有多刺眼」定，不是随手写的：
 *
 * - **压着的卡 4 分** —— 一张卡被另一张遮住，用户的第一反应是「它没了」。最贵。
 * - **往回绕的线 2 分** —— 破掉「素材从左往右流」这条视觉约定，图就得靠读边理解。
 * - **交叉 1 分** —— 缠，但每一根还看得清自己从哪儿来。
 * - **一列里超出 `CAP` 的每张卡 1 分** —— 这一项是 2026-08-17 补的，
 *   补它的理由有截图：`/tmp/a-白瓷.png` 是一面 25 张卡高的墙，分数上却比现状低，
 *   因为前三项全在说「线很干净」（倒流 33→0），而墙本身它一个字都看不见。
 *   一列 25 张，一屏装十几张，用户得上下滚着找 —— 那是比几个交叉更难读的东西。
 *   顺带它也是交叉的根：每一条要跨过这列的线都得从墙里穿。
 *
 * 开销是 O(边²)：量到的最大真项目 275 条边 = 3.8 万对，八种排法一起也就几十万次，
 * 一次点击里跑得完。
 */
interface Cost {
  /** 加权总分，挑排法就看它 */
  score: number
  cross: number
  /** 往回绕的线 */
  back: number
  /** 压着的卡有几对 */
  over: number
  /** 各列里超出 `CAP` 的卡数之和 */
  tall: number
}

function penalty(list: GraphNode[], links: GraphEdge[], pos: Map<string, { x: number; y: number }>): Cost {
  const box = new Map<string, Box>()
  for (const n of list) {
    if (n.type === 'group') continue // 背景框不参与：它是算出来的，压不压着人不由它决定
    const p = pos.get(n.id)
    if (!p) continue
    const b = boxOf(n)
    box.set(n.id, { x: p.x, y: p.y, w: b.w, h: b.h })
  }

  /*
   * 边按「源右缘中点 → 目标左缘中点」当直线段数。画布上画的是贝塞尔，
   * 但两条线穿不穿只由四个端点在两侧的排布决定，曲线那点弯只影响观感 ——
   * 用直线段判，和眼睛看到的缠不缠是同一件事。
   */
  const segs: { s: string; t: string; x1: number; y1: number; x2: number; y2: number }[] = []
  for (const e of links) {
    const s = box.get(e.sourceId)
    const t = box.get(e.targetId)
    if (!s || !t) continue
    segs.push({ s: e.sourceId, t: e.targetId, x1: s.x + s.w, y1: s.y + s.h / 2, x2: t.x, y2: t.y + t.h / 2 })
  }

  const side = (ax: number, ay: number, bx: number, by: number, px: number, py: number) =>
    (bx - ax) * (py - ay) - (by - ay) * (px - ax)
  let cross = 0
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i]
      const c = segs[j]
      /* 共享端点的一对不算：那是扇出/汇入，本来就该在一点上聚，不是版面问题。
         算进去的话「一个源接六张图」这种最正常的形状会被判成一团乱 */
      if (a.s === c.s || a.s === c.t || a.t === c.s || a.t === c.t) continue
      const d1 = side(c.x1, c.y1, c.x2, c.y2, a.x1, a.y1)
      const d2 = side(c.x1, c.y1, c.x2, c.y2, a.x2, a.y2)
      const d3 = side(a.x1, a.y1, a.x2, a.y2, c.x1, c.y1)
      const d4 = side(a.x1, a.y1, a.x2, a.y2, c.x2, c.y2)
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) cross++
    }
  }

  const back = segs.reduce((n, s) => n + (s.x2 < s.x1 ? 1 : 0), 0)

  const bs = [...box.values()]
  let over = 0
  for (let i = 0; i < bs.length; i++) {
    for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i]
      const c = bs[j]
      if (a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h) over++
    }
  }

  /*
   * 列是按左缘聚出来的，不是拿列号算的 —— 因为「原地不动」那一版没有列号，
   * 它是用户手摆的坐标。两边得用同一把尺量，不然比的是两件事。
   * 8 是聚档粒度（栅格步长），差几像素的算同一列。
   */
  const cols = new Map<number, number>()
  for (const b of bs) {
    const k = Math.round(b.x / 8)
    cols.set(k, (cols.get(k) ?? 0) + 1)
  }
  const tall = [...cols.values()].reduce((n, c) => n + Math.max(0, c - CAP), 0)

  return { score: cross + back * 2 + over * 4 + tall, cross, back, over, tall }
}

/**
 * 同列内按「邻居在各自列里的名次均值」重排（重心法）。
 *
 * 来回扫 6 遍，奇数遍看下游、偶数遍看上游 —— 只朝一个方向扫的话，
 * 最后一列永远按初始顺序躺着，它那些入边该让的位一直没让。
 */
function barycenter(
  columns: Map<number, Slot[]>,
  keys: number[],
  up: Map<string, string[]>,
  down: Map<string, string[]>,
) {
  const rank = new Map<string, number>()
  const stamp = (d: number) => columns.get(d)!.forEach((s, i) => rank.set(s.id, i))
  for (const d of keys) stamp(d)
  for (let pass = 0; pass < 6; pass++) {
    const forward = pass % 2 === 0
    const nb = forward ? up : down
    for (const d of forward ? keys : [...keys].reverse()) {
      const col = columns.get(d)!
      const bary = new Map<string, number>()
      col.forEach((s, i) => {
        const ns = nb.get(s.id) ?? []
        // 这一遍方向上没有邻居的（源头、末端）留在原名次，别把它一路甩到最上面
        bary.set(s.id, ns.length ? ns.reduce((t, k) => t + (rank.get(k) ?? 0), 0) / ns.length : i)
      })
      col.sort((a, b) => bary.get(a.id)! - bary.get(b.id)! || rank.get(a.id)! - rank.get(b.id)!)
      stamp(d)
    }
  }
}

/** 一列里的一个位子：要么是一个真节点，要么是长边在这一列借的虚位 */
interface Slot {
  id: string
  node: GraphNode | null
  d: number
}

/**
 * 按一种排法把坐标算出来。列号已经定了，这儿只决定同列的上下顺序和实际 y。
 *
 * `seed` 是「同列内先按谁的 y 排」那个起点。传当前位置就是「保持原有上下顺序」；
 * 挑出一个更好的排法之后拿它当新起点再算一轮，这条路才收敛得到不动点（幂等）。
 */
function place(
  list: GraphNode[],
  laid: GraphNode[],
  links: GraphEdge[],
  depth: Map<string, number>,
  plan: Plan,
  seed: Map<string, { x: number; y: number }>,
  members: Map<string, GraphNode[]>,
  unitBox: Map<string, { w: number; h: number }>,
  fr?: string | null,
): Map<string, { x: number; y: number }> {
  const byId = new Map(list.map((n) => [n.id, n]))
  const slots: Slot[] = laid.map((n) => ({ id: n.id, node: n, d: depth.get(n.id) ?? 0 }))
  const up = new Map<string, string[]>()
  const down = new Map<string, string[]>()
  const link = (s: string, t: string) => {
    up.set(t, [...(up.get(t) ?? []), s])
    down.set(s, [...(down.get(s) ?? []), t])
  }
  let virt = 0
  for (const e of links) {
    const s = byId.get(e.sourceId)
    const t = byId.get(e.targetId)
    if (!s || !t || s.type === 'group' || t.type === 'group') continue
    const ds = depth.get(e.sourceId) ?? 0
    const dt = depth.get(e.targetId) ?? 0
    if (!plan.lanes || dt - ds <= 1) {
      link(e.sourceId, e.targetId)
      continue
    }
    // 中间每一列借一个虚位，串成链
    let prev = e.sourceId
    for (let d = ds + 1; d < dt; d++) {
      const id = `~${virt++}`
      slots.push({ id, node: null, d })
      link(prev, id)
      prev = id
    }
    link(prev, e.targetId)
  }

  const columns = new Map<number, Slot[]>()
  for (const s of slots) columns.set(s.d, [...(columns.get(s.d) ?? []), s])
  const keys = [...columns.keys()].sort((a, b) => a - b)
  /* 起始顺序：同列内保持原有上下顺序，重排后节点不会互相跳位置。
     虚位没有旧位置，一律排在真节点后面 —— 它只是给长线借的道，先不抢位 */
  const rowKey = (s: Slot) => (s.node ? (seed.get(s.node.id)?.y ?? s.node.y) : Number.MAX_SAFE_INTEGER)
  for (const d of keys) {
    columns.get(d)!.sort((a, b) =>
      rowKey(a) - rowKey(b) || (a.node && b.node ? a.node.createdAt - b.node.createdAt : 0))
  }
  if (plan.order) barycenter(columns, keys, up, down)

  const pos = new Map<string, { x: number; y: number }>()
  let x = 0
  for (const d of keys) {
    let y = 0
    let width = 0
    for (const s of columns.get(d)!) {
      if (!s.node) {
        y += plan.laneH ? plan.laneH + ROW_GAP : 0 // 虚位：只占道，不落坐标
        continue
      }
      // 组按整块的尺寸占位（`unitBox`），散卡按自己的
      const b = unitBox.get(s.node.id) ?? boxOf(s.node, fr)
      pos.set(s.id, { x, y })
      y += b.h + ROW_GAP
      width = Math.max(width, b.w)
    }
    x += width + COL_GAP
  }

  /*
   * 组内成员跟着自己那个框走。两种组的跟法不一样：
   *
   * - **网格组**（分镜图组，以及任何显式写了 `groupLayoutMode:"grid"` 的组）：
   *   成员在框里重摆成网格。网格原点往里缩一圈（`GROUP_PAD` / `GROUP_HEAD`），
   *   缩完 `refitGroups` 贴出来的框正好等于上面那个 `unitBox` —— 两边算的是同一个矩形，
   *   框才不会横着长出去盖住别人。不缩的话框会各自往外涨出 GROUP_PAD，
   *   两列之间只剩 2 个单位，贴出来是一条共用的边（/tmp/grp2.png 那一版）。
   * - **手建分组**：按**同一个位移**整块平移，组内相对排布一个像素都不动。
   *   用户自己摆的组内布局，整理画布没有理由替他重摆。
   */
  for (const [gid, kids] of members) {
    const p = pos.get(gid)
    const g = byId.get(gid)
    if (!p || !g) continue
    if (griddedGroup(g)) {
      const grid = gridPositions(kids, { x: p.x + GROUP_PAD, y: p.y + GROUP_PAD + GROUP_HEAD }, fr)
      for (const m of grid.moves) pos.set(m.id, { x: m.x, y: m.y })
    } else {
      const dx = p.x - g.x
      const dy = p.y - g.y
      for (const k of kids) pos.set(k.id, { x: k.x + dx, y: k.y + dy })
    }
  }
  return pos
}

/**
 * 分层布局：一个节点的列号 = 从任意源头到它的最长路径（另一套「靠右」的算法见
 * `chooseLayout` 里的 `alap`，太高的列还会 `wrapColumns` 折行）。
 *
 * 用最长路径而不是最短，是为了让节点永远排在**所有**上游的右边 ——
 * 素材从左往右流，这条视觉约定一旦破了，图就得靠读边来理解，等于白画。
 *
 * 有环时（手连边挡不住）沿着环的那条路不再加深，取已算出的值，
 * 布局会难看但不会死循环 —— 死循环比难看严重得多。
 *
 * 列号定完之后**不是直接摆**，走 `chooseLayout` 那道挑选。
 */
export function layeredLayout(
  list: GraphNode[],
  links: GraphEdge[],
  fr?: string | null,
): Map<string, { x: number; y: number }> {
  return chooseLayout(list, links, fr).pos
}

export interface LayoutChoice {
  pos: Map<string, { x: number; y: number }>
  /** 选中的排法名，`原地不动` = 现在这张图已经是最好的 */
  plan: string
  /** 选中那版的版面代价，和 `candidates` 同口径 */
  score: number
  /**
   * 每种排法各自的代价，按 `PLANS` 顺序，头一个是「原地不动」。
   * 四项分开留着，是为了下次调权重时能直接看出「这一分是从哪来的」——
   * 只留总分的话，一个 40 分是「40 个交叉」还是「8 个交叉 + 一面 32 高的墙」分不出来。
   */
  candidates: { name: string; score: number; cross: number; back: number; over: number; tall: number }[]
}

/**
 * 八种排法各算一遍、**连「原地不动」一起打分**，挑最低的那个（`PLANS` 和 `penalty`）。
 *
 * 为什么要这道挑选 —— 只有一种排法的时候，拿用户 15 部真片量出来是
 * 「点一下整理，8 部反而更缠」，其中 4 部点之前一根线都不交叉。
 * 一个可能把画面弄乱的整理按钮，比没有这个按钮坏。
 *
 * 三条讲究：
 *
 * 1. **挑赢的那版拿去当新起点再算一轮**，直到没有排法能再改进（`ROUNDS` 封顶）。
 *    每一轮代价严格下降，整数分，所以一定停。这样出来的是个**不动点** ——
 *    同一张图点第二次一定一个节点都不动。少了这一轮，实测有 2 部片点第二次还在挪
 *    （拉片测试、白瓷·伊莎登场战），用户看到的是「这按钮没个准数」。
 *
 *    这里有个反直觉的地方，踩过：**一轮里 8 种排法必须都从同一个起点算**。
 *    照「算完一种就把它当下一种的起点」写过一版，于是第 2 种排的是第 1 种的结果，
 *    一个坏的开头会顺着链子污染后面 7 种 —— 白瓷当场退步、还丢了幂等（再点还挪 56 张）。
 *    起点只在**一轮结束、赢家定了**之后才换。
 * 2. **「原地不动」不进排法之间的比较**。它是那道 `MARGIN` 闸的另一头，
 *    不是第 9 种排法。写成「`low` 先初始化成现状分」的那一版里，
 *    所有比现状差的排法在进闸之前就被扔了（40 比 35 差），
 *    于是下面第 3 条那个「解开压着的卡不受闸管」根本没机会触发 ——
 *    《穿越到300英雄》6 对卡一直压着，而有一版排法能全解开。
 * 3. **想动用户手摆的图，得赢得明显**（`MARGIN`）。实测有一版赢 1 分（397→396）
 *    却要挪 56 张卡 —— 那不叫整理，叫洗牌。同分或微弱优势一律「原地不动」。
 *    排法之间照旧只比大小，这道闸只挡在「现状」和挑战者之间。
 *
 *    **但压着的卡和往回绕的线不受这道闸管**，赢一分就动手：
 *    这两样不是「不够好看」，是**读不出来** —— 一张卡被另一张遮住，用户以为它没了。
 *    门槛按分数算的话，小图上永远过不去（一部片只有 1 对卡压着 = 4 分，
 *    门槛下限 6 分，于是那张卡永远被遮着，而有一版排法能把它完全解开）。
 *    这条路上还得**把列高那一项从两边同时减掉**再比，否则「解开压着的卡」
 *    会顺带把高列也拆了 —— 那就借着一对压卡的名义绕过闸挪了一整张图。
 *    这道减法只在这条快车道上生效，`score` 那一关照旧全项目比，
 *    所以高列该不该拆是那一关的事，不是这儿的事。
 *    新添的毛病也由 `score` 挡：修掉 1 对压着（−4）却新添 3 条倒流（+6），总分升，照旧不动。
 *
 *    **这儿原来写的理由是错的，2026-08-17 量出来了**：那句「25 张一列是用户手摆的墙」
 *    不成立 —— 「300英雄·16周年庆」最高那列 25 张全是 video、竖向步长**每一档都是 410**
 *    （= 卡高 350 + `ROW_GAP` 60），「未命名项目 2」33 张一列同样整齐。
 *    这两面墙是旧自动铺链代码生成的，不是谁手摆的；那条代码已经退役。
 *    留着这道减法只为避免快车道夹带整图重排，也继续保护历史画布。
 */
const ROUNDS = 4
const MARGIN = (score: number) => Math.max(6, score * 0.08)

export function chooseLayout(list: GraphNode[], links: GraphEdge[], fr?: string | null): LayoutChoice {
  const byId = new Map(list.map((n) => [n.id, n]))

  /*
   * **一个组是一块**：框自己进分层占一个位子，成员跟着框走，绝不各自散开。
   *
   * 整理之后**每个框都有新位置、组内成员跟着框走**，不单独排。
   *
   * 我们以前两种组都不整块，各栽一次：
   *
   * - **手建分组**的成员当散卡各自排，而 `refitGroups` 只贴分镜图组的框 ——
   *   「白瓷·伊莎登场战」整理一次，两个框被掏空、吊在离所有卡一屏远的地方，
   *   里面那 7 张卡散进了别的列（`/tmp/a3-白瓷.png` 左边那个空框就是它）。
   * - **分镜图组**按列摆网格：成员的列号各自算，深度不一样就被切进不同的列，
   *   而 `refitGroups` 的框要把成员全框住 —— 于是框横跨几列，把中间**别人的卡全盖在底下**
   *   （组的 z 是 −1001，压在卡底下，所以是卡被框的底色吞掉）。
   *   「拉片测试」一个 video 组 5 个成员被切成两处，框长成 2934×7320，盖住 28 张不属于它的卡；
   *   全库 20 部整理一遍合计 35 处（这条是 2026-08-17 之前就有的，不是这一轮引入的）。
   *
   * 空框不进来：没成员就没东西可搬，留在原地 —— 空框是「这一幕都被删了」的痕迹，
   * 理由同 `refitGroups`。
   */
  const unit = new Map<string, string>()
  const members = new Map<string, GraphNode[]>()
  /** 这一块占多大：分镜图组按网格算（成员马上要重摆成网格），手建分组按框自己的尺寸 */
  const unitBox = new Map<string, { w: number; h: number }>()
  for (const g of list) {
    if (g.type !== 'group') continue
    const kids = list.filter((n) => n.parentId === g.id)
    if (!kids.length) continue
    members.set(g.id, kids)
    for (const k of kids) unit.set(k.id, g.id)
    const grid = storyboardKind(g) ? gridPositions(kids, { x: 0, y: 0 }, fr) : null
    unitBox.set(
      g.id,
      grid
        ? { w: grid.w + GROUP_PAD * 2, h: grid.h + GROUP_PAD * 2 + GROUP_HEAD }
        : { w: boxOf(g, fr).w, h: boxOf(g, fr).h },
    )
  }
  /*
   * 分层只看「块」之间的边：两端各换成所属的块，组内边（两端同一块）扔掉、重复的合成一条。
   * 不换的话组里那张卡的列号是它自己算的，而它实际待在框里 ——
   * 列号和真实位置说的是两件事，交叉削减就全白算了。
   */
  const at = (id: string) => unit.get(id) ?? id
  const glinks: GraphEdge[] = []
  const seenPair = new Set<string>()
  for (const e of links) {
    const s = at(e.sourceId)
    const t = at(e.targetId)
    if (s === t) continue
    const pair = `${s}→${t}`
    if (seenPair.has(pair)) continue
    seenPair.add(pair)
    glinks.push({ ...e, sourceId: s, targetId: t })
  }

  const upstream = new Map<string, string[]>()
  for (const e of glinks) {
    if (!byId.has(e.sourceId) || !byId.has(e.targetId)) continue
    upstream.set(e.targetId, [...(upstream.get(e.targetId) ?? []), e.sourceId])
  }

  const depth = new Map<string, number>()
  const walking = new Set<string>()
  const depthOf = (id: string): number => {
    const done = depth.get(id)
    if (done !== undefined) return done
    if (walking.has(id)) return 0 // 环：就地截断
    walking.add(id)
    const ups = upstream.get(id) ?? []
    const d = ups.length ? Math.max(...ups.map(depthOf)) + 1 : 0
    walking.delete(id)
    depth.set(id, d)
    return d
  }

  /*
   * 进分层的是「块」：散卡，外加**有成员的组**（整块占一个位子，尺寸按 `unitBox`）。
   * 组内成员不进来 —— 它们跟着自己那个框走。
   */
  const laid = list.filter((n) => (n.type === 'group' ? members.has(n.id) : !unit.has(n.id)))
  /* 「原地不动」那一版和各排法**必须覆盖同一批 id**，否则两边的分是在数不同的东西。
     所以组内成员的当前位置也得进来（排法那边它们由 place 末尾跟着框算出来） */
  const stay = new Map<string, { x: number; y: number }>()
  for (const n of laid) stay.set(n.id, { x: n.x, y: n.y })
  for (const [, kids] of members) for (const k of kids) stay.set(k.id, { x: k.x, y: k.y })
  if (!laid.length) return { pos: stay, plan: '原地不动', score: 0, candidates: [] }
  for (const n of laid) depthOf(n.id)

  /*
   * 第二套列号：尽量**靠右**（贴着自己的下游），末端节点留在最后一列。
   *
   * 为什么要这一套 —— 最长路径把「没有入边」的节点全塞进第 0 列。用户真库里
   * 「白瓷·伊莎登场战」是 38 张素材卡摞成一列的墙。那面墙不是分数上的一点难看：每一条要跨过去的线都得穿它，
   * 交叉就是这么来的，而且画布上根本看不完 —— 一屏只装得下十几张。
   *
   * 一张只喂第 5 列的素材卡，本来就没有必须待在第 0 列的理由；
   * 让它挪到第 4 列，那条长线直接变成短线，墙也就散了。
   * 「排在所有上游右边」这条规矩不受影响：每条边上 alap(源) ≤ alap(目标) − 1 是它的定义。
   */
  const alap = new Map<string, number>()
  const downstream = new Map<string, string[]>()
  for (const e of glinks) {
    if (!byId.has(e.sourceId) || !byId.has(e.targetId)) continue
    downstream.set(e.sourceId, [...(downstream.get(e.sourceId) ?? []), e.targetId])
  }
  const last = Math.max(...laid.map((n) => depth.get(n.id) ?? 0))
  const alapOf = (id: string): number => {
    const done = alap.get(id)
    if (done !== undefined) return done
    if (walking.has(id)) return last // 环：就地截断，同 depthOf
    walking.add(id)
    const dn = (downstream.get(id) ?? []).filter((k) => k !== id)
    const d = dn.length ? Math.min(...dn.map(alapOf)) - 1 : last
    walking.delete(id)
    alap.set(id, d)
    return d
  }
  for (const n of laid) alapOf(n.id)

  const now = penalty(list, links, stay)
  const cand = (name: string, c: Cost) =>
    ({ name, score: c.score, cross: c.cross, back: c.back, over: c.over, tall: c.tall })
  const candidates = [cand('原地不动', now)]
  /*
   * 「谁是最好的排法」和「要不要动用户的图」是**两道分开的关**。
   * 以前把现状当成擂主放进这个循环，于是分数比现状高的排法根本没被算过 ——
   * 「穿越到300英雄」那 6 对压着的卡就是这么留下来的：能解开它的排法总分 40、
   * 现状 35，循环第一步就把它扔了，下面那道「解遮挡不看墙罚」的闸压根没机会开。
   */
  let best: Map<string, { x: number; y: number }> | null = null
  let low: Cost | null = null
  let plan = ''
  /*
   * **一轮之内八种排法都从同一个起点算**，轮完了才把赢家当下一轮的起点。
   *
   * 起点在轮内就换的话，第二种排法算的是「第一种摆完之后」那张图，
   * 八个候选分谁也不能跟谁比 —— 而且第一种碰巧不好就把后面全带偏了：
   * 实测「白瓷·伊莎登场战」正是这样从「靠右折行」（最挤一列 7 张）
   * 掉到「靠右分层」（最挤一列 25 张、高宽比 3.69），还连幂等一起丢了。
   */
  let seed = stay
  for (let round = 0; round < ROUNDS; round++) {
    let rBest: Map<string, { x: number; y: number }> | null = null
    let rLow: Cost | null = null
    let rPlan = ''
    for (const p of PLANS) {
      const base = p.layer === 'right' ? alap : depth
      const pos = place(
        list,
        laid,
        glinks,
        p.cap ? wrapColumns(laid, base, p.cap, seed) : base,
        p,
        seed,
        members,
        unitBox,
        fr,
      )
      /* 打分用**原始的边和真节点**：分层看的是块，眼睛看的是卡。
         拿 glinks 打分等于把组内那几张卡的线当不存在，量出来的干净是假的 */
      const c = penalty(list, links, pos)
      if (round === 0) candidates.push(cand(p.name, c))
      if (!rLow || c.score < rLow.score) {
        rBest = pos
        rLow = c
        rPlan = p.name
      }
    }
    if (!rBest || !rLow) break
    if (low && rLow.score >= low.score) break // 这一轮没能再降，收敛了
    best = rBest
    low = rLow
    plan = rPlan
    seed = rBest
  }
  /*
   * 验收（上面第 2、3 条）。`tall` 只在**排法之间**比大小时算数，
   * 到了「要不要动用户的图」这一关，解遮挡那条路上把它减掉：
   * 一列太高是「不好翻」，一张卡被压住是「读不出来」，后者贵得多。
   * 实测的现场是「穿越到300英雄」：现状 6 对卡互相压着，有一版排法能全解开，
   * 代价是一列 16 张 —— 8 分墙罚正好把这 3 分优势抹平，于是那 6 张卡继续被压着。
   */
  if (!best || !low) return { pos: stay, plan: '原地不动', score: now.score, candidates }
  const unblocks = low.over < now.over || low.back < now.back
  const enough = unblocks
    ? low.score - low.tall < now.score - now.tall
    : low.score < now.score - MARGIN(now.score)
  if (!enough) return { pos: stay, plan: '原地不动', score: now.score, candidates }
  return { pos: best, plan, score: low.score, candidates }
}

/**
 * 组框跟着里面的东西走：**成员变了就贴着成员重算一遍**，加一镜张开、少一镜收回去。
 *
 * 先写的是「只许长不许缩」，预演里当场看出不行：三镜的组加一镜再删掉，
 * 框还留着四镜的高度，画布上就是一大块空框吊在下面 —— 看着像那一镜没删干净。
 * 用户手动拖大过的框会因此被收回，这是知道并接受的代价：
 * 这两个框是系统建的、跟着成员走的东西，一个明显空着的框比一个被收回的边距难解释得多。
 *
 * **只在成员变了的时候调**（建组 / 加镜 / 删镜 / 重新布局）。
 * 把某一镜拖到框外面不算成员变化，框不动。
 *
 * 顺带把 `childNodeIds` 刷一遍：它和子节点的 `parentId` 是冗余互存的，
 * 冗余的两份必须在同一个地方一起写，不然迟早对不上。
 *
 * **2026-08-24：从「只管分镜图组」放开到所有组。** 原来第一行是
 * `if (!storyboardKind(g)) continue`，于是画布上框选「打组」建出来的组
 * （前端写的是 `data: {}`，没有 `storyboardGroupType`）**框永远不跟着成员走**：
 * 往里拖一张卡，卡在框外面露着；删掉里面全部的卡，空框照旧那么大。
 * 这不是设计，是那行 `continue` 顺手把手建组一起挡掉了 —— 它本来只该挡住
 * 「要不要按网格重排内部」那件事，而重排在 `chooseLayout` 里，不在这儿。
 * 组框跟成员走对两种组是同一句话，`childNodeIds` 那份冗余镜像更是所有组都要刷。
 */
function refitGroups(filmId: string, preserve = new Set<string>(), affected?: Set<string>): number {
  const list = nodes.list(filmId)
  const byId = new Map(list.map((n) => [n.id, n]))
  const fr = filmRatio(filmId)
  /*
   * 组套组（2026-10-31）：子组的框变了，父组的框也得跟着重贴，一路到顶 —— 原来只重算直属父组，
   * 用户的 AI（MCP 能嵌套）建的「Boss·X ⊃ X·定妆」里，父框停在子组刚建时的位置，34 个父框里一张卡都没框住。
   * 所以先把祖先补进 affected，再从最深的一层往上算，每算完一层就把新框写回 list，上一层贴的是新框。
   */
  const depth = (g: GraphNode) => { let d = 0; for (let p = g.parentId ? byId.get(g.parentId) : undefined; p && d < 32; p = p.parentId ? byId.get(p.parentId) : undefined) d++; return d }
  const want = affected ? new Set(affected) : null
  if (want) for (const id of [...want]) for (let p = byId.get(id)?.parentId; p && !want.has(p); p = byId.get(p)?.parentId) want.add(p)
  const groups = list.filter((g) => g.type === 'group' && (!want || want.has(g.id))).sort((a, b) => depth(b) - depth(a))
  let touched = 0
  for (const g of groups) {
    const kids = list.filter((n) => n.parentId === g.id)
    const frame = fitFrame(kids, fr)
    const data = { ...g.data, childNodeIds: kids.map((n) => n.id) }
    // 一个成员都不剩：框留在原地不动。空框是「这一幕的东西都被删了」的痕迹，
    // 把它缩成一个点等于替用户把痕迹擦了
    const patch = frame && !preserve.has(g.id) ? { ...frame, data } : { data }
    nodes.update(g.id, patch)
    Object.assign(g, patch)
    if (frame) touched++
  }
  return touched
}

/** 这个组底下的全部节点（逐层往下，组套组也算），不含它自己 */
function descendantsOf(list: GraphNode[], gid: string): Set<string> {
  const out = new Set<string>()
  const q = [gid]
  while (q.length) {
    const id = q.pop()!
    for (const n of list) if (n.parentId === id && !out.has(n.id)) { out.add(n.id); q.push(n.id) }
  }
  return out
}

/** 这个节点头上套着的那几层组（从近到远） */
function ancestorsOf(list: GraphNode[], id: string): string[] {
  const byId = new Map(list.map((n) => [n.id, n]))
  const out: string[] = []
  for (let p = byId.get(id)?.parentId; p && !out.includes(p) && out.length < 32; p = byId.get(p)?.parentId) out.push(p)
  return out
}

/**
 * 组里有子组时的排法（2026-10-31）：按各自的真实宽高从左往右排、排满一行折下去（grid），或者一行到底（row）/ 一列到底（col）。
 * 只有卡的组照旧走 `gridPositions`（格子一样大，数格子好找）；混了子组还用一样大的格子，
 * 一个 3000 宽的子组会把三张卡也撑成 3000 宽的格子，框大半是空的。
 */
function shelfPositions(members: GraphNode[], origin: { x: number; y: number }, fr: string | null, layout: GroupLayout) {
  const boxes = members.map((n) => ({ n, b: boxOf(n, fr) }))
  const maxW = Math.max(...boxes.map(({ b }) => b.w))
  const wrap = layout === 'row' ? Infinity : layout === 'col' ? 0 : Math.max(maxW, 2600)
  const moves: { id: string; x: number; y: number }[] = []
  let x = 0, y = 0, rowH = 0, w = 0
  for (const { n, b } of boxes) {
    if (x > 0 && x + b.w > wrap) { x = 0; y += rowH + ROW_GAP; rowH = 0 }
    moves.push({ id: n.id, x: origin.x + x, y: origin.y + y })
    w = Math.max(w, x + b.w)
    rowH = Math.max(rowH, b.h)
    x += b.w + COL_GAP
  }
  return { moves, w, h: y + rowH }
}

/** 组内排法的总入口：有子组走 shelf，只有卡走格子 */
function memberPositions(members: GraphNode[], origin: { x: number; y: number }, fr: string | null, layout: GroupLayout) {
  return members.some((n) => n.type === 'group') ? shelfPositions(members, origin, fr, layout) : gridPositions(members, origin, fr, layout)
}

/** 挪一批节点；挪到的是组就连它底下逐层的成员按同一位移一起带走（点名了的以点名为准） */
function moveTrees(filmId: string, moves: { id: string; x: number; y: number }[]): void {
  const listed = new Set(moves.map((m) => m.id))
  const carried: { id: string; x: number; y: number }[] = []
  let all: GraphNode[] | null = null
  for (const m of moves) {
    const g = nodes.get(m.id)
    if (g?.type !== 'group') continue
    const dx = m.x - g.x
    const dy = m.y - g.y
    if (!dx && !dy) continue
    all ??= nodes.list(filmId)
    const under = descendantsOf(all, g.id)
    for (const k of all) {
      if (listed.has(k.id) || !under.has(k.id)) continue
      listed.add(k.id)
      carried.push({ id: k.id, x: k.x + dx, y: k.y + dy })
    }
  }
  nodes.move(filmId, carried.length ? [...moves, ...carried] : moves)
}

/**
 * 组框压着组外的东西，就整组（框和底下逐层的成员）让到最近的空地（2026-10-31）。
 *
 * 框里的东西会被人读成「这一组的」—— 一个框盖着别人的卡，比一个空框更误导。
 * 真库上用户的 AI 建的 259 个组里 116 个盖着组外的卡（合计 1644 张），最宽的一个 98507px。
 * 只挪这个组，不挪别人的卡；四个方向各推一遍（碰到谁就越过谁，同 besideSpot），取挪得最少的那个。
 * 头上的那几层组不算障碍（它本来就该在里面），其余卡和组框都算。
 */
function settleGroup(filmId: string, gid: string): boolean {
  const g = nodes.get(gid)
  if (!g || g.type !== 'group') return false
  const list = nodes.list(filmId, g.canvasId)
  const fr = filmRatio(filmId)
  const mine = descendantsOf(list, gid)
  mine.add(gid)
  const up = new Set(ancestorsOf(list, gid))
  const obstacles = list.filter((n) => !mine.has(n.id) && !up.has(n.id)).map((n) => boxOf(n, fr))
  const frame = boxOf(g, fr)
  if (!obstacles.some((o) => hits(frame, o))) return false
  const GAP = 120
  let best: { x: number; y: number; d: number } | null = null
  for (const side of GROUP_SIDES) {
    let { x, y } = frame
    for (let i = 0; i < 400; i++) {
      const hit = obstacles.find((o) => hits({ x, y, w: frame.w, h: frame.h }, o, 40))
      if (!hit) break
      if (side === 'above') y = hit.y - frame.h - GAP
      else if (side === 'below') y = hit.y + hit.h + GAP
      else if (side === 'left') x = hit.x - frame.w - GAP
      else x = hit.x + hit.w + GAP
    }
    const d = Math.abs(x - frame.x) + Math.abs(y - frame.y)
    if (!best || d < best.d) best = { x: Math.round(x), y: Math.round(y), d }
  }
  if (!best) return false
  moveTrees(filmId, [{ id: gid, x: best.x, y: best.y }])
  return true
}

export interface RelayoutResult {
  /** 真挪了位置的节点数（组框不算，它是跟着成员算出来的） */
  moved: number
  /**
   * 位置或尺寸变过的组框数。
   *
   * 单独报出来是因为 `moved === 0` 并不等于「画面上什么都没变」：
   * `refitGroups` 每次都跟着成员重算一遍框，一个本来就没收紧的框会在这一下被收紧
   * （真库上「300英雄·16周年庆」和「正午集合」正是这一档：moved 0、却各有一个框动了）。
   * 只看 `moved` 就会给用户报「位置没动」，而他眼睛看见框缩了 —— 那句话就成了假话。
   */
  frames: number
  /** 整批发给 `applyOps` 就回到重排之前。空数组 = 这张图本来就是整齐的，一个都没动 */
  undo: GraphOp[]
}

/**
 * 按上面的规则重排整张图，**返回逆操作**而不是「挪了几个」这个数。
 *
 * 为什么要返回操作：重排一次改的是几十个节点的位置，前端以前因为「记不下来」
 * 干脆把整个撤销栈清空（`canvas.ts` 那句 `undoStack.length = 0`）——
 * 于是用户点一下整理，之前十几步全都撤不回去了，代价比重排本身大得多。
 * 返回的这批 op 和撤销栈说的是同一种话（`moveNodes` / `updateNode`），直接压栈就行。
 *
 * **组框的尺寸也在里面**：`refitGroups` 会跟着成员重算框，而 `applyOps` 里的
 * `moveNodes` 不触发重算（那儿只有成员变动才算，见它注释）。
 * 只还原成员位置的话，框会停在重排后那个大小上 —— 画布上是一圈对不上的边。
 */
export function relayout(filmId: string, canvasId?: string | null): RelayoutResult {
  // 整理只动**当前这一张**。不限的话另一张画布上的卡会被算进层次里一起挪，
  // 而用户在这一张上根本看不见它们动了
  const cid = canvasId ?? canvases.defaultId(filmId)
  const list = nodes.list(filmId, cid)
  const was = new Map(list.map((n) => [n.id, { x: n.x, y: n.y, w: n.w, h: n.h }]))
  const groups = new Set(list.flatMap((n) => (n.type === 'group' ? [n.id] : [])))
  const pos = layeredLayout(list, edges.list(filmId, cid), filmRatio(filmId))
  nodes.move(
    filmId,
    list.flatMap((n) => {
      const p = pos.get(n.id)
      return p ? [{ id: n.id, x: p.x, y: p.y }] : []
    }),
  )
  // 框最后再算：它包的是重排**之后**的位置
  refitGroups(filmId)

  /*
   * 逆操作从**前后两份快照的差**现算，不是上面两步各自记一笔：
   * `nodes.move` 改 x/y、`refitGroups` 改 w/h，合起来才是这一次的全部改动。
   * 而且 `nodes.move` 的返回值是 UPDATE 影响的行数 —— 位置没变也算一行，
   * 拿它当「挪了几个」会在「原地不动」那一档报出一个假的数。
   */
  const back: { id: string; x: number; y: number }[] = []
  const resize: GraphOp[] = []
  let moved = 0
  const frames = new Set<string>()
  for (const n of nodes.list(filmId, cid)) {
    const b = was.get(n.id)
    if (!b) continue
    if (b.x !== n.x || b.y !== n.y) {
      back.push({ id: n.id, x: b.x, y: b.y })
      groups.has(n.id) ? frames.add(n.id) : moved++
    }
    if (b.w !== n.w || b.h !== n.h) {
      resize.push({ op: 'updateNode', id: n.id, patch: { w: b.w, h: b.h } })
      if (groups.has(n.id)) frames.add(n.id)
    }
  }
  return {
    moved,
    frames: frames.size,
    undo: back.length ? [{ op: 'moveNodes', moves: back }, ...resize] : resize,
  }
}

/**
 * 新增一条结构化分镜行。
 *
 * 这里只写 rows 数据，不创建 storyboard、image、video 或 video-clip 节点。
 * 画布图片节点只能由脚本卡「批量生成分镜」显式创建（scriptCard.ts 的 materializeStoryboardCards）；
 * 视频与成片节点则由用户在审阅图片后按需创建。
 */
export function addShot(filmId: string, input: Partial<Shot> = {}) {
  if (!films.get(filmId)) throw new Error(`影片 ${filmId} 不存在`)
  return { shot: shots.create(filmId, input), nodes: [] as GraphNode[] }
}

/** 当前视频模型已被真实下单证明不支持的模式。 */
function blockedMode(filmId: string): (n: GraphNode, m: Mode, c: { images: number }) => boolean {
  const film = films.get(filmId)
  const cache = new Map<string, Set<string>>()
  return (n, m, c) => {
    if (n.type !== 'video') return false
    const id =
      (typeof n.params.model === 'string' && n.params.model) ||
      (n.params.tier === 'final' ? film?.finalVideoModel : film?.draftVideoModel)
    if (!id) return false
    if (!cache.has(id)) cache.set(id, refusedVideoModes(id) as Set<string>)
    return cache.get(id)!.has(gatewayModeFor(m, c.images))
  }
}

/**
 * 一镜引用的资产变了，把**缺的那几条边补上**。
 *
 * 这条是「边即真相」的另一半（2026-08-30 用户拍板）。
 * 跑出图那一步现在只认连进来的边，不再偷偷把 `assembleImagePrompt` 展开的那批资产
 * 并进去 —— 于是「加一镜之后又给它加了个角色」这种事必须在这一刻落成一条边，
 * 否则那个角色对画面就是**静默失效**的：分镜表里写着、画布上没有线、跑出来没有锚。
 *
 * **只加不删。** 从这一镜里摘掉一个角色**不会**替他把那条边删了 ——
 * 删边是对用户画布的破坏性动作：
 * 要断掉一个角色，在画布上把那条线删掉，那才是这套模型里的「不要她」。
 *
 * 不为缺的资产新建节点，跟 `addShot` 同一条规矩：没点过的东西不该凭空冒出来。
 */
export function syncShotAssetEdges(shotId: string): number {
  const shot = shots.get(shotId)
  if (!shot) return 0
  const film = films.get(shot.filmId)
  if (!film) return 0
  const list = nodes.list(shot.filmId)
  const targets = list.filter((n) => n.type === 'image' && n.refKind === 'shot' && n.refId === shotId)
  if (!targets.length) return 0
  /*
   * 一部片可以有好几张画布，所以资产节点要**在同一张画布上**找。
   * 边的画布是跟着源节点定的（`db/index.ts` 的 `edges.create`），
   * 跨画布连一条出来，那条边从两张画布上看都是隐形的。
   */

  const want = new Set(
    [...shot.characterIds, shot.locationId, ...shot.propIds, film.styleAssetId].filter(
      (v): v is string => Boolean(v),
    ),
  )
  let made = 0
  for (const img of targets) {
    const have = new Set(edges.incoming(img.id).map((e) => e.sourceId))
    for (const id of want) {
      const src = list.find((n) => n.refKind === 'asset' && n.refId === id && n.canvasId === img.canvasId)
      if (!src || have.has(src.id)) continue
      edges.create(shot.filmId, { sourceId: src.id, targetId: img.id, sourceHandle: 'out', targetHandle: 'in' })
      made++
    }
  }
  return made
}

/**
 * 删一镜：绑着它的节点一起删（边跟着级联），然后重排镜号。
 *
 * 不留「镜头已删除」的空节点 —— 那种节点点什么都没反应，
 * 用户只会以为是坏了。磁盘上已经生成的图和视频不删，那是花过钱的。
 */
export function removeShot(shotId: string): { removedNodes: number; renamedNodes: number } {
  const shot = shots.get(shotId)
  if (!shot) throw new Error(`镜头 ${shotId} 不存在`)
  const all = nodes.list(shot.filmId)
  const bound = all.filter((n) => n.refKind === 'shot' && n.refId === shotId)
  for (const n of bound) nodes.remove(n.id)

  // 重排前先记下每一镜原来的号，重排后才知道谁的名字该跟着改
  const before = new Map(shots.list(shot.filmId).map((s) => [s.id, s.shotNumber]))
  shots.remove(shotId)
  shots.renumber(shot.filmId)

  /**
   * 镜号往前排了，节点名还挂着旧号 —— 「第2镜 静帧」绑的却是第 1 镜，读图的人只会被误导。
   * 但只改**还是自动名**的那些：用户自己起过名的节点，名字是他的东西，重排镜号不该动它。
   */
  let renamedNodes = 0
  const suffix: Record<string, string> = { image: '静帧', video: '视频' }
  for (const s of shots.list(shot.filmId)) {
    const old = before.get(s.id)
    if (old === undefined || old === s.shotNumber) continue
    for (const n of all.filter((x) => x.refKind === 'shot' && x.refId === s.id)) {
      const tail = suffix[n.type]
      if (!tail || n.name !== `第${old}镜 ${tail}`) continue
      nodes.update(n.id, { name: `第${s.shotNumber}镜 ${tail}` })
      renamedNodes++
    }
  }
  // 组的成员表跟着刷新。框不收 —— 少一镜就把框缩一圈，等于替用户改了他摆的版
  refitGroups(shot.filmId)
  return { removedNodes: bound.length, renamedNodes }
}

/**
 * 「这个节点算不算 `want` 里的这一类」—— 按名字筛节点时统一走它。
 *
 * **素材卡要同时算 `image` / `video`。**
 * 上传的图、上传的视频在我们这儿单独拆成了 `upload`，
 * 于是按 `image` 问「画布上有哪些图」会漏掉它们。
 *
 * 2026-08-26 撞上了：底图是素材卡，莎莎连发三次 `type:"image"` 全是 0，
 * 第 4 步把筛选整个去掉才找着 —— 白花三轮，而她的问法本身没有任何毛病。
 *
 * 不动 `NodeType` 本身（那要迁移真库、动卡片渲染和一整排端口规则），
 * 只在**筛选**这一层对齐：问 image 就把素材图也给他。素材是图还是视频看 `params.path` 的后缀。
 */
const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv)$/i

export function nodeInType(node: GraphNode, want: Set<string>): boolean {
  if (want.has(node.type)) return true
  if (node.type !== 'upload') return false
  const p = typeof node.params.path === 'string' ? node.params.path : ''
  return want.has(VIDEO_EXT.test(p) ? 'video' : 'image')
}

/** 读取画布图。只读，不再根据 shots 暗中补任何节点或旧流水线。 */
export function ensureGraph(
  filmId: string,
  canvasId?: string | null,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const cid = canvasId ?? canvases.defaultId(filmId)
  return { nodes: nodes.list(filmId, cid), edges: edges.list(filmId, cid) }
}

// ---------------------------------------------------------------- 改图

/**
 * 所有改图动作都走这一组 op。
 *
 * 为什么不是「建节点一个接口、连边一个接口」那样铺开：
 * **撤销**。一次用户操作往往是好几个改动（框选删 5 个节点连带 9 条边），
 * 要能整体撤销，它就得整体提交、整体回滚，并且知道自己的逆操作是什么。
 * 拆成一堆接口的话，逆操作只能在浏览器里凭猜测拼 —— 删节点连带删掉的边，
 * 前端根本不知道有哪些。
 */
export type GraphOp =
  /**
   * @param copyFrom 这个节点是谁的副本。**只有路由那层用**（`applyOps` 原样无视）：
   *   节点的画面不在节点行里，在 `artifacts` 里按 nodeId 挂着，
   *   所以副本落地之后要照着源节点再挂一份，否则副本是一张空卡（`artifacts.copyToNode`）。
   */
  /**
   * @param near 摆在**谁旁边**（节点 id）。不落库，只参与这一次落点计算。
   *   有 `x`/`y` 时它不起作用；没有时优先级在「这一批里连到它身上的那条边的源」之前。
   *   给它是为了那条**没有边可锚**的路：见下面 `addNode` 分支里那段注释。
   */
  | {
      op: 'addNode'
      node: Partial<GraphNode> & { type: string }
      copyFrom?: string
      near?: string
      /** removeNode 的内部逆操作：重建节点后，把删前属于它的产物重新挂回来 */
      restoreArtifactIds?: string[]
      restoreGroupFrame?: boolean
    }
  | { op: 'updateNode'; id: string; patch: Partial<GraphNode>; unset?: {params?: string[]; data?: string[]}; restoreGroupFrame?: boolean }
  | { op: 'moveNodes'; moves: { id: string; x: number; y: number }[] }
  | { op: 'removeNode'; id: string }
  | { op: 'addEdge'; edge: Partial<GraphEdge> & { sourceId: string; targetId: string } }
  | { op: 'removeEdge'; id: string }
  | { op: 'noop' }

/** 历史数据可读，但任何新写入都不能再造出自创的旧分镜表节点。 */
const RETIRED_NODE_TYPES = new Set<NodeType>(['storyboard'])

const PATCHABLE = ['name', 'x', 'y', 'w', 'h', 'parentId', 'z', 'params', 'data'] as const

/**
 * 边只能连在**存在的**口上 —— 只剩这一条了。
 *
 * 原来这儿还有一张 `accepts` 白名单：出图的「参考图」口只收 image/upload、
 * 成片只收 video…… 2026-08-06 拆掉了：边只有一种形状，
 * 没有类型化端口、没有白名单、没有合法性校验。原来判非法的 `image → text`、
 * `video → image` 都是常规用法。
 *
 * **留着口存在性检查是因为它拦的是笔误，不是拦用法。**
 * 手建的分组没有口，往它身上连线仍然会被这里挡下（脚本卡生成的组例外，见 `portSpec`）；多口节点写错名字也照旧报错。
 * 只有「这个节点统共就一个口」那一档改成归一了 —— 理由在下面 `checkPorts` 里。
 *
 * storyboard 的 `row:<shotId>` 是它独有的动态出口，不在 outputs 里声明。
 */
/**
 * 端口表。只有一个例外不在 `NODE_SPECS` 里：脚本卡生成的分镜图组 / 视频组有一进一出
 * （`groups.ts` 的 `groupHasPorts`）。分组的 spec 是空的，因为手建的组确实没有口。
 */
const LINKED_GROUP_KEYS = ['linkedImageGroupId', 'linkedVideoGroupId', 'linkedAssetGroupId']
const GROUP_IN = [{ id: 'in', label: '输入' }]
const GROUP_OUT = [{ id: 'out', label: '输出' }]
function portSpec(n: GraphNode) {
  const spec = NODE_SPECS[n.type]
  return groupHasPorts(n) ? { ...spec, inputs: GROUP_IN, outputs: GROUP_OUT } : spec
}

function checkPorts(
  source: GraphNode, target: GraphNode, sourceHandle: string, targetHandle: string,
): { sourceHandle: string; targetHandle: string } {
  const src = portSpec(source)
  const dst = portSpec(target)
  const dynamic = src.dynamicOutputs === 'rows' && sourceHandle.startsWith('row:')
  /*
   * **只剩一个口的时候，名字叫什么都归到那个口上。**
   *
   * 上面那段说「留着口存在性检查是因为它拦的是笔误」—— 对前端是对的，
   * 但今天每一种节点都只有 `in` 一个入口、`out` 一个出口（`nodeTypes.ts` 的 IN / OUT）。
   * 也就是说这道检查在**只有一个口**的那一档里判不出任何东西：
   * 名字对不上时，唯一可能的去处仍然只有那一个口，报错等于让调用方猜一次。
   *
   * 2026-08-26 连撞两次，两次都是这一档：
   * 「图片节点只有「in」，接不上「ref」」（她想接参考图）、
   * 「视频节点只有「in」，接不上「first_frame」」（她想接首帧）。
   * 两次意思都毫无歧义，两次都赔一轮往返 ≈ 25 秒。
   *
   * 所以：单口就归一，多口仍然报错（那时候名字才真的携带信息）。
   * 归一之后落库的是真口名，画布上不会有飘着的边。
   */
  let sh = sourceHandle
  let th = targetHandle
  if (!dynamic && !src.outputs.some((p) => p.id === sh)) {
    if (src.outputs.length === 1) sh = src.outputs[0].id
    else {
      const has = src.outputs.length ? `只有「${src.outputs.map((p) => p.id).join('/')}」` : '没有出口'
      throw new Error(`${src.label}节点${has}，接不上「${sourceHandle}」`)
    }
  }
  if (!dst.inputs.some((p) => p.id === th)) {
    if (dst.inputs.length === 1) th = dst.inputs[0].id
    else {
      const has = dst.inputs.length ? `只有「${dst.inputs.map((p) => p.id).join('/')}」` : '没有入口'
      throw new Error(`${dst.label}节点${has}，接不上「${targetHandle}」`)
    }
  }
  return { sourceHandle: sh, targetHandle: th }
}

/**
 * 客户端传进来的绑定（`refKind` / `refId`）到底指不指得着。
 *
 * `addNode` 收的是 `Partial<GraphNode>`，所以**这两个字段是从公网进来的**。
 * 而绑定不是装饰：`outputFiles()` 见了 `refKind === 'asset'` 就会去读那个资产的
 * `refImages` 并当附件送出去。资产是按 `ownerSub` 分账的 —— 不校验的话，
 * 随便填一个 id 就能把别人的定妆照连进自己的图里跑一次，账单还记在自己头上。
 * 这条路以前没人走（前端从不发 refKind），但接口是公开的，不能假设调用方是我们自己的页面。
 *
 * 校验的口径跟这部片的主人对齐，不是跟会话对齐 —— `applyOps` 拿到的是 filmId，
 * 而能走到这儿说明调用方已经过了路由那层的影片归属检查。
 * `ownerSub` 为空的是发令牌之前建的历史数据，归所有者，照 `visible()` 那条老规矩放行。
 */
function checkRef(filmId: string, refKind: unknown, refId: unknown): void {
  if (refKind === undefined || refKind === null) return
  if (typeof refId !== 'string' || !refId) throw new Error('绑定要同时给 refKind 和 refId')
  const owner = films.get(filmId)!.ownerSub
  const visible = (o: string | null) => o === null || owner === null || o === owner
  if (refKind === 'asset') {
    const a = assetsDb.get(refId)
    const alreadyLinked = assetsDb.references(refId).some((r) => r.filmId === filmId)
    // `shared` 只代表它会出现在共享库的挑选面，不代表可以直接把源记录绑进来。
    // 真正跨项目复用必须先 importShared 复制成本项目资产；否则 B 项目仍会持有 A 的可变 id。
    if (!a || !visible(a.ownerSub) || !(a.filmId === filmId || alreadyLinked)) {
      throw new Error(`资产 ${refId} 不属于这部片；跨项目资产要先发布到共享库并显式导入`)
    }
    return
  }
  if (refKind === 'shot') {
    const s = shots.get(refId)
    if (!s || s.filmId !== filmId) throw new Error(`镜头 ${refId} 不属于这部片`)
    return
  }
  if (refKind === 'film') {
    if (refId !== filmId) throw new Error('film 绑定只能指向这部片自己')
    return
  }
  throw new Error(`未知的绑定类型 ${String(refKind)}`)
}

/** 连成环的话执行就没有终点了，所以在连的时候挡掉，而不是等跑的时候栈溢出 */
function wouldCycle(filmId: string, sourceId: string, targetId: string): boolean {
  if (sourceId === targetId) return true
  /*
   * 组当上游 = 组里每一张当上游（run.ts nodeInputs / topoLevels 都是这么喂、这么排的）。
   * 只看原始边，「组 → X、X → 组里某张」这个环就看不见：边是连上了，
   * 跑的时候 X 等那张、那张又等 X，两张卡一起挂在「运行中」。所以组源的边按成员也记一份。
   * 组自己那一格照留，和以前挡的东西一样多，只多不少。组连回自己的成员不算喂自己（和 nodeInputs 同一条）。
   */
  const all = nodes.list(filmId)
  const byId = new Map(all.map((n) => [n.id, n]))
  const feeds = (id: string, target: string): string[] => {
    const n = byId.get(id)
    if (n?.type !== 'group') return [id]
    return [id, ...expandGroupSources([n], all).map((m) => m.id).filter((m) => m !== target)]
  }
  const up = new Map<string, string[]>()
  for (const e of edges.list(filmId)) up.set(e.targetId, [...(up.get(e.targetId) ?? []), ...feeds(e.sourceId, e.targetId)])
  const seen = new Set<string>()
  const stack = feeds(sourceId, targetId)
  while (stack.length) {
    const id = stack.pop()!
    if (id === targetId) return true
    if (seen.has(id)) continue
    seen.add(id)
    stack.push(...(up.get(id) ?? []))
  }
  return false
}

const mine = (filmId: string, id: string): GraphNode => {
  /**
   * **先验 id 再进 SQL。** `node:sqlite` 的绑定只认 null / 数字 / 字符串 / Uint8Array，
   * 拿 `undefined` 或布尔去绑，抛的是
   * 「Provided value cannot be bound to SQLite parameter 1.」——
   * 一句完全看不出是谁、在哪一步传错了的底层错。
   *
   * 2026-08-17／18 画布 Agent 就卡死在这儿：它把 `op.id` 写成了 `op.nodeId`，
   * 于是这儿收到 undefined，报出去的那句话它读不懂，同样的错形状连撞四次。
   * 那一头的堵法在 `agent.ts` 的 `normalizeOp`；这儿是兜底 ——
   * HTTP 路由和 CLI 也走 `applyOps`，它们传错时同样该拿到人话而不是绑定错。
   */
  if (typeof id !== 'string' || !id.trim()) {
    throw new Error(`节点 id 得是一段非空文本，收到的是 ${JSON.stringify(id)}`)
  }
  const n = nodes.get(id)
  if (!n || n.filmId !== filmId) throw new Error(`节点 ${id} 不属于这部片`)
  return n
}

/** 把一段用户文本安全地塞进正则 */
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 工程内唯一的节点名。**所有「人和 AI 建卡 / 改名」都得过这一道。**
 *
 * 为什么非有不可：2026-08-20 数真库，539 个节点里同一个工程 **22 个都叫 `image.png`**
 * （上传时拿了文件名）、20 个叫 `参考.mp4 · 10.28s`、11 个叫「视频」、9 个叫「图片」
 * （前端建卡拿 `sp.label` 当名字），另有 10 个**根本没名字** —— `addNode` 原来对 `name`
 * 完全不管，给了就存、没给就是空。于是「按名字指认素材」（`{{Node "…"}}`、
 * 莎莎的 @ 芯片、`read_canvas` 报的那个名）在真库上大概率直接撞重名，能力等于用不起来。
 *
 * 默认名：节点一建出来就叫「图片节点 6」——**类型名 + 工程内递增序号**，
 * 天生唯一，卡片标题、@ 芯片、`{{Node "…"}}` 三处用的是同一个名字。
 * 原来差的只是那个**序号** —— label 本来就是「图片」「视频」。
 *
 * 三条规矩：
 * - **没给名字** → `图片节点 6`。序号取该类型现有最大值 +1，**不复用空位**：
 *   删掉「图片节点 3」之后新建的又叫「图片节点 3」，用户会以为是同一张。
 * - **给了名字但撞了** → 后面加序号（`image.png 2`）。**保留原名**是用户 2026-08-20
 *   拍的板：文件名、拉片起的名都还在，他还认得出哪张是哪张；整批换成默认名等于把信息删了。
 * - **给了名字没撞** → 一个字不动。
 *
 * 只挂在 `applyOps` 的 addNode / updateNode 上，**故意不挂在 `nodes.create` 里**。
 * 因为分镜表 / 成片 / 资产那几条内部路径（`第1镜 静帧`、`${片名} 分镜`）直调
 * `nodes.create`，名字本来就唯一；更要紧的是 `removeShot` 的重编号靠**精确匹配**
 * `第${old}镜 ${tail}` 找卡，那条路上中间态必然撞名，被自动改成「第1镜 静帧 2」
 * 就再也找不回来了。前端所有建卡都走 `op:'addNode'`（9 处全是），覆盖是够的。
 */
export function uniqueNodeName(
  filmId: string,
  type: NodeType,
  want: string | null | undefined,
  exceptId?: string,
): string {
  const taken = new Set(
    nodes.list(filmId)
      .filter((n) => n.id !== exceptId)
      .map((n) => (n.name || '').trim())
      .filter(Boolean),
  )
  return pickNodeName(taken, NODE_SPECS[type].label, want)
}

/**
 * 上面那件事的**纯算法那一半** —— 查库的那一半在 `uniqueNodeName` 里。
 *
 * 拆开只为一件事：存量改名脚本（`scripts/rename-nodes.ts`）不能用查全库的版本。
 * 它得**按建卡时间从早到晚**逐个定稿、`taken` 只累计已经定过的那些，
 * 否则第一个 `image.png` 会看见后面 21 个同名的、把自己也判成撞名改走 ——
 * 而「最早那个保留原名」正是用户要的形状。两处共用这一份，规则才不会漂。
 */
export function pickNodeName(
  taken: ReadonlySet<string>,
  label: string,
  want: string | null | undefined,
): string {
  const base = (want ?? '').trim()
  if (base && !taken.has(base)) return base

  // 没给名字 → 拿默认词根从头排；给了但撞了 → 拿他自己那个名字当词根往后排
  const stem = base || `${label}节点`
  let n = 2
  if (!base) {
    const re = new RegExp(`^${escRe(stem)} (\\d+)$`)
    let max = 0
    for (const t of taken) {
      const m = re.exec(t)
      if (m) max = Math.max(max, Number(m[1]))
    }
    n = max + 1
  }
  for (let i = 0; i < 1000; i++, n++) {
    const cand = `${stem} ${n}`
    if (!taken.has(cand)) return cand
  }
  // 一千个连号全被占：不该发生，但绝不能退回一个已占的名字 —— 那正是这个函数要防的事
  return `${stem} ${Date.now()}`
}

/**
 * 应用一批 op，返回**逆操作**。
 *
 * 整批在一个事务里：中间任何一步报错，前面的全部回滚 ——
 * 半张图改了一半是最难收拾的状态。
 * 返回的逆操作已经按倒序排好，原样发回来就是撤销；
 * 撤销这一批同样会返回它的逆，那就是重做。
 */
/**
 * 写进去的提示词里，`{{Node "…"}}` 指不指得着 —— **在这一批落库之前问一次**。
 *
 * 规矩是「整条写入中止并报错」：
 * 引用一个没连进来的节点，当场拒绝，不是等到 run 的时候。
 * 我们原来只有 run 那一道（`run.ts` 的 `withMentions`），差别不是「早报晚报」，
 * 是**谁在读这句话**：
 *
 *   run 那道报错时，是用户点了「生成」在等图。她（莎莎）已经交完活走了，
 *   反馈到不了她手上 —— 于是同一个毛病她下一轮还会再犯一次。
 *   写这道报错时，她还在循环里，错误原文回到她的工具结果里，她当场就能补那条边。
 *
 * 只查 `{{Node …}}` 那一种是**故意的**，不是省事：`resolveMentions` 里能进 `errors`
 * 的出口全在 `resolveNodeRef`（重名 / 指不着 / 漏引号），其余全是 note。
 * 而 note 那几种（序号指不着、运镜预设是空的、不认识的写法）判据在**运行时**才有
 * ——「这条上游到底出不出附件」写的时候还没跑过，这儿判等于瞎判。
 *
 * 附件位次（`slot`）这儿一律是 null，不影响结论：`resolveNodeRef` 只拿 `id` / `name`
 * 决定认不认得出，`slot` 只决定认出来之后写「图 2」还是写名字，那是 note 那一侧的事。
 *
 * 放在**整批 op 都跑完之后**，不是每条 op 各查各的：模型的写法一向是
 * 先 addNode（提示词里已经带着胶囊）再 addEdge，逐条查的话第一条必炸，
 * 而那条边就在同一批里、马上就要连上。
 */
function checkMentions(filmId: string, ids: Set<string>, repairNames = false): string[] {
  if (!ids.size) return []
  const errs: string[] = []
  const repairs: string[] = []
  for (const id of ids) {
    const n = nodes.get(id)
    if (!n) continue
    let prompt = typeof n.params.prompt === 'string' ? n.params.prompt : ''
    if (!prompt || !hasMentions(prompt)) continue
    /*
     * 入边顺序必须和 `run.ts` 的 `nodeInputs` 同一套（按 `createdAt`），
     * 否则 `{{Node …}}` 认出来的那条和真送出去的那条不是同一条 —— 这儿只判认不认得出，
     * 顺序不影响结论，但两处排法不一样迟早会有人照着这儿改另一处。
     */
    const ups = edges
      .incoming(id)
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt)
      .flatMap((e) => {
        const s = nodes.get(e.sourceId)
        // 组当上游展开成组里的卡，和 run.ts nodeInputs 同一份
        return !s ? [] : s.type === 'group' ? expandGroupSources([s], nodes.list(s.filmId, s.canvasId)).filter((m) => m.id !== id) : [s]
      })
    const slots = slotsOf(ups, [], () => null, (u) => ({
      id: u.id,
      name: u.name || null,
      label: u.name || NODE_SPECS[u.type].label,
    }))
    if (repairNames) {
      const repaired = repairUnambiguousNodeMentionNames(prompt, slots)
      if (repaired.repairs.length) {
        prompt = repaired.prompt
        nodes.update(id, { params: { ...n.params, prompt } })
        for (const one of repaired.repairs) {
          repairs.push(`节点「${n.name || NODE_SPECS[n.type].label}」把 {{Node \"${one.from}\"}} 补成了 {{Node \"${one.to}\"}}`)
        }
      }
    }
    const r = resolveMentions(prompt, slots)
    for (const e of r.errors) errs.push(`节点「${n.name || NODE_SPECS[n.type].label}」：${e}`)
  }
  if (errs.length) throw new Error(errs.join('\n'))
  return repairs
}

/**
 * @param opts.checkMentions 落库之前查一遍提示词里的 `{{Node …}}` 指不指得着，
 *   指不着就**整批退回**。给**机器写图**的那两条路开着（画布 Agent 的 `apply_ops`、
 *   用户自己 AI 的 `POST /graph`）—— 它们没有画布上那颗药丸，不拦就永远不知道漏了边。
 *
 *   画布上人手打字那条路（`sendOps` 带 `draft:true`）**不开**，而且这不是偷懒：
 *   药丸已经在输入框里实时变灰、鼠标移上去就是同一句话（`canvas.ts` 的 `mentNodeHit`
 *   六种结局逐条对着 `resolveNodeRef` 写的）。真拦下来反而会锁死一种正常操作 ——
 *   上游边被删掉、胶囊变灰之后，用户想改提示词里**别的**一个字都改不动，
 *   因为整条提示词是一起存的。
 */
/** Only raised after the owned SQL transaction has successfully rolled back. */
export class GraphWriteRolledBack extends Error {}

/**
 * 这一批写卡里有没有**把模型改成一个后台停用的**。有就回报错原文，没有回 null。
 *
 * 2026-10-07 补：停用原来只在跑卡、扣钱之前（assertUsable）才拦，卡上照样能存进停用的 id ——
 * 用户的 AI 建完一整套卡、整批一跑才发现全是废的。三个写卡入口（画布 Agent 的 apply_ops、
 * POST /graph、CLI 的 node add/set）都在**服务端补默认之前**调它：补默认会把片子的默认模型
 * 写进新卡，那时就分不清哪个是调用方点名的了 —— 而片子默认被停用不该让人连卡都建不了。
 *
 * 只看**改了 model 的**：存量卡上已经存着停用 id 的，改提示词时浏览器会把整份 params
 * （连同那个旧 id）一起发回来，那不能连坐。
 */
export function hiddenModelWrite(ops: GraphOp[]): string | null {
  for (const op of ops) {
    const p = op.op === 'addNode' ? op.node.params : op.op === 'updateNode' ? op.patch.params : null
    if (!p || typeof p !== 'object' || !Object.hasOwn(p, 'model')) continue
    const id = String((p as Record<string, unknown>).model ?? '').trim()
    if (!id) continue
    const targetId = op.op === 'updateNode' ? op.id : ''
    const current = targetId ? nodes.get(targetId) : null
    if (current && String(current.params?.model ?? '') === id) continue
    const type = op.op === 'addNode' ? op.node.type
      : current?.type ?? ops.find((o): o is Extract<GraphOp, { op: 'addNode' }> => o.op === 'addNode' && o.node.id === targetId)?.node.type
    if ((type === 'image' || type === 'video' || type === 'audio') && isHidden(type, id)) {
      return `模型 ${id} 已经在后台停用，这一批卡一张都没存。换一个还开着的模型再写`
    }
  }
  return null
}

export function applyOps(
  filmId: string,
  ops: GraphOp[],
  /**
   * @param canvasId 这一批落在哪张画布上。不给 = 本片第一张。
   * @param withinTransaction 调用方已经开好事务；只给 HTTP graph 的幂等回放用，
   *   让节点、产物副本和回放凭据原子落库。
   */
  opts: {
    checkMentions?: boolean
    repairMentionNames?: boolean
    onMentionRepair?: (message: string) => void
    canvasId?: string | null
    withinTransaction?: boolean
    /** 这一批写完、框贴好之后，这几个组的框要是压着组外的东西，就整组让到空地（settleGroup）。打组那条路（groupNodesByName）给 */
    settleGroups?: string[]
  } = {},
): GraphOp[] {
  if (!films.get(filmId)) throw new Error(`影片 ${filmId} 不存在`)
  const cid = opts.canvasId ?? canvases.defaultId(filmId)
  /**
   * 没给坐标、却说了进哪个组的新卡（2026-10-31）：落点不走整批网格，排进那个组里。
   * 原来落点只看上游边和同宗，找不到就落到整张图右缘外，框再被 refitGroups 拉过去 ——
   * 用户的 AI 带 group 建卡，一个组框横跨九万多像素、盖住一百多张别人的卡。键是组 id，值是这一批新进去的卡（按建的顺序）。
   */
  const intoGroup = new Map<string, string[]>()
  /** 连线动过的下游，收在这儿，最后一起重算模式 */
  const touched = new Set<string>()
  /** 这一批动过节点的归属（建/删/改 parentId），组的成员表要跟着刷 */
  let regroup = false
  /** 这一批写过提示词的节点，最后一起查 `{{Node …}}` 指不指得着 */
  const wrote = new Set<string>()
  /**
   * 这一批没给坐标的卡，按锚分组各自摆一块网格（`startBatchPlan`）。
   * 键是锚的节点 id；没有锚的那些共用 `''` 这一块，摆在整张图右缘外面。
   */
  const plans = new Map<string, BatchPlan>()
  /** 几块网格共用的占用表，见 `startBatchPlan` 的 `taken` */
  let planTaken: Box[] | null = null
  const ownTransaction = opts.withinTransaction !== true
  if (ownTransaction) db.exec('BEGIN')
  let inverse: GraphOp[] = []
  try {
    const beforeNodes = nodes.list(filmId), beforeEdges = edges.list(filmId)
    const deletedArtifacts = new Map<string, string[]>()
    const preserveFrames = new Set<string>()
    for (const op of ops) {
      if ((op.op === 'addNode' || op.op === 'updateNode') && op.restoreGroupFrame) {
        const id = op.op === 'addNode' ? op.node.id : op.id
        if (id) preserveFrames.add(id)
      }
      switch (op.op) {
        case 'addNode': {
          if (!isNodeType(op.node.type)) throw new Error(`未知节点类型 ${op.node.type}`)
          if (RETIRED_NODE_TYPES.has(op.node.type)) {
            throw new Error('storyboard 是已退役的旧画布节点，只保留历史数据读取；新分镜请写 rows，再由脚本卡生成图片节点')
          }
          checkRef(filmId, op.node.refKind, op.node.refId)
          const params = validateParams(op.node.type, op.node.params ?? {})
          if (!params.ok) throw new Error(params.error)
          if(op.node.type==='video-clip'&&op.node.params?.smartCut&&Object.hasOwn(op.node.data??{},'clipTimelineData'))op.node.data!.clipTimelineData=normalizeSmartTimeline(op.node.data!.clipTimelineData,String(op.node.params?.aspectRatio||'16:9'))
          /**
           * **没给坐标就由服务端摆。**
           *
           * 以前缺省是 `nodes.create` 里的 `x ?? 0, y ?? 0` —— 原点。画布上只要
           * 原点附近有卡，新卡就压在它上面，而 `z = max+1` 保证压的是"盖住"那一面。
           * Agent 那条路上这是常态：它看不见坐标（`read_canvas` 以前不报），
           * schema 的例子还写着 `"x":0,"y":0`。
           *
           * 锚取**这一批里连到它身上的那条边的源节点** —— 模型的写法一向是
           * 先 addNode 再 addEdge，所以这一批里就有答案，等于「摆在上游右边」，
           * 和新卡落点的规矩（源右边、间隙 100、竖向偏移 0）同一套。
           * 找不到源就落到整张图右缘外面。
           */
          /** 交给服务端摆的（下面那块网格已经把它记进占用表了，建完不用再记一次） */
          const gridded = op.node.x === undefined && op.node.y === undefined
          const home = gridded && typeof op.node.parentId === 'string' && op.node.parentId ? nodes.get(op.node.parentId) : null
          if (home && home.type === 'group' && home.filmId === filmId && home.canvasId === cid) {
            // 先落在组框左上角占个位，这一批写完再和组里的老成员一起排（见循环后面那段）
            op.node.x = home.x + GROUP_PAD
            op.node.y = home.y + GROUP_PAD + GROUP_HEAD
            op.node.id ??= randomUUID()
            intoGroup.set(home.id, [...(intoGroup.get(home.id) ?? []), op.node.id])
          } else if (gridded) {
            const wired = ops.find(
              (o): o is Extract<GraphOp, { op: 'addEdge' }> =>
                o.op === 'addEdge' && o.edge.targetId === op.node.id,
            )
            const src = wired ? nodes.get(wired.edge.sourceId) : null
            /**
             * **没边可锚的时候还有两条路。**（2026-08-24 现场）
             *
             * 上面那条只在「这一批里有一条边连到它身上」时管用。可**改老素材**那条路
             * 天生没有边：用户说「这张定妆照重画一版」，她建的新卡跟老卡之间没有连线
             * （两张各出各的图），于是一路掉到整张图的右缘外面 ——
             * 现场是资产列在 x=0，三张「正稿」落在 x=7694 / 8416 / 9138，
             * 人在画布上根本找不到它们，看着就像「她没做」。
             *
             * ① `op.near` —— 调用方直说「摆在这张卡旁边」。**改老素材那条路走这个**：
             *    「新卡是老卡的下一版」这层关系只有调用方知道，
             *    图上没有任何边或绑定表达得出来。它不落库，只参与这一次落点计算。
             * ② 同宗（`refKind`/`refId` 一样的那些）里最靠右的一张 —— 「排在那一族后面」，
             *    和有边时「摆在上游右边」是同一句话，只是这里的「上游」是血缘不是连线。
             *    **它救不了「重画定妆照」**：绑了 `refKind:'asset'` 的图片节点跑起来走的是
             *    `generatePortrait`（构图写死、跑完自动登记回资产），所以真要另画一版正稿，
             *    那张卡本来就不该绑资产 —— 现场那三张没绑定，是对的。
             *    ② 管的是别的同宗情形（比如同一镜再加一张备选静帧）。
             *
             * 两条都没有（真的是一张全新的卡）才退回右缘外面，那是原来的行为。
             */
            // 锚必须**和这一批同一张画布**：另一张上的卡当锚，
            // 算出来的坐标落在这一张的一片空地里，看着像随机摆的
            const ok = (n: GraphNode | null) => (n && n.filmId === filmId && n.canvasId === cid ? n : null)
            const anchor = ok(op.near ? nodes.get(op.near) : null)
            let near = anchor ?? ok(src)
            if (!near && op.node.refKind && op.node.refId) {
              // 只在**这一张**上找同宗。另一张画布上的同宗卡当锚，
              // 算出来的落点在这一张上是一片空地里的一个怪坐标
              const kin = nodes.list(filmId, cid).filter(
                (n) => n.refKind === op.node.refKind && n.refId === op.node.refId,
              )
              for (const k of kin) if (!near || k.x > near.x) near = k
            }
            /*
             * 2026-08-24 改：一张一张 `findFreeSpot` → 整批共用一块网格。
             * 理由和网格的讲究写在 `startBatchPlan` 上面。锚一样的卡进同一块，
             * 所以「三张分镜图」出来是对齐的一列，不是三个台阶。
             */
            const key = near ? near.id : ''
            let plan = plans.get(key)
            if (!plan) {
              planTaken ??= nodes.list(filmId, cid).map((n) => boxOf(n, filmRatio(filmId)))
              plan = startBatchPlan(filmId, near, planTaken)
              plans.set(key, plan)
            }
            const at = nextBatchSpot(plan, NODE_SPECS[op.node.type].size)
            op.node.x = at.x
            op.node.y = at.y
          }
          /*
           * 名字必须**在这一批的事务里**算，不能提前算好：同一批里连建三张卡
           * （模型一句话建一串是常态），后两张要看得见前一张已经占了「图片节点 6」。
           * `nodes.list` 走的是同一个连接，事务内已 INSERT 的它读得到。
           */
          op.node.name = uniqueNodeName(filmId, op.node.type, op.node.name)
          if (op.node.type === 'director' && op.node.data?.directorScene) {
            validateDirectorScene(op.node.data.directorScene)
            op.node.data.directorScene = ensureDirectorIdentity(structuredClone(op.node.data.directorScene), op.node.id ?? randomUUID())
            op.node.data.directorRevision = (op.node.data.directorScene as any).revision
          }
          const created = nodes.create(filmId, {
            ...op.node, type: op.node.type, params: params.value, canvasId: cid,
          })
          if (Array.isArray(op.restoreArtifactIds)) {
            artifacts.restoreNodeBindings(
              op.restoreArtifactIds.filter((id): id is string => typeof id === 'string' && !!id),
              created.id,
              filmId,
            )
          }
          // 自带坐标的卡也要进占用表，否则后面那块网格看不见它、会摆上去
          if (!gridded && planTaken) planTaken.push(boxOf(created))
          if (typeof params.value.prompt === 'string') wrote.add(created.id)
          regroup = true
          break
        }
        case 'updateNode': {
          const cur = mine(filmId, op.id)
          const patch: Partial<GraphNode> = {}
          for (const k of PATCHABLE) {
            if (!Object.hasOwn(op.patch, k)) continue
            if (k === 'params') {
              // 合并而不是覆盖：前端只发改动的那个字段
              const merged = { ...cur.params, ...(op.patch.params ?? {}) }
              const v = validateParams(cur.type, op.patch.params ?? {})
              if (!v.ok) throw new Error(v.error)
              patch.params = { ...merged, ...v.value }
              for (const key of op.unset?.params ?? []) delete patch.params[key]
              if (Object.hasOwn(op.patch.params ?? {}, 'prompt')) wrote.add(op.id)
            } else if (k === 'data') {
              patch.data = { ...cur.data, ...(op.patch.data ?? {}) }
              for (const key of op.unset?.data ?? []) delete patch.data[key]
              if (cur.type === 'video-clip' && (cur.params.smartCut||op.patch.params?.smartCut) && Object.hasOwn(op.patch.data??{},'clipTimelineData'))patch.data.clipTimelineData=normalizeSmartTimeline(op.patch.data!.clipTimelineData,String(op.patch.params?.aspectRatio??cur.params.aspectRatio??'16:9'))
              if (cur.type === 'video-clip' && cur.params.smartCut && (Object.hasOwn(op.patch.data ?? {}, 'clipTimelineData') || Object.hasOwn(op.patch.data ?? {}, 'smartCutExpectedRevision'))) {
                if (Object.hasOwn(op.patch.data ?? {}, 'smartCutExpectedRevision') && op.patch.data!.smartCutExpectedRevision !== (cur.data.smartCutRevision ?? 0)) throw new Error('时间线已在其他窗口更新，请关闭后重新打开')
                patch.data.smartCutRevision = Number(cur.data.smartCutRevision ?? 0) + 1
                delete patch.data.smartCutExpectedRevision
              }
              if (cur.type === 'director') {
                const incoming = op.patch.data ?? {}
                const commands = Object.hasOwn(incoming, 'directorCommands')
                const writesScene = Object.hasOwn(incoming, 'directorScene')
                const clearsScene = (op.unset?.data ?? []).includes('directorScene')
                const prior = Number(cur.data.directorRevision ?? (cur.data.directorScene as any)?.revision ?? 0)
                if (commands && (writesScene || clearsScene)) throw Error('导演台：不能同时提交场景与局部命令')
                if (commands || writesScene || clearsScene) {
                  const expected = commands ? (incoming.directorCommands as any)?.baseRevision : incoming.directorExpectedRevision ?? (incoming.directorScene as any)?.revision - 1
                  if (expected !== prior) throw Error('导演台场景已被其他操作更新，请关闭后重新打开')
                  if (commands) patch.data.directorScene = applyDirectorCommands(cur.data.directorScene, incoming.directorCommands)
                  if (!clearsScene) {
                    const scene = structuredClone(patch.data.directorScene) as any
                    if (scene?.revision !== prior + 1) throw Error('导演台：修订号必须递增一')
                    const previousId = (cur.data.directorScene as any)?.sceneId
                    ensureDirectorIdentity(scene, previousId ?? cur.id)
                    if (previousId && scene.sceneId !== previousId) throw Error('导演台：场景 ID 不可修改')
                    validateDirectorScene(scene)
                    patch.data.directorScene = scene
                  }
                  patch.data.directorRevision = prior + 1
                } else if (Object.hasOwn(incoming, 'directorRevision') || (op.unset?.data ?? []).includes('directorRevision')) {
                  throw Error('导演台：不能直接修改修订号')
                }
                delete patch.data.directorCommands
                delete patch.data.directorExpectedRevision
              }
              /*
               * `natRatio` 改了就得重贴组框（2026-08-31）。
               *
               * 它是这个节点**量到的真身比例**，而 `boxOf` 认它 —— 也就是说改这一格
               * 等于改了这张卡在服务端眼里的宽高，跟往组里拖一张卡是同一类事件。
               * 不挂 `regroup` 的话：前端自愈把比例补写进来了、`boxOf` 也认了，
               * 可框要等到下一次有人往组里拖东西才重算，用户看到的还是那个包不住的框。
               */
              const before = (cur.data as { natRatio?: unknown }).natRatio
              const after = (patch.data as { natRatio?: unknown }).natRatio
              if (before !== after) regroup = true
            } else {
              ;(patch as Record<string, unknown>)[k] = op.patch[k]
            }
          }
          if (Object.hasOwn(op.patch, 'parentId')) regroup = true
          /*
           * 改名同样要唯一化 —— 否则用户把第二张卡也改叫「林夏」，按名字就再也指不着了。
           * `exceptId` 排除自己：不排的话「改成自己原来那个名」会被判成撞名，变成「林夏 2」。
           * 撤销走的也是这条路（undo 里存的是原名），排除了自己就能原样退回去。
           */
          if (patch.name !== undefined) patch.name = uniqueNodeName(filmId, cur.type, patch.name, op.id)
          nodes.update(op.id, patch)
          /*
           * 3D 展 UV 卡换方案：改 uvPick 就把卡上的模型换成那一套（model3d-land.ts 文件头）。画布、画布 Agent、用户的 AI、CLI
           * 改这一格都走到这儿，所以四处换方案是同一件事；撤销把 uvPick 改回去，同一个钩子把模型换回去。没有那一套就抛、整批回滚
           */
          if (cur.type === 'model3d' && Object.hasOwn(op.patch.params ?? {}, 'uvPick') && patch.params?.uvPick !== cur.params.uvPick) {
            adoptModel3dScheme(op.id, patch.params?.uvPick)
          }
          break
        }
        case 'moveNodes': {
          for (const m of op.moves) mine(filmId, m.id)
          /*
           * **挪组框 = 挪一整组**（2026-10-11）：成员按同一位移跟着走，同画布上手拖（canvas.ts 的 armDrag）。
           * 原来这儿只挪点名的那几个，于是画布 Agent / 用户的 AI / CLI 挪一个组，框走了、卡全留在原地
           * （有一部片把两个视频组框挪上去，32 段视频一段都没跟上）。成员坐标如果相对组框存，
           * 挪框天然带着成员；我们存绝对坐标，就在这儿补上。
           * 同一批里点名了的成员以点名为准（前端拖动会把成员一起发过来），撤销照旧由 graphInverse 按前后差量算。
           * 2026-10-31：组套组时逐层都带上 —— 原来只带直属成员，挪父组时子组的框走了、子组里的卡留在原地。
           */
          moveTrees(filmId, op.moves)
          break
        }
        case 'removeNode': {
          mine(filmId, op.id)
          // 顺带没了的东西必须一起记下来，否则撤销回来的是个断了线的孤儿节点
          const gone = [...edges.incoming(op.id), ...edges.outgoing(op.id)]
          // 节点删掉后这些行的 nodeId 会被外键置空。先拿住 id，逆操作才能把画面一起接回来。
          const artifactIds = artifacts.forNode(op.id).map((a) => a.id)
          deletedArtifacts.set(op.id, artifactIds)
          for (const e of gone) if (e.targetId !== op.id) touched.add(e.targetId)
          regroup = true
          nodes.remove(op.id)
          /*
           * 脚本卡上指着它的那格一起清掉
           * （删节点时对全图扫 linkedImageGroupId / linkedVideoGroupId，等于被删 id 的就置空）。
           * 不清的话「组删了」和「组还在」在脚本卡上长得一样。反方向不动：删脚本卡时
           * 组上的 sourceScriptNodeId 不清，组照旧有口。
           * 删连线**不解绑**，script-v2 的边是普通删除。
           * linkedAssetGroupId 同样清掉。
           * 写在事务里，撤销差量（graphInverse）会把它连同节点一起还原。
           */
          for (const holder of nodes.list(filmId)) {
            const d = holder.data as Record<string, unknown>
            const stale = LINKED_GROUP_KEYS.filter((k) => d[k] === op.id)
            if (!stale.length) continue
            const next = { ...d }
            for (const k of stale) delete next[k]
            nodes.update(holder.id, { data: next })
          }
          break
        }
        case 'addEdge': {
          const s = mine(filmId, op.edge.sourceId)
          const t = mine(filmId, op.edge.targetId)
          // 归一之后的口名才是要落库的那个（单口节点接受任何叫法，见 checkPorts）
          const { sourceHandle: sh, targetHandle: th } =
            checkPorts(s, t, op.edge.sourceHandle ?? 'out', op.edge.targetHandle ?? 'in')
          touched.add(t.id)
          if (wouldCycle(filmId, s.id, t.id)) throw new Error('这条边会连成环，产物就没有终点了')
          const before = edges
            .outgoing(s.id)
            .find((e) => e.targetId === t.id && e.sourceHandle === sh && e.targetHandle === th)
          // Legacy timelines did not record input membership. Stamp the pre-connect
          // inputs atomically so a newly connected source can be appended without
          // resurrecting clips the user intentionally deleted from older inputs.
          const timeline = t.data.clipTimelineData as Record<string, unknown> | undefined
          if (!before && t.type === 'video-clip' && t.params.smartCut && timeline &&
              Array.isArray(timeline.clips) && !Array.isArray(timeline.sourceNodeIds) &&
              !ops.some(op => op.op === 'addNode' && op.node.id === t.id)) {
            nodes.update(t.id, { data: { ...t.data,
              clipTimelineData: { ...timeline, sourceNodeIds: edges.incoming(t.id).map(e => e.sourceId) },
              smartCutRevision: Number(t.data.smartCutRevision || 0) + 1,
            } })
          }
          /*
           * `createdAt` 必须透传。多张参考图**全连在同一个 `in` 口上**，
           * 彼此之间除了 `createdAt` 没有任何别的区分 —— `{{Image 1}}` 是谁、
           * `{{Image 2}}` 是谁，全看它（`run.ts` 的 `nodeInputs` 按它排）。
           *
           * 这儿原来把它丢了，换成 `edges.create` 的 `?? now()`，于是**所有**
           * 走 applyOps 成批建边的路都会把入边顺序打乱。实测过两种，都无声无息：
           *
           *   删掉 A→C 再撤销      → A , B 变成 B , A（A 拿到「现在」，排到末尾）
           *   删掉上游节点 A 再撤销 → 同上，级联删掉的边全部换新时间戳
           *
           * 画布上的表现是「Ctrl+Z 之后图没变、线也还在，但下一次生成用错了参考图」。
           * `share.ts` / `breakdownLand.ts` / `edit.ts` 三处成批建边都记得传，
           * 唯独这条**唯一的批量通道**漏了。
           *
           * 手连一条边的地方不传，`undefined` 照旧落到 `?? now()`，行为不变。
           */
          edges.create(filmId, {
            id: op.edge.id,
            sourceId: s.id, targetId: t.id, sourceHandle: sh, targetHandle: th,
            createdAt: op.edge.createdAt,
          })
          break
        }
        case 'removeEdge': {
          const e = edges.list(filmId).find((x) => x.id === op.id)
          if (!e) {
            break
          }
          edges.remove(op.id)
          touched.add(e.targetId)
          break
        }
        case 'noop':
          break
        default:
          throw new Error(`未知操作 ${JSON.stringify(op).slice(0, 40)}`)
      }
    }

    /**
     * 连线动过的节点重算一次模式。
     *
     * 放在这批 op 的**最后**，而不是每加一条边就算一次：一次框选粘贴可能连出十条边，
     * 中间那些瞬时状态（连了 1 张、连了 2 张……）算出来的模式会被后面覆盖掉，
     * 白算不说，撤销记录里还会多出九条没人想撤的 updateNode。
     *
     * 挑模式的规则在 `modes.ts`：**当前模式装得下现在的入边就不动它**，
     * 所以用户手选的模式不会被一次连线顺手改掉。
     */
    if (touched.size) {
      const all = { nodes: nodes.list(filmId), edges: edges.list(filmId) }
      const inputIds = (id: string, ns: GraphNode[], es: GraphEdge[]) => {
        const valid = new Set(ns.map(n => n.id))
        return es.filter(e => e.targetId === id && valid.has(e.sourceId))
          .sort((a, b) => a.createdAt - b.createdAt).map(e => JSON.stringify([e.sourceId, e.sourceHandle]))
      }
      for (const id of touched) {
        if (wrote.has(id)) continue
        const cur = all.nodes.find(n => n.id === id)
        if (!cur || typeof cur.params.prompt !== 'string') continue
        // Match source identities, including reconnects, not their former ordinal. Undo restores the
        // prompt and edge IDs atomically through graphInverse below.
        const prompt = remapInputMentions(cur.params.prompt, inputIds(id, beforeNodes, beforeEdges), inputIds(id, all.nodes, all.edges))
        if (prompt !== cur.params.prompt) {
          cur.params = { ...cur.params, prompt }
          nodes.update(id, { params: cur.params })
        }
      }
      for (const c of recomputeModes(touched, all, blockedMode(filmId))) {
        const cur = all.nodes.find((n) => n.id === c.id)!
        nodes.update(c.id, { params: { ...cur.params, modeType: c.to } })
      }
    }

    /**
     * 这一批动过组的成员（加/删节点、或者直接改 `parentId`），框和成员表跟着重算。
     * 成员表是子节点 `parentId` 的镜像（冗余互存，`groups.ts` 文件头有出处）。
     *
     * 尺寸和成员变化计入本批差量，仍只占一次撤销。恢复历史时保留历史框尺寸，
     * 避免重新贴框把用户拉宽过的分组缩小；无关分组不参与本次重算。
     */
    /*
     * 进组的新卡排进去（2026-10-31）。组记着排法（groupLayoutMode：打组工具、脚本卡建的都有）就连老成员一起按它重排，
     * 和 groupNodesByName「已经在组里的老成员连同新收的一起重排」同一句话；
     * 没记排法的（画布上框选打的组，成员是人摆的）只往老成员右边续，不替人重摆。
     */
    for (const [gid, fresh] of intoGroup) {
      const g = nodes.get(gid)
      if (!g) continue
      const fr = filmRatio(filmId)
      const kids = nodes.list(filmId, g.canvasId).filter((n) => n.parentId === gid)
      const isNew = new Set(fresh)
      const old = kids.filter((n) => !isNew.has(n.id)).sort((a, b) => a.y - b.y || a.x - b.x)
      const added = fresh.flatMap((id) => kids.filter((n) => n.id === id))
      const mode = (g.data as { groupLayoutMode?: unknown }).groupLayoutMode
      const stored = GROUP_LAYOUTS.includes(mode as GroupLayout) ? mode as GroupLayout : null
      if (stored || !old.length) {
        const origin = old.length
          ? { x: Math.min(...old.map((n) => n.x)), y: Math.min(...old.map((n) => n.y)) }
          : { x: g.x + GROUP_PAD, y: g.y + GROUP_PAD + GROUP_HEAD }
        const all = [...old, ...added]
        moveTrees(filmId, memberPositions(all, origin, fr, stored ?? (all.length <= 4 ? 'row' : 'grid')).moves)
      } else {
        const boxes = old.map((n) => boxOf(n, fr))
        let x = Math.max(...boxes.map((b) => b.x + b.w)) + GRID_GAP_X
        const y = Math.min(...boxes.map((b) => b.y))
        const moves: { id: string; x: number; y: number }[] = []
        for (const n of added) { moves.push({ id: n.id, x, y }); x += boxOf(n, fr).w + GRID_GAP_X }
        nodes.move(filmId, moves)
      }
    }

    if (regroup) {
      const before = new Map(beforeNodes.map(n => [n.id, n]))
      const after = new Map(nodes.list(filmId).map(n => [n.id, n]))
      const affected = new Set<string>()
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        const a = before.get(id), b = after.get(id)
        if (!a || !b || a.parentId !== b.parentId || a.data.natRatio !== b.data.natRatio) {
          if (a?.parentId) affected.add(a.parentId)
          if (b?.parentId) affected.add(b.parentId)
        }
      }
      refitGroups(filmId, preserveFrames, affected)
    }

    /*
     * 框贴好了再看压没压着别人（2026-10-31）：先让这个组在它那一层让开，挪了就把头上几层重贴一遍，
     * 再让最外层那个组整块让开 —— 子组从父组里让出去会把父框撑大，撑大了的父框同样不能盖着别人。
     */
    const toSettle = [...new Set([...(opts.settleGroups ?? []), ...intoGroup.keys()])]
    for (const gid of toSettle) {
      if (settleGroup(filmId, gid)) refitGroups(filmId, preserveFrames, new Set([gid]))
      const top = ancestorsOf(nodes.list(filmId), gid).at(-1)
      if (top && settleGroup(filmId, top)) refitGroups(filmId, preserveFrames, new Set([top]))
    }

    /*
     * 胶囊那道闸放在**最后**：上面的边全连完了，同一批里「先建卡后连线」的写法才判得对。
     * 抛出去就是整批 ROLLBACK —— 整条写入中止并报错。
     */
    if (opts.checkMentions) {
      const repairs = checkMentions(filmId, wrote, opts.repairMentionNames === true)
      for (const repair of repairs) opts.onMentionRepair?.(repair)
    }

    inverse = graphInverse(beforeNodes, beforeEdges, nodes.list(filmId), edges.list(filmId), deletedArtifacts)
    if (ownTransaction) db.exec('COMMIT')
  } catch (err) {
    if (ownTransaction) {
      db.exec('ROLLBACK')
      throw new GraphWriteRolledBack(err instanceof Error ? err.message : String(err), {cause:err})
    }
    throw err
  }
  return inverse
}

/**
 * 「把这几张卡收进一个叫 X 的组里」——**按名字幂等**：已经有同名的组就并进去，没有就新建。
 *
 * 2026-08-26 从 `agent.ts` 的 `group_nodes` 抠出来，理由是 CLAUDE.md 那条三入口对齐：
 * CLI 那边原来只有「`pop node add --type group` 再一张一张 `--parent` 收」，
 * 少的正是「按名字幂等」这一层 —— 而少了它，「再往第一幕里加两张」就得先查有没有、
 * 查错了就多建一个同名的组。抠出来之后两处是同一段代码，不会再各自长歪。
 *
 * 落点、嵌套、重排这三条判断连注释一起搬过来的，别在调用方重写：
 * 组不收组（嵌套组画布画不出来，结果是一个看不见的框套框）；
 * 新组摆在成员堆的左上角而**不走 `findFreeSpot`**（组框是跟着成员算出来的，
 * 先有成员的位置才有框，给它找空位等于把框摆到一个没有成员的地方去）；
 * 已经在组里的老成员连同新收的一起重排（否则加两张进来会摞在老成员身上）。
 */
export type GroupSide = 'above' | 'below' | 'left' | 'right'
export const GROUP_SIDES: readonly GroupSide[] = ['above', 'below', 'left', 'right']

/**
 * 组框整块摆到参照卡的哪一侧（2026-10-11）：先贴着参照卡放，撞上别的卡 / 组就沿那个方向接着让，直到一片空地。
 * 起因：一部片要把做好的东西摆到剧本卡上方，助手只能读九十张卡的坐标、逐张算 —— 抄错一个 id 整批回滚，
 * 算对了组框又没跟上。位置这件事由服务端按真实尺寸算，助手只说「摆到哪张卡的哪一侧」。
 */
function besideSpot(ref: Box, w: number, h: number, side: GroupSide, obstacles: Box[]): { x: number; y: number } {
  const GAP = 120
  let x = side === 'right' ? ref.x + ref.w + GAP : side === 'left' ? ref.x - w - GAP : ref.x
  let y = side === 'above' ? ref.y - h - GAP : side === 'below' ? ref.y + ref.h + GAP : ref.y
  for (let i = 0; i < 400; i++) {
    const hit = obstacles.find((o) => x < o.x + o.w + 40 && x + w + 40 > o.x && y < o.y + o.h + 40 && y + h + 40 > o.y)
    if (!hit) break
    if (side === 'above') y = hit.y - h - GAP
    else if (side === 'below') y = hit.y + hit.h + GAP
    else if (side === 'left') x = hit.x - w - GAP
    else x = hit.x + hit.w + GAP
  }
  return { x: Math.round(x), y: Math.round(y) }
}

export function groupNodesByName(
  filmId: string,
  rawName: string,
  ids: string[],
  /**
   * layout：组内排法（宫格 / 水平一行 / 垂直一列，同画布排布菜单）。不给 = 老组照它存的排法、新组宫格 ——
   * 脚本卡那几组（资产组 / 分镜图组 / 视频组）就是宫格，不给就不变；「4 张以内排一行」那条默认在助手和 CLI 那层定。
   * beside：整组摆到这张卡的上 / 下 / 左 / 右，碰到别的卡往外让（besideSpot）。不给 = 新组落在成员原位、老组不动。
   */
  opts: {
    layout?: GroupLayout; beside?: { id: string; side: GroupSide }
    groupId?: string | null; parentId?: string | null; id?: string | null
    /** false = 排完不让位（批量整理时先把每个组排紧，最后统一让，免得先排的被还没整理的大框推远） */
    settle?: boolean
  } = {},
): { id: string; name: string; created: boolean; members: number; frame: GraphNode | null; layout: GroupLayout } {
  ensureGraph(filmId)
  // 给了 groupId 而 ids 是空的 = 只把这个老组照排法重排一遍（整理画布时用），不收新卡
  const relayOnly = !!opts.groupId && !ids.length
  if (!ids.length && !relayOnly) throw new Error('没说要把哪些卡收进去')

  /* 画布**从成员身上认**，不让调用方传：组和它的成员必须同处一张，
   * 传错一个参数就能造出「框在 A、卡在 B」——那个框从两张画布上看都是空的。
   * 成员跨了画布就当场拦下，别悄悄把它们并到第一张去。 */
  const picked = ids.flatMap((id) => { const n = nodes.get(id); return n && n.filmId === filmId ? [n] : [] })
  const cids = new Set(picked.map((n) => n.canvasId))
  if (cids.size > 1) throw new Error('这些卡不在同一张画布上，先挪到一起再打组')
  const cid = picked[0]?.canvasId ?? (relayOnly ? nodes.get(opts.groupId!)?.canvasId : null) ?? canvases.defaultId(filmId)

  const all = nodes.list(filmId, cid)
  const byId = new Map(all.map((n) => [n.id, n]))
  const members = ids.flatMap((id) => {
    const n = byId.get(id)
    return n && n.type !== 'group' ? [n] : []
  })
  if (!members.length && !relayOnly) throw new Error(`这些 id 在这部片里一个都找不到（或者都是组）：${ids.join(' ')}`)

  const exist = opts.groupId
    ? all.find((n) => n.type === 'group' && n.id === opts.groupId)
    : all.find((n) => n.type === 'group' && (n.name ?? '').trim() === rawName.trim())
  if (opts.groupId && !exist) throw new Error(`这张画布上没有 ${opts.groupId} 这个组`)
  const name = rawName.trim() || (exist?.name ?? '').trim()
  if (!name) throw new Error('组要有个名字，用户在画布上看的就是它')
  const parent = !exist && opts.parentId ? all.find((n) => n.type === 'group' && n.id === opts.parentId) : null
  if (!exist && opts.parentId && !parent) throw new Error(`要套进去的组 ${opts.parentId} 不在这张画布上`)
  const gid = exist?.id ?? (opts.id || randomUUID())
  const stored = (exist?.data as { groupLayoutMode?: unknown } | undefined)?.groupLayoutMode
  const layout: GroupLayout = opts.layout ?? (GROUP_LAYOUTS.includes(stored as GroupLayout) ? stored as GroupLayout : 'grid')
  const kids = exist ? [...all.filter((n) => n.parentId === gid), ...members] : members
  const uniq = [...new Map(kids.map((n) => [n.id, n])).values()]
  const fr = filmRatio(filmId)
  if (!uniq.length) throw new Error(`组「${name}」里一张卡都没有，没东西可排`)

  /* 组框左上角：摆到参照卡旁边 → besideSpot；否则新组落在成员原位、老组不动 */
  let ox = exist ? exist.x : Math.min(...members.map((n) => n.x))
  let oy = exist ? exist.y : Math.min(...members.map((n) => n.y))
  const ref = opts.beside ? all.find((n) => n.id === opts.beside!.id) : null
  if (opts.beside && !ref) throw new Error(`这张画布上没有 ${opts.beside.id} 这张卡，摆不到它旁边`)
  if (ref && opts.beside) {
    const size = memberPositions(uniq, { x: 0, y: 0 }, fr, layout)
    const w = size.w + GROUP_PAD * 2
    const h = size.h + GROUP_PAD * 2 + GROUP_HEAD
    const mine = new Set([gid, ...uniq.map((n) => n.id)])
    const obstacles = all.filter((n) => !mine.has(n.id) && n.parentId !== gid).map((n) => boxOf(n, fr))
    const spot = besideSpot(boxOf(ref, fr), w, h, opts.beside.side, obstacles)
    ox = spot.x
    oy = spot.y
  }

  const ops: GraphOp[] = []
  if (!exist) {
    ops.push({
      op: 'addNode',
      node: {
        id: gid, type: 'group', name, x: ox, y: oy, w: 400, h: 300,
        ...(parent ? { parentId: parent.id } : {}),
        // z 负数 = 垫在卡下面，和画布上框选「打组」写的是同一个数
        z: -1001,
        // groupLayoutMode 是**读得到**的：写 grid 的 griddedGroup 认它，整理画布时组内重排成网格；row / col 整块平移、排法不动
        data: { groupLayoutMode: layout, childNodeIds: [] },
      },
    })
  } else if (layout !== stored) {
    ops.push({ op: 'updateNode', id: gid, patch: { data: { groupLayoutMode: layout } } })
  }
  const grid = memberPositions(uniq, { x: ox + GROUP_PAD, y: oy + GROUP_PAD + GROUP_HEAD }, fr, layout)
  for (const n of uniq) ops.push({ op: 'updateNode', id: n.id, patch: { parentId: gid } })
  ops.push({ op: 'moveNodes', moves: grid.moves.map((m) => ({ id: m.id, x: m.x, y: m.y })) })
  /* 框跟成员同一批落，按真实尺寸贴：成员一个没换（只换了排法 / 位置）时 refitGroups 不会跑，框会留在原处 */
  ops.push({ op: 'updateNode', id: gid, patch: { x: ox, y: oy, w: grid.w + GROUP_PAD * 2, h: grid.h + GROUP_PAD * 2 + GROUP_HEAD } })

  applyOps(filmId, ops, { checkMentions: true, canvasId: cid, settleGroups: opts.beside || opts.settle === false ? [] : [gid] })
  return { id: gid, name, created: !exist, members: uniq.length, frame: nodes.get(gid) ?? null, layout }
}

/** 组框和成员对不对得上：成员全在框里、成员之间不重叠。助手打组 / 挪组之后拿它说话，不靠嘴说「排好了」 */
export function groupCheck(filmId: string, gid: string): { inside: number; total: number; overlaps: number; outside: string[] } {
  const all = nodes.list(filmId)
  const g = all.find((n) => n.id === gid)
  const kids = all.filter((n) => n.parentId === gid)
  const fr = filmRatio(filmId)
  const boxes = kids.map((n) => ({ n, b: boxOf(n, fr) }))
  const outside = g ? boxes.filter(({ b }) => b.x < g.x - 1 || b.y < g.y - 1 || b.x + b.w > g.x + (g.w ?? 0) + 1 || b.y + b.h > g.y + (g.h ?? 0) + 1) : boxes
  let overlaps = 0
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i].b, c = boxes[j].b
    if (a.x < c.x + c.w && a.x + a.w > c.x && a.y < c.y + c.h && a.y + a.h > c.y) overlaps++
  }
  return { inside: boxes.length - outside.length, total: boxes.length, overlaps, outside: outside.map(({ n }) => n.name || n.id) }
}
