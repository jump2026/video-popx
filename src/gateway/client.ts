import {downloadMediaFile, discardDownload, type DownloadOptions} from './media-download.ts'
import { mediaLimits } from './limits.ts'
import { imageChannelPrice, type ImagePriceInput } from './image-pricing.ts'
import { readFile } from 'node:fs/promises'
import { openAsBlob } from 'node:fs'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import { Readable } from 'node:stream'
import { basename, extname } from 'node:path'
import { config } from '../config.ts'
import { channelOf } from '../credentials.ts'
import { createSourceMedia, discoverSourceAudio, discoverSourceMedia, getSourceMedia, MEDIA_UNAVAILABLE, readSourceOutput, sourceJobAsGateway } from '../source/media.ts'
import { sourceCover, sourceCoverCreate, sourceEnhanceConfig, sourceEnhanceInput, sourceEnhanceQuote, sourceEnhanceSubmit } from '../source/client.ts'
import { uploadSourceFile } from '../source/storage.ts'
import { SourceError } from '../source/errors.ts'
import { resetSourceSnapshots } from '../source/snapshot.ts'
import { channelDenied, channelRank } from './channel-policy.ts'
import { applyOfficialMinimaxH3 } from './minimax.ts'
import { applyOfficialSeedance, applySeedanceChannel, seedanceDrift } from './seedance.ts'
import { qwenProvider } from './qwen-image.ts'
import { byteplusImageProvider } from './byteplus-image.ts'
import { directSeedanceProvider } from './direct-seedance.ts'
import { extraProviders, type GenerationProvider } from './providers.ts'
import { loadProviderPlugins } from './load-providers.ts'
import { getTripoJob } from './tripo.ts'
import type {
  CreateImageInput,
  CreateVideoInput,
  ImageChannel,
  ImageExtraParams,
  ImageOperation,
  ImageJobResult,
  ImageModel,
  Job,
  JobRouting,
  JobStatus,
  VideoModel,
  AudioCapability,
  AudioModel,
  AudioVoice,
  CreateAudioInput,
  CoverPreprocess,
  JobKind,
} from './types.ts'

const TERMINAL: JobStatus[] = ['completed', 'failed']

export class GatewayError extends Error {
  status: number
  code?: string
  body?: unknown

  constructor(message: string, status: number, code?: string, body?: unknown) {
    super(message)
    this.name = 'GatewayError'
    this.status = status
    this.code = code
    this.body = body
  }
  /** 5xx 与网络错误可退避重试；4xx 是调用方的问题，重试没有意义 */
  get retryable() {
    if (['model_temporarily_unavailable', 'channel_unavailable', 'submission_unknown'].includes(this.code ?? '')) return false
    return this.status >= 500 || this.status === 0
  }
}

function authHeaders(): Record<string, string> {
  /*
   * 上游文档与 2026-09-05 实测都只要求 Bearer。曾误把一把已失效的旧 key
   * 当成请求头兼容问题；新 key 单独 Bearer 即为 200，不能据此凭空增加第二套协议。
   */
  return { Authorization: `Bearer ${config.generation.apiKey}` }
}

/**
 * 网关内部路径继续按既有规则拼到 apiBase；候选也可能给绝对地址或 //CDN 地址。
 * 协议先在这里认清，避免把 data:/file: 之类伪装成网关下的一段普通路径。
 */
function requestTarget(path: string): string {
  const raw = path.trim()
  const base = new URL(config.generation.baseUrl)
  if (/^\/\//.test(raw)) return new URL(`${base.protocol}${raw}`).href
  if (/^[a-z][a-z\d+.-]*:/i.test(raw)) {
    const absolute = new URL(raw)
    if (absolute.protocol !== 'https:' && absolute.protocol !== 'http:') {
      throw new GatewayError(`地址协议不受支持：${absolute.protocol}`, 0)
    }
    return absolute.href
  }
  return `${config.generation.baseUrl.replace(/\/$/, '')}/${raw.replace(/^\//, '')}`
}

/**
 * 上游代理的 HTML 错误页 → 一句人话。
 *
 * Cloudflare 的 502 页两三 KB 起，`<title>` 里那行才是有用的
 * （「xixiapi.cc | 502: Bad gateway」）。其余全是 IE 条件注释和内联样式。
 *
 * **不写「可以直接重试」。** 502 是代理回的，请求有没有到上游、上游有没有开始跑，
 * 我们并不知道 —— 只能确定这一次没拿到任务号。要不要重跑是花钱的决定，得由人来做。
 */
function shortenHtmlError(text: string, status: number): string {
  const t = text.trim()
  if (!t.startsWith('<')) return t.slice(0, 300)
  const title = (/<title[^>]*>([^<]*)<\/title>/i.exec(t)?.[1] ?? '').trim()
  const who = title.split('|')[0].trim()
  const tail = status >= 500 ? '，这一次没拿到任务号' : ''
  return `上游${who ? ` ${who} ` : ''}回的是一张错误网页，不是接口结果${tail}`
}

/** 代理出过错之后，这个时间之前一律直连，不让每一段都先白等一次代理 */
let mediaProxyDownUntil = 0
const MEDIA_PROXY_COOLDOWN_MS = 5 * 60_000
/** 代理多久不回响应头就算它坏了。实测正常时首字节 0.4 秒 */
const MEDIA_PROXY_HEADERS_MS = 15_000

/** `config.mediaProxy.hosts` 里列的主机：`.xxx` 后缀匹配，不带点整名匹配 */
function viaMediaProxy(target: string, init: RequestInit): boolean {
  if (!config.mediaProxy.url || Date.now() < mediaProxyDownUntil || (init.method && init.method !== 'GET') || init.body != null) return false
  const url = new URL(target)
  if (url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  return config.mediaProxy.hosts.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h))
}

let mediaProxyAgent: HttpsAgent | undefined

/**
 * 走出网代理拉一次，包成 fetch 的 Response，调用方（media-download.ts 的断点续传）不用分两套。
 * 用的是 Node 24 自带的 `https.Agent({proxyEnv})`，代理地址里的用户名口令它自己会带，不加依赖。
 * 和 fetch 不同的一点：不自动解压 —— 下载那头本来就发 `Accept-Encoding: identity`、见到 content-encoding 就拒。
 */
