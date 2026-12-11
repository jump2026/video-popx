/** PopX 生成网关的类型定义。字段以 models 发现接口实时返回为准，此处只描述我们依赖的部分。 */

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed'

/**
 * 视频生成模式。
 *
 * **`'edit'` 保留但我们目前不主动下这种单** —— 网关有这一档（拿上一单的 `sourceJobId`
 * 当底子改），模型也会在 `modes[]` 里自报，所以类型里得认得它，否则解析模型能力时会漏。
 * 2026-08-21 之前画布的「视频编辑」走的就是它；那一档整体换成了
 * `videoEdit2video`（1 图 + 1 片、都当参考素材送），于是 `edit` 在产品里没有入口了。
 * 这是想过之后留下的能力净减少，不是漏了 —— 要接回来的话，缺的是一个「拿哪一单当底子」
 * 的选择界面，而不是这一行。
 */
export type VideoMode = 'text' | 'first_frame' | 'first_last_frame' | 'references' | 'extend' | 'edit'

export interface ImageParameterOption {
  value: string | number | boolean
  label?: string
  aspectRatio?: string
  experimental?: boolean
}

/** 上游图片模型自报的一格参数。具体值域永远以每个模型的实时目录为准。 */
export interface ImageParameterSchema {
  type?: 'select' | 'range' | 'number' | 'boolean' | string
  label?: string
  default?: unknown
  options?: ImageParameterOption[]
  min?: number
  max?: number
  step?: number
  /** 只有这些图片渠道协议收这格；没有就是所有协议都收。 */
  channelProtocols?: string[]
  allowCustom?: boolean
  constraints?: {
    multipleOf?: number
    maxDimension?: number
    minPixels?: number
    maxPixels?: number
    maxAspectRatio?: number
  }
  editOnly?: boolean
  /** 只有另一格命中这些值时才显示/发送，例如压缩率只适用于 JPEG/WebP。 */
  visibleWhen?: Record<string, Array<string | number | boolean>>
}

export interface SourceAvailability {
  /** 选择许可独立于运行确认；只有源站明确布尔 true 才放宽未验证项。 */
  selectable?: boolean
  /** null means the source has not observed a healthy route yet. */
  available?: boolean | null
  declaredAvailable?: boolean
  availability?: { status: 'available' | 'unknown' | 'temporarily_unavailable'; reason: string | null; observedAt?: number | null; retryAt: number | null; verifiedAt?: number | null; validUntil?: number | null }
}
export interface ImageModel extends SourceAvailability {
  /** 公开渠道显示名，仅用于标签；不包含内部渠道 ID，不参与路由。 */
  channelLabel?: string
  /** 源站目录不等同于直连供应商目录，不能按同名模型推断参数或价格。 */
  viaSource?: boolean
  sourcePriceLabel?: string
  pointsPerRun?: number
  pointsBySize?: Record<string, number> | null
  maxAttachments?: number | null
  maxPromptLength?: number | null
  minPromptLength?: number | null
  limits?: import('./limits.ts').MediaLimits
  channels?: ImageChannel[]
  id: string
  label: string
  provider: string
  attachmentKinds: string[]
  parameters: Record<string, ImageParameterSchema | undefined>
  /**
   * 一次任务固定返回几张。新目录优先直接报这个值；老 MJ / NIJI 目录没有这栏，
   * 兼容判据集中在 `imageResultCount`，前端不能再按模型 id 各猜一遍。
   */
  resultCount?: number
  /** 部分网关版本使用过的兼容字段。 */
  outputCount?: number
  imagesPerTask?: number
}

/** 图片卡能显式保存、并按所选模型目录校验后送给网关的专属参数。 */
export interface ImageExtraParams {
  /** 低/标准/高画质；生成层再翻译成模型 schema 的 quality。 */
  renderQuality?: 'low' | 'medium' | 'high'
  /** 模型实时目录声明的组图上限；生成层翻译成 sequentialImageGeneration + maxImages。 */
  imageCount?: number
  background?: 'auto' | 'opaque' | 'transparent'
  outputFormat?: 'png' | 'jpeg' | 'webp'
  outputCompression?: number
  inputFidelity?: 'low' | 'high'
  watermark?: boolean
  speedMode?: string
  hd?: boolean
  stylize?: number
  chaos?: number
  seed?: number
  style?: string
  draft?: boolean
  referenceMode?: string
  webSearch?: boolean
}

