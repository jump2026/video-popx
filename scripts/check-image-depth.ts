import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createReadStream, mkdtempSync } from 'node:fs'
import { join } from 'node:path'

const dir = mkdtempSync('/tmp/popx-image-depth-')
process.env.DATA_DIR = dir
const { users, films, nodes, artifacts } = await import('../src/db/index.ts')
const depth = await import('../src/domain/image-depth.ts')
users.upsert({ sub: 'image-depth-owner', username: 'image-depth-owner', name: 'test', picture: '' }, 'image-depth-owner')
const film = films.create({ title: '静态深度图回归', ownerSub: 'image-depth-owner' })
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240', '-frames:v', '1', join(dir, 'source.png')])
execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'source.png'), '-vf', 'format=gray', join(dir, 'result.png')])
const source = nodes.create(film.id, { type: 'upload', params: { path: 'source.png' } })
const draft = await depth.createImageDepthDraft('image-depth-owner', source.id, 'image-first')
assert.equal((await depth.createImageDepthDraft('image-depth-owner', source.id, 'image-first')).id, draft.id)
await assert.rejects(() => depth.confirmImageDepth('image-depth-owner', draft.id, 'run', ''), /本机深度图生成/)
const queued = await depth.confirmImageDepth('image-depth-owner', draft.id, 'run', 'browser-a')
assert.equal(queued.status, 'queued')
depth.updateLocalImageDepth('image-depth-owner', draft.id, 'browser-a', 'run', 50, '本机推理')
await assert.rejects(() => depth.saveLocalImageDepth('image-depth-owner', draft.id, 'browser-a', 'run', 'bad', createReadStream(join(dir, 'result.png'))), /不匹配/)
const done = await depth.saveLocalImageDepth('image-depth-owner', draft.id, 'browser-a', 'run', draft.sourceHash, createReadStream(join(dir, 'result.png')))
assert.equal(done.status, 'done')
assert.equal(artifacts.forNode(draft.nodeId).length, 1)
assert.equal(artifacts.forNode(draft.nodeId)[0]!.params.execution, 'browser')
await depth.saveLocalImageDepth('image-depth-owner', draft.id, 'browser-a', 'run', draft.sourceHash, createReadStream(join(dir, 'result.png')))
assert.equal(artifacts.forNode(draft.nodeId).length, 1)
console.log('PASS static image depth ownership/lease/source validation/idempotent PNG result')
