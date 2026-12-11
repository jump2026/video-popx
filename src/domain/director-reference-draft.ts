import { createHash } from 'node:crypto'
import { validateDirectorScene } from './director.ts'
import type { DirectorReferenceResult, DirectorReferenceSegment } from '../pipeline/director-reference.ts'

/**
 * Stage 7–10 bridge types.
 *
 * The reference analyser only measures a movie (metadata and shot boundaries).
 * A later detector may add camera or performance events.  This module turns
 * those already-reviewed events into a revision guarded, human-reviewable
 * command batch.  It intentionally does not persist anything and never copies
 * video bytes or local paths into a scene.
 */

export const CAMERA_EVENT_TYPES = [
  'push', 'pull', 'pan', 'tilt', 'truck', 'pedestal', 'orbit', 'follow', 'hold',
] as const
export type DirectorCameraEventType = typeof CAMERA_EVENT_TYPES[number]

export const BEAT_TYPES = ['appear', 'move', 'pose', 'turn', 'gesture', 'exit', 'hold'] as const
export type DirectorBeatType = typeof BEAT_TYPES[number]

export interface DirectorCameraEvent {
  id?: string
  type: DirectorCameraEventType
  start: number
  end: number
  confidence: number
  /** Optional signed strength.  One is the neutral/default strength. */
  amount?: number
}

export interface DirectorBeat {
  id?: string
  type: DirectorBeatType
  actorIndex?: number
  start: number
  end: number
  confidence: number
}

export interface DirectorAnalysisShot {
  shotId: string
  cameraEvents?: DirectorCameraEvent[]
  beats?: DirectorBeat[]
  warnings?: string[]
}

export interface DirectorAnalysisEnvelope {
  id: string
  filmId: string
  canvasId: string
  nodeId: string
  referenceVideoId: string
  baseRevision: number
  analysisRevision: number
  /** HTTP analysis jobs use `completed`; `ready` remains protocol-compatible. */
  status: 'queued' | 'running' | 'ready' | 'completed' | 'failed' | 'cancelled'
  shots: DirectorAnalysisShot[]
}

export interface DirectorReferenceTimeMapping {
  sourceStart?: number
  sceneStart?: number
  /** Scene seconds for each source second. */
  speed?: number
}

export interface DirectorReferenceDraftInput {
  requestId: string
  filmId: string
  canvasId: string
  nodeId: string
  referenceVideoId: string
  analysis: DirectorAnalysisEnvelope
  reference: DirectorReferenceResult
  scene: unknown
  cameraId?: string
  /** Character IDs indexed by the detector's actorIndex. */
  actorIds?: string[]
  timeMapping?: DirectorReferenceTimeMapping
}

export interface DirectorReferenceProvenance {
  kind: 'camera-event' | 'beat'
  id: string
  referenceVideoId: string
  referenceShotId: string
  sourceStart: number
  sourceEnd: number
  confidence: number
}

export interface DirectorReferenceDraft {
  version: 1
  kind: 'director-reference-draft'
  filmId: string
  canvasId: string
  nodeId: string
  requestId: string
  referenceVideoId: string
  analysisId: string
  analysisRevision: number
  baseRevision: number
  /** A user can send this batch to the existing apply_ops path after review. */
  commands: Array<Record<string, unknown>>
  provenance: DirectorReferenceProvenance[]
  warnings: string[]
  reviewRequired: boolean
}

export interface DirectorMotionCaptureSummary {
  id: string
  filmId: string
  canvasId: string
  nodeId: string
  sourceVideoId: string
  sourceShotId?: string
  actorIndex: number
  skeleton: string
  sampleRate: number
  timeMapping: { sourceStart: number; sceneStart: number; speed: number }
  retarget?: {
    targetObjectId: string
    rigMap?: Record<string, string>
    coordinateSystem: string
    unitScale: number
  }
  /** `completed` is the server task spelling; `ready` is protocol-compatible. */
  status: 'queued' | 'running' | 'ready' | 'completed' | 'failed' | 'cancelled'
  warnings?: string[]
}

