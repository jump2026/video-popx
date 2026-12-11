/**
 * 「偏好」：一个人新开对话时默认用哪位助手、哪个图片 / 视频模型（含清晰度）、自不自动生成。
 *
 * 2026-10-09 用户要的。起因是有一次：剧本交给自由创作，那一下的话是自动发出去的，
 * 他来不及点名模型，于是按片子的默认（H3）开工。
 * 这是我们自己加的。
 *
 * **优先级最低**：用户这一句点名的 > 之前说过的 > 偏好 > 片子的默认。偏好只在**开新对话那一刻**定一次
 * （拍一份快照挂在会话上，`sessionPrefs`），之后改偏好不影响已经开着的对话 —— 做到一半换模型只认他在对话里说的。
 *
 * 两张表都是新表、只增不改，不碰已有的表和 user_version。
 */
import { db } from '../db/index.ts'
import { normalizeLocale, type SupportedLocale } from '../i18n/locale.ts'

db.exec(`CREATE TABLE IF NOT EXISTS user_prefs (
  sub TEXT PRIMARY KEY,
  prefs TEXT NOT NULL,
  updatedAt INTEGER NOT NULL
)`)
/* 开会话那一刻的快照。只存模型那几格：助手和自动生成在建会话时已经落到 agent_sessions 上了 */
db.exec(`CREATE TABLE IF NOT EXISTS agent_session_prefs (
  sessionId TEXT PRIMARY KEY,
  prefs TEXT NOT NULL,
  createdAt INTEGER NOT NULL
)`)

export interface UserPrefs {
  /** 助手 id（agentList 里的 id）。空 = 清单第一位 */
  agent: string
  /** 图片模型 id。空 = 跟片子的默认 */
  image: string
  /** 视频模型 id。空 = 跟片子的默认 */
  video: string
  /** 视频清晰度（这个视频模型报的档之一）。空 = 跟片子 */
  resolution: string
  /** 新对话自动生成图片 / 视频。默认开（2026-08-14 用户定的默认值） */
  auto: boolean
  /**
   * Agent 自主程度（2026-10-14）。**跟上面几格不一样：它是全局的，改了所有对话立刻都按它**，不拍快照。
   * 自主程度放在全局设置里，输入框那边没有单独的档。
   * 原来我们把它做成「只管这一条对话」，9-28 头部那颗设置撤了以后就再也调不到 —— 近 7 天 91 条对话 90 条停在平衡。
   * 空 = 没设过，退回会话自己记的那档（老会话、第一次发送那张确认窗落过的值）。
   */
  autonomy: '' | 'high' | 'balanced' | 'low'
  /**
   * 界面语言（2026-11-20 i18n）。空 = 未选择，按 Accept-Language 协商。
   * 这是账号级偏好，跨设备生效。浏览器单独选择时只写 Cookie，不写这里。
   */
  locale: SupportedLocale | ''
}

export const EMPTY_PREFS: UserPrefs = { agent: '', image: '', video: '', resolution: '', auto: true, autonomy: '', locale: '' }

export const AUTONOMY_LEVELS = ['high', 'balanced', 'low'] as const

const parse = (raw: unknown): UserPrefs => {
  let o: Partial<UserPrefs> = {}
  try {
    const decoded: unknown = JSON.parse(String(raw ?? '{}'))
    if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) o = decoded as Partial<UserPrefs>
  } catch { /* 坏了就当没配 */ }
  return {
    agent: typeof o.agent === 'string' ? o.agent : '',
    image: typeof o.image === 'string' ? o.image : '',
    video: typeof o.video === 'string' ? o.video : '',
    resolution: typeof o.resolution === 'string' ? o.resolution : '',
    auto: o.auto !== false,
    autonomy: (AUTONOMY_LEVELS as readonly string[]).includes(String(o.autonomy)) ? o.autonomy as UserPrefs['autonomy'] : '',
    locale: typeof o.locale === 'string' ? normalizeLocale(o.locale) ?? '' : '',
  }
}

export const userPrefs = {
  get(sub: string): UserPrefs {
    const r = db.prepare('SELECT prefs FROM user_prefs WHERE sub = ?').get(sub) as { prefs: string } | undefined
    return r ? parse(r.prefs) : { ...EMPTY_PREFS }
  },
  /** Merge at write time, after any awaited validation; omitted fields survive. */
  set(sub: string, p: Partial<UserPrefs>): UserPrefs {
    // Merge inside SQLite, not a read/modify/write in JS: two application
    // processes updating different fields must not overwrite one another.
    const normalized = parse(JSON.stringify(p))
    const patch = Object.fromEntries(Object.keys(EMPTY_PREFS)
      .filter(key => Object.hasOwn(p, key) && p[key as keyof UserPrefs] !== undefined)
      .map(key => [key, normalized[key as keyof UserPrefs]]))
    const inserted = { ...EMPTY_PREFS, ...patch }
    const row = db.prepare(`INSERT INTO user_prefs (sub, prefs, updatedAt) VALUES (?, ?, ?)
      ON CONFLICT(sub) DO UPDATE SET prefs = json_patch(
        CASE WHEN json_valid(user_prefs.prefs) THEN
          CASE WHEN json_type(user_prefs.prefs) = 'object' THEN user_prefs.prefs ELSE '{}' END
          ELSE '{}' END, ?), updatedAt = excluded.updatedAt
      RETURNING prefs`)
      .get(sub, JSON.stringify(inserted), Date.now(), JSON.stringify(patch)) as { prefs: string }
    return parse(row.prefs)
  },
}

/** 会话上那份模型快照（没有 = 开会话时他没设模型偏好，或者是这个功能之前的老会话） */
export type SessionPrefs = Pick<UserPrefs, 'image' | 'video' | 'resolution'>

export const sessionPrefs = {
  /** 三格都空就不存：没偏好的会话和老会话一个样 */
  snapshot(sessionId: string, p: UserPrefs): void {
    const s: SessionPrefs = { image: p.image, video: p.video, resolution: p.video ? p.resolution : '' }
    if (!s.image && !s.video) return
    db.prepare('INSERT OR REPLACE INTO agent_session_prefs (sessionId, prefs, createdAt) VALUES (?, ?, ?)')
      .run(sessionId, JSON.stringify(s), Date.now())
  },
  get(sessionId: string): SessionPrefs | null {
    const r = db.prepare('SELECT prefs FROM agent_session_prefs WHERE sessionId = ?').get(sessionId) as { prefs: string } | undefined
    if (!r) return null
    const p = parse(r.prefs)
    return { image: p.image, video: p.video, resolution: p.resolution }
  },
}
