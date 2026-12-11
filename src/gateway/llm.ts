import {cacheDiagnostics} from './llm-cache-diagnostics.ts'
import { createHash, randomUUID } from 'node:crypto'
import { llmErrorMessage, permanentModelRejection, safeLlmDetail } from './llm-error-message.ts'
import { recordModelTest, savedModelTestFailures } from './model-test-status.ts'
import { config } from '../config.ts'
import { PUBLIC_MAX_OUTPUT, PUBLIC_WINDOWS } from './model-windows.ts'
// 大模型选 PopxTV 渠道时，路由、价目、模型清单都改问源站（src/source/），不碰自定义中转
import { channelOf } from '../credentials.ts'
import { CONNECTION_CODES, parseSourceError, redactSourceText, SOURCE_NOT_CONFIGURED, sourceErrorOf, SourceError } from '../source/errors.ts'
import { sourceLlm, sourcePricing } from '../source/client.ts'
import { resetSourceSnapshots } from '../source/snapshot.ts'
import { cachedSourceModels, matchSourceModel, resetSourceCatalog, resolveSourceModel, sourceDefaultModel, sourceIdentity, sourceModelCatalog } from '../source/catalog.ts'
import { connectionState, currentConnection, recordCheck, type ConnectionState } from '../source/config.ts'

/**
 * 文本 / 视觉模型中转（ai.popx.com）。逐帧拉片的「理解」那一半只经过这里。
 *
 * 和 `client.ts` 那个生成网关是两码事，别混：那边出图出片、按 `chargedPoints` 记账；
 * 这边只回文字，按 token 记账，账要我们自己算。
 *
 * 三件量出来的事，都在下面的代码里兑现了：
 *
 * 1. ~~`/v1/chat/completions` 是 404，这台中转只开了 `/v1/responses`。~~
 *    **2026-09-02 推翻。** 那条口好好的，而且是**有几个模型唯一能走的那条**：
 *    claude-opus-4-1 / claude-haiku-4-5 / glm-5 / deepseek-v3 在 `/responses` 上被拒
 *    （理由各不一样，表在「第二条线路」那一节）。所以两条口都走：
 *    默认仍是 `/responses`（拉片/剧本/分镜那条线一个字没动），
 *    被这条口**拒**了才改走 `/chat/completions` 并记住（见 `wireOf`）。
 *
 *    **2026-09-03 撕掉其中一半：grok-4.6 从来没被拒过。** 它那一发撞上的是
 *    「这会儿没渠道」，被我们的判据读成了「这扇门不对」，于是它被钉在 chat 那条口上，
 *    而 chat 那条口不吐 `reasoning` —— 现场、证据和改法都在 `endpointRefused` 上面那段。
 * 2. **固定开销约 7,145 token/请求**（中转自己往前面塞了一大段系统提示）。
 *    所以帧要**打包进一次请求**：20 帧分 20 次问是 14.3 万 token，一次问是 1.15 万，差 12 倍。
 * 3. **价格全从中转现取**，一个数都不写死 —— `/api/pricing` 给模型倍率和分组倍率，
 *    `/api/status` 给 quota 换算和充值单价。写死一份的下场是它调价那天我们照旧收旧价。
 */

export class LlmError extends Error {
  status: number
  /**
   * 中转回的原文（截断）。**只给判据和日志用，不往界面上送** ——
   * 界面那句人话在 llmFailure 里另写（用户 2026-08-14 拍的板）。
   * 有了它，「这一发是上游的锅还是我们请求写错了」才分得开（retryable 那段）。
   */
  detail: string
  /**
   * **这一发烧掉 token 了没有。**
   *
   * 分这一格是因为它直接决定扣不扣用户的点：网络层没发出去（status 0）、
   * 中转直接拒（4xx）都是没烧；模型跑完了回来我们解析失败，钱已经花了。
   * 口径跟 `run.ts` 对齐。
   */
  spent: boolean
  /** 这句可以原样给最终用户看；否则调用方应换成统一产品文案。 */
  userSafe: boolean
  /** Response interrupted or failed; no tool execution happens in this gateway. */
  interrupted = false

  /**
   * **这条错来自价目表那一层，不是中转那扇口回的。**
   *
   * 分出这一格是为了两件事，两件都是「别拿它去判别的层」：
   *
   * 1. `retryable`：后台切模型时 `/api/pricing` 会短暂缺这一行，随后自己回来 ——
   *    这是**该等**的那一种，`sendWithRetry` 里那句注释（「价目表也在重试圈内」）
   *    说的就是它。可它原来是靠 404 加 `message` 里「没有模型」几个字
   *    蹭 `routingTransition` 混进重试圈的；2026-08-31 把那道判据收窄成只读
   *    `detail`（那一改是对的，见 `routingTransition` 上面那段），
   *    而这条错的 `detail` 是空的，于是**跟着一起断了** ——
   *    价目表缺一行，整轮 Agent 当场结束。判据不该建在措辞上，所以现在明着标一格。
   *
   * 2. `endpointRefused`：那道判据第一行就是「404 一律算这条口拒了这个模型」，
   *    可这个 404 **压根没发到口上**。不挡住的话，价目表缺一行会让这个模型
   *    被 `noteWire` 记成「走 /chat/completions」整整 30 分钟，而它跟走哪条口无关。
   */
  pricingGap = false

  /**
   * **这一发烧掉的只有推理，正文和工具参数一个字都没出去。**
   *
   * 分这一格是因为 `spent` 一个人干了两份活，而这两份活在这里**结论相反**：
   *
   * | 问题 | 推理烧了、正文没出 |
   * |---|---|
   * | 扣不扣钱（`spent` 管的） | **烧了**，推理 token 照价算 |
   * | 能不能重发（`retryable` 管的） | **能**，重发不会重复任何东西 |
   *
   * 工具是 `converse` **返回之后**才执行的，所以这时候重发不存在「重复下单」 ——
   * 唯一的代价是再烧一份推理钱，而那一轮对用户来说本来就是纯亏（全额退了）。
   *
   * 2026-09-17 就是被这一格的缺席咬的。grok-4.6 的流是**先吐一大段推理摘要**，
   * `response.reasoning_summary_text.delta` 把 `gotOutput` 置 true →
   * `spent` true → `retryable` 第一行直接 false。于是**任何一发撞上坏渠道的 grok
   * 都是一次性死亡**：不重试、不换线路，用户拿到一句「连不上模型服务，等会儿再来」。
   *
   * 而当天的账本说这句话完全是假的：媞米成功了 104 发，**均 13.6 秒、最慢 44 秒，
   * 没有一发超过 60 秒**。也就是说线路好好的，撞上的是中转里少数几条卡死的渠道
   * （裸测复现过四次，每次都停在 ~125 秒被上游 524 掐断）。
   * 这种双峰分布正是重试最该救的场景 —— 换一发大概率 13.6 秒就回来了，
   * 而我们恰好在这里把重试关死了。
   */
  reasoningOnly = false

  /** 源站明确说了别重发的错（凭据、余额、权限、模型没开…）：直接抛出，不进重试圈 */
  final = false
  /** 源站明确未执行的限流 / 发布交接，必须按响应头退避。 */
  sourceRetryable = false
  /** 保留结构化分类供展示提示使用，不据此扩大或缩小请求权限。 */
  sourceCode = ''
  retryAfterMs = 0

  constructor(message: string, status: number, spent = false, detail = '', userSafe = false) {
    super(message)
    this.name = 'LlmError'
    this.status = status
    this.spent = spent
    this.detail = detail
    this.userSafe = userSafe
  }

  /**
   * 后台切模型/渠道时，中转会短暂回 400/403/404；常见正文是 model not found、
   * no access to model、无可用渠道。它们和真正写错请求同为 4xx，不能只看状态码。
   * 只认“模型/渠道 + 暂不可用”这组窄判据，401 密钥错误、普通参数 400 仍立即失败。
   */
  get routingTransition() {
    /*
     * **只看 `detail`，绝不能把 `message` 也拌进来。**
     * `message` 是 `llmFailure` 写的那句**我们自己的人话**，而 4xx 那句的原文是
     * 「模型服务的账户或线路这会儿不可用，重试也不会好转」——
     * 「模型」命中 subject、「不可用」命中 unavailable，于是**每一个 400 都被判成路由切换**。
     * 2026-08-31 的公网现场：doubao 一个确定性的 400（`MissingParameter`）被当成瞬时故障，
     * 退避重试 22 发、空转约 11 分钟，最后吐一句「线路切换后 10 分钟仍未恢复」。
     * 那句话写的是「重试也不会好转」，而**正是这句话造成了重试**。
     * `detail` 才是上游原文（`llmFailure` 里第二个参数），判据只该建在它上面。
     */
    const s = this.detail
    if (permanentModelRejection(this.status, s)) return false
    const subject = /model|channel|route|provider|deployment|模型|渠道|路由|供应商/i.test(s)
    const unavailable = /not[ _-]?found|does not exist|no access|not available|unavailable|no available|未找到|不存在|没有模型|无权|不可用|无可用|切换|更新中/i.test(s)
    return !this.spent && subject && unavailable && [400, 403, 404].includes(this.status)
  }

  /**
   * 5xx、网络错误、429 和后台路由切换可以退避重试；其他 4xx 是确定性错误。
   *
   * **429 在这里重试，是 2026-08-19 用户改的口 —— 这一条推翻了他前面拍过的两次板。**
   * 前两次（都在 2026-08-14）他选的是「不重试，保持现状」，第二次还是在知道
   * 「429 一分钱不花、中转断续可用约 17%」之后仍然选不改。所以这不是自作主张，
   * 也不是把旧决定当没发生 —— 是同一个人拿着新现场重新拍的第三次。**别再改回去。**
   *
   * 改口的现场：2026-08-19 的真会话里「一条 15 字消息立刻失败、原句几秒后重发成功」。
   * 用户看见的是一条与事实无关的兜底文案，而他手动重发就通了 ——
   * 也就是说那次失败纯粹是「我们不肯等」，代价却由他来付。
   *
   * 429 没有 usage、`spent=false`，所以退避等待不会重复烧 token；和网络/5xx 一样只在
   * 默认在正文/工具输出后由 `spent` 阻止重发；Agent 的未执行步骤恢复由调用方显式启用。
   *
   * 另外「换个模型绕开拥塞」这条路也是堵的：这把钥匙 `GET /v1/models` 只回
   * `gpt-5.6-sol` 一个，试 `gpt-5.6` / `gpt-5.5` 都是 403「This token has no access to model」。
   */
  get retryable() {
    if (this.final) return false
    // 只烧了推理、正文没出：重发没有副作用，只有钱。见 reasoningOnly 上面那段。
    if (this.spent && !this.reasoningOnly) return false
    // 价目表缺行：等它回来（见 pricingGap）。不看措辞，也不蹭 routingTransition。
    if (this.pricingGap) return true
    // 请求本身写错时，重发同一份 JSON 只会重复失败，并把用户留在长退避里。
    // 429/网络错误先单独放行，避免上游忙的正文里偶然出现 validation 一词时被误判。
    if (this.status === 429 || this.status === 0) return true
    if (deterministicRequestError(this.status, this.detail)) return false
    // 额度 / 余额类错误借了 5xx 的壳，等十分钟也不会恢复；官方口径也是先处理额度再发。
    if (/usage limit|insufficient_quota|credit_balance|spend_limit|quota/i.test(this.detail)) return false
    return this.routingTransition || this.status >= 500
  }
}

/**
 * 「没答完」有两种，差别很大，报错里必须分开。
 *
 * · **半截**：正文出了一部分才顶到额度 —— 加额度或让它少说点就好。
 * · **一个字都没出**：额度**全被它自己的推理吃光了**。这种加额度多半也没用
 *   （2026-09-17 实测 doubao 看图：1500 额度烧满、正文 0 字；放到 6000 才出话，
 *   但要 126 秒。同一发把 `effort` 降到 `minimal` 是 43 秒、1271 字）。
 *
 * 为什么非得分：原来两种都报「模型没答完（length）」。`length` 是上游的词，
 * 谁也看不出该动什么；而这条错会被莎莎当成工具报错念给用户听，
 * 用户看到的就是一句不知道该找谁的话。这和本轮另一处同源 ——
 * `parseItemArray` 的报错只回开头 120 字，于是她连猜四次都猜错方向。
 * **报错要指得准，指到该动的那一处。**
 */
function incompleteDetail(raw: { incomplete_details?: { reason?: string } }, text: string): string {
  const why = raw.incomplete_details?.reason ?? '未说明'
  return text.trim()
    ? `模型答到一半就顶到输出额度了（${why}），半截的不作数`
    : `模型把输出额度全用来思考了，正文一个字都没出（${why}）——`
      + '加额度不一定管用，该把这一发的思考强度降到 minimal'
}

/**
 * 判断一次请求是否因为请求体/schema 本身无效而失败。
 *
 * 中转偶尔把 schema 校验包在 500/503 外壳里；只看 HTTP 状态会让这类
 * 确定性错误进入十分钟重试圈。判据刻意只认明确的协议/参数短语，避免把
 * 真正的过载、限流和渠道故障（同样可能带 validation 的日志片段）吞掉。
 */
export function deterministicRequestError(status: number, detail: string): boolean {
  if (status === 429 || status === 0) return false
  const s = String(detail ?? '').replace(/\s+/g, ' ')
  if (!s) return false
  // Error codes use underscores while human messages use spaces; normalize
  // separators so both `invalid_request_error` and `invalid request` match.
  // Relay error codes are not consistent about separators (`MissingParameter`,
  // `invalid_schema`, and human-readable `Invalid schema` all occur). Split
  // camel-case before normalizing punctuation so every deterministic form is
  // caught by the same rule.
  const n = s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
  const explicit = /\b(?:invalid (?:request|parameter|schema)(?: error| validation)?|malformed (?:json|request)|schema (?:validation|error|is invalid)|invalid schema|additional\s*properties|missing (?:required|parameter|property)|required (?:parameter|property|field)\b.*(?:missing|required)|unsupported (?:parameter|mode)|unknown parameter|validation error|context (?:length|window)|maximum context|prompt too long|too many tokens|input too long|request too large)\b/i
  if (/server is overloaded|overload|rate limit|too many requests|temporar(?:y|ily)|upstream/i.test(n)) {
    // Explicit request errors still win below; transient words alone must not.
    if (!explicit.test(n)) return false
  }
  return explicit.test(n)
}

/**
 * 一条线路。`baseUrl` 带 /v1，`origin` 是站点根（价目表挂在根上）。
 * `viaSource`：走 PopxTV 渠道（官方源站 + skey），钱由源站扣，本地不记第二份。
 */
export interface LlmRoute { groupName: string; apiKey: string; cacheKey: string; baseUrl: string; origin: string; viaSource: boolean }

/** 画布助手能真正路由到的分组。只返回名字，密钥永远留在服务端。PopxTV 渠道没有分组概念，只认默认那一个 */
export function agentRouteGroups(): string[] {
  if (channelOf('llm') === 'popxtv') return [config.llm.agentGroup]
  return Object.keys(config.llm.agentGroupKeys)
}

function finalError(message: string, status: number): LlmError {
  const e = new LlmError(message, status, false, '', true)
  e.final = true
  return e
}

/**
 * **不传分组 = 跟着画布 Agent 默认那条线走**（`config.llm.agentGroup`，即 `LLM_AGENT_GROUP`）。
 *
 * 原来这里是「名字取 `priceGroup`（高可用）、令牌取 `config.llm.apiKey`」的刻意错位。
 * 2026-09-16 用中转自己的报错把那把令牌的真实分组量出来了 ——
 * 拿一个只挂在 `default` 分组的模型去打，中转回的是
 * 「分组 **auto** 下模型 DeepSeek-V4-Flash 的可用渠道不存在」，
 * 同一发用 `LLM_HIGH_API_KEY` 回的是「under group **高可用**」。
 * 也就是说 `LLM_API_KEY` 真的绑在 `auto` 上（`config.ts` 是对的）。
 * 那个错位于是不是「多赚不会亏」，而是**按 0.15 记一笔 1.0 的账** ——
 * 拉片 / 剧本 / 提示词扩写这些不扣用户生成点数、只记 `llmSpend` 的路，
 * 自己的成本账被少记了 6.7 倍。
 *
 * 换成同一个名字取令牌之后：名字、令牌、倍率三样出自 `agentGroupKeys` 同一条，
 * 对不齐的可能性从代码里消失；顺带这条路也能换线路了
 * （之前不让换的唯一理由就是那个错位）。
 */
function routeFor(groupName?: string): LlmRoute {
  const name = groupName || config.llm.agentGroup
  /*
   * PopxTV 渠道：一律发往后台配的那个源站，分组名只留着做缓存分桶。
   * 没连 / 已被源站判失效就当场报错，**不回退到自定义中转**（那会花另一份钱）。
   */
  if (channelOf('llm') === 'popxtv') {
    const conn = currentConnection()
    if (!conn) throw finalError(SOURCE_NOT_CONFIGURED.message, 503)
    const st = connectionState()
    if (st && CONNECTION_CODES.has(st)) throw finalError(sourceErrorOf(st, 502).message, 502)
    return { groupName: name, apiKey: conn.skey, cacheKey: `popxtv\u0000${name}`, baseUrl: `${conn.baseUrl}/v1`, origin: conn.baseUrl, viaSource: true }
  }
  const apiKey = config.llm.agentGroupKeys[name]
  if (!apiKey) {
    throw new LlmError(`中转分组「${name}」没有配置服务端令牌，不能发请求`, 503, false, '', true)
  }
  const baseUrl = config.llm.baseUrl.replace(/\/+$/, '')
  return { groupName: name, apiKey, cacheKey: name, baseUrl, origin: new URL(baseUrl).origin, viaSource: false }
}

/** 源站这几种错可以退避重发（源站明说请求没执行，或是忙）；其余一律不重发 */
const SOURCE_RETRYABLE = new Set(['rate_limited', 'too_many_concurrent_requests', 'too_many_concurrent_jobs', 'release_draining'])

/**
 * 源站的错误回包 → LlmError。message 用 source/errors.ts 写好的人话 + 请求编号；
 * 401 三种顺手把本地连接标成失效，之后的请求不再打源站，直到管理员重新校验或替换。
 */
function sourceFailure(res: Response, text: string): LlmError {
  let body: unknown = null
  try { body = JSON.parse(text) } catch { /* 不是 JSON 就按状态码判 */ }
  const se = parseSourceError(res.status, body, res.headers.get('x-request-id') ?? '', res.headers.get('retry-after'))
  return sourceLlmError(se)
}

function sourceLlmError(se: SourceError): LlmError {
  if (CONNECTION_CODES.has(se.code)) recordCheck(se.code as ConnectionState, se.message + (se.requestId ? `（${se.requestId}）` : ''))
  console.error(`[llm] 源站 ${se.status} ${se.code} ${se.requestId}`)
  const message = se.code === 'provider_unavailable'
    ? `助手大模型请求失败（HTTP ${se.status || 502}，${se.code}）：源站暂不可用，当前助手操作已暂停。此错误不能证明视频模型故障或视频任务已提交；请保留原请求核对，不要自动重发。`
    : se.message
  const e = new LlmError(message + (se.requestId ? `（请求编号 ${se.requestId}）` : ''), se.status || 502, false, '', true)
  e.final = !SOURCE_RETRYABLE.has(se.code)
  e.sourceRetryable = !e.final
  e.sourceCode = se.code
  e.retryAfterMs = (se.retryAfter ?? (se.code === 'release_draining' ? 15 : 0)) * 1000
  return e
}

/** 仅供服务端能力探针复用真实路由；调用方不得把 apiKey 序列化到响应。 */
export function agentRoute(groupName: string): LlmRoute {
  return routeFor(groupName)
}

/** 失败标签只供界面提示；读取和记录都不会调用模型或限制选择。 */
const testModelId = (model: string, viaSource: boolean) => viaSource ? matchSourceModel(cachedSourceModels(), model) ?? model : model
function modelTestRoute(groupName?: string): LlmRoute | null {
  if (channelOf('llm') !== 'popxtv') return routeFor(groupName)
  const conn = currentConnection()
  if (!conn) return null
  const name = groupName || config.llm.agentGroup
  // Key 已失效时仍可读取同一凭据的提示；不发请求、不恢复连接状态。
  return { groupName: name, apiKey: conn.skey, cacheKey: '', baseUrl: `${conn.baseUrl}/v1`, origin: conn.baseUrl, viaSource: true }
}
export function modelTestFailures(model: string, groupName?: string) {
  try { const route = modelTestRoute(groupName);return route ? savedModelTestFailures(route, testModelId(model, route.viaSource)) : [] } catch { return [] }
}
export function modelTestFailure(model: string, groupName?: string, wire?: Wire) {
  return modelTestFailures(model, groupName).find(f => f.wire === (wire || wireOf(model, groupName))) ?? null
}
export function noteModelTestResult(model: string, groupName: string, wire: Wire, ok: boolean): void {
  try { const route = modelTestRoute(groupName);if (route) recordModelTest(route, testModelId(model, route.viaSource), wire, ok) } catch { /* 提示不能阻断已完成的测试。 */ }
}

/**
 * 中转报错 → 一条**能直接甩到界面上**的 LlmError。
 *
 * 中转的错误正文长这样：
 * `{"error":{"message":"We are currently under high demand...","type":"server_error",
 * "param":"","code":"server_is_overloaded"}}`。原样贴到 Agent 抽屉里有两个后果：
 * 用户看不懂，以及顺带把我们接的是谁、正出什么毛病一起抖了出去。
 *
 * 所以原话**在这儿就地记进服务端日志**（唯一一处，谁 catch 都影响不到它），
 * 抛出去的 `message` 只留一句人话。界面上只回答两件事：跑没跑成、要不要再试 ——
 * 别的一个字都不多说（用户 2026-08-14 拍的板）。
 *
 * `quiet` 是给「用户自己按了停止」留的：fetch 也从这条路抛 AbortError，
 * 那不是故障，不该在日志里留一行红的。
 */
function llmFailure(
  status: number,
  detail: string,
  opt: { quiet?: boolean; spent?: boolean; say?: string; reasoningOnly?: boolean; interrupted?: boolean; requestId?: string } = {},
): LlmError {
  detail = redactSourceText(detail)
  if (channelOf('llm') === 'custom') for (const key of Object.values(config.llm.agentGroupKeys)) if (key) detail = detail.split(key).join('[Key 已隐藏]')
  if (!opt.quiet) console.error(`[llm] ${status || '网络层'}：${detail}${opt.requestId ? `（请求编号 ${opt.requestId}）` : ''}`)
  const say = opt.say ?? (permanentModelRejection(status, detail) ? llmErrorMessage(status, detail, opt.requestId) : (
    status === 429
      ? '我现在忙不过来，等会儿再来'
      // 5xx 不是忙 —— 见上面那段。措辞里带上「不是忙」，因为「忙不过来」会把人引向「等等就好」
      : status >= 500
        ? '模型服务这会儿不通（不是忙），等会儿再试 —— 一直这样就得所有者去查线路'
        : status === 0
          ? '连不上模型服务，等会儿再来'
          // 400 是我们请求写错了、401/403 是密钥、402 是中转余额 —— 没有一样是用户能动的，
          // 所以这一句不哄他「再试试」（再试一百次也是这个结果），只说清楚该去哪儿找原因。
          // 更不能让他以为是自己话说得不对：2026-08-19 他就照一句「换个说法再试试」
          // 白改了一次提示词，而根因在线路上（见 collectResponse 里那段）。
          : '模型服务的账户或线路这会儿不可用，重试也不会好转 —— 这不是你说法的问题。'
            + '当前进度已经保留，请联系所有者检查。'
  ))
  const err = new LlmError(say, status, opt.spent, detail, true)
  err.reasoningOnly = opt.reasoningOnly === true
  err.interrupted = opt.interrupted === true
  return err
}

