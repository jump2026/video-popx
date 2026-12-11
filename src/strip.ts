/**
 * 剪辑条上那条胶片 —— 一段视频的 12 张等距缩略图，**横着拼成一张图**发出去。
 *
 * 为什么要这么一份：
 * 时间线轨道里放 12 个 `<img>`，每格高 56。
 * 也就是说人在轨道上看到的不是一条渐变，是**真画面**——
 * 拖选区的时候靠这 12 张认「我剪的是哪一段」。没有它，那条轨道就是一根黑棍子，
 * 出点入点全靠猜时间数字。
 *
 * 三个决定，都是权衡过的：
 *
 * 1. **一张图，不是 12 张。** 不走 12 个不同的 URL，而是一个
 *    `?strip=1` 拿一张 12 格横拼图，前端 12 个 `<img>` 共用这一个 src、
 *    各自用 `transform:translateX()` 露出自己那一格。
 *    理由是请求数：卡上点一下剪辑就发 12 个请求、每个都要 ffmpeg 起一次进程 seek 一次，
 *    而这 12 次拿的是同一个文件的同一批帧 —— 合成一次进程 12 个 `-ss` 就把活干完了。
 * 2. **12 个 `-ss` 输入 + `hstack`，不是 `fps=12/时长`。**
 *    `fps` 滤镜要**解完整条流**才能筛出那 12 帧；`-ss` 写在 `-i` 前面是输入定位，
 *    ffmpeg 直接 seek 到关键帧附近，一条 60 秒的片子只解 12 个小片段。
 *    最大那个 `-ss` 是 `11*时长/12`，严格小于时长，所以 12 路输入都出得来一帧，
 *    `hstack` 不会有哪一路是空的（空一路它会一直等，等成超时）。
 * 3. **拼不出来就发 415，不往下落到原图。**
 *    这一条跟 `thumb.ts` 的「缩不出来发原图」**方向相反**，因为落点不一样：
 *    缩略图落在 `<img>` 里，发原图无非是大一点；胶片也落在 `<img>` 里，
 *    可原图是一整条 mp4 —— 浏览器拿它当图片解，结果是 12 个破图标，
 *    而且白下一整条视频。宁可让前端拿到 415 去画「取不到画面」的兜底，
 *    也别塞给它一个解不了的东西。
 *
 * 其余一切照 `src/thumb.ts`：同一个缓存目录、同一种 sha1 键（**带 size 和 mtime**，
 * 产物会被就地覆盖）、同一种「临时文件 + rename」、同一个 `inflight` 表。
 * 那份文件头写透了这几件为什么必须这样，这儿不重复。
 */
import { execFile } from 'node:child_process'
import { mediaToolEnv } from './net-env.ts'
import { createHash } from 'node:crypto'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { paths } from './config.ts'

const run = promisify(execFile)

/** 几格。改它前端那 12 个 img 也要跟着改 */
export const STRIP_FRAMES = 12
/** 每格多高。轨道 `h-14` 就是 56 */
export const STRIP_HEIGHT = 56

/**
 * 抽得动的类型。
 *
 * 只列我们真会落到视频节点上的那三种（网关出的是 mp4，上传放宽到 webm / mov）。
 * 白名单而不是 `type.startsWith('video/')`：多认一种就多一条
 * 「ffmpeg 在这儿卡住 30 秒」的路，而认不出的那些前端本来就有兜底。
 */
export const STRIP_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])

/** ffmpeg 的日志给足 */
const MAX_BUFFER = 8 * 1024 * 1024
/**
 * 12 段 seek + 编一张 webp。给 45 秒是因为**这是一次性的缓存填充**：
 * 冷启动那一下慢一点没关系（前端在画兜底层），填完之后永远是纯本地读。
 * 比 `thumb.ts` 那 20 秒宽，因为那边超时还能退回原图，这边超时就是没有胶片。
 */
const TIMEOUT_MS = 45_000
/** ffprobe 只读头部，不该花这么久 */
const PROBE_TIMEOUT_MS = 15_000

