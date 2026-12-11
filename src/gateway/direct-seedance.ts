/**
 * 直连 Seedance：**不经 PopX 网关的视频来源**（图片那边的先例是 qwen-image.ts）。两家，一套代码：
 *
 *   GW    —— OpenGW 中转（用户 10-16 给的「豆包视频官方兼容」+「素材」两份文档），视频和素材库都是 Bearer。
 *   国际  —— BytePlus ModelArk 官方海外。视频是 Bearer（API Key）；素材库是管理面接口，只认 AK/SK 签名。
 *
 * 为什么要直连：网关那几条 `opengw-dreamina-*` / `dreamina-*` 背后就是这两家，但网关不走素材库 ——
 * 首帧 / 参考图里有人物，提交阶段就被拒，原因还被网关吞成「稍后重试」（memory：opengw-25-rejects-people-images）。
 * 官方给的路是**素材库**：图先建成素材（`CreateAsset`，组类型 `AIGC` = 虚拟人像），审过之后生成时拿 `asset://ID` 引用。
 * 用户 10-16 拍板：首帧 / 尾帧 / 参考图**一律先入库**，用户上传的图也入（他知道上传真人照片会被登记成虚拟人像的风险）。
 * 同一张图按内容哈希只入库一次。**素材只收公网 http(s) 地址**，参考视频也一样 —— 文件先传开放存储，拿签名外链喂给上游。
 * 2026-10-19 起**参考视频也入库**（`videoRef`）：带写实人脸的视频给外链，会连累同一单里已入库的人物图一起被判真人。
 * **素材库调得动就只走素材库，不退回外链**（10-19 晚用户：「既然接了正确的方法，就不能有机会退回会报错的上传方法，不管哪个渠道」）——
 * 入不了库（规格不合、审核没过、建不成）就在下单前停下、说清原因、不扣点。退回外链只会把真原因换成一句「真人」：
 * 当晚国际三单都是参考视频入库审核没过（内容敏感），退回外链后被出片接口判成真人。
 *
 * 接法照 Qwen 那次：在 `discover()` 出口拼进模型，下拉、报价、挑模型、画布 Agent / 用户自带的 AI / CLI 读的是同一份，
 * 三个入口自动一致。剩下几处靠任务号前缀分流（`gw-` / `intl-`）：下单（`createVideoJob`）、轮询（`getJob`，
 * 重启续收和巡检也走它）、请求头（`mediaRequest` 认出源才带那一家的钥匙）。成片地址是上游 TOS 的签名链接，下载不用分流。
 *
 * **价：照网关里的孪生。** 每条直连模型对着网关目录里同一个上游、同一版本的那条（GW → `opengw-dreamina-*`，
 * 国际 → `dreamina-*`），能力和分档单价每次现抄，不写死；孪生下架就不列（没价可照，就不能收钱）。
 * 上游不回点数，由这里替它算：成功按回包里**真实的**时长 × 清晰度那一档 × 有没有参考视频，失败 0。
 *
 * 角标：模型报 `channelLabel`，资质胶囊照 `modelChan` 自动画成「GW」「国际」，跟网关那几条分得开（用户定的两个简称）。
 * 国际那几条默认「仅认证用户」（跟网关官方海外那几条一样，用户 10-16 拍板）：服务启动时给没配过的补一行
 * model_prefs（`directCertifiedDefaults`，server.ts 启动段），后台改过就以后台为准。
 */
import { execFile } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { promisify } from 'node:util'
import { config } from '../config.ts'
import { discover, GatewayError, mediaRequest } from './client.ts'
import { videoPoints } from './params.ts'
import type { CreateVideoInput, Job, JobStatus, VideoModel } from './types.ts'
import type { GenerationProvider } from './providers.ts'

/** 我们的 id → 上游模型名 + 网关目录里的孪生（能力和价从它抄） */
interface DirectModel {
  id: string
  upstream: string
  twin: string
}

interface Provider {
  /** 日志、缓存文件名用 */
  key: 'gw' | 'intl'
  /** 资质胶囊上的字（channelLabel） */
  label: string
  channel: string
  jobPrefix: string
  models: DirectModel[]
  certifiedByDefault: boolean
  configured(): boolean
  /** 素材库调得动没有。调不动就不入库，图直接给外链（国际只有 API Key 时） */
  assetsReady(): boolean
  /** 钥匙指纹：换了钥匙就是另一个账户，旧素材 ID 不认，缓存整份作废 */
  account(): string
  videoBase(): string
  videoKey(): string
  /** 这个上游模型下单时 `model` 填什么：配了自定义推理接入点就填接入点 ID（国际 10-19 起，官方白名单挂在接入点上），否则模型名 */
  target?(upstream: string): string
  /** 素材接口的地址和请求头（Bearer 或签名） */
  assetRequest(action: string, body: string): { url: string; headers: Record<string, string> }
}

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()
const ASSET_VERSION = '2024-01-01'

/*
 * ---- GW（OpenGW）----
 * 上游名是 `dreamina-*`，不是文档示例里的 `doubao-*`。10-16 拿空 content 探的（不建任务、不花钱）：
 * dreamina 三条都过了路由、回 400「content is required」；doubao-seedance-2-0 / 2-5 回 503 `model_not_found`。
 * 它的 `/v1/models` 回空列表，只能这样探。
 * **2.0 Fast 先不列**：真下单时它转成内部的 `dreamina-seedance-2-0-fast-hc`，回「No available channel … under group default
 * (distributor)」—— 这把钥匙的分组里没它的渠道。OpenGW 那边开了渠道再加回来：
 *   { id: 'gw-seedance-2-0-fast-260128', upstream: 'dreamina-seedance-2-0-fast-260128', twin: 'opengw-dreamina-seedance-2-0-fast-260128' },
 * 同日真跑通（scripts/probe-direct-seedance.ts）：2.5 写实人像当首帧 327 秒成片、2.0 写实人像当参考图 274 秒成片，人都对得上。
 * id 里留着官方版本片段（`seedance-2-0-` / `seedance-2-5-260628`），seedance.ts 的官方规格覆盖、limits.ts 的素材闸、
 * supportsVideoEdit 都按这个片段认，直连自动吃同一套。
 */
