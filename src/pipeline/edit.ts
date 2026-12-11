import {smartCutFont} from './smart-cut-fonts.ts'
import { SMART_CUT_CONFIG } from '../domain/smart-cut-config.ts'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { promisify } from 'node:util'
import { probe } from './assemble.ts'

/**
 * 剪辑原语：裁剪、加字幕、加转场。**全是本机 ffmpeg，一个点数都不花。**
 *
 * 为什么单独一份而不塞进 `assemble.ts`：那一份管的是「把很多段拼成一条」，
 * 这一份管的是「对一条片子本身做手术」。两件事的失败方式不一样 ——
 * 拼片怕的是段与段规格不一致（那份文件头那段 hevc 的坑），
 * 剪辑怕的是**参数越界**（裁剪框跑出画面、字幕时间码超过片长、转场比片段还长），
 * 越界的后果不是报错而是 ffmpeg 自己"修正"一下照跑，出来的东西跟要的不是一回事。
 * 所以下面每一件都在发命令之前先 `probe` 一次源片、把参数夹到合法范围里，
 * 夹过的都在返回值里说出来，不闷着。
 *
 * 三条从 `assemble.ts` 继承下来的规矩，一条都不能省：
 *
 *   1. **ffmpeg 的退出码不可信。** 那边栽过一次（丢掉三段还 exit 0），
 *      所以这儿每一件跑完都 `probe` 输出文件，时长对不上就抛，不让坏片流到画布上。
 *   2. **不覆盖。** 输出文件名自带一段随机后缀，重跑一次是多一个文件，
 *      不是把上一件盖掉 —— 上一件可能已经落成画布上的节点，正指着那个路径。
 *   3. **子进程能被杀。** `signal` 一路传到 `execFile`，
 *      画布上按停止是真把 ffmpeg 杀掉（跟拉片那半边同一个约定）。
 *
 * 还有一件不是本机能兜住的：**字幕要字体**。libass 找不到中文字体不会报错，
 * 它会把每个汉字画成一个方框（tofu），而 exit 0、时长也对得上 ——
 * 上面三条闸一条都拦不住。所以 `burnSubtitles` 开头先 `fc-list` 问一句
 *（**不能问 `fc-match`**，理由记在 `cjkFont()` 上），
 * 问不到就在**发命令之前**抛，别烧完 CPU 再交一片方框出去。
 */

const run = promisify(execFile)

/** 4K 源上 ffmpeg 的日志能刷很久，给足；跟 breakdown.ts 那份同一个数 */
const MAX_BUFFER = 64 * 1024 * 1024

async function ff(args: string[], signal?: AbortSignal, cwd?: string) {
  return run('ffmpeg', ['-y', '-v', 'error', ...args], { maxBuffer: MAX_BUFFER, signal, cwd })
}

/** 编码器不吃奇数宽高，一律往下取偶 */
const even = (n: number) => Math.max(2, Math.floor(n) - (Math.floor(n) % 2))

/** 夹到 [lo, hi]，NaN 一律当 lo */
const clamp = (v: number, lo: number, hi: number) =>
  !Number.isFinite(v) ? lo : v < lo ? lo : v > hi ? hi : v

/** `films/<id>/edit/裁剪-a1b2c3.mp4` 这一段随机后缀。见文件头第 2 条 */
const tag = () => Math.random().toString(36).slice(2, 8)

/**
 * 入参一律先转绝对路径。
 *
 * **不是洁癖，是 `burnSubtitles` 那条命令带 `cwd`。** 它把工作目录挪到输出目录
 * （为了让滤镜串里只写文件名、绕开路径转义），于是相对路径的源文件当场就找不着了 ——
 * 而 `probe()` 是在挪之前跑的，按进程 cwd 解得好好的。
 * 症状是「刚刚还量出了尺寸，下一句 ffmpeg 说文件不存在」，
 * 第一次跑测试就撞上了。三件都转，别让下一件重踩。
 */
const abs = (p: string) => resolve(p)

export interface EditResult {
  /** 绝对路径 */
  path: string
  durationSeconds: number
  width: number
  height: number
  /** 参数被夹过 / 有取舍的地方，逐条说出来。给人看，也进节点的 data */
  notes: string[]
}

