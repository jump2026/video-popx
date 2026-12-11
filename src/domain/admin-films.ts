/**
 * 管理后台「工程」页的数据（2026-10-12）。
 *
 * 原来工程查看是「成员」页里的子视图：每次把全站片子拉到前端，一屏 7 张大卡，每行只有「片主 · N 镜 · N 点」，
 * 看不出最后一次有人动是什么时候、现在有没有东西在跑；「最近更新」排序用的 films.updatedAt 改画布不刷、列一次全站反倒全刷。
 * 这里改成：范围内的片子一次取出，附加数据各用一条分组查询算好（全站几百部片，这样比 SQL 分页简单，也不再每部片单查几次库），
 * 筛选、排序、分页在内存里做；封面只给当前这一页算。
 *
 * 「在跑」两样都从库里取，不看本进程内存 —— 热交接时新老两个进程各跑各的，内存只看得见自己那半：
 * - 助手：agent_sessions.status = 'running' 且 30 分钟内动过（崩了没收尾的那种会一直挂 running）；
 * - 生成：artifacts.status = 'running' 且两小时内下的单（库里有十几条早就卡死的 running，不能算）。
 */

import { artifacts, db, films, groups, nodes, users, type Scope } from '../db/index.ts'
import type { Film } from './types.ts'
import { screenplaySessions } from './screenplay.ts'
import { failDetail, failMoney, readFailure } from './failure.ts'
import { directorSessions } from './director-mode.ts'

const MIN = 60_000

/*
 * 失败归因（10-13 用户：「明细里对失败的东西要交代下，以后好定位问题」）。
 * 判据和措辞一律用 failure.ts 的 readFailure —— 画布卡上那条失败条用的同一份，两边说法才对得上。
 * 列表 title 里用短标签（审核 / 超时 / 上游忙…），详情里用 readFailure 的 head（细到「提示词未通过审核」「渠道暂无线路」）。
 */
const FAIL_SHORT: Record<string, string> = { moderation: '审核', oversize: '超限', unsupported: '设置不支持', gone: '模型 / 渠道不可用', quota: '上游额度', ours: '本站中断', gateway: '网关异常', unknown: '其他' }
const failShort = (error: string | null) => {
  const r = readFailure(error)
  return r.cat === 'busy' ? (r.reason === 'timeout' ? '超时' : '上游忙') : (FAIL_SHORT[r.cat] ?? '其他')
}
const KIND_CN: Record<string, string> = { image: '图片', video: '视频', audio: '音频' }
const AGENT_LIVE_MS = 30 * MIN
const GEN_LIVE_MS = 120 * MIN

/*
 * 助手失败（10-14 用户：失败要能点开看「图片 / 视频 / agent 各失败多少」）。
 * 库里没有单独的失败表；标记是 server.ts 的 storedAssistant —— 它**只在一轮跑挂时**调，落一条 assistant 消息，
 * items 是把那句报错包成「［系统］…」的 user 项（被人打断的那条是 tool 角色、正文为空，分得开）。
 * 线上 10-14 数过：全站 79 条、近 7 天 8 条，原文就是界面上那几句报错。
 */
const AGENT_FAIL_ITEMS = '[{"role":"user","content":[{"type":"input_text","text":"［系统］%'
const agentFailShort = (text: string) => /连续超时|已经替你等了/.test(text) ? '线路超时'
  : /连不上/.test(text) ? '连不上模型' : /不通/.test(text) ? '模型服务不通' : /线路切换/.test(text) ? '线路切换未恢复'
  : /余额不足/.test(text) ? '余额不足' : /暂时没有完成/.test(text) ? '执行出错' : '其他'

export type AdminFilmStatus = 'all' | 'running' | 'today' | 'stale'
/* spend7 是 10-14 之前的写法（那时这一栏是近 7 天消耗），老链接带着它来照样认成 spend */
export type AdminFilmSort = 'activity' | 'created' | 'name' | 'spend' | 'spend7' | 'nodes' | 'failed'
export type AdminFailKind = 'image' | 'video' | 'audio' | 'agent'

