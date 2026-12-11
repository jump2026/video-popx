import { parseVideoCapabilities, parseSourceVideoLimits } from './video-capabilities.ts'
/** 源站媒体适配：任务、S7 空间素材引用和源站 JSON 增强/翻唱前置均走 source client，不走直连回退。 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { sourceAudioCapabilities, sourceAudioVoices, sourceImageOperations, sourceModels, sourceJobOutput } from './client.ts'
import { assertKnownJob, refreshJob, submitMediaJob } from './jobs.ts'
import { SourceError, sourceErrorOf, redactSourceText, safeSourceMediaMessage, safeSourceRequestId } from './errors.ts'
import { JOB_ID, OBJECT_ID, paths } from './routes.ts'
import { SOURCE_RETRY_ACTIONS, type MediaKind, type SourceJob } from './types.ts'
import type { AudioModel, ImageModel, Job, VideoModel } from '../gateway/types.ts'
import { sourceModelConfirmed, sourceModelSelectable } from '../gateway/availability.ts'
import { sourceReference } from './storage.ts'
import { invalidateSourceAvailability, sourceSnapshotStatus, type Section } from './snapshot.ts'

export const SOURCE_UNSUPPORTED = '源站暂不支持'
export const MEDIA_UNAVAILABLE = {
  references: '源站暂不支持此参考方式：当前模型目录未声明所需素材能力',
  imageOperations: '源站暂不支持此编辑调用方式：当前模型未声明可用的 S7 图片操作',
  videoEnhance: '源站暂不支持此增强调用方式：源站能力清单未开放视频增强',
  coverPreprocess: '源站暂不支持此翻唱调用方式：源站能力清单未开放翻唱预处理',
  voices: '源站暂不支持此音色调用方式：源站没有返回可用音色目录',
  audioConfig: '源站暂不支持此高级音频调用方式：源站没有返回该模型的音频能力',
  cancel: '源站暂不支持取消任务，关闭等待不会取消源站任务',
  upload: '源站上传失败，参考素材未提交生成',
} as const

const context = new AsyncLocalStorage<{ ownerSub: string; localRef: string; beforeSubmit?: () => void }>()
export const withSourceMediaContext = <T>(ownerSub: string, localRef: string, fn: () => T, beforeSubmit?: () => void): T => context.run({ ownerSub, localRef, beforeSubmit }, fn)
const allowed: Record<MediaKind, ReadonlySet<string>> = {
  images: new Set(['model', 'prompt', 'size', 'aspectRatio', 'imageSize', 'quality', 'outputFormat', 'seed', 'background', 'outputCompression', 'inputFidelity', 'speedMode', 'hd', 'stylize', 'chaos', 'style', 'draft', 'referenceMode', 'sequentialImageGeneration', 'maxImages', 'watermark', 'webSearch', 'operation', 'operationParameters', 'requestParams', 'attachments', 'referenceImages', 'mask', 'sourceJobId', 'parentJobId']),
  videos: new Set(['model', 'prompt', 'durationSeconds', 'aspectRatio', 'resolution', 'negativePrompt', 'seed', 'mode', 'generateAudio', 'numInferenceSteps', 'loraVariant', 'watermark', 'webSearch', 'firstFrame', 'lastFrame', 'referenceImages', 'referenceVideos', 'referenceAudios', 'sourceJobId']),
  audio: new Set(['model', 'text', 'voiceId', 'speed', 'vol', 'pitch', 'emotion', 'prompt', 'mode', 'lyrics', 'references', 'audio_config', 'coverPreprocessId']),
}
const populated = (v: unknown): boolean => v !== undefined && v !== null && v !== '' && (!Array.isArray(v) || v.length > 0) && (typeof v !== 'object' || v === null || Object.keys(v).length > 0)

/** clientToken 只用于本地台账；视频 text / 图片 diffusion 是本地语义，不发源站。 */
export function sourceMediaBody(kind: MediaKind, input: object): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!populated(value) || key === 'clientToken') continue
    if (kind === 'videos' && key === 'mode' && value === 'text') continue
    if (kind === 'images' && key === 'operation' && value === 'diffusion') continue
    if (kind === 'images' && key === 'imageCount' && Number(value) === 1) continue // 本地“单张”控件，不是源站多图参数
    if (!allowed[kind].has(key)) throw new SourceError('source_unsupported', 400, SOURCE_UNSUPPORTED + '参数或能力：' + key)
    body[key] = value
  }
  if (typeof body.model !== 'string' || !body.model.trim()) throw sourceErrorOf('invalid_request', 400)
  if (kind === 'videos' && !(typeof body.durationSeconds === 'number' && Number.isFinite(body.durationSeconds) && body.durationSeconds > 0)) {
    throw new SourceError('invalid_request', 400, '源站文生视频需要明确填写 durationSeconds，源站尚未提供可选时长目录')
  }
  return body
}

