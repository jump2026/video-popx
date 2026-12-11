/**
 * 二维码编码器（字节模式、纠错等级 M、版本 1–10），输出 SVG。
 *
 * 为什么自己写：充值弹层要把收银台链接画成二维码，让人用手机扫了在手机上付 ——
 * 这是「充值不跳页」唯一不依赖
 * 收银台配合的路。一个 URL 大约 90 字节，版本 6-M（106 字节）就够，装一个依赖不值当，
 * 200 行写完，`scripts/check-qr.ts` 拿 Python 的参考实现逐模块比过。
 *
 * 只做一件事：`qrSvg(text)`。不支持数字/字母数字模式、不支持 Kanji、不支持 >10 版本 ——
 * 超长会抛错，调用方（`/api/topup/:id/qr.svg`）把它当 500 报出来，不要静默降级成假码。
 */

/** 纠错等级 M 的分块表：[每块纠错码字数, 第一组块数, 第一组每块数据码字, 第二组块数, 第二组每块数据码字] */
const EC_M: ReadonlyArray<readonly [number, number, number, number, number] | null> = [
  null,
  [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44],
]
/** 校正图形中心坐标（每版一组，行列同用） */
const ALIGN: ReadonlyArray<readonly number[]> = [
  [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
]

// GF(256)，本原多项式 0x11d
const EXP = new Uint8Array(512), LOG = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0)

function rsGenerator(n: number): number[] {
  let g = [1]
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(g.length + 1).fill(0)
    for (let j = 0; j < g.length; j++) { next[j]! ^= g[j]!; next[j + 1]! ^= mul(g[j]!, EXP[i]!) }
    g = next
  }
  return g
}
function rsEncode(data: number[], n: number): number[] {
  const g = rsGenerator(n), out = new Array<number>(n).fill(0)
  for (const b of data) {
    const f = b ^ out.shift()!
    out.push(0)
    for (let i = 0; i < n; i++) out[i]! ^= mul(g[i + 1]!, f)
  }
  return out
}

function dataCapacity(v: number): number {
  const t = EC_M[v]!
  const cw = t[1] * t[2] + t[3] * t[4]
  return (cw * 8 - 4 - (v < 10 ? 8 : 16)) >> 3
}

/** 数据码字：模式 + 长度 + 字节 + 终止符 + 填充，再按块算纠错并交织 */
function codewords(bytes: Uint8Array, v: number): number[] {
  const t = EC_M[v]!, total = t[1] * t[2] + t[3] * t[4]
  const bits: number[] = []
  const push = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1) }
  push(0b0100, 4); push(bytes.length, v < 10 ? 8 : 16)
  for (const b of bytes) push(b, 8)
  push(0, Math.min(4, total * 8 - bits.length))
  while (bits.length % 8) bits.push(0)
  const data: number[] = []
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2))
  for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) data.push(pad)
  // 分块
  const blocks: number[][] = [], ecs: number[][] = []
  let at = 0
  for (const [count, len] of [[t[1], t[2]], [t[3], t[4]]] as const) {
    for (let i = 0; i < count; i++) { const blk = data.slice(at, at + len); at += len; blocks.push(blk); ecs.push(rsEncode(blk, t[0])) }
  }
  const out: number[] = []
  const longest = Math.max(...blocks.map((b) => b.length))
  for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.length) out.push(b[i]!)
  for (let i = 0; i < t[0]; i++) for (const e of ecs) out.push(e[i]!)
  return out
}

