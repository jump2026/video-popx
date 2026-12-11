/** 按源站连接隔离的目录快照。刷新只发布成功分区；失败快照必须显式标旧。 */
import { createHash } from 'node:crypto'
import { connectionState, currentConnection } from './config.ts'
import { CONNECTION_CODES, notConfigured, SourceError, sourceErrorOf } from './errors.ts'

export const SECTIONS = ['images', 'videos', 'audio', 'imageOperations', 'audioVoices', 'audioCapabilities', 'llm', 'llmPricing', 'capabilities'] as const
export type Section = typeof SECTIONS[number]
export type CatalogValue = Record<string, unknown>
type Entry = { value: CatalogValue; at: number; stale: boolean; invalidated?: boolean }
type Pending = { epoch: number; promise: Promise<CatalogValue> }
const TTL = 600_000
let identity = ''
let epoch = 0
let entries = new Map<Section, Entry>()
let pending = new Map<Section, Pending>()
let limited = new Map<Section, { until: number; error: SourceError }>()
let observations = new Set<string>()
let refresh: { status: 'ok' | 'partial'; syncedAt: number; revision: string; unavailable: Section[]; errors: { section: Section; code: string; message: string; requestId: string | null }[] } | null = null

export function sourceIdentity(): string {
  const c = currentConnection()
  if (!c) throw notConfigured()
  const state = connectionState()
  if (state && CONNECTION_CODES.has(state)) throw sourceErrorOf(state, 502)
  return createHash('sha256').update(c.baseUrl + '\0' + c.skey).digest('hex')
}
function current(): string {
  const id = sourceIdentity()
  if (id !== identity) { resetSourceSnapshots(); identity = id }
  return id
}
export function resetSourceSnapshots(): void {
  epoch++; entries = new Map(); pending = new Map(); limited = new Map(); observations = new Set(); refresh = null
}
/** 只响应源站明确的渠道观察：下一次读取重拉目录，不在本地猜测健康状态或重新生成。 */
export function invalidateSourceAvailability(section: 'images' | 'videos' | 'audio', receipt: string): void {
  current()
  const token = section + '\0' + receipt
  if (observations.has(token)) return
  observations.add(token)
  if (observations.size > 128) observations.delete(observations.values().next().value!)
  const old = entries.get(section)
  if (old) entries.set(section, { ...old, stale: true, invalidated: true })
  epoch++; pending = new Map(); limited.delete(section)
}
/** 手动同步失败后撤销旧媒体许可；不能影响已切换到的另一份连接。 */
export function invalidateSourceMediaSelections(expectedIdentity: string): void {
  try { if (current() !== expectedIdentity) return } catch { return }
  for (const section of ['images', 'videos', 'audio'] as const) {
    const old = entries.get(section)
    if (old) entries.set(section, { ...old, stale: true, invalidated: true })
  }
  epoch++; pending = new Map()
}
const object = (v: unknown): v is CatalogValue => !!v && typeof v === 'object' && !Array.isArray(v)
export function validSection(section: Section, value: unknown): value is CatalogValue {
  if (!object(value)) return false
  if (section === 'capabilities') return true // 旧源站可缺少 features/version；同步入口会明确禁用。
  const rows = ['images', 'videos', 'audio'].includes(section) ? value.models ?? value.items
    : section === 'llm' || section === 'llmPricing' ? value.data : value.items
  return Array.isArray(rows) && rows.every(object)
}
export async function readSourceSnapshot<T>(section: Section, load: () => Promise<T>, force = false): Promise<T> {
  const id = current(), version = epoch
  const hit = entries.get(section)
  const models = hit?.value.models ?? hit?.value.items
  const cooldownExpired = Array.isArray(models) && models.some(m => object(m) && object(m.availability) && typeof m.availability.retryAt === 'number' && m.availability.retryAt > hit!.at && m.availability.retryAt <= Date.now())
  const confirmationExpired = Array.isArray(models) && models.some(m => object(m) && m.available === true && object(m.availability) && typeof m.availability.validUntil === 'number' && m.availability.validUntil > hit!.at && m.availability.validUntil <= Date.now())
  if (!force && hit && !hit.invalidated && !cooldownExpired && !confirmationExpired && Date.now() - hit.at < TTL) return hit.value as T
  if (!hit && refresh?.unavailable.includes(section) && Date.now() - refresh.syncedAt < TTL) throw new SourceError('catalog_sync_failed', 503, '该目录同步失败且没有旧快照：' + section)
  const rate = limited.get(section)
  if (rate && Date.now() < rate.until) { if (hit) return hit.value as T; throw rate.error }
  const running = pending.get(section)
  if (running?.epoch === version) return running.promise as Promise<T>
  const task: Pending = { epoch: version, promise: Promise.resolve({}) }
  task.promise = (async () => {
    try {
      const raw = await load()
      // 旧连接/刷新之前的在途响应不能复活已废弃缓存，也不能回给新连接。
      if (sourceIdentity() !== id) throw sourceErrorOf('resource_forbidden', 409)
      if (version !== epoch) {
        const replacement = entries.get(section)
        if (replacement) return replacement.value
        throw new SourceError('catalog_sync_failed', 409, '目录已更新，请重新读取目录')
      }
      if (!validSection(section, raw)) throw new SourceError('catalog_sync_failed', 502, '源站目录格式不符合契约：' + section)
      entries.set(section, { value: raw, at: Date.now(), stale: false }); limited.delete(section)
      return raw
    } catch (error) {
      if (id === identity && version === epoch) {
        // 任何读取失败都撤销旧许可，不能下一次又命中旧 selectable=true。
        if (hit) entries.set(section, { ...hit, stale: true, invalidated: true })
        if (error instanceof SourceError && error.status === 429) limited.set(section, { until: Date.now() + Math.max(1, error.retryAfter ?? 60) * 1000, error })
      }
      throw error
    } finally { if (pending.get(section) === task) pending.delete(section) }
  })()
  pending.set(section, task)
  return task.promise as Promise<T>
}

