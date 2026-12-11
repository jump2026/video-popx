import { createServerT } from '../src/i18n/server.ts'
/** Actual list_models against an in-memory source; no listener, .env or real data. */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext as runVm } from 'node:vm'
const runInNewContext=(code:string,context:Record<string,any>,options?:Parameters<typeof runVm>[2])=>{context.window??={popT:createServerT('zh-CN'),popH:createServerT('zh-CN')};return runVm(code,context,options)}

const dir = mkdtempSync(join(tmpdir(), 'popxtv-agent-media-catalog-'))
for (const name of Object.keys(process.env)) {
  if (/^(LLM_|POPX_|OIDC_|QWEN_|OPENGW_|BYTEPLUS_|AGENT_COMPACT_MODEL_CATALOG$)/.test(name)) delete process.env[name]
}
const key = 'skey_live_' + randomBytes(8).toString('hex') + '_' + randomBytes(32).toString('base64url')
Object.assign(process.env, {
  DATA_DIR: dir, POPX_SOURCE_SKEY: key, POPX_SOURCE_BASE_URL: 'https://agent-catalog.mock.invalid',
  POPX_LLM_CHANNEL: 'popxtv', POPX_MEDIA_CHANNEL: 'popxtv',
})
const observedAt = Date.now() - 1000, retryAt = observedAt + 300_000
const cooling = { available: false, declaredAvailable: true,
  availability: { status: 'temporarily_unavailable', reason: 'channel_unavailable', observedAt, retryAt } }
const unknown = { available: null, declaredAvailable: true,
  availability: { status: 'unknown' as const, reason: null, observedAt: null, retryAt: null } }
const verifiedAt = Date.now() - 1000, validUntil = Date.now() + 300_000
const confirmed = { available: true, declaredAvailable: true,
  availability: { status: 'available', reason: null, observedAt: null, retryAt: null, verifiedAt, validUntil } }
const limits = { images: 4, videos: 2, audios: 1, audioOnly: false, timedMax: 16, timedTotal: 24,
  audioFormats: ['mp3', 'wav'], sources: ['源站公开限制；不依据同名供应商推断。'.repeat(24)] }
const videoParameters = { resolution: { type: 'select', options: [{ value: '768p', label: '768P' }] },
  generateAudio: { type: 'boolean', default: false }, numInferenceSteps: { min: 4, max: 48 } }
