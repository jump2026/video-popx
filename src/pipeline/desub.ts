import { execFile } from 'node:child_process'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { config, paths } from '../config.ts'
import { LlmError, respond, type LlmUsage } from '../gateway/llm.ts'
import { grabFrame, probeMedia, shrink } from './breakdown.ts'
import { eraseSubtitles, type EditResult, type EraseBox } from './edit.ts'

/**
 * 去字幕：把画面上那条字幕擦掉。
 *
 * 视频条上那颗「智能去字幕」，二级两条 —— **智能擦除** / **框选擦除**
 *（浮层 120×74、两条各 110×32，tooltip「AI一键去除视频字幕，仅支持中英文字幕」）。
 *
 * 两条路差的**只有「框从哪儿来」**，擦这一下是同一件事：
 *
 *   框选擦除 —— 人在卡上拖一个框，坐标直接送进来。**不花一分钱。**
 *   智能擦除 —— 先抽几帧问一次视觉模型「字幕在哪」，拿到框再擦。**那一问要钱。**
 *
 * 擦本身走 `edit.ts` 的 `eraseSubtitles`（ffmpeg `delogo`），零点数。
 * 实测数和它比不过模型擦除的那一段写在那个函数上面，不在这儿重复。
 *
 * **为什么检测要过模型，而不是自己找像素带。**
 * 启发式（在底部找"高对比、逐帧变化、横向成行"的像素带）对"白字黑边居中"那种
 * 标准字幕是够的，但它分不清**字幕**和**画面里本来就有的横向亮带** ——
 * 新闻条、店招、UI 面板、片尾滚动字，全都命中同一组特征。
 * 认错了不是少擦一块，是**把画面里该留的东西擦掉**，而用户要等到看成片才发现。
 * 2026-09-19 用户拍板走模型这条。代价是这颗按钮在没配中转的部署上按不动，
 * 那时候还有框选那条路可走，所以不是死路。
 */

/** 抽几帧去问。四帧是量出来的折中：够覆盖"字幕换了好几句"，又不至于把一次请求撑大 */
const PROBE_FRAMES = 4

/**
 * 送去认字幕的帧有多宽。**比拉片那边宽一倍，是有原因的。**
 *
 * 拉片问的是"这一镜是什么景别、在干什么"，640 宽绰绰有余（config.llm.frameWidth）。
 * 这儿问的是"画面里有没有一行字"—— 1080p 上一条 58px 高的字幕缩到 640 宽只剩 19px，
 * 2026-09-19 实测同一段片子连问三次，**有一次直接回 found=false**（字幕明明在画面正中）。
 * 漏认的代价不是擦得差，是**这颗按钮看起来坏了**。
 * 放到 1280 宽，字幕回到 38px，一次请求多约 900 token（几分钱），换的是它真的看得见。
 */
const PROBE_WIDTH = 1280

/**
 * 框往外放一圈。
 *
 * 模型圈的是**字**的范围，而烧进画面的字幕几乎都带描边或投影，
 * 紧贴着字擦会在四周留一圈灰边 —— 那比不擦还显眼。
 * 6% 是按字幕高度算的，不是按画面算：小字给小余量，大字给大余量。
 */
const PAD_RATIO = 0.06

export type EraseTarget = 'subtitles' | 'watermark'
export function eraseTarget(value: unknown): EraseTarget {
  if (value == null || value === 'subtitles') return 'subtitles'
  if (value === 'watermark') return value
  throw new Error('擦除目标只支持 subtitles（字幕）或 watermark（水印/台标）')
}
/** Detection completed, but no video edit was attempted. Detection may have cost tokens. */
export class EraseTargetNotFound extends Error {
  detection: DetectResult
  constructor(message: string, detection: DetectResult) { super(message); this.detection = detection }
}
/** The detector can fail or spend tokens; it cannot create the edited video. */
export class EraseDetectionFailed extends Error {}

