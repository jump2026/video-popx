import { randomUUID } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { db } from '../db/index.ts'

/*
 * 导演分镜模式的数据那一层。
 * （文件名带 -mode：director.ts 是导演台那一族的，和这个「导演分镜」模式不是一回事。）
 *
 * 三个模式是三个 agent，会话建的时候就定了是哪一个。导演这位多一样东西：**导演角色**。
 *
 *  - 角色 = 一份 Skill，用户自己的也是（「自定义角色」弹窗存的就是 SKILL.md）。
 *  - 每条用户消息都挂着这位角色的 skill part，模型第一轮用 Skill 工具装进来。
 *  - 会话记住开局选的那位，换人 = 开新对话。
 *
 * 七位官方角色的正文放在 director-skills/，启动读一次：每位 = 角色段 + 一段七位共用的公共段
 * （动画那位的公共段多一条「没给画风先问」的例外）。
 * 头像是彩色 3D 卡通，一位一个人设和主色，缩到转轮 90px 也分得开（随包发，见 web/covers.ts）。
 *
 * 两张表都是模块自己 CREATE TABLE IF NOT EXISTS 建的（同 screenplay_sessions）：
 * 不给 agent_sessions / skills 加列，不走迁移。
 */

db.exec(`CREATE TABLE IF NOT EXISTS director_sessions (
  sessionId TEXT PRIMARY KEY REFERENCES agent_sessions(id) ON DELETE CASCADE,
  filmId TEXT NOT NULL,
  roleId TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
)`)

/** 用户自己的导演角色（「自定义角色」弹窗：名字、头像、风格规则 md） */
db.exec(`CREATE TABLE IF NOT EXISTS director_roles (
  id TEXT PRIMARY KEY,
  ownerSub TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  avatar TEXT,
  rules TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
)`)
db.exec('CREATE INDEX IF NOT EXISTS director_roles_owner ON director_roles(ownerSub, updatedAt)')

const SKILL_DIR = new URL('./director-skills/', import.meta.url)
const skillText = (f: string): string => {
  const u = new URL(f, SKILL_DIR)
  return existsSync(u) ? readFileSync(u, 'utf8') : ''
}

/** 导演分镜的系统提示词（见 director-agent.ts 顶部） */
export const DIRECTOR_SYSTEM = skillText('system.md')

/** 没设头像的角色落回这张（「电影」那张预设头像） */
export const DIRECTOR_AVATAR_FALLBACK = '/assets/covers/director-preset/feature-film-3d.webp'

/** 自定义角色弹窗里那七张预设头像（画风和官方七位同一套） */
export const DIRECTOR_PRESET_AVATARS = ['animation', 'documentary', 'drama', 'feature-film', 'livestream', 'music-video', 'commercial']
  .map((n) => `/assets/covers/director-preset/${n}-3d.webp`)

/**
 * 七位官方角色：顺序、名字、那一句 description。
 * Skill 工具认的名字是 popxtv-director/<key>。
 */
export const BUILTIN_ROLES: { key: string; name: string; description: string; avatar: string }[] = [
  { key: 'shot-language-optimizer-0', name: '自动', description: '镜头交给我，一批理顺！', avatar: '/assets/covers/director/shot-language-optimizer-0-3d.webp' },
  { key: 'tvc-commercial-creator-0', name: 'TVC广告', description: '立住产品，拍出品牌感。', avatar: '/assets/covers/director/tvc-commercial-creator-0-3d.webp' },
  { key: 'suspense-drama-scriptwriter-0', name: '悬疑短剧', description: '线索都埋进镜头里。', avatar: '/assets/covers/director/suspense-drama-scriptwriter-0-3d.webp' },
  { key: 'spoken-sales-script-optimizer-0', name: '口播带货', description: '说得自然，听着带劲！', avatar: '/assets/covers/director/spoken-sales-script-optimizer-0-3d.webp' },
  { key: 'animation-plot-designer-0', name: '动画剧情', description: '角色有魂，运镜顺滑！', avatar: '/assets/covers/director/animation-plot-designer-0-3d.webp' },
  { key: 'documentary-cinematography-0', name: '纪录片', description: '抓住真光，留住现场。', avatar: '/assets/covers/director/documentary-cinematography-0-3d.webp' },
  { key: 'beat-sync-mv-0', name: '卡点MV', description: '踩准节拍，画面玩出花！', avatar: '/assets/covers/director/beat-sync-mv-0-3d.webp' },
]
const BUILTIN_RULES = new Map(BUILTIN_ROLES.map((r) => [r.key, skillText(r.key + '.md')]))
/**
 * 导演那位的系统提示里点名要装的工作 Skill，不是角色、不上转轮（用户明确要自定义导演角色时先装它）。
 * 正文在 director-skills/ 里就能装，不在就报「不可用」。
 */
export const HIDDEN_SKILLS = [{ key: 'custom-director-builder-0', name: '创建导演角色' }]
export const DEFAULT_ROLE_ID = BUILTIN_ROLES[0]!.key

/** 前端和 HTTP 看到的一位角色。id：官方的是 skillKey，自定义的是 uuid */
export interface DirectorRole {
  id: string
  /** Skill 工具认的名字 */
  skill: string
  name: string
  description: string
  avatar: string
  builtin: boolean
  mine: boolean
}

interface RoleRow { id: string; ownerSub: string; name: string; description: string; avatar: string | null; rules: string; createdAt: number; updatedAt: number }

