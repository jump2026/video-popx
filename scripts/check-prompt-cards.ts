/** show_optimized_prompts 的本地回归：出卡、写回节点、promptMode 拨 manual、回放能恢复卡；不访问网关、不下单。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-pcards-'))
process.env.DATA_DIR = dir
process.env.POPX_GENERATION_API_KEY = 'local-test-key'
process.env.POPX_API_BASE = 'https://gateway.invalid'
process.env.LLM_API_KEY = 'local-test-key'
process.env.LLM_BASE_URL = 'https://gateway.invalid/v1'

try {
  const { films, nodes, users } = await import('../src/db/index.ts')
  const { AGENT_TOOLS, promptCardsOf, promptCardsFromItems } = await import('../src/domain/agent.ts')

  users.upsert({ sub: 'tester', username: 'tester', name: '测试', picture: '' }, 'test')
  const film = films.create({ title: '卡片测试', logline: '', ownerSub: 'tester' })
  const v = nodes.create(film.id, { type: 'video', name: '第 1 镜 视频', params: { promptMode: 'auto', prompt: '' } })
  const t = nodes.create(film.id, { type: 'text', name: '一段文本', params: { content: 'x' } })

  const tool = AGENT_TOOLS.find((x) => x.name === 'show_optimized_prompts')
  assert.ok(tool, '工具要在表里')
  assert.equal(tool!.mutates, true)
  const ctx = {
    user: users.get('tester')!, session: { id: 's1', filmId: film.id, canvasId: null },
    emit() {}, gate: () => ({ ok: true }), signal: new AbortController().signal,
  } as never
  const prompt = '<少年>站在站台，鼓点落下时转身；结束时：<少年>正对镜头定格。\n深夜地铁站台，冷白灯管。\n冷调高对比。\n中近景，小幅横移。\n音乐（鼓组）；无台词；音效 <列车进站>。'
  const out = await tool!.run({
    items: [
      { prompt, nodeId: v.id, title: '第 1 镜 · 转身定格' },
      { prompt: '只出卡不写回的一条', nodeId: null, title: null },
      { prompt: '写到文本卡上试试', nodeId: t.id, title: null },
      { prompt: '   ', nodeId: null, title: null },
    ],
  }, ctx) as Record<string, unknown>

  const cards = promptCardsOf(out)
  assert.equal(cards.length, 3, '空 prompt 那条丢掉，其余三条都出卡')
  assert.equal(cards[0]!.written, true)
  assert.equal(cards[0]!.nodeId, v.id)
  assert.equal(cards[0]!.nodeName, '第 1 镜 视频')
  assert.equal(cards[1]!.written, false)
  assert.equal(cards[1]!.nodeId, null)
  assert.equal(cards[2]!.written, true, '文本卡有 prompt 框：写回 prompt，但不碰它没有的 promptMode')
  assert.equal(nodes.get(t.id)!.params.prompt, '写到文本卡上试试')
  assert.equal(nodes.get(t.id)!.params.promptMode, undefined)
  assert.ok(String(out.交了).includes('3 张') && String(out.交了).includes('2 张已写回'))
  assert.ok(Array.isArray(out.没写回的原因) && (out.没写回的原因 as string[]).length === 1, '只剩空 prompt 那一条要解释')

  const after = nodes.get(v.id)!
  assert.equal(after.params.prompt, prompt, '正文原样写回')
  assert.equal(after.params.promptMode, 'manual', '写回后提示词来源拨成只用我写的')

  // 回放：从落库形状（function_call_output.output = packResult(out)）里恢复
  const items = [{ type: 'function_call_output', call_id: 'c1', output: JSON.stringify(out) }]
  const replayed = promptCardsFromItems('show_optimized_prompts', JSON.stringify(items))
  assert.equal(replayed.length, 3)
  assert.equal(replayed[0]!.prompt, prompt)
  assert.equal(promptCardsFromItems('read_node', JSON.stringify(items)).length, 0, '别的工具不出卡')

  await assert.rejects(tool!.run({ items: [] }, ctx), /空的/)

  const { CANVAS_JS, CANVAS_CSS } = await import('../src/web/canvas.ts')
  assert.ok(CANVAS_JS.includes('function agtCardsHtml') && CANVAS_JS.includes("show_optimized_prompts: '提示词优化'"))
  assert.ok(CANVAS_CSS.includes('#agt .a-pc-b{') && CANVAS_CSS.includes('max-height:375px'))
  console.log('✓ 提示词卡：出卡 / 写回 / manual / 回放恢复 / 前端渲染都在')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
