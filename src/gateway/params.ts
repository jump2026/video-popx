import type { ImagePriceInput } from './image-pricing.ts'
import { discover, imageChannelAcceptsReferences, imageChannelPoints, videoModel, type Discovery } from './client.ts'
import { channelRank } from './channel-policy.ts'
import { selectableMediaModel } from './availability.ts'
import { channelOf } from '../credentials.ts'
import type { CreateImageInput, ImageExtraParams, ImageModel, ImageParameterSchema, LoraVariant, VideoMode, VideoModel } from './types.ts'

/**
 * 参数适配层。
 *
 * 影片里只存语义意图（16:9、2K、5 秒），具体参数名和取值一律按网关实时返回的
 * schema 翻译 —— 因为不同模型的参数族完全不同：
 *   gpt-image-2  → size="2048x1152"（具体像素，支持自定义）
 *   gemini-*     → aspectRatio="16:9" + imageSize="2K"（枚举档位）
 * 而且部署环境随时可能增删模型。写死任何一边，换个模型就炸。
 */

/** 画质档位 → 长边像素目标。用于把语义档位翻译成 size 族模型的具体尺寸。 */
const TIER_LONG_EDGE: Record<string, number> = { '512': 512, '1K': 1280, '2K': 2048, '3K': 3072, '4K': 3840 }

/**
 * 清晰度这一格**只可能是这五个词**。
 *
 * 不是「这个模型支持哪几档」（那是 `imageOptions` 按 schema 现算的，逐模型不同），
 * 是**语义档位表本身的全部键** —— 下面 `qualities` 那行就是拿它过滤出来的，
 * 所以任何模型给得出的档都在这五个里头。
 *
 * 存在的理由：`validateParams` 对 `optionsFrom` 的格子一直是「随便什么字符串都收」，
 * 于是 2026-09-12 线上真存进去 9 张卡 `quality: 'high'` —— 那是**画质**
 * （renderQuality: 低/标准/高）的值，被写进了**清晰度**这一格。
 * 后果不是报错而是**静静降级**：`pickTier` 查不到 'high'，按 `?? TIER_LONG_EDGE['2K']`
 * 当 2K 出图，卡上却还写着 high，又一处「显示≠下单」。
 */
export const IMAGE_TIERS = Object.keys(TIER_LONG_EDGE)

/**
 * 图片面板共用的常见画幅。
 *
 * 只给“用提示词控制画幅”的模型展示；有独立参数的模型仍完全听它自己的 schema，
 * 不拿这份表冒充上游参数清单。Seedream 官方支持在提示词中指定比例，且能按提示词/
 * 参考图推断画幅，所以它没有 `aspectRatio` 字段不等于没有画幅能力。
 */
export const PROMPT_ASPECT_RATIOS = [
  '1:1', '1:2', '2:1', '9:16', '16:9', '3:4', '4:3',
  '3:2', '2:3', '5:4', '4:5', '21:9', '9:21',
]

/**
 * 档位的高低，用来判断「这一档比那一档低」。
 *
 * 排序依据是**我们自己的语义档位表**（上面那行），不是网关下发的东西 ——
 * 所以按它排不算「在调用方写死模型参数」，它本来就是我们定义的一把尺。
 * 认不出的档位排到最后（Infinity）：不认识的东西不能被当成「更低的那一档」送出去。
 */
export const tierRank = (t: string): number => TIER_LONG_EDGE[t] ?? Infinity

/**
 * 视频清晰度的高低。**只用来在「请求的那一档这个模型没有」的时候挑一个替代**，
 * 不参与估价（那是 `pointRates` 的事，按命中的那一档现查）。
 *
 * 原来那儿写的是 `resolutions[resolutions.length - 1]`，靠的是「网关按升序报」
 * 这个没人写下来的假设。2026-09-22 把 29 个视频模型逐个数了一遍：**28 个升序，
 * `MiniMax-H3-Fast` 一个是 `["768p","544p"]`，降序** —— 于是同一行代码在 28 个
 * 模型上是「取最高的那一档」，在它身上变成「取最低的那一档」，要 1080p 得到 544p。
 * 而 544p 恰好是它默认 LoRA 版本接不了的那一档（见下面 `loraVariant` 那段），
 * 两件事是同一个根：**都是把「模型自报的顺序」当成了语义。**
 *
 * 认不出的档位排 -1 而不是 Infinity：这把尺是用来挑「最高的那一档」的，
 * 不认识的东西不能冒充最高。全都认不出时退回原来的「取最后一个」，
 * 行为跟改之前一模一样。
 */
const VIDEO_RES_RANK: Record<string, number> = {
  '480p': 480, '512p': 512, '544p': 544, '720p': 720, '768p': 768, '1080p': 1080, '2k': 1440, '4k': 2160,
}
const resRank = (r: string): number => VIDEO_RES_RANK[String(r).toLowerCase()] ?? -1
const highestResolution = (list: string[]): string =>
  list.reduce((best, r) => (resRank(r) > resRank(best) ? r : best), list[list.length - 1]!)

export function ratioOf(aspectRatio: string): number {
  const [w, h] = aspectRatio.split(':').map(Number)
  return w && h ? w / h : 16 / 9
}

/** 解析 schema 里 "1920 / 1088" 这种比例串 */
function parseOptionRatio(s: unknown): number | null {
  if (typeof s !== 'string') return null
  const [a, b] = s.split('/').map((x) => Number(x.trim()))
  return a && b ? a / b : null
}

function nearest<T>(items: T[], score: (t: T) => number): T | undefined {
  return items.length ? items.reduce((best, t) => (score(t) < score(best) ? t : best)) : undefined
}

interface SelectOption {
  value: string
  label?: string
  aspectRatio?: string
  experimental?: boolean
}

interface SizeConstraints {
  multipleOf?: number
  maxDimension?: number
  minPixels?: number
  maxPixels?: number
  maxAspectRatio?: number
}

/**
 * 一个 select 参数里「最好的那一档」。
 *
 * 用途只有一个：**质量类参数一律顶格送**。用户负责创意，我们负责结果 ——
 * 而这两个参数（`quality` / `inputFidelity`）在网关那边是**平价的**：
 * gpt-image-2 的 `pricing` 是 `minPoints 1 / maxPoints 1`，顶格不多花一分钱。
 * 那就没有任何理由停在 `auto` 和 `low` 上。
 *
 * 「不要在调用方写死参数选项」这条规矩没有被破：清单还是网关实时给的 schema，
 * 这里只是在**它给出的 options 里**挑一个 —— 先认 `high` 这个值，
 * 认不出就取最后一档（schema 一律低→高排）。哪天网关把档位改名或加档，这里跟着变。
 *
 * `experimental` 的档跳过：那是拿来试的，不是拿来交付的。
 */
function strongest(options: SelectOption[] | undefined): string | undefined {
  const usable = (options ?? []).filter((o) => !o.experimental && o.value !== 'auto')
  return usable.find((o) => o.value === 'high')?.value ?? usable[usable.length - 1]?.value
}

const round = (n: number, step: number) => Math.max(step, Math.round(n / step) * step)

/** 无匹配预设时按约束算一个自定义尺寸；schema 里 allowCustom=true 才会走到这 */
function customSize(aspect: number, longEdge: number, c: SizeConstraints): string {
  const step = c.multipleOf ?? 8
  const maxDim = c.maxDimension ?? 4096
  let w = aspect >= 1 ? longEdge : longEdge * aspect
  let h = aspect >= 1 ? longEdge / aspect : longEdge

  const fit = (scale: number) => {
    w *= scale
    h *= scale
  }
  if (Math.max(w, h) > maxDim) fit(maxDim / Math.max(w, h))
  const px = () => w * h
  if (c.maxPixels && px() > c.maxPixels) fit(Math.sqrt(c.maxPixels / px()))
  if (c.minPixels && px() < c.minPixels) fit(Math.sqrt(c.minPixels / px()))

  const limit = Math.floor(maxDim / step) * step
  const valid = (x: number, y: number) => x >= step && y >= step && x <= limit && y <= limit
    && (!c.minPixels || x * y >= c.minPixels) && (!c.maxPixels || x * y <= c.maxPixels)
    && (!c.maxAspectRatio || Math.max(x / y, y / x) <= c.maxAspectRatio)
  const rw = Math.min(round(w, step), limit), rh = Math.min(round(h, step), limit)
  if (valid(rw, rh)) return `${rw}x${rh}`

  // 缩放后的浮点尺寸合规，不代表取整后仍合规（1K 3:1 曾变成 1408x464）。
  // 在合法网格内选最接近目标画幅与尺寸的点，同时守住像素上下限。
  let best: { width: number; height: number; score: number } | undefined
  for (let x = step; x <= limit; x += step) {
    const lo = Math.ceil(Math.max(step, (c.minPixels ?? 0) / x, c.maxAspectRatio ? x / c.maxAspectRatio : 0) / step) * step
    const hi = Math.floor(Math.min(limit, (c.maxPixels ?? Infinity) / x, c.maxAspectRatio ? x * c.maxAspectRatio : Infinity) / step) * step
    if (lo > hi) continue
    for (const y of new Set([lo, hi, Math.max(lo, Math.min(hi, round(x / aspect, step)))])) {
      if (!valid(x, y)) continue
      const score = Math.abs(Math.log(x / w)) + Math.abs(Math.log(y / h)) + 4 * Math.abs(Math.log(x / y / aspect))
      if (!best || score < best.score) best = { width: x, height: y, score }
    }
  }
  if (!best) throw new Error('模型尺寸约束没有可用的像素组合')
  return `${best.width}x${best.height}`
}

/** 一个模型的参数表。网关按 schema 校参数，所以「送什么」永远从这里现读 */
interface ParamSchema {
  default?: unknown
  options?: SelectOption[]
  allowCustom?: boolean
  constraints?: SizeConstraints
  editOnly?: boolean
}
type ParamMap = Record<string, ParamSchema | undefined>

/**
 * 图片卡会保存的模型专属参数。字段名是网关协议，取值/默认值/支持型号仍全部读实时目录。
 * 新型号只要沿用这些协议字段就会自动接入；网关真加了新字段，catalog 审计仍会响。
 */
