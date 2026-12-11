/**
 * 3D 卡（`model3d`）的「送什么」：用途预设 → 卡上参数 → Tripo 请求体 + 报价 + 被改掉的参数（notes）。
 *
 * 这一层**不碰网络、不碰数据库**，三个入口共用一处：画布卡、画布 Agent、用户自带的 AI（HTTP / MCP）、
 * CLI 跑的都是 `run.ts` 的 runModel3d → 这里 → `gateway/tripo.ts`。报价（quoteNode）也走这里，
 * 所以卡上 ⚡ 报的数和真送出去的参数是同一份算出来的。
 *
 * 用途是 2026-10-26 和用户一起定的产品形状：**选用途，不选二十几个参数**。
 * 用途只给**空着的格子**补默认；卡上明写了的一律以卡上为准（画布上点选用途时前端会把这几格直接写进卡里，
 * 所以人看得见、改得动；Agent / 用户的 AI 只传 purpose 也能跑，空格由这里补）。
 *
 * 不合法的组合不报错，改掉并写进 notes（MCP 说明里的口径「超出模型范围的参数会被自动调整、写进 notes」）：
 * 例如拆件和贴图互斥（文档：同时开回 1004）、P 系列没有精细几何、面数出了模型的区间就夹回去。
 */
import {
  ANIMATIONS, CONVERT_FORMATS, MAX_ANIMATIONS, model3dCredits, RIG_SPECS, RIG_TYPES, SMART_LOW_POLY_FACES, TEXTURE_TIERS,
  TRIPO_DEFAULT_MODEL, TRIPO_MODELS, TRIPO_POINTS_PER_CREDIT, TRIPO_RIG_MODEL, TRIPO_TEXTURE_MODEL,
  type Model3dModel, type TextureTier,
} from '../gateway/tripo-catalog.ts'
import { inflateSync } from 'node:zlib'
import type { TripoCreate } from '../gateway/tripo.ts'

/** 后处理那几样。空串 = 生成（文生 / 图生 / 多视图按入边判） */
export const MODEL3D_OPS = ['', 'texture', 'rig', 'animate', 'decimate', 'segment', 'complete', 'uv', 'convert'] as const
export type Model3dOp = (typeof MODEL3D_OPS)[number]

export const OP_LABEL: Record<Model3dOp, string> = {
  '': '生成', texture: '贴图', rig: '绑骨', animate: '动作', decimate: '减面', segment: '拆件', complete: '补全', uv: '展 UV', convert: '转格式',
}

/** 一条流水线里的一步：建一张后处理卡、从 parent 那张连过来（-1 = 生成卡本身） */
export interface Model3dChainStep {
  op: Exclude<Model3dOp, ''>
  params: Record<string, unknown>
  /** 卡名后缀，例如「绑骨」「待命」「FBX」 */
  label: string
  parent: number
}

export interface Model3dPurpose {
  id: string
  label: string
  /** 一句话说清它配了什么，下拉里就印这一句 */
  hint: string
  set: Partial<{ model: string; texture: TextureTier; geometry: 'standard' | 'detailed'; faceLimit: number; autoSize: boolean; quad: boolean }>
  /** 场景自带的后处理（交付格式另算，见 deliverOf） */
  steps?: Model3dChainStep[]
  /** 不指定交付时按场景交什么：转格式那一步的参数；null = GLB 原样交 */
  deliver?: Record<string, unknown> | null
  /** 这一档的要点（照 Tripo 的场景说明），计划那一行印 */
  notes?: string[]
}

/**
 * 场景决策表（「用途」）。**数据照 Tripo 官方 CLI 的场景表**（tripo-cli 0.7.3 `dist/knowledge/scenarios.js`，MIT，
 * 许可声明在 assets/skills/tripo-cli/）：每一档定模型、面数、贴图，外加一条流水线和交付格式 ——
 * 这是厂商自己写的「什么活用什么配置」，比我们 10-26 那版自己定的五档准（那版的「3D 打印」多开了精细几何，白花 20 积分；
 * 「游戏角色」开着真实尺寸，一张人偶被估成 25 厘米）。导演台那一档是我们自己的（Tripo 没有），留着原来的配置。
 *
 * 只补**空着的格子**：卡上明写了的以卡上为准。
 *
 * 10-26 那版的老 id（game-character / game-prop / showcase）**一律按「默认」算**，不再映射到新场景。
 * 原来映射过（game-character → 角色动画），结果是：老卡生成条上那颗钮印「默认」（前端不认映射），
 * 计划那一行却是「生成 → 绑骨 25 → 待命 10 → 走路 10」—— 用户看着「默认」、按下去多花 45 点做了他没选的绑骨和动作（10-27 用户截图问的就是这个）。
 * 老卡选场景那一刻前端已经把模型 / 贴图 / 面数写进卡里了，按默认算丢不了配置，丢的只是后面那串他没看见的步骤。
 */
export const MODEL3D_PURPOSES: Model3dPurpose[] = [
  { id: '', label: '默认', hint: 'H3.1 · 标准贴图 · 面数自适应 · 交 GLB', set: {} },
  {
    id: 'game-mobile', label: '手游 / 低模', hint: 'P1 低模 · 1.5 万面 · 拓扑干净 · 交 FBX（2K 贴图）',
    set: { model: 'P1-20260311', texture: 'standard', faceLimit: 15_000 },
    deliver: { format: 'FBX', textureSize: 2048 },
    notes: ['P1 原生低模，拓扑干净', '2K 贴图适配移动端', '要骨骼就选「角色动画」，或出完在卡上点「动作」'],
  },
  /*
   * 端游、角色动画两档**多了一个面数上限**，偏离 Tripo CLI 的场景表（它这两档不设面数、交给自适应）：
   * 10-27 真跑「角色动画」，H3.1 自适应出了 147 万面、每个文件 57–61 MB，进不了游戏、也超了导演台 20 MB。
   * 上限取 Tripo 文档自己给的游戏资产区间（「游戏资产推荐 50,000–100,000」）：角色要绑骨、要动，取下沿 5 万；端游静态资产取上沿 10 万
   */
  {
    id: 'game-pc', label: '端游 / 主机', hint: 'H3.1 · 高清 PBR 贴图 · 10 万面 · 交 FBX',
    set: { model: 'v3.1-20260211', texture: 'detailed', faceLimit: 100_000 },
    deliver: { format: 'FBX' },
    notes: ['H3.1 高精度 + 高清贴图', '要 LOD 就在出好的卡上点「优化 → 减面」，一级一张卡'],
  },
  {
    id: 'anim', label: '角色动画', hint: 'H3.1 · 5 万面 · 先检查能不能绑骨 → 绑骨 → 动作一次套好（默认待命、走路）',
    set: { model: 'v3.1-20260211', texture: 'standard', faceLimit: 50_000 },
    steps: [{ op: 'rig', params: {}, label: '绑骨', parent: -1 }],
    deliver: null,
    notes: ['人物要全身、T 或 A 字站姿、手脚不贴身，绑骨才稳', '先免费检查能不能绑，绑不了就停，后面的不花钱',
      '动作全在一张卡、一个文件里（最多 5 个），走跑默认原地播放', '人形按 1.8 米高交付（「高度」那一格可改）'],
  },
  {
    id: 'film', label: '影视 / 离线渲染', hint: 'H3.1 · 四边面 · 精细几何 + 高清贴图 · 交 FBX',
    set: { model: 'v3.1-20260211', texture: 'detailed', geometry: 'detailed', quad: true },
    deliver: null,
    notes: ['四边面方便细分，Tripo 只出 FBX', '精细几何多收 20 点'],
  },
  {
    id: 'print', label: '3D 打印', hint: 'H3.1 · 不要贴图 · 交 STL（底面压平）',
    set: { model: 'v3.1-20260211', texture: 'none' },
    deliver: { format: 'STL', flattenBottom: true },
    notes: ['白模，不花贴图的钱', '底面压平，FDM 更好粘床', '彩色打印把交付改成 3MF'],
  },
  {
    id: 'ar-web', label: 'AR / 网页 / 电商', hint: 'H3.1 · 减到 2 万面 · 交 GLB + USDZ',
    set: { model: 'v3.1-20260211', texture: 'standard' },
    steps: [{ op: 'decimate', params: { faceLimit: 20_000 }, label: '2万面', parent: -1 }],
    deliver: { format: 'USDZ' },
    notes: ['生成后减到 2 万面以内（贴图烘焙到低模）', '苹果 AR 快速查看要 USDZ，网页用减面那张的 GLB'],
  },
  {
    id: 'toy', label: '风格化摆件', hint: 'P1 低模 · 2 万面 · 交 GLB',
    set: { model: 'P1-20260311', texture: 'standard', faceLimit: 20_000 },
    deliver: null,
    notes: ['P1 出干净的低模', '要打印实物把交付改成 STL'],
  },
  {
    id: 'director', label: '导演台', hint: 'H3.1 · 标准贴图 · 10 万面 · 真实尺寸 · 交 GLB',
    set: { model: 'v3.1-20260211', texture: 'standard', faceLimit: 100_000, autoSize: true },
    deliver: null,
    notes: ['GLB 直接拖进导演台（20 MB 以内）', '真实尺寸是 Tripo 估的，出完看一眼高度对不对'],
  },
]

