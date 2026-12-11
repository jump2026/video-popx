/** Stage 10 durable workflow invariants; no external models or paid jobs. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'

const dataDir = mkdtempSync('/tmp/popxtv-director-pipeline-')
process.env.DATA_DIR = dataDir

try {
  const { directorPipelines, publicDirectorPipeline } = await import('../src/domain/director-pipeline.ts')
  const scope = { filmId: 'film_pipeline', canvasId: 'canvas_pipeline', nodeId: 'director_pipeline' }
  const scene = {
    version: 1, sceneId: 'scene_pipeline', revision: 4, duration: 4, ratio: '16:9',
    environment: { ground: true, grid: true, sky: '#060608' },
    objects: [{ id: 'camera_1', kind: 'camera', name: '主机位', position: [0, 1.5, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1.2, 0], fov: 50, keys: [] }],
  }
  const input = { ...scope, ownerSub: 'tester', requestId: 'pipeline_check_01', referenceVideoId: 'ref_video_01', scene, intent: '照参考视频生成一版白模', options: { autoApply: true, captureMotion: false } }
  const created = directorPipelines.create(input)
  const id = created.pipeline.id
  assert.equal(created.pipeline.status, 'queued')
  assert.equal(created.replayed, false)
  assert.equal(created.conflict, false)
  const replay = directorPipelines.create({ ...input, options: { captureMotion: false, autoApply: true } })
  assert.equal(replay.pipeline.id, id)
  assert.equal(replay.replayed, true)
  assert.equal(replay.conflict, false, 'option key order must not break idempotency')
  assert.equal(directorPipelines.create({ ...input, intent: '生成不同结果' }).conflict, true)
  assert.equal(directorPipelines.create({ ...input, scene: { ...scene, revision: 5 } }).conflict, true)
  assert.equal(directorPipelines.create({ ...input, canvasId: 'other_canvas' }).conflict, true)
  assert.equal(directorPipelines.get(id, 'outsider'), null)
  assert.equal(directorPipelines.get(id, 'tester', { ...scope, filmId: 'other_film' }), null)
  assert.equal(directorPipelines.findRequest(input.requestId, 'tester', { ...scope, nodeId: 'other_director' }), null)
  assert.equal(directorPipelines.list({ ownerSub: 'tester', canvasId: 'other_canvas' }).length, 0)
  assert.throws(() => directorPipelines.updateStep(id, 'outsider', 'analyze-reference', { status: 'running' }), /没有此/)
  assert.throws(() => directorPipelines.updateStep(id, 'tester', 'extract-performance', { status: 'running' }), /前一步/)

  const originalStepRequest = created.pipeline.steps[0].requestId
  directorPipelines.updateStep(id, 'tester', 'analyze-reference', { status: 'running', taskId: 'analysis_actual_01', output: { analysisId: 'analysis_actual_01' } }, scope)
  assert.equal(directorPipelines.recover(), 1)
  const recovered = directorPipelines.get(id, 'tester', scope)!
  assert.equal(recovered.status, 'queued')
  assert.equal(recovered.steps[0].status, 'pending')
  assert.equal(recovered.steps[0].taskId, 'analysis_actual_01')
  assert.equal(recovered.steps[0].requestId, originalStepRequest)
  assert.deepEqual(recovered.steps[0].output, { analysisId: 'analysis_actual_01' })
  assert.equal(directorPipelines.recover(), 0)

  directorPipelines.updateStep(id, 'tester', 'analyze-reference', { status: 'completed', output: { ...scope, analysisId: 'analysis_actual_01' } })
  assert.throws(() => directorPipelines.updateStep(id, 'tester', 'analyze-reference', { status: 'completed', output: { analysisId: 'replacement' } }), /不可覆盖/)
  directorPipelines.updateStep(id, 'tester', 'extract-performance', { status: 'running', taskId: 'extract_actual_01' })
  const failed = directorPipelines.updateStep(id, 'tester', 'extract-performance', { status: 'failed', output: { checkpoint: 'retained' }, error: '本地提取失败' })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, '本地提取失败')
  assert.equal(failed.steps[0].status, 'completed')
  assert.throws(() => directorPipelines.updateStep(id, 'tester', 'extract-performance', { status: 'running' }), /先重试/)
  const retried = directorPipelines.retry(id, 'tester', scope)
  assert.equal(retried.steps[0].status, 'completed')
  assert.equal(retried.steps[1].taskId, 'extract_actual_01')
  assert.deepEqual(retried.steps[1].output, { checkpoint: 'retained' })
  assert.equal(retried.error, null)
  assert.throws(() => directorPipelines.updateStep(id, 'tester', 'extract-performance', { status: 'completed', output: { filmId: 'other_film' } }), /不属于/)
  directorPipelines.updateStep(id, 'tester', 'extract-performance', { status: 'completed', output: { draftId: 'draft_01' } })
  directorPipelines.updateStep(id, 'tester', 'retarget-motion', { status: 'needs_browser_capture', taskId: 'mocap_actual_01', output: { cursor: 30 }, warnings: ['保持导演台打开以继续本地捕捉'] })
  assert.equal(directorPipelines.get(id, 'tester')!.status, 'needs_browser_capture')
  assert.equal(directorPipelines.recover(), 0, 'browser capture waits must survive a restart')

  // A fresh process reads the same waiting task and the already completed work.
  const loaded = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
    const {directorPipelines}=await import('./src/domain/director-pipeline.ts');
    process.stdout.write(JSON.stringify(directorPipelines.get(${JSON.stringify(id)},'tester')))
  `], { cwd: process.cwd(), env: { ...process.env, DATA_DIR: dataDir }, encoding: 'utf8' }))
  assert.equal(loaded.status, 'needs_browser_capture')
  assert.equal(loaded.steps[2].taskId, 'mocap_actual_01')
  assert.equal(loaded.steps[2].output.cursor, 30)
  assert.equal(loaded.steps[0].status, 'completed')
  directorPipelines.updateStep(id, 'tester', 'retarget-motion', { status: 'needs_review', output: { draftId: 'retarget_draft' } })
  assert.equal(directorPipelines.get(id, 'tester')!.status, 'needs_review')
  assert.throws(() => directorPipelines.updateStep(id, 'tester', 'retarget-motion', { status: 'completed', revision: 3 }), /修订不能回退/)
  directorPipelines.updateStep(id, 'tester', 'retarget-motion', { status: 'completed', revision: 5, output: { appliedRevision: 5, undoId: 'undo_capture_01' } })
  directorPipelines.updateStep(id, 'tester', 'preview', { status: 'completed', output: { artifactId: 'preview_01' } })
  const completed = directorPipelines.updateStep(id, 'tester', 'export-animation', { status: 'completed', output: { artifactId: 'glb_01' } })
  assert.equal(completed.status, 'completed')
  assert.equal(completed.currentRevision, 5)
  assert.equal(directorPipelines.create(input).pipeline.status, 'completed', 'replay must never reset a completed pipeline')
  const publicView = publicDirectorPipeline(completed)
  assert.equal('ownerSub' in publicView, false)
  assert.equal('requestHash' in publicView, false)
  publicView.steps[0].output!.analysisId = 'mutated'
  assert.equal(directorPipelines.get(id, 'tester')!.steps[0].output!.analysisId, 'analysis_actual_01')

  const cancelledId = directorPipelines.create({ ...input, requestId: 'pipeline_cancel_01' }).pipeline.id
  directorPipelines.updateStep(cancelledId, 'tester', 'analyze-reference', { status: 'running', taskId: 'analysis_cancelled' })
  directorPipelines.cancel(cancelledId, 'tester', scope)
  assert.throws(() => directorPipelines.updateStep(cancelledId, 'tester', 'analyze-reference', { status: 'completed' }), /已取消/)
  assert.equal(directorPipelines.recover(), 0)
  assert.equal(directorPipelines.get(cancelledId, 'tester')!.status, 'cancelled')
  assert.equal(directorPipelines.get('../../etc/passwd', 'tester'), null)
  assert.throws(() => directorPipelines.create({ ...input, requestId: 'pipeline_invalid_options', options: { invalid: Number.NaN } }), /有效 JSON/)
  console.log('PASS director pipeline project isolation, idempotency, ordered steps, restart recovery, browser capture, revision and cancellation guards')
} finally {
  rmSync(dataDir, { recursive: true, force: true })
}
