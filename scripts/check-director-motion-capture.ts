import assert from 'node:assert/strict'
import { buildDirectorMotionDraft, removeDirectorMotionCapture, validateMotionFrames, type MotionFrame } from '../src/domain/director-motion.ts'

const point = (x: number, y: number, z: number, visibility = 1) => ({ x, y, z, visibility })
const sceneObject = (id: string, kind: 'character' | 'camera' = 'character') => ({ id, kind, name: id, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] })
const scene = () => ({ version: 1, revision: 4, duration: 8, ratio: '16:9', environment: { sky: '#000000', ground: true, grid: true }, objects: [sceneObject('actor-a'), sceneObject('actor-b'), sceneObject('camera', 'camera')] })

function pose(offsetX: number, turn = 0, visibility = 1) {
  const p = Array.from({ length: 33 }, () => point(.5, .5, 0, visibility))
  const set = (i: number, x: number, y: number, z = 0) => { p[i] = point(.5 + x / 4, .5 - y / 4, z, visibility) }
  set(11, -0.25 + offsetX, 1); set(12, .25 + offsetX, 1); set(23, -.2 + offsetX, 0); set(24, .2 + offsetX, 0)
  set(13, -.45 + offsetX, .5); set(14, .45 + offsetX, .5); set(15, -.6 + offsetX, 0); set(16, .6 + offsetX, 0)
  set(25, -.2 + offsetX, -.8); set(26, .2 + offsetX, -.8); set(27, -.2 + offsetX, -1.6); set(28, .2 + offsetX, -1.6); set(29, -.2 + offsetX, -1.6); set(30, .2 + offsetX, -1.6); set(31, -.2 + offsetX, -1.6); set(32, .2 + offsetX, -1.6); set(0, offsetX, 1.8)
  // MediaPipe world landmarks are hip-centred; camera-relative translation is
  // represented only by the normalised image landmarks above.
  const hipX = (p[23]!.x + p[24]!.x) / 2, hipY = (p[23]!.y + p[24]!.y) / 2
  const world = p.map((v, i) => ({ ...v, x: (v.x - hipX) * 4 + turn * (i % 2 ? .05 : -.05), y: (hipY - v.y) * 4, z: v.z }))
  return { landmarks: p, worldLandmarks: world }
}
const frames: MotionFrame[] = [0, .2, .4, .6].map((time, i) => ({ time, actors: [{ actorIndex: 0, ...pose(i * .15) }, { actorIndex: 1, ...pose(-i * .1, i * .2) }] }))
const capture: any = { id: 'mcap-check', filmId: 'film', canvasId: 'canvas', nodeId: 'director', selectionId: 'selection', referenceVideoId: 'video', analysisId: 'analysis', baseRevision: 4, sourceHash: 'a'.repeat(64), segments: [{ id: 'segment', in: 0, out: 1 }], sampleRate: 5, numActors: 2, status: 'completed', frames }

const normal = validateMotionFrames(frames, { numActors: 2, segments: capture.segments, sampleRate: 5 })
assert.equal(normal.length, frames.length)
assert.throws(() => validateMotionFrames([{ ...frames[0], actors: [{ ...frames[0]!.actors[0], landmarks: frames[0]!.actors[0]!.landmarks.slice(0, 32) }] }], { numActors: 2, segments: capture.segments, sampleRate: 5 }), /33 个/)

const draft = buildDirectorMotionDraft({ scene: scene(), capture, bindings: [{ actorIndex: 0, targetObjectId: 'actor-a' }, { actorIndex: 1, targetObjectId: 'actor-b' }], options: { smooth: false, footLock: false } })
assert.equal(draft.baseRevision, 4); assert.equal(draft.scene.revision, 4); assert.equal(draft.stats.bindings, 2); assert.equal(draft.scene.motionCaptures.length, 1)
assert.ok(draft.scene.objects[0].keys.length > 1 && draft.scene.objects[1].keys.length > 1)
assert.ok(draft.scene.objects[0].keys.some((key: any) => key.position[0] !== 0), 'root motion is baked')
assert.ok(draft.scene.objects[0].keys.every((key: any) => key.jointAngles && key.ikTargets), 'joint rotations and editable IK targets are baked')

const stationaryCapture = { ...capture, id: 'mcap-stationary', frames: frames.map((frame, index) => ({ ...frame, time: index * .2, actors: frame.actors.map((actor) => ({ ...actor, ...pose(0) })) })) }
const locked = buildDirectorMotionDraft({ scene: scene(), capture: stationaryCapture, bindings: [{ actorIndex: 0, targetObjectId: 'actor-a' }], options: { smooth: false, footLock: true } })
assert.ok(locked.stats.footLockedFeet >= 1, 'foot lock is reported and applied')

// A missing middle actor is short enough to interpolate and is reported in stats.
const gapCapture = { ...capture, id: 'mcap-gap', frames: [frames[0], frames[2]] }
const gap = buildDirectorMotionDraft({ scene: scene(), capture: gapCapture, bindings: [{ actorIndex: 0, targetObjectId: 'actor-a' }], options: { smooth: false, fillGaps: true } })
assert.ok(gap.stats.interpolatedFrames > 0)

// Re-import/rebind removes only the previous generated IDs. A user key survives.
const withManual = structuredClone(draft.scene); withManual.objects[0].keys.push({ id: 'manual', time: 7, position: [0, 0, 0], rotation: [0, 0, 0], channels: ['position', 'rotation'] })
const rebound = buildDirectorMotionDraft({ scene: withManual, capture, bindings: [{ actorIndex: 0, targetObjectId: 'actor-b' }, { actorIndex: 1, targetObjectId: 'actor-a' }], options: { smooth: false } })
assert.ok(rebound.scene.objects.some((o: any) => o.keys.some((k: any) => k.id === 'manual')))
const removed = removeDirectorMotionCapture(rebound.scene, capture.id)
assert.ok(removed.objects.some((o: any) => o.keys.some((k: any) => k.id === 'manual')))
assert.equal(removed.motionCaptures?.length ?? 0, 0)
assert.throws(() => buildDirectorMotionDraft({ scene: { ...scene(), revision: 3 }, capture, bindings: [{ actorIndex: 0, targetObjectId: 'actor-a' }] }), /修订/)
console.log('PASS: motion frame validation, calibrated root motion, joint/IK baking, short-gap interpolation, two-actor binding, safe rebind and removal')
