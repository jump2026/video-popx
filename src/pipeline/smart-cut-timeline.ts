/**
 * 智能剪辑台的导出：把节点上的 clipTimelineData（形状见 src/web/smart-cut-shape.js）合成一支片子。
 *
 * 画面：每段片子先按比例塞进画布（contain）、再按 transform 缩放平移，只取落在画布里的那一块
 * （按比例裁源、缩到可见尺寸、贴到可见位置），轨道号小的先画。
 * 转场挂在后一段上，窗口以接点为中心 [接点 - d/2, 接点 + d/2]：
 *   fade      交叉溶解：前段往后延 d/2、后段往前延 d/2，素材有余量就用真帧，没余量冻结首尾帧；后段在窗口里 alpha 0→1。
 *   fadeblack / fadewhite  两段都不延，接点硬切，上面盖一层纯色：前半窗口 0→1，后半 1→0。
 * 隐藏的视频轨不出画面，声音照旧（隐藏和静音是两颗按钮）。
 * 文字层（字幕卡 + 文字卡）由 smart-cut-overlay-frames.ts 用无头 chromium 渲成透明帧，最后盖在最上面。
 */
import { SMART_CUT_CONFIG } from '../domain/smart-cut-config.ts'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { probeMedia } from './breakdown.ts'
import { burnSubtitles } from './edit.ts'
import { exportCues, renderOverlayFrames } from './smart-cut-overlay-frames.ts'
import { compositionSize } from '../web/smart-cut-overlay.js'
import { containBox, normalizeTimelineShape, rightNeighbour, transitionSpan, transitionWindow, type TimelineClip, type TimelineData } from '../web/smart-cut-shape.js'
const exec = promisify(execFile)
export type TimelineSource = { nodeId: string; name: string; path: string; duration: number; hasAudio: boolean; kind: 'video' | 'audio'; width?: number; height?: number }
export type EditorTimeline = TimelineData

/** 结构（smart-cut-shape.js）之外，再对着真素材查一遍：素材在不在、类型对不对、够不够长 */
export function validateEditorTimeline(value: unknown, sources: TimelineSource[], aspectRatio = '16:9'): EditorTimeline {
  const timeline = normalizeTimelineShape(value, {
    composition: compositionSize(aspectRatio), fonts: SMART_CUT_CONFIG.subtitleFonts,
    kindOf: id => sources.find(s => s.nodeId === id)?.kind,
  })
  if (!timeline.clips.length) throw Error('时间线需要 1 至 60 个片段')
  let processingSeconds = 0
  for (const clip of timeline.clips) {
    const source = sources.find(s => s.nodeId === clip.sourceNodeId)
    if (!source) throw Error('时间线引用的素材未连接或已删除')
    if (clip.type === 'video' && source.kind !== 'video') throw Error('轨道与素材类型不匹配')
    if (clip.sourceOffset + clip.duration * clip.speed > source.duration + .001) throw Error('片段时长、倍速、音量或轨道超出范围')
    processingSeconds += clip.duration
    if (processingSeconds > 900) throw Error('时间线素材总处理时长不能超过 900 秒')
    clip.sourceDuration = source.duration
    if (source.width && source.height) { clip.width = source.width; clip.height = source.height }
  }
  if (!timeline.clips.some(c => c.type === 'video')) throw Error('时间线至少需要一个视频片段')
  // 视频轨全隐藏不让导；只存不导照收
  if (!timeline.clips.some(c => c.type === 'video' && timeline.videoTrackHiddenPerTrack[c.zIndex] !== true)) throw Error('视频轨全隐藏，先显示一条')
  for (const clip of timeline.clips) if (clip.transitionIn) {
    const left = transitionWindow(timeline.clips, clip)?.left
    if (!left) throw Error('转场接点或时长无效，请重新设置')
    if (clip.transitionIn.duration > transitionSpan(clip.transitionIn.duration, left, clip) + .001) clip.transitionIn.duration = Math.round(transitionSpan(clip.transitionIn.duration, left, clip) * 1000) / 1000
  }
  return timeline
}

/**
 * 整片调色预设 → ffmpeg 滤镜（时间线上的 colorGrade，smart-cut-shape.js GRADE_PRESETS）。
 * 剪辑台预览用的是 CSS filter 的近似（smart-cut-timeline.js 的 GRADE_CSS），两边只求观感接近，不求逐像素一致。
 * 冷调不用「整画面盖一层半透明蓝」（暗部会被抬灰），走色彩平衡。
 */
