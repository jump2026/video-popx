/** 官方指导型 Skill（导演）的纯本地回归：迁移、种子、按标准 Skill 交出去（10-24）、开关和防误摆；不访问网关、不下单。 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-guidance-'))
mkdirSync(dir, { recursive: true })
process.env.DATA_DIR = dir
process.env.POPX_GENERATION_API_KEY = 'local-test-key'
process.env.POPX_API_BASE = 'https://gateway.invalid'
process.env.LLM_API_KEY = 'local-test-key'
process.env.LLM_BASE_URL = 'https://gateway.invalid/v1'

/* 先造一份升级前的 Skill 表，证明老数据会被补成 workflow，而不是启动时炸库。 */
const legacy = new DatabaseSync(join(dir, 'popxtv.db'))
legacy.exec(`
  CREATE TABLE skills (
    id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, ownerSub TEXT, name TEXT NOT NULL,
    blurb TEXT NOT NULL DEFAULT '', scenario TEXT NOT NULL DEFAULT '', needs TEXT NOT NULL DEFAULT '',
    yields TEXT NOT NULL DEFAULT '', cover TEXT, category TEXT NOT NULL DEFAULT '通用技能',
    output TEXT NOT NULL DEFAULT 'image', prompt TEXT NOT NULL DEFAULT '', graph TEXT NOT NULL DEFAULT '[]',
    params TEXT NOT NULL DEFAULT '{}', visibility TEXT NOT NULL DEFAULT 'private', version INTEGER NOT NULL DEFAULT 1,
    uses INTEGER NOT NULL DEFAULT 0, builtin INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
  );
  CREATE TABLE skill_versions (
    id TEXT PRIMARY KEY, skillId TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE, version INTEGER NOT NULL,
    name TEXT NOT NULL, blurb TEXT NOT NULL DEFAULT '', scenario TEXT NOT NULL DEFAULT '',
    needs TEXT NOT NULL DEFAULT '', yields TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL DEFAULT '',
    graph TEXT NOT NULL DEFAULT '[]', params TEXT NOT NULL DEFAULT '{}', note TEXT NOT NULL DEFAULT '', createdAt INTEGER NOT NULL
  );
  INSERT INTO skills VALUES (
    'legacy','legacy-flow',NULL,'旧工作流','','','','',NULL,'通用技能','image','照图执行',
    '[{"op":"addNode","node":{"id":"n1","type":"text","name":"旧节点","x":0,"y":0,"params":{}}}]',
    '{}','public',1,0,0,1,1
  );
`)
legacy.close()

let fetches = 0
const requestBodies: string[] = []
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  fetches++
  const url = new URL(input instanceof Request ? input.url : String(input))
  requestBodies.push(input instanceof Request ? await input.clone().text() : String(init?.body ?? ''))
  if (url.pathname === '/api/pricing') {
    return Response.json({
      data: [
        { model_name: 'doubao-seed-2.1-pro', model_ratio: 1, completion_ratio: 1 },
        { model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1 },
      ],
      group_ratio: { auto: 1, default: 1 },
    })
  }
  if (url.pathname === '/api/status') {
    return Response.json({ data: { quota_per_unit: 1, price: 1 } })
  }
  return Response.json({ error: { message: 'local guidance test stop' } }, { status: 422 })
}

