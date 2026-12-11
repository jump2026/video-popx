/**
 * 模型清单的形状体检：**上游今天动了什么，我们认不认得。**
 *
 * 为什么要有它，以及它为什么不是一道红灯 —— 见 `scripts/check-catalog.ts` 的文件头。
 * 逻辑放在这儿是为了让服务启动之后也能跑一次（`server.ts` 末尾，不挡启动）。
 */
import { DatabaseSync } from 'node:sqlite'
import { discover } from './client.ts'
import { videoPoints } from './params.ts'
import { officialSeedance } from './seedance.ts'
import { paths } from '../config.ts'
import type { ImageModel, VideoModel } from './types.ts'

/** 源站适配层已读取的公开字段；不能再当作供应商网关的未知字段。 */
const SOURCE_KEYS = ['viaSource', 'selectable', 'available', 'declaredAvailable', 'availability', 'sourcePriceLabel', 'sourceUnavailable']
/** `src/gateway/types.ts` 里 VideoModel 声明过的键。多出来的就是我们没在读的 */
const VIDEO_KEYS = new Set([
  'id', 'label', 'provider', 'billingType', 'pointRate', 'fixedPoints', 'pointRates', 'fixedPointRates',
  'modes', 'durations', 'aspectRatios', 'resolutions', 'inferenceSteps', 'loraVariants', 'seedRange',
  'maxPromptLength', 'minPromptLength', 'channelPromptMax', 'limits',
  'maxReferenceImages', 'maxReferenceVideos', 'maxReferenceAudios', 'defaults', 'capabilities',
])
const SOURCE_VIDEO_KEYS = new Set([...VIDEO_KEYS, ...SOURCE_KEYS, 'pointsFor5s', 'parameters', 'generationCapabilities', 'generationCapabilitiesStatus', 'sourcePrices'])
const VIDEO_DEFAULT_KEYS = new Set([
  'durationSeconds', 'aspectRatio', 'resolution', 'generateAudio', 'numInferenceSteps', 'loraVariant',
  'watermark', 'webSearch',
])
const VIDEO_CAP_KEYS = new Set([
  'autoDuration', 'generateAudio', 'nativeAudio', 'watermark', 'webSearch',
  'negativePrompt', 'referenceUrls', 'supports4k', 'seed',
])
const VIDEO_MODES = new Set(['text', 'first_frame', 'first_last_frame', 'references', 'extend', 'edit'])
const IMAGE_KEYS = new Set([
  'id', 'label', 'provider', 'attachmentKinds', 'parameters', 'limits', 'maxAttachments', 'maxPromptLength', 'minPromptLength',
  // 一次任务的候选数量；三种名字都由 imageResultCount() 统一读取。
  'resultCount', 'outputCount', 'imagesPerTask',
])
const SOURCE_IMAGE_KEYS = new Set([...IMAGE_KEYS, ...SOURCE_KEYS, 'pointsPerRun', 'pointsBySize'])
/**
 * `imageParams()` 真会读的参数名。别的参数网关报了我们也不送 ——
 * 「声明过的才送」那条规矩的反面是「没读过的就等于不存在」，
 * 而一个没人读的新参数，在页面上长得跟「这个模型没有这一栏」一模一样。
 */
const IMAGE_PARAMS = new Set([
  'quality', 'inputFidelity', 'imageSize', 'size', 'aspectRatio', 'outputFormat',
  'background', 'outputCompression', 'watermark',
  'speedMode', 'hd', 'stylize', 'chaos', 'seed', 'style', 'draft', 'referenceMode',
  'sequentialImageGeneration', 'maxImages', 'webSearch',
])

/**
 * **看见过、想过、决定暂时不读的栏。** 键是栏名，值是为什么。
 *
 * 这份名单是这道闸的全部价值所在：不列它的话，报告每次都是三十几行同样的话，
 * 三天之后没人会再看第二眼 —— 那时候上游真加一栏，它就淹在里面了。
 * 列了它，报告平时是空的，**响一次就一定是新东西**。
 *
 * 往里加一条的门槛是「想过之后决定不读」，不是「今天没空读」。
 * 后者该去开一件事，不是往这儿塞一行。
 */
