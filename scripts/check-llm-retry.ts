/**
 * 文本中转重试的无成本回归：本机假上游分别让 504 / 429 前两次失败、第三次回 SSE；
 * 再回一次借 503 外壳的额度错误和确定性的工具 schema 错误。证明瞬时故障会等、
 * 确定性错误不会盲等，且只发 gpt-5.6-sol。
 */
import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'

let transientCalls = 0
let busyCalls = 0
let switchCalls = 0
let authCalls = 0
let pricingCalls = 0
let hangPricing = false
let quotaCalls = 0
let schemaCalls = 0
let missingParameterCalls = 0
let reasoningSpentCalls = 0
let spentCalls = 0
let bodyErrCalls = 0
let bodyErrItemCalls = 0
let invalidRequestCalls = 0
let invalidParameterCalls = 0
let invalidSchemaCalls = 0
let attemptTimeoutCalls = 0
/** minimal-case 每一发收到的思考档（10-08：gpt-6.1-sol 不收 minimal） */
const minimalEfforts: string[] = []
const seen: { model?: string; stream?: boolean }[] = []

const server = createServer(async (req, res) => {
  if (req.url === '/api/pricing') {
    pricingCalls++
    if (hangPricing) return
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({
      // 后台改模型配置时，价目表可能先短暂缺行；第三次恢复。
      data: pricingCalls < 3 ? [] : [{
        model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1,
        cache_ratio: 1, create_cache_ratio: 1, tags: 'Reasoning,Tools,372K',
      }],
      // auto = 不传分组时的默认线路（routeFor 跟着 LLM_AGENT_GROUP 走）；高可用给下面那次显式取价用
      group_ratio: { auto: 1, 高可用: 1 },
    }))
  }
  if (req.url === '/api/status') {
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({ data: { quota_per_unit: 500000, price: 7.3 } }))
  }
  if (req.url !== '/v1/responses') {
    res.statusCode = 404
    return res.end()
  }

  let body = ''
  for await (const chunk of req) body += chunk
  const input = JSON.parse(body) as { model?: string; stream?: boolean; input?: unknown }
  seen.push({ model: input.model, stream: input.stream })
  if (body.includes('quota-case')) {
    quotaCalls++
    res.statusCode = 503
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({
      error: { code: 'service_unavailable_error', message: 'The usage limit has been reached' },
    }))
  }
  if (body.includes('invalid-request-case')) {
    invalidRequestCalls++
    res.statusCode = 400
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({
      error: { code: 'invalid_request', message: 'invalid_request: malformed request body' },
    }))
  }
  if (body.includes('invalid-parameter-case')) {
    invalidParameterCalls++
    res.statusCode = 400
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({
      error: { code: 'invalid_parameter', message: 'invalid_parameter: unsupported parameter foo' },
    }))
  }
  if (body.includes('invalid-schema-case')) {
    invalidSchemaCalls++
    res.statusCode = 503
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({
      error: { code: 'invalid_schema', message: 'Invalid schema: additionalProperties must be false' },
    }))
  }
  if (body.includes('attempt-timeout-case')) {
    attemptTimeoutCalls++
    if (attemptTimeoutCalls === 1) {
      // Send headers and then stay silent. The client must abandon this
      // attempt at its per-attempt deadline and retry the same request.
      res.statusCode = 200
      res.setHeader('content-type', 'text/event-stream')
      res.write(': connected\n\n')
      return
    }
  }
  if (body.includes('schema-case')) {
    schemaCalls++
    res.statusCode = 503
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({
      error: {
        code: 'invalid_request_error',
        message: "Invalid schema for function 'director_pipeline': In context=('properties', 'options', 'type', '0'), 'additionalProperties' is required to be supplied and to be false",
      },
    }))
  }
  if (body.includes('missing-parameter-case')) {
    missingParameterCalls++
    res.statusCode = 503
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({
      error: {
        code: 'invalid_request_error',
        message: "MissingParameter param=input.status: required field is missing",
      },
    }))
  }
  if (body.includes('minimal-case')) {
    const effort = (JSON.parse(body) as { reasoning?: { effort?: string } }).reasoning?.effort
    minimalEfforts.push(String(effort))
    if (effort === 'minimal') {
      // 10-08 中转原话（gpt-6.1-sol 不收 minimal；另一种回法是 503 + Unsupported value: 'minimal'）
      res.statusCode = 400
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ error: {
        message: "当前思考强度不支持该模型，请调整 reasoning_effort 参数或切换模型（如 'high' 仅支持部分模型）", type: 'thinking_error', code: null,
      } }))
    }
    res.statusCode = 200
    res.setHeader('content-type', 'text/event-stream')
    const response = {
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: '好了' }] }],
      usage: { input_tokens: 12, output_tokens: 2, input_tokens_details: { cached_tokens: 0 } },
    }
    return res.end(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response })}\n\n`)
  }
  if (body.includes('busy-case')) {
    busyCalls++
    if (busyCalls < 3) {
      res.statusCode = 429
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({
        error: { code: 'server_is_overloaded', message: 'high demand' },
      }))
    }
  }
  if (body.includes('switch-case')) {
    switchCalls++
    if (switchCalls < 3) {
      res.statusCode = 403
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({
        error: { code: 'model_not_available', message: 'This token has no access to model while route updates' },
      }))
    }
  }
  if (body.includes('auth-case')) {
    authCalls++
    res.statusCode = 401
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({ error: { code: 'invalid_api_key', message: 'bad key' } }))
  }
  if (body.includes('spent-case') && !body.includes('reasoning-spent-case')) {
    spentCalls++
    res.statusCode = 200
    res.setHeader('content-type', 'text/event-stream')
    const item = { type: 'message', content: [{ type: 'output_text', text: '半截' }] }
    res.write(`event: response.output_item.done\ndata: ${JSON.stringify({
      type: 'response.output_item.done', output_index: 0, item,
    })}\n\n`)
    return res.end(`event: error\ndata: ${JSON.stringify({
      type: 'error', error: { code: 'server_error', message: 'stream broke after output' },
    })}\n\n`)
  }
  if (body.includes('reasoning-spent-case')) {
    reasoningSpentCalls++
    res.statusCode = 200
    res.setHeader('content-type', 'text/event-stream')
    res.write(`event: response.reasoning_summary_text.delta\ndata: ${JSON.stringify({
      type: 'response.reasoning_summary_text.delta', delta: '思考了一半',
    })}\n\n`)
    return res.end(`event: error\ndata: ${JSON.stringify({
      type: 'error', error: { code: 'server_error', message: 'stream broke after reasoning' },
    })}\n\n`)
  }

  /*
   * 2026-08-19 那次故障的形状：HTTP **200**、SSE 跑到了 `response.completed`，
   * 只是最终那份 response 正文里挂着 `error` —— 中转在报「我转发给上游失败了」。
   * 这一条以前落在重试圈外面，秒挂不重试；现在必须和 429 一样被自动吃掉。
   */
  const upstreamFailed = {
    type: 'response.completed',
    response: { status: 'completed', output: [], error: { message: 'Upstream request failed' } },
  }
  // 先出过内容再挂 error —— 这一发烧过 token 了，重发闸必须拦住（放在 body-error-case 之前判）
  if (body.includes('body-error-after-item-case')) {
    bodyErrItemCalls++
    res.statusCode = 200
    res.setHeader('content-type', 'text/event-stream')
    res.write(`event: response.output_item.done\ndata: ${JSON.stringify({
      type: 'response.output_item.done',
      output_index: 0,
      item: { type: 'message', content: [{ type: 'output_text', text: '半截' }] },
    })}\n\n`)
    return res.end(`event: response.completed\ndata: ${JSON.stringify(upstreamFailed)}\n\n`)
  }
  if (body.includes('body-error-case')) {
    bodyErrCalls++
    if (bodyErrCalls < 3) {
      res.statusCode = 200
      res.setHeader('content-type', 'text/event-stream')
      return res.end(`event: response.completed\ndata: ${JSON.stringify(upstreamFailed)}\n\n`)
    }
  }

  if (!body.includes('pricing-transition-case')) {
    transientCalls++
    if (transientCalls < 3) {
      res.statusCode = 504
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ error: { code: 'bad_response_status_code', message: 'openai_error' } }))
    }
  }
  res.statusCode = 200
  res.setHeader('content-type', 'text/event-stream')
  const response = {
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: '好了' }] }],
    usage: { input_tokens: 12, output_tokens: 2, input_tokens_details: { cached_tokens: 0 } },
  }
  res.end(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response })}\n\n`)
})

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
assert(address && typeof address === 'object')
process.env.LLM_BASE_URL = `http://127.0.0.1:${address.port}/v1`
process.env.LLM_API_KEY = 'local-test-only'
process.env.LLM_MODEL = 'gpt-5.6-sol'
/*
 * 这道闸只管「同一条线上重试到好」。换线路是 check-llm-failover.ts 的事 ——
 * 2026-09-16 起不传分组的调用也会换线（见 llm.ts 的 routeFor），
 * 不把阈值顶上去的话，下面 504 那一case 连挂 2 发就跑去换线，验不到原地重试。
 */
