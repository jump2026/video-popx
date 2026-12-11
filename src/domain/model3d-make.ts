/**
 * 「一次做一个 3D 资产」搭卡那一步（照 Tripo 官方 CLI 的 `tripo make <描述|图…> --for <场景>`）：
 * 图（画布上已有的卡，或已经落进 data 的图片路径）→ 3D 生成卡 → 连线。跑起来就是 runNode(生成卡)，
 * 它在 run.ts 里转给场景流水线（建后面的卡、从末端往回跑）—— 这里一行不碰。
 *
 * 谁在用：画布 Agent 的 make_3d_asset、本机 CLI 的 `pop make3d`。HTTP 的 `POST /api/model3d/make`
 * （用户的 AI 走它，MCP 的 make_3d_asset 也回调它）是同一套规则写在路由里的那一份：参数怎么拼、素材卡怎么起名、
 * 生成卡摆在哪，三处一个样。改这里就对一遍 server.ts 那一段（反过来一样），别让三个门搭出三种卡。
 *
 * 只算 ops 和报价，**不落库、不花钱**：落库是调用方的 applyOps，花钱是调用方的 runNode，各入口的闸在那儿。
 * 报价在建卡之前就算得出（画布 Agent 的确认卡、CLI 的 --dry 要的就是这个）：生成那一步 + 流水线每一步，
 * 连进来的图卡还没出货的，跑的时候会先把它补跑出来，那一笔也算进去。
 */
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { config } from '../config.ts'
import { edges, nodes } from '../db/index.ts'
import type { GraphOp } from './graph.ts'
import { nodeKind } from './media.ts'
import { faceLimitsOf, facesName, MAX_FACE_VARIANTS, model3dCardQuote, MODEL3D_EXPORTS, purposeOf, VIEW_KEYS } from './model3d.ts'
import { model3dImageChecks } from './model3d-input.ts'
import { validateParams } from './nodeTypes.ts'
import { type model3dPipelineView, outputFile, quoteWithUpstream } from './run.ts'

export interface Model3dMakeImage {
  /** 画布上已有的卡（图片卡 / 传上来的图） */
  nodeId?: string | null
  /** 已经落进 data 的图片（相对 data 的路径，或绝对路径）：落成一张素材卡再连 */
  path?: string | null
  /** 这张是哪一面：front / back / left / right。不写按 正、背、左、右 补 */
  view?: string | null
}

export interface Model3dMakeInput {
  /**
   * 画布上已经有的那张**空** 3D 卡（用户 @ 了它、或者让你「用这张卡」）：就在它上面做，不另建。
   * 10-27 有位用户 @ 了一张空的「3D节点 1」，莎莎另建了一张，画布上多出一张没用的空卡、他自己删的。
   * 只认还没出过模型的生成卡；已经有模型的要换场景重做，在它旁边另做一个
   */
  nodeId?: string | null
  name?: string | null
  /** 场景 id（MODEL3D_PURPOSES）；空 = 默认 */
  purpose?: string | null
  /** 交付到哪（MODEL3D_EXPORTS）；空 = 按场景 */
  exportTo?: string | null
  /** 角色动画套哪几个动作：preset id，数组或逗号分隔 */
  animations?: string | string[] | null
  /** 一次出几个面数（2–4 个，每个面数一单、一张卡，model3d.ts MAX_FACE_VARIANTS）：数组或逗号分隔；写一个就是普通的面数 */
  faceLimits?: string | number[] | null
  prompt?: string | null
  images?: Model3dMakeImage[] | null
  /** 其余卡参数（model / texture / faceLimit / quad / chainOff …）。path、op 由这条路管，写了也不收 */
  params?: Record<string, unknown> | null
}

