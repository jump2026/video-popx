/**
 * 3D 产物落回它那张卡（原来是 generate.ts 的 landModelOnNode），外加展 UV 几套方案里「采用哪一套」。
 *
 * 单独一个文件、只引库，是因为两处要它：收件那一路（generate.ts 的 publishSaved，所有收件人的汇合点）、
 * 写卡那一路（graph.ts 的 updateNode —— 画布、画布 Agent、用户的 AI、CLI 改 uvPick 都走 applyOps）。
 * 从 graph.ts 直接引 generate.ts 会顺着网关绕出一圈循环依赖。
 *
 * 展 UV 方案的形状（11-02，照 Tripo Studio 智能 UV：同一个模型几套候选、挑一套保存）：
 *   · 一套 = 一条产物行（一单 /mesh/uv，各自扣点、各自失败退款），同一批的 params.uvBatch 相同、uvIndex 是第几套（0 起）；
 *   · 卡上 data.uvSchemes 记这一批落地了哪几套（第几套、产物 id、文件、布局图），data.uvBatch 记是哪一批；
 *   · 这一批**第一套落地**就采用它（卡上的模型、读数、任务号换成它，params.uvPick 写成它是第几套），后到的只记进 uvSchemes；
 *   · 换一套 = 改 params.uvPick：applyOps 里调 adoptModel3dScheme，卡上的模型换成那一套、产物行选中它。不重新下单、不扣点。
 *     撤销（⌘Z）把 uvPick 改回去，同一个钩子把模型换回去 —— 所以「当前用哪一套」只存在 uvPick 这一格里，不另记一份。
 */
import { artifacts, nodes } from '../db/index.ts'
import type { Model3dInfo } from './model3d.ts'
import type { Artifact, GraphNode } from './types.ts'