export const IMAGE_EXTRA_PARAM_KEYS = [
  // 前两项是产品语义字段，不是上游原名；translateImageExtraParams 会按实时 schema 翻译。
  'renderQuality', 'imageCount',
  'background', 'outputFormat', 'outputCompression', 'inputFidelity', 'watermark',
  'speedMode', 'hd', 'stylize', 'chaos', 'seed', 'style', 'draft', 'referenceMode', 'webSearch',
] as const
export type ImageExtraParamKey = typeof IMAGE_EXTRA_PARAM_KEYS[number]

export interface ImageControl {
  key: ImageExtraParamKey
  label: string
  type: 'select' | 'range' | 'number' | 'boolean'
  default?: string | number | boolean
  options?: { value: string; label: string }[]
  min?: number
  max?: number
  step?: number
  channelProtocols: string[]
  editOnly?: boolean
  visibleWhen?: Record<string, Array<string | number | boolean>>
}

const setValue = (v: unknown) => v !== undefined && v !== null && v !== ''

/** 从节点整包 params 里只摘图片模型专属字段；false 和 0 不能被 truthy 判断吃掉。 */
export function imageExtraValues(values: Record<string, unknown>): Partial<ImageExtraParams> {
  const out: Record<string, unknown> = {}
  for (const key of IMAGE_EXTRA_PARAM_KEYS) {
    if (Object.hasOwn(values, key) && setValue(values[key])) out[key] = values[key]
  }
  return out as Partial<ImageExtraParams>
}

/**
 * 把一包图片专属参数收窄到同一组渠道协议。
 *
 * 图片卡会经历「先选速度、后接参考图」「Agent 局部更新 referenceMode」这类分步编辑，
 * 因此节点上可能暂时同时留着两条互斥协议的旧值。真正下单时，已经由参考图用途或显式
 * 渠道确定了协议，就应当摘掉另一条协议的陈值；否则还没走到渠道选择便被参数交集拦住，
 * 用户只能来回清格子。没有协议声明的通用参数原样保留。
 */
export function imageExtraValuesForProtocols(
  m: ImageModel,
  values: Partial<ImageExtraParams> | undefined,
  protocols: readonly string[],
): { value: Partial<ImageExtraParams>; removed: ImageExtraParamKey[] } {
  const value: Record<string, unknown> = {}
  const removed: ImageExtraParamKey[] = []
  for (const key of IMAGE_EXTRA_PARAM_KEYS) {
    const raw = values?.[key]
    if (!setValue(raw)) continue
    const own = (m.parameters[key]?.channelProtocols ?? [])
      .filter((v): v is string => typeof v === 'string' && Boolean(v))
    if (protocols.length && own.length && !own.some((p) => protocols.includes(p))) {
      removed.push(key)
      continue
    }
    value[key] = raw
  }
  return { value: value as Partial<ImageExtraParams>, removed }
}

/**
 * 返回参考图任务真正能执行的模型版本。
 *
 * 2026-09-05 直连实测（同一张 1456x816 PNG、同一条 Legnext）：V8.2 与 V8.1
 * 都在 68% 失败且不扣点，V7 在 82.8 秒后正常返回 4 张并扣 6 点。无参考图的
 * V8.2 走 midjourney-api 正常，所以不能全局降级。
 *
 * 这是一条刻意收窄的临时兼容覆盖：只在确实带参考图、且实时目录里仍有可用的
 * V7 Legnext 编辑渠道时生效。等 Legnext 正式接收 V8.2 参考图后删除这条覆盖。
 *
 * **这不是 MJ 型号的限制，是 Legnext 这条渠道的**：别的通道上 V8.2 带参考图是起作用的。
 * 上面那句「等 Legnext 正式接收后删除」是这条覆盖的正确归宿，别把它改写成「V8.2 不支持参考图」。
 */
export function imageExecutionModelForReferences(
  d: Pick<Discovery, 'imageModels' | 'channels'>,
  requestedModel: string,
  editing: boolean,
): string {
  if (!editing || requestedModel !== 'midjourney-v8.2') return requestedModel
  // 2026-09-08：网关新增 URL 参考图能力，原型号有可用渠道时不再走旧版兼容。
  if (d.channels.some((c) => c.available && c.models.includes(requestedModel) &&
    c.supportsReferenceImages === true)) return requestedModel
  const fallback = 'midjourney-v7'
  if (!d.imageModels.some((m) => m.id === fallback)) return requestedModel
  const usable = d.channels.some((c) =>
    c.available && c.protocol === 'legnext' && c.supportsEdits === true && c.models.includes(fallback))
  return usable ? fallback : requestedModel
}

/** 一条模型给画布、Agent 和外部 AI 共用的专属控件清单。 */
export function imageControls(m: ImageModel, protocol?: string | readonly string[]): ImageControl[] {
  const out: ImageControl[] = []
  const allowedProtocols = typeof protocol === 'string' ? [protocol] : protocol
  for (const key of IMAGE_EXTRA_PARAM_KEYS) {
    const s = m.parameters[key]
    if (!s || !['select', 'range', 'number', 'boolean'].includes(String(s.type))) continue
    const protocols = (s.channelProtocols ?? []).filter((v): v is string => typeof v === 'string' && Boolean(v))
    if (allowedProtocols !== undefined && protocols.length && !protocols.some((p) => allowedProtocols.includes(p))) continue
    const type = s.type as ImageControl['type']
    const control: ImageControl = {
      key, label: typeof s.label === 'string' && s.label ? s.label : key, type, channelProtocols: protocols,
      editOnly: s.editOnly === true,
      visibleWhen: s.visibleWhen,
    }
    if (setValue(s.default) && ['string', 'number', 'boolean'].includes(typeof s.default)) {
      control.default = s.default as string | number | boolean
    }
    // 参考图编辑的保真度与 quality 一样同价：产品默认顶格，不能让 UI 写 low、实际送 high。
    if (key === 'inputFidelity') {
      const top = strongest((s.options ?? []).map((o) => ({ ...o, value: String(o.value) })))
      if (top) control.default = top
    }
    if (type === 'select') {
      control.options = (s.options ?? []).map((o) => ({
        value: String(o.value), label: typeof o.label === 'string' && o.label ? o.label : String(o.value),
      }))
    }
    if (typeof s.min === 'number') control.min = s.min
    if (typeof s.max === 'number') control.max = s.max
    if (typeof s.step === 'number') control.step = s.step
    out.push(control)
  }
  return out
}

/**
 * 一次图片任务会交付几张候选。MJ / NIJI 的实时目录目前仍报 resultCount=1，
 * 但同一任务的真实终态会返回 4 个 results；生产库里 5 批成功结果也都是 4 张。
 * 所以这族先按它同时暴露的 stylize + chaos 识别为四候选，其余模型照目录声明。
 * 等上游把 MJ / NIJI 的 resultCount 改成 4，这个兼容分支仍得到同一个结果。
 */
export function imageResultCount(m: ImageModel): number {
  const declared = [m.resultCount, m.outputCount, m.imagesPerTask]
    .map(Number).find((n) => Number.isInteger(n) && n > 0)
  if (m.parameters.stylize && m.parameters.chaos) return Math.max(declared ?? 0, 4)
  return declared ?? 1
}

/** 三档画质里，当前模型真正收得下哪些。值仍完全来自实时 schema。 */
export function imageRenderQualities(m: ImageModel): string[] {
  const allowed = new Set(['low', 'medium', 'high'])
  return (m.parameters.quality?.options ?? [])
    .map((o) => String(o.value))
    .filter((v) => allowed.has(v))
}

/** 1/2/4 张里，当前模型能兑现哪些；1 张就是关闭组图。 */
export function imageCounts(m: ImageModel): number[] {
  const seq = m.parameters.sequentialImageGeneration
  const max = m.parameters.maxImages
  const modes = (seq?.options ?? []).map((o) => String(o.value))
  if (!seq || !max || !modes.includes('disabled') || !modes.includes('auto')) return []
  const lo = typeof max.min === 'number' ? max.min : 2
  const hi = typeof max.max === 'number' ? max.max : 1
  return [1, ...Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i)]
    .filter((n, i, all) => all.indexOf(n) === i)
}

/**
 * 显式设置了渠道专属参数时，这一单必须走哪些协议。多个参数取交集；交集为空就直接报清楚，
 * 不能任挑一条渠道再让另一个参数静默失效。false/0 都是显式值，必须参与判断。
 */
export function imageRequiredProtocols(m: ImageModel, values: Partial<ImageExtraParams> | undefined): string[] {
  let required: string[] | null = null
  const names: string[] = []
  for (const key of IMAGE_EXTRA_PARAM_KEYS) {
    if (!setValue(values?.[key])) continue
    const s = m.parameters[key]
    const protocols = (s?.channelProtocols ?? []).filter((v): v is string => typeof v === 'string' && Boolean(v))
    if (!s || !protocols.length) continue
    names.push(s.label || key)
    required = required === null ? [...protocols] : required.filter((p) => protocols.includes(p))
  }
  if (required && !required.length) {
    throw new Error(`${names.join('、')}不能在同一条图片渠道上同时生效：清掉其中一格，或改用兼容的参数组合`)
  }
  return required ?? []
}

