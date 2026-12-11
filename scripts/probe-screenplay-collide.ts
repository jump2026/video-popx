/*
 * 验剧本「作品名撞了」那条（2026-09-30：init_work 撞名 → 回错让助手问「继续编辑已有作品 / 新建一个」）。
 *
 *   node --env-file-if-exists=.env scripts/probe-screenplay-collide.ts <快照目录> <keep|new> [剧本模型 key]
 * 快照目录必须在 /tmp 下（这份 import 数据层，顶层就开库跑迁移）。
 *
 * 做法：先在同一部片里造一条「已经拥有 cuoceng_dangao 这部作品」的剧本会话（只建档、有大纲，不跑模型），
 * 再开第二条剧本会话，首句让助手用同一个作品名建档（同一句话、同一个名字）。看：
 *   ① init_work 是不是回错、助手是不是停下来用 ask_human 问两个选项、一个文件都没写；
 *   ② 答「继续」→ 助手调 handoff、事件里带的是第一条会话；答「新建」→ 用系统给的新名字建档接着走。
 * LLM 费用是真的（两三发），走快照库账。
 */
const [dir, pick = 'keep', model] = process.argv.slice(2)
if (!dir || !dir.startsWith('/tmp/')) { console.log('要给 /tmp 下的快照目录'); process.exit(1) }
process.env.DATA_DIR = dir

const { runAgent } = await import('../src/domain/agent.ts')
const { agentSessions, films, users, agentList } = await import('../src/db/index.ts')
const { screenplaySessions, patchState, writeWork } = await import('../src/domain/screenplay.ts')

const owner = users.list().find((u) => u.role === 'owner')!
const film = films.create({ title: '剧本撞名验证', ownerSub: owner.sub })
// model = 助手 id 或名字（10-08 起「选择剧本模型」就是后台助手那一批）
const route = model ? agentList().find((a) => a.id === model || a.name === model) : undefined

// 第一条：已经拥有这部作品
const a = agentSessions.create(owner.sub, film.id, '', route?.model ?? '', route?.groupName ?? '')
screenplaySessions.create(a.id, film.id, 'create')
screenplaySessions.patch(a.id, { workKey: 'cuoceng_dangao' })
patchState(a.id, (s) => { s.workMode = 'original'; s.checkpoint = 'outline'; s.title = '错层蛋糕' })
writeWork(film.id, 'cuoceng_dangao', 'skeleton.md', '# 错层蛋糕\n\n> 题材：都市日常｜目标体量：1集 × 1分钟\n')
agentSessions.patch(a.id, { title: '错层蛋糕' })

// 第二条：同一句话，点名要这个作品名
const b = agentSessions.create(owner.sub, film.id, '', route?.model ?? '', route?.groupName ?? '')
agentSessions.patch(b.id, { autoSpend: 1 })
screenplaySessions.create(b.id, film.id, 'create')
console.log('片', film.id, '已有作品那条', a.id, '新开这条', b.id)

async function turn(text: string) {
  const tools: string[] = []
  type Ask = { question?: string; form?: { question: string; options: { content: string }[] }[] }
  const box: { ask: Ask | null } = { ask: null }
  let handoff: unknown = null
  let err = ''
  await runAgent({
    user: owner, session: agentSessions.get(b.id)!,
    emit: (e: { type: string; tool?: string; ask?: Ask; handoff?: unknown; result?: unknown }) => {
      if (e.type === 'tool' && e.tool) tools.push(e.tool)
      if (e.type === 'ask') box.ask = e.ask ?? null
      if (e.type === 'handoff') handoff = e.handoff
      if (e.type === 'result' && JSON.stringify(e.result ?? '').includes('already exists')) err = 'init_work 回了撞名错'
    },
    gate: () => ({ ok: true }), signal: new AbortController().signal,
  }, text)
  return { tools, ask: box.ask, handoff, err }
}

const r1 = await turn('写一个一分钟的原创短剧：外卖员小周把生日蛋糕送错楼层，写字楼前台阿敏帮他找到真正的收件人，结尾两人相视一笑。只要一集。作品名用 cuoceng_dangao。')
const sp1 = screenplaySessions.get(b.id)!
console.log('\n第 1 轮 工具：', r1.tools.join(' → '), r1.err ? `（${r1.err}）` : '')
console.log('  这条会话的作品名：', sp1.workKey ?? '（没建档）', ' 撞名记录：', JSON.stringify(sp1.state.collision ?? null))
const q: { question: string; options: { content: string }[] } | null = r1.ask?.form?.[0] ?? (r1.ask ? { question: r1.ask.question ?? '', options: [] } : null)
console.log('  问：', q ? q.question + '［' + q.options.map((o) => o.content).join(' / ') + '］' : '（没问）')
if (!q) process.exit(0)

const opt = q.options.find((o) => (pick === 'keep' ? /继续|已有/ : /新建|新的|重新/).test(o.content))?.content ?? (pick === 'keep' ? '继续编辑已有作品' : '新建一个作品')
const r2 = await turn(`${q.question}：${opt}`)
const sp2 = screenplaySessions.get(b.id)!
console.log(`\n第 2 轮（答「${opt}」）工具：`, r2.tools.join(' → '))
console.log('  handoff 事件：', JSON.stringify(r2.handoff))
console.log('  这条会话的作品名：', sp2.workKey ?? '（没建档）', ' 撞名记录：', JSON.stringify(sp2.state.collision ?? null))
if (r2.handoff) console.log('  转到的是第一条吗：', (r2.handoff as { sessionId?: string }).sessionId === a.id)
process.exit(0)
