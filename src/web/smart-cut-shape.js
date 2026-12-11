/*
 * 智能剪辑时间线（节点上的 clipTimelineData）的数据形状，剪辑台和服务端共用这一份。
 *
 * 旧形状照样收，进来就换成新形状，出去只写新形状：
 *   playbackRate → speed；片段 muted → embedAudioMuted；
 *   顶层 transitions[{fromClipId,toClipId}] → 后一段片子上的 transitionIn；
 *   subtitles[{start,end,text,style}] → overlayHtmlInline 里的字幕卡；
 *   顶层 muted / volume → videoAudioMuted + audioTrackMuted / videoAudioVolume + audioTrackVolume。
 *
 * 这里只管结构；素材在不在、够不够长，由导出管线对着真素材再查一遍。
 */
import { buildOverlay, legacyCues, overlayProblem, parseOverlay } from './smart-cut-overlay.js'

export const TRANSITION_TYPES = Object.freeze(['fade', 'fadeblack', 'fadewhite'])
/** 转场时长：默认 2 秒、0.2–10、步长 0.1 */
export const TRANSITION_RANGE = Object.freeze({ min: .2, max: 10, step: .1, default: 2 })
/** 片段变速：0.1–10 倍 */
export const SPEED_RANGE = Object.freeze({ min: .1, max: 10 })
/** 片段音量增益：允许正值，−60–+20 dB */
export const GAIN_RANGE = Object.freeze({ min: -60, max: 20 })
/** 片段缩放的范围，按常见剪辑器取的 */
export const CLIP_SCALE = Object.freeze({ min: .05, max: 10 })
export const MAX_TRACKS = 8
export const IDENTITY = Object.freeze([Object.freeze([1, 0, 0]), Object.freeze([0, 1, 0])])

/*
 * 2026-10-13 加的三样：片段遮罩（圆形画中画）、整片调色、片头片尾的黑场 / 白场淡入淡出。
 * 这三样存进时间线（不是只烧进导出的片子），剪辑台预览得到、改得了，再导出也还在。
 * 都是可选字段，没有就是原来的样子，旧数据一个字节不用动。
 */
/** 片段遮罩的形状。现在只有圆形（画中画最常见的那种） */
export const MASK_SHAPES = Object.freeze(['circle'])
/** 遮罩描边粗细，按成片画布（compositionSize）的像素算 */
export const MASK_BORDER = Object.freeze({ min: 0, max: 40 })
/** 整片调色预设。数值怎么落在导出（ffmpeg）和预览（CSS filter）上，各自那一份对照表里写 */
export const GRADE_PRESETS = Object.freeze(['cool', 'warm', 'bw', 'vintage', 'vivid', 'film'])
export const GRADE_LABELS = Object.freeze({ cool: '冷调', warm: '暖调', bw: '黑白', vintage: '复古', vivid: '鲜艳', film: '电影感' })
/** 片头淡入 / 片尾淡出的时长（秒） */
export const EDGE_FADE_RANGE = Object.freeze({ min: .1, max: 5 })
const HEX = /^#[0-9a-f]{6}$/i
function maskOf(v) {
  if (!v || typeof v !== 'object' || !MASK_SHAPES.includes(v.shape)) throw Error('片段 mask.shape 只能是 ' + MASK_SHAPES.join('、'))
  const out = { shape: v.shape }
  const width = number(v.borderWidth, 0, MASK_BORDER.min, MASK_BORDER.max, '遮罩描边粗细 ')
  if (width > 0) {
    if (v.borderColor !== undefined && (typeof v.borderColor !== 'string' || !HEX.test(v.borderColor))) throw Error('遮罩描边颜色要写成 #RRGGBB')
    out.borderWidth = width
    out.borderColor = v.borderColor ?? '#FFFFFF'
  }
  return out
}
function gradeOf(v) {
  if (v === undefined || v === null) return null
  if (typeof v !== 'object' || !GRADE_PRESETS.includes(v.preset)) throw Error('colorGrade.preset 只能是 ' + GRADE_PRESETS.join('、'))
  return { preset: v.preset, strength: Math.round(number(v.strength, 100, 0, 100, '调色强度 ')) }
}
function edgeFadeOf(v, what) {
  if (v === undefined || v === null) return null
  if (typeof v !== 'object') throw Error(what + '要写成 {duration, color}')
  const color = v.color ?? 'black'
  if (!['black', 'white'].includes(color)) throw Error(what + '的颜色只能是 black 或 white')
  return { duration: round3(number(v.duration, 1, EDGE_FADE_RANGE.min, EDGE_FADE_RANGE.max, what + '时长 ')), color }
}

