import { createHash, randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { mcpReceipts, mcpTasks, type McpReceipt, type McpTask } from '../db/index.ts'
import { MAX_UPLOAD_CHUNK } from '../pipeline/media.ts'
import { bool, fail, int, isObj, ok, optStr, PROJECT_ARGS, REVISION_ARG, S, schema, str, ToolFailure, type ToolCtx, type ToolDef } from './common.ts'
import { signedMediaUrl, signedUploadQuery, UPLOAD_TTL_S } from './dispatch.ts'
import { MODEL3D_EXPORTS, MODEL3D_PURPOSES, OP_LABEL as MODEL3D_OP_LABEL, VIEW_KEYS as MODEL3D_VIEWS } from '../domain/model3d.ts'
import { ANIMATIONS as MODEL3D_ANIMATIONS, MAX_ANIMATIONS as MODEL3D_MAX_ANIMATIONS } from '../gateway/tripo-catalog.ts'
import {
  assertRevision, briefView, canvasUrl, findGroup, findNode, fullView, groupsOf, loadFilm, loadProject, mediaOf, mediaView, model3dSheet, model3dView, projectHead,
  sheetNote, type Loaded, type Node,
} from './project.ts'

/**
 * P1b 写卡与生成那 12 件（2026-10-12）。说明在 text/tools.md。
 *
 * 三条贯穿全文件的规矩：
 * 1. **写卡只走 POST /api/films/<id>/graph**（补默认、隐藏模型拦截、路径闸、分组贴框都长在那里），跑卡只走 …/nodes/<id>/run（花钱闸、在途单闸）。
 * 2. **写入都带幂等键**。同一个键重发回第一次的回执；参数变了就拒。回执记在 mcp_receipts，
 *    回调路由时再派生一枚路由层的键（画布那条有 graph_replays、跑卡那条有 firstTime），两层都挡重复。
 * 3. **花钱的那一步一提交就把任务号写进回执**：之后网络断了、等超时了，用同一个键重发只会接着等同一单，不会再下一单。
 */

export const KEY_RE = /^[A-Za-z0-9._:-]{8,255}$/
export const KEY_ARG = { idempotencyKey: S.str('幂等键（8–255 位字母数字和 ._:-）。一件事配一个键，重发时用同一个', { pattern: KEY_RE.source }) }
const W = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }

function stable(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ':' + stable((v as any)[k])).join(',') + '}'
  return JSON.stringify(v ?? null)
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
/** 回调路由时用的那一枚：由授权、AI 给的键、这是第几步派生，路由层的幂等表里不会跟别的入口撞 */
export const routeKey = (ctx: ToolCtx, key: string, step: string) => 'mcp-' + sha(ctx.grant.id + '\n' + key + '\n' + step).slice(0, 40)
/** 新卡的 id 由键派生：重放时同一张卡、同一份请求体，画布那条路的幂等回放才认得出 */
export const uuidFor = (ctx: ToolCtx, key: string, step: string) => {
  const h = sha('node\n' + ctx.grant.id + '\n' + key + '\n' + step)
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32)
}

/**
 * 幂等外壳。fn 拿到的 prior 是已有的回执（只有「已提交、还没收尾」那种会传进来，用来接着等同一单）。
 * 路由明确拒了（ToolFailure）就放掉这个键 —— 什么都没做成，AI 改了参数可以用同一个键重来。
 */
export async function idempotent<T>(ctx: ToolCtx, tool: string, args: Record<string, unknown>, fn: (key: string, prior: McpReceipt | null) => Promise<T>, keyField = 'idempotencyKey'): Promise<T | (T & { replayed: true })> {
  const key = str(args[keyField])
  if (!KEY_RE.test(key)) fail(keyField + ' 要是 8–255 位的字母、数字或 ._:-，一件事配一个，重发时用同一个')
  const { [keyField]: _k, ...rest } = args
  const h = sha(tool + '\n' + stable(rest))
  const got = mcpReceipts.claim(ctx.grant.id, key, tool, h)
  if (got) {
    if (got.tool !== tool || got.argsHash !== h) fail('这个幂等键已经用在另一笔不一样的请求上了。改了参数就换一个新键；想看上一笔的结果就用原来的参数重发')
    if (got.state === 'done') return { ...(got.result as T), replayed: true as const }
    if (got.state === 'pending' && Date.now() - got.updatedAt < 120_000) fail('同一笔请求还在处理中，过一会儿用同样的参数和键再发一次就能拿到结果')
  }
  try {
    const out = await fn(key, got && got.state === 'submitted' ? got : null)
    // 单已经下了、还没等到终态（_open）：回执留在「已提交」，同一个键重发会接着等同一单，而不是回这一份过时的「还在跑」
    if (out && typeof out === 'object' && '_open' in (out as object)) {
      const { _open, ...rest } = out as T & { _open?: boolean }
      if (_open) return rest as T
      mcpReceipts.set(ctx.grant.id, key, 'done', rest)
      return rest as T
    }
    mcpReceipts.set(ctx.grant.id, key, 'done', out)
    return out
  } catch (e) {
    if (e instanceof ToolFailure) mcpReceipts.release(ctx.grant.id, key)
    throw e
  }
}

export const needScope = (ctx: ToolCtx, scope: string, what: string) => {
  if (!ctx.grant.scopes.includes(scope)) fail(what + '要「' + scope + '」权限，这条授权没有。回 PopxTV 重新连接并允许')
}

/* ── 画布写入 ── */

export type Op = Record<string, unknown>
export async function graphWrite(ctx: ToolCtx, p: Loaded, ops: Op[], key: string, step: string): Promise<string[]> {
  const r = await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/graph', { ops, canvasId: p.canvasId }, { idempotencyKey: routeKey(ctx, key, step) })
  const body = ok(r)
  return Array.isArray(body?.notes) ? body.notes : []
}

const FORBIDDEN_DATA = ['type', 'action', 'generatorType', 'taskInfo', 'prevTaskInfo', 'isStale', 'params', 'label', 'run']
function cleanData(v: unknown): Record<string, unknown> | undefined {
  if (v === undefined || v === null) return undefined
  if (!isObj(v)) return fail('data 要是一个对象')
  const bad = Object.keys(v).filter((k) => FORBIDDEN_DATA.includes(k))
  if (bad.length) fail('data 里不能写 ' + bad.join(' / ') + '：类型看 nodeType、名字用 name / newName、参数放 params，运行状态由服务端管')
  return v
}
export function cleanParams(v: unknown, managed: string[] = []): Record<string, unknown> {
  if (v === undefined || v === null) return {}
  if (!isObj(v)) return fail('params 要是一个对象')
  const bad = Object.keys(v).filter((k) => managed.includes(k) || /^(image|video|audio)List(Order)?$/.test(k))
  if (bad.length) fail('params 里不能写 ' + bad.join(' / ') + '：参考素材靠连线（left / right、reference*Nodes），模型和提示词用工具自己的参数')
  return v
}
export const refs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()) : [])
const hasEdge = (p: Loaded, from: string, to: string) => p.d.graph.edges.some((e) => e.sourceId === from && e.targetId === to)

/* ── 任务 ── */

export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled' | 'unknown'
export const TERMINAL: TaskStatus[] = ['succeeded', 'failed', 'skipped', 'cancelled']

export async function submitRun(ctx: ToolCtx, p: Loaded, nodeId: string, key: string, step: string): Promise<McpTask> {
  needScope(ctx, 'popxtv:task:write', '生成')
  const r = await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/nodes/' + encodeURIComponent(nodeId) + '/run?wait=3', {}, { idempotencyKey: routeKey(ctx, key, step) })
  if (r.status === 402) fail(String(r.body?.error ?? '点数不够或到了每日花费上限'), { need: r.body?.need ?? null, needTopUp: true })
  const body = ok(r)
  return mcpTasks.create({ grantId: ctx.grant.id, sub: ctx.grant.sub, kind: 'generation', filmId: p.filmId, nodeId, data: { canvasId: p.canvasId, first: body } })
}

export function nodeTaskView(p: Loaded, ctx: ToolCtx, t: McpTask, n: Node | undefined) {
  if (!n) return { status: 'failed' as TaskStatus, message: '这张卡已经被删了' }
  const run = n.data?.run as { status?: string; at?: number; message?: string | null; points?: number | null; artifactId?: string | null } | undefined
  const started = run && Number(run.at ?? 0) >= t.submittedAt - 1000
  if (!run || (!started && run.status !== 'running')) {
    return { status: (Date.now() - t.submittedAt > 180_000 ? 'unknown' : 'queued') as TaskStatus, message: Date.now() - t.submittedAt > 180_000 ? '提交了三分钟还没开跑，去画布上看这张卡的状态' : null }
  }
  if (run.status === 'running') return { status: 'running' as TaskStatus }
  const m = mediaOf(p, n)
  const status: TaskStatus = run.status === 'done' ? 'succeeded' : run.status === 'skipped' ? 'skipped' : 'failed'
  return {
    status, message: run.message ?? null, points: run.points ?? null, artifactId: run.artifactId ?? null,
    ...(status === 'failed' && p.d.nodeFails?.[n.id] ? { fail: p.d.nodeFails[n.id] } : {}),
    media: m && status === 'succeeded' ? mediaView(p, ctx, m) : null,
    // 3D 卡等回来的是一个 GLB，AI 看不了：面数 / 尺寸 / 骨骼 / 动作和预览图链接一起回，验收靠这些
    ...(n.type === 'model3d' && status === 'succeeded' ? { model3d: model3dView(p, ctx, n) } : {}),
  }
}

