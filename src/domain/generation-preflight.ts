import { discover } from '../gateway/client.ts'
import { modeAcceptsAudio, pickMode, type InputCount, type Mode } from './modes.ts'
import { validateParams } from './nodeTypes.ts'
import { quoteOne } from './quote.ts'
import { refusedVideoModes } from './refusals.ts'
import type { Film, GraphNode } from './types.ts'
import { gatewayModeForVideoNode } from './video-mode.ts'
import { normalizeVideoNodeParams } from './video-params.ts'

/**
 * 视频生成预检（2026-10-12，validate_generation_plan：拿一份「打算这样建一张视频卡」去对当前画布、真实参考素材和模型约束，
 * **不建卡、不下单**）。
 *
 * 用的全是写卡、跑卡那条路上的同一套规则，不另写一份：
 *   参数对齐  —— normalizeVideoNodeParams（三个写卡入口都在用的那一份，补默认、吸附时长 / 清晰度 / 画幅）
 *   模式      —— pickMode（连线一改画布重算模式用的那一份）+ 模型真支持的档 + 历史上实测下不了单的档（refusals）
 *   参考上限  —— 模型目录报的 maxReference*；图片短边不到 300 上游直接拒（上传那条路已经在警告）
 *   提示词长度 —— 模型目录报的上下限
 *   报价      —— quoteOne（报价接口那一份）
 * 只回事实和原因；能不能跑、要不要改由调用方（用户的 AI）决定。
 */
export interface PreflightRef {
  nodeId: string
  name: string
  kind: 'image' | 'video' | 'audio'
  path: string | null
  width?: number | null
  height?: number | null
  durationSeconds?: number | null
}
export interface VideoPreflightInput {
  model: string
  /** null / 'auto' = 按参考素材和模型能力自己挑 */
  modeType: string | null
  prompt: string
  params: Record<string, unknown>
  refs: PreflightRef[]
}
export interface VideoPreflight {
  ok: boolean
  errors: string[]
  warnings: string[]
  effective: {
    model: string | null; label: string | null; modeType: string | null; gatewayMode: string | null
    durationSeconds: number | null; resolution: string | null; aspectRatio: string | null
  }
  references: { images: number; videos: number; audios: number }
  quote: { points: number | null; why: string; seconds: number | null } | null
}

const MIN_REF_SIDE = 300

