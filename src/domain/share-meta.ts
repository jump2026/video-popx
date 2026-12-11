/**
 * 发布到 TV Show 那张表单上，快照之外的几格（2026-10-15 补的）：
 *   - social   社媒链接：作者在别的平台发过这条作品的链接，审核台看得到；参加活动时必填
 *   - activity 活动 id、track 参赛赛道 id：参加活动时两样都要，而且必须开放模板（「已选择参与活动，必须公开画布」）
 *
 * 活动清单 TV_ACTIVITIES 现在是空的 —— 我们还没办过活动，表单上「活动标签 / 参赛赛道」那一行就整个不出（10-15 用户：没有就隐藏）。
 * 真要办活动，往这张清单里加一条（名字、赛道、规则链接），那一行、联动、校验自己就回来了。
 *
 * 不进 db/index.ts 的迁移：建表幂等、只有这个模块用（同 film-access.ts）。
 */
import { db } from '../db/index.ts'

db.exec(`CREATE TABLE IF NOT EXISTS share_meta(shareId TEXT PRIMARY KEY, social TEXT NOT NULL DEFAULT '',
  activity TEXT NOT NULL DEFAULT '', track TEXT NOT NULL DEFAULT '')`)

export interface TvActivity { id: string; name: string; rulesUrl: string; tracks: { id: string; name: string }[] }
export const TV_ACTIVITIES: TvActivity[] = []

export interface ShareMeta { social: string; activity: string; track: string }
const EMPTY: ShareMeta = { social: '', activity: '', track: '' }

export const shareMeta = {
  get(shareId: string): ShareMeta {
    return (db.prepare('SELECT social, activity, track FROM share_meta WHERE shareId=?').get(shareId) as ShareMeta | undefined) ?? EMPTY
  },
  set(shareId: string, m: ShareMeta) {
    if (!m.social && !m.activity) return
    db.prepare('INSERT INTO share_meta VALUES(?,?,?,?) ON CONFLICT(shareId) DO UPDATE SET social=excluded.social,activity=excluded.activity,track=excluded.track')
      .run(shareId, m.social, m.activity, m.track)
  },
}

/**
 * 表单上那三格的校验，返回存进去的值或一句报错。
 * 社媒链接只认 http(s)；选了活动：赛道要是这个活动的、社媒链接必填、模板必须开。
 */
export function checkShareMeta(b: { social?: unknown; activity?: unknown; track?: unknown }, template: boolean): ShareMeta | { error: string } {
  const social = typeof b.social === 'string' ? b.social.trim() : ''
  if (social && (social.length > 500 || !/^https?:\/\/\S+$/i.test(social))) return { error: '社媒链接要是一条完整的网址（http 或 https 开头）' }
  const activity = typeof b.activity === 'string' ? b.activity : ''
  if (!activity) return { social, activity: '', track: '' }
  const a = TV_ACTIVITIES.find((x) => x.id === activity)
  if (!a) return { error: '这个活动不在了，刷新一下重新选' }
  const track = typeof b.track === 'string' ? b.track : ''
  if (!a.tracks.some((t) => t.id === track)) return { error: '选一个参赛赛道' }
  if (!social) return { error: '参加活动要填社媒链接' }
  if (!template) return { error: '参加活动必须公开画布' }
  return { social, activity, track }
}