export function translateImageExtraParams(
  m: ImageModel,
  values: Partial<ImageExtraParams> | undefined,
  protocol: string | undefined,
  editing = false,
): Partial<CreateImageInput> {
  const out: Partial<CreateImageInput> = {}
  for (const key of IMAGE_EXTRA_PARAM_KEYS) {
    if (key === 'renderQuality' || key === 'imageCount') continue
    const raw = values?.[key]
    if (!setValue(raw)) continue
    const s: ImageParameterSchema | undefined = m.parameters[key]
    // 换过模型后节点上可能留着旧型号的值。模型没声明就不送，绝不能污染新请求。
    if (!s) continue
    const protocols = s.channelProtocols ?? []
    // 渠道未知（最后的 gateway auto 兜底）时也不冒送协议专属字段。
    if (protocols.length && (!protocol || !protocols.includes(protocol))) continue
    if (s.editOnly && !editing) continue
    if (s.visibleWhen) {
      const visible = Object.entries(s.visibleWhen).every(([other, allowed]) => {
        const otherSchema = m.parameters[other]
        const actual = (values as Record<string, unknown> | undefined)?.[other] ?? otherSchema?.default
        return allowed.map(String).includes(String(actual))
      })
      // 换格式后节点可能还留着旧压缩率；不让陈值污染新请求。
      if (!visible) continue
    }

    if (s.type === 'boolean') {
      if (typeof raw !== 'boolean') throw new Error(`${s.label || key}只能是 true / false`)
      ;(out as Record<string, unknown>)[key] = raw
      continue
    }
    if (s.type === 'number' || s.type === 'range') {
      const n = Number(raw)
      if (!Number.isFinite(n)) throw new Error(`${s.label || key}要填数字`)
      if (typeof s.min === 'number' && n < s.min) throw new Error(`${s.label || key}不能小于 ${s.min}`)
      if (typeof s.max === 'number' && n > s.max) throw new Error(`${s.label || key}不能大于 ${s.max}`)
      ;(out as Record<string, unknown>)[key] = n
      continue
    }
    if (s.type === 'select') {
      const hit = (s.options ?? []).find((o) => String(o.value) === String(raw))
      if (!hit) {
        throw new Error(`${s.label || key}只能是 ${(s.options ?? []).map((o) => o.value).join(' / ')}`)
      }
      ;(out as Record<string, unknown>)[key] = hit.value
    }
  }

  /*
   * 画质档是「低/标准/高画质」，而我们已有的 quality 是
   * 512/1K/2K/4K 清晰度语义。不能让两个同名字段互相覆盖，所以节点存
   * renderQuality，到这一层才翻译成网关真正的 quality。模型没声明就不送。
   */
  if (setValue(values?.renderQuality) && m.parameters.quality?.type === 'select') {
    const raw = String(values!.renderQuality)
    const hit = (m.parameters.quality.options ?? []).find((o) => String(o.value) === raw)
    if (!hit) throw new Error(`画质只能是 ${(m.parameters.quality.options ?? []).map((o) => o.value).join(' / ')}`)
    out.quality = hit.value as CreateImageInput['quality']
  }

  /*
   * 这是真组图，不是调用方循环下 N 单。1 张显式关组图；2/4 张打开 auto，
   * maxImages 只是上限，最终张数由 Seedream 自己决定（目录 warning 的原意）。
   */
  if (setValue(values?.imageCount) && m.parameters.sequentialImageGeneration && m.parameters.maxImages) {
    const count = Number(values!.imageCount)
    if (!Number.isInteger(count) || count < 1) throw new Error('生成数量要填正整数')
    const modes = (m.parameters.sequentialImageGeneration.options ?? []).map((o) => String(o.value))
    if (count === 1) {
      if (modes.includes('disabled')) out.sequentialImageGeneration = 'disabled'
    } else {
      const s = m.parameters.maxImages
      if (!modes.includes('auto')) return out
      if (typeof s.min === 'number' && count < s.min) throw new Error(`组图至少 ${s.min} 张`)
      if (typeof s.max === 'number' && count > s.max) throw new Error(`组图最多 ${s.max} 张`)
      out.sequentialImageGeneration = 'auto'
      out.maxImages = count
    }
  }

  if (out.background === 'transparent' && out.outputFormat === 'jpeg') {
    throw new Error('透明背景只支持 PNG 或 WebP；请把输出格式改为 PNG/WebP，或关闭透明背景')
  }
  return out
}

/**
 * 「清晰度是一档一档的」那一族，连同它在这个模型上**叫什么名字**。
 *
 * Gemini 叫 `imageSize`，Seedream 叫 `size` —— 名字不同，值都是 `1K/2K/4K` 这种语义档。
 * 2026-09-01 之前这里是**按名字分族**的，于是网关上新的 Seedream
 * （`size` 是 select，options 就是 1K/2K/4K）掉进了「像素族」那条分支：
 * `1K` 过不了 `WxH` 的解析、又没有 `allowCustom`，最后送出去一个 `size:"auto"`，
 * 回来 `400 不支持的图片参数 size。可选值：1K、2K、4K`。库里 6 条、两个用户、成功 0 条。
 * 所以判据改成**看值长什么样**，不看名字 —— 下一家换个名字上来照样接得住。
 */
function tierParam(p: ParamMap): { key: 'imageSize' | 'size'; options: SelectOption[] } | null {
  for (const key of ['imageSize', 'size'] as const) {
    const options = (p[key]?.options ?? []).filter((o) => o.value !== 'auto')
    // 里面有 `1024x1024` 这种就不是档位族，是下面那条像素族（gpt-image-2 的 size）
    if (options.length && !options.some((o) => /^\d+x\d+$/.test(o.value))) return { key, options }
  }
  return null
}

/**
 * 在这一族给得出的档位里挑一档。
 *
 * 要哪档有哪档就给哪档；没有的话按**我们自己那把尺**（`TIER_LONG_EDGE`）取最近的一档。
 * 以前这儿写的是「没有就退回 2K」，那对「请 512、模型只有 1K/2K/4K」的人是**往上抬**
 * —— 更贵更慢，而且不是他要的那一档。取最近的才是照着意图走。
 */
function pickTier(options: SelectOption[], want: string): string | undefined {
  const exact = options.find((o) => o.value === want)
  if (exact) return exact.value
  const target = TIER_LONG_EDGE[want] ?? TIER_LONG_EDGE['2K']!
  const known = options.filter((o) => TIER_LONG_EDGE[o.value] !== undefined)
  return nearest(known, (o) => Math.abs(TIER_LONG_EDGE[o.value]! - target))?.value
    ?? options.find((o) => o.value === '2K')?.value
    ?? options[options.length - 1]?.value
}

/**
 * `outputFormat` 只在模型**报了这一栏**的时候送。
 *
 * 原来是像素族那条分支里写死的 `outputFormat:'png'` —— gpt-image-2 有这一栏，所以一直没事。
 * 可 Seedream 4.0 / 4.5 / 5.0 Pro 的 parameters 里根本没有它（只有 5.0 Lite 有）。
 * 送一个模型没声明的参数，最好的下场是被忽略，最坏是 400 —— `size` 那一发就是这么来的，
 * 而 400 的文案只报第一个撞上的参数，修好 size 之后它就该轮到 outputFormat 了。
 * 所以规矩统一成一句：**声明过的才送**。
 */
function formatOf(p: ParamMap): Partial<CreateImageInput> {
  return (p.outputFormat?.options ?? []).some((o) => o.value === 'png') ? { outputFormat: 'png' } : {}
}

export interface StillSpec {
  aspectRatio: string
  /** '512' | '1K' | '2K' | '4K' —— 语义档位，由适配层翻译 */
  quality: string
  /**
   * 这次是不是「对着参考图再画一张」。
   *
   * 有些保真参数标着 `editOnly` —— 纯文生图的时候送出去可能被网关拒。
   * 由调用方按「有没有附件」判断，这一层不猜。
   */
  editing?: boolean
  /** 卡上显式填写的模型专属参数；未填写的一律交给模型自己的 default。 */
  extra?: Partial<ImageExtraParams>
  /** 已选渠道的协议，用来摘掉这条渠道收不下的专属字段。 */
  channelProtocol?: string
}

/**
 * 把语义意图翻译成某个图片模型真正接受的参数。
 * 返回的对象直接展开进 createImageJob。
 */
export async function imageParams(modelId: string, spec: StillSpec): Promise<Partial<CreateImageInput>> {
  const { imageModels } = await discover()
  const model = imageModels.find((m) => m.id === modelId)
  if (!model) {
    throw new Error(`图片模型 ${modelId} 当前不可用。可用：${imageModels.map((m) => m.id).join(', ')}`)
  }
  const p = model.parameters as ParamMap
  const aspect = ratioOf(spec.aspectRatio)
  const extra = translateImageExtraParams(model, spec.extra, spec.channelProtocol, spec.editing === true)

  /**
   * 质量类参数顶格。**平价，所以没有取舍**（见 `strongest` 的注释）。
   *
   * 这两个的默认值都偏保守 —— `quality` 默认 `auto`、`inputFidelity` 默认 `low`，
   * 而 `low` 的意思是「参考图只当个大概，模型可以重画」。我们几乎每一次出图
   * 都是拿定妆照/三视图当参考的编辑模式，`low` 正好把我们花钱买来的那张锚给松掉了：
   * 脸和衣服会飘，而飘了之后只能重抽，重抽又没有 seed（网关不提供），就是重新赌一次。
   *
   * 唯一的代价是慢一点（schema 自己在 `quality: high` 上挂了 warning）。
   * 超时的产物扣费为 0，管线会重试换渠道，代价是可控的；而糊掉的脸不可控。
   */
  const boosts: Partial<CreateImageInput> = {}
  if (p.quality?.options && !extra.quality) {
    // 三档同价，默认直接用目录里最强的一档；用户仍可在卡上显式改成低/标准。
    const q = strongest(p.quality.options)
    if (q) boosts.quality = q as CreateImageInput['quality']
  }
  if (p.inputFidelity?.options && (!p.inputFidelity.editOnly || spec.editing)) {
    const f = strongest(p.inputFidelity.options)
    if (f) boosts.inputFidelity = f as CreateImageInput['inputFidelity']
  }

  /*
   * 档位族：清晰度是一档一档的枚举（Gemini 的 `imageSize`、Seedream 的 `size`，见 `tierParam`）。
   *
   * 画幅独立参数**只在模型报了 aspectRatio 这一栏时才送**。Seedream 没有这个字段，
   * 硬送会 400；它的画幅由 `imagePromptForAspect` 在仅出站提示词中控制。
   */
  const tier = tierParam(p)
  if (tier) {
    const out: Partial<CreateImageInput> = { ...boosts, ...formatOf(p), ...extra }
    out[tier.key] = pickTier(tier.options, spec.quality)
    if (p.aspectRatio?.options?.length) {
      const ar =
        p.aspectRatio.options.find((o) => o.value === spec.aspectRatio) ??
        nearest(p.aspectRatio.options, (o) => Math.abs(ratioOf(o.value) - aspect))
      if (ar) out.aspectRatio = ar.value
    }
    return out
  }

  /*
   * Seedream 的 size 是混合表：既有 `2K/3K/4K` 自适应档，也有 `2560x1440`
   * 这类精确预设。tierParam 为避免把像素表误判成纯档位族会跳过它；但用户明确
   * 选了目录真实存在的自适应档时，应优先原样发送，不能把 3K 悄悄吸成 2560x1440。
   */
  const namedSize = (p.size?.options ?? []).find((o) => o.value === spec.quality && TIER_LONG_EDGE[o.value])
  if (namedSize) return { ...boosts, ...formatOf(p), ...extra, size: namedSize.value }

  // 像素族：size 的值就是像素（GPT Image）
  if (p.size) {
    const longEdge = TIER_LONG_EDGE[spec.quality] ?? TIER_LONG_EDGE['2K']!
    const opts = (p.size.options ?? []).filter((o) => o.value !== 'auto')
    // 预设必须同时匹配画幅和清晰度；仅画幅相同不能把 2K 吸到 1536px。
    const sameRatio = opts.filter((o) => {
      const r = parseOptionRatio(o.aspectRatio)
      return r !== null && Math.abs(r - aspect) / aspect < 0.02
    })
    const picked = nearest(sameRatio, (o) => Math.abs(Number(o.value.split('x')[0]) - (aspect >= 1 ? longEdge : longEdge * aspect)))
    if (p.size.allowCustom) {
      const custom = customSize(aspect, longEdge, p.size.constraints ?? {})
      const targetEdge = Math.max(...custom.split('x').map(Number))
      const presetEdge = picked ? Math.max(...picked.value.split('x').map(Number)) : 0
      const matchesTier = picked && Math.abs(presetEdge - targetEdge) <= (p.size.constraints?.multipleOf ?? 8)
      return { ...boosts, ...formatOf(p), ...extra, size: matchesTier ? picked.value : custom }
    }
    if (picked) return { ...boosts, ...formatOf(p), ...extra, size: picked.value }
    return { ...boosts, ...formatOf(p), ...extra, size: 'auto' }
  }

  // 只有独立画幅、没有清晰度/像素尺寸的一族（Midjourney / NIJI）。
  // 之前这一族会直接掉到 return boosts，目录明明报了 8 档比例却一格都送不出去。
  if (p.aspectRatio?.options?.length) {
    const ar = p.aspectRatio.options.find((o) => o.value === spec.aspectRatio)
      ?? nearest(p.aspectRatio.options, (o) => Math.abs(ratioOf(o.value) - aspect))
    return { ...boosts, ...extra, ...(ar ? { aspectRatio: ar.value } : {}) }
  }

  return { ...boosts, ...extra }
}

