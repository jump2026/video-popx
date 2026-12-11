import { execFile } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { readFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { config, paths } from '../config.ts'
import { LlmError, respond, type LlmPricing, type LlmUsage } from '../gateway/llm.ts'

/**
 * 逐帧拉片的引擎：把一段视频切开，再让模型给每一片起个名字。
 *
 * 分两半，**两半的失败后果完全不同**，所以代码里也一直分着：
 *
 *   切（ffmpeg，本地，零成本）—— 场景切分 / 抽代表帧 / 切片段 / 抽音轨。
 *     失败了重跑一次就行，不涉及钱。
 *   认（`/v1/responses`，一次请求，真花钱）—— 给每一片起一个带信息的名字。
 *     token 一旦烧掉就得记账，哪怕后面解析失败（`llm.ts` 的 `LlmError.spent`）。
 *
 * 所以顺序是**先切帧、再认、最后切片段**：帧必须先有，模型才看得见；
 * 而**切哪几段片段是模型圈的**（`planMoves`），所以片段只能排在「认」后面。
 * 切的那一半出问题，一分钱都没花；反过来先问模型，帧还没抽出来就没得问。
 * 中转没配（`config.llmReady === false`）时整个「认」那一半跳过，
 * 名字给客观值（`S01 · 3.5s`），骨架照出 —— 那本身就有用。
 *
 * 三件量出来的事：
 *
 * 1. **光有阈值切不对。** 实测 31 个切点里前 15s 一个都没有（慢起段），
 *    26.0–26.3s 之间挤了 5 个（快切蒙太奇）。所以切完还要合并太短的、补切太长的。
 * 2. **切片段不能 `-c copy`。** 它会吸附到最近的关键帧：要 4.5s 切出来 4.534s。
 *    误差带进时间码，用户按着时间码回源片就对不上。所以重编码。
 * 3. **ffmpeg 的退出码不可信**（`assemble.ts` 顶上那段：丢掉三段还 exit 0）。
 *    所以切完每一段都 probe 对账，对不上的**当场说出来**，不静静地少一段。
 */

const run = promisify(execFile)

/** ffmpeg 那点日志和 metadata 输出撑不满，但 4K 源的 showinfo 能刷很久 —— 给足 */
const MAX_BUFFER = 64 * 1024 * 1024

/**
 * 跑一发 ffmpeg / ffprobe。
 *
 * `signal` 一路传下去就是「真取消」的全部实现：
 * `execFile` 收到 abort 会**杀掉子进程**，不是只把 Promise 拒了让它在后台接着烧 CPU。
 */
async function ff(bin: 'ffmpeg' | 'ffprobe', args: string[], signal?: AbortSignal) {
  return run(bin, args, { maxBuffer: MAX_BUFFER, signal })
}

// ---------------------------------------------------------------- 探测

export interface MediaInfo {
  width: number
  height: number
  /** 秒。容器时长，不是流时长 —— 拉片的时间码全部相对它 */
  duration: number
  fps: number
  /** 视频流编码。用于把客观媒体信息交给不调用模型的分析器。 */
  codec: string
  hasAudio: boolean
  audioCodec: string
}

export async function probeMedia(file: string, signal?: AbortSignal): Promise<MediaInfo> {
  const { stdout } = await ff('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration',
    '-of', 'json',
    file,
  ], signal)
  const j = JSON.parse(stdout) as {
    streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string }[]
    format?: { duration?: string }
  }
  const streams = j.streams ?? []
  const v = streams.find((s) => s.codec_type === 'video')
  const a = streams.find((s) => s.codec_type === 'audio')
  return {
    width: v?.width ?? 0,
    height: v?.height ?? 0,
    duration: Number(j.format?.duration ?? 0),
    fps: rate(v?.r_frame_rate ?? ''),
    codec: v?.codec_name ?? '',
    hasAudio: Boolean(a),
    audioCodec: a?.codec_name ?? '',
  }
}

/** ffprobe 的 r_frame_rate 是 "24000/1001" 这种分数 */
function rate(s: string): number {
  const [a, b] = s.split('/')
  const n = Number(a) / (Number(b) || 1)
  return Number.isFinite(n) && n > 0 ? n : 0
}

// ---------------------------------------------------------------- 场景切分

export interface Segment {
  /** 1 起，就是名字里那个 S01 / M01 的号 */
  index: number
  /** 源片时间轴上的起点、终点（秒） */
  in: number
  out: number
}

export interface SplitOptions {
  /** 场景变化阈值。0.3 是 ffmpeg 社区的常用起点，实测在快切蒙太奇上偏灵敏，靠下面两条兜 */
  threshold: number
  /** 最短镜头。比这短的切点直接丢掉 —— 快切段里 0.3 秒挤 5 刀，切出来全是没法看的碎片 */
  minShot: number
  /** 最长镜头。比这长的补切 —— 慢起段前 15 秒一刀都没有，不补就是一张图代表 15 秒 */
  maxShot: number
  /** 最多切几段。超了就从最短的相邻两段开始并，直到够数 */
  cap: number
}

/**
 * 找切点。返回的是**源片时间轴上的秒**，升序。
 *
 * 先缩到 320 宽再判：场景分数是逐像素差的统计量，缩小之后阈值才跟分辨率无关 ——
 * 同一个 0.3，在 4K 上和在 480p 上判出来的刀数能差一倍。顺带省掉大半解码之后的开销。
 *
 * 输出走 `metadata=print:file=-`（stdout）而不是 `showinfo`（stderr）：
 * showinfo 是按 info 级日志打的，`-v error` 一开就什么都没有了，
 * 而不开 `-v error` 的话 4K 源能刷出几十兆日志混在里面。
 */