export async function taskView(ctx: ToolCtx, t: McpTask) {
  const head = { task_id: t.id, kind: t.kind, project_id: t.filmId, submittedAt: t.submittedAt }
  if (TERMINAL.includes(t.state as TaskStatus) && t.result) {
    // 冻结的那份里链接早过期了，按资源 id 重新签
    const media = t.result.media?.resourceId ? { ...t.result.media, url: signedMediaUrl(ctx.origin, ctx.grant.id, t.result.media.resourceId) } : t.result.media
    return { ...head, ...t.result, ...(media ? { media } : {}), final: true }
  }
  if (t.kind === 'upload') return { ...head, status: t.state === 'done' ? 'succeeded' : 'running', ...(t.result ?? {}), upload: t.data }
  if (t.kind === 'link-import') {
    const view = await linkTaskView(ctx, t)
    if (TERMINAL.includes(view.status)) mcpTasks.finish(t.id, view.status, view)
    return { ...head, ...view }
  }
  const p = await loadFilm(t.filmId!, t.data?.canvasId ?? null, ctx)
  let view: Record<string, unknown> & { status: TaskStatus }
  if (t.kind === 'group-run') {
    const ids: string[] = t.data?.nodeIds ?? []
    const parts = ids.map((id) => ({ id, name: p.byId.get(id)?.name ?? null, ...nodeTaskView(p, ctx, t, p.byId.get(id)) }))
    const count = (s: TaskStatus) => parts.filter((x) => x.status === s).length
    const allDone = parts.every((x) => TERMINAL.includes(x.status))
    const status: TaskStatus = !parts.length ? 'unknown' : allDone ? (count('failed') ? 'failed' : 'succeeded') : count('running') ? 'running' : 'queued'
    view = { status, summary: { total: parts.length, succeeded: count('succeeded'), failed: count('failed'), running: count('running'), queued: count('queued') }, nodes: parts }
  } else {
    const n = p.byId.get(t.nodeId!)
    view = { node: n ? { id: n.id, name: n.name, type: n.type } : { id: t.nodeId }, ...nodeTaskView(p, ctx, t, n) }
  }
  const out = { ...head, ...view, canvasUrl: canvasUrl(ctx.origin, p.filmId, p.canvasId) }
  // 第一次看到终态就冻结：之后这张卡再跑一次，这个任务号回的还是它自己那一单
  if (TERMINAL.includes(view.status)) mcpTasks.finish(t.id, view.status, view)
  return out
}

/** 等一单到终态，最多等 ctx.maxWaitMs（SSE 直连 14 分钟、经 CDN 4 分钟、普通 JSON 40 秒），每 4 秒查一次、进度通知顺带发；到点就把任务号交回去 */
export async function waitTask(ctx: ToolCtx, t: McpTask) {
  const deadline = Date.now() + ctx.maxWaitMs
  let last = ''
  for (;;) {
    const v = await taskView(ctx, mcpTasks.get(t.id)!)
    if (TERMINAL.includes(v.status as TaskStatus) || Date.now() > deadline || ctx.signal.aborted) {
      return TERMINAL.includes(v.status as TaskStatus) ? v
        : { ...v, note: '还没跑完。用 task_status 带这个 task_id 查；或者用同样的参数和幂等键再调一次，会接着等同一单，不会重新下单' }
    }
    if (v.status !== last) { ctx.progress('任务 ' + t.id + '：' + v.status); last = String(v.status) }
    try { await sleep(4000, undefined, { signal: ctx.signal }) } catch { /* 客户端断了，下一轮回去 */ }
  }
}

/* ── 链接导入（import_from_link）的任务：状态照后台任务（domain/link-jobs.ts）的回包翻 ── */

type LinkJobBody = { id: string; status: string; line: string; message: string | null; linkNodeId: string | null; links: {
  url: string; platform: string | null; title: string | null; author: string | null; status: string; stage: string; got: number; total: number | null
  items: { kind: string; name: string; path: string; bytes: number; width: number | null; height: number | null; duration: number | null }[]
  cards: { material: string[]; audio: string[]; text: string | null; breakdown: string[]; clip: string | null } | null; notes: string[]; error: string | null
}[] }

async function linkTaskView(ctx: ToolCtx, t: McpTask): Promise<Record<string, unknown> & { status: TaskStatus }> {
  const r = await ctx.call('GET', '/api/link-jobs/' + encodeURIComponent(t.data?.jobId))
  if (r.status !== 200) return { status: 'unknown', note: '这一单查不到了（可能清理掉了）：去画布上看那张链接卡' }
  const j = (r.body as { job: LinkJobBody }).job
  const status: TaskStatus = j.status === 'done' || j.status === 'partial' ? 'succeeded' : j.status === 'error' ? 'failed'
    : j.status === 'cancelled' ? 'cancelled' : j.status === 'running' ? 'running' : 'queued'
  const p = await loadFilm(t.filmId!, t.data?.canvasId ?? null, ctx).catch(() => null)
  const card = (id: string | null) => {
    const n = id && p ? p.byId.get(id) : null
    return n ? { id: n.id, name: n.name, type: n.type } : id ? { id } : null
  }
  return {
    status, progress: j.line, linkCard: card(j.linkNodeId),
    ...(j.status === 'partial' ? { partial: true } : {}), ...(j.message && status === 'failed' ? { error: j.message } : {}),
    links: j.links.map((l) => ({
      url: l.url, platform: l.platform, title: l.title, author: l.author, status: l.status,
      ...(l.status === 'running' ? { stage: l.stage, got: l.got, total: l.total } : {}),
      files: l.items.map((it) => ({ kind: it.kind, name: it.name, resourceId: it.path, sizeMB: Math.round(it.bytes / 10485.76) / 100, ...(it.width && it.height ? { size: `${it.width}x${it.height}` } : {}), ...(it.duration ? { seconds: Math.round(it.duration * 10) / 10 } : {}) })),
      ...(l.cards ? { cards: {
        material: l.cards.material.map(card), audio: l.cards.audio.map(card), text: card(l.cards.text), breakdown: l.cards.breakdown.map(card),
        ...(l.cards.clip ? { joined: card(l.cards.clip) } : {}),
      } } : {}),
      ...(l.notes.length ? { notes: l.notes } : {}), ...(l.error ? { error: l.error } : {}),
    })),
    ...(p ? { canvasUrl: canvasUrl(ctx.origin, p.filmId, p.canvasId) } : {}),
  }
}

/** 等一单链接导入到头，最多等 ctx.maxWaitMs；每 3 秒查一次，进度变了就报一句 */
async function waitLink(ctx: ToolCtx, t: McpTask) {
  const deadline = Date.now() + ctx.maxWaitMs
  let last = ''
  for (;;) {
    const v = await linkTaskView(ctx, t)
    const done = TERMINAL.includes(v.status) || v.status === 'unknown'
    if (done) mcpTasks.finish(t.id, v.status, v)
    if (done || Date.now() > deadline || ctx.signal.aborted) {
      return {
        task_id: t.id, ...v, ...(done ? {} : { _open: true }),
        note: done
          ? (v.status === 'succeeded'
            ? '素材卡已经在画布上（cards；从链接卡连出来，带着出处）。要它参与生成就把它连过去（update_node 的 left / reference*Nodes）。有 notes 的照原话转告用户（九张图坏了一张、没有音轨、拉片扣了几点……）'
            : '照 error / 每条的 error 原话告诉用户：缺 xsec_token 就让他从 App「分享 → 复制链接」重新复制；YouTube 被拦是服务器出口的事，换链接也一样')
          : '还在下（服务器在后台下，不会丢）。用 task_status 带 task_id 查，或者同样的参数和幂等键再调一次接着等；别换个键重发，那是再下一遍',
      }
    }
    if (String(v.progress) !== last) { last = String(v.progress); ctx.progress('链接导入：' + last) }
    try { await sleep(3000, undefined, { signal: ctx.signal }) } catch { /* 客户端断了 */ }
  }
}

export function findTask(ctx: ToolCtx, taskId: string): McpTask | null {
  const t = mcpTasks.mine(taskId, ctx.grant.sub)
  return t
}

/* ── 生成：视频卡（模式名跟卡上 modeType 是同一套字面量） ── */

export const VIDEO_MODES = ['auto', 'text2video', 'singleImage2video', 'frames2video', 'image2video', 'videoEdit2video', 'mixed2video'] as const
export async function videoModel(ctx: ToolCtx, want: string) {
  const m = ok(await ctx.call('GET', '/api/models')) as { video?: { id: string; label?: string; nickname?: string; maxReferenceImages?: number | null; maxReferenceVideos?: number | null; maxReferenceAudios?: number | null; durations?: number[] }[] }
  const w = want.trim()
  const hit = (m.video ?? []).filter((x) => x.id === w || (x.label ?? '').trim() === w || (x.nickname ?? '').trim() === w)
  if (!hit.length) fail('没有叫「' + w + '」的视频模型。先用 search_models（nodeType=video）找，名字要全等')
  if (hit.length > 1) fail('「' + w + '」对得上不止一个视频模型，用 id', { candidates: hit.map((x) => ({ id: x.id, label: x.label })) })
  return hit[0]!
}
export const typeOk = (n: Node, want: 'image' | 'video' | 'audio') => {
  if (n.type === want) return true
  if (want === 'video' && n.type === 'video-clip') return true
  // 3D 卡连给图片 / 视频卡喂的是它的预览图（run.ts 的 outputFiles），当参考图就是一张图
  if (want === 'image' && n.type === 'model3d') return true
  const path = typeof n.params?.path === 'string' ? n.params.path : ''
  return n.type === 'upload' && (want === 'image' ? /\.(png|jpe?g|webp|gif|avif)$/i : want === 'video' ? /\.(mp4|mov|webm|m4v)$/i : /\.(mp3|wav|m4a|aac|ogg|flac)$/i).test(path)
}

async function quote(ctx: ToolCtx, p: Loaded, nodeIds: string[]) {
  const r = await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/batch-quote', { nodeIds })
  return r.status === 200 ? r.body : { quotes: [], total: null, error: r.body?.error ?? null }
}

/* ── 工具表 ── */

