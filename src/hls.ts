/**
 * 首页那面墙上的悬停预览片 —— 把一部成片转成 480p 的 HLS，逐段发。
 *
 * 卡悬停就播，播的**不是切出来的一小段预览，是整片**。
 * 一开始我以为要用 ffmpeg 切前三五秒 —— 方向就错了。
 *
 * **贵不贵跟文件多大无关，跟协议有关。** HLS 是分段发的：
 *
 *     master.m3u8 → 480p/index.m3u8 → 480p/seg0000.m4s, seg0001.m4s, …
 *
 * 悬停多久拉多少段，鼠标一走就不拉了。一部 835 秒的片子，扫过去一秒钟只落地一两段。
 * 我们墙上最大那部成片是 339.5 MB（白瓷·伊莎登场战），整个文件挂上去悬停一次就是灾难；
 * 转成 480p 分段之后，同样悬停一秒钟只要几十 KB。
 *
 * 三个决定，都是权衡过的：
 *
 * 1. **段用 fMP4（`.m4s`）不用 TS。** TS **不能直接喂给 MSE** ——
 *    浏览器的 SourceBuffer 只吃 fMP4，中间要一层 TS→fMP4 的 remux
 *    （hls.js 里那一大坨 mux.js 干的就是这件事）。
 *    我们零运行时依赖，不打算为一个悬停预览引一个播放器库；
 *    换成 `-hls_segment_type fmp4` 之后，段可以**原样 append**，
 *    前端那个播放器就只剩「读清单、按顺序 fetch、appendBuffer」，一百行出头。
 *    代价是老 Safari 不认 fMP4 HLS —— 而 Safari 本来就原生支持 HLS，
 *    那一支走 `<video src=index.m3u8>` 直接放，压根不进 MSE 这条路（见 `canPlayType` 那一支）。
 * 2. **只转一档 480p，但照样发 `master.m3u8`。** 一档不需要主清单，
 *    写它是为了留着 `480p/` 这一层目录，
 *    将来加 720p 只是多跑一次 ffmpeg 多写一行，不用动前端和路由。
 * 3. **转不出来就没有悬停播放，卡停在封面。** 这跟 `thumb.ts` 的「缩不出来发原图」同向：
 *    预览是锦上添花，不能因为它把一面墙变成裂图。
 *    用户 2026-08-27 拍的板原话是「没有成片卡的就停在封面」——
 *    「转好了没有」和「有没有成片」在界面上是同一件事，都是安静地不播。
 *
 * 一个有意的偷懒：**不落库，就绪状态和「过没过期」都记在 `hls/list.json` 里。**
 * 加列就要在生产库上跑迁移，而 `src/db/index.ts` 顶层就开真库跑迁移（CLAUDE.md 那条坑），
 * 为这点东西冒那个险不值 —— 而且这份状态天然就该跟着那个目录一起被删。
 */

import { execFile } from 'node:child_process'
import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { queueArchive } from './archive.ts'
import { config, paths } from './config.ts'

const run = promisify(execFile)

/** 这一档的高。改它之前先想清楚 `master.m3u8` 里那行 BANDWIDTH 也要跟着改 */
const H = 480
/** 一段几秒。2 秒也是「悬停一下只拉一两段」的由来 */
const SEG = 2

/** 一份预览片在磁盘上的目录：`data/shares/<id>/hls/` */
export const hlsDir = (shareId: string) => resolve(paths.share(shareId), 'hls')

/**
 * 转好的东西的清单，落在 `hls/list.json`。它同时回答两个问题：
 *
 * 1. **就绪了没有、有几支**（`clips`）——一张画布可以有好几张成片卡，全都要播；
 * 2. **是不是还算数**（`src`）——作者改完片子再点一次「更新分享」，
 *    源文件换了，转好的这份就过期了。没有这一半的话 `makeHls` 见到目录在就跳过，
 *    墙上封面和快照都换了、悬停播的还是上一版，而且**永远不会自己好**。
 */
