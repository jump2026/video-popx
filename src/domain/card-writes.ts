/**
 * 写卡时补默认、收别名、纠格式 —— **三个写卡入口共用这一份**。
 *
 * 2026-10-08 收拢。原来画布 Agent 的 apply_ops（agent.ts）、用户自己的 AI 走的 POST /graph（server.ts）、
 * 本机 CLI 的 pop node add/set（cli.ts）各写了一份，已经分叉，`scripts/check-entry-parity.ts` 干跑量出来的：
 *   · `enableSound: "true"` Agent 收、另两条 400；
 *   · 改一张成片档卡的模型，Agent 落 720p、另两条落 1080p（Agent 那份算档位不看库里存的 tier）；
 *   · op 写成 `{op:"updateNode", nodeId, params}`，Agent 掰得直、POST /graph 直接 500；
 *   · 新视频卡的 enableSound 只有 Agent 写进库。
 * 做法是：参数默认放在服务端共用的那一层，网页、CLI、Agent 写进来的是同一张卡；
 * 只有 Agent 自己才有的东西（按用户原话裁决静音）留给调用方通过 `soundForNewCard` 传进来。
 *
 * 这里只**改 op**，不写库 —— 落库还是 graph.ts 的 applyOps，一批整进整出那套不动。
 */
import { randomUUID } from 'node:crypto'
import { defaultAudioModel, edges, nodes } from '../db/index.ts'
import { discover, discoverAudio, type Discovery } from '../gateway/client.ts'
import { IMAGE_EXTRA_PARAM_KEYS } from '../gateway/params.ts'
import { supportsVideoEdit } from '../gateway/seedance.ts'
import type { ImageModel, VideoModel } from '../gateway/types.ts'
import { selectableMediaModel } from '../gateway/availability.ts'
import type { GraphOp } from './graph.ts'
import { nodeKind } from './media.ts'
import type { Film, GraphNode } from './types.ts'
import { withNoBgm } from './assembler.ts'
import { videoResolutionForTier } from './video-mode.ts'
import { normalizeVideoNodeParams, segmentRetakeDefaults } from './video-params.ts'
import { measureRatio } from './nat-ratio.ts'

/** 格式不对、掰不直。调用方原样把 message 回给写卡的那一方（Agent 的工具结果 / HTTP 400 / CLI 报错） */
export class CardWriteError extends Error {}

// ---------------------------------------------------------------- op 的形状

/** 六种 op 各自的正确形状，报错时原样念给写的那一方听 */
const OP_SHAPE: Record<string, string> = {
  addNode: '{"op":"addNode","node":{"type":"image","params":{…}}}',
  updateNode: '{"op":"updateNode","id":"<节点id>","patch":{"params":{…}}}',
  moveNodes: '{"op":"moveNodes","moves":[{"id":"<节点id>","x":100,"y":200}]}',
  removeNode: '{"op":"removeNode","id":"<节点id>"}',
  addEdge: '{"op":"addEdge","edge":{"sourceId":"a","targetId":"b"}}',
  removeEdge: '{"op":"removeEdge","id":"<边id>"}',
  noop: '{"op":"noop"}',
}

/** updateNode 能改的字段。跟 graph.ts 的 PATCHABLE 一致 —— 顶层写了这些就收进 patch */
const PATCH_KEYS = ['name', 'x', 'y', 'w', 'h', 'parentId', 'z', 'params', 'data']

/**
 * 把写歪的 op 掰回 GraphOp 的形状，掰不动就报一句**照着就能改**的话。
 *
 * 起因是 2026-08-17／18 那四次 `Provided value cannot be bound to SQLite parameter 1.`：
 * 画布 Agent 发的是 `{"op":"updateNode","nodeId":…,"params":…}`（`read_node` 的入参就叫 nodeId），
 * 于是 `op.id` 是 undefined，一路传到 `SELECT … WHERE id = ?` 被 node:sqlite 顶回来。
 * 那句话谁都读不懂，于是拿同样的错形状一撞再撞。用户自己的 AI 走 POST /graph 撞上的是一个 500
 * （2026-10-08 干跑量到的），比那句还难懂 —— 所以 2026-10-08 起这一份三个入口共用。
 *
 * 两件分开的事：
 * - **归一化**：只认高频且无歧义的别名（nodeId／edgeId → id、顶层的可 patch 字段 → patch）。
 *   掰过的都记进 fixed、回给写的那一方，下一次它才写得对。两边都写了让**显式的 patch 赢**。
 * - **校验**：归一化之后再查一遍必需字段，挡在进 SQL 之前，报错里带上正确形状。
 */
