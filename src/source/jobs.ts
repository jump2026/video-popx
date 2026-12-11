/**
 * 媒体任务的本地台账：本地请求 ↔ Idempotency-Key ↔ 源站 pj_ 任务号。
 *
 * 为什么要落库：源站的幂等是「同键同体拿回同一个任务」。键要是只在内存里，进程在「已发出、没拿到回执」
 * 那一刻重启，再提交只能换新键 —— 那正是 submission_unknown 说的「不要换新键重提」。
 * 所以先写台账再发请求，重启后同一个本地请求（localRef）拿回原来那把键。
 *
 * 台账也是受保护媒体路由的权限依据：某个源站任务的产物，只给提交它的那个本地用户。
 */
import { createHash, randomUUID } from 'node:crypto'
import { db } from '../db/index.ts'
import { sourceJob, sourceMediaSubmit } from './client.ts'
import { SourceError, sourceErrorOf } from './errors.ts'
import type { MediaKind, SourceJob } from './types.ts'
import { currentConnection } from './config.ts'
import { JOB_ID } from './routes.ts'

db.exec(`CREATE TABLE IF NOT EXISTS source_jobs (
  idempotencyKey TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  ownerSub TEXT NOT NULL,
  localRef TEXT NOT NULL DEFAULT '',
  bodyHash TEXT NOT NULL,
  sourceJobId TEXT,
  state TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
)`)
db.exec('CREATE INDEX IF NOT EXISTS idx_source_jobs_job ON source_jobs(sourceJobId)')
db.exec('CREATE INDEX IF NOT EXISTS idx_source_jobs_ref ON source_jobs(ownerSub, localRef)')
const columns = new Set(db.prepare('PRAGMA table_info(source_jobs)').all().map(c => c.name))
if (!columns.has('requestBody')) db.exec('ALTER TABLE source_jobs ADD COLUMN requestBody TEXT')
if (!columns.has('connectionId')) db.exec('ALTER TABLE source_jobs ADD COLUMN connectionId TEXT')
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_source_jobs_local ON source_jobs(ownerSub,kind,localRef) WHERE localRef <> ''")

interface Row {
  idempotencyKey: string
  kind: string
  ownerSub: string
  localRef: string
  bodyHash: string
  sourceJobId: string | null
  state: string
  requestBody: string | null
  connectionId: string | null
}

/** 字段顺序不影响（源站也是这么判同体的） */
const stable = (x: unknown): unknown => Array.isArray(x)
  ? x.map(stable)
  : x && typeof x === 'object'
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, stable((x as Record<string, unknown>)[k])]))
    : x
const digest = (body: unknown) => createHash('sha256').update(JSON.stringify(stable(body))).digest('hex')

const rowOf = (key: string) => db.prepare('SELECT * FROM source_jobs WHERE idempotencyKey = ?').get(key) as Row | undefined
// 换源站 / 换账号后不能拿旧台账向新账号重提；轮换时由管理员核对在途任务。
const connectionId = () => { const c = currentConnection(); return c ? digest([c.baseUrl, c.skey]) : '' }
const inFlight = new Map<string, Promise<SourceJob>>()

function assertConnection(row: Row) {
  if (!row.connectionId || row.connectionId !== connectionId()) throw new SourceError('source_connection_changed', 409, '源站连接已变更，不能用新连接重提或读取旧任务，请管理员核对原连接')
}

function setState(key: string, state: string, sourceJobId?: string) {
  db.prepare('UPDATE source_jobs SET state = ?, sourceJobId = COALESCE(?, sourceJobId), updatedAt = ? WHERE idempotencyKey = ?')
    .run(state, sourceJobId ?? null, Date.now(), key)
}

/** 这个本地请求以前用过的键（没提交过就是 null）。重启后续提交用它 */
export function keyForLocalRef(ownerSub: string, localRef: string, kind?: MediaKind): string | null {
  if (!localRef) return null
  const r = db.prepare('SELECT idempotencyKey FROM source_jobs WHERE ownerSub = ? AND localRef = ? AND (? IS NULL OR kind = ?) ORDER BY createdAt DESC LIMIT 1')
    .get(ownerSub, localRef, kind ?? null, kind ?? null) as { idempotencyKey: string } | undefined
  return r?.idempotencyKey ?? null
}

/**
 * 提交一个媒体任务。key 不给就生成一把新的、先落台账再发。
 * 同键不同体（或不同人）在本地就拒，不打源站。
 */
