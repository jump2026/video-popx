import assert from 'node:assert/strict'
import { applyDirectorEditCommands } from '../src/web/director-edit.js'
import { parseDirectorEdit } from '../src/domain/director-edit.ts'

const scene = {
  version: 1, sceneId: 'edit-check', revision: 2, duration: 6, ratio: '16:9',
  environment: { sky: '#060608', ground: true, grid: true },
  objects: [
    { id: 'cam', kind: 'camera', name: '主机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] },
    { id: 'actor', kind: 'character', name: '角色', position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], track: true, keys: [], motionClips: [] },
  ],
}

const camera = parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{ type: 'modifyShot', target: 'cam', changes: { fov: 38 } }], explanation: '推近' }), scene, 'camera')
assert.equal(camera.scene.objects.find((o: any) => o.id === 'cam').fov, 38)
assert.deepEqual(camera.scene.objects.find((o: any) => o.id === 'actor'), scene.objects[1])

const motion = parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{ type: 'addMotionClip', target: 'actor', clip: { id: 'walk-1', motion: 'walk', start: 1, end: 3, speed: 1 } }], explanation: '走到窗边' }), scene, 'composition')
assert.deepEqual(motion.scene.objects.find((o: any) => o.id === 'cam'), scene.objects[0])
assert.equal(motion.scene.objects.find((o: any) => o.id === 'actor').motionClips[0].motion, 'walk')

// Character action keys must be explicit pose/morph tracks.  The base
// transform is required by the scene schema, but it must equal the character
// transform so adding/removing/editing a key cannot change composition.
const actionScene = structuredClone(scene) as any
actionScene.objects.find((o: any) => o.id === 'actor').keys = [{
  id: 'pose-key', time: 1, position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
  pose: 'idle', channels: ['pose'],
}]
const poseAdded = parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{
  type: 'addKeyframe', target: 'actor', keyframe: {
    id: 'pose-key-2', time: 2, position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
    pose: 'wave', channels: ['pose'],
  },
}], explanation: '抬手' }), actionScene, 'motion')
assert.equal(poseAdded.scene.objects.find((o: any) => o.id === 'actor').keys.at(-1).pose, 'wave')
const poseChanged = parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{
  type: 'modifyKeyframe', target: 'actor', keyframeId: 'pose-key', changes: { pose: 'wave' },
}] }), actionScene, 'composition')
assert.equal(poseChanged.scene.objects.find((o: any) => o.id === 'actor').keys[0].pose, 'wave')
const poseRemoved = parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{
  type: 'removeKeyframe', target: 'actor', keyframeId: 'pose-key',
}] }), actionScene, 'motion')
assert.equal(poseRemoved.scene.objects.find((o: any) => o.id === 'actor').keys.length, 0)
assert.throws(() => parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{
  type: 'addKeyframe', target: 'actor', keyframe: {
    id: 'implicit-transform', time: 2, position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pose: 'wave',
  },
}] }), actionScene, 'motion'), /独立的 pose\/morphs/)
assert.throws(() => parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{
  type: 'addKeyframe', target: 'actor', keyframe: {
    id: 'moved-transform', time: 2, position: [4, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
    pose: 'wave', channels: ['pose'],
  },
}] }), actionScene, 'composition'), /不能改变角色构图/)
assert.throws(() => parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{
  type: 'addKeyframe', target: 'actor', keyframe: {
    id: 'resized-transform', time: 2, position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
    uniformScale: 2, pose: 'wave', channels: ['pose'],
  },
}] }), actionScene, 'motion'), /包含镜头或构图字段/)
assert.throws(() => parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{
  type: 'modifyKeyframe', target: 'actor', keyframeId: 'pose-key', changes: { time: 4 },
}] }), actionScene, 'motion'), /非动作属性/)
const legacyActionScene = structuredClone(actionScene) as any
delete legacyActionScene.objects.find((o: any) => o.id === 'actor').keys[0].channels
assert.throws(() => parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{
  type: 'removeKeyframe', target: 'actor', keyframeId: 'pose-key',
}] }), legacyActionScene, 'motion'), /独立的 pose\/morphs/)

assert.throws(() => parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{ type: 'modifyShot', target: 'cam', changes: { fov: 40 } }] }), scene, 'composition'), /保持构图/)
assert.throws(() => parseDirectorEdit(JSON.stringify({ baseRevision: 1, commands: [{ type: 'modifyShot', target: 'cam', changes: { fov: 40 } }] }), scene, 'camera'), /修订号/)
assert.throws(() => parseDirectorEdit(JSON.stringify({ baseRevision: 2, commands: [{ type: 'modifyObject', target: 'actor', changes: { position: [4, 0, 0] } }] }), scene, 'motion'), /动作/)

assert.throws(() => applyDirectorEditCommands(scene, { baseRevision: 1, commands: [{ type: 'modifyShot', target: 'cam', changes: { fov: 40 } }] }), /冲突/)
console.log('PASS: director local edit scope, untouched camera/actor, composition guard and stale revision')
