/**
 * 自部署 MiniMax-H3 的采样步数，四个入口能不能说、能不能控（2026-10-14 用户要的）：
 * 画布助手 video_cards / update_cards 的 steps、list_models 那一栏；用户的 AI（远程 CLI --set → POST /graph）；本机 pop node set。
 * 每条都 dry-run 跑卡，看**真要发给网关的请求**里步数是多少 —— 一单不下、一分钱不花；要联网读模型目录。全新临时库，不碰线上。
 *
 *   node --env-file-if-exists=.env scripts/probe-inference-steps.ts
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { createServer as netServer } from 'node:net'

const dir = mkdtempSync('/tmp/popx-steps-')
process.env.DATA_DIR = dir
const { users, films, nodes, tokens, artifacts, db } = await import('../src/db/index.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
const { runNode } = await import('../src/domain/run.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { discover } = await import('../src/gateway/client.ts')
const owner = users.upsert({ sub: 'steps-owner', username: 'stepsowner', name: '所有者', picture: '' }, 'stepsowner')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
const film = films.create({ title: '采样步数', ownerSub: owner.sub })
const d = await discover()
const SELF = d.videoModels.find((m) => (m.inferenceSteps ?? []).length)
assert.ok(SELF, '网关目录里得有一条报了 inferenceSteps 的模型（自部署 H3）')
const OFFICIAL = d.videoModels.find((m) => !(m.inferenceSteps ?? []).length && m.modes.includes('text'))!
const range = SELF.inferenceSteps!, top = Math.max(...range)
/* 视频卡挂一张已经出了图的参考卡：没挂参考的第一次会被退回提醒；参考卡没出图的话，干跑会先停在它身上、轮不到视频卡 */
const refId = 'steps-ref-img'
applyOps(film.id, [{ op: 'addNode', node: { id: refId, type: 'image', name: '参考图', params: { prompt: '橘猫' } } }] as never)
mkdirSync(`${dir}/films/${film.id}`, { recursive: true })
writeFileSync(`${dir}/films/${film.id}/ref.png`, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
const refArt = artifacts.create({ nodeId: refId, filmId: film.id, kind: 'image', model: 'fixture', prompt: '', params: {} })
artifacts.patch(refArt.id, { status: 'completed', path: `films/${film.id}/ref.png`, points: 0 })

const ctx = {
  user: owner, emit: () => {}, gate: () => ({ ok: true }), signal: new AbortController().signal, turnTexts: ['采样步数调到 30'],
  session: { id: 'steps', ownerSub: owner.sub, filmId: film.id, canvasId: null, autoSpend: 0, autonomy: 'balanced', model: '', groupName: '' } as never,
}
const tool = (name: string) => AGENT_TOOLS.find((t) => t.name === name)!
const wire = async (nodeId: string) => {
  let line = ''
  await runNode(nodeId, { dryRun: true, userId: owner.sub, onEvent: (e) => { if (e.type === 'note' && e.message.startsWith('[dry-run]')) line = e.message } })
  assert.ok(line, '干跑没走到视频卡：' + nodeId)
  const body = JSON.parse(line.match(/\{.*\}$/)?.[0] ?? '{}') as Record<string, unknown>
  return body.numInferenceSteps ?? null
}
const card = async (model: string, steps: number | null) => {
  const args = { items: [{ name: 'c' + Math.random().toString(36).slice(2, 6), prompt: '一只橘猫在窗台上伸懒腰，阳光洒在毛上', seconds: 5, refs: [refId], firstFrame: null }],
    model, resolution: null, steps, group: null }
  const r = await tool('video_cards').run(args as never, ctx as never) as Record<string, unknown>
  const made = r.卡 as { id: string }[] | undefined
  const id = made?.[0]?.id ?? (JSON.stringify(r).match(/"id":"([0-9a-f-]{36})"/)?.[1])
  assert.ok(id, 'video_cards 没回卡 id：' + JSON.stringify(r).slice(0, 300))
  return { id: id!, r }
}

// ① 画布助手：list_models 只在自部署那条下面列「采样步数」
const lm = JSON.stringify(await tool('list_models').run({ kind: 'video' } as never, ctx as never))
assert.ok(lm.includes('采样步数') && lm.includes(`${Math.min(...range)}–${top}`), 'list_models 列出采样步数和范围')
assert.equal(lm.split('"采样步数"').length - 1, d.videoModels.filter((m) => (m.inferenceSteps ?? []).length).length, '只有报了 inferenceSteps 的模型才有这一栏')
// ② video_cards 填 30 → 卡上 30 → 发出去 30
const a = await card(SELF.id, 30)
assert.equal(nodes.get(a.id)!.params.numInferenceSteps, 30)
assert.equal(await wire(a.id), 30, '画布助手 video_cards steps=30 → 请求里 30')
// ③ 超范围 → 对到最近一档并说明
const b = await card(SELF.id, top + 20)
assert.equal(nodes.get(b.id)!.params.numInferenceSteps, top, `超出范围对到 ${top}`)
assert.ok(JSON.stringify(b.r).includes('采样步数'), '回包里说了改成哪一档')
// ④ 没有这一栏的模型 → 清掉、不送
const c = await card(OFFICIAL.id, 30)
assert.ok(nodes.get(c.id)!.params.numInferenceSteps == null, `${OFFICIAL.id} 没这一栏，清掉`)
assert.equal(await wire(c.id), null, '没这一栏的模型请求里不带步数')
// ⑤ update_cards 改成 12
await tool('update_cards').run({ items: [{ id: a.id, prompt: null, model: null, aspectRatio: null, seconds: null, resolution: null, steps: 12, sound: null, firstFrame: null, refs: null }] } as never, ctx as never)
assert.equal(await wire(a.id), 12, '画布助手 update_cards steps=12 → 请求里 12')

// ⑥ 用户的 AI：远程 CLI 的 --set 走的就是 POST /api/films/<片>/graph
const secret = tokens.issue(owner.sub).id
const port = await new Promise<number>((ok) => { const s = netServer().listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)) }) })
const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
  env: { ...process.env, DATA_DIR: dir, HOST: '127.0.0.1', PORT: String(port), POPX_OPEN_STORAGE_BASE_URL: '', POPX_OPEN_STORAGE_CLIENT_ID: '', POPX_OPEN_STORAGE_CLIENT_SECRET: '' }, stdio: 'ignore',
})
try {
  for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}`); break } catch { await new Promise((ok) => setTimeout(ok, 150)) } }
  const r = await fetch(`http://127.0.0.1:${port}/api/films/${film.id}/graph`, { method: 'POST', headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
    body: JSON.stringify({ ops: [{ op: 'updateNode', id: a.id, params: { numInferenceSteps: 36 } }] }) })
  assert.equal(r.status, 200, await r.clone().text())
} finally { server.kill() }
assert.equal(await wire(a.id), 36, '用户的 AI（--set numInferenceSteps=36 → /graph）→ 请求里 36')

// ⑦ 本机 pop：node set --set，models 印范围
const cli = (args: string[]) => spawnSync(process.execPath, ['--env-file-if-exists=.env', 'src/cli.ts', ...args], { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' })
const set = cli(['node', 'set', a.id, '--film', film.id, '--set', 'numInferenceSteps=24'])
assert.equal(set.status, 0, set.stderr + set.stdout)
assert.equal(await wire(a.id), 24, '本机 pop node set --set numInferenceSteps=24 → 请求里 24')
const models = cli(['models'])
assert.ok(models.stdout.includes(`采样步数 ${Math.min(...range)}–${top}`), 'pop models 印出采样步数范围')
console.log(`✓ 采样步数（${SELF.id}，${Math.min(...range)}–${top}）：画布助手 video_cards 30 / 超范围 → ${top} / ${OFFICIAL.id} 清掉不送 / update_cards 12；`
  + '用户的 AI 走 /graph 36；本机 pop node set 24 —— 每条都 dry-run 核对过真要发给网关的那一栏；list_models 和 pop models 都列出范围')
