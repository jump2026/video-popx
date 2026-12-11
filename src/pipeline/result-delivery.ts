import type {Job} from '../gateway/types.ts'

/** Keep recovery coordinates and charges, never the account/session payload in raw. */
export function completedResultReceipt(job: Job): Job {
  const {raw, ...receipt} = job
  const history = raw.historyItem as {id?: unknown; imageUrl?: unknown; results?: unknown} | undefined
  return {...receipt, raw: {
    ...(typeof history?.id === 'string' ? {historyId: history.id} : {}),
    ...(typeof history?.imageUrl === 'string' ? {historyImageUrl: history.imageUrl} : {}),
  }}
}

export function savedCompletedResult(params: Record<string, unknown>, jobId: string): Job | null {
  const receipt = params.completedResult as Job | undefined
  return receipt?.id === jobId && receipt.status === 'completed' && receipt.raw ? receipt : null
}

export function generationAlreadyCompleted(params: Record<string, unknown>) {
  const stage = (params.resultDelivery as {stage?: string} | undefined)?.stage
  return stage === 'receiving' || stage === 'receive_failed' || stage === 'completed'
    || (params.completedResult as {status?: string} | undefined)?.status === 'completed'
}

/** Delivery survives process restarts independently of volatile generation progress. */
export function resultDeliveryProgress(params: Record<string, unknown>) {
  const delivery = params.resultDelivery as {stage?: string; message?: string} | undefined
  if (delivery?.stage !== 'receiving' && delivery?.stage !== 'receive_failed') return null
  const failed = delivery.stage === 'receive_failed'
  const detail = delivery.message ?? ''
  const sourceMissing = detail.includes('任务记录已失效')
  const blocked = failed && (detail.includes('备份失败') || sourceMissing)
  const transfer = params.deliveryTransfer as {received?: number; total?: number; state?: string} | undefined
  const received = Math.max(0, Number(transfer?.received) || 0)
  const total = Number(transfer?.total) || 0
  const size = (n: number) => (n / 1048576).toFixed(1) + ' MB'
  const text = received > 0 ? '正在接收 ' + size(received) + (total > 0 ? ' / ' + size(total) : '')
    : transfer?.state === 'queued' ? '等待接收资源' : '正在接收结果'
  return {
    pct: 100, stage: blocked ? 'receive_blocked' : delivery.stage,
    message: sourceMissing ? '需原图或历史记录链接恢复；请勿重新生成' : blocked ? '需上游恢复原图或备份；刷新页面无法解决' : text,
    detail: failed ? delivery.message ?? '结果暂时无法取回，将自动重试，无需重新生成。' : '生成已完成，' + text,
  }
}

/** Refresh must not repeatedly hammer a confirmed failed upstream backup. */
export function deliveryRetryDeferred(params: Record<string, unknown>, now = Date.now()) {
  const delivery = params.resultDelivery as {stage?: string; nextAttemptAt?: number} | undefined
  return delivery?.stage === 'receive_failed' && Number(delivery.nextAttemptAt) > now
}
