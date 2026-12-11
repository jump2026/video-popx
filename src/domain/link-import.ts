/**
 * 「从链接导入素材」的编排层：**解析 → 下载 → 合轨 → 落盘**。
 *
 * 认平台那一层在 `pipeline/link-source.ts`（只解析，不碰网络之外的东西），
 * 下载那一层在 `pipeline/media.ts`（四道闸都在那儿）。这个文件负责把两头接上，
 * 外加两件只有这儿该做的事：**B 站的音视频分轨要 ffmpeg 合**、**落盘按内容哈希���名**。
 *
 * 三个入口共用它：画布上那张链接卡（`POST /api/link-import`）、
 * 画布 Agent 的 `import_from_link`、本机 CLI 的 `media import`。
 * 落盘规矩跟 `POST /api/uploads` 一模一样，所以从哪个门进来的素材
 * 在盘上长得都一样，也都归同一个人。
 */
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { archive } from '../archive.ts'
import { config, paths } from '../config.ts'
import { imageSizeCheck, videoSizeOnly } from '../pipeline/assemble.ts'
import { fetchRemoteMedia, fetchRemoteToFile, MAX_AUDIO_UPLOAD, sniffUpload } from '../pipeline/media.ts'

/**
 * B 站视频超过这个数就按时间切成几段。原来直接借上传上限 `MAX_VIDEO_UPLOAD`（当时 500 MB）；
 * 10-15 上传上限抬到 2 GB，切段这条线**留在 500 MB 不动** —— 段卡、自动拼回整条、Agent / CLI / skill.md 里
 * 「超过 500 MB 会切成几段」那几句说法都是照它写的，这一轮不改行为。
 */
const SPLIT_ABOVE = 500 * 1024 * 1024
import { biliPlayItem, LINK_MAX_BYTES, resolveLink, type LinkItem, type LinkMeta, type LinkSource, type Platform } from '../pipeline/link-source.ts'

const execFileAsync = promisify(execFile)

/** 下一条媒体的墙上时间上限。默认那 20 秒是按「取一张参考图」定的，一段视频要得多 */
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000
/** 大文件按 2 MB/s 的保底速度再放宽：2 GB 给到 17 分钟。实测 B 站 CDN 是 20 MB/s 上下 */
const downloadTimeout = (maxBytes?: number) => Math.max(DOWNLOAD_TIMEOUT_MS, Math.ceil((maxBytes ?? 0) / (2 << 20)) * 1000)
/** 合轨的时间上限。`-c copy` 是纯拷贝不转码，慢不到哪儿去，超了就是卡住了 */
const MUX_TIMEOUT_MS = 5 * 60_000
/**
 * 切段时每段瞄准多大。比 `SPLIT_ABOVE`（500 MB）留一成：`-c copy` 只能切在关键帧上，
 * 码率也不是平的，瞄着 500 切会有段落在线外。真落在线外就多切一段重来，见 muxDash。
 */
const PART_TARGET = 450 << 20

export type ImportedItem = {
  /**
   * 超过 500 MB 的视频按时间切成几段，每段一条 item、带这一栏（第几段 / 共几段，从 1 起）。
   * 几段在 `items` 里挨着、按顺序排。调用方建完卡要把它们按顺序拼回整条 ——
   * 画布和画布 Agent 自己拼（快捷成片卡），HTTP 的调用方照 skill.md 去调 assemble。
   */
  part?: { index: number; of: number }
  /** `uploads/<sub>/<内容哈希>.<ext>`，跟 `POST /api/uploads` 返回的是���一种东西 */
  path: string
  kind: 'image' | 'video' | 'audio'
  format: string
  bytes: number
  /** 建卡时用的名字。已经截到 40 字以内 */
  name: string
  width: number | null
  height: number | null
  duration: number | null
  /** 是解析结果里第几样（preview 的 index）。几段切开的同一样，这一栏相同 */
  source?: number
  /** 截过：原片里的起止秒数 */
  trimmed?: { start: number; end: number | null }
}

export type ImportResult = {
  platform: Platform
  title: string
  items: ImportedItem[]
  /** 出处：原链接、作者、平台给的文案（描述） */
  meta?: LinkMeta
}

