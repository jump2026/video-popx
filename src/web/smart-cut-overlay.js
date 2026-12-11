/*
 * 智能剪辑的叠加层：字幕和文字共用一份 HTML（clipTimelineData.overlayHtmlInline），剪辑台预览和服务端导出都读这一个模块。
 * 字体别名解析到我们随包的字体，因为导出要把字体嵌进去。
 * 解析只认本模块生成的结构（外加手写时常见的几种宽松写法），存盘前一律重新生成，原始 HTML 不会进任何渲染面。
 */
export const OVERLAY_NS = 'timeline-overlay'
export const FORMAT = 'popx-overlay/1'
export const LIMITS = Object.freeze({ inlineBytes: 524288, hardBytes: 2097152, captionTracks: 4, textTracks: 8, captionDuration: 2, textDuration: 3, cues: 300, textLength: 2000 })
export const RANGES = Object.freeze({ xPct: { min: 0, max: 100, step: .1 }, yPct: { min: 0, max: 100, step: .1 }, maxWidthPct: { min: 8, max: 100, step: 1 }, scalePct: { min: 10, max: 400, step: 1 }, fontWeight: { min: 100, max: 900, step: 100 }, fontSizePx: { min: 8, max: 400, step: 1 }, letterSpacingPx: { min: -20, max: 100, step: 1 }, lineHeight: { min: .5, max: 5, step: .1 }, strokeSizePx: { min: 0, max: 20, step: 1 }, backgroundOpacityPct: { min: 0, max: 100, step: 1 }, cornerRadiusPx: { min: 0, max: 200, step: 1 }, backgroundBlurPx: { min: 0, max: 100, step: 1 } })
export const ANIMATIONS = Object.freeze([['none', '无动画'], ['fade', '淡入'], ['spring-up', '弹起'], ['blur-in', '虚化浮现'], ['zoom-in', '放大进入'], ['slide-left', '向左滑入'], ['slide-right', '向右滑入'], ['wipe-in', '擦除显现'], ['pulse', '脉冲'], ['wave', '波浪']])
export const FONT_WEIGHTS = Object.freeze([[100, 'Thin'], [200, 'ExtraLight'], [300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'SemiBold'], [700, 'Bold'], [800, 'ExtraBold'], [900, 'Black']])
export const DEFAULT_TEXT = Object.freeze({ caption: '默认文本', text: '输入文本' })
const MOTION_TYPES = ['fade', 'fade-in', 'fade-out', 'spring-up', 'blur-in', 'zoom-in', 'slide-left', 'slide-right', 'wipe-in', 'pulse', 'wave']
const MOTION_DURATION = { fade: 300, 'fade-in': 300, 'fade-out': 300, 'blur-in': 300, 'spring-up': 550, 'zoom-in': 600, 'wipe-in': 600, wave: 600, 'slide-left': 500, 'slide-right': 500, pulse: 450 }
const FONT_ALIAS = { 'system-sans': 'Source Han Sans CN', 'source-han-sans': 'Source Han Sans CN', serif: 'Noto Serif SC', monospace: 'Noto Sans SC' }
const FORBIDDEN = /<\s*(script|iframe|object|embed|base|form|link)\b/i

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const round2 = v => Math.round(v * 100) / 100
const round3 = v => Math.round(v * 1000) / 1000
const num = (v, d) => typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : d
const fit = (v, d, key) => { const r = RANGES[key]; return round2(clamp(num(v, d), r.min, r.max)) }
const pct = (v, d = 100) => round2(clamp(num(v, d), 0, 100))
export const timeText = v => (Math.round(1000 * Math.max(0, v)) / 1000).toFixed(3)
export const escapeHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const unescapeHtml = v => String(v).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e) => { const k = e.toLowerCase(); return k === 'amp' ? '&' : k === 'lt' ? '<' : k === 'gt' ? '>' : k === 'quot' ? '"' : k === 'apos' ? "'" : k === 'nbsp' ? ' ' : String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)) })

/* ---------- sha256：同步、两端同一份，卡片 id 用它的前 6 位 ---------- */
const PRIMES = []; for (let n = 2; PRIMES.length < 64; n++) if (PRIMES.every(p => n % p)) PRIMES.push(n)
const frac = x => (x - Math.floor(x)) * 0x100000000 >>> 0
const K = PRIMES.map(p => frac(Math.cbrt(p))), H0 = PRIMES.slice(0, 8).map(p => frac(Math.sqrt(p)))
const ror = (x, n) => x >>> n | x << 32 - n
export function sha256(text) {
  const bytes = new TextEncoder().encode(String(text)), len = bytes.length, words = new Uint32Array(((len + 9 + 63) >> 6) << 4)
  for (let i = 0; i < len; i++) words[i >> 2] |= bytes[i] << 24 - (i & 3) * 8
  words[len >> 2] |= 0x80 << 24 - (len & 3) * 8
  words[words.length - 1] = len * 8; words[words.length - 2] = Math.floor(len / 0x20000000)
  const h = H0.slice(), w = new Uint32Array(64)
  for (let j = 0; j < words.length; j += 16) {
    for (let i = 0; i < 16; i++) w[i] = words[j + i]
    for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = w[i - 16] + (ror(a, 7) ^ ror(a, 18) ^ a >>> 3) + w[i - 7] + (ror(b, 17) ^ ror(b, 19) ^ b >>> 10) }
    let [a, b, c, d, e, f, g, k] = h
    for (let i = 0; i < 64; i++) {
      const t1 = k + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i] | 0, t2 = (ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + (a & b ^ a & c ^ b & c) | 0
      k = g; g = f; f = e; e = d + t1 | 0; d = c; c = b; b = a; a = t1 + t2 | 0
    }
    for (const [i, v] of [a, b, c, d, e, f, g, k].entries()) h[i] = h[i] + v | 0
  }
  return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('')
}
export const cueId = (text, start, duration, ns = OVERLAY_NS) => 'c-' + sha256(ns.trim() + '|' + String(text).trim() + '|' + Math.round(start * 1000) + '|' + Math.round(duration * 1000)).slice(0, 6)

