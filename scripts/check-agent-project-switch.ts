import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

/*
 * Regression for the project boundary inside one model response. The model first
 * loads the two tools, then returns open_film followed by an apply_ops planned for
 * the old project. The latter must be recorded as skipped and must not mutate the
 * old node; the next model turn must be rebuilt from the new project's history.
 */
process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-agent-project-switch-`)
process.env.LLM_API_KEY = 'agent-project-switch-test-key'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.POINTS_PER_YUAN = '1'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'

let responseCount = 0
let switchedGuidanceSeen = false
const pricingBody = {
  data: [{ model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1, tags: '128K', enable_groups: ['auto'] }],
  group_ratio: { auto: 1 },
}

globalThis.fetch = (async (input: string | URL | Request, _init?: RequestInit) => {
  const url = String(input)
  if (url.endsWith('/api/pricing')) {
    return new Response(JSON.stringify(pricingBody), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (url.endsWith('/api/status')) {
    return new Response(JSON.stringify({ data: { quota_per_unit: 1, price: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (url.endsWith('/responses')) {
    const body = JSON.parse(String(_init?.body ?? '{}')) as Record<string, unknown>
    const inputText = JSON.stringify(body.input ?? '')
    responseCount++
    if (responseCount === 3) {
      // The switch branch rebuilds history before this turn. History is scoped per film, so the
      // director's SKILL.md body (10-24: loaded once into history like any attached skill) must be
      // written again into film-b's history and be present now, alongside the persistent listing.
      // The body is static now (no per-project model hints — those live in the state snapshot).
      switchedGuidanceSeen = inputText.includes('［系统·已装入 Skill］') && inputText.includes('# Skill：HELL GRIND')
        && inputText.includes('film-director｜HELL GRIND（导演）')
    }
    const output = responseCount === 1
      ? [{ type: 'function_call', call_id: 'load-1', name: 'load_tools', arguments: JSON.stringify({ names: ['open_film', 'apply_ops'] }) }]
      : responseCount === 2
        ? [
            { type: 'function_call', call_id: 'switch-1', name: 'open_film', arguments: JSON.stringify({ filmId: 'film-b' }) },
            { type: 'function_call', call_id: 'stale-1', name: 'apply_ops', arguments: JSON.stringify({ ops: [{ op: 'updateNode', id: 'old-node', patch: { name: 'SHOULD_NOT_RUN' } }] }) },
          ]
        : [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '已切换并重新读取新工程。' }] }]
    return new Response(JSON.stringify({ output }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return new Response('{}', { status: 404 })
}) as typeof fetch

const { users, films, agentSessions, agentMessages, nodes, skills } = await import('../src/db/index.ts')
const { seedBuiltins } = await import('../src/domain/skills.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { runAgent } = await import('../src/domain/agent.ts')

users.upsert({ sub: 'project-switch-user', username: 'project-switch-user', name: '项目切换测试', picture: '' }, '')
const oldFilm = films.create({ title: 'film-a', ownerSub: 'project-switch-user' })
films.create({
  title: 'film-b', ownerSub: 'project-switch-user',
  imageModel: 'film-b-image-model', draftVideoModel: 'film-b-draft-model', finalVideoModel: 'film-b-final-model',
})
seedBuiltins()
const director = skills.bySlug('film-director')
assert.ok(director && director.kind === 'guidance')
applyOps(oldFilm.id, [{ op: 'addNode', node: { id: 'old-node', type: 'text', name: 'old' } }])
const session = agentSessions.create('project-switch-user', oldFilm.id, 'project switch')
const events: unknown[] = []
const ctx = {
  user: users.get('project-switch-user')!,
  session,
  emit: (event: unknown) => events.push(event),
  gate: () => ({ ok: true }),
  signal: new AbortController().signal,
  deliveryId: 'project-switch-test',
}

const result = await runAgent(ctx, '请切换到 film-b 后继续', { skillIds: [director.id] })
assert.equal(result.stopped, false)
assert.equal(responseCount, 3)
assert.equal(nodes.get('old-node')?.name, 'old', '切换工程后旧工程的后续 apply_ops 不得执行')
assert.equal(agentSessions.get(session.id)?.filmId, films.resolve('film-b', { sub: 'project-switch-user' })?.id)
assert.equal(switchedGuidanceSeen, true, 'persistent guidance must be re-injected immediately after project switch')

const oldHistory = agentMessages.list(session.id, oldFilm.id)
// 10-11 夜起一轮只准一种工具：同一发里跟 open_film 并排的 apply_ops 先被那一道挡下（同样不执行、同样留配对结果）
const skipped = oldHistory.find((message) => /工程已切换；这批基于旧工程|并排调了不同的工具/.test(message.text))
assert.ok(skipped, '跳过的旧工程调用必须有可配对的结果记录')
const newHistory = agentMessages.list(session.id)
assert.ok(newHistory.some((message) => message.text.includes('已切换到工程')))
assert.ok(newHistory.some((message) => message.text.includes('已切换并重新读取新工程')))
assert.ok((events as { type?: string; tool?: string; message?: string }[]).some((event) => event.type === 'result' && event.tool === 'apply_ops' && /未执行|没执行/.test(event.message ?? '')))
console.log('PASS: project switch skips stale same-response calls, rebuilds scoped history, and restores guidance')