/** 不信任 outputs.path：固定从 pj_ + index 重建本地产物地址。 */
export function sourceOutputPath(id: string, index: number): string {
  paths.jobOutput(id, index)
  return '/api/source-media/jobs/' + id + '/outputs/' + index
}

/** 只使用平台任务错误的 code/message；供应商详情、地址及其他附加字段不透传。 */
function sourceJobError(job: SourceJob): Job['error'] {
  if (!job.error && job.state !== 'failed' && job.state !== 'rejected') return undefined
  const raw = job.error && typeof job.error === 'object' ? job.error : null
  const code = raw && typeof raw.code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(raw.code) && !raw.code.startsWith('skey_')
    ? raw.code : job.state === 'rejected' ? 'provider_rejected' : 'generation_failed'
  if (code === 'channel_unavailable' && ['failed', 'rejected'].includes(job.state)) invalidateSourceAvailability(job.kind as MediaKind, job.id)
  const text = typeof job.error === 'string' ? job.error : typeof raw?.message === 'string' ? raw.message : ''
  const detail = safeSourceMediaMessage(text)
  const money = job.billingState === 'refunded' && job.chargedPoints === 0
    ? '源站预留已退回，实收 0 点。'
    : typeof job.chargedPoints === 'number' && Number.isFinite(job.chargedPoints) && job.chargedPoints >= 0
      ? '源站回执实收 ' + job.chargedPoints + ' 点。' : '源站实际扣费尚待核对。'
  const requestId = safeSourceRequestId(raw?.requestId)
  const retryAction = typeof raw?.retryAction === 'string' && (SOURCE_RETRY_ACTIONS as readonly string[]).includes(raw.retryAction) ? raw.retryAction : undefined
  const errorJobId = typeof raw?.jobId === 'string' && JOB_ID.test(raw.jobId) ? raw.jobId : undefined
  const providerCode = typeof raw?.providerCode === 'string' && /^[A-Z][A-Z0-9_]{0,127}$/.test(raw.providerCode) ? raw.providerCode : undefined
  const next = code === 'content_rejected'
    ? '请调整提示词或参考素材后由用户手动重试；不要由 Agent 自动重试或换模型重新下单。'
    : code === 'parameter_unsupported'
      ? '请调整卡片参数后由用户手动重试；不要由 Agent 自动删字段、换模型或重新下单。'
    : code === 'upstream_task_failed'
      ? '是否继续换模由后端核对终态、账务、源站动作和用户授权后决定；请查看本轮最终回执，不要自行开启新一轮。'
      : '请保留原任务，联系源站核对；不要自动重试或换模型重新下单。'
  return { code, providerCode, jobId: code === 'upstream_task_failed' ? errorJobId : job.id, requestId,
    retryable: typeof raw?.retryable === 'boolean' ? raw.retryable : undefined, retryAction,
    message: (job.state === 'submission_unknown' ? '源站任务待核对（' : '源站任务失败（') + code + '；任务号：' + job.id + (requestId ? '；请求编号：' + requestId : '') + '）：'
    + (detail || '源站未提供具体原因') + '。' + money
    + next }
}

function safeArchive(r: import('./types.ts').SourceArchive) {
  return { objectId: typeof r.objectId === 'string' && OBJECT_ID.test(r.objectId) ? r.objectId : null,
    state: ['pending','uploading','ready','failed','disabled','deleting','deleted'].includes(r.state) ? r.state : 'pending',
    error: typeof r.error === 'string' && /^[A-Z][A-Z0-9_]{0,127}$/.test(r.error) ? r.error : null,
    ...(typeof r.size === 'number' && Number.isSafeInteger(r.size) && r.size>=0 ? {size:r.size} : {}) }
}

