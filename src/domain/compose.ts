import { config } from '../config.ts'
import { agentList, assets, llmSpend, shots } from '../db/index.ts'
import { previewPrompts } from './assembler.ts'
import { composeEdited, hashComposeOut, hashComposeSide } from './dirty.ts'
import {
  COMPOSE_MAX_CONTEXT, COMPOSE_MAX_SHOTS, composePrompts,
  type ComposeShotIn, type ComposedShot,
} from '../pipeline/compose.ts'
import type { Asset, EntityRef, Film, Shot } from './types.ts'

/**
 * 「智能合成」这一档在业务层的落点：**取料 → 切批 → 打模型 → 写回分镜行**。
 *
 * 三个入口（画布 Agent 的 `compose_prompts`、HTTP 的
 * `POST /api/films/:id/compose-prompts`、CLI 的 `pop compose`）走的都是这一个函数 ——
 * 抄三遍的话，「一批 20 镜」「上下文怎么带」「写回哪几列」这三件事迟早分岔，
 * 而分岔的症状是同一部片从不同的门进来得到不一样的提示词。
 *
 * 花钱这件事在这儿的口径：**按回包 usage 记账**（`llmSpend`），不预估、不写死单价。
 * 模型那一发烧了 token 但没拿到结果时，`pipeline/compose.ts` 会抛，
 * 这儿一行都不写库 —— 半张表比没有表更难收拾。
 */

export interface ComposeOptions {
  /** 只合成这几镜（镜号）。不给 = 整部片 */
  shotNumbers?: number[]
  /**
   * merge 档：**手编过的那几镜原样留着**，只重算没被人动过的。
   *
   * 认「手编」靠 `dirty.ts` 的 `composeEdited`（产出哈希对不上就是被人改过）。
   *
   * 为什么这一档值得单开一个开关，而不是永远保留手编：手编完之后**行又改了**
   * 是很常见的一条路，那时候用户要的正是「照新的行重写一遍」。
   * 两种意图都真，所以让他选，不替他定。
   */
  merge?: boolean
  /**
   * 让哪位助手跑这一发（**名字**，不是型号 —— 型号不进浏览器，见 `config.ts` 的 `agents`）。
   * 不给 = 全站默认底座。名字查不着时**不静悄悄退回默认**，调用方那一层会拒绝：
   * 换底座是花钱的事，「你选的那位不在，我随便找了一位」不能是默认行为。
   */
  agent?: string
  /** 记账记在谁头上。`null` = 所有者，同 `Asset.ownerSub` */
  sub: string | null
  signal?: AbortSignal
  onNote?: (message: string) => void
  /** 一批发完了报一次进度，给长流程界面用 */
  onBatch?: (info: { batch: number; batches: number; shots: number[] }) => void
}

export interface ComposeReport {
  /** 真的写回去了的镜号 */
  composed: number[]
  /**
   * 没跑的镜号：merge 档保住的那几镜（手编过）。
   *
   * 单开一栏而不是从 `composed` 里减出来 —— 「跳过」和「失败」是两栏。
   * 合成一栏的话，用户分不清「我的手编被保住了」和「这一镜炸了」，
   * 而这两件事的下一步动作正好相反。
   */
  skipped: number[]
  /**
   * 送进去了、模型没写回来的镜号。
   *
   * 原来这几镜是**静悄悄丢掉的**（`for (const c of r.shots)` 只遍历模型给的那些），
   * 于是「20 镜只回来 17 镜」在界面上长得跟「20 镜全成了」一模一样。
   */
  failed: number[]
  /** 这次统一用的风格串（用户没填时是模型定的） */
  visualStyle: string
  /** 发了几批。>1 说明超过 20 镜，跨批的连贯靠 context 撑 */
  batches: number
  points: number
  model: string
  notes: string[]
}

const nameOf = (a: Asset) => a.name.trim()