/** 同一条片子正在抽 → 共用一个 promise。见 thumb.ts 的同名表 */
const inflight = new Map<string, Promise<string | null>>()

const keyOf = (full: string, size: number, mtimeMs: number) =>
  createHash('sha1').update(`${full}:${size}:${Math.round(mtimeMs)}:strip`).digest('hex').slice(0, 16)

/** 缓存目录里的文件名，也是云上的名字（同 thumb.ts 的 thumbName） */
export const stripName = (full: string, size: number, mtimeMs: number) =>
  `strip-${keyOf(full, size, mtimeMs)}-${STRIP_FRAMES}x${STRIP_HEIGHT}.webp`

export interface Strip {
  /** 胶片在本地的绝对路径 */
  path: string
  /** 缓存键，直接当 ETag 用（源变了它就变） */
  key: string
  /** 字节数，拿来写 content-length */
  size: number
}

/**
 * 只问时长。
 *
 * 不复用 `pipeline/assemble.ts` 的 `probe()` 是为了让这个模块**不牵进整条装配链**——
 * 那份 `probe` 跟 `assembleFilm`、`films`、DB 在同一个文件里，
 * 而这儿是请求路径上的一小块缓存，导进来等于让 `/media` 这条路依赖上装配模块。
 * 少读两个字段换一条干净的依赖，划得来。
 *
 * 拿不到就返回 0，上面判掉 —— 时长不知道就没法算那 12 个 `-ss`。
 */
async function probeDuration(file: string): Promise<number> {
  try {
    const { stdout } = await run('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file,
    ], { maxBuffer: MAX_BUFFER, timeout: PROBE_TIMEOUT_MS, env: mediaToolEnv(file) })
    const j = JSON.parse(stdout) as { format?: { duration?: string } }
    const d = Number(j.format?.duration ?? 0)
    return Number.isFinite(d) && d > 0 ? d : 0
  } catch {
    return 0
  }
}

/**
 * 拿这条视频的胶片。抽不出来返回 null，路由那边发 415。
 *
 * `size` / `mtimeMs` 从调用方那次 `stat` 带进来，理由同 `thumbOf`。
 */
export async function stripOf(
  full: string, size: number, mtimeMs: number,
  /** `src` 是 ffmpeg 真去读的地方，默认就是 `full`；本机已经删掉、只剩云上那份时传它的签名地址（local-cache.ts），缓存键照旧按 `full` 算 */
  src: string = full,
): Promise<Strip | null> {
  const key = keyOf(full, size, mtimeMs)
  const out = resolve(paths.cache(), stripName(full, size, mtimeMs))

  const hit = await fileSize(out)
  if (hit !== null) return { path: out, key, size: hit }

  const running = inflight.get(out)
  if (running) {
    const p = await running
    if (!p) return null
    const s = await fileSize(p)
    return s === null ? null : { path: p, key, size: s }
  }

  const task = make(src, out).catch((err) => {
    console.warn(`[strip] ${full} 抽胶片失败：${(err as Error).message}`)
    return null
  })
  inflight.set(out, task)
  try {
    const p = await task
    if (!p) return null
    const s = await fileSize(p)
    return s === null ? null : { path: p, key, size: s }
  } finally {
    inflight.delete(out)
  }
}

const fileSize = async (f: string): Promise<number | null> => {
  try {
    const s = await stat(f)
    return s.isFile() ? s.size : null
  } catch {
    return null
  }
}