function proxiedGet(target: string, init: RequestInit, headers: Record<string, string>): Promise<Response> {
  mediaProxyAgent ??= new HttpsAgent({ keepAlive: true, proxyEnv: { HTTPS_PROXY: config.mediaProxy.url } })
  return new Promise((resolve, reject) => {
    const signal = init.signal ?? undefined
    let settled = false
    /*
     * 超时和取消都由这里直接了结，不等 req 的事件：Node 自带代理在隧道还没建好（CONNECT 挂着）时，
     * req.destroy() 一个 error / close 事件都不发（10-16 拿黑洞地址实测，destroy 之后 5 秒毫无动静），
     * 光靠事件的话这个 Promise 永远不结束，下载那头的槽位也永远不还。
     */
    const fail = (e: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(stall)
      signal?.removeEventListener('abort', onAbort)
      reject(e)
      req.destroy(e instanceof Error ? e : undefined)
    }
    const onAbort = () => fail(signal!.reason)
    const req = httpsRequest(target, { method: 'GET', headers, agent: mediaProxyAgent }, (res) => {
      if (settled) { res.destroy(); return }
      settled = true
      clearTimeout(stall)
      // 拿到响应之后的取消照旧要掐断正文；这一段 Node 是会发事件的，Readable.toWeb 会把它变成流的错误
      signal?.removeEventListener('abort', onAbort)
      signal?.addEventListener('abort', () => res.destroy(signal.reason instanceof Error ? signal.reason : new Error('aborted')), { once: true })
      const out = new Headers()
      for (const [k, v] of Object.entries(res.headers)) if (v != null) for (const x of Array.isArray(v) ? v : [v]) out.append(k, x)
      const status = res.statusCode ?? 502
      const body = status === 204 || status === 304 ? null : (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>)
      resolve(new Response(body, { status, statusText: res.statusMessage, headers: out }))
    })
    // 代理地址连不上有时不是秒拒、是一直挂着；不掐的话要等下载那头 30 秒没数据才断，而那时已经来不及退回直连
    const stall = setTimeout(() => fail(new Error(`代理 ${MEDIA_PROXY_HEADERS_MS / 1000} 秒没回响应头`)), MEDIA_PROXY_HEADERS_MS)
    req.on('error', fail)
    if (signal?.aborted) return fail(signal.reason)
    signal?.addEventListener('abort', onAbort, { once: true })
    req.end()
  })
}

/**
 * 启动后自检一次代理（不 await、不抛），结果打一行日志。
 * 线上容器和开发工作站不是同一个环境 —— 10-16 第一版就栽在这：工作站有代理、量着飞快，线上容器的环境里根本没有，
 * 照旧直连。所以「线上到底走没走上」只认这一行，别拿工作站上量的数推断。
 */
export async function probeMediaProxy(): Promise<void> {
  const first = config.mediaProxy.hosts[0]
  if (!config.mediaProxy.url || !first) {
    console.log('[media-proxy] 没配代理（MEDIA_PROXY / HTTPS_PROXY 都空），海外存储取片直连')
    return
  }
  const target = `https://${first.replace(/^\./, '')}/`
  const at = Date.now()
  try {
    const res = await proxiedGet(target, {}, {})
    await res.arrayBuffer()
    console.log(`[media-proxy] 代理可用：${new URL(target).hostname} 回 ${res.status}，${Date.now() - at} ms`)
  } catch (e) {
    mediaProxyDownUntil = Date.now() + MEDIA_PROXY_COOLDOWN_MS
    console.warn(`[media-proxy] 代理不可用，先直连、5 分钟后再试：${String(e)}`)
  }
}

export async function mediaRequest(path: string, init: RequestInit = {}): Promise<Response> {
  if (path.startsWith('/api/source-media/jobs/')) return sourceGateway(() => readSourceOutput(path, init.signal ?? undefined))
  if (channelOf('generation') === 'popxtv') throw new GatewayError('源站暂不支持此生成网关接口，不能改走自定义渠道', 400, 'source_unsupported')
  await loadProviderPlugins()
  let res: Response
  try {
    const target = requestTarget(path)
    const sameOrigin = new URL(target).origin === new URL(config.generation.baseUrl).origin
    const headers = {
      // 任务回包可能给一条绝对 CDN 签名地址。鉴权只带回网关自己，绝不外泄。
      // 自部署的 Qwen、直连的 Seedance（GW / 国际）各是另一个源、另一把钥匙（qwen-image.ts / direct-seedance.ts），
      // 同一个道理：只带回它自己（各 provider 的 authFor 只认自己的源）。国际的素材接口是签名，请求头由调用方带在 init.headers 里
      // 网关没配时同源也不带网关头（没有可带的，取它会抛「还没配置 key」）
      ...(sameOrigin ? (config.generation.configured ? authHeaders() : {}) : providerAuthFor(target) ?? {}),
      ...(init.headers as Record<string, string> | undefined),
    }
    if (viaMediaProxy(target, init)) {
      try {
        res = await proxiedGet(target, init, headers)
      } catch (cause) {
        // 代理自己连不上（不是上游的错）就退回直连：慢，但总比这一轮白等强
        if (init.signal?.aborted) throw cause
        mediaProxyDownUntil = Date.now() + MEDIA_PROXY_COOLDOWN_MS
        console.warn(`[media-proxy] 代理拉取失败，退回直连、5 分钟内不再试：${new URL(target).hostname} ${String(cause)}`)
        res = await fetch(target, { ...init, headers })
      }
    } else {
      res = await fetch(target, { ...init, headers })
    }
  } catch (cause) {
    throw new GatewayError(`网络错误：${String(cause)}`, 0)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let code: string | undefined
    let message = text.slice(0, 500)
    try {
      // 网关的错误体有两种形状：{error:{code,message}} 和 {error:"...", code:"..."}
      const body = JSON.parse(text) as {
        error?: { code?: string; message?: string; details?: unknown; param?: string } | string
        code?: string
        message?: string
        details?: unknown
        /** FastAPI 那种（自部署的 Qwen）：字符串，或 `{message, allowed}`，或 pydantic 的校验错数组 */
        detail?: unknown
        /** 火山那种（直连 OpenGW 的素材接口） */
        ResponseMetadata?: { Error?: { Code?: string; Message?: string } }
      }
      const err = body.error
      const volc = body.ResponseMetadata?.Error
      code = (typeof err === 'object' ? err?.code : undefined) ?? body.code ?? volc?.Code
      const detail = typeof body.detail === 'string' ? body.detail
        : body.detail != null ? JSON.stringify(body.detail).slice(0, 300) : undefined
      message = (typeof err === 'string' ? err : err?.message) ?? body.message ?? detail ?? volc?.Message ?? message
      const details = (typeof err === 'object' ? err?.details : undefined) ?? body.details
      if (typeof err === 'object' && err?.param) message += ' | param=' + err.param
      if (details) message += ` | details=${JSON.stringify(details).slice(0, 300)}`
    } catch {
      // 非 JSON —— 十有八九是上游代理自己的 HTML 错误页（Cloudflare 那种 502）。
      // 原样留 500 个字符的话，最后是整段 <!DOCTYPE html> 糊在画布的卡片上，
      // 用户既看不出发生了什么，也看不出扣没扣点（2026-08-07 真出过）。
      // 只留一句人话，原文还在 body 里，排查照样够用
      message = shortenHtmlError(text, res.status)
    }
    throw new GatewayError(`${res.status} ${code ?? ''} ${message}`.trim(), res.status, code, text)
  }
  return res
}

