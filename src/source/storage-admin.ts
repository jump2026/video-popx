/** Owner-only storage views/actions. HTTP session/JSON gates live in server.ts. */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { db, storedFiles, type StoredFile } from '../db/index.ts'
import { localOf, listPage, pull, restoreObject, restoreStatus, storageStatus, usage } from '../gateway/storage.ts'
import { publicStatus, storageConnectionIdentity } from './config.ts'
import { SourceError } from './errors.ts'
import { previewStorageMigration } from './storage-migration.ts'

// Short-lived page binding, not a key hash. Old tabs cannot act on a replacement connection.
let boundIdentity = '', revision = ''
function currentRevision() {
  const identity = storageConnectionIdentity() ?? ''
  if (identity !== boundIdentity || !revision) { boundIdentity=identity;revision=randomBytes(16).toString('hex') }
  return revision
}
function assertRevision(expected:unknown) {
  if (typeof expected !== 'string' || expected !== currentRevision()) throw new SourceError('source_connection_changed',409,'连接已变化或页面已过期，请刷新云存储后重试')
}
function safeError(e:unknown) {
  return e instanceof SourceError ? e.toJSON().error : {code:'storage_unavailable',message:'存储查询未完成，本地文件保留'}
}
function offsetOf(raw:string|null) {
  if (raw !== null && !/^\d{1,9}$/.test(raw)) throw new SourceError('invalid_request',400,'分页参数不合法')
  return Number(raw || 0)
}
export async function storageOverview(rawOffset:string|null) {
  const offset = offsetOf(rawOffset)
  let status:Awaited<ReturnType<typeof storageStatus>>|null=null, statusError:ReturnType<typeof safeError>|null=null
  try { status=await storageStatus() } catch(e) { statusError=safeError(e) }
  const expected=currentRevision(), identity=storageConnectionIdentity()
  const rows=identity ? db.prepare('SELECT key,objectId,size,state,error,uploadedAt FROM source_storage_objects WHERE identity=? AND current=1 ORDER BY key LIMIT 30 OFFSET ?').all(identity,offset) as unknown as StoredFile[] : []
  const states=identity ? db.prepare('SELECT state,COUNT(*) AS count,SUM(size) AS bytes FROM source_storage_objects WHERE identity=? AND current=1 GROUP BY state').all(identity) as unknown as {state:string;count:number;bytes:number}[] : []
  const queue=identity ? Number(db.prepare('SELECT COUNT(*) AS n FROM source_archive_queue WHERE identity=?').get(identity)?.n ?? 0) : 0
  const total=states.reduce((n,r)=>n+r.count,0)
  let remoteUsage:Awaited<ReturnType<typeof usage>>|null=null, usageError:ReturnType<typeof safeError>|null=null
  if (status?.readable) {
    try { remoteUsage=await usage() } catch(e) { usageError=safeError(e) }
  }
  assertRevision(expected)
  const source=publicStatus()
  return {revision:expected,status,statusError,usage:remoteUsage,usageError,
    connection:{configured:source.configured,state:source.state,workspaceLabel:source.workspaceLabel},
    local:{total,queue,states,offset,hasMore:offset+rows.length<total,items:rows.map(r=>({
      key:r.key,objectId:r.objectId,size:r.size,state:r.state,uploadedAt:r.uploadedAt,
      error:typeof r.error==='string' && /^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(r.error) ? r.error : r.error ? 'storage_archive_failed' : null,
      localAvailable:existsSync(localOf(r.key)),
    }))}}
}
export async function storageObjects(marker:string|null,expected:string|null) {
  assertRevision(expected)
  const status=await storageStatus();assertRevision(expected)
  if (!status.readable) throw new SourceError('storage_unavailable',409,status.reason)
  const page=await listPage(marker || undefined);assertRevision(expected)
  return page
}
export async function storageAdminAction(action:string,body:Record<string,unknown>) {
  assertRevision(body.revision)
  if (action==='migration-preview') {
    const plan=await previewStorageMigration();assertRevision(body.revision)
    return {...plan,files:plan.files.slice(0,30),total:plan.files.length,truncated:plan.files.length>30}
  }
  if (!['pull','restore','restore-status'].includes(action)) throw new SourceError('invalid_request',400,'未知存储操作')
  const status=await storageStatus();assertRevision(body.revision)
  if (!(action==='restore' ? status.supported : status.readable && status.archiveEnabled)) throw new SourceError('storage_unavailable',409,status.reason || '源站存储不可用')
  if (typeof body.key!=='string') throw new SourceError('invalid_request',400,'请选择归档记录')
  const row=storedFiles.get(body.key)
  if (!row || !body.objectId || row.objectId!==body.objectId) throw new SourceError('object_not_ready',409,'归档记录已变化或尚未就绪，请刷新后重试')
  if (action==='pull') { await pull(row.key);assertRevision(body.revision);return {localAvailable:true} }
  const result=action==='restore' ? await restoreObject(row.key,1,'Standard') : await restoreStatus(row.key)
  assertRevision(body.revision)
  return result
}