/**
 * 跑完对一次账。**这就是文件头第 1 条**。
 *
 * 容差取 0.5 秒：ffmpeg 重编码时会把时长对齐到关键帧和音频帧，
 * 半秒内的出入是正常的；差得比这多说明有段没写进去。
 */
async function verify(out: string, expect: number, notes: string[]): Promise<EditResult> {
  if (!existsSync(out)) throw new Error(`ffmpeg 说成功了，但输出文件不在：${out}`)
  const p = await probe(out)
  if (!p.duration) throw new Error(`输出文件读不出时长，大概是空的：${basename(out)}`)
  if (expect > 0 && Math.abs(p.duration - expect) > 0.5) {
    throw new Error(
      `对账不上：预期 ${expect.toFixed(2)} 秒，实收 ${p.duration.toFixed(2)} 秒。` +
        'ffmpeg 的退出码不可信（assemble.ts 文件头那段），这一件按失败算',
    )
  }
  return { path: out, durationSeconds: p.duration, width: p.width, height: p.height, notes }
}

// ---------------------------------------------------------------- 裁剪

export interface CropSpec {
  /** 画面裁剪框，像素，左上角原点。四个都不给就是不裁画面、只截时间 */
  x?: number
  y?: number
  w?: number
  h?: number
  /** 时间截取，秒。只给 from 就是"从这儿到结尾" */
  from?: number
  to?: number
}

/**
 * 裁剪：画面裁一块 + 时间截一段，两件可以只做一件，也可以一起做。
 *
 * 时间那一刀走**重编码**而不是 `-c copy`。流拷贝只能在关键帧上切，
 * 用户说"从 2.3 秒开始"会变成"从最近的关键帧开始"，实测能差出一秒多；
 * 而画布上这一刀常常就是为了掐掉开头那半秒抖动 —— 差一秒等于没剪。
 * 慢一点换准，这一件不花钱，慢得起。
 */