export interface DirectorAnimationExportMetadata {
  version: 1
  id: string
  requestId: string
  filmId: string
  canvasId: string
  nodeId: string
  kind: 'director-json' | 'bvh' | 'glb' | 'gltf'
  sourceRevision: number
  motionCaptureIds: string[]
  retargets: Array<{
    motionCaptureId: string
    targetObjectId: string
    rigMap?: Record<string, string>
    coordinateSystem: string
    unitScale: number
  }>
  frameRate: number
  timecodeStart: string
  coordinateSystem: string
  unit: string
  status: 'planned'
  artifactId?: string
  validation: { sceneRevision: number; motionCaptureCount: number; warningCount: number }
  warnings: string[]
}

export interface DirectorCanvasPipelinePlan {
  version: 1
  kind: 'director-canvas-pipeline'
  requestId: string
  filmId: string
  canvasId: string
  nodeId: string
  sceneId: string | null
  baseRevision: number
  referenceVideoId: string
  analysisId?: string
  intent: string
  steps: Array<{
    id: 'analyze-reference' | 'extract-performance' | 'retarget-motion' | 'preview' | 'export-animation'
    /** Stable task identity for retries after a browser/server disconnect. */
    taskId: string
    status: 'pending'
  }>
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const round = (value: number, places = 3): number => {
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}
const clone = <T>(value: T): T => structuredClone(value)

function stableId(prefix: string, ...parts: unknown[]): string {
  const digest = createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24)
  return `${prefix}_${digest}`
}

function fail(message: string): never {
  throw new Error(`导演台参考转换：${message}`)
}

function requireId(name: string, value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value)) fail(`${name}无效`)
  return value
}

function requireRequestId(value: unknown): string {
  if (typeof value !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(value)) fail('requestId无效')
  return value
}

function requireRevision(name: string, value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) fail(`${name}无效`)
  return value as number
}

function requireConfidence(value: unknown): number {
  if (!finite(value) || value < 0 || value > 1) fail('置信度必须在 0–1 之间')
  return value
}

function requireRange(name: string, start: unknown, end: unknown, max: number): [number, number] {
  if (!finite(start) || !finite(end) || start < 0 || end > max || end <= start) fail(`${name}时间范围无效`)
  return [round(start), round(end)]
}

function segmentMap(reference: DirectorReferenceResult): Map<string, DirectorReferenceSegment> {
  if (!reference || reference.version !== 1 || !reference.source || !finite(reference.source.duration) || reference.source.duration <= 0) fail('参考分析结果无效')
  if (!Array.isArray(reference.segments) || reference.segments.length > 500) fail('参考镜头列表无效')
  const map = new Map<string, DirectorReferenceSegment>()
  for (const segment of reference.segments) {
    if (!segment || typeof segment.id !== 'string' || map.has(segment.id)) fail('参考镜头 ID 无效或重复')
    requireId('参考镜头 ID', segment.id)
    if (!finite(segment.in) || !finite(segment.out) || segment.in < 0 || segment.out > reference.source.duration || segment.out <= segment.in) fail('参考镜头时间范围无效')
    map.set(segment.id, segment)
  }
  return map
}

function vector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === 3 && value.every(finite)
}

function add(a: number[], b: number[]): number[] { return a.map((value, i) => round(value + b[i]!)) }
function subtract(a: number[], b: number[]): number[] { return a.map((value, i) => value - b[i]!) }
function scale(a: number[], amount: number): number[] { return a.map(value => round(value * amount)) }
function length(a: number[]): number { return Math.hypot(...a) }
function unit(a: number[], fallback: number[]): number[] {
  const size = length(a)
  return size > 1e-6 ? scale(a, 1 / size) : fallback
}
function cross(a: number[], b: number[]): number[] {
  return [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!]
}

interface CameraState { position: number[]; rotation: number[]; scale: number[]; target: number[]; fov: number }

function cameraState(camera: any): CameraState {
  if (!camera || !vector(camera.position) || !vector(camera.rotation) || !vector(camera.scale) || !vector(camera.target) || !finite(camera.fov)) fail('导演台机位参数无效')
  return { position: clone(camera.position), rotation: clone(camera.rotation), scale: clone(camera.scale), target: clone(camera.target), fov: camera.fov }
}