function bchFormat(mask: number): number {
  const data = mask // 纠错等级 M 的两位是 00，左移 3 位后仍是 0，只剩掩码号
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  return ((data << 10) | rem) ^ 0x5412
}
function bchVersion(v: number): number {
  let rem = v
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
  return (v << 12) | rem
}

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0, (_x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

export interface QrMatrix { size: number; version: number; mask: number; modules: Uint8Array }

export function qrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text)
  let version = 0
  for (let v = 1; v <= 10; v++) if (dataCapacity(v) >= bytes.length) { version = v; break }
  if (!version) throw new Error(`二维码内容过长（${bytes.length} 字节，10-M 上限 ${dataCapacity(10)}）`)
  const size = 17 + 4 * version
  const mod = new Uint8Array(size * size), fn = new Uint8Array(size * size)
  const put = (arr: Uint8Array, x: number, y: number, dark: boolean) => { arr[y * size + x] = dark ? 1 : 0; fn[y * size + x] = 1 }
  const set = (x: number, y: number, dark: boolean) => put(mod, x, y, dark)
  // 三个寻像图形 + 分隔符（分隔符所在的那圈也算功能区）
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy
      if (x < 0 || y < 0 || x >= size || y >= size) continue
      const d = Math.max(Math.abs(dx), Math.abs(dy))
      set(x, y, d !== 2 && d !== 4)
    }
  }
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4)
  // 定位图形
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0) }
  // 校正图形（避开寻像图形那三个角）
  const al = ALIGN[version]!
  for (const cy of al) for (const cx of al) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
  }
  // 格式信息先占位（掩码选定后再写真值），暗模块固定为 1
  const writeFormat = (arr: Uint8Array, bits: number) => {
    const bit = (i: number) => ((bits >>> i) & 1) === 1
    for (let i = 0; i <= 5; i++) put(arr, 8, i, bit(i))
    put(arr, 8, 7, bit(6)); put(arr, 8, 8, bit(7)); put(arr, 7, 8, bit(8))
    for (let i = 9; i < 15; i++) put(arr, 14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) put(arr, size - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) put(arr, 8, size - 15 + i, bit(i))
    put(arr, 8, size - 8, true)
  }
  writeFormat(mod, 0)
  if (version >= 7) {
    const bits = bchVersion(version)
    for (let i = 0; i < 18; i++) {
      const b = ((bits >>> i) & 1) === 1, a = size - 11 + (i % 3), c = Math.floor(i / 3)
      set(a, c, b); set(c, a, b)
    }
  }
  // 数据按 Z 字形从右下角往上填，跳过第 6 列
  const cw = codewords(bytes, version)
  let i = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, upward = ((right + 1) & 2) === 0, y = upward ? size - 1 - vert : vert
      if (!fn[y * size + x] && i < cw.length * 8) { mod[y * size + x] = (cw[i >>> 3]! >>> (7 - (i & 7))) & 1; i++ }
    }
  }
  // 八种掩码逐个打分，取罚分最低的
  let best = -1, bestScore = Infinity, bestMod = mod
  for (let m = 0; m < 8; m++) {
    const trial = new Uint8Array(mod)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y * size + x] && MASKS[m]!(x, y)) trial[y * size + x] ^= 1
    writeFormat(trial, bchFormat(m)) // 格式区域也参与罚分，所以先写真值再打分
    const score = penalty(trial, size)
    if (score < bestScore) { bestScore = score; best = m; bestMod = trial }
  }
  return { size, version, mask: best, modules: bestMod }
}

function penalty(m: Uint8Array, size: number): number {
  const at = (x: number, y: number) => m[y * size + x]!
  let score = 0
  const runs = (get: (i: number, j: number) => number) => {
    for (let i = 0; i < size; i++) {
      let run = 0, prev = -1
      for (let j = 0; j < size; j++) {
        const c = get(i, j)
        if (c === prev) run++
        else { if (run >= 5) score += 3 + run - 5; run = 1; prev = c }
      }
      if (run >= 5) score += 3 + run - 5
      // 1:1:3:1:1 且一侧有 ≥4 空白 —— 像寻像图形的条纹
      const line: number[] = []
      for (let j = 0; j < size; j++) line.push(get(i, j))
      for (let j = 0; j + 7 <= size; j++) {
        const p = line.slice(j, j + 7).join('')
        if (p !== '1011101') continue
        const left = j >= 4 && line.slice(j - 4, j).every((v) => v === 0)
        const right = j + 11 <= size && line.slice(j + 7, j + 11).every((v) => v === 0)
        if (left || right) score += 40
      }
    }
  }
  runs((i, j) => at(j, i)); runs((i, j) => at(i, j))
  for (let y = 0; y + 1 < size; y++) for (let x = 0; x + 1 < size; x++) {
    const c = at(x, y)
    if (c === at(x + 1, y) && c === at(x, y + 1) && c === at(x + 1, y + 1)) score += 3
  }
  let dark = 0
  for (const v of m) dark += v
  const total = size * size
  score += 10 * (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1)
  return score
}

/** 带 4 模块静区的 SVG。`px` 是整图边长（含静区），模块边是整数比例，靠 viewBox 缩放 */
export function qrSvg(text: string, px = 200): string {
  const q = qrMatrix(text), n = q.size + 8
  let d = ''
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.modules[y * q.size + x]) d += `M${x + 4} ${y + 4}h1v1h-1z`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`
}
