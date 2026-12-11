/**
 * 后台权限：谁能进哪几个页、管得着哪些人。
 *
 * **这是判权限唯一的入口。** 别在别处写 `role === 'owner'` 或 `admins.get(sub)`：
 * 前者会把管理员判成外人，后者会把超管判成外人 —— 两个方向的错都发生过一次就够贵了。
 *
 * 模型是用户 2026-09-02 拍板的两维（问过四个岔路，全选了推荐档）：
 *
 * 1. **页级勾选**：能进哪几个后台页，`ADMIN_PAGES` 里那几个 key。
 * 2. **作用域**：`all` 全部用户 / `groups` 指定分组 / `users` 指定账号。
 *
 * 危险动作（永久删除、发权限、改余额）**只有超管**能干 —— 那是同一次拍板的第二条，
 * 所以这里除了 `canPage` 还有一个 `isSuper`，危险路由判它、不判页。
 *
 * 3. **保护名单**（同日追加）：超管可以把某几个账号标成「别的管理员看不见」。
 *    它是**黑名单，盖在作用域之上**，不是第三种作用域 —— 细节在 `subsOf` 上面那段。
 *
 * 4. **认证名单**（2026-09-03 追加，`isCertified`）：**跟上面三条不在一个轴上**。
 *    上面三条讲的全是「后台里他看得见什么、管得着谁」，这一条讲的是
 *    「他花不花得动被标成『仅认证用户』的那几个模型」——
 *    一个认证用户多半根本进不了后台。别拿其中一个去推另一个。
 *
 * ## 一条不显然的口径：作用域 `all` 不含超管自己
 *
 * 给管理员发「全部用户」，指的是他要管的那批人，不包括发权限给他的那个人。
 * 否则「找个人帮我看看审核队列」会顺带把我自己的片子、余额、账目一起交出去，
 * 而按下去的人不会意识到自己交了什么。要真的连超管的一起看，那是**超管本人**的位置，
 * 不该由一次勾选达成。界面上那行小字写了这句，别只留在代码里。
 */

import {
  admins, certifiedUsers, db, groups, protectedUsers, users,
  type AdminGrant, type Scope, type User,
} from '../db/index.ts'

/* 后台的几个全站开关。不进 db/index.ts 的迁移：建表幂等、只有这个模块用（同 finance-profit.ts 的 finance_settings） */
db.exec('CREATE TABLE IF NOT EXISTS admin_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt INTEGER NOT NULL,updatedBy TEXT NOT NULL)')

/**
 * 超管自己的项目给不给别的管理员看（2026-10-15 用户要的：「超管自己没法设置自己的作品对管理员可不可见」）。
 * 默认藏（10-14 拍板），超管在权限页自己那一行打开。保护名单表只表达「标了 = 藏」、而且不收超管，所以反过来的这一格单独存。
 */
export const ownerProjects = {
  open(): boolean {
    return (db.prepare("SELECT value FROM admin_settings WHERE key='ownerProjectsOpen'").get() as { value?: string } | undefined)?.value === '1'
  },
  set(open: boolean, by: string) {
    db.prepare("INSERT INTO admin_settings VALUES('ownerProjectsOpen',?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt,updatedBy=excluded.updatedBy")
      .run(open ? '1' : '0', Date.now(), by)
  },
}

/** 后台页。key 会存进库（`admins.pages`），**改名可以，改 key 等于把老权限作废** */
export const ADMIN_PAGES = [
  /* 「工程」页签（10-12 从成员页拆出来）不另发权限，跟着这一页走（用户拍板），所以 hint 要写上 */
  { key: 'people', label: '成员', hint: '看用户、余额、每日上限和工程' },
  { key: 'models', label: '模型', hint: '模型的昵称、排序、开关' },
  { key: 'tools', label: '画布工具', hint: '动词条上那几颗的名字、排序、角标、开关' },
  { key: 'agents', label: '助手', hint: 'Agent 的配置与提示词' },
  { key: 'review', label: '审核', hint: '分享墙的过审与驳回' },
  /* 「恢复」不写进 hint：这一页的勾选给的是**看**，恢复那颗只有超管按得动
     （`POST /api/films/:id/restore` 判 isSuper，用户 2026-09-02 拍板）。
     写「恢复」会让发权限的人以为自己发出去的是恢复能力。 */
  { key: 'trash', label: '回收站', hint: '看被删的工程' },
  { key: 'styles', label: '风格库', hint: '查看官方风格与引用情况' },
  { key: 'analytics', label: '数据分析', hint: '查看授权用户与工程的模型调用量' },
  { key: 'finance', label: '财务中心', hint: '查看全站账单与使用分析' },
] as const

