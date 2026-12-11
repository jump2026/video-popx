import { artifacts, edges, nodes } from '../db/index.ts'
import type { BreakdownResult } from '../pipeline/breakdown.ts'
import { boxOf, fitFrame, gridPositions, GROUP_HEAD, GROUP_PAD, type StoryboardKind } from './groups.ts'
import { filmRatio } from './graph.ts'
import type { GraphNode } from './types.ts'

/**
 * 拉片切出来的东西怎么落到画布上。
 *
 * 这一步最容易做差的几处：
 *
 *   - 产物节点坐标全是 `(0,0)`，互相压在一起；
 *   - 组框是后建的，框跟成员对不上；
 *   - 产物**一条边都不连**，画布上看不出这堆图是从哪段视频来的；
 *   - 每帧几秒、BGM 取的哪一段，只活在任务结果里，画布上一个字都没有。
 *
 * 所以这儿四件事一起做，缺一件都会退回上面那种「东西是出来了但看不懂」：
 *
 *   1. **服务端算好位置**再落库 —— 前端拿到的每个节点都已经在它该在的格子里。
 *   2. 每一组是一个真的分镜图组（`storyboardGroupType`），框贴着成员算，
 *      跟脚本节点那两个组走同一套 `gridPositions` / `fitFrame`。
 *   3. **产物连边回拉片节点**，一眼看得出这堆东西是谁拆出来的。
 *   4. 时间码写进 `data.sourceIn` / `data.sourceOut`，交付说明写进拉片节点的 `data.delivery`。
 *
 * 重跑不删旧的（`outputGroupIds` 只加不清），上一跑的账挪进 `data.prevRuns`。
 */

/** 两组之间、以及和拉片卡之间留多少。跟 `graph.ts` 的 COL_GAP / ROW_GAP 同一套数 */
const COL_GAP = 90
const ROW_GAP = 60

export interface LandResult {
  nodes: number
  groups: number
  edges: number
}

interface Placed {
  node: GraphNode
  /** 这个产物在源片上的哪一段 */
  in: number
  out: number
}

/**
 * 把一次拉片的结果落成画布上的节点、组和边。返回建了多少个。
 *
 * **整件事在一个事务里**（调用方用 `db` 的事务包着）：一半节点落了一半没落的画布，
 * 比一个都没落难收拾得多 —— 用户看到的是「拆出来 12 张，画布上只有 7 张」，
 * 而那 5 张的文件其实就在盘上。
 */