async function getJson<T>(path: string): Promise<T> {
  const res = await mediaRequest(path)
  return (await res.json()) as T
}

// ---------------------------------------------------------------- 能力发现

export interface Discovery {
  imageModels: ImageModel[]
  imageModelDefault: string | undefined
  videoModels: VideoModel[]
  channels: ImageChannel[]
  imageOperations: ImageOperation[]
  fetchedAt: number
  /**
   * 这一拉里，官方规格和网关报的对不上的地方（`seedance.ts` 逐条比出来的）。
   * 只喂 `catalog.ts` 那份体检报告 —— 网关哪天自己报对了，这里就空了，
   * 那就是把 `seedance.ts` 里对应那条删掉的信号。
   */
  seedanceFixes: string[]
}

let discoveryCache: Discovery | undefined
const DISCOVERY_TTL_MS = 10 * 60 * 1000

/** 后台换了 key 之后调：不同的 key 看得到的模型可能不同，旧清单不能再用 10 分钟 */
export function resetDiscoveryCache(preserveSourceSnapshots = false) {
  discoveryCache = undefined
  audioCache = undefined
  if (!preserveSourceSnapshots) resetSourceSnapshots()
}

/**
 * 所有不经 PopX 网关的生成来源（providers.ts）：内置三个在前，插件注册的在后，顺序就是清单里拼的顺序。
 * **惰性列出，不在模块顶层建数组**：各 provider 文件也 import 本文件，谁先初始化不一定，顶层引用会撞 TDZ
 */
const allProviders = (): GenerationProvider[] => channelOf('generation') === 'custom' ? [qwenProvider, byteplusImageProvider, directSeedanceProvider, ...extraProviders()] : []

async function sourceGateway<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn() } catch (e) {
    if (e instanceof SourceError) throw new GatewayError('源站请求失败（' + e.code + '）：' + e.message
      + (typeof e.extra.jobId === 'string' ? '（任务号 ' + e.extra.jobId + '）' : '')
      + (typeof e.extra.retryAt === 'number' ? '（等待至 ' + new Date(e.extra.retryAt).toISOString() + ' 后手动重试）' : '')
      + (e.requestId ? `（请求编号 ${e.requestId}）` : ''), ['source_timeout', 'source_unreachable'].includes(e.code) ? 0 : e.status, e.code, e.toJSON())
    throw e
  }
}

/** 下载地址是哪个 provider 的源：只有那个 provider 的请求头会带上去，别的源一律不带 */
function providerAuthFor(target: string): Record<string, string> | null {
  for (const p of allProviders()) {
    const h = p.authFor?.(target)
    if (h) return h
  }
  return null
}

/**
 * 模型能力永远从网关拉，不在代码里写死 —— 部署环境可能只启用部分模型，
 * 而且同一模型在不同渠道的点数可以差好几倍。
 *
 * **网关是可选的**（docs/PROVIDERS.md）：没配网关 key 时跳过网关，只用各 provider 拼进来的。
 * 网关和 provider 一条都没有时，照旧抛「还没配置生成服务的 key」——那句话告诉人该去哪儿填，比空清单有用。
 */
export async function discover(force = false): Promise<Discovery> {
  if (channelOf('generation') === 'popxtv') {
    // 原始目录按连接合并在途请求，映射层不再叠一份会漏掉失效凭据/刷新版本的缓存。
    return sourceGateway(() => discoverSourceMedia(force))
  }
  await loadProviderPlugins()
  if (!force && discoveryCache && Date.now() - discoveryCache.fetchedAt < DISCOVERY_TTL_MS) {
    return discoveryCache
  }
  const gateway = config.generation.configured
  const [images, videos, channels, operations] = gateway ? await Promise.all([
    getJson<{ default?: string; items: ImageModel[] }>('/v1/images/models'),
    getJson<{ items: VideoModel[] }>('/v1/videos/models'),
    getJson<{ items: ImageChannel[] }>('/v1/images/channels'),
    // 老网关没有这条时不能拖垮全部模型发现；只降级成“图片操作暂不可用”。
    getJson<{ items: ImageOperation[] }>('/v1/images/operations').catch(() => ({ items: [] })),
  ]) : [{ items: [] as ImageModel[] } as { default?: string; items: ImageModel[] }, { items: [] as VideoModel[] }, { items: [] as ImageChannel[] }, { items: [] as ImageOperation[] }]
  for (const m of images.items) m.limits = mediaLimits(m, 'image')
  // 独立渠道接口遗漏的分档价格，从同次模型目录补齐。
  for (const c of channels.items) {
    const embedded = images.items.flatMap(m => m.channels ?? []).find(x => x.id === c.id)
    c.pointsBySize ??= embedded?.pointsBySize
    c.xaiPricing ??= embedded?.xaiPricing
  }
  /*
   * 不经网关的来源（自部署的 Qwen、国际 Seedream、直连 Seedance、插件）在这儿拼进去：
   * 往下谁都分不出它是网关报的还是拼的，所以下拉、报价、挑渠道和三个入口一处都不用改。
   * 按注册顺序拼，每个 provider 看得到前面已经拼好的（国际 Seedream 照网关同款抄价、直连 Seedance 跟孪生吃同一套覆盖，
   * 都靠这个；直连那几条要在下面的官方规格覆盖之前拼）。
   */
  for (const p of allProviders()) {
    const c = p.catalog?.({ images: images.items, videos: videos.items })
    if (!c) continue
    images.items.push(...(c.images ?? []))
    channels.items.push(...(c.channels ?? []))
    videos.items.push(...(c.videos ?? []))
  }
  if (!gateway && !images.items.length && !videos.items.length) void config.generation.apiKey // 抛那句「还没配置…」
  /*
   * Seedance 那几条按官方规格改正之后才进缓存 —— **三处入口都从这儿拿模型**，
   * 在这一层盖掉，画布 Agent / 用户自带的 AI / CLI 自动是同一组数（见 seedance.ts 文件头）。
   */
  const seedanceFixes = videos.items.flatMap((m) => seedanceDrift(m).map((d) => `${m.id}：${d}`))
  discoveryCache = {
    imageModels: images.items,
    imageModelDefault: images.default,
    videoModels: applyOfficialMinimaxH3(applySeedanceChannel(applyOfficialSeedance(videos.items))).map(m => ({ ...m, limits: mediaLimits(m, 'video') })),
    // Publish usable model membership once so UI, pricing and execution agree.
    // 我们自己停用的「模型 × 渠道」也摘在这儿，理由见 channel-policy.ts 文件头第二条
    channels: channels.items.map(channel => ({
      ...channel,
      models: channel.models.filter(id => !channel.disabledModels?.includes(id) && !channelDenied(id, channel.id)),
    })),
    imageOperations: operations.items,
    fetchedAt: Date.now(),
    seedanceFixes,
  }
  return discoveryCache
}