/** 一行 `Shot` → 送进模型的那一份。资产在这儿就展开成「名字 + 描述」 */
function toComposeIn(s: Shot): ComposeShotIn {
  const pick = (ids: string[], kind: Asset['kind']) =>
    ids.map((id) => assets.get(id)).filter((a): a is Asset => a !== null && a.kind === kind)
      .map((a) => ({ name: nameOf(a), description: a.description }))
  const loc = s.locationId ? assets.get(s.locationId) : null
  return {
    shotNumber: s.shotNumber,
    durationSeconds: s.durationSeconds,
    plotDescription: s.plotDescription,
    shotSize: s.shotSize,
    cameraAngle: s.cameraAngle,
    cameraMovement: s.cameraMovement,
    characterAction: s.characterAction,
    emotion: s.emotion,
    sceneTags: s.sceneTags,
    lightingAndAtmosphere: s.lightingAndAtmosphere,
    audioEffects: s.audioEffects,
    dialogue: s.dialogue,
    characters: pick(s.characterIds, 'character'),
    location: loc ? { name: nameOf(loc), description: loc.description } : null,
    props: pick(s.propIds, 'prop'),
  }
}

/**
 * 成文里回扫资产名，扫出 `EntityRef`。
 *
 * 引用是**服务端按资产名在成文里回扫出来的**，不是模型标的。
 *
 * 回扫而不是让模型标，好处很实在：模型标的位置会漂，回扫的永远对得上正文。
 * 名字长的排前面 —— 「林默」和「林默的父亲」同时在库里时，先扫长的才不会把后者
 * 的前两个字算成前者。
 */
function scanRefs(text: string, list: Asset[]): EntityRef[] {
  const out: EntityRef[] = []
  const seen = new Set<string>()
  for (const a of [...list].sort((x, y) => nameOf(y).length - nameOf(x).length)) {
    const n = nameOf(a)
    if (!n || seen.has(a.id) || !text.includes(n)) continue
    seen.add(a.id)
    out.push({ text: n, assetId: a.id })
  }
  return out
}

/**
 * 跑一次「智能合成」。
 *
 * @param film 这部片。风格串取 `styleAssetId` 那个资产的**描述**（没有就用名字）——
 *   注意这跟免费档不一样：`assembler.ts` 那边**只带名字**（那条有 77% 失败率的数据撑着）。
 *   这儿带描述是因为送进去的是**模型的输入**，不是最终提示词：模型读完会自己压缩成一句，
 *   不是把整段描述原样拍进成品里。
 */
/** 全片风格串：风格资产的**描述**优先，没有就用名字。免费档那边只带名字，理由在下面函数头 */
function visualStyleOf(film: Film): string {
  const a = film.styleAssetId ? assets.get(film.styleAssetId) : null
  return (a?.description.trim() || a?.name.trim() || '').slice(0, 400)
}

/**
 * ## 谁正在合成 —— 一张只活在内存里的清单
 *
 * 界面上那一格要显示「合成中」/「合成中 45%」，而合成是一个**几十秒的 HTTP 请求**：发起的那个页面自己知道，
 * 同一部片开着的**另一个页面、画布、别的入口**全都不知道，只能干等着表格突然变样。
 *
 * 所以在这儿挂一张表，随影片那份数据一起下发。**不落库**：进程没了这件事就结束了，
 * 落库反而会留下永远停在「合成中」的僵尸行 —— 那比不显示更坏。
 *
 * 百分比按**写回去的镜数**算，不按时间猜。一批之内没有更细的粒度（同一次模型调用），
 * 所以单批的时候它会一直是「合成中」没有数字 —— 两句文案分开写着，
 * 正是因为百分比不一定拿得到。**编一个匀速涨的进度条是在骗人**。
 */
const running = new Map<string, { total: number; done: number; shots: number[] }>()

/** 这部片此刻在合成吗。给界面用：`{ shots, percent }`，没在跑就是 null */
export function composeProgress(filmId: string): { shots: number[]; percent: number | null } | null {
  const r = running.get(filmId)
  if (!r) return null
  return { shots: r.shots, percent: r.done > 0 ? Math.floor((r.done / r.total) * 100) : null }
}

/**
 * 助手名 → 底座型号。**三个入口共用这一个**，因为「名字打错了怎么办」这件事
 * 三处得给同一句话：查不着就报错，不静悄悄退回默认。
 * 退回默认最坏 —— 用户以为换了便宜的那位，账单按贵的那位出。
 */
