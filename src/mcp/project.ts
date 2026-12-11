import { createHash } from 'node:crypto'
import { sheetCaption } from '../domain/model3d-render.ts'
import { fail, optStr, type ToolCtx } from './common.ts'
import { packContext, signedMediaUrl, unpackContext } from './dispatch.ts'

/**
 * /mcp 里「这是哪部片、哪张画布、现在是哪一版」那一层（2026-10-12，P1a）。
 *
 * 读全走 GET /api/films/<id>（画布 4 秒轮询的就是这一份），在这里裁成给 AI 看的几种视图。
 * 不新开读接口：同一份数据两套读法，迟早有一套漏了权限或漏了字段。
 *
 * 修订号（revision）格式 sha256-<64 位十六进制>，是**算出来的**：影片设定 + 这张画布的卡和连线 + 每张卡挂的产物。
 * 不落库、不加列 —— 内容一样修订号就一样，谁改了一格（包括挪位置、任务跑完）它就变。
 * 分页读和写入带上它，项目在中途被改过就拒，免得拼出两个版本混在一起的东西、或者盖掉别人刚做的改动。
 */
export interface FilmPayload {
  film: Record<string, any>
  graph: { nodes: Node[]; edges: Edge[] }
  canvases: { id: string; name: string; sortOrder: number }[]
  canvasId: string
  nodeArtifacts: Record<string, Art | null>
  nodeFails?: Record<string, unknown>
  madeBy: Record<string, { model?: string; kind?: string; points?: number; at?: number; w?: number; h?: number }>
  dims?: Record<string, { w?: number; h?: number; duration?: number } & Record<string, unknown>>
  assets: ({ id: string } & Record<string, any>)[]
  shots: Record<string, any>[]
  outputs: Record<string, any>[]
  spend?: unknown
  pending?: number
  running?: boolean
}
export interface Node {
  id: string; type: string; name: string; x: number; y: number; w: number | null; h: number | null
  parentId: string | null; z: number; refKind: string | null; refId: string | null
  params: Record<string, any>; data: Record<string, any>; createdAt: number; updatedAt: number; canvasId: string
}
export interface Edge { id: string; sourceId: string; sourceHandle: string; targetId: string; targetHandle: string }
export interface Art { id: string; kind: string; path: string | null; points?: number; model?: string; candidates?: { path: string }[] }

export interface Loaded {
  filmId: string
  canvasId: string
  d: FilmPayload
  revision: string
  projectContext: string
  byId: Map<string, Node>
}

/** projectId / projectContext 二选一；都没给就报错 —— 选定只对这一次对话有效，不存在「默认项目」 */
export function resolveProject(args: Record<string, unknown>, ctx: ToolCtx): { filmId: string; canvasId: string | null } {
  const pc = optStr(args.projectContext)
  if (pc) {
    const got = unpackContext(ctx.grant.id, pc)
    if (!got) fail('projectContext 不认识（可能是别的连接发的，或者被改过）。用 target_project 重新选一次')
    const pid = optStr(args.projectId)
    if (pid && pid !== got!.filmId) fail('projectId 和 projectContext 指的不是同一部片，只给一个')
    return got!
  }
  const id = optStr(args.projectId)
  if (!id) return fail('要指明是哪部片：带 projectId，或者先用 target_project 选定、之后带它回的 projectContext')
  return { filmId: id, canvasId: null }
}

export async function loadProject(args: Record<string, unknown>, ctx: ToolCtx): Promise<Loaded> {
  const { filmId, canvasId } = resolveProject(args, ctx)
  return loadFilm(filmId, canvasId, ctx)
}

export async function loadFilm(filmId: string, canvasId: string | null, ctx: ToolCtx): Promise<Loaded> {
  const r = await ctx.call('GET', '/api/films/' + encodeURIComponent(filmId) + (canvasId ? '?canvas=' + encodeURIComponent(canvasId) : ''))
  // 给的可能是画布 id（画布链接里 canvas= 那串；「项目」就是一张画布）：认出是哪部片、哪张画布
  if (r.status === 404 && !canvasId) {
    const c = await ctx.call('GET', '/api/canvases/' + encodeURIComponent(filmId))
    if (c.status === 200 && c.body?.filmId) return loadFilm(String(c.body.filmId), String(c.body.canvas.id), ctx)
  }
  if (r.status === 404) fail('找不到这部片（id 不对，或者不是这个账号的）：' + filmId)
  if (r.status < 200 || r.status >= 300) fail(String(r.body?.error ?? 'HTTP ' + r.status))
  const d = r.body as FilmPayload
  const cid = d.canvasId
  return {
    filmId: d.film.id, canvasId: cid, d, revision: revisionOf(d),
    projectContext: packContext(ctx.grant.id, d.film.id, cid),
    byId: new Map(d.graph.nodes.map((n) => [n.id, n])),
  }
}

