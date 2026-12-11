import type { Artifact } from './types.ts'
import { VIDEO_MODE_CN } from './refusals.ts'
import { runMode } from '../mode.ts'
import { safeSourceMediaMessage } from '../source/errors.ts'

/** 单机版里看卡的人就是管理员，「联系管理员」那几句要改成告诉他自己去哪儿处理 */
const standalone = () => runMode() === 'single'

/**
 * 一条失败**怎么说给人听、怎么说给 AI 听**。
 *
 * 起因是用户 2026-09-02 那句：「模型的异常，在画布上必须说商业一点的用户能看懂的话，
 * 当然也要 AI 能看懂，这样遇到问题的时候，可以很好地抓住细节反馈给你修改。」
 * 也就是**两层**，服务的对象不同、内容也不该相同：
 *
 *   上层给人：为什么没成 / 钱扣没扣 / 下一步怎么办。三件，不多说第四件。
 *   下层给 AI：原始码 + 模型 id + 模式 + 送了哪些参数，一颗按钮整块带走。
 *
 * **判断这件事早就有了，缺的一直是措辞。** 分类判据是从库里 1288 条真失败行数出来的
 * （`status='failed' AND error IS NOT NULL`，去掉 request id 之后大约 60 个措辞家族），
 * 而不是照着上游文档编的 —— 编出来的类目会漂亮地覆盖一堆从没发生过的情况，
 * 同时漏掉真正天天在发生的那几种（最大的一类是「上游超时」，142 条，
 * 任何一份上游文档里都不会把它列成一个错误码）。
 *
 * 和 `pipeline/generate.ts` 的 `isChannelUnavailable` 是**两件事，别合并**：
 * 那一份回答「要不要换一条渠道再试」，是**处置**；这一份回答「怎么跟人说」，是**措辞**。
 * 两者的边界不重合 —— 举一个：`all_channels_unavailable` 在那边是「**不**换渠道」
 * （换了也没用，全下线了），在这边跟 `channel_unavailable` 是同一句人话
 * （「上游这会儿挤不出资源，等一会儿重跑」）。合成一个判据，两边都得将就。
 *
 * 这份**不进 db、不落库**，是渲染时现算的纯函数。故意的：
 * 措辞改好之后，库里所有老的失败行立刻跟着变好；存下来的话，改一次措辞
 * 只对以后的失败生效，而失败恰恰是那种「看一次就删了」的数据，攒不出量来。
 */

/** 归到哪一类。给 AI 和日志用的机器名，人看的是 `why` */
export type FailCat =
  | 'moderation'  // 内容审核挡下
  | 'oversize'    // 素材 / 提示词超过这个模型的上限
  | 'unsupported' // 这个模型这一档不受理某个参数
  | 'gone'        // 这个模型上游已经没有了（改名 / 下架）
  | 'quota'       // 上游账户的额度 / 凭据
  | 'ours'        // 我们这边掐的（重启、判死、预演快照）
  | 'gateway'     // 请求没走到模型（中间那层回了网页）
  | 'busy'        // 渠道抖 / 超时 / 限流 / 忙
  | 'unknown'

export interface FailRead {
  cat: FailCat
  reason?: string
  /**
   * 卡上那条 24px 状态条最左边那几个字，**四到六个**。
   *
   * 它替掉的是原来那个恒定的「失败」—— 那两个字每一条失败都一样，
   * 等于整行里唯一保证不被省略号裁掉的位置，被一句每次都相同的废话占着。
   * 判据是「扫一眼要不要管」：「上游忙」不用管，「没过审核」得改词，
   * 两种处置完全相反，而这一栏是唯一保证看得见的地方。
   */
  head: string
  /** 为什么没成。一句，人话 */
  why: string
  /** 下一步怎么办。一句，人话 */
  next: string
  /**
   * 原样重跑有没有意义。上层那颗按钮的文案照它改口 ——
   * 「再试一次」和「改了再试」对用户是两件完全不同的事，而我们是知道的那一方。
   */
  retry: 'same' | 'changed' | 'never'
}

/**
 * 顺序即优先级，**从最具体排到最宽**。
 *
 * 最后那条 `busy` 里有一个 `/上游/`，它宽到会吃掉上面好几类的措辞
 * （「上游图片服务请求超时」是 busy，但「视频上游余额不足」是 quota）——
 * 所以 quota 必须排在它前面。这不是可以随手调的顺序。
 */
