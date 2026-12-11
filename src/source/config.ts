/**
 * 源站连接配置：BaseURL + skey + 最近一次 /v1/agent/self 的结果，存在 `DATA_DIR/source.json`（权限 600）。
 *
 * - 新保存的 skey 始终加密，默认自动生成 RSA 密钥对；兼容原 POPX_SOURCE_CONFIG_KEY 的 AES 密文。
 *   密文在、私钥丢了或换了，就当没配（解不开，不猜、不降级明文）。
 * - 设了 `POPX_SOURCE_SKEY`（配 `POPX_SOURCE_BASE_URL`）就由环境变量管，后台只读；文件里只记校验状态。
 * - 只存一份：skey 不进 SQLite，诊断脚本拷库快照不会带走它。
 *
 * 不 import config.ts：DATA_DIR 照 config 同一条规则自己解析（同 credentials.ts），以后 config 要读它也不成环。
 * 读的时候按 mtime 判新旧：发布交接时新老进程并存，一边改了另一边下一次读就跟上。
 */
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { dirname, resolve } from 'node:path'
import type { SourceSelf } from './types.ts'
import { configEncryptionStatus, openConfigSecret, sealConfigSecret, type SealedSecret } from '../config-encryption.ts'

/** 连接状态。和源站 401 的三个 code 同名，便于直接记 */
export type ConnectionState = 'connected' | 'invalid_skey' | 'revoked_skey' | 'expired_skey' | 'platform_disabled' | 'unavailable'

/** 选 PopxTV 渠道时预填的默认源站地址。可用 POPX_SOURCE_BASE_URL 覆盖 */
export const DEFAULT_SOURCE_BASE = process.env.POPX_SOURCE_BASE_URL?.trim().replace(/\/+$/, '') || 'https://sea-e06ab6c341.host.popx.com'

/** skey 的形状（SOURCE_API.md §1）：skey_live_<16 位十六进制 keyId>_<43 位 base64url> */
export const SKEY_SHAPE = /^skey_live_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/

interface Stored {
  baseUrl: string
  skey?: string
  sealed?: SealedSecret
  self: SourceSelf | null
  state: ConnectionState
  /** 脱敏后的错误说明（我们自己写的人话 + requestId），不存源站原文 */
  error: string
  checkedAt: number
  savedAt: number
}

const env = (k: string) => process.env[k]?.trim() ?? ''
const file = () => resolve(env('DATA_DIR') || './data', 'source.json')
const trimSlash = (u: string) => u.replace(/\/+$/, '')

let cache: { path: string; stamp: string; data: Stored | null } | null = null

function load(): Stored | null {
  const path = file()
  let stamp: string
  try { const s = statSync(path); stamp = [s.mtimeMs,s.ctimeMs,s.size].join(':') } catch { cache = null; return null }
  if (cache && cache.path === path && cache.stamp === stamp) return cache.data
  let data: Stored | null = null
  try { data = JSON.parse(readFileSync(file(), 'utf8')) as Stored } catch { /* 坏文件当没配，不让服务起不来 */ }
  cache = { path, stamp, data }
  return data
}