export interface Model3dScheme {
  /** 第几套（0 起；界面上 +1） */
  i: number
  /** 产物行 id */
  id: string
  /** 模型文件（相对 data） */
  path: string
  /** Tripo 渲的 UV 布局图（相对 data）；没回就是 null */
  uv: string | null
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** 卡上记着的这一批方案（按第几套排好） */
export function model3dSchemes(n: Pick<GraphNode, 'data'>): Model3dScheme[] {
  const raw = Array.isArray(n.data.uvSchemes) ? n.data.uvSchemes as Record<string, unknown>[] : []
  return raw.filter((x) => x && Number.isInteger(x.i) && typeof x.id === 'string' && typeof x.path === 'string')
    .map((x) => ({ i: Number(x.i), id: String(x.id), path: String(x.path), uv: str(x.uv) }))
    .sort((a, b) => a.i - b.i)
}

/**
 * 把一条产物采用成这张卡的模型：`params.path` 一填，卡就从生成卡变成资源卡（照音频卡 `landAudioOnNode`）。
 * 预览图、面数、尺寸、骨骼、动作、Tripo 任务号一起写进 data —— 下游 3D 卡做后处理拿任务号直接当 input（省一次上传），
 * 动作卡要认源是不是绑骨卡出来的，都读这里。「用这个角度」那张图清掉：模型换了，旧角度那张图说的是上一个模型。
 * 产物行同时选中它：同一张卡上有过选中的旧产物（换过方案）时，不选中的话 selectedForNode 还会指着旧的那条
 */
function adopt(n: GraphNode, a: Artifact, data: Record<string, unknown> = {}, params: Record<string, unknown> = {}): void {
  const info = (a.params.info ?? null) as Model3dInfo | null
  artifacts.select(a.id)
  nodes.update(n.id, {
    params: { ...n.params, ...params, path: a.path },
    data: {
      ...n.data,
      poster: (a.params.poster as string | undefined) ?? (n.data.poster as string | undefined) ?? null,
      viewImage: null, viewAuto: false,
      uvRender: (a.params.uvRender as string | undefined) ?? null,
      format: a.params.format ?? null,
      faces: info?.faces ?? null, quads: info?.quads || null, vertices: info?.vertices ?? null, size: info?.size ?? null, rawSize: info?.rawSize ?? null,
      rigged: info?.rigged ?? false, joints: info?.joints ?? 0, animations: info?.animations ?? [], clips: info?.clips ?? [], parts: info?.parts ?? [],
      scaledTo: (a.params.scaledTo as number | undefined) ?? null,
      op: a.params.op ?? '',
      rigType: (a.params.rigType as string | undefined) ?? (n.data.rigType as string | undefined) ?? null,
      tripoTaskId: (a.params.tripoTaskId as string | undefined) ?? null,
      modelArtifactId: a.id, output: a.path, outputAt: Date.now(),
      ...data,
    },
  })
}

/** 一单 3D 收完：落回卡上。展 UV 方案那几单按上面文件头的规矩记 */
export function landModel3d(a: Artifact): void {
  if (a.kind !== 'model3d' || !a.nodeId || !a.path) return
  const n = nodes.get(a.nodeId)
  if (!n || n.type !== 'model3d') return
  const batch = str(a.params.uvBatch)
  if (!batch) {
    // 普通的一单：上一批方案的记账一起清掉（卡上现在是这一单的模型，跟那几套没关系了）
    adopt(n, a, { uvBatch: null, uvSchemes: null, uvOf: null }, n.params.uvPick != null ? { uvPick: null } : {})
    return
  }
  const index = Number(a.params.uvIndex) || 0
  const same = n.data.uvBatch === batch
  const list = (same ? model3dSchemes(n) : []).filter((s) => s.i !== index)
  list.push({ i: index, id: a.id, path: a.path, uv: str(a.params.uvRender) })
  list.sort((x, y) => x.i - y.i)
  // uvOf：这一批要了几套（卡上写「2/3 套」，没出来的那几套看得见少了）
  if (!same) adopt(n, a, { uvBatch: batch, uvSchemes: list, uvOf: Number(a.params.uvOf) || null }, { uvPick: index + 1 })
  else nodes.update(n.id, { data: { ...n.data, uvSchemes: list } })
}

/**
 * 换成第 pick 套（1 起）。applyOps 在 updateNode 写完 uvPick 之后调；没有这一套就抛（整批 op 回滚，uvPick 也不改）。
 * 已经是这一套就不动
 */
export function adoptModel3dScheme(nodeId: string, pick: unknown): void {
  const n = nodes.get(nodeId)
  if (!n || n.type !== 'model3d' || pick === null || pick === undefined || pick === '') return
  const list = model3dSchemes(n)
  if (!list.length) throw new Error(`「${n.name}」没有几套 UV 方案可选（展 UV 卡把「方案数」调到 2 以上跑一次才有）`)
  const k = Number(pick)
  const hit = list.find((s) => s.i === k - 1)
  if (!hit) throw new Error(`「${n.name}」落地的方案是第 ${list.map((s) => s.i + 1).join('、')} 套，没有第 ${k} 套`)
  /*
   * 卡上已经是这一套（撤销那条路：撤销的反向操作连 path / data 一起写回了）也要把产物行选回它 ——
   * 不选的话卡上是第 2 套、selectedForNode 还指着第 1 套，点数、流水线视图、下载都对不上（11-02 预演撤销时撞见）
   */
  if (n.data.modelArtifactId === hit.id && n.params.path === hit.path) { artifacts.select(hit.id); return }
  const a = artifacts.get(hit.id)
  if (!a || a.status !== 'completed' || !a.path) throw new Error(`第 ${k} 套方案的文件不在了，换不过去`)
  // 几套方案是同一个形状、只是 UV 不一样：卡面那张预览 / 选定的角度照留，不清（清了卡面就空着等重渲）
  adopt(n, a, { viewImage: n.data.viewImage ?? null, viewAuto: n.data.viewAuto ?? false })
}
