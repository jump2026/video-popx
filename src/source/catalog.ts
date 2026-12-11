/** 源站模型只从 /v1/models 取；旧默认名可以匹配别名，显式指定的陌生模型不能偷换。 */
import { sourceModels } from './client.ts'
import { sourceErrorOf } from './errors.ts'
import { sourceIdentity } from './snapshot.ts'
export { sourceIdentity } from './snapshot.ts'

export interface SourceModel { id: string; vision: boolean; webSearch: boolean; preferredProtocol?: 'chat' | 'responses' }
type Defaults = Partial<Record<'chat' | 'vision' | 'webSearch', string | null>>
let cached: { identity: string; at: number; models: SourceModel[]; defaults: Defaults } | null = null
export const resetSourceCatalog = () => { cached = null }
export function cachedSourceModels(): SourceModel[] {
  try { return cached?.identity === sourceIdentity() && Date.now() - cached.at < 600_000 ? cached.models : [] } catch { return [] }
}
export function sourceDefaultModel(purpose: keyof Defaults): string | null {
  const models = cachedSourceModels()
  const declared = cached?.defaults[purpose]
  const capable = models.filter(m => purpose === 'chat' || m[purpose])
  // 源站明确给 null（或声明了不在本 Key 目录里的默认值）时，不能自行另选。
  if (cached && Object.hasOwn(cached.defaults, purpose)) return capable.find(m => m.id === declared)?.id ?? null
  // 兼容尚未声明 defaults 的旧版源站，仍只能选本目录明确声明能力的模型。
  return capable[0]?.id ?? null
}
export async function sourceModelCatalog(force = false): Promise<SourceModel[]> {
  const identity = sourceIdentity()
  const known = cachedSourceModels()
  if (!force && known.length) return known
  // S7 能力是模型的平铺字段；旧目录未声明时仍按不可确认处理。
  const raw = await sourceModels('llm', force) as { defaults?: Defaults; data?: { id?: unknown; vision?: boolean; webSearch?: boolean; preferredProtocol?: string }[] }
  const models: SourceModel[] = (Array.isArray(raw?.data) ? raw.data : []).filter(m => typeof m.id === 'string' && m.id.trim() && !['messages', 'anthropic'].includes(m.preferredProtocol ?? ''))
    .map(m => ({ id: String(m.id), vision: m.vision === true, webSearch: m.webSearch === true, ...(m.preferredProtocol === 'chat' || m.preferredProtocol === 'responses' ? { preferredProtocol: m.preferredProtocol } : {}) }))
  cached = { identity, at: Date.now(), models, defaults: raw?.defaults ?? {} }
  return models
}
const alias = (s: string) => s.toLowerCase().replace(/[._]/g, '-').replace(/-\d{6,8}$/, '')
export function matchSourceModel(models: SourceModel[], requested: string, defaultIndex?: number): string | null {
  return models.find(m => m.id === requested)?.id ?? models.find(m => alias(m.id) === alias(requested))?.id
    ?? (defaultIndex !== undefined && models.length ? models[Math.min(defaultIndex, models.length - 1)]!.id : null)
}
export async function resolveSourceModel(requested: string, defaultIndex?: number): Promise<string> {
  const models = await sourceModelCatalog()
  const model = matchSourceModel(models, requested) ?? (defaultIndex !== undefined ? sourceDefaultModel('chat') : null)
  if (!model) throw sourceErrorOf('model_not_available', 403)
  return model
}
