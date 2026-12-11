/**
 * 资源库的模糊搜索。服务端（画布助手 / 用户的 AI / CLI）和浏览器（首页、画布两处预览）用的是**同一份代码**：
 * 浏览器那份是启动时把这个文件剥掉类型拼进 /library.js 的（web/library-js.ts），所以这里不许 import 任何东西，
 * 也不许用要 transform 才认的语法（enum、参数属性、namespace）。三个入口搜同一个词出同一批，靠的就是这一条。
 *
 * 一个词按这个顺序找，命中了就不往下走（分数依次递减）：
 *
 *   1. 原文包含：卡卡西 → 旗木卡卡西；fate → Fate系列（不分大小写、不管标点和空格）
 *   2. 拼音：kakaxi / kkx / qmkkx / kakx 都行 —— 每个字可以只打读音的开头几个字母，打到哪算到哪；
 *      多音字所有读音都认（长门 打 changmen、zhangmen 都中）
 *   3. 同音错字：亚斯娜 → 亚丝娜、缠流子 → 纏流子（繁简同音也就顺带认了）；中英混打也走这一步
 *   4. 模糊音：z/zh、c/ch、s/sh、l/n、an/ang、en/eng、in/ing —— 输入法里的「模糊音」那一套，南方口音打错的照样找得到
 *   5. 字序对、中间隔字：火卡 → 火影忍者·旗木卡卡西
 *   以上一个都没中、全库零结果时，再给拉丁字母的词一次「错一个字母」的机会（kakaxu → kakaxi）
 *
 * 空格分开的几个词要**都**中（「火影 卡卡西」），一个词可以跨名字和作品（「火影卡卡西」）。
 * 名字里中的比作品里中的排前面。每条结果带上中了哪几个字，界面拿去标亮 —— 拼音、同音中的也标，
 * 不然人看不懂为什么搜「亚斯娜」出来的是「亚丝娜」。
 */

/** 读音表：字 → 全部读音。PINYIN_TABLE 那种「读音 + 字」一段接一段的格式，解成 Map */
export function pinyinMap(table: string, into: Map<string, string[]> = new Map()): Map<string, string[]> {
  const re = /([a-z]+)([^a-z]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(table))) {
    for (const c of m[2]!) {
      const had = into.get(c)
      if (!had) into.set(c, [m[1]!])
      else if (!had.includes(m[1]!)) had.push(m[1]!)
    }
  }
  return into
}

/** 反过来：把一批字的读音写回那种格式（服务端给浏览器补「库里用到、浏览器那张小表没有」的字） */
export function pinyinTableOf(chars: Iterable<string>, map: Map<string, string[]>): string {
  const by = new Map<string, string>()
  for (const c of new Set(chars)) for (const y of map.get(c) ?? []) by.set(y, (by.get(y) ?? '') + c)
  return [...by].map(([y, cs]) => y + cs).join('')
}

const HAN = /\p{Script=Han}/u
const KEEP = /[\p{L}\p{N}]/u

/** 一个字。c 是归一化之后的样子，i 是它在原文里的下标（按码点数），f 是哪一栏（0 名字 / 1 作品），fz 是并过模糊音的读音（预先算好，敲一个键要比几千次） */
interface Unit { c: string; i: number; f: number; han: boolean; py: string[]; fz: string[] }

/** 拆字：全角转半角、转小写，标点和空格丢掉（「Re:CREATORS」「妖狐×仆SS」里的符号没人会打） */
function unitsOf(text: string, f: number, map: Map<string, string[]>): Unit[] {
  const out: Unit[] = []
  Array.from(text).forEach((raw, i) => {
    const c = raw.normalize('NFKC').toLowerCase()
    if (c.length !== 1 || !KEEP.test(c)) return
    const han = HAN.test(c)
    const py = han ? (map.get(c) ?? []) : [c]
    out.push({ c, i, f, han, py, fz: han ? [...new Set(py.map(fuzzy))] : py })
  })
  return out
}

/** 模糊音：把容易混的几对并成一个。只在第 4 步用 —— 并完以后「张」和「藏」长一样，不能拿它当精确匹配 */
function fuzzy(y: string): string {
  return y.replace(/^([zcs])h/, '$1').replace(/^l/, 'n').replace(/v/g, 'u')
    .replace(/([aei])ng$/, '$1n').replace(/ing$/, 'in')
}

interface Hit { score: number; at: Unit[] }

