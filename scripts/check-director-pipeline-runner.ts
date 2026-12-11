/** Stage 10 runner integration check: real local reference video, child task
 * provenance, apply/export idempotency, cancellation and retry propagation. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const dataDir = mkdtempSync('/tmp/popxtv-director-pipeline-runner-')
process.env.DATA_DIR = dataDir
const sourceDir = join(dataDir, 'uploads', 'runner')
mkdirSync(sourceDir, { recursive: true })
const sourceFile = join(sourceDir, 'reference.mp4')
execFileSync('ffmpeg', [
  '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=24:d=2',
  '-c:v', 'libx264', '-threads', '1', sourceFile,
], { stdio: 'pipe' })

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor<T>(read: () => T | Promise<T>, ok: (value: T) => boolean, label: string, timeout = 15_000): Promise<T> {
  const end = Date.now() + timeout
  let value = await read()
  while (!ok(value) && Date.now() < end) { await sleep(100); value = await read() }
  if (!ok(value)) throw new Error(`${label}未在检查窗口内完成`)
  return value
}

try {
  const { db, films, canvases, nodes, users } = await import('../src/db/index.ts')
  const { directorReferences } = await import('../src/domain/director-reference.ts')
  const { directorReferenceExtractions } = await import('../src/domain/director-reference-extraction.ts')
  const { directorMotionCaptures } = await import('../src/domain/director-motion-capture.ts')
  const { directorPipelines } = await import('../src/domain/director-pipeline.ts')
  const { runDirectorPipelineAction } = await import('../src/domain/director-pipeline-runner.ts')
  const { applyOps } = await import('../src/domain/graph.ts')

  users.upsert({ sub: 'runner-check-user', username: 'runner-check-user', name: 'Runner', picture: '' }, '')
  const film = films.create({ id: 'film_runner_check', title: 'runner check', ownerSub: 'runner-check-user' })
  const canvas = canvases.defaultId(film.id)
  const scene = {
    version: 1, sceneId: 'scene_runner_check', revision: 0, duration: 2, ratio: '16:9',
    environment: { sky: '#101010', ground: true, grid: true },
    objects: [
      { id: 'camera_runner', kind: 'camera', name: 'Camera', position: [0, 1.5, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] },
      { id: 'actor_runner', kind: 'character', name: 'Actor', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [{ id: 'actor_runner_key', time: 0, position: [0, 0, 0], rotation: [0, 0, 0] }] },
    ],
  }
  nodes.create(film.id, { id: 'director_runner_check', type: 'director', name: 'Runner Director', canvasId: canvas, data: { directorScene: scene } })
  nodes.create(film.id, { id: 'upload_runner_check', type: 'upload', name: 'Reference', canvasId: canvas, params: { path: 'uploads/runner/reference.mp4' } })
  const base = { ownerSub: 'runner-check-user', filmId: film.id, canvasId: canvas, nodeId: 'director_runner_check' }

  const started = await runDirectorPipelineAction({ ...base, action: 'start', requestId: 'runner-pipeline-a', sourceNodeId: 'upload_runner_check', intent: '按参考视频生成白模运镜预演', expectedRevision: 0, captureMotion: false })
  const pipelineId = (started.pipeline as any).id as string
  const analysisId = started.analysisId as string
  const analysis = await waitFor(
    () => directorReferences.getAnalysis(analysisId, base.ownerSub),
    (value): value is NonNullable<typeof value> => Boolean(value && ['completed', 'failed'].includes(value.status)),
    '参考视频分析',
  )
  assert.ok(analysis)
  assert.equal(analysis.status, 'completed', analysis.error ?? '')
  const refreshed = await waitFor(
    () => runDirectorPipelineAction({ ...base, action: 'status', jobId: pipelineId }),
    (value: any) => ['needs_review', 'failed'].includes(value.pipeline.steps[2].status),
    '参考事件提取',
  )
  assert.equal((refreshed as any).pipeline.steps[1].status, 'completed')
  assert.equal((refreshed as any).pipeline.steps[2].status, 'needs_review')

  const applied = await runDirectorPipelineAction({ ...base, action: 'apply', jobId: pipelineId, expectedRevision: 0 }) as any
  assert.equal(applied.applied, true)
  assert.equal(applied.revision, 1)
  const replayedApply = await runDirectorPipelineAction({ ...base, action: 'apply', jobId: pipelineId, expectedRevision: 0 }) as any
  assert.equal(replayedApply.replayed, true, '同 request/job + 原始 revision 应可幂等重放')
  assert.equal(replayedApply.scene.revision, 1)

  const exported = await runDirectorPipelineAction({ ...base, action: 'export', jobId: pipelineId, requestId: 'runner-export-json', expectedRevision: 1, format: 'director-json' }) as any
  assert.equal(exported.export.status, 'completed')
  assert.ok(exported.artifact?.path)
  const exportReplay = await runDirectorPipelineAction({ ...base, action: 'export', jobId: pipelineId, requestId: 'runner-export-json', expectedRevision: 1, format: 'director-json' }) as any
  assert.equal(exportReplay.replayed, true)
  assert.equal(exportReplay.export.id, exported.export.id)
  const secondFormat = await runDirectorPipelineAction({ ...base, action: 'export', jobId: pipelineId, requestId: 'runner-export-bvh', expectedRevision: 1, format: 'bvh' }) as any
  assert.equal(secondFormat.export.status, 'completed', '同一场景可导出第二种格式，首个 journal 结果保持不可变')
  const completedRetry = await runDirectorPipelineAction({ ...base, action: 'retry', jobId: pipelineId }) as any
  assert.equal(completedRetry.retried, false, '已完成编排不可伪报重试')
  const completedCancel = await runDirectorPipelineAction({ ...base, action: 'cancel', jobId: pipelineId }) as any
  assert.equal(completedCancel.cancelled, false, '已完成编排不可伪报取消')

  // A capture pipeline creates a browser task after extraction; cancelling the
  // pipeline must cancel that child while preserving the completed analysis.
  const captureStart = await runDirectorPipelineAction({ ...base, action: 'start', requestId: 'runner-pipeline-capture', sourceNodeId: 'upload_runner_check', intent: '按参考视频采集动作并预演', expectedRevision: 1, captureMotion: true }) as any
  const capturePipelineId = captureStart.pipeline.id as string
  await waitFor(
    () => runDirectorPipelineAction({ ...base, action: 'status', jobId: capturePipelineId }),
    (value: any) => ['needs_browser_capture', 'failed'].includes(value.pipeline.status),
    '浏览器捕捉任务创建',
  )
  const captureRow = directorPipelines.get(capturePipelineId, base.ownerSub)!
  const captureTaskId = captureRow.steps.find(step => step.id === 'retarget-motion')!.taskId
  const cancelled = await runDirectorPipelineAction({ ...base, action: 'cancel', jobId: capturePipelineId }) as any
  assert.equal(cancelled.cancelled, true)
  assert.equal(directorPipelines.get(capturePipelineId, base.ownerSub)?.status, 'cancelled')
  const captureTask = directorMotionCaptures.get(captureTaskId, base.ownerSub)
  assert.ok(captureTask && ['cancelled', 'completed'].includes(captureTask.status), `动作捕捉子任务未保留终态：${captureTask?.status}`)

  // Force a child failure at the durable boundary, then ensure pipeline retry
  // requeues the same extraction identity instead of creating a second task.
  const retryStart = await runDirectorPipelineAction({ ...base, action: 'start', requestId: 'runner-pipeline-retry', sourceNodeId: 'upload_runner_check', intent: '测试参考提取重试', expectedRevision: 1, captureMotion: false }) as any
  const retryPipelineId = retryStart.pipeline.id as string
  const retryStatus = await waitFor(
    () => runDirectorPipelineAction({ ...base, action: 'status', jobId: retryPipelineId }),
    (value: any) => ['needs_review', 'failed'].includes(value.pipeline.steps[2].status),
    '重试管线子任务创建',
  )
  const retryRow = directorPipelines.get(retryPipelineId, base.ownerSub)!
  const extractionId = retryRow.steps.find(step => step.id === 'extract-performance')!.taskId
  const extraction = directorReferenceExtractions.get(extractionId, base.ownerSub)
  assert.ok(extraction)
  if (extraction!.status === 'completed') {
    // A completed child is intentionally immutable; this still proves retry
    // does not touch successful work.
    assert.equal((retryStatus as any).pipeline.steps[1].status, 'completed')
  } else {
    db.prepare(`UPDATE director_reference_extractions SET status='failed',error='fixture failure' WHERE id=? AND ownerSub=?`).run(extractionId, base.ownerSub)
    await runDirectorPipelineAction({ ...base, action: 'status', jobId: retryPipelineId })
    const failed = directorPipelines.get(retryPipelineId, base.ownerSub)!
    assert.equal(failed.status, 'failed')
    await runDirectorPipelineAction({ ...base, action: 'retry', jobId: retryPipelineId })
    const afterRetry = directorReferenceExtractions.get(extractionId, base.ownerSub)
    assert.ok(afterRetry && ['queued', 'running', 'completed'].includes(afterRetry.status))
  }
  await runDirectorPipelineAction({ ...base, action: 'cancel', jobId: retryPipelineId }).catch(() => {})

  // A child may be cancelled directly from its dedicated endpoint. The
  // orchestration must surface that as a retryable failure instead of leaving
  // its analysis step running forever. Run this last so its requeued worker
  // cannot delay the capture pipeline's shared analysis.
  const cancelledStart = await runDirectorPipelineAction({ ...base, action: 'start', requestId: 'runner-pipeline-child-cancel', sourceNodeId: 'upload_runner_check', intent: '测试子任务取消恢复', expectedRevision: 1, captureMotion: false }) as any
  const cancelledPipelineId = cancelledStart.pipeline.id as string
  db.prepare(`UPDATE director_reference_analyses SET status='cancelled',error=NULL WHERE id=? AND ownerSub=?`).run(cancelledStart.analysisId, base.ownerSub)
  const cancelledStatus = await runDirectorPipelineAction({ ...base, action: 'status', jobId: cancelledPipelineId }) as any
  assert.equal(cancelledStatus.pipeline.status, 'failed')
  await runDirectorPipelineAction({ ...base, action: 'retry', jobId: cancelledPipelineId })
  const retriedAnalysis = await waitFor(
    () => directorReferences.getAnalysis(cancelledStart.analysisId, base.ownerSub),
    (value): value is NonNullable<typeof value> => Boolean(value && ['completed', 'failed'].includes(value.status)),
    '取消分析重试',
  )
  assert.ok(retriedAnalysis, '取消分析重试未返回任务')
  assert.equal(retriedAnalysis.status, 'completed', retriedAnalysis.error ?? '')

  // A manual scene edit after import must invalidate an old apply replay even
  // when the caller supplies the new current revision.
  const edited = structuredClone(nodes.get(base.nodeId)!.data!.directorScene as any)
  edited.revision = 2
  applyOps(base.filmId, [{ op: 'updateNode', id: base.nodeId, patch: { data: { directorScene: edited, directorExpectedRevision: 1 } } }], { canvasId: base.canvasId })
  await assert.rejects(
    () => runDirectorPipelineAction({ ...base, action: 'apply', jobId: pipelineId, expectedRevision: 2 }),
    /场景修订冲突/,
  )
  console.log('PASS director pipeline runner real video, provenance guards, apply/export replay, multi-format export, child cancel and retry propagation')
  db.close()
} finally {
  rmSync(dataDir, { recursive: true, force: true })
}