export const KNOWN_EXTRA: Record<string, string> = {
  // —— 视频 ——
  channelId: '这一条走哪路渠道。只用来解释现象，不参与任何判断',
  channelLabel: '同上，渠道的显示名',
  // —— 图片：parameters 的扁平摘要，我们直接读 parameters 本身 ——
  family: '模型族（nano-banana / seedream …）。分族我们按值判，不按名判（tierParam 那条坑）',
  imageSize: 'parameters.imageSize 的摘要',
  size: 'parameters.size 的摘要',
  aspectRatio: 'parameters.aspectRatio 的摘要',
  upstreamAspectRatio: '上游原始画幅写法，我们只认 parameters 里那份',
  supportsSequentialImages: 'parameters.sequentialImageGeneration 的摘要',
  supportsWebSearch: 'parameters.webSearch 的摘要',
  supportsOutputFormat: 'parameters.outputFormat 的摘要',
  defaultChannel: "恒为 'auto'，路由归我们自己的 channelsFor()",
  channels: '模型自带的渠道摘要。我们读的是 /v1/images/channels 那份完整的',
  pricing: '{minPoints,maxPoints} 的区间摘要。我们按渠道逐条算（imagePoints），比它细',
  recommended: '上游的推荐标记。用户明确不要把推荐做成蓝色角标，模型仍照后台顺序展示',
  /*
   * `available` 是这份名单里唯一一条**将来会咬人**的：
   * 它是模型自己报的可用性，而我们只读渠道那一层的 available。
   * 今天 7 个模型全是 true，所以不读也没事；哪天有一条报 false，
   * 我们照样会把它列在面板上、让人挑中、然后在下单那一步才发现。
   * 下面 checkImage 里专门为它留了一条实值判断 —— 真变成 false 会大声报。
   */
  available: '模型自报的可用性。今天全 true；真出现 false 有单独一条判断会响',
  /*
   * 上游给每个图片模型贴的中文风格标签，17/17 全带，取值是「通用创作」「海报设计」
   * 「写实美学」「动漫」这样的一共 15 种。**不读它，是因为我们面板上的标签另有其人**：
   * 资质胶囊（`badge`）和青色角标（`tag`）都是后台一条条配出来的覆盖值，
   * 那是管理员的意思。把上游这一栏直接画上去，同一排标签里就会一半是管理员定的、
   * 一半是网关定的，谁说了算分不出来 —— 而这两者随时会互相矛盾
   * （后台把某个模型的角标配成「便宜好用」，上游那边写着「精细编辑」）。
   *
   * 真要用它，正确的位置是后台配 `tag` 时给管理员当候选来源，不是绕过他直接画。
   */
  styleTags: '上游贴的中文风格标签。面板上的标签归后台配（badge/tag），不混上游的进来',
  /*
   * ---- `usageDescription` 故意**不在**这份名单里，别顺手补进来 ----
   *
   * 它是上游给每个图片模型写的一句中文用途说明（17/17 全带），比如
   * 「适合参考图修改、局部细节调整和需要精确描述的设计任务。」——
   * 这正是挑模型时用得上的那种判据，不是营销话术。
   *
   * 不登记它，是因为这份名单的门槛是「想过之后决定不读」，而它不属于那一类：
   * 我们**声称**在给这个东西。`/api/models` 那份给别人的 AI 读的清单里，
   * `description` 一栏旁边白纸黑字写着「『这个模型适合干什么』是它挑模型时
   * 够得着也用得上的判据」。可那一栏的值来自后台手配的 `modelPrefs.description`，
   * 2026-09-16 查生产库：17 个图片模型配过皮，`description` 非空的只有 3 条，
   * 而那 3 条填的是「Popx Nano Pro」「Popx Nano2」「Popx image」—— 品牌名，
   * 对「适合干什么」零信息量。也就是说这一栏实际发出去的是 14 个空串加 3 个第二昵称。
   *
   * 所以这不是「看见了，决定不读」，是**一个真问题**：承诺给的判据是空的，
   * 而上游免费提供了一份现成的。登记进来等于把它永久静音。
   * 让报告继续为它响 —— 它该被处理，不该被消音。
   *
   * 处理它的时候要连带想清楚两件事，别只加个 fallback 就完：
   *   1. 那 3 条品牌名说明后台「描述」这一栏的产品语义本身歪了（被当成第二昵称用）。
   *      只加 `description || usageDescription` 的话，那 3 个模型继续显示品牌名。
   *   2. 上游文案进不进**人看的**那一屏，是产品决定，不是技术决定 ——
   *      `recommended` 那条的先例在上面：用户明确不要上游替我们做选型引导。
   *      但那条拒的是「推荐」（替用户挑），这条是「描述」（告诉用户能干什么），
   *      两件事不一样，该单独问一次。
   */
  // —— 图片 parameters 里我们不送的参数 ——
}

let notes: string[] = []
let known = new Map<string, Set<string>>()
const say = (s: string) => notes.push(s)
/**
 * 多出来的键里，**只把没见过的那些交出去**；见过的记一笔，最后合成一行。
 * `where` 只是报告里的分组名（`模型.某某`），不参与判断。
 */