/** Apply a small, editable camera move.  The event itself remains in provenance. */
function applyCameraEvent(state: CameraState, event: DirectorCameraEvent): CameraState {
  const next = clone(state)
  const amount = Math.max(-2, Math.min(2, event.amount ?? 1))
  const forward = unit(subtract(state.target, state.position), [0, 0, -1])
  const right = unit(cross(forward, [0, 1, 0]), [1, 0, 0])
  const up = unit(cross(right, forward), [0, 1, 0])
  const distance = Math.max(0.25, length(subtract(state.target, state.position)))
  const move = (direction: number[], factor: number) => {
    const delta = scale(direction, factor * amount)
    next.position = add(next.position, delta)
    next.target = add(next.target, delta)
  }
  switch (event.type) {
    case 'push': move(forward, distance * 0.2); break
    case 'pull': move(forward, -distance * 0.2); break
    case 'pan': next.target = add(next.target, scale(right, distance * 0.25)); break
    case 'tilt': next.target = add(next.target, scale(up, distance * 0.2)); break
    case 'truck': move(right, distance * 0.2); break
    case 'pedestal': move(up, distance * 0.2); break
    case 'orbit': {
      const offset = subtract(state.position, state.target)
      const radians = (Math.PI / 12) * amount
      const x = offset[0]! * Math.cos(radians) - offset[2]! * Math.sin(radians)
      const z = offset[0]! * Math.sin(radians) + offset[2]! * Math.cos(radians)
      next.position = add(state.target, [x, offset[1]!, z])
      break
    }
    // A follow shot needs a tracked actor path, which this geometry-only
    // bridge cannot infer.  Keep the event for review instead of fabricating a
    // focal-length change.
    case 'follow': break
    case 'hold': break
  }
  return next
}

function cameraKey(id: string, time: number, state: CameraState) {
  return {
    id,
    time: round(time),
    position: clone(state.position),
    rotation: clone(state.rotation),
    scale: clone(state.scale),
    target: clone(state.target),
    fov: state.fov,
    channels: ['position', 'target', 'fov'],
  }
}

function mappingOf(input: DirectorReferenceDraftInput, sourceDuration: number, sceneDuration: number) {
  const sourceStart = input.timeMapping?.sourceStart ?? 0
  const sceneStart = input.timeMapping?.sceneStart ?? 0
  const speed = input.timeMapping?.speed ?? sceneDuration / sourceDuration
  if (!finite(sourceStart) || sourceStart < 0 || sourceStart > sourceDuration || !finite(sceneStart) || sceneStart < 0 || sceneStart > sceneDuration || !finite(speed) || speed <= 0 || speed > 100) fail('时间映射无效')
  return { sourceStart, sceneStart, speed, map: (source: number) => round(sceneStart + (source - sourceStart) * speed) }
}

function validateEvent(type: unknown, allowed: readonly string[], label: string): asserts type is string {
  if (typeof type !== 'string' || !allowed.includes(type)) fail(`${label}类型无效`)
}

function eventToken(event: DirectorCameraEvent | DirectorBeat, index: number): string | number {
  return typeof event.id === 'string' && event.id ? event.id : index
}

/**
 * Convert a completed (or protocol-ready) reference analysis plus extracted events into a
 * stable command draft.  It is safe to call repeatedly: IDs derive from the
 * analysis ID and source event, and the returned batch always carries the
 * scene revision it was based on.
 */