/**
 * 这一次断流，是**我们自己**掐的表，还是上游/网络断的？
 *
 * 分开是因为两件事在日志和界面上都长得一模一样，而处置完全相反：
 * 上游断了该查线路；我们自己掐的表只说明这个模型比 `LLM_ATTEMPT_TIMEOUT_MS` 慢，
 * 线路好好的。2026-09-17 之前两者共用「连不上模型服务，等会儿再来」这一句，
 * 用户看见的是一句**与事实相反**的话 —— 他以为 Grok 断联了，
 * 实际是模型正在思考、被我们中途放弃（现场见 `LLM_ATTEMPT_TIMEOUT_MS` 上面那段）。
 *
 * 判据只认 `boundedSignal` 那颗定时器自己造的 `DOMException`，
 * 不看措辞、也不认别处飘来的 TimeoutError：用户按停止走的是 parent 的 reason，
 * 不该落进这一支。
 */
function ourDeadline(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === 'TimeoutError' && cause.message === ATTEMPT_DEADLINE_REASON
}

const attemptTimeoutDetail = () => `模型未完成，触发本地等待上限（单发或无有效输出 ${Math.round(LLM_ATTEMPT_TIMEOUT_MS / 1000)} 秒，且受总等待上限约束）`

/** 只回答两件事：不是断网、怎么接着跑。 */
const ATTEMPT_TIMEOUT_SAY = '模型这轮太慢，进度已存，发「继续」'

/** `boundedSignal` 掐表时写进 abort reason 的暗号，`ourDeadline` 靠它认人。别改措辞。 */
const ATTEMPT_DEADLINE_REASON = 'LLM wait deadline reached'

// ---------------------------------------------------------------- 价目表

/**
 * 一次算账要用的全部倍率，全部来自中转自己。
 *
 * `quota` 是它内部的记账单位，换算成钱是 `quota / quotaPerUnit × yuanPerUnit`：
 * 实测 `quotaPerUnit = 500000`、`yuanPerUnit = 7.3`（充 ¥7.3 得 50 万 quota）。
 */
export interface LlmPricing {
  model: string
  /** 模型倍率。gpt-5.6-sol 是 2.5 —— 对应价格页的「输入 36/1M」（2.5 × 1e6 / 69444 = 36） */
  modelRatio: number
  /** 输出比输入贵几倍。gpt-5.6-sol 是 6（216 / 36） */
  completionRatio: number
  /** 命中缓存的输入按几折算。0.1 */
  cacheRatio: number
  /** 写缓存的输入按几倍算。1.25 */
  createCacheRatio: number
  /**
   * **按表达式计费的型号**：价目表那一行的 `billing_expr`（`billing_mode: "tiered_expr"`），没有就是 null。
   * 有它的时候上面四个倍率**不作数**（`model_ratio` 是中转的默认值 37.5，见 `billingExpr` 那段），
   * 算钱一律走表达式。2026-10-09 查出来的，前因见 `costYuan`。
   */
  billingExpr: string | null
  /** **按哪个分组的价算**。和实际发请求用的分组是同一个（见 routeFor）；走 auto 的是中转真正收钱的那个分组的倍率 */
  groupRatio: number
  groupName: string
  /** 中转真正按哪个分组收的钱。不走 auto 就等于 groupName；走 auto 见 pricing() 里 auto_groups 那段 */
  billedGroup?: string
  quotaPerUnit: number
  yuanPerUnit: number
  /**
   * 上下文窗口（token）。**先问中转，中转答不上来再查那份厂商规格表**（见 `knownWindow`）。
   * gpt-5.6-sol 那行的 tags 是 `"Reasoning,Tools,Files,Vision,372K"`，最后那个 `372K` 就是它。
   *
   * 两条来源都是**事实**，只是发布者不同：一个是中转标的，一个是厂商公布的规格。
   * 两条都没有才是 `null` —— 那时候上下文余量那颗环**不画**（宁可不画，不编一个数）。
   */
  contextWindow: number | null
  /** 走 PopxTV 渠道：钱由源站从签发 skey 的账号扣，本地一律记 0（costYuan 回 0），不再扣第二份 */
  viaSource?: boolean
  /** 源站报的客户价，点 / 百万 token。只当估算展示，实扣以源站为准 */
  sourcePoints?: { input: number; cached: number; output: number }
  /** false = provider does not publish a usable currency quote, never a free call. */
  costKnown?: boolean
  fetchedAt: number
}

/** 从价目表的 tags 里挑出 `372K` / `128k` / `1M` 这种上下文标，换算成 token 数 */
export function windowFromTags(tags: unknown): number | null {
  const m = /(^|,)\s*(\d+(?:\.\d+)?)\s*([KkMm])\s*(?=,|$)/.exec(String(tags ?? ''))
  if (!m) return null
  const n = Number(m[2])
  if (!(n > 0)) return null
  return Math.round(n * (m[3].toLowerCase() === 'm' ? 1_000_000 : 1_000))
}

/**
 * 中转不报窗口时，按**模型名精确匹配**查这份厂商公布的规格表。
 *
 * 为什么要有这份表（2026-08-26）：中转价目表 391 行里只有 158 行有 `tags`，
 * **`doubao` 那八行一行都没有**（当天实拉的）；`/v1/models` 也只回 id/owned_by，
 * 没有任何长度字段。于是莎莎（`doubao-seed-2.1-pro`）那颗上下文环
 * 一直画不出来，退成了绝对数「62.8k」。
 *
 * **这不是把 `agentContextWindowFallback` 那个猜测搬到环上来。** 三档要分清：
 *
 * | 来源 | 是什么 | 喂环吗 |
 * |---|---|:--:|
 * | 中转 `tags` 里的 `372K` | 中转声明的事实 | ✅ |
 * | **这张表** | 厂商公布的规格，按型号精确抄 | ✅ |
 * | `model-windows.ts`（生成的） | 公开规格表，`scripts/pull-windows.ts` 抓的 | ✅ |
 * | `LLM_CONTEXT_WINDOW_FALLBACK`（128K 下限） | **猜的**，用来兜底压缩 | ❌ 只喂压缩 |
 *
 * 2026-09-18：在用模型已补官网核验的窗口和出处，其余型号继续查公开规格表。
 * 查表的全部顺序见下面的 `resolveWindow`。
 *
 * 环画的是百分比，百分比是个断言 —— 断言得站在一个**公布过的数**上，
 * 而不是站在「当下能跑的模型里的下限档」这种保守估计上。这条界线别抹平。
 *
 * 抄的时候只抄「上下文窗口 / max input」那一栏，**不要抄 max output**
 * （豆包 2.1 两栏都写 256K，看着一样，但换个模型就分家了）。
 *
 * 中转限制更小则按中转；官网已核验的模型不因中转报得更大而越过官方容量。
 * 部署环境也能用 `LLM_MODEL_WINDOWS` 覆盖或补新型号（`config.ts` 那一格），
 * 不必改代码 —— 和「模型/价格一律问网关」是同一条规矩的延伸：
 * 这张表是种子，不是判决。
 *
 * 出处（2026-08-26 查的火山引擎公布规格）：
 * · `doubao-seed-2.1-pro` / `doubao-seed-2.1-turbo` 及其 `-260628` 日期版：**256K**
 *   （两款「统一提供 256k 上下文窗口」，max input / max output / max CoT 均 256K）
 * · `doubao-seed-2.0-*` 没查到公布数，**故意不填** —— 编一个比留空坏。
 */
export function knownWindow(model: string, groupName?: string): number | null {
  return resolveWindow(model, groupName).window
}

/** 窗口这个数是**哪儿来的**。界面上要能说出处，不然一个百分比没法验 */
export type WindowSource = 'relay' | 'env' | 'spec' | 'gear' | 'public'

/**
 * 一个模型的上下文窗口是多少，以及这个数**是谁说的**。
 *
 * 2026-09-02 重写。原来只有「精确匹配一张手抄表」，于是 112 个新代模型里
 * **58 个查不到** —— 换个底座就掉进那一半，环退成绝对数、压缩退到 128K 兜底
 * （grok-4.6 公开规格 500K，却在 76.8k 就被压一次）。
 *
 * 五档，全都是**有人公布过的数**，一档都不是猜的：
 *
 * | 档 | 是谁说的 | 例子 |
 * |---|---|---|
 * | `relay` | 中转价目表这一行的 `tags` | `"…,Vision,372K"` |
 * | `env`   | 部署环境的 `LLM_MODEL_WINDOWS` | 换了型号不必改代码 |
 * | `spec`  | 代码里那张手抄的厂商规格表 | 豆包整族中转一行都没标 |
 * | `gear`  | **同一个模型**在中转的另一种挂法或另一档 | `gpt-5.6-sol-openai-compact` ← `gpt-5.6-sol` |
 * | `public`| 生成的公开规格表（`model-windows.ts`） | `grok-4.6` → 500000 |
 *
 * 排这个序的理由：**服务这一发请求的是中转**。中转说 gpt-5.6-sol 是 372K，
 * 那 openrouter 写 1050000 也没用 —— 按大的那个压，会压得太晚、请求超上限直接失败。
 * 所以较小的中转限制优先；已有官网核验容量时，两者取小值。第三方表垫底。
 *
 * **同族邻代不猜**（`grok-4.6` ← `grok-4.5`）：当天试过，看着能覆盖 18 个，
 * 可 qwen 那一族的邻代标了 13 个互不相同的值，猜中和猜错从代码里分不开。
 * 公开规格表把 grok-4.6 直接给出来了，就更没有猜的理由。
 */
export function resolveWindow(model: string, groupName?: string): { window: number | null; source: WindowSource | null } {
  const raw = model.trim().toLowerCase()
  const official = MODEL_WINDOWS[raw] ?? MODEL_WINDOWS[normModel(raw)]
  const relay = tagWindows.get(tagWindowKey(normModel(raw), groupName))
  if (relay) return official && official < relay ? { window: official, source: 'spec' } : { window: relay, source: 'relay' }
  if (config.llm.modelWindows[raw]) return { window: config.llm.modelWindows[raw], source: 'env' }
  if (official) return { window: official, source: 'spec' }

  /* 逐层剥「档位后缀 / 日期版」，每剥一层就把四张表重查一遍。
     剥出来的是**同一个模型**，不是同族的另一个模型 —— 这条界线是这段代码的全部意义 */
  let k = normModel(raw)
  for (let i = 0; i < 4; i++) {
    const next = stripGear(k)
    if (next === k) break
    k = next
    const t = tagWindows.get(tagWindowKey(k, groupName)) ?? config.llm.modelWindows[k] ?? MODEL_WINDOWS[k]
    if (t) return { window: t, source: 'gear' }
  }
  for (const key of [normModel(raw), k]) {
    if (PUBLIC_WINDOWS[key]) return { window: PUBLIC_WINDOWS[key], source: 'public' }
  }
  return { window: null, source: null }
}

/**
 * 一个模型**一发最多吐多少 token**，以及这个数是谁说的。拿不到就是 null。
 *
 * 和窗口分开两个函数、不合成一个「模型规格」，是因为两栏的**来源不一样**：
 * 中转的 `tags` 里只有窗口那一个数（`"…,Vision,372K"`），输出上限它一个字都不标。
 * 所以这儿没有 `relay`，按配置、官网规格、同型号别名和公开表查找：
 *
 * | 档 | 是谁说的 |
 * |---|---|
 * | `env`    | 部署环境的 `LLM_MODEL_MAX_OUTPUT`（写法同 `LLM_MODEL_WINDOWS`） |
 * | `spec`   | 精确型号的官方文档核验值（`MODEL_MAX_OUTPUT`） |
 * | `gear`   | **同一个模型**的另一种挂法／日期版，剥掉后缀再查一遍 |
 * | `public` | 生成的公开规格表（`model-windows.ts` 的 `PUBLIC_MAX_OUTPUT`） |
 *
 * **为什么非得有它**（2026-09-11）：压缩摘要那一发固定要 16000 输出 token，
 * 而公开规格里 438 个模型有 33 个的上限不到 8192、9 个不到 4096。
 * 后台把某位助手换到那一档上，摘要每次都在半截被 `length` 截断 →
 * `compactIfNeeded` 当失败、冷却五分钟 → 这条会话**再没压缩成功过**。
 * 这个故障的症状（「刚压完又压、刷新还是满的」）和模型强弱无关，光看日志也归不了因。
 *
 * 查不到就回 null，**不猜**：调用方那边的兜底是「按我们自己的上限发」，
 * 也就是今天的行为 —— 拿不到规格不该比今天更差，也不该编一个数。
 */
export function resolveMaxOutput(model: string): { max: number | null; source: 'env' | 'spec' | 'gear' | 'public' | null } {
  const raw = model.trim().toLowerCase()
  if (config.llm.modelMaxOutput[raw]) return { max: config.llm.modelMaxOutput[raw], source: 'env' }
  const k0 = normModel(raw)
  if (config.llm.modelMaxOutput[k0]) return { max: config.llm.modelMaxOutput[k0], source: 'env' }
  if (MODEL_MAX_OUTPUT[k0]) return { max: MODEL_MAX_OUTPUT[k0], source: 'spec' }
  if (PUBLIC_MAX_OUTPUT[k0]) return { max: PUBLIC_MAX_OUTPUT[k0], source: 'public' }

  /* 逐层剥「档位后缀 / 日期版」再查 —— 和 resolveWindow 同一条路，剥出来的是同一个模型 */
  let k = k0
  for (let i = 0; i < 4; i++) {
    const next = stripGear(k)
    if (next === k) break
    k = next
    const t = config.llm.modelMaxOutput[k] ?? MODEL_MAX_OUTPUT[k] ?? PUBLIC_MAX_OUTPUT[k]
    if (t) return { max: t, source: 'gear' }
  }
  return { max: null, source: null }
}

/**
 * 名字洗成查表用的键：小写、去厂商前缀、`.` `_` 换成 `-`、去 `-latest`。
 * **和 `scripts/pull-windows.ts` 里那个 norm 必须一模一样**，改一个就得改另一个。
 */
const normModel = (id: string) =>
  id.trim().toLowerCase().split('/').pop()!.replace(/[._]/g, '-').replace(/-latest$/, '')

/** 同一个模型的档位后缀和日期版。剥一层，剥不动就原样还回去 */
function stripGear(k: string): string {
  const s = k
    .replace(/-(thinking|think|high|medium|low|extra-low|tiered|fast|preview|highspeed|non-reasoning|reasoning|openai-compact|compact|vision-exp)$/, '')
    .replace(/-(20)?\d{2}-?\d{2}-?\d{2}$/, '')
    .replace(/-\d{4}$/, '')
  return s || k
}

/**
 * 中转价目表里标过窗口的行，按规范化名字存一份。
 * `pricing()` 和 `relayModels()` 都要整份表，顺手灌进来 —— 不额外发请求。
 */
/*
 * The same model can be mounted in more than one relay group with different
 * context limits. Keep the relay declaration scoped to the credential/group
 * that supplied it; a global model-only cache lets a later admin/model lookup
 * silently overwrite another persona's compaction window.
 */
const tagWindows = new Map<string, number>()
const tagWindowKey = (model: string, groupName?: string): string =>
  `${groupName || config.llm.agentGroup}\u0000${model}`

function noteTagWindows(rows: { model_name?: unknown; tags?: unknown }[], groupName?: string): void {
  for (const r of rows) {
    const id = String(r.model_name ?? '')
    const w = windowFromTags(r.tags)
    if (id && w) tagWindows.set(tagWindowKey(normModel(id), groupName), w)
  }
}

/** 键一律小写。值是 token 数，别写 `256 * 1024` —— 厂商写的 256K 是十进制的 256000 口径 */
const MODEL_WINDOWS: Record<string, number> = {
  // Official pages verified 2026-09-18; 60% is our policy, not a provider recommendation.
  // https://developers.openai.com/api/docs/models/gpt-6-astra
  'gpt-6-astra': 1_050_000,
  // https://docs.x.ai/developers/models/grok-4.6
  'grok-4-6': 500_000,
  // 2026-10-08 媞米 / 蒂塔的底座查不到窗口，环退成「16.5k」。公开表（model-windows.ts）抓于 09-12，那时还没这两个；
  // 整份重抓会顺带改动 48 个别的模型的数，所以只手抄这两条。
  // https://docs.x.ai/developers/models/grok-4.7
  'grok-4-7': 500_000,
  // https://developers.openai.com/api/docs/models/gpt-6.1-sol
  'gpt-6-1-sol': 1_050_000,
  // 2026-10-14 佩姬的底座：中转那一行不标 tags，公开表抓于 09-12、它 09-22 才上，查不到就退回兜底窗口、七万多就压缩。
  // 同上只手抄这一条：openrouter.ai/api/v1/models 里 anthropic/claude-opus-5.5 当天读到 context_length 1000000 / max_completion_tokens 128000
  'claude-opus-5-5': 1_000_000,
  // https://www.volcengine.com/docs/82379/1330310 (doubao-seed-2-1-pro-260628 row)
  'doubao-seed-2.1-pro': 256_000,
  'doubao-seed-2-1-pro': 256_000,
  'doubao-seed-2-1-pro-260628': 256_000,
  'doubao-seed-2.1-turbo': 256_000,
  'doubao-seed-2-1-turbo-260628': 256_000,
}

/** Official output limits from the corresponding model pages above. */
const MODEL_MAX_OUTPUT: Record<string, number> = {
  'gpt-6-astra': 128_000,
  'gpt-6-1-sol': 128_000,
  'claude-opus-5-5': 128_000,
  'doubao-seed-2-1-pro': 256_000,
  'doubao-seed-2-1-pro-260628': 256_000,
}

/**
 * 回包里的正文在哪儿。**先看 output_text，没有就自己从 output[].content[].text 捞。**
 *
 * 2026-08-15 踩到的：这台中转的回包**根本没有 output_text 这个顶层字段**
 * （那是 OpenAI 官方 SDK 自己合成的，HTTP 原文里没有），正文躺在
 * output: [reasoning[], message[output_text]] 的第二项里。
 *
 * 两个调用点都中招过，而且**症状完全不一样**，所以抽成一个函数别再各写一份：
 * · respond()  → 抛「模型回了空内容」，**逐帧拉片整条路是死的**
 * · converse() → 抛「模型这一轮既没说话也没调工具」，**Agent 每次任务最后那句结论全丢**
 *   （工具轮不受影响，因为那条走的是 output 里的 function_call —— 所以坏得很隐蔽：
 *    看着它在干活，一到要说话就报错）
 */
export function textOf(raw: {
  output_text?: string
  output?: { content?: { text?: string }[] }[] | Record<string, unknown>[]
}): string {
  if (raw.output_text) return raw.output_text
  const out = (raw.output ?? []) as { content?: { text?: string }[] }[]
  return out.flatMap((o) => (o.content ?? []).map((c) => c.text)).filter(Boolean).join('')
}

/** 按模型名缓存 —— 即使将来显式换模型，倍率和窗口也不能串用 */
/**
 * 中转报的各分组倍率（`/api/pricing` 的 `group_ratio`）。**换线路时按它挑便宜的那头。**
 *
 * 由 `pricing()` 顺手灌进来 —— 那一发本来就要这张表算 groupRatio，不额外打一次上游。
 * 空着也不影响正确性：`failoverGroups` 认不出倍率的排最后，按配置顺序来。
 */
const groupRatios = new Map<string, number>()

const pricingCache = new Map<string, LlmPricing>()
/* 不传分组的调用也落在默认分组那一桶里（见 routeFor），别再单开一个 __default__ 桶 —— 同一条线路的结论要能互相用上 */
const routeIdentity = () => {
  if (channelOf('llm') === 'custom') return 'custom:' + config.llm.baseUrl
  try { return 'source:' + sourceIdentity() } catch { return 'source:blocked' }
}
const priceKey = (model: string, groupName?: string) => `${routeIdentity()}\u0000${groupName || config.llm.agentGroup}\u0000${model}`

/**
 * 已经取回来的那份价目里，这个模型的上下文窗口是多少 token。**同步读缓存，不发请求。**
 *
 * 给会话接口用（那颗上下文余量环）：没取过价目就回 null，环就不画。
 * 不在这儿顺手 await 一次 pricing() —— 会话接口是每次开抽屉都调的，
 * 不能让它挂在一个外部 HTTP 上；而跑过一轮对话就一定取过价目（converse 里必取）。
 */
export const cachedContextWindow = (model?: string, groupName?: string): number | null => {
  const m = model ?? config.llm.model
  // 缓存里没有不等于不知道：厂商规格表是同步的、不发请求，进程刚起来也答得上来。
  // （原来这儿只读缓存，于是重启之后到跑完第一轮对话之前，抽屉里那颗环一直是缺的）
  return pricingCache.get(priceKey(m, groupName))?.contextWindow ?? knownWindow(m, groupName)
}

/**
 * 已经取回来的那份价目本身。**同步读缓存，不发请求**，理由同 cachedContextWindow。
 *
 * 给「悬停助手看这条线什么价」用。取不到就回 null —— 那一格干脆不画，
 * 不拿厂商规格表或者别的分组的价去凑：**价钱只能报真取回来的那一份**。
 */
export const cachedPricing = (model?: string, groupName?: string): LlmPricing | null =>
  pricingCache.get(priceKey(model ?? config.llm.model, groupName)) ?? null

const PRICING_TTL_MS = 60 * 60 * 1000

function origin(): string {
  // baseUrl 带着 /v1，而价目表和站点参数挂在站点根上
  return new URL(config.llm.baseUrl).origin
}

/** 中转价目表里的一行，只留后台选底座要看的那几栏 */
export interface RelayModel {
  id: string
  /** 中转自己的标签串，如 `Reasoning,Tools,Files,Vision,1M`。**可能是空的，见下** */
  tags: string
  ratio: number | null
  completionRatio: number | null
  /** 按表达式计费时的表达式原文（见 usableBillingExpr）。有它的时候上面两个倍率是中转的默认值，不作数 */
  billingExpr: string | null
  groups: string[]
}

const relayCache = new Map<string, { at: number; list: RelayModel[] }>()

/** 后台换了中转 key 之后调：价目和挂了哪些模型都按 key 所在的账号算，旧的不能再用一小时 */
export function resetPricingCache(preserveSourceSnapshots = false) {
  pricingCache.clear()
  groupRatios.clear()
  relayCache.clear()
  resetSourceCatalog()
  if (!preserveSourceSnapshots) resetSourceSnapshots()
}

/**
 * **中转挂了哪些模型**，给后台那颗「给莎莎换底座」的下拉用。
 *
 * 以对应 Key 的 /models 为准；全局价目表只补报价和标签，不能授予模型权限。
 * 按实际凭据缓存 30 秒，手动刷新可绕过缓存。缺价保留 null，不能写成免费。
 * 目录只表示可见，不能证明接口和工具调用可用；测试由管理员另行确认。
 */