export function resolveComposeAgent(name: string | undefined): string | undefined {
  const want = (name ?? '').trim()
  if (!want) return undefined
  const hit = agentList().find((a) => a.name === want)
  if (!hit) {
    throw new Error(`没有叫「${want}」的助手。现在能选的是：${agentList().map((a) => a.name).join('、') || '（没配中转，一位都没有）'}`)
  }
  return hit.model
}

export async function composeFilmPrompts(film: Film, opt: ComposeOptions): Promise<ComposeReport> {
  const all = shots.list(film.id)
  if (!all.length) throw new Error('这部片还没有分镜表，先写分镜再合成提示词')
  // 名字→型号在动库之前先查：查不着直接抛，一发都别打出去
  const model0 = resolveComposeAgent(opt.agent)

  const want = opt.shotNumbers?.length ? new Set(opt.shotNumbers) : null
  const picked = want ? all.filter((s) => want.has(s.shotNumber)) : all
  if (!picked.length) {
    throw new Error(`给的镜号在这部片里一个都不存在（这部片有第 1~${all.length} 镜）`)
  }
  /*
   * merge 档在这儿落地：手编过的那几镜**根本不送进模型**。
   * 不送而不是「送了再丢掉结果」——送了就要付 token 的钱，而付完了还不用，
   * 那是拿用户的钱买一份注定被扔掉的稿子。
   */
  const kept = opt.merge ? picked.filter((s) => composeEdited(s)) : []
  const keptNums = kept.map((s) => s.shotNumber)
  const targets = opt.merge ? picked.filter((s) => !composeEdited(s)) : picked
  if (!targets.length) {
    return {
      composed: [], skipped: keptNums, failed: [], visualStyle: visualStyleOf(film),
      batches: 0, points: 0, model: '',
      notes: keptNums.length ? [`这 ${keptNums.length} 镜都是手编过的，merge 档原样留着，一发都没跑（0 点）`] : [],
    }
  }

  const visualStyle = visualStyleOf(film)

  // 切批。**20 一批**（同一个上限），超了一批一批串着发。
  //
  // 串着发的理由：中转的并发一发抖起来会把整批拖垮，
  // 而这件事本来就不赶时间（见 skill.md 那条口径）。
  const batches: Shot[][] = []
  for (let i = 0; i < targets.length; i += COMPOSE_MAX_SHOTS) {
    batches.push(targets.slice(i, i + COMPOSE_MAX_SHOTS))
  }

  const notes: string[] = []
  const note = (m: string) => {
    notes.push(m)
    opt.onNote?.(m)
  }
  if (batches.length > 1) {
    note(`${targets.length} 镜超过一批 ${COMPOSE_MAX_SHOTS} 镜，分 ${batches.length} 批发。`
      + '同一批里的镜是一次写出来的（风格自己对齐、前后镜接得上），跨批只能靠上下文行接')
  }

  const composed: number[] = []
  const failed: number[] = []
  let points = 0
  let model = ''
  let style = visualStyle

  /*
   * 挂上「这部片正在合成」。**try/finally 包住整段**，中途抛了也得摘干净 ——
   * 摘不掉的话这部片会永远显示「合成中」，而且没有任何入口能把它弄回来。
   */
  running.set(film.id, { total: targets.length, done: 0, shots: targets.map((s) => s.shotNumber) })
  try {
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i]!
    const ids = new Set(batch.map((s) => s.id))
    opt.onBatch?.({ batch: i + 1, batches: batches.length, shots: batch.map((s) => s.shotNumber) })

    /*
     * 上下文行 = 这部片里**不在这一批**的其他行。
     *
     * 为什么整片都带（截到 100）而不是只带前后各一行：
     * 只带相邻行的话，跨批那一刀上「上一镜」就断了。
     */
    const context = all.filter((s) => !ids.has(s.id)).slice(0, COMPOSE_MAX_CONTEXT)

    const r = await composePrompts({
      shots: batch.map(toComposeIn),
      context: context.map(toComposeIn),
      visualStyle: style,
      storyText: film.logline,
      model: model0,
      signal: opt.signal,
      onNote: note,
    })
    // 记账排在写库之前 —— token 已经烧掉了，写库失败也不能把这笔账吞了
    llmSpend.add({
      sub: opt.sub ?? '', kind: 'compose_prompts', ref: film.id,
      model: r.model,
      inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens,
      cachedTokens: r.usage.cachedTokens, cacheWriteTokens: r.usage.cacheWriteTokens,
      yuan: r.yuan, points: r.points,
    })
    points += r.points
    model = r.model
    /*
     * 第一批定下来的风格，后面几批照着用 —— 用户没填风格时模型会自己编一个，
     * 不传下去的话第二批会编出另一句，同一部片两种风格。
     * 「先编一个、再锁死」的锁在这儿。
     */
    if (!style && r.visualStyle) style = r.visualStyle

    const byNumber = new Map(batch.map((s) => [s.shotNumber, s]))
    for (const c of r.shots) {
      const shot = byNumber.get(c.shotNumber)
      if (!shot) continue
      writeComposed(shot, c)
      composed.push(c.shotNumber)
    }
    /*
     * 这一批里**送进去了、没回来**的那几镜。
     *
     * 原来这儿一个字都不说：模型少写一镜，`for (const c of r.shots)` 就是少转一圈，
     * 报告上「合成了第 1、2、4 镜」看着跟成功一模一样，第 3 镜去哪了没人提。
     *
     * 失败行不需要重置：那几镜**一个字都没被写过**，行还是原来的行 ——
     * 没有落库的「合成中」状态可清，所以不需要额外动作，只需要**说出来**。
     */
    const back = new Set(r.shots.map((c) => c.shotNumber))
    for (const s of batch) if (!back.has(s.shotNumber)) failed.push(s.shotNumber)

    const cur = running.get(film.id)
    if (cur) cur.done = composed.length
  }
  } finally { running.delete(film.id) }

  if (failed.length) {
    note(`第 ${failed.join('、')} 镜送进去了但模型没写回来，这几镜的字一个标点都没动（还是老样子）。`
      + '想要的话单独再合成这几镜 —— 这一发的 token 已经付过了，补跑要再付一次')
  }
  return {
    composed: composed.sort((a, b) => a - b),
    skipped: keptNums,
    failed: failed.sort((a, b) => a - b),
    visualStyle: style, batches: batches.length, points, model, notes,
  }
}

