/**
 * 按当前模型和线路的有效窗口计算压缩策略。
 * 2026-09-18：用户指定窗口的 60% 触发，取消原来统一的 100K 天花板。
 * 窗口和输出上限取已知规格；线路限制更小时按线路容量计算。
 * 60% 是产品策略，不冒充模型厂商推荐的压缩比例。
 * 小窗口仍为回答和工具结果留余量；未知窗口只用估值触发，不显示虚构百分比。
 */
import { config } from '../config.ts'
import { resolveMaxOutput, resolveWindow, type WindowSource } from '../gateway/llm.ts'

/**
 * 价目表不报窗口、公开规格表也没有这个型号时，**压缩**退到这个数当分母。
 *
 * （从 `domain/agent.ts` 搬过来的，一个字没改。原注释里那段「三条路各自的代价」仍然成立：
 * 猜小了只多花一发摘要，猜大了跟什么都不做一样，而什么都不做是把最坏那条当默认。）
 *
 * **这个数只喂压缩，不喂那颗环。** 环画的是百分比，百分比是个断言；
 * 拿猜出来的分母画出来的百分比会被当成事实读。窗口不明时环改成报绝对 token 数
 * （见 `canvas.ts` 的 `agtCtxHtml`）—— 那是我们真的知道的东西。
 */
export function agentContextWindowFallback(): number {
  const n = Number(process.env.LLM_CONTEXT_WINDOW_FALLBACK ?? 128_000)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 128_000
}

/** 用户指定的压缩比例；窗口变更后阈值自动重算。 */
export const AGENT_COMPACT_RATIO = 0.6

/** 主回合一发最多吐多少 token（我们自己的天花板，模型规格更低时以规格为准） */
function ourOutputCap(): number {
  const v = Number(process.env.AGENT_MAX_OUTPUT_TOKENS ?? 16_000)
  return Number.isFinite(v) && v >= 4_000 ? Math.min(32_000, Math.floor(v)) : 16_000
}

/**
 * 摘要那一发我们自己要多少输出 token。
 *
 * 不能沿用 `converse()` 的 4K 默认值：豆包 2.1 Pro 会先做一段不可见的推理，
 * 2026-09-04 的真会话连续三次把 4K 全吃在推理里，回 `incomplete/length`，正文一个字
 * 都没落下来。历史因此完全没折叠，而下一轮又立刻重试同一份压缩 —— 用户看见的就是
 * 「刚压完又压、刷新还是满的」。
 */
function ourCompactOutputCap(): number {
  const v = Number(process.env.AGENT_COMPACT_MAX_OUTPUT_TOKENS ?? 16_000)
  return Number.isFinite(v) && v >= 8_000 ? Math.min(32_000, Math.floor(v)) : 16_000
}

/** 留最近几条不压。6 ≈ 最近两个来回（一问一答带一次工具就是 3~4 条） */
function keepRecent(): number {
  return Math.max(2, Number(process.env.AGENT_COMPACT_KEEP ?? 6))
}

/**
 * 一个汉字算多少 token，往**贵**了估。
 *
 * 各家分词器对中文大致在 0.6~1.5 token/字之间，混着 id、英文标点还要更碎。
 * 这个系数只用来把「还剩多少 token」换算成「可以写多少字」，估贵了只是摘要短一点，
 * 估便宜了就是截断 —— 而截断等于这次压缩白花钱且完全失败，两边代价不对等。
 */
const TOKENS_PER_CHAR = 1.7

/**
 * Conservative input reserve for provider-side envelopes that are not present
 * in our serialized request.  It is used only before a request has returned a
 * real usage value (compaction trigger and billing reservation); actual
 * settlement always uses the provider's usage.  Keep it configurable because
 * this overhead belongs to a relay route, not to a model universally.
 */
export function agentFixedInputTokens(): number {
  const raw = process.env.LLM_AGENT_FIXED_INPUT_TOKENS
  if (raw === undefined || raw.trim() === '') return 8_000
  const fixed = Number(raw)
  return Number.isFinite(fixed) && fixed >= 0 ? Math.floor(fixed) : 8_000
}

/**
 * Estimate tokens for a serialized request when the relay did not return
 * usage.  This is deliberately only a compaction trigger, never a billing
 * value: ASCII JSON is budgeted at three characters/token and non-ASCII text
 * at 1.7 tokens/code-unit, leaving room for punctuation, short identifiers and
 * CJK tokenization without treating UTF-8 bytes as tokens.
 */
export function estimateContextTokens(value: unknown): number {
  /* 图片按 base64 字数算会差出两个数量级（640 宽一张 ≈40KB 字符 ≈1.3 万「token」，真实约 217，见 frames.ts），
     剧本那条每轮挂一张画风参考图，照字数算会让压缩提前好几轮触发。图按一张 300 记 */
  let images = 0
  const text = typeof value === 'string' ? value : JSON.stringify(value, (k, v) => {
    if (k === 'image_url' && typeof v === 'string' && v.startsWith('data:')) { images++; return '' }
    return v
  }) ?? ''
  let ascii = 0
  let nonAscii = 0
  for (const char of text) {
    if (char.charCodeAt(0) <= 0x7f) ascii += 1
    else nonAscii += char.length
  }
  return Math.max(0, Math.ceil(ascii / 3 + nonAscii * TOKENS_PER_CHAR)) + images * 300
}

