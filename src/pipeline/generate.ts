import { withMediaModelFallback } from './model-fallback.ts'
import { compositeEditMask } from './image-edit-mask.ts'
import { randomUUID } from 'node:crypto'
import { syncNodeRun } from '../domain/run.ts'
import { receiveMedia, type DeliveryOptions } from './media-delivery.ts'
import { receiveVideoFile } from './video-delivery.ts'
import {discardDownload} from '../gateway/media-download.ts'
import { beginSubmission, endSubmission, SUBMISSION_UNCERTAIN } from './submission.ts'
import { creditTransaction } from '../db/index.ts'
import { isTextImageResult } from './image-result.ts'
import { toolOfOperation } from '../domain/tool-pricing.ts'
import { completedResultReceipt, deliveryRetryDeferred, generationAlreadyCompleted, savedCompletedResult } from './result-delivery.ts'
import { execFile } from 'node:child_process'
import { rm, mkdir, writeFile, rename } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { promptLang, translatePrompt, type PromptLang } from '../domain/prompt-translate.ts'
import { mediaLimits, mediaInputErrors } from '../gateway/limits.ts'
import type { MediaLimits } from '../gateway/limits.ts'
import { officialMinimaxH3 } from '../gateway/minimax.ts'
import { basename, extname, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { archive, localize, localizeAll, queueArchive } from '../archive.ts'
import { config, paths } from '../config.ts'
import { channelOf } from '../credentials.ts'
import { MEDIA_UNAVAILABLE, sourceMediaBody, withSourceMediaContext } from '../source/media.ts'
import { sourceVideoInputMode } from '../source/video-input.ts'
import { knownMediaReceipts, unresolvedMediaRequest } from '../source/jobs.ts'
import { SourceError } from '../source/errors.ts'
import { artifactCandidates, artifacts, assets, edges, films, nodes, shots, users } from '../db/index.ts'
import { assembleImagePrompt, assembleVideoPrompt, IMAGE_GROUP, resolveShotMentions } from '../domain/assembler.ts'
import { stripMentions } from '../domain/mentions.ts'
import type { SlotGroup } from '../domain/mentions.ts'
import { assertUsable, audioPoints, defaultVoiceId, isHidden } from '../domain/models.ts'
import { longPlan, LONG_MAX_SECONDS } from './long-plan.ts'
import { dropVideoFields, refusedVideoModes, VIDEO_MODE_CN } from '../domain/refusals.ts'
import type { RefShape } from '../domain/refusals.ts'
import { videoResolutionForTier } from '../domain/video-mode.ts'
import type { Artifact, ArtifactCandidate, Film, Shot, VideoTier } from '../domain/types.ts'
import {
  channelsFor,
  chargedPoints,
  createAudioJob,
  createCoverPreprocess,
  waitCoverPreprocess,
  createImageJob,
  createVideoJob,
  discover,
  discoverAudio,
  downloadArtifact,
  GatewayError,
  imageChannelPoints,
  inlineImage,
  jobErrorMessage,
  mediaRequest,
  waitForJob,
} from '../gateway/client.ts'
import { createTripoJob, getTripoJob, tripoConfigured } from '../gateway/tripo.ts'
import { planModel3d, readFbxInfo, readGlbInfo, scaleGlb, targetHeight, type Model3dInfo, type Model3dInputs } from '../domain/model3d.ts'
import { modelSheetFile } from '../domain/model3d-render.ts'
import { landModel3d } from '../domain/model3d-land.ts'
import type { ImageChannelRequirements } from '../gateway/client.ts'
import { imageChannelPolicy } from '../gateway/channel-policy.ts'
import { readFailure } from '../domain/failure.ts'
import { isIntlModel, registerTrusted, trustedInput, type TrustedInput } from '../domain/trusted.ts'
import { ASSET_ID_IN_TEXT } from '../domain/portraits.ts'
import {
  AUTO_ASPECT, channelQuality, imageExecutionModelForReferences, imageExtraValuesForProtocols, imageOptions, imageParams, imagePromptForAspect, imageRequiredProtocols, portraitModel, priceLabel, ratioOf,
  resolveMotion, tierRank, videoPoints,
} from '../gateway/params.ts'
import type { AudioModel, CreateAudioInput, ImageExtraParams, ImageOperation, ImageOperationId, Job, JobKind, VideoMode, VideoModel } from '../gateway/types.ts'
import { supportsVideoEdit } from '../gateway/seedance.ts'
import {
  assembleFilm, capEdge, cutSpan, extractFrame, fitFrame, fitRefAudio, fitRefClip, fitReference,
  normalizeAspect, probe, refMediaFor, REF_MEDIA, VIDEO_IMAGE_EDGE_MAX, VIDEO_IMAGE_EDGE_MIN,
} from './assemble.ts'

/** 字节数说人话。附件那道闸的每一条 note 都拿它印，省得满屏 10223616 */
const mb = (n: number) => `${(n / 1048576).toFixed(1)}MB`

const execFileAsync = promisify(execFile)


/**
 * 生成管线。
 *
 * 花钱的只有这一个模块，所以规矩写死在这里：
 *   1. 先落 artifact 行，再创建网关任务，拿到 jobId 立刻同步写回数据库。
 *      进程随时可能死，jobId 丢了就等于点数白烧。
 *   2. 任何情况下都不自动重试「创建任务」—— 创建失败但实际已下单的话，
 *      重试就是重复扣费。只重试「查询」。
 *   3. 扣点一律以网关返回的 chargedPoints 为准，绝不在本地按模型价格算。
 */

export type PipelineEvent =
  | { type: 'note'; message: string }
  | { type: 'model-fallback'; from: string; to: string; retry: number; maxRetries: number }
  | { type: 'model-fallback-stop'; stop: import('../domain/generation-retry.ts').RetryStop; retries: number; maxRetries: number }
  | { type: 'queued'; artifact: Artifact; jobId: string; estimatedPoints?: number }
  | { type: 'progress'; artifact: Artifact; status: string; pct?: number | null; stage?: string | null }
  | { type: 'done'; artifact: Artifact }
  | { type: 'failed'; artifact: Artifact; error: string }

export interface GenOptions {
  /** 服务端授权/连接闸：素材上传完成后、真正提交之前再核对。 */
  beforeSourceSubmit?: () => void
  /** 服务端专用审计，不发送到源站请求体。 */
  generationAttempt?: { operationId: string; requestedModel: string; retry: number; maxRetries: number }
  /** 仅画布助手的当前授权节点开启；不会传到自动补跑上游或专用分段任务。 */
  modelFallback?: {
    nodeId: string
    kind: 'image' | 'video' | 'audio'
    automatic: boolean
    certified: boolean
    guard: (points?: number) => 'ok' | 'budget' | 'changed'
  }
  signal?: AbortSignal
  onEvent?: (e: PipelineEvent) => void
  /**
   * 由画布 Agent 触发的文本型节点，沿用这条会话自己选中的助手线路。
   *
   * 不能复用上面的 `model`：那一格是图片/视频生成模型（Seedream、Seedance 等），
   * 把 Grok 塞进去会直接污染生成节点的模型选择。CLI / 人手点卡不传，照旧走全站默认文本线路。
   */
  textModel?: string
  textGroupName?: string
  /** 只估算不下单，用来先看要花多少点 */
  dryRun?: boolean
  /**
   * 人手（或 Agent 替人）点的「查一下结果」。接收失败后的退避只挡自动巡检，
   * 不挡这一路 —— 「我明明点了它不查」会被当成新 bug 报上来。
   */
  manual?: boolean
  /** 覆盖模型；不传则用影片配置 */
  model?: string
  /** 谁触发的（User.sub），记进产物行用于结算。CLI 不传 = 所有者本人 */
  userId?: string | null
  /**
   * 画布上是哪个节点点的这一下。spec 里没写才用它 ——
   * 给 generatePortrait 这类「参数写死、只差个出处」的调用留的口子。
   */
  nodeId?: string | null
  /**
   * 只覆盖这一次的档位，**不写回节点参数**。
   *
   * 给 CLI / 脚本的「这一趟按成片档跑」用（`run?tier=`）。前端已经没有调用方了 ——
   * 顶栏那个下拉现在只管「看哪一档」，跑哪一档听节点自己的。
   * 真写进 params 等于替人改了设置 —— 下次他单点这个节点，出来的就不是他当初设的那档了。
   */
  tier?: VideoTier | null
  /**
   * 这一趟额外要带上的参考图（相对 dataDir 或绝对路径都行）。
   *
   * 只有 `generatePortrait` 收 —— 画布上连进资产卡的那几张图要跟着送出去，
   * 而那条路是 early return 进来的，spec 没经过 `runImage` 的手（见 run.ts 那段）。
   */
  refImages?: string[]
  /** 只覆盖这一次的清晰度。留空走调用方自己的默认 */
  quality?: string | null
  /** 资产绑定的图片卡走 generatePortrait early return 时，把卡上的专属参数带过去。 */
  imageExtra?: Partial<ImageExtraParams>
  /** 同上：图片卡显式指定的渠道。 */
  imageChannel?: string | null
  /**
   * **这一下是动词条上哪颗按出来的**（`src/domain/canvas-tools.ts` 的 id）。
   *
   * 只有一个用途：下单那一刻查一次所有者给这颗配的价，把 `{mode, value}`
   * 抄进 `params.toolPrice`，结算时 `persist()` 照抄下来的那份收钱。
   *
   * 不传 = 不是从条上按的（CLI、Agent、分镜表成批跑）= 按上游收，跟今天一样。
   * 传了一个没配过价的 id 也一样 —— `toolPriceRule()` 还它 null。
   */
  tool?: string | null
}

const emit = (o: GenOptions, e: PipelineEvent) => o.onEvent?.(e)

/** Record tool identity without copying a local pricing rule. */
export function toolStamp(tool: string | null | undefined): Record<string, unknown> {
  if (!tool) return {}
  return { tool }
}

/** Keep the provider charge unchanged; legacy local price snapshots are inert. */
export function toolCharged(a: Artifact, upstream: number | null): number | null {
  return upstream
}

/*
 * 渠道级不可用（供应商没配、下线），换一条就能成；跟提示词违规之类的错误要区分开。
 *
 * 这几条**是从库里的失败记录数出来的，不是想出来的**。近 14 天 404 次图片失败：
 *
 * ```
 * 215  分组 auto 下模型 gemini-3-pro-image 的可用渠道不存在（retry）
 *  54  503 channel_unavailable 所选生成渠道暂时不可用。
 *  39  no google provider available for PAYG
 *  28  400 invalid_channel 不支持、未配置或与当前模型不兼容的生成渠道。
 *  19  上游图片服务请求超时
 *  18  503 all_channels_unavailable 所有生成渠道暂时不可用。
 * ```
 *
 * 上一版的正则是 `/no .*provider|channel .*(unavailable|not available)|上游|渠道不可用/i`，
 * 头两条**一条都匹配不上**（269 次，占了三分之二）：
 * `channel .*unavailable` 要求 channel 后面有个空格，而网关那个码是
 * `channel_unavailable`（下划线）；「渠道不可用」要求五个字连着，
 * 而它说的是「渠道**暂时**不可用」。于是那条为它写的降级链一次都没跑起来 ——
 * `gateway/client.ts` 里那段注释引的正是「可用渠道不存在」这句话。
 *
 * 两条**故意不算**渠道级不可用：
 * - `all_channels_unavailable`：网关说的是整池子都下线，换一条得到的是同一句话，
 *   白等三轮。
 * - `invalid_channel`：这是「渠道和模型不兼容」，是配错了不是掉线。
 *   悄悄换一条会把真正的原因盖掉，而那个原因下单前就该被 `pickChannel` 拦下。
 */
const CHANNEL_DOWN = [
  /\bchannel_unavailable\b/,
  /no .*provider/i,
  // 「可用渠道不存在」的英文说法。2026-08-13 实测渠道C 就是这么回的：
  // `No available channel for model gemini-3-pro-image-preview under group 生图/视频分组`，
  // 扣费 0、jobId 有。中文那句在上面一行、匹配了 5 次，英文这句一次都没匹配上 ——
  // 同一件事两种措辞，只认了一种，于是这一单没走降级链就直接判死。库里目前只有这 1 条
  // （就是那次探针），但它和上面那条是同一类，不该等它攒够数量才认
  /no available channel/i,
  /可用渠道不存在/,
  /渠道(暂时)?不可用/,
  /上游/,
  /*
   * 下面三条是 2026-08-22 又数了一遍库补的。方法和上面那批一样：把近 400 条图片失败
   * 按措辞归类，逐类问一句「换一条渠道会不会有用」。三条全部 **points=0、jobId 有** ——
   * 也就是任务确实创建过、终态是失败、一分钱没扣，和 channel_unavailable 完全同型，
   * 重试不构成重复下单（CLAUDE.md 那条「只有确定没拿到 jobId 才能重试」说的是
   * 下单**没成功**的情形，这里是下单成功之后上游判失败）。
   */
  // 超时的英文说法。11 条，08-19→08-20 全出在同一条渠道上。中文那句「上游图片服务请求
  // 超时」123 条，靠上面的 /上游/ 一直在走降级链 —— 同一件事两种措辞只认了一种，
  // 和「可用渠道不存在」当年那次是同一个型
  /generation timed out/i,
  // 超时的第三种说法「The image did not finish before the timeout. Please try again.」。
  // 2026-10-13 渠道实测撞上一次（flare / gpt_c / 16:9 3K，75 秒，points=0、jobId 有，同格重跑两次都成），
  // 跟库里「上游图片服务生成超时」那 54 条（全部 0 扣点、全有 jobId）是同一件事，可那句靠 /上游/ 在走降级链、
  // 这句没有，于是那一单直接判了失败、没兜到 x08。同一个型第三次了：认一种措辞就漏一种
  /did not finish before the timeout/i,
  // 「image account credentials are unavailable: not found」6 条，08-17→08-20 全在同一条渠道。
  // 这是**那条渠道的账号掉了**，是最典型的「换一条就能成」，却一直在直接判死
  /credentials are unavailable/i,
  // 「image submit failed: 429」3 条，全出在 2026-08-22 当天、同一条渠道。限流是单条渠道的
  // 状态，换一条正是对的处置。\b 保证只认独立成词的 429：request id 那种长数字串里的
  // 429 前后都是数字，没有词边界，匹配不上
  /\b429\b|too many requests/i,
]
const CHANNEL_NOT_DOWN = [
  /all_channels_unavailable|所有生成渠道/,
  /invalid_channel/,
  /*
   * `expireStale()` 判死时写的那句以「上游 N 分钟没有返回结果」开头，两个字正好落进
   * 上面的 /上游/。它是**唯一一类不能自动换渠道的**：那句话自己就写着「任务在网关那边
   * 可能还挂着（jobId …），重跑是重新下单、重新扣点」—— 原任务生死未卜，再下一单
   * 就是真的重复扣费。视频走到这儿的路径很窄（`collect` 的等待上限 20 分钟 < 24 小时判死线，
   * 得是调用方给了更长的 waitMs 才碰得上）；**图片不窄** —— 2026-10-13 起图片那条线是 15 分钟，
   * 比 20 分钟的等待上限短，下单那一路还在等的时候巡检就先判了，这条护栏是每一单超时图片的必经之路。
   *
   * **小时数写成 `\d+`，别抄具体的数。** 2026-09-03 死线从 1 小时改到 24 小时，
   * 这一处还写着「超过 1 小时上限」—— 于是从那天起它一条都匹配不上，
   * 护栏等于不存在，判死的任务会被 /上游/ 认成「渠道挂了」拿去自动换渠道重下，
   * 正好是它当初要挡的那件事。`domain/failure.ts` 的分类表当天改对了
   * （那儿写着「改死线的人不会想到还要来改分类器」），偏偏漏了这一处。
   * 死线本身在 `domain/run.ts` 的 `expireStale`，改那儿不用再来改这儿。
   */
  // 2026-10-13 起图片那条线是「超过 15 分钟上限」，单位要两种都认
  /超过 \d+ (?:小时|分钟)上限/,
]

const isChannelUnavailable = (err: string | null) => {
  const s = err ?? ''
  if (!s || CHANNEL_NOT_DOWN.some((re) => re.test(s))) return false
  return CHANNEL_DOWN.some((re) => re.test(s))
}

/** 按魔数判断真实格式，别信扩展名 —— 不同渠道回的格式不一样 */
function sniffExt(bytes: Uint8Array, fallback: string): string {
  const b = bytes
  if (b[0] === 0x89 && b[1] === 0x50) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp'
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'mp4'
  return fallback
}

/** 产物落盘位置。分镜产物进影片目录，资产定妆照进 assets 目录。 */
interface Dest {
  dir: string
  name: string
}

/**
 * id 是调用方给的就得当外部输入洗一遍：`nodes.create` / `assets.create` 都是
 * `input.id ?? randomUUID()`，而画布 Agent 确实会自己编 id。编出 `a/b` 这种
 * 就会 resolve 进一个没 mkdir 过的子目录（ENOENT），编出带 `.` 的更难说。
 * 只留文件名安全字符，洗空了兜一个 `x`。
 */
const safeLabel = (s: string) => s.replace(/[^0-9A-Za-z_-]/g, '') || 'x'

/**
 * 产物落盘位置。标签只管**好认**，唯一性一律由末尾的 artifact id 保证。
 *
 * 这两件事分开写，是 2026-08-19 那个「不同提示词的卡回来同一张图」换来的。
 * 原来的名字是 `n{nodeId 前 8 位}-{kind}-{tier}-v{variant}`，三段全押在假设上：
 * nodeId 是 UUID（前 8 位几乎不会撞）、variant 会把重名分开。
 *
 * 头一条假设在画布 Agent 上整条崩掉 —— `apply_ops` 的 schema 例子写着
 * `{"id":"<uuid>",…}`，模型照填，但它编不出随机 UUID，编出来的是按内容命名、
 * 同一批建的还共享前缀：`white-shot5-start` / `white-shot8-end` 全撞成 `nwhite-sh`。
 * 第二条也不顶用：variant 是按 nodeId 分作用域各从 v1 数起（`db/index.ts` 的
 * `artifactScope`），八个节点各自都叫 v1。于是八段完全不同的提示词算出同一个路径，
 * `run_nodes` 并发 3 一起 writeFile，最后落地的那张赢 —— 钱一张不少地花了，
 * 画面只活下来一张。真实战况：朽木露琪亚 PV 里 7 条产物挤在 `nwhite-sh-image-v1.png`
 * 上，全库 14 组、24 条画面就是这么没的。
 *
 * 所以 artifact id **不截断**：这个 bug 的教训正是「截断了还假设它不会撞」。
 * 它是这里唯一可信的唯一性来源 —— `artifacts.create` 不收外部 id，只有 randomUUID，
 * 而且落行在创建网关任务之前（见文件头那条规矩 1），取名时一定已经有了。
 *
 * 资产那条分支不用带：它用的是**完整** assetId，主键唯一，撞不起来。
 */
// 导出只为了能拿真库里的产物行验一遍命名（scripts/check-dest.ts）——
// 这个函数出过一次「八条产物一个文件名」的事故，值得留一条能直接打的验证口
/** 产物种类 → 网关路径段。三处收件人（下单、重启续收、巡检）都从这儿换算，别各写一份三目 */
export function jobKindOf(a: Pick<Artifact, 'kind'>): JobKind {
  return a.kind === 'video' ? 'videos' : a.kind === 'audio' ? 'audio' : a.kind === 'model3d' ? 'models3d' : 'images'
}

export function destFor(a: Artifact): Dest {
  if (a.assetId) {
    return { dir: paths.assets(), name: `${safeLabel(a.assetId)}-ref-v${a.variant}` }
  }
  const label = a.shotId
    ? String(shots.get(a.shotId)?.shotNumber ?? 0).padStart(2, '0')
    : a.nodeId
      ? `n${safeLabel(a.nodeId).slice(0, 8)}`
      : '00'
  return {
    dir: paths.artifacts(a.filmId!),
    name: [label, a.kind, a.tier, `v${a.variant}`, a.id].filter(Boolean).join('-'),
  }
}

/** Compatibility hook: neither AI channel charges local user credits. */
export function settle(a: Artifact) {
  // Compatibility hook for existing runners. Neither channel debits local credits.
}

/** Release an actual historical local debit at most once; never claim a provider refund. */
export function refund(a: Artifact): number {
  if (a.params.aiChannel === 'popxtv' || a.jobId?.startsWith('pj_')) return 0
  // Only release a real legacy local debit, never simulate a provider refund.
  if (!a.settled || a.refunded || !a.points || !a.userId) return 0
  const u = users.get(a.userId)
  if (!u) return 0
  if (!creditTransaction(() => artifacts.claimRefund(a.id), a.userId, a.points, 'refund', a.id)) return 0
  return a.points
}

/** Ownership comes from persisted account/project data, never the requesting browser. */
function deliveryOptions(a: Artifact, suffix = ''): DeliveryOptions {
  let lastUpdate = 0
  return {
    owner: a.userId || (a.filmId ? films.get(a.filmId)?.ownerSub : null) || (a.assetId ? assets.get(a.assetId)?.ownerSub : null) || 'system',
    cacheKey: a.id + ':' + suffix,
    onProgress(progress) {
      if (Date.now() - lastUpdate < 1000) return
      lastUpdate = Date.now()
      artifacts.mergeParams(a.id, {deliveryTransfer: {...progress, at: lastUpdate}})
    },
    onAttempt(attempts) {artifacts.mergeParams(a.id, {deliverySources: attempts})},
  }
}

async function persist(
  a: Artifact,
  job: Job,
  kind: JobKind,
  dest: Dest,
  billingPoints?: number,
): Promise<Artifact> {
  const billedPoints = () => {
    if (job.id.startsWith('pj_')) {
      artifacts.mergeParams(a.id, { aiChannel: 'popxtv', sourceChargedPoints: job.raw.chargedPoints, sourceReservedPoints: job.raw.reservedPoints, sourceBillingState: job.raw.billingState, sourceState: job.raw.state, sourceActualModel: job.model })
      return 0
    }
    // Persist only a returned charge, never turn an estimate into a receipt.
    return chargedPoints(job) ?? null
  }
  if (kind === 'images' && isTextImageResult(job)) {
    artifacts.mergeParams(a.id, {
      operation: job.operation ?? 'diffusion',
      operationParameters: job.operationParameters ?? {},
      source: job.source ?? {},
      textOutput: job.textOutput,
      availableActions: job.availableActions ?? {},
      actionExpiresAt: job.actionExpiresAt ?? 0,
    })
    artifacts.patch(a.id, { status: 'completed', path: null, points: billedPoints(), error: null })
    const saved = artifacts.get(a.id)!
    settle(saved)
    return saved
  }
  if (kind === 'images') {
    if (job.results?.length) return saveCandidates(a, job, dest, billedPoints())
    const urls = [job.media?.url || '/v1/images/jobs/' + job.id + '/image', ...(job.media?.fallbackUrl ? [job.media.fallbackUrl] : [])]
    const received = await receiveMedia('images', job.id, urls, bytes => validateImageBytes(bytes, dest), deliveryOptions(a))
    const saved = await save(a, received.bytes, kind, dest, billedPoints())
    await keepTrustedImage(saved, job)
    return artifacts.get(a.id)!
  }
  if (kind === 'audio') {
    /*
     * 音频只有一条下载路（回包 `media.url`，形如 /v1/audio/jobs/<id>/audio），
     * 没有四张候选、没有「图塞在 error 里」那一套，所以不走 receiveMedia 的多源逻辑。
     * 时长直接记回包里的数：上游量过了（`media.durationSeconds`），省一次 ffprobe；
     * 卡上「00:00 / 00:12」那格和 `landAudioOnNode` 写进 `data.seconds` 的都是它。
     */
    if (typeof job.media?.durationSeconds === 'number') artifacts.mergeParams(a.id, { durationSeconds: job.media.durationSeconds })
    const d = deliveryOptions(a)
    const bytes = await downloadArtifact('audio', job.id, job.media?.url, undefined, { owner: d.owner, cacheKey: d.cacheKey })
    return save(a, bytes, 'audio', dest, billedPoints(), job.media?.format || 'mp3')
  }
  if (kind === 'models3d') return saveModel3d(a, job, dest, billedPoints())
  if (kind === 'videos') {
    const published = resolve(dest.dir, dest.name + '.mp4')
    // A crash between atomic rename and DB publication must not redownload the completed file.
    if (existsSync(published)) {
      const info = await probe(published).catch(() => null)
      if (info?.width && info.height && info.duration > 0) {
        const saved = await publishSaved(a, published, kind, billedPoints())
        await keepTrustedVideo(saved, job, published, dest)
        return artifacts.get(a.id)!
      }
    }
    const startedAt = Date.now()
    const previousTiming = artifacts.get(a.id)?.params.deliveryTiming as {firstDownloadStartedAt?: number; downloadStartedAt?: number} | undefined
    const firstDownloadStartedAt = previousTiming?.firstDownloadStartedAt || previousTiming?.downloadStartedAt || startedAt
    artifacts.mergeParams(a.id, { deliveryTiming: {firstDownloadStartedAt, upstreamCompletedAt: job.timing?.completedAt, downloadStartedAt: startedAt} })
    const received = await receiveVideoFile(job, async (path) => {
      const info = await probe(path)
      if (!info.width || !info.height || !(info.duration > 0)) throw new Error('接收到的视频无法解码')
    }, deliveryOptions(a)).catch((error) => {
      const attempts = error instanceof GatewayError ? (error.body as {attempts?: unknown} | undefined)?.attempts : undefined
      artifacts.mergeParams(a.id, {deliveryTiming: {firstDownloadStartedAt, upstreamCompletedAt: job.timing?.completedAt, downloadStartedAt: startedAt, failedAt: Date.now(), attempts}})
      throw error
    })
    const {path, attempts} = received
    const timing = {firstDownloadStartedAt, upstreamCompletedAt: job.timing?.completedAt, downloadStartedAt: startedAt, downloadCompletedAt: Date.now(), source: received.source, attempts}
    artifacts.mergeParams(a.id, {deliveryTiming: timing})
    await mkdir(dest.dir, {recursive: true})
    const full = resolve(dest.dir, dest.name + '.mp4')
    await rename(path, full)
    await discardDownload(path)
    await publishSaved(a, full, kind, billedPoints())
    artifacts.mergeParams(a.id, {deliveryTiming: {...timing, finishedAt: Date.now()}})
    await keepTrustedVideo(artifacts.get(a.id)!, job, full, dest)
    return artifacts.get(a.id)!
  }
  return save(a, await downloadArtifact(kind, job.id), kind, dest, billedPoints())
}

/**
 * 国际 Seedance 的成片原样落盘之后（10-19）：成片登记成可信产出；上游给了官方尾帧就原样下载存成
 * `<名>-last.png`、记进 `params.officialLastFrame`、同样登记可信、推一份上云（本机副本两小时后会删）。
 * 续拍拿这两样当参考，国际不会因为写实人脸拦（官方人像指南的「信任模型产出」）。
 * 幂等（重启续收会再走一遍）；任何一步失败只记一句，不影响已经交付的成片。
 */
async function keepTrustedVideo(a: Artifact, job: Job, full: string, dest: Dest): Promise<void> {
  if (job.trust?.provider !== 'intl') return
  const generatedAt = job.timing?.upstreamCompletedAt ?? job.timing?.completedAt ?? Date.now()
  try {
    await registerTrusted(full, { kind: 'seedance-video', upstreamUrl: job.media?.url ?? null, generatedAt, artifactId: a.id })
  } catch (err) {
    console.warn(`[trusted] 成片登记可信没成（${a.id}）：${err instanceof Error ? err.message : String(err)}`)
  }
  const url = job.media?.lastFrameUrl
  if (!url) return
  const existing = a.params.officialLastFrame as { path?: string } | undefined
  if (existing?.path) return
  try {
    // 下载缓存键加后缀，别和成片那份撞在一起
    const received = await receiveMedia('images', job.id, [url], async (bytes) => {
      if (bytes.length < 64) throw new Error('官方尾帧是空的')
    }, { ...deliveryOptions(a, ':last'), onProgress: () => {}, timeoutMs: 120_000 })
    const file = resolve(dest.dir, dest.name + '-last.' + sniffExt(received.bytes, 'png'))
    await mkdir(dest.dir, { recursive: true })
    await writeFile(file, received.bytes)
    const rel = relative(config.dataDir, file)
    artifacts.mergeParams(a.id, { officialLastFrame: { path: rel, from: 'upstream:last_frame' } })
    await registerTrusted(file, { kind: 'seedance-last-frame', upstreamUrl: url, generatedAt, artifactId: a.id })
    queueArchive(rel)
  } catch (err) {
    artifacts.mergeParams(a.id, { officialLastFrameError: err instanceof Error ? err.message : String(err) })
    console.warn(`[trusted] 官方尾帧没存下（${a.id}）：${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * 国际 Seedream 纯文生图原样落盘之后（10-19）：登记可信、在产物上记一笔 `trustedOutput`。
 * 记那一笔是给后面的比例兜底看的 —— 可信图不裁（裁了官方就不认了，produceImage 里那段）。
 */
async function keepTrustedImage(a: Artifact, job: Job): Promise<void> {
  if (job.trust?.provider !== 'intl' || job.trust.kind !== 'seedream-t2i' || !a.path) return
  try {
    await registerTrusted(resolve(config.dataDir, a.path), { kind: 'seedream-t2i', upstreamUrl: job.media?.url ?? null, artifactId: a.id })
    artifacts.mergeParams(a.id, { trustedOutput: 'seedream-t2i' })
  } catch (err) {
    console.warn(`[trusted] 文生图登记可信没成（${a.id}）：${err instanceof Error ? err.message : String(err)}`)
  }
}

/** MIME 只作为魔数认不出来时的兜底；真正扩展名仍由 sniffExt 决定。 */
function extForMime(mime: string): string {
  const m = mime.toLowerCase()
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg'
  if (m.includes('webp')) return 'webp'
  return 'png'
}

async function validateImageBytes(bytes: Uint8Array, dest: Dest) {
  await mkdir(dest.dir, {recursive: true})
  const check = resolve(dest.dir, '.receiving-' + randomUUID() + '.' + sniffExt(bytes, 'png'))
  try {
    await writeFile(check, bytes)
    if (!await imageSizeOf(check)) throw new Error('接收到的图片无法解码')
    await execFileAsync('ffmpeg', ['-v', 'error', '-xerror', '-i', check, '-frames:v', '1', '-f', 'null', '-'], {timeout: 15_000})
  } finally { await rm(check, {force: true}) }
}

/** Shared by live delivery and collectOne/restart recovery, before publication. */
async function finishImageEdit(a: Artifact, path: string): Promise<string> {
  const edit = a.params.editMaskComposite as { source?: string; mask?: string } | undefined
  if (!edit) return path
  if (!edit.source || !edit.mask) throw new Error('局部编辑缺少原图或蒙版，暂不能交付')
  await localizeAll([edit.source, edit.mask]) // 重启后补交付时本机可能已经删了（本机只做临时中转）
  const result = await compositeEditMask(resolve(config.dataDir, edit.source), path, resolve(config.dataDir, edit.mask))
  artifacts.mergeParams(a.id, { maskApplied: true })
  return result
}

/** Publish each verified candidate independently; the receipt and pending flag survive restart. */
async function saveCandidates(a: Artifact, job: Job, dest: Dest, points: number | null): Promise<Artifact> {
  await mkdir(dest.dir, {recursive: true})
  const results = job.results ?? []
  const expected = Math.max(job.resultCount ?? 0, results.length, Number(a.params.candidateResultCount) || 0)
  artifacts.mergeParams(a.id, {
    candidateDeliveryPending: true, candidateRetryAt: 0,
    candidateResultCount: expected, candidateReceivedCount: results.length,
    operation: job.operation ?? (typeof job.raw.operation === 'string' ? job.raw.operation : 'diffusion'),
    operationParameters: job.operationParameters ?? {}, source: job.source ?? {},
    availableActions: job.availableActions ?? {}, actionExpiresAt: job.actionExpiresAt ?? 0,
  })
  const errors: {index: number; message: string}[] = []
  await Promise.all(results.map(async (result, position) => {
    if (artifactCandidates(artifacts.get(a.id)!).some(c => c.index === result.index)) return
    try {
      const validate = (bytes: Uint8Array) => validateImageBytes(bytes, dest)
      const urls = [...new Set([result.imageUrl, result.fallbackUrl].filter((u): u is string => !!u))]
      // The legacy endpoint is only a compatibility fallback for the first result, never a guessed index URL.
      const received = await receiveMedia('images', job.id, urls, validate, deliveryOptions(a, String(result.index))).catch(async error => {
        if (position !== 0 || urls.includes('/v1/images/jobs/' + job.id + '/image')) throw error
        try { return await receiveMedia('images', job.id, ['/v1/images/jobs/' + job.id + '/image'], validate, deliveryOptions(a, String(result.index) + ':legacy')) }
        catch { throw error }
      })
      const ext = sniffExt(received.bytes, extForMime(result.mimeType))
      // Use upstream identity for stable filenames even when a later receipt changes array order.
      let full = resolve(dest.dir, dest.name + '-candidate-' + result.index + '.' + ext)
      await writeFile(full, received.bytes)
      const cropTo = typeof a.params.candidateCropTo === 'string' ? a.params.candidateCropTo : null
      const crop = cropTo ? await normalizeAspect(full, ratioOf(cropTo)) : null
      full = await finishImageEdit(a, full)
      const measured = await imageSizeOf(full)
      const [width, height] = (measured ?? '').split('x').map(Number)
      const candidate: ArtifactCandidate = {index: result.index, path: relative(config.dataDir, full),
        mimeType: a.params.editMaskComposite ? 'image/png' : result.mimeType, width, height, size: measured ?? result.size,
        availableActions: result.availableActions, actionable: result.actionable}
      // No await between rereading the selection and publishing: a later candidate cannot overwrite user choice.
      const current = artifacts.get(a.id)
      if (!current) return
      const candidates = [...artifactCandidates(current).filter(c => c.index !== result.index), candidate].sort((x,y) => x.index-y.index)
      const first = !current.path
      if (!job.id.startsWith('pj_') && a.params.aiChannel !== 'popxtv') queueArchive(candidate.path)
      artifacts.mergeParams(a.id, {candidates, candidateSavedCount: candidates.length,
        ...(crop?.changed ? {croppedCandidates: [
          ...(Array.isArray(current.params.croppedCandidates) ? current.params.croppedCandidates : []).filter(c => c.path !== candidate.path),
          {path: candidate.path, from: crop.from, to: crop.to},
        ]} : {}),
        candidateDownloadErrors: errors.filter(e => !candidates.some(c => c.index === e.index)),
        candidateDeliveryPending: candidates.length < expected,
        ...(first ? {selectedCandidate: candidate.index, delivered: crop?.from || measured, ...(crop?.changed ? {cropped: measured} : {})} : {}),
      })
      if (first) artifacts.patch(a.id, {status: 'completed', path: candidate.path, points, error: null})
      const saved = artifacts.get(a.id)!
      settle(saved) // claimSettle keeps later candidates and restart recovery free of duplicate charges.
      if (first) { registerPortrait(saved); syncNodeRun(saved) }
    } catch (error) {
      errors.push({index: result.index, message: error instanceof Error ? error.message : String(error)})
    }
  }))
  const saved = artifacts.get(a.id)!
  const count = artifactCandidates(saved).length
  artifacts.mergeParams(a.id, {candidateSavedCount: count, candidateDownloadErrors: errors,
    candidateMissingCount: Math.max(0, expected - results.length),
    candidateDeliveryPending: count < expected, candidateRetryAt: count < expected ? Date.now() + 30_000 : 0})
  if (!count) throw new Error('生成已完成，但候选暂时无法取回。' + (errors[0]?.message ?? '下载失败') + '。将自动重试接收，无需重新生成。')
  return artifacts.get(a.id)!
}

/**
 * 字节落盘 + 产物行改成 completed。
 *
 * 从 `persist` 里抠出来，是为了让「上游把图片塞在 error 字段里」那一种
 * 也能走**同一条**收件路（`collect` 里那段 inlineImage）—— 落盘命名、
 * settle、定妆照回挂、推云归档这四件，谁都不能少做一件（见 registerPortrait 那段）。
 */
async function save(
  a: Artifact,
  bytes: Uint8Array,
  kind: JobKind,
  dest: Dest,
  points: number | null,
  extFallback?: string,
): Promise<Artifact> {
  const ext = sniffExt(bytes, extFallback ?? (kind === 'images' ? 'png' : 'mp4'))
  await mkdir(dest.dir, { recursive: true })
  let full = resolve(dest.dir, `${dest.name}.${ext}`)
  await writeFile(full, bytes)
  if (kind === 'images') full = await finishImageEdit(a, full)

  return publishSaved(a, full, kind, points)
}

async function publishSaved(a: Artifact, full: string, kind: JobKind, points: number | null): Promise<Artifact> {
  if (!a.jobId?.startsWith('pj_') && a.params.aiChannel !== 'popxtv') queueArchive(relative(config.dataDir, full))
  artifacts.patch(a.id, {
    status: 'completed',
    path: relative(config.dataDir, full),
    points,
    error: null,
  })
  const saved = artifacts.get(a.id)!
  settle(saved)
  registerPortrait(saved)
  syncNodeRun(saved)
  landAudioOnNode(saved)
  landModel3d(saved)
  await noteDelivered(saved.id, full, kind)
  // 落盘之后立刻推一份上云。archive 自己吞异常 ——
  // 归档是加固，不能因为一次上传超时就把「图已经出好了、点数也扣了」判成失败。
  return artifacts.get(a.id)!
}

/**
 * 记下这一单**实际**拿回来的尺寸（和视频的音轨）。
 *
 * 这是「只发请求、从不校验回来的东西」那个根子问题的解药，也是所有兑现判断的唯一依据：
 * 网关 schema 声明 `imageSize` 有 1K/2K/4K 三档、`aspectRatio` 有 14 个，
 * 但声明不等于兑现 —— 实测 gemini_y 上无论请求哪一档回来的都是 ~1.05 MP。
 * 「哪些档位是真的」不能写死在代码里（部署环境随时会变），只能靠攒实测记录。
 *
 * **必须在 save 里，不能在 produceImage / produceVideo 的收尾块里。**
 * 那正是 `registerPortrait` 上面那段讲的同一个洞，2026-08-20 由 popxtv-f3 数出来：
 * 收尾块住在下单那次调用的栈上，可收件人从来不止那一个 —— 进程重启后
 * `resumeUnfinished()` 凭 jobId 接着收、5 分钟一次的巡检 `collectOne()` 也收，
 * 两条都是直接调 `collect()`，栈里根本没有收尾块。于是「被掐过又收回来」的产物
 * 状态是 completed、文件在盘上、钱也扣了，**就是没有 delivered**。
 * 库里 129 张无 delivered 的图拆开看：53 张是这段代码上线之前的、55 张是
 * `model='ffmpeg'` 本地合成压根不走网关，剩下 **21 张就是这么漏的**
 * （最后两条是 2026-08-20 01:17 的定妆照，那前后正好重启过）。
 *
 * 视频比图片更需要挪进来：视频跑得久，跨过一次重启的概率高得多。
 * 而到这一天为止视频产物一条 delivered 都没有（157/157 空），
 * 画布标题条上那个「宽 × 高」只能靠浏览器量 video 元素 —— 服务端没有任何权威数。
 * 记下来还解决第二件事：`resOf` 里那张 { '2k': 1440, '4k': 2160 } 的换算表是**猜的**
 * （照 MiniMax H3 一次实测填的）。新渠道（seedance）的 2K 到底给多少，
 * 代码里写死一个数就是在编 —— 攒够记录之后可以照 `effectiveQuality` 那套反过来查。
 *
 * 量不出来就不记，绝不因此让一单已经成功的生成变成失败。
 */
async function noteDelivered(id: string, full: string, kind: JobKind): Promise<void> {
  // 音频没有画面可量；时长在 persist 那一支已经从回包里记进 durationSeconds 了。3D 的读数在 saveModel3d 里读 GLB 头记过了
  if (kind === 'audio' || kind === 'models3d') return
  // ffprobe 的 -select_streams v:0 对 mp4 和对 png 是同一件事，两边共用
  const size = await imageSizeOf(full)
  if (size) artifacts.mergeParams(id, { delivered: size })
  if (kind !== 'videos') return
  // 「这条到底带没带音轨」，喂给 audioDeliveredBy。声明不可信，只有量出来的算数
  const audio = await hasAudioTrack(full)
  if (audio !== null) artifacts.mergeParams(id, { deliveredAudio: audio })
}

/**
 * 定妆照落盘之后挂回资产的 refImages。
 *
 * **这一步必须在 persist 里，不能在 generatePortrait 里。**
 *
 * 原来它写在 generatePortrait 末尾、跟在自己那次 await 后面，条件是
 * 「我等到的这条是 completed」。可收件人从来不止下单的那一个：
 * 进程重启后 `resumeUnfinished()` 凭 jobId 接着收，5 分钟一次的巡检也收，
 * `collect()` 里那道 collecting 闸还会让第二个收件人当场拿着 running 的行返回。
 * 那几条路都会把产物行改成 completed、把文件写进 assets/，
 * **就是不知道这是一张定妆照** —— 于是资产上的 refImages 永远是空的。
 *
 * 对用户那一侧的表现，是这个产品最难查的一类故障：钱扣了、文件在磁盘上、
 * 产物行写着 completed，资产上一张参考图都没有，而且没有任何一处报错。
 * 2026-08-10 有位用户用 Codex 接进来做片就是这样 ——
 * 老城棋室 1 张、红木象棋盘 3 张、温暖写实科技感 1 张全部完成且落盘，
 * 资产上 refImages 都是 0，他的 AI 只能一遍遍轮询等一个永远不会出现的字段。
 * 翻全库：76 张已完成的定妆照里 20 张（26%）是这样丢的，两个用户都中了。
 *
 * persist 是所有收件人唯一的汇合点，挂在这儿才等于「谁收的都算数」。
 * `assetId` 只有 generatePortrait 会填，拿它当「这是定妆照」的标记是准的。
 */
/**
 * 音频产物落回它那张卡：`params.path` 一填，卡就从 350×350 的生成卡变成 350×148 的资源卡，
 * 顶上那条截取 / 变速 / 切分的工具条跟着出现。
 *
 * 挂在 `publishSaved` 里的理由和 `registerPortrait` 一模一样：收件人不止下单那一个
 * （重启后 `resumeUnfinished` 收、巡检 `collectOne` 收），只有这儿是所有收件人的汇合点。
 * 幂等：同一条产物再走一遍，写进去的还是同一个 path。
 */
function landAudioOnNode(a: Artifact): void {
  if (a.kind !== 'audio' || !a.nodeId || !a.path) return
  const n = nodes.get(a.nodeId)
  if (!n || n.type !== 'audio') return
  const seconds = Number(a.params.durationSeconds)
  nodes.update(n.id, {
    params: { ...n.params, path: a.path },
    data: {
      ...n.data,
      ...(Number.isFinite(seconds) && seconds > 0 ? { seconds } : {}),
      // 新出的声音是整段，不是从哪一段源片抽的 —— 卡上那行区间就不该再印旧值
      whole: true, sourceIn: null, sourceOut: null,
      audioArtifactId: a.id, output: a.path, outputAt: Date.now(),
    },
  })
}

/* 3D 产物落回它那张卡：domain/model3d-land.ts 的 landModel3d（展 UV 几套方案的记账也在那儿）。挂在 publishSaved 的理由同上 */

function registerPortrait(a: Artifact): void {
  if (a.kind !== 'image' || !a.assetId || !a.path) return
  const cur = assets.get(a.assetId)
  if (!cur) return
  if (!cur.refImages.includes(a.path)) {
    assets.update(a.assetId, { refImages: [...cur.refImages, a.path] })
  }
  artifacts.select(a.id)
}

/**
 * 把历史上漏挂的定妆照补挂回去。开机扫一次，返回补了几张。
 *
 * 上面那个洞是从第一天就在的，所以光修不够 —— 已经躺在磁盘上的那 20 张
 * 得自己回到资产上，否则用户还得重跑一遍、再付一次钱，
 * 而那笔钱是为**我们**的 bug 付的。
 *
 * 幂等：只补 completed、有 path、且路径还不在 refImages 里的。
 * 反复开机不会重复挂，也不会动用户手填的那些（`assets add --ref`）。
 */
export function backfillPortraits(): number {
  let fixed = 0
  for (const a of artifacts.portraitsCompleted()) {
    const cur = assets.get(a.assetId!)
    if (!cur || !a.path || cur.refImages.includes(a.path)) continue
    assets.update(a.assetId!, { refImages: [...cur.refImages, a.path] })
    fixed++
  }
  return fixed
}

/**
 * 400 + 送出去的图尺寸不在上游收得下的区间 → 把「Invalid video generation request」翻成人话。
 *
 * 两头都要看，而且成因完全不同：
 *   · **太大**：正常情况下走不到这儿 —— `capOne` 已经把每一张都缩到
 *     `VIDEO_IMAGE_EDGE_MAX` 以内了，它兜的是缩失败改送原图那一条岔路。
 *   · **太小**：`capOne` 不管这头，也**不该**管 —— 把 38x38 放大到 301px
 *     是拿一团糊当参考图，那一单会跑通、会扣点，然后交出一个没参考上的画面，
 *     比当场被拒更坏。所以这头只解释、不修图，让用户自己去换那张图。
 *
 * 留着这段是因为上游那句话**一个字都没提图**，用户看到的是一句放之四海皆准的
 * 「请求无效」，只会去翻提示词和参数 —— 2026-08-24 为「太大」连撞 6 次，
 * 2026-08-26 为「太小」连撞 5 次（同一张 38x38 的截图，换了三个模型都一样）。
 *
 * 只在真出界时才说，否则闭嘴透传原文：400 还有别的成因（参数不对、素材类型不对），
 * 逢 400 就赖图片，等于把人从「查参数」骗到「换图」，比不说更坏。
 */
function badImageSizeHint(
  err: GatewayError,
  sizes: ({ which: string; w: number; h: number } | null)[],
): string | null {
  if (err.status !== 400) return null
  const got = sizes.filter((s): s is { which: string; w: number; h: number } => Boolean(s))
  const big = got.filter((s) => Math.max(s.w, s.h) > VIDEO_IMAGE_EDGE_MAX)
  const small = got.filter((s) => Math.min(s.w, s.h) <= VIDEO_IMAGE_EDGE_MIN)
  const say = (l: typeof got) => l.map((s) => `${s.which} ${s.w}x${s.h}`).join('、')
  // 太小排在前面：它是用户连错了一张图，换掉就好；太大是我们缩失败了，两句都出现时先说他能动的那件
  const lines = [
    small.length
      ? `多半是图片太小：${say(small)} —— 上游要求短边大于 ${VIDEO_IMAGE_EDGE_MIN}px，把这张换成大图或者从参考里摘掉。`
      : '',
    big.length
      ? `多半是图片太大：${say(big)} —— 上游收不下超过 ${VIDEO_IMAGE_EDGE_MAX}px 的图。`
      : '',
  ].filter(Boolean)
  if (!lines.length) return null
  return `${lines.join('\n')}这一单没扣点。`
}

/**
 * 走完一次任务：创建 → 立刻存 jobId → 轮询 → 落盘。
 * create 是唯一不可重试的一步，单独包起来强调这点。
 */
async function runJob(
  a: Artifact,
  kind: JobKind,
  create: (clientToken: string) => Promise<Job>,
  dest: Dest,
  opts: GenOptions,
  estimatedPoints?: number,
  /**
   * 下单当场被顶回来时，补一句「为什么」。
   *
   * 只有调用方知道这一单送了什么素材、多大，而 `runJob` 这一层看不见 ——
   * 所以判断留在上面，这儿只负责把它接到用户真正会看见的那句话后面。
   * 返回 null = 没话可说，原样透传上游那句。
   */
  explain?: (err: GatewayError) => string | null,
): Promise<Artifact> {
  let job: Job
  try {
    if (typeof estimatedPoints === 'number' && estimatedPoints > 0) {
      artifacts.mergeParams(a.id, { billingPoints: estimatedPoints })
    }
    opts.beforeSourceSubmit?.()
    beginSubmission(a.id)
    artifacts.mergeParams(a.id, { submission: { stage: 'submitting', clientToken: a.id, at: Date.now() } })
    const owner = deliveryOptions(a).owner ?? 'local:owner'
    if (channelOf('generation') === 'popxtv') artifacts.mergeParams(a.id, { aiChannel: 'popxtv' })
    job = await withSourceMediaContext(owner, a.id, () => create(a.id), opts.beforeSourceSubmit)
    if (!job.id) throw new GatewayError('创建响应缺少任务号', 0)
  } catch (err) {
    // 网络错误（status 0）意味着无法确定任务是否已经创建 —— 绝不自动重试
    const sourceFields = err instanceof GatewayError ? (err.body as { error?: Record<string, unknown> } | undefined)?.error : err instanceof SourceError ? err.extra : undefined
    const notSubmitted = (err instanceof GatewayError || err instanceof SourceError) && ['model_temporarily_unavailable', 'channel_unavailable'].includes(err.code ?? '') && sourceFields?.submitted === false && !sourceFields.jobId
    const uncertain = !notSubmitted && (err instanceof GatewayError && (err.status === 0 || err.status >= 500)
      || err instanceof SourceError && ['source_unreachable', 'source_timeout', 'submission_unknown', 'provider_unavailable', 'internal_error'].includes(err.code)
    )
    const why = err instanceof GatewayError ? explain?.(err) : null
    const msg = uncertain
      ? SUBMISSION_UNCERTAIN + '（' + (err as Error).message + '）'
      : String(err instanceof Error ? err.message : err) + (why ? '\n' + why : '')
    artifacts.mergeParams(a.id, { submission: { stage: uncertain ? 'uncertain' : 'rejected', clientToken: a.id, at: Date.now() } })
    if (channelOf('generation') === 'popxtv' && (err instanceof GatewayError || err instanceof SourceError)) {
      artifacts.mergeParams(a.id, { sourceErrorCode: err.code, sourceRequestId: err instanceof SourceError ? err.requestId : sourceFields?.requestId,
        sourceCreateRequestId: err instanceof SourceError ? err.requestId : sourceFields?.requestId,
        sourceRetryAt: sourceFields?.retryAt, sourceRetryAction: sourceFields?.retryAction, sourceRetryable: sourceFields?.retryable, sourceSubmitted: sourceFields?.submitted,
        sourceErrorJobId: sourceFields?.jobId })
    }
    artifacts.patch(a.id, { status: 'failed', error: msg })
    const failed = artifacts.get(a.id)!
    emit(opts, { type: 'failed', artifact: failed, error: msg })
    return failed
  } finally {
    endSubmission(a.id)
  }

  // 同步写回，这行和上面的 await 之间不能有任何其它 await
  artifacts.patch(a.id, { jobId: job.id, status: 'running' })
  if (job.raw.viaSource === true) artifacts.mergeParams(a.id, {
    sourceCreateRequestId: job.raw.responseRequestId || (typeof job.error === 'object' ? job.error.requestId : null),
  })
  artifacts.mergeParams(a.id, { submission: { stage: 'accepted', clientToken: a.id, at: Date.now() } })
  const queued = artifacts.get(a.id)!
  emit(opts, { type: 'queued', artifact: queued, jobId: job.id, estimatedPoints })

  return collect(queued, kind, job.id, dest, opts, undefined, estimatedPoints)
}

/**
 * 正在收的产物 id。**同一条产物同时只能有一个收件人。**
 *
 * 为什么必须有：现在收件人不止一个了 —— 下单那次自己收，重启后 `resumeUnfinished()` 收，
 * 定时巡检也收。两个收件人同时轮询同一个 jobId，任务完成的那一刻会一起去下载、
 * 一起往同一个路径写文件、一起 `settle()`。扣费那边有 `claimSettle` 兜着，
 * 但两个 writeFile 同时写一个 mp4 是真会写出半截文件的。
 */
const collecting = new Set<string>()

/**
 * 这条产物此刻有没有人正在收。给 `expireStale()` 用 ——
 * 判死之前得先确认不是「正收着、还差最后一下」，否则会把刚要落盘的那条改成失败。
 */
export const isCollecting = (id: string) => collecting.has(id)

/**
 * 跑到一半的进度。**只在内存里，不落库。**
 *
 * 为什么不落库：画布的内容指纹（`canvas.ts` 的 `canvasSig`）把整个 `node.data`
 * 都算进去，进度只要写进 `node.data.run`，每轮 4 秒轮询都会击穿指纹 ——
 * 正在跑的那张卡整卡 `replaceChild`，卡面那套十几秒周期的 CSS 动画
 * **每 4 秒从第 0 帧重启**，永远只播开头一小段。落在这儿、单独走一条顶层字段下发，
 * 指纹就一个字都不用动。顺带还省掉 `mergeParams` 每两秒「全行读 + 整行写」的写放大。
 *
 * 这是秒级易失数据，重启后本来就该重算：`resumeUnfinished()` 会凭 jobId 接着轮询，
 * 第一轮回包就把值填回来了。
 *
 * key 是 **artifactId** 不是 nodeId：量过库，绑镜头的产物占一半以上而它们大多没有
 * nodeId（image 1335 条里只有 326 条有），拿 nodeId 当 key 会漏掉大半张画布。
 */
export interface LiveProgress {
  /** 网关报的真值 0–100，没报就是 null */
  pct: number | null
  stage: string | null
  /** 网关给的中文说明，可直接上屏 */
  message: string | null
  /** 网关侧已耗时（毫秒） */
  elapsedMs: number | null
  /** 这条记录什么时候写的，用来判过期 */
  at: number
  /**
   * 这一单到目前为止出现过的**不同**百分比，按出现顺序。只为了回答一个问题：
   * 上游的 progress 到底是平滑走还是 0→50→100 粗跳。
   *
   * 做这一轮时不知道答案，于是把表达层设计成两种都成立
   * （百分比只显真值不插值，"活着"这个信号交给本地时钟的已跑秒数去扛），
   * 赌哪一种都不用返工。但"不用返工"不等于"不用知道" ——
   * 不记下来的话下一轮还是只能接着猜。
   *
   * 不进库、不上屏，跟着 live 一起老死。
   */
  seq: number[]
  /** 查过几次。**没有它这段序列读不了**：轮询是 2s 起步 ×1.4 退避到 15s 封顶，
   *  只有 3 个值可能是上游粗跳，也可能是我们自己查得太稀 */
  polls: number
}

/**
 * 多久没更新就当它失效。
 *
 * **不能在 `collect` 的 `finally` 里删** —— 那儿的退出有三种，
 * 只有一种是「任务真的完了」：`reapFilmSoon` 那条 6 秒短路径（`run.ts:167`）
 * 每次都是超时退出，而任务还好好跑着。在 finally 里删的话，
 * 每 15 秒巡检一次就把进度抹一次，卡上的数字一闪一闪。
 * 所以改成读的时候按岁数过滤：还在收的会不断刷新 `at`，没人管的自己老死。
 */
const LIVE_TTL_MS = 120_000

const live = new Map<string, LiveProgress>()

function noteProgress(artifactId: string, job: Job) {
  const now = Date.now()
  const prev = live.get(artifactId)
  // 视频的渠道 id 第一次见到就落库：卡片在跑的时候就要按渠道估「还要多久」，等跑完才记就晚了（domain/eta.ts）
  if (job.channelId && !prev) noteVideoChannel(artifactId, job)
  const pct = typeof job.progress === 'number' ? job.progress : null
  const elapsedMs = typeof job.elapsedMs === 'number' ? job.elapsedMs : null
  const seq = prev?.seq ?? []
  // 只记变化。同一个值连查十次是我们查得勤，不是上游动了
  if (pct !== null && seq[seq.length - 1] !== pct) seq.push(pct)
  const polls = (prev?.polls ?? 0) + 1
  live.set(artifactId, {
    pct,
    stage: job.stage ?? null,
    message: job.message ?? null,
    elapsedMs,
    at: now,
    seq,
    polls,
  })
  // 顺手扫掉老的，省一个定时器。同时在跑的最多几十条，这个循环不值得优化
  for (const [k, v] of live) if (now - v.at > LIVE_TTL_MS) live.delete(k)

  /**
   * 终态时打**一行**汇总。`waitForJob` 是先回调再判终态，所以这儿收得到最后一发。
   *
   * 计划里原本写的是"采样打印"，改成一行是因为采样解决不了真正的问题：
   * 一条 20 分钟的视频按 15s 封顶也有 80 发，每发一行就是 80 行噪音，
   * 而要回答的问题（粒度多细）只需要"一共出现过哪几个值"。
   * 采样反而会把答案抹掉 —— 采到的那几个值分不清是上游只给了这几个，还是我们只看了这几个。
   */
  if (job.status === 'completed' || job.status === 'failed') {
    const secs = elapsedMs !== null ? `${Math.round(elapsedMs / 1000)}s` : '?'
    const line = seq.length ? seq.join('→') : '（一次都没报过 progress）'
    console.log(`[progress] ${job.model ?? '?'} ${job.status} ${secs} 查了${polls}发 ${seq.length}个不同值 ${line}`)
  }
}

/** 收完了（成或败都算），把这条的进度撤掉，别让终态卡上留一个 97% 的残影 */
export const clearProgress = (artifactId: string) => live.delete(artifactId)

/** 这一批产物此刻的进度。过期的不给 —— 宁可不显示，也不显示一个停住的数 */
export function liveProgress(ids: string[]): Record<string, LiveProgress> {
  const now = Date.now()
  const out: Record<string, LiveProgress> = {}
  for (const id of ids) {
    const v = live.get(id)
    if (v && now - v.at <= LIVE_TTL_MS) out[id] = v
  }
  return out
}

/**
 * 记下**真正服务这一单的那条渠道**，成也记败也记。
 *
 * `params.channel` 记的是我们**请求**的那条，两者只在指名下单时相等；
 * 交给 auto 路由的那些全挤在一起，看不出是谁给的 —— 而所有兑现判断
 * （`effectiveQuality` 拿实测记录算清晰度降不降档）都要按**服务方**来才成立。
 *
 * 失败的也记，而且更要记：渠道C 在发现接口里自报 `available:true`，
 * 指名下单也照单全收，跑满 131.8 秒才回「可用渠道不存在」（2026-08-11 实测，实扣 0）。
 * 这种「自称能用其实是死的」，只有攒下 `attempts` 才看得出来 ——
 * 否则每次都得像这次一样手工探一遍网关。
 */
function noteRouting(id: string, job: Job) {
  const r = job.routing
  if (!r) return
  artifacts.mergeParams(id, {
    servedBy: r.selected || null,
    channelMode: r.mode || null,
    channelAttempts: (r.attempts || []).map((a) => `${a.channelId}:${a.outcome}`),
  })
}

/**
 * 记下网关侧的真实生成耗时，给「约还需 X 秒」当样本。
 *
 * **必须跟 `noteRouting` 分开走，不能塞进它** —— 它开头是 `if (!r) return`，
 * 而视频压根没有 routing（实测 249 条视频产物 0 条有 `servedBy`）。
 * 合在一起的效果是：等得最久、最需要预估的视频，一条样本都攒不下。
 *
 * 存的是网关报的 `elapsedMs`，比我们自己的 `updatedAt-createdAt` 干净 ——
 * 后者含下载、落盘、结算，还会被后续的 `mergeParams` 往后推。
 * 拿不到就不写，让统计那边退回用时间戳估。
 */
function noteElapsed(id: string, job: Job) {
  if (typeof job.elapsedMs !== 'number' || !(job.elapsedMs > 0)) return
  artifacts.mergeParams(id, { elapsedMs: Math.round(job.elapsedMs) })
  noteVideoChannel(id, job)
}

/**
 * 视频走的是哪条渠道（Job.channelId，网关埋在 parameters 里的 seedanceChannelId）。
 * 单独一个键 `videoChannel`，**不写进 servedBy**：servedBy 是图片那套渠道健康排序的依据（channelHealth），
 * 视频渠道混进去会让它按一条图片根本走不了的渠道做决定。
 */
function noteVideoChannel(id: string, job: Job) {
  if (job.channelId) artifacts.mergeParams(id, { videoChannel: job.channelId })
}

/** 轮询已存在的 jobId 直到终态并落盘。服务重启后的恢复逻辑复用它。 */
async function collect(
  a: Artifact,
  kind: JobKind,
  jobId: string,
  dest: Dest,
  opts: GenOptions,
  waitMs?: number,
  billingPoints?: number,
): Promise<Artifact> {
  const current = artifacts.get(a.id)
  if (current?.status === 'completed' && !current.params.candidateDeliveryPending) return current
  if (Number(current?.params.candidateRetryAt) > Date.now()) return current!
  if (collecting.has(a.id) || (!opts.manual && deliveryRetryDeferred(a.params))) return a
  collecting.add(a.id)
  let generationCompleted = generationAlreadyCompleted(a.params)
  try {
    let done = await waitForJob(kind, jobId, {
      signal: opts.signal,
      timeoutMs: waitMs,
      onProgress: (j) => {
        noteProgress(a.id, j)
        emit(opts, {
          type: 'progress',
          artifact: a,
          status: j.status,
          pct: typeof j.progress === 'number' ? j.progress : null,
          stage: j.stage ?? null,
        })
      },
    }).catch(err => {
      const receipt = savedCompletedResult(a.params, jobId)
      if (err instanceof GatewayError && err.status === 404 && receipt) return receipt
      throw err
    })
    if (current?.status === 'completed' && done.status !== 'completed') {
      const receipt = savedCompletedResult(current.params, jobId)
      if (!receipt) throw new Error('已有图片已交付，等待上游恢复剩余候选')
      done = receipt
    }
    if (current?.params.candidateDeliveryPending) {
      const receipt = savedCompletedResult(current.params, jobId)
      if (receipt?.results?.length) {
        const byIndex = new Map(receipt.results.map(result => [result.index, result]))
        for (const result of done.results ?? []) byIndex.set(result.index, result)
        // A temporarily incomplete fresh response must not turn a four-image task into a single-image overwrite.
        done = {...done, results: [...byIndex.values()], resultCount: Math.max(done.resultCount ?? 0, receipt.resultCount ?? 0)}
      }
    }
    noteRouting(a.id, done)
    noteElapsed(a.id, done)
    if (done.raw.viaSource === true) artifacts.mergeParams(a.id, {
      sourceQueryRequestId: done.raw.responseRequestId || (typeof done.error === 'object' ? done.error.requestId : null),
    })
    if (done.status !== 'completed') {
      /**
       * 「失败」里躺着一张完整的图 —— 捡回来当交付，不算失败（`inlineImage` 那段有实测）。
       *
       * 不重跑、不重新下单，所以一分钱都不多花：字节已经在手里了。
       * 只有图片这一路会这样，视频不会（视频得从 `/video` 端点下载）。
       */
      const inline = kind === 'images' ? inlineImage(done) : null
      if (inline) {
        const saved = await save(a, inline.bytes, kind, dest, chargedPoints(done) ?? null, inline.ext)
        emit(opts, {
          type: 'note',
          message: `上游把图片塞在错误字段里（${Math.round(inline.bytes.length / 1024)} KB），已经捡出来当这一单的交付，没有重跑`,
        })
        emit(opts, { type: 'done', artifact: saved })
        return saved
      }
      const msg = jobErrorMessage(done)
      if (done.raw.viaSource === true) artifacts.mergeParams(a.id, {
        sourceReservedPoints: done.raw.reservedPoints, sourceChargedPoints: done.raw.chargedPoints,
        sourceBillingState: done.raw.billingState, sourceState: done.raw.state, sourceActualModel: done.model,
        sourceOutputCount: done.raw.outputCount,
        ...(typeof done.error === 'object' ? { sourceErrorCode: done.error.code, sourceRequestId: done.error.requestId,
          sourceRetryAction: done.error.retryAction, sourceRetryable: done.error.retryable, sourceErrorJobId: done.error.jobId } : {}),
      })
      // 失败的卡不该还挂着百分比。成功那条相反 —— 留着最后那个 100，
      // 因为 persist 还要下载落盘（大视频要几十秒），这期间「生成已完成」是实话
      clearProgress(a.id)
      artifacts.patch(a.id, { status: 'failed', error: msg, points: chargedPoints(done) ?? null })
      const failed = artifacts.get(a.id)!
      // 网关报了点数就是真花了，如实记一笔；但失败不该由用户买单，当场原路退回。
      // 上游那边半小时内会把这笔退给部署方，所以所有者也不吃亏
      settle(failed)
      const back = refund(failed)
      if (back) emit(opts, { type: 'note', message: `这一镜失败，已退回 ${back} 点` })
      emit(opts, { type: 'failed', artifact: failed, error: msg })
      return failed
    }
    generationCompleted = true
    artifacts.mergeParams(a.id, { completedResult: completedResultReceipt(done) })
    // attempts 要带过来：mergeParams 是整键替换，这儿不带下一次失败就又从 30 秒起步，退避永远长不起来
    const priorAttempts = Number((artifacts.get(a.id)?.params.resultDelivery as { attempts?: unknown } | undefined)?.attempts) || 0
    artifacts.mergeParams(a.id, { resultDelivery: { stage: 'receiving', at: Date.now(), ...(priorAttempts ? { attempts: priorAttempts } : {}) } })
    await persist(a, done, kind, dest, billingPoints)
    artifacts.mergeParams(a.id, { resultDelivery: { stage: 'completed', at: Date.now() } })
    const saved = artifacts.get(a.id)!
    emit(opts, { type: 'done', artifact: saved })
    return saved
  } catch (err) {
    if (artifacts.get(a.id)?.status === 'completed') {
      artifacts.mergeParams(a.id, {candidateRetryAt: Date.now() + 30_000})
      return artifacts.get(a.id)!
    }
    const missingCompleted = generationCompleted && err instanceof GatewayError && err.status === 404
    const msg = missingCompleted
      ? '生成曾已完成，但上游任务记录已失效；需要通过原图或历史记录链接恢复，不能据此判断图片已丢失。'
      : String(err instanceof Error ? err.message : err)
    if (generationCompleted && artifacts.get(a.id)?.status !== 'completed') {
      const at = Date.now()
      /*
       * **每一种接收失败都要退避，不只是「备份失败」那两种。**
       * 2026-09-21 查出来的现场：下载 404（`job_not_found`）走的是这条路，却因为报文里
       * 没有「备份失败」四个字而不写 nextAttemptAt，于是 3 秒一轮的巡检把 14–18 条
       * 十天前的死产物每轮都重拉一遍 —— 每秒约 10 次无效网关请求、每小时约 740 次节点改写，
       * 那几张卡的 updatedAt 永远等于「此刻」。
       *
       * 只退避、不判死：状态一个字不动，卡上仍是「接收失败，后台会继续尝试」，文件哪天在
       * 网关上恢复了照样收回来。首次 30 秒（备份失败 / 任务记录失效那两种照旧从 5 分钟起），
       * 每失败一次翻倍，封顶 1 小时。attempts 记在同一个对象里，进程重启也接得上。
       */
      const prev = (artifacts.get(a.id)?.params.resultDelivery ?? {}) as { attempts?: unknown }
      const attempts = Math.max(0, Number(prev.attempts) || 0) + 1
      const base = msg.includes('备份失败') || missingCompleted ? 5 * 60_000 : 30_000
      const nextAttemptAt = at + Math.min(60 * 60_000, base * 2 ** (attempts - 1))
      artifacts.mergeParams(a.id, { resultDelivery: { stage: 'receive_failed', message: msg, at, attempts, nextAttemptAt } })
    }
    /**
     * 网关说这个 job 不存在，而且它已经落地够久了 —— 这条永远不会有结果了。
     *
     * 不判死的话它会一直挂在 `unfinished()` 里，每一轮巡检都去问一次 404，
     * 画布上那张卡也永远停在「还在跑」。半小时是给「刚下单、网关那边还没同步过来」
     * 留的余地：那种 404 是暂时的，隔一轮就好了。
     */
    const gone = !generationCompleted && err instanceof GatewayError && err.status === 404 &&
      Date.now() - a.createdAt > 30 * 60 * 1000
    if (gone) {
      artifacts.patch(a.id, { status: 'failed', error: msg })
      const failed = artifacts.get(a.id)!
      const back = refund(failed)
      if (back) emit(opts, { type: 'note', message: `任务已不在网关，退回 ${back} 点` })
      emit(opts, { type: 'failed', artifact: failed, error: msg })
      return failed
    }
    /**
     * 判过死的不许再改口。`expireStale()` 到点会把这条写成 failed 并写清扣没扣钱，
     * 而这边的收件人还在等（最长 20 分钟），等超时之后又会把 `error` 覆盖成
     * 「任务 … 超时（1200s），jobId 已保留，可稍后再查」—— 状态是失败、话却是「稍后再查」，
     * 用户看到的就是一张自相矛盾的卡。先来的判决为准。
     */
    if (artifacts.get(a.id)?.status === 'failed') {
      const judged = artifacts.get(a.id)!
      emit(opts, { type: 'failed', artifact: judged, error: judged.error ?? msg })
      return judged
    }
    // 超时/取消：任务可能还在跑，保持 running，下次凭 jobId 继续收
    artifacts.patch(a.id, { error: msg })
    const cur = artifacts.get(a.id)!
    emit(opts, { type: 'failed', artifact: cur, error: msg })
    return cur
  } finally {
    collecting.delete(a.id)
  }
}

// ---------------------------------------------------------------- 出图 / 出片（底层）

/**
 * 一次出图请求要送的全部东西。
 *
 * 为什么把它拆出来：出图的来源现在有三种 —— 镜头静帧（读影片配置）、
 * 角色定妆照（写死的构图模板）、画布上的图片节点（读节点自己的参数）。
 * 三种来源共用的是「怎么下单、怎么落盘、渠道挂了怎么办」，
 * 不同的只是这些字段。塞进同一个 generateStill 的话，那个函数就得同时伺候两套参数来源，
 * 改哪一套都可能悄悄改到另一套。
 */
export interface ImageSpec {
  /** Source and painted black/white mask; persisted for delivery recovery. */
  editMaskComposite?: { source: string; mask: string }
  shotId?: string | null
  assetId?: string | null
  /** 画布上是哪个节点点的这一下 */
  nodeId?: string | null
  filmId?: string | null
  model: string
  prompt: string
  aspectRatio: string
  /** '512' | '1K' | '2K' | '3K' | '4K' */
  quality: string
  /**
   * 指定走哪条渠道；不传就挑最便宜的可用渠道。
   *
   * 存在的理由不是省钱而是**清晰度**：同一个模型在不同渠道兑现的档位不一样
   * （渠道Y 上 nanopro 请 2K/4K 回来的都是 ~1.05 MP，比 1080p 还小），
   * 贵的那条可能才是真给 2K 的。哪条真能给，只能靠实测记录（`params.delivered`）说话
   */
  channel?: string | null
  /** 图片卡上显式选择的模型专属参数；每次按当前模型和渠道 schema 重新校验。 */
  extra?: Partial<ImageExtraParams>
  /** 参考图绝对路径；文件不在了的会被剔掉并出提示，不让整次生成失败 */
  refImages?: string[]
  /** 完成后按这个比例本地裁切；不传就不裁 */
  cropTo?: string | null
  /** 事件文案前缀，例如「第 3 镜静帧」 */
  tag: string
  /** Provider-specific verified request fields (scene, faceList, etc.). */
  requestParams?: Record<string, unknown>
  /** Product charge floor for fallback operations whose upstream reports zero. */
  billingPoints?: number
  /** Optional edit mask for standard image-model fallback operations. */
  mask?: string | null
}

/**
 * Legnext 的图片后续操作。和普通出图分开，是因为它们的计费、源任务、蒙版与返回类型
 * 都由 `/v1/images/operations` 决定，不能伪装成一张带特殊提示词的普通图片卡。
 */
export interface ImageOperationSpec {
  filmId: string
  nodeId: string
  operation: ImageOperationId
  /** job 型操作的来源；image 型操作也优先复用它，避免重新上传已经在上游的结果。 */
  sourceArtifactId?: string | null
  sourceResultIndex?: number | null
  /** 没有上游 job（用户上传图）时使用的本地源图。 */
  sourceImage?: string | null
  /** blend 等初始操作的本地图片。 */
  attachments?: string[]
  mask?: string | null
  prompt?: string
  operationParameters?: Record<string, unknown>
  model?: string | null
  tag?: string
}

export interface StartedImageOperation {
  artifact: Artifact
  done: Promise<Artifact>
  operation: ReturnType<typeof operationView>
}

const operationView = (o: Awaited<ReturnType<typeof discover>>['imageOperations'][number]) => ({
  id: o.id, label: o.label, resultType: o.resultType, points: o.points, enabled: o.enabled,
})

const operationValue = (label: string, key: string, raw: unknown, schema: {
  type: string; values?: Array<string | number | boolean>; min?: number; max?: number; required?: boolean
}) => {
  if (raw === undefined || raw === null || raw === '') {
    if (schema.required) throw new Error(`${label}缺少参数 ${key}`)
    return undefined
  }
  if (schema.type === 'enum') {
    const hit = (schema.values ?? []).find((v) => String(v) === String(raw))
    if (hit === undefined) throw new Error(`${label} 的 ${key} 只能是 ${(schema.values ?? []).join(' / ')}`)
    return hit
  }
  if (schema.type === 'number') {
    const n = Number(raw)
    if (!Number.isFinite(n)) throw new Error(`${label} 的 ${key} 必须是数字`)
    if (schema.min !== undefined && n < schema.min) throw new Error(`${label} 的 ${key} 不能小于 ${schema.min}`)
    if (schema.max !== undefined && n > schema.max) throw new Error(`${label} 的 ${key} 不能大于 ${schema.max}`)
    return n
  }
  if (schema.type === 'string') return String(raw)
  throw new Error(`${label} 有尚未接入的参数类型：${key}=${schema.type}`)
}

/**
 * 校验、落 artifact、启动操作，但不等待生成完成。调用方拿到 artifact.id 后即可回 202。
 * `done` 只轮询已有 job，不会自动重下单。
 */
export async function startImageOperation(
  spec: ImageOperationSpec,
  opts: GenOptions = {},
): Promise<StartedImageOperation> {
  const d = await discover()
  // 图层分离没有出现在 Legnext operations 清单中，
  // 但它有独立的 Seedream image2layer 协议；作为本地虚拟操作保留
  // 同一套 artifact/计费/轮询闭环，避免把它错误映射成 remove-background。
  const virtualLayer: ImageOperation | null = spec.operation === 'layer-separation' ? {
    id: 'layer-separation' as const, label: '图层分离', resultType: 'image' as const,
    points: 6, source: 'image' as const, promptRequired: false,
    attachments: null, mask: false, maskOptional: false, canvas: false,
    parameters: {}, enabled: true,
  } : null
  const virtualEdit: ImageOperation | null = spec.operation === 'edit' ? {
    id: 'edit', label: '元素编辑', resultType: 'image', points: 6,
    source: 'image', promptRequired: true, attachments: null, mask: true,
    maskOptional: false, canvas: true, parameters: {}, enabled: true,
  } : null
  const op = virtualLayer || virtualEdit || d.imageOperations.find((x) => x.id === spec.operation)
  if (!op) throw new Error(`图片操作 ${spec.operation} 当前不存在`)
  if (!op.enabled) throw new Error(op.disabledReason || `${op.label}当前不可用`)

  const prompt = netMentions(String(spec.prompt ?? '').trim(), spec.tag ?? op.label, opts)
  if (op.promptRequired && !prompt) throw new Error(`${op.label}必须填写提示词`)

  const source = spec.sourceArtifactId ? artifacts.get(spec.sourceArtifactId) : null
  const target = nodes.get(spec.nodeId)
  const sourceBelongs = Boolean(source && source.filmId === spec.filmId && (
    source.nodeId === spec.nodeId ||
    (target?.refKind === 'shot' && target.refId && source.shotId === target.refId) ||
    (target?.refKind === 'asset' && target.refId && source.assetId === target.refId)
  ))
  if (spec.sourceArtifactId && !sourceBelongs) {
    throw new Error('操作源产物不存在，或不属于当前卡片')
  }
  if (source && source.status !== 'completed') throw new Error('操作源图还没有生成完成')
  const resultIndex = Number.isInteger(Number(spec.sourceResultIndex)) && Number(spec.sourceResultIndex) >= 0
    ? Number(spec.sourceResultIndex) : undefined

  const fallbackModels = ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gemini-3-pro-image', 'gpt-image-2']
  const usable = (m: typeof d.imageModels[number]) => m.channels?.some((c) => c.available !== false) ?? true
  const fallbackModel = fallbackModels.find((id) => d.imageModels.some((m) => m.id === id && usable(m))) ||
    d.imageModels.find((m) => /(?:nano[-_])?banana(?:[-_].*)?pro/i.test(m.id) && usable(m))?.id
  if (op.source === 'job' && (!source?.jobId || resultIndex === undefined) && !(fallbackModel && spec.sourceImage)) {
    throw new Error(`${op.label}只能用于仍保留上游任务的 MJ/NIJI 候选图`)
  }

  const rawAttachments = (spec.attachments ?? []).filter(Boolean)
  if (op.attachments && (rawAttachments.length < op.attachments.min || rawAttachments.length > op.attachments.max)) {
    throw new Error(`${op.label}需要 ${op.attachments.min}～${op.attachments.max} 张图片`)
  }
  // 本机只做临时中转：源图 / 蒙版 / 附图可能只在云上，先拉回来再判在不在
  await localizeAll([spec.sourceImage, spec.mask, ...rawAttachments.filter((x): x is string => typeof x === 'string')])
  const imageSource = spec.sourceImage && existsSync(spec.sourceImage) ? spec.sourceImage : null
  if (op.source === 'image' && !source?.jobId && !imageSource) throw new Error(`${op.label}需要一张源图`)
  if (op.mask && (!spec.mask || !existsSync(spec.mask))) throw new Error(`${op.label}需要先在画布上涂出蒙版`)
  if (spec.mask && !existsSync(spec.mask)) throw new Error('蒙版文件已经不存在，请重新绘制')
  const attachments = rawAttachments.filter(existsSync)
  if (attachments.length !== rawAttachments.length) throw new Error('有操作素材已经不存在，请重新选择')

  if (spec.operation === 'layer-separation') {
    if (!imageSource) throw new Error('图层分离需要一张可读取的源图')
    // 只能使用网关明确登记为 image2layer 的模型。普通 Seedream 也会命中旧的
    // 模糊正则，但它只返回一张普通图片，不能冒充多层结果。
    const layerModel = d.imageModels.find((m) => /(?:^|[-_])seedream(?:[-_].*)?layer$/i.test(m.id))
    if (!layerModel) throw new Error('当前图片网关没有可用的 Seedream 图层分离模型')
    const layerResult = await produceImage({
      filmId: spec.filmId, nodeId: spec.nodeId, model: layerModel.id,
      prompt: String(spec.prompt ?? ''), aspectRatio: 'auto', quality: '2K',
      refImages: [imageSource], billingPoints: 6, tag: spec.tag || '图层分离',
      requestParams: {
        generateType: 127, modeType: 'image2layer', quality: '2K', ratio: 'auto',
        count: 1, imageList: [imageSource], imageListV2: [{ url: imageSource }],
        imageLabelList: [null], textList: [], videoList: [], audioList: [], infiniteSwitch: 0,
      },
    }, opts)
    const layerArtifact = artifacts.get(layerResult.id) ?? layerResult
    return { artifact: layerArtifact, done: Promise.resolve(layerArtifact), operation: operationView(op) }
  }

  const parameters: Record<string, unknown> = {}
  for (const [key, schema] of Object.entries(op.parameters ?? {})) {
    const raw = spec.operationParameters?.[key] ?? schema.default
    const value = operationValue(op.label, key, raw, schema)
    if (value !== undefined) parameters[key] = value
  }
  const unknown = Object.keys(spec.operationParameters ?? {}).filter((k) => !op.parameters?.[k])
  if (unknown.length) throw new Error(`${op.label}不支持参数：${unknown.join('、')}`)

  // 源站目录刻意不公开内部渠道；图片操作必须按公开 operation 契约直接提交，
  // 不能继续走下面的 Legnext 渠道选择，否则 channels=[] 会把已开放操作误报成不可用。
  if (channelOf('generation') === 'popxtv') {
    const model = spec.model || source?.model || d.imageModelDefault
    if (!model || !d.imageModels.some((m) => m.id === model)) throw new Error('源站没有开放可执行此图片操作的模型')
    assertUsable('image', model, opts.userId)
    if (op.source === 'job' && (!source?.jobId || resultIndex === undefined)) {
      throw new Error(`${op.label}需要一张仍保留源站任务的候选图`)
    }
    if (source?.path) await localize(source.path)
    const generatedSource = source?.path && existsSync(resolve(config.dataDir, source.path))
      ? resolve(config.dataDir, source.path) : null
    const localSource = imageSource || generatedSource
    if (op.source === 'image' && !localSource) throw new Error(`${op.label}需要一张可读取的源图`)
    const owner = opts.userId || films.get(spec.filmId)?.ownerSub || (config.mode === 'single' ? users.owner()?.sub : null)
    if (!owner) throw new Error('源站图片操作缺少本地用户归属，未提交任务')
    const pending = unresolvedMediaRequest(spec.nodeId)
    if (pending) throw new Error('这张卡的原请求尚未确认，请按原请求续接，勿重新生成。本地请求：' + pending)
    const body = sourceMediaBody('images', {
      model, prompt, operation: op.id, operationParameters: parameters,
      sourceJobId: op.source === 'job' ? `${source!.jobId}#${resultIndex}` : undefined,
      attachments: op.source === 'image' ? [localSource!, ...attachments] : attachments,
      mask: spec.mask ?? undefined,
    })
    const a = artifacts.create({
      filmId: spec.filmId, nodeId: spec.nodeId, shotId: source?.shotId ?? null, assetId: null,
      kind: op.resultType === 'text' ? 'text' : 'image', model, prompt,
      params: { ...body, aiChannel: 'popxtv', sourceArtifactId: source?.id ?? null, sourceResultIndex: resultIndex ?? null, ...toolStamp(toolOfOperation(op.id)) },
      userId: owner,
    })
    const done = runJob(a, 'images', (clientToken) => createImageJob({ ...body, model, prompt, clientToken }), destFor(a), opts)
      .then((finished) => {
        if (finished.status === 'completed' && finished.kind === 'image') artifacts.select(finished.id)
        return artifacts.get(finished.id) ?? finished
      })
    return { artifact: a, done, operation: operationView(op) }
  }

  // When a generated GPT/Gemini image has no Legnext task behind it, keep the
  // toolbar operation usable through the same standard image models used by
  // the fallback generation flows. This preserves the source image, mask,
  // task lifecycle and billing contract instead of silently disabling the tool.
  const hasLegnextSource = Boolean(source?.params.channel && d.channels.some((c) =>
    c.id === source.params.channel && c.protocol === 'legnext' && c.supportsAdvancedOperations))
  if ((op.source === 'job' || op.source === 'image') && !hasLegnextSource && fallbackModel) {
    if (source?.path) await localize(source.path)
    const sourcePath = source?.path && existsSync(resolve(config.dataDir, source.path))
      ? resolve(config.dataDir, source.path) : imageSource
    if (!sourcePath) throw new Error(`${op.label}需要一张可读取的源图`)
    const operationPrompt = [
      '以参考图为唯一依据，保持人物身份、构图、场景结构、材质、光线方向和色调不变。',
      op.id === 'outpaint' ? '只向画布外自然扩展内容，原画面像素区域不要改变。' : '',
      ['inpaint', 'edit'].includes(op.id) ? '只修改蒙版区域，蒙版外内容保持完全不变。' : '',
      op.id === 'enhance' ? '只提升清晰度和细节，不改变内容、构图和色彩。' : '',
      prompt,
    ].filter(Boolean).join('\n')
    // The live GPT Image 2.5 routes currently reject multipart masks (400
    // "当前模型不支持蒙版文件"). Keep the operation usable through the
    // image2image edit contract and make the limitation explicit in params;
    // the prompt still scopes the requested change to the painted region.
    const maskSupported = !/^gpt-image-2\.5-/i.test(fallbackModel)
    const result = await produceImage({
      filmId: spec.filmId, nodeId: spec.nodeId, model: fallbackModel,
      prompt: operationPrompt + (spec.mask && !maskSupported
        ? '\n第二张参考图是编辑区域蒙版：白色区域允许修改，黑色区域必须保留。最终只输出第一张原图的编辑结果，不输出蒙版本身。' : ''),
      aspectRatio: '16:9', quality: '1K',
      refImages: spec.mask && !maskSupported ? [sourcePath, spec.mask] : [sourcePath],
      mask: maskSupported ? spec.mask : undefined, billingPoints: op.points,
      editMaskComposite: spec.mask && !maskSupported ? { source: sourcePath, mask: spec.mask } : undefined,
      tag: spec.tag || op.label,
    }, opts)
    artifacts.mergeParams(result.id, {
      operation: op.id,
      operationParameters: parameters,
      fallbackModel: fallbackModel,
      fallbackFromOperation: true,
      ...(spec.mask && !maskSupported ? { maskFallback: 'model-does-not-accept-multipart-mask' } : {}),
    })
    const refreshed = artifacts.get(result.id) ?? result
    return { artifact: refreshed, done: Promise.resolve(refreshed), operation: operationView(op) }
  }

  // 高级操作只走明确声明 supportsAdvancedOperations 的 Legnext 渠道。job 型操作还必须
  // 回到创建源任务的那条渠道：不同渠道即使都叫 Legnext，任务 id 也未必互认。
  const advancedChannels = d.channels.filter((c) =>
    c.available && c.protocol === 'legnext' && c.supportsAdvancedOperations === true)
  const sourceChannelId = typeof source?.params.channel === 'string' ? source.params.channel : ''
  const sourceChannel = sourceChannelId ? advancedChannels.find((c) => c.id === sourceChannelId) : null
  if (op.source === 'job' && sourceChannelId && !sourceChannel) {
    throw new Error('源候选所属的 Legnext 渠道当前不可用，不能把任务号发给另一条渠道')
  }
  const requestedModel = spec.model || source?.model || ''
  const matchingChannel = advancedChannels.find((c) => c.models.includes(requestedModel))
  // job 型操作不能把任务号搬到另一条协议，更不能把 Niji 7 这类仅走
  // midjourney-api 的源任务悄悄改成 Legnext 支持的另一个模型。
  if (op.source === 'job' && !sourceChannel && !matchingChannel) {
    throw new Error('这张候选所用的模型不在当前 Legnext 操作渠道中，不能继续放大或生成变体')
  }
  const channel = sourceChannel ?? matchingChannel ?? advancedChannels[0]
  if (!channel) throw new Error('当前没有可用的 Legnext 图片操作渠道')
  const model = channel.models.includes(requestedModel)
    ? requestedModel
    : channel.models.find((id) => d.imageModels.some((m) => m.id === id))
  if (!model) throw new Error('当前没有能执行图片操作的 MJ/NIJI 模型')
  /*
   * 这条路不经 produceImage，原来停用 / 仅认证那道闸一次都没过（2026-10-07 补）。
   * 放在建产物行之前：拦下来就是一单没下、一行没写，和 produceImage 那边同一个口径。
   */
  assertUsable('image', model, opts.userId)
  const useSourceJob = Boolean(source?.jobId) && (
    op.source === 'job' || source?.params.channel === channel.id ||
    (typeof source?.params.operation === 'string' && source.params.operation !== 'diffusion')
  )
  if (op.source === 'image' && !useSourceJob && !imageSource) {
    throw new Error(`${op.label}需要一张可读取的本地源图`)
  }

  // 对源 job 的逐候选能力以回包为准；老产物没保存这格时交给上游判断，不能凭型号猜。
  if (source && resultIndex !== undefined) {
    const candidate = artifactCandidates(source).find((c) => c.index === resultIndex)
    if (candidate?.availableActions?.length && !candidate.availableActions.includes(op.id)) {
      throw new Error(`这张候选图没有开放「${op.label}」操作`)
    }
    const expires = Number(source.params.actionExpiresAt)
    if (expires > 0 && expires <= Date.now()) throw new Error('这张 MJ/NIJI 候选图的上游操作窗口已经过期')
  }

  // image 源没有 job 时按官方工作台协议作为第一张附件上传。
  if (op.source === 'image' && !useSourceJob && imageSource) attachments.unshift(imageSource)

  const a = artifacts.create({
    filmId: spec.filmId, nodeId: spec.nodeId, shotId: source?.shotId ?? null, assetId: null,
    kind: op.resultType === 'text' ? 'text' : 'image', model, prompt,
    params: {
      operation: op.id, operationParameters: parameters, sourceArtifactId: source?.id ?? null,
      sourceResultIndex: resultIndex ?? null, attachments: attachments.map((p) => relative(config.dataDir, p)),
      actionExpiresAt: 0, channel: channel.id,
      /* 工具身份从操作 id 反推，不收浏览器报上来的 —— 理由见 toolOfOperation */
      ...toolStamp(toolOfOperation(op.id)),
    },
    userId: opts.userId ?? null,
  })

  const done = runJob(
    a, 'images',
    (clientToken) => createImageJob({ clientToken,
      prompt, model, channel: channel.id, operation: op.id, operationParameters: parameters,
      sourceJobId: useSourceJob ? source?.jobId ?? undefined : undefined,
      sourceResultIndex: useSourceJob ? resultIndex : undefined, attachments,
      mask: spec.mask ?? undefined,
    }),
    destFor(a), opts, op.points,
  ).then((finished) => {
    // 图片操作生成的是同一张卡的新版本；文本结果只进操作结果框，不顶掉卡面。
    if (finished.status === 'completed' && finished.kind === 'image') artifacts.select(finished.id)
    return artifacts.get(finished.id) ?? finished
  })

  return { artifact: a, done, operation: operationView(op) }
}

