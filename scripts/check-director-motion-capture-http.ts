/** HTTP regression for the Stage 8 project-scoped motion-capture stream. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = mkdtempSync('/tmp/popxtv-director-motion-capture-http-')
const port = 29100 + Math.floor(Math.random() * 100)
process.env.DATA_DIR = root
process.env.HOST = '127.0.0.1'
process.env.PORT = String(port)
delete process.env.LLM_API_KEY

const sourceDir = join(root, 'uploads', 'motion-capture-user')
mkdirSync(sourceDir, { recursive: true })
const source = join(sourceDir, 'reference.mp4')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=2', '-c:v', 'libx264', '-threads', '1', source], { stdio: 'pipe' })

let serverProcess: ReturnType<typeof spawn> | undefined
const waitForServer = async (base: string) => {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(base)).status) return } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error('server did not start')
}
const point = (n: number) => ({ x: n, y: n / 2, z: 0, visibility: 1 })
const frame = (time: number, actorIndex = 0) => ({ time, actors: [{ actorIndex, landmarks: Array.from({ length: 33 }, (_, i) => point(i / 33)), worldLandmarks: Array.from({ length: 33 }, (_, i) => point(i / 33)) }] })

try {
  const { users, sessions, films, canvases, nodes } = await import('../src/db/index.ts')
  const sub = 'motion-capture-user'
  users.upsert({ sub, username: sub, name: sub, picture: '' }, '')
  const sid = sessions.create(sub)
  const film = films.create({ id: 'film_motion_capture', title: 'motion capture', ownerSub: sub })
  const canvasId = canvases.defaultId(film.id)
  const directorId = 'director_motion_capture'
  const videoId = 'video_motion_capture'
  nodes.create(film.id, { id: directorId, canvasId, type: 'director', name: '导演台', data: { directorScene: {
    version: 1, sceneId: directorId, revision: 0, duration: 2, ratio: '16:9',
    environment: { sky: '#060608', ground: true, grid: true },
    objects: [
      { id: 'camera', kind: 'camera', name: '机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] },
      { id: 'actor_a', kind: 'character', name: '角色甲', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [] },
    ],
  } } })
  nodes.create(film.id, { id: videoId, canvasId, type: 'upload', name: '参考视频', params: { path: 'uploads/motion-capture-user/reference.mp4' } })
  const base = `http://127.0.0.1:${port}`
  serverProcess = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], { cwd: new URL('..', import.meta.url), env: process.env, stdio: 'ignore' })
  await waitForServer(base)
  const headers = { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' }
  const bodyOf = async (response: Response) => {
    const text = await response.text()
    return { text, payload: text ? JSON.parse(text) as any : null }
  }

  const analyse = await fetch(`${base}/api/director-references`, { method: 'POST', headers, body: JSON.stringify({ nodeId: directorId, sourceNodeId: videoId, baseRevision: 0, requestId: 'motion-capture-analysis' }) })
  const analyseBody = await bodyOf(analyse)
  assert.ok(analyse.status === 202 || analyse.status === 200, analyseBody.text)
  const analysePayload = analyseBody.payload
  const referenceId = analysePayload.id || (JSON.parse(await (await fetch(`${base}/api/director-references?nodeId=${directorId}`, { headers })).text()) as any).references[0].id
  let completed: any
  for (let i = 0; i < 160; i++) {
    const payload = JSON.parse(await (await fetch(`${base}/api/director-references/${referenceId}`, { headers })).text()) as any
    if (payload.analysis?.status === 'completed') { completed = payload; break }
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  assert.equal(completed?.analysis?.status, 'completed')
  const segmentId = completed.analysis.result.segments[0].id
  const sourcePlayback = await fetch(`${base}/api/director-references/${referenceId}/source`, { headers })
  const sourcePlaybackBody = await bodyOf(sourcePlayback)
  assert.equal(sourcePlayback.status, 200, sourcePlaybackBody.text)
  assert.match(sourcePlaybackBody.payload.path, /^director-reference-snapshots\//)
  const selected = await fetch(`${base}/api/director-references/${referenceId}/selection`, { method: 'POST', headers, body: JSON.stringify({ analysisId: completed.analysis.id, segmentIds: [segmentId], expectedRevision: 0, requestId: 'motion-capture-selection' }) })
  const selectedBody = await bodyOf(selected)
  assert.equal(selected.status, 201, selectedBody.text)
  const selectionPayload = selectedBody.payload
  const createBody = { selectionId: selectionPayload.selection.id, analysisId: completed.analysis.id, segmentIds: [segmentId], expectedRevision: 0, requestId: 'motion-capture-create', numActors: 1, sampleRate: 15, options: { smoothing: true } }
  const started = await fetch(`${base}/api/director-references/${referenceId}/mocap`, { method: 'POST', headers, body: JSON.stringify(createBody) })
  const startedBody = await bodyOf(started)
  assert.equal(started.status, 202, startedBody.text)
  const startedPayload = startedBody.payload
  assert.equal(startedPayload.task.status, 'queued')
  assert.equal('sourcePath' in startedPayload.task, false)
  const replay = await fetch(`${base}/api/director-references/${referenceId}/mocap`, { method: 'POST', headers, body: JSON.stringify(createBody) })
  const replayPayload = JSON.parse(await replay.text()) as any
  assert.equal(replay.status, 200)
  assert.equal(replayPayload.replayed, true)
  assert.equal(replayPayload.id, startedPayload.id)

  const mcap = startedPayload.id as string
  const firstFrames = [frame(0), frame(.1)]
  const first = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/frames`, { method: 'POST', headers, body: JSON.stringify({ requestId: 'motion-capture-frame-1', cursor: 0, frames: firstFrames }) })
  const firstBody = await bodyOf(first)
  assert.equal(first.status, 202, firstBody.text)
  assert.equal(firstBody.payload.task.cursor, 2)
  const firstReplay = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/frames`, { method: 'POST', headers, body: JSON.stringify({ requestId: 'motion-capture-frame-1', cursor: 0, frames: firstFrames }) })
  assert.equal(firstReplay.status, 200)
  assert.equal((await bodyOf(firstReplay)).payload.replayed, true)
  const badCursor = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/frames`, { method: 'POST', headers, body: JSON.stringify({ requestId: 'motion-capture-frame-bad', cursor: 1, frames: [frame(.2)] }) })
  assert.equal(badCursor.status, 409)
  const second = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/frames`, { method: 'POST', headers, body: JSON.stringify({ requestId: 'motion-capture-frame-2', cursor: 2, frames: [frame(.2)] }) })
  const secondBody = await bodyOf(second)
  assert.equal(second.status, 202, secondBody.text)
  const finish = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/complete`, { method: 'POST', headers, body: JSON.stringify({ requestId: 'motion-capture-complete', cursor: 3 }) })
  const finishBody = await bodyOf(finish)
  assert.equal(finish.status, 200, finishBody.text)
  const finished = finishBody.payload
  assert.equal(finished.task.status, 'completed')
  assert.equal(finished.capture.kind, 'director-motion-capture')
  assert.equal(finished.capture.frames.length, 3)
  assert.equal(finished.capture.metadata.frameCount, 3)
  assert.equal(finished.capture.segments[0].id, segmentId)
  assert.equal('sourcePath' in finished.capture, false)
  const finishReplay = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/complete`, { method: 'POST', headers, body: JSON.stringify({ requestId: 'motion-capture-complete', cursor: 3 }) })
  assert.equal(finishReplay.status, 200)
  assert.equal((await bodyOf(finishReplay)).payload.replayed, true)

  // A queued task remains recoverable after a restart; the server does not
  // invent a worker for browser-local pose inference.
  const queuedBody = { ...createBody, requestId: 'motion-capture-queued-2' }
  const queued = await fetch(`${base}/api/director-references/${referenceId}/mocap`, { method: 'POST', headers, body: JSON.stringify(queuedBody) })
  const queuedResponse = await bodyOf(queued)
  assert.equal(queued.status, 202, queuedResponse.text)
  const queuedId = queuedResponse.payload.id

  const draftRequest = { requestId: 'motion-capture-draft', expectedRevision: 0, bindings: [{ actorIndex: 0, targetObjectId: 'actor_a' }], options: { smooth: false, fillGaps: true, footLock: false, rootMotion: true } }
  const draftResponse = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/draft`, { method: 'POST', headers, body: JSON.stringify(draftRequest) })
  const draftBody = await bodyOf(draftResponse)
  assert.equal(draftResponse.status, 200, draftBody.text)
  assert.ok(draftBody.payload.draft.stats.keyframes > 0)
  assert.equal(draftBody.payload.draft.scene.revision, 0)
  const imported = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/import`, { method: 'POST', headers, body: JSON.stringify({ ...draftRequest, requestId: 'motion-capture-import' }) })
  const importedBody = await bodyOf(imported)
  assert.equal(imported.status, 201, importedBody.text)
  assert.equal(importedBody.payload.scene.revision, 1)
  assert.equal(importedBody.payload.scene.objects.find((object: any) => object.id === 'actor_a').track, true)
  assert.ok(importedBody.payload.scene.motionCaptures?.length === 1)
  const importReplay = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/import`, { method: 'POST', headers, body: JSON.stringify({ ...draftRequest, requestId: 'motion-capture-import' }) })
  const importReplayBody = await bodyOf(importReplay)
  assert.equal(importReplay.status, 200, importReplayBody.text)
  assert.equal(importReplayBody.payload.replayed, true)
  const staleImport = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/import`, { method: 'POST', headers, body: JSON.stringify({ ...draftRequest, requestId: 'motion-capture-import-stale', expectedRevision: 0 }) })
  assert.equal(staleImport.status, 409)
  const removed = await fetch(`${base}/api/director-references/${referenceId}/mocap/${mcap}/remove`, { method: 'POST', headers, body: JSON.stringify({ requestId: 'motion-capture-remove', expectedRevision: 1 }) })
  const removedBody = await bodyOf(removed)
  assert.equal(removed.status, 200, removedBody.text)
  assert.equal(removedBody.payload.scene.revision, 2)
  assert.equal(removedBody.payload.scene.motionCaptures?.length || 0, 0)

  serverProcess.kill('SIGTERM')
  await new Promise<void>(resolve => serverProcess!.once('exit', () => resolve()))
  serverProcess = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], { cwd: new URL('..', import.meta.url), env: process.env, stdio: 'ignore' })
  await waitForServer(base)
  const recovered = await fetch(`${base}/api/director-references/${referenceId}/mocap/${queuedId}`, { headers })
  const recoveredPayload = JSON.parse(await recovered.text()) as any
  assert.equal(recovered.status, 200)
  assert.equal(recoveredPayload.task.status, 'queued')

  const cancel = await fetch(`${base}/api/director-references/${referenceId}/mocap/${queuedId}/cancel`, { method: 'POST', headers, body: '{}' })
  assert.equal(cancel.status, 200)
  assert.equal((await bodyOf(cancel)).payload.task.status, 'cancelled')
  console.log('PASS director motion-capture task scope, frame cursor idempotency, completed capture, restart recovery and cancel')
} finally {
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill('SIGTERM')
    await new Promise<void>(resolve => serverProcess!.once('exit', () => resolve()))
  }
  rmSync(root, { recursive: true, force: true })
}