/**
 * 音频那一族**单独一份缓存、单独一次拉**，不并进 `discover()`。
 *
 * 理由只有一条：老网关没有 `/v1/audio/*`。并进去的话，一次 404 会把图片 / 视频的清单一起拖垮，
 * 而那两份是整套产品的命脉。分开之后音频清单拉不到就是「音频卡暂时接不上」，别的照常。
 * 音色那份 32 KB、303 条，跟模型一起拉一次缓存 10 分钟 —— 画布那个弹窗翻页、筛选全在这份上做，
 * 上游不认 `?page=` / `?type=`（types.ts 的 AudioVoice 上写了）。
 */
export interface AudioDiscovery {
  models: AudioModel[]
  modelDefault: string | undefined
  voices: AudioVoice[]
  fetchedAt: number
}

let audioCache: AudioDiscovery | undefined

export async function discoverAudio(force = false): Promise<AudioDiscovery> {
  if (channelOf('generation') === 'popxtv') {
    return sourceGateway(() => discoverSourceAudio(force))
  }
  if (!force && audioCache && Date.now() - audioCache.fetchedAt < DISCOVERY_TTL_MS) return audioCache
  // 音频目前只有网关这一个来源。没配网关时：别的 provider 一条都没有就照 discover() 的规矩抛「还没配置…」，
  // 有的话音频给空清单，不让图片 / 视频那边一起报错
  if (!config.generation.configured) {
    await discover(force)
    audioCache = { models: [], modelDefault: undefined, voices: [], fetchedAt: Date.now() }
    return audioCache
  }
  const [models, voices, caps] = await Promise.all([
    getJson<{ default?: string; items: AudioModel[] }>('/v1/audio/models'),
    // 音色拉不到不该让模型清单一起没：语音模型少了音色只是选不了嗓子，音乐模型压根不用它
    getJson<{ items: AudioVoice[] }>('/v1/audio/voices').catch(() => ({ items: [] as AudioVoice[] })),
    /* 能力发现（10-24 起读）：seed-audio 的参考条数 / 时长 / 大小上限和 audio_config 取值域只在这儿报。
       同理拉不到不拖垮清单 —— 少了它只是界面上没有上限可印、下单前少一道拦，上游自己还会校验 */
    getJson<{ items: AudioCapability[] }>('/v1/audio/capabilities').catch(() => ({ items: [] as AudioCapability[] })),
  ])
  const capOf = new Map((caps.items ?? []).map((c) => [c.id, c]))
  const list = (models.items ?? []).map((m) => ({ ...m, modes: Array.isArray(m.modes) ? m.modes : [], ...(capOf.has(m.id) ? { capabilities: capOf.get(m.id) } : {}) }))
  /* 默认模型：新建音频卡默认是 Seed Audio 那一档。
     上游报的 default 是 music-3.0；有可用的音频生成模型就先用它，没有才退回上游那条。后台「模型 → 音频」配的默认照旧压过这两样
     （db/index.ts defaultAudioModel，调用方都是先问它）。改在这一处，三入口那九处回落一起跟上 */
  const gen = list.find((m) => !m.modes.includes('speech') && (m.modes.includes('references') || m.modes.includes('text')) && m.available !== false)
  audioCache = {
    models: list,
    modelDefault: gen?.id ?? models.default,
    voices: (voices.items ?? []).map((v) => ({ ...v, id: String(v.id), description: Array.isArray(v.description) ? v.description : [] })),
    fetchedAt: Date.now(),
  }
  return audioCache
}

export async function videoModel(id: string): Promise<VideoModel> {
  const { videoModels } = await discover()
  const m = videoModels.find((v) => v.id === id)
  if (!m) {
    throw new Error(`视频模型 ${id} 当前不可用。可用：${videoModels.map((v) => v.id).join(', ')}`)
  }
  return m
}

/**
 * 按模型 id 列出所有可用图片渠道，**从便宜到贵**排好（定过渠道策略的模型先按策略排，见 channel-policy.ts）。
 *
 * 这是一个列表而不是一个值，因为发现接口的 `available` 只是渠道自己的说法：
 * 报着 available 却直接回「分组 auto 下模型 X 的可用渠道不存在」是常态。
 * 所以下单方要能顺着这张表往下走，而不是第一档挂了就只剩 auto ——
 * auto 同时也是空的时候，那一单就白失败了（见 `pipeline/generate.ts` 的降级链）。
 */
export interface ImageChannelRequirements {
  /** 至少命中其中一个协议；空数组表示没有协议限制。 */
  protocols?: readonly string[]
  /** 是否携带参考图（历史字段名）；与 parentJobId 等继续编辑操作不同。 */
  editing?: boolean
  /** 影响渠道实际价格的图片专属参数。当前目录只有 MJ / NIJI 的速度与 HD 分价。 */
  extra?: Pick<ImageExtraParams, 'speedMode' | 'hd' | 'background' | 'outputFormat'>
}

/**
 * 一条图片渠道对这一单的报价。
 *
 * MJ / NIJI 的 `modelPoints` 是 Relax 默认价；Fast 和 Fast+HD 分别在两张矩阵里。
 * HD 已开启但速度没有对应价时，宁可取 HD 表里最贵的一档，也不能在花钱确认框里低报。
 */
export function imageChannelPoints(
  channel: ImageChannel,
  modelId: string,
  extra: ImagePriceInput = {},
): number | null {
  return imageChannelPrice(channel, modelId, extra)
}

export function imageChannelAcceptsReferences(channel: Pick<ImageChannel, 'supportsEdits' | 'supportsReferenceImages'>): boolean {
  return channel.supportsReferenceImages === true || channel.supportsEdits !== false
}

export async function channelsFor(modelId: string, requirements: ImageChannelRequirements = {}): Promise<string[]> {
  const { channels } = await discover()
  return channels
    .filter((c) => c.available && c.models.includes(modelId))
    .filter((c) => !requirements.protocols?.length || Boolean(c.protocol && requirements.protocols.includes(c.protocol)))
    .filter((c) => !requirements.editing || imageChannelAcceptsReferences(c))
    // 空数组的口径与 imageSizes 一样：渠道不设限；非空才做能力交集。
    .filter((c) => !requirements.extra?.background || !c.backgrounds?.length ||
      c.backgrounds.includes(requirements.extra.background))
    .filter((c) => !requirements.extra?.outputFormat || !c.outputFormats?.length ||
      c.outputFormats.includes(requirements.extra.outputFormat))
    // 定过策略的模型先按策略排（channel-policy.ts），同档之内、以及没定策略的模型，照旧便宜的先上
    .sort((a, b) =>
      channelRank(modelId, a.id) - channelRank(modelId, b.id)
      || (imageChannelPoints(a, modelId, requirements.extra) ?? Infinity)
      - (imageChannelPoints(b, modelId, requirements.extra) ?? Infinity))
    .map((c) => c.id)
}

