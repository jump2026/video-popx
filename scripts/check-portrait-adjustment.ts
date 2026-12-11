/** Guard unsupported legacy paid flows and preserve the five portrait texture controls. */
import assert from 'node:assert/strict'
import { getPlaybook, playbookPrompt, assertToolbarPlaybookAvailable, PORTRAIT_OPTIONS } from '../src/domain/playbooks.ts'

const pb = getPlaybook('portrait-texture')!
assert.ok(pb)
assert.equal(PORTRAIT_OPTIONS.length, 5)
const prompt = playbookPrompt(pb, null, null)
for (const group of PORTRAIT_OPTIONS) assert.match(prompt, new RegExp(group.default))
assert.doesNotThrow(() => assertToolbarPlaybookAvailable('portrait-texture', { skin_texture: '真实肌理' }))
assert.match(playbookPrompt(pb, null, { emotion: '浅然莞尔' }), /自然融合/)
assert.doesNotThrow(() => assertToolbarPlaybookAvailable('portrait-texture', { emotion: '浅然莞尔', faceBoxes: [{ x: 0, y: 0, width: 1, height: 1 }] }))
assert.throws(() => assertToolbarPlaybookAvailable('multi-angle'), /专用角度模型/)
assert.doesNotThrow(() => assertToolbarPlaybookAvailable('panorama-720'))
assert.doesNotThrow(() => assertToolbarPlaybookAvailable(undefined))
console.log('PASS portrait texture defaults and refusal of unsupported legacy paid substitutes')
