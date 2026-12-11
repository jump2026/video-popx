import { NODE_SPECS } from './nodeTypes.ts'
import type { GraphNode } from './types.ts'

/**
 * 分镜图组 —— 脚本节点右边那一片框起来的图。
 *
 * 脚本节点跑完，
 * 生成的每一张图各是一个节点，外面套一个 group 当背景框，双向指针互存：
 *
 * ```
 * 脚本节点 data.linkedImageGroupId  →  组 id
 * 组 data.sourceScriptNodeId       →  脚本节点 id
 * 组 data.storyboardGroupType      =  "image" | "video"
 * 组 data.storyboardTitle          =  "分镜图 · 脚本 8"
 * 组 data.childNodeIds             =  组里的图/视频节点（和子节点的 parentId 冗余互存）
 * 组 data.groupLayoutMode          =  "grid"
 * ```
 *
 * 组只在用户明确执行脚本卡第三阶段时创建，不会在打开画布时自动补回。
 * **删掉组，脚本卡上指向它的那格一起清掉**（`graph.ts` removeNode），
 * 下次再点「生成分镜」就新建一组 ——
 * 早先这儿写的是「记过就不再补」，那是 `ensureStoryboardGroups` 自动补组时代的规矩，
 * 那个函数已经没有了。
 *
 * 除了双向指针，还有一条真边：脚本卡 → 分镜图组 / 视频组。
 * 有这条边，组卡才有口 —— 见下面 `groupHasPorts`。
 *
 * 这个模块**故意不碰数据库**，理由和 `modes.ts` 一样：布局是纯几何，
 * 拿一批节点算一批位置，好在预演脚本和迁移里直接跑。
 */

/** 组框比里面的东西大出这一圈 */
export const GROUP_PAD = 44
/**
 * 上边再多留出标题条的高度，不然第一排图会顶在组名上。
 *
 * 组框「上边 = 孩子包围盒 + p + 36」，配上 `GROUP_PAD = 44` 就是固定的 44 / 80。
 *
 * 在此之前这儿是 30（上边 74），跟 44 / 80 差 6px —— 是写漏了，所以直接改回 36。
 */
export const GROUP_HEAD = 36

/** 网格的横竖间距。和 `graph.ts` 的 COL_GAP / ROW_GAP 同一套数，组内组外看着才是一张图 */
export const GRID_GAP_X = 90
export const GRID_GAP_Y = 60

/**
 * `audio` 这一档是逐帧拉片带来的（音乐参考组），脚本卡那条路没有它 ——
 * 脚本卡只建 image / video 两种组（`scriptCard.ts`），不受这里变宽的影响。
 * 放进同一个类型是为了让音频组跟另外两种走**同一套**摆网格和贴框
 * （`layeredLayout` 的 gridded、`refitGroups`），而不是在画布上当一个不会跟着成员走的死框。
 */
export type StoryboardKind = 'image' | 'video' | 'audio'

export interface StoryboardGroupData {
  storyboardGroupType: StoryboardKind
  storyboardTitle: string
  sourceScriptNodeId: string
  childNodeIds: string[]
  groupLayoutMode: 'grid'
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/**
 * 出画面的那几种卡：画布上的尺寸是**按当前画幅现算**的，短边恒 350
 * （`canvas.ts` 的 `sizeOf` / `NODE_EDGE`，出处见 `nodeTypes.ts` size 那格的注释）。
 * 存在 `w` / `h` 里的值它根本不认 —— 所以服务端也不能认。
 */
const PIC_TYPES = new Set(['image', 'video', 'upload', 'video-clip'])
const NODE_EDGE = 350

/** `"9:16"` → 0.5625。认不出来按 16:9 —— 和前端 `ratioOf` 的兜底同一个数 */
function parseRatio(raw: unknown): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:：]\s*(\d+(?:\.\d+)?)\s*$/.exec(String(raw ?? ''))
  if (!m) return 16 / 9
  const a = Number(m[1]), b = Number(m[2])
  return a > 0 && b > 0 ? a / b : 16 / 9
}

/**
 * 这个节点**量到的**真身比例，没量到回 null。
 *
 * 和 `params.aspectRatio` 分得很开，两者说的不是一件事：
 * 参数说的是「下一次要出多大」，这一格说的是「屏幕上这张已经是多大」。
 * 贴组框要的永远是后者 —— 框包的是画出来的那个卡，不是下次的打算。
 *
 * 闸设在 0.05–20：一条 20:1 的横幅和一条 1:20 的竖幅都还算图，
 * 再出格的多半是量错了（0 宽、NaN、被谁手写进去一个字符串），宁可退回参数那条链。
 */
