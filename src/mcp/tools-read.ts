import { fail, int, ok, optStr, PROJECT_ARGS, REVISION_ARG, S, schema, str, type ToolCtx, type ToolDef } from './common.ts'
import { RECOMMEND_PROPERTIES } from '../domain/video-recommend.ts'
import {
  allMedia, assertRevision, briefView, canvasUrl, counts, findGroup, findNode, fullView, groupsOf, kindOfPath, loadFilm, loadProject,
  mediaOf, mediaView, model3dSheet, model3dView, page, projectHead, runOf, sheetNote, type Loaded,
} from './project.ts'
import { model3dCardRules, model3dOpGuide, model3dPriceLines, model3dTables } from '../domain/model3d-guide.ts'

/**
 * P1a 只读那 12 件（2026-10-12）。说明在 text/tools.md。
 * 全部只读，不花钱。
 */

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }

/* ── 项目列表（两件：project_list 是老形状，下划线参数；list_projects 是新形状。两边都留） ── */

async function films(ctx: ToolCtx, name: string, pageNo: number, size: number) {
  const all = ok(await ctx.call('GET', '/api/films')) as any[]
  const list = (Array.isArray(all) ? all : []).filter((f) => !name || String(f.title ?? '').includes(name))
    .sort((x, y) => Number(y.updatedAt ?? y.createdAt ?? 0) - Number(x.updatedAt ?? x.createdAt ?? 0))
  const items = list.slice((pageNo - 1) * size, pageNo * size).map((f) => ({
    id: f.id, title: f.title, updatedAt: f.updatedAt ?? null, createdAt: f.createdAt ?? null,
    shots: f.shots ?? null, cover: f.cover ?? null, canvasUrl: canvasUrl(ctx.origin, String(f.id)),
  }))
  return { total: list.length, page: pageNo, pageSize: size, hasMore: pageNo * size < list.length, items }
}

/* ── 模型 ── */

type ModelRow = { id: string; label?: string; nickname?: string; description?: string } & Record<string, unknown>
const NODE_TYPES = ['text', 'image', 'video', 'audio', 'model3d', 'script', 'storyboard'] as const
async function catalog(ctx: ToolCtx) {
  const m = ok(await ctx.call('GET', '/api/models')) as Record<string, any>
  let assistants: ModelRow[] = []
  const specs = await ctx.call('GET', '/api/node-specs')
  if (specs.status === 200) assistants = (specs.body?.scriptModels ?? []).map((a: any) => ({ id: a.key, label: a.label, description: a.description, tag: a.tag }))
  /* 3D（Tripo）那几条在 /api/models 的 model3d 里；没配 Tripo 密钥时它是 null，这一类就是空的 */
  const m3 = m.model3d as { models?: ModelRow[]; defaultModel?: string } | null | undefined
  return {
    note: m.note as string | undefined,
    model3dOff: m3 == null,
    rows: [
      ...(m.image ?? []).map((x: ModelRow) => ({ nodeType: 'image', ...x })),
      ...(m.video ?? []).map((x: ModelRow) => ({ nodeType: 'video', ...x })),
      ...(m.audio ?? []).map((x: ModelRow) => ({ nodeType: 'audio', ...x })),
      ...(m3?.models ?? []).map((x: ModelRow) => ({ nodeType: 'model3d', ...x, isDefault: x.id === m3?.defaultModel })),
      ...assistants.map((x) => ({ nodeType: 'text', ...x })),
    ] as (ModelRow & { nodeType: string })[],
  }
}
/** 没配 Tripo 时 3D 那一类为什么是空的 —— 不说的话 AI 只会以为是关键字没搜对 */
const MODEL3D_OFF = '这套部署没接 Tripo（服务端缺密钥），3D 卡建得出、跑不了；用户要 3D 就照实告诉他'
/**
 * 一个 3D 版本的「每次几点 / 哪些开关只有哪个版本有」。价、规矩跟画布 Agent、CLI 念同一份（domain/model3d-guide.ts），
 * 开关和面数区间是 /api/models 回的那几格，原样转述。
 */
