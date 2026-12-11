import type { VideoModel } from './types.ts'

/**
 * Seedance 家族：**按官方规格改正网关报的那几栏。**
 *
 * 起因是 2026-09-04 用户报的一条：Seedance 2.5 连了 8 张参考图、下单被「超了上限」拦住。
 * 查下来拦的不是张数，是**提示词 4844 字 > 4000**，而那个 4000 是网关
 * `/v1/videos/models` 报的。再往下查才是真问题 —— **网关把 2.0 的规格套在了 2.5 上**：
 *
 * | 栏 | 官方 2.0 系列 | 官方 2.5 | 网关报的（2.0 和 2.5 都报） |
 * |---|---|---|---|
 * | 参考图 | 1–9 张 | **1–30 张** | 9 |
 * | 参考视频 | ≤3 个，单条 2–15s，合计 ≤15s | **≤10 个，单条 2–30s，合计 ≤30s** | 3 |
 * | 参考音频 | ≤3 段，合计 ≤15s | **≤10 段，合计 ≤30s** | 3 |
 * | 时长 | 4–15s | 4–30s | 对（这一栏网关是分开报的） |
 * | 提示词字数 | 官方文档未列出 | 官方文档未列出 | 单独记录渠道声明 |
 *
 * 出处是火山方舟官方文档两份，2026-09-04 抓的：
 *   - 视频生成 API（docs 82379/2298881）「使用限制 → 图片要求 / 视频要求 / 音频要求」：
 *     「seedance 2.5 全模态参考生视频：1~30 张」「seedance 2.0 全模态参考生视频：1~9 张」；
 *     「Seedance 2.5：单个视频时长 [2, 30] s，最多传入 10 个参考视频，所有视频总时长不超过 30 s」；
 *     「Seedance 2.0 系列：单个视频时长 [2, 15] s，最多传入 3 个参考视频，所有视频总时长不超过 15 s」；
 *     音频同款两行。
 *   - Seedance 2.5 教程（docs 82379/2607688）「特色能力 → 50 个全模态参考素材输入」：
 *     「单次输入素材上限提升至 50 个（30 张图片 + 10 段视频 + 10 段音频）」。
 *
 * **为什么这份表敢盖过网关。** 平时的规矩是「能力永远从网关拉，不在代码里写死」，
 * 这儿是那条规矩的一个有判据的例外：网关对四个 seedance 版本报的是**同一组 9/3/3**，
 * 而它对时长是分版本报的（2.0 是 4–15、2.5 是 4–30）—— 也就是说那三栏不是量出来的，
 * 是家族默认值漏改。官方两份文档白纸黑字写着 2.5 是 30/10/10，我们照官方。
 *
 * **什么时候删掉这份表**：`catalog.ts` 的体检会逐条比对网关和这儿，
 * 网关哪天自己报对了就会打印一行「已对齐」，那时候把对应那条删掉。
 *
 * 三处口径（画布 Agent / 用户自带的 AI / CLI）都走 `discover()`，
 * 所以这一改是三处同时生效的，不存在只改一处的问题。
 */

/** 一条官方规格。字段名和 `VideoModel` 对齐，方便逐条比对 */
export interface SeedanceSpec {
  /** 官方模型 id 里的版本片段，我们的 id 包含它就算命中 */
  match: string
  /** 官方文档里这一族叫什么，报告和 note 里用 */
  family: string
  maxReferenceImages: number
  maxReferenceVideos: number
  maxReferenceAudios: number
  /** 参考视频 / 音频：单条最短、单条最长、每类合计上限（秒） */
  refMedia: { minSeconds: number; maxSeconds: number; totalSeconds: number }
  /** 官方允许的时长区间。只用来**剔掉**范围外的档位，从不往里加档 */
  durations: [number, number]
  /**
   * **这一族有没有「视频编辑」那件本事**（片段重拍靠它）。
   *
   * 它不是网关的一个 `mode`，所以 `modes[]` 里永远查不到 —— 官方那头是
   * 创建任务时的一个参数 `omni_reference_task_type`（`auto` / `reference` /
   * `edit` / `extend`），**默认 `auto`，模型按素材和提示词自己判**，
   * 源片走的就是普通的 `reference_video`。也就是说这件事从我们已有的
   * 「全能参考」那一档就能发出去，不需要网关开任何新东西。
   *
   * 官方文档那一栏「模型支持」只列了 Seedance 2.5，所以只有这一条是 true。
   * 2026-09-21 实拉验过两头：
   *   · 故意送 `ratio:16:9` + `duration:5` → 上游回
   *     「Seedance identified your task as video editing based on your prompt.
   *      Issues: [0] `ratio` must be `adaptive`. [1] `duration` must be -1.」
   *     —— 它自己说了判成编辑任务了，失败 `chargedPoints:null`，不扣点；
   *   · 改成 `ratio:adaptive` + `duration:-1` → completed，扣 44 点，
   *     出片 720×1280（跟着源片走）、人物姿势和水印位置逐帧对得上，只有背景换了。
   */
  videoEdit: boolean
}