/* ---------- 颜色：存成 #RRGGBB + 不透明度百分比，出 CSS 时才合成 rgba ---------- */
export function parseColor(value) {
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'transparent') return { hex: '#000000', opacityPct: 0 }
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s)
  if (m) {
    let h = m[1]; if (h.length <= 4) h = [...h].map(c => c + c).join('')
    return { hex: '#' + h.slice(0, 6).toUpperCase(), opacityPct: h.length === 8 ? round2(parseInt(h.slice(6), 16) / 2.55) : 100 }
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s)
  if (!m) return null
  const hex = '#' + [m[1], m[2], m[3]].map(v => clamp(Math.round(+v), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase()
  const a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]
  return { hex, opacityPct: round2(clamp(a, 0, 1) * 100) }
}
export function cssColor(hex, opacityPct) {
  if (opacityPct == null || opacityPct >= 100) return hex
  const n = parseInt(hex.slice(1), 16)
  return 'rgba(' + (n >> 16 & 255) + ', ' + (n >> 8 & 255) + ', ' + (n & 255) + ', ' + round2(Math.max(0, opacityPct) / 100) + ')'
}
const color = (v, d) => parseColor(v)?.hex ?? d

/* ---------- 画幅：叠加层画布取输出比例在 1080 那条边上的尺寸，样式里的 px 都按它算 ---------- */
export function compositionSize(aspectRatio = '16:9') {
  const [a, b] = String(aspectRatio).split(':').map(Number)
  if (!(a > 0 && b > 0)) return { width: 1920, height: 1080 }
  return a >= b ? { width: Math.round(1080 * a / b / 2) * 2, height: 1080 } : { width: 1080, height: Math.round(1080 * b / a / 2) * 2 }
}
export const defaultFontSize = height => Math.max(12, Math.round(height * 56 / 1080))
export function defaultStyle(height = 1080) {
  return {
    layout: { xPct: 50, yPct: 88, maxWidthPct: 86, scalePct: 100 },
    text: { fontFamily: 'Source Han Sans CN', fontSizePx: defaultFontSize(height), fontWeight: 600, fontStyle: 'normal', color: '#FFFFFF', opacityPct: 100, textAlign: 'center', letterSpacingPx: 0, lineHeight: 1.4, stroke: { color: '#FFFFFF', widthPx: 0, opacityPct: 100 }, shadow: { color: '#000000', offsetXPx: 0, offsetYPx: 2, blurPx: 10, opacityPct: 90 } },
    // 内边距 16/8 是推断：面板上没有这两格，只在预设里出现
    background: { enabled: false, color: '#000000', opacityPct: 0, paddingXPx: 16, paddingYPx: 8, radiusPx: 0, blurPx: 0 },
  }
}
export const defaultHighlight = () => ({ enabled: false, textColor: '#FFFFFF', textOpacityPct: 100, backgroundColor: '#000000', backgroundOpacityPct: 100 })
export const defaultAnimation = () => ({ type: 'none', durationMs: 600, delayMs: 0, iterations: 1, amplitudePx: 8 })
const fontFamily = v => { const s = String(v ?? '').trim().replace(/^["']|["']$/g, '').replace(/^SC /, ''); return FONT_ALIAS[s] || (/^[\p{L}\p{N} ._+&'-]{1,80}$/u.test(s) ? s : 'Source Han Sans CN') }
const motionType = v => { const s = v === 'wave-left-to-right' ? 'wave' : String(v ?? 'none'); return MOTION_TYPES.includes(s) ? s : 'none' }

