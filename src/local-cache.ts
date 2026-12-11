/** Cache eviction only after current-source ready mapping, source metadata and streamed hash checks.
 * Local cache deletion never deletes a remote object. Failed/unverified archives keep original bytes.
 * Old files remain preview-first through scripts/local-cache-clean.ts.
 */
import { lstat, readdir, stat, unlink, utimes } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { storageConnectionIdentity } from './source/config.ts'
import { config, paths } from './config.ts'
import { db, storedFiles } from './db/index.ts'
import * as storage from './gateway/storage.ts'

/** 本机副本闲置多久删。两小时：生成完紧接着拿它当参考、剪辑、发布的那一段都在里面 */
export const IDLE_MS = 2 * 3600_000
/** 派生缓存（缩略图之类）闲置多久删 */
export const CACHE_IDLE_MS = 24 * 3600_000
/** 这之前就在本机的老文件不自动删，等清单确认后一次性清（见文件头） */
export const SINCE = Date.parse('2026-10-15T22:00:00+08:00')

const lastUse = new Map<string, number>()

/** 这个文件刚被用过（读给浏览器 / 拉给 ffmpeg）。只记在内存里：重启之后退回按 mtime 判，最多早删一次、再要时重新拉 */
export function touchLocal(rel: string) {
  lastUse.set(storage.keyOf(rel), Date.now())
  if (lastUse.size > 50_000) {
    const cut = Date.now() - IDLE_MS
    for (const [k, t] of lastUse) if (t < cut) lastUse.delete(k)
  }
}

/** 派生缓存被用了一次：把 mtime 拨到现在（一小时最多拨一次），24 小时闲置那条线才认得出它还在用 */
const cacheTouched = new Map<string, number>()
export function touchCache(full: string) {
  const now = Date.now()
  if ((cacheTouched.get(full) ?? 0) > now - 3600_000) return
  cacheTouched.set(full, now)
  if (cacheTouched.size > 50_000) cacheTouched.clear()
  void utimes(full, now / 1000, now / 1000).catch(() => {})
}

const ROOTS = ['films', 'uploads', 'shares', 'assets'] as const

export interface SweepReport {
  /** 删了（或 dryRun 时会删）几个、多少字节，按顶层目录分 */
  removed: Record<string, { files: number; bytes: number }>
  /** 留着的原因 → 个数 / 字节 */
  kept: Record<string, { files: number; bytes: number }>
}

const add = (m: Record<string, { files: number; bytes: number }>, k: string, bytes: number) => {
  const x = (m[k] ??= { files: 0, bytes: 0 }); x.files++; x.bytes += bytes
}

/**
 * 扫一遍本机，删掉该删的。
 *
 * - `apply: false` 只出报告；
 * - `includeOld` 连 `SINCE` 之前的老文件一起算（只有那个一次性清理脚本传）；
 * - `cloud` 给了就再对一遍云上的真实清单（key → 大小），对不上的一律不删 —— 一次性清理时用，
 *   不只信我们自己的账本（账本说传了，万一云上那份后来没了，删本机就是删最后一份）。
 */