export interface DetectedSubtitle {
  /** 源片像素，左上角原点 */
  box: EraseBox
  /** 模型对"这确实是一条字幕"的把握 */
  confident: boolean
  /** 它说的理由，原样带给用户 */
  why: string
}

export interface DetectResult {
  found: boolean
  boxes: DetectedSubtitle[]
  usage: LlmUsage | null
  points: number
  model: string | null
  notes: string[]
}

const SCHEMA = {
  name: 'subtitle_boxes',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['found', 'boxes', 'why'],
    properties: {
      found: { type: 'boolean', description: '这几帧里到底有没有烧进画面的字幕' },
      why: { type: 'string', description: '判断依据，一句话。没找到也要说为什么' },
      boxes: {
        type: 'array',
        description: '字幕所在的矩形，**归一化坐标 0–1**（相对整幅画面）。双语字幕上下两条就给两个',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['x', 'y', 'w', 'h', 'confident', 'note'],
          properties: {
            x: { type: 'number', description: '左边，0–1' },
            y: { type: 'number', description: '上边，0–1' },
            w: { type: 'number', description: '宽，0–1' },
            h: { type: 'number', description: '高，0–1' },
            confident: { type: 'boolean', description: '确定这是字幕（不是台标/店招/UI/片尾演职员表）' },
            note: { type: 'string', description: '这一条是什么，八个字以内' },
          },
        },
      },
    },
  },
} as const

/*
 * 这段话改过一次，现场值得留着。
 *
 * 第一版写的是「字幕的**文字会变**、位置不会变」，并且把「标题」列进不要圈的那一栏。
 * 结果同一段**字幕明明在画面正中**的片子，连问三次有一次回 found=false ——
 * 那不是模型眼瞎，是**它照我写的规矩办事**：那是一段 5 秒的片子，整段就一句字幕、
 * 文字从头到尾没变，于是它按「文字没变 → 那是标题/水印」判了出去。
 *
 * 教训是：**判据写窄了，模型会拿它去否定正确答案。**
 * 「文字会变」是字幕的常见现象，不是字幕的定义 —— 短片和整句贯穿的片子根本不满足。
 * 现在改成按**位置和样式**判（下方横带、居中、描边、压在画面上而不是场景的一部分），
 * 并明写「文字没变不算判据」。
 */
const INSTRUCTIONS =
  '你在找**烧进画面的字幕**（对白字幕、翻译字幕），要把它的位置圈出来好擦掉。'
  + '判据是**位置和样式**：压在画面上的一行字，通常在下方横带、居中、带描边或投影，'
  + '它是后期盖上去的，不是场景里本来就有的东西。'
  + '**不要拿「文字变没变」当判据** —— 片子短或者一句话贯穿整段时，几帧里的字是一样的，'
  + '那照样是字幕。几张图来自同一段视频的不同时刻，字幕的**位置不会变**，'
  + '给一个能盖住所有这几帧字幕的矩形，宁可略大，不要漏边。'
  + '**下面这些不是字幕，一律不要圈**：台标、水印、店招和路牌、画面里的 UI/弹窗、'
  + '演职员表、人物衣服或道具上的字。分不清就照样圈出来，把 confident 写成 false 并在 note 里说清 —— '
  + '**圈出来交给人判断，比直接否掉有用**。'
  + '确实一行压上去的字都没有，才 found=false、boxes 给空数组。'

const WATERMARK_INSTRUCTIONS =
  '你在找后期叠加在视频画面上的水印或台标，包括固定的频道LOGO、STUDIO CHOOM之类文字标识。'
  + '目标是水印/台标，不是对白或翻译字幕；不要因为它不是字幕而排除。'
  + '不要圈场景中的店招、路牌、衣服和道具文字、对白字幕或整块背景。'
  + '几张图来自同一视频，圈出目标的紧凑矩形，覆盖描边；坐标归一化为0到1。'
  + '只圈能够确定属于叠加水印/台标的区域；不确定则confident=false，找不到则found=false且boxes为空。'