/**
 * 下单之前就死了，也得在库里留下一行。
 *
 * 拉模型清单、挑渠道、算运动参数这几步都排在 `artifacts.create` 前面，
 * 网关一抖就从这儿抛出去 —— 而抛出去的样子是「202 之后永远没有产物」：
 * 调用方的 AI 拿着 poll 地址查一辈子都是空的，空的和「还在跑」长得一模一样。
 * 2026-08-10 那个 Codex 报的「什么都取不回」，有一种就是这个。
 *
 * 所以在这儿补一行 failed 的，把错误原文放进去。**这一行不代表花了钱** ——
 * 单根本没下出去，`points` 就是 0；它存在的唯一意义是让「跑过、挂了、为什么」查得到。
 * 补完照样把原错误抛出去，同步调用方（`?wait=1`、CLI）该看见什么还是什么。
 */
async function beforeOrder<T>(
  work: () => Promise<T>,
  stub: () => Parameters<typeof artifacts.create>[0],
  opts: GenOptions,
): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (!opts.dryRun) {
      const message = err instanceof Error ? err.message : String(err)
      try {
        artifacts.patch(artifacts.create(stub()).id, { status: 'failed', error: message, points: 0 })
      } catch {
        // 连这一行都写不下就算了。记账失败不能盖掉真正的错 —— 那才是要报给人看的那句
      }
    }
    throw err
  }
}

