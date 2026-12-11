import assert from 'node:assert/strict'
import { Script } from 'node:vm'
import { imageChannelPrice } from '../src/gateway/image-pricing.ts'
import { quoteOne } from '../src/domain/quote.ts'
import type { Discovery } from '../src/gateway/client.ts'
import type { ImageChannel, ImageModel } from '../src/gateway/types.ts'
import { CANVAS_JS } from '../src/web/canvas.ts'

const model: ImageModel = {
  id: 'grok', label: 'Grok', provider: 'xai', attachmentKinds: ['image'], parameters: {
    imageSize: { type: 'select', label: '尺寸', options: ['1K', '2K'].map(value => ({ value, label: value })) },
    quality: { type: 'select', label: '画质', options: ['low', 'medium'].map(value => ({ value, label: value })) },
  },
}
const channel: ImageChannel = {
  id: 'xai', label: 'xAI', protocol: 'xai-images', models: ['grok'], modelPoints: { grok: 3 },
  weight: 100, available: true, status: 'available', supportsEdits: true,
  xaiPricing: { usdCnyRate: 7.2, markup: .1, inputImageUsd: .01, outputUsd: { '1K': { low: .04, medium: .06 }, '2K': { low: .06, medium: .08 } } },
}
const discovery = { imageModels: [model], channels: [channel], videoModels: [], imageOperations: [], imageModelDefault: 'grok', fetchedAt: 0 } as unknown as Discovery
for (const [size, quality, refs, expected] of [
  ['1K', 'low', 0, 3], ['1K', 'medium', 0, 5], ['2K', 'low', 0, 5],
  ['2K', 'medium', 0, 6], ['2K', 'medium', 1, 7], ['2K', 'medium', 2, 8], ['2K', 'medium', 3, 9],
] as const) {
  const quote = quoteOne({ type: 'image', model: 'grok', referenceImageCount: refs, editing: refs > 0,
    params: { quality: size, renderQuality: quality, channel: 'xai' } }, discovery)
  assert.equal(quote.points, expected)
}
assert.equal(quoteOne({ type: 'image', model: 'grok', referenceImageCount: 2, editing: true,
  params: { quality: '2K' } }, discovery).points, 8, 'default quality must match the outgoing medium boost')
assert.equal(quoteOne({ type: 'image', model: 'grok', editing: true, params: { quality: '2K' } }, discovery).points, null,
  'unknown input count must not masquerade as a three-point quote')
assert.equal(imageChannelPrice({ ...channel, xaiPricing: undefined }, 'grok', { referenceImageCount: 2 }), null)
assert.equal(imageChannelPrice(channel, 'grok', { referenceImageCount: -1 }), null)
const sized = { ...channel, protocol: 'midjourney-gpt', pointsBySize: { '1K': 2, '4K': 3 } }
assert.equal(imageChannelPrice(sized, 'grok', { imageSize: '4K' }), 3)
assert.equal(imageChannelPrice(sized, 'grok', { imageSize: '1K' }), 2)
const mj = { ...channel, protocol: 'midjourney-api', pointsBySpeed: { relaxed: 2, fast: 3 }, hdPointsBySpeed: { fast: 4.5 } }
assert.equal(imageChannelPrice(mj, 'grok', { speedMode: 'fast', hd: true }), 4.5)
assert.equal(imageChannelPrice({ ...channel, protocol: 'openai-images' }, 'grok', {}), 3)
const groupModel: ImageModel = { ...model, id: 'seedream', parameters: {
  sequentialImageGeneration: { type: 'select', label: '组图', options: [{ value: 'auto', label: '组图' }, { value: 'disabled', label: '单图' }] },
  maxImages: { type: 'range', label: '张数', min: 2, max: 15, default: 4 },
} }
const groupDiscovery = { ...discovery, imageModels: [groupModel], channels: [{ ...channel, protocol: 'ark-images', models: ['seedream'], modelPoints: { seedream: 2 }, billingUnit: 'image' }] }
assert.equal(quoteOne({ type: 'image', model: 'seedream', params: { imageCount: 4 } }, groupDiscovery).points, 8)
new Script(CANVAS_JS)
assert.ok(CANVAS_JS.includes('nodeId: n.id'))
assert.ok(CANVAS_JS.includes('quoteFor({ ...n, params: { ...n.params, channel: c.id } }'))
console.log('✓ 动态图片报价、参考图数量、画质默认值、分档价格、未知价格及浏览器脚本检查通过')
