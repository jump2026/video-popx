import { copyFileSync, createReadStream, existsSync, mkdirSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { relative, resolve } from 'node:path'
import { ensureLocal } from '../archive.ts'
import { config } from '../config.ts'
import {
  db,
  nodes,
} from '../db/index.ts'
import {
  directorReferences,
  type DirectorReferenceAnalysis,
  type DirectorReferenceSelection,
  type DirectorReferenceVideo,
} from './director-reference.ts'
import {
  buildDirectorReferenceDraft,
  type DirectorAnalysisEnvelope,
  type DirectorReferenceDraft,
} from './director-reference-draft.ts'
import {
  extractDirectorReferenceEvents,
  type DirectorReferenceEventsResult,
} from '../pipeline/director-reference-events.ts'
import type { DirectorReferenceResult, DirectorReferenceSegment } from '../pipeline/director-reference.ts'

/** Stage 7 event extraction is a durable, project-scoped task. */
export type DirectorReferenceExtractionStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

type ExtractionRow = {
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
  sourcePath: string | null
  status: string
  result: string
  error: string | null
  createdAt: number
  updatedAt: number
}

export interface DirectorReferenceExtractionResult extends DirectorAnalysisEnvelope {
  analysisId: string
  algorithm?: string
  sourceHash: string
  warnings: string[]
  /** The event result is always reviewable; draft is never auto-applied. */
  draft: DirectorReferenceDraft | null
  draftError?: string
}

export interface DirectorReferenceExtraction {
  id: string
  referenceVideoId: string
  selectionId: string
  analysisId: string
  filmId: string
  canvasId: string
  nodeId: string
  requestId: string
  segmentIds: string[]
  baseRevision: number | null
  sourceHash: string
  status: DirectorReferenceExtractionStatus
  result: DirectorReferenceExtractionResult | null
  error: string | null
  createdAt: number
  updatedAt: number
}

const parse = <T>(raw: string, fallback: T): T => {
  try { return JSON.parse(raw) as T } catch { return fallback }
}

const statusOf = (value: string): DirectorReferenceExtractionStatus =>
  value === 'queued' || value === 'running' || value === 'completed' || value === 'failed' || value === 'cancelled'
    ? value : 'failed'

const extractionOf = (row: ExtractionRow): DirectorReferenceExtraction => ({
  id: row.id,
  referenceVideoId: row.referenceVideoId,
  selectionId: row.selectionId,
  analysisId: row.analysisId,
  filmId: row.filmId,
  canvasId: row.canvasId,
  nodeId: row.nodeId,
  requestId: row.requestId,
  segmentIds: parse<string[]>(row.segmentIds, []),
  baseRevision: row.baseRevision,
  sourceHash: row.sourceHash,
  status: statusOf(row.status),
  result: row.status === 'completed' ? parse<DirectorReferenceExtractionResult | null>(row.result, null) : null,
  error: row.error,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
})

const privateRow = (id: string, ownerSub: string): ExtractionRow | null =>
  (db.prepare('SELECT * FROM director_reference_extractions WHERE id=? AND ownerSub=?').get(id, ownerSub) as ExtractionRow | undefined) ?? null

const privateRequest = (requestId: string, ownerSub: string): ExtractionRow | null =>
  (db.prepare('SELECT * FROM director_reference_extractions WHERE requestId=? AND ownerSub=?').get(requestId, ownerSub) as ExtractionRow | undefined) ?? null

const sourceAbsolutePath = (sourcePath: string): string => {
  const full = resolve(config.dataDir, sourcePath)
  const inside = relative(config.dataDir, full)
  if (!inside || inside.startsWith('..') || resolve(config.dataDir, inside) !== full) throw new Error('参考视频路径无效')
  return full
}

const hashFile = (file: string): Promise<string> => new Promise((resolveHash, reject) => {
  const digest = createHash('sha256')
  const stream = createReadStream(file)
  stream.on('data', chunk => digest.update(chunk))
  stream.on('error', () => reject(new Error('参考视频读取失败')))
  stream.on('end', () => resolveHash(digest.digest('hex')))
})

const safeError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error)
  return message
    .replaceAll(config.dataDir, '[数据目录]')
    .slice(0, 1000)
}

