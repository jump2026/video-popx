import { expandGroupSources } from './group-sources.ts'
import { nodeKind } from './media.ts'
import type { GraphEdge, GraphNode, NodeType } from './types.ts'

/**
 * 生成模式：连了几个什么，就是什么模式。
 *
 * 边**没有类型化端口** —— `sourceHandle` 恒为 `source`、`targetHandle` 恒为 `target`。
 * 所以「这条线是首帧还是尾帧还是参考图」不写在端口上，
 * 而是由**模式 + 入边顺序**共同决定。
 *
 * 关键的一条：**模式不是纯推导，是「存下来 + 对不上才改」。**
 * 规则是：**当前模式还装得下现在的入边就不动它；装不下才换成第一个装得下的。**
 * 用户在生成器卡上手选的模式因此能留住，而不是下一次连线就被系统改掉。
 */

export type Mode =
  | 'text2image'
  | 'image2image'
  | 'text2video'
  | 'singleImage2video'
  | 'frames2video'
  | 'image2video'
  | 'mixed2video'
  | 'videoEdit2video'
  | 'longVideo'

interface ModeSpec {
  mode: Mode
  label: string
  /** 出现在哪种节点上 */
  on: NodeType
  /** 能吃几张图（含首尾） */
  images: [number, number]
  /** 能吃几条视频 */
  videos: [number, number]
  /** 下拉里排第几。**跟下面那个数组的次序是两回事**，理由见 `modesFor` */
  ui: number
  /** 下拉里那颗青色小角标。目前只有超长视频有 */
  beta?: true
}

/**
 * 顺序即优先级：`pickMode` 从上往下挑第一个装得下的。
 *
 * 视频那几档的次序 2026-08-31 改过。原来写的是
 * 「特例排在通例前面」（恰好 1 张先归图生视频、恰好 2 张先归首尾帧）。
 *
 * 「特例先于通例」听着像常识，代价是**默认把用户连的第一张图当字面意义的第 0 帧** ——
 * 正是 `framesOf` 底下记着的那次「锚错了比没锚更贵」。全能参考猜错了只是弱一点，
 * 图生视频猜错了，整条片子从一张不该当首帧的图往后推。
 *
 * 所以现在是：0 入边归文生视频，**一有画面素材就归全能参考**。
 * 另外四档只在**用户手选**、或者**全能参考被 `blocked` 拦下**时才落上去 ——
 * 拦下之后走的仍是「恰好 1 张→图生视频、2 张→首尾帧」那条老路，退档能力一点没丢。
 * 分镜链那三张卡不靠这条规则：`graph.ts` 建卡时就把 `singleImage2video` 写死在
 * `params` 里（那张静帧确实是第 0 帧），`pickMode` 的「装得下就留着」替它守住。
 *
 * 后两档（视频编辑 / 超长视频）是 2026-08-13 补的：同一张空卡、同一个零入边，
 * Seedance 2.0 的下拉是 5 档，Seedance 2.5 是 7 档 ——
 * **「这一档在不在下拉里」是模型说了算的**，所以这张表列的是「世上有哪几档」，
 * 不是「这张卡上会看见哪几档」。后者由前端按模型声明的 `modes[]` 再筛一道（`modeAvail`）。
 *
 * 这两档排在数组最后，是为了不动 `pickMode` 的既有判决：
 *   `videoEdit2video` 恰好吃 1 图 + 1 片，而 `mixed2video` 的 0–9 / 0–9 也装得下 ——
 *   排在它后面，一图一片连进来仍然判成「全能参考」，
 *   「视频编辑」只在用户手选、或者模型不支持参考图退到它时才落上去。
 *   `longVideo` 的 0 图 0 视频跟 `text2video` 完全重合，同理：自动永远选文生视频，
 *   超长是**用户明确要的东西**（一次三百来点），不能是连线连出来的结果。
 *
 * **上面这句话 2026-08-21 之前是假的**，而且假得很贵：`mixed2video` 原来写的是
 * `[0,9]/[0,9]`，于是连到第 10 张图时**每一档都不 fits**，`pickMode` 掉进兜底
 * `here[here.length-1]` —— 数组最后一个正是 `longVideo`。实测 8 张 9 张还是
 * `image2video`，第 10 张一连上，卡上那一档自己跳成「超长视频」。两重代价叠着：
 * 一次三百来点，而且 `longVideo` 只吃 `[0,1]` 张图，那 10 张里 9 张被默默丢掉。
 * 用户手动改回去也留不住 —— 再动一条边 `recomputeModes` 又把它顶回来。
 *
 * 两处一起改的：这儿的上限放到 99，`pickMode` 的兜底不再许落到 beta 档（见那儿）。
 * 上限这个数**从来就只是前端置灰阈值** —— 真闸是 `generate.ts` 的 `capRefs`，
 * 按模型自报的 `maxReference*` 校验，超限拒绝整单，不删附件。图片那档
 * （`image2image`）本来就是 `[1,99]`，视频这档原来写 9 是把界面数当成了能力数。
 */