const RULES: Array<{ cat: FailCat; re: RegExp; retry: FailRead['retry'] }> = [
  // 审核。中英文各有好几套说法，逐条都是库里真出现过的
  { cat: 'moderation', retry: 'changed', re: new RegExp([
    'new_sensitive', 'input image sensitive', 'content moderation',
    '内容政策', '内容安全审核', '防护限制', '安全政策', '违反',
    'usage policies', 'appear to be unsafe', 'copyright',
    '不能帮助制作', '无法用于生成图像',
    // 「The prompt couldn't be submitted. It might reference a real person which is not
    // allowed.」这一句「违反」「policy」一个都没有，上面几条一条都匹配不上
    'couldn.?t be submitted', 'not allowed',
    // 「The request failed because the input image 'content[5]' may contain real person.」
    // 57 条，是没归上类里最大的一支，而且它比别的审核话术**多说了一件事**：
    // 方括号里那个下标点名了是第几张参考图触的线。所以 next 那句要请人去看原文
    'contain real person',
  ].join('|'), 'i') },

  // 超限。判据是「上游把上限的数写出来了」—— 那种错误用户自己就能改对
  { cat: 'oversize', retry: 'changed', re: new RegExp([
    '最多支持',
    '不能超过', '最多 \\d', 'at most \\d+ reference', '字符，当前',
    /*
     * 「提示词 4814 字，超过 Seedance 2.5 的上限 4000 字」5 条。这句是**我们自己**
     * 下单前拦下来写的，所以能整句认。写成「的上限 \\d」而不是「超过 …… 上限」：
     * 后者会吃掉 ours 那条「超过 24 小时上限」（27 条），而 oversize 排在 ours 前面 ——
     * 那正是这张表最上面那段说的、不能随手调的顺序。
     * 交叉验过：命中「的上限 \\d」的 5 条里，含「小时上限」的是 0 条。
     */
    '的上限 \\d',
  ].join('|'), 'i') },

  // 参数不受理。`refusals.ts` 认的是同一个码，那边据此摘字段，这边据此说话
  { cat: 'unsupported', retry: 'changed', re: new RegExp([
    'unsupported_parameter', 'invalid_parameter', '不支持的图片参数',
    'invalid_channel', '不兼容', 'incompatible with the requested parameters',
    '不能在同一条图片渠道上同时生效', '没有能接收参考图.*可用图片渠道',
    'unmarshal .* into go struct',
    /*
     * 「The parameter `size` specified in the request is not valid: size must be one of
     * 'WIDTHxHEIGHT', '2k', '3k', or '4k'.」—— 上游把**合法取值列出来了**，
     * 这是「某个参数不受理」最清楚的一种形状。库里眼下只有 1 条，
     * 按这份文件开头的规矩，1 条不该开一个新类目 —— 但这不是开新类目，
     * 是往已有的 unsupported 里加一条**认得出来的签名**：
     * 2026-09-01 那桩 Seedream 的 `size` 按名字分错族、六单全 400（CLAUDE.md 记着），
     * 报的就是这一句。这类枚举被顶回来的事上游还会再出。
     */
    'must be one of',
  ].join('|'), 'i') },

  /*
   * 模型没了。「Invalid request: model nano-banana-pro-1k not found」25 条是上游的说法，
   * 「图片模型 nanobanana 当前不可用。可用：…」是我们自己发现之后的说法 ——
   * 同一件事的两头，人话该是同一句。**它不能混进 quota**：额度那一类用户什么都做不了，
   * 这一类换个模型立刻就好，处置正相反。上游模型清单在我们不动代码的时候也会变
   * （check-catalog.ts 那段，2026-09-01 一天之内视频模型 19→25 还改了三个 id），
   * 所以这不是罕见事故。
   */
  { cat: 'gone', retry: 'changed', re: new RegExp([
    'model .* not found', '当前不可用。可用：',
  ].join('|'), 'i') },

  // 上游账户。**必须排在 busy 前面**，见上面那段
  { cat: 'quota', retry: 'never', re: new RegExp([
    '预扣费额度失败', '余额不足', 'credentials are unavailable',
    'no .*provider available', 'sso did not return', 'token invalid or expired',
    /*
     * Tripo 2010「积分不足」，gateway/tripo.ts 翻成「3D 服务暂时不可用（服务方额度不够了…）」。
     * 是我们自己的 Tripo 账号没钱了，不是用户没钱、也不是上游忙：不认这一句的话它会落进下面 busy 的
     * 「暂时不可用」，retry=same —— 莎莎原卡连跑三次、用户的 AI 照 fail.retry 接着重发，次次一样
     */
    '服务方额度不够',
  ].join('|'), 'i') },

  // 我们自己掐的。这几句都是本仓库自己写出来的，所以能整句认
  { cat: 'ours', retry: 'same', re: new RegExp([
    // 「\\d+ 小时上限」写成模式而不是整句：这条线 2026-09-03 从 1 小时改到 24 小时，
    // 上一版把小时数抄进了匹配串，改死线的人不会想到还要来改分类器。2026-10-13 图片改成 15 分钟，单位也写成两种
    '服务重启', '预演快照', '恢复次数已用完', '超过 \\d+ (?:小时|分钟)上限', '按失败处理',
  ].join('|'), 'i') },

  // 中间那层回了网页，请求根本没到模型
  { cat: 'gateway', retry: 'same', re: new RegExp([
    '回的是一张错误网页', '<!DOCTYPE html', 'cloudflare', 'invalid or incomplete response',
  ].join('|'), 'i') },

  // 剩下的忙 / 抖 / 超时。前面几类都过了才轮到它，所以这里可以放宽
  { cat: 'busy', retry: 'same', re: new RegExp([
    'channel_unavailable', '所有生成渠道', '可用渠道不存在', 'no available channel',
    '渠道(暂时)?不可用', '暂时不可用', '暂时无法创建', '超时', 'timed out',
    'timeout', 'high demand', '\\b429\\b', 'too many requests', 'saturated',
    'system under load', '忙不过来', '请稍后重试', '稍后再试', 'try again',
    '\\b50\\d\\b', 'server_error', 'fetch failed',
    '这会儿不通', '连不上模型服务',
    'job_not_found', '生成未完成',
    // 下划线那种写法：PUBLIC_ERROR_VIDEO_GENERATION_TIMED_OUT。上面的 'timed out' 带空格，
    // 匹配不上 —— 同一件事两种拼法只认一种，正是 generate.ts 那两次踩过的坑
    'timed_out',
    // 传输层断在半路：「upstream async session error: … curl: (35) BoringSSL SSL_connect」。
    // 和已经在列的 'fetch failed' 是同一族，不是为这两行现编的类目
    'upstream async session', 'boringssl', 'ssl_connect',
  ].join('|'), 'i') },
]