function extra(o: unknown, allowed: Set<string>, where: string): string[] {
  const out: string[] = []
  for (const k of Object.keys((o ?? {}) as Record<string, unknown>)) {
    if (allowed.has(k)) continue
    if (KNOWN_EXTRA[k]) {
      if (!known.has(k)) known.set(k, new Set())
      known.get(k)!.add(where)
      continue
    }
    out.push(k)
  }
  return out
}

function checkVideo(m: VideoModel) {
  const un = extra(m, m.viaSource ? SOURCE_VIDEO_KEYS : VIDEO_KEYS, '视频')
  if (un.length) say(`${m.id}：网关多报了 ${un.join('、')}，types.ts 里没有这几栏，我们没在读`)
  // 源站公开 schema/报价独立于直连供应商；缺价保持未知，不能套本地参数表或“会报0点”的旧判断。
  if (m.viaSource) return
  const ud = extra(m.defaults, VIDEO_DEFAULT_KEYS, '视频.defaults')
  if (ud.length) say(`${m.id}：defaults 里多了 ${ud.join('、')}`)
  const uc = extra(m.capabilities, VIDEO_CAP_KEYS, '视频.capabilities')
  if (uc.length) say(`${m.id}：capabilities 里多了 ${uc.join('、')}`)
  const um = (m.modes ?? []).filter((x) => !VIDEO_MODES.has(x))
  if (um.length) say(`${m.id}：modes 里有我们不认得的档 ${um.join('、')}，resolveMotion 会静静换成别的模式`)

  /*
   * 算不出价 = 卡上和确认框写「0 点」，而真下单照扣。
   * 少报比多报坏一个数量级（点数中途用光 vs 看着贵），所以这条要单列。
   */
  const dur = m.durations?.[0] ?? 5
  if (videoPoints(m, dur, m.resolutions?.[0]) == null) {
    say(`${m.id}：一分钱价都算不出来（billingType=${m.billingType} pointRate=${m.pointRate} fixedPoints=${m.fixedPoints}）—— 会报 0 点`)
  }
  /*
   * 分档表的键要能跟 resolutions 对上，否则 perSecondRate 命中不了，
   * 只能退回「取最贵那档」—— 不会少报，但每一单都按最贵的吓唬人。
   */
  // 两张分档表同一套判法：一口价那张（fixedPointRates）2026-09-04 才被上游加出来
  for (const [which, table] of [['pointRates', m.pointRates], ['fixedPointRates', m.fixedPointRates]] as const) {
    for (const [side, tbl] of Object.entries(table ?? {})) {
      const keys = Object.keys(tbl ?? {})
      const miss = keys.filter((k) => !(m.resolutions ?? []).some((r) => r.toLowerCase() === k.toLowerCase()))
      if (miss.length) say(`${m.id}：${which}.${side} 里的 ${miss.join('、')} 不在 resolutions（${(m.resolutions ?? []).join('/')}）里，命中不了会按最贵那档报`)
    }
  }
}

function checkImage(m: ImageModel) {
  const un = extra(m, m.viaSource ? SOURCE_IMAGE_KEYS : IMAGE_KEYS, '图片')
  if (un.length) say(`${m.id}：网关多报了 ${un.join('、')}`)
  // 源站按 selectable 和运行状态共同选型；不能套用直连目录的可用性审计。
  if (m.viaSource) return
  /*
   * 模型自报的不可用。我们只读渠道那层的 available，这一层从来没读过 ——
   * 今天全 true 所以没事，真出现 false 就是「面板上还列着、挑中了才发现下不了单」。
   */
  if ((m as { available?: boolean }).available === false) {
    say(`${m.id}：模型自己报了 available:false，而我们只看渠道那层的可用性 —— 它还会出现在面板和 /api/models 里`)
  }
  const up = extra(m.parameters, IMAGE_PARAMS, '图片.parameters')
  if (up.length) say(`${m.id}：parameters 里有我们不读的 ${up.join('、')}（读了也不送，等于这几栏不存在）`)
}

/**
 * `seedance.ts` 那份官方规格表**还该不该留着**。
 *
 * 报告的规矩是「平时一行不印，响一次就一定是新东西」，所以这儿**不复述差异** ——
 * 网关今天报错（拿 2.0 的 9/3/3 套 2.5）正是那份表存在的理由，天天印一遍
 * 三天后就没人看了。只印两种**要动手**的情况：
 *
 *   - 某一条网关自己改对了 → 那条覆盖可以删，不删就是拿一份不再有出处的写死数盖真数据；
 *   - 冒出一个官方形状的新版本、表里没有 → 得去翻官方文档补一行，
 *     在那之前它走的是网关报的数（可能又是家族默认值漏改）。
 *
 * 渠道 I 那三条中转（`sd5-seedance-2.0` 这种带点的写法）不算官方形状，不走
 * 官方 9/3/3 覆盖；已确认的图片 5 张上限由 `seedanceChannel()` 单独保护。
 */
