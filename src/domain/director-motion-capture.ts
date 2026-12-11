import { createHash, randomUUID } from 'node:crypto'
import { db } from '../db/index.ts'
import {
  directorReferences,
  type DirectorReferenceAnalysis,
  type DirectorReferenceSelection,
  type DirectorReferenceVideo,
} from './director-reference.ts'

/**
 * Durable Stage 8 boundary.
 *
 * The browser owns pose inference (see director-mocap.js).  This module only
 * stores and validates the sparse frames it sends back.  Keeping this seam
 * server-side means a page reload can resume a capture without exposing the
 * source file or putting an unbounded array in a director scene.
 */
export type DirectorMotionCaptureStatus =
  | 'queued'
  | 'running'
  | 'streaming'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface MotionLandmark {
  x: number
  y: number
  z: number
  visibility: number
}

export interface MotionActorFrame {
  actorIndex: number
  landmarks: MotionLandmark[]
  worldLandmarks: MotionLandmark[]
  [key: string]: unknown
}

export interface MotionFrame {
  time: number
  actors: MotionActorFrame[]
  [key: string]: unknown
}

export interface DirectorMotionCaptureResult {
  version: 1
  kind: 'director-motion-capture'
  id: string
  filmId: string
  canvasId: string
  nodeId: string
  selectionId: string
  referenceVideoId: string
  analysisId: string
  baseRevision: number
  sourceHash: string
  segments: Array<{ id: string; in: number; out: number }>
  sampleRate: 5 | 10 | 15
  numActors: 1 | 2
  status: 'completed'
  frames: MotionFrame[]
  metadata: {
    frameCount: number
    actorSamples: number
    duration: number
    firstTime: number | null
    lastTime: number | null
  }
  warnings: string[]
}

export interface DirectorMotionCaptureTask {
  id: string
  filmId: string
  canvasId: string
  nodeId: string
  referenceVideoId: string
  selectionId: string
  analysisId: string
  requestId: string
  segmentIds: string[]
  baseRevision: number
  sourceHash: string
  numActors: 1 | 2
  sampleRate: 5 | 10 | 15
  options: Record<string, unknown>
  status: DirectorMotionCaptureStatus
  cursor: number
  frames: MotionFrame[]
  result: DirectorMotionCaptureResult | null
  error: string | null
  createdAt: number
  updatedAt: number
}

type MotionTaskRow = {
  id: string
  referenceVideoId: string
  selectionId: string
  analysisId: string
  filmId: string
  canvasId: string
  nodeId: string
  ownerSub: string
  requestId: string
  requestHash: string
  segmentIds: string
  baseRevision: number | null
  sourceHash: string
  numActors: number
  sampleRate: number
  options: string
  status: string
  cursor: number
  frames: string
  result: string
  error: string | null
  createdAt: number
  updatedAt: number
}

type CaptureRequestRow = {
  taskId: string
  ownerSub: string
  requestId: string
  kind: string
  cursor: number
  frameCount: number
  payloadHash: string
  createdAt: number
}

const MAX_SECONDS = 60
export const DIRECTOR_MOTION_CAPTURE_LIMITS = {
  maxSeconds: MAX_SECONDS,
  maxFrames: 900,
  maxActors: 2,
  maxChunkFrames: 180,
  maxOptionsBytes: 8_000,
} as const

