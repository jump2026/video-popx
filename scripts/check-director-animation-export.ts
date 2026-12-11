import assert from 'node:assert/strict'
import { validateDirectorGlb } from '../src/domain/director-glb.ts'
import {
  encodeDirectorAnimationJson,
  exportDirectorAnimation,
} from '../src/domain/director-animation-export.ts'
import { BVHLoader } from '../node_modules/three-stdlib/loaders/BVHLoader.js'
import { GLTFLoader, type GLTF } from '../node_modules/three-stdlib/loaders/GLTFLoader.js'

const character = (id: string, x: number) => ({
  id, kind: 'character', name: id, position: [x, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], track: true,
  rigMap: { leftArm: 'mixamorigLeftArm' },
  keys: [
    { id: `${id}_0`, time: 0, position: [x, 0, 0], rotation: [0, 0, 0], jointAngles: { torso: [0, 0, 0], leftArm: [0, 0, 0], unknown: [5, 0, 0] }, ikTargets: { leftFoot: [0, 0, 0] }, channels: ['position', 'rotation', 'pose'], motionCaptureId: 'mcap_01', sourceHash: 'A'.repeat(64), confidence: 0.9 },
    { id: `${id}_1`, time: 1, position: [x + 1, 0, 0], rotation: [0, 45, 0], jointAngles: { torso: [10, 0, 0], leftArm: [0, 20, 0] }, channels: ['position', 'rotation', 'pose'], motionCaptureId: 'mcap_01', confidence: 0.8 },
  ],
})
const scene = {
  version: 1, revision: 8, duration: 1, ratio: '16:9',
  // The panorama value is deliberately a project-local path.  It must never
  // be copied into a portable director-json export; only the stable source ID
  // belongs in that contract.
  environment: { sky: '#000000', ground: true, grid: true, panorama: 'uploads/film_01/private-panorama.png', panoramaSource: 'pano_source_1', panoramaRotation: 12.345678, panoramaRadius: 42, groundHeight: 0.25, groundOpacity: 0.8, gridSnap: 0.5, gaussianGroundSnap: false, gaussianSplat: 'uploads/film_01/private-room.ply', gaussianSplatName: 'private-room.ply', gaussianSplatFormat: 'ply', gaussianSplatPosition: [1.5, -0.25, 2], gaussianSplatRotation: [180, 15.5, 0], gaussianSplatScale: [2, 2, -1], gaussianSplatShDegree: 1, privateHint: 'drop-me' },
  objects: [character('actor_a', 0), character('actor_b', 2), { id: 'camera', kind: 'camera', name: 'Camera', position: [0, 1, 4], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50 }],
}
const input = { scene, filmId: 'film_01', canvasId: 'canvas_01', nodeId: 'director_01', sourceRevision: 8, frameRate: 10 as const, motionCaptureIds: ['mcap_01'] }

const bvhA = exportDirectorAnimation({ ...input, kind: 'bvh' })
const bvhB = exportDirectorAnimation({ ...input, kind: 'bvh' })
assert.deepEqual(bvhA.data, bvhB.data, 'same revision produces deterministic BVH bytes')
const bvhText = new TextDecoder().decode(bvhA.data)
assert.match(bvhText, /HIERARCHY\nROOT Scene/)
assert.match(bvhText, /JOINT leftLeg/)
assert.match(bvhText, /JOINT body/)
assert.match(bvhText, /Frames: 11/)
const motionRows = bvhText.slice(bvhText.indexOf('MOTION')).split(/\r?\n/).filter((line) => /^-?\d/.test(line))
assert.equal(motionRows.length, 11)
assert.ok(motionRows.every((line) => line.trim().split(/\s+/).length === 6 + 2 * (6 + 11 * 3)), 'multi actor rows match hierarchy channel count')
assert.match(bvhText, /JOINT leftKnee/)
const bvhParsed = new BVHLoader().parse(bvhText)
assert.equal(bvhParsed.skeleton.bones.length, 35)
assert.equal(bvhParsed.clip.duration, 1)

const glb = exportDirectorAnimation({ ...input, kind: 'glb' })
validateDirectorGlb(glb.data)
const glbView = new DataView(glb.data.buffer, glb.data.byteOffset, glb.data.byteLength)
const glbJsonLength = glbView.getUint32(12, true)
const glbJson: any = JSON.parse(new TextDecoder().decode(glb.data.subarray(20, 20 + glbJsonLength)))
assert.equal(glbJson.asset.extras.sourceRevision, 8)
assert.equal(glbJson.animations.length, 1)
assert.equal(glbJson.animations[0].channels.length, 26, 'two actor roots and director-v1 joint animation channels')
assert.ok(!glbJson.buffers[0].uri, 'GLB buffer is embedded')
await new Promise<void>((resolve, reject) => {
  const glbBuffer = new ArrayBuffer(glb.data.byteLength)
  new Uint8Array(glbBuffer).set(glb.data)
  new GLTFLoader().parse(glbBuffer, '', (parsed: GLTF) => {
    assert.equal(parsed.animations.length, 1)
    assert.equal(parsed.animations[0].tracks.length, 26)
    assert.equal(parsed.animations[0].duration, 1)
    let hasNeutralSkinnedArmature = false
    parsed.scene.traverse((object: any) => {
      if (object.isSkinnedMesh && object.skeleton?.bones?.length === 12) hasNeutralSkinnedArmature = true
    })
    assert.ok(hasNeutralSkinnedArmature, 'GLB exposes a skinned director-v1 armature to DCC importers')
    resolve()
  }, (error: ErrorEvent) => reject(error))
})

