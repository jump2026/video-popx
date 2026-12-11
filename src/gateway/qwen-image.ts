/**
 * 自部署的 Qwen Image 2.1：**不经 PopX 网关的第二个图片来源。**
 *
 * 那台服务是 ComfyUI 外面包的一层 FastAPI（文档在服务自己的 `/docs`），地址由 `QWEN_IMAGE_BASE` 配，
 * 异步任务三步：建任务拿 `task_id` → 轮询 `/api/v1/image/tasks/{id}` → 下载 `…/download?index=N`。
 * 鉴权是 `X-API-Key` 请求头。它**不报价、不扣点**，只管出图。
 *
 * 接法是把它装成网关清单里的「一个模型 + 一条渠道」（`discover()` 出口拼进去），
 * 于是下拉、报价、挑渠道、画布 Agent、用户自带的 AI、CLI 读的都是同一份，三个入口自动一致。
 * 剩下三处靠任务号前缀 `qwen-` 分流：下单（`createImageJob`）、轮询（`getJob`，
 * 重启续收和巡检也走它）、下载（`mediaRequest` 认出这台服务的源，换上它的请求头）。
 *
 * ---- 2026-10-14 实测（接入前在线上那台跑过的数）----
 *
 *   文生图 16:9 · 1 MP   → 1376×768 PNG，12.6 秒
 *   文生图 9:16 · 2 张    → 两张 768×1376，13.8 秒
 *   单图编辑（只传 image_1）→ 1376×768，15.9 秒，换掉主体、场景不动
 *   坏图当主图            → 任务照样建成，终态 `failed` + `error:"No output files generated"`
 *   查不存在的任务        → 404 `{"detail":"Task not found"}`；不带密钥 → 401
 *   下载                 → 不认 Range，总是 200 整包（带 etag），media-download 走 fullOnly 那支
 *
 * **参考图：第一张当 `image_1`（主图），其余按顺序重复 `image_2`，最多 9 张。** 这一栏服务端修了两回（10-14 同一天）：
 *
 *   上午    传几张都 422「Input should be a valid list」（文件过 1 MB 那个 422 自己序列化崩掉、变成 500）
 *   下午    1 张成；2、3 张也建成任务，但 `reference_count` 恒为 1，只留最后一张、前面的静默丢掉
 *   傍晚    image_2 ×2 → refs=2，少女 + 橘猫 + 戴红围巾的黑猫三样都在画面里，22 秒；
 *           image_2 ×9 → refs=9，成，4 分钟；×10 → 422「At most 9 reference images are supported」
 *
 * 所以 `maxAttachments` 是 10，多于 10 张下单前就拦。哪天又退回「只留最后一张」，症状是**不报错、少画一个人** ——
 * 验的办法是送 3 张看任务回包的 `params.reference_count` 是不是 2。
 * 傍晚那一轮里还有两单 failed「Error monitoring task: … Read timed out」，是它连后面那台 ComfyUI 超时，
 * 赶上上游在改服务；那种失败照常记 0 点、退款，`collect` 不用特殊处理。
 *
 * **价格是用户 2026-10-14 拍的板：每张 1 点。** 这台服务不回 `chargedPoints`，
 * 所以由这里替它回：成功按出图张数 × 1 写进 `pricing.chargedPoints`，失败写 0。
 * 之后的扣点、失败退款、每日花费上限，全走网关任务那一套，一行没改。
 */
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { config } from '../config.ts'
import { mediaLimits } from './limits.ts'
import { GatewayError, mediaRequest } from './client.ts'
import type { CreateImageInput, ImageChannel, ImageModel, Job, JobStatus } from './types.ts'
import type { GenerationProvider } from './providers.ts'

export const QWEN_IMAGE_MODEL = 'qwen-image-2.1'
export const QWEN_IMAGE_CHANNEL = 'qwen_local'
/** 用户拍的价，见文件头 */
export const QWEN_POINTS_PER_IMAGE = 1
const JOB_PREFIX = 'qwen-'

