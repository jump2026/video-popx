import type { ImageModel, VideoModel } from './types.ts'
import { officialMinimaxH3 } from './minimax.ts'
import { officialSeedance, seedanceChannel } from './seedance.ts'

export interface MediaLimits {
  promptMin?: number
  promptMax?: number
  channelPromptMax?: number
  audioOnly?: boolean
  frameAspectRatio?: string
  officialRequestBytes?: number
  imageBytesExclusive?: boolean
  videoPixelsMin?: number
  videoPixelsMax?: number
  videoAudioCodecsByFormat?: Record<string, string[]>
  images?: number
  videos?: number
  audios?: number
  /** Official multipart/body cap. This includes fields in addition to files. */
  requestBytes?: number
  imageBytes?: number
  imageFormats?: string[]
  imageWidthMin?: number
  imageWidthMax?: number
  imageHeightMin?: number
  imageHeightMax?: number
  imageAspectMin?: number
  imageAspectMax?: number
  imagePixels?: number
  videoBytes?: number
  videoFormats?: string[]
  videoCodecs?: string[]
  videoAudioCodecs?: string[]
  videoWidthMin?: number
  videoWidthMax?: number
  videoHeightMin?: number
  videoHeightMax?: number
  videoAspectMin?: number
  videoAspectMax?: number
  videoFpsMin?: number
  videoFpsMax?: number
  audioBytes?: number
  audioFormats?: string[]
  audioDurationMin?: number
  audioDurationMax?: number
  audioTotal?: number
  /** first/last-frame roles cannot be mixed with reference_* roles. */
  referenceFrameExclusive?: boolean
  timedMin?: number
  timedMax?: number
  timedTotal?: number
  sources: string[]
}
const finite = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined

