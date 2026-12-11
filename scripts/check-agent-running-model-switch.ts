import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

/*
 * A model turn can overlap an administrator save. The old response must not
 * restore its context measurement after the save resets it, and the next turn
 * must use the migrated route. This test uses a local fake relay; it never
 * spends a real model request.
 */
process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-agent-running-switch-`)
process.env.LLM_API_KEY = 'running-switch-test-key'
process.env.LLM_AGENTS = '莎莎:model-a'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.POINTS_PER_YUAN = '1'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'

const pricingBody = {
  data: [
    { model_name: 'model-a', model_ratio: 1, completion_ratio: 1, tags: '128K', enable_groups: ['auto'] },
    { model_name: 'model-b', model_ratio: 1, completion_ratio: 1, tags: '256K', enable_groups: ['auto'] },
  ],
  group_ratio: { auto: 1 },
}
const requests: string[] = []
let responseCount = 0

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  if (url.endsWith('/api/pricing')) {
    return new Response(JSON.stringify(pricingBody), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (url.endsWith('/api/status')) {
    return new Response(JSON.stringify({ data: { quota_per_unit: 1, price: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (url.endsWith('/responses')) {
    const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string }
    requests.push(String(body.model ?? ''))
    responseCount++
    if (responseCount === 1) {
      /* Simulate the administrator changing莎莎 while model-a is still in
         flight. The migration resets ctxTokens/ctxWindow before the old
         response is returned. */
      agentPersonas.save([{ id: 'a', name: '莎莎', groupName: 'auto', model: 'model-b', wire: '' }])
      return new Response(JSON.stringify({
        output: [{ type: 'function_call', call_id: 'load-1', name: 'load_tools', arguments: JSON.stringify({ names: ['read_canvas'] }) }],
        usage: { input_tokens: 101, output_tokens: 3, input_tokens_details: { cached_tokens: 0 } },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({
      output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '已按新底座继续。' }] }],
      /* Zero usage makes an accidental old-response write observable: the
         migrated session must remain at zero after this final turn. */
      usage: { input_tokens: 0, output_tokens: 0, input_tokens_details: { cached_tokens: 0 } },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return new Response('{}', { status: 404 })
}) as typeof fetch

const { users, films, agentMessages, agentPersonas, agentSessions } = await import('../src/db/index.ts')
const { runAgent } = await import('../src/domain/agent.ts')
users.upsert({ sub: 'running-switch-user', username: 'running-switch-user', name: '运行中切换测试', picture: '' }, '')
const film = films.create({ title: 'running model switch', ownerSub: 'running-switch-user' })
const session = agentSessions.create('running-switch-user', film.id, '运行中换模型', 'model-a', 'auto')
agentSessions.patch(session.id, { ctxTokens: 9000, ctxWindow: 120000 })

const events: unknown[] = []
const result = await runAgent({
  user: users.get('running-switch-user')!,
  session,
  emit: event => events.push(event),
  gate: () => ({ ok: true }),
  signal: new AbortController().signal,
  deliveryId: 'running-model-switch-test',
}, '继续处理这个工程', {})

assert.equal(result.stopped, false)
assert.deepEqual(requests, ['model-a', 'model-b'], '下一轮必须使用管理员刚切换的新模型')
const saved = agentSessions.get(session.id)!
assert.equal(saved.model, 'model-b')
assert.equal(saved.groupName, 'auto')
assert.equal(saved.ctxTokens, 0, '旧模型响应不得覆盖迁移时清零的上下文计量')
assert.equal(saved.ctxWindow, 0, '旧模型窗口不得覆盖迁移时清零的上下文计量')
assert.ok((events as { type?: string; ctxTokens?: number }[]).some(e => e.type === 'context' && e.ctxTokens === 0), '模型切换后应向前端发出清零上下文事件')
assert.ok(agentMessages.list(session.id).some(m => m.text.includes('已按新底座继续。')))
console.log('PASS: in-flight model switch refreshes route and preserves migrated context reset')
