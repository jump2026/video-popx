import { artifacts } from '../db/index.ts'
import type { VideoMode } from '../gateway/types.ts'
import { gatewayModeForVideoNode } from './video-mode.ts'

/**
 * 「这个模型这一档下不了单」—— 按实测记录，不按声明。
 *
 * 这是能力走样的**第三种**，前两种在 `pipeline/generate.ts` 里：
 *   声明多于兑现 —— schema 说图片有 4K，实测 gemini_y 三档都回 ~1.05 MP（`effectiveQuality`）
 *   兑现多于声明 —— capabilities 说 Veo 3.1 Lite 不出同期声，实测条条带音轨（`audioDeliveredBy`）
 *   **声明多于受理** —— 这一份：网关的 `/v1/videos/models` 把 `first_last_frame`
 *     列进 minimax-h3-2k 的 modes，实际下单被顶回来：
 *     `400 unsupported_parameter The selected model does not support one or more parameters.`
 *
 * **2026-08-13 更正：那句「不是我们少送或多送了哪个字段」是错的。**
 * 原来的推理是「换成 first_frame 就过，变量只剩模式这一个」—— 漏掉了一件事：
 * 同一个字段在不同模式下的受理规则可以不一样。网关文档写得明明白白：
 * 「MiniMax H3 2K 的 generateAudio 必须严格传 true 或 false，默认 true；
 * **首尾帧模式不得传该字段**」。而那四次失败**每一次都带着 `generateAudio: false`**，
 * 同一天 Seedance fast 在同一个模式下带着同一个字段 1/1 成功 —— 所以这是
 * 「模型 × 模式 × 字段」三者的规则，不是一整档下不了单。
 *
 * 所以这一份现在分两层，代码里照旧一个模型名、一个模式名都不写死：
 *   `dropVideoFields` —— 这一档被拒过、而摘掉某个**可选**字段还没试过 → 这次就摘掉它试。
 *   `refusedVideoModes` —— 可选字段**已经摘光了**还是被拒，才算这一档真的下不了单。
 * 顺序不能反：先判死一整档，就永远试不到「换一种送法」，而那正是这次的真相。
 *
 * 单独一个文件而不是塞进 generate.ts：`graph.ts` 自动定模式的时候也要用它，
 * 而 domain 那一层不该为了一个 db 查询把整条生成管线（archive / 网关客户端）拖进来。
 */

/** 网关下单模式的人话。和画布的 `modeType` 不是同一层，所以不放 `modes.ts` */
export const VIDEO_MODE_CN: Record<string, string> = {
  text: '文生视频',
  first_frame: '首帧',
  first_last_frame: '首尾帧',
  references: '参考图',
  extend: '续写',
  edit: '编辑',
}

/**
 * 画布上的 `modeType` + 连进来几张图 → 这一单会按哪个网关模式下。
 *
 * 必须和 `produceVideo` 里那一行完全同义（那边是从 first/last/refs 有没有推的，
 * 这边是从模式和图数推的），否则面板标的灰和真下单的判断会对不上 ——
 * 那就成了另一种「显示≠下单」，比不标灰更坏。
 */
export const gatewayModeFor = gatewayModeForVideoNode

/**
 * 下单时**可以摘掉**的那几个字段。
 *
 * 判据是「摘掉之后这一单还是这一单」：模型按它自己声明的默认值走，画面照出，
 * 只是少了一次我们的偏好表达。`mode` / `durationSeconds` / `aspectRatio` / `resolution`
 * 不在此列 —— 那些摘掉等于换了一单，宁可失败也不能悄悄换。
 *
 * 顺序即摘除顺序：一次只摘一个，从最可疑的开始。「最可疑」= 这一档的失败行里
 * 出现得最多的那个（下面 `dropVideoFields` 是这么数的），所以这张表只管收全，不管排序。
 */
const OPTIONAL_FIELDS = ['generateAudio', 'watermark', 'webSearch', 'negativePrompt', 'numInferenceSteps', 'seed'] as const

/** 这一单当时送了哪几个可选字段。`undefined` 的字段入库时就没了，所以「在不在」就是「送没送」 */
function optionalSent(params: Record<string, unknown> | null | undefined): string[] {
  if (!params) return []
  return OPTIONAL_FIELDS.filter((f) => params[f] !== undefined && params[f] !== null)
}

/**
 * 送的**素材形状**。和模式是两件事，但受理规则是两件事一起判的 ——
 * 这一条是 2026-08-18 用户那次 omni-v2v 400 逼出来的。
 *
 * 现场：`omni-v2v` 的 `references` 送「1 张图 + 1 段参考视频」被拒，
 * 而同一档送「5 张图、0 段视频」在 `omni-v2v-no-water` 上成功过两次。
 * 原来的 key 只有（模型 × 模式），于是那一次失败把整个 `references` 判死，
 * 面板上「图片参考 / 全能参考」两档一起变灰 —— 这个模型从此没法用了，
 * 而真相只是「它的 references 不收视频」。**一次形状不对，废掉一整档，
 * 正是用户说的「让用户不可用」。**
 *
 * 只分「带没带参考视频」这一刀，不按条数细分：
 * 全库 5 单带参考视频的记录（3 个模型）**一单都没成功过**，
 * 而不带视频的成功是常态 —— 数据支持得起的分辨率就到这儿，再细就是编。
 *
 * 挂了几个参考、什么类型，决定落到哪个模态、以及**能不能提交**。
 * 也就是说形状本来就是模态判据的一半，我们这儿把它漏了。
 */
export type RefShape = 'plain' | 'withVideo'

