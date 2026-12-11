import { existsSync } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { config, paths } from './config.ts'
import { storedFiles, db } from './db/index.ts'
import * as storage from './gateway/storage.ts'
import { touchLocal } from './local-cache.ts'
import { redactSourceText } from './source/errors.ts'
import { storageConnectionIdentity } from './source/config.ts'

/** Local cache and private source object mappings. Archive failure never changes generation/billing. */
async function archiveOne(relPath: string | null | undefined): Promise<boolean> {
  if (!relPath || !config.storageReady || !storage.uploadable(relPath)) return false
  try {
    await storage.upload(relPath)
    return true
  } catch (err) {
    const e = err as storage.StorageError
    console.warn(`[storage] 上传 ${relPath} 失败：${e.code ? `${e.code} ` : ''}${redactSourceText(e.message)}`)
    return false
  }
}

// Serialize writes to the same key: postprocessing may replace a freshly queued image.
const archiveWrites = new Map<string, Promise<boolean>>()
export async function archive(relPath: string | null | undefined): Promise<boolean> {
  if (!relPath) return false
  const previous = archiveWrites.get(relPath)
  const task = previous ? previous.then(() => archiveOne(relPath)) : archiveOne(relPath)
  archiveWrites.set(relPath, task)
  try { return await task }
  finally { if (archiveWrites.get(relPath) === task) archiveWrites.delete(relPath) }
}

/** 绝对路径或「相对 data/」的路径 → 相对路径；不在 data/ 里回 null */
function dataRel(p: string): string | null {
  const full = resolve(config.dataDir, p)
  const rel = relative(config.dataDir, full)
  return !rel || rel.startsWith('..') ? null : rel.split('\\').join('/')
}

/**
 * **要读文件字节之前调它**（2026-10-15 起本机只做临时中转，用完两小时就删，见 local-cache.ts）。
 * 本机有：记一笔「刚用过」、回 true；本机没有、云上有：拉回来（落本机，两小时没人碰又会被删）；都没有：false。
 * 收绝对路径或相对 data/ 的路径；不在 data/ 里的（临时目录、系统文件）不归它管，照实回本机在不在。
 * 原来各处是 existsSync / stat 直接判，本机删了就当「文件不在了」—— 生成参考被丢、剪辑报错、成片从列表里消失。
 */
export async function localize(p: string | null | undefined): Promise<boolean> {
  if (!p) return false
  const rel = dataRel(p)
  if (!rel) { try { await stat(p); return true } catch { return false } }
  return ensureLocal(rel)
}
/** 一批一起拉（并发 4）；拉不回来的不报错，交给调用方原来的「不在了」判断 */
export async function localizeAll(ps: Iterable<string | null | undefined>): Promise<void> {
  const list = [...new Set([...ps].filter((x): x is string => typeof x === 'string' && !!x))]
  let i = 0
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, async () => { while (i < list.length) await localize(list[i++]) }))
}
/** 只判在不在、不读字节（列清单、校验路径用）：本机有，或者云端账本里有 */
export function present(p: string | null | undefined): boolean {
  if (!p) return false
  const full = resolve(config.dataDir, p)
  if (existsSync(full)) return true
  const rel = dataRel(p)
  return !!rel && config.storageReady && storedFiles.has(storage.keyOf(rel))
}

/** Restore via authenticated source proxy, for ffmpeg and protected local media routes only. */
export async function cloudLocal(relPath: string): Promise<string | null> {
  if (!config.storageReady || !storedFiles.has(storage.keyOf(relPath))) return null
  return await fetchToCache(relPath) ? storage.localOf(relPath) : null
}

/**
 * 云上那份是不是和本机一样新，能不能直接把浏览器跳过去（/media 的 offload，见 server.ts serveMedia）。是就回账本那一行。
 *
 * 本机没有：云上那份就是唯一一份，是。本机有：大小一致、不在上传队列里、也没在传，才算 ——
 * 产物会被就地覆盖（后处理换掉刚出的图），覆盖完到重新传上去之间，云上那份是旧的，跳过去就是给人看旧图。
 */
export function cloudCurrent(relPath: string, local: { size: number; mtimeMs?: number; ctimeMs?: number } | null): { size: number; uploadedAt: number } | null {
  if (!config.storageReady) return null
  const key = storage.keyOf(relPath)
  const rec = storedFiles.get(key)
  if (!rec || !local) return rec
  if (rec.size !== local.size || (local.mtimeMs !== undefined && rec.localMtimeMs !== local.mtimeMs) || (local.ctimeMs !== undefined && rec.localCtimeMs !== local.ctimeMs) || archiveWrites.has(relPath)) return null
  return db.prepare('SELECT 1 FROM source_archive_queue WHERE identity=? AND path=?').get(storageConnectionIdentity() ?? '',relPath) ? null : rec
}