function natRatio(n: GraphNode): number | null {
  const raw = (n.data as { natRatio?: unknown } | undefined)?.natRatio
  const r = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(r) && r >= 0.05 && r <= 20 ? r : null
}

/**
 * 一个节点占多大：拉伸过的（text / script / group）自己存了 w/h，其余按类型默认尺寸。
 *
 * **出画面的那几种是例外**，2026-08-28 补的：它们的 `size` 写的是 622×350（16:9 那一档），
 * 而画布上真正画出来的是「短边 350、长边按当前画幅算」。竖片 9:16 是 350×622 ——
 * 服务端照 622×350 去贴组框，框就会**又宽又矮**，底下那截卡露在框外面。
 * 用户报的就是这个：「打组功能对于 9:16 的素材卡底部会包不齐」。
 *
 * `filmRatio` 是影片的画幅，节点自己没设 `aspectRatio` 时按它算 ——
 * 跟 `run.ts` 下单时那条 `node.params.aspectRatio ?? film.aspectRatio` 是同一条规矩，
 * 也跟前端 `effParam` 的兜底链一致。不传就退回 16:9。
 *
 * ~~拿不到真身尺寸这一点和前端有差~~ —— **2026-08-31 补上了**，就是上面那句
 * 「要把量到的真身比例存回节点才治得了」。存的地方是 `data.natRatio`（一个数），
 * 写它的有两条路：上传当场量（`POST /api/uploads` 本来就 ffprobe 了一遍，
 * 以前把 width/height 白扔了）、以及前端图一加载完的自愈回写（`canvas.ts` 的 `natSeen`）。
 *
 * **为什么非补不可**：上一版只治了「节点自己写了 `aspectRatio`」那一种，
 * 而**粘贴/拖进来的外部图从来不带这个参数** —— 于是每一张 upload 都被按影片画幅算。
 * 用户 2026-08-31 报的现场（影片「小樱大战罗宾」，16:9）：
 * 一张 895×2630 的竖图，服务端按 622×350 贴框，画布上真身是 350×1028.5，
 * **底下露出 234.5px**；另一张 720×1280 的露出 228px。两个组框的存值
 * （838×868 / 710×1148）拿 622×350 逐字复算得出，一个像素不差 —— 根因就在这儿。
 *
 * 顺带治好的是**报给莎莎的那个数**：`read_node` 念的也是这条链，
 * 那一轮她读到的是「w:622, h:350」，跟屏幕上那张竖图完全不是一回事。
 *
 * 还剩一处不贴身：节点的图被清掉之后 `natRatio` 会留着（前端只在**加载完**时写，
 * 没有「画面没了」这个事件）。那一格此后按旧比例贴框 —— 比今天这种系统性偏差小得多，
 * 而且下一次出图落地就自己改回来了。
 */
export function boxOf(n: GraphNode, filmRatio?: string | null): Box {
  const spec = NODE_SPECS[n.type]
  if (PIC_TYPES.has(n.type)) {
    const own = (n.params as { aspectRatio?: unknown } | undefined)?.aspectRatio
    const r = natRatio(n) ?? parseRatio(own || filmRatio)
    return r >= 1
      ? { x: n.x, y: n.y, w: Math.round(NODE_EDGE * r), h: NODE_EDGE }
      : { x: n.x, y: n.y, w: NODE_EDGE, h: Math.round(NODE_EDGE / r) }
  }
  return { x: n.x, y: n.y, w: n.w ?? spec.size.w, h: n.h ?? spec.size.h }
}

/** 这个节点是不是分镜图组（手建的普通分组不算，它的 data 里没有这个字段） */
export function storyboardKind(n: GraphNode): StoryboardKind | null {
  if (n.type !== 'group') return null
  const k = (n.data as { storyboardGroupType?: unknown }).storyboardGroupType
  return k === 'image' || k === 'video' || k === 'audio' ? k : null
}

/**
 * 这个组有没有口（一个入口、一个出口）。
 *
 * 带 `sourceScriptNodeId` 的组才有能接的入口和出口；手建的组、资产组都没有口。
 * 拉片组两个字段都写（`breakdownLand.ts`），这里以 `breakdownSourceNodeId` 为准排掉。
 *
 * 服务端 `checkPorts` 和前端 `portsOf` / `linkErr` 判的是同一条，改一处就改三处。
 */
export function groupHasPorts(n: { type: string; data: Record<string, unknown> }): boolean {
  if (n.type !== 'group') return false
  const src = n.data.sourceScriptNodeId
  return typeof src === 'string' && src !== '' && !n.data.breakdownSourceNodeId
}