/**
 * 真去抽一条。
 *
 * 命令形状（12 路输入 + 一次 hstack）：
 *
 *   -ss 0.000    -i src
 *   -ss 5.735    -i src
 *   ...          (i * 时长 / 12，共 12 路)
 *   -filter_complex "[0:v]scale=-2:56...[s0]; ... ;[s0][s1]...[s11]hstack=inputs=12[o]"
 *   -map "[o]" -frames:v 1 -c:v libwebp -quality 72
 *
 * `scale=-2:56` —— 高度定死 56、宽度跟着比例走并对齐偶数。
 * **不能用 `-1`**：奇数宽在 hstack 上不会报错，但它要求各路高度一致才拼，
 * 而 `-2` 顺手保证了同源同比的 12 路算出来的宽也一样，拼出来严丝合缝。
 *
 * `flags=lanczos` 跟缩略图那边一个理由（缩小时的画质），这儿缩得更狠（1080 → 56），
 * 双线性会把细节抹平成一片糊，而人正是靠这 12 格认画面的。
 *
 * `-frames:v 1` 是必须的：hstack 的输出是一条**流**，不写它就会一路拼下去，
 * 编出一个几百帧的动画 webp。
 */
async function make(src: string, out: string): Promise<string | null> {
  const dur = await probeDuration(src)
  if (!dur) return null

  await mkdir(paths.cache(), { recursive: true })
  const tmp = `${out}.${process.pid}.tmp.webp`

  const argv: string[] = ['-y', '-v', 'error']
  for (let i = 0; i < STRIP_FRAMES; i++) {
    argv.push('-ss', ((i * dur) / STRIP_FRAMES).toFixed(3), '-i', src)
  }
  const scales: string[] = []
  let chain = ''
  for (let i = 0; i < STRIP_FRAMES; i++) {
    scales.push(`[${i}:v]scale=-2:${STRIP_HEIGHT}:flags=lanczos[s${i}]`)
    chain += `[s${i}]`
  }
  argv.push('-filter_complex', `${scales.join(';')};${chain}hstack=inputs=${STRIP_FRAMES}[o]`)
  argv.push('-map', '[o]', '-frames:v', '1', '-c:v', 'libwebp', '-quality', '72', tmp)

  try {
    await run('ffmpeg', argv, { maxBuffer: MAX_BUFFER, timeout: TIMEOUT_MS, env: mediaToolEnv(src) })
    // 退出码不可信（同 thumb.ts），按「文件在不在、有多大」判
    const a = await fileSize(tmp)
    if (a === null || a === 0) {
      await rm(tmp, { force: true })
      return null
    }
    await rename(tmp, out)
    return out
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

/* ────────────────────────── 首帧 ──────────────────────────
 *
 * 为什么要它（2026-08-27 用户观测到「视频卡不显示首帧预览图」）：
 *
 * 画布上的视频卡是 `<video preload="metadata">`，而 `metadata` 按规范**只保证拉到
 * 时长和尺寸，不保证解出一帧画面** —— 实际表现是浏览器和文件各不相同，
 * 常见结果就是一块纯黑。原来那句注释「浏览器自己只取头部，代价比一张缩略图还小」
 * 说的是代价，没说画面 —— 代价确实小，但画面根本没有。
 *
 * 目录列表那一侧更彻底：行里是 `<img>`，`picOf` 对视频给的是 mp4，
 * 塞进 img 就是个破图标，所以前端 `stillOf()` 干脆对视频只找它绑的镜头、找不到就返回 null。
 * 也就是**视频自己跑出来的那条片子，从来没被当成过画面来源**。
 *
 * 首帧可以请求时现抽，也可以产出时就落一份。这里没有 OSS，
 * 但 ffmpeg 就在手边、缓存那一套 `stripOf` 已经写好了，抄同一份就行。
 *
 * **为什么不塞进 `?w=`（thumb.ts）而另开 `?still=1`：**
 * 那两件事语义相反。`?w=` 是「同一张图缩小」，缩不出来**落回原图**是对的；
 * 首帧是「从一条片子里取一张图」，落回原片就是让浏览器拿一整条 mp4 当图片解 ——
 * 破图标 + 白下一整条视频。跟胶片一样，取不到就发 415，让前端画兜底。
 */

/**
 * 首帧认得的宽度。256 给目录列表那些 32–40 的小格子，512 给画布卡。同 THUMB_WIDTHS 的道理，别顺手加。
 * 1280 是发布弹窗「视频首帧当封面」那一档（2026-10-15 加）：封面导出就是 1280×720，原来为了这张图要在页面里拉整条原片
 */
export const STILL_WIDTHS: readonly number[] = [256, 512, 1280]

/** `?still=` 后面跟的宽度。不认识就用 512（画布卡那一档），不报错 —— 它是优化不是接口 */
export function stillWidth(raw: string | null | undefined): number {
  const w = Number(raw)
  return STILL_WIDTHS.includes(w) ? w : 512
}

const stillKeyOf = (full: string, size: number, mtimeMs: number, width: number) =>
  createHash('sha1').update(`${full}:${size}:${Math.round(mtimeMs)}:still:${width}`).digest('hex').slice(0, 16)

/** 同 stripName */
export const stillName = (full: string, size: number, mtimeMs: number, width: number) =>
  `still-${stillKeyOf(full, size, mtimeMs, width)}-w${width}.webp`

/**
 * 拿这条视频的首帧。抽不出来返回 null，路由那边发 415。
 *
 * `size` / `mtimeMs` 从调用方那次 `stat` 带进来，理由同 `stripOf`。
 */
export async function firstFrameOf(
  full: string, size: number, mtimeMs: number, width: number,
  /** `src` 是 ffmpeg 真去读的地方，默认就是 `full`；本机已经删掉、只剩云上那份时传它的签名地址（local-cache.ts），缓存键照旧按 `full` 算 */
  src: string = full,
): Promise<Strip | null> {
  const key = stillKeyOf(full, size, mtimeMs, width)
  const out = resolve(paths.cache(), stillName(full, size, mtimeMs, width))

  const hit = await fileSize(out)
  if (hit !== null) return { path: out, key, size: hit }

  const running = inflight.get(out)
  if (running) {
    const p = await running
    if (!p) return null
    const s = await fileSize(p)
    return s === null ? null : { path: p, key, size: s }
  }

  const task = makeStill(src, out, width).catch((err) => {
    console.warn(`[still] ${full} 抽首帧失败：${(err as Error).message}`)
    return null
  })
  inflight.set(out, task)
  try {
    const p = await task
    if (!p) return null
    const s = await fileSize(p)
    return s === null ? null : { path: p, key, size: s }
  } finally {
    inflight.delete(out)
  }
}

/**
 * 真去抽一帧。
 *
 * `-ss 0` 写在 `-i` 前面（输入定位，直接 seek，不解整条流），取的就是字面意义上的首帧。
 * 片头是黑场就抽到黑场，那是片子的事，不是我们该替它挑一帧。
 *
 * `scale=w:-2` —— 宽定死、高跟着比例走并对齐偶数（`-1` 会出奇数，libwebp 不挑但
 * 保持跟 `make()` 一致的写法，少一种「为什么这儿不一样」）。
 * `force_original_aspect_ratio` 不用：源比这一档还窄的时候放大没意义，
 * 但 webp 编出来也就几 KB，不值得为它多一条分支。
 *
 * `-frames:v 1` 必须写，理由同 `make()`：不写会一路编成动画 webp。
 */
async function makeStill(src: string, out: string, width: number): Promise<string | null> {
  await mkdir(paths.cache(), { recursive: true })
  const tmp = `${out}.${process.pid}.tmp.webp`

  const argv = [
    '-y', '-v', 'error',
    '-ss', '0', '-i', src,
    '-vf', `scale=${width}:-2:flags=lanczos`,
    '-frames:v', '1', '-c:v', 'libwebp', '-quality', '72', tmp,
  ]

  try {
    await run('ffmpeg', argv, { maxBuffer: MAX_BUFFER, timeout: TIMEOUT_MS, env: mediaToolEnv(src) })
    // 退出码不可信（同 thumb.ts / make），按「文件在不在、有多大」判
    const a = await fileSize(tmp)
    if (a === null || a === 0) {
      await rm(tmp, { force: true })
      return null
    }
    await rename(tmp, out)
    return out
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}