/**
 * 写回一行。
 *
 * 落在哪两列是有讲究的：
 *   - 静帧 → `imagePrompt`（免费档那边它是「画面那一段的料」，这儿它是成品，
 *     区别由 `promptMode` 记着，见 `types.ts` 那段）；
 *   - 运动 → **`imageToVideoMotionPrompt` 和 `motionPrompt` 两条都写**。
 *     分了「有首帧 / 没首帧」两条
 *     （`types.ts` 上有理由）。合成出来的七段式里既有画面又有运动，两种锚点都读得通，
 *     所以两条写同一份 —— 只写一条的话，没出静帧就直接跑视频的那条路会拿到旧的拼接档，
 *     用户花了合成的钱却没用上。
 */
function writeComposed(shot: Shot, c: ComposedShot) {
  const used = [
    ...shot.characterIds, ...shot.propIds, ...(shot.locationId ? [shot.locationId] : []),
  ].map((id) => assets.get(id)).filter((a): a is Asset => a !== null)

  shots.update(shot.id, {
    imagePrompt: c.imagePrompt,
    motionPrompt: c.videoPrompt,
    imageToVideoMotionPrompt: c.videoPrompt,
    promptMode: 'ai',
    // 盖上「这一发是照哪一版行写的」。之后行再被改，`composeStale` 就能算出这段字过期了 ——
    // 免费档不需要这一格（现拼），付费档非有不可（`dirty.ts` 那段写了为什么）
    composeHash: hashComposeSide(shot),
    // 引用回扫（scanRefs 上面写了为什么是回扫）
    finalImagePromptEntityRefs: scanRefs(c.imagePrompt, used),
    finalVideoPromptEntityRefs: scanRefs(c.videoPrompt, used),
  })
  /*
   * 产出那一侧的戳记**必须在写完之后单独盖一次**：`hashComposeOut` 读的是行上的
   * 那三列，而上面那一发写的就是它们 —— 同一个 update 里盖的话，算的是**旧值**，
   * 于是刚合成出来的行当场就被判成「手编过」，merge 从此再也不碰它。
   */
  const after = shots.get(shot.id)
  if (after) shots.update(after.id, { composeOutHash: hashComposeOut(after) })
}

