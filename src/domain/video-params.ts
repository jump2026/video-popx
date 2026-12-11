import type { VideoModel } from '../gateway/types.ts'
import { canonicalVideoNodeMode, fitVideoNodeMode } from './video-mode.ts'

/** Values that can be inherited from a film are intentionally left absent. */
const present = (value: unknown): boolean => value !== undefined && value !== null && value !== ''

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const canonical = (values: readonly string[], wanted: unknown): string | undefined => {
  if (!present(wanted)) return undefined
  const text = String(wanted)
  return values.find(value => value === text) ?? values.find(value => value.toLowerCase() === text.toLowerCase())
}

const ratioOf = (value: string): number | undefined => {
  const [a, b] = value.split(':').map(Number)
  return a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b) ? a / b : undefined
}

const nearest = <T>(values: readonly T[], score: (value: T) => number): T | undefined =>
  values.length ? values.reduce((best, value) => score(value) < score(best) ? value : best) : undefined

/** Same resolution rule used by resolveMotion and the quote endpoint. */
export function fitVideoResolution(model: VideoModel, wanted: unknown): string | undefined {
  const values = (model.resolutions ?? []).map(String)
  if (!values.length || !present(wanted)) return present(wanted) ? String(wanted) : undefined
  return canonical(values, wanted) ?? (values.includes('1080p') ? '1080p' : values[values.length - 1])
}

/** Same nearest-duration rule used by resolveMotion. */
export function fitVideoDuration(model: VideoModel, wanted: unknown): number | undefined {
  const value = Number(wanted)
  if (!Number.isFinite(value) || value <= 0) return undefined
  const values = (model.durations ?? []).filter(finite)
  return values.length ? nearest(values, candidate => Math.abs(candidate - value)) : value
}

/** Same nearest-ratio rule used by the video parameter resolver. */
export function fitVideoAspectRatio(model: VideoModel, wanted: unknown): string | undefined {
  if (!present(wanted)) return undefined
  const text = String(wanted)
  // `auto` is a product instruction not to send aspectRatio to the gateway.
  if (text === 'auto') return text
  const values = (model.aspectRatios ?? []).map(String)
  if (!values.length) return text
  const exact = canonical(values, text)
  if (exact) return exact
  const target = ratioOf(text)
  return target
    ? nearest(values, candidate => {
        const ratio = ratioOf(candidate)
        return ratio ? Math.abs(ratio - target) : Number.POSITIVE_INFINITY
      }) ?? values[0]
    : values[0]
}

export interface SegmentRetakeDefaultOptions {
  /** 源卡（`params.segSrc` 指的那张）当前的模型 */
  sourceModel?: unknown
  /** 影片这一档的默认模型（新卡本来会继承的那个） */
  filmModel?: unknown
  live: readonly VideoModel[]
  /** 这个模型会不会做视频编辑（`gateway/seedance.ts` 的 `supportsVideoEdit`），注进来是为了让这个函数保持纯 */
  supportsEdit: (id: string) => boolean
}

/**
 * 片段重拍卡建卡时的三格：**模型 / 画幅 / 智能时长**。
 *
 * 新卡**不继承影片默认**，
 * 直接写死一个会做视频编辑的模型和编辑档要求的两个参数。
 *
 * 2026-09-21 的现场：我们建卡只写 `segSrc / segDur`，模型走影片默认；
 * 那部片的默认是空串，运行时被「只有 Seedance 2.5 会」那道闸当场拒掉 ——
 * 用户看到的是「点片段重拍上来就给我拒绝了」。闸没错，错在建卡那一刻没把模型定下来。
 *
 * 只在**新建、且没写模型**的重拍卡上动手；写了模型的一格不碰（哪怕它不会编辑 ——
 * 那是人选的，闸会在跑之前说清楚）。挑模型的顺序：源卡的 → 影片默认 → 目录顺序，
 * 第一个「目录里有、且会视频编辑」的中标。三处入口（HTTP / Agent / CLI）都调这一份。
 */
