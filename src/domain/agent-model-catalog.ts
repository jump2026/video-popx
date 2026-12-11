import type { SourceAvailability } from '../gateway/types.ts'
import { sourceModelConfirmed, sourceModelSelectable } from '../gateway/availability.ts'

/** Selection evidence is directory metadata, never proof of successful generation. */
export function modelCatalogSelection(model: SourceAvailability & {
  viaSource?: boolean
  sourcePriceLabel?: string
  billingType?: string
  parameters?: Record<string, unknown>
}): Record<string, unknown> {
  const confirmed = sourceModelConfirmed(model)
  const status = model.viaSource && model.availability?.status === 'available' && !confirmed ? 'unknown' : model.availability?.status ?? 'unknown'
  const available = status === 'temporarily_unavailable' || model.available === false || model.declaredAvailable === false
    ? false
    : model.viaSource ? confirmed ? true : null : model.available === true ? true : null
  return {
    可选: model.viaSource ? sourceModelSelectable(model) : model.available !== false,
    可用: available,
    ...(model.viaSource && available === null ? { 验证说明: '未验证：源站已开放，尚未验证近期生成；是否可新选以可选字段为准' } : {}),
    声明可用: model.declaredAvailable ?? null,
    可用性: {
      状态: status,
      原因: model.availability?.reason ?? null,
      观察时间: model.availability?.observedAt ?? null,
      重试时间: model.availability?.retryAt ?? null,
      确认时间: model.viaSource && !confirmed ? null : model.availability?.verifiedAt ?? null,
      有效期至: model.viaSource && !confirmed ? null : model.availability?.validUntil ?? null,
    },
    计费类型: model.billingType ?? null,
    ...(model.viaSource ? {
      源站价格说明: model.sourcePriceLabel?.trim() || '源站未提供价格说明，不能视为免费；实扣以源站为准',
      公开参数: model.parameters ?? null,
    } : {}),
  }
}

/**
 * Share identical long limit objects inside one NEW list_models result.
 * Keep every model and its prices; all referenced rules travel in the same
 * result. Persist this representation once, never rewrite historical inputs.
 */
export function compactModelCatalog(catalog: Record<string, unknown>): Record<string, unknown> {
  if (process.env.AGENT_COMPACT_MODEL_CATALOG === '0') return catalog
  const rows = ['image', 'video'].flatMap(kind =>
    Array.isArray(catalog[kind]) ? catalog[kind] as Record<string, unknown>[] : [])
  const counts = new Map<string, number>()
  for (const row of rows) {
    const limits = row.输入限制
    if (!limits || typeof limits !== 'object' || Array.isArray(limits)) continue
    const serialized = JSON.stringify(limits)
    if (serialized.length > 300) counts.set(serialized, (counts.get(serialized) ?? 0) + 1)
  }
  const references = new Map<string, string>()
  const definitions: Record<string, unknown> = {}
  for (const [serialized, count] of counts) {
    if (count < 2) continue
    const id = `限制${references.size + 1}`
    references.set(serialized, id)
    definitions[id] = JSON.parse(serialized)
  }
  if (!references.size) return catalog
  const result = { ...catalog }
  for (const kind of ['image', 'video']) {
    if (!Array.isArray(catalog[kind])) continue
    result[kind] = (catalog[kind] as Record<string, unknown>[]).map(row => {
      const id = references.get(JSON.stringify(row.输入限制))
      return id ? { ...row, 输入限制: { 引用: id } } : row
    })
  }
  result.共用输入限制 = definitions
  result.限制读取说明 = '输入限制中的「引用」指向本回包的共用输入限制，完整规则已在此提供，无需另查；各模型的价格、渠道及其他字段仍按各自条目。'
  const length = JSON.stringify(result).length
  // packResult currently cuts at 30K characters. Never create references
  // whose definitions would be cut off later in that same result.
  return length <= 30_000 && length < JSON.stringify(catalog).length ? result : catalog
}

/** Preserve a complete JSON result, or explicitly require a narrower read; never cut capability facts. */
export function packModelCatalogResult(value:unknown):string {
 const text=JSON.stringify(value)
 if(text.length<=240000)return text
 return JSON.stringify({error:'model_catalog_too_large',note:'目录超过上下文安全上限；请用 kind=video 和 requirements 缩小场景查询，不要猜测未读字段。',catalogComplete:false})
}
