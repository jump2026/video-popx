/**
 * 媒体文件的魔数判别、大小上限，以及**按 URL 取一份媒体回来**。
 *
 * 前三样原来住在 `server.ts` 里（`POST /api/uploads` 自己用）。2026-08-25 搬出来，
 * 是因为画布 Agent 的 `add_resource_node` 要用同一套判断，而
 * `agent.ts` → `server.ts` 会成环（`server.ts` 本来就 import `agent.ts`）。
 * 搬的时候一个字节都没改，`server.ts` 那边改成 import。
 */
import { lookup } from 'node:dns/promises'
import { open } from 'node:fs/promises'
import { isIP } from 'node:net'

/**
 * 上传单张图的上限。画布上传、聊天附件统一为 20 MiB；
 * 分辨率不是拒收条件，服务端仍按魔数验格式。
 */
export const MAX_UPLOAD = 20 << 20

/**
 * Agent 对话框附件的统一上限。
 *
 * 这是聊天入口自己的产品边界：图片和视频都只收 20 MB。不要拿它替换上面的
 * 通用图片 20 MB 或下面的画布视频 200 MB，否则会把「聊天附件」和「上传片源」
 * 两条用途完全不同的路绑在一起。
 */
export const MAX_CHAT_UPLOAD = 20 << 20

/**
 * 视频的上限，单独一档。**2026-09-20 从 200 MB 抬到 500 MB**（用户拍板）。
 *
 * 逐帧拉片要人传一段片子进来，聊天附件的 20 MB 上限连一分钟 1080p 都装不下
 * （拉片时用的《白瓷》正片 68.8s / 1280×552 就有 17 MB）。
 *
 * 视频这一支**不进内存**，边收边写临时文件（见 `POST /api/uploads`）：
 * 按 Buffer 收 500 MB，几个人同时传就能把容器撑爆。
 *
 * **公网前面那台 nginx/1.21.5 自己有 `client_max_body_size`**，它才是硬墙，
 * 在 PopX 部署平台那一层，不在本仓库、也不在这台机器上，我们改不到。
 * 09-20 抬这个数的时候它还卡在 50 MB（**50 MB 过、60 MB 回 413**，只收了 393 KB
 * 就掐断），所以当时这儿写着「光抬没用」。**用户后来去把它也抬了**：
 * 2026-09-23 重测，**524288000 字节（正好 500 MiB）过、524288001 回 413** ——
 * 两边现在是同一个数，这一档终于是真的。
 *
 * 分片路（`MAX_UPLOAD_CHUNK` / `POST /api/uploads/chunk`）还是要走，但**理由换了**：
 * 不再是「一发过不去」，是「一发活太久」，见那个常量上面。
 */
export const MAX_VIDEO_UPLOAD = 2048 * 1024 * 1024
/*
 * **2026-10-15 抬到 2 GB**（用户拍板，同时本机改成只做临时中转：处理完、已在云上的本机副本两小时后删，见 local-cache.ts）。
 * 上面那道 nginx 500 MiB 管的是**单个请求体**，视频走 16 MB 分片根本碰不到它，所以这一档不用再跟它对齐。
 * **别写成 `2048 << 20`**：位移按 32 位有符号整数算，2^31 是负数，上限会变成 -2147483648、一个字节都传不上来。
 */

/**
 * 分片上传时一片多大。
 *
 * **它现在管的是时间，不是体积。** 2026-09-23 实测反代既不卡 500 MiB
 * 也不卡时长（400 MB 拖到 409 秒照样通），一发传完真正输在**它要活好几分钟**：
 * 那几分钟里我们发一次版（重启 30–45 秒）就把整份掐掉从头再来，
 * 而且反代缓冲完整个请求体才转给我们，缓冲期间一点进度都报不出来。
 *
 * 16 MB 在家用上行（1 MB/s 上下）约等于**一片十几秒**：重启最多废掉一片，
 * 进度条十几秒动一格。调大就往「一发几分钟」那个老问题退，
 * 调小则往返次数和每次的鉴权开销都上去。顺带它还留着对 413 的余量 ——
 * 哪天平台把 `client_max_body_size` 调回 20 MB，分片这条路自己还活着。
 */
export const MAX_UPLOAD_CHUNK = 16 << 20

