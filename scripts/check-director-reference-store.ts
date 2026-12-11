/** Focused persistence/queue check for the Stage 6 director reference bridge. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = mkdtempSync('/tmp/popxtv-director-reference-store-')
process.env.DATA_DIR = root
const sourceDir = join(root, 'uploads', 'tester')
mkdirSync(sourceDir, { recursive: true })
const sourcePath = join(sourceDir, 'reference.mp4')
execFileSync('ffmpeg', [
  '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=24:d=3',
  '-c:v', 'libx264', '-threads', '1', sourcePath,
], { stdio: 'pipe' })

try {
  const { films, canvases, nodes } = await import('../src/db/index.ts')
  const { directorReferences } = await import('../src/domain/director-reference.ts')
  const film = films.create({ id: 'film_ref_check', title: 'reference check', ownerSub: 'tester' })
  const canvasId = canvases.defaultId(film.id)
  nodes.create(film.id, { id: 'director_ref_check', filmId: film.id, canvasId, type: 'director', data: { directorScene: { revision: 4 } } })
  nodes.create(film.id, { id: 'upload_ref_check', filmId: film.id, canvasId, type: 'upload', name: 'reference', params: { path: 'uploads/tester/reference.mp4' } })

  const video = await directorReferences.registerVideo({
    filmId: film.id, canvasId, nodeId: 'director_ref_check', sourceNodeId: 'upload_ref_check',
    ownerSub: 'tester', sourcePath: 'uploads/tester/reference.mp4', sourceName: 'reference', sourceRevision: 4,
  })
  assert.equal(video.sourceHash.length, 64)
  assert.equal(video.sourceRevision, 4)
  const first = directorReferences.createAnalysis({
    referenceVideoId: video.id, filmId: film.id, canvasId, nodeId: 'director_ref_check', ownerSub: 'tester',
    requestId: 'reference_check_1', requestHash: 'same', baseRevision: 4, sourceIn: 0.5, sourceOut: 2.5,
  })
  const replay = directorReferences.createAnalysis({
    referenceVideoId: video.id, filmId: film.id, canvasId, nodeId: 'director_ref_check', ownerSub: 'tester',
    requestId: 'reference_check_1', requestHash: 'same', baseRevision: 4, sourceIn: 0.5, sourceOut: 2.5,
  })
  assert.equal(replay.replayed, true)
  assert.equal(replay.conflict, false)
  directorReferences.enqueue(first.analysis.id, 'tester')
  for (let i = 0; i < 100; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    const current = directorReferences.getAnalysis(first.analysis.id, 'tester')
    if (current?.status === 'completed' || current?.status === 'failed') {
      assert.equal(current.status, 'completed', current.error ?? '')
      assert.ok(current.result?.segments.every((s) => s.in >= 0.5 && s.out <= 2.5))
      break
    }
    if (i === 99) throw new Error('分析任务未在检查窗口内结束')
  }
  assert.equal(directorReferences.publicById(video.id, 'other'), null)
  const publicView = directorReferences.publicById(video.id, 'tester')
  assert.equal(publicView?.analysis?.status, 'completed')
  assert.equal(publicView?.sourceHash.length, 64)
  const pending = directorReferences.createAnalysis({
    referenceVideoId: video.id, filmId: film.id, canvasId, nodeId: 'director_ref_check', ownerSub: 'tester',
    requestId: 'reference_check_cancel', requestHash: 'cancel', baseRevision: 4, sourceIn: null, sourceOut: null,
  })
  const cancelled = directorReferences.cancelAnalysis(pending.analysis.id, 'tester')
  assert.equal(cancelled?.status, 'cancelled')
  directorReferences.enqueue(pending.analysis.id, 'tester')
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(directorReferences.getAnalysis(pending.analysis.id, 'tester')?.status, 'cancelled')
  console.log('PASS director reference registration, project scope, range analysis, hash and idempotency')
} finally {
  rmSync(root, { recursive: true, force: true })
}
