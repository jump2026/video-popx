/** Regression for the verified toolbar request contracts. */
import assert from 'node:assert/strict'
const { getPlaybook, assertToolbarPlaybookAvailable } = await import('../src/domain/playbooks.ts')
assert.equal(getPlaybook('multi-angle'), null)
assert.ok(getPlaybook('multiple-angles'))
assert.deepEqual(getPlaybook('multiple-angles')!.models?.options.slice(0, 3), ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gemini-3-pro-image'])
assert.deepEqual(getPlaybook('cinematic-lighting')!.models?.options.slice(0, 3), ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gemini-3-pro-image'])
assert.doesNotThrow(() => assertToolbarPlaybookAvailable('multiple-angles'))
assert.doesNotThrow(() => assertToolbarPlaybookAvailable('portrait-texture', { emotion: '浅然莞尔', faceBoxes: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.3 }] }))
assert.throws(() => assertToolbarPlaybookAvailable('multi-angle'), /专用角度模型/)
console.log('PASS dedicated multiple-angles and expression-adjustment contracts')
