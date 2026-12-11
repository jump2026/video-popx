import { inflateRawSync, inflateSync } from 'node:zlib'
import { CHAPTER_RE } from './screenplay-source.ts'

/*
 * 剧本创作「故事改编」那一支的原稿：用户传一份文档，这里把它变成纯文本。
 *
 * 上传口认 `.pdf,.txt,.md,.markdown,.doc,.docx`。提取出来的正文写进工作区 `uploads/<id>.txt`，
 * 再交给 split_source 切章。
 *
 * **不加依赖**（CLAUDE.md：先问是不是写 200 行就够了）。四种里：
 *  - txt / md：解码。BOM 认 UTF-8 / UTF-16，其余先试 UTF-8，坏字节太多再退 GB18030（国内老 txt 大多是它）。
 *  - docx：是个 zip，读中心目录找 word/document.xml，inflateRaw 解出来，按 <w:p> 分段、<w:t> 取字。
 *  - pdf：只做「文字型」PDF —— 解 FlateDecode 流、按 ToUnicode 表把字形码翻回字，取 Tj/TJ 里的字符串。
 *    扫描件没有文字层，读出来是空的，那时照实说「读不出文字」，不假装读到了。
 *  - doc（Word 97 二进制）：**不支持**，报一句请另存为 docx。那个格式要解 OLE 复合文档 + piece table，
 *    不是 200 行的事。
 */

/** 20MB：对话框上传的单文件上限（原来是 30MB） */
export const MANUSCRIPT_MAX_BYTES = 20 << 20
export const MANUSCRIPT_EXTS = ['.pdf', '.txt', '.md', '.markdown', '.doc', '.docx']
/** 勾上的几份解开后加起来的上限：防压缩炸弹（20MB 的包按 deflate 极限能解出 20GB） */
const ZIP_PICK_MAX_BYTES = 60 << 20
const UNSUPPORTED = '剧本仅支持 pdf / txt / md / doc / docx / zip'

const extOf = (name: string) => (/\.[a-z0-9]+$/i.exec(name)?.[0] ?? '').toLowerCase()
const baseOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const isZipName = (name: string) => extOf(name) === '.zip'

export function extractManuscript(name: string, buf: Buffer): string {
  const ext = extOf(name)
  if (!MANUSCRIPT_EXTS.includes(ext)) throw new Error(UNSUPPORTED)
  const text = docText(ext, buf)
  if (!hasWords(text)) throw new Error(ext === '.pdf' ? '这个 ' + noWords(ext) : '这份文档里' + noWords(ext))
  return text
}

function docText(ext: string, buf: Buffer): string {
  let text: string
  if (ext === '.docx') text = docxText(buf)
  else if (ext === '.pdf') text = pdfText(buf)
  else if (ext === '.doc') {
    throw new Error('暂不支持旧版 .doc（Word 97-2003），请在 Word / WPS 里另存为 .docx 或 .txt 再上传')
  } else text = decodeText(buf)
  return text.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim()
}

const hasWords = (text: string) => (text.match(/[\p{L}\p{N}]/gu) ?? []).length >= 10
const noWords = (ext: string) => ext === '.pdf'
  ? 'PDF 读不出文字（可能是扫描件或图片），请另存为 txt / docx 再上传'
  : '没有读到正文'

// ---------------------------------------------------------------- zip 原稿

export interface ZipDoc {
  /** 包内完整路径（文件名已按 UTF-8 / GBK 解好） */
  path: string
  /** 解开后的字节数 */
  size: number
  /** 默认勾不勾：猜它是不是正文 */
  pick: boolean
  /** 有它就是读不了的，前端置灰、不让勾 */
  note?: string
}

