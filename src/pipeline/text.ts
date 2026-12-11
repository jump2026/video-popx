import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '../config.ts'
import { LlmError, respond, type LlmImage, type LlmUsage } from '../gateway/llm.ts'
import { framesFor } from './frames.ts'

/**
 * 文本节点的引擎：一句「要求」+ 上游的文字和画面 → 一段文字。
 *
 * 2026-08-23 建。在这之前文本节点是 `runnable: false` 的哑文本框，
 * 理由是「没文本模型」。
 * **那个理由早就作废了** —— 它说的是 PopX 图片视频网关没有文本模型，
 * 可这条路走的是中转 `config.llm`，跟那个网关无关。
 * 脚本节点 2026-08-18 就是这么从哑壳改成能跑的（`script.ts`），
 * 拉片认镜头、Agent 的 look_at 也都在这条路上跑着。
 * 同一个错判在三处留下了残疾，这是第一处。
 *
 * ## 为什么它值得存在
 *
 * 这张卡的主力用法**不是写字，是看图写字** ——
 * 反推提示词、把参考图翻译成一句能出图的话、把画面描述成分镜。
 * 所以这个引擎默认就收画面，不收画面的纯文生文反而是次要档。
 *
 * ## 和 look_at 的分工
 *
 * 两件事都是「送图给视觉模型」，区别在**产出去哪儿**：
 * look_at 的答案回到 Agent 的对话里（一次性的，压缩之后就没了），
 * 这张卡的产出**落在画布上、有 id、能连线喂给下游**。
 * 所以 look_at 是「让 AI 看一眼再决定怎么办」，这张卡是「把看到的变成流水线的一环」。
 * 抽帧那一套两边共用（`frames.ts`），不能各写一份。
 */

/**
 * 产出是**要被下游直接拿去用的正文**，不是聊天回复。
 *
 * 第 1 条是这段提示词存在的全部理由：这张卡的输出会顺着边流进出图节点的提示词栏
 * （`run.ts` 的 `texts(ups)`）。模型只要客气一句「好的，这是您要的提示词：」，
 * 那八个字就会被原样送进出图模型，而用户在卡上看到的正文也带着它。
 * 「不要前言」在别处是风格问题，在这儿是**正确性问题**。
 */
const INSTRUCTIONS = [
  '你在给一个影片工作台的画布节点产出文字。',
  '',
  '**最重要的一条**：你的回答会被原样当作正文使用 —— 它可能直接流进出图模型的提示词栏。',
  '所以只输出正文本身：',
  '- 不要前言（「好的」「这是您要的」「根据您的要求」一律不要）',
  '- 不要结语、不要追问、不要解释你是怎么想的',
  '- 不要用 ``` 包起来，不要加标题，除非要求里明确说了要',
  '',
  '其余规则：',
  '1. **按「要求」那一段说的做。** 它说写一句就写一句，说列十条就列十条。',
  '   要求里没提的格式别自己加。',
  '2. 给了画面的话，**只描述画面里真有的东西**。看不清就说看不清，不要猜、不要替它补完整。',
  '   这些图多半是 AI 生成的，本来就可能有手指数目不对、文字是乱码、物件穿模 ——',
  '   要求里问到画面对不对时，看到了就要明确指出来。',
  '3. 给了多张图时按「第 N 张」称呼，和提示里的编号对上。',
  '4. 不要评价审美、不要夸奖、不要主动给改进建议，除非要求里明确问了。',
  '5. 中文输出，除非要求里说了别的语言。',
].join('\n')

export interface TextPicture {
  /** 卡上叫什么，会写进提示里让模型能指名道姓 */
  name: string
  /** 产物文件的绝对路径 */
  file: string
}

export interface TextInput {
  /** 用户在卡上填的「要求」 */
  instruction: string
  /** 上游那些卡的文字，按边的顺序 */
  upstreamTexts?: string[]
  /** 上游那些卡的画面 */
  pictures?: TextPicture[]
  maxOutputTokens?: number
  signal?: AbortSignal
  onNote?: (message: string) => void
  /** 画布 Agent 触发时跟随当前助手；不传 = 人手/CLI 的全站默认线路。 */
  model?: string
  groupName?: string
}

