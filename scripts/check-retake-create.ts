/**
 * 端到端：走真 HTTP 的 POST /api/films/:id/graph 建一张片段重拍卡，验服务端在建卡那一刻就定了模型。
 * /tmp 空库；**要联网拉一次真模型清单**（模拟上游给的是空清单，挑不出会编辑的模型）。
 * 不下单、不扣点、不碰生产库。
 *
 *   env -u POPX_API_KEY node --env-file-if-exists=.env scripts/check-retake-create.ts
 */
import { rm } from 'node:fs/promises'
import assert from 'node:assert/strict'

const DIR = '/tmp/popxtv-retake-create-check'
const PORT = 8937
await rm(DIR, { recursive: true, force: true })
process.env.DATA_DIR = DIR
process.env.HOST = '127.0.0.1'
process.env.PORT = String(PORT)

const { artifacts, canvases, films, nodes, sessions, users } = await import('../src/db/index.ts')
const { supportsVideoEdit } = await import('../src/gateway/seedance.ts')
const sub = 'retake-create-owner'
users.upsert({ sub, username: 'retake-create', name: '重拍建卡测试', picture: '' }, 'retake-create')
const sid = sessions.create(sub)
// 现场同款：影片默认视频模型是空串
const film = films.create({ title: '重拍建卡测试', draftVideoModel: '', finalVideoModel: '' } as any)
// 源卡也不写模型（点「片段重拍」的那张卡最常见的样子）
const source = nodes.create(film.id, { type: 'video', name: '源片', x: 0, y: 0, params: {} })
const made = artifacts.create({ nodeId: source.id, filmId: film.id, kind: 'video', tier: 'draft', model: 'dreamina-seedance-2-5-260628', prompt: 'x', params: {} })
artifacts.patch(made.id, { status: 'completed', path: 'films/test/video.mp4', points: 8 })
const canvasId = canvases.defaultId(film.id)

await import('../src/server.ts')
const base = `http://127.0.0.1:${PORT}`
for (let i = 0; i < 60; i++) { try { await fetch(base + '/', { redirect: 'manual' }); break } catch { if (i === 59) throw new Error('测试服务没有启动'); await new Promise((r) => setTimeout(r, 100)) } }

const post = (ops: unknown[], key: string) => fetch(base + `/api/films/${film.id}/graph`, {
  method: 'POST', headers: { 'content-type': 'application/json', cookie: `pop_sid=${sid}`, 'idempotency-key': key },
  body: JSON.stringify({ canvasId, ops }),
})

// ① 画布点「片段重拍」发的那一批：只有 segSrc / segDur，不带模型
const id1 = '11111111-2222-4333-8444-000000000001'
const r1 = await post([
  { op: 'addNode', node: { id: id1, type: 'video', name: '源片-片段重拍', params: { segSrc: source.id, segDur: 30 } } },
  { op: 'addEdge', edge: { sourceId: source.id, targetId: id1, sourceHandle: 'out', targetHandle: 'in' } },
], 'retake-create-1')
// body 只读一次：assert 的消息参数会被求值，哪怕断言成立
const said = await r1.text()
assert.equal(r1.status, 200, said)
const n1 = nodes.get(id1)!
console.log('建出来的卡 params：', JSON.stringify(n1.params))
assert.ok(typeof n1.params.model === 'string' && n1.params.model, '建卡那一刻就该有模型')
assert.ok(supportsVideoEdit(String(n1.params.model)), '定下来的模型必须会视频编辑：' + n1.params.model)
assert.equal(n1.params.aspectRatio, 'adaptive')
assert.equal(n1.params.autoDuration, true)
assert.equal(n1.params.segSrc, source.id)
assert.match(said, /片段重拍卡按/, '响应里要说用了哪个模型：' + said.slice(0, 300))

// ② 人自己写了模型（哪怕不会编辑）：一格不碰
const id2 = '11111111-2222-4333-8444-000000000002'
const r2 = await post([
  { op: 'addNode', node: { id: id2, type: 'video', name: '手选模型', params: { segSrc: source.id, segDur: 30, model: 'MiniMax-H3' } } },
], 'retake-create-2')
const t2 = await r2.text(); assert.equal(r2.status, 200, t2)
assert.equal(nodes.get(id2)!.params.model, 'MiniMax-H3')
// 人选了模型就不走重拍默认：画幅照普通新卡的规矩物化影片的 16:9，不是 adaptive
assert.notEqual(nodes.get(id2)!.params.aspectRatio, 'adaptive')
assert.notEqual(nodes.get(id2)!.params.autoDuration, true)

// ③ 普通视频卡（没有 segSrc）：行为不变，不会被塞模型
const id3 = '11111111-2222-4333-8444-000000000003'
const r3 = await post([{ op: 'addNode', node: { id: id3, type: 'video', name: '普通', params: {} } }], 'retake-create-3')
const t3 = await r3.text(); assert.equal(r3.status, 200, t3)
assert.equal(nodes.get(id3)!.params.model, undefined)

console.log('✓ 片段重拍建卡端到端：不带模型 → 服务端定成 ' + n1.params.model + '（会编辑）+ adaptive + autoDuration；手选模型不碰；普通卡不受影响')
process.exit(0)