/**
 * 截取（10-28）：只要视频 / 音频里的一段。秒数，end 空 = 到结尾。
 * 精确到帧要重编码（`-c copy` 只能切在关键帧上，开头会差出几秒），所以截过的视频是重编码的 H.264
 */
export type LinkTrim = { start?: number | null; end?: number | null }

export type LinkSelection = {
  previewId?: string | null; indices?: number[] | null; quality?: number | null
  trim?: LinkTrim | null
}

/** 下载进度：第几样（selected 里的下标）、收了多少、一共多少（对方没报就 null）、在做哪一步 */
export type LinkProgress = { item: number; got: number; total: number | null; stage: 'download' | 'mux' | 'trim' }
export type ImportOpts = { signal?: AbortSignal; onProgress?: (p: LinkProgress) => void }
const previews = new Map<string, { owner: string; raw: string; src: LinkSource; expires: number }>()
const PREVIEW_TTL = 15 * 60_000

function getPreview(owner: string, id: string) {
  const entry = previews.get(id)
  if (!entry || entry.owner !== owner || entry.expires <= Date.now()) {
    throw new Error('解析结果已过期，请重新解析链接再选择')
  }
  return entry
}

/** 只缓存服务端解析结果，不接受客户端提交的媒体直链或下载请求头。 */
export async function previewLink(owner: string, raw: string) {
  const src = await resolveLink(raw, true)
  for (const [id, entry] of previews) if (entry.expires <= Date.now()) previews.delete(id)
  while (previews.size >= 200) previews.delete(previews.keys().next().value!)
  const id = randomUUID()
  previews.set(id, { owner, raw, src, expires: Date.now() + PREVIEW_TTL })
  const entries = src.platform === 'youtube' ? [{ kind: 'video', name: src.title } as const] : src.items
  return { previewId: id, platform: src.platform, title: src.title, meta: src.meta ?? null,
    items: entries.map((it, index) => ({ index, kind: it.kind, name: it.name,
      // 默认勾不勾：B 站多 P / 合集只默认勾链接里点到的那一集
      selected: !('selected' in it && it.selected === false),
      ...('via' in it && it.via === 'bili' ? {
        previewUrl: it.previewUrl ? `/api/link-import/preview/${id}/${index}` : null,
        seconds: it.seconds ?? null,
      } : {}),
      ...('via' in it && it.via === 'remote' ? {
        previewUrl: it.previewUrl ? `/api/link-import/preview/${id}/${index}` : null,
        quality: it.quality ?? null,
        seconds: it.seconds ?? null,
        qualities: it.qualities?.map(({ id, label, tooBig }) => ({ id, label, ...(tooBig ? { tooBig } : {}) })) ?? [],
      } : {}),
    })) }
}

export async function linkPreviewImage(owner: string, id: string, index: number) {
  const item = getPreview(owner, id).src.items[index]
  if (!item || (item.via !== 'remote' && item.via !== 'bili') || !item.previewUrl) throw new Error('没有预览图')
  const got = await fetchRemoteMedia(item.previewUrl, { headers: item.via === 'remote' ? item.headers : { referer: 'https://www.bilibili.com/' }, maxBytes: 8 << 20 })
  if (got.kind !== 'image') throw new Error('预览地址不是图片')
  return got
}

/** 照清晰度 id 换成那一档的轨；没有那一档、或那一档太大，明说（不静默降档） */
function withQuality(item: Extract<LinkItem, { via: 'remote' }>, quality: number): LinkItem {
  const q = item.qualities?.find((q) => q.id === quality)
  if (!q) throw new Error(`所选清晰度当前不可下载（「${item.name}」没有这一档），请重新解析并选择可用清晰度`)
  if (q.tooBig) throw new Error(`${q.label} 这一档估下来超过一条链接 ${LINK_MAX_BYTES / 1024 ** 3} GB 的上限，换低一档`)
  return { ...item, url: q.url, maxBytes: q.maxBytes, quality: q.id }
}

/**
 * 选哪几样：给了 indices 按它；没给按「默认勾的那几样」（B 站多 P / 合集只默认勾点到的那一集，其余全勾）。
 * 回的每一样带着它在解析结果里的下标（落成的素材按它对回「是哪一样」）
 */