export async function sweepLocal(opts: { apply: boolean; includeOld?: boolean; cloud?: Map<string, number> }): Promise<SweepReport> {
  const report: SweepReport = { removed: {}, kept: {} }
  if (!config.storageReady) return report // 没接云存储：本机就是唯一一份，一个都不能删
  const identity = storageConnectionIdentity()
  if (!identity) return report
  try { if (!(await storage.storageStatus()).supported) return report } catch { return report }
  const stored = new Map(storedFiles.all().map((r) => [r.key, r]))
  const queued = new Set((db.prepare('SELECT path FROM source_archive_queue WHERE identity=?').all(identity) as { path: string }[]).map((r) => r.path))
  const cut = Date.now() - IDLE_MS
  for (const root of ROOTS) {
    let names: string[] = []
    try { names = await readdir(resolve(config.dataDir, root), { recursive: true }) as string[] } catch { continue }
    for (const name of names) {
      const full = resolve(config.dataDir, root, name)
      const rel = relative(config.dataDir, full).split('\\').join('/')
      let st
      try { st = await lstat(full) } catch { continue }
      if (!st.isFile()) continue
      const keep = (why: string) => add(report.kept, why, st.size)
      if (rel.endsWith('/hls/list.json')) { keep('HLS 清单（墙上判转好没有要读）'); continue }
      if (/\.(part|tmp)(-|\.|$)|\.part-[0-9a-f]+$|\.tmp\.\w+$/.test(rel)) { keep('正在写的临时文件'); continue }
      if (!storage.uploadable(rel)) { keep('不属于上云范围'); continue }
      const key = storage.keyOf(rel)
      const rec = stored.get(key)
      if (!rec) {
        keep('没有当前工作空间的 ready 映射（保留本地）')
        continue
      }
      if (rec.size !== st.size) { keep('本机和云上大小对不上'); continue }
      if (opts.cloud && opts.cloud.get(key) !== st.size) { keep('云上真实清单里没有或大小不同'); continue }
      if (queued.has(rel)) { keep('还在上传队列里'); continue }
      if (Math.max(st.mtimeMs, lastUse.get(key) ?? 0) > cut) { keep('两小时内用过'); continue }
      if (!opts.includeOld && st.mtimeMs < SINCE) { keep('上线前的老文件（等清单确认）'); continue }
      try {
        if (!await storage.evictable(key)) { keep('云对象未确认或本地内容已变化'); continue }
      } catch { keep('源站未验证完成（保留本地）'); continue }
      // Recheck after network/hash awaits: another request may have touched/replaced/queued this file.
      const after = await stat(full).catch(() => null)
      if (storageConnectionIdentity() !== identity || !after || after.size !== st.size || after.mtimeMs !== st.mtimeMs || after.ctimeMs !== st.ctimeMs
        || Math.max(after.mtimeMs,lastUse.get(key) ?? 0) > cut
        || db.prepare('SELECT 1 FROM source_archive_queue WHERE identity=? AND path=?').get(identity,rel)
        || storedFiles.get(key)?.logicalKey !== rec.logicalKey) { keep('文件或连接正在变化'); continue }
      if (opts.apply) { try { await unlink(full) } catch { continue } }
      add(report.removed, root, st.size)
    }
  }
  // 派生缓存：24 小时没人要的
  const ccut = Date.now() - CACHE_IDLE_MS
  let cnames: string[] = []
  try { cnames = await readdir(paths.cache()) } catch { /* 没有缓存目录 */ }
  for (const name of cnames) {
    const full = resolve(paths.cache(), name)
    let st
    try { st = await lstat(full) } catch { continue }
    if (!st.isFile()) continue
    if (/\.tmp\./.test(name)) { add(report.kept, '正在写的临时文件', st.size); continue }
    if (st.mtimeMs > ccut) { add(report.kept, '缩略图缓存（24 小时内用过）', st.size); continue }
    if (!opts.includeOld && st.mtimeMs < SINCE) { add(report.kept, '上线前的老文件（等清单确认）', st.size); continue }
    const rec = storedFiles.get('derived/' + name)
    if (!rec) { add(report.kept, '派生缓存未归档', st.size); continue }
    try {
      if (!await storage.verifyReady('derived/' + name) || await storage.hashFile(full) !== rec.sha256 || storageConnectionIdentity() !== identity) {
        add(report.kept, '派生缓存归档未确认', st.size); continue
      }
    } catch { add(report.kept, '派生缓存源站未验证', st.size); continue }
    const after = await stat(full).catch(() => null)
    if (!after || after.ctimeMs !== st.ctimeMs || after.mtimeMs !== st.mtimeMs || after.size !== st.size) continue
    if (opts.apply) { try { await unlink(full) } catch { continue } }
    add(report.removed, 'cache', st.size)
  }
  return report
}

const gb = (b: number) => (b / 1073741824).toFixed(2) + ' GB'
export function describe(r: SweepReport): string {
  const line = (m: Record<string, { files: number; bytes: number }>) =>
    Object.entries(m).sort((a, b) => b[1].bytes - a[1].bytes).map(([k, v]) => `${k} ${v.files} 个 ${gb(v.bytes)}`).join('；') || '无'
  const total = Object.values(r.removed).reduce((s, v) => s + v.bytes, 0)
  return `删 ${gb(total)}（${line(r.removed)}）｜留 ${line(r.kept)}`
}

let timer: ReturnType<typeof setInterval> | undefined
/** 服务里挂上：开机 5 分钟后扫第一遍，之后每 30 分钟一遍。热交接时新老两个进程各扫各的，删同一个文件撞上就是 ENOENT，无害 */
export function startLocalSweeper() {
  if (timer || !config.storageReady) return
  const tick = () => {
    void sweepLocal({ apply: true }).then((r) => {
      if (Object.keys(r.removed).length) console.log('[local-cache] ' + describe(r))
    }).catch((err) => console.warn('[local-cache] 扫描失败：' + (err instanceof Error ? err.message : String(err))))
  }
  setTimeout(tick, 5 * 60_000).unref()
  timer = setInterval(tick, 30 * 60_000)
  timer.unref()
}