export async function cropVideo(
  src: string,
  outDir: string,
  spec: CropSpec,
  signal?: AbortSignal,
): Promise<EditResult> {
  const input = abs(src)
  const s = await probe(input)
  if (!s.width || !s.height) throw new Error('这个文件读不出画面尺寸，不像是视频')
  const notes: string[] = []

  // ---- 时间
  const from = clamp(spec.from ?? 0, 0, Math.max(0, s.duration - 0.1))
  const to = clamp(spec.to ?? s.duration, from + 0.1, s.duration)
  if (spec.from !== undefined && Math.abs(from - spec.from) > 0.01) {
    notes.push(`起点 ${spec.from} 秒超出片长（${s.duration.toFixed(2)} 秒），夹到 ${from.toFixed(2)}`)
  }
  if (spec.to !== undefined && Math.abs(to - spec.to) > 0.01) {
    notes.push(`终点 ${spec.to} 秒超出片长（${s.duration.toFixed(2)} 秒），夹到 ${to.toFixed(2)}`)
  }
  const cut = from > 0.01 || to < s.duration - 0.01

  // ---- 画面。给了任意一格就算要裁；没给的那几格按"整幅"补
  const wantCrop = spec.x !== undefined || spec.y !== undefined || spec.w !== undefined || spec.h !== undefined
  let vf = ''
  if (wantCrop) {
    const x = clamp(spec.x ?? 0, 0, s.width - 2)
    const y = clamp(spec.y ?? 0, 0, s.height - 2)
    const w = even(clamp(spec.w ?? s.width - x, 2, s.width - x))
    const h = even(clamp(spec.h ?? s.height - y, 2, s.height - y))
    if (spec.w !== undefined && w !== even(spec.w)) {
      notes.push(`裁剪框宽 ${spec.w} 从 (${x},${y}) 起会超出 ${s.width}×${s.height} 的画面，夹到 ${w}`)
    }
    if (spec.h !== undefined && h !== even(spec.h)) {
      notes.push(`裁剪框高 ${spec.h} 从 (${x},${y}) 起会超出 ${s.width}×${s.height} 的画面，夹到 ${h}`)
    }
    if (w === s.width && h === s.height && x === 0 && y === 0) {
      notes.push('裁剪框正好是整幅画面，这一刀等于没裁')
    }
    vf = `crop=${w}:${h}:${even(x)}:${even(y)}`
  }
  if (!wantCrop && !cut) throw new Error('既没给裁剪框也没给时间段，没什么可裁的')

  await mkdir(outDir, { recursive: true })
  const out = resolve(outDir, `裁剪-${tag()}.mp4`)
  const args: string[] = []
  // `-ss` 放在 `-i` 前面是快进定位，重编码这条路上 ffmpeg 会解到精确位置再输出
  //（breakdown.ts 第 216 行那段注释是同一件事）
  if (from > 0.01) args.push('-ss', from.toFixed(3))
  args.push('-i', input)
  if (cut) args.push('-t', (to - from).toFixed(3))
  if (vf) args.push('-vf', vf)
  args.push(
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
    ...(s.hasAudio ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']),
    '-movflags', '+faststart',
    out,
  )
  await ff(args, signal)
  return verify(out, to - from, notes)
}

// ---------------------------------------------------------------- 去字幕

/** 一块要擦掉的区域，源片像素、左上角原点 */
export interface EraseBox {
  x: number
  y: number
  w: number
  h: number
}

/** delogo 要从框的四边**外面**取像素来补，所以框不能贴着画面边 —— 留够这一圈 */
const DELOGO_EDGE = 2

/**
 * 擦掉画面上的一块（去字幕、去台标、去水印都是这一件）。
 *
 * **走 `delogo`，不是模糊也不是盖色块。** 它拿框四周一圈的像素往里插值，
 * 所以擦完那一块是「背景的延续」而不是「一坨马赛克」。
 * 2026-09-19 实测（1080p、底部烧一条 48px 中文字幕、暗色背景）：
 * 带字幕 vs 原片 PSNR 28.71 dB / SSIM 0.988，擦完 vs 原片 **46.30 dB / 0.994** ——
 * 字在画面上彻底没了，只在暗处留一点纵向拖影。
 *
 * **它比不过模型擦除，这一点不藏着。** 背景越碎（人脸、文字招牌、细密纹理）
 * 插值越不像，会留一片糊。上游现在没有视频擦除模型
 *（`discover()` 的 imageOperations 里 `inpaint` 是**图片**的，resultType: image），
 * 所以这是当下能做到的最好一档；卡上和运行条上都写明了，别让人拿着糊的片子不自知。
 *
 * 多给几块就擦几块（双语字幕上下两条、字幕 + 台标）：
 * delogo 是可串联的滤镜，一块一段接起来，一次编码全擦掉。
 */
export async function eraseSubtitles(
  src: string,
  outDir: string,
  boxes: EraseBox[],
  signal?: AbortSignal,
): Promise<EditResult> {
  const input = abs(src)
  const s = await probe(input)
  if (!s.width || !s.height) throw new Error('这个文件读不出画面尺寸，不像是视频')
  if (!boxes.length) throw new Error('没给要擦的区域')
  const notes: string[] = []

  const filters: string[] = []
  for (const [i, raw] of boxes.entries()) {
    const label = boxes.length > 1 ? `第 ${i + 1} 块` : '擦除框'
    /*
     * 夹进画面，并且四边各留 DELOGO_EDGE ——
     * 贴边的框 delogo 取不到外圈像素，会直接报「Logo area is outside of the frame」
     * 而不是自己收一收。夹过就说出来，跟 cropVideo 一个口径。
     */
    const x = Math.round(clamp(raw.x, DELOGO_EDGE, s.width - DELOGO_EDGE - 2))
    const y = Math.round(clamp(raw.y, DELOGO_EDGE, s.height - DELOGO_EDGE - 2))
    const w = Math.round(clamp(raw.w, 2, s.width - DELOGO_EDGE - x))
    const h = Math.round(clamp(raw.h, 2, s.height - DELOGO_EDGE - y))
    if (Math.round(raw.x) !== x || Math.round(raw.y) !== y) {
      notes.push(`${label}的位置 (${Math.round(raw.x)},${Math.round(raw.y)}) 贴着画面边，挪到 (${x},${y})`)
    }
    if (Math.round(raw.w) !== w || Math.round(raw.h) !== h) {
      notes.push(`${label}的尺寸 ${Math.round(raw.w)}×${Math.round(raw.h)} 超出 ${s.width}×${s.height} 的画面，夹到 ${w}×${h}`)
    }
    // 一整幅都擦等于没有可插值的外圈，出来是一片糊 —— 这种要拦，不是夹
    if (w * h > s.width * s.height * 0.5) {
      throw new Error(`${label}盖住了半幅以上的画面（${w}×${h}）。delogo 是拿框外的像素往里补的，框这么大补不出东西 —— 把框收到字幕那一条上`)
    }
    filters.push(`delogo=x=${x}:y=${y}:w=${w}:h=${h}`)
  }

  await mkdir(outDir, { recursive: true })
  const out = resolve(outDir, `去字幕-${tag()}.mp4`)
  await ff([
    '-i', input,
    '-vf', filters.join(','),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
    ...(s.hasAudio ? ['-c:a', 'copy'] : ['-an']),
    '-movflags', '+faststart',
    out,
  ], signal)
  notes.push(`擦了 ${boxes.length} 块，本机 delogo 插值 —— 背景越碎越容易留痕，看一眼再用`)
  return verify(out, s.duration, notes)
}

// ---------------------------------------------------------------- 字幕

export interface Cue {
  /** 秒 */
  start: number
  end: number
  text: string
  style?: SubtitleStyle
}

export interface SubtitleStyle {
  fontFamily?: string
  fontWeight?: number
  presetId?: string
  color?: string
  outlineColor?: string
  outlineOpacity?: number
  letterSpacing?: number
  bold?: boolean
  /** 字号，按 1080 高折算；别的分辨率下会按比例放缩 */
  fontSize?: number
  /** 距画面底多少像素（同样按 1080 折算） */
  marginBottom?: number
  /** 描边粗细。0 = 不描边 */
  outline?: number
}

/**
 * ASS 的 Text 字段。三个字符是它的语法，不换掉就会被当成排版指令吃掉：
 * `{` `}` 是覆盖标签的定界符，`\` 是转义引导符（`\N` 换行、`\h` 硬空格）。
 * 换成全角同形字而不是删掉 —— 字幕是给人看的，少一个字比宽一点更显眼。
 *
 * 顺序有讲究：**先**把源文本里的反斜杠换掉，**再**插入我们自己的 `\N` 当换行。
 * 反过来的话，用户文本里本来带的反斜杠会和我们插进去的换行符混在一起分不开。
 */
const assText = (s: string) =>
  s
    .replace(/\\/g, '＼')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝')
    .replace(/\r?\n/g, '\\N')
    .trim()

/** ASS 时间码：`H:MM:SS.cc` */
function assTime(sec: number) {
  const t = Math.max(0, sec)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = t % 60
  return `${h}:${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`
}

/**
 * 有没有能写中文的字体。
 *
 * 见文件头最后那段：libass 找不到字体时**不报错**，它交一片方框，
 * 而退出码和时长都是对的 —— 三道闸全放行。所以这一句必须在发命令之前问。
 *
 * **不能用 `fc-match`。** 它的语义是「给我一个最接近的」，永远会回退到某个存在的字体：
 * 这台机器上问 `:charset=4e00`、问 `:charset=10FFFD`（谁都没有的码位）、裸问，
 * 三次回的都是同一个 `Noto Sans CJK SC` —— 也就是说它一句真话都没说。
 * `fc-list` 才是过滤：同样问 `:charset=10FFFD`，它正确地回空。
 */
/** fc-list 的输出格式：每行一个族名。抽成常量是因为它里面有换行转义，混在参数数组里不好读 */
const FAMILY_FMT = '%{family[0]}\n'

async function cjkFont(): Promise<string | null> {
  try {
    // `:charset=4e00` = 「这个字体里有 U+4E00（一）」。连这一个都没有的，别的汉字也别想
    const { stdout } = await run('fc-list', ['-f', FAMILY_FMT, ':charset=4e00'], { maxBuffer: 4 << 20 })
    const fams = [...new Set(stdout.split('\n').map((x) => x.trim()).filter(Boolean))]
    if (!fams.length) return null
    /*
     * 挑的顺序，三条规则叠起来 —— **每一条都是真跑出来才补的，不是想出来的**：
     *
     *   1. **不要等宽（Mono）。** 第一版按「Sans 优先」挑，挑中 `Noto Sans Mono CJK SC`，
     *      截帧一看：`带 ｛覆盖标签｝ 和 ＼N 反斜杠` 里每个空格都是一个全角宽 ——
     *      等宽字体里 ASCII 空格跟汉字同宽。中英混排的字幕会被撑得一句话散开。
     *   2. **黑体（Sans）压衬线（Serif）。** 不写这条时 `fc-list` 在这台机器上
     *      先撞见的是 `Noto Serif CJK SC`。字幕压在画面上、字号相对画幅很小，
     *      衬线那些细笔画经过视频压缩先糊掉。
     *   3. **简体优先。** 一台机器上常常 SC / TC / JP / KR 四份都在，同一个字的字形有出入。
     *
     * 兜底一路放宽到「有什么用什么」：到这儿至少已经确认它有 U+4E00，
     * 比抛错不让人加字幕好 —— 难看和方框是两回事。
     */
    const ok = fams.filter((f) => !/mono/i.test(f))
    const pick = (list: string[]) =>
      list.find((f) => /sans/i.test(f)) ?? list.find((f) => !/serif/i.test(f)) ?? list[0]
    const cjk = ok.filter((f) => /CJK/i.test(f))
    const sc = cjk.filter((f) => /\bSC\b|SC$/i.test(f))
    return pick(sc) ?? pick(cjk) ?? pick(ok) ?? fams[0]!
  } catch {
    return null
  }
}

/**
 * 这段字要不要中文字体。
 *
 * 三段：CJK 统一表意文字（含扩展 A）、日文假名、兼容表意文字。
 * 宁可判宽 —— 判宽了最多是「明明能画还先问一句字体」，判窄了就是交一片方框出去。
 */
const hasCJK = (s: string) => /[㐀-鿿぀-ヿ豈-﫿]/.test(s)

/**
 * 把字幕烧进画面。
 *
 * 烧死而不是挂软字幕轨：画布上这段片子接下来要拼进成片、要当参考、要下载，
 * 一路上没有一处会去读软字幕轨 —— 挂上去等于用户看不见。
 *
 * 走 ASS 而不是 SRT + `force_style`：`force_style` 的值里带逗号和冒号，
 * 而那两个字符在 filtergraph 里是分隔符，要靠层层转义送进去，
 * 我们的字体名（`Noto Sans CJK SC`）和路径都可能带空格 —— 自己生成 ASS 就一次都不用转义。
 * 滤镜串因此简化成 `ass=subs.ass`，配 `cwd` 落在输出目录，路径转义那一坑整个绕开。
 */
export async function burnSubtitles(
  src: string,
  outDir: string,
  cues: Cue[],
  style: SubtitleStyle = {},
  signal?: AbortSignal,
): Promise<EditResult> {
  if (!cues.length) throw new Error('一条字幕都没给')
  const input = abs(src)
  const s = await probe(input)
  if (!s.width || !s.height) throw new Error('这个文件读不出画面尺寸，不像是视频')
  const notes: string[] = []

  const needCJK = cues.some((c) => hasCJK(c.text))
  const bundledFonts=resolve(import.meta.dirname,'../../assets/fonts/smart-cut')
  const font = existsSync(resolve(bundledFonts,'SourceHanSansCN-Regular.otf')) ? 'Source Han Sans CN' : await cjkFont()
  if (needCJK && !font) {
    throw new Error(
      '这台机器上没有能写中文的字体，libass 会把每个汉字画成方框而且不报错。' +
        '装一份中文字体（Noto Sans CJK / 思源黑体）再来，或者把字幕换成纯英文',
    )
  }
  const family = font || 'DejaVu Sans'

  // 时间码逐条夹进片长，并按起点排序 —— ASS 不要求有序，但乱序的清单人看不出错在哪
  const fixed = cues
    .map((c, i) => {
      const start = clamp(c.start, 0, s.duration)
      const end = clamp(c.end, start + 0.1, s.duration)
      if (c.end > s.duration + 0.01) {
        notes.push(`第 ${i + 1} 条字幕的终点 ${c.end} 秒超出片长（${s.duration.toFixed(2)} 秒），夹到 ${end.toFixed(2)}`)
      }
      return { start, end, text: assText(c.text), style: c.style }
    })
    .filter((c) => c.text)
    .sort((a, b) => a.start - b.start)
  if (!fixed.length) throw new Error('给的字幕条目文字全是空的')

  // 字号和边距按 1080 折算再放缩：同一份样式在 720P 和 4K 上看着一样大
  const k = s.height / 1080
  const size = Math.max(8, Math.round((style.fontSize ?? 48) * k))
  const margin = Math.max(0, Math.round((style.marginBottom ?? 60) * k))
  const outline = Math.max(0, Math.round((style.outline ?? 3) * k))

  const cueTags = (style?: SubtitleStyle) => {
    if (!style) return ''
    const color = (hex: unknown) => typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(5,7)+hex.slice(3,5)+hex.slice(1,3) : null
    const number = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) ? clamp(v,min,max) : null
    const tags: string[] = [], slash=String.fromCharCode(92)
    const size = number(style.fontSize,8,200), spacing = number(style.letterSpacing,-10,100), border = number(style.outline,0,20), opacity = number(style.outlineOpacity,0,100)
    if(size!==null)tags.push(slash+'fs'+Math.max(8,size*k))
    if(spacing!==null)tags.push(slash+'fsp'+spacing*k)
    if(border!==null)tags.push(slash+'bord'+border*k)
    if(color(style.color))tags.push(slash+'1c&H'+color(style.color)+'&')
    if(color(style.outlineColor))tags.push(slash+'3c&H'+color(style.outlineColor)+'&')
    if(opacity!==null)tags.push(slash+'3a&H'+Math.round((100-opacity)*2.55).toString(16).padStart(2,'0')+'&')
    if(style.fontFamily && (SMART_CUT_CONFIG.subtitleFonts as readonly string[]).includes(style.fontFamily))tags.push(slash+'fn'+style.fontFamily)
    if(number(style.fontWeight,100,900)!==null)tags.push(slash+'b'+Math.round(style.fontWeight!))
    else if(typeof style.bold==='boolean')tags.push(slash+'b'+(style.bold?1:0))
    return tags.length?'{'+tags.join('')+'}':''
  }
  const ass = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${s.width}`,
    `PlayResY: ${s.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour,' +
      ' Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle,' +
      ' Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // 白字 + 黑描边 + 半透明投影，底部居中（Alignment 2）。左右边距留 5% 免得贴边
    `Style: Default,${family},${size},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,` +
      `0,0,0,0,100,100,0,0,1,${outline},1,2,` +
      `${Math.round(s.width * 0.05)},${Math.round(s.width * 0.05)},${margin},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...fixed.map((c) => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${cueTags(c.style)}${c.text}`),
    '',
  ].join('\n')

  await mkdir(outDir, { recursive: true })
  const stem = tag()
  // 文件名只用 ASCII：它要进 filtergraph，中文名本身没问题，但少一个变量少一个坑
  await writeFile(resolve(outDir, `subs-${stem}.ass`), ass, 'utf8')
  const out = resolve(outDir, `字幕-${stem}.mp4`)
  const fontsLink='fonts-'+stem
  await mkdir(resolve(outDir,fontsLink),{recursive:true})
  try {
  const families=new Set([family,...cues.map(c=>c.style?.fontFamily).filter((f):f is string=>!!f)])
  for(const [index,name] of [...families].entries()) {
    if(!(SMART_CUT_CONFIG.subtitleFonts as readonly string[]).includes(name))continue
    const file=await smartCutFont(name,signal)
    await symlink(file,resolve(outDir,fontsLink,String(index)+'.ttf'))
  }
  await ff(
    [
      '-i', input,
      '-vf', `ass=subs-${stem}.ass${existsSync(bundledFonts)?':fontsdir='+fontsLink:''}`,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
      ...(s.hasAudio ? ['-c:a', 'copy'] : ['-an']),
      '-movflags', '+faststart',
      out,
    ],
    signal,
    // 见上：`cwd` 落在输出目录，滤镜里就只写文件名，路径转义整个绕开
    outDir,
  )
  } finally { await rm(resolve(outDir,fontsLink),{force:true,recursive:true}) }
  notes.push(`字体用的是「${family}」，${fixed.length} 条字幕烧进了画面`)
  return verify(out, s.duration, notes)
}

