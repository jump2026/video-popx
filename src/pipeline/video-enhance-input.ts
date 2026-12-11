import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { paths } from '../config.ts'

const run = promisify(execFile)

/**
 * The enhancement input endpoint has rejected ~60 MiB videos with HTTP 413.
 * Keep a margin for multipart headers and proxy differences; this is a local
 * upload budget, not a claim about the provider's undocumented hard limit.
 */
export const ENHANCE_UPLOAD_BUDGET = 48 * 1024 * 1024
/** A second margin for providers whose proxy limit is below the first budget. */
export const ENHANCE_UPLOAD_RETRY_BUDGET = 32 * 1024 * 1024
const jobs = new Map<string, Promise<string>>()

interface Probe {
  format?: { duration?: string }
  streams?: Array<{ codec_type?: string }>
}

async function probe(file: string): Promise<{ duration: number; hasAudio: boolean }> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', file,
  ], { timeout: 30_000 })
  const value = JSON.parse(stdout) as Probe
  return {
    duration: Math.max(0.1, Number(value.format?.duration) || 0.1),
    hasAudio: Boolean(value.streams?.some((s) => s.codec_type === 'audio')),
  }
}

async function transcode(file: string, budget: number): Promise<string> {
  const input = await stat(file)
  const { duration, hasAudio } = await probe(file)
  // Leave room for audio, the MP4 container and multipart framing.
  const audioKbps = hasAudio ? 128 : 0
  // Keep very short, high-bitrate sources inside libx264's integer option
  // range. The size check below remains the final authority.
  const target = Math.max(600, Math.min(100_000, Math.floor(((budget * 8 / 1000) / duration - audioKbps) * 0.78)))
  const key = createHash('sha256').update(JSON.stringify([file, input.size, input.mtimeMs, budget, target])).digest('hex').slice(0, 24)
  const out = resolve(paths.cache(), `enhance-input-${key}.mp4`)
  if (existsSync(out) && (await stat(out)).size <= budget) return out

  await mkdir(paths.cache(), { recursive: true })
  const tmp = `${out}.${process.pid}.${Date.now()}.tmp.mp4`
  try {
    await run('ffmpeg', [
      '-y', '-v', 'error', '-i', file,
      '-map', '0:v:0', ...(hasAudio ? ['-map', '0:a:0?'] : []),
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
      '-b:v', `${target}k`, '-maxrate', `${target}k`, '-bufsize', `${target * 2}k`,
      ...(hasAudio ? ['-c:a', 'aac', '-b:a', `${audioKbps}k`] : ['-an']),
      '-movflags', '+faststart', tmp,
    ], { timeout: 15 * 60_000, maxBuffer: 8 * 1024 * 1024 })
    const output = await stat(tmp)
    if (output.size > budget) throw new Error(`压缩后的高清输入仍有 ${(output.size / 1048576).toFixed(1)} MiB，超过本地上传预算`)
    await rename(tmp, out)
    return out
  } finally {
    await rm(tmp, { force: true }).catch(() => {})
  }
}

/** Keep the original source untouched; only the multipart upload uses this copy. */
export async function prepareVideoEnhanceInput(file: string, budget = ENHANCE_UPLOAD_BUDGET, options: { force?: boolean } = {}): Promise<{ path: string; changed: boolean; originalBytes: number; bytes: number }> {
  const originalBytes = (await stat(file)).size
  if (!options.force && originalBytes <= budget) return { path: file, changed: false, originalBytes, bytes: originalBytes }
  const key = `${file}:${originalBytes}:${budget}:${options.force ? 'force' : 'auto'}`
  const running = jobs.get(key)
  const task = running ?? transcode(file, budget)
  if (!running) jobs.set(key, task)
  try {
    const path = await task
    return { path, changed: true, originalBytes, bytes: (await stat(path)).size }
  } finally {
    if (!running && jobs.get(key) === task) jobs.delete(key)
  }
}
