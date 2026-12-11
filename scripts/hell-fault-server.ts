/** Disposable real HTTP server with a deterministic, delayed model. Never contacts external services. */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
if (!process.env.DATA_DIR?.startsWith('/tmp/popxtv-hell-ui-')) throw new Error('Disposable DATA_DIR required')
const dir = process.env.DATA_DIR
if(!process.env.RECHARGE_CATALOG_TEST)process.env.TOPUP_CATALOG_ROLLOUT='legacy'
if (process.env.BILLING_FAKE_PAY) {
 process.env.POPX_OPEN_PAY_CLIENT_ID='simulation';process.env.POPX_OPEN_PAY_CLIENT_SECRET='simulation';process.env.POPX_OPEN_PAY_BASE_URL='https://simulation.invalid/pay';process.env.POINTS_PER_YUAN='8'
}
process.env.LLM_API_KEY = 'simulation-only'
process.env.LLM_DEFAULT_API_KEY = 'simulation-only'
process.env.POPX_GENERATION_API_KEY = 'simulation-only'
process.env.LLM_BASE_URL = 'https://simulation.invalid/v1'
process.env.POPX_API_BASE = 'https://simulation.invalid'
const store = await import('../src/db/index.ts')
const { seedBuiltins } = await import('../src/domain/skills.ts')
seedBuiltins()
const metadata = join(dir, 'fixture.json')
if (!existsSync(metadata)) {
  store.users.upsert({ sub: 'ui-test', username: 'ui-test', name: '模拟', picture: '' }, 'ui-test')
  store.agentPersonas.save([
    { id: 'shasha', name: '莎莎', groupName: 'auto', model: 'doubao-seed-2.1-pro', wire: 'responses' },
    { id: 'timi', name: '媞米', groupName: 'default', model: 'grok-4.6', wire: 'responses' },
    ...(process.env.ASSISTANT_CARD_TEST ? [{ id:'peiji',name:'佩姬',groupName:'default',model:'gpt-5.6-sol',wire:'responses' }] : []),
  ])
  const film = store.films.create({ title: 'HELL GRIND 故障模拟', ownerSub: 'ui-test' })
  const sessions = store.agentList().map((p) => {
    const s = store.agentSessions.create('ui-test', film.id, `${p.name}故障测试`, p.model, p.groupName)
    store.agentSessionGuidance.replace(s.id, process.env.HELL_EMPTY_SKILL ? [] : ['builtin-film-director'])
    return { id: s.id, name: p.name }
  })
  writeFileSync(metadata, JSON.stringify({ filmId: film.id, cookie: store.sessions.create('ui-test'), sessions }), { mode: 0o600 })
}
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const body = JSON.parse(String(init?.body || '{}'))
  if (process.env.BILLING_FAKE_PAY && url.pathname === '/pay/orders') {
    appendFileSync(join(dir,'fake-pay.jsonl'),JSON.stringify(body)+'\n')
    return Response.json({orderId:'mock-'+body.outTradeNo,amount:body.amount,qrUrl:'https://simulation.invalid/checkout',status:'pending',credited:false})
  }
  if (process.env.BILLING_FAKE_PAY && url.pathname.startsWith('/pay/orders/')) {
    const orderId=url.pathname.split('/').at(-1)
    const states=process.env.RECHARGE_CATALOG_TEST&&existsSync(join(dir,'pay-states.json'))?JSON.parse(readFileSync(join(dir,'pay-states.json'),'utf8')):{}
    const status=process.env.RECHARGE_CATALOG_TEST?(states[orderId!]||'pending'):'credited'
    return Response.json({orderId,status,credited:status==='credited'})
  }
  if (url.pathname.endsWith('/pricing')) return Response.json({ data: ['doubao-seed-2.1-pro','grok-4.6','gpt-5.6-sol'].map((model_name) => ({ model_name, model_ratio: 1, completion_ratio: 1, enable_groups: ['auto','default'] })), group_ratio: { auto: 1, default: 1 } })
  if (url.pathname.endsWith('/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
  if (/\/(models|channels|operations)$/.test(url.pathname)) return Response.json({ items: [] })
  if (!url.pathname.endsWith('/responses')) return Response.json({ error: 'Simulation blocks external network' }, { status: 422 })
  const serial = JSON.stringify(body.input || [])
  const inputs = body.input || []
  const lastUser = inputs.findLastIndex((x: any) => x.role === 'user' && !JSON.stringify(x).includes('官方指导型 Skill'))
  const hasTool = inputs.slice(lastUser + 1).some((x: any) => x.type === 'function_call_output')
  const main = (body.tools || []).some((x: any) => x.name === 'list_nodes')
  const taskText = JSON.stringify(inputs[lastUser] || {})
  if (main && taskText.includes(':error')) return Response.json({ error: { message: 'insufficient_quota (simulated)' } }, { status: 403 })
  const recovering = String(body.instructions || '').includes('恢复阶段画布只读') || serial.includes('服务重启')
  appendFileSync(join(dir, 'requests.jsonl'), JSON.stringify({ at: Date.now(), model: body.model, main, hasTool,
    guidance: serial.includes('官方指导型 Skill'), recovering, pid: process.pid, input: inputs }) + '\n')
  const text = hasTool ? '模拟检查完成，沿用 HELL GRIND；没有生成素材或视频。' : '我正在检查当前画布并沿用导演规则。'
  let item = main && !hasTool
    ? { type: 'function_call', call_id: 'sim-' + crypto.randomUUID(), name: 'list_nodes', arguments: '{"type":null,"name":null}' }
    : { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }
  if (main && !hasTool && taskText.includes(':ask')) item = { type: 'function_call', call_id: 'sim-' + crypto.randomUUID(), name: 'ask_human', arguments: JSON.stringify({ question: '模拟验收是否满意？', options: ['满意', '需要修改'], why: null }) }
  if (main && !hasTool && taskText.includes(':confirm')) item = { type: 'function_call', call_id: 'sim-' + crypto.randomUUID(), name: 'run_node', arguments: JSON.stringify({ nodeId: 'simulation-not-generated' }) }
  const enc = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(enc.encode('data: ' + JSON.stringify(event) + '\n\n'))
      try {
        await delay(main ? 1500 : 10, undefined, { signal: init?.signal || undefined })
        send({ type: 'response.output_text.delta', delta: text.slice(0, 8) })
        await delay(main ? 4500 : 10, undefined, { signal: init?.signal || undefined })
        send({ type: 'response.output_item.done', output_index: 0, item })
        send({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 100, output_tokens: 20 } } })
        controller.close()
      } catch (error) { controller.error(error) }
    },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
}
await import('../src/server.ts')