const FILM_KEYS = ['id', 'title', 'logline', 'aspectRatio', 'imageQuality', 'resolution', 'imageModel', 'draftVideoModel', 'finalVideoModel', 'styleAssetId', 'folderId', 'cover']
const sortById = <T extends { id: string }>(a: T[]) => [...a].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))

/** 稳定序列化：键排序，免得同样的内容因为键顺序不同算出两个修订号 */
function stable(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ':' + stable((v as any)[k])).join(',') + '}'
  return JSON.stringify(v ?? null)
}

export function revisionOf(d: FilmPayload): string {
  const film = Object.fromEntries(FILM_KEYS.map((k) => [k, d.film[k] ?? null]))
  const nodes = sortById(d.graph.nodes).map(({ createdAt: _c, ...n }) => n)
  const edges = sortById(d.graph.edges).map((e) => [e.id, e.sourceId, e.sourceHandle, e.targetId, e.targetHandle])
  const arts = Object.keys(d.nodeArtifacts ?? {}).sort().map((k) => [k, d.nodeArtifacts[k]?.id ?? null, d.nodeArtifacts[k]?.path ?? null])
  const assets = sortById(d.assets ?? []).map((a) => [a.id, a.name ?? null, a.updatedAt ?? null, (a.refImages ?? []).length])
  return 'sha256-' + createHash('sha256').update(stable({ film, canvas: d.canvasId, nodes, edges, arts, assets })).digest('hex')
}

export function assertRevision(p: Loaded, expected: unknown): void {
  const want = optStr(expected)
  if (want && want !== p.revision) {
    fail('项目在你上次读之后被改过（revision 变了）。重新读一遍再决定，别拿旧的那份接着做', { currentRevision: p.revision, expectedRevision: want })
  }
}

export const canvasUrl = (origin: string, filmId: string, canvasId?: string | null) =>
  origin + '/canvas?film=' + encodeURIComponent(filmId) + (canvasId ? '&canvas=' + encodeURIComponent(canvasId) : '')

/* ── 节点 ── */

export function groupsOf(p: Loaded): Node[] { return p.d.graph.nodes.filter((n) => n.type === 'group') }

/** 分组按 id 或显示名找；同名多个就报出来让它挑 id */
export function findGroup(p: Loaded, ref: string): Node {
  const g = groupsOf(p)
  const byId = g.find((n) => n.id === ref)
  if (byId) return byId
  const named = g.filter((n) => (n.name || '').trim() === ref.trim())
  if (named.length === 1) return named[0]!
  if (named.length > 1) fail('有 ' + named.length + ' 个分组都叫「' + ref + '」，用 id 指定', { candidates: named.map((n) => ({ id: n.id, name: n.name })) })
  return fail('这张画布上没有分组「' + ref + '」')
}

/** 节点按 id 或显示名找（显示名要全等），可以限定在某个分组里；同名多个不猜 */
export function findNode(p: Loaded, ref: string, group?: string | null): Node {
  const want = ref.trim()
  if (!want) fail('node 不能为空')
  const inGroup = group ? findGroup(p, group).id : null
  const pool = p.d.graph.nodes.filter((n) => !inGroup || n.parentId === inGroup)
  const byId = pool.find((n) => n.id === want)
  if (byId) return byId
  const named = pool.filter((n) => (n.name || '').trim() === want)
  if (named.length === 1) return named[0]!
  if (named.length > 1) fail('有 ' + named.length + ' 张卡都叫「' + want + '」，用 id 指定，或者带 group 限定在某个分组里', { candidates: named.map((n) => ({ id: n.id, name: n.name, group: n.parentId })) })
  return fail('这张画布上找不到「' + want + '」' + (inGroup ? '（限定在分组 ' + group + ' 里）' : '') + '。先用 read_project 看节点清单')
}

