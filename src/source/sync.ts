/** 管理员手动同步。仅目录请求，没有生成/计费，也没有定时重试。 */
import { sourceCapabilities, sourceCatalogRefresh } from './client.ts'
import { invalidateSourceMediaSelections, publishSourceRefresh, sourceIdentity, sourceSnapshotStatus } from './snapshot.ts'
import { resetDiscoveryCache } from '../gateway/client.ts'
import { resetPricingCache } from '../gateway/llm.ts'
import { SourceError } from './errors.ts'

let active: { identity: string; until: number; running: boolean } | null = null
export async function sourceCatalogSyncStatus() {
  const id = sourceIdentity()
  const capabilities = await sourceCapabilities(true) as { sourceVersion?: unknown; version?: unknown; features?: { catalogRefresh?: unknown } }
  const version = typeof capabilities?.sourceVersion === 'string' && capabilities.sourceVersion ? capabilities.sourceVersion : typeof capabilities?.version === 'string' ? capabilities.version : ''
  const supported = capabilities?.features?.catalogRefresh === true && /^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(version) && version.localeCompare('2026.10.30.1', 'en', { numeric: true }) >= 0
  return {
    supported, sourceVersion: version, reason: supported ? '' : '源站尚未声明目录同步协议 2026.10.30.1，请先更新源站',
    retryAt: active?.identity === id && active.until > Date.now() ? active.until : null,
    running: active?.identity === id && active.running,
    ...sourceSnapshotStatus(),
  }
}
export async function refreshSourceCatalog() {
  const id = sourceIdentity()
  if (active?.identity === id && (active.running || active.until > Date.now())) throw new SourceError('catalog_refresh_limited', 429, '请等待当前同步及冷却结束后手动同步', '', { retryAt: active.until }, Math.max(1, Math.ceil((active.until - Date.now()) / 1000)))
  let status: Awaited<ReturnType<typeof sourceCatalogSyncStatus>>
  try { status = await sourceCatalogSyncStatus() } catch (error) {
    invalidateSourceMediaSelections(id)
    resetDiscoveryCache(true)
    throw error
  }
  if (!status.supported) throw new SourceError('catalog_refresh_unsupported', 409, status.reason)
  // capabilities 请求之后再检查，避免两个管理员在冷缓存时都跨过闸门。
  if (active?.identity === id && (active.running || active.until > Date.now())) throw new SourceError('catalog_refresh_limited', 429, '源站目录正在同步，请等待后手动同步', '', { retryAt: active.until }, 60)
  const lease = { identity: id, until: Date.now() + 300_000, running: true }
  active = lease
  try {
    const raw = await sourceCatalogRefresh()
    const result = publishSourceRefresh(raw, id)
    resetDiscoveryCache(true); resetPricingCache(true)
    lease.until = Date.now() + 60_000
    return { ...status, ...result, retryAt: lease.until, running: false }
  } catch (error) {
    invalidateSourceMediaSelections(id)
    resetDiscoveryCache(true)
    const retry = error instanceof SourceError ? error.extra.retryAt : undefined
    lease.until = typeof retry === 'number' ? retry : Date.now() + (error instanceof SourceError ? error.retryAfter ?? 60 : 60) * 1000
    throw error
  } finally { lease.running = false }
}
