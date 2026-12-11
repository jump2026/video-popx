/**
 * read_node 读图片卡把画面附上（2026-10-11，见 src/domain/agent-vision.ts）。
 *
 * 守四件事：
 * 1. 看得见图的底座：read_node 那一步结果后面紧跟一条带 input_image 的用户消息，「画面」一格写明附在第几张；
 * 2. 附图只进这一趟、不落库 —— 下一句话重放历史时没有图，库里也没有 base64；
 * 3. 看不见图的底座（不在 SEES 里）：一张图都不送（送了就是整发 400），「画面」一格指去 look_at；
 * 4. look_at 用会话自己的底座看成一次，这一位就算验过，之后 read_node 也给它附图。
 * 隔离库、假中转，不花钱。
 */
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const dir = mkdtempSync('/tmp/popxtv-read-images-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-only'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol,瞎子:text-only-x'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'
mkdirSync(join(dir, 'uploads', 't'), { recursive: true })
copyFileSync(new URL('../assets/covers/genre/comedy-v2.webp', import.meta.url), join(dir, 'uploads', 't', 'a.webp'))

const originalFetch = globalThis.fetch
let script: (body: any, n: number) => any[] = () => []
const bodies: any[] = []
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith('/api/pricing')) return Response.json({ data: ['gpt-5.6-sol', 'text-only-x'].map((model_name) => ({ model_name,
    model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K', enable_groups: ['auto'] })), group_ratio: { auto: 1 } })
  if (String(url).endsWith('/api/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
  assert.ok(String(url).endsWith('/responses'))
  const body = JSON.parse(String(init?.body))
  bodies.push(body)
  const out = script(body, bodies.length)
  return Response.json({ status: 'completed', output: out.length ? out : [{ type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: '看到了。' }] }] })
}
const { users, films, canvases, nodes, agentSessions, agentMessages, db } = await import('../src/db/index.ts')
const { runAgent } = await import('../src/domain/agent.ts')
const { canSee, noteSees } = await import('../src/domain/agent-vision.ts')
const user = users.upsert({ sub: 'read-img', username: 'read-img', name: 'test', picture: '' }, '')
const film = films.create({ title: 'read-img', ownerSub: user.sub })
const canvas = canvases.defaultId(film.id)
nodes.create(film.id, { id: 'img_a', type: 'upload', name: '女主定妆', canvasId: canvas, params: { path: 'uploads/t/a.webp' } })
nodes.create(film.id, { id: 'txt_b', type: 'text', name: '设定', canvasId: canvas, params: { text: '一段设定' } })
const readCall = { type: 'function_call', call_id: 'read-1', name: 'read_node', arguments: JSON.stringify({ nodeIds: ['img_a', 'txt_b'], cursor: null }) }
const images = (input: any[]) => input.filter((i) => Array.isArray(i.content) && i.content.some((c: any) => c.type === 'input_image'))
const ctxOf = (model: string) => {
  const session = agentSessions.create(user.sub, film.id, 'test', model, 'auto')
  return { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }) }
}
try {
  /* 1 + 2：看得见的底座 */
  const ctx = ctxOf('gpt-5.6-sol')
  script = (_b, n) => (n === 1 ? [readCall] : [])
  await runAgent(ctx as any, '看看女主那张图画的什么', {})
  assert.equal(bodies.length, 2)
  const second = bodies[1].input as any[]
  const outAt = second.findIndex((i) => i.type === 'function_call_output' && i.call_id === 'read-1')
  assert.ok(outAt >= 0)
  const result = JSON.parse(second[outAt].output)
  const cards = result.卡 as any[]
  assert.match(cards.find((c) => c.id === 'img_a').画面, /附在这一步结果后面（第 1 张）/)
  assert.equal(cards.find((c) => c.id === 'txt_b').画面, undefined, 'Text cards have no picture field')
  const shown = images(second)
  assert.equal(shown.length, 1, 'One image message after the tool results')
  assert.ok(second.indexOf(shown[0]) > outAt, 'Images follow the tool output, not precede it')
  const parts = shown[0].content.filter((c: any) => c.type === 'input_image')
  assert.equal(parts.length, 1)
  assert.match(parts[0].image_url, /^data:image\/jpeg;base64,/)
  const stored = agentMessages.list(ctx.session.id).map((m) => m.items).join('')
  assert.ok(!stored.includes('data:image'), 'Attached pictures are not persisted')
  script = () => []
  await runAgent(ctx as any, '好的', {})
  assert.equal(images(bodies[2].input).length, 0, 'The next user turn replays history without the pictures')

  /* 3：看不见图的底座，一张不送 */
  assert.equal(canSee('text-only-x'), false)
  const blind = ctxOf('text-only-x')
  const from = bodies.length
  script = (_b, n) => (n === from + 1 ? [readCall] : [])
  await runAgent(blind as any, '看看女主那张图画的什么', {})
  for (const b of bodies.slice(from)) assert.equal(images(b.input).length, 0, 'Never send images to an unverified model')
  const blindOut = JSON.parse((bodies[from + 1].input as any[]).find((i) => i.call_id === 'read-1' && i.type === 'function_call_output').output)
  assert.match(blindOut.卡.find((c: any) => c.id === 'img_a').画面, /look_at/)

  /* 3b：卡长到要分段 —— 续读要读得完。「画面」一格首段写「附在后面」、续读那步写「附过了」，
     它要是进了分段原文，两次序列化对不上，游标永远「内容已变化」（10-11 审计查出来的） */
  const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
  nodes.create(film.id, { id: 'img_long', type: 'upload', name: '长卡', canvasId: canvas, params: { path: 'uploads/t/a.webp', prompt: '很长的说明。'.repeat(1500) } })
  const readNode = AGENT_TOOLS.find((t) => t.name === 'read_node')!
  const pctx = { ...ctxOf('gpt-5.6-sol'), toolResultBudgetTokens: 2000, readImages: [] as any[] }
  let seg: any = await readNode.run({ nodeIds: ['img_long'], cursor: null } as never, pctx as never)
  assert.equal(seg.分段读取, true, 'Long card is paged')
  assert.match(seg.画面.img_long, /附在这一步结果后面/, 'Picture note sits outside the paged text')
  assert.equal(pctx.readImages.length, 1)
  let text = seg.原文片段, hops = 0
  while (seg.cursor) {
    pctx.readImages = []
    seg = await readNode.run({ nodeIds: ['img_long'], cursor: seg.cursor } as never, pctx as never)
    assert.ok(!seg.内容已变化, 'Continuation is not invalidated by the picture note')
    assert.match(seg.画面.img_long, /附过了/)
    text += seg.原文片段; hops++
  }
  assert.ok(hops >= 1)
  assert.equal(JSON.parse(text).id, 'img_long', 'Pages splice back into the full JSON')

  // 事故：cursor=false 的读卡失败后仍把图送进下一轮，触发另一道视觉能力拦截。
  for (const cursor of [false, true, 0, 'not-a-cursor']) {
    const invalidCtx = { ...ctxOf('gpt-5.6-sol'), readImages: [] as any[] }
    await assert.rejects(readNode.run({ nodeIds: ['img_a'], cursor } as never, invalidCtx as never), /cursor|游标/)
    assert.equal(invalidCtx.readImages.length, 0, 'Failed read must not publish images')
  }
  const invalidStart = bodies.length
  const events: any[] = []
  const repeatedCtx = { ...ctxOf('gpt-5.6-sol'), emit: (event: unknown) => { events.push(event) } }
  script = (_b, n) => [{ ...readCall, call_id: 'invalid-read-' + n,
    arguments: JSON.stringify({ nodeIds: ['img_a'], cursor: false }) }]
  await runAgent(repeatedCtx as any, '看看这张参考图', {})
  assert.equal(bodies.length - invalidStart, 3, 'Stop after three identical preflight errors instead of seven paid corrections')
  assert(events.some(e => e.type === 'text' && e.message.includes('连续三次未通过相同校验')))
  for (const body of bodies.slice(invalidStart)) assert.equal(images(body.input).length, 0, 'Invalid cursor must not leak images into the next turn')
  const invalidOutput = bodies[invalidStart + 1].input.find((i: any) => i.type === 'function_call_output')
  assert.equal(JSON.parse(invalidOutput.output).可修正, true, 'Read preflight is explicit and correctable')

  /* 4：look_at 用它自己看成了一次 → 记为看得见 */
  noteSees('text-only-x')
  assert.equal(canSee('text-only-x'), true)
  console.log('PASS: read_node attaches image cards for seeing models only, after the tool output, without persisting them')
} finally {
  globalThis.fetch = originalFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