const SAY: Record<FailCat, { head: string; why: string; next: string }> = {
  moderation: {
    head: '内容审核未通过',
    why: '提示词或参考素材未通过模型的内容审核。',
    next: '请调整提示词或更换参考素材后重试。',
  },
  oversize: {
    head: '超出模型限制',
    why: '提示词长度或参考素材超出了当前模型的限制。',
    next: '请减少提示词或参考素材后重试，具体限制可查看错误详情。',
  },
  unsupported: {
    head: '生成设置不支持',
    why: '当前模型不支持所选的生成设置或素材组合。',
    next: '请检查生成模式、参考素材和参数设置后重试。',
  },
  gone: {
    head: '模型不可用',
    why: '所选模型目前无法使用。',
    next: '请在模型列表中选择其他可用模型。',
  },
  quota: {
    head: '生成服务不可用',
    why: '生成服务的账户配置或额度异常。',
    get next() { return standalone() ? '请到「后台管理 → 密钥」检查 key；额度不足请到 webdev.popx.com 充值。' : '请联系管理员处理，并提供错误详情。' },
  },
  ours: {
    head: '生成已中断',
    why: '任务因服务中断或等待超时而结束，未取得生成结果。',
    next: '请确认任务记录后重试；如仍失败，请联系管理员。',
  },
  gateway: {
    head: '生成服务连接异常',
    why: '生成服务返回异常，暂时无法取得结果。',
    next: '请稍后重试；如持续出现，请复制错误详情联系管理员。',
  },
  busy: {
    head: '生成服务繁忙',
    why: '生成服务暂时繁忙或响应超时。',
    next: '请稍后重试，无需修改提示词。',
  },
  unknown: {
    head: '生成失败',
    why: '本次生成未能完成，上游未提供可识别的具体原因。',
    next: '请查看错误详情；如问题持续，请复制详情联系管理员。',
  },
}

/** 一句失败原文 → 怎么说。空字符串也认（那是「失败了但一个字都没回」，仍然归 unknown） */
export function readFailure(raw: string | null | undefined): FailRead {
  const s = String(raw ?? '')
  const specific = specificFailure(s)
  if (specific) return specific
  const hit = RULES.find((r) => r.re.test(s))
  // Generic request rejection identifies no unsupported parameter or material.
  if (!hit && /invalid_request|invalid video generation request/i.test(s)) return {cat:'unknown',reason:'request_rejected',head:'请求未被受理',why:'渠道拒绝了本次请求，但未返回可识别的具体原因。',next:'请复制错误详情，核查渠道的原始拒绝原因。',retry:'same'}
  const cat = hit?.cat ?? 'unknown'
  return { cat, retry: hit?.retry ?? 'same', ...SAY[cat] }
}