const model3dBrief = (x: ModelRow & { nodeType: string }) => {
  const sw = [['geometryDetailed', '精细几何'], ['quad', '四边面'], ['smartLowPoly', '智能低模'], ['parts', '分部件']] as const
  return {
    family: x.family ?? null, preview: x.preview ?? false,
    faces: { min: x.faceMin ?? null, max: x.faceMax ?? null, maxDetailed: x.faceMaxDetailed ?? null, quadMax: x.quadMax ?? null },
    switches: sw.filter(([k]) => x[k] === true).map(([, label]) => label),
    switchesMissing: sw.filter(([k]) => x[k] !== true).map(([, label]) => label),
    pointsPerRun: model3dOpGuide()[0]!.points,
  }
}
/** get_model 读 3D 版本时附上的整张卡说明：规矩、每样后处理、用途、动作、导出、价目 */
const model3dCard = () => ({
  rules: model3dCardRules(),
  howTo: '要一个能用的资产：先读 /api/agent-skill?name=popxtv/3d-asset，一次做一个用 make_3d_asset（场景、交付、图或描述、动作；run=true 等到整条跑完、回交付物和验收图；'
    + '用户指着画布上一张空的 3D 卡，就把它给 node，在那张上做，别另建）。'
    + '只建一张卡：create_node nodeType=model3d，prompt 写描述或 left 连 1–4 张图，purpose / exportTo 写进 params；'
    + '后处理：再 create_node 一张 model3d，left 填源 3D 卡、params.op 写那一样。不带 run 时回包的 plan 是「按下运行会送什么、几点（含流水线）、哪些参数会被改」（不花钱）。'
    + 'read_node / inspect_media / show_generation_result 读 3D 卡会附验收图（白模四视图；带动作的下面每段动作一行）',
  ops: model3dOpGuide(),
  ...model3dTables(),
  pricing: model3dPriceLines(),
})
/* 推荐视频模型的入参：说明文字同 CLI 那份（RECOMMEND_ARG_DOCS） */
const RECOMMEND_PROPS = RECOMMEND_PROPERTIES

/** 回环调 HTTP 那条（同一份行为：后台停用的不在、非认证用户的仅认证模型排除） */
const recommendCall = async (a: Record<string, unknown>, ctx: ToolCtx) => {
  const body = Object.fromEntries(Object.keys(RECOMMEND_PROPERTIES)
    .filter((k) => a[k] !== undefined && a[k] !== null).map((k) => [k, a[k]]))
  return ok(await ctx.call('POST', '/api/models/recommend-video', body))
}

/** 搜索结果的一行：挑模型够用的那几格，参数全文让它用 get_model 拿 */
const modelBrief = (x: ModelRow & { nodeType: string }) => ({
  id: x.id, nodeType: x.nodeType, label: x.label ?? null, nickname: x.nickname || null, description: x.description || null,
  isDefault: x.isDefault ?? false, locked: x.locked ?? false,
  ...(x.nodeType === 'video' ? { generationCapabilities:x.generationCapabilities??null,generationCapabilitiesStatus:x.generationCapabilitiesStatus??null,selectable:x.selectable,available:x.available,availability:x.availability, modes: x.modes, durations: x.durations, resolutions: x.resolutions, billingType: x.billingType, pointsPerSecond: x.pointsPerSecond, pointsPerVideo: x.pointsPerVideo } : {}),
  ...(x.nodeType === 'image' ? { pointsPerRun: x.pointsPerRun, qualities: x.qualities, aspectRatios: x.aspectRatios } : {}),
  ...(x.nodeType === 'audio' ? { modes: x.modes, pointsPerRun: x.pointsPerRun, pointsRange: x.pointsRange,
    // 按字计费的单价和计法（每万字多少点、汉字算 2 个字，domain/models.ts 的 audioPoints）；一口价的没有这两格
    ...(x.pointsPer10kChars != null ? { pointsPer10kChars: x.pointsPer10kChars, pricing: x.pricing } : {}) } : {}),
  ...(x.nodeType === 'model3d' ? model3dBrief(x) : {}),
})
/** get_model / schema 的回包：3D 版本另附整张卡的说明（3D 卡的参数不在模型行里，在卡上） */
const modelOut = (model: ModelRow & { nodeType: string }, note: string | undefined) =>
  ({ model, ...(model.nodeType === 'model3d' ? { model3d: { ...model3dBrief(model), card: model3dCard() } } : {}), note })