export function eraseDetectionPrompt(target: EraseTarget) {
  if (target === 'subtitles') return { instructions: INSTRUCTIONS, schema: SCHEMA }
  return { instructions: WATERMARK_INSTRUCTIONS, schema: {
    ...SCHEMA, name: 'watermark_boxes', schema: {
      ...SCHEMA.schema, properties: {
        ...SCHEMA.schema.properties,
        found: {type:'boolean',description:'是否找到后期叠加的水印或台标'},
        boxes: {...SCHEMA.schema.properties.boxes,description:'水印/台标的紧凑矩形，归一化坐标0到1',items:{
          ...SCHEMA.schema.properties.boxes.items,properties:{...SCHEMA.schema.properties.boxes.items.properties,
            confident:{type:'boolean',description:'确定是叠加的水印或台标，不是场景实物或对白字幕'},
          },
        }},
      },
    },
  }}
}

interface Raw {
  found: boolean
  why: string
  boxes: { x: number; y: number; w: number; h: number; confident: boolean; note: string }[]
}

/**
 * 抽帧问模型：字幕在哪。
 *
 * 帧缩到 PROBE_WIDTH 再送（为什么是 1280 不是拉片那个 640，见那个常量上面）。
 * **因此模型看到的和源片不是一个尺寸** —— 所以 schema 要的是归一化坐标，
 * 回来再乘源片宽高。让模型自己算像素是给它一道没必要的算术题，算错了我们也查不出来。
 */