export async function sceneCuts(file: string, threshold: number, signal?: AbortSignal): Promise<number[]> {
  const { stdout } = await ff('ffmpeg', [
    '-hide_banner', '-nostats', '-v', 'error',
    '-i', file,
    '-an',
    '-vf', `scale=320:-2,select='gt(scene,${threshold})',metadata=print:file=-`,
    '-f', 'null', '-',
  ], signal)
  const out: number[] = []
  for (const m of stdout.matchAll(/pts_time:([0-9.]+)/g)) {
    const t = Number(m[1])
    if (Number.isFinite(t)) out.push(t)
  }
  return out.sort((a, b) => a - b)
}

/**
 * 切点 → 段落。**这一步才是「切得对不对」的关键**，阈值只是原料。
 *
 * 三道，顺序不能换：
 *   1. 合并太短的：一刀离上一刀不足 `minShot` 就丢掉这一刀（丢的是新的那把，
 *      保留先出现的边界 —— 段的起点比终点重要，起点错了整段内容都不对）。
 *   2. 补切太长的：超过 `maxShot` 的段按等分补刀。等分而不是再降阈值重切：
 *      慢起段本来就没有场景变化，再灵敏也切不出来，硬切成等长反而是诚实的。
 *   3. 封顶：还超过 `cap` 段就从**最短的相邻两段**开始合并。从最短的并起，
 *      丢掉的信息最少；从头并起会把开头几刀全糊掉。
 */
export function planSegments(cuts: number[], duration: number, o: SplitOptions): Segment[] {
  const marks: number[] = [0]
  for (const t of cuts) {
    if (!(t > 0 && t < duration)) continue
    if (t - marks[marks.length - 1]! < o.minShot) continue
    marks.push(t)
  }
  // 末段太短就把最后一刀撤了，宁可最后一段长一点，也不留一个 0.2 秒的尾巴
  while (marks.length > 1 && duration - marks[marks.length - 1]! < o.minShot) marks.pop()
  marks.push(duration)

  let spans: [number, number][] = []
  for (let i = 0; i < marks.length - 1; i++) {
    const [a, b] = [marks[i]!, marks[i + 1]!]
    const n = Math.max(1, Math.ceil((b - a) / o.maxShot))
    const step = (b - a) / n
    for (let k = 0; k < n; k++) spans.push([a + k * step, a + (k + 1) * step])
  }

  while (spans.length > o.cap) {
    let best = 0
    let bestLen = Infinity
    for (let i = 0; i < spans.length - 1; i++) {
      const len = spans[i + 1]![1] - spans[i]![0]
      if (len < bestLen) [best, bestLen] = [i, len]
    }
    spans = [
      ...spans.slice(0, best),
      [spans[best]![0], spans[best + 1]![1]] as [number, number],
      ...spans.slice(best + 2),
    ]
  }

  return spans.map(([a, b], i) => ({ index: i + 1, in: round2(a), out: round2(b) }))
}

const round2 = (n: number) => Math.round(n * 100) / 100

// ---------------------------------------------------------------- 抽帧 / 切片 / 抽音轨

/**
 * 抽一帧。**源片原始分辨率，不缩不改**。送去给模型看的那份另外缩，见 `shrink()`。
 *
 * `-ss` 放在 `-i` **前面**：这是关键帧快进，一小时的片子抽第 3000 秒也是毫秒级；
 * 放后面是逐帧解码到那儿，40 帧能跑几分钟。精度损失在抽帧这件事上无所谓 ——
 * 代表帧早半格晚半格是同一个镜头。切片段那边就不能这么随便，见 `cutClip`。
 */
export async function grabFrame(file: string, at: number, out: string, signal?: AbortSignal): Promise<void> {
  await ff('ffmpeg', ['-y', '-v', 'error', '-ss', at.toFixed(3), '-i', file, '-frames:v', '1', '-q:v', '2', out], signal)
}

/** 送去给模型看的那份：缩到 `BREAKDOWN_FRAME_WIDTH` 宽。640 宽一帧 ≈217 token，1280 要 900+ */
export async function shrink(src: string, out: string, width: number, signal?: AbortSignal): Promise<void> {
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vf', `scale=${width}:-2`, '-q:v', '4', out], signal)
}

/**
 * 切一段。**重编码，不是 `-c copy`。**
 *
 * `-c copy` 会把起点吸附到最近的关键帧：实测要 4.5s 切出来 4.534s。
 * 那 0.034 秒本身无所谓，坏在**时间码撒了谎** ——
 * 卡上写着「源片 0.5–5.0s」，用户按着这个数回源片去找，看到的是别的画面。
 * 重编码慢一点，换的是「卡上那两个数是真的」。
 *
 * `-ss` 在 `-i` 前面同样是快进，但重编码这条路上 ffmpeg 会解码到精确位置再开始输出，
 * 所以既快又准。准不准不靠说的 —— 下面 `cutClips` 每一段都 probe 对账。
 */
async function cutClip(
  file: string,
  seg: Segment,
  out: string,
  hasAudio: boolean,
  signal?: AbortSignal,
): Promise<void> {
  const args = ['-y', '-v', 'error', '-ss', seg.in.toFixed(3), '-i', file, '-t', (seg.out - seg.in).toFixed(3)]
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p')
  if (hasAudio) args.push('-c:a', 'aac', '-b:a', '128k')
  else args.push('-an')
  args.push('-movflags', '+faststart', out)
  await ff('ffmpeg', args, signal)
}

/** 音轨按源编码原样搬出来，零重编码。容器得对上，不然播放器打不开 */
const AUDIO_EXT: Record<string, string> = {
  aac: 'm4a', alac: 'm4a', mp3: 'mp3', flac: 'flac', opus: 'opus', vorbis: 'ogg',
  pcm_s16le: 'wav', pcm_s24le: 'wav', pcm_f32le: 'wav',
}

// ---------------------------------------------------------------- 响度

