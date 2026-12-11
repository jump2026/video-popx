import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { DirectorReferenceSegment } from './director-reference.ts'

/**
 * A small, deterministic, model-free pass over a reviewed reference clip.
 *
 * This is intentionally an image-motion analyser, rather than pose estimation:
 * ffmpeg decodes a handful of low resolution gray frames and we compare
 * neighbouring frames with a bounded block search.  The result is useful for a
 * white-model previs draft while its warnings make the lack of actor/pose
 * identity explicit.  It never writes a scene and never sends media upstream.
 */

export type CameraEventType = 'push' | 'pull' | 'pan' | 'tilt' | 'truck' | 'pedestal' | 'orbit' | 'follow' | 'hold'
export type BeatType = 'appear' | 'move' | 'pose' | 'turn' | 'gesture' | 'exit' | 'hold'

export interface ExtractDirectorReferenceEventsInput {
  source: string
  sourceHash: string
  analysisId: string
  segments: readonly Pick<DirectorReferenceSegment, 'id' | 'in' | 'out'>[]
  referenceVideoId?: string
  filmId?: string
  canvasId?: string
  nodeId?: string
  baseRevision?: number
  analysisRevision?: number
  sampleRate?: number
  signal?: AbortSignal
}

/** Backward-compatible name used by the initial Stage 7 task boundary. */
export type DirectorReferenceEventsInput = ExtractDirectorReferenceEventsInput

export interface ExtractedCameraEvent {
  id: string
  type: CameraEventType
  start: number
  end: number
  confidence: number
  amount?: number
}

export interface ExtractedBeat {
  id: string
  type: BeatType
  start: number
  end: number
  confidence: number
}

export interface DirectorReferenceEventShot {
  shotId: string
  cameraEvents: ExtractedCameraEvent[]
  beats: ExtractedBeat[]
  warnings: string[]
  metrics?: {
    sampledFrames: number
    motionFrames: number
    meanMotion: number
    peakMotion: number
    meanBrightness: number
  }
}

export interface DirectorReferenceEventsResult {
  version: 1
  kind: 'director-reference-events'
  id: string
  analysisId: string
  sourceHash: string
  referenceVideoId?: string
  filmId?: string
  canvasId?: string
  nodeId?: string
  baseRevision?: number
  analysisRevision: number
  status: 'completed'
  algorithm: 'ffmpeg-motion-v1'
  shots: DirectorReferenceEventShot[]
  warnings: string[]
}

const exec = promisify(execFile)
const WIDTH = 96
const HEIGHT = 54
const MAX_BUFFER = 64 * 1024 * 1024
/** Hard local-work limits. They bound both ffmpeg output and CPU work when a
 * user selects many long segments from a large reference video. */
export const DIRECTOR_REFERENCE_EVENT_LIMITS = {
  maxSegments: 200,
  maxSegmentSeconds: 180,
  maxTotalSeconds: 600,
  maxFrames: 4_800,
} as const
const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
const round = (v: number, places = 3) => {
  const scale = 10 ** places
  return Math.round(v * scale) / scale
}

function stableId(prefix: string, ...parts: unknown[]): string {
  // The source SHA-256 is part of the ID input. A truncated SHA-256 keeps IDs
  // deterministic while making collisions between adjacent events negligible.
  return `${prefix}_${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24)}`
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(value)
}

function validHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32,128}$/i.test(value)
}

interface Frame { bytes: Buffer; time: number }
interface Pair {
  start: number
  end: number
  dx: number
  dy: number
  shiftSad: number
  noShiftSad: number
  scale: number
  scaleSad: number
  brightness: number
  activity: number
  localMotion: number
}

async function rawFrames(source: string, start: number, end: number, sampleRate: number, signal?: AbortSignal): Promise<Frame[]> {
  const duration = end - start
  const { stdout } = await exec('ffmpeg', [
    '-hide_banner', '-nostdin', '-v', 'error', '-ss', start.toFixed(3), '-i', source,
    '-t', duration.toFixed(3), '-an', '-vf', `fps=${sampleRate},scale=${WIDTH}:${HEIGHT},format=gray`,
    '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1',
  ], { maxBuffer: MAX_BUFFER, signal, encoding: 'buffer' })
  const data = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout as unknown as Uint8Array)
  const bytesPerFrame = WIDTH * HEIGHT
  const frames: Frame[] = []
  for (let offset = 0, index = 0; offset + bytesPerFrame <= data.length; offset += bytesPerFrame, index++) {
    frames.push({ bytes: data.subarray(offset, offset + bytesPerFrame), time: round(start + index / sampleRate) })
  }
  return frames
}