function normalizeStyle(raw, height) {
  const d = defaultStyle(height), s = raw && typeof raw === 'object' ? raw : {}
  const l = s.layout || {}, t = s.text || {}, st = t.stroke || {}, sh = t.shadow || {}, b = s.background || {}
  const bgOpacity = pct(b.opacityPct, d.background.opacityPct)
  return {
    layout: { xPct: fit(l.xPct, 50, 'xPct'), yPct: fit(l.yPct, 88, 'yPct'), maxWidthPct: fit(l.maxWidthPct, 86, 'maxWidthPct'), scalePct: fit(l.scalePct, 100, 'scalePct') },
    text: {
      fontFamily: fontFamily(t.fontFamily ?? d.text.fontFamily), fontSizePx: fit(t.fontSizePx, d.text.fontSizePx, 'fontSizePx'),
      fontWeight: Math.round(fit(t.fontWeight, 600, 'fontWeight') / 100) * 100, fontStyle: t.fontStyle === 'italic' ? 'italic' : 'normal',
      color: color(t.color, '#FFFFFF'), opacityPct: pct(t.opacityPct), textAlign: ['left', 'right'].includes(t.textAlign) ? t.textAlign : 'center',
      letterSpacingPx: fit(t.letterSpacingPx, 0, 'letterSpacingPx'), lineHeight: fit(t.lineHeight, 1.4, 'lineHeight'),
      stroke: { color: color(st.color, '#FFFFFF'), widthPx: fit(st.widthPx, 0, 'strokeSizePx'), opacityPct: pct(st.opacityPct) },
      shadow: { color: color(sh.color, '#000000'), offsetXPx: round2(clamp(num(sh.offsetXPx, 0), -100, 100)), offsetYPx: round2(clamp(num(sh.offsetYPx, 2), -100, 100)), blurPx: round2(clamp(num(sh.blurPx, 10), 0, 100)), opacityPct: pct(sh.opacityPct, 90) },
    },
    background: { enabled: typeof b.enabled === 'boolean' ? b.enabled : bgOpacity > 0, color: color(b.color, '#000000'), opacityPct: bgOpacity, paddingXPx: round2(clamp(num(b.paddingXPx, 16), 0, 200)), paddingYPx: round2(clamp(num(b.paddingYPx, 8), 0, 200)), radiusPx: fit(b.radiusPx, 0, 'cornerRadiusPx'), blurPx: fit(b.blurPx, 0, 'backgroundBlurPx') },
  }
}
function normalizeAnimation(raw) {
  const a = raw && typeof raw === 'object' ? raw : {}, type = motionType(a.type)
  return { type, durationMs: Math.round(clamp(num(a.durationMs, MOTION_DURATION[type] ?? 600), 100, 10000)), delayMs: Math.round(clamp(num(a.delayMs, 0), 0, 10000)), iterations: Math.round(clamp(num(a.iterations, 1), 1, 100)), amplitudePx: round2(clamp(num(a.amplitudePx, 8), 0, 80)) }
}
function normalizeHighlight(raw) {
  const h = raw && typeof raw === 'object' ? raw : {}
  return { enabled: h.enabled === true, textColor: color(h.textColor, '#FFFFFF'), textOpacityPct: pct(h.textOpacityPct), backgroundColor: color(h.backgroundColor, '#000000'), backgroundOpacityPct: pct(h.backgroundOpacityPct) }
}
export const snapStart = t => Math.floor(30 * Math.max(0, t)) / 30
export function normalizeCue(raw, height = 1080) {
  const c = raw && typeof raw === 'object' ? raw : {}, role = c.role === 'text' ? 'text' : 'caption'
  const start = round3(Math.max(0, num(c.start, 0))), duration = round3(Math.max(.04, num(c.duration, role === 'text' ? LIMITS.textDuration : LIMITS.captionDuration)))
  const text = String(c.text ?? '').slice(0, LIMITS.textLength)
  const cue = { id: typeof c.id === 'string' && /^[\w-]{1,64}$/.test(c.id) ? c.id : cueId(text, start, duration), role, track: Math.round(clamp(num(c.track, 0), 0, (role === 'text' ? LIMITS.textTracks : LIMITS.captionTracks) - 1)), start, duration, text, style: normalizeStyle(c.style, height) }
  if (typeof c.presetId === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(c.presetId)) cue.presetId = c.presetId
  if (role === 'caption') cue.highlight = normalizeHighlight(c.highlight)
  else cue.animation = normalizeAnimation(c.animation)
  if (c.hidden === true) cue.hidden = true
  if (c.trackHidden === true) cue.trackHidden = true
  return cue
}
export function newCue(role, time, height = 1080, track = 0) {
  const start = snapStart(time), duration = role === 'text' ? LIMITS.textDuration : LIMITS.captionDuration, text = DEFAULT_TEXT[role === 'text' ? 'text' : 'caption']
  return normalizeCue({ role, track, start, duration, text, id: cueId(text + '|' + Date.now() + Math.random(), start, duration) }, height)
}
/** 画布尺寸变了（换比例）时，样式里的像素量跟着缩：k 取宽高两个比值的平均。 */
export function scaleCue(cue, k) {
  const c = structuredClone(cue), t = c.style.text, b = c.style.background, s = v => round2(v * k)
  t.fontSizePx = clamp(s(t.fontSizePx), 8, 400); t.letterSpacingPx = clamp(s(t.letterSpacingPx), -20, 100); t.stroke.widthPx = clamp(s(t.stroke.widthPx), 0, 20)
  t.shadow.offsetXPx = s(t.shadow.offsetXPx); t.shadow.offsetYPx = s(t.shadow.offsetYPx); t.shadow.blurPx = s(t.shadow.blurPx)
  b.paddingXPx = s(b.paddingXPx); b.paddingYPx = s(b.paddingYPx); b.radiusPx = clamp(s(b.radiusPx), 0, 200); b.blurPx = clamp(s(b.blurPx), 0, 100)
  if (c.animation) c.animation.amplitudePx = clamp(s(c.animation.amplitudePx), 0, 80)
  return c
}
export const scaleFactor = (from, to) => ((to.width / from.width) + (to.height / from.height)) / 2

/* ---------- 逐词：CJK 按字、其余按词，分隔符挂在前一个词后面 ---------- */
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu
export function splitWords(text) {
  const out = []; let last = 0, lead = ''
  for (const m of String(text).matchAll(WORD)) {
    const sep = text.slice(last, m.index)
    if (out.length) out[out.length - 1] += sep; else lead = sep
    out.push((out.length ? '' : lead) + m[0]); last = m.index + m[0].length
  }
  if (!out.length) return text ? [text] : []
  out[out.length - 1] += text.slice(last)
  return out
}
export function wordTimes(tokens, start, duration) {
  const n = tokens.length
  return tokens.map((token, i) => { const s = round3(start + duration * i / n); return { token, start: s, duration: round3(round3(start + duration * (i + 1) / n) - s) } })
}

