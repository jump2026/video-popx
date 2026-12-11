/** In-memory source contract; no listener, real credentials, provider or paid requests. */
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const dir = mkdtempSync('/tmp/popxtv-source-vision-')
for (const name of Object.keys(process.env)) {
  if (/^(LLM_|POPX_|OIDC_)/.test(name)) delete process.env[name]
}
process.env.DATA_DIR = dir
process.env.POPX_LLM_CHANNEL = 'popxtv'
process.env.POPX_SOURCE_ALLOW_INSECURE = '1'
process.env.POPX_SOURCE_BASE_URL = 'http://127.0.0.1:43991'
process.env.POPX_SOURCE_SKEY = 'skey_live_mock_vision_offline_only'
process.env.LLM_API_KEY = 'mock-custom-must-not-be-used'
process.env.LLM_BASE_URL = 'http://127.0.0.1:1/v1'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'
const chat = 'gpt-5.6-sol' // Present in the old local allowlist, absent from source vision evidence.
const eye = 'mock-source-visual'
const alias = 'doubao-seed-2-1-pro-260628'
let chatVision = false
let defaultVision: string | null = eye
let failingLook = false
let directoryFails = false
let script: ((body: Record<string, any>, n: number) => Record<string, unknown>[]) | undefined
const requests: { model: string; input: Record<string, any>[] }[] = []
const originalFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  assert.equal(url.origin, process.env.POPX_SOURCE_BASE_URL, 'Never fall back to custom credentials')
  if (url.pathname === '/v1/models') {
    if (directoryFails) return Response.json({ error: { code: 'provider_unavailable', message: 'mock' } }, { status: 503 })
    return Response.json({ defaults: { chat, vision: defaultVision, webSearch: null }, data: [
      { id: chat, vision: chatVision, tools: true, preferredProtocol: 'responses' },
      { id: eye, vision: true, tools: true, preferredProtocol: 'responses' },
      { id: alias, vision: true, tools: true, preferredProtocol: 'responses' },
    ] })
  }
  if (url.pathname === '/api/pricing') return Response.json({ data: [chat, eye, alias].map(model => ({ model, input: 1, cached: 0, output: 1 })) })
  assert.equal(url.pathname, '/v1/responses', 'Only source Responses allowed')
  const body = JSON.parse(String(init?.body))
  requests.push(body)
  if (failingLook) return Response.json({ error: { code: 'provider_unavailable', message: 'mock', requestId: 'req_vision_failure' } }, { status: 503 })
  const output = script?.(body, requests.length) ?? [{ type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: 'mock 看图结果' }] }]
  return Response.json({ status: 'completed', output,
    usage: { input_tokens: 15, output_tokens: 5 } })
}
mkdirSync(join(dir, 'uploads', 'test'), { recursive: true })
copyFileSync(new URL('../assets/covers/genre/comedy-v2.webp', import.meta.url), join(dir, 'uploads', 'test', 'a.webp'))