export function sourceJobAsGateway(job: SourceJob): Job {
  if (!JOB_ID.test(job.id) || !['images', 'videos', 'audio'].includes(job.kind) || !['submitting', 'running', 'succeeded', 'failed', 'rejected', 'submission_unknown'].includes(job.state)) {
    throw new SourceError('provider_unavailable', 502, '源站返回了不符合契约的任务，请管理员按原请求核对')
  }
  const outputs = (job.outputs ?? []).filter(o => Number.isSafeInteger(o.index) && o.index >= 0)
  const first = outputs[0]
  const status = job.state === 'succeeded' ? 'completed' : ['failed', 'rejected'].includes(job.state) ? 'failed' : 'running'
  return {
    id: job.id, model: job.model, status, error: sourceJobError(job),
    billing: { reservedPoints: job.reservedPoints, ...(job.chargedPoints !== null ? { chargedPoints: job.chargedPoints } : {}) },
    ...(first ? { media: { url: sourceOutputPath(job.id, first.index), mimeType: first.mimeType } } : {}),
    stage: job.state,
    ...(job.state === 'submission_unknown' ? { message: '源站正在人工核对是否接单，已保留原任务和幂等键，请勿重新生成' } : {}),
    ...(job.kind === 'images' && outputs.length > 1 ? { results: outputs.map(o => ({ index: o.index, imageUrl: sourceOutputPath(job.id, o.index), mimeType: o.mimeType, width: 0, height: 0, size: '', availableActions: [], actionable: false, storageState: 'remote' as const })), resultCount: outputs.length } : {}),
    // 原始 path / error 的附加字段不进前端；code/message 经上面的白名单与脱敏。
    raw: { id: job.id, state: job.state, viaSource: true, responseRequestId: safeSourceRequestId(job.responseRequestId), outputCount: Array.isArray(job.outputs) ? job.outputs.length : null, outputs: outputs.map(o=>({index:o.index,...(o.archive ? {archive:safeArchive(o.archive)} : {})})), reservedPoints: job.reservedPoints, chargedPoints: job.chargedPoints, billingState: job.billingState },
  }
}

async function sourceBody(kind: MediaKind, input: object): Promise<Record<string, unknown>> {
  const raw = input as Record<string, unknown>
  const body: Record<string, unknown> = { ...raw }
  const one = async (key: string) => {
    if (key === 'sourceJobId' && typeof body[key] === 'string' && /^pj_[A-Za-z0-9_-]{1,80}$/.test(body[key] as string)) return
    const value = await sourceReference(body[key]); if (value) body[key] = value; else delete body[key]
  }
  const many = async (key: string) => { if (Array.isArray(body[key])) body[key] = (await Promise.all(body[key].map(sourceReference))).filter(Boolean) }
  if (kind === 'images') {
    await Promise.all(['mask', 'sourceJobId', 'parentJobId'].map(one))
    await Promise.all(['attachments', 'referenceImages'].map(many))
  } else if (kind === 'videos') {
    await Promise.all(['firstFrame', 'lastFrame', 'sourceJobId'].map(one))
    await Promise.all(['referenceImages', 'referenceVideos', 'referenceAudios'].map(many))
  } else if (Array.isArray(body.references)) {
    body.references = await Promise.all(body.references.map(async ref => {
      if (!ref || typeof ref !== 'object') return ref
      const r = { ...(ref as Record<string, unknown>) }
      if (r.referenceId) r.referenceId = await sourceReference(r.referenceId)
      return r
    }))
  }
  if (body.audio_config && typeof body.audio_config === 'object') {
    body.audio_config = Object.fromEntries(Object.entries(body.audio_config as Record<string, unknown>).filter(([, value]) => value !== undefined && value !== null && value !== ''))
    if (!Object.keys(body.audio_config as object).length) delete body.audio_config
  }
  return sourceMediaBody(kind, body)
}

export async function createSourceMedia(kind: MediaKind, input: object): Promise<Job> {
  const body = await sourceBody(kind, input)
  const owner = context.getStore()
  if (!owner?.ownerSub || !owner.localRef) throw new SourceError('invalid_request', 400, '源站生成缺少本地用户和请求归属，未提交任务')
  try {
    owner.beforeSubmit?.()
    return sourceJobAsGateway(await submitMediaJob({ kind, body, ownerSub: owner.ownerSub, localRef: owner.localRef }))
  } catch (e) {
    if (e instanceof SourceError && e.code === 'model_temporarily_unavailable' && e.extra.submitted === false && !e.extra.jobId) {
      invalidateSourceAvailability(kind, String(body.model) + ':' + String(e.extra.retryAt ?? 'cooldown'))
    }
    if (e instanceof SourceError && e.code === 'submission_unknown' && typeof e.extra.jobId === 'string' && JOB_ID.test(e.extra.jobId)) {
      // 已有任务号就只查该任务；不把未知预留伪造成 0，不再提交创建。
      try { return sourceJobAsGateway(await refreshJob(e.extra.jobId)) } catch { throw e }
    }
    throw e
  }
}

