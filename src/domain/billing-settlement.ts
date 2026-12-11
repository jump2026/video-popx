/** Read-only presentation of saved receipts. Never infer provider charges or refunds from local state. */
const object = (value: unknown): Record<string, unknown> => {
  try {
    const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch { return {} }
}
const amount = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
const pointsText = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 6 })

export function usageSettlement(row: Record<string, unknown>, saved: {
  snapshot?: unknown; reserved?: unknown; params?: unknown; jobId?: unknown
}) {
  const snapshot = object(saved.snapshot), params = object(saved.params)
  const source = params.aiChannel === 'popxtv' || String(saved.jobId ?? '').startsWith('pj_') || object(snapshot.quotedPricing).viaSource === true
  const provider = source || snapshot.billingMode === 'provider' || params.billingMode === 'provider'
  const localChargedPoints = !provider && row.settled && !row.refunded ? amount(row.points) ?? 0 : 0
  const localRefundedPoints = !provider && row.refunded
    ? row.kind === 'agent' ? amount(saved.reserved) ?? 0 : row.settled ? amount(row.points) ?? 0 : 0
    : 0
  const localReservedPoints = !provider && row.kind === 'agent' && row.status === 'running' ? amount(saved.reserved) ?? 0 : 0
  const channelBillingState = source && ['reserved','settled','refunded'].includes(String(params.sourceBillingState)) ? String(params.sourceBillingState) : null
  const receiptFinal = ['done','completed','failed','rejected','cancelled'].includes(String(row.status)) || ['settled','refunded'].includes(channelBillingState ?? '')
  const channelChargedPoints = source && receiptFinal ? amount(params.sourceChargedPoints) : null
  const labels: Record<string, string> = { done: '已完成', completed: '已完成', failed: '失败', running: '处理中', pending: '待处理', cancelled: '已取消' }
  const statusLabel = !provider && localRefundedPoints > 0 ? '已退回' : labels[String(row.status)] ?? String(row.status)
  // A zero local debit is not a zero provider charge; legacy positive local charges remain unchanged.
  const localHistory = !provider && Boolean(row.settled || localRefundedPoints > 0 || localReservedPoints > 0)
  const billingMode = localHistory ? 'local' : 'provider'
  const billingChannel = source ? 'popxtv' : snapshot.billingMode === 'provider' ? 'custom' : params.aiChannel === 'custom' ? 'custom' : 'unknown'
  const billingLabel = localHistory
    ? localReservedPoints > 0 ? '历史本地预扣 ' + pointsText(localReservedPoints) + ' 点，待结算'
      : pointsText(localChargedPoints) + ' 点（历史本地实扣）' + (localRefundedPoints > 0 ? '；已退回 ' + pointsText(localRefundedPoints) + ' 点' : '')
    : channelChargedPoints !== null
      ? 'POPXTV 任务实扣 ' + pointsText(channelChargedPoints) + ' 点' + (channelBillingState === 'refunded' ? '（源站已退款）' : '')
      : (source ? 'POPXTV' : billingChannel === 'custom' ? '自定义 AI' : '渠道') + '实扣未同步；本站未扣点' + (channelBillingState === 'refunded' ? '（源站确认已退款）' : '')
  return { billingMode, billingChannel, statusLabel, billingLabel, localChargedPoints, localRefundedPoints, localReservedPoints, channelChargedPoints, channelBillingState }
}