/**
 * 一个预置 LoRA 版本（`VideoModel.loraVariants` 的元素）。
 *
 * `resolution` 是这条版本的**默认**清晰度，`resolutions` 是它**收得下**的全集 ——
 * 两栏都要读：只读前者会把 `8step-v1.0-544p` 的 768p 能力藏掉，
 * 只读后者则不知道省略 resolution 时会落到哪一档。
 * `denoiseSteps` 是上游附的说明（4 或 8），我们不送、也不让用户改。
 */
export interface LoraVariant {
  id: string
  label: string
  resolution: string
  resolutions: string[]
  denoiseSteps?: number
}

export interface VideoModel extends SourceAvailability {
  /** 源站对每档明确返回的总报价；不能用其它时长或分辨率推算。 */
  sourcePrices?: { billingType: string | null; durations: { durationSeconds: number; resolutions: Record<string, number | null> }[] }
  generationCapabilities?: import('../source/video-capabilities.ts').VideoGenerationCapabilities
  generationCapabilitiesStatus?: 'valid' | 'missing' | 'invalid'
  /** 公开渠道显示名，仅用于标签；不包含内部渠道 ID，不参与路由。 */
  channelLabel?: string
  viaSource?: boolean
  sourcePriceLabel?: string
  /** Source's five-second reference quote; never extrapolate to another duration. */
  pointsFor5s?: number | null
  parameters?: Record<string, unknown>
  limits?: import('./limits.ts').MediaLimits
  id: string
  label: string
  provider: string
  /**
   * 计费口径，网关自己报，不要在代码里按模型名猜。
   * `per_second` → 看 pointRate；`fixed` → 看 fixedPoints，跟时长无关。
   */
  billingType?: 'per_second' | 'fixed'
  /** 每秒点数。按条计费的模型这里是 null —— 所以永远不能直接乘 */
  pointRate: number | null
  /** 一条多少点，只有 billingType 是 fixed 才有值 */
  fixedPoints?: number | null
  /**
   * **按清晰度分档的一口价**，跟 `pointRates` 是同一件事在 `fixed` 那一侧的落法。
   *
   * 2026-09-04 实拉：四条 `dreamina-seedance-*` 报它，其中三条各档同价、
   * 只有 `dreamina-seedance-2-0-260128` 有差 —— 480p/720p 都是 152，
   * **1080p 是 167**，而扁平的 `fixedPoints` 报 152，选 1080p 时低报 9.9%。
   *
   * 这一栏是**上游先加、我们后读**的第三次了（前两次是 `pointRates` 和图片的分档），
   * 三次都由 `check-catalog.ts` 事前报出来。两张表和取值规矩完全照 `pointRates`：
   * 拿不准按贵的算，命中了就用命中的。
   */
  fixedPointRates?: {
    withVideoInput?: Record<string, number>
    withoutVideoInput?: Record<string, number>
  } | null
  /**
   * **按清晰度分档的每秒单价**，比上面那个扁平的 `pointRate` 细一层。
   *
   * 2026-09-01 实拉：seedance 那七条都报它，扁平的 `pointRate` 等于
   * `withoutVideoInput['720p']` —— 也就是**中间那一档**。只读扁平那栏的话，
   * 用户挑 1080p 时我们低报一大截（seedance 2.5：报 17，实收 31，少报 82%；
   * seedance 2 Pro：报 12，实收 28，少报 133%）。
   *
   * 两张表：`withVideoInput` 是有视频输入时的价（便宜），`withoutVideoInput` 贵。
   * 拿不准是哪一种时按贵的算 —— `videoPoints` 那条「宁可多算不可少算」在这儿的落法。
   */
  pointRates?: {
    withVideoInput?: Record<string, number>
    withoutVideoInput?: Record<string, number>
  } | null
  modes: VideoMode[]
  durations: number[]
  aspectRatios: string[]
  resolutions: string[]
  /**
   * 采样步数的合法档位。**只有本地部署的模型才有这一栏**（MiniMax-H3 报 4–48 的整数列表，
   * 其余模型这个键根本不出现），所以它是 optional：没有就一个字段都不送。
   * 形状和 `durations` 一样是「可用值的全集」，对齐方式因此也一样（`nearest`）。
   */
  inferenceSteps?: number[]
  /**
   * 预置的 LoRA 版本。**只有 MiniMax-H3-Fast 报**（2026-09-22 实拉 5 条），
   * 别的模型这个键根本不出现，所以是 optional：没有就一个字段都不送。
   *
   * 和 `inferenceSteps` 是**两件事，别合并**：那一栏是「让调用方自己填步数」，
   * 而这一栏上游明说了「采样参数固定，不接受自定义推理步数或 LoRA 路径」——
   * 只能从这几个预置 id 里挑一个，`denoiseSteps` 是它自带的说明，不是可填项。
   *
   * **五条同价**（都是 0.5 点/秒），所以选哪个不影响报价，纯粹是画质/速度取向。
   * 坑在 `resolutions`：只有 `8step-v1.0-544p` 收 544p 和 768p 两档、默认 544p，
   * 其余四条**只收 768p**。所以清晰度不是模型的属性、是模型 × 版本的属性 ——
   * 跟图片那边「清晰度是模型 × 渠道的属性」是同一个形状（见 ImageChannel.imageSizes）。
   */
  loraVariants?: LoraVariant[]
  /** 随机种子的合法闭区间；只有 capabilities.seed=true 的模型会返回。 */
  seedRange?: { min: number; max: number }
  /** 提示词字数上限。网关按模型报（H3 7000 / H3 2K 5000 / 其余 4000），超了是 400，下单前就该拦 */
  maxPromptLength?: number
  /** 渠道目录声明，仅作提示，不作为官方模型硬限制。 */
  channelPromptMax?: number
  /**
   * 提示词字数**下限**。上限那条的镜像，只是报的模型少得多 ——
   * 2026-09-01 实拉：23 个视频模型里只有 omni 那四条报（都是 8），其余不报。
   * 不报就是不设限，那一栏 undefined，什么都不判。
   */
  minPromptLength?: number
  /** 源站 null 表示不设数量上限；0 才表示明确禁止。 */
  maxReferenceImages: number | null
  maxReferenceVideos: number | null
  maxReferenceAudios: number | null
  defaults: {
    durationSeconds?: number
    aspectRatio?: string
    resolution?: string
    generateAudio?: boolean
    numInferenceSteps?: number
    /** 省略 loraVariant 时落到哪一条（H3-Fast 是 `8step-v1.0-768p`）。 */
    loraVariant?: string
    watermark?: boolean
    webSearch?: boolean
  }
  capabilities: {
    autoDuration?: boolean
    generateAudio?: boolean
    /**
     * 原生音频**始终开着**，而且不接受开关（H3：「任何模式都不得传 generateAudio」）。
     *
     * 它和 `generateAudio: false` 同时出现，看着像矛盾，其实说的是两件事：
     * 「没有这个开关」和「没有声音」。我们以前只读前者，于是对着一个条条带立体声的模型
     * 喊「不生成同期声，台词需要后期配音」—— 用户会照这句话去安排一件不存在的后期。
     */
    nativeAudio?: boolean
    watermark?: boolean
    webSearch?: boolean
    negativePrompt?: boolean
    referenceUrls?: boolean
    supports4k?: boolean
    /** 是否接受视频生成的 seed 参数。取值域看同级 seedRange。 */
    seed?: boolean
  }
}

