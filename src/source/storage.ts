import { open, readFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename, extname } from 'node:path'
import { sourceUpload, sourceUploadAbort, sourceUploadComplete, sourceUploadInit, sourceUploadPart } from './client.ts'
import { ASSET_ID } from './routes.ts'
import { currentConnection } from './config.ts'
import { SourceError } from './errors.ts'

const PART_SIZE = 16 * 1024 * 1024
const MAX_PARTS = 10_000
const cache = new Map<string, string>()

function kindOf(path: string): 'image' | 'video' | 'audio' {
  const ext = extname(path).toLowerCase()
  if (['.mp4', '.mov', '.webm', '.mkv', '.avi'].includes(ext)) return 'video'
  if (['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg'].includes(ext)) return 'audio'
  return 'image'
}

function assetId(raw: Record<string, unknown>): string {
  const view = raw.assetView && typeof raw.assetView === 'object' ? raw.assetView as Record<string, unknown> : raw
  const id = typeof view.id === 'string' ? view.id : ''
  if (!ASSET_ID.test(id)) throw new Error('源站上传响应缺少合法素材 ID')
  return id
}

/** 把本地文件换成源站 workspace 素材 ID；同一进程同一路径复用 ready 素材。 */
export async function uploadSourceFile(path: string): Promise<string> {
  if (path.startsWith('so_')) throw new SourceError('invalid_request',400,'so_ 是归档对象号，媒体参考必须使用 as_ 或 pj_')
  if (/^as_[a-f0-9]{32}$/.test(path) || /^pj_[A-Za-z0-9_-]{1,80}#\d+$/.test(path)) return path
  if (/^pj_[A-Za-z0-9_-]{1,80}$/.test(path)) return path + '#0'
  const info = await stat(path)
  if (!info.isFile() || info.size <= 0) throw new Error('参考素材不是可读文件：' + basename(path))
  const connection = currentConnection()
  const connectionTag = connection ? createHash('sha256').update(connection.baseUrl + '\0' + connection.skey).digest('hex') : 'none'
  const cacheKey = connectionTag + ':' + path + ':' + info.size + ':' + info.mtimeMs
  const cached = cache.get(cacheKey)
  if (cached) return cached
  let id: string
  if (info.size <= PART_SIZE) {
    id = assetId(await sourceUpload(new Uint8Array(await readFile(path))))
  } else {
    const init = await sourceUploadInit({ name: basename(path), size: info.size, kind: kindOf(path), chunkSize: PART_SIZE })
    const uploadId = assetId(init)
    const parts = Math.ceil(info.size / PART_SIZE)
    if (parts > MAX_PARTS) throw new Error('源站上传分片数超过限制')
    const file = await open(path, 'r')
    try {
      for (let n = 1; n <= parts; n++) {
        const start = (n - 1) * PART_SIZE
        const length = Math.min(PART_SIZE, info.size - start)
        const bytes = Buffer.allocUnsafe(length)
        let offset = 0
        while (offset < length) {
          const r = await file.read(bytes, offset, length - offset, start + offset)
          if (!r.bytesRead) throw new Error('参考素材在分片读取时被截断')
          offset += r.bytesRead
        }
        await sourceUploadPart(uploadId, n, bytes)
      }
      id = assetId(await sourceUploadComplete(uploadId))
    } catch (error) {
      await sourceUploadAbort(uploadId).catch(() => {})
      throw error
    } finally { await file.close() }
  }
  cache.set(cacheKey, id)
  return id
}

export async function sourceReference(value: unknown): Promise<string | undefined> {
  if (typeof value !== 'string' || !value) return undefined
  return uploadSourceFile(value)
}