export interface AdminFilmQuery {
  q?: string
  owner?: string
  /** 成员分组 id（10-13：成员页的分组在工程页继承，按片主所在的组筛） */
  group?: string
  status?: AdminFilmStatus
  sort?: AdminFilmSort
  dir?: 'asc' | 'desc'
  page?: number
  size?: number
}

export interface AdminFilmRow {
  id: string
  title: string
  logline: string
  ownerSub: string | null
  owner: { sub: string; name: string; account?: string } | null
  /** 片主所在的分组 id（一个人可以在几个组里） */
  groups: string[]
  cover: string | null
  canvases: number
  nodes: number
  /** 这部片一共消耗的点数（10-14 起不再只算近 7 天）：素材生成（不含退款）+ 助手 */
  spend: { total: number; gen: number; agent: number }
  running: { agents: number; gens: number }
  /**
   * 健康：近 7 天下的生成单、失败几单（failed7 只算生成），助手跑挂几次（agentFailed7）；
   * kinds 按图片 / 视频 / 音频 / 助手分开，各带前三个原因 —— 列表那格点开的浮窗用它
   */
  health: {
    tasks7: number; failed7: number; agentFailed7: number; top: { t: string; n: number }[]
    kinds: Partial<Record<AdminFailKind, { n: number; top: { t: string; n: number }[] }>>
  }
  lastActivityAt: number
  lastActivityKind: string
  createdAt: number
}

const countBy = (sql: string, ...args: unknown[]) => new Map(
  (db.prepare(sql).all(...(args as never[])) as { id: string; n: number }[]).map((r) => [r.id, Number(r.n) || 0]),
)

/** name 是显示名（昵称优先，users.get 换算的）；account 是 PopX 账号名，后台 title 里给（10-13） */
function nameOf(sub: string | null | undefined): { sub: string; name: string; account?: string } | null {
  if (!sub) return null
  const u = users.get(sub)
  return u ? { sub: u.sub, name: u.name || u.username || u.sub.slice(0, 8), account: u.accountName || u.username } : { sub, name: sub.slice(0, 8) }
}

