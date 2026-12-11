/**
 * Integration regression for the Agent compaction trigger.
 *
 * The relay deliberately omits usage on tool-call turns. A large tool result
 * must still cause the next model turn to compact, while a single turn must
 * not compact twice and another film's history must never trigger compaction.
 * The fake relay is local and never creates a paid media task.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-agent-compaction-loop-`)
process.env.LLM_API_KEY = 'agent-compaction-loop-test-key'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol,Boundary:boundary-model'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_MODEL_WINDOWS = 'gpt-5.6-sol=12000,boundary-model=500000'
process.env.LLM_MODEL_MAX_OUTPUT = 'gpt-5.6-sol=4096'
process.env.AGENT_COMPACT_KEEP = '2'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'
process.env.LLM_ATTEMPT_TIMEOUT_MS = '1000'

const counts = { summary: 0, cancelSummary: 0, initialMain: 0, toolMain: 0, scopeMain: 0 }
let cancelSummaryMode = false
const pricing = {
  data: [{
    model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1,
    cache_ratio: 1, create_cache_ratio: 1, tags: '12K', enable_groups: ['auto'],
  }, {model_name:'boundary-model',model_ratio:1,completion_ratio:1,tags:'500K',enable_groups:['auto']}],
  group_ratio: { auto: 1 },
}

const textIn = (body: Record<string, unknown>): string => JSON.stringify(body.input ?? '')
const response = (output: Record<string, unknown>[], usage?: Record<string, unknown>) =>
  new Response(JSON.stringify({ output, ...(usage ? { usage } : {}) }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
const answer = (text: string) => response([{
  type: 'message', role: 'assistant', status: 'completed',
  content: [{ type: 'output_text', text }],
}])

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  if (url.endsWith('/api/pricing')) return new Response(JSON.stringify(pricing), {
    status: 200, headers: { 'content-type': 'application/json' },
  })
  if (url.endsWith('/api/status')) return new Response(JSON.stringify({ data: { quota_per_unit: 1, price: 1 } }), {
    status: 200, headers: { 'content-type': 'application/json' },
  })
  if (!url.endsWith('/responses')) return new Response('{}', { status: 404 })

  const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
  const inputText = textIn(body)
  // The compactor's request has a distinctive instruction and must be counted
  // before scenario matching because its dump also contains the user's text.
  // Large-window models compact on the main request's own prefix (same instructions/tools, cache hit),
  // so the instruction rides in the last input item instead of `instructions` — count both shapes.
  // 10-12 摘要提示词改成「整理成一份交接记录」（逐镜写的交接记录），老说法留着认存量
  const summaryMark = (t: string) => t.includes('整理成一份交接记录') || t.includes('压成一段交接说明')
  const isSummary = summaryMark(String(body.instructions ?? '')) || summaryMark(inputText)
  if (isSummary && cancelSummaryMode) {
    counts.cancelSummary++
    if (counts.cancelSummary === 1) {
      await new Promise<never>((_resolve, reject) => {
        const signal = init?.signal
        const abort = () => reject(signal?.reason ?? new DOMException('cancelled', 'AbortError'))
        if (signal?.aborted) abort()
        else signal?.addEventListener('abort', abort, { once: true })
      })
    }
    return answer('取消后重新压缩成功。')
  }
  if (isSummary) {
    counts.summary++
    return answer('摘要：保留当前工程任务、已完成步骤和下一步。')
  }
  if (inputText.includes('scenario-initial')) {
    counts.initialMain++
    return answer('initial done')
  }
  if (inputText.includes('scenario-tool')) {
    if (counts.toolMain === 0) {
      counts.toolMain++
      return response([{
        type: 'function_call', call_id: 'list-large', name: 'list_nodes',
        arguments: JSON.stringify({ type: null, name: null }),
      }])
    }
    counts.toolMain++
    return answer('tool done')
  }
  if (inputText.includes('scenario-scope-b')) {
    counts.scopeMain++
    return answer('scope done')
  }
  if (inputText.includes('scenario-cancel')) return answer('cancel done')
  throw new Error(`unexpected model input: ${inputText.slice(0, 160)}`)
}) as typeof fetch

const { users, films, agentSessions, agentMessages } = await import('../src/db/index.ts')
const { AGENT_TOOLS, runAgent } = await import('../src/domain/agent.ts')

const user = users.upsert({ sub: 'compaction-loop-user', username: 'compaction-loop-user', name: '压缩回归', picture: '' }, '')
const filmA = films.create({ title: 'compaction-a', ownerSub: user.sub })
const filmB = films.create({ title: 'compaction-b', ownerSub: user.sub })

const context = (session: ReturnType<typeof agentSessions.create>) => ({
  user,
  session,
  emit: (_event: unknown) => {},
  gate: () => ({ ok: true }),
  signal: new AbortController().signal,
})

// A large pre-existing history forces the initial full-input estimate to
// compact. There should be exactly one summary request before the main turn.
const initial = agentSessions.create(user.sub, filmB.id, 'initial', 'gpt-5.6-sol', 'auto')
for (let i = 0; i < 4; i++) agentMessages.add(initial.id, i % 2 ? 'assistant' : 'user', `scenario-initial history ${i} ${'历史内容'.repeat(2500)}`)
const beforeInitial = counts.summary
const initialResult = await runAgent(context(initial), 'scenario-initial', {})
assert.equal(initialResult.stopped, false)
assert.equal(counts.initialMain, 1)
assert.equal(counts.summary - beforeInitial, 1, 'one initial turn must compact at most once')

// The executor must use 60% of this model's 500K window, not the retired 100K ceiling.
for (const [tokens,expected] of [[110_000,0],[299_000,0],[300_000,1]] as const) {
  const s=agentSessions.create(user.sub,filmB.id,'boundary '+tokens,'boundary-model','auto')
  for(let i=0;i<4;i++)agentMessages.add(s.id,i%2?'assistant':'user','scenario-initial boundary history '+i)
  agentSessions.patch(s.id,{ctxTokens:tokens,ctxWindow:500_000})
  const before=counts.summary
  await runAgent(context(agentSessions.get(s.id)!), 'scenario-initial boundary', {})
  assert.equal(counts.summary-before,expected,'500K model compaction at '+tokens+' tokens')
}

// A measured previous turn does not cover newly expanded instructions/history.
const measured=agentSessions.create(user.sub,filmB.id,'measured input growth','gpt-5.6-sol','auto')
for(let i=0;i<4;i++)agentMessages.add(measured.id,i%2?'assistant':'user','scenario-initial '+ '新上下文'.repeat(2500))
agentSessions.patch(measured.id,{ctxTokens:1,ctxWindow:12_000})
const beforeMeasured=counts.summary
await runAgent(context(agentSessions.get(measured.id)!), 'scenario-initial', {})
assert.equal(counts.summary-beforeMeasured,1,'Full request is checked even when older usage exists')

// The first model turn has a tool call with no usage. A large tool result then
// crosses the trigger and must compact before the second model turn.
const toolSession = agentSessions.create(user.sub, filmB.id, 'tool', 'gpt-5.6-sol', 'auto')
agentMessages.add(toolSession.id, 'user', 'prior user')
agentMessages.add(toolSession.id, 'assistant', 'prior answer', [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'prior answer' }] }])
agentMessages.add(toolSession.id, 'tool', 'prior result')
const listTool = AGENT_TOOLS.find((tool) => tool.name === 'list_nodes')!
const originalListRun = listTool.run
listTool.run = async () => ({ 节点: '工具结果'.repeat(18_000), 说明: 'large fixture' })
try {
  const beforeTool = counts.summary
  const toolResult = await runAgent(context(toolSession), 'scenario-tool', {})
  assert.equal(toolResult.stopped, false)
  assert.equal(counts.toolMain, 2, 'one tool turn plus one final turn expected')
  assert.equal(counts.summary - beforeTool, 1, 'unmeasured tool output must trigger one compaction')
} finally {
  listTool.run = originalListRun
}

// History belonging to film A must not trigger compaction for a session that is
// currently on film B, even when that other project's rows are very large.
const scopeSession = agentSessions.create(user.sub, filmB.id, 'scope', 'gpt-5.6-sol', 'auto')
for (let i = 0; i < 4; i++) agentMessages.add(scopeSession.id, 'user', `scenario-scope-a ${'另一工程'.repeat(4000)}`, [], 0, filmA.id)
const beforeScope = counts.summary
const scopeResult = await runAgent(context(scopeSession), 'scenario-scope-b', {})
assert.equal(scopeResult.stopped, false)
assert.equal(counts.scopeMain, 1)
assert.equal(counts.summary, beforeScope, 'other project history must not be compacted')
assert.ok(agentMessages.list(scopeSession.id).every((message) => message.filmId === filmB.id))
assert.equal(agentMessages.list(scopeSession.id, filmA.id).length, 4)

// Cancelling the summary request must not leave a five-minute cooldown that
// blocks the very next user turn from trying compaction again.
const cancelSession = agentSessions.create(user.sub, filmB.id, 'cancel', 'gpt-5.6-sol', 'auto')
for (let i = 0; i < 4; i++) agentMessages.add(cancelSession.id, 'user', `cancel history ${i} ${'可取消的历史'.repeat(2500)}`)
const cancelController = new AbortController()
cancelSummaryMode = true
setTimeout(() => cancelController.abort('test-cancel'), 100)
let cancelError: unknown
let cancelResult: { stopped?: boolean } | undefined
try {
  cancelResult = await runAgent({ ...context(cancelSession), signal: cancelController.signal }, 'scenario-cancel', {})
} catch (error) {
  cancelError = error
}
assert.ok(cancelError || cancelResult?.stopped === true, 'an aborted summary request should stop the run')
assert.equal(counts.cancelSummary, 1)
// Re-enable the marker so the next request is counted as the retry of the
// same cancelled summary (the second attempt returns immediately).
cancelSummaryMode = true
const retryCancelResult = await runAgent(context(cancelSession), 'scenario-cancel-retry', {})
assert.equal(retryCancelResult.stopped, false)
assert.equal(counts.cancelSummary, 2, 'a cancelled summary must be retryable on the next turn')
cancelSummaryMode = false

console.log(`PASS: no-usage tool turns compact, initial turn compacts once, and project history stays isolated (summaries=${counts.summary})`)