const projectOut = async (ctx: ToolCtx, filmId: string) => {
  const p = await loadFilm(filmId, null, ctx)
  return projectHead(p, ctx)
}
/** 封面：收 upload_complete 回的 file_ref（就是 uploads/… 那条路径），也收我们自己的 /media/ 链接 */
const coverPath = (ctx: ToolCtx, v: unknown): string | null | undefined => {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  const s = String(v).trim()
  const m = /^(?:https?:\/\/[^/]+)?\/media\/([^?#]+)/.exec(s)
  if (m) return decodeURIComponent(m[1]!)
  if (/^https?:\/\//.test(s)) return fail('coverUrl 只收这边的文件：先用 upload_ticket / upload_complete 传上来，填它回的 file_ref')
  return s
}

export const WRITE_TOOLS: ToolDef[] = [
  /* 公共资源库（domain/library.ts，10-24）：和画布助手的 public_library、CLI 的 pop library、首页 /library 同一份、同一套搜索 */
  {
    name: 'search_library', title: '搜资源库', scope: 'popxtv:project:read', annotations: { ...W, readOnlyHint: true },
    inputSchema: schema({
      query: S.nstr('角色名或作品名；空格分开的几个词要都中。拼音、首字母、同音错字都认。不给 = 按默认顺序列'),
      limit: S.int('最多回几条，默认 20', { minimum: 1, maximum: 100, default: 20 }),
    }),
    async run(a, ctx) {
      const r = ok(await ctx.call('GET', '/api/library?q=' + encodeURIComponent(optStr(a.query) ?? '') + '&limit=' + int(a.limit, 20, 1, 100))) as { total: number; items: unknown[] }
      return { ...r, ...(r.total ? {} : { note: '库里没有。换个写法（全名、作品名、拼音）再搜一次' }) }
    },
  },
  {
    name: 'place_library', title: '从资源库放卡', scope: 'popxtv:project:write', annotations: W,
    inputSchema: schema({
      ...PROJECT_ARGS,
      ids: S.arr({ type: 'string' }, 'search_library 回的 id，一次最多 60 个'),
      group: S.nstr('多于一张时组的名字，默认「资源库」，重名自动编号'),
    }, ['ids']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      const ids = Array.isArray(a.ids) ? a.ids.filter((x): x is string => typeof x === 'string') : []
      if (!ids.length) fail('ids 至少给一个（search_library 回的 id）')
      const r = ok(await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/library/place', { ids, canvasId: p.canvasId, group: optStr(a.group) }))
      return { projectId: p.filmId, ...r, canvasUrl: canvasUrl(ctx.origin, p.filmId, p.canvasId) }
    },
  },
  {
    name: 'create_project', title: '建项目', scope: 'popxtv:project:write', annotations: W,
    inputSchema: schema({
      name: S.str('项目名', { minLength: 1 }), ...KEY_ARG,
      description: S.nstr('一句话简介'), coverUrl: S.nstr('封面：upload_complete 回的 file_ref'), folderId: S.nstr('放进哪个文件夹（文件夹 id）'),
    }, ['name', 'idempotencyKey']),
    run: (a, ctx) => idempotent(ctx, 'create_project', a, async (key) => {
      const body: Record<string, unknown> = { title: str(a.name) || fail('name 不能为空') }
      if (optStr(a.description)) body.logline = optStr(a.description)
      if (optStr(a.folderId)) body.folderId = optStr(a.folderId)
      const film = ok(await ctx.call('POST', '/api/films', body, { idempotencyKey: routeKey(ctx, key, 'film') }))
      const cover = coverPath(ctx, a.coverUrl)
      if (cover) ok(await ctx.call('PATCH', '/api/films/' + encodeURIComponent(film.id), { cover }))
      return { created: true, project: await projectOut(ctx, film.id) }
    }),
  },
  {
    name: 'update_project', title: '改项目', scope: 'popxtv:project:write', annotations: W,
    inputSchema: schema({
      ...KEY_ARG, ...PROJECT_ARGS,
      name: S.nstr('新名字', { minLength: 1 }), description: S.nstr('新简介'), coverUrl: S.nstr('新封面（file_ref）；空串 = 去掉'), folderId: S.nstr('挪到哪个文件夹；空串 = 移出文件夹'),
      ...REVISION_ARG,
    }, ['idempotencyKey']),
    run: (a, ctx) => idempotent(ctx, 'update_project', a, async () => {
      const p = await loadProject(a, ctx)
      assertRevision(p, a.expectedRevision)
      const body: Record<string, unknown> = {}
      if (optStr(a.name)) body.title = optStr(a.name)
      if (typeof a.description === 'string') body.logline = a.description
      if (a.coverUrl !== undefined && a.coverUrl !== null) body.cover = coverPath(ctx, a.coverUrl)
      if (typeof a.folderId === 'string') body.folderId = a.folderId.trim() || null
      if (!Object.keys(body).length) fail('什么都没改：name / description / coverUrl / folderId 至少给一样')
      ok(await ctx.call('PATCH', '/api/films/' + encodeURIComponent(p.filmId), body))
      return { updated: Object.keys(body), project: await projectOut(ctx, p.filmId) }
    }),
  },
  {
    name: 'create_node', title: '建卡', scope: 'popxtv:project:write', annotations: W, long: true,
    inputSchema: schema({
      name: S.str('卡的显示名', { minLength: 1 }),
      nodeType: S.enum(['text', 'image', 'video', 'audio', 'model3d', 'script', 'video-clip'], '卡的类型（model3d 是 3D 模型卡）'),
      ...KEY_ARG, ...PROJECT_ARGS,
      prompt: S.str('提示词（文字卡是让它写字的要求，正文放 params.text）'),
      params: S.obj('卡的参数。要设 model 先用 search_models / get_model 查清约束；参考素材不放这里，用 left 连线。把传上来的图 / 视频摆上画布：nodeType 选 image / video，只给 params.path = file_ref、不给 prompt'),
      data: S.nobj('卡上可编辑的自由字段（一般不用给）。type / params / run 这类由服务端管的不能写'),
      left: S.arr({ type: 'string' }, '上游：连进这张卡的卡（id 或全等的名字），比如参考图'),
      right: S.arr({ type: 'string' }, '下游：这张卡连出去给谁'),
      group: S.str('放进哪个分组（id 或名字）；不给 x、y 时卡直接排进组里'),
      x: S.num('横坐标；不给就自动找空位'), y: S.num('纵坐标'),
      run: S.bool('建完马上生成并等结果（按实际扣点；要「出图出片」权限）'),
      ...REVISION_ARG,
    }, ['name', 'nodeType', 'idempotencyKey']),
    run: (a, ctx) => idempotent(ctx, 'create_node', a, async (key, prior) => {
      if (prior) return await resumeRun(ctx, prior)
      const p = await loadProject(a, ctx)
      assertRevision(p, a.expectedRevision)
      const id = uuidFor(ctx, key, 'node')
      const params = { ...cleanParams(a.params) }
      if (typeof a.prompt === 'string' && a.prompt) params.prompt = a.prompt
      /*
       * 传上来的图 / 视频摆上画布：这边那是另一种卡（素材卡 upload），不挂在图片卡、视频卡上。
       * 所以 image / video 卡只给了 params.path（upload_complete 回的 file_ref）、没给提示词，就落成素材卡 —— 路径闸照旧在画布写入那条路上过。
       */
      let type = String(a.nodeType)
      if ((type === 'image' || type === 'video') && typeof params.path === 'string' && params.path && !params.prompt) {
        type = 'upload'
        for (const k of Object.keys(params)) if (k !== 'path') delete params[k]
      }
      const node: Record<string, unknown> = { id, type, name: str(a.name) || fail('name 不能为空'), params }
      const data = cleanData(a.data); if (data) node.data = data
      if (typeof a.x === 'number' && typeof a.y === 'number') { node.x = a.x; node.y = a.y }
      if (typeof a.group === 'string' && a.group.trim()) node.parentId = findGroup(p, a.group).id
      const ops: Op[] = [{ op: 'addNode', node }]
      for (const l of refs(a.left)) ops.push({ op: 'addEdge', edge: { sourceId: findNode(p, l).id, targetId: id } })
      for (const r of refs(a.right)) ops.push({ op: 'addEdge', edge: { sourceId: id, targetId: findNode(p, r).id } })
      const notes = await graphWrite(ctx, p, ops, key, 'graph')
      return await afterWrite(ctx, p, id, notes, bool(a.run), key)
    }),
  },
  {
    name: 'update_node', title: '改卡', scope: 'popxtv:project:write', annotations: W, long: true,
    inputSchema: schema({
      node: S.str('卡的 id 或全等的显示名', { minLength: 1 }),
      ...KEY_ARG, ...PROJECT_ARGS,
      newName: S.str('改名'),
      prompt: S.str('新的提示词'),
      params: S.obj('要改的参数（只写要改的那几格，其余不动）'),
      data: S.nobj('要改的自由字段'),
      leftEnsure: S.arr({ type: 'string' }, '保证这些卡连进来（已经连着的不重复连）'),
      leftAdd: S.arr({ type: 'string' }, '再连进来这些卡'),
      leftRemove: S.arr({ type: 'string' }, '断开这些卡连进来的线'),
      rightEnsure: S.arr({ type: 'string' }, '保证连出去给这些卡'),
      rightAdd: S.arr({ type: 'string' }, '再连出去给这些卡'),
      rightRemove: S.arr({ type: 'string' }, '断开连出去给这些卡的线'),
      group: S.str('挪进哪个分组（id 或名字）；空串 = 移出分组'),
      run: S.bool('改完马上生成并等结果（按实际扣点）。用户要改、要重画就在这张卡上跑，不用先问：旧结果留在生成历史里，别另建一张 v2'),
      ...REVISION_ARG,
    }, ['node', 'idempotencyKey']),
    run: (a, ctx) => idempotent(ctx, 'update_node', a, async (key, prior) => {
      if (prior) return await resumeRun(ctx, prior)
      const p = await loadProject(a, ctx)
      assertRevision(p, a.expectedRevision)
      const n = findNode(p, str(a.node))
      const patch: Record<string, unknown> = {}
      if (optStr(a.newName)) patch.name = optStr(a.newName)
      const params = { ...cleanParams(a.params) }
      if (typeof a.prompt === 'string') params.prompt = a.prompt
      if (Object.keys(params).length) patch.params = params
      const data = cleanData(a.data); if (data) patch.data = data
      if (typeof a.group === 'string') patch.parentId = a.group.trim() ? findGroup(p, a.group).id : null
      const ops: Op[] = Object.keys(patch).length ? [{ op: 'updateNode', id: n.id, patch }] : []
      const linkIn = (src: Node) => { if (!hasEdge(p, src.id, n.id) && !ops.some((o: any) => o.edge?.sourceId === src.id && o.edge?.targetId === n.id)) ops.push({ op: 'addEdge', edge: { sourceId: src.id, targetId: n.id } }) }
      const linkOut = (dst: Node) => { if (!hasEdge(p, n.id, dst.id) && !ops.some((o: any) => o.edge?.sourceId === n.id && o.edge?.targetId === dst.id)) ops.push({ op: 'addEdge', edge: { sourceId: n.id, targetId: dst.id } }) }
      for (const r of [...refs(a.leftEnsure), ...refs(a.leftAdd)]) linkIn(findNode(p, r))
      for (const r of [...refs(a.rightEnsure), ...refs(a.rightAdd)]) linkOut(findNode(p, r))
      for (const r of refs(a.leftRemove)) { const s = findNode(p, r); for (const e of p.d.graph.edges.filter((e) => e.sourceId === s.id && e.targetId === n.id)) ops.push({ op: 'removeEdge', id: e.id }) }
      for (const r of refs(a.rightRemove)) { const t = findNode(p, r); for (const e of p.d.graph.edges.filter((e) => e.sourceId === n.id && e.targetId === t.id)) ops.push({ op: 'removeEdge', id: e.id }) }
      if (!ops.length && !bool(a.run)) fail('什么都没改：newName / prompt / params / data / 连线 / group 至少给一样，或者 run=true')
      const notes = ops.length ? await graphWrite(ctx, p, ops, key, 'graph') : []
      return await afterWrite(ctx, p, n.id, notes, bool(a.run), key)
    }),
  },
  {
    name: 'delete_node', title: '删卡', scope: 'popxtv:project:write', annotations: { ...W, destructiveHint: true },
    inputSchema: schema({ node: S.str('卡的 id 或全等的显示名'), ...KEY_ARG, ...PROJECT_ARGS, group: S.nstr('限定在这个分组里找'), ...REVISION_ARG }, ['node', 'idempotencyKey']),
    run: (a, ctx) => idempotent(ctx, 'delete_node', a, async (key) => {
      const p = await loadProject(a, ctx)
      assertRevision(p, a.expectedRevision)
      const n = findNode(p, str(a.node), optStr(a.group))
      if (n.type === 'group') fail('这件工具不删分组（分组里的卡会被留下、框没了）。要拆组或删组，请用户在画布上操作')
      const edges = p.d.graph.edges.filter((e) => e.sourceId === n.id || e.targetId === n.id).length
      await graphWrite(ctx, p, [{ op: 'removeNode', id: n.id }], key, 'graph')
      const q = await loadFilm(p.filmId, p.canvasId, ctx)
      return { deleted: { id: n.id, name: n.name, type: n.type }, removedEdges: edges, revision: q.revision, note: '下游卡原来从它拿的输入已经没了，要的话重新连' }
    }),
  },
  {
    name: 'manage_group', title: '管分组', scope: 'popxtv:project:read', annotations: W,
    inputSchema: schema({
      action: S.enum(['list', 'read', 'create', 'bind', 'run'], 'list / read 只读；create 建组并收进卡（同名就并进去，组内自动排好）；bind 把卡收进已有的组；run 按连线顺序把组里的卡跑一遍（花钱）'),
      ...PROJECT_ARGS,
      name: S.str('分组名（read / bind / run 时是要找的那个组，也可以给 id）'),
      nodes: S.arr({ type: 'string' }, '要收进组的卡（id 或全等的名字）'),
      parentGroup: S.str('新组放在哪个组里面（嵌套）'),
      idempotencyKey: S.nstr('写入（create / bind / run）必带', { pattern: KEY_RE.source }),
      ...REVISION_ARG,
    }, ['action']),
    async run(a, ctx) {
      const action = String(a.action)
      if (action === 'list' || action === 'read') {
        const p = await loadProject(a, ctx)
        const gs = action === 'read' ? [findGroup(p, str(a.name) || fail('read 要带 name'))] : groupsOf(p)
        return {
          projectId: p.filmId, revision: p.revision,
          groups: gs.map((g) => {
            const members = order(p, p.d.graph.nodes.filter((n) => n.parentId === g.id))
            return { id: g.id, name: g.name, parent: g.parentId, size: members.length, executionOrder: members.map((n) => n.id),
              ...(action === 'read' ? { members: members.map((n) => briefView(p, n)) } : {}) }
          }),
        }
      }
      needScope(ctx, 'popxtv:project:write', '改分组')
      return idempotent(ctx, 'manage_group', a, async (key, prior) => {
        if (prior) return await resumeGroup(ctx, prior)
        const p = await loadProject(a, ctx)
        assertRevision(p, a.expectedRevision)
        if (action === 'create' || action === 'bind') {
          const members = refs(a.nodes).map((r) => findNode(p, r))
          if (!members.length) fail('nodes 至少给一张卡')
          if (members.some((n) => n.type === 'group')) fail('这里只收普通的卡，组套组用 parentGroup')
          /*
           * 2026-10-31 起走 POST /api/films/:id/groups（和画布 Agent、CLI 同一段 domain/group-cards.ts）。
           * 原来这里自己拼 addNode + 改 parentId：同名不并、成员不排、框跟着散在各处的成员撑开 ——
           * 这件工具本该「using shared domain rules」，原来只有参数表、没有这一层。
           * create 同名就并进去（三个入口同一个口径）；bind 认的是 findGroup 找到的那一个（重名时按 id）。
           */
          const body = action === 'create'
            ? { name: str(a.name) || fail('create 要带 name'), id: uuidFor(ctx, key, 'group'),
                ...(str(a.parentGroup) ? { parentGroupId: findGroup(p, str(a.parentGroup)).id } : {}) }
            : { groupId: findGroup(p, str(a.name) || fail('bind 要带 name')).id }
          const r = ok(await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/groups',
            { ...body, nodes: members.map((n) => n.id) }, { idempotencyKey: routeKey(ctx, key, 'group') }))
          const q = await loadFilm(p.filmId, p.canvasId, ctx)
          const c = r.check as { inside: number; total: number; overlaps: number; outside: string[] }
          return {
            group: { ...r.group, layout: r.layout },
            frame: { inside: c.inside + '/' + c.total, overlaps: c.overlaps, ...(c.outside.length ? { outside: c.outside } : {}) },
            ...(r.hint ? { hint: r.hint } : {}),
            revision: q.revision,
          }
        }
        if (action === 'run') {
          needScope(ctx, 'popxtv:task:write', '整组生成')
          const g = findGroup(p, str(a.name) || fail('run 要带 name'))
          const members = order(p, p.d.graph.nodes.filter((n) => n.parentId === g.id))
          const r = await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/run?canvas=' + encodeURIComponent(p.canvasId), { only: [g.id] }, { idempotencyKey: routeKey(ctx, key, 'run') })
          if (r.status === 402) fail(String(r.body?.error ?? '点数不够或到了每日花费上限'), { need: r.body?.need ?? null })
          ok(r)
          const t = mcpTasks.create({ grantId: ctx.grant.id, sub: ctx.grant.sub, kind: 'group-run', filmId: p.filmId, nodeId: g.id, data: { canvasId: p.canvasId, nodeIds: members.map((n) => n.id) } })
          mcpReceipts.set(ctx.grant.id, key, 'submitted', { taskId: t.id })
          return { submitted: true, group: { id: g.id, name: g.name }, task: await taskView(ctx, t), note: '已经提交。用 task_status 带 task_id 查每张卡的进度' }
        }
        return fail('action 只有 list / read / create / bind / run')
      })
    },
  },
  {
    name: 'generate_video', title: '生成视频', scope: 'popxtv:project:write', annotations: W, long: true,
    inputSchema: schema({
      name: S.str('视频卡的显示名', { minLength: 1 }),
      prompt: S.str('视频提示词', { minLength: 1 }),
      model: S.str('视频模型：search_models / get_model 里的 id 或全等的名字', { minLength: 1 }),
      mode: S.enum(VIDEO_MODES, 'auto = 按实际连上的参考素材和模型能力自己选；其余照名字（文生、单图首帧、首尾帧、参考图、视频编辑、混合参考）'),
      run: { type: 'boolean', description: 'false 只建卡、算一下大概多少点，不花钱；true 建好就下单并等结果（按实际扣点）' },
      ...KEY_ARG, ...PROJECT_ARGS,
      params: S.obj('模型特有参数（时长、清晰度、画幅、声音等）。model / modeType / prompt 由本工具管，不要放这里'),
      group: S.str('放进哪个分组'),
      referenceImageNodes: S.arr({ type: 'string', minLength: 1 }, '参考图：图片卡（或传上来的图）的 id 或全等名字，按顺序'),
      referenceVideoNodes: S.arr({ type: 'string', minLength: 1 }, '参考视频：视频卡 / 成片卡的 id 或全等名字'),
      referenceAudioNodes: S.arr({ type: 'string', minLength: 1 }, '参考音频：音频卡的 id 或全等名字'),
      x: S.num('横坐标；不给就自动找空位'), y: S.num('纵坐标'),
      ...REVISION_ARG,
    }, ['name', 'prompt', 'model', 'mode', 'run', 'idempotencyKey']),
    run: (a, ctx) => idempotent(ctx, 'generate_video', a, async (key, prior) => {
      if (prior) return await resumeRun(ctx, prior)
      const p = await loadProject(a, ctx)
      assertRevision(p, a.expectedRevision)
      const model = await videoModel(ctx, str(a.model))
      const mode = String(a.mode)
      if (!(VIDEO_MODES as readonly string[]).includes(mode)) fail('mode 只能是 ' + VIDEO_MODES.join(' / '))
      const pick = (list: string[], want: 'image' | 'video' | 'audio') => list.map((r) => {
        const n = findNode(p, r)
        if (!typeOk(n, want)) fail('「' + n.name + '」是 ' + n.type + ' 卡，不能当参考' + ({ image: '图', video: '视频', audio: '音频' })[want])
        return n
      })
      const imgs = pick(refs(a.referenceImageNodes), 'image'), vids = pick(refs(a.referenceVideoNodes), 'video'), auds = pick(refs(a.referenceAudioNodes), 'audio')
      const over = (n: number, cap: number | null | undefined, what: string) => { if (cap != null && n > cap) fail(model.label + ' 最多收 ' + cap + ' 个参考' + what + '，给了 ' + n + ' 个') }
      over(imgs.length, model.maxReferenceImages, '图'); over(vids.length, model.maxReferenceVideos, '视频'); over(auds.length, model.maxReferenceAudios, '音频')
      const id = uuidFor(ctx, key, 'node')
      const params: Record<string, unknown> = { ...cleanParams(a.params, ['model', 'modeType', 'prompt']), model: model.id, prompt: str(a.prompt) }
      if (mode !== 'auto') params.modeType = mode
      const node: Record<string, unknown> = { id, type: 'video', name: str(a.name), params }
      if (typeof a.x === 'number' && typeof a.y === 'number') { node.x = a.x; node.y = a.y }
      if (typeof a.group === 'string' && a.group.trim()) node.parentId = findGroup(p, a.group).id
      const ops: Op[] = [{ op: 'addNode', node }, ...[...imgs, ...vids, ...auds].map((s) => ({ op: 'addEdge', edge: { sourceId: s.id, targetId: id } }))]
      const notes = await graphWrite(ctx, p, ops, key, 'graph')
      return await afterWrite(ctx, p, id, notes, a.run === true, key)
    }),
  },
  {
    /*
     * 一次做一个 3D 资产（10-27 下午，照 Tripo 官方 CLI 的 tripo make）：回调 POST /api/model3d/make 搭「图 → 3D 生成卡」，
     * run=true 时服务端按场景跑整条流水线，这里轮询 GET /api/model3d/pipeline 等到末端那几张都有结果，回交付物 + 验收图。
     * 画布 Agent 的 make_3d_asset、CLI 的 pop make3d 是同一件事（搭卡同一套规则，跑起来同一个 runNode）。
     * node（10-27 晚）：指着画布上一张空 3D 卡就在它上面做、不另建；这边按 MCP 的习惯叫 node、收 id 或全等的名字，
     * 画布 Agent / HTTP 叫 nodeId（只收 id），CLI 是 --node（id、前缀或名字）—— 各入口指卡的老写法，不硬统一
     */
    name: 'make_3d_asset', title: '做一个 3D 资产', scope: 'popxtv:project:write', annotations: W, long: true,
    inputSchema: schema({
      ...KEY_ARG, ...PROJECT_ARGS,
      node: S.nstr('画布上已有的一张空 3D 卡（还没出模型的生成卡）：id 或全等的名字。用户指着它、或者说「用这张卡」时给，就在这张上做 —— 参数写进去、已经连着的图照用、images 里没连的补上线，不另建卡；'
        + '不给 = 新建一张。已经有模型的卡、后处理卡不收（要换场景重做就不给，在旁边另做）'),
      name: S.nstr('资产名（卡名用它：「木椅」→ 生成卡「木椅」、后面的卡「木椅·绑骨」）；不给叫「3D」（给了 node 就沿用那张卡的名字）'),
      purpose: S.nstr('场景：' + MODEL3D_PURPOSES.filter((p) => p.id).map((p) => p.id + ' ' + p.label).join('、') + '；不给 = 默认（' + MODEL3D_PURPOSES[0]!.hint + '）',
        { enum: MODEL3D_PURPOSES.map((p) => p.id).filter(Boolean) }),
      exportTo: S.nstr('交付到哪：' + MODEL3D_EXPORTS.map((e) => e.id + ' ' + e.label).join('、') + '；不给 = 按场景',
        { enum: MODEL3D_EXPORTS.map((e) => e.id) }),
      animations: S.narr({ type: 'string', enum: [...MODEL3D_ANIMATIONS.map((x) => x.id), 'none'] },
        `角色动画（purpose=anim）套哪几个动作：都在一张动作卡上、一次出一个文件、每个动作一段，最多 ${MODEL3D_MAX_ANIMATIONS} 个，按个数算钱；不给 = 待命 + 走路；["none"] = 只绑骨、不套动作。`
        + '走跑这类移动动作默认原地播放，用户明说要根运动才在 params 里写 inPlace: false'),
      prompt: S.nstr('没有图时的描述（文生 3D，最多 1024 字）；给了图就只看图，这句不送'),
      faceLimits: S.narr({ type: 'integer', minimum: 1 },
        '一次出几个面数（2–4 个，例如 [20000, 7000, 50000]）：每个面数出一个模型、一张生成卡、一单，各自带场景的流水线，扣的是几条的合计；deliverables 里每个面数各有交付。'
        + '用户点名要几个面数才给；只要一个面数写 [n]；不给 = 按场景。超出模型区间的会被夹回去'),
      height: { anyOf: [{ type: 'number', exclusiveMinimum: 0, maximum: 1000 }, { type: 'null' }], default: null,
        description: '资产高度（米）：落地的 GLB 直接缩到这个高度（缩进数据里），交付转格式也按它，整条一个身高。用户说了身高 / 尺寸才填；不给 = 原样，绑过骨的人形按 1.8 米（模型还是 Tripo 归一的 1 米时）' },
      images: S.narr({
        type: 'object', additionalProperties: false,
        properties: {
          file_ref: S.nstr('传上来的图：upload_complete 回的 file_ref'),
          node: S.nstr('或者画布上已有的图片卡：id 或全等的名字'),
          view: S.nstr('这张是哪一面；不给按 正、背、左、右 补', { enum: [...MODEL3D_VIEWS] }),
        },
      }, '1–4 张同一主体的图（每项给 file_ref 或 node）；2–4 张是多视图，要有一张正面。不给 = 文生'),
      params: S.nobj('其余卡参数（model / texture / faceLimit / quad 四边面 / pbr=false 手绘·无光照 / delight 去光处理 / chainOff / inPlace …），一般不用给；场景已经配好了。几个面数用上面的 faceLimits'),
      run: S.bool('true = 搭好就跑完整条流水线并等交付（按实扣点，要「出图出片」权限）；不给或 false = 只搭卡、回计划'),
      attachImages: S.bool('跑完要不要把验收图和贴图预览直接附在结果里（最多 4 张）。false = 只回读数和下载链接、不附图（自己下载模型验收的时候用）；'
        + '之后要看哪张，对那张卡调 show_generation_result', true),
      ...REVISION_ARG,
    }, ['idempotencyKey']),
    async run(a, ctx) {
      // 附不附图只管怎么回、不管下什么单：不算进幂等键的参数指纹，续等时换了它照样接着等同一条
      const { attachImages: _attach, ...order } = a
      const out = await idempotent(ctx, 'make_3d_asset', order, async (key, prior) => {
        if (prior) {
          const s = prior.result as MakeReceipt
          const status = await waitPipeline(ctx, s)
          return { ...s, status, _open: !TERMINAL.includes(status) }
        }
        needScope(ctx, 'popxtv:task:write', '做 3D 资产（这条路连搭卡一起，不跑也一样）')
        const p = await loadProject(a, ctx)
        assertRevision(p, a.expectedRevision)
        const run = bool(a.run)
        const images = (Array.isArray(a.images) ? a.images : []).map((raw, i) => {
          const it = isObj(raw) ? raw : {}
          const view = optStr(it.view)
          const file = optStr(it.file_ref)
          if (file) return { path: file.replace(/^\/?media\//, ''), ...(view ? { view } : {}) }
          const ref = optStr(it.node) ?? fail('images 第 ' + (i + 1) + ' 项要给 file_ref 或 node')
          const n = findNode(p, ref!)
          if (n.type === 'model3d' || !typeOk(n, 'image')) fail('「' + n.name + '」是 ' + n.type + ' 卡，当不了生成 3D 的输入图（只收图片卡和传上来的图）')
          return { nodeId: n.id, ...(view ? { view } : {}) }
        })
        if (images.length > 4) fail('最多 4 张图（正 / 背 / 左 / 右），给了 ' + images.length + ' 张')
        /* 指定的那张空 3D 卡：按 id 或全等的名字找；是不是空的生成卡由路由（model3d-make.ts 的 targetOf）判，这里只先拦类型不对的 */
        const target = optStr(a.node) ? findNode(p, optStr(a.node)!) : null
        if (target && target.type !== 'model3d') fail('「' + target.name + '」不是 3D 卡（是 ' + target.type + '）；要拿它当输入图放进 images')
        // 卡上已经连着图或写着描述的，路由会照用；没指定卡时这两样总得给一样
        if (!target && !images.length && !optStr(a.prompt)) fail('写一句描述（prompt），或者给 1–4 张图（images）')
        // 路由是先算计划再搭卡的：下不了的单在这儿先拦一道，回话更快
        if (images.length >= 2 && images.every((x) => x.view) && !images.some((x) => x.view === 'front')) fail('多视图要有一张标成 front（Tripo 规定正面必填）')
        const body = {
          film: p.filmId, canvasId: p.canvasId, run,
          ...(target ? { nodeId: target.id } : {}),
          ...(optStr(a.name) ? { name: optStr(a.name) } : {}),
          ...(optStr(a.purpose) ? { purpose: optStr(a.purpose) } : {}),
          ...(optStr(a.exportTo) ? { exportTo: optStr(a.exportTo) } : {}),
          ...(Array.isArray(a.animations) && a.animations.length ? { animations: a.animations.filter((x) => typeof x === 'string') } : {}),
          ...(Array.isArray(a.faceLimits) && a.faceLimits.length ? { faceLimits: a.faceLimits.filter((x) => typeof x === 'number') } : {}),
          ...(optStr(a.prompt) ? { prompt: optStr(a.prompt) } : {}),
          ...(images.length ? { images } : {}),
          // path / op 这条路自己管（生成卡），写了也不收 —— 跟路由那一段同一个口径；height 是交付高度，落在生成卡上
          ...(isObj(a.params) || typeof a.height === 'number' ? { params: {
            ...Object.fromEntries(Object.entries(cleanParams(isObj(a.params) ? a.params : null)).filter(([k]) => k !== 'path' && k !== 'op')),
            ...(typeof a.height === 'number' && a.height > 0 ? { height: a.height } : {}),
          } } : {}),
        }
        const r = await ctx.call('POST', '/api/model3d/make', body, { idempotencyKey: routeKey(ctx, key, 'make') })
        const b = r.body && typeof r.body === 'object' ? r.body as Record<string, any> : {}
        const base: MakeReceipt = {
          projectId: p.filmId, canvasId: p.canvasId, node: typeof b.node === 'string' ? b.node : '', run, plan: b.plan ?? null, submittedAt: Date.now(),
          ...(b.reused === true ? { reused: true } : {}),
        }
        /* 卡已经搭好、但这一单没下（钱不够 / 卡上的参数下不了单）：不能当成「什么都没做」放掉幂等键，否则重发会再搭一套 */
        if (b.built === true && base.node) return { ...base, run: false, error: String(b.error ?? 'HTTP ' + r.status), ...(r.status === 402 ? { needTopUp: true, need: b.need ?? null } : {}) }
        if (r.status === 402) fail(String(b.error ?? '点数不够或到了每日花费上限'), { need: b.need ?? null, needTopUp: true })
        ok(r)
        if (!run) {
          // 计划多问一句 /api/model3d/plan：输入图提醒（checks）、场景要点、生成那一步和流水线分开的点数
          const pl = await ctx.call('POST', '/api/model3d/plan', { film: p.filmId, nodeId: base.node }).then((x) => x.body).catch(() => null)
          return { ...base, plan: pl && typeof pl === 'object' ? pl : base.plan }
        }
        mcpReceipts.set(ctx.grant.id, key, 'submitted', base)
        const status = await waitPipeline(ctx, base)
        return { ...base, status, _open: !TERMINAL.includes(status) }
      })
      return await makeView(ctx, out as MakeReceipt & { status?: TaskStatus; error?: string; needTopUp?: boolean; need?: unknown; replayed?: boolean }, a.attachImages !== false)
    },
  },
  {
    /*
     * 从链接导入素材（10-28，原来 MCP 这一路一件都没有）：跟画布上的链接卡、画布 Agent 的 import_from_link、CLI 的 pop media import
     * 同一条后端（domain/link-jobs.ts 的后台任务）——服务端下、服务端建卡，四个门建出来的卡一个样。
     * preview=true 只解析（POST /api/link-import/preview）；否则开一单（POST /api/films/:id/link-jobs）、在这次调用里等它下完。
     */
    name: 'import_from_link', title: '从链接导入素材', scope: 'popxtv:media:write', annotations: W, long: true,
    inputSchema: schema({
      ...KEY_ARG, ...PROJECT_ARGS,
      url: S.str('一条或几条链接：B 站 / 小红书 / 抖音 / YouTube 的页面地址，或图片视频直链。用户发来的 App 分享文案（带表情和中文的一整段话）原样照抄，不要自己剪 —— 剪的时候最容易把小红书的 xsec_token 剪掉；一段话里有几条地址就是几条（最多 20）'),
      preview: S.bool('true = 只解析不下载：回每条链接里有哪几样（index、图 / 视频、名字、selected 是不是默认勾）、B 站可选清晰度、分 P / 合集各集。多图、多 P、合集的先解析，问用户要哪几样、要哪一档，再带 indices / quality 下载', false),
      node: S.nstr('画布上那张链接卡（用户指着它、或说「用这张」时给）：id 或全等的名字；下回来的卡挂在它下游。不给就新建一张'),
      indices: S.narr({ type: 'integer', minimum: 0 }, '只对单条链接：要哪几样（解析回的 index，从 0 起）。不给 = 默认勾的那几样（B 站多 P / 合集只默认勾链接里点到的那一集，其余全勾）'),
      quality: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }], default: null, description: '只对单条 B 站链接：解析回的清晰度 id。不给 = 放得进 2 GB 的最高一档；点名的档没有或超了会明说，不静默降档' },
      trimStart: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }], default: null, description: '截取：只要视频 / 音频里的一段，从第几秒起（重编码、精确到帧；图片不截）。用户只要其中一段时给，省得两小时整条挂在画布上' },
      trimEnd: { anyOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'null' }], default: null, description: '截取到第几秒；不给 = 到结尾' },
      audio: S.bool('true = 视频里的声音另落一张音频卡（BGM / 原声，配乐、对口型、卡点用），从视频卡连过去。不花点'),
      text: S.bool('true = 一张文本卡：标题、作者、原链接、平台文案，视频再加口播转写（本机识别，不花点；没有人声就没有这一节）'),
      breakdown: S.bool('true = 每段视频接一张逐帧拉片卡并跑（分镜 + 动态），复刻爆款用。**这一步花点**（比出图便宜两个数量级），要「出图出片」权限'),
      name: S.nstr('卡名；不给用页面标题，一条链接出几张卡时自动缀序号'),
    }, ['idempotencyKey', 'url']),
    async run(a, ctx) {
      const url = str(a.url) || fail('url 不能为空')
      if (bool(a.preview)) {
        const r = await ctx.call('POST', '/api/link-import/preview', { text: url })
        if (r.status !== 200) fail(String((r.body as { error?: unknown } | null)?.error ?? 'HTTP ' + r.status))
        return { ...(r.body as object), note: '只解析了，没下载。要哪几样（index）、哪一档清晰度（quality），问过用户再用同一条 url、带 indices / quality、换一个新的幂等键调这件工具下载。previewUrl 是缩略图（相对地址，带授权才看得到）' }
      }
      const out = await idempotent(ctx, 'import_from_link', a, async (key, prior) => {
        if (prior) {
          const t = mcpTasks.get((prior.result as { taskId: string }).taskId) ?? fail('上一次提交的任务记录找不到了')
          return { ...(await waitLink(ctx, t!)), resumed: true }
        }
        if (bool(a.breakdown)) needScope(ctx, 'popxtv:task:write', '拉片（花点）')
        const p = await loadProject(a, ctx)
        const target = optStr(a.node) ? findNode(p, optStr(a.node)!) : null
        if (target && target.type !== 'link') fail('「' + target.name + '」不是链接卡（是 ' + target.type + '）；不给 node 会新建一张')
        const trimStart = typeof a.trimStart === 'number' ? a.trimStart : null
        const trimEnd = typeof a.trimEnd === 'number' ? a.trimEnd : null
        const r = await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/link-jobs', {
          canvasId: p.canvasId, origin: 'mcp', requestId: routeKey(ctx, key, 'link'),
          ...(target ? { linkNodeId: target.id } : {}),
          ...(optStr(a.name) ? { name: optStr(a.name) } : {}),
          links: [{
            url, ...(Array.isArray(a.indices) ? { indices: a.indices } : {}), ...(typeof a.quality === 'number' ? { quality: a.quality } : {}),
            ...(trimStart != null || trimEnd != null ? { trim: { start: trimStart ?? 0, end: trimEnd } } : {}),
          }],
          options: { audio: bool(a.audio), text: bool(a.text), breakdown: bool(a.breakdown) },
        })
        if (r.status === 402) fail(String((r.body as { error?: unknown } | null)?.error ?? '点数不够或到了每日花费上限'), { needTopUp: true })
        if (r.status !== 202) fail(String((r.body as { error?: unknown } | null)?.error ?? 'HTTP ' + r.status))
        const job = (r.body as { job: { id: string } }).job
        const t = mcpTasks.create({ grantId: ctx.grant.id, sub: ctx.grant.sub, kind: 'link-import', filmId: p.filmId, nodeId: null, data: { canvasId: p.canvasId, jobId: job.id } })
        mcpReceipts.set(ctx.grant.id, key, 'submitted', { taskId: t.id })
        return await waitLink(ctx, t)
      })
      return out
    },
  },
  {
    name: 'task_status', title: '查任务', scope: 'popxtv:project:read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: schema({ project_id: S.str('项目 id'), task_id: S.str('提交时回的 task_id；也可以直接给卡的 id，看它最近一次运行') }, ['project_id', 'task_id']),
    async run(a, ctx) {
      const tid = str(a.task_id) || fail('task_id 不能为空')
      const t = findTask(ctx, tid)
      if (t) {
        if (t.filmId && t.filmId !== str(a.project_id) && t.kind !== 'upload') fail('这个任务不属于项目 ' + str(a.project_id))
        return await taskView(ctx, t)
      }
      // 不是我们发的任务号：当成卡的 id，回它最近一次运行（只读，不冻结）
      const p = await loadFilm(str(a.project_id) || fail('project_id 不能为空'), null, ctx)
      const n = p.byId.get(tid)
      if (!n) fail('找不到任务 ' + tid + '（task_id 只认这条连接提交时回的号，或者这部片里的卡 id）')
      const pseudo = { id: tid, submittedAt: 0 } as McpTask
      const m = mediaOf(p, n!)
      // 这张卡从没在画布上跑过（上传的、拉片落下来的）：有媒体就是现成的结果，没有就是还没跑
      const view = n!.data?.run ? nodeTaskView(p, ctx, pseudo, n) : { status: m ? 'succeeded' : 'idle', media: m ? mediaView(p, ctx, m) : null }
      return { task_id: tid, kind: 'node', project_id: p.filmId, node: { id: n!.id, name: n!.name, type: n!.type }, ...view, canvasUrl: canvasUrl(ctx.origin, p.filmId, p.canvasId) }
    },
  },
  {
    name: 'task_cancel', title: '取消任务', scope: 'popxtv:task:write', annotations: W,
    inputSchema: schema({ project_id: S.str('项目 id'), task_id: S.str('要取消的 task_id') }, ['project_id', 'task_id']),
    async run(a, ctx) {
      const t = findTask(ctx, str(a.task_id)) ?? fail('找不到任务 ' + str(a.task_id))
      if (t.filmId !== str(a.project_id)) fail('这个任务不属于项目 ' + str(a.project_id))
      const view = await taskView(ctx, t)
      if (TERMINAL.includes(view.status as TaskStatus)) return { cancelled: false, reason: '任务已经结束了', task: view }
      if (t.kind === 'link-import') {
        const r = await ctx.call('POST', '/api/link-jobs/' + encodeURIComponent(t.data?.jobId) + '/cancel', {})
        return { requested: true, cancelled: r.status === 200 && r.body?.job?.status === 'cancelled', note: '已经落下的素材卡留在画布上；正在下的那几样停了，不扣钱（链接导入本来就不花点，拉片那一步已经跑完的照扣）' }
      }
      const ids: string[] = t.kind === 'group-run' ? t.data?.nodeIds ?? [] : [t.nodeId!]
      const results = []
      for (const id of ids) {
        const r = await ctx.call('POST', '/api/films/' + encodeURIComponent(t.filmId!) + '/nodes/' + encodeURIComponent(id) + '/cancel', {})
        results.push({ nodeId: id, ok: r.status === 200 && r.body?.cancelled === true, note: r.body?.note ?? r.body?.error ?? null })
      }
      return {
        requested: true, results,
        note: '只有拉片、智能剪辑这类本地处理能中途停；出图出片的单已经下到上游、钱已经花了，停不下来，只能等它出结果。终态以 task_status 为准',
      }
    },
  },
  {
    name: 'upload_ticket', title: '申请上传', scope: 'popxtv:media:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: schema({
      file_name: S.str('文件名（带扩展名）'),
      file_size: S.int('文件字节数', { minimum: 1, maximum: 2_147_483_648 }),
      sha1_hex: S.nstr('文件的 SHA-1（选填，记在票上备查）'),
      part_size: S.int('每片字节数，默认 5 MiB，最大 16 MiB', { minimum: 1_048_576, maximum: MAX_UPLOAD_CHUNK, default: 5_242_880 }),
    }, ['file_name', 'file_size']),
    async run(a, ctx) {
      const name = str(a.file_name) || fail('file_name 不能为空')
      const size = int(a.file_size, 0, 0, 2_147_483_648)
      if (size < 1) fail('file_size 要是正整数')
      const part = int(a.part_size, 5_242_880, 1_048_576, MAX_UPLOAD_CHUNK)
      const total = Math.ceil(size / part)
      const uploadId = 'mcp-' + randomBytes(12).toString('hex')
      mcpTasks.create({ id: uploadId, grantId: ctx.grant.id, sub: ctx.grant.sub, kind: 'upload', filmId: null, nodeId: null, data: { fileName: name, fileSize: size, partSize: part, totalParts: total, sha1: optStr(a.sha1_hex) } })
      const base = ctx.origin + '/api/uploads/chunk?' + signedUploadQuery(ctx.grant.id, uploadId, total, part)
      return {
        upload_id: uploadId, part_size: part, total_parts: total, expiresInSeconds: UPLOAD_TTL_S,
        method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-filename': name },
        parts: Array.from({ length: total }, (_, i) => ({ index: i, offset: i * part, length: Math.min(part, size - i * part), url: base + '&index=' + i })),
        how: '按 index 从 0 开始一片一片 POST（必须按顺序，不能并发），请求体就是那一段原始字节。最后一片的响应里有 path，拿它调 upload_complete。某片 409 时响应里的 expect 是该从第几片接着发',
      }
    },
  },
  {
    name: 'upload_complete', title: '完成上传', scope: 'popxtv:media:write', annotations: W,
    inputSchema: schema({ path: S.str('最后一片响应里的 path'), upload_id: S.str('upload_ticket 回的 upload_id') }, ['path', 'upload_id']),
    async run(a, ctx) {
      const t = findTask(ctx, str(a.upload_id))
      if (!t || t.kind !== 'upload') fail('找不到这次上传：' + str(a.upload_id))
      if (t!.state === 'done' && t!.result) return { ...t!.result, replayed: true }
      const path = str(a.path).replace(/^\/?media\//, '')
      if (!path.startsWith('uploads/' + ctx.grant.sub + '/')) fail('path 不对：要用最后一片上传成功时响应里回的那个 path')
      const head = await ctx.call('HEAD', '/media/' + path.split('/').map(encodeURIComponent).join('/'))
      if (head.status !== 200) fail('这个文件找不到（' + head.status + '），最后一片可能没传成功')
      const out = { file_ref: path, upload_id: t!.id, fileName: t!.data?.fileName ?? null, note: '后面引用这个文件就用 file_ref：要摆上画布就 create_node（图 / 视频选 image / video，音频选 audio，GLB / FBX 模型选 model3d）只给 params.path = file_ref；改封面填 coverUrl' }
      mcpTasks.finish(t!.id, 'done', out)
      return out
    },
  },
  {
    name: 'show_generation_result', title: '看生成结果', scope: 'popxtv:project:read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: schema({ node: S.str('卡的 id 或全等的显示名'), ...PROJECT_ARGS }, ['node']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      const n = findNode(p, str(a.node))
      const m = mediaOf(p, n)
      if (!m) fail('「' + n.name + '」上还没有结果。还在跑的用 task_status 查')
      const v = mediaView(p, ctx, m!)
      const at = (path: string) => '/media/' + path.split('/').map(encodeURIComponent).join('/')
      const rel = at(m!.path)
      // 3D 卡附的是它的预览图：模型文件本身附过去 AI 也看不了
      const m3 = model3dView(p, ctx, n)
      const m3Preview = (m3?.preview as { resourceId?: string } | undefined)?.resourceId
      const pic = m!.kind === 'image' ? await ctx.fetch(rel + '?w=1024') : m!.kind === 'video' ? await ctx.fetch(rel + '?still=512')
        : m3Preview ? await ctx.fetch(at(m3Preview) + '?w=1024') : null
      const images = pic && pic.status === 200 && pic.type.startsWith('image/') ? [{ data: pic.bytes.toString('base64'), mimeType: pic.type.split(';')[0]! }] : []
      // 3D 卡再附一张验收图（白模四视图）：预览图只有正面，形对不对要转一圈看
      const sheet = await model3dSheet(ctx, p.filmId, n)
      return {
        node: { id: n.id, name: n.name, type: n.type }, media: v, ...(m3 ? { model3d: m3 } : {}), canvasUrl: canvasUrl(ctx.origin, p.filmId, p.canvasId),
        shown: images.length || sheet ? [
          images.length ? (m!.kind === 'video' ? '视频首帧' : m!.kind === 'model3d' ? '第 1 张是 Tripo 的贴图预览' : '图片预览') : '',
          sheet ? (images.length ? '第 2 张是' : '') + sheetNote(n) : '',
        ].filter(Boolean).join('；') : null,
        note: '附图只是预览，看完整的用 media.url 下下来（一小时内有效）。能显示出来不代表画面或声音合格，自己看过再告诉用户',
        _images: sheet ? [...images, sheet] : images,
      }
    },
  },
]