/** Derived cache files use private source objects as well; they never get public signed URLs. */
export const DERIVED = 'derived/'
const derivedUp = new Set<string>()
const derivedQueue: [string, string, string][] = []
let derivedActive = 0
export function shipDerived(localPath: string) {
  if (!config.storageReady) return
  const key = DERIVED + localPath.slice(localPath.lastIndexOf('/') + 1)
  /* 排队、同时传 3 个：一张画布冷开一下子来一百多张，原来「同时 2 个、排不上就丢」实测一次只传上去两三张。
     只在内存里排、封顶 2000：重启丢了无妨，下次有人要这张时还会再来 */
  if (derivedUp.has(key) || storedFiles.has(key) || derivedQueue.length >= 2000) return
  derivedUp.add(key)
  const identity=storageConnectionIdentity()
  if (!identity) { derivedUp.delete(key); return }
  derivedQueue.push([key, localPath, identity])
  pumpDerived()
}
function pumpDerived() {
  while (derivedActive < 3 && derivedQueue.length) {
    const [key, localPath, identity] = derivedQueue.shift()!
    if(storageConnectionIdentity()!==identity) {derivedUp.delete(key);continue}
    derivedActive++
    void storage.uploadFile(key, localPath)
      // 缓存文件可能已经被 24 小时那条线扫掉了（ENOENT），丢了就丢了，下次要时重做重传
      .catch((err) => console.warn(`[storage] 派生文件 ${key} 上传失败：${redactSourceText((err as Error).message)}`))
      .finally(() => { derivedUp.delete(key); derivedActive--; pumpDerived() })
  }
}

/** 正在回源的键 → 同一个 promise。见 fetchToCache */
const inflight = new Map<string, Promise<boolean>>()

/** Restore using durable current-source mappings. Concurrent callers share one private transfer. */
export async function fetchToCache(relPath: string): Promise<boolean> {
  const key = storage.keyOf(relPath)
  if (!config.storageReady || !storedFiles.has(key)) return false
  const token = (storageConnectionIdentity() ?? '') + ':' + key
  const running = inflight.get(token)
  if (running) return await running
  const task = storage.pull(key).then(() => true)
  inflight.set(token, task)
  try {
    return await task
  } finally {
    inflight.delete(token)
  }
}

/**
 * 保证文件在本地存在，给 ffmpeg 用。
 * 返回 false 表示本地没有、云端也拿不到 —— 让调用方按「这一段缺了」处理，不要假装拉到了。
 */
export async function ensureLocal(relPath: string): Promise<boolean> {
  const key = storage.keyOf(relPath)
  // 记一笔「刚用过」：本机副本两小时没人碰才会被 local-cache.ts 删掉，ffmpeg 正要读的这一份不能被删
  touchLocal(key)
  try {
    await stat(storage.localOf(key))
    return true
  } catch {
    // 本地没有，往下试云端
  }
  try {
    return await fetchToCache(key)
  } catch (err) {
    console.warn(`[storage] 回源 ${key} 失败：${redactSourceText((err as Error).message)}`)
    return false
  }
}

/** 云端也不要了。删文件的地方才调；删库不删文件的地方（删片、删镜）不要碰这个 */
export async function forget(relPath: string): Promise<void> {
  const key = storage.keyOf(relPath)
  if (!config.storageReady || !storedFiles.versions(key).length) return
  await storage.remove(key)
}

/**
 * 把一部片在**盘上和云上**的文件全删掉，返回删了几个、多少字节。
 *
 * 2026-09-03 从 `server.ts` 搬来这一层：`pop film purge` 要用同一份实现。
 * 落在归档层是因为**云上那一半只有这儿会算**（`forget` 就在下面几行），
 * 复制一份到 CLI 去的话，两边迟早只有一边记得删云端 —— 而那种漏
 * 从两边的输出上都看不出来（本地目录确实空了）。
 *
 * 全站只有「永久删除」两个调用方（后台那颗按钮、`pop film purge`）。
 * 别处删片、删镜、删节点一律不碰文件 ——
 * 那是真花过钱的东西，删库不该顺手删钱（`films.remove` 上面那段）。
 * 这一条是那条规矩唯一的例外，因为回收站里那颗按钮承诺的就是「腾出来」：
 * 只删行不删文件的话，删掉一部 3 GB 的片子盘上一个字节都没少，
 * 而按下去的人以为自己清了盘。
 *
 * **先 `forget` 再 `rm`**，顺序反了就删不干净：`forget` 要按相对路径算云端的键，
 * 目录都没了就没法遍历，云上那份会永远留着且再也没人记得它属于谁。
 * 单个文件出岔子只是少删一个（`forget` 自己不抛，`stat` 包了 try），
 * 不该让整次删除半途停下 —— 半删的状态比多留一个文件难收拾得多。
 */