export function buildDirectorReferenceDraft(input: DirectorReferenceDraftInput): DirectorReferenceDraft {
  const requestId = requireRequestId(input.requestId)
  const filmId = requireId('filmId', input.filmId)
  const canvasId = requireId('canvasId', input.canvasId)
  const nodeId = requireId('nodeId', input.nodeId)
  const referenceVideoId = requireId('referenceVideoId', input.referenceVideoId)
  const analysisId = requireId('analysisId', input.analysis?.id)
  if (!input.analysis || !['ready', 'completed'].includes(input.analysis.status)) fail('分析尚未完成，不能生成导演台草稿')
  if (input.analysis.filmId !== filmId || input.analysis.canvasId !== canvasId || input.analysis.nodeId !== nodeId || input.analysis.referenceVideoId !== referenceVideoId) fail('分析结果不属于当前工程')
  requireRevision('analysisRevision', input.analysis.analysisRevision)
  const scene: any = clone(input.scene)
  validateDirectorScene(scene)
  const baseRevision = requireRevision('baseRevision', scene.revision)
  if (requireRevision('analysis.baseRevision', input.analysis.baseRevision) !== baseRevision) fail('分析基于旧的导演台修订，请重新分析')
  const segments = segmentMap(input.reference)
  const mapping = mappingOf(input, input.reference.source.duration, scene.duration)
  const camera = (Array.isArray(scene.objects) ? scene.objects : []).find((o: any) => o.kind === 'camera' && (!input.cameraId || o.id === input.cameraId))
  if (input.cameraId && (!camera || camera.kind !== 'camera')) fail('指定机位不存在')
  let cameraStateValue = camera ? cameraState(camera) : null
  const commands: Array<Record<string, unknown>> = []
  const provenance: DirectorReferenceProvenance[] = []
  const warnings = ['相机事件转换为小幅可编辑机位变化；请在导演台复核后应用。']
  const warningsForFollow: string[] = []
  const eventRows: Array<{ shot: DirectorAnalysisShot; segment: DirectorReferenceSegment; kind: 'camera-event' | 'beat'; event: DirectorCameraEvent | DirectorBeat; index: number }> = []
  if (!Array.isArray(input.analysis.shots) || input.analysis.shots.length > 500) fail('分析镜头列表无效')
  for (const shot of input.analysis.shots) {
    if (!shot || typeof shot !== 'object' || Array.isArray(shot)) fail('分析镜头项无效')
    requireId('分析参考镜头 ID', shot.shotId)
    const segment = segments.get(shot?.shotId)
    if (!segment) fail(`分析引用了不存在的参考镜头：${String(shot?.shotId)}`)
    if (shot.cameraEvents !== undefined && !Array.isArray(shot.cameraEvents)) fail('运镜事件列表无效')
    if (shot.beats !== undefined && !Array.isArray(shot.beats)) fail('表演节拍列表无效')
    for (const [index, event] of (Array.isArray(shot.cameraEvents) ? shot.cameraEvents : []).entries()) {
      if (!event || typeof event !== 'object' || Array.isArray(event)) fail('运镜事件无效')
      validateEvent(event?.type, CAMERA_EVENT_TYPES, '运镜事件')
      const [start, end] = requireRange('运镜事件', event?.start, event?.end, input.reference.source.duration)
      if (start < segment.in - .051 || end > segment.out + .051) fail('运镜事件必须落在来源镜头内')
      requireConfidence(event?.confidence)
      if (event.amount !== undefined && (!finite(event.amount) || Math.abs(event.amount) > 2)) fail('运镜强度无效')
      if (event.type === 'follow') warningsForFollow.push(`${shot.shotId} 的 follow 需要绑定角色轨道，当前仅保留审阅来源。`)
      eventRows.push({ shot, segment, kind: 'camera-event', event: { ...event, start, end }, index })
    }
    for (const [index, event] of (Array.isArray(shot.beats) ? shot.beats : []).entries()) {
      if (!event || typeof event !== 'object' || Array.isArray(event)) fail('表演节拍无效')
      validateEvent(event?.type, BEAT_TYPES, '表演节拍')
      const [start, end] = requireRange('表演节拍', event?.start, event?.end, input.reference.source.duration)
      if (start < segment.in - .051 || end > segment.out + .051) fail('表演节拍必须落在来源镜头内')
      requireConfidence(event?.confidence)
      if (event.actorIndex !== undefined && (!Number.isSafeInteger(event.actorIndex) || event.actorIndex < 0)) fail('角色索引无效')
      eventRows.push({ shot, segment, kind: 'beat', event: { ...event, start, end }, index })
    }
  }
  if (eventRows.length > 100) fail('分析事件过多，请按镜头分批复核')
  const cameraRows = eventRows.filter(row => row.kind === 'camera-event').sort((a, b) => Number(a.event.start) - Number(b.event.start) || a.index - b.index)
  if (cameraRows.length && !cameraStateValue) warnings.push('当前工程没有可用机位；运镜事件保留在审阅来源中，未生成机位命令。')
  if (cameraRows.length && cameraStateValue) {
    const firstTime = mapping.map(0)
    if (firstTime >= 0 && firstTime <= scene.duration) commands.push({ type: 'addKeyframe', target: camera.id, keyframe: cameraKey(stableId('refcamkey', analysisId, camera.id, 'base'), firstTime, cameraStateValue) })
    let previousEnd = -Infinity
    for (const row of cameraRows) {
      const event = row.event as DirectorCameraEvent
      const start = mapping.map(event.start), end = mapping.map(event.end)
      if (start < 0 || end > scene.duration || end <= start) fail('运镜事件映射后超出导演台时长')
      if (start < previousEnd) warnings.push(`参考镜头 ${row.shot.shotId} 的运镜事件有重叠，已按来源顺序串行生成。`)
      previousEnd = Math.max(previousEnd, end)
      cameraStateValue = applyCameraEvent(cameraStateValue, event)
      const keyframe = cameraKey(stableId('refcamkey', analysisId, row.shot.shotId, eventToken(event, row.index), 'end'), end, cameraStateValue)
      commands.push({ type: 'addKeyframe', target: camera.id, keyframe })
      provenance.push({ kind: 'camera-event', id: stableId('refcam', analysisId, row.shot.shotId, eventToken(event, row.index)), referenceVideoId, referenceShotId: row.shot.shotId, sourceStart: event.start, sourceEnd: event.end, confidence: event.confidence })
    }
  } else {
    for (const row of cameraRows) {
      const event = row.event as DirectorCameraEvent
      provenance.push({ kind: 'camera-event', id: stableId('refcam', analysisId, row.shot.shotId, eventToken(event, row.index)), referenceVideoId, referenceShotId: row.shot.shotId, sourceStart: event.start, sourceEnd: event.end, confidence: event.confidence })
    }
  }
  const characters = (Array.isArray(scene.objects) ? scene.objects : []).filter((o: any) => o.kind === 'character')
  if (input.actorIds !== undefined) {
    if (!Array.isArray(input.actorIds) || input.actorIds.length > 200 || input.actorIds.some(actorId => typeof actorId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(actorId))) fail('角色映射无效')
  }
  const mappedClips = new Map<string, Array<[number, number]>>()
  for (const row of eventRows.filter(row => row.kind === 'beat')) {
    const beat = row.event as DirectorBeat
    const actor = beat.actorIndex === undefined ? (characters.length === 1 ? characters[0] : undefined) : input.actorIds?.[beat.actorIndex]
    const target = actor ? characters.find((candidate: any) => candidate.id === actor.id || candidate.id === actor) : undefined
    const start = mapping.map(beat.start), end = mapping.map(beat.end)
    if (start < 0 || end > scene.duration || end <= start) fail('表演节拍映射后超出导演台时长')
    provenance.push({ kind: 'beat', id: stableId('refbeat', analysisId, row.shot.shotId, eventToken(beat, row.index)), referenceVideoId, referenceShotId: row.shot.shotId, sourceStart: beat.start, sourceEnd: beat.end, confidence: beat.confidence })
    if (!target) {
      warnings.push(`表演节拍 ${row.shot.shotId} 未绑定到角色，只保留审阅来源。`)
      continue
    }
    const motion = beat.type === 'move' ? 'walk' : beat.type === 'gesture' ? 'wave' : undefined
    if (!motion) {
      warnings.push(`表演节拍 ${beat.type} 暂无统一动作片段映射，保留审阅来源。`)
      continue
    }
    const intervals: Array<[number, number]> = mappedClips.get(target.id) ?? (Array.isArray(target.motionClips)
      ? target.motionClips.filter((clip: any) => finite(clip?.start) && finite(clip?.end) && clip.end > clip.start).map((clip: any) => [clip.start, clip.end] as [number, number])
      : [])
    if (intervals.some(([oldStart, oldEnd]) => start < oldEnd && oldStart < end)) {
      warnings.push(`角色 ${target.name || target.id} 的动作片段重叠，已跳过 ${row.shot.shotId} 的 ${beat.type}。`)
      continue
    }
    intervals.push([start, end]); mappedClips.set(target.id, intervals)
    commands.push({ type: 'addMotionClip', target: target.id, clip: { id: stableId('refmotion', analysisId, row.shot.shotId, eventToken(beat, row.index)), motion, start, end, speed: 1 } })
  }
  for (const shot of input.analysis.shots) for (const warning of Array.isArray(shot.warnings) ? shot.warnings : []) if (typeof warning === 'string' && warning.length <= 500) warnings.push(`${shot.shotId}：${warning}`)
  warnings.push(...warningsForFollow)
  if (commands.length > 100) fail('转换命令超过导演台单批 100 条上限，请按镜头分批复核')
  if (!commands.length) warnings.push('没有可直接转成导演台命令的事件；请先补充机位或角色映射。')
  const reviewRequired = true
  return { version: 1, kind: 'director-reference-draft', filmId, canvasId, nodeId, requestId, referenceVideoId, analysisId, analysisRevision: input.analysis.analysisRevision, baseRevision, commands, provenance, warnings: [...new Set(warnings)], reviewRequired }
}