/** 写完卡之后：要跑就提交并等；不跑就回卡和报价（预检） */
async function afterWrite(ctx: ToolCtx, p0: Loaded, nodeId: string, notes: string[], run: boolean, key: string) {
  const p = await loadFilm(p0.filmId, p0.canvasId, ctx)
  const n = p.byId.get(nodeId) ?? fail('写完之后读不到这张卡了，用 read_project 看一下')
  if (!run) {
    const q = await quote(ctx, p, [nodeId])
    /*
     * 3D 卡多问一句「按下运行会送什么」（POST /api/model3d/plan，不下单）：文生 / 图生 / 多视图是按入边判的、
     * 用途只补空格子、超出版本的开关会被关掉 —— 光一个点数看不出这些，跑完才在 notes 里看见就晚了
     */
    const plan = n!.type === 'model3d'
      ? await ctx.call('POST', '/api/model3d/plan', { film: p.filmId, nodeId }).then((r) => r.body).catch(() => null)
      : undefined
    return {
      node: fullView(p, n!, ctx), revision: p.revision, notes, quote: q, ...(plan !== undefined ? { plan } : {}), run: false,
      note: '卡已经建好 / 改好，没有生成。要生成就对这张卡调 update_node 带 run=true（配一个新的幂等键）',
    }
  }
  const t = await submitRun(ctx, p, nodeId, key, 'run')
  mcpReceipts.set(ctx.grant.id, key, 'submitted', { taskId: t.id, nodeId, filmId: p.filmId, notes })
  const result = await waitTask(ctx, t)
  const after = await loadFilm(p.filmId, p.canvasId, ctx)
  return { node: briefView(after, after.byId.get(nodeId) ?? n!), revision: after.revision, notes, task: result, _open: !TERMINAL.includes(result.status as TaskStatus) }
}

