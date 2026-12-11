/** 完全离线：临时库、内存源站、串行换模；禁止监听、socket 和真实 fetch。 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Server } from 'node:http'
import { Socket } from 'node:net'
import { execFileSync } from 'node:child_process'
import { GENERATION_RETRY_MAX, GenerationRetryStopped, generationRetryReceipt, retryGeneration } from '../src/domain/generation-retry.ts'
import type { VideoSpec, GenOptions } from '../src/pipeline/generate.ts'
import type { Artifact } from '../src/domain/types.ts'
import type { AgentCtx, AgentEvent } from '../src/domain/agent.ts'

let checks = 0
const eq = (a: unknown, b: unknown, why: string) => { assert.deepEqual(a, b, why); checks++ }
const yes = (value: unknown, why: string) => { assert.ok(value, why); checks++ }
const dir = mkdtempSync('/tmp/popxtv-source-fallback-')
for (const name of Object.keys(process.env)) if (/^(POPX_|LLM_|OIDC_|QWEN_|OPENGW_|BYTEPLUS_)/.test(name)) delete process.env[name]
Object.assign(process.env, { DATA_DIR: dir, POPX_MEDIA_CHANNEL: 'popxtv', POPX_LLM_CHANNEL: 'popxtv', POPX_SOURCE_BASE_URL: 'https://fallback.mock.invalid', POPX_SOURCE_SKEY: 'skey_offline_fallback_fixture' })
const oldFetch = globalThis.fetch, oldListen = Server.prototype.listen, oldConnect = Socket.prototype.connect
Server.prototype.listen = function () { throw Error('No listeners permitted') } as typeof oldListen
Socket.prototype.connect = function () { throw Error('No real sockets permitted') } as typeof oldConnect

// Pure bounded executor: initial + 10 retries, unique models, serial, no waits.
let active = 0, peak = 0
const pure = (patch: Partial<Parameters<typeof retryGeneration<{ model: string }, string>>[0]> = {}) => retryGeneration({
  initial: { model: 'm0' }, attempt: async s => { active++; peak = Math.max(peak, active); await Promise.resolve(); active--; return s.model },
  state: () => 'failed' as const, safe: () => true, cooling: () => false, cool: () => {},
  next: async (_s, _r, tried) => ({ model: 'm' + tried.size }), authorize: async () => 'ok' as const, ...patch,
})
const max = await pure()
eq(max.receipt.retries, 10, 'at most 10 additional attempts')
eq(max.receipt.models.length, 11, '11 total attempts')
eq(new Set(max.receipt.models).size, 11, 'no model repeats')
eq(peak, 1, 'attempts are serial')
eq(max.receipt.stop, 'exhausted', 'bounded termination')
eq((await pure({ state: r => r === 'm2' ? 'done' : 'failed' })).receipt.models, ['m0', 'm1', 'm2'], 'stop immediately on success')
for (const state of ['pending', 'done'] as const) eq((await pure({ state: () => state })).receipt.models, ['m0'], state + ' does not resubmit')
eq((await pure({ safe: () => false })).receipt.stop, 'unsafe', 'unsafe failure stops')
eq((await pure({ next: async () => null })).receipt.stop, 'no-candidate', 'no candidate stops early')
eq((await pure({ next: async () => ({ model: 'm0' }) })).receipt.models, ['m0'], 'repeated model not executed')
for (const stop of ['confirmation', 'budget', 'changed'] as const) {
  const r = await pure({ authorize: async (_s, retry) => retry ? stop : 'ok' })
  eq(r.receipt.stop, stop, stop + ' stop is explicit'); eq(r.receipt.retries, 0, stop + ' is not a retry')
}
const abort = new AbortController(); abort.abort()
eq((await pure({ signal: abort.signal })).receipt.models, [], 'cancel before first attempt')
eq((await pure({ cooling: () => true })).receipt.stop, 'no-candidate', 'all cooling yields no order')
eq((await pure({ cooling: () => true, respectInitialCooldown: false, state: () => 'done' })).receipt.models, ['m0'], 'manual initial selection ignores automatic cooldown')
await assert.rejects(pure({ next: async () => { throw Error('offline catalog failure') } }), (e: unknown) => e instanceof GenerationRetryStopped && e.receipt.models.length === 1); checks++

const facts = {
  contract: 'popxtv-video-capabilities-v1', modes: ['text', 'first_frame', 'first_last_frame', 'references'], blockedModes: [],
  support: { textToVideo: true, imageToVideo: true, firstLastFrame: true, imageReference: true, videoReference: true, audioReference: true, videoEdit: false, videoExtend: false },
  parameters: { durationSeconds: [6, 10], aspectRatios: ['16:9'], resolutions: ['720p'], generateAudio: true, nativeAudio: false, autoDuration: false,
    negativePrompt: true, watermark: false, webSearch: true, seed: true, seedRange: { min: 0, max: 100 }, numInferenceSteps: [8] },
  referenceLimits: { images: { max: 3, limitStatus: 'known' }, videos: { max: 1, limitStatus: 'known' }, audios: { max: 1, limitStatus: 'known' } },
  variants: [], defaults: { durationSeconds: 6, aspectRatio: '16:9', resolution: '720p', generateAudio: false },
}
const model = (id: string) => ({ id, label: id, selectable: true, available: null, availability: { status: 'unknown' },
  modes: facts.modes, durations: [6, 10], aspectRatios: ['16:9'], resolutions: ['720p'], defaults: facts.defaults,
  capabilities: { generateAudio: true, nativeAudio: false, negativePrompt: true, webSearch: true, seed: true }, seedRange: { min: 0, max: 100 },
  maxReferenceImages: 3, maxReferenceVideos: 1, maxReferenceAudios: 1, inferenceSteps: [8], generationCapabilities: structuredClone(facts),
  prices: { billingType: 'per_second', durations: [{ durationSeconds: 6, resolutions: { '720p': 3 } }, { durationSeconds: 10, resolutions: { '720p': 5 } }] } })
let videos = Array.from({ length: 15 }, (_v, i) => model('v' + i))
let imageModels: Record<string, unknown>[] = [], audioModels: Record<string, unknown>[] = [], audioCaps: Record<string, unknown>[] = []
let sourceFailure = 'channel_unavailable', charged = 0, billing = 'refunded', state = 'failed', balance = 100, keyRemaining: number | null = null
let sourceRetryable: boolean | undefined, sourceRetryAction: string | undefined
let catalogBroken = false, postMode = 'accepted', postCount = 0, queryCount = 0, selfCount = 0
let successModel: string | null = null, imageBytes: Buffer | null = null
let beforeSelfReply: (() => void) | undefined
const posts: { key: string; body: Record<string, any> }[] = []
const jobs = new Map<string, Record<string, unknown>>()
globalThis.fetch = async (input, init) => {
  const u = new URL(String(input)), method = init?.method ?? 'GET'
  eq(u.origin, 'https://fallback.mock.invalid', 'no source/custom boundary crossing')
  if (u.pathname === '/v1/agent/self') { selfCount++; const hook = beforeSelfReply; beforeSelfReply = undefined; hook?.(); return Response.json({ status: 'active', keyId: 'fixture', instanceId: 'fixture', workspace: { id: 'fixture' }, scopes: ['catalog:read', 'media:submit'], balance: { points: balance }, budget: { remainingPoints: keyRemaining } }) }
  if (u.pathname === '/v1/agent/capabilities') return Response.json({ features: { mediaUnverifiedSelection: true } })
  if (u.pathname === '/v1/videos/models') {
    if (catalogBroken) throw Error('fixture catalog unreadable')
    return Response.json({ models: videos })
  }
  if (u.pathname === '/v1/images/models') return Response.json({ models: imageModels })
  if (u.pathname === '/v1/audio/models') return Response.json({ models: audioModels })
  if (u.pathname === '/v1/audio/capabilities') return Response.json({ items: audioCaps })
  if (/\/(images\/operations|audio\/voices)$/.test(u.pathname)) return Response.json({ items: [] })
  if (/^\/v1\/jobs\/pj_fixture\d+\/outputs\/0$/.test(u.pathname)) {
    yes(imageBytes, 'success output uses offline image bytes')
    return new Response(new Uint8Array(imageBytes!), { headers: { 'Content-Type': 'image/png', 'Content-Length': String(imageBytes!.length) } })
  }
  if (/\/v1\/(videos|images|audio)\/jobs$/.test(u.pathname) && method === 'POST') {
    postCount++
    const body = JSON.parse(String(init?.body)), key = new Headers(init?.headers).get('Idempotency-Key') ?? ''
    posts.push({ key, body })
    if (postMode === 'unknown') throw Error('fixture response lost after possible acceptance')
    if (postMode === 'not-submitted') return Response.json({ error: { code: 'model_temporarily_unavailable', submitted: false } }, { status: 503 })
    const id = 'pj_fixture' + postCount, kind = u.pathname.split('/')[2]
    const succeeded = body.model === successModel
    const job = { id, model: body.model, kind, state: succeeded ? 'succeeded' : state, reservedPoints: 3,
      chargedPoints: succeeded ? 2 : charged, billingState: succeeded ? 'settled' : billing,
      outputs: succeeded ? [{ index: 0, mimeType: 'image/png', path: '/untrusted-output-path' }] : [],
      error: succeeded ? null : { code: sourceFailure, message: 'fixture service failure', jobId: id, requestId: 'req_fixture' + postCount,
        retryable: sourceRetryable, retryAction: sourceRetryAction } }
    jobs.set(id, job); return Response.json(job, { headers: { 'x-request-id': 'req_create_' + postCount } })
  }
  if (/\/v1\/media\/jobs\/|\/v1\/(videos|images|audio)\/jobs\//.test(u.pathname) || u.pathname.startsWith('/v1/jobs/')) {
    queryCount++; const id = u.pathname.split('/').at(-1)!; const job = jobs.get(id)
    if (!job) throw Error('Unexpected fixture job query: ' + u.pathname)
    return Response.json(job, { headers: { 'x-request-id': 'req_query_' + id } })
  }
  throw Error('Unexpected mock route ' + method + ' ' + u.pathname)
}

try {
  const pureDir = join(dir, 'pure-recommender')
  execFileSync(process.execPath, ['--input-type=module', '-e', "await import('./src/domain/video-recommend.ts')"], { cwd: process.cwd(), env: { ...process.env, DATA_DIR: pureDir }, encoding: 'utf8' })
  yes(!existsSync(pureDir), 'pure capability recommender does not open or migrate a database')
  const { AGENT_TOOLS, generationFailureMessage } = await import('../src/domain/agent.ts')
  const { db, artifacts, users, films, nodes, agentSessions, edges } = await import('../src/db/index.ts')
  const { modelCooldown, coolModel, generationConnectionIdentity, automaticModelCooldowns } = await import('../src/domain/model-cooldown.ts')
  const { withMediaModelFallback, safeModelFailure, preservedSourceRequest, nextMediaModel, sourceFallbackQuote } = await import('../src/pipeline/model-fallback.ts')
  const { resetDiscoveryCache, discover } = await import('../src/gateway/client.ts')
  const { recommendVideoModels } = await import('../src/domain/video-recommend.ts')
  const { sourceModelSelectable } = await import('../src/gateway/availability.ts')
  const { createServerT } = await import('../src/i18n/server.ts')
  const { parseSourceError } = await import('../src/source/errors.ts')
  const { sourceJobAsGateway } = await import('../src/source/media.ts')
  const { readFailure } = await import('../src/domain/failure.ts')
  const { produceVideo, produceImage, produceAudio } = await import('../src/pipeline/generate.ts')
  const clean = () => { db.prepare("DELETE FROM generation_model_cooldowns").run(); resetDiscoveryCache() }
  const user = users.upsert({ sub: 'fallback-fixture', username: 'fallback-fixture', name: '离线换模验证', picture: '' }, '')
  const film = films.create({ title: '离线换模验证', ownerSub: user.sub, imageModel: 'i0', draftVideoModel: 'v0', finalVideoModel: 'v1' })
  for (const id of ['fixture-node', 'direct-single', 'content-rejected', 'preflight-unavailable', 'lost-response', 'before-submit', 'pending-original', 'image-fallback', 'audio-fallback']) nodes.create(film.id, { id, type: 'video', name: id })
  const spec: VideoSpec = { filmId: film.id, nodeId: 'fixture-node', model: 'v0', tier: 'draft', prompt: '用户原提示词', aspectRatio: '16:9', resolution: '720p', durationSeconds: 6, wantAudio: false, seed: 0, negativePrompt: '原负面要求', webSearch: false, tag: '用户卡名' }
  const opts: GenOptions = { userId: user.sub, modelFallback: { kind: 'video', nodeId: 'fixture-node', automatic: true, certified: true, guard: () => 'ok' } }
  const fake = (s: VideoSpec, patch: Record<string, unknown> = {}, status: Artifact['status'] = 'failed') => {
    const a = artifacts.create({ filmId: film.id, nodeId: s.nodeId, model: s.model, tier: 'draft', kind: 'video', prompt: s.prompt,
      params: { aiChannel: 'popxtv', durationSeconds: s.durationSeconds, aspectRatio: s.aspectRatio, resolution: s.resolution, generateAudio: s.wantAudio, seed: s.seed, negativePrompt: s.negativePrompt, webSearch: s.webSearch,
        referenceImages: s.refImages, referenceVideos: s.refVideos, referenceAudios: s.refAudios, firstFrame: s.firstFrame, lastFrame: s.lastFrame,
        sourceState: 'failed', sourceActualModel: s.model, sourceBillingState: 'refunded', sourceChargedPoints: 0, sourceReservedPoints: 3, sourceErrorCode: 'channel_unavailable', sourceRequestId: 'req_fake', ...patch } })
    artifacts.patch(a.id, { status, jobId: 'pj_' + a.id.replaceAll('-', ''), points: status === 'completed' ? 3 : 0, error: status === 'failed' ? 'fixture service failure' : null })
    return artifacts.get(a.id)!
  }
  clean()
  const connection = generationConnectionIdentity()!
  coolModel('video', 'v0', 1000)
  eq(modelCooldown('video', 'v0', 1001)?.retryAt, 301000, 'five minute persistent cooldown')
  eq(modelCooldown('image', 'v0', 1001), null, 'kind isolation')
  eq(modelCooldown('video', 'v0', 301000), null, 'expiry only removes exclusion')
  coolModel('video', 'v0', 2000); coolModel('video', 'v0', 1500)
  eq(modelCooldown('video', 'v0', 2001)?.retryAt, 302000, 'old failures cannot shorten cooldown')
  process.env.POPX_SOURCE_SKEY = 'skey_offline_another_fixture'
  eq(modelCooldown('video', 'v0', 1001), null, 'credential isolation')
  process.env.POPX_SOURCE_SKEY = 'skey_offline_fallback_fixture'
  process.env.POPX_SOURCE_BASE_URL = 'https://another.mock.invalid'
  eq(modelCooldown('video', 'v0', 1001), null, 'source address isolation')
  process.env.POPX_SOURCE_BASE_URL = 'https://fallback.mock.invalid'
  coolModel('video', 'persist-test')
  const child = execFileSync(process.execPath, ['--input-type=module', '-e', "const m=await import('./src/domain/model-cooldown.ts');if(!m.modelCooldown('video','persist-test'))process.exit(2)"], { cwd: process.cwd(), env: process.env, encoding: 'utf8' })
  eq(child.trim(), '', 'cooldown survives a new process')
  yes(!JSON.stringify(db.prepare("SELECT * FROM generation_model_cooldowns").all()).includes(process.env.POPX_SOURCE_SKEY!), 'no credential stored in cooldown rows')
  clean()
  const failure = fake(spec)
  yes(safeModelFailure(failure), 'explicit terminal full refund is retryable')
  for (const patch of [{ sourceState: 'running' }, { sourceState: 'submission_unknown' }, { sourceBillingState: 'reserved' }, { sourceChargedPoints: null }, { sourceChargedPoints: 1 }, { completedResult: {} }, { sourceRetryAction: 'query_job' }, { sourceRetryAction: 'contact_source' }, { sourceRetryAction: 'none' }, { sourceRetryable: false }]) yes(!safeModelFailure({ ...failure, params: { ...failure.params, ...patch } }), 'uncertain billing/state/output stops: ' + JSON.stringify(patch))
  yes(!safeModelFailure({ ...failure, params: { ...failure.params, sourceActualModel: 'other' } }), 'source changed actual model cannot enter another fallback')
  for (const code of ['content_rejected', 'parameter_unsupported', 'invalid_request', 'scope_denied', 'invalid_skey', 'insufficient_balance', 'daily_cap_reached', 'key_daily_cap_reached', 'submission_unknown', 'generation_failed', 'provider_unavailable', 'generation_timeout', 'upstream_query_failed']) yes(!safeModelFailure({ ...failure, params: { ...failure.params, sourceErrorCode: code } }), 'no retry for ' + code)
  yes(!safeModelFailure({ ...failure, jobId: null }), 'missing job ID is not proof of rejection')
  yes(safeModelFailure({ ...failure, jobId: null, params: { ...failure.params, sourceSubmitted: false } }), 'explicit no submission may proceed')
  yes(!safeModelFailure({ ...failure, jobId: null, params: { ...failure.params, sourceSubmitted: false, sourceErrorJobId: 'pj_other' } }), 'error task identity blocks no-job shortcut')
  const upstreamFailure = (s: VideoSpec) => {
    const a = fake(s, { sourceErrorCode: 'upstream_task_failed', sourceRetryable: true, sourceRetryAction: 'switch_model', sourceOutputCount: 0 })
    artifacts.mergeParams(a.id, { sourceErrorJobId: a.jobId })
    return artifacts.get(a.id)!
  }
  const upstream = upstreamFailure(spec)
  yes(safeModelFailure(upstream), 'new code needs a failed job, matching IDs, explicit permission, zero outputs and full refund')
  for (const patch of [
    { sourceState: 'rejected' }, { sourceState: 'submitting' }, { sourceState: 'running' }, { sourceState: 'submission_unknown' }, { sourceState: 'succeeded' },
    { sourceRetryable: false }, { sourceRetryable: undefined }, { sourceRetryable: 'true' },
    ...[undefined, 'manual_retry', 'contact_source', 'query_job', 'none', 'future_action'].map(sourceRetryAction => ({ sourceRetryAction })),
    ...[null, undefined, 'reserved', 'settled'].map(sourceBillingState => ({ sourceBillingState })),
    ...[null, undefined, 1, '0'].map(sourceChargedPoints => ({ sourceChargedPoints })),
    ...[null, undefined, 'pj_other'].map(sourceErrorJobId => ({ sourceErrorJobId })),
    ...[null, undefined, '', 'skey_live_hidden', 'req bad'].map(sourceRequestId => ({ sourceRequestId })),
    ...[null, undefined, 1].map(sourceOutputCount => ({ sourceOutputCount })),
    { resultDelivery: { stage: 'receiving' } }, { completedResult: {} }, { sourceActualModel: 'different' },
    ...['generation_failed', 'provider_rejected', 'upstream_query_failed', 'content_rejected', 'parameter_unsupported', 'scope_denied', 'insufficient_balance', 'generation_timeout'].map(sourceErrorCode => ({ sourceErrorCode })),
  ]) yes(!safeModelFailure({ ...upstream, params: { ...upstream.params, ...patch } }), 'new-code missing or conflicting evidence stops: ' + JSON.stringify(patch))
  yes(!safeModelFailure({ ...upstream, jobId: null, params: { ...upstream.params, sourceSubmitted: false } }), 'new code never fabricates a no-submission exception')
  const publicError = { code: 'upstream_task_failed', message: '上游暂时无法创建或读取任务，本次尝试按失败处理',
    jobId: upstream.jobId!, requestId: 'req_public_fixture', retryable: true, retryAction: 'switch_model', providerDetails: 'private-provider-detail' }
  const parsed = parseSourceError(422, { error: publicError }, 'req_http_fixture', null)
  eq(parsed.code, 'upstream_task_failed', 'new HTTP code never degrades to provider_unavailable')
  eq(parsed.extra.retryAction, 'switch_model', 'new HTTP action preserved')
  eq(parsed.extra.retryable, true, 'new HTTP permission preserved')
  yes(!JSON.stringify(parsed.toJSON()).includes('private-provider-detail'), 'private provider detail is not exposed')
  const publicJob = { id: upstream.jobId!, model: spec.model, kind: 'videos', state: 'failed' as const, reservedPoints: 3,
    chargedPoints: 0, billingState: 'refunded', outputs: [], error: publicError }
  const mapped = sourceJobAsGateway(publicJob)
  yes(typeof mapped.error === 'object', 'new task has structured error')
  eq(typeof mapped.error === 'object' ? mapped.error.retryAction : null, 'switch_model', 'new task action preserved')
  eq(typeof mapped.error === 'object' ? mapped.error.jobId : null, upstream.jobId, 'error task identity preserved')
  eq(mapped.raw.outputCount, 0, 'empty output receipt retained explicitly')
  const missingErrorId = sourceJobAsGateway({ ...publicJob, error: { ...publicError, jobId: undefined } })
  eq(typeof missingErrorId.error === 'object' ? missingErrorId.error.jobId : null, undefined, 'missing error jobId is not filled to permit new retry')
  const missingOutputs = sourceJobAsGateway({ ...publicJob, outputs: undefined as never })
  eq(missingOutputs.raw.outputCount, null, 'missing outputs stay unknown')
  const hidden = parseSourceError(422, { error: { ...publicError, message: publicError.message + ' skey_live_fixture_secret https://private.invalid/asset Authorization: Bearer private' } }, '', null)
  yes(!hidden.message.includes('skey_live_') && !hidden.message.includes('https://') && !hidden.message.includes('Bearer private'), 'new code uses existing secret and URL redaction')
  eq(readFailure('upstream_task_failed: ' + publicError.message).retry, 'never', 'display classification never opens an assistant retry loop')
  eq(readFailure('upstream_task_failed: ' + publicError.message).reason, 'source_upstream_task_failed', 'new code has a specific display classification')
  clean(); let freshCalls = 0
  const fromLatestRefund = await withMediaModelFallback('video', spec, opts, async s => {
    freshCalls++
    if (freshCalls > 1) return fake(s, {}, 'completed')
    const a = upstreamFailure(s)
    return { ...a, params: { ...a.params, sourceBillingState: 'reserved', sourceChargedPoints: null } }
  })
  eq(freshCalls, 2, 'persisted refund wins over stale returned object')
  eq(fromLatestRefund.status, 'completed', 'new-code safe failure continues within the same operation')
  clean(); freshCalls = 0
  const fromLatestReserved = await withMediaModelFallback('video', spec, opts, async s => {
    freshCalls++
    const a = upstreamFailure(s)
    artifacts.mergeParams(a.id, { sourceBillingState: 'reserved', sourceChargedPoints: null })
    return a
  })
  eq(freshCalls, 1, 'persisted unrefunded receipt wins over returned refund claim')
  eq(generationRetryReceipt(fromLatestReserved.params.generationRetry)?.stop, 'unsafe', 'latest stored billing controls safety')
  clean()
  for (const field of ['durationSeconds', 'resolution', 'aspectRatio', 'seed', 'webSearch', 'negativePrompt']) yes(!preservedSourceRequest('video', spec, { ...failure, params: { ...failure.params, [field]: 'changed' } }), 'no normalization drift: ' + field)
  yes(!preservedSourceRequest('video', { ...spec, refImages: ['i'] }, failure), 'cannot drop a reference')
  eq((await nextMediaModel('video', spec, new Set(['v0']), true))?.model, 'v1', 'exact candidate from live fixture')
  const seen: VideoSpec[] = []
  const completed = await withMediaModelFallback('video', spec, opts, async s => { seen.push(structuredClone(s)); return fake(s, {}, seen.length === 3 ? 'completed' : 'failed') })
  eq(completed.params.generationRetry && generationRetryReceipt(completed.params.generationRetry)?.stop, 'done', 'real wrapper completes')
  eq(seen.map(s => s.model), ['v0', 'v1', 'v2'], 'source candidates tried once')
  for (const s of seen) eq({ ...s, model: 'v0' }, spec, 'original inputs and explicit false/zero preserved')
  const receipt = generationRetryReceipt(completed.params.generationRetry)!
  eq(receipt.attempts?.length, 3, 'receipt records each attempt')
  eq(receipt.attempts?.[0]?.chargedPoints, 0, 'failed attempt billing retained')
  yes(receipt.attempts?.every(a => a.artifactId && a.jobId && a.model), 'independent artifact and job identities retained')
  for (const bypass of [
    { ...opts, dryRun: true },
    { ...opts, modelFallback: { ...opts.modelFallback!, kind: 'image' as const } },
    { ...opts, modelFallback: { ...opts.modelFallback!, nodeId: 'another-node' } },
  ]) {
    let calls = 0
    await withMediaModelFallback('video', spec, bypass, async (s, inner) => {
      calls++; eq(inner.modelFallback, undefined, 'bypassed wrapper clears inherited policy to prevent recursion')
      return fake(s)
    })
    eq(calls, 1, 'dry run and unrelated upstream execute once')
  }
  eq(await sourceFallbackQuote('video', spec), 3, 'exact source duration/resolution quote')
  eq(await sourceFallbackQuote('video', { ...spec, durationSeconds: 7 }), null, 'do not interpolate another duration')
  eq(await sourceFallbackQuote('video', { ...spec, resolution: '1080p' }), null, 'do not substitute another resolution quote')
  const d = await discover()
  yes(sourceModelSelectable(d.videoModels.find(m => m.id === 'v0')!), 'local failure cooldown does not disable manual selection')
  yes(recommendVideoModels(d.videoModels, { task: 'auto' }, { certified: true, cooldowns: automaticModelCooldowns('video', d.videoModels) }).exclusions.some(e => e.modelKey === 'v0' && e.reason === 'model-cooldown'), 'automatic recommendation excludes cooling model')
  clean(); let tries = 0
  const manual = await withMediaModelFallback('video', spec, { ...opts, modelFallback: { ...opts.modelFallback!, automatic: false } }, async s => { tries++; return fake(s) })
  eq(tries, 1, 'manual payment only authorizes original model'); eq(generationRetryReceipt(manual.params.generationRetry)?.stop, 'confirmation', 'manual switch needs new confirmation')
  clean(); balance = 0; tries = 0
  const noMoney = await withMediaModelFallback('video', spec, opts, async s => { tries++; return fake(s) })
  eq(tries, 1, 'source balance stops next order'); eq(generationRetryReceipt(noMoney.params.generationRetry)?.stop, 'budget', 'budget receipt')
  clean(); balance = 100; keyRemaining = 1
  const noBudget = await withMediaModelFallback('video', spec, opts, async s => fake(s))
  eq(generationRetryReceipt(noBudget.params.generationRetry)?.stop, 'budget', 'independent key budget checked')
  clean(); keyRemaining = null; tries = 0
  const noPriceModels = videos; videos = videos.map(m => ({ ...m, prices: { ...m.prices, durations: [] } })); resetDiscoveryCache()
  const noPrice = await withMediaModelFallback('video', spec, opts, async s => { tries++; return fake(s) })
  eq(tries, 1, 'missing exact price never triggers another order'); eq(generationRetryReceipt(noPrice.params.generationRetry)?.stop, 'budget', 'unknown price remains unknown')
  clean(); videos = noPriceModels; tries = 0
  const uncertain = await withMediaModelFallback('video', spec, opts, async s => { tries++; return fake(s, { sourceState: 'submission_unknown' }) })
  eq(tries, 1, 'submission unknown never resubmits'); eq(generationRetryReceipt(uncertain.params.generationRetry)?.stop, 'unsafe', 'uncertain receipt')
  clean(); catalogBroken = true; resetDiscoveryCache(); tries = 0
  const unreadable = await withMediaModelFallback('video', spec, opts, async s => { tries++; return fake(s) })
  eq(tries, 1, 'catalog failure never generates another job'); eq(generationRetryReceipt(unreadable.params.generationRetry)?.stop, 'catalog-unavailable', 'catalog failure distinct from no candidate')
  catalogBroken = false; clean()

  // Actual source producer + HTTP client + local idempotency ledger, all fetch intercepted.
  const beforeCredits = Number(db.prepare('SELECT COUNT(*) AS n FROM credit_ledger').get()!.n)
  const beforeCharges = Number(db.prepare('SELECT COUNT(*) AS n FROM agent_charges').get()!.n)
  posts.length = 0; const startPosts = postCount
  const actual = await produceVideo(spec, opts)
  eq(postCount - startPosts, 11, 'real producer bounded to 11 fake submissions')
  eq(generationRetryReceipt(actual.params.generationRetry)?.retries, 10, 'real producer reports 10 retries')
  eq(new Set(posts.map(p => p.key)).size, 11, 'each new model has an independent idempotency key')
  eq(new Set(posts.map(p => p.body.model)).size, 11, 'real source POSTs use unique exact models')
  const firstBody = { ...posts[0]!.body }; delete firstBody.model
  for (const p of posts) { const body = { ...p.body }; delete body.model; eq(body, firstBody, 'every supplier-facing source request keeps all fields') }
  const rows = db.prepare('SELECT * FROM source_jobs WHERE localRef IN (SELECT id FROM artifacts WHERE nodeId=?)').all(spec.nodeId!)
  eq(rows.length, 11, 'all real fake orders persist in source_jobs')
  eq(new Set((generationRetryReceipt(actual.params.generationRetry)?.attempts ?? []).map(a => a.requestId)).size, 11, 'request IDs retained for each attempt')
  eq(Number(db.prepare('SELECT COUNT(*) AS n FROM credit_ledger').get()!.n), beforeCredits, 'no local debit/refund ledger entries')
  eq(Number(db.prepare('SELECT COUNT(*) AS n FROM agent_charges').get()!.n), beforeCharges, 'no local assistant charges')
  const attempts = generationRetryReceipt(actual.params.generationRetry)?.attempts ?? []
  yes(attempts.every(a => a.createRequestId?.startsWith('req_create_') && a.queryRequestId?.startsWith('req_query_')), 'create and query response request IDs are stored separately')
  yes(attempts.every(a => a.createRequestId !== a.queryRequestId), 'query request IDs never overwrite create request IDs')
  const operationIds = attempts.map(a => (artifacts.get(a.artifactId)!.params.generationAttempt as { operationId: string }).operationId)
  eq(new Set(operationIds).size, 1, 'attempts share a durable operation identity')
  clean(); const directCount = postCount
  const direct = await produceVideo({ ...spec, nodeId: 'direct-single' }, { userId: user.sub })
  eq(postCount - directCount, 1, 'direct HTTP/MCP/CLI-style run remains single')
  eq(direct.params.generationRetry, undefined, 'direct run never silently enables fallback')
  clean(); sourceFailure = 'content_rejected'; const contentCount = postCount
  await produceVideo({ ...spec, nodeId: 'content-rejected' }, { ...opts, modelFallback: { ...opts.modelFallback!, nodeId: 'content-rejected' } })
  eq(postCount - contentCount, 1, 'actual moderation rejection never switches'); eq(modelCooldown('video', 'v0'), null, 'moderation does not cool a healthy service')
  clean(); postMode = 'not-submitted'
  const fullVideoCatalog = videos; videos = videos.slice(0, 2); resetDiscoveryCache()
  const notSubmittedPosts = postCount
  const refused = await produceVideo({ ...spec, nodeId: 'preflight-unavailable' }, { ...opts, modelFallback: { ...opts.modelFallback!, nodeId: 'preflight-unavailable' } })
  eq(postCount - notSubmittedPosts, 2, 'explicit source refusal before submission permits next compatible model')
  eq(generationRetryReceipt(refused.params.generationRetry)?.models, ['v0', 'v1'], 'preflight refusals retain bounded model attempts')
  yes(generationRetryReceipt(refused.params.generationRetry)?.attempts?.every(a => a.jobId === null), 'preflight refusals never invent accepted task identities')
  videos = fullVideoCatalog; postMode = 'accepted'
  clean(); sourceFailure = 'channel_unavailable'; let guardCalls = 0
  const beforeChanged = postCount
  let changedStop: unknown
  try {
    const changed = await produceVideo({ ...spec, nodeId: 'before-submit' }, { ...opts, modelFallback: { ...opts.modelFallback!, nodeId: 'before-submit', guard: () => ++guardCalls >= 4 ? 'changed' : 'ok' } })
    changedStop = generationRetryReceipt(changed.params.generationRetry)?.stop
  } catch (e) { if (!(e instanceof GenerationRetryStopped)) throw e; changedStop = e.receipt.stop }
  eq(postCount, beforeChanged, 'late context guard runs before source POST')
  eq(changedStop, 'changed', 'late context change keeps explicit stop reason')
  clean(); const pendingAbort = new AbortController(), pendingPosts = postCount
  state = 'running'; billing = 'reserved'
  const pending = await produceVideo({ ...spec, nodeId: 'pending-original' }, { ...opts, signal: pendingAbort.signal,
    modelFallback: { ...opts.modelFallback!, nodeId: 'pending-original' }, onEvent: e => { if (e.type === 'queued') pendingAbort.abort() } })
  eq(postCount - pendingPosts, 1, 'in-flight abort does not create another job')
  eq(generationRetryReceipt(pending.params.generationRetry)?.stop, 'pending', 'accepted job remains pending, not failed')
  artifacts.patch(pending.id, { status: 'failed' })
  await assert.rejects(produceVideo({ ...spec, nodeId: 'pending-original' }, { userId: user.sub }), /原请求尚未确认/); checks++
  eq(postCount - pendingPosts, 1, 'local failure cannot bypass unresolved source task')
  state = 'failed'; billing = 'refunded'; clean()
  const imageSchema = { aspectRatio: { options: [{ value: '16:9' }] }, imageSize: { options: [{ value: '2K' }] } }
  imageModels = ['i0', 'i1', 'i2'].map(id => ({ id, label: id, selectable: true, available: null, availability: { status: 'unknown' }, parameters: imageSchema, attachmentKinds: [], maxAttachments: 0,
    pointsPerRun: 2, pointsBySize: { '2K': 2 }, resultCount: 1 }))
  resetDiscoveryCache(); const imagePosts = postCount
  const image = await produceImage({ filmId: film.id, nodeId: 'image-fallback', model: 'i0', prompt: '原图片提示', aspectRatio: '16:9', quality: '2K', tag: '图片' },
    { userId: user.sub, modelFallback: { ...opts.modelFallback!, nodeId: 'image-fallback', kind: 'image' } })
  eq(postCount - imagePosts, 3, 'real source image producer uses only equivalent available models')
  eq(generationRetryReceipt(image.params.generationRetry)?.models, ['i0', 'i1', 'i2'], 'image model identities retained')
  const imageRequests = posts.slice(-3).map(p => ({ ...p.body, model: 'i0' }))
  eq(imageRequests[0], imageRequests[1], 'source image wire parameters unchanged'); eq(imageRequests[1], imageRequests[2], 'source image quality/ratio preserved')
  const imageSpec = { filmId: film.id, model: 'i2', prompt: '原图片提示', aspectRatio: '16:9', quality: '2K', tag: '图片' }
  yes(preservedSourceRequest('image', imageSpec, image), 'exact declared image requirements permit equivalent fallback')
  yes(!preservedSourceRequest('image', { ...imageSpec, aspectRatio: '9:16' }, image), 'image ratio normalization cannot grant new fallback authority')
  yes(!preservedSourceRequest('image', { ...imageSpec, quality: '4K' }, image), 'image resolution normalization stops further orders')
  clean(); successModel = 'i1'
  imageBytes = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=16x16', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'])
  const successNode = nodes.create(film.id, { type: 'image', name: '离线成功交付' })
  const successPosts = postCount
  const succeeded = await produceImage({ ...imageSpec, model: 'i0', nodeId: successNode.id },
    { userId: user.sub, modelFallback: { ...opts.modelFallback!, nodeId: successNode.id, kind: 'image' } })
  eq(postCount - successPosts, 2, 'actual source success immediately stops before a third model')
  eq(succeeded.status, 'completed', 'actual source output is validated and delivered')
  eq(readFileSync(join(dir, succeeded.path!)), imageBytes, 'received artifact bytes match mock source output')
  eq(generationRetryReceipt(succeeded.params.generationRetry)?.stop, 'done', 'actual completed producer carries final receipt')
  eq(generationRetryReceipt(succeeded.params.generationRetry)?.attempts?.map(a => a.chargedPoints), [0, 2], 'source actual costs retained for failed and successful attempts')
  eq(succeeded.points, 0, 'source success is not charged a second time locally')
  successModel = null
  clean(); sourceFailure = 'upstream_task_failed'; sourceRetryable = true; sourceRetryAction = 'switch_model'; successModel = 'i1'
  const newCodeNode = nodes.create(film.id, { type: 'image', name: '新协议失败后成功' })
  const newCodePosts = postCount
  const newCodeSuccess = await produceImage({ ...imageSpec, model: 'i0', nodeId: newCodeNode.id },
    { userId: user.sub, modelFallback: { ...opts.modelFallback!, nodeId: newCodeNode.id, kind: 'image' } })
  eq(postCount - newCodePosts, 2, 'new public code causes exactly one model switch before successful real-pipeline mock delivery')
  eq(newCodeSuccess.status, 'completed', 'new-code pipeline delivers and stops immediately')
  const newCodeReceipt = generationRetryReceipt(newCodeSuccess.params.generationRetry)!
  eq(newCodeReceipt.attempts?.map(a => a.chargedPoints), [0, 2], 'new-code failed and successful billing stay independent')
  eq(artifacts.get(newCodeReceipt.attempts![0]!.artifactId)!.params.sourceRetryAction, 'switch_model', 'new action persisted from task query')
  eq(artifacts.get(newCodeReceipt.attempts![0]!.artifactId)!.params.sourceRetryable, true, 'new explicit permission persisted')
  yes(modelCooldown('image', 'i0'), 'new-code failure cools the exact failed model')
  eq(readFileSync(join(dir, newCodeSuccess.path!)), imageBytes, 'new-code fallback output bytes verified')
  successModel = null
  for (const patch of [
    { retryable: false, action: 'switch_model' }, { retryable: true, action: 'contact_source' },
    { retryable: true, action: 'future_action' }, { retryable: true, action: undefined },
    { retryable: undefined, action: 'switch_model' },
  ]) {
    clean(); sourceRetryable = patch.retryable; sourceRetryAction = patch.action
    const node = nodes.create(film.id, { type: 'video', name: '新协议拒绝重试' })
    const count = postCount
    const denied = await produceVideo({ ...spec, nodeId: node.id }, { ...opts, modelFallback: { ...opts.modelFallback!, nodeId: node.id } })
    eq(postCount - count, 1, 'new-code permission/action missing or rejected never creates a second order: ' + JSON.stringify(patch))
    eq(generationRetryReceipt(denied.params.generationRetry)?.stop, 'unsafe', 'new-code explicit stop receipt')
  }
  sourceFailure = 'generation_failed'; sourceRetryable = true; sourceRetryAction = 'switch_model'; clean()
  const legacyNode = nodes.create(film.id, { type: 'video', name: '旧源站通用错误' })
  const legacyPosts = postCount
  const legacyFailure = await produceVideo({ ...spec, nodeId: legacyNode.id }, { ...opts, modelFallback: { ...opts.modelFallback!, nodeId: legacyNode.id } })
  eq(postCount - legacyPosts, 1, 'generic generation_failed never gains retry permission even with switch_model')
  eq(generationRetryReceipt(legacyFailure.params.generationRetry)?.stop, 'unsafe', 'legacy generic error keeps fail-closed stop')
  sourceFailure = 'upstream_task_failed'; clean()
  const racedNode = nodes.create(film.id, { type: 'video', name: '报价等待期间回执变化' })
  const racedPosts = postCount
  beforeSelfReply = () => {
    const row = db.prepare('SELECT id FROM artifacts WHERE nodeId=? AND jobId IS NOT NULL').get(racedNode.id)
    yes(row, 'original accepted task is persisted before quoting the next model')
    artifacts.mergeParams(String(row!.id), { sourceBillingState: 'reserved', sourceChargedPoints: null })
  }
  const raced = await produceVideo({ ...spec, nodeId: racedNode.id }, { ...opts, modelFallback: { ...opts.modelFallback!, nodeId: racedNode.id } })
  eq(postCount - racedPosts, 1, 'changed billing during quote/balance await blocks the next source POST')
  eq(generationRetryReceipt(raced.params.generationRetry)?.stop, 'unsafe', 'receipt changes at final submit check stop the operation')
  eq(Number(db.prepare('SELECT COUNT(*) AS n FROM source_jobs WHERE localRef IN (SELECT id FROM artifacts WHERE nodeId=?)').get(racedNode.id)!.n), 1, 'quote race does not create another source idempotency entry')
  sourceFailure = 'channel_unavailable'; sourceRetryable = undefined; sourceRetryAction = undefined
  const audioInput = { modes: { text: { prompt: { required: true, maxLength: 100 } } } }
  audioModels = ['a0', 'a1'].map(id => ({ id, label: id, selectable: true, available: null, availability: { status: 'unknown' }, billingType: 'fixed', fixedPoints: 2, modes: ['text'], maxPromptLength: 100 }))
  audioCaps = audioModels.map(m => ({ id: m.id, input: audioInput }))
  clean(); const audioPosts = postCount
  const audio = await produceAudio({ filmId: film.id, nodeId: 'audio-fallback', model: 'a0', mode: 'text', prompt: '原声音提示', tag: '声音' },
    { userId: user.sub, modelFallback: { ...opts.modelFallback!, nodeId: 'audio-fallback', kind: 'audio' } })
  eq(postCount - audioPosts, 2, 'real source audio producer uses equivalent input contract')
  eq(generationRetryReceipt(audio.params.generationRetry)?.models, ['a0', 'a1'], 'audio model identities retained')
  eq({ ...posts.at(-1)!.body, model: 'a0' }, posts.at(-2)!.body, 'audio mode and prompt unchanged')
  eq(await nextMediaModel('audio', { model: 'a0', prompt: 'p', voiceId: 'supplier-voice', tag: 'voice' }, new Set(['a0']), true), null, 'never reinterpret provider-specific voice across source models')
  clean(); sourceFailure = 'channel_unavailable'; postMode = 'unknown'; const unknownCount = postCount
  const lost = await produceVideo({ ...spec, nodeId: 'lost-response' }, { ...opts, modelFallback: { ...opts.modelFallback!, nodeId: 'lost-response' } })
  eq(postCount - unknownCount, 1, 'lost submission response never resubmits'); eq(generationRetryReceipt(lost.params.generationRetry)?.stop, 'unsafe', 'lost receipt is unsafe')
  postMode = 'accepted'; clean()
  const { agentGenerationPolicy } = await import('../src/domain/agent-generation-policy.ts')
  const session = agentSessions.create(user.sub, film.id, '离线换模')
  const n = nodes.create(film.id, { type: 'video', name: '用户视频卡', x: 0, y: 0, params: { model: 'v0', duration: 6 }, data: {} })
  const ctx = { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }) }
  const policy = agentGenerationPolicy(ctx, n)!
  eq(policy.guard(), 'ok', 'real card guard initially valid')
  process.env.POPX_SOURCE_SKEY = 'skey_offline_rotated_fixture'
  eq(policy.guard(), 'changed', 'connection rotation during dispatch cannot authorize a different account')
  process.env.POPX_SOURCE_SKEY = 'skey_offline_fallback_fixture'
  nodes.update(n.id, { params: { ...n.params, duration: 10 } })
  eq(policy.guard(), 'changed', 'card change stops fallback')
  // Exercise actual Agent tools, dispatcher, producer and source ledger together, without an LLM.
  videos = videos.slice(0, 2); clean()
  agentSessions.patch(session.id, { autoSpend: 1 }); session.autoSpend = 1
  const events: AgentEvent[] = []
  const agentCtx: AgentCtx = { ...ctx, emit: e => { events.push(e) }, uiLocale: 'en' }
  const cardParams = { model: 'v0', duration: 6, aspectRatio: '16:9', resolution: '720p', enableSound: 'off', promptMode: 'manual', prompt: '用户原提示词' }
  const single = nodes.create(film.id, { type: 'video', name: '单卡原名', params: cardParams })
  const tool = AGENT_TOOLS.find(t => t.name === 'run_node')!
  const singlePosts = postCount
  const singleOut = await tool.run({ nodeId: single.id }, agentCtx) as Record<string, unknown>
  eq(postCount - singlePosts, 2, 'real Agent single tool enables two compatible source attempts')
  eq(generationRetryReceipt(singleOut.generationRetry)?.models, ['v0', 'v1'], 'real Agent single tool preserves final receipt')
  eq(singleOut.状态, 'failed', 'actual terminal failure returned to Agent')
  yes(events.some(e => e.type === 'status' && String(e.message).includes('v0') && String(e.message).includes('v1') && String(e.message).includes('1/10')), 'real Agent emits translated switching progress')
  clean()
  const batchNode = nodes.create(film.id, { type: 'video', name: '批量卡原名', params: cardParams })
  const batchTool = AGENT_TOOLS.find(t => t.name === 'run_nodes')!
  const batchPosts = postCount
  const batchOut = await batchTool.run({ nodeIds: [batchNode.id], concurrency: 1 }, agentCtx) as { 每张: Record<string, unknown>[] }
  eq(postCount - batchPosts, 2, 'real Agent batch tool enables bounded source switching')
  eq(generationRetryReceipt(batchOut.每张[0]?.generationRetry)?.models, ['v0', 'v1'], 'real Agent batch keeps final receipt per card')
  clean()
  const emptyImage = nodes.create(film.id, { type: 'image', name: '待补齐上游', params: { model: 'i0', prompt: '原参考图', promptMode: 'manual', quality: '2K', aspectRatio: '16:9' } })
  const dependentVideo = nodes.create(film.id, { type: 'video', name: '等待参考图的视频', params: { ...cardParams, modeType: 'image2video' } })
  edges.create(film.id, { sourceId: emptyImage.id, targetId: dependentVideo.id })
  const upstreamPosts = postCount
  const upstreamOut = await tool.run({ nodeId: dependentVideo.id }, agentCtx) as Record<string, unknown>
  eq(upstreamOut.状态, 'failed', 'failed required upstream prevents downstream generation')
  eq(postCount - upstreamPosts, 0, 'missing required source references never trigger paid upstream work')
  yes(String(upstreamOut.说明).includes('参考素材还没有产物'), 'existing source reference preflight remains intact')
  eq(Number(db.prepare('SELECT COUNT(*) AS n FROM credit_ledger').get()!.n), beforeCredits, 'Agent fallback does not debit locally')
  eq(Number(db.prepare('SELECT COUNT(*) AS n FROM agent_charges').get()!.n), beforeCharges, 'Agent fallback does not add local assistant charges')
  yes(generationFailureMessage([{ tool: 'run_node', out: { 状态: 'failed', 说明: 'fixture unrecognized failure', 扣了: 0, generationRetry: receipt } }], new Map())?.includes('本轮已停止'), 'final backend receipt prevents LLM-driven retry round')
  yes(tool.description.includes('run'), 'actual Agent tool loaded without invoking a model')
  for (const locale of ['zh-CN', 'en'] as const) {
    const t = createServerT(locale), message = t('assistant:modelFallbackSwitch', { from: 'v0-原名', to: 'v1', retry: 1, max: 10 })
    yes(message.includes('v0-原名') && message.includes('v1') && message.includes('1/10'), 'translated progress preserves exact model identities: ' + locale)
    yes(!t('assistant:modelFallbackStop_confirmation').includes('assistant:'), 'stop translated: ' + locale)
    yes(t('errors:upstream_task_failed') !== 'errors:upstream_task_failed', 'new public code has a localized label: ' + locale)
  }
  const agentSource = readFileSync('src/domain/agent.ts', 'utf8')
  yes(agentSource.includes('finalizedGenerations.has(id)'), 'deterministic finalization guard present')
  yes(agentSource.includes('modelFallback: agentGenerationPolicy(ctx, n)'), 'single Agent run wired')
  yes(agentSource.includes('modelFallback: n ? agentGenerationPolicy(ctx, n)'), 'batch Agent run wired')
  console.log('PASS source bounded model fallback: ' + checks + ' assertions; ' + postCount + ' intercepted fake POSTs, ' + queryCount + ' mock queries, ' + selfCount + ' mock balance reads; zero real requests/listeners/local billing')
  db.close()
} finally {
  globalThis.fetch = oldFetch; Server.prototype.listen = oldListen; Socket.prototype.connect = oldConnect
  rmSync(dir, { recursive: true, force: true })
}
