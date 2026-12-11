/**
 * TV Show「精选推荐」（详情页右栏那一列）。
 *
 * 这一列是**运营维护的固定精选**，跟当前看的是哪部无关：
 * 后台手挑 + 手排，不按作品算相似度 —— 审核页那颗「设为精选」和上下移就是这张表的全部入口。
 *
 * 一行一条作品，`rank` 小的在前。表照 `film-access.ts` 的写法模块自己建（幂等，不进迁移）；
 * 作品撤下（shares 那一行删掉）时这里留一行孤儿，读的时候按作品还在不在过滤，不用级联。
 */
import { db } from '../db/index.ts'

db.exec('CREATE TABLE IF NOT EXISTS share_featured(shareId TEXT PRIMARY KEY, rank REAL NOT NULL, createdAt INTEGER NOT NULL, createdBy TEXT NOT NULL)')

export const shareFeatured = {
  /** shareId → 名次（0 起）。墙和详情页一次拿全，在内存里排 */
  ranks(): Map<string, number> {
    const rows = db.prepare('SELECT shareId FROM share_featured ORDER BY rank, createdAt').all() as { shareId: string }[]
    return new Map(rows.map((r, i) => [r.shareId, i]))
  },
  /** 设为精选（排到最后）/ 取消 */
  set(shareId: string, on: boolean, by: string) {
    if (!on) { db.prepare('DELETE FROM share_featured WHERE shareId = ?').run(shareId); return }
    const max = db.prepare('SELECT COALESCE(MAX(rank), 0) AS r FROM share_featured').get() as { r: number }
    db.prepare('INSERT INTO share_featured VALUES (?,?,?,?) ON CONFLICT(shareId) DO NOTHING').run(shareId, max.r + 1, Date.now(), by)
  },
  /** 往前（-1）/ 往后（1）挪一位：跟相邻那条交换名次。到头了就不动 */
  move(shareId: string, dir: -1 | 1) {
    const rows = db.prepare('SELECT shareId, rank FROM share_featured ORDER BY rank, createdAt').all() as { shareId: string; rank: number }[]
    const i = rows.findIndex((r) => r.shareId === shareId)
    const j = i + dir
    if (i < 0 || j < 0 || j >= rows.length) return
    // 名次重排成 1..n 再交换，免得两条名次相等时换了等于没换
    const order = rows.map((r) => r.shareId)
    ;[order[i], order[j]] = [order[j]!, order[i]!]
    const up = db.prepare('UPDATE share_featured SET rank = ? WHERE shareId = ?')
    db.exec('BEGIN')
    try { order.forEach((id, k) => up.run(k + 1, id)); db.exec('COMMIT') } catch (e) { db.exec('ROLLBACK'); throw e }
  },
}
