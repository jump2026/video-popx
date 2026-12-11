import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from '../config.ts'
import { planDirectorCanvasPipeline, type DirectorCanvasPipelinePlan } from './director-reference-draft.ts'

export type DirectorPipelineStepId = DirectorCanvasPipelinePlan['steps'][number]['id']
export type DirectorPipelineStepStatus = 'pending' | 'running' | 'needs_browser_capture' | 'needs_browser_preview' | 'needs_review' | 'completed' | 'skipped' | 'failed'
export type DirectorPipelineStatus = 'queued' | 'running' | 'needs_browser_capture' | 'needs_browser_preview' | 'needs_review' | 'completed' | 'failed' | 'cancelled'
export interface DirectorPipelineScope { filmId: string; canvasId: string; nodeId: string }

export interface DirectorPipelineStep {
  id: DirectorPipelineStepId
  /** Immutable child idempotency key, even when taskId becomes an actual job ID. */
  requestId: string
  taskId: string
  status: DirectorPipelineStepStatus
  output: Record<string, unknown> | null
  error: string | null
  warnings: string[]
  attempts: number
  updatedAt: number
}

export interface DirectorPipelineRecord extends Omit<DirectorCanvasPipelinePlan, 'steps'> {
  id: string
  ownerSub: string
  requestHash: string
  options: Record<string, unknown>
  currentRevision: number
  status: DirectorPipelineStatus
  steps: DirectorPipelineStep[]
  error: string | null
  warnings: string[]
  createdAt: number
  updatedAt: number
}

export type PublicDirectorPipeline = Omit<DirectorPipelineRecord, 'ownerSub' | 'requestHash'>
export type CreateDirectorPipelineInput = Parameters<typeof planDirectorCanvasPipeline>[0] & {
  ownerSub: string
  options?: Record<string, unknown>
}
export interface DirectorPipelineStepPatch {
  status: DirectorPipelineStepStatus
  taskId?: string
  output?: Record<string, unknown> | null
  error?: string | null
  warnings?: string[]
  /** New saved revision after an authorized import; revisions only move forward. */
  revision?: number
}

const root = resolve(config.dataDir, 'director-pipelines')
const idRe = /^[A-Za-z0-9_-]{1,120}$/
const stepIds: DirectorPipelineStepId[] = ['analyze-reference', 'extract-performance', 'retarget-motion', 'preview', 'export-animation']
const stepStatuses: DirectorPipelineStepStatus[] = ['pending', 'running', 'needs_browser_capture', 'needs_browser_preview', 'needs_review', 'completed', 'skipped', 'failed']
const statuses: DirectorPipelineStatus[] = ['queued', 'running', 'needs_browser_capture', 'needs_browser_preview', 'needs_review', 'completed', 'failed', 'cancelled']
const clone = <T>(value: T): T => structuredClone(value)
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const done = (step: DirectorPipelineStep): boolean => step.status === 'completed' || step.status === 'skipped'
const file = (id: string): string => resolve(root, `${id}.json`)

function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isObject(value)) return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  throw new Error('导演台编排参数必须是有效 JSON')
}

function jsonObject(value: unknown, label: string, maxBytes: number): Record<string, unknown> {
  if (!isObject(value)) throw new Error(`${label}无效`)
  let json: string
  try { json = canonical(value) } catch { throw new Error(`${label}必须是有效 JSON`) }
  if (Buffer.byteLength(json) > maxBytes) throw new Error(`${label}超过保存预算`)
  return JSON.parse(json) as Record<string, unknown>
}

function valid(value: unknown): value is DirectorPipelineRecord {
  if (!isObject(value)) return false
  return typeof value.id === 'string' && idRe.test(value.id) && typeof value.ownerSub === 'string'
    && typeof value.requestId === 'string' && typeof value.requestHash === 'string'
    && typeof value.filmId === 'string' && typeof value.canvasId === 'string' && typeof value.nodeId === 'string'
    && statuses.includes(value.status as DirectorPipelineStatus)
    && Number.isSafeInteger(value.baseRevision) && Number.isSafeInteger(value.currentRevision)
    && Array.isArray(value.steps) && value.steps.length === stepIds.length
    && value.steps.every((step, index) => isObject(step) && step.id === stepIds[index]
      && typeof step.requestId === 'string' && typeof step.taskId === 'string'
      && stepStatuses.includes(step.status as DirectorPipelineStepStatus)
      && (step.output === null || isObject(step.output)) && Array.isArray(step.warnings))
}

function read(id: string): DirectorPipelineRecord | null {
  if (!idRe.test(id)) return null
  try { const value: unknown = JSON.parse(readFileSync(file(id), 'utf8')); return valid(value) ? value : null } catch { return null }
}