export const getSourceMedia = async (id: string): Promise<Job> => sourceJobAsGateway(await refreshJob(id))

/** 后台收件路径也是白名单，不能把源站输出适配成任意 URL 代理。 */
export async function readSourceOutput(path: string, signal?: AbortSignal): Promise<Response> {
  const m = /^\/api\/source-media\/jobs\/(pj_[A-Za-z0-9_-]{1,80})\/outputs\/(\d+)$/.exec(path)
  if (!m) throw sourceErrorOf('resource_forbidden', 403)
  assertKnownJob(m[1]!)
  return sourceJobOutput(m[1]!, Number(m[2]), signal)
}

type Catalog = { default?: string; items: Record<string, unknown>[] }
async function catalog(kind: MediaKind, force = false): Promise<Catalog> {
  const raw = await sourceModels(kind, force) as { default?: unknown; models?: unknown; items?: unknown }
  // 源站媒体目录使用 models；items 仅保留给旧版本地 mock/网关兼容。
  const values = Array.isArray(raw?.models) ? raw.models : raw?.items
  if (!Array.isArray(values) || values.some(m => !m || typeof m !== 'object' || Array.isArray(m))) {
    throw new SourceError('provider_unavailable', 502, '源站媒体模型目录格式不符合契约')
  }
  return {
    ...(typeof raw.default === 'string' ? { default: raw.default } : {}),
    items: (values as Record<string, unknown>[]).map(m => sourceSnapshotStatus().sections[kind]?.stale
      ? { ...m, selectable: false, ...(m.available === true ? { available: null, availability: { ...record(m.availability), status: 'unknown', verifiedAt: null, validUntil: null } } : {}) } : m),
  }
}
const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
const numbers = (v: unknown) => Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)) : []
const record = (v: unknown): Record<string, unknown> | undefined => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined
const nonnegative = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined
/** 只接收源站公开的短显示名；不猜渠道、不接收地址或凭据。 */
function publicChannelLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const label = value.trim()
  return label.length <= 32 && /^[\p{L}\p{N} .·_()+&（）-]+$/u.test(label)
    && !/\b(?:authorization|bearer)\b|skey[_-]/i.test(label) && redactSourceText(label) === label
    ? label : undefined
}
function priceTable(v: unknown): Record<string, number> | undefined {
  const r = record(v)
  return r ? Object.fromEntries(Object.entries(r).filter((row): row is [string, number] => nonnegative(row[1]) !== undefined)) : undefined
}
function priceTiers(v: unknown): VideoModel['pointRates'] {
  const r = record(v)
  return r ? { withVideoInput:priceTable(r.withVideoInput),withoutVideoInput:priceTable(r.withoutVideoInput) } : undefined
}
/** 只保留源站逐档总价，不透传任何渠道私有字段。 */
function sourceVideoPrices(value: unknown): VideoModel['sourcePrices'] {
  const raw = record(value)
  if (!raw || !Array.isArray(raw.durations)) return undefined
  return { billingType: ['fixed', 'per_second'].includes(String(raw.billingType)) ? String(raw.billingType) : null,
    durations: raw.durations.flatMap(value => {
      const row = record(value), durationSeconds = nonnegative(row?.durationSeconds), resolutions = record(row?.resolutions)
      if (!durationSeconds || !resolutions) return []
      return [{ durationSeconds, resolutions: Object.fromEntries(Object.entries(resolutions)
        .filter(([key]) => /^[A-Za-z0-9_-]{1,32}$/.test(key)).map(([key, price]) => [key, nonnegative(price) ?? null])) }]
    }) }
}
function videoCatalogModel(m: Record<string, unknown>): VideoModel {
  const generationCapabilities = parseVideoCapabilities(m.generationCapabilities)
  const refs = strings(m.modes).includes('references')
  const seedRange = record(m.seedRange)
  // Only public model fields, including a display-only channel label. Route/channel IDs, credentials and costs stay at the source.
  return {
    id:String(m.id),label:String(m.label ?? m.id),provider:'PopxTV',viaSource:true,...availability(m),
    sourcePrices:sourceVideoPrices(m.prices),
    generationCapabilities,generationCapabilitiesStatus:generationCapabilities?'valid':m.generationCapabilities==null?'missing':'invalid',
    channelLabel:publicChannelLabel(m.channelLabel),
    sourcePriceLabel:typeof m.priceLabel === 'string' ? redactSourceText(m.priceLabel) : undefined,
    billingType:m.billingType === 'fixed' || m.billingType === 'per_second' ? m.billingType : undefined,
    pointRate:nonnegative(m.pointRate) ?? null,fixedPoints:nonnegative(m.fixedPoints) ?? null,
    pointsFor5s:nonnegative(m.pointsFor5s) ?? null,pointRates:priceTiers(m.pointRates),fixedPointRates:priceTiers(m.fixedPointRates),
    parameters:record(m.parameters),limits:parseSourceVideoLimits(m.limits),
    modes:strings(m.modes) as VideoModel['modes'],durations:numbers(m.durations),aspectRatios:strings(m.aspectRatios),resolutions:strings(m.resolutions),
    maxReferenceImages:nonnegative(m.maxReferenceImages) ?? null,maxReferenceVideos:nonnegative(m.maxReferenceVideos) ?? null,maxReferenceAudios:nonnegative(m.maxReferenceAudios) ?? null,
    minPromptLength:nonnegative(m.minPromptLength),maxPromptLength:nonnegative(m.maxPromptLength),
    inferenceSteps:Array.isArray(m.inferenceSteps) ? numbers(m.inferenceSteps) : undefined,
    loraVariants:Array.isArray(m.loraVariants) ? m.loraVariants.flatMap(raw=>{
      const v=record(raw)
      return v && typeof v.id==='string' && typeof v.resolution==='string' ? [{id:v.id,label:typeof v.label==='string' ? v.label : v.id,resolution:v.resolution,resolutions:strings(v.resolutions),denoiseSteps:nonnegative(v.denoiseSteps)}] : []
    }) : undefined,
    seedRange:seedRange && typeof seedRange.min==='number' && Number.isFinite(seedRange.min) && typeof seedRange.max==='number' && Number.isFinite(seedRange.max) && seedRange.min<=seedRange.max ? {min:seedRange.min,max:seedRange.max} : undefined,
    defaults:(record(m.defaults) ?? {}) as VideoModel['defaults'],capabilities:(record(m.capabilities) ?? {}) as VideoModel['capabilities'],
    sourceUnavailable:unavailable(refs || strings(m.modes).some(mode => mode === 'first_frame' || mode === 'first_last_frame') ? {references:''} : {}),
  } as VideoModel
}
const unavailable = (overrides: Record<string, string>): Record<string, string> => ({ ...MEDIA_UNAVAILABLE, ...overrides })
function availability(m: Record<string, unknown>): import('../gateway/types.ts').SourceAvailability {
  const raw = m.availability && typeof m.availability === 'object' ? m.availability as Record<string, unknown> : {}
  const cooling = raw.status === 'temporarily_unavailable'
  const declaredAvailable = m.declaredAvailable !== false
  const confirmed = sourceModelConfirmed({ available: m.available === true, declaredAvailable,
    availability: { status: raw.status === 'available' ? 'available' : 'unknown', reason: null, retryAt: null,
      verifiedAt: typeof raw.verifiedAt === 'number' ? raw.verifiedAt : null,
      validUntil: typeof raw.validUntil === 'number' ? raw.validUntil : null } })
  const available = cooling || !declaredAvailable || m.available === false ? false : confirmed ? true : null
  return { ...(typeof m.selectable === 'boolean' ? { selectable: m.selectable } : {}), available, declaredAvailable,
    availability: { status: cooling ? 'temporarily_unavailable' : available === true ? 'available' : 'unknown', reason: cooling ? 'channel_unavailable' : null,
      verifiedAt: available === true ? raw.verifiedAt as number : null,
      validUntil: available === true ? raw.validUntil as number : null,
      observedAt: typeof raw.observedAt === 'number' && Number.isFinite(raw.observedAt) ? raw.observedAt : null,
      retryAt: typeof raw.retryAt === 'number' && Number.isFinite(raw.retryAt) ? raw.retryAt : null } }
}
async function availableSection<T>(section: Section, load: () => Promise<T>, empty: T): Promise<T> {
  try { return await load() } catch (e) {
    // partial 且没有旧快照时只禁用失败分区，不能拖空其它成功目录；过期原因仍随状态下发。
    if (e instanceof SourceError && e.code === 'catalog_sync_failed' && sourceSnapshotStatus().refresh?.unavailable.includes(section)) return empty
    throw e
  }
}