/** 我们的画幅写法 → 它那份枚举（不认的值回 400 并列出这 8 个，2026-10-14 实拉） */
const RATIOS: Record<string, string> = {
  '1:1': '1:1 (Square)',
  '16:9': '16:9 (Widescreen)',
  '9:16': '9:16 (Portrait Widescreen)',
  '4:3': '4:3 (Standard)',
  '3:4': '3:4 (Portrait Standard)',
  '3:2': '3:2 (Photo)',
  '2:3': '2:3 (Portrait Photo)',
  '21:9': '21:9 (Ultrawide)',
}
/**
 * 清晰度档 → 它的 `megapixels`（上限 4）。1K 是它的默认 1 MP（16:9 出 1376×768）；
 * 2K 直接给顶格 4 MP —— 1:1 约 2000×2000，正好是「2K」这个词的意思。
 */
const MEGAPIXELS: Record<string, number> = { '1K': 1, '2K': 4 }

/* 地址和密钥都要配：开源版不再默认指向 PopX 内网那台，只配密钥会把请求发去一个空地址 */
export const qwenImageConfigured = () => Boolean(config.qwenImage.apiKey && config.qwenImage.baseUrl)

const base = () => config.qwenImage.baseUrl.replace(/\/$/, '')

export const isQwenJob = (jobId: string) => jobId.startsWith(JOB_PREFIX)

/** 这个地址是不是那台服务的 —— `mediaRequest` 据此换请求头，密钥只带回它自己 */
export function isQwenTarget(target: string): boolean {
  if (!qwenImageConfigured()) return false
  try {
    return new URL(target).origin === new URL(base()).origin
  } catch {
    return false
  }
}

export const qwenHeaders = (): Record<string, string> => ({ 'X-API-Key': config.qwenImage.apiKey })

/** 拼进 `discover()` 的那一个模型、一条渠道。没配密钥返回 null，清单里就没有它 */
export function qwenImageCatalog(): { model: ImageModel; channel: ImageChannel } | null {
  if (!qwenImageConfigured()) return null
  const ratios = Object.keys(RATIOS)
  const sizes = Object.keys(MEGAPIXELS)
  const model: ImageModel = {
    id: QWEN_IMAGE_MODEL,
    label: 'Qwen Image 2.1',
    provider: 'qwen',
    attachmentKinds: ['image'],
    maxAttachments: 10,
    maxPromptLength: 10_000,
    resultCount: 1,
    parameters: {
      aspectRatio: { type: 'select', label: '画幅', default: '1:1', options: ratios.map((value) => ({ value })) },
      imageSize: { type: 'select', label: '清晰度', default: '1K', options: sizes.map((value) => ({ value })) },
    },
  }
  model.limits = mediaLimits(model, 'image')
  const channel: ImageChannel = {
    id: QWEN_IMAGE_CHANNEL,
    label: '自部署',
    protocol: 'qwen-comfyui',
    models: [QWEN_IMAGE_MODEL],
    modelPoints: { [QWEN_IMAGE_MODEL]: QWEN_POINTS_PER_IMAGE },
    aspectRatios: ratios,
    imageSizes: sizes,
    supportsEdits: true,
    supportsReferenceImages: true,
    weight: 0,
    available: true,
    status: 'active',
  }
  return { model, channel }
}

async function appendImage(form: FormData, field: string, path: string) {
  const ext = extname(path).toLowerCase()
  const type = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
  form.append(field, new Blob([await readFile(path) as unknown as ArrayBuffer], { type }), basename(path))
}

/**
 * 下单。没附件是文生图（JSON），有附件是编辑（multipart，第一张当 `image_1`）。
 * 和 `submitJob` 同一条规矩：**回包里拿不到任务号就当没下成，绝不重发**。
 */
