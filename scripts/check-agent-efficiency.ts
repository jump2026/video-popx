/** Local regression: no model/generation network; fast paths must preserve history and scope. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
const dir = mkdtempSync('/tmp/popxtv-efficiency-')
process.env.DATA_DIR = dir
const { agentLocalAction, runAgent, AGENT_TOOLS } = await import('../src/domain/agent.ts')
const { agentSessions, agentSessionGuidance, agentMessages, agentTasks, films, nodes, users, db } = await import('../src/db/index.ts')
const { seedBuiltins } = await import('../src/domain/skills.ts')
const { deliveries } = await import('../src/domain/agent-delivery.ts')
seedBuiltins()
users.upsert({ sub: 'efficiency', username: 'efficiency', name: '测试', picture: '' }, 'efficiency')
const user = users.get('efficiency')!
const film = films.create({ title: '效率回归', ownerSub: user.sub })
const session = agentSessions.create(user.sub, film.id)
const events: any[] = []
const ctx = { user, session, gate: () => ({ ok: true }), signal: new AbortController().signal, emit: (event: any) => events.push(event), createdTaskId: undefined as string | undefined }
let fetches = 0
const nativeFetch = globalThis.fetch
globalThis.fetch = async () => { fetches++; throw new Error('No network permitted') }
const tool = (name: string) => AGENT_TOOLS.find((t) => t.name === name)!
try {
  assert.equal(agentLocalAction('请启用 HELL GRIND。', ['HELL GRIND']), 'guidance')
  assert.equal(agentLocalAction('', ['HELL GRIND']), 'guidance')
  assert.equal(agentLocalAction('请整理一下画布！'), 'tidy')
  for (const text of ['不要整理画布', '整理画布然后生成视频', '整理画布？', '只整理第二组画布', '启用 HELL GRIND 后帮我写剧情']) {
    assert.equal(agentLocalAction(text, text.includes('HELL') ? ['HELL GRIND'] : []), null)
  }
  const t = performance.now()
  const enabled = await runAgent(ctx, '启用 HELL GRIND', { skillIds: ['builtin-film-director'] })
  const enableMs = performance.now() - t
  assert.equal(enabled.rounds, 0)
  assert.equal(enabled.points, 0)
  assert.deepEqual(agentSessionGuidance.ids(session.id), ['builtin-film-director'])
  assert.ok(agentMessages.list(session.id).some((m) => m.role === 'assistant' && m.text.includes('本会话持续生效')))
  assert.equal(fetches, 0, 'Pure activation must not start title generation or model inference')
  const n = nodes.create(film.id, { type: 'text', name: '现有文字', x: 102, y: 105, params: { text: '保留这段内容' } })
  const params = nodes.get(n.id)!.params
  const t2 = performance.now()
  const tidy = await runAgent(ctx, '整理画布')
  const tidyMs = performance.now() - t2
  assert.equal(tidy.rounds, 0)
  assert.deepEqual(nodes.get(n.id)!.params, params)
  assert.equal(fetches, 0)
  const items = agentMessages.list(session.id).flatMap((m) => JSON.parse(m.items))
  const call = items.find((i: any) => i.type === 'function_call' && i.name === 'tidy_canvas')
  assert.ok(call && items.some((i: any) => i.type === 'function_call_output' && i.call_id === call.call_id))
  assert.ok(items.filter((i: any) => i.type === 'message').every((i: any) => i.status === 'completed'))
  assert.equal(db.prepare('SELECT COUNT(*) n FROM llm_spend').get()!.n, 0)

  // Two concurrent conversations create tasks on the same film; null must resolve locally.
  const ctxB = { ...ctx, session: agentSessions.create(user.sub, film.id), createdTaskId: undefined }
  const a = await tool('task_create').run({ subject: 'A', content: 'A的任务' }, ctx) as any
  const b = await tool('task_create').run({ subject: 'B', content: 'B的任务' }, ctxB) as any
  await tool('task_update').run({ id: null, status: 'completed', content: null }, ctx)
  assert.equal(agentTasks.get(a.台账)!.status, 'completed')
  assert.notEqual(agentTasks.get(b.台账)!.status, 'completed')
  await assert.rejects(tool('task_update').run({ id: null, status: 'completed', content: null }, { ...ctx, createdTaskId: undefined }), /更新已有台账请传入真实 id/)
  await assert.rejects(tool('task_update').run({ id: 'invented-id', content: '错误', status: null }, ctx), /没有这条台账/)
  const count = nodes.count(film.id)
  const invalid = await tool('apply_ops').run({ ops: [
    { op: 'addNode', node: { id: 'must-not-exist', type: 'text', params: { content: '测试' } } },
    { op: 'group_nodes', nodeIds: [n.id] },
  ] }, ctx) as any
  assert.match(invalid.出错了, /group_nodes/)
  assert.equal(invalid.未执行, true)
  assert.equal(nodes.count(film.id), count, 'Invalid batches must not partially write')
  const mixed = { ops: [
    { op: 'updateNode', id: n.id, patch: { params: { text: '橙色 X' } } },
    { op: 'run_node', nodeId: n.id },
  ] }
  const rejected = await deliveries.tool(session.id, 'repair:bad', mixed, () => tool('apply_ops').run(mixed, ctx)) as any
  assert.equal(rejected.未执行, true)
  assert.equal(rejected.可修正, true)
  assert.deepEqual(nodes.get(n.id)!.params, params, 'Mixed update/generation must save nothing')
  const corrected = { ops: [mixed.ops[0]] }
  const saved = await deliveries.tool(session.id, 'repair:correct', corrected, () => tool('apply_ops').run(corrected, ctx)) as any
  assert.equal(saved.出错了, undefined, 'Confirmed validation rejection must not lock corrected call')
  assert.equal(nodes.get(n.id)!.params.text, '橙色 X')
  const schema = tool('task_update').parameters as any
  assert.ok(schema.properties.id.type.includes('null'))
  assert.deepEqual(schema.properties.status.enum, ['planned', 'in_progress', 'completed', null])
  assert.ok((tool('apply_ops').parameters as any).properties.ops.items.anyOf.length >= 5)
  console.log(JSON.stringify({ passed: true, enableMs, tidyMs, modelRequests: fetches, modelTokens: 0, tests: 'Skill persistence, fast completion, history pairing, task isolation, atomic invalid-op rejection' }))
} finally { globalThis.fetch = nativeFetch; db.close(); rmSync(dir, { recursive: true, force: true }) }