/**
 * 这一单走哪条渠道：指名的先对一遍现报的清单，对不上就当没指名。
 *
 * 渠道是「模型 + 渠道」这个**组合**才成立的东西 —— 渠道03 只接 gpt-image-2，
 * 拿它去请 nanopro，网关回 `400 invalid_channel …与当前模型不兼容`（库里 28 次）。
 * 而渠道是存在节点参数上的，模型换了它不跟着换：画布上换、影片设置里换、
 * 或者用户的 AI 直接把一个渠道名填进来，都会走到这儿。
 *
 * 落回最便宜那条而不是抛错，理由是**它不可能比不指名更贵**：不指名走的就是这一条。
 * 但必须出声 —— 一句 note 说清「你挑的那条接不上这个模型」，
 * 比一个 400 强：那句话看着像上游坏了，其实是我们这边配错了。
 */
/**
 * 近期成败排出来的「健康档」。**全站一起算，跨用户**（用户 2026-08-18 拍的板）。
 *
 * 为什么是分档而不是直接按成功次数排：渠道之间的差价能到六倍
 * （nanopro 在渠道I 是 1 点、渠道C 是 6 点）。纯按成功次数排，
 * 最忙的那条永远第一名，于是每一单都悄悄走贵的 —— 这条产品线上花钱是真花钱。
 * 所以健康只用来**把病的那几条往后挪**，同一档之内照旧最便宜的先上：
 *
 *   2 = 近期成功率 ≥ 80%          → 它现在是好的
 *   1 = 没有近期记录，或者半好半坏 → 不奖不罚（新渠道不该因为没数据被排到最后）
 *   0 = 近期成功率 < 50%（≥2 单） → 往后
 *  -1 = 近期一单没成、且失败 ≥ 2  → 最后。它就是现在这条死的
 *
 * 窗口 6 小时：中转渠道是分钟级抖动的东西（同一条 15:03 回 Cloudflare 错误页、
 * 15:18 回 503、15:57 又好了），拿一周的记录算等于拿上周的天气决定今天穿什么。
 */
const HEALTH_WINDOW_MS = 6 * 60 * 60 * 1000

function healthOf(model: string): (id: string) => number {
  /*
   * 审核拦截不算渠道的账（2026-10-13）：提示词触线跟走哪条渠道无关，算进去的话
   * 一批暴力题材的提示词就能把最稳的那条挤到后面 —— 近 14 天 gpt_c 上的失败 27 条里 25 条是审核。
   */
  const { byModel, byChannel } = artifacts.channelHealth(
    Date.now() - HEALTH_WINDOW_MS, (error) => readFailure(error).cat === 'moderation')
  return (id: string) => {
    // 这个模型自己的记录优先；没有再看这条渠道整体（它可能刚被别的模型用过）
    const s = byModel.get(`${model}\n${id}`) ?? byChannel.get(id)
    const n = s ? s.ok + s.bad : 0
    if (!s || n === 0) return 1
    if (s.ok === 0 && s.bad >= 2) return -1
    const rate = s.ok / n
    if (rate >= 0.8) return 2
    if (rate < 0.5 && n >= 2) return 0
    return 1
  }
}

/**
 * 把渠道清单按健康档重排，**同档之内保持原来的顺序**（`channelsFor` 给的是便宜在前）。
 * `sort` 在 V8 上是稳定的，所以这一句就够，不用自己带下标。
 */
function byHealth(list: string[], model: string): string[] {
  const health = healthOf(model)
  /*
   * 定过渠道策略的模型（channel-policy.ts），健康档**只降不升**：「近期成功率 ≥ 80%」那一档跟
   * 「没记录」并成一档。否则 gpt_c 一天里错一单（75% → 档 1），刚兜过两单底的 x08（100% → 档 2）
   * 就会反超成默认 —— 而用户定的是 gpt_c 默认、x08 兜底。真病了（档 0 / -1）照样往后挪。
   */
  const rank = imageChannelPolicy(model) ? (id: string) => Math.min(health(id), 1) : health
  return [...list].sort((a, b) => rank(b) - rank(a))
}

async function pickChannel(
  model: string,
  wanted: string | null | undefined,
  opts: GenOptions,
  /** 这一单要哪一档清晰度。auto 路由要用它挑渠道 —— 最便宜那条未必给得出 */
  wantQuality?: string | null,
  requirements: ImageChannelRequirements = {},
  /**
   * 这一单要哪个画幅。和清晰度同一个道理，而且这个更硬：
   * 档位不对最多是降一档出图，**画幅不对是直接 400、一张都出不来**。
   *
   * 2026-09-16 花 1 点验出来的：720全景锁 2:1，模型 gpt-image-2 的声明里有 2:1，
   * 但它下面 8 条渠道里偏偏最便宜的 ip233 只给
   * 1:1 / 16:9 / 9:16 / 4:3 / 3:4 —— 于是每一发都回
   * `400 channel_parameter_unsupported`。另外 7 条都能出 2:1。
   * 「模型的声明」和「渠道真给得出的」不是一回事，这条 /api/models 的注释里早写过，
   * 挑渠道这儿漏了。
   */
  wantRatio?: string | null,
): Promise<string | undefined> {
  const all = await channelsFor(model)
  const cheapFirst = await channelsFor(model, requirements)
  if (!cheapFirst.length && all.length && (requirements.editing || requirements.protocols?.length)) {
    const why = [
      requirements.editing ? '接收参考图' : '',
      requirements.protocols?.length ? `协议 ${requirements.protocols.join('/')}` : '',
    ].filter(Boolean).join('并满足')
    throw new Error(`${model} 当前没有能${why}的可用图片渠道`)
  }
  const list = byHealth(cheapFirst, model)
  // 定过渠道策略的模型不交给网关的 auto：它不知道我们停了哪条，会照样挑到 x03（channel-policy.ts）
  const policy = imageChannelPolicy(model)
  if (policy && !list.length) {
    throw new Error(`${model} 现在没有能用的图片渠道（${policy.deny.join('、')} 已停用，不改走自动路由）`)
  }
  const { channels } = await discover()
  const cap = (id: string) => channels.find((c) => c.id === id)
  const points = (id: string) => {
    const channel = cap(id)
    return channel ? imageChannelPoints(channel, model, requirements.extra) : null
  }

  // 健康档把最便宜那条挤下去了就说一句。这是**服务端替他改了主意**，
  // 不出声的话，账单上多出来的那几点没有任何解释
  if (!wanted && list[0] && cheapFirst[0] && list[0] !== cheapFirst[0]) {
    emit(opts, {
      type: 'note',
      message: `${cheapFirst[0]} 近 6 小时在这个模型上一直失败，这次先走 ${list[0]}` +
        `（${points(cheapFirst[0]) ?? '?'} 点 → ${points(list[0]) ?? '?'} 点每张）`,
    })
  }

  if (wanted && !list.includes(wanted)) {
    emit(opts, {
      type: 'note',
      message: `渠道 ${wanted} 不接 ${model} 或不兼容这次的参考图/专属参数（能接的：${list.join('、') || '一条都没有'}），` +
        `这次改走 ${list[0] ?? '自动路由'}。节点上那格渠道该重挑一次`,
    })
    return list[0]
  }
  // 指名的照走。它给不出请求的那一档也不替他换 —— 指名的意思就是「我要这条」，
  // 那一档会在下面被降到这条渠道真给得出的档位，并且说出来（见 produceImage）
  if (wanted) return wanted

  /**
   * auto：挑**最便宜的、而且给得出这一档的**那条，不是无脑最便宜那条。
   *
   * 这一行是 2026-08-13 网关开始报 `imageSizes` 之后才写得出来的。在那之前
   * 「最便宜」和「给得出」是同一个词，因为我们根本不知道渠道Y 只给 1K ——
   * 106 次 2K/4K 请求全部回 1.06 MP，钱花了，档位没兑现，而且要 82 条记录之后
   * `effectiveQuality` 才学得会。
   *
   * 换贵的这件事**必须说出来**：nanopro 在渠道I 是 1 点、渠道C 是 6 点，
   * 六倍的差价不能因为「他选了 4K」就悄悄发生。说了他还能改回低一档。
   */
  // 画幅先筛：给不出这个画幅的渠道一律出局（不是「换一档」，是 400）
  const ratioOk = (id: string) => {
    const rs = cap(id)?.aspectRatios ?? []
    return !wantRatio || !rs.length || rs.includes(wantRatio)
  }
  const usable = list.filter(ratioOk)
  if (wantRatio && !usable.length && list.length) {
    throw new Error(`${model} 当前没有能出 ${wantRatio} 画幅的渠道（能接这个模型的：${list.join('、')}）`)
  }
  if (wantRatio && usable.length && usable[0] !== list[0]) {
    emit(opts, {
      type: 'note',
      message: `${list[0]} 出不了 ${wantRatio}（它只给 ${(cap(list[0])?.aspectRatios ?? []).join('/') || '未知画幅'}），` +
        `这次走 ${usable[0]}（${points(list[0]) ?? '?'} 点 → ${points(usable[0]) ?? '?'} 点每张）`,
    })
  }
  const pool = usable.length ? usable : list
  const fit = pool.find((id) => {
    const sizes = cap(id)?.imageSizes ?? []
    return !wantQuality || !sizes.length || sizes.includes(wantQuality)
  })
  if (fit && pool[0] && fit !== pool[0]) {
    const cheap = pool[0]
    emit(opts, {
      type: 'note',
      message: `${cheap} 只给 ${(cap(cheap)?.imageSizes ?? []).join('/') || '未知档位'}，出不了 ${wantQuality}，` +
        `这次走 ${fit}（${points(cheap) ?? '?'} 点 → ${points(fit) ?? '?'} 点每张）。` +
        `不想多花就把清晰度降到 ${(cap(cheap)?.imageSizes ?? []).join('/') || '低一档'}`,
    })
  }
  return fit ?? pool[0]
}