function mean(frame: Buffer): number {
  let total = 0
  for (const value of frame) total += value
  return total / frame.length
}

function sad(a: Buffer, b: Buffer, dx: number, dy: number): number {
  const x0 = Math.max(0, dx), x1 = Math.min(WIDTH, WIDTH + dx)
  const y0 = Math.max(0, dy), y1 = Math.min(HEIGHT, HEIGHT + dy)
  if (x1 <= x0 || y1 <= y0) return 1
  let total = 0; let count = 0
  for (let y = y0; y < y1; y++) {
    const ay = y * WIDTH; const by = (y - dy) * WIDTH
    for (let x = x0; x < x1; x++) { total += Math.abs(a[ay + x]! - b[by + x - dx]!); count++ }
  }
  return total / (count * 255)
}

function scaledSad(a: Buffer, b: Buffer, scale: number): number {
  const cx = (WIDTH - 1) / 2, cy = (HEIGHT - 1) / 2
  let total = 0; let count = 0
  for (let y = 1; y < HEIGHT - 1; y++) for (let x = 1; x < WIDTH - 1; x++) {
    const sx = Math.round(cx + (x - cx) * scale), sy = Math.round(cy + (y - cy) * scale)
    if (sx < 0 || sx >= WIDTH || sy < 0 || sy >= HEIGHT) continue
    total += Math.abs(a[sy * WIDTH + sx]! - b[y * WIDTH + x]!); count++
  }
  return count ? total / (count * 255) : 1
}

/** Fraction of pixels whose change exceeds codec noise. This catches a moving
 * subject even when a mostly black/static background makes global alignment
 * meaningless. It is deliberately only a motion proxy; no subject box is
 * persisted and no actor identity is inferred. */
function localMotion(a: Buffer, b: Buffer): number {
  let changed = 0
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) >= 18) changed++
  return changed / a.length
}

function pairMetrics(a: Frame, b: Frame): Pair {
  let noShiftSad = sad(a.bytes, b.bytes, 0, 0)
  let best = { dx: 0, dy: 0, value: noShiftSad }
  // A six pixel search at 96x54 is enough for a 4–12 fps objective sample.
  for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
    const value = sad(a.bytes, b.bytes, dx, dy)
    if (value < best.value - 1e-5) best = { dx, dy, value }
  }
  const scales = [0.88, 0.92, 0.96, 1, 1.04, 1.08, 1.14]
  let bestScale = { scale: 1, value: noShiftSad }
  for (const scale of scales) {
    const value = scaledSad(a.bytes, b.bytes, scale)
    if (value < bestScale.value - 1e-5) bestScale = { scale, value }
  }
  noShiftSad = clamp(noShiftSad)
  const brightness = Math.abs(mean(a.bytes) - mean(b.bytes)) / 255
  const local = localMotion(a.bytes, b.bytes)
  return {
    start: a.time, end: b.time, dx: best.dx, dy: best.dy,
    shiftSad: clamp(best.value), noShiftSad, scale: bestScale.scale,
    scaleSad: clamp(bestScale.value), brightness,
    // Residual difference after global alignment is a useful subject-motion proxy.
    activity: clamp(Math.max(best.value * 0.85 + brightness * 0.15, local * 0.8)),
    localMotion: round(local),
  }
}

type Candidate = { type: CameraEventType; confidence: number; amount?: number }