const finite = v => typeof v === 'number' && Number.isFinite(v)
const round3 = v => Math.round(v * 1000) / 1000
function number(v, fallback, min, max, what) {
  if (v === undefined || v === null) return fallback
  if (!finite(v) || v < min || v > max) throw Error(what + '需要 ' + min + ' 至 ' + max)
  return v
}
function flags(v, what) {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || v.length > MAX_TRACKS || v.some(x => x !== null && typeof x !== 'boolean')) throw Error(what + '必须是最多 ' + MAX_TRACKS + ' 项的布尔数组')
  return v.map(x => x === true)
}
function transformOf(v) {
  if (v === undefined || v === null) return [[1, 0, 0], [0, 1, 0]]
  if (!Array.isArray(v) || v.length !== 2 || v.some(r => !Array.isArray(r) || r.length !== 3 || r.some(x => !finite(x)))) throw Error('片段 transform 必须是 [[缩放,0,横移],[0,缩放,纵移]]')
  const [[a, b, c], [d, e, f]] = v
  if (b !== 0 || d !== 0) throw Error('片段 transform 只支持缩放和平移，不支持旋转或斜切')
  if (a < CLIP_SCALE.min || a > CLIP_SCALE.max || e < CLIP_SCALE.min || e > CLIP_SCALE.max) throw Error('片段缩放需要 ' + CLIP_SCALE.min + ' 至 ' + CLIP_SCALE.max)
  if (Math.abs(c) > 40000 || Math.abs(f) > 40000) throw Error('片段位置超出范围')
  return [[a, 0, c], [0, e, f]]
}

export const clipSpeed = clip => clip.speed ?? clip.playbackRate ?? 1
/** 画面按比例塞进画布（contain）、居中，取整到像素；素材尺寸不明时铺满。 */
export function containBox(srcW, srcH, W, H) {
  if (!(srcW > 0 && srcH > 0)) return { dx: 0, dy: 0, dw: W, dh: H }
  // 素材不比画布宽：顶满高、左右留边；否则顶满宽、上下留边
  const fitHeight = srcW / srcH <= W / H, gap = (outer, inner) => Math.round((outer - inner) / 2)
  const box = fitHeight ? { dw: Math.round(H * srcW / srcH), dh: H } : { dw: W, dh: Math.round(W * srcH / srcW) }
  return { dx: gap(W, box.dw), dy: gap(H, box.dh), ...box }
}
/** 片段在画布（W×H，叠加层同一套 1080 口径）上的框：先 contain，再按 transform 缩放、平移 */
export function clipBox(clip, W, H) {
  const { dx, dy, dw, dh } = containBox(clip.width, clip.height, W, H), [[a, , tx], [, e, ty]] = clip.transform || IDENTITY
  return { left: tx + dx * a, top: ty + dy * e, width: dw * a, height: dh * e }
}
/** 以框中心为锚把缩放改成 s，返回新的 transform */
export function scaleAbout(clip, W, H, s, anchor) {
  const { dx, dy, dw, dh } = containBox(clip.width, clip.height, W, H), box = clipBox(clip, W, H)
  const cx = anchor?.x ?? box.left + box.width / 2, cy = anchor?.y ?? box.top + box.height / 2
  const kx = (cx - box.left) / (box.width || 1), ky = (cy - box.top) / (box.height || 1)
  return [[s, 0, round3(cx - kx * dw * s - dx * s)], [0, s, round3(cy - ky * dh * s - dy * s)]]
}
/** 转场实际用的时长：两侧片子各自至多垫一倍（冻结首尾帧），再夹进 0.2–10 */
export const transitionSpan = (duration, left, right) =>
  Math.max(TRANSITION_RANGE.min, Math.min(TRANSITION_RANGE.max, duration, 2 * left.duration, 2 * right.duration))
/** 同一条视频轨上结束点对上它起点的那段（差一帧以内算对上） */
export const leftNeighbour = (clips, clip) =>
  clip.type !== 'video' ? undefined : clips.find(c => c !== clip && c.type === 'video' && (c.zIndex || 0) === (clip.zIndex || 0) && Math.abs(c.startTime + c.duration - clip.startTime) < 1 / 30)