function captureSummary(input: DirectorMotionCaptureSummary, context: { filmId: string; canvasId: string; nodeId: string; scene: any }): DirectorMotionCaptureSummary {
  requireId('动作捕捉 ID', input.id); requireId('sourceVideoId', input.sourceVideoId)
  if (input.sourceShotId !== undefined) requireId('sourceShotId', input.sourceShotId)
  if (input.filmId !== context.filmId || input.canvasId !== context.canvasId || input.nodeId !== context.nodeId) fail('动作捕捉不属于当前工程')
  if (!['ready', 'completed'].includes(input.status)) fail(`动作捕捉 ${input.id} 尚未完成`)
  if (typeof input.skeleton !== 'string' || !input.skeleton || input.skeleton.length > 80 || !Number.isSafeInteger(input.actorIndex) || input.actorIndex < 0 || !finite(input.sampleRate) || input.sampleRate <= 0 || input.sampleRate > 240) fail('动作捕捉采样参数无效')
  const map = input.timeMapping
  if (!map || !finite(map.sourceStart) || map.sourceStart < 0 || !finite(map.sceneStart) || map.sceneStart < 0 || !finite(map.speed) || map.speed <= 0 || map.speed > 100) fail('动作捕捉时间映射无效')
  if (input.retarget) {
    requireId('动作目标对象 ID', input.retarget.targetObjectId)
    const object = context.scene.objects.find((candidate: any) => candidate.id === input.retarget!.targetObjectId)
    if (!object || object.kind !== 'character') fail('动作捕捉目标必须是当前场景角色')
    if (typeof input.retarget.coordinateSystem !== 'string' || !input.retarget.coordinateSystem || input.retarget.coordinateSystem.length > 80 || !finite(input.retarget.unitScale) || input.retarget.unitScale <= 0 || input.retarget.unitScale > 100) fail('动作捕捉比例或坐标系无效')
    if (input.retarget.rigMap !== undefined && (!input.retarget.rigMap || typeof input.retarget.rigMap !== 'object' || Array.isArray(input.retarget.rigMap) || Object.keys(input.retarget.rigMap).length > 64 || Object.entries(input.retarget.rigMap).some(([key, value]) => !key || key.length > 128 || typeof value !== 'string' || !value || value.length > 128))) fail('骨骼映射无效')
  }
  return clone(input)
}