/**
 * 下单之前的最后一道网：句子里不许再剩花括号。
 *
 * 挂在 `produceImage` / `produceVideo` 上而不是挂在各条上层路上，理由和 `markShotSynced`
 * 一模一样 —— 那两个是**所有**出图出片的必经之路，挂在上层任何一处都会漏掉别的路。
 * 2026-08-25 之前漏掉的那条就是分镜表（`generateStill` / `generateMotion`），
 * 症状是花括号原样进模型、画面里可能真写着「Image 2」，而提示词框里看着一切正常。
 *
 * 这一层**只摘不拦**（理由在 `stripMentions` 上）。真要拦的那种在上层就抛掉了：
 * 画布走 `withMentions`，分镜表走下面的 `shotMentions`，两处都在花钱之前。
 * 所以正常情况下这道网一条都不会响 —— 它响了就说明有第三条路没接上，那条 note 就是线索。
 */
function netMentions(prompt: string, tag: string, opts: GenOptions): string {
  const r = stripMentions(prompt)
  for (const m of r.notes) emit(opts, { type: 'note', message: `${tag}：${m}` })
  return r.prompt
}

/** Validate actual source files before resizing, trimming or making a paid request. */
async function assertMediaInput(limits: MediaLimits, prompt: string, bundle: { images: string[]; videos: string[]; audios: string[] }, prepare = false) {
  const errors = mediaInputErrors(limits, { prompt, images: bundle.images.length, videos: bundle.videos.length, audios: bundle.audios.length })
  if (errors.length) throw new Error(errors.join(' '))
  const files = await Promise.all(Object.entries(bundle).flatMap(([key, list]) => list.map(async path => {
    // 本机只做临时中转：参考素材可能只在云上，先拉回来；云上也没有才是真不在了
    if (!(await localize(path))) throw new Error('参考素材已不存在，请重新选择：' + basename(path))
    const kind = key === 'images' ? 'image' : key === 'videos' ? 'video' : 'audio'
    const needsProbe = kind === 'image'
      ? limits.imagePixels != null || limits.imageWidthMin != null || limits.imageAspectMin != null || limits.imageFormats?.length
      : kind === 'video'
        ? limits.timedMax != null || limits.videoWidthMin != null || limits.videoAspectMin != null || limits.videoFormats?.length || limits.videoCodecs?.length || limits.videoFpsMin != null
        : limits.audioDurationMax != null || limits.audioFormats?.length
    const meta = needsProbe ? await probe(path) : null
    return {
      kind,
      name: basename(path),
      bytes: statSync(path).size,
      width: meta?.width,
      height: meta?.height,
      duration: meta?.duration,
      // The upload path preserves the extension; ffprobe supplies the actual
      // stream facts used by the H3 codec/fps checks.
      format: extname(path).replace(/^\./, '').toLowerCase() || meta?.format,
      codec: meta?.codec,
      audioCodec: meta?.audioCodec,
      fps: meta?.fps,
    }
  })))
  const fileErrors = mediaInputErrors(limits, { files, prepareAudio: prepare, prepareImages: prepare, prepareVideos: prepare })
  if (fileErrors.length) throw new Error(fileErrors.join(' '))
}

/** 出一张图。重复调用 = 重抽，产生新版本，旧版本保留。 */
export async function produceImage(spec: ImageSpec, opts: GenOptions = {}): Promise<Artifact> {
  opts.beforeSourceSubmit?.()
  if (channelOf('generation') === 'popxtv' && opts.modelFallback) return withMediaModelFallback('image', spec, opts, produceImage)
  // 后台停用的、以及「仅认证用户」而这个人没认证的，在这儿就拦下 ——
  // 清单里滤掉/标灰都拦不住手上记着 id 的调用方（见 domain/models.ts）
  assertUsable('image', spec.model, opts.userId)
  if (channelOf('generation') === 'popxtv') {
    if (spec.editMaskComposite) throw new Error(MEDIA_UNAVAILABLE.references)
    await localizeAll([...(spec.refImages ?? []), ...(spec.mask ? [spec.mask] : [])])
    // 源站目录就是这条执行路径的参数契约。复用统一翻译器，避免把卡片的
    // renderQuality 无条件改名成 quality，也避免把 Seedream 的 size 错写成 imageSize。
    opts.beforeSourceSubmit?.()
    const params = await imageParams(spec.model, {
      aspectRatio: spec.aspectRatio,
      quality: spec.quality,
      editing: Boolean(spec.refImages?.length || spec.mask),
      extra: spec.extra,
    })
    opts.beforeSourceSubmit?.()
    const discovery = await discover()
    const model = discovery.imageModels.find(m => m.id === spec.model)!
    const raw = { ...(spec.requestParams ?? {}) }
    let requestParams: Record<string, unknown> | undefined
    if (Object.keys(raw).length) {
      const unsupported = Object.keys(raw).filter(key => !model.parameters?.[key])
      if (unsupported.length) throw new Error(`本地下单前校验：${model.label || model.id} 的源站目录未声明玩法参数 ${unsupported.join('、')}；本次未提交生成。`)
      for (const [key, value] of Object.entries(raw)) {
        if (key in params && params[key as keyof typeof params] !== value) throw new Error(`本地下单前校验：图片参数 ${key} 与卡片标准参数冲突；本次未提交生成。`)
      }
      requestParams = Object.fromEntries(Object.entries(raw).filter(([key]) => !(key in params)))
      if (!Object.keys(requestParams).length) requestParams = undefined
    }
    return produceSourceMedia('images', spec, { model: spec.model, prompt: spec.prompt, ...params, referenceImages: spec.refImages, mask: spec.mask, requestParams }, opts)
  }
  // 就地换掉，因为下面记 artifact 行、发 createImageJob 各引用了一次 spec.prompt ——
  // 只改其中一处的话，库里存的和真送出去的就是两句话，而对账全靠库里那句
  spec = { ...spec, prompt: netMentions(spec.prompt, spec.tag, opts) }

  const inputModel = (await discover()).imageModels.find(m => m.id === spec.model)
  if (inputModel) await assertMediaInput(mediaLimits(inputModel, 'image'), spec.prompt, { images: spec.refImages ?? [], videos: [], audios: [] })

  await localizeAll(spec.refImages ?? []) // 本机只做临时中转：没走上面那道校验的（模型不在清单里）也得先拉回来
  const present = (spec.refImages ?? []).filter((p) => {
    if (existsSync(p)) return true
    emit(opts, { type: 'note', message: `参考图缺失，本次跳过：${p}` })
    return false
  })

  /**
   * 参考图先垫成目标画幅再送 —— 附件的画幅会盖过 aspectRatio 参数，理由和实测数据
   * 都写在 `fitReference` 上。这一步是静默的：它不是「出了问题在补救」，
   * 而是「本来就该这么下单」，没有任何需要告诉调用方的东西。
   *
   * **垫不动就送原图，不要让这一步掀桌子。** 垫图是优化不是前提：
   * 最坏的结果不过是渠道回来的比例不准（`normalizeAspect` 在后面兜底），
   * 而抛在这儿是整条任务连 artifact 行都没建就死了 —— 调用方看到的是
   * 「accepted 之后永远没有产物」，比一张比例不对的图难查一百倍。
   */
  const padded = await Promise.all(
    present.map((p) =>
      fitReference(p, ratioOf(spec.aspectRatio)).catch((err: unknown) => {
        emit(opts, { type: 'note', message: `参考图垫画幅失败，改送原图：${p}（${err instanceof Error ? err.message : String(err)}）` })
        return p
      }),
    ),
  )

  // 字节大小未在当前上游能力发现中声明，不能在本地擅自压缩或打回。
  // 让选定渠道自行校验；若它确有模型/渠道限制，真实错误会回到调用方。
  const attachments = padded

  // 记的是原图不是垫过的那份：缓存文件随时可能被清掉，而「这一镜参考了谁」要长期成立
  const rels = present.map((p) => relative(config.dataDir, p))
  // 卡片继续保存用户选的版本；只有这一单的请求与 Artifact 记录真实执行版本。
  let executionModel = spec.model

  /**
   * 这一单送出去的参数 —— **按哪条渠道现算，不是算一次给所有渠道用**。
   *
   * 清晰度是「模型 × 渠道」的属性：nanopro 报 1K/2K/4K，渠道Y 报 imageSizes ["1K"]。
   * 送一个它给不出的档，2026-08-13 起是 `400 channel_parameter_unsupported`
   * （实测：4K 打给渠道Y，扣费 0）—— 在那之前是回一张 1376×768 的图当作 4K 交差。
   * 两种下场都不能要，所以下单前就降到它真给得出的那档。
   *
   * 换渠道重试那一段**必须重算这一份**：原来是把首选渠道那份 params 原样再送一遍，
   * 于是「渠道I 超时 → 改走渠道Y」拿着 4K 撞上 400 —— 探针实测就是这么两连挂的。
   * 降档的话会说出来（emit 一句），因为它是「你要的和你得到的」不一致，不能悄悄发生。
   */
  const orderFor = async (
    ch: string | undefined,
    extra = spec.extra,
  ) => {
    const d = await discover()
    const cap = ch ? d.channels.find((c) => c.id === ch) : null

    /*
     * 三种画幅控制必须分开：独立参数、仅出站提示词、确实没有可靠控制方式。
     * Seedream 属于第二种，不能因为 schema 没有 aspectRatio 就向用户报“不支持”。
     */
    const mm = d.imageModels.find((x) => x.id === executionModel)
    const aspect = mm ? imageOptions(mm) : null
    if (mm && aspect?.aspectRatioControl === 'none' && spec.aspectRatio && spec.aspectRatio !== AUTO_ASPECT && spec.aspectRatio !== '1:1') {
      emit(opts, {
        type: 'note',
        message: `${spec.tag}：${mm.label ?? spec.model} 目前没有可靠的画幅控制方式，${spec.aspectRatio} 无法保证 —— ` +
          '有参考图就跟着参考图的比例走，一张都没有的话回来是 1:1。要卡准画幅就换个模型',
      })
    }
    const low = channelQuality(spec.quality, cap)
    if (low) {
      emit(opts, {
        type: 'note',
        message: `${spec.tag}：${cap?.label ?? ch} 只给 ${(cap?.imageSizes ?? []).join('/')}，` +
          `${spec.quality} 在这条渠道上下不了单，这一单按 ${low} 走。要更高的档就换一条渠道`,
      })
    }
    // 实测那一层（`effectiveQuality`）挑完还要再夹一次：它是按历史交付像素挑的，
    // 挑出来的那一档未必在这条渠道的声明集合里 —— 而现在不在就是 400。
    // 两层的次序是「声明 → 实测 → 声明兜底」，最后送出去的一定是这条渠道认的值
    const learned = effectiveQuality(executionModel, low ?? spec.quality, ch)
    const quality = channelQuality(learned, cap) ?? learned

    // editing：有参考图就是「对着一张图再画一张」，保真度参数只有这种时候能送
    return {
      params: await imageParams(executionModel, {
        aspectRatio: spec.aspectRatio, quality, editing: attachments.length > 0,
        extra, channelProtocol: cap?.protocol,
      }),
      /*
       * Legnext 的普通文生图也是一项 operation。官方工作台会明确送
       * `operation=diffusion&operationParameters={}`；只送模型参数虽然能拿到 jobId，
       * 真正提交 MJ 时却会异步落成“无效参数”。别让“创建成功”掩盖协议缺项。
       */
      operation: cap?.protocol === 'legnext' ? 'diffusion' as const : undefined,
      // 只把画幅声明拼到真正发往上游的那一句；artifact / 卡片仍保存用户原文。
      prompt: (() => {
        const prompt = mm ? imagePromptForAspect(mm, spec.prompt, spec.aspectRatio) : spec.prompt
        if (mm) { const errors = mediaInputErrors(mediaLimits(mm, 'image'), { prompt, images: attachments.length }); if (errors.length) throw new Error(errors.join(' ')) }
        return prompt
      })(),
    }
  }

  // 这两步都要问网关，也都可能抛。抛了就留一行 failed 的，别让调用方对着空列表查（见 beforeOrder）
  const { params, channel, prompt: outboundPrompt, requirements, operation } = await beforeOrder(
    async () => {
      // 渠道先定：清晰度降不降档要按**这条渠道**的实测记录算（见 effectiveQuality）。
      // 同一个模型在不同渠道能差三倍点数，默认挑最便宜的；调用方指名了、
      // 而且那条真接这个模型，就听它的（见 pickChannel）。
      // 要哪一档也要一起送进去 —— 最便宜那条未必给得出（渠道Y 只给 1K）
      const d = await discover()
      executionModel = imageExecutionModelForReferences(d, spec.model, attachments.length > 0)
      if (executionModel !== spec.model) {
        // 这是上游传输层的兼容版本，不是用户主动选择另一个模型：超管隐藏旧型号只应
        // 影响选择器，不能反过来把当前仍唯一可用的参考图通道封死。用户选中的 V8.2
        // 仍在卡片上，Artifact 则如实记录这单真正执行的 V7。
        emit(opts, {
          type: 'note',
          message: `${spec.tag}：Legnext 当前的 V8.2/V8.1 参考图直连都会失败，本次首单改用已实测可用的 Midjourney V7；` +
            '卡片设置不变，也不会先提交 V8.2 再重试。',
        })
      }
      const model = d.imageModels.find((m) => m.id === executionModel)
      if (!model) throw new Error(`图片模型 ${executionModel} 当前不可用`)

      /*
       * 有参考图时，「把图送进去」比卡上遗留的速度档优先。MJ / NIJI 的速度和参考图
       * 恰好分属两条协议；以前 apply_ops 只补 referenceMode、不清 speedMode，就会先后撞上
       * “没有参考图渠道”与“两个参数不能同时生效”两道错误。这里是所有入口共用的最后闸：
       * 参考图模式声明了协议就按它收窄；没有参考图模式时，才按用户显式选的渠道收窄。
       */
      const refProtocols = attachments.length
        ? (model.parameters.referenceMode?.channelProtocols ?? []).filter(Boolean)
        : []
      const wantedProtocol = spec.channel
        ? d.channels.find((c) => c.id === spec.channel && c.models.includes(executionModel))?.protocol
        : undefined
      const preferredProtocols = refProtocols.length
        ? refProtocols
        : wantedProtocol ? [wantedProtocol] : []
      const normalized = imageExtraValuesForProtocols(model, spec.extra, preferredProtocols)
      if (normalized.removed.length) {
        const labels = normalized.removed.map((key) => model.parameters[key]?.label || key)
        emit(opts, {
          type: 'note',
          message: `${spec.tag}：为兼容${attachments.length ? '参考图' : `渠道 ${spec.channel}`}，` +
            `本次已忽略旧的${labels.join('、')}设置；不会再让互斥参数把任务挡在下单前`,
        })
      }
      const requirements: ImageChannelRequirements = {
        protocols: imageRequiredProtocols(model, normalized.value),
        editing: attachments.length > 0,
        extra: normalized.value,
      }
      const channel = await pickChannel(executionModel, spec.channel, opts, spec.quality, requirements, spec.aspectRatio)

      // 指名了一条给不出这一档的渠道时，把请求降到它真给得出的那档再下单。
      // 照送的话是 400 —— 网关 2026-08-13 起会顶回来（实测：4K 打给渠道Y 是
      // `400 channel_parameter_unsupported`，扣费 0）。就算它肯收，回来的也还是那张 1K 图，
      // 而记录、账单、`effectiveQuality` 的判据里会留下一条从没发生过的 4K
      return { ...(await orderFor(channel, normalized.value)), channel, requirements }
    },
    () => ({
      shotId: spec.shotId ?? null,
      assetId: spec.assetId ?? null,
      nodeId: spec.nodeId ?? opts.nodeId ?? null,
      filmId: spec.filmId ?? null,
      kind: 'image' as const,
      model: executionModel,
      prompt: spec.prompt,
      params: { attachments: rels, ...(executionModel !== spec.model ? { requestedModel: spec.model } : {}) },
      userId: opts.userId ?? null,
    }),
    opts,
  )

  const finalImageModel = (await discover()).imageModels.find(m => m.id === executionModel)
  if (finalImageModel) await assertMediaInput(mediaLimits(finalImageModel, 'image'), outboundPrompt, { images: attachments, videos: [], audios: [] })

  if (opts.dryRun) {
    emit(opts, { type: 'note', message: `[dry-run] ${spec.tag} ${executionModel}@${channel ?? 'auto'} ${JSON.stringify(params)}，参考图 ${attachments.length} 张` })
    return null as unknown as Artifact
  }

  // p 默认是首选渠道那一份；换渠道重试时传它自己那一份（清晰度可能不一样，见 orderFor）
  const row = (ch: string | undefined, p = params, op = operation) => ({
    shotId: spec.shotId ?? null,
    assetId: spec.assetId ?? null,
    nodeId: spec.nodeId ?? opts.nodeId ?? null,
    filmId: spec.filmId ?? null,
    kind: 'image' as const,
    model: executionModel,
    prompt: spec.prompt,
    params: { ...p, channel: ch,
      ...(spec.editMaskComposite ? { editMaskComposite: {
        source: relative(config.dataDir, spec.editMaskComposite.source), mask: relative(config.dataDir, spec.editMaskComposite.mask),
      } } : {}),
      ...(spec.requestParams ? { requestParams: spec.requestParams } : {}), ...(spec.cropTo ? {candidateCropTo: spec.cropTo} : {}), ...(op ? { operation: op } : {}), attachments: rels,
      ...(executionModel !== spec.model ? { requestedModel: spec.model } : {}),
      ...toolStamp(opts.tool) },
    userId: opts.userId ?? null,
  })

  const a = artifacts.create(row(channel))
  let done = await runJob(
    a,
    'images',
    (clientToken) => createImageJob({ clientToken,
      prompt: outboundPrompt, model: executionModel, channel, attachments, ...params,
      requestParams: spec.requestParams,
      mask: spec.mask ?? undefined,
      operation, operationParameters: operation ? {} : undefined,
    }),
    destFor(a),
    opts,
    spec.billingPoints,
  )

  // 发现接口的 available 不代表真能用（gemini_c 报 available 却直接失败过，
  // 后来轮到 gemini_y 这么干）。任务已确定失败、扣费为 0，这时换一条路重来是安全的。
  //
  // 顺着**剩下的渠道**一条条试，最后才是 auto —— 以前是第一档挂了就直接跳 auto，
  // 而 auto 空掉的时候整单就废了：nanopro 明明还有一条更贵但一直开着的渠道没走过。
  // 「更贵」这件事在这里是可接受的：用户已经为这一单等了，重来一次比失败便宜。
  //
  // 剩下那几条也按健康档排一次（`byHealth`）。首选是便宜在前，但**这里已经在失败之后**：
  // 便宜那条刚刚挂了，紧挨着它的下一条常常是同一家的另一个分组，接着挂第二遍纯属浪费一次往返。
  if (channelOf('generation') !== 'popxtv' && done.status === 'failed' && (done.params.submission as {stage?: string} | undefined)?.stage !== 'uncertain' && channel && isChannelUnavailable(done.error)) {
    const rest = byHealth(
      (await channelsFor(executionModel, requirements)).filter((c) => c !== channel),
      executionModel,
    )
    // 定过渠道策略的模型不垫 auto 那一档，理由同 pickChannel
    for (const next of [...rest, ...(imageChannelPolicy(executionModel) ? [] : [undefined])]) {
      emit(opts, { type: 'note', message: `渠道 ${channel} 不可用，改走 ${next ?? '自动路由'} 重试（点数可能更高）` })
      // 换一条渠道就得重算一次参数：它未必给得出首选那条的清晰度，
      // 拿旧的那份原样再送是 400 channel_parameter_unsupported（这条路实测撞过）。
      // 算不出来（网关又抖了）就收手，留着上一行 failed 的给人看，别把真正的错盖掉
      let p
      try {
        p = await orderFor(next, requirements.extra)
      } catch (err) {
        emit(opts, { type: 'note', message: `换渠道重试前拉参数又失败了：${err instanceof Error ? err.message : String(err)}` })
        break
      }
      const retry = artifacts.create(row(next ?? 'auto', p.params, p.operation))
      done = await runJob(
        retry,
        'images',
        (clientToken) => createImageJob({ clientToken,
          prompt: p.prompt, model: executionModel, channel: next, attachments, ...p.params,
          requestParams: spec.requestParams,
          mask: spec.mask ?? undefined,
          operation: p.operation, operationParameters: p.operation ? {} : undefined,
        }),
        destFor(retry),
        opts,
        spec.billingPoints,
      )
      if (!(done.status === 'failed' && (done.params.submission as {stage?: string} | undefined)?.stage !== 'uncertain' && isChannelUnavailable(done.error))) break
    }
  }

  /**
   * 交付尺寸（`params.delivered`）已经在 `save()` 里记好了 —— 那儿才是所有收件路
   * 都必经的地方，理由见 `noteDelivered`。这儿只剩裁切，因为裁切**只属于下单那一次**：
   * 它要 `spec.cropTo`，而恢复路径手里只有一行产物，根本不知道当初想裁成什么比例。
   *
   * 存在 params 里而不是新开一列：加列要停机演练，
   * 而这本来就是「这一单是怎么下的、回来了什么」的一部分，跟 params 同源。
   */
  if (done.status === 'completed' && done.path) {
    // 垫过参考图之后渠道基本会直接回对的比例；这一刀是兜底（纯文生图没得垫），
    // 不裁的话比例不符的首帧喂给视频模型会被裁掉或拉伸，人物就变形了
    if (spec.cropTo && done.params.trustedOutput) {
      // 国际 Seedream 文生图：下单时已按精确比例要了尺寸，回来差一点也不裁 —— 裁了官方就不认了（byteplus-image.ts 文件头）
      const [w, h] = (await imageSizeOf(resolve(config.dataDir, done.path)) ?? '').split('x').map(Number)
      const want = ratioOf(spec.cropTo)
      if (w && h && Math.abs(w / h - want) / want > 0.01) {
        emit(opts, { type: 'note', message: `${spec.tag}：回来的是 ${w}x${h}，和 ${spec.cropTo} 差了一点；这张是官方可信原图，不裁` })
      }
    } else if (spec.cropTo && !(done.params.candidateCropTo && artifactCandidates(done).length)) {
      const candidateRows = artifactCandidates(done)
      if (candidateRows.length) {
        /*
         * 四候选必须整批裁。同一单里只裁当前 path，切主图后另外三张就会跳回原比例；
         * 更隐蔽的是候选元数据还会继续报裁前尺寸。四张逐一更新，仍只是一条 artifact。
         */
        const changed: { path: string; from: string; to: string }[] = []
        const normalized: ArtifactCandidate[] = []
        for (const c of candidateRows) {
          const full = resolve(config.dataDir, c.path)
          const r = await normalizeAspect(full, ratioOf(spec.cropTo))
          const measured = await imageSizeOf(full)
          const [w, h] = (measured ?? '').split('x').map(Number)
          normalized.push({ ...c, width: w || c.width, height: h || c.height, size: measured ?? c.size })
          if (r.changed) changed.push({ path: c.path, from: r.from, to: r.to })
        }
        if (changed.length) {
          const selected = normalized.find((c) => c.path === done.path)
          artifacts.mergeParams(done.id, {
            candidates: normalized,
            croppedCandidates: changed,
            ...(selected?.size ? { cropped: selected.size } : {}),
          })
          emit(opts, {
            type: 'note',
            message: cropNote(spec, changed[0]!.from, changed[0]!.to) +
              `；同批 ${candidateRows.length} 张候选已经全部按同一画幅处理`,
          })
          // persist 已归档的是裁前文件；变过的每一张都覆盖上去，切主图后才不会远端 404/旧图。
          // 只有一张成功落盘的残批也走这里：它仍有 candidate 元数据，若落到下面的
          // 单图分支只会更新 artifact.cropped，卡片尺寸却继续显示裁前值。
          await Promise.all(changed.map((c) => archive(c.path)))
          done = artifacts.get(done.id)!
        }
      } else {
        const abs = resolve(config.dataDir, done.path)
        const r = await normalizeAspect(abs, ratioOf(spec.cropTo))
        if (r.changed) {
        /**
         * 裁完的尺寸单开一个键，**不覆盖 `delivered`**。
         *
         * 两个消费者要的是两个数，之前只存了一个：
         *   - `deliveredBy` / `effectiveQuality` 问的是「这条渠道**兑现**了多大」，
         *     要裁**之前**的 —— 上面那段注释就是为这件事写的。
         *   - 画布标题条问的是「屏幕上这张图多大」，而 `normalizeAspect` 是
         *     **就地覆盖**文件的（`assemble.ts` 里 crop 完 `mv` 回原路径），
         *     所以它要裁**之后**的。
         *
         * 只存前者的后果 2026-08-20 量出来了：636 张有 delivered 的图全量比对，
         * 2 张跟盘上对不上（1584x672 → 1568x672、1376x768 → 1376x688），
         * 都是这一刀切的。数不大，但标题条那句 tooltip 写的是「产物实测」——
         * 一个打着实测旗号的错数比没有数更坏。
         */
        artifacts.mergeParams(done.id, { cropped: r.to })
        emit(opts, { type: 'note', message: cropNote(spec, r.from, r.to) })
        // 裁切是在 persist 传完之后就地改的文件，云端那份还是没裁的 —— 覆盖上去
        await archive(done.path)
        }
      }
    }
  }
  markShotSynced(spec.shotId, done, 'image')
  return done
}

/**
 * 请求哪一档才是真的有用。
 *
 * 所有者定的规矩：**兑现不了的档位就等于不存在**，不该让任何人「试一下 4K、
 * 发现不支持、再回来改」—— 那是把我们的技术问题变成他的待办事项。
 * 所以这件事在软件层内部解决，静默，不出一句提示。
 *
 * 判据完全来自实测记录（`params.delivered`），代码里一个档位名都不写死：
 * 只有当高档位**已经试过至少 3 次**、而且回来的像素并不比低档位多（差 5% 以内
 * 算不多）时，才降到那个低档位。够不着 3 次就照送 —— 没试过的东西不能先判死，
 * 而且正是这几次把记录攒出来的。
 *
 * 降档降的只是「送出去的参数」，不是画质诉求：既然两档回来的东西一样，
 * 送低的那档反而更好 —— 高档位在这条渠道上唯一的实际效果是更容易超时。
 *
 * **判据按渠道分开算。** 「2K 等于 1K」是渠道Y 的毛病，不是 nanopro 的毛病；
 * 拿它去判一条还没测过的渠道，就等于永远测不出那条渠道是不是真给 2K
 * （`db.deliveredBy` 上有这件事的完整来历）。没记录就照送 —— 记录正是这么攒出来的。
 */
function effectiveQuality(model: string, wanted: string, channel?: string | null): string {
  const mp = (s: unknown) => {
    const [w, h] = String(s ?? '').split('x').map(Number)
    return w && h ? (w * h) / 1e6 : 0
  }
  // 按「请求的档位」分组，收集每组实际交付的像素数
  const byTier = new Map<string, number[]>()
  for (const a of artifacts.deliveredBy(model, 'image', 60, channel)) {
    const tier = a.params?.imageSize
    const px = mp(a.params?.delivered)
    if (typeof tier !== 'string' || !px) continue
    byTier.set(tier, [...(byTier.get(tier) ?? []), px])
  }
  const tried = byTier.get(wanted) ?? []
  if (tried.length < 3) return wanted

  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!
  const here = median(tried)
  /*
   * 找一个「像素不比它少（5% 容差）」的更低档位；有的话就降过去。
   *
   * `tierRank(t) < tierRank(wanted)` 这一句 2026-08-13 补上 —— 在那之前这里只比像素，
   * 而渠道Y 上三档回来的像素**一模一样**（1376×768 × 274 条），于是「像素不比它少」
   * 三档互相都成立，排序一撞平手，请 1K 反而可能被换成 4K 送出去。
   * 原来那只是白等；现在网关会顶回一个 400 channel_parameter_unsupported，直接废单。
   * 名字叫 lower，就得真的更低。
   */
  const lower = [...byTier.entries()]
      .filter(([t, xs]) => tierRank(t) < tierRank(wanted) && xs.length >= 3 && median(xs) >= here * 0.95)
      .sort((a, b) => median(a[1]) - median(b[1]))[0]
  return lower?.[0] ?? wanted
}

/** 量一张图的实际尺寸，量不出就 null（不是图、文件坏了都算），绝不因此让整次生成失败 */
async function imageSizeOf(file: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file,
    ], {timeout: 15_000})
    const [w, h] = stdout.trim().split(',').map(Number)
    return w && h ? `${w}x${h}` : null
  } catch {
    return null
  }
}

/** 这条视频回来的时候到底带没带音轨。量不出来就 null，不猜。 */
async function hasAudioTrack(file: string): Promise<boolean | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file,
    ])
    return stdout.includes('audio')
  } catch {
    return null
  }
}

/**
 * 这个视频模型到底出不出同期声 —— 按实测，不按声明。
 *
 * 和 `effectiveQuality` 是同一件事的另一面：那边是**声明多于兑现**（说有 4K，
 * 回来的都是 1 MP），这边是**兑现多于声明**（说不出同期声，回来的带完整音轨）。
 * 两个方向都会伤人，只是伤法不同：前者让人白等，后者让人去做一件不存在的后期。
 *
 * 只要量到过一次就算数 —— 音轨有没有是二值的，不像像素数那样需要中位数去抗抖动；
 * 而且宁可少说一句话，也不要多说一句假的。
 */
function audioDeliveredBy(model: string): boolean | undefined {
  for (const a of artifacts.deliveredBy(model, 'video')) {
    if (a.params?.deliveredAudio === true) return true
  }
  return undefined
}


/**
 * 裁切提示。
 *
 * **写给所有者看的，不是写给用户的 AI 看的** —— 用户那条路上不该出现
 * 「你的比例没兑现，我帮你裁了」这种话。他要的是 9:16，拿到 9:16，
 * 中间怎么办到的是我们的事。所以这里只陈述事实和代价，不给操作建议、
 * 不让任何人去改配置。
 *
 * 走到这一句本身就说明 `fitReference` 那条主路没起作用（多半是纯文生图，
 * 没有附件可垫）。真正该改的是让它有得垫，不是把裁切说得更详细。
 */
function cropNote(spec: ImageSpec, from: string, to: string): string {
  const mp = (s: string) => {
    const [w, h] = s.split('x').map(Number)
    return w && h ? (w * h) / 1e6 : 0
  }
  const before = mp(from)
  const after = mp(to)
  const base = `${spec.tag} ${from} → ${to}（本地裁到 ${spec.cropTo}）`
  if (!before || !after || after / before > 0.5) return base
  return `${base}：只剩 ${after.toFixed(2)} MP，丢了 ${Math.round((1 - after / before) * 100)}%`
}