/** 同一个键重发、上一次已经下了单：不再下单，接着等那一单 */
async function resumeRun(ctx: ToolCtx, prior: McpReceipt) {
  const r = prior.result as { taskId: string; nodeId: string; notes?: string[] }
  const t = mcpTasks.get(r.taskId) ?? fail('上一次提交的任务记录找不到了：' + r.taskId)
  const result = await waitTask(ctx, t!)
  return { resumed: true, notes: r.notes ?? [], task: result, _open: !TERMINAL.includes(result.status as TaskStatus) }
}
async function resumeGroup(ctx: ToolCtx, prior: McpReceipt) {
  const r = prior.result as { taskId: string }
  const t = mcpTasks.get(r.taskId) ?? fail('上一次提交的任务记录找不到了：' + r.taskId)
  return { resumed: true, task: await taskView(ctx, t!) }
}

/** 组内执行顺序：按组内连线拓扑排，连不上的按坐标（先上后下、先左后右） */
function order(p: Loaded, members: Node[]): Node[] {
  const ids = new Set(members.map((n) => n.id))
  const indeg = new Map(members.map((n) => [n.id, 0]))
  for (const e of p.d.graph.edges) if (ids.has(e.sourceId) && ids.has(e.targetId)) indeg.set(e.targetId, (indeg.get(e.targetId) ?? 0) + 1)
  const byPos = (x: Node, y: Node) => x.y - y.y || x.x - y.x
  const out: Node[] = []
  const ready = members.filter((n) => !indeg.get(n.id)).sort(byPos)
  while (ready.length) {
    const n = ready.shift()!
    out.push(n)
    for (const e of p.d.graph.edges) {
      if (e.sourceId !== n.id || !ids.has(e.targetId)) continue
      const d = (indeg.get(e.targetId) ?? 0) - 1
      indeg.set(e.targetId, d)
      if (d === 0) { ready.push(p.byId.get(e.targetId)!); ready.sort(byPos) }
    }
  }
  for (const n of members) if (!out.includes(n)) out.push(n)
  return out
}