const parse = <T>(raw: string, fallback: T): T => {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const int = (value: unknown): value is number => Number.isSafeInteger(value)
const statusOf = (value: string): DirectorMotionCaptureStatus =>
  value === 'queued' || value === 'running' || value === 'streaming' || value === 'completed' || value === 'failed' || value === 'cancelled'
    ? value
    : 'failed'

const sampleRateOf = (value: number): 5 | 10 | 15 | null => value === 5 || value === 10 || value === 15 ? value : null
const actorCountOf = (value: number): 1 | 2 | null => value === 1 || value === 2 ? value : null

const clone = <T>(value: T): T => structuredClone(value)

function taskOf(row: MotionTaskRow): DirectorMotionCaptureTask {
  const frames = parse<MotionFrame[]>(row.frames, [])
  return {
    id: row.id,
    filmId: row.filmId,
    canvasId: row.canvasId,
    nodeId: row.nodeId,
    referenceVideoId: row.referenceVideoId,
    selectionId: row.selectionId,
    analysisId: row.analysisId,
    requestId: row.requestId,
    segmentIds: parse<string[]>(row.segmentIds, []),
    baseRevision: row.baseRevision ?? 0,
    sourceHash: row.sourceHash,
    numActors: actorCountOf(row.numActors) ?? 1,
    sampleRate: sampleRateOf(row.sampleRate) ?? 15,
    options: parse<Record<string, unknown>>(row.options, {}),
    status: statusOf(row.status),
    cursor: Number.isSafeInteger(row.cursor) ? row.cursor : frames.length,
    frames,
    result: row.status === 'completed' ? parse<DirectorMotionCaptureResult | null>(row.result, null) : null,
    error: row.error,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

const privateRow = (id: string, ownerSub: string): MotionTaskRow | null =>
  (db.prepare('SELECT * FROM director_motion_capture_tasks WHERE id=? AND ownerSub=?').get(id, ownerSub) as MotionTaskRow | undefined) ?? null

const requestRow = (requestId: string, ownerSub: string): CaptureRequestRow | null =>
  (db.prepare('SELECT * FROM director_motion_capture_requests WHERE requestId=? AND ownerSub=?').get(requestId, ownerSub) as CaptureRequestRow | undefined) ?? null

const allJson = (value: unknown): string => {
  try { return JSON.stringify(value) } catch { throw new Error('动作捕捉数据无法序列化') }
}

const payloadHash = (value: unknown): string => createHash('sha256').update(allJson(value)).digest('hex')

function sourceContext(selectionId: string, ownerSub: string): {
  selection: DirectorReferenceSelection
  analysis: DirectorReferenceAnalysis
  video: DirectorReferenceVideo & { sourcePath: string; sourceSnapshotPath?: string }
} {
  const source = directorReferences.extractionInput(selectionId, ownerSub)
  if (!source) throw new Error('参考片段选择不存在')
  if (!source.selection.referenceVideoId || source.selection.referenceVideoId !== source.video.id) throw new Error('参考选择归属不一致')
  if (source.selection.analysisId !== source.analysis.id || source.analysis.referenceVideoId !== source.video.id) throw new Error('参考选择分析不一致')
  if (source.analysis.status !== 'completed' || !source.analysis.result) throw new Error('参考分析尚未完成')
  if (source.video.sourceHash !== source.selection.sourceHash) throw new Error('参考视频已变化，请重新选择片段')
  return source
}

function selectedSegments(analysis: DirectorReferenceAnalysis, ids: string[]): Array<{ id: string; in: number; out: number }> {
  const segments = analysis.result?.segments
  if (!Array.isArray(segments)) throw new Error('参考分析结果不可用，请重新分析')
  const byId = new Map(segments.map(segment => [segment.id, segment]))
  const selected: Array<{ id: string; in: number; out: number }> = []
  for (const id of ids) {
    const segment = byId.get(id)
    if (!segment || !finite(segment.in) || !finite(segment.out) || segment.in < 0 || segment.out <= segment.in) throw new Error('已保存的参考片段已失效，请重新选择')
    selected.push({ id: segment.id, in: segment.in, out: segment.out })
  }
  if (!selected.length) throw new Error('至少选择一个参考片段')
  const duration = selected.reduce((sum, segment) => sum + (segment.out - segment.in), 0)
  if (duration > MAX_SECONDS + 1e-6) throw new Error(`动作捕捉片段总时长不能超过 ${MAX_SECONDS} 秒`)
  return selected
}

function validateOptions(value: unknown): Record<string, unknown> {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('动作捕捉选项无效')
  const raw = allJson(value)
  if (Buffer.byteLength(raw) > DIRECTOR_MOTION_CAPTURE_LIMITS.maxOptionsBytes) throw new Error('动作捕捉选项过大')
  return clone(value as Record<string, unknown>)
}

function validateLandmarks(value: unknown, label: string, normalized: boolean): MotionLandmark[] {
  if (!Array.isArray(value) || value.length !== 33) throw new Error(`${label}必须包含 33 个关键点`)
  return value.map((point, index) => {
    if (!point || typeof point !== 'object' || Array.isArray(point)) throw new Error(`${label}[${index}]无效`)
    const p = point as Record<string, unknown>
    if (!finite(p.x) || !finite(p.y) || !finite(p.z) || !finite(p.visibility)) throw new Error(`${label}[${index}]坐标无效`)
    if ((p.visibility as number) < 0 || (p.visibility as number) > 1) throw new Error(`${label}[${index}]可见度无效`)
    if (normalized && ((p.x as number) < 0 || (p.x as number) > 1 || (p.y as number) < 0 || (p.y as number) > 1 || (p.z as number) < -10 || (p.z as number) > 10)) throw new Error(`${label}[${index}]归一化坐标无效`)
    if (!normalized && (Math.abs(p.x as number) > 10000 || Math.abs(p.y as number) > 10000 || Math.abs(p.z as number) > 10000)) throw new Error(`${label}[${index}]世界坐标无效`)
    return {
      x: p.x as number,
      y: p.y as number,
      z: p.z as number,
      visibility: p.visibility as number,
    }
  })
}

/** Validate and clone one browser frame. Extra capture metadata is retained. */
export function validateMotionFrame(value: unknown, numActors: 1 | 2, maxTime = MAX_SECONDS): MotionFrame {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('动作帧无效')
  const raw = value as Record<string, unknown>
  if (!finite(raw.time) || (raw.time as number) < 0 || (raw.time as number) > maxTime + 1e-6) throw new Error('动作帧时间无效')
  if (!Array.isArray(raw.actors) || !raw.actors.length || raw.actors.length > numActors) throw new Error('动作帧人物数量无效')
  const actors: MotionActorFrame[] = []
  const seen = new Set<number>()
  for (const actor of raw.actors) {
    if (!actor || typeof actor !== 'object' || Array.isArray(actor)) throw new Error('动作帧人物无效')
    const a = actor as Record<string, unknown>
    if (!int(a.actorIndex) || (a.actorIndex as number) < 0 || (a.actorIndex as number) >= numActors || seen.has(a.actorIndex as number)) throw new Error('动作帧人物编号无效')
    seen.add(a.actorIndex as number)
    const landmarks = validateLandmarks(a.landmarks, 'landmarks', true)
    const worldLandmarks = validateLandmarks(a.worldLandmarks, 'worldLandmarks', false)
    const clean = clone(a) as MotionActorFrame
    clean.actorIndex = a.actorIndex as number
    if (landmarks) clean.landmarks = landmarks
    if (worldLandmarks) clean.worldLandmarks = worldLandmarks
    actors.push(clean)
  }
  const frame = clone(raw) as MotionFrame
  frame.time = raw.time as number
  frame.actors = actors
  return frame
}

function validateFrameChunk(frames: unknown, numActors: 1 | 2, segments?: readonly { id: string; in: number; out: number }[]): MotionFrame[] {
  if (!Array.isArray(frames)) throw new Error('动作帧列表无效')
  if (frames.length > DIRECTOR_MOTION_CAPTURE_LIMITS.maxChunkFrames) throw new Error(`单次最多上传 ${DIRECTOR_MOTION_CAPTURE_LIMITS.maxChunkFrames} 帧`)
  const maxTime = segments?.length ? Math.max(MAX_SECONDS, ...segments.map(segment => segment.out)) : MAX_SECONDS
  const result = frames.map(frame => validateMotionFrame(frame, numActors, maxTime))
  if (segments?.length && result.some(frame => !segments.some(segment => frame.time >= segment.in - 1e-4 && frame.time <= segment.out + 1e-4))) throw new Error('动作帧不在已选片段内')
  for (let i = 1; i < result.length; i++) if (result[i]!.time <= result[i - 1]!.time) throw new Error('动作帧时间必须递增')
  const bytes = Buffer.byteLength(allJson(result))
  if (bytes > 12 * 1024 * 1024) throw new Error('动作帧分块过大')
  return result
}

function resultOf(task: DirectorMotionCaptureTask, warnings: string[] = []): DirectorMotionCaptureResult {
  const frames = clone(task.frames)
  const actorSamples = frames.reduce((sum, frame) => sum + frame.actors.length, 0)
  const firstTime = frames.length ? frames[0]!.time : null
  const lastTime = frames.length ? frames[frames.length - 1]!.time : null
  return {
    version: 1,
    kind: 'director-motion-capture',
    id: task.id,
    filmId: task.filmId,
    canvasId: task.canvasId,
    nodeId: task.nodeId,
    selectionId: task.selectionId,
    referenceVideoId: task.referenceVideoId,
    analysisId: task.analysisId,
    baseRevision: task.baseRevision,
    sourceHash: task.sourceHash,
    segments: [],
    sampleRate: task.sampleRate,
    numActors: task.numActors,
    status: 'completed',
    frames,
    metadata: {
      frameCount: frames.length,
      actorSamples,
      duration: firstTime === null || lastTime === null ? 0 : Math.max(0, lastTime - firstTime),
      firstTime,
      lastTime,
    },
    warnings: [...new Set(warnings)],
  }
}

function segmentsForTask(task: DirectorMotionCaptureTask, ownerSub: string): Array<{ id: string; in: number; out: number }> {
  const source = sourceContext(task.selectionId, ownerSub)
  if (source.video.id !== task.referenceVideoId || source.analysis.id !== task.analysisId || source.video.sourceHash !== task.sourceHash) throw new Error('参考视频或分析来源已变化，请重新捕捉')
  return selectedSegments(source.analysis, task.segmentIds)
}

function requestConflict(existing: CaptureRequestRow, input: { taskId: string; kind: string; cursor: number; payloadHash: string }): boolean {
  return existing.taskId !== input.taskId || existing.kind !== input.kind || existing.cursor !== input.cursor || existing.payloadHash !== input.payloadHash
}

export const directorMotionCaptures = {
  get(id: string, ownerSub: string): DirectorMotionCaptureTask | null {
    const row = privateRow(id, ownerSub)
    return row ? taskOf(row) : null
  },

  findRequest(requestId: string, ownerSub: string): DirectorMotionCaptureTask | null {
    const task = (db.prepare('SELECT * FROM director_motion_capture_tasks WHERE ownerSub=? AND requestId=?').get(ownerSub, requestId) as MotionTaskRow | undefined)
    if (task) return taskOf(task)
    const request = requestRow(requestId, ownerSub)
    return request ? this.get(request.taskId, ownerSub) : null
  },

  list(input: { ownerSub: string; referenceVideoId?: string; filmId?: string; canvasId?: string; nodeId?: string }): DirectorMotionCaptureTask[] {
    const where = ['ownerSub=?']
    const args: (string | number)[] = [input.ownerSub]
    for (const [column, value] of [['referenceVideoId', input.referenceVideoId], ['filmId', input.filmId], ['canvasId', input.canvasId], ['nodeId', input.nodeId]] as const) {
      if (value) { where.push(`${column}=?`); args.push(value) }
    }
    return (db.prepare(`SELECT * FROM director_motion_capture_tasks WHERE ${where.join(' AND ')} ORDER BY updatedAt DESC, id DESC`).all(...args) as MotionTaskRow[]).map(taskOf)
  },

  create(input: {
    ownerSub: string
    referenceVideoId: string
    selectionId: string
    analysisId: string
    filmId: string
    canvasId: string
    nodeId: string
    requestId: string
    requestHash: string
    segmentIds: string[]
    baseRevision: number
    sourceHash: string
    numActors: 1 | 2
    sampleRate: 5 | 10 | 15
    options?: unknown
  }): { task: DirectorMotionCaptureTask; replayed: boolean; conflict: boolean } {
    const old = (db.prepare('SELECT * FROM director_motion_capture_tasks WHERE ownerSub=? AND requestId=?').get(input.ownerSub, input.requestId) as MotionTaskRow | undefined)
    if (old) return { task: taskOf(old), replayed: true, conflict: old.requestHash !== input.requestHash }
    const source = sourceContext(input.selectionId, input.ownerSub)
    if (source.video.id !== input.referenceVideoId || source.selection.analysisId !== input.analysisId) throw new Error('参考选择与动作捕捉分析不一致')
    if (source.selection.filmId !== input.filmId || source.selection.canvasId !== input.canvasId || source.selection.nodeId !== input.nodeId) throw new Error('参考选择不属于当前工程')
    if (source.selection.baseRevision !== input.baseRevision) throw new Error('参考选择的场景修订已变化，请重新选择')
    if (source.video.sourceHash !== input.sourceHash) throw new Error('参考视频已变化，请重新选择片段')
    const allowed = new Set(source.selection.segmentIds)
    if (!input.segmentIds.length || input.segmentIds.some(id => !allowed.has(id))) throw new Error('只能捕捉已保存的参考片段')
    const segments = selectedSegments(source.analysis, input.segmentIds)
    const options = validateOptions(input.options)
    const id = 'mcap_' + randomUUID().replaceAll('-', '').slice(0, 20)
    const now = Date.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare(`INSERT INTO director_motion_capture_tasks
        (id,referenceVideoId,selectionId,analysisId,filmId,canvasId,nodeId,ownerSub,requestId,requestHash,segmentIds,baseRevision,sourceHash,numActors,sampleRate,options,status,cursor,frames,result,error,createdAt,updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'queued',0,'[]','{}',NULL,?,?)`).run(
        id, input.referenceVideoId, input.selectionId, input.analysisId, input.filmId, input.canvasId, input.nodeId,
        input.ownerSub, input.requestId, input.requestHash, JSON.stringify(input.segmentIds), input.baseRevision, input.sourceHash,
        input.numActors, input.sampleRate, JSON.stringify(options), now, now,
      )
      db.prepare(`INSERT INTO director_motion_capture_requests (taskId,ownerSub,requestId,kind,cursor,frameCount,payloadHash,createdAt) VALUES (?,?,?,?,?,?,?,?)`)
        .run(id, input.ownerSub, input.requestId, 'create', 0, 0, input.requestHash, now)
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* no-op */ }
      const raced = db.prepare('SELECT * FROM director_motion_capture_tasks WHERE ownerSub=? AND requestId=?').get(input.ownerSub, input.requestId) as MotionTaskRow | undefined
      if (raced) return { task: taskOf(raced), replayed: true, conflict: raced.requestHash !== input.requestHash }
      throw error
    }
    // Keep the immutable selected ranges in the result envelope.  It is filled
    // on completion; storing it in options would make it user-editable.
    void segments
    return { task: taskOf(privateRow(id, input.ownerSub)!), replayed: false, conflict: false }
  },

  appendFrames(id: string, ownerSub: string, input: { requestId: string; cursor: number; frames: unknown[] }): { task: DirectorMotionCaptureTask; replayed: boolean } {
    if (!int(input.cursor) || input.cursor < 0) throw new Error('动作帧游标无效')
    if (!Array.isArray(input.frames) || input.frames.length === 0) throw new Error('动作帧列表不能为空')
    const row = privateRow(id, ownerSub)
    if (!row) throw new Error('动作捕捉任务不存在')
    const task = taskOf(row)
    const segments = segmentsForTask(task, ownerSub)
    const frames = validateFrameChunk(input.frames, task.numActors, segments)
    const hash = payloadHash({ cursor: input.cursor, frames })
    const prior = requestRow(input.requestId, ownerSub)
    if (prior) {
      if (requestConflict(prior, { taskId: id, kind: 'frames', cursor: input.cursor, payloadHash: hash })) throw new Error('这枚动作捕捉请求号已经用于另一项操作')
      return { task: this.get(id, ownerSub)!, replayed: true }
    }
    if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') throw new Error('动作捕捉任务已结束')
    if (input.cursor !== task.cursor) throw new Error(`动作帧游标不连续，当前应为 ${task.cursor}`)
    if (task.cursor + frames.length > DIRECTOR_MOTION_CAPTURE_LIMITS.maxFrames) throw new Error(`动作捕捉最多保存 ${DIRECTOR_MOTION_CAPTURE_LIMITS.maxFrames} 帧`)
    const previous = task.frames.at(-1)
    if (previous && frames.length && frames[0]!.time <= previous.time) throw new Error('动作帧时间必须递增，不能重复上传')
    const now = Date.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      const latest = privateRow(id, ownerSub)
      if (!latest) throw new Error('动作捕捉任务不存在')
      const latestTask = taskOf(latest)
      if (latestTask.cursor !== input.cursor) throw new Error(`动作帧游标不连续，当前应为 ${latestTask.cursor}`)
      if (latestTask.cursor + frames.length > DIRECTOR_MOTION_CAPTURE_LIMITS.maxFrames) throw new Error(`动作捕捉最多保存 ${DIRECTOR_MOTION_CAPTURE_LIMITS.maxFrames} 帧`)
      const nextFrames = [...latestTask.frames, ...frames]
      db.prepare(`UPDATE director_motion_capture_tasks SET status='streaming',cursor=?,frames=?,updatedAt=? WHERE id=? AND ownerSub=?`).run(input.cursor + frames.length, JSON.stringify(nextFrames), now, id, ownerSub)
      db.prepare(`INSERT INTO director_motion_capture_requests (taskId,ownerSub,requestId,kind,cursor,frameCount,payloadHash,createdAt) VALUES (?,?,?,?,?,?,?,?)`).run(id, ownerSub, input.requestId, 'frames', input.cursor, frames.length, hash, now)
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* no-op */ }
      throw error
    }
    return { task: this.get(id, ownerSub)!, replayed: false }
  },

  complete(id: string, ownerSub: string, input: { requestId: string; cursor: number; frames?: unknown[]; error?: string }): { task: DirectorMotionCaptureTask; replayed: boolean } {
    if (!int(input.cursor) || input.cursor < 0) throw new Error('动作捕捉游标无效')
    const row = privateRow(id, ownerSub)
    if (!row) throw new Error('动作捕捉任务不存在')
    const task = taskOf(row)
    const segments = segmentsForTask(task, ownerSub)
    const frames = input.frames === undefined ? [] : validateFrameChunk(input.frames, task.numActors, segments)
    const message = input.error === undefined ? null : String(input.error).trim().slice(0, 1000)
    if (message !== null && !message) throw new Error('动作捕捉错误信息为空')
    const hash = payloadHash({ cursor: input.cursor, frames, error: message })
    const prior = requestRow(input.requestId, ownerSub)
    if (prior) {
      if (requestConflict(prior, { taskId: id, kind: 'complete', cursor: input.cursor, payloadHash: hash })) throw new Error('这枚动作捕捉请求号已经用于另一项操作')
      return { task: this.get(id, ownerSub)!, replayed: true }
    }
    if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') throw new Error('动作捕捉任务已结束')
    if (input.cursor !== task.cursor) throw new Error(`动作帧游标不连续，当前应为 ${task.cursor}`)
    if (task.cursor + frames.length > DIRECTOR_MOTION_CAPTURE_LIMITS.maxFrames) throw new Error(`动作捕捉最多保存 ${DIRECTOR_MOTION_CAPTURE_LIMITS.maxFrames} 帧`)
    const previous = task.frames.at(-1)
    if (previous && frames.length && frames[0]!.time <= previous.time) throw new Error('动作帧时间必须递增，不能重复上传')
    const nextFrames = [...task.frames, ...frames]
    const finalTask: DirectorMotionCaptureTask = {
      ...task,
      cursor: nextFrames.length,
      frames: nextFrames,
      status: message ? 'failed' : 'completed',
      error: message,
      updatedAt: Date.now(),
    }
    if (!message && task.frames.length + frames.length === 0) throw new Error('动作捕捉至少需要一帧姿态数据')
    const result = message ? null : resultOf(finalTask)
    // The selected ranges are needed by clients that download the completed
    // capture. Resolve them from the immutable selection, never from request
    // supplied source paths.
    if (result) {
      const source = sourceContext(task.selectionId, ownerSub)
      result.segments = selectedSegments(source.analysis, task.segmentIds)
    }
    const now = Date.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      const latest = privateRow(id, ownerSub)
      if (!latest) throw new Error('动作捕捉任务不存在')
      const latestTask = taskOf(latest)
      if (latestTask.cursor !== input.cursor) throw new Error(`动作帧游标不连续，当前应为 ${latestTask.cursor}`)
      if (latestTask.status === 'completed' || latestTask.status === 'failed' || latestTask.status === 'cancelled') throw new Error('动作捕捉任务已结束')
      const latestFrames = [...latestTask.frames, ...frames]
      const finalResult = message ? null : resultOf({ ...latestTask, ...finalTask, frames: latestFrames, cursor: latestFrames.length })
      if (finalResult) {
        const source = sourceContext(latestTask.selectionId, ownerSub)
        finalResult.segments = selectedSegments(source.analysis, latestTask.segmentIds)
      }
      db.prepare(`UPDATE director_motion_capture_tasks SET status=?,cursor=?,frames=?,result=?,error=?,updatedAt=? WHERE id=? AND ownerSub=?`).run(
        message ? 'failed' : 'completed', latestFrames.length, JSON.stringify(latestFrames), JSON.stringify(finalResult ?? {}), message, now, id, ownerSub,
      )
      db.prepare(`INSERT INTO director_motion_capture_requests (taskId,ownerSub,requestId,kind,cursor,frameCount,payloadHash,createdAt) VALUES (?,?,?,?,?,?,?,?)`).run(id, ownerSub, input.requestId, 'complete', input.cursor, frames.length, hash, now)
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* no-op */ }
      throw error
    }
    return { task: this.get(id, ownerSub)!, replayed: false }
  },

  cancel(id: string, ownerSub: string): DirectorMotionCaptureTask | null {
    const row = privateRow(id, ownerSub)
    if (!row) return null
    if (row.status === 'queued' || row.status === 'running' || row.status === 'streaming') {
      db.prepare(`UPDATE director_motion_capture_tasks SET status='cancelled',error=NULL,updatedAt=? WHERE id=? AND ownerSub=? AND status IN ('queued','running','streaming')`).run(Date.now(), id, ownerSub)
    }
    return this.get(id, ownerSub)
  },

  /** Reopen a failed or independently cancelled browser capture while preserving its frames, cursor and
   * request identity. The browser can continue from the last accepted chunk. */
  retry(id: string, ownerSub: string): DirectorMotionCaptureTask | null {
    const row = privateRow(id, ownerSub)
    if (!row) return null
    if (!['failed', 'cancelled'].includes(row.status)) return taskOf(row)
    const nextStatus = row.cursor > 0 ? 'streaming' : 'queued'
    db.prepare(`UPDATE director_motion_capture_tasks SET status=?,error=NULL,updatedAt=? WHERE id=? AND ownerSub=? AND status IN ('failed','cancelled')`).run(nextStatus, Date.now(), id, ownerSub)
    return this.get(id, ownerSub)
  },

  /** Mark interrupted browser streams queued so the client can resume them. */
  resume(): number {
    const changed = db.prepare(`UPDATE director_motion_capture_tasks SET status='queued',updatedAt=? WHERE status IN ('running','streaming')`).run(Date.now())
    return Number(changed.changes)
  },
}
