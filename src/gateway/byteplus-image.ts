/**
 * 国际 Seedream 5.0 出图：BytePlus ModelArk 官方海外，**不经 PopX 网关**（2026-10-19）。
 *
 * 为什么要接：国际 Seedance 对带写实人脸的参考有一条关不掉的真人检测，官方人像指南给的正路之一是
 * 「同账号的 Seedream 5.0 文生图原样喂回去」（domain/trusted.ts）。网关那两条同款是另一个账号出的，
 * 国际不认；所以得用国际这把钥匙自己出。
 *
 * 接法同 qwen-image.ts：装成网关清单里的「模型 + 渠道」拼进 `discover()`，下拉、报价、挑渠道、
 * 三个入口读的是同一份；任务号前缀 `bpi-` 分流下单和轮询。和 Qwen 不同的三处：
 *
 * 1. **价和能力照网关同款现抄**（用户 10-19 拍板「照网关同款现价」）：同款下架了这条就不列，
 *    同款没价也不列 —— 不会出现一条报不出价、白跑的模型。请求里的可选栏也照同款报的发
 *    （`sequential_image_generation` 只有 Lite 报了，10-29 才查出 Pro 带着它一张都没出过）。
 * 2. **显式画幅 + 精确像素尺寸。** 网关同款是「提示词写画幅 + 2K 自适应」，回来的比例不一定准，
 *    后面要裁 —— 裁了官方就不认了。所以这里报 `aspectRatio` + `imageSize` 两栏（走档位族），
 *    下单时换成严格对比例的 `WxH`（误差 < 1%、宽高 16 的倍数、长边 ≤ 6000 —— Seedance 参考图的上限）。
 *    像素区间也是抄同款的（10-19 免费探针：国际两条报的上下限和同款一字不差）。
 * 3. **它是同步接口**（一次 POST 等出图，十几秒到一分钟）。包成任务：下单立刻回 running，
 *    后台发请求，结果写 `data/byteplus-image-jobs/<id>.json`（原子改名，热交接新老两个进程都读得到）。
 *    跑了 10 分钟还没结果（进程中途没了）判失败、0 点 —— 那种情况上游可能已经扣了，我们不收。
 *
 * **只有纯文生图（没带参考图）才标可信**：官方只信 Seedream 文生图，图生图出来的不算。
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { config } from '../config.ts'
import { GatewayError, mediaRequest } from './client.ts'
import { mediaLimits } from './limits.ts'
import type { CreateImageInput, ImageChannel, ImageModel, Job } from './types.ts'
import type { GenerationProvider } from './providers.ts'

interface Spec {
  id: string
  /** 国际账号上的模型名（10-19 控制台 Online inference 里列的） */
  upstream: string
  /** 网关里的同款 */
  twin: string
  channel: string
}

const MODELS: Spec[] = [
  { id: 'intl-seedream-5-0-260128', upstream: 'seedream-5-0-260128', twin: 'doubao-seedream-5-0-260128', channel: 'byteplus_image' },
  { id: 'intl-seedream-5-0-pro-260628', upstream: 'dola-seedream-5-0-pro-260628', twin: 'doubao-seedream-5-0-pro-260628', channel: 'byteplus_image_pro' },
]

const JOB_PREFIX = 'bpi-'
const LABEL = '国际'
/** 和 params.ts 的 PROMPT_ASPECT_RATIOS 同一份（Seedream 官方能出的比例）；不 import 是为了不跟 client.ts 绕成环 */
const RATIOS = ['1:1', '1:2', '2:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3', '5:4', '4:5', '21:9', '9:21']
/** Seedream 的档位说的是面积：「2K」≈ 2048²（同款的自适应档就是这么算的） */
const TIER_AREA: Record<string, number> = { '1K': 1024 ** 2, '2K': 2048 ** 2, '3K': 3072 ** 2, '4K': 4096 ** 2 }
/** 出来的图要能直接当国际 Seedance 的参考图（limits.ts：边长 ≤ 6000），否则可信也白搭 */
const EDGE_MAX = 6000
/**
 * 同步请求最长等多久。原来是 180 秒，按「一张 15–60 秒」估的，太紧：10-28 Lite 4K 一张参考图到点被掐，
 * 10-29 Pro 2K 一张参考图实测 141 秒。到点掐断我们判失败、不收点，上游却照样出完、照样扣我们的。
 * 不往 300 秒以上放：Node 自带 fetch 等响应头最多 300 秒（undici 默认），写再大也会先被它掐。
 */