// ---------------------------------------------------------------- 任务创建

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
}

/** 必须带上正确的 MIME，网关会据此校验素材类型，否则报 invalid_request */
async function appendFile(form: FormData, field: string, path: string) {
  const buf = await readFile(path)
  const type = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream'
  form.append(field, new Blob([buf as unknown as ArrayBuffer], { type }), basename(path))
}

function appendIfSet(form: FormData, key: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  form.append(key, typeof value === 'boolean' ? String(value) : String(value))
}

/**
 * 只收真正有地址的候选；index 是这一批里的稳定身份，不能拿数组下标代替。
 * SSE 的 result 事件可能重复送同一张，最终任务回包也可能再带一次，所以按 index 去重。
 */
function normalizeImageResults(value: unknown): ImageJobResult[] {
  if (!Array.isArray(value)) return []
  const byIndex = new Map<number, ImageJobResult>()
  value.forEach((raw, position) => {
    if (!raw || typeof raw !== 'object') return
    const row = raw as Record<string, unknown>
    const imageUrl = typeof row.imageUrl === 'string' ? row.imageUrl.trim() : ''
    if (!imageUrl) return
    const n = Number(row.index)
    const index = Number.isInteger(n) && n >= 0 ? n : position
    const width = Math.max(0, Math.floor(Number(row.width) || 0))
    const height = Math.max(0, Math.floor(Number(row.height) || 0))
    const availableActions = Array.isArray(row.availableActions)
      ? [...new Set(row.availableActions.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())))]
      : []
    byIndex.set(index, {
      index,
      imageUrl,
      fallbackUrl: typeof row.fallbackUrl === 'string' ? row.fallbackUrl.trim() : undefined,
      backupStatus: typeof row.backupStatus === 'string' ? row.backupStatus : undefined,
      mimeType: typeof row.mimeType === 'string' && row.mimeType ? row.mimeType : 'image/png',
      width,
      height,
      size: typeof row.size === 'string' ? row.size : width && height ? `${width}x${height}` : '',
      availableActions,
      // 上游偶尔把数字/null 混进动作数组；过滤后一条合法动作都没有，就不能画成可操作。
      actionable: row.actionable === true || availableActions.length > 0,
      storageState: row.storageState === 'remote' ? 'remote' : 'local',
    })
  })
  return [...byIndex.values()].sort((a, b) => a.index - b.index)
}

function normalizeJob(raw: Record<string, unknown>): Job {
  const id = (raw.jobId ?? raw.id) as string
  const status = (raw.status ?? 'queued') as JobStatus
  // `channel` 回来的是一份路由记录不是一个渠道名（见 JobRouting）。
  // 一直按 `as string` 收着 —— 类型骗人，谁把它拼进字符串谁得到 [object Object]。
  // 还留着字符串那一支：这是网关的形状，不是标准，哪天换回来别炸
  const routing = (raw.channel && typeof raw.channel === 'object' ? raw.channel : undefined) as
    | JobRouting
    | undefined
  const results = normalizeImageResults(raw.results)
  const declaredCount = Math.max(0, Math.floor(Number(raw.resultCount) || 0))
  // 视频的渠道 id 埋在 parameters 里（有时是一段 JSON 字符串），见 Job.channelId
  let jobParams: Record<string, unknown> = {}
  try { jobParams = (typeof raw.parameters === 'string' ? JSON.parse(raw.parameters) : raw.parameters ?? {}) as Record<string, unknown> } catch { jobParams = {} }
  const channelId = typeof jobParams.seedanceChannelId === 'string' && jobParams.seedanceChannelId ? jobParams.seedanceChannelId : undefined
  const media = raw.media as Job['media']
  const timing = raw.timing as Job['timing']
  return {
    ...(media ? {media: {url: media.url, fallbackUrl: media.fallbackUrl, backupStatus: media.backupStatus,
      ...(typeof media.durationSeconds === 'number' ? {durationSeconds: media.durationSeconds} : {}),
      ...(typeof media.format === 'string' ? {format: media.format} : {}),
      ...(typeof media.size === 'number' ? {size: media.size} : {}),
      ...(typeof media.mimeType === 'string' ? {mimeType: media.mimeType} : {})}} : {}),
    ...(timing ? {timing: {completedAt: timing.completedAt, upstreamCompletedAt: timing.upstreamCompletedAt}} : {}),
    id,
    status,
    model: raw.model as string | undefined,
    channel: routing ? routing.selected || routing.requested || undefined : (raw.channel as string | undefined),
    routing,
    ...(channelId ? { channelId } : {}),
    error: raw.error as Job['error'],
    billing: raw.billing as Job['billing'],
    pricing: raw.pricing as Job['pricing'],
    points: raw.points as number | undefined,
    // 进度四件套。**网关一直在报，是这儿一直没接**（见 Job.progress 上的注释）
    progress: typeof raw.progress === 'number' ? raw.progress : undefined,
    stage: raw.stage as string | undefined,
    message: raw.message as string | undefined,
    elapsedMs: typeof raw.elapsedMs === 'number' ? raw.elapsedMs : undefined,
    ...(results.length ? { results } : {}),
    ...(declaredCount || results.length ? { resultCount: Math.max(declaredCount, results.length) } : {}),
    operation: typeof raw.operation === 'string' ? raw.operation as Job['operation'] : undefined,
    operationParameters: raw.operationParameters && typeof raw.operationParameters === 'object'
      ? raw.operationParameters as Record<string, unknown> : undefined,
    source: raw.source && typeof raw.source === 'object' ? raw.source as Record<string, unknown> : undefined,
    availableActions: raw.availableActions && typeof raw.availableActions === 'object'
      ? raw.availableActions as Record<string, string[]> : undefined,
    actionExpiresAt: typeof raw.actionExpiresAt === 'number' && raw.actionExpiresAt > 0
      ? raw.actionExpiresAt : undefined,
    textOutput: raw.textOutput && typeof raw.textOutput === 'object'
      ? raw.textOutput as Record<string, unknown> : undefined,
    raw,
  }
}

/** Bound upload, response headers and JSON body. Never retry an ambiguous POST. */
async function submitJob(path: string, form: FormData): Promise<Job> {
  const signal = AbortSignal.timeout(120_000)
  try {
    const res = await mediaRequest(path, { method: 'POST', body: form, signal })
    const job = normalizeJob(await res.json() as Record<string, unknown>)
    if (!job.id || job.id === 'undefined' || job.id === 'null') throw new GatewayError('创建响应缺少任务号', 0)
    return job
  } catch (err) {
    if (err instanceof GatewayError) throw err
    throw new GatewayError('创建响应未能确认：' + String(err), 0)
  }
}