const data = await import('../src/db/index.ts')
const { AGENT_TOOLS, runAgent } = await import('../src/domain/agent.ts')
const { canSee, noteSees } = await import('../src/domain/agent-vision.ts')
const { sourceModelCatalog, resetSourceCatalog } = await import('../src/source/catalog.ts')
const { resetSourceSnapshots } = await import('../src/source/snapshot.ts')
const { recordCheck } = await import('../src/source/config.ts')
const { resetPricingCache, prepareSourceRespond, converse } = await import('../src/gateway/llm.ts')
const read = AGENT_TOOLS.find(t => t.name === 'read_node')!
const look = AGENT_TOOLS.find(t => t.name === 'look_at')!
const user = data.users.upsert({ sub: 'source-vision', username: 'mock', name: 'Mock', picture: '' }, '')
const film = data.films.create({ title: 'source-vision', ownerSub: user.sub })
const canvasId = data.canvases.defaultId(film.id)
data.nodes.create(film.id, { id: 'img-a', canvasId, type: 'upload', name: '参考图', params: { path: 'uploads/test/a.webp' } })
const ctxOf = (model = chat) => {
  const session = data.agentSessions.create(user.sub, film.id, 'mock', model, 'auto')
  session.autoSpend = 1
  data.agentSessions.patch(session.id, { autoSpend: 1 })
  return { user, session, emit: (_event: unknown) => {}, signal: new AbortController().signal,
    gate: () => ({ ok: true }), readImages: [] as { name: string; file: string }[] }
}
const reset = () => {
  resetPricingCache(); resetSourceCatalog(); resetSourceSnapshots(); recordCheck('connected', '')
  requests.length = 0; script = undefined
}
const lookArgs = { nodeIds: ['img-a'], mediaIds: [''], question: '描述图中的角色特征' }
try {
  await sourceModelCatalog()
  assert.equal(canSee(chat), false, 'Local historical evidence cannot override source vision=false')
  noteSees(chat)
  assert.equal(canSee(chat), false, 'Runtime success cache cannot grant source vision capability')
  assert.equal(canSee(eye), true, 'New model with explicit source vision support need not be hardcoded')
  assert.equal(canSee('doubao-seed-2.1-pro'), true, 'Source aliases resolve to the canonical declared model')
  const blind = ctxOf()
  const metadata = await read.run({ nodeIds: ['img-a'], cursor: null }, blind) as any
  assert.equal(metadata.id, 'img-a')
  assert.match(metadata.画面, /没附图.*未确认.*look_at/)
  assert.equal(blind.readImages.length, 0, 'Metadata is readable without attaching unsupported images')
  assert.equal(requests.length, 0, 'Reading metadata never sends a paid source request')

  const seeing = ctxOf(eye)
  const positive = await read.run({ nodeIds: ['img-a'], cursor: null }, seeing) as any
  assert.match(positive.画面, /附在这一步/)
  assert.equal(seeing.readImages.length, 1)
  for (const cursor of [false, 'invalid']) {
    const invalid = ctxOf(eye)
    await assert.rejects(read.run({ nodeIds: ['img-a'], cursor }, invalid), /cursor|游标/)
    assert.equal(invalid.readImages.length, 0, 'Failed cursor validation cannot leak images')
  }
  await assert.rejects(look.run({ ...lookArgs, nodeIds: [''], mediaIds: [' '] }, ctxOf()), /至少要给一个/)
  assert.equal(requests.length, 0)
  const delegated = await look.run(lookArgs, ctxOf()) as any
  assert.equal(requests.length, 1, 'Blank optional media placeholder does not cause a seven-turn correction loop')
  assert.equal(requests[0]!.model, eye, 'Choose only the source-declared default visual model')
  assert.equal(delegated.谁看的, eye)
  assert.match(delegated.换过底座, /默认视觉模型.*代看/)
  assert(requests[0]!.input.some(i => i.content?.some((part: any) => part.type === 'input_image')))

  reset(); chatVision = true
  await sourceModelCatalog()
  assert.equal((await prepareSourceRespond({ model: chat, text: 'explicit', images: [{ bytes: Buffer.from([0]), mime: 'image/png' }] })).model, chat,
    'An explicit declared model must not be silently replaced by the visual default')
  const own = await look.run({ ...lookArgs, mediaIds: null }, ctxOf()) as any
  assert.equal(own.谁看的, chat)
  assert.equal(own.换过底座, undefined)
  assert.equal(requests[0]!.model, chat)

  reset(); chatVision = false; defaultVision = null
  await sourceModelCatalog()
  await assert.rejects(look.run(lookArgs, ctxOf()), /默认视觉模型.*未发送看图请求/)
  assert.equal(requests.length, 0, 'Explicit null default cannot select another capable model')
  await assert.rejects(converse({ model: chat, input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,AA==' }] }] }), /视觉能力/)
  assert.equal(requests.length, 0, 'Final source vision guard remains enabled')

  const noVisionCtx = ctxOf()
  const events: any[] = []
  noVisionCtx.emit = e => { events.push(e) }
  script = (_body, n) => [{ type: 'function_call', call_id: 'look-' + n, name: 'look_at', arguments: JSON.stringify(lookArgs) }]
  await runAgent(noVisionCtx, '看看参考图中的角色', {})
  assert.equal(requests.length, 3, 'Repeated capability preflight errors stop after three attempts')
  assert(requests.every(r => r.model === chat), 'Only mock conversation requests, no visual request')
  assert(events.some(e => e.type === 'text' && e.message.includes('连续三次未通过相同校验')))
  const outputs = data.agentMessages.list(noVisionCtx.session.id).flatMap(m => JSON.parse(m.items))
    .filter((i: any) => i.type === 'function_call_output')
  assert.equal(outputs.length, 3)
  for (const output of outputs) assert.equal(JSON.parse(output.output).未执行, true)

  reset(); defaultVision = eye; failingLook = true
  await assert.rejects(look.run(lookArgs, ctxOf()), /provider_unavailable/)
  assert.equal(requests.length, 1, 'Source visual failure cannot trigger a second-model request')
  assert.equal(requests[0]!.model, eye)
  failingLook = false

  reset(); directoryFails = true
  const disconnected = ctxOf()
  assert.equal((await read.run({ nodeIds: ['img-a'], cursor: null }, disconnected) as any).id, 'img-a')
  assert.equal(disconnected.readImages.length, 0, 'Directory outage still allows metadata reads')
  await assert.rejects(look.run(lookArgs, ctxOf()), /目录.*未发送看图请求/)
  assert.equal(requests.length, 0)

  directoryFails = false; reset()
  assert.equal(canSee(eye), false, 'Cleared or expired source catalogue cannot reuse vision evidence')
  console.log('PASS source Agent vision: metadata, capability isolation, blank selectors, cursor rollback, declared delegation, null defaults, bounded correction and no paid fallback')
} finally {
  globalThis.fetch = originalFetch
  data.db.close()
  rmSync(dir, { recursive: true, force: true })
}
