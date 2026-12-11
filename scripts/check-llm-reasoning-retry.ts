/** Local stream fixtures: reasoning may retry; visible output, tools and cancellation may not. */
import assert from 'node:assert/strict'
process.env.LLM_API_KEY = 'local-only'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_ROUTE_FAILS = '99'
process.env.LLM_RETRY_MAX_ATTEMPTS = '2'
process.env.LLM_RETRY_BASE_DELAY_MS = '10'
process.env.POINT_COST_YUAN = '0.01'
const originalFetch = globalThis.fetch
const reasoning = { type: 'reasoning', id: 'reason-1', summary: [] }
const event = (type: string, extra: Record<string, unknown> = {}) => ({ type, ...extra })
const added = event('response.output_item.added', { item: reasoning, output_index: 0 })
const done = event('response.output_item.done', { item: reasoning, output_index: 0 })
const delta = event('response.reasoning_summary_text.delta', { delta: 'thinking' })
const error = event('error', { error: { code: 'server_error', message: 'temporary disconnect' } })
let calls = 0
let events: Record<string, unknown>[] = []
let broken = false
const answer = () => Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant',
  status: 'completed', content: [{ type: 'output_text', text: 'recovered' }] }],
  usage: { input_tokens: 12, output_tokens: 2 } })
globalThis.fetch = async (url) => {
  if (String(url).endsWith('/api/pricing')) return Response.json({ data: [{ model_name: 'gpt-5.6-sol',
    model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K' }], group_ratio: { auto: 1 } })
  if (String(url).endsWith('/api/status')) return Response.json({ data: { quota_per_unit: 500000, price: 7.3 } })
  assert.ok(String(url).endsWith('/responses'))
  if (++calls > 1) return answer()
  const bytes = new TextEncoder().encode(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''))
  let sent = false
  return new Response(new ReadableStream({ pull(c) {
    if (!sent) { sent = true; c.enqueue(bytes) }
    else if (broken) c.error(new Error('socket closed'))
    else c.close()
  } }), { headers: { 'content-type': 'text/event-stream' } })
}
try {
  const { converse, LlmError } = await import('../src/gateway/llm.ts')
  const retryCases = [
    [delta, error], [added, delta, error], [added, delta, done, error],
    [added, event('response.content_part.added', { part: { type: 'reasoning_text' } }), delta, done, error],
    [added, delta, done], // EOF before a terminal event
    [delta, event('response.failed', { response: { status: 'failed', output: [reasoning], error: { code: 'server_error', message: 'temporary disconnect' } } })],
  ]
  for (const fixture of retryCases) {
    calls = 0; events = fixture
    const deltas: string[] = []
    const result = await converse({ input: [], onDelta: d => deltas.push(d.kind) })
    assert.equal(result.text, 'recovered')
    assert.equal(calls, 2)
    assert.ok(deltas.includes('reset'), 'Discard prior reasoning before retry')
  }
  broken = true; calls = 0; events = [added, delta, done]
  assert.equal((await converse({ input: [] })).text, 'recovered')
  assert.equal(calls, 2)
  broken = false
  for (const visible of [
    event('response.output_text.delta', { delta: 'partial answer' }),
    event('response.function_call_arguments.delta', { delta: '{' }),
    event('response.output_item.added', { item: { type: 'function_call', name: 'run_node' } }),
    event('response.output_item.done', { item: { type: 'message', content: [{ type: 'output_text', text: 'partial' }] } }),
    event('response.content_part.added', { part: { type: 'output_text', text: '' } }),
    event('response.failed', { response: { output: [{ type: 'message', content: [] }] } }),
  ]) {
    calls = 0; events = [added, delta, done, visible, error]
    await assert.rejects(converse({ input: [] }), e => e instanceof LlmError && e.spent && !e.retryable)
    assert.equal(calls, 1, 'Visible output or tool arguments must never be resent')
  }
  calls = 0; events = [added, delta, done, error]
  const controller = new AbortController()
  await assert.rejects(converse({ input: [], signal: controller.signal, onRetry: () => controller.abort() }))
  assert.equal(calls, 1, 'Cancellation wins over reasoning-only retry')
  calls = 0; events = [added, delta, done, event('error', { error: { code: 'invalid_request_error', message: 'Invalid schema: additionalProperties must be false' } })]
  await assert.rejects(converse({ input: [] }))
  assert.equal(calls, 1, 'Reasoning does not make deterministic errors retryable')
  console.log('PASS: reasoning item/delta/body-error/EOF/socket retry; text/tools/cancellation/schema guards')
} finally { globalThis.fetch = originalFetch }
