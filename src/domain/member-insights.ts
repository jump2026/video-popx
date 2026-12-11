/**
 * 成员页「管人」那几格（2026-10-13 用户拍板：成员页管人、工程页管作品）。
 * 一次把全站算好、按人取，别在名单渲染里每人各查几次库。
 *
 * - 接入：新方式是连进来的 AI（agent_grants，一个 AI 一条授权）；旧的令牌（tokens）10-12 起藏成旧方式，只作后备显示。
 * - 最后活动：他的片最后一次被动（films.lastActivityAt）、最后一次下生成单、最后一次助手调用，取最晚的。
 * - 近 7 天活跃天数：按北京时间的自然日，有生成或助手调用的那天算一天。
 * - 近 7 天生成：下了几单、失败几单（提醒里「失败多」用）。
 */
import { db, users } from '../db/index.ts'

export interface MemberInsight {
  access: { grants: number; client: string; lastUsedAt: number | null }
  activeAt: number | null
  days7: number
  tasks7: number
  failed7: number
}

const DAY = 86_400_000
/** 北京时间的自然日序号 */
const DAY_SQL = '((createdAt + 28800000) / 86400000)'

export function memberInsights(now = Date.now()): Map<string, MemberInsight> {
  const out = new Map<string, MemberInsight>()
  const row = (sub: string) => out.get(sub) ?? out.set(sub, { access: { grants: 0, client: '', lastUsedAt: null }, activeAt: null, days7: 0, tasks7: 0, failed7: 0 }).get(sub)!
  const later = (a: number | null, b: number | null | undefined) => (b && (!a || b > a) ? b : a)

  /* 接入：没撤的授权，按最近一次用到的排，第一条的 client 当名字 */
  for (const g of db.prepare('SELECT sub,client,createdAt,lastUsedAt FROM agent_grants WHERE revokedAt IS NULL ORDER BY COALESCE(lastUsedAt,createdAt) DESC').all() as { sub: string; client: string; createdAt: number; lastUsedAt: number | null }[]) {
    const a = row(g.sub).access
    if (!a.grants) a.client = g.client
    a.grants++
    a.lastUsedAt = later(a.lastUsedAt, g.lastUsedAt)
  }

  const owner = users.owner()?.sub ?? ''
  for (const r of db.prepare('SELECT ownerSub sub,MAX(lastActivityAt) t FROM films WHERE deletedAt = 0 GROUP BY ownerSub').all() as { sub: string | null; t: number }[]) {
    const sub = r.sub ?? owner
    if (sub) row(sub).activeAt = later(row(sub).activeAt, Number(r.t) || null)
  }
  for (const r of db.prepare('SELECT userId sub,MAX(createdAt) t FROM artifacts WHERE userId IS NOT NULL GROUP BY userId').all() as { sub: string; t: number }[]) row(r.sub).activeAt = later(row(r.sub).activeAt, Number(r.t))
  for (const r of db.prepare('SELECT sub,MAX(createdAt) t FROM llm_spend WHERE sub IS NOT NULL GROUP BY sub').all() as { sub: string; t: number }[]) row(r.sub).activeAt = later(row(r.sub).activeAt, Number(r.t))

  const since = now - 7 * DAY
  for (const r of db.prepare(`SELECT sub,COUNT(DISTINCT d) n FROM (
      SELECT userId sub,${DAY_SQL} d FROM artifacts WHERE userId IS NOT NULL AND createdAt >= ?
      UNION SELECT sub,${DAY_SQL} d FROM llm_spend WHERE sub IS NOT NULL AND createdAt >= ?) GROUP BY sub`).all(since, since) as { sub: string; n: number }[]) row(r.sub).days7 = Number(r.n)
  for (const r of db.prepare("SELECT userId sub,COUNT(*) n,SUM(status='failed') f FROM artifacts WHERE userId IS NOT NULL AND createdAt >= ? AND kind IN ('image','video','audio') GROUP BY userId").all(since) as { sub: string; n: number; f: number }[]) {
    row(r.sub).tasks7 = Number(r.n); row(r.sub).failed7 = Number(r.f) || 0
  }
  return out
}
