/**
 * 往资源库里入一批图：
 *
 *   node scripts/library/import.ts <压缩包或目录> [--batch 300英雄·第一批] [--style 动漫] [--dry]
 *
 * 文件名就是条目：「角色名（作品名）.png」。半角括号也认；没有括号就整个当名字、作品空着。
 * 文件名里不能写冒号，大家习惯用下划线顶（「Re_从零开始…」），入库时改回冒号。
 *
 * 做的事：按内容 sha256 起 id（同一张图入几次都是一个）→ 原图放进 data/library/ → 四档预览 + 32 像素占位图一次做完 →
 * 合进 data/library/index.json（同 id 的保留首次入库时间，名字 / 作品 / 批次以这次为准）。
 * --dry 只列解析结果，不写盘 —— 新一批先看一眼名字拆得对不对。
 *
 * 带 DATA_DIR 就写到那儿（预演实例），不带写 ./data。不碰数据库。
 */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { inflateRawSync } from 'node:zlib'
import { config } from '../../src/config.ts'
import { LIB_TIERS, libDir, libTierRel, readLibIndex, writeLibIndex, type LibItem } from '../../src/domain/library-store.ts'

const run = promisify(execFile)
const args = process.argv.slice(2)
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const src = args.find((a, i) => !a.startsWith('--') && !['--batch', '--style'].includes(args[i - 1] ?? ''))
if (!src) throw new Error('用法：node scripts/library/import.ts <压缩包或目录> [--batch 名字] [--style 动漫] [--dry]')
const dry = args.includes('--dry')
const batch = opt('--batch') ?? basename(src, extname(src))
const style = opt('--style') ?? '动漫'
const EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])

/**
 * 读压缩包。自己解中央目录，不装库也不调 unzip：只要存储和 deflate 两种，四十行的事（同 src/zip.ts 的理由）。
 * 文件名没打 UTF-8 标记的按 GBK 解 —— 中文 Windows 自带的「发送到压缩文件」打出来的就是这种，按 UTF-8 解全是乱码。
 */
function* zipEntries(buf: Buffer): Generator<{ name: string; data: () => Buffer }> {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('不是 zip（找不到中央目录）')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const gbk = new TextDecoder('gbk')
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('中央目录坏了')
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20)
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), at = buf.readUInt32LE(p + 42)
    const raw = buf.subarray(p + 46, p + 46 + nlen)
    const name = flags & 0x800 ? raw.toString('utf8') : gbk.decode(raw)
    p += 46 + nlen + elen + clen
    if (name.endsWith('/')) continue
    yield {
      name,
      data: () => {
        const off = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28)
        const body = buf.subarray(off, off + size)
        if (method === 0) return Buffer.from(body)
        if (method === 8) return inflateRawSync(body)
        throw new Error(`${name}：不认识的压缩方式 ${method}`)
      },
    }
  }
}

function* dirEntries(dir: string): Generator<{ name: string; data: () => Buffer }> {
  for (const f of readdirSync(dir, { recursive: true }) as string[]) {
    const full = join(dir, f)
    if (statSync(full).isFile()) yield { name: f, data: () => readFileSync(full) }
  }
}

/** 「角色名（作品名）」→ 两段。下划线改回冒号 */
function parse(file: string): { name: string; work: string } {
  const stem = basename(file, extname(file)).replace(/_/g, ':').trim()
  const m = /^(.+?)\s*[（(](.+)[）)]$/.exec(stem)
  return m ? { name: m[1]!.trim(), work: m[2]!.trim() } : { name: stem, work: '' }
}

async function dims(full: string, head: Buffer): Promise<{ w: number; h: number }> {
  if (head.readUInt32BE(0) === 0x89504e47) return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) }
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', full])
  const [w, h] = stdout.trim().split(',').map(Number)
  return { w: w!, h: h! }
}

async function webp(full: string, out: string, w: number, quality: number) {
  await run('ffmpeg', ['-y', '-v', 'error', '-threads', '1', '-i', full, '-vf', `scale=min(${w}\\,iw):-2:flags=${w <= 64 ? 'area' : 'lanczos'}`,
    '-c:v', 'libwebp', '-quality', String(quality), '-frames:v', '1', out])
}

const entries = [...(statSync(src).isDirectory() ? dirEntries(src) : zipEntries(readFileSync(src)))]
  .filter((e) => EXT.has(extname(e.name).toLowerCase()))
if (!entries.length) throw new Error('里面一张图都没有（认 png / jpg / webp）')

const dir = libDir(config.dataDir)
const index = readLibIndex(config.dataDir)
const byId = new Map(index.items.map((x) => [x.id, x]))
if (!dry) mkdirSync(join(dir, 't'), { recursive: true })

let fresh = 0, same = 0
const queue = [...entries]
const worker = async () => {
  for (let e = queue.shift(); e; e = queue.shift()) {
    const { name, work } = parse(e.name)
    if (dry) { console.log(`${name}\t${work || '（没有作品）'}`); continue }
    const data = e.data()
    const id = createHash('sha256').update(data).digest('hex').slice(0, 12)
    const ext = extname(e.name).toLowerCase().replace('.jpeg', '.jpg')
    const file = `library/${id}${ext}`
    const full = resolve(config.dataDir, file)
    if (!existsSync(full)) writeFileSync(full, data)
    for (const w of LIB_TIERS) {
      const out = resolve(config.dataDir, libTierRel(id, w))
      if (!existsSync(out)) await webp(full, out, w, w >= 1024 ? 82 : 80)
    }
    const old = byId.get(id)
    const ph = old?.ph ?? await (async () => {
      const tmp = resolve(dir, `t/.ph-${id}.webp`)
      await webp(full, tmp, 32, 30)
      const b64 = readFileSync(tmp).toString('base64')
      await run('rm', ['-f', tmp])
      return 'data:image/webp;base64,' + b64
    })()
    const { w, h } = old ? { w: old.w, h: old.h } : await dims(full, data.subarray(0, 24))
    byId.set(id, { id, name, work, file, w, h, bytes: data.length, ph, batch, style, added: old?.added ?? Date.now() } satisfies LibItem)
    old ? same++ : fresh++
    if ((fresh + same) % 20 === 0) console.log(`…${fresh + same} / ${entries.length}`)
  }
}
await Promise.all(Array.from({ length: 4 }, worker))
if (dry) process.exit(0)

const items = [...byId.values()]
const version = createHash('sha1').update(items.map((x) => x.id + x.name + x.work + x.style).sort().join('|')).digest('hex').slice(0, 10)
writeLibIndex(config.dataDir, { version, updatedAt: Date.now(), items })
console.log(`入库完成：新 ${fresh}、已有 ${same}，库里共 ${items.length} 条，版本 ${version}（${dir}）`)
