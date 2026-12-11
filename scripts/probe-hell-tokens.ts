/** First-decision A/B only: identical history and HELL GRIND, full vs scoped tools. Executes no tools. */
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createToolAccess } from '../src/domain/agent-tool-access.ts'
const sourceDir = process.argv[2]
if (!sourceDir?.startsWith('/tmp/popxtv-hell-')) throw new Error('Pass the isolated simulation directory')
const dir = mkdtempSync('/tmp/popxtv-hell-token-')
const source = new DatabaseSync(join(sourceDir, 'popxtv.db'), { readOnly: true })
source.prepare('VACUUM INTO ?').run(join(dir, 'popxtv.db'))
source.close()
process.env.DATA_DIR = dir
const { config } = await import('../src/config.ts')
const { AGENT_TOOLS, instructions } = await import('../src/domain/agent.ts')
const { agentSessions, agentMessages, skills, users, db } = await import('../src/db/index.ts')
const { rebuildAgentInput } = await import('../src/domain/agent-history.ts')
const { guidanceAsText, textSkillBrief } = await import('../src/domain/skill-text.ts')
const { converse } = await import('../src/gateway/llm.ts')
const sessionId = String(db.prepare("SELECT id FROM agent_sessions WHERE model='doubao-seed-2.1-pro' ORDER BY createdAt DESC LIMIT 1").get()!.id)
const session = agentSessions.get(sessionId)!
const user = users.get(session.ownerSub)!
const prompt = '只把第2镜视频改成固定机位，保留现在的老奶奶剧情和所有其他镜头；请先读取需要检查的现有节点，再决定修改。'
const input = rebuildAgentInput(agentMessages.list(session.id)).input
input.push({ role: 'user', content: [{ type: 'input_text', text: textSkillBrief({ content: guidanceAsText(skills.bySlug('film-director')!), draft: false }) }] })
input.push({ role: 'user', content: [{ type: 'input_text', text: prompt }] })
const originalFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.origin !== new URL(config.llm.baseUrl).origin) throw new Error('Token probe forbids non-LLM network')
  return originalFetch(input, init)
}
const scoped = new Set(['list_nodes', 'read_node', 'read_edges', 'read_shots', 'read_history', 'write_shot', 'apply_ops', 'run_node', 'task_list', 'task_update', 'ask_human', 'request_feedback'])
const results: any[] = []
console.log(`RESULT_DIR=${dir}`)
// Sequential to avoid simultaneous load; latency and caching order are not a controlled benchmark.
for (const label of (process.env.HELL_TOKEN_VARIANTS || 'full,scoped,scoped-repeat').split(',')) {
  // 'indexed'（按需加载那一版）10-11 撤了：工具开局全量，见 agent-tool-access.ts
  const chosen = AGENT_TOOLS.filter((t) => label === 'full' || scoped.has(t.name))
  const tools = chosen
    .map((t) => ({ name: t.name, description: t.description, parameters: t.parameters, strict: t.strict ?? true }))
  const context = { user, session, emit: () => {}, gate: () => ({ ok: true }), signal: AbortSignal.timeout(120_000) }
  const system = instructions(context) + '\n\n' + createToolAccess(AGENT_TOOLS, () => true).catalog
  const t = performance.now()
  try {
    const result = await converse({ instructions: system, input, tools, model: session.model, groupName: session.groupName,
      maxOutputTokens: 1600, effort: 'low', signal: context.signal })
    results.push({ label, ms: performance.now() - t, toolCount: tools.length, toolsBytes: Buffer.byteLength(JSON.stringify(tools)),
      instructionsBytes: Buffer.byteLength(system), historyBytes: Buffer.byteLength(JSON.stringify(input)),
      usage: result.usage, yuan: result.yuan, calls: result.calls, text: result.text })
  } catch (error) { results.push({ label, error: String(error), spent: (error as any).spent, status: (error as any).status, ms: performance.now() - t }) }
  writeFileSync(join(dir, 'token-ab.json'), JSON.stringify({ results, limitation: 'One first-decision sample per variant; no tool execution or end-to-end quality validation.' }, null, 2))
  console.log(JSON.stringify(results.at(-1)))
}
