import assert from 'node:assert/strict'
import { adaptDirectorDelivery } from '../src/domain/director-delivery.ts'

const model: any = {
  id: 'fixture-video', label: 'Fixture Video', provider: 'fixture',
  modes: ['text', 'first_frame', 'references'], durations: [4, 8],
  aspectRatios: ['16:9', '9:16'], resolutions: ['720p', '1080p'],
  maxPromptLength: 40, minPromptLength: 8,
  maxReferenceImages: 1, maxReferenceVideos: 1, maxReferenceAudios: 0,
  defaults: { durationSeconds: 8, aspectRatio: '16:9', resolution: '720p' },
  capabilities: {}, limits: { promptMin: 8, promptMax: 40, images: 1, videos: 1, audios: 0, sources: ['fixture'] },
}
const scene = {
  version: 1, sceneId: 'scene-delivery', revision: 4, duration: 6, ratio: '1:1',
  environment: { sky: '#101010', ground: true, grid: true },
  objects: [
    { id: 'cam', kind: 'camera', name: '主机位', position: [0, 1, 4], target: [0, 1, 0], fov: 50, rotation: [0, 0, 0], scale: [1, 1, 1], keys: [{ id: 'k', time: 0, position: [0, 1, 4], target: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }] },
    { id: 'actor', kind: 'character', name: '演员', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], motionClips: [{ id: 'm', motion: 'walk', start: 0, end: 3, speed: 1.25 }], keys: [] },
  ],
  shots: [],
  versions: [{ id: 'v_a', label: '方案 A' }, { id: 'v_b', label: '方案 B' }],
  transitions: [{ id: 'tr_a', fromVersionId: 'v_a', toVersionId: 'v_b', type: 'dissolve', duration: 0.5 }],
}
const assets: any[] = [
  { id: 'image-a', kind: 'image', path: 'uploads/a.png' },
  { id: 'image-b', kind: 'image', path: 'uploads/b.png' },
  { id: 'video-a', kind: 'video', path: 'uploads/a.mp4', duration: 5 },
]

const delivery = adaptDirectorDelivery(scene, model, { assets, prompt: '这是一个很长的提示词，用于验证模型限制和自动裁剪。' })
assert.equal(delivery.request.model, 'fixture-video')
assert.equal(delivery.request.mode, 'references')
assert.equal(delivery.request.durationSeconds, 4)
assert.equal(delivery.request.aspectRatio, '16:9')
assert.equal(delivery.request.resolution, '720p')
assert.equal(delivery.request.references.images.length, 1)
assert.equal(delivery.request.references.videos.length, 1)
assert.equal(delivery.request.references.audios.length, 0)
assert.ok(delivery.request.prompt.length <= 40)
assert.ok(delivery.warnings.some(w => w.includes('时长')))
assert.ok(delivery.warnings.some(w => w.includes('参考图片')))
assert.ok(delivery.actionSummary.some(w => w.includes('演员')))
assert.equal(delivery.shots[0].cameraId, 'cam')
assert.equal(delivery.shots[0].keyframes.length, 1)
assert.equal(delivery.transitions[0].type, 'dissolve')
assert.equal(delivery.transitions[0].fromLabel, '方案 A')

const textOnly = adaptDirectorDelivery(scene, { ...model, modes: ['text'], maxReferenceImages: 0, maxReferenceVideos: 0, maxReferenceAudios: 0, limits: { promptMax: 100, sources: ['fixture'] } }, { assets: [] })
assert.equal(textOnly.request.mode, 'text')
assert.throws(() => adaptDirectorDelivery(scene, model, { mode: 'extend' }), /不支持/)
console.log('director delivery checks passed')
