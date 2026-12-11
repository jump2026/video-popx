/**
 * 新开剧本对话 @ 一张已有剧本卡，要它「评一下、改一下」—— 应当走完的那条路：
 *   剧本助手 init_work 撞上那部作品 → 问「继续改 / 另写一部」→ 选继续 → handoff 交接卡（新开自由创作）
 *   → 自由创作带着交接那句开工，读那部作品的文件、直接改。
 * 进程内跑 runAgent，打印每一段调了哪些工具、问了什么、交接了什么、作品文件改了哪几份。
 *
 *   node scripts/snap-db.ts /tmp/<名>
 *   DATA_DIR 不用设，脚本自己指快照：
 *   env -u POPX_OPEN_STORAGE_BASE_URL node --env-file-if-exists=.env scripts/probe-screenplay-existing-card.ts <快照目录> <剧本卡 id> [create|adapt] ["开场白"]
 *
 * **LLM 费用是真的**（剧本助手一两轮），记账落在快照库里，不碰真库。绝不指 data/。
 */
const [dir, cardId, entry, said] = process.argv.slice(2)
if (!dir || !cardId || /(^|\/)data\/?$/.test(dir)) { console.log('用法：<快照目录> <剧本卡 id> [create|adapt] ["开场白"]；快照目录不能是 data/'); process.exit(1) }
const mode = entry === 'adapt' ? 'adapt' : 'create'
process.env.DATA_DIR = dir

const { runAgent } = await import('../src/domain/agent.ts')
const { agentSessions, agentMessages, agentFiles, films, users, nodes } = await import('../src/db/index.ts')
const { screenplaySessions } = await import('../src/domain/screenplay.ts')

const card = nodes.get(cardId)
if (!card || card.type !== 'screenplay') { console.log('快照里没有这张剧本卡', cardId); process.exit(1) }
const film = films.get(card.filmId)!
const owner = users.list().find((u) => u.sub === film.ownerSub)!
const work = screenplaySessions.byNode(card.id).find((x) => x.workKey)
console.log('影片', film.title, '· 剧本卡', card.name, '· 作品目录', work?.workKey, '· 标题', work?.state.title)

const snapshot = () => new Map(agentFiles.list(film.id).filter((f) => work && (f.path.startsWith(`script/${work.workKey}/`) || f.path.startsWith(`script/${work.workKey}_draft/`))).map((f) => [f.path, agentFiles.read(film.id, f.path)?.content ?? '']))
const before = snapshot()

type Ev = { type: string; tool?: string; ask?: { form?: { question: string; options: { type: string; content: string }[] }[]; question?: string; options?: string[] }; handoff?: { mode: string; prompt: string; sessionId?: string } }
async function turn(sessionId: string, text: string, label: string) {
  const events: Ev[] = []
  const t0 = Date.now()
  const r = await runAgent({
    user: owner, session: agentSessions.get(sessionId)!,
    emit: (e: Ev) => { events.push(e) },
    gate: () => ({ ok: true }),
    signal: new AbortController().signal,
  } as never, text)
  const last = [...agentMessages.list(sessionId)].reverse().find((m) => m.role === 'assistant' && m.text.trim())
  console.log(`\n=== ${label}（${Math.round((Date.now() - t0) / 1000)}s，${r.rounds} 步）`)
  console.log('工具：', events.filter((e) => e.type === 'tool').map((e) => e.tool).join(' → ') || '（无）')
  if (last) console.log('回复：', last.text.replace(/\s+/g, ' ').slice(0, 500))
  return { ask: events.find((e) => e.type === 'ask')?.ask ?? null, handoff: events.find((e) => e.type === 'handoff')?.handoff ?? null }
}

// 1. 新开剧本对话（原创 / 改编入口），@ 那张卡。发第一句时建一张空剧本卡，同 agent.ts
const sp = agentSessions.create(owner.sub, film.id, '', '', '')
agentSessions.patch(sp.id, { autoSpend: 1, ...(card.canvasId ? { canvasId: card.canvasId } : {}) })
screenplaySessions.create(sp.id, film.id, mode)
const first = (said || '这部剧本你评价一下？我感觉第 1 集画面感不够，帮我找下问题，再把画面感不够的地方改一下。')
  + `\n\n［他在这句话里 @ 到的节点］${card.name} ${card.id}`
let r = await turn(sp.id, first, `剧本对话（${mode === 'adapt' ? '故事改编' : '原创'}入口）· 第 1 句`)
const after1 = screenplaySessions.get(sp.id)!
console.log('绑上了：', after1.workKey ?? '没绑（错）', '· 卡：', after1.nodeId === card.id ? '老剧本卡（对）' : after1.nodeId, '· origin：', after1.state.origin ?? '', '· 撞名记录：', JSON.stringify(after1.state.collision ?? null))
console.log('卡的关联对话：', nodes.get(card.id)?.data.sessionId === sp.id ? '这条（对）' : nodes.get(card.id)?.data.sessionId)

// 2. 有问就答（优先「继续 / 接着 / 确认」那项，否则第一项），看最后落在哪
const answers = Number(process.env.ANSWERS ?? 2)  // 自动答几次表单（加集那趟要 3 次：方向、大纲、样片）
for (let i = 0; i < answers && r.ask && !r.handoff; i++) {
  const form = r.ask.form ?? [{ question: r.ask.question ?? '', options: (r.ask.options ?? []).map((c) => ({ type: 'text', content: c })) }]
  const answer = form.map((q) => `${q.question}：${(q.options.find((o) => /继续|接着|已有|那部|改它|采纳|确认/.test(o.content)) ?? q.options.find((o) => o.type === 'text') ?? q.options[0]).content}`).join('\n')
  console.log('问了：', form.map((q) => `${q.question} [${q.options.map((o) => o.content).join(' / ')}]`).join('；'))
  console.log('答：', answer)
  r = await turn(sp.id, answer, `剧本对话 · 回答 ${i + 1}`)
}
console.log('交接：', r.handoff ? JSON.stringify(r.handoff) + '（不该有）' : '没有（对）')

const now = snapshot()
const changed = [...now.keys()].filter((p) => now.get(p) !== before.get(p))
console.log('\n作品文件改了：', changed.length ? changed.join('、') : '（没改）')
for (const p of changed.slice(0, 3)) console.log(`  ${p}：${before.get(p)?.length ?? 0} → ${now.get(p)!.length} 字`)
