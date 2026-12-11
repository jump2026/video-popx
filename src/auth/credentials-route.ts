/**
 * 后台「AI 渠道」页的接口。大模型（llm）和图片 / 视频 / 音频（generation）各自选渠道：
 *
 *   GET    /api/admin/credentials              两类各自的渠道、自定义渠道的打码 key 和地址、源站连接状态
 *   PUT    /api/admin/credentials              { kind, channel }：切渠道（popxtv / custom）
 *                                              { kind, key?, baseUrl? }：存自定义渠道。先拿它去上游试一发，通过了才存
 *   DELETE /api/admin/credentials/<kind>       清掉文件里存的自定义 key 和地址
 *
 * PopxTV 渠道的 BaseURL + skey 不经这里，走 /api/source/*（src/api/source.ts），两类共用一份源站连接。
 *
 * 只给超管，而且只认网页会话：令牌（用户自己的 AI）连读都不行 —— 打码值不算机密，但没有理由让 AI 碰。
 * 完整 key 不进响应、不进日志；上游报错原文先过一遍 scrub 再往外给。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { config } from '../config.ts'
import {
  BASE_ENVS, baseUrlSource, CHANNEL_ENVS, channelOf, channelSource, clearKey, DEFAULT_BASE, effectiveBaseUrl, effectiveKey,
  KEY_ENVS, keySource, fileKeyUnreadable, maskKey, saveChannel, saveCustom, scrub, type Channel, type KeyKind,
} from '../credentials.ts'
import { resetDiscoveryCache } from '../gateway/client.ts'
import { resetPricingCache } from '../gateway/llm.ts'
import { DEFAULT_SOURCE_BASE, publicStatus } from '../source/config.ts'
import { isSuper } from '../domain/perm.ts'
import type { User } from '../db/index.ts'
import { initializeConfigEncryption, migrateConfigSecrets, type EncryptionInput } from '../config-encryption.ts'

interface Ctx {
  req: IncomingMessage
  res: ServerResponse
  path: string
  method: string
  me: User | null
  viaToken: boolean
  readJson: <T>(req: IncomingMessage, maxBytes?: number) => Promise<T>
  json: (res: ServerResponse, data: unknown, status?: number) => void
}

const KINDS: KeyKind[] = ['llm', 'generation']
const CHANNELS: Channel[] = ['popxtv', 'custom']
const LABEL: Record<KeyKind, string> = { llm: '大模型（画布助手 / 拉片 / 剧本 / 文本）', generation: '图片 / 视频 / 音频' }
/** 自定义渠道对方要说的协议，界面上照印 */
const PROTOCOL: Record<KeyKind, string> = { llm: 'OpenAI 兼容接口（/v1/responses、/v1/chat/completions、/v1/models）', generation: 'PopX 生成网关协议（/v1/images、/v1/videos、/v1/audio）' }

function describe(kind: KeyKind) {
  return {
    kind, label: LABEL[kind], protocol: PROTOCOL[kind],
    channel: channelOf(kind), channelSource: channelSource(kind), channelEnv: CHANNEL_ENVS[kind],
    custom: {
      keySource: keySource(kind), keyEnvs: KEY_ENVS[kind], masked: maskKey(effectiveKey(kind)),
      unreadable: fileKeyUnreadable(kind),
      baseUrl: effectiveBaseUrl(kind), baseUrlSource: baseUrlSource(kind), baseUrlEnv: BASE_ENVS[kind], defaultBaseUrl: DEFAULT_BASE[kind],
    },
  }
}

const snapshot = () => ({ mode: config.mode, items: KINDS.map(describe), source: publicStatus(), defaultSourceBaseUrl: DEFAULT_SOURCE_BASE })

/**
 * 自定义渠道的地址。只认 http(s) 根地址或带路径的 API 根，不许带账号密码、查询串。
 * **不拦内网**：自定义渠道本来就常是本机的 Ollama / 自部署中转，这个设置只有所有者能改。
 */
function customBaseUrl(raw: string): string {
  const s = raw.trim()
  if (!s || s.length > 300) throw new Error('地址为空或太长')
  let u: URL
  try { u = new URL(s) } catch { throw new Error('地址不是合法的 URL') }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('地址必须以 http:// 或 https:// 开头')
  if (u.username || u.password) throw new Error('地址里不能带账号密码')
  if (u.search || u.hash) throw new Error('地址不要带参数')
  return (u.origin + u.pathname).replace(/\/+$/, '')
}

/**
 * 拿这一份 key + 地址打一发只读接口：生成网关问模型清单，中转问 /models。两条都不扣费。
 */
async function verify(kind: KeyKind, key: string, baseUrl: string): Promise<string | null> {
  const url = kind === 'generation' ? `${baseUrl}/v1/images/models` : `${baseUrl}/models`
  let r: Response
  try {
    r = await fetch(url, { headers: { authorization: `Bearer ${key}` }, redirect: 'manual', signal: AbortSignal.timeout(15_000) })
  } catch (e) {
    return scrub(`连不上 ${new URL(url).host}：${e instanceof Error ? e.message : String(e)}`, key)
  }
  if (r.ok) return null
  const body = scrub((await r.text().catch(() => '')).slice(0, 300), key)
  if (r.status >= 300 && r.status < 400) return `上游回了跳转（${r.status}），检查地址是否写全`
  if (r.status === 401 || r.status === 403) return `上游不认这把 key（${r.status}）${body ? '：' + body : ''}`
  if (r.status === 404) return `上游没有 ${new URL(url).pathname}（404），检查地址${kind === 'llm' ? '是否带了 /v1' : '是否是生成网关的根地址'}`
  return `上游返回 ${r.status}${body ? '：' + body : ''}`
}