export function landBreakdown(node: GraphNode, r: BreakdownResult, userId: string | null): LandResult {
  const filmId = node.filmId
  const made: Placed[] = []
  let groupCount = 0
  let edgeCount = 0

  /** 一次拉片落下的东西身上都带这三样，方便日后按跑次找回来 */
  const stamp = {
    breakdownNodeId: node.id,
    breakdownRunId: r.runId,
    sourceNodeName: node.name || '逐帧拉片',
  }

  // ---- 分镜帧：图片节点 + 0 点产物行
  const frameNodes = r.frames.map((f) => {
    const n = nodes.create(filmId, {
      canvasId: node.canvasId,
      type: 'image',
      name: f.name,
      data: { ...stamp, sourceIn: f.in, sourceOut: f.out },
    })
    zeroArtifact(n, filmId, 'image', null, f.path, f.name, { in: f.in, out: f.out, runId: r.runId }, userId)
    made.push({ node: n, in: f.in, out: f.out })
    return n
  })

  // ---- 片段：视频节点。**tier 必须是 draft** —— `outputFiles` 按节点自己那格 tier 查产物，
  // 默认就是 draft，产物行写成别的档，卡片上就会是一句「还没有视频」而文件明明在盘上
  const clipNodes = r.clips.map((c) => {
    const n = nodes.create(filmId, {
      canvasId: node.canvasId,
      type: 'video',
      name: c.name,
      params: { tier: 'draft' },
      data: { ...stamp, sourceIn: c.in, sourceOut: c.out, seconds: c.seconds },
    })
    zeroArtifact(n, filmId, 'video', 'draft', c.path, c.name, {
      in: c.in, out: c.out, seconds: c.seconds, runId: r.runId,
    }, userId)
    made.push({ node: n, in: c.in, out: c.out })
    return n
  })

  // ---- 音轨：音频节点。它的画面就是 `params.path` 那一格，不走产物行（`types.ts` 的 ArtifactKind 注释）
  const audioNodes = r.audios.map((a) => {
    const n = nodes.create(filmId, {
      canvasId: node.canvasId,
      type: 'audio',
      name: a.name,
      params: { path: a.path },
      data: { ...stamp, sourceIn: a.in, sourceOut: a.out, seconds: a.seconds, whole: a.whole },
    })
    made.push({ node: n, in: a.in, out: a.out })
    return n
  })

  // ---- 边：拉片节点 → 每一个产物
  //
  // 连的是**拉片节点**而不是源视频节点：这样产物落在拉片卡右边那一列（`layeredLayout`
  // 按最长路径分列），左边一路 素材 → 拉片 → 产物 读下来就是这件事本身的顺序。
  // 想追回源片也只有一跳 —— 拉片节点的入边就指着它。
  const all = [...frameNodes, ...clipNodes, ...audioNodes]
  for (const [i, p] of all.entries()) {
    // `createdAt` 递增 1ms 手写进去：一批边在同一毫秒里建完的话顺序就成了 SQLite 的心情，
    // 而入边顺序在这套里是有意义的（`edges.create` 的注释）
    edges.create(filmId, { sourceId: node.id, targetId: p.id, createdAt: Date.now() + i })
    edgeCount++
  }

  // ---- 组 + 位置
  const fr0 = filmRatio(filmId)
  const origin = { x: node.x + boxOf(node, fr0).w + COL_GAP, y: node.y }
  const blocks = r.groups.map((g) => ({
    kind: g.kind as StoryboardKind,
    title: g.title,
    members: g.members
      .map((i) => (g.kind === 'image' ? frameNodes[i] : g.kind === 'video' ? clipNodes[i] : audioNodes[i]))
      .filter((n): n is GraphNode => Boolean(n)),
  })).filter((b) => b.members.length)

  const groupIds: string[] = []
  let y = clearY(filmId, node.canvasId, origin, blocks, new Set(all.map((n) => n.id)))
  for (const b of blocks) {
    const grid = gridPositions(b.members, { x: origin.x + GROUP_PAD, y: y + GROUP_PAD + GROUP_HEAD }, fr0)
    nodes.move(filmId, grid.moves)
    // 框贴着**摆好之后**的成员算 —— 先算框再摆图，框永远差一步
    const kids = b.members.map((m) => nodes.get(m.id)!).filter(Boolean)
    const frame = fitFrame(kids, fr0)!
    const g = nodes.create(filmId, {
      canvasId: node.canvasId,
      type: 'group',
      name: b.title,
      ...frame,
      // 压在所有节点底下。组是背景，不是一张能挡住图的卡片（脚本卡建的组也是这个数）
      z: -1001,
      data: {
        storyboardGroupType: b.kind,
        storyboardTitle: b.title,
        /**
         * 脚本那一路的组指回脚本节点（`sourceScriptNodeId`），拉片这一路指回拉片节点。
         * 两个键都写：前者让画布上那套已有的「这个组是谁生的」照常认得出，
         * 后者说清是哪一次拉片 —— 重跑之后画布上会同时存在好几批组。
         * 拉片组不该有能接的口，所以前者不让它长口，
         * `groups.ts` groupHasPorts 见到 breakdownSourceNodeId 就判无口。
         */
        sourceScriptNodeId: node.id,
        breakdownSourceNodeId: node.id,
        breakdownRunId: r.runId,
        childNodeIds: kids.map((n) => n.id),
        groupLayoutMode: 'grid',
      },
    })
    for (const m of kids) nodes.update(m.id, { parentId: g.id })
    groupIds.push(g.id)
    groupCount++
    y += frame.h + ROW_GAP
  }

  // ---- 拉片节点自己那份账
  const cur = nodes.get(node.id) ?? node
  const prev = Array.isArray(cur.data.prevRuns) ? (cur.data.prevRuns as unknown[]) : []
  const last = cur.data.lastRun ? [cur.data.lastRun] : []
  nodes.update(node.id, {
    data: {
      ...cur.data,
      /**
       * **只加不清**（重跑时 `outputGroupIds` 是 append 的）。
       * 上一跑的组还在画布上指着盘上真实存在的文件，清掉这个数组等于把它们变成孤儿。
       */
      outputGroupIds: [...(Array.isArray(cur.data.outputGroupIds) ? cur.data.outputGroupIds : []), ...groupIds],
      // 带时间码的交付说明
      delivery: r.delivery,
      deliveryAt: Date.now(),
      lastRun: {
        runId: r.runId,
        at: Date.now(),
        frames: r.frames.length,
        clips: r.clips.length,
        audios: r.audios.length,
        groups: groupCount,
        named: r.named,
        model: r.model,
        points: r.points,
        notes: r.notes,
      },
      // 上一跑挪进历史。留 5 条 —— 再多就只是在把 data 撑大
      prevRuns: [...last, ...prev].slice(0, 5),
    },
  })

  return { nodes: all.length, groups: groupCount, edges: edgeCount }
}

