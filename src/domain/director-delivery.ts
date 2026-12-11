import type { VideoModel } from '../gateway/types.ts'
import { mediaInputErrors, type MediaLimits } from '../gateway/limits.ts'

/** A media reference that can be handed to a video model adapter. */
export interface DirectorDeliveryAsset {
  id: string
  kind: 'image' | 'video' | 'audio' | 'model'
  path: string
  name?: string
  source?: string
  duration?: number
  width?: number
  height?: number
}

export interface DirectorDeliveryOptions {
  modelId?: string
  mode?: string
  prompt?: string
  durationSeconds?: number
  aspectRatio?: string
  resolution?: string
  assets?: DirectorDeliveryAsset[]
}

export interface DirectorDeliveryShot {
  id: string
  cameraId: string | null
  startSeconds: number
  endSeconds: number
  durationSeconds: number
  camera: { position?: number[]; target?: number[]; fov?: number; curve?: string } | null
  keyframes: unknown[]
  actionSummary: string[]
  references: DirectorDeliveryAsset[]
}

export interface DirectorDeliveryTransition {
  id: string
  fromVersionId: string
  toVersionId: string
  type: string
  duration: number
  fromLabel?: string
  toLabel?: string
}

export interface DirectorDeliveryPackage {
  version: 1
  sceneId: string | null
  sceneRevision: number
  generatedAt: string
  model: {
    id: string
    label: string
    provider: string
    modes: string[]
  }
  request: {
    model: string
    mode: string
    prompt: string
    durationSeconds: number
    aspectRatio: string
    resolution: string
    references: Record<'images' | 'videos' | 'audios', DirectorDeliveryAsset[]>
  }
  shots: DirectorDeliveryShot[]
  transitions: DirectorDeliveryTransition[]
  actionSummary: string[]
  assets: DirectorDeliveryAsset[]
  constraints: {
    maxPromptLength: number | null
    minPromptLength: number | null
    maxReferenceImages: number | null
    maxReferenceVideos: number | null
    maxReferenceAudios: number | null
    durations: number[]
    aspectRatios: string[]
    resolutions: string[]
    timedMin: number | null
    timedMax: number | null
    timedTotal: number | null
  }
  warnings: string[]
}

const clone = <T>(value: T): T => structuredClone(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function ratioValue(value: string | undefined): number | undefined {
  if (!value) return undefined
  const [a, b] = value.split(':').map(Number)
  return a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b) ? a / b : undefined
}

function nearestNumber(values: number[], wanted: number): number | undefined {
  const usable = values.filter(finite)
  if (!usable.length || !finite(wanted)) return undefined
  return usable.reduce((best, value) => Math.abs(value - wanted) < Math.abs(best - wanted) ? value : best)
}

function nearestRatio(values: string[], wanted: string): string | undefined {
  if (!values.length) return undefined
  const target = ratioValue(wanted)
  if (!target) return values[0]
  return values.reduce((best, value) => {
    const a = ratioValue(value), b = ratioValue(best)
    if (!a || !b) return best
    return Math.abs(Math.log(a / target)) < Math.abs(Math.log(b / target)) ? value : best
  }, values[0])
}

function nearestResolution(values: string[], wanted: string): string | undefined {
  if (!values.length) return undefined
  const exact = values.find(value => value.toLowerCase() === wanted.toLowerCase())
  if (exact) return exact
  const score = (value: string) => {
    const n = Number((value.match(/(\d{3,5})/) || [])[1])
    const w = Number((wanted.match(/(\d{3,5})/) || [])[1])
    return Number.isFinite(n) && Number.isFinite(w) ? Math.abs(n - w) : Number.MAX_SAFE_INTEGER
  }
  return values.reduce((best, value) => score(value) < score(best) ? value : best, values[0])
}