/** key 里不该有空白和控制字符；长度给个宽松的上下限，挡住把整段说明文字粘进来的情况 */
const plausible = (k: string) => k.length >= 8 && k.length <= 512 && !/[\s\x00-\x1f\x7f]/.test(k)

const resetCaches = () => { resetDiscoveryCache(); resetPricingCache() }

export async function credentialsRoute(c: Ctx): Promise<void> {
  const { res, json } = c
  res.setHeader('cache-control', 'no-store')
  if (!c.me) return json(res, { error: '未登录', login: '/oauth/login' }, 401)
  if (c.viaToken) return json(res, { error: '令牌不能读写 AI 渠道，请在网页上登录后操作' }, 403)
  if (!isSuper(c.me)) return json(res, { error: '只有所有者能管理 AI 渠道' }, 403)
  const who = c.me.username || c.me.sub

  if (c.path === '/api/admin/credentials' && c.method === 'GET') return json(res, snapshot())

  if (c.path === '/api/admin/credentials/encryption' && c.method === 'POST') {
    if (!String(c.req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return json(res, { error: '只接受 JSON' }, 415)
    const input = await c.readJson<EncryptionInput>(c.req, 49_152).catch(() => null)
    if (!input || typeof input !== 'object' || Array.isArray(input)) return json(res, { error: '配置加密请求格式不对' }, 400)
    try {
      initializeConfigEncryption(input)
      // 保留运维兼容接口；安装后的网页不再配置加密，也不下发服务器文件路径。
      const { keyFile: _keyFile, ...encryption } = migrateConfigSecrets()
      resetCaches()
      return json(res, { ok: true, ...snapshot(), encryption })
    } catch (e) { return json(res, { error: e instanceof Error ? e.message : '配置加密失败，原配置保留' }, 422) }
  }

  if (c.path === '/api/admin/credentials' && c.method === 'PUT') {
    if (!String(c.req.headers['content-type'] ?? '').includes('application/json')) return json(res, { error: '只接受 JSON' }, 415)
    const b = await c.readJson<{ kind?: unknown; channel?: unknown; key?: unknown; baseUrl?: unknown }>(c.req, 4096).catch(() => null)
    const kind = b?.kind as KeyKind
    if (!KINDS.includes(kind)) return json(res, { error: 'kind 只能是 llm 或 generation' }, 400)

    // ---- 切渠道
    if (b?.channel !== undefined) {
      const channel = b.channel as Channel
      if (!CHANNELS.includes(channel)) return json(res, { error: 'channel 只能是 popxtv 或 custom' }, 400)
      if (channelSource(kind) === 'env') {
        return json(res, { error: `这一项的渠道由环境变量 ${CHANNEL_ENVS[kind]} 管理，界面上改不了`, ...snapshot() }, 409)
      }
      saveChannel(kind, channel)
      resetCaches()
      console.log(`[credentials] ${who} 把${LABEL[kind]}切到${channel === 'popxtv' ? ' PopxTV ' : '自定义'}渠道`)
      return json(res, { ok: true, ...snapshot() })
    }

    // ---- 存自定义渠道的 key / 地址
    const keyIn = typeof b?.key === 'string' ? b.key.trim() : ''
    const baseIn = typeof b?.baseUrl === 'string' ? b.baseUrl.trim() : ''
    if (!keyIn && !baseIn) return json(res, { error: 'key 和地址至少填一项' }, 400)
    if (keyIn && !plausible(keyIn)) return json(res, { error: '这不像一把 key：长度 8–512，不含空格和换行' }, 400)
    if (keyIn && keySource(kind) === 'env') {
      return json(res, { error: `key 由环境变量 ${KEY_ENVS[kind].join(' / ')} 管理，界面上改不了。要改请改环境变量后重启`, ...snapshot() }, 409)
    }
    if (baseIn && baseUrlSource(kind) === 'env') {
      return json(res, { error: `地址由环境变量 ${BASE_ENVS[kind]} 管理，界面上改不了。要改请改环境变量后重启`, ...snapshot() }, 409)
    }
    let baseUrl: string
    try { baseUrl = baseIn ? customBaseUrl(baseIn) : effectiveBaseUrl(kind) } catch (e) {
      return json(res, { error: e instanceof Error ? e.message : String(e) }, 400)
    }
    const key = keyIn || effectiveKey(kind)
    if (!key) return json(res, { error: '还没有 key：这一次连 key 一起填' }, 400)
    const problem = await verify(kind, key, baseUrl)
    if (problem) return json(res, { error: '没有保存：' + problem, ...snapshot() }, 422)
    saveCustom(kind, { ...(keyIn ? { key: keyIn } : {}), ...(baseIn ? { baseUrl } : {}) })
    resetCaches()
    console.log(`[credentials] ${who} 更新了${LABEL[kind]}的自定义渠道（${baseUrl}${keyIn ? `，key ${maskKey(keyIn)}` : ''}）`)
    return json(res, { ok: true, ...snapshot() })
  }

  const m = /^\/api\/admin\/credentials\/(generation|llm)$/.exec(c.path)
  if (m && c.method === 'DELETE') {
    const kind = m[1] as KeyKind
    if (keySource(kind) === 'env') return json(res, { error: `这一项由环境变量 ${KEY_ENVS[kind].join(' / ')} 管理，界面上清不掉`, ...snapshot() }, 409)
    clearKey(kind)
    resetCaches()
    console.log(`[credentials] ${who} 清除了${LABEL[kind]}的自定义 key 和地址`)
    return json(res, { ok: true, ...snapshot() })
  }

  return json(res, { error: '未找到' }, 404)
}