/** Specific upstream evidence wins. A generic moderation message cannot identify an input. */
function specificFailure(s: string): FailRead | null {
  const say = (cat: FailCat, reason: string, head: string, why: string, next: string, retry: FailRead['retry'] = 'changed'): FailRead => ({ cat, reason, head, why, next, retry })
  // 本地已知签名优先于“上游/不支持”等泛化分类；没有发出生成，不能据此推断渠道故障。
  if (/^本地下单前校验：|^连进来的参考素材还没有产物：/.test(s)) return say('ours', 'source_adapter_unsupported', '本地校验未通过', s, '按具体原因核对卡片模式、参考素材和实时目录；不要自动换模型、补素材或重新下单，也不能据此判断上游故障。', 'never')
  if (/^源站暂不支持此参考方式(?:：当前模型目录未声明所需素材能力)?$/.test(s)) return say('ours', 'source_adapter_unsupported', '本地适配拦截', '本地参考适配守卫拒绝了请求，尚未提交源站；这条错误不能证明上游服务故障。', '请核对开源站运行版本和源站目录声明的模式，不要自动换模型或上传新素材重试。', 'never')
  // 必须先于 timeout / moderation / unsupported：平台回执不授权 Agent 另起收费任务。
  if (/该模型处于渠道冷却期|model_temporarily_unavailable/.test(s)) return say('busy', 'source_job_failed', '渠道冷却中', s, '本次明确未提交；等待冷却结束后由用户决定手动重试，不要自动换模型下单。', 'never')
  if (/\bcontent_rejected\b/.test(s)) return say('moderation', 'source_content_rejected', '内容审核未通过', safeSourceMediaMessage(s), '请根据源站的具体说明检查提示词和参考素材；源站未说明的触发项不能猜测。调整后仅由用户决定手动重试，不要由 Agent 自动重发或换模型。')
  if (/\bparameter_unsupported\b/.test(s)) return say('unsupported', 'source_parameter_unsupported', '参数组合不受支持', safeSourceMediaMessage(s), '请根据卡片与实时目录调整参数后由用户手动重试；不要由 Agent 自动删字段、换模型或重发。')
  if (/\bgeneration_timeout\b/.test(s)) return say('busy', 'source_job_failed', '生成任务超时', safeSourceMediaMessage(s), '源站已报告生成超时；请保留原任务核对结果与计费，不要自动重发、换模型或重复退款。', 'never')
  if (/\bupstream_task_failed\b/.test(s)) return say('busy', 'source_upstream_task_failed', '上游任务失败', safeSourceMediaMessage(s), '本轮换模由后端统一处理，请查看最终停止原因；不要自行重新下单或开启另一轮重试。', 'never')
  if (/^(?:[a-z][a-z0-9_]{0,63}: )?源站(?:任务失败|任务待核对|请求失败)（|^源站生成失败，请按任务号联系管理员核对/.test(s)) return say('unknown', 'source_job_failed', '源站任务待处理', s, '请保留原任务并联系源站核对；待用户明确要求后再决定是否重新生成，不要自动换模型下单。', 'never')
  if (/^源站暂不支持同期声开关、采样步数、联网搜索或自动时长$|^源站暂不支持采样步数、联网搜索或自动时长的本地参数适配$/.test(s)) return say('ours', 'source_adapter_unsupported', '本地适配拦截', '请求被开源站的参数适配守卫拦截，尚未提交源站。', '请管理员核对当前运行版本和模型实时能力；不要反复删除参数或换模型重试。', 'never')
  if (/提交结果未确认|创建任务时网络中断，无法确认是否已下单/.test(s)) return say('ours', 'submission_uncertain', '提交未确认', '未收到任务号，无法确认上游是否已受理；请勿重复生成。', '请联系管理员核对原任务；确认受理结果后再决定是否重试。', 'never')
  /*
   * 我们自己的下单闸（`domain/models.ts` 的 assertUsable）拦下来的两种。2026-10-07 补：
   * 原来哪条规则都不认，落进 unknown / retry:'same'，画布 Agent 就照着说「拿同一个 nodeId 再跑一次」，
   * 卡上还写「上游未提供可识别的具体原因」—— 两句都是错的：单根本没发出去，原样重跑永远是同一句。
   * 字面量跟着 models.ts 那两句走（DISABLED / CERTIFIED_ONLY）；这里不 import，免得把数据层拉进纯函数。
   */
  if (/已经在后台停用/.test(s)) return say('gone', 'model_disabled', '模型已停用', '所选模型已被管理员停用，这一单没有发出去，没有扣点。', '请换一个还开着的模型后重试。')
  if (/仅供认证用户/.test(s)) return say('gone', 'model_certified_only', '模型仅限认证用户', '所选模型只开放给认证账号，这一单没有发出去，没有扣点。', '请换一个未标认证的模型，或联系管理员认证账号。')
  /*
   * 直连 Seedance（GW / 国际，direct-seedance.ts）的**素材入库阶段**失败。这句话的签名是
   * 「素材准备失败（视频还没下单，没扣点）」—— 视频压根没下,所以不管底下是超时、限流、上游那层抖还是库满,
   * 处置都一样:没扣点、再点一次就行。**必须排在下面的 policy / timeout 之前**,否则:
   *   · 「…TimeoutError…」被 busy 的 timeout 吃掉 → 卡上写「先查看任务状态」，可根本没有任务；
   *   · 「…素材库满…」「…UpstreamError…」谁都认不出 → 落进 unknown 的「上游未提供具体原因」。
   * 两种都是 10-16 国际上线当天真出过的。素材**审核**没通过是唯一例外：那是真审核，要换图，归 moderation。
   */
  if (/素材准备失败（视频还没下单/.test(s)) {
    // 参考视频入库不再退回外链（direct-seedance.ts 文件头，10-19）：视频那几种在这儿说清，别再写成「参考图」
    // 参考音频同理（10-19 深夜起也只走素材库）
    const kind = s.match(/参考(视频|音频)进不了素材库/)?.[1] ?? null
    const what = kind ? '参考' + kind : '参考图'
    if (/素材审核没通过|asset_failed/.test(s)) return say('moderation', 'asset_rejected', what + '未通过审核', what + '入库时被上游判定未通过内容审核，视频没有下单，没有扣点。', kind === '视频' ? '请更换这段参考视频（或截掉敏感的那几秒）后重试。' : kind === '音频' ? '请更换这段参考音频后重试。' : '请更换相关参考图后重试。')
    const spec = s.match(/参考(视频|音频)进不了素材库：((?:时长|宽高比|读不出|转码后|转成)[^。|]*)/)
    if (spec) return say('unsupported', spec[1] === '视频' ? 'video_asset_spec' : 'audio_asset_spec', '参考' + spec[1] + '不合素材库规格', '参考' + spec[1] + spec[2] + '。视频没有下单，没有扣点。', spec[1] === '视频' ? '换一段 2–30 秒、宽高比 0.4–2.5 的视频，或先截一段再用。' : '换一段 2–30 秒的音频（mp3 / wav），或先剪一段再用。')
    if (/素材库满/.test(s)) return say('busy', 'asset_quota', '素材库暂时腾不出位置', '素材库满了，能删的都删了，剩下的最近两小时都在用；视频没有下单，没有扣点。', '请稍后重试，系统会自动清理不再使用的素材。', 'same')
    return say('busy', 'asset_prep', what + '准备失败', what + '入库时上游未成功受理，视频没有下单，没有扣点。', '多为上游素材服务临时波动，请稍后再点一次生成。', 'same')
  }
  /*
   * 片段重拍下单前的区间闸（generate.ts 的 checkRetakeSpans，按厘秒判）。**必须排在 policy 前面**：
   * 这句的老措辞是「有一段不合规整单就跑不了」，「不合规」正好在下面的审核正则里 ——
   * 2026-09-27 有一单（段长 3.97 秒）就这样被说成「上游拒绝了本次内容」，
   * 画布 Agent 照着劝用户改提示词，其实请求根本没发出去。库里的老行靠这条认回来。
   */
  /*
   * 官方人像素材（domain/portraits.ts，10-19）。我们自己的闸（撤下 / 停用 / 到期 / 没认证 / 卡上的图被换过 / 非国际模型 / 提示词写了素材 ID）
   * 都在下单前，原句就是人话；上游说素材 ID 不存在或没权限（填错、授权被撤回）是另一种，要找管理员。都排在审核正则前面
   */
  if (/官方人像素材|官方数字人 \/ 真人素材|人像卡对应的素材|授权已到期|只给认证用户用|别写素材 ID/.test(s)) {
    return say('unsupported', 'portrait_gate', '人像素材用不了', s.replace(/^[^：]{0,40}：(?=连了官方|提示词里别写)/, '').slice(0, 200), '照上面那句改了再跑；提交前已拦下，没扣点。')
  }
  if (/asset:\/\/|asset[_ -]?id|asset-\d{14}-[a-z0-9]{5}/i.test(s) && /not[_ ]?(?:found|exist)|invalid|unauthori[sz]ed|forbidden|permission|denied|不存在|无权/i.test(s)) {
    return say('unsupported', 'portrait_asset', '人像素材上游不认', '上游说这条素材 ID 不存在，或这个账号没权限用（可能登记时填错、授权被撤回或过期）。', '请管理员在「后台管理 → 人像库」核对这条素材；同样的卡原样重跑还是这个结果。', 'never')
  }
  const segGate = s.match(/(第 \d+ 段[^。]*)。有一段不(?:合规|满足条件)整单就跑不了/)
  if (segGate) return say('unsupported', 'segment_range', '片段区间不符合要求', segGate[1] + '。提交前已拦下，未发出生成请求。', '请调整片段起止时间后重试：每段 4–30 秒、不能重叠、不能超出源片。')
  const policy = /moderation|safety|unsafe|sensitive|content[_ .-]*policy|responsibleaipolicy|审核|不合规|违规|copyright|real person|安全政策|内容政策|prohibited|nsfw/i.test(s)
  if (policy) {
    // 2026-09-21 实测 Seedance 2.5：「the output audio may be related to copyright restrictions」——
    // 上一版只认 output image / video，音轨那条掉进「未说明」兜底，卡上看不出是配乐撞了版权
    const output = /(?:^|\b)new_sensitive\b|output(?:[_ .-]*(?:image|video|audio|new_sensitive|sensitive))|generated[_ .-]*(image|video|audio)|生成结果|生成的.{0,3}(图片|视频|音频|音轨)/i.test(s)
    const audioOut = /output[_ .-]*audio|generated[_ .-]*audio|生成的.{0,3}(音频|音轨)/i.test(s)
    const image = /input[_ .-]*image|reference[_ .-]*(image|picture)|参考图|输入图|image[_ .-]*(sensitive|moderation)|image content/i.test(s)
    const prompt = /prompt|input[_ .-]*text|提示词|输入文本/i.test(s)
    const ambiguous = /prompt or|prompt and|提示词或|提示词和|reference material/i.test(s)
    const copyright = /copyright|版权/i.test(s)
    const realPerson = /real person|真人/i.test(s)
    if (output && audioOut) return say('moderation', 'output_audio_policy', copyright ? '生成音轨涉及版权' : '生成音轨未通过审核', copyright ? '上游判定生成出的音轨涉及版权限制，整条视频被拒。' : '上游判定生成出的音轨未通过内容审核。', '请改掉提示词里指名的歌曲、歌手或现成配乐，改成描述风格与情绪后重试；参考素材里带的音轨也换掉。')
    if (output) return say('moderation', 'output_policy', '生成结果未通过审核', copyright ? '上游判定生成结果涉及版权限制，未提供可用结果。' : '上游判定生成结果未通过内容审核。', '请调整创作内容后重新生成。')
    /*
     * 「input image … may contain real person」是 Seedance 的真人检查（火山 / BytePlus 同一句）。
     * 原来 next 一律「更换参考图」—— 用户要本人出镜时，AI 照这句去拿图片模型重画一张脸顶上，越画越不像
     * （10-29 yibing）。而 GW / 国际两家下单前先入素材库，本人原照能过（同日实测两家 2.5 都成）。
     * 这里拿不到模型，所以这句话要对两种情况都成立：网关的就换那两家，已经是那两家的就换一张原照。
     */
    if (image && !ambiguous && !prompt && /contain real person/i.test(s)) return say('moderation', 'image_policy', '参考图被判含真人', '上游判定参考图里有真人，这个模型不收。', '真人照片换成 id 以 intl- / gw- 开头的同版本 Seedance 再跑（这两家下单前先把参考存进素材库，真人照片能过；仅认证用户）。已经是这两家的，换一张脸清楚的原照；别拿图片模型照着重画一张脸来顶替，画出来就不是本人了。')
    if (image && !ambiguous && !prompt) return say('moderation', 'image_policy', '参考图未通过审核', realPerson ? '上游判定参考图可能含有该模型不接受的真人内容。' : copyright ? '上游判定参考图涉及版权限制。' : '上游明确指出参考图未通过内容审核。', '请检查并更换相关参考图后重试。')
    if (prompt && !ambiguous && !image) return say('moderation', 'prompt_policy', '提示词未通过审核', copyright ? '上游判定提示词涉及版权限制。' : '上游明确指出提示词未通过内容审核。', '请调整提示词中的相关内容后重试。')
    if (/input[_ .-]*video|reference[_ .-]*video|参考视频/i.test(s) && !ambiguous) return say('moderation', 'video_policy', '参考视频未通过审核', copyright ? '参考视频素材未通过上游版权审核。' : '上游明确指出参考视频未通过内容审核。', '请更换相关参考视频后重试。')
    if (/input[_ .-]*audio|reference[_ .-]*audio|参考音频/i.test(s) && !ambiguous) return say('moderation', 'audio_policy', '参考音频未通过审核', '上游明确指出参考音频未通过内容审核。', '请更换相关参考音频后重试。')
    return say('moderation', 'policy_unspecified', '内容审核未通过', '上游拒绝了本次内容，但未说明是提示词、参考素材还是生成结果。', '请检查提示词和参考素材，调整后重试。')
  }
  /*
   * 我们自己下单前的预检（limits.ts 的 mediaInputErrors）写的是「宽度 6828px，官方要求 256–5760px。」——
   * 一个「超过 / 上限」都不带，下面那个 limit 认不出。2026-09-24 一位用户一单 H3 就这样
   * 落进 unknown，卡上说「上游未提供可识别的具体原因」，画布 Agent 也跟着查了半天上游 ——
   * 其实请求根本没发出去。原句本身就是人话，摘第一条当 why，文件名不要（那是缓存名）。
   */
  const preflight = s.match(/(?:宽度|高度|宽高比|帧率|共 \d+ 像素)[^。]*官方要求[^。]*。/)
  if (preflight) return say('oversize', 'media_spec', '素材规格不符合要求', preflight[0] + '提交前已拦下，未发出生成请求。', '请更换或处理这份素材后重试。')
  const limit = /超过|超出|超限|上限|最多|至少|最少|不能少于|too (long|large|many|short)|at (most|least)|exceed|max(?:imum)?|min(?:imum)?|limit|length|shorter|longer/i.test(s)
  if (/prompt|提示词|context_length_exceeded/i.test(s) && limit) {
    const max = s.match(/(?:不能超过|上限|最多|at most|max(?:imum)?(?: prompt)?(?: length)?(?: of)?|limited to)[^0-9]{0,15}([0-9]+)/i)?.[1]
    const current = s.match(/提示词(?:共|只有)? *([0-9]+) *字/)?.[1]
    const min = /至少|最少|too short|min(?:imum)?[^a-z]/i.test(s)
    return say('oversize', min ? 'prompt_short' : 'prompt_length', min ? '提示词过短' : '提示词过长', min ? '提示词长度未达到当前模型的最低要求。' : (current ? '提示词共 ' + current + ' 字。' : '提示词长度超出当前模型限制。') + (max ? '上限为 ' + max + ' 字。' : ''), min ? '请补充提示词后重试。' : (current && max && Number(current) > Number(max) ? '请至少删减 ' + (Number(current) - Number(max)) + ' 字后重试。' : '请缩短提示词后重试，参考图数量无需因此减少。'))
  }
  if (/pixel|像素|dimension|尺寸|width|height|宽度|高度/i.test(s) && limit) {
    const pixels = s.match(/at most +([0-9]+)px/i)?.[1]
    return say('oversize', 'image_dimensions', '图片尺寸不符合要求', '图片尺寸或总像素数不符合模型要求。' + (pixels ? '总像素上限为 ' + pixels + '。' : ''), '请调整图片尺寸后重试。')
  }
  if ((/附件|attachment|file|文件|image|图片|request body|payload/i.test(s) && /MB|MiB|bytes|too large|大小|体积/i.test(s) && limit) || /\b413\b|payload_too_large/i.test(s)) {
    const size = s.match(/(?:超过|上限|at most|max(?:imum)?|limit)[^0-9]{0,15}([0-9]+(?:[.][0-9]+)?) *(M[iI]?[bB]|bytes)/i)
    return say('oversize', 'file_size', '附件体积超限', '附件或请求体大小超出上游限制。' + (size ? '上游给出的上限为 ' + size[1] + size[2] + '。' : ''), '请压缩相关附件后重试。')
  }
  if (/duration|时长|合计.{0,12}秒/i.test(s) && limit) return say('oversize', 'duration', '素材时长不符合要求', '视频或音频时长不符合模型的单条或合计时长要求。', '请按模型限制裁剪或补充素材后重试。')
  if (/reference|attachment|参考图|参考视频|参考音频|参考图片|附件/i.test(s) && limit && !/quota|rate.limit/i.test(s)) {
    const n = s.match(/(?:最多支持|最多|at most|max(?:imum)?(?: of)?) *([0-9]+)/i)?.[1]
    return say('oversize', 'reference_count', '参考素材数量超限', '参考素材数量超出当前模型限制。' + (n ? '上游给出的上限为 ' + n + ' 个。' : ''), '请移除多余参考素材后重试，提示词无需因此删减。')
  }
  // config.ts 的 requiredKey 写出来的那句：一把 key 都没配，单没发出去
  if (/还没配置(?:生成服务|大模型)的 key/.test(s)) return say('quota', 'no_key', '还没配置 key', '这台 PopxTV 还没有填这项服务的 key，任务没有发出去，没有扣点。', standalone() ? '请到「后台管理 → 密钥」填写 key 后重试。' : '请联系管理员配置生成服务。', 'never')
  if (/insufficient_quota|insufficient.*(?:balance|credit)|quota.*exhaust|余额不足|额度不足|预扣费额度失败/i.test(s)) return say('quota', 'quota', '生成服务额度不足', '生成服务的账户额度不足，当前无法受理任务。', standalone() ? '请到 webdev.popx.com 给这把 key 充值，充完直接重试，不用重启。' : '请联系管理员处理。', 'never')
  if (/invalid_api_key|invalid.*api.?key|authentication|unauthorized|credentials|token invalid|\b401\b/i.test(s)) return say('quota', 'credentials', '生成服务认证异常', '生成服务的接口凭据无效或已失效。', standalone() ? '请到「后台管理 → 密钥」检查或更换 key。' : '请联系管理员更新服务配置。', 'never')
  /**
   * 「这个分组下没有渠道能接这个模型」。**点名了模型的才算**，那是渠道级配置事件，不是忙。
   *
   * 2026-09-22 实证：海外 Dreamina 整条线路从 09-21 20:00（北京）起消失，
   * `dreamina-seedance-2-5-260628` 和最便宜的 `dreamina-seedance-2-0-mini-260615`
   * 双双报这一句，17 小时没恢复 —— 所以它不是「等一会就好」。而且 request id 是
   * distributor 自己的日期戳格式（`20260922052154…`），不是火山那种 `0217…`，
   * 也就是请求**根本没发到海外**，是分销层在选渠道那步直接拒的。
   *
   * 落在 busy 的时候吐的是「稍后重试，**无需修改提示词**」，于是用户照着连试 8 次，
   * 每次扣 212 点再退。正确的处置是**换一条渠道的同款模型**（当时官方渠道是好的）。
   *
   * 泛指的 `channel_unavailable` / `all_channels_unavailable` 仍旧归 busy（下面的 RULES 里），
   * 那才是真的「挤不出资源，等一会」。**区分特征就是这里点没点名模型**。
   *
   * 归到 `gone` 而不是新开一档：处置和「模型下架了」完全一样 —— 去列表里换一个。
   * 差别只在能不能恢复，而那取决于上游运营，我们答不了，所以 `next` 里不许诺时间。
   */
  // 第三支是直连 GW / 国际自己写的那句（direct-seedance.ts）：上游原文不一定带 for model，不认的话落进 busy 叫人「稍后重试」
  const noChannel = /no available channel for model\s+(\S+)|分组 *\S+ *下模型 *(\S+) *的可用渠道不存在|这把钥匙下没有 *(\S+) *的可用渠道/i.exec(s)
  if (noChannel) return say('gone', 'channel_gone', '渠道暂无线路', '这个模型所在的渠道当前没有可用线路，任务没有进入生成。', '请改选同款模型的其他渠道后重试；原渠道何时恢复取决于上游。')
  if (/concurren|并发|simultaneous|too many.*(?:jobs|tasks)|active.*(?:jobs|tasks).*limit/i.test(s)) return say('busy', 'concurrency', '同时生成任务过多', '当前生成任务数已达到上游并发上限。', '请等待已有任务完成后重试。', 'same')
  if (/\b429\b|rate[_ -]?limit|too many requests|请求频率|限流/i.test(s)) return say('busy', 'rate_limit', '请求过于频繁', '上游限制了当前请求频率。', '请稍后重试，无需修改提示词或参考图。', 'same')
  if (/timed?[_ -]?out|timeout|超时/i.test(s)) return say('busy', 'timeout', '生成服务响应超时', '上游未在规定时间内返回结果。', '请先查看任务状态；确认失败后再重试。', 'same')
  if (/failed to (?:download|fetch)|invalid (?:input|reference) (?:image|video|audio)|invalid (?:image|video|audio) (?:data|file|format|url)|unsupported.*(?:format|mime)|decode|损坏|无法读取|格式不支持|素材已不存在/i.test(s)) return say('unsupported', 'media_unreadable', '参考素材无法读取', '上游无法读取参考素材，可能是文件损坏、格式不支持或链接失效。', '请重新上传可用格式的素材后重试。')
  if (/not allowed|not support|不支持|不能只有音频/i.test(s)) return say('unsupported', 'unsupported_input', '生成设置不支持', '当前模型不支持所选参数或素材组合。', '请检查模型限制并调整后重试。')
  return null
}