function modelLimits(model: VideoModel): MediaLimits {
  const base = model.limits ? clone(model.limits) : { sources: ['实时模型目录'] }
  base.promptMin ??= finite(model.minPromptLength) ? model.minPromptLength : undefined
  base.promptMax ??= finite(model.maxPromptLength) ? model.maxPromptLength : undefined
  base.images ??= finite(model.maxReferenceImages) ? model.maxReferenceImages : undefined
  base.videos ??= finite(model.maxReferenceVideos) ? model.maxReferenceVideos : undefined
  base.audios ??= finite(model.maxReferenceAudios) ? model.maxReferenceAudios : undefined
  if (!model.modes.includes('references')) {
    base.images = model.modes.includes('first_last_frame') ? 2 : model.modes.includes('first_frame') ? 1 : 0
    base.videos = 0
    base.audios = 0
  }
  return base
}

function objectActions(scene: any): string[] {
  const out: string[] = []
  for (const object of Array.isArray(scene?.objects) ? scene.objects : []) {
    const name = typeof object.name === 'string' && object.name ? object.name : object.id
    for (const clip of Array.isArray(object.motionClips) ? object.motionClips : []) {
      if (finite(clip.start) && finite(clip.end) && clip.end > clip.start) {
        out.push(`${name}：${clip.motion || '动作'}，${clip.start.toFixed(2)}–${clip.end.toFixed(2)} 秒${finite(clip.speed) && clip.speed !== 1 ? `，速度 ${clip.speed}x` : ''}`)
      }
    }
    const keys = Array.isArray(object.keys) ? object.keys : []
    if (keys.some((key: any) => key?.pose || key?.joints || key?.jointAngles || key?.morphs)) {
      out.push(`${name}：按关键帧变化姿态和表情（${keys.length} 个关键帧）`)
    }
    if (object.kind === 'camera' && keys.length) {
      out.push(`${name}：${object.curve || 'linear'} 运镜，${keys.length} 个机位关键帧`)
    }
    if (object.kind === 'camera' && object.pathId) out.push(`${name}：沿路径运动`)
  }
  for (const path of Array.isArray(scene?.paths) ? scene.paths : []) {
    if (path?.name) out.push(`路径「${path.name}」：${Array.isArray(path.points) ? path.points.length : 0} 个控制点`)
  }
  return [...new Set(out)]
}

function sceneTransitions(scene: any): DirectorDeliveryTransition[] {
  const versions = new Map<string, string>(
    (Array.isArray(scene?.versions) ? scene.versions : [])
      .filter((version: any) => typeof version?.id === 'string')
      .map((version: any) => [version.id, typeof version.label === 'string' ? version.label : version.id]),
  )
  return (Array.isArray(scene?.transitions) ? scene.transitions : [])
    .filter((transition: any) => transition && typeof transition.id === 'string' &&
      typeof transition.fromVersionId === 'string' && typeof transition.toVersionId === 'string' &&
      typeof transition.type === 'string' && finite(transition.duration))
    .map((transition: any) => ({
      id: transition.id,
      fromVersionId: transition.fromVersionId,
      toVersionId: transition.toVersionId,
      type: transition.type,
      duration: Math.round(transition.duration * 1000) / 1000,
      ...(versions.has(transition.fromVersionId) ? { fromLabel: versions.get(transition.fromVersionId) } : {}),
      ...(versions.has(transition.toVersionId) ? { toLabel: versions.get(transition.toVersionId) } : {}),
    }))
}

function shotList(scene: any, assets: DirectorDeliveryAsset[], actions: string[]): DirectorDeliveryShot[] {
  const duration = finite(scene?.duration) ? scene.duration : 10
  const cameras = (Array.isArray(scene?.objects) ? scene.objects : []).filter((o: any) => o?.kind === 'camera')
  const usableCameras = cameras.length ? cameras : [null]
  return usableCameras.map((camera: any, index: number) => {
    const keys = Array.isArray(camera?.keys) ? camera.keys.slice().sort((a: any, b: any) => Number(a.time) - Number(b.time)) : []
    const start = 0, end = duration
    const ownActions = actions.filter(line => camera && line.startsWith(`${camera.name || camera.id}：`))
    return {
      id: camera?.id || `shot-${index + 1}`,
      cameraId: camera?.id || null,
      startSeconds: start,
      endSeconds: end,
      durationSeconds: end - start,
      camera: camera ? { position: clone(camera.position), target: clone(camera.target), fov: camera.fov, curve: camera.curve } : null,
      keyframes: clone(keys),
      actionSummary: ownActions.length ? ownActions : actions.filter(line => !line.includes('：运镜')),
      references: assets.filter(asset => asset.kind === 'image' || asset.kind === 'video'),
    }
  })
}