function selectedSegments(analysis: DirectorReferenceAnalysis, ids: string[]): DirectorReferenceSegment[] {
  const result = analysis.result
  if (!result || !Array.isArray(result.segments)) throw new Error('参考分析结果不可用，请重新分析')
  const byId = new Map(result.segments.map(segment => [segment.id, segment]))
  const selected = ids.map(id => byId.get(id)).filter((segment): segment is DirectorReferenceSegment => Boolean(segment))
  if (selected.length !== ids.length || !selected.length) throw new Error('已保存的参考片段已失效，请重新选择')
  return selected
}

function contextOf(input: {
  selection: DirectorReferenceSelection
  analysis: DirectorReferenceAnalysis
  video: DirectorReferenceVideo
  extraction: ExtractionRow
}) {
  const { selection, analysis, video, extraction } = input
  if (selection.referenceVideoId !== video.id || selection.analysisId !== analysis.id) throw new Error('参考选择归属不一致')
  if (selection.filmId !== extraction.filmId || selection.canvasId !== extraction.canvasId || selection.nodeId !== extraction.nodeId) throw new Error('参考选择不属于当前工程')
  if (selection.sourceHash !== extraction.sourceHash || video.sourceHash !== extraction.sourceHash) throw new Error('参考视频已变化，请重新选择')
  if (analysis.status !== 'completed' || !analysis.result) throw new Error('参考分析尚未完成')
  return { selection, analysis, video }
}

const active = new Set<string>()
const controllers = new Map<string, AbortController>()
const retryAfterActive = new Set<string>()