interface HlsList {
  /** 发给前端的相对路径（走 `/media`），按播放顺序 */
  clips: string[]
  /** 转的时候那几个源文件长什么样。路径 / 体积 / mtime 有一个对不上就重转 */
  src: { p: string; s: number; m: number }[]
}

/** 源文件此刻的指纹。文件不在就抛 —— 调用方那儿「不在」等于「没有成片」，不是这儿的事 */
const fingerprint = (p: string) => {
  const st = statSync(p)
  return { p, s: st.size, m: Math.floor(st.mtimeMs) }
}

function readList(shareId: string): HlsList | null {
  try {
    const j = JSON.parse(readFileSync(resolve(hlsDir(shareId), 'list.json'), 'utf8')) as HlsList
    return Array.isArray(j.clips) && Array.isArray(j.src) ? j : null
  } catch {
    return null // 没转过、或者写坏了。两种都当「没有」，重转一次就好
  }
}

/**
 * 这份分享转好的预览片，按播放顺序。一支都没有就是空数组。
 *
 * `list.json` 是 `makeHls` **最后**写进 tmp 目录、再整个目录 rename 过去的，
 * 所以「读得到 list.json」等价于「整份转完了」—— 不会有人读到半份。
 */
export function hlsReady(shareId: string): string[] {
  return readList(shareId)?.clips ?? []
}

/** 同一份正在转的时候别再起一个 ffmpeg —— 一部片子转一次就要几分钟 CPU */
const inflight = new Map<string, Promise<boolean>>()

/**
 * 把这份分享的**每一支成片**都转成 480p HLS，放进 `hls/0/`、`hls/1/`…
 *
 * 一支都没有（`srcs` 空）就当没成片：把可能存在的旧目录删掉再返回 false ——
 * 作者把成片卡删了之后，墙上那块该跟着不播，而不是接着播一支已经不在画布上的片子。
 *
 * 已经转过、而且**源文件一个都没变**就直接返回 true。变了就整份重转：
 * 「更新分享」换的是内容，预览片跟着换是同一件事的一部分。
 *
 * **不 await 也行**：调用方（分享那一刻）故意不等它 —— 转一部 14 分钟的片子要几分钟，
 * 让作者按下「分享」之后盯着转圈是不可接受的。墙上那块先出现、不播；
 * 转完了下一次刷新就会播。这也是为什么就绪状态要能从文件系统单独问出来。
 */
export function makeHls(srcs: string[], shareId: string): Promise<boolean> {
  const dir = hlsDir(shareId)

  if (srcs.length === 0) {
    rmSync(dir, { recursive: true, force: true })
    return Promise.resolve(false)
  }

  /*
   * 还算不算数：把源文件此刻的指纹跟转的时候那一份逐个对。
   * 数不一样、路径不一样、体积或 mtime 不一样 —— 任何一条对不上就重转。
   *
   * 用「体积 + mtime」而不是内容哈希：成片动辄几百 MB，为了判「变没变」
   * 去读一遍全文件比重转本身还贵一大截。拼片是 ffmpeg 现写出来的新文件，
   * 改了内容 mtime 一定动 —— 这个判据对这一类文件足够。
   */
  const want = srcs.map((p) => {
    try {
      return fingerprint(p)
    } catch {
      return null // 源没了，下面 build 里会跳过它
    }
  }).filter((f): f is { p: string; s: number; m: number } => f !== null)
  const have = readList(shareId)?.src
  const same = have && have.length === want.length &&
    have.every((h, i) => h.p === want[i].p && h.s === want[i].s && h.m === want[i].m)
  if (same) return Promise.resolve(true)

  const running = inflight.get(dir)
  if (running) return running

  const task = build(srcs, dir).catch((err) => {
    // 转不出来不是错误路径，是「这块卡不播」。留一行日志够了，别往上抛
    console.warn(`[hls] ${shareId} 失败：${(err as Error).message}`)
    return false
  })
  inflight.set(dir, task)
  task.finally(() => inflight.delete(dir))
  return task
}