export async function detectSubtitles(source: string, signal?: AbortSignal, target: EraseTarget = 'subtitles'): Promise<DetectResult> {
  const notes: string[] = []
  const info = await probeMedia(source, signal)
  if (!(info.duration > 0)) throw new Error('量不出这段视频的时长，它可能不是一段能读的视频')
  if (!config.llmReady) {
    throw new Error('这台部署没配文本模型中转（LLM_API_KEY），智能擦除用不了 —— 改用框选擦除，自己拖一个框')
  }

  const dir = resolve(paths.cache(), `desub-${Date.now().toString(36)}`)
  await mkdir(dir, { recursive: true })
  try {
    /*
     * 取样点避开头尾各 8%：片头片尾常是标题卡和演职员表，那儿的字**不是字幕**，
     * 拿它们去问等于主动往模型嘴里塞干扰项。
     */
    const a = info.duration * 0.08
    const b = info.duration * 0.92
    const images: { bytes: Uint8Array; mime: string }[] = []
    const times: number[] = []
    for (let i = 0; i < PROBE_FRAMES; i++) {
      const at = a + ((b - a) * i) / Math.max(1, PROBE_FRAMES - 1)
      times.push(at)
      const full = resolve(dir, `f${i}.jpg`)
      const small = resolve(dir, `f${i}-s.jpg`)
      await grabFrame(source, at, full, signal)
      await shrink(full, small, PROBE_WIDTH, signal)
      images.push({ bytes: new Uint8Array(await readFile(small)), mime: 'image/jpeg' })
    }

    const text = [
      `这段视频 ${info.width}×${info.height}，共 ${info.duration.toFixed(1)} 秒。`,
      `下面 ${PROBE_FRAMES} 张图按时间顺序取自 ${a.toFixed(1)}s 到 ${b.toFixed(1)}s。`,
      '坐标一律用 0–1 的归一化值，相对**整幅画面**（左上角是 0,0）。',
    ].join('\n')

    let r
    try {
      r = await respond({
        instructions: eraseDetectionPrompt(target).instructions,
        text,
        images,
        schema: eraseDetectionPrompt(target).schema as unknown as { name: string; schema: Record<string, unknown> },
        /*
         * 给到 4000 而不是"几个框够用了"的那几百：**推理型底座的思考 token 也算在这个上限里**。
         * 2026-09-19 按 900 发过去，中转回 400 upstream_error —— 顶到上限回来的是半截，
         * 而半截 JSON 和"线路坏了"在错误里长得一模一样。拉片那边同样的理由给的是 4400。
         */
        maxOutputTokens: 4000,
        // 'low' 会漏（见 PROBE_WIDTH 那段的现场）。这一问一次几分钱，省在这儿是省错地方
        effort: 'medium',
        signal,
      })
    } catch (err) {
      // token 烧掉了但没拿到结果，照 run.ts / breakdown.ts 的口径记账
      if (err instanceof LlmError && err.spent) {
        throw new Error(`问模型那一发烧了 token 但没拿到结果：${err.message}`)
      }
      throw err
    }

    let raw: Raw
    try {
      raw = JSON.parse(r.text) as Raw
    } catch {
      throw new Error('模型回的不是合法 JSON，这一发的 token 已经烧掉了。再按一次，或者改用框选擦除')
    }

    const boxes: DetectedSubtitle[] = []
    for (const m of raw.boxes ?? []) {
      const nx = num(m.x), ny = num(m.y), nw = num(m.w), nh = num(m.h)
      if (!(nw > 0 && nh > 0)) continue
      // 按字幕自身的高度往外放一圈，描边和投影才盖得住
      const padY = nh * PAD_RATIO
      const padX = nh * PAD_RATIO   // 横向也按高度放：按宽度放会把一条长字幕撑到整幅
      const x = (nx - padX) * info.width
      const y = (ny - padY) * info.height
      const w = (nw + padX * 2) * info.width
      const h = (nh + padY * 2) * info.height
      boxes.push({
        box: { x, y, w, h },
        confident: Boolean(m.confident),
        why: String(m.note || '').trim(),
      })
    }
    // **模型只负责「是不是、大概哪一带」，到底哪几行由像素说了算**（refineBoxes 上面那段）
    // Subtitle row refinement scans a whole horizontal band; a compact logo must
    // not snap to nearby dancers, scenery or an unrelated line of text.
    const refined = target === 'watermark' ? {boxes: boxes.filter(b=>b.confident),notes: [] as string[]}
      : await refineBoxes(source, info, boxes, times, signal)
    boxes.length = 0
    boxes.push(...refined.boxes)
    notes.push(...refined.notes)

    if (raw.why) notes.push(`模型说：${raw.why}`)
    const unsure = boxes.filter((b) => !b.confident)
    if (unsure.length) {
      notes.push(`有 ${unsure.length} 块它自己也不确定是不是字幕（${unsure.map((b) => b.why || '没说').join('、')}）—— 擦之前看一眼`)
    }
    return {
      found: Boolean(raw.found) && boxes.length > 0,
      boxes,
      usage: r.usage,
      points: r.points,
      model: r.pricing.model,
      notes,
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * 把模型给的框**在像素上校准一次**。
 *
 * **这一步不是锦上添花，是必须的。** 2026-09-19 拿一条已知位置的烧录字幕实测：
 * 模型的横向答得几乎完美（x=589/w=743，真值 590/740），
 * **纵向差了 93 像素**（y=867，真值 960）—— 那个框落在字幕**上方**，
 * 擦完的结果是「干净画面被抹了一条，字幕原样还在」，比不擦更坏。
 * 视觉模型天生不擅长精确的纵向定位，而这件事又恰好全靠纵向。
 *
 * 所以分工改成：**模型回答「是不是字幕、大概在哪一带」**（它擅长，也只有它分得清
 * 字幕和店招/台标/UI），**像素回答「到底是哪几行」**（免费、确定、可复算）。
 *
 * 判据是**横向梯度能量**：一行里相邻像素差的绝对值之和。
 * 文字是这幅画面里横向跳变最密的东西，带描边的字幕尤其突出 ——
 * 同一帧上实测字幕行的能量是 24042，取峰值的 25% 当阈值，
 * 圈出来的是 973–1017，正是字形的真实上下沿。
 *
 * 搜索范围**锁在模型说的那一带附近**（上下各放 12% 画面高），不满画面找 ——
 * 满画面找会snap到画面里本来就最花的地方（人脸、树叶、招牌），
 * 那就把模型好不容易给出的语义判断扔掉了。
 */
async function refineBoxes(
  source: string,
  info: { width: number; height: number; duration: number },
  boxes: DetectedSubtitle[],
  times: number[],
  signal?: AbortSignal,
): Promise<{ boxes: DetectedSubtitle[]; notes: string[] }> {
  const W = info.width, H = info.height
  const notes: string[] = []
  if (!(W > 0 && H > 0) || !boxes.length) return { boxes, notes }

  // 每一帧的灰度原始字节。jpg 再解一次不值当，直接从源片按时间点取
  const rows = new Float64Array(H)
  const cols = new Float64Array(W)
  let got = 0
  for (const at of times) {
    let buf: Buffer
    try {
      const r = await runBin('ffmpeg', [
        '-y', '-v', 'error', '-ss', at.toFixed(3), '-i', source,
        '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-',
      ], signal)
      buf = r
    } catch { continue }
    if (buf.length < W * H) continue
    got += 1
    for (let y = 0; y < H; y++) {
      const o = y * W
      let sum = 0
      for (let x = 1; x < W; x++) sum += Math.abs(buf[o + x]! - buf[o + x - 1]!)
      rows[y]! += sum
    }
  }
  if (!got) {
    notes.push('取不到灰度帧，这次用模型给的框原样擦（纵向可能偏）')
    return { boxes, notes }
  }

  const out: DetectedSubtitle[] = []
  for (const b of boxes) {
    const top = Math.max(0, Math.round(b.box.y))
    const bottom = Math.min(H - 1, Math.round(b.box.y + b.box.h))
    // 上下各放 12% 画面高当搜索窗
    const pad = Math.round(H * 0.12)
    const lo = Math.max(0, top - pad), hi = Math.min(H - 1, bottom + pad)
    let peak = 0, peakY = -1
    for (let y = lo; y <= hi; y++) if (rows[y]! > peak) { peak = rows[y]!; peakY = y }
    if (peakY < 0 || peak <= 0) { out.push(b); continue }
    const th = peak * 0.25
    // 从峰值往两头长，允许中间断几行（字与字之间、两行字幕之间）
    const GAP = Math.max(2, Math.round(H * 0.01))
    let y0 = peakY, y1 = peakY
    for (let y = peakY, miss = 0; y >= lo; y--) {
      if (rows[y]! > th) { y0 = y; miss = 0 } else if (++miss > GAP) break
    }
    for (let y = peakY, miss = 0; y <= hi; y++) {
      if (rows[y]! > th) { y1 = y; miss = 0 } else if (++miss > GAP) break
    }

    // 横向：只在这几行里算，找字真正占的列
    cols.fill(0)
    for (const at of times) {
      let buf: Buffer
      try {
        buf = await runBin('ffmpeg', [
          '-y', '-v', 'error', '-ss', at.toFixed(3), '-i', source,
          '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-',
        ], signal)
      } catch { continue }
      if (buf.length < W * H) continue
      for (let y = y0; y <= y1; y++) {
        const o = y * W
        for (let x = 1; x < W; x++) cols[x]! += Math.abs(buf[o + x]! - buf[o + x - 1]!)
      }
    }
    let cmax = 0
    for (let x = 0; x < W; x++) if (cols[x]! > cmax) cmax = cols[x]!
    let x0 = Math.round(b.box.x), x1 = Math.round(b.box.x + b.box.w)
    if (cmax > 0) {
      const cth = cmax * 0.12
      let a = -1, z = -1
      for (let x = 0; x < W; x++) if (cols[x]! > cth) { if (a < 0) a = x; z = x }
      if (a >= 0 && z > a) { x0 = a; x1 = z }
    }

    const hh = y1 - y0 + 1
    /*
     * 余量按**字形高度的 40%** 放，最少 8 像素。
     *
     * 这个数是 2026-09-19 试出来的，试的过程值得记：校准之后第一版余量只给 5px，
     * 擦完画面上留了**两条横贯的亮线**。看着像纵向没对齐，其实是**横向被削了** ——
     * 能量阈值把首尾两个字最外侧的描边判成了背景，框的左右各短了约 13px，
     * 露在框外的那点亮像素被 delogo 顺着框边抹成了两条线。
     * 也就是说：**框差一点点比框大一片更难看**。
     * 按真实字形范围（实测 973–1017 / 590–1330）扫了 8 / 11 / 18 / 27 四档余量，
     * 四档都干净，PSNR 依次 48.38 / 47.99 / 47.23 / 46.31 —— 放得越宽越"糊"一点点，
     * 但那是擦掉了更多干净画面的代价，不是留痕。取 0.4 这一档（45px 字 → 18px 余量）。
     */
    const padPx = Math.max(8, Math.round(hh * 0.4))
    const box: EraseBox = {
      x: x0 - padPx, y: y0 - padPx,
      w: (x1 - x0 + 1) + padPx * 2, h: hh + padPx * 2,
    }
    const moved = Math.abs(box.y - b.box.y)
    if (moved > H * 0.01) {
      notes.push(`按像素把「${b.why || '字幕'}」那一块从 y=${Math.round(b.box.y)} 校到 y=${Math.round(box.y)}（高 ${Math.round(box.h)}）—— 模型的纵向估计一向偏`)
    }
    out.push({ ...b, box })
  }
  return { boxes: out, notes }
}

const runBin = (() => {
  const exec = promisify(execFile)
  return async (bin: string, args: string[], signal?: AbortSignal): Promise<Buffer> => {
    const { stdout } = await exec(bin, args, { maxBuffer: 256 * 1024 * 1024, encoding: 'buffer', signal })
    return stdout as unknown as Buffer
  }
})()

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
}

export interface EraseRunResult extends EditResult {
  /** 智能擦除那一发的点数；框选是 0 */
  points: number
  model: string | null
  detected: DetectedSubtitle[]
}

/**
 * 跑一次去字幕。
 *
 * `boxes` 给了就是**框选擦除**（不花钱）；没给就是**智能擦除**（先问模型，花一点）。
 * 两条最后都落到同一个 `eraseSubtitles`，所以产物形状、对账方式、失败信息完全一致 ——
 * 用户换一条路不该换一套说法。
 */
export async function runSubtitleErase(
  source: string,
  outDir: string,
  boxes: EraseBox[] | null,
  signal?: AbortSignal,
  target: EraseTarget = 'subtitles',
): Promise<EraseRunResult> {
  if (boxes && boxes.length) {
    const r = await eraseSubtitles(source, outDir, boxes, signal)
    return { ...r, points: 0, model: null, detected: [] }
  }
  let got:DetectResult
  try { got = await detectSubtitles(source, signal, target) }
  catch(error) {
    throw new EraseDetectionFailed(`视觉检测未完成，未执行擦除、未生成视频：${error instanceof Error?error.message:String(error)}。检测成本可能已发生，先核对或使用准确框选，不要自动重复检测。`,{cause:error})
  }
  if (!got.found) {
    const why = got.notes.join('；') || '模型没在画面里找到烧进去的字幕'
    // **不兜底乱擦。** 找不到就说找不到 —— 随便擦一块是把画面里该留的东西擦掉
    throw new EraseTargetNotFound(`没找到可确认的${target === 'watermark' ? '水印/台标' : '字幕'}，未执行擦除、未生成视频：${why}。可先核对画面，再提供准确的 boxes；不要重复同样的自动检测。`, got)
  }
  const r = await eraseSubtitles(source, outDir, got.boxes.map((b) => b.box), signal)
  return {
    ...r,
    notes: [...got.notes, `视觉检测已消耗 ${got.points} 点等值 token 成本；ffmpeg 擦除本身不扣生成点数`, ...r.notes],
    points: got.points,
    model: got.model,
    detected: got.boxes,
  }
}