export function normalizeOpShape(raw: unknown, i: number, fixed: string[]): GraphOp {
  const where = `第 ${i + 1} 条`
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CardWriteError(`${where} op 不是一个对象：${JSON.stringify(raw).slice(0, 120)}`)
  }
  const o = { ...(raw as Record<string, unknown>) }
  const op = String(o.op ?? '')
  if (!Object.hasOwn(OP_SHAPE, op)) {
    throw new CardWriteError(`${where} 的 op 是「${op || '(空)'}」，只能是 ${Object.keys(OP_SHAPE).join(' / ')}`)
  }

  for (const alias of ['nodeId', 'edgeId', 'node_id', 'edge_id']) {
    if (o.id === undefined && o[alias] !== undefined) {
      o.id = o[alias]
      delete o[alias]
      fixed.push(`${where}把 ${alias} 当成了 id`)
    }
  }

  if (op === 'updateNode') {
    const loose: Record<string, unknown> = {}
    for (const k of PATCH_KEYS) {
      if (Object.hasOwn(o, k)) {
        loose[k] = o[k]
        delete o[k]
      }
    }
    if (Object.keys(loose).length) {
      const had = o.patch && typeof o.patch === 'object' && !Array.isArray(o.patch)
        ? (o.patch as Record<string, unknown>)
        : {}
      o.patch = { ...loose, ...had }
      fixed.push(`${where}把 ${Object.keys(loose).join('/')} 写在了顶层，已收进 patch`)
    }
  }

  const bad = (why: string) => new CardWriteError(`${where}（${op}）${why}。正确形状：${OP_SHAPE[op]}`)
  const needId = () => {
    if (typeof o.id !== 'string' || !o.id.trim()) throw bad('缺 id，或者 id 不是一段非空文本')
  }
  const needObj = (k: string): Record<string, unknown> => {
    const v = o[k]
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad(`缺 ${k}，或者 ${k} 不是对象`)
    return v as Record<string, unknown>
  }

  switch (op) {
    case 'updateNode': {
      needId()
      const p = needObj('patch')
      const off = Object.keys(p).filter((k) => !PATCH_KEYS.includes(k))
      if (off.length) throw bad(`patch 里的 ${off.join('/')} 改不了，只认 ${PATCH_KEYS.join(' / ')}`)
      break
    }
    case 'removeNode':
    case 'removeEdge':
      needId()
      break
    case 'addNode': {
      const n = needObj('node')
      if (typeof n.type !== 'string' || !n.type.trim()) throw bad('node 里没写 type')
      break
    }
    case 'addEdge': {
      const e = needObj('edge')
      for (const k of ['sourceId', 'targetId']) {
        if (typeof e[k] !== 'string' || !(e[k] as string).trim()) throw bad(`edge 里没写 ${k}`)
      }
      break
    }
    case 'moveNodes': {
      if (!Array.isArray(o.moves) || !o.moves.length) throw bad('moves 是空的，或者不是数组')
      for (const [j, m] of (o.moves as unknown[]).entries()) {
        const mv = m as Record<string, unknown> | null
        if (!mv || typeof mv.id !== 'string' || !mv.id.trim()) throw bad(`moves 第 ${j + 1} 项没写 id`)
        if (typeof mv.x !== 'number' || typeof mv.y !== 'number') {
          throw bad(`moves 第 ${j + 1} 项的 x/y 得是数字`)
        }
      }
      break
    }
  }
  return o as unknown as GraphOp
}

// ---------------------------------------------------------------- 一张卡的 params

/**
 * 新视频卡的同期声怎么定。不传 = 写了合法值就照写的，没写就是 `on`（规矩 35：所有视频模型新卡默认 on）。
 * 画布 Agent 传自己那份：按**用户原话**裁决，明确要静音才 off，否则一律 on —— 现场那次模型没收到静音要求，
 * 却自己给新卡填了 off。用户自己的 AI 和 CLI 读不到用户原话，所以只能信它写的。
 */