/**
 * 这个组的内部要不要按网格重排。
 *
 * 分镜图组一律要；除此之外，**谁显式写了 `groupLayoutMode: "grid"` 谁就要**。
 *
 * 那个字段从建组那天起就在写，
 * 但**一直没人读**（2026-08-24 查出来）—— 判据全挂在 `storyboardGroupType` 上。
 * 于是画布 Agent 想建一个「第一幕」这样的工作组、让里面的卡自动排整齐，
 * 除非它谎称自己是分镜图组，否则做不到。现在这格开始算数了。
 *
 * 画布上框选「打组」建出来的组写的是 `data: {}`，读到 undefined → 不重排，
 * 行为和以前一模一样：用户自己摆的组内布局，整理画布没有理由替他重摆。
 */
export function griddedGroup(n: GraphNode): boolean {
  if (n.type !== 'group') return false
  if (storyboardKind(n)) return true
  return (n.data as { groupLayoutMode?: unknown }).groupLayoutMode === 'grid'
}

/** 组名。格式是「分镜图 · <脚本名>」/「视频组 · <脚本名>」 */
export function groupTitle(kind: StoryboardKind, scriptName: string): string {
  const head = kind === 'image' ? '分镜图' : kind === 'video' ? '视频组' : '音频组'
  return `${head} · ${scriptName}`
}

/**
 * 网格几列。
 *
 * 尽量方 —— 12 镜排成 4×3 比排成一条 12 层楼高的柱子好找得多。
 * 封顶 4 列是因为再宽就横向超出一屏，找第 5 镜要平移，等于没排。
 */
/** 组内排法：宫格 / 水平一行 / 垂直一列（画布排布菜单那三档，canvas.ts 的 layoutSel） */
export type GroupLayout = 'grid' | 'row' | 'col'
export const GROUP_LAYOUTS: readonly GroupLayout[] = ['grid', 'row', 'col']

export function gridCols(count: number): number {
  return Math.max(1, Math.min(4, Math.ceil(Math.sqrt(count))))
}

/**
 * 把一批节点摆成网格，左上角对齐 `origin`。
 *
 * 格子大小取这批里最大的那个，所有格一样大 —— 参差不齐的格子会让「第 3 行第 2 个」
 * 这种数格子的读法失效，而数格子正是网格唯一的好处。
 */
export function gridPositions(
  members: GraphNode[],
  origin: { x: number; y: number },
  filmRatio?: string | null,
  /** 排法，同画布排布菜单那三档：宫格（默认）/ 水平一行 / 垂直一列 */
  layout: GroupLayout = 'grid',
): { moves: { id: string; x: number; y: number }[]; w: number; h: number } {
  if (!members.length) return { moves: [], w: 0, h: 0 }
  const cols = layout === 'row' ? members.length : layout === 'col' ? 1 : gridCols(members.length)
  const rows = Math.ceil(members.length / cols)
  const cw = Math.max(...members.map((n) => boxOf(n, filmRatio).w))
  const ch = Math.max(...members.map((n) => boxOf(n, filmRatio).h))
  const moves = members.map((n, i) => ({
    id: n.id,
    x: origin.x + (i % cols) * (cw + GRID_GAP_X),
    y: origin.y + Math.floor(i / cols) * (ch + GRID_GAP_Y),
  }))
  return {
    moves,
    w: cols * cw + (cols - 1) * GRID_GAP_X,
    h: rows * ch + (rows - 1) * GRID_GAP_Y,
  }
}

/**
 * 框住这批子节点的那个矩形。空数组回 null（没成员就没框可算，框留原地由调用方决定）。
 *
 * 一度写成「只许长不许缩」，想的是别把用户拖大过的框收回去。预演里当场推翻：
 * 加一镜再删掉，框还留着多出来的那一行高度，画布上就是一大块空框吊在下面。
 * 现在**每次都贴着成员重算**，理由写在 `graph.ts` 的 refitGroups 上面。
 */
export function fitFrame(children: GraphNode[], filmRatio?: string | null): Box | null {
  if (!children.length) return null
  const boxes = children.map((n) => boxOf(n, filmRatio))
  const x = Math.min(...boxes.map((b) => b.x)) - GROUP_PAD
  const y = Math.min(...boxes.map((b) => b.y)) - GROUP_PAD - GROUP_HEAD
  const r = Math.max(...boxes.map((b) => b.x + b.w)) + GROUP_PAD
  const b = Math.max(...boxes.map((b) => b.y + b.h)) + GROUP_PAD
  return { x, y, w: r - x, h: b - y }
}