/* ── 3D 资产（make_3d_asset）的等待和回包 ── */

/** reused：用的是画布上已有的那张空 3D 卡（给了 node），没另建 */
type MakeReceipt = { projectId: string; canvasId: string; node: string; run: boolean; plan: unknown; submittedAt: number; reused?: boolean }
type PipeCard = {
  id: string; name: string; op: string; status: string; message: string | null; points: number | null; path: string | null; format: string | null
  faces: number | null; size: number[] | null; height: number | null; rigged: boolean; rigType: string | null; joints?: number; animations: string[]
  /** 每段动作的名字和秒数（一张动作卡几段）；scaledTo：交付前按「高度」缩到的米数，null = Tripo 原样 */
  clips?: { name: string; duration: number }[]; scaledTo?: number | null
  front: string; leaf: boolean
}
type PipeView = { genId: string; scenario: string; exportTo: string; pending: boolean; busy: boolean; failed: boolean; points: number; cards: PipeCard[]; deliverables: PipeCard[] }

async function pipelineOf(ctx: ToolCtx, filmId: string, genId: string): Promise<PipeView | null> {
  const r = await ctx.call('GET', '/api/model3d/pipeline?film=' + encodeURIComponent(filmId) + '&nodeId=' + encodeURIComponent(genId))
  return r.status === 200 && r.body && typeof r.body === 'object' ? r.body as PipeView : null
}

