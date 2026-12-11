/**
 * 抖音 web 接口的两道签名，纯函数、零依赖。
 *
 * 2026-09-16 之前这套一直没做，于是六条路全军覆没 —— 详见
 * `link-source.ts` 文件头。抖音**不是**按登录态拦人，也不是按 IP 段拦
 * （同一个线上机房出口带上签名就拿到了完整数据）：
 * 它对一部分接口要求请求自带两样东西，缺任何一样都回
 * `403 Blocked by ArgusSecurityPlugin Uifid Not Found`。
 *
 * 两样分别是：
 *
 * 1. **a_bogus** —— 所有 web 接口都带。SM3 + RC4 + 一张变体 base64 码表。
 * 2. **x-secsdk-web-signature** —— 只有**受保护**的那几个接口要，
 *    `/aweme/v1/web/aweme/detail/` 正是其中之一。它是一个 md5，
 *    盖住 uifid、秒级时间戳、一把常量盐和整条 query。
 *
 * 算法出处是抖音自己加载的 `runtime_bundler_34.js`（lf-security.bytegoofy.com，
 * `@byted/secsdk-strategy`），公开的逆向结论见
 * <https://github.com/Evil0ctal/Douyin_TikTok_Download_API> 的
 * `src/dtk/signing/native/`。**我们没有搬他们的代码**，是照算法自己写的一份 ——
 * 那边是 Python，这边要跑在 Node 上，而且 SM3 只有八十行，
 * 为它引一个依赖不合算（CLAUDE.md：加依赖之前先问是不是写 200 行就够了）。
 *
 * 唯一不能算出来的是 uifid：那要真浏览器去平台上领一张，见 `douyin-identity.ts`。
 *
 * 落地当天的实测：本机铸一次身份，签名全由这个文件算，
 * `detail` 接口回 200 / 56148 字节，拿到标题、作者和 3 条播放地址；
 * 第一条播放地址 Range 取前 256 KiB 回 206、魔数 ftypisom、全长 7691531 字节。
 */
import { createHash } from 'node:crypto'

/* ---------------------------------------------------------------- *
 * SM3（国密哈希）。Node 的 crypto 没有它，所以自己写一份。
 * `sm3('abc')` 必须等于国密标准向量 66c7f0f4…8f4ba8e0 —— 这是这段唯一的判据，
 * 写在 `scripts/check-douyin-sign.ts` 里每轮跑。
 * ---------------------------------------------------------------- */

const IV = [0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600, 0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e]

const rotl = (x: number, n: number) => ((x << n) | (x >>> (32 - n))) >>> 0
const P0 = (x: number) => (x ^ rotl(x, 9) ^ rotl(x, 17)) >>> 0
const P1 = (x: number) => (x ^ rotl(x, 15) ^ rotl(x, 23)) >>> 0
const FF = (j: number, x: number, y: number, z: number) =>
  (j < 16 ? x ^ y ^ z : (x & y) | (x & z) | (y & z)) >>> 0
const GG = (j: number, x: number, y: number, z: number) =>
  (j < 16 ? x ^ y ^ z : (x & y) | ((~x >>> 0) & z)) >>> 0

export function sm3(bytes: Uint8Array): Uint8Array {
  const len = bytes.length
  const bitLen = len * 8
  // 填一个 0x80，补零到 56 mod 64，末尾八字节是大端比特长度
  const padLen = ((len % 64) < 56 ? 56 : 120) - (len % 64)
  const m = new Uint8Array(len + padLen + 8)
  m.set(bytes)
  m[len] = 0x80
  const dv = new DataView(m.buffer)
  dv.setUint32(m.length - 8, Math.floor(bitLen / 0x100000000))
  dv.setUint32(m.length - 4, bitLen >>> 0)

  let V = IV.slice()
  for (let off = 0; off < m.length; off += 64) {
    const W: number[] = new Array(68)
    const W1: number[] = new Array(64)
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4)
    for (let j = 16; j < 68; j++) {
      W[j] = (P1((W[j - 16]! ^ W[j - 9]! ^ rotl(W[j - 3]!, 15)) >>> 0) ^ rotl(W[j - 13]!, 7) ^ W[j - 6]!) >>> 0
    }
    for (let j = 0; j < 64; j++) W1[j] = (W[j]! ^ W[j + 4]!) >>> 0

    let [A, B, C, D, E, F, G, H] = V as [number, number, number, number, number, number, number, number]
    for (let j = 0; j < 64; j++) {
      const T = j < 16 ? 0x79cc4519 : 0x7a879d8a
      const SS1 = rotl((rotl(A, 12) + E + rotl(T, j % 32)) >>> 0, 7)
      const SS2 = (SS1 ^ rotl(A, 12)) >>> 0
      const TT1 = (FF(j, A, B, C) + D + SS2 + W1[j]!) >>> 0
      const TT2 = (GG(j, E, F, G) + H + SS1 + W[j]!) >>> 0
      D = C; C = rotl(B, 9); B = A; A = TT1
      H = G; G = rotl(F, 19); F = E; E = P0(TT2)
    }
    V = [A ^ V[0]!, B ^ V[1]!, C ^ V[2]!, D ^ V[3]!, E ^ V[4]!, F ^ V[5]!, G ^ V[6]!, H ^ V[7]!].map((x) => x >>> 0)
  }
  const out = new Uint8Array(32)
  V.forEach((x, i) => {
    out[i * 4] = (x >>> 24) & 255
    out[i * 4 + 1] = (x >>> 16) & 255
    out[i * 4 + 2] = (x >>> 8) & 255
    out[i * 4 + 3] = x & 255
  })
  return out
}