export async function relayModels(force = false, groupName?: string): Promise<RelayModel[]> {
  const route = routeFor(groupName)
  const identity = routeIdentity() + '\u0000' + route.groupName + '\u0000' + createHash('sha256').update(route.apiKey).digest('hex')
  const hit = relayCache.get(identity)
  if (!force && hit && Date.now() - hit.at < 30_000) return hit.list
  if (route.viaSource) {
    // 源站 /v1/models 就是这把 skey 能用的对话模型（OpenAI 形状）。不写死，一律以它为准
    const list: RelayModel[] = (await sourceModelCatalog(force)).map(m => m.id).sort()
      .map((id) => ({ id, tags: '', ratio: null, completionRatio: null, billingExpr: null, groups: [route.groupName] }))
    relayCache.set(identity, { at: Date.now(), list })
    return list
  }
  // /models is scoped to the actual credential. A global price table cannot grant model access.
  const directory = await getJson(`${route.baseUrl}/models`, true, route.apiKey)
  if (!Array.isArray(directory.data) || directory.data.some(m => !m || typeof m !== 'object' || typeof m.id !== 'string')) {
    throw finalError('模型清单格式不符合 OpenAI 兼容协议，请检查 /models 接口', 502)
  }
  let table: Record<string, unknown> = {}
  try { table = await getJson(`${route.origin}/api/pricing`, true, route.apiKey) } catch { /* Nonstandard pricing is optional for catalog display. */ }
  const rows = (Array.isArray(table.data) ? table.data : []) as Record<string, unknown>[]
  const list: RelayModel[] = [...new Set(directory.data.map(m => String(m.id)).filter(Boolean))].map(id => {
    const r = rows.find(r => r.model_name === id)
    const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
    return { id, tags: typeof r?.tags === 'string' ? r.tags : '', ratio: number(r?.model_ratio),
      completionRatio: number(r?.completion_ratio),
      billingExpr: r?.billing_mode === 'tiered_expr' && typeof r.billing_expr === 'string' ? r.billing_expr : null,
      groups: [route.groupName] }
  })
  list.sort((a, b) => a.id.localeCompare(b.id))
  noteTagWindows(rows, route.groupName)
  if (relayCache.size > 32) relayCache.clear()
  relayCache.set(identity, { at: Date.now(), list })
  return list
}

/* 不是「拿来当画布助手底座」的那一类：出图出片、语音、向量、OCR、翻译、蒸馏小模型。
   它们本来就不会调工具，摆在换底座那张单子里只是让人多翻 200 行 */
const NOT_A_BRAIN =
  /tts|asr|ocr|rerank|embed|speech|realtime|audio|voice|image|video|veo|wan\d|whisper|moderat|translate|-vc-|-vd-|distill|gui-|sre-|handle|lyria|music|suno/i

/**
 * 把模型 id 洗成「只剩族名和版本号」的样子，好让下面两个函数去数。
 *
 * 洗掉三类会被误当成版本号的东西（每一类都真踩过）：
 * - **日期**：`gpt-5.2-2025-12-11`、`doubao-seed-2-1-pro-260628`、`qwen-max-1201`
 *   —— 不洗的话 qwen 一族的「最新版」会被算成 1201，于是整族只剩那一行。
 * - **参数量**：`qwen-72b-chat` 的 72、`k3-256k` 的 256
 *   —— 不洗的话 qwen 的最新版是 72b 那个七年前的模型。
 * - **上游前缀**：`ZHIPU/GLM-5.3`、`kimi/kimi-k3` —— 同一个模型两家转，族名要能对上。
 */
function bareId(id: string): string {
  return id.toLowerCase().replace(/^[^/]*\//, '')
    .replace(/-(?:20)?\d{2}[-.]?\d{2}[-.]?\d{2}(?=-|$)/g, '')
    .replace(/-\d{4}(?=-|$)/g, '')
    .replace(/\d+(?:\.\d+)?[bk]\b/g, '')
}

/** 族名 = 洗干净之后开头那一串字母。grok-4.6 → grok，ZHIPU/GLM-5.3 → glm */
function familyOf(id: string): string {
  const s = bareId(id)
  return /^[a-z]+/.exec(s)?.[0] ?? s
}

/** 版本号。`claude-opus-4-1` → 4.1，`grok-4.20-…` → 4.2，`glm-5` → 5，认不出 → 0 */
function versionOf(id: string): number {
  const s = bareId(id)
  const two = /(\d+)[.-](\d{1,2})(?!\d)/.exec(s)
  if (two) {
    const v = Number(two[1]) + Number(two[2]) / (two[2].length > 1 ? 100 : 10)
    return v < 100 ? v : 0
  }
  return Number(/(\d{1,2})(?!\d)/.exec(s)?.[1] ?? 0)
}

/**
 * 从中转那 400 来行里挑出「各家比较新的对话模型」（2026-09-02 用户要的：老旧的不用显示）。
 *
 * 规矩就两条，都不写死名单 —— 上游一天之内改过四个模型的名字（`catalog.ts` 那一节），
 * 写死的名单第二天就是错的：
 * 1. 先剔掉根本不是对话模型的那一类（`NOT_A_BRAIN`）；
 * 2. 按族分堆，每族只留**最新一代和上一代**（`最高版本 - 1` 以内），每族最多 10 行。
 *
 * 实测 401 → 300 → 112。**它只是默认视图，不是闸** —— 界面上留着「全部」那一挡，
 * 因为「新」是我猜的，而中转随时会开一族我这套规矩认不出来的名字。
 */
export function freshModels(ids: string[]): Set<string> {
  const by = new Map<string, { id: string; v: number }[]>()
  for (const id of ids) {
    if (NOT_A_BRAIN.test(id)) continue
    const f = familyOf(id)
    const arr = by.get(f) ?? []
    arr.push({ id, v: versionOf(id) })
    by.set(f, arr)
  }
  const out = new Set<string>()
  for (const arr of by.values()) {
    const max = Math.max(...arr.map((a) => a.v))
    arr.filter((a) => a.v >= max - 1)
      .sort((a, b) => b.v - a.v || a.id.length - b.id.length)
      .slice(0, 10)
      .forEach((a) => out.add(a.id))
  }
  return out
}

const LLM_PRICING_TIMEOUT_MS = Math.max(100, Number(process.env.LLM_PRICING_TIMEOUT_MS ?? 15_000))

/** Combine a caller cancellation signal with a short bounded request timeout. */
function timeoutSignal(parent: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal
  cleanup: () => void
} {
  const controller = new AbortController()
  const abortFromParent = () => controller.abort(parent?.reason)
  if (parent?.aborted) abortFromParent()
  else parent?.addEventListener('abort', abortFromParent, { once: true })
  const timer = setTimeout(() => controller.abort(new DOMException('request timeout', 'TimeoutError')), timeoutMs)
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      parent?.removeEventListener('abort', abortFromParent)
    },
  }
}

async function getJson(
  url: string,
  auth: boolean,
  apiKey = config.llm.apiKey,
  parentSignal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const timed = timeoutSignal(parentSignal, LLM_PRICING_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(url, {
      headers: auth ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: timed.signal,
    })
  } catch (cause) {
    timed.cleanup()
    throw new LlmError(`读取模型或报价信息失败：${safeLlmDetail(String(cause), apiKey).slice(0, 200)}`, 0)
  }
  try {
    if (!res.ok) throw new LlmError(llmErrorMessage(res.status, await res.text(), res.headers.get('x-request-id') ?? '', apiKey), res.status)
    let data: unknown
    try { data = await res.json() } catch { throw new LlmError('模型或报价接口未返回有效 JSON，请检查 API 根地址', 502) }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new LlmError('模型或报价接口数据格式不符合约定', 502)
    return data as Record<string, unknown>
  } finally {
    timed.cleanup()
  }
}

/**
 * 拉一次价目表，缓存一小时。
 *
 * 自定义 OpenAI 兼容接口不必实现中转专用报价接口；缺价时仅标记未知，
 * 调用权限和费用由所选渠道判断。PopxTV 仍遵守源站目录与报价契约。
 */
export async function pricing(
  model = config.llm.model,
  force = false,
  routeGroup?: string,
  signal?: AbortSignal,
): Promise<LlmPricing> {
  const route = routeFor(routeGroup)
  if (route.viaSource) {
    const assistantIndex = !process.env.LLM_AGENTS ? config.llm.agents.findIndex(a => a.model === model) : -1
    try { model = await resolveSourceModel(model, model === config.llm.model && !process.env.LLM_MODEL ? 0 : assistantIndex >= 0 ? assistantIndex : undefined) }
    catch (e) { if (e instanceof SourceError) throw sourceLlmError(e); throw e }
  }
  const cacheKey = priceKey(model, routeGroup)
  const hit = pricingCache.get(cacheKey)
  if (!force && hit && Date.now() - hit.fetchedAt < (hit.costKnown === false ? 60_000 : PRICING_TTL_MS)) return hit
  if (route.viaSource) {
    // 源站 /api/pricing：点 / 百万 token，input / cached / output 三档，就是这把 skey 实际会被扣的价（SOURCE_API.md §2）
    let table: Record<string, unknown>
    try { table = await sourcePricing(signal, force) }
    catch (e) { if (e instanceof SourceError) throw sourceLlmError(e); throw e }
    const rows = (Array.isArray(table.data) ? table.data : []) as Record<string, unknown>[]
    const lower = model.toLowerCase()
    const row = rows.find((r) => String(r.model ?? '').toLowerCase() === lower)
    const unavailable = Array.isArray(table.unavailable) ? table.unavailable : []
    if (unavailable.some(r => String(typeof r === 'string' ? r : r && typeof r === 'object' ? (r as Record<string, unknown>).model : '').toLowerCase() === lower)
      || row && !['input', 'cached', 'output'].every(k => typeof row[k] === 'number' && Number.isFinite(row[k]) && (row[k] as number) >= 0)) {
      throw finalError('源站暂时无法为模型 ' + model + ' 报价，请手动同步目录或联系源站；不会按零价处理', 503)
    }
    if (!row) {
      throw finalError(`源站没有向这把 skey 开放模型 ${model}（没配价或不在白名单）。到「后台管理 → 助手」换成源站 /v1/models 里列出的模型`, 403)
    }
    const pts = (v: unknown) => v as number
    const canonical = String(row.model)
    const fresh: LlmPricing = {
      model: canonical, modelRatio: 0, completionRatio: 1, cacheRatio: 1, createCacheRatio: 1, billingExpr: null,
      groupRatio: 1, groupName: route.groupName, billedGroup: route.groupName, quotaPerUnit: 1, yuanPerUnit: 0,
      contextWindow: knownWindow(canonical, route.groupName) ?? knownWindow(model, route.groupName),
      fetchedAt: Date.now(), viaSource: true,
      sourcePoints: { input: pts(row.input), cached: pts(row.cached), output: pts(row.output) },
    }
    pricingCache.set(cacheKey, fresh)
    return fresh
  }
  // A nonstandard quote endpoint must not hold an otherwise compatible model
  // call for the old 15-second pricing timeout or trigger model fallback.
  const quoteSignal = timeoutSignal(signal, Math.min(LLM_PRICING_TIMEOUT_MS, 1500))
  try {
  const root = origin()
  const [table, status] = await Promise.all([
    getJson(`${root}/api/pricing`, true, route.apiKey, quoteSignal.signal),
    getJson(`${root}/api/status`, false, config.llm.apiKey, quoteSignal.signal),
  ])

  const rows = (table.data ?? []) as { model_name?: string; [k: string]: unknown }[]
  noteTagWindows(rows, route.groupName)
  /**
   * **大小写对不上，等于这个模型不存在。**（2026-08-24 现场）
   *
   * `LLM_AGENTS` 的默认值里媞米写的是 `DeepSeek-V4-Pro`，而中转价目表里那一行
   * 叫 `deepseek-v4-pro`。精确匹配找不到 → 这儿抛 404 → 而 404 在重试圈里，
   * 于是**整整十分钟之后**才失败。用户那一侧的症状是：切到媞米，发一句话，
   * 什么都不发生 —— 连一行错都没有（会话 44ee41dd 就是这样，两条 user 消息、
   * 零条 assistant，第二条是他打的「？」）。
   *
   * 所以退一步按小写找一次。找着了就**以价目表那一行的名字为准**往下走：
   * 下面 `fresh.model` 记的是它，`sendWithRetry` 的 `build(p)` 又拿 `p.model`
   * 拼请求体 —— 也就是说发给中转的模型名同时被纠正了，不必再赌上游认不认大小写。
   */
  const lower = model.toLowerCase()
  const row = rows.find((r) => r.model_name === model)
    ?? rows.find((r) => String(r.model_name ?? '').toLowerCase() === lower)
  if (!row) {
    const gap = new LlmError(`中转的价目表里没有模型 ${model}，收费口径无从算起`, 404)
    gap.pricingGap = true
    throw gap
  }
  const canonical = String(row.model_name ?? model)

  const groups = (table.group_ratio ?? {}) as Record<string, number>
  for (const [g, r] of Object.entries(groups)) if (Number(r) > 0) groupRatios.set(g, Number(r))
  const groupName = route.groupName
  let groupRatio = groups[groupName]
  if (!(groupRatio > 0)) {
    throw new LlmError(`中转没有分组「${groupName}」。有的是：${Object.keys(groups).join(' / ')}`, 404)
  }
  /*
   * **auto 不是收钱的那个分组。** 它是中转的「智能选择」：按价目表顶层 `auto_groups` 的顺序，
   * 挑第一个开着这个型号（`enable_groups`）的分组去发、按**那个**分组的倍率扣。
   * 2026-10-14 拿 auto 令牌最近 1000 条中转日志逐条对过：doubao-seed-2-1-pro 969 条全落 default（1），
   * claude-opus-5-5 25 条、gpt-5.6-sol 6 条全落特惠（0.03）—— 和这条规则一条不差。
   * 原来一律按 auto 自己的 1 倍算，被转进便宜分组的那几个型号记账比中转实收高 33 倍
   * （opus-5.5 一次两句话的探测：我们记 12.82 元，中转实扣 0.39 元）；doubao 正好落 default、同是 1 倍，所以一直没露出来。
   * 剩下的口子：那个分组当下没渠道、中转往下一个分组退的那几发，倍率可能更高 —— 那几发会少记，日志里看得到。
   */
  let billedGroup = groupName
  const autoOrder = Array.isArray(table.auto_groups) ? (table.auto_groups as unknown[]).map(String) : []
  if (groupName === 'auto' && autoOrder.length) {
    const enabled = new Set(Array.isArray(row.enable_groups) ? (row.enable_groups as unknown[]).map(String) : [])
    const hit = autoOrder.find((g) => enabled.has(g) && Number(groups[g]) > 0)
    if (hit) { billedGroup = hit; groupRatio = Number(groups[hit]) }
  }

  const st = ((status.data ?? status) as Record<string, unknown>) ?? {}
  const quotaPerUnit = Number(st.quota_per_unit ?? 0)
  const yuanPerUnit = Number(st.price ?? 0)
  if (!(quotaPerUnit > 0 && yuanPerUnit > 0)) {
    throw new LlmError('中转没给出 quota 换算（quota_per_unit / price），算不出钱', 502)
  }

  const fresh: LlmPricing = {
    model: canonical,
    modelRatio: Number(row.model_ratio ?? 0),
    completionRatio: Number(row.completion_ratio ?? 1),
    cacheRatio: Number(row.cache_ratio ?? 1),
    createCacheRatio: Number(row.create_cache_ratio ?? 1),
    billingExpr: usableBillingExpr(canonical, row),
    groupRatio,
    groupName,
    billedGroup,
    quotaPerUnit,
    yuanPerUnit,
    // 统一走窗口解析，保留较小的线路限制和官网已核验上限。用 canonical 去查，
    // 不用调用方传进来的 model —— 大小写/日期版后缀的纠正在上面刚做过，别绕过它
    contextWindow: knownWindow(canonical, groupName) ?? knownWindow(model, groupName) ?? windowFromTags(row.tags),
    fetchedAt: Date.now(),
  }
  if (!fresh.billingExpr && !(fresh.modelRatio > 0)) throw new LlmError(`模型 ${model} 的倍率是 0，算不出钱`, 502)
  pricingCache.set(cacheKey, fresh)
  return fresh
  } catch (error) {
    if (signal?.aborted) throw error
    const unknown: LlmPricing = {
      model, modelRatio: 0, completionRatio: 1, cacheRatio: 1, createCacheRatio: 1,
      billingExpr: null, groupRatio: 1, groupName: route.groupName,
      quotaPerUnit: 1, yuanPerUnit: 0, contextWindow: knownWindow(model, route.groupName),
      fetchedAt: Date.now(), costKnown: false,
    }
    pricingCache.set(cacheKey, unknown)
    return unknown
  } finally {
    quoteSignal.cleanup()
  }
}

/**
 * 价目表那一行是不是按表达式计费、表达式我们算不算得了。算得了回表达式原文，否则 null（退回老式倍率）。
 *
 * **为什么有这一段（2026-10-09）**：中转对一部分型号不用老式倍率，用 `billing_mode: "tiered_expr"`
 * + `billing_expr`（比如 gpt-6.1-sol：`len <= 272000 ? tier("0_272k", p*2 + cr*0.1 + cc*2.5 + c*10) : …`）。
 * 这种行的 `model_ratio` 是中转查不到倍率时的默认值 37.5、`cache_ratio` 缺省 —— 我们原来只读倍率，
 * 按 37.5 × 缓存不打折去算，蒂塔（gpt-6.1-sol，高可用）线上 45 发记成 178.76 元，按表达式只该 3.19 元（多 56 倍），
 * 一个会员被多扣约 1400 点。拿中转 `/api/log/token` 的逐发日志对过：日志里 `billing_mode: tiered_expr`、
 * `model_ratio: 0`、`expr_b64` 就是这一栏，按下面 `costYuan` 的换算逐发和中转实扣额度一分不差。
 *
 * 算不了（出现没见过的函数 / 变量 / 写法）就退回老式倍率并警告一次：那条路对这类型号会**多算**，
 * 宁可多收也不能把钱算成 0 —— 和 `pointsFor` 向上取整是同一个取向。
 */
function usableBillingExpr(model: string, row: Record<string, unknown>): string | null {
  if (row.billing_mode !== 'tiered_expr') return null
  const src = typeof row.billing_expr === 'string' ? row.billing_expr : ''
  try {
    compileBillingExpr(src)
    return src
  } catch (err) {
    if (!exprWarned.has(model)) {
      exprWarned.add(model)
      console.warn(`[llm] ${model} 的计费表达式算不了（${err instanceof Error ? err.message : err}），先按老式倍率记账 —— 会多算：${src.slice(0, 200)}`)
    }
    return null
  }
}
const exprWarned = new Set<string>()

/**
 * 中转计费表达式里认得的变量。口径是拿中转逐发日志对出来的（2026-10-09）：
 * `p` = 没命中缓存的输入（总输入 − 命中缓存 − 写缓存），`cr` = 命中缓存，`cc` = 写缓存，`c` = 输出，
 * `len` = 总输入（决定落哪一档）。`cc1h`（1 小时写缓存）和 `img*`（图片 token）我们的回包分不出来，记 0 ——
 * 分不出来的那部分已经算在 `p` 里，按普通输入的价走。
 *
 * 2026-11-02 补两个，同一个处理法：`ai`（音频输入 token，gemini-4-argon 的式子里有；我们从不送音频，0 就是准的）、
 * `cc12h`（12 小时写缓存，gpt-5.6-sol 的式子里 10-26 之后多出来的，同 `cc1h`）。不认的话整行退回老式倍率 37.5 ——
 * gemini-4-argon 预演三轮记成 309 点（按式子不到 1 点）；gpt-5.6-sol 是全站默认底座，10-26 之后线上还没有它的计费记录，没人被多扣
 */
const EXPR_VARS = new Set(['p', 'c', 'cr', 'cc', 'cc1h', 'cc12h', 'ai', 'len', 'img', 'img_cr', 'img_o'])
type ExprVars = Record<string, number>
const exprCache = new Map<string, (v: ExprVars) => number>()

/**
 * 把计费表达式编成一个函数。只认中转那套写法：数字、上面那几个变量、`+ - * /`、括号、
 * 比较（`< <= > >= == !=`）、三元 `?:`、`tier("名字", 式子)`（值就是式子）。**不用 eval**，
 * 这串东西是中转发来的，不是我们写的。其余一律报错（调用方退回老式倍率）。
 */