export const directorReferenceExtractions = {
  get(id: string, ownerSub: string): DirectorReferenceExtraction | null {
    const row = privateRow(id, ownerSub)
    return row ? extractionOf(row) : null
  },

  findRequest(requestId: string, ownerSub: string): DirectorReferenceExtraction | null {
    const row = privateRequest(requestId, ownerSub)
    return row ? extractionOf(row) : null
  },

  list(input: { ownerSub: string; filmId?: string; canvasId?: string; nodeId?: string; referenceVideoId?: string }): DirectorReferenceExtraction[] {
    const where = ['ownerSub=?']
    const args: (string | number)[] = [input.ownerSub]
    for (const [column, value] of [['filmId', input.filmId], ['canvasId', input.canvasId], ['nodeId', input.nodeId], ['referenceVideoId', input.referenceVideoId] ] as const) {
      if (value) { where.push(`${column}=?`); args.push(value) }
    }
    return (db.prepare(`SELECT * FROM director_reference_extractions WHERE ${where.join(' AND ')} ORDER BY updatedAt DESC, id DESC`).all(...args) as ExtractionRow[]).map(extractionOf)
  },

  create(input: {
    ownerSub: string
    selectionId: string
    filmId: string
    canvasId: string
    nodeId: string
    requestId: string
    requestHash: string
    segmentIds: string[]
    baseRevision: number | null
    sourceHash: string
  }): { extraction: DirectorReferenceExtraction; replayed: boolean; conflict: boolean } {
    const old = privateRequest(input.requestId, input.ownerSub)
    if (old) return { extraction: extractionOf(old), replayed: true, conflict: old.requestHash !== input.requestHash }
    const source = directorReferences.extractionInput(input.selectionId, input.ownerSub)
    if (!source) throw new Error('参考片段选择不存在')
    contextOf({ ...source, extraction: { ...input, referenceVideoId: source.video.id, analysisId: source.analysis.id } as unknown as ExtractionRow })
    if (source.selection.baseRevision !== input.baseRevision) throw new Error('参考选择的场景修订已变化，请重新选择')
    const allowed = new Set(source.selection.segmentIds)
    if (!input.segmentIds.length || input.segmentIds.some(id => !allowed.has(id))) throw new Error('只能提取已保存的参考片段')
    const id = 'refext_' + randomUUID().replace(/-/g, '').slice(0, 20)
    const now = Date.now()
    const sourcePath = source.video.sourceSnapshotPath || source.video.sourcePath
    try {
      db.prepare(`INSERT INTO director_reference_extractions
        (id,referenceVideoId,selectionId,analysisId,filmId,canvasId,nodeId,ownerSub,requestId,requestHash,segmentIds,baseRevision,sourceHash,sourcePath,status,result,error,createdAt,updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'queued','{}',NULL,?,?)`).run(
        id, source.video.id, input.selectionId, source.analysis.id, input.filmId, input.canvasId, input.nodeId,
        input.ownerSub, input.requestId, input.requestHash, JSON.stringify(input.segmentIds), input.baseRevision,
        input.sourceHash, sourcePath, now, now,
      )
    } catch (error) {
      const raced = privateRequest(input.requestId, input.ownerSub)
      if (raced) return { extraction: extractionOf(raced), replayed: true, conflict: raced.requestHash !== input.requestHash }
      throw error
    }
    return { extraction: extractionOf(privateRow(id, input.ownerSub)!), replayed: false, conflict: false }
  },

  public(extraction: DirectorReferenceExtraction): DirectorReferenceExtraction {
    // The value is already private-path free. Keep this method as a named
    // boundary so future fields cannot accidentally expose sourcePath.
    return structuredClone(extraction)
  },

  async run(id: string, ownerSub: string): Promise<void> {
    const row = privateRow(id, ownerSub)
    if (!row || row.status === 'completed' || row.status === 'cancelled') return
    const claimed = db.prepare(`UPDATE director_reference_extractions SET status='running',error=NULL,updatedAt=? WHERE id=? AND ownerSub=? AND status IN ('queued','running')`).run(Date.now(), id, ownerSub)
    if (!Number(claimed.changes)) return
    const controller = new AbortController()
    controllers.set(`${ownerSub}:${id}`, controller)
    try {
      const source = directorReferences.extractionInput(row.selectionId, ownerSub)
      if (!source) throw new Error('参考片段选择不存在')
      contextOf({ ...source, extraction: row })
      const currentNode = nodes.get(row.nodeId)
      const scene = currentNode?.data?.directorScene as any
      if (!scene || !Number.isSafeInteger(scene.revision) || scene.revision !== row.baseRevision) throw new Error('场景修订冲突，请重新选择参考片段')
      const localPath = sourceAbsolutePath(row.sourcePath || source.sourcePath)
      if (!existsSync(localPath)) {
        const restored = await ensureLocal(source.video.sourcePath)
        if (!restored) throw new Error('参考视频文件已不存在，云端也无法恢复')
        mkdirSync(resolve(config.dataDir, 'director-reference-snapshots'), { recursive: true })
        const fallback = sourceAbsolutePath(source.video.sourcePath)
        if (!existsSync(fallback)) throw new Error('参考视频文件已不存在')
        copyFileSync(fallback, localPath)
      }
      if (await hashFile(localPath) !== row.sourceHash) throw new Error('参考视频快照校验失败，请重新选择')
      const referenceResult = source.analysis.result
      if (!referenceResult) throw new Error('参考分析结果不可用，请重新分析')
      const segments = selectedSegments(source.analysis, parse<string[]>(row.segmentIds, []))
      const extracted = await extractDirectorReferenceEvents({
        source: localPath,
        segments,
        analysisId: row.analysisId,
        sourceHash: row.sourceHash,
        signal: controller.signal,
        referenceVideoId: row.referenceVideoId,
        filmId: row.filmId,
        canvasId: row.canvasId,
        nodeId: row.nodeId,
        baseRevision: row.baseRevision ?? undefined,
        analysisRevision: 1,
      }) as DirectorReferenceEventsResult
      if (controller.signal.aborted || privateRow(id, ownerSub)?.status === 'cancelled') return
      const envelope: DirectorAnalysisEnvelope = {
        id: extracted.id,
        filmId: row.filmId,
        canvasId: row.canvasId,
        nodeId: row.nodeId,
        referenceVideoId: row.referenceVideoId,
        baseRevision: row.baseRevision ?? 0,
        analysisRevision: Number.isSafeInteger(extracted.analysisRevision) ? extracted.analysisRevision : 1,
        status: 'completed',
        shots: Array.isArray(extracted.shots) ? extracted.shots : [],
      }
      let draft: DirectorReferenceDraft | null = null
      let draftError: string | undefined
      try {
        draft = buildDirectorReferenceDraft({
          requestId: row.requestId,
          filmId: row.filmId,
          canvasId: row.canvasId,
          nodeId: row.nodeId,
          referenceVideoId: row.referenceVideoId,
          analysis: envelope,
          reference: referenceResult,
          scene,
        })
      } catch (error) {
        draftError = safeError(error)
      }
      const warnings = [...new Set([...(Array.isArray(extracted.warnings) ? extracted.warnings : []), ...(draftError ? [`差异草稿生成失败：${draftError}`] : [])])]
      const result: DirectorReferenceExtractionResult = {
        ...envelope,
        analysisId: row.analysisId,
        algorithm: extracted.algorithm,
        sourceHash: row.sourceHash,
        warnings,
        draft,
        ...(draftError ? { draftError } : {}),
      }
      const updated = db.prepare(`UPDATE director_reference_extractions SET status='completed',result=?,error=NULL,updatedAt=? WHERE id=? AND ownerSub=? AND status='running'`).run(JSON.stringify(result), Date.now(), id, ownerSub)
      if (!Number(updated.changes)) return
    } catch (error) {
      if (controller.signal.aborted || privateRow(id, ownerSub)?.status === 'cancelled') return
      db.prepare(`UPDATE director_reference_extractions SET status='failed',error=?,updatedAt=? WHERE id=? AND ownerSub=? AND status='running'`).run(safeError(error), Date.now(), id, ownerSub)
    } finally {
      controllers.delete(`${ownerSub}:${id}`)
    }
  },

  enqueue(id: string, ownerSub: string): void {
    const key = `${ownerSub}:${id}`
    if (active.has(key)) return
    active.add(key)
    void this.run(id, ownerSub).finally(() => {
      active.delete(key)
      // Preserve a retry requested while the cancelled/failed worker was
      // still unwinding; otherwise the active guard could leave it queued.
      if (retryAfterActive.delete(key)) {
        try { if (privateRow(id, ownerSub)?.status === 'queued') this.enqueue(id, ownerSub) } catch { /* database may be closing during process shutdown */ }
      }
    })
  },

  cancel(id: string, ownerSub: string): DirectorReferenceExtraction | null {
    const row = privateRow(id, ownerSub)
    if (!row) return null
    if (row.status === 'queued' || row.status === 'running') {
      controllers.get(`${ownerSub}:${id}`)?.abort()
      db.prepare(`UPDATE director_reference_extractions SET status='cancelled',error=NULL,updatedAt=? WHERE id=? AND ownerSub=? AND status IN ('queued','running')`).run(Date.now(), id, ownerSub)
    }
    return this.get(id, ownerSub)
  },

  /** Requeue one failed or independently cancelled extraction with the same durable task/request ID. */
  retry(id: string, ownerSub: string): DirectorReferenceExtraction | null {
    const row = privateRow(id, ownerSub)
    if (!row) return null
    if (!['failed', 'cancelled'].includes(row.status)) return extractionOf(row)
    db.prepare(`UPDATE director_reference_extractions SET status='queued',result='{}',error=NULL,updatedAt=? WHERE id=? AND ownerSub=? AND status IN ('failed','cancelled')`).run(Date.now(), id, ownerSub)
    const key = `${ownerSub}:${id}`
    if (active.has(key)) retryAfterActive.add(key)
    else this.enqueue(id, ownerSub)
    return this.get(id, ownerSub)
  },

  resume(ownerSub?: string): number {
    const where = ownerSub ? 'ownerSub=? AND status IN (\'queued\',\'running\')' : 'status IN (\'queued\',\'running\')'
    const rows = (ownerSub
      ? db.prepare(`SELECT id,ownerSub FROM director_reference_extractions WHERE ${where}`).all(ownerSub)
      : db.prepare(`SELECT id,ownerSub FROM director_reference_extractions WHERE ${where}`).all()) as { id: string; ownerSub: string }[]
    for (const row of rows) {
      db.prepare(`UPDATE director_reference_extractions SET status='queued',updatedAt=? WHERE id=? AND status='running'`).run(Date.now(), row.id)
      this.enqueue(row.id, row.ownerSub)
    }
    return rows.length
  },
}