/* ---------------------------------------------------------------- *
 * a_bogus
 * ---------------------------------------------------------------- */

/**
 * 变体 base64 码表。**不是标准表**，字符顺序是打乱过的，抄错一个字符
 * 算出来的签名平台不认，而症状仍旧是那句 Uifid Not Found，看不出是码表的错。
 */
const TABLE_S3 = 'ckdp1h4ZKsUB80/Mfvw36XIgR25+WQAlEi7NLboqYTOPuzmFjJnryx9HVGDaStCe'
const TABLE_S4 = 'Dkdpgh2ZmsQB80/MfvV36XI1R45-WUAlEixNLwoqYTOPuzKFjJnry79HbGcaStCe='
const END = 'cus'

const codes = (s: string) => Array.from(s, (c) => c.charCodeAt(0))
const fromCodes = (a: number[]) => a.map((c) => String.fromCharCode(c)).join('')

/**
 * 原实现这儿走 utf-8 编码，我们按码点取字节 —— 两条路上的输入**始终是 ASCII**
 * （一头是 urlencode 过的 query，一头是上面那张 base64 码表的输出），所以等价。
 * 真进来一个非 ASCII 字符两边都会算错，但那意味着调用方没做 urlencode，是另一个 bug。
 */
const asciiBytes = (s: string) => Uint8Array.from(codes(s))

const sm3arr = (data: string | number[]): number[] =>
  Array.from(sm3(typeof data === 'string' ? asciiBytes(data) : Uint8Array.from(data)))

function rc4(plain: string, key: string): string {
  const s = Array.from({ length: 256 }, (_, i) => i)
  const k = codes(key)
  let j = 0
  for (let i = 0; i < 256; i++) {
    j = (j + s[i]! + k[i % k.length]!) % 256
    ;[s[i], s[j]] = [s[j]!, s[i]!]
  }
  const p = codes(plain)
  const out: number[] = []
  let i = 0
  j = 0
  for (let n = 0; n < p.length; n++) {
    i = (i + 1) % 256
    j = (j + s[i]!) % 256
    ;[s[i], s[j]] = [s[j]!, s[i]!]
    out.push(s[(s[i]! + s[j]!) % 256]! ^ p[n]!)
  }
  return fromCodes(out)
}

/** 三字节一组转四个码表字符。尾部不足三字节时**少输出一位**，跟标准 base64 的补位规则不同 */
function encodeTable(s: string, table: string): string {
  const r: string[] = []
  const shifts = [18, 12, 6, 0]
  const masks = [0xfc0000, 0x03f000, 0x0fc0, 0x3f]
  for (let i = 0; i < s.length; i += 3) {
    let n: number
    if (i + 2 < s.length) n = (s.charCodeAt(i) << 16) | (s.charCodeAt(i + 1) << 8) | s.charCodeAt(i + 2)
    else if (i + 1 < s.length) n = (s.charCodeAt(i) << 16) | (s.charCodeAt(i + 1) << 8)
    else n = s.charCodeAt(i) << 16
    for (let q = 0; q < 4; q++) {
      const j = shifts[q]!
      if (j === 6 && i + 1 >= s.length) break
      if (j === 0 && i + 2 >= s.length) break
      r.push(table[(n & masks[q]!) >> j]!)
    }
  }
  return r.join('') + '='.repeat((4 - (r.length % 4)) % 4)
}

/** 四个随机字节，掩码由调用方给。抖音自己的脚本就是这么凑熵的 */
function randomList(b: number, c: number, d: number, e: number, f: number, g: number): number[] {
  const r = Math.random() * 10000
  const hi = Math.floor(r) >> 8
  const lo = Math.floor(r) & 255
  return [(lo & b) | d, (lo & c) | e, (hi & b) | f, (hi & c) | g]
}

/**
 * 44 个字节的固定骨架，17 个洞由调用方填。
 * 这些常量（44 / 24 / 239 / 14 / 3 / 1）没有语义，是从平台脚本里照抄的，别动。
 */
const skeleton = (
  a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number,
  j: number, k: number, m: number, n: number, o: number, p: number, q: number, r: number,
): number[] => [
  44, a, 0, 0, 0, 0, 24, b, n, 0, c, d, 0, 0, 0, 1, 0, 239, e, o, f, g,
  0, 0, 0, 0, h, 0, 0, 14, i, j, 0, k, m, 3, p, 1, q, 1, r, 0, 0, 0,
]