/* ---------- 生成 ---------- */
// 我们自己的属性都叫 data-ov-*、CSS 变量都叫 --ov-*；卡片外壳（class、data-start / data-duration / data-role …）是 hyperframes 的通用写法
const decl = map => Object.entries(map).map(([k, v]) => k + ': ' + v).join('; ')
const rule = (selector, map) => selector + ' { ' + decl(map) + '; }'
const attrText = map => Object.entries(map).map(([k, v]) => v === '' ? k : k + '="' + escapeHtml(v) + '"').join(' ')
const tag = (name, attrs, inner) => '<' + name + ' ' + attrText(attrs) + '>' + inner + '</' + name + '>'
const cueZ = cue => (cue.role === 'text' ? 200 : 100) - cue.track
const familyCss = (family, font) => font ? font(family) : '"' + family + '", "Noto Sans SC", sans-serif'
/** 卡片外层的 style：层级 + 版面 / 字形变量（.hf-cue / .hf-text 两条规则读它们） */
export function cueVars(cue, font) {
  const { layout: l, text: t } = cue.style, sh = t.shadow
  return {
    'z-index': cueZ(cue),
    '--ov-x': l.xPct + '%', '--ov-y': l.yPct + '%', '--ov-w': l.maxWidthPct + '%', '--ov-scale': round3(l.scalePct / 100),
    '--ov-font': familyCss(t.fontFamily, font), '--ov-size': t.fontSizePx + 'px', '--ov-weight': t.fontWeight, '--ov-leading': t.lineHeight,
    '--ov-ink': cssColor(t.color, t.opacityPct), '--ov-tracking': t.letterSpacingPx + 'px',
    '--ov-shadow': [sh.offsetXPx + 'px', sh.offsetYPx + 'px', sh.blurPx + 'px', cssColor(sh.color, sh.opacityPct)].join(' '),
    '--ov-stroke-w': t.stroke.widthPx + 'px', '--ov-stroke': cssColor(t.stroke.color, t.stroke.opacityPct),
  }
}
export const backgroundOn = cue => cue.style.background.enabled && cue.style.background.opacityPct > 0
/** 文字那一层的 style：背景块 + 动画 / 高亮变量 */
function textStyle(cue) {
  const t = cue.style.text, b = cue.style.background, on = backgroundOn(cue), a = cue.animation, h = cue.highlight
  const s = {
    'font-style': t.fontStyle, 'text-align': t.textAlign, 'background-color': on ? cssColor(b.color, b.opacityPct) : 'transparent',
    padding: on ? b.paddingYPx + 'px ' + b.paddingXPx + 'px' : '0px', 'border-radius': b.radiusPx + 'px', 'backdrop-filter': b.blurPx > 0 ? 'blur(' + b.blurPx + 'px)' : 'none',
  }
  if (a && a.type !== 'none') Object.assign(s, { '--ov-dur': a.durationMs + 'ms', '--ov-delay': a.delayMs + 'ms', '--ov-loops': a.iterations, '--ov-amp': a.amplitudePx + 'px', '--ov-at': timeText(cue.start) + 's' })
  if (h?.enabled) Object.assign(s, { '--ov-hl': cssColor(h.textColor, h.textOpacityPct), '--ov-hl-bg': cssColor(h.backgroundColor, h.backgroundOpacityPct) })
  return s
}
const wordSpan = w => tag('span', { 'data-word-start': timeText(w.start), 'data-word-duration': timeText(w.duration), 'data-ov-word': '', style: '--ov-word-at: ' + timeText(w.start) + 's; --ov-word-len: ' + timeText(Math.max(.001, w.duration)) + 's' }, escapeHtml(w.token))
export function cueHtml(cue, font) {
  const words = cue.role === 'caption' && cue.highlight?.enabled, a = cue.animation, motion = a && a.type !== 'none' ? a.type : ''
  const box = { class: 'clip hf-cue', 'data-ov-cue': cue.id, 'data-role': cue.role, 'data-track-index': cue.track, 'data-z': cueZ(cue), 'data-start': timeText(cue.start), 'data-duration': timeText(cue.duration), 'data-text-mode': words ? 'words' : 'plain' }
  if (cue.presetId) box['data-ov-preset'] = cue.presetId
  if (words) box['data-ov-karaoke'] = ''
  if (motion) Object.assign(box, { 'data-anim': motion, 'data-anim-duration': timeText(a.durationMs / 1000) })
  if (cue.hidden) box['data-ov-hidden'] = 'true'
  if (cue.trackHidden) box['data-ov-track-hidden'] = 'true'
  box.style = decl(cueVars(cue, font))
  const line = { class: 'hf-text', ...(motion ? { 'data-ov-motion': motion } : {}), style: decl(textStyle(cue)) }
  const body = words ? wordTimes(splitWords(cue.text), cue.start, cue.duration).map(wordSpan).join('') : escapeHtml(cue.text)
  return tag('div', box, '\n      ' + tag('span', line, body) + '\n    ')
}

/*
 * 文字卡动画：名字 → [曲线, 关键帧（进度 % → 声明）]。时长、位移、缩放、曲线是量出来的数；
 * 位移和缩放写成独立的 translate / scale 属性（文字那一层没有别的变换，和写进 transform 是同一个矩阵）。
 * 起点 = 卡片起点 + 延迟，两头都保持（both），所以入场前停在第一帧、结束后停在最后一帧。
 */