/** 一次出片请求要送的全部东西。与 ImageSpec 同理，见上。 */
export interface VideoSpec {
  /** 官方人像素材卡的预览（绝对路径）→ `asset://<素材ID>`。只给国际档；下单时预览换成它（domain/portraits.ts） */
  portraits?: Record<string, string>
  shotId?: string | null
  nodeId?: string | null
  filmId?: string | null
  tier: VideoTier
  model: string
  prompt: string
  aspectRatio: string
  resolution: string
  durationSeconds: number
  /**
   * 要不要同期声。**三态,`null` = 不表态**（这一栏不送，走模型默认），
   * 跟 `MotionSpec.wantAudio` 是同一个口径，那儿写了为什么不能拿 false 当默认。
   * 模型不支持会记在 notes 里，不静默丢掉。
   */
  wantAudio: boolean | null
  /** 首帧绝对路径。给了才是图生视频，没给就是纯文生（连续性不保证） */
  firstFrame?: string | null
  /** 尾帧绝对路径。首尾都给才走 first_last_frame */
  lastFrame?: string | null
  /**
   * 参考图（绝对路径）。两种来路：
   *   1. 「图片参考 / 全能参考」两档本来就没有首帧，连进来的图全是参考图；
   *   2. 模型不支持首尾帧、退化成 references 时，首尾帧也并进来一起送。
   * 给了它而没给 firstFrame，这一单就按 `references` 下 —— 这是 2026-08-07 补上的：
   * 在那之前这个字段只有第 2 条来路，画布上连三张图只有第一张进得了模型。
   */
  refImages?: string[]
  /**
   * 参考视频 / 参考音频（绝对路径）。
   *
   * 和 `refImages` 是**三份并列的清单**，不是一份 —— 网关按字段名判素材类型，
   * 一段 mp4 塞进 `referenceImages[]` 是 400 而不是「当图片用」。
   * 谁收得下几条看模型声明（`maxReferenceVideos` / `maxReferenceAudios`，0 就是不收），
   * 收不下的会拒绝整单，不减少用户选定的参考。
   */
  refVideos?: string[]
  refAudios?: string[]
  /** 采样步数。只有本地部署的模型有这一栏（H3 4–48），留空 = 模型默认 */
  inferenceSteps?: number
  /** 当前模型声明支持时才会送出的随机种子。 */
  seed?: number
  /** 当前模型声明支持时才会送出的负面提示词。 */
  negativePrompt?: string
  /** 当前模型声明支持时才会送出的联网搜索开关。 */
  webSearch?: boolean
  /** 生成层翻译成 durationSeconds:-1；不直接把这个名字发给上游。 */
  autoDuration?: boolean
  /**
   * 强制按这个网关模式下单，不再从「有没有首帧 / 有没有参考图」推。
   *
   * 只有 `extend`（超长视频的第 2 段起）和 `edit` 需要它 ——
   * 那两档的入料**不是图**，是上一单的 `sourceJobId`，从图数推永远推不出来
   * （0 张图 → text）。别拿它去覆盖别的档：推导那几行是照实测改过好几轮的。
   *
   * 2026-08-21 起**只有 `extend` 还有调用方**：画布的「视频编辑」换成了
   * `videoEdit2video`（1 图 + 1 片当参考素材），不再下 `edit` 单。
   * 这一支留着不是死码，是 `edit` 要接回来时唯一需要的通路（见 `gateway/types.ts`）。
   */
  forceMode?: VideoMode
  /**
   * 续拍 / 编辑的源任务 id。**网关认的是 jobId，不是文件** ——
   * 这是 2026-08-13 探出来的：`edit` 不带它是 400 `invalid_request`，
   * 带上就 202。所以这两档的上游必须是**这台网关跑出来的**产物，
   * 用户自己传上来的 mp4 没有 jobId，接不上。
   */
  sourceJobId?: string | null
  /** 事件文案前缀，例如「第 3 镜」 */
  tag: string
}

/** 这一单的三份参考清单，提交前按模型限制校验。 */
interface RefBundle {
  images: string[]
  videos: string[]
  audios: string[]
}

/**
 * 超限时拒绝提交，不再只送前几条。用户需要先明确移除哪些参考，
 * 防止提示词引用了被裁掉的素材，花费点数后才发现没有参与生成。
 * 上限报 0 表示不接受该类参考；未声明的限制不凭空补值。
 */
function capRefs(m: VideoModel, want: RefBundle, tag: string, opts: GenOptions): RefBundle {
  const kinds = [
    { key: 'images' as const, label: '参考图', max: m.maxReferenceImages },
    { key: 'videos' as const, label: '参考视频', max: m.maxReferenceVideos },
    { key: 'audios' as const, label: '参考音频', max: m.maxReferenceAudios },
  ]
  const out: RefBundle = { images: [], videos: [], audios: [] }
  for (const k of kinds) {
    const list = want[k.key]
    if (!list.length) continue
    // 上限没报（老字段缺失）就当不限，别拿一个 undefined 把素材全丢了
    const max = typeof k.max === 'number' ? k.max : list.length
    if (list.length > Math.max(0, max)) {
      throw new Error(`${m.label} 最多支持 ${Math.max(0, max)} 条${k.label}，当前已选择 ${list.length} 条。请移除多余素材后重新生成。`)
    }
    out[k.key] = [...list]
  }
  return out
}

/**
 * 先验证完整参考清单，再转换容器；不能删附件或截取部分内容后继续下单。
 * 输出保持输入的数量和顺序，提示词编号因此仍对应同一份素材。
 */
async function fitTimedRefs(
  files: string[],
  kind: 'video' | 'audio',
  tag: string,
  opts: GenOptions,
  win: ReturnType<typeof refMediaFor> = REF_MEDIA,
  /** 只校验、不转码的文件（国际可信原始产出，10-19）：时长照样查，像素 / 封装不合就拦下，不偷偷转 */
  keep: Set<string> = new Set(),
): Promise<string[]> {
  const label = kind === 'video' ? '参考视频' : '参考音频'
  const durations = await Promise.all(files.map(async (f, i) => {
    const meta = await probe(f).catch(() => null)
    if (!meta || !Number.isFinite(meta.duration) || meta.duration <= 0) throw new Error(`${tag}：${label} ${i + 1} 无法读取时长，请重新选择素材；本次未提交生成。`)
    if (meta.duration < win.minSeconds || meta.duration > win.maxSeconds + .05) {
      // 可信原片不能叫人去裁：裁了官方就不认了，带写实人脸照样被拦
      const fix = keep.has(f) ? '它是官方可信原片，裁了官方就不认了 —— 改用它的官方尾帧当参考图，或换一个收得下这么长的模型' : '请先裁剪或更换素材'
      throw new Error(`${tag}：${label} ${i + 1} 时长为 ${meta.duration.toFixed(2)} 秒，需在 ${win.minSeconds}～${win.maxSeconds} 秒内。${fix}；本次未提交生成。`)
    }
    return meta.duration
  }))
  if (durations.reduce((sum, d) => sum + d, 0) > win.totalSeconds + .05) throw new Error(`${tag}：${label}合计不能超过 ${win.totalSeconds} 秒，请先裁剪或移除素材；本次未提交生成。`)
  return Promise.all(files.map(async (f, i) => {
    if (keep.has(f)) {
      const meta = await probe(f).catch(() => null)
      const px = (meta?.width ?? 0) * (meta?.height ?? 0)
      if (kind === 'video' && (!/\.(mp4|mov)$/i.test(f) || (win.minVideoPixels && px < win.minVideoPixels))) {
        throw new Error(`${tag}：${label} ${i + 1} 是官方可信原片（${meta?.width}x${meta?.height}），上游收不下又不能转码 —— 转了官方就不认了。改用它的官方尾帧当参考图；本次未提交生成。`)
      }
      return f
    }
    try {
      const r = kind === 'video'
        ? await fitRefClip(f, win.maxSeconds, win.minSeconds, win.minVideoPixels)
        : await fitRefAudio(f, win.maxSeconds, win.minSeconds)
      if (r.refused) {
        throw new Error(r.refused)
      }
      if (r.note) emit(opts, { type: 'note', message: `${tag}：${r.note}` })
      return r.path
    } catch (err) {
      throw new Error(`${tag}：${label} ${i + 1}（${basename(f)}）处理失败：${err instanceof Error ? err.message : String(err)}。请更换素材或重试；本次未提交生成。`)
    }
  }))
}

export async function produceVideo(spec: VideoSpec, opts: GenOptions = {}): Promise<Artifact> {
  opts.beforeSourceSubmit?.()
  if (channelOf('generation') === 'popxtv' && opts.modelFallback) return withMediaModelFallback('video', spec, opts, produceVideo)
  assertUsable('video', spec.model, opts.userId)
  if (channelOf('generation') === 'popxtv') {
    if (spec.portraits && Object.keys(spec.portraits).length) throw new Error(MEDIA_UNAVAILABLE.references)
    const model = (await discover()).videoModels.find(m => m.id === spec.model)
    if (!model) throw new Error('源站没有开放这个模型，请重新选择源站目录中的模型')
    const mode = sourceVideoInputMode(model, { mode: spec.forceMode, firstFrame: spec.firstFrame, lastFrame: spec.lastFrame,
      referenceImages: spec.refImages, referenceVideos: spec.refVideos, referenceAudios: spec.refAudios, sourceJobId: spec.sourceJobId })
    await localizeAll([spec.firstFrame, spec.lastFrame, ...(spec.refImages ?? []), ...(spec.refVideos ?? []), ...(spec.refAudios ?? [])].filter((p): p is string => Boolean(p)))
    const limits = mediaLimits(model, 'video')
    const frames = [spec.firstFrame, spec.lastFrame].filter((p): p is string => Boolean(p))
    if (frames.length && !spec.refImages?.length) limits.images = frames.length
    await assertMediaInput(limits, spec.prompt, { images: [...frames, ...(spec.refImages ?? [])], videos: spec.refVideos ?? [], audios: spec.refAudios ?? [] }, true)
    const listed = <T>(label: string, value: T, values: readonly T[] | undefined): T | undefined => {
      // 影片级画幅/清晰度会跟着旧卡保留；源站模型没声明该控制项时不发送。
      if (!values?.length) return undefined
      if (!values.includes(value)) throw new Error(`本地下单前校验：${model.label || model.id} 不支持${label} ${String(value)}；本次未提交生成。`)
      return value
    }
    const durationSeconds = spec.autoDuration
      ? model.capabilities.autoDuration === true ? -1 : (() => { throw new Error(`本地下单前校验：${model.label || model.id} 不支持自动时长；本次未提交生成。`) })()
      : spec.durationSeconds
    if (durationSeconds !== -1 && model.durations?.length && !model.durations.includes(durationSeconds)) {
      throw new Error(`本地下单前校验：${model.label || model.id} 不支持时长 ${durationSeconds} 秒；本次未提交生成。`)
    }
    const aspectRatio = listed('画幅', spec.aspectRatio, model.aspectRatios)
    const resolution = listed('分辨率', spec.resolution, model.resolutions)
    let numInferenceSteps: number | undefined
    if (spec.inferenceSteps != null) {
      if (!model.inferenceSteps?.includes(spec.inferenceSteps)) throw new Error(`本地下单前校验：${model.label || model.id} 不支持采样步数 ${spec.inferenceSteps}；本次未提交生成。`)
      numInferenceSteps = spec.inferenceSteps
    }
    let seed: number | undefined
    if (spec.seed != null) {
      if (model.capabilities.seed !== true) throw new Error(`本地下单前校验：${model.label || model.id} 不支持随机种子；本次未提交生成。`)
      if (!Number.isInteger(spec.seed) || spec.seed < (model.seedRange?.min ?? 0) || spec.seed > (model.seedRange?.max ?? 2 ** 31)) throw new Error(`本地下单前校验：随机种子超出 ${model.label || model.id} 的范围；本次未提交生成。`)
      seed = spec.seed
    }
    let negativePrompt: string | undefined
    if (spec.negativePrompt?.trim()) {
      if (model.capabilities.negativePrompt !== true) throw new Error(`本地下单前校验：${model.label || model.id} 不支持负面提示词；本次未提交生成。`)
      negativePrompt = spec.negativePrompt
    }
    let webSearch: boolean | undefined
    if (spec.webSearch != null) {
      if (model.capabilities.webSearch !== true) throw new Error(`本地下单前校验：${model.label || model.id} 不支持联网搜索开关；本次未提交生成。`)
      webSearch = spec.webSearch
    }
    let generateAudio: boolean | undefined
    if (spec.wantAudio != null) {
      if (model.capabilities.generateAudio === true) generateAudio = spec.wantAudio
      else if (model.capabilities.nativeAudio === true) {
        // 原生带声模型不接收 generateAudio；明确要求静音时不能悄悄忽略。
        if (!spec.wantAudio) throw new Error('当前源站模型原生带声且不支持关闭声音，请选择支持同期声开关的模型。本次未提交生成。')
      } else throw new Error('当前源站模型未声明支持同期声开关，请选择自动或更换模型。本次未提交生成。')
    }
    return produceSourceMedia('videos', spec, { model: spec.model, prompt: spec.prompt, durationSeconds, aspectRatio, resolution, seed, negativePrompt, mode, generateAudio, numInferenceSteps, webSearch, firstFrame: spec.firstFrame, lastFrame: spec.lastFrame, referenceImages: spec.refImages, referenceVideos: spec.refVideos, referenceAudios: spec.refAudios, sourceJobId: spec.sourceJobId }, opts)
  }
  // 官方人像素材（domain/portraits.ts）：素材在国际账号里，别的模型（含 GW，那是另一个账号）拿不到；提示词里不许写素材 ID
  if (spec.portraits && Object.keys(spec.portraits).length) {
    if (!isIntlModel(spec.model)) throw new Error(`${spec.tag}：连了官方数字人 / 真人素材，只能用国际档（intl-）视频模型；换成国际那几条再跑。本次未提交生成。`)
    if (ASSET_ID_IN_TEXT.test(spec.prompt)) throw new Error(`${spec.tag}：提示词里别写素材 ID，连进来的卡用 {{Node …}} 指它（下单时换成「图 N」）。本次未提交生成。`)
  }
  // 同 produceImage：这是所有出片路的必经之处，最后摘一遍花括号（见 netMentions）
  spec = { ...spec, prompt: netMentions(spec.prompt, spec.tag, opts) }
  const inputModel = (await discover()).videoModels.find(m => m.id === spec.model)
  if (inputModel) {
    const limits = mediaLimits(inputModel, 'video')
    const frames = [spec.firstFrame, spec.lastFrame].filter((p): p is string => !!p)
    const bundle = { images: [...frames, ...(spec.refImages ?? [])], videos: spec.refVideos ?? [], audios: spec.refAudios ?? [] }
    const hasReferenceMedia = Boolean(spec.refImages?.length || spec.refVideos?.length || spec.refAudios?.length)
    if (limits.referenceFrameExclusive && frames.length && hasReferenceMedia) {
      throw new Error('当前模型官方规则：首帧/尾帧不能和参考图、参考视频或参考音频混用。请切换到“全能参考”，或移除其中一类素材。')
    }
    if (frames.length && !spec.refImages?.length) limits.images = inputModel.modes.includes('first_last_frame') ? 2 : inputModel.modes.includes('first_frame') ? 1 : limits.images
    if (limits.audioOnly === false && bundle.audios.length && !bundle.images.length && !bundle.videos.length) throw new Error('当前视频模型不支持仅音频参考，请添加一张图片或一段视频。音频已保留，本次未提交生成。')
    if (bundle.images.length && !inputModel.modes.some(mode => ['first_frame', 'first_last_frame', 'references'].includes(mode))) throw new Error('当前模型不支持图片输入，请更换模型或移除参考图。')
    await assertMediaInput(limits, spec.prompt, bundle, true)
  }
  const first = spec.firstFrame ?? null
  const last = spec.lastFrame ?? null
  const refs = spec.refImages ?? []
  const refVideos = spec.refVideos ?? []
  const refAudios = spec.refAudios ?? []
  await localizeAll([first, last, ...refs, ...refVideos, ...refAudios]) // 本机只做临时中转：先从云上拉回来
  for (const path of [first, last, ...refs, ...refVideos, ...refAudios]) {
    if (path && !existsSync(path)) throw new Error('参考素材已不存在，请重新选择：' + basename(path))
  }

  /**
   * 有首帧就按首帧下；没首帧但有参考素材，就是「参考」那一档。
   *
   * 仅音频是否支持取官方契约；Seedance 2.5 支持，2.0 / H3 不支持。
   */
  const hasVisualRef = refs.length > 0 || refVideos.length > 0
  // `forceMode` 是 extend / edit 那两档专用的：它们的入料是上一单的 jobId 而不是图，
  // 下面这行怎么推都会推成 text（0 张图），然后拿着 sourceJobId 去下一个文生视频
  const wantMode: VideoMode =
    spec.forceMode ??
    (first && last ? 'first_last_frame' : first ? 'first_frame' : hasVisualRef || refAudios.length ? 'references' : 'text')

  /**
   * 实测下不了单的那一档，**在花钱之前拦住**，不去赌那一次 400。
   *
   * 拦住不是为了省钱（被拒的单本来就一分不扣），是为了那句话。
   * 网关原样吐回来的是「400 unsupported_parameter The selected model does not support
   * one or more parameters.」—— 用户看着这句只能得出「你们的功能坏了」，
   * 而真相是这个模型这一档下不了，换一档立刻就能跑。
   * 判据全来自 artifacts 里的历史，不写死任何模型名（见 `refusedVideoModes`）。
   */
  // 拦在这儿的那句话和算参数那一步都可能抛，一样得留下一行才查得到（见 beforeOrder）
  const m = await beforeOrder(
    async () => {
      /**
       * 先按**这一单真正的素材形状**问一次。带着参考视频和不带，是两条受理规则
       * （见 `refusals.ts` 的 `RefShape`）—— 混着判，一次「多送了段视频」的失败
       * 会把整档判死，模型直接从面板上灰掉。
       */
      const shape: RefShape = refVideos.length ? 'withVideo' : 'plain'
      if (refusedVideoModes(spec.model, shape).has(wantMode)) {
        const cn = VIDEO_MODE_CN[wantMode] ?? wantMode
        // 已知不支持的参考不能自动摘掉；用户须先明确调整输入或模型。
        if (shape === 'withVideo' && !refusedVideoModes(spec.model, 'plain').has(wantMode)) {
          throw new Error(`${spec.model} 的「${cn}」不支持当前参考视频，请更换模型或移除参考视频；本次未提交生成。`)
        } else {
          throw new Error(
            `${spec.model} 声明支持「${cn}」，但实测下单被网关拒（unsupported_parameter），` +
              `而且从没成功过一次 —— 这一档在这个模型上下不了单。` +
              `改法：把生成模式换成「图片参考」（连进来的图全当参考图送，不当第 0 帧），或者换一个模型。`,
          )
        }
      }
      return await resolveMotion(spec.model, {
        aspectRatio: spec.aspectRatio,
        resolution: spec.resolution,
        durationSeconds: spec.durationSeconds,
        mode: wantMode,
        hasVideoInput: refVideos.length > 0,
        wantAudio: spec.wantAudio,
        audioDelivered: audioDeliveredBy(spec.model),
        inferenceSteps: spec.inferenceSteps,
        seed: spec.seed,
        negativePrompt: spec.negativePrompt,
        webSearch: spec.webSearch,
        autoDuration: spec.autoDuration,
        promptLength: spec.prompt.length,
        // 这一档实测不收哪几个可选字段，从历史里学（见 refusals.ts 文件头那段更正）
        dropFields: dropVideoFields(spec.model, wantMode),
      })
    },
    () => ({
      shotId: spec.shotId ?? null,
      nodeId: spec.nodeId ?? opts.nodeId ?? null,
      filmId: spec.filmId ?? null,
      kind: 'video' as const,
      tier: spec.tier,
      model: spec.model,
      prompt: spec.prompt,
      params: { mode: wantMode },
      userId: opts.userId ?? null,
    }),
    opts,
  )
  for (const n of m.notes) emit(opts, { type: 'note', message: `${spec.tag}：${n}` })

  /**
   * 模式可能被网关能力改写过（模型不支持首尾帧就退到 references 或 text），
   * 图要跟着换字段送：references 模式不认 firstFrame，
   * 硬塞等于花钱生成一条没有任何锚点的视频，而且没人会发现。
   */
  const rawFirst = m.mode === 'first_frame' || m.mode === 'first_last_frame' ? first : null
  const rawLast = m.mode === 'first_last_frame' ? last : null
  const wantImages =
    m.mode === 'references' ? [first, last, ...refs].filter((p): p is string => Boolean(p)) : []
  // 参考视频/音频只在 references 这一档有意义：首帧那几档网关只认 firstFrame/lastFrame
  const capped = capRefs(
    m.model,
    {
      images: wantImages,
      videos: m.mode === 'references' ? refVideos : [],
      audios: m.mode === 'references' ? refAudios : [],
    },
    spec.tag,
    opts,
  )
  if ((first && !rawFirst && m.mode !== 'references') || (last && !rawLast && m.mode !== 'references') || (m.mode !== 'references' && (refs.length || refVideos.length || refAudios.length))) {
    throw new Error(`${spec.tag}：当前模型的「${VIDEO_MODE_CN[m.mode] ?? m.mode}」不能使用这些参考素材，请切换到支持全能参考的模型；本次未提交生成。`)
  }

  /**
   * 画幅这一步以前**整个不存在**，用户 2026-08-13 报的就是它：
   * 拿截图工具截了一张不规则的图连进来、比例选 9:16，出来的片子不是 9:16。
   * 出图那条路一直在垫（`produceImage` 的 `fitReference`，理由是「附件的画幅盖过参数」），
   * 生视频这条路一步都没有，于是首帧的画幅一路盖过卡上那格比例。
   *
   * 两种素材两种做法（`fitFrame` / `fitReference` 的注释里写了为什么）：
   *   首帧、尾帧 → **裁**。它们就是第 0 帧，垫出来的黑边会跟着动一整条片子。裁要说一声，
   *     因为真的丢了画面 —— 而且要给出退路：不想被裁就把画幅选成「自动」。
   *   参考图     → **垫**。黑边不进画面，每一寸内容都留着，静默即可。
   * 选了「自动」就一步都不做 —— 那正是用户明说的「跟着素材走」。
   */
  const limits = mediaLimits(m.model, 'video')
  const targetRatio = m.aspectRatio && m.aspectRatio !== 'adaptive' ? ratioOf(m.aspectRatio) : null
  /*
   * 可信原始产出（国际原样存下的成片 / 官方尾帧 / Seedream 文生图，domain/trusted.ts，10-19）：
   * 一律不裁、不缩、不转码 —— 动一个字节官方就不认了，带写实人脸的参考会被真人检测拦。
   * 不合规格的不偷偷修，提交前把话说清楚（不花钱）。只对国际模型认（trustedInput 自己判）
   */
  const trustedInfo = new Map<string, TrustedInput>()
  // 人像素材卡的预览：原样留着、下单时换成 asset://（不是我们出的东西，不过 30 天那条）
  for (const [p, uri] of Object.entries(spec.portraits ?? {})) trustedInfo.set(p, { url: uri, stale: false, kind: 'portrait' })
  for (const p of [rawFirst, rawLast, ...capped.images, ...capped.videos]) {
    if (!p || trustedInfo.has(p)) continue
    const t = await trustedInput(p, m.model.id)
    if (t) trustedInfo.set(p, t)
  }
  if ([...trustedInfo.values()].some((t) => t.stale)) {
    emit(opts, { type: 'note', message: `${spec.tag}：有官方可信素材生成超过 30 天了，上游可能不再认它；被判真人的话换一份新出的` })
  }
  /** 可信原图只量不改：边长超过上限就拦下（缩了官方就不认了），不超就原样 */
  const trustedEdge = async (p: string, which: string): Promise<string> => {
    const size = await imageSizeOf(p)
    const [w, h] = (size ?? '').split('x').map(Number)
    if (w && h && Math.max(w, h) > edgeMax) {
      throw new Error(`${spec.tag}：${which}是官方可信原图（${size}），超过 ${edgeMax}px 又不能缩 —— 缩了官方就不认了。请换一张；本次未提交生成。`)
    }
    return p
  }
  const fitOne = async (p: string | null, which: string): Promise<string | null> => {
    if (p && trustedInfo.has(p)) {
      const size = await imageSizeOf(p)
      const [w, h] = (size ?? '').split('x').map(Number)
      if (targetRatio !== null && w && h && Math.abs(w / h - targetRatio) / targetRatio > 0.01) {
        emit(opts, { type: 'note', message: `${spec.tag}：${which} ${size} 是官方可信原图，不裁（裁了官方就不认了），原样送；画面比例以上游处理为准` })
      }
      return p
    }
    if (!p || targetRatio === null) return p
    try {
      const r = await fitFrame(p, targetRatio)
      if (r.changed) {
        emit(opts, {
          type: 'note',
          message: `${spec.tag}：${which} ${r.from} 不是 ${m.aspectRatio}，已居中裁成 ${r.to} 再送 —— ` +
            `不裁的话素材的画幅会盖过这一格比例。想保留整张画面就把画幅改成「自动」`,
        })
      }
      return r.path
    } catch (err) {
      emit(opts, { type: 'note', message: `${spec.tag}：${which}裁画幅失败，改送原图（${err instanceof Error ? err.message : String(err)}）` })
      return p
    }
  }
  /**
   * 裁完画幅再缩边长 —— 上游这一档收不下太大的图（`VIDEO_IMAGE_EDGE_MAX` 那段
   * 记了是怎么数出来的）。**等比缩，不拉伸，构图和比例一动不动**，
   * 丢的只是成片根本用不上的那些像素，所以不像裁画幅那样需要给退路。
   *
   * 失败就送没缩的那份：缩不动是我们的问题，不该因此把这一单也拦下来 ——
   * 真收不下的话，`badImageSizeHint` 还在后面兜着，会把上游那句
   * 「请求无效」翻成人话。
   *
   * **这儿只缩不放**：短边不够的那种（上游同样收不下，见 `VIDEO_IMAGE_EDGE_MIN`）
   * 放大过去是拿一团糊当参考图 —— 那一单会跑通、会扣点、交出一个没参考上的画面。
   * 所以小图这头一律留给 `badImageSizeHint` 解释，由用户自己换。
   *
   * 公布了官方宽高上限的模型（官方 H3 5760、官方 Seedance 6000）缩到**官方那个数**，
   * 不再往 4096 压。以前（09-18 起）这类模型干脆不缩、交给下面那道终检拦，
   * 结果 09-24 一位用户一张 2160x3840 的四格图垫 16:9 成了 6828x3840，
   * 被我们自己的终检拦下、一单没发出去 —— 原图本身完全合规，是垫黑边把宽度撑出了上限。
   * 源头那道闸因此也不再拿原图的「太大」拦人（`prepareImages`），画布面板同一口径。
   */
  const officialEdge = Math.min(limits.imageWidthMax ?? Infinity, limits.imageHeightMax ?? Infinity)
  const edgeMax = Number.isFinite(officialEdge) ? officialEdge : VIDEO_IMAGE_EDGE_MAX
  const capOne = async (p: string | null, which: string): Promise<string | null> => {
    if (!p) return p
    if (trustedInfo.has(p)) return trustedInfo.get(p)!.kind === 'portrait' ? p : trustedEdge(p, which)
    try {
      const r = await capEdge(p, edgeMax)
      if (r.changed) {
        emit(opts, {
          type: 'note',
          message: `${spec.tag}：${which} ${r.from} 超过 ${edgeMax}px，已等比缩成 ${r.to} 再送（画面没变，只是像素少了）`,
        })
      }
      return r.path
    } catch (err) {
      emit(opts, { type: 'note', message: `${spec.tag}：${which}缩尺寸失败，改送原图（${err instanceof Error ? err.message : String(err)}）` })
      return p
    }
  }
  const useFirst = await capOne(await fitOne(rawFirst, '首帧'), '首帧')
  const useLast = await capOne(await fitOne(rawLast, '尾帧'), '尾帧')
  /*
   * 官方 Seedance（09-18 起）、官方 H3 和自部署 MiniMax-H3（09-25 起）的参考图不垫，原图直送：
   * 垫黑边再缩到官方上限，等于白白把画面的像素压掉一截（CAST01 2160x3840 垫 16:9
   * 再缩到 5760 宽，人物只剩 1822x3240）。两条 H3 都是付费探针定的：1080x1920 原图 + 16:9，
   * 官方回 1344x768、自部署回 896x512，都铺满无黑边。中转的 minimax-h3-768p 那一族没测，照旧垫。
   */
  const rawRefs = officialMinimaxH3(m.model.id)?.multimodalRefs || m.model.id.toLowerCase() === 'minimax-h3'
  const useRefs = (await Promise.all(
    capped.images.map(async (p, i) => {
      const fitted =
        targetRatio === null || limits.officialRequestBytes != null || rawRefs || trustedInfo.has(p)
          ? p
          : await fitReference(p, targetRatio).catch((err: unknown) => {
              emit(opts, { type: 'note', message: `${spec.tag}：参考图垫画幅失败，改送原图：${p}（${err instanceof Error ? err.message : String(err)}）` })
              return p
            })
      return await capOne(fitted, `参考图 ${i + 1}`)
    }),
  )).filter((p): p is string => Boolean(p))
  const refWin = refMediaFor(m.model.id)
  /*
   * 参考视频像素下限跟着那道闸走：闸认哪个下限，这里就放大到哪个下限，两边不会各说各话。
   * 09-09 只给 mini 开了放大；09-25 付费实拉 640x360（230400 像素）参考视频，
   * ark 2.0 fast 和 2.5 都被上游退回「must be greater than or equal to 407696」——
   * 整个官方 Seedance 系都守这条，只开 mini 等于让别的版本在卡上被拦死。
   */
  const useClips = await fitTimedRefs(capped.videos, 'video', spec.tag, opts, {
    ...refWin, minVideoPixels: limits.videoPixelsMin ?? refWin.minVideoPixels, minSeconds: limits.timedMin ?? 0,
    maxSeconds: limits.timedMax ?? Infinity, totalSeconds: limits.timedTotal ?? Infinity,
  }, new Set(capped.videos.filter((p) => trustedInfo.has(p))))
  const useAudios = await fitTimedRefs(capped.audios, 'audio', spec.tag, opts, {
    ...refWin, minSeconds: limits.audioDurationMin ?? 0,
    maxSeconds: limits.audioDurationMax ?? Infinity, totalSeconds: limits.audioTotal ?? Infinity,
  }, new Set(capped.audios.filter((p) => trustedInfo.has(p))))

  // Re-check the exact files that will enter FormData. Padding/cropping and
  // reference-video conversion can change both bytes and media metadata; this is
  // the last gate before an artifact row and before the multipart POST.
  await assertMediaInput(mediaLimits(m.model, 'video'), spec.prompt, {
    images: [useFirst, useLast, ...useRefs].filter((p): p is string => Boolean(p)),
    videos: useClips,
    audios: useAudios,
  })

  const params = {
    mode: m.mode,
    // 续拍 / 编辑的源任务。放进 params 是一举两得：它跟着 `...params` 送去网关，
    // 也留在产物行里 —— 一条五分钟的片子是哪 37 单接起来的，事后只能靠这一列还原。
    // 判的是 `m.mode` 不是 `wantMode`：模式被 `resolveMotion` 退过档的话
    // （模型没声明 extend → 退成 references/text），这个字段就成了一个多余参数，
    // 送出去是整单 `unsupported_parameter`
    sourceJobId: m.mode === 'extend' || m.mode === 'edit' ? (spec.sourceJobId ?? undefined) : undefined,
    durationSeconds: m.durationSeconds,
    // 自动档时它是 undefined，入库和下单都不会出现这个键 —— 「跟着素材走」就是不表态
    aspectRatio: m.aspectRatio,
    resolution: m.resolution,
    generateAudio: m.generateAudio,
    numInferenceSteps: m.numInferenceSteps,
    loraVariant: m.loraVariant,
    seed: m.seed,
    watermark: m.watermark,
    negativePrompt: m.negativePrompt,
    webSearch: m.webSearch,
  }

  if (opts.dryRun) {
    /*
     * 出站参数原样带上（2026-10-08）：原来只印档位、模型、时长和点数，
     * 而入口之间最容易分岔的恰恰是清晰度和同期声 —— 那两样不印，干跑就比不出来
     * （scripts/check-entry-parity.ts 靠这一行比三个入口发出去的是不是同一单）。
     * 10-14 加上采样步数：只有自部署 H3 报这一栏，别的模型是 undefined、JSON 里不出现，这一行照旧
     */
    const wire = { model: m.model.id, mode: params.mode, resolution: params.resolution, generateAudio: params.generateAudio,
      aspectRatio: params.aspectRatio, durationSeconds: params.durationSeconds, numInferenceSteps: params.numInferenceSteps,
      promptTail: spec.prompt.slice(-40) }
    emit(opts, {
      type: 'note',
      message: `[dry-run] ${spec.tag} ${spec.tier} ${spec.model} ${m.durationSeconds === -1 ? '智能时长' : m.durationSeconds + 's'} ≈ ${m.estimatedPoints} 点 ${JSON.stringify(wire)}`,
    })
    return null as unknown as Artifact
  }

  /**
   * 真送出去的那几张图各是多大 —— 只为下面那句「为什么被拒」准备的。
   * 量的是垫过裁过之后的那一份（`useFirst`/`useRefs`），不是源文件：
   * 上游看见的就是这一份，源文件多大跟这次被拒没有关系。
   */
  const sentSizes = await Promise.all(
    [
      ...(useFirst ? [['首帧', useFirst] as const] : []),
      ...(useLast ? [['尾帧', useLast] as const] : []),
      ...useRefs.map((p, i) => [`参考图 ${i + 1}`, p] as const),
    ].map(async ([which, p]) => {
      const d = await probe(p).catch(() => null)
      return d?.width && d?.height ? { which, w: d.width, h: d.height } : null
    }),
  )

  const a = artifacts.create({
    shotId: spec.shotId ?? null,
    nodeId: spec.nodeId ?? opts.nodeId ?? null,
    filmId: spec.filmId ?? null,
    kind: 'video',
    tier: spec.tier,
    model: spec.model,
    prompt: spec.prompt,
    params: {
      ...params,
      // 记的是**原素材**不是垫过裁过的那份：缓存文件随时会被清掉，
      // 而「这一镜用了谁」要长期成立（和 produceImage 记 rels 是同一条规矩）
      firstFrame: rawFirst ? relative(config.dataDir, rawFirst) : null,
      lastFrame: rawLast ? relative(config.dataDir, rawLast) : null,
      referenceImages: capped.images.map((p) => relative(config.dataDir, p)),
      referenceVideos: capped.videos.map((p) => relative(config.dataDir, p)),
      referenceAudios: capped.audios.map((p) => relative(config.dataDir, p)),
      // 保留原素材身份，并另记真正提交的预处理文件，逐项同序对应。
      submittedInputs: {
        firstFrame: useFirst ? relative(config.dataDir, useFirst) : null,
        lastFrame: useLast ? relative(config.dataDir, useLast) : null,
        referenceImages: useRefs.map(p => relative(config.dataDir, p)),
        referenceVideos: useClips.map(p => relative(config.dataDir, p)),
        referenceAudios: useAudios.map(p => relative(config.dataDir, p)),
      },
      ...toolStamp(opts.tool),
    },
    userId: opts.userId ?? null,
  })

  const done = await runJob(
    a,
    'videos',
    (clientToken) =>
      createVideoJob({
        clientToken,
        model: spec.model,
        prompt: spec.prompt,
        ...params,
        ...(useFirst ? { firstFrame: useFirst } : {}),
        ...(useLast ? { lastFrame: useLast } : {}),
        ...(useRefs.length ? { referenceImages: useRefs } : {}),
        ...(useClips.length ? { referenceVideos: useClips } : {}),
        ...(useAudios.length ? { referenceAudios: useAudios } : {}),
        // 可信原始产出：直连国际照它送原链接 / 原字节，不入素材库、不转码（direct-seedance.ts buildContent）
        ...(trustedInfo.size ? { trusted: Object.fromEntries([...trustedInfo].map(([k, t]) => [k, t.url])) } : {}),
      }),
    destFor(a),
    opts,
    videoPoints(m.model, m.durationSeconds === -1 ? 15 : m.durationSeconds, m.resolution, useClips.length > 0) ?? undefined,
    (err) => limits.imageWidthMax != null ? null : badImageSizeHint(err, sentSizes),
  )

  // 交付尺寸和音轨在 save() 里就记好了（那儿才是所有收件路都必经的地方，见 noteDelivered）

  /**
   * 被 `unsupported_parameter` 顶回来、而这一单带着可选字段 —— 说清楚下一步会怎样。
   *
   * 这条记录本身就是判据（`dropVideoFields` 现在会数到它），所以再点一次就会自动摘掉
   * 那几个字段重下，不用任何人去改配置。不说的话，用户看到的只是一句
   * 「模型不支持某个参数」，然后放弃这一档 —— 而它其实只差一次。
   */
  if (done.status === 'failed' && (done.error ?? '').includes('unsupported_parameter')) {
    const optional = Object.entries(params)
      .filter(([k, v]) => v !== undefined && ['generateAudio', 'watermark', 'numInferenceSteps', 'seed', 'negativePrompt', 'webSearch'].includes(k))
      .map(([k]) => k)
    if (optional.length) {
      emit(opts, {
        type: 'note',
        message: `${spec.tag}：这一单带着 ${optional.join('、')} 被顶回来了（没扣点）。` +
          `已经记下来 —— 再跑一次会自动不送这几个字段，让模型按它自己的默认值走`,
      })
    }
  }
  markShotSynced(spec.shotId, done, 'video')
  return done
}

