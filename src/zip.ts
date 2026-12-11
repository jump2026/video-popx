import { createReadStream } from 'node:fs'
import { once, type EventEmitter } from 'node:events'
import { crc32 } from 'node:zlib'

/**
 * 流式 ZIP 打包。零依赖，只用 `node:zlib` 的 crc32。
 *
 * 为什么自己写而不是装个库：这台服务的 `package.json` 里一个运行时依赖都没有，
 * 而这件事的全部难度就是**记住字节偏移量**——写下来一次比长期背一个依赖便宜。
 *
 * 三个决定，都不是随手定的：
 *
 * 1. **全部用「存储」（method 0），一个字节都不压。**
 *    要装的东西是 png / mp4 —— 已经压过一轮了，再 deflate 一遍通常只省 1~2%，
 *    却要把几百 MB 过一遍 CPU。清单那点文本也一起存着，省下一条分支。
 *
 * 2. **用数据描述符（general purpose bit 3），不预读文件算 CRC。**
 *    CRC 要读完整个文件才知道，而我们不想为了它把每个文件读两遍。
 *    办法是本地头里把 crc/大小都写 0、置 bit 3，数据写完再补一个 16 字节的描述符。
 *    中央目录里写的是**真值** —— 所有解压工具都以中央目录为准，这是标准做法。
 *
 * 3. **大小可以事先精确算出（`zipSize`），所以带 Content-Length。**
 *    存储模式下压缩后大小 == 原始大小，每段的开销都是常数，
 *    于是浏览器能显示真实进度条和剩余时间，而不是转一个不知道要转多久的圈。
 *
 * 不支持 Zip64：单文件或总量 ≥ 4 GB 时字段会溢出，得到一个坏包。
 * 所以调用方**必须**先用 `zipTooBig()` 挡一道，宁可拒绝也不能给出坏包。
 */

/** 一条要装进去的东西。`file` 是磁盘路径，`data` 是内存里的内容，二选一。 */
export interface ZipEntry {
  /** 包内路径，用 `/` 分隔。会按 UTF-8 编码，中文没问题（置了 bit 11） */
  name: string
  /** 磁盘上的绝对路径 */
  file?: string
  /** 直接给内容（清单文件走这条） */
  data?: Buffer
  /** 字节数。给了 `file` 时由调用方 stat 出来传进来 —— 这里不做 IO，好让大小能先算 */
  size: number
  /** 修改时间（毫秒）。写进 ZIP 的 DOS 时间戳 */
  mtime: number
}

const LOCAL = 30
const DESC = 16
const CENTRAL = 46
const EOCD = 22
/** bit 3 = 数据描述符在后面；bit 11 = 文件名是 UTF-8 */
const FLAGS = 0x0808
const LIMIT = 0xffffffff

const nameLen = (e: ZipEntry) => Buffer.byteLength(e.name, 'utf8')

/** 打出来的包会有多大。存储模式下这是精确值，可以直接当 Content-Length */
export function zipSize(entries: ZipEntry[]): number {
  let n = EOCD
  for (const e of entries) n += LOCAL + nameLen(e) + e.size + DESC + CENTRAL + nameLen(e)
  return n
}

/** 超了 32 位字段就装不下。返回非空字符串 = 不能打，字符串是给用户看的原因 */
export function zipTooBig(entries: ZipEntry[]): string | null {
  const big = entries.find((e) => e.size > LIMIT)
  if (big) return `「${big.name}」单个文件超过 4 GB，这个格式装不下`
  if (zipSize(entries) > LIMIT) {
    const gb = (zipSize(entries) / 1073741824).toFixed(1)
    return `一共 ${gb} GB，超过 4 GB 就装不进一个 ZIP 了。分档下载，或者单独下成片`
  }
  return null
}

/**
 * DOS 时间戳。1980 年以前的时间会被截到 1980-01-01 ——
 * 那是这个格式能表示的最早时刻，硬塞会得到一个负数年份。
 */
