import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile, rm, stat, statfs, rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { config } from '../config.ts'
import { probe } from './assemble.ts'

export type DepthResolution = '480p' | '720p'
export const DEPTH_MODEL = 'video_depth_anything_vits.pth'
export const DEPTH_SHA = '13379300b739e659f076a59d52e9801bd8d38c541a7e71f73bbca4dcfb013609'
export function videoDepthAvailable() {
  try {
    const ready = JSON.parse(readFileSync(resolve(config.videoDepth.modelDir, 'ready.json'), 'utf8'))
    return ready.sha256 === DEPTH_SHA && existsSync(config.videoDepth.python) &&
      existsSync(resolve(config.videoDepth.repository, 'video_depth_anything/video_depth.py')) &&
      existsSync(resolve(config.videoDepth.modelDir, DEPTH_MODEL))
  } catch { return false }
}
export function depthResolution(value: unknown, seconds: number): DepthResolution {
  if (!Number.isFinite(seconds) || seconds <= 0) throw Error('源视频无法读取')
  if (seconds > 180) throw Error('深度动作捕捉支持不超过3分钟的视频，请先截取片段')
  if (value !== '480p' && value !== '720p') throw Error('请选择480P或720P')
  return value === '720p' && seconds <= 30 ? '720p' : '480p'
}
export async function inspectDepthVideo(source: string) {
  const info = await probe(source)
  const { stdout } = await promisify(execFile)('ffprobe', ['-v','error','-select_streams','v:0',
    '-show_entries','stream_side_data=rotation:stream_tags=rotate','-of','json',source], { timeout: 30_000 })
  const stream = JSON.parse(stdout).streams?.[0]
  const rotation = Number(stream?.side_data_list?.find((s: { rotation?: number }) => s.rotation !== undefined)?.rotation ?? stream?.tags?.rotate ?? 0)
  return Math.abs(rotation % 180) === 90 ? { ...info, width: info.height, height: info.width } : info
}
type Progress = (progress: number, stage: string) => void
async function command(binary: string, args: string[], signal: AbortSignal, progress?: Progress) {
  signal.throwIfAborted()
  await new Promise<void>((done, fail) => {
    const child = spawn(binary, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, OMP_NUM_THREADS: String(config.videoDepth.threads),
        MKL_NUM_THREADS: String(config.videoDepth.threads), CUDA_VISIBLE_DEVICES: '' } })
    let stderr = '', killTimer: ReturnType<typeof setTimeout> | undefined
    const kill = (sig: NodeJS.Signals) => { if (child.pid) { try { process.kill(-child.pid, sig) } catch {} } }
    const onExit = () => kill('SIGKILL')
    const abort = () => { kill('SIGTERM'); killTimer = setTimeout(() => kill('SIGKILL'), 2000) }
    process.once('exit', onExit)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    const lines = createInterface({ input: child.stdout })
    lines.on('line', line => {
      if (!line.startsWith('POPX_DEPTH ')) return
      try { const p = JSON.parse(line.slice(11)); if (Number.isFinite(p.progress)) progress?.(p.progress, String(p.stage)) } catch {}
    })
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000) })
    child.on('error', fail)
    child.on('close', code => {
      clearTimeout(killTimer); signal.removeEventListener('abort', abort); process.removeListener('exit', onExit); lines.close()
      if (signal.aborted) fail(Error('深度提取已停止或处理超时'))
      else if (code !== 0) { console.error('[video-depth]', stderr); fail(Error('深度视频处理失败，请重试；若持续失败请联系管理员')) }
      else done()
    })
  })
}
export async function extractVideoDepth(source: string, directory: string, resolution: DepthResolution, signal: AbortSignal, progress: Progress = () => {}) {
  if (!videoDepthAvailable()) throw Error('深度视频模型尚未安装')
  const info = await inspectDepthVideo(source), seconds = info.videoDuration || info.duration
  resolution = depthResolution(resolution, seconds)
  if (!info.width || !info.height) throw Error('源视频无法读取')
  const size = resolution === '720p' ? 720 : 480
  const scale = size / Math.min(info.width, info.height)
  const width = Math.round(info.width * scale / 2) * 2, height = Math.round(info.height * scale / 2) * 2
  if (Math.max(width, height) > 4096) throw Error('视频画幅过于狭长，请先裁切画面')
  const rate = info.fps.split('/').map(Number)
  const fps = Math.min(30, (rate[0] || 0) / (rate[1] || 1))
  if (!Number.isFinite(fps) || fps <= 0) throw Error('无法读取视频帧率')
  await mkdir(directory, { recursive: true })
  const space = await statfs(directory)
  const required = width * height * (Math.ceil(seconds * fps) + 64) * 8
  if (space.bavail * space.bsize < required + 1024 ** 3) throw Error('深度提取临时空间不足，请联系管理员')
  const lock = resolve(config.videoDepth.modelDir, '.worker-lock')
  let locked = false
  try {
    while (!locked) {
      signal.throwIfAborted()
      try { await mkdir(lock); locked = true; await writeFile(resolve(lock, 'pid'), String(process.pid)) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        try {
          const pid = Number(await readFile(resolve(lock, 'pid'), 'utf8'))
          if (Number.isInteger(pid) && pid > 0) {
            try { process.kill(pid, 0) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') await rm(lock, { recursive: true, force: true }) }
          }
        } catch {}
        await delay(1000, undefined, { signal })
      }
    }
    const frames = resolve(directory, 'frames.rgb'), depths = resolve(directory, 'depths.f32'), gray = resolve(directory, 'depth.gray')
    progress(3, '读取视频')
    await command('ffmpeg', ['-v','error','-nostdin','-y','-threads','2','-i',source,'-map','0:v:0','-an',
      '-t',String(seconds),'-vf','scale='+width+':'+height+',fps='+fps,'-threads','2','-f','rawvideo','-pix_fmt','rgb24',frames], signal)
    const count = (await stat(frames)).size / (width * height * 3)
    if (!Number.isInteger(count) || count < 1 || Math.abs(count / fps - seconds) > Math.max(.15, 2 / fps)) throw Error('源视频解码不完整，请重新上传')
    progress(8, '加载深度模型')
    await command(config.videoDepth.python, [resolve('src/pipeline/video-depth-worker.py'),
      '--repository',config.videoDepth.repository,'--model',resolve(config.videoDepth.modelDir,DEPTH_MODEL),
      '--frames',frames,'--depths',depths,'--output',gray,'--width',String(width),'--height',String(height),'--count',String(count)], signal, progress)
    if ((await stat(gray)).size !== width * height * count) throw Error('深度模型输出不完整')
    const temp = resolve(directory, 'depth.partial.mp4'), output = resolve(directory, 'depth.mp4')
    await command('ffmpeg', ['-v','error','-nostdin','-y','-f','rawvideo','-pix_fmt','gray','-s',width+'x'+height,
      '-r',String(fps),'-i',gray,'-an','-c:v','libx264','-threads','2','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',temp], signal)
    const result = await probe(temp)
    if (result.width !== width || result.height !== height || result.hasAudio || Math.abs(result.duration - seconds) > Math.max(.15, 2 / fps)) throw Error('深度视频输出不完整')
    signal.throwIfAborted(); await rename(temp, output)
    progress(98, '保存深度视频')
    return { path: output, width, height, duration: result.duration, fps, resolution }
  } finally {
    for (const file of ['frames.rgb','depths.f32','depth.gray','depth.partial.mp4']) await rm(resolve(directory, file), { force: true })
    if (locked) await rm(lock, { recursive: true, force: true })
  }
}
