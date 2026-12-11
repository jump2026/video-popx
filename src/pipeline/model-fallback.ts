/** 画布助手一次授权内的源站媒体换模；/v1 每次仍只提交一笔独立任务。 */
import { discover, discoverAudio } from '../gateway/client.ts'
import { imageParams, imageResultCount } from '../gateway/params.ts'
import { selectableMediaModel } from '../gateway/availability.ts'
import { artifacts } from '../db/index.ts'
import { sourceSelf } from '../source/client.ts'
import { decorate, type Scene } from '../domain/models.ts'
import { generationConnectionIdentity, modelCooldown, coolModel, automaticModelCooldowns } from '../domain/model-cooldown.ts'
import { GENERATION_RETRY_MAX, GenerationRetryStopped, retryGeneration, type GenerationAttempt, type RetryStop } from '../domain/generation-retry.ts'
import { recommendVideoModels, type RecommendInput } from '../domain/video-recommend.ts'
import type { Artifact } from '../domain/types.ts'
import { SourceError, safeSourceRequestId } from '../source/errors.ts'
import { randomUUID } from 'node:crypto'
import type { AudioModel } from '../gateway/types.ts'
import type { AudioSpec, GenOptions, ImageSpec, VideoSpec } from './generate.ts'

type Spec = ImageSpec | VideoSpec | AudioSpec
const canonical = (v: unknown): string => JSON.stringify(v, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value)
const number = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null
const SERVICE_CODES = new Set(['channel_unavailable', 'model_temporarily_unavailable', 'upstream_task_failed'])

/** 仅信任源站结构化分类，不从自由文案猜“服务故障”或“已退款”。 */
export function serviceModelFailure(a: Artifact): boolean {
  return a.params.aiChannel === 'popxtv' && a.status === 'failed' && SERVICE_CODES.has(String(a.params.sourceErrorCode))
}
export function safeModelFailure(a: Artifact): boolean {
  if (!serviceModelFailure(a)) return false
  const p = a.params
  if (p.sourceRetryable === false || p.sourceState === 'submission_unknown'
    || p.sourceRetryAction != null && !['manual_retry', 'switch_model'].includes(String(p.sourceRetryAction))) return false
  // 新码必须收到完整的公开许可；不能从自由文案、HTTP错误或退款推断此例外。
  if (p.sourceErrorCode === 'upstream_task_failed' && (!a.jobId || p.sourceState !== 'failed'
    || p.sourceErrorJobId !== a.jobId || !safeSourceRequestId(p.sourceRequestId)
    || p.sourceRetryable !== true || p.sourceRetryAction !== 'switch_model' || p.sourceOutputCount !== 0)) return false
  if (!a.jobId) return p.sourceSubmitted === false && !p.sourceErrorJobId
  return (p.sourceState === 'failed' || p.sourceState === 'rejected')
    && p.sourceActualModel === a.model && p.sourceBillingState === 'refunded' && p.sourceChargedPoints === 0
    && !p.resultDelivery && !p.completedResult
}

function latestSafeModelFailure(a: Artifact): boolean {
  const latest = artifacts.get(a.id)
  return Boolean(latest && safeModelFailure(latest))
}

export function videoFallbackRequirements(s: VideoSpec, excluded: string[]): RecommendInput {
  const mode = s.forceMode ?? (s.firstFrame && s.lastFrame ? 'first_last_frame' : s.firstFrame ? 'first_frame'
    : s.refImages?.length || s.refVideos?.length || s.refAudios?.length ? 'references' : 'text')
  return {
    task: '保留原提示词、素材、模式和参数，只替换故障模型', mode,
    durationSeconds: s.durationSeconds, aspectRatio: s.aspectRatio, resolution: s.resolution,
    referenceImageCount: Number(Boolean(s.firstFrame)) + Number(Boolean(s.lastFrame)) + (s.refImages?.length ?? 0),
    referenceVideoCount: s.refVideos?.length ?? 0, referenceAudioCount: s.refAudios?.length ?? 0,
    generateAudio: s.wantAudio, numInferenceSteps: s.inferenceSteps, seed: s.seed, negativePrompt: s.negativePrompt,
    webSearch: s.webSearch, ...(s.autoDuration ? { autoDuration: true } : {}), promptLength: [...s.prompt].length,
    excludedModelIds: excluded, candidateLimit: 5,
  }
}