const MODES: ModeSpec[] = [
  { mode: 'text2image', label: '文生图', on: 'image', images: [0, 0], videos: [0, 0], ui: 0 },
  { mode: 'image2image', label: '图生图', on: 'image', images: [1, 99], videos: [0, 0], ui: 1 },

  { mode: 'text2video', label: '文生视频', on: 'video', images: [0, 0], videos: [0, 0], ui: 0 },
  { mode: 'mixed2video', label: '全能参考', on: 'video', images: [0, 99], videos: [0, 99], ui: 1 },
  { mode: 'singleImage2video', label: '图生视频', on: 'video', images: [1, 1], videos: [0, 0], ui: 2 },
  { mode: 'frames2video', label: '首尾帧', on: 'video', images: [1, 2], videos: [0, 0], ui: 3 },
  { mode: 'image2video', label: '图片参考', on: 'video', images: [1, 9], videos: [0, 0], ui: 4 },
  // 1 图 + 1 片，两样都是必需的（片给运动/镜头/构图/时长/线条结构，
  // 图只给颜色/材质/明暗/氛围）。**这一档不是「拿上一单的 jobId 接着改」** ——
  // 那个语义 2026-08-21 整体换掉了，理由见 framesOf 下面那段
  { mode: 'videoEdit2video', label: '视频编辑', on: 'video', images: [1, 1], videos: [1, 1], ui: 5 },
  { mode: 'longVideo', label: '超长视频', on: 'video', images: [0, 1], videos: [0, 0], ui: 6, beta: true },
]

export const MODE_SPECS = MODES
export const modeSpec = (m: string): ModeSpec | undefined => MODES.find((s) => s.mode === m)
export const modeLabel = (m: string): string => modeSpec(m)?.label ?? m
/**
 * 生成器卡上的模式下拉列什么 —— 只列这个类型有的，**按 `ui` 排，不按上面的次序**。
 *
 * 下拉里是「文生视频 / 全能参考 / 图生视频 / 首尾帧 / 图片参考」。
 *
 * 2026-08-31 调完优先级之后，**这两个次序碰巧一样了** ——
 * 别因此把 `ui` 这一列删掉合并成一个。它俩是两件事：一个是「系统替你挑哪一档」，
 * 一个是「浮层里从上往下印哪几行」。合了之后，哪天改了下拉次序、
 * 或者按新数据调了优先级，另一头会跟着悄悄变，而且没人看得出来。
 * 后两档（视频编辑 ui 5 / 超长视频 ui 6）本来就只在部分模型上出现，也需要这一列。
 */
export const modesFor = (t: NodeType): ModeSpec[] =>
  MODES.filter((s) => s.on === t).sort((a, b) => a.ui - b.ui)

/** 入边喂进来的东西按种类点个数。text / storyboard 不算 —— 它们给的是提示词和「哪一镜」，不是画面 */
export interface InputCount {
  images: number
  videos: number
  audios?: number
  texts: number
}

/**
 * 只剩文本这一类按节点类型判；出画面/出声的那几类交给 `nodeKind` ——
 * **素材节点得看它手里那个文件是什么**。原来这张表写死 `upload: 'images'`，
 * 于是拖一段 mp4 进来会被数成「一张图」：恰好一段视频 → 模式被定成「图生视频」→
 * 那段 mp4 当首帧送进 `referenceImages[]`。用户连的是一段参考视频，
 * 我们送出去的是一张「图」，而模型收到的是它读不出来的东西。
 *
 * 音频单独计数：连入配乐后需要能容纳音频的参考模式，不能留在文生视频。
 * 纯音频是否支持由模型官方规则校验；Seedance 2.5 支持，不能由画面计数推断。
 */