export function selectLinkItems(src: LinkSource, selection: LinkSelection): { item: LinkItem; index: number; quality: number | null }[] {
  const indices = selection.indices ?? src.items.map((it, i) => (it.selected === false ? -1 : i)).filter((i) => i >= 0)
  if (!Array.isArray(indices) || !indices.length || indices.some((i) => !Number.isInteger(i) || i < 0 || i >= src.items.length)) {
    throw new Error('请选择至少一个有效素材，或重新解析链接')
  }
  if (selection.quality != null && (!Number.isInteger(selection.quality) || selection.quality <= 0)) throw new Error('清晰度参数无效')
  return [...new Set(indices)].map((i) => {
    const item = src.items[i]!
    if (selection.quality == null) return { item, index: i, quality: null }
    // 多 P / 合集没点到的那几集下载时才取地址，清晰度那时再对（取不到所选那一档照样明说）
    if (item.via === 'bili') return { item, index: i, quality: selection.quality }
    if (item.via !== 'remote' || !item.qualities?.length) throw new Error('所选清晰度当前不可下载，请重新解析并选择可用清晰度')
    return { item: withQuality(item, selection.quality), index: i, quality: selection.quality }
  })
}

/** 截取参数验一遍、规整成 {start, end}；没给（或从 0 到结尾）回 null */
export function normTrim(t: LinkTrim | null | undefined): { start: number; end: number | null } | null {
  if (!t) return null
  const start = t.start == null ? 0 : Number(t.start)
  const end = t.end == null ? null : Number(t.end)
  if (!Number.isFinite(start) || start < 0) throw new Error('截取的起点要是 ≥ 0 的秒数')
  if (end != null && (!Number.isFinite(end) || end <= start)) throw new Error('截取的终点要比起点大')
  if (end != null && end - start < 0.5) throw new Error('截取的片段太短（不到 0.5 秒）')
  return start === 0 && end == null ? null : { start, end }
}

/**
 * 把一个临时文件挪进这个用户的 uploads 目录，名字用**内容哈希**。
 *
 * 流式算哈希而不是读进内存再算：这条路上会过 200 MB 的视频，
 * `readFile` 一下就是两百兆常驻。`rename` 跨文件系统会 EXDEV
 * （临时文件在 /tmp，数据目录常挂在别处），所以失败了退回 copy + 删。
 *
 * 同一份内容落两次是同一条路径 —— 重试一发不会在盘上堆第二份。
 */
export async function landFile(dir: string, tmpPath: string, ext: string): Promise<{ rel: string; bytes: number }> {
  const h = createHash('sha256')
  for await (const c of createReadStream(tmpPath)) h.update(c as Buffer)
  const abs = resolve(dir, `${h.digest('hex').slice(0, 16)}.${ext}`)
  try {
    await rename(tmpPath, abs)
  } catch {
    await copyFile(tmpPath, abs)
    await rm(tmpPath, { force: true })
  }
  return { rel: relative(config.dataDir, abs), bytes: (await stat(abs)).size }
}

/** Buffer 直接落盘那一支。小东西（图片）走这条，省一次进出临时文件 */
async function landBytes(dir: string, bytes: Buffer, ext: string): Promise<{ rel: string; bytes: number }> {
  const abs = resolve(dir, `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}`)
  await writeFile(abs, bytes)
  return { rel: relative(config.dataDir, abs), bytes: bytes.length }
}

/**
 * B 站 dash 是**音视频分开两条流**的，各自都不是能播的文件，得合。
 *
 * `-c copy` 是纯封装转换，不重新编码 —— 几十兆的片子几秒钟的事，
 * 而且画质一点不掉。`+faststart` 把索引挪到文件头，浏览器不用整个下完才能起播，
 * 这对画布上那张卡是实打实的差别。
 *
 * **音频轨取不到就只落画面**：一段没声的视频仍然是能用的素材，为这个整条失败不合算。
 *
 * **合完超过 500 MB 就按时间切成几段**（2026-10-13 用户拍板：分段卡 + 画布自动拼回整条）。
 * 合轨和切段是同一发 ffmpeg，照样 `-c copy` 不重编码。段长 = 片长 / 段数，
 * ffmpeg 切在那之后的第一个关键帧上；切出来哪段还在 500 MB 线外，就多切一段重来。
 * 返回一个或几个文件，按顺序。
 */