// ---------------------------------------------------------------- 转场

/** xfade 支持几十种，这儿只开这几种：都是剪辑里真会用的，且不依赖 GPU */
export const TRANSITIONS = [
  'fade', 'fadeblack', 'fadewhite', 'dissolve',
  'wipeleft', 'wiperight', 'wipeup', 'wipedown',
  'slideleft', 'slideright', 'slideup', 'slidedown',
  'circleopen', 'circleclose', 'smoothleft', 'smoothright',
] as const

export type Transition = (typeof TRANSITIONS)[number]

/**
 * 在若干段之间加转场，输出一条。
 *
 * **和 `assembleFilm` 是两件事，别合并。** 那一件是"接"：段与段之间硬切，
 * 规格一致时能 `-c copy` 无损、几秒完成。这一件是"叠"：相邻两段要有一段时间同时存在，
 * 因此必然重编码、必然比原来短（每个接缝吃掉一个转场时长）。
 * 用户要的是硬切时走那一件，要转场时走这一件 —— 拿这一件去替那一件，
 * 等于所有人的拼片都从几秒变成几分钟，而且都变有损。
 *
 * 规格不一致的段一律**归一到第一段**（尺寸 / 帧率 / SAR / 像素格式）：
 * xfade 要求两路输入完全同规格，否则滤镜直接拒绝建图。
 */