/** 不是文档的杂物：目录、macOS 资源叉、隐藏文件、Windows 缩略图库 */
const ZIP_JUNK = /(^|\/)(__MACOSX\/|\.[^/]*$|Thumbs\.db$|desktop\.ini$)/i
/** 文件名像附件就默认不勾。只管默认值，用户照样能勾上 —— 猜错的代价是多点一下，不是把收据当故事改编 */
const NOT_BODY = /说明|收据|清单|目录|校验|readme|manifest|license|授权|版权|设定|外形|人设|人物|角色|分集|大纲|梗概|简介|立项|备注|日志|changelog/i
const byName = new Intl.Collator('zh', { numeric: true }).compare

export function listManuscriptZip(buf: Buffer): ZipDoc[] {
  const docs: ZipDoc[] = []
  for (const e of zipEntries(buf, '压缩包')) {
    if (e.name.endsWith('/') || ZIP_JUNK.test(e.name) || !MANUSCRIPT_EXTS.includes(extOf(e.name))) continue
    const note = e.flags & 1 ? '加密了，读不了'
      : extOf(e.name) === '.doc' ? '旧版 doc 读不了'
      : e.usize > MANUSCRIPT_MAX_BYTES ? '超过 20MB'
      : e.method !== 0 && e.method !== 8 ? '压缩方式不认识'
      : ''
    docs.push({ path: e.name, size: e.usize, pick: !note && !NOT_BODY.test(baseOf(e.name)), ...(note ? { note } : {}) })
  }
  if (docs.length > 300) throw new Error('压缩包里的文档超过 300 份，请分开上传')
  const ok = docs.filter((d) => !d.note)
  if (!ok.length) throw new Error(docs.length ? '压缩包里的文档都读不了' : '压缩包里没有 pdf / txt / md / docx')
  // 名字全像附件：最大的那份多半是正文
  if (!ok.some((d) => d.pick)) ok.reduce((a, b) => (b.size > a.size ? b : a)).pick = true
  return docs.sort((a, b) => byName(a.path, b.path))
}

/**
 * 把勾上的几份拼成一份原稿。一份就原样返回（跟直接传那份 txt 一模一样）；
 * 多份时每份前面补一行章标题，split_source 的章头正则（CHAPTER_RE）就按文件切开 ——
 * 文件开头三行里已经有章标题的不补（「上部.txt」里自带第 1–30 章那种）；
 * 文件名本身像章标题（「第3集.txt」）就拿文件名当标题，否则「第 N 章 文件名」。
 */
export function mergeManuscriptZip(buf: Buffer, pick: string[]): { text: string; files: string[] } {
  const want = new Set(pick)
  const chosen = listManuscriptZip(buf).filter((d) => want.has(d.path))
  if (!chosen.length) throw new Error('没有勾选文件')
  const bad = chosen.find((d) => d.note)
  if (bad) throw new Error(baseOf(bad.path) + '：' + bad.note)
  if (chosen.reduce((n, d) => n + d.size, 0) > ZIP_PICK_MAX_BYTES) throw new Error('勾选的文件解开超过 60MB，请少选几份')
  const entries = new Map(zipEntries(buf, '压缩包').map((e) => [e.name, e]))
  const parts = chosen.map((d) => {
    const ext = extOf(d.path)
    let text: string
    try {
      text = docText(ext, zipRead(buf, entries.get(d.path)!))
    } catch (err) {
      throw new Error(baseOf(d.path) + '：' + (err instanceof Error ? err.message : String(err)))
    }
    if (!hasWords(text)) throw new Error(baseOf(d.path) + '：' + noWords(ext))
    return { path: d.path, text }
  })
  if (parts.length === 1) return { text: parts[0].text, files: [parts[0].path] }
  const blocks = parts.map((p, i) => {
    const own = p.text.split('\n').filter((l) => l.trim()).slice(0, 3).some((l) => CHAPTER_RE.test(l))
    if (own) return p.text
    const stem = baseOf(p.path).replace(/\.[^.]+$/, '').trim()
    return (CHAPTER_RE.test(stem) ? stem : '第' + (i + 1) + '章 ' + stem) + '\n\n' + p.text
  })
  return { text: blocks.join('\n\n\n'), files: parts.map((p) => p.path) }
}