async function muxDash(v: string, a: string | null, work: string, seconds: number, signal?: AbortSignal): Promise<string[]> {
  const ins = a ? ['-i', v, '-i', a] : ['-i', v]
  const size = (await stat(v)).size + (a ? (await stat(a)).size : 0)
  if (size <= SPLIT_ABOVE) {
    const out = join(work, 'out.mp4')
    await execFileAsync('ffmpeg', ['-v', 'error', '-y', ...ins, '-c', 'copy', '-movflags', '+faststart', out], { timeout: MUX_TIMEOUT_MS, signal })
    return [out]
  }
  const len = seconds > 0 ? seconds : Number((await videoSizeOnly(v)).duration) || 0
  if (!(len > 0)) throw new Error('这条视频超过 500 MB 要切段，但量不出片长，切不了')
  const first = Math.ceil(size / PART_TARGET)
  for (let n = first; n <= first + 3; n++) {
    const sub = join(work, `parts-${n}`)
    await mkdir(sub, { recursive: true })
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', ...ins, '-c', 'copy',
      '-f', 'segment', '-segment_time', (len / n).toFixed(3), '-reset_timestamps', '1',
      '-segment_format', 'mp4', '-segment_format_options', 'movflags=+faststart',
      join(sub, '%03d.mp4'),
    ], { timeout: MUX_TIMEOUT_MS, signal })
    const files = (await readdir(sub)).filter((f) => f.endsWith('.mp4')).sort().map((f) => join(sub, f))
    const sizes = await Promise.all(files.map((f) => stat(f).then((s) => s.size)))
    if (files.length && sizes.every((s) => s <= SPLIT_ABOVE)) {
      for (const f of files) await zeroStart(f)
      return files
    }
    await rm(sub, { recursive: true, force: true })
  }
  throw new Error('这条视频切了几遍都有段超过 500 MB（码率太不均匀），换低一档清晰度试试')
}

/**
 * 段的起点要是 0，**不然画布拼不回去之前就先重编码一遍**。
 *
 * segment 切出来的**第一段**起点是 0.16 秒（开头 B 帧的延迟，原片自己重封装一遍是 0），
 * 后面几段是 0。快捷成片卡（pipeline/assemble.ts）要每段视频起点都是 0 才走流拷贝，
 * 差这 0.16 秒就整批判成「规格不一致」、逐段 libx264 重编码 —— 10-13 预演实测
 * 两小时 1080P 第一段转了 5 分钟、吃满 5 个核还没转完。
 * 普通 mp4 封装再走一遍（照样 `-c copy`）起点就回到 0，所以只给起点不是 0 的那几段补这一刀。
 */
async function zeroStart(file: string): Promise<void> {
  const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'stream=start_time', '-of', 'csv=p=0', file], { timeout: 15_000 })
  if (stdout.split('\n').every((s) => Math.abs(Number(s) || 0) < 0.001)) return
  const fixed = file.replace(/\.mp4$/, '.z.mp4')
  await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-c', 'copy', '-movflags', '+faststart', fixed], { timeout: MUX_TIMEOUT_MS })
  await rename(fixed, file)
}

/**
 * 截一段出来（重编码，精确到帧）。`inputs` 一条（普通视频 / 音频）或两条（B 站 dash 的画面轨 + 声音轨，直接从轨上截、省一次合轨）。
 * 截出来是空的（起点超过片长）就明说
 */
async function trimTo(inputs: string[], out: string, kind: 'video' | 'audio', t: { start: number; end: number | null }, signal?: AbortSignal): Promise<void> {
  const ins = inputs.flatMap((f) => ['-ss', t.start.toFixed(3), '-i', f])
  const dur = t.end != null ? ['-t', (t.end - t.start).toFixed(3)] : []
  const maps = kind === 'video'
    ? (inputs.length > 1 ? ['-map', '0:v:0', '-map', '1:a:0?'] : ['-map', '0:v:0', '-map', '0:a:0?'])
    : ['-map', '0:a:0']
  const codec = kind === 'video'
    ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart']
    : ['-vn', '-c:a', 'libmp3lame', '-b:a', '320k']
  await execFileAsync('ffmpeg', ['-v', 'error', '-y', ...ins, ...dur, ...maps, ...codec, out], { timeout: TRIM_TIMEOUT_MS, signal })
  const got = await videoSizeOnly(out).catch(() => null)
  if (!got || !(Number(got.duration) > 0)) throw new Error(`截取从第 ${t.start} 秒起是空的：起点可能超过了片长`)
}
/** 截取要重编码，长片段要些时间（一小时 1080P 在这台机器上十来分钟） */
const TRIM_TIMEOUT_MS = 30 * 60_000