/** 一张卡现在挂着的媒体。四种来源：自己跑出来的产物、上传的素材、绑定镜头 / 资产的产物 */
export function mediaOf(p: Loaded, n: Node): { path: string; kind: string; source: string; artifactId: string | null } | null {
  /*
   * 3D 卡的媒体是模型文件本身（params.path）。整片数据的 nodeArtifacts 对它是空的（run.ts 的 nodeArtifact 只认图 / 视频），
   * 所以来历看 data.modelArtifactId：有就是跑出来的，没有就是传上来的 —— 不分的话生成的模型会被报成「上传」
   */
  if (n.type === 'model3d') {
    const path = typeof n.params?.path === 'string' && n.params.path ? n.params.path : ''
    if (!path) return null
    const art = typeof n.data?.modelArtifactId === 'string' && n.data.modelArtifactId ? n.data.modelArtifactId : null
    return { path, kind: 'model3d', source: art ? 'artifact' : 'upload', artifactId: art }
  }
  const a = p.d.nodeArtifacts?.[n.id]
  if (a?.path) return { path: a.path, kind: a.kind || kindOfPath(a.path), source: n.refKind ? n.refKind : 'artifact', artifactId: a.id }
  const own = typeof n.params?.path === 'string' && n.params.path ? n.params.path : typeof n.data?.path === 'string' && n.data.path ? n.data.path : ''
  if (own) return { path: own, kind: kindOfPath(own), source: 'upload', artifactId: null }
  const out = typeof n.data?.output === 'string' && n.data.output ? n.data.output : ''
  if (out) return { path: out, kind: kindOfPath(out), source: 'export', artifactId: null }
  return null
}
export function kindOfPath(path: string): string {
  const ext = (path.split('.').pop() || '').toLowerCase()
  if (['mp4', 'mov', 'webm', 'm4v'].includes(ext)) return 'video'
  if (['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'].includes(ext)) return 'audio'
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'].includes(ext)) return 'image'
  if (['glb', 'gltf', 'fbx', 'obj', 'stl', 'usdz', '3mf'].includes(ext)) return 'model3d'
  return 'file'
}

/** 媒体那一格：路径是权威（resourceId），链接只是一小时内能下的临时地址 */
export function mediaView(p: Loaded, ctx: ToolCtx, m: { path: string; kind: string; source: string; artifactId: string | null }) {
  const made = p.d.madeBy?.[m.path] ?? {}
  const dim = p.d.dims?.[m.path] ?? {}
  const url = signedMediaUrl(ctx.origin, ctx.grant.id, m.path)
  return {
    resourceId: m.path, kind: m.kind, source: m.source, artifactId: m.artifactId,
    width: made.w ?? dim.w ?? null, height: made.h ?? dim.h ?? null, durationSeconds: dim.duration ?? null,
    model: made.model ?? null, points: made.points ?? null, createdAt: made.at ?? null,
    url, ...(m.kind === 'video' ? { posterUrl: url + '&still=1' } : {}),
    // 模型文件在浏览器里点开是一串二进制；带 download=1 服务端回附件头，下下来就是 .glb / .fbx
    ...(m.kind === 'model3d' ? { downloadUrl: url + '&download=1' } : {}),
  }
}

/**
 * 3D 卡跑完写在 data 上的读数（generate.ts 的 landModelOnNode）+ 预览图链接。
 * AI 看不了 GLB，验收能靠的只有这几个数和那张预览图，所以读卡、等结果、看媒体三处都回这一份。
 * 没有的格子不报：拖进来的模型可能一个读数都没有，一排 null 会被读成「0 面、没绑骨」。
 */
