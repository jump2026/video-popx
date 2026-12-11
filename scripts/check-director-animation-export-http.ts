/** HTTP regression for project-scoped Stage 9 animation exports. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn, type ChildProcess } from 'node:child_process'

const root = mkdtempSync('/tmp/popxtv-director-animation-export-http-')
const port = 29200 + Math.floor(Math.random() * 100)
process.env.DATA_DIR = root
process.env.HOST = '127.0.0.1'
process.env.PORT = String(port)
delete process.env.LLM_API_KEY

let child: ChildProcess | undefined
const base = `http://127.0.0.1:${port}`
const waitForServer = async () => {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(base)).status) return } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error('server did not start')
}
const bodyOf = async (response: Response) => {
  const text = await response.text()
  return { text, payload: text ? JSON.parse(text) as any : null }
}

try {
  const { users, sessions, films, canvases, nodes } = await import('../src/db/index.ts')
  const sub = 'director-animation-export-user'
  users.upsert({ sub, username: sub, name: sub, picture: '' }, '')
  const sid = sessions.create(sub)
  const film = films.create({ id: 'film_animation_export', title: 'animation export', ownerSub: sub })
  const canvasId = canvases.defaultId(film.id)
  const directorId = 'director_animation_export'
  nodes.create(film.id, { id: directorId, canvasId, type: 'director', name: '导演台', data: { directorScene: {
    version: 1, sceneId: directorId, revision: 0, duration: 1, ratio: '16:9',
    environment: { sky: '#060608', ground: true, grid: true },
    objects: [
      { id: 'camera', kind: 'camera', name: '机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] },
      { id: 'actor_a', kind: 'character', name: '角色甲', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], track: true, keys: [
        { id: 'actor_key_0', time: 0, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], jointAngles: { torso: [0, 0, 0], leftLeg: [0, 0, 0] }, channels: ['position', 'rotation', 'pose'] },
        { id: 'actor_key_1', time: 1, position: [1, 0, 0], rotation: [0, 45, 0], scale: [1, 1, 1], jointAngles: { torso: [10, 0, 0], leftLeg: [0, 15, 0] }, channels: ['position', 'rotation', 'pose'] },
      ] },
    ],
  } } })
  child = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], { cwd: new URL('..', import.meta.url), env: process.env, stdio: 'ignore' })
  await waitForServer()
  const headers = { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' }

  const bvhBody = { nodeId: directorId, kind: 'bvh', requestId: 'animation-export-bvh', expectedRevision: 0, frameRate: 10 }
  const bvhResponse = await fetch(`${base}/api/director-exports`, { method: 'POST', headers, body: JSON.stringify(bvhBody) })
  const bvh = await bodyOf(bvhResponse)
  assert.equal(bvhResponse.status, 201, bvh.text)
  assert.equal(bvh.payload.export.status, 'completed')
  assert.equal(bvh.payload.artifact.kind, 'animation')
  assert.equal(bvh.payload.export.sourceRevision, 0)
  assert.match(bvh.payload.export.downloadUrl, /^\/media\/films\//)

  const replayResponse = await fetch(`${base}/api/director-exports`, { method: 'POST', headers, body: JSON.stringify(bvhBody) })
  const replay = await bodyOf(replayResponse)
  assert.equal(replayResponse.status, 200, replay.text)
  assert.equal(replay.payload.replayed, true)
  assert.equal(replay.payload.export.id, bvh.payload.export.id)

  const bvhDownload = await fetch(`${base}/api/director-exports/${bvh.payload.export.id}/download`, { headers })
  const bvhBytes = new Uint8Array(await bvhDownload.arrayBuffer())
  assert.equal(bvhDownload.status, 200)
  const bvhText = new TextDecoder().decode(bvhBytes)
  assert.match(bvhText, /HIERARCHY/)
  assert.match(bvhText, /Frames: 11/)
  assert.match(bvhText, /JOINT leftLeg/)

  const glbBody = { ...bvhBody, kind: 'glb', requestId: 'animation-export-glb' }
  const glbResponse = await fetch(`${base}/api/director-exports`, { method: 'POST', headers, body: JSON.stringify(glbBody) })
  const glb = await bodyOf(glbResponse)
  assert.equal(glbResponse.status, 201, glb.text)
  const { validateDirectorGlb } = await import('../src/domain/director-glb.ts')
  const glbDownload = await fetch(`${base}/api/director-exports/${glb.payload.export.id}/download`, { headers })
  const glbBytes = new Uint8Array(await glbDownload.arrayBuffer())
  validateDirectorGlb(glbBytes)
  assert.ok(glbBytes.byteLength > 1000)

  const staleResponse = await fetch(`${base}/api/director-exports`, { method: 'POST', headers, body: JSON.stringify({ ...bvhBody, requestId: 'animation-export-stale', expectedRevision: 1 }) })
  assert.equal(staleResponse.status, 409)

  const unsupportedCoordinate = await fetch(`${base}/api/director-exports`, { method: 'POST', headers, body: JSON.stringify({ ...bvhBody, requestId: 'animation-export-z-up', coordinateSystem: 'z-up' }) })
  const unsupportedCoordinateBody = await bodyOf(unsupportedCoordinate)
  assert.equal(unsupportedCoordinate.status, 400, unsupportedCoordinateBody.text)
  assert.match(unsupportedCoordinateBody.payload?.error ?? '', /仅支持 director-y-up/)
  const unsupportedUnit = await fetch(`${base}/api/director-exports`, { method: 'POST', headers, body: JSON.stringify({ ...bvhBody, requestId: 'animation-export-cm', unit: 'centimeter' }) })
  const unsupportedUnitBody = await bodyOf(unsupportedUnit)
  assert.equal(unsupportedUnit.status, 400, unsupportedUnitBody.text)
  assert.match(unsupportedUnitBody.payload?.error ?? '', /仅支持 meter/)

  const listResponse = await fetch(`${base}/api/director-exports?nodeId=${directorId}`, { headers })
  const list = await bodyOf(listResponse)
  assert.equal(listResponse.status, 200, list.text)
  assert.equal(list.payload.exports.length, 2)
  console.log(`PASS HTTP export idempotency, revision guard, artifact persistence and BVH/GLB downloads (${bvhBytes.byteLength}/${glbBytes.byteLength} bytes)`)
} finally {
  if (child && !child.killed) {
    child.kill('SIGTERM')
    await new Promise<void>(resolve => child!.once('exit', () => resolve()))
  }
  rmSync(root, { recursive: true, force: true })
}
