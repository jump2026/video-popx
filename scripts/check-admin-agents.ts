/** Offline checks: temporary data, mocked HTTP, and the actual admin route body; no application listener. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'
import vm from 'node:vm'
import { llmErrorMessage, permanentModelRejection } from '../src/gateway/llm-error-message.ts'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-admin-agents-'))
for (const name of Object.keys(process.env)) if (/^(DATA_DIR|POPX_|LLM_|OIDC_|ANTHROPIC_)/.test(name)) delete process.env[name]
Object.assign(process.env, { DATA_DIR: dir, POPX_LLM_CHANNEL: 'custom', LLM_API_KEY: 'fixture-key-alpha', LLM_BASE_URL: 'http://relay.test/v1', LLM_RETRY_BASE_DELAY_MS: '1', LLM_RETRY_MAX_ATTEMPTS: '3' })
const originalFetch = globalThis.fetch
let directoryDown = false
let pricingDown = false
let posts: { path: string; model: string }[] = []
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'x-request-id': 'req_fixture_model' } })
globalThis.fetch = (async (input, init) => {
  const u = new URL(input instanceof Request ? input.url : String(input))
  assert.equal(u.origin, 'http://relay.test', 'all HTTP is intercepted; no real provider')
  if (u.pathname === '/v1/models') {
    if (directoryDown) return json({ error: 'directory unavailable; Authorization: Bearer fixture-key-alpha' }, 503)
    const beta = new Headers(init?.headers).get('authorization') === 'Bearer fixture-key-beta'
    return json({ data: (beta ? ['beta-model'] : ['alias-pro', 'canonical-pro-260628', 'unpriced']).map(id => ({ id })) })
  }
  if (u.pathname === '/api/pricing') return pricingDown ? json({ error: 'optional price unavailable' }, 404) : json({ data: ['alias-pro','canonical-pro-260628','not-granted'].map(model_name => ({ model_name, model_ratio: 1, completion_ratio: 2, enable_groups: ['auto','unconfigured'] })), group_ratio: { auto: 1 } })
  if (u.pathname === '/api/status') return json({ data: { quota_per_unit: 1, price: 1 } })
  const body = JSON.parse(String(init?.body || '{}'))
  posts.push({ path: u.pathname, model: body.model })
  if (body.model === 'alias-pro') return json({ error: { code: 'model_not_found', message: 'The model or endpoint alias-pro does not exist or you do not have access to it. Authorization: Bearer fixture-key-alpha' } }, 404)
  return json({ output: [{ type: 'function_call', name: 'list_nodes', call_id: 'fixture-call', arguments: '{}' }], usage: { input_tokens: 1, output_tokens: 1 } })
}) as typeof fetch
let db: { close(): void } | undefined
try {
  const gateway = await import('../src/gateway/llm.ts')
  const data = await import('../src/db/index.ts')
  db = data.db
  const { probeAgentModel } = await import('../src/domain/agent.ts')
  const models = await gateway.relayModels()
  assert.deepEqual(models.map(m => m.id), ['alias-pro','canonical-pro-260628','unpriced'])
  assert.ok(models.every(m => m.groups.length === 1 && m.groups[0] === 'auto'), 'price table groups cannot invent configured credentials')
  assert.equal(models.find(m => m.id === 'unpriced')?.ratio, null, 'missing pricing is not zero/free')
  process.env.LLM_API_KEY = 'fixture-key-beta'
  assert.deepEqual((await gateway.relayModels()).map(m => m.id), ['beta-model'], 'changing the credential invalidates its directory')
  process.env.LLM_API_KEY = 'fixture-key-alpha'
  directoryDown = true
  await assert.rejects(gateway.relayModels(true), (e: Error) => {
    assert.ok(!e.message.includes('fixture-key-alpha'), 'directory errors cannot echo credentials')
    assert.match(e.message, /req_fixture_model/)
    return true
  }, 'a failed /models request must not fall back to the global price table')
  directoryDown = false
  pricingDown = true
  assert.ok((await gateway.relayModels(true)).every(m => m.ratio === null), 'standard directories work without a nonstandard pricing endpoint')
  pricingDown = false
  posts = []
  const failed = await probeAgentModel('alias-pro', 'auto', { single: true, wire: 'responses' })
  assert.equal(posts.length, 1, 'one explicit test makes one model request')
  assert.equal(failed.ok, false)
  assert.match(failed.why, /不存在|无权/)
  assert.match(failed.why, /req_fixture_model/)
  assert.ok(!failed.why.includes('fixture-key-alpha'))
  posts = []
  const passed = await probeAgentModel('canonical-pro-260628', 'auto', { single: true, wire: 'responses' })
  assert.equal(passed.ok, true)
  assert.equal(posts.length, 1)
  assert.ok(permanentModelRejection(404, 'The model does not exist'))
  assert.ok(!permanentModelRejection(403, 'no access to model while route updates'))
  const retryEvents: unknown[] = []
  await assert.rejects(gateway.respond({ model: 'alias-pro', text: 'fixture', onRetry: x => retryEvents.push(x) }), e => e instanceof gateway.LlmError && /无权|不存在/.test(e.message) && /req_fixture_model/.test(e.message))
  assert.equal(retryEvents.length, 0, 'permanent model rejection must not wait ten minutes')
  assert.equal(gateway.modelTestFailure('alias-pro', 'auto', 'responses')?.label, '测试不通过', '真实请求明确被拒后只记提醒')
  assert.equal(gateway.modelTestFailure('alias-pro', 'auto', 'chat'), null, '失败不串到其他接口')
  const attemptsBefore = posts.length
  await assert.rejects(gateway.respond({ model: 'alias-pro', text: 'fixture' }))
  assert.equal(posts.length, attemptsBefore + 1, '已有失败标签仍允许用户请求，不新增探测或重试')
  const safe = llmErrorMessage(404, 'Authorization: Bearer fixture-key-alpha', 'req_fixture', 'fixture-key-alpha')
  assert.ok(!safe.includes('fixture-key-alpha'))

  // The actual browser request helper must not replay a possibly charged probe.
  const page = readFileSync(new URL('../src/web/page.ts', import.meta.url), 'utf8')
  const apiStart = page.indexOf('const apiRequest = async (path, opts) => {')
  const apiEnd = page.indexOf('\n/*\n * 第二个参数是可选的请求体', apiStart)
  assert.ok(apiStart >= 0 && apiEnd > apiStart)
  let browserCalls = 0, browserNetworkError = false
  const browser: any = {
    window: {}, AbortController, DOMException, setTimeout, clearTimeout, Date, Math, roBlocked: () => false,
    retrying: new Set(), syncReconn() {}, obApiError() {}, location: {},
    RETRY_WINDOW: 90000, RETRY_TIP_AFTER: 100, RETRY_BACKOFF_MAX: 1000, TRY_TIMEOUT: 45000, TRY_TIMEOUT_UPLOAD: 600000,
    napMs: () => { throw Error('a model probe must never enter the browser retry wait') },
    fetch: async () => { browserCalls++;if (browserNetworkError) throw Error('fixture disconnected');return json({ error: 'fixture unavailable' }, 502) },
  }
  vm.runInNewContext(page.slice(apiStart, apiEnd) + ';globalThis.fixtureApi=api', browser)
  await assert.rejects(browser.fixtureApi('/admin/agents/probe', { method: 'POST', body: '{}' }))
  assert.equal(browserCalls, 1, 'HTTP 502 on a probe is not replayed')
  browserCalls = 0;browserNetworkError = true
  await assert.rejects(browser.fixtureApi('/admin/agents/probe', { method: 'POST', body: '{}' }), /未确认/)
  assert.equal(browserCalls, 1, 'network failure on a probe is not replayed')

  // Run the real server route in a VM, injecting storage and provider boundaries only.
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8')
  const start = server.indexOf("    if (path === '/api/admin/agents' || path === '/api/admin/agents/probe') {")
  assert.ok(start >= 0)
  const end = server.indexOf('\n\n    /*\n     * ============================================================ 管理 → 模型', start)
  assert.ok(end > start)
  const code = stripTypeScriptTypes('async function run(){\n' + server.slice(start, end) + '\n}', { mode: 'strip' })
  const old = [{ id: 'old-pro', name: '莎莎', model: 'alias-pro', groupName: 'auto', wire: '' }, { id: 'old-turbo', name: '媞米', model: 'old-turbo', groupName: 'auto', wire: '' }]
  let saved: any[] = [], saves = 0, probes = 0, recorded = 0, catalogs = 0
  let failCatalog = false, probeOK = false, alterDuringProbe = false
  const effective = () => saved.length ? saved : old
  const context: any = {
    URL, Date, Set, Map, createHash, config: { llm: { agentGroup: 'auto', agents: [], expandModel: '' } },
    me: {}, req: { url: '/api/admin/agents' }, res: {}, canPage: () => true, isSuper: () => true,
    json: (_: unknown, value: unknown, status = 200) => ({ value, status }), readJson: async () => context.body,
    agentList: effective, expandModel: () => effective()[0]?.model, cleanMascot: () => '',
    agentTestList: () => effective().map(a => ({ ...a, testFailures: gateway.modelTestFailures(a.model, a.groupName) })),
    modelTestFailures: gateway.modelTestFailures, noteModelTestResult: gateway.noteModelTestResult,
    agentRouteGroups: () => ['auto'], channelOf: () => 'custom', agentProbeRuns: new Set<string>(),
    modelBilling: { list: () => [] }, hideMarkup: (x: unknown) => x,
    resolveWindow: () => ({}), compactionProfile: () => ({}), freshModels: (ids: string[]) => new Set(ids),
    relayModels: async () => { catalogs++;if (failCatalog) throw Error('fixture directory failure');return [{ id: 'canonical-pro-260628', groups: ['auto'], ratio: null }] },
    agentRoute: () => ({ baseUrl: 'http://relay.test/v1', apiKey: 'fixture-key' }),
    agentPersonas: { list: () => saved, save: (next: any[]) => { saves++;saved = next;return next }, recordWire: () => { recorded++;return true } },
    probeAgentModel: async (_model: string, _group: string, options: unknown) => { probes++;assert.deepEqual(JSON.parse(JSON.stringify(options)), { single: true, wire: 'responses' });if (alterDuringProbe) saved = saved.map(p => ({ ...p, model: 'changed-in-flight' }));return { ok: probeOK, wire: 'responses', why: 'fixture HTTP 404 req_fixture' } },
  }
  vm.runInNewContext(code, context)
  const call = async (body: unknown, path = '/api/admin/agents', method = 'POST') => { Object.assign(context, { body, path, method });return context.run() }
  const added = { id: 'new', name: '新助手', model: 'canonical-pro-260628', groupName: 'auto' }
  let r = await call({ personas: [...old, added] })
  assert.equal(r.status, 200)
  assert.equal(saves, 1)
  assert.equal(probes, 0, 'saving a new route must not probe old assistants with empty wire fields')
  assert.equal(saved[0].model, 'alias-pro', 'old model IDs are not silently rewritten')
  assert.equal(saved[2].wire, '', 'a configuration save is not a successful capability test')
  const catalogCount = catalogs
  r = await call({ personas: saved.map(p => ({ ...p, name: p.id === 'new' ? '新名字' : p.name })) })
  assert.equal(r.status, 200)
  assert.equal(catalogs, catalogCount, 'a nickname-only change does not query or test unrelated routes')
  const saveCount = saves
  r = await call({ personas: [...saved, { ...added, id: 'bad', name: '错误模型', model: 'not-in-directory' }] })
  assert.equal(r.status, 400)
  assert.equal(saves, saveCount)
  assert.equal(probes, 0)
  r = await call({}, '/api/admin/agents', 'GET')
  assert.deepEqual(JSON.parse(JSON.stringify(r.value.groups)), [{ name: 'auto', configured: true }])
  r = await call({ id: 'new' }, '/api/admin/agents/probe')
  assert.equal(r.status, 400)
  assert.equal(probes, 0, 'paid testing requires an explicit confirmation')
  r = await call({ id: 'new', wire: ['responses'], confirmPaid: true }, '/api/admin/agents/probe')
  assert.equal(r.status, 400)
  assert.equal(probes, 0, 'invalid protocol types do not create a test request')
  context.agentProbeRuns.add('new')
  r = await call({ id: 'new', wire: 'responses', confirmPaid: true }, '/api/admin/agents/probe')
  assert.equal(r.status, 409)
  assert.equal(probes, 0, 'an in-flight test cannot be duplicated from another browser')
  context.agentProbeRuns.clear()
  r = await call({ id: 'new', wire: 'responses', confirmPaid: true }, '/api/admin/agents/probe')
  assert.equal(r.value.ok, false)
  assert.equal(probes, 1)
  assert.equal(recorded, 0)
  assert.equal(r.value.testFailures[0]?.label, '测试不通过', '后台显式测试失败返回持久标签')
  r = await call({}, '/api/admin/agents', 'GET')
  assert.equal(r.value.personas.find((p: any) => p.id === 'new').testFailures[0]?.label, '测试不通过', '刷新后台仍保留标签')
  probeOK = true
  r = await call({ id: 'new', wire: 'responses', confirmPaid: true }, '/api/admin/agents/probe')
  assert.equal(r.value.ok, true)
  assert.equal(recorded, 1)
  assert.equal(r.value.testFailures.length, 0, '同接口成功后清除提示')
  alterDuringProbe = true
  r = await call({ id: 'new', wire: 'responses', confirmPaid: true }, '/api/admin/agents/probe')
  assert.equal(r.status, 409)
  assert.equal(recorded, 1, 'a stale test result cannot overwrite a route changed during the call')
  assert.equal(context.agentProbeRuns.size, 0, 'the concurrency guard releases on conflict')
  failCatalog = true
  r = await call({ personas: [...saved, { ...added, id: 'unreadable', name: '未读取目录' }] })
  assert.equal(r.status, 400)
  assert.equal(saves, saveCount)
  console.log('✓ 助手配置：Key 级目录、缺价为 null、保存零生成、旧助手不阻塞新增、单次确认测试、404 原因与请求号、配置变更防串写通过')
} finally {
  globalThis.fetch = originalFetch
  db?.close()
  rmSync(dir, { recursive: true, force: true })
}
