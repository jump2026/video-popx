/**
 * Stage 10 HTTP regression using an isolated data directory.
 *
 * This deliberately exercises the authenticated canvas adapter instead of
 * calling the runner directly: the response is the same shape the canvas AI
 * receives, while the fixture video keeps the check local and deterministic.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const dataDir = mkdtempSync('/tmp/popxtv-director-pipeline-http-')
const port = 29300 + Math.floor(Math.random() * 100)
process.env.DATA_DIR = dataDir
process.env.HOST = '127.0.0.1'
process.env.PORT = String(port)
// The pipeline fixture only uses local ffmpeg and never calls a paid model.
delete process.env.LLM_API_KEY
delete process.env.LLM_DEFAULT_API_KEY

const base = `http://127.0.0.1:${port}`
type HttpHeaders = Record<string, string>
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const bodyOf = async (response: Response) => {
  const text = await response.text()
  let payload: any = null
  try { payload = text ? JSON.parse(text) : null } catch { /* assertion below carries the body */ }
  return { text, payload }
}

async function waitForServer(child: ChildProcess): Promise<void> {
  for (let i = 0; i < 160; i++) {
    if (child.exitCode !== null) throw new Error(`director pipeline server exited (${child.exitCode})`)
    try {
      if ((await fetch(base)).status) return
    } catch { /* still starting */ }
    await sleep(25)
  }
  throw new Error('director pipeline server did not start')
}

async function stopServer(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) return
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
  child.kill('SIGTERM')
  await Promise.race([exited, sleep(5_000)])
  if (child.exitCode === null) child.kill('SIGKILL')
}

function assertPublicPipelineResponse(value: unknown, label: string): void {
  const serialized = JSON.stringify(value)
  assert.equal(serialized.includes(dataDir), false, `${label} leaked the fixture data directory`)
  assert.equal(serialized.includes('sourcePath'), false, `${label} leaked a private source path`)
  assert.equal(serialized.includes('ownerSub'), false, `${label} leaked ownerSub`)
  assert.equal(serialized.includes('requestHash'), false, `${label} leaked requestHash`)
}

async function post(headers: HttpHeaders, body: Record<string, unknown>) {
  const response = await fetch(`${base}/api/director-pipelines`, {
    method: 'POST', headers, body: JSON.stringify(body),
  })
  return { response, ...(await bodyOf(response)) }
}

async function get(headers: HttpHeaders, query: Record<string, string>): Promise<{ response: Response; text: string; payload: any }> {
  const url = new URL(`${base}/api/director-pipelines`)
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
  const response = await fetch(url, { headers })
  const parsed = await bodyOf(response)
  return { response, ...parsed }
}

async function waitForPipeline(headers: HttpHeaders, nodeId: string, jobId: string, ok: (pipeline: any) => boolean, label: string, timeout = 30_000): Promise<any> {
  const deadline = Date.now() + timeout
  let last: any = null
  while (Date.now() < deadline) {
    const result = await get(headers, { nodeId, jobId })
    assert.equal(result.response.status, 200, `${label}: ${result.text}`)
    assertPublicPipelineResponse(result.payload, `${label} status`)
    last = result.payload.pipeline
    if (ok(last)) return last
    await sleep(100)
  }
  throw new Error(`${label} did not reach an expected state: ${JSON.stringify(last)}`)
}