function cameraCandidate(pair: Pair): Candidate | null {
  const shift = Math.hypot(pair.dx, pair.dy)
  const shiftImprovement = pair.noShiftSad - pair.shiftSad
  const scaleImprovement = pair.noShiftSad - pair.scaleSad
  const movement = clamp(shiftImprovement / 0.12 + shift / 12)
  if (Math.abs(pair.scale - 1) >= 0.035 && scaleImprovement >= 0.018 && scaleImprovement > shiftImprovement * 0.9) {
    const amount = clamp((1 - pair.scale) / 0.14, -2, 2)
    return { type: amount >= 0 ? 'push' : 'pull', amount: amount || 1, confidence: clamp(0.48 + scaleImprovement * 2.2 + Math.abs(amount) * 0.2) }
  }
  if (shift < 1 || shiftImprovement < 0.012) return null
  const confidence = clamp(0.45 + movement * 0.45 + Math.min(0.1, pair.brightness))
  if (Math.abs(pair.dx) >= Math.abs(pair.dy) * 1.35) return { type: 'pan', amount: clamp(pair.dx / 4, -2, 2), confidence }
  if (Math.abs(pair.dy) >= Math.abs(pair.dx) * 1.35) return { type: 'tilt', amount: clamp(pair.dy / 4, -2, 2), confidence }
  // A diagonal displacement is still a camera move. `truck`/`pedestal` retain
  // directional information without pretending that roll or subject identity
  // was observed.
  return Math.abs(pair.dx) >= Math.abs(pair.dy)
    ? { type: 'truck', amount: clamp(pair.dx / 4, -2, 2), confidence: confidence * .9 }
    : { type: 'pedestal', amount: clamp(pair.dy / 4, -2, 2), confidence: confidence * .9 }
}

function mergeCameraCandidates(candidates: Array<Candidate | null>, pairs: Pair[], segment: { id: string; in: number; out: number }, analysisId: string, sourceHash: string): ExtractedCameraEvent[] {
  const events: ExtractedCameraEvent[] = []
  let run: { candidate: Candidate; start: number; end: number; count: number } | null = null
  const flush = () => {
    if (!run) return
    const minDuration = Math.min(0.35, Math.max(0.12, (run.end - run.start) * .25))
    if (run.end - run.start >= minDuration || run.candidate.confidence >= .78) {
      const index = events.length
      events.push({ id: stableId('refcam', analysisId, sourceHash, segment.id, run.candidate.type, round(run.start), round(run.end), index), type: run.candidate.type, start: round(run.start), end: round(run.end), confidence: round(run.candidate.confidence), ...(run.candidate.amount === undefined ? {} : { amount: round(run.candidate.amount) }) })
    }
    run = null
  }
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i]; const pair = pairs[i]!
    if (!candidate) { flush(); continue }
    if (run && run.candidate.type === candidate.type && pair.start <= run.end + .08) {
      run.end = pair.end; run.count++; run.candidate.confidence = (run.candidate.confidence * (run.count - 1) + candidate.confidence) / run.count
      if (candidate.amount !== undefined) run.candidate.amount = ((run.candidate.amount ?? candidate.amount) + candidate.amount) / 2
    } else { flush(); run = { candidate: { ...candidate }, start: pair.start, end: pair.end, count: 1 } }
  }
  flush()
  if (!events.length) events.push({ id: stableId('refcam', analysisId, sourceHash, segment.id, 'hold'), type: 'hold', start: round(segment.in), end: round(segment.out), confidence: .75 })
  return events
}

function beatsFromPairs(pairs: Pair[], segment: { id: string; in: number; out: number }, analysisId: string, sourceHash: string): ExtractedBeat[] {
  if (!pairs.length) return [{ id: stableId('refbeat', analysisId, sourceHash, segment.id, 'hold'), type: 'hold', start: round(segment.in), end: round(segment.out), confidence: .35 }]
  const values = pairs.map(pair => pair.activity)
  const sorted = [...values].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0
  const p90 = sorted[Math.floor((sorted.length - 1) * .9)] ?? median
  const threshold = Math.max(.035, median + (p90 - median) * .35)
  const beats: ExtractedBeat[] = []
  let start = -1
  const flush = (endIndex: number) => {
    if (start < 0) return
    const startTime = pairs[start]!.start, endTime = pairs[Math.max(start, endIndex - 1)]!.end
    if (endTime - startTime >= .12) {
      const peak = Math.max(...values.slice(start, endIndex))
      const type: BeatType = endTime - startTime >= .55 ? 'move' : 'gesture'
      const confidence = clamp(.4 + (peak - threshold) * 2.5 + (p90 > .01 ? .1 : 0))
      const index = beats.length
      beats.push({ id: stableId('refbeat', analysisId, sourceHash, segment.id, type, round(startTime), round(endTime), index), type, start: round(startTime), end: round(endTime), confidence: round(confidence) })
    }
    start = -1
  }
  for (let i = 0; i <= values.length; i++) {
    if (i < values.length && values[i]! >= threshold) { if (start < 0) start = i } else flush(i)
  }
  if (!beats.length) {
    beats.push({ id: stableId('refbeat', analysisId, sourceHash, segment.id, 'hold'), type: 'hold', start: round(segment.in), end: round(segment.out), confidence: round(clamp(.7 - median * 2)) })
  }
  return beats
}