/** 本地时间今天零点（「今天活跃」那一档） */
function todayStart(now: number) {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function adminFilmList(scope: Scope, query: AdminFilmQuery, cover: (f: Film) => string | null, now = Date.now()) {
  const all = films.list(scope)
  const nodeN = countBy('SELECT filmId AS id, COUNT(*) AS n FROM nodes GROUP BY filmId')
  const canvasN = countBy('SELECT filmId AS id, COUNT(*) AS n FROM canvases GROUP BY filmId')
  const since = now - 7 * 24 * 60 * MIN
  /* 消耗是整部片一共花的（10-14 用户：「7 天消耗改为当前工程消耗点数，素材 + agent」），口径同详情栏的「累计消耗」 */
  const genSpend = countBy('SELECT filmId AS id, SUM(points) AS n FROM artifacts WHERE filmId IS NOT NULL AND refunded = 0 GROUP BY filmId')
  const llmSpend = countBy(`SELECT a.filmId AS id, SUM(s.points) AS n FROM llm_spend s JOIN llm_attribution a ON a.spendId = s.id
    WHERE a.filmId IS NOT NULL GROUP BY a.filmId`)
  const agentsLive = countBy("SELECT filmId AS id, COUNT(*) AS n FROM agent_sessions WHERE status = 'running' AND updatedAt >= ? AND filmId IS NOT NULL GROUP BY filmId", now - AGENT_LIVE_MS)
  const gensLive = countBy("SELECT filmId AS id, COUNT(*) AS n FROM artifacts WHERE status = 'running' AND createdAt >= ? AND filmId IS NOT NULL GROUP BY filmId", now - GEN_LIVE_MS)
  const tasks7 = countBy("SELECT filmId AS id, COUNT(*) AS n FROM artifacts WHERE filmId IS NOT NULL AND createdAt >= ? AND kind IN ('image','video','audio') GROUP BY filmId", since)
  /* 每部片近 7 天的失败，按类型 × 原因（短标签）计：生成单 + 助手跑挂的那几轮 */
  const failBy = new Map<string, Map<AdminFailKind, Map<string, number>>>()
  const bump = (id: string, kind: AdminFailKind, t: string) => {
    const k = failBy.get(id) ?? failBy.set(id, new Map()).get(id)!
    const m = k.get(kind) ?? k.set(kind, new Map()).get(kind)!
    m.set(t, (m.get(t) ?? 0) + 1)
  }
  for (const r of db.prepare("SELECT filmId AS id, kind, error FROM artifacts WHERE filmId IS NOT NULL AND createdAt >= ? AND kind IN ('image','video','audio') AND status = 'failed'").all(since) as { id: string; kind: AdminFailKind; error: string | null }[]) {
    bump(r.id, r.kind, failShort(r.error))
  }
  for (const r of db.prepare("SELECT filmId AS id, text FROM agent_messages WHERE filmId IS NOT NULL AND role = 'assistant' AND createdAt >= ? AND items LIKE ?").all(since, AGENT_FAIL_ITEMS) as { id: string; text: string }[]) {
    bump(r.id, 'agent', agentFailShort(r.text))
  }
  const top3 = (m: Map<string, number>) => [...m].map(([t, n]) => ({ t, n })).sort((a, b) => b.n - a.n).slice(0, 3)
  const sum = (m?: Map<string, number>) => [...(m ?? new Map<string, number>()).values()].reduce((a, n) => a + n, 0)
  const healthOf = (id: string): AdminFilmRow['health'] => {
    const by = failBy.get(id) ?? new Map<AdminFailKind, Map<string, number>>()
    const kinds: AdminFilmRow['health']['kinds'] = {}
    for (const [k, m] of by) kinds[k] = { n: sum(m), top: top3(m) }
    const gen = new Map<string, number>()
    for (const k of ['image', 'video', 'audio'] as const) for (const [t, n] of by.get(k) ?? []) gen.set(t, (gen.get(t) ?? 0) + n)
    return { tasks7: tasks7.get(id) ?? 0, failed7: sum(gen), agentFailed7: sum(by.get('agent')), top: top3(gen), kinds }
  }

  const gm = groups.memberMap()
  const groupsOfSub = new Map<string, string[]>()
  for (const [gid, subs] of Object.entries(gm)) for (const sub of subs) (groupsOfSub.get(sub) ?? groupsOfSub.set(sub, []).get(sub)!).push(gid)
  const owners = new Map<string, { sub: string; name: string; account?: string } | null>()
  const ownerOf = (sub: string | null) => {
    const k = sub ?? ''
    if (!owners.has(k)) owners.set(k, nameOf(sub))
    return owners.get(k)!
  }
  let rows: (AdminFilmRow & { _film: Film })[] = all.map((f) => ({
    _film: f,
    id: f.id, title: f.title, logline: f.logline, ownerSub: f.ownerSub, owner: ownerOf(f.ownerSub), groups: groupsOfSub.get(f.ownerSub ?? '') ?? [], cover: null,
    canvases: canvasN.get(f.id) ?? 0, nodes: nodeN.get(f.id) ?? 0,
    spend: {
      total: Math.round(((genSpend.get(f.id) ?? 0) + (llmSpend.get(f.id) ?? 0)) * 10) / 10,
      gen: Math.round((genSpend.get(f.id) ?? 0) * 10) / 10,
      agent: Math.round((llmSpend.get(f.id) ?? 0) * 10) / 10,
    },
    running: { agents: agentsLive.get(f.id) ?? 0, gens: gensLive.get(f.id) ?? 0 },
    health: healthOf(f.id),
    lastActivityAt: f.lastActivityAt || f.updatedAt || f.createdAt,
    lastActivityKind: f.lastActivityKind || '',
    createdAt: f.createdAt,
  }))

  /* 范围内有片的组才上芯片；数是「其余筛选都套上、只差分组这一项」时的片数（分面计数，状态芯片同理） */
  const present = new Set(rows.flatMap((r) => r.groups))
  const q = (query.q ?? '').trim().toLowerCase()
  if (q) rows = rows.filter((r) => r.title.toLowerCase().includes(q) || r.id.startsWith(q) || (r.owner?.name ?? '').toLowerCase().includes(q))
  if (query.owner) rows = rows.filter((r) => r.ownerSub === query.owner)

  const t0 = todayStart(now)
  const live = (r: AdminFilmRow) => r.running.agents + r.running.gens > 0
  const status = query.status ?? 'all'
  const byStatus = (list: typeof rows) => status === 'running' ? list.filter(live)
    : status === 'today' ? list.filter((r) => r.lastActivityAt >= t0)
    : status === 'stale' ? list.filter((r) => r.lastActivityAt < now - 7 * 24 * 60 * MIN) : list
  const statusRows = byStatus(rows)
  const groupChips = groups.list().filter((g) => present.has(g.id) || g.id === query.group)
    .map((g) => ({ id: g.id, name: g.name, color: g.color, n: statusRows.filter((r) => r.groups.includes(g.id)).length }))
  const groupAll = statusRows.length
  if (query.group) rows = rows.filter((r) => r.groups.includes(query.group!))
  const counts = {
    all: rows.length,
    running: rows.filter(live).length,
    today: rows.filter((r) => r.lastActivityAt >= t0).length,
    stale: rows.filter((r) => r.lastActivityAt < now - 7 * 24 * 60 * MIN).length,
  }
  rows = byStatus(rows)

  const sort = query.sort ?? 'activity'
  const key: Record<AdminFilmSort, (r: AdminFilmRow) => number | string> = {
    activity: (r) => r.lastActivityAt, created: (r) => r.createdAt, name: (r) => r.title,
    spend: (r) => r.spend.total, spend7: (r) => r.spend.total, nodes: (r) => r.nodes,
    failed: (r) => r.health.failed7 + r.health.agentFailed7,
  }
  const k = key[sort] ?? key.activity
  const sign = (query.dir ?? (sort === 'name' ? 'asc' : 'desc')) === 'asc' ? 1 : -1
  rows.sort((a, b) => {
    const x = k(a), y = k(b)
    const c = typeof x === 'string' ? x.localeCompare(String(y), 'zh') : (x as number) - (y as number)
    return c * sign || b.lastActivityAt - a.lastActivityAt
  })

  const size = Math.min(100, Math.max(10, Number(query.size) || 50))
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const page = Math.min(pages, Math.max(1, Number(query.page) || 1))
  const items = rows.slice((page - 1) * size, page * size).map(({ _film, ...r }) => ({ ...r, cover: cover(_film) }))
  return { total: rows.length, page, pages, size, counts, groups: groupChips, groupAll, items, now }
}

/** 会话属于哪一类：剧本创作 / 导演分镜 / 自由创作 */
function modeOf(sessionId: string): 'screenplay' | 'director' | 'omni' {
  if (screenplaySessions.get(sessionId)) return 'screenplay'
  return directorSessions.get(sessionId) ? 'director' : 'omni'
}

export function adminFilmDetail(film: Film, now = Date.now()) {
  const canvases = (db.prepare(`SELECT c.id, c.name, (SELECT COUNT(*) FROM nodes n WHERE n.canvasId = c.id) AS nodes
    FROM canvases c WHERE c.filmId = ? ORDER BY c.sortOrder, c.createdAt`).all(film.id) as { id: string; name: string; nodes: number }[])
  const sessions = (db.prepare(`SELECT id, title, status, rounds, points, updatedAt, createdAt FROM agent_sessions
    WHERE filmId = ? ORDER BY updatedAt DESC LIMIT 10`).all(film.id) as { id: string; title: string; status: string; rounds: number; points: number; updatedAt: number; createdAt: number }[])
    .map((s) => ({ ...s, mode: modeOf(s.id), live: s.status === 'running' && s.updatedAt >= now - AGENT_LIVE_MS }))
  const liveAgents = (db.prepare(`SELECT id, title, updatedAt, createdAt FROM agent_sessions
    WHERE filmId = ? AND status = 'running' AND updatedAt >= ? ORDER BY updatedAt DESC`).all(film.id, now - AGENT_LIVE_MS) as { id: string; title: string; updatedAt: number; createdAt: number }[])
    .map((s) => ({ ...s, mode: modeOf(s.id) }))
  const liveGens = (db.prepare(`SELECT id, nodeId, kind, model, createdAt FROM artifacts
    WHERE filmId = ? AND status = 'running' AND createdAt >= ? ORDER BY createdAt DESC`).all(film.id, now - GEN_LIVE_MS) as { id: string; nodeId: string | null; kind: string; model: string; createdAt: number }[])
    .map((a) => ({ ...a, node: a.nodeId ? (nodes.get(a.nodeId)?.name ?? '') : '' }))

  // 最近活动：生成记录、助手会话、画布改动（按 10 分钟一段合并），合起来取最新 20 条
  const events: { at: number; kind: string; text: string }[] = []
  for (const a of db.prepare(`SELECT kind, status, model, points, nodeId, error, createdAt, updatedAt FROM artifacts
    WHERE filmId = ? ORDER BY updatedAt DESC LIMIT 20`).all(film.id) as { kind: string; status: string; model: string; points: number; nodeId: string | null; error: string | null; createdAt: number; updatedAt: number }[]) {
    const what = a.kind === 'video' ? '视频' : a.kind === 'audio' ? '音频' : '图片'
    const node = a.nodeId ? nodes.get(a.nodeId)?.name : ''
    const state = a.status === 'completed' ? '出' + what : a.status === 'failed' ? what + '失败（' + readFailure(a.error).head + '）' : what + '生成中'
    events.push({ at: a.updatedAt || a.createdAt, kind: a.kind, text: state + (node ? ' · ' + node : '') + (a.points ? ' · ' + a.points + ' 点' : '') })
  }
  for (const s of sessions) {
    events.push({ at: s.updatedAt, kind: 'agent', text: (s.mode === 'screenplay' ? '剧本创作' : s.mode === 'director' ? '导演分镜' : '助手对话') + ' · ' + (s.title || '未命名对话') + ' · ' + s.rounds + ' 轮' })
  }
  const edits = db.prepare('SELECT updatedAt FROM nodes WHERE filmId = ? ORDER BY updatedAt DESC LIMIT 300').all(film.id) as { updatedAt: number }[]
  let bucket: { at: number; n: number } | null = null
  const flush = () => { if (bucket) events.push({ at: bucket.at, kind: 'canvas', text: '改画布 · ' + bucket.n + ' 张卡' }) }
  for (const e of edits) {
    if (bucket && bucket.at - e.updatedAt <= 10 * MIN) { bucket.n++; continue }
    flush()
    bucket = { at: e.updatedAt, n: 1 }
  }
  flush()
  events.sort((a, b) => b.at - a.at)

  const gen = artifacts.spend(film.id)
  const llmTotal = Number((db.prepare('SELECT COALESCE(SUM(s.points),0) AS n FROM llm_spend s JOIN llm_attribution a ON a.spendId = s.id WHERE a.filmId = ?').get(film.id) as { n: number }).n)
  const since = now - 7 * 24 * 60 * MIN
  const gen7 = db.prepare(`SELECT COALESCE(SUM(CASE WHEN refunded = 1 THEN 0 ELSE points END),0) AS points,
    COALESCE(SUM(CASE WHEN kind='image' AND status='completed' THEN 1 ELSE 0 END),0) AS images,
    COALESCE(SUM(CASE WHEN kind='video' AND status='completed' THEN 1 ELSE 0 END),0) AS videos
    FROM artifacts WHERE filmId = ? AND createdAt >= ?`).get(film.id, since) as { points: number; images: number; videos: number }
  const llm7 = Number((db.prepare('SELECT COALESCE(SUM(s.points),0) AS n FROM llm_spend s JOIN llm_attribution a ON a.spendId = s.id WHERE a.filmId = ? AND s.createdAt >= ?').get(film.id, since) as { n: number }).n)
  /* 进度 / 健康 / 每条视频均价（10-13 工程页管作品）。均价只算完成的视频单，退了点的不算 */
  const types: Record<string, number> = {}
  for (const r of db.prepare('SELECT type, COUNT(*) AS n FROM nodes WHERE filmId = ? GROUP BY type').all(film.id) as { type: string; n: number }[]) types[r.type] = Number(r.n)
  const videoDone = Number((db.prepare("SELECT COUNT(DISTINCT n.id) AS n FROM nodes n JOIN artifacts a ON a.nodeId = n.id AND a.kind = 'video' AND a.status = 'completed' WHERE n.filmId = ? AND n.type = 'video'").get(film.id) as { n: number }).n)
  const h7 = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(status = 'failed'),0) AS f FROM artifacts WHERE filmId = ? AND createdAt >= ? AND kind IN ('image','video','audio')").get(film.id, since) as { n: number; f: number }
  const failRows = db.prepare("SELECT id, kind, error FROM artifacts WHERE filmId = ? AND createdAt >= ? AND kind IN ('image','video','audio') AND status = 'failed'").all(film.id, since) as { id: string; kind: string; error: string | null }[]
  const byReason = new Map<string, { kind: string; head: string; cat: string; n: number }>()
  for (const r of failRows) {
    const f = readFailure(r.error), k = r.kind + '|' + f.head
    const cur = byReason.get(k) ?? byReason.set(k, { kind: KIND_CN[r.kind] ?? r.kind, head: f.head, cat: failShort(r.error), n: 0 }).get(k)!
    cur.n++
  }
  /* 助手跑挂的那几轮（标记见文件头 AGENT_FAIL_ITEMS），和生成失败排在同一张原因表里 */
  const agentFails = db.prepare("SELECT text FROM agent_messages WHERE filmId = ? AND role = 'assistant' AND createdAt >= ? AND items LIKE ?").all(film.id, since, AGENT_FAIL_ITEMS) as { text: string }[]
  for (const r of agentFails) {
    const head = agentFailShort(r.text), k = 'agent|' + head
    const cur = byReason.get(k) ?? byReason.set(k, { kind: '助手', head, cat: head, n: 0 }).get(k)!
    cur.n++
  }
  /* 最近 10 条失败（不限 7 天），detail 是 failDetail 那份「给 AI 看的」整块：原文、模型、模式、参数、计费、jobId */
  const recentFails = (db.prepare("SELECT id FROM artifacts WHERE filmId = ? AND kind IN ('image','video','audio') AND status = 'failed' ORDER BY COALESCE(updatedAt, createdAt) DESC LIMIT 10").all(film.id) as { id: string }[])
    .map((r) => artifacts.get(r.id)).filter((a) => !!a).map((a) => {
      const f = readFailure(a!.error)
      return { at: a!.updatedAt || a!.createdAt, kind: KIND_CN[a!.kind] ?? a!.kind, node: a!.nodeId ? (nodes.get(a!.nodeId)?.name ?? '') : '', model: a!.model,
        head: f.head, why: f.why, next: f.next, money: failMoney(a!), detail: failDetail(a!, f) }
    })
  const vAvg = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(points),0) AS p FROM artifacts WHERE filmId = ? AND kind = 'video' AND status = 'completed' AND refunded = 0").get(film.id) as { n: number; p: number }

  return {
    id: film.id, title: film.title, logline: film.logline, owner: nameOf(film.ownerSub), createdAt: film.createdAt,
    groups: film.ownerSub ? groups.groupsOf(film.ownerSub).map((id) => groups.get(id)).filter((g) => !!g).map((g) => ({ id: g!.id, name: g!.name, color: g!.color })) : [],
    lastActivityAt: film.lastActivityAt || film.updatedAt || film.createdAt, lastActivityKind: film.lastActivityKind || '',
    canvases, nodes: canvases.reduce((n, c) => n + c.nodes, 0),
    running: { agents: liveAgents, gens: liveGens },
    progress: { videoDone, video: types.video ?? 0, types },
    health: { tasks7: Number(h7.n), failed7: Number(h7.f), agentFailed7: agentFails.length },
    failures: { reasons: [...byReason.values()].sort((a, b) => b.n - a.n), recent: recentFails },
    videoAvgPoints: Number(vAvg.n) ? Math.round(Number(vAvg.p) / Number(vAvg.n) * 10) / 10 : null,
    events: events.slice(0, 20), sessions,
    spend: {
      total: { points: Math.round((gen.points + llmTotal) * 10) / 10, gen: gen.points, agent: Math.round(llmTotal * 10) / 10, images: gen.images, videos: gen.videos },
      d7: { points: Math.round((gen7.points + llm7) * 10) / 10, gen: gen7.points, agent: Math.round(llm7 * 10) / 10, images: gen7.images, videos: gen7.videos },
    },
    now,
  }
}