/**
 * **估算按实测校准**（2026-10-11）。上面那把尺子按每个汉字 1.7 token 算，是「宁大勿小」的兜底；
 * 拿它当压缩判据就偏得厉害：同一份系统提示 + 全套工具，估 7.4 万、中转报 4.2 万（doubao，约 0.57 倍）。
 * 近两天 doubao 会话压了 43 次，压之前那一发的真实输入中位只有 4.5～4.9 万，离 60% 那条线（15.4 万）差三倍。
 *
 * 所以每一发真送出去之后，拿「中转报的 input ÷ 这一发的估算」记一笔（按底座，进程内，取最近几次的滑动平均），
 * 压缩判据里用到估算的地方都乘上它。没量过的底座按 1（原尺子，保守）。只管压不压，不碰计费。
 */
const ESTIMATE_RATIO = new Map<string, number>()

export function noteEstimateRatio(model: string, estimated: number, actual: number): void {
  if (!model || !(estimated > 2_000) || !(actual > 0)) return
  const r = actual / estimated
  if (!(r > 0.2 && r < 1.5)) return
  const prev = ESTIMATE_RATIO.get(model)
  ESTIMATE_RATIO.set(model, prev ? prev * 0.6 + r * 0.4 : r)
}

/** 这个底座「真实 ÷ 估算」的比例；没量过回 null（调用方按原尺子算） */
export function estimateRatio(model: string): number | null {
  return ESTIMATE_RATIO.get(model) ?? null
}

/**
 * 没量过比例时的折算：原尺子对中文、JSON 都偏大（doubao 实测 0.57），取 0.7 偏保守 —— 进程重启后头一发用它，
 * 拿到第一个中转实测就换成实测比例。
 */
export const DEFAULT_ESTIMATE_RATIO = 0.7

/**
 * 压缩判据里「这条会话现在多大」：「实测 + 新增那段」和「整发估算」都按比例折算，取大。
 * 整发估算不能扔 —— 上一发的实测可能已经过时（那之后历史又长了一截、压缩后重建过），只看实测会该压不压。
 * 原来是 max(实测 + 原尺子增量, 原尺子整发估算)：原尺子按每汉字 1.7 token，估算总是说了算，真实四五万就压。
 */
export function contextLoad(o: { ctxTokens: number; unmeasured: number; currentEstimate: number; ratio: number | null }): number {
  const scale = (n: number) => Math.ceil(Math.max(0, n) * (o.ratio ?? DEFAULT_ESTIMATE_RATIO))
  const measured = o.ctxTokens > 0 ? o.ctxTokens + scale(o.unmeasured) : 0
  const estimated = o.currentEstimate > 0 ? scale(o.currentEstimate) : scale(o.unmeasured)
  return Math.max(measured, estimated)
}

/** 一位助手当下的压缩策略。全是算出来的，没有任何一格存在库里 —— 换底座立刻生效 */
export interface CompactionProfile {
  model: string
  /** 公布过的窗口；null = 谁都没公布过（环不画百分比） */
  window: number | null
  windowSource: WindowSource | null
  /** 真正拿来算的分母：窗口，或者那个猜出来的兜底 */
  basis: number
  /** basis 是猜的吗 */
  guessed: boolean
  /** 上一轮真送进去多少 token 到了这个数就压 */
  trigger: number
  /** 触发点是被谁定的 —— 后台那一屏要能说出理由，不然一个数没法验 */
  triggerWhy: 'ratio' | 'headroom'
  /** 主回合的 max_output_tokens */
  maxOutput: number
  /** 模型公布的输出上限（null = 没查到，那就按我们自己的上限发） */
  modelMaxOutput: number | null
  /** 摘要那一发的 max_output_tokens */
  summaryMaxOutput: number
  /** 提示词里写的「全文不超过 N 个汉字」 */
  summaryChars: number
  /** 喂给摘要那一发的历史原文，总共给多少字 */
  dumpChars: number
  /** 单条历史最多截多少字（条数多时还会按 dumpChars 再缩） */
  perMessageChars: number
  keepRecent: number
}

/**
 * 算一位助手的压缩策略。
 *
 * @param model     这条会话的底座型号（空 = 站点默认）
 * @param liveWindow 上一轮真回包报的窗口（`agent_sessions.ctxWindow`）。有它优先用它 ——
 *                   服务这一发请求的是中转，它当场报的数比任何表都准。
 */