export async function videoPreflight(film: Film, input: VideoPreflightInput): Promise<VideoPreflight> {
  const errors: string[] = []
  const warnings: string[] = []
  const d = await discover()
  const want = input.model.trim()
  const model = d.videoModels.find((m) => m.id === want) ?? d.videoModels.find((m) => m.label.trim() === want) ?? null
  const images = input.refs.filter((r) => r.kind === 'image').length
  const videos = input.refs.filter((r) => r.kind === 'video').length
  const audios = input.refs.filter((r) => r.kind === 'audio').length
  const count: InputCount = { images, videos, audios, texts: 0 }
  const empty = (): VideoPreflight => ({
    ok: false, errors, warnings,
    effective: { model: model?.id ?? null, label: model?.label ?? null, modeType: null, gatewayMode: null, durationSeconds: null, resolution: null, aspectRatio: null },
    references: { images, videos, audios }, quote: null,
  })
  if (!model) { errors.push('模型目录里没有「' + want + '」这个视频模型（要用 id 或网关原名，全等）'); return empty() }
  // 参数名和取值先过写卡那条路的同一道校验（validateParams）：写错键名（比如把 durationSeconds 写成 duration）写卡时会被拒，预检不能默默放过、按默认值报价
  const checked = validateParams('video', input.params)
  if (!checked.ok) errors.push(checked.error)

  for (const r of input.refs) {
    if (!r.path) errors.push('「' + r.name + '」上还没有' + ({ image: '图', video: '视频', audio: '音频' })[r.kind] + '，不能当参考')
    else if (r.kind === 'image' && r.width && r.height && Math.min(r.width, r.height) < MIN_REF_SIDE) {
      errors.push('「' + r.name + '」只有 ' + r.width + '×' + r.height + '，短边不到 ' + MIN_REF_SIDE + 'px，当参考图会被上游直接拒')
    }
  }
  const cap = (n: number, max: number | null | undefined, what: string) => {
    if (max != null && max >= 0 && n > max) errors.push(model.label + ' 最多收 ' + max + ' 个参考' + what + '，这次给了 ' + n + ' 个')
  }
  cap(images, model.maxReferenceImages, '图'); cap(videos, model.maxReferenceVideos, '视频'); cap(audios, model.maxReferenceAudios ?? null, '音频')

  // 模式：照画布重算模式的那一份规则挑；模型不支持、历史上实测下不了单的档排掉
  const refused = refusedVideoModes(model.id, count.videos ? 'withVideo' : 'plain')
  const blocked = (m: Mode) => refused.has(gatewayModeForVideoNode(m, count.images))
  const asked = input.modeType && input.modeType !== 'auto' ? input.modeType : undefined
  const mode = pickMode('video', count, asked, blocked) as string | null
  if (asked && mode && mode !== asked) warnings.push('选的模式「' + asked + '」装不下这批参考（或这个模型实测下不了这一档），画布会把它改成「' + mode + '」')
  const gatewayMode = mode ? gatewayModeForVideoNode(mode, count.images) : null
  if (gatewayMode && !model.modes.includes(gatewayMode)) errors.push(model.label + ' 不支持「' + mode + '」这一档（它支持 ' + model.modes.join(' / ') + '）')
  if (gatewayMode && refused.has(gatewayMode)) errors.push(model.label + ' 的「' + mode + '」这一档最近实测下单被上游拒过，换一档或换个模型')
  if (audios && mode && !modeAcceptsAudio(mode)) errors.push('「' + mode + '」这一档不收参考音频')

  // 参数：三个写卡入口共用的那份对齐规则，吸附过的值和原因一并回去
  const norm = normalizeVideoNodeParams({ ...input.params, ...(mode ? { modeType: mode } : {}), model: model.id }, model, {
    filmAspectRatio: film.aspectRatio, defaultResolution: film.resolution, materializeInherited: true, referenceImageCount: count.images,
  })
  warnings.push(...norm.fixed)
  const v = norm.value

  const prompt = input.prompt.trim()
  if (!prompt) errors.push('提示词是空的')
  if (model.maxPromptLength && prompt.length > model.maxPromptLength) errors.push('提示词 ' + prompt.length + ' 字，超过 ' + model.label + ' 的上限 ' + model.maxPromptLength)
  if (model.minPromptLength && prompt.length < model.minPromptLength) errors.push('提示词至少要 ' + model.minPromptLength + ' 字')

  let quote: VideoPreflight['quote'] = null
  try {
    const q = quoteOne({ type: 'video', model: model.id, params: { ...v, prompt }, hasVideoInput: count.videos > 0, referenceImageCount: count.images, film }, d)
    quote = { points: q.points, why: q.why, seconds: q.seconds }
  } catch (e) { warnings.push('报价没算出来：' + (e instanceof Error ? e.message : String(e))) }

  return {
    ok: errors.length === 0, errors, warnings,
    effective: {
      model: model.id, label: model.label, modeType: mode, gatewayMode,
      durationSeconds: typeof v.durationSeconds === 'number' ? v.durationSeconds : quote?.seconds ?? null,
      resolution: typeof v.resolution === 'string' ? v.resolution : film.resolution ?? null,
      aspectRatio: typeof v.aspectRatio === 'string' ? v.aspectRatio : film.aspectRatio ?? null,
    },
    references: { images, videos, audios },
    quote,
  }
}

/** 节点 → 预检用的参考素材（路由那层把产物路径和尺寸查好再传进来） */
export type RefKindOf = (n: GraphNode) => 'image' | 'video' | 'audio' | null