export interface ImageChannel {
  pointsBySize?: Record<string, number>
  xaiPricing?: { usdCnyRate: number; markup: number; inputImageUsd: number; outputUsd: Record<string, Record<string, number>> }
  id: string
  label: string
  models: string[]
  /** 同一模型在不同渠道点数可能差数倍，所以永远以任务返回的实际扣点为准 */
  modelPoints: Record<string, number>
  /**
   * 同一条 MJ / NIJI 渠道按生成速度分价。`modelPoints` 只是默认速度的兼容价；
   * 用户显式选 Fast 时必须读这里，否则确认框会继续报 Relax 的价格。
   */
  pointsBySpeed?: Record<string, number>
  /** 开启原生高清后的速度分价；没有命中时按这张表最贵的一档保守估价。 */
  hdPointsBySpeed?: Record<string, number>
  speedModes?: string[]
  defaultSpeedMode?: string
  billingUnit?: string
  weight: number
  available: boolean
  status: string
  /**
   * **这条渠道自己给得出哪几档清晰度 / 哪几个画幅。空数组 = 它不设限，看模型。**
   *
   * 2026-08-13 网关开始报这两栏，而它们正好解释了这个产品里最贵的一桩糊涂账：
   * 渠道Y 报的是 `imageSizes: ["1K"]` —— 请 2K、请 4K，回来的都是 1376×768（1.06 MP）。
   * 库里 82 条 4K 请求、24 条 2K 请求，**中位数全是 1.06 MP**，一条都没例外。
   * 在这之前我们只能从这 106 条记录里**事后**学出来（`effectiveQuality`），
   * 也就是说前 106 张是学费。现在它是**下单前就读得到的声明**。
   *
   * 「清晰度不是模型的属性，是模型 × 渠道的属性」这句话原来写在 nodeTypes.ts 的注释里，
   * 现在有了它的数据形态。所以：面板列哪几档、auto 路由挑哪条渠道，都要先过这两栏。
   */
  aspectRatios?: string[]
  imageSizes?: string[]
  outputFormats?: string[]
  backgrounds?: string[]
  /** 是否支持继续编辑；不等于参考图能力，MJ URL 提示可以只支持后者。 */
  supportsEdits?: boolean
  /** 独立参考图能力（上传后由网关转 URL）；旧渠道可能没有此字段。 */
  supportsReferenceImages?: boolean
  /** 渠道整体在线时仍可能禁用其中一部分模型。 */
  disabledModels?: string[]
  /** Legnext 才有；普通图片渠道不能接 operation。 */
  supportsAdvancedOperations?: boolean
  /** 走哪套上游协议（`gemini-native` / `openai-images`）。只用来解释现象，不参与判断 */
  protocol?: string
}