/**
 * 一个图片模型**真正给得出**的画幅和清晰度档位 —— 面板上那两个下拉列什么，照这份来。
 *
 * 补这一份是因为「支持分辨率」以前只做了一半：翻译那一半（上面 `imageParams`）
 * 一直在按模型的参数族翻译，可**面板那一半从来没问过模型**。后果有两种，
 * 都花过钱：
 *   - 画幅那格在出图节点上退化成一个自由文本框（画布的 `optionsFor` 只给视频节点出选项），
 *     手打一个模型没有的比例，`imageParams` 会静静吸到最近的一档；
 *   - 清晰度那格写死 512/1K/2K/4K 四档，而 gemini-3-pro-image 的 `imageSize`
 *     只报 1K/2K/4K —— 选了 512，翻译层退回 2K，页面上还写着 512。
 *
 * 所以这儿一个数都不写死，全从模型自己的 schema 现算：
 *   档位族（Gemini）→ 直接就是它的 `aspectRatio` / `imageSize` 两份 options；
 *   像素族（GPT Image）→ 从 `size` 的预设尺寸反推比例，清晰度按它的像素约束筛。
 */
export interface ImageOptions {
  aspectRatios: string[]
  /** 我们的语义档位（`TIER_LONG_EDGE` 的键）里，这个模型给得出的那几档 */
  qualities: string[]
  /**
   * 画幅这一栏**送不送得出去**。
   *
   * 和「`aspectRatios` 是不是空的」不是一回事：没有独立参数仍可能通过提示词控制。
   * `aspectRatioControl` 才是完整结论；这一栏只是兼容旧调用方。
   */
  takesAspectRatio: boolean
  /**
   * 画幅是怎么兑现的：
   * - parameter：独立参数或像素尺寸；
   * - prompt：在仅发送给上游的提示词末尾声明（Seedream）；
   * - none：当前没有可靠控制方式。
   *
   * `takesAspectRatio` 暂时保留给旧调用方，值等于这里不是 `none`。
   */
  aspectRatioControl: 'parameter' | 'prompt' | 'none'
}

/** Seedream 是目前明确支持“提示词指定比例”、但网关没有独立画幅参数的图片族。 */
function promptControlsAspect(m: ImageModel): boolean {
  const key = `${m.id} ${m.label ?? ''} ${m.provider ?? ''}`.toLowerCase()
  return key.includes('seedream')
}

/**
 * `1920x1088` → `16:9`。先约分，约不成人话才退回近似。
 *
 * 1920:1088 约出来是 30:17 —— 数学上没错，可它既不是用户认得的写法，
 * 也不是别的模型报得出来的档位（Gemini 那份 options 里只有 16:9）。
 * 同一个概念在两个模型上显示成两种写法，用户会以为那是两回事。
 * 那 1088 本来就是 `multipleOf: 16` 凑出来的（16:9 的 1080 不是 16 的倍数），
 * 它想说的就是 16:9。
 *
 * 反过来也不能一律近似：`1280x720` 精确就是 16:9，可 2% 容差内 7:4 会先命中 ——
 * 把一个精确值改写成一个近似值，是这两种错里更坏的那个。
 */
function niceRatio(w: number, h: number): string {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a)
  const d = g(w, h)
  // 约完两头都在 21 以内就是人话（21:9 是这一带最宽的常见档），直接用
  if (w / d <= 21 && h / d <= 21) return `${w / d}:${h / d}`
  /*
   * 近似之前先转成横向（长边比短边）。
   *
   * 不转的话竖幅会挑出一个怪值：1088x1920 的比是 0.5667，而「分母不超过 9」
   * 这条限制下够不着 9:16（它的分母是 16），只能退到 4:7 ——
   * 明明它就是 16:9 转个身。同一个比例横着叫 16:9、竖着叫 4:7，那比不近似还糟。
   */
  const flip = w < h
  const r = flip ? h / w : w / h
  let best = { p: 1, q: 1, err: Infinity }
  for (let q = 1; q <= 9; q++) {
    const p = Math.max(1, Math.round(r * q))
    const err = Math.abs(p / q - r)
    if (err < best.err - 1e-9) best = { p, q, err }
  }
  const e = g(best.p, best.q)
  const [a, b] = [best.p / e, best.q / e]
  return flip ? `${b}:${a}` : `${a}:${b}`
}

export function imageOptions(m: ImageModel): ImageOptions {
  // 源站接受画幅字段，但尚未给出可选档位；留自由输入，不套供应商的提示词推断。
  if (m.viaSource) return { aspectRatios: [], qualities: [], takesAspectRatio: true, aspectRatioControl: 'parameter' }
  const p = m.parameters as Record<string, { options?: SelectOption[]; allowCustom?: boolean; constraints?: SizeConstraints }>
  const tiers = Object.keys(TIER_LONG_EDGE)

  // 档位族：模型自己报的清单，原样用（Gemini 报 aspectRatio + imageSize，Seedream 只报 size）
  const tier = tierParam(p)
  if (tier) {
    const parameterRatios = (p.aspectRatio?.options ?? []).map((o) => o.value).filter((v) => v && v !== 'auto')
    const aspectRatioControl: ImageOptions['aspectRatioControl'] = parameterRatios.length
      ? 'parameter'
      : promptControlsAspect(m) ? 'prompt' : 'none'
    const aspectRatios = aspectRatioControl === 'prompt' ? [...PROMPT_ASPECT_RATIOS] : parameterRatios
    return {
      aspectRatios,
      qualities: tier.options.map((o) => o.value).filter((v) => tiers.includes(v)),
      takesAspectRatio: aspectRatioControl !== 'none',
      aspectRatioControl,
    }
  }

  // Seedream 的混合 size 表优先把它明确声明的语义档原样露出来（尤其是 3K）。
  const namedSizes = (p.size?.options ?? []).map((o) => o.value).filter((v) => tiers.includes(v))
  if (namedSizes.length) {
    const aspectRatioControl: ImageOptions['aspectRatioControl'] = promptControlsAspect(m) ? 'prompt' : 'parameter'
    const pixelRatios = (p.size?.options ?? []).map((o) => o.value).filter((v) => /^\d+x\d+$/.test(v))
      .map((v) => v.split('x').map(Number) as [number, number])
    return {
      aspectRatios: aspectRatioControl === 'prompt'
        ? [...PROMPT_ASPECT_RATIOS]
        : [...new Set(pixelRatios.map(([w, h]) => niceRatio(w, h)))],
      qualities: [...new Set(namedSizes)],
      takesAspectRatio: true,
      aspectRatioControl,
    }
  }

  // 像素族：预设尺寸里反推比例；清晰度按像素约束筛
  if (p.size) {
    const presets = (p.size.options ?? [])
      .map((o) => o.value)
      .filter((v) => /^\d+x\d+$/.test(v))
      .map((v) => v.split('x').map(Number) as [number, number])
    const ratios = [...new Set(presets.map(([w, h]) => niceRatio(w, h)))]
    const c = p.size.constraints ?? {}
    const longs = presets.map(([w, h]) => Math.max(w, h))
    /*
     * 能给出哪几档，两头都卡：
     *   下限 —— `minPixels` 是硬的（gpt-image-2 报 655360，约 0.65 MP）。
     *     512 那一档换算成正方形是 262144 像素，够不着，选了也只会被顶上来，
     *     所以干脆不列 —— 列一个必被改写的档位，就是又一处「显示≠下单」。
     *   上限 —— 能自定义就看 `maxDimension`（3840，正好装得下 4K）；
     *     不能自定义就看预设里最长的那条边。
     */
    const min = c.minPixels ? Math.sqrt(c.minPixels) : 0
    const max = p.size.allowCustom ? (c.maxDimension ?? Math.max(...longs, 0)) : Math.max(...longs, 0)
    return {
      aspectRatios: ratios,
      qualities: tiers.filter((t) => {
        const e = TIER_LONG_EDGE[t]!
        return e >= min - 1 && (!max || e <= max)
      }),
      // 像素族的 size 本来就是按比例算出来的（`customSize`），画幅一定送得出去
      takesAspectRatio: true,
      aspectRatioControl: 'parameter',
    }
  }

  // MJ / NIJI：只报 aspectRatio，不报 imageSize/size。画幅仍然是完整的参数能力。
  const ratios = (p.aspectRatio?.options ?? []).map((o) => o.value).filter((v) => v && v !== 'auto')
  if (ratios.length) {
    return { aspectRatios: ratios, qualities: [], takesAspectRatio: true, aspectRatioControl: 'parameter' }
  }

  // Seedream 即使网关暂时没报 size，也仍可按官方约定在提示词里指定画幅。
  if (promptControlsAspect(m)) {
    return {
      aspectRatios: [...PROMPT_ASPECT_RATIOS], qualities: [], takesAspectRatio: true, aspectRatioControl: 'prompt',
    }
  }

  // 两族都不是（新模型、参数还没见过）：不猜，交给上层回落到影片设置。
  // 这一支同样送不出画幅 —— `imageParams` 走到这儿只剩 boosts，一个尺寸参数都不带
  return { aspectRatios: [], qualities: [], takesAspectRatio: false, aspectRatioControl: 'none' }
}