export function compactionProfile(
  model?: string | null,
  liveWindow?: number | null,
  groupName?: string | null,
): CompactionProfile {
  const id = (model || config.llm.model || '').trim()
  const resolved = id ? resolveWindow(id, groupName ?? undefined) : { window: null, source: null as WindowSource | null }
  // A session may retain an older/larger measurement; never exceed the current route/spec limit.
  const window = liveWindow && liveWindow > 0
    ? Math.min(liveWindow, resolved.window ?? liveWindow)
    : resolved.window
  const windowSource = liveWindow && liveWindow > 0 ? (resolved.source ?? 'relay') : resolved.source
  const guessed = !(window && window > 0)
  const basis = guessed ? agentContextWindowFallback() : window!

  /* 模型公布的输出上限压过我们自己的天花板。
     再按窗口收一道（不超过窗口的四分之一）：32K 窗口的模型要 16K 输出，
     等于一发就把半个窗口许给回答，触发点再怎么算都会跟它打架。 */
  const spec = id ? resolveMaxOutput(id).max : null
  const capBy = (ours: number) => {
    const limits = [ours, Math.floor(basis * 0.25)]
    if (spec && spec > 0) limits.push(spec)
    // Never exceed an explicitly configured or published provider limit.
    // A fixed 1,200-token floor made small (512/1,024) model overrides fail.
    return Math.max(1, Math.min(...limits))
  }
  const maxOutput = capBy(ourOutputCap())
  const summaryMaxOutput = capBy(ourCompactOutputCap())

  // 目标为有效窗口的 60%，小窗口若容纳不下回答及工具结果则提前压缩。
  /* 留给回答之后的工具结果也按窗口缩放。固定 8K 在 4K/8K 窗口上会变成
     负数，触发点反而被硬抬到 2K，压缩请求本身仍塞不进模型。 */
  const toolReserve = Math.min(8_000, Math.max(1, Math.floor(basis * 0.2)))
  const headroom = Math.max(1, basis - (maxOutput + toolReserve))
  const byRatio = Math.floor(basis * AGENT_COMPACT_RATIO)
  const trigger = Math.max(1, Math.min(byRatio, headroom))
  const triggerWhy: CompactionProfile['triggerWhy'] = headroom < byRatio ? 'headroom' : 'ratio'

  /*
   * 摘要能写多少字：把输出上限扣掉一段看不见的推理，再换算成字。
   * 扣多少 —— 豆包 2.1 Pro 实测能把 4K 全吃在推理上，所以留 6000；
   * 上限本来就小的模型按一半留，不然扣完不剩什么。
   * 上限 6000（2026-10-12 从 3000 放上来）：摘要改成逐镜写的交接记录之后，三十来镜的片子 3000 字装不下，
   * 装不下模型就会把镜头又并回一行 —— 那正是一次压缩丢剧本的形状。豆包 2.1 Pro 按上面的算法是 5882。
   */
  const think = Math.min(6_000, Math.floor(summaryMaxOutput * 0.5))
  /* 512/1024 输出上限的模型也要能完成摘要；固定 400 字会让小模型必然被截断。 */
  const summaryChars = Math.max(1, Math.min(6_000, Math.floor(Math.max(1, summaryMaxOutput - think) / TOKENS_PER_CHAR)))

  /*
   * 喂给摘要那一发的历史原文总量。它是**另一发请求的输入**，所以约束是窗口，不是触发点：
   * 装不下的话摘要直接报错，这次压缩白花钱，而且会被当成「模型压不动」冷却五分钟。
   * 大窗口模型这个预算远大于历史本身（256K 窗口 ≈ 13 万字），所以行为和以前一样；
   * 只有小窗口模型才会被它收紧。
   */
  const inputReserve = Math.min(4_000, Math.max(1, Math.floor(basis * 0.2)))
  const dumpTokens = Math.max(1, basis - summaryMaxOutput - inputReserve)
  const dumpChars = Math.floor(dumpTokens / TOKENS_PER_CHAR)
  /* 单条 1200 字是原来的值（够一条工具结果的头部）；小窗口按总预算摊薄，见 compactIfNeeded */
  const perMessageChars = Math.max(1, Math.min(1_200, dumpChars))

  return {
    model: id,
    window: window && window > 0 ? window : null,
    windowSource: window && window > 0 ? windowSource : null,
    basis,
    guessed,
    trigger,
    triggerWhy,
    maxOutput,
    modelMaxOutput: spec,
    summaryMaxOutput,
    summaryChars,
    dumpChars,
    perMessageChars,
    keepRecent: keepRecent(),
  }
}

/**
 * 上下文环的分母，也是触发自动压缩的 token 数。
 *
 * 环的比例是 `usedTokens / compressionThresholdTokens`，所以环不能拿模型理论窗口当分母：
 * 到压缩点时它就该归零。
 *
 * **2026-09-11 起要带型号。** 只传窗口算不出触发点了 —— 触发点还要看这个模型的输出上限
 * （见上面的窗口比例和余量保护）。调用方手上一定有型号：会话行里就是 `model` / `groupName`。
 */
export function agentCompressionThresholdTokens(
  ctxWindow: number,
  model?: string | null,
  groupName?: string | null,
): number {
  return compactionProfile(model, ctxWindow, groupName).trigger
}