/** 动作场景默认套哪几个（Tripo 场景表：待命 + 走路） */
export const DEFAULT_ANIMATIONS = ['preset:idle', 'preset:walk']

/**
 * 一张生成卡一次最多出几个面数（照 Tripo Studio：智能网格 P2.0 的「生成数量」最多 4 个、每个模型单独设面数，
 * 每个结果一个独立模型）。
 * 开放接口只收一个 face_limit，所以我们是**每个面数一单**、各自计费，跑的时候在生成卡下面长出同级的生成卡（run.ts runModel3dVariants）。
 * Tripo Studio 只在 P2 那一档开这个；我们不按模型限：每个面数照常按模型区间夹（planGenerate），P1 / H3.1 一样能用
 */
export const MAX_FACE_VARIANTS = 4
/**
 * 展 UV 一次出几套方案（照 Tripo Studio 智能 UV：同一个模型最多 4 套候选「智能 UV 1…4」、挑一套保存）。
 * 每套是一单 /mesh/uv（20 积分）—— 网页上重试免费，开放接口每单照收。11-02 同一个模型实跑两单，两套布局确实不一样
 * （.cache/tripo-uv-2026-11-02），所以多出几套不是白花钱
 */
export const MAX_UV_SCHEMES = 4
/** Smart UV 收的上限：等效三角面 8 万（一个四边面算两个）。超了 Tripo 照收单、跑到一半失败退款（文档 Smart UV 那页） */
export const UV_MAX_TRIANGLES = 80_000

/** 卡上的「多个面数」：逗号 / 空格分隔的字串或数组，只留正整数，最多 4 个，顺序照写的（重复的照留 = 同一面数多出几个） */
export function faceLimitsOf(raw: unknown): number[] {
  const parts = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,，\s]+/) : typeof raw === 'number' ? [raw] : []
  return parts.map((x) => num(x)).filter((x): x is number => x != null && x > 0).map((x) => Math.round(x)).slice(0, MAX_FACE_VARIANTS)
}
/** 面数念成卡名后缀：2万面 / 1.5万面 / 7千面 / 500面 */
export function facesName(n: number): string {
  if (n >= 10_000) return `${Math.round(n / 1000) / 10}万面`
  if (n >= 1000 && n % 1000 === 0) return `${n / 1000}千面`
  return `${n}面`
}
/**
 * 这张卡按 ↑ 是不是「一次出几个面数」：生成卡、写了 2 个以上面数。是的话回每个面数那张卡的参数
 * （单个 faceLimit、faceLimits 清掉）—— 第一个就是这张生成卡自己，其余是跑的时候长出来的同级卡。不是就回 []
 */
export function model3dVariantParams(params: Record<string, unknown>): Record<string, unknown>[] {
  if (str(params.op)) return []
  const list = faceLimitsOf(params.faceLimits)
  return list.length >= 2 ? list.map((f) => ({ ...params, faceLimit: f, faceLimits: null })) : []
}
/** 展 UV 卡这次出几套方案（1–4，空着 1）。别的卡恒为 1 */
export function uvSchemesOf(params: Record<string, unknown>): number {
  if (str(params.op) !== 'uv') return 1
  const k = num(params.uvCount)
  return k == null ? 1 : Math.max(1, Math.min(MAX_UV_SCHEMES, Math.round(k)))
}
/**
 * 绑过骨的人形默认多高（米）。不开真实尺寸时 Tripo 把模型归一成 1 米高（10-27 实测 height = 1.00），
 * 1 米的人放进引擎、导演台都是错的；常见游戏人形 1.8 米上下（Unreal 的标准人形也在这个高度），矮人、小孩、Q 版在「高度」里改。
 * 规则在 targetHeight：只对 biped、只在模型还是那个归一的 1 米时补 —— 四足按 1.8 米就是一头牛，开了真实尺寸的是 Tripo 估过的
 */
export const CHARACTER_HEIGHT = 1.8

export const TEXTURE_LABEL: Record<TextureTier, string> = { none: '不要贴图', standard: '标准', detailed: '高清', extreme: '8K' }

/** 多视图的四个方向。入边顺序按这张表的默认次序对上（正、背最常见，排前面）；卡上可以逐张改 */
export const VIEW_KEYS = ['front', 'back', 'left', 'right'] as const
export type ViewKey = (typeof VIEW_KEYS)[number]
export const VIEW_LABEL: Record<ViewKey, string> = { front: '正', back: '背', left: '左', right: '右' }

/**
 * 交付去向：Godot / Blender / 网页直接要 GLB（不用转、不花钱），其余走一次 `/models/convert`。
 * 游戏引擎那几档还决定绑骨的骨骼命名（Tripo：Unity Humanoid → spec=unity，Unreal → spec=unreal）
 * 和走跑动作要不要原地播放（in-game locomotion → animate_in_place）。
 */
export const MODEL3D_EXPORTS: { id: string; label: string; format: string | null; pivotBottom?: boolean; rigSpec?: string; game?: true; vertexColors?: true }[] = [
  { id: 'glb', label: 'GLB', format: null },
  { id: 'unity', label: 'Unity', format: 'FBX', pivotBottom: true, rigSpec: 'unity', game: true },
  { id: 'unreal', label: 'Unreal', format: 'FBX', pivotBottom: true, rigSpec: 'unreal', game: true },
  { id: 'godot', label: 'Godot', format: null, game: true },
  { id: 'blender', label: 'Blender', format: null },
  { id: 'web', label: '网页', format: null },
  { id: 'usdz', label: 'USDZ（苹果 AR）', format: 'USDZ' },
  { id: 'obj', label: 'OBJ', format: 'OBJ' },
  { id: 'stl', label: 'STL（打印）', format: 'STL' },
  { id: '3mf', label: '3MF（彩色打印）', format: '3MF', vertexColors: true },
]

export interface Model3dSource {
  name: string
  /** 绝对路径 */
  path: string | null
  /** 它是哪张 Tripo 任务出来的。同一个账号下直接拿任务号当 input，省一次上传 */
  taskId: string | null
  /** 出这张卡的操作：只有 rig 的产物能套动作，只有 segment 的产物能补全 */
  op: string | null
  rigType: string | null
  /** 源模型的包围盒（米或模型单位），就是画布上那个文件的（缩过高度的话是缩过之后的） */
  size?: [number, number, number] | null
  /** Tripo 那边那份的包围盒（我们按「高度」缩过本机文件，Tripo 手里的还是原样）。拿任务号当输入转格式时按它算缩放 */
  rawSize?: [number, number, number] | null
  /** 源模型几个面（读 GLB / 二进制 FBX 读出来的；读不出就是 null）。展 UV 下单前拿它对 Tripo 的 8 万上限 */
  faces?: number | null
  /** 其中几个是四边面（FBX 才有）：Tripo 的 8 万按等效三角面算，一个四边面算两个 */
  quads?: number | null
}

export interface Model3dInputs {
  /** 上游文本卡的字，按连线顺序 */
  texts: string[]
  /** 上游出画面的卡的图（绝对路径），按连线顺序；**不含**上游 3D 卡（那张走 source） */
  images: string[]
  /** 上游第一张 3D 卡：后处理的源 */
  source: Model3dSource | null
  /**
   * 贴图卡用：顺着源往上找到的那张生成卡的参考图（按它的方向）和描述（run.ts model3dLineage）。
   * 11-02 有一单：生成 → 展 UV → 贴图，贴图卡没连图没写字，Tripo 回 1001「Internal processing error」。实测（.cache/tripo-texture-2026-11-02）：
   * 拿生成任务号不带参考能贴；拿展 UV 任务号补上那三张多视图参考就能贴；展 UV 那份文件不带参考照样 1001 ——
   * 不带参考时 Tripo 去找「生成时的原图」对齐（texture_alignment 默认 original_image），源不是生成那一单就找不着。
   * 文档原话也是「拿任务号贴图强烈建议把参考图再送一遍」。所以贴图卡自己没给参考时一律沿用生成卡的
   */
  lineage?: { name: string; images: string[]; views: ViewKey[]; prompt: string } | null
}

export interface Model3dPlan {
  op: Model3dOp
  /**
   * 落地的 GLB 缩到多高（米），null = 原样；绑骨 / 动作的人形默认要等骨架定了才知道，见 targetHeight。
   * 转格式卡上是 Tripo 按 scale_factor 缩到的高度（落地后不再缩）
   */
  height: number | null
  /** 生成那一档按入边判出来的：文生 / 图生 / 多视图 */
  mode: 'text' | 'image' | 'multiview' | null
  label: string
  model: string
  create: TripoCreate
  credits: number
  points: number
  /** 被改掉的参数，原样交给三个入口（runNode 的 notes） */
  notes: string[]
  /** 送出去的提示词（产物行上要存「实际送了什么」） */
  prompt: string
  /** 这张卡按一次 ↑ 下几单同样的请求：展 UV 几套方案就是几单（uvSchemesOf），别的卡 1。credits / points 是**一单**的价 */
  tasks: number
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null)
const bool = (v: unknown) => v === true || v === 'true'