/** 缺失的参数目录留空；不能套用直连供应商的规格或伪造可选档位。 */
export async function discoverSourceMedia(force = false) {
  const [images, videos, operations] = await Promise.all([
    availableSection('images', () => catalog('images', force), { items: [] }),
    availableSection('videos', () => catalog('videos', force), { items: [] }),
    availableSection('imageOperations', () => sourceImageOperations(force), { items: [] }),
  ])
  return {
    imageModels: images.items!.map(m => {
      const attachments = strings(m.attachmentKinds)
      return { id:String(m.id),label:String(m.label ?? m.id),provider:'PopxTV',viaSource:true,...availability(m),
        channelLabel:publicChannelLabel(m.channelLabel),
        sourcePriceLabel:typeof m.priceLabel === 'string' ? redactSourceText(m.priceLabel) : undefined,
        attachmentKinds:attachments,maxAttachments:nonnegative(m.maxAttachments) ?? 0,
        limits:record(m.limits) as ImageModel['limits'],parameters:(record(m.parameters) ?? {}) as ImageModel['parameters'],
        minPromptLength:nonnegative(m.minPromptLength),maxPromptLength:nonnegative(m.maxPromptLength),
        pointsPerRun:nonnegative(m.pointsPerRun),pointsBySize:priceTable(m.pointsBySize),
        resultCount:nonnegative(m.resultCount),outputCount:nonnegative(m.outputCount),imagesPerTask:nonnegative(m.imagesPerTask),
        sourceUnavailable:unavailable(attachments.length ? {references:''} : {}),
      }
    }) as ImageModel[],
    imageModelDefault: images.items.some(m => m.id === images.default && sourceModelSelectable(availability(m))) ? images.default : undefined,
    videoModels: videos.items!.map(videoCatalogModel),
    channels: [], imageOperations: operations.items ?? [], fetchedAt: Date.now(), seedanceFixes: [],
  }
}