function validateInput(input: ExtractDirectorReferenceEventsInput): void {
  if (!input || typeof input.source !== 'string' || !input.source.trim()) throw new Error('参考事件提取：视频路径不能为空')
  if (!validHash(input.sourceHash)) throw new Error('参考事件提取：sourceHash 无效')
  if (!validId(input.analysisId)) throw new Error('参考事件提取：analysisId 无效')
  if (!Array.isArray(input.segments) || !input.segments.length || input.segments.length > DIRECTOR_REFERENCE_EVENT_LIMITS.maxSegments) throw new Error(`参考事件提取：片段列表无效（最多 ${DIRECTOR_REFERENCE_EVENT_LIMITS.maxSegments} 段）`)
  const ids = new Set<string>()
  let totalSeconds = 0
  for (const segment of input.segments) {
    if (!segment || !validId(segment.id) || ids.has(segment.id)) throw new Error('参考事件提取：片段 ID 无效或重复')
    ids.add(segment.id)
    if (!Number.isFinite(segment.in) || !Number.isFinite(segment.out) || segment.in < 0 || segment.out <= segment.in || segment.out - segment.in > DIRECTOR_REFERENCE_EVENT_LIMITS.maxSegmentSeconds) throw new Error(`参考事件提取：片段时间范围无效（单段最多 ${DIRECTOR_REFERENCE_EVENT_LIMITS.maxSegmentSeconds}s）`)
    totalSeconds += segment.out - segment.in
  }
  if (input.sampleRate !== undefined && (!Number.isFinite(input.sampleRate) || input.sampleRate < 2 || input.sampleRate > 12)) throw new Error('参考事件提取：采样率无效')
  const sampleRate = input.sampleRate ?? 8
  if (totalSeconds > DIRECTOR_REFERENCE_EVENT_LIMITS.maxTotalSeconds) throw new Error(`参考事件提取：所选片段总时长过大（最多 ${DIRECTOR_REFERENCE_EVENT_LIMITS.maxTotalSeconds}s）`)
  const estimatedFrames = Math.ceil(totalSeconds * sampleRate) + input.segments.length
  if (estimatedFrames > DIRECTOR_REFERENCE_EVENT_LIMITS.maxFrames) throw new Error(`参考事件提取：采样帧数过多（最多 ${DIRECTOR_REFERENCE_EVENT_LIMITS.maxFrames} 帧）`)
  for (const [name, value] of [['baseRevision', input.baseRevision], ['analysisRevision', input.analysisRevision]] as const) if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`参考事件提取：${name} 无效`)
}