function chooseMode(model: VideoModel, assets: DirectorDeliveryAsset[], requested: string | undefined, warnings: string[]): string {
  const modes = Array.isArray(model.modes) ? model.modes : []
  if (requested) {
    if (!modes.includes(requested as any)) throw new Error(`视频模型 ${model.id} 不支持 ${requested} 模式；可用：${modes.join('、') || '未声明'}`)
    return requested
  }
  const hasVideo = assets.some(asset => asset.kind === 'video')
  const hasImage = assets.some(asset => asset.kind === 'image')
  if ((hasImage || hasVideo) && modes.includes('references')) return 'references'
  if (hasImage && modes.includes('first_last_frame') && assets.filter(asset => asset.kind === 'image').length >= 2) return 'first_last_frame'
  if (hasImage && modes.includes('first_frame')) return 'first_frame'
  if (modes.includes('text')) {
    if (hasImage || hasVideo) warnings.push('当前模型没有可用的素材参考模式，已按 text 交付；素材仍保留在引用清单中供人工处理。')
    return 'text'
  }
  if (modes[0]) {
    warnings.push(`模型未声明 text 模式，已使用其首个可用模式 ${modes[0]}。`)
    return modes[0]
  }
  throw new Error(`视频模型 ${model.id} 没有可用生成模式`)
}

function trimPrompt(prompt: string, limits: MediaLimits, warnings: string[]): string {
  if (limits.promptMax != null && prompt.length > limits.promptMax) {
    warnings.push(`提示词已按模型上限 ${limits.promptMax} 字截短（原 ${prompt.length} 字）。`)
    return prompt.slice(0, limits.promptMax)
  }
  if (limits.promptMin != null && prompt.length < limits.promptMin) warnings.push(`提示词只有 ${prompt.length} 字，低于模型最低 ${limits.promptMin} 字；请补充具体动作或风格。`)
  return prompt
}

/**
 * Convert a saved director scene into a model-specific, reviewable delivery
 * package. This function is deliberately pure: the live gateway catalog is
 * supplied by the caller, so swapping a model changes the result immediately.
 */