/**
 * ## 手改这一镜的最终提示词（面板里那两个框、`pop prompt --set-*`、Agent 的 `edit_prompt`）
 *
 * 那两个框里该是一段**存下来的成品**，改它是原地改，存进去什么、
 * 再打开就是什么。免费档不是：框里显示的是组装器**现拼**的字，
 * 而那三列存的是「料」。直接把用户打的字写进 `imagePrompt`，下一次渲染
 * 会把它当成「画面那一段」重新包一层 —— 他打了「A」，回来看见的是
 * 「【画面】A / 【景别】… / 【要求】…」。面板顶上那颗问号说的是「生成前还能改」，
 * 包一层等于把这句话作废。
 *
 * 所以第一笔手改要先**冻结**：把此刻**看得见的两段字**原样存成成品、转成付费档的存法，
 * 然后才盖上这一次的改动。冻的是**两段**不是一段 —— 只冻被改的那一段的话，
 * `promptMode` 一转，另一段的组装器分支也跟着变，那段没人动过的字会当场少掉
 * 【运镜】【台词】【声音】【时长】几节。
 *
 * 冻完盖一个 `composeOutHash`，戳的是**冻结那一刻**的三列：于是这一笔改动一落，
 * `composeEdited` 就是 true —— 这行字是人写的，merge 档该原样留着它。
 *
 * 回得去：`revertToAssemble`（界面上是「自动拼接」那一档）把三列清空、退回现拼。
 * **但那会把手写的那几段一起清掉**，所以调用方得先问一句。
 *
 * 长在 domain 层而不是 HTTP 路由里，是因为三个入口都要能改这两段字，
 * 各写一遍的话「冻不冻结」迟早分岔 —— 而分岔的症状是同一镜从不同的门改，
 * 一个门里改完还跟着列走、另一个门里不跟了。
 */
export function editPromptTrack(
  shot: Shot,
  film: Film,
  track: 'image' | 'video',
  value: string,
): Shot {
  let cur = shot
  if (cur.promptMode !== 'ai') {
    const p0 = previewPrompts(cur, film)
    const frozen = {
      imagePrompt: p0.image,
      motionPrompt: p0.video,
      imageToVideoMotionPrompt: p0.video,
    }
    cur = shots.update(cur.id, {
      ...frozen,
      promptMode: 'ai',
      composeOutHash: hashComposeOut({ ...cur, ...frozen }),
    })
  }
  /*
   * 运动那一条**两列一起写**，理由同 `writeComposed`：我们把「有首帧 / 没首帧」
   * 拆成了两列，而用户看到的、改的是同一段字。只写一列的话，
   * 没出静帧就直接跑视频的那条路会拿到他没改过的那版。
   */
  return shots.update(cur.id, track === 'image'
    ? { imagePrompt: value }
    : { motionPrompt: value, imageToVideoMotionPrompt: value })
}

/**
 * 把一行切回免费档「自动拼接」。
 *
 * 存在的理由：合成出来的成品**盖在了 `imagePrompt` 上**，切回去不是改一个开关的事 ——
 * 得把那两列清空，让组装器重新从各列现拼。不提供这条路的话，用户跑过一次合成之后
 * 就再也回不到便宜档了，而他可能只是想试试。
 */
export function revertToAssemble(shot: Shot): Shot {
  return shots.update(shot.id, {
    imagePrompt: '',
    motionPrompt: '',
    imageToVideoMotionPrompt: '',
    promptMode: 'assemble',
    // 戳记跟着成品一起清掉：留着的话，下次合成之前它会拿一个不相干的旧指纹去比
    composeHash: '',
    composeOutHash: '',
    finalImagePromptEntityRefs: [],
    finalVideoPromptEntityRefs: [],
  })
}
