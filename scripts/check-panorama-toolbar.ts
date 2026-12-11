/** Regression for the image-card toolbar 720 panorama contract. */
import assert from 'node:assert/strict'
import { getPlaybook, playbookPatch, playbookPrompt } from '../src/domain/playbooks.ts'

const pb = getPlaybook('panorama-720')
assert.ok(pb, 'panorama playbook missing')
assert.deepEqual(pb.ratio, { options: ['2:1'], default: '2:1' })
assert.deepEqual(pb.resolution, { options: ['1K', '2K', '4K'], default: '2K' })
assert.deepEqual(pb.quality, { options: ['medium'], default: 'medium' })

const patch = playbookPatch(pb, { draft: true }, 'source-image')
assert.equal(patch.params.aspectRatio, '2:1')
assert.equal(patch.params.quality, '2K')
assert.equal(patch.params.promptMode, 'manual')
assert.equal(patch.data.playbook, 'panorama-720')
assert.match(String(patch.params.prompt), /360/) 
assert.match(playbookPrompt(pb, null, undefined, false), /没有参考图/)

assert.equal(getPlaybook('multi-angle'), null, 'unrelated four-image playbook must not impersonate angle editing')
console.log('PASS panorama toolbar contract; no generic multi-angle substitute')