/**
 * 只改真正发给上游的提示词，不改节点、artifact 或用户看见的原文。
 *
 * 独立参数族不需要重复写；未知族也不编造能力。Seedream 每次都从原始提示词现拼，
 * 所以换渠道重试不会一层层重复追加。
 */
export function imagePromptForAspect(m: ImageModel, prompt: string, aspectRatio: string): string {
  if (!aspectRatio || aspectRatio === 'auto' || imageOptions(m).aspectRatioControl !== 'prompt') return prompt
  return `${prompt.trimEnd()}\n\n画幅要求：最终输出严格采用 ${aspectRatio} 画幅。`
}

/**
 * 把「模型给得出的」再按**这条渠道**收一道。
 *
 * 清晰度从来不是模型一个人的属性，是**模型 × 渠道**的（nodeTypes.ts 图片节点
 * 「渠道」那一格的注释里写了这件事，只是当时没有数据形态）。现在网关报了：
 * 渠道Y 的 `imageSizes` 是 `["1K"]`，而 nanopro 自己报 1K/2K/4K ——
 * 交上去请 4K，回来的是 1376×768。库里 82 条这样的记录。
 *
 * 空数组 = 这条渠道不设限（渠道C / 渠道I 就是空的），那就完全听模型的 ——
 * **不能把空数组当成「一档都给不了」**，那会让所有不设限的渠道变成不可用。
 * 交集为空也照样退回模型那份：那说明两边的档位名对不上（新渠道报了个我们没见过的档），
 * 这种时候少列不如照列，让下单那一步去撞真话 —— 我们不该凭一次对不上就把功能砍掉。
 */
export function narrowToChannel(o: ImageOptions, c?: { aspectRatios?: string[]; imageSizes?: string[] } | null): ImageOptions {
  const both = (mine: string[], theirs?: string[]) => {
    if (!theirs?.length) return mine
    const hit = mine.filter((v) => theirs.includes(v))
    return hit.length ? hit : mine
  }
  return {
    aspectRatios: both(o.aspectRatios, c?.aspectRatios),
    qualities: both(o.qualities, c?.imageSizes),
    // 渠道收窄的是「有哪几档」，不是「这一栏存不存在」——
    // 模型没有画幅参数，换哪条渠道都还是没有
    takesAspectRatio: o.takesAspectRatio,
    aspectRatioControl: o.aspectRatioControl,
  }
}

/**
 * 这条渠道**兑现得了**的最高档 —— 请求 4K、渠道只给 1K，那就按 1K 下单。
 *
 * 为什么要主动降而不是照送：送 4K 得到的仍然是 1K 的图（实测 106 次），
 * 而记录里会留下一条「请求 4K」，于是画布上、账单上、`effectiveQuality` 的判据里，
 * 三处都写着一个从没发生过的 4K。降下来之后三处说的是同一件事。
 *
 * 降的规矩和 `imageParams` 里那行一模一样：**要的那档 → 2K → 最后一档**，
 * 一个档位名都不写死。返回 null 表示这条渠道没有意见，照原样送。
 */
export function channelQuality(
  wanted: string,
  c?: { imageSizes?: string[] } | null,
): string | null {
  const tiers = c?.imageSizes ?? []
  if (!tiers.length || tiers.includes(wanted)) return null
  return tiers.find((t) => t === '2K') ?? tiers[tiers.length - 1] ?? null
}

/**
 * 「跟着素材走」—— 不送 `aspectRatio`，由连进来的首帧/参考图定画幅。
 *
 * 这是比例下拉里的第一档，
 * 也是这一版必须补的那一档：**画幅是卡上的参数，素材不该悄悄盖过它**。
 * 选了具体比例，我们就把参考图垫成那个比例再送（`fitReference`，附件的画幅会盖过参数）；
 * 选了自动，才轮到素材说了算 —— 而且是用户明确选的，不是默认发生的。
 */
export const AUTO_ASPECT = 'auto'

export interface MotionSpec {
  /** Known input presence from the generation caller; not inferred from mode. */
  hasVideoInput?: boolean
  aspectRatio: string
  resolution: string
  durationSeconds: number
  mode: VideoMode
  /**
   * 要不要同期声。**三态,`null` 不是「不要」,是「不表态」。**
   *
   * 卡上的「生成音频」是个**用户开关**;
   * 我们这边原来只从「这一镜有没有台词」推,于是画布上不绑分镜的卡永远推成 false ——
   * 而 false 是**会送出去的**,等于亲手把声音关掉。生产库里的账:绑了分镜的 79 单送过
   * true,不绑分镜的 440 单**一条都没有**。
   *
   * 所以现在:`true` 送 true、`false` 送 false、**`null` 这一栏整个不送**,
   * 走模型自己的 `defaults.generateAudio`(今天所有带开关的模型这一栏都是 true)。
   * 「没有明确要静音」和「要静音」必须能分开 —— 这是同一条规矩的第二次落地,
   * 第一次是画幅的自动档(`AUTO_ASPECT`:送出去就等于「我要这个比例」)。
   */
  wantAudio: boolean | null
  /**
   * 这个模型历次交付的 mp4 里**实际**有没有音轨（管线量出来的）。
   * `undefined` = 还没量过，那就只能按声明走。
   */
  audioDelivered?: boolean
  /** 采样步数。只有声明了 `inferenceSteps` 的模型认，留空 = 用模型默认 */
  inferenceSteps?: number
  /** 随机种子。只有 capability 声明后才送，合法区间取模型的 seedRange。 */
  seed?: number
  /** 只有 capability 声明后才送；换模型遗留的旧值不能污染请求。 */
  negativePrompt?: string
  /** 只有 capability 声明后才送。 */
  webSearch?: boolean
  /** true 会翻译成 API 的 durationSeconds:-1，不把 capability 名当请求参数发送。 */
  autoDuration?: boolean
  /** 这一单提示词有多长。拿来对模型的 `maxPromptLength`，超了在花钱之前拦住 */
  promptLength?: number
  /**
   * 这一档下单时该**摘掉**哪几个可选字段（`refusals.ts` 从历史里学出来的）。
   * 传进来的名字命中哪个字段，哪个字段这次就不送。
   */
  dropFields?: ReadonlySet<string>
}

/**
 * 一条视频要花多少点。**计费口径是网关报的，这儿只做那一步乘法/照抄。**
 *
 * 两种口径：`per_second` 看 pointRate（每秒单价 × 秒数），
 * `fixed` 看 fixedPoints（一条一口价，5 秒和 15 秒同价）。
 * MiniMax H3 2K 是后一种：网关 billingType=fixed / fixedPoints=35，
 * 跟用户后台 2026-08-07 实测的「一条 15 秒 35 点」对得上。
 *
 * **不要把一口价折成每秒单价。** 35 ÷ 15 ≈ 2.33 点/秒，拿它估 5 秒那一档报 11.67 点，
 * 实扣还是 35 —— 少报三倍。定价那条「宁可多算不可少算」在这儿的落法就是一口价照报。
 * 返回 null = 网关这一栏是空的，显示成「?」，不是 0。
 */
export function videoPoints(
  model: VideoModel,
  durationSeconds: number,
  resolution?: string | null,
  hasVideoInput?: boolean,
): number | null {
  if (isFixedBilling(model)) return fixedPrice(model, resolution, hasVideoInput)
  const rate = perSecondRate(model, resolution, hasVideoInput)
  if (rate == null || rate <= 0) return null
  return Math.round(rate * durationSeconds * 100) / 100
}

/**
 * 按条计费还是按秒计费。认网关报的 `billingType`；
 * 老部署没这一栏就看「没有 pointRate 却有 fixedPoints」。
 */
export function isFixedBilling(model: VideoModel): boolean {
  return model.billingType === 'fixed' || (model.pointRate == null && model.fixedPoints != null)
}

/**
 * 从「按清晰度分档」的那种表里取这一单的价。`pointRates` 和 `fixedPointRates`
 * 形状一样、取值规矩也一样，所以只有这一个函数 —— 两边各写一份就是下一次漏读的种子。
 *
 * 三处「宁可多算不可少算」（原文在 `perSecondRate` 上，搬过来时一字未改）：
 *   1. 没说是哪一档清晰度 → 取表里最贵的那一档；
 *   2. 说了但表里没这一档（网关加了新档、或者调用方传了个已经被改写掉的值）→ 同样取最贵的；
 *   3. 没说有没有视频输入 → 按 `withoutVideoInput`（贵的那张表）。
 * 报高了用户看到的是「比实收贵」，报低了是「点数不够、跑一半停」——
 * 两种错的代价差着量级，所以只往贵的方向兜。
 *
 * **命中了就用命中的，不跟 `flat` 取大**：扁平那栏本身就是表里中间那一档的复制，
 * 跟它取大等于把低档抬回中档的价（seedance Mini 的 480p 会从 2 报成 3）。
 */