export const modelOf = (id: string): Model3dModel | undefined => TRIPO_MODELS.find((m) => m.id === id)
export const purposeOf = (id: unknown): Model3dPurpose => MODEL3D_PURPOSES.find((p) => p.id === str(id)) ?? MODEL3D_PURPOSES[0]!
const exportOf = (id: unknown) => MODEL3D_EXPORTS.find((e) => e.id === str(id))

const animIdOf = (x: string) => (x.startsWith('preset:') ? x : 'preset:' + x)
/**
 * 卡上的动作清单（逗号分隔的 preset id，`idle` 这样不带前缀的也认），空着按场景默认（待命 + 走路）；
 * `none` = 只绑骨、不套动作。只留动作表里有的，最多 5 个（Tripo 一次重定向的上限）
 */
export function animationsOf(raw: unknown): string[] {
  if (str(raw) === 'none') return []
  const want = str(raw).split(/[,，\s]+/).filter(Boolean).map(animIdOf).filter((id) => ANIMATIONS.some((a) => a.id === id))
  return [...new Set(want.length ? want : DEFAULT_ANIMATIONS)].slice(0, MAX_ANIMATIONS)
}
/** 写了但不认识的动作名（计划里要说一句，不能悄悄换成默认） */
function unknownAnimations(raw: unknown): string[] {
  if (str(raw) === 'none') return []
  return str(raw).split(/[,，\s]+/).filter(Boolean).filter((x) => !ANIMATIONS.some((a) => a.id === animIdOf(x)))
}
const animLabel = (id: string) => ANIMATIONS.find((a) => a.id === id)?.label ?? id
/**
 * 走跑这些移动类动作原地播放（默认开）。游戏里位移归角色控制器、导演台里归走位；
 * 10-27 有一张走路卡没开，Hips 2.4 秒往前走了 1.6 个身高再跳回原点，卡上预览看着就是「从别处开始播」。
 * 卡上 `inPlace: false` 才是根运动
 */
export const inPlaceOf = (params: Record<string, unknown>) =>
  params.inPlace === undefined || params.inPlace === null || params.inPlace === '' ? true : bool(params.inPlace)

/**
 * 这一单落地的 GLB / 转出去的文件要多高（米）。卡上填了按填的；
 * 没填、绑过骨的人形（rigType = biped）、模型还是 Tripo 归一出来的 1 米 → 按 1.8 米（CHARACTER_HEIGHT 那段说了为什么）。
 * 转格式、动作、绑骨三样才补这个默认：它们的源一定绑过骨或正在绑。null = 原样
 */
export function targetHeight(params: Record<string, unknown>, op: string, rigType: string | null, rawHeight: number | null): { height: number | null; human: boolean } {
  const h = num(params.height)
  if (h != null && h > 0) return { height: h, human: false }
  if ((op === 'rig' || op === 'animate' || op === 'convert') && rigType === 'biped' && rawHeight != null && Math.abs(rawHeight - 1) < 0.02) {
    return { height: CHARACTER_HEIGHT, human: true }
  }
  return { height: null, human: false }
}

/**
 * 生成卡按下 ↑ 之后接着要做的几步（场景自带的 + 交付）。纯函数，**只看参数**：
 * 画布报价、计划那一行、真跑时建卡，三处读的都是它。`chainOff` 打开 = 只生成。
 *
 *   角色动画：绑骨（骨骼命名跟交付引擎走）→ 一张动作卡（一次重定向套好全部动作，一个文件里几段）→ 要 FBX 的引擎再转一次
 *
 * 10-27 之前是「每个动作一张卡、每张后面各转一次 FBX」：一个角色两个动作就是 6 张卡，四张长得一模一样（同一张预览、同一个面数），
 * 用户问「为什么要这么多卡、不能在一张里看所有动作」。实测 Tripo 一次重定向收 `animations` 数组、回一个 GLB 带几段，
 * 转 FBX 也一个文件全带着，价钱一样（每个动作 10 积分）—— 拆卡什么都没换来
 *   AR / 网页：减面 → USDZ
 *   其余：要转格式就在生成卡后面转一次
 */
export function model3dChainSteps(params: Record<string, unknown>): Model3dChainStep[] {
  if (str(params.op) || bool(params.chainOff)) return []
  const p = purposeOf(params.purpose)
  const exp = exportOf(params.exportTo)
  const steps: Model3dChainStep[] = (p.steps ?? []).map((s) => ({ ...s, params: { ...s.params } }))
  /** 交付那一步：选了去向按去向，没选按场景；GLB 一族不转 */
  const deliver: Record<string, unknown> | null = exp
    ? (exp.format ? { exportTo: exp.id, ...(p.id === 'print' && exp.format === 'STL' ? { flattenBottom: true } : {}) } : null)
    : p.deliver ? { ...p.deliver } : null
  /*
   * 高度：卡上填了就每一步都带上（落地的 GLB 缩到这个高度、转格式按它算 scale_factor），整条流水线一个身高。
   * 没填的人形默认 1.8 米不在这儿定 —— 绑出来是不是人形要等免费检查回来才知道，跑的时候由 targetHeight 补
   */
  const height = num(params.height)
  const withHeight = (x: Record<string, unknown>) => (height != null && height > 0 ? { ...x, height } : x)
  const deliverLabel = (d: Record<string, unknown>) => String(d.format ?? exportOf(d.exportTo)?.format ?? '').toUpperCase() || '转格式'
  if (p.id === 'anim') {
    const rig = steps.findIndex((s) => s.op === 'rig')
    steps[rig]!.params = withHeight({ ...steps[rig]!.params, ...(exp?.rigSpec ? { rigSpec: exp.rigSpec } : {}) })
    const list = animationsOf(params.animations)
    let leaf = rig
    if (list.length) {
      steps.push({ op: 'animate', params: withHeight({ animations: list.join(','), inPlace: inPlaceOf(params) }), label: '动作', parent: rig })
      leaf = steps.length - 1
    }
    if (deliver) steps.push({ op: 'convert', params: withHeight(deliver), label: deliverLabel(deliver), parent: leaf })
    return steps
  }
  if (deliver && height != null && height > 0) deliver.height = height
  if (deliver) steps.push({ op: 'convert', params: deliver, label: deliverLabel(deliver), parent: steps.length - 1 })
  // 四边面 Tripo 只出 FBX：顺手从生成卡转一份三角面 GLB（sidecar，生成卡照样算交付物）—— quadOut 那段说了为什么
  if (quadOut(params)) steps.push({ op: 'convert', params: withHeight({ format: 'GLTF', sidecar: true }), label: 'GLB', parent: -1 })
  return steps
}

/**
 * 这张生成卡出的是不是四边面（按场景补过、按模型能力关过之后）。是的话 Tripo 只给 FBX（文档：quad 强制 FBX；glTF 本来就存不了四边面），
 * 而验收图、面数读数、导演台、网页都只认 GLB —— 10-27 一位用户的 P2 四边面单子卡上读数全空、没有验收图，他也要一份 GLB。
 * 所以流水线多接一步转 GLTF：10-28 实测拿那单 P2 四边面的任务号转，5 积分、7 秒，Tripo 回的就是 .glb（三角面，贴图带着）
 */
export function quadOut(params: Record<string, unknown>): boolean {
  if (str(params.op)) return false
  const t = effective(params)
  const m = modelOf(t.model) ?? modelOf(TRIPO_DEFAULT_MODEL)!
  return t.quad && m.quad && !(t.parts && m.parts)
}

/** 计划那一行上这一步怎么印：动作印套哪几个（「待命+走路」），别的印卡名后缀 */
export function model3dStepLabel(step: Model3dChainStep): string {
  if (step.op !== 'animate') return step.label
  const list = animationsOf(step.params.animations || step.params.animation)
  return list.length ? list.map(animLabel).join('+') : step.label
}

/** 这条流水线每一步几点（计划那一行、报价、闸都用它）。动作 / 转格式的价不看源模型，事前就算得出 */
export function model3dChainCredits(step: Model3dChainStep): number {
  const p = step.params
  if (step.op === 'convert') {
    const exp = exportOf(p.exportTo)
    const advanced = Boolean(p.textureSize || p.flattenBottom || p.pivotBottom || exp?.pivotBottom || exp?.vertexColors || p.height || p.faceLimit || p.quad)
    return model3dCredits({ op: 'convert', convertAdvanced: advanced })
  }
  if (step.op === 'animate') return model3dCredits({ op: 'animate', animations: animationsOf(p.animations || p.animation).length })
  if (step.op === 'decimate') return model3dCredits({ op: 'decimate', quad: bool(p.quad), decimateModel: (num(p.faceLimit) ?? 0) > SMART_LOW_POLY_FACES.tri[1] ? 'v1.0' : 'v3.0' })
  return model3dCredits({ op: step.op, texture: (str(p.texture) || 'standard') as TextureTier, completionMode: str(p.completionMode) })
}