export function segmentRetakeDefaults(
  raw: Record<string, unknown>,
  options: SegmentRetakeDefaultOptions,
): VideoNodeParamNormalization {
  const value: Record<string, unknown> = {}
  const fixed: string[] = []
  if (!present(raw.segSrc) || present(raw.model)) return { value, fixed }
  const candidates = [options.sourceModel, options.filmModel, ...options.live.map((m) => m.id)]
    .filter((id): id is string => typeof id === 'string' && id !== '')
  const pick = candidates.find((id) => options.supportsEdit(id) && options.live.some((m) => m.id === id))
  if (!pick) {
    fixed.push('模型目录里没有会视频编辑的模型，片段重拍卡先按影片默认建；跑之前要换成会视频编辑的模型')
    return { value, fixed }
  }
  const model = options.live.find((m) => m.id === pick)!
  value.model = pick
  if (!Object.hasOwn(raw, 'aspectRatio') && (model.aspectRatios ?? []).map(String).includes('adaptive')) value.aspectRatio = 'adaptive'
  if (!Object.hasOwn(raw, 'autoDuration') && model.capabilities?.autoDuration === true) value.autoDuration = true
  const src = typeof options.sourceModel === 'string' ? options.sourceModel : ''
  fixed.push(src && src !== pick
    ? `片段重拍卡按会视频编辑的 ${model.label} 建（源卡用的 ${src} 不会视频编辑）`
    : `片段重拍卡按 ${model.label} 建，画幅跟源片、时长由模型定（视频编辑档的要求）`)
  return { value, fixed }
}

export interface VideoNodeParamNormalizationOptions {
  /** Existing node params are needed when the incoming operation is a partial patch. */
  existingParams?: Record<string, unknown>
  /** Film-level aspect ratio used when a node has no own value. */
  filmAspectRatio?: unknown
  /** Product-tier resolution used when a node has no own value. */
  defaultResolution?: unknown
  /**
   * Materialize inherited values into the node only for a new node or a
   * model/tier switch.  Ordinary prompt/position patches must keep inherited
   * values absent so later film setting changes still flow through.
   */
  materializeInherited?: boolean
  /** Long-video duration is a total length, not one of the model's per-request durations. */
  preserveLongVideoDuration?: boolean
  /** Number of image-producing nodes wired into this video node, when known. */
  referenceImageCount?: number
}

export interface VideoNodeParamNormalization {
  value: Record<string, unknown>
  fixed: string[]
}

/**
 * Normalize saved video-node params against one live VideoModel.
 *
 * This is deliberately pure so the HTTP graph route, the built-in canvas Agent,
 * and the owner CLI can all use exactly the same rules before calling applyOps.
 * Missing values normally remain missing (they continue to inherit film
 * defaults); callers explicitly performing a new-node/model/tier write may
 * opt into materializing a legal inherited value.
 */