export function compileBillingExpr(src: string): (v: ExprVars) => number {
  const hit = exprCache.get(src)
  if (hit) return hit
  const toks = src.match(/\s*(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|"[^"]*"|[A-Za-z_][A-Za-z0-9_]*|<=|>=|==|!=|[-+*/()?:,<>])/gy)
  if (!toks || toks.join('').replace(/\s+/g, '') !== src.replace(/\s+/g, '')) throw new Error('表达式里有认不得的字符')
  const t = toks.map((s) => s.trim())
  let i = 0
  type N = (v: ExprVars) => number
  const peek = () => t[i]
  const eat = (s?: string) => {
    const x = t[i]
    if (x === undefined || (s !== undefined && x !== s)) throw new Error(`第 ${i + 1} 个记号应为「${s ?? '值'}」，是「${x ?? '结尾'}」`)
    i++
    return x
  }
  const ternary = (): N => {
    const cond = compare()
    if (peek() !== '?') return cond
    eat('?')
    const a = ternary()
    eat(':')
    const b = ternary()
    return (v) => (cond(v) ? a(v) : b(v))
  }
  const compare = (): N => {
    const l = sum()
    const op = peek()
    if (!['<', '<=', '>', '>=', '==', '!='].includes(op ?? '')) return l
    eat()
    const r = sum()
    const f = { '<': (a: number, b: number) => a < b, '<=': (a: number, b: number) => a <= b, '>': (a: number, b: number) => a > b,
      '>=': (a: number, b: number) => a >= b, '==': (a: number, b: number) => a === b, '!=': (a: number, b: number) => a !== b }[op as '<']
    return (v) => (f(l(v), r(v)) ? 1 : 0)
  }
  const sum = (): N => {
    let l = product()
    while (peek() === '+' || peek() === '-') {
      const op = eat(), a = l, b = product()
      l = op === '+' ? (v) => a(v) + b(v) : (v) => a(v) - b(v)
    }
    return l
  }
  const product = (): N => {
    let l = unary()
    while (peek() === '*' || peek() === '/') {
      const op = eat(), a = l, b = unary()
      l = op === '*' ? (v) => a(v) * b(v) : (v) => a(v) / b(v)
    }
    return l
  }
  const unary = (): N => {
    if (peek() === '-') { eat(); const a = unary(); return (v) => -a(v) }
    return primary()
  }
  const primary = (): N => {
    const x = peek()
    if (x === undefined) throw new Error('表达式不完整')
    if (x === '(') { eat('('); const e = ternary(); eat(')'); return e }
    if (/^\d/.test(x)) { eat(); const n = Number(x); return () => n }
    if (/^[A-Za-z_]/.test(x)) {
      eat()
      if (peek() === '(') {
        if (x !== 'tier') throw new Error(`没见过的函数 ${x}`)
        eat('(')
        if (!/^"/.test(peek() ?? '')) throw new Error('tier 的第一个参数应是档位名')
        eat()
        eat(',')
        const e = ternary()
        eat(')')
        return e
      }
      if (!EXPR_VARS.has(x)) throw new Error(`没见过的变量 ${x}`)
      return (v) => v[x] ?? 0
    }
    throw new Error(`第 ${i + 1} 个记号「${x}」放不在这儿`)
  }
  const root = ternary()
  if (i !== t.length) throw new Error(`第 ${i + 1} 个记号「${t[i]}」多出来了`)
  const fn = (v: ExprVars) => {
    const n = root(v)
    if (!Number.isFinite(n) || n < 0) throw new LlmError('计费表达式算出来不是一个正常的数', 503, false, '', true)
    return n
  }
  exprCache.set(src, fn)
  return fn
}

// ---------------------------------------------------------------- 算账

export interface LlmUsage {
  inputTokens: number
  outputTokens: number
  /** 命中缓存的那部分输入，已含在 inputTokens 里 */
  cachedTokens: number
  /** 写进缓存的那部分输入，已含在 inputTokens 里 */
  cacheWriteTokens: number
}

/**
 * 这一发花了我们多少钱。
 *
 * `quota = (普通输入 + 缓存输入×cacheRatio + 写缓存×createCacheRatio + 输出×completionRatio)
 *          × modelRatio × groupRatio`
 *
 * 验过：输入 11785 / 输出 1200 / 高可用 → quota 7119，
 * 和 `/dashboard/billing/usage` 的增量对得上（那个接口回的是 quota/1000）。
 */
export function costYuan(u: LlmUsage, p: LlmPricing): number {
  if (p.costKnown === false) throw Error('渠道未提供有效报价，费用未知')
  // PopxTV 渠道的钱在源站扣，本地这本账记 0 —— 否则同一发被扣两次
  if (p.viaSource) return 0
  const cached = Math.max(0, u.cachedTokens)
  const written = Math.max(0, u.cacheWriteTokens)
  const plain = Math.max(0, u.inputTokens - cached - written)
  /*
   * 按表达式计费的型号（见 usableBillingExpr）：表达式的系数是「每百万 token 多少个计价单位」，
   * 一个计价单位 = quotaPerUnit 的 quota，所以 quota = 表达式 × groupRatio × quotaPerUnit / 1e6。
   * 验过（2026-10-09，中转逐发日志）：gpt-6.1-sol 高可用一发 p 437 / cr 61952 / c 41 → 表达式 7479.2
   * → quota 561，和日志里的 quota 一样；同一批 45 发总账 3.193 元。
   */
  if (p.billingExpr) {
    const value = compileBillingExpr(p.billingExpr)({
      p: plain, cr: cached, cc: written, c: Math.max(0, u.outputTokens), len: Math.max(0, u.inputTokens),
    })
    const quota = value * p.groupRatio * p.quotaPerUnit / 1e6
    return (quota / p.quotaPerUnit) * p.yuanPerUnit
  }
  const weighted =
    plain + cached * p.cacheRatio + written * p.createCacheRatio + Math.max(0, u.outputTokens) * p.completionRatio
  const quota = weighted * p.modelRatio * p.groupRatio
  return (quota / p.quotaPerUnit) * p.yuanPerUnit
}

/** Provider cost estimate, not a debit; an absent quote is explicitly unknown. */
export function quotedCostYuan(u: LlmUsage, p: LlmPricing): number | null {
  if (p.costKnown === false) return null
  try {
    const value = costYuan(u, p)
    return Number.isFinite(value) && value >= 0 ? value : null
  } catch {
    // Optional quote interpretation cannot discard a successful model response.
    return null
  }
}

/**
 * 每百万 token 多少元：输入（没命中缓存）/ 命中缓存 / 输出 各一个数，给悬停价目卡用。
 * 走 `costYuan` 同一条路算，表达式计费和老式倍率一个口径；分档的取最低那一档（拿一千 token 的量去算再放大）——
 * 卡上要回答的是「平常一句话什么价」，上下文顶到几十万才换的那一档单独标没有意义。
 */
export function yuanPerMillion(p: LlmPricing): { input: number; cached: number; output: number } {
  const k = 1000
  const at = (u: Partial<LlmUsage>) => costYuan({ inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, ...u }, p) * (1e6 / k)
  return { input: at({ inputTokens: k }), cached: at({ inputTokens: k, cachedTokens: k }), output: at({ outputTokens: k }) }
}

/** Legacy compatibility only: model calls never create a local point charge. */
export function pointsFor(yuan: number): number {
  // Compatibility API: model fees are settled by the selected provider.
  return 0
}

/** Token cost cannot be quoted as invented local points; unknown stays null. */
export async function estimatePoints(frames: number, outputTokens = 1200): Promise<null> {
  // No invented local point estimate for token-priced provider calls.
  return null
}

// ---------------------------------------------------------------- 发请求

export interface LlmImage {
  /** 图片字节。会就地转成 data: URI —— 中转不去我们这儿取图，我们也没有公网可取的地址 */
  bytes: Uint8Array
  mime: string
}

export interface RespondInput {
  /** 系统提示（Responses API 的 `instructions`） */
  instructions?: string
  text: string
  images?: LlmImage[]
  /** 要结构化输出就给一份 JSON Schema。实测这台中转认 `text.format.type = json_schema` */
  schema?: { name: string; schema: Record<string, unknown> }
  maxOutputTokens?: number
  /**
   * 想深一点就调高。默认 low —— 推理 token 是按输出价收的，比输入贵六倍。
   *
   * **`minimal` 不是「省钱档」，是给会把额度想光的模型用的。** 2026-09-17 量到：
   * doubao 看一张 1280×720 的图，`low` + 1500 额度下**推理正好烧满 1500、正文 0 字**，
   * 每发 55 秒，落到用户那儿是「看图失败」；同一发换 `minimal` 是 43 秒、正文 1271 字。
   * 同一张图上 grok 两档分别 290 / 318 字（它基本不听这个档），sol `minimal` 974 字 ——
   * 也就是说这一档**没有拿质量换通过率**，见 `look_at` 那件工具。
   */
  effort?: 'minimal' | 'low' | 'medium' | 'high'
  signal?: AbortSignal
  /** 未产生任何输出的瞬时故障正在重试。给长连接界面更新「还在等」，不让人误以为卡死。 */
  onRetry?: (info: LlmRetry) => void
  /**
   * 不传 = 全站默认底座（`config.llm.model`）。**看画面的活儿一律别传** ——
   * 便宜模型的 vision 我们一次都没验过（`config.ts` 那条同款判据），
   * 没验过的不往生产路径上换。传了 = 这一发换个模型跑，价目表也跟着按它取。
   * 现在只有「提示词扩写」传（纯文本进纯文本出，没有画面）。
   */
  model?: string
  /** 画布助手选择的真实中转分组；不传则保持全站旧路由。 */
  groupName?: string
  /** 一次要吐很长一段结构化结果（拆剧本、合成提示词）：单发按「多久没新输出」计时，见 sendWithRetry 的 idleOnly */
  longOutput?: boolean
  /**
   * 带上游内置的联网搜索（Responses 的 `tools:[{type:'web_search'}]`）。只有 grok 这族在这台中转上真搜：
   * 2026-10-01 `scripts/probe-web-search.ts` 逐个试过，grok 走 /responses 回 web_search_call + url_citation；
   * gemini 原生口也会搜，但中转把 groundingMetadata 剥了，拿不到出处；gemini / grok 的 chat 口都不行。
   * 出处在 RespondResult.citations 里，空的就当这一发没搜成。
   */
  webSearch?: boolean
}

/**
 * 这一发**实际**花了多久、重了几次、最后走的哪条线。
 *
 * 加它是因为 2026-09-16 之前这三件事在库里一条记录都没有：`llm_spend` 只有 token 和钱，
 * 于是「Agent 慢」永远只能靠翻日志和拍脑袋定位 —— 到底是模型本身慢、还是在重试圈里
 * 等掉了几十秒、还是换线路换掉的，事后分不出来。
 * 它只做记录，不参与任何判断；阈值该定多少由数说了算，不在代码里预设。
 */
export interface LlmTiming {
  /** 从 `sendWithRetry` 进门到拿到回包，**含所有重试和退避等待** */
  latencyMs: number
  /** 一共发了几发（第一发就成 = 1） */
  attempts: number
  /** 最后跑成的那一发走的中转分组 */
  routeGroup: string
  cacheDiagnostics?: ReturnType<typeof cacheDiagnostics>
}

export interface RespondResult {
  text: string
  usage: LlmUsage
  /** 渠道成本估算（元）；未提供报价时为 null。points 仅为本地兼容字段，恒为 0。 */
  yuan: number | null
  points: number
  pricing: LlmPricing
  timing: LlmTiming
  /** 只有 webSearch 的那一发有：正文里引用过的网址排前面，其余是搜到但没引用的，去重 */
  citations?: { url: string; title?: string }[]
  /** 只有 webSearch 的那一发有：它真去搜的那几句（web_search_call 的 query） */
  searches?: string[]
}

/**
 * 从 Responses 回包里摘联网搜索的出处。形状是 grok 2026-10-01 实回的：
 * output[] 里若干 `web_search_call`（action.type search 带 query 和 sources[{url}]，open_page / find_in_page 带 url），
 * 正文那条 message 的 content[].annotations[] 是 `url_citation`（title 是「1」「2」这种角标，不是标题）。
 */
export function citationsOf(raw: unknown): { citations: { url: string; title?: string }[]; searches: string[] } {
  const cited: string[] = [], seen: string[] = [], searches: string[] = []
  const output = (raw as { output?: unknown[] } | null)?.output
  for (const o of Array.isArray(output) ? output as Record<string, any>[] : []) {
    if (o?.type === 'web_search_call') {
      const a = o.action || {}
      if (a.type === 'search' && typeof a.query === 'string' && a.query.trim()) searches.push(a.query.trim())
      for (const s of Array.isArray(a.sources) ? a.sources : []) if (typeof s?.url === 'string') seen.push(s.url)
      if (typeof a.url === 'string') seen.push(a.url)
    }
    if (o?.type === 'message') {
      for (const c of Array.isArray(o.content) ? o.content : []) {
        for (const an of Array.isArray(c?.annotations) ? c.annotations : []) {
          if (an?.type === 'url_citation' && typeof an.url === 'string') cited.push(an.url)
        }
      }
    }
  }
  const urls = [...new Set([...cited, ...seen])].filter((u) => /^https?:\/\//i.test(u))
  return { citations: urls.map((url) => ({ url })), searches: [...new Set(searches)] }
}

function dataUri(img: LlmImage): string {
  return `data:${img.mime};base64,${Buffer.from(img.bytes).toString('base64')}`
}

/**
 * 中转在流里回的错 → HTTP 状态码。
 *
 * SSE 那条路上，**故障是 200 里面的一个 `error` 事件**，不是 HTTP 错误码
 * （`event: error` / `{"type":"error","error":{"code":"server_is_overloaded",…}}`）。
 * 不认它就会把「上游正忙」当成「模型什么都没说」，抛出去的是
 * 「模型这一轮既没说话也没调工具」—— 又是一句把人带到错方向的话。
 *
 * `server_is_overloaded` / `rate_limit_exceeded` 归 429：那是**真的忙**，
 * 界面上就该说「忙不过来，等会儿再来」。其余归 502。
 */
function streamErrorStatus(code: string): number {
  return /overload|rate_limit|too_many/i.test(code) ? 429 : 502
}

/**
 * 回包**正文里**挂着的 error（不是 HTTP 状态码，也不是流里那个 `type:"error"` 事件）。
 *
 * 中转会回 200 + 完整的 SSE、流也跑到终止事件，只是最终那份 response 里带
 * `error:{message:'Upstream request failed'}` —— 它把自己转发给上游失败这件事
 * 塞在正文里报。形状和流内 error 是同一类故障，只是报的位置不同。
 */
function bodyError(raw: Record<string, unknown>): { message?: string; code?: string } | null {
  const e = raw.error as { message?: string; code?: string } | null | undefined
  return e?.message ? e : null
}

/**
 * 把 `/v1/responses` 的 **SSE 事件流**收成「非流式那份回包」的形状。
 *
 * 为什么必须走流式（2026-08-17 量出来的，代价是用户那边一整段时间 Agent 全废）：
 * 这台中转的 gpt-5.6-sol **只在流式下答得出来**。同一把 key、同一个模型、同一个端点：
 *
 * | 请求 | 结果 |
 * |---|---|
 * | 不带 `stream` | HTTP 500 `bad_response_body`：`invalid character 'e' looking for beginning of value` |
 * | `stream: true` | HTTP 200，正文「好」，usage 21/5 |
 *
 * 那个 `'e'` 就是 `event:` 的 e —— 上游回的本来就是 SSE，中转拿它当 JSON 解，噎住了。
 * 用户的 codex 一直好用，就是因为 codex 永远 `stream: true`（他本机
 * `~/.codex/config.toml` 里 `wire_api = "responses"`，base_url、模型、key 和我们完全一样）。
 *
 * **不能直接拿 `response.completed` 里那份 `response` 用**：这台中转在那个事件里
 * 回的是 `output: []`（实测，工具轮里 usage 报 60/18、`output` 却是空的）。
 * 成品项只存在于增量事件里，所以这儿按 `response.output_item.done` 的
 * `output_index` 重新拼一份 `output` —— 拼出来的项和非流式那份一模一样：
 * `function_call` 带齐 `call_id` / `arguments`，`message` 带齐 `content[].text`。
 *
 * 回包不是 SSE 就按老路子当 JSON 解：中转哪天把非流式修好了、或者换了个不走流的模型，
 * 这儿不用动。
 */
/**
 * 一发流式请求里的增量。
 *
 * `kind:'text'` 是正文字，`kind:'reasoning'` 是思考摘要（中转发不发看模型，别指望有）。
 * `kind:'reset'` 是「前面吐给你的那截作废，从头再来」—— 只在**重发**时出现：
 * 包括默认的推理恢复与 Agent 显式启用的未执行步骤恢复；临时正文必须清掉，
 * 否则上一发半句会与下一发接成两份重复内容。
 */
export type LlmDelta = { kind: 'text' | 'reasoning'; text: string } | { kind: 'reset' }

async function collectResponse(
  res: Response,
  quiet: boolean,
  onDelta?: (d: LlmDelta) => void,
  onProgress?: () => void,
): Promise<Record<string, unknown>> {
  if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const txt = await res.text()
    let json: Record<string, unknown>
    try {
      json = JSON.parse(txt) as Record<string, unknown>
    } catch {
      throw llmFailure(502, `回包既不是 SSE 也不是 JSON：${txt.slice(0, 200)}`, { quiet })
    }
    // 非流式这条路同样可能 200 + 正文挂 error。在这儿抛才落在 sendWithRetry 的圈里
    const je = bodyError(json)
    if (je) {
      throw llmFailure(streamErrorStatus(String(je.code ?? '')), `正文里挂了 error：${je.message}`, {
        quiet,
        // 这条路拿不到增量项，只能问 usage：一个 token 都没收就是没烧过，可以重发
        spent: Number((json.usage as { input_tokens?: number; output_tokens?: number } | undefined)?.input_tokens ?? 0) > 0
          || Number((json.usage as { output_tokens?: number } | undefined)?.output_tokens ?? 0) > 0,
      })
    }
    return json
  }
  let base: Record<string, unknown> | undefined
  const items: Record<string, unknown>[] = []
  // 不要只依赖 output_item.done：断流可能发生在 item 完成前，正文或工具参数
  // 已经通过 delta 发出，这一发同样可能已经计费，不能把同一请求盲目重发。
  let gotOutput = false
  /**
   * `gotOutput` 的「正文版」：推理摘要不算。
   *
   * 两个变量的分工是 `LlmError.reasoningOnly` 上面那张表：`gotOutput` 回答
   * 「烧钱没有」（推理算烧），`gotVisible` 回答「重发会不会重复东西」（推理不会）。
   * grok-4.6 开头先吐几十秒推理摘要，只有一个变量的时候这两个问题被迫同一个答案，
   * 结果是它每一次撞坏渠道都不可重试。
   */
  let gotVisible = false
  const noteItem = (item: unknown) => {
    gotOutput = true
    // reasoning 也是 output item，但不是正文或工具调用。未知类型保守地禁止重发。
    if (!item || typeof item !== 'object'
      || (item as Record<string, unknown>).type !== 'reasoning') gotVisible = true
  }
  let term = ''
  let streamErr: { code?: string; message?: string } | undefined
  let buf = ''
  const dec = new TextDecoder()
  /*
   * 增量**按网络包攒一攒再往外递**，不是一个 token 递一次。
   *
   * 递出去那一头是往 NDJSON 流上 `res.write` 一行，一个 token 一行等于
   * 一段回答写几百次；而中转一个包里本来就常带好几条 delta，
   * 在包边界上合并是天然的分界点 —— 攒不出额外的延迟（包到齐了才发），
   * 写的次数却降到「每个包一次」。
   */
  let pendText = ''
  let pendReason = ''
  const flush = () => {
    if (!onDelta) return
    if (pendText) { const t = pendText; pendText = ''; onDelta({ kind: 'text', text: t }) }
    if (pendReason) { const t = pendReason; pendReason = ''; onDelta({ kind: 'reasoning', text: t }) }
  }
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '')
        buf = buf.slice(i + 1)
        // `event:` 那行不用看（`data:` 里带着同一个 type），注释行（`:`）跳过
        if (!line.startsWith('data:')) continue
        const d = line.slice(5).trim()
        if (!d || d === '[DONE]') continue
        let e: Record<string, unknown>
        try {
          e = JSON.parse(d) as Record<string, unknown>
        } catch {
          continue
        }
        const type = String(e.type ?? '')
        // Heartbeats/empty items do not buy another idle period. Long creative
        // text, reasoning and tool arguments do: all are real model progress.
        if (/^response\.(?:output_text|reasoning_summary_text|reasoning_text|function_call_arguments)\.delta$/.test(type)
          && typeof e.delta === 'string' && e.delta.length) onProgress?.()
        if (e.response) {
          base = e.response as Record<string, unknown>
          if (Array.isArray(base.output)) base.output.forEach(noteItem)
        }
        /*
         * **正文一个字一个字地往外递。**（2026-08-24 量的：会话 c5bcf2ff 里
         * 「模型思考」33 次、中位 28.0s、最长 65.1s —— 图早就画在卡上了，
         * 莎莎还要再哑 28 秒才说第一个字。慢的从来不是工具：44 次工具调用有 34 次不到 0.1s。）
         *
         * 我们本来就发 `stream:true`（不发这台中转答不出来，见上面那张表），
         * 只是把整条流缓完才 return。这儿把 delta 顺手递出去，
         * 首字延迟从「一整轮」变成「中转回第一个包」。
         */
        if (type === 'response.output_text.delta') {
          gotOutput = true
          gotVisible = true
          if (onDelta) pendText += String(e.delta ?? '')
        }
        if (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') {
          gotOutput = true
          if (onDelta && type === 'response.reasoning_summary_text.delta') pendReason += String(e.delta ?? '')
        }
        if (type === 'response.function_call_arguments.delta') gotOutput = gotVisible = true
        if (/^response\.output_item\.(?:added|done)$/.test(type)) noteItem(e.item)
        if (/^response\.content_part\.(?:added|done)$/.test(type)) {
          gotOutput = true
          const partType = (e.part as Record<string, unknown> | undefined)?.type
          if (partType !== 'reasoning_text' && partType !== 'summary_text') gotVisible = true
        }
        if (type === 'error') streamErr = (e.error ?? e) as { code?: string; message?: string }
        if (/^response\.(completed|incomplete|failed)$/.test(type)) term = type
        if (type === 'response.output_item.done' && e.item) {
          items[Number(e.output_index ?? items.length)] = e.item as Record<string, unknown>
        }
      }
      flush()
    }
  } catch (cause) {
    // 读流的中途断了（用户按停止、反代掐、网络抖）。已经出过项就算烧过 token
    throw llmFailure(0, ourDeadline(cause) ? attemptTimeoutDetail() : `流读断了：${String(cause)}`, {
      quiet,
      spent: items.length > 0 || gotOutput,
      reasoningOnly: gotOutput && !gotVisible,
      say: ourDeadline(cause) ? ATTEMPT_TIMEOUT_SAY : undefined,
      interrupted: true,
    })
  }
  if (streamErr) {
    const code = String(streamErr.code ?? '')
    throw llmFailure(streamErrorStatus(code), `流里回的错：${code} ${streamErr.message ?? ''}`, {
      quiet,
      spent: items.length > 0 || gotOutput,
      reasoningOnly: gotOutput && !gotVisible,
      interrupted: true,
    })
  }
  if (!term) {
    throw llmFailure(502, '流没跑到终止事件就结束了', {
      quiet,
      spent: items.length > 0 || gotOutput,
      reasoningOnly: gotOutput && !gotVisible,
      interrupted: true,
    })
  }
  const out = items.filter(Boolean)
  const raw = base ?? {}
  /*
   * **正文里挂的 error 必须在这儿抛，不能留给 converse/respond 去解析。**
   *
   * 2026-08-19 的现场：中转回 200、SSE 跑完了终止事件，正文里却挂着
   * `Upstream request failed`。原来这一条是在 `converse()` 里判的 —— 那时
   * `sendWithRetry` 已经 return 了，**整个重试圈都在外面**，于是一次都不重试：
   * 用户连发五条，前四条 9s/4s/3s/3s 秒挂，第五条自己就通了。而同一时段的 429
   * 走流内 error 事件，退避两下就「等到第 3 发跑成了」，他根本看不见。
   *
   * 重发是安全的：LLM 这一发不执行任何工具（工具是我们拿到 function_call 之后本地跑的），
   * 没出过 output_item 就等于既没文本也没工具调用，重发不可能重复下单。
   * 默认正文/工具项禁止重发；Agent 可显式重试尚未执行工具的当前步骤。
   */
  const be = bodyError(raw)
  if (be) {
    throw llmFailure(streamErrorStatus(String(be.code ?? '')), `正文里挂了 error：${be.message}`, {
      quiet,
      spent: items.length > 0 || gotOutput,
      reasoningOnly: gotOutput && !gotVisible,
      interrupted: true,
    })
  }
  // 中转那份 output 是空的才补 —— 它哪天修好了就用它自己那份，别覆盖
  if (out.length && !((raw.output as unknown[] | undefined)?.length)) raw.output = out
  return raw
}

/* ============================================================ 第二条线路

   同一台中转上有两条口，能力不重合，**必须两条都会走**：

   | | /v1/responses | /v1/chat/completions |
   |---|---|---|
   | doubao 一族 | ✓ | ✓ |
   | grok-4.6 | ✓ 200 + 工具 + reasoning | ✓ 但**没有 reasoning** |
   | claude-opus-4-1 / haiku-4-5 | ✗ not implemented | ✓ |
   | glm-5 | ✗ Agent capabilities are not enabled | ✓ |
   | deepseek-v3 | ✗ agent_api_metadata | ✓ |

   （2026-09-02 逐个真发量的，同一把 key、同一段提示词、同一件工具 list_nodes。
   grok 那行是 2026-09-03 拿同一套探针复测后改的 —— 原来写的是「✗ 可用渠道不存在」，
   那是**一次瞬时的渠道故障**，不是这条口拒了它，理由在 `endpointRefused` 上面那段。）

   **grok 那一行值得单独记住，因为换错口的代价是隐形的。** 同一句话、同一件工具：
   `/responses` 回 `[reasoning, message]`，chat 那条口只回 `[message]` ——
   `chatToRaw` 压根不吐 `reasoning` 项。模型不报错、也没少调工具，只是**不再想了**，
   落到用户那儿的症状是「它在对话框里说改完了，节点一个字没动」。

   **为什么不干脆全改走 chat。** 拉片/剧本/分镜那条线在 `/responses` 上跑了一个月，
   带图的多模态项、SSE 的项级重组都是照那条口的形状写的；
   为了让画布助手多几个底座去动它，是拿在跑的东西换没在跑的东西。
   所以默认不变，只在**被拒**的时候换口 —— 换过一次就记住（`wireOf`）。

   **为什么不预先按模型名分线路。** 那等于又一份写死的名单，
   而上游一天之内改过四个模型的名字（`catalog.ts` 那一节）。
   让它自己撞一次、记下来，名单就永远是对的。 */