/** 入边的第 i 张图对哪个方向。卡上 `views` 是逗号分隔、按入边顺序写的；没写的按 VIEW_KEYS 顺序补没用过的 */
export function viewsFor(count: number, raw: unknown): ViewKey[] {
  const want = str(raw).split(/[,，\s]+/).filter((x): x is ViewKey => (VIEW_KEYS as readonly string[]).includes(x))
  const out: ViewKey[] = []
  for (let i = 0; i < count; i++) {
    const w = want[i]
    if (w && !out.includes(w)) { out.push(w); continue }
    const next = VIEW_KEYS.find((k) => !out.includes(k) && !want.slice(i + 1).includes(k))
    if (next) out.push(next)
  }
  return out
}

/** 卡上那一格的值，空着就用用途给的，再空就是 Tripo 的默认 */
function effective(params: Record<string, unknown>) {
  const p = purposeOf(params.purpose).set
  const textureRaw = str(params.texture)
  // 写了「多个面数」：这张生成卡自己是第一个（其余跑的时候长成同级卡，model3dVariantParams）
  const many = faceLimitsOf(params.faceLimits)
  return {
    model: str(params.model) || p.model || TRIPO_DEFAULT_MODEL,
    texture: ((TEXTURE_TIERS as readonly string[]).includes(textureRaw) ? textureRaw : p.texture ?? 'standard') as TextureTier,
    geometry: (str(params.geometry) || p.geometry || 'standard') as 'standard' | 'detailed',
    faceLimit: (many.length ? many[0]! : num(params.faceLimit) ?? p.faceLimit ?? null) as number | null,
    autoSize: params.autoSize === undefined || params.autoSize === null || params.autoSize === '' ? Boolean(p.autoSize) : bool(params.autoSize),
    pbr: params.pbr === undefined || params.pbr === null || params.pbr === '' ? true : bool(params.pbr),
    /**
     * 去光处理：贴图前先把参考图里的明暗、投影去掉（贴图 v3.5 才认，TRIPO_TEXTURE_MODEL 那段）。**空着 = 关**，照 Tripo 官网贴图面板「去光处理」默认关（11-02 用户截图）。
     * 10-28 曾改成默认开（一位用户说光影烘进贴图、卡通渲染没法用）—— 那种要的时候在卡上打开；手绘 / 无光照那条路要的正是参考图里画好的明暗
     */
    delight: bool(params.delight),
    quad: params.quad === undefined || params.quad === null || params.quad === '' ? Boolean(p.quad) : bool(params.quad),
    smartLowPoly: bool(params.smartLowPoly),
    parts: bool(params.parts),
  }
}

/**
 * 算出这张卡要送什么。**会抛错的只有「这一单根本下不了」**（没有输入、源不对口），
 * 一律在花钱之前、上传之前抛，话里写清楚怎么改。
 */
