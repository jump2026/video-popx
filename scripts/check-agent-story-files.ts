/** Real executor/storage with scripted model responses, no paid generation or live user data. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-story-files-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-test'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.POINT_COST_YUAN = '0.01'
const nativeFetch = globalThis.fetch
const { db, users, films, agentSessions, agentMessages, agentFiles, agentTasks, shots, assets, nodes, edges } = await import('../src/db/index.ts')
const { AGENT_TOOLS, runAgent } = await import('../src/domain/agent.ts')
const { readFilmFile } = await import('../src/domain/files.ts')
const { STORY_FILE_WORKFLOW } = await import('../src/domain/agent-story-workflow.ts')
const { createToolAccess } = await import('../src/domain/agent-tool-access.ts')
const good = '主舞B·麻花辫耳机'
const anchorPath = 'anchors/braid_dance.md', boardPath = 'story_boards/braid_dance/board_01.md', indexPath = 'story_boards/braid_dance/index.md'
const anchors = `# 锚点\n## C01 ${good}\n外观：麻花辫、耳机、黑白舞服\n用途：S01/S02\nnode_key:\n## SC01 舞台\n说明：蓝光舞台\nnode_key:`
const first = '## S01\n时长：10秒\n引用锚点：C01、SC01\n动作：踏步起舞\n手改提示词：保留蓝色侧光\n首帧图 node_key:\n视频 node_key:\n'
const actions = ['抬手旋转', '0–3 秒左转、3–7 秒抬右手、7–10 秒定格', '0–2 秒朝向镜头起势、2–7 秒挥手、7–10 秒定格']
let revision = 0, turn = 0, call = 0, premature = false, taskOnly = false
const board = () => `# 分镜 v${revision + 1}\n# 游标: 2/2（文字完成，媒体未生成）\n${first}\n## S02\n时长：10秒\n引用锚点：C01 ${good}、SC01\n动作：${actions[revision]}\n首帧图 node_key:\n视频 node_key:\n${revision ? '沿用 C01，用户名称变体指同一角色；v1 为历史版本。' : ''}`.trim()
const index = () => `# 舞蹈\n# 阶段: 文字 v${revision + 1}\n约束：只写文字\n锚点：${anchorPath}\n分镜：${boardPath}`
const item = (name: string, args: unknown) => ({ type: 'function_call', call_id: `c${++call}`, name, arguments: JSON.stringify(args) })
const reads = () => [indexPath, anchorPath, boardPath].map(file_path => item('read_file', { file_path }))
const writes = () => [[indexPath, index()], ...(!revision ? [[anchorPath, anchors]] : []), [boardPath, board()]].map(([file_path, content]) => item('write_file', { file_path, content, append: false }))
const user = users.upsert({ sub: 'story-files-test', username: 'test', name: 'test', picture: '' }, '')
const film = films.create({ title: 'stories', ownerSub: user.sub })
const other = films.create({ title: 'other-project', ownerSub: user.sub })
const session = agentSessions.create(user.sub, film.id, '故事', 'gpt-5.6-sol', 'auto')
const ctx = { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }) }
// A second story and legacy structured rows must survive all three runs.
agentFiles.write(film.id, 'story_boards/old_story.md', '# 旧故事\n# 游标: 1/2\n保留原文')
agentFiles.write(other.id, anchorPath, 'another project')
shots.create(film.id, { plotDescription: '原结构化分镜，不得覆盖' })
const oldRows = shots.list(film.id)
const offered = createToolAccess(AGENT_TOOLS, () => true).offered().map(t => t.name)
for (const tool of ['list_files', 'read_file', 'write_file', 'task_create', 'task_update']) assert.ok(offered.includes(tool))
globalThis.fetch = async (url, init) => {
  const path = new URL(String(url)).pathname
  if (path.endsWith('/pricing')) return Response.json({ data: [{ model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K', enable_groups: ['auto'] }], group_ratio: { auto: 1 } })
  if (path.endsWith('/status')) return Response.json({ data: { quota_per_unit: 500000, price: 7.3 } })
  assert.ok(path.endsWith('/responses'), `Unexpected network request: ${path}`)
  const body = JSON.parse(String(init?.body))
  assert.ok(body.instructions.includes(STORY_FILE_WORKFLOW), 'Real instructions must include file workflow')
  for (const tool of ['list_files', 'read_file', 'write_file']) assert.ok(body.tools.some((t: any) => t.name === tool))
  for (const result of body.input.filter((i: any) => i.type === 'function_call_output')) {
    assert.ok(!JSON.parse(result.output).出错了, result.output)
  }
  if (premature) {
    // 10-11 夜起一轮只准一种工具：开任务和写文件分两轮
    const steps = [[item('task_create', { subject: '未完成故事', content: '待写文件' })], ...(!taskOnly ? [[item('write_file', { file_path: indexPath, content: '# 总表', append: false })]] : [])]
    const output = ++turn <= steps.length ? steps[turn - 1]
      : [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: taskOnly ? '已完成文字规划并保存。' : '三份文件全部完成。' }] }]
    return Response.json({ status: 'completed', output, usage: { input_tokens: 50, output_tokens: 10 } })
  }
  let output: unknown[]
  switch (++turn) {
    case 1: output = revision ? reads() : [item('task_create', { subject: '舞蹈', content: index() })]; break
    case 2: output = writes(); break
    case 3:
      assert.equal(agentFiles.read(film.id, boardPath)?.content, board())
      output = reads(); break
    case 4:
      for (const file_path of [anchorPath, indexPath, boardPath]) assert.ok(body.input.some((i: any) => i.type === 'function_call_output' && i.output.includes(file_path) && i.output.includes('正文')))
      output = [item('task_update', { id: agentTasks.current(film.id)!.id, content: index(), status: 'completed' })]; break
    default: output = [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '文字分镜已保存并读回核对。' }] }]
  }
  return Response.json({ status: 'completed', output, usage: { input_tokens: 50, output_tokens: 10 } })
}
try {
  for (revision = 0; revision < 3; revision++) {
    turn = 0
    await runAgent(ctx, revision === 0 ? `只写故事分镜，角色${good}，两镜各10秒。` : `第二镜${revision === 1 ? '主舞B·麻花辮耳机' : '主舞B·麻花辣耳机'}，还是同一角色，不新增角色，第一镜不动。`, {})
    assert.equal(turn, 5)
    assert.equal(readFilmFile(film.id, boardPath).content, board())
    assert.ok(readFilmFile(film.id, boardPath).content.includes(first))
    assert.equal(readFilmFile(film.id, anchorPath).content, anchors)
    assert.equal(agentTasks.current(film.id)?.status, 'completed')
    assert.deepEqual(shots.list(film.id), oldRows)
    assert.equal(nodes.list(film.id).length, 0)
    assert.equal(assets.list(undefined, { sub: user.sub, filmId: film.id }).length, 0)
    assert.equal(agentFiles.read(other.id, anchorPath)?.content, 'another project')
    assert.equal(agentFiles.read(film.id, 'story_boards/old_story.md')?.content, '# 旧故事\n# 游标: 1/2\n保留原文')
  }
  const history = agentMessages.list(session.id)
  assert.ok(!history.some(m => m.role === 'tool' && /^(write_storyboard|write_assets|run_node|run_nodes)/.test(m.text)))
  // Exercise the real graph tool: file-derived prompts and real reference edges, without generation.
  // Model catalog is irrelevant to a plain prompt card here; discover failure is handled by apply_ops.
  const tool = AGENT_TOOLS.find(t => t.name === 'apply_ops')!
  const invoke = async (ops: unknown[]) => {
    const result = await tool.run({ ops }, ctx) as any
    assert.ok(!result.出错了, JSON.stringify(result))
    return result.新节点 as string[]
  }
  const [ref] = await invoke([{ op: 'addNode', node: { type: 'image', name: 'C01 已有参考', params: {} } }])
  // 10-11 起做片的片里不许建「每镜一张静帧」（agent-production-guard.ts），这张换成状态变体锚点，测的还是「照文件写提示词 + 连参考边」
  const [frame] = await invoke([{ op: 'addNode', node: { type: 'image', name: 'C01-S1｜舞台状态', params: { prompt: `${good}，麻花辫、耳机、黑白舞服，蓝光舞台，朝向镜头挥手` } } }])
  await invoke([{ op: 'addEdge', edge: { sourceId: ref, targetId: frame } }])
  assert.equal(nodes.get(frame)!.refKind, null)
  assert.ok(String(nodes.get(frame)!.params.prompt).includes(good))
  assert.ok(edges.list(film.id).some(e => e.sourceId === ref && e.targetId === frame))
  assert.deepEqual(shots.list(film.id), oldRows)
  // A partial write cannot be reported as complete even if the model repeats the claim.
  premature = true; turn = 0
  const partial = films.create({ title: 'partial', ownerSub: user.sub })
  const partialSession = agentSessions.create(user.sub, partial.id, 'partial', 'gpt-5.6-sol', 'auto')
  const partialCtx = { ...ctx, session: partialSession }
  await runAgent(partialCtx, '只写故事分镜并保存', {})
  assert.equal(turn, 4, 'Only one correction attempt at premature completion (task and write are two turns)')
  assert.match(agentMessages.list(partialSession.id).at(-1)!.text, /故事文件尚未完成/)
  assert.equal(agentTasks.current(partial.id)?.status, 'planned')
  const finish = AGENT_TOOLS.find(t => t.name === 'task_update')!
  const rejected = await finish.run({ id: agentTasks.current(partial.id)!.id, status: 'completed', content: null }, partialCtx) as any
  assert.equal(rejected.未执行, true)
  assert.equal(agentTasks.current(partial.id)?.status, 'planned')
  taskOnly = true; turn = 0
  const onlyTaskFilm = films.create({ title: 'task-only', ownerSub: user.sub })
  const onlyTaskSession = agentSessions.create(user.sub, onlyTaskFilm.id, 'task-only', 'gpt-5.6-sol', 'auto')
  await runAgent({ ...ctx, session: onlyTaskSession }, '写故事分镜并保存', {})
  assert.equal(turn, 3)
  assert.match(agentMessages.list(onlyTaskSession.id).at(-1)!.text, /仅更新了任务台账/)
  assert.equal(agentFiles.list(onlyTaskFilm.id).length, 0)
  // Legacy layout has no new sibling requirement; writing after read invalidates the checkpoint.
  const { StoryFileCheckpoint } = await import('../src/domain/agent-story-checkpoint.ts')
  const check = new StoryFileCheckpoint()
  check.wrote('legacy', 'story_boards/old.md', false)
  check.read('legacy', 'story_boards/old.md', 'v1')
  assert.deepEqual(check.pending('legacy', () => 'v1'), [])
  assert.equal(check.pending('legacy', () => 'v2').length, 1)
  check.read('other', 'story_boards/old.md', 'v2')
  assert.equal(check.pending('legacy', () => 'v2').length, 1)
  check.read('legacy', 'story_boards/old.md', 'v2')
  check.wrote('legacy', 'story_boards/old.md', false)
  assert.equal(check.pending('legacy', () => 'v2').length, 1)
  console.log('PASS: 3 executor turns; file readback; stable anchors; first shot/manual prompt preserved; two stories/project isolation; no asset/shot materialization; direct image card/reference edge; partial completion blocked; stale read invalidated; zero media generations. Scripted model, not semantic inference validation.')
} finally {
  globalThis.fetch = nativeFetch
  db.close(); rmSync(dir, { recursive: true, force: true })
}
