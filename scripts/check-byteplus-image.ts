/**
 * 国际 Seedream 5.0 出图（2026-10-19，src/gateway/byteplus-image.ts）的离线检查：
 *
 *   一、尺寸表：两条模型 × 13 个比例 × 每一档，比例误差 < 1%、面积在模型上下限里、宽高 16 的倍数、长边 ≤ 6000
 *   二、目录：价和像素区间照网关同款现抄；同款不在 / 没价不列；没配钥匙一条都不列；画幅走独立参数、不往提示词里加话
 *   三、下单：精确尺寸、上游模型名、不带水印、同款没报的栏不发；纯文生图标可信、带参考图的不标；扣点 = 张数 × 那一档的单价
 *   四、任务文件：上游拒了判失败 0 点；跑了 10 分钟还没结果（进程没了）判失败 0 点；换个进程读盘也读得到
 *
 * 不联网（fetch 换成假的）、不碰真库、不花钱。
 *
 *   node scripts/check-byteplus-image.ts
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(`${tmpdir()}/popx-bpi-`)
process.env.DATA_DIR = dir
process.env.BYTEPLUS_ARK_API_KEY = 'test-key'

let reply: () => Response = () => new Response('{}')
const sent: { url: string; auth: string | null; body: Record<string, unknown> }[] = []
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.endsWith('/api/v3/images/generations')) throw new Error(`检查里不该有这个请求：${url}`)
  const h = new Headers(init?.headers)
  sent.push({ url, auth: h.get('authorization'), body: JSON.parse(String(init?.body)) })
  return reply()
}) as typeof fetch

const bpi = await import('../src/gateway/byteplus-image.ts')
const { imageOptions, imagePromptForAspect } = await import('../src/gateway/params.ts')
const { imageChannelPrice } = await import('../src/gateway/image-pricing.ts')
import type { ImageModel } from '../src/gateway/types.ts'

// 网关同款的形状：10-19 实拉的那两条，只留用得着的栏
const twinChannel = (models: string[], extra: Record<string, unknown> = {}) => ({
  id: 'ark_seedream', label: '火山方舟 Seedream', protocol: 'ark-images', models, available: true, status: 'available',
  modelPoints: { 'doubao-seedream-5-0-260128': 2, 'doubao-seedream-5-0-pro-260628': 5 }, ...extra,
})
const lite = {
  id: 'doubao-seedream-5-0-260128', label: 'Seedream 5.0', provider: 'ark', attachmentKinds: ['image'], styleTags: ['海报设计'],
  parameters: {
    size: { type: 'image-size', options: ['2K', '3K', '4K', '2560x1440'].map((value) => ({ value })), constraints: { minPixels: 3686400, maxPixels: 16777216 } },
    sequentialImageGeneration: { type: 'select', default: 'disabled', options: [{ value: 'disabled' }, { value: 'auto' }] },
  },
  channels: [twinChannel(['doubao-seedream-5-0-260128'])],
} as unknown as ImageModel
const pro = {
  id: 'doubao-seedream-5-0-pro-260628', label: 'Seedream 5.0 Pro', provider: 'ark', attachmentKinds: ['image'],
  parameters: { size: { type: 'image-size', options: ['1K', '2K', '1024x1024'].map((value) => ({ value })), constraints: { minPixels: 921600, maxPixels: 4624220 } } },
  channels: [twinChannel(['doubao-seedream-5-0-pro-260628'], { pointsBySize: { '1K': 3, '2K': 5 } })],
} as unknown as ImageModel

// 一、尺寸表
const RATIOS = ['1:1', '1:2', '2:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3', '5:4', '4:5', '21:9', '9:21']
let cells = 0
for (const [tiers, min, max] of [[['2K', '3K', '4K'], 3686400, 16777216], [['1K', '2K'], 921600, 4624220]] as const) {
  for (const ratio of RATIOS) {
    for (const tier of tiers) {
      const s = bpi.sizeFor(ratio, tier, min, max)
      assert.ok(s, `${ratio} ${tier} 凑不出尺寸`)
      const [w, h] = s.split('x').map(Number) as [number, number]
      const [rw, rh] = ratio.split(':').map(Number) as [number, number]
      assert.ok(Math.abs(w / h - rw / rh) / (rw / rh) < 0.01, `${ratio} ${tier} → ${s} 比例差太多`)
      assert.ok(w * h >= min && w * h <= max, `${ratio} ${tier} → ${s} 面积越界`)
      assert.ok(w % 16 === 0 && h % 16 === 0 && Math.max(w, h) <= 6000, `${ratio} ${tier} → ${s}`)
      cells++
    }
  }
}
assert.equal(bpi.sizeFor('16:9', '2K', 3686400, 16777216), '2736x1536', '16:9 2K 的具体值（变了要知道）')

// 二、目录
const cat = bpi.byteplusImageCatalog([lite, pro])
assert.deepEqual(cat.models.map((m) => m.id), ['intl-seedream-5-0-260128', 'intl-seedream-5-0-pro-260628'])
const [mLite, mPro] = cat.models as (ImageModel & { channelLabel: string; styleTags?: unknown })[]
assert.equal(mLite!.channelLabel, '国际', '下拉上画「国际」胶囊')
assert.equal(mLite!.label, 'Seedream 5.0', '名字照同款')
assert.deepEqual(mLite!.styleTags, ['海报设计'], '同款的风格标签带过来')
const [cLite, cPro] = cat.channels
assert.equal(imageChannelPrice(cLite!, mLite!.id, { imageSize: '4K' }), 2, 'lite 照同款一口价 2 点')
assert.equal(imageChannelPrice(cPro!, mPro!.id, { imageSize: '1K' }), 3, 'pro 1K 照同款 3 点')
assert.equal(imageChannelPrice(cPro!, mPro!.id, { imageSize: '2K' }), 5, 'pro 2K 照同款 5 点')
const oLite = imageOptions(mLite!)
assert.equal(oLite.aspectRatioControl, 'parameter', '画幅走独立参数（不是提示词）')
assert.deepEqual(oLite.qualities, ['2K', '3K', '4K'])
assert.deepEqual(imageOptions(mPro!).qualities, ['1K', '2K'])
assert.equal(imagePromptForAspect(mLite!, '一只猫', '16:9'), '一只猫', '不往提示词里加画幅那句')
assert.deepEqual(bpi.byteplusImageCatalog([lite]).models.map((m) => m.id), ['intl-seedream-5-0-260128'], '同款下架就不列')
const noPrice = { ...pro, channels: [{ ...twinChannel(['doubao-seedream-5-0-pro-260628']), modelPoints: {} }] } as unknown as ImageModel
assert.equal(bpi.byteplusImageCatalog([lite, noPrice]).models.length, 1, '同款没价不列')
process.env.BYTEPLUS_ARK_API_KEY = ''
assert.equal(bpi.byteplusImageCatalog([lite, pro]).models.length, 0, '没配钥匙一条都不列')
assert.deepEqual(bpi.byteplusImageCertifiedDefaults(), [])
process.env.BYTEPLUS_ARK_API_KEY = 'test-key'
bpi.byteplusImageCatalog([lite, pro])
assert.deepEqual(bpi.byteplusImageCertifiedDefaults(), ['intl-seedream-5-0-260128', 'intl-seedream-5-0-pro-260628'], '默认仅认证')

// 三、下单
const settle = () => new Promise((r) => setTimeout(r, 30))
reply = () => new Response(JSON.stringify({ data: [{ url: 'https://tos.example/a.jpeg', size: '2736x1536' }], usage: { generated_images: 1 } }), { status: 200 })
const t2i = await bpi.createByteplusImageJob({ model: 'intl-seedream-5-0-260128', prompt: '雨夜街角的女孩', aspectRatio: '16:9', imageSize: '2K' })
assert.ok(t2i.id.startsWith('bpi-') && t2i.status === 'running', '立刻回 running')
await settle()
const b0 = sent[0]!.body
assert.equal(sent[0]!.auth, 'Bearer test-key')
assert.deepEqual({ model: b0.model, size: b0.size, watermark: b0.watermark, seq: b0.sequential_image_generation, image: b0.image },
  { model: 'seedream-5-0-260128', size: '2736x1536', watermark: false, seq: 'disabled', image: undefined })
const d0 = await bpi.getByteplusImageJob(t2i.id)
assert.equal(d0.status, 'completed')
assert.equal(d0.media?.url, 'https://tos.example/a.jpeg')
assert.equal(d0.pricing?.chargedPoints, 2)
assert.deepEqual(d0.trust, { provider: 'intl', kind: 'seedream-t2i' }, '纯文生图标可信')

const ref = join(dir, 'ref.png')
writeFileSync(ref, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))
reply = () => new Response(JSON.stringify({ data: [{ url: 'https://tos.example/b.jpeg' }], usage: { generated_images: 1 } }), { status: 200 })
const i2i = await bpi.createByteplusImageJob({ model: 'intl-seedream-5-0-pro-260628', prompt: '换成白天', aspectRatio: '9:16', imageSize: '1K', attachments: [ref] })
await settle()
assert.match(String(sent[1]!.body.image), /^data:image\/png;base64,/, '参考图走 base64，不传存储')
assert.equal(sent[1]!.body.model, 'dola-seedream-5-0-pro-260628')
assert.ok(!('sequential_image_generation' in sent[1]!.body), 'Pro 同款没报「单图 / 组图」，就不发这一栏（发了上游 400）')
const d1 = await bpi.getByteplusImageJob(i2i.id)
assert.equal(d1.pricing?.chargedPoints, 3, 'pro 1K 3 点')
assert.equal(d1.trust, undefined, '带参考图的不算可信')

await assert.rejects(bpi.createByteplusImageJob({ model: 'intl-seedream-5-0-260128', prompt: 'x', mask: ref }), /蒙版/)
await assert.rejects(bpi.createByteplusImageJob({ model: 'intl-seedream-5-0-260128', prompt: 'x', attachments: Array(15).fill(ref) }), /最多收 14 张/)
assert.equal(sent.length, 2, '拦下的两单一个请求都没发')

// 四、失败与中断
reply = () => new Response(JSON.stringify({ error: { code: 'InputTextSensitiveContentDetected', message: 'The request failed because the input text may contain sensitive information.' } }), { status: 400 })
const bad = await bpi.createByteplusImageJob({ model: 'intl-seedream-5-0-260128', prompt: 'x' })
await settle()
const d2 = await bpi.getByteplusImageJob(bad.id)
assert.equal(d2.status, 'failed')
assert.equal(d2.pricing?.chargedPoints, 0)
assert.equal((d2.error as { code?: string }).code, 'InputTextSensitiveContentDetected', '上游的错误码原样带出来，failure.ts 认它')

const orphan = 'bpi-00000000-0000-0000-0000-000000000000'
writeFileSync(join(dir, 'byteplus-image-jobs', `${orphan}.json`), JSON.stringify({
  id: orphan, model: 'intl-seedream-5-0-260128', status: 'running', createdAt: Date.now() - 11 * 60_000, textOnly: true, size: '2048x2048', pointsPerImage: 2,
}))
const d3 = await bpi.getByteplusImageJob(orphan)
assert.ok(d3.status === 'failed' && d3.pricing?.chargedPoints === 0, '别的进程发起、10 分钟没结果：判失败、0 点')
await assert.rejects(bpi.getByteplusImageJob('bpi-nope'), (e: { status?: number }) => e.status === 404)

console.log(`✓ 国际 Seedream：尺寸表 ${cells} 格 / 目录与价 / 下单 ${sent.length} 次 / 失败与中断`)