export function planModel3d(params: Record<string, unknown>, inputs: Model3dInputs): Model3dPlan {
  const op = ((MODEL3D_OPS as readonly string[]).includes(str(params.op)) ? str(params.op) : '') as Model3dOp
  const notes: string[] = []
  /*
   * 「高度」是米。11-02 有一张生成卡上写的是 175（照厘米填的），转 OBJ 那单 scale_factor 就是 175 —— 交出去一个 175 米高的人。
   * 只提醒不拦：真有几十米的建筑、巨像
   */
  const h = num(params.height)
  if (h != null && h >= 20) notes.push(`高度是 ${h} 米（这一格按米算，不是厘米）；1.75 米高的人写 1.75`)
  const finish = (create: TripoCreate, credits: number, mode: Model3dPlan['mode'], prompt = ''): Model3dPlan => ({
    op, mode, label: mode ? { text: '文生 3D', image: '图生 3D', multiview: '多视图 3D' }[mode] : OP_LABEL[op],
    height: op === 'convert' ? null : (num(params.height) ?? 0) > 0 ? num(params.height) : null,
    model: create.model, create, credits, points: Math.round(credits * TRIPO_POINTS_PER_CREDIT * 100) / 100, notes, prompt,
    tasks: uvSchemesOf(params),
  })
  if (op === '') return planGenerate(params, inputs, notes, finish)

  const src = inputs.source
  if (!src) throw new Error(`「${OP_LABEL[op]}」要先连一张 3D 卡进来（它是源模型），这一单没下`)
  /** 源：同账号的任务号优先（不用再传一遍），没有就传文件 */
  const input = src.taskId ? { $task: src.taskId } : src.path ? { $file: src.path } : null
  if (!input) throw new Error(`上游「${src.name}」还没有模型，先把它跑出来，这一单没下`)
  const t = effective(params)

  if (op === 'texture') {
    let text = [str(params.texturePrompt), ...inputs.texts].filter(Boolean).join('\n')
    let images = inputs.images
    let lineViews: ViewKey[] | null = null
    /*
     * 贴图卡自己没连图、没写字：沿用出这个模型的那张生成卡的参考图（没有图就用它那句描述）—— Model3dInputs.lineage 那段说了为什么。
     * 链上什么都没有（拖进来的模型、生成卡也是空的）：源是 Tripo 生成那一单就交给 Tripo（它自己认得原图）；不是就在花钱前拦下
     */
    if (!images.length && !text) {
      const lin = inputs.lineage
      const direct = Boolean(src.taskId) && !src.op
      if (lin?.images.length) {
        images = lin.images
        lineViews = lin.views
        notes.push(`没连参考图，沿用「${lin.name}」的 ${lin.images.length} 张参考图贴`)
      } else if (lin?.prompt && !direct) {
        text = lin.prompt
        notes.push(`没连参考图也没写贴图描述，沿用「${lin.name}」那句描述`)
      } else if (!direct) {
        throw new Error(`「${src.name}」不是 Tripo 直接生成的那一单（展 UV / 减面 / 传上来的模型…），贴图要有参考：连一张参考图进来，或者写一句贴图描述，这一单没下`)
      }
    }
    // 文本 / 单张图 / 多张图三选一（文档：互斥）。连了图就以图为准，字当风格说明丢掉会更糟 —— 那就只用图并说一句
    let texture_prompt: Record<string, unknown> | undefined
    if (images.length >= 2) {
      const views = lineViews ?? viewsFor(images.length, params.views)
      if (!views.includes('front')) throw new Error('多张参考图贴图要有一张是正面，这一单没下')
      texture_prompt = { images: images.slice(0, 4).map((path, i) => ({ [views[i]!]: { $file: path } })) }
    } else if (images.length === 1) {
      texture_prompt = { image: { $file: images[0]! } }
    } else if (text) {
      texture_prompt = { text: text.slice(0, 1024) }
    }
    if (texture_prompt && (images.length && text)) notes.push('连了参考图，贴图按图来；写的字这次没送（Tripo 规定字和图只能二选一）')
    const tier = t.texture === 'none' ? 'standard' : t.texture
    if (t.texture === 'none') notes.push('贴图卡选了「不要贴图」，按标准贴图做')
    const body = {
      input,
      ...(texture_prompt ? { texture_prompt } : {}),
      model: TRIPO_TEXTURE_MODEL,
      delight: t.delight,
      pbr: t.pbr,
      texture_quality: tier,
      ...(num(params.textureSeed) != null ? { texture_seed: num(params.textureSeed) } : {}),
    }
    return finish({ path: '/models/texture', body, model: 'texture' }, model3dCredits({ op, texture: tier }), null, text)
  }

  if (op === 'rig') {
    const rigTypeRaw = str(params.rigType)
    const rigType = (RIG_TYPES as readonly string[]).includes(rigTypeRaw) ? rigTypeRaw : ''
    const specRaw = str(params.rigSpec)
    const spec = (RIG_SPECS as readonly string[]).includes(specRaw) ? specRaw : 'tripo'
    if (spec !== 'tripo' && rigType && rigType !== 'biped') notes.push(`骨骼命名「${spec}」只对双足人形有效，${rigType} 按 Tripo 原生命名绑`)
    const body = { input, model: TRIPO_RIG_MODEL, ...(rigType ? { rig_type: rigType } : {}), spec, out_format: 'glb' }
    return finish({ path: '/animations/rig', body, model: TRIPO_RIG_MODEL, rigCheck: !rigType }, model3dCredits({ op }), null)
  }

  if (op === 'animate') {
    if (src.op !== 'rig' || !src.taskId) {
      throw new Error(`「动作」要接在一张「绑骨」卡后面（Tripo 只认绑过骨的任务）。「${src.name}」${src.op === 'rig' ? '的绑骨任务号丢了，重绑一次' : '还没绑骨：先接一张绑骨卡'}，这一单没下`)
    }
    // animations 是现在的写法（一张卡几段）；animation 是 10-27 之前一张卡一个动作时的那一格，老卡照认
    const raw = str(params.animations) || str(params.animation)
    const bad = unknownAnimations(raw)
    if (bad.length) notes.push(`「${bad.join('、')}」不是 Tripo 的预设动作，没套`)
    if (raw.split(/[,，\s]+/).filter(Boolean).length > MAX_ANIMATIONS) notes.push(`一次最多套 ${MAX_ANIMATIONS} 个动作，只套前 ${MAX_ANIMATIONS} 个`)
    let list = animationsOf(raw)
    if (!raw) notes.push(`没选动作，按「${list.map(animLabel).join('、')}」做`)
    if (!list.length) throw new Error('选了「不套动作」：只要骨骼的话绑骨卡本身就是，这张动作卡不用跑，这一单没下')
    // 骨架对口：Tripo 的预设动作分骨架，人形的套不到四足上。全不对口就换成这副骨架的移动动作，说一句
    if (src.rigType) {
      const fit = list.filter((id) => ANIMATIONS.find((a) => a.id === id)?.rig === src.rigType)
      const off = list.filter((id) => !fit.includes(id))
      if (!fit.length) {
        const sub = ANIMATIONS.find((a) => a.rig === src.rigType)
        if (!sub) throw new Error(`源模型绑的是 ${src.rigType} 骨架，Tripo 没有给它的预设动作，这一单没下`)
        notes.push(`源模型绑的是 ${src.rigType} 骨架，${off.map(animLabel).join('、')}套不上，改成「${sub.label}」`)
        list = [sub.id]
      } else if (off.length) {
        notes.push(`${off.map(animLabel).join('、')}是给别的骨架的（源模型是 ${src.rigType}），这次不套`)
        list = fit
      }
    }
    const moving = list.some((id) => ANIMATIONS.find((a) => a.id === id)?.move)
    const body = {
      input: { $task: src.taskId }, out_format: 'glb',
      ...(list.length === 1 ? { animation: list[0] } : { animations: list }),
      ...(moving && inPlaceOf(params) ? { animate_in_place: true } : {}),
    }
    return finish({ path: '/animations/retarget', body, model: TRIPO_RIG_MODEL }, model3dCredits({ op, animations: list.length }), null, list.map(animLabel).join('、'))
  }

  if (op === 'decimate') {
    let faces = num(params.faceLimit)
    const quad = t.quad
    const [lo, hi] = quad ? SMART_LOW_POLY_FACES.quad : SMART_LOW_POLY_FACES.tri
    // v3.0 管 500–2 万（四边面 1 万），带贴图烘焙；要更高的面数只有 v1.0（贴图不烘焙）
    let model = 'v3.0'
    if (faces != null && faces > hi) {
      model = 'v1.0'
      notes.push(`目标 ${faces} 面超出智能减面的上限 ${hi}，改用基础减面（不烘焙贴图）`)
    } else if (faces != null && faces < lo) {
      notes.push(`目标面数 ${faces} 低于下限 ${lo}，按 ${lo} 做`)
      faces = lo
    }
    if (model === 'v1.0' && faces == null) throw new Error('基础减面要写目标面数，这一单没下')
    const body = { input, model, ...(faces != null ? { face_limit: Math.round(faces) } : {}), ...(quad ? { quad: true } : {}), ...(model === 'v3.0' ? { bake: true } : {}) }
    return finish({ path: '/mesh/decimate', body, model: 'decimate-' + model }, model3dCredits({ op, quad, decimateModel: model }), null)
  }

  if (op === 'segment') {
    return finish({ path: '/mesh/segment', body: { input }, model: 'segment' }, model3dCredits({ op }), null)
  }

  if (op === 'complete') {
    if (src.op !== 'segment' || !src.taskId) throw new Error(`「补全」要接在一张「拆件」卡后面（Tripo 只认拆件任务）。这一单没下`)
    const mode = str(params.completionMode) === 'quick_cap' ? 'quick_cap' : 'ai_completion'
    return finish({ path: '/mesh/complete', body: { input: { $task: src.taskId }, completion_mode: mode }, model: 'complete' }, model3dCredits({ op, completionMode: mode }), null)
  }

  if (op === 'uv') {
    /*
     * 8 万等效三角面是 Tripo 的硬上限：超了照收单、跑一阵再失败退款 —— 白等一轮。H3.1 面数自适应动辄十几万到上百万面，
     * 生成卡直接接展 UV 多半撞上，所以在花钱前拦、话里说清先减面（Tripo Studio 同一处也是拦下、给「前往重拓扑」）。
     * 源是 FBX 这类读不出面数的，不拦，交给 Tripo
     */
    const tris = src.faces != null ? src.faces + (src.quads ?? 0) : null
    if (tris != null && tris > UV_MAX_TRIANGLES) {
      throw new Error(`「${src.name}」折合 ${tris} 个三角面${src.quads ? `（其中 ${src.quads} 个四边面，一个算两个）` : ''}，展 UV 最多 ${UV_MAX_TRIANGLES / 10_000} 万（Tripo 的上限）。先在它后面接一张减面卡（2 万面以内的智能减面带贴图烘焙），再从减面卡接展 UV，这一单没下`)
    }
    // bake：把原贴图烘到新 UV 上（默认开）；关掉只出带新 UV 的白模，之后要重新贴图（Tripo Studio 的智能 UV 就是先去掉贴图、保存后再贴）
    const bake = params.bake === undefined || params.bake === null || params.bake === '' ? true : bool(params.bake)
    return finish({ path: '/mesh/uv', body: { input, bake }, model: 'uv' }, model3dCredits({ op }), null)
  }

  // convert
  const exp = MODEL3D_EXPORTS.find((e) => e.id === str(params.exportTo))
  const formatRaw = str(params.format).toUpperCase() || exp?.format || ''
  if (!formatRaw) throw new Error('要导出成 GLB 直接下载就是，不用转格式；选一个别的格式（FBX / OBJ / USDZ / STL / 3MF / GLTF），这一单没下')
  if (!(CONVERT_FORMATS as readonly string[]).includes(formatRaw)) throw new Error(`格式 ${formatRaw} Tripo 转不了，可选：${CONVERT_FORMATS.join(' / ')}。这一单没下`)
  const pivot = params.pivotBottom === undefined || params.pivotBottom === '' || params.pivotBottom === null ? Boolean(exp?.pivotBottom) : bool(params.pivotBottom)
  let faces = num(params.faceLimit)
  /*
   * 转四边面是**重新拓扑**（文档：quad 不写 face_limit 就按 1 万面），一个 1.4 万面的模型会被悄悄减到 1 万。
   * 没写面数就按源模型的面数（11-02 实测：写 1.3 万出来 14122 面、贴图四张都在）；源模型面数读不出来就说一句
   */
  if (t.quad && faces == null) {
    if (src.faces) faces = src.faces
    else notes.push('转四边面没写面数、源模型的面数又读不出来，Tripo 按 1 万面重新拓扑')
  }
  const texSize = num(params.textureSize)
  const flatten = bool(params.flattenBottom) && (formatRaw === 'STL' || formatRaw === '3MF')
  const colors = (exp?.vertexColors || bool(params.vertexColors)) && (formatRaw === '3MF' || formatRaw === 'OBJ' || formatRaw === 'GLTF')
  /*
   * 高度（米）：Tripo 的真实尺寸是它自己估的，会估错（10-27 一张人偶被估成 25 厘米）；不开真实尺寸就是归一的 1 米。
   * 交付前按源模型的高度换算 scale_factor，进引擎就是这个高度。拿任务号当输入时 Tripo 手里是**它那份**（我们本机缩过的不算），
   * 所以按 rawSize 算。没填的人形按 1.8 米（targetHeight）。源模型没量出尺寸就没法换算，说一句
   */
  const srcH = ('$task' in input ? src.rawSize?.[1] ?? src.size?.[1] : src.size?.[1]) ?? null
  const want = targetHeight(params, op, src.rigType, srcH)
  let scale: number | null = null
  if (want.height != null) {
    if (srcH && srcH > 0) {
      scale = Math.round((want.height / srcH) * 10000) / 10000
      if (want.human) notes.push(`人形按 ${want.height} 米高交付（「高度」那一格可改）`)
    } else notes.push('源模型没量出高度（不是 GLB，或没有尺寸），这次按原尺寸转')
  }
  if (formatRaw === 'GLTF' && t.quad) throw new Error('四边面存不进 GLTF（Tripo 只出 FBX），换 FBX 或关掉四边面，这一单没下')
  if (formatRaw !== 'FBX' && t.quad) notes.push(`四边面 Tripo 只出 FBX，这一单出来是 FBX 不是 ${formatRaw}`)
  const advanced = pivot || faces != null || t.quad || texSize != null || flatten || colors || scale != null
  const body = {
    input, format: formatRaw,
    ...(pivot ? { pivot_to_center_bottom: true } : {}), ...(faces != null ? { face_limit: Math.round(faces) } : {}), ...(t.quad ? { quad: true } : {}),
    ...(texSize != null ? { texture_size: Math.round(texSize) } : {}), ...(flatten ? { flatten_bottom: true } : {}),
    ...(colors ? { export_vertex_colors: true } : {}), ...(scale != null ? { scale_factor: scale } : {}),
  }
  const out = finish({ path: '/models/convert', body, model: 'convert' }, model3dCredits({ op, convertAdvanced: advanced }), null)
  // 转格式的缩放是 Tripo 做的（scale_factor），落地后不再缩；记下目标高度，交付读数说「这个高度是定过的」
  out.height = scale != null ? want.height : null
  return out
}