const OFFICIAL_SEEDANCE_ID = /seedance-\d+-\d+-\d{6}/
function checkSeedance(models: VideoModel[], fixes: string[]) {
  for (const m of models) {
    // 源站根本没应用本地官方覆盖；空 fixes 不能当成“网关已修正”的证据。
    if (m.viaSource) continue
    if (!officialSeedance(m.id)) {
      if (OFFICIAL_SEEDANCE_ID.test(m.id)) {
        say(`${m.id}：官方形状的 seedance 新版本，src/gateway/seedance.ts 里没有它 —— 去翻一下官方「使用限制」补一行，眼下它按网关报的数走`)
      }
      continue
    }
    /*
     * 这儿不能拿 `seedanceDrift(m)` 重算：传进来的是**已经盖过官方数**的清单
     * （`discover()` 的出口），重算恒为空。差异是盖之前算的，在 `Discovery.seedanceFixes` 里。
     */
    if (!fixes.some((f) => f.startsWith(`${m.id}：`))) {
      say(`${m.id}：网关现在报的数已经和官方一致了 —— src/gateway/seedance.ts 里对应那条覆盖可以删掉`)
    }
  }
}

/**
 * 库里存着的模型 id 还在不在清单里。改名（ark-）那种改动，老 id 是直接消失的。
 * 3D 卡不算：它的 model 是 Tripo 的版本号（v3.1-20260211），本来就不在网关清单里，算进来每次启动白报一条
 */
function checkStored(ids: Set<string>) {
  let db: DatabaseSync
  try {
    db = new DatabaseSync(paths.db(), { readOnly: true })
  } catch (e) {
    say(`（库打不开，存量 id 这一段跳过：${(e as Error).message}）`)
    return
  }
  try {
    const rows = db.prepare(
      `select 'films.imageModel' as 出处, imageModel as id, count(*) as n from films where imageModel is not null group by imageModel
       union all select 'films.draftVideoModel', draftVideoModel, count(*) from films where draftVideoModel is not null group by draftVideoModel
       union all select 'films.finalVideoModel', finalVideoModel, count(*) from films where finalVideoModel is not null group by finalVideoModel
       union all select 'nodes.params.model', json_extract(params,'$.model'), count(*) from nodes where type != 'model3d' and json_extract(params,'$.model') is not null group by json_extract(params,'$.model')`,
    ).all() as { 出处: string; id: string; n: number }[]
    for (const r of rows) {
      if (r.id && !ids.has(r.id)) say(`存量 id 已经不在清单里：${r.id}（${r.出处}，${r.n} 处）—— 跑到那一条会抛「当前不可用」`)
    }
  } finally {
    db.close()
  }
}


export interface CatalogAudit {
  /** 没见过的栏、算不出来的价、消失了的存量 id —— 要人看的那些 */
  loud: string[]
  /** 见过、决定暂时不读的栏 → 出现在哪几处 */
  known: Map<string, Set<string>>
  counts: { video: number; image: number; channels: number }
}

/**
 * 跑一次体检。**永远不抛** —— 拉不到清单就当没查（网关抖一下不该让服务启动失败），
 * 那种情况回一条 loud 说清楚，让人分得开「查过没事」和「压根没查成」。
 */
export async function auditCatalog(opts: { stored?: boolean } = {}): Promise<CatalogAudit> {
  notes = []
  known = new Map()
  let d
  try {
    d = await discover(true)
  } catch (e) {
    return { loud: [`清单没拉下来，这次没查成：${(e as Error).message}`], known, counts: { video: 0, image: 0, channels: 0 } }
  }
  d.videoModels.forEach(checkVideo)
  d.imageModels.forEach(checkImage)
  checkSeedance(d.videoModels, d.seedanceFixes)
  if (opts.stored) {
    try {
      checkStored(new Set([...d.videoModels.map((m) => m.id), ...d.imageModels.map((m) => m.id)]))
    } catch (e) {
      say(`（存量 id 这一段自己崩了，跳过：${(e as Error).message}）`)
    }
  }
  return {
    loud: notes,
    known,
    counts: { video: d.videoModels.length, image: d.imageModels.length, channels: d.channels.length },
  }
}