function tieredRate(
  table: { withVideoInput?: Record<string, number>; withoutVideoInput?: Record<string, number> } | null | undefined,
  flat: number | null,
  resolution?: string | null,
  hasVideoInput?: boolean,
): number | null {
  const t = hasVideoInput === true ? table?.withVideoInput : table?.withoutVideoInput
  const rates = Object.entries(t ?? {}).filter(([, v]) => typeof v === 'number' && v > 0)
  if (!rates.length) return flat
  const hit = resolution
    ? rates.find(([k]) => k.toLowerCase() === String(resolution).toLowerCase())?.[1]
    : undefined
  return hit ?? Math.max(...rates.map(([, v]) => v))
}

/**
 * 一口价这一单多少点 —— 优先读**按清晰度分档**的 `fixedPointRates`，没有才回落到扁平的 `fixedPoints`。
 *
 * **不要把一口价折成每秒单价。** 一条 35 点的模型，5 秒和 15 秒同价；
 * 35 ÷ 15 ≈ 2.33 拿去估 5 秒那一档报 11.67，实扣还是 35 —— 少报三倍。
 */
function fixedPrice(
  model: VideoModel,
  resolution?: string | null,
  hasVideoInput?: boolean,
): number | null {
  const flat = typeof model.fixedPoints === 'number' && model.fixedPoints > 0 ? model.fixedPoints : null
  const v = tieredRate(model.fixedPointRates, flat, resolution, hasVideoInput)
  return v != null && v > 0 ? v : null
}

/**
 * 这一单的每秒单价 —— 优先读**按清晰度分档**的 `pointRates`，没有才回落到扁平的 `pointRate`。
 *
 * 三处「宁可多算不可少算」：
 *   1. 没说是哪一档清晰度 → 取表里最贵的那一档；
 *   2. 说了但表里没这一档（网关加了新档、或者调用方传了个已经被改写掉的值）→ 同样取最贵的；
 *   3. 没说有没有视频输入 → 按 `withoutVideoInput`（贵的那张表）。
 * 报高了用户看到的是「比实收贵」，报低了是「点数不够、跑一半停」——
 * 两种错的代价差着量级，所以只往贵的方向兜。
 */
function perSecondRate(
  model: VideoModel,
  resolution?: string | null,
  hasVideoInput?: boolean,
): number | null {
  const flat = typeof model.pointRate === 'number' && model.pointRate > 0 ? model.pointRate : null
  return tieredRate(model.pointRates, flat, resolution, hasVideoInput)
}

/**
 * 单价那一栏的人话：按秒的写「N 点/秒」，一口价的写「N 点/条」，拉不到写「价格未知」。
 *
 * 报的是**最贵那一档**（`perSecondRate` 不带清晰度就返回表里的上限），
 * 因为这一栏出现在「挑哪个模型」的清单里，那时候还没定清晰度。
 * 分档之间差得大的（seedance 2.5 是 8 / 17 / 31）额外缀一句，
 * 否则用户按 31 挑完模型、跑 480p 只花 8，会以为清单在乱报。
 */
export function priceLabel(model: VideoModel): string {
  if (model.viaSource) return model.sourcePriceLabel || '源站报价未提供，实扣以源站为准'
  /*
   * 摊开分档的判据是**值真的不一样**，不是「表里有几行」。
   * dreamina-seedance-2.5 三档都是 212，照行数判就会写成
   * 「最高 212 点/条（480p 212 / 720p 212 / 1080p 212）」—— 三个一样的数排一行，
   * 读的人得逐个比过去才发现没差别。差价才是这一栏存在的理由。
   */
  const spread = (
    table: { withoutVideoInput?: Record<string, number> } | null | undefined,
  ) => {
    const t = Object.entries(table?.withoutVideoInput ?? {}).filter(([, v]) => typeof v === 'number' && v > 0)
    return new Set(t.map(([, v]) => v)).size > 1 ? t : []
  }

  if (isFixedBilling(model)) {
    const top = fixedPrice(model)
    if (top == null) return '价格未知'
    // 一口价也会分档（dreamina-seedance-2-0：480p/720p 152、1080p 167），分了就得摊开
    const tiers = spread(model.fixedPointRates)
    return tiers.length
      ? `最高 ${top} 点/条（${tiers.map(([k, v]) => `${k} ${v}`).join(' / ')}）`
      : `${top} 点/条`
  }
  const top = perSecondRate(model)
  if (top == null) return '价格未知'
  const tiers = spread(model.pointRates)
  if (tiers.length) {
    return `最高 ${top} 点/秒（${tiers.map(([k, v]) => `${k} ${v}`).join(' / ')}）`
  }
  return `${top} 点/秒`
}

export interface ResolvedMotion {
  model: VideoModel
  /** `AUTO_ASPECT` 时是空的 —— 这个字段一送出去就等于「我要这个比例」，自动档不能送 */
  aspectRatio?: string
  resolution: string
  durationSeconds: number
  mode: VideoMode
  generateAudio?: boolean
  numInferenceSteps?: number
  /** 按清晰度自动配出来的 LoRA 版本；只有 `loraVariants` 非空的模型才有值 */
  loraVariant?: string
  seed?: number
  watermark?: boolean
  negativePrompt?: string
  webSearch?: boolean
  /** 本次大概花多少点，下单前就能告诉人。网关这一栏是空的就给 0（显示成「?」，别当免费） */
  estimatedPoints: number
  /** 请求值被网关能力改写时的说明，UI 上要显示，别让人以为设置没生效 */
  notes: string[]
}

/**
 * 视频参数解析：把想要的时长/比例/分辨率对齐到模型真正支持的取值，
 * 并预估点数。对不上的地方记在 notes 里显式告诉人，不做静默替换。
 */