/**
 * 整条音轨里**最带劲的那一段**在哪儿。
 *
 * 这是知道并接受的降级：理想是把 BGM **分离**出来，
 * 而中转的 370 个模型里没有一个能做音源分离（46 个音频命中全是 TTS / ASR / omni /
 * 音乐生成）。拿不到「纯 BGM」，拿得到「哪一段最带劲」。
 *
 * 用 EBU R128 的瞬时响度（M，每 100ms 一个点）而不是峰值：峰值会被一声枪响带跑，
 * 而我们要找的是「持续热闹的一段」。取窗内**线性能量的均值**再比 —— dB 是对数，
 * 直接平均 dB 等于给安静的采样点过高的权重。
 *
 * 拿不到采样点（纯静音、或者滤镜没输出）就回 null，调用方退回「从头取一段」并说明。
 */
async function loudestWindow(
  file: string,
  windowSec: number,
  signal?: AbortSignal,
): Promise<{ in: number; out: number; lufs: number } | null> {
  const { stdout } = await ff('ffmpeg', [
    '-hide_banner', '-nostats', '-v', 'error',
    '-i', file,
    '-af', 'ebur128=metadata=1,ametadata=print:key=lavfi.r128.M:file=-',
    '-f', 'null', '-',
  ], signal)

  const t: number[] = []
  const e: number[] = []
  let at = -1
  for (const line of stdout.split('\n')) {
    const p = /pts_time:([0-9.]+)/.exec(line)
    if (p) {
      at = Number(p[1])
      continue
    }
    const m = /lavfi\.r128\.M=(-?[0-9.]+)/.exec(line)
    if (m && at >= 0) {
      t.push(at)
      // dB → 线性能量。−70 以下是 ebur128 对静音的哨兵值，按 0 算
      const db = Number(m[1])
      e.push(db <= -70 ? 0 : 10 ** (db / 10))
    }
  }
  if (t.length < 2) return null

  // 前缀和，窗口滑一遍。采样点约 10Hz，几分钟的片子也就几千个
  const pre = [0]
  for (const v of e) pre.push(pre[pre.length - 1]! + v)

  let best = { in: t[0]!, out: t[0]! + windowSec, mean: -1 }
  let j = 0
  for (let i = 0; i < t.length; i++) {
    if (t[i]! + windowSec > t[t.length - 1]!) break
    while (j < t.length && t[j]! < t[i]! + windowSec) j++
    const n = j - i
    if (n <= 0) continue
    const mean = (pre[j]! - pre[i]!) / n
    if (mean > best.mean) best = { in: t[i]!, out: t[i]! + windowSec, mean }
  }
  // 整条都比窗口短：上面那个 break 一次都没跑，best 还是初值，交给调用方按整条处理
  if (best.mean < 0) return null
  return { in: round2(best.in), out: round2(best.out), lufs: Math.round(10 * Math.log10(best.mean) * 10) / 10 }
}

// ---------------------------------------------------------------- 命名（花钱那一半）

export interface Naming {
  shots: { index: number; shotSize: string; angle: string; content: string; role: string; camera: string }[]
  groups: { from: number; to: number; title: string; flow: string }[]
  /**
   * 动态维度要切哪几段。**这是「挑」不是「切」**，见 `planMoves` 上面那段。
   * from/to 是段号（含），允许并相邻段、允许跳过、允许整段不选。
   */
  moves: { from: number; to: number; camera: string; content: string; role: string }[]
  music: { style: string; section: string; texture: string; role: string }
  summary: string
}

/**
 * 输出必须走 JSON schema，别指望它自由发挥的格式稳定。
 *
 * `strict: true` 要求每一层都写全 `required` 和 `additionalProperties: false`，
 * 少一处中转直接 400 —— 那一发不烧 token，但也就什么都拿不到。
 */
const NAMING_SCHEMA = {
  name: 'shot_breakdown',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['shots', 'groups', 'moves', 'music', 'summary'],
    properties: {
      shots: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['index', 'shotSize', 'angle', 'content', 'role', 'camera'],
          properties: {
            index: { type: 'integer', description: '第几段，跟提示词里给的段号对应' },
            shotSize: { type: 'string', description: '景别：远景/全景/中景/近景/特写 之一' },
            angle: { type: 'string', description: '机位：正面/侧面/背面/俯视/仰视/过肩 之类，四个字以内' },
            content: { type: 'string', description: '这一帧画的是什么，十个字以内' },
            role: { type: 'string', description: '这一镜在叙事里干什么，八个字以内' },
            camera: { type: 'string', description: '运镜。给了两帧就比较它们判断推/拉/摇/移/环绕/静止，十个字以内' },
          },
        },
      },
      groups: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['from', 'to', 'title', 'flow'],
          properties: {
            from: { type: 'integer', description: '这一组从第几段起（含）' },
            to: { type: 'integer', description: '到第几段止（含）' },
            title: { type: 'string', description: '这一段落叫什么，八个字以内' },
            flow: { type: 'string', description: '内容走向，用 → 连起来，如「环境→女剑客→男剑客」' },
          },
        },
      },
      moves: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['from', 'to', 'camera', 'content', 'role'],
          properties: {
            from: { type: 'integer', description: '这一段运镜参考从第几段起（含）' },
            to: { type: 'integer', description: '到第几段止（含）。要跨几段就跨，别一段一条' },
            camera: { type: 'string', description: '这一段的运镜，如「环绕」「快速拉远+环绕」，十个字以内' },
            content: { type: 'string', description: '这一段画的是什么，十个字以内' },
            role: { type: 'string', description: '拿它当什么参考，八个字以内' },
          },
        },
      },
      music: {
        type: 'object',
        additionalProperties: false,
        required: ['style', 'section', 'texture', 'role'],
        properties: {
          style: { type: 'string', description: '整片的音乐风格，八个字以内' },
          section: { type: 'string', description: '挑出来那一段属于哪个段落，八个字以内' },
          texture: { type: 'string', description: '那一段的听感，如「低频鼓点+金属碰撞」' },
          role: { type: 'string', description: '拿它当什么参考，八个字以内' },
        },
      },
      summary: { type: 'string', description: '整片一句话总结，以及分组时做过的取舍' },
    },
  },
} as const