const builtinShown = (r: (typeof BUILTIN_ROLES)[number]): DirectorRole =>
  ({ id: r.key, skill: 'popxtv-director/' + r.key, name: r.name, description: r.description, avatar: r.avatar, builtin: true, mine: false })
const customShown = (r: RoleRow, sub: string): DirectorRole =>
  ({ id: r.id, skill: 'popxtv-user/' + r.id, name: r.name, description: r.description, avatar: r.avatar || DIRECTOR_AVATAR_FALLBACK, builtin: false, mine: r.ownerSub === sub })

/** 名字 / 摘要的字数上限：名字最多 24 个字符、摘要最多 30 个字符 */
export const ROLE_NAME_MAX = 24
export const ROLE_DESC_MAX = 30
export const ROLE_RULES_MAX = 200_000

export const directorRoles = {
  /** 官方七位在前，自己的按建的先后接在后面 */
  list(sub: string): DirectorRole[] {
    const mine = db.prepare('SELECT * FROM director_roles WHERE ownerSub = ? ORDER BY createdAt').all(sub) as unknown as RoleRow[]
    return [...BUILTIN_ROLES.map(builtinShown), ...mine.map((r) => customShown(r, sub))]
  },
  /** 一位角色 + 正文。别人的自定义角色看不到 */
  get(sub: string, id: string): (DirectorRole & { rules: string }) | null {
    const b = BUILTIN_ROLES.find((r) => r.key === id)
    if (b) return { ...builtinShown(b), rules: BUILTIN_RULES.get(b.key) ?? '' }
    const row = db.prepare('SELECT * FROM director_roles WHERE id = ? AND ownerSub = ?').get(id, sub) as unknown as RoleRow | undefined
    return row ? { ...customShown(row, sub), rules: row.rules } : null
  },
  /** 按 Skill 名找（Skill 工具用）：popxtv-director/<key>、popxtv-user/<id> */
  bySkill(sub: string, skill: string): (DirectorRole & { rules: string }) | null {
    const s = skill.trim().replace(/^\//, '')
    const m = /^(?:popxtv-director|popxtv-user)\/(.+)$/.exec(s)
    const key = m ? m[1]! : s
    // 不上转轮的工作 Skill（创建自定义角色那份）
    const hidden = HIDDEN_SKILLS.find((h) => h.key === key)
    if (hidden) {
      const rules = skillText(hidden.key + '.md')
      return rules ? { id: hidden.key, skill: 'popxtv-director/' + hidden.key, name: hidden.name, description: '', avatar: DIRECTOR_AVATAR_FALLBACK, builtin: true, mine: false, rules } : null
    }
    if (m) return this.get(sub, key)
    const hit = this.list(sub).find((r) => r.name === s || r.id === s)
    return hit ? this.get(sub, hit.id) : null
  },
  create(sub: string, r: { name: string; description?: string; avatar?: string | null; rules: string }): DirectorRole {
    const id = randomUUID()
    const now = Date.now()
    db.prepare('INSERT INTO director_roles (id,ownerSub,name,description,avatar,rules,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, sub, r.name, r.description ?? '', r.avatar ?? null, r.rules, now, now)
    return this.get(sub, id)!
  },
  update(sub: string, id: string, patch: { name?: string; description?: string; avatar?: string | null; rules?: string }): DirectorRole | null {
    const cur = db.prepare('SELECT * FROM director_roles WHERE id = ? AND ownerSub = ?').get(id, sub) as unknown as RoleRow | undefined
    if (!cur) return null
    db.prepare('UPDATE director_roles SET name=?, description=?, avatar=?, rules=?, updatedAt=? WHERE id=?')
      .run(patch.name ?? cur.name, patch.description ?? cur.description, patch.avatar === undefined ? cur.avatar : patch.avatar, patch.rules ?? cur.rules, Date.now(), id)
    return this.get(sub, id)
  },
  remove(sub: string, id: string): boolean {
    return Number(db.prepare('DELETE FROM director_roles WHERE id = ? AND ownerSub = ?').run(id, sub).changes) > 0
  },
}

export interface DirectorSession { sessionId: string; filmId: string; roleId: string; createdAt: number; updatedAt: number }

export const directorSessions = {
  create(sessionId: string, filmId: string, roleId: string): void {
    const now = Date.now()
    db.prepare('INSERT OR IGNORE INTO director_sessions (sessionId,filmId,roleId,createdAt,updatedAt) VALUES (?,?,?,?,?)')
      .run(sessionId, filmId, roleId || DEFAULT_ROLE_ID, now, now)
  },
  get(sessionId: string): DirectorSession | null {
    return (db.prepare('SELECT * FROM director_sessions WHERE sessionId = ?').get(sessionId) as unknown as DirectorSession | undefined) ?? null
  },
  setRole(sessionId: string, roleId: string): void {
    db.prepare('UPDATE director_sessions SET roleId = ?, updatedAt = ? WHERE sessionId = ?').run(roleId, Date.now(), sessionId)
  },
}

/** 会话行上带给前端的那一格：这条是导演会话、挂的是哪位 */
export function directorShown(sessionId: string, sub: string): { roleId: string; roleName: string; avatar: string; mine: boolean } | null {
  const d = directorSessions.get(sessionId)
  if (!d) return null
  const r = directorRoles.get(sub, d.roleId) ?? directorRoles.get(sub, DEFAULT_ROLE_ID)!
  return { roleId: r.id, roleName: r.name, avatar: r.avatar, mine: r.mine }
}
