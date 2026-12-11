/**
 * 节点卡上那张画面的缩略图 —— 别拿 2048×1152 的原图去画 74×42 的格子。
 *
 * 起因：2026-08-19 用户报「画布缩到 50% 以下卡片/线条/UI 开始闪，继续缩还会渲染截断，
 * agentUI 底板剩一半是黑的」。用 CDP 量出来的根因头一条就是这件事 ——
 * 画布上 25 张图全是 2048×1152 的 PNG 直出，**位图内存 222 MB**，
 * 而 12% 缩放下每张只显示 74×42。过采样倍数量到 749 倍。
 *
 * 为什么这是「闪」的主因而不是「慢一点」：
 *   - 降采样的成本按**源像素**算，跟显示多大无关。缩得越小，每帧要读的源像素一样多，
 *     而能分给它的时间没变 —— 光栅化跟不上显示，Chrome 就先把那块画成空白
 *     （checkerboarding），这就是「闪」和「卡片没了」。
 *   - 222 MB 位图 + 约 144 MB 合成层把**整个页面**的 GPU 内存预算打爆，
 *     于是连画布外面 `#agt` 那块 `backdrop-filter` 都采样失败 —— 底板剩一半黑。
 *     这解释了为什么症状会跑到画布之外。
 *
 * 治法是最朴素的一种：**服务端缩一份小的，缓存起来，前端要缩略图就给这一份。**
 * 1024 宽下同样 25 张是 55 MB，四分之一。原图那条路一个字没改 ——
 * 看大图、下载、拿去当参考图（`fitReference` 那一路）全是原图，
 * 只有卡片上那块 `<img class="n-thumb">` 换成缩过的。
 *
 * 三件明知故犯，都有理由：
 *
 * 1. **只有一档 1024，不按缩放换档。** 按缩放换 src 意味着缩放过程里发请求 + 重解码,
 *    那正是我们要消掉的东西，换档只会把闪挪个地方。也不能靠 `srcset` ——
 *    浏览器选源看的是 CSS 布局宽 × DPR，**对祖先的 transform:scale() 无感**，
 *    画布缩到 12% 它照样按 100% 选，等于没有。
 *    代价是 DPR 2 的屏幕在 100%+ 缩放下卡片会略软（默认卡宽 622 CSS px = 1244 设备 px）。
 *    真要看清那一张，动词条上「看大图」给的是原图。
 * 2. **宽度走白名单。** 接受任意 `?w=` 就是给人一条「一张图刷出几千个缓存文件」的路，
 *    每个还要烧一次 ffmpeg 的 CPU。
 * 3. **缩不出来就发原图。** 缩略图是优化不是功能：ffmpeg 缺了、格式怪、超时，
 *    画布上该有画面还得有画面，绝不能因此变成一张裂图。
 *
 * 上面三条列的是「哪些功能仍然走原图」，**漏了反过来的那一半**：谁在**读这个 img 的属性**。
 * 2026-08-20 用户报「出完图到了素材卡还是显示 1K」，根因就在这儿 —— 画布标题条右端那个
 * 「宽 × 高」是 `natSeen` 读 `img.naturalWidth` 量出来的（2026-08-06 起），
 * 而这次换掉的正是当尺子用的那个元素。于是一张真身 5504×3072 的图，
 * 标题条上写着「1024 × 572」，tooltip 还标着「产物实测」打包票。
 * 现在真实尺寸跟着**数据**走（`server.ts` 的 `deliveredWH` / `mediaDims`），量 DOM 只当兜底，
 * 而且先判一眼量的是不是缩略图。**下次再做这种替换式优化，两张清单都要列。**
 *
 * 零新依赖：ffmpeg 本机就有，`pipeline/assemble.ts` 的 `fitFrame` 早就在
 * `data/cache/frame-*.jpg` 里这么干了，这儿是同一套（同一个目录、同一种
 * 「临时文件 + rename」、同一种 sha1 命名）。
 */
import { execFile } from 'node:child_process'
import { mediaToolEnv } from './net-env.ts'
import { createHash } from 'node:crypto'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { paths } from './config.ts'

const run = promisify(execFile)