const INSTRUCTIONS =
  '你是拉片师。看图，按 JSON schema 输出，全部用中文，不要出现「图片」「这张图」这类指代词 —— ' +
  '你写的每一格都会直接变成画布上的节点名，读的人看不到你在看什么。' +
  '宁可写得具体（「女剑客侧脸」）也不要写得安全（「人物特写」）。'

/** 一段运镜参考：源片上的一段区间，外加它叫什么 */
interface MoveSpan {
  in: number
  out: number
  camera: string
  content: string
  role: string
}

/** 一段运镜参考至少要这么长，不然画面里根本读不出「推」还是「摇」 */
const MOVE_MIN = 4
/**
 * 一段最长这么长。段长 **4.5–9s** 就够，没必要上两位数 ——
 * 这一格是**参考**不是**选段**，看得出运镜就够了，铺得越长越像在重发源片。
 * 2026-09-19 第一版改完没设上限，模型一口气圈到 19.7s，正是这个毛病。
 */
const MOVE_MAX = 10
/** 最多挑这么多段，不上两位数 */
const MOVE_CAP = 8

/**
 * 动态维度切哪几段。**这是「挑」，不是「切」**。
 *
 * 原来是「每个场景切一段」：68.8s 的《白瓷》切出 20 段，最短的 M18 只有 1.3 秒，
 * 名字却写着「绕红色光束横移」。**1.3 秒里读不出任何运镜**，那个词是模型对着
 * 两张帧编出来的，比不写更坏。
 *
 * 段数不该等于场景数：可以有意跳过中间，也可以连续铺满。
 * 段长在 4.5–9s 这一档 —— 那才是一段运镜看得出来的长度。
 *
 * 所以改成：模型在**已经切好的场景段**上圈范围（可并相邻、可跳过），我们按它圈的切。
 * 这也把顺序倒了过来：片段变成**先认后切**。原来「先切完再认」的理由是
 * 「切的那一半出问题一分钱都没花」，那条对**帧**仍然成立（帧必须先有，模型才看得见），
 * 对片段则让位给「切出来的东西得是有意义的」—— 反正每一段切完照旧 probe 对账，
 * 丢了会说出来，不会静静地少一段。
 */
export function planMoves(naming: Naming | null, segments: Segment[], duration: number): MoveSpan[] {
  const raw = naming?.moves ?? []
  const out: MoveSpan[] = []
  for (const m of raw) {
    // 模型给的段号先夹回合法区间 —— 它偶尔会回 0 或者越界一位
    const from = Math.min(Math.max(1, Math.trunc(Number(m.from) || 1)), segments.length)
    const to = Math.min(Math.max(from, Math.trunc(Number(m.to) || from)), segments.length)
    const a = segments[from - 1]!.in
    /*
     * 封到 MOVE_MAX。**先往场景边界上收**（走到还装得下的最后一段），
     * 这样切口落在镜头切换处、不会拦腰砍在一个动作中间；
     * 连第一段自己都超长（一个十几秒的长镜头）才退而求其次直接截。
     */
    let b = segments[to - 1]!.out
    if (b - a > MOVE_MAX) {
      let last = -1
      for (let i = from; i <= to; i++) if (segments[i - 1]!.out - a <= MOVE_MAX) last = i
      b = last > 0 ? segments[last - 1]!.out : a + MOVE_MAX
    }
    if (!(b > a)) continue
    // 和已经收下的重叠就丢掉：两段重叠的「运镜参考」在画布上是同一段片子的两张卡
    if (out.some((x) => a < x.out - 0.05 && b > x.in + 0.05)) continue
    out.push({
      in: round2(a),
      out: round2(b),
      camera: String(m.camera || '').trim() || '静止',
      content: String(m.content || '').trim(),
      role: String(m.role || '').trim(),
    })
  }
  out.sort((x, y) => x.in - y.in)
  /*
   * 太短的往后并一段。模型圈的范围偶尔会落在一个 1.5 秒的碎片上 ——
   * 与其切出来再让人发现读不出运镜，不如当场并宽。并到末尾还不够长就留着，
   * 那说明整段片子就这么短（MOVE_MIN 是个下限，不是硬保证）。
   */
  const merged: MoveSpan[] = []
  for (const m of out) {
    const last = merged[merged.length - 1]
    if (last && last.out - last.in < MOVE_MIN && Math.abs(m.in - last.out) < 0.05
        && m.out - last.in <= MOVE_MAX) {
      last.out = m.out
      if (!last.content) last.content = m.content
      continue
    }
    merged.push({ ...m })
  }
  if (merged.length) {
    /*
     * 还短的往后**撑**到下一个场景边界。
     *
     * 上面那道合并只并得动「挨着的下一条」，一条孤零零的短范围（模型只圈了一个
     * 1.6 秒的小段、前后都没人）会原样漏过去 —— 2026-09-19 的脏输入用例里就漏了一条。
     * 撑的时候三面都有界：不越过后一条的起点、不超过 MOVE_MAX、不超出片尾。
     * 撑不到 MOVE_MIN 也就算了，那说明这地方本来就没有更多画面可给。
     */
    for (let i = 0; i < merged.length; i++) {
      const m = merged[i]!
      if (m.out - m.in >= MOVE_MIN) continue
      const ceiling = Math.min(merged[i + 1]?.in ?? duration, m.in + MOVE_MAX, duration)
      for (const s of segments) {
        if (s.out <= m.out || s.out > ceiling + 0.001) continue
        m.out = round2(s.out)
        if (m.out - m.in >= MOVE_MIN) break
      }
      // 场景边界不够用（下一刀太远或者就在片尾），直接撑到天花板
      if (m.out - m.in < MOVE_MIN && ceiling > m.out) m.out = round2(ceiling)
    }
    return merged.slice(0, MOVE_CAP)
  }
  // 模型一段都没圈（或者压根没配中转）：自己并出几段来，别退回「每个场景一段」
  return fallbackMoves(segments, duration)
}

/**
 * 没有模型可问时怎么挑。
 *
 * 退路**不是**「每个场景切一段」（那正是这次要改掉的东西），而是照同一个形状：
 * 从头顺着并相邻段，并到 ≥ MOVE_MIN 秒就收一段，最多 MOVE_CAP 段。
 * 名字这时候是客观值（`M01 · 0.0–6.5s`），跟没配中转时帧的处理一致。
 */
