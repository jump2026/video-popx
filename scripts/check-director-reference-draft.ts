import assert from 'node:assert/strict'
import {
  buildDirectorAnimationExportMetadata,
  buildDirectorReferenceDraft,
  planDirectorCanvasPipeline,
} from '../src/domain/director-reference-draft.ts'
import { applyDirectorCommands } from '../src/domain/director-commands.ts'

const scene: any = {
  version: 1,
  sceneId: 'scene_ref_bridge',
  revision: 4,
  duration: 4,
  ratio: '16:9',
  environment: { ground: true, grid: true, sky: '#060608' },
  objects: [
    {
      id: 'cam_main', kind: 'camera', name: '主机位', position: [0, 1.5, 5], rotation: [0, 0, 0], scale: [1, 1, 1],
      target: [0, 1.2, 0], fov: 50, keys: [],
    },
    {
      id: 'actor_a', kind: 'character', name: '角色 A', position: [-1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
      track: true, keys: [],
    },
  ],
}

const reference: any = {
  version: 1,
  source: { name: 'reference.mp4', width: 1920, height: 1080, duration: 4, fps: 30, codec: 'h264', hasAudio: true, audioCodec: 'aac' },
  cuts: [2],
  segments: [
    { id: 'refshot_01', index: 1, in: 0, out: 2, duration: 2, boundary: 'source', startBoundary: 'source', endBoundary: 'detected' },
    { id: 'refshot_02', index: 2, in: 2, out: 4, duration: 2, boundary: 'detected', startBoundary: 'detected', endBoundary: 'source' },
  ],
  tempo: { segmentCount: 2, cutCount: 1, detectedCutCount: 1, detectedBoundaryCount: 1, sampledBoundaryCount: 0, averageShotDuration: 2, medianShotDuration: 2, shortestShotDuration: 2, longestShotDuration: 2, cutsPerMinute: 15, cutRate: .25 },
  notes: [],
}

const analysis: any = {
  id: 'analysis_01', filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', referenceVideoId: 'refvid_01',
  baseRevision: 4, analysisRevision: 1, status: 'completed',
  shots: [
    {
      shotId: 'refshot_01',
      cameraEvents: [{ id: 'event_push', type: 'push', start: .5, end: 1.5, confidence: .86 }],
      beats: [{ id: 'beat_move', type: 'move', actorIndex: 0, start: .25, end: 1.25, confidence: .78 }],
    },
    {
      shotId: 'refshot_02',
      beats: [{ id: 'beat_gesture', type: 'gesture', actorIndex: 0, start: 2.25, end: 3, confidence: .72 }],
    },
  ],
}

const input = { requestId: 'draft_req_01', filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', referenceVideoId: 'refvid_01', analysis, reference, scene, cameraId: 'cam_main', actorIds: ['actor_a'] }
const first = buildDirectorReferenceDraft(input)
const second = buildDirectorReferenceDraft(input)
assert.deepEqual(second, first, 'repeated conversion must be stable')
assert.equal(first.baseRevision, 4)
assert.equal(first.requestId, 'draft_req_01')
assert.equal(first.analysisRevision, 1)
assert.equal(first.reviewRequired, true)
assert.equal(first.commands.filter(command => command.type === 'addKeyframe').length, 2)
assert.equal(first.commands.filter(command => command.type === 'addMotionClip').length, 2)
assert.equal(first.provenance.length, 3)
assert.ok(first.warnings.some(warning => warning.includes('可编辑机位')))
assert.deepEqual(buildDirectorReferenceDraft({ ...input, analysis: { ...analysis, status: 'ready' } }), first, 'ready remains a compatible terminal status')
assert.equal((first.commands.find(command => command.type === 'addMotionClip') as any).target, 'actor_a')
assert.ok(!(JSON.stringify(first) as string).includes('/tmp/'))
const applied = applyDirectorCommands(scene, { baseRevision: first.baseRevision, commands: first.commands })
assert.equal(applied.revision, 5)
assert.equal(applied.objects.find((object: any) => object.id === 'cam_main').keys.length, 2)
assert.equal(applied.objects.find((object: any) => object.id === 'actor_a').motionClips.length, 2)

assert.throws(() => buildDirectorReferenceDraft({ ...input, scene: { ...scene, revision: 5 } }), /旧的导演台修订/)
assert.throws(() => buildDirectorReferenceDraft({ ...input, analysis: { ...analysis, canvasId: 'other_canvas' } }), /不属于当前工程/)
assert.throws(() => buildDirectorReferenceDraft({ ...input, analysis: { ...analysis, shots: [{ shotId: 'missing' }] } }), /不存在的参考镜头/)
const overlapScene = structuredClone(scene)
overlapScene.objects[1].motionClips = [{ id: 'existing', motion: 'walk', start: 0, end: 1, speed: 1 }]
const overlapDraft = buildDirectorReferenceDraft({ ...input, scene: overlapScene })
assert.equal(overlapDraft.commands.filter(command => command.type === 'addMotionClip').length, 1)
assert.ok(overlapDraft.warnings.some(warning => warning.includes('动作片段重叠')))

const motionCapture: any = {
  id: 'mcap_01', filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', sourceVideoId: 'refvid_01', sourceShotId: 'refshot_01',
  actorIndex: 0, skeleton: 'director-v1', sampleRate: 30, timeMapping: { sourceStart: 0, sceneStart: 0, speed: 1 },
  samples: [{ time: 0, rootPosition: [0, 0, 0], rootRotation: [0, 0, 0], joints: { leftArm: [0, 0, 0] }, confidence: .9 }],
  retarget: { targetObjectId: 'actor_a', rigMap: { leftArm: 'arm.L' }, coordinateSystem: 'director-y-up', unitScale: 1 },
  status: 'completed', warnings: ['遮挡 0.2 秒，建议复核'],
}
const exportMeta = buildDirectorAnimationExportMetadata({
  requestId: 'export_req_01', filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', scene,
  kind: 'bvh', motionCaptures: [motionCapture], frameRate: 30, artifactId: 'artifact_01',
})
assert.equal(exportMeta.status, 'planned')
assert.equal(exportMeta.sourceRevision, 4)
assert.deepEqual(exportMeta.motionCaptureIds, ['mcap_01'])
assert.deepEqual(exportMeta.retargets[0], { motionCaptureId: 'mcap_01', targetObjectId: 'actor_a', rigMap: { leftArm: 'arm.L' }, coordinateSystem: 'director-y-up', unitScale: 1 })
assert.equal(exportMeta.validation.sceneRevision, 4)
assert.equal(exportMeta.artifactId, 'artifact_01')
assert.ok(exportMeta.warnings.some(warning => warning.includes('遮挡')))
assert.equal(buildDirectorAnimationExportMetadata({ requestId: 'export_req_01', filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', scene, kind: 'bvh', motionCaptures: [motionCapture] }).id, exportMeta.id)
assert.throws(() => buildDirectorAnimationExportMetadata({ requestId: 'export_req_02', filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', scene, kind: 'bvh', motionCaptures: [{ ...motionCapture, canvasId: 'other_canvas' }] }), /不属于当前工程/)
assert.throws(() => buildDirectorAnimationExportMetadata({ requestId: 'export_req_03', filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', scene, kind: 'glb', motionCaptures: [{ ...motionCapture, retarget: { ...motionCapture.retarget, targetObjectId: 'missing' } }] }), /当前场景角色/)

const plan = planDirectorCanvasPipeline({ requestId: 'pipeline_req_01', filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', scene, referenceVideoId: 'refvid_01', analysisId: 'analysis_01', intent: '按这段参考视频的运镜和表演做一版白模预演' })
assert.equal(plan.baseRevision, 4)
assert.equal(plan.sceneId, 'scene_ref_bridge')
assert.deepEqual(plan.steps.map(step => step.id), ['analyze-reference', 'extract-performance', 'retarget-motion', 'preview', 'export-animation'])
assert.equal(new Set(plan.steps.map(step => step.taskId)).size, 5)
assert.deepEqual(plan.steps.map(step => step.taskId), planDirectorCanvasPipeline({ requestId: 'pipeline_req_01', filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', scene, referenceVideoId: 'refvid_01', analysisId: 'analysis_01', intent: '按这段参考视频的运镜和表演做一版白模预演' }).steps.map(step => step.taskId))
assert.ok(!('samples' in exportMeta))
console.log('PASS: director reference draft stable IDs, project/revision guards, motion/export metadata and canvas pipeline plan')