export async function crossfade(
  clips: { path: string; name: string }[],
  outDir: string,
  opts: { duration?: number; transition?: Transition } = {},
  signal?: AbortSignal,
): Promise<EditResult> {
  if (clips.length < 2) throw new Error('转场至少要两段。一段片子没有接缝')
  const inputs = clips.map((c) => ({ name: c.name, path: abs(c.path) }))
  for (const c of inputs) {
    if (!existsSync(c.path)) throw new Error(`${c.name} 指着的视频文件不在了：${c.path}`)
  }
  const probes = await Promise.all(inputs.map((c) => probe(c.path)))
  const notes: string[] = []
  const first = probes[0]!
  if (!first.width || !first.height) throw new Error(`${inputs[0]!.name} 读不出画面尺寸`)

  const transition = opts.transition && TRANSITIONS.includes(opts.transition) ? opts.transition : 'fade'
  if (opts.transition && transition !== opts.transition) {
    notes.push(`转场「${opts.transition}」不在支持的清单里，换成了 fade`)
  }

  /*
   * 转场时长的上限：**最短那段的一半**。
   *
   * 不夹的话 xfade 会拿一段还没播完的画面去叠下一段的开头，
   * 出来的东西是"没有一帧是干净的"，而 ffmpeg 一声不响。
   * 一半是个保守但说得清的线：任何一段至少有一半时间是它自己。
   */
  const shortest = Math.min(...probes.map((p) => p.duration))
  const want = opts.duration ?? 0.5
  const dur = clamp(want, 0.1, Math.max(0.1, shortest / 2))
  if (Math.abs(dur - want) > 0.01) {
    notes.push(`转场时长 ${want} 秒超过最短那段（${shortest.toFixed(2)} 秒）的一半，夹到 ${dur.toFixed(2)}`)
  }

  const w = even(first.width)
  const h = even(first.height)
  const fps = first.fps && first.fps !== '0/0' ? first.fps : '30'
  const odd = probes.filter((p) => p.width !== first.width || p.height !== first.height || p.fps !== first.fps)
  if (odd.length) {
    notes.push(`${odd.length} 段和第一段规格不一致，已归一到 ${w}×${h} @${fps}`)
  }
  // 音轨：有一段没声就整条不做音频。混着做的结果是"到第三段忽然静音"，比整条无声更像坏了
  const audio = probes.every((p) => p.hasAudio)
  if (!audio && probes.some((p) => p.hasAudio)) {
    notes.push('有段没有音轨，整条按无声处理 —— 混着接会变成中途忽然静音')
  }

  const parts: string[] = []
  for (let i = 0; i < clips.length; i++) {
    parts.push(
      `[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
        `pad=${w}:${h}:-1:-1,setsar=1,fps=${fps},format=yuv420p[v${i}]`,
    )
  }
  // offset 是**累计**的：拼到第 i 个接缝时，前面已经吃掉了 i 个转场时长
  let cur = 'v0'
  let acc = probes[0]!.duration
  for (let i = 1; i < clips.length; i++) {
    const off = acc - dur
    if (off <= 0) throw new Error(`第 ${i} 段接缝算出来的 offset 是 ${off.toFixed(2)}，前面的段太短了`)
    parts.push(`[${cur}][v${i}]xfade=transition=${transition}:duration=${dur}:offset=${off.toFixed(3)}[x${i}]`)
    cur = `x${i}`
    acc += probes[i]!.duration - dur
  }
  if (audio) {
    let a = '0:a'
    for (let i = 1; i < clips.length; i++) {
      parts.push(`[${a}][${i}:a]acrossfade=d=${dur}:c1=tri:c2=tri[a${i}]`)
      a = `a${i}`
    }
    parts.push(`[${a}]anull[aout]`)
  }

  await mkdir(outDir, { recursive: true })
  const out = resolve(outDir, `转场-${tag()}.mp4`)
  await ff(
    [
      ...inputs.flatMap((c) => ['-i', c.path]),
      '-filter_complex', parts.join(';'),
      '-map', `[${cur}]`,
      ...(audio ? ['-map', '[aout]', '-c:a', 'aac', '-b:a', '192k'] : ['-an']),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      out,
    ],
    signal,
  )
  notes.push(`${clips.length} 段、${clips.length - 1} 个接缝，每个吃掉 ${dur.toFixed(2)} 秒`)
  return verify(out, acc, notes)
}

/** Split both streams without changing the source; verify the silent video and audio independently. */
export async function separateAV(source: string, outDir: string, signal?: AbortSignal, preserveAudio = false) {
  const input=abs(source),info=await probe(input);
  if(!info.hasAudio)throw new Error('这段视频没有音轨，无法分离音视频');
  if(!info.width||!info.height||!info.duration)throw new Error('源文件不是可读取的视频');
  await mkdir(outDir,{recursive:true});
  const id=tag(),video=resolve(outDir,'无声视频-'+id+'.mp4'),audio=resolve(outDir,'音频-'+id+'.wav');
  try {
  try{
    await ff(['-i',input,'-map','0:v:0','-c:v','copy','-an','-movflags','+faststart',video,'-map','0:a:0','-vn','-c:a','pcm_s16le',...(preserveAudio?[]:['-ar','32000','-ac','1']),audio],signal);
  }catch(error){
    if(signal?.aborted)throw error;
    // VP8 and some camera codecs cannot be copied into MP4. Keep the source,
    // and encode a browser-playable silent output instead of rejecting it.
    await Promise.all([rm(video,{force:true}),rm(audio,{force:true})]);
    await ff(['-i',input,'-map','0:v:0','-c:v','libx264','-preset','veryfast','-crf','18','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-pix_fmt','yuv420p','-an','-movflags','+faststart',video,'-map','0:a:0','-vn','-c:a','pcm_s16le',...(preserveAudio?[]:['-ar','32000','-ac','1']),audio],signal);
  }
  const [v,a]=await Promise.all([probe(video),probe(audio)]);
  if(v.hasAudio||!a.hasAudio||a.width||Math.abs(v.duration-info.videoDuration)>.5||Math.abs(a.duration-info.audioDuration)>.5)throw new Error('音视频分离校验失败，请重试');
  return {video,audio,durationSeconds:v.duration,audioDurationSeconds:a.duration,width:v.width,height:v.height};
  } catch(error){await Promise.allSettled([rm(video,{force:true}),rm(audio,{force:true})]);throw error;}
}

/** Reference delivery format; keep full-resolution WAVs for inference/validation. */
export async function encodeSeparatedAudio(source:string, output:string, signal?:AbortSignal){
  await ff(['-i',source,'-map','0:a:0','-vn','-map_metadata','-1','-c:a','libmp3lame','-b:a','320k','-ar','48000','-ac','1',output],signal)
  const [original,encoded]=await Promise.all([probe(source),probe(output)])
  if(!encoded.hasAudio||encoded.width||Math.abs(original.duration-encoded.duration)>.15)throw Error('音频编码校验失败')
  return output
}
