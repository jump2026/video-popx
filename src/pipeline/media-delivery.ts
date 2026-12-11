import {setTimeout as pause} from 'node:timers/promises'
import {readFile, stat} from 'node:fs/promises'
import {GatewayError} from '../gateway/client.ts'
import {downloadMediaFile, discardDownload, mediaDownloadPath, type DownloadOptions, type DownloadProgress} from '../gateway/media-download.ts'
import {mediaValidationScheduler} from '../gateway/media-scheduler.ts'

export interface MediaAttempt {source: string; ms: number; error?: string}
export interface DeliveryOptions extends DownloadOptions {
  retryMs?: number
  /** Explicit cancellation budget for callers/tests, never a default transfer deadline. */
  timeoutMs?: number
  onAttempt?: (attempts: MediaAttempt[]) => void
}
export async function receiveMediaFile(kind: 'images' | 'videos', jobId: string, urls: string[], validate: (path: string) => Promise<void>, options: DeliveryOptions = {}) {
  const label = kind === 'images' ? '图片' : '视频'
  if (!urls.length) throw new GatewayError(label + '没有可用的下载地址', 502, 'media_unavailable')
  const controller = new AbortController()
  const signal = options.timeoutMs ? AbortSignal.any([controller.signal, AbortSignal.timeout(options.timeoutMs)]) : controller.signal
  const sources = [...new Set(urls)].map((url, i) => ({url, name: i ? 'stored' + (i > 1 ? i : '') : 'primary'}))
  const attempts: MediaAttempt[] = []
  const last = new Map<string, MediaAttempt>()
  const progress = new Map<string, DownloadProgress>()
  const sourcePaths = sources.map(s => mediaDownloadPath(jobId, s.url, options.cacheKey ? options.cacheKey + ':' + s.name : undefined))
  const record = (attempt: MediaAttempt) => {
    last.set(attempt.source, attempt); attempts.push(attempt)
    if (attempts.length > 60) attempts.shift()
    options.onAttempt?.([...last.values()])
  }
  const worker = async ({url, name}: {url: string; name: string}) => {
    let failures = 0, invalidFiles = 0, lastProgress = Date.now(), received = 0
    for (;;) {
      signal.throwIfAborted()
      const at = Date.now()
      try {
        const path = await downloadMediaFile(kind, jobId, url, signal, {...options,
          primary: name === 'primary' && sources.length > 1,
          cacheKey: options.cacheKey ? options.cacheKey + ':' + name : undefined,
          onWait: ms => {lastProgress += ms},
          onProgress: (p: DownloadProgress) => {
            // Time spent fairly waiting for a slot is not a failed network attempt.
            if (p.received > received) {lastProgress = Date.now(); failures = 0}
            received = p.received
            progress.set(name, p)
            const leading = [...progress.values()].sort((a, b) => b.received - a.received)[0]!
            options.onProgress?.(leading)
          },
        })
        const release = await mediaValidationScheduler.acquire(options.owner || 'system', jobId, kind, signal)
        try { await validate(path) }
        catch (error) {
          await discardDownload(path)
          if (++invalidFiles >= 3) throw new GatewayError(label + '文件连续校验失败', 422, 'invalid_media_payload')
          throw error
        }
        finally {release()}
        signal.throwIfAborted()
        record({source: name, ms: Date.now() - at})
        return {path, source: name}
      } catch (error) {
        const message = error instanceof GatewayError && error.code === 'media_backup_pending' ? '上游存储副本尚未就绪'
          : error instanceof GatewayError && error.code === 'media_unavailable' ? '上游存储副本暂不可用'
          : error instanceof GatewayError && error.status === 403 ? label + '来源拒绝下载（HTTP 403）'
          : error instanceof Error ? error.message : String(error)
        record({source: name, ms: Date.now() - at, error: message})
        if (signal.aborted) throw error
        if (error instanceof GatewayError && ([401,403,404,413,422].includes(error.status) || error.code === 'media_unavailable')) throw error
        // Only repeated errors with no transfer progress end this collector round.
        if (++failures >= 150 || Date.now() - lastProgress > 5 * 60_000) throw error
        const delay = options.retryMs ?? (name === 'primary' ? Math.min(failures * 2000, 10000) : 2000 + Math.floor(Math.random() * 250))
        await pause(delay, undefined, {signal})
      }
    }
  }
  const tasks = sources.map(worker)
  let winner: string | undefined
  try {
    const result = await Promise.any(tasks)
    winner = result.path
    return {...result, attempts: [...attempts]}
  } catch {
    const details = [...last.values()].map(x => (x.source === 'primary' ? '原文件：' : '备用文件：') + (x.error || '接收未完成'))
    throw new GatewayError(label + '已生成，接收暂未成功：' + details.join('；'), 502, kind === 'images' ? 'image_delivery_failed' : 'video_delivery_failed', {attempts: [...last.values()]})
  } finally {
    controller.abort()
    // Stop loser writes before removing checkpoints. Failed rounds retain partial files for restart.
    if (winner) void Promise.allSettled(tasks).then(async () => {
      for (const path of sourcePaths) if (path !== winner) await discardDownload(path)
    }).catch(() => {})
  }
}
export async function receiveMedia(kind: 'images' | 'videos', jobId: string, urls: string[], validate: (bytes: Uint8Array) => Promise<void>, options: DeliveryOptions = {}) {
  const result = await receiveMediaFile(kind, jobId, urls, async path => {
    if (kind === 'images' && (await stat(path)).size > 64 * 1024 * 1024) throw new GatewayError('图片文件超过服务器接收容量限制', 413, 'media_too_large')
    await validate(await readFile(path))
  }, options)
  try {return {bytes: await readFile(result.path), source: result.source, attempts: result.attempts}}
  finally {await discardDownload(result.path)}
}