/**
 * 认得的宽度。加一档就是加一份磁盘和一次 CPU，别顺手加。
 *
 * 1024 是画布节点卡在用的那一档；512 留给中等的格子。
 * **256 是 2026-08-27 接目录列表那些 32–40 的小格子时加的**，同一趟修掉了两件事：
 *
 *  · `catList()` 两处（资产行、节点行）发的是**裸原图** —— 一张 2048×1152 的 PNG
 *    塞进 32×32 的位，过采样两千多倍，74 行就是 74 张原图。用户报的「每次打开很卡」
 *    就是这个。**这一处不需要虚拟化，需要的只是别把原图塞进小格子**。
 *  · `agtArtsHtml` 早就在写 `thumbSrc(a.path, 256)`，可 256 不在这张白名单里，
 *    `thumbWidth()` 判成不认识 → 当没传 → 照样发原图。写的人以为有这一档。
 *
 * 为什么是 256 不是 80（32 × devicePixelRatio 2.5）：
 * 这一档还要给 `agtArtsHtml` 那个更大的位用，一档顶两处比加两档划算。
 * 256 的 webp 大概十几到二十几 KB，对比原图是一百倍以上的量级差，够了。
 */
export const THUMB_WIDTHS: readonly number[] = [256, 512, 1024]

/**
 * 缩得动的类型。
 *
 * gif 不在里面是有意的：`-frames:v 1` 会把动图压成一张静帧，
 * 卡片上原来会动的东西突然不动了 —— 那是行为变化，不是优化。
 * 视频也不走这儿（它在卡上是 `<video preload="metadata">`，浏览器自己只取头部）。
 */
export const THUMB_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

/** ffmpeg 的日志给足；缩一张图用不了这么多，但省这个没意义 */
const MAX_BUFFER = 8 * 1024 * 1024
/** 一张图缩不完 20 秒，那就是出事了，别把连接吊死在这儿 —— 超时就退回原图 */
const TIMEOUT_MS = 20_000

/** 同一个产物正在缩 → 共用一个 promise。见 archive.ts 的 fetchToCache，同一个理由 */
const inflight = new Map<string, Promise<string | null>>()
// A gallery can request dozens of distinct cold thumbnails at once. Bound CPU work
// across images as well as deduplicating requests for the same image.
let activeThumbs = 0
const thumbQueue: (() => void)[] = []
async function thumbnailSlot<T>(work: () => Promise<T>): Promise<T> {
  if (activeThumbs >= 3) await new Promise<void>((resolve) => thumbQueue.push(resolve))
  else activeThumbs++
  try { return await work() }
  finally { const next = thumbQueue.shift(); if (next) next(); else activeThumbs-- }
}

/**
 * `?w=` 往上取到白名单里最近的那一档；比最大档还宽才当没传（发原图）。不报错 —— 它是优化不是接口。
 *
 * 原来是「不在白名单就发原图」，上面 256 那段写的那种事又出了五回（2026-10-12 数的）：
 * 后台工程页的封面写 128、画布那边有 96 / 320 / 600 / 640，写的人都以为自己拿到的是缩略图。
 * 后台工程页头一页 43 张封面因此合计 141 MB（平均 3.3 MB 一张），取到 256 那档是 1.8 MB。
 * 往上取不加档（磁盘和 CPU 账不变），只是让「要个小图」永远拿到不比要求小的那档。
 */
export function thumbWidth(raw: string | null | undefined): number | null {
  if (!raw) return null
  const w = Number(raw)
  if (!Number.isFinite(w) || w <= 0) return null
  return THUMB_WIDTHS.find((t) => t >= w) ?? null
}

/**
 * 这一档的缓存键。**必须带 size 和 mtime**：
 * 产物是会被就地覆盖的（`normalizeAspect` 那一路），只按路径 + 宽度做键，
 * 换了图还会发旧的那张缩略图出去。
 */
const keyOf = (full: string, width: number, size: number, mtimeMs: number) =>
  createHash('sha1').update(`${full}:${size}:${Math.round(mtimeMs)}:${width}`).digest('hex').slice(0, 16)

/** 这一档在缓存目录里的文件名。也是它在云上的名字（archive.ts 的 derived/），所以不用先缩就能问云上有没有 */
export const thumbName = (full: string, width: number, size: number, mtimeMs: number) =>
  `thumb-${keyOf(full, width, size, mtimeMs)}-${width}.webp`

export interface Thumb {
  /** 缩略图在本地的绝对路径 */
  path: string
  /** 缓存键，直接当 ETag 用（源变了它就变） */
  key: string
  /** 字节数，拿来写 content-length */
  size: number
}

