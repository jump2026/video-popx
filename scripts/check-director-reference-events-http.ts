/** HTTP regression for the Stage 7 saved-selection event extraction task. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = mkdtempSync('/tmp/popxtv-director-reference-events-http-')
const port = 28900 + Math.floor(Math.random() * 100)
process.env.DATA_DIR = root
process.env.HOST = '127.0.0.1'
process.env.PORT = String(port)
delete process.env.LLM_API_KEY

const sourceDir = join(root, 'uploads', 'reference-events-user')
mkdirSync(sourceDir, { recursive: true })
const source = join(sourceDir, 'reference.mp4')
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=2', '-c:v', 'libx264', '-threads', '1', source], { stdio: 'pipe' })

let serverProcess: ReturnType<typeof spawn> | undefined
try {
  const { users, sessions, films, canvases, nodes } = await import('../src/db/index.ts')
  const sub = 'reference-events-user'
  users.upsert({ sub, username: sub, name: sub, picture: '' }, '')
  const sid = sessions.create(sub)
  const film = films.create({ id: 'film_reference_events', title: 'reference events', ownerSub: sub })
  const canvasId = canvases.defaultId(film.id)
  const directorId = 'director_reference_events'
  const videoId = 'video_reference_events'
  nodes.create(film.id, { id: directorId, canvasId, type: 'director', name: '导演台', data: { directorScene: {
    version: 1, sceneId: directorId, revision: 0, duration: 2, ratio: '16:9',
    environment: { sky: '#060608', ground: true, grid: true },
    objects: [{ id: 'camera', kind: 'camera', name: '机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] }],
  } } })
  nodes.create(film.id, { id: videoId, canvasId, type: 'upload', name: '参考视频', params: { path: 'uploads/reference-events-user/reference.mp4' } })
  const base = `http://127.0.0.1:${port}`
  serverProcess = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], { cwd: new URL('..', import.meta.url), env: process.env, stdio: 'ignore' })
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base)).status) break } catch {} await new Promise(resolve => setTimeout(resolve, 25)) }
  const headers = { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' }
  const analyse = await fetch(`${base}/api/director-references`, { method: 'POST', headers, body: JSON.stringify({ nodeId: directorId, sourceNodeId: videoId, baseRevision: 0, requestId: 'reference-events-analysis' }) })
  const analyseText = await analyse.text()
  assert.ok(analyse.status === 202 || analyse.status === 200, analyseText)
  const analysePayload = JSON.parse(analyseText) as any
  for (let i = 0; i < 120; i++) {
    const current = await fetch(`${base}/api/director-references/${analysePayload.id}`, { headers })
    const payload = JSON.parse(await current.text()) as any
    if (payload.analysis?.status === 'completed') break
    if (i === 119) throw new Error(`analysis did not finish: ${JSON.stringify(payload.analysis)}`)
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  const completed = JSON.parse(await (await fetch(`${base}/api/director-references/${analysePayload.id}`, { headers })).text()) as any
  const segmentId = completed.analysis.result.segments[0].id
  const selected = await fetch(`${base}/api/director-references/${analysePayload.id}/selection`, { method: 'POST', headers, body: JSON.stringify({ analysisId: analysePayload.analysisId, segmentIds: [segmentId], expectedRevision: 0, requestId: 'reference-events-selection' }) })
  const selectedText = await selected.text()
  assert.equal(selected.status, 201, selectedText)
  const selectedPayload = JSON.parse(selectedText) as any
  const eventBody = { analysisId: analysePayload.analysisId, selectionId: selectedPayload.selection.id, segmentIds: [segmentId], expectedRevision: 0, requestId: 'reference-events-task' }
  const started = await fetch(`${base}/api/director-references/${analysePayload.id}/events`, { method: 'POST', headers, body: JSON.stringify(eventBody) })
  const startedText = await started.text()
  assert.equal(started.status, 202, startedText)
  const startedPayload = JSON.parse(startedText) as any
  assert.ok(startedPayload.id)
  for (let i = 0; i < 120; i++) {
    const current = await fetch(`${base}/api/director-references/${analysePayload.id}/events/${startedPayload.id}`, { headers })
    const payload = JSON.parse(await current.text()) as any
    if (payload.task?.status === 'completed') {
      assert.equal(payload.task.filmId, film.id)
      assert.equal(payload.task.canvasId, canvasId)
      assert.equal(payload.task.nodeId, directorId)
      assert.equal(payload.task.result.analysisId, analysePayload.analysisId)
      assert.equal(payload.task.result.algorithm, 'ffmpeg-motion-v1')
      assert.ok(Array.isArray(payload.task.result.shots))
      assert.ok(payload.task.result.shots[0]?.metrics)
      assert.ok(payload.task.result.shots[0]?.cameraEvents?.length)
      assert.ok(payload.task.result.shots[0]?.beats?.length)
      assert.ok('draft' in payload.task.result)
      break
    }
    if (i === 119) throw new Error(`events did not finish: ${JSON.stringify(payload.task)}`)
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  // A replay remains recoverable after the scene revision changes.
  const scene = nodes.get(directorId)!.data.directorScene as any
  nodes.update(directorId, { data: { directorScene: { ...scene, revision: 1 } } })
  const replay = await fetch(`${base}/api/director-references/${analysePayload.id}/events`, { method: 'POST', headers, body: JSON.stringify(eventBody) })
  const replayText = await replay.text()
  assert.equal(replay.status, 200, replayText)
  assert.equal((JSON.parse(replayText) as any).replayed, true)
  const cross = await fetch(`${base}/api/director-references/${analysePayload.id}/events`, { method: 'POST', headers, body: JSON.stringify({ ...eventBody, requestId: 'reference-events-unsaved', expectedRevision: 1 }) })
  assert.equal(cross.status, 409)
  console.log('PASS director reference Stage 7 selection-scoped extraction, review draft, replay and revision guard')
} finally {
  if (serverProcess && !serverProcess.killed) { serverProcess.kill('SIGTERM'); await new Promise<void>(resolve => serverProcess!.once('exit', () => resolve())) }
  rmSync(root, { recursive: true, force: true })
}
