/**
 * TV Show 详情页「查看制作过程」。
 *
 * 点开是一张**只读画布**，看的是**投稿那一刻的快照**，不是作者的活项目 —— 作者接着改、改私有、删掉，这张都不跟着变。
 * 我们的快照存在 `shares.snapshot` 里，而只读画布（分享链接那一套：`film_access` 公开 + 前端 share-view）认的是一部**片子**。
 * 照着快照现做一套画布接口要把 `GET /api/films/:id` 那一大包（产物、分镜、资产、尺寸）重写一遍，所以反过来：
 * **第一次有人点「查看制作过程」时，用 `restoreSnapshot` 把快照摊成一部真片子**，设成公开，以后都开它。
 *
 * - 摊在**系统账号**「TV Show 预览」名下，不在作者名下：在作者名下会出现在他自己的项目列表里，要藏就得动片子列表的查询。
 *   代价是后台成员页 / 工程页多一个带备注的系统号。这个号 PopX 上不存在，登录不进来。
 * - 不重拷文件：`restoreSnapshot` 的产物行直接指 `shares/<id>/…`（所有登录用户都能读）。
 * - 「复制项目」走 TV Show 那条复制（`server.ts` 的 copy 路由里先认预览工程）：计数 +1、副本同样指 shares/，不按普通公开片整份重拷。
 * - 只读页顶栏写「这是 <谁> 分享的画布」：预览工程报的是**作品的作者**，不是系统号（`previewOwner`）。
 *
 * 表照 `film-access.ts` 的写法模块自己建，建表幂等、不进迁移。
 */
import { db, films, shares, userRemarks, users } from '../db/index.ts'
import type { Film, Share } from './types.ts'
import { filmAccess } from './film-access.ts'
import { restoreSnapshot } from '../share.ts'

db.exec('CREATE TABLE IF NOT EXISTS share_previews(shareId TEXT PRIMARY KEY, filmId TEXT NOT NULL, createdAt INTEGER NOT NULL)')
db.exec('CREATE INDEX IF NOT EXISTS idx_share_previews_film ON share_previews(filmId)')

/** 系统账号。不是 PopX 那种 24 位十六进制 id，所以永远撞不上真用户 */
export const PREVIEW_SUB = 'tvshow-preview'

/**
 * 不能登录的账号：这个预览系统号，和运维脚本建的虚拟作者（用户名 virtual_<8 位>）。
 * 后台权限页不列它们（10-21 用户：「这种账号不用显示在里面吧」）—— 发权限、设认证、设隐藏对登不进来的号都没意义
 */
export const cannotLogin = (u: { sub: string; username?: string | null }): boolean =>
  u.sub === PREVIEW_SUB || Boolean(u.username?.startsWith('virtual_'))

function systemUser() {
  if (users.get(PREVIEW_SUB)) return
  // ownerUsername 传空串：落成 member，升不成所有者
  users.upsert({ sub: PREVIEW_SUB, username: 'tvshow_preview', name: 'TV Show 预览', picture: '' }, '')
  userRemarks.set(PREVIEW_SUB, '系统账号：TV Show「查看制作过程」的只读快照都在它名下，别删别改，不能登录')
}

/** 这部片是不是某条作品的预览工程；是就回那条作品的 id */
export function previewShareOf(filmId: string): string | null {
  const r = db.prepare('SELECT shareId FROM share_previews WHERE filmId = ?').get(filmId) as { shareId: string } | undefined
  return r?.shareId ?? null
}

/** 预览工程的「作者」：报作品作者，不报系统号。作者是所有者（ownerSub 为空）时由调用方兜底 */
export function previewOwner(filmId: string): { sub: string | null; name: string } | null {
  const id = previewShareOf(filmId)
  const share = id ? shares.get(id) : null
  if (!share) return null
  const u = share.ownerSub ? users.get(share.ownerSub) : users.owner()
  return { sub: share.ownerSub, name: u ? u.name || u.username || u.sub.slice(0, 8) : '作者' }
}

/**
 * 这条作品的预览工程，没有就现摊一部。
 *
 * `restoreSnapshot` 是同步的（一个事务），所以同一进程里两个人同时点不会摊出两部。
 * 热交接那几秒新老两个进程可能各摊一部 —— 后到的那部 INSERT 撞主键，删掉自己用先到的。
 */
export function ensurePreview(share: Share): Film {
  const have = db.prepare('SELECT filmId FROM share_previews WHERE shareId = ?').get(share.id) as { filmId: string } | undefined
  const old = have ? films.get(have.filmId) : null
  if (old && !old.deletedAt) return old
  if (have) db.prepare('DELETE FROM share_previews WHERE shareId = ?').run(share.id)

  const snap = shares.snapshotOf(share.id)
  if (!share.template || !snap) throw new Error('作者没有公开这个作品的画布')
  systemUser()
  const film = restoreSnapshot(snap, PREVIEW_SUB, undefined, { title: share.title })
  if (share.cover) films.update(film.id, { cover: share.cover })
  filmAccess.set(film.id, 'public', PREVIEW_SUB)
  const ins = db.prepare('INSERT INTO share_previews (shareId, filmId, createdAt) VALUES (?,?,?) ON CONFLICT(shareId) DO NOTHING')
    .run(share.id, film.id, Date.now())
  if (Number(ins.changes) === 0) {
    films.purge(film.id)
    const winner = db.prepare('SELECT filmId FROM share_previews WHERE shareId = ?').get(share.id) as { filmId: string }
    return films.get(winner.filmId)!
  }
  console.log(`[share] 《${share.title}》(${share.id}) 摊出预览工程 ${film.id}`)
  return films.get(film.id)!
}