/** 一份跟 UA 自洽的浏览器窗口尺寸描述，签名盖住它的长度和内容 */
function browserInfo(platform: string): string {
  const innerW = 1280 + Math.floor(Math.random() * 641)
  const innerH = 720 + Math.floor(Math.random() * 361)
  const outerW = innerW + Math.floor(Math.random() * (1921 - innerW))
  const outerH = innerH + Math.floor(Math.random() * (1081 - innerH))
  return [innerW, innerH, outerW, outerH, 0, Math.random() < 0.5 ? 0 : 30, 0, 0,
    outerW, outerH, outerW, outerH, innerW, innerH, 24, 24, platform].join('|')
}

/**
 * 算一条 query 的 a_bogus。
 *
 * `query` 必须是**已经 urlencode 过**的那一条，而且跟最终发出去的一字不差 ——
 * 签名盖的是字节，编码方式不一致等于签了平台看不到的东西。
 */
export function aBogus(query: string, userAgent: string, platform = 'Win32'): string {
  const uaCode = sm3arr(encodeTable(rc4(userAgent, '\x00\x01\x0e'), TABLE_S3))
  const browser = browserInfo(platform)
  const start = Date.now()
  const end = start + 4 + Math.floor(Math.random() * 5)
  const pa = sm3arr(sm3arr(query + END))
  const ma = sm3arr(sm3arr('GET' + END))

  const body = skeleton(
    (end >>> 24) & 255, pa[21]!, uaCode[23]!,
    (end >>> 16) & 255, pa[22]!, uaCode[24]!,
    (end >>> 8) & 255, end & 255,
    (start >>> 24) & 255, (start >>> 16) & 255, (start >>> 8) & 255, start & 255,
    ma[21]!, ma[22]!,
    Math.floor(end / 4294967296), Math.floor(start / 4294967296),
    browser.length,
  )
  const checksum = body.reduce((x, y) => x ^ y, 0)
  const full = [...body, ...codes(browser), checksum]

  const salt = fromCodes(randomList(170, 85, 1, 2, 5, 45 & 170))
    + fromCodes(randomList(170, 85, 1, 0, 0, 0))
    + fromCodes(randomList(170, 85, 1, 0, 5, 0))
  return encodeTable(salt + rc4(fromCodes(full), 'y'), TABLE_S4)
}

/* ---------------------------------------------------------------- *
 * x-secsdk-web-signature
 * ---------------------------------------------------------------- */

/**
 * 那把常量盐。**按项目分**，这一把是 douyin_web（它的脚本以 project-id 34 加载）。
 * 字节跳动另一个站点用的是另一把。
 */
const SALT = 'A96D855A08C0A9707F8BEF0D9A527E4E'

/** 抖音**签名保护**的接口。名单出自它 SDK 自己的 protectedHost 配置 */
export const SIGNED_PATHS: ReadonlySet<string> = new Set([
  '/aweme/v1/web/aweme/detail/',
  '/aweme/v1/web/aweme/post/',
  '/aweme/v1/web/aweme/favorite/',
  '/aweme/v1/web/mix/aweme/',
  '/aweme/v1/web/tab/feed/',
])

/**
 * 照 JavaScript 的 URLSearchParams.toString() 编码。
 *
 * **不能用 Node 的 encodeURIComponent 直接顶** —— 它把 `*` `-` `.` `_` 也编了，
 * 而 URLSearchParams 把这四个留着不动。我们这条 query 里不会出现空格
 * （全是 id 和固定枚举值），所以只要把那四个还原回去，两边就一字不差。
 * 差一个字节，签名就盖在平台看不到的内容上，回来还是那句 Uifid Not Found。
 */
function encodePair(s: string): string {
  return encodeURIComponent(s)
    .replace(/%2A/g, '*').replace(/%2D/g, '-').replace(/%2E/g, '.').replace(/%5F/g, '_')
}

export type SignedRequest = { query: string; headers: Record<string, string> }

/**
 * 把业务参数签成一条能直接发的 query。
 *
 * `uifid` 和 `timestamp` **是签名内容的一部分**，所以在这儿追加，
 * 调用方不要自己先塞一份进去 —— 追加第二份会算出平台不认的签名。
 */
export function signRequest(
  params: Record<string, string>,
  uifid: string,
  userAgent: string,
  extra: [string, string][] = [],
): SignedRequest {
  const base = [...Object.entries(params), ...extra]
  const withBogus: [string, string][] = [
    ...base,
    ['a_bogus', aBogus(new URLSearchParams(params).toString(), userAgent)],
  ]
  const stamp = String(Math.floor(Date.now() / 1000))
  const covered: [string, string][] = [...withBogus, ['uifid', uifid], ['timestamp', stamp]]
  const query = covered.map(([k, v]) => `${encodePair(k)}=${encodePair(v)}`).join('&')
  const signature = createHash('md5').update(`${uifid}_${stamp}_${SALT}_${query}`).digest('hex')
  return {
    query: `${query}&x-secsdk-web-signature=${signature}`,
    headers: { uifid, 'x-secsdk-web-signature': signature, 'x-secsdk-web-expire': stamp },
  }
}
