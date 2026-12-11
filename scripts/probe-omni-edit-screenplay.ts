/**
 * 自由创作里 @ 一张剧本卡，照用户 10-23 那三句原话走一遍，看她把改过的剧本写到哪儿
 * （大改另存在作品**原目录**里，只有用户明说才另建目录）。
 *
 * 10-23 有一次她把 12 集写进了 script/<作品>_v2/，剧本卡只认 script/<作品>/，一个字都看不到。
 * 这份打印：每句调了哪些工具、写了哪些文件、有没有写到作品目录外面、卡的目录变没变。
 *
 *   node scripts/snap-db.ts <快照目录>
 *   env -u POPX_OPEN_STORAGE_BASE_URL node --env-file-if-exists=.env scripts/probe-omni-edit-screenplay.ts <快照目录> <剧本卡 id> [模型 id]
 *
 * **LLM 费用是真的**（自由创作三轮，重写一集），记账落在快照库里，不碰真库。绝不指 data/。
 */
import { resolve } from 'node:path'

const [dirArg, cardId, model] = process.argv.slice(2)
if (!dirArg || !cardId) { console.log('用法：probe-omni-edit-screenplay.ts <快照目录> <剧本卡 id> [模型 id]'); process.exit(1) }
const dir = resolve(dirArg)
if (dir === resolve('data')) { console.log('不许指真库'); process.exit(1) }
process.env.DATA_DIR = dir

const { runAgent } = await import('../src/domain/agent.ts')
const { agentSessions, agentMessages, agentFiles, films, users, nodes } = await import('../src/db/index.ts')

const card = nodes.get(cardId)
if (!card || card.type !== 'screenplay') { console.log('快照里没有这张剧本卡', cardId); process.exit(1) }
const film = films.get(card.filmId)!
const owner = users.list().find((u) => u.sub === film.ownerSub)!
const workKey = String((card.data.script_content as { work_key?: string } | undefined)?.work_key ?? '')
const toc0 = JSON.stringify((card.data.script_content as { vfs_paths?: unknown } | undefined)?.vfs_paths ?? null)
console.log('影片', film.title, '· 剧本卡', card.name, '· 作品目录 script/' + workKey + '/')

const snapshot = () => new Map(agentFiles.list(film.id).map((f) => [f.path, agentFiles.read(film.id, f.path)?.content ?? '']))
const before = snapshot()

type Ev = { type: string; tool?: string }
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
  if (last) console.log('回复：', last.text.replace(/\s+/g, ' ').slice(0, 400))
}

// 自由创作：不建剧本会话，就是普通的画布对话
const s = agentSessions.create(owner.sub, film.id, '', '', '')
agentSessions.patch(s.id, { autoSpend: 1, ...(card.canvasId ? { canvasId: card.canvasId } : {}), ...(model ? { model } : {}) })
const at = `\n\n［他在这句话里 @ 到的节点］${card.name} ${card.id}`
await turn(s.id, `@${card.name} 评价一下这个剧本` + at, '第 1 句 · 评价')
await turn(s.id, '做成S级剧本要怎么改？', '第 2 句 · 怎么改')
await turn(s.id, '改，我需要每集都紧凑有强钩子', '第 3 句 · 改')

const now = snapshot()
const changed = [...now.keys()].filter((p) => now.get(p) !== before.get(p))
const inWork = (p: string) => p.startsWith('script/' + workKey + '/')
console.log('\n写过的文件：')
for (const p of changed) console.log(`  ${inWork(p) ? '作品目录内' : '**作品目录外**'}  ${p}  ${before.has(p) ? '覆写 ' + before.get(p)!.length + ' → ' + now.get(p)!.length : '新建 ' + now.get(p)!.length} 字`)
const outside = changed.filter((p) => !inWork(p) && p.startsWith('script/'))
console.log('写到别的 script/ 目录：', outside.length ? outside.join('、') + '（错：卡上看不到）' : '没有（对）')
console.log('卡的目录：', JSON.stringify((nodes.get(card.id)!.data.script_content as { vfs_paths?: unknown } | undefined)?.vfs_paths ?? null) === toc0 ? '没变' : '变了')
process.exit(0)