/**
 * 音频的上限，又单独一档。
 *
 * 64 MB 不是拍脑袋：`domain/audio-edit.ts` 的 `replaceAudioNode` 早就用这个数了，
 * 这里跟它取齐，免得同一份 mp3「换源能进、拖进画布进不来」。
 * 一段 176 秒的 320kbps mp3 是 4.2 MB（根目录那份测试文件），64 MB 够装一小时出头的立体声。
 */
export const MAX_AUDIO_UPLOAD = 64 << 20

/** 按魔数认图片格式；不是图片返回 null。跟 `generate.ts` 的 `sniffExt` 同一套判断 */
export function sniffImage(b: Buffer): string | null {
  if (b[0] === 0x89 && b[1] === 0x50) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif'
  return null
}

/**
 * 按魔数认视频容器；不是视频返回 null。
 *
 * 只认这三种：ffmpeg 吃得下、`<video>` 也放得出。别看到 `ftyp` 就一律当 mp4 ——
 * 苹果那边导出来的是 `qt  ` 品牌的 mov，扩展名给错了 Content-Type 就跟着错。
 *
 * 认不出格式的一律拒，理由跟图片那条一样：这个目录里的东西会被 ffmpeg 拿去切，
 * 收一个「其实是压缩包」的文件进来，只会在拉片时变成一条看不懂的报错。
 */
export function sniffVideo(b: Buffer): string | null {
  if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp') {
    return b.toString('latin1', 8, 12).startsWith('qt') ? 'mov' : 'mp4'
  }
  // Matroska / WebM 的 EBML 头
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm'
  return null
}

/**
 * 按魔数认音频容器；不是音频返回 null。
 *
 * 这几条判断**不是新写的**，是把 `domain/audio-edit.ts` 的 `replaceAudioNode` 里
 * 内联的那一串三元表达式抽出来的。抽出来的理由跟本文件开头那段一样：
 * 画布上传、换源、以后的 Agent 工具要用同一套判断，散在几处迟早判出几个结果。
 *
 * mp3 有两种起手：`ID3` 标签头，或者直接是帧同步 `0xFF 0xEx`（高 11 位全 1）。
 * **只认 `ID3` 会漏掉一大批没写标签的文件**，两条都要。
 *
 * m4a / aac 走的是 `ftyp` 那套盒子，跟 mp4 撞头 —— 它会先被 `sniffVideo` 认成 mp4，
 * 这里**故意不抢**：真正分得开的是 `ftyp` 后面的品牌（`M4A `），
 * 而那跟「拿前 12 字节定格式」的收流写法冲突。拖一个 m4a 进来会落成视频卡，
 * 这是**已知并登记在案**的缺口，不是漏判。
 */
export function sniffAudio(b: Buffer): string | null {
  if (b.length < 4) return null
  const a4 = b.toString('latin1', 0, 4)
  if (a4 === 'RIFF' && b.length >= 12 && b.toString('latin1', 8, 12) === 'WAVE') return 'wav'
  if (a4.startsWith('ID3')) return 'mp3'
  if (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) return 'mp3'
  if (a4 === 'fLaC') return 'flac'
  if (a4 === 'OggS') return 'ogg'
  return null
}

/** 图和视频都认，回 `{ext, kind}`。两边都认不出就是 null */
export function sniffMedia(b: Buffer): { ext: string; kind: 'image' | 'video' } | null {
  const img = sniffImage(b)
  if (img) return { ext: img, kind: 'image' }
  const vid = sniffVideo(b)
  if (vid) return { ext: vid, kind: 'video' }
  return null
}

/**
 * 图、视频、**音频**都认。`POST /api/uploads` 专用。
 *
 * 为什么不直接把 `'audio'` 并进上面那个 `sniffMedia`：它有五个调用方，
 * 其中两个拿 `kind` 当**业务分类**用 —— `safeRef` 拿它判「这是不是一段能当参考的片子」，
 * 素材库入库那条拿它当 `mediaAssets.kind` 写进库。让 `sniffMedia` 多回一种 kind，
 * 等于让一份 mp3 悄悄变成「可以拿去当视频参考」，或者素材库里一条 kind 不认识的记录。
 * **多一个函数比多一种返回值安全**，所以这儿只是在外面包一层。
 */