function planGenerate(
  params: Record<string, unknown>,
  inputs: Model3dInputs,
  notes: string[],
  finish: (create: TripoCreate, credits: number, mode: Model3dPlan['mode'], prompt?: string) => Model3dPlan,
): Model3dPlan {
  const t = effective(params)
  let m = modelOf(t.model)
  if (!m) {
    notes.push(`模型 ${t.model} 不在 Tripo 清单里，改用 ${TRIPO_DEFAULT_MODEL}`)
    m = modelOf(TRIPO_DEFAULT_MODEL)!
  }
  if (inputs.source) notes.push(`连进来的 3D 卡「${inputs.source.name}」在生成里用不上（要对它做后处理，在卡上选贴图 / 绑骨 / 动作…）`)
  const images = inputs.images.slice(0, 4)
  if (inputs.images.length > 4) notes.push(`连了 ${inputs.images.length} 张图，多视图最多四张（正 / 背 / 左 / 右），只用前 4 张`)
  const mode: 'text' | 'image' | 'multiview' = images.length >= 2 ? 'multiview' : images.length === 1 ? 'image' : 'text'
  const prompt = [str(params.prompt), ...inputs.texts].filter(Boolean).join('\n')

  // 开关按模型能力过一遍：不支持的改掉、写一句，不让上游回 1004
  let { texture, geometry, faceLimit, quad, smartLowPoly, parts } = t
  if (geometry === 'detailed' && !m.geometryDetailed) { geometry = 'standard'; notes.push(`${m.label} 没有精细几何，按标准做`) }
  if (quad && !m.quad) { quad = false; notes.push(`${m.label} 不出四边面，按三角面做`) }
  if (smartLowPoly && !m.smartLowPoly) { smartLowPoly = false; notes.push(`${m.label} 没有智能低模这一档（它本身就是低面数的）`) }
  if (parts && !m.parts) { parts = false; notes.push(`${m.label} 不能分部件生成`) }
  if (parts) {
    // 文档：拆件和贴图 / PBR 同开回 1004，和四边面、智能低模也不兼容
    if (texture !== 'none') { texture = 'none'; notes.push('分部件生成不能带贴图，这一单出白模；要贴图在结果上接一张「贴图」卡') }
    if (quad) { quad = false; notes.push('分部件生成不出四边面') }
    if (smartLowPoly) { smartLowPoly = false; notes.push('分部件生成和智能低模不能同开，关掉了智能低模') }
  }
  if (quad) {
    notes.push(bool(params.chainOff)
      ? '四边面 Tripo 只出 FBX；开了「只生成」就不另转 GLB，要的话在卡后面接一张转格式（format=GLTF，出来是 .glb）'
      : '四边面 Tripo 只出 FBX；流水线另转一份三角面 GLB（验收图、网页、导演台用它）')
  }
  if (faceLimit != null) {
    const [lo, hi] = smartLowPoly
      ? (quad ? SMART_LOW_POLY_FACES.quad : SMART_LOW_POLY_FACES.tri)
      : [m.faceMin ?? 1, quad ? (m.quadMax ?? m.faceMax) : geometry === 'detailed' ? (m.faceMaxDetailed ?? m.faceMax) : m.faceMax]
    if (faceLimit <= 0) faceLimit = null
    else if (faceLimit < lo) { notes.push(`面数 ${faceLimit} 低于 ${m.label} 的下限 ${lo}，按 ${lo} 做`); faceLimit = lo }
    else if (faceLimit > hi) { notes.push(`面数 ${faceLimit} 超过 ${m.label} 的上限 ${hi}，按 ${hi} 做`); faceLimit = hi }
  }

  const common: Record<string, unknown> = {
    model: m.id,
    texture: texture !== 'none',
    pbr: texture !== 'none' && t.pbr,
    ...(texture !== 'none' ? { texture_quality: texture, texture_version: TRIPO_TEXTURE_MODEL, delight: t.delight } : {}),
    ...(m.family === 'H' && geometry === 'detailed' ? { geometry_quality: 'detailed' } : {}),
    ...(faceLimit != null ? { face_limit: Math.round(faceLimit) } : {}),
    ...(t.autoSize ? { auto_size: true } : {}),
    ...(quad ? { quad: true } : {}),
    ...(smartLowPoly ? { smart_low_poly: true } : {}),
    ...(parts ? { generate_parts: true } : {}),
    ...(num(params.modelSeed) != null ? { model_seed: num(params.modelSeed) } : {}),
    ...(num(params.textureSeed) != null && texture !== 'none' ? { texture_seed: num(params.textureSeed) } : {}),
  }
  const credits = model3dCredits({ op: 'generate', model: m.id, source: mode, texture, geometryDetailed: m.family === 'H' && geometry === 'detailed', quad, smartLowPoly, parts })

  if (mode === 'text') {
    if (!prompt) throw new Error('没写要生成什么，也没连参考图。写一句描述，或者连一张图进来，这一单没下')
    if (prompt.length > 1024) notes.push(`描述 ${prompt.length} 字，Tripo 上限 1024 字，后面的截掉了`)
    const neg = str(params.negativePrompt)
    const body = { ...common, prompt: prompt.slice(0, 1024), ...(neg ? { negative_prompt: neg.slice(0, 255) } : {}) }
    return finish({ path: '/generation/text-to-model', body, model: m.id }, credits, mode, prompt.slice(0, 1024))
  }
  // 图生 / 多视图的接口没有 prompt 这一格：写了也送不出去，说一句，别让人以为生效了
  if (prompt) notes.push('图生 3D 只看图，写的描述这次没送（Tripo 这个接口没有描述那一格）')
  if (mode === 'image') {
    return finish({ path: '/generation/image-to-model', body: { ...common, input: { $file: images[0]! } }, model: m.id }, credits, mode)
  }
  const views = viewsFor(images.length, params.views)
  if (!views.includes('front')) throw new Error('多视图要有一张标成「正」面（Tripo 规定正面必填），这一单没下')
  const body = { ...common, inputs: images.map((path, i) => ({ [views[i]!]: { $file: path } })) }
  return finish({ path: '/generation/multiview-to-model', body, model: m.id }, credits, mode)
}

export interface Model3dCardQuote {
  /** 按一次 ↑ 的合计：几个面数各一条（生成 + 它的流水线），展 UV 几套乘几 */
  points: number
  /** 一单生成 / 后处理的价（第一个面数那单） */
  own: number
  /** 第一个面数那条流水线（还没建过才算）。多个面数时每条一样长，各自的合计在 variants 里 */
  chain: { label: string; op: string; points: number }[]
  /** 写了多个面数时每个面数一条：面数、这一条（生成 + 流水线）几点。一个面数时是空的 */
  variants: { faces: number; points: number }[]
  /** 第一单的计划（label / notes / model…） */
  plan: Model3dPlan
}

/**
 * 一张卡按一次 ↑ 一共几点、做哪几步。画布 ⚡（POST /api/model3d/plan）、runNode 前的报价（run.ts quoteNode）、
 * 「做一个 3D 资产」的计划（model3d-make.ts）三处读它 —— 原来三处各自拿 planModel3d + model3dChainSteps 拼，加了「多个面数」就得改三遍。
 * chainPending：这张卡自己的流水线还没建过（run.ts model3dChainPending）；多个面数时长出来的同级卡都是新卡，流水线一定要建。
 * 下不了的单照 planModel3d 抛错
 */
export function model3dCardQuote(params: Record<string, unknown>, inputs: Model3dInputs, chainPending: boolean): Model3dCardQuote {
  const round2 = (n: number) => Math.round(n * 100) / 100
  const many = model3dVariantParams(params)
  const units = many.length ? many : [params]
  const rows = units.map((u, i) => {
    const plan = planModel3d(u, inputs)
    const chain = (i === 0 ? chainPending : true) ? model3dChainSteps(u).map((st) => ({ label: model3dStepLabel(st), op: st.op, points: round2(model3dChainCredits(st) * TRIPO_POINTS_PER_CREDIT) })) : []
    return { plan, chain, points: round2(plan.points * plan.tasks + chain.reduce((s, c) => s + c.points, 0)) }
  })
  const first = rows[0]!
  return {
    points: round2(rows.reduce((s, r) => s + r.points, 0)),
    own: first.plan.points,
    chain: first.chain,
    // 面数报夹过之后真送出去的那个（P1 写 5 万会夹成 2 万，卡名、计划行照真的念）
    variants: many.length ? rows.map((r, i) => ({ faces: Number(r.plan.create.body.face_limit ?? units[i]!.faceLimit), points: r.points })) : [],
    plan: first.plan,
  }
}

// ---------------------------------------------------------------- GLB 读数

export interface Model3dInfo {
  faces: number
  vertices: number
  /** 包围盒尺寸 [x, y, z]，模型单位（开了真实尺寸就是米） */
  size: [number, number, number] | null
  meshes: number
  /** 有蒙皮 = 绑过骨 */
  rigged: boolean
  joints: number
  animations: string[]
  /** 每段动作的名字和时长（秒）。名字是文件里的（Tripo 回的是 idle / walk 这样的英文） */
  clips: { name: string; duration: number }[]
  /** 按「高度」缩过时，缩之前（Tripo 那份）的包围盒 */
  rawSize?: [number, number, number] | null
  /** 拆件结果的部件名（节点名，例如 tripo_part_0） */
  parts: string[]
  textures: number
  /** 其中几个是四边面（只有 FBX 读得出；GLB 存不了四边面，恒为 0）。faces 是面的个数，四边面算一个 */
  quads?: number
}