const SPRING = 'cubic-bezier(.18,.89,.32,1.28)'
const MOTIONS = {
  fade: ['ease-out', [['0', 'opacity: 0'], ['100', 'opacity: 1']]],
  'fade-out': ['ease-in', [['0', 'opacity: 1'], ['100', 'opacity: 0']]],
  'spring-up': [SPRING, [['0', 'opacity: 0; translate: 0 28px'], ['100', 'opacity: 1; translate: 0 0']]],
  'blur-in': ['ease-out', [['0', 'opacity: 0; filter: blur(14px); scale: 1.06'], ['100', 'opacity: 1; filter: blur(0); scale: 1']]],
  'zoom-in': ['ease-out', [['0', 'opacity: 0; scale: 1.12'], ['100', 'opacity: 1; scale: 1']]],
  'slide-left': ['ease-out', [['0', 'opacity: 0; translate: 64px 0'], ['100', 'opacity: 1; translate: 0 0']]],
  'slide-right': ['ease-out', [['0', 'opacity: 0; translate: -64px 0'], ['100', 'opacity: 1; translate: 0 0']]],
  'wipe-in': ['ease-in-out', [['0', 'clip-path: inset(0 100% 0 0)'], ['100', 'clip-path: inset(0)']]],
  pulse: [SPRING, [['0', 'opacity: 0; scale: .92'], ['70', 'opacity: 1; scale: 1.06'], ['100', 'opacity: 1; scale: 1']]],
  wave: ['ease-in-out', [['0, 100', 'translate: 0 0'], ['50', 'translate: 0 calc(var(--ov-amp) * -1)']]],
}
const MOTION_ALIAS = { 'fade-in': 'fade' }
const keyframes = (name, steps) => '@keyframes ' + name + ' { ' + steps.map(([at, body]) => at.split(', ').map(p => p + '%').join(', ') + ' { ' + body + '; }').join(' ') + ' }'
const MOTION_CSS = [
  ...Object.entries(MOTIONS).map(([name, [, steps]]) => keyframes('ov-' + name, steps)),
  rule('[data-ov-motion]', { display: 'inline-block' }),
  ...MOTION_TYPES.map(type => {
    const key = MOTION_ALIAS[type] || type
    return rule('[data-ov-motion="' + type + '"]', { animation: 'ov-' + key + ' var(--ov-dur) ' + MOTIONS[key][0] + ' calc(var(--ov-at, 0s) + var(--ov-delay, 0s)) var(--ov-loops, 1) both' })
  }),
].join('\n')
// 逐词高亮：到词的起点字色一步切到高亮色并保持；词的那一段时间里铺高亮底色，过了就撤
const KARAOKE_CSS = [
  keyframes('ov-word-ink', [['100', 'color: var(--ov-hl, #FFFFFF)']]),
  keyframes('ov-word-bg', [['0, 100', 'background-color: var(--ov-hl-bg, #000000)']]),
  rule('[data-ov-karaoke] [data-ov-word]', { display: 'inline-block', animation: 'ov-word-ink 1ms steps(1, end) var(--ov-word-at) forwards, ov-word-bg var(--ov-word-len) linear var(--ov-word-at)' }),
].join('\n')
export function overlayCss(width, height) {
  const size = { width: width + 'px', height: height + 'px' }
  return [
    rule('html, body', { margin: 0, padding: 0, ...size, overflow: 'hidden', background: 'transparent', 'color-scheme': 'dark' }),
    rule('#root', { position: 'relative', ...size, background: 'transparent' }),
    rule('.hf-cue', { position: 'absolute', left: 'var(--ov-x, 50%)', top: 'var(--ov-y, 88%)', width: 'var(--ov-w, 86%)', transform: 'translate(-50%, -50%) scale(var(--ov-scale, 1))', display: 'flex', 'justify-content': 'center', 'align-items': 'center', opacity: 0 }),
    rule('.hf-text', {
      'font-family': 'var(--ov-font, "Source Han Sans CN", "Noto Sans SC", sans-serif)', 'font-size': 'var(--ov-size, ' + defaultFontSize(height) + 'px)', 'font-weight': 'var(--ov-weight, 600)',
      'line-height': 'var(--ov-leading, 1.4)', color: 'var(--ov-ink, #FFFFFF)', 'letter-spacing': 'var(--ov-tracking, 0px)', 'text-shadow': 'var(--ov-shadow, 0 2px 10px rgba(0, 0, 0, 0.9))',
      '-webkit-text-stroke': 'var(--ov-stroke-w, 0px) var(--ov-stroke, transparent)', 'white-space': 'pre-wrap', 'text-align': 'center',
    }),
    MOTION_CSS, KARAOKE_CSS,
  ].join('\n')
}
const byOrder = (a, b) => a.start - b.start || cueZ(b) - cueZ(a)
export function buildOverlay(cues, { width, height, duration, subtitlesHidden = false, extraHead = '' }) {
  const root = { id: 'root', 'data-ov-format': FORMAT, 'data-composition-id': OVERLAY_NS, 'data-time-base': 'timeline', 'data-start': '0.000', 'data-width': width, 'data-height': height, 'data-duration': timeText(duration) }
  if (subtitlesHidden) root['data-ov-subs-hidden'] = 'true'
  const cards = [...cues].sort(byOrder).map(c => '    ' + cueHtml(c) + '\n').join('')
  return '<!DOCTYPE html>\n<html lang="zh">\n<head>\n<meta charset="utf-8">\n'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; font-src file: data: blob:; img-src data: blob:">\n'
    + '<style>\n' + overlayCss(width, height) + '\n</style>\n' + extraHead + '</head>\n<body>\n'
    + '  ' + tag('div', root, '\n' + cards + '  ') + '\n</body>\n</html>\n'
}