const GW: Provider = {
  key: 'gw',
  label: 'GW',
  channel: 'gw_direct',
  jobPrefix: 'gw-',
  models: [
    { id: 'gw-seedance-2-0-260128', upstream: 'dreamina-seedance-2-0-260128', twin: 'opengw-dreamina-seedance-2-0-260128' },
    { id: 'gw-seedance-2-5-260628', upstream: 'dreamina-seedance-2-5-260628', twin: 'opengw-dreamina-seedance-2-5-260628' },
  ],
  certifiedByDefault: false,
  configured: () => Boolean(config.opengw.apiKey),
  assetsReady: () => Boolean(config.opengw.apiKey),
  account: () => sha256(config.opengw.apiKey).slice(0, 12),
  videoBase: () => config.opengw.baseUrl.replace(/\/$/, ''),
  videoKey: () => config.opengw.apiKey,
  assetRequest: (action) => ({
    url: `${config.opengw.baseUrl.replace(/\/$/, '')}/?Action=${action}&Version=${ASSET_VERSION}`,
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${config.opengw.apiKey}` },
  }),
}

/*
 * ---- 国际（BytePlus ModelArk 官方海外）----
 * 10-16 拿空 content 探过：dreamina-seedance-2-5 / 2-0 / 2-0-fast / 2-0-mini 四条都回 400「content field cannot be empty」，
 * 不存在的名字回 404 InvalidEndpointOrModel.NotFound —— 四条都开着。用户要四条全接。
 * 素材库：`ark.ap-southeast-1.byteplusapi.com` 和 `open.byteplusapi.com` 都认 ListAssetGroups，
 * 拿 API Key 去调回「InvalidAuthorization: Invalid 'Authorization' header」—— 要 AK/SK 签名（下面 byteplusSign）。
 * 数据面 `ark.ap-southeast.bytepluses.com` 对任何路径（连 /api/v3/assets 这种不存在的）都回空的 200，那是兜底页，不是素材接口。
 *
 * **用户 10-16 定：先只用 API Key，不要 AK/SK。** 所以国际现在不入库，图直接给开放存储的外链。依据是库里网关那几条
 * 官方海外 dreamina-*（同一个上游）：带图的约 370 单里因「may contain real person」被拒的只有 7 单
 * （对照官方国内 ark-doubao-* 是 105 单）—— 官方海外本来就很少拦 AI 人像。哪天 .env 里补上
 * BYTEPLUS_ACCESS_KEY_ID / BYTEPLUS_SECRET_ACCESS_KEY，`assetsReady` 就成立，自动改成先入库，代码不用动。
 *
 * **但不是一律放行，分界线是用法。** 同日同一张写实证件照（在 OpenGW 2.5 上被拒过的那张）实测：
 *   2.5 当首帧              → 收下，282 秒成片，人对得上，记 35.2 点；
 *   2.5 当参考图 / Mini 当参考图 → 提交当场 400 `InputImageSensitiveContentDetected.PrivacyInformation`
 *                              「input image 'content[1]' may contain real person」，没建任务、没花钱。
 * 所以参考图带写实人像的镜头，没 AK/SK 时国际过不了，走 GW（GW 2.0 写实人像当参考图实测过）。
 *
 * **10-19：官方给我们开了白名单（「解除限制 seedance 内容预过滤」），挂在 4 个自定义推理接入点上。**
 * 按公共模型名下单走的是普通通道、用不上白名单，所以配了接入点的模型下单时 `model` 填接入点 ID（`target`，映射在
 * `.env` 的 BYTEPLUS_SEEDANCE_ENDPOINTS）。免费验过：4 个接入点用现在这把 Key 都回参数错误（有权限），瞎编的回 404。
 * 下单闸本来就是同步拒，failure.ts 认成「参考图未通过审核」，卡上叫用户换图，不用特殊处理。
 */
const INTL: Provider = {
  key: 'intl',
  label: '国际',
  channel: 'byteplus_direct',
  jobPrefix: 'intl-',
  models: [
    { id: 'intl-seedance-2-5-260628', upstream: 'dreamina-seedance-2-5-260628', twin: 'dreamina-seedance-2-5-260628' },
    { id: 'intl-seedance-2-0-260128', upstream: 'dreamina-seedance-2-0-260128', twin: 'dreamina-seedance-2-0-260128' },
    { id: 'intl-seedance-2-0-fast-260128', upstream: 'dreamina-seedance-2-0-fast-260128', twin: 'dreamina-seedance-2-0-fast-260128' },
    { id: 'intl-seedance-2-0-mini-260615', upstream: 'dreamina-seedance-2-0-mini-260615', twin: 'dreamina-seedance-2-0-mini-260615' },
  ],
  certifiedByDefault: true,
  configured: () => Boolean(config.byteplus.apiKey),
  assetsReady: () => Boolean(config.byteplus.accessKeyId && config.byteplus.secretAccessKey),
  account: () => sha256(config.byteplus.accessKeyId).slice(0, 12),
  videoBase: () => config.byteplus.videoBase.replace(/\/$/, ''),
  videoKey: () => config.byteplus.apiKey,
  target: (upstream) => config.byteplus.endpoints[upstream] ?? upstream,
  assetRequest: (action, body) => byteplusSign(action, body),
}

/**
 * BytePlus / 火山 OpenAPI 的签名（HMAC-SHA256，形状同 AWS SigV4，差别是派生密钥不加前缀、末段叫 `request`）。
 * 签进去的头：content-type、host、x-content-sha256、x-date；查询串按键排好（Action 在 Version 前面）。
 */
function byteplusSign(action: string, body: string): { url: string; headers: Record<string, string> } {
  const { host } = new URL(config.byteplus.assetBase)
  const region = config.byteplus.region
  const service = 'ark'
  const query = `Action=${encodeURIComponent(action)}&Version=${ASSET_VERSION}`
  const xDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const date = xDate.slice(0, 8)
  const payloadHash = sha256(body)
  const signed: Record<string, string> = { 'content-type': 'application/json', host, 'x-content-sha256': payloadHash, 'x-date': xDate }
  const names = Object.keys(signed).sort()
  const canonical = ['POST', '/', query, names.map((k) => `${k}:${signed[k]!.trim()}\n`).join(''), names.join(';'), payloadHash].join('\n')
  const scope = `${date}/${region}/${service}/request`
  const toSign = ['HMAC-SHA256', xDate, scope, sha256(canonical)].join('\n')
  const kSigning = hmac(hmac(hmac(hmac(config.byteplus.secretAccessKey, date), region), service), 'request')
  const signature = createHmac('sha256', kSigning).update(toSign).digest('hex')
  return {
    url: `https://${host}/?${query}`,
    headers: {
      'content-type': 'application/json',
      'x-date': xDate,
      'x-content-sha256': payloadHash,
      Authorization: `HMAC-SHA256 Credential=${config.byteplus.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
    },
  }
}

const PROVIDERS: Provider[] = [GW, INTL]

/** 有钥匙、还要有开放存储（拿不到公网外链，素材库一张图都进不去）才算接上 */
const live = (_p: Provider) => false // 源站私有归档不提供上游可拉取的公网 URL；直连素材桥暂不可用。

const providerOfModel = (id: string | undefined) => (id ? PROVIDERS.find((p) => p.models.some((m) => m.id === id)) : undefined)
const providerOfJob = (jobId: string) => PROVIDERS.find((p) => jobId.startsWith(p.jobPrefix))

export const isDirectModel = (id: string | undefined) => Boolean(providerOfModel(id))
export const isDirectJob = (jobId: string) => Boolean(providerOfJob(jobId))

/** 网关里的同款（同一个上游），给 eta.ts 在直连自己样本不够时借历史耗时 */
export function directTwin(id: string): { twin: string; label: string } | null {
  const p = providerOfModel(id)
  const m = p?.models.find((x) => x.id === id)
  return p && m ? { twin: m.twin, label: p.label } : null
}

/** 默认「仅认证用户」的那几条（接上了才算）。server.ts 启动时给没配过的补 model_prefs */
export const directCertifiedDefaults = (): string[] =>
  PROVIDERS.filter((p) => p.certifiedByDefault && live(p)).flatMap((p) => p.models.map((m) => m.id))

/**
 * 这个地址该带哪把 Bearer（`mediaRequest` 用）。只认视频接口那个源；国际的素材接口是签名，请求头由调用方带。
 * GW 的素材接口和视频同源，一把钥匙通用。
 */
export function directAuthFor(target: string): Record<string, string> | null {
  let origin: string
  try { origin = new URL(target).origin } catch { return null }
  for (const p of PROVIDERS) {
    if (!p.configured()) continue
    try { if (new URL(p.videoBase()).origin === origin) return { Authorization: `Bearer ${p.videoKey()}` } } catch { /* 配错的地址当不认识 */ }
  }
  return null
}

/**
 * 拼进 `discover()` 的那几条。传进来的是网关**原样**的视频清单（还没盖官方规格），
 * 抄出来的跟着一起过 `applyOfficialSeedance`，跟孪生得到的是同一组数。
 */
export function directVideoCatalog(gatewayModels: VideoModel[]): VideoModel[] {
  const out: VideoModel[] = []
  for (const p of PROVIDERS) {
    if (!p.configured()) continue
    for (const g of p.models) {
      const twin = gatewayModels.find((m) => m.id === g.twin)
      if (!twin) continue
      const m: VideoModel & { channelId: string; channelLabel: string } = {
        ...structuredClone(twin),
        id: g.id,
        viaSource: false,
        available: false,
        availability: { status: 'temporarily_unavailable', reason: '源站私有存储不提供公网签名外链，直连素材桥未开放', retryAt: null },
        channelId: p.channel,
        channelLabel: p.label,
      }
      out.push(m)
    }
  }
  return out
}

// ---------------------------------------------------------------- 素材库

/**
 * 素材缓存：图片内容哈希 → 素材 ID（`used` 是最近一次被下单引用的时间，满了按它删最久没用的），外加那一个素材组。
 * 一家一个小 JSON 落在 `data/` 下，重启、热交接都不用重新入库。
 */
interface AssetCache {
  account: string
  groupId?: string
  images: Record<string, { assetId: string; at: number; used?: number }>
}
/** GW 沿用上线当天的文件名，已经入过库的那些不用重来 */
const cachePath = (p: Provider) => join(config.dataDir, p.key === 'gw' ? 'opengw-assets.json' : `${p.key}-assets.json`)

const cacheMemo = new Map<string, AssetCache>()
async function loadCache(p: Provider): Promise<AssetCache> {
  const want = p.account()
  const hit = cacheMemo.get(p.key)
  if (hit?.account === want) return hit
  const disk = await readFile(cachePath(p), 'utf8').then((s) => JSON.parse(s) as AssetCache).catch(() => null)
  const c = disk?.account === want && disk.images ? disk : { account: want, images: {} }
  cacheMemo.set(p.key, c)
  return c
}
/** 写盘串成一条队：同一进程里几张图同时入库完，别互相盖 */
let saving: Promise<void> = Promise.resolve()
function saveCache(p: Provider, c: AssetCache): Promise<void> {
  saving = saving.then(async () => {
    const tmp = cachePath(p) + '.' + process.pid + '.tmp'
    await mkdir(dirname(tmp), { recursive: true })
    await writeFile(tmp, JSON.stringify(c), { mode: 0o600 })
    await rename(tmp, cachePath(p))
  }).catch((err) => console.error(`[direct-seedance] ${p.label} 素材缓存写盘失败：${String(err)}`))
  return saving
}

/*
 * **素材接口按 Action 各自限流，而且限得很紧。** 10-16 在 GW 上拿只读的 GetAsset 量的（不建东西、不花钱）：
 *   同时 3 发只过 1；间隔 1 秒、2 秒连发都只过第一发；间隔 3 秒、5 秒一过一拒 —— 大约每 9–10 秒放 1 个；
 *   被拒的那一发不占额度；GetAsset / ListAssetGroups / ListAssets 紧挨着各一发全过 —— 额度按 Action 分开算。
 * 上线当晚第一张真单就死在这上面（两张参考图并发入库，第二张的 GetAsset 吃了 429）。所以：
 *   - 同一家、同一个 Action 在本进程里排成一条队，两发之间至少隔 GAP；
 *   - 撞上 429 就等 LIMITED 再发，最多等 LIMIT_BUDGET。429 是「没受理」，CreateAsset 重发也不会建出两个素材；
 *   - 等审核不各自轮询 GetAsset，改成 ListAssets 一次看一批（waitAsset）。
 * 国际那家的限流没量过，同一套先用着。跨进程（热交接那几十秒、预演实例）不排队，靠 429 重发兜着。
 */
const GAP_MS = 1_000
const LIMITED_MS = 10_000
const LIMIT_BUDGET_MS = 180_000
const lanes = new Map<string, Promise<unknown>>()
const laneNextAt = new Map<string, number>()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const rateLimited = (err: unknown) => err instanceof GatewayError && (err.status === 429 || /RateLimit|TooManyRequests/i.test(err.code ?? ''))

/** 火山风格的接口：错误既可能是 HTTP 4xx，也可能是 200 里带 `ResponseMetadata.Error` */
async function assetCallOnce<T>(p: Provider, action: string, body: Record<string, unknown>): Promise<T> {
  const text = JSON.stringify(body)
  const req = p.assetRequest(action, text)
  const res = await mediaRequest(req.url, {
    method: 'POST',
    headers: req.headers,
    body: text,
    // GW 后面那层（helixhubs.org）自己 60 秒超时；我们多等一截，拿到的是它的原话，不是我们先掐断的 TimeoutError
    signal: AbortSignal.timeout(90_000),
  })
  const j = (await res.json()) as { ResponseMetadata?: { Error?: { Code?: string; Message?: string } }; Result?: T }
  const e = j.ResponseMetadata?.Error
  if (e?.Code || j.Result == null) {
    throw new GatewayError(`素材接口 ${action}：${[e?.Code, e?.Message].filter(Boolean).join(' ') || '回包没有 Result'}`, 422, e?.Code)
  }
  return j.Result
}

async function assetCall<T>(p: Provider, action: string, body: Record<string, unknown>): Promise<T> {
  const lane = p.key + ':' + action
  const run = (lanes.get(lane) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const start = Date.now()
    for (;;) {
      const wait = (laneNextAt.get(lane) ?? 0) - Date.now()
      if (wait > 0) await sleep(wait)
      try {
        const out = await assetCallOnce<T>(p, action, body)
        laneNextAt.set(lane, Date.now() + GAP_MS)
        return out
      } catch (err) {
        if (!rateLimited(err)) {
          throw err instanceof GatewayError && !err.message.includes(action)
            ? new GatewayError(`${p.label} 素材接口 ${action}：${err.message}`, err.status, err.code, err.body) : err
        }
        laneNextAt.set(lane, Date.now() + LIMITED_MS)
        if (Date.now() - start > LIMIT_BUDGET_MS) {
          throw new GatewayError(`${p.label} 素材接口 ${action} 一直在限流（等了 ${Math.round(LIMIT_BUDGET_MS / 60_000)} 分钟），过一会儿再点一次`, 429, 'RateLimitExceeded')
        }
      }
    }
  })
  lanes.set(lane, run)
  return run as Promise<T>
}

/** 还没有组时几张图同时进来，只建一个组 */
const groupInflight = new Map<string, Promise<string>>()
async function ensureGroup(p: Provider, c: AssetCache): Promise<string> {
  if (c.groupId) return c.groupId
  let run = groupInflight.get(p.key)
  if (!run) {
    run = (async () => {
      const r = await assetCall<{ Id: string }>(p, 'CreateAssetGroup', {
        Name: 'PopxTV',
        Description: 'PopxTV 画布直连上传的虚拟人像素材（首帧 / 尾帧 / 参考图）',
        GroupType: 'AIGC',
      })
      c.groupId = r.Id
      await saveCache(p, c)
      return r.Id
    })().finally(() => groupInflight.delete(p.key))
    groupInflight.set(p.key, run)
  }
  return run
}

interface AssetInfo {
  Id: string
  Name?: string
  Status?: string
  CreateTime?: string
  Error?: { Code?: string; Message?: string }
}

/*
 * 等素材审完：**同一家所有在等的素材共用一个轮询，一次 ListAssets 看一批。**
 * GetAsset 每张一发的话，30 张参考图光等审核就是 30 × 10 秒（上面那段限流）；
 * 按组倒序列 100 条，新建的一定在第一页。GW 上 10-16 那批素材都是建好当秒就 Active，所以先等 2 秒再看。
 * Active 才能引用；Failed 把上游原话带出来（审核不过的话 failure.ts 会认成「内容审核」）。
 */
const ASSET_WAIT_MS = 180_000
interface Waiter { resolve: () => void; reject: (err: Error) => void; until: number }
const waiting = new Map<string, Map<string, Waiter>>()
const polling = new Set<string>()

function waitAsset(p: Provider, id: string, groupId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let mine = waiting.get(p.key)
    if (!mine) waiting.set(p.key, (mine = new Map()))
    mine.set(id, { resolve, reject, until: Date.now() + ASSET_WAIT_MS })
    if (!polling.has(p.key)) void pollAssets(p, groupId)
  })
}

async function pollAssets(p: Provider, groupId: string): Promise<void> {
  polling.add(p.key)
  const mine = waiting.get(p.key)!
  try {
    await sleep(2_000)
    while (mine.size) {
      try {
        const r = await assetCall<{ Items?: AssetInfo[] }>(p, 'ListAssets', {
          Filter: { GroupType: 'AIGC', GroupIds: [groupId] }, PageNumber: 1, PageSize: 100, SortBy: 'CreateTime', SortOrder: 'Desc',
        })
        for (const a of r.Items ?? []) {
          const w = mine.get(a.Id)
          if (!w || (a.Status !== 'Active' && a.Status !== 'Failed')) continue
          mine.delete(a.Id)
          if (a.Status === 'Active') w.resolve()
          else w.reject(new GatewayError(`素材审核没通过：${[a.Error?.Code, a.Error?.Message].filter(Boolean).join(' ') || '没有给原因'}`, 422, a.Error?.Code || 'asset_failed'))
        }
      } catch (err) {
        // 网络抖动 / 5xx 照旧等下一轮（到点由下面的超时收尾）；别的错这一批都过不去，一起报
        if (!(err instanceof GatewayError && err.retryable)) {
          for (const w of mine.values()) w.reject(err as Error)
          mine.clear()
          break
        }
      }
      const now = Date.now()
      for (const [id, w] of mine) {
        if (now <= w.until) continue
        mine.delete(id)
        w.reject(new GatewayError(`素材 ${id} 入库 ${ASSET_WAIT_MS / 1000} 秒还没审完`, 422, 'asset_timeout'))
      }
      if (mine.size) await sleep(3_000)
    }
  } finally {
    polling.delete(p.key)
  }
}

/** 名字是内容哈希定的（`hz-<前 16 位>`），同名 + Active 就是同一张图。Name 过滤是模糊匹配，这里再精确比一次 */
// Filter.GroupType：BytePlus 官方（国际）必填，缺了回 400 MissingParameter（10-19 签名探针）；GW 那层不要求、带上也收
async function findAsset(p: Provider, groupId: string, name: string): Promise<string | null> {
  const r = await assetCall<{ Items?: AssetInfo[] }>(p, 'ListAssets', {
    Filter: { GroupType: 'AIGC', GroupIds: [groupId], Name: name, Statuses: ['Active'] }, PageNumber: 1, PageSize: 10, SortBy: 'CreateTime', SortOrder: 'Desc',
  })
  return r.Items?.find((a) => a.Name === name && a.Status === 'Active')?.Id ?? null
}

/*
 * **建素材那一跳不稳，要重试。** GW 的素材接口后面还有一层（`helixhubs.org/v1/ark/assets/CreateAsset`），
 * 10-16 晚连着两次：一次 10 秒回 `UpstreamError: download failed`（它拉我们开放存储外链没拉下来，我们自己拉同一条是 206），
 * 一次 60 秒回 `context deadline exceeded`。建素材不扣钱，重试没有重复扣费的问题；重复的素材只多一条，
 * 所以每次重试前先按名字认一遍。审核不过（Failed）不是这一类，原样报。
 */
const CREATE_TRIES = 3
function createFlaky(err: unknown): boolean {
  if (!(err instanceof GatewayError)) return false
  return err.code === 'UpstreamError' || err.code === 'asset_timeout' || err.retryable
}

/*
 * **素材库有总数上限：每个账户默认 100 个**（所有组合计，满了再传回 403 —— 第三方接入文档 orcarouter 写的，
 * 我们还没撞到过，错误码没见过，所以判得宽一点）。一律先入库的话，几十镜的片子很快就满。
 * 满了就删组里最久没被引用的一批：引用时间看本地缓存的 `used`，缓存里没有的（上一次没记上的、别的进程建的）按建库时间算。
 * **最近两小时引用过的不删** —— 排着队的任务开跑时才去取素材（上游 execution_expires_after 见过 3600 秒），删了它就废了。
 */
/** 账户素材总数上限（第三方文档写的默认值；10-19 GW 一晚撞满两次，跟这个数对得上） */
const ASSET_CAP = 100
/**
 * 要腾就一次腾到至少这么多空位（10-19 晚用户：「腾空间太少了，多一点」「满了就必须要先腾空间，再走正常流程」）。
 * 下单前先数空位（ensureRoom），不够装这一单就**先同步腾完、再入库**，不赌撞满、不在后台删。
 * 腾一次要等一会儿（GW 删素材约 10 秒一个），所以一次多腾些，免得之后每单都撞。最近两小时用过的照旧不删。
 */
const EVICT_HEADROOM = 40
const EVICT_KEEP_MS = 2 * 3600_000

/** 这一单要新放 needed 个、账户里已经有 total 个：该先删几个（0 = 装得下，直接走） */
export function evictCountFor(total: number, needed: number): number {
  const free = ASSET_CAP - total
  return free >= needed ? 0 : Math.max(needed, EVICT_HEADROOM) - free
}

/** 同一家的「数空位 + 腾空间」排成一条，两单同时进来不会各删各的 */
const roomLocks = new Map<string, Promise<unknown>>()
async function ensureRoom(p: Provider, c: AssetCache, needed: number): Promise<void> {
  if (needed <= 0) return
  const prev = roomLocks.get(p.key) ?? Promise.resolve()
  const run = prev.catch(() => {}).then(async () => {
    const r = await assetCall<{ TotalCount?: number }>(p, 'ListAssets', { Filter: { GroupType: 'AIGC' }, PageNumber: 1, PageSize: 1 })
    const total = typeof r.TotalCount === 'number' ? r.TotalCount : 0
    const want = evictCountFor(total, needed)
    if (!want) return
    const groupId = await ensureGroup(p, c)
    const n = await evictOldest(p, c, groupId, want)
    if (ASSET_CAP - total + n < needed) {
      throw new GatewayError(`${p.label} 素材库满了（${total}/${ASSET_CAP}），这一单要新放 ${needed} 个，最近两小时用过的不能删，只腾出 ${n} 个；等一会儿再跑，或者少连几个参考`, 422, 'asset_quota')
    }
  })
  roomLocks.set(p.key, run)
  try { await run } finally { if (roomLocks.get(p.key) === run) roomLocks.delete(p.key) }
}
function quotaFull(err: unknown): boolean {
  if (!(err instanceof GatewayError) || rateLimited(err)) return false
  return err.status === 403 || /quota|exceed|maximum|上限/i.test(`${err.code ?? ''} ${err.message}`)
}

async function evictOldest(p: Provider, c: AssetCache, groupId: string, limit = EVICT_HEADROOM): Promise<number> {
  const r = await assetCall<{ Items?: AssetInfo[] }>(p, 'ListAssets', {
    Filter: { GroupType: 'AIGC', GroupIds: [groupId] }, PageNumber: 1, PageSize: 100, SortBy: 'CreateTime', SortOrder: 'Asc',
  })
  const usedById = new Map(Object.values(c.images).map((x) => [x.assetId, x.used ?? x.at]))
  const now = Date.now()
  const victims = (r.Items ?? [])
    .map((a) => ({ id: a.Id, used: usedById.get(a.Id) ?? (Date.parse(a.CreateTime ?? '') || 0) }))
    .filter((a) => now - a.used > EVICT_KEEP_MS)
    .sort((a, b) => a.used - b.used)
    .slice(0, limit)
  let n = 0
  for (const v of victims) {
    try {
      await assetCall(p, 'DeleteAsset', { Id: v.id })
      n++
    } catch (err) {
      console.warn(`[direct-seedance] ${p.label} 删素材 ${v.id} 没成：${(err as Error).message.slice(0, 160)}`)
    }
  }
  if (n) {
    const gone = new Set(victims.map((v) => v.id))
    for (const [h, x] of Object.entries(c.images)) if (gone.has(x.assetId)) delete c.images[h]
    await saveCache(p, c)
    console.log(`[direct-seedance] ${p.label} 素材库满了，删掉最久没用的 ${n} 个`)
  }
  return n
}

/**
 * 本地文件 → 上游拉得到的公网地址：传开放存储、签一条外链。
 * 键按内容哈希起，同一份文件反复送只占一份存储。签 6 小时 —— 排队久的任务开跑时才去拉参考视频。
 */
async function publicUrl(_path: string, _hash: string): Promise<string> {
  throw new GatewayError('直连素材桥不可用：源站存储只提供受保护内容，不提供供应商签名外链。请选择已声明支持参考素材的源站模型。', 409)
}

/** 同一张图并发入库只入一次（同一个角色的定妆照常常同时喂给好几镜） */
const inflight = new Map<string, Promise<string>>()

/** 一张图 → `asset://素材ID`。本地文件按内容哈希复用，远程地址直接拿去建素材（不缓存，内容可能会变） */
async function imageAsset(p: Provider, src: { path?: string; url?: string }): Promise<string> {
  // 已经是素材库引用（预置数字角色、授权真人素材）：原样用，别拿它当外链再建一个素材
  if (src.url) return urlAsset(p, src.url, 'Image')
  return fileAsset(p, src.path!, 'Image')
}

/**
 * 本地文件 → `asset://素材ID`（图片、视频共用）。按**原文件**内容哈希复用：同一段续拍片段喂给好几镜只入一次、只转一次码。
 * 缓存和图片记在同一张表里（键不会撞：哈希不同），这样「库满了删最久没用的」看得到视频的引用时间。
 * `prepare` 给视频用：入库前要转成素材库收的规格，回转好的那份文件；不给就原样传。
 */
async function fileAsset(
  p: Provider, path: string, type: 'Image' | 'Video' | 'Audio',
  prepare?: (path: string) => Promise<string>,
): Promise<string> {
  const c = await loadCache(p)
  const hash = sha256(await readFile(path))
  const hit = c.images[hash]
  if (hit) {
    hit.used = Date.now()
    void saveCache(p, c)
    return 'asset://' + hit.assetId
  }
  const flight = p.key + ':' + hash
  const running = inflight.get(flight)
  if (running) return running
  const run = (async () => {
    const groupId = await ensureGroup(p, c)
    const name = (type === 'Video' ? 'hzv-' : type === 'Audio' ? 'hza-' : 'hz-') + hash.slice(0, 16)
    const keep = async (id: string) => {
      c.images[hash] = { assetId: id, at: Date.now(), used: Date.now() }
      await saveCache(p, c)
      return 'asset://' + id
    }
    // 本地缓存没有，素材库里未必没有：上一单建成了却没记上（超时、限流、换了机器 / 预演），按名字认回来
    const found = await findAsset(p, groupId, name)
    if (found) return keep(found)
    const ready = prepare ? await prepare(path) : path
    const url = await publicUrl(ready, ready === path ? hash : sha256(await readFile(ready)))
      // 转码出来的那份传上开放存储就没用了
      .finally(() => ready === path ? undefined : rm(dirname(ready), { recursive: true, force: true }))
    let evicted = false
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await assetCall<{ Id: string }>(p, 'CreateAsset', { GroupId: groupId, URL: url, AssetType: type, Name: name })
        await waitAsset(p, r.Id, groupId)
        return keep(r.Id)
      } catch (err) {
        if (quotaFull(err) && !evicted) {
          evicted = true
          // 兜底（空位数漏算了，比如别的地方也在往这个账户放素材）：照样先腾够再重试，同步
          if (await evictOldest(p, c, groupId)) { attempt--; continue }
          throw new GatewayError(`${p.label} 素材库满了，而且里面的素材最近两小时都在用，腾不出位置：${(err as Error).message}`, 422, 'asset_quota')
        }
        if (!createFlaky(err) || attempt >= CREATE_TRIES) throw err
        console.warn(`[direct-seedance] ${p.label} CreateAsset ${name} 第 ${attempt} 次没成（${(err as Error).message.slice(0, 160)}），等一下再试`)
        await sleep(5_000 * attempt)
        // 超时的那一发可能其实建成了：先认，认不到再建
        const landed = await findAsset(p, groupId, name)
        if (landed) return keep(landed)
      }
    }
  })().finally(() => inflight.delete(flight))
  inflight.set(flight, run)
  return run
}

/*
 * **参考视频也要入库（2026-10-19）。** 原来只有图入库、参考视频给外链。平台见到一段没入库、又有写实人脸的视频，
 * 会把同一单里已经入库的人物图一起判成真人：同一部片同样 7 个图片素材，11:51 不带视频成片，12:47 带上续拍片段当场 400
 * `InputImageSensitiveContentDetected.PrivacyInformation`（content[1]、content[3]）；另一单真人跳舞同样。
 * GW 的虚拟人像组收视频素材（10-19 免费探针 11 秒 Active）。用户 10-19：「先把 GW 修好」。
 *
 * 规格：时长照官方的 2–30 秒（起初照第三方文档写的 15 秒，10-19 GW 实收过 29 秒的 asset-20261019052459-z3wan，
 * 当晚 29 秒的参考视频还因为这条退过外链，所以放宽）；宽高比 0.4–2.5、总像素 409,600–927,408、帧率 24–60、50 MB 以内照第三方那份严的。
 * 像素、帧率、大小、封装不对的转一份合格的再入（1080p 缩到 720p 那一档、360p 放大到 480p 那一档）；
 * 时长和宽高比转码救不回来 —— 下单前停下说清楚（不再退回外链，见文件头）。
 */
export const VIDEO_ASSET_SPEC = { minSec: 2, maxSec: 30, minRatio: 0.4, maxRatio: 2.5, minPixels: 409_600, maxPixels: 927_408, minFps: 24, maxFps: 60, maxBytes: 50 * 1024 * 1024 }

const exec = promisify(execFile)

/** 视频的宽高、帧率、时长、大小、有没有声音 */
async function probeVideo(path: string): Promise<{ w: number; h: number; fps: number; sec: number; bytes: number; audio: boolean }> {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate:format=duration', '-of', 'json', path], { timeout: 30_000 })
  const j = JSON.parse(stdout) as { streams?: { codec_type?: string; width?: number; height?: number; r_frame_rate?: string }[]; format?: { duration?: string } }
  const v = j.streams?.find((s) => s.codec_type === 'video')
  const [a, b] = String(v?.r_frame_rate ?? '').split('/')
  const fps = Number(a) / (Number(b) || 1)
  return {
    w: v?.width ?? 0, h: v?.height ?? 0, fps: Number.isFinite(fps) ? fps : 0, sec: Number(j.format?.duration ?? 0),
    bytes: (await stat(path)).size, audio: Boolean(j.streams?.some((s) => s.codec_type === 'audio')),
  }
}

/**
 * 这段视频怎么进素材库：`ok` 原样进；`transcode` 先转成这个尺寸 / 帧率；`skip` 进不了（只能给外链），带原因。
 * 纯函数，离线检查脚本（check-direct-video-asset.ts）拿它验每一档。
 */
export function videoAssetPlan(m: { w: number; h: number; fps: number; sec: number; bytes: number; ext: string }):
  | { kind: 'ok' } | { kind: 'transcode'; w: number; h: number; fps: number | null } | { kind: 'skip'; why: string } {
  const S = VIDEO_ASSET_SPEC
  if (!m.w || !m.h) return { kind: 'skip', why: '读不出宽高' }
  if (m.sec < S.minSec || m.sec > S.maxSec) return { kind: 'skip', why: `时长 ${m.sec.toFixed(1)} 秒，素材库只收 ${S.minSec}–${S.maxSec} 秒` }
  const ratio = m.w / m.h
  if (ratio < S.minRatio || ratio > S.maxRatio) return { kind: 'skip', why: `宽高比 ${ratio.toFixed(2)}，素材库只收 ${S.minRatio}–${S.maxRatio}` }
  const px = m.w * m.h
  const fpsBad = m.fps < S.minFps || m.fps > S.maxFps
  const fits = px >= S.minPixels && px <= S.maxPixels && !fpsBad && m.bytes <= S.maxBytes && /^\.(mp4|mov)$/i.test(m.ext)
  if (fits) return { kind: 'ok' }
  // 像素落进区间里、离两头各留一点余量；宽高取偶数（libx264 要求），取完再核一次
  const target = Math.min(Math.max(px, S.minPixels * 1.03), S.maxPixels * 0.97)
  const k = Math.sqrt(target / px)
  let w = Math.round((m.w * k) / 2) * 2, h = Math.round((m.h * k) / 2) * 2
  while (w * h > S.maxPixels) { w -= 2; h = Math.round((w / ratio) / 2) * 2 }
  while (w * h < S.minPixels) { w += 2; h = Math.round((w / ratio) / 2) * 2 }
  return { kind: 'transcode', w, h, fps: fpsBad ? Math.min(Math.max(Math.round(m.fps) || S.minFps, S.minFps), S.maxFps) : null }
}

/** 入库前的准备：合规格的原样返回；要转码的转一份 mp4 到临时目录；进不了的抛 `video_spec`（下单前停下） */
export async function videoForAsset(path: string): Promise<string> {
  const m = await probeVideo(path)
  const plan = videoAssetPlan({ ...m, ext: extname(path) })
  if (plan.kind === 'ok') return path
  if (plan.kind === 'skip') throw new GatewayError(plan.why, 422, 'video_spec')
  const out = join(await mkdtemp(join(tmpdir(), 'popx-vasset-')), 'v.mp4')
  await exec('ffmpeg', ['-v', 'error', '-y', '-i', path,
    '-vf', `scale=${plan.w}:${plan.h}`, ...(plan.fps ? ['-r', String(plan.fps)] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    ...(m.audio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']), '-movflags', '+faststart', out], { timeout: 180_000 })
  if ((await stat(out)).size > VIDEO_ASSET_SPEC.maxBytes) throw new GatewayError('转码后还是超过 50 MB', 422, 'video_spec')
  return out
}

/**
 * 一段参考视频 → `asset://`。入不了库（规格救不回来、建素材失败、审核没过）就抛，下单前停下 —— **不退回外链**（见文件头）。
 * 素材库调不动的那一家（没配密钥）才给外链：那时本来就没有别的路。
 */
async function videoRef(p: Provider, path: string): Promise<string> {
  if (!p.assetsReady()) return mediaUrl(path)
  try {
    return await fileAsset(p, path, 'Video', videoForAsset)
  } catch (err) {
    const e = err instanceof GatewayError ? err : null
    throw new GatewayError(`参考视频进不了素材库：${err instanceof Error ? err.message : String(err)}`, e?.status ?? 422, e?.code ?? 'video_asset_failed', e?.body)
  }
}

/*
 * **参考音频也入库（10-19 深夜）。** 官方教程对参考音频只写了「公网可访问的链接，建议放 BytePlus TOS」；
 * 官方真人素材库的规格表里音频是一档正式素材：wav / mp3、2–30 秒、≤ 15 MB（docs.byteplus.com ModelArk 2315856）。
 * 当晚免费探针：GW、国际的 AIGC 组都收音频（asset-20261019154152-iifor / asset-20261019234144-fw5vc，18 / 10 秒审核过）。
 * 用户：「音频看一下官方怎么说的该怎么正确走，不要去乱发外链」—— 素材库调得动就入库，和图、视频一条路。
 */
export const AUDIO_ASSET_SPEC = { minSec: 2, maxSec: 30, maxBytes: 15 * 1024 * 1024 }

/** 入库前的准备：wav / mp3 且在 15 MB 内原样返回；别的格式或太大转一份 mp3；时长救不回来的抛（下单前停下） */
export async function audioForAsset(path: string): Promise<string> {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], { timeout: 30_000 })
  const sec = Number(stdout.trim())
  const S = AUDIO_ASSET_SPEC
  if (!Number.isFinite(sec) || sec <= 0) throw new GatewayError('读不出音频时长', 422, 'audio_spec')
  if (sec < S.minSec || sec > S.maxSec) throw new GatewayError(`时长 ${sec.toFixed(1)} 秒，素材库只收 ${S.minSec}–${S.maxSec} 秒`, 422, 'audio_spec')
  if (/^\.(mp3|wav)$/i.test(extname(path)) && (await stat(path)).size <= S.maxBytes) return path
  const out = join(await mkdtemp(join(tmpdir(), 'popx-aasset-')), 'a.mp3')
  await exec('ffmpeg', ['-v', 'error', '-y', '-i', path, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', out], { timeout: 120_000 })
  if ((await stat(out)).size > S.maxBytes) throw new GatewayError('转成 mp3 之后还是超过 15 MB', 422, 'audio_spec')
  return out
}

/** 一段参考音频 → `asset://`。入不了库就抛，下单前停下（同 videoRef，不退回外链） */
async function audioRef(p: Provider, path: string): Promise<string> {
  if (!p.assetsReady()) return mediaUrl(path)
  try {
    return await fileAsset(p, path, 'Audio', audioForAsset)
  } catch (err) {
    const e = err instanceof GatewayError ? err : null
    throw new GatewayError(`参考音频进不了素材库：${err instanceof Error ? err.message : String(err)}`, e?.status ?? 422, e?.code ?? 'audio_asset_failed', e?.body)
  }
}

/** 远程地址 → `asset://`：直接拿地址去建素材（不缓存，内容可能会变）。图片、视频、音频共用 */
async function urlAsset(p: Provider, url: string, type: 'Image' | 'Video' | 'Audio'): Promise<string> {
  if (url.startsWith('asset://')) return url
  const c = await loadCache(p)
  const groupId = await ensureGroup(p, c)
  const r = await assetCall<{ Id: string }>(p, 'CreateAsset', { GroupId: groupId, URL: url, AssetType: type, Name: (type === 'Video' ? 'hzv-url-' : type === 'Audio' ? 'hza-url-' : 'hz-url-') + sha256(url).slice(0, 12) })
  await waitAsset(p, r.Id, groupId)
  return 'asset://' + r.Id
}

/** 探针用：只走素材库，不下视频单（scripts/probe-direct-seedance.ts） */
export async function probeImageAsset(providerKey: 'gw' | 'intl', path: string): Promise<string> {
  const p = PROVIDERS.find((x) => x.key === providerKey)!
  if (!live(p)) throw new Error(`${p.label} 素材桥不可用（源站不提供公网签名外链）`)
  if (!p.assetsReady()) throw new Error(`${p.label} 的素材库调不动（缺 AK/SK），这一家的图不入库、直接给外链`)
  return imageAsset(p, { path })
}

/** 探针用：素材库占用的原始回包（只读） */
export async function probeAssetList(providerKey: 'gw' | 'intl'): Promise<unknown> {
  const p = PROVIDERS.find((x) => x.key === providerKey)!
  return assetCall(p, 'ListAssets', { Filter: { GroupType: 'AIGC' }, PageNumber: 1, PageSize: 2 })
}

/** 探针用：任意一种素材按原样入库（不转码），回 `asset://`；不下视频单、不花钱 */
export async function probeFileAsset(providerKey: 'gw' | 'intl', path: string, type: 'Image' | 'Video' | 'Audio'): Promise<string> {
  const p = PROVIDERS.find((x) => x.key === providerKey)!
  if (!live(p) || !p.assetsReady()) throw new Error(`${p.label} 的素材库调不动`)
  return fileAsset(p, path, type)
}

/** 探针用：一段视频走真实入库那条路（含转码），回 `asset://`；不下视频单、不花钱 */
export async function probeVideoAsset(providerKey: 'gw' | 'intl', path: string): Promise<string> {
  const p = PROVIDERS.find((x) => x.key === providerKey)!
  if (!live(p) || !p.assetsReady()) throw new Error(`${p.label} 的素材库调不动`)
  return fileAsset(p, path, 'Video', videoForAsset)
}

/** 参考视频 / 音频：传开放存储拿外链（视频官方不收 base64） */
async function mediaUrl(path: string): Promise<string> {
  return publicUrl(path, sha256(await readFile(path)))
}

/** 并发上限 4：素材接口本来就排着队，这里并发主要是让传存储那一步叠起来 */
async function pool<T, R>(items: T[], fn: (x: T) => Promise<R>, n = 4): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i]!)
    }
  }))
  return out
}