/** Create project-scoped metadata for a future BVH/GLB task; no file is published. */
export function buildDirectorAnimationExportMetadata(input: {
  requestId: string
  filmId: string
  canvasId: string
  nodeId: string
  scene: unknown
  kind: DirectorAnimationExportMetadata['kind']
  motionCaptures?: DirectorMotionCaptureSummary[]
  frameRate?: number
  timecodeStart?: string
  coordinateSystem?: string
  unit?: string
  artifactId?: string
}): DirectorAnimationExportMetadata {
  const requestId = requireRequestId(input.requestId)
  const filmId = requireId('filmId', input.filmId), canvasId = requireId('canvasId', input.canvasId), nodeId = requireId('nodeId', input.nodeId)
  const scene: any = clone(input.scene); validateDirectorScene(scene)
  const sourceRevision = requireRevision('sourceRevision', scene.revision)
  if (!['director-json', 'bvh', 'glb', 'gltf'].includes(input.kind)) fail('导出格式无效')
  const frameRate = input.frameRate ?? 30
  if (!finite(frameRate) || frameRate < 1 || frameRate > 120) fail('导出帧率无效')
  const timecodeStart = input.timecodeStart ?? '00:00:00:00'
  if (typeof timecodeStart !== 'string' || !/^\d{2}:\d{2}:\d{2}:\d{2}$/.test(timecodeStart)) fail('时间码无效')
  const coordinateSystem = input.coordinateSystem ?? 'director-y-up', unit = input.unit ?? 'meter'
  if (typeof coordinateSystem !== 'string' || !coordinateSystem || coordinateSystem.length > 80 || typeof unit !== 'string' || !unit || unit.length > 32) fail('导出坐标或单位无效')
  if (input.motionCaptures !== undefined && (!Array.isArray(input.motionCaptures) || input.motionCaptures.length > 200)) fail('动作捕捉列表无效')
  const captures = (input.motionCaptures ?? []).map(capture => captureSummary(capture, { filmId, canvasId, nodeId, scene }))
  if (new Set(captures.map(capture => capture.id)).size !== captures.length) fail('动作捕捉 ID 重复')
  const warnings = captures.flatMap(capture => Array.isArray(capture.warnings) ? capture.warnings.filter(warning => typeof warning === 'string' && warning.length <= 500) : [])
  if (input.kind !== 'director-json' && !captures.length) warnings.push('BVH/GLB 导出尚未绑定动作捕捉来源；这里只生成待执行元数据。')
  if (input.artifactId !== undefined) requireId('artifactId', input.artifactId)
  return {
    version: 1,
    id: stableId('export', filmId, canvasId, nodeId, requestId, sourceRevision, input.kind),
    requestId, filmId, canvasId, nodeId, kind: input.kind, sourceRevision,
    motionCaptureIds: captures.map(capture => capture.id),
    retargets: captures.flatMap(capture => capture.retarget ? [{ motionCaptureId: capture.id, targetObjectId: capture.retarget.targetObjectId, ...(capture.retarget.rigMap ? { rigMap: clone(capture.retarget.rigMap) } : {}), coordinateSystem: capture.retarget.coordinateSystem, unitScale: capture.retarget.unitScale }] : []),
    frameRate, timecodeStart, coordinateSystem, unit,
    status: 'planned', ...(input.artifactId ? { artifactId: input.artifactId } : {}), warnings: [...new Set(warnings)],
    validation: { sceneRevision: sourceRevision, motionCaptureCount: captures.length, warningCount: new Set(warnings).size },
  }
}