/* ---------- 解析 ---------- */
const ATTR = /([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
function attributes(src) { const out = {}; for (const m of src.matchAll(ATTR)) out[m[1].toLowerCase()] = unescapeHtml(m[2] ?? m[3] ?? m[4] ?? ''); return out }
function declarations(style) {
  const out = {}; let depth = 0, quote = '', buf = ''
  const flush = () => { const i = buf.indexOf(':'); if (i > 0) out[buf.slice(0, i).trim().toLowerCase()] = buf.slice(i + 1).trim(); buf = '' }
  for (const ch of String(style ?? '')) {
    if (quote) { if (ch === quote) quote = ''; buf += ch; continue }
    if (ch === '"' || ch === "'") quote = ch; else if (ch === '(') depth++; else if (ch === ')') depth = Math.max(0, depth - 1)
    if (ch === ';' && !depth) flush(); else buf += ch
  }
  flush(); return out
}
/*
 * 2026-10-07 以前存下的叠加层（库里的老时间线）属性名和变量名是另一套，属于存盘字段，只读不写。
 * 读的时候先把旧名折成新名再按新名取值；新旧同时出现以新名为准。下面三组是「旧名后缀:新名后缀」。
 */
const OLD_NAMES = Object.fromEntries([
  ['data-popx-', 'data-ov-', 'cue-id:cue text-preset-id:preset word-highlight:karaoke hidden:hidden track-hidden:track-hidden subtitles-hidden:subs-hidden'],
  ['--popxsubtitle', '--ov-', 'x:x y:y width:w scale:scale fontfamily:font fontsize:size fontweight:weight lineheight:leading color:ink letterspacing:tracking textshadow:shadow strokewidth:stroke-w strokecolor:stroke'],
  ['--popx-text-', '--ov-', 'motion-duration:dur motion-delay:delay motion-iterations:loops motion-amplitude:amp highlight-color:hl highlight-background-color:hl-bg'],
].flatMap(([from, to, pairs]) => pairs.split(' ').map(p => { const [o, n] = p.split(':'); return [from + o, to + n] })))
const current = map => Object.assign(Object.fromEntries(Object.entries(map).flatMap(([k, v]) => OLD_NAMES[k] ? [[OLD_NAMES[k], v]] : [])), map)
const px = v => v == null ? undefined : parseFloat(v)
const firstFamily = v => v == null ? undefined : (/^\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/.exec(v) || []).slice(1).find(Boolean)?.trim()
function splitShadow(v) {
  if (!v || v === 'none') return undefined
  const m = /^\s*(-?[\d.]+)px\s+(-?[\d.]+)px(?:\s+([\d.]+)px)?\s+(.+)$/.exec(v); if (!m) return undefined
  const c = parseColor(m[4]); return { offsetXPx: +m[1], offsetYPx: +m[2], blurPx: +(m[3] ?? 0), color: c?.hex, opacityPct: c?.opacityPct }
}
/** 解析成卡片模型。不认识的写法取默认值，不会原样透传。 */
export function parseOverlay(html) {
  const s = String(html ?? ''), rootTag = /<div\b([^>]*\bid\s*=\s*["']root["'][^>]*)>/i.exec(s), root = rootTag ? current(attributes(rootTag[1])) : {}
  const width = Math.round(num(root['data-width'], 1920)), height = Math.round(num(root['data-height'], 1080))
  const cues = [], seen = new Map()
  for (const m of s.matchAll(/<div\b([^>]*\bclass\s*=\s*["'][^"']*\bhf-cue\b[^"']*["'][^>]*)>([\s\S]*?)<\/div>/gi)) {
    const a = current(attributes(m[1])), v = current(declarations(a.style)), inner = m[2]
    const open = /<span\b([^>]*)>/i.exec(inner), closeAt = inner.lastIndexOf('</span>')
    const spanAttrs = open ? attributes(open[1]) : {}, sv = current(declarations(spanAttrs.style))
    const content = open && closeAt > open.index ? inner.slice(open.index + open[0].length, closeAt) : inner
    const text = unescapeHtml(content.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).trim()
    const role = a['data-role'] === 'text' ? 'text' : 'caption'
    const textColor = parseColor(v['--ov-ink'] ?? sv.color), strokeColor = parseColor(v['--ov-stroke']), bg = parseColor(sv['background-color'] ?? sv.background)
    const pad = (sv.padding ?? '').split(/\s+/).map(parseFloat), blur = /blur\(\s*([\d.]+)px\s*\)/.exec(sv['backdrop-filter'] ?? '')
    const shadow = splitShadow(v['--ov-shadow'])
    const raw = {
      id: a['data-ov-cue'], role, track: num(a['data-track-index'], 0), start: num(a['data-start'], 0), duration: num(a['data-duration'], undefined), text,
      presetId: a['data-ov-preset'], hidden: a['data-ov-hidden'] === 'true', trackHidden: a['data-ov-track-hidden'] === 'true',
      style: {
        layout: { xPct: px(v['--ov-x']), yPct: px(v['--ov-y']), maxWidthPct: px(v['--ov-w']), scalePct: v['--ov-scale'] == null ? undefined : parseFloat(v['--ov-scale']) * 100 },
        text: {
          fontFamily: firstFamily(v['--ov-font'] ?? sv['font-family']), fontSizePx: px(v['--ov-size'] ?? sv['font-size']), fontWeight: px(v['--ov-weight'] ?? sv['font-weight']),
          fontStyle: sv['font-style'], color: textColor?.hex, opacityPct: textColor?.opacityPct, textAlign: sv['text-align'], letterSpacingPx: px(v['--ov-tracking']), lineHeight: px(v['--ov-leading']),
          stroke: { color: strokeColor?.hex, opacityPct: strokeColor?.opacityPct, widthPx: px(v['--ov-stroke-w']) },
          shadow: shadow ?? (v['--ov-shadow'] === 'none' ? { opacityPct: 0 } : undefined),
        },
        background: { enabled: !!bg && bg.opacityPct > 0, color: bg?.hex, opacityPct: bg ? bg.opacityPct : 0, paddingYPx: pad.length && Number.isFinite(pad[0]) && pad[0] > 0 ? pad[0] : undefined, paddingXPx: Number.isFinite(pad[1]) && pad[1] > 0 ? pad[1] : Number.isFinite(pad[0]) && pad[0] > 0 ? pad[0] : undefined, radiusPx: px(sv['border-radius']), blurPx: blur ? +blur[1] : 0 },
      },
    }
    if (role === 'caption') { const hc = parseColor(sv['--ov-hl']), hb = parseColor(sv['--ov-hl-bg']); raw.highlight = { enabled: 'data-ov-karaoke' in a, textColor: hc?.hex, textOpacityPct: hc?.opacityPct, backgroundColor: hb?.hex, backgroundOpacityPct: hb?.opacityPct } }
    else raw.animation = { type: a['data-anim'] ?? spanAttrs['data-ov-motion'] ?? spanAttrs['data-anim'], durationMs: px(sv['--ov-dur']), delayMs: px(sv['--ov-delay']), iterations: px(sv['--ov-loops']), amplitudePx: px(sv['--ov-amp']) }
    const cue = normalizeCue(raw, height), n = (seen.get(cue.id) || 0) + 1
    seen.set(cue.id, n); if (n > 1) cue.id += '-' + n
    cues.push(cue)
  }
  return { width, height, duration: num(root['data-duration'], 0), subtitlesHidden: root['data-ov-subs-hidden'] === 'true', cues }
}
/** 写入前的检查：返回第一条问题，没问题返回空串。 */
export function overlayProblem(html, total = Infinity) {
  if (typeof html !== 'string') return 'overlayHtmlInline 必须是字符串'
  if (new TextEncoder().encode(html).length > LIMITS.inlineBytes) return '叠加层 HTML 不能超过 ' + LIMITS.inlineBytes + ' 字节'
  const bad = FORBIDDEN.exec(html); if (bad) return '叠加层 HTML 不能包含 <' + bad[1].toLowerCase() + '>'
  if (/\son[a-z]+\s*=/i.test(html)) return '叠加层 HTML 不能带事件属性'
  const cueCount = (html.match(/\bhf-cue\b/g) || []).length; if (cueCount > LIMITS.cues) return '字幕和文字合计最多 ' + LIMITS.cues + ' 条'
  const { cues } = parseOverlay(html)
  if (cueCount && !cues.length) return ("叠加层里的卡片写法认不出来：每条要是 <div class=\"hf-cue\" data-start data-duration><span class=\"hf-text\">" + (window.popH?window.popH("nodes:words"):"文字") + "</span></div>")
  for (const c of cues) if (c.start + c.duration > total + .001) return '「' + c.text.slice(0, 20) + '」超出时间线末尾'
  return ''
}
/** 旧形状 subtitles[{start,end,text,style}] 转成字幕卡。旧字号按 1080 高折算。 */
export function legacyCues(subtitles, height = 1080) {
  const k = height / 1080
  return (Array.isArray(subtitles) ? subtitles : []).filter(s => s && typeof s.text === 'string').map(s => {
    const st = s.style || {}, start = num(s.start, 0), end = num(s.end, start + 2)
    return normalizeCue({ id: typeof s.id === 'string' ? s.id : undefined, role: 'caption', start, duration: Math.max(.04, end - start), text: s.text, style: { text: { fontFamily: st.fontFamily, fontSizePx: num(st.fontSize, 28) * k, fontWeight: st.fontWeight ?? (st.bold === true ? 700 : st.bold === false ? 400 : 600), color: st.color, letterSpacingPx: num(st.letterSpacing, 0) * k, stroke: { color: st.outlineColor, widthPx: num(st.outline, 0) * k, opacityPct: st.outlineOpacity } } } }, height)
  })
}
export const visibleAt = (cue, t, subtitlesHidden = false) => !cue.hidden && !cue.trackHidden && !(subtitlesHidden && cue.role === 'caption') && t >= cue.start && t < cue.start + cue.duration
/** 需要按帧重画的时间段：入场动画、逐词高亮、波浪循环。其余时间画面只在卡片起止处变。 */
export function motionWindows(cue) {
  if (cue.role === 'caption' && cue.highlight?.enabled) return [[cue.start, cue.start + cue.duration]]
  const a = cue.animation; if (!a || a.type === 'none') return []
  const s = cue.start + a.delayMs / 1000
  return [[cue.start, Math.min(cue.start + cue.duration, s + a.durationMs * a.iterations / 1000)]]
}

/* ---------- 预设：照截图上看得到的样子重建（取值是我们定的） ---------- */
export const PRESET_TABS = Object.freeze({ caption: [['all', '全部'], ['basic', '基础'], ['film', '影视风格'], ['life', '生活种草']], text: [['all', '全部'], ['huazi', '花字']] })
const preset = (id, categoryId, name, en, text, extra = {}) => ({ id, categoryId, names: { mainland: name, en, ko: en }, style: { text, ...(extra.background ? { background: extra.background } : {}) }, ...(extra.highlight ? { highlight: extra.highlight } : {}), ...(extra.animation ? { animation: extra.animation } : {}) })
export const SUBTITLE_PRESETS = Object.freeze([
  preset('default', 'basic', '默认样式', 'Default', {}),
  preset('ecommerce-ad', 'life', '电商广告', 'E-commerce', { fontWeight: 800, stroke: { color: '#000000', widthPx: 2, opacityPct: 100 } }),
  preset('product-seeding', 'life', '好物种草', 'Product picks', { fontWeight: 900, stroke: { color: '#000000', widthPx: 6, opacityPct: 100 } }),
  preset('master-film', 'film', '大师电影', 'Cinema', { fontWeight: 500, letterSpacingPx: 4, fontSizePx: 48 }),
  preset('ancient-style', 'film', '古装风', 'Period drama', { fontFamily: 'Source Han Serif CN', color: '#C8A97E', fontWeight: 600 }),
  preset('handwriting', 'life', '手写风', 'Handwriting', { fontFamily: 'Long Cang', fontWeight: 400, fontSizePx: 60 }),
  preset('era-humanities', 'film', '年代人文', 'Documentary', { fontFamily: 'Source Han Serif CN', color: '#F2E6C9', fontWeight: 500, letterSpacingPx: 2 }),
  preset('japanese-drama', 'film', '日剧字幕', 'J-drama', { fontWeight: 400, fontSizePx: 44, shadow: { color: '#000000', offsetXPx: 0, offsetYPx: 1, blurPx: 4, opacityPct: 80 } }),
])
export const TEXT_PRESETS = Object.freeze([
  preset('default', 'basic', '默认样式', 'Default', {}),
  preset('key-highlight', 'huazi', '重点高亮', 'Highlight', { color: '#C6FF3D', fontWeight: 900 }),
  preset('product-slogan', 'huazi', '产品标语', 'Slogan', { color: '#111111', fontWeight: 900, fontStyle: 'italic', shadow: { opacityPct: 0 } }, { background: { enabled: true, color: '#F5F5F5', opacityPct: 92, paddingXPx: 24, paddingYPx: 10, radiusPx: 8 } }),
])
export const presetsFor = role => role === 'text' ? TEXT_PRESETS : SUBTITLE_PRESETS
/** 套预设：位置不动，文字/背景/高亮/动画整体换成预设的（预设没写的项回到默认）。字号按 1080 高折算。 */
export function applyPreset(cue, p, height = 1080) {
  const d = defaultStyle(height), t = p.style?.text || {}, k = height / 1080
  const text = { ...d.text, ...t, stroke: { ...d.text.stroke, ...(t.stroke || {}) }, shadow: { ...d.text.shadow, ...(t.shadow || {}) } }
  if (t.fontSizePx != null) text.fontSizePx = t.fontSizePx * k
  const next = { ...cue, presetId: p.id, style: { layout: cue.style.layout, text, background: { ...d.background, ...(p.style?.background || {}) } } }
  if (cue.role === 'caption') next.highlight = { ...defaultHighlight(), ...(p.highlight || {}), enabled: cue.highlight?.enabled === true || p.highlight?.enabled === true }
  else next.animation = p.animation ? { ...defaultAnimation(), ...p.animation } : cue.animation
  return normalizeCue(next, height)
}
/** 应用到所有：同一类的每条卡片拿走这一条的整套样式，文字、时间和轨道不动。 */
export function applyStyleToAll(cues, from) {
  return cues.map(c => c.role !== from.role || c.id === from.id ? c : { ...c, presetId: from.presetId, style: structuredClone(from.style), ...(from.highlight ? { highlight: structuredClone(from.highlight) } : {}), ...(from.animation ? { animation: structuredClone(from.animation) } : {}) })
}

/* ---------- 预览：挂在 shadow DOM 里，和导出同一份 CSS，字体走剪辑台已加载的 "SC 字体名" ---------- */
export function mountOverlay(host, { width, height, font }) {
  const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
  shadow.innerHTML = '<style>:host{position:absolute;left:0;top:0;transform-origin:0 0;pointer-events:none}' + overlayCss(width, height) + '</style><div id="root"></div>'
  const root = shadow.getElementById('root'); let cues = [], hiddenSubs = false, now = 0
  return {
    root,
    render(list, { subtitlesHidden = false } = {}) { cues = list; hiddenSubs = subtitlesHidden; root.innerHTML = [...list].sort(byOrder).map(c => cueHtml(c, font)).join(''); this.seek(now) },
    seek(t) {
      now = t
      for (const el of root.children) { const c = cues.find(x => x.id === el.dataset.ovCue); el.style.opacity = c && visibleAt(c, t, hiddenSubs) ? '1' : '0' }
      for (const a of root.getAnimations({ subtree: true })) { a.currentTime = t * 1000; a.pause() }
    },
    element: id => [...root.children].find(el => el.dataset.ovCue === id) || null,
    destroy() { shadow.innerHTML = '' },
  }
}