export async function submitMediaJob(o: {
  kind: MediaKind
  body: Record<string, unknown>
  ownerSub: string
  localRef?: string
  key?: string
  signal?: AbortSignal
}): Promise<SourceJob> {
  const localKey = keyForLocalRef(o.ownerSub, o.localRef ?? '', o.kind)
  if (o.key && localKey && o.key !== localKey) throw sourceErrorOf('idempotency_conflict', 409)
  const key = localKey ?? o.key ?? `oss-${randomUUID()}`
  const hash = digest(o.body)
  const prior = rowOf(key)
  if (prior && (prior.ownerSub !== o.ownerSub || prior.kind !== o.kind || prior.bodyHash !== hash)) {
    throw sourceErrorOf('idempotency_conflict', 409)
  }
  if (prior) assertConnection(prior)
  if (!prior) {
    const t = Date.now()
    db.prepare('INSERT INTO source_jobs (idempotencyKey,kind,ownerSub,localRef,bodyHash,sourceJobId,state,createdAt,updatedAt,requestBody,connectionId) VALUES (?,?,?,?,?,NULL,?,?,?,?,?)')
      .run(key, o.kind, o.ownerSub, o.localRef ?? '', hash, 'submitting', t, t, JSON.stringify(o.body), connectionId())
  }
  const pending = inFlight.get(key)
  if (pending) return pending
  const request = (async () => {
  try {
    const job = prior?.sourceJobId ? await refreshJob(prior.sourceJobId) : await sourceMediaSubmit(o.kind, o.body, key, o.signal)
    if (!JOB_ID.test(job.id) || job.kind !== o.kind) throw new SourceError('provider_unavailable', 502, '源站任务响应格式不符合契约，请用原请求核对，不要新建任务')
    setState(key, job.state, job.id)
    return job
  } catch (e) {
    // submission_unknown / provider_rejected 带 jobId：记下来，用同一把键再发会拿回它
    if (e instanceof SourceError) {
      const notSubmitted = ['model_temporarily_unavailable', 'channel_unavailable'].includes(e.code) && e.extra.submitted === false && !e.extra.jobId
      const state = e.status >= 500 && !notSubmitted && e.code !== 'release_draining' ? 'submission_unknown' : e.code
      setState(key, state, typeof e.extra.jobId === 'string' ? e.extra.jobId : undefined)
    }
    else setState(key, 'unknown')
    throw e
  }
  })()
  inFlight.set(key, request)
  try { return await request } finally { inFlight.delete(key) }
}

/** 查一次源站任务状态并更新台账 */
export async function refreshJob(sourceJobId: string): Promise<SourceJob> {
  assertKnownJob(sourceJobId)
  const job = await sourceJob(sourceJobId)
  if (job.id !== sourceJobId) throw sourceErrorOf('resource_forbidden', 403)
  db.prepare('UPDATE source_jobs SET state = ?, updatedAt = ? WHERE sourceJobId = ?').run(job.state, Date.now(), sourceJobId)
  return job
}

/** 后台收件也只能读取本实例台账里的任务；不接受任意 pj_ 代理。 */
export function assertKnownJob(sourceJobId: string): void {
  const row = db.prepare('SELECT * FROM source_jobs WHERE sourceJobId = ? LIMIT 1').get(sourceJobId) as Row | undefined
  if (!row) throw sourceErrorOf('resource_forbidden', 403)
  assertConnection(row)
}

/** 中断提交后从落盘的原请求续接，始终沿用原键和原请求体。 */
export function resumeMediaJob(ownerSub: string, localRef: string): Promise<SourceJob> {
  const row = db.prepare('SELECT * FROM source_jobs WHERE ownerSub=? AND localRef=? LIMIT 1').get(ownerSub, localRef) as Row | undefined
  if (!row?.requestBody) throw sourceErrorOf('not_found', 404)
  return submitMediaJob({ ownerSub, localRef, kind: row.kind as MediaKind, key: row.idempotencyKey, body: JSON.parse(row.requestBody) })
}

/** 这个本地用户提交过这个源站任务吗（受保护媒体路由的判据） */
export function ownsJob(ownerSub: string, sourceJobId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM source_jobs WHERE sourceJobId = ? AND ownerSub = ? LIMIT 1').get(sourceJobId, ownerSub))
}

/** 只恢复已经收到的回执；启动巡检绝不把未知提交重新 POST。 */
export function knownMediaReceipts(): { ownerSub: string; localRef: string; sourceJobId: string }[] {
  return (db.prepare("SELECT * FROM source_jobs WHERE sourceJobId IS NOT NULL AND localRef <> ''").all() as unknown as Row[])
    .filter(row => { try { assertConnection(row); return JOB_ID.test(row.sourceJobId!) } catch { return false } })
    .map(row => ({ ownerSub: row.ownerSub, localRef: row.localRef, sourceJobId: row.sourceJobId! }))
}

/** 新建请求前拦住同卡的在途/未知任务；本地超时或闸过期不能证明源站已经结束。 */
export function unresolvedMediaRequest(nodeId: string): string | null {
  const row = db.prepare(`SELECT j.localRef FROM source_jobs j JOIN artifacts a ON a.id=j.localRef
    WHERE a.nodeId=? AND j.state IN ('submitting','running','submission_unknown','unknown','source_unreachable','source_timeout','provider_unavailable','internal_error')
    ORDER BY j.createdAt DESC LIMIT 1`).get(nodeId) as { localRef: string } | undefined
  return row?.localRef ?? null
}