/** 任务的计费快照。视频用 billing，图片用 pricing，字段名不同但语义一致。 */
/**
 * 三类任务在网关上的路径段：图 `/v1/images`、片 `/v1/videos`、声 `/v1/audio`。
 * 最后一个是**单数**，上游就这么写的（2026-09-21 实拉：`/v1/audios/*` 一律 404）。
 */
/** `models3d` 是 Tripo 那一路（gateway/tripo.ts），不走网关的 /v1/<kind>/jobs */
export type JobKind = 'images' | 'videos' | 'audio' | 'models3d'

/**
 * 音频模型（`GET /v1/audio/models`，2026-09-21 实拉 4 条，`default` 是 music-3.0）。
 *
 * 两种计费，看 `billingType`：
 *   · `fixed`          一口价，看 `fixedPoints`（music-3.0 / music-cover 各 11 点，跟时长无关）；
 *   · `per_character`  按字，`pointRate` 25（turbo）/ 40（hd），`minPoints` 0.1、上限就是 `fixedPoints` 11。
 *   · `per_duration`   按生成时长（seed-audio-1.0，10-24 接）：`pointsPerMinute` 12，下单冻结 `fixedPoints` 24（最长 120 秒），
 *     成功后按原始时长结算、最低 0.001。**`fixedPoints` 在这一档是冻结额 / 上限，不是一口价** —— 判计费方式先看 billingType。
 *     **`pointRate` 的单位上游没说**：实测 2 个汉字（回包 usageCharacters 4）收 0.1 = minPoints，
 *     一次探不出单位。所以事前只报区间（`pricing.minPoints–maxPoints`），实扣以 `chargedPoints` 为准。
 *
 * `modes`：music-3.0 是 instrumental / lyrics / auto-lyrics，music-cover 只有 cover，speech 两条只有 speech。
 * `formatPolicy`：音乐 `mp3`、语音 `speech`（是策略名不是扩展名，落盘照样 sniff）。
 */