const gltf = exportDirectorAnimation({ ...input, kind: 'gltf' })
const gltfJson: any = JSON.parse(new TextDecoder().decode(gltf.data))
assert.match(gltfJson.buffers[0].uri, /^data:application\/octet-stream;base64,/)
assert.equal(gltfJson.animations[0].extras.frameRate, 10)

const directorJson = JSON.parse(new TextDecoder().decode(encodeDirectorAnimationJson({ ...input, kind: 'director-json' })))
assert.equal(directorJson.metadata.sourceRevision, 8)
assert.equal(directorJson.tracks.length, 2)
assert.ok(directorJson.scene.objects.some((object: any) => object.kind === 'camera'))
assert.ok(!JSON.stringify(directorJson).includes('uploads/'), 'director JSON does not leak project asset paths')
assert.deepEqual(directorJson.scene.environment, {
  sky: '#000000', ground: true, grid: true, panoramaSource: 'pano_source_1',
  panoramaRotation: 12.345678, panoramaRadius: 42, groundHeight: 0.25, groundOpacity: 0.8, gridSnap: 0.5, gaussianGroundSnap: false,
  gaussianSplatPosition: [1.5, -0.25, 2], gaussianSplatRotation: [180, 15.5, 0], gaussianSplatScale: [2, 2, -1], gaussianSplatShDegree: 1,
}, 'director JSON keeps only safe environment fields and stable panorama source; the Gaussian splat keeps placement + SH degree, drops path and name')
assert.ok(!JSON.stringify(directorJson).includes('private-room'), 'Gaussian splat path and file name are not exported')
assert.throws(() => exportDirectorAnimation({ ...input, coordinateSystem: 'z-up', kind: 'director-json' }), /仅支持 director-y-up/)
assert.throws(() => exportDirectorAnimation({ ...input, unit: 'centimeter', kind: 'director-json' }), /仅支持 meter/)
assert.deepEqual(directorJson.tracks[0].keys[0].ikTargets.leftFoot, [0, 0, 0])
assert.equal(directorJson.tracks[0].keys[0].sourceHash, 'a'.repeat(64))
assert.ok(directorJson.tracks[0].warnings.some((warning: string) => warning.includes('unknown')))
const decimalScene = structuredClone(scene) as any
decimalScene.objects[0].keys[0].position = [0.1234567, 1.2345678, 2.3456789]
decimalScene.objects[0].keys[0].jointAngles.torso = [3.456789, 4.567891, 5.678912]
decimalScene.objects[0].keys[0].ikTargets = { leftFoot: [6.789123, 7.891234, 8.912345] }
const decimalJson: any = JSON.parse(new TextDecoder().decode(encodeDirectorAnimationJson({ ...input, scene: decimalScene, kind: 'director-json' })))
assert.deepEqual(decimalJson.tracks[0].keys[0].position, [0.123457, 1.234568, 2.345679])
assert.deepEqual(decimalJson.tracks[0].keys[0].jointAngles.torso, [3.456789, 4.567891, 5.678912])
assert.deepEqual(decimalJson.tracks[0].keys[0].ikTargets.leftFoot, [6.789123, 7.891234, 8.912345])
assert.ok(glb.metadata.warnings.some((warning) => warning.includes('IK')))
assert.throws(() => exportDirectorAnimation({ ...input, duration: 0.95, frameRate: 10, kind: 'bvh' }), /整帧/)
const dynamicScene = structuredClone(scene) as any
dynamicScene.objects[0].motionClips = [{ id: 'clip_1', motion: 'walk', start: 0, end: 1, speed: 1 }]
assert.throws(() => exportDirectorAnimation({ ...input, scene: dynamicScene, kind: 'glb' }), /未烘焙/)
const dynamicJson: any = JSON.parse(new TextDecoder().decode(encodeDirectorAnimationJson({ ...input, scene: dynamicScene, kind: 'director-json' })))
assert.equal(dynamicJson.scene.objects.find((object: any) => object.id === 'actor_a').motionClips[0].motion, 'walk')
assert.throws(() => exportDirectorAnimation({ ...input, sourceRevision: 7, kind: 'bvh' }), /sourceRevision/)
assert.throws(() => exportDirectorAnimation({ ...input, objectIds: ['missing'], kind: 'glb' }), /找不到可导出/)
console.log(`PASS: deterministic BVH (${bvhA.data.byteLength} bytes), animated GLB (${glb.data.byteLength} bytes), embedded glTF and project JSON export`)