export async function createImageJob(input: CreateImageInput): Promise<Job> {
  if (channelOf('generation') === 'popxtv') return sourceGateway(() => createSourceMedia('images', input))
  await loadProviderPlugins()
  // 按模型认，不只按渠道认：换渠道重试的最后一档是不指名渠道，那一单也不能落到网关头上（各 provider 的 ownsImage）
  const owner = allProviders().find((p) => p.createImage && p.ownsImage?.(input))
  if (owner) return owner.createImage!(input)
  const form = new FormData()
  appendIfSet(form, 'clientToken', input.clientToken)
  form.append('prompt', input.prompt)
  appendIfSet(form, 'model', input.model)
  appendIfSet(form, 'channel', input.channel)
  appendIfSet(form, 'operation', input.operation)
  if (input.operationParameters) {
    form.append('operationParameters', JSON.stringify(input.operationParameters))
  }
  appendIfSet(form, 'parentJobId', input.parentJobId)
  appendIfSet(form, 'parentHistoryId', input.parentHistoryId)
  appendIfSet(form, 'sourceJobId', input.sourceJobId)
  appendIfSet(form, 'sourceHistoryId', input.sourceHistoryId)
  appendIfSet(form, 'sourceResultIndex', input.sourceResultIndex)
  appendIfSet(form, 'size', input.size)
  appendIfSet(form, 'quality', input.quality)
  appendIfSet(form, 'background', input.background)
  appendIfSet(form, 'outputFormat', input.outputFormat)
  appendIfSet(form, 'outputCompression', input.outputCompression)
  appendIfSet(form, 'inputFidelity', input.inputFidelity)
  appendIfSet(form, 'aspectRatio', input.aspectRatio)
  appendIfSet(form, 'imageSize', input.imageSize)
  appendIfSet(form, 'speedMode', input.speedMode)
  appendIfSet(form, 'hd', input.hd)
  appendIfSet(form, 'stylize', input.stylize)
  appendIfSet(form, 'chaos', input.chaos)
  appendIfSet(form, 'seed', input.seed)
  appendIfSet(form, 'style', input.style)
  appendIfSet(form, 'draft', input.draft)
  appendIfSet(form, 'referenceMode', input.referenceMode)
  appendIfSet(form, 'sequentialImageGeneration', input.sequentialImageGeneration)
  appendIfSet(form, 'maxImages', input.maxImages)
  appendIfSet(form, 'watermark', input.watermark)
  appendIfSet(form, 'webSearch', input.webSearch)
  /*
   * Verified toolbar operations (for example expression_adjustment and 720_panoramic)
   * carry provider-specific fields alongside the common image contract.
   *
   * **和通用契约重名的键一个都不能再发一遍。** 2026-09-16 花点数验出来的：
   * 720全景那份 requestParams 里带着 ratio / resolution / quality / count，
   * 而同一个表单里通用契约已经发了 aspectRatio / imageSize / quality ——
   * quality 一个是 medium 一个是 high，两条互相打架，
   * 网关每一发都回 `400 channel_parameter_unsupported`，一张都出不来。
   * 同一份快照里的多角度没有这几个键，所以它一直是好的（同日实跑 completed 对照过）。
   * model 早就因为同样的理由被摘掉了（它会把真正要跑的模型顶掉）。
   */
  const DUP_KEYS = new Set(['model', 'ratio', 'resolution', 'quality', 'count', 'aspectRatio', 'imageSize'])
  for (const [key, value] of Object.entries(input.requestParams ?? {})) {
    // `model` is already sent through the common contract above. Protocol
    // snapshots often carry their own model label, but
    // sending that as a second multipart field overrides the real PopX model
    // and produces "不支持的图片模型". Preserve the selected executable
    // model and pass the remaining scene-specific fields only.
    if (!key || value == null || key === 'attachments' || DUP_KEYS.has(key)) continue
    form.append(key, typeof value === 'string' ? value : JSON.stringify(value))
  }
  for (const path of input.attachments ?? []) await appendFile(form, 'attachments[]', path)
  if (input.mask) await appendFile(form, 'mask', input.mask)

  return submitJob('/v1/images/jobs', form)
}

export async function createVideoJob(input: CreateVideoInput): Promise<Job> {
  if (channelOf('generation') === 'popxtv') return sourceGateway(() => createSourceMedia('videos', input))
  await loadProviderPlugins()
  // 按模型认：网关没有的模型（直连 Seedance 的 gw- 那几条等）落到网关头上只会是一单必败的 400
  const owner = allProviders().find((p) => p.createVideo && p.ownsVideo?.(input))
  if (owner) return owner.createVideo!(input)
  const form = new FormData()
  appendIfSet(form, 'clientToken', input.clientToken)
  form.append('model', input.model)
  form.append('prompt', input.prompt)
  appendIfSet(form, 'mode', input.mode)
  appendIfSet(form, 'durationSeconds', input.durationSeconds)
  appendIfSet(form, 'aspectRatio', input.aspectRatio)
  appendIfSet(form, 'resolution', input.resolution)
  appendIfSet(form, 'negativePrompt', input.negativePrompt)
  appendIfSet(form, 'seed', input.seed)
  appendIfSet(form, 'sourceJobId', input.sourceJobId)
  // Seedance 的三个布尔字段必须严格传 true/false
  appendIfSet(form, 'generateAudio', input.generateAudio)
  appendIfSet(form, 'watermark', input.watermark)
  appendIfSet(form, 'webSearch', input.webSearch)
  // 规范字段名。**不要同时送兼容别名 `num_inference_steps`** —— 网关要求两个值一致，
  // 送一个就没有对不上的可能
  appendIfSet(form, 'numInferenceSteps', input.numInferenceSteps)
  // 预置 LoRA 版本。只在模型自报 `loraVariants` 时由 resolveMotion 配出来，
  // 别的模型这一栏恒为 undefined，一个字段都不会多送
  appendIfSet(form, 'loraVariant', input.loraVariant)
  appendIfSet(form, 'firstFrameUrl', input.firstFrameUrl)
  appendIfSet(form, 'lastFrameUrl', input.lastFrameUrl)
  for (const url of input.referenceImageUrls ?? []) form.append('referenceImageUrls[]', url)
  for (const url of input.referenceVideoUrls ?? []) form.append('referenceVideoUrls[]', url)
  for (const url of input.referenceAudioUrls ?? []) form.append('referenceAudioUrls[]', url)
  if (input.firstFrame) await appendFile(form, 'firstFrame', input.firstFrame)
  if (input.lastFrame) await appendFile(form, 'lastFrame', input.lastFrame)
  for (const path of input.referenceImages ?? []) await appendFile(form, 'referenceImages[]', path)
  for (const path of input.referenceVideos ?? []) await appendFile(form, 'referenceVideos[]', path)
  for (const path of input.referenceAudios ?? []) await appendFile(form, 'referenceAudios[]', path)

  return submitJob('/v1/videos/jobs', form)
}

