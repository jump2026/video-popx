import { createServerT } from '../src/i18n/server.ts'
/** 离线假源站；没有监听端口、不加载 .env、不读取 ./data、不调用真实供应商。 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { runInNewContext as runVm } from 'node:vm'
const runInNewContext=(code:string,context:Record<string,any>,options?:Parameters<typeof runVm>[2])=>{context.window??={popT:createServerT('zh-CN'),popH:createServerT('zh-CN')};return runVm(code,context,options)}

const dir = mkdtempSync(join(tmpdir(), 'popxtv-catalog-sync-'))
for (const k of Object.keys(process.env)) if (/^(LLM_|POPX_|OIDC_|QWEN_|OPENGW_|BYTEPLUS_)/.test(k)) delete process.env[k]
const key = () => 'skey_live_' + randomBytes(8).toString('hex') + '_' + randomBytes(32).toString('base64url')
const firstKey = key(), secondKey = key()
Object.assign(process.env, { DATA_DIR: dir, POPX_SOURCE_SKEY: firstKey, POPX_SOURCE_BASE_URL: 'https://source.mock.invalid', POPX_LLM_CHANNEL: 'popxtv', POPX_MEDIA_CHANNEL: 'popxtv', LLM_MODEL: 'llm-a' })
const originalFetch = globalThis.fetch, originalNow = Date.now
const originalConsole = { ...console }, logs: string[] = []
for (const level of ['log', 'warn', 'error'] as const) console[level] = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
let now = originalNow(), version = '2026.10.30.1', feature = true, revision = 1, generationMode = 'cooldown', refreshMode = 'ok'
Date.now = () => now
const hits: { path: string; method: string; body: unknown }[] = []
const meta = () => ({ fetchedAt: now, revision: String(revision).padStart(20, 'a') })
let legacyVersion = false, capabilitiesFailed = false
const caps = () => ({ ...(legacyVersion ? { version } : { sourceVersion: version }), features: { catalogRefresh: feature, mediaUnverifiedSelection: true } })
const catalogs = () => ({
  images: { models: [{ id: 'image-a', label: 'Image ' + revision, selectable: true, available: null, declaredAvailable: true, availability: { status: 'unknown', reason: null, retryAt: null } }], sync: meta() },
  videos: { models: [{ id: 'video-a', label: 'Video ' + revision, available: false, declaredAvailable: true, availability: { status: 'temporarily_unavailable', reason: 'channel_unavailable', observedAt: now, retryAt: now + 300_000 }, modes: ['text'], capabilities: {} }], sync: meta() },
  audio: { models: [{ id: 'audio-a', label: 'Audio ' + revision, selectable: true, available: null, declaredAvailable: true, availability: { status: 'unknown', reason: null, retryAt: null }, modes: ['lyrics'] }], sync: meta() },
  imageOperations: { items: [], sync: meta() }, audioVoices: { items: [], sync: meta() }, audioCapabilities: { items: [], sync: meta() },
  llm: { data: [{ id: 'llm-a' }, { id: 'llm-b' }], defaults: { chat: 'llm-a' }, sync: { fetchedAt: null, revision: meta().revision } },
  llmPricing: { data: [{ model: 'llm-a', input: revision * 10, cached: 1, output: 20 }, { model: 'llm-b', input: 15, cached: 2, output: 30 }], unavailable: [] as string[], sync: meta() },
  capabilities: caps(),
})
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  assert.equal(url.origin, 'https://source.mock.invalid', '禁止访问假源站以外的地址')
  const auth = new Headers(init?.headers).get('authorization')
  assert.ok(auth === 'Bearer ' + process.env.POPX_SOURCE_SKEY, '后端私有连接鉴权')
  const path = url.pathname, method = init?.method ?? 'GET'
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
  hits.push({ path, method, body })
  const response = (value: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'x-request-id': 'req_mock', ...extra } })
  if (path === '/v1/catalog/refresh') {
    assert.equal(method, 'POST'); assert.deepEqual(body, {}, '固定空对象，无 force/provider/url')
    if (refreshMode === '429') return response({ error: { code: 'catalog_refresh_limited', message: 'mock', requestId: 'req_limited', retryAt: now + 70_000 } }, 429, { 'retry-after': '70' })
    if (refreshMode === 'bad') return response({ status: 'ok', catalogs: {} })
    const c: Record<string, unknown> = catalogs()
    const unavailable = refreshMode === 'partial' ? ['videos', 'audioVoices'] : refreshMode === 'price-failed' ? ['llmPricing'] : []
    for (const name of unavailable) delete c[name]
    if (refreshMode === 'partial') c.llmPricing = { ...catalogs().llmPricing, data: [catalogs().llmPricing.data[0]], unavailable: ['llm-b'] }
    return response({ status: unavailable.length ? 'partial' : 'ok', startedAt: now - 10, syncedAt: now, sourceVersion: version, revision: meta().revision, catalogs: c, unavailable,
      errors: unavailable.map(section => ({ section, code: 'catalog_sync_failed', message: 'unsafe ' + firstKey, requestId: 'req_partial' })), generationVerified: false })
  }
  if (path === '/v1/agent/capabilities') return capabilitiesFailed
    ? response({ error: { code: 'provider_unavailable', message: 'mock capabilities failure' } }, 502) : response(caps())
  if (path === '/v1/models') return response(catalogs().llm)
  if (path === '/api/pricing') return response(catalogs().llmPricing)
  const section = ({ '/v1/images/models': 'images', '/v1/videos/models': 'videos', '/v1/audio/models': 'audio', '/v1/images/operations': 'imageOperations', '/v1/audio/voices': 'audioVoices', '/v1/audio/capabilities': 'audioCapabilities' } as Record<string, keyof ReturnType<typeof catalogs>>)[path]
  if (section) return response(catalogs()[section])
  if (path === '/v1/videos/jobs') {
    if (generationMode === 'cooldown') return response({ error: { code: 'model_temporarily_unavailable', message: 'mock', submitted: false, retryable: true, retryAction: 'manual_retry', retryAt: now + 300_000 } }, 503, { 'retry-after': '300' })
    if (generationMode === 'known') return response({ error: { code: 'submission_unknown', message: 'mock', jobId: 'pj_known' } }, 503)
    return response({ error: { code: 'channel_unavailable', message: 'No available channel' } }, 500)
  }
  if (path === '/v1/jobs/pj_known') return response({ id: 'pj_known', kind: 'videos', model: 'video-a', state: 'submission_unknown', outputs: [], reservedPoints: 9, chargedPoints: null, billingState: 'reserved', error: { code: 'submission_unknown', message: '待核对', jobId: 'pj_known', requestId: 'req_query', retryable: false, retryAction: 'query_job' } })
  throw Error('未声明 mock 路由：' + path)
}
let db: typeof import('../src/db/index.ts') | undefined
let passed = 0
const check = async (fn: () => void | Promise<void>) => { await fn(); passed++ }
try {
  const snapshot = await import('../src/source/snapshot.ts')
  const client = await import('../src/source/client.ts')
  const sync = await import('../src/source/sync.ts')
  const gateway = await import('../src/gateway/client.ts')
  const llm = await import('../src/gateway/llm.ts')
  const media = await import('../src/source/media.ts')
  const ledger = await import('../src/source/jobs.ts')
  const { SourceError } = await import('../src/source/errors.ts')
  const { handleSourceApi } = await import('../src/api/source.ts')
  const { readFailure } = await import('../src/domain/failure.ts')
  db = await import('../src/db/index.ts')
  const api = async (method: string, body: unknown = {}) => {
    let value: unknown, status = 200
    const headers: Record<string, string> = {}
    const handled = await handleSourceApi({ req: { url: '/api/source/catalog', method } as IncomingMessage, res: { setHeader: (k: string, v: string) => { headers[k] = v } } as unknown as ServerResponse,
      readJson: async <T>() => body as T, json: (_res, data, code = 200) => { value = data; status = code } })
    assert(handled)
    return { value: value as Record<string, any>, status, headers }
  }
  legacyVersion = true
  await check(async () => assert.equal((await sync.sourceCatalogSyncStatus()).supported, true, '兼容旧版 version 字段'))
  legacyVersion = false
  const { parseSourceError } = await import('../src/source/errors.ts')
  for (const retryAction of ['contact_source', 'check_parameters']) {
    await check(() => {
      const e = parseSourceError(502, { error: { code: 'storage_provider_error', retryAction, providerCode: 'OPEN_STORAGE_UPLOAD_CONFIRM_MISMATCH', message: 'unsafe' } }, 'req_storage', null)
      assert.equal(e.extra.retryAction, retryAction)
      assert.equal(e.extra.providerCode, 'OPEN_STORAGE_UPLOAD_CONFIRM_MISMATCH')
      assert.equal(e.code, 'storage_provider_error')
      const job = media.sourceJobAsGateway({ id: 'pj_compat', kind: 'videos', model: 'video-a', state: 'failed', outputs: [], reservedPoints: 0, chargedPoints: 0, billingState: 'refunded', error: { code: 'provider_rejected', message: 'mock', retryAction } })
      assert.ok(job.error && typeof job.error === 'object')
      assert.equal(job.error.retryAction, retryAction)
    })
  }
  version = '2026.10.29.1'
  await check(async () => assert.equal((hits.filter(h => h.method === 'POST')).length, 0))
  const old = await api('GET'); await check(async () => assert.equal(old.value.supported, false))
  await check(async () => assert.equal((old.value.reason as string).includes('更新源站'), true))
  await check(async () => assert.equal((await api('POST')).status, 409))
  version = '2026.10.30.1'; feature = false; snapshot.resetSourceSnapshots()
  const noFeature = await api('GET'); await check(async () => assert.equal(noFeature.value.supported, false))
  feature = true; snapshot.resetSourceSnapshots()
  const supported = await api('GET'); await check(async () => assert.equal(supported.value.supported, true))
  const invalid = await api('POST', { force: true }); await check(async () => assert.equal(invalid.status, 400))
  const start = hits.length
  await Promise.all(Array.from({ length: 12 }, () => gateway.discover()))
  await check(async () => assert.equal(hits.slice(start).filter(h => h.path === '/v1/images/models').length, 1))
  await Promise.all(Array.from({ length: 12 }, () => gateway.discoverAudio()))
  await check(async () => assert.equal(hits.filter(h => h.path === '/v1/audio/models').length, 1))
  await llm.pricing('llm-a'); await llm.pricing('llm-b')
  revision = 2
  const full = await api('POST')
  await check(async () => assert.equal(full.status, 200)); await check(async () => assert.equal(full.value.refresh.status, 'ok'))
  await check(async () => assert.equal(full.value.generationVerified, false)); await check(async () => assert.equal(full.headers['cache-control'], 'no-store'))
  const afterSync = hits.length
  await check(async () => assert.equal((await gateway.discover()).imageModels[0]?.label, 'Image 2'))
  await check(async () => assert.equal((await gateway.discover()).imageModels[0]?.selectable, true))
  await check(async () => assert.equal((await gateway.discover()).imageModels[0]?.available, null))
  await check(async () => assert.equal((await llm.pricing('llm-a')).sourcePoints?.input, 20))
  await check(async () => assert.equal(hits.length, afterSync, '同步成功项直接供后端读取，不重新 GET 旧目录'))
  await check(async () => assert.equal((await gateway.discover()).videoModels[0]?.available, false))
  await check(async () => assert.equal((await gateway.discover()).videoModels[0]?.availability?.retryAt, now + 300_000))
  const limited = await api('POST'); await check(async () => assert.equal(limited.status, 429))
  await check(async () => assert.equal(hits.filter(h => h.path === '/v1/catalog/refresh').length, 1))
  now += 61_000; revision = 3; refreshMode = 'partial'
  const partial = await api('POST')
  await check(async () => assert.equal(partial.value.refresh.status, 'partial'))
  await check(async () => assert.equal(partial.value.sections.videos.stale, true))
  await check(async () => assert.equal(partial.value.sections.images.stale, false))
  await check(async () => assert.equal((await gateway.discover()).videoModels[0]?.label, 'Video 2'))
  await check(async () => assert.equal((await gateway.discover()).imageModels[0]?.label, 'Image 3'))
  await check(async () => assert.equal((await llm.pricing('llm-a')).sourcePoints?.input, 30))
  await assert.rejects(llm.pricing('llm-b'), /无法.*报价|无法为.*报价/); passed++
  await check(async () => assert.equal((await client.sourcePricing()).data instanceof Array, true))
  await check(async () => assert.equal(JSON.stringify(partial).includes(firstKey), false))
  await check(async () => assert.equal(partial.value.refresh.errors[0].requestId, 'req_partial'))
  const reload = await api('GET'); await check(async () => assert.equal(reload.value.sections.videos.stale, true))
  now += 61_000; refreshMode = 'price-failed'
  const priceFailed = await api('POST'); await check(async () => assert.equal(priceFailed.value.sections.llmPricing.stale, true))
  await assert.rejects(llm.pricing('llm-a'), /无法.*报价|无法为.*报价/); passed++
  now += 61_000; refreshMode = '429'
  const rate = await api('POST'); await check(async () => assert.equal(rate.status, 429))
  await check(async () => assert.equal(snapshot.sourceSnapshotStatus().sections.images?.stale, true, 'Remote refresh failure revokes previously permitted media snapshots'))
  await check(async () => assert.equal(rate.value.error.code, 'catalog_refresh_limited'))
  await check(async () => assert.equal(rate.value.error.retryAt, now + 70_000)); await check(async () => assert.equal(rate.headers['retry-after'], '70'))
  await check(async () => assert.equal((await api('GET')).value.retryAt, now + 70_000))
  now += 71_000; refreshMode = 'bad'
  const malformed = await api('POST'); await check(async () => assert.equal(malformed.status, 502))
  await check(async () => assert.equal(snapshot.sourceSnapshotStatus().refresh?.revision, String(3).padStart(20, 'a')))
  db.users.upsert({ sub: 'mock:member', username: 'mock', name: 'Mock', picture: '' }, 'mock:owner')
  const film = db.films.create({ title: 'Catalog mock', ownerSub: 'mock:member' })
  const node = db.nodes.create(film.id, { type: 'video', name: 'No paid calls' })
  const pipeline = await import('../src/pipeline/generate.ts')
  const produce = () => pipeline.produceVideo({ nodeId: node.id, filmId: film.id, model: 'video-a', prompt: 'mock', aspectRatio: '1:1', resolution: '720p', durationSeconds: 10, wantAudio: null, tier: 'draft', tag: 'mock' }, { userId: 'mock:member' })
  const before = hits.filter(h => h.path.endsWith('/jobs')).length
  const rejected = await produce()
  await check(async () => assert.equal(rejected.params.submission && (rejected.params.submission as { stage: string }).stage, 'rejected'))
  await check(async () => assert.equal(rejected.params.sourceSubmitted, false)); await check(async () => assert.equal(rejected.params.sourceRetryAction, 'manual_retry'))
  await check(async () => assert.equal(readFailure(rejected.error).retry, 'never'))
  await check(async () => assert.equal(hits.filter(h => h.path.endsWith('/jobs')).length, before + 1))
  await check(async () => assert.equal(ledger.unresolvedMediaRequest(node.id), null))
  const unusedKey = ledger.keyForLocalRef('mock:member', rejected.id)
  await assert.rejects(ledger.resumeMediaJob('mock:member', rejected.id), e => e instanceof SourceError && e.extra.submitted === false); passed++
  await check(async () => assert.equal(ledger.keyForLocalRef('mock:member', rejected.id), unusedKey, '用户手动续接未提交请求保留原幂等键'))
  generationMode = 'unknown'
  const uncertain = await produce()
  await check(async () => assert.equal((uncertain.params.submission as { stage: string }).stage, 'uncertain'))
  await check(async () => assert.equal(ledger.unresolvedMediaRequest(node.id), uncertain.id))
  await check(async () => assert.equal(hits.filter(h => h.path.endsWith('/jobs')).length, before + 3))
  generationMode = 'known'
  const known = await media.withSourceMediaContext('mock:member', 'known-job', () => gateway.createVideoJob({ model: 'video-a', prompt: 'mock', durationSeconds: 10 }))
  await check(async () => assert.equal(known.id, 'pj_known')); await check(async () => assert.equal(known.stage, 'submission_unknown'))
  await check(async () => assert.equal(known.billing?.reservedPoints, 9, '已知任务只查原回执，不伪造预留为零'))
  const createCount = hits.filter(h => h.path.endsWith('/jobs')).length
  await ledger.resumeMediaJob('mock:member', 'known-job')
  await check(async () => assert.equal(hits.filter(h => h.path.endsWith('/jobs')).length, createCount, '有任务号后恢复只能 GET 原任务'))
  const safe = media.sourceJobAsGateway({ id: 'pj_failed', kind: 'videos', model: 'video-a', state: 'failed', reservedPoints: 9, chargedPoints: null, billingState: 'reserved', outputs: [],
    error: { code: 'channel_unavailable', message: 'mock ' + firstKey + ' Authorization: secret https://private.invalid/x', jobId: 'pj_failed', requestId: 'req_failed', retryable: true, retryAction: 'manual_retry' } })
  const error = typeof safe.error === 'object' ? safe.error : undefined
  await check(async () => assert.equal(error?.jobId, 'pj_failed')); await check(async () => assert.equal(error?.requestId, 'req_failed'))
  await check(async () => assert.equal(error?.retryAction, 'manual_retry')); await check(async () => assert.equal(error?.message?.includes('已退回'), false))
  await check(async () => assert.equal(JSON.stringify(safe).includes(firstKey), false)); await check(async () => assert.equal(JSON.stringify(safe).includes('secret'), false))
  await check(async () => assert.equal(snapshot.sourceSnapshotStatus().sections.videos?.stale, true, '渠道故障回执使旧可用目录过期'))
  const observedVersion = snapshot.sourceSnapshotStatus().cacheVersion
  snapshot.invalidateSourceAvailability('videos', 'pj_failed')
  await check(async () => assert.equal(snapshot.sourceSnapshotStatus().cacheVersion, observedVersion, '同一故障回执不能反复冲掉目录缓存'))
  const unknown = media.sourceJobAsGateway({ id: 'pj_known', kind: 'videos', model: 'video-a', state: 'submission_unknown', reservedPoints: 9, chargedPoints: null, billingState: 'reserved', outputs: [], error: { code: 'submission_unknown', message: '待核对', requestId: 'req_query', retryAction: 'query_job' } })
  await check(async () => assert.equal(unknown.status, 'running')); await check(async () => assert.equal(unknown.billing?.reservedPoints, 9))
  // 在途旧连接响应不能在切换后复活。
  snapshot.resetSourceSnapshots()
  let release!: (v: unknown) => void
  const inFlight = snapshot.readSourceSnapshot('images', () => new Promise(resolve => { release = resolve }))
  process.env.POPX_SOURCE_SKEY = secondKey
  await client.sourceModels('images')
  release({ models: [{ id: 'old-account' }] })
  await assert.rejects(inFlight, e => e instanceof SourceError && e.status === 409); passed++
  await check(async () => assert.equal(((await client.sourceModels('images')) as { models: { id: string }[] }).models[0]?.id, 'image-a'))
  // 刷新期间的旧响应只能读到已发布的新快照。
  snapshot.resetSourceSnapshots()
  const delayed = snapshot.readSourceSnapshot('images', () => new Promise(resolve => { release = resolve }))
  snapshot.publishSourceRefresh({ status: 'ok', catalogs: catalogs(), unavailable: [], revision: meta().revision, syncedAt: now }, snapshot.sourceIdentity())
  release({ models: [{ id: 'old-refresh' }] })
  await check(async () => assert.equal(((await delayed) as { models: { id: string }[] }).models[0]?.id, 'image-a'))
  // 页面函数用 VM 验证，不启动服务。倒计时只允许目录 GET，保留旧卡片与任务。
  const canvas = readFileSync(new URL('../src/web/canvas.ts', import.meta.url), 'utf8')
  const fn = canvas.slice(canvas.indexOf('function sourceModelConfirmed('), canvas.indexOf('async function invalidateSourceCatalogUi('))
  const context: Record<string, any> = { window:{popT:createServerT('zh-CN'),popH:createServerT('zh-CN')},Date, specs: { generationChannel: 'popxtv' }, m: { available: false, availability: { retryAt: now + 300_000 } } }
  runInNewContext(fn + '\nresult = sourceModelWhy(m)', context)
  await check(async () => assert.match(context.result, /不自动重试生成/))
  // GET 读取失败也能改变 stale 状态，即使刷新版本未变，已打开画布仍须撤销旧许可。
  const cleanCatalog = { cacheVersion: 1, sections: { images: { stale: false } } }
  const staleCatalog = { cacheVersion: 1, sections: { images: { stale: true } } }
  await check(async () => assert.notEqual(context.sourceCatalogToken(cleanCatalog), context.sourceCatalogToken(staleCatalog)))
  const pollCalls: string[] = []
  Object.assign(context, { specs: { sourceCatalog: cleanCatalog }, document: { hidden: false }, sourceCatalogCheckBusy: false,
    api: async (path: string) => { pollCalls.push(path); return { sourceCatalog: staleCatalog } },
    invalidateSourceCatalogUi: async () => { pollCalls.push('invalidate') } })
  const poll = canvas.slice(canvas.indexOf('async function checkSourceCatalogUi('), canvas.indexOf("window.addEventListener('storage'"))
  runInNewContext(poll, context)
  await context.checkSourceCatalogUi()
  await check(async () => assert.deepEqual(pollCalls, ['/ai/capabilities', 'invalidate']))
  await check(async () => assert.equal(context.sourceCatalogCheckBusy, false))
  const page = readFileSync(new URL('../src/web/page.ts', import.meta.url), 'utf8')
  await check(async () => assert.ok(page.includes("path !== '/source/catalog'"), '同步 POST 不能走浏览器通用重试'))
  await check(async () => assert.ok(canvas.includes("m.available === false ? ' disabled'")))
  // 管理页实际渲染函数：旧协议禁用、partial 旧快照和 429 倒计时。
  const pane = page.slice(page.indexOf('function srcCatalogPane()'), page.indexOf('window.srcSyncCatalog ='))
  const ui: Record<string, any> = { window:{popT:createServerT('zh-CN'),popH:createServerT('zh-CN')},Date, keyBusy: '', srcCatalogError: '', srcCatalog: old.value, keyWhen: (n: number) => String(n), esc: (s: unknown) => String(s), keyRow: (a: string, b: string) => '<div>' + a + b + '</div>' }
  runInNewContext(pane + '\nhtml = srcCatalogPane()', ui)
  await check(async () => assert.match(ui.html, /disabled/)); await check(async () => assert.match(ui.html, /更新源站/))
  ui.srcCatalog = partial.value
  runInNewContext('html = srcCatalogPane()', ui)
  await check(async () => assert.match(ui.html, /部分同步完成/)); await check(async () => assert.match(ui.html, /过期.*videos/))
  await check(async () => assert.match(ui.html, /req_partial/)); await check(async () => assert.match(ui.html, /不代表真实生成/))
  ui.srcCatalog = { ...full.value, retryAt: now + 30_000 }
  runInNewContext('html = srcCatalogPane()', ui)
  await check(async () => assert.match(ui.html, /等待 30 秒/)); await check(async () => assert.match(ui.html, /disabled/))
  // 执行真实手动刷新处理器：成功、partial、429 失败均撤销页面缓存并通知其它标签页。
  const manualRefresh = page.slice(page.indexOf('window.srcSyncCatalog ='), page.indexOf('const KEY_SRC ='))
  for (const result of ['ok', 'partial', 'failed']) {
    const calls: string[] = []
    const manual: Record<string, any> = {
      window: {}, Date, keyBusy: '', srcCatalogError: '', srcCatalog: { supported: true, retryAt: null },
      renderMembers: () => {}, srcCatalogCountdown: () => {}, toast: (message: string) => calls.push(message),
      keyJson: (method: string, body: unknown) => ({ method, body }),
      api: async (path: string, init: { method: string; body: unknown }) => {
        assert.equal(path, '/source/catalog'); assert.equal(init.method, 'POST'); assert.equal(JSON.stringify(init.body), '{}')
        calls.push('POST')
        if (result === 'failed') throw Object.assign(new Error('mock catalog refresh failed'), { retryAt: now + 60_000 })
        return { supported: true, refresh: { status: result } }
      },
      invalidateSourceCatalogUi: async () => { calls.push('invalidate') },
      localStorage: { setItem: (key: string) => calls.push(key) },
    }
    runInNewContext(manualRefresh, manual)
    await manual.window.srcSyncCatalog()
    await check(async () => assert.equal(calls.filter(c => c === 'POST').length, 1, result + ' must not auto-retry'))
    await check(async () => assert.ok(calls.includes('invalidate') && calls.includes('popxtv-source-catalog'), result + ' must invalidate this page and other tabs'))
    await check(async () => assert.equal(manual.keyBusy, ''))
    if (result === 'failed') {
      await check(async () => assert.equal(manual.srcCatalogError, 'mock catalog refresh failed'))
      await check(async () => assert.equal(manual.srcCatalog.retryAt, now + 60_000))
    }
  }
  // 执行真实缓存失效和 loadSpecs：卡片/旧型号/任务号不变；冷却到期仅重读目录。
  const timers: (() => void)[] = [], uiCalls: string[] = []
  const state: Record<string, any> = { Date, Math, Object, Promise, sourceCatalogUiEpoch: 0, specsFlight: null, specs: {}, sourceCooldownTimer: null,
    QUOTES: { old: 9 }, QASK: {}, QTIMER: 1, modelData: {}, agentData: {}, enhanceCatalog: {}, agtS: { rate: { input: 1 } }, agtDlgAuto: true, filmId: 'mock-film',
    cards: [{ model: 'old-selected', jobId: 'pj_history' }],
    qWake: () => {}, clearTimeout: () => {}, setTimeout: (fn: () => void) => { timers.push(fn); return timers.length }, toast: () => {}, mascotColorSync: () => {}, redrawGbar: () => {},
    api: async (path: string) => { uiCalls.push(path); return { sourceCatalog: partial.value, videoModels: [{ id: 'video-a', available: false, availability: { retryAt: now + 300_000 } }], prefs: { auto: false } } },
  }
  const invalidate = canvas.slice(canvas.indexOf('async function invalidateSourceCatalogUi('), canvas.indexOf('async function checkSourceCatalogUi('))
  const loader = canvas.slice(canvas.indexOf('async function loadSpecs()'), canvas.indexOf('/** 服务端坐标同步到本地。'))
  runInNewContext(invalidate + '\n' + loader, state)
  await state.invalidateSourceCatalogUi()
  await check(async () => assert.equal(state.specs.videoModels[0].available, false))
  await check(async () => assert.equal(state.cards[0].model, 'old-selected')); await check(async () => assert.equal(state.cards[0].jobId, 'pj_history'))
  await check(async () => assert.equal(state.agtDlgAuto, true, '刷新不能覆盖用户的自动生成偏好'))
  await check(async () => assert.equal(state.agtS.rate, null)); await check(async () => assert.equal(Object.keys(state.QUOTES).length, 0))
  assert(timers.length); await timers[0]!()
  await check(async () => assert.equal(uiCalls.length, 2, '一次失效加载和一次冷却到期读取'))
  await check(async () => assert.ok(uiCalls.every(path => path === '/node-specs')))
  // 429 GET 冷却也作用于冷缓存并发；Retry-After 内不会反复敲目录。
  snapshot.resetSourceSnapshots()
  let getAttempts = 0
  const limitedLoad = () => { getAttempts++; return Promise.reject(new SourceError('rate_limited', 429, 'mock', '', {}, 45)) }
  const failures = await Promise.allSettled(Array.from({ length: 12 }, () => snapshot.readSourceSnapshot('images', limitedLoad)))
  await check(async () => assert.equal(failures.filter(r => r.status === 'rejected').length, 12))
  await assert.rejects(snapshot.readSourceSnapshot('images', limitedLoad)); passed++
  await check(async () => assert.equal(getAttempts, 1))
  snapshot.resetSourceSnapshots()
  const coldPartial: Record<string, unknown> = catalogs()
  for (const name of ['images', 'imageOperations', 'audioVoices']) delete coldPartial[name]
  snapshot.publishSourceRefresh({ status: 'partial', catalogs: coldPartial, unavailable: ['images', 'imageOperations', 'audioVoices'], revision: meta().revision, syncedAt: now }, snapshot.sourceIdentity())
  const remaining = await gateway.discover(), remainingAudio = await gateway.discoverAudio()
  await check(async () => assert.equal(remaining.imageModels.length, 0))
  await check(async () => assert.equal(remaining.videoModels.length, 1, '无图片快照或图片操作失败不能拖空视频成功项'))
  await check(async () => assert.equal(remainingAudio.models.length, 1, '无音色旧快照不能拖空音频成功项'))
  await check(async () => assert.equal(snapshot.sourceSnapshotStatus().sections.audioVoices?.stale, true))
  // 刷新前的能力读取失败也撤销旧许可，不能因尚未发送 POST 就保留旧可选项。
  now += 400_000; version = '2026.10.30.3'; snapshot.resetSourceSnapshots()
  await gateway.discover(); await gateway.discoverAudio()
  const postsBeforeCapabilitiesFailure = hits.filter(h => h.path === '/v1/catalog/refresh').length
  capabilitiesFailed = true
  await check(async () => assert.equal((await api('POST')).status, 502))
  for (const section of ['images', 'videos', 'audio'] as const) {
    await check(async () => assert.equal(snapshot.sourceSnapshotStatus().sections[section]?.stale, true, section + ' permission revoked after capabilities failure'))
  }
  await check(async () => assert.equal(hits.filter(h => h.path === '/v1/catalog/refresh').length, postsBeforeCapabilitiesFailure))
  capabilitiesFailed = false
  const readsBeforeRecovery = hits.filter(h => h.path === '/v1/images/models').length
  await check(async () => assert.equal((await gateway.discover()).imageModels[0]?.selectable, true))
  await check(async () => assert.equal(hits.filter(h => h.path === '/v1/images/models').length, readsBeforeRecovery + 1, 'Only a fresh successful read restores selection'))
  await check(async () => assert.ok(!logs.join('\n').includes(firstKey) && !logs.join('\n').includes(secondKey), '日志不得泄露完整 skey'))
  originalConsole.log('PASS source catalog sync: ' + passed + ' checks (offline mocks; no application listener, real source or paid requests)')
} finally {
  globalThis.fetch = originalFetch; Date.now = originalNow
  for (const level of ['log', 'warn', 'error'] as const) console[level] = originalConsole[level]
  db?.db.close(); rmSync(dir, { recursive: true, force: true })
}