export function model3dView(p: Loaded, ctx: ToolCtx, n: Node): Record<string, unknown> | null {
  if (n.type !== 'model3d') return null
  // 还没有模型的生成卡 / 后处理卡没有可报的：回 null，别回一个空对象让人以为读数都是 0
  if (!(typeof n.params?.path === 'string' && n.params.path)) return null
  const d = n.data ?? {}
  const has = (v: unknown) => v !== undefined && v !== null && v !== ''
  // 只认本片目录下的图，跟 run.ts outputFiles 那道一样（data 不过校验，谁都能往里写任意字符串）
  const inFilm = (v: unknown) => (typeof v === 'string' && v.startsWith('films/' + p.filmId + '/') && !v.includes('..') && /\.(png|jpe?g|webp)$/i.test(v) ? v : null)
  const preview = inFilm(d.viewImage) ?? inFilm(d.poster)
  const out: Record<string, unknown> = {}
  /* 读数只有 GLB / 二进制 FBX 读得出（11-02 起 FBX 也读）：OBJ / USDZ / STL 那张落卡时写的 rigged:false、joints:0 是默认值，不是读出来的 —— 报出去会被读成「转完骨骼没了」 */
  const measured = has(d.faces)
  // clips：每段动作的名字和秒数（10-27 起一张动作卡几段）；scaledTo：交付前按「高度」缩到的米数（卡上填的，或人形默认 1.8）
  // quads：其中几个是四边面（FBX 才有，四边面算一个面）
  for (const k of ['format', 'op', 'faces', 'quads', 'vertices', 'size', 'rigged', 'joints', 'animations', 'clips', 'parts', 'rigType', 'scaledTo', 'tripoTaskId']) {
    const v = d[k]
    if (!measured && (k === 'rigged' || k === 'joints')) continue
    if (has(v) && !(Array.isArray(v) && !v.length)) out[k] = v
  }
  if (!measured && !/\.glb$/i.test(String(n.params.path))) out.readoutNote = '这个格式读不出面数、骨骼、动作；转格式不动几何和骨骼，看它上游那张 GLB'
  if (Array.isArray(out.size)) {
    out.sizeNote = typeof d.scaledTo === 'number' && d.scaledTo > 0
      ? '包围盒 [x, y, z]，米：交付时按「高度」缩到了 scaledTo（卡上填的，或绑过骨的人形默认的）'
      : '包围盒 [x, y, z]；卡上开了真实尺寸（autoSize）就是米，没开是归一化的模型单位'
    /* 高度、朝向是交付时最常问的两件（进引擎多高、脸朝哪），单拎出来：高度 = 包围盒 Y；朝向 = 模型面朝的轴（Tripo 出的是 +X） */
    const h = Number((out.size as unknown[])[1])
    if (Number.isFinite(h)) out.height = h
  }
  if (/\.glb$/i.test(String(n.params.path)) || has(d.front)) out.front = typeof d.front === 'string' && d.front ? d.front : '+x'
  if (preview) {
    const url = signedMediaUrl(ctx.origin, ctx.grant.id, preview)
    out.preview = { resourceId: preview, url, previewUrl: url + '&w=1024' }
  }
  /* 展 UV 卡：这一套的 UV 布局图；出了几套方案的，每套的布局图、模型文件和「现在用的是第几套」（uvPick，改它就换一套，model3d-land.ts） */
  const uv = inFilm(d.uvRender)
  if (uv) out.uvLayout = { resourceId: uv, url: signedMediaUrl(ctx.origin, ctx.grant.id, uv) }
  const schemes = Array.isArray(d.uvSchemes) ? (d.uvSchemes as { i?: unknown; path?: unknown; uv?: unknown }[]).filter((x) => x && Number.isInteger(x.i) && typeof x.path === 'string') : []
  if (schemes.length >= 2) {
    const cur = Number(n.params.uvPick) || 1
    out.uvSchemes = schemes.map((x) => {
      const pic = inFilm(x.uv)
      return { pick: Number(x.i) + 1, current: Number(x.i) + 1 === cur, resourceId: x.path, ...(pic ? { uvLayout: signedMediaUrl(ctx.origin, ctx.grant.id, pic) } : {}) }
    })
    out.uvSchemesNote = `${schemes.length} 套 UV 方案（每套布局不同），现在用第 ${cur} 套。换一套：update_node 改 params.uvPick（1 起），卡上的模型就换成那一套、下游接着用它，不重新下单`
  }
  return out
}

/**
 * 3D 卡的验收图：服务端拿 GLB 渲的白模四视图（GET /api/model3d/sheet，同一比例尺；带动作的下面每段动作一行，怎么读见 sheetNote）。
 * AI 看不了 GLB，Tripo 只给一张正面预览，背面糊了、侧面薄成纸片都看不出来 —— 这张替它转一圈。
 * 回 MCP 的 image 内容块（放进 _images）；不是 GLB、还没模型、渲不出来回 null。第一次渲要一两秒，之后走缓存。
 */