/**
 * 音频下单走 JSON（`types.ts` 的 CreateAudioInput 上记着探出来的形状）。
 * 跟 `submitJob` 一样：**回包拿不到任务号就当没下成，绝不重发** —— 重发是重复扣点。
 * 空值不送：上游把 `text:""` 判成缺字段（400），送一个空串等于替用户下一单必败的。
 */
export async function createAudioJob(input: CreateAudioInput): Promise<Job> {
  if (channelOf('generation') === 'popxtv') return sourceGateway(() => createSourceMedia('audio', input))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== null && v !== '') body[k] = v
  const signal = AbortSignal.timeout(120_000)
  try {
    const res = await mediaRequest('/v1/audio/jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    const job = normalizeJob(await res.json() as Record<string, unknown>)
    if (!job.id || job.id === 'undefined' || job.id === 'null') throw new GatewayError('创建响应缺少任务号', 0)
    return job
  } catch (err) {
    if (err instanceof GatewayError) throw err
    throw new GatewayError('创建响应未能确认：' + String(err), 0)
  }
}

/** 翻唱前置：上传参考音频提取歌词特征，不创建计费音乐任务。 */
export async function createCoverPreprocess(path: string): Promise<CoverPreprocess> {
  if (channelOf('generation') === 'popxtv') {
    const asset = await sourceGateway(() => uploadSourceFile(path))
    return normalizeCoverPreprocess(await sourceGateway(() => sourceCoverCreate(asset, 'oss-cover-' + asset)))
  }
  const form = new FormData()
  await appendFile(form, 'audio', path)
  const res = await mediaRequest('/v1/audio/cover-preprocess', { method: 'POST', body: form, signal: AbortSignal.timeout(120_000) })
  return normalizeCoverPreprocess(await res.json() as Record<string, unknown>)
}

export async function getCoverPreprocess(id: string): Promise<CoverPreprocess> {
  if (channelOf('generation') === 'popxtv') return normalizeCoverPreprocess(await sourceGateway(() => sourceCover(id)))
  const res = await mediaRequest('/v1/audio/cover-preprocess/' + encodeURIComponent(id), { signal: AbortSignal.timeout(30_000) })
  return normalizeCoverPreprocess(await res.json() as Record<string, unknown>)
}

function normalizeCoverPreprocess(raw: Record<string, unknown>): CoverPreprocess {
  const data = raw.data && typeof raw.data === 'object' ? raw.data as Record<string, unknown> : raw
  return {
    id: String(raw.id ?? raw.taskId ?? data.id ?? ''),
    status: String(data.status ?? data.state ?? 'unknown').toLowerCase(),
    lyrics: typeof data.lyrics === 'string' ? data.lyrics : undefined,
    durationSeconds: typeof data.durationSeconds === 'number' ? data.durationSeconds : null,
    error: typeof data.error === 'string' ? data.error : undefined,
  }
}

export async function waitCoverPreprocess(id: string, timeoutMs = 8 * 60_000): Promise<CoverPreprocess> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const current = await getCoverPreprocess(id)
    if (['succeeded', 'success', 'completed', 'done', 'failed', 'error'].includes(current.status)) return current
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
  throw new GatewayError('翻唱参考音频预处理超时，未创建音乐任务', 0)
}

// ---------------------------------------------------------------- 轮询与下载

export async function getJob(kind: JobKind, jobId: string): Promise<Job> {
  if (jobId.startsWith('pj_')) return sourceGateway(() => getSourceMedia(jobId))
  if (channelOf('generation') === 'popxtv') throw new GatewayError('此任务不属于 PopxTV 源站，不能改走自定义渠道查询', 400, 'source_unsupported')
  await loadProviderPlugins()
  // 任务号前缀就是来源：重启续收、巡检手上只有一个 jobId，靠它找回该去问谁
  // 按任务号前缀认领：各 provider 下单时带自己的前缀，重启续收和巡检也走这条
  const owner = allProviders().find((p) => p.ownsJob(kind, jobId))
  if (owner) return owner.getJob(kind, jobId)
  if (kind === 'models3d') return getTripoJob(jobId)
  return normalizeJob(await (await mediaRequest(`/v1/${kind}/jobs/${jobId}`, {signal: AbortSignal.timeout(10_000)})).json() as Record<string, unknown>)
}

export interface WaitOptions {
  /** 单次任务最长等待时间 */
  timeoutMs?: number
  onProgress?: (job: Job) => void
  signal?: AbortSignal
}

/**
 * 轮询到终态。用轮询而不是 SSE：长任务下轮询更抗断线，
 * 而且失败后可以凭 jobId 继续查，不会重复创建任务（重复创建 = 重复扣点）。
 */
export async function waitForJob(
  kind: JobKind,
  jobId: string,
  opts: WaitOptions = {},
): Promise<Job> {
  const timeoutMs = opts.timeoutMs ?? 20 * 60 * 1000
  const started = Date.now()
  let delay = 2000
  let consecutiveErrors = 0

  for (;;) {
    /**
     * 中止的是**等待**，不是任务。这两件事在这一层永远不是同一件：
     * 网关没有取消接口（我们也没有任何地方调它），单已经下出去了，
     * 它会照常跑完、照常扣点，产物由巡检凭 jobId 收回来。
     *
     * 所以这句话以前写「已取消」是错的，代价 2026-08-17 付过一次：
     * 用户的流被反代掐断 → `res.on('close')` abort → 这里抛「已取消」→
     * 产物 `error` 记成「已取消」→ `run_node` 回给模型 `{状态:running, 说明:已取消}` →
     * Agent 对用户说「任务已取消，没有成片，也没扣点」。而真相是两条 10 点的视频
     * 分别在 8 分钟后跑完并扣了点；用户信了那句话让它「改改再跑」，于是多下了一单。
     * 一个词的措辞，直接变成 10 点的重复扣费。
     */
    if (opts.signal?.aborted) {
      throw new Error(`不等了：任务 ${jobId} 还在网关跑（没有取消，jobId 已留着，稍后自动收回来），别重新下单`)
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`任务 ${jobId} 超时（${Math.round(timeoutMs / 1000)}s），jobId 已保留，可稍后再查`)
    }
    try {
      const job = await getJob(kind, jobId)
      consecutiveErrors = 0
      opts.onProgress?.(job)
      if (TERMINAL.includes(job.status)) return job
    } catch (err) {
      // 查询失败不等于任务失败，退避后继续查；连续失败太多次才放弃
      if (err instanceof GatewayError && !err.retryable) throw err
      if (++consecutiveErrors >= 6) throw err
    }
    await new Promise((r) => setTimeout(r, delay))
    delay = Math.min(delay * 1.4, 3000)
  }
}