export const GRADE_FILTERS: Record<string, string> = {
  cool: 'colorbalance=rs=-0.08:gs=-0.02:bs=0.12:rm=-0.06:gm=0:bm=0.08:rh=-0.04:bh=0.06,eq=saturation=0.92',
  warm: 'colorbalance=rs=0.10:gs=0.02:bs=-0.08:rm=0.06:bm=-0.06:rh=0.04:bh=-0.04,eq=saturation=1.05',
  bw: 'hue=s=0,eq=contrast=1.05',
  vintage: 'curves=preset=vintage,eq=saturation=0.85',
  vivid: 'eq=saturation=1.3:contrast=1.06',
  film: 'curves=preset=medium_contrast,colorbalance=rs=0.03:bs=-0.03,eq=saturation=0.9',
}

function tempo(rate: number) { const filters: string[] = []; while (rate > 2) { filters.push('atempo=2'); rate /= 2 } while (rate < .5) { filters.push('atempo=0.5'); rate /= .5 } filters.push('atempo=' + rate); return filters.join(',') }
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2)
const n = (v: number) => String(Math.round(v * 1e6) / 1e6)
const between = (a: number, b: number) => 'between(t\\,' + n(a) + '\\,' + n(b) + ')'

/** 片段在成片（W×H）上的可见块：源里裁哪一块（比例）、贴到哪、多大。完全出画返回 null。 */
export function visiblePlacement(clip: TimelineClip, source: TimelineSource, composition: { width: number; height: number }, W: number, H: number) {
  const W0 = composition.width, H0 = composition.height
  const { dx, dy, dw, dh } = containBox(source.width || clip.width || W0, source.height || clip.height || H0, W0, H0)
  const [[a, , tx], [, e, ty]] = clip.transform
  const fx = W / W0, fy = H / H0
  const L = (tx + dx * a) * fx, T = (ty + dy * e) * fy, BW = dw * a * fx, BH = dh * e * fy
  const x0 = Math.max(0, L), y0 = Math.max(0, T), x1 = Math.min(W, L + BW), y1 = Math.min(H, T + BH)
  if (x1 - x0 < 1 || y1 - y0 < 1) return null
  return { crop: { x: (x0 - L) / BW, y: (y0 - T) / BH, w: (x1 - x0) / BW, h: (y1 - y0) / BH }, x: Math.round(x0), y: Math.round(y0), w: even(x1 - x0), h: even(y1 - y0) }
}