export type Wire = 'responses' | 'chat' | 'anthropic' | 'gemini'

/** 每条口的路径。anthropic 那条是中转的 Anthropic 原生口（见 toAnthropicBody 上面那段）；gemini 那条型号在路径里、不在 /v1 下（geminiUrl） */
const WIRE_PATH: Record<Exclude<Wire, 'gemini'>, string> = { responses: 'responses', chat: 'chat/completions', anthropic: 'messages' }
const wireUrl = (wire: Wire, model: string, baseUrl: string) => (wire === 'gemini' ? geminiUrl(model, true, baseUrl) : `${baseUrl}/${WIRE_PATH[wire]}`)

/** 每个模型走哪条口。空 = 还没撞过，先按默认的 /responses 试 */
const wireCache = new Map<string, { wire: Wire; at: number }>()
const WIRE_TTL_MS = 30 * 60_000
const wireKey = (model: string, groupName?: string) => `${routeIdentity()}\u0000${groupName || config.llm.agentGroup}\u0000${model}`

function wireOf(model: string, groupName?: string): Wire {
  const declared = channelOf('llm') === 'popxtv' ? cachedSourceModels().find(m => m.id === model)?.preferredProtocol : undefined
  if (declared) return declared
  const hit = wireCache.get(wireKey(model, groupName))
  if (hit && Date.now() - hit.at < WIRE_TTL_MS) return hit.wire
  return 'responses'
}

/**
 * 记下某个模型该走哪条口。**探针探完也该调一次** ——
 * 后台换底座时已经真打过一发了，那一发的结论不记下来，
 * 用户发的第一句话还要再撞一遍同样的墙、白等一个来回。
 */
export function noteWire(model: string, wire: Wire, groupName?: string): void {
  wireCache.set(wireKey(model, groupName), { wire, at: Date.now() })
}

/**
 * **不收 `minimal` 思考档的模型。** 碰上一次就记下，本进程里这个型号的 minimal 一律改发 low。
 *
 * minimal 是几处专门写死的：剧本评审（`reviewRequest`）、看图（`look_at`）、顶了上限降档重发（`converse`），
 * 理由都是「豆包在 low 档会把额度全烧在思考上」（09-17 / 09-30）。当时的几位底座都收这一档，
 * 2026-10-08 蒂塔换成 gpt-6.1-sol 之后不收了：中转回 400「当前思考强度不支持该模型」或
 * 503「Unsupported value: 'minimal' … Supported values are: 'low', …」。这两句原来都被当成瞬时故障，
 * 同一个请求退避重发十几次（剧本快照试跑卡在第 3 轮评审上，等了好几分钟）。
 *
 * 按型号记、不按分组：这是模型本身的能力，换哪条渠道都一样。不落库 —— 重启后第一发再撞一次就又记上了，
 * 那一次被拒不扣钱（中转没收 token）。退到 low 而不是更高：low 是这几处之外所有调用的默认档。
 */
const noMinimalEffort = new Set<string>()
const MINIMAL_REFUSED = /Unsupported value: 'minimal'|当前思考强度不支持|reasoning_effort/i

/** 请求体里的思考档：这个型号已知不收 minimal 就改成 low（原地改，chat 那条口的 toChatBody 跟着变） */
function settleEffort(model: string, body: Record<string, unknown>): string | undefined {
  const r = body.reasoning as { effort?: string } | undefined
  if (r?.effort === 'minimal' && noMinimalEffort.has(model)) body.reasoning = { ...r, effort: 'low' }
  return (body.reasoning as { effort?: string } | undefined)?.effort
}

/**
 * 这条错是「这扇门不对」还是「里面出事了」。
 *
 * **只认前者才换口。** 换口不是免费的：chat 那条口没有项级重组、
 * 多模态项的形状也不一样，拿它去接一个本来在 /responses 上跑得好好的模型，
 * 出了问题会很难查。所以判据写死成这几句原话 —— 都是真发一次亲眼见过的，
 * 一句没见过的都不算。
 *
 * ## 2026-09-03 把「可用渠道不存在 / get_channel_failed」摘出去了
 *
 * 那两句**说的不是这扇门，是这一刻**。中转按分组分渠道（同一个模型可能同时挂在
 * 高可用 / 高性价比 / 特惠 里，各是各的渠道），某条渠道当下挂了就回这句；
 * 它自己在原文里标着「（retry）」，换个时间同一把钥匙同一条口就是好的。
 * 我们却拿它当「这个模型走不了正门」的判据，于是 `noteWire` 把这个模型
 * **钉在 chat 那条口上整整半小时**（`WIRE_TTL_MS`）。
 *
 * 咬到的是 grok-4.6。2026-09-03 复测（同一把 key、同一段提示词、同一件工具）：
 * `/responses` 回 **200、调出工具、带 reasoning**；`/api/pricing` 里它自己声明
 * `supported_endpoint_types: ["openai","openai-response"]`，分组 `[高可用,高性价比,特惠]`。
 * 也就是说它一直走得了正门。被误判钉到 chat 之后它照样答话、照样不报错，
 * 只是 `chatToRaw` 不吐 `reasoning` 项 —— 用户看见的是
 * 「媞米说改完了，节点一个字没动」，而日志里一条错都没有。
 *
 * 摘出去之后它们落进 `retryable`（500/503 ≥ 500、400 那种走 `routingTransition`），
 * 本来就该走那条路。剩下四句是真·端点不支持，同一天逐句复测仍然复现：
 * claude 两只 `not implemented (convert_request_failed)`、
 * glm-5 `Agent capabilities are not enabled`、deepseek-v3 `agent_api_metadata` ——
 * 它们换个时间也不会好。
 *
 * **判据的形状**：能换口的原话必须是「这条口不支持这件事」这个意思；
 * 「这会儿没渠道」长得再像失败，也不是门的事。
 *
 * 2026-10-14 补一句：「请求体不是合法的 JSON: missing field `messages`」。后台给佩姬配 auto / claude-opus-5-5，
 * auto 把它转到「特惠」分组（中转日志 group=特惠），那条渠道只吃 chat 的 messages，/responses 的请求体在它那儿缺这一栏 ——
 * 是门不对，不是请求写错：同一把 key 同一个型号换 /chat/completions，2.1 秒回 200。反方向（chat 的体缺 input）同理。
 */
