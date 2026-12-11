import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { localize } from '../archive.ts'
import { config } from '../config.ts'
import type { LlmImage } from '../gateway/llm.ts'
import { grabFrame, probeMedia, shrink } from './breakdown.ts'

/**
 * 「把一个产物文件变成送给视觉模型的几张图」—— 这件事的唯一一份实现。
 *
 * 2026-08-23 从 `domain/agent.ts` 抽出来的：原来它是 look_at 那件工具的私有函数，
 * 现在文本节点也要看图（`pipeline/text.ts`），两个调用方。
 * 抽出来的理由和 `script.ts` 里 `ASSET_RECIPE` 那条一样 —— 抄两遍必飘，
 * 而这一处飘的后果特别难查：同一张图，Agent 用 look_at 看和文本节点跑出来的结论对不上，
 * 用户只会觉得「这个工作台自己跟自己打架」，根本想不到是抽帧密度不同。
 */

/** 一张视频卡最多抽几帧 */
export const MAX_FRAMES = 8

export const VIDEO_FILE = /\.(mp4|mov|webm|mkv|m4v)$/i

/**
 * 送去给模型看的那几帧。
 *
 * 图片一张一帧；视频按时长均匀抽（每约 2 秒一帧，单卡封顶 `MAX_FRAMES`）。
 * 这个密度判「景别、谁在画面里、有没有明显崩坏」够用，判「第几秒发生了什么」不够 ——
 * 所以两个调用方的说明里都把后者明说排除了，不能让它拿抽样帧去回答精确时间点的问题。
 *
 * 取样点避开首尾（`(i + 0.5) / n`）：首帧常是黑场，尾帧常是淡出，
 * 两头各浪费一帧在这个帧预算下是很贵的。
 *
 * 缩到 `config.llm.frameWidth`（默认 640）：一帧 ≈217 token，1280 宽要 900+，
 * 而上面那几件事 640 都判得出来（`shot-breakdown-plan.md` 的 token 用量表）。
 */
export async function framesFor(
  file: string, dir: string, tag: string, signal: AbortSignal,
): Promise<{ images: LlmImage[]; secs: number }> {
  const w = config.llm.frameWidth
  await localize(file) // 本机只做临时中转（2026-10-15）：要看的图 / 片可能只在云上，先拉回来
  if (!VIDEO_FILE.test(file)) {
    const small = join(dir, `${tag}.jpg`)
    await shrink(file, small, w, signal)
    return { images: [{ bytes: await readFile(small), mime: 'image/jpeg' }], secs: 0 }
  }
  const info = await probeMedia(file, signal)
  const dur = info.duration > 0 ? info.duration : 0
  const n = dur > 0 ? Math.min(MAX_FRAMES, Math.max(2, Math.round(dur / 2))) : 1
  const images: LlmImage[] = []
  for (let i = 0; i < n; i++) {
    const raw = join(dir, `${tag}-${i}.jpg`)
    await grabFrame(file, dur * ((i + 0.5) / n), raw, signal)
    const small = join(dir, `${tag}-${i}s.jpg`)
    await shrink(raw, small, w, signal)
    images.push({ bytes: await readFile(small), mime: 'image/jpeg' })
  }
  return { images, secs: dur }
}