/** Unknown stays unknown. Gateway transport limits are distinct from vendor capabilities. */
export function mediaLimits(m: ImageModel | VideoModel, kind: 'image' | 'video'): MediaLimits {
  if (m.viaSource) {
    // Source contracts own these models; a matching provider name is not evidence for local overrides.
    const limits = { ...(m.limits ?? {}) }
    const top = m as ImageModel | VideoModel
    const set = (key: keyof MediaLimits, value: number | undefined) => { if (limits[key] == null && value !== undefined) (limits as Record<string, unknown>)[key] = value }
    set('promptMin', finite(top.minPromptLength))
    set('promptMax', finite(top.maxPromptLength))
    if (kind === 'image') set('images', finite((top as ImageModel).maxAttachments ?? undefined))
    else {
      const v = top as VideoModel
      set('images', finite(v.maxReferenceImages)); set('videos', finite(v.maxReferenceVideos)); set('audios', finite(v.maxReferenceAudios))
    }
    return {...limits,sources:Array.isArray(limits.sources) ? [...limits.sources] : ['源站实时目录；未公布的限制保持未知']}
  }
  const v = m as VideoModel
  const i = m as ImageModel
  const out: MediaLimits = { promptMin: finite(m.minPromptLength), promptMax: finite(m.maxPromptLength), sources: ['实时模型目录'] }
  if (kind === 'image') {
    // Gateway image editor maxLength=4000, verified 2026-09-10; production 400
    // on Sunburst artifact 3e2548a5 confirms this is also a transport constraint.
    out.promptMax = out.promptMax == null ? 4000 : Math.min(out.promptMax, 4000)
    out.images = i.attachmentKinds?.includes('image') ? finite(i.maxAttachments) : 0
    out.videos = 0
    out.audios = 0
    // 文件字节上限不由当前能力发现接口声明，且按渠道/协议而异。
    // 未知值必须保持 unknown，不能把一次历史渠道错误扩展成全局模型限制。
    out.sources.push('网关图片工作台 4000 字限制；附件字节上限未公布，交由实际渠道返回')
    if (m.id === 'grok-imagine-image-2.0') {
      out.images = out.images == null ? 5 : Math.min(out.images, 5)
      out.sources.push('网关 Grok 提示：含继续编辑父图，最多 5 张')
    }
    // 国际那条是同一个上游模型（byteplus-image.ts），同一条历史拒单规则照搬
    if (m.id === 'doubao-seedream-5-0-260128' || m.id === 'intl-seedream-5-0-260128') {
      out.imagePixels = 36_000_000
      out.sources.push('该模型历史拒单：参考图总像素最多 36000000')
    }
  } else {
    out.images = finite(v.maxReferenceImages)
    out.videos = finite(v.maxReferenceVideos)
    out.audios = finite(v.maxReferenceAudios)
    if (!v.modes.includes('references')) {
      out.images = v.modes.includes('first_last_frame') ? 2 : v.modes.includes('first_frame') ? 1 : 0
      out.videos = 0
      out.audios = 0
    }
    const official = officialSeedance(m.id)
    if (official) {
      // Keep the validator self-contained as well as the discovery overlay:
      // callers may construct a raw VideoModel before `applyOfficialSeedance`.
      out.promptMax = undefined
      out.promptMin = undefined
      out.channelPromptMax = finite(v.channelPromptMax ?? v.maxPromptLength)
      out.audioOnly = official.family === 'Seedance 2.5'
      out.frameAspectRatio = out.audioOnly ? 'adaptive' : undefined
      out.referenceFrameExclusive = true
      // 官方的 64 MB 限制针对送至方舟的请求体；本服务发给渠道的是 multipart，
      // 渠道可能先上传素材再传 URL，不能把本地文件总字节当作官方请求体大小。
      out.officialRequestBytes = 64 * 1024 * 1024
      out.imageBytes = 30 * 1024 * 1024
      out.imageBytesExclusive = true
      out.imageFormats = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff', 'gif', 'heic', 'heif']
      out.imageWidthMin = out.imageHeightMin = 300
      out.imageWidthMax = out.imageHeightMax = 6000
      out.imageAspectMin = .4; out.imageAspectMax = 2.5
      out.videoBytes = 200 * 1024 * 1024
      out.videoFormats = ['mp4', 'mov']
      out.videoCodecs = ['h264', 'hevc']
      out.videoAudioCodecsByFormat = {mp4: ['aac', 'mp3'], mov: ['aac', 'mp3', 'pcm']}
      out.videoWidthMin = out.videoHeightMin = 300
      out.videoWidthMax = out.videoHeightMax = 6000
      out.videoAspectMin = .4; out.videoAspectMax = 2.5
      out.videoPixelsMin = 407696; out.videoPixelsMax = 8295044
      out.videoFpsMin = 24; out.videoFpsMax = 60
      out.audioBytes = 15 * 1024 * 1024
      out.audioFormats = ['wav', 'mp3']
      out.images = official.maxReferenceImages
      out.videos = official.maxReferenceVideos
      out.audios = official.maxReferenceAudios
      out.timedMin = official.refMedia.minSeconds
      out.timedMax = official.refMedia.maxSeconds
      out.timedTotal = official.refMedia.totalSeconds
      // Seedance 的官方文档对参考视频和参考音频分别给出了同一组
      // 单条/合计时长。`timed*` 只覆盖视频；音频要填独立字段，
      // 否则画布只能等服务端裁切，生成前不会提示音频超时长。
      out.audioDurationMin = official.refMedia.minSeconds
      out.audioDurationMax = official.refMedia.maxSeconds
      out.audioTotal = official.refMedia.totalSeconds
      out.sources.push('火山方舟创建任务 API 82379/1520757、Seedance 2.5 教程 82379/2607688（2026-09-18）')
    }
    const channel = seedanceChannel(m.id)
    if (channel) {
      out.images = channel.maxReferenceImages
      out.sources.push('生产库真实上游回执：渠道 I 参考图最多 5 张')
    }
    const h3 = officialMinimaxH3(m.id)
    if (h3) {
      out.audioOnly = false
      out.requestBytes = 64 * 1024 * 1024
      out.imageBytes = 30 * 1024 * 1024
      out.imageFormats = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif']
      out.imageWidthMin = 256
      out.imageWidthMax = 5760
      out.imageHeightMin = 256
      out.imageHeightMax = 5760
      out.imageAspectMin = 0.4
      out.imageAspectMax = 2.5
      out.sources.push('MiniMax H3 V2 官方文档：请求体 64 MB、图片输入限制')
      /*
       * 参考素材那一套只归收多模态参考的 H3。**官方的 H3-Max 没有 references 模式**
       * （目录里自报的 modes 只有 text / first_frame / first_last_frame），
       * 上面第 83–87 行已经照 modes 把它算成首尾帧的 1–2 张、视频音频各 0 ——
       * 这儿再硬写 9/3/3 就是把算对的数盖掉，然后在一个收不了参考视频的模型上
       * 告诉用户「最多 3 条参考视频」。图片那几条不分家：首尾帧走的是同一个上传通道，
       * 30MB / 256–5760px / 0.4–2.5 对它照样成立。
       */
      if (h3.multimodalRefs) {
        out.images = 9
        out.videos = 3
        out.audios = 3
        out.videoBytes = 50 * 1024 * 1024
        out.videoFormats = ['mp4', 'mov']
        out.videoCodecs = ['h264', 'avc', 'h265', 'hevc']
        out.videoAudioCodecs = ['aac', 'mp3']
        out.videoWidthMin = 256
        out.videoWidthMax = 5760
        out.videoHeightMin = 256
        out.videoHeightMax = 5760
        out.videoAspectMin = 0.4
        out.videoAspectMax = 2.5
        out.videoFpsMin = 23.976
        out.videoFpsMax = 60
        out.audioBytes = 15 * 1024 * 1024
        out.audioFormats = ['wav', 'mp3']
        out.audioDurationMin = 2
        out.audioDurationMax = 15
        out.audioTotal = 15
        out.timedMin = 2
        out.timedMax = 15
        out.timedTotal = 15
        out.referenceFrameExclusive = true
        out.sources.push('MiniMax H3 V2 官方文档：参考图/视频/音频输入限制')
      }
    }
  }
  return out
}