/** 名字解析：id / 网关原名 / 昵称，trim 后全等；命中多条就拒，不猜 */
function resolveModel(rows: (ModelRow & { nodeType: string })[], want: string) {
  const w = want.trim()
  const hits = rows.filter((x) => x.id === w || (x.label ?? '').trim() === w || (x.nickname ?? '').trim() === w)
  const uniq = [...new Map(hits.map((h) => [h.nodeType + ':' + h.id, h])).values()]
  if (!uniq.length) fail('没有叫「' + w + '」的模型（要全等，id、原名、昵称都行）。先用 search_models 搜')
  if (uniq.length > 1) fail('「' + w + '」对得上 ' + uniq.length + ' 个模型，用 id 指定', { candidates: uniq.map(modelBrief) })
  return uniq[0]!
}

/* ── 快照的各段 ── */

const SECTIONS = ['manifest', 'graph', 'scripts', 'assets', 'shots', 'media', 'timelines', 'relations', 'issues', 'all'] as const
type Section = (typeof SECTIONS)[number]

function sectionRows(p: Loaded, ctx: ToolCtx, s: Exclude<Section, 'manifest' | 'all'>): unknown[] {
  const nodes = p.d.graph.nodes
  switch (s) {
    case 'graph': return nodes.map((n) => ({ ...briefView(p, n), params: n.params ?? {} }))
    case 'scripts': return nodes.filter((n) => n.type === 'script' || n.type === 'screenplay' || n.type === 'storyboard').map((n) => fullView(p, n, ctx))
    case 'assets': return (p.d.assets ?? []).map((a) => ({
      id: a.id, name: a.name, kind: a.kind ?? a.type ?? null, description: a.description ?? '',
      refImages: (a.refImages ?? []).map((path: string) => mediaView(p, ctx, { path, kind: kindOfPath(path), source: 'asset', artifactId: null })),
    }))
    case 'shots': return (p.d.shots ?? []).map((sh) => ({
      id: sh.id, shotNumber: sh.shotNumber, durationSeconds: sh.durationSeconds, description: sh.description ?? sh.action ?? '',
      imagePrompt: sh.prompts?.imagePrompt ?? sh.imagePrompt ?? null, motionPrompt: sh.prompts?.motionPrompt ?? sh.motionPrompt ?? null,
      image: sh.image?.path ? mediaView(p, ctx, { path: sh.image.path, kind: 'image', source: 'shot', artifactId: sh.image.id }) : null,
      video: (sh.final ?? sh.draft)?.path ? mediaView(p, ctx, { path: (sh.final ?? sh.draft).path, kind: 'video', source: 'shot', artifactId: (sh.final ?? sh.draft).id }) : null,
    }))
    case 'media': return allMedia(p).map((m) => ({ ...mediaView(p, ctx, m), nodeId: m.nodeId, nodeName: m.nodeName }))
    case 'timelines': return nodes.filter((n) => n.type === 'video-clip').map((n) => ({
      id: n.id, name: n.name, timeline: n.data?.clipTimelineData ?? null, timelineRevision: n.data?.smartCutRevision ?? 0,
      upstream: p.d.graph.edges.filter((e) => e.targetId === n.id).map((e) => e.sourceId),
      output: typeof n.data?.output === 'string' && n.data.output ? mediaView(p, ctx, { path: n.data.output, kind: 'video', source: 'export', artifactId: null }) : null,
    }))
    case 'relations': return p.d.graph.edges.map((e) => ({ id: e.id, from: e.sourceId, sourceHandle: e.sourceHandle, to: e.targetId, targetHandle: e.targetHandle }))
    case 'issues': {
      const out: unknown[] = []
      for (const n of nodes) {
        const r = runOf(n, p)
        if (r.status === 'failed') out.push({ kind: 'failed', nodeId: n.id, nodeName: n.name, message: (r as any).message ?? null })
        else if (r.status === 'running') out.push({ kind: 'running', nodeId: n.id, nodeName: n.name, since: (r as any).at ?? null })
      }
      for (const e of p.d.graph.edges) {
        if (!p.byId.has(e.sourceId) || !p.byId.has(e.targetId)) out.push({ kind: 'dangling-edge', edgeId: e.id, from: e.sourceId, to: e.targetId })
      }
      return out
    }
  }
}

