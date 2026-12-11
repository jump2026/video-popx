/**
 * 把一段配乐做成「正好铺这么长」的一条：不够长就循环，接缝处交叉淡化；够长就截；最后加淡入淡出。
 *
 * 给 `domain/video-edit.ts` 用。为什么不在时间线上直接摆几段配乐片段：
 * 时间线的音频片段只有音量，没有淡入淡出，
 * 硬摆几段循环，每个接缝都是一下咔哒、片尾是一刀切断。先在这儿做成一条，时间线上就只占一段，剪辑台照样能拖能调音量。
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { probeMedia } from './breakdown.ts'

const run = promisify(execFile)
const n = (v: number) => String(Math.round(v * 1000) / 1000)

/** 一次最多拼多少遍。300 秒的时间线配一段 8 秒的曲子要 40 遍出头，再多就是素材选错了 */
const MAX_LOOPS = 48

export async function buildMusicBed(input: {
  source: string
  output: string
  /** 要铺多长（秒） */
  seconds: number
  /** 从曲子的第几秒开始用 */
  offset?: number
  /** 不够长时循不循环；不循环就有多长用多长 */
  loop: boolean
  fadeIn: number
  fadeOut: number
  signal?: AbortSignal
}): Promise<{ seconds: number; loops: number }> {
  const info = await probeMedia(input.source, input.signal)
  if (!info.hasAudio || !(info.duration > 0)) throw new Error('配乐素材里没有能用的声音')
  const offset = Math.max(0, Math.min(input.offset ?? 0, info.duration - 0.5))
  const usable = info.duration - offset
  // 接缝交叉淡化的长度：曲子越短越要省着用，最多 2 秒
  const xf = Math.min(2, usable / 4)
  const need = Math.max(0.5, input.seconds)
  const loops = input.loop && usable < need
    ? Math.min(MAX_LOOPS, 1 + Math.ceil((need - usable) / Math.max(0.5, info.duration - xf)))
    : 1
  if (input.loop && loops >= MAX_LOOPS && usable + (loops - 1) * (info.duration - xf) < need) {
    throw new Error(`配乐只有 ${info.duration.toFixed(1)} 秒，要循环 ${MAX_LOOPS} 遍以上才铺得满，换一段长一点的`)
  }
  const args = ['-y', '-v', 'error']
  for (let i = 0; i < loops; i++) {
    // 只有第一遍从 offset 开始，后面每一遍都从头
    if (i === 0 && offset > 0) args.push('-ss', n(offset))
    args.push('-i', input.source)
  }
  const filters: string[] = []
  for (let i = 0; i < loops; i++) filters.push(`[${i}:a:0]aresample=48000,aformat=channel_layouts=stereo[s${i}]`)
  let last = 's0'
  for (let i = 1; i < loops; i++) {
    filters.push(`[${last}][s${i}]acrossfade=d=${n(xf)}:c1=tri:c2=tri[x${i}]`)
    last = `x${i}`
  }
  const total = Math.min(need, loops === 1 ? usable : usable + (loops - 1) * (info.duration - xf))
  const fadeIn = Math.max(0, Math.min(input.fadeIn, total / 2))
  const fadeOut = Math.max(0, Math.min(input.fadeOut, total / 2))
  let tail = `[${last}]atrim=0:${n(total)},asetpts=PTS-STARTPTS`
  if (fadeIn > 0) tail += `,afade=t=in:st=0:d=${n(fadeIn)}`
  if (fadeOut > 0) tail += `,afade=t=out:st=${n(total - fadeOut)}:d=${n(fadeOut)}`
  filters.push(tail + '[bed]')
  args.push('-filter_complex', filters.join(';'), '-map', '[bed]', '-c:a', 'libmp3lame', '-b:a', '192k', input.output)
  await run('ffmpeg', args, { signal: input.signal, maxBuffer: 4 << 20, timeout: 5 * 60_000 })
  const made = await probeMedia(input.output, input.signal)
  return { seconds: made.duration, loops }
}
