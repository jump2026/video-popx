import type { ImageChannel } from './types.ts'

export interface ImagePriceInput {
  speedMode?: string
  hd?: boolean
  imageSize?: string
  renderQuality?: string
  referenceImageCount?: number
}

/** 2026-09-09 网关工作台 W0/q0 的公开计价规则；所有费率来自实时目录。可直接嵌入浏览器。 */
export function imageChannelPrice(channel: ImageChannel, modelId: string, input: ImagePriceInput = {}): number | null {
  const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  if (channel.protocol === 'xai-images') {
    const p = channel.xaiPricing, count = input.referenceImageCount
    if (!p || !Number.isSafeInteger(count) || count! < 0) return null
    const quality = input.renderQuality
    const usd = p.outputUsd[input.imageSize || '1K']?.[quality || (count! > 0 ? 'medium' : 'low')]
    if (!positive(usd) || !positive(p.usdCnyRate) || !Number.isFinite(p.markup) || p.markup < 0
      || !Number.isFinite(p.inputImageUsd) || p.inputImageUsd < 0) return null
    return Math.round((usd + count! * p.inputImageUsd) * p.usdCnyRate * (1 + p.markup) * 10)
  }
  if (channel.pointsBySize) {
    let size = input.imageSize || ''
    if (/^[0-9]+x[0-9]+$/.test(size) && !positive(channel.pointsBySize[size])) {
      const [w, h] = size.split('x').map(Number)
      const px = w! * h!
      size = px <= 2560 * 1024 ? '1K' : px <= 6144 * 1024 ? '2K' : px <= 12288 * 1024 ? '3K' : '4K'
    }
    const rate = channel.pointsBySize[size]
    if (positive(rate)) return rate
    const rates = Object.values(channel.pointsBySize).filter(positive)
    return rates.length ? Math.max(...rates) : null
  }
  if (channel.protocol === 'midjourney-gpt') return null
  const speed = input.speedMode || channel.defaultSpeedMode || ''
  if (input.hd === true) {
    const hd = channel.hdPointsBySpeed || {}, rates = Object.values(hd).filter(positive)
    if (positive(hd[speed])) return hd[speed]!
    if (rates.length) return Math.max(...rates)
  }
  const speedRate = channel.pointsBySpeed?.[speed]
  if (positive(speedRate)) return speedRate
  const base = channel.modelPoints?.[modelId]
  return positive(base) ? base : null
}