function manifest(p: Loaded, ctx: ToolCtx) {
  const c = counts(p)
  return {
    ...projectHead(p, ctx), counts: c,
    sections: Object.fromEntries((['graph', 'scripts', 'assets', 'shots', 'media', 'timelines', 'relations', 'issues'] as const).map((s) => [s, sectionRows(p, ctx, s).length])),
    running: p.d.running ?? false, pendingTasks: p.d.pending ?? 0, spend: p.d.spend ?? null,
  }
}

/* ── 工具表 ── */

export const READ_TOOLS: ToolDef[] = [
  {
    name: 'list_projects', title: '列出项目', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ page: S.int('第几页，从 1 起', { minimum: 1, default: 1 }), pageSize: S.int('每页几部，默认 20', { minimum: 1, maximum: 100, default: 20 }), name: S.nstr('按名字筛（包含即可）') }),
    run: (a, ctx) => films(ctx, str(a.name), int(a.page, 1, 1, 10_000), int(a.pageSize, 20, 1, 100)),
  },
  {
    name: 'project_list', title: '列出项目（老形状）', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ page: S.int('第几页，从 1 起', { minimum: 1, default: 1 }), page_size: S.int('每页几部，默认 20', { minimum: 1, maximum: 100, default: 20 }), name: S.nstr('按名字筛（包含即可）') }),
    run: (a, ctx) => films(ctx, str(a.name), int(a.page, 1, 1, 10_000), int(a.page_size, 20, 1, 100)),
  },
  {
    name: 'project_info', title: '项目详情', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ project_id: S.str('项目 id') }, ['project_id']),
    async run(a, ctx) {
      const p = await loadFilm(str(a.project_id) || fail('project_id 不能为空'), null, ctx)
      return { ...projectHead(p, ctx), counts: counts(p) }
    },
  },
  {
    name: 'target_project', title: '选定项目', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({
      projectId: S.str('项目 id'),
      focusNodeId: S.nstr('要聚焦的卡 id；它在别的画布上时，选定的就是那张画布'),
    }, ['projectId']),
    async run(a, ctx) {
      const id = str(a.projectId) || fail('projectId 不能为空')
      const focus = optStr(a.focusNodeId)
      let p = await loadFilm(id, null, ctx)
      if (focus && !p.byId.has(focus)) {
        let found = false
        for (const c of p.d.canvases.filter((c) => c.id !== p.canvasId)) {
          const q = await loadFilm(id, c.id, ctx)
          if (q.byId.has(focus)) { p = q; found = true; break }
        }
        if (!found) fail('这部片的画布上都找不到卡 ' + focus)
      }
      const fn = focus ? p.byId.get(focus)! : null
      return {
        ...projectHead(p, ctx), counts: counts(p),
        focus: fn ? { id: fn.id, name: fn.name, type: fn.type } : null,
        note: '后面的调用带 projectContext（或 projectId）。这只对这一次对话有效，不影响别的对话；画布链接给用户看，不代表他已经确认',
      }
    },
  },
  {
    name: 'read_project_context', title: '核对选定的项目', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ ...PROJECT_ARGS }),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      return { ...projectHead(p, ctx), counts: counts(p) }
    },
  },
  {
    name: 'read_project', title: '读项目', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({
      ...PROJECT_ARGS,
      view: S.enum(['summary', 'nodes', 'groups'], 'summary = 概况；nodes = 每张卡一行；groups = 分组和成员', 'summary'),
      group: S.nstr('只看这个分组（id 或名字）'),
    }),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      const g = optStr(a.group) ? findGroup(p, optStr(a.group)!) : null
      const nodes = p.d.graph.nodes.filter((n) => !g || n.parentId === g.id || n.id === g.id)
      const view = a.view === 'nodes' || a.view === 'groups' ? a.view : 'summary'
      const head = { projectId: p.filmId, revision: p.revision, projectContext: p.projectContext, ...(g ? { group: { id: g.id, name: g.name } } : {}) }
      if (view === 'nodes') return { ...head, total: nodes.length, nodes: nodes.map((n) => briefView(p, n)) }
      const groups = groupsOf(p).filter((x) => !g || x.id === g.id).map((x) => {
        const members = p.d.graph.nodes.filter((n) => n.parentId === x.id)
        return { id: x.id, name: x.name, parent: x.parentId, size: members.length, ...(view === 'groups' ? { members: members.map((n) => ({ id: n.id, name: n.name, type: n.type, status: runOf(n, p).status })) } : {}) }
      })
      if (view === 'groups') return { ...head, total: groups.length, groups }
      const media = nodes.map((n) => mediaOf(p, n)).filter(Boolean).length
      return {
        ...projectHead(p, ctx), ...(g ? { group: { id: g.id, name: g.name } } : {}),
        counts: g ? { nodes: nodes.length } : counts(p), groups, nodesWithMedia: media,
        running: p.d.running ?? false, pendingTasks: p.d.pending ?? 0,
      }
    },
  },
  {
    name: 'read_node', title: '读一张卡', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ node: S.str('卡的 id，或者全等的显示名'), ...PROJECT_ARGS, group: S.nstr('限定在这个分组里找（id 或名字）') }, ['node']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      const n = findNode(p, str(a.node), optStr(a.group))
      // 3D 卡把验收图（白模四视图）附上：模型文件 AI 看不了，读卡就是为了验收
      const sheet = await model3dSheet(ctx, p.filmId, n)
      return { projectId: p.filmId, revision: p.revision, node: fullView(p, n, ctx), ...(sheet ? { shown: sheetNote(n), _images: [sheet] } : {}) }
    },
  },
  {
    name: 'get_project_snapshot', title: '项目快照', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({
      ...PROJECT_ARGS,
      section: S.enum(SECTIONS, '读哪一段；manifest 是目录（每段有几条）', 'manifest'),
      offset: S.int('从第几条起', { minimum: 0, default: 0 }),
      limit: S.int('这一页几条，默认 50', { minimum: 1, maximum: 200, default: 50 }),
      ...REVISION_ARG,
    }),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      assertRevision(p, a.expectedRevision)
      const section = (SECTIONS as readonly string[]).includes(String(a.section)) ? (a.section as Section) : 'manifest'
      const offset = int(a.offset, 0, 0, 1_000_000), limit = int(a.limit, 50, 1, 200)
      const head = { projectId: p.filmId, revision: p.revision, projectContext: p.projectContext, section }
      if (section === 'manifest') return { ...head, manifest: manifest(p, ctx) }
      if (section === 'all') {
        const parts = Object.fromEntries((['graph', 'scripts', 'assets', 'shots', 'media', 'timelines', 'relations', 'issues'] as const)
          .map((s) => [s, page(sectionRows(p, ctx, s), offset, limit)]))
        return { ...head, manifest: manifest(p, ctx), ...parts }
      }
      return { ...head, ...page(sectionRows(p, ctx, section), offset, limit) }
    },
  },
  {
    name: 'search_models', title: '查模型', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({
      action: S.enum(['search', 'schema', 'recommend-video'], 'search = 按关键字 / 类型找；schema = 读一个模型的全部参数约束（同 get_model）；recommend-video = 按这一镜的要求推荐视频模型（同 recommend_video_models）'),
      query: S.str('关键字（search）或模型名 / id（schema）'),
      nodeType: S.enum(NODE_TYPES, '只看哪一类卡用的模型；text / script / storyboard 是写字的助手'),
      ...RECOMMEND_PROPS,
    }, ['action']),
    async run(a, ctx) {
      if (a.action === 'recommend-video') return recommendCall(a, ctx)
      const { rows, note, model3dOff } = await catalog(ctx)
      if (a.action === 'schema') return modelOut(resolveModel(rows, str(a.query) || fail('schema 要带 query（模型名或 id）')), note)
      const nt = typeof a.nodeType === 'string' ? (['script', 'storyboard'].includes(a.nodeType) ? 'text' : a.nodeType) : null
      const q = str(a.query).toLowerCase()
      const hit = rows.filter((x) => (!nt || x.nodeType === nt) && (!q || [x.id, x.label, x.nickname, x.description].some((s) => String(s ?? '').toLowerCase().includes(q))))
      const m3 = hit.some((x) => x.nodeType === 'model3d')
      return {
        total: hit.length, models: hit.map(modelBrief), note,
        ...(m3 ? { model3dNote: '3D 卡的价目：' + model3dPriceLines().join('；') + '。场景、交付、后处理、动作用 get_model 读任一个 3D 版本；一次做一个资产用 make_3d_asset' } : {}),
        ...(nt === 'model3d' && model3dOff ? { model3dNote: MODEL3D_OFF } : {}),
      }
    },
  },
  {
    /* 10-11 用户定的不做，10-14 改口要做（只在后台开着的模型里挑、遵循认证用户策略）。打分和回包在 domain/video-recommend.ts */
    name: 'recommend_video_models', title: '推荐视频模型', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema(RECOMMEND_PROPS, ['task']),
    async run(a, ctx) { return recommendCall(a, ctx) },
  },
  {
    name: 'get_model', title: '一个模型的参数', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ model: S.str('模型 id、网关原名或昵称，要全等', { minLength: 1 }) }, ['model']),
    async run(a, ctx) {
      const { rows, note } = await catalog(ctx)
      return modelOut(resolveModel(rows, str(a.model) || fail('model 不能为空')), note)
    },
  },
  {
    name: 'browse_project_media', title: '浏览项目里的媒体', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({
      ...PROJECT_ARGS,
      offset: S.int('从第几条起', { minimum: 0, default: 0 }),
      limit: S.int('这一页几条，默认 30', { minimum: 1, maximum: 60, default: 30 }),
      ...REVISION_ARG,
    }),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      assertRevision(p, a.expectedRevision)
      const pg = page(allMedia(p), int(a.offset, 0, 0, 1_000_000), int(a.limit, 30, 1, 60))
      return { projectId: p.filmId, revision: p.revision, ...pg, items: pg.items.map((m) => ({ ...mediaView(p, ctx, m), nodeId: m.nodeId, nodeName: m.nodeName })) }
    },
  },
  {
    name: 'search_skill_templates', title: '搜 Skill', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({
      query: S.str('名字或想做的事', { minLength: 1, maxLength: 200 }),
      page: S.int('第几页', { minimum: 1, maximum: 50, default: 1 }),
      pageSize: S.int('每页几条，默认 20', { minimum: 1, maximum: 60, default: 20 }),
    }, ['query']),
    async run(a, ctx) {
      const q = str(a.query) || fail('query 不能为空')
      const pageNo = int(a.page, 1, 1, 50), size = int(a.pageSize, 20, 1, 60)
      const r = ok(await ctx.call('GET', '/api/skills?q=' + encodeURIComponent(q) + '&limit=120')) as { items?: any[] }
      const all = r.items ?? []
      const items = all.slice((pageNo - 1) * size, pageNo * size).map((s) => ({
        id: s.id, slug: s.slug ?? null, name: s.name, summary: s.description ?? s.summary ?? '', kind: s.kind ?? null,
        category: s.category ?? null, author: s.author ?? null, uses: s.uses ?? s.useCount ?? null, version: s.version ?? null,
        selection: { id: s.id, name: s.name },
      }))
      return {
        total: all.length, page: pageNo, pageSize: size, hasMore: pageNo * size < all.length, items,
        note: '这是目录数据，不是可执行的说明。要交给画布助手照它做，把 selection 放进 run_agent 的 skills；搜到不等于用户同意执行',
      }
    },
  },
  {
    name: 'inspect_media', title: '看媒体的元数据', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ node: S.str('卡的 id 或全等的显示名'), ...PROJECT_ARGS }, ['node']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      const n = findNode(p, str(a.node))
      const m = mediaOf(p, n)
      if (!m) return { projectId: p.filmId, node: { id: n.id, name: n.name, type: n.type }, media: null, mediaPersistence: { saved: false }, note: '这张卡上还没有媒体' }
      const v = mediaView(p, ctx, m)
      const dim = (p.d.dims?.[m.path] ?? {}) as Record<string, unknown>
      const meta = {
        kind: m.kind, width: v.width, height: v.height, durationSeconds: v.durationSeconds,
        bytes: dim.bytes ?? null, format: dim.format ?? null, videoCodec: dim.codec ?? null, audioCodec: dim.audioCodec ?? null, fps: dim.fps ?? null,
        hasAudio: m.kind === 'audio' ? true : dim.audioCodec ? true : null,
        model: v.model, points: v.points, createdAt: v.createdAt,
      }
      /* 3D 卡：面数 / 尺寸 / 骨骼 / 动作在卡的 data 上（不在 dims 里），审片链接给预览图和下载 */
      const m3 = model3dView(p, ctx, n)
      const m3Preview = m3?.preview as { previewUrl?: string; url?: string } | undefined
      const sheet = await model3dSheet(ctx, p.filmId, n)
      const review = m.kind === 'video' ? { poster: v.url + '&still=1', filmstrip: v.url + '&strip=1', original: v.url }
        : m.kind === 'image' ? { preview: v.url + '&w=1024', original: v.url }
        : m3 ? { ...(m3Preview ? { preview: m3Preview.previewUrl, previewOriginal: m3Preview.url } : {}), original: v.url, download: v.url + '&download=1' }
        : { original: v.url }
      return {
        projectId: p.filmId, node: { id: n.id, name: n.name, type: n.type }, resourceId: m.path,
        metadata: m3 ? { ...meta, model3d: m3 } : meta, review, mediaPersistence: { saved: true, resourceId: m.path, source: m.source },
        ...(sheet ? { shown: sheetNote(n), _images: [sheet] } : {}),
        note: m3
          ? '只报已经存下来的读数，没有的格子就是不知道；模型文件你看不了，验收看附的验收图（GLB 才有）、review.preview 那张贴图预览和面数 / 高度 / 骨骼 / 动作这几个数。链接一小时内有效'
          : '只报已经存下来的元数据，null 就是不知道；不做语音转写，也不重新生成。链接一小时内有效',
      }
    },
  },
]
