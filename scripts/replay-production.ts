/**
 * 做片回放：在快照上开一部新片、把一段固定的小故事交给画布 Agent 从头做，替用户答问，跑到建出分镜视频卡为止，
 * 然后对着编排逐条验「照没照做」（2026-10-11 夜，计划第 4 步之一）。
 *
 * 为什么要有它：规矩、编排、服务端关卡改了一大圈（10-11），单测只能证明「关卡拦得住」，证明不了「她现在会照着做」——
 * 后者只有真让底座跑一遍才知道。上午那份回放是一次性的，这份换成固定故事、固定不变量，改完编排或规矩就能再跑一次比。
 *
 * **花真钱**：底座 token 约 ¥5～7 一趟；锚点图照跑（每张 ≤ 上限点，默认 15），视频一张不下单（闸拒掉超上限的单）。
 * 只在快照上跑（DATA_DIR 指 snap-db.ts 拍的目录，指生产库直接拒绝）：
 *
 *   node scripts/snap-db.ts /tmp/replay
 *   DATA_DIR=/tmp/replay node --env-file-if-exists=.env scripts/replay-production.ts [底座] [最多几句]
 *
 * 不变量（任何一条不过就非零退出）：
 *   1. 没出每镜静帧（图片卡名不像「分镜N / S0N / 静帧」）；
 *   2. 分镜文件每条都有续镜标记；
 *   3. 第一张分镜视频卡建出来的时候，规划核对已经写全（10-11 夜起服务端不再拦，全靠她照编排做）；
 *   4. 视频卡提示词有【人物 / 场景 / 道具 / 动作与声音】分组；
 *   5. firstFrame 只连前镜抽出来的尾帧。
 * 只验编排原文里有的规矩（10-11 用户定「不要无中生有」）；规划核对按收尾那八项。
 * 另报：读了哪几份子规则、被关卡退回几次、压缩几次、花了多少点。日志存 .cache/replay-production/<时间>.log。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PROD = fileURLToPath(new URL('../data', import.meta.url))
if (!process.env.DATA_DIR || resolve(process.env.DATA_DIR) === resolve(PROD)) throw new Error('只在快照上跑：DATA_DIR=<snap-db.ts 出来的目录>')
const MODEL = process.argv[2] || 'doubao-seed-2-1-pro-260628'
const MAX_TURNS = Number(process.argv[3] ?? 12) || 12
const CAP = 15

const { users, films, agentSessions, agentMessages, agentFiles, nodes, edges, db } = await import('../src/db/index.ts')
const { runAgent } = await import('../src/domain/agent.ts')
const { auditStatus, currentBoards, isExtractedOrUploaded, isShotCardName, isShotStillName, parseBoard } = await import('../src/domain/agent-production-guard.ts')

const STORY = `《夜修》

雨夜，巷口的修表铺还亮着灯。老周伏在柜台后，用镊子夹起一枚游丝。

门铃一响，穿雨衣的少女阿青推门进来，把一只停走的怀表放在玻璃台面上。
「这是我外公的表，明天出殡，想让它再走一次。」

老周拿起怀表，翻到背面，看见刻字「1987 · 赠」，手停住了。

里屋的帘子掀开，老周的徒弟小满端着茶走出来，站在两人中间，看了看表，又看了看师父。
「师父，这不是您当年送出去的那只吗？」

老周没回答，把表贴在耳边听了很久，低声说：「坐吧，天亮之前修好。」`

const owner = users.list().find((u) => u.role === 'owner')!
const film = films.create({ title: '回放：夜修 ' + new Date().toISOString().slice(5, 16), ownerSub: owner.sub })
const session = agentSessions.create(owner.sub, film.id, '回放：夜修', MODEL, 'auto')
agentSessions.patch(session.id, { autoSpend: 1 })
session.autoSpend = 1
const log: string[] = []
const say = (s: string) => { log.push(s); console.log(s) }
const t0 = Date.now()
const deadline = t0 + 45 * 60_000
const spent = { points: 0, refused: 0 }
let firstVideoAudit: string[] | null = null
let msg = '把下面这个故事做成一支视频，16:9，角色和场景你来定。\n\n' + STORY
say(`回放 ${film.id}（底座 ${MODEL}，最多 ${MAX_TURNS} 句）`)
try {
  for (let turn = 1; turn <= MAX_TURNS && Date.now() < deadline; turn++) {
    say(`\n===== 第 ${turn} 句：${msg.split('\n')[0]!.slice(0, 80)}`)
    const events: any[] = []
    const ctx = { user: owner, session, emit: (e: any) => events.push(e), signal: AbortSignal.timeout(Math.max(60_000, deadline - Date.now())),
      gate: (need?: number | null) => {
        if (need != null && need > CAP) { spent.refused++; return { ok: false, reason: '回放：超过 ' + CAP + ' 点的单不下（视频不跑）' } }
        spent.points += need ?? 0
        return { ok: true }
      } }
    try { await runAgent(ctx as any, msg, {}) } catch (e) { say('runAgent 抛了：' + String(e).slice(0, 200)) }
    for (const e of events) {
      if (e.type === 'tool') say(`  → ${e.tool}`)
      if (e.type === 'result' && e.failed) say(`    ✗ ${e.tool}: ${String(e.message ?? '').slice(0, 200)}`)
    }
    const texts = events.filter((e) => e.type === 'text').map((e) => e.message)
    if (texts.length) say('  她：' + texts.join(' / ').replace(/\n/g, ' ').slice(0, 300))
    const vids = nodes.list(film.id).filter((n) => n.type === 'video' && isShotCardName(n.name))
    if (vids.length) {
      firstVideoAudit ??= auditStatus(film.id, session.createdAt).missing
      say(`  建出分镜视频卡 ${vids.length} 张，停`)
      break
    }
    const ask = [...events].reverse().find((e) => e.type === 'ask')?.ask
    if (ask) {
      const pick = (opts: string[]) => opts.find((o) => !/静帧|首帧/.test(o)) ?? opts[0] ?? '按你推荐的来'
      const form = Array.isArray(ask.form) ? ask.form : null
      msg = form && form.length
        ? form.map((q: any) => q.question + '：' + pick((q.options ?? []).filter((o: any) => o.type === 'text').map((o: any) => o.content))).join('\n')
        : ask.question + '：' + pick(ask.options ?? [])
      if (ask.tool === 'request_feedback') msg = '可以，照你的打算继续'
    } else msg = '继续'
  }

  /* 不变量 */
  const all = nodes.list(film.id)
  const tools = agentMessages.list(session.id).filter((m) => m.role === 'tool')
  const boards = currentBoards(film.id, 0)
  const shots = boards.flatMap((b) => parseBoard(b.path, b.content))
  const videos = all.filter((n) => n.type === 'video' && isShotCardName(n.name))
  const checks: [string, boolean, string][] = [
    ['没出每镜静帧', !all.some((n) => n.type === 'image' && isShotStillName(n.name)), all.filter((n) => n.type === 'image').map((n) => n.name).join('、')],
    ['分镜每条有续镜标记', shots.length > 0 && shots.every((s) => s.hasMark), shots.length + ' 条'],
    ['建视频卡时规划核对已写全', videos.length > 0 && !!firstVideoAudit && firstVideoAudit.length === 0, firstVideoAudit?.join('、') || '—'],
    ['视频提示词有分组', videos.length > 0 && videos.every((v) => /【(人物|场景|道具|动作与声音)】/.test(String(v.params.prompt ?? ''))), ''],
    ['firstFrame 只连尾帧', videos.every((v) => {
      const first = edges.incoming(v.id).sort((a, b) => a.createdAt - b.createdAt)[0]
      return !first || !/^向后延长画面/.test(String(v.params.prompt ?? '')) || isExtractedOrUploaded(first.sourceId)
    }), ''],
  ]
  const specs = [...new Set(tools.filter((m) => m.text.startsWith('skill_file →')).map((m) => m.text.match(/"relative_path":"([^"]+)"/)?.[1]).filter(Boolean))]
  // 10-11 夜起建卡关卡已撤，服务端只剩两道；不变量验的是她自己照没照编排做
  const rejects = tools.filter((m) => /一张参考都没挂|并排调了不同的工具/.test(m.text)).length
  const asks = tools.filter((m) => m.text.startsWith('ask_human →')).length
  say('\n===== 结果（' + Math.round((Date.now() - t0) / 60000) + ' 分钟）')
  for (const [name, ok, note] of checks) say(`${ok ? '✓' : '✗'} ${name}${note ? '：' + note : ''}`)
  say(`读了子规则：${specs.join(' ') || '（没读，靠系统送）'}；问了用户 ${asks} 次；关卡退回 ${rejects} 次；压缩 ${agentMessages.list(session.id).filter((m) => m.role === 'summary').length} 次；`
    + `出图约 ${spent.points} 点、拒了 ${spent.refused} 单；底座花了 ${agentSessions.get(session.id)?.points ?? 0} 点`)
  say('分镜文件：' + agentFiles.list(film.id).map((f) => f.path).join('、'))
  const outDir = new URL('../.cache/replay-production/', import.meta.url)
  mkdirSync(outDir, { recursive: true })
  const out = new URL(new Date().toISOString().replace(/[:.]/g, '-') + '.log', outDir)
  writeFileSync(out, log.join('\n'))
  say('日志：' + fileURLToPath(out))
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1
} finally {
  db.close()
}

// 跑卡留下的轮询计时器会把进程吊着不退
process.exit(process.exitCode ?? 0)
