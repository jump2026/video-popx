/**
 * Tripo 3D 的静态清单和价目表：几何模型、贴图档、骨架、动作、导出格式、每单几积分。
 *
 * 单独一个文件、**一个 import 都没有**，是因为 `domain/nodeTypes.ts` 要读这几份（下拉选项、校验），
 * 而 nodeTypes 被半个服务端引用；直接引 `tripo.ts` 会顺着 `client.ts` 绕出一圈循环依赖。
 * 数全是 2026-10-26 读 Tripo 文档（模型与版本 / 定价 / 各接口参数表）抄的，Tripo 没有发现接口可拉。
 */

/** 用户拍的价（2026-10-26）：1 积分 = 1 点。成本 1 积分 ¥0.07、1 点进货 ¥0.0999，毛利约 30% */
export const TRIPO_POINTS_PER_CREDIT = 1

// ---------------------------------------------------------------- 上游清单（文档里写死的那几份，Tripo 没有发现接口）

export type Model3dFamily = 'H' | 'P'

export interface Model3dModel {
  id: string
  label: string
  family: Model3dFamily
  description: string
  preview?: true
  /** 三角面上限：标准 / 超清几何（H 系列才有超清） */
  faceMax: number
  faceMaxDetailed?: number
  /** 下限只有 P 系列报（P1 50、P2 48） */
  faceMin?: number
  quadMax?: number
  /**
   * P 系列自己的生成底价（不要贴图那一档，积分），贴图档往上叠的跟 H 系一样。H 系不写，走 model3dCredits 里那套。
   * 出处：Tripo 控制台价目（tiers.gen_p：「P2, any input 100–110」「P1 Text to 3D 30–40」「P1 Image/Multiview 40–50」）
   * 和文档 P2 那条更新（「100 without texture; standard / detailed / extreme = 110 / 120 / 130 (same texture add-ons as P1)」）。
   * 10-27 之前没有这一格，P 系按 H 系报价：P1 多视图报 30 实扣 50、P2 报 35 实扣 110（10-28 用户的 AI 实测报上来的）。
   * P2 开四边面不加价（同一位用户 P2 四边面多视图、P2 三角面图生都扣 110）
   */
  credits?: { text: number; image: number }
  /** 这些开关文档写着「仅 v3.0 及以上 / 仅 P2」，不支持的送了上游回 1004 */
  geometryDetailed: boolean
  quad: boolean
  smartLowPoly: boolean
  parts: boolean
}

/**
 * 几何模型。顺序就是下拉的顺序；第一条是默认（文档：新项目用默认版本、生产环境锁版本号，所以 id 一律带日期）。
 * H2.5 不列：文档自己标的是「历史项目兼容」。
 */
export const TRIPO_MODELS: Model3dModel[] = [
  { id: 'v3.1-20260211', label: 'Tripo H3.1', family: 'H', description: '最新高精度，角色道具通用', faceMax: 1_500_000, faceMaxDetailed: 2_000_000, quadMax: 150_000, geometryDetailed: true, quad: true, smartLowPoly: true, parts: true },
  { id: 'v3.0-20250812', label: 'Tripo H3.0', family: 'H', description: '上一代稳定版', faceMax: 1_000_000, faceMaxDetailed: 2_000_000, quadMax: 150_000, geometryDetailed: true, quad: true, smartLowPoly: true, parts: true },
  { id: 'P1-20260311', label: 'Tripo P1', family: 'P', description: '低面数、拓扑干净，适合游戏和移动端', faceMin: 50, faceMax: 20_000, credits: { text: 30, image: 40 }, geometryDetailed: false, quad: false, smartLowPoly: false, parts: false },
  { id: 'P2-20260801', label: 'Tripo P2', family: 'P', description: '原生四边面，适合游戏角色和硬表面', preview: true, faceMin: 48, faceMax: 50_000, quadMax: 25_000, credits: { text: 100, image: 100 }, geometryDetailed: false, quad: true, smartLowPoly: false, parts: false },
]
export const TRIPO_DEFAULT_MODEL = TRIPO_MODELS[0]!.id

/** 开了智能低模，面数区间跟模型版本无关（文档面数表最后一行） */
export const SMART_LOW_POLY_FACES = { tri: [500, 20_000], quad: [500, 10_000] } as const

/**
 * 贴图模型。生成接口（texture_version）和贴图接口（model）都显式送它：不送的话 Tripo 按几何版本推成 v3.0，
 * 而「去光照」（delight，默认开）只有 v3.5 认。10-28 一位用户报「光影烘进贴图、卡通渲染没法用」，就是一直走的 v3.0。
 * 同一张图实测（.cache/tripo-issues-2026-10-28）：v3.0 的底色贴图每块都带褶皱阴影的深浅渐变，v3.5 + delight 基本是平的纯色；两单都是 30 积分
 */
export const TRIPO_TEXTURE_MODEL = 'v3.5-20260815'

/** 贴图档：none 是 `texture:false`，其余是 `texture_quality`。fast（v3.5 才有，同 standard 的价、细节少）不露 */
export const TEXTURE_TIERS = ['none', 'standard', 'detailed', 'extreme'] as const
export type TextureTier = (typeof TEXTURE_TIERS)[number]

/** 绑骨用 v3.0：文档写它是人形推荐版本、其他骨架同 v2.5，且「默认版本没变，要显式指定」 */
export const TRIPO_RIG_MODEL = 'v3.0-20260909'
export const RIG_TYPES = ['biped', 'quadruped', 'hexapod', 'octopod', 'avian', 'serpentine', 'aquatic', 'others'] as const
export const RIG_SPECS = ['tripo', 'mixamo', 'unity', 'unreal', 'actorcore', 'vrm'] as const