const KIND: Partial<Record<NodeType, keyof InputCount>> = {
  text: 'texts',
  script: 'texts',
}

const kindOf = (n: GraphNode): keyof InputCount | undefined => {
  const k = nodeKind(n)
  if (k === 'image') return 'images'
  if (k === 'video') return 'videos'
  if (k === 'audio') return 'audios'
  return KIND[n.type]
}

/**
 * 整张图当参数传进来，**这个模块一行数据库都不碰**。
 *
 * 不是为了纯洁：`db/index.ts` 的迁移要用 `recomputeModes` 给老库补 `modeType`，
 * 而迁移跑在 `nodes` / `edges` 那两个导出建出来**之前** —— 这里但凡 import 一下 db，
 * 就是一个在启动时炸的循环依赖。规则只写一遍、两边都用同一份，比省几个参数值钱。
 */
export function countInputs(nodeId: string, all: { nodes: GraphNode[]; edges: GraphEdge[] }): InputCount {
  const byId = new Map(all.nodes.map((n) => [n.id, n]))
  const out: InputCount = { images: 0, videos: 0, audios: 0, texts: 0 }
  for (const e of all.edges) {
    if (e.targetId !== nodeId) continue
    const src = byId.get(e.sourceId)
    if (!src) continue
    // 组当上游数的是组里的卡，和 run.ts nodeInputs 喂的同一份
    for (const u of src.type === 'group' ? expandGroupSources([src], all.nodes) : [src]) {
      if (u.id === nodeId) continue
      const k = kindOf(u)
      if (k) out[k] = (out[k] ?? 0) + 1
    }
  }
  return out
}

const fits = (s: ModeSpec, c: InputCount) =>
  c.images >= s.images[0] && c.images <= s.images[1] && c.videos >= s.videos[0] && c.videos <= s.videos[1]
  && (!(c.audios && s.on === 'video') || modeAcceptsAudio(s.mode))

/** Structural reference role only; the model's official limits still decide support. */
export function modeAcceptsAudio(mode: string): boolean {
  return ['mixed2video', 'image2video', 'videoEdit2video'].includes(mode)
}

/**
 * 挑模式：当前那个还装得下就留着，装不下才换。
 *
 * `current` 传节点上存着的 `params.modeType`。**没存过的老节点也走这条路** ——
 * 传 undefined 进来就等于「随便，你挑」，结果和纯推导一样。
 *
 * `blocked` 是**另加的一条**，不是对「装得下就留着」那套规则的改写：
 * 它排掉的是「这一档在当前模型上根本下不了单」的档位。恰好 2 张图时
 * `frames2video` 排在 `image2video` 前面（特例先于通例），而 MiniMax H3 2K
 * 实测收不了首尾帧 —— 不排掉的话，系统会主动把节点定到一个必炸的模式上，
 * 用户什么都没做错却拿到一句 `unsupported_parameter`。判据见 `refusals.ts`，
 * **全是从历史记录里数出来的**，这个模块照旧一行数据库都不碰。
 *
 * 排到最后一个都不合格时**照旧返回第一个装得下的** —— 宁可让它炸在下单那一步
 * （那儿有一句说得清的错误），也不能因为「都不行」返回 null 让模式变成空的。
 *
 * **一个都装不下**时才轮到最后那个兜底，而它原来写的是 `here[here.length-1]`，
 * 也就是「数组最后一个」—— 纯粹的位置巧合，谁排末尾就是谁。视频那一列末尾是
 * `longVideo`，于是连满 10 张图会把卡顶成一次三百来点的超长档（原委记在 MODES 头上）。
 * 改成**收得最多的那个非 beta 档**，这才是「都装不下」时唯一说得通的落点：
 * 它收得最多，剩下的交给 `capRefs` 校验，超限拒绝整单 —— 正是上一段
 * 「在提交前告知明确原因」所需的行为。
 * beta 那一档必须排除：带角标的是**用户明确要**才该落上去的东西，
 * 兜底是「系统替你挑」，这两件事不能是同一个出口。
 */