function fallbackMoves(segments: Segment[], duration: number): MoveSpan[] {
  if (!segments.length) return duration > 0 ? [{ in: 0, out: round2(duration), camera: '', content: '', role: '' }] : []
  const out: MoveSpan[] = []
  let start = segments[0]!.in
  for (const s of segments) {
    if (s.out - start >= MOVE_MIN) {
      out.push({ in: round2(start), out: round2(s.out), camera: '', content: '', role: '' })
      start = s.out
      if (out.length >= MOVE_CAP) break
    }
  }
  const tail = segments[segments.length - 1]!.out
  if (out.length < MOVE_CAP && tail - start > 0.5) out.push({ in: round2(start), out: round2(tail), camera: '', content: '', role: '' })
  return out.length ? out : [{ in: round2(segments[0]!.in), out: round2(tail), camera: '', content: '', role: '' }]
}

// ---------------------------------------------------------------- 一次完整的拉片

export interface BreakdownDims {
  storyboard: boolean
  cameraMoves: boolean
  musicRef: boolean
}

export interface FrameProduct {
  index: number
  /** 相对 dataDir */
  path: string
  in: number
  out: number
  name: string
}

export interface ClipProduct extends FrameProduct {
  /** probe 量出来的真实时长，不是我们请求的那个 */
  seconds: number
}

export interface AudioProduct {
  path: string
  in: number
  out: number
  seconds: number
  name: string
  /** 这一条是整轨还是挑出来的那 10 秒 */
  whole: boolean
}

export interface BreakdownGroupPlan {
  kind: 'image' | 'video' | 'audio'
  title: string
  /** 成员在各自数组里的下标 */
  members: number[]
}

export interface BreakdownResult {
  runId: string
  segments: Segment[]
  frames: FrameProduct[]
  clips: ClipProduct[]
  audios: AudioProduct[]
  groups: BreakdownGroupPlan[]
  /** 带时间码的交付说明 */
  delivery: string
  /** 模型认过没有。false = 中转没配，名字是客观值 */
  named: boolean
  model: string | null
  usage: LlmUsage | null
  /** 这一发该收几点。没走模型就是 0 */
  points: number
  /** 一路上的实话：丢了哪一段、为什么退回默认。会原样进交付说明 */
  notes: string[]
}

export interface BreakdownInput {
  filmId: string
  /** 源视频的绝对路径 */
  source: string
  sourceName: string
  dims: BreakdownDims
  signal?: AbortSignal
  onNote?: (message: string) => void
}

/** 一次拉片的目录名。用时间戳而不是随机串：重跑之后一眼看得出哪个目录是新的 */
const runIdOf = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)

