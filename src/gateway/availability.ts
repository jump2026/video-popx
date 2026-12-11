import type { SourceAvailability } from './types.ts'

/** A directory declaration is not positive runtime evidence. Recheck expiry on every read. */
export function sourceModelConfirmed(model: SourceAvailability, now = Date.now()): boolean {
  const state = model.availability
  return model.available === true && model.declaredAvailable !== false && state?.status === 'available'
    && typeof state.verifiedAt === 'number' && Number.isFinite(state.verifiedAt) && state.verifiedAt > 0 && state.verifiedAt <= now
    && typeof state.validUntil === 'number' && Number.isFinite(state.validUntil) && state.validUntil > now && state.validUntil > state.verifiedAt
}

/** 新协议允许明确获准的未验证项；停用/冷却优先，旧协议仍要求有效确认。 */
export function sourceModelSelectable(model: SourceAvailability, now = Date.now()): boolean {
  if (model.selectable === false || model.declaredAvailable === false || model.available === false || model.availability?.status === 'temporarily_unavailable') return false
  return model.selectable === true || sourceModelConfirmed(model, now)
}

/** Custom channels retain their existing policy; PopxTV uses source selection permission. */
export function selectableMediaModel(model: SourceAvailability & { viaSource?: boolean }, now = Date.now()): boolean {
  return !model.viaSource || sourceModelSelectable(model, now)
}

/** Schedule directory reads for confirmation expiry and hidden models' cooldowns. */
export function nextSourceModelCheck(models: (SourceAvailability & { viaSource?: boolean })[], now = Date.now()): number | null {
  const times = models.filter(m => m.viaSource).flatMap(m => [m.availability?.validUntil, m.availability?.retryAt])
    .filter((at): at is number => typeof at === 'number' && Number.isFinite(at) && at > now)
  return times.length ? Math.min(...times) : null
}
