/** 全部为 127.0.0.1 mock；不加载 server.ts，不读取 .env，不接触 ./data。 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-source-media-'))
for (const name of Object.keys(process.env)) if (/^(LLM_|POPX_SOURCE_|OIDC_|QWEN_|OPENGW_|BYTEPLUS_|POPX_PROVIDERS)/.test(name)) delete process.env[name]
Object.assign(process.env, { DATA_DIR: dir, POPX_LLM_CHANNEL: 'popxtv', POPX_MEDIA_CHANNEL: 'popxtv', POPX_GENERATION_API_KEY: 'mock-custom-unused', POPX_API_BASE: 'http://127.0.0.1:1', POPX_SOURCE_ALLOW_INSECURE: '1', QWEN_IMAGE_BASE: 'http://127.0.0.1:1', QWEN_IMAGE_API_KEY: 'mock-qwen-unused' })
const skey = 'skey_live_' + randomBytes(8).toString('hex') + '_' + randomBytes(32).toString('base64url')
process.env.POPX_SOURCE_SKEY = skey
const hits: { path: string; key: string; at: number }[] = []
const logs: string[] = []
const original = { log: console.log, warn: console.warn, error: console.error }
for (const level of ['log', 'warn', 'error'] as const) console[level] = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=', 'base64')
writeFileSync(join(dir, 'reference.png'), png)
const largeFile = join(dir, 'large-reference.bin')
writeFileSync(largeFile, Buffer.alloc(16 * 1024 * 1024 + 5, 7))
const videoFile = join(dir, 'fixture.mp4'), audioFile = join(dir, 'fixture.wav')
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=32x32:r=10:d=0.2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', videoFile])
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.1', '-y', audioFile])
type StoredJob = import('../src/source/types.ts').SourceJob
const jobs = new Map<string, StoredJob>()
const keys = new Map<string, StoredJob>()
const assets = new Map<string, Buffer>()
const uploadParts = new Map<string, Map<number, Buffer>>()
let assetSeq = 0
let scenario = 'normal'
let catalogShape: 'models' | 'items' | 'both' | 'malformed' | 'invalidEntry' | 'empty' | 'default' = 'models'
let catalogDetails: Record<string, Record<string, unknown>> = {}
let imageOperations: Record<string, unknown>[] = []
let videoAudioCapabilities: { generateAudio?: boolean; nativeAudio?: boolean } = {}
let audioCapabilityInput: Record<string, unknown> = {
  prompt: { minLength: 1, maxLength: 3000 },
  modes: { lyrics: { prompt: { minLength: 0, maxLength: 2000 }, lyrics: { minLength: 1, maxLength: 3500 } } },
  references: { maxItems: 3 },
}
let data: typeof import('../src/db/index.ts') | undefined
let handler: typeof import('../src/api/source-media.ts').sourceMediaRoute | undefined
const server = createServer(async (req, res) => {
  const path = req.url ?? ''
  if (path.startsWith('/api/')) {
    assert(handler)
    await handler({ req, res, path, method: req.method ?? 'GET', me: typeof req.headers['x-mock-user'] === 'string' ? { sub: req.headers['x-mock-user'] } : null, json: (response, body, status = 200) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)) } })
    return
  }
  assert.equal(req.headers.authorization, 'Bearer ' + skey)
  const key = String(req.headers['idempotency-key'] ?? '')
  hits.push({ path, key, at: Date.now() })
  res.setHeader('x-request-id', 'req_mock_media')
  res.setHeader('content-type', 'application/json')
  const catalog = /^\/v1\/(images|videos|audio)\/models$/.exec(path)
  if (catalog) {
    const kind = catalog[1]!
    const model = { id: 'mock-' + kind, label: 'Mock ' + kind, available: true, declaredAvailable: true,
      availability: { status: 'available', reason: null, retryAt: null, verifiedAt: Date.now() - 1000, validUntil: Date.now() + 300_000 },
      priceLabel: 'mock 源站报价', pointsPerRun: 3, pointsFor5s: 5,
      modes: kind === 'audio' ? ['text', 'lyrics', 'references']
        : kind === 'videos' ? ['text', 'first_frame', 'first_last_frame', 'references'] : undefined,
      ...(kind === 'videos' ? { maxReferenceImages: 4, maxReferenceVideos: 2, maxReferenceAudios: 2, capabilities: videoAudioCapabilities } : {}),
      ...catalogDetails[kind] }
    if (catalogShape === 'malformed') return res.end(JSON.stringify({ models: {} }))
    if (catalogShape === 'invalidEntry') return res.end(JSON.stringify({ models: [null] }))
    if (catalogShape === 'empty') return res.end(JSON.stringify({ models: [], items: [model] }))
    if (catalogShape === 'items') return res.end(JSON.stringify({ default: model.id, items: [model] }))
    if (catalogShape === 'both') return res.end(JSON.stringify({ models: [model], items: [{ ...model, id: 'must-ignore-legacy' }] }))
    if (catalogShape === 'default') return res.end(JSON.stringify({ default: model.id + '-preferred', models: [model, { ...model, id: model.id + '-preferred' }] }))
    return res.end(JSON.stringify({ default: model.id, models: [model] }))
  }
  if (path === '/v1/images/operations' || path === '/v1/audio/voices' || path === '/v1/audio/capabilities') {
    return res.end(JSON.stringify(path === '/v1/images/operations' ? { items: imageOperations }
      : path.includes('capabilities') ? { version: 'mock', items: [{ id: 'mock-audio', acceptsNewJobs: true, input: audioCapabilityInput }] } : { items: [] }))
  }
  if (path === '/v1/videos/enhance/config') return res.end(JSON.stringify({ enabled: false }))
  if (path === '/v1/storage/uploads' && req.method === 'POST') {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array))
    const bytes = Buffer.concat(chunks)
    const id = 'as_' + (++assetSeq).toString(16).padStart(32, '0')
    assets.set(id, bytes); res.writeHead(201); return res.end(JSON.stringify({ id, state: 'ready' }))
  }
  if (path === '/v1/storage/uploads/init' && req.method === 'POST') {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array))
    const id = 'as_' + (++assetSeq).toString(16).padStart(32, '0')
    uploadParts.set(id, new Map()); res.writeHead(201); return res.end(JSON.stringify({ id, state: 'uploading', partSize: 16 * 1024 * 1024, partCount: 2 }))
  }
  const part = /^\/v1\/storage\/uploads\/(as_[a-f0-9]{32})\/parts\/(\d+)$/.exec(path)
  if (part && req.method === 'PUT') {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array))
    uploadParts.get(part[1]!)?.set(Number(part[2]), Buffer.concat(chunks)); return res.end(JSON.stringify({ receivedParts: [...(uploadParts.get(part[1]!)?.keys() ?? [])].length }))
  }
  const complete = /^\/v1\/storage\/uploads\/(as_[a-f0-9]{32})\/complete$/.exec(path)
  if (complete && req.method === 'POST') {
    const parts = uploadParts.get(complete[1]!); const bytes = Buffer.concat([...parts!.entries()].sort((a, b) => a[0] - b[0]).map(([, bytes]) => bytes)); assets.set(complete[1]!, bytes); return res.end(JSON.stringify({ id: complete[1], state: 'ready' }))
  }
  const assetContent = /^\/v1\/storage\/assets\/(as_[a-f0-9]{32})\/content$/.exec(path)
  if (assetContent && req.method === 'GET') { const bytes = assets.get(assetContent[1]!); if (!bytes) { res.writeHead(404); return res.end('{}') }; res.setHeader('content-type', 'application/octet-stream'); return res.end(bytes) }
  const submit = /^\/v1\/(images|videos|audio)\/jobs$/.exec(path)
  if (submit && req.method === 'POST') {
    assert.equal(req.headers['content-type'], 'application/json')
    let raw = ''; for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    const row = data!.db.prepare('SELECT * FROM source_jobs WHERE idempotencyKey=?').get(key)
    assert(row && JSON.parse(String(row.requestBody)).model === body.model, '先持久台账再发请求')
    assert(!('clientToken' in body))
    const fail = (status: number, code: string, jobId?: string) => { res.writeHead(status); res.end(JSON.stringify({ error: { code, message: 'mock', requestId: 'req_mock_media', ...(jobId ? { jobId } : {}) } })) }
    if (scenario === 'balance') return fail(402, 'insufficient_balance')
    if (scenario === 'invalid-field') {
      res.writeHead(400)
      return res.end(JSON.stringify({ error: { code: 'invalid_request', field: 'imageSize', message: 'unsafe ' + skey, requestId: 'req_invalid_field' } }))
    }
    if (scenario === 'network') return req.socket.destroy()
    if (scenario === 'draining' && hits.filter(h => h.key === key).length === 1) { res.setHeader('retry-after', '1'); return fail(503, 'release_draining') }
    let job = keys.get(key)
    if (!job) {
      job = { id: 'pj_mock_' + jobs.size, kind: submit[1]!, model: body.model, state: 'running', reservedPoints: 10, chargedPoints: null, billingState: 'reserved', outputs: [], error: null }
      jobs.set(job.id, job); keys.set(key, job)
    }
    if (scenario === 'unknown') return fail(503, 'submission_unknown', job.id)
    res.writeHead(202); return res.end(JSON.stringify(job))
  }
  const output = /^\/v1\/jobs\/(pj_[A-Za-z0-9_-]+)(?:\/outputs\/(\d+))?$/.exec(path)
  if (output) {
    const job = jobs.get(output[1]!)
    if (!job) { res.writeHead(403); return res.end('{}') }
    const mimeType = job.kind === 'images' ? 'image/png' : job.kind === 'videos' ? 'video/mp4' : 'audio/wav'
    if (output[2] !== undefined) {
      if (output[2] !== '0') { res.writeHead(404); return res.end('{}') }
      res.setHeader('content-type', mimeType)
      return res.end(job.kind === 'images' ? png : readFileSync(job.kind === 'videos' ? videoFile : audioFile))
    }
    if (scenario === 'unknown') {
      job.state = 'submission_unknown'
      job.error = { code: 'submission_unknown', message: 'mock 待人工核对', jobId: job.id, requestId: 'req_mock_query', retryable: false, retryAction: 'query_job' }
      return res.end(JSON.stringify(job))
    }
    if (scenario === 'generation-failed') {
      job.state = 'failed'; job.chargedPoints = 0; job.billingState = 'refunded'
      job.error = { code: 'generation_failed', message: '状态查询持续异常，上游结果未确认' }
      return res.end(JSON.stringify(job))
    }
    job.state = 'succeeded'; job.chargedPoints = 3; job.billingState = 'settled'
    // 外部 URL 作为恶意夹带数据：适配器必须忽略它，按任务号和序号重建本地路径。
    job.outputs = [{ index: 0, mimeType, path: 'https://example.invalid/private-signed-output' }]
    return res.end(JSON.stringify(job))
  }
  res.writeHead(404); res.end('{}')
})
const originalFetch = globalThis.fetch
try {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address(); assert(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port
  process.env.POPX_SOURCE_BASE_URL = base
  globalThis.fetch = (input, init) => { assert.equal(new URL(input instanceof Request ? input.url : String(input)).origin, base, '禁止访问真实源站或自定义渠道'); return originalFetch(input, init) }
  data = await import('../src/db/index.ts')
  const gateway = await import('../src/gateway/client.ts')
  const ledger = await import('../src/source/jobs.ts')
  const media = await import('../src/source/media.ts')
  const { readFailure } = await import('../src/domain/failure.ts')
  const failedJob: StoredJob = { id: 'pj_mock_failed', kind: 'videos', model: 'mock-videos', state: 'failed', reservedPoints: 10, chargedPoints: 0, billingState: 'refunded', outputs: [], error: { code: 'generation_failed', message: '状态查询持续异常，上游结果未确认' } }
  const failedGateway = media.sourceJobAsGateway(failedJob)
  assert.equal(typeof failedGateway.error === 'object' && failedGateway.error.code, 'generation_failed')
  const failedMessage = gateway.jobErrorMessage(failedGateway)
  assert(failedMessage.includes('状态查询持续异常，上游结果未确认'))
  assert(failedMessage.includes(failedJob.id) && failedMessage.includes('预留已退回，实收 0 点'))
  assert.equal(readFailure(failedMessage).retry, 'never', '平台生成失败不授权 Agent 自动重复下单')
  const contentJob: StoredJob = { ...failedJob, id: 'pj_mock_content', reservedPoints: 1, error: { code: 'content_rejected', message: '内容审核未通过；上游未说明是提示词、参考素材还是生成结果。请调整内容后由用户手动重试，预留已全额退回', retryable: true, retryAction: 'manual_retry' } }
  const contentGateway = media.sourceJobAsGateway(contentJob)
  assert.equal(typeof contentGateway.error === 'object' && contentGateway.error.code, 'content_rejected')
  const contentMessage = gateway.jobErrorMessage(contentGateway)
  const contentFailure = readFailure(contentMessage)
  assert.equal(contentFailure.cat, 'moderation')
  assert.equal(contentFailure.reason, 'source_content_rejected')
  assert.equal(contentFailure.retry, 'changed', '审核拒绝只允许修改后由用户手动重试')
  assert(contentFailure.why.includes('上游未说明是提示词、参考素材还是生成结果'), '未说明的触发项仍保持未知')
  assert(contentMessage.includes('不要由 Agent 自动重试或换模型'))
  const realPersonReason = '参考图片可能含有当前模型不接受的真人内容，未说明具体图片'
  const realPersonJob: StoredJob = { ...contentJob, error: { code: 'content_rejected', message: realPersonReason, requestId: 'req_mock_realperson' } }
  const realPersonFailure = readFailure(gateway.jobErrorMessage(media.sourceJobAsGateway(realPersonJob)))
  assert.equal(realPersonFailure.reason, 'source_content_rejected')
  assert(realPersonFailure.why.includes(realPersonReason), '保留源站明确给出的参考图审核原因')
  assert(realPersonFailure.why.includes('pj_mock_content') && realPersonFailure.why.includes('req_mock_realperson'))
  assert(!realPersonFailure.why.includes('未说明是提示词'), '不得覆盖已知原因')
  assert(!/第\s*\d+\s*张/.test(realPersonFailure.why), '不把供应商内容索引猜成参考图编号')
  const timeoutJob: StoredJob = { ...failedJob, id: 'pj_mock_timeout', chargedPoints: null, billingState: 'reserved', error: { code: 'generation_timeout', message: '上游明确报告生成任务超时', requestId: 'req_mock_timeout', retryable: false, retryAction: 'contact_source' } }
  const timeoutFailure = readFailure(gateway.jobErrorMessage(media.sourceJobAsGateway(timeoutJob)))
  assert.equal(timeoutFailure.head, '生成任务超时')
  assert.equal(timeoutFailure.retry, 'never')
  assert(timeoutFailure.why.includes('上游明确报告生成任务超时') && timeoutFailure.why.includes('req_mock_timeout'))
  assert(timeoutFailure.why.includes('实际扣费尚待核对') && !timeoutFailure.why.includes('实收 0 点'), '超时错误码不能当作退款证据')
  assert.equal(readFailure(failedMessage).cat, 'unknown', '旧 generation_failed 不猜测为审核或生成超时')
  const parameterJob: StoredJob = { ...failedJob, id: 'pj_mock_parameter', error: { code: 'parameter_unsupported', message: '当前生成渠道不支持所选参数组合；请调整参数后由用户手动重试，预留已全额退回', retryable: true, retryAction: 'check_parameters' } }
  const parameterMessage = gateway.jobErrorMessage(media.sourceJobAsGateway(parameterJob))
  const parameterFailure = readFailure(parameterMessage)
  assert.equal(parameterFailure.cat, 'unsupported')
  assert.equal(parameterFailure.reason, 'source_parameter_unsupported')
  assert.equal(parameterFailure.retry, 'changed')
  assert(parameterMessage.includes('不要由 Agent 自动删字段、换模型或重新下单'))
  const parameterReason = '当前渠道不支持 imageSize=2K，仅支持1K；请由用户确认是否修改'
  const specificParameter = readFailure(gateway.jobErrorMessage(media.sourceJobAsGateway({ ...parameterJob, error: { code: 'parameter_unsupported', message: parameterReason } })))
  assert(specificParameter.why.includes(parameterReason), '参数错误保留明确的字段和限制')
  assert(!specificParameter.why.includes('没有进入上游生成'), '仅凭参数错误码不能补造上游执行阶段')
  assert.equal(readFailure('源站生成失败，请按任务号联系管理员核对').retry, 'never', '旧记录也不能继续自动重试')
  assert.equal(readFailure('源站暂不支持同期声开关、采样步数、联网搜索或自动时长').reason, 'source_adapter_unsupported')
  const hiddenMessage = gateway.jobErrorMessage(media.sourceJobAsGateway({ ...failedJob, error: { code: 'generation_failed', message: '状态异常 ' + skey + '\nAuthorization: Basic mock-private-value\nhttps://example.invalid/output?signature=private' } }))
  assert(!hiddenMessage.includes(skey) && !hiddenMessage.includes('mock-private-value') && !hiddenMessage.includes('signature=private'))
  const quotedAuthorization = gateway.jobErrorMessage(media.sourceJobAsGateway({ ...failedJob, error: { code: 'generation_failed', message: '请求失败 {"Authorization":"Basic mock-private-value"}' } }))
  assert(!quotedAuthorization.includes('mock-private-value'))
  for (const error of [null, '旧任务失败说明', { code: 'future_platform_error', message: '新版本平台错误' }]) {
    const message = gateway.jobErrorMessage(media.sourceJobAsGateway({ ...failedJob, chargedPoints: null, billingState: 'reserved', error }))
    assert.equal(readFailure(message).retry, 'never')
    assert(message.includes('实际扣费尚待核对') && !message.includes('实收 0 点'), '不能把未知扣费写成已退款')
  }
  handler = (await import('../src/api/source-media.ts')).sourceMediaRoute
  const context = <T>(ref: string, fn: () => T) => media.withSourceMediaContext('mock:member', ref, fn)
  const postCount = () => hits.filter(h => h.key).length
  const discovery = await gateway.discover()
  assert.deepEqual(discovery.imageModels.map(m => m.id), ['mock-images'])
  assert.deepEqual(discovery.videoModels.map(m => m.id), ['mock-videos'])
  assert.equal(discovery.channels.length, 0)
  assert.equal(discovery.imageOperations.length, 0)
  assert.equal(discovery.imageModelDefault, 'mock-images')
  const params = await import('../src/gateway/params.ts')
  assert.equal(params.imagePoints(discovery, 'mock-images'), 3)
  assert.equal(params.imageOptions(discovery.imageModels[0]!).aspectRatioControl, 'parameter')
  assert.equal(discovery.videoModels[0]!.pointRate, null, '5秒价不能推断为任意时长线性价')
  assert.equal(params.priceLabel(discovery.videoModels[0]!), 'mock 源站报价')
  const audioCatalog = await gateway.discoverAudio()
  assert.equal(audioCatalog.voices.length, 0)
  assert.equal(audioCatalog.modelDefault, 'mock-audio')
  const catalogGetCount = () => hits.filter(h => h.key === '' && /^\/v1\/(?:images|videos|audio)\//.test(h.path)).length
  const cachedCatalogGets = catalogGetCount()
  await Promise.all([gateway.discover(), gateway.discover(), gateway.discoverAudio(), gateway.discoverAudio()])
  assert.equal(catalogGetCount(), cachedCatalogGets, 'PopxTV 目录在 TTL 内复用，且并发查询合并')
  const beforeCatalogChecks = postCount()
  for (const shape of ['items', 'both'] as const) {
    catalogShape = shape
    gateway.resetDiscoveryCache()
    const mediaCatalog = await gateway.discover()
    assert.deepEqual(mediaCatalog.imageModels.map(m => m.id), ['mock-images'])
    assert.deepEqual(mediaCatalog.videoModels.map(m => m.id), ['mock-videos'])
    assert.deepEqual((await gateway.discoverAudio()).models.map(m => m.id), ['mock-audio'])
  }
  catalogShape = 'default'
  gateway.resetDiscoveryCache()
  assert.equal((await gateway.discover()).imageModelDefault, 'mock-images-preferred', '保留源站声明的默认模型，不能总取第一项')
  assert.equal((await gateway.discoverAudio()).modelDefault, 'mock-audio-preferred')
  catalogShape = 'models'
  catalogDetails = Object.fromEntries(['images', 'videos', 'audio'].map(kind => [kind, { selectable: true, available: null, availability: { status: 'unknown', reason: null, retryAt: null } }]))
  gateway.resetDiscoveryCache()
  const permittedMedia = await gateway.discover(), permittedAudio = await gateway.discoverAudio()
  const { sourceModelSelectable } = await import('../src/gateway/availability.ts')
  for (const m of [...permittedMedia.imageModels, ...permittedMedia.videoModels, ...permittedAudio.models]) {
    assert.equal(m.selectable, true)
    assert.equal(m.available, null, '未验证可选不是健康确认')
    assert.equal(sourceModelSelectable(m), true)
  }
  assert.equal(permittedMedia.imageModelDefault, 'mock-images')
  assert.equal(permittedAudio.modelDefault, 'mock-audio')
  catalogDetails = Object.fromEntries(['images', 'videos', 'audio'].map(kind => [kind, { selectable: 'true', available: null, availability: { status: 'unknown', reason: null, retryAt: null } }]))
  gateway.resetDiscoveryCache()
  const malformedPermission = await gateway.discover()
  assert.equal(malformedPermission.imageModels[0]?.selectable, undefined)
  assert.equal(sourceModelSelectable(malformedPermission.imageModels[0]!), false)
  assert.equal(malformedPermission.imageModelDefault, undefined)
  catalogDetails = {}
  catalogShape = 'empty'
  gateway.resetDiscoveryCache()
  const emptyCatalog = await gateway.discover()
  assert.equal(emptyCatalog.imageModels.length + emptyCatalog.videoModels.length, 0, 'models 优先；空目录不能回退 items 或自定义渠道')
  assert.equal(emptyCatalog.imageModelDefault, undefined)
  const emptyAudioCatalog = await gateway.discoverAudio()
  assert.equal(emptyAudioCatalog.models.length, 0)
  assert.equal(emptyAudioCatalog.modelDefault, undefined)
  for (const shape of ['malformed', 'invalidEntry'] as const) {
    catalogShape = shape
    gateway.resetDiscoveryCache()
    for (const discover of [gateway.discover, gateway.discoverAudio]) {
      await assert.rejects(discover(), (error: unknown) => error instanceof gateway.GatewayError && error.code === 'catalog_sync_failed' && /目录格式/.test(error.message))
    }
  }
  catalogShape = 'models'
  assert.equal(postCount(), beforeCatalogChecks, '目录查询与协议错误不提交收费任务')
  {
  const {mediaLimits}=await import('../src/gateway/limits.ts')
  const limits={promptMin:8,promptMax:2345,images:2,videos:1,audios:1,timedTotal:18,sources:['源站公开限制']}
  catalogDetails={videos:{
    id:'doubao-seedance-2-0-260128',limits,parameters:{durationSeconds:{type:'select',options:[{value:12}]}},
    modes:['text','references'],durations:[12],resolutions:['768p'],aspectRatios:['9:16'],
    billingType:'per_second',pointRate:4,pointRates:{withoutVideoInput:{'768p':4},withVideoInput:{'768p':2}},
    fixedPointRates:{withoutVideoInput:{'768p':24}},pointsFor5s:20,
    minPromptLength:8,maxPromptLength:2345,inferenceSteps:[4,8],
    loraVariants:[{id:'variant-a',label:'预置A',resolution:'768p',resolutions:['768p'],denoiseSteps:8}],seedRange:{min:0,max:999},
    capabilities:{seed:true,generateAudio:true},defaults:{durationSeconds:12,resolution:'768p',generateAudio:true},
    available:false,declaredAvailable:true,availability:{status:'temporarily_unavailable',observedAt:1700000000000,retryAt:1700000300000},
    channelLabel:'渠道I',channelId:'must-not-pass-private-channel',providerSecret:'must-not-pass-private-secret',endpoint:'https://provider.invalid/private',
  },images:{limits:{promptMax:321,sources:['源站图片限制']},pointsBySize:{'1024x1024':3},resultCount:2,channelLabel:'PopX'},audio:{channelLabel:'官方'}}
  gateway.resetDiscoveryCache()
  const detail=await gateway.discover(),video=detail.videoModels[0]!
  assert.equal(video.id,'doubao-seedance-2-0-260128')
  assert.deepEqual(video.limits,limits)
  assert.deepEqual(mediaLimits(video,'video'),limits,'同名Seedance不套用本地供应商规格盖掉源站限制')
  assert.deepEqual(video.parameters,catalogDetails.videos!.parameters)
  assert.deepEqual(video.resolutions,['768p']);assert.deepEqual(video.aspectRatios,['9:16']);assert.deepEqual(video.durations,[12])
  assert.equal(video.available,false);assert.equal(video.declaredAvailable,true);assert.equal(video.availability?.retryAt,1700000300000)
  assert.equal(video.billingType,'per_second');assert.equal(video.pointRate,4);assert.equal(video.pointsFor5s,20)
  assert.deepEqual(video.pointRates,{withoutVideoInput:{'768p':4},withVideoInput:{'768p':2}})
  assert.deepEqual(video.fixedPointRates?.withoutVideoInput,{'768p':24})
  assert.equal(video.minPromptLength,8);assert.equal(video.maxPromptLength,2345);assert.deepEqual(video.inferenceSteps,[4,8])
  assert.deepEqual(video.seedRange,{min:0,max:999});assert.equal(video.loraVariants?.[0]?.id,'variant-a')
  assert.equal(video.defaults.generateAudio,true);assert.equal(video.capabilities.generateAudio,true)
  assert.equal(video.channelLabel,'渠道I','保留源站公开渠道显示名，仅用于模型标签')
  assert.equal(detail.imageModels[0]!.channelLabel,'PopX')
  assert.equal((await gateway.discoverAudio()).models[0]!.channelLabel,'官方')
  assert.equal(JSON.stringify(video).includes('must-not-pass'),false);assert.equal(JSON.stringify(video).includes('provider.invalid'),false)
  assert.deepEqual(mediaLimits(detail.imageModels[0]!,'image'),{promptMax:321,images:0,sources:['源站图片限制']})
  assert.deepEqual(detail.imageModels[0]!.pointsBySize,{'1024x1024':3});assert.equal(detail.imageModels[0]!.resultCount,2)
  for (const channelLabel of [undefined,null,12,{},'', ' ', 'a'.repeat(33),'https://provider.invalid/private','渠道\nI',skey,'Bearer '+skey,'Authorization']) {
    catalogDetails={videos:{channelLabel},images:{channelLabel},audio:{channelLabel}}
    gateway.resetDiscoveryCache()
    const invalid=await gateway.discover(),invalidAudio=await gateway.discoverAudio()
    assert.equal(invalid.videoModels[0]!.channelLabel,undefined,'非公开短显示名不得进入模型标签')
    assert.equal(invalid.imageModels[0]!.channelLabel,undefined)
    assert.equal(invalidAudio.models[0]!.channelLabel,undefined)
  }
  catalogDetails={videos:{available:null,declaredAvailable:true,priceLabel:null,pointsFor5s:null}}
  gateway.resetDiscoveryCache()
  const unknown=(await gateway.discover()).videoModels[0]!
  assert.equal(unknown.available,null,'源站 availability unknown 必须保留 null，不能伪装成可用')
  assert.equal(unknown.declaredAvailable,true)
  assert.equal(unknown.pointRate,null);assert.equal(unknown.fixedPoints,null);assert.equal(unknown.pointsFor5s,null)
  assert.equal(unknown.sourcePriceLabel,undefined);assert.equal(unknown.availability?.status,'unknown')
  assert.equal(params.videoPoints(unknown,10,'720p'),null,'缺价不能当免费或从5秒价推算')
  assert.equal(mediaLimits(unknown,'video').promptMax,undefined,'未公开的限制不补同名供应商规则')
  assert.equal(mediaLimits({...unknown,id:'MiniMax-H3-Official-768P'},'video').requestBytes,undefined,'源站缺限制不套MiniMax官方硬编码')
  const topOnly={...unknown,limits:undefined,minPromptLength:17,maxPromptLength:1900,maxReferenceImages:2,maxReferenceVideos:1,maxReferenceAudios:0}
  const topOnlyLimits=mediaLimits(topOnly,'video')
  assert.equal(topOnlyLimits.promptMin,17);assert.equal(topOnlyLimits.promptMax,1900);assert.equal(topOnlyLimits.images,2);assert.equal(topOnlyLimits.videos,1)
  assert.equal(postCount(),beforeCatalogChecks,'目录补齐及未知信息查询不会创建任务')
  catalogDetails={};gateway.resetDiscoveryCache()
  console.log('✓ 源站模型目录：公开规格/输入限制/分档价不丢失，冷却保留，同名供应商规则不覆盖，未知价/限制不推断，不触发生成')
  }
  for (const [kind, create] of [
    ['images', () => gateway.createImageJob({ model: 'mock-images', prompt: '蓝色' })],
    ['videos', () => gateway.createVideoJob({ model: 'mock-videos', prompt: '蓝色', durationSeconds: 5 })],
    ['audio', () => gateway.createAudioJob({ model: 'mock-audio', prompt: '蓝色', mode: 'lyrics', lyrics: 'mock' })],
  ] as const) {
    const before = postCount()
    const [job, duplicate] = await Promise.all([context(kind, create), context(kind, create)])
    assert.equal(job.id, duplicate.id)
    assert.equal(postCount(), before + 1, '同一请求并发只发一单')
    const done = await gateway.getJob(kind, job.id)
    assert.equal(done.status, 'completed')
    assert(done.media!.url!.startsWith('/api/source-media/'))
    assert(!JSON.stringify(done).includes('private-signed'))
    const bytes = await gateway.downloadArtifact(kind, job.id)
    assert(bytes.length > 0)
    assert(ledger.ownsJob('mock:member', job.id))
    assert(!ledger.ownsJob('mock:other', job.id))
    const local = base + done.media!.url
    const beforeRead = hits.length
    assert.equal((await fetch(local)).status, 401)
    assert.equal((await fetch(local, { headers: { 'x-mock-user': 'mock:other' } })).status, 404)
    assert.equal(hits.length, beforeRead, '越权请求不打源站')
    const response = await fetch(local, { headers: { 'x-mock-user': 'mock:member' } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert((await response.arrayBuffer()).byteLength > 0)
  }
  let before = postCount()
  await assert.rejects(context('images', () => gateway.createImageJob({ model: 'mock-images', prompt: '不同内容' })), /同一个幂等键/)
  assert.equal(postCount(), before)
  const referenced = await context('references', () => gateway.createImageJob({ model: 'mock-images', prompt: 'x', attachments: [join(dir, 'reference.png')] }))
  assert(referenced.id.startsWith('pj_'))
  const refHit = hits.filter(h => h.key).at(-1)
  assert(refHit)
  const refRow = data!.db.prepare('SELECT requestBody FROM source_jobs WHERE idempotencyKey=?').get(refHit!.key) as { requestBody: string }
  assert(/^as_[a-f0-9]{32}$/.test(String(JSON.parse(refRow.requestBody).attachments[0])))
  const storage = await import('../src/source/storage.ts')
  const largeAsset = await storage.uploadSourceFile(largeFile)
  assert(/^as_[a-f0-9]{32}$/.test(largeAsset))
  assert.equal((await fetch(base + '/v1/storage/assets/' + largeAsset + '/content', { headers: { authorization: 'Bearer ' + skey } })).status, 200)
  assert(hits.some(h => h.path.includes('/parts/1')) && hits.some(h => h.path.includes('/parts/2')), '大文件按16MiB分片上传')
  await assert.rejects(context('unsupported', () => gateway.createImageJob({ model: 'mock-images', prompt: 'x', unknownField: 'x' } as never)), /源站暂不支持/)
  await assert.rejects(gateway.mediaRequest('https://example.invalid/'), /源站暂不支持/)
  await assert.rejects(gateway.createCoverPreprocess('/tmp/mock.wav'), /源站上传失败|ENOENT|不存在/)
  assert.equal(postCount(), before + 1)
  scenario = 'balance'
  await assert.rejects(context('balance', () => gateway.createImageJob({ model: 'mock-images', prompt: 'x' })), /源站.*余额不足/)
  const balanceKey = ledger.keyForLocalRef('mock:member', 'balance')
  scenario = 'normal'
  await context('balance', () => gateway.createImageJob({ model: 'mock-images', prompt: 'x' }))
  assert.equal(ledger.keyForLocalRef('mock:member', 'balance'), balanceKey)
  scenario = 'invalid-field'; before = postCount()
  await assert.rejects(context('invalid-field', () => gateway.createImageJob({ model: 'mock-images', prompt: 'x', imageSize: '1K' })), (error: unknown) => {
    assert(error instanceof gateway.GatewayError)
    assert.equal(error.code, 'invalid_request')
    assert.match(error.message, /字段 imageSize/)
    assert.match(error.message, /req_invalid_field/)
    assert(!error.message.includes(skey))
    return true
  })
  assert.equal(postCount(), before + 1, '400字段错误不自动重发')
  assert(logs.some(line => line.includes('400 invalid_request field=imageSize req_invalid_field')), '服务日志保留安全字段名及源站请求编号')
  const { parseSourceError } = await import('../src/source/errors.ts')
  for (const [reason, message] of [
    ['frame_reference_conflict', '首尾帧不能与参考素材混用'],
    ['first_frame_required', '尾帧必须同时提供首帧'],
    ['reference_duration_out_of_range', '参考媒体时长超出模型限制'],
  ]) {
    for (const err of [{ reason, message: skey + ' https://example.invalid/private' }, { message }]) {
      const parsed = parseSourceError(400, { error: { code: 'invalid_request', field: 'referenceImages', ...err } }, 'req_mock_field_reason', null)
      assert.equal(parsed.message, message + '（字段 referenceImages）', '参数限制保留固定安全说明并兼容旧源站')
      assert(!JSON.stringify(parsed.toJSON()).includes(skey), 'reason选择本站文案，不透传原始消息')
    }
  }
  for (const reason of ['__proto__', 'constructor', 'future_rule', skey]) {
    const parsed = parseSourceError(400, { error: { code: 'invalid_request', reason, message: skey } }, '', null)
    assert.equal(parsed.message, '请求参数不符合源站要求', '未知原因码仍安全兜底')
    assert.equal(parsed.extra.reason, undefined)
  }
  for (const [code, message] of [
    ['content_rejected', realPersonReason],
    ['parameter_unsupported', parameterReason],
    ['generation_timeout', '上游明确报告生成任务超时'],
    ['generation_failed', '源站仍未确认具体失败原因'],
  ]) {
    const parsed = parseSourceError(422, { error: { code, message, jobId: 'pj_mock_reason', requestId: 'req_mock_reason', providerDetails: 'private-provider-details' } }, '', null)
    assert.equal(parsed.code, code, '新错误码不能退化为 provider_unavailable')
    assert.equal(parsed.message, message, 'HTTP 拒绝和任务终态保留相同的安全原因')
    assert.equal(parsed.requestId, 'req_mock_reason')
    assert.equal(parsed.extra.jobId, 'pj_mock_reason')
    assert(!JSON.stringify(parsed.toJSON()).includes('private-provider-details'))
  }
  const unsafeReason = realPersonReason + '\n' + skey + '\n{"Authorization":"Basic mock-private-value"}\nhttps://example.invalid/private?signature=mock-signature\u0000'
  const safeHttpReason = parseSourceError(422, { error: { code: 'content_rejected', message: unsafeReason } }, 'req_mock_safe', null)
  const safeCardReason = readFailure('content_rejected: ' + unsafeReason)
  for (const text of [safeHttpReason.message, safeCardReason.why]) {
    assert(text.includes(realPersonReason))
    for (const secret of [skey, 'mock-private-value', 'mock-signature']) assert(!text.includes(secret), '具体原因不得泄漏凭据和签名地址')
    assert(!/[\x00-\x1f\x7f]/.test(text))
    assert(text.length <= 2048)
  }
  assert(parseSourceError(422, { error: { code: 'content_rejected', message: ' ' } }, '', null).message.includes('内容审核未通过'))
  assert.equal(parseSourceError(422, { error: { code: 'content_rejected', message: '长'.repeat(3000) } }, '', null).message.length, 2048)
  const unknownHttp = parseSourceError(503, { error: { code: 'future_media_error', message: unsafeReason } }, '', null)
  assert.equal(unknownHttp.code, 'provider_unavailable')
  assert(!unknownHttp.message.includes(realPersonReason), '未知错误码不扩大为任意消息透传')
  for (const field of [skey, 'Authorization: Bearer ' + skey, 'imageSize\nAuthorization: private']) {
    const rejectedField = parseSourceError(400, { error: { code: 'invalid_request', field, message: skey } }, 'req_invalid_field', null)
    assert.equal(rejectedField.extra.field, undefined)
    assert(!rejectedField.message.includes(skey))
    assert(!rejectedField.message.includes('Authorization'))
  }
  scenario = 'unknown'; before = postCount()
  const unknown = await context('unknown', () => gateway.createImageJob({ model: 'mock-images', prompt: 'x' }))
  assert.equal(unknown.stage, 'submission_unknown')
  assert.equal(postCount(), before + 1)
  const resumed = await ledger.resumeMediaJob('mock:member', 'unknown')
  assert.equal(resumed.id, unknown.id)
  assert.equal(postCount(), before + 1, '已有 pj_ 只查询，不再下单')
  scenario = 'network'
  await assert.rejects(context('network', () => gateway.createImageJob({ model: 'mock-images', prompt: 'x' })), /连不上源站/)
  const networkKey = ledger.keyForLocalRef('mock:member', 'network')
  scenario = 'normal'
  await ledger.resumeMediaJob('mock:member', 'network')
  assert.equal(ledger.keyForLocalRef('mock:member', 'network'), networkKey)
  scenario = 'draining'
  await context('draining', () => gateway.createVideoJob({ model: 'mock-videos', prompt: 'x', durationSeconds: 5 }))
  const drainKey = ledger.keyForLocalRef('mock:member', 'draining')
  const attempts = hits.filter(h => h.key === drainKey)
  assert.equal(attempts.length, 2)
  assert(attempts[1]!.at - attempts[0]!.at >= 950)
  const child = spawn(process.execPath, ['--input-type=module', '-e', "const j=await import('./src/source/jobs.ts'); if(!j.keyForLocalRef('mock:member','images') || !j.ownsJob('mock:member','pj_mock_0')) process.exitCode=1"], { env: process.env, stdio: 'pipe' })
  const [code] = await once(child, 'exit'); assert.equal(code, 0, '重启后原台账可读取')
  scenario = 'normal'
  const pipeline = await import('../src/pipeline/generate.ts')
  data.users.upsert({ sub: 'mock:member', username: 'mock', name: 'Mock', picture: '' }, 'mock:owner')
  data.db.prepare("UPDATE users SET billing='credits',credits=0 WHERE sub=?").run('mock:member')
  const film = data.films.create({ title: 'Mock source media', ownerSub: 'mock:member' })
  const opts = { userId: 'mock:member' }
  const imageNode = data.nodes.create(film.id, { type: 'image', name: 'Mock image' })
  const videoNode = data.nodes.create(film.id, { type: 'video', name: 'Mock video' })
  const audioNode = data.nodes.create(film.id, { type: 'audio', name: 'Mock audio' })
  catalogDetails = { images: { parameters: {
    aspectRatio: { type: 'select', options: [{ value: '1:1' }, { value: '16:9' }] },
    imageSize: { type: 'select', options: [{ value: '1K' }, { value: '2K' }] },
  } } }
  gateway.resetDiscoveryCache()
  const image = await pipeline.produceImage({ nodeId: imageNode.id, model: 'mock-images', prompt: '蓝色', aspectRatio: '1:1', quality: '1K', extra: { renderQuality: 'medium' }, filmId: film.id, tag: 'mock' }, opts)
  const imageLedger = data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(image.id) as { requestBody: string }
  const imageRequest = JSON.parse(imageLedger.requestBody)
  assert.equal(imageRequest.aspectRatio, '1:1')
  assert.equal(imageRequest.imageSize, '1K')
  assert.equal('quality' in imageRequest, false, '源站目录未声明 quality 时不能发送卡片残留的 renderQuality')
  catalogDetails = { images: { parameters: {
    aspectRatio: { type: 'select', options: [{ value: '1:1' }, { value: '16:9' }] },
    imageSize: { type: 'select', options: [{ value: '1K' }, { value: '2K' }] },
    customTone: { type: 'string' },
  } } }
  gateway.resetDiscoveryCache()
  const dynamicImage = await pipeline.produceImage({ nodeId: imageNode.id, model: 'mock-images', prompt: '暖色', aspectRatio: '1:1', quality: '1K', requestParams: { customTone: 'warm' }, filmId: film.id, tag: 'mock dynamic image' }, opts)
  const dynamicImageRequest = JSON.parse((data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(dynamicImage.id) as { requestBody: string }).requestBody)
  assert.deepEqual(dynamicImageRequest.requestParams, { customTone: 'warm' }, '目录声明的模型动态参数必须放入 requestParams')
  before = postCount()
  await assert.rejects(pipeline.produceImage({ nodeId: imageNode.id, model: 'mock-images', prompt: '未知玩法', aspectRatio: '1:1', quality: '1K', requestParams: { legacyMagic: true }, filmId: film.id, tag: 'mock unsupported image param' }, opts), /未声明玩法参数 legacyMagic/)
  await assert.rejects(pipeline.produceImage({ nodeId: imageNode.id, model: 'mock-images', prompt: '冲突参数', aspectRatio: '1:1', quality: '1K', requestParams: { aspectRatio: '16:9' }, filmId: film.id, tag: 'mock conflicting image param' }, opts), /图片参数 aspectRatio 与卡片标准参数冲突/)
  assert.equal(postCount(), before, '未知或冲突的图片玩法参数必须在本地下单前拒绝')
  imageOperations = [{ id: 'enhance', label: '清晰增强', resultType: 'image', points: 2, source: 'job', promptRequired: false, attachments: null, mask: false, maskOptional: false, canvas: false, enabled: true, parameters: { strength: { type: 'number', min: 0, max: 1 } } }]
  gateway.resetDiscoveryCache()
  const startedOperation = await pipeline.startImageOperation({ filmId: film.id, nodeId: imageNode.id, operation: 'enhance', sourceArtifactId: image.id, sourceResultIndex: 0, operationParameters: { strength: 0.5 }, model: 'mock-images', tag: 'mock image operation' }, opts)
  const operatedImage = await startedOperation.done
  const operatedImageRequest = JSON.parse((data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(operatedImage.id) as { requestBody: string }).requestBody)
  assert.equal(operatedImageRequest.operation, 'enhance')
  assert.deepEqual(operatedImageRequest.operationParameters, { strength: 0.5 }, 'S7 图片操作参数只能进入 operationParameters')
  assert.equal('requestParams' in operatedImageRequest, false, '图片操作不能把参数误送进模型 requestParams')
  assert.equal(operatedImageRequest.sourceJobId, image.jobId + '#0', '源站图片候选操作必须保留任务号和候选序号')
  imageOperations = []
  catalogDetails = {}
  gateway.resetDiscoveryCache()
  const video = await pipeline.produceVideo({ nodeId: videoNode.id, model: 'mock-videos', prompt: '蓝色', aspectRatio: '1:1', resolution: '720p', durationSeconds: 5, wantAudio: null, tier: 'draft', filmId: film.id, tag: 'mock' }, opts)
  const videoRequest = JSON.parse((data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(video.id) as { requestBody: string }).requestBody)
  assert.equal('aspectRatio' in videoRequest, false, '源站模型未声明画幅控制时不能发送影片残留画幅')
  assert.equal('resolution' in videoRequest, false, '源站模型未声明分辨率控制时不能发送影片残留分辨率')
  const audio = await pipeline.produceAudio({ nodeId: audioNode.id, model: 'mock-audio', prompt: '蓝色', mode: 'lyrics', lyrics: 'mock', format: 'wav', sampleRate: 24000, filmId: film.id, tag: 'mock' }, opts)
  const audioRequest = JSON.parse((data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(audio.id) as { requestBody: string }).requestBody)
  assert.equal('audio_config' in audioRequest, false, '源站音频能力未声明 audio_config 时不能发送卡片残留格式和采样率')
  for (const artifact of [image, video, audio]) {
    assert.equal(artifact.status, 'completed', artifact.error ?? '')
    assert.equal(artifact.points, 0)
    assert(artifact.path && readFileSync(join(dir, artifact.path)).length > 0)
    assert.equal(artifact.params.sourceChargedPoints, 3)
  }
  catalogDetails = { audio: { modes: ['text', 'references'] } }
  audioCapabilityInput = {
    prompt: { minLength: 1, maxLength: 3000 }, references: { maxItems: 3 },
    audio_config: {
      format: { enum: ['wav', 'mp3'], default: 'mp3' },
      sample_rate: { byFormat: { wav: [16000, 24000], mp3: [24000] }, default: 24000 },
      speech_rate: { min: -50, max: 100 }, loudness_rate: { min: -50, max: 100 }, pitch_rate: { min: -12, max: 12 },
    },
  }
  gateway.resetDiscoveryCache()
  const configuredAudio = await pipeline.produceAudio({ nodeId: audioNode.id, model: 'mock-audio', prompt: '雨声', mode: 'text', format: 'wav', sampleRate: 24000, speechRate: 10, loudnessRate: -5, pitchRate: 2, filmId: film.id, tag: 'mock configured audio' }, opts)
  assert.deepEqual(JSON.parse((data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(configuredAudio.id) as { requestBody: string }).requestBody).audio_config,
    { format: 'wav', sample_rate: 24000, speech_rate: 10, loudness_rate: -5, pitch_rate: 2 })
  before = postCount()
  await assert.rejects(pipeline.produceAudio({ nodeId: audioNode.id, model: 'mock-audio', prompt: '雨声', mode: 'references', filmId: film.id, tag: 'mock missing audio reference' }, opts), /references 模式需要参考音频/)
  await assert.rejects(pipeline.produceAudio({ nodeId: audioNode.id, model: 'mock-audio', prompt: '雨声', mode: 'text', referenceAudioPaths: [audioFile], filmId: film.id, tag: 'mock wrong audio reference mode' }, opts), /text 模式不能携带参考音频/)
  assert.equal(postCount(), before, '音频模式与参考素材不匹配时必须在本地下单前拒绝')
  catalogDetails = { audio: { modes: ['speech'] } }
  audioCapabilityInput = { text: { minLength: 1, maxLength: 9999 }, voiceId: { required: true }, parameters: { speed: { min: .5, max: 2 } } }
  gateway.resetDiscoveryCache()
  await assert.rejects(pipeline.produceAudio({ nodeId: audioNode.id, model: 'mock-audio', prompt: '你好', mode: 'speech', filmId: film.id, tag: 'mock missing voice' }, opts), /要求音色/)
  assert.equal(postCount(), before, '必填音色缺失时不能提交源站')
  catalogDetails = {}
  audioCapabilityInput = { prompt: { minLength: 1, maxLength: 3000 }, modes: { lyrics: { prompt: { minLength: 0, maxLength: 2000 }, lyrics: { minLength: 1, maxLength: 3500 } } }, references: { maxItems: 3 } }
  gateway.resetDiscoveryCache()
  scenario = 'generation-failed'
  before = postCount()
  const failedVideo = await pipeline.produceVideo({ nodeId: videoNode.id, model: 'mock-videos', prompt: '失败回执', aspectRatio: '1:1', resolution: '720p', durationSeconds: 5, wantAudio: null, tier: 'draft', filmId: film.id, tag: 'mock' }, opts)
  assert.equal(failedVideo.status, 'failed')
  assert.equal(postCount(), before + 1, '失败回执不能触发第二次创建')
  assert(failedVideo.error?.includes('状态查询持续异常，上游结果未确认'))
  assert(failedVideo.error?.includes(failedVideo.jobId!))
  assert.equal(failedVideo.params.sourceErrorCode, 'generation_failed')
  assert.equal(failedVideo.params.sourceReservedPoints, 10)
  assert.equal(failedVideo.params.sourceChargedPoints, 0)
  assert.equal(failedVideo.params.sourceBillingState, 'refunded')
  assert.equal(readFailure(failedVideo.error).retry, 'never')
  scenario = 'normal'
  const recovered = data.artifacts.create({ nodeId: imageNode.id, filmId: film.id, kind: 'image', model: 'mock-images', prompt: '恢复', params: { aiChannel: 'popxtv' }, userId: 'mock:member' })
  const accepted = await media.withSourceMediaContext('mock:member', recovered.id, () => gateway.createImageJob({ model: 'mock-images', prompt: '恢复' }))
  before = postCount()
  assert.equal(data.artifacts.get(recovered.id)!.jobId, null)
  assert.equal(pipeline.restoreSourceReceipts(), 1)
  assert.equal(data.artifacts.get(recovered.id)!.jobId, accepted.id)
  assert.equal((await pipeline.collectOne(recovered.id, opts)).status, 'completed')
  assert.equal(postCount(), before, '台账回执恢复只查询，不再次下单')
  const interruptedNode = data.nodes.create(film.id, { type: 'image', name: 'Interrupted' })
  scenario = 'network'
  const interrupted = await pipeline.produceImage({ nodeId: interruptedNode.id, model: 'mock-images', prompt: '断线', aspectRatio: '1:1', quality: '1K', filmId: film.id, tag: 'mock' }, opts)
  assert.equal(interrupted.status, 'failed')
  assert.equal((interrupted.params.submission as { stage: string }).stage, 'uncertain')
  const originalKey = ledger.keyForLocalRef('mock:member', interrupted.id)
  before = postCount()
  await assert.rejects(pipeline.produceImage({ nodeId: interruptedNode.id, model: 'mock-images', prompt: '断线', aspectRatio: '1:1', quality: '1K', filmId: film.id, tag: 'mock' }, opts), /原请求尚未确认/)
  assert.equal(postCount(), before)
  scenario = 'normal'
  await ledger.resumeMediaJob('mock:member', interrupted.id)
  assert.equal(ledger.keyForLocalRef('mock:member', interrupted.id), originalKey)
  assert.equal((await pipeline.collectOne(interrupted.id, opts)).status, 'completed')
  catalogDetails = { videos: { durations: [5, 10], aspectRatios: ['16:9', '1:1'], resolutions: ['720p', '1080p'] } }
  gateway.resetDiscoveryCache()
  const { defaultParams } = await import('../src/domain/nodeTypes.ts')
  const { runNode } = await import('../src/domain/run.ts')
  for (const [type, model] of [['image', 'mock-images'], ['video', 'mock-videos'], ['audio', 'mock-audio']] as const) {
    const node = data.nodes.create(film.id, { type, name: 'Default ' + type, params: { ...defaultParams(type), model, prompt: '蓝色', ...(type === 'video' ? { durationSeconds: 5 } : {}) } })
    const result = await runNode(node.id, opts)
    assert.equal(result.status, 'done', result.message ?? JSON.stringify(result))
    assert.equal(data.artifacts.get(result.artifactId!)!.points, 0)
  }
  const mixedTextNode = data.nodes.create(film.id, { type: 'video', name: 'Text in mixed mode', params: { model: 'mock-videos', modeType: 'mixed2video', prompt: '蓝色', durationSeconds: 10, resolution: '1080p' } })
  before = postCount()
  const mixedTextResult = await runNode(mixedTextNode.id, opts)
  assert.equal(mixedTextResult.status, 'done', mixedTextResult.message ?? '')
  assert.equal(postCount(), before + 1, '零参考的全能参考卡必须能提交文生视频')
  assert(mixedTextResult.notes.some(note => note.includes('按文生视频跑')))
  const mixedRow = data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(mixedTextResult.artifactId!) as { requestBody: string }
  const mixedBody = JSON.parse(mixedRow.requestBody)
  assert.equal(mixedBody.durationSeconds, 10)
  assert.equal(mixedBody.resolution, '1080p')
  for (const key of ['mode', 'firstFrame', 'lastFrame', 'referenceImages', 'referenceVideos', 'referenceAudios']) assert(!(key in mixedBody), key + ' 不应出现在纯文生请求里')
  // 已生成的图片参考必须上传为源站 workspace 素材并真正提交；旧总闸曾在这里直接报
  // “源站暂不支持此参考方式”，导致所有视频模型看起来一起故障。
  catalogDetails = { videos: { modes: ['text', 'references'], maxReferenceImages: 2, maxReferenceVideos: 1, maxReferenceAudios: 1 } }
  gateway.resetDiscoveryCache()
  const referencedVideoNode = data.nodes.create(film.id, { type: 'video', name: 'Referenced source video', params: { model: 'mock-videos', modeType: 'mixed2video', prompt: '延续人物形象并向前走', durationSeconds: 5, resolution: '720p' } })
  data.edges.create(film.id, { sourceId: imageNode.id, targetId: referencedVideoNode.id })
  before = postCount()
  const referencedVideo = await runNode(referencedVideoNode.id, opts)
  assert.equal(referencedVideo.status, 'done', referencedVideo.message ?? '')
  assert.equal(postCount(), before + 1, '有产物的图片参考必须提交到源站，不能被本地总闸拦截')
  const referencedBody = JSON.parse((data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(referencedVideo.artifactId!) as { requestBody: string }).requestBody)
  assert.equal(referencedBody.mode, 'references', '按实时目录校验后显式提交参考模式，避免源站猜错素材角色')
  assert(Array.isArray(referencedBody.referenceImages) && referencedBody.referenceImages.length === 1)
  assert(/^as_[a-f0-9]{32}$/.test(String(referencedBody.referenceImages[0])), '本地图片必须先换成源站 workspace 素材 ID')
  assert(!JSON.stringify(referencedBody).includes(dir), '请求体不得泄露本地文件路径')
  // references 已声明且上限均为 null：按协议表示不限，不能映射成明确禁止的 0。
  catalogDetails = { videos: { modes: ['references'], maxReferenceImages: null, maxReferenceVideos: null, maxReferenceAudios: null } }
  gateway.resetDiscoveryCache()
  const unknownLimits = (await gateway.discover()).videoModels.find(m => m.id === 'mock-videos')!
  assert.equal(unknownLimits.maxReferenceImages, null)
  assert.equal(unknownLimits.maxReferenceVideos, null)
  assert.equal(unknownLimits.maxReferenceAudios, null)
  assert.equal(unknownLimits.limits?.images, undefined)
  assert.equal((unknownLimits as typeof unknownLimits & { sourceUnavailable?: Record<string, string> }).sourceUnavailable?.references ?? '', '')
  const unlimitedNode = data.nodes.create(film.id, { type: 'video', name: 'Unlimited source references', params: { model: 'mock-videos', modeType: 'mixed2video', prompt: '延续人物形象', durationSeconds: 5 } })
  data.edges.create(film.id, { sourceId: imageNode.id, targetId: unlimitedNode.id })
  before = postCount()
  const unlimitedResult = await runNode(unlimitedNode.id, opts)
  assert.equal(unlimitedResult.status, 'done', unlimitedResult.message ?? '')
  assert.equal(postCount(), before + 1, 'null 上限不在本地阻断，正常上传并提交生成')
  const unlimitedBody = JSON.parse((data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(unlimitedResult.artifactId!) as { requestBody: string }).requestBody)
  assert.equal(unlimitedBody.mode, 'references')
  assert.equal(unlimitedBody.referenceImages.length, 1, '参考素材完整提交，不裁剪或改成首帧')
  // 首帧与“多图参考”角色独立；maxReferenceImages=0 不代表不能用 firstFrame。
  catalogDetails = { videos: { modes: ['text', 'first_frame'], maxReferenceImages: 0, maxReferenceVideos: 0, maxReferenceAudios: 0 } }
  gateway.resetDiscoveryCache()
  const firstFrameNode = data.nodes.create(film.id, { type: 'video', name: 'Source first frame', params: { model: 'mock-videos', modeType: 'singleImage2video', prompt: '人物向前走', durationSeconds: 5 } })
  data.edges.create(film.id, { sourceId: imageNode.id, targetId: firstFrameNode.id })
  before = postCount()
  const firstFrameResult = await runNode(firstFrameNode.id, opts)
  assert.equal(firstFrameResult.status, 'done', firstFrameResult.message ?? '')
  assert.equal(postCount(), before + 1)
  const firstFrameBody = JSON.parse((data.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(firstFrameResult.artifactId!) as { requestBody: string }).requestBody)
  assert.equal(firstFrameBody.mode, 'first_frame')
  assert(/^as_[a-f0-9]{32}$/.test(String(firstFrameBody.firstFrame)))
  assert(!('referenceImages' in firstFrameBody), '首帧不能被悄悄改成多图参考')
  const longNode = data.nodes.create(film.id, { type: 'video', name: 'Eight seconds is not extension', params: { model: 'mock-videos', modeType: 'longVideo', prompt: '人物向前走', durationSeconds: 8 } })
  before = postCount()
  const longResult = await runNode(longNode.id, opts)
  assert.equal(longResult.status, 'failed')
  assert.match(longResult.message ?? '', /本地下单前校验.*longVideo.*extend/)
  assert.equal(postCount(), before, '不支持续拍时不能把8秒卡片降成文生或发出请求')
  const beforeRejectedReference = hits.length
  await assert.rejects(pipeline.produceVideo({ nodeId: longNode.id, model: 'mock-videos', prompt: '人物向前走', durationSeconds: 8, aspectRatio: '16:9', resolution: '720p', wantAudio: null, tier: 'draft', filmId: film.id, tag: 'mock unsupported', refImages: [join(dir, 'reference.png')] }, opts), /未声明支持所选模式/)
  assert.equal(hits.length, beforeRejectedReference, '不支持的素材角色必须在上传和生成前拒绝')
  catalogDetails = { videos: { durations: [10], aspectRatios: ['1:1', '16:9'], resolutions: ['720p'] } }
  gateway.resetDiscoveryCache()
  const soundSpec = { nodeId: videoNode.id, model: 'mock-videos', prompt: '蓝色', aspectRatio: '1:1', resolution: '720p', durationSeconds: 10, tier: 'draft' as const, filmId: film.id, tag: 'mock sound' }
  const requestBody = (artifactId: string): Record<string, unknown> => JSON.parse((data!.db.prepare('SELECT requestBody FROM source_jobs WHERE localRef=?').get(artifactId) as { requestBody: string }).requestBody)
  videoAudioCapabilities = { generateAudio: true }
  gateway.resetDiscoveryCache()
  before = postCount()
  await assert.rejects(pipeline.produceVideo({ ...soundSpec, aspectRatio: '9:16', wantAudio: null }, opts), /不支持画幅 9:16/)
  assert.equal(postCount(), before, '源站目录不支持的画幅必须在本地下单前拒绝')
  for (const wantAudio of [true, false, null]) {
    before = postCount()
    const soundVideo = await pipeline.produceVideo({ ...soundSpec, wantAudio }, opts)
    assert.equal(soundVideo.status, 'completed', soundVideo.error ?? '')
    assert.equal(postCount(), before + 1)
    const body = requestBody(soundVideo.id)
    if (wantAudio == null) assert(!('generateAudio' in body), '自动档交给源站默认，不擅自指定声音')
    else assert.equal(body.generateAudio, wantAudio, '保留同期声开关的 true / false')
  }
  const soundNode = data.nodes.create(film.id, { type: 'video', name: 'Mixed text with sound', params: { model: 'mock-videos', modeType: 'mixed2video', prompt: '蓝色', durationSeconds: 10, resolution: '720p', enableSound: 'on' } })
  before = postCount()
  const soundResult = await runNode(soundNode.id, opts)
  assert.equal(soundResult.status, 'done', soundResult.message ?? '')
  assert.equal(postCount(), before + 1, '本次出错的零参考有声卡必须能提交')
  assert.equal(requestBody(soundResult.artifactId!).generateAudio, true)
  assert.equal(requestBody(soundResult.artifactId!).durationSeconds, 10)
  assert.equal(requestBody(soundResult.artifactId!).resolution, '720p')
  for (const capabilities of [{}, { generateAudio: false }]) {
    videoAudioCapabilities = capabilities
    gateway.resetDiscoveryCache()
    before = postCount()
    for (const wantAudio of [true, false]) await assert.rejects(pipeline.produceVideo({ ...soundSpec, wantAudio }, opts), /未声明支持同期声开关/)
    assert.equal(postCount(), before, '未知或不支持的开关不得下单，也不得回退自定义')
  }
  videoAudioCapabilities = { nativeAudio: true, generateAudio: false }
  gateway.resetDiscoveryCache()
  for (const wantAudio of [true, null]) {
    const nativeVideo = await pipeline.produceVideo({ ...soundSpec, wantAudio }, opts)
    assert.equal(nativeVideo.status, 'completed', nativeVideo.error ?? '')
    assert(!('generateAudio' in requestBody(nativeVideo.id)), '原生带声模型不得发送声音开关')
  }
  before = postCount()
  await assert.rejects(pipeline.produceVideo({ ...soundSpec, wantAudio: false }, opts), /原生带声且不支持关闭/)
  await assert.rejects(pipeline.produceVideo({ ...soundSpec, model: 'not-in-source-catalog', wantAudio: true }, opts), /源站没有开放这个模型/)
  assert.equal(postCount(), before, '不能静音或模型未开放时不提交任务')
  videoAudioCapabilities = {}
  const missingFrameNode = data.nodes.create(film.id, { type: 'video', name: 'Missing first frame', params: { model: 'mock-videos', modeType: 'singleImage2video', prompt: '蓝色', durationSeconds: 5 } })
  before = postCount()
  assert.equal((await runNode(missingFrameNode.id, opts)).status, 'failed', '需要首帧的模式不能降成文生')
  assert.equal(postCount(), before, '缺少必需素材时不提交生成')
  const ungeneratedReference = data.nodes.create(film.id, { type: 'image', name: 'Ungenerated reference', params: { model: 'mock-images', prompt: '蓝色' } })
  const guardedVideo = data.nodes.create(film.id, { type: 'video', name: 'Keep reference guard', params: { model: 'mock-videos', modeType: 'mixed2video', prompt: '蓝色', durationSeconds: 5 } })
  data.edges.create(film.id, { sourceId: ungeneratedReference.id, targetId: guardedVideo.id })
  const beforeGuard = hits.length
  assert.equal((await runNode(guardedVideo.id, opts)).status, 'failed')
  assert.equal(hits.length, beforeGuard, '已有参考连线仍在运行上游前拦截，不能丢掉素材或先替用户生成上游')
  const beforeSwitch = hits.length
  process.env.POPX_SOURCE_SKEY = 'skey_live_' + randomBytes(8).toString('hex') + '_' + randomBytes(32).toString('base64url')
  await assert.rejects(ledger.resumeMediaJob('mock:member', 'network'), /源站连接已变更/)
  await assert.rejects(ledger.refreshJob(accepted.id), /源站连接已变更/)
  assert.equal(hits.length, beforeSwitch)
  process.env.POPX_SOURCE_SKEY = skey
  assert.equal(data.users.get('mock:member')!.credits, 0)
  assert.equal(Number(data.db.prepare("SELECT COUNT(*) AS n FROM credit_ledger WHERE sub=? AND kind='generation'").get('mock:member')!.n), 0)
  assert(!logs.join('\n').includes(skey))
  assert(!/Bearer\s+\S+/i.test(logs.join('\n')))
} finally {
  globalThis.fetch = originalFetch
  server.closeAllConnections()
  await new Promise<void>(resolve => server.close(() => resolve()))
  data?.db.close()
  rmSync(dir, { recursive: true, force: true })
  Object.assign(console, original)
}
console.log('✓ mock 源站媒体：models/items 目录与默认值、异常目录不回退、零素材全能参考文生、同期声开关与原生带声、必需参考拦截、图片 / 视频 / 音频落盘、台账幂等、重启读取、未知提交续查、发布同键退避、产物越权拦截、直连禁用、本地零扣费')