export async function createQwenJob(input: CreateImageInput): Promise<Job> {
  const attachments = input.attachments ?? []
  // 下单前就拦：它自己也会 422，但拦在这儿连一次往返都不花（文件头那段）
  if (attachments.length > 10) {
    throw new GatewayError(`Qwen Image 2.1 最多收 10 张图（主图 + 9 张参考，这次 ${attachments.length} 张）`, 400, 'too_many_references')
  }
  if (input.mask) throw new GatewayError('Qwen Image 2.1 不支持蒙版局部重绘', 400, 'mask_unsupported')
  const fields: Record<string, string | number> = {
    prompt: input.prompt,
    aspect_ratio: RATIOS[input.aspectRatio ?? ''] ?? RATIOS['1:1']!,
    megapixels: MEGAPIXELS[input.imageSize ?? ''] ?? MEGAPIXELS['1K']!,
    batch_size: 1,
    ...(typeof input.seed === 'number' ? { seed: input.seed } : {}),
  }
  let init: RequestInit
  let path: string
  if (attachments.length) {
    const form = new FormData()
    for (const [k, v] of Object.entries(fields)) form.append(k, String(v))
    await appendImage(form, 'image_1', attachments[0]!)
    for (const path of attachments.slice(1)) await appendImage(form, 'image_2', path)
    init = { method: 'POST', body: form }
    path = '/api/v1/image/edit'
  } else {
    init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fields) }
    path = '/api/v1/image/generate'
  }
  let taskId: unknown
  try {
    const res = await mediaRequest(base() + path, { ...init, signal: AbortSignal.timeout(120_000) })
    taskId = ((await res.json()) as { task_id?: unknown }).task_id
  } catch (err) {
    if (err instanceof GatewayError) throw err
    throw new GatewayError('创建响应未能确认：' + String(err), 0)
  }
  if (typeof taskId !== 'string' || !taskId) throw new GatewayError('创建响应缺少任务号', 0)
  return { id: JOB_PREFIX + taskId, status: 'queued', model: QWEN_IMAGE_MODEL, channel: QWEN_IMAGE_CHANNEL, raw: { task_id: taskId } }
}

interface QwenTask {
  status?: string
  progress?: number
  started_at?: string
  finished_at?: string
  output_files?: string[]
  error?: string
}

const STATUS: Record<string, JobStatus> = { success: 'completed', failed: 'failed', error: 'failed', queued: 'queued', pending: 'queued' }

/** 轮询一次，翻成网关任务的形状。404 原样抛（GatewayError），`collect` 那边认它 */
export async function getQwenJob(jobId: string): Promise<Job> {
  const taskId = jobId.slice(JOB_PREFIX.length)
  const res = await mediaRequest(`${base()}/api/v1/image/tasks/${encodeURIComponent(taskId)}`, { signal: AbortSignal.timeout(10_000) })
  const t = (await res.json()) as QwenTask
  const status = STATUS[String(t.status)] ?? 'running'
  const files = Array.isArray(t.output_files) ? t.output_files.length : 0
  // 两个时间戳是它本机的无时区写法，同一个时区相减照样对
  const elapsedMs = t.started_at && t.finished_at ? Date.parse(t.finished_at) - Date.parse(t.started_at) : NaN
  return {
    id: jobId,
    status,
    model: QWEN_IMAGE_MODEL,
    channel: QWEN_IMAGE_CHANNEL,
    progress: typeof t.progress === 'number' ? t.progress : undefined,
    ...(Number.isFinite(elapsedMs) && elapsedMs > 0 ? { elapsedMs } : {}),
    // 一单一张（batch_size 恒为 1），走 persist 里单图那条路，不进四候选那套
    ...(status === 'completed'
      ? { media: { url: `${base()}/api/v1/image/tasks/${encodeURIComponent(taskId)}/download?index=0`, mimeType: 'image/png' } }
      : {}),
    ...(status === 'completed' ? { pricing: { chargedPoints: Math.max(1, files) * QWEN_POINTS_PER_IMAGE } } : {}),
    ...(status === 'failed' ? { pricing: { chargedPoints: 0 }, error: `Qwen 服务：${t.error || '任务失败，没有给原因'}` } : {}),
    raw: t as Record<string, unknown>,
  }
}

/** 接进生成来源注册表的样子（providers.ts）。判据和原来 client.ts 里那几条 if 一字不差 */
export const qwenProvider: GenerationProvider = {
  id: 'qwen-image',
  catalog: () => {
    const q = qwenImageCatalog()
    return q ? { images: [q.model], channels: [q.channel] } : {}
  },
  ownsImage: (input) => input.model === QWEN_IMAGE_MODEL || input.channel === QWEN_IMAGE_CHANNEL,
  createImage: createQwenJob,
  ownsJob: (kind, jobId) => kind === 'images' && isQwenJob(jobId),
  getJob: (_kind, jobId) => getQwenJob(jobId),
  authFor: (target) => (isQwenTarget(target) ? qwenHeaders() : null),
}
