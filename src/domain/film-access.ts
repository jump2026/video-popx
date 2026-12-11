/**
 * 「分享链接」的访问范围（2026-10-15，两档）：
 * 每部片一格 —— private 只有片主（和看得到他的管理员）能开，public 任何**登录的人**拿到链接都能只读打开、能整份复制回自己名下。
 * 链接本身固定（/canvas?film=<id>），不带令牌；收回就是改回 private。默认 private：点开弹窗不会把画布暴露出去。
 *
 * 只开「看」：画布、镜头、产物、媒体文件可读；写一律照旧只有片主（server.ts 的 own() / mine()）。
 * 片主自己的 Agent 工作区文件不跟着公开。
 *
 * 不进 db/index.ts 的迁移：建表幂等、只有这个模块用（同 finance-profit.ts 的 finance_settings）。
 */
import { db, films } from '../db/index.ts'

db.exec('CREATE TABLE IF NOT EXISTS film_access(filmId TEXT PRIMARY KEY,policy TEXT NOT NULL,updatedAt INTEGER NOT NULL,updatedBy TEXT NOT NULL)')

export type AccessPolicy = 'private' | 'public'

export const filmAccess = {
  get(filmId: string): AccessPolicy {
    return (db.prepare('SELECT policy FROM film_access WHERE filmId=?').get(filmId) as { policy?: string } | undefined)?.policy === 'public' ? 'public' : 'private'
  },
  /** 活着、而且开了公开 */
  isPublic(filmId: string | null | undefined): boolean {
    if (!filmId) return false
    const f = films.get(filmId)
    return !!f && !f.deletedAt && filmAccess.get(filmId) === 'public'
  },
  set(filmId: string, policy: AccessPolicy, by: string) {
    db.prepare('INSERT INTO film_access VALUES(?,?,?,?) ON CONFLICT(filmId) DO UPDATE SET policy=excluded.policy,updatedAt=excluded.updatedAt,updatedBy=excluded.updatedBy')
      .run(filmId, policy, Date.now(), by)
    uploadCache.clear()
  },
  /**
   * 上传区的文件（uploads/<上传者>/<文件>）能不能给看分享的人：得是某部**公开的片**里一张卡正指着的。
   * 媒体请求很密（缩略图），结果按路径缓存一分钟；改范围时整个清掉。
   */
  servesUpload(rel: string): boolean {
    const hit = uploadCache.get(rel)
    if (hit && hit.at > Date.now() - 60_000) return hit.ok
    const ok = !!db.prepare(`SELECT 1 FROM nodes n JOIN film_access a ON a.filmId = n.filmId JOIN films f ON f.id = n.filmId
      WHERE a.policy = 'public' AND f.deletedAt = 0 AND json_extract(n.params, '$.path') = ? LIMIT 1`).get(rel)
    uploadCache.set(rel, { ok, at: Date.now() })
    if (uploadCache.size > 5000) uploadCache.clear()
    return ok
  },
}
const uploadCache = new Map<string, { ok: boolean; at: number }>()