let server: ChildProcess | undefined
let database: { close: () => void } | undefined
try {
  const { db, users, sessions, films, canvases, nodes } = await import('../src/db/index.ts')
  database = db
  const owner = 'director-pipeline-http-user'
  const stranger = 'director-pipeline-http-stranger'
  users.upsert({ sub: owner, username: owner, name: owner, picture: '' }, '')
  users.upsert({ sub: stranger, username: stranger, name: stranger, picture: '' }, '')
  const sid = sessions.create(owner)
  const strangerSid = sessions.create(stranger)

  const film = films.create({ id: 'film_pipeline_http', title: 'pipeline HTTP', ownerSub: owner })
  const canvasId = canvases.defaultId(film.id)
  const otherCanvas = canvases.create(film.id, '另一画布').id
  const otherFilm = films.create({ id: 'film_pipeline_http_other', title: '另一工程', ownerSub: owner })
  const otherFilmCanvas = canvases.defaultId(otherFilm.id)

  const scene = {
    version: 1, sceneId: 'scene_pipeline_http', revision: 0, duration: 2, ratio: '16:9',
    environment: { sky: '#060608', ground: true, grid: true },
    objects: [{ id: 'camera_http', kind: 'camera', name: '主机位', position: [0, 1.5, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1.2, 0], fov: 50, keys: [] }],
  }
  const directorId = 'director_pipeline_http'
  const videoId = 'video_pipeline_http'
  const retryVideoId = 'video_pipeline_http_retry'
  const otherDirectorId = 'director_pipeline_http_other'
  const otherVideoId = 'video_pipeline_http_other'
  nodes.create(film.id, { id: directorId, canvasId, type: 'director', name: '导演台', data: { directorScene: scene } })
  nodes.create(film.id, { id: videoId, canvasId, type: 'upload', name: '参考视频', params: { path: 'uploads/pipeline-http/reference.mp4' } })
  nodes.create(film.id, { id: retryVideoId, canvasId, type: 'upload', name: '第二参考视频', params: { path: 'uploads/pipeline-http/retry.mp4' } })
  nodes.create(otherFilm.id, { id: otherDirectorId, canvasId: otherFilmCanvas, type: 'director', name: '另一工程导演台', data: { directorScene: { ...scene, sceneId: 'scene_pipeline_http_other' } } })
  nodes.create(otherFilm.id, { id: otherVideoId, canvasId: otherFilmCanvas, type: 'upload', name: '另一工程参考', params: { path: 'uploads/pipeline-http/reference.mp4' } })
  // Keep this node around to prove the same project’s other canvas is not
  // accidentally included in a scoped list, even though no job is started on it.
  nodes.create(film.id, { id: 'director_pipeline_http_other_canvas', canvasId: otherCanvas, type: 'director', name: '另一画布导演台', data: { directorScene: { ...scene, sceneId: 'scene_pipeline_http_canvas_b' } } })

  const uploadDir = join(dataDir, 'uploads', 'pipeline-http')
  mkdirSync(uploadDir, { recursive: true })
  const makeVideo = (target: string, color: string) => execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=24:d=2`,
    '-c:v', 'libx264', '-threads', '1', target,
  ], { stdio: 'pipe' })
  makeVideo(join(uploadDir, 'reference.mp4'), 'gray')
  makeVideo(join(uploadDir, 'retry.mp4'), 'blue')

  server = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
    cwd: process.cwd(), env: process.env, stdio: 'ignore',
  })
  await waitForServer(server)
  const headers = { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' }
  const strangerHeaders = { cookie: `pop_sid=${strangerSid}`, 'content-type': 'application/json' }

  const initial = await get(headers, { nodeId: directorId })
  assert.equal(initial.response.status, 200, initial.text)
  assert.deepEqual(initial.payload.pipelines, [])
  assert.equal(initial.payload.filmId, film.id)
  assert.equal(initial.payload.canvasId, canvasId)
  assertPublicPipelineResponse(initial.payload, 'empty pipeline list')

  const startBody = {
    action: 'start', nodeId: directorId, sourceNodeId: videoId,
    intent: '按参考视频生成白模运镜预演', expectedRevision: 0,
    requestId: 'pipeline-http-start', captureMotion: false,
  }
  const started = await post(headers, startBody)
  assert.ok(started.text, 'start response should contain JSON')
  assert.equal(started.response.status, 202, started.text)
  assert.equal(started.payload.replayed, false)
  assert.equal(typeof started.payload.pipeline?.id, 'string')
  assert.equal(started.payload.pipeline.filmId, film.id)
  assert.equal(started.payload.pipeline.canvasId, canvasId)
  assert.equal(started.payload.pipeline.nodeId, directorId)
  assert.equal(started.payload.pipeline.steps[0].status, 'running')
  assert.equal(typeof started.payload.analysisId, 'string')
  assertPublicPipelineResponse(started.payload, 'start')
  const pipelineId = started.payload.pipeline.id as string

  const replay = await post(headers, { ...startBody, options: {} })
  assert.equal(replay.response.status, 200, replay.text)
  assert.equal(replay.payload.replayed, true)
  assert.equal(replay.payload.pipeline.id, pipelineId)
  assertPublicPipelineResponse(replay.payload, 'idempotent replay')

  const conflict = await post(headers, { ...startBody, intent: '另一种导演意图' })
  assert.equal(conflict.response.status, 409, conflict.text)
  assertPublicPipelineResponse(conflict.payload, 'start conflict')

  const statusByJob = await get(headers, { nodeId: directorId, jobId: pipelineId })
  assert.equal(statusByJob.response.status, 200, statusByJob.text)
  assert.equal(statusByJob.payload.pipeline.id, pipelineId)
  assertPublicPipelineResponse(statusByJob.payload, 'status by job')

  const list = await get(headers, { nodeId: directorId })
  assert.equal(list.response.status, 200, list.text)
  assert.equal(list.payload.pipelines.length, 1)
  assert.equal(list.payload.pipelines[0].id, pipelineId)
  assertPublicPipelineResponse(list.payload, 'scoped list')

  const strangerStatus = await get(strangerHeaders, { nodeId: directorId, jobId: pipelineId })
  assert.equal(strangerStatus.response.status, 404, strangerStatus.text)

  // Let the real local analysis and event extractor advance the ordinary
  // no-capture path to the browser review checkpoint.
  const reviewed = await waitForPipeline(headers, directorId, pipelineId,
    pipeline => pipeline.steps[2]?.status === 'needs_review' || pipeline.status === 'failed',
    'reference analysis/extraction')
  assert.equal(reviewed.steps[0].status, 'completed')
  assert.equal(reviewed.steps[1].status, 'completed')
  assert.equal(reviewed.steps[2].status, 'needs_review', JSON.stringify(reviewed))

  // A second start on the same source snapshot proves the browser handoff is
  // durable. It should stop at needs_browser_capture and never invent frames.
  const captureStart = await post(headers, {
    action: 'start', nodeId: directorId, sourceNodeId: videoId,
    intent: '按参考视频采集动作并预演', expectedRevision: 0,
    requestId: 'pipeline-http-capture', captureMotion: true,
  })
  assert.equal(captureStart.response.status, 202, captureStart.text)
  const captureId = captureStart.payload.pipeline.id as string
  assertPublicPipelineResponse(captureStart.payload, 'capture start')
  const browserWait = await waitForPipeline(headers, directorId, captureId,
    pipeline => pipeline.status === 'needs_browser_capture' || pipeline.status === 'failed',
    'browser capture handoff')
  assert.equal(browserWait.status, 'needs_browser_capture', JSON.stringify(browserWait))
  const captureStep = browserWait.steps.find((step: any) => step.id === 'retarget-motion')
  assert.equal(captureStep.status, 'needs_browser_capture')
  assert.equal(typeof captureStep.taskId, 'string')

  const cancelled = await post(headers, { action: 'cancel', nodeId: directorId, jobId: captureId })
  assert.equal(cancelled.response.status, 200, cancelled.text)
  assert.equal(cancelled.payload.cancelled, true)
  assert.equal(cancelled.payload.pipeline.status, 'cancelled')
  assertPublicPipelineResponse(cancelled.payload, 'cancel')
  const cancelledReplay = await post(headers, { action: 'cancel', nodeId: directorId, jobId: captureId })
  assert.equal(cancelledReplay.response.status, 200, cancelledReplay.text)
  // The mutation itself is idempotent; the adapter may report the terminal
  // state as cancelled again so clients can safely replay after a lost reply.
  assert.equal(cancelledReplay.payload.cancelled, true)
  assert.equal(cancelledReplay.payload.pipeline.status, 'cancelled')

  // Build a separate source snapshot and force its analysis to a cancelled
  // child state. The HTTP status/retry actions then prove the pipeline can
  // requeue that exact child identity instead of creating a duplicate.
  const retryStart = await post(headers, {
    action: 'start', nodeId: directorId, sourceNodeId: retryVideoId,
    intent: '验证参考分析重试', expectedRevision: 0,
    requestId: 'pipeline-http-retry', captureMotion: false,
  })
  assert.equal(retryStart.response.status, 202, retryStart.text)
  const retryId = retryStart.payload.pipeline.id as string
  const analysisId = retryStart.payload.analysisId as string
  // This is fixture control only; no product path can forge another user’s
  // child. Setting the local child cancelled makes the retry branch reliable
  // even on a very fast ffmpeg host.
  db.prepare(`UPDATE director_reference_analyses SET status='cancelled',error=NULL,updatedAt=? WHERE id=? AND ownerSub=?`).run(Date.now(), analysisId, owner)
  const failed = await waitForPipeline(headers, directorId, retryId,
    pipeline => pipeline.status === 'failed', 'failed child propagation')
  assert.equal(failed.steps[0].status, 'failed', JSON.stringify(failed))
  const retried = await post(headers, { action: 'retry', nodeId: directorId, jobId: retryId })
  assert.equal(retried.response.status, 200, retried.text)
  assert.equal(retried.payload.retried, true)
  assert.notEqual(retried.payload.pipeline.status, 'failed')
  assertPublicPipelineResponse(retried.payload, 'retry')
  // Stop the retried fixture promptly; the ordinary capture pipeline above
  // already covered the user-visible cancel path.
  await post(headers, { action: 'cancel', nodeId: directorId, jobId: retryId })

  // Start a job in another project and prove a scoped list cannot leak it.
  const otherStart = await post(headers, {
    action: 'start', nodeId: otherDirectorId, sourceNodeId: otherVideoId,
    intent: '另一工程测试', expectedRevision: 0,
    requestId: 'pipeline-http-other', captureMotion: false,
  })
  assert.equal(otherStart.response.status, 202, otherStart.text)
  const otherId = otherStart.payload.pipeline.id as string
  assert.equal((await get(headers, { nodeId: directorId })).payload.pipelines.some((item: any) => item.id === otherId), false)
  const wrongNode = await get(headers, { nodeId: directorId, jobId: otherId })
  assert.equal(wrongNode.response.status, 409, wrongNode.text)
  const wrongCanvas = await get(headers, { nodeId: 'director_pipeline_http_other_canvas' })
  assert.equal(wrongCanvas.response.status, 200, wrongCanvas.text)
  assert.deepEqual(wrongCanvas.payload.pipelines, [])

  const unknownReference = await post(headers, {
    action: 'start', nodeId: directorId, sourceNodeId: videoId,
    referenceVideoId: 'ref_does_not_exist', intent: '未知参考应拒绝',
    expectedRevision: 0, requestId: 'pipeline-http-unknown', captureMotion: false,
  })
  assert.equal(unknownReference.response.status, 400, unknownReference.text)
  assert.match(String(unknownReference.payload?.error ?? ''), /参考视频不存在|不属于当前用户/)
  assertPublicPipelineResponse(unknownReference.payload, 'unknown reference')

  console.log('PASS director pipeline HTTP auth, start/status/list, idempotency, review/browser handoff, cancel/retry, project/canvas isolation and response redaction')
} finally {
  await stopServer(server)
  try { database?.close() } catch { /* already closed */ }
  rmSync(dataDir, { recursive: true, force: true })
}