/**
 * 动作预设（rig v2.5 / v3.0 那一份，全量）。v1.0 那 90 多条只认 v1.0 绑出来的骨，我们绑骨用 v3.0，所以不列。
 * `rig` 是这条动作要的骨架；不对口的上游会拒，前端按卡上的骨架类型筛。
 */
/**
 * 预设动作。`move` = 带位移的移动类（走 / 跑 / 各种爬行）：进游戏、进导演台都要原地播放（Tripo：animate_in_place），
 * 位移交给角色控制器或导演台的走位；只有要「动作自己带着人往前走」（根运动）才关。
 * 一次重定向最多 5 个、出**一个** GLB、里面每个动作一段（10-27 实测：idle + walk 一单 20 积分，回一个文件两段）
 */
export const ANIMATIONS: { id: string; label: string; rig: (typeof RIG_TYPES)[number]; move?: true }[] = [
  { id: 'preset:idle', label: '待命', rig: 'biped' },
  { id: 'preset:walk', label: '走路', rig: 'biped', move: true },
  { id: 'preset:run', label: '跑步', rig: 'biped', move: true },
  { id: 'preset:jump', label: '跳跃', rig: 'biped' },
  { id: 'preset:turn', label: '转身', rig: 'biped' },
  { id: 'preset:slash', label: '挥砍', rig: 'biped' },
  { id: 'preset:shoot', label: '射击', rig: 'biped' },
  { id: 'preset:hurt', label: '受伤', rig: 'biped' },
  { id: 'preset:fall', label: '摔倒', rig: 'biped' },
  { id: 'preset:climb', label: '攀爬', rig: 'biped' },
  { id: 'preset:dive', label: '潜水', rig: 'biped' },
  { id: 'preset:quadruped:walk', label: '四足走', rig: 'quadruped', move: true },
  { id: 'preset:hexapod:walk', label: '六足走', rig: 'hexapod', move: true },
  { id: 'preset:octopod:walk', label: '八足走', rig: 'octopod', move: true },
  { id: 'preset:serpentine:march', label: '蛇行', rig: 'serpentine', move: true },
  { id: 'preset:aquatic:march', label: '游动', rig: 'aquatic', move: true },
]
/** 一次重定向最多套几个动作（Tripo 文档：animations 数组上限 5） */
export const MAX_ANIMATIONS = 5

/** `/models/convert` 的目标格式。GLB 不在里面 —— 它是生成的原生产出，下载就是，不用转 */
export const CONVERT_FORMATS = ['FBX', 'OBJ', 'USDZ', 'STL', '3MF', 'GLTF'] as const

// ---------------------------------------------------------------- 价目表（文档「定价」页，2026-10-26）

export interface CreditInput {
  op: string
  /** 生成用的几何模型 id：P 系列有自己的底价（Model3dModel.credits），不给按 H 系算 */
  model?: string
  /** 生成那一档：text / image / multiview */
  source?: 'text' | 'image' | 'multiview'
  texture?: TextureTier
  geometryDetailed?: boolean
  quad?: boolean
  smartLowPoly?: boolean
  parts?: boolean
  /** decimate 用哪个版本（v3.0 / v1.0） */
  decimateModel?: string
  completionMode?: string
  /** convert 传了任一非默认的高级参数就是 10，否则 5 */
  convertAdvanced?: boolean
  /** animate 一次套几个动作（每个 10，10-27 实测两个 20） */
  animations?: number
}

/**
 * 一单多少积分。**报价用，不是账**：实扣以任务回的 `credits_consumed` 为准。
 * 附加项是叠加的（文档原话「叠加在基础积分上」）；PBR 价目表没单列，按包含在贴图里算。
 */
export function model3dCredits(c: CreditInput): number {
  if (c.op === 'generate') {
    const textured = c.texture !== 'none'
    const textureAdd = c.texture === 'detailed' ? 10 : c.texture === 'extreme' ? 20 : 0
    // P 系列：底价按模型、贴图档照样往上叠；四边面不加价，别的附加项 P 系列没有（planModel3d 已经关掉了）
    const p = TRIPO_MODELS.find((m) => m.id === c.model)?.credits
    if (p) return (c.source === 'text' ? p.text : p.image) + (textured ? 10 : 0) + textureAdd
    const baseCredits = c.source === 'text' ? (textured ? 20 : 10) : (textured ? 30 : 20)
    return baseCredits
      + textureAdd
      + (c.geometryDetailed ? 20 : 0)
      + (c.quad ? 5 : 0)
      + (c.smartLowPoly ? 10 : 0)
      + (c.parts ? 20 : 0)
  }
  if (c.op === 'texture') return c.texture === 'detailed' ? 20 : c.texture === 'extreme' ? 30 : 10
  if (c.op === 'rig') return 25
  if (c.op === 'animate') return 10 * Math.max(1, c.animations ?? 1)
  if (c.op === 'decimate') return c.decimateModel === 'v1.0' ? 10 : c.quad ? 40 : 35
  if (c.op === 'segment') return 40
  if (c.op === 'complete') return c.completionMode === 'quick_cap' ? 30 : 50
  if (c.op === 'uv') return 20
  if (c.op === 'convert') return c.convertAdvanced ? 10 : 5
  return 0
}