// ---------------------------------------------------------------- 超长视频

/**
 * 超长视频：一段一段续拍，最后拼成一条。
 *
 * 网关侧没有「一次下五分钟」这种单 —— 最长的模型一单也就 8 秒。所谓超长，
 * 是 **`extend` 模式接龙**：第 2 段带上第 1 段的 `jobId`，模型从那一段的末帧往下拍。
 * 2026-08-13 量过一次：续段**不含**源片（同一时刻两段的 PSNR 16.92 dB / 16.36 dB，
 * 相同画面会在 40 dB 以上），所以拼的时候是首尾相接，不需要去重。
 *
 * 三条规矩，都是花钱花出来的：
 *
 * 1. **一段一条产物行。** 不是「一个节点一条行、跑 37 次」——
 *    每段有自己的 jobId，进程死了 `resumeUnfinished` 才捡得回来；
 *    某一段被网关拒了，退的是那一段的钱；账单上「这条五分钟花了多少」是加出来的真数。
 * 2. **模型没声明 extend 就当场拒，不退档。** `resolveMotion` 遇到不支持的模式会退成
 *    references / text —— 那在这条路上是灾难：37 段各自变成一条互不相干的文生视频，
 *    钱一分不少，拼出来是 37 段幻灯片。
 * 3. **中途断了，把已经付过钱的那几段拼出来交付。** 全丢掉等于把钱烧了还什么都不给；
 *    交付的时候必须说清楚只有几段（下面那句 note）。
 */
export async function produceLongVideo(spec: VideoSpec, opts: GenOptions = {}): Promise<Artifact> {
  opts = { ...opts, modelFallback: undefined } // 专用多笔任务不叠加跨模循环

  const filmId = spec.filmId
  if (!filmId) throw new Error('超长视频要拼片，而拼出来的文件按影片归档 —— 这个节点没有影片')

  const d = await discover()
  const m = d.videoModels.find((v) => v.id === spec.model)
  if (!m) throw new Error(`网关上没有 ${spec.model} 这个视频模型`)

  /**
   * 「这个模型能不能续拍」问的是它自己声明的 `modes`，不是我们记的名单 ——
   * 部署环境启用了哪些模型、各自能干什么，是网关说了算（CLAUDE.md 那条）。
   * 拒的时候要把**现在**谁能干这件事一起说出来，否则用户只能一个个试。
   */
  if (!m.modes.includes('extend')) {
    const can = d.videoModels.filter((v) => v.modes.includes('extend'))
    throw new Error(
      `${m.label} 不支持续拍（extend），做不了超长视频 —— 它一单最长 ${Math.max(...(m.durations.length ? m.durations : [0]))} 秒，` +
        `没有把上一段接下去的能力。` +
        (can.length
          ? `现在能续拍的是：${can.map((v) => `${v.label}（${priceLabel(v)}）`).join('、')}。`
          : '这台网关现在一个能续拍的模型都没有。') +
        `换一个模型，或者把模式改回「文生视频」。`,
    )
  }

  const plan = longPlan(m, spec.durationSeconds)
  if (!plan) throw new Error(`${m.label} 没报它支持哪几档时长，算不出要分几段`)

  // 每段的价按这一单的清晰度算（seedance 分档），不然长片按 720p 报、按 1080p 扣
  const per = videoPoints(m, plan.seg, spec.resolution)
  const firstPrice = videoPoints(m, plan.seg, spec.resolution, Boolean(spec.refVideos?.length))
  const total = per === null || firstPrice === null ? null : Math.round((firstPrice + per * (plan.segments - 1)) * 100) / 100
  emit(opts, {
    type: 'note',
    message:
      `${spec.tag}：超长视频 ${plan.total} 秒 = ${plan.segments} 段 × ${plan.seg} 秒（${m.label} 一单最长 ${plan.seg} 秒，` +
      `五分钟只能这么接）。预计 ${total === null ? '？' : total} 点` +
      `${per === null ? '' : `（首段 ${firstPrice} 点，续段 ${per} 点）`}，而且是**一段接一段**跑的 —— ` +
      `${plan.segments} 段排下来要等很久。实际扣点以每一段返回的为准。`,
  })

  if (opts.dryRun) {
    emit(opts, { type: 'note', message: `[dry-run] ${spec.tag} 超长 ${plan.total}s ≈ ${total ?? '?'} 点` })
    return null as unknown as Artifact
  }

  const made: Artifact[] = []
  let prevJob: string | null = null
  let stopped = ''
  for (let i = 0; i < plan.segments; i++) {
    if (opts.signal?.aborted) {
      stopped = '被取消了'
      break
    }
    const tag = `${spec.tag} 第 ${i + 1}/${plan.segments} 段`
    /**
     * 第 1 段是普通的一单（连了图就是首帧，没连就是文生），第 2 段起才是 extend。
     * 后面那几段**一张图都不带**：它们的入料是上一单的 jobId，
     * 再塞首帧/参考图进去，轻则被网关当多余参数顶回来，重则悄悄换了一档下单。
     */
    const seg: VideoSpec = i === 0
      ? { ...spec, durationSeconds: plan.seg, tag }
      : {
          ...spec,
          durationSeconds: plan.seg,
          tag,
          firstFrame: null,
          lastFrame: null,
          refImages: [],
          refVideos: [],
          refAudios: [],
          forceMode: 'extend',
          sourceJobId: prevJob,
          /**
           * 第 2 段起**不挂 shotId**（第 1 段挂着，它是「只成了一段」时唯一的交付物）。
           * 挂了的话，`artifacts.selected(shotId)` 会把最后一段当成这一镜的成片 ——
           * 用户要的是拼出来那一条五分钟，不是它的最后 8 秒。
           */
          shotId: null,
        }
    let a: Artifact
    try {
      a = await produceVideo(seg, opts)
    } catch (err) {
      stopped = err instanceof Error ? err.message : String(err)
      break
    }
    if (a?.status !== 'completed' || !a.jobId) {
      stopped = a?.error ?? '这一段没出来'
      break
    }
    made.push(a)
    prevJob = a.jobId
  }

  if (!made.length) throw new Error(`超长视频第 1 段就没跑出来：${stopped || '未知原因'}`)

  /**
   * 只成了一段就不拼了 —— 拼一段是把同一个文件重编码一遍，白花时间还掉画质。
   * 但话要说全：用户要的是五分钟，拿到的是一段。
   */
  if (made.length < plan.segments) {
    emit(opts, {
      type: 'note',
      message: `${spec.tag}：${plan.segments} 段只跑成了前 ${made.length} 段（${stopped}）。` +
        `已经付过钱的这几段照常交付${made.length > 1 ? '（拼成一条）' : ''}，剩下的没有下单。` +
        `再点一次运行是**从头重跑**，不是接着跑 —— 那会重新花一遍钱。`,
    })
  }
  if (made.length === 1) {
    // 这一条就是这次的交付物，明确选中它。不选的话，上一轮跑成功过的那条五分钟
    // （selected=1）会继续占着卡面，而这一次真正跑出来的东西看不见
    artifacts.select(made[0]!.id)
    return made[0]!
  }

  const r = await assembleFilm(filmId, spec.tier, {
    clips: made.map((a, i) => ({ label: `第${i + 1}段`, file: a.path ? resolve(config.dataDir, a.path) : null })),
    // 同一部片里两个超长节点否则会写到同一个文件名上，后跑的盖掉先跑的。
    // 原来这儿是 `nodeId.slice(0, 8)` 拼进 suffix，和 destFor 犯的是同一个错：
    // Agent 编的节点 id 前 8 位大面积重复，防不住。唯一性改走 key（不截断）
    suffix: spec.tag,
    key: spec.nodeId ?? undefined,
  })
  emit(opts, {
    type: 'note',
    message: `${spec.tag}：${made.length} 段拼成一条，量出来 ${r.durationSeconds} 秒` +
      `${r.reencoded ? '（各段规格不一致，重编码过）' : ''}`,
  })

  /**
   * 拼出来那一条也得有产物行，否则画布上这张卡只认得最后一段
   * （卡片查的是 `selectedForNode`），而五分钟的成片就躺在盘上没人看得见。
   *
   * **points 记 0**，和逐帧拉片那些切片是同一条规矩（`breakdownLand.ts` 的 `zeroArtifact`）：
   * 这一步是 ffmpeg 在本机拼的，网关一次都没碰 —— 钱全在上面那 N 段各自的行里，
   * 这儿再记一笔就是在账单和日限里凭空多出一份。`model` 写 ffmpeg 同理，
   * 写成模型名会让「这个模型交付过什么」那套统计吃进假数据。
   */
  const out = artifacts.create({
    shotId: spec.shotId ?? null,
    nodeId: spec.nodeId ?? opts.nodeId ?? null,
    filmId,
    kind: 'video',
    tier: spec.tier,
    model: 'ffmpeg',
    prompt: spec.prompt,
    params: {
      mode: 'longVideo',
      durationSeconds: r.durationSeconds,
      segments: made.length,
      segmentSeconds: plan.seg,
      // 这条五分钟是哪几单接起来的。退款、对账、复现全靠它
      segmentJobs: made.map((a) => a.jobId),
      videoModel: spec.model,
      from: 'longVideo',
    },
    userId: opts.userId ?? null,
  })
  artifacts.patch(out.id, { status: 'completed', path: r.path, points: 0, error: null })
  /**
   * 显式选中。**不能只靠「最新一版胜出」** —— `selectedForNode` 排的是
   * `selected DESC, variant DESC`，而 variant 是分作用域数的：
   * 挂着 shotId 的（第 1 段、拼出来这条）走镜头那本账，第 2 段起走节点那本账。
   * 37 段那本数到 36，拼出来这条在镜头那本才数到 2 —— 不选中的话，
   * 卡片上显示的会是第 36 段。
   */
  artifacts.select(out.id)
  const done = artifacts.get(out.id)!
  emit(opts, { type: 'done', artifact: done })
  markShotSynced(spec.shotId, done, 'video')
  return done
}

// ---------------------------------------------------------------- 片段重拍

/** 一段要重拍的区间。`prompt` 是**这一段自己**那句话，不是整张卡的 */
export interface RetakeSegment {
  a: number
  b: number
  prompt: string
}

/** 两段之间窄于这个数就并成一段：切出来的保留段不足一帧，concat 会拿到一个 0 帧文件 */
const RETAKE_MIN_GAP = 0.12

/* 下面三个数是片段重拍的提交前校验。
 * 画布那边（`canvas.ts` 的 `SEG_MIN` / `SEG_CAP` / `SEG_SRC_MIN`）是同三个数的 UI 侧，
 * 改一处就得改另一处（`scripts/check-seg.ts` 会对一遍）—— 只改一边就是「画布上拖得出来、下单时被拒」。 */
/** 一段最短 4 秒 */
const RETAKE_SEG_MIN = 4
/** 一段最长 30 秒 */
const RETAKE_SEG_CAP = 30
/** 源片短于 4 秒整条不给做 */
const RETAKE_SRC_MIN = 4

/**
 * 下单前的区间闸。`segs` 要先按起点排好；返回每段调整后的起止（秒）和不合格的段（`i` 是原始下标）。
 *
 * **全程拿厘秒整数比，不拿浮点**：4.000000000000001 秒拿浮点比会落到「不足 4 秒」那侧，
 * 而这正是把手拖到刚好 4 秒的常见产物。
 *
 * 段尾探出源片是常态（画布上的片长是建卡时从 `<video>` 读的，跟真文件差几十毫秒）：
 * 先夹回片尾；夹完不足 4 秒就把起点往前挪够 4 秒 —— 挪出片头或压到上一段就不挪，
 * 让它在下面被判不合格。「上一段」指上一段调整后的终点，不管它自己合不合格。
 */
function checkRetakeSpans(segs: { i: number; a: number; b: number }[], total: number) {
  const toCs = (sec: number) => Math.round(sec * 100)
  const end = toCs(total)
  const minCs = RETAKE_SEG_MIN * 100
  const capCs = RETAKE_SEG_CAP * 100
  const spans: { a: number; b: number }[] = []
  const faults: { i: number; why: string }[] = []
  let fence: number | null = null
  for (const seg of segs) {
    let a = toCs(seg.a)
    const rawB = toCs(seg.b)
    const b = rawB > end ? end : rawB
    const want = b - minCs
    if (rawB > end && b - a < minCs && want >= Math.max(0, fence ?? 0)) a = want
    const span = b - a
    // 厘秒直接报，不 toFixed(1)：3.97 四舍五入成「只有 4.0 秒，至少 4 秒」是句自相矛盾的话
    const why = a < 0 ? '起点跑到片子外面去了'
      : span < minCs ? `只有 ${span / 100} 秒，一段至少 ${RETAKE_SEG_MIN} 秒`
      : span > capCs ? `有 ${span / 100} 秒，一段最多 ${RETAKE_SEG_CAP} 秒`
      : fence !== null && a < fence ? '跟上一段重叠了'
      : ''
    if (why) faults.push({ i: seg.i, why })
    spans.push({ a: a / 100, b: b / 100 })
    fence = b
  }
  return { spans, faults }
}

/** 时间码，和画布上药丸里那个写法一致（`canvas.ts` 的 `segLabel`） */
const mmss = (s: number) => {
  const t = Math.max(0, Math.round(s))
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0')
}

/**
 * 片段重拍：**只重拍圈出来的那几段，其余原样保留，最后交付一整条片子。**
 *
 * **每一段我们送的是那一段视频本身，让模型去改它** —— 不是取首尾帧重演：
 *
 *   源片 ├──保留──┤▓▓编辑▓▓├──保留──┤▓▓编辑▓▓├──保留──┤   → 拼成一条
 *
 * 靠的是 Seedance 2.5 原生的 video edit：官方那头它**不是一个独立的接口档**，
 * 是创建任务时的 `omni_reference_task_type`，**默认 `auto`、模型按素材和提示词自己判**，
 * 源片走的就是普通 `reference_video`。所以我们从已有的「全能参考」那一档
 * （`refVideos`）就发得出去，三个硬条件也全是现成字段：
 *
 *   · 一段 `reference_video`，4–30 秒  →  段落规则本来就是 4–30 秒（下面那三条闸）
 *   · `ratio` 必须 `adaptive`          →  `aspectRatio: 'adaptive'`（网关目录里就有这一档）
 *   · `duration` 必须 `-1`             →  `autoDuration: true`（`params.ts` 翻成 -1）
 *
 * 2026-09-21 实拉验过（现场和数字在 `gateway/seedance.ts` 的 `videoEdit` 那段）：出来的片子人物姿势、
 * 项链、水印位置跟源片逐帧对得上，只有提示词点名要改的那一样变了。
 *
 * **为什么还是要本地裁+拼**：官方 edit 的那段视频必须 4–30 秒，
 * 68 秒的整片谁都一单送不进去 ——「整条进、整条出」在公开接口上不存在。
 * 所以段照样一段一单（**钱按段算**），拼接这一步是本机 ffmpeg，零点数。
 *
 * **只有 Seedance 2.5 有这件本事**（官方文档「模型支持」那一栏只列了它），
 * 别的模型这条路直接拒，不退回「首尾帧重演」——
 * 那条路出来的是「照着这一段重拍一条」，接缝和内容都对不上，
 * 而它长得跟成功一模一样，只有交付之后才看得出来。
 */
export async function produceSegmentRetake(
  spec: VideoSpec,
  source: string,
  segments: RetakeSegment[],
  opts: GenOptions = {},
): Promise<Artifact> {
  opts = { ...opts, modelFallback: undefined } // 专用多笔任务不叠加跨模循环

  assertUsable('video', spec.model, opts.userId)
  /*
   * **不是 Seedance 2.5 就直接拒，不退回「首尾帧重演」那条老路。**
   *
   * 片段重拍的地基是视频编辑，而官方「模型支持」那一栏只列了 2.5
   * （见 `gateway/seedance.ts` 的 `videoEdit`）。别的模型送一段视频进去，
   * 上游判的是「参考生视频」—— 出来的是照着这一段重拍的一条新片，
   * 人物和运动全变、接缝对不上，**而它长得跟成功一模一样，钱照扣**。
   * 拒在这儿：裁片之前、下单之前，一分不花。
   */
  if (!supportsVideoEdit(spec.model)) {
    // 空模型是 2026-09-21 之前建的老卡才会有的（那时建卡不写模型、影片默认又是空串）；新卡建卡时就定了模型
    throw new Error(
      `${spec.tag}：片段重拍要模型会做视频编辑，目前只有 Seedance 2.5 会`
      + (spec.model ? `（这张卡选的是 ${spec.model}）。` : '（这张卡还没选模型）。')
      + '在卡上把模型换成 Seedance 2.5 再跑，这一单没有下单。',
    )
  }
  if (!(await localize(source))) throw new Error(`${spec.tag}：源片文件不在了（${basename(source)}），请先把上游那张卡重新跑出来`)
  if (!segments.length) throw new Error(`${spec.tag}：一段都没圈，先在胶片条上点一下选出要重拍的片段`)

  const meta = await probe(source)
  const total = meta.duration
  if (!Number.isFinite(total) || total <= 0) throw new Error(`${spec.tag}：读不出源片时长，换一段素材或让上游重跑一次`)

  /*
   * **这里不夹，原值交给下面那道闸。** 画布上那条胶片条是按 `segDur` 画的，
   * 而 `segDur` 是建卡那一刻从 `<video>` 上读的，跟真文件差个几十毫秒很正常 ——
   * 段尾探出源片是常态，下面「段尾 > 源片 → 夹回片尾、不足 4 秒把起点往前挪」专管这件事。
   *
   * 2026-09-27 以前这儿先拿浮点 `total` 夹了一遍，于是下面那条「段尾 > 源片」**永远不成立**，
   * 起点也就永远不挪：有一单圈 8.1→12.1、源片 12.07 秒，夹完 3.97 秒，
   * 被判「只有 4.0 秒，一段至少 4 秒」整单拒 —— 按下面那道闸它该挪到 8.07 正常下单。
   * 起点 < 0 同理：先夹成 0 就走不到「起点跑到片子外面去了」那条。
   */
  const segs = segments
    .map((s, i) => ({ i, a: s.a, b: s.b, prompt: s.prompt.trim() }))
    .sort((x, y) => x.a - y.a)

  /*
   * 区间闸（`checkRetakeSpans`）：源片至少 4 秒、每段 4–30 秒、段不许重叠、段尾探出源片先夹回去。
   *
   * **全有全无**：只要有一段不合格，整单一段都不跑。
   * 只跑合格的那几段听着体贴，实际是把一条接缝对不上的片子交出去、还扣了钱。
   */
  if (total < RETAKE_SRC_MIN) {
    throw new Error(`${spec.tag}：源片只有 ${total.toFixed(1)} 秒，片段重拍要至少 ${RETAKE_SRC_MIN} 秒。这一单没有下单。`)
  }
  const gate = checkRetakeSpans(segs, total)
  if (gate.faults.length) {
    throw new Error(
      `${spec.tag}：${gate.faults.map((f) => `第 ${f.i + 1} 段${f.why}`).join('；')}。`
      // 别写「不合规」：failure.ts 的审核正则认这三个字，这句曾被说成「上游审核拒绝」
      + '有一段不满足条件整单就跑不了，这一单没有下单。',
    )
  }
  segs.forEach((s, k) => Object.assign(s, gate.spans[k]))

  /**
   * **每一段都必须有自己那句话，缺一段整单拒。**
   *
   * 话要说清楚：不说是哪一段的话，人明明在框里打了字，
   * 拿着那句话根本不知道去改哪儿。我们把第几段、那一段是几分几秒都报出来。
   *
   * 画布上 `canvas.ts` 的提交前那道拦截是同一条口径（说的是「第 N 段（时间码）
   * 还没写要改成什么」）。这一份是给另外两个入口用的 —— Agent 和 HTTP 没有那道前端闸。
   */
  const blank = segs.filter((s) => !s.prompt)
  if (blank.length) {
    throw new Error(
      `${spec.tag}：第 ${blank.map((s) => s.i + 1).join('、')} 段`
      + `（${blank.map((s) => mmss(s.a) + '–' + mmss(s.b)).join('、')}）还没写要改成什么。`
      + '每一段都要有自己那一句 —— 缺一段整单都跑不了，这一单没有下单。',
    )
  }

  // 相邻两段挨得太近就并成一段：中间那条保留段切出来不足一帧，
  // concat 会拿到一个 0 帧文件，而 ffmpeg 对此**照样 exit 0**（assemble.ts 顶上那段）
  const merged: typeof segs = []
  for (const s of segs) {
    const prev = merged.at(-1)
    if (prev && s.a - prev.b < RETAKE_MIN_GAP) {
      prev.b = Math.max(prev.b, s.b)
      prev.prompt = [prev.prompt, s.prompt].filter(Boolean).join('\n')
      continue
    }
    merged.push({ ...s })
  }
  if (merged.length < segs.length) {
    emit(opts, { type: 'note', message: `${spec.tag}：有 ${segs.length - merged.length} 处相邻的段挨得太近（不足 ${RETAKE_MIN_GAP} 秒），已经并成一段一起重拍` })
  }

  /*
   * **这里刻意不拦「段比这个模型一单能出的还长」。** 曾经拦过，2026-09-20 当天撕掉 ——
   * 闸只有 30 秒那一条硬线，不拿模型能力去比。
   * 这种段会落到下面「拿回来比要的短就抛」那一条上，错不会漏出去。
   *
   * 换成编辑档之后也不需要那一层了：出片时长跟着送进去的那一段走，
   * 而段本来就被 4–30 秒罩着 —— 和官方 edit 对输入的要求是同一个区间。
   * （原先这儿还有「段短于模型最低时长就按最低时长下单、拿回来再裁」那一段，
   * 一并删了：那是首尾帧重演才有的问题，编辑档没有「下单时长」这回事。）
   */

  const work = resolve(paths.cache(), 'retake-' + (spec.nodeId ?? randomUUID()))
  await mkdir(work, { recursive: true })

  emit(opts, {
    type: 'note',
    message: `${spec.tag}：${merged.length} 段要重拍，其余 ${(total - merged.reduce((n, s) => n + (s.b - s.a), 0)).toFixed(1)} 秒原样保留。`
      + `**一段就是一单**，这一次要下 ${merged.length} 单。`,
  })

  /** 拼接清单：保留段和重拍段交替，按时间顺序 */
  const clips: { label: string; file: string | null }[] = []
  const made: Artifact[] = []
  let cursor = 0

  for (const [k, s] of merged.entries()) {
    // 这一段前面那条保留段
    if (s.a - cursor >= RETAKE_MIN_GAP) {
      const keep = resolve(work, `keep-${k}.mp4`)
      await cutSpan(source, cursor, s.a, keep)
      clips.push({ label: `原片 ${mmss(cursor)}–${mmss(s.a)}`, file: keep })
    }

    /*
     * 送进模型的是**这一段视频本身**（裁出来一个独立文件），不是它的首尾帧。
     * 官方 edit 收的就是普通 `reference_video`，4–30 秒 —— 段落那三条闸
     * （上面 `RETAKE_SEG_MIN` / `RETAKE_SEG_CAP`）正好把它罩住了。
     *
     * 用 `cutSpan`（它本来就重编码，不是 `-c copy`）。2026-09-21 踩到过一次：
     * 手工 `-ss 1 -i x -t 5 -c copy` 切出来的片子上游回
     * `input media detect failed: invalid_media`，同一段重编码之后一次就过。
     * 裁得准和送得进去在这儿是同一件事。
     *
     * 尺寸/编码/帧率那几道闸不在这儿判 —— `produceVideo` 里的
     * `assertMediaInput` 拿模型自报的 `videoPixelsMax` / `videoFpsMin` 那套判，
     * 在下单之前，且三个入口共用一份。
     */
    const clip = resolve(work, `seg-${k}-src.mp4`)
    await cutSpan(source, s.a, s.b, clip)

    const one = await produceVideo({
      ...spec,
      /*
       * 开头那四个字不是装饰：**任务类型是模型从提示词判出来的**
       * （官方原话「实际处理任务时，模型仍会进一步结合提示词判断任务类型」，
       * 所以显式传 edit 也救不了一句听着像「拍一条新的」的提示词）。
       * 送进去的整段视频就是那一段，不需要时间码，只要点明「编辑这段」。
       * 用户那句原样跟在后面，一个字不改。
       *
       * 这个写法 2026-09-21 单独验过：拿它配一个故意写错的 ratio/duration 发一单，
       * 上游回「identified your task as video editing based on your prompt」——
       * 判对了，而且那一发是失败单、不扣点。换写法时照这个办法重验一次。
       */
      prompt: `编辑这段视频：${s.prompt}`,
      firstFrame: undefined,
      lastFrame: undefined,
      // 重拍的是这一段：源片那一段本身当参考视频送，卡上连着的别的素材不跟着走
      refImages: [],
      refVideos: [clip],
      refAudios: [],
      /*
       * 官方 edit 的两条硬要求。任意一条不对，上游判成编辑任务之后会异步报
       * `InvalidParameter.TaskTypeConstraint`（失败不扣点，但一轮几十秒白等）。
       * 出片的画幅和时长都跟着源片走，所以这两栏本来也不该由我们指定。
       */
      aspectRatio: 'adaptive',
      durationSeconds: 0,
      autoDuration: true,
      tag: `${spec.tag} 第 ${k + 1} 段（${mmss(s.a)}–${mmss(s.b)}）`,
    }, opts)
    made.push(one)

    const file = one.path ? resolve(config.dataDir, one.path) : null
    if (!file) throw new Error(`${spec.tag}：第 ${k + 1} 段没拿到文件，这一单没法拼。已经跑完的段都在卡片的历史版本里，不会白花。`)

    /*
     * 拿回来照旧量一次，长了就裁到段长。
     * **量的是真文件不是我们请求的数** —— 模型给的时长常常差个零点几秒，
     * 差值攒够几段，拼出来的片子就比源片长出一截，而这件事没人会去对账。
     */
    const got = await probe(file).catch(() => null)
    const need = s.b - s.a
    /*
     * 短的那一侧留多少余地。**编辑档天生就会短一点** ——
     * 2026-09-21 实测：送 5.000 秒，回来 4.736 秒（短 0.26 秒，5.3%），
     * 出片时长是模型自己按内容重新定的（`duration:-1` 的定义就是这个）。
     *
     * 所以这一档不能再拿 0.15 秒当线 —— 那会把每一单正常的编辑结果全判成失败。
     * 余地按段长走（8%），下不低于 0.35 秒、上不超过 1 秒：
     * 段越长模型重新计时的空间越大，但再大也不该整秒地少。
     * 少在余地之内就照实说一句、接回去（后面那条保留段紧跟着接，画面连得上）；
     * 超出余地仍然抛 —— 那已经不是重新计时，是少拍了一截。
     */
    const slack = Math.min(1, Math.max(0.35, need * 0.08))
    let use = file
    if (got && got.duration > need + 0.05) {
      use = resolve(work, `seg-${k}-fit.mp4`)
      await cutSpan(file, 0, need, use)
      emit(opts, { type: 'note', message: `${spec.tag}：第 ${k + 1} 段模型给了 ${got.duration.toFixed(2)} 秒，裁到 ${need.toFixed(2)} 秒接回原片` })
    } else if (got && got.duration < need - slack) {
      /*
       * **短了就抛。这不是一条产品规则，是不让错误静默。**
       * 上面那句只管"长了"，短的那一侧原本一声不吭地填进去 ——
       * 拼出来的片子比源片短一截、这一段之后每条接缝全错，而钱已经扣了。
       *
       * 最常见的成因是这一段比模型一单能出的还长，网关按最近的档给回一条短的。
       * 但成因不重要：**拿回来的不是要的长度，就不该往里拼。**
       * （曾经在下单之前拿模型的时长档拦过，当天撕掉了，
       * 见上面那段注释。拦在这儿是同一件事的另一半：不猜、只认真文件。）
       */
      throw new Error(
        `${spec.tag}：第 ${k + 1} 段（${mmss(s.a)}–${mmss(s.b)}）要 ${need.toFixed(2)} 秒，`
        + `模型只给了 ${got.duration.toFixed(2)} 秒，接回去会把后面全顶偏，这一条没拼。`
        + `把这一段拖短一点再跑。已经跑完的段都在卡片的历史版本里，不会白花。`,
      )
    } else if (got && got.duration < need - 0.05) {
      // 余地之内的短：说出来就行。不补、不拉伸 —— 补一帧是画面停住，拉伸是慢动作，
      // 两样都比「片子短了零点几秒」难看，而后面那条保留段紧跟着接，画面是连的
      emit(opts, { type: 'note', message: `${spec.tag}：第 ${k + 1} 段模型给了 ${got.duration.toFixed(2)} 秒（要 ${need.toFixed(2)} 秒），编辑档由模型自己定时长，差的这 ${(need - got.duration).toFixed(2)} 秒直接接下一段` })
    }
    clips.push({ label: `重拍 ${mmss(s.a)}–${mmss(s.b)}`, file: use })
    cursor = s.b
  }

  // 最后一段后面那条保留段
  if (total - cursor >= RETAKE_MIN_GAP) {
    const keep = resolve(work, 'keep-tail.mp4')
    await cutSpan(source, cursor, total, keep)
    clips.push({ label: `原片 ${mmss(cursor)}–${mmss(total)}`, file: keep })
  }

  const r = await assembleFilm(spec.filmId ?? '', spec.tier, {
    clips,
    suffix: spec.tag,
    key: spec.nodeId ?? undefined,
  })
  emit(opts, {
    type: 'note',
    message: `${spec.tag}：重拍 ${merged.length} 段、拼成一条，量出来 ${r.durationSeconds} 秒（源片 ${total.toFixed(2)} 秒）`
      + `${r.reencoded ? '（各段规格不一致，重编码过）' : ''}`,
  })

  /*
   * 拼出来这条才是交付物，得有自己的产物行 —— 卡片查的是 `selectedForNode`。
   * **points 记 0、model 记 ffmpeg**，同 `produceLongVideo`：钱全在上面那几段各自的行里，
   * 这儿再记一笔就是在账单和日限里凭空多出一份。
   */
  const out = artifacts.create({
    shotId: spec.shotId ?? null,
    nodeId: spec.nodeId ?? opts.nodeId ?? null,
    filmId: spec.filmId ?? null,
    kind: 'video',
    tier: spec.tier,
    model: 'ffmpeg',
    prompt: spec.prompt,
    params: {
      mode: 'segmentRetake',
      durationSeconds: r.durationSeconds,
      sourceSeconds: Number(total.toFixed(2)),
      segments: merged.map((s) => ({ a: Number(s.a.toFixed(2)), b: Number(s.b.toFixed(2)), prompt: s.prompt })),
      // 这条片子是哪几单接起来的。退款、对账、复现全靠它（同 longVideo 的 segmentJobs）
      segmentJobs: made.map((a) => a.jobId),
      videoModel: spec.model,
      from: 'segmentRetake',
    },
    userId: opts.userId ?? null,
  })
  artifacts.patch(out.id, { status: 'completed', path: r.path, points: 0, error: null })
  // 显式选中，理由同 produceLongVideo：variant 是分作用域数的，不选中会显示最后一段
  artifacts.select(out.id)
  const done = artifacts.get(out.id)!
  emit(opts, { type: 'done', artifact: done })
  markShotSynced(spec.shotId, done, 'video')
  await rm(work, { recursive: true, force: true })
  return done
}