/**
 * 钱扣没扣。**这一句必须是数出来的，不能按类别猜** ——
 * 同一句「上游超时」，有 jobId 的那次网关照样收了钱，没 jobId 的那次一分没花。
 *
 * 四种情形对应 `points` / `settled` / `refunded` 三列的真实组合
 * （`pipeline/generate.ts` 的 `settle` / `refund` 那两段是这三列唯一的写入方）：
 * 库里 1288 条失败行，281 条有点数，其中 253 条 settled=1 且 refunded=1 —— 也就是
 * **失败单退款是常态，不是例外**，那就该照直说，不该含糊成「可能会退」。
 */
export function failMoney(a: Pick<Artifact, 'points' | 'settled' | 'refunded'>): string {
  const p = a.points
  if (!a.settled && !a.refunded) return '本站未扣点；渠道费用与退款以原任务记录为准。'
  if (!p) return '本站本次未扣点。'
  if (a.refunded) return `本次扣除的 ${p} 点已退回。`
  if (a.settled) return `本次已扣除 ${p} 点，退款处理中。如长时间未到账，请联系管理员。`
  return '本次尚未从账户余额扣点。'
}

/** 这一单送出去的可选参数。只列真送了的，`undefined` 的字段入库时就没了 */
const SHOW_FIELDS = [
  'size', 'resolution', 'aspectRatio', 'durationSeconds', 'quality',
  'generateAudio', 'watermark', 'webSearch', 'negativePrompt', 'numInferenceSteps', 'seed',
  'loraVariant',
  'servedBy', 'channel',
]

