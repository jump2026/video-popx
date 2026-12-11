/** HTTP regression for the project-scoped director reference endpoint. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = mkdtempSync('/tmp/popxtv-director-reference-http-')
const port = 28700 + Math.floor(Math.random() * 200)
process.env.DATA_DIR = root
process.env.HOST = '127.0.0.1'
process.env.PORT = String(port)
delete process.env.LLM_API_KEY

const sourceDir = join(root, 'uploads', 'reference-http-user')
mkdirSync(sourceDir, { recursive: true })
const source = join(sourceDir, 'reference.mp4')
execFileSync('ffmpeg', [
  '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=24:d=3',
  '-c:v', 'libx264', '-threads', '1', source,
], { stdio: 'pipe' })

let serverProcess: ReturnType<typeof spawn> | undefined
try {
  const { artifacts, users, sessions, films, canvases, nodes } = await import('../src/db/index.ts')
  const sub = 'reference-http-user'
  users.upsert({ sub, username: sub, name: sub, picture: '' }, '')
  const sid = sessions.create(sub)
  const film = films.create({ id: 'film_reference_http', title: 'reference http', ownerSub: sub })
  const canvasId = canvases.defaultId(film.id)
  const directorId = 'director_reference_http'
  const videoId = 'video_reference_http'
  const otherCanvas = canvases.create(film.id, '第二画布').id
  const scene = {
    version: 1, sceneId: directorId, revision: 0, duration: 3, ratio: '16:9',
    environment: { sky: '#060608', ground: true, grid: true },
    objects: [{ id: 'camera', kind: 'camera', name: '机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] }],
  }
  nodes.create(film.id, { id: directorId, canvasId, type: 'director', name: '导演台', data: { directorScene: scene } })
  nodes.create(film.id, { id: videoId, canvasId, type: 'upload', name: '参考视频', params: { path: 'uploads/reference-http-user/reference.mp4' } })
  const generatedId = 'video_generated_reference_http'
  nodes.create(film.id, { id: generatedId, canvasId, type: 'video', name: '已生成视频', params: { tier: 'draft' } })
  const generatedArtifact = artifacts.create({ filmId: film.id, nodeId: generatedId, kind: 'video', tier: 'draft', model: 'fixture', prompt: 'reference', params: {} })
  artifacts.patch(generatedArtifact.id, { status: 'completed', path: 'uploads/reference-http-user/reference.mp4' })
  assert.equal(artifacts.selectedForNode(generatedId, 'video', 'draft')?.path, 'uploads/reference-http-user/reference.mp4')
  nodes.create(film.id, { id: 'video_other_canvas', canvasId: otherCanvas, type: 'upload', name: '另一画布视频', params: { path: 'uploads/reference-http-user/reference.mp4' } })
  const base = `http://127.0.0.1:${port}`
  serverProcess = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
    cwd: new URL('..', import.meta.url),
    env: process.env,
    stdio: 'ignore',
  })
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).status) break } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  const headers = { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' }
  const body = JSON.stringify({ nodeId: directorId, sourceNodeId: videoId, sourceIn: 0.5, sourceOut: 2.5, baseRevision: 0, requestId: 'reference-http-1' })
  const first = await fetch(`${base}/api/director-references`, { method: 'POST', headers, body })
  const firstText = await first.text()
  assert.ok(first.status === 202 || first.status === 200, firstText)
  const firstPayload = JSON.parse(firstText) as any
  assert.equal(firstPayload.filmId, film.id)
  assert.equal(firstPayload.canvasId, canvasId)
  assert.equal(firstPayload.source.nodeId, videoId)
  assert.equal(typeof firstPayload.sourceHash, 'string')
  assert.equal('sourcePath' in firstPayload, false)
  assert.ok(firstPayload.analysisId)

  // The original upload may disappear while a client retries. Exact replay is
  // checked before reprobe/revision validation and must still return the task
  // backed by its immutable reference snapshot.
  rmSync(source, { force: true })
  const replay = await fetch(`${base}/api/director-references`, { method: 'POST', headers, body })
  const replayPayload = JSON.parse(await replay.text()) as any
  assert.equal(replay.status, 200)
  assert.equal(replayPayload.replayed, true)
  assert.equal(replayPayload.analysisId, firstPayload.analysisId)

  // Restore the fixture for the generated-video and cross-canvas cases below;
  // the first analysis itself continues to use its snapshot.
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=24:d=3',
    '-c:v', 'libx264', '-threads', '1', source,
  ], { stdio: 'pipe' })

  const one = await fetch(`${base}/api/director-references/${encodeURIComponent(firstPayload.id)}`, { headers })
  const onePayload = JSON.parse(await one.text()) as any
  assert.equal(one.status, 200)
  assert.equal(onePayload.id, firstPayload.id)
  assert.equal(onePayload.source.nodeId, videoId)
  assert.equal('sourcePath' in onePayload, false)

  for (let i = 0; i < 120; i++) {
    const current = await fetch(`${base}/api/director-references/${encodeURIComponent(firstPayload.id)}`, { headers })
    const payload = JSON.parse(await current.text()) as any
    if (payload.analysis?.status === 'completed') {
      assert.ok(payload.analysis.result.segments.every((segment: any) => segment.in >= 0.5 && segment.out <= 2.5))
      break
    }
    if (i === 119) throw new Error(`analysis did not finish: ${JSON.stringify(payload.analysis)}`)
    await new Promise(resolve => setTimeout(resolve, 50))
  }

  const completed = JSON.parse(await (await fetch(`${base}/api/director-references/${encodeURIComponent(firstPayload.id)}`, { headers })).text()) as any
  const firstSegment = completed.analysis?.result?.segments?.[0]?.id
  assert.ok(firstSegment)
  const selectionBody = JSON.stringify({ analysisId: firstPayload.analysisId, segmentIds: [firstSegment], expectedRevision: 0, requestId: 'reference-http-select-1' })
  const selected = await fetch(`${base}/api/director-references/${encodeURIComponent(firstPayload.id)}/selection`, { method: 'POST', headers, body: selectionBody })
  const selectedPayload = JSON.parse(await selected.text()) as any
  assert.equal(selected.status, 201)
  assert.deepEqual(selectedPayload.selection.segmentIds, [firstSegment])
  const selectedReplay = await fetch(`${base}/api/director-references/${encodeURIComponent(firstPayload.id)}/selection`, { method: 'POST', headers, body: selectionBody })
  assert.equal(selectedReplay.status, 200)
  assert.equal((JSON.parse(await selectedReplay.text()) as any).replayed, true)

  const generated = await fetch(`${base}/api/director-references`, {
    method: 'POST', headers,
    body: JSON.stringify({ nodeId: directorId, sourceNodeId: generatedId, baseRevision: 0, requestId: 'reference-http-generated-1' }),
  })
  const generatedPayload = JSON.parse(await generated.text()) as any
  assert.ok(generated.status === 202 || generated.status === 200, JSON.stringify(generatedPayload))
  assert.equal(generatedPayload.source.kind, 'video')

  const crossCanvas = await fetch(`${base}/api/director-references`, {
    method: 'POST', headers,
    body: JSON.stringify({ nodeId: directorId, sourceNodeId: 'video_other_canvas', baseRevision: 0, requestId: 'reference-http-cross' }),
  })
  assert.equal(crossCanvas.status, 400)
  users.upsert({ sub: 'reference-http-other', username: 'reference-http-other', name: 'other', picture: '' }, '')
  const otherSid = sessions.create('reference-http-other')
  const other = await fetch(`${base}/api/director-references/${encodeURIComponent(firstPayload.id)}`, { headers: { cookie: `pop_sid=${otherSid}` } })
  assert.equal(other.status, 404)
  const list = await fetch(`${base}/api/director-references?nodeId=${directorId}`, { headers })
  const listPayload = JSON.parse(await list.text()) as any
  assert.equal(list.status, 200)
  assert.equal(listPayload.references.length, 2)
  console.log('PASS director reference HTTP registration, range analysis, replay, selection and project/canvas isolation')
} finally {
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill('SIGTERM')
    await new Promise<void>((resolve) => serverProcess!.once('exit', () => resolve()))
  }
  rmSync(root, { recursive: true, force: true })
}
