import { planSegments, probeMedia, sceneCuts, type MediaInfo, type Segment } from './breakdown.ts'

/**
 * The first director-reference pass is deliberately an objective media pass.
 * It does not inspect frames with an LLM, infer camera moves, or create a
 * director scene.  Later stages can attach those products to these source
 * time ranges without changing what was measured here.
 */
export interface DirectorReferenceInput {
  /** Absolute path to a local, already-authorized source file. */
  source: string
  /** Display name kept with the result; no path is exposed in the result. */
  sourceName: string
  signal?: AbortSignal
}

export type ReferenceBoundary = 'source' | 'detected' | 'sampled'

export interface DirectorReferenceSource {
  name: string
  width: number
  height: number
  duration: number
  fps: number
  codec: string
  hasAudio: boolean
  audioCodec: string
}

export interface DirectorReferenceSegment extends Segment {
  /** Stable within an analysis, and deterministic across repeated analyses. */
  id: string
  duration: number
  /** Compatibility shorthand for the segment's start boundary. */
  boundary: ReferenceBoundary
  startBoundary: ReferenceBoundary
  endBoundary: ReferenceBoundary
}

export interface DirectorReferenceTempo {
  segmentCount: number
  /** Number of scene-cut timestamps returned after timestamp de-duplication. */
  cutCount: number
  detectedCutCount: number
  detectedBoundaryCount: number
  sampledBoundaryCount: number
  averageShotDuration: number
  medianShotDuration: number
  shortestShotDuration: number
  longestShotDuration: number
  /** Scene-cut event rate in events per minute, not a musical BPM estimate. */
  cutsPerMinute: number
  cutRate: number
}

export interface DirectorReferenceResult {
  version: 1
  source: DirectorReferenceSource
  /** Actual scene-detector timestamps only; sampled long-shot boundaries are excluded. */
  cuts: number[]
  segments: DirectorReferenceSegment[]
  tempo: DirectorReferenceTempo
  notes: string[]
}

const SPLIT = {
  threshold: 0.3,
  minShot: 1.2,
  maxShot: 12,
  // This is an analysis-list safety bound, not an LLM/frame budget.
  cap: 500,
} as const

const round = (value: number, places = 3): number => {
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}

/** A scene detector can report adjacent frames for one visual transition. */
function cleanCuts(raw: number[], duration: number): number[] {
  const sorted = raw
    .filter((time) => Number.isFinite(time) && time > 0 && time < duration)
    .sort((a, b) => a - b)
  const cuts: number[] = []
  for (const time of sorted) {
    const rounded = round(time)
    // Keep one timestamp per detector event.  100 ms is below the minimum
    // useful shot length and removes frame-level duplicate select() hits.
    if (!cuts.length || rounded - cuts[cuts.length - 1]! >= 0.1) cuts.push(rounded)
  }
  return cuts
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= 0.051
}

function boundaryAt(time: number, cuts: readonly number[], duration: number): ReferenceBoundary {
  if (near(time, 0) || near(time, duration)) return 'source'
  return cuts.some((cut) => near(time, cut)) ? 'detected' : 'sampled'
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

function toSegments(planned: Segment[], cuts: readonly number[], duration: number): DirectorReferenceSegment[] {
  return planned.map((segment) => {
    const startBoundary = boundaryAt(segment.in, cuts, duration)
    const endBoundary = boundaryAt(segment.out, cuts, duration)
    return {
      id: `refshot_${String(segment.index).padStart(2, '0')}`,
      index: segment.index,
      in: segment.in,
      out: segment.out,
      duration: round(segment.out - segment.in),
      boundary: startBoundary,
      startBoundary,
      endBoundary,
    }
  })
}

function tempoOf(segments: readonly DirectorReferenceSegment[], cuts: readonly number[], duration: number): DirectorReferenceTempo {
  const durations = segments.map((segment) => segment.duration)
  // An internal boundary is the end of one segment and the start of the next;
  // count that timestamp once in tempo statistics.
  const boundaryCount = (kind: ReferenceBoundary): number => {
    const seen = new Set<number>()
    for (const segment of segments) {
      if (segment.startBoundary === kind) seen.add(round(segment.in, 2))
      if (segment.endBoundary === kind) seen.add(round(segment.out, 2))
    }
    return seen.size
  }
  const detectedBoundaryCount = boundaryCount('detected')
  const sampledBoundaryCount = boundaryCount('sampled')
  const cutRate = duration > 0 ? cuts.length / duration : 0
  return {
    segmentCount: segments.length,
    cutCount: cuts.length,
    detectedCutCount: cuts.length,
    detectedBoundaryCount,
    sampledBoundaryCount,
    averageShotDuration: round(durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : 0),
    medianShotDuration: round(median(durations)),
    shortestShotDuration: round(durations.length ? Math.min(...durations) : 0),
    longestShotDuration: round(durations.length ? Math.max(...durations) : 0),
    cutsPerMinute: round(cutRate * 60),
    cutRate: round(cutRate),
  }
}

function sourceOf(sourceName: string, info: MediaInfo): DirectorReferenceSource {
  return {
    name: sourceName,
    width: info.width,
    height: info.height,
    duration: round(info.duration),
    fps: round(info.fps),
    codec: info.codec,
    hasAudio: info.hasAudio,
    audioCodec: info.audioCodec,
  }
}

/**
 * Probe and split a video for the director workbench.
 *
 * `cuts` are detector timestamps. `segments` may additionally contain
 * `sampled` boundaries inserted by `planSegments` when a continuous shot is
 * longer than 12 seconds. Keeping these separate prevents later camera or
 * performance stages from treating a budget/sample boundary as a real edit.
 */
export async function analyzeDirectorReference(input: DirectorReferenceInput): Promise<DirectorReferenceResult> {
  if (!input.source || typeof input.source !== 'string') throw new Error('参考视频路径不能为空')
  const info = await probeMedia(input.source, input.signal)
  if (!(info.duration > 0)) throw new Error(`量不出这段视频的时长，${input.sourceName || input.source} 可能不是一段能读的视频`)

  const cuts = cleanCuts(await sceneCuts(input.source, SPLIT.threshold, input.signal), info.duration)
  const planned = planSegments(cuts, info.duration, SPLIT)
  const segments = toSegments(planned, cuts, info.duration)
  const tempo = tempoOf(segments, cuts, info.duration)
  const notes: string[] = []
  const sampled = segments.filter((segment) => segment.startBoundary === 'sampled' || segment.endBoundary === 'sampled').length
  if (!cuts.length) notes.push('场景检测没有找到切点；所有段落均来自源边界或长镜头等距补切')
  if (sampled) notes.push(`为超过 ${SPLIT.maxShot}s 的连续长镜头补了 ${tempo.sampledBoundaryCount} 个 sampled 边界；这些边界不是检测到的剪辑点`)
  if (planned.length >= SPLIT.cap) notes.push(`分析段数达到上限 ${SPLIT.cap}，相邻短段已按 planSegments 合并`)
  if (cuts.length && !sampled) notes.push('segments 的内部边界均来自场景检测；未为短镜头添加等距补切')
  notes.push('本轮仅使用 ffprobe/ffmpeg 获取媒体元数据和切点，不调用付费模型，也不生成动画或导演台场景')

  return { version: 1, source: sourceOf(input.sourceName, info), cuts, segments, tempo, notes }
}

export { SPLIT as directorReferenceSplitOptions }