export const rightNeighbour = (clips, clip) =>
  clip.type !== 'video' ? undefined : clips.find(c => c !== clip && c.type === 'video' && (c.zIndex || 0) === (clip.zIndex || 0) && Math.abs(clip.startTime + clip.duration - c.startTime) < 1 / 30)
/** 转场窗口以接点为中心：[接点 - d/2, 接点 + d/2]。没有左邻就不算转场。 */
export function transitionWindow(clips, clip) {
  const left = clip.transitionIn && leftNeighbour(clips, clip); if (!left) return null
  const d = transitionSpan(clip.transitionIn.duration, left, clip)
  return { left, right: clip, type: clip.transitionIn.type, duration: d, cut: clip.startTime, start: clip.startTime - d / 2, end: clip.startTime + d / 2 }
}
/** 片子挪动、裁剪、删除以后，接点对不上的转场要摘掉，否则存盘时会被拒 */
export function dropBrokenTransitions(clips) {
  for (const c of clips) if (c.transitionIn && !leftNeighbour(clips, c)) delete c.transitionIn
  return clips
}

/**
 * 结构校验 + 旧形状换新形状。有问题抛中文错误。
 * opts.composition：叠加层画布尺寸（旧字幕转成叠加层时要用）；opts.fonts：允许的字体族；
 * opts.kindOf：给得出素材类型时，片段没写 type 就按素材定。
 */