export interface MediaInput {
  /** Source-stage only: non-MP3/WAV audio is converted before final validation. */
  prepareAudio?: boolean
  /**
   * Source-stage only: video generation scales an image whose width/height is
   * above the official maximum down to that maximum (aspect unchanged) before
   * the final validation, so only the lower bounds apply to the source file.
   */
  prepareImages?: boolean
  /**
   * Source-stage only: a reference video below the official pixel floor is
   * upscaled (aspect unchanged) to that floor before sending, so the floor is
   * not held against the source file. Omitted → follows `prepareImages`, which
   * is what the canvas panel already passes for video nodes (same stage).
   */
  prepareVideos?: boolean
  prompt?: string
  images?: number
  videos?: number
  audios?: number
  files?: Array<{
    kind: string
    name?: string
    bytes?: number
    width?: number
    height?: number
    duration?: number
    format?: string
    codec?: string
    audioCodec?: string
    fps?: number | string
  }>
}

/** Pure and self-contained: the browser receives this exact function. */
export function mediaInputErrors(limits: MediaLimits, input: MediaInput): string[] {
  // Keep these helpers inside the exported function: canvas.ts ships this exact
  // function body to the browser with Function#toString().
  const humanBytes = (n: number) => (n / 1048576).toFixed(2) + ' MiB'
  // Do not round a genuinely over-limit file back to the displayed limit.
  const seconds = (n: number, cap: number) => {
    const rounded = Number(n.toFixed(6))
    return String(n > cap && rounded <= cap ? n : rounded)
  }
  const normalizeFormat = (v: string) => String(v).toLowerCase().replace(/^\./, '').split(/[;,]/)[0]!
  const normalizeCodec = (v: string) => {
    const s = String(v).toLowerCase()
    if (s === 'avc1' || s.includes('h264') || s.includes('avc')) return 'h264'
    if (s === 'hev1' || s === 'hvc1' || s.includes('h265') || s.includes('hevc')) return 'hevc'
    if (s.startsWith('pcm')) return 'pcm'
    if (s.includes('aac')) return 'aac'
    if (s.includes('mp3') || s.includes('mpeg')) return 'mp3'
    return s
  }
  const parseRate = (v: number | string | undefined): number | undefined => {
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v !== 'string' || !v) return undefined
    const [a, b] = v.split('/').map(Number)
    if (Number.isFinite(a) && Number.isFinite(b) && b) return a / b
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
  }
  const errors: string[] = []
  const imageWidthMax = input.prepareImages ? undefined : limits.imageWidthMax
  const imageHeightMax = input.prepareImages ? undefined : limits.imageHeightMax
  const videoPixelsMin = (input.prepareVideos ?? input.prepareImages) ? undefined : limits.videoPixelsMin
  if (input.prompt != null) {
    const n = input.prompt.length
    if (limits.promptMax != null && n > limits.promptMax) errors.push('提示词共 ' + n + ' 字，上限 ' + limits.promptMax + ' 字，请删减 ' + (n - limits.promptMax) + ' 字。')
    if (limits.promptMin != null && n < limits.promptMin) errors.push('提示词共 ' + n + ' 字，至少需要 ' + limits.promptMin + ' 字。')
  }
  for (const key of ['images', 'videos', 'audios'] as const) {
    const label = { images: '参考图片', videos: '参考视频', audios: '参考音频' }[key]
    const cap = limits[key]
    if (cap != null && (input[key] ?? 0) > cap) errors.push(label + '已选择 ' + input[key] + ' 个，' + (cap === 0 ? '当前模型不支持此类素材' : '最多支持 ' + cap + ' 个') + '。')
  }
  const files = input.files ?? []
  const convertingAudio = (f: NonNullable<MediaInput['files']>[number]) => Boolean(input.prepareAudio && f.kind === 'audio' && f.format && !['mp3', 'wav'].includes(normalizeFormat(f.format)))
  const knownBytes = files.filter(f => !convertingAudio(f)).map((f) => f.bytes).filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  const totalBytes = knownBytes.reduce((sum, n) => sum + n, 0)
  if (limits.requestBytes != null && totalBytes >= limits.requestBytes) {
    errors.push('参考素材合计 ' + humanBytes(totalBytes) + '，已达到/超过官方请求体上限 ' + humanBytes(limits.requestBytes) + '（实际请求还包含表单字段），本次不会提交。请移除或压缩附件。')
  }
  const totals: Record<string, number> = {}
  for (const f of files) {
    const label = f.name || ({ image: '参考图片', video: '参考视频', audio: '参考音频' }[f.kind] ?? '参考素材')
    if (f.kind === 'image') {
      if (limits.imageBytes != null && f.bytes != null && (limits.imageBytesExclusive ? f.bytes >= limits.imageBytes : f.bytes > limits.imageBytes)) errors.push(label + '大小 ' + (f.bytes / 1048576).toFixed(1) + 'MB，单张' + (limits.imageBytesExclusive ? '须小于 ' : '上限 ') + (limits.imageBytes / 1048576).toFixed(1) + 'MB，请压缩后添加。')
      if (f.format && limits.imageFormats?.length && !limits.imageFormats.includes(normalizeFormat(f.format))) errors.push(label + '格式 ' + f.format + ' 不在官方允许范围（' + limits.imageFormats.join('/') + '）。')
      if (f.width != null && ((limits.imageWidthMin != null && f.width < limits.imageWidthMin) || (imageWidthMax != null && f.width > imageWidthMax))) errors.push(label + '宽度 ' + f.width + 'px，官方要求 ' + limits.imageWidthMin + '–' + limits.imageWidthMax + 'px。')
      if (f.height != null && ((limits.imageHeightMin != null && f.height < limits.imageHeightMin) || (imageHeightMax != null && f.height > imageHeightMax))) errors.push(label + '高度 ' + f.height + 'px，官方要求 ' + limits.imageHeightMin + '–' + limits.imageHeightMax + 'px。')
      const ratio = f.width && f.height ? f.width / f.height : 0
      if (ratio && ((limits.imageAspectMin != null && ratio < limits.imageAspectMin) || (limits.imageAspectMax != null && ratio > limits.imageAspectMax))) errors.push(label + '宽高比 ' + ratio.toFixed(3) + '，官方要求 ' + limits.imageAspectMin + '–' + limits.imageAspectMax + '。')
      if (limits.imagePixels != null && f.width && f.height && f.width * f.height > limits.imagePixels) errors.push(label + '尺寸 ' + f.width + '×' + f.height + '，超过 ' + limits.imagePixels + ' 像素上限，请缩小图片。')
    } else if (f.kind === 'video') {
      if (limits.videoBytes != null && f.bytes != null && f.bytes > limits.videoBytes) errors.push(label + '大小 ' + humanBytes(f.bytes) + '，单段视频上限 ' + humanBytes(limits.videoBytes) + '。')
      if (f.format && limits.videoFormats?.length && !limits.videoFormats.includes(normalizeFormat(f.format))) errors.push(label + '格式 ' + f.format + ' 不在官方允许范围（' + limits.videoFormats.join('/') + '）。')
      if (f.codec && limits.videoCodecs?.length && !limits.videoCodecs.includes(normalizeCodec(f.codec))) errors.push(label + '视频编码 ' + f.codec + ' 不受支持，官方允许 H.264/AVC 或 H.265/HEVC。')
      const audioCodecs = limits.videoAudioCodecsByFormat?.[normalizeFormat(f.format || '')] ?? limits.videoAudioCodecs
      if (f.audioCodec && audioCodecs?.length && !audioCodecs.includes(normalizeCodec(f.audioCodec))) errors.push(label + '音频编码 ' + f.audioCodec + ' 不受支持，当前容器允许 ' + audioCodecs.join('/') + '。')
      if (f.width != null && ((limits.videoWidthMin != null && f.width < limits.videoWidthMin) || (limits.videoWidthMax != null && f.width > limits.videoWidthMax))) errors.push(label + '宽度 ' + f.width + 'px，官方要求 ' + limits.videoWidthMin + '–' + limits.videoWidthMax + 'px。')
      if (f.height != null && ((limits.videoHeightMin != null && f.height < limits.videoHeightMin) || (limits.videoHeightMax != null && f.height > limits.videoHeightMax))) errors.push(label + '高度 ' + f.height + 'px，官方要求 ' + limits.videoHeightMin + '–' + limits.videoHeightMax + 'px。')
      const ratio = f.width && f.height ? f.width / f.height : 0
      if (ratio && ((limits.videoAspectMin != null && ratio < limits.videoAspectMin) || (limits.videoAspectMax != null && ratio > limits.videoAspectMax))) errors.push(label + '宽高比 ' + ratio.toFixed(3) + '，官方要求 ' + limits.videoAspectMin + '–' + limits.videoAspectMax + '。')
      const pixels = f.width && f.height ? f.width * f.height : 0
      if (pixels && ((videoPixelsMin != null && pixels < videoPixelsMin) || (limits.videoPixelsMax != null && pixels > limits.videoPixelsMax))) errors.push(label + '共 ' + pixels + ' 像素，官方要求 ' + limits.videoPixelsMin + '–' + limits.videoPixelsMax + ' 像素。')
      const fps = parseRate(f.fps)
      if (fps != null && ((limits.videoFpsMin != null && fps < limits.videoFpsMin) || (limits.videoFpsMax != null && fps > limits.videoFpsMax))) errors.push(label + '帧率 ' + fps.toFixed(3) + ' FPS，官方要求 ' + limits.videoFpsMin + '–' + limits.videoFpsMax + ' FPS。')
      if (f.duration != null && f.duration > 0) {
        totals[f.kind] = (totals[f.kind] ?? 0) + f.duration
        if (limits.timedMin != null && f.duration < limits.timedMin) errors.push(label + '只有 ' + f.duration.toFixed(1) + ' 秒，至少需要 ' + limits.timedMin + ' 秒。')
        if (limits.timedMax != null && f.duration > limits.timedMax) errors.push(label + '的文件检测时长为 ' + seconds(f.duration, limits.timedMax) + ' 秒，单条上限 ' + limits.timedMax + ' 秒（含），请先裁剪。')
      }
    } else if (f.kind === 'audio') {
      if (!convertingAudio(f) && limits.audioBytes != null && f.bytes != null && f.bytes > limits.audioBytes) errors.push(label + '大小 ' + humanBytes(f.bytes) + '，单段音频上限 ' + humanBytes(limits.audioBytes) + '。')
      if (!convertingAudio(f) && f.format && limits.audioFormats?.length && !limits.audioFormats.includes(normalizeFormat(f.format))) errors.push(label + '格式 ' + f.format + ' 不在官方允许范围（' + limits.audioFormats.join('/') + '）。')
      if (f.duration != null && f.duration > 0) {
        totals[f.kind] = (totals[f.kind] ?? 0) + f.duration
        if (limits.audioDurationMin != null && f.duration < limits.audioDurationMin) errors.push(label + '只有 ' + f.duration.toFixed(1) + ' 秒，至少需要 ' + limits.audioDurationMin + ' 秒。')
        if (limits.audioDurationMax != null && f.duration > limits.audioDurationMax) errors.push(label + '的文件检测时长为 ' + seconds(f.duration, limits.audioDurationMax) + ' 秒，单条上限 ' + limits.audioDurationMax + ' 秒（含），请先裁剪。')
      }
    } else if (f.duration != null && f.duration > 0) {
      totals[f.kind] = (totals[f.kind] ?? 0) + f.duration
      if (limits.timedMin != null && f.duration < limits.timedMin) errors.push(label + '只有 ' + f.duration.toFixed(1) + ' 秒，至少需要 ' + limits.timedMin + ' 秒。')
      if (limits.timedMax != null && f.duration > limits.timedMax) errors.push(label + '的文件检测时长为 ' + seconds(f.duration, limits.timedMax) + ' 秒，单条上限 ' + limits.timedMax + ' 秒（含），请先裁剪。')
    }
  }
  for (const kind of ['video', 'audio']) {
    // H3 publishes a separate audioTotal field; prefer it to the legacy
    // timedTotal fallback so an overlong audio set is reported only once.
    const cap = kind === 'audio' ? (limits.audioTotal ?? limits.timedTotal) : limits.timedTotal
    if (cap != null && (totals[kind] ?? 0) > cap + 0.001) errors.push((kind === 'video' ? '参考视频' : '参考音频') + '合计 ' + seconds(totals[kind]!, cap) + ' 秒，上限 ' + cap + ' 秒（含）。')
  }
  return errors
}
