/** Private source storage adapter. No provider credentials, URLs, redirects, or direct fallback. */
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rm, stat } from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { config } from '../config.ts'
import { storedFiles, type StoredFile } from '../db/index.ts'
import { currentConnection, storageConnectionIdentity } from '../source/config.ts'
import { sourceCapabilities, sourceSelf, sourceObjectUpload, sourceObject, sourceObjectList, sourceObjectContent,
  sourceObjectDelete, sourceObjectRestore, sourceObjectRestoreStatus, sourceStorageUsage } from '../source/client.ts'
import { SourceError, sourceErrorOf } from '../source/errors.ts'
import { OBJECT_ID, paths, storageKey } from '../source/routes.ts'

export { fileArchiveStatus as archiveStatus } from '../db/index.ts'
export { SourceError as StorageError } from '../source/errors.ts'
export const OBJECT_BYTES = 524288000
export interface StoredObject {
  id: string; key: string; size: number; mimeType: string; sha256: string
  state: string; origin: string; createdAt: number | string; updatedAt: number | string
  contentPath: string; error: string | null
}
const invalid = () => new SourceError('storage_contract_error', 502, '源站存储响应不符合契约，本地副本已保留')
const safeCode = (v: unknown): string | null => typeof v === 'string' && /^[A-Z][A-Z0-9_]{0,127}$/.test(v) ? v : null
export function objectView(raw: unknown): StoredObject {
  const r = raw as StoredObject | null
  if (!r || !OBJECT_ID.test(r.id) || typeof r.key !== 'string' || !Number.isSafeInteger(r.size) || r.size < 0
    || !['pending','uploading','ready','failed','deleting','deleted'].includes(r.state)
    || !['client','asset','job'].includes(r.origin) || typeof r.sha256 !== 'string'
    || (r.state === 'ready' && !/^[a-f0-9]{64}$/.test(r.sha256))) throw invalid()
  storageKey(r.key)
  return { id: r.id, key: r.key, size: r.size, mimeType: typeof r.mimeType === 'string' ? r.mimeType : 'application/octet-stream',
    sha256: r.sha256, state: r.state, origin: r.origin, createdAt: r.createdAt, updatedAt: r.updatedAt,
    contentPath: paths.storageContent(r.id), error: safeCode(r.error) }
}
export function keyOf(relPath: string): string { return storageKey(relPath) }
export function localOf(key: string): string {
  keyOf(key)
  const file = resolve(config.dataDir, key)
  const rel = relative(config.dataDir, file)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw sourceErrorOf('invalid_request', 400, { field: 'key' })
  return file
}
function assertIdentity(identity: string) {
  if (storageConnectionIdentity() !== identity) throw new SourceError('source_connection_changed', 409, '源站连接或工作空间已变化，请在当前连接下重新操作')
}
async function identity(): Promise<string> {
  let id = storageConnectionIdentity()
  if (!id) { await sourceSelf(); id = storageConnectionIdentity() }
  if (!id) throw new SourceError('source_connection_unverified', 409, '请先在后台校验源站连接和工作空间')
  return id
}
export async function storageStatus() {
  if (!currentConnection()) return { configured: false, supported: false, readable:false, archiveEnabled:false, protocolSupported:false, missingScopes:['storage:read','storage:write'], reason: '请在后台配置私有源站 skey（storage:read / storage:write）', sourceVersion: '' }
  const id = await identity()
  const caps = await sourceCapabilities(true) as { sourceVersion?: unknown; version?: unknown; features?: { storageArchive?: boolean } }
  const self = await sourceSelf()
  assertIdentity(id)
  const missing = ['storage:read','storage:write'].filter(s => !self.scopes?.includes(s))
  const version = typeof caps?.sourceVersion === 'string' && caps.sourceVersion ? caps.sourceVersion : typeof caps?.version === 'string' ? caps.version : ''
  const protocolSupported = /^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(version) && version.localeCompare('2026.10.30.2','en',{numeric:true}) >= 0
  const archiveEnabled = caps?.features?.storageArchive === true
  const supported = archiveEnabled && protocolSupported && !missing.length
  return { configured: true, supported, readable:protocolSupported && !missing.includes('storage:read'), archiveEnabled, protocolSupported, missingScopes:missing, sourceVersion: version,
    reason: missing.length ? '源站 skey 缺少权限：' + missing.join(', ') : supported ? '' : '源站未声明归档协议 2026.10.30.2 或 storageArchive 未启用；本地文件会保留' }
}
/** Streaming content hash, also used before eviction; same size alone never proves same content. */
export async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
async function regularFile(file: string) {
  if (!(await lstat(file)).isFile()) throw sourceErrorOf('invalid_request', 400, { field: 'file' })
  return stat(file)
}
async function contained(file: string) {
  const root = await realpath(config.dataDir), target = await realpath(file)
  const rel = relative(root, target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw sourceErrorOf('invalid_request', 400, { field: 'file' })
}
export async function upload(relPath: string) {
  const file = localOf(relPath)
  await contained(file)
  return uploadFile(keyOf(relPath), file)
}
export async function uploadFile(key: string, file: string): Promise<{ key: string; size: number; objectId: string }> {
  keyOf(key)
  const id = await identity()
  const info = await regularFile(file)
  if (info.size > OBJECT_BYTES) throw new SourceError('payload_too_large', 413, '源站归档单文件上限为 500MiB，本地文件已保留')
  const sha256 = await hashFile(file)
  const logicalKey = 'files/' + key + '/' + sha256
  const row: StoredFile = { key, logicalKey, objectId: null, sha256, size: info.size, state: 'pending', error: null,
    uploadedAt: 0, localMtimeMs: info.mtimeMs, localCtimeMs: info.ctimeMs }
  assertIdentity(id)
  // Persist intent before POST. Manual replay uses exactly the same immutable key and bytes.
  storedFiles.record(id, row)
  const fileHandle = await open(file, 'r')
  const stream = fileHandle.createReadStream({ start: 0, autoClose: false })
  try {
    assertIdentity(id)
    const object = objectView(await sourceObjectUpload(logicalKey, stream, info.size))
    assertIdentity(id)
    if (object.key !== logicalKey || object.size !== info.size || (object.state === 'ready' && object.sha256 !== sha256)) throw invalid()
    row.objectId = object.id; row.state = object.state; row.error = object.error
    if (object.state !== 'ready') { storedFiles.record(id,row); throw sourceErrorOf('object_not_ready',409) }
    const after = await regularFile(file)
    if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs || after.ino !== info.ino) {
      throw new SourceError('local_file_changed',409,'本地文件在归档期间发生变化，请保留文件并重新归档当前版本')
    }
    row.uploadedAt = Date.now()
    storedFiles.record(id, row)
    return { key, size: info.size, objectId: object.id }
  } catch (error) {
    if (storageConnectionIdentity() === id && !['uploading','failed','deleting','deleted'].includes(row.state) && !(error instanceof SourceError && error.code === 'object_not_ready')) {
      row.state = 'failed'; row.error = error instanceof SourceError ? error.code : 'storage_upload_failed'
      storedFiles.record(id, row)
    }
    throw error
  } finally { stream.destroy(); await fileHandle.close() }
}
async function mapped(key: string) {
  const id = await identity(), row = storedFiles.get(keyOf(key))
  if (!row?.objectId) throw new SourceError('storage_mapping_missing',409,'当前源站工作空间没有已确认的对象映射，请保留或迁移本地文件')
  return { id, row }
}
function matches(row: StoredFile, object: StoredObject) {
  return object.id === row.objectId && object.key === row.logicalKey && object.state === 'ready' && object.size === row.size && object.sha256 === row.sha256
}
export async function verifyReady(key: string): Promise<boolean> {
  const { id, row } = await mapped(key)
  const object = objectView(await sourceObject(row.objectId!))
  assertIdentity(id)
  if (!matches(row, object)) return false
  return storedFiles.get(key)?.logicalKey === row.logicalKey
}
/** Eviction checks source confirmation AND streamed local hash; no signed URL or cloud delete. */
export async function evictable(key: string): Promise<boolean> {
  const { id, row } = await mapped(key)
  if (!await verifyReady(key)) return false
  const file = localOf(key)
  await contained(file)
  if (await hashFile(file) !== row.sha256) return false
  assertIdentity(id)
  return storedFiles.get(key)?.logicalKey === row.logicalKey
}
export async function pull(relPath: string): Promise<string> {
  const file = localOf(relPath)
  try { await regularFile(file); await contained(file); return file }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  const { id, row } = await mapped(relPath)
  const object = objectView(await sourceObject(row.objectId!))
  assertIdentity(id)
  if (!matches(row, object)) throw sourceErrorOf('object_not_ready',409)
  const response = await sourceObjectContent(row.objectId!)
  if (!response.body) throw invalid()
  await mkdir(dirname(file), { recursive: true })
  // A symlinked parent must never let source content escape DATA_DIR.
  await contained(dirname(file))
  const tmp = file + '.part-' + randomBytes(8).toString('hex')
  const hash = createHash('sha256'); let size = 0
  const verify = new Transform({ transform(chunk: Buffer, _encoding, cb) {
    size += chunk.length; hash.update(chunk)
    cb(size > row.size ? invalid() : null, chunk)
  } })
  try {
    await pipeline(Readable.fromWeb(response.body as never), verify, createWriteStream(tmp, { flags: 'wx', mode: 0o600 }))
    if (size !== row.size || hash.digest('hex') !== row.sha256) throw invalid()
    assertIdentity(id)
    if (storedFiles.get(relPath)?.logicalKey !== row.logicalKey) throw sourceErrorOf('object_conflict',409)
    try { await lstat(file); return file } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
    await rename(tmp,file)
    const local = await stat(file)
    storedFiles.record(id, { ...row, localMtimeMs:local.mtimeMs, localCtimeMs:local.ctimeMs })
    return file
  } finally { await rm(tmp,{force:true}) }
}
/** Explicit remote deletion; history stays durable including failed deleting states. */
export async function remove(key: string): Promise<void> {
  keyOf(key)
  const id = await identity()
  const versions = storedFiles.versions(key)
  if (!versions.length) throw new SourceError('storage_mapping_missing',409,'当前连接没有对象映射，不能宣称云端删除成功')
  for (const row of versions) {
    if (row.state === 'deleted') continue
    if (!row.objectId) throw new SourceError('storage_mapping_unconfirmed',409,'归档映射尚未确认，请先按原逻辑键核对源站对象；本地原文件保留')
    assertIdentity(id)
    storedFiles.update(id,row.logicalKey,'deleting')
    try {
      await sourceObjectDelete(row.objectId)
      const object = objectView(await sourceObject(row.objectId))
      assertIdentity(id)
      if (object.id !== row.objectId || object.key !== row.logicalKey || object.state !== 'deleted') throw invalid()
      storedFiles.update(id,row.logicalKey,'deleted')
    } catch (e) {
      storedFiles.update(id,row.logicalKey,'deleting',e instanceof SourceError ? e.code : 'storage_delete_failed')
      throw e
    }
  }
}
/** Opaque source marker, never an offset; reject malformed/stuck pagination. */
export async function list(prefix = ''): Promise<StoredObject[]> {
  const id = await identity(), all: StoredObject[] = [], seen = new Set<string>()
  let marker: string | undefined
  do {
    const r = await sourceObjectList({ prefix, marker, limit: 200 }) as { items?: unknown[]; hasMore?: boolean; nextMarker?: string | null }
    assertIdentity(id)
    if (!Array.isArray(r?.items) || typeof r.hasMore !== 'boolean') throw invalid()
    all.push(...r.items.map(objectView))
    marker = r.hasMore ? r.nextMarker ?? undefined : undefined
    if (r.hasMore && (!marker || !OBJECT_ID.test(marker) || seen.has(marker))) throw invalid()
    if (marker) seen.add(marker)
  } while (marker)
  return all
}
/** Bounded admin page; never fetch the entire workspace just to render a table. */
export async function listPage(marker?: string) {
  if (marker && !OBJECT_ID.test(marker)) throw sourceErrorOf('invalid_request',400,{field:'marker'})
  const id = await identity()
  const r = await sourceObjectList({marker,limit:30}) as {items?:unknown[];hasMore?:boolean;nextMarker?:string|null}
  assertIdentity(id)
  if (!Array.isArray(r?.items) || r.items.length > 30 || typeof r.hasMore !== 'boolean'
    || (r.hasMore && (typeof r.nextMarker !== 'string' || !OBJECT_ID.test(r.nextMarker) || r.nextMarker === marker))) throw invalid()
  return {items:r.items.map(objectView),hasMore:r.hasMore,nextMarker:r.hasMore ? r.nextMarker : null}
}
export async function usage(): Promise<Record<string, unknown>> {
  const id = await identity(), r = await sourceStorageUsage() as Record<string, unknown>
  assertIdentity(id)
  if (!r || !['objectCount','totalBytes','readyBytes','limitBytes'].every(k => typeof r[k] === 'number' && Number.isFinite(r[k]) && Number(r[k]) >= 0)) throw invalid()
  return { objectCount:r.objectCount,totalBytes:r.totalBytes,readyBytes:r.readyBytes,limitBytes:r.limitBytes,
    accounting:typeof r.accounting==='string' && /^[a-z_]{1,80}$/.test(r.accounting) ? r.accounting : null, configured:r.configured===true }
}
export async function restoreObject(key: string, days = 1, tier?: string): Promise<unknown> {
  // The shared examples document Standard only; other tiers await the source's published enum.
  if (!Number.isInteger(days) || days < 1 || days > 7 || (tier !== undefined && tier !== 'Standard')) throw sourceErrorOf('invalid_request',400,{field:'restore'})
  const { id, row } = await mapped(key)
  const raw = await sourceObjectRestore(row.objectId!,{days,...(tier ? {tier} : {})})
  assertIdentity(id)
  return restoreView(raw,row.objectId!)
}
export async function restoreStatus(key: string): Promise<unknown> {
  const { id, row } = await mapped(key)
  const raw = await sourceObjectRestoreStatus(row.objectId!)
  assertIdentity(id)
  return restoreView(raw,row.objectId!)
}
function restoreView(raw: unknown, objectId: string) {
  const r = raw as { id?: string; restoreStatus?: unknown }
  if (r?.id !== objectId || typeof r.restoreStatus !== 'string' || !/^[a-z_]{1,40}$/.test(r.restoreStatus)) throw invalid()
  return { id: objectId, restoreStatus: r.restoreStatus }
}
export function uploadable(relPath: string): boolean {
  let k: string
  try { k = keyOf(relPath) } catch { return false }
  return ['films/','assets/','uploads/','shares/'].some(p => k.startsWith(p)) && !k.endsWith('.txt') && !/\.(part|tmp)(-|\.|$)/.test(k)
}
