import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from '../config.ts'

/** Durable metadata for a Stage 9 export. Binary bytes live beside the film
 * artifact and are never copied into this record. */
export type DirectorAnimationExportStatus = 'queued' | 'running' | 'completed' | 'failed'

export interface DirectorAnimationExportRecord {
  id: string
  ownerSub: string
  requestId: string
  requestHash: string
  filmId: string
  canvasId: string
  nodeId: string
  kind: 'director-json' | 'bvh' | 'glb' | 'gltf'
  sourceRevision: number
  motionCaptureIds: string[]
  retargets: Array<Record<string, unknown>>
  frameRate: number
  duration: number
  frameCount: number
  timecodeStart: string
  coordinateSystem: string
  unit: string
  status: DirectorAnimationExportStatus
  artifactId: string | null
  path: string | null
  filename: string
  mimeType: string
  sha256: string | null
  warnings: string[]
  error: string | null
  createdAt: number
  updatedAt: number
}

const root = resolve(config.dataDir, 'director-animation-exports')
const idRe = /^[A-Za-z0-9_-]{1,120}$/

function file(id: string): string { return resolve(root, `${id}.json`) }
function clone<T>(value: T): T { return structuredClone(value) }
function persist(record: DirectorAnimationExportRecord): void {
  mkdirSync(root, { recursive: true })
  const target = file(record.id)
  const temp = `${target}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(record), { mode: 0o600 })
  renameSync(temp, target)
}
function valid(raw: unknown): raw is DirectorAnimationExportRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const r = raw as Partial<DirectorAnimationExportRecord>
  return typeof r.id === 'string' && idRe.test(r.id)
    && typeof r.ownerSub === 'string' && typeof r.requestId === 'string'
    && typeof r.filmId === 'string' && typeof r.canvasId === 'string' && typeof r.nodeId === 'string'
    && ['director-json', 'bvh', 'glb', 'gltf'].includes(String(r.kind))
    && ['queued', 'running', 'completed', 'failed'].includes(String(r.status))
}
function read(id: string): DirectorAnimationExportRecord | null {
  if (!idRe.test(id)) return null
  try {
    const parsed = JSON.parse(readFileSync(file(id), 'utf8'))
    return valid(parsed) ? parsed : null
  } catch { return null }
}
function all(): DirectorAnimationExportRecord[] {
  if (!existsSync(root)) return []
  return readdirSync(root).filter(name => /^[A-Za-z0-9_-]{1,120}[.]json$/.test(name)).flatMap(name => {
    const row = read(name.slice(0, -5)); return row ? [row] : []
  }).sort((a, b) => b.createdAt - a.createdAt)
}

export function findDirectorAnimationExport(ownerSub: string, id: string): DirectorAnimationExportRecord | null {
  const row = read(id)
  return row && row.ownerSub === ownerSub ? clone(row) : null
}

export function findDirectorAnimationExportRequest(ownerSub: string, requestId: string): DirectorAnimationExportRecord | null {
  const row = all().find(item => item.ownerSub === ownerSub && item.requestId === requestId)
  return row ? clone(row) : null
}

export function listDirectorAnimationExports(ownerSub: string, filter?: { filmId?: string; nodeId?: string }): DirectorAnimationExportRecord[] {
  return all().filter(item => item.ownerSub === ownerSub
    && (!filter?.filmId || item.filmId === filter.filmId)
    && (!filter?.nodeId || item.nodeId === filter.nodeId)).map(clone)
}

export function startDirectorAnimationExport(input: Omit<DirectorAnimationExportRecord, 'status' | 'artifactId' | 'path' | 'sha256' | 'error' | 'createdAt' | 'updatedAt'>): { record: DirectorAnimationExportRecord; replayed: boolean } {
  const prior = findDirectorAnimationExportRequest(input.ownerSub, input.requestId)
  if (prior) {
    if (prior.requestHash !== input.requestHash) throw new Error('这枚导出请求号已经用于另一项操作')
    // Completed/running requests are safe replays. A failed export may be
    // retried with the same idempotency key; keep its stable id and metadata,
    // but clear the old output before the caller regenerates it.
    if (prior.status !== 'failed') return { record: prior, replayed: true }
    const retry: DirectorAnimationExportRecord = { ...prior, status: 'running', artifactId: null, path: null, sha256: null, error: null, updatedAt: Date.now() }
    persist(retry)
    return { record: clone(retry), replayed: false }
  }
  const now = Date.now()
  const record: DirectorAnimationExportRecord = {
    ...clone(input), status: 'running', artifactId: null, path: null, sha256: null, error: null, createdAt: now, updatedAt: now,
  }
  persist(record)
  return { record: clone(record), replayed: false }
}

export function completeDirectorAnimationExport(id: string, ownerSub: string, patch: Pick<DirectorAnimationExportRecord, 'artifactId' | 'path' | 'sha256' | 'warnings'>): DirectorAnimationExportRecord {
  const row = read(id)
  if (!row || row.ownerSub !== ownerSub) throw new Error('导出任务不存在')
  const next: DirectorAnimationExportRecord = { ...row, ...clone(patch), status: 'completed', error: null, updatedAt: Date.now() }
  persist(next)
  return clone(next)
}

export function failDirectorAnimationExport(id: string, ownerSub: string, error: string): DirectorAnimationExportRecord {
  const row = read(id)
  if (!row || row.ownerSub !== ownerSub) throw new Error('导出任务不存在')
  const next: DirectorAnimationExportRecord = { ...row, status: 'failed', error: error.slice(0, 500), updatedAt: Date.now() }
  persist(next)
  return clone(next)
}

export function removeDirectorAnimationExport(id: string, ownerSub: string): boolean {
  const row = read(id)
  if (!row || row.ownerSub !== ownerSub) return false
  rmSync(file(id), { force: true })
  return true
}

/** A Stage 9 export is synchronous and local. If the process dies after the
 * metadata record is written but before the artifact is published, leave a
 * durable failed record that the same requestId can safely retry. */
export function recoverDirectorAnimationExports(): number {
  let recovered = 0
  for (const row of all()) {
    if (row.status !== 'running' && row.status !== 'queued') continue
    const next: DirectorAnimationExportRecord = { ...row, status: 'failed', error: '服务重启中断导出，可使用原 requestId 重试', updatedAt: Date.now() }
    persist(next); recovered++
  }
  return recovered
}

export function publicDirectorAnimationExport(record: DirectorAnimationExportRecord): Omit<DirectorAnimationExportRecord, 'ownerSub' | 'requestHash'> & { downloadUrl: string | null } {
  const { ownerSub: _owner, requestHash: _hash, path, ...rest } = record
  const downloadUrl = path ? `/media/${path.split('/').map(encodeURIComponent).join('/')}` : null
  return { ...rest, path, downloadUrl }
}