function all(): DirectorPipelineRecord[] {
  if (!existsSync(root)) return []
  return readdirSync(root).filter(name => /^[A-Za-z0-9_-]{1,120}[.]json$/.test(name)).flatMap(name => {
    const row = read(name.slice(0, -5)); return row ? [row] : []
  }).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
}

function persist(row: DirectorPipelineRecord): void {
  mkdirSync(root, { recursive: true })
  const target = file(row.id), temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
  writeFileSync(temporary, JSON.stringify(row), { mode: 0o600 })
  renameSync(temporary, target)
}

function inScope(row: DirectorPipelineRecord, ownerSub: string, scope?: DirectorPipelineScope): boolean {
  return row.ownerSub === ownerSub && (!scope || row.filmId === scope.filmId && row.canvasId === scope.canvasId && row.nodeId === scope.nodeId)
}

function requireRecord(id: string, ownerSub: string, scope?: DirectorPipelineScope): DirectorPipelineRecord {
  const row = read(id)
  if (!row || !inScope(row, ownerSub, scope)) throw new Error('当前工程没有此导演台编排任务')
  return row
}

function aggregate(row: DirectorPipelineRecord): void {
  row.warnings = [...new Set(row.steps.flatMap(step => step.warnings))]
  const failure = row.steps.find(step => step.status === 'failed')
  row.error = failure?.error ?? null
  if (row.status === 'cancelled') return
  if (failure) row.status = 'failed'
  else if (row.steps.every(done)) row.status = 'completed'
  else if (row.steps.some(step => step.status === 'needs_browser_capture')) row.status = 'needs_browser_capture'
  else if (row.steps.some(step => step.status === 'needs_browser_preview')) row.status = 'needs_browser_preview'
  else if (row.steps.some(step => step.status === 'needs_review')) row.status = 'needs_review'
  else if (row.steps.some(step => step.status === 'running')) row.status = 'running'
  else row.status = 'queued'
}

/** Durable orchestration journal. The runner owns media work and authorization;
 * this boundary preserves child IDs and prior outputs through interruption. */