// ---------------------------------------------------------------- 下单与轮询

type Content =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string }; role: string }
  | { type: 'video_url'; video_url: { url: string }; role: string }
  | { type: 'audio_url'; audio_url: { url: string }; role: string }

async function buildContent(p: Provider, input: CreateVideoInput): Promise<Content[]> {
  const images: { src: { path?: string; url?: string }; role: string }[] = [
    ...(input.firstFrame ? [{ src: { path: input.firstFrame }, role: 'first_frame' }] : input.firstFrameUrl ? [{ src: { url: input.firstFrameUrl }, role: 'first_frame' }] : []),
    ...(input.lastFrame ? [{ src: { path: input.lastFrame }, role: 'last_frame' }] : input.lastFrameUrl ? [{ src: { url: input.lastFrameUrl }, role: 'last_frame' }] : []),
    ...(input.referenceImages ?? []).map((path) => ({ src: { path }, role: 'reference_image' })),
    ...(input.referenceImageUrls ?? []).map((url) => ({ src: { url }, role: 'reference_image' })),
  ]
  const videos: { path?: string; url?: string }[] = [
    ...(input.referenceVideos ?? []).map((path) => ({ path })),
    ...(input.referenceVideoUrls ?? []).map((url) => ({ url })),
  ]
  const audios: { path?: string; url?: string }[] = [
    ...(input.referenceAudios ?? []).map((path) => ({ path })),
    ...(input.referenceAudioUrls ?? []).map((url) => ({ url })),
  ]
  /*
   * 可信文件（国际原始产出，domain/trusted.ts）：上游原链接还新鲜就送原链接，否则送我们存的原字节 —— 不入素材库、不转码，
   * 动一个字节官方就不认了。`asset://`（预置数字角色、授权真人素材）原样送。只对国际认，GW 是别的账号
   */
  const trusted = p.key === 'intl' ? input.trusted ?? {} : {}
  const passThrough = (path: string | undefined): Promise<string> | null => {
    if (!path) return null
    if (path.startsWith('asset://')) return Promise.resolve(path)
    // 上游原链接还新鲜：照官方「信任模型产出」原样直送；过期了、素材库又调得动，就走素材库（转存的外链官方说可能不认，不赌）
    if (path in trusted) return trusted[path] ? Promise.resolve(trusted[path]!) : p.assetsReady() ? null : mediaUrl(path)
    return null
  }
  /*
   * 先腾空间，再走正常流程（10-19 深夜用户拍板）：数一数这一单要往素材库新放几个（本地缓存里没有的文件 + 远程地址），
   * 账户里空位不够就先同步腾出来（ensureRoom），再开始入库 —— 不等撞满了才删
   */
  if (p.assetsReady()) {
    const c = await loadCache(p)
    const direct = (path: string | undefined) => Boolean(path && (path.startsWith('asset://') || (path in trusted && trusted[path])))
    const locals = [...images.map((x) => x.src.path), ...videos.map((x) => x.path), ...audios.map((x) => x.path)]
      .filter((x): x is string => Boolean(x) && !direct(x))
    const fresh = new Set<string>()
    for (const f of locals) { const h = sha256(await readFile(f)); if (!c.images[h]) fresh.add(h) }
    const remote = [...images.map((x) => x.src.url), ...videos.map((x) => x.url), ...audios.map((x) => x.url)]
      .filter((u): u is string => Boolean(u) && !u!.startsWith('asset://')).length
    await ensureRoom(p, c, fresh.size + remote)
  }
  // 素材库调不动的那一家（没配密钥）才给外链；调得动就一律入库，入不了就停（见文件头）
  const imageUrls = await pool(images, (x) => passThrough(x.src.path)
    ?? (p.assetsReady() ? imageAsset(p, x.src) : x.src.url ? Promise.resolve(x.src.url) : mediaUrl(x.src.path!)))
  // 参考视频：本地文件能入库就入库（videoRef，10-19 起）；远程地址原样转
  const videoUrls = await pool(videos, (x) => passThrough(x.path)
    ?? (x.url ? (p.assetsReady() ? urlAsset(p, x.url, 'Video') : Promise.resolve(x.url)) : videoRef(p, x.path!)))
  const audioUrls = await pool(audios, (x) => passThrough(x.path)
    ?? (x.url ? (p.assetsReady() ? urlAsset(p, x.url, 'Audio') : Promise.resolve(x.url)) : audioRef(p, x.path!)))
  return [
    { type: 'text', text: input.prompt },
    ...images.map((x, i): Content => ({ type: 'image_url', image_url: { url: imageUrls[i]! }, role: x.role })),
    ...videoUrls.map((url): Content => ({ type: 'video_url', video_url: { url }, role: 'reference_video' })),
    ...audioUrls.map((url): Content => ({ type: 'audio_url', audio_url: { url }, role: 'reference_audio' })),
  ]
}