export function sniffUpload(b: Buffer): { ext: string; kind: 'image' | 'video' | 'audio' } | null {
  const m = sniffMedia(b)
  if (m) return m
  const au = sniffAudio(b)
  return au ? { ext: au, kind: 'audio' } : null
}

/* ------------------------------------------------------------------ *
 * 按 URL 取一份媒体回来
 *
 * 只有一个调用方：画布 Agent 的 `add_resource_node`。它存在的理由是
 * **画布 Agent 传不了本地文件** —— 它手边只有画布，没有用户的盘。
 *
 * 另外两个入口不需要这条路，那是**正当的不对齐**：用户自带的 AI 和本机 CLI
 * 都能自己 `curl` 下来再 `POST /api/uploads`，多这一层只是多一个洞。
 *
 * ---- 为什么这一段要这么小心 ----
 *
 * 这是整套软件里**唯一一处「服务器按外人给的地址主动发请求」**，
 * 而给地址的是一个语言模型 —— 它会照着用户贴进来的任何一段字去构造 URL。
 * 典型的坏结局是 SSRF：`http://127.0.0.1:5178/api/...` 打回我们自己、
 * `http://169.254.169.254/…` 去摸云厂商的元数据（那里面是密钥）、
 * `http://10.0.0.x/` 去扫内网。这些请求会**带着服务器的身份**发出去，
 * 而防火墙从内部看是敞开的。
 *
 * 所以四道闸，一道都不能省：
 *   1. 只认 http / https。`file:` `data:` `gopher:` 这些一律不收。
 *   2. **先把主机名解成 IP，再判是不是私网**。只按字符串黑名单挡
 *      （挡 "localhost"、挡 "127."）是挡不住的 —— 攻击者注册一个
 *      公网域名解析到 127.0.0.1 就绕过去了，这叫 DNS rebinding 的静态版本。
 *   3. **重定向自己跟，每一跳都重新验一遍**。`fetch` 默认自动跟随，
 *      那样第一跳是公网、第二跳跳进内网，我们一个字都看不见。
 *   4. 大小和时间都封顶，边收边数。`Content-Length` 是对方随口说的，
 *      不能拿它当依据 —— 真正管用的是收到第几个字节时喊停。
 *
 * 认不认得出格式仍旧只看**魔数**，不看 `Content-Type` 也不看扩展名：
 * 那两样同样是对方说了算的（和 `POST /api/uploads` 那条一个口径）。
 * ------------------------------------------------------------------ */

/** 跟几跳重定向。3 跳足够绕过 CDN 那一两层，再多就是对方在遛我们 */
const MAX_HOPS = 3
/** 整趟的墙上时间上限。取一张参考图而已，不该等到用户以为卡死 */
const FETCH_TIMEOUT_MS = 20_000

/**
 * 这个 IP 是不是「不该从服务器去访问」的那种。
 *
 * 覆盖 IPv4 的私网 / 环回 / 链路本地（含 169.254 那段元数据地址）/ 保留段，
 * 和 IPv6 的环回、唯一本地地址、链路本地，外加 IPv4-mapped IPv6
 * （`::ffff:127.0.0.1` 这种写法能骗过只判 v6 的检查）。
 */