export function pickMode(
  type: NodeType,
  count: InputCount,
  current?: unknown,
  blocked?: (m: Mode) => boolean,
): Mode | null {
  const here = MODES.filter((s) => s.on === type)
  if (!here.length) return null
  const no = (s: ModeSpec) => Boolean(blocked?.(s.mode))
  const cur = here.find((s) => s.mode === current)
  if (cur && fits(cur, count) && !no(cur)) return cur.mode
  const ok = here.filter((s) => fits(s, count))
  // 一个都装不下时的落点：收得最多的那个非 beta 档（理由见上面第四段）
  const open = here.filter((s) => !s.beta)
  const cap = (s: ModeSpec) => s.images[1] + s.videos[1]
  const widest = open.reduce((a, b) => (cap(b) > cap(a) ? b : a), open[0] ?? here[here.length - 1])
  return (ok.find((s) => !no(s)) ?? ok[0] ?? widest).mode
}

/**
 * 一批节点重算模式，返回真的变了的那些。
 *
 * 连线一改就要重算，所以这里只做纯计算、不写库 —— 写库的事交给 `applyOps`，
 * 那样它和用户那一批 op 在同一个事务里，撤销时模式也跟着一起回去。
 */
export function recomputeModes(
  ids: Iterable<string>,
  all: { nodes: GraphNode[]; edges: GraphEdge[] },
  /** 「这个节点的这一档下不了单」。不传就是纯按入边算，迁移那条路就是这么用的 */
  blocked?: (n: GraphNode, m: Mode, c: InputCount) => boolean,
): { id: string; from: unknown; to: Mode }[] {
  const byId = new Map(all.nodes.map((n) => [n.id, n]))
  const out: { id: string; from: unknown; to: Mode }[] = []
  for (const id of new Set(ids)) {
    const n = byId.get(id)
    if (!n) continue
    const count = countInputs(id, all)
    const next = pickMode(n.type, count, n.params.modeType, blocked && ((m) => blocked(n, m, count)))
    if (next && next !== n.params.modeType) out.push({ id, from: n.params.modeType, to: next })
  }
  return out
}

/**
 * 入边解析成有序的画面素材 —— 首帧、尾帧、参考图到底是哪几张。
 *
 * 端口没有类型（见文件头），所以这三样全靠**顺序**认：
 * 第一张是首帧，`frames2video` 时第二张是尾帧，其余都是参考图。
 * 顺序取边的创建时间（`nodeInputs` 已经排好）——
 * **入边本身无序，顺序要单独存**。
 *
 * 「图片参考 / 全能参考」这两档**一张都不当首帧**，这是 2026-08-07 实测改回来的。
 * 原来那行写的是「第一张仍然当首帧（有锚点总比没有强）」：用户拿一张 15 格表情表
 * 加一张场景图跑 15 秒，回来的片子是**那张表情表在动** —— 表情表成了字面意义的第 0 帧，
 * 模型只能从它往后推，人物不全身、场景也不是参考的那个。而场景图那一张
 * 压根没被送出去（另一半原因见 `run.ts` 的 `refImages`）。
 * 「有锚点总比没有强」在参考模式下是反的：**锚错了比没锚更贵** ——
 * 一条 15 秒 35 点，换回来的是一段谁都不要的画面。
 */
export function framesOf<T>(mode: string | null | undefined, images: T[]): { first: T | null; last: T | null; refs: T[] } {
  if (!images.length) return { first: null, last: null, refs: [] }
  if (mode === 'frames2video') return { first: images[0], last: images[1] ?? null, refs: images.slice(2) }
  if (mode === 'singleImage2video') return { first: images[0], last: null, refs: [] }
  // 超长视频：那一张（如果有）是**第一段**的首帧，后面每一段的首帧都是上一段的末帧，
  // 由网关的 extend 自己接。这一张只在用户主动连了图时才起作用 ——
  // 一条五分钟的片子连开头都指定不了，是个说不过去的残缺。
  if (mode === 'longVideo') return { first: images[0] ?? null, last: null, refs: [] }
  // `videoEdit2video` **故意没有分支**：它那张图的角色是「颜色/材质/明暗/氛围参考」，
  // 不是首帧 —— 正好就是下面那句兜底（全当 refs、没有首帧）。
  // 2026-08-21 之前这儿有一条 `videoEdit` 返回全空的分支，那时它 0 图 1 片、
  // 片走 `sourceJobId` 根本不在这条路上；换成现在这套之后图是要真送出去的，
  // 留着那条分支等于把用户连的参考图默默吞掉。
  // image2video（图片参考）/ mixed2video（全能参考）：全都是参考图，没有首帧
  return { first: null, last: null, refs: images }
}