/**
 * 第 2–4 步：从字段的每一个字起，看这个词能不能挨个对上后面那几个字。
 * 词里的汉字对一个字（同字最好，同音次之）；词里的字母一口气吃掉若干个，只要是这个字某个读音的开头。
 * 打分看对得多「实」：同字 3、整个读音 3、同音 2、读音开头两个以上字母 2、只有首字母 1，平均之后折到分数上。
 */
function spell(field: Unit[], q: Unit[], loose: boolean): Hit | null {
  const pieces = new Map<string, string>()
  const norm = loose ? (y: string) => { let v = pieces.get(y); if (v === undefined) pieces.set(y, (v = fuzzy(y))); return v } : (y: string) => y
  const qpy = q.map((u) => (u.han ? (loose ? u.fz : u.py) : []))
  let best: Hit | null = null
  for (let s = 0; s < field.length; s++) {
    const memo = new Map<number, { sum: number; at: Unit[] } | null>()
    const go = (i: number, j: number): { sum: number; at: Unit[] } | null => {
      if (j === q.length) return { sum: 0, at: [] }
      if (i >= field.length) return null
      const key = i * 1000 + j
      if (memo.has(key)) return memo.get(key)!
      const u = field[i]!, qu = q[j]!
      let res: { sum: number; at: Unit[] } | null = null
      const take = (gain: number, nj: number) => {
        const rest = go(i + 1, nj)
        if (rest && (!res || rest.sum + gain > res.sum)) res = { sum: rest.sum + gain, at: [u, ...rest.at] }
      }
      if (qu.han) {
        if (qu.c === u.c) take(3, j + 1)
        else if (u.han && (loose ? u.fz : u.py).some((y) => qpy[j]!.includes(y))) take(2, j + 1)
      } else {
        /* 字母连着吃：接下来几个字母拼得成这个字哪个读音的开头。每种长度都试 ——
           「安妮」打 ani 得切成 a + ni，只试最长的 an 就死在「妮」上了。
           模糊音那一遍两边都归一（打 zang 要中「张」zhang），所以吃掉的字母可以比读音长，最长的读音是 6 个字母 */
        let run = ''
        for (let k = j; k < q.length && !q[k]!.han && run.length < 6; k++) run += q[k]!.c
        for (const y of loose ? u.fz : u.py) {
          for (let L = run.length; L >= 1; L--) {
            const piece = u.han ? norm(run.slice(0, L)) : run.slice(0, L)
            if (piece && y.startsWith(piece)) take(piece === y ? 3 : piece.length >= 2 ? 2 : 1, j + L)
          }
        }
      }
      memo.set(key, res)
      return res
    }
    const r = go(s, 0)
    if (!r) continue
    const quality = r.sum / (3 * r.at.length)
    const score = (loose ? 38 : 52) + 24 * quality + (s === 0 ? 6 : 0)
    if (!best || score > best.score) best = { score, at: r.at }
  }
  return best
}

/** 第 5 步：字序对上、中间可以隔字（至少两个字才算，一个字的早就在第 1 步定了） */
function inOrder(field: Unit[], q: Unit[]): Hit | null {
  if (q.length < 2) return null
  const at: Unit[] = [], pos: number[] = []
  let j = 0
  field.forEach((u, k) => { if (j < q.length && u.c === q[j]!.c) { at.push(u); pos.push(k); j++ } })
  if (j < q.length) return null
  // 隔了几个字按这一栏里的位置数（跨名字和作品时原文下标是两套，不能拿来相减）
  const gaps = pos[pos.length - 1]! - pos[0]! + 1 - pos.length
  return { score: Math.max(18, 34 - gaps * 2), at }
}

/** 一个词对一栏 */
function matchField(field: Unit[], q: Unit[]): Hit | null {
  if (!field.length || !q.length) return null
  const fs = field.map((u) => u.c).join(''), qs = q.map((u) => u.c).join('')
  const idx = fs.indexOf(qs)
  if (idx >= 0) return { score: fs === qs ? 100 : idx === 0 ? 92 : 84, at: field.slice(idx, idx + q.length) }
  return spell(field, q, false) ?? spell(field, q, true) ?? inOrder(field, q)
}

/** 只差一个字母（换、多、少、相邻两个对调）。带宽 1 的编辑距离，比到超过 1 就停 */
function offByOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (i === a.length && i === b.length) return true
  const ra = a.slice(i), rb = b.slice(i)
  return ra.slice(1) === rb.slice(1) || ra.slice(1) === rb || ra === rb.slice(1) ||
    (ra.length > 1 && ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2))
}