/**
 * 渠道 I 的别名不是官方方舟端点，不能套上面的 9/3/3 或 30/10/10。
 *
 * 但生产库里有一条明确的上游回执：`sd7-seedance-2.0-1080p` 送 7 张图时
 * 返回「参考图最多 5 张」，而同一型号 5 张可以成功；`sd5` 也有 5 张成功
 * 记录。因此这里只登记已经被真实回执证明的**图片条数**，视频/音频条数、
 * 文件格式和字节上限仍保持 unknown，避免把官方端点的规则误套给中转渠道。
 */
export interface SeedanceChannelSpec {
  match: string
  family: string
  maxReferenceImages: number
}

/**
 * 顺序即优先级：`2-5` 必须排在 `2-0` 前面之外，两条互不重叠，
 * 但照旧按「先具体后宽」写，免得以后加 `2-0-pro` 之类时踩到。
 */
const OFFICIAL: SeedanceSpec[] = [
  {
    match: 'seedance-2-5-260628',
    family: 'Seedance 2.5',
    maxReferenceImages: 30,
    maxReferenceVideos: 10,
    maxReferenceAudios: 10,
    refMedia: { minSeconds: 2, maxSeconds: 30, totalSeconds: 30 },
    durations: [4, 30],
    videoEdit: true,
  },
  {
    match: 'seedance-2-0-',
    family: 'Seedance 2.0 系列',
    maxReferenceImages: 9,
    maxReferenceVideos: 3,
    maxReferenceAudios: 3,
    refMedia: { minSeconds: 2, maxSeconds: 15, totalSeconds: 15 },
    durations: [4, 15],
    videoEdit: false,
  },
]

const CHANNEL: SeedanceChannelSpec[] = [
  { match: 'sd5-seedance-2.0-fast', family: 'Seedance 渠道 I · 480p', maxReferenceImages: 5 },
  { match: 'sd5-seedance-2.0', family: 'Seedance 渠道 I · 720p', maxReferenceImages: 5 },
  { match: 'sd7-seedance-2.0-1080p', family: 'Seedance 渠道 I · 1080p', maxReferenceImages: 5 },
]

/**
 * 这个模型 id 对应哪条官方规格。**认的是官方 model id 的版本片段**
 * （`ark-doubao-seedance-2-5-260628` / `dreamina-seedance-2-5-260628` 都带着它）。
 *
 * 认不出来的一律返回 null，其中渠道 I 那三条（`sd5-seedance-2.0`、
 * `sd5-seedance-2.0-fast`、`sd7-seedance-2.0-1080p`）不是官方端点，
 * id 里的版本写法是 `2.0` 带点、和官方 `2-0-260128` 对不上。因此它们不走
 * 下面的官方 9/3/3 覆盖；已被真实回执证明的图片上限由 `seedanceChannel()`
 * 单独登记，视频/音频及文件参数继续保持网关原值。
 *
 * 2026-09-30 上游把海外那组 id 挪了位：`dreamina-seedance-*` 现在是 BytePlus 官方
 * （`seedance_official_overseas`，按秒计费），原来挂在这组 id 上的中转改名成
 * `c-dreamina-seedance-*`（`seedance_c`，一口价）。两组都带官方版本片段，都命中下面的表 ——
 * 中转那组在老 id 下就一直吃这份覆盖（09-18 实跑过 9 图 + 27 秒视频 + 27 秒音频），改名不改它。
 */
export function officialSeedance(id: string): SeedanceSpec | null {
  const s = id.toLowerCase()
  return OFFICIAL.find((o) => s.includes(o.match)) ?? null
}