export interface AudioModel extends SourceAvailability {
  /** 公开渠道显示名，仅用于标签；不包含内部渠道 ID，不参与路由。 */
  channelLabel?: string
  viaSource?: boolean
  sourcePriceLabel?: string
  parameters?: Record<string, unknown>
  id: string
  label: string
  provider: string
  billingType?: 'fixed' | 'per_character' | 'per_duration'
  /** per_duration（seed-audio）：每分钟多少点、下单先冻结多少（= 最多扣这么多） */
  pointsPerMinute?: number | null
  /** 能力发现那一项（discoverAudio 拼上去的；拉不到就没有） */
  capabilities?: AudioCapability
  pointRate?: number | null
  fixedPoints?: number | null
  minPoints?: number | null
  maxPromptLength?: number | null
  durationSeconds?: number | null
  formatPolicy?: string
  modes: string[]
  available?: boolean
  pricing?: { minPoints?: number; maxPoints?: number; billingType?: string; pointRate?: number }
}

/**
 * `GET /v1/audio/voices`：303 条系统音色，`type` 全是 `system`。
 * **只有这四栏**：没有语种 / 性别 / 年龄 / 试听地址（上游没给），
 * `?model=` `?type=` `?page=` 一律不认（回的都是同一份 303 条）。`description` 是数组，多数为空。
 */
export interface AudioVoice {
  id: string
  name: string
  description: string[]
  type: string
}

/**
 * `POST /v1/audio/jobs`（**JSON**，不是 multipart）。2026-09-21 用缺字段的体探出来的形状：
 *   · 语音：`text` + `voiceId`。缺 text 回 400 `invalid_parameter`；
 *     voiceId 不存在上游**照收**（202），跑完才 failed —— 所以 voiceId 得在我们这边先对清单。
 *   · 音乐：`mode` + `prompt`（+ `lyrics`）。空体 / 缺 prompt / mode 写错都是 400。
 *   · music-cover：两步翻唱，前置接口返回的 id 放 `coverPreprocessId`（网关文档 §6、能力发现里标 required）。
 *     10-24 之前送的是 `cover_feature_id`（MiniMax 官方名）—— 网关不认这个键、静默丢掉，于是必填的那格等于没传，
 *     线上唯一一单翻唱（09-22）回的正是 400「Invalid music parameters」。
 *   · seed-audio-1.0（豆包音频生成，10-24 接）：`prompt` + 最多 3 条 `references`，每条 `{ audio_data }`
 *     （纯 base64，不带 data: 前缀）/ `{ audio_url }` / `{ speaker }` / `{ referenceId }` 四选一；
 *     `audio_config` 管格式、采样率、语速 / 音量 / 音调。10-24 实下单验过：纯文生 4.58 秒扣 0.916、
 *     带一段 5.4 秒真人参考出 4.4 秒扣 0.88（12 点/分钟按原始时长），拿没人声的正弦音当参考 6 秒就 failed、不扣。
 *     回包里每条参考换成一个 `referenceId`，同一段再用只交 id 就行（我们现在每次都送原文件，没用这条）。
 *
 * **翻唱那条另有一道前置（2026-09-22 实拉验过，`scripts/probe-cover-preprocess.ts`）：**
 *   `POST /v1/audio/cover-preprocess`，**multipart**，字段名就叫 `audio` → **202**：
 *     `{ id, status:'running', lyrics:'', durationSeconds:null, createdAt, expiresAt, error:'' }`
 *   `GET /v1/audio/cover-preprocess/{id}` 轮询同一个形状，`status` 走到 `failed` / （成功档未验）。
 *   拿一段 12 秒纯正弦（无人声）试的，回的是 `failed` + `error:"Cover preprocessing failed. Please upload again."`
 *   —— 接口通、字段名对，**只是没词可提**；成功档回包里 `lyrics` / `durationSeconds` 长什么样还没见过。
 *   `expiresAt`：running 那一刻是 createdAt **+6 分钟**（这一档在等上传方接着用），
 *   落到终态改成 createdAt **+24 小时**（文档说的「特征有效期 24 小时」是后面这个）。
 *   **这一步不建音频任务、不单独收费**，但文档要求账户至少有 11 点可用余额。
 *   建任务时 id 放 `coverPreprocessId`（见上）。
 * 回包 `parameters` 里能看到全部默认值：speed 1 / vol 1 / pitch 0 / emotion calm / mp3 32k 128kbps。
 * 多余的键上游不拒（`voice` 这种不认的键被静默忽略），所以别指望它替我们校验。
 */