/** 两个候选留分高的；w 是这一栏的权重（名字 1、作品 0.9、跨两栏 0.8） */
function better(a: Hit | null, h: Hit | null, w: number): Hit | null {
  if (!h || (a && h.score * w <= a.score)) return a
  return { score: h.score * w, at: h.at }
}

export interface LibSearchItem { id: string; name: string; work: string }
/** heads：这一条所有字读音的首字母（l / n 互认）；sounds：所有字和并过模糊音的读音。敲键时先拿它俩筛，绝大多数条目一步就排掉，不进逐字比对 */
export interface Prepared<T extends LibSearchItem> { item: T; order: number; name: Unit[]; work: Unit[]; both: Unit[][]; heads: Set<string>; sounds: Set<string> }
export interface LibHit<T extends LibSearchItem> { item: T; score: number; hl: [number[], number[]] }

/** 每一条先拆好字（每次敲键都重拆一遍是白费） */
export function prepareLibrary<T extends LibSearchItem>(items: T[], map: Map<string, string[]>): Prepared<T>[] {
  return items.map((item, order) => {
    const name = unitsOf(item.name, 0, map), work = unitsOf(item.work, 1, map)
    const heads = new Set<string>(), sounds = new Set<string>()
    for (const u of [...name, ...work]) {
      sounds.add(u.c)
      for (const y of [...u.py, ...u.fz]) { heads.add(y[0]!); sounds.add(y) }
    }
    if (heads.has('l')) heads.add('n')
    if (heads.has('n')) heads.add('l')
    return { item, order, name, work, both: [[...work, ...name], [...name, ...work]], heads, sounds }
  })
}

/** 搜。空词 = 全部按原顺序；结果按分数从高到低，同分按原顺序 */
export function searchLibrary<T extends LibSearchItem>(list: Prepared<T>[], query: string, map: Map<string, string[]>): LibHit<T>[] {
  const words = query.trim().split(/\s+/).filter(Boolean).map((w) => unitsOf(w, 0, map)).filter((u) => u.length)
  if (!words.length) return list.map((p) => ({ item: p.item, score: 0, hl: [[], []] }))
  const run = (typo: boolean) => {
    const out: (LibHit<T> & { order: number })[] = []
    for (const p of list) {
      let total = 0
      const hl: [number[], number[]] = [[], []]
      let miss = false
      for (const q of words) {
        let best: Hit | null = null
        if (typo) {
          // 零结果之后才走这一步：字母词对名字 / 作品的拼音（每个字取第一个读音）从任一个字起差一个字母
          const word = q.map((u) => u.c).join('')
          if (word.length < 4 || q.some((u) => u.han)) { miss = true; break }
          for (const [field, w] of [[p.name, 1], [p.work, 0.9]] as [Unit[], number][]) {
            for (let s = 0; s < field.length; s++) {
              let joined = ''
              const at: Unit[] = []
              for (let k = s; k < field.length && joined.length < word.length + 1; k++) { joined += field[k]!.py[0] ?? field[k]!.c; at.push(field[k]!) }
              if ([word.length - 1, word.length, word.length + 1].some((L) => L > 0 && offByOne(word, joined.slice(0, L)))) best = better(best, { score: 24, at }, w)
            }
          }
        } else {
          // 预筛：词的第一个字母得是这一条某个读音的开头；词里每个汉字得在这一条里出现过、或者有同音（含模糊音）的字
          if (!q[0]!.han && !p.heads.has(q[0]!.c)) { miss = true; break }
          if (q.some((u) => u.han && !p.sounds.has(u.c) && !u.fz.some((y) => p.sounds.has(y)))) { miss = true; break }
          best = better(best, matchField(p.name, q), 1)
          best = better(best, matchField(p.work, q), 0.9)
          if (!best) for (const b of p.both) best = better(best, matchField(b, q), 0.8)
        }
        if (!best) { miss = true; break }
        total += best.score
        for (const u of best.at) hl[u.f]!.push(u.i)
      }
      if (!miss) out.push({ item: p.item, score: total, hl, order: p.order })
    }
    return out.sort((a, b) => b.score - a.score || a.order - b.order)
  }
  const hits = run(false)
  return (hits.length ? hits : run(true)).map(({ item, score, hl }) => ({ item, score: Math.round(score), hl }))
}