/** 新候选必须保留旧实际出站值；不把旧归一化降档当作新授权。 */
export function preservedSourceRequest(kind: Scene, s: Spec, a: Artifact): boolean {
  if (a.model !== s.model || a.prompt !== s.prompt) return false
  const p = a.params
  if (kind === 'image') {
    const v = s as ImageSpec
    // 缺少明确档位/画幅声明时，不能把转换器“取最近值”的结果当作新授权。
    return p.aspectRatio === v.aspectRatio && (p.imageSize === v.quality || p.size === v.quality)
      && canonical(p.referenceImages ?? []) === canonical(v.refImages ?? [])
  }
  if (kind === 'audio') return true // 音频仅接受相同显式输入契约。
  const v = s as VideoSpec
  for (const key of ['durationSeconds', 'aspectRatio', 'resolution'] as const) if (p[key] !== v[key]) return false
  for (const [key, value] of [['seed', v.seed], ['numInferenceSteps', v.inferenceSteps], ['negativePrompt', v.negativePrompt], ['webSearch', v.webSearch]] as const) {
    if (value != null && value !== '' && p[key] !== value) return false
  }
  if (typeof v.wantAudio === 'boolean' && typeof p.generateAudio === 'boolean' && p.generateAudio !== v.wantAudio) return false
  if (p.mode !== undefined && p.mode !== videoFallbackRequirements(v, []).mode) return false
  if ((p.firstFrame ?? null) !== (v.firstFrame ?? null) || (p.lastFrame ?? null) !== (v.lastFrame ?? null)) return false
  for (const [key, expected] of [['referenceImages', v.refImages], ['referenceVideos', v.refVideos], ['referenceAudios', v.refAudios]] as const) {
    if (canonical(p[key] ?? []) !== canonical(expected ?? [])) return false
  }
  return true
}

/** 只使用目录明确给出的总价/逐档价，不补价、不折算、不在本地扣费。 */
export async function sourceFallbackQuote(kind: Scene, s: Spec): Promise<number | null> {
  if (kind === 'video') {
    const v = s as VideoSpec, m = (await discover()).videoModels.find(m => m.id === s.model && m.viaSource)
    return number(m?.sourcePrices?.durations.find(d => d.durationSeconds === v.durationSeconds)?.resolutions[v.resolution])
  }
  if (kind === 'image') {
    const v = s as ImageSpec, m = (await discover()).imageModels.find(m => m.id === s.model && m.viaSource)
    // 没有编辑输入/组图的精确报价协议，不能把文生单张价格当作本次总价。
    if (!m || v.refImages?.length || imageResultCount(m) !== 1 || v.extra && Object.keys(v.extra).length) return null
    return m.pointsBySize && Object.keys(m.pointsBySize).length ? number(m.pointsBySize[v.quality]) : number(m.pointsPerRun)
  }
  const m = (await discoverAudio()).models.find(m => m.id === s.model && m.viaSource)
  return m?.billingType === 'fixed' ? number(m.fixedPoints) : null
}

