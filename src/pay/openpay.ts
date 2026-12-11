import { config } from '../config.ts'

/**
 * PopX 开放充值。
 *
 * 全部在服务端跑 —— 密钥是 Basic 认证的一半，露到前端等于把收款账号交出去。
 * 前端只拿得到 orderId 和 qrUrl（收银台链接本身带一次性 token，泄露也只是替人付钱）。
 *
 * 入账判定只认 `credited`，不认 `status`：
 * 文档里 paid 是「已支付待入账」，这中间可能失败，按 paid 发点会发空。
 */

const auth = () =>
  'Basic ' + Buffer.from(`${config.pay.clientId}:${config.pay.clientSecret}`).toString('base64')

export interface PayOrder {
  orderId: string
  amount: number
  qrUrl: string
  status: 'pending' | 'paid' | 'credited' | 'failed'
  credited: boolean
  creditedAt?: string
  curMoney?: number
  outTradeNo?: string
  expiresAt?: string
  remainingSeconds?: number
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${config.pay.baseUrl}${path}`, {
    ...init,
    headers: { authorization: auth(), 'content-type': 'application/json', ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(15000),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`充值接口 ${path} 返回 ${r.status}：${text.slice(0, 300)}`)
  return JSON.parse(text) as T
}

/**
 * 下单。
 * outTradeNo 必传：同号重复请求返回同一张单，网络抖动重试不会变成两笔钱。
 */
export function createOrder(input: {
  amount: number
  outTradeNo: string
  description?: string
  metadata?: Record<string, unknown>
}): Promise<PayOrder> {
  return call<PayOrder>('/orders', {
    method: 'POST',
    body: JSON.stringify({
      // 金额单位是元、两位小数，多的位数由我们截掉，不指望服务端兜
      amount: Math.round(input.amount * 100) / 100,
      outTradeNo: input.outTradeNo,
      description: input.description,
      metadata: input.metadata,
    }),
  })
}

export function getOrder(orderId: string): Promise<PayOrder> {
  // 文档：查询接口同时是补偿入口，回调没跟上时它会再试一次幂等入账
  return call<PayOrder>(`/orders/${encodeURIComponent(orderId)}`)
}

/** 终态：到了就别再轮询 */
export const isFinal = (o: PayOrder) => o.credited || o.status === 'credited' || o.status === 'failed'