export function normalizeTimelineShape(value, opts = {}) {
  const data = value
  if (!data || typeof data !== 'object' || !Array.isArray(data.clips) || data.clips.length > 60) throw Error('时间线格式：顶层必须有 clips 数组（最多60项），不能使用 tracks；片段字段为 sourceNodeId、startTime、sourceOffset、duration')
  const ids = new Set()
  const clips = data.clips.map((c, index) => {
    if (!c || typeof c !== 'object') throw Error('时间线片段格式无效')
    if (typeof c.sourceNodeId !== 'string' || !c.sourceNodeId.trim()) throw Error('每个片段必须有 sourceNodeId（已连接的源节点ID），不能使用 srcId')
    if (['startTime', 'sourceOffset', 'duration'].some(k => !finite(c[k]))) throw Error('每个片段必须有以秒计的 startTime、sourceOffset、duration，不能使用 srcStart/srcEnd/destStart')
    if (c.startTime < 0 || c.sourceOffset < 0 || c.duration < .04 || c.startTime + c.duration > 300.001) throw Error('片段范围无效，时间线最长300秒')
    if (c.type !== undefined && !['video', 'audio'].includes(String(c.type))) throw Error('片段 type 必须为 video 或 audio')
    const type = c.type ?? opts.kindOf?.(c.sourceNodeId) ?? 'video'
    const speed = number(c.speed ?? c.playbackRate, 1, SPEED_RANGE.min, SPEED_RANGE.max, '片段 speed（倍速）')
    const decibel = number(c.decibel, 0, GAIN_RANGE.min, GAIN_RANGE.max, '片段 decibel（音量增益）')
    const zIndex = number(c.zIndex, 0, 0, MAX_TRACKS - 1, '片段 zIndex（轨道）')
    if (!Number.isInteger(zIndex)) throw Error('片段 zIndex 必须是整数')
    let id = c.id
    if (id !== undefined && (typeof id !== 'string' || !id || ids.has(id))) throw Error('片段 id 为空或重复')
    if (id === undefined) { id = 'clip-' + (index + 1); while (ids.has(id)) id += 'x' }
    ids.add(id)
    const clip = { id, sourceNodeId: c.sourceNodeId, type, zIndex, startTime: c.startTime, duration: c.duration, sourceOffset: c.sourceOffset, speed, transform: transformOf(c.transform), decibel }
    if (finite(c.sourceDuration) && c.sourceDuration > 0) clip.sourceDuration = c.sourceDuration
    for (const key of ['width', 'height']) if (c[key] !== undefined && c[key] !== null) {
      if (!Number.isInteger(c[key]) || c[key] < 2 || c[key] > 16384) throw Error('片段 ' + key + ' 需要 2 至 16384 的整数')
      clip[key] = c[key]
    }
    if (c.embedAudioMuted === true || c.muted === true) clip.embedAudioMuted = true
    for (const key of ['linkedVideoClipId', 'stemForClipId']) if (typeof c[key] === 'string' && c[key]) clip[key] = c[key]
    if (c.transitionIn !== undefined && c.transitionIn !== null) {
      const t = c.transitionIn
      if (type !== 'video') throw Error('只有视频片段能加转场')
      if (!t || typeof t !== 'object' || !TRANSITION_TYPES.includes(t.type)) throw Error('转场 type 必须是 ' + TRANSITION_TYPES.join('、'))
      clip.transitionIn = { type: t.type, duration: round3(number(t.duration, TRANSITION_RANGE.default, TRANSITION_RANGE.min, TRANSITION_RANGE.max, '转场时长')) }
    }
    if (c.mask !== undefined && c.mask !== null) {
      if (type !== 'video') throw Error('只有视频片段能加遮罩')
      clip.mask = maskOf(c.mask)
    }
    return clip
  })
  for (const c of clips) if (c.transitionIn && !leftNeighbour(clips, c)) throw Error('片段「' + c.id + '」的转场前面没有紧挨着的片段：transitionIn 挂在后一段上，前一段要在同一条视频轨上、结束点正好是它的 startTime')

  // 旧形状的转场：两段重叠着摆，重叠量就是转场时长，窗口是 [后段起点, 前段终点]。
  // 新形状片子不重叠、窗口以接点为中心，所以在重叠段中点切开：前段截掉一半，后段起点和素材入点各挪一半，
  // 转场挂到后一段上 —— 窗口和旧版一帧不差，总长也不变。
  if (data.transition !== undefined && data.transition !== 'none') throw Error('请在片段接点重新设置转场')
  if (data.transitions !== undefined && data.transitions !== null) {
    if (!Array.isArray(data.transitions) || data.transitions.length > 59) throw Error('transitions 必须为数组')
    for (const t of data.transitions) {
      const from = clips.find(c => c.id === t?.fromClipId), to = clips.find(c => c.id === t?.toClipId)
      if (!from || !to || from === to || from.type !== 'video' || to.type !== 'video' || from.zIndex !== to.zIndex || to.transitionIn) throw Error('转场接点无效，请重新设置')
      if (!TRANSITION_TYPES.includes(t.type) || !finite(t.duration) || t.duration <= 0 || t.duration > TRANSITION_RANGE.max) throw Error('转场类型或时长无效，请重新设置')
      const overlap = from.startTime + from.duration - to.startTime, half = overlap / 2
      if (overlap > .002 && from.duration - half >= .04 && to.duration - half >= .04) {
        from.duration = round3(from.duration - half)
        to.startTime = round3(to.startTime + half); to.sourceOffset = round3(to.sourceOffset + half * to.speed); to.duration = round3(to.duration - half)
      }
      if (Math.abs(from.startTime + from.duration - to.startTime) > .002) continue
      to.transitionIn = { type: t.type, duration: round3(Math.max(TRANSITION_RANGE.min, t.duration)) }
    }
  }

  const total = clips.length ? round3(Math.max(...clips.map(c => c.startTime + c.duration))) : 0
  const legacyMuted = data.muted === true, legacyVolume = number(data.volume, 1, 0, 1, '时间线 volume ')
  const fontOk = f => !opts.fonts || opts.fonts.includes(f)
  let overlayHtmlInline = ''
  if (typeof data.overlayHtmlInline === 'string' && data.overlayHtmlInline.trim()) {
    const problem = overlayProblem(data.overlayHtmlInline, total)
    if (problem) throw Error(problem)
    for (const cue of parseOverlay(data.overlayHtmlInline).cues) if (!fontOk(cue.style.text.fontFamily)) throw Error('字体「' + cue.style.text.fontFamily + '」不在可用字体里')
    overlayHtmlInline = data.overlayHtmlInline
  } else if (data.overlayHtmlInline !== undefined && data.overlayHtmlInline !== null && typeof data.overlayHtmlInline !== 'string') {
    throw Error('overlayHtmlInline 必须是字符串')
  } else if (data.subtitles !== undefined && data.subtitles !== null) {
    if (!Array.isArray(data.subtitles) || data.subtitles.length > 300) throw Error('字幕最多 300 条')
    for (const s of data.subtitles) {
      if (!s || typeof s.text !== 'string' || s.text.length > 2000 || !finite(s.start) || !finite(s.end) || s.start < 0 || s.end <= s.start || s.end > total + .001) throw Error('字幕时间或文字无效')
      const style = s.style ?? {}
      if (!style || typeof style !== 'object') throw Error('字幕样式无效')
      if (style.fontFamily !== undefined && !fontOk(style.fontFamily)) throw Error('字幕字体无效')
      for (const [key, min, max] of [['fontSize', 8, 400], ['outline', 0, 20], ['outlineOpacity', 0, 100], ['letterSpacing', -20, 100], ['fontWeight', 100, 900]])
        if (style[key] !== undefined && (!finite(style[key]) || style[key] < min || style[key] > max)) throw Error('字幕样式数值无效')
      for (const key of ['color', 'outlineColor']) if (style[key] !== undefined && (typeof style[key] !== 'string' || !/^#[0-9a-f]{6}$/i.test(style[key]))) throw Error('字幕颜色无效')
    }
    const size = opts.composition || { width: 1920, height: 1080 }, cues = legacyCues(data.subtitles, size.height)
    if (cues.length) overlayHtmlInline = buildOverlay(cues, { width: size.width, height: size.height, duration: total })
  }

  const videoTracks = clips.filter(c => c.type === 'video').map(c => c.zIndex + 1)
  const out = {
    videoTrackCount: Math.min(MAX_TRACKS, Math.max(1, Math.round(number(data.videoTrackCount, 1, 0, MAX_TRACKS, 'videoTrackCount ')), ...videoTracks)),
    clips, overlayHtmlInline,
    totalDuration: total,
    currentTime: Math.min(total, number(data.currentTime, 0, 0, 1e6, 'currentTime ')),
    scale: number(data.scale, 100, 0, 1000, 'scale '),
    scrollX: number(data.scrollX, 0, 0, 1e7, 'scrollX '),
    videoAudioMuted: data.videoAudioMuted === true || legacyMuted,
    videoAudioMutedPerTrack: flags(data.videoAudioMutedPerTrack, 'videoAudioMutedPerTrack '),
    videoTrackHiddenPerTrack: flags(data.videoTrackHiddenPerTrack, 'videoTrackHiddenPerTrack '),
    videoAudioVolume: number(data.videoAudioVolume, legacyVolume, 0, 1, 'videoAudioVolume '),
    audioTrackMuted: data.audioTrackMuted === true || legacyMuted,
    audioTrackMutedPerTrack: flags(data.audioTrackMutedPerTrack, 'audioTrackMutedPerTrack '),
    audioTrackHiddenPerTrack: flags(data.audioTrackHiddenPerTrack, 'audioTrackHiddenPerTrack '),
    audioTrackVolume: number(data.audioTrackVolume, legacyVolume, 0, 1, 'audioTrackVolume '),
  }
  const grade = gradeOf(data.colorGrade), fadeIn = edgeFadeOf(data.fadeIn, '片头淡入'), fadeOut = edgeFadeOf(data.fadeOut, '片尾淡出')
  if (fadeIn && fadeOut && total > 0 && fadeIn.duration + fadeOut.duration > total + .001) throw Error('片头淡入加片尾淡出比整条片子还长')
  if (grade) out.colorGrade = grade
  if (fadeIn) out.fadeIn = fadeIn
  if (fadeOut) out.fadeOut = fadeOut
  if (Array.isArray(data.sourceNodeIds) && data.sourceNodeIds.every(v => typeof v === 'string')) out.sourceNodeIds = [...data.sourceNodeIds]
  if (typeof data.clipsAuthoritative === 'boolean') out.clipsAuthoritative = data.clipsAuthoritative
  return out
}
/** 给 Agent / CLI / skill.md 看的样例：严格就是这些字段 */
export const TIMELINE_EXAMPLE = Object.freeze({
  clips: [
    { id: 'clip-1', sourceNodeId: 'connected-video-node-id', type: 'video', zIndex: 0, startTime: 0, duration: 4, sourceOffset: 0, speed: 1, decibel: 0, transform: [[1, 0, 0], [0, 1, 0]] },
    { id: 'clip-2', sourceNodeId: 'another-video-node-id', type: 'video', zIndex: 0, startTime: 4, duration: 3, sourceOffset: 1.5, speed: 1, decibel: 0, transform: [[1, 0, 0], [0, 1, 0]], transitionIn: { type: 'fade', duration: 2 } },
  ],
  overlayHtmlInline: '',
  videoAudioMuted: false, videoAudioMutedPerTrack: [], videoTrackHiddenPerTrack: [], videoAudioVolume: 1,
  audioTrackMuted: false, audioTrackMutedPerTrack: [], audioTrackVolume: 1,
})