export type SoundForNewCard = (written: unknown) => 'on' | 'off' | 'auto'
const defaultSoundForNewCard: SoundForNewCard = (written) =>
  written === 'off' ? 'off' : written === 'auto' ? 'auto' : 'on'

/**
 * 把网关术语和 JSON 原生值收成画布字段真正认的枚举，再按模型补默认、对齐清晰度 / 画幅 / 时长。
 *
 * 这些转换都没有歧义：references 就是网关对「全能参考」的叫法，画布字段叫 mixed2video；
 * 布尔音频开关就是 on/off。让写的那一方撞错、读错误、重发一次只会浪费一轮。
 * 原来只在画布 Agent 那一份里（normalizeAgentNodeParams），2026-10-08 起三个入口共用。
 */
export function normalizeNodeParams(
  type: string, raw: Record<string, unknown>, opt: {
    newNode?: boolean
    soundForNewCard?: SoundForNewCard
    existingParams?: Record<string, unknown>
    imageModel?: ImageModel
    imageChannels?: Array<{ id: string; protocol?: string }>
    videoModel?: VideoModel
    referenceImageCount?: number
    /** Film-level fallbacks used when a node inherits resolution/aspect ratio. */
    filmAspectRatio?: unknown
    defaultResolution?: unknown
    /** Only new nodes or model/tier switches should freeze inherited values. */
    materializeInherited?: boolean
  } = {},
): { value: Record<string, unknown>; fixed: string[] } {
  const value = { ...raw }
  const fixed: string[] = []
  if (type === 'image' && opt.imageModel) {
    const present = (v: unknown) => v !== undefined && v !== null && v !== ''
    const all = { ...(opt.existingParams ?? {}), ...value }
    const schema = opt.imageModel.parameters
    const protocolsOf = (key: string): string[] =>
      (schema[key]?.channelProtocols ?? []).filter((p): p is string => typeof p === 'string' && Boolean(p))

    /*
     * 写卡是局部 patch，不会像前端 paramPatch 那样自动清理别的格。以本轮明确改的
     * 意图为准：参考图用途 > 渠道 > 其他渠道专属参数。这样「设为风格参考」不会被一张卡
     * 早先的 Relaxed 速度挡住；反过来明确改速度时，也会清掉不兼容的参考模式。
     */
    const changedProtocolKeys = IMAGE_EXTRA_PARAM_KEYS.filter((key) =>
      Object.hasOwn(value, key) && present(value[key]) && protocolsOf(key).length)
    let preferred: string[] = []
    if (Object.hasOwn(value, 'referenceMode') && present(value.referenceMode)) {
      preferred = protocolsOf('referenceMode')
    } else if (Object.hasOwn(value, 'channel') && present(value.channel)) {
      const channel = opt.imageChannels?.find((c) => c.id === String(value.channel))
      if (channel?.protocol) preferred = [channel.protocol]
    } else if (changedProtocolKeys.length) {
      preferred = protocolsOf(changedProtocolKeys[0])
    } else if (opt.newNode && present(all.referenceMode)) {
      preferred = protocolsOf('referenceMode')
    } else if (opt.newNode && present(all.channel)) {
      const channel = opt.imageChannels?.find((c) => c.id === String(all.channel))
      if (channel?.protocol) preferred = [channel.protocol]
    }

    if (preferred.length) {
      for (const key of IMAGE_EXTRA_PARAM_KEYS) {
        if (!present(all[key])) continue
        const own = protocolsOf(key)
        if (!own.length || own.some((p) => preferred.includes(p))) continue
        value[key] = null
        fixed.push(`${schema[key]?.label || key}与本轮选定的图片渠道协议互斥，已清掉旧值`)
      }
      if (present(all.channel)) {
        const channel = opt.imageChannels?.find((c) => c.id === String(all.channel))
        if (channel?.protocol && !preferred.includes(channel.protocol)) {
          value.channel = null
          fixed.push(`渠道 ${all.channel} 不接本轮选定的专属参数，已改回自动挑兼容渠道`)
        }
      }
    }
    return { value, fixed }
  }
  if (type !== 'video') return { value, fixed }

  if (value.enableSound === undefined && value.audio !== undefined) {
    value.enableSound = value.audio
    fixed.push('audio 已按 enableSound 处理')
  }
  if (Object.hasOwn(value, 'audio')) delete value.audio

  if (value.modeType === 'references' || value.modeType === 'reference') {
    value.modeType = 'mixed2video'
    fixed.push('references 已按 mixed2video（全能参考）处理')
  }
  if (value.enableSound === true || value.enableSound === 'true') {
    value.enableSound = 'on'
    fixed.push('生成音频 true 已按 on 处理')
  } else if (value.enableSound === false || value.enableSound === 'false') {
    value.enableSound = 'off'
    fixed.push('生成音频 false 已按 off 处理')
  }

  /*
   * 新视频卡的同期声在写卡这一刻定下来（规矩 35）。已存在的卡不动 ——
   * 库里的 off 可能就是用户之前亲手选的，不能借「修默认」篡改。
   */
  if (opt.newNode) {
    const wanted = (opt.soundForNewCard ?? defaultSoundForNewCard)(value.enableSound)
    if (value.enableSound !== wanted) {
      const was = value.enableSound
      value.enableSound = wanted
      if (was !== undefined && was !== null && was !== '') {
        fixed.push(wanted === 'off' ? '用户明确要静音，视频新卡已设为 off' : '视频新卡同期声已按默认 on 处理')
      }
    }
  }
  const normalized = normalizeVideoNodeParams(value, opt.videoModel, {
    existingParams: opt.existingParams,
    filmAspectRatio: opt.filmAspectRatio,
    defaultResolution: opt.defaultResolution,
    materializeInherited: opt.materializeInherited,
    preserveLongVideoDuration: String(value.modeType ?? opt.existingParams?.modeType ?? '') === 'longVideo',
    referenceImageCount: opt.referenceImageCount,
  })
  return { value: normalized.value, fixed: [...fixed, ...normalized.fixed] }
}