export async function model3dSheet(ctx: ToolCtx, filmId: string, n: Node): Promise<{ data: string; mimeType: string } | null> {
  if (n.type !== 'model3d' || !/\.glb$/i.test(String(n.params?.path ?? ''))) return null
  const pic = await ctx.fetch('/api/model3d/sheet?film=' + encodeURIComponent(filmId) + '&nodeId=' + encodeURIComponent(n.id)).catch(() => null)
  return pic && pic.status === 200 && pic.type.startsWith('image/') ? { data: pic.bytes.toString('base64'), mimeType: pic.type.split(';')[0]! } : null
}
/**
 * 结果里那一句：附的这张验收图怎么读。版式说明只有一句（model3d-render.ts 的 sheetCaption，画布 Agent / CLI 同一句），
 * 带动作的把动作名排进去（卡上 data.clips 的名字，没有就 data.animations），再补「动作行看什么」
 */
export function sheetNote(n: Node): string {
  const d = n.data ?? {}
  const clips = Array.isArray(d.clips) ? (d.clips as { name?: unknown }[]).map((c) => c?.name).filter((x): x is string => typeof x === 'string') : []
  const names = clips.length ? clips : Array.isArray(d.animations) ? (d.animations as unknown[]).filter((x): x is string => typeof x === 'string') : []
  return '验收图：' + sheetCaption(names) + '。看形、背面、侧面、比例'
    + (names.length ? '；动作行看手臂有没有穿进身体、脚有没有陷进地面或滑步，没看过就别说没穿模' : '') + '；贴图看 preview'
}

export function runOf(n: Node, p: Loaded) {
  const r = n.data?.run
  const failMsg = p.d.nodeFails?.[n.id]
  if (!r && !failMsg) return { status: 'idle' }
  return {
    status: r?.status ?? 'failed', message: r?.message ?? (typeof failMsg === 'string' ? failMsg : (failMsg as any)?.message ?? null),
    points: r?.points ?? null, at: r?.at ?? null, jobId: r?.jobId ?? null, artifactId: r?.artifactId ?? null,
  }
}

const SUMMARY_CUT = 80
export function summaryOf(n: Node): string {
  const s = typeof n.params?.prompt === 'string' && n.params.prompt ? n.params.prompt : typeof n.params?.text === 'string' ? n.params.text : ''
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > SUMMARY_CUT ? flat.slice(0, SUMMARY_CUT) + '…' : flat
}

/** 目录层一行：认出「这张卡是什么、在哪组、跑没跑、上下游是谁」 */
export function briefView(p: Loaded, n: Node) {
  const ins = p.d.graph.edges.filter((e) => e.targetId === n.id).map((e) => e.sourceId)
  const outs = p.d.graph.edges.filter((e) => e.sourceId === n.id).map((e) => e.targetId)
  const m = mediaOf(p, n)
  return {
    id: n.id, name: n.name, type: n.type, group: n.parentId, status: runOf(n, p).status,
    media: m ? { kind: m.kind, resourceId: m.path } : null,
    ...(summaryOf(n) ? { summary: summaryOf(n) } : {}),
    ...(n.refKind ? { boundTo: { kind: n.refKind, id: n.refId } } : {}),
    upstream: ins, downstream: outs,
  }
}

/** data 里大块的字段（导演台场景、时间线全文）不整段塞给 AI，只报名字和大小 */
const DATA_CAP = 6000
export function dataView(data: Record<string, any>): { data: Record<string, unknown>; omitted: { key: string; bytes: number }[] } {
  const out: Record<string, unknown> = {}
  const omitted: { key: string; bytes: number }[] = []
  for (const [k, v] of Object.entries(data ?? {})) {
    if (k === 'run') continue
    const bytes = Buffer.byteLength(JSON.stringify(v) ?? '')
    if (bytes > DATA_CAP) omitted.push({ key: k, bytes })
    else out[k] = v
  }
  return { data: out, omitted }
}

