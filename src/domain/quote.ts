/**
 * 报价 —— **这一笔账全站只有这一处算得**。
 *
 * ## 为什么非要有这个文件
 *
 * 在它之前，同一笔账有两份实现：服务端 `gateway/params.ts` 的 `videoPoints`
 * （CLI、用户自带的 AI、画布 Agent 走这份），和浏览器里 `web/canvas.ts` 的
 * `quoteFor`/`rateAt`/`isFixed`/`longOf`（确认卡、模型下拉、节点底行走那份）。
 * 两份长得像，但那是**人抄的**，不是同一份。
 *
 * 抄的东西会分叉，而且分叉在这条路上要花用户的钱：
 *
 * - 2026-09-01 上游给 seedance 加了按清晰度分档的 `pointRates`，
 *   服务端和浏览器**各修了一遍**（`rateAt` 上面那段注释就是那次留下的：
 *   「服务端 videoPoints 同日改成读分档表，页面这一半必须用同一个口径」）。
 *   修对了，但它证明的是：这件事得记得修两次。
 * - 2026-09-04 上游又给四条 `dreamina-seedance-*` 加了 `fixedPointRates`
 *   （一口价也分档了），**两处都漏了**。`dreamina-seedance-2-0-260128` 的 1080p
 *   实际 167 点，两边都报 152，低报 9.9%。
 *
 * 三次里漏了一次。这不是谁不小心，是「同一笔账有两个地方算」这个形状本身在产漏。
 *
 * ## 算价只活在服务端一处（2026-09-04）
 *
 * 前端从不自己算价：每次要下单、或者面板上改了参数，就发一发问服务端这单多少点，
 * 一次用户动作配一发算价。这个模块就是那一处，
 * `POST /api/quote` 是它的门。浏览器不再做乘法，问它要数。
 *
 * 算价**允许算不出来**：`points` 可以是 null ——
 * 显示成「?」，绝不显示 0：**0 的意思是免费，而我们只是不知道**。
 *
 * ## 三条口径，别绕
 *
 * 1. **只出估算。** 实际扣点一律以任务返回的 `chargedPoints` 为准
 *    （`gateway/client.ts` 的 `chargedPoints`）。这里的数只用来「按下去之前告诉人」。
 * 2. **宁可多算不可少算。** 拿不准清晰度、拿不准有没有视频输入，一律按贵的那档。
 *    报高了用户看到「比实收贵」，报低了是「点数中途用光、跑一半停」——
 *    两种错的代价差着量级。规矩落在 `params.ts` 的 `tieredRate` 上。
 * 3. **一次运行 = 几次下单，就报几次的和。** 超长视频是 `extend` 接龙，
 *    38 段就是 38 次真下单真扣点，报单段的价等于报了 1/38。
 *
 * ## 第四条：上游报多少，跟我们向用户收多少，是两个数（2026-09-16）
 *
 * 所有者可以给动词条上某一颗配「上游×倍率」或者「一口价」
 * （后台「画布工具」那一屏，算术在 `domain/tool-pricing.ts`）。
 * 配了之后这个模块吐出去的 `points` 必须是**向用户收的那个数** ——
 * 它是给人看的报价，而人被扣的是那个数。
 *
 * 不接这一步的后果很具体：页面写着「约 8 点」、账单上扣 24 点。
 * 所以换算就压在 `quoteOne` 的出口这一处，上游怎么算的那一段一个字不动。
 */

import { discover } from '../gateway/client.ts'
import type { Discovery } from '../gateway/client.ts'
import type { VideoModel } from '../gateway/types.ts'
import { imageCounts, imageExtraValuesForProtocols, imagePoints, imageRequiredProtocols, imageResultCount, videoPoints } from '../gateway/params.ts'
import { longPlan } from '../pipeline/long-plan.ts'
import { videoResolutionForTier } from './video-mode.ts'
import { toolPriceRule } from './canvas-tools.ts'
import { toolPrice } from './tool-pricing.ts'

