import assert from 'node:assert/strict'
import { isTextImageResult } from '../src/pipeline/image-result.ts'
assert.equal(isTextImageResult({ operation: 'diffusion', textOutput: {} }), false)
assert.equal(isTextImageResult({ textOutput: {} }), false)
assert.equal(isTextImageResult({ operation: 'diffusion', textOutput: { prompts: ['caption'] } }), false)
assert.equal(isTextImageResult({ operation: 'describe', textOutput: { prompts: ['caption'] } }), true)
assert.equal(isTextImageResult({ operation: 'shorten', textOutput: { prompt: 'short' } }), true)
assert.equal(isTextImageResult({ operation: 'describe', textOutput: {} }), false)
assert.equal(isTextImageResult({ operation: 'describe', textOutput: { prompts: ['caption'] }, results: [{}] }), false)
console.log('Image result routing passed')
