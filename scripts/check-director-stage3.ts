import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-director-stage3-`)
process.env.HOST = '127.0.0.1'
process.env.PORT = String(28200 + Math.floor(Math.random() * 500))
delete process.env.LLM_API_KEY

const { users, sessions, films, nodes } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const sub = 'director-stage3-test'
users.upsert({ sub, username: sub, name: sub, picture: '' }, '')
const sid = sessions.create(sub)
const film = films.create({ title: 'director stage3', ownerSub: sub })
const nodeId = 'director-stage3'
const scene: any = {
  version: 1, sceneId: nodeId, revision: 0, duration: 5, ratio: '16:9',
  environment: { sky: '#060608', ground: true, grid: true },
  objects: [{ id: 'cam', kind: 'camera', name: '机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] }],
}
applyOps(film.id, [{ op: 'addNode', node: { id: nodeId, type: 'director', name: '导演台', data: { directorScene: scene } } }])
await import('../src/server.ts')
const base = `http://127.0.0.1:${process.env.PORT}`
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(base)).status) break } catch { /* starting */ }
  await new Promise(resolve => setTimeout(resolve, 25))
}
const headers = { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' }
const call = async (body: any) => {
  const response = await fetch(`${base}/api/director-versions`, { method: 'POST', headers, body: JSON.stringify({ nodeId, ...body }) })
  const text = await response.text()
  let payload: any
  try { payload = JSON.parse(text) } catch { payload = { error: text } }
  return { response, payload }
}

const empty = await fetch(`${base}/api/director-versions?nodeId=${nodeId}`, { headers })
const emptyBody = await empty.text()
assert.equal(empty.status, 200, emptyBody)
assert.deepEqual((JSON.parse(emptyBody) as any).versions, [])

const firstBody = { action: 'snapshot', expectedRevision: 0, requestId: 'stage3-snapshot-a', label: '方案 A' }
const first = await call(firstBody)
assert.equal(first.response.status, 201, JSON.stringify(first.payload))
assert.equal(first.payload.replayed, false)
assert.equal(first.payload.revision, 1)
assert.equal(first.payload.versions.length, 1)
const firstId = first.payload.versions[0].id
const replay = await call(firstBody)
assert.equal(replay.response.status, 200, JSON.stringify(replay.payload))
assert.equal(replay.payload.replayed, true)
assert.deepEqual(replay.payload.scene, first.payload.scene)

const second = await call({ action: 'snapshot', expectedRevision: 1, requestId: 'stage3-snapshot-b', label: '方案 B' })
assert.equal(second.response.status, 201, JSON.stringify(second.payload))
const secondId = second.payload.versions.find((item: any) => item.id !== firstId).id

const copied = await call({ action: 'copy', expectedRevision: 2, requestId: 'stage3-copy-a', versionId: firstId })
assert.equal(copied.response.status, 201, JSON.stringify(copied.payload))
assert.equal(copied.payload.versions.length, 3)

const accepted = await call({ action: 'accept', expectedRevision: 3, requestId: 'stage3-accept-b', versionId: secondId })
assert.equal(accepted.response.status, 201, JSON.stringify(accepted.payload))
assert.equal(accepted.payload.acceptedVersionId, secondId)
assert.equal(accepted.payload.versions.filter((item: any) => item.accepted).length, 1)

const transition = await call({ action: 'transition', expectedRevision: 4, requestId: 'stage3-transition', fromVersionId: firstId, toVersionId: secondId, type: 'dissolve', duration: 0.5 })
assert.equal(transition.response.status, 201, JSON.stringify(transition.payload))
assert.equal(transition.payload.transitions.length, 1)
const transitionId = transition.payload.transitions[0].id

const rollback = await call({ action: 'rollback', expectedRevision: 5, requestId: 'stage3-rollback-a', versionId: firstId })
assert.equal(rollback.response.status, 201, JSON.stringify(rollback.payload))
assert.equal(rollback.payload.revision, 6)
assert.equal(rollback.payload.scene.objects[0].position[2], 5)
assert.equal(rollback.payload.versions.length, 3)
assert.equal(rollback.payload.transitions.length, 1)

const removedTransition = await call({ action: 'removeTransition', expectedRevision: 6, requestId: 'stage3-remove-transition', transitionId })
assert.equal(removedTransition.response.status, 201, JSON.stringify(removedTransition.payload))
assert.deepEqual(removedTransition.payload.transitions, [])

const stale = await call({ action: 'snapshot', expectedRevision: 0, requestId: 'stage3-stale-write' })
assert.equal(stale.response.status, 409, JSON.stringify(stale.payload))
assert.equal((nodes.get(nodeId)!.data.directorScene as any).revision, 7)
console.log(`PASS: director stage3 version snapshot, side-by-side payloads, accept/copy/rollback, transitions, idempotent replay and revision guard; ${process.env.DATA_DIR}`)
process.exit(0)