const stamp = (ms: number) => {
  const d = new Date(ms + 8 * 3600_000) // 用户和这台机器都在东八区
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
}

/**
 * 下层那块。**纯文本、可整块复制**，收件人是 AI（用户的，或者我们的）。
 *
 * 每一行都是「查得到的事实」，一个推测都不写 —— 推测归上层那三句，
 * 那三句错了人看得出来，这一块错了没人看得出来，只会被当成证据用下去。
 * 提示词不放进来：它在卡上本来就看得见、随手就能复制，而它长起来能有两千字，
 * 塞进这块会把真正稀缺的那几行（原始码、模式、字段）顶到看不见的地方。
 */
export function failDetail(a: Artifact, read: FailRead = readFailure(a.error)): string {
  const mode = typeof a.params?.mode === 'string' ? String(a.params.mode) : ''
  const sent = SHOW_FIELDS
    .filter((f) => a.params?.[f] !== undefined && a.params?.[f] !== null)
    .map((f) => `${f}=${JSON.stringify(a.params[f])}`)
  return [
    `[${read.reason === 'submission_uncertain' ? '提交未确认' : '生成失败'} ${read.cat}] ${a.kind}${a.tier ? ' · ' + a.tier : ''} · ${a.model || '(没记模型)'}`,
    mode ? `模式  ${mode}${VIDEO_MODE_CN[mode] ? '（' + VIDEO_MODE_CN[mode] + '）' : ''}` : '',
    `原文  ${a.error || '(上游一个字都没回)'}`,
    sent.length ? `送出  ${sent.join(', ')}` : '送出  (没有记下参数)',
    `计费  ${read.reason === 'submission_uncertain' ? '本站暂无本次任务的扣费记录；上游受理结果待核对。' : failMoney(a)}`,
    `任务  jobId=${a.jobId || '(没拿到)'} artifact=${a.id}`,
    `时刻  ${stamp(a.updatedAt || a.createdAt)}`,
  ].filter(Boolean).join('\n')
}