/**
 * 出成功了就把这一镜盖成「已同步」（`domain/dirty.ts` 讲了这四个字段是干什么的）。
 *
 * 盖在这里，是因为 `produceImage` / `produceVideo` 是**所有**出图出片的必经之路 ——
 * 分镜表的 `generateStill`、画布节点的 `runImage`、CLI 全走这两个函数。
 * 盖在上层任何一处，都会漏掉另外几条路，然后表现成「有的镜头标脏有的不标」这种
 * 查起来很费劲的毛病。
 *
 * 失败的不盖：一行的画面没出来，它当然还是脏的。
 */
function markShotSynced(shotId: string | null | undefined, done: Artifact, side: 'image' | 'video') {
  if (!shotId || done?.status !== 'completed') return
  shots.markSynced(shotId, side)
}

// ---------------------------------------------------------------- 静帧

/**
 * 分镜表这条路上的 `{{Image N}}` / `{{Node "林夏"}}` —— 翻译，指不明白就别下单。
 *
 * 翻译那一半在 `assembler.ts` 的 `resolveShotMentions`（跟 `previewPrompts` 共用同一份，
 * 理由写在那儿）。这儿只做花钱这条路独有的两件事：把话说给调用方听，以及**抛在下单之前**。
 *
 * 抛的口径和画布那条（`run.ts` 的 `withMentions`）一模一样：知道你指的是哪一条就翻译，
 * 不知道就拦下。猜错的代价不是少一个词，是花几十块钱换回一张改错了对象的图。
 */
function shotMentions(
  prompt: string,
  shot: Shot,
  film: Film,
  groups: readonly SlotGroup[],
  opts: GenOptions,
): string {
  const r = resolveShotMentions(prompt, shot, film, groups)
  for (const m of r.notes) emit(opts, { type: 'note', message: `第 ${shot.shotNumber} 镜：${m}` })
  if (r.errors.length) {
    throw new Error(`第 ${shot.shotNumber} 镜的提示词指不明白，这一单没下：\n${r.errors.join('\n')}`)
  }
  return r.prompt
}

/** 按影片配置给某一镜出静帧。参数全部来自 film + shot，画布节点走 produceImage。 */
export async function generateStill(shotId: string, opts: GenOptions = {}): Promise<Artifact> {
  const shot = shots.get(shotId)
  if (!shot) throw new Error(`镜头 ${shotId} 不存在`)
  const film = films.get(shot.filmId)!

  /**
   * 空锚在这里**自己补掉**，不是报出去让人处理。
   *
   * 「场景参考图还没出就开始出关键帧」是所有者实测踩到的：三镜挂同一个场景资产，
   * 它 refImages=0，于是三镜各自想象了一条街 —— 风格是对的，地点不是同一个，
   * 而整个过程没有一句提示。
   *
   * 早先这里写的是「先 asset portrait 出一张再回来出静帧」——那是把我们的技术债
   * 变成用户的待办事项。资产声明了却没有锚图，是这一镜**必然做不对**的前提缺失，
   * 补它不是额外服务，是把这单活干完；所以直接补，补完接着出图。
   * 「重跑」才需要明确要求，「把没做的做掉」不需要。
   */
  /*
   * 引用指不明白就到此为止 —— **这一句必须排在 `anchorAssets` 前面**。
   *
   * 那一步会替没有锚图的资产现出定妆照，是**真扣点**的；排在它后面的话，
   * 「指不明白就一个点都不扣」这句话（三处口径里都写了）就是假的。
   *
   * 放这儿验和放后面验，结论一模一样：`assembleImagePrompt` 组句只用资产的**名字**，
   * 锚图只进 `referenceImages`，所以补锚前后那句话一个字都不变；
   * 而会拦下的那几种（重名、名字没挂在这一镜上、id 不存在）也跟附件无关 ——
   * 传空分组只是让「指得着但不出附件」那一支不在这儿说话，免得同一条提示说两遍。
   */
  shotMentions(assembleImagePrompt(shot, film).prompt, shot, film, [], { ...opts, onEvent: undefined })

  await anchorAssets(shot, opts)

  const { prompt, referenceImages } = assembleImagePrompt(shot, film)

  return produceImage(
    {
      shotId: shot.id,
      filmId: film.id,
      model: film.imageModel,
      // 附件就一组「图」，所以 `{{Image 2}}` 和 `{{Node "林夏"}}` 都落到「图 K」上
      prompt: shotMentions(prompt, shot, film, IMAGE_GROUP(referenceImages), opts),
      aspectRatio: film.aspectRatio,
      quality: film.imageQuality,
      refImages: referenceImages,
      cropTo: film.aspectRatio,
      tag: `第 ${shot.shotNumber} 镜静帧`,
    },
    opts,
  )
}

/**
 * 把这一镜声明了、却还没有参考图的资产补出定妆照来。
 *
 * 只补**这一镜真的用到**的那几个，不顺手把资产库刷一遍 —— 自动花钱的边界是
 * 「完成当前这单活的必要前提」，多一步都不行。
 *
 * 风格资产不在此列：它本来就只走文字通道（见 `assembler.ts` 里 referenceImages
 * 那段注释），没有参考图是它的正常状态，补了反而会被当成视觉线索送出去。
 *
 * 补失败不拦着出图：锚不上顶多是这一镜漂，拦下来是这一镜彻底没有 ——
 * 后者更糟，而且用户已经为这一镜表达过意图了。
 */
async function anchorAssets(shot: Shot, opts: GenOptions): Promise<void> {
  const ids = [...shot.characterIds, ...shot.propIds, ...(shot.locationId ? [shot.locationId] : [])]
  for (const id of new Set(ids)) {
    const a = assets.get(id)
    if (!a || a.kind === 'style' || a.refImages.length) continue
    emit(opts, { type: 'note', message: `${a.name} 还没有参考图，先补一张再出这一镜` })
    try {
      await generatePortrait(a.id, opts)
    } catch (err) {
      emit(opts, {
        type: 'note',
        message: `${a.name} 的参考图没补成（${err instanceof Error ? err.message : String(err)}），这一镜只能靠文字描述它`,
      })
    }
  }
}

// ---------------------------------------------------------------- 角色定妆照

/**
 * 给资产生成参考图（角色定妆照 / 道具静物 / 场景概念图 / 风格样板）。
 *
 * 这是连续性的第二根支柱：光靠文字描述，模型每次画出来的脸都不一样；
 * 有了这张图当参考，同一个人才能跨镜头保持长相。所以先定妆，再拍片。
 *
 * 四种 kind 要四种画法，这件事上出过事：原来只分「角色」和「其它」，
 * 于是一副眼镜走的是场景概念图那条 ——「广角全景，展示空间结构与主要陈设」，
 * 出来的是个房间不是眼镜，挂回 refImages 反而把后面每一镜带偏。
 * 道具要静物照、风格要样板画面，跟场景是三件不同的事。
 */
export async function generatePortrait(assetId: string, opts: GenOptions = {}): Promise<Artifact> {
  const asset = assets.get(assetId)
  if (!asset) throw new Error(`资产 ${assetId} 不存在`)

  /**
   * **三段构图**：角色、场景、道具各一条设定图模板，
   * 和 `playbooks.ts` 的 character-sheet / scene-sheet / product-sheet 同一套。
   *
   * 2026-08-18 从单帧换成多视图，用户明确要求对齐。**换的是什么要说清楚**：
   * 以前是一张「正面半身、3:4」的单帧，现在是一张「横构图、多视图拼在一页」的设定图。
   * 多视图当参考图送出去，跨镜头的服装和身形有据可依；
   * 代价是单张脸的像素数变少了 —— 所以分辨率这一档不能降，照旧 2K。
   * 风格资产不在这三类里（只有 character / scene / prop），那条保持我们自己的写法。
   */
  const prompt = {
    character: [
      `【角色设定图】${asset.name}——${asset.description}`,
      '【版式】横幅角色设定稿，纯白底，摄影棚中性平光',
      '【排布】正面半身特写、全身正面（居中）、全身左侧面、全身背面四个视图同排，画面里没有道具或背景物',
      '【要求】四个视图是同一个人，五官、发型、发色、服装款式与颜色、配饰完全一致；'
        + '共用同一条地平线与同一打光方向，身高比例一致。不要文字、标注、水印或参考线。',
    ],
    prop: [
      `【道具设定图】${asset.name}——${asset.description}`,
      '【版式】2 行 3 列网格，六个正投影角度，超长焦压平透视，纯白底，摄影棚中性平光',
      '【要求】六格是同一件物体，形制、材质、颜色、使用痕迹完全一致；无手持、无模特、无场景环境。'
        + '不要文字、标注、水印或参考线。',
    ],
    location: [
      `【场景设定图】${asset.name}——${asset.description}`,
      '【版式】2×2 等分网格，每格 16:9 大全景，四个不同机位，中性平光',
      '【要求】四格是同一个空间，建筑结构、墙面与地面材质、家具款式与摆放、光源类型与色温完全一致；'
        + '同一时间、同一天气、同一光线方向，画面中没有人物。不要文字、标注、水印或平面图符号。',
    ],
    style: [
      `【风格样板】一张体现以下视觉风格的电影画面：${asset.name}——${asset.description}`,
      '【构图】一个能把这套风格说清楚的普通画面即可，内容不重要，色调、光比、质感、镜头感才是重点',
      '【要求】单一连续画面，不要文字水印、不要拼图、不要色卡或说明图表。',
    ],
  }[asset.kind].join('\n')

  /**
   * 模型：调用方指定 > 网关清单里最好的那个（挑法见 `portraitModel`）。
   *
   * 原来这里直接写死了一个模型名，是「不要在调用方写死模型」这条规矩的漏网之鱼 ——
   * 定妆照没有影片可依附（资产是跨片的），当时就随手填了一个。
   * 传给 `portraitModel` 的那个名字只是「连模型清单都拉不到」时的最后兜底，
   * 不是选择，写死一个失败的调用总比让整件事炸掉强。
   */
  const model = opts.model ?? (await portraitModel('gemini-3-pro-image', (id) => isHidden('image', id)))

  /*
   * 画幅跟着构图走，**不是跟着「被拍的东西是竖是横」走**。
   * 换成设定图之后三类全是横的：角色那条原文就写着「横向构图」，
   * 场景是 2×2 的 16:9 格（合起来还是 16:9），道具是 2 行 3 列的网格。
   * 以前角色 3:4、道具 1:1 是配单帧构图的，留着会把多视图挤成一坨。
   * 分辨率照旧 2K —— 一张图里塞四到六个视图，降档就什么都看不清了。
   */
  const ratio = { character: '16:9', prop: '16:9', location: '16:9', style: '16:9' }[asset.kind]
  const label = { character: '设定图', prop: '设定图', location: '设定图', style: '风格样板' }[asset.kind]

  /**
   * 参考图 = 用户给这个资产挂的锚 + 这一趟连进卡里的图。**这一段以前整个是缺的。**
   *
   * 2026-08-20 之前 `produceImage` 的参数表里根本没有 `refImages` 这一项，
   * 于是 `set_asset_refs` / `pop asset set --ref` / `PATCH /api/assets/:id` 挂上的图
   * 在「跑资产卡出定妆照」这条路上**一张都没送出去** —— 画布上线连着、
   * 资产详情里图也在，就是没进请求。不报错、正常出图、脸不像，
   * 看着像模型不听话。同一批图在「跑分镜」那条路上是有效的（`assembler` 会取），
   * 所以现象是「有时候管用有时候不管用」。
   * `agent.ts` 规矩 17 里记的那次误判（把「参考图被审核拒了」当成图本身的问题）
   * 就是这个洞造成的。
   *
   * 【为什么要把我们自己出的那些剔掉】
   *
   * `registerPortrait` 会把**每一张跑出来的定妆照追加进 `asset.refImages`**，
   * 所以那一列是混的：用户挂的照片 + 我们历次的产物。
   * 整列照送等于拿自己的输出喂自己 —— 一次比一次糊，而且张数只增不减，
   * 每重抽一次附件就多一张、贵一点。
   * 用户挂图的意思是「照这个长」，不是「照上次那张长」；
   * 重抽本来就是因为上一张不达标（`popxtv-refs-no-stinting` 那条记的用户口径）。
   *
   * **只在这条路上剔。** 「跑分镜」那条**故意**整列照送 —— 定妆照正是分镜要对齐的锚，
   * 见 `assembler.ts` 那段。两条路的差别是有意的，别顺手统一。
   *
   * 张数不设上限：一致性优先靠补参考图，这是用户拍过板的口径。
   */
  const mine = new Set(artifacts.forAsset(asset.id).map((a) => a.path).filter(Boolean) as string[])
  const anchors = [
    ...new Set(
      [...asset.refImages.filter((p) => !mine.has(p)), ...(opts.refImages ?? [])]
        .map((p) => (p.startsWith('/') ? p : resolve(config.dataDir, p))),
    ),
  ]
  if (anchors.length) {
    emit(opts, {
      type: 'note',
      message: `${asset.name}：带上 ${anchors.length} 张参考图当锚`,
    })
  }

  const done = await produceImage(
    {
      assetId: asset.id,
      model,
      prompt,
      aspectRatio: ratio,
      /*
       * 2K 是默认不是死数。多视图设定图降档就什么都看不清（上面那段写了理由），
       * 所以卡上没设就照旧 2K；卡上明写了就听他的 —— 那是显式选择，不是忘了填。
       */
      quality: opts.quality || '2K',
      channel: opts.imageChannel,
      extra: opts.imageExtra,
      ...(anchors.length ? { refImages: anchors } : {}),
      tag: `${asset.name} ${label}`,
    },
    opts,
  )
  if (opts.dryRun) return done

  /*
   * 挂回 refImages 那一步**不在这儿** —— 在 persist 里（见 registerPortrait）。
   *
   * 写在这儿曾经是「等到 completed 就登记」，看着没毛病，实际只覆盖了
   * 「下单的这个调用亲自等到了终态」那一种收法。重启续收、5 分钟巡检、
   * 以及 collecting 闸让第二个收件人提前返回，这三条路都会把图收好、
   * 却让资产上一张参考图都没有。别再挪回来。
   */
  return done
}

// ---------------------------------------------------------------- 视频

export interface MotionOptions extends GenOptions {
  /** 没有静帧时是否允许退化成纯文生视频。默认不允许 —— 那等于放弃连续性。 */
  allowTextFallback?: boolean
}

/**
 * 由静帧生成视频。
 * 连续性的全部依赖就在这：静帧定死人物、场景、光线，视频模型只负责让它动起来。
 */
export async function generateMotion(
  shotId: string,
  tier: VideoTier,
  opts: MotionOptions = {},
): Promise<Artifact> {
  const shot = shots.get(shotId)
  if (!shot) throw new Error(`镜头 ${shotId} 不存在`)
  const film = films.get(shot.filmId)!

  const still = artifacts.selected(shot.id, 'image', null)
  const firstFrame = still?.path ? resolve(config.dataDir, still.path) : null
  if (!firstFrame || !(await localize(firstFrame))) {
    if (!opts.allowTextFallback) {
      throw new Error(
        `第 ${shot.shotNumber} 镜还没有可用静帧，先出图再转视频。` +
          `（跳过静帧直接文生视频会丢掉角色与光线一致性；确实想这么做加 allowTextFallback）`,
      )
    }
    emit(opts, { type: 'note', message: `第 ${shot.shotNumber} 镜无静帧，退化为文生视频，连续性不保证` })
  }

  // 分镜表这一路只有首帧或者什么都没有，没有参考模式（参考图是画布节点才有的连法）
  const { prompt } = assembleVideoPrompt(shot, film, firstFrame ? 'first' : 'none')

  return produceVideo(
    {
      shotId: shot.id,
      filmId: film.id,
      tier,
      model: tier === 'final' ? film.finalVideoModel : film.draftVideoModel,
      /*
       * 这条路一张参考图都不送（首帧是 `first_frame` 字段，不是附件），所以传空分组：
       * 指得着的素材照样认得出来，只是都落在「不会被送出去」那一支 ——
       * 换成名字写进句子、附一条提示，照跑。
       *
       * 这件事必须是「照跑」而不是「拦下」：`{{Node "林夏"}}` 写在运动提示词里
       * 是完全正常的写法（那句话本来就该点名谁在动），拦下等于把一整条出片路堵死。
       * 真该拦的还是拦 —— 名字压根不在这一镜上，那是指错了对象。
       */
      prompt: shotMentions(prompt, shot, film, [], opts),
      aspectRatio: film.aspectRatio,
      resolution: videoResolutionForTier(tier, film.resolution),
      durationSeconds: shot.durationSeconds,
      /*
       * **同期声一律开**，和一张新建的画布视频卡完全一样（规矩 35：`enableSound` 默认 on，
       * run.ts 照它送 generateAudio:true）。分镜行上没有声音开关，所以就是新卡的默认值。
       *
       * 原来这儿是 `needsAudio`：没写台词就送 generateAudio:false，连环境声、音效一起关掉 ——
       * 2026-10-07 有一镜就是这么出成哑片的，而同一部片的画布卡出来是有声的。
       * 画布规矩是「同期声默认开、背景音乐不加」，两件事分开管：
       * 不要音乐靠提示词末尾那句（assembler.ts），不靠关声音。
       */
      wantAudio: true,
      firstFrame,
      tag: `第 ${shot.shotNumber} 镜`,
    },
    opts,
  )
}

// ---------------------------------------------------------------- 批量

/** 并发池。图片一张 45 秒左右，12 镜串行要 9 分钟，必须并发。 */
async function pool<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<(R | Error)[]> {
  const out = new Array<R | Error>(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = cursor++
      if (i >= items.length) return
      try {
        out[i] = await fn(items[i]!, i)
      } catch (err) {
        out[i] = err instanceof Error ? err : new Error(String(err))
      }
    }
  })
  await Promise.all(workers)
  return out
}

export interface BatchOptions extends MotionOptions {
  /** 只处理这些镜号；不传则全片 */
  only?: number[]
  concurrency?: number
  /** 已有成功产物的镜头是否跳过。默认跳过，避免重复花钱。 */
  force?: boolean
}

export async function generateStills(filmId: string, opts: BatchOptions = {}) {
  const film = films.get(filmId)
  if (!film) throw new Error(`影片 ${filmId} 不存在`)
  const targets = pick(shots.list(filmId), opts).filter(
    (s) => opts.force || !artifacts.selected(s.id, 'image', null),
  )
  emit(opts, { type: 'note', message: `静帧：${targets.length} 镜待生成` })
  return pool(targets, opts.concurrency ?? 4, (s) => generateStill(s.id, opts))
}

export async function generateMotions(filmId: string, tier: VideoTier, opts: BatchOptions = {}) {
  const film = films.get(filmId)
  if (!film) throw new Error(`影片 ${filmId} 不存在`)
  const targets = pick(shots.list(filmId), opts).filter(
    (s) => opts.force || !artifacts.selected(s.id, 'video', tier),
  )
  emit(opts, { type: 'note', message: `${tier === 'final' ? '成片' : '草稿'}视频：${targets.length} 镜待生成` })
  // 视频贵，并发开小一点，失败时少烧点
  return pool(targets, opts.concurrency ?? 3, (s) => generateMotion(s.id, tier, opts))
}

function pick(all: Shot[], opts: BatchOptions): Shot[] {
  return opts.only?.length ? all.filter((s) => opts.only!.includes(s.shotNumber)) : all
}

/** 预估整片花费，下单前给个数。图片点数按渠道浮动，只给视频的准数。 */
export async function estimate(filmId: string, tier: VideoTier) {
  const film = films.get(filmId)
  if (!film) throw new Error(`影片 ${filmId} 不存在`)
  const list = shots.list(filmId)
  let videoPoints = 0
  for (const s of list) {
    const m = await resolveMotion(tier === 'final' ? film.finalVideoModel : film.draftVideoModel, {
      aspectRatio: film.aspectRatio,
      resolution: videoResolutionForTier(tier, film.resolution),
      durationSeconds: s.durationSeconds,
      mode: 'first_frame',
      wantAudio: false,
    })
    videoPoints += m.estimatedPoints
  }
  return { shots: list.length, videoPoints: Math.round(videoPoints * 100) / 100 }
}

/**
 * 服务重启后恢复：把还挂着 jobId 的任务继续收回来。
 * 不重新创建任何任务 —— 这是避免重复扣费的最后一道闸。
 *
 * 已经有人在收的那几条会被 `collect` 里的闸原样退回，所以这个函数可以放心地
 * **反复调**：启动时调一次，之后每隔几分钟再调一次（见 server.ts 的巡检）。
 */
export async function resumeUnfinished(opts: GenOptions = {}, onEach?: (a: Artifact) => void) {
  restoreSourceReceipts()
  const pending = [...artifacts.unfinished(), ...artifacts.pendingCandidates()].filter((a) => !collecting.has(a.id) && !(!opts.manual && deliveryRetryDeferred(a.params)) && !(Number(a.params.candidateRetryAt) > Date.now()))
  if (!pending.length) return []
  emit(opts, { type: 'note', message: `恢复 ${pending.length} 个未完成任务` })
  return Promise.all(pending.map(async (a) => {
    const got = await collect(a, jobKindOf(a), a.jobId!, destFor(a), opts)
    /*
     * **收一条就交一条，不等整批。** 调用方（`reapUnfinished`）原来是拿返回的数组
     * 一次性贴回画布的，那等于给所有人加了一道栅栏，走得最慢的那条决定所有人的等待：
     * 池子里混一条 20 分钟的视频，同一批里 3 分钟就出好的图也要陪着转到二十分钟
     * （2026-08-27 实测 16 分 49 秒，现场数字记在 `unstickRuns` 上面）。
     *
     * 包 try 是因为这个回调做的是「贴回画布」——那是展示，坏了不该把这条
     * 已经收回来、已经落盘、已经结算的产物一起判成失败。
     */
    try { onEach?.(got) } catch (e) { console.error('[reap] 贴回画布失败', e) }
    return got
  }))
}

/**
 * 单独把一条产物再收一次。**不下单、不扣点**，只是凭已有的 jobId 去问结果。
 *
 * 为什么要单开一个：超时之后卡上只剩「重跑」这一条路，而重跑是重新下单 ——
 * 任务其实早就跑完了，用户为同一条片子付两次钱。有了这个，
 * 「等太久」的出口就是免费的「查一下结果」，而不是再花 35 点。
 */
// ---------------------------------------------------------------- 出声（音频）

/**
 * 一次音频请求要送的全部东西。语音和音乐**共用一张卡**，字段按模型的 `modes` 分两支：
 *   · 语音（modes 含 `speech`）：`prompt` 是要念的字，配 voiceId / speed / pitch / vol / emotion；
 *   · 音乐（其余）：`prompt` 是曲风描述，配 mode（instrumental / lyrics / auto-lyrics / cover）和 lyrics。
 * 上游接口的形状记在 `gateway/types.ts` 的 CreateAudioInput 上。
 */
export interface AudioSpec {
  nodeId?: string | null
  filmId?: string | null
  model: string
  prompt: string
  voiceId?: string | null
  speed?: number | null
  pitch?: number | null
  vol?: number | null
  emotion?: string | null
  mode?: string | null
  lyrics?: string | null
  referenceAudioPath?: string | null
  /** 音频生成那一档：连进来的所有音频，按连线顺序。翻唱只认第一段（referenceAudioPath） */
  referenceAudioPaths?: string[] | null
  format?: string | null
  /** 音频生成的语种：zh / en。选了而提示词是另一种语言时下单前先翻（domain/prompt-translate.ts）。不填 = 跟着提示词、不翻 */
  language?: string | null
  sampleRate?: number | null
  speechRate?: number | null
  loudnessRate?: number | null
  pitchRate?: number | null
  /** 事件文案前缀 */
  tag: string
}

const MUSIC_LYRIC_TAGS = new Set(['Intro', 'Verse', 'Pre Chorus', 'Chorus', 'Interlude', 'Bridge', 'Outro', 'Post Chorus', 'Transition', 'Break', 'Hook', 'Build Up', 'Inst', 'Solo'])
function unsupportedMusicLyricTags(value: string): string[] {
  return [...value.matchAll(/\[([^\]\r\n]+)\]/g)].map((m) => m[1].trim()).filter((x) => !MUSIC_LYRIC_TAGS.has(x))
}

/**
 * 出声。规矩和出图 / 出片一样：先落产物行，再下单，jobId 同步写回；不重试创建。
 *
 * 几道在花钱之前拦的闸，每一道都是探接口时踩出来的（2026-09-21）：
 *   · 空文字 —— 上游把 `text:""` 判成缺字段回 400，但音乐那边 `prompt:"x"` 一个字母也照收照扣 11 点，
 *     所以「空」要我们自己判，不能指望上游；
 *   · 音色不在清单 —— 上游对不存在的 voiceId **照收单**（202），跑到一半才 failed；
 *   · 模式写错 —— 400，不扣点，但那句 `Invalid music parameters` 什么都没说，这儿先说清楚可选的有哪几档。
 */