function decodeText(buf: Buffer): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8')
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2))
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2))
  const utf8 = new TextDecoder('utf-8').decode(buf)
  const bad = (utf8.match(/�/g) ?? []).length
  if (bad > 3 && bad > utf8.length / 200) {
    try { return new TextDecoder('gb18030').decode(buf) } catch { /* 运行时没带 gb18030 就用 utf8 那份 */ }
  }
  return utf8
}

// ---------------------------------------------------------------- zip 读取（docx 和 zip 原稿共用）

interface ZipEntry { name: string; flags: number; method: number; csize: number; usize: number; local: number }

/** 读中心目录。不认 zip64（20MB 的上传上限碰不到它的门槛，碰到了就是坏包） */
function zipEntries(buf: Buffer, what: string): ZipEntry[] {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('这份' + what + '不是有效的压缩包')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out: ZipEntry[] = []
  for (let k = 0; k < count && p + 46 <= buf.length; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break
    const flags = buf.readUInt16LE(p + 8)
    const nlen = buf.readUInt16LE(p + 28)
    out.push({
      name: zipName(buf.subarray(p + 46, p + 46 + nlen), flags), flags,
      method: buf.readUInt16LE(p + 10), csize: buf.readUInt32LE(p + 20), usize: buf.readUInt32LE(p + 24),
      local: buf.readUInt32LE(p + 42),
    })
    p += 46 + nlen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
  }
  return out
}

/** 标志位 11 说是 UTF-8 就是；没说的先当 UTF-8 严格解，解不动退 GB18030（中文 Windows 自带压缩打出来的包就是这样） */
function zipName(raw: Buffer, flags: number): string {
  if (flags & 0x800) return raw.toString('utf8')
  try { return new TextDecoder('utf-8', { fatal: true }).decode(raw) } catch { /* 不是 UTF-8 */ }
  try { return new TextDecoder('gb18030').decode(raw) } catch { return raw.toString('latin1') }
}

/** 解一份。输出封顶在中心目录报的大小：谎报大小的炸弹在这里抛错，不会把内存撑爆 */
function zipRead(buf: Buffer, e: ZipEntry): Buffer {
  if (e.flags & 1) throw new Error('加密了，读不了')
  if (e.local + 30 > buf.length || buf.readUInt32LE(e.local) !== 0x04034b50) throw new Error('压缩包损坏')
  const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28)
  const raw = buf.subarray(start, start + e.csize)
  if (e.method === 0) return raw
  if (e.method !== 8) throw new Error('压缩方式不认识')
  try { return inflateRawSync(raw, { maxOutputLength: Math.max(1, e.usize) }) } catch { throw new Error('解压失败，压缩包可能损坏') }
}

// ---------------------------------------------------------------- docx

function unzipEntry(buf: Buffer, want: string): Buffer | null {
  const e = zipEntries(buf, ' docx ').find((x) => x.name === want)
  return e ? zipRead(buf, e) : null
}

const XML_ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unxml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : XML_ENT[e.toLowerCase()] ?? '')

function docxText(buf: Buffer): string {
  const xml = unzipEntry(buf, 'word/document.xml')
  if (!xml) throw new Error('这份 docx 里没有正文（word/document.xml）')
  const body = xml.toString('utf8')
  const out: string[] = []
  for (const para of body.split(/<\/w:p>/)) {
    let line = ''
    const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g
    let m: RegExpExecArray | null
    while ((m = re.exec(para))) line += m[1] !== undefined ? unxml(m[1]) : m[0] === '<w:tab/>' ? '\t' : '\n'
    out.push(line)
  }
  return out.join('\n')
}

// ---------------------------------------------------------------- pdf

interface PdfObj { num: number; dict: string; stream: Buffer | null }