export async function nextMediaModel(kind: Scene, spec: Spec, tried: ReadonlySet<string>, certified: boolean): Promise<Spec | null> {
  const eligible = (m: { id: string; viaSource?: boolean; certified?: boolean }) => m.viaSource && !tried.has(m.id)
    && m.id !== spec.model && !modelCooldown(kind, m.id) && (!m.certified || certified) && selectableMediaModel(m)
  if (kind === 'video') {
    const s = spec as VideoSpec
    if (s.sourceJobId || s.portraits && Object.keys(s.portraits).length || s.autoDuration) return null
    const d = await discover(), models = decorate('video', d.videoModels, { sorted: false })
    if (models.find(m => m.id === s.model)?.generationCapabilities?.variants.length) return null
    const excluded = models.filter(m => !eligible(m)).map(m => m.id)
    const result = recommendVideoModels(models, videoFallbackRequirements(s, excluded), { certified, cooldowns: automaticModelCooldowns('video', models) })
    // variant ID 绑定专属版本/采样；目前提交层无通用映射，不跨版本猜选。
    const next = result.candidates.find(c => !models.find(m => m.id === c.modelKey)?.generationCapabilities?.variants.length)
    return next ? { ...s, model: next.modelKey } : null
  }
  if (kind === 'image') {
    const s = spec as ImageSpec
    if (s.channel || s.mask || s.requestParams || s.editMaskComposite) return null
    const models = decorate('image', (await discover()).imageModels, { sorted: false })
    const original = models.find(m => m.id === s.model)
    if (!original) return null
    const { model: _id, ...before } = await imageParams(s.model, { aspectRatio: s.aspectRatio, quality: s.quality, editing: Boolean(s.refImages?.length), extra: s.extra })
    for (const m of models) {
      if (!eligible(m) || imageResultCount(m) !== imageResultCount(original)) continue
      const count = s.refImages?.length ?? 0
      if (count && (!m.attachmentKinds.includes('image') || m.maxAttachments == null || count > m.maxAttachments)) continue
      // 比较参数 schema，防止转换器对候选裁剪字段或隐式改清晰度。
      if (canonical(m.parameters) !== canonical(original.parameters)) continue
      try {
        const { model: _next, ...after } = await imageParams(m.id, { aspectRatio: s.aspectRatio, quality: s.quality, editing: Boolean(count), extra: s.extra })
        if (canonical(before) === canonical(after)) return { ...s, model: m.id }
      } catch { /* 仅参数校验，没有提交。 */ }
    }
    return null
  }
  const s = spec as AudioSpec, models = decorate('audio', (await discoverAudio()).models, { sorted: false })
  const original = models.find(m => m.id === s.model)
  // 源站对外隐藏供应商；不把音色、翻唱或缺失输入契约交给另一个模型猜。
  if (!original?.capabilities?.input || s.voiceId || s.mode === 'cover' || original.modes.includes('cover') || original.modes.includes('speech')) return null
  const equivalent = (m: AudioModel) => canonical(m.modes) === canonical(original.modes)
    && m.durationSeconds === original.durationSeconds && m.formatPolicy === original.formatPolicy
    && canonical(m.capabilities?.input) === canonical(original.capabilities?.input)
    && (m.maxPromptLength == null || s.prompt.length <= m.maxPromptLength)
  const next = models.find(m => eligible(m) && equivalent(m))
  return next ? { ...s, model: next.id, mode: s.mode || original.modes[0] } : null
}

const STOP_MESSAGES: Record<RetryStop, string> = {
  done: '生成已完成，自动换模结束', pending: '原任务仍在处理，只核对原任务，不再下单',
  unsafe: '原任务不满足安全换模条件，已停止自动下单，请保留原任务核对',
  exhausted: '已用完 10 次换模重试，已停止自动下单', 'no-candidate': '没有满足原参数且不在冷却中的替代模型，已停止自动下单',
  'catalog-unavailable': '模型目录暂不可读，已停止自动换模', confirmation: '切换模型需要新的支付确认，已停止自动下单',
  budget: '新模型缺少精确报价或余额/额度校验未通过，已停止自动下单', changed: '卡片、输入或源站连接发生变化，已停止自动换模',
  cancelled: '用户已停止，本轮不再提交新任务',
}
export const generationStopMessage = (stop: RetryStop) => STOP_MESSAGES[stop]