export async function produceAudio(spec: AudioSpec, opts: GenOptions = {}): Promise<Artifact> {
  opts.beforeSourceSubmit?.()
  if (channelOf('generation') === 'popxtv' && opts.modelFallback) return withMediaModelFallback('audio', spec, opts, produceAudio)
  if (channelOf('generation') === 'popxtv') {
    assertUsable('audio', spec.model, opts.userId)
    const m = (await discoverAudio()).models.find(m => m.id === spec.model)
    if (!m) throw new Error('源站没有开放这个音频模型')
    const mode = spec.mode || m.modes[0]
    if (!mode || !m.modes.includes(mode)) throw new Error(`本地下单前校验：${m.label || m.id} 不支持音频模式 ${mode || '（空）'}；本次未提交生成。`)
    const speech = mode === 'speech'
    const input = (m.capabilities as any)?.input as Record<string, any> | undefined
    if (!input) throw new Error(`本地下单前校验：${m.label || m.id} 没有可用的音频输入能力清单；本次未提交生成。`)
    const modeSpec = input.modes?.[mode === 'auto-lyrics' ? 'autoLyrics' : mode]
    const schema = (key: string) => modeSpec?.[key] ?? input[key] ?? input.parameters?.[key]
    const checked = (key: string, label: string, value: unknown) => {
      const s = schema(key)
      if (value == null || value === '') {
        if (s?.required) throw new Error(`本地下单前校验：${m.label || m.id} 的 ${mode} 模式要求${label}；本次未提交生成。`)
        return undefined
      }
      if (!s) throw new Error(`本地下单前校验：${m.label || m.id} 的 ${mode} 模式不支持${label}；本次未提交生成。`)
      if (s.enum?.length && !s.enum.includes(value)) throw new Error(`本地下单前校验：${label}不在 ${m.label || m.id} 的可选范围；本次未提交生成。`)
      if (typeof value === 'number' && ((s.min != null && value < s.min) || (s.max != null && value > s.max))) throw new Error(`本地下单前校验：${label}超出 ${m.label || m.id} 的范围；本次未提交生成。`)
      if (typeof value === 'string' && ((s.minLength != null && value.length < s.minLength) || (s.maxLength != null && value.length > s.maxLength))) throw new Error(`本地下单前校验：${label}长度不符合 ${m.label || m.id} 的要求；本次未提交生成。`)
      return value
    }
    const references = spec.referenceAudioPaths ?? (spec.referenceAudioPath ? [spec.referenceAudioPath] : [])
    if (mode === 'references' && !references.length) throw new Error(`本地下单前校验：${m.label || m.id} 的 references 模式需要参考音频；本次未提交生成。`)
    if (mode !== 'references' && mode !== 'cover' && references.length) throw new Error(`本地下单前校验：${m.label || m.id} 的 ${mode} 模式不能携带参考音频；本次未提交生成。`)
    if (mode !== 'cover' && references.length && !input.references) throw new Error(`本地下单前校验：${m.label || m.id} 的 ${mode} 模式不支持参考音频；本次未提交生成。`)
    if (mode !== 'cover' && input.references?.maxItems != null && references.length > input.references.maxItems) throw new Error(`本地下单前校验：${m.label || m.id} 最多支持 ${input.references.maxItems} 条参考音频；本次未提交生成。`)
    await localizeAll([spec.referenceAudioPath, ...references].filter((p): p is string => Boolean(p)))
    let coverPreprocessId: string | undefined
    if (!speech && mode === 'cover') {
      if (!spec.referenceAudioPath) throw new Error('翻唱需要连接一张参考音频卡，这一单没下')
      const started = await createCoverPreprocess(spec.referenceAudioPath)
      if (!started.id) throw new Error('翻唱参考音频预处理没有返回任务号，未创建音乐任务')
      const done = await waitCoverPreprocess(started.id)
      if (!['succeeded', 'success', 'completed', 'done'].includes(done.status)) throw new Error('翻唱参考音频预处理失败，未创建音乐任务')
      coverPreprocessId = done.id
    }
    const audioConfigSchema = input.audio_config
    const audio_config: Record<string, unknown> = {}
    if (audioConfigSchema) {
      const format = spec.format?.trim()
      if (format) {
        if (audioConfigSchema.format?.enum?.length && !audioConfigSchema.format.enum.includes(format)) throw new Error(`本地下单前校验：格式 ${format} 不在 ${m.label || m.id} 的可选范围；本次未提交生成。`)
        audio_config.format = format
      }
      if (spec.sampleRate != null) {
        const effectiveFormat = format || audioConfigSchema.format?.default
        const rates = audioConfigSchema.sample_rate?.byFormat?.[effectiveFormat]
        if (rates?.length && !rates.includes(spec.sampleRate)) throw new Error(`本地下单前校验：采样率 ${spec.sampleRate} 不适用于 ${effectiveFormat || m.label || m.id}；本次未提交生成。`)
        audio_config.sample_rate = spec.sampleRate
      }
      for (const [key, label, value] of [['speech_rate', '生成语速', spec.speechRate], ['loudness_rate', '生成音量', spec.loudnessRate], ['pitch_rate', '生成音调', spec.pitchRate]] as const) {
        if (value == null) continue
        const s = audioConfigSchema[key]
        if (!s || (s.min != null && value < s.min) || (s.max != null && value > s.max)) throw new Error(`本地下单前校验：${label}不符合 ${m.label || m.id} 的能力范围；本次未提交生成。`)
        audio_config[key] = value
      }
    }
    const body = speech
      ? { text: checked('text', '朗读文本', spec.prompt), voiceId: checked('voiceId', '音色', spec.voiceId), speed: checked('speed', '语速', spec.speed), vol: checked('vol', '音量', spec.vol), pitch: checked('pitch', '音调', spec.pitch), emotion: checked('emotion', '情绪', spec.emotion) }
      : { prompt: checked('prompt', '描述', spec.prompt), mode, lyrics: checked('lyrics', '歌词', spec.lyrics), ...(coverPreprocessId ? { coverPreprocessId } : {}) }
    return produceSourceMedia('audio', spec, { model: spec.model, ...body, references: mode === 'cover' ? undefined : references.map(referenceId => ({ referenceId })), audio_config: Object.keys(audio_config).length ? audio_config : undefined }, opts)
  }
  const { models, voices } = await discoverAudio()
  const m = models.find((x) => x.id === spec.model)
  if (!m) {
    throw new Error(`音频模型 ${spec.model || '（空）'} 不在网关清单里，这一单没下、一点没扣。现在有：${models.map((x) => x.id).join(' / ') || '一个都没有（网关没开音频）'}`)
  }
  if (m.available === false) throw new Error(`音频模型 ${m.label || m.id} 上游标为不可用，这一单没下`)
  /* 后台停用 / 仅认证用户那两道闸，跟 produceImage / produceVideo 同一道（2026-09-22 起后台能配音频档） */
  assertUsable('audio', m.id, opts.userId)
  const speech = m.modes.includes('speech')
  if (!speech && audioGenModel(m)) return produceAudioGen(m, spec, opts)
  const prompt = spec.prompt.trim()
  const requestedMode = spec.mode?.trim() || m.modes[0]
  const promptRequired = speech || m.id === 'music-cover' || requestedMode === 'instrumental'
  if (!prompt && promptRequired) throw new Error(speech ? '要念的文字是空的，这一单不下' : '音乐的描述是空的，这一单不下')
  if (m.maxPromptLength && prompt.length > m.maxPromptLength) {
    throw new Error(`文字 ${prompt.length} 字，超过 ${m.label || m.id} 的上限 ${m.maxPromptLength} 字，这一单没下`)
  }
  let voiceId: string | undefined
  let mode: string | undefined
  let lyrics: string | undefined
  if (speech) {
    /*
     * 不填音色 = 「少女音色」（domain/models.ts 的 defaultVoiceId）。
     * 三个入口共用这一处：画布胶囊上显示的、莎莎 / 用户的 AI 不填 voiceId 时真送出去的，是同一个 id。
     */
    voiceId = spec.voiceId?.trim() || defaultVoiceId(voices)
    if (voiceId && voices.length && !voices.some((v) => v.id === voiceId)) {
      throw new Error(`音色 ${voiceId} 不在网关的音色清单里（共 ${voices.length} 个）。上游对不存在的音色照收单、跑完才失败，所以在这儿先拦下，一点没扣`)
    }
  } else {
    mode = requestedMode
    if (m.id === 'music-cover' && !spec.referenceAudioPath) throw new Error('翻唱需要连接一张参考音频卡，这一单没下')
    lyrics = spec.lyrics?.trim() || undefined
    if (m.id === 'music-cover') {
      if (prompt.length < 10) throw new Error('翻唱描述至少 10 字，这一单没下')
      if (prompt.length > 300) throw new Error('翻唱描述超过 300 字，这一单没下')
      if (lyrics && (lyrics.length < 10 || lyrics.length > 1000)) throw new Error('翻唱歌词需为 10–1000 字，这一单没下')
    } else {
      if (mode === 'lyrics' && !lyrics) throw new Error('带歌词模式需要填写演唱歌词，这一单没下')
      if (mode !== 'lyrics') lyrics = undefined
      if (lyrics && lyrics.length > 3500) throw new Error('歌词超过 MiniMax Music 的上限 3500 字，这一单没下')
      const badTags = lyrics ? unsupportedMusicLyricTags(lyrics) : []
      if (badTags.length) throw new Error('歌词含未列入 MiniMax 官方规范的标签：' + [...new Set(badTags)].slice(0, 4).map((x) => '[' + x + ']').join('、') + '。请改用 [Verse]、[Chorus] 等结构标签，这一单没下')
    }
    if (mode && !m.modes.includes(mode)) throw new Error(`${m.label || m.id} 没有「${mode}」这一档，可选：${m.modes.join(' / ')}。这一单没下`)
  }
  const num = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  // 按字计费的也算得出真数了（domain/models.ts 的 audioPoints，10-14 花钱验到小数点后三位）
  const estimated = audioPoints(m, prompt) ?? undefined

  if (opts.dryRun) {
    emit(opts, { type: 'note', message: `[dry-run] ${spec.tag} ${m.id} ${speech ? `音色 ${voiceId ?? '默认'}` : `模式 ${mode}`} ≈ ${estimated ?? '?'} 点` })
    return null as unknown as Artifact
  }

  let coverPreprocessId: string | undefined
  if (!speech && m.id === 'music-cover') {
    const reference = spec.referenceAudioPath!
    let referenceBytes = 0
    await localize(reference)
    try { referenceBytes = statSync(reference).size } catch { throw new Error('翻唱参考音频文件不存在，未创建音乐任务') }
    if (referenceBytes > 50 * 1024 * 1024) throw new Error('翻唱参考音频超过官方 50 MB 上限，未创建音乐任务')
    const referenceMeta = await probe(reference).catch(() => null)
    if (!referenceMeta || !Number.isFinite(referenceMeta.duration)) throw new Error('无法读取翻唱参考音频时长，未创建音乐任务')
    if (referenceMeta.duration < 6 || referenceMeta.duration > 360) throw new Error('翻唱参考音频需为 6 秒至 6 分钟，未创建音乐任务')
    const started = await createCoverPreprocess(reference)
    if (!started.id) throw new Error('翻唱参考音频预处理没有返回任务号，未创建音乐任务')
    const done = await waitCoverPreprocess(started.id)
    if (!['succeeded', 'success', 'completed', 'done'].includes(done.status)) {
      throw new Error(`翻唱参考音频预处理失败${done.error ? `：${done.error}` : ''}，未创建音乐任务`)
    }
    coverPreprocessId = done.id
    if (!lyrics) lyrics = done.lyrics?.trim()
    if (!lyrics) throw new Error('翻唱参考音频没有提取到歌词，请补填演唱歌词；未创建音乐任务')
    if (lyrics.length < 10 || lyrics.length > 1000) throw new Error('翻唱歌词需为 10–1000 字，这一单没下')
  }

  const params: Record<string, unknown> = speech
    ? { voiceId: voiceId ?? null, speed: num(spec.speed) ?? null, pitch: num(spec.pitch) ?? null, vol: num(spec.vol) ?? null, emotion: spec.emotion?.trim() || null, billingType: m.billingType ?? null }
    : { mode: mode ?? null, lyrics: lyrics ?? null, billingType: m.billingType ?? null }

  const a = artifacts.create({
    nodeId: spec.nodeId ?? opts.nodeId ?? null,
    filmId: spec.filmId ?? null,
    kind: 'audio',
    model: m.id,
    prompt,
    params: { ...params, ...toolStamp(opts.tool) },
    userId: opts.userId ?? null,
  })
  return runJob(
    a,
    'audio',
    (clientToken) =>
      createAudioJob({
        clientToken,
        model: m.id,
        ...(speech
          ? { text: prompt, voiceId, speed: num(spec.speed), pitch: num(spec.pitch), vol: num(spec.vol), emotion: spec.emotion?.trim() || undefined }
          : { prompt, mode, ...(lyrics ? { lyrics } : {}), ...(coverPreprocessId ? { coverPreprocessId } : {}) }),
      }),
    destFor(a),
    opts,
    estimated,
  )
}

/** 源站文生不经过直连的参数修正 / 换渠道机制，字段严格以源站契约为准。 */
async function produceSourceMedia(kind: Exclude<JobKind, 'models3d'>, spec: ImageSpec | VideoSpec | AudioSpec, input: Record<string, unknown>, opts: GenOptions): Promise<Artifact> {
  opts.beforeSourceSubmit?.()
  const body = sourceMediaBody(kind, input)
  const nodeId = spec.nodeId ?? opts.nodeId
  const pending = nodeId ? unresolvedMediaRequest(nodeId) : null
  if (pending) throw new Error('这张卡的原请求尚未确认，请按原请求续接，勿重新生成。本地请求：' + pending)
  const owner = opts.userId || (spec.filmId ? films.get(spec.filmId)?.ownerSub : null) || ('assetId' in spec && spec.assetId ? assets.get(spec.assetId)?.ownerSub : null) || (config.mode === 'single' ? users.owner()?.sub : null)
  if (!owner) throw new Error('源站生成缺少本地用户归属，未提交任务')
  if (!spec.prompt.trim() && !(kind === 'audio' && 'lyrics' in spec && spec.lyrics?.trim())) throw new Error('生成内容为空，本次未提交源站')
  const models = kind === 'audio' ? (await discoverAudio()).models : kind === 'images' ? (await discover()).imageModels : (await discover()).videoModels
  if (!models.some(m => m.id === spec.model)) throw new Error('源站没有开放这个模型，请重新选择源站目录中的模型')
  if (opts.dryRun) { emit(opts, { type: 'note', message: '[dry-run] PopxTV 源站文生，实扣以源站 chargedPoints 为准，本地不扣点' }); return null as unknown as Artifact }
  const a = artifacts.create({
    shotId: 'shotId' in spec ? spec.shotId ?? null : null, assetId: 'assetId' in spec ? spec.assetId ?? null : null,
    nodeId: spec.nodeId ?? opts.nodeId ?? null, filmId: spec.filmId ?? null,
    kind: kind === 'images' ? 'image' : kind === 'videos' ? 'video' : 'audio', tier: 'tier' in spec ? spec.tier : undefined,
    model: spec.model, prompt: spec.prompt, params: { ...body, aiChannel: 'popxtv', ...(opts.generationAttempt ? { generationAttempt: opts.generationAttempt } : {}), ...toolStamp(opts.tool) }, userId: owner,
  })
  return runJob(a, kind, token => kind === 'images' ? createImageJob({ ...body, model: spec.model, prompt: spec.prompt, clientToken: token }) : kind === 'videos' ? createVideoJob({ ...body, model: spec.model, prompt: spec.prompt, clientToken: token }) : createAudioJob({ ...body, model: spec.model, clientToken: token }), destFor(a), opts)
}

/** 音频生成不填格式 / 采样率时用的那一对（「中文 · 24k · wav」，语言上游没报） */
export const AUDIO_GEN_DEFAULT = { format: 'wav', sampleRate: 24000 } as const

/** 音频生成那一档（人声 / 音效 / 音乐一体，可挂参考音频）。判据是上游 modes，不按名字猜 */
export function audioGenModel(m: { modes: string[] }): boolean {
  return !m.modes.includes('speech') && (m.modes.includes('references') || m.modes.includes('text'))
}

/**
 * 音频生成（seed-audio-1.0）。参考音频走 `references[].audio_data`（纯 base64）——
 * 网关要能从外面拉到才用得上 audio_url，而我们的文件刚生成时多半只在本机，所以一律内联送。
 *
 * 下单前在我们这边拦的：空描述、描述超长、参考超条数 / 超大 / 超长、还没出声的参考、格式 / 采样率 / 三个调节不在上游报的取值域里。
 * 上限全读能力发现（gateway/types.ts 的 AudioCapability），拉不到能力发现就只拦空描述，其余交给上游。
 * **一段都不悄悄丢**：连了 4 段而上游只收 3 段，直接说清楚、不下单 —— 丢掉哪段由人定，不由我们猜。
 */
async function produceAudioGen(m: AudioModel, spec: AudioSpec, opts: GenOptions): Promise<Artifact> {
  const prompt = spec.prompt.trim()
  const paths = (spec.referenceAudioPaths ?? []).filter((p): p is string => typeof p === 'string')
  /* 描述空着但挂了参考音频也能下（只挂参考、提示词空着，发送钮照样可点）；两样都没有才拦 */
  if (!prompt && !paths.length) throw new Error('想要什么声音的描述是空的，也没挂参考音频，这一单不下')
  if (m.maxPromptLength && prompt.length > m.maxPromptLength) {
    throw new Error(`描述 ${prompt.length} 字，超过 ${m.label || m.id} 的上限 ${m.maxPromptLength} 字，这一单没下`)
  }
  const cap = m.capabilities?.input
  const refCap = cap?.references
  if (paths.length && refCap?.maxItems != null && paths.length > refCap.maxItems) {
    throw new Error(`连了 ${paths.length} 段参考音频，${m.label || m.id} 最多收 ${refCap.maxItems} 段。断开几条线再跑，这一单没下`)
  }
  const references: { audio_data: string }[] = []
  for (const [i, p] of paths.entries()) {
    await localize(p)
    let bytes = 0
    try { bytes = statSync(p).size } catch { throw new Error(`第 ${i + 1} 段参考音频的文件找不到，这一单没下`) }
    if (refCap?.maxBytes && bytes > refCap.maxBytes) {
      throw new Error(`第 ${i + 1} 段参考音频 ${(bytes / 1048576).toFixed(1)} MB，超过上限 ${(refCap.maxBytes / 1048576).toFixed(0)} MB，这一单没下`)
    }
    if (refCap?.maxDurationSeconds) {
      const meta = await probe(p).catch(() => null)
      if (meta && Number.isFinite(meta.duration) && meta.duration > refCap.maxDurationSeconds + 0.05) {
        throw new Error(`第 ${i + 1} 段参考音频 ${meta.duration.toFixed(1)} 秒，超过上限 ${refCap.maxDurationSeconds} 秒。先用音频卡上的「截取」剪一段，这一单没下`)
      }
    }
    references.push({ audio_data: (await readFile(p)).toString('base64') })
  }
  const ac = cap?.audio_config
  const audio_config: NonNullable<CreateAudioInput['audio_config']> = {}
  /* 没填就用默认「24k · wav」，上游自己的默认是 mp3 / 48k。
     三个入口不填时都走这一处，画布胶囊上印的也是这一对（canvas.ts AUDIO_GEN_DEFAULT） */
  const format = spec.format?.trim() || (ac?.format?.enum?.includes(AUDIO_GEN_DEFAULT.format) ? AUDIO_GEN_DEFAULT.format : undefined)
  const rateDefault = (ac?.sample_rate?.byFormat?.[format ?? ''] ?? []).includes(AUDIO_GEN_DEFAULT.sampleRate) ? AUDIO_GEN_DEFAULT.sampleRate : undefined
  if (format) {
    if (ac?.format?.enum?.length && !ac.format.enum.includes(format)) throw new Error(`格式 ${format} 不在可选里（${ac.format.enum.join(' / ')}），这一单没下`)
    audio_config.format = format
  }
  const rate = typeof spec.sampleRate === 'number' && Number.isFinite(spec.sampleRate) ? spec.sampleRate : rateDefault
  if (rate != null) {
    const allowed = ac?.sample_rate?.byFormat?.[format ?? ac?.format?.default ?? '']
    if (allowed?.length && !allowed.includes(rate)) throw new Error(`采样率 ${rate} 不在 ${format ?? ac?.format?.default} 可选的里面（${allowed.join(' / ')}），这一单没下`)
    audio_config.sample_rate = rate
  }
  for (const [key, label, v] of [['speech_rate', '语速', spec.speechRate], ['loudness_rate', '音量', spec.loudnessRate], ['pitch_rate', '音调', spec.pitchRate]] as const) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    const r = ac?.[key]
    if (r && ((r.min != null && v < r.min) || (r.max != null && v > r.max))) throw new Error(`${label} ${v} 超出 ${r.min}–${r.max}，这一单没下`)
    audio_config[key] = v
  }
  const estimated = audioPoints(m, prompt) ?? undefined
  /*
   * 语种（设置浮层第一组「中文 / 英文」）。上游这个模型没开语种参数，它照提示词的语言出声，
   * 所以选的语种和提示词不一样时，下单前用文本模型把提示词翻过去再送（莎莎的底座，记 llmSpend）。卡上那段字不动。
   * 一样就不翻、一个 token 都不花。翻失败这一单不下 —— 送原文出来的是另一种语言，等于没按他选的做。
   */
  /* 没选语种 = 跟着提示词，不翻（第三方 AI / 莎莎写英文提示词又没填语种时，别悄悄给他翻成中文）；选了才按选的来 */
  const from = prompt ? promptLang(prompt) : null
  const lang: PromptLang = spec.language === 'en' || spec.language === 'zh' ? spec.language : (from ?? 'zh')
  if (opts.dryRun) {
    emit(opts, { type: 'note', message: `[dry-run] ${spec.tag} ${m.id} 参考 ${references.length} 段 语种 ${lang}${from && from !== lang ? '（会先翻译）' : ''} ≤ ${estimated ?? '?'} 点` })
    return null as unknown as Artifact
  }
  let sent = prompt
  if (from && from !== lang) {
    if (!opts.userId) throw new Error('要先把提示词译成' + (lang === 'en' ? '英文' : '中文') + '，可这一单没有归属用户，记不了翻译的账。这一单没下')
    const t = await translatePrompt({ text: prompt, to: lang, sub: opts.userId, filmId: spec.filmId ?? null, ref: spec.nodeId ?? null })
      .catch((err) => { throw new Error('按语种「' + (lang === 'en' ? '英文' : '中文') + '」先翻译提示词没成：' + (err instanceof Error ? err.message : String(err)) + '。这一单没下、一点没扣') })
    sent = t.text
    emit(opts, { type: 'note', message: `${spec.tag}：语种选的是${lang === 'en' ? '英文' : '中文'}，提示词已先翻译再送` })
  }
  const a = artifacts.create({
    nodeId: spec.nodeId ?? opts.nodeId ?? null,
    filmId: spec.filmId ?? null,
    kind: 'audio',
    model: m.id,
    prompt: sent,
    params: { references: references.length, language: lang, ...(sent !== prompt ? { promptOriginal: prompt } : {}), ...audio_config, billingType: m.billingType ?? null, ...toolStamp(opts.tool) },
    userId: opts.userId ?? null,
  })
  return runJob(
    a,
    'audio',
    (clientToken) => createAudioJob({
      clientToken, model: m.id, prompt: sent,
      ...(references.length ? { references } : {}),
      ...(Object.keys(audio_config).length ? { audio_config } : {}),
    }),
    destFor(a),
    opts,
    estimated,
  )
}

// ---------------------------------------------------------------- 3D（Tripo）

export interface Model3dSpec {
  nodeId: string
  filmId: string
  params: Record<string, unknown>
  inputs: Model3dInputs
  /** 事件文案前缀 */
  tag: string
  /** 展 UV 几套方案里的第几套（model3d-land.ts 文件头）：同一批 batch 相同、index 0 起、of 是这一批几套 */
  scheme?: { batch: string; index: number; of: number }
}

/** 请求体里的本机绝对路径换成 data 下的相对路径再存（产物行是给人看的，也会发给浏览器） */
const storableBody = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(storableBody)
  if (v && typeof v === 'object') {
    if ('$file' in v) return { $file: relative(config.dataDir, String((v as { $file: string }).$file)) }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, storableBody(x)]))
  }
  return v
}

/**
 * 出 3D。规矩和出图出声一样：先落产物行、再下单、任务号同步写回，不重试创建（Tripo 也没有幂等键）。
 * 被改掉的参数（planModel3d 的 notes）一条不吞地发 note —— runNode 会把它们交给三个入口。
 */
export async function produceModel3d(spec: Model3dSpec, opts: GenOptions = {}): Promise<Artifact> {
  if (!tripoConfigured()) throw new Error('3D 服务还没接好（服务端缺 Tripo 密钥），这一单没下')
  const plan = planModel3d(spec.params, spec.inputs)
  // 几套方案的每一单都要算一遍计划，notes 只在第一套发（不然同一句话念四遍）
  if (!spec.scheme?.index) for (const n of plan.notes) emit(opts, { type: 'note', message: `${spec.tag}：${n}` })
  if (opts.dryRun) {
    const which = spec.scheme ? `第 ${spec.scheme.index + 1}/${spec.scheme.of} 套 ` : ''
    emit(opts, { type: 'note', message: `[dry-run] ${spec.tag} ${which}${plan.label} ${plan.create.path} ≈ ${plan.points} 点 ${JSON.stringify(storableBody(plan.create.body))}` })
    return null as unknown as Artifact
  }
  const src = spec.inputs.source
  const a = artifacts.create({
    nodeId: spec.nodeId,
    filmId: spec.filmId,
    kind: 'model3d',
    model: plan.model,
    prompt: plan.prompt,
    params: {
      op: plan.op, mode: plan.mode, label: plan.label, credits: plan.credits, notes: plan.notes,
      request: { path: plan.create.path, body: storableBody(plan.create.body) },
      ...(src ? { sourceName: src.name, sourceTaskId: src.taskId } : {}),
      // 动作卡沿用源的骨架；绑骨卡的骨架下单时才知道（rig-check 推荐的），在 create 里补
      rigType: (plan.create.body.rig_type as string | undefined) ?? src?.rigType ?? null,
      // 动作 / 转格式那几样 Tripo 可能不回预览图，那就沿用源卡的
      sourcePoster: src ? edgesSourcePoster(spec.nodeId) : null,
      /*
       * 转格式出来的多半是 FBX / OBJ / STL，读不出面数和骨骼：交付卡上照样要有这些读数（做游戏的人拿它对预算），
       * 就从源卡抄一份，按这一单的缩放把尺寸换算过去。转格式不改面数（没写 face_limit 时）、不动骨骼和动作
       */
      ...(plan.op === 'convert' ? { sourceInfo: sourceInfoOf(spec.nodeId, Number(plan.create.body.scale_factor) || 1, plan.create.body.face_limit, Boolean((plan.create.body.input as { $task?: unknown } | undefined)?.$task)) } : {}),
      // 落地的 GLB 要缩到多高：卡上填的；没填的人形默认要等骨架定了（rig-check 回来）才知道，saveModel3d 里由 targetHeight 补
      scaleTo: plan.op === 'convert' ? null : plan.height,
      ...(plan.op === 'convert' && plan.height ? { scaledTo: plan.height } : {}),
      ...(spec.scheme ? { uvBatch: spec.scheme.batch, uvIndex: spec.scheme.index, uvOf: spec.scheme.of } : {}),
      ...toolStamp(opts.tool),
    },
    userId: opts.userId ?? null,
  })
  return runJob(
    a,
    'models3d',
    async () => {
      const job = await createTripoJob(plan.create)
      const rig = (job.raw as { rig_type?: unknown } | undefined)?.rig_type
      if (typeof rig === 'string' && rig) artifacts.mergeParams(a.id, { rigType: rig })
      return job
    },
    destFor(a),
    opts,
    plan.points,
  )
}

/**
 * 源 3D 卡的读数（面数、尺寸、骨骼、动作），按缩放换算尺寸。转格式卡读不出这些时用它。
 * 拿任务号当输入时 Tripo 缩的是它手里那份（rawSize），不是我们本机缩过高度的那份
 */
function sourceInfoOf(nodeId: string, scale: number, faceLimit: unknown, fromTask: boolean): Model3dInfo | null {
  for (const e of edges.incoming(nodeId).sort((x, y) => x.createdAt - y.createdAt)) {
    const s = nodes.get(e.sourceId)
    if (s?.type !== 'model3d') continue
    const d = s.data as Record<string, unknown>
    const base = fromTask && Array.isArray(d.rawSize) && d.rawSize.length === 3 ? d.rawSize : d.size
    const size = Array.isArray(base) && base.length === 3 ? (base as number[]).map((v) => Math.round(v * scale * 1000) / 1000) as [number, number, number] : null
    return {
      faces: typeof faceLimit === 'number' ? Math.min(faceLimit, Number(d.faces) || faceLimit) : Number(d.faces) || 0,
      vertices: Number(d.vertices) || 0, size, meshes: 0,
      rigged: Boolean(d.rigged), joints: Number(d.joints) || 0,
      animations: Array.isArray(d.animations) ? d.animations as string[] : [], clips: Array.isArray(d.clips) ? d.clips as Model3dInfo['clips'] : [],
      parts: Array.isArray(d.parts) ? d.parts as string[] : [], textures: 0,
    }
  }
  return null
}

/** 源 3D 卡的预览图（相对路径）。只看第一条连进来的 3D 卡，和 model3dInputs 取源同一个口径 */
function edgesSourcePoster(nodeId: string): string | null {
  for (const e of edges.incoming(nodeId).sort((x, y) => x.createdAt - y.createdAt)) {
    const s = nodes.get(e.sourceId)
    if (s?.type === 'model3d' && typeof s.data.poster === 'string' && s.data.poster) return s.data.poster
  }
  return null
}

/** 认模型文件的格式。别信链接后缀 —— 先看魔数，看不出来再看链接 */
function modelExt(bytes: Uint8Array, url: string): string {
  const head = new TextDecoder().decode(bytes.subarray(0, 32))
  if (bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) return 'glb'
  if (head.startsWith('Kaydara FBX Binary') || head.includes('FBXHeaderExtension')) return 'fbx'
  const fromUrl = extname(new URL(url).pathname).slice(1).toLowerCase()
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return fromUrl === 'usdz' || fromUrl === '3mf' ? fromUrl : 'zip'
  if (/^(obj|stl|gltf|usdz|3mf|fbx|glb)$/.test(fromUrl)) return fromUrl
  if (head.startsWith('solid')) return 'stl'
  return fromUrl || 'bin'
}

/** 下一个 Tripo 产出的链接。它 5 分钟就过期：下失败了重查一次任务换新链接再下（文件头那条坑） */
async function fetchTripoFile(job: Job, pick: (j: Job) => string | undefined): Promise<{ bytes: Uint8Array; url: string } | null> {
  for (let round = 0; round < 2; round++) {
    const current = round === 0 ? job : await getTripoJob(job.id)
    const url = pick(current)
    if (!url) return null
    try {
      const res = await mediaRequest(url, { signal: AbortSignal.timeout(300_000) })
      return { bytes: new Uint8Array(await res.arrayBuffer()), url }
    } catch (err) {
      if (round === 1) throw err
    }
  }
  return null
}

const tripoOut = (j: Job) => ((j.raw as { output?: Record<string, unknown> } | undefined)?.output ?? {}) as Record<string, unknown>
const outUrl = (key: string) => (j: Job) => { const v = tripoOut(j)[key]; return typeof v === 'string' && v ? v : undefined }

/**
 * 落一单 3D：模型文件 + Tripo 渲的预览图（+ 展 UV 那张布局图），读一遍 GLB 头记面数 / 尺寸 / 骨骼。
 * 预览图拿不到（动作、转格式那几样未必回）就沿用源卡那张，卡面不至于是空的。
 */
async function saveModel3d(a: Artifact, job: Job, dest: Dest, points: number | null): Promise<Artifact> {
  const got = await fetchTripoFile(job, (j) => j.media?.url)
  if (!got) throw new Error('Tripo 说做完了，但回包里没有模型链接')
  const ext = modelExt(got.bytes, got.url)
  if (ext === 'glb') validateGlbBytes(got.bytes)
  await mkdir(dest.dir, { recursive: true })
  const full = resolve(dest.dir, `${dest.name}.${ext}`)
  const extra: Record<string, unknown> = { format: ext, tripoTaskId: String((job.raw as { task_id?: unknown } | undefined)?.task_id ?? job.id.replace(/^tripo-/, '')) }
  let bytes = got.bytes
  // FBX 也读（四边面只能是 FBX，四边面模型接展 UV / 贴图 Tripo 一路回 FBX —— model3d.ts readFbxInfo 那段）；包围盒 FBX 不读，下面从源卡借
  let info = ext === 'glb' ? readGlbInfo(bytes) : ext === 'fbx' ? readFbxInfo(bytes) : null
  /*
   * 高度缩进文件里（不是在根节点上挂一个缩放）：卡上填了按填的，人形没填按 1.8 米（targetHeight）。
   * 10-27 之前只有转格式那一步缩得了，交 GLB 的（Godot / Blender / 网页 / 导演台）拿到的永远是 Tripo 归一的 1 米 ——
   * 有一次 AI 传了 height 1.7，交出去的还是 1 米高。转格式那一步 Tripo 已经按 scale_factor 缩过了，不再缩
   */
  if (ext === 'glb' && info?.size && a.params.op !== 'convert') {
    const rawH = info.size[1]
    const want = targetHeight({ height: a.params.scaleTo }, String(a.params.op ?? ''), typeof a.params.rigType === 'string' ? a.params.rigType : null, rawH)
    if (want.height != null && rawH > 0 && Math.abs(want.height / rawH - 1) > 0.002) {
      const scaled = scaleGlb(bytes, want.height / rawH)
      const after = scaled ? readGlbInfo(scaled) : null
      if (scaled && after) {
        after.rawSize = info.size
        bytes = scaled
        info = after
        extra.scaledTo = want.height
      }
    }
  }
  await writeFile(full, bytes)
  const borrowed = (a.params.sourceInfo as Model3dInfo | undefined) ?? null
  info ??= borrowed
  /* FBX 读不出包围盒：转格式卡按缩放换算过的源尺寸（sourceInfo），展 UV / 贴图这类不改形的照抄源卡的 —— 交付时最常问的就是多高 */
  if (info && !info.size && ext !== 'glb') {
    const src = borrowed?.size ?? (a.params.op === 'uv' || a.params.op === 'texture' ? sourceInfoOf(a.nodeId ?? '', 1, undefined, false)?.size : null)
    if (src) info.size = src
  }
  if (info) extra.info = info
  // 验收图（白模四视图）先在后台渲好：AI 读卡时直接是现成的。子进程里渲，不卡服务；渲不出来就算了
  if (ext === 'glb') void modelSheetFile(full, '+x').catch(() => null)
  const saveImage = async (key: string, suffix: string) => {
    const img = await fetchTripoFile(job, outUrl(key)).catch(() => null)
    if (!img) return null
    const file = resolve(dest.dir, `${dest.name}-${suffix}.${sniffExt(img.bytes, 'png')}`)
    await writeFile(file, img.bytes)
    const rel = relative(config.dataDir, file)
    queueArchive(rel)
    return rel
  }
  extra.poster = await saveImage('rendered_image_url', 'poster') ?? a.params.sourcePoster ?? null
  const uv = await saveImage('uv_render_url', 'uv')
  if (uv) extra.uvRender = uv
  artifacts.mergeParams(a.id, extra)
  return publishSaved(artifacts.get(a.id)!, full, 'models3d', points)
}

/** 只验到「是一个完整的 glTF 2.0 二进制」为止：文件头、长度对得上、首块是 JSON。几何对不对交给查看器 */
function validateGlbBytes(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.byteLength < 20 || v.getUint32(4, true) !== 2 || v.getUint32(8, true) !== b.byteLength || v.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error(`收到的模型文件不完整（${b.byteLength} 字节），不是一个能打开的 GLB`)
  }
}

export async function collectOne(
  artifactId: string,
  opts: GenOptions = {},
  waitMs = 12000,
): Promise<Artifact> {
  restoreSourceReceipts()
  const a = artifacts.get(artifactId)
  if (!a) throw new Error(`产物 ${artifactId} 不存在`)
  if (!a.jobId) throw new Error('这条产物没有 jobId，收不回来 —— 当初就没下单成功')
  if (a.status === 'completed' && !a.params.candidateDeliveryPending && (a.path || a.kind !== 'image' || isTextImageResult(a.params))) return a
  // 默认只等 12 秒：这是挂在一次点击后面的，不能让人对着转圈等 20 分钟。
  // 没等到就还是「在跑」，巡检会接着收
  return collect(a, jobKindOf(a), a.jobId, destFor(a), opts, waitMs)
}

export type { Film }

/** 台账已落 pj_、artifact 还没写 jobId 时崩溃：只补关联，再交给现有收件链。 */
export function restoreSourceReceipts(): number {
  let count = 0
  for (const receipt of knownMediaReceipts()) {
    const a = artifacts.get(receipt.localRef)
    if (!a || a.jobId || a.params.aiChannel !== 'popxtv' || deliveryOptions(a).owner !== receipt.ownerSub) continue
    artifacts.patch(a.id, { jobId: receipt.sourceJobId, status: 'running', error: null })
    artifacts.mergeParams(a.id, { submission: { stage: 'accepted', clientToken: a.id, at: Date.now() } })
    count++
  }
  return count
}