/**
 * 这个模型能不能做「视频编辑」（片段重拍的地基）。见 `SeedanceSpec.videoEdit`。
 *
 * **认不出来的一律 false，不猜。** 判错的代价不对称：漏判是一句「换 2.5」，
 * 误判是拿一段源片当参考素材跑出一条「照着它重拍」的片子，钱照扣、接缝全错。
 */
export function supportsVideoEdit(id: string): boolean {
  return officialSeedance(id)?.videoEdit === true
}

/** 已有真实上游回执的渠道级保护；没有证据的栏位不填。 */
export function seedanceChannel(id: string): SeedanceChannelSpec | null {
  const s = id.toLowerCase()
  return CHANNEL.find((o) => s === o.match) ?? null
}

/**
 * 参考视频 / 音频的时长闸门：认得出官方规格就按官方的，认不出返回 null，
 * 由调用方落到全局默认（`assemble.ts` 的 `REF_MEDIA`）。
 */
export function seedanceRefMedia(id: string): SeedanceSpec['refMedia'] | null {
  return officialSeedance(id)?.refMedia ?? null
}

/**
 * 把官方规格盖到网关拉回来的清单上。**只覆盖参考数量并收窄时长档位，官方建议与渠道声明分开。**
 *
 * 三条自我约束：
 *   1. **只改有官方出处的栏。** 4k 就是反例：官方说 doubao-seedance-2-0-260128 支持
 *      4k（10bit），网关既没在 `resolutions` 里报、`pointRates` 里也没有 4k 那一档 ——
 *      加进去等于我们自己估价，那是本仓库明令不许的（CLAUDE.md「花钱这件事」）。所以不加。
 *   2. **时长只剔不加。** 官方区间外的档位删掉；网关少报的档位不补 ——
 *      少报最多是少一个选项，补错了是一单 400。
 *   3. **官方建议不当硬上限。** 2026-09-18 复核创建任务 API 82379/1520757：
 *      中文 ≤500 字 / 英文 ≤1000 词是建议，未声明硬字数上限。
 *      渠道目录的 4000 单独保留为 channelPromptMax，不冒充官方限制。
 *      不自动截断；generic 400 不能唯一归因于提示词长度。
 */
export function applyOfficialSeedance(models: VideoModel[]): VideoModel[] {
  return models.map((m) => {
    const o = officialSeedance(m.id)
    if (!o) return m
    const [lo, hi] = o.durations
    const durations = m.durations.filter((d) => d >= lo && d <= hi)
    return {
      ...m,
      maxReferenceImages: o.maxReferenceImages,
      maxReferenceVideos: o.maxReferenceVideos,
      maxReferenceAudios: o.maxReferenceAudios,
      durations: durations.length ? durations : m.durations,
      channelPromptMax: m.channelPromptMax ?? m.maxPromptLength,
      maxPromptLength: undefined,
      minPromptLength: undefined,
    }
  })
}

/**
 * 把渠道 I 已确认的图片条数写回模型清单。
 * 这一步与官方覆盖分开，避免 `applyOfficialSeedance` 把非官方中转误认为方舟官方。
 */
export function applySeedanceChannel(models: VideoModel[]): VideoModel[] {
  return models.map((m) => {
    const c = seedanceChannel(m.id)
    if (!c) return m
    return { ...m, maxReferenceImages: c.maxReferenceImages }
  })
}

/** 网关和官方对不上的地方，逐条说出来。给 `catalog.ts` 那份体检报告用 */
export function seedanceDrift(m: VideoModel): string[] {
  const o = officialSeedance(m.id)
  if (!o) return []
  const out: string[] = []
  const cmp = (label: string, got: unknown, want: unknown) => {
    if (got !== want) out.push(`${label} 报 ${String(got)}，官方 ${o.family} 是 ${String(want)}（已按官方盖掉）`)
  }
  cmp('maxReferenceImages', m.maxReferenceImages, o.maxReferenceImages)
  cmp('maxReferenceVideos', m.maxReferenceVideos, o.maxReferenceVideos)
  cmp('maxReferenceAudios', m.maxReferenceAudios, o.maxReferenceAudios)

  const bad = m.durations.filter((d) => d < o.durations[0] || d > o.durations[1])
  if (bad.length) out.push(`durations 多出 ${bad.join('/')} 秒，官方是 ${o.durations[0]}–${o.durations[1]} 秒（已剔掉）`)
  return out
}
