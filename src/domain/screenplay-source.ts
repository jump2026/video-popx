import type { SourceSegment, EpisodeSpan } from './screenplay.ts'

/*
 * 故事改编原稿的纯函数：认章头切章、按钉子推分集区间、切句找不到时找最接近的那一行。
 * 不碰库，scripts/check-screenplay-tools.ts 直接 import 跑用例；工具外壳在 screenplay-agent.ts。
 */

/** 章节标题：第一章 / 第1章 / 第十二回 / 第1集 / Chapter 3 / 卷一，后面接空白、冒号、顿号、点、连字符再写标题，或者什么都不接 */
export const CHAPTER_RE = /^\s*(?:第\s*[0-9零一二三四五六七八九十百千两]+\s*[章回节卷部篇集幕]|chapter\s+\d+|卷[一二三四五六七八九十]+)(?:[\s　:：、.．-].*)?$/i
/** 章头一行最长多少字：再长就是正文里碰巧这么开头的一句 */
export const HEAD_MAX = 40

/** 认出来的章头行号（1 起） */
export function headLines(lines: string[], isHead: (l: string) => boolean, max = HEAD_MAX): number[] {
  const out: number[] = []
  lines.forEach((l, i) => { const t = l.trim(); if (t && t.length <= max && isHead(l)) out.push(i + 1) })
  return out
}

/** 按章头切：第一个章头之前的字并进第 1 章 */
export function segmentsByHeads(lines: string[], heads: number[]): SourceSegment[] {
  return heads.map((line, i) => {
    const start = i === 0 ? 1 : line
    const end = i + 1 < heads.length ? heads[i + 1]! - 1 : lines.length
    return { index: i + 1, number: i + 1, title: lines[line - 1]!.trim(), start_line: start, end_line: end, chars: lines.slice(start - 1, end).join('').length }
  })
}

/** 没有章头：按约 3000 字一段切，段界落在空行上 */
export function segmentsByLength(lines: string[], title: (n: number) => string): SourceSegment[] {
  const segs: SourceSegment[] = []
  let start = 1, acc = 0, idx = 0
  for (let i = 0; i < lines.length; i++) {
    acc += lines[i]!.length
    const last = i === lines.length - 1
    if ((acc >= 3000 && !lines[i]!.trim()) || last) {
      idx++
      segs.push({ index: idx, number: idx, title: title(idx), start_line: start, end_line: i + 1, chars: acc })
      start = i + 2; acc = 0
    }
  }
  return segs
}

export interface Pin { merge: boolean; cuts: number[] }

/** 全书一条线：章尾默认是边界；merge 拔掉这章的章尾；cuts 每个行号之后多一刀。相邻两个边界之间是一集 */
export function deriveSpans(segs: SourceSegment[], pins: Record<string, Pin>): EpisodeSpan[] {
  const spans: EpisodeSpan[] = []
  let ep = 0
  let open: EpisodeSpan | null = null
  for (const seg of segs) {
    const pin = pins[String(seg.index)] ?? { merge: false, cuts: [] }
    if (!open) open = { episode: ++ep, chapter: seg.index, start_line: seg.start_line, end_line: seg.end_line }
    else open.end_line = seg.end_line
    for (const c of [...new Set(pin.cuts)].filter((x) => x >= seg.start_line && x < seg.end_line).sort((x, y) => x - y)) {
      open.end_line = c
      spans.push(open)
      open = { episode: ++ep, chapter: seg.index, start_line: c + 1, end_line: seg.end_line }
    }
    if (!pin.merge || seg === segs[segs.length - 1]) { spans.push(open); open = null }
  }
  return spans
}

/** 两串最长公共子串的长度（切句和原文一行，都不长） */
function common(a: string, b: string): number {
  let best = 0
  const prev = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    let diag = 0
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]!
      prev[j] = a[i - 1] === b[j - 1] ? diag + 1 : 0
      if (prev[j]! > best) best = prev[j]!
      diag = up
    }
  }
  return best
}

/** 切句在这一章里找不到：和它共同的连续字最多的那一行（行号、原文），给模型照抄 */
export function closestLine(lines: string[], from: number, to: number, sentence: string): { line: number; text: string } | null {
  const want = sentence.replace(/\s+/g, '')
  let best: { line: number; text: string } | null = null
  let score = 1
  for (let n = from; n <= to; n++) {
    const t = lines[n - 1] ?? ''
    if (!t.trim()) continue
    const s = common(want, t.replace(/\s+/g, ''))
    if (s > score) { score = s; best = { line: n, text: t.trim() } }
  }
  return best
}

/**
 * 一集起码要多少字：单集秒数 × 每秒 5 字，字数去掉空白数（2026-10-12「残段打回」）。
 * 2 分钟一集时 597 字的段打回、638 字的通过。5 字/秒是从这一个时长推出来的，别的时长没测过。
 *
 * 为什么要有：有部原稿一集只有 400～600 字，一章一集硬撑 2 分钟，助手就往里补原文没有的情节。
 * 所以在钉边界那一步就把过短的段打回，给一组把短段并进邻居的刀位，并且不许为了凑集数再把刀加回去。
 */
export const CHARS_PER_SECOND = 5

