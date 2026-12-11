/**
 * 后台「AI 渠道」页填的东西，存在 `DATA_DIR/credentials.json`（权限 600）。
 *
 * 大模型（llm）和图片 / 视频 / 音频（generation）**各自**选一个渠道：
 * - `popxtv`：走官方源站（src/source/），BaseURL + skey 存在 `DATA_DIR/source.json`，花的是签发 skey 那个源站账号的余额
 * - `custom`：自己配的 Key + BaseURL，走 gateway/llm.ts（OpenAI 兼容中转）/ gateway/client.ts（PopX 生成网关协议）直连
 * **两个渠道互不回退**：选了哪个就只用哪个，那边失败就报错，不会偷偷换到另一边花另一份钱。
 * 自部署 Qwen、直连 Seedance、BytePlus、POPX_PROVIDERS 插件这些来源只在图片 / 视频选 custom 时生效。
 *
 * 为什么不进 SQLite：config.ts 要读它，而数据层自己 import config.ts，进库就成了循环依赖；
 * 再者诊断脚本会拷库快照，key 不该跟着走。
 *
 * 优先级：环境变量 > 这个文件 > 默认。环境变量配了的那一项，界面上只读。
 * 所以这个文件也不 import config.ts，`DATA_DIR` 照 config 同一条规则自己解析。
 *
 * 读的时候按文件 mtime 判新旧：发布交接时新老两个服务进程并存，一边改了，另一边下一次读就跟上。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { openConfigSecret, sealConfigSecret, type SealedSecret } from './config-encryption.ts'

export type KeyKind = 'generation' | 'llm'
export type Channel = 'popxtv' | 'custom'

/** 每一类 key 认哪几个环境变量，按优先级排。和 config.ts 原来的读法保持一致 */
export const KEY_ENVS: Record<KeyKind, string[]> = {
  generation: ['POPX_GENERATION_API_KEY', 'POPX_API_KEY'],
  llm: ['LLM_API_KEY'],
}
/** 自定义渠道的 BaseURL 认哪个环境变量 */
export const BASE_ENVS: Record<KeyKind, string> = { generation: 'POPX_API_BASE', llm: 'LLM_BASE_URL' }
/** 渠道选择认哪个环境变量（值是 popxtv / custom） */
export const CHANNEL_ENVS: Record<KeyKind, string> = { generation: 'POPX_MEDIA_CHANNEL', llm: 'POPX_LLM_CHANNEL' }
/** 自定义渠道不填地址时用的默认值 */
export const DEFAULT_BASE: Record<KeyKind, string> = { generation: 'https://gpt-image-2.cdn.popx.com', llm: 'https://ai.popx.com/v1' }

/**
 * 直连接口误拿自定义 key 时立即拒绝；源站渠道不能借直连补缺失能力。
 */
export const POPXTV_PENDING: Record<KeyKind, string> = {
  llm: '大模型当前选的是 PopxTV 渠道，此直连接口在源站暂不支持，请使用源站已开放的对话接口',
  generation: '图片 / 视频 / 音频当前选的是 PopxTV 渠道，此直连能力在源站暂不支持，请使用源站已开放的文生接口',
}

interface Stored {
  generationKey?: string | SealedSecret
  llmKey?: string | SealedSecret
  generationBaseUrl?: string
  llmBaseUrl?: string
  generationChannel?: Channel
  llmChannel?: Channel
  updatedAt?: number
}

const file = () => resolve(process.env.DATA_DIR ?? './data', 'credentials.json')

let cache: { path: string; stamp: string; data: Stored } | null = null

function load(): Stored {
  const path = file()
  let stamp: string
  try { const s = statSync(path); stamp = [s.mtimeMs,s.ctimeMs,s.size].join(':') } catch { cache = null; return {} }
  if (cache && cache.path === path && cache.stamp === stamp) return cache.data
  let data: Stored = {}
  try { data = JSON.parse(readFileSync(file(), 'utf8')) as Stored } catch { /* 坏文件当没有，不让服务起不来 */ }
  cache = { path, stamp, data }
  return data
}

const keyField = (kind: KeyKind) => (kind === 'generation' ? 'generationKey' : 'llmKey') as 'generationKey' | 'llmKey'
const baseField = (kind: KeyKind) => (kind === 'generation' ? 'generationBaseUrl' : 'llmBaseUrl') as 'generationBaseUrl' | 'llmBaseUrl'
const channelField = (kind: KeyKind) => (kind === 'generation' ? 'generationChannel' : 'llmChannel') as 'generationChannel' | 'llmChannel'
const env = (k: string) => process.env[k]?.trim() ?? ''
const trimSlash = (u: string) => u.replace(/\/+$/, '')

// ---------------------------------------------------------------- Key

export function envKey(kind: KeyKind): string {
  for (const name of KEY_ENVS[kind]) {
    const v = env(name)
    if (v) return v
  }
  return ''
}

