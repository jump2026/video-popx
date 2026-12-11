/**
 * 单用户模式的所有者账号和密码（阶段 O1）。
 *
 * 密码哈希单独放一张表，不借 users 的任何一列：users 整行会经 `/api/me`、后台成员列表、
 * 诊断快照流出去。之前借 nickname 存哈希，`/api/me` 就把 salt 和哈希原样发给了浏览器，昵称也显示成一串 JSON。
 */
import { db, users, type User } from './index.ts'

/** 单机版所有者的固定 sub */
export const LOCAL_OWNER_SUB = 'local:owner'

db.exec(`CREATE TABLE IF NOT EXISTS owner_credentials (
  sub TEXT PRIMARY KEY REFERENCES users(sub) ON DELETE CASCADE,
  passwordHash TEXT NOT NULL,
  updatedAt INTEGER NOT NULL
)`)

export const getOwner = (): User | null => users.owner()

export const hasOwnerCredential = (): boolean => Boolean(db.prepare('SELECT 1 FROM owner_credentials LIMIT 1').get())

/** 按用户名取所有者和他的密码哈希。只认 role=owner 且设过密码的那一位 */
export function ownerCredential(username: string): { user: User; passwordHash: string } | null {
  const r = db.prepare(
    `SELECT c.sub, c.passwordHash FROM owner_credentials c JOIN users u ON u.sub = c.sub WHERE u.username = ? AND u.role = 'owner'`,
  ).get(username) as { sub: string; passwordHash: string } | undefined
  const user = r ? users.get(r.sub) : null
  return r && user ? { user, passwordHash: r.passwordHash } : null
}

/**
 * 给所有者设密码，用户名改成这次填的。
 *
 * 库里已有所有者就沿用他（老单机版的 local:owner，或从多用户模式切过来的那位）：
 * 另建一个会让原来的项目全挂在一个再也登不进去的人名下。没有所有者才新建 local:owner。
 */
export function setOwnerCredential(username: string, passwordHash: string): User {
  const t = Date.now()
  db.exec('SAVEPOINT owner_credential')
  try {
    const existing = users.owner()
    const sub = existing?.sub ?? LOCAL_OWNER_SUB
    if (existing) db.prepare('UPDATE users SET username = ? WHERE sub = ?').run(username, sub)
    else db.prepare(
      `INSERT INTO users (sub,username,name,picture,role,billing,credits,createdAt,lastLoginAt) VALUES (?,?,?,'','owner','popx',0,?,?)`,
    ).run(sub, username, username, t, t)
    db.prepare(
      'INSERT INTO owner_credentials (sub,passwordHash,updatedAt) VALUES (?,?,?) ON CONFLICT(sub) DO UPDATE SET passwordHash = excluded.passwordHash, updatedAt = excluded.updatedAt',
    ).run(sub, passwordHash, t)
    db.exec('RELEASE owner_credential')
    return users.get(sub)!
  } catch (e) {
    db.exec('ROLLBACK TO owner_credential')
    db.exec('RELEASE owner_credential')
    throw e
  }
}