export async function renderEditorTimeline(input: { sources: TimelineSource[]; timeline: unknown; aspectRatio: string; resolution: string; format?: string; output: string; workDir: string; signal?: AbortSignal; onNote?: (message: string) => void }) {
  const timeline = validateEditorTimeline(input.timeline, input.sources, input.aspectRatio)
  if (input.format && !['MP4', 'WEBM'].includes(input.format)) throw Error('导出格式无效')
  const edge = ({ '480P': 480, '720P': 720, '1080P': 1080 } as Record<string, number>)[input.resolution]
  if (!edge || !['21:9', '16:9', '9:16', '1:1', '4:3', '3:4'].includes(input.aspectRatio)) throw Error('导出比例或清晰度无效')
  const [a, b] = input.aspectRatio.split(':').map(Number) as [number, number], width = Math.round((a >= b ? edge * a / b : edge) / 2) * 2, height = Math.round((a >= b ? edge : edge * b / a) / 2) * 2
  const composition = compositionSize(input.aspectRatio)
  const clips = timeline.clips, total = Math.max(...clips.map(c => c.startTime + c.duration))
  const dir = join(input.workDir, 'timeline-' + randomUUID()); await mkdir(dir, { recursive: true })
  const renderPath = input.format === 'WEBM' ? join(dir, 'render.mp4') : input.output
  const args = ['-y', '-v', 'error', '-filter_complex_threads', '1', '-f', 'lavfi', '-i', 'color=c=black:s=' + width + 'x' + height + ':r=30:d=' + n(total), '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']
  const filters: string[] = []; let base = '0:v', index = 2; const audio = ['1:a']
  const flag = (list: boolean[], z: number) => list[z] === true
  const warnings: string[] = []
  /*
   * 跑一遍 ffmpeg，跑着的时候每 15 秒报一次「已进行 N 秒」——
   * 三分钟的片子导一遍要好几分钟，面板上一句话不动，人会以为卡住了去点停止（10-14 夜）。
   * 失败时只说退出码 / 被哪个信号停的和 stderr 末尾，不把几千字的命令行塞进报错（原来那句 6 KB，原因反而看不见）。
   */
  const run = async (label: string, args: string[]) => {
    const t0 = Date.now()
    input.onNote?.(label + '…')
    const tick = setInterval(() => input.onNote?.(label + '（已进行 ' + Math.round((Date.now() - t0) / 1000) + ' 秒）…'), 15_000)
    try { await exec('ffmpeg', args, { signal: input.signal, maxBuffer: 4 << 20 }) }
    catch (error) {
      if (input.signal?.aborted) throw error
      const e = error as { code?: number | string; signal?: string | null; stderr?: string }
      const tail = String(e.stderr ?? '').trim().split('\n').slice(-3).join(' / ').slice(-300)
      throw Error(label + '没跑完（' + (e.signal ? 'ffmpeg 被 ' + e.signal + ' 停掉，多半是内存或时间不够' : 'ffmpeg 退出码 ' + e.code) + '）' + (tail ? '：' + tail : ''))
    } finally { clearInterval(tick) }
  }
  try {
    let overlayList: string | null = null, fallbackCues: ReturnType<typeof exportCues> = []
    if (timeline.overlayHtmlInline) {
      try { overlayList = await renderOverlayFrames({ html: timeline.overlayHtmlInline, composition, output: { width, height }, total, dir, signal: input.signal, onNote: input.onNote }) }
      catch (error) {
        input.signal?.throwIfAborted()
        if (!/需要 chromium|没起来|连不上 chromium/.test(String((error as Error)?.message))) throw error
        // 没有浏览器可用时退回 ASS：位置只能压在底部、动画和逐词高亮画不出，但字不会丢
        fallbackCues = exportCues(timeline.overlayHtmlInline, composition, total)
        input.onNote?.('文字层渲染器不可用，改用简化字幕烧录（位置、动画、高亮会丢）')
      }
    }
    for (const c of [...clips].sort((x, y) => x.zIndex - y.zIndex || x.startTime - y.startTime)) {
      const source = input.sources.find(s => s.nodeId === c.sourceNodeId)!
      const incoming = c.type === 'video' ? transitionWindow(clips, c) : null
      const nextClip = c.type === 'video' ? rightNeighbour(clips, c) : undefined, outgoing = nextClip ? transitionWindow(clips, nextClip) : null
      // 交叉溶解要两段在窗口里同时有画面：前段往后延、后段往前延各 d/2，素材有余量用真帧，不够的冻结
      const wantPre = incoming?.type === 'fade' ? incoming.duration / 2 : 0, wantPost = outgoing?.type === 'fade' ? outgoing.duration / 2 : 0
      const pre = Math.min(wantPre, c.sourceOffset / c.speed), post = Math.max(0, Math.min(wantPost, (source.duration - c.sourceOffset - c.duration * c.speed) / c.speed))
      args.push('-threads', '1', '-ss', n(c.sourceOffset - pre * c.speed), '-t', n((pre + c.duration + post) * c.speed), '-i', source.path)
      if (c.type === 'video' && !flag(timeline.videoTrackHiddenPerTrack, c.zIndex)) {
        const place = visiblePlacement(c, source, composition, width, height)
        if (place) {
          const { crop } = place, full = crop.x < 1e-4 && crop.y < 1e-4 && crop.w > .9999 && crop.h > .9999
          let chain = '[' + index + ':v]setpts=(PTS-STARTPTS)/' + c.speed + ',fps=30'
          if (!full) chain += ",crop=w='iw*" + n(crop.w) + "':h='ih*" + n(crop.h) + "':x='iw*" + n(crop.x) + "':y='ih*" + n(crop.y) + "'"
          chain += ',scale=' + place.w + ':' + place.h + ',setsar=1,format=yuva420p'
          // 圆形遮罩：内切圆以外透明，边上留一像素过渡免得锯齿
          if (c.mask?.shape === 'circle') chain += ",geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='alpha(X,Y)*clip(min(W,H)/2-hypot(X-W/2,Y-H/2)+0.5,0,1)'"
          const freezeStart = wantPre - pre, freezeStop = wantPost - post
          if (freezeStart > 1e-4 || freezeStop > 1e-4) chain += ',tpad=' + [freezeStart > 1e-4 ? 'start_mode=clone:start_duration=' + n(freezeStart) : '', freezeStop > 1e-4 ? 'stop_mode=clone:stop_duration=' + n(freezeStop) : ''].filter(Boolean).join(':')
          if (incoming?.type === 'fade') chain += ',fade=t=in:st=0:d=' + n(incoming.duration) + ':alpha=1'
          const showStart = c.startTime - wantPre, showEnd = c.startTime + c.duration + wantPost
          filters.push(chain + ',setpts=PTS+' + n(showStart) + '/TB[v' + index + ']')
          filters.push('[' + base + '][v' + index + ']overlay=x=' + place.x + ':y=' + place.y + ':eof_action=pass:repeatlast=0:enable=' + between(showStart, showEnd) + '[o' + index + ']'); base = 'o' + index
          // 圆形描边：同一块地方另叠一圈纯色圆环，粗细按成片画布像素换算到导出尺寸
          const ring = c.mask?.shape === 'circle' && c.mask.borderWidth ? Math.max(1, c.mask.borderWidth * width / composition.width) : 0
          if (ring) {
            filters.push('color=c=' + (c.mask!.borderColor ?? '#FFFFFF') + ':s=' + place.w + 'x' + place.h + ':r=30:d=' + n(showEnd - showStart) + ",format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*clip(min(min(W,H)/2-hypot(X-W/2,Y-H/2),hypot(X-W/2,Y-H/2)-(min(W,H)/2-" + n(ring) + "))+0.5,0,1)',setpts=PTS+" + n(showStart) + '/TB[r' + index + ']')
            filters.push('[' + base + '][r' + index + ']overlay=x=' + place.x + ':y=' + place.y + ':eof_action=pass:repeatlast=0:enable=' + between(showStart, showEnd) + '[p' + index + ']'); base = 'p' + index
          }
        }
        if (incoming && incoming.type !== 'fade') {
          // 黑场/白场：在这一轨的接点上盖一层纯色，前半窗口渐显、后半渐隐
          const d = incoming.duration, color = incoming.type === 'fadewhite' ? 'white' : 'black'
          filters.push('color=c=' + color + ':s=' + width + 'x' + height + ':r=30:d=' + n(d) + ',format=yuva420p,fade=t=in:st=0:d=' + n(d / 2) + ':alpha=1,fade=t=out:st=' + n(d / 2) + ':d=' + n(d / 2) + ':alpha=1,setpts=PTS+' + n(incoming.start) + '/TB[t' + index + ']')
          filters.push('[' + base + '][t' + index + ']overlay=eof_action=pass:repeatlast=0:enable=' + between(incoming.start, incoming.end) + '[q' + index + ']'); base = 'q' + index
        }
      }
      const audible = c.type === 'video'
        ? source.hasAudio && !timeline.videoAudioMuted && !flag(timeline.videoAudioMutedPerTrack, c.zIndex) && !c.embedAudioMuted
        : source.hasAudio && !timeline.audioTrackMuted && !flag(timeline.audioTrackMutedPerTrack, c.zIndex) && !flag(timeline.audioTrackHiddenPerTrack, c.zIndex) && !c.embedAudioMuted
      if (audible) {
        const gain = Math.pow(10, c.decibel / 20) * (c.type === 'video' ? timeline.videoAudioVolume : timeline.audioTrackVolume)
        // 声音不跟着画面延：转场窗口里前段在接点前 d/2 渐出、后段在接点后 d/2 渐入（推断）
        const fadeIn = incoming ? Math.min(c.duration, incoming.duration / 2) : 0, fadeOut = outgoing ? Math.min(c.duration, outgoing.duration / 2) : 0
        const fades = (fadeIn ? ',afade=t=in:st=0:d=' + n(fadeIn) : '') + (fadeOut ? ',afade=t=out:st=' + n(c.duration - fadeOut) + ':d=' + n(fadeOut) : '')
        filters.push('[' + index + ':a]asetpts=PTS-STARTPTS,' + tempo(c.speed) + ',atrim=start=' + n(pre) + ':duration=' + n(c.duration) + ',asetpts=PTS-STARTPTS' + fades + ',volume=' + n(gain) + ',adelay=' + Math.round(c.startTime * 1000) + ':all=1[a' + index + ']'); audio.push('a' + index)
      }
      index++
    }
    // 调色排在文字层之前：标题、字幕保持原来的颜色，不跟着画面一起染
    if (timeline.colorGrade) {
      const g = GRADE_FILTERS[timeline.colorGrade.preset]!, s = timeline.colorGrade.strength / 100
      if (s >= 0.999) { filters.push('[' + base + ']format=yuv420p,' + g + '[graded]'); base = 'graded' }
      else if (s > 0.001) {
        filters.push('[' + base + ']format=yuv420p,split[g0][g1]', '[g1]' + g + '[g2]', '[g0][g2]blend=all_mode=normal:all_opacity=' + n(s) + '[graded]'); base = 'graded'
      }
    }
    /*
     * 有文字层就分两遍（先「粗剪」合画面和声音，再「包装」单独叠字，各一遍渲染）：
     * 原来一遍里同时混十几二十路声音、叠整片的文字帧，10-14 一支 190 秒的片子跑到 29 秒 ffmpeg 一句话不留就没了；
     * 去掉文字那一遍同样的声音照常导出。分开之后，叠字那遍没成也只丢字 —— 退回不带字的那一版，并照实说。
     * 首尾淡变挪到第二遍最后：字也要跟着淡。
     */
    const fi = timeline.fadeIn, fo = timeline.fadeOut
    const edgeFades = (fi ? ',fade=t=in:st=0:d=' + n(fi.duration) + ':color=' + fi.color : '') + (fo ? ',fade=t=out:st=' + n(Math.max(0, total - fo.duration)) + ':d=' + n(fo.duration) + ':color=' + fo.color : '')
    const twoPass = !!overlayList
    // 片头淡入 / 片尾淡出排在最后：连文字层一起淡，声音也跟着淡（分两遍时画面那一半到第二遍再做）
    if (edgeFades && !twoPass) { filters.push('[' + base + ']format=yuv420p' + edgeFades + '[edged]'); base = 'edged' }
    const soundFades = (fi ? ',afade=t=in:st=0:d=' + n(fi.duration) : '') + (fo ? ',afade=t=out:st=' + n(Math.max(0, total - fo.duration)) + ':d=' + n(fo.duration) : '')
    filters.push(audio.map(x => '[' + x + ']').join('') + 'amix=inputs=' + audio.length + ':duration=longest:normalize=0,atrim=duration=' + n(total) + soundFades + '[sound]')
    const roughPath = twoPass ? join(dir, 'rough.mp4') : renderPath
    // 第一遍要再编码一次，画质留余量（crf 18）
    args.push('-filter_complex', filters.join(';'), '-map', '[' + base + ']', '-map', '[sound]', '-t', n(total), '-c:v', 'libx264', '-preset', 'fast', '-crf', twoPass ? '18' : '20', '-threads', '2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', roughPath)
    await run((twoPass ? '粗剪：合成画面和声音' : '正在合成时间线') + '（成片约 ' + Math.round(total) + ' 秒）', args)
    if (twoPass) {
      try {
        await run('包装：叠字幕和文字', ['-y', '-v', 'error', '-filter_complex_threads', '1', '-i', roughPath, '-f', 'concat', '-safe', '0', '-i', overlayList!,
          '-filter_complex', '[1:v]fps=30,scale=' + width + ':' + height + ',setsar=1,format=yuva420p[txt];[0:v][txt]overlay=0:0:eof_action=pass:repeatlast=0' + (edgeFades ? ',format=yuv420p' + edgeFades : '') + '[v]',
          '-map', '[v]', '-map', '0:a', '-t', n(total), '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-threads', '2', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', renderPath])
      } catch (error) {
        if (input.signal?.aborted) throw error
        await rename(roughPath, renderPath)
        const why = error instanceof Error ? error.message : String(error)
        warnings.push('字幕和文字没叠上，成片是不带字的那一版' + (edgeFades ? '（首尾淡入淡出也只有声音）' : '') + '：' + why)
        input.onNote?.(warnings.at(-1)!)
      }
    }
    if (fallbackCues.length) {
      input.onNote?.('正在写入字幕…')
      const k = 1080 / composition.height
      const cues = fallbackCues.map(c => ({ start: c.start, end: Math.min(total, c.start + c.duration), text: c.text, style: {
        fontFamily: c.style.text.fontFamily, fontSize: Math.min(200, Math.max(8, c.style.text.fontSizePx * k)), color: c.style.text.color, fontWeight: c.style.text.fontWeight,
        outline: Math.min(20, c.style.text.stroke.widthPx * k), outlineColor: c.style.text.stroke.color, outlineOpacity: c.style.text.stroke.opacityPct, letterSpacing: Math.min(100, Math.max(-10, c.style.text.letterSpacingPx * k)),
      } }))
      const r = await burnSubtitles(renderPath, dir, cues, { fontSize: 48 }, input.signal); await rename(resolve(r.path), renderPath)
    }
    if (input.format === 'WEBM') await run('正在编码 WEBM', ['-y', '-v', 'error', '-i', renderPath, '-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-threads', '2', '-c:a', 'libopus', input.output])
    return { ...await probeMedia(input.output, input.signal), timeline, warnings }
  } finally { await rm(dir, { recursive: true, force: true }) }
}