export function endpointRefused(status: number, detail: string): boolean {
  if (status !== 400 && status !== 404 && status !== 500 && status !== 503) return false
  // A malformed request must stay on the same wire; changing endpoints only
  // repeats the same invalid payload. Keep the endpoint switch for explicit
  // capability/endpoint rejection messages and for a 404 that names the path.
  if (deterministicRequestError(status, detail)) return false
  if (status === 404 && !/(?:model|channel|route|provider|deployment|parameter|request|schema)/i.test(detail)) return true
  return /not implemented|not_implemented|agent capabilities are not enabled|agent_api_metadata|unsupported endpoint|unknown endpoint|endpoint[^\n]{0,80}(?:not found|missing)|(?:\/v1\/)?(?:responses|chat\/completions)[^\n]{0,80}(?:not found|unsupported)|missing field [`'"]?(?:messages|input)\b/i.test(detail)
}

/**
 * 「这会儿没渠道」——上面那段摘出去的那两句。
 *
 * 它不参与换口，只用来**把话说对**：探针那一发失败时，
 * 「HTTP 500：可用渠道不存在」会被人读成「这个模型不能当底座」，
 * 而它跟模型能不能当底座毫无关系，过一会儿再探就是好的。
 */
export function channelOutage(detail: string): boolean {
  return /可用渠道不存在|get_channel_failed|no available channel/i.test(detail)
}

/**
 * 把一份 `/v1/responses` 的请求体翻译成 `/v1/chat/completions` 的。
 *
 * **翻译发生在这一层，不在 agent.ts** —— 会话历史仍然按 Responses 的项存、按项回放，
 * 换口只是最后一步换个说法。反过来做（让 agent.ts 知道有两种格式）的话，
 * 这件事会渗进存储、回放、断点续跑每一处。
 *
 * 几件必须照顾到的：
 * - `instructions` → 头一条 system 消息。
 * - 连着的几个 `function_call` 要**并进同一条 assistant 消息**的 tool_calls 里。
 *   OpenAI 那条口要求每条 tool 消息紧跟在**含有它 id 的那条 assistant 消息**之后，
 *   拆成 N 条 assistant 各带一个，接下来的 N 条 tool 就对不上号了。
 * - `reasoning` 项整个丢掉：那是 Responses 独有的，chat 这条口不认，送过去是 400。
 */
export function toChatBody(b: Record<string, unknown>): Record<string, unknown> {
  const msgs: Record<string, unknown>[] = []
  if (b.instructions) msgs.push({ role: 'system', content: String(b.instructions) })

  let pend: Record<string, unknown>[] = []
  const flush = () => {
    if (!pend.length) return
    msgs.push({ role: 'assistant', content: null, tool_calls: pend })
    pend = []
  }

  for (const it of (b.input as Record<string, unknown>[] | undefined) ?? []) {
    const type = String(it.type ?? '')
    if (type === 'reasoning') continue
    if (type === 'function_call') {
      pend.push({
        id: String(it.call_id ?? ''),
        type: 'function',
        function: {
          name: String(it.name ?? ''),
          arguments: typeof it.arguments === 'string' ? it.arguments : JSON.stringify(it.arguments ?? {}),
        },
      })
      continue
    }
    flush()
    if (type === 'function_call_output') {
      msgs.push({ role: 'tool', tool_call_id: String(it.call_id ?? ''), content: String(it.output ?? '') })
      continue
    }
    const role = String(it.role ?? 'user')
    const c = it.content
    if (typeof c === 'string') { msgs.push({ role, content: c }); continue }
    const parts: Record<string, unknown>[] = []
    let flat = ''
    for (const one of (c as Record<string, unknown>[] | undefined) ?? []) {
      if (String(one.type ?? '') === 'input_image') {
        parts.push({ type: 'image_url', image_url: { url: String(one.image_url ?? '') } })
      } else {
        const t = String(one.text ?? '')
        flat += t
        parts.push({ type: 'text', text: t })
      }
    }
    /* 助手那一侧只给纯文本：多模态数组是「用户送进去的东西」，回放自己说过的话不需要它 */
    msgs.push(role === 'assistant' ? { role, content: flat } : { role, content: parts })
  }
  flush()

  const out: Record<string, unknown> = { model: b.model, messages: msgs }
  if (b.max_output_tokens) out.max_tokens = b.max_output_tokens
  /* 只翻 function 那种。web_search 这类上游内置工具 chat 口没有对应写法，硬翻成一个没名字的
     function 是 400；丢掉之后这一发就是「没搜」，由调用方看回包里有没有引用来判（respond 的 citations） */
  const fnTools = Array.isArray(b.tools) ? (b.tools as Record<string, unknown>[]).filter((t) => t.type === 'function') : []
  if (fnTools.length) {
    out.tools = fnTools.map((t) => ({
      type: 'function',
      /* strict 不带过去：Responses 那边是顶层键，chat 这边在 function 里面，
         而中转后面接着七八家不同的上游，多一个它们不认的键就是 400。
         少了它模型可能吐出不合 schema 的参数 —— 那一层由 agent.ts 收参数时兜着。 */
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }))
    out.tool_choice = b.tool_choice ?? 'auto'
  }
  return out
}

/** chat 那条口的回包 → 拼成 Responses 那份的形状，好让上面所有代码一个字都不用改 */
function chatToRaw(
  text: string,
  calls: { id: string; name: string; args: string }[],
  usage: Record<string, unknown> | undefined,
  finish: string,
): Record<string, unknown> {
  const output: Record<string, unknown>[] = []
  for (const c of calls) {
    output.push({ type: 'function_call', call_id: c.id, name: c.name, arguments: c.args })
  }
  if (text) {
    output.push({
      type: 'message', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text }],
    })
  }
  const pd = (usage?.prompt_tokens_details ?? {}) as Record<string, unknown>
  return {
    /* 只有「答到一半被 max_tokens 截断」才算 incomplete。
       finish_reason 是 tool_calls 的那一轮是**正常**结束，别把它判成没答完 */
    status: finish === 'length' ? 'incomplete' : 'completed',
    ...(finish === 'length' ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    output,
    output_text: text,
    ...(usage
      ? {
          usage: {
            input_tokens: Number(usage.prompt_tokens ?? 0),
            output_tokens: Number(usage.completion_tokens ?? 0),
            input_tokens_details: { cached_tokens: Number(pd.cached_tokens ?? 0) },
          },
        }
      : {}),
  }
}

/**
 * 收 `/v1/chat/completions` 的流，交出 Responses 形状的那份回包。
 *
 * 和 Responses 那条流的三处不同（都是量出来的，见上面那张表下面那一发实测）：
 * - 正文在 `choices[0].delta.content`，思考在 `delta.reasoning_content`；
 * - 工具调用是**按 index 拼**的：`arguments` 会分好几块流下来，认 index 不认顺序；
 * - `usage` 要靠 `stream_options.include_usage` 才有，落在最后一个 `choices: []` 的块里。
 *   **这一条必须带** —— 没有 usage 就等于这一轮不记账，用户白跑一轮我们白花一轮。
 */
async function collectChat(
  res: Response,
  quiet: boolean,
  onDelta?: (d: LlmDelta) => void,
  onProgress?: () => void,
): Promise<Record<string, unknown>> {
  const parts = new Map<number, { id: string; name: string; args: string }>()
  let text = ''
  let usage: Record<string, unknown> | undefined
  let finish = ''
  let got = false

  let pendText = ''
  let pendReason = ''
  const take = (j: Record<string, unknown>) => {
    if (j.usage) usage = j.usage as Record<string, unknown>
    const ch = ((j.choices ?? []) as Record<string, unknown>[])[0]
    if (!ch) return
    if (ch.finish_reason) finish = String(ch.finish_reason)
    const d = (ch.delta ?? ch.message ?? {}) as Record<string, unknown>
    if ((typeof d.content === 'string' && d.content.length)
      || (typeof d.reasoning_content === 'string' && d.reasoning_content.length)
      || ((d.tool_calls ?? []) as Record<string, unknown>[]).some(t => {
        const args = (t.function as Record<string, unknown> | undefined)?.arguments
        return typeof args === 'string' && args.length > 0
      })) onProgress?.()
    if (typeof d.content === 'string' && d.content) {
      text += d.content; got = true
      pendText += d.content
    }
    if (typeof d.reasoning_content === 'string' && d.reasoning_content) {
      pendReason += d.reasoning_content
      // Reasoning tokens are billable output too. If the chat stream breaks
      // before a visible answer/tool call, do not resend after spending them.
      got = true
    }
    for (const t of (d.tool_calls ?? []) as Record<string, unknown>[]) {
      const i = Number(t.index ?? 0)
      const cur = parts.get(i) ?? { id: '', name: '', args: '' }
      const fn = (t.function ?? {}) as Record<string, unknown>
      if (t.id) cur.id = String(t.id)
      if (fn.name) cur.name = String(fn.name)
      if (typeof fn.arguments === 'string') cur.args += fn.arguments
      parts.set(i, cur)
      got = true
    }
  }

  const flush = () => {
    if (!onDelta) return
    if (pendText) { const t = pendText; pendText = ''; onDelta({ kind: 'text', text: t }) }
    if (pendReason) { const t = pendReason; pendReason = ''; onDelta({ kind: 'reasoning', text: t }) }
  }

  if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const txt = await res.text()
    let json: Record<string, unknown>
    try {
      json = JSON.parse(txt) as Record<string, unknown>
    } catch {
      throw llmFailure(502, `chat 回包既不是 SSE 也不是 JSON：${txt.slice(0, 200)}`, { quiet })
    }
    const je = bodyError(json)
    if (je) throw llmFailure(streamErrorStatus(String(je.code ?? '')), `正文里挂了 error：${je.message}`, { quiet })
    take(json)
    flush()
    return chatToRaw(text, [...parts.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]), usage, finish)
  }

  let buf = ''
  const dec = new TextDecoder()
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '')
        buf = buf.slice(i + 1)
        if (!line.startsWith('data:')) continue
        const d = line.slice(5).trim()
        if (!d || d === '[DONE]') continue
        let j: Record<string, unknown>
        try {
          j = JSON.parse(d) as Record<string, unknown>
        } catch {
          continue
        }
        const je = bodyError(j)
        if (je) {
          throw llmFailure(streamErrorStatus(String(je.code ?? '')), `流里回的错：${je.message}`, { quiet, spent: got, interrupted: true })
        }
        take(j)
      }
      flush()
    }
  } catch (cause) {
    if (cause instanceof LlmError) throw cause
    throw llmFailure(0, ourDeadline(cause) ? attemptTimeoutDetail() : `chat 流读断了：${String(cause)}`, {
      quiet,
      spent: got,
      say: ourDeadline(cause) ? ATTEMPT_TIMEOUT_SAY : undefined,
      interrupted: true,
    })
  }
  flush()
  if (!finish) throw llmFailure(502, 'chat 流没跑到终止事件就结束了', { quiet, spent: got, interrupted: true })
  const calls = [...parts.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]).filter((c) => c.name)
  if (!got) throw llmFailure(502, 'chat 流里一个字也没有', { quiet })
  return chatToRaw(text, calls, usage, finish)
}

/* ── 第三条口：Anthropic 原生 /v1/messages（2026-10-14 加）──────────────────────────────
   为什么要有它：claude-opus-5-5 在这台中转上两条老口都接不了工具 ——
   auto 转给「特惠」那条渠道，/responses 回 400「missing field `messages`」或挂死；
   /chat/completions 不带工具能答，带工具 400「tools.0: Input tag 'function' found using 'type'
   does not match any of the expected tags: 'advisor_20260301', 'bash_20250124'…」（OpenAI 格式的工具被原样塞给了 Anthropic）。
   同一把 key 走 /v1/messages、工具写成 Anthropic 的形状，2.4s / 2.8s 两次都调出了工具。
   做法和 chat 那条一模一样：会话历史照旧按 Responses 的项存，只在发出去前翻一次、收回来拼回 Responses 的形状。 */

/** Responses 的一段 content → Anthropic 的内容块。空文本块 Anthropic 会 400，一律不带 */
function anthropicBlocks(content: unknown): Record<string, unknown>[] {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : []
  const out: Record<string, unknown>[] = []
  for (const one of (content as Record<string, unknown>[] | undefined) ?? []) {
    const type = String(one.type ?? '')
    if (type === 'input_image') {
      const raw = one.image_url as unknown
      const url = typeof raw === 'string' ? raw : String((raw as { url?: unknown } | null)?.url ?? '')
      const m = /^data:([^;,]+);base64,(.*)$/s.exec(url)
      if (m) out.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } })
      else if (/^https?:\/\//i.test(url)) out.push({ type: 'image', source: { type: 'url', url } })
      continue
    }
    if (type === 'input_text' || type === 'output_text' || type === 'text') {
      const t = String(one.text ?? '')
      if (t) out.push({ type: 'text', text: t })
    }
  }
  return out
}

/**
 * 把一份 `/v1/responses` 的请求体翻译成 Anthropic `/v1/messages` 的。
 *
 * 几件必须照顾到的（Anthropic 比 chat 那条口严）：
 * - `instructions`（和历史里 system / developer 那几条）→ 顶层 `system`；
 * - `function_call` → 助手那一侧的 `tool_use` 块，`function_call_output` → 用户那一侧的 `tool_result` 块；
 *   **相邻同角色的并成一条**（连着几个工具结果、工具结果后面跟着附图，都在同一条用户消息里），
 *   而且 `tool_result` 要排在那条用户消息的最前面；
 * - 每个 `tool_use` 下一条必须有对应的 `tool_result`，没有的补一块「没有结果」，
 *   对不上号的 `tool_result` 改成一段文字 —— 否则整发 400，压缩 / 断点续跑留下的半截历史会把整条会话卡死；
 * - `reasoning` 和别的 Responses 独有的项整个丢掉（我们不开 thinking，也拿不到它的签名）；
 * - `max_tokens` 是必填；工具只翻 function 那种（web_search 这类内置工具没有对应写法，同 chat）；
 * - 提示缓存要自己标：工具表末尾、system、最后一条消息末尾各一个 `cache_control` 断点，
 *   不标的话每一轮三万多 token 全按原价。
 */
export function toAnthropicBody(b: Record<string, unknown>): Record<string, unknown> {
  type Block = Record<string, unknown>
  const sys: string[] = []
  if (b.instructions) sys.push(String(b.instructions))
  const msgs: { role: 'user' | 'assistant'; content: Block[] }[] = []
  const put = (role: 'user' | 'assistant', blocks: Block[]) => {
    if (!blocks.length) return
    const last = msgs[msgs.length - 1]
    if (last && last.role === role) last.content.push(...blocks)
    else msgs.push({ role, content: [...blocks] })
  }
  for (const it of (b.input as Block[] | undefined) ?? []) {
    const type = String(it.type ?? '')
    if (type === 'function_call') {
      let args: unknown = it.arguments
      if (typeof args === 'string') { try { args = args.trim() ? JSON.parse(args) : {} } catch { args = {} } }
      const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
      put('assistant', [{ type: 'tool_use', id: String(it.call_id ?? ''), name: String(it.name ?? ''), input }])
      continue
    }
    if (type === 'function_call_output') {
      const out = typeof it.output === 'string' ? it.output : JSON.stringify(it.output ?? '')
      put('user', [{ type: 'tool_result', tool_use_id: String(it.call_id ?? ''), content: out || '（空）' }])
      continue
    }
    if (type && type !== 'message') continue
    const role = String(it.role ?? 'user')
    const blocks = anthropicBlocks(it.content)
    if (role === 'system' || role === 'developer') {
      const t = blocks.filter((x) => x.type === 'text').map((x) => String(x.text)).join('\n')
      if (t) sys.push(t)
      continue
    }
    /* 助手那一侧只回放文字：图是「用户送进去的东西」，同 toChatBody */
    put(role === 'assistant' ? 'assistant' : 'user', role === 'assistant' ? blocks.filter((x) => x.type === 'text') : blocks)
  }

  /* 收口：配对 tool_use / tool_result，tool_result 排最前，开头必须是用户 */
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    if (m.role === 'user') {
      const prev = i > 0 && msgs[i - 1].role === 'assistant' ? msgs[i - 1] : null
      const ids = new Set((prev?.content ?? []).filter((x) => x.type === 'tool_use').map((x) => String(x.id)))
      m.content = m.content.map((x) => x.type === 'tool_result' && !ids.has(String(x.tool_use_id))
        ? { type: 'text', text: `［工具结果 ${String(x.tool_use_id)}］${String(x.content)}` }
        : x)
      m.content.sort((x, y) => Number(y.type === 'tool_result') - Number(x.type === 'tool_result'))
      continue
    }
    const ids = m.content.filter((x) => x.type === 'tool_use').map((x) => String(x.id))
    if (!ids.length) continue
    let next = msgs[i + 1]
    if (!next || next.role !== 'user') { next = { role: 'user', content: [] }; msgs.splice(i + 1, 0, next) }
    const have = new Set(next.content.filter((x) => x.type === 'tool_result').map((x) => String(x.tool_use_id)))
    const miss = ids.filter((id) => !have.has(id)).map((id) => ({ type: 'tool_result', tool_use_id: id, content: '（没有结果）' }))
    if (miss.length) next.content.unshift(...miss)
  }
  if (msgs[0]?.role === 'assistant') msgs.unshift({ role: 'user', content: [{ type: 'text', text: '（接着之前的对话）' }] })
  if (!msgs.length) msgs.push({ role: 'user', content: [{ type: 'text', text: '（继续）' }] })

  const eph = { type: 'ephemeral' }
  const last = msgs[msgs.length - 1].content
  if (last.length) last[last.length - 1] = { ...last[last.length - 1], cache_control: eph }
  const out: Record<string, unknown> = {
    model: b.model,
    max_tokens: Number(b.max_output_tokens) > 0 ? Number(b.max_output_tokens) : 4096,
    messages: msgs,
  }
  if (sys.length) out.system = [{ type: 'text', text: sys.join('\n\n'), cache_control: eph }]
  const fnTools = Array.isArray(b.tools) ? (b.tools as Block[]).filter((t) => t.type === 'function') : []
  if (fnTools.length) {
    out.tools = fnTools.map((t, i) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters ?? { type: 'object', properties: {} },
      ...(i === fnTools.length - 1 ? { cache_control: eph } : {}),
    }))
    const tc = b.tool_choice as unknown
    out.tool_choice = tc === 'required' ? { type: 'any' }
      : tc === 'none' ? { type: 'none' }
      : tc && typeof tc === 'object' && (tc as Block).name ? { type: 'tool', name: String((tc as Block).name) }
      : { type: 'auto' }
  }
  if (typeof b.temperature === 'number') out.temperature = b.temperature
  /* 思考档只翻 minimal 一档 → 关思考（同日实测这条渠道认 {type:'disabled'}：同一张图输出 94 → 7 token，答案不变）。
     别的档位交给渠道默认 —— Anthropic 的思考预算和 Responses 的档位不是一套刻度，硬对会编出一个数 */
  if ((b.reasoning as { effort?: string } | undefined)?.effort === 'minimal') out.thinking = { type: 'disabled' }
  return out
}

/**
 * chat 那条口带着工具被拒、拒的原话像是「这条渠道背后是 Anthropic、不认 OpenAI 的工具格式」。
 * 只认 2026-10-14 亲眼见过的那一句（opus-5.5 走 auto → 特惠），同 endpointRefused 的口径：没见过的不算。
 */
export function chatToolsRefused(status: number, detail: string): boolean {
  return status === 400 && /Input tag 'function' found using 'type'|expected tags: '(?:advisor|bash)_\d/i.test(detail)
}

/** Anthropic 的 usage → Responses 的。它的 input_tokens **不含**缓存读写，那两样单列；我们的 input 是总数 */
function anthropicUsage(u: Record<string, number>): Record<string, unknown> {
  const plain = u.input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0, write = u.cache_creation_input_tokens ?? 0
  return {
    input_tokens: plain + read + write,
    output_tokens: u.output_tokens ?? 0,
    input_tokens_details: { cached_tokens: read, cache_write_tokens: write },
  }
}

function anthropicToRaw(
  text: string,
  calls: { id: string; name: string; args: string }[],
  usage: Record<string, number> | null,
  stop: string,
): Record<string, unknown> {
  const output: Record<string, unknown>[] = calls.map((c) => ({ type: 'function_call', call_id: c.id, name: c.name, arguments: c.args || '{}' }))
  if (text) output.push({ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] })
  return {
    /* 同 chatToRaw：只有顶了 max_tokens 才算没答完，stop_reason 是 tool_use 的那一轮是正常结束 */
    status: stop === 'max_tokens' ? 'incomplete' : 'completed',
    ...(stop === 'max_tokens' ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    output,
    output_text: text,
    ...(usage ? { usage: anthropicUsage(usage) } : {}),
  }
}

/**
 * 收 `/v1/messages` 的流，交出 Responses 形状的那份回包。
 *
 * 事件：message_start（带输入用量）→ content_block_start（text / tool_use 带 id 和名字 / thinking）
 * → content_block_delta（text_delta / input_json_delta 一块块拼参数 / thinking_delta）→ content_block_stop
 * → message_delta（stop_reason、输出用量）→ message_stop。中间可能夹 ping，出错是一个 type:"error" 的事件。
 * 工具参数按块序号拼，认 index 不认顺序（同 chat）。
 */
export async function collectAnthropic(
  res: Response,
  quiet: boolean,
  onDelta?: (d: LlmDelta) => void,
  onProgress?: () => void,
): Promise<Record<string, unknown>> {
  const blocks = new Map<number, { kind: string; id: string; name: string; args: string; text: string }>()
  let usage: Record<string, number> | null = null
  let stop = ''
  let done = false
  let got = false
  let pendText = ''
  let pendReason = ''
  const noteUsage = (u: unknown) => {
    if (!u || typeof u !== 'object') return
    usage = usage ?? {}
    for (const [k, v] of Object.entries(u as Record<string, unknown>)) if (typeof v === 'number') usage[k] = v
  }
  const errStatus = (type: string) => /invalid_request/i.test(type) ? 400 : /authentication|permission/i.test(type) ? 401 : streamErrorStatus(type)
  const take = (j: Record<string, unknown>) => {
    const type = String(j.type ?? '')
    if (type === 'error') {
      const e = (j.error ?? {}) as { type?: string; message?: string }
      throw llmFailure(errStatus(String(e.type ?? '')), `流里回的错：${e.message ?? JSON.stringify(e)}`, { quiet, spent: got, interrupted: true })
    }
    if (type === 'message_start') { noteUsage((j.message as Record<string, unknown> | undefined)?.usage); return }
    if (type === 'message_delta') {
      const d = (j.delta ?? {}) as { stop_reason?: string }
      if (d.stop_reason) stop = String(d.stop_reason)
      noteUsage(j.usage)
      return
    }
    if (type === 'message_stop') { done = true; return }
    const i = Number(j.index ?? 0)
    if (type === 'content_block_start') {
      const cb = (j.content_block ?? {}) as Record<string, unknown>
      const input = cb.input && typeof cb.input === 'object' && Object.keys(cb.input).length ? JSON.stringify(cb.input) : ''
      /* 文字有时在块开始就一次给全、后面不再有 text_delta —— 也得算进正文、往外递 */
      const early = cb.type === 'text' && typeof cb.text === 'string' ? cb.text : ''
      blocks.set(i, { kind: String(cb.type ?? ''), id: String(cb.id ?? ''), name: String(cb.name ?? ''), args: input, text: early })
      if (early) { pendText += early; got = true; onProgress?.() }
      if (cb.type === 'tool_use') got = true
      return
    }
    if (type === 'content_block_delta') {
      const d = (j.delta ?? {}) as Record<string, unknown>
      const cur = blocks.get(i) ?? { kind: 'text', id: '', name: '', args: '', text: '' }
      if (d.type === 'text_delta' && typeof d.text === 'string' && d.text) {
        cur.text += d.text; pendText += d.text; got = true; onProgress?.()
      } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
        cur.args += d.partial_json; got = true; if (d.partial_json) onProgress?.()
      } else if (d.type === 'thinking_delta' && typeof d.thinking === 'string' && d.thinking) {
        pendReason += d.thinking; got = true; onProgress?.()
      }
      blocks.set(i, cur)
    }
  }
  const flush = () => {
    if (!onDelta) return
    if (pendText) { const t = pendText; pendText = ''; onDelta({ kind: 'text', text: t }) }
    if (pendReason) { const t = pendReason; pendReason = ''; onDelta({ kind: 'reasoning', text: t }) }
  }
  const finish = () => {
    const ordered = [...blocks.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1])
    const text = ordered.filter((b) => b.kind === 'text').map((b) => b.text).join('')
    const calls = ordered.filter((b) => b.kind === 'tool_use' && b.name).map((b) => ({ id: b.id, name: b.name, args: b.args }))
    return anthropicToRaw(text, calls, usage, stop)
  }

  if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const txt = await res.text()
    let json: Record<string, unknown>
    try {
      json = JSON.parse(txt) as Record<string, unknown>
    } catch {
      throw llmFailure(502, `messages 回包既不是 SSE 也不是 JSON：${txt.slice(0, 200)}`, { quiet })
    }
    const je = bodyError(json)
    if (je) throw llmFailure(errStatus(String((json.error as { type?: string }).type ?? je.code ?? '')), `正文里挂了 error：${je.message}`, { quiet })
    ;((json.content ?? []) as Record<string, unknown>[]).forEach((cb, i) => {
      blocks.set(i, { kind: String(cb.type ?? ''), id: String(cb.id ?? ''), name: String(cb.name ?? ''), args: cb.type === 'tool_use' ? JSON.stringify(cb.input ?? {}) : '', text: String(cb.text ?? '') })
    })
    stop = String(json.stop_reason ?? '')
    noteUsage(json.usage)
    const raw = finish()
    if (onDelta && raw.output_text) onDelta({ kind: 'text', text: String(raw.output_text) })
    return raw
  }

  let buf = ''
  const dec = new TextDecoder()
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '')
        buf = buf.slice(i + 1)
        if (!line.startsWith('data:')) continue
        const d = line.slice(5).trim()
        if (!d || d === '[DONE]') continue
        let j: Record<string, unknown>
        try { j = JSON.parse(d) as Record<string, unknown> } catch { continue }
        take(j)
      }
      flush()
    }
  } catch (cause) {
    if (cause instanceof LlmError) throw cause
    throw llmFailure(0, ourDeadline(cause) ? attemptTimeoutDetail() : `messages 流读断了：${String(cause)}`, {
      quiet,
      spent: got,
      say: ourDeadline(cause) ? ATTEMPT_TIMEOUT_SAY : undefined,
      interrupted: true,
    })
  }
  flush()
  if (!done && !stop) throw llmFailure(502, 'messages 流没跑到终止事件就结束了', { quiet, spent: got, interrupted: true })
  /*
   * 只想了、没出正文就顶了 max_tokens：照实交「没答完」，不当成空流去重试。
   * 2026-10-14 实测：这条渠道上的 opus-5.5 默认开着思考（思考内容不下发，只有空的 thinking 块），
   * 50 个 token 的额度全被它吃掉 —— 当成空流重试只会把同一件事再做 25 遍；
   * 交「没答完」上去，converse 会降到 minimal 再发一次，那一档在 toAnthropicBody 里是关思考。
   */
  if (!got && stop !== 'max_tokens') throw llmFailure(502, 'messages 流里一个字也没有', { quiet })
  return finish()
}

/* ── 第四条口：Gemini 原生 generateContent（2026-11-02 加）──────────────────────────────
   为什么要有它：高可用分组的 gemini-4-argon 只收 Gemini 原生协议 —— /chat/completions、/responses 连一句「你好」都回
   400「上游请求参数无效（cch_session_id …）」，同一把 key 走 /v1beta/models/<型号>:generateContent 2 秒回话；
   调工具、带工具结果多轮、流式、看图、我们 strict 的工具 schema 原样送都实测通了（.cache/relay-gemini-2026-11-02）。
   做法同 chat / anthropic 两条：会话历史照旧按 Responses 的项存，发出去前翻一次、收回来拼回 Responses 的形状。
   路径不在 /v1 下面（中转把 Gemini 原生口挂在根上），型号写在路径里；令牌照旧放 Bearer（实测这条口认）。 */

/** Gemini 原生口的地址：根路径 + /v1beta/models/<型号>:streamGenerateContent?alt=sse（探针用不流式的 generateContent） */
export function geminiUrl(model: string, stream = true, baseUrl = config.llm.baseUrl): string {
  const root = baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
  return `${root}/v1beta/models/${encodeURIComponent(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`
}

/** Responses 的一段 content → Gemini 的 parts。图只认 data: 那种（Gemini 的 fileData 只收它自己的文件地址），网址那种改成一句文字说明 */
function geminiParts(content: unknown): Record<string, unknown>[] {
  if (typeof content === 'string') return content ? [{ text: content }] : []
  const out: Record<string, unknown>[] = []
  for (const one of (content as Record<string, unknown>[] | undefined) ?? []) {
    const type = String(one.type ?? '')
    if (type === 'input_image') {
      const raw = one.image_url as unknown
      const url = typeof raw === 'string' ? raw : String((raw as { url?: unknown } | null)?.url ?? '')
      const m = /^data:([^;,]+);base64,(.*)$/s.exec(url)
      if (m) out.push({ inlineData: { mimeType: m[1], data: m[2] } })
      else if (url) out.push({ text: `［图：${url}］` })
      continue
    }
    if (type === 'input_text' || type === 'output_text' || type === 'text') {
      const t = String(one.text ?? '')
      if (t) out.push({ text: t })
    }
  }
  return out
}

/**
 * 把一份 `/v1/responses` 的请求体翻译成 Gemini 原生 `generateContent` 的。
 *
 * 几件必须照顾到的（都是对着这台中转真发出来的）：
 * - `instructions`（和历史里 system / developer 那几条）→ `systemInstruction`；
 * - `function_call` → 模型那一侧的 `functionCall` part（带 id），`function_call_output` → 用户那一侧的 `functionResponse` part，
 *   **要带同一个 id**：模型那轮的 functionCall 带了 id、回送时不带，整发 400（实测）。functionResponse 还得报工具名，按 call_id 从前面的调用里找；
 *   找不到名字的（压缩 / 断点续跑留下的半截）改成一段文字，缺结果的调用补一条「没有结果」—— 同 toAnthropicBody，不让半截历史卡死整条会话；
 * - 相邻同角色的并成一条，开头必须是用户；
 * - 思考签名（thoughtSignature）不回传：我们的历史里没地方存它，这台中转不带也收（同一段并行双工具调用，带 / 不带都回 200、答案一样）；
 * - 工具用 `parametersJsonSchema` 原样送 JSON Schema（我们 strict 的 type 数组、additionalProperties 实测都收）；
 * - 思考档：minimal / low → `thinkingLevel: 'low'`（这条渠道不收 'minimal'，回 400），别的档交给渠道默认。
 */
export function toGeminiBody(b: Record<string, unknown>): Record<string, unknown> {
  type Part = Record<string, unknown>
  const sys: string[] = []
  if (b.instructions) sys.push(String(b.instructions))
  const msgs: { role: 'user' | 'model'; parts: Part[] }[] = []
  const put = (role: 'user' | 'model', parts: Part[]) => {
    if (!parts.length) return
    const last = msgs[msgs.length - 1]
    if (last && last.role === role) last.parts.push(...parts)
    else msgs.push({ role, parts: [...parts] })
  }
  const names = new Map<string, string>()
  for (const it of (b.input as Part[] | undefined) ?? []) {
    const type = String(it.type ?? '')
    if (type === 'function_call') {
      let args: unknown = it.arguments
      if (typeof args === 'string') { try { args = args.trim() ? JSON.parse(args) : {} } catch { args = {} } }
      const id = String(it.call_id ?? '')
      names.set(id, String(it.name ?? ''))
      put('model', [{ functionCall: { ...(id ? { id } : {}), name: String(it.name ?? ''), args: args && typeof args === 'object' && !Array.isArray(args) ? args : {} } }])
      continue
    }
    if (type === 'function_call_output') {
      const id = String(it.call_id ?? '')
      const out = typeof it.output === 'string' ? it.output : JSON.stringify(it.output ?? '')
      const name = names.get(id)
      put('user', [name
        ? { functionResponse: { ...(id ? { id } : {}), name, response: { result: out || '（空）' } } }
        : { text: `［工具结果 ${id}］${out}` }])
      continue
    }
    if (type && type !== 'message') continue
    const role = String(it.role ?? 'user')
    const parts = geminiParts(it.content)
    if (role === 'system' || role === 'developer') {
      const t = parts.filter((x) => typeof x.text === 'string').map((x) => String(x.text)).join('\n')
      if (t) sys.push(t)
      continue
    }
    /* 助手那一侧只回放文字：图是「用户送进去的东西」，同 toChatBody */
    put(role === 'assistant' ? 'model' : 'user', role === 'assistant' ? parts.filter((x) => typeof x.text === 'string') : parts)
  }

  /* 收口：每个 functionCall 下一条用户消息里都要有同 id 的 functionResponse，缺的补「没有结果」；工具结果排在那条用户消息最前面 */
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    if (m.role !== 'model') continue
    const calls = m.parts.map((x) => x.functionCall as { id?: string; name?: string } | undefined).filter((c): c is { id?: string; name?: string } => Boolean(c))
    if (!calls.length) continue
    let next = msgs[i + 1]
    if (!next || next.role !== 'user') { next = { role: 'user', parts: [] }; msgs.splice(i + 1, 0, next) }
    const have = new Set(next.parts.map((x) => (x.functionResponse as { id?: string } | undefined)?.id).filter(Boolean))
    const miss = calls.filter((c) => c.id && !have.has(c.id)).map((c) => ({ functionResponse: { id: c.id, name: c.name, response: { result: '（没有结果）' } } }))
    if (miss.length) next.parts.unshift(...miss)
    next.parts.sort((x, y) => Number(Boolean(y.functionResponse)) - Number(Boolean(x.functionResponse)))
  }
  if (msgs[0]?.role === 'model') msgs.unshift({ role: 'user', parts: [{ text: '（接着之前的对话）' }] })
  if (!msgs.length) msgs.push({ role: 'user', parts: [{ text: '（继续）' }] })

  const gen: Record<string, unknown> = {}
  if (Number(b.max_output_tokens) > 0) gen.maxOutputTokens = Number(b.max_output_tokens)
  if (typeof b.temperature === 'number') gen.temperature = b.temperature
  const effort = (b.reasoning as { effort?: string } | undefined)?.effort
  if (effort === 'minimal' || effort === 'low') gen.thinkingConfig = { thinkingLevel: 'low' }
  const out: Record<string, unknown> = { contents: msgs, ...(Object.keys(gen).length ? { generationConfig: gen } : {}) }
  if (sys.length) out.systemInstruction = { parts: [{ text: sys.join('\n\n') }] }
  const fnTools = Array.isArray(b.tools) ? (b.tools as Part[]).filter((t) => t.type === 'function') : []
  if (fnTools.length) {
    out.tools = [{ functionDeclarations: fnTools.map((t) => ({
      name: t.name, description: t.description, parametersJsonSchema: t.parameters ?? { type: 'object', properties: {} },
    })) }]
    const tc = b.tool_choice as unknown
    out.toolConfig = { functionCallingConfig: tc === 'required' ? { mode: 'ANY' }
      : tc === 'none' ? { mode: 'NONE' }
      : tc && typeof tc === 'object' && (tc as Part).name ? { mode: 'ANY', allowedFunctionNames: [String((tc as Part).name)] }
      : { mode: 'AUTO' } }
  }
  return out
}

/** Gemini 的 usageMetadata → Responses 的。思考的 token 单列（thoughtsTokenCount），按输出算钱，并进 output；缓存读那一截记进 cached_tokens */
function geminiUsage(u: Record<string, number>): Record<string, unknown> {
  return {
    input_tokens: u.promptTokenCount ?? 0,
    output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
    input_tokens_details: { cached_tokens: u.cachedContentTokenCount ?? 0 },
    ...(u.thoughtsTokenCount ? { output_tokens_details: { reasoning_tokens: u.thoughtsTokenCount } } : {}),
  }
}

/**
 * 收 Gemini `streamGenerateContent?alt=sse` 的流，交出 Responses 形状的那份回包。
 *
 * 每个 data 块是一份完整的 GenerateContentResponse：candidates[0].content.parts 里是这一截的文字 / 整个 functionCall（参数一次给全，不分块拼），
 * 用量每块都带、是累计数（取最后一份），最后一块带 finishReason。思考内容我们不要（不开 includeThoughts），带 thought:true 的 part 只当进度。
 * 出错是一个带 error 的块；finishReason 是 SAFETY / PROHIBITED_CONTENT 这类又一个字没有的，照原因报错，不当成空流重试。
 */
export async function collectGemini(
  res: Response,
  quiet: boolean,
  onDelta?: (d: LlmDelta) => void,
  onProgress?: () => void,
): Promise<Record<string, unknown>> {
  let text = ''
  let pend = ''
  const calls: { id: string; name: string; args: string }[] = []
  let usage: Record<string, number> | null = null
  let finish = ''
  let got = false
  const take = (j: Record<string, unknown>) => {
    const je = bodyError(j)
    if (je) {
      /* Gemini 的错：code 是 HTTP 那种数字，status 是 INVALID_ARGUMENT / RESOURCE_EXHAUSTED 这类；中转自己的是 OpenAI 那种字串 */
      const code = String(je.code ?? ''), st = String((j.error as { status?: unknown }).status ?? '')
      const status = /^\d{3}$/.test(code) ? Number(code)
        : /INVALID_ARGUMENT|FAILED_PRECONDITION|invalid_request/i.test(st + code) ? 400
        : /RESOURCE_EXHAUSTED/i.test(st) ? 429 : streamErrorStatus(code)
      throw llmFailure(status, `流里回的错：${je.message}`, { quiet, spent: got, interrupted: true })
    }
    const cand = ((j.candidates ?? []) as Record<string, unknown>[])[0]
    if (cand) {
      for (const p of (((cand.content ?? {}) as { parts?: Record<string, unknown>[] }).parts ?? [])) {
        if (p.thought === true) { onProgress?.(); continue }
        const fc = p.functionCall as { id?: string; name?: string; args?: unknown } | undefined
        if (fc?.name) {
          calls.push({ id: String(fc.id || `call_${randomUUID().slice(0, 12)}`), name: fc.name, args: JSON.stringify(fc.args ?? {}) })
          got = true; onProgress?.()
          continue
        }
        if (typeof p.text === 'string' && p.text) { text += p.text; pend += p.text; got = true; onProgress?.() }
      }
      if (cand.finishReason) finish = String(cand.finishReason)
    }
    const u = j.usageMetadata as Record<string, unknown> | undefined
    if (u && typeof u === 'object') {
      usage = {}
      for (const [k, v] of Object.entries(u)) if (typeof v === 'number') usage[k] = v
    }
  }
  const flush = () => { if (onDelta && pend) { const t = pend; pend = ''; onDelta({ kind: 'text', text: t }) } }
  const raw = () => {
    const output: Record<string, unknown>[] = calls.map((c) => ({ type: 'function_call', call_id: c.id, name: c.name, arguments: c.args || '{}' }))
    if (text) output.push({ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] })
    return {
      /* 同 chatToRaw：只有顶了额度才算没答完 */
      status: finish === 'MAX_TOKENS' ? 'incomplete' : 'completed',
      ...(finish === 'MAX_TOKENS' ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
      output,
      output_text: text,
      ...(usage ? { usage: geminiUsage(usage) } : {}),
    }
  }

  if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const txt = await res.text()
    let json: unknown
    try { json = JSON.parse(txt) } catch { throw llmFailure(502, `generateContent 回包既不是 SSE 也不是 JSON：${txt.slice(0, 200)}`, { quiet }) }
    /* 不加 alt=sse 的流式口回的是一个块数组；非流式口回一个对象 —— 两种都收 */
    for (const j of Array.isArray(json) ? json : [json]) take(j as Record<string, unknown>)
  } else {
    let buf = ''
    const dec = new TextDecoder()
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true })
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).replace(/\r$/, '')
          buf = buf.slice(i + 1)
          if (!line.startsWith('data:')) continue
          const d = line.slice(5).trim()
          if (!d || d === '[DONE]') continue
          let j: Record<string, unknown>
          try { j = JSON.parse(d) as Record<string, unknown> } catch { continue }
          take(j)
        }
        flush()
      }
    } catch (cause) {
      if (cause instanceof LlmError) throw cause
      throw llmFailure(0, ourDeadline(cause) ? attemptTimeoutDetail() : `generateContent 流读断了：${String(cause)}`, {
        quiet, spent: got, say: ourDeadline(cause) ? ATTEMPT_TIMEOUT_SAY : undefined, interrupted: true,
      })
    }
  }
  flush()
  if (!got && finish && finish !== 'STOP' && finish !== 'MAX_TOKENS') {
    throw llmFailure(400, `Gemini 没出内容就停了（finishReason ${finish}）：多半是内容被它的安全策略拦下，原样重发还会被拦`, { quiet })
  }
  if (!got && finish !== 'MAX_TOKENS') throw llmFailure(502, finish ? 'generateContent 流里一个字也没有' : 'generateContent 流没跑到结束就断了', { quiet, interrupted: !finish })
  return raw()
}

export interface LlmRetry {
  /** 接下来要发的是第几次（第一次不算重试，所以最小是 2） */
  attempt: number
  maxAttempts: number
  elapsedMs: number
  maxWaitMs: number
  delayMs: number
  status: number
}

const LLM_RETRY_TOTAL_MS = Math.max(60_000, Number(process.env.LLM_RETRY_TOTAL_MS ?? 10 * 60_000))
// 5xx 单发常会自己挂到约 120 秒，25 发通常跑不满；429 会很快返回，需要更多退避次数
// 才能真正用满 10 分钟总等待窗口，而不是 2+4+8+16 秒后就提前认输。
const LLM_RETRY_MAX_ATTEMPTS = Math.max(1, Number(process.env.LLM_RETRY_MAX_ATTEMPTS ?? 25))
const LLM_RETRY_BASE_DELAY_MS = Math.max(10, Number(process.env.LLM_RETRY_BASE_DELAY_MS ?? 2_000))
/**
 * 一次请求（含首包和流读取）不能独占整个总重试窗口。中转已知约 120 秒
 * 会主动回 5xx；如果它只回 headers 后静默，这个上限也能让下一次尝试及时开始。
 *
 * **2026-09-17 从 120 秒抬到 180 秒。** 抬它是配角，主角是同一天
 * `LlmError.reasoningOnly` 那一改 —— 120 秒这个数本身没什么错，错在撞上它之后
 * 一次都不重试。两件事要一起看才讲得通：
 *
 * 当天用户连着两轮被「连不上模型服务」打断。翻账本：媞米（grok-4.6）当天成功 104 发，
 * **均 13.6 秒、最慢 44 秒，没有一发超过 60 秒** —— 线路好好的。
 * 裸测把另一半挖出来了：中转里混着少数卡死的渠道，撞上就一路哑到 **~125 秒**
 * 被上游 524 掐断（复现四次：126.1s / 125.7s / 125.6s / 121.4s）。
 * 也就是**双峰**：要么 13.6 秒，要么 125 秒死，中间没有东西。
 * 线上那次分秒对得上：预留 14:37:05.550、退款 14:39:05.552，差 **120.002 秒**，
 * 正好是我们自己这道表 —— 我们比上游早 5 秒动手，把一个本该由 524 暴露、
 * 本该重试换渠道的故障，变成了自己掐死的一次性失败。
 *
 * 所以 180 秒是这么定的，两头都要够：
 * - **下界**得让上游那道 ~125 秒的墙先说话。524 是明确的 5xx、带 request id，
 *   比我们盲掐一刀好追，也走得进重试圈。
 * - **上界**不能大到让用户干等。当天最慢的成功发是 44 秒，180 秒留了 4 倍余量，
 *   慢一点的正常发不会被误杀，而总窗口仍是 10 分钟、够跑三发。
 *
 * 上游哪天又变了，改 `LLM_ATTEMPT_TIMEOUT_MS` 就行，不用动代码。
 */
const LLM_ATTEMPT_TIMEOUT_MS = Math.max(100, Number(process.env.LLM_ATTEMPT_TIMEOUT_MS ?? 180_000))

/*
 * **回传历史时，有的上游不认模型自己吐出来的那几栏。**（2026-10-20）
 * 高可用线路每发随机转一家上游。17:42 起它把 gpt-6.1-sol 转到一家严格的（请求号 0217… 那种），
 * 回 400 `json: unknown field "logprobs"` —— 那一栏是上一轮输出里自带的（output_text 的 logprobs:[]），
 * 全库近 7 天 5924 条历史都带着，别的上游一直照收。400 在下面被当成确定性错误、不重试，
 * 剧本那条会话两次「继续」都秒退，还被说成「账户或线路不可用」。用户：不换分组，就在高可用上解决。
 *
 * 所以两件：`logprobs` 一律不回传（它只是输出的附带信息，删了什么都不影响）；
 * 别的栏（phase 等，真 OpenAI 那头有用）不一刀切 —— 哪家上游明说不认哪一栏，这一次请求里才删掉它、立刻重发，不算一发失败。
 * 只动消息本身和它 content 里那一层，骨架栏永远不删；一次请求最多学 8 栏，防打转。
 */
const ALWAYS_STRIP_INPUT = ['logprobs']
const NEVER_STRIP_INPUT = new Set(['type', 'role', 'content', 'id', 'text', 'call_id', 'output', 'name', 'arguments', 'image_url', 'file_id'])
export function stripInputFields(body: Record<string, unknown>, keys: ReadonlySet<string>): void {
  if (!Array.isArray(body.input) || !keys.size) return
  const clean = (o: unknown): unknown => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return o
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) if (!keys.has(k)) out[k] = v
    return out
  }
  body.input = body.input.map((item) => {
    const it = clean(item) as Record<string, unknown> | unknown
    if (it && typeof it === 'object' && Array.isArray((it as Record<string, unknown>).content)) {
      (it as Record<string, unknown>).content = ((it as Record<string, unknown>).content as unknown[]).map(clean)
    }
    return it
  })
}
/** 上游这句 400 是不是「输入里有一栏我不认」，是的话回那一栏的名字（骨架栏不算） */
export function unknownInputField(status: number, detail: string): string | null {
  if (status !== 400) return null
  const m = /unknown field \\?"([A-Za-z_][\w]*)\\?"/i.exec(String(detail ?? ''))
  return m && !NEVER_STRIP_INPUT.has(m[1]!) ? m[1]! : null
}
/**
 * 同一条线路连挂几发就换一条。**2 是「一次可能是抖动，两次就是这条线不行了」。**
 *
 * 为什么换线路真的能救：中转的**渠道是由令牌所属分组绑定的，请求侧指定不了** ——
 * 换一把分组令牌就是换一池上游渠道。
 *
 * 2026-09-16 数的两组真数：
 *
 * 1. **失败是成片地砸下来的，不是零散抖动。** 生成那一侧留着原话（`artifacts.error`）：
 *    2026-08-25 有 17 单是同一个型号在同一个分组上
 *    `No available channel for gemini-3-pro-image-preview under group default`，
 *    横跨 14:05–18:26 四个多小时。那四个小时里在同一条线上退避 25 发、等满十分钟，
 *    一发都不会成 —— 而别的分组当时是好的。
 *    （这是**生成网关**的记录，不是文本中转的；文本那一侧失败了不落库，拿不到原话。
 *    它证的是「一整个分组的池子会塌」这个形状成立，不是证它在文本这条路上发生过。）
 * 2. **文本这条路也在彻底失败，而且大头正好在换得动的那个分组上。**
 *    近 14 天 2609 次画布 Agent 请求里有 28 次是重试圈跑穿了、用户什么都没拿到
 *    （`agent_charges.reason='failed_usage_unknown'`，1.07%），按分组分：
 *    **auto 19 / 高可用 5 / default 4**。auto 和 default 这 23 次都换得到更便宜的高可用；
 *    剩下 5 次主线路已经是最便宜的那条，按下面 `pickCheaperGroup` 的规矩不换。
 *
 * 配 0 就是关掉整套，退回「死等一条线」的老行为。
 */
const LLM_ROUTE_FAILS = Math.max(0, Number(process.env.LLM_ROUTE_FAILS ?? 2))

/**
 * 主线路挂够数之后换哪条。**只往「不比现在贵」的线上换，认不出倍率的一律不换。**
 *
 * 换线会真的改用户被扣的点数 —— `pricing()` 在重试圈内、按分组取 `groupRatio`，
 * 那个数直接乘进 `costYuan`，再乘 `pointsPerYuan` 就是账单。
 * 我们手上这三个分组的倍率差 6.7 倍（2026-09-16 实取 /api/pricing：auto 1 / default 1 / 高可用 0.15），
 * 所以「往贵的换」等于**让用户替我们的线路故障买单**，一次都不行。
 *
 * 代价是：主线路已经是最便宜的那条（高可用）时没得换，行为跟今天一模一样。
 * 这是故意的 —— 宁可这一发照旧在原地重试，也不能悄悄按 6.7 倍收费。
 * 真实分布里绝大多数画布会话跑在 default(1.0) 上，换到高可用(0.15) 是**更便宜**，
 * 覆盖得到；剩下那几条最便宜的本来也最不容易塌。
 *
 * 倍率来自 `groupRatios`，由第一发的 `pricing()` 灌进来。所以这个判断是**现算的**，
 * 不能在进门时把队列排死 —— 进门那一刻表还是空的，全是 undefined，等于没有护栏。
 */
export function pickCheaperGroup(
  primary: string,
  candidates: string[],
  ratios: Map<string, number>,
  tried: Set<string> = new Set([primary]),
  /**
   * 这个型号在主线路上**真正被收的**倍率（pricing() 的 groupRatio）。主线路是 auto 时它不是 auto 的 1，
   * 是中转转去的那个分组的（opus-5.5 / gpt-5.6-sol 落特惠 0.03）—— 拿 1 去比，会把「换到高可用 0.15」当成更便宜，
   * 2026-10-14 opus-5.5 就这么换过去过一次。不传就退回分组本身的倍率。
   */
  primaryCap?: number,
): string | undefined {
  const cap = primaryCap ?? ratios.get(primary)
  if (cap === undefined) return undefined
  return candidates
    .filter((g) => !tried.has(g) && (ratios.get(g) ?? Number.POSITIVE_INFINITY) <= cap)
    .sort((a, b) => ratios.get(a)! - ratios.get(b)!)[0]
}

const nextGroup = (primary: string, tried: Set<string>, primaryCap?: number) =>
  pickCheaperGroup(primary, Object.keys(config.llm.agentGroupKeys), groupRatios, tried, primaryCap)

/** 等退避时间，但用户点停止时立刻醒，不让停止按钮挂在 setTimeout 上。 */
async function retryDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, ms)
    const abort = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    function done() {
      signal?.removeEventListener('abort', abort)
      resolve()
    }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

/**
 * 把一次 fetch 同「用户停止」和 10 分钟总死线绑在一起。
 * 上游现在通常会在 120 秒回 504，但不能假定它永远会主动断。
 */
function boundedSignal(parent: AbortSignal | undefined, remainingMs: number, idleMs?: number): {
  signal: AbortSignal
  cleanup: () => void
  progress: () => void
} {
  const controller = new AbortController()
  const abort = () => controller.abort(parent?.reason)
  if (parent?.aborted) abort()
  else parent?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(new DOMException(ATTEMPT_DEADLINE_REASON, 'TimeoutError')), remainingMs)
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const progress = () => {
    if (!idleMs || controller.signal.aborted) return
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => controller.abort(new DOMException(ATTEMPT_DEADLINE_REASON, 'TimeoutError')), idleMs)
  }
  progress()
  return {
    signal: controller.signal,
    progress,
    cleanup: () => {
      clearTimeout(timer)
      clearTimeout(idleTimer)
      parent?.removeEventListener('abort', abort)
    },
  }
}

/**
 * 只打 gpt-5.6-sol；未产生任何输出的网络错误 / 5xx 在同一个模型上等和重试。
 *
 * 为什么不是把单发 timeout 改成十分钟：中转前面的代理约 120 秒就会回 504，调用方控制不了。
 * 所以总窗口 10 分钟、最多 25 发，退避 2/4/8/16/30… 秒；某一发已经收到 output item
 * 就不重试，401/403/请求格式错/额度耗尽也不重试。429 没产生输出也没计费，照同一套退避。
 * stream: true 仍然在这里统一加。
 */
async function sendWithRetry(
  build: (p: LlmPricing) => Record<string, unknown>,
  signal: AbortSignal | undefined,
  onRetry?: (info: LlmRetry) => void,
  /**
   * 这一发走哪个底座。不传 = 全局默认（`config.llm.model`）——
   * 拉片、剧本、分镜那条路一直是这样，别动。
   * 传了 = 画布 Agent 的会话选了哪位助手（`config.llm.agents`），
   * **价目表也跟着按这个模型取**，否则会拿甲的价算乙的账。
   */
  modelOverride?: string,
  /** 画布助手选的真实中转分组；同型号在不同分组下的线路缓存必须分开。 */
  groupOverride?: string,
  /** 流式增量往外递。不传 = 照旧缓完再回（拉片、剧本那条路都不需要边打边看） */
  onDelta?: (d: LlmDelta) => void,
  retryUncommitted = false,
  /**
   * 单发等待按「多久没有新输出」算，不按「这一发总共跑了多久」算。
   * 给一次要吐很长一段结构化结果的调用用（拆剧本、合成提示词）：它们正常就要 80–440 秒
   * （库里 script 产物实测），按总时长 180 秒一刀切的话，超过 3 分钟的正常发全被掐死 ——
   * 2026-09-24 两发脚本生成都死在整 180 秒。只要还在出字就接着等，真哑了 180 秒才掐。
   */
  idleOnly = false,
): Promise<{ raw: Record<string, unknown>; p: LlmPricing } & LlmTiming> {
  const model = modelOverride || config.llm.model
  const started = Date.now()
  /*
   * **每条路都能换线路。** 不传分组的（拉片 / 剧本 / 提示词扩写）就跟着
   * 画布 Agent 的默认分组走 —— 见 routeFor 的注释：那把令牌本来就在那个分组上，
   * 原来不让它换线的唯一理由（名字和令牌错位）2026-09-16 已经拆掉了。
   */
  const primary = groupOverride || config.llm.agentGroup
  const canFailover = channelOf('llm') === 'custom' && LLM_ROUTE_FAILS > 0
  /** 这一发已经试过的分组，换线时只从没试过的里面挑 */
  const tried = new Set<string>([primary])
  /** 当前走哪条线。换线之后 pricing / wire 缓存都跟着换，它们是按分组分桶的 */
  let group: string = primary
  /** 当前这条线连挂了几发。换线就清零（跑成了直接 return，不用清） */
  let routeFails = 0
  /** 退避指数从第几发开始算。换线路要重新从 2 秒起步，不能背着旧线路攒下的 30 秒走 */
  let backoffFrom = 0
  let route = routeFor(group)
  // 一次调用一把键；发布 / 限流的安全重试复用它，网络断线绝不换键重发。
  const sourceKey = `oss-llm-${randomUUID()}`
  /* 这个模型在 /responses 上被拒过一次就不再试第二次（本进程内 30 分钟） */
  let switched = false
  /* 同上，chat → anthropic 那一跳 */
  let switchedChat = false
  /* 这个型号在主线路上真正被收的倍率，换线护栏拿它比（见 pickCheaperGroup 的 primaryCap） */
  let primaryCap: number | undefined
  /* 这一发有没有已经吐过字。吐过又要重发，就得先叫调用方把那截扔掉 */
  let streamed = false
  const relay = onDelta
    ? (d: LlmDelta) => { if (d.kind !== 'reset') streamed = true; onDelta(d) }
    : undefined
  let last: LlmError | undefined
  let wire: Wire = 'responses'
  /* 这一发真发出去的思考档（见 settleEffort），被拒时判「是不是 minimal 的锅」要用 */
  let sentEffort: string | undefined
  /** 这一次请求回传历史时要删掉的栏（见 stripInputFields）：logprobs 一律删，别的等上游明说不认才加 */
  const stripInput = new Set<string>(ALWAYS_STRIP_INPUT)
  for (let attempt = 1; attempt <= LLM_RETRY_MAX_ATTEMPTS; attempt++) {
    const remaining = LLM_RETRY_TOTAL_MS - (Date.now() - started)
    if (remaining <= 0) break
    // 每次尝试都使用独立上限，同时受总重试死线约束；用户 signal 仍可随时取消。
    const bounded = retryUncommitted || idleOnly
      ? boundedSignal(signal, remaining, LLM_ATTEMPT_TIMEOUT_MS)
      : boundedSignal(signal, Math.min(remaining, LLM_ATTEMPT_TIMEOUT_MS))
    route = routeFor(group)
    try {
      // Source pricing enforces its contract; custom pricing is optional metadata.
      const p = await pricing(model, false, group, bounded.signal)
      if (group === primary) primaryCap = p.groupRatio
      wire = wireOf(model, group)
      if (route.viaSource && (wire === 'anthropic' || wire === 'gemini')) throw finalError('源站暂不支持 Anthropic / Gemini 原生协议，请选择源站开放的对话模型', 400)
      const body = build(p)
      if (route.viaSource) {
        const hasImage = (value: unknown): boolean => Array.isArray(value) ? value.some(hasImage) : !!value && typeof value === 'object' && (['input_image', 'image_url'].includes(String((value as Record<string, unknown>).type)) || Object.values(value).some(hasImage))
        if (hasImage(body.input) && !cachedSourceModels().find(m => m.id === p.model)?.vision) throw finalError('源站暂不支持此模型的视觉能力声明，不能确认可用于识图', 400)
      }
      stripInputFields(body, stripInput)
      sentEffort = settleEffort(model, body)
      let res: Response
      try {
        const requestBody = wire === 'chat'
          ? { ...toChatBody(body), stream: true, stream_options: { include_usage: true } }
          : wire === 'anthropic' ? { ...toAnthropicBody(body), stream: true }
          : wire === 'gemini' ? toGeminiBody(body) : { ...body, stream: true }
        res = route.viaSource
          ? await sourceLlm(wire as 'chat' | 'responses', requestBody, { signal: bounded.signal, idempotencyKey: sourceKey })
          : await fetch(wireUrl(wire, model, route.baseUrl), {
          // 源站那条不跟跳转：skey 只发往配置的那一个主机
          redirect: route.viaSource ? 'manual' : 'follow',
          method: 'POST',
          headers: {
            Authorization: `Bearer ${route.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'text/event-stream, application/json',
            ...(wire === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}),
          },
          body: JSON.stringify(requestBody),
          signal: bounded.signal,
        })
      } catch (cause) {
        if (cause instanceof SourceError) throw sourceLlmError(cause)
        // 包括用户按取消（AbortError）。一个字节都没回来 = 不认为烧过 token
        throw llmFailure(0, String(cause), { quiet: signal?.aborted === true })
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw route.viaSource ? sourceFailure(res, text) : llmFailure(res.status,
          safeLlmDetail(text, route.apiKey).slice(0, 500),
          { requestId: safeLlmDetail(res.headers.get('x-request-id') ?? '', route.apiKey).slice(0, 120) })
      }
      const raw = wire === 'chat'
        ? await collectChat(res, signal?.aborted === true, relay, bounded.progress)
        : wire === 'anthropic'
          ? await collectAnthropic(res, signal?.aborted === true, relay, bounded.progress)
          : wire === 'gemini'
            ? await collectGemini(res, signal?.aborted === true, relay, bounded.progress)
            : await collectResponse(res, signal?.aborted === true, relay, bounded.progress)
      /* 带上「等了多久」：这一行是决定 LLM_RETRY_TOTAL_MS 该不该缩的**唯一**数据源。
         失败那侧（模型线路连续超时）会落库、看得见，成功这侧只在日志里。
         没有耗时的话只知道「救回来了」，不知道用户为此坐了 20 秒还是 8 分钟 ——
         而这两种情况对「10 分钟是不是太长」给出的答案正好相反。 */
      if (attempt > 1) console.log(`[llm] ${model} 等到第 ${attempt} 发跑成了（共等 ${Math.round((Date.now() - started) / 1000)}s，线路「${route.groupName}」）`)
      recordModelTest(route, testModelId(model, route.viaSource), wire, true)
      return { raw, p, latencyMs: Date.now() - started, attempts: attempt, routeGroup: route.groupName,
        ...(retryUncommitted ? {cacheDiagnostics:cacheDiagnostics(body,wire)} : {}) }
    } catch (err) {
      const e = err instanceof LlmError ? err : new LlmError(String(err), 0)
      last = e
      // 用户停止优先于所有恢复策略。
      if (signal?.aborted) throw e
      if (e.status === 401 || permanentModelRejection(e.status, e.detail || e.message) || channelOutage(e.detail || e.message)
        || ['model_temporarily_unavailable', 'model_not_available', 'channel_unavailable'].includes(e.sourceCode)) recordModelTest(route, testModelId(model, route.viaSource), wire, false)
      // 源站会继续读完断线请求并结算；通用 Agent 恢复逻辑不能把它再收费一次。
      if (route.viaSource && !e.sourceRetryable) throw e
      // 源站说了别重发（402 / 401 / 403 / 模型没开…）：一发都不重试，原话交给界面
      if (e.final) throw e
      /*
       * **这个型号不收 minimal 思考档：记下来，改发 low，不算这一发失败。**（见 noMinimalEffort）
       * 必须排在 retryable 之前：那两句被当成瞬时故障，原样重发只会一直被拒。
       */
      /* 这家上游不认输入里的某一栏：这次请求删掉它、立刻重发，不算一发失败（见 stripInputFields） */
      const unknownField = unknownInputField(e.status, e.detail || e.message)
      if (unknownField && !stripInput.has(unknownField) && stripInput.size < ALWAYS_STRIP_INPUT.length + 8) {
        stripInput.add(unknownField)
        if (streamed) { streamed = false; onDelta?.({ kind: 'reset' }) }
        console.log(`[llm] ${model} 线路「${group}」有上游不认输入里的 ${unknownField}，这次去掉它重发`)
        attempt--
        continue
      }
      if (sentEffort === 'minimal' && !noMinimalEffort.has(model) && MINIMAL_REFUSED.test(e.detail || e.message)) {
        noMinimalEffort.add(model)
        if (streamed) { streamed = false; onDelta?.({ kind: 'reset' }) }
        console.log(`[llm] ${model} 不收 minimal 思考档（${e.status}），改用 low 重发`)
        attempt--
        continue
      }
      /*
       * **敲错门了，换一扇再敲，不算这一发失败。**
       *
       * 这几句原话（not implemented / Agent capabilities are not enabled / agent_api_metadata）
       * 在 retryable 那边全是「确定性错误、别重发」——
       * 对同一条口来说这是对的，换条口就不是了。所以这一判必须排在 retryable 之前，
       * 否则 claude / glm / deepseek 一族永远走不到第二扇门。
       *
       * **「可用渠道不存在」不在这张单子里了**（2026-09-03 摘的，见 `endpointRefused`）：
       * 那是瞬时故障，该往下掉进 retryable 等一等，不该换口。
       * attempt-- 是不让它吃掉一次重试额度：换口不是「上游忙」，不该算进那 25 发里。
       */
      /* 价目表那一层的 404 不算「这条口拒了这个模型」——它没发到口上（见 LlmError.pricingGap） */
      if (wire === 'responses' && !switched && !e.pricingGap && endpointRefused(e.status, e.detail || e.message)) {
        switched = true
        noteWire(model, 'chat', group)
        if (streamed) { streamed = false; onDelta?.({ kind: 'reset' }) }
        console.log(`[llm] ${model} 在 /responses 上被拒（${e.status}），改走 /chat/completions`)
        attempt--
        continue
      }
      /* chat 这扇门也不对：工具格式被 Anthropic 那头拒了 → 换 Anthropic 原生口（见 chatToolsRefused）。
         后台保存时探针已经把这类型号钉在 anthropic 上，这一支兜的是线路缓存过期 / 重启后头一发 */
      // 源站没有 /v1/messages（Anthropic 原生口），PopxTV 渠道下不往那扇门换
      if (wire === 'chat' && !route.viaSource && !switchedChat && !e.pricingGap && chatToolsRefused(e.status, e.detail || e.message)) {
        switchedChat = true
        noteWire(model, 'anthropic', group)
        if (streamed) { streamed = false; onDelta?.({ kind: 'reset' }) }
        console.log(`[llm] ${model} 在 /chat/completions 上工具格式被拒（${e.status}），改走 /messages`)
        attempt--
        continue
      }
      // Only the Agent executor opts in: its tools execute AFTER converse
      // returns, never from deltas. Retry the unchanged input checkpoint,
      // discard the partial response, and keep previous tool results intact.
      // Other callers retain the conservative no-retry-after-output rule.
      const safeCheckpointRetry = retryUncommitted && e.interrupted
        && (e.status === 0 || e.status === 429 || e.status >= 500)
        && !deterministicRequestError(e.status, e.detail)
        && !/usage limit|insufficient_quota|credit_balance|spend_limit|quota/i.test(e.detail)
      if (!e.retryable && !safeCheckpointRetry) throw e
      // 要重发了：把上一发已经吐出去的半句作废，否则两份会接成一段
      if (streamed) { streamed = false; onDelta?.({ kind: 'reset' }) }

      /*
       * **这条线连挂够数了就换一条，而且不退避、立刻试。**
       *
       * 不退避是这件事的全部价值所在：一整个分组的渠道池塌掉时，在原地等
       * 2/4/8/16/30 秒只是把十分钟填满，换一条线可能第一发就通。
       * 退避指数也跟着从新线路重新起步（`backoffFrom`）—— 否则新线一失败
       * 就直接背上旧线攒下的 30 秒，等于新线没得到公平的机会。
       *
       * 换线不跳过 attempt 计数：它是一次真的请求，该占那 25 发里的一发。
       * `switched` 清零是因为「在 /responses 上被拒」是**按分组**的结论，换了分组不作数。
       */
      routeFails++
      const alt = canFailover && routeFails >= LLM_ROUTE_FAILS ? nextGroup(primary, tried, primaryCap) : undefined
      if (alt) {
        console.log(`[llm] ${model} 线路「${group}」连挂 ${routeFails} 发（${e.status}），改走「${alt}」`)
        tried.add(alt)
        group = alt
        routeFails = 0
        switched = false
        switchedChat = false
        backoffFrom = attempt
        continue
      }

      const elapsedMs = Date.now() - started
      const delayMs = Math.max(e.retryAfterMs, Math.min(LLM_RETRY_BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1 - backoffFrom), 30_000))
      if (attempt >= LLM_RETRY_MAX_ATTEMPTS || elapsedMs + delayMs >= LLM_RETRY_TOTAL_MS) break
      console.log(`[llm] ${model} 第 ${attempt} 发瞬时失败（${e.status}），${delayMs / 1000}s 后继续等`)
      onRetry?.({
        attempt: attempt + 1,
        maxAttempts: LLM_RETRY_MAX_ATTEMPTS,
        elapsedMs,
        maxWaitMs: LLM_RETRY_TOTAL_MS,
        delayMs,
        status: e.status,
      })
      await retryDelay(delayMs, signal)
    } finally {
      bounded.cleanup()
    }
  }
  const elapsedMin = Math.max(1, Math.round((Date.now() - started) / 60_000))
  const message = last?.routingTransition
    ? `模型服务持续返回模型或渠道不可用（HTTP ${last.status}），已等待约 ${elapsedMin} 分钟；当前进度已保留，请核对模型、Key 权限及渠道状态`
    : `模型线路连续超时，已经替你等了约 ${elapsedMin} 分钟，先停在这里；稍后可以接着这条会话继续`
  throw new LlmError(
    message,
    last?.status ?? 504,
    last?.spent ?? false,
    last?.detail ?? '',
    true,
  )
}