function write(data: Stored | null) {
  const target = file()
  cache = null
  if (!data) { rmSync(target, { force: true }); return }
  if (data.skey) { data = { ...data, sealed: sealConfigSecret(data.skey, 'source.skey') }; delete data.skey }
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  const tmp = `${target}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  try { chmodSync(tmp, 0o600) } catch { /* Windows 上 chmod 只认只读位 */ }
  renameSync(tmp, target)
}

export const envManaged = () => Boolean(env('POPX_SOURCE_SKEY'))
export const encryptionAvailable = () => configEncryptionStatus().ready

/** 当前生效的 BaseURL + skey。没配、或密文解不开时是 null */
export function currentConnection(): { baseUrl: string; skey: string } | null {
  if (envManaged()) {
    const baseUrl = env('POPX_SOURCE_BASE_URL') || DEFAULT_SOURCE_BASE
    return { baseUrl: trimSlash(baseUrl), skey: env('POPX_SOURCE_SKEY') }
  }
  const s = load()
  if (!s) return null
  let skey: string | null = null
  try { skey = s.sealed ? openConfigSecret(s.sealed, 'source.skey') : (s.skey ?? null) } catch { /* 失败关闭，不生成替代密钥 */ }
  return skey ? { baseUrl: s.baseUrl, skey } : null
}

/** 最近一次记下的连接状态；没记过是 null */
export const connectionState = (): ConnectionState | null => load()?.state ?? null

/** 归档映射绑定最近校验过的连接与 workspace；旧环境配置的 self 不可借给新 Key。 */
export function storageConnectionIdentity(): string | null {
  const c = currentConnection(), s = load(), self = s?.self
  if (!c || !self?.workspace?.id || !self.instanceId || self.status !== 'active'
    || s?.baseUrl !== c.baseUrl || self.keyId !== /^skey_live_([0-9a-f]{16})_/.exec(c.skey)?.[1]
    || (s?.state && ['invalid_skey', 'revoked_skey', 'expired_skey'].includes(s.state))) return null
  return createHash('sha256').update([c.baseUrl, c.skey, self.instanceId, self.workspace.id].join('\0')).digest('hex')
}

/** 给后台页看的状态。不含 skey，也不含它的任何一段 */
export function publicStatus() {
  const s = load()
  const managedBy = envManaged() ? 'env' : s ? 'file' : 'none'
  const conn = currentConnection()
  const self = s?.self ?? null
  return {
    configured: Boolean(conn),
    managedBy,
    encrypted: managedBy === 'file' ? Boolean(s?.sealed) : null,
    encryptionAvailable: encryptionAvailable(),
    /** 文件里的密文无法由当前私钥 / 旧环境密钥解开 */
    unreadable: managedBy === 'file' && !conn,
    baseUrl: conn?.baseUrl ?? s?.baseUrl ?? (envManaged() ? trimSlash(env('POPX_SOURCE_BASE_URL')) : ''),
    state: s?.state ?? null,
    error: s?.error ?? '',
    checkedAt: s?.checkedAt ?? null,
    savedAt: managedBy === 'file' ? (s?.savedAt ?? null) : null,
    keyId: self?.keyId ?? null,
    instanceId: self?.instanceId ?? null,
    scopes: self?.scopes ?? [],
    expiresAt: self?.expiresAt ?? null,
    workspaceLabel: self?.workspace?.label ?? null,
    balancePoints: self?.balance?.points ?? null,
    sourceVersion: self?.sourceVersion ?? null,
  }
}

/** 校验通过后保存（替换旧的）。调用方必须先确认 self 是 active 且 scope 齐了 */
export function saveConnection(baseUrl: string, skey: string, self: SourceSelf) {
  if (envManaged()) throw new Error('源站连接由环境变量 POPX_SOURCE_SKEY 管理，后台改不了')
  const now = Date.now()
  write({
    baseUrl: trimSlash(baseUrl), sealed: sealConfigSecret(skey, 'source.skey'),
    self, state: 'connected', error: '', checkedAt: now, savedAt: now,
  })
}

export function clearConnection() {
  if (envManaged()) throw new Error('源站连接由环境变量 POPX_SOURCE_SKEY 管理，后台清不掉')
  write(null)
}

/**
 * 记一次校验 / 调用的结果。self 不给就保留上一次的展示信息。
 * 文件管的连接没保存过时不记（不能凭一次失败的测试凭空建出一份配置）。
 */
export function recordCheck(state: ConnectionState, error: string, self?: SourceSelf) {
  const s = load()
  if (!s && !envManaged()) return
  const base: Stored = s ?? { baseUrl: trimSlash(env('POPX_SOURCE_BASE_URL') || DEFAULT_SOURCE_BASE), self: null, state, error: '', checkedAt: 0, savedAt: 0 }
  write({ ...base, baseUrl: currentConnection()?.baseUrl ?? base.baseUrl, state, error, checkedAt: Date.now(), self: self ?? base.self })
}

// ---------------------------------------------------------------- BaseURL 校验（防 SSRF）

function v4Private(ip: string): boolean {
  const [a = 0, b = 0] = ip.split('.').map(Number)
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return v4Private(ip)
  const v6 = ip.toLowerCase()
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6)
  if (mapped) return v4Private(mapped[1]!)
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6)
}

/**
 * 只认 https 根地址，拒绝内网 / 本机 / 带账号或路径的写法，返回规范化后的 origin。
 * `POPX_SOURCE_ALLOW_INSECURE=1` 是本机开发开关：放行 http 和本机 / 内网地址（mock 源站要用）。
 * 请求一律 `redirect: 'manual'`（client.ts），源站回跳转当错误，不跟到别处去。
 */
export async function validateBaseUrl(raw: string): Promise<string> {
  const s = raw.trim()
  if (!s || s.length > 200) throw new Error('源站地址为空或太长')
  let u: URL
  try { u = new URL(s) } catch { throw new Error('源站地址不是合法的 URL') }
  const dev = env('POPX_SOURCE_ALLOW_INSECURE') === '1'
  if (u.protocol !== 'https:' && !(dev && u.protocol === 'http:')) {
    throw new Error('源站地址必须是 https://（本机开发可设 POPX_SOURCE_ALLOW_INSECURE=1）')
  }
  if (u.username || u.password) throw new Error('源站地址里不能带账号密码')
  if (u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) throw new Error('源站地址只填根地址，不要带路径或参数')
  if (!dev) {
    const host = u.hostname.replace(/^\[|\]$/g, '')
    let addrs: string[]
    if (isIP(host)) addrs = [host]
    else {
      try { addrs = (await lookup(host, { all: true })).map((a) => a.address) } catch { throw new Error('解析不了源站域名') }
    }
    if (!addrs.length || addrs.some(isPrivateAddress)) throw new Error('源站地址指向内网或本机，已拒绝')
  }
  return u.origin
}