export function isPrivateAddr(ip: string): boolean {
  const v = isIP(ip)
  if (v === 4) {
    const p = ip.split('.').map(Number)
    const [a, b] = [p[0]!, p[1]!]
    if (a === 10 || a === 127 || a === 0) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 169 && b === 254) return true    // 链路本地，云元数据就在这一段
    if (a === 100 && b >= 64 && b <= 127) return true  // CGNAT
    if (a >= 224) return true                  // 组播和保留段
    return false
  }
  if (v !== 6) return true                     // 解析不出来的一律当危险
  const s = ip.toLowerCase()
  /*
   * IPv4-mapped 写法，取出后半截按 v4 再判一遍。
   *
   * **两种形状都要认。** 原来这儿只有点分那一种（`::ffff:127.0.0.1`），
   * 而 2026-09-16 实测：`new URL('http://[::ffff:127.0.0.1]/')` 的 `hostname`
   * 是 **`[::ffff:7f00:1]`** —— Node 会把它规范化成十六进制组，
   * 点分那条正则一个都匹配不上，于是环回地址**从这道闸底下走过去了**
   * （症状是最后报一句 `fetch failed`，看着像网络不通，其实是漏判）。
   */
  const mapped = s.match(/^::ffff:(?:0:)?(.+)$/)
  if (mapped) {
    const tail = mapped[1]!
    if (isIP(tail) === 4) return isPrivateAddr(tail)
    const hex = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
    if (hex) {
      const hi = parseInt(hex[1]!, 16)
      const lo = parseInt(hex[2]!, 16)
      return isPrivateAddr(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
    }
    return true    // 认不出后半截是什么的，按危险处理
  }
  if (s === '::' || s === '::1') return true
  if (s.startsWith('fc') || s.startsWith('fd')) return true   // 唯一本地
  if (s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb')) return true
  return false
}

/** 一条 URL 能不能取。回 null 表示能，回字符串是**说给模型听的**拒绝理由 */
async function whyNot(u: URL): Promise<string | null> {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return `只收 http / https 的地址，这条是 ${u.protocol.replace(':', '')}`
  }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  // 本身就是字面 IP 的直接判；是域名的先解析 —— 域名解到内网是最常见的绕法
  if (isIP(host)) return isPrivateAddr(host) ? `${host} 是内网地址，取不了` : null
  let addrs: { address: string }[]
  try {
    addrs = await lookup(host, { all: true })
  } catch {
    return `这个域名解析不了：${host}`
  }
  if (!addrs.length) return `这个域名解析不出地址：${host}`
  // **有一个落在内网就整条拒**，不是「挑一个公网的用」：
  // 同一个域名同时解出公网和内网地址，本身就是 rebinding 的形状
  const bad = addrs.find((a) => isPrivateAddr(a.address))
  return bad ? `${host} 解析到内网地址（${bad.address}），取不了` : null
}

export type RemoteMedia = { bytes: Buffer; ext: string; kind: 'image' | 'video' | 'audio' }

/**
 * 取东西回来时能拧的三颗旋钮。三颗全是可选的，一颗都不传就是原来那套默认行为。
 *
 * 2026-09-16 加的，为的是「从链接导入」那条路（`pipeline/link-source.ts`）：
 *
 * - `headers`：B 站的 CDN 认 `Referer: https://www.bilibili.com/`，不带就是 403。
 *   这一栏**只由我们自己的平台适配代码填**（那边是写死的常量），
 *   不接受从 HTTP 请求体里透传进来的值 —— 让外部随手往服务器发出的请求里塞头，
 *   等于在四道闸旁边开一扇没人看的窗。
 * - `timeoutMs`：默认 20 秒是按「取一张参考图」定的，下一段几十 MB 的视频不够。
 * - `maxBytes`：默认按最宽的那档（视频 200 MB）收。B 站 dash 的音频轨只有几 MB，
 *   给它一个小上限，坏掉的地址就不会先白下两百兆再报错。
 */
export type FetchOpts = {
  headers?: Record<string, string>
  timeoutMs?: number
  maxBytes?: number
  /** 收到多少字节就报一次（链接导入的任务进度用）。total 是对方报的 Content-Length，没报就是 null */
  onProgress?: (got: number, total: number | null) => void
  /** 外面要停（链接导入的任务被取消）。停了抛「已取消」 */
  signal?: AbortSignal
}

/** 外面的 signal 停了，里面这一发也停；返回解绑函数 */
function follow(outer: AbortSignal | undefined, inner: AbortController): () => void {
  if (!outer) return () => {}
  if (outer.aborted) { inner.abort(); return () => {} }
  const stop = () => inner.abort()
  outer.addEventListener('abort', stop, { once: true })
  return () => outer.removeEventListener('abort', stop)
}

/** 三样都认不出时说的那句话。原来这段字面量在下面重复了两处，抽出来免得改一处漏一处 */
const UNKNOWN_KIND =
  '这个地址回来的三样都不是：图片（png/jpg/webp/gif）、视频（mp4/mov/webm）、音频（mp3/wav/flac/ogg）'

/**
 * 四道闸 + 手动跟跳，拿到第一个不是跳转的响应。**这是整套软件里唯一一处
 * 「服务器按外人给的地址主动发请求」的实现**，上面那段长注释讲的就是它。
 * 收进内存的 `fetchGuarded` 和落进文件的 `fetchRemoteToFile` 都从这儿开门，闸只写这一份。
 */
