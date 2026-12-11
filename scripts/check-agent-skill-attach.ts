import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

/*
 * 输入框挂的 Skill 芯片（skillIds）到了服务端怎么处理（2026-10-15 审计后补；同日改成文字型也常驻会话）：
 *   ① 自由创作：文字型 Skill 记进会话（agent_session_guidance），第一发模型输入里就有 <available_skills>，历史留「已挂上 Skill」；
 *      下一句不带芯片照样在（常驻）；关掉（表里去掉 + 那行「已关闭 Skill」）之后不再列，换成一句「用户已经关掉」；
 *      会话上最多同时挂三条，第四条挂不上、如实记一行；
 *   ② 导演分镜会话：不展开（它的 Skill 工具只认导演角色，展开了必报找不到），历史留一行「导演分镜不挂 Skill」，模型输入里没有任务书；
 *   ③ 导演分镜会话里只挂了导演、一个字没说：不回「已启用」，回「这个模式不挂 Skill。」，不调模型。
 * 剧本创作走的是同一个判断（modeTakesSkills），建剧本会话要连带一整套工作区，这里只验导演那一支。
 * 假中转，不花钱。
 */
process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-agent-skill-attach-`)
process.env.LLM_API_KEY = 'agent-skill-attach-test-key'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.POINTS_PER_YUAN = '1'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'

const inputs: string[] = []
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  if (url.endsWith('/api/pricing')) {
    return new Response(JSON.stringify({ data: [{ model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1, tags: '128K', enable_groups: ['auto'] }], group_ratio: { auto: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (url.endsWith('/api/status')) {
    return new Response(JSON.stringify({ data: { quota_per_unit: 1, price: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (url.endsWith('/responses')) {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    inputs.push(JSON.stringify(body.input ?? ''))
    const output = [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '好的。' }] }]
    return new Response(JSON.stringify({ output }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return new Response('{}', { status: 404 })
}) as typeof fetch

const { users, films, agentSessions, agentMessages, agentSessionGuidance, skills } = await import('../src/db/index.ts')
const { seedBuiltins } = await import('../src/domain/skills.ts')
const { directorSessions } = await import('../src/domain/director-mode.ts')
const { runAgent } = await import('../src/domain/agent.ts')

users.upsert({ sub: 'skill-attach', username: 'skill-attach', name: '挂 Skill', picture: '' }, '')
seedBuiltins()
/* 挂最短的那条（3840 字）：10-24 起挂上就把正文装进上文，假中转不报用量、按字数估，挂 1.9 万字那条第三轮就跨过压缩线、
   前面几行被折叠 —— 这一段验的是开关和常驻，不是压缩（真底座窗口都在 25.6 万以上，线上 7 天占用 p90 ≤48%） */
const MM = 'builtin-minimax-h3-prompt-writing'
/* MiniMax H3 那几条官方 Skill 的文件不随本仓分发（许可只允许部分地区）；没上架时造同 id 的文字型顶上，验的是挂载逻辑 */
for (const id of [MM, 'builtin-minimax-brand-promo-video-generator', 'builtin-minimax-paper-collage-explainer-generator', 'builtin-minimax-handdrawn-live-video-generator']) {
  if (!skills.get(id)) skills.create({ id, slug: id.replace('builtin-', ''), ownerSub: null, kind: 'text', graph: [], guidance: null, visibility: 'public', builtin: 1,
    name: id, blurb: '', scenario: '', needs: '', yields: '', category: '通用技能', output: 'video', prompt: '# ' + id + '\n照这条 Skill 做。', params: {}, cover: '' } as never)
}
assert.equal(skills.get(MM)?.kind, 'text', 'MiniMax 那条是文字型')
const director = skills.bySlug('film-director')!
assert.equal(director.kind, 'guidance')

const film = films.create({ title: 'skill-attach', ownerSub: 'skill-attach' })
const ctxOf = (sessionId: string) => ({
  user: users.get('skill-attach')!,
  session: agentSessions.get(sessionId)!,
  emit: () => {},
  gate: () => ({ ok: false, reason: '测试不花钱' }),
  signal: new AbortController().signal,
})

// ① 自由创作
const free = agentSessions.create('skill-attach', film.id, 'free')
const mm = skills.get(MM)!
await runAgent(ctxOf(free.id) as never, '做一支 10 秒的猫追蝴蝶', { skillIds: [MM] })
assert.equal(inputs.length, 1)
assert.ok(inputs[0]!.includes('<available_skills>') && inputs[0]!.includes(mm.slug) && inputs[0]!.includes('本会话挂着这条 Skill'), '自由创作：第一发模型输入里就有这条 Skill（会话级说法）')
assert.deepEqual(agentSessionGuidance.ids(free.id), [MM], '自由创作：文字型记进会话')
{
  // 这一轮用户原话排在最后、系统附上的几段在它前面（10-15：原来接在后面，模型把他贴的新提示词当成了「状态快照」）
  const items = JSON.parse(inputs[0]!) as { role?: string; content?: { text?: string }[] }[]
  const at = items.findIndex((it) => it.content?.[0]?.text?.includes('本会话挂着这条 Skill'))
  assert.equal(items.at(-1)?.content?.[0]?.text, '做一支 10 秒的猫追蝴蝶', '模型输入最后一项是这一轮用户原话：' + JSON.stringify(items.at(-1)).slice(0, 200))
  assert.ok(at >= 0 && at < items.length - 1, 'Skill 那段在用户原话前面')
  assert.equal(items.filter((it) => it.content?.[0]?.text === '做一支 10 秒的猫追蝴蝶').length, 1, '原话只出现一次（是挪过去，不是复制一份）')
}
assert.ok(agentMessages.list(free.id).some((m) => m.text === `已挂上 Skill：${mm.name} /${mm.slug}（本会话持续生效，关掉之前一直照它做）`), '自由创作：历史里留「已挂上 Skill」')
await runAgent(ctxOf(free.id) as never, '再把节奏改快一点', {})
assert.ok(inputs[1]!.includes('<available_skills>') && inputs[1]!.includes(mm.slug), '下一句不带芯片：照样在（常驻）')
assert.equal(agentMessages.list(free.id).filter((m) => m.text.startsWith('已挂上 Skill：')).length, 1, '常驻那几轮不重复记「已挂上」')
// 关掉：server.ts 的 PATCH 做的就是这两件（表里去掉 + 留一行给人看的）
agentSessionGuidance.replace(free.id, [])
agentMessages.add(free.id, 'tool', `已关闭 Skill：${mm.name} /${mm.slug}`)
await runAgent(ctxOf(free.id) as never, '接着做', {})
assert.ok(!inputs[2]!.includes('<available_skills>'), '关掉之后：不再列进 <available_skills>')
assert.ok(inputs[2]!.includes('用户已经关掉这几条 Skill') && inputs[2]!.includes(mm.slug), '关掉之后：告诉模型这条关了、读进来的全文作废')
// 再挂回来：「已关掉」那句不再出现
await runAgent(ctxOf(free.id) as never, '还是用回它', { skillIds: [MM] })
assert.ok(inputs[3]!.includes('<available_skills>') && !inputs[3]!.includes('用户已经关掉这几条 Skill'), '再挂回来：重新列上、不再说关了')
// 上限三条
const more = ['builtin-minimax-brand-promo-video-generator', 'builtin-minimax-paper-collage-explainer-generator', 'builtin-minimax-handdrawn-live-video-generator']
await runAgent(ctxOf(free.id) as never, '再挂三条', { skillIds: more })
assert.equal(agentSessionGuidance.ids(free.id).length, 3, '会话上最多同时挂三条文字型：' + agentSessionGuidance.ids(free.id).join(','))
assert.ok(agentMessages.list(free.id).some((m) => m.text.startsWith('本会话已经挂着 3 条 Skill') && m.text.includes('没挂上')), '第四条挂不上、如实记一行')

// ② 导演分镜
const dir = agentSessions.create('skill-attach', film.id, 'director')
directorSessions.create(dir.id, film.id, '')
const beforeDir = inputs.length
await runAgent(ctxOf(dir.id) as never, '拍一下猫追蝴蝶', { skillIds: [MM] })
const dirAt = inputs.length
assert.equal(dirAt, beforeDir + 1, '导演会话照常调模型')
assert.ok(!inputs[dirAt - 1]!.includes('<available_skills>') && !inputs[dirAt - 1]!.includes(skills.get(MM)!.slug)
  && !inputs[dirAt - 1]!.includes('［系统·已装入 Skill］'), '导演分镜：模型输入里没有 Skill 任务书，也不装正文')
const dirRows = agentMessages.list(dir.id)
assert.ok(dirRows.some((m) => m.text === '导演分镜不挂 Skill，这一句挂的没有生效'), '导演分镜：历史里如实记一行没生效：' + dirRows.map((m) => m.text).join(' | '))
assert.ok(!dirRows.some((m) => m.text.startsWith('已挂上 Skill：')) && agentSessionGuidance.ids(dir.id).length === 0, '导演分镜：不记进会话、不留「已挂上 Skill」')

// ③ 导演分镜里只挂导演、不说话
const r3 = await runAgent(ctxOf(dir.id) as never, '', { skillIds: [director.id] })
assert.equal(inputs.length, dirAt, '只挂导演不说话：不调模型')
assert.equal(r3.stopped, false)
const last = agentMessages.list(dir.id).filter((m) => m.role === 'assistant').pop()
assert.ok(last && last.text.includes('这个模式不挂 Skill'), '只挂导演不说话：回「这个模式不挂 Skill」：' + (last?.text ?? '（没有回复）'))

console.log('PASS: 自由创作挂文字型 Skill 记进会话、第一发就进模型输入、下一句不带芯片照样在、关掉后告诉模型作废、最多三条；导演分镜挂的不展开、如实记没生效，只挂导演不回「已启用」')