function pdfObjects(buf: Buffer): Map<number, PdfObj> {
  const s = buf.toString('latin1')
  const objs = new Map<number, PdfObj>()
  const re = /(\d+)\s+(\d+)\s+obj\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const num = Number(m[1])
    const at = m.index + m[0].length
    const end = s.indexOf('endobj', at)
    if (end < 0) break
    const chunk = s.slice(at, end)
    const si = chunk.indexOf('stream')
    let dict = chunk
    let stream: Buffer | null = null
    if (si >= 0 && /^stream\r?\n/.test(chunk.slice(si))) {
      dict = chunk.slice(0, si)
      let from = at + si + 6
      if (s[from] === '\r') from++
      if (s[from] === '\n') from++
      const lenM = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict)
      let to = lenM ? from + Number(lenM[1]) : s.indexOf('endstream', from)
      if (to < from || to > end + at) to = s.indexOf('endstream', from)
      let raw = buf.subarray(from, to)
      if (/\/FlateDecode/.test(dict)) {
        try { raw = inflateSync(raw) } catch { try { raw = inflateRawSync(raw) } catch { raw = Buffer.alloc(0) } }
      } else if (/\/Filter/.test(dict)) raw = Buffer.alloc(0)
      stream = raw
    }
    objs.set(num, { num, dict, stream })
    re.lastIndex = end + 6
  }
  // 对象流（/Type /ObjStm）里还装着一批对象：字体字典常常藏在这里
  for (const o of [...objs.values()]) {
    if (!o.stream || !/\/Type\s*\/ObjStm/.test(o.dict)) continue
    const n = Number(/\/N\s+(\d+)/.exec(o.dict)?.[1] ?? 0)
    const first = Number(/\/First\s+(\d+)/.exec(o.dict)?.[1] ?? 0)
    const txt = o.stream.toString('latin1')
    const head = txt.slice(0, first).trim().split(/\s+/).map(Number)
    for (let i = 0; i < n; i++) {
      const num = head[i * 2], off = head[i * 2 + 1]
      const next = i + 1 < n ? head[(i + 1) * 2 + 1] : txt.length - first
      if (!objs.has(num)) objs.set(num, { num, dict: txt.slice(first + off, first + next), stream: null })
    }
  }
  return objs
}

function hexBytes(h: string): number[] {
  const clean = h.replace(/[^0-9a-f]/gi, '')
  const out: number[] = []
  for (let i = 0; i < clean.length; i += 2) out.push(parseInt(clean.slice(i, i + 2).padEnd(2, '0'), 16))
  return out
}

interface CMap { map: Map<number, string>; width: number }

function parseCMap(src: string): CMap {
  const map = new Map<number, string>()
  let width = 1
  const u16 = (h: string) => {
    const b = hexBytes(h)
    let s = ''
    for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1])
    return s
  }
  for (const block of src.split('beginbfchar').slice(1)) {
    const body = block.split('endbfchar')[0]
    for (const m of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) {
      if (m[1].length > 2) width = 2
      map.set(parseInt(m[1], 16), u16(m[2]))
    }
  }
  for (const block of src.split('beginbfrange').slice(1)) {
    const body = block.split('endbfrange')[0]
    for (const m of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]+>|\[[^\]]*\])/g)) {
      if (m[1].length > 2) width = 2
      const lo = parseInt(m[1], 16), hi = parseInt(m[2], 16)
      if (m[3].startsWith('[')) {
        const arr = [...m[3].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => u16(x[1]))
        for (let c = lo; c <= hi && c - lo < arr.length; c++) map.set(c, arr[c - lo])
      } else {
        const base = u16(m[3].slice(1, -1))
        const last = base.charCodeAt(base.length - 1)
        for (let c = lo; c <= hi && c - lo < 65536; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - lo)))
      }
    }
  }
  return { map, width }
}

function literalBytes(s: string): number[] {
  const out: number[] = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c !== '\\') { out.push(c.charCodeAt(0) & 0xff); continue }
    const n = s[++i]
    if (n === undefined) break
    const esc: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 }
    if (n in esc) out.push(esc[n])
    else if (/[0-7]/.test(n)) {
      let o = n
      while (o.length < 3 && /[0-7]/.test(s[i + 1] ?? '')) o += s[++i]
      out.push(parseInt(o, 8) & 0xff)
    } else if (n === '\r' || n === '\n') { if (n === '\r' && s[i + 1] === '\n') i++ }
    else out.push(n.charCodeAt(0) & 0xff)
  }
  return out
}