async function openGuarded(raw: string, opts: FetchOpts, signal: AbortSignal): Promise<Response> {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new Error(`这不是一条完整的网址：${raw.slice(0, 120)}。要带 https:// 开头`)
  }
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const no = await whyNot(u)
    if (no) throw new Error(no)
    // redirect: 'manual' 是这一段的关键：自动跟随等于第 2 跳完全不设防
    const r = await fetch(u, {
      redirect: 'manual',
      signal,
      headers: { accept: '*/*', ...opts.headers },
    })
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location')
      if (!loc) throw new Error(`对方回了 ${r.status} 重定向但没给新地址`)
      u = new URL(loc, u)     // 相对跳转也要还原成绝对地址，下一轮重新验
      continue
    }
    if (!r.ok) throw new Error(`取不到这个地址：HTTP ${r.status}`)
    if (!r.body) throw new Error('对方没回内容')
    return r
  }
  throw new Error(`重定向超过 ${MAX_HOPS} 跳，不跟了`)
}

/**
 * 收一份东西进内存（`fetchRemoteMedia` / `fetchRemoteBytes` 走这条）。
 *
 * `sniff` 决定收流的时候认不认格式：
 *
 * - `true`（`fetchRemoteMedia` 走这条）：边收边嗅魔数，认不出**立刻停** ——
 *   后面的字节改变不了魔数，没道理收完整个文件再说「这不是图」。
 *   认出来之后按那一类的上限收紧 `cap`。
 * - `false`（`fetchRemoteBytes` 走这条）：只按 `maxBytes` 封顶，不判类型。
 *   B 站 dash 的音视频轨是裸 fmp4 分片，两条**都**以 `ftyp` 起手，
 *   `sniffVideo` 会把音频轨也认成「视频」—— 合轨之前根本不该做这个判断，
 *   做了只会拿到一个错的 kind，然后按它去决定收多少字节。
 */
async function fetchGuarded(
  raw: string,
  sniff: boolean,
  opts: FetchOpts = {},
): Promise<{ bytes: Buffer; media: { ext: string; kind: 'image' | 'video' | 'audio' } | null }> {
  const hardCap = opts.maxBytes ?? MAX_VIDEO_UPLOAD
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? FETCH_TIMEOUT_MS)
  const unfollow = follow(opts.signal, ac)
  try {
    const res = await openGuarded(raw, opts, ac.signal)

    /*
     * 边收边数。`Content-Length` 只拿来**提前拒**明显超标的，
     * 不能拿它当依据 —— 它是对方随口说的，可以谎报成 1 也可以干脆不给。
     * 真正管用的是下面那句「收到第几个字节时喊停」。
     */
    const declared = Number(res.headers.get('content-length') ?? 0)
    if (declared > hardCap) {
      throw new Error(`这个文件 ${(declared / (1 << 20)).toFixed(0)} MB，超过 ${Math.round(hardCap / 1048576)} MB 上限`)
    }
    const chunks: Buffer[] = []
    let got = 0
    let cap = hardCap                   // 还没认出是哪一类之前先按宽的那档收
    let sniffed: { ext: string; kind: 'image' | 'video' | 'audio' } | null = null
    for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
      const b = Buffer.from(c)
      chunks.push(b)
      got += b.length
      opts.onProgress?.(got, declared || null)
      if (sniff && !sniffed && got >= 16) {
        sniffed = sniffUpload(Buffer.concat(chunks, Math.min(got, 64)))
        // 认不出来就不用再收了 —— 后面的字节改变不了魔数
        if (!sniffed) throw new Error(UNKNOWN_KIND)
        // 认出来了就按那一类收紧，但**不越过调用方给的硬顶**
        cap = Math.min(hardCap, sniffed.kind === 'video' ? MAX_VIDEO_UPLOAD
          : sniffed.kind === 'audio' ? MAX_AUDIO_UPLOAD : MAX_UPLOAD)
      }
      if (got > cap) {
        const which = !sniff ? '' : sniffed?.kind === 'video' ? '（视频那一档）'
          : sniffed?.kind === 'audio' ? '（音频那一档）' : '（图片那一档）'
        throw new Error(`这个文件超过 ${Math.round(cap / 1048576)} MB 上限${which}，收到一半停了`)
      }
    }
    const bytes = Buffer.concat(chunks)
    if (!bytes.length) throw new Error('取回来是空的')
    if (!sniff) return { bytes, media: null }
    const media = sniffed ?? sniffUpload(bytes)
    if (!media) throw new Error(UNKNOWN_KIND)
    return { bytes, media }
  } catch (err) {
    if (opts.signal?.aborted) throw new Error('已取消')
    throw err
  } finally {
    clearTimeout(timer)
    unfollow()
  }
}