/** Extract objective camera/performance proxies for the user-selected segments. */
export async function extractDirectorReferenceEvents(input: ExtractDirectorReferenceEventsInput): Promise<DirectorReferenceEventsResult> {
  validateInput(input)
  const sampleRate = input.sampleRate ?? 8
  const segments = [...input.segments].sort((a, b) => a.in - b.in || a.out - b.out || a.id.localeCompare(b.id))
  const shots: DirectorReferenceEventShot[] = []
  const globalWarnings = [
    '运镜来自低分辨率全局画面平移/缩放估计；结果是可编辑预演提示，不是光流或摄像机元数据真值。',
    '表演节拍使用画面残差运动和亮度变化估计，未识别人物、骨骼、脸或具体动作；actorIndex 留空。',
    'follow、orbit、appear、exit、turn 等需要主体追踪或姿态模型的事件不会被伪造；请在导演台逐项复核。',
    '采样以固定帧率归一化；可变帧率视频的事件时间码可能有小幅近似，导入前请复核。',
  ]
  for (const segment of segments) {
    input.signal?.throwIfAborted()
    let frames: Frame[] = []
    const warnings: string[] = []
    try { frames = await rawFrames(input.source, segment.in, segment.out, sampleRate, input.signal) } catch (error) {
      if (input.signal?.aborted) throw error
      if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'ENOENT') {
        throw new Error('本地视频分析工具不可用，请安装 ffmpeg')
      }
      // Do not persist ffmpeg's command line or local source path in a public
      // task result. The durable domain record already carries a safe error;
      // this warning only needs to tell the reviewer that the shot was skipped.
      warnings.push(`片段 ${segment.id} 本地解码失败，已保留低置信度 hold；请检查视频编码。`)
    }
    if (frames.length < 2) {
      warnings.push(`片段 ${segment.id} 可用采样帧不足，已保留低置信度 hold；请检查视频编码或时间范围。`)
      shots.push({ shotId: segment.id, cameraEvents: [{ id: stableId('refcam', input.analysisId, input.sourceHash, segment.id, 'hold'), type: 'hold', start: round(segment.in), end: round(segment.out), confidence: .25 }], beats: [{ id: stableId('refbeat', input.analysisId, input.sourceHash, segment.id, 'hold'), type: 'hold', start: round(segment.in), end: round(segment.out), confidence: .2 }], warnings, metrics: { sampledFrames: frames.length, motionFrames: 0, meanMotion: 0, peakMotion: 0, meanBrightness: 0 } })
      continue
    }
    const pairs: Pair[] = []
    for (let i = 1; i < frames.length; i++) {
      // The bounded matcher is synchronous; check between pairs so cancelling
      // a long local task does not wait for the whole segment's CPU pass.
      if ((i & 31) === 0) input.signal?.throwIfAborted()
      pairs.push(pairMetrics(frames[i - 1]!, frames[i]!))
    }
    input.signal?.throwIfAborted()
    const cameraEvents = mergeCameraCandidates(pairs.map(pairMetricsCandidate), pairs, segment, input.analysisId, input.sourceHash)
    const beats = beatsFromPairs(pairs, segment, input.analysisId, input.sourceHash)
    if (cameraEvents.every(event => event.type === 'hold')) warnings.push('未检测到可靠的全局平移或缩放，已保留 hold 作为低风险预演提示。')
    if (beats.every(event => event.type === 'hold')) warnings.push('未检测到可分离的局部表演节拍，已保留 hold；这不是人物动作识别。')
    const meanMotion = pairs.reduce((sum, pair) => sum + pair.activity, 0) / pairs.length
    const peakMotion = Math.max(...pairs.map(pair => pair.activity))
    const meanBrightness = frames.reduce((sum, frame) => sum + mean(frame.bytes), 0) / frames.length / 255
    shots.push({ shotId: segment.id, cameraEvents, beats, warnings, metrics: { sampledFrames: frames.length, motionFrames: pairs.filter(pair => pair.activity >= .035).length, meanMotion: round(meanMotion), peakMotion: round(peakMotion), meanBrightness: round(meanBrightness) } })
  }
  return {
    version: 1, kind: 'director-reference-events', id: stableId('refevents', input.analysisId, input.sourceHash), analysisId: input.analysisId,
    sourceHash: input.sourceHash, ...(input.referenceVideoId ? { referenceVideoId: input.referenceVideoId } : {}),
    ...(input.filmId ? { filmId: input.filmId } : {}), ...(input.canvasId ? { canvasId: input.canvasId } : {}), ...(input.nodeId ? { nodeId: input.nodeId } : {}),
    ...(input.baseRevision === undefined ? {} : { baseRevision: input.baseRevision }), analysisRevision: input.analysisRevision ?? 1,
    status: 'completed', algorithm: 'ffmpeg-motion-v1', shots, warnings: globalWarnings,
  }
}

function pairMetricsCandidate(pair: Pair): Candidate | null { return cameraCandidate(pair) }