export async function runBreakdown(input: BreakdownInput): Promise<BreakdownResult> {
  const { dims, signal } = input
  if (!dims.storyboard && !dims.cameraMoves && !dims.musicRef) {
    throw new Error('先勾一个拆解维度')
  }
  const notes: string[] = []
  const note = (m: string) => {
    notes.push(m)
    input.onNote?.(m)
  }

  const info = await probeMedia(input.source, signal)
  if (!(info.duration > 0)) throw new Error(`量不出这段视频的时长，${input.sourceName} 可能不是一段能读的视频`)

  const runId = runIdOf()
  const dir = paths.breakdown(input.filmId, runId)
  /** 中间产物（送模型看的缩略帧）。**不落画布**，跑完就删 —— 不然这些裸帧会堆在 (0,0) 互相压着 */
  const tmp = resolve(dir, 'tmp')
  await mkdir(tmp, { recursive: true })

  /**
   * 一段送几帧给模型。
   *
   * 勾了「动态」就送两帧（代表帧 + 段末帧）：**一帧看不出运镜**。
   * 让模型对着一张静止画面猜「快速拉远+环绕」，它只会编一个听起来对的词，
   * 那比不写更坏 —— 名字上写着运镜，用户照着抄，而画面里根本没有。
   * 代价是同样的帧数闸下能切的段数减半，这个取舍写在这儿。
   */
  const perSeg = dims.cameraMoves ? 2 : 1
  const cap = Math.max(1, Math.floor(config.llm.maxFrames / perSeg))

  // ---- 切
  const cuts = await sceneCuts(input.source, 0.3, signal)
  const segments = planSegments(cuts, info.duration, {
    threshold: 0.3,
    minShot: 1.2,
    maxShot: 12,
    cap,
  })
  note(`场景切分：${cuts.length} 个切点 → ${segments.length} 段（最短 ${Math.min(...segments.map((s) => round2(s.out - s.in)))}s，最长 ${Math.max(...segments.map((s) => round2(s.out - s.in)))}s）`)
  if (segments.length >= cap) {
    note(`段数封顶在 ${cap} 段（帧数上限 ${config.llm.maxFrames}，这次每段送 ${perSeg} 帧），更细的切分已经合并掉`)
  }

  // 代表帧：取段中点。段首那一帧常常还是上一镜的余韵（转场淡入没完），中点最能代表这一段
  const frames: FrameProduct[] = []
  const sent: { path: string; label: string }[] = []
  for (const s of segments) {
    const mid = resolve(dir, `S${pad(s.index)}.jpg`)
    await grabFrame(input.source, (s.in + s.out) / 2, mid, signal)
    frames.push({
      index: s.index,
      path: relative(config.dataDir, mid),
      in: s.in,
      out: s.out,
      name: `S${pad(s.index)} · ${s.in.toFixed(1)}s`,
    })
    const small = resolve(tmp, `s${pad(s.index)}.jpg`)
    await shrink(mid, small, config.llm.frameWidth, signal)
    sent.push({ path: small, label: `第 ${s.index} 段 ${s.in.toFixed(1)}–${s.out.toFixed(1)}s 代表帧` })
    if (dims.cameraMoves) {
      // 段末往回让 0.08 秒：正好落在最后一帧上，取到 out 本身经常越界抽不出东西
      const tail = resolve(tmp, `s${pad(s.index)}-tail.jpg`)
      await grabFrame(input.source, Math.max(s.in, s.out - 0.08), tail, signal)
      const tailSmall = resolve(tmp, `s${pad(s.index)}-tail-small.jpg`)
      await shrink(tail, tailSmall, config.llm.frameWidth, signal)
      sent.push({ path: tailSmall, label: `第 ${s.index} 段 段末帧（和上一张比就是这一段的运镜）` })
    }
  }

  // 片段：切在「认」之后 —— 切哪几段是模型圈的（planMoves 上面那段写了为什么）
  const clips: ClipProduct[] = []

  // 音轨：整条搬出来，再挑最带劲的一段
  const audios: AudioProduct[] = []
  let pick: { in: number; out: number; lufs: number } | null = null
  if (dims.musicRef) {
    if (!info.hasAudio) {
      note('这段视频没有音轨，音乐维度这次没有产物')
    } else {
      const ext = AUDIO_EXT[info.audioCodec] ?? ''
      const whole = resolve(dir, `track.${ext || 'm4a'}`)
      const copyArgs = ['-y', '-v', 'error', '-i', input.source, '-vn', '-c:a', 'copy', whole]
      const encArgs = ['-y', '-v', 'error', '-i', input.source, '-vn', '-c:a', 'aac', '-b:a', '192k', whole]
      if (ext) await ff('ffmpeg', copyArgs, signal)
      else {
        note(`音轨是 ${info.audioCodec || '未知编码'}，装不进已知容器，转成 aac 搬出来`)
        await ff('ffmpeg', encArgs, signal)
      }
      const trackInfo = await probeMedia(whole, signal)
      /*
       * 整条音轨**不落画布**，它是中间产物 —— 挑那 10 秒要靠它，挑完它的活就干完了。
       *
       * 「音乐参考」组里**只该有一张卡**。
       * 原来落两张（整轨 68.8s + BGM 10s），于是一个叫「音乐参考」的组里
       * 躺着一条 68.8 秒的**混音源轨** —— 它不是音乐参考，它是素材。
       *
       * 而且这跟立好的规矩也冲突：「中间产物不落画布」，
       * `src/web/skill.md` 写的也是「一条**音轨**」（单数）。
       * 代码落两张，是文档和实现早就对不上了。
       *
       * 例外：整条比窗口还短，挑不出来 —— 那时它就是唯一的那条音轨，照落。
       */
      const win = 10
      const tooShort = trackInfo.duration <= win + 0.5
      if (tooShort) {
        note(`整条音轨只有 ${trackInfo.duration.toFixed(1)}s，比 ${win}s 的窗口还短，就不挑了，整条当音乐参考`)
        audios.push({
          path: relative(config.dataDir, whole),
          in: 0,
          out: round2(trackInfo.duration),
          seconds: round2(trackInfo.duration),
          name: `整轨 · ${trackInfo.duration.toFixed(1)}s`,
          whole: true,
        })
      } else {
        pick = await loudestWindow(whole, win, signal)
        if (!pick) {
          pick = { in: 0, out: win, lufs: 0 }
          note('响度分析没拿到采样点（整条可能是静音），退回取开头 10 秒')
        }
        const bgm = resolve(dir, 'bgm.m4a')
        await ff('ffmpeg', [
          '-y', '-v', 'error', '-ss', pick.in.toFixed(3), '-i', whole, '-t', String(win),
          '-vn', '-c:a', 'aac', '-b:a', '192k', bgm,
        ], signal)
        const bgmInfo = await probeMedia(bgm, signal)
        if (Math.abs(bgmInfo.duration - win) > 0.4) {
          note(`挑出来那段量出来是 ${bgmInfo.duration.toFixed(2)}s，不是 ${win}s，按量出来的记`)
        }
        audios.push({
          path: relative(config.dataDir, bgm),
          in: pick.in,
          out: round2(pick.in + bgmInfo.duration),
          seconds: round2(bgmInfo.duration),
          name: `BGM · ${pick.in.toFixed(1)}–${(pick.in + bgmInfo.duration).toFixed(1)}s`,
          whole: false,
        })
        // 整条的活到这儿干完了，删掉 —— 它不落画布也就没人会去取它，留着只占盘
        await rm(whole, { force: true })
      }
    }
  }

  // ---- 认（这一步开始才花钱）
  let naming: Naming | null = null
  let usage: LlmUsage | null = null
  let points = 0
  let model: string | null = null
  if (!config.llmReady) {
    note('没配文本模型中转（LLM_API_KEY），这次只切不认：名字是客观值，让你自己的 AI 来命名')
  } else {
    const got = await nameThem(sent, segments, dims, input.sourceName, info, pick, signal)
    naming = got.naming
    usage = got.usage
    points = got.points
    model = got.model
    if (got.note) note(got.note)
  }

  /*
   * 现在才切片段 —— 切哪几段由上面那一发定（没配中转就走 fallbackMoves）。
   * 每一段切完照旧 probe 对账：**ffmpeg 没报错 ≠ 切出来了**，
   * `assemble.ts` 上次就栽在这儿（丢三段还 exit 0）。
   * 差得太多的那一段丢掉并说出来 —— 一段时长和名字对不上的切片，比少一段难查得多。
   * 0.4 秒的容差是留给末段那一格取整的。
   */
  if (dims.cameraMoves) {
    const moves = planMoves(naming, segments, info.duration)
    note(`运镜参考：从 ${segments.length} 段里挑了 ${moves.length} 段（${moves.map((m) => round2(m.out - m.in) + 's').join(' / ')}）`)
    let n = 0
    for (const m of moves) {
      n += 1
      const out = resolve(dir, `M${pad(n)}.mp4`)
      await cutClip(input.source, { index: n, in: m.in, out: m.out }, out, info.hasAudio, signal)
      const made = await probeMedia(out, signal)
      const want = m.out - m.in
      if (!(made.duration > 0) || Math.abs(made.duration - want) > 0.4) {
        note(`第 ${n} 段运镜参考丢了：请求 ${want.toFixed(2)}s，量出来 ${made.duration.toFixed(2)}s，这一段不入画布`)
        await rm(out, { force: true })
        n -= 1
        continue
      }
      const secs = round2(made.duration)
      clips.push({
        index: n,
        path: relative(config.dataDir, out),
        in: m.in,
        out: m.out,
        seconds: secs,
        // 格式：M<nn>｜<时长>·<运镜>｜<内容>·<作用>。
        // 没名字（没配中转）就退回客观值，跟帧那边一个口径
        name: m.content
          ? `M${pad(n)}｜${secs.toFixed(1)}s·${m.camera}｜${m.content}·${m.role}`
          : `M${pad(n)} · ${m.in.toFixed(1)}–${m.out.toFixed(1)}s`,
      })
    }
  }

  applyNames(frames, audios, naming, dims)
  const groups = planGroups(frames, clips, audios, naming)
  const delivery = deliveryText(input.sourceName, info, frames, clips, audios, groups, naming, notes)

  // 中间产物删干净。它们唯一的用途是刚才那一发请求，留着只会占盘
  await rm(tmp, { recursive: true, force: true })

  return { runId, segments, frames, clips, audios, groups, delivery, named: Boolean(naming), model, usage, points, notes }
}

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * 一次请求打包全部帧。
 *
 * **必须打包。** 中转每一发有约 7,145 token 的固定开销（它自己往前面塞了一大段系统提示），
 * 20 帧分 20 次问是 14.3 万 token，一次问是 1.15 万 —— 差 12 倍。
 *
 * 解析失败**不当成没花钱**：`respond` 回来了就说明 token 已经烧掉，
 * 所以 points 照算照返回，只是名字退回客观值。这条口径跟 `run.ts` 一致。
 */
