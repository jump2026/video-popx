/** 生成换模策略；与助手的文本回复、供应商内部重试分开计数。 */
export const GENERATION_RETRY_MAX = 10
export const GENERATION_MODEL_COOLDOWN_MS = 5 * 60_000

export type RetryStop = 'done' | 'pending' | 'unsafe' | 'exhausted' | 'no-candidate' | 'catalog-unavailable' | 'confirmation' | 'budget' | 'changed' | 'cancelled'
export interface GenerationRetryReceipt {
  version: 1
  retries: number
  maxRetries: number
  stop: RetryStop
  models: string[]
  attempts?: GenerationAttempt[]
}

export interface GenerationAttempt {
  artifactId: string
  model: string
  jobId: string | null
  requestId: string | null
  createRequestId?: string | null
  queryRequestId?: string | null
  state: string
  errorCode: string | null
  reservedPoints: number | null
  chargedPoints: number | null
  billingState: string | null
}

export class GenerationRetryStopped extends Error {
  readonly receipt: GenerationRetryReceipt
  constructor(message: string, receipt: GenerationRetryReceipt) { super(message); this.receipt = receipt }
}

export function generationRetryReceipt(value: unknown): GenerationRetryReceipt | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as GenerationRetryReceipt
  return v.version === 1 && Number.isInteger(v.retries) && v.retries >= 0 && v.retries <= GENERATION_RETRY_MAX
    && v.maxRetries === GENERATION_RETRY_MAX && Array.isArray(v.models) && v.models.length <= GENERATION_RETRY_MAX + 1
    && v.models.every(m => typeof m === 'string') && new Set(v.models).size === v.models.length
    && ['done', 'pending', 'unsafe', 'exhausted', 'no-candidate', 'catalog-unavailable', 'confirmation', 'budget', 'changed', 'cancelled'].includes(v.stop) ? v : undefined
}

/**
 * 一次授权内的串行尝试。不能重复用同一个 model；next 必须自己校验精确参数。
 * running / 提交未确认 / 审核等不安全失败由 safe 拦住，绝不靠换模型绕过。
 */
export async function retryGeneration<S extends { model: string }, R>(input: {
  initial: S
  signal?: AbortSignal
  /** 手动确认的首选模型不受自动选型冷却限制。 */
  respectInitialCooldown?: boolean
  attempt: (spec: S, retry: number) => Promise<R>
  state: (result: R) => 'done' | 'pending' | 'failed'
  safe: (result: R) => boolean
  cooling: (model: string) => boolean
  cool: (model: string) => void
  next: (spec: S, result: R | null, tried: ReadonlySet<string>) => Promise<S | null>
  authorize: (spec: S, retry: number) => Promise<'ok' | 'confirmation' | 'budget' | 'changed' | 'unsafe'>
  switched?: (from: string, to: string, retry: number) => void
}): Promise<{ result: R | null; receipt: GenerationRetryReceipt }> {
  const tried = new Set<string>()
  let spec = input.initial
  let result: R | null = null
  const receipt = (stop: RetryStop) => ({ result, receipt: { version: 1 as const, retries: Math.max(0, tried.size - 1), maxRetries: GENERATION_RETRY_MAX, stop, models: [...tried] } })
  const cooling = (model: string) => !(tried.size === 0 && model === input.initial.model && input.respectInitialCooldown === false) && input.cooling(model)
  try {
    for (;;) {
      if (input.signal?.aborted) return receipt('cancelled')
      if (tried.has(spec.model) || cooling(spec.model)) {
        const next = await input.next(spec, result, tried)
        if (!next || tried.has(next.model) || cooling(next.model)) return receipt('no-candidate')
        spec = next
        continue
      }
      const retry = tried.size
      const permission = await input.authorize(spec, retry)
      if (permission !== 'ok') return receipt(permission)
      // await authorize 期间可能有另一张卡让这个模型进入冷却。
      if (input.signal?.aborted) return receipt('cancelled')
      if (cooling(spec.model)) continue
      const previous = [...tried].at(-1)
      if (previous || spec.model !== input.initial.model) input.switched?.(previous ?? input.initial.model, spec.model, retry)
      tried.add(spec.model)
      result = await input.attempt(spec, retry)
      const state = input.state(result)
      if (state !== 'failed') return receipt(state)
      if (!input.safe(result)) return receipt('unsafe')
      input.cool(spec.model)
      if (tried.size >= GENERATION_RETRY_MAX + 1) return receipt('exhausted')
      const next = await input.next(spec, result, tried)
      if (!next || tried.has(next.model) || cooling(next.model)) return receipt('no-candidate')
      spec = next
    }
  } catch (error) {
    // 冷却存储/报价/目录等任一环节异常也要带上最终回执，不能让调用方重开下单预算。
    const code = error instanceof Error && 'code' in error ? error.code : null
    const stop = code === 'generation_context_changed' ? 'changed' : code === 'generation_cancelled' ? 'cancelled' : 'unsafe'
    throw error instanceof GenerationRetryStopped ? error
      : new GenerationRetryStopped(error instanceof Error ? error.message : String(error), receipt(stop).receipt)
  }
}