// ---------------------------------------------------------------- 一整批

export interface CardWriteNote {
  /** 第几条 op（0 起） */
  index: number
  nodeId: string
  text: string
  /** 浏览器里人手建的片段重拍卡，替他定的模型 / 画幅 / 时长不必弹出来（见 server.ts 那条注释） */
  quiet?: boolean
}

/**
 * 一批 op 在落库之前补默认。原地改 op（params 换成补过的那份），返回要回给写卡那一方的说明。
 *
 * 顺序：给没 id 的新卡补 uuid → 逐条按「这张卡最终会是什么样」补默认。
 * 同一批里先建后改的卡，后一条看得见前一条补过的值（`effective`）。
 */
export async function normalizeCardWrites(film: Film, ops: GraphOp[], opts: {
  soundForNewCard?: SoundForNewCard
  /** 浏览器自己发的（`draft:true`）。只影响片段重拍新卡的说明要不要出声 */
  draft?: boolean
  /**
   * 视频卡写了提示词，就在末尾补「不加背景音乐。」（提到了音乐就不补）。
   *
   * 2026-10-08 定：用户自己的 AI（令牌）和本机 CLI 只拿操作手册、不再照画布助手的编排写提示词，
   * 可「不开背景音乐、只开音效和人声」要保留 —— 那就不能再指望写提示词的那一方记得写这句，由服务端补。
   * 画布助手不传（编排要求她自己写），网页手写的卡不传（人写什么就是什么）。
   */
  noBgm?: boolean
  /**
   * 他的「偏好」（domain/user-prefs.ts，开对话那一刻的快照）。**只补新建、没写模型的图片 / 视频卡**，
   * 补在片子默认之前：10-08 那几趟她给 video_cards 的 model 传 null，卡就落到片子默认的 H3 上。
   * 写了模型的不碰（那是他在对话里点名的，或者她照总表写的）。只有画布助手传：另两个入口的读者自己定模型。
   */
  prefer?: { image?: string; video?: string; resolution?: string } | null
} = {}): Promise<CardWriteNote[]> {
  const notes: CardWriteNote[] = []
  // 建节点时 id 由我们兜底，写的那一方不给也能在同一批里连线
  for (const op of ops) if (op.op === 'addNode' && !op.node.id) op.node.id = randomUUID()

  const added = new Map(ops.flatMap((op) => (op.op === 'addNode' ? [[op.node.id!, op.node] as const] : [])))
  const pending = new Map<string, Pick<GraphNode, 'type' | 'params'>>(nodes.list(film.id).map((n) => [n.id, n]))
  for (const [id, n] of added) pending.set(id, { type: n.type, params: n.params ?? {} } as Pick<GraphNode, 'type' | 'params'>)
  const imageInputCount = (nodeId: string): number => {
    const current = new Map(edges.list(film.id).map((e) => [e.id, e as { sourceId: string; targetId: string }]))
    for (const op of ops) if (op.op === 'removeEdge') current.delete(op.id)
    for (const op of ops) if (op.op === 'addEdge') current.set(op.edge.id ?? `pending-${op.edge.sourceId}-${op.edge.targetId}`, op.edge)
    let count = 0
    for (const e of current.values()) {
      if (e.targetId !== nodeId) continue
      const source = pending.get(e.sourceId)
      if (source && nodeKind(source) === 'image') count++
    }
    return count
  }

  /*
   * 上传卡没带真实宽高比的，服务端量了补上（nat-ratio.ts 文件头）：浏览器建卡时自己量好带着，不重量；
   * 画布 Agent / 用户的 AI / CLI 按路径建的、或者换了文件的，在这儿量 —— 不然排组、贴组框都按片子画幅当横卡算。
   */
  for (const op of ops) {
    const isAdd = op.op === 'addNode' && op.node.type === 'upload'
    const isSet = op.op === 'updateNode' && (added.get(op.id)?.type ?? nodes.get(op.id)?.type) === 'upload'
      && typeof (op.patch.params as { path?: unknown } | undefined)?.path === 'string'
    if (!isAdd && !isSet) continue
    const params = (op.op === 'addNode' ? op.node.params : op.op === 'updateNode' ? op.patch.params : null) as { path?: unknown } | undefined
    const data = (op.op === 'addNode' ? op.node.data : op.op === 'updateNode' ? op.patch.data : null) as { natRatio?: unknown } | undefined
    if (Number(data?.natRatio) > 0 || typeof params?.path !== 'string') continue
    const r = await measureRatio(params.path)
    if (!r) continue
    if (op.op === 'addNode') op.node.data = { ...(op.node.data ?? {}), natRatio: r }
    else if (op.op === 'updateNode') op.patch.data = { ...(op.patch.data ?? {}), natRatio: r }
  }

  const effective = new Map<string, Record<string, unknown>>()
  let catalog: Discovery | null | undefined
  const live = async () => (catalog === undefined ? (catalog = await discover().catch(() => null)) : catalog)

  for (const [index, op] of ops.entries()) {
    let params: Record<string, unknown> | null = null
    let nodeId = ''
    let type = ''
    if (op.op === 'addNode' && op.node.params && typeof op.node.params === 'object') {
      params = op.node.params as Record<string, unknown>; nodeId = op.node.id!; type = op.node.type
    } else if (op.op === 'updateNode' && op.patch.params && typeof op.patch.params === 'object') {
      params = op.patch.params as Record<string, unknown>; nodeId = op.id
      type = added.get(op.id)?.type ?? nodes.get(op.id)?.type ?? ''
    }
    if (!params) continue
    const isNew = op.op === 'addNode' || added.has(nodeId)
    const existing = op.op === 'addNode' ? {} : effective.get(nodeId) ?? nodes.get(nodeId)?.params ?? {}
    const merged = { ...existing, ...params }
    const note = (text: string, quiet = false) => notes.push({ index, nodeId, text, quiet })

    /*
     * 语音卡：写了音色、没写模型 → 补成默认的**语音**模型（2026-10-08 收进来）。
     * 不补的话跑卡那一步回落到后台 / 网关的音频默认 —— 今天那是 music-3.0，
     * 一段要念的台词会被送进音乐模型。画布 Agent 的 audio_cards 早就这么补，另两条路没有。
     */
    if (type === 'audio' && op.op === 'addNode' && merged.voiceId && !merged.model) {
      const ad = await discoverAudio().catch(() => null)
      const speech = (ad?.models ?? []).filter((m) => m.modes.includes('speech') && m.available !== false && selectableMediaModel(m))
      const dflt = defaultAudioModel() ?? ad?.modelDefault
      const pick = speech.find((m) => m.id === dflt)?.id ?? speech[0]?.id
      if (pick) { params.model = pick; note(`带音色的卡没写模型，已按默认语音模型 ${pick}`) }
      continue
    }
    if (type !== 'image' && type !== 'video') continue

    /*
     * 档位：这一条写的 → 库里 / 同批前面补过的 → draft。
     * 原来画布 Agent 那份不看库里存的 tier，于是改一张成片档卡的模型时按草稿档补成 720p
     * （干跑量到的：Agent 720p、POST /graph 和 CLI 1080p）。
     */
    const tier = String(merged.tier || 'draft')
    const filmDefault = type === 'image' ? film.imageModel : tier === 'final' ? film.finalVideoModel : film.draftVideoModel
    const d = await live()

    /*
     * 片段重拍新卡：模型 / 画幅 / 智能时长在建卡这一刻就定下来，
     * 不继承影片默认 —— 默认多半不是会编辑的那个，继承过来就是运行时「上来被拒」。
     * 浏览器里人手点「片段重拍」建的卡不出声，
     * 机器建的照旧拿到说明：它们读不到画布，回包是唯一的渠道。
     */
    if (type === 'video' && op.op === 'addNode' && merged.segSrc && !merged.model) {
      const src = pending.get(String(merged.segSrc))
      const r = segmentRetakeDefaults(merged, {
        sourceModel: (src?.params as Record<string, unknown> | undefined)?.model,
        filmModel: filmDefault, live: d?.videoModels ?? [], supportsEdit: supportsVideoEdit,
      })
      Object.assign(params, r.value); Object.assign(merged, r.value)
      for (const t of r.fixed) note(t, opts.draft === true)
    }

    if (opts.noBgm && type === 'video' && typeof params.prompt === 'string' && params.prompt.trim()) {
      const next = withNoBgm(params.prompt)
      if (next !== params.prompt) { params.prompt = next; note('提示词末尾补了「不加背景音乐。」（要音乐就在提示词里写明，服务端就不补）') }
    }

    if (op.op === 'addNode' && !merged.model && opts.prefer) {
      const want = type === 'image' ? opts.prefer.image : opts.prefer.video
      if (want) {
        params.model = want; merged.model = want
        if (type === 'video' && opts.prefer.resolution && !merged.resolution) {
          params.resolution = opts.prefer.resolution; merged.resolution = opts.prefer.resolution
        }
        note(`没写模型，按他的偏好用 ${want}`)
      }
    }

    // 空串和没写一样，都回落片子的默认（原来 Agent 那份用 `??`，空串不回落）
    const modelId = String(merged.model || filmDefault || '')
    const normalized = normalizeNodeParams(type, params, {
      newNode: isNew,
      soundForNewCard: opts.soundForNewCard,
      existingParams: existing,
      imageModel: d?.imageModels.find((m) => m.id === modelId),
      imageChannels: d?.channels,
      videoModel: d?.videoModels.find((m) => m.id === modelId),
      referenceImageCount: type === 'video' ? imageInputCount(nodeId) : undefined,
      filmAspectRatio: type === 'video' ? film.aspectRatio : undefined,
      defaultResolution: type === 'video' ? videoResolutionForTier(tier, film.resolution) : undefined,
      materializeInherited: type === 'video' && (isNew || Object.hasOwn(params, 'model') || Object.hasOwn(params, 'tier')),
    })
    if (op.op === 'addNode') op.node.params = normalized.value
    else if (op.op === 'updateNode') op.patch.params = normalized.value
    effective.set(nodeId, { ...existing, ...normalized.value })
    const freshRetake = op.op === 'addNode' && Boolean(merged.segSrc) && opts.draft === true
    for (const t of normalized.fixed) note(t, freshRetake)
  }
  return notes
}
