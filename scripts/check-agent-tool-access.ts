import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createToolAccess } from '../src/domain/agent-tool-access.ts'
const dir = mkdtempSync('/tmp/popxtv-tool-access-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-test'
process.env.LLM_DEFAULT_API_KEY = 'local-test'
process.env.POINT_COST_YUAN = '0.01'
const { AGENT_TOOLS, runAgent, recoveryAllowsTool } = await import('../src/domain/agent.ts')
const { films, users, agentSessions, agentMessages, db } = await import('../src/db/index.ts')
const { seedBuiltins } = await import('../src/domain/skills.ts')
seedBuiltins()
/* 开局全量（10-11）：不按话挑、不挂 load_tools，导演台 / 素材库 / 看图第一发就能调 */
const access = createToolAccess(AGENT_TOOLS, () => true)
assert.equal(access.offered().length, AGENT_TOOLS.length)
for (const name of ['look_at', 'list_models', 'director_pipeline', 'list_media', 'list_canvases']) assert.ok(access.offered().some((t) => t.name === name), name + ' must be callable in the first model turn')
assert.ok(!access.offered().some((t) => t.name === 'load_tools'))
const recovery = createToolAccess(AGENT_TOOLS, (t) => recoveryAllowsTool(t as any))
assert.ok(!recovery.offered().some(t => t.name === 'run_node' || t.name === 'load_tools'))
const pipelineTool = AGENT_TOOLS.find(t => t.name === 'director_pipeline')!
assert.ok(pipelineTool, 'The discoverable director pipeline must be callable')
assert.equal(recoveryAllowsTool(pipelineTool), true, 'Recovery may load a mixed tool to inspect its existing job')
assert.equal(recoveryAllowsTool(pipelineTool, { action: 'status' }), true)
for (const action of ['start', 'apply', 'export', 'retry', 'cancel', '', 'unknown']) {
  assert.equal(recoveryAllowsTool(pipelineTool, { action }), false, `Automatic recovery must not execute director action ${action}`)
}
users.upsert({ sub: 'loader-test', username: 'loader-test', name: '测试', picture: '' }, 'loader-test')
const user = users.get('loader-test')!
const film = films.create({ title: '工具目录测试', ownerSub: user.sub })
const session = agentSessions.create(user.sub, film.id, '工具加载测试')
const requests: any[] = []
const native = globalThis.fetch
let mode = 'normal'
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input))
  if (url.pathname.endsWith('/pricing')) return Response.json({ data: ['doubao-seed-2.1-pro', 'gpt-5.6-sol'].map((model_name) => ({ model_name, model_ratio: 1, completion_ratio: 1 })), group_ratio: { auto: 1, default: 1 } })
  if (url.pathname.endsWith('/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
  assert.ok(url.pathname.endsWith('/responses'))
  const body = JSON.parse(String(init?.body)); requests.push(body)
  const names = body.tools.map((t: any) => t.name)
  assert.ok(!body.instructions.includes('完整工具目录'), 'No catalog list in the system prompt')
  assert.ok(!names.includes('load_tools'), 'No loader is offered')
  assert.ok(JSON.stringify(body.input).includes('# Skill：HELL GRIND'), 'attached director body is in the input (10-24: loaded once like any attached skill)')
  let output: any[]
  if (mode === 'normal' && requests.length === 1) {
    assert.ok(names.includes('list_canvases') && names.includes('look_at'), 'Full tools on the very first request')
    output = [{ type: 'function_call', call_id: 'read-1', name: 'list_canvases', arguments: '{}' }]
  } else if (mode === 'redundant' && requests.length === 4) {
    // 老会话历史里有过 load_tools，模型照着调：回「什么都没做」，不报错、不给战果
    output = [{ type: 'function_call', call_id: 'redundant-load', name: 'load_tools', arguments: '{"names":["list_canvases"]}' }]
  } else {
    if (mode === 'redundant') {
      const result = body.input.find((i: any) => i.call_id === 'redundant-load' && i.type === 'function_call_output')
      assert.equal(JSON.parse(result.output).未执行, true)
      assert.equal(JSON.parse(result.output).已加载, undefined)
      assert.equal(JSON.parse(result.output).出错了, undefined, 'A stray load_tools is not an error')
    }
    output = [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '已读取画布列表。' }] }]
  }
  return Response.json({ status: 'completed', output, usage: { input_tokens: 100, output_tokens: 20 } })
}
try {
  const ctx = { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }) }
  await runAgent(ctx, '请列出所有画布', { skillIds: ['builtin-film-director'] })
  assert.equal(requests.length, 2, 'One tool round, no loader round')
  mode = 'resume'
  await runAgent(ctx, '', { resume: true })
  assert.equal(requests.length, 3)
  mode = 'redundant'
  await runAgent(ctx, '再列一下画布', {})
  assert.equal(requests.length, 5)
  assert.deepEqual(requests[3].tools, requests[0].tools, 'Tools are identical across user turns')
  assert.deepEqual(requests[4].tools, requests[3].tools, 'A stray load_tools cannot change the prefix')
  assert.equal(requests[4].instructions, requests[3].instructions)
  const bytes = (x: unknown) => Buffer.byteLength(JSON.stringify(x))
  console.log(JSON.stringify({ passed: true, allTools: AGENT_TOOLS.length, firstRequestTools: requests[0].tools.length, schemaBytes: bytes(requests[0].tools), requests: requests.length }))
} finally { globalThis.fetch = native; db.close(); rmSync(dir, { recursive: true, force: true }) }