export interface Model3dMakePlan {
  /** 文生 3D / 图生 3D / 多视图 3D */
  label: string
  model: string
  /** 生成那一步几点 */
  own: number
  /** 场景流水线：生成卡跑完之后接着建、接着跑的那几步 */
  chain: { label: string; op: string; points: number }[]
  /** 生成 + 流水线（几个面数时是几条的合计） */
  points: number
  /** 写了几个面数（faceLimits）时每个面数一条：面数、这一条几点。一个面数时是空的 */
  variants: { faces: number; points: number }[]
  /** 连进来、还没出货的图卡：跑的时候会先补跑，这几笔不在 points 里，在 total 里 */
  upstream: { id: string; name: string; points: number | null }[]
  /** 这一单按下去一共大约几点；有补跑报不出价的就是 null */
  total: number | null
  /** 被改掉的参数（planModel3d 的 notes） */
  notes: string[]
  /** 输入图提醒（太小、背景杂），只提醒不拦 */
  checks: string[]
  scenario: { id: string; label: string; notes: string[] }
  exportTo: { id: string; label: string } | null
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const round2 = (n: number) => Math.round(n * 100) / 100

/** 收进来的图逐张验一遍：最多 4 张、方向只认四个、卡要在这部片里且出的是图（3D 卡、文字卡不行） */
function checkImages(filmId: string, images: Model3dMakeImage[]) {
  if (images.length > 4) throw new Error(`最多 4 张图（正 / 背 / 左 / 右），给了 ${images.length} 张`)
  return images.map((it, i) => {
    const view = str(it.view)
    if (view && !(VIEW_KEYS as readonly string[]).includes(view)) throw new Error(`第 ${i + 1} 张的 view 只认 ${VIEW_KEYS.join(' / ')}，给的是 ${view}`)
    const id = str(it.nodeId)
    if (id) {
      const n = nodes.get(id)
      if (!n || n.filmId !== filmId) throw new Error(`第 ${i + 1} 张：画布上没有这张卡 ${id}`)
      if (n.type === 'model3d') throw new Error(`第 ${i + 1} 张「${n.name}」是 3D 卡，当不了生成的输入图；要对它做后处理，在它上面接一张后处理卡`)
      if (nodeKind(n) !== 'image') throw new Error(`第 ${i + 1} 张「${n.name}」不是出图的卡（${n.type}），这里只收图片卡和传上来的图；文字写进 prompt`)
      return { view, node: n, path: null as string | null }
    }
    const path = str(it.path)
    if (!path) throw new Error(`第 ${i + 1} 张既没给卡 id 也没给图片路径`)
    return { view, node: null, path }
  })
}

/** 指定的那张空 3D 卡：在这部片里、是 3D 卡、还没模型、不是后处理卡。不对就抛（一张卡都还没动） */
function targetOf(filmId: string, input: Model3dMakeInput) {
  const id = str(input.nodeId)
  if (!id) return null
  const n = nodes.get(id)
  if (!n || n.filmId !== filmId) throw new Error(`画布上没有这张卡 ${id}`)
  if (n.type !== 'model3d') throw new Error(`「${n.name}」不是 3D 卡（${n.type}），make_3d_asset 只能在空的 3D 卡上做；要拿它当输入图，放进 images`)
  if (str(n.params.path)) throw new Error(`「${n.name}」已经有模型了。要换场景重做就不带 nodeId（在旁边另做一个）；要对它做后处理，在它上面接后处理卡`)
  if (str(n.params.op)) throw new Error(`「${n.name}」是一张「${n.params.op}」后处理卡，不是生成卡`)
  return n
}

/** 指定卡上已经连着的图（入边里出图的卡），跟这次给的图合在一起算；同一张不重复 */
function withTargetImages(filmId: string, input: Model3dMakeInput): Model3dMakeImage[] {
  const given = input.images ?? []
  const t = targetOf(filmId, input)
  if (!t) return given
  const have = new Set(given.map((it) => str(it.nodeId)).filter(Boolean))
  const extra = edges.incoming(t.id).sort((a, b) => a.createdAt - b.createdAt)
    .map((e) => nodes.get(e.sourceId)).filter((n): n is NonNullable<typeof n> => Boolean(n && n.type !== 'model3d' && nodeKind(n) === 'image' && !have.has(n.id)))
    .map((n) => ({ nodeId: n.id }))
  return [...extra, ...given]
}

/** 卡参数：（指定卡上原有的）其余参数打底，场景 / 交付 / 动作 / 描述 / 方向盖上去；路由那一段同一个拼法 */
function paramsOf(input: Model3dMakeInput, views: string[], base: Record<string, unknown> = {}): Record<string, unknown> {
  const anims = Array.isArray(input.animations) ? input.animations.filter((x) => typeof x === 'string').join(',') : str(input.animations)
  const raw = input.faceLimits ?? (input.params && typeof input.params === 'object' ? input.params.faceLimits : null)
  const faces = faceLimitsOf(raw)
  if (raw != null && raw !== '' && !(Array.isArray(raw) && !raw.length) && !faces.length) throw new Error('faceLimits 要写 2–4 个正整数面数（例如 [20000, 7000, 50000]）')
  if (Array.isArray(raw) && raw.length > MAX_FACE_VARIANTS) throw new Error(`一次最多 ${MAX_FACE_VARIANTS} 个面数，给了 ${raw.length} 个`)
  const params: Record<string, unknown> = {
    ...base,
    ...(input.params && typeof input.params === 'object' ? input.params : {}),
    ...(typeof input.purpose === 'string' ? { purpose: input.purpose.trim() } : {}),
    ...(typeof input.exportTo === 'string' ? { exportTo: input.exportTo.trim() } : {}),
    ...(anims ? { animations: anims } : {}),
    // 一个面数就写成普通的 faceLimit（一张卡），两个以上才是「几个面数各一张卡」
    ...(faces.length === 1 ? { faceLimit: faces[0], faceLimits: null } : faces.length > 1 ? { faceLimits: faces.join(',') } : {}),
    ...(typeof input.prompt === 'string' && input.prompt.trim() ? { prompt: input.prompt.trim() } : {}),
    ...(views.some(Boolean) ? { views: views.join(',') } : {}),
  }
  delete params.path
  delete params.op
  const checked = validateParams('model3d', params)
  if (!checked.ok) throw new Error(checked.error)
  return checked.value
}

/**
 * 搭卡的 ops：每张给了路径的图落成一张素材卡，生成卡摆在第一张图旁边，每张图连一条边进来。
 * 参数不对就抛（一张卡都还没建）。ids 让调用方给定 id（幂等重放要同一个 id）。
 */
export function model3dMakeOps(
  filmId: string,
  input: Model3dMakeInput,
  ids: { gen?: string; upload?: (i: number) => string } = {},
): { genId: string; ops: GraphOp[]; params: Record<string, unknown>; reused: boolean } {
  const target = targetOf(filmId, input)
  const images = checkImages(filmId, withTargetImages(filmId, input))
  const base = str(input.name) || target?.name || '3D'
  const ops: GraphOp[] = []
  const srcIds: string[] = []
  for (const [i, it] of images.entries()) {
    if (it.node) { srcIds.push(it.node.id); continue }
    const id = ids.upload?.(i) ?? randomUUID()
    ops.push({ op: 'addNode', node: { id, type: 'upload', name: base + '·参考' + (images.length > 1 ? i + 1 : ''), params: { path: it.path! } } })
    srcIds.push(id)
  }
  const params = paramsOf(input, images.map((x) => x.view), target?.params)
  if (target) {
    // 就在这张上做：参数合进去、没连着的图补连线，卡不挪位置
    const linked = new Set(edges.incoming(target.id).map((e) => e.sourceId))
    ops.push({ op: 'updateNode', id: target.id, patch: { params, ...(str(input.name) ? { name: str(input.name).slice(0, 80) } : {}) } })
    for (const sid of srcIds) if (!linked.has(sid)) ops.push({ op: 'addEdge', edge: { sourceId: sid, targetId: target.id, sourceHandle: 'out', targetHandle: 'in' } })
    return { genId: target.id, ops, params, reused: true }
  }
  const genId = ids.gen ?? randomUUID()
  ops.push({ op: 'addNode', ...(srcIds[0] ? { near: srcIds[0] } : {}), node: { id: genId, type: 'model3d', name: base.slice(0, 80), params } })
  for (const sid of srcIds) ops.push({ op: 'addEdge', edge: { sourceId: sid, targetId: genId, sourceHandle: 'out', targetHandle: 'in' } })
  return { genId, ops, params, reused: false }
}

/**
 * 这一单会做什么、几点 —— 按参数和输入图算，建卡之前就能算。下不了的单（没写描述也没连图、多视图没有正面……）照 planModel3d 抛错。
 * 图卡还没出货的：拿一个占位路径算模式（文生 / 图生 / 多视图），补跑那一笔按它自己的报价另记。
 */
export async function model3dMakeQuote(filmId: string, input: Model3dMakeInput): Promise<Model3dMakePlan> {
  const target = targetOf(filmId, input)
  const images = checkImages(filmId, withTargetImages(filmId, input))
  const params = paramsOf(input, images.map((x) => x.view), target?.params)
  const files: string[] = []
  const real: string[] = []
  const upstream: Model3dMakePlan['upstream'] = []
  for (const it of images) {
    if (it.path) { const abs = resolve(config.dataDir, it.path); files.push(abs); real.push(abs); continue }
    const f = outputFile(it.node!)
    if (f) { files.push(f); real.push(f); continue }
    files.push(`pending-${it.node!.id}.png`)
    upstream.push({ id: it.node!.id, name: it.node!.name, points: (await quoteWithUpstream(it.node!).catch(() => null))?.points ?? null })
  }
  // 搭的是一张新的（或还没出过模型的）生成卡，流水线一定还没建；几个面数各一条，合计在 model3dCardQuote 里
  const q = model3dCardQuote(params, { texts: [], images: files, source: null }, true)
  const p = q.plan
  const chain = q.chain
  const points = q.points
  const scenario = purposeOf(params.purpose)
  const exp = MODEL3D_EXPORTS.find((e) => e.id === str(params.exportTo))
  return {
    label: p.label, model: p.model, own: p.points, chain, points, upstream, variants: q.variants,
    total: upstream.some((u) => u.points == null) ? null : round2(points + upstream.reduce((s, u) => s + (u.points ?? 0), 0)),
    notes: p.notes,
    checks: await model3dImageChecks(real).catch(() => []),
    scenario: { id: scenario.id, label: scenario.label, notes: scenario.notes ?? [] },
    exportTo: exp ? { id: exp.id, label: exp.label } : null,
  }
}

/** 计划念成一行：「图生 3D 30 → 绑骨 25 → 待命 10 → 走路 10，合计 75 点」。三个入口回给人看的就是这一句 */
export function model3dPlanLine(p: Model3dMakePlan): string {
  const one = [`${p.label} ${p.own}`, ...p.chain.map((c) => `${c.label} ${c.points}`)].join(' → ')
  // 几个面数：每个面数一条同样的流水线（「2万面 / 7千面 / 5万面 各一条：图生 3D 110 → FBX 10」）
  const steps = p.variants.length ? `${p.variants.map((v) => facesName(v.faces)).join(' / ')} 各一条：${one}` : one
  const up = p.upstream.length ? `；连着的${p.upstream.map((u) => `「${u.name}」`).join('、')}还没出图，会先补跑（${p.upstream.map((u) => u.points ?? '?').join(' + ')} 点）` : ''
  return `${steps}，合计 ${p.points} 点${up}`
}

type PipelineCard = NonNullable<ReturnType<typeof model3dPipelineView>>['cards'][number]

/**
 * 一张交付卡的读数。FBX / USDZ / STL 这类读不出面数、骨骼、动作（readGlbInfo 只认 GLB），卡上那几格是空的 ——
 * 原样报出去，读者会以为「转完骨骼没了」。转格式不动几何和骨骼，所以跟它上游那张 GLB 的读数走（readFrom 写着是哪张）；
 * 转格式卡上填了交付高度（params.height，米）的，高度就是那个数。画布 Agent 和 CLI 用；MCP 那边照同一个规则在回包里拼（它不碰库）。
 */
export function model3dDeliverable(cards: PipelineCard[], c: PipelineCard) {
  const n = nodes.get(c.id)
  const parentId = c.op === 'convert' && c.faces == null ? edges.incoming(c.id).map((e) => e.sourceId).find((id) => cards.some((x) => x.id === id)) : undefined
  const src = parentId ? cards.find((x) => x.id === parentId) ?? null : null
  const read = src ?? c
  const height = Number(n?.params.height)
  const set = Number.isFinite(height) && height > 0
  return {
    id: c.id, name: c.name, status: c.status, path: c.path,
    format: (c.format || (c.path ? c.path.split('.').pop() : '') || '').toUpperCase() || null,
    faces: read.faces, height: set ? height : read.height,
    /** 高度是交付时定过的（卡上填的，或人形默认的 1.8 米），不是 Tripo 原样的 */
    heightIsSet: set || c.scaledTo != null || read.scaledTo != null,
    front: c.front, rigged: read.rigged, rigType: read.rigType, joints: read.joints, animations: read.animations,
    /** 每段动作的名字和秒数：一个文件里几段 */
    clips: read.clips, points: c.points,
    readFrom: src ? src.name : null,
  }
}
