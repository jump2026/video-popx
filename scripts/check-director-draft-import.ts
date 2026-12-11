import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-director-draft-import-`)
process.env.HOST = '127.0.0.1'
process.env.PORT = String(28000 + Math.floor(Math.random() * 500))
delete process.env.LLM_API_KEY

const { users, sessions, films, nodes } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { startDirectorDraft } = await import('../src/domain/director-generation.ts')
const sub = 'director-draft-import-test'
users.upsert({ sub, username: sub, name: sub, picture: '' }, '')
const sid = sessions.create(sub)
const film = films.create({ title: 'draft import', ownerSub: sub })
const nodeId = 'director-draft-import'
const scene = {
  version: 1, sceneId: nodeId, revision: 0, duration: 5, ratio: '16:9',
  environment: { sky: '#060608', ground: true, grid: true },
  objects: [{ id: 'cam', kind: 'camera', name: '机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] }],
}
applyOps(film.id, [{ op: 'addNode', node: { id: nodeId, type: 'director', name: '导演台', data: { directorScene: scene, sibling: { keep: true } } } }])
const job = startDirectorDraft(sub, nodeId, 'draft-request-1', 'insert', async () => ({ objects: [{ kind: 'camera', name: '新机位', position: [0, 1, 4], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 45 }], environment: { ground: true, grid: true, sky: '#060608' }, duration: 5, ratio: '16:9' }))
await new Promise(resolve => setTimeout(resolve, 0))
await import('../src/server.ts')
const base = `http://127.0.0.1:${process.env.PORT}`
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(base)).status) break } catch { /* server is starting */ }
  await new Promise(resolve => setTimeout(resolve, 25))
}
const headers = { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' }
const get = await fetch(`${base}/api/director-drafts/${job.id}`, { headers })
const getBody = await get.text()
assert.equal(get.status, 200, getBody)
assert.equal((JSON.parse(getBody) as any).status, 'done')
const importedScene = structuredClone(scene) as any
importedScene.objects.push({ id: 'actor', kind: 'character', name: '角色', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [] })
importedScene.revision = 1
const body = JSON.stringify({ nodeId, mode: 'insert', expectedRevision: 0, scene: importedScene, requestId: 'draft-import-1' })
const first = await fetch(`${base}/api/director-drafts/${job.id}/import`, { method: 'POST', headers, body })
const firstBody = await first.text()
assert.equal(first.status, 201, firstBody)
const firstPayload = JSON.parse(firstBody) as any
assert.equal(firstPayload.replayed, false)
assert.equal(firstPayload.scene.revision, 1)
assert.ok(Array.isArray(firstPayload.undo) && firstPayload.undo.length > 0)
assert.equal((nodes.get(nodeId)!.data as any).sibling.keep, true)
const replay = await fetch(`${base}/api/director-drafts/${job.id}/import`, { method: 'POST', headers, body })
const replayBody = await replay.text()
assert.equal(replay.status, 200, replayBody)
const replayPayload = JSON.parse(replayBody) as any
assert.equal(replayPayload.replayed, true)
assert.deepEqual(replayPayload.undo, firstPayload.undo)
const reused = await fetch(`${base}/api/director-drafts/${job.id}/import`, { method: 'POST', headers, body: JSON.stringify({ ...JSON.parse(body), scene: { ...importedScene, revision: 1, objects: scene.objects } }) })
assert.equal(reused.status, 409, await reused.text())
const stale = await fetch(`${base}/api/director-drafts/${job.id}/import`, { method: 'POST', headers, body: JSON.stringify({ nodeId, mode: 'insert', expectedRevision: 0, scene: { ...importedScene, revision: 1, objects: scene.objects }, requestId: 'draft-import-stale' }) })
assert.equal(stale.status, 409)
console.log('PASS: draft single-task lookup, atomic import, idempotent replay and stale revision rejection')
process.exit(0)
