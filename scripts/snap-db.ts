#!/usr/bin/env node
/*
 * 给预演实例拷一份**一致的**库快照。
 *
 * 为什么不能 `cp popxtv.db popxtv.db-wal popxtv.db-shm`（CLAUDE.md 原来就是这么写的）：
 * 公网服务正开着、-wal 正在长，`cp` 三个文件拿到的是撕裂的一瞬 ——
 * 2026-08-14 实测踩到最坏的一种：拷完当场查是 17 行 skills（看着好好的），
 * 拿它起一次服务，主库文件从 5.4 MB **缩到 4096 字节**、17 行全没了，
 * seedBuiltins 又重新上架了一遍 17 条（createdAt 变成启动那一刻）。
 * 也就是说「预演」跑的根本不是真库的状态，而结论会被当成真库的结论 —— 比崩掉更坏。
 *
 * VACUUM INTO 只在源库上开一个读事务，输出是**单个自洽的文件**（不带 -wal / -shm），
 * 所以不存在撕裂。代价是要重排一遍页，几 MB 的库上是毫秒级的事。
 *
 * 拷完还要做两件**切干净**的事，都是
 * 「起预演实例之前，先把它跟生产切干净（2026-08-05，差点出事）」记下来的教训：
 *
 * 1. **掐掉在途任务。** 库是拷贝的，`jobId` 却是网关那边的真单号 ——
 *    预演实例一启动就 `resumeUnfinished()` 按 jobId 认领，照样收得到结果、照样发结算。
 *    那次日志里冒出来的「恢复 6 个未完成任务」，是线上用户正在跑的那 6 个。
 * 2. **媒体目录默认不软链。** 软链过去，预演实例落盘写的就是生产那个盘。
 *    预演看不到图无所谓，要看图去线上看。真需要就显式 `--link-media`，
 *    但那一刻起「在预演上跑一次生成」就等于在生产上跑，钱也是真扣。
 *
 * 用法：node scripts/snap-db.ts [目标目录] [--link-media]     # 默认 /tmp/mtest
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const linkMedia = argv.includes('--link-media')
const src = resolve('data/popxtv.db')
const dir = resolve(argv.find((a) => !a.startsWith('--')) ?? '/tmp/mtest')
const dst = join(dir, 'popxtv.db')

if (!existsSync(src)) {
  console.error(`没有 ${src} —— 这条命令要在仓库根目录跑`)
  process.exit(1)
}
if (dir === resolve('data')) {
  console.error('目标就是 data/ 本身，拒绝：这条命令是往预演目录拷，不是覆盖真库')
  process.exit(1)
}

rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })

const db = new DatabaseSync(src, { readOnly: true })
db.exec(`VACUUM INTO '${dst.replace(/'/g, "''")}'`)

/** 拷完对一遍：几张关键表的行数两边必须一样，不一样就是快照不可信，别拿它跑预演 */
const TABLES = ['users', 'films', 'nodes', 'edges', 'shots', 'artifacts', 'orders', 'skills']
const snap = new DatabaseSync(dst, { readOnly: true })
const count = (d: DatabaseSync, t: string) => {
  const has = d.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).all(t).length
  if (!has) return -1
  return (d.prepare(`SELECT COUNT(*) c FROM ${t}`).all()[0] as { c: number }).c
}

let bad = 0
const cols: string[] = []
for (const t of TABLES) {
  const a = count(db, t)
  const b = count(snap, t)
  if (a === -1 && b === -1) continue
  if (a !== b) bad++
  cols.push(`${t} ${a === b ? a : `${a} → ${b} ✗`}`)
}
snap.close()
db.close()

console.log(cols.join('  '))
if (bad) {
  console.error(`\n${bad} 张表行数对不上 —— 快照不可信，别拿它跑预演`)
  process.exit(1)
}

/* 掐掉在途任务。判据抄的是 `artifacts.unfinished()`（db/index.ts）那一条 SQL：
 * `status IN ('pending','running') AND jobId IS NOT NULL` —— 它认哪些，这里就掐哪些。
 * 顺带把节点自己那份 `data.run.status` 也落回去，否则预演页面上是一批永远转圈的卡。 */
const w = new DatabaseSync(dst)
const cut = w.prepare(
  `UPDATE artifacts SET status = 'failed', error = '预演快照：不接管线上任务'
   WHERE status IN ('pending','running') AND jobId IS NOT NULL`,
).run()
const spun = w.prepare(
  `UPDATE nodes SET data = json_set(data, '$.run.status', 'failed')
   WHERE json_extract(data, '$.run.status') = 'running'`,
).run()
/* 画布 Agent 的会话也要掐，而且这一条是**花钱**的。
 *
 * 2026-08-19 现场：快照里留着一条 status='running' 的会话，预演实例一启动，
 * server.ts 的 resumeAgentSession() 就当它是断线待接棒，**真往中转发了请求** ——
 * 日志里 502 退避一次、429 退避一次，全是所有者垫的中转账。
 * 在途生成任务上面已经掐了，唯独这一条漏在外面，症状还特别不像事故：
 * 预演一切正常，只是账上多了几发。 */
const agt = w.prepare(
  `UPDATE agent_sessions SET status = 'error' WHERE status = 'running'`,
).run()
/* 2026-10-14 又漏了一处：服务启动时 resumeRunningAgents 先把 agent_request_state 里 state='accepted'
 * （收到了、还没处理完的那句话）的会话翻回 running，再统一续跑 —— 上面那条只改了会话状态，预演一起来又被翻回去。
 * 当天两次预演各续跑两条，真花了 1.84 + 4.04 元（gpt-6.1-sol 高可用，只读核对，没下单）。
 * 这张表是 agent-delivery.ts 建的，老库里可能还没有。 */
const hasReq = w.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agent_request_state'`).get()
const req = hasReq
  ? w.prepare(`UPDATE agent_request_state SET state = 'cancelled' WHERE state = 'accepted'`).run()
  : { changes: 0 }
w.close()

if (linkMedia) {
  for (const d of ['films', 'assets', 'uploads']) {
    const p = resolve('data', d)
    if (existsSync(p)) symlinkSync(realpathSync(p), join(dir, d))
  }
}

console.log(`\n快照 ${dst}`)
console.log(
  `  掐掉在途任务 ${cut.changes} 条，转圈的节点 ${spun.changes} 个，`
  + `掐掉没跑完的 Agent 会话 ${agt.changes} 条、没处理完的话 ${req.changes} 句（都已掐掉；不掐的话预演一启动就会续跑、真发中转请求）`,
)
console.log(
  linkMedia
    ? '  ⚠️ --link-media：films / assets / uploads 软链到**真目录** —— 预演上跑一次生成，产物写进生产盘，钱也是真扣'
    : '  媒体目录没软链（预演看不到图，要看图去线上看）；真要软链加 --link-media，代价见上面注释',
)
console.log('起预演（端口自己挑一个没人占的，另一个会话可能正开着 8899）：')
console.log(`  DATA_DIR=${dir} HOST=127.0.0.1 PORT=8907 node --env-file-if-exists=.env src/server.ts`)