async function nameThem(
  sent: { path: string; label: string }[],
  segments: Segment[],
  dims: BreakdownDims,
  sourceName: string,
  info: MediaInfo,
  pick: { in: number; out: number } | null,
  signal?: AbortSignal,
): Promise<{ naming: Naming | null; usage: LlmUsage | null; points: number; model: string | null; note?: string }> {
  const images = await Promise.all(
    sent.map(async (s) => ({ bytes: new Uint8Array(await readFile(s.path)), mime: 'image/jpeg' })),
  )
  const want = [
    dims.storyboard ? '叙事分镜' : '',
    dims.cameraMoves ? '运镜动作' : '',
    dims.musicRef ? '音乐参考' : '',
  ].filter(Boolean).join('、')

  const lines = [
    `拉片一下这段视频：《${sourceName}》，${info.width}×${info.height}，共 ${info.duration.toFixed(1)} 秒。`,
    `拆解维度：${want}`,
    '',
    `已经按场景切成 ${segments.length} 段，下面按顺序给你每一段的帧：`,
    ...sent.map((s, i) => `${i + 1}. ${s.label}`),
    '',
    'shots 数组要给出**每一段**（index 用上面的段号，共 ' + segments.length + ' 条）。',
    'groups 把这些段按叙事段落分组，from/to 连续覆盖 1…' + segments.length + ' 且不重叠。',
  ]
  if (!dims.cameraMoves) {
    lines.push('这次每段只给了一帧，camera 那格按画面里的构图线索保守判断，判不出就写「静止」。')
    lines.push('这次没勾动态维度，moves 回空数组。')
  } else {
    /*
     * 这几句是这次请求里最要紧的约束。说清「挑」而不是「切」，否则模型的默认反应
     * 是一段一条 —— 那正是 2026-09-19 比出来要改掉的东西（planMoves 上面写了现场）。
     */
    lines.push(
      `moves 是**运镜动作参考**：从这 ${segments.length} 段里**挑** 5–${MOVE_CAP} 段值得单独看运镜的，` +
      `**不是每段来一条**。每一条 from–to 可以跨相邻几段，切出来控制在 **${MOVE_MIN}–${MOVE_MAX} 秒**` +
      `（${MOVE_MIN} 秒以下读不出运镜，${MOVE_MAX} 秒以上就不是参考、是在重发源片）；` +
      '不精彩的段落直接跳过，允许中间留空，不必铺满全片；各条之间不许重叠。',
    )
  }
  if (dims.musicRef && pick) {
    lines.push(`music 那一组说的是源片 ${pick.in.toFixed(1)}–${pick.out.toFixed(1)}s 这一段的配乐（按响度挑出来的最热闹的 10 秒）。`)
  } else if (dims.musicRef) {
    lines.push('music 那一组说的是整片的配乐。')
  } else {
    lines.push('这次没勾音乐维度，music 四格照填整片的音乐感觉即可，不会被用到。')
  }

  try {
    const r = await respond({
      instructions: INSTRUCTIONS,
      text: lines.join('\n'),
      images,
      schema: NAMING_SCHEMA as unknown as { name: string; schema: Record<string, unknown> },
      // 一段约 60 token，再留出 groups 和 summary。顶到上限回来的是半截 JSON，白花钱
      maxOutputTokens: Math.min(16000, 1200 + segments.length * 160),
      effort: 'low',
      signal,
    })
    let naming: Naming | null = null
    try {
      naming = JSON.parse(r.text) as Naming
    } catch {
      return {
        naming: null, usage: r.usage, points: r.points, model: r.pricing.model,
        note: '模型回的不是合法 JSON，名字退回客观值。这一发的 token 已经烧掉了，照收',
      }
    }
    return { naming, usage: r.usage, points: r.points, model: r.pricing.model }
  } catch (err) {
    if (err instanceof LlmError && err.spent) {
      return { naming: null, usage: null, points: 0, model: null, note: `模型那一发烧了 token 但没拿到结果：${err.message}` }
    }
    throw err
  }
}