/**
 * 打一发 `/v1/responses`，回文字 + 这一发的账。
 *
 * 自定义接口缺少报价时继续调用，费用以渠道账单为准。
 */
export async function prepareSourceRespond(input: RespondInput): Promise<RespondInput> {
  if (channelOf('llm') === 'popxtv' && (input.images?.length || input.webSearch)) {
    const models = await sourceModelCatalog()
    const purpose = input.webSearch ? 'webSearch' : 'vision'
    // 兼容旧配置默认名，但显式传入本目录真实模型时不能再悄悄改成另一个默认值。
    const declared = input.model ? matchSourceModel(models, input.model) : null
    const useDefault = !input.model || !declared && (input.model === config.llm.model && !process.env.LLM_MODEL || input.webSearch && input.model === config.llm.searchModel && !process.env.LLM_SEARCH_MODEL)
    const id = useDefault ? sourceDefaultModel(purpose) : await resolveSourceModel(input.model!)
    const m = cachedSourceModels().find(m => m.id === id)
    if (input.images?.length && !m?.vision) throw finalError('源站暂不支持此模型的视觉能力声明，不能确认可用于拉片或识图', 400)
    if (input.webSearch && !m?.webSearch) throw finalError('源站暂不支持此模型的内置联网搜索能力声明，请等待源站开放', 400)
    return { ...input, model: id! }
  }
  return input
}
export async function respond(input: RespondInput): Promise<RespondResult> {
  input = await prepareSourceRespond(input)
  const content: Record<string, unknown>[] = [{ type: 'input_text', text: input.text }]
  for (const img of input.images ?? []) content.push({ type: 'input_image', image_url: dataUri(img) })

  const sent = await sendWithRetry((pp) => {
    const body: Record<string, unknown> = {
      model: pp.model,
      input: [{ role: 'user', content }],
      max_output_tokens: input.maxOutputTokens ?? 4000,
      reasoning: { effort: input.effort ?? 'low' },
    }
    if (input.instructions) body.instructions = input.instructions
    if (input.schema) {
      body.text = {
        format: { type: 'json_schema', name: input.schema.name, strict: true, schema: input.schema.schema },
      }
    }
    if (input.webSearch) body.tools = [{ type: 'web_search' }]
    return body
  }, input.signal, input.onRetry, input.model, input.groupName, undefined, false, input.longOutput === true)
  const p = sent.p
  const timing: LlmTiming = { latencyMs: sent.latencyMs, attempts: sent.attempts, routeGroup: sent.routeGroup,
    ...(sent.cacheDiagnostics ? {cacheDiagnostics:sent.cacheDiagnostics} : {}) }

  const raw = sent.raw as {
    status?: string
    error?: { message?: string } | null
    /** 便捷字段。**这台中转不给**（2026-08-15 实测），所以下面还得自己从 output 里捞 */
    output_text?: string
    output?: { type?: string; content?: { type?: string; text?: string }[] }[]
    incomplete_details?: { reason?: string }
    usage?: {
      input_tokens?: number
      output_tokens?: number
      input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }
    }
  }

  // 从这里往下，token 已经烧掉了 —— 任何失败都得标 spent，账要照记
  const usage: LlmUsage = {
    inputTokens: raw.usage?.input_tokens ?? 0,
    outputTokens: raw.usage?.output_tokens ?? 0,
    cachedTokens: raw.usage?.input_tokens_details?.cached_tokens ?? 0,
    cacheWriteTokens: raw.usage?.input_tokens_details?.cache_write_tokens ?? 0,
  }
  const spent = usage.inputTokens > 0 || usage.outputTokens > 0

  // 正常到不了这儿：collectResponse 已经在重试圈里就地拦了正文 error。留作防御。
  if (raw.error?.message) {
    throw llmFailure(502, `正文里挂了 error：${raw.error.message}`, { spent })
  }
  if (raw.status === 'incomplete') {
    // 最常见的是 max_output_tokens 顶到了：内容是半截的，直接当失败，别拿半份 JSON 去解析
    throw new LlmError(incompleteDetail(raw, textOf(raw)), 502, spent)
  }
  /*
   * 正文在哪儿：**先看 output_text，没有就自己从 output 里捞**。
   *
   * 2026-08-15 踩到的：这台中转的回包**根本没有 output_text 这个顶层字段**
   * （OpenAI 官方 SDK 是自己合成的，HTTP 原文里没有），正文躺在
   * output[].content[].text 里。只读 output_text 的后果是——明明 200、
   * 明明 JSON 就在包里，我们却抛「模型回了空内容」，逐帧拉片整条路当场死掉。
   * 实测同一发直连拿到的是
   * output: [reasoning[], message[output_text]]，文本在第二项里。
   */
  const text = textOf(raw)
  if (!text) throw new LlmError('模型回了空内容', 502, spent)

  const yuan = quotedCostYuan(usage, p)
  return { text, usage, yuan, points: 0, pricing: p, timing, ...(input.webSearch ? citationsOf(raw) : {}) }
}

