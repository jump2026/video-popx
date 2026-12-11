/** 配置静态加密：RSA-OAEP-SHA256 包裹随机 AES-256-GCM 数据密钥；不依赖 config/db。 */
import {
  constants, createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey,
  generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes, type KeyObject,
} from 'node:crypto'
import { chmodSync, closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export interface LegacySealed { iv: string; tag: string; data: string }
export interface RsaSealed extends LegacySealed { version: 2; algorithm: 'RSA-OAEP-256+A256GCM'; keyId: string; wrappedKey: string }
export type SealedSecret = LegacySealed | RsaSealed
export type EncryptionInput = { mode?: unknown; privateKeyPem?: unknown }
const env = (name: string) => process.env[name]?.trim() || ''
const dataDir = () => resolve(env('DATA_DIR') || './data')
const keyPath = () => env('POPX_CONFIG_RSA_PRIVATE_KEY_FILE') || resolve(dataDir(), 'private/config-rsa-private.pem')
const secretFiles = () => ['source.json', 'credentials.json', 'instance.json'].map(name => resolve(dataDir(), name))
const problem = () => new Error('配置加密密钥缺失、损坏或不匹配。请恢复原 RSA 私钥或 POPX_SOURCE_CONFIG_KEY；不会降级为明文或自动替换已有密钥。')
const legacyKey = (context?: string) => {
  // 原 OIDC 方案没有 trim；保留其派生语义，源站 / 自定义凭据按原 trim 规则。
  const raw = context === 'oidc.clientSecret' ? process.env.POPX_SOURCE_CONFIG_KEY || '' : env('POPX_SOURCE_CONFIG_KEY')
  return raw ? createHash('sha256').update(raw).digest() : null
}
const rsaPrefix = 'encrypted:config-v2:'
const aad = (context: string) => Buffer.from('popxtv:config:v2:' + context)
let cached: { path: string; mtime: number; ctime: number; size: number; key: KeyObject; id: string } | null = null

function parsePrivate(pem: string) {
  try {
    if (pem.length > 32_768 || !/^-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(pem.trim())) throw problem()
    const key = createPrivateKey(pem)
    const bits = key.asymmetricKeyDetails?.modulusLength || 0
    if (key.asymmetricKeyType !== 'rsa' || bits < 2048 || bits > 8192) throw problem()
    const id = createHash('sha256').update(createPublicKey(key).export({ type: 'spki', format: 'der' })).digest('hex')
    return { key, id }
  } catch { throw new Error('需要未加口令的 RSA 私钥 PEM（PKCS#8 / PKCS#1，2048–8192 位）；公钥、证书和其它算法不能用于配置解密。') }
}

function rsaKey(): { key: KeyObject; id: string } | null {
  const path = keyPath()
  try {
    const s = statSync(path)
    if (!s.isFile() || s.size > 32_768) throw problem()
    if (cached?.path === path && cached.mtime === s.mtimeMs && cached.ctime === s.ctimeMs && cached.size === s.size) return cached
    const parsed = parsePrivate(readFileSync(path, 'utf8'))
    cached = { path, mtime: s.mtimeMs, ctime: s.ctimeMs, size: s.size, ...parsed }
    return parsed
  } catch (e) {
    cached = null
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' && !env('POPX_CONFIG_RSA_PRIVATE_KEY_FILE')) return null
    throw problem()
  }
}

function configs() {
  return secretFiles().filter(existsSync).map(path => {
    try {
      if (statSync(path).size > 2_000_000) throw problem()
      const raw = readFileSync(path, 'utf8'), data = JSON.parse(raw)
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw problem()
      return { path, raw, data }
    } catch { throw new Error('私有配置文件无法读取，已停止配置加密操作；请先修复原文件，不会覆盖。') }
  })
}

function storedRsaIds(): Set<string> {
  const ids = new Set<string>()
  for (const { data } of configs()) {
    const values = [data.sealed, data.llmKey, data.generationKey]
    const oidc = data.oidc?.clientSecret
    if (typeof oidc === 'string' && oidc.startsWith(rsaPrefix)) {
      try { values.push(JSON.parse(Buffer.from(oidc.slice(rsaPrefix.length), 'base64url').toString('utf8'))) } catch { throw problem() }
    }
    for (const v of values) if (v && typeof v === 'object' && v.version === 2) {
      if (typeof v.keyId !== 'string' || !/^[a-f0-9]{64}$/.test(v.keyId)) throw problem()
      ids.add(v.keyId)
    }
  }
  return ids
}

/** 只在明确需要时生成；已有 RSA 密文而私钥丢失时绝不生成替代钥匙。 */
function provisionRsa(importPem?: string) {
  const present = rsaKey()
  if (env('POPX_CONFIG_RSA_PRIVATE_KEY_FILE')) {
    if (importPem) throw new Error('RSA 私钥由 POPX_CONFIG_RSA_PRIVATE_KEY_FILE 指定，网页不能替换；请由运维恢复原挂载文件。')
    if (!present) throw problem()
    return present
  }
  const bindings = storedRsaIds()
  if (present) {
    if ([...bindings].some(id => id !== present.id)) throw problem()
    if (importPem && parsePrivate(importPem).id !== present.id) throw new Error('已有 RSA 私钥，不能直接覆盖或换钥；请保留原私钥。')
    return present
  }
  if (bindings.size && !importPem) throw problem()
  const generated = importPem ? parsePrivate(importPem) : generateKeyPairSync('rsa', { modulusLength: 3072 }).privateKey
  const selected = 'key' in generated ? generated : { key: generated, id: createHash('sha256').update(createPublicKey(generated).export({ type: 'spki', format: 'der' })).digest('hex') }
  if ([...bindings].some(id => id !== selected.id)) throw problem()
  const pem = selected.key.export({ type: 'pkcs8', format: 'pem' }).toString()
  const path = keyPath(), tmp = path + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp'
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  try {
    try { chmodSync(dirname(path), 0o700) } catch { /* Windows ACL 由宿主机管理 */ }
    const fd = openSync(tmp, 'wx', 0o600)
    try { writeFileSync(fd, pem); fsyncSync(fd) } finally { closeSync(fd) }
    // 硬链接发布保证目标不存在才成功，两个进程不能覆盖彼此的私钥。
    try { linkSync(tmp, path) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
    try { chmodSync(path, 0o600) } catch { /* Windows ACL 由宿主机管理 */ }
  } catch { throw new Error('无法安全保存 RSA 私钥，请检查私有目录权限；配置未降级为明文。') }
  finally { rmSync(tmp, { force: true }) }
  cached = null
  const saved = rsaKey()
  if (!saved || (importPem && saved.id !== selected.id)) throw problem()
  return saved
}

/** 已显式配置的旧环境密钥保持兼容；新部署无密钥时自动创建 RSA。 */
export function initializeConfigEncryption(input?: EncryptionInput) {
  const mode = input?.mode ?? 'auto'
  if (!['auto', 'generate', 'import'].includes(String(mode))) throw new Error('配置加密方式不正确')
  if (mode === 'import') {
    if (typeof input?.privateKeyPem !== 'string' || !input.privateKeyPem.trim()) throw new Error('请选择 RSA 私钥 PEM 文件')
    provisionRsa(input.privateKeyPem)
  } else if (mode === 'generate' || !legacyKey() || rsaKey()) provisionRsa()
  return configEncryptionStatus()
}

export function sealConfigSecret(plaintext: string, context: string): SealedSecret {
  let rsa = rsaKey()
  const bindings = storedRsaIds()
  if ([...bindings].some(id => !rsa || id !== rsa.id)) throw problem()
  let key: Buffer | null = null
  if (!rsa) { key = legacyKey(context); if (!key) rsa = provisionRsa() }
  key ??= randomBytes(32)
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
  if (rsa) cipher.setAAD(aad(context))
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const sealed = { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }
  if (!rsa) return sealed
  return { ...sealed, version: 2, algorithm: 'RSA-OAEP-256+A256GCM', keyId: rsa.id,
    wrappedKey: publicEncrypt({ key: createPublicKey(rsa.key), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256', oaepLabel: aad(context) }, key).toString('base64') }
}

export function openConfigSecret(value: SealedSecret, context: string): string {
  try {
    let key: Buffer | null
    const v = value as RsaSealed
    if (v.version !== undefined) {
      const rsa = rsaKey()
      if (v.version !== 2 || v.algorithm !== 'RSA-OAEP-256+A256GCM' || !rsa || rsa.id !== v.keyId || typeof v.wrappedKey !== 'string' || v.wrappedKey.length > 2048) throw problem()
      key = privateDecrypt({ key: rsa.key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256', oaepLabel: aad(context) }, Buffer.from(v.wrappedKey, 'base64'))
    } else key = legacyKey(context)
    if (!key || key.length !== 32 || typeof value.tag !== 'string' || Buffer.from(value.tag, 'base64').length !== 16) throw problem()
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(value.iv, 'base64'), { authTagLength: 16 })
    if (v.version === 2) decipher.setAAD(aad(context))
    decipher.setAuthTag(Buffer.from(value.tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8')
  } catch { throw problem() }
}

export function sealConfigString(plaintext: string, context: string): string {
  const value = sealConfigSecret(plaintext, context)
  if ('version' in value) return rsaPrefix + Buffer.from(JSON.stringify(value)).toString('base64url')
  return 'encrypted:aes-256-gcm:' + value.iv + ':' + value.data + ':' + value.tag
}
export function openConfigString(value: string, context: string): string {
  try {
    if (value.startsWith(rsaPrefix)) return openConfigSecret(JSON.parse(Buffer.from(value.slice(rsaPrefix.length), 'base64url').toString('utf8')), context)
    if (value.startsWith('encrypted:')) {
      const [prefix, algorithm, iv, data, tag, ...extra] = value.split(':')
      if (prefix !== 'encrypted' || algorithm !== 'aes-256-gcm' || extra.length || !iv || data === undefined || !tag) throw problem()
      return openConfigSecret({ iv, data, tag }, context)
    }
    return value // 兼容旧版明文，由显式迁移或下一次保存升级。
  } catch { throw problem() }
}

function pendingSecrets() {
  let plaintext = 0, legacy = 0
  for (const { data } of configs()) {
    if (data.skey) plaintext++
    if (data.sealed && data.sealed.version !== 2) legacy++
    for (const k of ['llmKey', 'generationKey']) if (data[k]) {
      if (typeof data[k] === 'string') plaintext++
      else if (data[k].version !== 2) legacy++
    }
    const s = data.oidc?.clientSecret
    if (typeof s === 'string' && s) { if (!s.startsWith('encrypted:')) plaintext++; else if (!s.startsWith(rsaPrefix)) legacy++ }
  }
  return { plaintext, legacy }
}

/** 仅给所有者的元信息；不回传私钥、公钥 PEM、密文或任何业务密钥。 */
export function configEncryptionStatus() {
  let pending = { plaintext: 0, legacy: 0 }, error = ''
  try { pending = pendingSecrets() } catch (e) { error = (e as Error).message }
  try {
    const rsa = rsaKey(), mode = rsa ? 'rsa' : legacyKey() ? 'env-aes' : 'unconfigured'
    if ([...storedRsaIds()].some(id => !rsa || id !== rsa.id)) throw problem()
    return { mode, ready: mode !== 'unconfigured', keyFile: rsa ? keyPath() : null, fingerprint: rsa?.id ?? null,
      managedBy: env('POPX_CONFIG_RSA_PRIVATE_KEY_FILE') ? 'env-file' : rsa ? 'local-file' : legacyKey() ? 'env' : 'none', ...pending, error }
  } catch { return { mode: 'unreadable', ready: false, keyFile: keyPath(), fingerprint: null, managedBy: env('POPX_CONFIG_RSA_PRIVATE_KEY_FILE') ? 'env-file' : 'local-file', ...pending, error: problem().message } }
}

/** 先完整解密校验，再逐文件原子写；不产生明文备份，不修改业务台账或环境变量。 */
export function migrateConfigSecrets() {
  const planned = configs().map(({ path, raw, data }) => {
    if (data.skey || data.sealed) {
      const secret = data.sealed ? openConfigSecret(data.sealed, 'source.skey') : data.skey
      data.sealed = sealConfigSecret(secret, 'source.skey'); delete data.skey
    }
    for (const k of ['llmKey', 'generationKey']) if (data[k]) data[k] = sealConfigSecret(typeof data[k] === 'string' ? data[k] : openConfigSecret(data[k], 'credentials.' + k), 'credentials.' + k)
    if (data.oidc?.clientSecret) data.oidc.clientSecret = sealConfigString(openConfigString(data.oidc.clientSecret, 'oidc.clientSecret'), 'oidc.clientSecret')
    return { path, raw, next: JSON.stringify(data, null, 2) }
  })
  for (const entry of planned) if (readFileSync(entry.path, 'utf8') !== entry.raw) throw new Error('私有配置已被其它进程更新，请重新核对后执行加密迁移')
  let migratedFiles = 0
  for (const { path, raw, next } of planned) {
    if (readFileSync(path, 'utf8') !== raw) throw new Error('配置在迁移中被其它进程更新，已停止后续写入；请核对后继续')
    const tmp = path + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp'
    try { writeFileSync(tmp, next, { flag: 'wx', mode: 0o600 }); renameSync(tmp, path); migratedFiles++ }
    catch { throw new Error('配置迁移未全部写入；已写入文件仍可解密，其余原文件保留。请检查磁盘权限后继续。') }
    finally { rmSync(tmp, { force: true }) }
  }
  return { migratedFiles, ...configEncryptionStatus() }
}