function dosTime(ms: number): { time: number; date: number } {
  const d = new Date(ms)
  const y = Math.max(1980, d.getFullYear())
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

function localHeader(e: ZipEntry): Buffer {
  const name = Buffer.from(e.name, 'utf8')
  const b = Buffer.alloc(LOCAL + name.length)
  const t = dosTime(e.mtime)
  b.writeUInt32LE(0x04034b50, 0)
  b.writeUInt16LE(20, 4) // 需要 2.0 才能解
  b.writeUInt16LE(FLAGS, 6)
  b.writeUInt16LE(0, 8) // 存储
  b.writeUInt16LE(t.time, 10)
  b.writeUInt16LE(t.date, 12)
  // crc / 压缩后 / 原始大小三格留空，真值在后面的数据描述符和中央目录里
  b.writeUInt16LE(name.length, 26)
  b.writeUInt16LE(0, 28)
  name.copy(b, LOCAL)
  return b
}

function descriptor(crc: number, size: number): Buffer {
  const b = Buffer.alloc(DESC)
  b.writeUInt32LE(0x08074b50, 0)
  b.writeUInt32LE(crc >>> 0, 4)
  b.writeUInt32LE(size, 8)
  b.writeUInt32LE(size, 12)
  return b
}

function centralHeader(e: ZipEntry, crc: number, offset: number): Buffer {
  const name = Buffer.from(e.name, 'utf8')
  const b = Buffer.alloc(CENTRAL + name.length)
  const t = dosTime(e.mtime)
  b.writeUInt32LE(0x02014b50, 0)
  b.writeUInt16LE(0x031e, 4) // 由 Unix 上的 3.0 生成
  b.writeUInt16LE(20, 6)
  b.writeUInt16LE(FLAGS, 8)
  b.writeUInt16LE(0, 10)
  b.writeUInt16LE(t.time, 12)
  b.writeUInt16LE(t.date, 14)
  b.writeUInt32LE(crc >>> 0, 16)
  b.writeUInt32LE(e.size, 20)
  b.writeUInt32LE(e.size, 24)
  b.writeUInt16LE(name.length, 28)
  // 外部属性 0644 << 16，不然有些工具解出来的文件没有读权限
  b.writeUInt32LE(0o644 << 16, 38)
  b.writeUInt32LE(offset, 42)
  name.copy(b, CENTRAL)
  return b
}

/**
 * 打包写到哪儿去。
 *
 * 原来直接写 HTTP 的响应对象，因为只有那条路会打包。
 * 2026-08-26 本机 CLI 也要打包（`pop zip`），它写的是个 `WriteStream` ——
 * 两者共同的那一小撮成员就是下面这四个，收窄成结构类型比传个响应对象的替身干净。
 */
export interface ZipSink extends EventEmitter {
  write(b: Buffer): boolean
  end(): void
  readonly writableEnded: boolean
  readonly destroyed: boolean
}

/** 背压：`write` 返回 false 就等 drain。不等的话几百 MB 会全堆在内存里 */
async function put(res: ZipSink, b: Buffer) {
  if (!res.write(b)) await once(res, 'drain')
}

/**
 * 把这些东西打成 ZIP 写进 `res`。调用方负责先写好响应头。
 *
 * 中途客户端断开就停 —— 剩下的文件不必再读一遍盘。
 * 已经写出去的半个包对用户来说就是一次失败的下载，重下即可。
 */
export async function streamZip(res: ZipSink, entries: ZipEntry[]): Promise<void> {
  const central: Buffer[] = []
  let offset = 0

  for (const e of entries) {
    if (res.writableEnded || res.destroyed) return
    const head = localHeader(e)
    await put(res, head)
    const start = offset
    offset += head.length

    let crc = 0
    if (e.data) {
      crc = crc32(e.data)
      await put(res, e.data)
      offset += e.data.length
    } else if (e.file) {
      for await (const chunk of createReadStream(e.file)) {
        const buf = chunk as Buffer
        crc = crc32(buf, crc)
        await put(res, buf)
        offset += buf.length
        if (res.destroyed) return
      }
    }
    await put(res, descriptor(crc, e.size))
    offset += DESC
    central.push(centralHeader(e, crc, start))
  }

  const dir = Buffer.concat(central)
  await put(res, dir)

  const end = Buffer.alloc(EOCD)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  await put(res, end)
  res.end()
}

/**
 * 给 `Content-Disposition` 用的文件名。
 *
 * 两个都要给：`filename=` 是只认 ASCII 的老浏览器的兜底，
 * `filename*=` 才是中文真正生效的那个（RFC 5987）。
 *
 * **换行和引号必须剥掉** —— 文件名里混进 `\r\n` 就是一次响应头注入，
 * 而这里的名字有一半来自用户填的片名。
 */
export function contentDisposition(name: string): string {
  const clean = name.replace(/[\r\n"\\]+/g, '_').trim() || 'download'
  const ascii = clean.replace(/[^\x20-\x7e]+/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`
}