const shapeOf = (params: Record<string, unknown> | null | undefined): RefShape => {
  const v = params?.referenceVideos
  return Array.isArray(v) && v.length > 0 ? 'withVideo' : 'plain'
}

/** 这条记录算不算「网关收下了」。running 也算：发了 jobId 那一步就是受理本身 */
const accepted = (status: string) => status === 'completed' || status === 'running'
const refusedRow = (a: { status: string; error?: string | null }) =>
  a.status === 'failed' && (a.error ?? '').includes('unsupported_parameter')

/**
 * 这个模型的这一档下单时该**摘掉**哪几个可选字段。
 *
 * 判据：这个字段在这一档被 `unsupported_parameter` 拒过，而且**从没在这一档成功过**。
 * 一次成功就翻案，和 `refusedVideoModes` 是同一条规矩的字段版。
 *
 * 单向性是有代价的、也是故意的：摘掉之后我们再不会主动送它，所以上游哪天修好了，
 * 记录里也不会自己长出「带着这个字段成功」的行。代价只是少一次偏好表达
 * （音频开关退回模型默认），而反过来每次都去赌一遍，代价是每一单都失败。
 */
export function dropVideoFields(model: string, mode: VideoMode | string): Set<string> {
  const bad = new Map<string, number>()
  const good = new Set<string>()
  for (const a of artifacts.ordersBy(model, 'video')) {
    if (a.params?.mode !== mode) continue
    const sent = optionalSent(a.params)
    if (refusedRow(a)) for (const f of sent) bad.set(f, (bad.get(f) ?? 0) + 1)
    else if (accepted(a.status)) for (const f of sent) good.add(f)
  }
  return new Set([...bad.keys()].filter((f) => !good.has(f)))
}

/**
 * 这个视频模型的哪几档**下不了单**。
 *
 * 判据：这一档**在可选字段已经摘光的情况下**被拒过，而且一次都没成功过。
 * 成功一次就翻案 —— 上游随时会修好，那时记录里会出现成功行，这里立刻不再拦。
 * 所以代码里一个模型名、一个模式名都不写死。
 *
 * 「摘光了才算数」这一条是 2026-08-13 补的，而且是这个文件最要紧的一行：
 * 少了它，minimax-h3-2k 的首尾帧会因为四次**带着 generateAudio** 的失败被判死，
 * 而真正下不了单的从来只是那个字段（见文件头）。
 *
 * 只认 `unsupported_parameter` 这一个错误码：超时、渠道抖、余额不足都跟模式无关，
 * 拿它们判死一整档，等于把偶发故障变成永久残废。
 *
 * `shape` 是 2026-08-18 加的第三个判据（见 `RefShape`）：**同一档、不同素材形状，
 * 受理规则可以不一样**，所以只有形状相同的历史行才互相作数。
 * 默认查 `plain`（不带参考视频）—— 面板置灰、CLI 列「下不了单的档」走的都是这一路，
 * 它们问的本来就是「这档一般能不能用」，不该被一次「多送了段视频」的失败带塌。
 */
export function refusedVideoModes(model: string, shape: RefShape = 'plain'): Set<VideoMode> {
  const refused = new Set<VideoMode>()
  const ok = new Set<VideoMode>()
  for (const a of artifacts.ordersBy(model, 'video')) {
    const mode = a.params?.mode
    if (typeof mode !== 'string') continue
    if (shapeOf(a.params) !== shape) continue
    if (refusedRow(a)) {
      if (!optionalSent(a.params).length) refused.add(mode as VideoMode)
    } else if (accepted(a.status)) {
      ok.add(mode as VideoMode)
    }
  }
  for (const m of ok) refused.delete(m)
  return refused
}

/**
 * 「这个模型出不了这个画幅」—— 同样按实测记，不按声明。
 *
 * 2026-09-16 花点数验出来的第四种走样，形状和上面那三种一样，但这一次是**画幅**：
 *   · gpt-image-2 的模型 schema 里明明白白有 `2:1`；
 *   · 它下面 8 条渠道，ip233 明说只给 1:1/16:9/9:16/4:3/3:4，
 *     其余（x08、ip233_ge_gpt…）**一个画幅都不声明**，于是任何静态判据都排除不掉它们；
 *   · 而真下单每一发都是 `400 channel_parameter_unsupported`，
 *     拿「纯 2:1、不带任何 scene 参数」的一发做过对照，一样被拒 —— 是画幅的事。
 *   · 同一天 doubao-seedream-5-0-260128 真出得了：2880×1440，比例 2.000，扣 2 点。
 *
 * 所以画幅这件事只有**下过单**才知道。判据和视频那两条一致：
 * 被拒过、而且**从没在这个画幅上成功过**，才算这个模型出不了它；一次成功就翻案。
 *
 * 代价写在这儿：一套新部署上这张表是空的，所以第一发仍然会失败一次 ——
 * 但那一发是 400、**一点没扣**，之后就再也不会挑到它了。
 */
export function refusedImageRatios(model: string): Set<string> {
  const refused = new Set<string>()
  const ok = new Set<string>()
  for (const a of artifacts.ordersBy(model, 'image')) {
    const ratio = a.params?.aspectRatio
    if (typeof ratio !== 'string' || !ratio) continue
    // 画幅被顶回来时网关报的是 channel_parameter_unsupported（渠道不吃这组参数），
    // 跟视频那条 unsupported_parameter 不是同一句，所以两句都认
    const err = (a.error ?? '')
    if (a.status === 'failed' && (err.includes('channel_parameter_unsupported') || err.includes('unsupported_parameter'))) {
      refused.add(ratio)
    } else if (accepted(a.status)) {
      ok.add(ratio)
    }
  }
  for (const r of ok) refused.delete(r)
  return refused
}
