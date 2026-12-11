/** 只连 127.0.0.1 mock；先隔离 DATA_DIR，再加载任何业务模块。 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-source-llm-'))
for (const name of Object.keys(process.env)) {
  if (/^(LLM_|POPX_SOURCE_|OIDC_)/.test(name)) delete process.env[name]
}
process.env.DATA_DIR = dir
process.env.POPX_LLM_CHANNEL = 'popxtv'
process.env.POPX_MEDIA_CHANNEL = 'popxtv'
process.env.LLM_API_KEY = 'mock-custom-must-never-be-used'
process.env.LLM_HIGH_API_KEY = 'mock-group-must-never-be-used'
process.env.LLM_BASE_URL = 'http://127.0.0.1:1/v1'
process.env.LLM_RETRY_BASE_DELAY_MS = '1'
process.env.LLM_RETRY_MAX_ATTEMPTS = '3'
process.env.LLM_RETRY_TOTAL_MS = '5000'
process.env.POPX_SOURCE_ALLOW_INSECURE = '1'

const skey = 'skey_live_' + randomBytes(8).toString('hex') + '_' + randomBytes(32).toString('base64url')
const model = 'mock-source-model'
let scenario = 'normal'
const hits: { path: string; key: string; at: number }[] = []
const logs: string[] = []
const original = { log: console.log, warn: console.warn, error: console.error }
for (const level of ['log', 'warn', 'error'] as const) console[level] = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
const server = createServer(async (req, res) => {
  assert.equal(req.headers.authorization, 'Bearer ' + skey, '只能用源站 skey')
  const path = req.url ?? ''
  hits.push({ path, key: String(req.headers['idempotency-key'] ?? ''), at: Date.now() })
  res.setHeader('x-request-id', 'req_mock_llm')
  res.setHeader('content-type', 'application/json')
  if (path === '/v1/models') return res.end(JSON.stringify({ object: 'list',
    ...(['capabilities','null-defaults'].includes(scenario) ? { defaults: { chat: scenario === 'null-defaults' ? null : model, vision: scenario === 'null-defaults' ? null : model, webSearch: scenario === 'null-defaults' ? null : model } } : {}),
    data: [...(scenario === 'capabilities' ? [{ id: 'mock-unknown-model' }] : []), { id: model, object: 'model', owned_by: 'mock',
      ...(['capabilities','null-defaults'].includes(scenario) ? { vision: true, webSearch: true, preferredProtocol: 'responses' } : {}),
      ...(scenario === 'chat-directory' ? { preferredProtocol: 'chat' } : {}),
    }] }))
  if (path === '/api/pricing') return res.end(JSON.stringify({ data: [{ model, input: 10, cached: 1, output: 20 }] }))
  if (!['/v1/responses', '/v1/chat/completions'].includes(path)) { res.writeHead(404); return res.end('{}') }
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw)
  assert.equal(body.model, model)
  const fail = (status: number, code: string) => {
    res.writeHead(status)
    res.end(JSON.stringify({ error: { code, message: 'mock', requestId: 'req_mock_llm' } }))
  }
  if (scenario === 'balance') return fail(402, 'insufficient_balance')
  if (scenario === 'invalid') return fail(401, 'invalid_skey')
  if (scenario === 'forbidden') return fail(403, 'model_not_available')
  if (scenario === 'unknown') return fail(503, 'submission_unknown')
  if (scenario === 'unavailable') return fail(503, 'provider_unavailable')
  if (scenario === 'draining' && hits.filter(h => h.path === path).length === 1) {
    res.setHeader('retry-after', '1')
    return fail(503, 'release_draining')
  }
  const usage = { input_tokens: 12, output_tokens: 3, input_tokens_details: { cached_tokens: 2 } }
  if (scenario === 'probe') return res.end(JSON.stringify({ output: [{ type: 'function_call', name: 'list_nodes', call_id: 'mock-call', arguments: '{}' }], usage }))
  const result = { id: 'resp_mock', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'mock 对话成功' }] }], usage }
  if (scenario === 'stream') {
    res.setHeader('content-type', 'text/event-stream')
    res.write('event: response.output_text.delta\ndata: ' + JSON.stringify({ type: 'response.output_text.delta', delta: 'mock 对话成功', output_index: 0, content_index: 0 }) + '\n\n')
    return setTimeout(() => res.end('event: response.completed\ndata: ' + JSON.stringify({ type: 'response.completed', response: result }) + '\n\n'), 5)
  }
  if (path.endsWith('/chat/completions')) return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'mock 对话成功' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 3 } }))
  res.end(JSON.stringify(result))
})
let db: { close(): void } | undefined
const originalFetch = globalThis.fetch
try {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address === 'object')
  process.env.POPX_SOURCE_BASE_URL = 'http://127.0.0.1:' + address.port
  process.env.POPX_SOURCE_SKEY = skey
  const origin = process.env.POPX_SOURCE_BASE_URL
  globalThis.fetch = (input, init) => { assert.equal(new URL(input instanceof Request ? input.url : String(input)).origin, origin, '禁止访问真实源站或自定义渠道'); return originalFetch(input, init) }
  const gateway = await import('../src/gateway/llm.ts')
  const source = await import('../src/source/config.ts')
  const data = await import('../src/db/index.ts')
  db = data.db
  const { billedConverse } = await import('../src/domain/agent-billing.ts')
  const reset = (next: string) => { scenario = next; hits.length = 0; gateway.resetPricingCache(); source.recordCheck('connected', '') }
  assert.deepEqual((await gateway.relayModels()).map(m => m.id), [model])
  assert.equal((await gateway.respond({ text: '动态默认模型' })).text, 'mock 对话成功')
  assert((await import('../src/db/index.ts')).agentList().every(a => a.model === model), '内置助手使用源站实时目录')
  assert.equal((await gateway.respond({ model, text: '你好' })).text, 'mock 对话成功')
  reset('stream')
  const deltas: unknown[] = []
  const stream = await gateway.converse({ model, input: [{ role: 'user', content: '你好' }], onDelta: d => deltas.push(d) })
  assert.equal(stream.text, 'mock 对话成功')
  assert(deltas.length > 0, 'SSE 增量被交给调用方')
  assert.equal(stream.usage.inputTokens, 12)
  reset('normal')
  gateway.noteWire(model, 'chat')
  assert.equal((await gateway.respond({ model, text: '你好' })).text, 'mock 对话成功')
  gateway.noteWire(model, 'responses')
  const { probeAgentModel, AGENT_TOOLS } = await import('../src/domain/agent.ts')
  reset('probe')
  assert.equal((await probeAgentModel(model, 'high')).ok, true)
  assert.equal(hits.filter(h => h.key).length, 1, '源站助手探针只发一单，不并发撞口')
  assert(!hits.some(h => h.path === '/v1/messages' || h.path === '/v1/chat/completions'))
  reset('normal')
  const search = AGENT_TOOLS.find(t => t.name === 'web_search')!
  await assert.rejects(search.run({ query: 'mock' }, {} as Parameters<typeof search.run>[1]), /源站暂不支持/)
  assert.equal(hits.filter(h => h.key).length, 0, '未声明搜索能力时不发付费请求')
  for (const [next, status, message] of [['balance', 402, /源站.*余额不足.*充值/], ['forbidden', 403, /不能使用这个模型/], ['unknown', 503, /人工核对/], ['unavailable', 503, /助手大模型请求失败.*HTTP 503.*provider_unavailable.*不能证明视频模型故障或视频任务已提交/]] as const) {
    reset(next)
    await assert.rejects(gateway.respond({ model, text: '错误' }), (e: unknown) => e instanceof gateway.LlmError && e.status === status && message.test(e.message) && /req_mock_llm/.test(e.message))
    assert.equal(hits.filter(h => h.path === '/v1/responses').length, 1, next + ' 不重试、不回退')
    if (next === 'forbidden') assert.equal(gateway.modelTestFailure(model)?.label, '测试不通过', '结构化权限拒绝仅增加 30 分钟提醒')
  }
  reset('draining')
  assert.equal((await gateway.respond({ model, text: '发布期间' })).text, 'mock 对话成功')
  assert.equal(gateway.modelTestFailure(model), null, '同接口成功后清除失败提醒')
  const attempts = hits.filter(h => h.path === '/v1/responses')
  assert.equal(attempts.length, 2)
  assert(attempts[1]!.at - attempts[0]!.at >= 950, '遵守 retry-after')
  assert(attempts[0]!.key && attempts[0]!.key === attempts[1]!.key, '安全重试复用幂等键')
  reset('normal')
  data.users.upsert({ sub: 'mock:member', username: 'mock', name: 'Mock', picture: '' }, 'mock:owner')
  data.db.prepare("UPDATE users SET role='member',billing='credits',credits=0 WHERE sub=?").run('mock:member')
  data.modelBilling.patch(model, true, 2, 0, 'mock:owner')
  await billedConverse({ sub: 'mock:member', sessionId: 'mock-session', filmId: null, assistant: 'mock' }, { model, input: [{ role: 'user', content: '不要本地再扣' }] }, 'mock-charge')
  const bill = { sub: 'mock:member', sessionId: 'mock-session', filmId: null, assistant: 'mock' }
  const defaultInput = { input: [{ role: 'user', content: '默认模型别名重放' }] }
  await billedConverse(bill, defaultInput, 'mock-default-charge')
  const replayBefore = hits.length
  await billedConverse(bill, defaultInput, 'mock-default-charge')
  assert.equal(hits.length, replayBefore, '默认别名转 canonical 后重放不再付费')
  await assert.rejects(gateway.converse({ model, input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,AA==' }] }] }), /源站暂不支持/)
  await assert.rejects(gateway.respond({ model, text: '搜索', webSearch: true }), /源站暂不支持/)
  const charge = data.db.prepare('SELECT reserved,points,actualPoints,yuan FROM agent_charges WHERE id=?').get('mock-charge')
  assert.deepEqual({ ...charge }, { reserved: 0, points: 0, actualPoints: 0, yuan: 0 })
  assert.equal(data.users.get('mock:member')!.credits, 0)
  reset('capabilities')
  assert.equal((await gateway.respond({ text: '遵循目录默认模型' })).text, 'mock 对话成功')
  assert(data.agentList().every(a => a.model === model), '内置助手尊重源站默认值，不随目录顺序选陌生模型')
  assert.equal((await gateway.respond({ text: '识图', images: [{ bytes: Buffer.from([0]), mime: 'image/png' }] })).text, 'mock 对话成功')
  const { billedRespond } = await import('../src/domain/agent-billing.ts')
  assert.equal((await billedRespond(bill, { model: 'grok-4.7', text: '目录默认搜索', webSearch: true }, 'mock-source-search')).text, 'mock 对话成功')
  reset('null-defaults')
  const catalog = await import('../src/source/catalog.ts')
  assert.equal(catalog.matchSourceModel([{id:'doubao-seed-2-1-pro-260628',vision:false,webSearch:false}],'doubao-seed-2.1-pro'),'doubao-seed-2-1-pro-260628','旧内置型号映射到目录中的精确名称')
  await catalog.sourceModelCatalog()
  for (const kind of ['chat','vision','webSearch'] as const) assert.equal(catalog.sourceDefaultModel(kind), null, '显式 null 默认不能自行改选')
  await assert.rejects(catalog.resolveSourceModel('mock-old-default',1), /不能使用这个模型/, '第二位内置助手也不能在默认为空时随机选模型')
  await assert.rejects(gateway.respond({ text: '缺省搜索不可选', webSearch: true }), /源站暂不支持/)
  assert.equal(hits.filter(h => h.key).length, 0, '没有默认模型时不试单或回退')
  reset('chat-directory')
  assert.equal((await gateway.respond({ model, text: '目录声明 chat' })).text, 'mock 对话成功')
  assert.equal(hits.filter(h => h.path === '/v1/chat/completions').length, 1)
  gateway.noteWire(model, 'responses')
  reset('invalid')
  await assert.rejects(gateway.respond({ model, text: '失效' }), /凭据无效/)
  assert.equal(source.connectionState(), 'invalid_skey')
  const before = hits.length
  await assert.rejects(gateway.respond({ model, text: '不再联网' }), /凭据无效/)
  assert.equal(hits.length, before)
  const { parseSourceError } = await import('../src/source/errors.ts')
  const echoed = parseSourceError(503, { error: { code: 'provider_unavailable', requestId: skey, message: 'Authorization: Bearer ' + skey, requiredPoints: skey } }, skey, null)
  assert(!JSON.stringify(echoed.toJSON()).includes(skey), '恶意错误附加字段 / 请求编号也不能回显 skey')
  assert(!logs.join('\n').includes(skey), '日志不泄露 skey')
  assert(!/Bearer\s+\S+/i.test(logs.join('\n')), '日志不泄露 Authorization')
} finally {
  globalThis.fetch = originalFetch
  server.closeAllConnections()
  await new Promise<void>(resolve => server.close(() => resolve()))
  db?.close()
  rmSync(dir, { recursive: true, force: true })
  Object.assign(console, original)
}
console.log('✓ mock 源站大模型：普通 / chat / SSE / 402 / 403 / 401 / 503 / 幂等退避 / 不回退 / 本地零扣费')
