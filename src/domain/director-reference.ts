import { copyFileSync, createReadStream, existsSync, mkdirSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { extname, relative, resolve } from 'node:path'
import { ensureLocal } from '../archive.ts'
import { config } from '../config.ts'
import { db } from '../db/index.ts'
import {
  analyzeDirectorReference,
  type DirectorReferenceResult,
} from '../pipeline/director-reference.ts'

/**
 * Server side records for a director reference video and its objective analysis.
 *
 * The source path is intentionally kept private.  Callers identify the source by
 * an authenticated upload node; HTTP responses contain only stable node/record
 * ids and measured media data.  This module never resolves a caller supplied path.
 */

export type DirectorReferenceStatus = 'ready' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

type VideoRow = {
  id: string
  filmId: string
  canvasId: string
  nodeId: string
  sourceNodeId: string
  sourceKind: string
  ownerSub: string
  sourcePath: string
  sourceSnapshotPath?: string
  sourceHash: string
  sourceName: string
  media: string
  sourceRevision: number | null
  status: string
  createdAt: number
  updatedAt: number
}

type AnalysisRow = {
  id: string
  referenceVideoId: string
  filmId: string
  canvasId: string
  nodeId: string
  ownerSub: string
  requestId: string
  requestHash: string
  baseRevision: number | null
  sourceIn: number | null
  sourceOut: number | null
  status: string
  result: string
  error: string | null
  createdAt: number
  updatedAt: number
  sourcePath?: string
  sourceHash?: string
  sourceName?: string
  sourceNodeId?: string
  sourceKind?: string
}

type SelectionRow = {
  id: string
  referenceVideoId: string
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
  createdAt: number
  updatedAt: number
}

export interface DirectorReferenceVideo {
  id: string
  filmId: string
  canvasId: string
  nodeId: string
  sourceNodeId: string
  sourceKind: 'upload' | 'video'
  sourceName: string
  sourceHash: string
  sourceRevision: number | null
  media: Record<string, unknown>
  status: DirectorReferenceStatus
  createdAt: number
  updatedAt: number
}

export interface DirectorReferenceAnalysis {
  id: string
  referenceVideoId: string
  filmId: string
  canvasId: string
  nodeId: string
  requestId: string
  baseRevision: number | null
  sourceIn: number | null
  sourceOut: number | null
  status: DirectorReferenceStatus
  result: DirectorReferenceResult | null
  error: string | null
  createdAt: number
  updatedAt: number
  source: { kind: 'upload' | 'video'; nodeId: string; name: string; hash: string } | null
}

export interface DirectorReferenceSelection {
  id: string
  referenceVideoId?: string
  filmId?: string
  canvasId?: string
  nodeId?: string
  analysisId: string
  segmentIds: string[]
  baseRevision: number | null
  sourceHash: string
  requestId: string
  createdAt: number
  updatedAt: number
}

export interface PublicDirectorReference {
  id: string
  filmId: string
  canvasId: string
  nodeId: string
  source: { kind: 'upload' | 'video'; nodeId: string; name: string }
  sourceHash: string
  sourceRevision: number | null
  media: Record<string, unknown>
  status: DirectorReferenceStatus
  analysis: DirectorReferenceAnalysis | null
  analyses: DirectorReferenceAnalysis[]
  selection: DirectorReferenceSelection | null
  createdAt: number
  updatedAt: number
}

const parse = <T>(raw: string, fallback: T): T => {
  try { return JSON.parse(raw) as T } catch { return fallback }
}

const statusOf = (raw: string): DirectorReferenceStatus =>
  raw === 'ready' || raw === 'queued' || raw === 'running' || raw === 'completed' || raw === 'failed' || raw === 'cancelled'
    ? raw
    : 'failed'

const videoOf = (r: VideoRow): DirectorReferenceVideo => ({
  id: r.id,
  filmId: r.filmId,
  canvasId: r.canvasId,
  nodeId: r.nodeId,
  sourceNodeId: r.sourceNodeId,
  sourceKind: r.sourceKind === 'video' ? 'video' : 'upload',
  sourceName: r.sourceName,
  sourceHash: r.sourceHash,
  sourceRevision: r.sourceRevision,
  media: parse<Record<string, unknown>>(r.media, {}),
  status: statusOf(r.status),
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
})

const analysisOf = (r: AnalysisRow): DirectorReferenceAnalysis => ({
  id: r.id,
  referenceVideoId: r.referenceVideoId,
  filmId: r.filmId,
  canvasId: r.canvasId,
  nodeId: r.nodeId,
  requestId: r.requestId,
  baseRevision: r.baseRevision,
  sourceIn: r.sourceIn,
  sourceOut: r.sourceOut,
  status: statusOf(r.status),
  result: r.status === 'completed' ? parse<DirectorReferenceResult | null>(r.result, null) : null,
  error: r.error,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  source: r.sourceHash ? { kind: r.sourceKind === 'video' ? 'video' : 'upload', nodeId: r.sourceNodeId || r.nodeId, name: r.sourceName || '', hash: r.sourceHash } : null,
})

const selectionOf = (r: SelectionRow): DirectorReferenceSelection => ({
  id: r.id,
  referenceVideoId: r.referenceVideoId,
  filmId: r.filmId,
  canvasId: r.canvasId,
  nodeId: r.nodeId,
  analysisId: r.analysisId,
  segmentIds: parse<string[]>(r.segmentIds, []),
  baseRevision: r.baseRevision,
  sourceHash: r.sourceHash,
  requestId: r.requestId,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
})

const privateVideo = (id: string, ownerSub: string): VideoRow | null =>
  (db.prepare('SELECT * FROM director_reference_videos WHERE id = ? AND ownerSub = ?')
    .get(id, ownerSub) as VideoRow | undefined) ?? null

const privateAnalysis = (id: string, ownerSub: string): AnalysisRow | null =>
  (db.prepare('SELECT * FROM director_reference_analyses WHERE id = ? AND ownerSub = ?')
    .get(id, ownerSub) as AnalysisRow | undefined) ?? null

const sourceAbsolutePath = (sourcePath: string): string => {
  const full = resolve(config.dataDir, sourcePath)
  const inside = relative(config.dataDir, full)
  if (!inside || inside.startsWith('..') || resolve(config.dataDir, inside) !== full) {
    throw new Error('参考视频路径无效')
  }
  return full
}

const sourceFullPath = (sourcePath: string): string => {
  const full = sourceAbsolutePath(sourcePath)
  if (!existsSync(full)) throw new Error('参考视频文件已不存在')
  return full
}

const snapshotPathFor = (ownerSub: string, hash: string, sourcePath: string): string => {
  const ext = extname(sourcePath).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin'
  const owner = createHash('sha256').update(ownerSub).digest('hex').slice(0, 16)
  return `director-reference-snapshots/${owner}-${hash}${ext}`
}

function makeSnapshot(ownerSub: string, sourcePath: string, sourceHash: string): string {
  const rel = snapshotPathFor(ownerSub, sourceHash, sourcePath)
  const destination = resolve(config.dataDir, rel)
  mkdirSync(resolve(config.dataDir, 'director-reference-snapshots'), { recursive: true })
  if (!existsSync(destination)) copyFileSync(sourceFullPath(sourcePath), destination)
  return rel
}

const hashFile = (file: string): Promise<string> => new Promise((resolveHash, reject) => {
  const digest = createHash('sha256')
  const stream = createReadStream(file)
  stream.on('data', (chunk) => digest.update(chunk))
  stream.on('error', () => reject(new Error('参考视频读取失败')))
  stream.on('end', () => resolveHash(digest.digest('hex')))
})

export const directorReferences = {
  /**
   * Register one upload node as a reference for one director node.  The caller
   * has already checked node ownership and that the path is a real video; this
   * second check only enforces the private data boundary used during recovery.
   */
  async registerVideo(input: {
    filmId: string
    canvasId: string
    nodeId: string
    sourceNodeId: string
    ownerSub: string
    sourcePath: string
    sourceName: string
    sourceHash?: string
    media?: Record<string, unknown>
    sourceRevision?: number | null
    sourceKind?: 'upload' | 'video'
  }): Promise<DirectorReferenceVideo> {
    const full = sourceFullPath(input.sourcePath)
    const measuredHash = await hashFile(full)
    // Never trust a caller-supplied digest. It is accepted only as an already
    // verified hint; the persisted hash always describes the bytes we copied.
    const sourceHash = input.sourceHash && input.sourceHash === measuredHash ? input.sourceHash : measuredHash
    const sourceSnapshotPath = makeSnapshot(input.ownerSub, input.sourcePath, sourceHash)
    const media = input.media ?? { kind: 'video' }
    const old = db.prepare(
      `SELECT * FROM director_reference_videos
       WHERE ownerSub = ? AND filmId = ? AND canvasId = ? AND nodeId = ? AND sourceNodeId = ?`,
    ).get(input.ownerSub, input.filmId, input.canvasId, input.nodeId, input.sourceNodeId) as VideoRow | undefined
    if (old) {
      if (old.sourceHash !== sourceHash || old.sourcePath !== input.sourcePath) {
        db.prepare(`UPDATE director_reference_videos
          SET sourcePath=?,sourceSnapshotPath=?,sourceHash=?,sourceName=?,media=?,sourceRevision=?,sourceKind=?,updatedAt=?
          WHERE id=? AND ownerSub=?`).run(
          input.sourcePath, sourceSnapshotPath, sourceHash, input.sourceName.slice(0, 160), JSON.stringify(media), input.sourceRevision ?? null, input.sourceKind ?? 'upload',
          Date.now(), old.id, input.ownerSub,
        )
        return videoOf(db.prepare('SELECT * FROM director_reference_videos WHERE id = ?').get(old.id) as VideoRow)
      }
      return videoOf(old)
    }
    const id = 'refvid_' + randomUUID().replace(/-/g, '').slice(0, 20)
    const now = Date.now()
    try {
      db.prepare(
        `INSERT INTO director_reference_videos
        (id,filmId,canvasId,nodeId,sourceNodeId,ownerSub,sourcePath,sourceSnapshotPath,sourceHash,sourceName,media,sourceRevision,sourceKind,status,createdAt,updatedAt)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'ready',?,?)`,
      ).run(id, input.filmId, input.canvasId, input.nodeId, input.sourceNodeId, input.ownerSub,
        input.sourcePath, sourceSnapshotPath, sourceHash, input.sourceName.slice(0, 160), JSON.stringify(media), input.sourceRevision ?? null, input.sourceKind ?? 'upload', now, now)
    } catch (error) {
      // A concurrent request can win the unique key between SELECT and INSERT.
      const raced = db.prepare(
        `SELECT * FROM director_reference_videos
         WHERE ownerSub = ? AND filmId = ? AND canvasId = ? AND nodeId = ? AND sourceNodeId = ?`,
      ).get(input.ownerSub, input.filmId, input.canvasId, input.nodeId, input.sourceNodeId) as VideoRow | undefined
      if (raced) return videoOf(raced)
      throw error
    }
    return videoOf(db.prepare('SELECT * FROM director_reference_videos WHERE id = ?').get(id) as VideoRow)
  },

  getVideo(id: string, ownerSub: string): DirectorReferenceVideo | null {
    const row = privateVideo(id, ownerSub)
    return row ? videoOf(row) : null
  },

  listVideos(input: { filmId: string; canvasId?: string; nodeId?: string; ownerSub: string }): DirectorReferenceVideo[] {
    const where = ['ownerSub = ?', 'filmId = ?']
    const args: (string | number)[] = [input.ownerSub, input.filmId]
    if (input.canvasId) { where.push('canvasId = ?'); args.push(input.canvasId) }
    if (input.nodeId) { where.push('nodeId = ?'); args.push(input.nodeId) }
    return (db.prepare(`SELECT * FROM director_reference_videos WHERE ${where.join(' AND ')} ORDER BY updatedAt DESC`).all(...args) as VideoRow[]).map(videoOf)
  },

  /** Return an existing request only when its hash matches exactly. */
  createAnalysis(input: {
    referenceVideoId: string
    filmId: string
    canvasId: string
    nodeId: string
    ownerSub: string
    requestId: string
    requestHash: string
    baseRevision: number | null
    sourceIn: number | null
    sourceOut: number | null
  }): { analysis: DirectorReferenceAnalysis; replayed: boolean; conflict: boolean } {
    const old = db.prepare('SELECT * FROM director_reference_analyses WHERE ownerSub = ? AND requestId = ?')
      .get(input.ownerSub, input.requestId) as AnalysisRow | undefined
    if (old) return {
      analysis: analysisOf(old),
      replayed: true,
      conflict: old.requestHash !== input.requestHash,
    }
    const id = 'refana_' + randomUUID().replace(/-/g, '').slice(0, 20)
    const video = privateVideo(input.referenceVideoId, input.ownerSub)
    if (!video || video.filmId !== input.filmId || video.canvasId !== input.canvasId || video.nodeId !== input.nodeId) {
      throw new Error('参考视频工程归属不一致')
    }
    const now = Date.now()
    try {
      db.prepare(
        `INSERT INTO director_reference_analyses
         (id,referenceVideoId,filmId,canvasId,nodeId,ownerSub,requestId,requestHash,baseRevision,sourceIn,sourceOut,status,result,error,createdAt,updatedAt,sourcePath,sourceHash,sourceName,sourceNodeId,sourceKind)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,'queued','{}',NULL,?,?,?,?,?,?,?)`,
      ).run(id, input.referenceVideoId, input.filmId, input.canvasId, input.nodeId, input.ownerSub,
        input.requestId, input.requestHash, input.baseRevision, input.sourceIn, input.sourceOut, now, now,
        video.sourceSnapshotPath || video.sourcePath, video.sourceHash, video.sourceName, video.sourceNodeId, video.sourceKind || 'upload')
    } catch (error) {
      const raced = db.prepare('SELECT * FROM director_reference_analyses WHERE ownerSub = ? AND requestId = ?')
        .get(input.ownerSub, input.requestId) as AnalysisRow | undefined
      if (raced) return { analysis: analysisOf(raced), replayed: true, conflict: raced.requestHash !== input.requestHash }
      throw error
    }
    return { analysis: analysisOf(db.prepare('SELECT * FROM director_reference_analyses WHERE id = ?').get(id) as AnalysisRow), replayed: false, conflict: false }
  },

  getAnalysis(id: string, ownerSub: string): DirectorReferenceAnalysis | null {
    const row = privateAnalysis(id, ownerSub)
    return row ? analysisOf(row) : null
  },

  findAnalysisRequest(requestId: string, ownerSub: string): { analysis: DirectorReferenceAnalysis; video: DirectorReferenceVideo } | null {
    const row = db.prepare(`SELECT * FROM director_reference_analyses WHERE requestId=? AND ownerSub=?`).get(requestId, ownerSub) as AnalysisRow | undefined
    if (!row) return null
    const video = privateVideo(row.referenceVideoId, ownerSub)
    return video ? { analysis: analysisOf(row), video: videoOf(video) } : null
  },

  latestAnalysis(referenceVideoId: string, ownerSub: string): DirectorReferenceAnalysis | null {
    const row = db.prepare(
      `SELECT * FROM director_reference_analyses
       WHERE referenceVideoId = ? AND ownerSub = ? ORDER BY createdAt DESC, id DESC LIMIT 1`,
    ).get(referenceVideoId, ownerSub) as AnalysisRow | undefined
    return row ? analysisOf(row) : null
  },

  listAnalyses(referenceVideoId: string, ownerSub: string): DirectorReferenceAnalysis[] {
    return (db.prepare(`SELECT * FROM director_reference_analyses WHERE referenceVideoId=? AND ownerSub=? ORDER BY createdAt DESC, id DESC`).all(referenceVideoId, ownerSub) as AnalysisRow[]).map(analysisOf)
  },

  latestSelection(referenceVideoId: string, ownerSub: string): DirectorReferenceSelection | null {
    const row = db.prepare(`SELECT * FROM director_reference_selections WHERE referenceVideoId=? AND ownerSub=? ORDER BY updatedAt DESC, id DESC LIMIT 1`).get(referenceVideoId, ownerSub) as SelectionRow | undefined
    return row ? selectionOf(row) : null
  },

  findSelectionRequest(requestId: string, ownerSub: string): { selection: DirectorReferenceSelection; requestHash: string } | null {
    const row = db.prepare(`SELECT * FROM director_reference_selections WHERE requestId=? AND ownerSub=?`).get(requestId, ownerSub) as SelectionRow | undefined
    return row ? { selection: selectionOf(row), requestHash: row.requestHash } : null
  },

  /** Read one saved Stage 6 selection with its private source details.
   * The path is used only by the local Stage 7 worker and must never be put in
   * a public response.  Keeping this lookup here also ensures all downstream
   * tasks use the immutable source snapshot captured at registration time.
   */
  extractionInput(selectionId: string, ownerSub: string): {
    selection: DirectorReferenceSelection
    analysis: DirectorReferenceAnalysis
    /** Private-only source paths used by local workers; never serialize this value. */
    video: DirectorReferenceVideo & { sourcePath: string; sourceSnapshotPath?: string }
    sourcePath: string
  } | null {
    const row = db.prepare('SELECT * FROM director_reference_selections WHERE id=? AND ownerSub=?').get(selectionId, ownerSub) as SelectionRow | undefined
    if (!row) return null
    const analysis = privateAnalysis(row.analysisId, ownerSub)
    const videoRow = privateVideo(row.referenceVideoId, ownerSub)
    if (!analysis || !videoRow) return null
    return {
      selection: selectionOf(row),
      analysis: analysisOf(analysis),
      video: { ...videoOf(videoRow), sourcePath: videoRow.sourcePath, ...(videoRow.sourceSnapshotPath ? { sourceSnapshotPath: videoRow.sourceSnapshotPath } : {}) },
      sourcePath: videoRow.sourceSnapshotPath || videoRow.sourcePath,
    }
  },

  /** Find the most recent selection, retaining the immutable row identity. */
  latestSelectionRecord(referenceVideoId: string, ownerSub: string): {
    selection: DirectorReferenceSelection
    analysis: DirectorReferenceAnalysis
    video: DirectorReferenceVideo & { sourcePath: string; sourceSnapshotPath?: string }
    sourcePath: string
  } | null {
    const row = db.prepare(`SELECT * FROM director_reference_selections WHERE referenceVideoId=? AND ownerSub=? ORDER BY updatedAt DESC, id DESC LIMIT 1`).get(referenceVideoId, ownerSub) as SelectionRow | undefined
    return row ? this.extractionInput(row.id, ownerSub) : null
  },

  saveSelection(input: {
    referenceVideoId: string; analysisId: string; filmId: string; canvasId: string; nodeId: string; ownerSub: string
    requestId: string; requestHash: string; segmentIds: string[]; baseRevision: number | null; sourceHash: string
  }): { selection: DirectorReferenceSelection; replayed: boolean; conflict: boolean } {
    const old = db.prepare(`SELECT * FROM director_reference_selections WHERE requestId=? AND ownerSub=?`).get(input.requestId, input.ownerSub) as SelectionRow | undefined
    if (old) return { selection: selectionOf(old), replayed: true, conflict: old.requestHash !== input.requestHash }
    const analysis = privateAnalysis(input.analysisId, input.ownerSub)
    const video = privateVideo(input.referenceVideoId, input.ownerSub)
    if (!analysis || !video || analysis.referenceVideoId !== input.referenceVideoId || analysis.filmId !== input.filmId || analysis.canvasId !== input.canvasId || analysis.nodeId !== input.nodeId) throw new Error('分析任务不属于当前工程')
    if (analysis.status !== 'completed') throw new Error('分析尚未完成，不能确认片段')
    if (video.sourceHash !== input.sourceHash) throw new Error('参考视频已变化，请重新分析')
    const result = parse<DirectorReferenceResult | null>(analysis.result, null)
    const valid = new Set((result?.segments ?? []).map((s) => s.id))
    if (!input.segmentIds.length || input.segmentIds.some((id) => !valid.has(id))) throw new Error('片段编号无效')
    const id = 'refsel_' + randomUUID().replace(/-/g, '').slice(0, 20)
    const now = Date.now()
    try {
      db.prepare(`INSERT INTO director_reference_selections (id,referenceVideoId,analysisId,filmId,canvasId,nodeId,ownerSub,requestId,requestHash,segmentIds,baseRevision,sourceHash,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,input.referenceVideoId,input.analysisId,input.filmId,input.canvasId,input.nodeId,input.ownerSub,input.requestId,input.requestHash,JSON.stringify(input.segmentIds),input.baseRevision,input.sourceHash,now,now)
    } catch (error) {
      const raced = db.prepare(`SELECT * FROM director_reference_selections WHERE requestId=? AND ownerSub=?`).get(input.requestId,input.ownerSub) as SelectionRow | undefined
      if (raced) return { selection: selectionOf(raced), replayed: true, conflict: raced.requestHash !== input.requestHash }
      throw error
    }
    return { selection: selectionOf(db.prepare(`SELECT * FROM director_reference_selections WHERE id=?`).get(id) as SelectionRow), replayed: false, conflict: false }
  },

  publicVideo(video: DirectorReferenceVideo, ownerSub: string): PublicDirectorReference {
    const analysis = this.latestAnalysis(video.id, ownerSub)
    const analyses = this.listAnalyses(video.id, ownerSub)
    const selection = this.latestSelection(video.id, ownerSub)
    return {
      id: video.id,
      filmId: video.filmId,
      canvasId: video.canvasId,
      nodeId: video.nodeId,
      source: { kind: video.sourceKind === 'video' ? 'video' : 'upload', nodeId: video.sourceNodeId, name: video.sourceName },
      sourceHash: video.sourceHash,
      sourceRevision: video.sourceRevision,
      media: video.media,
      status: analysis?.status === 'running' || analysis?.status === 'queued' || analysis?.status === 'failed' || analysis?.status === 'cancelled'
        ? analysis.status
        : video.status,
      analysis,
      analyses,
      selection,
      createdAt: video.createdAt,
      updatedAt: video.updatedAt,
    }
  },

  publicById(id: string, ownerSub: string): PublicDirectorReference | null {
    const video = privateVideo(id, ownerSub)
    return video ? this.publicVideo(videoOf(video), ownerSub) : null
  },

  /** Return an authenticated playback path for the immutable reference
   * snapshot. This is intentionally separate from publicById so normal API
   * responses never include a filesystem path. */
  playbackPath(id: string, ownerSub: string): string | null {
    const video = privateVideo(id, ownerSub)
    if (!video) return null
    const path = video.sourceSnapshotPath || video.sourcePath
    try { sourceFullPath(path); return path } catch { return null }
  },

  /** Start one analysis once.  The pipeline is local ffmpeg/ffprobe only. */
  async runAnalysis(id: string, ownerSub: string): Promise<void> {
    const row = privateAnalysis(id, ownerSub)
    if (!row || row.status === 'completed' || row.status === 'cancelled') return
    const video = privateVideo(row.referenceVideoId, ownerSub)
    if (!video) return
    const claimed = db.prepare(
      `UPDATE director_reference_analyses SET status='running', error=NULL, updatedAt=?
       WHERE id=? AND ownerSub=? AND status IN ('queued','running')`,
    ).run(Date.now(), id, ownerSub)
    if (!Number(claimed.changes)) return
    const controller = new AbortController()
    activeControllers.set(`${ownerSub}:${id}`, controller)
    try {
      // Uploads are archived asynchronously.  If a restart cleared the local
      // cache, recover the same project-relative object before invoking ffmpeg.
      const analysisPath = row.sourcePath || video.sourceSnapshotPath || video.sourcePath
      const localPath = sourceAbsolutePath(analysisPath)
      if (!existsSync(localPath)) {
        const restored = await ensureLocal(video.sourcePath)
        if (!restored) throw new Error('参考视频文件已不存在，云端也无法恢复')
        mkdirSync(resolve(config.dataDir, 'director-reference-snapshots'), { recursive: true })
        copyFileSync(sourceFullPath(video.sourcePath), localPath)
      }
      if (row.sourceHash && await hashFile(localPath) !== row.sourceHash) throw new Error('参考视频快照校验失败，请重新分析')
      const result = await analyzeDirectorReference({
        source: sourceFullPath(analysisPath),
        sourceName: row.sourceName || video.sourceName,
        signal: controller.signal,
      })
      const current = privateAnalysis(id, ownerSub)
      if (!current || current.status === 'cancelled' || controller.signal.aborted) return
      const finalResult = clipResult(result, row.sourceIn, row.sourceOut)
      const now = Date.now()
      const completed = db.prepare(`UPDATE director_reference_analyses SET status='completed',result=?,error=NULL,updatedAt=? WHERE id=? AND ownerSub=? AND status='running'`)
        .run(JSON.stringify(finalResult), now, id, ownerSub)
      // Cancellation may race the final ffprobe result.  The conditional
      // update is the commit point; a cancelled task must never publish late
      // media metadata or turn back into completed.
      if (Number(completed.changes)) {
        // A later pipeline may re-register the same source node with new
        // bytes while this worker is still finishing. Only publish metadata
        // back to the exact snapshot this analysis measured.
        db.prepare(`UPDATE director_reference_videos SET media=?,status='ready',updatedAt=? WHERE id=? AND ownerSub=? AND sourceHash=?`)
          .run(JSON.stringify(finalResult.source), now, video.id, ownerSub, video.sourceHash)
      }
    } catch (error) {
      if (controller.signal.aborted || privateAnalysis(id, ownerSub)?.status === 'cancelled') return
      const message = error instanceof Error ? error.message : String(error)
      // ffmpeg errors may echo their command line.  Do not let the private
      // data-root/source path escape through the public analysis response.
      const privatePath = resolve(config.dataDir, video.sourcePath)
      const analysisPath = row.sourcePath || video.sourceSnapshotPath || video.sourcePath
      const privateAnalysisPath = resolve(config.dataDir, analysisPath)
      const safeMessage = message
        .replaceAll(privatePath, '[参考视频]')
        .replaceAll(privateAnalysisPath, '[参考视频]')
        .replaceAll(video.sourcePath, '[参考视频]')
        .replaceAll(analysisPath, '[参考视频]')
      const failed = db.prepare(`UPDATE director_reference_analyses SET status='failed',error=?,updatedAt=? WHERE id=? AND ownerSub=? AND status='running'`)
        .run(safeMessage.slice(0, 1000), Date.now(), id, ownerSub)
      if (Number(failed.changes)) {
        db.prepare(`UPDATE director_reference_videos SET status='failed',updatedAt=? WHERE id=? AND ownerSub=? AND sourceHash=?`)
          .run(Date.now(), video.id, ownerSub, video.sourceHash)
      }
    } finally {
      activeControllers.delete(`${ownerSub}:${id}`)
    }
  },

  cancelAnalysis(id: string, ownerSub: string): DirectorReferenceAnalysis | null {
    const row = privateAnalysis(id, ownerSub)
    if (!row) return null
    if (row.status === 'completed' || row.status === 'failed' || row.status === 'cancelled') return analysisOf(row)
    const key = `${ownerSub}:${id}`
    activeControllers.get(key)?.abort()
    db.prepare(`UPDATE director_reference_analyses SET status='cancelled',error=NULL,updatedAt=? WHERE id=? AND ownerSub=? AND status IN ('queued','running')`).run(Date.now(),id,ownerSub)
    return this.getAnalysis(id, ownerSub)
  },

  /** Requeue one failed or independently cancelled local analysis without creating a second request row.
   * The original requestId remains the idempotency identity for pipeline
   * recovery; callers must explicitly ask the pipeline to retry. */
  retryAnalysis(id: string, ownerSub: string): DirectorReferenceAnalysis | null {
    const row = privateAnalysis(id, ownerSub)
    if (!row) return null
    if (!['failed', 'cancelled'].includes(row.status)) return analysisOf(row)
    db.prepare(`UPDATE director_reference_analyses SET status='queued',error=NULL,updatedAt=? WHERE id=? AND ownerSub=? AND status IN ('failed','cancelled')`).run(Date.now(), id, ownerSub)
    db.prepare(`UPDATE director_reference_videos SET status='ready',updatedAt=? WHERE id=? AND ownerSub=? AND sourceHash=?`).run(Date.now(), row.referenceVideoId, ownerSub, row.sourceHash || '')
    const key = `${ownerSub}:${id}`
    if (active.has(key)) retryAfterActive.add(key)
    else this.enqueue(id, ownerSub)
    return this.getAnalysis(id, ownerSub)
  },

  /** Queue guard lives here so a replayed request cannot spawn duplicate ffmpeg processes. */
  enqueue(id: string, ownerSub: string): void {
    const key = `${ownerSub}:${id}`
    if (active.has(key)) return
    active.add(key)
    void this.runAnalysis(id, ownerSub).finally(() => {
      active.delete(key)
      // A cancel followed immediately by retry can observe the old worker
      // still active. Keep the retry queued and launch it after that worker's
      // finally block releases the single-flight guard.
      if (retryAfterActive.delete(key)) {
        try { if (privateAnalysis(id, ownerSub)?.status === 'queued') this.enqueue(id, ownerSub) } catch { /* database may be closing during process shutdown */ }
      }
    })
  },

  /** Requeue jobs left in queued/running state after a process restart. */
  resume(ownerSub?: string): number {
    const where = ownerSub ? `ownerSub = ? AND status IN ('queued','running')` : `status IN ('queued','running')`
    const rows = (ownerSub
      ? db.prepare(`SELECT id,ownerSub FROM director_reference_analyses WHERE ${where}`).all(ownerSub)
      : db.prepare(`SELECT id,ownerSub FROM director_reference_analyses WHERE ${where}`).all()) as { id: string; ownerSub: string }[]
    for (const row of rows) {
      db.prepare(`UPDATE director_reference_analyses SET status='queued',updatedAt=? WHERE id=? AND status='running'`).run(Date.now(), row.id)
      this.enqueue(row.id, row.ownerSub)
    }
    return rows.length
  },
}

const active = new Set<string>()
const activeControllers = new Map<string, AbortController>()
const retryAfterActive = new Set<string>()

/** Keep the requested range as a review window without changing source timecodes. */
function clipResult(result: DirectorReferenceResult, sourceIn: number | null, sourceOut: number | null): DirectorReferenceResult {
  if (sourceIn === null && sourceOut === null) return result
  const start = sourceIn ?? 0
  const end = sourceOut ?? result.source.duration
  const segments = result.segments
    .filter((s) => s.out > start && s.in < end)
    .map((s) => ({ ...s, in: Math.max(s.in, start), out: Math.min(s.out, end), duration: Math.max(0, Math.min(s.out, end) - Math.max(s.in, start)) }))
    .filter((s) => s.duration > 0)
  const cuts = result.cuts.filter((t) => t > start && t < end)
  const durations = segments.map((s) => s.duration)
  const sorted = [...durations].sort((a, b) => a - b)
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2) : 0
  const round = (v: number) => Math.round(v * 1000) / 1000
  const tempo = {
    ...result.tempo,
    segmentCount: segments.length,
    cutCount: cuts.length,
    detectedCutCount: cuts.length,
    detectedBoundaryCount: segments.reduce((n, s) => n + (s.startBoundary === 'detected' ? 1 : 0) + (s.endBoundary === 'detected' ? 1 : 0), 0),
    sampledBoundaryCount: segments.reduce((n, s) => n + (s.startBoundary === 'sampled' ? 1 : 0) + (s.endBoundary === 'sampled' ? 1 : 0), 0),
    averageShotDuration: round(durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0),
    medianShotDuration: round(median),
    shortestShotDuration: round(durations.length ? Math.min(...durations) : 0),
    longestShotDuration: round(durations.length ? Math.max(...durations) : 0),
    cutsPerMinute: round(cuts.length / Math.max(0.001, end - start) * 60),
    cutRate: round(cuts.length / Math.max(0.001, end - start)),
  }
  return { ...result, cuts, segments, tempo, notes: [...result.notes, `分析范围：${start}s–${end}s`] }
}
