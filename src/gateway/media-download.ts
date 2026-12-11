import {createHash, randomUUID} from 'node:crypto'
import {mkdir, open, readFile, rename, rm, stat, statfs, writeFile, readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {config} from '../config.ts'
import {GatewayError, mediaRequest} from './client.ts'
import type {JobKind} from './types.ts'
import {mediaScheduler} from './media-scheduler.ts'

export interface DownloadProgress {received: number; total?: number; state: 'queued' | 'receiving'}
export interface DownloadOptions {primary?: boolean; owner?: string; cacheKey?: string; onProgress?: (progress: DownloadProgress) => void; onWait?: (ms: number) => void}
interface Receipt {validator?: string; total?: number; complete?: boolean; fullOnly?: boolean}
const CHUNK = 1024 * 1024
const MIN_FREE = 512 * 1024 * 1024
const MAX_FILE = Math.max(CHUNK, Number(process.env.MEDIA_DOWNLOAD_MAX_BYTES) || 2 * 1024 ** 3)
const activePaths = new Set<string>()
let lastSweep = 0
export function mediaDownloadPath(jobId: string, target: string, cacheKey?: string) {
  const key = createHash('sha256').update(cacheKey || jobId + ':' + target).digest('hex')
  return join(config.dataDir, '.receiving', key + '.part')
}
async function sweep(dir: string) {
  if (Date.now() - lastSweep < 3600_000) return
  lastSweep = Date.now()
  for (const name of await readdir(dir)) {
    const path = join(dir, name)
    if (activePaths.has(path.replace(/\.json$/, ''))) continue
    const info = await stat(path).catch(() => null)
    if (info && Date.now() - info.mtimeMs > 7 * 86400_000) await rm(path, {force: true})
  }
}
export async function discardDownload(path: string) {
  await Promise.all([rm(path, {force: true}), rm(path + '.json', {force: true})])
}
/** Disk checkpoints survive collector retries and restart; only resume with If-Range. */
export async function downloadMediaFile(kind: JobKind, jobId: string, url?: string, signal?: AbortSignal, options: DownloadOptions = {}): Promise<string> {
  if (jobId.startsWith('pj_') && (!url || !url.startsWith('/api/source-media/jobs/' + jobId + '/outputs/'))) throw new GatewayError('源站产物只能经受保护的本地任务路径下载', 403, 'source_output_required')
  const label = kind === 'images' ? '图片' : kind === 'audio' ? '音频' : '视频'
  // 音频跟图片同一档 64 MB：三分钟的 mp3 不到 3 MB（music-3.0 实测 173.5 秒 2.78 MB），上传那头的音频上限也是 64
  const maxFile = kind === 'videos' ? MAX_FILE : Math.min(MAX_FILE, 64 * 1024 * 1024)
  // 三条下载路径各叫各的名：/image、/video、/audio（音频那条是任务回包 media.url 原样给的）
  const target = url || '/v1/' + kind + '/jobs/' + jobId + (kind === 'images' ? '/image' : kind === 'audio' ? '/audio' : '/video')
  const dir = join(config.dataDir, '.receiving')
  await mkdir(dir, {recursive: true, mode: 0o700})
  const path = mediaDownloadPath(jobId, target, options.cacheKey)
  if (activePaths.has(path)) throw new GatewayError('同一媒体正在接收中', 503, 'media_already_receiving')
  activePaths.add(path)
  try {
    await sweep(dir)
    let meta: Receipt = await readFile(path + '.json', 'utf8').then(s => JSON.parse(s)).catch(() => ({}))
    let chunkSize = CHUNK
    let offset = await stat(path).then(s => s.size).catch(() => 0)
    const report = (state: DownloadProgress['state']) => options.onProgress?.({received: offset, total: meta.total, state})
    const checkpoint = async () => {
      const tmp = path + '.' + randomUUID() + '.tmp'
      await writeFile(tmp, JSON.stringify(meta), {mode: 0o600})
      await rename(tmp, path + '.json')
    }
    if (meta.complete && offset > 0 && offset === meta.total) {report('receiving'); return path}
    if (!meta.validator || !meta.total || offset > meta.total) {offset = 0; const fullOnly = meta.fullOnly; meta = {fullOnly}; await discardDownload(path)}
    for (;;) {
      signal?.throwIfAborted()
      report('queued')
      const queuedAt = Date.now()
      const release = await mediaScheduler.acquire(options.owner || 'system', jobId, kind, signal, options.primary)
      options.onWait?.(Date.now() - queuedAt)
      const abort = new AbortController()
      let idle = setTimeout(() => abort.abort(new Error('下载连接连续 30 秒没有数据')), 30_000)
      const requestSignal = AbortSignal.any([abort.signal, ...(signal ? [signal] : [])])
      let file: Awaited<ReturnType<typeof open>> | undefined
      let yielded = false
      try {
        const space = await statfs(dir)
        if (space.bavail * space.bsize < MIN_FREE) throw new GatewayError('接收暂缓：服务器可用磁盘空间不足', 503, 'media_disk_full')
        // Last-byte revalidation also handles a crash immediately after the final write.
        if (offset && offset === meta.total) offset--
        const start = offset
        const headers: Record<string, string> = {'Accept-Encoding': 'identity'}
        if (!meta.fullOnly) headers.Range = 'bytes=' + start + '-' + (start + chunkSize - 1)
        if (start && meta.validator) headers['If-Range'] = meta.validator
        const res = await mediaRequest(target, {headers, signal: requestSignal})
        const type = res.headers.get('content-type') || ''
        if (/text\/html|application\/json/i.test(type)) throw new GatewayError('下载接口没有返回' + label + '文件', 502, 'invalid_media_response')
        const etag = res.headers.get('etag')
        const validator = etag && !etag.startsWith('W/') ? etag : res.headers.get('last-modified') || undefined
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range') || '')
        let end: number | undefined
        if (res.status === 206) {
          if (!range || Number(range[1]) !== start || Number(range[2]) < start || Number(range[3]) <= Number(range[2]) || res.headers.get('content-encoding')) throw new GatewayError('来源返回了不匹配的文件分段', 502, 'invalid_media_range')
          if (start && ((validator && validator !== meta.validator) || Number(range[3]) !== meta.total)) {
            await discardDownload(path); throw new GatewayError('来源文件已变化，重新接收', 502, 'media_changed')
          }
          end = Number(range[2]) + 1
          meta = {validator: validator || meta.validator, total: Number(range[3])}
        } else if (res.status === 200) {
          offset = 0 // Range ignored or If-Range mismatch: never append a full body.
          const length = Number(res.headers.get('content-length'))
          meta = {validator, fullOnly: true, total: !res.headers.get('content-encoding') && length > 0 ? length : undefined}
        } else throw new GatewayError('下载接口返回了异常状态', 502, 'invalid_media_response')
        if ((meta.total || 0) > maxFile) throw new GatewayError('媒体文件超过服务器接收容量限制', 413, 'media_too_large')
        if ((meta.total || 0) - offset > space.bavail * space.bsize - MIN_FREE) throw new GatewayError('接收暂缓：服务器可用磁盘空间不足', 503, 'media_disk_full')
        file = await open(path, offset ? 'r+' : 'w', 0o600)
        await checkpoint(); report('receiving')
        const began = Date.now()
        let lastReport = 0, diskCheck = offset
        for await (const chunk of res.body!) {
          clearTimeout(idle)
          idle = setTimeout(() => abort.abort(new Error('下载连接连续 30 秒没有数据')), 30_000)
          if (offset + chunk.length > maxFile || (meta.total && offset + chunk.length > meta.total) || (end && offset + chunk.length > end)) throw new GatewayError('来源文件大小与声明不一致', 502, 'invalid_media_length')
          let written = 0
          while (written < chunk.length) {
            const result = await file.write(chunk, written, chunk.length - written, offset)
            if (!result.bytesWritten) throw new Error('文件写入未取得进展')
            offset += result.bytesWritten; written += result.bytesWritten
          }
          if (Date.now() - lastReport > 1000) {report('receiving'); lastReport = Date.now()}
          if (offset - diskCheck >= 16 * CHUNK) {
            diskCheck = offset
            const free = await statfs(dir)
            if (free.bavail * free.bsize < MIN_FREE) throw new GatewayError('接收暂缓：服务器可用磁盘空间不足', 503, 'media_disk_full')
          }
          if (meta.validator && meta.total && res.status === 206 && Date.now() - began >= 15_000 && offset < meta.total) {yielded = true; break}
        }
        if (!yielded && end && offset !== end) throw new GatewayError('媒体分段未接收完整，将继续接收', 502, 'incomplete_media')
        if (!end && meta.total && offset !== meta.total) throw new GatewayError('媒体文件未接收完整，将继续接收', 502, 'incomplete_media')
        if (!yielded && (!end || offset === meta.total)) {
          if (!offset) throw new GatewayError('来源返回了空文件', 502, 'invalid_media_response')
          const head = Buffer.alloc(100), check = await open(path, 'r')
          try {await check.read(head, 0, 100, 0)} finally {await check.close()}
          if (/^(?:<!doctype|<html|\{)/i.test(head.toString().trimStart())) throw new GatewayError('下载接口没有返回' + label + '文件', 502, 'invalid_media_response')
          meta.total = offset; meta.complete = true
          await file.sync(); await checkpoint(); report('receiving')
          return path
        }
        chunkSize = Math.max(CHUNK, Math.min(8 * CHUNK, Math.round((offset - start) / Math.max(1, Date.now() - began) * 2000)))
        if (!meta.validator) {meta.fullOnly = true; await checkpoint(); throw new GatewayError('来源不支持安全断点续传，改为完整接收', 502, 'media_no_validator')}
      } catch (error) {
        if (error instanceof GatewayError && error.status === 416) await discardDownload(path)
        if (error instanceof GatewayError && ['invalid_media_response', 'invalid_media_length', 'invalid_media_range', 'media_too_large'].includes(error.code || '')) await discardDownload(path)
        throw error
      } finally {
        clearTimeout(idle); abort.abort()
        try {await file?.close()} finally {release()}
      }
    }
  } finally {activePaths.delete(path)}
}