/** 上下两层打包。服务端各处（画布载荷、产物列表、CLI）发的都是这一个形状 */
export interface FailCard extends FailRead {
  money: string
  detail: string
}

export function failCard(a: Artifact): FailCard {
  const read = readFailure(a.error)
  return { ...read, money: read.reason === 'submission_uncertain' ? '本站暂无本次任务的扣费记录；上游受理结果待核对。' : failMoney(a), detail: failDetail(a, read) }
}

/**
 * 没有产物行的那一种失败。**只有 node.data.run 上一句话，别的什么都没有。**
 *
 * 走到这儿的是 run.ts 里那两处 setRun(node.id, { ...blank, status: 也就是 failed })：
 * 重启恢复那一支，和 dispatch 在返回产物之前就抛了的那一支。
 * 共同点是 artifactId 为 null，于是模型、模式、参数、jobId 全查不到。
 *
 * **钱那一句因此必须换个说法。** failMoney 是数 points / settled / refunded
 * 三列数出来的，这儿一列都没有 —— 照抄一句「没有扣点」就是拿查不到冒充查到了，
 * 而那正是「查不到某个属性时，拿参数算一个填上去」。
 */
export function failCardOf(raw: string | null | undefined, localAssembly = false): FailCard {
  if (localAssembly) {
    const known = /没有任何.*视频可以拼接|拼接素材不可用|成片节点上游没有|合成时长/.test(raw || '')
    return {
      cat:'ours',reason:'local_assembly',head:'合成未完成',
      why:known ? String(raw) : '本地视频拼接未完成，请查看详情中的处理错误。',
      next:'请检查接入的视频是否可播放，确认顺序后重新合成。',retry:'changed',
      money:'普通成片拼接不扣生成点数。',detail:'[本地合成失败]\n'+(raw||'未留下具体错误'),
    }
  }
  const read = readFailure(raw)
  return {
    ...read,
    money: '暂未查询到本次任务的扣费记录，请以账户明细为准。',
    detail: `[${read.reason === 'submission_uncertain' ? '提交未确认' : '生成失败'} ${read.cat}] 没有产物行，只有这一句\n原文  ${raw || '(一个字都没留下)'}`,
  }
}