export const fileKey = (kind: KeyKind): string => {
  const field = keyField(kind), value = load()[field]
  if (!value) return ''
  try { return (typeof value === 'string' ? value : openConfigSecret(value, 'credentials.' + field)).trim() } catch { return '' }
}

/** 自定义渠道实际生效的 key：环境变量优先，其次文件。**不看渠道选择** —— 要不要用它由调用方按 channelOf 判 */
export const effectiveKey = (kind: KeyKind): string => envKey(kind) || fileKey(kind)

export function keySource(kind: KeyKind): 'env' | 'file' | 'none' {
  return envKey(kind) ? 'env' : load()[keyField(kind)] ? 'file' : 'none'
}
export const fileKeyUnreadable = (kind: KeyKind) => Boolean(!envKey(kind) && load()[keyField(kind)] && !fileKey(kind))

// ---------------------------------------------------------------- BaseURL

export const envBaseUrl = (kind: KeyKind): string => trimSlash(env(BASE_ENVS[kind]))
export const fileBaseUrl = (kind: KeyKind): string => trimSlash(load()[baseField(kind)]?.trim() ?? '')
export const effectiveBaseUrl = (kind: KeyKind): string => envBaseUrl(kind) || fileBaseUrl(kind) || DEFAULT_BASE[kind]

export function baseUrlSource(kind: KeyKind): 'env' | 'file' | 'default' {
  return envBaseUrl(kind) ? 'env' : fileBaseUrl(kind) ? 'file' : 'default'
}

// ---------------------------------------------------------------- 渠道

function envChannel(kind: KeyKind): Channel | '' {
  const v = env(CHANNEL_ENVS[kind]).toLowerCase()
  return v === 'popxtv' || v === 'custom' ? v : ''
}

/**
 * 这一类走哪个渠道。环境变量 > 后台选的 > 默认。
 * 默认：已经配了自定义 key（老部署）就是 custom，行为不变；什么都没配就是 popxtv。
 */
export function channelOf(kind: KeyKind): Channel {
  // 解密失败仍保留原渠道，不能把失效的自定义凭据当作从未配置而切到源站。
  return envChannel(kind) || load()[channelField(kind)] || (envKey(kind) || load()[keyField(kind)] ? 'custom' : 'popxtv')
}

export function channelSource(kind: KeyKind): 'env' | 'file' | 'default' {
  return envChannel(kind) ? 'env' : load()[channelField(kind)] ? 'file' : 'default'
}

// ---------------------------------------------------------------- 写

function write(data: Stored) {
  const target = file()
  cache = null
  const meaningful = Object.entries(data).some(([k, v]) => k !== 'updatedAt' && v)
  if (!meaningful) { rmSync(target, { force: true }); return }
  const protectedData = { ...data }
  for (const field of ['generationKey','llmKey'] as const) if (typeof protectedData[field] === 'string' && protectedData[field]) protectedData[field] = sealConfigSecret(protectedData[field] as string, 'credentials.' + field)
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  const tmp = target + '.' + process.pid + '.tmp'
  writeFileSync(tmp, JSON.stringify({ ...protectedData, updatedAt: Date.now() }, null, 2), { mode: 0o600 })
  // Windows 上 chmod 只认只读位，失败不影响写入
  try { chmodSync(tmp, 0o600) } catch { /* 同上 */ }
  renameSync(tmp, target)
}

export function saveKey(kind: KeyKind, key: string) {
  write({ ...load(), [keyField(kind)]: key })
}

/** 存自定义渠道的 Key / BaseURL。不给的那一项保持原样 */
export function saveCustom(kind: KeyKind, o: { key?: string; baseUrl?: string }) {
  const next: Stored = { ...load() }
  if (o.key !== undefined) next[keyField(kind)] = o.key
  if (o.baseUrl !== undefined) next[baseField(kind)] = trimSlash(o.baseUrl)
  write(next)
}

export function saveChannel(kind: KeyKind, channel: Channel) {
  write({ ...load(), [channelField(kind)]: channel })
}

/** 清掉文件里这一类自定义渠道的 Key 和 BaseURL。渠道选择不动 */
export function clearKey(kind: KeyKind) {
  const next = { ...load() }
  delete next[keyField(kind)]
  delete next[baseField(kind)]
  write(next)
}

/** 给界面看的打码值：只露前 8 位和后 4 位。太短的 key 只露后 2 位 */
export function maskKey(key: string): string {
  if (!key) return ''
  if (key.length <= 16) return '•'.repeat(Math.max(4, key.length - 2)) + key.slice(-2)
  return key.slice(0, 8) + '••••••••' + key.slice(-4)
}

/** 把一段文字里出现的这把 key 换成打码值。上游报错可能原样回显请求头 */
export const scrub = (text: string, key: string) => (key ? text.split(key).join(maskKey(key)) : text)