/**
 * 拿这个文件在这一档的缩略图。缩不出来返回 null，调用方照发原图。
 *
 * `size` / `mtimeMs` 从调用方那次 `stat` 里带进来 —— 那边本来就 stat 过了，
 * 这儿再 stat 一遍是白跑一次盘，而且两次之间文件可能已经换了（键就不准了）。
 */
export async function thumbOf(
  full: string, width: number, size: number, mtimeMs: number,
  /** `src` 是 ffmpeg 真去读的地方，默认就是 `full`；本机已经删掉、只剩云上那份时传它的签名地址（local-cache.ts），缓存键照旧按 `full` 算 */
  src: string = full,
): Promise<Thumb | null> {
  const key = keyOf(full, width, size, mtimeMs)
  const out = resolve(paths.cache(), thumbName(full, width, size, mtimeMs))

  const hit = await sizeOf(out)
  if (hit !== null) return { path: out, key, size: hit }

  const running = inflight.get(out)
  if (running) {
    const p = await running
    if (!p) return null
    const s = await sizeOf(p)
    return s === null ? null : { path: p, key, size: s }
  }

  const task = thumbnailSlot(() => make(src, out, width)).catch((err) => {
    // 缩不出来不是错误路径，是「这张就用原图」。留一行日志够了，别往上抛
    console.warn(`[thumb] ${full} → ${width}px 失败：${(err as Error).message}`)
    return null
  })
  inflight.set(out, task)
  try {
    const p = await task
    if (!p) return null
    const s = await sizeOf(p)
    return s === null ? null : { path: p, key, size: s }
  } finally {
    inflight.delete(out)
  }
}

const sizeOf = async (f: string): Promise<number | null> => {
  try {
    const s = await stat(f)
    return s.isFile() ? s.size : null
  } catch {
    return null
  }
}

/**
 * 真去缩一张。
 *
 * `scale=min(W\,iw):-2` 三件事一起做完：
 *   - `min(W,iw)` —— **只缩不放**。源本来就比 W 窄就原尺寸出，
 *     否则一张 300px 的小图会被插值成 1024，白花内存还更糊。
 *   - 那个 `\,` 是必须的：ffmpeg 的滤镜串用逗号分隔滤镜，
 *     `min(1024,iw)` 不转义会被当成两个滤镜，报的错跟表达式毫无关系。
 *     execFile 不过 shell，所以只能靠反斜杠转，写引号会变成字面量。
 *   - `-2` 让高度跟着比例走并对齐到偶数（编码器不吃奇数）。
 *
 * 先写 `.tmp` 再 rename：并发时 `inflight` 那道闸只管同一个进程内，
 * 换台机器/重启期间照样可能两个人同时缩同一张。rename 在同一个文件系统上是原子的,
 * 于是最坏情况是白缩一次，绝不会有人读到半个文件。
 */
async function make(src: string, out: string, width: number): Promise<string | null> {
  await mkdir(paths.cache(), { recursive: true })
  const tmp = `${out}.${process.pid}.tmp.webp`
  try {
    await run('ffmpeg', [
      '-y', '-v', 'error', '-threads', '1', '-filter_threads', '1', '-i', src,
      '-vf', `scale=min(${width}\\,iw):-2:flags=lanczos`,
      // WebP 而不是 JPEG：同等观感体积小一半，而且**保留透明**——
      // 抠好的资产图走 JPEG 会被压出一圈黑底，那是画面错误不是画质损失
      '-c:v', 'libwebp', '-quality', '82',
      // 动图/多帧输入只取第一帧，别缩出一个几十帧的 webp 来
      '-frames:v', '1',
      tmp,
    ], { maxBuffer: MAX_BUFFER, timeout: TIMEOUT_MS, env: mediaToolEnv(src) })

    /**
     * ffmpeg 的退出码不可信（`pipeline/edit.ts` 文件头第 1 条记了那次栽跟头），
     * 所以按「文件在不在、有多大」判。
     * 缩完反而比原图大就别用它 —— 那多半是源本来就很小，
     * 再多一次请求一次解码不值当。
     */
    const a = await sizeOf(tmp)
    const b = await sizeOf(src)
    if (a === null || a === 0 || (b !== null && a >= b)) {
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