/** 第 from～to 行（含两头，从 1 起）去掉空白之后有多少字 */
export function solidChars(lines: readonly string[], from: number, to: number): number {
  let n = 0
  for (let i = Math.max(1, from); i <= Math.min(lines.length, to); i++) n += (lines[i - 1] ?? '').replace(/\s/g, '').length
  return n
}

export interface ShortSpanReport {
  problems: string[]
  /** 照这组刀位重发，短段就并进了邻居 */
  suggestedCuts: number[]
  /** 并完还短（整章就不够一集）：这一章要 merge_with_next */
  suggestMerge: boolean
  /** 照建议重发后，这一章里出几集 */
  episodes: number
}

/**
 * 按这一章拟定的刀位（已经放进 pins）推出各集，跟这一章沾边的每一集都量一遍字数；
 * 有不够的就给出问题清单和建议刀位，都够就回 null。
 * 建议刀位的算法：从前往后累加，攒够一集的字数就在那一段的末尾下刀；最后剩下的尾巴不够，就把最后一刀拿掉、并回前一集。
 * 例：[30,67,105,137,166,…] → [67,105,166,…]。
 */
export function shortSpans(
  lines: readonly string[], segs: SourceSegment[], pins: Record<string, Pin>,
  chapter: number, minChars: number, seconds: number,
): ShortSpanReport | null {
  const seg = segs.find((s) => s.index === chapter)
  if (!seg || minChars <= 0) return null
  const overlap = (all: EpisodeSpan[]) => all.filter((s) => s.end_line >= seg.start_line && s.start_line <= seg.end_line)
  const rel = overlap(deriveSpans(segs, pins))
  const sizes = rel.map((s) => solidChars(lines, s.start_line, s.end_line))
  const whole = Math.max(1, solidChars(lines, seg.start_line, seg.end_line))
  const pct = (n: number) => Math.max(1, Math.round((n / whole) * 100))
  const need = `an episode of ${seconds} seconds needs at least ${minChars} (counting characters without spaces or line breaks)`
  const problems: string[] = []
  rel.forEach((s, i) => {
    const n = sizes[i]!
    if (n >= minChars) return
    const fromPrev = s.start_line < seg.start_line
    const intoNext = s.end_line > seg.end_line
    const opensChapter = s.start_line === seg.start_line
    const closesChapter = s.end_line === seg.end_line
    let where: string
    if (fromPrev) where = `the episode carried over from the previous chapter, ending at line ${s.end_line}, has only ${n} characters`
    else if (opensChapter && (closesChapter || intoNext)) where = `chapter ${chapter} as one episode${intoNext ? ' (including what it runs on into)' : ''} has only ${n} characters in all`
    else if (opensChapter) where = `the start of chapter ${chapter} up to the cut at line ${s.end_line} has only ${n} characters (about ${pct(n)}% of the chapter)`
    else if (closesChapter || intoNext) where = `lines ${s.start_line}-${s.end_line}, after the cut at line ${s.start_line - 1}, have only ${n} characters (about ${pct(n)}% of the chapter)`
    else where = `lines ${s.start_line}-${s.end_line}, between the cuts at lines ${s.start_line - 1} and ${s.end_line}, have only ${n} characters (about ${pct(n)}% of the chapter)`
    const fix = opensChapter && (closesChapter || intoNext)
      ? 'it cannot stand as an episode on its own: set merge_with_next: true on it so it shares an episode with the next chapter, or on the chapter before it'
      : opensChapter
        ? 'push this cut further down or remove it; when the opening actually goes with the end of the previous chapter, set merge_with_next: true on that chapter instead'
        : 'drop one of the cuts around it or move it'
    problems.push(`${where}, while ${need}; ${fix}`)
  })
  if (!problems.length) return null
  const cuts: number[] = []
  let acc = 0
  rel.forEach((s, i) => {
    acc += sizes[i]!
    if (i < rel.length - 1 && acc >= minChars && s.end_line < seg.end_line) { cuts.push(s.end_line); acc = 0 }
  })
  const lastRunsOn = (rel.at(-1)?.end_line ?? 0) > seg.end_line
  if (acc < minChars && cuts.length && !lastRunsOn) { cuts.pop(); acc = 0 }
  const isLast = seg === segs[segs.length - 1]
  const suggestMerge = acc > 0 && acc < minChars && !lastRunsOn && !cuts.length && !isLast
  const pin = pins[String(chapter)] ?? { merge: false, cuts: [] }
  const after = overlap(deriveSpans(segs, { ...pins, [String(chapter)]: { merge: pin.merge || suggestMerge, cuts } }))
  return { problems, suggestedCuts: cuts, suggestMerge, episodes: after.filter((s) => s.start_line >= seg.start_line).length }
}

/** 单集秒数：先看已经定下的计划，再从用户答过的话里认「2 分钟」「90 秒」这类说法；都没有就是 0（不查） */
export function episodeSecondsOf(planSeconds: number | null | undefined, ...texts: (string | null | undefined)[]): number {
  if (planSeconds && planSeconds > 0) return planSeconds
  const cn: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5 }
  for (const t of texts) {
    if (!t) continue
    const m = /(\d+(?:\.\d+)?|[一两二三四五六七八九十半])\s*(?:分钟|分鐘|min)/.exec(t)
    if (m) return Math.round((cn[m[1]!] ?? Number(m[1])) * 60)
    const s = /(\d+)\s*(?:秒|s\b)/.exec(t)
    if (s) return Number(s[1])
  }
  return 0
}