// ---------------------------------------------------------------- 带工具的多轮

/**
 * 一件工具。形状是 Responses API 的 `tools[]`：`name` 平铺在顶层，
 * **不是** chat/completions 那种 `{type:'function', function:{...}}` 的套娃。
 */
export interface LlmTool {
  name: string
  description: string
  /** JSON Schema。strict 模式下 required 必须列全、additionalProperties 必须 false */
  parameters: Record<string, unknown>
  strict?: boolean
}

/** 模型要我们去执行的一件事 */
export interface LlmToolCall {
  /** 回结果时要原样带回去，配不上就是 400 */
  callId: string
  name: string
  /** 未解析的 JSON 字符串 —— 解析失败也是一种「模型答错了」，交给调用方处置 */
  args: string
}

export interface ConverseInput {
  instructions?: string
  /** Agent only: deltas are provisional; tools run only after a full result.
   * Retry interrupted uncommitted output from the same input checkpoint and
   * let active streams exceed the idle deadline, within the total budget. */
  retryUncommitted?: boolean
  /**
   * Responses API 的 `input` 数组，**原样送**。
   * 下一轮就是把上一轮的 `output` 全部 push 进来、再 push 每个 `function_call_output`。
   */
  input: Record<string, unknown>[]
  tools?: LlmTool[]
  toolChoice?: 'auto' | 'required' | 'none'
  maxOutputTokens?: number
  effort?: 'minimal' | 'low' | 'medium' | 'high'
  signal?: AbortSignal
  onRetry?: (info: LlmRetry) => void
  /**
   * 这条会话选的助手底座（`config.llm.agents` 里的 model）。不传 = 全局默认。
   * 价目表也按它取 —— 两位助手的倍率差着一个量级，串了就是拿甲的价算乙的账。
   */
  model?: string
  /** 画布助手选择的真实中转分组；不传则保持全站旧路由。 */
  groupName?: string
  /**
   * 一次要吐一大段结构化结果：单发按「多久没新输出」计时，见 sendWithRetry 的 idleOnly。
   * 剧本改编的通读（`ingest_source`）原来没带它，整本 81 章塞一发、每发 180 秒总时长一刀，
   * 2026-10-10 三条线路上各被自己掐死，十分钟后整轮停下。
   */
  longOutput?: boolean
  /**
   * 正文边收边递。**不传就是老行为**（缓完整条流再 return），
   * 拉片 / 剧本 / 压缩摘要那几条路都不传 —— 它们的产出是一整份结构化结果，
   * 半截没有意义，递出去只会让调用方多一段拼装逻辑。
   */
  onDelta?: (d: LlmDelta) => void
}

export interface ConverseResult {
  /** 中转回的 output 项，原样留着接到下一轮的 input 后面 */
  output: Record<string, unknown>[]
  text: string
  calls: LlmToolCall[]
  usage: LlmUsage
  /**
   * **这一轮中转没记账**（回包没有 `usage`，账上也没动）。
   * 以工具调用收尾的那些轮都是这样，见 `converse` 的注释。
   */
  unbilled: boolean
  yuan: number | null
  pricing: LlmPricing
  timing: LlmTiming
}

/**
 * 打一发带工具的 `/v1/responses`，回「模型这一轮做了什么」+ 这一轮的账。
 *
 * 和 `respond()` 分开写而不是加参数，是因为两件事的形状根本不一样：
 * `respond` 是「一问一答」，这个是「把整条对话原样搬来搬去」——
 * output 项必须**原封不动**接回下一轮的 input，少一个 `reasoning` 项模型就断片。
 *
 * **三件实测（2026-08-13，gpt-5.6-sol）：**
 *
 * 1. **这台中转支持函数调用。** `tools[]` + `tool_choice` 都认，
 *    回来的是 `output: [{type:'reasoning'}, {type:'function_call', call_id, name, arguments}]`；
 *    把 `{type:'function_call_output', call_id, output}` 接回去，下一轮就正常出结论。
 * 2. **以工具调用收尾的那一轮，中转不记账。** 回包里没有 `usage` 这个字段
 *    （`undefined`，不是 0），而且 `/dashboard/billing/usage` 的累计值**一动不动** ——
 *    两次实测各盯了 15 秒和 30 秒，Δ=0.000000；同一把钥匙紧接着打一发普通问答，
 *    3 秒内就涨了 0.5388（= quota 538.8，和自己按 7155+5×6 算的对得上）。
 *    所以这不是「延迟入账」，是**这一轮真的没花钱**。
 *
 *    既然没花，就**一分都不收**：usage 记 0、标 `unbilled`，
 *    别拿估算去无中生有地扣用户的点。哪天中转改了口径开始回 usage，
 *    这段代码不用动就自动照实收 —— 收的永远是它报的那个数。
 * 3. **一轮普通问答的地板价约 7.1k 输入 token**（实测 7155，我们自己的内容不到 20）。
 *    工具轮虽然不花钱，但**它们撑大的历史会跟着下一轮一起烧** ——
 *    整条对话每轮都重送一遍。所以轮数还是得有上限：
 *    每日花费上限 + 每任务轮数上限，两道都得有。
 */
export async function converse(input: ConverseInput): Promise<ConverseResult> {
  const sent = await sendWithRetry((pp) => {
    const body: Record<string, unknown> = {
      model: pp.model,
      input: input.input,
      max_output_tokens: input.maxOutputTokens ?? 4000,
      reasoning: { effort: input.effort ?? 'low' },
    }
    if (input.instructions) body.instructions = input.instructions
    if (input.tools?.length) {
      body.tools = input.tools.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: t.parameters,
        strict: t.strict ?? true,
      }))
      body.tool_choice = input.toolChoice ?? 'auto'
    }
    return body
  }, input.signal, input.onRetry, input.model, input.groupName, input.onDelta, input.retryUncommitted, input.longOutput === true)
  const p = sent.p
  const timing: LlmTiming = { latencyMs: sent.latencyMs, attempts: sent.attempts, routeGroup: sent.routeGroup,
    ...(sent.cacheDiagnostics ? {cacheDiagnostics:sent.cacheDiagnostics} : {}) }

  const raw = sent.raw as {
    status?: string
    error?: { message?: string } | null
    output?: Record<string, unknown>[]
    output_text?: string
    incomplete_details?: { reason?: string }
    usage?: {
      input_tokens?: number
      output_tokens?: number
      input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }
    }
  }

  const out = raw.output ?? []
  const given = raw.usage
  const unbilled = !given || !(Number(given.input_tokens) > 0)
  const usage: LlmUsage = {
    inputTokens: unbilled ? 0 : (given.input_tokens ?? 0),
    outputTokens: unbilled ? 0 : (given.output_tokens ?? 0),
    cachedTokens: unbilled ? 0 : (given.input_tokens_details?.cached_tokens ?? 0),
    cacheWriteTokens: unbilled ? 0 : (given.input_tokens_details?.cache_write_tokens ?? 0),
  }

  /*
   * 正常到不了这儿：collectResponse 已经在重试圈里就地拦了正文 error。留作防御。
   * `spent` 要问 `unbilled`，不能硬写 true —— 2026-08-19 那四次失败在 llm_spend 里
   * 一条记录都没有（中转一个 token 都没收），却被标成「烧过了」，于是连重试的资格都没有。
   */
  if (raw.error?.message) {
    throw llmFailure(502, `正文里挂了 error：${raw.error.message}`, { spent: !unbilled })
  }
  if (raw.status === 'incomplete') {
    /*
     * **顶了输出上限、一件工具都没调出来**（全烧在思考上，或者正文写到一半截断）→ 降到 minimal 再发一次，只一次。
     * 09-30 剧本试跑撞上两回：deepseek-v4-flash 在 16000 额度、low 思考下，一回整发全是推理、一回正文写到一半截断，
     * 这一轮直接抛错、用户看到报错。此刻一件工具都还没执行（工具在 converse 返回之后才跑），半截正文也作废，
     * 重发没有副作用、只多一份推理钱；再撞一次就照旧抛。评审 / 看图那两发同一个坑的修法也是 minimal。
     * 已经调出工具的那种不重发 —— 调用是半截的也不该跑，但重发会让它换个说法再来一遍，照旧当失败。
     */
    const called = out.some((o) => o.type === 'function_call')
    if (!p.viaSource && !called && (input.effort ?? 'low') !== 'minimal' && !input.signal?.aborted) {
      console.log(`[llm] ${input.model ?? ''} 这一发顶了输出上限、没调出工具（${raw.incomplete_details?.reason ?? '?'}，正文 ${textOf(raw).length} 字），降到 minimal 重发一次`)
      input.onDelta?.({ kind: 'reset' })
      return converse({ ...input, effort: 'minimal' })
    }
    throw new LlmError(incompleteDetail(raw, textOf(raw)), 502, true)
  }

  const calls: LlmToolCall[] = []
  for (const o of out) {
    if (o.type !== 'function_call') continue
    calls.push({
      callId: String(o.call_id ?? ''),
      name: String(o.name ?? ''),
      args: typeof o.arguments === 'string' ? o.arguments : JSON.stringify(o.arguments ?? {}),
    })
  }
  const said = textOf(raw)
  if (!calls.length && !said) {
    throw new LlmError('模型这一轮既没说话也没调工具', 502, true)
  }

  return {
    output: out,
    text: said,
    calls,
    usage,
    unbilled,
    yuan: quotedCostYuan(usage, p),
    pricing: p,
    timing,
  }
}

/** Legacy compatibility; actual token usage and provider pricing are recorded separately. */
export function pointsForTokens(yuan: number): number {
  return 0
}

// ---------------------------------------------------------------- 探针

export interface LlmProbe {
  model: string
  /** 走流式还是非流式。两个都试才看得出「不是忙、是这条路只吃流式」 */
  stream: boolean
  ok: boolean
  status: number
  /** 中转自己的错误码（no_available_providers / bad_response_body / server_is_overloaded…） */
  code: string
  ms: number
  /** 真跑通了才有：这一发的 token（中转报的） */
  tokens: string
}

/** 中转的错误正文里那个 code。给探针的一行结论用，不往用户界面上贴 */
function codeOf(detail: string): string {
  return /"code":"([^"]+)"/.exec(detail)?.[1] ?? /^(\d{3})/.exec(detail)?.[1] ?? ''
}

/**
 * 拿全站唯一模型打一发**最小请求**，只为回答一件事：这条路现在通不通。
 *
 * 为什么值得有：界面上那句「忙不过来」是 429 和 5xx 合在一起的一句人话
 * （原话按用户 2026-08-14 的拍板只进服务端日志），于是「真的忙」和
 * 「这条渠道根本不通」在外面长得一模一样 —— 2026-08-17 就为这个差别翻了一遍容器日志。
 * 有这一条，所有者自己点一下就知道是哪一种，不用等下一个用户来报错。
 *
 * **不扣用户的点**（不走 `llm_spend`，不碰库），通了的那一发烧的是中转余额里的几分钱：
 * 提示词六个字、`max_output_tokens: 16`，实测一发 21/5 token。
 * 两种发法都试，因为它们的结论完全不同：非流式 500 + 流式 200 = 中转只吃流式。
 */
export async function probeModel(model: string, stream: boolean): Promise<LlmProbe> {
  const t0 = Date.now()
  const body = {
    model,
    input: [{ role: 'user', content: [{ type: 'input_text', text: '回一个字：好' }] }],
    max_output_tokens: 16,
    ...(stream ? { stream: true } : {}),
  }
  const done = (o: Partial<LlmProbe>): LlmProbe =>
    ({ model, stream, ok: false, status: 0, code: '', ms: Date.now() - t0, tokens: '', ...o })
  try {
    const route = routeFor()
    if (route.viaSource) body.model = (await pricing(model)).model
    const res = route.viaSource ? await sourceLlm('responses', body, { idempotencyKey: 'oss-probe-' + randomUUID() }) : await fetch(`${route.baseUrl}/responses`, {
      method: 'POST',
      redirect: route.viaSource ? 'manual' : 'follow',
      headers: {
        Authorization: `Bearer ${route.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      const txt = (await res.text().catch(() => '')).slice(0, 300)
      return done({ status: res.status, code: codeOf(txt) })
    }
    const raw = await collectResponse(res, true) as {
      usage?: { input_tokens?: number; output_tokens?: number }
      error?: { message?: string } | null
    }
    if (raw.error?.message) return done({ status: 502, code: 'error_in_body' })
    const u = raw.usage
    return done({ ok: true, status: 200, tokens: u ? `${u.input_tokens ?? 0}/${u.output_tokens ?? 0}` : '中转没报' })
  } catch (err) {
    const e = err instanceof LlmError ? err : new LlmError(String(err), 0)
    return done({ status: e.status, code: codeOf(e.detail || e.message) })
  }
}

/** 全站唯一模型 × 两种发法。一发一发来（并发会互相挤，量出来的时间就没意义了） */
export async function probeChain(onOne?: (p: LlmProbe) => void): Promise<LlmProbe[]> {
  const out: LlmProbe[] = []
  for (const stream of [true, false]) {
    const p = await probeModel(config.llm.model, stream)
    out.push(p)
    onOne?.(p)
  }
  return out
}