/** 把模型给的那几格拼成名字（三种格式）。
 *  片段不在这儿 —— 它的名字在切的时候就拼好了（切哪几段本来就是模型圈的） */
function applyNames(
  frames: FrameProduct[],
  audios: AudioProduct[],
  naming: Naming | null,
  dims: BreakdownDims,
): void {
  if (!naming) return
  const byIndex = new Map(naming.shots.map((s) => [s.index, s]))
  for (const f of frames) {
    const s = byIndex.get(f.index)
    if (!s) continue
    // 格式：S<nn>｜<景别>·<机位>｜<内容>·<作用>
    f.name = `S${pad(f.index)}｜${s.shotSize}·${s.angle}｜${s.content}·${s.role}`
  }
  if (dims.musicRef) {
    const m = naming.music
    for (const a of audios) {
      // 格式：BGM｜<时长>·<听感>｜<段落>·<作用>；整轨那条换个头，别让两个节点看着像同一样东西
      a.name = a.whole
        ? `整轨｜${a.seconds.toFixed(1)}s·${m.style}｜全片配乐·对照用`
        : `BGM｜${a.seconds.toFixed(0)}s·${m.texture}｜${m.section}·${m.role}`
    }
  }
}

/**
 * 分组。三个维度各成一片：
 * 分镜按叙事段落分成好几个组，动态全部进一个组，音乐一个组。
 */
function planGroups(
  frames: FrameProduct[],
  clips: ClipProduct[],
  audios: AudioProduct[],
  naming: Naming | null,
): BreakdownGroupPlan[] {
  const out: BreakdownGroupPlan[] = []
  if (frames.length) {
    const spans = naming?.groups?.length ? naming.groups : [{ from: 1, to: Infinity, title: '全片', flow: '' }]
    let n = 0
    for (const g of spans) {
      const members = frames.flatMap((f, i) => (f.index >= g.from && f.index <= g.to ? [i] : []))
      if (!members.length) continue
      n++
      out.push({
        kind: 'image',
        title: `分镜组${pad(n)}｜${g.title}${g.flow ? `·${g.flow}` : ''}`,
        members,
      })
    }
    // 模型给的区间没盖全（它有时候会漏掉末尾几段）：剩下的兜进最后一个组，一张都不能丢
    const taken = new Set(out.flatMap((g) => (g.kind === 'image' ? g.members : [])))
    const left = frames.map((_, i) => i).filter((i) => !taken.has(i))
    if (left.length) {
      if (out.length) out[out.length - 1]!.members.push(...left)
      else out.push({ kind: 'image', title: '分镜组01｜全片', members: left })
    }
  }
  if (clips.length) {
    // 全部进一个组「动态｜运镜动作参考」
    out.push({ kind: 'video', title: '动态｜运镜动作参考', members: clips.map((_, i) => i) })
  }
  if (audios.length) {
    const m = naming?.music
    out.push({
      kind: 'audio',
      title: m ? `音乐参考｜${m.style}·${m.section}` : '音乐参考',
      members: audios.map((_, i) => i),
    })
  }
  return out
}

/**
 * 带时间码的交付说明 —— **这是必须改的第一件事**。
 *
 * 这段文字不能只活在一次任务结果里：
 * 每帧是第几秒、为什么换帧、BGM 取的哪一段，关掉页面就只剩节点名了。
 * 所以把它原样存进拉片节点的 data，卡上点开就能看。
 *
 * 格式是【叙事分镜】/【运镜动作】/【音乐参考】三段 + 说明，
 * 再加一样：把这一跑里**丢掉的东西**也写进去。
 */
function deliveryText(
  sourceName: string,
  info: MediaInfo,
  frames: FrameProduct[],
  clips: ClipProduct[],
  audios: AudioProduct[],
  groups: BreakdownGroupPlan[],
  naming: Naming | null,
  notes: string[],
): string {
  const imgGroups = groups.filter((g) => g.kind === 'image')
  const vidGroups = groups.filter((g) => g.kind === 'video')
  const audGroups = groups.filter((g) => g.kind === 'audio')
  const L: string[] = [`已交付 ${groups.length} 个分组（源片《${sourceName}》，${info.duration.toFixed(1)}s）：`, '']

  if (imgGroups.length) {
    L.push(`【叙事分镜】${imgGroups.length} 个分镜组，共 ${frames.length} 张分镜帧`)
    for (const g of imgGroups) {
      const list = g.members.map((i) => frames[i]!).sort((a, b) => a.index - b.index)
      const span = list.length > 1 ? `S${pad(list[0]!.index)}–S${pad(list[list.length - 1]!.index)}，` : ''
      L.push(`• ${g.title}（${span}${list.map((f) => `${f.in.toFixed(1)}s`).join('/')}）`)
    }
    L.push('')
  }
  if (vidGroups.length) {
    L.push(`【运镜动作】${vidGroups.length} 个动态组，共 ${clips.length} 段切片`)
    for (const c of clips) {
      L.push(`• ${c.name}（源片 ${c.in.toFixed(1)}–${c.out.toFixed(1)}s，${c.seconds.toFixed(1)}s）`)
    }
    L.push('')
  }
  if (audGroups.length) {
    L.push(`【音乐参考】${audGroups.length} 个音频分组`)
    for (const a of audios) {
      L.push(`• ${a.name}（源片 ${a.in.toFixed(1)}–${a.out.toFixed(1)}s，${a.seconds.toFixed(1)}s）`)
    }
    L.push('')
  }
  if (naming?.summary) L.push(`说明：${naming.summary}`, '')
  if (notes.length) L.push('这一跑的实话：', ...notes.map((n) => `• ${n}`))
  return L.join('\n').trim()
}

/** 给报价接口用：这次要送几帧。和上面 `runBreakdown` 里那两行必须是同一套算法 */
export function frameBudget(dims: BreakdownDims): { perSeg: number; cap: number } {
  const perSeg = dims.cameraMoves ? 2 : 1
  return { perSeg, cap: Math.max(1, Math.floor(config.llm.maxFrames / perSeg)) }
}

export type { LlmPricing }