/**
 * 取一份媒体回来。取不到就抛 `Error`，消息是**直接能给模型看**的那种口气。
 *
 * 不落盘、不建节点 —— 那两件事归调用方，这儿只负责「把字节安全地拿回来」。
 */
export async function fetchRemoteMedia(raw: string, opts: FetchOpts = {}): Promise<RemoteMedia> {
  const got = await fetchGuarded(raw, true, opts)
  // sniff 走的那条路上认不出格式在收流时就抛了，这句只是让类型收敛，不是运行时的分支
  if (!got.media) throw new Error(UNKNOWN_KIND)
  return { bytes: got.bytes, ext: got.media.ext, kind: got.media.kind }
}

/**
 * 同样过四道闸，但**不判这是什么东西**，原样把字节给你。
 *
 * 只给「取回来之后还要再加工一道」的场景用。原来的调用方是 B 站 dash 的音视频分片 ——
 * 那两片单独拿出来都不是能播的文件，得 ffmpeg 合过才是。拿 `fetchRemoteMedia` 去下它们，
 * 会在「这是图还是视频」这个此刻没有意义的问题上得出一个错误答案。
 * 2026-10-13 起 dash 轨改走下面的 `fetchRemoteToFile`（上限到 2 GB，不能再进内存），这儿眼下没人调。
 *
 * 少了魔数那道判断，**`maxBytes` 就是唯一的上限**，调用方该按自己知道的
 * 实际体量给一个数，别指望默认值替你把关。
 */
export async function fetchRemoteBytes(raw: string, opts: FetchOpts = {}): Promise<Buffer> {
  return (await fetchGuarded(raw, false, opts)).bytes
}

/**
 * 跟 `fetchRemoteBytes` 一样过四道闸、不判类型，但**边收边写进 `dest`**，不进内存。
 *
 * 给 B 站 dash 轨用（2026-10-13）：免登录开到 1080P、一条链接上限抬到 2 GB 之后，
 * 整段收进 Buffer 几个人同时导就能把容器撑爆 —— 跟 `POST /api/uploads` 视频那一支
 * 不进内存是同一个理由。`maxBytes` 必须给：这条路上它是唯一的上限。
 * 写了一半失败的文件不删，留给调用方连临时目录一起收。返回实收字节数。
 */
export async function fetchRemoteToFile(raw: string, dest: string, opts: FetchOpts & { maxBytes: number }): Promise<number> {
  const mb = (n: number) => Math.round(n / (1 << 20))   // 别用 >> 20：2 GB 越过 int32，移位会变成负数
  const ms = opts.timeoutMs ?? FETCH_TIMEOUT_MS
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), ms)
  const unfollow = follow(opts.signal, ac)
  const fh = await open(dest, 'w')
  try {
    const res = await openGuarded(raw, opts, ac.signal)
    const declared = Number(res.headers.get('content-length') ?? 0)
    if (declared > opts.maxBytes) throw new Error(`这个文件 ${mb(declared)} MB，超过 ${mb(opts.maxBytes)} MB 上限`)
    let got = 0
    for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
      got += c.length
      if (got > opts.maxBytes) throw new Error(`这个文件超过 ${mb(opts.maxBytes)} MB 上限，收到一半停了`)
      await fh.write(c)
      opts.onProgress?.(got, declared || null)
    }
    if (!got) throw new Error('取回来是空的')
    return got
  } catch (err) {
    if (opts.signal?.aborted) throw new Error('已取消')
    if (ac.signal.aborted) throw new Error(`${Math.round(ms / 60_000)} 分钟没下完，停了。对方 CDN 可能正慢，过一会儿再试`)
    throw err
  } finally {
    clearTimeout(timer)
    unfollow()
    await fh.close()
  }
}