/** 流水线归成任务的几种状态：有卡在跑就是 running；末端那几张都有了结果才算完（一张失败就是 failed）；提交三分钟还没动静是 unknown */
function pipelineStatus(v: PipeView | null, submittedAt: number): TaskStatus {
  if (!v) return 'failed'
  if (v.busy) return 'running'
  const leaves = v.deliverables
  if (!v.pending && leaves.length && leaves.every((c) => c.status === 'done' || c.status === 'failed' || c.status === 'skipped')) {
    return leaves.some((c) => c.status === 'failed') || v.failed ? 'failed' : 'succeeded'
  }
  return Date.now() - submittedAt > 180_000 ? 'unknown' : 'queued'
}

/** 等整条流水线到终态：最多等 ctx.maxWaitMs（同 create_node run=true），到点就交回去 */
async function waitPipeline(ctx: ToolCtx, s: MakeReceipt): Promise<TaskStatus> {
  const deadline = Date.now() + ctx.maxWaitMs
  let last = ''
  for (;;) {
    const v = await pipelineOf(ctx, s.projectId, s.node)
    const status = pipelineStatus(v, s.submittedAt)
    if (TERMINAL.includes(status) || status === 'unknown' || Date.now() > deadline || ctx.signal.aborted) return status
    const tag = (v?.cards ?? []).map((c) => c.name + ' ' + c.status).join('、')
    if (tag !== last) { ctx.progress('3D 流水线：' + tag); last = tag }
    try { await sleep(5000, undefined, { signal: ctx.signal }) } catch { /* 客户端断了，下一轮回去 */ }
  }
}