/** The stage-10 canvas entry point can hand this plan to a task runner later. */
export function planDirectorCanvasPipeline(input: {
  requestId: string
  filmId: string
  canvasId: string
  nodeId: string
  scene: unknown
  referenceVideoId: string
  analysisId?: string
  intent: string
}): DirectorCanvasPipelinePlan {
  const requestId = requireRequestId(input.requestId), filmId = requireId('filmId', input.filmId), canvasId = requireId('canvasId', input.canvasId), nodeId = requireId('nodeId', input.nodeId), referenceVideoId = requireId('referenceVideoId', input.referenceVideoId)
  if (typeof input.intent !== 'string' || !input.intent.trim() || input.intent.length > 2000) fail('画布 AI 意图无效')
  const scene: any = clone(input.scene); validateDirectorScene(scene)
  const baseRevision = requireRevision('baseRevision', scene.revision)
  if (input.analysisId !== undefined) requireId('analysisId', input.analysisId)
  return {
    version: 1, kind: 'director-canvas-pipeline', requestId, filmId, canvasId, nodeId,
    sceneId: typeof scene.sceneId === 'string' ? scene.sceneId : null, baseRevision, referenceVideoId,
    ...(input.analysisId ? { analysisId: input.analysisId } : {}), intent: input.intent.trim(),
    steps: (['analyze-reference', 'extract-performance', 'retarget-motion', 'preview', 'export-animation'] as const).map(id => ({ id, taskId: stableId('task', requestId, id), status: 'pending' as const })),
  }
}