/** 问一笔账要的全部东西。`params` 直接收节点的 `params`，调用方不用先摊平 */
export interface QuoteAsk {
  /** 调用方自己的标记，原样回传 —— 批量问的时候拿它对号，不用靠下标 */
  ref?: string
  type: 'image' | 'video'
  /** 模型 id。留空 = 跟着 `params.model`，再留空 = 跟着下面 `film` 里那三栏 */
  model?: string | null
  params?: Record<string, unknown>
  /** 图片节点这次会不会送参考图；报价要据此走真正接图的协议，不能按便宜的文生图渠道低报。 */
  editing?: boolean
  referenceImageCount?: number
  /** Server-derived actual reference-video presence; undefined means unresolved input. */
  hasVideoInput?: boolean
  /**
   * 这一下是动词条上哪颗按出来的（`grid` / `light` / `angle` / `pano` / …）。
   *
   * **只准服务端自己填。** 门那边从节点身上（`toolOfNode`）或者这次要跑的玩法
   * （`toolOfPlaybook`）反推，**不从请求体里接** —— 跟 `film` / `referenceImageCount`
   * 那两栏同一条规矩（`server.ts` 里 `/api/quote/nodes` 那段写了为什么）。
   * 留空 = 不是条上按出来的（普通图片卡、CLI、Agent），按上游报，跟今天一样。
   */
  tool?: string | null
  /** 影片级设置，节点没自己填时回落到它。只读这几栏，多给不碍事 */
  film?: {
    imageModel?: string | null
    imageQuality?: string | null
    draftVideoModel?: string | null
    finalVideoModel?: string | null
    resolution?: string | null
  } | null
}

export interface Quote {
  ref?: string
  /** 这一次实际会用的模型 id（把「跟着影片设置」解开之后的） */
  model: string | null
  /** 几点。**null = 算不出来，显示成「?」，不是 0** */
  points: number | null
  /** 人话，浮层里逐字显示。算不出来时这里是「为什么算不出来」 */
  why: string
  /** 下单用的秒数（已经被模型的可选档吸附过），图片节点是 null */
  seconds: number | null
  /** 这一次运行会下几单。超长视频是段数，其余恒为 1 */
  orders: number
}

const r2 = (n: number) => Math.round(n * 100) / 100

/** 人眼看见的那个名字。昵称优先 —— 和 `domain/models.ts` 的 `skinOf` 同一条规矩 */
const nameOf = (m: { id: string; label?: string; displayName?: string }) =>
  m.displayName || m.label || m.id

/**
 * 这一单会用哪一档清晰度。**和 `resolveMotion` 那段是同一条规则**
 * （不支持就优先 1080p、否则取列表最后一档），因为报的价必须是真下单那一档的价。
 */
function fitResolution(m: VideoModel, want: string): string {
  const list = m.resolutions ?? []
  if (!list.length || !want || list.includes(want)) return want
  return list.includes('1080p') ? '1080p' : list[list.length - 1]!
}

/** 时长吸附到模型的可选档。和 `resolveMotion` 的 `nearest` 同一条规则 */
function fitDuration(m: VideoModel, want: number): number {
  const list = m.durations ?? []
  if (!want || !list.length || list.includes(want)) return want
  return list.reduce((best, d) => (Math.abs(d - want) < Math.abs(best - want) ? d : best))
}