async function build(srcs: string[], dir: string): Promise<boolean> {
  /*
   * 先转进 `.tmp`、整个目录 rename 过去。
   *
   * 理由和 `thumb.ts` 那句「先写 .tmp 再 rename」一样，但这儿更要紧：
   * 一份 HLS 是**几十上百个文件**，中途失败留下的是半份清单加一半的段。
   * 几支成片就更要紧了 —— 转到第二支挂掉的话，留下的是「第一支能播、
   * 第二支的目录在但清单指向不存在的段」，前端拿到它只会一直卡着。
   * 整份转完再 rename 一个目录（同一个文件系统上是原子的），
   * 最坏情况就只是白转一次。
   */
  const tmp = `${dir}.tmp-${process.pid}`
  rmSync(tmp, { recursive: true, force: true })

  const clips: string[] = []
  const src: { p: string; s: number; m: number }[] = []
  const shareId = dir.split('/').slice(-2)[0]

  for (const one of srcs) {
    if (!existsSync(one)) {
      // 卡还在但文件被清过。跳过它继续转别的 —— 一支坏掉不该让整块卡不播
      console.warn(`[hls] 源文件不在，跳过：${one}`)
      continue
    }
    const i = clips.length
    await encode(one, resolve(tmp, String(i)))
    clips.push(`shares/${shareId}/hls/${i}/master.m3u8`)
    src.push(fingerprint(one))
  }
  if (clips.length === 0) throw new Error('没有一支源文件还在盘上')

  // **list.json 最后写**：它一出现就代表整份好了，`hlsReady` 认的就是这个
  writeFileSync(resolve(tmp, 'list.json'), JSON.stringify({ clips, src }))
  rmSync(dir, { recursive: true, force: true })
  renameSync(tmp, dir)
  /* 整份排进上云队列（2026-10-15）：原来 HLS 只在本机，本机只做临时中转之后它也得在云上有一份 ——
     墙上悬停 / 详情页播的段本机删了就从云上转发（/media 的 proxyFromCloud）。list.json 也传，但本机那份不删（local-cache.ts） */
  for (const name of readdirSync(dir, { recursive: true }) as string[]) {
    const full = resolve(dir, name)
    if (statSync(full).isFile()) queueArchive(relative(config.dataDir, full).split('\\').join('/'))
  }
  return true
}

