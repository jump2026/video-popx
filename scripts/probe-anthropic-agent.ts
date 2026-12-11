/**
 * 助手走 Anthropic 原生口（/v1/messages，claude-opus-5-5）真跑两轮：工具调用、读卡附图、历史回放、提示缓存、记账。
 *
 * **只在快照库上跑**（DATA_DIR 必须在 /tmp 下）：往快照的助手表里加一位走 anthropic 的「佩姬」，不碰线上。
 * autoSpend 置 0 —— 花钱的工具退成确认卡，一张图一秒视频都不生成；中转的对话费用是真的（特惠分组，几毛钱）。
 *
 *   node scripts/snap-db.ts /tmp/anth-e2e
 *   DATA_DIR=/tmp/anth-e2e node --env-file-if-exists=.env scripts/probe-anthropic-agent.ts [分组，默认 auto]
 */
if (!process.env.DATA_DIR?.startsWith('/tmp/')) {
  console.error('DATA_DIR 必须指到 /tmp 下的快照（scripts/snap-db.ts 拍的），这个脚本会改助手表')
  process.exit(2)
}
const group = process.argv[2] || 'auto'
const MODEL = 'claude-opus-5-5'
const { runAgent } = await import('../src/domain/agent.ts')
const { agentSessions, agentMessages, agentPersonas, films, nodes, users, db } = await import('../src/db/index.ts')

const keep = agentPersonas.list().filter((p) => !(p.model === MODEL && p.groupName === group))
agentPersonas.save([...keep, { id: 'probe-peiji', name: '佩姬', groupName: group, model: MODEL, wire: 'anthropic' }])

const owner = users.list().find((u) => u.role === 'owner')
if (!owner) { console.log('快照里没有 owner'); process.exit(1) }
const film = films.list({ sub: owner.sub })
  .map((f) => ({ f, n: nodes.list(f.id).filter((x) => x.type === 'image').length }))
  .sort((a, b) => b.n - a.n)[0]?.f
if (!film) { console.log('owner 没有影片'); process.exit(1) }
console.log(`影片《${film.title}》 ${nodes.list(film.id).length} 张卡；底座 ${group} / ${MODEL} / anthropic`)

const s = agentSessions.create(owner.sub, film.id, '探测：Anthropic 原生口', MODEL, group)
agentSessions.patch(s.id, { autoSpend: 0 })

const turns = [
  '画布上现在有哪些卡？挑一张有图的卡读一下，用一两句话告诉我它画的是什么。只读，不要改动画布。',
  '再读另外一张有图的卡，一句话说说两张在风格上的差别。还是只读。',
]
let bad = 0
for (const [k, text] of turns.entries()) {
  const events: string[] = []
  const t0 = Date.now()
  const r = await runAgent({
    user: owner,
    session: agentSessions.get(s.id)!,
    emit: (e: { type: string; tool?: string }) => { if (e.type === 'tool' || e.type === 'tool_call' || e.tool) events.push(e.tool ?? e.type) },
    gate: () => ({ ok: true }),
    signal: new AbortController().signal,
  } as never, text) as { rounds: number; points: number }
  const said = agentMessages.list(s.id).filter((m) => m.role === 'assistant' && m.text).at(-1)?.text ?? ''
  console.log(`\n第 ${k + 1} 句：${Math.round((Date.now() - t0) / 1000)}s，${r.rounds} 轮，${r.points} 点；工具：${[...new Set(events)].join(' ') || '（无）'}`)
  console.log('答：', said.replace(/\s+/g, ' ').slice(0, 300))
  if (!said) bad++
}

const spend = db.prepare('SELECT model, inputTokens, outputTokens, cachedTokens, cacheWriteTokens, yuan FROM llm_spend WHERE ref = ? ORDER BY rowid').all(s.id) as
  { model: string; inputTokens: number; outputTokens: number; cachedTokens: number; cacheWriteTokens: number; yuan: number }[]
console.log('\n逐发记账（输入 / 其中缓存读 / 缓存写 / 输出 / 元）：')
for (const x of spend) console.log(`  ${x.model}  ${x.inputTokens} / ${x.cachedTokens} / ${x.cacheWriteTokens} / ${x.outputTokens} / ${x.yuan.toFixed(4)}`)
const hits = spend.filter((x) => x.cachedTokens > 0).length
console.log(`共 ${spend.length} 发，${hits} 发命中缓存，合计 ${spend.reduce((a, x) => a + x.yuan, 0).toFixed(3)} 元`)
if (!spend.length || spend.some((x) => !(x.inputTokens > 0))) { console.log('✗ 有一发没记上账'); bad++ }
process.exit(bad ? 1 : 0)