const REQUEST_TIMEOUT_MS = 290_000
/** 任务文件说还在跑、却超过这么久：发起它的进程已经没了 */
const STALE_MS = 10 * 60_000
/** 官方：单张参考图 ≤ 10 MB，最多 14 张 */
const REF_BYTES_MAX = 10 * 1024 * 1024
const REF_COUNT_MAX = 14

export const byteplusImageConfigured = () => Boolean(config.byteplus.apiKey)
export const isByteplusImageModel = (id: string | undefined) => Boolean(id && MODELS.some((m) => m.id === id))
export const isByteplusImageChannel = (id: string | undefined) => Boolean(id && MODELS.some((m) => m.channel === id))
export const isByteplusImageJob = (jobId: string) => jobId.startsWith(JOB_PREFIX)
/** 默认「仅认证用户」（同国际 Seedance）。server.ts 启动时给没配过的补 model_prefs */
export const byteplusImageCertifiedDefaults = (): string[] => (byteplusImageConfigured() ? MODELS.map((m) => m.id) : [])

const ratioValue = (r: string): number => {
  const [w, h] = r.split(':').map(Number)
  return w && h ? w / h : 1
}

/**
 * 这个比例、这一档，下单填的 `WxH`。宽高都取 16 的倍数，比例误差 < 1%，面积落在模型的上下限里、
 * 离这一档的目标面积最近；长边不超过 6000。凑不出来（理论上不会）回 null，调用方报错不下单。
 */
export function sizeFor(ratio: string, tier: string, minPixels: number, maxPixels: number): string | null {
  const r = ratioValue(ratio)
  const target = Math.min(Math.max(TIER_AREA[tier] ?? TIER_AREA['2K']!, minPixels), maxPixels)
  let best: { w: number; h: number; score: number } | null = null
  for (let h = 16; h <= EDGE_MAX; h += 16) {
    const w = Math.round((h * r) / 16) * 16
    if (w < 16 || w > EDGE_MAX) continue
    const area = w * h
    if (area < minPixels || area > maxPixels) continue
    if (Math.abs(w / h - r) / r >= 0.01) continue
    const score = Math.abs(area - target)
    if (!best || score < best.score) best = { w, h, score }
  }
  return best ? `${best.w}x${best.h}` : null
}

interface Built {
  spec: Spec
  model: ImageModel & { channelLabel: string; [extra: string]: unknown }
  channel: ImageChannel
  tiers: string[]
  minPixels: number
  maxPixels: number
  /** 同款报了「单图 / 组图」这一栏。Pro 没报，上游也不收：带上就 400（10-20～10-29 Pro 八单全死在这上面） */
  sequential: boolean
}

let built = new Map<string, Built>()

/** 拼进 `discover()` 的模型和渠道。传进来的是网关原样的图片清单；没配钥匙、同款不在、同款没价的不列 */
export function byteplusImageCatalog(gatewayModels: ImageModel[]): { models: ImageModel[]; channels: ImageChannel[] } {
  const next = new Map<string, Built>()
  if (byteplusImageConfigured()) {
    for (const spec of MODELS) {
      const twin = gatewayModels.find((m) => m.id === spec.twin)
      if (!twin) continue
      const size = (twin.parameters as Record<string, { options?: { value: string }[]; constraints?: { minPixels?: number; maxPixels?: number } }>).size
      const tiers = (size?.options ?? []).map((o) => o.value).filter((v) => v in TIER_AREA)
      const minPixels = size?.constraints?.minPixels
      const maxPixels = size?.constraints?.maxPixels
      if (!tiers.length || !minPixels || !maxPixels) continue
      // 价：同款自己带的那条渠道（按档的分档价在这里，独立渠道接口里不一定有）
      const twinChannel = (twin.channels ?? []).find((c) => c.available !== false && c.models?.includes(twin.id))
      const base = twinChannel?.modelPoints?.[twin.id]
      const bySize = twinChannel?.pointsBySize
      if (!(typeof base === 'number' && base > 0) && !bySize) continue
      const defaultTier = tiers.includes('2K') ? '2K' : tiers[0]!
      // 风格标签、用途说明这几栏网关报了、类型里没写，原样带过来（下拉的说明文字靠它们）
      const loose = twin as unknown as Record<string, unknown>
      const model: Built['model'] = {
        id: spec.id,
        label: twin.label,
        ...(loose.styleTags ? { styleTags: loose.styleTags } : {}),
        ...(loose.usageDescription ? { usageDescription: loose.usageDescription } : {}),
        provider: 'byteplus',
        attachmentKinds: ['image'],
        maxAttachments: Math.min(twin.maxAttachments ?? REF_COUNT_MAX, REF_COUNT_MAX),
        ...(twin.maxPromptLength ? { maxPromptLength: twin.maxPromptLength } : {}),
        resultCount: 1,
        parameters: {
          aspectRatio: { type: 'select', label: '画幅', default: '1:1', options: RATIOS.map((value) => ({ value })) },
          imageSize: { type: 'select', label: '清晰度', default: defaultTier, options: tiers.map((value) => ({ value })) },
        },
        available: true,
        channelLabel: LABEL,
      }
      model.limits = mediaLimits(model, 'image')
      const channel: ImageChannel = {
        id: spec.channel,
        label: LABEL,
        protocol: 'byteplus-images',
        models: [spec.id],
        modelPoints: { [spec.id]: typeof base === 'number' && base > 0 ? base : Math.max(...Object.values(bySize ?? {})) },
        ...(bySize ? { pointsBySize: { ...bySize } } : {}),
        aspectRatios: [...RATIOS],
        imageSizes: tiers,
        billingUnit: 'image',
        supportsEdits: true,
        supportsReferenceImages: true,
        weight: 0,
        available: true,
        status: 'active',
      }
      next.set(spec.id, { spec, model, channel, tiers, minPixels, maxPixels, sequential: 'sequentialImageGeneration' in twin.parameters })
    }
  }
  built = next
  return { models: [...next.values()].map((b) => b.model), channels: [...next.values()].map((b) => b.channel) }
}