export function fullView(p: Loaded, n: Node, ctx: ToolCtx) {
  const edgeOf = (e: Edge, other: string) => {
    const o = p.byId.get(other)
    return { edgeId: e.id, node: { id: other, name: o?.name ?? null, type: o?.type ?? null }, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle }
  }
  const m = mediaOf(p, n)
  const g = n.parentId ? p.byId.get(n.parentId) : null
  const { data, omitted } = dataView(n.data)
  return {
    id: n.id, name: n.name, type: n.type,
    group: g ? { id: g.id, name: g.name } : null,
    position: { x: Math.round(n.x), y: Math.round(n.y), w: n.w, h: n.h },
    boundTo: n.refKind ? { kind: n.refKind, id: n.refId } : null,
    params: n.params ?? {}, data, ...(omitted.length ? { omittedData: omitted } : {}),
    run: runOf(n, p),
    media: m ? mediaView(p, ctx, m) : null,
    ...(n.type === 'model3d' ? { model3d: model3dView(p, ctx, n) } : {}),
    mediaPersistence: m ? { saved: true, resourceId: m.path, source: m.source } : { saved: false },
    upstream: p.d.graph.edges.filter((e) => e.targetId === n.id).map((e) => edgeOf(e, e.sourceId)),
    downstream: p.d.graph.edges.filter((e) => e.sourceId === n.id).map((e) => edgeOf(e, e.targetId)),
    updatedAt: n.updatedAt,
  }
}

export function projectHead(p: Loaded, ctx: ToolCtx) {
  const f = p.d.film
  const canvas = p.d.canvases.find((c) => c.id === p.canvasId)
  return {
    projectId: p.filmId, title: f.title, logline: f.logline || '',
    settings: { aspectRatio: f.aspectRatio, imageQuality: f.imageQuality, resolution: f.resolution, imageModel: f.imageModel, draftVideoModel: f.draftVideoModel, finalVideoModel: f.finalVideoModel },
    canvas: canvas ? { id: canvas.id, name: canvas.name } : { id: p.canvasId, name: null },
    canvases: p.d.canvases.map((c) => ({ id: c.id, name: c.name })),
    revision: p.revision, projectContext: p.projectContext,
    canvasUrl: canvasUrl(ctx.origin, p.filmId, p.canvasId),
    updatedAt: f.updatedAt ?? null,
  }
}

export function counts(p: Loaded) {
  const byType: Record<string, number> = {}
  const byStatus: Record<string, number> = {}
  for (const n of p.d.graph.nodes) {
    byType[n.type] = (byType[n.type] ?? 0) + 1
    const s = runOf(n, p).status
    byStatus[s] = (byStatus[s] ?? 0) + 1
  }
  return { nodes: p.d.graph.nodes.length, edges: p.d.graph.edges.length, byType, byStatus }
}

/** 这张画布上能看到的全部媒体（卡上的、资产定妆照、成片），按时间新的在前，去重 */
export function allMedia(p: Loaded): { path: string; kind: string; source: string; artifactId: string | null; nodeId: string | null; nodeName: string | null; at: number }[] {
  const seen = new Set<string>()
  const out: ReturnType<typeof allMedia> = []
  const push = (path: string, kind: string, source: string, artifactId: string | null, n: Node | null) => {
    if (!path || seen.has(path)) return
    seen.add(path)
    out.push({ path, kind, source, artifactId, nodeId: n?.id ?? null, nodeName: n?.name ?? null, at: p.d.madeBy?.[path]?.at ?? n?.updatedAt ?? 0 })
  }
  for (const n of p.d.graph.nodes) {
    const m = mediaOf(p, n)
    if (m) push(m.path, m.kind, m.source, m.artifactId, n)
    for (const c of p.d.nodeArtifacts?.[n.id]?.candidates ?? []) if (c?.path) push(c.path, kindOfPath(c.path), 'candidate', p.d.nodeArtifacts[n.id]!.id, n)
  }
  for (const a of p.d.assets ?? []) for (const path of a.refImages ?? []) push(path, kindOfPath(path), 'asset', null, null)
  for (const o of p.d.outputs ?? []) if (typeof o.path === 'string') push(o.path, kindOfPath(o.path), 'export', null, null)
  return out.sort((x, y) => y.at - x.at)
}

export const page = <T>(list: T[], offset: number, limit: number) =>
  ({ total: list.length, offset, limit, hasMore: offset + limit < list.length, nextOffset: offset + limit < list.length ? offset + limit : null, items: list.slice(offset, offset + limit) })