/** 同步回包不直接透传；只发布契约中声明且通过结构校验的目录。 */
export function publishSourceRefresh(raw: unknown, expectedIdentity: string) {
  if (current() !== expectedIdentity) throw sourceErrorOf('resource_forbidden', 409)
  if (!object(raw) || !['ok', 'partial'].includes(String(raw.status)) || !object(raw.catalogs) || typeof raw.revision !== 'string' || !/^[a-f0-9]{20}$/i.test(raw.revision) || typeof raw.syncedAt !== 'number' || !Number.isFinite(raw.syncedAt) || !Array.isArray(raw.unavailable)) {
    throw new SourceError('catalog_sync_failed', 502, '源站同步响应格式不符合契约，旧快照未替换')
  }
  const next = new Map(entries), failed: Section[] = []
  const declared = new Set(raw.unavailable)
  const catalogs = raw.catalogs
  const now = Date.now()
  for (const section of SECTIONS) {
    const value = catalogs[section]
    if (declared.has(section) || !validSection(section, value)) {
      failed.push(section)
      const old = next.get(section)
      if (old) next.set(section, { ...old, at: now, stale: true, invalidated: false })
      continue
    }
    if (section === 'llmPricing') {
      // 每型号合并；本次缺价或明确 unavailable 的旧报价只能保留作历史，不能继续用于报价。
      const oldRows = next.get(section)?.value.data
      const freshRows = value.data as CatalogValue[]
      const fresh = new Map(freshRows.filter(r => typeof r.model === 'string').map(r => [r.model as string, r]))
      const missing = new Set<string>((Array.isArray(oldRows) ? oldRows : []).filter(object).map(r => String(r.model)).filter(id => !fresh.has(id)))
      const unavailable = Array.isArray(value.unavailable) ? value.unavailable : []
      for (const row of unavailable) { const id = typeof row === 'string' ? row : object(row) ? row.model : undefined; if (typeof id === 'string') { missing.add(id); fresh.delete(id) } }
      for (const [id, row] of fresh) {
        if (!['input', 'cached', 'output'].every(k => typeof row[k] === 'number' && Number.isFinite(row[k]) && (row[k] as number) >= 0)) { fresh.delete(id); missing.add(id) }
      }
      const merged = new Map((Array.isArray(oldRows) ? oldRows : []).filter(object).filter(r => typeof r.model === 'string').map(r => [r.model as string, r]))
      for (const [id, row] of fresh) merged.set(id, row)
      next.set(section, { value: { ...value, data: [...merged.values()], unavailable: [...missing] }, at: now, stale: missing.size > 0 })
    } else next.set(section, { value, at: now, stale: false })
  }
  // 整区价格失败必须冻结报价，不能沿用过期价格当现价。
  if (failed.includes('llmPricing')) {
    const old = next.get('llmPricing')
    if (old) next.set('llmPricing', { ...old, value: { ...old.value, unavailable: (Array.isArray(old.value.data) ? old.value.data : []).filter(object).map(r => r.model) }, stale: true })
  }
  const errors = failed.map(section => {
    const row = (Array.isArray(raw.errors) ? raw.errors : []).find(e => object(e) && e.section === section)
    const requestId = object(row) && typeof row.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(row.requestId) && !row.requestId.includes('skey_') ? row.requestId : null
    return { section, code: 'catalog_sync_failed', message: '该目录同步失败，旧快照已标记过期；未有快照时不可用', requestId }
  })
  epoch++; pending = new Map(); limited = new Map(); entries = next
  refresh = { status: raw.status === 'partial' || failed.length ? 'partial' : 'ok', syncedAt: raw.syncedAt, revision: raw.revision, unavailable: failed, errors }
  return sourceSnapshotStatus()
}
export function sourceSnapshotStatus() {
  try { current() } catch { return { refresh: null, sections: {}, cacheVersion: epoch, generationVerified: false as const } }
  const sections = Object.fromEntries(SECTIONS.map(section => {
    const entry = entries.get(section), sync = entry?.value.sync
    return [section, { cached: !!entry, stale: entry?.stale ?? !!refresh?.unavailable.includes(section), fetchedAt: object(sync) && typeof sync.fetchedAt === 'number' ? sync.fetchedAt : null }]
  }))
  return { refresh, sections, cacheVersion: epoch, generationVerified: false as const }
}