export async function resolveMotion(modelId: string, spec: MotionSpec): Promise<ResolvedMotion> {
  const model = await videoModel(modelId)
  const notes: string[] = []

  let mode = spec.mode
  if (!model.modes.includes(mode)) {
    const fallback = model.modes.includes('references') ? 'references' : 'text'
    notes.push(`${model.label} 不支持 ${mode} 模式，改用 ${fallback}（首帧锚定失效，连续性会变差）`)
    mode = fallback as VideoMode
  }

  /**
   * 没给时长（节点没设、也没绑镜头）→ 用**模型自己声明的默认档**。
   *
   * 这一步 2026-08-07 才补上，在那之前调用方各自兜底成 5 秒，而画布上显示的
   * 是 `wantSecs` 那条链算出来的模型默认 —— MiniMax H3 默认 15 秒，
   * 于是「面板写着 15 秒，跑出来 5 秒」。**显示和下单必须是同一个数**，
   * 所以兜底只能有一处，就是这儿。
   *
   * 不能省这一步直接往下走：`nearest()` 会把 0 秒吸到**最小**的那一档，
   * 一样是 5 秒，而且连一句 note 都没有。
   */
  const wantsAutoDuration = spec.autoDuration === true
  const useAutoDuration = wantsAutoDuration && model.capabilities.autoDuration === true
  if (wantsAutoDuration && !useAutoDuration) {
    notes.push(`${model.label} 不支持智能时长，这次按固定时长下单`)
  }
  const want = spec.durationSeconds > 0
    ? spec.durationSeconds
    : (model.defaults.durationSeconds ?? model.durations[0] ?? 5)
  const fixedDuration = model.durations.length && !model.durations.includes(want)
    ? nearest(model.durations, (d) => Math.abs(d - want))!
    : want
  const duration = useAutoDuration ? -1 : fixedDuration
  if (!useAutoDuration && fixedDuration !== want) {
    notes.push(`时长 ${want}s 不在支持列表，取最接近的 ${fixedDuration}s`)
  }
  if (useAutoDuration) notes.push(`${model.label} 使用智能时长，实际秒数由模型按内容决定`)

  /**
   * 自动档：这一栏**不送**。送 `aspectRatio` 就是「我要这个比例」，
   * 而用户选自动的意思正是「别要，跟着我连进来的素材」。
   */
  const auto = spec.aspectRatio === AUTO_ASPECT || !spec.aspectRatio
  const frameRatio = ['first_frame', 'first_last_frame'].includes(mode) ? model.limits?.frameAspectRatio : undefined
  const aspectRatio = frameRatio || (auto
    ? undefined
    : model.aspectRatios.length && !model.aspectRatios.includes(spec.aspectRatio)
      ? nearest(model.aspectRatios, (a) => Math.abs(ratioOf(a) - ratioOf(spec.aspectRatio)))!
      : spec.aspectRatio)
  if (frameRatio && spec.aspectRatio !== frameRatio) notes.push(`${model.label} 官方首尾帧模式使用原图比例（adaptive）`)
  if (!frameRatio && aspectRatio && aspectRatio !== spec.aspectRatio) notes.push(`比例 ${spec.aspectRatio} 不支持，改用 ${aspectRatio}`)

  const resolution =
    model.resolutions.length && !model.resolutions.includes(spec.resolution)
      ? (model.resolutions.includes('1080p') ? '1080p' : highestResolution(model.resolutions))
      : spec.resolution
  if (resolution !== spec.resolution) notes.push(`分辨率 ${spec.resolution} 不支持，改用 ${resolution}`)

  /**
   * 预置 LoRA 版本。**清晰度不是模型的属性，是模型 × 版本的属性** ——
   * 跟图片那边「清晰度是模型 × 渠道的属性」（`ImageChannel.imageSizes`）是同一个形状。
   *
   * 2026-09-22 实拉：29 个视频模型里只有 `MiniMax-H3-Fast` 报这一栏，5 条同价
   * （都是 0.5 点/秒，所以挑哪条不影响报价），其中 4 条只收 768p，
   * 只有 `8step-v1.0-544p` 收 544p。而模型自报的默认版本 `8step-v1.0-768p`
   * **是 768p-only** —— 也就是说面板上摆着的那档 544p，一直没有版本接得住。
   * 库里 6 条 H3-Fast 全是 768p，所以这是个还没被踩到的潜伏账。
   *
   * 这一栏**不给用户挑，由这里按清晰度自动配**：默认版本收得下就用默认，
   * 收不下就换一条收得下的。不开 UI 的理由是它非官方 —— 官方 MiniMax 的创建
   * 视频任务接口只有 model / content / resolution / duration / ratio / extra 几项，
   * 既没有 LoRA 这个参数，也没有 544P 这一档（官方只有 480P / 768P / 2K）。
   * 不值得为分销层自己加的旋钮开一格一等公民；但那一档既然摆在面板上，就得能跑。
   *
   * 它**故意不进 `refusals.ts` 的可摘字段表**：摘掉它等于退回 768p-only 的默认版本，
   * 而清晰度还留在 544p —— 那正好是这段要修的那个错。要摘就得连清晰度一起改，
   * 那是另一件事，没发生过之前不先写。
   */
  let loraVariant: string | undefined
  const variants = model.loraVariants ?? []
  if (variants.length) {
    const fits = (v: LoraVariant) => (v.resolutions?.length ? v.resolutions : [v.resolution]).includes(resolution)
    const fallback = variants.find((v) => v.id === model.defaults.loraVariant) ?? variants[0]!
    const pick = fits(fallback) ? fallback : variants.find(fits)
    loraVariant = pick?.id
    if (pick && pick.id !== fallback.id) {
      notes.push(`${resolution} 这一档 ${model.label} 只有「${pick.label}」接得住，本次用它（默认是「${fallback.label}」）`)
    }
  }

  /**
   * 提示词长度：**在花钱之前拦住**，而不是让网关回一句 400。
   *
   * 这一栏是网关按模型报的（H3 7000 / H3 2K 5000 / 其余默认 4000），
   * 所以代码里一个数都不写死。不自作主张截断：截掉的那一段是用户写的，
   * 而截过之后跑出来的片子他照样要付钱 —— 与其交付一个被我们改过的意图，
   * 不如现在就说清楚超了多少、哪些模型收得下。
   */
  const cap = model.maxPromptLength ?? 0
  if (cap > 0 && (spec.promptLength ?? 0) > cap) {
    throw new Error(
      `提示词 ${spec.promptLength} 字，超过 ${model.label} 的上限 ${cap} 字（多了 ${spec.promptLength! - cap} 字），` +
        `这一单没有下出去，一点没扣。删掉一段，或者换一个提示词上限更高的模型。`,
    )
  }
  /*
   * 下限那一头同样拦住。**报这一栏的模型少得多**：23 个里只有 omni 那四条（都是 8），
   * 所以这条极少触发 —— 但它比上限那条更难自己发现：上游对太短的提示词回的是
   * 一句没头没尾的「An error occurred.」（库里正好有一条，2 个字的提示词），
   * 而用户面对那句话唯一能做的事是重试，重试还是同一句。
   *
   * `promptLength` 没传（调用方没量）就不判 —— 判据缺了就不判，别拿 0 当「空」，
   * 那会把「我没告诉你多长」误伤成「一个字都没有」。
   */
  const floor = model.minPromptLength ?? 0
  if (floor > 0 && spec.promptLength != null && spec.promptLength > 0 && spec.promptLength < floor) {
    throw new Error(
      `提示词只有 ${spec.promptLength} 字，${model.label} 至少要 ${floor} 字。` +
        `这一单没有下出去，一点没扣。把这一镜想要什么多写两句，或者换一个不设下限的模型。`,
    )
  }

  /**
   * 参数只按声明送：接口没声明 `generateAudio` 就不塞给它，
   * 拿没声明的字段去赌，赌输了是一次被拒的下单。
   *
   * 三种情况，**「没有这个开关」和「没有声音」不是一件事**：
   *   `nativeAudio` —— 原生立体声始终开着，任何模式都不得传这个字段（MiniMax-H3）。
   *     它的 `capabilities.generateAudio` 同时报 false，只读后者就会得出「这个模型是哑的」，
   *     然后对着一个条条带声的模型喊「台词需要后期配音」。
   *   声明有开关 —— 按 `wantAudio` 送 true/false，**除非它是 `null`**（用户没表态，
   *     见 `MotionSpec.wantAudio`）：那时候这一栏也不送，让模型按自己的默认走。
   *   声明没开关、也不是原生音频 —— 不送；而且**那句话不能照声明说**：
   *     `capabilities.generateAudio` 报 false 的 Veo 3.1 Lite，实测回来的 mp4 带一条完整
   *     8 秒 AAC，逐秒响度 -21 / -19 / -34 / -23 dB —— 起风、卡牌炸开、落地水花，跟着剧情起伏。
   *     所以：量到有音轨就闭嘴（`audioDelivered`），没量过才按声明说。
   *
   * `dropFields` 是最后一道：这一档实测不收这个字段（`refusals.ts` 从历史里学的），
   * 那就不送 —— 送了整单被拒，而摘掉之后模型按它自己的默认走。
   */
  const nativeAudio = model.capabilities.nativeAudio === true
  let generateAudio =
    nativeAudio || !model.capabilities.generateAudio || spec.wantAudio === null
      ? undefined
      : spec.wantAudio
  if (generateAudio !== undefined && spec.dropFields?.has('generateAudio')) {
    generateAudio = undefined
    const def = model.defaults.generateAudio
    notes.push(
      `${model.label} 在「${mode}」这一档实测不收同期声开关，这次不送 —— ` +
        `声音按模型默认走（${def === undefined ? '未声明默认值' : def ? '有声' : '无声'}）`,
    )
  }
  if (spec.wantAudio && !model.capabilities.generateAudio && !nativeAudio && spec.audioDelivered !== true) {
    notes.push(`${model.label} 不生成同期声，台词需要后期配音`)
  }
  /*
   * 明确要静音、而这个模型关不掉：**必须说一声**。
   * 原生音频那几个（MiniMax-H3 / omni）连这个字段都不收，用户在卡上按了「关」
   * 却照旧出来一条带声的片子 —— 不说的话，这就是又一处「设置了没生效」。
   */
  if (spec.wantAudio === false && generateAudio === undefined && (nativeAudio || model.defaults.generateAudio)) {
    notes.push(
      `${model.label} 没有同期声开关（原生带声），卡上选的「不要声音」这次没送出去 —— ` +
        `要无声得换一个带开关的模型，或者事后把音轨抽掉`,
    )
  }

  /**
   * 采样步数：只有声明了 `inferenceSteps` 的模型才有这一栏（本地部署的 H3 报 4–48），
   * 别的模型送出去就是 `unsupported_parameter`。对齐方式和时长同款 ——
   * 不在清单里就吸到最近的一档，并说一声。
   */
  let numInferenceSteps: number | undefined
  const steps = model.inferenceSteps ?? []
  if (steps.length && !spec.dropFields?.has('numInferenceSteps')) {
    const wantSteps = spec.inferenceSteps ?? model.defaults.numInferenceSteps
    if (wantSteps && wantSteps > 0) {
      numInferenceSteps = steps.includes(wantSteps) ? wantSteps : nearest(steps, (s) => Math.abs(s - wantSteps))!
      if (numInferenceSteps !== wantSteps) {
        notes.push(`步数 ${wantSteps} 不在支持范围（${steps[0]}–${steps[steps.length - 1]}），取最接近的 ${numInferenceSteps}`)
      }
    }
  } else if (spec.inferenceSteps && !steps.length) {
    notes.push(`${model.label} 没有采样步数这一档，节点上填的 ${spec.inferenceSteps} 这次没送`)
  }

  let seed: number | undefined
  if (spec.seed !== undefined) {
    if (!Number.isInteger(spec.seed)) throw new Error('随机种子必须是整数')
    const range = model.seedRange
    if (model.capabilities.seed && !spec.dropFields?.has('seed')) {
      if (range && (spec.seed < range.min || spec.seed > range.max)) {
        throw new Error(`随机种子只能是 ${range.min}–${range.max} 的整数`)
      }
      seed = spec.seed
    } else {
      notes.push(`${model.label} 不支持随机种子，节点上这格本次没送`)
    }
  }

  const negativePrompt = spec.negativePrompt?.trim()
  let sendNegativePrompt: string | undefined
  if (negativePrompt && model.capabilities.negativePrompt && !spec.dropFields?.has('negativePrompt')) {
    sendNegativePrompt = negativePrompt
  } else if (negativePrompt) {
    notes.push(`${model.label} 不支持负面提示词，节点上这段内容本次没送`)
  }

  let webSearch: boolean | undefined
  if (spec.webSearch !== undefined && model.capabilities.webSearch && !spec.dropFields?.has('webSearch')) {
    webSearch = spec.webSearch
  } else if (spec.webSearch === true) {
    notes.push(`${model.label} 不支持联网搜索，这次没送联网开关`)
  }

  return {
    model,
    aspectRatio,
    resolution,
    durationSeconds: duration,
    mode,
    generateAudio,
    numInferenceSteps,
    loraVariant,
    seed,
    watermark: model.capabilities.watermark && !spec.dropFields?.has('watermark') ? false : undefined,
    negativePrompt: sendNegativePrompt,
    webSearch,
    /*
     * 估价按**这一单真要跑的清晰度**算，不是模型的扁平单价 ——
     * seedance 那几条的 `pointRate` 是 720p 那一档，用户挑 1080p 时低报一大截。
     * 输入形状由调用方按真实素材传入，不能从 mode 推断。
     * 未知时仍按较高费率估算；最终提交还会按预处理后的素材复核。
     */
    estimatedPoints: videoPoints(model, useAutoDuration ? 15 : duration, resolution, spec.hasVideoInput) ?? 0,
    notes,
  }
}

// ---------------------------------------------------------------- 模型名校验

/** 影片上那三个模型字段。名字对着 Film 的列，接口和 CLI 用的是同一套 */
export type ModelPatch = { imageModel?: string; draftVideoModel?: string; finalVideoModel?: string }