type LandCtx = {
  dir: string
  work: string
  /** 解析结果里的第几样 */
  index: number
  /** 多 P / 合集下载时才取地址的那几集，要哪一档清晰度 */
  quality: number | null
  trim: { start: number; end: number | null } | null
  signal?: AbortSignal
  progress: (got: number, total: number | null, stage: LinkProgress['stage']) => void
  /** 没失败、但该让人知道的话（声音轨没取到） */
  note?: (text: string) => void
}

/**
 * 取一条 item 落成盘上的文件。`work` 是这一趟的临时目录，调用方负责收。
 * 一般是一份；B 站超过 500 MB 的切成几段就是几份，按顺序、带 `part`。
 * 要截取的：视频 / 音频截出那一段再落（图片不截）；截过的不再切段
 */
async function landItem(raw: LinkItem, c: LandCtx): Promise<ImportedItem[]> {
  let item = raw
  if (item.via === 'bili') {
    // 多 P / 合集里没点到、这次勾上的那一集：现在才问播放地址，清晰度规矩跟点到的那一集一样
    const got = await biliPlayItem(item.key, item.cid, item.name, item.seconds ?? 0, item.previewUrl)
    item = c.quality != null ? withQuality(got, c.quality) : got
  }
  const stamp = (x: ImportedItem): ImportedItem => ({ ...x, source: c.index, ...(c.trim && (x.kind === 'video' || x.kind === 'audio') ? { trimmed: c.trim } : {}) })

  if (item.via === 'remote' && item.audioUrl) {
    /*
     * dash 分轨。两条都**边收边写盘**、过四道闸但**不判类型** ——
     * 这两片都是裸 fmp4，音频轨也以 `ftyp` 起手，在这儿判「是图还是视频」只会得出一个错的答案；
     * 上限到了 2 GB，也不能再整段收进内存（见 media.ts 的 fetchRemoteToFile）。
     */
    const maxBytes = item.maxBytes ?? LINK_MAX_BYTES
    const v = join(c.work, 'v.m4s')
    const a = join(c.work, 'a.m4s')
    let vGot = 0, aGot = 0, vTotal: number | null = null, aTotal: number | null = null
    const tell = () => c.progress(vGot + aGot, vTotal != null ? vTotal + (aTotal ?? 0) : null, 'download')
    await fetchRemoteToFile(item.url, v, { headers: item.headers, timeoutMs: downloadTimeout(maxBytes), maxBytes, signal: c.signal,
      onProgress: (g, t) => { vGot = g; vTotal = t; tell() } })
    const audioMax = item.audioMaxBytes ?? MAX_AUDIO_UPLOAD
    let audioWhy = ''
    const hasAudio = await fetchRemoteToFile(item.audioUrl, a, { headers: item.headers, timeoutMs: downloadTimeout(audioMax), maxBytes: audioMax, signal: c.signal,
      onProgress: (g, t) => { aGot = g; aTotal = t; tell() } })
      .then(() => true, (e: unknown) => { audioWhy = e instanceof Error ? e.message : String(e); return false })
    c.signal?.throwIfAborted()
    // 声音轨没取到照样落一段没声的画面（能用），但要说一句 —— 不说的话人拿到一段哑片还以为原片就没声（10-28 子 agent 查出来的）
    if (!hasAudio) c.note?.(`「${item.name}」的声音轨没取下来（${audioWhy}），落的是没声音的画面`)
    if (c.trim) {
      c.progress(vGot + aGot, null, 'trim')
      const out = join(c.work, 'trim.mp4')
      await trimTo(hasAudio ? [v, a] : [v], out, 'video', c.trim, c.signal)
      const { rel, bytes } = await landFile(c.dir, out, 'mp4')
      return [stamp(await describe(rel, bytes, 'video', 'mp4', item.name))]
    }
    c.progress(vGot + aGot, null, 'mux')
    const files = await muxDash(v, hasAudio ? a : null, c.work, item.seconds ?? 0, c.signal)
    const out: ImportedItem[] = []
    for (const [i, f] of files.entries()) {
      // 落一段删一段：2 GB 的片子切完盘上同时躺着轨和段，别再让落好的段在临时目录里多待
      const { rel, bytes } = await landFile(c.dir, f, 'mp4')
      const name = files.length > 1 ? `${item.name.slice(0, 33)} ${i + 1}/${files.length}` : item.name
      out.push(stamp({ ...await describe(rel, bytes, 'video', 'mp4', name), ...(files.length > 1 ? { part: { index: i + 1, of: files.length } } : {}) }))
    }
    return out
  }

  let rel: string
  let bytes: number
  let kind: 'image' | 'video' | 'audio'
  let ext: string
  if (item.via === 'local') {
    // yt-dlp 已经把文件下好了。照样按魔数认一次 —— 扩展名是它起的，不是判据
    const head = Buffer.alloc(64)
    const fh = await import('node:fs/promises').then((m) => m.open(item.path, 'r'))
    try { await fh.read(head, 0, 64, 0) } finally { await fh.close() }
    const got = sniffUpload(head)
    if (!got) throw new Error(`下下来的文件认不出格式：${item.name}`)
    kind = got.kind
    ext = got.ext
    if (c.trim && kind !== 'image') {
      c.progress(0, null, 'trim')
      const out = join(c.work, kind === 'video' ? 'trim.mp4' : 'trim.mp3')
      await trimTo([item.path], out, kind, c.trim, c.signal)
      ;({ rel, bytes } = await landFile(c.dir, out, kind === 'video' ? 'mp4' : 'mp3'))
      return [stamp(await describe(rel, bytes, kind, kind === 'video' ? 'mp4' : 'mp3', item.name))]
    }
    ;({ rel, bytes } = await landFile(c.dir, item.path, ext))
  } else if (item.via === 'remote') {
    // 普通单文件：四道闸全套 + 魔数判别，跟 Agent 的 add_resource_node 同一条路
    const got = await fetchRemoteMedia(item.url, {
      headers: item.headers,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      maxBytes: item.maxBytes,
      signal: c.signal,
      onProgress: (g, t) => c.progress(g, t, 'download'),
    })
    kind = got.kind
    ext = got.ext
    if (c.trim && kind !== 'image') {
      c.progress(got.bytes.length, null, 'trim')
      const src = join(c.work, 'src.' + ext)
      await writeFile(src, got.bytes)
      const out = join(c.work, kind === 'video' ? 'trim.mp4' : 'trim.mp3')
      await trimTo([src], out, kind, c.trim, c.signal)
      ;({ rel, bytes } = await landFile(c.dir, out, kind === 'video' ? 'mp4' : 'mp3'))
      return [stamp(await describe(rel, bytes, kind, kind === 'video' ? 'mp4' : 'mp3', item.name))]
    }
    ;({ rel, bytes } = await landBytes(c.dir, got.bytes, ext))
  } else throw new Error(`「${item.name}」取不到播放地址`)
  return [stamp(await describe(rel, bytes, kind, ext, item.name))]
}

