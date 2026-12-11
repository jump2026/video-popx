/*
 * 验「语义会话标题」这一发真的落库了。
 *
 * 建一个**标题为空**的会话（这是新会话的形状），跑一轮，
 * 然后隔一会儿把标题读回来 —— 看它是不是从「截前 24 个字」变成了一句人话。
 *
 * 只在快照库 /tmp/mt829 上跑，不碰 data/。autoSpend 置 0，花钱的工具退成确认卡。
 * 中转的 LLM 费用是真的：一轮聊天几分钱，起名那一发 32 个 token 上限。
 */
process.env.DATA_DIR = '/tmp/mt829'
const { runAgent } = await import('../src/domain/agent.ts')
const { agentSessions, films, users } = await import('../src/db/index.ts')

const me = users.list().find((u) => u.role === 'owner')
if (!me) { console.log('没找到 owner'); process.exit(1) }
const film = films.list({ sub: me.sub })[0]
if (!film) { console.log('这个 owner 没有影片'); process.exit(1) }

const text = process.argv[2] ??
  '我想做一部短片，先跟你聊聊设定：雪夜的便利店，店员和一个每天来买同一款关东煮的客人。你觉得这个设定能撑起六十秒吗，还缺什么'
const cut = text.replace(/\s+/g, ' ').trim().slice(0, 24)

// 标题留空 —— 这样 runAgent 里那句 `if (!ctx.session.title)` 才会触发起名
const s = agentSessions.create(me.sub, film.id, '', '')
agentSessions.patch(s.id, { autoSpend: 0 })
const sess = agentSessions.get(s.id)!
console.log('会话', s.id, '初始标题', JSON.stringify(sess.title))

const events: string[] = []
const r = await runAgent({
  user: me, session: sess,
  emit: (e: any) => { events.push(e.type + (e.type === 'title' ? '=' + e.title : '')) },
  gate: () => ({ ok: true }),
  signal: new AbortController().signal,
}, text)

console.log('轮数', r.rounds, '成本', r.points, '改过画布', r.dirty)
console.log('事件里的 title：', events.filter((e) => e.startsWith('title')).join(' | ') || '（这一轮里还没回来）')

// 起名那一发是不阻塞的，跑完这一轮它可能还在路上。等一等再读库。
for (let i = 0; i < 20; i++) {
  const cur = agentSessions.get(s.id)!
  if (cur.title && cur.title !== cut) {
    console.log('\n✓ 第', i, '次轮询读到语义标题：', JSON.stringify(cur.title))
    break
  }
  if (i === 19) console.log('\n⚠ 等了 10 秒还是截出来那个：', JSON.stringify(cur.title))
  await new Promise((f) => setTimeout(f, 500))
}

console.log('对照：截出来的临时标题是', JSON.stringify(cut))
