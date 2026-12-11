/**
 * 单用户部署的所有者密码（阶段 O1）。
 *
 * - 密码至少 4 位可打印 ASCII，以大写字母开头，包含数字和特殊符号
 * - crypto.scrypt（N=16384, r=8, p=1），salt 32 字节随机
 * - 只存哈希，存在 owner_credentials（src/db/users-ext.ts），不进 users 表
 */

import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { hasOwnerCredential, ownerCredential, setOwnerCredential } from '../db/users-ext.ts'
import type { User } from '../db/index.ts'

// standalone.ts 从这里取这两样；少导出一条，server.ts 启动时链接就失败
export { getOwner, LOCAL_OWNER_SUB } from '../db/users-ext.ts'

const scrypt = promisify(scryptCb) as (
  password: string, salt: Buffer, keylen: number, opts: { N: number; r: number; p: number },
) => Promise<Buffer>

export const MIN_PASSWORD_LENGTH = 4
// 特殊符号为 ASCII 标点；空格可出现，但不计作特殊符号。
export const PASSWORD_PATTERN = '(?=.*[0-9])(?=.*[\\x21-\\x2F\\x3A-\\x40\\x5B-\\x60\\x7B-\\x7E])[A-Z][\\x20-\\x7E]{' + (MIN_PASSWORD_LENGTH - 1) + ',}'
export const PASSWORD_RULE = '至少 ' + MIN_PASSWORD_LENGTH + ' 位，以大写字母开头，包含至少一个数字和一个特殊符号，仅限可打印 ASCII 字符'
// 不使用 $ 作为唯一的结尾断言，避免把末尾换行当成有效密码的一部分。
const passwordPattern = new RegExp('^(?:' + PASSWORD_PATTERN + ')(?![\\s\\S])')

export function isValidPassword(password: string): boolean {
  return passwordPattern.test(password)
}

// scrypt 参数（业界标准）
const SCRYPT_N = 16384  // CPU/memory 成本参数
const SCRYPT_R = 8      // 块大小参数
const SCRYPT_P = 1      // 并行化参数
const SCRYPT_KEYLEN = 64  // 派生密钥长度

interface PasswordHash {
  hash: string  // base64
  salt: string  // base64
  params: { N: number; r: number; p: number; keylen: number }
}

/** 用户名对不上时拿它算一遍，响应耗时不泄漏用户名对不对。hash 是随机字节，永远对不上 */
const DUMMY: PasswordHash = {
  hash: randomBytes(SCRYPT_KEYLEN).toString('base64'),
  salt: randomBytes(32).toString('base64'),
  params: { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, keylen: SCRYPT_KEYLEN },
}

/**
 * 创建所有者账号（只能做一次）。
 *
 * @throws {Error} 用户名或密码不符合规范 / 所有者已设过密码
 */
export async function createOwnerAccount(username: string, password: string): Promise<User> {
  if (!isValidUsername(username)) {
    throw new Error('用户名只能包含字母、数字、下划线，长度 3-32 位')
  }
  if (!isValidPassword(password)) {
    throw new Error(PASSWORD_RULE)
  }
  if (hasOwnerCredential()) {
    throw new Error('所有者账号已存在')
  }
  return setOwnerCredential(username, JSON.stringify(await hashPassword(password)))
}

/**
 * 验证密码。用户名不存在和密码错误一律返回 null，不区分。
 */
export async function verifyPassword(username: string, password: string): Promise<User | null> {
  const found = ownerCredential(username)
  let stored: PasswordHash | null = null
  try {
    stored = found ? (JSON.parse(found.passwordHash) as PasswordHash) : null
  } catch {
    // 坏行当没有
  }
  const ok = await verifyPasswordHash(password, stored ?? DUMMY)
  return ok && stored && found ? found.user : null
}

// ================================================================
// 密码哈希工具
// ================================================================

async function hashPassword(password: string): Promise<PasswordHash> {
  const salt = randomBytes(32)
  const hash = await scrypt(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
  return {
    hash: hash.toString('base64'),
    salt: salt.toString('base64'),
    params: { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, keylen: SCRYPT_KEYLEN },
  }
}

async function verifyPasswordHash(password: string, stored: PasswordHash): Promise<boolean> {
  const salt = Buffer.from(stored.salt, 'base64')
  const storedHash = Buffer.from(stored.hash, 'base64')
  const hash = await scrypt(password, salt, stored.params.keylen, {
    N: stored.params.N,
    r: stored.params.r,
    p: stored.params.p,
  })
  // 长度不同 timingSafeEqual 会抛；恒定时间比较防时序攻击
  return hash.length === storedHash.length && timingSafeEqual(hash, storedHash)
}

// ================================================================
// 用户名验证
// ================================================================

/**
 * - 3-32 位
 * - 只允许字母、数字、下划线
 * - 不能以数字开头
 */
function isValidUsername(username: string): boolean {
  return username.length >= 3 && username.length <= 32 && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(username)
}