export interface CreateAudioInput {
  clientToken?: string
  model: string
  text?: string
  voiceId?: string
  speed?: number
  vol?: number
  pitch?: number
  emotion?: string
  prompt?: string
  mode?: string
  lyrics?: string
  coverPreprocessId?: string
  /** seed-audio：参考音频，每条四选一（我们只用 audio_data） */
  references?: { audio_data?: string; audio_url?: string; speaker?: string; referenceId?: string }[]
  /** seed-audio：格式 / 采样率 / 语速 / 音量 / 音调，取值域看能力发现的 audio_config */
  audio_config?: { format?: string; sample_rate?: number; speech_rate?: number; loudness_rate?: number; pitch_rate?: number }
}

/**
 * `GET /v1/audio/capabilities` 里一个模型那一项（2026-10-24 实拉）。只列我们读的几栏：
 * 参考音频的条数 / 大小 / 时长上限，和 audio_config 各格的取值域。界面上的上限、下单前的拦截都按它，不写死。
 */
export interface AudioCapability {
  id: string
  input?: {
    references?: { maxItems?: number; maxBytes?: number; maxDurationSeconds?: number; sources?: string[] }
    audio_config?: {
      format?: { enum?: string[]; default?: string }
      sample_rate?: { byFormat?: Record<string, number[]>; default?: number }
      speech_rate?: { min?: number; max?: number; default?: number }
      loudness_rate?: { min?: number; max?: number; default?: number }
      pitch_rate?: { min?: number; max?: number; default?: number }
    }
  }
  billing?: { type?: string; pointsPerMinute?: number; reservedPoints?: number; minimumPoints?: number }
}

export interface CoverPreprocess {
  id: string
  status: string
  lyrics?: string
  durationSeconds?: number | null
  error?: string
}

export interface Billing {
  pointRate?: number
  reservedPoints?: number
  reservedDurationSeconds?: number
  actualDurationSeconds?: number
  chargedPoints?: number
  provisional?: boolean
  minPoints?: number
  maxPoints?: number
}

/**
 * 回包里的渠道路由记录。**它是个对象，不是一个渠道名。**
 *
 * ```json
 * {"requested":"gemini_y","mode":"pinned","selected":"gemini_y",
 *  "attempts":[{"channelId":"gemini_y","outcome":"completed","elapsedMs":38184}]}
 * ```
 *
 * `selected` 是**真正服务这一单的那条**。指名下单（`mode:"pinned"`）时它等于
 * requested；交给网关 auto 路由时才见分晓，而那时候「哪条渠道给了什么」
 * 只有按它来算才成立。2026-08-11 实测：pinned 是真生效的，
 * 渠道Y 出图实扣 2 点、渠道C 同样受理但 131.8 秒后失败实扣 0。
 */
export interface JobRouting {
  requested?: string
  mode?: string
  selected?: string
  attempts?: { channelId?: string; outcome?: string; elapsedMs?: number }[]
}

/**
 * 图片任务的一张候选。Midjourney / NIJI 一次任务会返回四张，
 * 它们共享同一个 job、同一笔计费，不能拆成四条 artifact 或四次 variant。
 */
export interface ImageJobResult {
  index: number
  imageUrl: string
  /** 上游明确提供的存储副本地址；不能自行拼下载路径。 */
  fallbackUrl?: string
  backupStatus?: string
  mimeType: string
  width: number
  height: number
  size: string
  availableActions: string[]
  actionable: boolean
  storageState: 'local' | 'remote'
}

