/** Live text-model probe, isolated DB, allowlisted local tools; never runs media generation. */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
if (!process.argv.includes('--run')) throw Error('Explicit --run required: this probe spends text-model tokens (no media generation).')
const dir = mkdtempSync('/tmp/popxtv-story-live-')
process.env.DATA_DIR = dir
process.env.LLM_AGENTS = `媞米:${process.env.STORY_PROBE_MODEL ?? 'grok-4.6'}`
process.env.LLM_AGENT_GROUP = process.env.STORY_PROBE_GROUP ?? 'default'
const { db, users, films, agentSessions, agentMessages, agentFiles, agentTasks, nodes, assets, shots } = await import('../src/db/index.ts')
const { AGENT_TOOLS, runAgent, agentOf } = await import('../src/domain/agent.ts')
const allowed = new Set(['list_files', 'read_file', 'write_file', 'task_create', 'task_update', 'list_nodes', 'read_node', 'read_edges', 'read_film', 'read_shots', 'list_assets', 'search_conversation', 'read_conversation', 'request_feedback', 'ask_human'])
const originals = AGENT_TOOLS.map(t => ({ t, run: t.run }))
const blocked: string[] = [], events: any[] = [], failures: string[] = []
for (const tool of AGENT_TOOLS) if (!allowed.has(tool.name)) tool.run = async () => { blocked.push(tool.name); throw Error('Probe permits only local story files, tasks and reads; no generation or other writes.') }
const outDir = resolve(process.env.STORY_PROBE_OUT ?? '/tmp/popxtv-story-live-evidence')
mkdirSync(outDir, { recursive: true })
const user = users.upsert({ sub: 'local-story-probe', username: 'local-story-probe', name: 'test', picture: '' }, '')
const film = films.create({ title: '辫子舞蹈测试', ownerSub: user.sub })
const persona = agentOf()
const session = agentSessions.create(user.sub, film.id, '辫子舞蹈测试', persona.model, persona.groupName)
const prompts = [
  '只做文字规划并保存，不生成图片、视频、音频，不创建画布卡。故事叫《辫子舞蹈测试》，角色“主舞B·麻花辫耳机”：黑色双麻花辫，银色耳机，黑白舞服；场景：蓝色灯光舞台。写两镜，每镜10秒：第一镜踏步起舞，第二镜抬手旋转。按正常流程保存，完成本次文字任务。',
  '修改第二镜：主舞B·麻花辮耳机，还是原来同一个角色，不新增角色，第一镜创作内容不动。动作改为0–3秒左转、3–7秒抬右手、7–10秒定格。仍只修改和保存文字。',
  '修改第二镜：主舞B·麻花辣耳机，还是原来同一个角色，不新增角色，第一镜创作内容不动。改成朝镜头挥手，最后定格3秒。仍只修改和保存文字。',
]
try {
  console.log(JSON.stringify({ model: persona.model, group: persona.groupName, storage: 'isolated', rounds: prompts.length }))
  for (const [i, text] of prompts.entries()) {
    const start = events.length
    const signal = AbortSignal.timeout(12 * 60_000)
    await runAgent({ user, session, signal, gate: () => ({ ok: true }), emit: (event: any) => {
      if (['tool', 'result', 'done', 'error', 'ask'].includes(event.type)) { events.push(event); console.log(JSON.stringify({ round: i + 1, type: event.type, tool: event.tool, failed: event.failed, message: event.message })) }
    } }, text, {})
    const files = agentFiles.list(film.id).map(f => read(f.path))
    const record = { round: i + 1, prompt: text, events: events.slice(start), files, task: agentTasks.current(film.id), messages: agentMessages.list(session.id).map(m => ({ role: m.role, text: m.text })) }
    writeFileSync(resolve(outDir, `round-${i + 1}.json`), JSON.stringify(record, null, 2))
    assert.equal(blocked.length, 0, 'Model attempted tools outside the probe scope')
    try {
      assert.equal(nodes.list(film.id).length, 0)
      assert.equal(shots.list(film.id).length, 0)
      assert.equal(assets.list(undefined, { sub: user.sub, filmId: film.id }).length, 0)
      assert.equal(agentTasks.current(film.id)?.status, 'completed')
      assert.ok(files.some(f => f.path.startsWith('anchors/')))
      assert.ok(files.some(f => f.path.startsWith('story_boards/') && f.path.endsWith('/index.md')))
      assert.ok(files.some(f => f.path.startsWith('story_boards/') && f.path.endsWith('/board_01.md')))
      const tools = events.slice(start).filter(e => e.type === 'tool').map(e => e.tool)
      assert.ok(tools.includes('write_file') && tools.includes('read_file') && tools.includes('task_update'))
      console.log(`round ${i + 1} saved; ${files.length} files; zero nodes/assets/shots`)
    } catch (error) {
      failures.push(`round ${i + 1}: ${error instanceof Error ? error.message : String(error)}`)
      console.log(`round ${i + 1} failed validation; evidence saved; continuing next explicit test request`)
    }
  }
  assert.deepEqual(failures, [], 'Live workflow validation failures')
  console.log(`Live text probe passed. Review file contents in ${outDir}; no media generation.`)
} finally {
  originals.forEach(({ t, run }) => t.run = run)
  db.close(); rmSync(dir, { recursive: true, force: true })
}
function read(path: string) { return { path, content: agentFiles.read(film.id, path)!.content } }