export const directorPipelines = {
  create(input: CreateDirectorPipelineInput): { pipeline: DirectorPipelineRecord; replayed: boolean; conflict: boolean } {
    if (typeof input.ownerSub !== 'string' || !input.ownerSub.trim() || input.ownerSub.length > 500) throw new Error('导演台编排用户无效')
    const plan = planDirectorCanvasPipeline(input)
    const options = jsonObject(input.options ?? {}, '导演台编排选项', 64_000)
    const requestHash = createHash('sha256').update(canonical({ plan, options, scene: input.scene })).digest('hex')
    const prior = all().find(row => row.ownerSub === input.ownerSub && row.requestId === plan.requestId)
    if (prior) return { pipeline: clone(prior), replayed: true, conflict: prior.requestHash !== requestHash }
    const now = Date.now()
    const row: DirectorPipelineRecord = {
      ...plan, id: `dpipe_${randomUUID().replaceAll('-', '')}`, ownerSub: input.ownerSub, requestHash,
      options, currentRevision: plan.baseRevision, status: 'queued', error: null, warnings: [],
      steps: plan.steps.map(step => ({ ...step, requestId: step.taskId, output: null, error: null, warnings: [], attempts: 0, updatedAt: now })),
      createdAt: now, updatedAt: now,
    }
    persist(row)
    return { pipeline: clone(row), replayed: false, conflict: false }
  },

  get(id: string, ownerSub: string, scope?: DirectorPipelineScope): DirectorPipelineRecord | null {
    const row = read(id)
    return row && inScope(row, ownerSub, scope) ? clone(row) : null
  },

  findRequest(requestId: string, ownerSub: string, scope?: DirectorPipelineScope): DirectorPipelineRecord | null {
    const row = all().find(item => item.requestId === requestId && inScope(item, ownerSub, scope))
    return row ? clone(row) : null
  },

  list(input: { ownerSub: string; filmId?: string; canvasId?: string; nodeId?: string }): DirectorPipelineRecord[] {
    return all().filter(row => row.ownerSub === input.ownerSub && (!input.filmId || row.filmId === input.filmId)
      && (!input.canvasId || row.canvasId === input.canvasId) && (!input.nodeId || row.nodeId === input.nodeId)).map(clone)
  },

  updateStep(id: string, ownerSub: string, stepId: DirectorPipelineStepId, patch: DirectorPipelineStepPatch, scope?: DirectorPipelineScope): DirectorPipelineRecord {
    const row = requireRecord(id, ownerSub, scope)
    const index = row.steps.findIndex(step => step.id === stepId), step = row.steps[index]
    if (!step || !stepStatuses.includes(patch.status)) throw new Error('导演台编排步骤或状态无效')
    if (row.status === 'cancelled') throw new Error('导演台编排已取消')
    if (row.steps.slice(0, index).some(previous => !done(previous))) throw new Error('导演台编排前一步尚未完成')
    if (done(step)) {
      // A late callback can acknowledge the same result, but cannot replace it.
      if (patch.status === step.status && (patch.output === undefined || canonical(patch.output) === canonical(step.output))
        && (patch.taskId === undefined || patch.taskId === step.taskId)
        && (patch.revision === undefined || patch.revision === row.currentRevision)) return clone(row)
      throw new Error('导演台编排已完成的步骤不可覆盖')
    }
    if (step.status === 'failed') throw new Error('请先重试失败的导演台编排任务')
    if (patch.status === 'pending' && step.status !== 'pending') throw new Error('运行中的导演台步骤不能重置')
    if (patch.status === 'needs_browser_capture' && step.id !== 'retarget-motion' && step.id !== 'preview') throw new Error('此导演台步骤不需要浏览器采集')
    if (patch.status === 'needs_browser_preview' && step.id !== 'preview') throw new Error('此导演台步骤不需要浏览器预演')
    if (patch.taskId !== undefined && !idRe.test(patch.taskId)) throw new Error('导演台子任务 ID 无效')
    if (patch.revision !== undefined && (!Number.isSafeInteger(patch.revision) || patch.revision < row.currentRevision)) throw new Error('导演台场景修订不能回退')
    const output = patch.output === undefined ? step.output : patch.output === null ? null : jsonObject(patch.output, '导演台步骤结果', 12_000_000)
    if (output) {
      for (const key of ['filmId', 'canvasId', 'nodeId'] as const) {
        if (output[key] !== undefined && output[key] !== row[key]) throw new Error('导演台步骤结果不属于当前工程')
      }
    }
    if (patch.warnings !== undefined && (!Array.isArray(patch.warnings) || patch.warnings.some(warning => typeof warning !== 'string'))) throw new Error('导演台步骤警告无效')
    if (patch.error !== undefined && patch.error !== null && typeof patch.error !== 'string') throw new Error('导演台步骤错误无效')
    if (patch.status === 'running' && step.status !== 'running') step.attempts++
    step.status = patch.status
    if (patch.taskId !== undefined) step.taskId = patch.taskId
    step.output = output
    step.error = patch.status === 'failed' ? (patch.error || '导演台编排步骤失败').slice(0, 1000) : null
    if (patch.warnings !== undefined) step.warnings = [...new Set(patch.warnings)].slice(0, 100).map(warning => warning.slice(0, 1000))
    if (patch.revision !== undefined) row.currentRevision = patch.revision
    step.updatedAt = row.updatedAt = Date.now()
    aggregate(row); persist(row)
    return clone(row)
  },

  retry(id: string, ownerSub: string, scope?: DirectorPipelineScope): DirectorPipelineRecord {
    const row = requireRecord(id, ownerSub, scope)
    if (row.status !== 'failed') return clone(row)
    for (const step of row.steps) if (step.status === 'failed') { step.status = 'pending'; step.error = null; step.updatedAt = Date.now() }
    row.updatedAt = Date.now()
    aggregate(row); persist(row)
    return clone(row)
  },

  cancel(id: string, ownerSub: string, scope?: DirectorPipelineScope): DirectorPipelineRecord {
    const row = requireRecord(id, ownerSub, scope)
    if (row.status === 'completed' || row.status === 'cancelled') return clone(row)
    row.status = 'cancelled'; row.updatedAt = Date.now()
    persist(row)
    return clone(row)
  },

  /** Run once at process startup, before accepting work. Running steps retain
   * taskId/output; the runner must query that child before creating any work. */
  recover(): number {
    let count = 0
    for (const row of all()) {
      if (row.status !== 'running') continue
      for (const step of row.steps) if (step.status === 'running') {
        step.status = 'pending'
        step.warnings = [...new Set([...step.warnings, '服务重启后将查询原子任务并恢复，不重复提交已创建任务'])]
        step.updatedAt = Date.now()
      }
      row.updatedAt = Date.now(); aggregate(row); persist(row); count++
    }
    return count
  },
}

export function publicDirectorPipeline(record: DirectorPipelineRecord): PublicDirectorPipeline {
  const { ownerSub: _owner, requestHash: _hash, ...rest } = clone(record)
  // Status is a compact journal view. Undo batches can contain a complete
  // prior scene (including dense baked keys), so keep them private here and
  // return them only from the explicit apply response.
  for (const step of rest.steps) if (step.output) delete step.output.undo
  return rest
}