const unitPoints = (b: Built, tier: string): number => {
  const by = b.channel.pointsBySize?.[tier]
  return typeof by === 'number' && by > 0 ? by : b.channel.modelPoints?.[b.spec.id] ?? 0
}

// ---------------------------------------------------------------- 任务文件

interface JobFile {
  id: string
  model: string
  status: 'running' | 'completed' | 'failed'
  createdAt: number
  finishedAt?: number
  /** 没带参考图 = 纯文生图，出来的图可信 */
  textOnly: boolean
  size: string
  pointsPerImage: number
  url?: string
  images?: number
  error?: { code?: string; message: string }
}

const jobsDir = () => join(config.dataDir, 'byteplus-image-jobs')
const jobPath = (id: string) => join(jobsDir(), `${id.replace(/[^A-Za-z0-9-]/g, '')}.json`)
const memo = new Map<string, JobFile>()

async function writeJob(j: JobFile): Promise<void> {
  memo.set(j.id, j)
  await mkdir(jobsDir(), { recursive: true })
  const tmp = `${jobPath(j.id)}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(j))
  await rename(tmp, jobPath(j.id))
}

async function readJob(id: string): Promise<JobFile | null> {
  const hit = memo.get(id)
  if (hit && hit.status !== 'running') return hit
  // 运行中的以盘上为准：热交接后可能是另一个进程收的尾
  const disk = await readFile(jobPath(id), 'utf8').then((s) => JSON.parse(s) as JobFile).catch(() => null)
  return disk ?? hit ?? null
}

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif' }

async function dataUri(path: string): Promise<string> {
  const st = await stat(path)
  if (st.size > REF_BYTES_MAX) {
    throw new GatewayError(`国际 Seedream：参考图超过 10 MB（${(st.size / 1048576).toFixed(1)} MB），换一张小一点的`, 400, 'reference_too_large')
  }
  const mime = MIME[extname(path).toLowerCase()] ?? 'image/png'
  return `data:${mime};base64,${(await readFile(path)).toString('base64')}`
}

/**
 * 下单。参数、参考图先在这里查完（不合格当场 400，没花钱）；查完立刻回 running，出图在后台跑。
 */
export async function createByteplusImageJob(input: CreateImageInput): Promise<Job> {
  const b = built.get(input.model ?? '') ?? [...built.values()].find((x) => x.spec.channel === input.channel)
  if (!b) throw new GatewayError(`国际出图没有 ${input.model ?? input.channel} 这个模型（没配钥匙，或网关同款下架了）`, 400, 'model_unknown')
  if (input.mask) throw new GatewayError('国际 Seedream 不支持蒙版局部重绘', 400, 'mask_unsupported')
  if (input.operation && input.operation !== 'diffusion') throw new GatewayError(`国际 Seedream 不支持「${input.operation}」这项操作`, 400, 'operation_unsupported')
  const attachments = input.attachments ?? []
  if (attachments.length > (b.model.maxAttachments ?? REF_COUNT_MAX)) {
    throw new GatewayError(`国际 Seedream 最多收 ${b.model.maxAttachments} 张参考图（这次 ${attachments.length} 张）`, 400, 'too_many_references')
  }
  const tier = input.imageSize && b.tiers.includes(input.imageSize) ? input.imageSize : (b.model.parameters.imageSize?.default as string)
  const ratio = input.aspectRatio && RATIOS.includes(input.aspectRatio) ? input.aspectRatio : '1:1'
  const size = sizeFor(ratio, tier, b.minPixels, b.maxPixels)
  if (!size) throw new GatewayError(`国际 Seedream：${ratio} 在 ${tier} 这一档凑不出合规尺寸`, 400, 'size_unsupported')
  const images = await Promise.all(attachments.map(dataUri))
  const body = {
    model: b.spec.upstream,
    prompt: input.prompt,
    size,
    response_format: 'url',
    watermark: false,
    ...(b.sequential ? { sequential_image_generation: 'disabled' } : {}),
    ...(images.length ? { image: images.length === 1 ? images[0] : images } : {}),
  }
  const j: JobFile = {
    id: `${JOB_PREFIX}${randomUUID()}`, model: b.spec.id, status: 'running', createdAt: Date.now(),
    textOnly: images.length === 0, size, pointsPerImage: unitPoints(b, tier),
  }
  await writeJob(j)
  void run(j, body)
  return { id: j.id, status: 'running', model: j.model, channel: b.spec.channel, channelId: b.spec.channel, raw: { size } }
}

async function run(j: JobFile, body: Record<string, unknown>): Promise<void> {
  let done: JobFile
  try {
    const res = await mediaRequest(config.byteplus.videoBase.replace(/\/$/, '') + '/api/v3/images/generations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const out = (await res.json()) as { data?: { url?: string; error?: { code?: string; message?: string } }[]; usage?: { generated_images?: number } }
    const first = out.data?.find((d) => d.url)
    if (!first?.url) {
      const e = out.data?.find((d) => d.error)?.error
      done = { ...j, status: 'failed', finishedAt: Date.now(), error: { code: e?.code, message: e?.message || '上游回包里没有图' } }
    } else {
      done = { ...j, status: 'completed', finishedAt: Date.now(), url: first.url, images: Math.max(1, out.usage?.generated_images ?? 1) }
    }
  } catch (err) {
    const e = err instanceof GatewayError ? err : null
    done = { ...j, status: 'failed', finishedAt: Date.now(), error: { code: e?.code, message: err instanceof Error ? err.message : String(err) } }
  }
  await writeJob(done).catch((err) => console.warn(`[byteplus-image] 任务文件没写进去（${j.id}）：${String(err)}`))
}

/** 轮询一次，翻成网关任务的形状。查不到的 404，`collect` 那边认它 */
export async function getByteplusImageJob(jobId: string): Promise<Job> {
  const j = await readJob(jobId)
  if (!j) throw new GatewayError(`国际出图没有这个任务（${jobId}）`, 404, 'job_not_found')
  const channel = MODELS.find((m) => m.id === j.model)?.channel
  const base = { id: j.id, model: j.model, channel, channelId: channel, raw: j as unknown as Record<string, unknown> }
  if (j.status === 'running') {
    if (Date.now() - j.createdAt > STALE_MS) {
      return { ...base, status: 'failed', pricing: { chargedPoints: 0 }, error: { code: 'interrupted', message: '国际 Seedream：出图请求中途断了（服务重启），这一单不收点，可以重跑' } }
    }
    return { ...base, status: 'running' }
  }
  if (j.status === 'failed') {
    return { ...base, status: 'failed', pricing: { chargedPoints: 0 }, error: { code: j.error?.code, message: `国际 Seedream：${j.error?.message ?? '出图失败，上游没给原因'}` } }
  }
  return {
    ...base,
    status: 'completed',
    ...(j.finishedAt ? { elapsedMs: j.finishedAt - j.createdAt } : {}),
    media: { url: j.url!, mimeType: 'image/jpeg' },
    pricing: { chargedPoints: (j.images ?? 1) * j.pointsPerImage },
    ...(j.textOnly ? { trust: { provider: 'intl' as const, kind: 'seedream-t2i' as const } } : {}),
  }
}

/** 接进生成来源注册表的样子（providers.ts）。判据和原来 client.ts 里那几条 if 一字不差 */
export const byteplusImageProvider: GenerationProvider = {
  id: 'byteplus-image',
  catalog: (so) => {
    const c = byteplusImageCatalog(so.images)
    return { images: c.models, channels: c.channels }
  },
  ownsImage: (input) => isByteplusImageModel(input.model) || isByteplusImageChannel(input.channel),
  createImage: createByteplusImageJob,
  ownsJob: (kind, jobId) => kind === 'images' && isByteplusImageJob(jobId),
  getJob: (_kind, jobId) => getByteplusImageJob(jobId),
}