export type Mat = number[]
export const IDENT: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
export const mul = (a: Mat, b: Mat): Mat => {
  const o = new Array(16).fill(0)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r]! * b[c * 4 + k]!
  return o
}
/** glTF 节点的 TRS → 列主序矩阵 */
export function trs(n: { matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }): Mat {
  if (Array.isArray(n.matrix) && n.matrix.length === 16) return n.matrix
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1]
  const [sx, sy, sz] = n.scale ?? [1, 1, 1]
  const [tx, ty, tz] = n.translation ?? [0, 0, 0]
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sx!, 2 * (x! * y! + z! * w!) * sx!, 2 * (x! * z! - y! * w!) * sx!, 0,
    2 * (x! * y! - z! * w!) * sy!, (1 - 2 * (x! * x! + z! * z!)) * sy!, 2 * (y! * z! + x! * w!) * sy!, 0,
    2 * (x! * z! + y! * w!) * sz!, 2 * (y! * z! - x! * w!) * sz!, (1 - 2 * (x! * x! + y! * y!)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ]
}

/**
 * 读 GLB 的 JSON 块，数面数 / 顶点 / 包围盒 / 骨骼 / 动作。**只读头，不解几何**：
 * 面数按索引访问器的 count / 3，包围盒按 POSITION 访问器的 min/max 过一遍节点变换。
 * 读不出来回 null（不是 GLB、或者是 FBX 那几种），卡上那格就不印。
 */
export function readGlbInfo(bytes: Uint8Array): Model3dInfo | null {
  if (bytes.byteLength < 20) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== 0x46546c67) return null
  const len = view.getUint32(12, true)
  if (view.getUint32(16, true) !== 0x4e4f534a || 20 + len > bytes.byteLength) return null
  let doc: any
  try { doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len))) } catch { return null }
  const acc = (i: unknown) => (typeof i === 'number' ? doc.accessors?.[i] : undefined)
  let faces = 0, vertices = 0
  const meshBounds = new Map<number, { min: number[]; max: number[] }>()
  for (const [mi, mesh] of (doc.meshes ?? []).entries()) {
    let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (const p of mesh.primitives ?? []) {
      const pos = acc(p.attributes?.POSITION)
      const idx = acc(p.indices)
      const mode = p.mode ?? 4
      const count = idx?.count ?? pos?.count ?? 0
      if (mode === 4) faces += Math.floor(count / 3)
      vertices += pos?.count ?? 0
      if (Array.isArray(pos?.min) && Array.isArray(pos?.max)) {
        min = min.map((v, k) => Math.min(v, pos.min[k]))
        max = max.map((v, k) => Math.max(v, pos.max[k]))
      }
    }
    if (Number.isFinite(min[0])) meshBounds.set(mi, { min, max })
  }
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  const visit = (ni: number, parent: Mat, depth: number) => {
    const n = doc.nodes?.[ni]
    if (!n || depth > 64) return
    const m = mul(parent, trs(n))
    const b = typeof n.mesh === 'number' ? meshBounds.get(n.mesh) : undefined
    if (b) {
      for (let c = 0; c < 8; c++) {
        const p = [c & 1 ? b.max[0]! : b.min[0]!, c & 2 ? b.max[1]! : b.min[1]!, c & 4 ? b.max[2]! : b.min[2]!]
        const w = [0, 1, 2].map((r) => m[r]! * p[0]! + m[4 + r]! * p[1]! + m[8 + r]! * p[2]! + m[12 + r]!)
        lo = lo.map((v, k) => Math.min(v, w[k]!))
        hi = hi.map((v, k) => Math.max(v, w[k]!))
      }
    }
    for (const c of n.children ?? []) visit(c, m, depth + 1)
  }
  const roots: number[] = doc.scenes?.[doc.scene ?? 0]?.nodes ?? (doc.nodes ?? []).map((_: unknown, i: number) => i)
  for (const r of roots) visit(r, IDENT, 0)
  const size = Number.isFinite(lo[0]) ? (hi.map((v, k) => Math.round((v - lo[k]!) * 1000) / 1000) as [number, number, number]) : null
  const skins = doc.skins ?? []
  const parts = (doc.nodes ?? []).filter((n: any) => typeof n.mesh === 'number' && typeof n.name === 'string' && /part/i.test(n.name)).map((n: any) => n.name as string)
  const animations: string[] = (doc.animations ?? []).map((a: any, i: number) => (typeof a.name === 'string' && a.name ? a.name : `动作 ${i + 1}`))
  const clips = (doc.animations ?? []).map((a: any, i: number) => ({
    name: animations[i]!,
    duration: Math.round(Math.max(0, ...(a.samplers ?? []).map((sm: any) => Number(acc(sm.input)?.max?.[0]) || 0)) * 100) / 100,
  }))
  return {
    faces, vertices, size, meshes: (doc.meshes ?? []).length,
    rigged: skins.length > 0, joints: skins.reduce((s: number, k: any) => s + (k.joints?.length ?? 0), 0),
    animations, clips,
    parts: parts.length > 1 ? parts : [],
    textures: (doc.images ?? []).length,
  }
}

/**
 * 读二进制 FBX 的面数 / 四边面 / 骨骼 / 动作 / 贴图张数。**只读节点树，不解几何**：
 * 面数按 PolygonVertexIndex 里负数收尾数（一个面几条边就看几个数收一次尾），骨骼按 Skin 变形器下的 Cluster 数，动作按 AnimationStack。
 * 为什么要有它：四边面只能是 FBX（GLB 存不了），而 11-02 实测四边面模型接展 UV、贴图，Tripo 一路回的都是 FBX、拓扑一点不变
 * （.cache/tripo-texture-2026-11-02：14182 面里 11801 个四边面，三步都一样）。原来只读 GLB，这几张卡上面数一格都是空的、展 UV 的 8 万面闸也够不着。
 * 包围盒不读：FBX 有单位换算和节点上的缩放，读错比不读坏（size 留 null）。ASCII FBX、读不出来的回 null
 */
export function readFbxInfo(b: Uint8Array): Model3dInfo | null {
  const head = new TextDecoder('latin1').decode(b.subarray(0, 18))
  if (b.byteLength < 27 || head !== 'Kaydara FBX Binary') return null
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const big = dv.getUint32(23, true) >= 7500
  const text = (o: number, n: number) => new TextDecoder().decode(b.subarray(o, o + n))
  const out: Model3dInfo = { faces: 0, vertices: 0, size: null, meshes: 0, rigged: false, joints: 0, animations: [], clips: [], parts: [], textures: 0, quads: 0 }
  // 一个节点的属性：只取用得上的（字符串、int32 数组），其余按长度跳过
  const props = (o: number, n: number): unknown[] => {
    const list: unknown[] = []
    for (let i = 0; i < n; i++) {
      const t = String.fromCharCode(b[o]!); o++
      const fixed: Record<string, number> = { Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8 }
      if (fixed[t]) { list.push(null); o += fixed[t]!; continue }
      if (t === 'S' || t === 'R') { const len = dv.getUint32(o, true); list.push(t === 'S' ? text(o + 4, len) : null); o += 4 + len; continue }
      const len = dv.getUint32(o, true), enc = dv.getUint32(o + 4, true), clen = dv.getUint32(o + 8, true)
      let data = b.subarray(o + 12, o + 12 + clen); o += 12 + clen
      if (t === 'i') {
        if (enc === 1) data = inflateSync(data)
        list.push(new Int32Array(data.buffer.slice(data.byteOffset, data.byteOffset + len * 4)))
      } else list.push(null)
    }
    return list
  }
  const walk = (o: number, end: number, depth: number) => {
    while (o < end && depth < 32) {
      const endOff = big ? Number(dv.getBigUint64(o, true)) : dv.getUint32(o, true)
      if (!endOff || endOff > end) return
      const n = big ? Number(dv.getBigUint64(o + 8, true)) : dv.getUint32(o + 4, true)
      const plen = big ? Number(dv.getBigUint64(o + 16, true)) : dv.getUint32(o + 8, true)
      const hdr = big ? 24 : 12
      const nameLen = b[o + hdr]!
      const name = text(o + hdr + 1, nameLen)
      const p0 = o + hdr + 1 + nameLen
      if (name === 'PolygonVertexIndex') {
        const idx = props(p0, n)[0]
        if (idx instanceof Int32Array) {
          let k = 0
          for (const v of idx) { k++; if (v < 0) { out.faces++; if (k === 4) out.quads!++; k = 0 } }
        }
      } else if (name === 'Vertices' && depth === 2) {
        // 顶点坐标是 double 数组：长度 / 3 就是顶点数，数组头里就有长度，不用解
        if (String.fromCharCode(b[p0]!) === 'd') out.vertices += Math.floor(dv.getUint32(p0 + 1, true) / 3)
      } else if (name === 'Geometry' && depth === 1) out.meshes++
      else if (name === 'Deformer' && depth === 1) {
        const kind = props(p0, n)[2]
        if (kind === 'Skin') out.rigged = true
        if (kind === 'Cluster') out.joints++
      } else if (name === 'AnimationStack' && depth === 1) {
        const nm = props(p0, n)[1]
        // Tripo 的 FBX 里叫「Armature|idle」：只留竖线后面那段，跟 GLB 里的动作名（idle / walk）一个写法，画布才念得出「待命 / 走路」
        out.animations.push(typeof nm === 'string' && nm ? nm.split('\u0000')[0]!.replace(/^AnimStack::/, '').split('|').pop()! : `动作 ${out.animations.length + 1}`)
      } else if (name === 'Texture' && depth === 1) out.textures++
      if (p0 + plen < endOff) walk(p0 + plen, endOff, depth + 1)
      o = endOff
    }
  }
  try { walk(27, b.byteLength, 0) } catch { return null }
  return out.faces ? out : null
}