export type ImageOperationId =
  | 'diffusion' | 'upscale' | 'variation' | 'reroll' | 'blend' | 'describe' | 'shorten'
  | 'pan' | 'outpaint' | 'inpaint' | 'remix' | 'edit' | 'upload-paint' | 'retexture'
  | 'remove-background' | 'enhance' | 'enhance-upscale' | 'layer-separation'

export interface ImageOperationParameter {
  type: 'enum' | 'number' | 'string' | string
  values?: Array<string | number | boolean>
  default?: string | number | boolean
  min?: number
  max?: number
  required?: boolean
}

/** Legnext 的图片操作清单。价格、可用性和参数表均由上游实时下发。 */
export interface ImageOperation {
  id: ImageOperationId
  label: string
  resultType: 'image' | 'text'
  points: number
  source: 'none' | 'image' | 'job'
  promptRequired: boolean
  attachments: { min: number; max: number } | null
  mask: boolean
  maskOptional: boolean
  canvas: boolean
  parameters: Record<string, ImageOperationParameter>
  enabled: boolean
  disabledReason?: string
  attachmentsAvailable?: boolean
  maskUploadAvailable?: boolean
}

export interface Job {
  /** 音频任务多报四栏（时长 / 格式 / 字节数 / mime），落卡时直接用，省一次 ffprobe */
  /** lastFrameUrl：国际 Seedance 下单带 return_last_frame 时上游给的官方尾帧（PNG，约 24 小时有效；10-19 起） */
  media?: { url?: string; fallbackUrl?: string; backupStatus?: string; durationSeconds?: number; format?: string; size?: number; mimeType?: string; lastFrameUrl?: string }
  timing?: { completedAt?: number; upstreamCompletedAt?: number }
  /**
   * 这份产出是 BytePlus 国际账号的**原始模型产出**：原样存下的文件（和官方尾帧）登记成可信素材，
   * 30 天内原样喂回国际 Seedance 不会被真人检测拦（domain/trusted.ts）。别的来源一律不带
   */
  trust?: { provider: 'intl'; kind: 'seedance-video' | 'seedream-t2i' }
  id: string
  status: JobStatus
  model?: string
  /** 实际服务这一单的渠道（`routing.selected`），拿不到就退回请求的那条 */
  channel?: string
  routing?: JobRouting
  /**
   * 视频那一路的渠道 id。视频任务没有 routing，网关把它写在 `parameters.seedanceChannelId`
   * （2026-10-15 实拉：opengw 那个 2.5 是 `seedance_opengw`、ark 那个是 `seedance_official`）。只有 Seedance 系列报，别的模型是 undefined
   */
  channelId?: string
  error?: { code?: string; message?: string; details?: unknown; param?: string; jobId?: string; requestId?: string | null; retryable?: boolean; retryAction?: string; providerCode?: string } | string
  billing?: Billing
  pricing?: Billing
  points?: number
  /**
   * 生成进度 0–100。**这是网关报的真值，不是我们估的。**
   *
   * 2026-08-19 之前这四个字段一直躺在 `raw` 里没人提：卡片上只好写一句「生成中…」，
   * 而仓库里好几处注释都写着「耗时网关不报」——那是把没解析当成了没返回。
   * 实测一条视频任务：`progress:100 stage:"completed" message:"视频已生成。" elapsedMs:394451`，
   * 跑到一半的图片任务是 `progress:80 stage:"generating"`，`elapsedMs` 实时在涨。
   *
   * **粒度未知**（没观察过完整序列，可能平滑也可能几跳到底），所以调用方
   * 不要拿它做补间动画的唯一依据，配一个本地时钟驱动的剩余秒数一起用。
   */
  progress?: number
  /** 阶段机器名，实测见过 `queued` / `generating` / `completed` */
  stage?: string
  /**
   * 阶段说明，网关给的是**中文**（「图片生成中...」「视频已生成。」），可直接上屏。
   * 跟 `error` 不是一回事：这条成功失败都有，`error` 只在出事时才有。
   */
  message?: string
  /** 网关侧已耗时（毫秒）。比我们自己的 `updatedAt-createdAt` 干净，不含下载和落盘 */
  elapsedMs?: number
  /**
   * 同一图片任务返回的候选，按 index 升序且已去重。
   * 普通单图任务可能为空；调用方继续回落到 /image 端点即可。
   */
  results?: ImageJobResult[]
  /** 上游声明的候选总数；可能大于已经可下载的 results.length。 */
  resultCount?: number
  operation?: ImageOperationId
  operationParameters?: Record<string, unknown>
  source?: Record<string, unknown>
  availableActions?: Record<string, string[]>
  /** Legnext 后续操作的失效时间；0/undefined 表示上游没声明。 */
  actionExpiresAt?: number
  textOutput?: Record<string, unknown>
  /** 网关原始响应，排查问题用 */
  raw: Record<string, unknown>
}