export type PageKey = (typeof ADMIN_PAGES)[number]['key']

const ALL_PAGES = ADMIN_PAGES.map((p) => p.key) as string[]

export interface Perm {
  /** 超管（`role === 'owner'`，即 OWNER_USERNAME 指定的账号）。全通，且只有他能干危险动作 */
  super: boolean
  /** 进得了后台吗（超管，或者有一行权限且至少勾了一个页） */
  admin: boolean
  /** 能进的页 */
  pages: string[]
  scope: 'all' | 'groups' | 'users'
  scopeIds: string[]
  /**
   * 管得着的人（已经把分组展开成 sub）。
   * **`null` 只属于超管**，意思是「不过滤」；管理员哪怕勾了「全部用户」拿到的也是一份名单
   * （名单里没有超管，理由见文件头）—— 这样调用方永远不用记「哪种 all 是哪种 all」。
   */
  subs: string[] | null
}

const SUPER: Perm = { super: true, admin: true, pages: ALL_PAGES, scope: 'all', scopeIds: [], subs: null }

const NONE: Perm = { super: false, admin: false, pages: [], scope: 'users', scopeIds: [], subs: [] }

/** 把一条权限展开成能直接用的形状。传 null（没登录）给的是「什么都不能」 */
export function permOf(u: User | null | undefined): Perm {
  if (!u) return NONE
  if (u.role === 'owner') return SUPER
  const g: AdminGrant | null = admins.get(u.sub)
  if (!g || !g.pages.length) return NONE
  return { super: false, admin: true, pages: g.pages, scope: g.scope, scopeIds: g.scopeIds, subs: subsOf(g) }
}

/**
 * 作用域展开成 sub 名单。超管不进任何管理员的名单，见文件头。
 *
 * 最后那一道 `protected_users` 是**黑名单，盖在三种作用域之上**：
 * 点名 `users` 指到的人，只要被超管标了保护，照样剔掉。
 * 反过来（保护挡不住点名）会留一个口子 —— 超管标保护的时候不会想到
 * 「还得去翻每个管理员的点名单把他删掉」，而那正是保护要防的事。
 */
function subsOf(g: AdminGrant): string[] {
  const raw = g.scope === 'users'
    ? g.scopeIds
    : g.scope === 'groups'
      ? [...new Set(g.scopeIds.flatMap((id) => groups.membersOf(id)))]
      : users.list().filter((u) => u.role !== 'owner').map((u) => u.sub)
  const hidden = new Set(protectedUsers.list())
  return hidden.size ? raw.filter((s) => !hidden.has(s)) : raw
}

/** 能不能进这个后台页 */
export function canPage(u: User | null | undefined, page: PageKey): boolean {
  const p = permOf(u)
  return p.super || (p.admin && p.pages.includes(page))
}

/*
 * ── 看和改分开（2026-10-13 用户拍板）──────────────────────────────────────────
 * 「只要我在权限里给到他们那一页，他们就等同于超管的查看权利」：数字跟超管一模一样，他们才帮得上忙发现问题。
 * 「受保护」只管**项目**：管理员之间看不到受保护账号的项目，数据（人、钱、用量）不藏（用户原话：
 * 「受保护指的是项目查看管理员之间可以隐藏，但是数据可以不隐藏」）。超管自己的项目同样隐藏（10-14，见 projectsHidden）。
 * **改东西照旧走 canSeeUser / adminScope**（管理范围 + 受保护名单），这里只放宽「看」。
 */

/** 看这一页的数据（成员、财务、数据分析）：有页权限就和超管一样，受保护账号也在内 */
export function canViewData(u: User | null | undefined, page: PageKey): boolean {
  return canPage(u, page)
}

/** 后台看项目（工程页签、回收站、只读打开）要的页：两页任一 */
const PROJECT_PAGES: PageKey[] = ['people', 'trash']