export async function withMediaModelFallback<S extends Spec>(kind: Scene, initial: S, opts: GenOptions, once: (s: S, o: GenOptions) => Promise<Artifact>): Promise<Artifact> {
  const policy = opts.modelFallback
  if (!policy || opts.dryRun || policy.kind !== kind || (initial.nodeId ?? opts.nodeId) !== policy.nodeId || !generationConnectionIdentity()) return once(initial, { ...opts, modelFallback: undefined })
  const connection = generationConnectionIdentity()!
  const operationId = randomUUID()
  const attempts: GenerationAttempt[] = []
  let frozen = structuredClone(initial), last: Artifact | null = null, catalogFailed = false
  if (kind === 'video' && !(frozen as VideoSpec).durationSeconds) {
    const m = (await discover()).videoModels.find(m => m.id === frozen.model)
    ;(frozen as VideoSpec).durationSeconds = m?.defaults.durationSeconds ?? 0
  }
  const run = await retryGeneration<S, Artifact>({
    initial: frozen, signal: opts.signal, respectInitialCooldown: policy.automatic,
    cooling: model => Boolean(modelCooldown(kind, model, Date.now(), connection)),
    cool: model => coolModel(kind, model, Date.now(), connection),
    authorize: async (s, retry) => {
      if (generationConnectionIdentity() !== connection) return 'changed'
      const switching = retry > 0 || s.model !== initial.model
      if (switching && last && !latestSafeModelFailure(last)) return 'unsafe'
      if (switching && !policy.automatic) return 'confirmation'
      const guard = policy.guard()
      if (guard !== 'ok') return guard
      if (!switching) return 'ok'
      const points = await sourceFallbackQuote(kind, s)
      if (points === null) return 'budget'
      const self = await sourceSelf()
      if (self.status !== 'active' || !self.scopes.includes('media:submit') || number(self.balance?.points) === null || self.balance.points < points) return 'budget'
      if (self.budget?.remainingPoints != null && (number(self.budget.remainingPoints) === null || self.budget.remainingPoints < points)) return 'budget'
      if (generationConnectionIdentity() !== connection) return 'changed'
      return policy.guard(points) // 报价/自检等待期间再次核对卡片与授权。
    },
    attempt: async s => {
      const previous = last
      const returned = await once(s, { ...opts, modelFallback: undefined, generationAttempt: { operationId, requestedModel: initial.model, retry: attempts.length, maxRetries: GENERATION_RETRY_MAX }, beforeSourceSubmit: () => {
        const stop = opts.signal?.aborted ? 'generation_cancelled' : generationConnectionIdentity() !== connection || policy.guard() !== 'ok' ? 'generation_context_changed' : null
        if (stop) throw new SourceError(stop, 409, stop === 'generation_cancelled' ? STOP_MESSAGES.cancelled : STOP_MESSAGES.changed, '', { submitted: false })
        if (previous && !latestSafeModelFailure(previous)) {
          throw new SourceError('generation_receipt_changed', 409, '原任务最新落库回执不再满足安全换模条件，本次未提交', '', { submitted: false })
        }
      } })
      last = artifacts.get(returned.id) ?? null
      if (!last) throw new Error('本次生成回执未落库，已停止自动换模，请保留原任务核对')
      if (serviceModelFailure(last)) coolModel(kind, s.model, Date.now(), connection)
      const p = last.params
      attempts.push({ artifactId: last.id, model: last.model, jobId: last.jobId, requestId: typeof p.sourceRequestId === 'string' ? p.sourceRequestId : null,
        createRequestId: safeSourceRequestId(p.sourceCreateRequestId), queryRequestId: safeSourceRequestId(p.sourceQueryRequestId),
        state: last.status, errorCode: typeof p.sourceErrorCode === 'string' ? p.sourceErrorCode : null,
        reservedPoints: number(p.sourceReservedPoints), chargedPoints: number(p.sourceChargedPoints), billingState: typeof p.sourceBillingState === 'string' ? p.sourceBillingState : null })
      return last
    },
    state: a => a.status === 'completed' ? 'done' : a.status === 'failed' ? 'failed' : 'pending',
    safe: a => safeModelFailure(a) && preservedSourceRequest(kind, { ...frozen, model: a.model }, a),
    next: async (_s, _r, tried) => {
      try { return await nextMediaModel(kind, frozen, tried, policy.certified) as S | null }
      catch { catalogFailed = true; return null }
    },
    switched: (from, to, retry) => opts.onEvent?.({ type: 'model-fallback', from, to, retry, maxRetries: GENERATION_RETRY_MAX }),
  }).catch(error => {
    if (!(error instanceof GenerationRetryStopped) || !last) throw error
    return { result: last as Artifact, receipt: error.receipt }
  })
  if (catalogFailed && run.receipt.stop === 'no-candidate') run.receipt.stop = 'catalog-unavailable'
  if (run.result?.params.sourceErrorCode === 'generation_context_changed') run.receipt.stop = 'changed'
  if (run.result?.params.sourceErrorCode === 'generation_cancelled') run.receipt.stop = 'cancelled'
  run.receipt.attempts = attempts
  opts.onEvent?.({ type: 'model-fallback-stop', stop: run.receipt.stop, retries: run.receipt.retries, maxRetries: GENERATION_RETRY_MAX })
  if (!run.result) throw new GenerationRetryStopped(STOP_MESSAGES[run.receipt.stop] + '；本次未提交生成', run.receipt)
  artifacts.mergeParams(run.result.id, { generationRetry: run.receipt })
  return artifacts.get(run.result.id)!
}