export function adaptDirectorDelivery(scene: any, model: VideoModel, options: DirectorDeliveryOptions = {}): DirectorDeliveryPackage {
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) throw new Error('导演台场景无效')
  if (options.modelId && options.modelId !== model.id) throw new Error('交付模型与模型目录不一致')
  const warnings: string[] = []
  const allAssets = (Array.isArray(options.assets) ? options.assets : []).filter(asset => asset && typeof asset.id === 'string' && typeof asset.path === 'string')
  const limits = modelLimits(model)
  const images = allAssets.filter(asset => asset.kind === 'image')
  const videos = allAssets.filter(asset => asset.kind === 'video')
  const audios = allAssets.filter(asset => asset.kind === 'audio')
  const cap = (items: DirectorDeliveryAsset[], maximum: number | null | undefined, label: string) => {
    if (maximum == null || items.length <= maximum) return items
    warnings.push(`${label}超过模型上限 ${maximum} 个，已保留前 ${maximum} 个。`)
    return items.slice(0, maximum)
  }
  const selectedImages = cap(images, limits.images ?? model.maxReferenceImages, '参考图片')
  const selectedVideos = cap(videos, limits.videos ?? model.maxReferenceVideos, '参考视频')
  const selectedAudios = cap(audios, limits.audios ?? model.maxReferenceAudios, '参考音频')
  const selectedAssets = [...selectedImages, ...selectedVideos, ...selectedAudios]
  const requestedMode = typeof options.mode === 'string' && options.mode.trim() ? options.mode.trim() : undefined
  const mode = chooseMode(model, selectedAssets, requestedMode, warnings)
  const wantedDuration = finite(options.durationSeconds)
    ? options.durationSeconds
    : (finite(scene.duration) ? scene.duration : model.defaults?.durationSeconds ?? model.durations?.[0] ?? 5)
  const duration = nearestNumber(model.durations || [], wantedDuration) ?? wantedDuration
  if (duration !== wantedDuration) warnings.push(`时长 ${wantedDuration} 秒已吸附到模型支持的 ${duration} 秒。`)
  const wantedRatio = typeof options.aspectRatio === 'string' && options.aspectRatio.trim()
    ? options.aspectRatio.trim()
    : (typeof scene.ratio === 'string' && scene.ratio !== 'auto' ? scene.ratio : model.defaults?.aspectRatio || model.aspectRatios?.[0] || '16:9')
  const aspectRatio = nearestRatio(model.aspectRatios || [], wantedRatio) ?? wantedRatio
  if (aspectRatio !== wantedRatio) warnings.push(`画幅 ${wantedRatio} 已吸附到模型支持的 ${aspectRatio}。`)
  const wantedResolution = typeof options.resolution === 'string' && options.resolution.trim()
    ? options.resolution.trim()
    : model.defaults?.resolution ?? model.resolutions?.[0] ?? '720p'
  const resolution = nearestResolution(model.resolutions || [], wantedResolution) ?? wantedResolution
  if (resolution !== wantedResolution) warnings.push(`分辨率 ${wantedResolution} 已吸附到模型支持的 ${resolution}。`)
  const actions = objectActions(scene)
  const generatedPrompt = [typeof options.prompt === 'string' ? options.prompt.trim() : '', actions.length ? `动作与节奏：${actions.join('；')}` : '', `预演时长 ${duration} 秒，画幅 ${aspectRatio}，保持镜头空间关系。`].filter(Boolean).join('\n')
  const prompt = trimPrompt(generatedPrompt, limits, warnings)
  const inputErrors = mediaInputErrors(limits, {
    prompt,
    images: selectedImages.length,
    videos: selectedVideos.length,
    audios: selectedAudios.length,
    files: selectedAssets.map(asset => ({ kind: asset.kind, name: asset.name, bytes: undefined, width: asset.width, height: asset.height, duration: asset.duration })),
  })
  for (const error of inputErrors) if (!warnings.includes(error)) warnings.push(error)
  const shots = shotList(scene, selectedAssets, actions)
  return {
    version: 1,
    sceneId: typeof scene.sceneId === 'string' ? scene.sceneId : null,
    sceneRevision: Number.isSafeInteger(scene.revision) ? scene.revision : 0,
    generatedAt: new Date().toISOString(),
    model: { id: model.id, label: model.label, provider: model.provider, modes: [...(model.modes || [])] },
    request: {
      model: model.id,
      mode,
      prompt,
      durationSeconds: duration,
      aspectRatio,
      resolution,
      references: { images: selectedImages, videos: selectedVideos, audios: selectedAudios },
    },
    shots,
    transitions: sceneTransitions(scene),
    actionSummary: actions,
    assets: allAssets,
    constraints: {
      maxPromptLength: limits.promptMax ?? null,
      minPromptLength: limits.promptMin ?? null,
      maxReferenceImages: limits.images ?? null,
      maxReferenceVideos: limits.videos ?? null,
      maxReferenceAudios: limits.audios ?? null,
      durations: [...(model.durations || [])],
      aspectRatios: [...(model.aspectRatios || [])],
      resolutions: [...(model.resolutions || [])],
      timedMin: limits.timedMin ?? null,
      timedMax: limits.timedMax ?? null,
      timedTotal: limits.timedTotal ?? null,
    },
    warnings,
  }
}
