/** Legacy rule readers for historical records; new quotes use provider prices unchanged. */
/** '' 按上游 / 'x' 上游×倍率 / 'flat' 一口价 */
export type PriceMode = '' | 'x' | 'flat'

export interface ToolPriceRule {
  mode: PriceMode
  value: number
}

/**
 * 倍率上限 10、一口价上限 9999，都是**防打错字**的闸，不是产品判断 ——
 * 照 `billingMarkup`（`src/db/index.ts:3437`）那条「乘数不是百分比、卡上下限」的先例。
 *
 * 跟它不同的一处：这儿**允许小于 1**。那边下限是 1（Agent 底座不亏本卖），
 * 这儿「打光限免一个月」「九宫格半价」是所有者真会做的事，0 = 白送。
 */
export const MAX_MULTIPLIER = 10
export const MAX_FLAT = 9999

/** 点数是 REAL，乘完会有浮点渣（12 * 1.1 = 13.200000000000001），一律收到 3 位 */
const round3 = (n: number): number => Math.round(n * 1000) / 1000

export const isPriceMode = (v: unknown): v is PriceMode =>
  v === '' || v === 'x' || v === 'flat'

/** 后台传上来的值先过这儿。越界夹回去而不是报错 —— 夹的是打错的字，不是恶意 */
export function clampPriceValue(mode: PriceMode, raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return 0
  return round3(Math.min(n, mode === 'flat' ? MAX_FLAT : MAX_MULTIPLIER))
}

/** 库里那一行 → 规则。`null` = 没配过 = 按上游 */
export function ruleOf(pref: { priceMode?: unknown; priceValue?: unknown } | null | undefined): ToolPriceRule | null {
  if (!pref) return null
  const mode = isPriceMode(pref.priceMode) ? pref.priceMode : ''
  if (mode === '') return null
  return { mode, value: clampPriceValue(mode, pref.priceValue) }
}

/** Display the provider quote only; a missing quote stays unknown. */
export function toolPrice(rule: ToolPriceRule | null | undefined, upstream: number | null | undefined): number | null {
  // Legacy rules stay in historical records but cannot mark up new quotes.
  return typeof upstream === 'number' && Number.isFinite(upstream) && upstream >= 0 ? upstream : null
}

/** 下单那一刻抄走的那份。存进 artifact 的 params，结算时原样读回来 */
export function snapshotRule(rule: ToolPriceRule | null): ToolPriceRule | null {
  return rule ? { mode: rule.mode, value: rule.value } : null
}

/** params 里抄下来的那份 → 规则。存量 artifact 没有这一栏，读作「按上游」 */
export function ruleFromSnapshot(raw: unknown): ToolPriceRule | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as { mode?: unknown; value?: unknown }
  if (!isPriceMode(o.mode) || o.mode === '') return null
  return { mode: o.mode, value: clampPriceValue(o.mode, o.value) }
}

/**
 * 上游图片操作 → 条上哪颗按出来的。
 *
 * **只有三颗按得出图片操作**：图层分离、元素编辑，以及「高清」那个浮层
 * （它是 image-editor 的主工具入口，超分、扩图、局部重绘都在里面）。
 * 所以这张表只列前两个特例，**剩下的一律算 `hd`** ——
 * 上游哪天加一种新操作，它也只可能从那个浮层里按出来。
 *
 * **为什么不让浏览器直接报工具 id**：报什么价由它说了算的话，
 * 改一行请求体就能挑三颗里最便宜的那个价。操作 id 是服务端本来就要认的东西
 * （认不出来直接 400），拿它反推工具身份不给浏览器留任何余地。
 */
export const OPERATION_TOOL: Record<string, string> = {
  'layer-separation': 'layers',
  edit: 'element',
}

export function toolOfOperation(operation: unknown): string {
  if (typeof operation !== 'string' || !operation) return 'hd'
  return OPERATION_TOOL[operation] ?? 'hd'
}

/**
 * 玩法 → 是条上哪一颗按出来的。
 *
 * **只能有这一份。** 用它的有两处，而且必须给出同一个答案：
 *   · `src/domain/run.ts` 的 dispatch —— 下单时往 artifact 上盖这颗的名字；
 *   · 报价那条路 —— 节点底行那颗 ⚡ 要按同一颗的价报。
 * 两处各写一份的话，报价和实扣就会在某一天悄悄分家。
 *
 * 出处是动词条上那几颗各自打开的编辑器传的 playbook id
 * （`src/web/canvas.ts` 的 `toolbar-light` / `toolbar-angle` / `director-panorama` 几处）。
 */
export const PLAYBOOK_TOOL: Record<string, string> = {
  'cinematic-lighting': 'light',
  'multiple-angles': 'angle',
  'panorama-720': 'pano',
  'portrait-texture': 'tone',
}

/**
 * 剩下的玩法全算「九宫格」那一颗 —— 条上那句说明写的就是
 * 「分镜、推演、设定图、三视图…剩下的玩法都在这儿」，它本来就是玩法菜单的总入口。
 */
export function toolOfPlaybook(playbook: unknown): string | null {
  if (typeof playbook !== 'string' || !playbook) return null
  return PLAYBOOK_TOOL[playbook] ?? 'grid'
}

/**
 * 这张卡这一下算哪颗工具。**dispatch 和报价两条路共用这一个判断** ——
 * 各写一份的话，报价和实扣会在某一天悄悄分家，而那种错要等用户投诉才看得见。
 *
 * 认得出来的四种：
 *   · 图片卡带玩法 → 那颗玩法对应的工具（打光 / 多角度 / 全景 / 人像，其余算九宫格）；
 *   · 视频卡带 `segSrc` → 片段重拍（那一栏本身就是「这张卡是重拍卡」的记号，
 *     出处 `domain/nodeTypes.ts:339`）；
 *   · 拉片卡 → 逐帧拉片；
 *   · 脚本卡 → 重新生成。
 *
 * 剩下的（普通图片卡、普通视频卡、文本卡、成片拼接）还 `null` = 按上游收，
 * 也就是今天的行为 —— 它们根本不在动词条上，本来就配不着价。
 */
export function toolOfNode(node: {
  type?: unknown
  data?: { playbook?: unknown } | null
  params?: { segSrc?: unknown } | null
}): string | null {
  if (node.type === 'image') return toolOfPlaybook(node.data?.playbook)
  if (node.type === 'video') return node.params?.segSrc ? 'retake' : null
  if (node.type === 'breakdown') return 'breakdown'
  if (node.type === 'script') return 'regen'
  return null
}