/** 落好盘的一份：传一份上云、量尺寸时长，拼成回执里那一条 */
async function describe(rel: string, bytes: number, kind: 'image' | 'video' | 'audio', ext: string, name: string): Promise<ImportedItem> {
  /*
   * 传一份上云。图片等它传完，视频/音频不等 —— 跟 `POST /api/uploads` 同一条分工：
   * 几十上百兆传上云要几十秒，而调用方拿到 path 就想建卡了。
   * 归档是加固不是前置条件。
   */
  if (kind === 'image') await archive(rel)
  else void archive(rel)

  const full = resolve(config.dataDir, rel)
  const dim = kind === 'image' ? await imageSizeCheck(full) : await videoSizeOnly(full)
  return {
    path: rel,
    kind,
    format: ext,
    bytes,
    name: name || (kind === 'video' ? '外部视频' : kind === 'audio' ? '外部音频' : '外部图片'),
    width: dim.width || null,
    height: dim.height || null,
    /*
     * **图片一律不报时长。** ffprobe 把一张 jpg 当成「一帧的视频」，会回一个
     * 0.04 这样的数（2026-09-16 实测小红书那张 1080x1440 就是），
     * 而 `imageSizeCheck` 原样往外带。让它流出去，CLI 会打出「0.0s」、
     * 调用方会以为这是一段极短的片子 —— 一个假数比没有数更坏。
     */
    duration: kind === 'image' ? null : (dim.duration ?? null),
  }
}