process.env.LLM_ROUTE_FAILS = '99'
process.env.LLM_RETRY_MAX_ATTEMPTS = '3'
process.env.LLM_RETRY_TOTAL_MS = '60000'
process.env.LLM_RETRY_BASE_DELAY_MS = '10'
process.env.LLM_ATTEMPT_TIMEOUT_MS = '100'
process.env.POINTS_PER_YUAN = '10'

try {
  const { pricing, respond, LlmError } = await import('../src/gateway/llm.ts')
  const pricingRetries: number[] = []
  const priced = await respond({ text: 'pricing-transition-case', onRetry: (x) => pricingRetries.push(x.attempt) })
  assert.equal(priced.text, '好了')
  assert.equal(pricingCalls, 3)
  assert.deepEqual(pricingRetries, [2, 3])
  // 不收 minimal 的型号：被拒一次就记下、改 low 重发（不算瞬时失败、不退避）；同一型号下一发直接 low
  const minimalRetries: number[] = []
  const lowered = await respond({ text: 'minimal-case 一', effort: 'minimal', onRetry: (x) => minimalRetries.push(x.attempt) })
  assert.equal(lowered.text, '好了')
  assert.deepEqual(minimalEfforts, ['minimal', 'low'])
  assert.equal(minimalRetries.length, 0, '改档重发不该当成瞬时失败去退避')
  await respond({ text: 'minimal-case 二', effort: 'minimal' })
  assert.deepEqual(minimalEfforts, ['minimal', 'low', 'low'], '记住了：同一型号不再先发 minimal')

  const retries: number[] = []
  const ok = await respond({ text: 'transient-case', onRetry: (x) => retries.push(x.attempt) })
  assert.equal(ok.text, '好了')
  assert.equal(transientCalls, 3)
  assert.deepEqual(retries, [2, 3])

  const timeoutRetries: number[] = []
  const timeoutStarted = Date.now()
  const timeoutRecovered = await respond({ text: 'attempt-timeout-case', onRetry: (x) => timeoutRetries.push(x.attempt) })
  assert.equal(timeoutRecovered.text, '好了')
  assert.equal(attemptTimeoutCalls, 2)
  assert.deepEqual(timeoutRetries, [2])
  assert(Date.now() - timeoutStarted >= 90 && Date.now() - timeoutStarted < 2000)

  const busyRetries: number[] = []
  const busy = await respond({ text: 'busy-case', onRetry: (x) => busyRetries.push(x.attempt) })
  assert.equal(busy.text, '好了')
  assert.equal(busyCalls, 3)
  assert.deepEqual(busyRetries, [2, 3])

  const switchRetries: number[] = []
  const switched = await respond({ text: 'switch-case', onRetry: (x) => switchRetries.push(x.attempt) })
  assert.equal(switched.text, '好了')
  assert.equal(switchCalls, 3)
  assert.deepEqual(switchRetries, [2, 3])

  await assert.rejects(
    respond({ text: 'auth-case' }),
    (err: unknown) => err instanceof LlmError && err.status === 401,
  )
  assert.equal(authCalls, 1)

  await assert.rejects(
    respond({ text: 'quota-case' }),
    (err: unknown) => err instanceof LlmError && err.status === 503,
  )
  assert.equal(quotaCalls, 1)

  // 请求格式/schema 错误是确定性的，即使中转套上 5xx，也只能发一发。
  await assert.rejects(
    respond({ text: 'invalid-request-case' }),
    (err: unknown) => err instanceof LlmError && err.status === 400,
  )
  assert.equal(invalidRequestCalls, 1)
  await assert.rejects(
    respond({ text: 'invalid-parameter-case' }),
    (err: unknown) => err instanceof LlmError && err.status === 400,
  )
  assert.equal(invalidParameterCalls, 1)
  await assert.rejects(
    respond({ text: 'invalid-schema-case' }),
    (err: unknown) => err instanceof LlmError && err.status === 503,
  )
  assert.equal(invalidSchemaCalls, 1)

  // A malformed strict-tool schema is deterministic even when the relay wraps
  // it in HTTP 503. Retrying the same payload only burns time and duplicate
  // requests; it must fail on the first attempt with the upstream detail intact.
  await assert.rejects(
    respond({ text: 'schema-case' }),
    (err: unknown) => err instanceof LlmError && err.status === 503
      && /Invalid schema/.test(err.detail),
  )
  assert.equal(schemaCalls, 1)

  // Older relay responses spell this validation error as one camel-cased word.
  // It is still deterministic and must not fall through the 5xx retry branch.
  await assert.rejects(
    respond({ text: 'missing-parameter-case' }),
    (err: unknown) => err instanceof LlmError && err.status === 503
      && /MissingParameter/.test(err.detail),
  )
  assert.equal(missingParameterCalls, 1)

  await assert.rejects(
    respond({ text: 'spent-case' }),
    (err: unknown) => err instanceof LlmError && err.spent === true,
  )
  assert.equal(spentCalls, 1)
  await assert.rejects(
    respond({ text: 'reasoning-spent-case' }),
    (err: unknown) => err instanceof LlmError && err.spent === true,
  )
  assert.equal(reasoningSpentCalls, 3, 'Reasoning-only failures may retry within the configured bound')

  // 200 + 完整 SSE + 正文挂 error：前两发挂、第三发通，用户全程无感（对照 2026-08-19 的秒挂）
  const bodyErrRetries: number[] = []
  const healed = await respond({ text: 'body-error-case', onRetry: (x) => bodyErrRetries.push(x.attempt) })
  assert.equal(healed.text, '好了')
  assert.equal(bodyErrCalls, 3)
  assert.deepEqual(bodyErrRetries, [2, 3])

  // 同样的正文 error，但这一发已经吐过内容 —— 烧过 token 就不许重发，只能打这一次
  await assert.rejects(
    respond({ text: 'body-error-after-item-case' }),
    (err: unknown) => err instanceof LlmError && err.spent === true,
  )
  assert.equal(bodyErrItemCalls, 1)

  // A stopped turn must also cancel pricing, before any model request or
  // reserve is created. The fake pricing endpoint deliberately never replies.
  hangPricing = true
  const pricingAbort = new AbortController()
  const pricingStarted = Date.now()
  setTimeout(() => pricingAbort.abort(), 20)
  await assert.rejects(
    pricing('gpt-5.6-sol', true, '高可用', pricingAbort.signal),
    (err: unknown) => err instanceof LlmError && err.status === 0,
  )
  assert(Date.now() - pricingStarted < 500)
  hangPricing = false

  assert(seen.every((x) => x.model === 'gpt-5.6-sol' && x.stream === true))
  console.log('✓ 价目缺行 / 403 切换 / 504 / 429 / 正文挂 error 均自动恢复；'
    + '401、额度 503、确定性 schema/MissingParameter 503、已出内容断流、已出内容后挂 error 不盲重试；'
    + '不收 minimal 的型号改 low 重发一次并记住')
} finally {
  await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
}