const hasVideoInput = (input: CreateVideoInput) => Boolean(input.referenceVideos?.length || input.referenceVideoUrls?.length)

/**
 * 下单。两段，**错法不一样**：
 *   1. 素材入库 / 传外链 —— 这时视频任务还没建，失败就是失败（424，不扣点、可以放心再点一次）。
 *      不能让它落成 status 0：`runJob` 会把 0 当「提交未确认」，叫用户别重跑，那是骗人。
 *   2. 建任务 —— 和 `submitJob` 同一条规矩：**回包里拿不到任务号就当没确认，绝不重发**。
 *
 * 任务号写成 `<前缀><v|n>-<上游任务号>`：v = 带参考视频。查询回包不带这一条，而价分两张表
 * （有参考视频便宜），重启续收手上只有任务号，所以把它编进号里。
 */
export async function createDirectVideoJob(input: CreateVideoInput): Promise<Job> {
  const p = providerOfModel(input.model)
  const g = p?.models.find((m) => m.id === input.model)
  if (p && !live(p)) throw new GatewayError('直连素材桥不可用：源站存储不提供公网签名外链，请选择源站已声明的模型能力',409,'source_unsupported')
  if (!p || !g) throw new GatewayError(`直连没有 ${input.model} 这个模型`, 400, 'model_unknown')
  if (input.sourceJobId) throw new GatewayError(`${p.label} 直连还不支持续拍，换网关那几条`, 400, 'mode_unsupported')
  let content: Content[]
  try {
    content = await buildContent(p, input)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new GatewayError(`${p.label} 素材准备失败（视频还没下单，没扣点）：${msg}`, 424, err instanceof GatewayError ? err.code : 'asset_prepare_failed')
  }
  const body: Record<string, unknown> = {
    model: p.target?.(g.upstream) ?? g.upstream,
    content,
    // 国际：要官方尾帧。那张是同账号原始产出、可信（10-19 官方人像指南），续拍拿它当参考不被真人检测拦；自己抽的帧不算
    ...(p.key === 'intl' ? { return_last_frame: true } : {}),
    ...(typeof input.durationSeconds === 'number' ? { duration: input.durationSeconds } : {}),
    ...(input.aspectRatio ? { ratio: input.aspectRatio } : {}),
    ...(input.resolution ? { resolution: input.resolution } : {}),
    ...(typeof input.generateAudio === 'boolean' ? { generate_audio: input.generateAudio } : {}),
    watermark: input.watermark ?? false,
    ...(typeof input.seed === 'number' ? { seed: input.seed } : {}),
    ...(input.webSearch ? { tools: [{ type: 'web_search' }] } : {}),
  }
  let taskId: unknown
  try {
    const res = await mediaRequest(p.videoBase() + '/api/v3/contents/generations/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    })
    taskId = ((await res.json()) as { id?: unknown }).id
  } catch (err) {
    /*
     * GW 的「没有可用渠道」是它路由层回的 503，请求没出过它的门，任务一定没建 —— 改判成明确被拒。
     * 原样留 503 的话 `runJob` 会当「提交未确认」，叫用户别重跑，而这一单其实一分没花。别的 5xx 照旧当不确定。
     * 10-16 见过两种形状：外层 `model_not_found`（模型名它不认），和 `fail_to_fetch_task` 里套一层
     * `model_not_found`「No available channel for model …-hc under group default」（当天 2.0 Fast）。
     */
    if (err instanceof GatewayError && (err.code === 'model_not_found' || /model_not_found[\s\S]*No available channel/.test(String(err.body ?? '')))) {
      throw new GatewayError(`${p.label}：这把钥匙下没有 ${g.upstream} 的可用渠道（任务没建，没扣点）：${err.message}`, 400, err.code, err.body)
    }
    if (err instanceof GatewayError) throw err
    throw new GatewayError('创建响应未能确认：' + String(err), 0)
  }
  if (typeof taskId !== 'string' || !taskId) throw new GatewayError('创建响应缺少任务号', 0)
  return {
    id: `${p.jobPrefix}${hasVideoInput(input) ? 'v' : 'n'}-${taskId}`,
    status: 'queued',
    model: input.model,
    channel: p.channel,
    channelId: p.channel,
    raw: { id: taskId },
  }
}

interface DirectTask {
  id?: string
  model?: string
  status?: string
  error?: { code?: string; message?: string } | null
  created_at?: number
  updated_at?: number
  content?: { video_url?: string; last_frame_url?: string }
  resolution?: string
  ratio?: string
  duration?: number
  usage?: { completion_tokens?: number; total_tokens?: number }
}

const STATUS: Record<string, JobStatus> = {
  queued: 'queued',
  running: 'running',
  succeeded: 'completed',
  failed: 'failed',
  cancelled: 'failed',
  expired: 'failed',
}

/** 照孪生的价算这一单：回包里真实的时长和清晰度。算不出来回 undefined，结算那头退回按预估收 */
async function directPoints(modelId: string | undefined, t: DirectTask, withVideo: boolean): Promise<number | undefined> {
  if (!modelId || typeof t.duration !== 'number' || !(t.duration > 0)) return undefined
  const m = (await discover()).videoModels.find((v) => v.id === modelId)
  return m ? videoPoints(m, t.duration, t.resolution, withVideo) ?? undefined : undefined
}

/** 轮询一次，翻成网关任务的形状。查不到的任务一律 404，`collect` 那边认它 */
export async function getDirectJob(jobId: string): Promise<Job> {
  const p = providerOfJob(jobId)
  const m = p ? new RegExp(`^${p.jobPrefix}([vn])-(.+)$`).exec(jobId) : null
  if (!p || !m) throw new GatewayError(`不认识的直连任务号：${jobId}`, 404, 'job_not_found')
  const withVideo = m[1] === 'v'
  const taskId = m[2]!
  let res: Response
  try {
    res = await mediaRequest(`${p.videoBase()}/api/v3/contents/generations/tasks/${encodeURIComponent(taskId)}`, { signal: AbortSignal.timeout(10_000) })
  } catch (err) {
    /*
     * GW 查不到的任务回 400 `task_not_exist`（10-16 实拉），而 `collect` 判「这单已经没了」认的是 404 ——
     * 原样往上抛的话，上游清掉记录的老单永远判不了死，卡一直挂「还在跑」、每轮巡检问一次。翻成 404 交给那套。
     */
    if (err instanceof GatewayError && err.code === 'task_not_exist') throw new GatewayError(`${p.label} 上没有这个任务（${taskId}）`, 404, 'job_not_found', err.body)
    throw err
  }
  const t = (await res.json()) as DirectTask
  const status = STATUS[String(t.status)] ?? 'running'
  // 按接入点下的单，上游回的 model 可能是接入点 ID：模型名、接入点 ID 两种都认（认不回来就算不出点数）
  const modelId = p.models.find((x) => x.upstream === t.model || p.target?.(x.upstream) === t.model)?.id
  const terminal = status === 'completed' || status === 'failed'
  const elapsedMs = terminal && t.created_at && t.updated_at ? (t.updated_at - t.created_at) * 1000 : NaN
  const points = status === 'completed' ? await directPoints(modelId, t, withVideo) : undefined
  const failWhy = t.status === 'expired' ? '任务在上游排队超时（expired）' : t.status === 'cancelled' ? '任务被上游取消（cancelled）' : '任务失败，上游没给原因'
  return {
    id: jobId,
    status,
    model: modelId,
    channel: p.channel,
    channelId: p.channel,
    ...(Number.isFinite(elapsedMs) && elapsedMs > 0 ? { elapsedMs } : {}),
    ...(status === 'completed' && t.content?.video_url
      ? { media: { url: t.content.video_url, mimeType: 'video/mp4', ...(typeof t.duration === 'number' && t.duration > 0 ? { durationSeconds: t.duration } : {}),
        // 国际下单带了 return_last_frame：官方尾帧（PNG），连同成片一起原样存下、登记可信（domain/trusted.ts，10-19）
        ...(t.content.last_frame_url ? { lastFrameUrl: t.content.last_frame_url } : {}) } }
      : {}),
    ...(status === 'completed' && p.key === 'intl' ? { trust: { provider: 'intl' as const, kind: 'seedance-video' as const } } : {}),
    ...(typeof points === 'number' ? { pricing: { chargedPoints: points } } : {}),
    ...(status === 'failed'
      ? { pricing: { chargedPoints: 0 }, error: { code: t.error?.code, message: `${p.label} 直连：${t.error?.message || failWhy}` } }
      : {}),
    raw: t as Record<string, unknown>,
  }
}

/** 接进生成来源注册表的样子（providers.ts）。判据和原来 client.ts 里那几条 if 一字不差 */
export const directSeedanceProvider: GenerationProvider = {
  id: 'direct-seedance',
  catalog: (so) => ({ videos: directVideoCatalog(so.videos) }),
  // 按模型认：网关没有 gw- 这几条，落到网关头上只会是一单必败的 400
  ownsVideo: (input) => isDirectModel(input.model),
  createVideo: createDirectVideoJob,
  ownsJob: (kind, jobId) => kind === 'videos' && isDirectJob(jobId),
  getJob: (_kind, jobId) => getDirectJob(jobId),
  authFor: directAuthFor,
}