export async function purgeFilmFiles(id: string): Promise<{ files: number; bytes: number }> {
  const dir = paths.film(id)
  let names: string[] = []
  try {
    names = await readdir(dir, { recursive: true })
  } catch {
    // Local copies may all have been evicted; still delete registered source versions.
  }
  let files = 0, bytes = 0
  // Include evicted files and old content versions; explicit purge is separate from cache eviction.
  const prefix = relative(config.dataDir, dir).split('\\').join('/') + '/'
  const keys = new Set((db.prepare('SELECT DISTINCT key FROM source_storage_objects WHERE identity=? AND key>=? AND key<?')
    .all(storageConnectionIdentity() ?? '', prefix, prefix + '\uffff') as {key:string}[]).map(r => r.key))
  for (const name of names) {
    const full = resolve(dir,name), st = await stat(full).catch(() => null)
    if (!st?.isFile()) continue
    keys.add(relative(config.dataDir,full).split('\\').join('/'))
    files++; bytes += st.size
  }
  for (const key of keys) await forget(key) // Failures preserve local originals and durable deleting records.
  await rm(dir,{recursive:true,force:true})
  return {files,bytes}
}

/** `data/` 底下所有该上云的文件（相对路径），按名字排 */
export async function localFiles(): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string) => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = resolve(dir, e.name)
      if (e.isDirectory()) await walk(full)
      else if (e.isFile()) {
        const rel = relative(config.dataDir, full).split('\\').join('/')
        if (storage.uploadable(rel)) out.push(rel)
      }
    }
  }
  await walk(config.dataDir)
  return out.sort()
}

/**
 * 回灌：把账本里有、盘上没有的文件拉回本地。
 * 换了一台容器之后用它一次性把片子取回来 —— 平时不必，`/media` 会经源站恢复本地缓存，
 * ffmpeg 也会按需拉；这条命令是给「我想在这台机器上有一整份」用的。
 */
export async function restore(
  prefix = '',
  onEach?: (key: string, ok: boolean, i: number, total: number) => void,
): Promise<{ pulled: number; failed: number; skipped: number }> {
  const keys = [...storedFiles.keys()].filter((k) => k.startsWith(prefix)).sort()
  let pulled = 0
  let failed = 0
  let skipped = 0
  for (const [i, key] of keys.entries()) {
    try {
      await stat(storage.localOf(key))
      skipped++
      continue
    } catch {
      // 本地没有，拉
    }
    let ok = true
    try {
      await storage.pull(key)
      pulled++
    } catch (err) {
      ok = false
      failed++
      console.warn(`[storage] 回源 ${key} 失败：${redactSourceText((err as Error).message)}`)
    }
    onEach?.(key, ok, i + 1, keys.length)
  }
  return { pulled, failed, skipped }
}

/**
 * 补传：把盘上有、账本里没有的文件挨个传上去。
 * 老产物（这个功能之前生成的）就是靠它进云端的，所以它必须能重复跑、跑一半断了也不怕。
 */
export async function sync(
  onEach?: (rel: string, ok: boolean, i: number, total: number) => void,
): Promise<{ uploaded: number; failed: number; skipped: number }> {
  const all = await localFiles()
  const todo: string[] = []
  for (const f of all) {
    const r = storedFiles.get(f)
    if (!r || await storage.hashFile(storage.localOf(f)) !== r.sha256) todo.push(f)
  }
  let uploaded = 0
  let failed = 0
  for (const [i, rel] of todo.entries()) {
    const ok = await archive(rel)
    ok ? uploaded++ : failed++
    onEach?.(rel, ok, i + 1, todo.length)
  }
  return { uploaded, failed, skipped: all.length - todo.length }
}


// Durable upload queue: publish local media immediately, resume cloud copies after restart.
const archiving = new Set<string>()
let archiveTimer: ReturnType<typeof setInterval> | undefined
export function queueArchive(path: string) {
  const identity = storageConnectionIdentity()
  if (!identity || !config.storageReady || !storage.uploadable(path)) return
  db.prepare('INSERT OR IGNORE INTO source_archive_queue(identity,path,nextAt) VALUES (?,?,0)').run(identity,path)
  startArchiveQueue()
  queueMicrotask(drainArchiveQueue)
}
export function startArchiveQueue() {
  if (archiveTimer || !config.storageReady) return
  archiveTimer = setInterval(drainArchiveQueue,5000)
  archiveTimer.unref()
  queueMicrotask(drainArchiveQueue)
}
function drainArchiveQueue() {
  const identity = storageConnectionIdentity()
  if (!identity || archiving.size >= 2) return
  const rows = db.prepare('SELECT path FROM source_archive_queue WHERE identity=? AND nextAt<=? ORDER BY nextAt LIMIT 4').all(identity,Date.now()) as {path:string}[]
  for (const {path} of rows) {
    const token = identity + ':' + path
    if (archiving.has(token) || archiving.size >= 2) continue
    archiving.add(token)
    void (async () => {
      try {
        if (storageConnectionIdentity() !== identity) return
        if (await archive(path)) db.prepare('DELETE FROM source_archive_queue WHERE identity=? AND path=?').run(identity,path)
        else db.prepare('UPDATE source_archive_queue SET nextAt=? WHERE identity=? AND path=?').run(Date.now()+30000,identity,path)
      } catch { /* Keep the durable intent on connection/network errors. */ }
      finally { archiving.delete(token) }
    })()
  }
}
