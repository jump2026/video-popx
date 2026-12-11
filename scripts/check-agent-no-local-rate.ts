import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'

// Reproduce a successful custom-model turn on an instance that does not sell
// local credits. No real credentials, network calls, servers or runtime data.
const dir = mkdtempSync('/tmp/popxtv-agent-no-local-rate-')
process.env.DATA_DIR = dir
process.env.POPX_LLM_CHANNEL = 'custom'
process.env.LLM_API_KEY = 'offline-fixture'
process.env.LLM_DEFAULT_API_KEY = 'offline-fixture'
process.env.LLM_BASE_URL = 'https://llm.offline.invalid/v1'
process.env.LLM_MODEL = 'offline-model'
process.env.LLM_AGENTS = '测试助手:offline-model'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'
process.env.POINT_COST_YUAN = '0'
process.env.POINTS_PER_YUAN = '0'

const nativeFetch = globalThis.fetch
let requests = 0
let mode: 'text' | 'tools' = 'text'
let quoteMode: 'known' | 'missing' | 'malformed' = 'known'
let toolStep = 0
const finalText = '可以先讨论舞蹈的镜头节奏。'
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input))
  assert.equal(url.hostname, 'llm.offline.invalid', 'Only the offline relay may be used')
  if (url.pathname === '/api/pricing') {
    if (quoteMode === 'missing') return new Response('Not Found', { status: 404 })
    if (quoteMode === 'malformed') return Response.json({ data: 'unsupported' })
    return Response.json({
    data: [{ model_name: 'offline-model', model_ratio: 1, completion_ratio: 2, tags: '256K', enable_groups: ['auto'] }],
    group_ratio: { auto: 1 },
    })
  }
  if (url.pathname === '/api/status') return Response.json({ data: { quota_per_unit: 500000, price: 1 } })
  assert.equal(url.pathname, '/v1/responses')
  requests++
  const body = JSON.parse(String(init?.body))
  assert.equal(body.model, 'offline-model')
  let output: object[] = [{
    type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: finalText }],
  }]
  if (mode === 'tools') {
    toolStep++
    if (toolStep === 1) output = [{
      type: 'function_call', call_id: 'read-nodes', name: 'list_nodes',
      arguments: JSON.stringify({ type: null, name: null, page: null, page_size: null }),
    }]
    else {
      assert.equal(toolStep, 2, 'No extra reasoning turn or automatic replay')
      assert.ok(body.input.some((item: { type?: string; call_id?: string }) =>
        item.type === 'function_call_output' && item.call_id === 'read-nodes'), 'The read tool must have executed')
      output = [{
        type: 'function_call', call_id: 'ask-style', name: 'ask_human',
        arguments: JSON.stringify({ question: '希望使用什么画面风格？', options: ['写实', '动画'], why: null, questions: null }),
      }]
    }
  }
  return Response.json({ status: 'completed', output, usage: { input_tokens: 100, output_tokens: 20 } })
}

const { db, users, films, agentPersonas, agentSessions, agentMessages, modelBilling } = await import('../src/db/index.ts')
const { runAgent } = await import('../src/domain/agent.ts')
const { agentCharges, billedConverse } = await import('../src/domain/agent-billing.ts')
const { pointsFor, pointsForTokens, respond, estimatePoints, pricing } = await import('../src/gateway/llm.ts')
const { llmSpend } = await import('../src/db/index.ts')
const { usageAnalysis } = await import('../src/domain/usage-analysis.ts')
const { financeReport } = await import('../src/domain/finance.ts')

