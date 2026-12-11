/**
 * 提示词翻译（中 ↔ 英）。两处用：
 *   · 生成条那颗「文A」（POST /api/prompt/translate，用户点了才翻、整段替换框里的字）；
 *   · 豆包音频生成的「语种」：用户选了中文 / 英文，而提示词是另一种语言时，
 *     下单前先翻一遍再送 —— 上游这个模型没开语种参数，标准版本身只会中英两种（Picsart 等第三方文档的说法），
 *     模型照提示词的语言出声，所以「先翻再送」就是那颗语种开关的效果。框里的字不动，送出去的是译文。
 *
 * 走便宜底座（expandModel：后台配了就用配的，没配跟助手表第一位，也就是莎莎）、纯文本进出，记账走 llmSpend、不开产物行。
 * {{Audio 1}} 这类画布引用令牌一个都不许丢 —— 丢了就当这一发没成。
 */
import { respond } from '../gateway/llm.ts'
import { expandModel, llmSpend } from '../db/index.ts'
import { mentionTokens } from './mentions.ts'

export type PromptLang = 'zh' | 'en'

/** 这段话是中文还是英文：汉字占可见字（去掉引用令牌和空白）三成以上算中文。中英混写的提示词常见，按多数判 */
export function promptLang(text: string): PromptLang | null {
  const visible = text.replace(/\{\{[^}]*\}\}/g, '').replace(/\s+/g, '')
  if (!visible) return null
  const han = (visible.match(/\p{Script=Han}/gu) ?? []).length
  return han / visible.length >= 0.3 ? 'zh' : 'en'
}

export interface TranslateResult { text: string; to: PromptLang; points: number; model: string }

/** 翻成 to。调用方先判过 promptLang 要不要翻；这儿只管翻、记账、校验令牌，失败抛错（不回半截） */
export async function translatePrompt(input: {
  text: string; to: PromptLang; sub: string; filmId?: string | null; ref?: string | null; kind?: 'prompt_translate'
}): Promise<TranslateResult> {
  const text = input.text.trim()
  const r = await respond({
    instructions: [
      `把下面这段生成提示词翻译成${input.to === 'en' ? '英文' : '中文'}。`,
      '规则：',
      '1. **只回译文本身**，不要前言、不要解释、不要引号包起来、不要 Markdown。',
      '2. 忠实翻译，不扩写、不删减、不改意思；要说出口的台词照样翻成目标语言。',
      '3. 形如 {{Image 2}} {{Video 1}} {{Audio 3}} {{Node "林夏"}} 的令牌是画布上的引用，**必须一字不改地原样保留**，位置跟着语序放。',
    ].join('\n'),
    model: expandModel(),
    text,
    maxOutputTokens: 4000,
  })
  llmSpend.add({
    sub: input.sub, kind: input.kind ?? 'prompt_translate', filmId: input.filmId ?? null,
    ref: input.ref ? input.ref.slice(0, 60) : null,
    model: r.pricing.model,
    inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens,
    cachedTokens: r.usage.cachedTokens, cacheWriteTokens: r.usage.cacheWriteTokens,
    yuan: r.yuan, points: r.points,
    latencyMs: r.timing.latencyMs, attempts: r.timing.attempts, routeGroup: r.timing.routeGroup,
  })
  const out = r.text.trim()
  if (!out) throw new Error('翻译没返回内容，请再试一次')
  if (mentionTokens(out).join('|') !== mentionTokens(text).join('|')) {
    throw new Error('模型把提示词里的素材引用改掉了（{{Audio N}} 这类），这一发不采用 —— 再试一次')
  }
  return { text: out, to: input.to, points: r.points, model: r.pricing.model }
}