export async function downloadArtifact(
  kind: JobKind, jobId: string, imageUrl?: string, signal?: AbortSignal, options: DownloadOptions = {},
): Promise<Uint8Array> {
  if (jobId.startsWith('pj_') && !imageUrl) imageUrl = (await getJob(kind, jobId)).media?.url
  const path = await downloadMediaFile(kind, jobId, imageUrl, signal, options)
  try { return await readFile(path) } finally { await discardDownload(path) }
}

/** 从任务终态里取出实际扣点。视频在 billing.chargedPoints，图片在 pricing 里。 */
export function chargedPoints(job: Job): number | undefined {
  return (
    job.billing?.chargedPoints ??
    job.pricing?.chargedPoints ??
    job.billing?.reservedPoints ??
    job.pricing?.reservedPoints ??
    job.points
  )
}

/** 任务终态里那句原文，还没整过形。判「是不是一张图塞错了字段」要用它 */
function rawJobError(job: Job): string {
  if (!job.error) return ''
  if (typeof job.error === 'string') return job.error
  return [job.error.code, job.error.message, job.error.details ? JSON.stringify(job.error.details) : '', job.error.param ? 'param=' + job.error.param : ''].filter(Boolean).join(': ')
}

/**
 * 上游把**图片本身**塞进了 error 字段：`![image](data:image/jpeg;base64,…)`。
 *
 * 2026-08-17 实测：gemini-3.1-flash-image 这么回过一次，
 * 于是那条产物行 status=failed、error 里躺着 857929 个字符的 base64
 * （一张 640 KB 的 JPEG，C2PA 元数据都在），画布上是一句「失败」，
 * 用户重点一次、换回 ip233 才拿到图 —— 图其实第一次就出来了，是我们扔掉的。
 *
 * 所以这儿把它捡回来（`collect` 会当成交付落盘）。捡不回来至少别把这 858 KB
 * 原样写进 error 列：那一列是给人看的，也是每次读产物都要带出来的。
 */
export function inlineImage(job: Job): { bytes: Uint8Array; ext: string } | null {
  const m = /data:image\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)/i.exec(rawJobError(job))
  if (!m) return null
  try {
    const bytes = new Uint8Array(Buffer.from(m[2].replace(/\s+/g, ''), 'base64'))
    // 太小的不是交付物（错误图标、占位图那种），别拿它冒充这一单的结果
    if (bytes.length < 4096) return null
    return { bytes, ext: m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase() }
  } catch {
    return null
  }
}

/**
 * 任务失败那句话，**整过形**才往外给。
 *
 * 两种形状原样存下去都是灾难，两种都是 2026-08-17 从库里数出来的：
 *
 *   - `<!DOCTYPE html>` 开头的 Cloudflare 错误页（同一天 3 次，各存 500 字符）——
 *     用户在卡片上看到的是一段 HTML，而且这句话不像任何一条渠道错误，
 *     `isChannelUnavailable` 认不出来，于是**降级链一次都没跑** ——
 *     他自己重点一下反而成了，因为那一下才轮到别的渠道。
 *   - `![image](data:image/…;base64,…)`（858 KB）—— 见 `inlineImage`。
 *
 * 整形之后两句都带着「上游」，正好落进 CHANNEL_DOWN 那条 `/上游/`，
 * 换一条渠道再试就是对的处理。
 */
export function jobErrorMessage(job: Job): string {
  const raw = rawJobError(job)
  if (!raw) return '任务失败（网关未返回原因）'
  // 传 0 是有意的：任务号是拿到了的（不然不会有终态可读），
  // 别带上 shortenHtmlError 给 5xx 准备的那句「这一次没拿到任务号」
  if (/^\s*</.test(raw) || /<!DOCTYPE\s+html/i.test(raw)) return shortenHtmlError(raw, 0)
  if (/data:image\/[a-z0-9.+-]+;base64,/i.test(raw)) {
    return '上游把图片直接塞在错误字段里（data URL），不是任务结果'
  }
  // Wrappers often put the actual rejection AFTER asset metadata/signed URLs.
  // The old first-500 cut hid copyright/duration errors and turned them into
  // "unknown" failures. Omit URLs before bounding storage, and retain both ends
  // for oversized text. Never publish media credentials in an error detail.
  const safe = raw.replace(/https?:\/\/[^\s"<>\\]+/gi, '[媒体地址已省略]')
  const cap = 16_384
  return safe.length > cap
    ? safe.slice(0, cap / 2) + `…（中间省略，脱敏后 ${safe.length} 字符）…` + safe.slice(-cap / 2)
    : safe
}

/** 高清增强 API：准备输入、报价、创建任务。参数完全由上游配置决定。 */
export async function enhanceConfig(): Promise<Record<string, unknown>> {
  if (channelOf('generation') === 'popxtv') return sourceGateway(sourceEnhanceConfig)
  const response=await mediaRequest('/v1/videos/enhance/config',{signal:AbortSignal.timeout(30_000)})
  return await response.json() as Record<string,unknown>
}
export async function prepareVideoEnhance(input: { sourceJobId?: string; sourceHistoryId?: string; sourceUrl?: string }): Promise<Record<string, unknown>> {
  return postJson('/v1/videos/enhance/inputs', input)
}
/** Upload an owned local source without publishing its private media URL. */
export async function uploadVideoEnhance(path: string): Promise<Record<string, unknown>> {
  if (channelOf('generation') === 'popxtv') {
    const asset = await sourceGateway(() => uploadSourceFile(path))
    return sourceGateway(() => sourceEnhanceInput(asset, 'oss-enhance-' + asset))
  }
  const form = new FormData()
  form.append('video', await openAsBlob(path, { type: 'video/mp4' }), basename(path))
  const response = await mediaRequest('/v1/videos/enhance/inputs', { method: 'POST', body: form, signal:AbortSignal.timeout(180_000) })
  return await response.json() as Record<string, unknown>
}
export async function quoteVideoEnhance(inputId: string, parameters: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  if (channelOf('generation') === 'popxtv') return sourceGateway(() => sourceEnhanceQuote(inputId, parameters))
  return postJson('/v1/videos/enhance/quote', { inputId, parameters })
}
export async function createVideoEnhance(inputId: string, parameters: Record<string, unknown>, clientToken: string, expectedReservedPointsMilli?: number): Promise<Job> {
  if (channelOf('generation') === 'popxtv') {
    const raw = await sourceGateway(() => sourceEnhanceSubmit({ inputId, parameters, ...(expectedReservedPointsMilli == null ? {} : { expectedReservedPointsMilli }) }, clientToken))
    return sourceJobAsGateway(raw)
  }
  return normalizeJob(await postJson<Record<string, unknown>>('/v1/videos/enhance/jobs', { inputId, parameters, clientToken, ...(expectedReservedPointsMilli == null ? {} : { expectedReservedPointsMilli }) }))
}
async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await mediaRequest(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal:AbortSignal.timeout(60_000) })
  return (await res.json()) as T
}
