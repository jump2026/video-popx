/**
 * 智能剪辑导出：把叠加层（overlayHtmlInline：字幕卡 + 文字卡）交给无头 chromium 渲成透明 PNG，
 * 只在画面会变的时刻截图，拼成一条 ffconcat 清单，由主合成图当最上面一层叠上去。
 *
 * 为什么不用 ASS：叠加层就是一页 HTML（CSS 变量 + CSS 动画），剪辑台预览也是同一份 HTML 挂进
 * shadow DOM。拿浏览器渲，预览和成片是同一个排版引擎、同一份 CSS —— 入场动画、逐词高亮、背景模糊、
 * 描边这些 ASS 要么画不出、要么画得不一样。
 *
 * 截图时刻：0、每张卡的起止、逐词高亮的词边界（高亮是阶跃的，词和词之间画面不变），
 * 带入场/循环动画的文字卡在动画那一段逐帧截。全部对齐到 1/30 秒的网格，
 * 取「第一个 ≥ 边界的帧」，和 ffmpeg fps=30 取帧的口径一致。
 */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SMART_CUT_CONFIG } from '../domain/smart-cut-config.ts'
import { buildOverlay, motionWindows, parseOverlay, scaleCue, scaleFactor, splitWords, wordTimes, type OverlayCue } from '../web/smart-cut-overlay.js'
import { openPage } from './cdp.ts'
import { smartCutFont } from './smart-cut-fonts.ts'

const FPS = 30
const frameAt = (t: number) => Math.ceil(t * FPS - 1e-6)

/** 叠加层里真正会出现在成片上的卡片（隐藏的、整轨隐藏的、关了字幕时的字幕卡、空文字都不算） */
export function exportCues(html: string, composition: { width: number; height: number }, total: number): OverlayCue[] {
  const parsed = parseOverlay(html)
  const k = parsed.width === composition.width && parsed.height === composition.height ? 1 : scaleFactor(parsed, composition)
  return parsed.cues
    .filter(c => !c.hidden && !c.trackHidden && !(parsed.subtitlesHidden && c.role === 'caption') && c.text.trim() && c.start < total)
    .map(c => k === 1 ? c : scaleCue(c, k))
}

/** 要截图的帧号（1/30 秒网格），升序去重，都在 [0, 总帧数) 内 */
export function sampleFrames(cues: OverlayCue[], total: number): number[] {
  const last = Math.max(1, Math.round(total * FPS)), out = new Set([0])
  const add = (t: number) => { const f = frameAt(t); if (f >= 0 && f < last) out.add(f) }
  for (const c of cues) {
    add(c.start); add(c.start + c.duration)
    if (c.role === 'caption' && c.highlight?.enabled) for (const w of wordTimes(splitWords(c.text), c.start, c.duration)) add(w.start), add(w.start + w.duration)
    else for (const [a, b] of motionWindows(c)) for (let f = frameAt(a); f <= frameAt(b) && f < last; f++) out.add(Math.max(0, f))
  }
  return [...out].sort((a, b) => a - b)
}

/**
 * 渲染并返回 ffconcat 清单路径；没有要画的卡片时返回 null（主合成图就不叠这一层）。
 * 版面按 composition（短边 1080 的那套口径）排，像素按成片尺寸出（deviceScaleFactor）：
 * 先渲大图再让 ffmpeg 缩，未预乘的 RGBA 一缩，字边会吃进透明像素的黑，一圈暗边。
 */