export interface CreateImageInput {
  clientToken?: string
  prompt: string
  /** Provider-specific scene fields used by verified toolbar flows. */
  requestParams?: Record<string, unknown>
  model?: string
  channel?: string
  /** Legnext 普通生成也走它的操作协议；官方工作台会明确提交 diffusion。 */
  operation?: ImageOperationId
  operationParameters?: Record<string, unknown>
  parentJobId?: string
  parentHistoryId?: string
  sourceJobId?: string
  sourceHistoryId?: string
  sourceResultIndex?: number
  /** 局部重绘/上传编辑的蒙版文件。 */
  mask?: string
  /** 参考图（本地文件路径）。GPT Image 2 只收图片，Nano Banana 收图片和文档 */
  attachments?: string[]
  size?: string
  quality?: 'auto' | 'low' | 'medium' | 'high'
  background?: 'auto' | 'opaque' | 'transparent'
  outputFormat?: 'png' | 'jpeg' | 'webp'
  outputCompression?: number
  inputFidelity?: 'low' | 'high'
  aspectRatio?: string
  imageSize?: string
  speedMode?: string
  hd?: boolean
  stylize?: number
  chaos?: number
  seed?: number
  style?: string
  draft?: boolean
  referenceMode?: string
  sequentialImageGeneration?: 'disabled' | 'auto'
  maxImages?: number
  watermark?: boolean
  webSearch?: boolean
}

export interface CreateVideoInput {
  clientToken?: string
  model: string
  prompt: string
  mode?: VideoMode
  durationSeconds?: number
  aspectRatio?: string
  resolution?: string
  negativePrompt?: string
  seed?: number
  /** 本地文件路径 */
  firstFrame?: string
  lastFrame?: string
  referenceImages?: string[]
  /**
   * 参考视频 / 参考音频（本地文件路径）。
   *
   * 和 `referenceImages` 是**并列的三份清单，不是一份**：网关按字段名判素材类型，
   * 把一段 mp4 塞进 `referenceImages[]` 是 400，而不是「当成图片用」。
   * 谁收得下几个看模型的 `maxReferenceVideos` / `maxReferenceAudios`（0 就是不收）。
   */
  referenceVideos?: string[]
  referenceAudios?: string[]
  /** Seedance 支持 https:// 与 asset:// */
  firstFrameUrl?: string
  lastFrameUrl?: string
  referenceImageUrls?: string[]
  referenceVideoUrls?: string[]
  referenceAudioUrls?: string[]
  /**
   * 这一单里哪些本地文件是可信的国际原始产出（domain/trusted.ts）：路径 → 上游原链接（过期了是 null，送我们原字节的那份）。
   * 直连国际照它送：不入素材库、不转码；没列进来的照旧处理
   */
  trusted?: Record<string, string | null>
  sourceJobId?: string
  generateAudio?: boolean
  /** 采样步数。只有声明了 `inferenceSteps` 的模型收得下，别的模型送了是 unsupported_parameter */
  numInferenceSteps?: number
  /**
   * 预置 LoRA 版本 id。只有声明了 `loraVariants` 的模型收得下（今天只有 H3-Fast），
   * 别的模型送了同样是 unsupported_parameter —— 和上面那条同一个规矩。
   * 省略就走模型的 `defaults.loraVariant`。
   */
  loraVariant?: string
  watermark?: boolean
  webSearch?: boolean
}
