/** 真实 video_cards 工具回归：只用内存源站和 /tmp 数据，不监听、不生成。 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-video-selection-'))
for (const name of Object.keys(process.env)) if (/^(LLM_|POPX_|OIDC_|QWEN_|OPENGW_|BYTEPLUS_)/.test(name)) delete process.env[name]
Object.assign(process.env, { DATA_DIR: dir, POPX_MEDIA_CHANNEL: 'popxtv', POPX_LLM_CHANNEL: 'popxtv',
  POPX_SOURCE_BASE_URL: 'https://video-selection.mock.invalid',
  POPX_SOURCE_SKEY: 'skey_live_' + randomBytes(8).toString('hex') + '_' + randomBytes(32).toString('base64url') })
const common = { declaredAvailable: true, selectable: true, available: null,
  availability: { status: 'unknown', reason: null, retryAt: null }, modes: ['text', 'references'],
  durations: [10], aspectRatios: ['16:9'], maxReferenceImages: 2, maxReferenceVideos: 0, maxReferenceAudios: 0,
  capabilities: { generateAudio: true } }
const fixtures: Record<string, unknown> = {
  '/v1/images/models': { models: [] },
  '/v1/images/operations': { items: [] },
  '/v1/videos/models': { models: [
    { ...common, id: 'mock-veo', label: 'Mock Veo', resolutions: ['720p', '1080p'] },
    { ...common, id: 'mock-minimax-fast', label: 'Mock MiniMax Fast', resolutions: ['768p'] },
  ] },
  '/v1/videos/enhance/config': { enabled: false },
}
const fetchBefore = globalThis.fetch
const requests: string[] = []
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input))
  assert.equal(url.origin, 'https://video-selection.mock.invalid')
  assert.equal(init?.method ?? 'GET', 'GET', '只允许只读目录，不得提交或调用助手模型')
  assert(Object.hasOwn(fixtures, url.pathname), '意外路径 ' + url.pathname)
  requests.push(url.pathname)
  return Response.json(fixtures[url.pathname])
}
let db: import('node:sqlite').DatabaseSync | undefined
try {
  const data = await import('../src/db/index.ts')
  db = data.db
  const { AGENT_TOOLS, parseToolArgs } = await import('../src/domain/agent.ts')
  const { EMPTY_PREFS, sessionPrefs } = await import('../src/domain/user-prefs.ts')
  const user = data.users.upsert({ sub: 'mock-selection', username: 'mock-selection', name: 'mock', picture: '' }, '')
  const film = data.films.create({ title: 'Model selection', ownerSub: user.sub, draftVideoModel: 'mock-veo' })
  const session = data.agentSessions.create(user.sub, film.id, 'Model selection', '', '')
  const anchor = data.nodes.create(film.id, { type: 'image', name: '角色定妆', params: { prompt: '角色' } })
  const ctx = { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }), turnTexts: [] }
  const tool = AGENT_TOOLS.find(t => t.name === 'video_cards')!
  const args = { model: null as string | null, resolution: '768p', group: null, steps: null,
    items: [{ name: '10秒宣传', prompt: '参考{{Node ' + anchor.id + '}}，燃系快切宣传', seconds: 10, refs: [anchor.id], firstFrame: null }] }
  const before = data.nodes.list(film.id).length
  await assert.rejects(tool.run(args, ctx as never), /model 未指定.*mock-veo.*768p.*本次没有建卡或提交生成/)
  assert.equal(data.nodes.list(film.id).length, before)
  data.agentMessages.add(session.id, 'assistant', '现在选性价比最高的 Mock MiniMax Fast，按 768p 建卡。')
  const announced = await tool.run(args, ctx as never) as { 卡: { id: string }[] }
  assert.equal(data.nodes.get(announced.卡[0]!.id)!.params.model, 'mock-minimax-fast', '同轮助手已明确选定模型时，model:null 也应确定性落下，不依赖下一轮 LLM 纠错')
  assert.equal(data.nodes.get(announced.卡[0]!.id)!.params.resolution, '768p')
  sessionPrefs.snapshot(session.id, { ...EMPTY_PREFS, video: 'mock-minimax-fast', resolution: '768p' })
  const preferred = await tool.run(args, ctx as never) as { 卡: { id: string }[] }
  assert.equal(preferred.卡.length, 1)
  assert.equal(data.nodes.get(preferred.卡[0]!.id)!.params.model, 'mock-minimax-fast', '预检与实际写卡使用同一偏好模型')
  assert.equal(data.nodes.get(preferred.卡[0]!.id)!.params.resolution, '768p')
  await assert.rejects(tool.run({ ...args, model: 'mock-veo' }, ctx as never), /Mock Veo.*768p/)
  const explicit = await tool.run({ ...args, model: 'mock-minimax-fast' }, ctx as never) as { 卡: { id: string }[] }
  assert.equal(data.nodes.get(explicit.卡[0]!.id)!.params.model, 'mock-minimax-fast')
  const parsed = parseToolArgs('{"model": MiniMax-H3-Fast, "resolution": 768p, "group": null}')
  assert.equal(parsed.model, 'MiniMax-H3-Fast', '可安全补引号的模型 id 必须保留，不能变成 null')
  assert.equal(parsed.resolution, '768p')
  assert.throws(() => parseToolArgs('{"model": MiniMax-H3-Fast, "resolution": 768p, "group": 300英雄宣传}'))
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM artifacts').get()!.n), 0, '仅建卡，不产生媒体任务')
  assert(requests.every(path => !path.endsWith('/jobs')))
  assert.match(JSON.stringify(tool.parameters), /本轮已明确选定模型/)
  console.log('✓ 视频建卡选型：明确模型/会话偏好/默认分辨率错配/JSON字符串保留/零生成回归通过')
} finally {
  globalThis.fetch = fetchBefore
  db?.close()
  rmSync(dir, { recursive: true, force: true })
}