/**
 * 回包现拼（重放也现拼，签名链接一小时就过期，冻结的那份不能用）：每一步的状态和实扣、末端那几张（交付物）的格式 / 下载链接 / 面数 / 高度 / 朝向 / 骨骼 / 动作（clips：每段名字和秒数），
 * 外加验收图（生成卡的白模四视图，动作卡那张带动作行，改了形的减面 / 拆件 / 补全再各一张）和 Tripo 的贴图预览，放进 _images 让 AI 直接看。
 */
async function makeView(ctx: ToolCtx, r: MakeReceipt & { status?: TaskStatus; error?: string; needTopUp?: boolean; need?: unknown; replayed?: boolean }, attach = true) {
  const p = await loadFilm(r.projectId, r.canvasId, ctx)
  const gen = p.byId.get(r.node)
  const head = {
    projectId: r.projectId, node: gen ? { id: gen.id, name: gen.name } : { id: r.node }, revision: p.revision,
    canvasUrl: canvasUrl(ctx.origin, p.filmId, p.canvasId), ...(r.replayed ? { replayed: true } : {}),
    ...(r.reused ? { reused: true, reusedNote: '用的是画布上已有的那张空 3D 卡，没另建' } : {}),
  }
  if (r.error) {
    return {
      ...head, ok: false, built: true, error: r.error, ...(r.needTopUp ? { needTopUp: true, need: r.need ?? null } : {}),
      note: '卡已经搭在画布上了，这一单没下。' + (r.needTopUp ? '把原话转告用户；充值或调了上限之后，对生成卡 update_node 带 run=true 跑（新的幂等键）' : '照 error 改那张生成卡（update_node），再带 run=true 跑')
        + '，别再调 make_3d_asset —— 那会再搭一套卡',
    }
  }
  if (!r.run) {
    return {
      ...head, run: false, plan: r.plan,
      note: '卡已经搭好，没有生成。plan.points 是按下去整条的合计，chain 是流水线每一步，checks 是输入图提醒（有就先处理）。要跑就对生成卡 update_node 带 run=true（新的幂等键）：跑的就是整条',
    }
  }
  const v = await pipelineOf(ctx, r.projectId, r.node)
  const status = r.status ?? pipelineStatus(v, r.submittedAt)
  const steps = (v?.cards ?? []).map((c) => ({
    id: c.id, name: c.name, op: c.op || 'generate', label: c.op ? MODEL3D_OP_LABEL[c.op as keyof typeof MODEL3D_OP_LABEL] ?? c.op : '生成', status: c.status,
    points: c.points, ...(c.message ? { message: c.message } : {}), ...(c.status === 'failed' && p.d.nodeFails?.[c.id] ? { fail: p.d.nodeFails[c.id] } : {}),
  }))
  const cards = v?.cards ?? []
  const deliverables = (v?.deliverables ?? []).map((c) => {
    const n = p.byId.get(c.id)
    const m = n ? mediaOf(p, n) : null
    const m3 = n ? model3dView(p, ctx, n) : null
    /* FBX / USDZ / STL 读不出读数：转格式不动几何和骨骼，跟上游那张 GLB 走；填了交付高度的高度就是那个数（同 domain/model3d-make.ts 的 model3dDeliverable） */
    const parent = c.op === 'convert' && c.faces == null ? p.d.graph.edges.filter((e) => e.targetId === c.id).map((e) => cards.find((x) => x.id === e.sourceId)).find(Boolean) : undefined
    const read = parent ?? c
    const setH = Number(n?.params?.height)
    const isSet = Number.isFinite(setH) && setH > 0
    // 高度是交付时定过的：卡上填的，或绑过骨的人形默认的 1.8 米（scaledTo）—— 同 model3dDeliverable
    const heightIsSet = isSet || c.scaledTo != null || read.scaledTo != null
    return {
      id: c.id, name: c.name, status: c.status,
      format: (c.format || (c.path ? c.path.split('.').pop() : '') || '').toUpperCase() || null,
      resourceId: c.path, downloadUrl: m ? (mediaView(p, ctx, m) as { downloadUrl?: string }).downloadUrl ?? null : null,
      faces: read.faces, height: isSet ? setH : read.height, ...(heightIsSet ? { heightIsSet: true } : {}),
      size: read.size, front: c.path ? c.front : null,
      rigged: read.rigged, rigType: read.rigType, ...(read.joints ? { joints: read.joints } : {}), animations: read.animations,
      ...(read.clips?.length ? { clips: read.clips } : {}), points: c.points,
      ...(parent ? { readFrom: parent.name } : {}),
      ...(m3?.preview ? { preview: m3.preview } : {}),
    }
  })
  /*
   * 附图：生成卡的验收图和贴图预览；动作卡附它的验收图（下面每段动作一行，看穿模只能看它）；减面 / 拆件 / 补全改了形，各附一张自己的验收图。
   * attachImages=false 不附（10-28 一位用户的 AI 报「关不掉」：它自己下载模型验收，四张图白占上下文）。
   * 只有这个入口有开关：画布 Agent 那份进的是有上限的 readImages、它的验收就靠这几张；CLI 印的是图的路径，不进上下文
   */
  const images: { data: string; mimeType: string }[] = []
  const shown: string[] = []
  if (!attach && gen && (status === 'succeeded' || status === 'failed')) shown.push('没附图（attachImages=false）。要看验收图，对生成卡或动作卡调 show_generation_result')
  if (attach && gen && (status === 'succeeded' || status === 'failed')) {
    const sheet = await model3dSheet(ctx, p.filmId, gen)
    if (sheet) { images.push(sheet); shown.push('第 ' + images.length + ' 张：「' + gen.name + '」的' + sheetNote(gen)) }
    const pv = (model3dView(p, ctx, gen)?.preview as { resourceId?: string } | undefined)?.resourceId
    if (pv) {
      const pic = await ctx.fetch('/media/' + pv.split('/').map(encodeURIComponent).join('/') + '?w=1024').catch(() => null)
      if (pic && pic.status === 200 && pic.type.startsWith('image/')) {
        images.push({ data: pic.bytes.toString('base64'), mimeType: pic.type.split(';')[0]! })
        shown.push('第 ' + images.length + ' 张：Tripo 的贴图预览')
      }
    }
    for (const c of v?.cards ?? []) {
      // 几个面数时长出来的那几张生成卡也各附一张（形会不一样，面数低的那张最容易崩）
      const variant = !c.op && c.id !== gen.id
      if ((!variant && !['animate', 'decimate', 'segment', 'complete'].includes(c.op)) || c.status !== 'done' || images.length >= 4) continue
      const n = p.byId.get(c.id)
      const sh = n ? await model3dSheet(ctx, p.filmId, n) : null
      if (sh && n) { images.push(sh); shown.push('第 ' + images.length + ' 张：「' + c.name + '」的' + sheetNote(n)) }
    }
  }
  return {
    ...head, run: true, status, points: v?.points ?? null, scenario: v?.scenario ?? null, exportTo: v?.exportTo || null,
    steps, deliverables, ...(shown.length ? { shown: shown.join('；') } : {}),
    note: TERMINAL.includes(status)
      ? (status === 'failed'
        ? '有一步失败了：看 steps 里那张的 fail（why / next / retry）。在那张卡上 update_node 带 run=true 原地重跑（它上游没出货会先补跑），别再调 make_3d_asset —— 那会再搭一套卡。'
        : '交付物在 deliverables：downloadUrl 一小时内有效，是给你自己下载的；给用户看给 canvasUrl。')
        + '验收照 /api/agent-skill?name=popxtv/3d-asset 的验收那一节：看附的验收图（形、背面、侧面、比例）和读数（面数、高度 —— Tripo 估的会错 —— 朝向、骨骼、动作），自己看过再告诉用户；'
        + '带动作的看动作卡那张验收图下面的动作行（手臂穿没穿进身体、脚有没有陷地或滑步），没看过就别说没穿模。'
        + 'clips 是一个文件里的几段动作（名字和秒数），不是几个文件。'
        + 'FBX / USDZ / STL 这类的读数是照它上游那张 GLB 报的（readFrom）；height 开了真实尺寸是米（Tripo 估的会错），没开是归一化的，heightIsSet 的是交付时缩放过的高度（填了 height，或绑过骨的人形默认 1.8 米）'
      : '还没跑完（status 是 ' + status + '）。用同样的参数和幂等键再调一次会接着等同一条流水线，不会重新下单；别另下单',
    _images: images,
  }
}