export function normalizeVideoNodeParams(
  raw: Record<string, unknown>,
  model: VideoModel | null | undefined,
  options: VideoNodeParamNormalizationOptions = {},
): VideoNodeParamNormalization {
  const value = { ...raw }
  const fixed: string[] = []
  const rawMode = Object.hasOwn(raw, 'modeType') ? raw.modeType : options.existingParams?.modeType
  const canonicalMode = canonicalVideoNodeMode(rawMode)
  if (canonicalMode && canonicalMode !== String(rawMode)) {
    value.modeType = canonicalMode
    fixed.push(`生成模式 ${String(rawMode)} 已按画布模式「${canonicalMode}」保存`)
  }
  if (!model) return { value, fixed }

  const all = { ...(options.existingParams ?? {}), ...raw }
  const source = (key: string): unknown => Object.hasOwn(raw, key) ? raw[key] : all[key]
  const write = (key: string, next: unknown, label: string, wanted: unknown) => {
    if (!present(wanted) || next === undefined || String(next) === String(wanted)) return
    value[key] = next
    fixed.push(`${label} ${String(wanted)} 不受 ${model.label} 支持，已自动改为 ${String(next)}`)
  }

  /*
   * A missing node value is not the same thing as an explicit empty value.
   * `resolution: null`/`''` means “continue inheriting”; only an omitted key
   * may be materialized during a new-node/model/tier write.  This distinction
   * keeps a normal prompt edit from freezing the current film default.
   */
  const rawHasResolution = Object.hasOwn(raw, 'resolution')
  const storedResolution = source('resolution')
  const inheritedResolution = !rawHasResolution && !present(storedResolution)
    ? options.defaultResolution
    : undefined
  if (present(storedResolution)) {
    write('resolution', fitVideoResolution(model, storedResolution), '分辨率', storedResolution)
  } else if (options.materializeInherited && present(inheritedResolution)) {
    const next = fitVideoResolution(model, inheritedResolution)
    if (present(next)) {
      value.resolution = next
      if (String(next) !== String(inheritedResolution)) {
        fixed.push(`继承分辨率 ${String(inheritedResolution)} 不受 ${model.label} 支持，已自动改为 ${String(next)} 并保存`)
      }
    }
  }

  const rawHasAspect = Object.hasOwn(raw, 'aspectRatio')
  const storedAspect = source('aspectRatio')
  const inheritedAspect = !rawHasAspect && !present(storedAspect)
    ? options.filmAspectRatio
    : undefined
  if (present(storedAspect) && String(storedAspect) !== 'auto') {
    write('aspectRatio', fitVideoAspectRatio(model, storedAspect), '画幅', storedAspect)
  } else if (options.materializeInherited && !rawHasAspect && present(inheritedAspect) && String(inheritedAspect) !== 'auto') {
    const next = fitVideoAspectRatio(model, inheritedAspect)
    if (present(next)) {
      value.aspectRatio = next
      if (String(next) !== String(inheritedAspect)) {
        fixed.push(`继承画幅 ${String(inheritedAspect)} 不受 ${model.label} 支持，已自动改为 ${String(next)} 并保存`)
      }
    }
  }

  const modeType = String(canonicalVideoNodeMode(source('modeType')) ?? '')
  const autoDuration = source('autoDuration') === true || source('autoDuration') === 'true'
  const wantedDuration = source('durationSeconds')
  if (present(wantedDuration) && modeType !== 'longVideo' && !autoDuration) {
    const next = fitVideoDuration(model, wantedDuration)
    if (next !== undefined) write('durationSeconds', next, '时长', Number(wantedDuration))
  }

  const wantedSteps = source('numInferenceSteps')
  if (present(wantedSteps)) {
    const steps = (model.inferenceSteps ?? []).filter(finite)
    if (!steps.length) {
      value.numInferenceSteps = null
      fixed.push(`${model.label} 不支持采样步数，旧值已清掉并恢复模型默认`)
    } else {
      const numeric = Number(wantedSteps)
      const next = Number.isFinite(numeric) ? nearest(steps, candidate => Math.abs(candidate - numeric)) : undefined
      if (next === undefined) {
        value.numInferenceSteps = null
        fixed.push(`采样步数 ${String(wantedSteps)} 无效，已恢复 ${model.label} 默认`)
      } else if (next !== numeric) {
        value.numInferenceSteps = next
        fixed.push(`采样步数 ${String(wantedSteps)} 不在 ${model.label} 支持档位，已自动改为 ${next}`)
      }
    }
  }

  const capabilityFields: Array<{ key: 'seed' | 'negativePrompt' | 'webSearch' | 'autoDuration'; capability: keyof VideoModel['capabilities']; label: string }> = [
    { key: 'seed', capability: 'seed', label: '随机种子' },
    { key: 'negativePrompt', capability: 'negativePrompt', label: '负面提示词' },
    { key: 'webSearch', capability: 'webSearch', label: '联网搜索' },
    { key: 'autoDuration', capability: 'autoDuration', label: '智能时长' },
  ]
  for (const field of capabilityFields) {
    const old = source(field.key)
    if (!present(old)) continue
    if (model.capabilities[field.capability] !== true) {
      value[field.key] = null
      fixed.push(`${model.label} 不支持${field.label}，旧设置已清掉并恢复模型默认`)
      continue
    }
    if (field.key === 'seed') {
      const seed = Number(old)
      const range = model.seedRange
      if (!Number.isInteger(seed) || (range && (seed < range.min || seed > range.max))) {
        value.seed = null
        fixed.push(`随机种子 ${String(old)} 超出 ${model.label} 支持范围，已恢复模型默认`)
      } else value.seed = seed
    }
  }

  const sound = source('enableSound')
  if (present(sound) && String(sound) !== 'auto' && model.capabilities.generateAudio !== true) {
    value.enableSound = null
    fixed.push(model.capabilities.nativeAudio
      ? `${model.label} 原生带同期声且不能关闭，旧的声音开关已恢复自动`
      : `${model.label} 不接受同期声开关，旧设置已恢复模型默认`)
  }

  // Preserve the explicit long-video total; its per-segment duration is resolved at run time.
  if (options.preserveLongVideoDuration && modeType === 'longVideo' && Object.hasOwn(raw, 'durationSeconds')) {
    value.durationSeconds = raw.durationSeconds
  }

  const wantedMode = source('modeType')
  if (present(wantedMode)) {
    const canonical = canonicalVideoNodeMode(wantedMode)
    const currentMode = canonical ?? wantedMode
    if (currentMode === 'longVideo' || currentMode === 'videoEdit2video') {
      const gateway = currentMode === 'longVideo' ? 'extend' : 'references'
      if (model.modes.length && !model.modes.includes(gateway as typeof model.modes[number])) {
        fixed.push(`${model.label} 不支持「${currentMode === 'longVideo' ? '超长视频' : '视频编辑'}」，已保留原意图；请改用支持该模式的模型或手动换模式`)
      }
    } else {
      const fitted = fitVideoNodeMode(model, currentMode, options.referenceImageCount)
      if (fitted && fitted !== currentMode) {
        value.modeType = fitted
        fixed.push(`${model.label} 不支持当前生成模式，已自动改为「${fitted}」`)
      }
    }
  }
  return { value, fixed }
}