/**
 * 把一个 GLB 等比缩放 s 倍，**缩进数据里**（顶点、节点位移、骨骼的逆绑定矩阵、动作的位移轨），根节点照旧是 1 —— 技术美术交资产的规矩
 * （带着一个 1.8 倍缩放的根节点进引擎，碰撞、物理、子物体挂点都要跟着算错）。
 *
 * 为什么只缩位移不碰旋转：等比缩放下每个骨骼的全局变换 = [同一个旋转 | s × 原来的位置]，
 * 逆绑定矩阵就是 [R⁻¹ | −s R⁻¹ p]，只有平移那一列跟着乘 s；顶点乘 s，蒙皮出来的就是原来的 s 倍。
 *
 * 文件用了压缩（Draco / meshopt / 量化）、稀疏访问器、或者同一个访问器被两种东西共用，就退一步：
 * 在场景根节点上乘一个缩放（只改 JSON），照样是对的大小，只是根上带着缩放。返回新文件的字节；不是 GLB 回 null。
 */
export function scaleGlb(bytes: Uint8Array, s: number): Uint8Array | null {
  if (!(s > 0) || bytes.byteLength < 20) return null
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (dv.getUint32(0, true) !== 0x46546c67 || dv.getUint32(16, true) !== 0x4e4f534a) return null
  const jsonLen = dv.getUint32(12, true)
  let doc: any
  try { doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))) } catch { return null }
  let binStart = 20 + jsonLen
  const hasBin = binStart + 8 <= bytes.byteLength && dv.getUint32(binStart + 4, true) === 0x004e4942
  const bin = hasBin ? new Uint8Array(bytes.subarray(binStart + 8, binStart + 8 + dv.getUint32(binStart, true))) : null

  // 要乘的访问器：kind = 'all'（每个分量都乘）或 'mat'（只乘 MAT4 的平移那三格）
  const want = new Map<number, 'all' | 'mat'>()
  let shared = false
  const mark = (ai: unknown, kind: 'all' | 'mat') => {
    if (typeof ai !== 'number') return
    const had = want.get(ai)
    if (had && had !== kind) shared = true
    want.set(ai, kind)
  }
  for (const m of doc.meshes ?? []) for (const p of m.primitives ?? []) {
    mark(p.attributes?.POSITION, 'all')
    for (const t of p.targets ?? []) mark(t.POSITION, 'all')
  }
  for (const sk of doc.skins ?? []) mark(sk.inverseBindMatrices, 'mat')
  for (const a of doc.animations ?? []) for (const c of a.channels ?? []) {
    if (c.target?.path === 'translation') mark(a.samplers?.[c.sampler]?.output, 'all')
  }
  const fancy = (doc.extensionsUsed ?? []).some((e: string) => /draco|meshopt|quantiz/i.test(e))
  const usable = !fancy && !shared && bin && [...want.keys()].every((ai) => {
    const a = doc.accessors?.[ai]
    return a && !a.sparse && a.bufferView !== undefined && a.componentType === 5126 && doc.bufferViews?.[a.bufferView]?.buffer === 0
  })

  if (usable) {
    const bdv = new DataView(bin!.buffer, bin!.byteOffset, bin!.byteLength)
    const width: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
    for (const [ai, kind] of want) {
      const a = doc.accessors[ai]
      const bv = doc.bufferViews[a.bufferView]
      const w = width[a.type] ?? 1
      const stride = bv.byteStride || w * 4
      const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0)
      const cols = kind === 'mat' ? [12, 13, 14] : [...Array(w).keys()]
      for (let i = 0; i < a.count; i++) for (const k of cols) {
        const o = base + i * stride + k * 4
        bdv.setFloat32(o, bdv.getFloat32(o, true) * s, true)
      }
      if (kind === 'all') {
        if (Array.isArray(a.min)) a.min = a.min.map((v: number) => v * s)
        if (Array.isArray(a.max)) a.max = a.max.map((v: number) => v * s)
        // 乘负数会颠倒 min / max；s > 0 不会
      } else {
        if (Array.isArray(a.min)) a.min = a.min.map((v: number, k: number) => (k >= 12 && k <= 14 ? v * s : v))
        if (Array.isArray(a.max)) a.max = a.max.map((v: number, k: number) => (k >= 12 && k <= 14 ? v * s : v))
      }
    }
    for (const n of doc.nodes ?? []) {
      if (Array.isArray(n.matrix) && n.matrix.length === 16) n.matrix = n.matrix.map((v: number, k: number) => (k >= 12 && k <= 14 ? v * s : v))
      else if (Array.isArray(n.translation)) n.translation = n.translation.map((v: number) => v * s)
    }
  } else {
    // 退路：根节点上乘缩放
    const roots: number[] = doc.scenes?.[doc.scene ?? 0]?.nodes ?? []
    if (!roots.length) return null
    for (const r of roots) {
      const n = doc.nodes[r]
      if (Array.isArray(n.matrix) && n.matrix.length === 16) n.matrix = n.matrix.map((v: number, k: number) => (k < 12 && k % 4 !== 3 ? v * s : k >= 12 && k <= 14 ? v * s : v))
      else n.scale = (n.scale ?? [1, 1, 1]).map((v: number) => v * s)
    }
  }

  // 重新打包：JSON 块补空格到 4 字节对齐，BIN 块原样（长度没变）
  let json = new TextEncoder().encode(JSON.stringify(doc))
  const pad = (4 - (json.byteLength % 4)) % 4
  if (pad) { const j = new Uint8Array(json.byteLength + pad); j.set(json); j.fill(0x20, json.byteLength); json = j }
  const binChunk = bin ? (() => { const p = (4 - (bin.byteLength % 4)) % 4; const b = new Uint8Array(bin.byteLength + p); b.set(bin); return b })() : null
  const total = 12 + 8 + json.byteLength + (binChunk ? 8 + binChunk.byteLength : 0)
  const out = new Uint8Array(total)
  const odv = new DataView(out.buffer)
  odv.setUint32(0, 0x46546c67, true); odv.setUint32(4, 2, true); odv.setUint32(8, total, true)
  odv.setUint32(12, json.byteLength, true); odv.setUint32(16, 0x4e4f534a, true)
  out.set(json, 20)
  if (binChunk) {
    binStart = 20 + json.byteLength
    odv.setUint32(binStart, binChunk.byteLength, true); odv.setUint32(binStart + 4, 0x004e4942, true)
    out.set(binChunk, binStart + 8)
  }
  return out
}

/** 给 `/api/node-specs` 和三个入口的清单：模型、用途、贴图档、动作、骨架、导出去向。没配密钥返回 null */
export function model3dCatalog(configured: boolean) {
  if (!configured) return null
  return {
    models: TRIPO_MODELS.map((m) => ({
      id: m.id, label: m.label, family: m.family, description: m.description, preview: Boolean(m.preview),
      faceMin: m.faceMin ?? null, faceMax: m.faceMax, faceMaxDetailed: m.faceMaxDetailed ?? null, quadMax: m.quadMax ?? null,
      geometryDetailed: m.geometryDetailed, quad: m.quad, smartLowPoly: m.smartLowPoly, parts: m.parts,
    })),
    defaultModel: TRIPO_DEFAULT_MODEL,
    purposes: MODEL3D_PURPOSES,
    textures: TEXTURE_TIERS.map((id) => ({ id, label: TEXTURE_LABEL[id] })),
    ops: MODEL3D_OPS.map((id) => ({ id, label: OP_LABEL[id] })),
    animations: ANIMATIONS,
    maxAnimations: MAX_ANIMATIONS,
    rigTypes: RIG_TYPES,
    rigSpecs: RIG_SPECS,
    exports: MODEL3D_EXPORTS,
    views: VIEW_KEYS.map((id) => ({ id, label: VIEW_LABEL[id] })),
    pointsPerCredit: TRIPO_POINTS_PER_CREDIT,
    /** 一张生成卡一次最多几个面数、展 UV 一次最多几套、展 UV 收的等效三角面上限 */
    maxFaceVariants: MAX_FACE_VARIANTS,
    maxUvSchemes: MAX_UV_SCHEMES,
    uvMaxTriangles: UV_MAX_TRIANGLES,
    smartLowPolyFaces: SMART_LOW_POLY_FACES,
  }
}