try {
  users.upsert({ sub: 'owner', username: 'owner', name: '离线测试', picture: '' }, 'owner')
  users.upsert({ sub: 'member', username: 'member', name: '离线成员', picture: '' }, 'owner')
  users.addCredits('member', 100)
  agentPersonas.save([{ id: 'offline', name: '测试助手', model: 'offline-model', groupName: 'auto', wire: 'responses' }])
  const film = films.create({ title: '零本地汇率回归', ownerSub: 'member' })
  const run = async (sub: string, label: string) => {
    const session = agentSessions.create(sub, film.id, label, 'offline-model', 'auto')
    const events: { type: string }[] = []
    const result = await runAgent({
      user: users.get(sub)!, session, emit: event => events.push(event),
      gate: () => ({ ok: true }), signal: new AbortController().signal,
      deliveryId: label,
    }, '只讨论镜头节奏，暂时不要创建视频卡或生成。')
    assert.equal(result.stopped, false)
    assert.ok(agentSessions.get(session.id)!.ctxTokens > 0, 'Successful responses must update context')
    return { session, events, result }
  }

  // A priced, nonzero-usage response must be saved even with no local rate.
  const before = requests
  const text = await run('member', 'free-text')
  assert.equal(requests, before + 1)
  assert.equal(text.result.points, 0)
  assert.ok(agentMessages.list(text.session.id).some(message => message.text === finalText))
  assert.equal(agentCharges.spent(text.session.id), 0)
  assert.equal(users.get('member')!.credits, 100)
  const saved = db.prepare('SELECT id,state,yuan,snapshot FROM agent_charges WHERE sessionId=?').get(text.session.id)!
  assert.equal(saved.state, 'settled')
  assert.ok(Number(saved.yuan) > 0, 'Retain the actual currency cost even without a point conversion')
  assert.equal(JSON.parse(String(saved.snapshot)).charge, false)
  // A saved successful call must be reusable without another upstream request.
  const replay = await billedConverse({ sub: 'member', sessionId: text.session.id, filmId: film.id, assistant: '测试助手' },
    { model: 'offline-model', groupName: 'auto', input: [] }, String(saved.id))
  assert.equal(replay.text, finalText)
  assert.equal(requests, before + 1)

  mode = 'tools'
  const tools = await run('member', 'free-tools')
  assert.equal(toolStep, 2)
  assert.equal(requests, before + 3)
  assert.ok(agentMessages.list(tools.session.id).some(message => message.role === 'tool' && message.text.startsWith('list_nodes')))
  assert.ok(tools.events.some(event => event.type === 'ask'), 'The question returned by the model must reach the client')
  assert.equal(agentCharges.spent(tools.session.id), 0)
  assert.equal(users.get('member')!.credits, 100)

  // Old charge switches cannot turn an instance-wide custom Key into local billing.
  mode = 'text'
  modelBilling.patch('offline-model', true, 1, 0, 'owner')
  const beforePaid = requests
  const oldPolicy = await run('member', 'legacy-paid-policy')
  assert.equal(requests, beforePaid + 1)
  assert.equal(oldPolicy.result.points, 0)
  assert.equal(agentCharges.spent(oldPolicy.session.id), 0)
  assert.equal(users.get('member')!.credits, 100)
  assert.equal(pointsFor(1), 0)

  // Owner-managed custom credentials do not become dependent on a local rate
  // merely because another user is subject to a model billing policy.
  const owner = await run('owner', 'owner-no-local-charge')
  assert.equal(owner.result.points, 0)
  assert.equal(agentCharges.spent(owner.session.id), 0)

  process.env.POINTS_PER_YUAN = '10'
  assert.equal(pointsForTokens(1), 0, 'A configured legacy exchange rate cannot reactivate local billing')
  const paid = await run('member', 'paid-valid-rate')
  assert.equal(paid.result.points, 0)
  const charged = agentCharges.spent(paid.session.id)
  assert.equal(charged, 0)
  assert.equal(users.get('member')!.credits, 100)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM credit_ledger WHERE sub=? AND delta<0').get('member')!.n, 0)
  const plainResponse = await respond({ text: '离线识图与文字入口回归', model: 'offline-model', groupName: 'auto' })
  assert.equal(plainResponse.text, finalText)
  assert.equal(plainResponse.points, 0)
  assert.ok(plainResponse.yuan !== null && plainResponse.yuan > 0, 'Keep provider cost estimates without converting them to points')
  assert.equal(await estimatePoints(20), null, 'Unknown token charges must not be displayed as free')
  for (const missing of ['missing', 'malformed'] as const) {
    quoteMode = missing
    const quote = await pricing('offline-model', true, 'auto')
    assert.equal(quote.costKnown, false, 'OpenAI compatibility does not require a nonstandard pricing API')
    const beforeUnknown = requests
    const unknown = await run('member', 'unknown-price-' + missing)
    assert.equal(requests, beforeUnknown + 1, 'Missing quotes cannot trigger another model, protocol or request')
    assert.ok(agentMessages.list(unknown.session.id).some(message => message.text === finalText))
    const record = db.prepare('SELECT * FROM agent_charges WHERE sessionId=?').get(unknown.session.id)!
    assert.equal(record.state, 'settled')
    assert.equal(record.costKnown, 0)
    assert.equal(JSON.parse(String(record.result)).yuan, null)
    assert.equal(llmSpend.byUser('member').yuan, null, 'An incomplete total cannot be shown as free')
    assert.equal(llmSpend.recent('member').find(row => row.sessionId === unknown.session.id || row.ref === unknown.session.id)?.yuan, null)
    assert.equal(usageAnalysis(new URLSearchParams(), null, true).summary.yuan, null)
    assert.equal(financeReport(new URLSearchParams({ tab: 'ai' })).summary!.aiYuan, null)
    assert.equal(financeReport(new URLSearchParams()).overview.costs!.yuan, null)
    assert.equal(users.get('member')!.credits, 100)
  }
  console.log('PASS: custom chat, tools, questions and saved-result replay work without any local billing; legacy policies and exchange rates cannot reactivate charging')
} finally {
  globalThis.fetch = nativeFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