function num(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/**
 * 一笔账。`d` 传进来是为了批量问的时候只拉一次清单。
 *
 * 它做的是两件事接起来：先算**上游要多少**（`upstreamQuote`，下面那一长段），
 * 再按所有者给这颗工具配的价换算成**向用户收多少**。
 * 换算压在出口一处，是因为 `upstreamQuote` 有七八个 return 分支 ——
 * 逐条改的话，将来加一条分支就会漏掉一条，而漏掉的症状是
 * 「这一种情况下页面报的价跟实扣对不上」，要等用户投诉才看得见。
 */
export function quoteOne(ask: QuoteAsk, d: Discovery): Quote {
  const q = upstreamQuote(ask, d)
  const rule = toolPriceRule(ask.tool)
  if (!rule) return q
  const points = toolPrice(rule, q.points)
  if (points === q.points) return q
  return { ...q, points, why: retoldWhy(q, points) }
}

/**
 * 换了价之后那句人话得跟着换 —— 不换的话浮层里会写着
 * 「5 秒 × 30.4 点/秒」而底下那个数是 304，自己打自己的脸。
 *
 * **不写倍率是多少。** 这句是给用户看的，「×2」对他不是信息、只会变成一句质问；
 * 所有者要看倍率去后台那一屏看。留下的是模型名那一截（`…… · ` 之前那部分），
 * 它回答的是「这一发用的是谁」，那个问题跟价钱无关，换了价也照样成立。
 */
function retoldWhy(q: Quote, points: number | null): string {
  const head = q.why.split(' · ')[0] ?? ''
  if (points === null) return q.why
  const tail = `这一发 ${points} 点` + (q.orders > 1 ? `（${q.orders} 次下单的合计）` : '')
  return head ? `${head} · ${tail}` : tail
}

function upstreamQuote(ask: QuoteAsk, d: Discovery): Quote {
  const p = ask.params ?? {}
  const film = ask.film ?? {}
  const base = { ref: ask.ref, seconds: null, orders: 1 } as const

  if (ask.type === 'image') {
    const id = str(ask.model) || str(p.model) || str(film.imageModel) || d.imageModelDefault || ''
    const m = d.imageModels.find((x: { id: string }) => x.id === id)
    if (!m) return { ...base, model: id || null, points: null, why: id ? `清单里没有 ${id} 这个图片模型` : '没有指定图片模型' }
    // 清晰度一起传：给得出 4K 的最便宜渠道未必就是全场最便宜那条（见 imagePoints）
    const selected = str(p.channel)
    const selectedProtocol = d.channels.find((c) => c.id === selected && c.models.includes(id))?.protocol
    const refProtocols = (ask.editing || str(p.referenceMode))
      ? (m.parameters.referenceMode?.channelProtocols ?? []).filter(Boolean)
      : []
    const preferredProtocols = refProtocols.length ? refProtocols : selectedProtocol ? [selectedProtocol] : []
    const normalized = imageExtraValuesForProtocols(m, p, preferredProtocols)
    let protocols: string[]
    try {
      protocols = imageRequiredProtocols(m, normalized.value)
    } catch (err) {
      return { ...base, model: id, points: null, why: err instanceof Error ? err.message : String(err) }
    }
    const pts = imagePoints(d, id, str(p.quality) || str(film.imageQuality) || null, {
      channel: selectedProtocol && preferredProtocols.length && !preferredProtocols.includes(selectedProtocol)
        ? null
        : selected || null,
      protocols,
      editing: ask.editing === true,
      extra: {
        referenceImageCount: ask.referenceImageCount,
        renderQuality: str(normalized.value.renderQuality) || undefined,
        ...(typeof normalized.value.speedMode === 'string' ? { speedMode: normalized.value.speedMode } : {}),
        ...(typeof normalized.value.hd === 'boolean' ? { hd: normalized.value.hd } : {}),
      },
    })
    if (pts == null || pts <= 0) {
      return { ...base, model: id, points: null, why: `${nameOf(m)} · 网关没报这个模型的点数` }
    }
    const count = imageResultCount(m)
    const nativeMax = num(p.imageCount)
    const nativeGroup = nativeMax > 1 && imageCounts(m).includes(nativeMax)
    const groupPoints = nativeGroup ? r2(pts * nativeMax) : pts
    return {
      ...base, model: id, points: groupPoints,
      why: count > 1
        ? `${nameOf(m)} · 一次固定返回 ${count} 张候选，共 ${pts} 点`
        : nativeGroup
          ? `${nameOf(m)} · 原生组图最多 ${nativeMax} 张，按每张 ${pts} 点预估，最多 ${groupPoints} 点；按实际交付张数结算`
          : `${nameOf(m)} · 一张 ${pts} 点`,
    }
  }

  const tier = str(p.tier) || 'draft'
  const id = str(ask.model) || str(p.model)
    || str(tier === 'final' ? film.finalVideoModel : film.draftVideoModel)
  const m = d.videoModels.find((x: { id: string }) => x.id === id)
  if (!m) return { ...base, model: id || null, points: null, why: id ? `清单里没有 ${id} 这个视频模型` : '没有指定视频模型' }

  // Draft and final lanes intentionally have different film fallbacks.  Keep
  // this identical to run.ts/generate.ts so the displayed quote is for the
  // same resolution that will actually be submitted.
  const tierResolution = videoResolutionForTier(tier, film.resolution)
  const res = fitResolution(m, str(p.resolution) || tierResolution || str(m.defaults?.resolution))
  /*
   * 按实际参考素材选择费率，不能从模式名称猜。
   * 未解析的素材保持 undefined，按较高档估算。
   */
  const hasVideoInput = ask.hasVideoInput

  // 超长视频：一次运行是 N 次下单，报价必须是 N 段之和
  if (str(p.modeType) === 'longVideo') {
    const lg = longPlan(m, num(p.durationSeconds))
    if (!lg) return { ...base, model: id, points: null, why: `${nameOf(m)} · 这个模型没报可用时长，算不出超长视频要几段` }
    // Only the first segment receives references; later segments use sourceJobId.
    const first = videoPoints(m, lg.seg, res, hasVideoInput)
    const per = videoPoints(m, lg.seg, res)
    if (per == null || first == null) return { ...base, model: id, points: null, why: `${nameOf(m)} · 网关没报这个模型的点数` }
    return {
      ref: ask.ref,
      model: id,
      points: r2(first + per * (lg.segments - 1)),
      seconds: lg.total,
      orders: lg.segments,
      why: `${nameOf(m)} · 超长视频 ${lg.total} 秒 = ${lg.segments} 段 × ${lg.seg} 秒`
        + `（网关最长一次只出 ${lg.seg} 秒，后面每段都是一次真下单、真扣点），首段约 ${r2(first)} 点，续段约 ${r2(per)} 点`,
    }
  }

  /* duration:-1 的结果时长未知；按文档给的最大 15 秒先冻结，避免低报导致跑到一半没点。 */
  if (p.autoDuration === true && m.capabilities?.autoDuration === true) {
    const frozen = 15
    const pts = videoPoints(m, frozen, res, hasVideoInput)
    if (pts == null) {
      return { ...base, model: id, points: null, seconds: frozen, why: `${nameOf(m)} · 智能时长，但网关没报这个模型的点数` }
    }
    const fixed = m.billingType === 'fixed' || (m.pointRate == null && m.fixedPoints != null)
    return {
      ref: ask.ref, model: id, points: pts, seconds: frozen, orders: 1,
      why: fixed
        ? `${nameOf(m)} · 智能时长，一条 ${pts} 点（按条计费）`
        : `${nameOf(m)} · 智能时长，先按最多 ${frozen} 秒冻结 ${pts} 点，实际以任务扣点为准`,
    }
  }

  const want = num(p.durationSeconds) || num(m.defaults?.durationSeconds) || m.durations?.[0] || 0
  const secs = fitDuration(m, want)
  if (!secs) return { ...base, model: id, points: null, why: `${nameOf(m)} · 不知道要跑几秒` }
  const off = secs !== want ? `（想要 ${want} 秒，这个模型没有这一档，按 ${secs} 秒下单收钱）` : ''

  const pts = videoPoints(m, secs, res, hasVideoInput)
  if (pts == null) return { ...base, model: id, points: null, seconds: secs, why: `${nameOf(m)} · 网关没报这个模型的点数` }

  /*
   * 一口价和按秒的两句话不一样，因为**用户要据此做的判断不一样**：
   * 一口价的模型拉长时长不加钱（该写「同价」，不然人会以为拉长很贵），
   * 按秒的每多一秒都在花钱（该把单价和秒数摊开）。
   */
  const fixed = m.billingType === 'fixed' || (m.pointRate == null && m.fixedPoints != null)
  if (fixed) {
    const ds = m.durations ?? []
    const span = ds.length ? `，${ds[0]}~${ds[ds.length - 1]} 秒同价` : ''
    // 一口价也可能分档（dreamina-seedance-2-0：480p/720p 152、1080p 167），分了就得说是哪一档
    const at = tiersDiffer(m.fixedPointRates) && res ? `，${res}` : ''
    return { ref: ask.ref, model: id, points: pts, seconds: secs, orders: 1, why: `${nameOf(m)} · 一条 ${pts} 点（按条计费${span}${at}）${off}` }
  }
  const rate = r2(pts / secs)
  const at = tiersDiffer(m.pointRates) && res ? `（${res}）` : ''
  return { ref: ask.ref, model: id, points: pts, seconds: secs, orders: 1, why: `${nameOf(m)} · ${secs} 秒 × ${rate} 点/秒${at}${off}` }
}

/**
 * 这张分档表里的价**真的不一样**吗。判据是值的种类，不是行数 ——
 * 三档都是 212 还写「（1080p）」，读的人会去找另外两档差多少，而根本没差。
 */
function tiersDiffer(
  t: { withoutVideoInput?: Record<string, number>; withVideoInput?: Record<string, number> } | null | undefined,
): boolean {
  const vs = Object.values(t?.withoutVideoInput ?? {}).filter((v) => typeof v === 'number' && v > 0)
  return new Set(vs).size > 1
}

/**
 * 一次问一批。**批量是有意的**：模型下拉里十来行各要一个价，
 * 一行一发就是十来个往返，那是把一次动作拆成十次。
 * 一次用户动作配一发、里面装一批。
 */
export async function quoteAll(asks: QuoteAsk[]): Promise<Quote[]> {
  const d = await discover()
  return asks.map((a) => quoteOne(a, d))
}