/**
 * 一条链接进，一批落好盘的素材出。
 *
 * `userSub` 决定落进谁的目录 —— 目录名就是主人，`mediaAllowed` 的
 * `uploads/<sub>/` 那一支靠它判权限，所以这儿必须是**发起这次调用的人**，
 * 不是影片的主人。
 *
 * 一条链接抓出多样东西是正常的（小红书图文笔记就是一组图）。
 * **有一条失败不拖累其他的**：能落的先落下，失败的攒成一句话放在 `note` 里 ——
 * 九张图里坏了一张，没道理让另外八张也白下。全都失败才抛。
 *
 * 10-28 起几样一起下（同时 3 样，`LINK_ITEM_PARALLEL`），回执照选的顺序排；能截取、报进度、中途取消（opts.signal）
 */
export async function importLink(userSub: string, raw: string, selection: LinkSelection = {}, opts: ImportOpts = {}): Promise<ImportResult & { note: string | null }> {
  const preview = selection.previewId ? getPreview(userSub, selection.previewId) : null
  if (preview && preview.raw !== raw) throw new Error('链接已改变，请重新解析后下载')
  const trim = normTrim(selection.trim)
  const src: LinkSource = preview && preview.src.platform !== 'youtube' ? preview.src : await resolveLink(raw)
  // 选择校验失败也必须清理 yt-dlp 的临时文件。
  let selected: ReturnType<typeof selectLinkItems>
  try { selected = selectLinkItems(src, selection) } catch (err) { await src.cleanup?.(); throw err }
  const dir = paths.uploads(userSub)
  await mkdir(dir, { recursive: true })
  const work = await mkdtemp(join(tmpdir(), 'popxtv-link-'))
  try {
    const landed: (ImportedItem[] | null)[] = selected.map(() => null)
    const notes: string[] = []
    const failed: (string | null)[] = selected.map(() => null)
    let next = 0
    const lane = async () => {
      for (;;) {
        const i = next++
        if (i >= selected.length) return
        opts.signal?.throwIfAborted()
        const { item, index, quality } = selected[i]!
        const w = join(work, String(i))
        await mkdir(w, { recursive: true })
        try {
          landed[i] = await landItem(item, { dir, work: w, index, quality, trim, signal: opts.signal,
            progress: (got, total, stage) => opts.onProgress?.({ item: i, got, total, stage }), note: (t) => notes.push(t) })
        } catch (err) {
          if (opts.signal?.aborted) throw new Error('已取消')
          const why = err instanceof Error ? err.message : String(err)
          /*
           * 只有**一条链接抓多样东西**的时候才在前面缀上是哪一样（小红书九图坏了一张）。
           * 只有一样的时候缀名字纯属噪音 —— 「models：127.0.0.1 是内网地址」
           * 里那个 "models" 是从路径末段猜出来的占位名，读的人只会以为哪儿还有个叫
           * models 的东西。
           */
          failed[i] = selected.length > 1 ? `${item.name}：${why}` : why
        } finally {
          await rm(w, { recursive: true, force: true }).catch(() => {})
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(LINK_ITEM_PARALLEL, selected.length) }, lane))
    const items = landed.flatMap((x) => x ?? [])
    const bad = failed.filter((x): x is string => !!x)
    if (!items.length) {
      throw new Error(bad.join('；') || '这条链接没解析出任何可下的东西')
    }
    return {
      platform: src.platform,
      title: src.title,
      items,
      ...(src.meta ? { meta: src.meta } : {}),
      note: [...(bad.length ? [`有 ${bad.length} 样没取下来：${bad.join('；')}`] : []), ...notes].join('；') || null,
    }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {})
    await src.cleanup?.()
  }
}

/** 一条链接里几样同时下（小红书九张图、B 站勾了几集） */
const LINK_ITEM_PARALLEL = 3