const fixtures: Record<string, unknown> = {
  '/v1/images/models': { default: 'source-image-unknown', models: [
    { id: 'source-image-cold', label: 'Image cold', ...cooling, pointsPerRun: 3, priceLabel: '源站图片客户价',
      attachmentKinds: ['image'], maxAttachments: 4, limits, parameters: { aspectRatio: { type: 'select', options: [{ value: '16:9', label: '16:9' }] } } },
    { id: 'source-image-unknown', label: 'Image unknown', ...unknown, attachmentKinds: [], limits, parameters: {} },
    { id: 'source-image-disabled', label: 'Image disabled', available: false, declaredAvailable: false, attachmentKinds: [], parameters: {} },
    { id: 'source-image-legacy', available: true, attachmentKinds: [], parameters: {} },
    { id: 'source-image-expired', ...confirmed, availability: { ...confirmed.availability, validUntil: verifiedAt }, attachmentKinds: [], parameters: {} },
    { id: 'source-image-invalid', ...confirmed, availability: { ...confirmed.availability, validUntil: 'invalid' }, attachmentKinds: [], parameters: {} },
  ] },
  '/v1/videos/models': { models: [
    { id: 'seedance-2-0-channel-i', label: 'Video cold', ...cooling, priceLabel: '源站客户价按当前参数结算',
      pointRate: 4.5, billingType: 'per_second', pointsFor5s: 22.5,
      pointRates: { withoutVideoInput: { '768p': 4.5 }, withVideoInput: { '768p': 3 } },
      fixedPointRates: { withoutVideoInput: { '768p': 25 } },
      modes: ['text', 'references'], durations: [6, 12], resolutions: ['768p'], aspectRatios: ['16:9', '9:16'],
      maxReferenceImages: 4, maxReferenceVideos: 2, maxReferenceAudios: 1,
      inferenceSteps: [4, 8, 16], loraVariants: [{ id: 'source-lora', label: 'Source LoRA', resolution: '768p', resolutions: ['768p'] }],
      capabilities: { generateAudio: true }, parameters: videoParameters, limits },
    { id: 'MiniMax-H3', label: 'Video unknown', ...unknown, modes: ['references'], durations: [8, 12],
      resolutions: ['768p'], aspectRatios: ['16:9'], capabilities: { nativeAudio: true }, parameters: {}, limits },
  ] },
  '/v1/audio/models': { default: 'source-audio-unknown', models: [
    { id: 'source-audio-cold', label: 'Audio cold', ...cooling, modes: ['lyrics'], billingType: 'fixed',
      fixedPoints: 11, priceLabel: '11 点/次', parameters: { mode: { enum: ['lyrics'] } } },
    { id: 'source-audio-unknown', label: 'Audio unknown', ...unknown, modes: ['lyrics'], parameters: {} },
  ] },
  '/v1/images/operations': { items: [] }, '/v1/audio/voices': { items: [] },
  '/v1/audio/capabilities': { items: [] },
}
const nativeFetch = globalThis.fetch, nativeConsole = { log: console.log, warn: console.warn, error: console.error }
const logs: string[] = [], requests: string[] = []
const limitedDirectories = new Set<string>()
const failedDirectories = new Set<string>()
for (const level of ['log', 'warn', 'error'] as const) console[level] = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  assert.equal(url.origin, 'https://agent-catalog.mock.invalid', 'No provider/custom network fallback')
  assert.equal(init?.method ?? 'GET', 'GET', 'Catalog reads must never create, retry or change a task')
  assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + key)
  assert.ok(Object.hasOwn(fixtures, url.pathname), 'Only explicitly mocked source directory paths are allowed')
  requests.push(url.pathname)
  if (failedDirectories.has(url.pathname)) return Response.json({ error: { code: 'provider_unavailable', message: 'mock' } }, { status: 502 })
  if (limitedDirectories.has(url.pathname)) return Response.json({ error: { code: 'catalog_refresh_limited', message: 'mock' } }, { status: 429, headers: { 'retry-after': '60' } })
  return Response.json(fixtures[url.pathname])
}
let data: typeof import('../src/db/index.ts') | undefined
let passed = 0
const check = (fn: () => void) => { fn(); passed++ }
function expand(input: Record<string, any>) {
  const result = structuredClone(input)
  for (const kind of ['image', 'video']) {
    for (const model of result[kind] ?? []) {
      const ref = model.输入限制?.引用
      if (ref) {
        assert.ok(Object.hasOwn(result.共用输入限制, ref))
        model.输入限制 = result.共用输入限制[ref]
      }
    }
  }
  delete result.共用输入限制
  delete result.限制读取说明
  return result
}
try {
  const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
  data = await import('../src/db/index.ts')
  const { users, films, agentSessions, modelPrefs } = data
  const user = users.upsert({ sub: 'agent-media-catalog-check', username: 'agent-media-catalog-check', name: '离线目录验证', picture: '' }, '')
  const film = films.create({ title: '离线目录验证', ownerSub: user.sub, imageModel: 'source-image-cold',
    draftVideoModel: 'seedance-2-0-channel-i', finalVideoModel: 'MiniMax-H3' })
  modelPrefs.patch('video', 'MiniMax-H3', { sort: 0, nickname: '本地昵称', defaultSlot: 'draft' })
  modelPrefs.patch('video', 'seedance-2-0-channel-i', { sort: 99 })
  modelPrefs.patch('audio', 'source-audio-cold', { defaultSlot: 'audio' })
  const session = agentSessions.create(user.sub, film.id, '离线目录验证')
  const ctx = { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }) }
  const tool = AGENT_TOOLS.find(t => t.name === 'list_models')!
  const originalFilm = JSON.stringify(films.get(film.id))
  const gateway = await import('../src/gateway/client.ts')
  const { decorate } = await import('../src/domain/models.ts')
  const { sourceModelConfirmed, sourceModelSelectable, selectableMediaModel, nextSourceModelCheck } = await import('../src/gateway/availability.ts')
  const { modelCatalogSelection } = await import('../src/domain/agent-model-catalog.ts')
  const unconfirmed = await tool.run({ kind: 'all' }, ctx) as Record<string, any>
  for (const kind of ['image', 'video', 'audio']) check(() => assert.deepEqual(unconfirmed[kind], [], 'Unknown/cooling models must not appear in new selections'))
  check(() => assert.match(unconfirmed.目录说明, /暂无可选择的模型/))
  const diagnostic = decorate('image', (await gateway.discover()).imageModels, { withUnavailable: true })
  check(() => assert.equal(diagnostic[0]?.available, false))
  check(() => assert.equal(diagnostic[1]?.available, null, 'Full diagnostic catalog retains unknown state'))
  check(() => assert.equal(diagnostic[2]?.declaredAvailable, false))
  const { auditCatalog } = await import('../src/gateway/catalog.ts')
  const audit = await auditCatalog()
  check(() => assert.deepEqual(audit.loud, [], 'Source metadata, false/unknown states and source Seedance models must not trigger direct-provider audit warnings'))
  check(() => assert.equal(audit.counts.video, 2, 'Audit still inspects the full diagnostic directory'))
  for (const id of ['source-image-legacy', 'source-image-expired', 'source-image-invalid']) check(() => assert.equal(diagnostic.find(m => m.id === id)?.available, null, 'Raw source true without valid evidence must normalize to unknown'))
  const initialMedia = await gateway.discover(), initialAudio = await gateway.discoverAudio()
  check(() => assert.equal(initialMedia.imageModelDefault, undefined, 'Unknown default is not auto-replaced'))
  check(() => assert.equal(initialAudio.modelDefault, undefined))
  const { checkModels, portraitModel } = await import('../src/gateway/params.ts')
  const blockedSelection = await checkModels({ imageModel: 'source-image-unknown' })
  check(() => assert.ok('error' in blockedSelection && blockedSelection.error, 'New project defaults cannot select an unconfirmed model'))
  const noPortrait = await portraitModel('unsafe-fallback')
  check(() => assert.equal(noPortrait, '', 'Portrait auto-selection cannot fall back to an unconfirmed model'))
  for (const kind of ['images', 'videos', 'audio']) {
    const catalog = fixtures['/v1/' + kind + '/models'] as { models: Record<string, any>[] }
    catalog.models.push(...catalog.models.slice(0, 2).map(m => ({ ...m, ...confirmed, id: m.id + '-ready' })))
  }
  modelPrefs.patch('video', 'MiniMax-H3-ready', { sort: 0, nickname: '已确认模型昵称' })
  modelPrefs.patch('video', 'seedance-2-0-channel-i-ready', { sort: 99 })
  gateway.resetDiscoveryCache()
  const originalFixtures = JSON.stringify(fixtures)
  process.env.AGENT_COMPACT_MODEL_CATALOG = '0'
  const full = JSON.parse(JSON.stringify(await tool.run({ kind: 'all' }, ctx))) as Record<string, any>
  delete process.env.AGENT_COMPACT_MODEL_CATALOG
  const compact = JSON.parse(JSON.stringify(await tool.run({ kind: 'all' }, ctx))) as Record<string, any>
  check(() => assert.ok(compact.共用输入限制, 'Actual source tool output must exercise limit compression'))
  check(() => assert.deepEqual(expand(compact), full, 'Compression must retain availability, prices, legal values, defaults and IDs'))
  for (const kind of ['image', 'video', 'audio']) {
    const first = full[kind][0], current = full[kind][1]
    check(() => assert.equal(full[kind].length, 2, kind + ' only the two confirmed models are selectable'))
    check(() => assert.equal(first.可用, true))
    check(() => assert.equal(first.声明可用, true))
    check(() => assert.equal(current.可用, true))
    check(() => assert.deepEqual(current.可用性, { 状态: 'available', 原因: null, 观察时间: null, 重试时间: null, 确认时间: verifiedAt, 有效期至: validUntil }))
    check(() => assert.match(current.源站价格说明, /未提供.*不能视为免费/))
  }
  check(() => assert.equal(full.image[1].每次点数, null, 'Missing image price is not zero'))
  check(() => assert.equal(full.video[1].每秒点数, null, 'Missing video price is not zero'))
  check(() => assert.equal(full.video[1].一口价, null))
  check(() => assert.match(full.audio[1].点数, /未提供/))
  check(() => assert.deepEqual(full.video.map((m: any) => m.id), ['seedance-2-0-channel-i-ready', 'MiniMax-H3-ready'], 'Local sort and default cannot replace source order or IDs'))
  check(() => assert.equal(full.video[0].本片默认, null, 'An existing cooling film default is not replaced with a confirmed alternative'))
  check(() => assert.equal(full.video[1].本片默认, null))
  check(() => assert.equal(full.video[1].昵称, '已确认模型昵称'))
  check(() => assert.equal(full.image[0].本片默认, false))
  check(() => assert.equal(full.audio[0].默认, false, 'Local audio default is not silently switched'))
  check(() => assert.deepEqual(full.video[0].清晰度档, ['768p'], 'No invented 720p or 1080p'))
  check(() => assert.deepEqual(full.video[0].画幅档, ['16:9', '9:16']))
  check(() => assert.deepEqual(full.video[0].时长档, [6, 12]))
  check(() => assert.deepEqual(full.video[0].采样步数.档位, [4, 8, 16], 'Non-contiguous legal step values must not become an arbitrary range'))
  check(() => assert.deepEqual(full.video[0].LoRA版本, [{ id: 'source-lora', label: 'Source LoRA', resolution: '768p', resolutions: ['768p'] }]))
  check(() => assert.deepEqual(full.video[0].公开参数, videoParameters))
  check(() => assert.deepEqual(full.video[0].输入限制, limits, 'Source-owned media limits remain intact'))
  check(() => assert.equal(full.video[0].计费类型, 'per_second'))
  check(() => assert.equal(full.video[0].每秒点数, 4.5, 'Keep a source flat reference rate without inventing one'))
  check(() => assert.equal(full.video[0].源站价格说明, '源站客户价按当前参数结算'))
  check(() => assert.deepEqual(full.video[0].分档单价, { '768p': 4.5 }))
  check(() => assert.deepEqual(full.video[0].分档一口价, { '768p': 25 }))
  check(() => assert.equal(full.video[0].五秒参考点数, 22.5))
  check(() => assert.match(full.video[0].五秒参考价说明, /不代表所有时长/))
  check(() => assert.equal(Object.hasOwn(full.video[1], '五秒参考点数'), false, 'Missing five-second price stays absent'))
  check(() => assert.match(full.模型选择说明, /unknown 不代表健康.*未验证真实生成/))
  check(() => assert.match(full.模型选择说明, /不可用或冷却中的模型不要自动选择/))
  check(() => assert.match(full.模型选择说明, /不要自动换模型或重新下单.*有任务号先查原任务/))
  check(() => assert.match(full.模型选择说明, /冷却结束只刷新目录，重试由用户决定/))
  check(() => assert.match(tool.description, /unknown 不代表健康/))
  check(() => assert.equal(JSON.stringify(films.get(film.id)), originalFilm, 'Reading a catalog must not alter film defaults'))
  check(() => assert.equal(JSON.stringify(fixtures), originalFixtures, 'No mutation of source metadata'))
  const confirmedVideos = (await gateway.discover()).videoModels
  const ready = confirmedVideos.find(m => m.id.endsWith('-ready'))!
  check(() => assert.equal(sourceModelConfirmed(ready), true))
  check(() => assert.equal(sourceModelConfirmed(ready, validUntil), false, 'Expiry applies even while mapped metadata is cached'))
  check(() => assert.equal(nextSourceModelCheck(confirmedVideos), Math.min(retryAt, validUntil)))
  check(() => assert.equal(selectableMediaModel({ available: null }), true, 'Custom providers do not require source health evidence'))
  for (const bad of [
    { ...ready, available: null }, { ...ready, declaredAvailable: false },
    { ...ready, availability: { ...ready.availability!, status: 'unknown' as const } },
    { ...ready, availability: { ...ready.availability!, verifiedAt: null } },
    { ...ready, availability: { ...ready.availability!, validUntil: null } },
    { ...ready, availability: { ...ready.availability!, verifiedAt: Date.now() + 600_000 } },
    { ...ready, availability: { ...ready.availability!, verifiedAt: NaN } },
    { ...ready, availability: { ...ready.availability!, validUntil: Infinity } },
    { ...ready, availability: { ...ready.availability!, validUntil: verifiedAt } },
  ]) check(() => assert.equal(sourceModelConfirmed(bad), false))
  const custom = decorate('video', [{ id: 'custom-model', available: null }, { id: 'custom-disabled', available: false }])
  check(() => assert.equal(custom.length, 2, 'Custom-channel list semantics stay unchanged'))
  const canvas = readFileSync(new URL('../src/web/canvas.ts', import.meta.url), 'utf8')
  const selector = canvas.slice(canvas.indexOf('function sourceModelConfirmed('), canvas.indexOf('function sourceModelWhy('))
  const clock = { now: () => verifiedAt + 1000 }
  const browser: Record<string, any> = { Date: clock, Number, specs: { generationChannel: 'popxtv' }, list: confirmedVideos }
  runInNewContext(selector + '\nresult = sourceSelectableModels(list)', browser)
  check(() => assert.deepEqual(Array.from(browser.result, (m: any) => m.id), ['seedance-2-0-channel-i-ready', 'MiniMax-H3-ready']))
  clock.now = () => validUntil
  runInNewContext('result = sourceSelectableModels(list)', browser)
  check(() => assert.equal(browser.result.length, 0, 'Open browser removes expired options without a page reload'))
  check(() => assert.ok(canvas.includes('暂无可选择的模型')))
  const originalNow = Date.now
  try {
    Date.now = () => validUntil
    check(() => assert.equal(modelCatalogSelection(ready).可用, null))
    const beforeExpiryRead = requests.length
    const expired = await tool.run({ kind: 'all' }, ctx) as Record<string, any>
    for (const kind of ['image', 'video', 'audio']) check(() => assert.deepEqual(expired[kind], []))
    for (const kind of ['images', 'videos', 'audio']) check(() => assert.ok(requests.slice(beforeExpiryRead).includes('/v1/' + kind + '/models'), 'Confirmation expiry must refresh the source before the ten-minute cache TTL'))
  } finally { Date.now = originalNow }
  gateway.resetDiscoveryCache()
  const refreshed = await gateway.discover()
  check(() => assert.equal(refreshed.imageModels.find(m => m.id.endsWith('-ready'))?.available, true))
  const snapshot = await import('../src/source/snapshot.ts')
  limitedDirectories.add('/v1/images/models')
  await assert.rejects(gateway.discover(true)); passed++
  const limited = await gateway.discover()
  check(() => assert.equal(limited.imageModels.find(m => m.id.endsWith('-ready'))?.available, null, '429 fallback must not resurrect a stale positive confirmation'))
  check(() => assert.equal(decorate('image', limited.imageModels).length, 0))
  limitedDirectories.clear()
  gateway.resetDiscoveryCache()
  await gateway.discover(); await gateway.discoverAudio()
  snapshot.publishSourceRefresh({ status: 'partial', revision: '0'.repeat(20), syncedAt: Date.now(), catalogs: {}, unavailable: ['images', 'videos', 'audio'], errors: [] }, snapshot.sourceIdentity())
  const stale = await tool.run({ kind: 'all' }, ctx) as Record<string, any>
  for (const kind of ['image', 'video', 'audio']) check(() => assert.deepEqual(stale[kind], [], 'Partial refresh keeps old rows diagnostic-only'))
  const staleMedia = await gateway.discover(), staleAudio = await gateway.discoverAudio()
  check(() => assert.equal(staleMedia.imageModelDefault, undefined))
  check(() => assert.equal(staleAudio.modelDefault, undefined))
  // 新协议与旧协议并存：许可可选不等于运行验证，明确拒绝优先。
  const browserHelpers = canvas.slice(canvas.indexOf('function sourceModelConfirmed('), canvas.indexOf('function sourceCatalogToken('))
  const permitted = { id: 'permitted', viaSource: true, ...unknown, selectable: true }
  const deniedCases = [
    { ...permitted, selectable: false }, { ...permitted, declaredAvailable: false },
    { ...permitted, available: false }, { ...permitted, availability: cooling.availability },
    { ...permitted, selectable: undefined }, { ...permitted, selectable: null },
    { ...permitted, selectable: 'true' }, { ...permitted, selectable: 1 },
    { ...permitted, ...confirmed, selectable: false },
  ]
  const cases: [Record<string, any>, boolean][] = [[permitted, true], [{ ...ready, selectable: true }, true], [ready, true],
    ...['true', 1, null].map(selectable => [{ ...ready, selectable }, true] as [Record<string, any>, boolean]),
    ...deniedCases.map(m => [m, false] as [Record<string, any>, boolean])]
  for (const [model, expected] of cases) {
    check(() => assert.equal(sourceModelSelectable(model), expected))
    const ui: Record<string, any> = { Date, Number, specs: { generationChannel: 'popxtv' }, m: model }
    runInNewContext(browserHelpers + '\nresult = sourceModelSelectable(m); why = sourceModelWhy(m); notice = sourceModelNotice(m); label = sourceModelLabel(m)', ui)
    check(() => assert.equal(ui.result, expected, 'Browser and backend must agree on every permission/denial case'))
    if (model === permitted) {
      check(() => assert.equal(ui.why, '', 'Unverified permission must not trigger the click guard'))
      check(() => assert.match(ui.notice, /未验证/))
      check(() => assert.equal(ui.label, model.label || model.id, '模型名称不再追加未验证标签'))
    }
  }
  check(() => assert.equal(sourceModelConfirmed(permitted), false, 'Permission never manufactures a success confirmation'))
  const pickerModel = { ...permitted, label: 'MiniMax H3', channelLabel: '渠道I', modes: ['text'], price: '0.5 点/秒', durations: [10], resolutions: ['768p'] }
  const picker = { innerHTML: '', querySelectorAll: () => [] }
  const pickerUi: Record<string, any> = {
    Date, Number, specs: { generationChannel: 'popxtv', videoModels: [pickerModel,
      { ...pickerModel, ...cooling, id: 'video-cold', label: '冷却模型' },
      { ...pickerModel, available: false, id: 'video-disabled', label: '停用模型' }], imageModels: [] },
    agtMdlTab: 'video', $: () => picker, GW_MODE_CN: { text: '文生视频' },
    esc: (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'),
    mIco: () => '', agtIcon: () => '', AGT_I: { plus: '' },
    modelFor: () => pickerModel, quoteFor: () => ({ points: 5, why: '目录报价' }), AUDIO_MODE_CN: {},
  }
  const channelHelpers = canvas.slice(canvas.indexOf('function modelChan('), canvas.indexOf('function fitToModel('))
  const pickerDraw = canvas.slice(canvas.indexOf('function agtMdlDraw()'), canvas.indexOf('function agtSlashList()'))
  const preferenceOptions = canvas.slice(canvas.indexOf('function agtPfOpts('), canvas.indexOf('const agtPfCur ='))
  runInNewContext(browserHelpers + '\n' + channelHelpers + '\n' + pickerDraw + '\n' + preferenceOptions + '\nagtMdlDraw(); options = agtPfOpts("video")', pickerUi)
  const pickerText = picker.innerHTML.replace(/<[^>]*>/g, '')
  check(() => assert.match(pickerText, /MiniMax H3/))
  check(() => assert.match(picker.innerHTML, /<span class="a-ch">渠道I<\/span>/, '模型选择器复用源站渠道胶囊样式'))
  check(() => assert.match(pickerText, /文生视频 · 0.5 点\/秒/, '列表第二行恢复能力和价格'))
  check(() => assert.doesNotMatch(pickerText, /未验证|冷却模型|停用模型/))
  check(() => assert.match(picker.innerHTML, /title="[^"]*未验证/, '验证状态保留在悬停提示'))
  check(() => assert.equal(pickerUi.options[1].label, 'MiniMax H3', '偏好列表保持纯模型名称'))
  check(() => assert.equal(pickerUi.options[1].tag, '渠道I', '偏好列表使用独立渠道标签，不追加状态标签'))
  check(() => assert.match(pickerUi.options[1].notice, /未验证/))
  check(() => assert.equal(pickerModel.available, null, '展示精简不伪造健康状态'))
  const cardListStart = canvas.indexOf('function modelListHTML(')
  const cardList = canvas.slice(cardListStart, canvas.indexOf('\n}', cardListStart) + 2)
  for (const [type, channelLabel] of [['video', '渠道I'], ['image', 'PopX'], ['audio', '官方']]) {
    pickerUi.specs[type + 'Models'] = [{ ...pickerModel, channelLabel }]
    pickerUi.card = { id: 'channel-label-check', type, params: { model: pickerModel.id } }
    runInNewContext(cardList + '\ncardHtml = modelListHTML(card)', pickerUi)
    check(() => assert.ok(pickerUi.cardHtml.includes('<span class="m-ch">' + channelLabel + '</span>'), '三类卡片下拉显示公开渠道标签'))
    check(() => assert.doesNotMatch(pickerUi.cardHtml.replace(/<[^>]*>/g, ''), /未验证|冷却模型|停用模型/))
  }
  for (const [model, expected] of [
    [{ label: 'MiniMax H3', channelLabel: 'PopX' }, 'PopX'],
    [{ label: 'MiniMax H3 Popx', channelLabel: 'PopX' }, ''],
    [{ label: 'MiniMax H3' }, ''],
    [{ label: 'MiniMax H3', channelLabel: 'PopX', badge: '-' }, ''],
    [{ label: 'MiniMax H3', channelLabel: 'PopX', badge: '自定' }, '自定'],
  ] as const) {
    pickerUi.model = model
    runInNewContext('channel = modelChan(model)', pickerUi)
    check(() => assert.equal(pickerUi.channel, expected, '渠道标签沿用重名省略和管理员覆盖规则'))
  }
  for (const kind of ['images', 'videos', 'audio']) {
    const path = '/v1/' + kind + '/models'
    const old = fixtures[path] as { models: Record<string, any>[] }
    const base = old.models[0]!
    fixtures[path] = { default: kind + '-open', models: [
      { ...base, ...unknown, selectable: true, id: kind + '-open' },
      { ...base, ...confirmed, selectable: true, id: kind + '-verified' },
      { ...base, ...confirmed, id: kind + '-legacy' },
      ...deniedCases.map((m, i) => ({ ...base, ...m, id: kind + '-denied-' + i })),
    ] }
  }
  gateway.resetDiscoveryCache()
  const openCatalog = await tool.run({ kind: 'all' }, ctx) as Record<string, any>
  for (const [key, kind] of [['image', 'images'], ['video', 'videos'], ['audio', 'audio']]) {
    check(() => assert.deepEqual(openCatalog[key].map((m: any) => m.id), [kind + '-open', kind + '-verified', kind + '-legacy']))
    check(() => assert.equal(openCatalog[key][0].可选, true))
    check(() => assert.equal(openCatalog[key][0].可用, null))
    check(() => assert.match(openCatalog[key][0].验证说明, /未验证/))
  }
  const openMedia = await gateway.discover(), openAudio = await gateway.discoverAudio()
  check(() => assert.equal(openMedia.imageModelDefault, 'images-open'))
  check(() => assert.equal(openAudio.modelDefault, 'audio-open'))
  check(() => assert.equal(openMedia.videoModels[0]?.selectable, true, 'Media normalization preserves explicit boolean permission'))
  for (const m of openMedia.videoModels.filter(m => /denied-[567]$/.test(m.id))) check(() => assert.equal(m.selectable, undefined, 'Malformed permissions must not survive mapping'))
  const allowedDefault = await checkModels({ imageModel: 'images-open', draftVideoModel: 'videos-open' })
  check(() => assert.ok('patch' in allowedDefault, 'New project defaults accept permitted unverified models'))
  const openAudit = await auditCatalog()
  check(() => assert.deepEqual(openAudit.loud, [], 'New selectable field is consumed by the diagnostic audit'))
  // 真实 CLI 子进程用隔离目录和内存假源站，验证 --json 不能绕过文本清单的筛选。
  const preload = join(dir, 'cli-catalog-mock.mjs')
  writeFileSync(preload, 'const fixtures = ' + JSON.stringify(fixtures) + ';\nglobalThis.fetch = async (input, init) => { const url = new URL(input instanceof Request ? input.url : String(input)); if (url.origin !== "https://agent-catalog.mock.invalid" || (init?.method ?? "GET") !== "GET" || !Object.hasOwn(fixtures, url.pathname)) throw Error("Unexpected CLI request"); return Response.json(fixtures[url.pathname]); };\n', { mode: 0o600 })
  const cli = (...args: string[]) => execFileSync(process.execPath, ['--import', preload, 'src/cli.ts', 'models', ...args], { env: { ...process.env, DATA_DIR: join(dir, 'cli-data') }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const cliJson = JSON.parse(cli('--json'))
  for (const [field, kind] of [['imageModels', 'images'], ['videoModels', 'videos'], ['audioModels', 'audio']]) {
    check(() => assert.deepEqual(cliJson[field].map((m: any) => m.id), [kind + '-open', kind + '-verified', kind + '-legacy']))
    check(() => assert.equal(cliJson[field][0].available, null))
    check(() => assert.equal(cliJson[field][0].selectable, true))
  }
  check(() => assert.match(cli(), /未验证/))
  const cliAll = JSON.parse(cli('--all', '--json'))
  check(() => assert.ok(cliAll.videoModels.length > cliJson.videoModels.length, '--all preserves diagnostic models'))
  check(() => assert.ok(!JSON.stringify(cliJson).includes(key) && !JSON.stringify(cliAll).includes(key)))
  const cliRecommended = JSON.parse(cli('--json', 'recommend', '离线模型推荐', '--limit', '1'))
  check(() => assert.equal(cliRecommended.task, '离线模型推荐', 'Flags cannot hide the models recommend subcommand or its task'))
  check(() => assert.equal(cliRecommended.candidates.length, 0, '旧目录仍能显示，缺少新能力契约不能制造场景候选'))
  check(() => assert.ok(cliRecommended.exclusions.some((m:any)=>m.reason==='capability-contract-unverified')))
  const originalNowForPermission = Date.now
  try {
    Date.now = () => validUntil
    const afterExpiry = await tool.run({ kind: 'all' }, ctx) as Record<string, any>
    for (const [key, kind] of [['image', 'images'], ['video', 'videos'], ['audio', 'audio']]) {
      check(() => assert.deepEqual(afterExpiry[key].map((m: any) => m.id), [kind + '-open', kind + '-verified'], 'Explicit permission survives confirmation expiry; legacy evidence does not'))
      check(() => assert.equal(afterExpiry[key][1].可用, null))
      check(() => assert.equal(afterExpiry[key][1].可选, true))
      check(() => assert.equal(afterExpiry[key][1].可用性.状态, 'unknown'))
    }
  } finally { Date.now = originalNowForPermission }
  gateway.resetDiscoveryCache(); await gateway.discover(); await gateway.discoverAudio()
  limitedDirectories.add('/v1/images/models')
  await assert.rejects(gateway.discover(true)); passed++
  const rateLimitedPermission = await gateway.discover()
  check(() => assert.equal(rateLimitedPermission.imageModels[0]?.selectable, false, '429 revokes old selectable=true even when available was null'))
  check(() => assert.equal(decorate('image', rateLimitedPermission.imageModels).length, 0))
  limitedDirectories.clear()
  gateway.resetDiscoveryCache(); await gateway.discover(); await gateway.discoverAudio()
  snapshot.publishSourceRefresh({ status: 'partial', revision: '1'.repeat(20), syncedAt: Date.now(), catalogs: {}, unavailable: ['images', 'videos', 'audio'], errors: [] }, snapshot.sourceIdentity())
  const partialPermission = await tool.run({ kind: 'all' }, ctx) as Record<string, any>
  for (const kind of ['image', 'video', 'audio']) check(() => assert.deepEqual(partialPermission[kind], [], 'Partial refresh cannot reuse old unknown+selectable permission'))
  gateway.resetDiscoveryCache(); await gateway.discover()
  failedDirectories.add('/v1/images/models')
  await assert.rejects(gateway.discover(true)); passed++
  const afterFailureRequests = requests.length
  await assert.rejects(gateway.discover()); passed++
  check(() => assert.ok(requests.slice(afterFailureRequests).includes('/v1/images/models'), '502 must force a fresh read instead of reusing the old permitted snapshot'))
  failedDirectories.clear()
  const recoveredPermission = await gateway.discover()
  check(() => assert.equal(decorate('image', recoveredPermission.imageModels)[0]?.id, 'images-open', 'Only a successful fresh directory restores permission'))
  process.env.POPX_SOURCE_BASE_URL = 'https://changed.mock.invalid'
  await assert.rejects(gateway.discover()); passed++
  process.env.POPX_SOURCE_BASE_URL = 'https://agent-catalog.mock.invalid'
  check(() => assert.equal(snapshot.sourceSnapshotStatus().sections.images?.cached, false, 'Connection changes discard old permissions'))
  check(() => assert.equal(JSON.stringify(films.get(film.id)), originalFilm, 'Expiry does not rewrite historical film settings'))
  check(() => assert.ok(requests.length > 0 && requests.every(path => !path.includes('/jobs')), 'No paid requests or automatic retry'))
  check(() => assert.ok(!JSON.stringify(compact).includes(key) && !logs.join('\n').includes(key), 'No private skey in tool responses/logs'))
} finally {
  globalThis.fetch = nativeFetch
  Object.assign(console, nativeConsole)
  delete process.env.AGENT_COMPACT_MODEL_CATALOG
  data?.db.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log('PASS: ' + passed + ' actual Agent media catalog checks; source requests mocked in memory, no listener or generation')