/**
 * 校验模型名，把打错的字挡在花钱之前。**清单从网关实时拉，代码里一个模型名都不写死。**
 *
 * 放在这一层是因为两个调用方要用同一套判断：REST（`POST/PATCH /api/films`，来的是别人的 AI）
 * 和 CLI（`pop film new/set`，来的是所有者的手）。分成两套的下场是其中一套先烂掉 ——
 * 事实上 CLI 一开始就没有校验，`--image-model` 打错了要等到出图那一刻才炸。
 *
 * 拉不到清单时（网络抖、网关挂）**放行**而不是拦下：这只是防手滑，不是权限门。
 * 真不可用的话下单那一步网关自己会拒，那时一点都没扣。为了一次 discover 失败
 * 就让人建不了片，不值。
 */
export async function checkModels(
  b: Record<string, unknown>,
  /**
   * 后台停用了哪些（调用方传 `domain/models.ts` 的 `isHidden`）。
   *
   * 2026-10-07 加：停用原来只在下单那一刻生效，片子上照样能存进一个停用的 id，
   * 报错列「当前可用」时还把停用的一起列出来 —— 用户的 AI 照着这份单子挑，挑中的正是停用的。
   * 做成参数而不是在这儿 import：这个文件在网关层，`scripts/check-catalog.ts` 经它加载，
   * 一 import 数据层就会在生产库上跑迁移（CLAUDE.md「动过 db/index.ts」那条）。
   */
  opts: { hidden?: (scene: 'image' | 'video', id: string) => boolean } = {},
): Promise<{ patch: ModelPatch } | { error: string }> {
  const want: ModelPatch = {}
  /**
   * `null` = 这一列没提，原样不动；`''` = **退回「跟随后台默认」**（db 的 `withFilmDefaults`）；
   * 别的 = 这部片自己挑一个，要对清单校验。
   *
   * 空串单独成一档，是因为那三列在界面上根本看不见：没有它的话，一部片被
   * `pop film set --image-model` 挑过一次就再也回不到跟随，
   * 而人看到的现象是「后台改了默认，偏偏这几部片不跟」，从界面上查不出原因。
   * 空串不用校验 —— 它压根不是个模型名。
   */
  const pick = (k: keyof ModelPatch) => (typeof b[k] === 'string' ? (b[k] as string).trim() : null)
  const image = pick('imageModel')
  const draft = pick('draftVideoModel')
  const final = pick('finalVideoModel')
  if (image === null && draft === null && final === null) return { patch: want }
  if (image === '') want.imageModel = ''
  if (draft === '') want.draftVideoModel = ''
  if (final === '') want.finalVideoModel = ''
  if (!image && !draft && !final) return { patch: want }

  let d
  try {
    d = await discover()
  } catch {
    if (channelOf('generation') === 'popxtv') return { error: '源站模型目录暂不可用，无法确认新选模型；已有卡片和原模型保持不变' }
    if (image) want.imageModel = image
    if (draft) want.draftVideoModel = draft
    if (final) want.finalVideoModel = final
    return { patch: want }
  }

  const off = opts.hidden ?? (() => false)
  const imgIds = d.imageModels.filter(m => selectableMediaModel(m)).map((m) => m.id).filter((id) => !off('image', id))
  const vidIds = d.videoModels.filter(m => selectableMediaModel(m)).map((m) => m.id).filter((id) => !off('video', id))
  if (image) {
    if (off('image', image)) return { error: `图片模型「${image}」已经在后台停用，换一个还开着的：${imgIds.join('、')}` }
    if (!imgIds.includes(image)) return { error: `没有叫「${image}」的图片模型。当前可用：${imgIds.join('、')}` }
    want.imageModel = image
  }
  for (const [key, val] of [['draftVideoModel', draft], ['finalVideoModel', final]] as const) {
    if (!val) continue
    if (off('video', val)) return { error: `视频模型「${val}」已经在后台停用，换一个还开着的：${vidIds.join('、')}` }
    if (!vidIds.includes(val)) return { error: `没有叫「${val}」的视频模型。当前可用：${vidIds.join('、')}` }
    want[key] = val
  }
  return { patch: want }
}

/**
 * 某个图片模型在可用渠道里的最低点数；没有可用渠道就 null。
 *
 * 同一个模型在不同渠道能差几倍，取最便宜的那个 —— 跟下单时挑渠道的口径一致
 * （`channelsFor()` 排头那条），否则报出去的价和实际扣的对不上。
 * 定过渠道策略的模型（channel-policy.ts）排头那条不是最便宜那条，所以取的是策略排头那档里的价。
 * 只能当参考：真正扣多少以任务返回的 `chargedPoints` 为准。
 *
 * **带上 `quality` 才是完整的口径。** 清晰度是「模型 × 渠道」的属性
 * （见 `ImageChannel.imageSizes`），最便宜那条渠道未必给得出高档位。
 * 不带 quality 就是在所有渠道里取最低价，而下单时挑的是
 * **给得出这一档的**最便宜那条 —— 两个集合不一样时，前者报低。
 *
 * 2026-09-01 实测这一天它还没咬人：7 个图片模型逐档核过，
 * 「给得出 4K 的最便宜渠道」和「全渠道最便宜」是同一个数。
 * 但差一步就会：gemini-3-pro-image 今天靠渠道I（1 点、不设限）撑着，
 * 渠道I 一旦不可用，剩下渠道Y（2 点，只给 1K）和渠道C（6 点，不设限）——
 * 那时候不带 quality 会报 2，真扣 6，低报三倍。
 * 所以这是把**将来**那次报错提前堵上，不是修一个正在发生的现象。
 *
 * 挑不出「给得出这一档」的渠道时回落到全渠道取最低 —— 那种情况下
 * `channelQuality` 会把这一单降档，真扣的就是降档后那条渠道的价。
 */
export interface ImagePointFilter {
  channel?: string | null
  protocols?: readonly string[]
  editing?: boolean
  extra?: ImagePriceInput
}

export function imagePoints(
  d: Discovery,
  modelId: string,
  quality?: string | null,
  filter: ImagePointFilter = {},
): number | null {
  const source = d.imageModels.find(m => m.id === modelId && m.viaSource)
  if (source) return !filter.editing && !filter.channel && typeof source.pointsPerRun === 'number' ? source.pointsPerRun : null
  const mine = d.channels
    .filter((c) => c.available && c.models.includes(modelId))
    .filter((c) => !filter.editing || imageChannelAcceptsReferences(c))
    .filter((c) => !filter.channel || c.id === filter.channel)
    .filter((c) => !filter.protocols?.length || Boolean(c.protocol && filter.protocols.includes(c.protocol)))
  // 空的 imageSizes = 这条渠道不设限（看模型），所以它给得出任何一档
  const fit = quality
    ? mine.filter((c) => !c.imageSizes?.length || c.imageSizes.includes(quality))
    : mine
  const pick = fit.length ? fit : mine
  const model = d.imageModels.find(m => m.id === modelId)
  const renderQuality = filter.extra?.renderQuality || strongest((model?.parameters.quality?.options ?? []).map(o => ({ ...o, value: String(o.value) }))) || undefined
  const priced = pick.map((c) => ({ rank: channelRank(modelId, c.id), pts: imageChannelPoints(c, modelId, {
    ...filter.extra, imageSize: quality || undefined, renderQuality,
    referenceImageCount: filter.extra?.referenceImageCount ?? (filter.editing ? undefined : 0),
  }) }))
    .filter((x): x is { rank: number; pts: number } => typeof x.pts === 'number')
  if (!priced.length) return null
  // 定过渠道策略的模型，下单先走的是策略排头那条，不是最便宜那条（channel-policy.ts）——
  // 照最低价报就是报 0.7、扣 2.0。同一档里、以及没定策略的模型，照旧取最低价
  const top = Math.min(...priced.map((x) => x.rank))
  return Math.min(...priced.filter((x) => x.rank === top).map((x) => x.pts))
}

/**
 * 定妆照该用哪个图片模型：**可用图片模型里最贵的那个**，拉不到清单才用兜底。
 *
 * 这条挑法要说清楚，因为它看着像浪费钱。定妆照是全片长相的锚 —— 它糊了，
 * 后面每一镜的脸都跟着糊，而重抽整片的代价是几百点。一张定妆照 1 点和 2 点的差别，
 * 放在一部 400 点的成片旁边不值一提，所以这里买的是质量不是便宜。
 *
 * 「贵 = 好」当然是个粗糙的代理，但网关没有别的可比字段（没有质量分、没有排行），
 * 而它至少随部署环境自动跟着变 —— 比在代码里写死一个模型名强，那个是上一版的做法，
 * 也是「不要在调用方写死模型」这条规矩的漏网之鱼。
 * 真有主意的调用方直接传 `model` 覆盖它，这只是没人拿主意时的默认。
 */
export async function portraitModel(
  fallback: string,
  /** 后台停用的不挑（调用方传 `isHidden`，理由同 `checkModels` 那个参数）。2026-10-07 加 */
  hidden: (id: string) => boolean = () => false,
): Promise<string> {
  try {
    const d = await discover()
    const ranked = d.imageModels
      .filter((m) => !hidden(m.id) && selectableMediaModel(m))
      .map((m) => ({ id: m.id, pts: imagePoints(d, m.id), aspect: imageOptions(m).takesAspectRatio }))
      .filter((x): x is { id: string; pts: number; aspect: boolean } => x.pts !== null)
      .sort((a, b) => b.pts - a.pts)
    /*
     * 「最贵的」还得**接得住画幅**。定妆照那张是 2×2 / 2×3 的多视图网格，
     * 提示词里写死了 16:9（见 `generatePortrait`）。独立参数和仅出站提示词两种
     * 控制方式都算接得住；只有 `none` 才排除。
     * 一个都挑不出来时才退回全体最贵的：那说明这个部署环境就没有接得住画幅的模型，
     * 那时候「贵 = 好」仍然是唯一能用的代理。
     */
    return (ranked.find((x) => x.aspect) ?? ranked[0])?.id ?? d.imageModelDefault ?? (channelOf('generation') === 'popxtv' ? '' : fallback)
  } catch {
    return channelOf('generation') === 'popxtv' ? '' : fallback
  }
}