export async function renderOverlayFrames(input: {
  html: string; composition: { width: number; height: number }; output?: { width: number; height: number }; total: number; dir: string
  signal?: AbortSignal; onNote?: (message: string) => void
}): Promise<string | null> {
  const { width, height } = input.composition
  const cues = exportCues(input.html, input.composition, input.total)
  if (!cues.length) return null
  const families = [...new Set(cues.map(c => c.style.text.fontFamily))]
  const faces: string[] = []
  for (const family of families) {
    if (!(SMART_CUT_CONFIG.subtitleFonts as readonly string[]).includes(family)) throw Error('字体「' + family + '」不在可用字体里')
    const file = await smartCutFont(family, input.signal)
    faces.push('@font-face{font-family:"' + family + '";src:url("' + pathToFileURL(file).href + '")}')
  }
  await mkdir(join(input.dir, 'overlay'), { recursive: true })
  const page = join(input.dir, 'overlay', 'overlay.html')
  await writeFile(page, buildOverlay(cues, { width, height, duration: input.total, extraHead: '<style>' + faces.join('\n') + '</style>\n' }))
  const frames = sampleFrames(cues, input.total), last = Math.max(1, Math.round(input.total * FPS))
  input.onNote?.('正在渲染文字层（' + cues.length + ' 条，' + frames.length + ' 帧）…')

  const chrome = await openPage({
    userDataDir: join(input.dir, 'overlay', 'chrome'), label: '导出文字层', signal: input.signal,
    args: ['--allow-file-access-from-files', '--hide-scrollbars', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  })
  try {
    const s = chrome.send
    const dsf = input.output ? Math.max(input.output.width / width, input.output.height / height) : 1
    await s('Page.enable')
    // 叠加层自带 CSP（default-src 'none'），挡不住 Runtime.evaluate，但各版本 chromium 口径不一，关掉省得猜
    await s('Page.setBypassCSP', { enabled: true })
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dsf, mobile: false })
    await s('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    await s('Page.navigate', { url: pathToFileURL(page).href })
    const evaluate = async (expression: string) => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw Error('文字层页面出错：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text))
      return r.result?.value
    }
    for (let i = 0; i < 100 && await evaluate('document.readyState') !== 'complete'; i++) await new Promise(r => setTimeout(r, 100))
    // 字体没加载上时浏览器会悄悄换成后备字体，成片看着「能用」但字不对 —— 这里要让它响
    const failed: string[] = await evaluate('(async () => { const fams = ' + JSON.stringify(families) + '; await Promise.allSettled(fams.map(f => document.fonts.load("32px \\"" + f + "\\"", "字A"))); await document.fonts.ready; return [...document.fonts].filter(f => f.status !== "loaded").map(f => f.family) })()')
    if (failed.length) throw Error('文字层字体加载失败：' + failed.join('、'))
    await evaluate('window.__seek = t => { for (const el of document.querySelectorAll(".hf-cue")) { const a = +el.dataset.start, d = +el.dataset.duration; el.style.opacity = t + 1e-6 >= a && t + 1e-6 < a + d ? "1" : "0" } for (const an of document.getAnimations()) { an.pause(); an.currentTime = t * 1000 } void document.body.offsetHeight; return true }')

    const list = ['ffconcat version 1.0'], shots: { file: string; frame: number }[] = []
    let previous = ''
    for (const [i, frame] of frames.entries()) {
      input.signal?.throwIfAborted()
      await evaluate('__seek(' + frame / FPS + ')')
      const { data } = await s('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: false, fromSurface: true })
      const hash = createHash('sha1').update(data).digest('hex')
      if (hash === previous) continue
      previous = hash
      const file = 'f' + String(shots.length).padStart(5, '0') + '.png'
      await writeFile(join(input.dir, 'overlay', file), Buffer.from(data, 'base64'))
      shots.push({ file, frame })
      if (i && i % 300 === 0) input.onNote?.('正在渲染文字层 ' + i + '/' + frames.length + ' 帧…')
    }
    for (const [i, shot] of shots.entries()) list.push('file ' + shot.file, 'duration ' + (((shots[i + 1]?.frame ?? last) - shot.frame) / FPS).toFixed(6))
    // concat 分离器不认最后一条的 duration，除非把最后一个文件再写一遍
    list.push('file ' + shots.at(-1)!.file)
    const listPath = join(input.dir, 'overlay', 'frames.ffconcat')
    await writeFile(listPath, list.join('\n') + '\n')
    return listPath
  } finally {
    chrome.close()
  }
}