/**
 * 给这批产物找一条不压别人的横带。
 *
 * 只往下让，不往右让：往右让会把这堆东西推出「拉片节点右边那一列」，
 * 而那一列的位置本身就是「这是它拆出来的」这句话（`layeredLayout` 也会这么排）。
 * 一次让 60（一个 ROW_GAP），最多让 200 次 —— 让不开就摆在那儿，
 * 压着总比丢在画布外面找不着强。
 */
function clearY(
  filmId: string,
  canvasId: string,
  origin: { x: number; y: number },
  blocks: { members: GraphNode[] }[],
  mine: Set<string>,
): number {
  /**
   * **组框也算占用**（2026-08-17 改）。这一行原来是 `n.type !== 'group'`，
   * 于是它躲卡不躲框：《未命名项目 2》的「视频组」是 710×2928 一条竖板，
   * 拉片产物照旧落在它身上，用户看到的就是「新东西叠在我原来那块面板上」。
   *
   * 只排除**我自己这一批的**框（`mine` 里已经有了）。别人的框是面板，
   * 面板底下不该长东西 —— 它一张开就把新卡遮住，而它的 z 是 -1001（画在最底），
   * 所以视觉上是"新卡浮在面板上面"，比压着一张卡更像坏了。
   */
  const fr = filmRatio(filmId)
  const others = nodes.list(filmId, canvasId).filter((n) => !mine.has(n.id)).map((n) => boxOf(n, fr))
  // 这批东西整体占多大：按各组网格算，宽取最宽的那一组
  let w = 0
  let h = 0
  for (const b of blocks) {
    const g = gridPositions(b.members, { x: 0, y: 0 }, fr)
    w = Math.max(w, g.w + GROUP_PAD * 2)
    h += g.h + GROUP_PAD * 2 + GROUP_HEAD + ROW_GAP
  }
  let y = origin.y
  for (let i = 0; i < 200; i++) {
    const box = { x: origin.x, y, w, h }
    if (!others.some((o) => hit(o, box))) return y
    y += ROW_GAP
  }
  return y
}

const hit = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * 给一个本地切出来的文件补一条产物行，**points 记 0**。
 *
 * 为什么非要有这条行：画布上的图 / 视频节点只认 `artifacts.selectedForNode`，
 * 没有行就是一张写着「未出图」的空卡，而文件其实好端端躺在盘上。
 * 为什么 points 是 0：这一步是 ffmpeg 在本机切的，网关一次都没碰 ——
 * 写成别的数就会在日限和账单里凭空多出一笔（`artifacts.copyToNode` 是同一个道理）。
 * 这一跑真花掉的钱只有问模型那一发，它单独记一条 `kind: 'breakdown'`。
 */
function zeroArtifact(
  n: GraphNode,
  filmId: string,
  kind: 'image' | 'video',
  tier: 'draft' | null,
  path: string,
  name: string,
  params: Record<string, unknown>,
  userId: string | null,
) {
  const a = artifacts.create({
    filmId,
    nodeId: n.id,
    kind,
    tier,
    // 「谁做的」这一格写 ffmpeg 而不是某个模型名：它就是 ffmpeg 切的，
    // 写成模型名会让「这个模型交付过什么尺寸」那套统计（`deliveredBy`）吃进假数据
    model: 'ffmpeg',
    prompt: name,
    params: { ...params, from: 'breakdown' },
    userId,
  })
  artifacts.patch(a.id, { status: 'completed', path, points: 0, error: null })
}