function decodePdfString(bytes: number[], cmap: CMap | null): string {
  if (cmap) {
    let s = ''
    const w = cmap.width
    for (let i = 0; i + w - 1 < bytes.length; i += w) {
      const code = w === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i]
      s += cmap.map.get(code) ?? ''
    }
    return s
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = ''
    for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1])
    return s
  }
  return Buffer.from(bytes).toString('latin1')
}

function pdfText(buf: Buffer): string {
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('这份 PDF 打不开')
  const objs = pdfObjects(buf)
  const cmapOf = new Map<number, CMap>()
  const fontCMap = new Map<string, CMap | null>()
  for (const o of objs.values()) {
    const tu = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(o.dict)
    if (!tu) continue
    const cm = objs.get(Number(tu[1]))
    if (cm?.stream) cmapOf.set(o.num, parseCMap(cm.stream.toString('latin1')))
  }
  // 资源名 → 字体对象（/Font << /F1 12 0 R … >>，可能是内联字典也可能是间接引用）
  const fontDictBody = (d: string): string => {
    const inline = /\/Font\s*<<([\s\S]*?)>>/.exec(d)
    if (inline) return inline[1]
    const ref = /\/Font\s+(\d+)\s+\d+\s+R/.exec(d)
    return ref ? objs.get(Number(ref[1]))?.dict ?? '' : ''
  }
  for (const o of objs.values()) {
    const body = fontDictBody(o.dict)
    for (const m of body.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
      if (!fontCMap.has(m[1])) fontCMap.set(m[1], cmapOf.get(Number(m[2])) ?? null)
    }
  }
  const pages: string[] = []
  const contentIds = new Set<number>()
  for (const o of objs.values()) {
    if (!/\/Type\s*\/Page\b/.test(o.dict)) continue
    const c = /\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(o.dict)
    if (!c) continue
    for (const r of c[1].matchAll(/(\d+)\s+\d+\s+R/g)) contentIds.add(Number(r[1]))
  }
  const streams = contentIds.size
    ? [...contentIds].map((id) => objs.get(id)?.stream).filter((x): x is Buffer => !!x)
    : [...objs.values()].filter((o) => o.stream && /BT[\s\S]*ET/.test(o.stream.toString('latin1'))).map((o) => o.stream!)
  for (const st of streams) {
    const src = st.toString('latin1')
    let font: CMap | null = null
    let line = ''
    const lines: string[] = []
    const flush = () => { if (line.trim()) lines.push(line); line = '' }
    const tok = /\/([^\s/<>[\]()]+)\s+[\d.]+\s+Tf|\((?:\\[\s\S]|[^\\)])*\)|<[0-9a-fA-F\s]*>|\[|\]|(-?[\d.]+\s+-?[\d.]+\s+(?:Td|TD))|T\*|'|"|ET|Tj|TJ/g
    let m: RegExpExecArray | null
    let pending: string[] = []
    while ((m = tok.exec(src))) {
      const t = m[0]
      if (m[1]) { font = fontCMap.get(m[1]) ?? null; continue }
      if (t[0] === '(') { pending.push(decodePdfString(literalBytes(t.slice(1, -1)), font)); continue }
      if (t[0] === '<') { pending.push(decodePdfString(hexBytes(t.slice(1, -1)), font)); continue }
      if (t === 'Tj' || t === 'TJ' || t === "'" || t === '"') {
        if (t === "'" || t === '"') flush()
        line += pending.join('')
        pending = []
        continue
      }
      if (m[2]) {
        const dy = Number(m[2].trim().split(/\s+/)[1])
        if (Math.abs(dy) > 0.01) flush()
        continue
      }
      if (t === 'T*' || t === 'ET') flush()
    }
    flush()
    pages.push(lines.join('\n'))
  }
  return pages.join('\n\n')
}