try {
  const { agentMessages, agentSessionGuidance, agentSessions, db, films, skills, users } = await import('../src/db/index.ts')
  users.upsert({ sub: 'tester', username: 'tester', name: '指导范围回归', picture: '' }, 'tester')
  const { seedBuiltins, briefForAgent, check } = await import('../src/domain/skills.ts')
  const { guidanceAsText } = await import('../src/domain/skill-text.ts')
  const { AGENT_TOOLS, runAgent } = await import('../src/domain/agent.ts')
  const { rebuildAgentInput } = await import('../src/domain/agent-history.ts')
  const { CANVAS_CSS, CANVAS_JS } = await import('../src/web/canvas.ts')

  const old = skills.bySlug('legacy-flow')
  assert.equal(old?.kind, 'workflow')
  assert.equal(old?.guidance, null)

  const seeded = seedBuiltins()
  assert.ok(seeded.total >= 18)
  const director = skills.bySlug('film-director')
  assert.ok(director)
  assert.equal(director.name, 'HELL GRIND')
  assert.equal(director.kind, 'guidance')
  assert.equal(director.output, 'guidance')
  assert.equal(new URL(director.cover!).hostname, 'higgsfield.ai')
  assert.ok(director.cover?.includes('cced503f-0f9d-43d1-994a-da2ed3de53ce.png'))
  assert.deepEqual(director.graph, [])
  assert.equal(director.guidance?.scope, 'session')
  assert.equal(director.guidance?.revision, 4)
  assert.equal(director.guidance?.modules.length, 5)

  const cully = skills.bySlug('cully-hill-boys')
  assert.ok(cully)
  assert.equal(cully.name, 'CULLY HILL BOYS')
  assert.equal(cully.kind, 'guidance')
  assert.equal(cully.output, 'guidance')
  assert.equal(cully.guidance?.scope, 'session')
  assert.equal(cully.guidance?.revision, 1)
  assert.equal(cully.guidance?.modules.length, 4)
  // 2026-09-27：「导演分镜」那七位从指导型 Skill 撤掉（换成导演分镜模式里的导演角色），09-22 那三条编的也下架
  for (const id of ['builtin-auto-director', 'builtin-tvc-director', 'builtin-suspense-director', 'builtin-spoken-sales-director',
    'builtin-animation-director', 'builtin-documentary-director', 'builtin-beat-mv-director',
    'builtin-rhythm-mv-director', 'builtin-urban-mv-director', 'builtin-performance-director']) {
    assert.equal(skills.get(id), null, id + ' 应已下架')
  }
  assert.equal(skills.list('tester').filter((s) => s.kind === 'guidance').length, 2)
  assert.ok(!director.guidance!.modules.some((m) => m.id === 'prompt-skeleton'), 'HELL GRIND 是全流程导演，不带优化器骨架')
  assert.ok(AGENT_TOOLS.some((t) => t.name === 'show_optimized_prompts'), '画布 Agent 要有交提示词卡的工具')
  assert.deepEqual(skills.list('tester').filter((s) => s.kind === 'guidance').slice(0, 2).map((s) => s.slug),
    ['film-director', 'cully-hill-boys'])

  const checked = await check(director)
  assert.deepEqual({ ok: checked.ok, nodes: checked.nodes, runnable: checked.runnable, points: checked.points },
    { ok: true, nodes: 0, runnable: 0, points: 0 })
  assert.equal(fetches, 0)

  /* 10-24 起导演按标准 Skill 交出去：一份 SKILL.md，总则在前、按任务的几节在后（不拆子文件，理由在 guidanceAsText 上面） */
  const hell = guidanceAsText(director)
  for (const line of ['Seedream 5.0 / 5.0 Pro', 'Nano Banana Pro', 'GPT Image 2', 'Seedance 2.0 与 2.5', 'Soul / Soul Cinema 是外部平台']) {
    assert.ok(hell.markdown.includes(line), '模型适配在正文里：' + line)
  }
  for (const m of director.guidance!.modules) assert.ok(hell.markdown.includes(`## ${m.name}`) && hell.markdown.includes(m.prompt), '每块规则原文都在正文里：' + m.name)
  assert.ok(hell.markdown.indexOf('## 导演总则') < hell.markdown.indexOf('## 图像美术指导'), '总则在前')
  assert.match(hell.markdown, /## 镜头与动作指导（建视频卡、写视频提示词、排镜头时照这一节）/)
  assert.equal(hell.files.length, 0)
  assert.ok(hell.markdown.length <= 20_000, '在单份文件上限里')
  const cullyText = guidanceAsText(cully)
  assert.match(cullyText.markdown, /## 群像犯罪喜剧总则[\s\S]*## 节拍动作与镜头调度/)

  const workflow = skills.bySlug('legacy-flow')!
  assert.match(briefForAgent(workflow), /直接调 use_skill 把图摆下来/)

  /* 2026-10-01 图纸型下线：摆图 / 存图两件工具撤了，建改测交给 skill_assistant */
  assert.ok(!AGENT_TOOLS.some((t) => t.name === 'use_skill' || t.name === 'save_skill'), 'use_skill / save_skill 应已撤掉')
  assert.ok(AGENT_TOOLS.some((t) => t.name === 'skill_assistant'), '画布 Agent 要有 skill_assistant')
  assert.doesNotThrow(() => new Function(CANVAS_JS), '画布模板里的浏览器脚本必须保持可解析')
  assert.ok(CANVAS_JS.includes("!s.builtin || s.kind === 'guidance'"),
    '窄补全应隐藏 17 条重复工作流玩法，但保留官方指导')
  assert.ok(CANVAS_JS.includes('指导型 Skill 不摆节点'), '前端直接摆图入口也要阻止指导型 Skill')
  assert.ok(CANVAS_JS.includes('当前导演') && CANVAS_JS.includes('guidanceSkillIds'),
    '画布抽屉必须常驻显示会话导演，并提供持久关闭入口')
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_session_guidance'").get(),
    '老库升级后必须补出会话级导演关联表')
  assert.ok(CANVAS_CSS.includes('width:290px;height:160px')
    && CANVAS_CSS.includes('.a-skp>s img{width:100%;height:100%;object-fit:cover'),
  '面板悬停预览应保持 290×160 封面表现')
  assert.ok(CANVAS_CSS.includes('width:185px;height:104px')
    && CANVAS_CSS.includes('.a-lib .lcard>s img{width:100%;height:100%;object-fit:cover'),
  'Skill 大库应保持 185×104 封面卡表现')
  assert.ok(CANVAS_CSS.includes('.a-skd .pv{flex:none;width:100%;aspect-ratio:16/9')
    && CANVAS_CSS.includes('.a-skd .pv img{width:100%;height:100%;object-fit:cover'),
  '详情页应保持 16:9 大图表现')

  /* 10-24 起导演按标准 Skill：每轮 <available_skills> 列一行；挂上时系统把正文（总则 + 索引）装进上文一次，细则她自己 skill_file 读 */
  const listed = 'film-director｜HELL GRIND（导演）'
  const oldHead = '当前画布 Agent 会话已启用官方指导型 Skill'
  const llmBodies = () => requestBodies.filter((b) => b.includes('"input"'))
  const film = films.create({ title: '指导范围回归' })
  const session = agentSessions.create('tester', film.id, '指导范围回归')
  try {
    await runAgent({
      user: { sub: 'tester', role: 'owner' }, session, emit: () => {},
      gate: () => ({ ok: true }), signal: new AbortController().signal,
    } as never, '只讨论女主角定妆照的构图，不修改画布', { skillIds: [director.id] })
  } catch {
    // 假网关就是为了在出站请求之后停住；这一段不测试底座回答。
  }
  assert.ok(llmBodies().length > 0)
  const times = (body: string, needle: string) => body.split(needle).length - 1
  const bodyHead = '# Skill：HELL GRIND'
  assert.ok(llmBodies().every((body) => body.includes(listed) && body.includes('先调 Skill（name 填 film-director）')),
    '启用后这一轮列进 <available_skills>，正文不在了就叫她用 Skill 重读')
  assert.ok(llmBodies().every((body) => times(body, bodyHead) === 1 && body.includes('## 导演总则') && body.includes('［系统·已装入 Skill］')),
    '挂上就装正文：总则在、只一份')
  assert.ok(llmBodies().every((body) => times(body, '## 镜头与动作指导') === 1 && !body.includes(oldHead)),
    '全部规则就这一份，老的「官方指导型」那种格式不再出现')
  const stored = agentMessages.list(session.id)
  const mark = stored.find((m) => m.text.includes('已启用导演 Skill'))
  assert.equal(mark?.items, '[]')
  assert.ok(mark?.text.includes('本会话持续生效'))
  assert.equal(stored.filter((m) => m.text.startsWith('［系统］已送入导演 Skill 规则：')).length, 0, '不再落老的「导演规则全文」那一行')
  assert.equal(stored.filter((m) => m.text === '［系统］已送入Skill 正文：HELL GRIND /film-director').length, 1, '正文落成历史里的一行')
  assert.equal(times(JSON.stringify(rebuildAgentInput(stored).input), bodyHead), 1, '下一轮从历史里带着这一份，不再另装')
  assert.deepEqual(agentSessionGuidance.ids(session.id), [director.id], '引用指导 Skill 后必须写入会话状态')

  /* 正文不在上文了她自己重读：Skill 回的就是这一份 —— 和文字型同一条路 */
  const toolCtx = { user: { sub: 'tester', role: 'owner' }, session } as never
  const skillTool = AGENT_TOOLS.find((t) => t.name === 'Skill')!
  const fileTool = AGENT_TOOLS.find((t) => t.name === 'skill_file')!
  const loaded = await skillTool.run({ name: 'film-director' }, toolCtx) as { name: string; content: string; files: string[] }
  assert.equal(loaded.name, 'film-director')
  assert.ok(loaded.content.includes('# Skill：HELL GRIND') && loaded.content.includes('## 导演总则'), 'Skill 读得到导演正文')
  assert.ok(loaded.content.includes('## 镜头与动作指导'), '整份规则都在')
  assert.deepEqual(loaded.files, [])
  await assert.rejects(() => fileTool.run({ skill_name: 'film-director', relative_path: 'modules/nope.md' }, toolCtx) as Promise<unknown>, /只有 SKILL\.md/)
  const viaCully = await skillTool.run({ name: cully.slug }, toolCtx) as { content: string }
  assert.ok(viaCully.content.includes('群像犯罪喜剧总则'))
  const listedOne = await AGENT_TOOLS.find((t) => t.name === 'list_skills')!.run({ id: director.id, q: null, scope: null }, toolCtx) as Record<string, string>
  assert.ok(listedOne.全文.includes('## 导演总则') && listedOne.怎么用.includes('正文装进上文') && listedOne.怎么用.includes('skill_file'), 'list_skills 单条也按标准 Skill 的口径')

  requestBodies.length = 0
  try {
    await runAgent({
      user: { sub: 'tester', role: 'owner' }, session, emit: () => {},
      gate: () => ({ ok: true }), signal: new AbortController().signal,
    } as never, '', {
      pending: { tool: 'list_skills', args: { id: null, q: null, scope: null } },
    })
  } catch {
    // 用无副作用工具模拟“用户点确认后继续 Think”，只验证导演上下文是否还在。
  }
  assert.ok(llmBodies().length > 0 && llmBodies().every((body) => body.includes(listed)), '确认卡续跑仍列着会话导演')

  requestBodies.length = 0
  try {
    await runAgent({
      user: { sub: 'tester', role: 'owner' }, session, emit: () => {},
      gate: () => ({ ok: true }), signal: new AbortController().signal,
    } as never, '', { resume: true })
  } catch {
    // 同上，只验证重启恢复的出站上下文。
  }
  assert.ok(llmBodies().length > 0 && llmBodies().every((body) => body.includes(listed)), '服务重启恢复时从会话状态接着列导演')
  assert.equal(agentMessages.list(session.id).filter((m) => m.text.includes('已启用导演 Skill')).length, 1,
    '恢复时不能重复写使用记录')

  requestBodies.length = 0
  try {
    await runAgent({
      user: { sub: 'tester', role: 'owner' }, session, emit: () => {},
      gate: () => ({ ok: true }), signal: new AbortController().signal,
    } as never, '下一条普通问题，不再引用任何 Skill')
  } catch {
    // 同上。
  }
  assert.ok(llmBodies().length > 0 && llmBodies().every((body) => body.includes(listed) && !body.includes(oldHead) && times(body, bodyHead) === 1),
    '用户下一条普通消息继承会话导演：每轮一行，正文从历史里来、只一份')
  assert.equal(agentMessages.list(session.id).filter((m) => m.text.startsWith('［系统］已送入Skill 正文：')).length, 1, '后面几句都没有再装一份')

  try {
    await runAgent({
      user: { sub: 'tester', role: 'owner' }, session, emit: () => {},
      gate: () => ({ ok: true }), signal: new AbortController().signal,
    } as never, '按三个朋友的城市动作喜剧方法设计追逐镜头', { skillIds: [cully.id] })
  } catch {
    // 假网关返回 422；会话关联已经在出站前持久化。
  }
  assert.deepEqual(agentSessionGuidance.ids(session.id), [director.id, cully.id], '第二位导演引用后必须写入同一会话状态')

  agentSessionGuidance.replace(session.id, [])
  requestBodies.length = 0
  try {
    await runAgent({
      user: { sub: 'tester', role: 'owner' }, session, emit: () => {},
      gate: () => ({ ok: true }), signal: new AbortController().signal,
    } as never, '关闭导演之后的普通问题')
  } catch {
    // 同上。
  }
  assert.ok(requestBodies.length > 0)
  assert.ok(llmBodies().length > 0 && llmBodies().every((body) => body.includes('用户已经关掉这几条 Skill')
    && body.includes('《' + director.name + '》') && body.includes('全文作废')
    && !body.includes(listed)),
  '用户关掉后（哪怕是别的入口直接改了启用表、没留「已关闭」那一行），读进来的全文要被明说作废，也不再列')

  const legacySession = agentSessions.create('tester', film.id, '旧版恢复迁移')
  agentMessages.add(legacySession.id, 'user', '生成一张角色海报')
  agentMessages.add(legacySession.id, 'tool',
    `本轮挂了指导 Skill：${director.name} /${director.slug}（仅本次，后续不延续）`)
  requestBodies.length = 0
  try {
    await runAgent({
      user: { sub: 'tester', role: 'owner' }, session: legacySession, emit: () => {},
      gate: () => ({ ok: true }), signal: new AbortController().signal,
    } as never, '', { resume: true })
  } catch {
    // 部署切换前在跑的旧会话，只靠旧短标记迁移一次。
  }
  assert.deepEqual(agentSessionGuidance.ids(legacySession.id), [director.id],
    '旧版运行中会话恢复时必须把短标记迁成持久导演状态')
  assert.ok(llmBodies().some((body) => body.includes(listed)), '旧版恢复迁移后照样列着导演')

  /* 官方规则升级会留旧版历史；这也覆盖新增 kind/guidance 的 INSERT 占位。 */
  skills.update(director.id, {
    guidance: { ...director.guidance!, revision: 0 },
  }, '回归测试：模拟旧规则')
  seedBuiltins()
  const upgraded = skills.bySlug('film-director')!
  assert.equal(upgraded.guidance?.revision, 4)
  assert.ok(skills.versions(upgraded.id).every((v) => v.kind === 'guidance'))

  console.log('✓ 指导型 Skill：老库迁移、官方种子、按标准 Skill 交出去（Skill / skill_file 读得到）、开关作废和防误摆均通过')
} finally {
  globalThis.fetch = realFetch
  rmSync(dir, { recursive: true, force: true })
}