/**
 * 项目对别的管理员藏起来的账号：受保护名单，**加上超管本人**。
 * 超管的项目默认隐藏、不是默认开放（2026-10-14 用户拍板）—— 10-13 放宽「看」的时候把它一起放出去了，
 * 跟文件头「全部用户不含超管自己」那条撞了。超管不进保护名单（`/api/admin/protect` 拦着），所以在这里补上；
 * 超管在权限页把自己那一格打开了（ownerProjects.open，10-15）就不藏。无主老片跟着超管走。
 */
function projectsHidden(): Set<string> {
  const hidden = new Set(protectedUsers.list())
  const owner = users.owner()
  if (owner && !ownerProjects.open()) hidden.add(owner.sub)
  return hidden
}

/**
 * 看得到这个人的项目吗：超管全看；本人看自己的；有成员 / 回收站页的管理员看所有人，
 * **只有受保护账号和超管的项目对他隐藏**；没这两页的管理员退回原来的管理范围（canSeeUser）。
 */
export function canViewProjectsOf(me: User | null | undefined, sub: string): boolean {
  const p = permOf(me)
  if (p.super || (me && sub === me.sub)) return true
  if (!p.admin) return false
  if (!PROJECT_PAGES.some((k) => p.pages.includes(k))) return canSeeUser(me, sub)
  return !projectsHidden().has(sub)
}

/** 列项目用的范围：超管 {}；有项目页的管理员 = 所有不隐藏的人 + 自己（无主老片归超管，跟着超管一起隐藏） */
export function viewProjectScope(me: User): Scope {
  const p = permOf(me)
  if (p.super) return {}
  if (!p.admin || !PROJECT_PAGES.some((k) => p.pages.includes(k))) return adminScope(me)
  const hidden = projectsHidden()
  hidden.delete(me.sub)
  const owner = users.owner()
  return { subs: users.list().map((u) => u.sub).filter((s) => !hidden.has(s)), orphans: !owner || !hidden.has(owner.sub) }
}

/** 危险动作的闸：永久删除、发/撤权限、改别人余额。只有超管 */
export const isSuper = (u: User | null | undefined): boolean => u?.role === 'owner'

/**
 * 认证用户吗（用户口中的「白名单」，2026-09-03 拍板）。
 *
 * **和后台权限是两条不相干的轴**，别拿一个推另一个：
 * 管理员管的是「能看见谁、能进哪几个页」，认证用户管的是「花不花得动某几个模型」。
 * 一个管理员可以不是认证用户，一个认证用户多半根本进不了后台。
 *
 * 超管天生算，而且**不进那张表** —— 同 `admins`：天生的东西不由数据给，
 * 否则表被清空的那一刻，所有者自己也用不了自己标出来的模型。
 * 所以别在别处写 `certifiedUsers.has(sub)`，一律问这里。
 */
export function isCertified(u: User | null | undefined): boolean {
  if (!u) return false
  return u.role === 'owner' || certifiedUsers.has(u.sub)
}

/**
 * 只有 sub 在手时的同一个判断（下单那条路上只传得到 `GenOptions.userId`）。
 *
 * **`null` 一律算认证**，这是有意的：那一栏的语义就是「CLI / 内部调用 = 所有者本人」
 * （见 `GenOptions.userId` 的注释），三个 HTTP 入口一个不漏地传了 `me.sub`。
 * 反过来把 null 判成外人的话，所有者在自己机器上跑 `pop node run` 会被自己的白名单拦住。
 */
export function isCertifiedSub(sub: string | null | undefined): boolean {
  if (!sub) return true
  return isCertified(users.get(sub))
}

/** 这个管理员管得着这个人吗（自己永远算管得着，否则他连自己的片都点不开） */
export function canSeeUser(me: User | null | undefined, sub: string): boolean {
  const p = permOf(me)
  if (p.super) return true
  if (!p.admin) return me?.sub === sub
  return sub === me?.sub || (p.subs ?? []).includes(sub)
}

/**
 * 管理员在后台看片时的作用域。
 *
 * 跟用户面的 `scopeOf` 不是一回事：那个是「我自己的片」，这个是「我管得着的人的片」，
 * 而且**要把他自己的也算进去** —— 一个管理员打开后台看到的名单里没有自己的片，
 * 看着就像丢了工程。`deleted` 由调用方另外拼（回收站要 `'only'`）。
 */
export function adminScope(me: User): Scope {
  const p = permOf(me)
  if (p.super) return {}
  const subs = new Set(p.subs ?? [])
  subs.add(me.sub)
  return { subs: [...subs] }
}
