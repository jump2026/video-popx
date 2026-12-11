/**
 * 画布写请求的幂等回归：模拟“第一次已成功，但回包丢了，浏览器用同一个 key 重发”。
 * 全程使用 /tmp 空库，只建节点和产物引用，不碰生产库、不调生成网关。
 */
import { rm } from 'node:fs/promises'

const DIR = '/tmp/popxtv-graph-idempotency-check'
const PORT = 8916
await rm(DIR, { recursive: true, force: true })
process.env.DATA_DIR = DIR
process.env.HOST = '127.0.0.1'
process.env.PORT = String(PORT)

const { artifacts, canvases, db, films, nodes, sessions, users } = await import('../src/db/index.ts')
const sub = 'graph-idempotency-owner'
users.upsert({ sub, username: 'graph-idempotency', name: '幂等测试', picture: '' }, 'graph-idempotency')
const sid = sessions.create(sub)
const film = films.create({ title: '画布幂等测试' })
const source = nodes.create(film.id, { type: 'video', name: '视频源', x: 0, y: 0 })
const made = artifacts.create({
  nodeId: source.id, filmId: film.id, kind: 'video', tier: 'draft', model: 'test', prompt: 'test', params: {},
})
artifacts.patch(made.id, { status: 'completed', path: 'films/test/video.mp4', points: 8 })
const canvasId = canvases.defaultId(film.id)

await import('../src/server.ts')
const base = `http://127.0.0.1:${PORT}`
for (let i = 0; i < 30; i++) {
  try {
    await fetch(base + '/', { redirect: 'manual' })
    break
  } catch {
    if (i === 29) throw new Error('测试服务没有启动')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

const targetId = '11111111-2222-4333-8444-555555555555'
const key = 'graph-retry-same-click'
const body = JSON.stringify({
  draft: true,
  canvasId,
  ops: [{
    op: 'addNode', copyFrom: source.id,
    node: { id: targetId, type: 'video', name: '视频源 - 副本', x: 40, y: 40, params: {}, data: {} },
  }],
})
const send = (payload = body, idemKey = key) => fetch(base + `/api/films/${film.id}/graph`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: `pop_sid=${sid}`, 'idempotency-key': idemKey },
  body: payload,
})

let bad = 0
const ok = (label: string, pass: boolean, detail = '') => {
  console.log(`${pass ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!pass) bad++
}

const first = await send()
const firstBody = await first.json() as { undo?: unknown[]; error?: string }
ok('第一次创建副本成功', first.status === 200, `${first.status} ${firstBody.error ?? ''}`.trim())

// 模拟第一次响应已经丢失：调用方不使用 firstBody，直接把完全相同的请求再发一次。
const replay = await send()
const replayBody = await replay.json() as { undo?: unknown[]; error?: string }
ok('同 key 原样重发仍成功', replay.status === 200, `${replay.status} ${replayBody.error ?? ''}`.trim())
ok('重发拿回同一份撤销信息', JSON.stringify(replayBody.undo) === JSON.stringify(firstBody.undo))
ok('副本节点只落一行', nodes.list(film.id).filter((n) => n.id === targetId).length === 1)
ok('视频产物只复制一行', artifacts.forNode(targetId).length === 1)
ok('回放凭据只落一行', Number(
  (db.prepare('SELECT COUNT(*) AS n FROM graph_replays').get() as { n: number }).n,
) === 1)

const changed = JSON.stringify({
  draft: true, canvasId,
  ops: [{ op: 'addNode', node: { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', type: 'video' } }],
})
const conflict = await send(changed)
const conflictBody = await conflict.json() as { error?: string }
ok('同 key 换请求体会被拦下', conflict.status === 409 && Boolean(conflictBody.error), String(conflict.status))
ok('冲突请求没有偷偷建卡', nodes.get('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee') === null)

const concurrentId = '22222222-3333-4444-8555-666666666666'
const concurrentBody = JSON.stringify({
  draft: true, canvasId,
  ops: [{
    op: 'addNode', copyFrom: source.id,
    node: { id: concurrentId, type: 'video', name: '并发副本', x: 80, y: 80, params: {}, data: {} },
  }],
})
const concurrent = await Promise.all([
  send(concurrentBody, 'graph-retry-concurrent'),
  send(concurrentBody, 'graph-retry-concurrent'),
])
ok('两发同时到达也都成功', concurrent.every((r) => r.status === 200), concurrent.map((r) => r.status).join(','))
ok('并发重发仍只落一个节点', nodes.list(film.id).filter((n) => n.id === concurrentId).length === 1)
ok('并发重发仍只复制一个产物', artifacts.forNode(concurrentId).length === 1)

const rollbackId = '33333333-4444-4555-8666-777777777777'
const rollbackKey = 'graph-retry-rollback'
const brokenBody = JSON.stringify({
  draft: true, canvasId,
  ops: [
    { op: 'addNode', node: { id: rollbackId, type: 'video', name: '不该留下' } },
    { op: 'addNode', node: { id: '44444444-5555-4666-8777-888888888888', type: 'not-a-node-type' } },
  ],
})
const broken = await send(brokenBody, rollbackKey)
ok('半途失败仍返回操作错误', broken.status === 400, String(broken.status))
ok('半途失败回滚已经插入的节点', nodes.get(rollbackId) === null)
ok('失败请求不占用幂等键', Number(
  (db.prepare('SELECT COUNT(*) AS n FROM graph_replays WHERE key = ?').get(rollbackKey) as { n: number }).n,
) === 0)

console.log(bad ? `\n✗ ${bad} 条不对` : '\n✓ 画布自动重发不会重复写节点')
process.exit(bad ? 1 : 0)