/** 转一支，落进 `out/`（里面是 `master.m3u8` + `480p/`）。out 必须还不存在 */
async function encode(src: string, out: string): Promise<void> {
  mkdirSync(resolve(out, `${H}p`), { recursive: true })

  await run('ffmpeg', [
    '-nostdin', '-y',
    '-i', src,
    '-map', '0:v:0',
    // `0:a?` 那个问号是「有就带上，没有也别报错」—— 我们的成片有一多半是没有声轨的
    '-map', '0:a?',
    /*
     * `scale=-2:min(480\,ih)` 三件事一起做完，写法照抄 `thumb.ts`：
     *   - `min(480,ih)` 只缩不放，源本来就矮于 480 就原样出；
     *   - `-2` 让宽度跟着比例走并对齐到偶数（编码器不吃奇数）；
     *   - 那个 `\,` 不能省 —— ffmpeg 用逗号分隔滤镜，不转义会被当成两个滤镜，
     *     报的错跟表达式毫无关系。execFile 不过 shell，只能靠反斜杠转。
     */
    '-vf', `scale=-2:min(${H}\\,ih)`,
    /*
     * `-level:v 3.1` 是钉死的，不是随手写的：主清单里那句 `CODECS="avc1.4d401f"`
     * 的最后两位 `1f` = 31 = level 3.1，**必须和真实编码出来的对得上**，
     * 否则 `MediaSource.isTypeSupported` 过了、`addSourceBuffer` 也过了，
     * 到 append 才炸，而且报的是一句看不出所以然的 decode error。
     * 480p 用 3.1 有富余（3.1 撑得住 720p30）。
     */
    '-c:v', 'libx264', '-profile:v', 'main', '-level:v', '3.1',
    '-preset', 'veryfast', '-crf', '28',
    /*
     * GOP 锁死成「一段一个关键帧」：`-g 48` 配 24fps 正好 2 秒 = `hls_time`，
     * `-sc_threshold 0` 关掉「遇到镜头切换就插关键帧」。
     * 不锁的后果是段长忽长忽短（ffmpeg 只能在关键帧处切），
     * 悬停那一两秒可能落在一个 9 秒的段里 —— 那就白省了。
     */
    '-g', '48', '-keyint_min', '48', '-sc_threshold', '0',
    '-c:a', 'aac', '-b:a', '64k', '-ac', '2',
    '-f', 'hls',
    '-hls_time', String(SEG),
    '-hls_playlist_type', 'vod',
    '-hls_segment_type', 'fmp4',
    '-hls_fmp4_init_filename', 'init.mp4',
    '-hls_segment_filename', resolve(out, `${H}p`, 'seg%04d.m4s'),
    resolve(out, `${H}p`, 'index.m3u8'),
  ], { timeout: 45 * 60_000, maxBuffer: 8 << 20 })

  if (!existsSync(resolve(out, `${H}p`, 'index.m3u8'))) throw new Error('ffmpeg 没写出清单')

  /*
   * 主清单。一档也写，理由见文件头 §2。
   *
   * BANDWIDTH 是必填且**必须是上限**（播放器按它选档）；480p crf28 实测在 400–900 kbps，
   * 写 1200000 留够余量 —— 只有一档的时候它只影响播放器要不要先探带宽，写小了反而会卡。
   *
   * **`CODECS` 那一串是这份清单里最要紧的东西**，因为前端要拿它去
   * `addSourceBuffer()`。写错的后果分两种，第二种特别难查：
   *   - 写了浏览器不认的 → `isTypeSupported` 当场 false，报得很清楚；
   *   - **给一个没有声轨的片子写上 `mp4a.40.2` → 什么都不报，画面就是不动。**
   *     MSE 认为这条流应该有音频，于是一直等音频数据，等一个永远不会来的东西。
   *     我们的成片有一多半没声轨（拼的是一段段无声视频），所以这一支是常态不是例外。
   * 所以先 ffprobe 数一下真有没有音频，按结果写。
   */
  const hasAudio = await probeAudio(resolve(out, `${H}p`, 'init.mp4'))
  const codecs = hasAudio ? 'avc1.4d401f,mp4a.40.2' : 'avc1.4d401f'
  writeFileSync(resolve(out, 'master.m3u8'),
    '#EXTM3U\n#EXT-X-VERSION:7\n' +
    `#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x${H},CODECS="${codecs}"\n` +
    `${H}p/index.m3u8\n`)
}

/**
 * 这份转出来的 HLS 里到底有没有声轨。
 *
 * 问的是 **`init.mp4`（转码产物）**，不是源文件 —— 我们给 ffmpeg 的是 `-map 0:a?`，
 * 「有就带、没有也别报错」。源有声轨不等于产物有（滤镜链、编码器都可能把它掐掉），
 * 而 `CODECS` 要描述的是**产物**。问错对象就等于没问。
 *
 * 问不出来就当**没有音频**：漏写 `mp4a.40.2` 的后果是音频不出声（画面照播），
 * 多写的后果是整个画面不动（见调用处那段）。两个方向的坏处差着数量级，往轻的那边倒。
 */
async function probeAudio(init: string): Promise<boolean> {
  try {
    const { stdout } = await run('ffprobe', [
      '-v', 'error', '-select_streams', 'a',
      '-show_entries', 'stream=index', '-of', 'csv=p=0', init,
    ], { timeout: 30_000 })
    return stdout.trim().length > 0
  } catch (err) {
    console.warn(`[hls] ffprobe 数声轨失败，当无声处理：${(err as Error).message}`)
    return false
  }
}