export async function discoverSourceAudio(force = false) {
  const [raw, voices, capabilities] = await Promise.all([
    availableSection('audio', () => catalog('audio', force), { items: [] }),
    availableSection('audioVoices', () => sourceAudioVoices(force), { items: [] }),
    availableSection('audioCapabilities', () => sourceAudioCapabilities(force), { items: [] }),
  ])
  return {
    models: raw.items.map(m => { const cap = capabilities.items.find(x => x.id === m.id); return { id:String(m.id),label:String(m.label ?? m.id),provider:'PopxTV',viaSource:true,...availability(m),
      channelLabel:publicChannelLabel(m.channelLabel),
      sourcePriceLabel:typeof m.priceLabel === 'string' ? redactSourceText(m.priceLabel) : undefined,
      billingType:['fixed','per_character','per_duration'].includes(String(m.billingType)) ? m.billingType as AudioModel['billingType'] : undefined,
      pointRate:nonnegative(m.pointRate) ?? null,fixedPoints:nonnegative(m.fixedPoints) ?? null,minPoints:nonnegative(m.minPoints) ?? null,
      pointsPerMinute:nonnegative(m.pointsPerMinute) ?? null,durationSeconds:nonnegative(m.durationSeconds) ?? null,maxPromptLength:nonnegative(m.maxPromptLength) ?? null,
      parameters:record(m.parameters),modes:strings(m.modes),capabilities:cap as AudioModel['capabilities'],
      sourceUnavailable:unavailable({ references: strings(m.modes).includes('references') ? '' : MEDIA_UNAVAILABLE.references, voices: voices.items?.length ? '' : MEDIA_UNAVAILABLE.voices, audioConfig: cap ? '' : MEDIA_UNAVAILABLE.audioConfig })
    } }) as AudioModel[],
    modelDefault: raw.items.some(m => m.id === raw.default && sourceModelSelectable(availability(m))) ? raw.default : undefined, voices: voices.items ?? [], fetchedAt: Date.now(),
  }
}