export interface TextResult {
  text: string
  model: string
  usage: LlmUsage
  /** 这一发该收几点，按回包 usage 折算 */
  points: number
  /** 送了几张图。写进 artifact 的 params，用户能对着账查 */
  frames: number
  notes: string[]
}

export async function runTextPipeline(input: TextInput): Promise<TextResult> {
  if (!config.llmReady) {
    throw new Error('这台工作台还没配文本中转，文本节点跑不了。可以自己在卡上写字，或者让画布右上角的 Agent 写')
  }
  const instruction = input.instruction.trim()
  if (!instruction) {
    throw new Error('这张卡的「要求」是空的 —— 不知道要生成什么。把要求填进去再跑（比如「把上游这张图反推成一句出图提示词」）')
  }

  const notes: string[] = []
  const note = (m: string) => {
    notes.push(m)
    input.onNote?.(m)
  }

  const pictures = input.pictures ?? []
  const texts = (input.upstreamTexts ?? []).map((t) => t.trim()).filter(Boolean)

  /**
   * 临时目录只在真要抽帧时开。纯文生文那一档不该在磁盘上留任何东西 ——
   * 它是这条路上最便宜、最可能被连着跑很多次的用法。
   */
  const dir = pictures.length ? await mkdtemp(join(tmpdir(), 'popx-textnode-')) : null
  try {
    const images: LlmImage[] = []
    const parts: string[] = []

    for (const [i, p] of pictures.entries()) {
      const got = await framesFor(p.file, dir!, `n${i}`, input.signal ?? new AbortController().signal)
      const from = images.length + 1
      const to = images.length + got.images.length
      parts.push(
        got.secs > 0
          ? `第 ${from}–${to} 张图：「${p.name}」，${got.secs.toFixed(1)} 秒的视频里均匀抽的 ${got.images.length} 帧`
          : `第 ${from} 张图：「${p.name}」`,
      )
      images.push(...got.images)
      /*
       * 上限拦在**发出去之前**。超了就直说，不悄悄截断 ——
       * 截断的后果是模型对着半套画面回答，而用户以为它看全了。
       */
      if (images.length > config.llm.maxFrames) {
        throw new Error(
          `连进来的画面加起来要送 ${images.length} 帧，超过一次能送的上限（${config.llm.maxFrames}）。`
          + '断掉几条线，或者分两张卡来做',
        )
      }
    }
    if (images.length) note(`看了 ${pictures.length} 张卡的画面，共 ${images.length} 帧`)

    const lines: string[] = []
    if (parts.length) lines.push('连进来的画面：', ...parts, '')
    if (texts.length) {
      lines.push('连进来的文字：', '')
      for (const [i, t] of texts.entries()) {
        lines.push(texts.length > 1 ? `【第 ${i + 1} 段】` : '【上游文字】', t, '')
      }
    }
    lines.push('要求：', instruction)

    let r
    try {
      r = await respond({
        instructions: INSTRUCTIONS,
        text: lines.join('\n'),
        images: images.length ? images : undefined,
        maxOutputTokens: input.maxOutputTokens ?? 4000,
        // 看图起名字那一档是 low 就够（`breakdown.ts`）。这张卡多半也是这个量级的活
        effort: 'low',
        signal: input.signal,
        model: input.model,
        groupName: input.groupName,
      })
    } catch (err) {
      /*
       * 和 `script.ts` 同一条口径：`spent` 为真 = token 烧掉了但没拿到结果，
       * 为假 = 中转直接拒了、一分钱没花。两种都往上抛（这条路零交付），
       * 但错误里得说清是哪一种，不然用户不知道该不该心疼那笔钱。
       */
      if (err instanceof LlmError && err.spent) {
        throw new Error(`模型那一发烧了 token 但没拿到结果：${err.message}。这一发不向你计费`)
      }
      throw err
    }

    const out = r.text.trim()
    // token 已经烧掉了，但卡上一个字都没多，所以照旧不收钱（`run.ts` 记 points 0）
    if (!out) throw new Error('模型回了空的，这一发什么都没拿到。这一发不向你计费')

    return { text: out, model: r.pricing.model, usage: r.usage, points: r.points, frames: images.length, notes }
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
