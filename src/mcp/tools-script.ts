import { mcpReceipts, mcpTasks } from '../db/index.ts'
import { applyShotOps, scriptRevision, toCardRow, type ShotOp } from '../domain/script-ops.ts'
import { normalizeSmartTimeline } from '../domain/smart-cut.ts'
import { applyTimelineOps, timelineRevision, type TimelineOp } from '../domain/timeline-ops.ts'
import { fail, isObj, ok, optStr, PROJECT_ARGS, REVISION_ARG, S, schema, str, ToolFailure, type ToolCtx, type ToolDef } from './common.ts'
import { signedMediaUrl } from './dispatch.ts'
import { assertRevision, canvasUrl, findGroup, findNode, kindOfPath, loadFilm, loadProject, mediaOf, mediaView, type Loaded, type Node } from './project.ts'
import {
  findTask, graphWrite, idempotent, KEY_ARG, KEY_RE, needScope, refs, submitRun, taskView, TERMINAL, typeOk, uuidFor, VIDEO_MODES, videoModel, type TaskStatus,
} from './tools-write.ts'

/**
 * P2 那 12 件（2026-10-12）：脚本卡分镜表、时间线、导出、生成预检与提交、按 file_ref 查文件。说明在 text/tools.md。
 *
 * 后端补的两条路由：POST /api/films/<id>/generation-preflight（预检，不建卡不下单）、GET /api/uploads/info（file_ref → 元数据），都写进了 skill.md。
 * 逐行改分镜、剪时间线是 domain 里的纯函数（script-ops.ts / timeline-ops.ts），算出新的行 / 时间线以后照旧走脚本卡存盘、画布写入那两条路落库，
 * 收干净、补派生值、核修订号都在那里，这里不重写。
 */

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
const W = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
const asFailure = <T>(fn: () => T): T => { try { return fn() } catch (e) { throw new ToolFailure(e instanceof Error ? e.message : String(e)) } }

/* ── 脚本卡 ── */

function scriptNode(p: Loaded, ref: string): Node {
  const n = findNode(p, ref)
  if (n.type !== 'script') fail('「' + n.name + '」不是脚本卡（是 ' + n.type + '）')
  return n
}
type Asset = { id: string; name: string; description?: string; linkedNodeId?: string | null }
const assetsOf = (n: Node) => {
  const a = (n.data?.assets ?? {}) as Record<string, Asset[]>
  return { characters: a.characters ?? [], scenes: a.scenes ?? [], props: a.props ?? [] }
}
const rowsOf = (n: Node) => (Array.isArray(n.data?.rows) ? n.data.rows : []) as Record<string, any>[]
const hasImage = (p: Loaded, id: string | null | undefined) => { const n = id ? p.byId.get(id) : null; return !!(n && mediaOf(p, n)) }

function scriptView(p: Loaded, ctx: ToolCtx, n: Node) {
  const assets = assetsOf(n)
  const all = [...assets.characters, ...assets.scenes, ...assets.props]
  const known = new Set(all.map((a) => a.id))
  const rows = rowsOf(n)
  const issues: string[] = []
  for (const r of rows) {
    if (!String(r.plotDescription ?? '').trim()) issues.push('第 ' + r.shotNumber + ' 镜没有画面描述')
    for (const id of [...(r.characterIds ?? []), ...(r.sceneAssetIds ?? []), ...(r.propAssetIds ?? [])]) if (!known.has(id)) issues.push('第 ' + r.shotNumber + ' 镜引用了不存在的资产 ' + id)
  }
  const asset = (a: Asset) => ({ id: a.id, name: a.name, description: a.description ?? '', linkedNodeId: a.linkedNodeId ?? null, hasImage: hasImage(p, a.linkedNodeId) })
  return {
    scriptNodeId: n.id, name: n.name, title: n.data?.title ?? null, styleDescription: n.data?.styleDescription ?? '',
    revision: scriptRevision(n), projectRevision: p.revision,
    assets: { characters: assets.characters.map(asset), scenes: assets.scenes.map(asset), props: assets.props.map(asset) },
    rows: rows.map((r): { id: string; shotNumber: number; durationSeconds: number; plotDescription: string; characterIds: string[]; sceneAssetIds: string[]; propAssetIds: string[]; imageNodeId: string | null; videoNodeId: string | null } & Record<string, unknown> => ({
      id: r.id, shotNumber: r.shotNumber, durationSeconds: r.durationSeconds, plotDescription: r.plotDescription ?? '',
      dialogue: r.dialogue ?? '', dialogueLines: r.dialogueLines ?? [], shotSize: r.shotSize ?? '', cameraMovement: r.cinematics?.cameraMovement ?? '',
      emotion: r.emotion ?? '', characterAction: r.characterAction ?? '', lightingAndAtmosphere: r.lightingAndAtmosphere ?? '', audioEffects: r.audioEffects ?? '',
      characterIds: r.characterIds ?? [], sceneAssetIds: r.sceneAssetIds ?? [], propAssetIds: r.propAssetIds ?? [],
      imageGenerationPrompt: r.imageGenerationPrompt ?? '', imagePromptState: r.imagePromptState ?? 'none',
      videoMotionPrompt: r.videoMotionPrompt ?? '', videoPromptState: r.videoPromptState ?? 'none',
      imageNodeId: r.imageNodeId ?? null, videoNodeId: r.videoNodeId ?? null, color: r.color ?? '',
    })),
    totalSeconds: rows.reduce((s, r) => s + (Number(r.durationSeconds) || 0), 0),
    issues,
    canvasUrl: canvasUrl(ctx.origin, p.filmId, p.canvasId),
  }
}

async function saveScript(ctx: ToolCtx, p: Loaded, nodeId: string, body: Record<string, unknown>) {
  ok(await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/nodes/' + encodeURIComponent(nodeId) + '/script-card', body))
}

/** 我们卡上的资产只收 id / name / description（其余元数据不存） */
function cardAssetsFrom(raw: unknown) {
  if (raw === null || raw === undefined) return undefined
  if (!isObj(raw)) return fail('assets 要是 {characters, scenes, props} 对象')
  const list = (k: string) => {
    const v = (raw as Record<string, unknown>)[k]
    if (v === undefined || v === null) return []
    if (!Array.isArray(v) || v.length > 100) return fail('assets.' + k + ' 要是最多 100 条的数组')
    const seen = new Set<string>()
    return v.filter(isObj).map((a) => {
      const id = str(a.id) || fail('assets.' + k + ' 里每条都要有 id')
      if (seen.has(id)) fail('assets.' + k + ' 里 id「' + id + '」重复了')
      seen.add(id)
      return { id, name: typeof a.name === 'string' ? a.name : '', description: typeof a.description === 'string' ? a.description : '' }
    })
  }
  return { characters: list('characters'), scenes: list('scenes'), props: list('props') }
}

/* ── 时间线 ── */

function clipNode(p: Loaded, ref: string): Node {
  const n = findNode(p, ref)
  if (n.type !== 'video-clip') fail('「' + n.name + '」不是成片卡（是 ' + n.type + '）')
  return n
}
function timelineView(p: Loaded, ctx: ToolCtx, n: Node) {
  const tl = n.data?.clipTimelineData ?? null
  const sources = [...new Set(((tl?.clips ?? []) as { sourceNodeId?: string }[]).map((c) => c.sourceNodeId).filter((x): x is string => !!x))]
  const out = typeof n.data?.output === 'string' && n.data.output ? mediaView(p, ctx, { path: n.data.output, kind: 'video', source: 'export', artifactId: null }) : null
  return {
    node: { id: n.id, name: n.name }, smartCut: n.params?.smartCut === true,
    revision: timelineRevision(tl), smartCutRevision: n.data?.smartCutRevision ?? 0,
    timeline: tl,
    sources: sources.map((id) => { const s = p.byId.get(id); const m = s ? mediaOf(p, s) : null; return { nodeId: id, name: s?.name ?? null, type: s?.type ?? null, durationSeconds: m ? p.d.dims?.[m.path]?.duration ?? null : null } }),
    output: out,
  }
}

/* ── 导出 ── */

type ExportClip = { node_key: string; start_position?: number | null; end_position?: number | null }
type ExportAudio = { node_key: string; start_time?: number | null; end_time?: number | null }
const EXPORT_DEFS = {
  ExportClip: { type: 'object', additionalProperties: false, required: ['node_key'], properties: {
    node_key: { type: 'string', description: '视频卡 / 成片卡 / 传上来的视频（id 或全等名字）' },
    start_position: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }], default: null, description: '从素材第几秒开始取；不给就从头' },
    end_position: { anyOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'null' }], default: null, description: '取到素材第几秒；不给就到尾' },
  } },
  ExportAudioTrack: { type: 'object', additionalProperties: false, required: ['node_key'], properties: {
    node_key: { type: 'string', description: '音频卡（id 或全等名字）' },
    start_time: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }], default: null, description: '在成片时间轴上从第几秒开始' },
    end_time: { anyOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'null' }], default: null, description: '在成片时间轴上到第几秒结束（不是裁素材）' },
  } },
}

function readiness(p: Loaded, clips: ExportClip[], audios: ExportAudio[]) {
  const issues: string[] = []
  const warnings: string[] = []
  let total = 0
  const clipRows = clips.map((c, i) => {
    let n: Node
    try { n = findNode(p, String(c.node_key ?? '')) } catch (e) { issues.push('片段 ' + (i + 1) + '：' + (e as Error).message); return { index: i, node_key: c.node_key, ok: false } }
    const m = mediaOf(p, n)
    const isVideo = !!m && (m.kind === 'video') && typeOk(n, 'video')
    const dur = m ? (p.d.dims?.[m.path]?.duration ?? null) : null
    const s = c.start_position ?? 0, e = c.end_position ?? dur
    const why: string[] = []
    if (!m) why.push('还没有视频')
    else if (!isVideo) why.push('不是视频（' + m.kind + '）')
    if (e != null && s >= e) why.push('end_position 要大于 start_position')
    if (dur != null && e != null && e > dur + 0.05) why.push('素材只有 ' + dur + ' 秒，end_position 超了')
    if (why.length) issues.push('片段 ' + (i + 1) + '「' + n.name + '」：' + why.join('；'))
    else if (e != null) total += e - s
    if (m && dur == null) warnings.push('片段 ' + (i + 1) + '「' + n.name + '」的时长没量到，取的时间段有没有超出素材长度这里查不了，导出时会再核一遍')
    return { index: i, node_key: c.node_key, nodeId: n.id, name: n.name, ok: !why.length, sourceDurationSeconds: dur, useSeconds: e != null ? +(e - s).toFixed(3) : null, resourceId: m?.path ?? null }
  })
  const audioRows = audios.map((a, i) => {
    let n: Node
    try { n = findNode(p, String(a.node_key ?? '')) } catch (e) { issues.push('音轨 ' + (i + 1) + '：' + (e as Error).message); return { index: i, node_key: a.node_key, ok: false } }
    const m = mediaOf(p, n)
    const why: string[] = []
    if (!m) why.push('还没有音频')
    else if (m.kind !== 'audio' && m.kind !== 'video') why.push('不是音频（' + m.kind + '）')
    if (a.start_time != null && a.end_time != null && a.start_time >= a.end_time) why.push('end_time 要大于 start_time')
    if (why.length) issues.push('音轨 ' + (i + 1) + '「' + n.name + '」：' + why.join('；'))
    return { index: i, node_key: a.node_key, nodeId: n.id, name: n.name, ok: !why.length, resourceId: m?.path ?? null }
  })
  if (!clips.length) issues.push('clips 至少要一段')
  return { ready: !issues.length, issues, warnings, clips: clipRows, audio_tracks: audioRows, estimatedSeconds: +total.toFixed(3) }
}

const exportArgs = (a: Record<string, unknown>) => ({
  clips: (Array.isArray(a.clips) ? a.clips : []).filter(isObj) as ExportClip[],
  audios: (Array.isArray(a.audio_tracks) ? a.audio_tracks : []).filter(isObj) as ExportAudio[],
})

/** 拼好的时间线按导出要求重排：片段按顺序首尾相接（带裁剪），音轨按成片时间轴叠上，两路音量写进顶层 */
function exportTimeline(tl: Record<string, any>, r: ReturnType<typeof readiness>, clips: ExportClip[], audios: ExportAudio[], vv: number, av: number) {
  const vids = (tl.clips ?? []).filter((c: any) => c.type !== 'audio')
  let cursor = 0
  const out: Record<string, unknown>[] = []
  clips.forEach((c, i) => {
    const row = r.clips[i] as { nodeId: string; sourceDurationSeconds: number | null }
    const base = vids.find((v: any) => v.sourceNodeId === row.nodeId && !out.includes(v)) ?? vids[i] ?? {}
    const s = c.start_position ?? 0
    const full = row.sourceDurationSeconds ?? ((base.sourceOffset ?? 0) + (base.duration ?? 0))
    const e = c.end_position ?? full
    out.push({ ...base, id: base.id ?? 'clip-' + (i + 1), sourceNodeId: row.nodeId, type: 'video', zIndex: 0, startTime: +cursor.toFixed(3), duration: +(e - s).toFixed(3), sourceOffset: s, speed: 1 })
    cursor += e - s
  })
  audios.forEach((a, i) => {
    const row = r.audio_tracks[i] as { nodeId: string }
    const s = a.start_time ?? 0, e = a.end_time ?? cursor
    out.push({ id: 'audio-' + (i + 1), sourceNodeId: row.nodeId, type: 'audio', zIndex: i, startTime: s, duration: +(e - s).toFixed(3), sourceOffset: 0, speed: 1, decibel: 0 })
  })
  return { ...tl, clips: out, videoAudioVolume: vv, audioTrackVolume: av }
}

/* ── 工具表 ── */

export const SCRIPT_TOOLS: ToolDef[] = [
  {
    name: 'create_script_v2', title: '建脚本卡', scope: 'popxtv:project:write', annotations: W,
    inputSchema: schema({
      name: S.str('脚本卡的名字（也是片名）', { minLength: 1, maxLength: 200 }),
      rows: S.arr({ type: 'object', additionalProperties: true, required: ['durationSeconds'], properties: {
        id: { type: 'string', description: '可选的镜头 id，要唯一' }, durationSeconds: { type: 'number', minimum: 1, maximum: 15 },
        plotDescription: { type: 'string' }, dialogue: { type: 'string', description: '对白一整串，一行一句「角色：台词」，旁白写 [旁白]…' },
        shotSize: { type: 'string' }, emotion: { type: 'string' }, lightingAndAtmosphere: { type: 'string' }, audioEffects: { type: 'string' },
        characters: { type: 'array', items: { type: 'object', properties: { characterAssetId: { type: 'string' }, characterName: { type: 'string' } } } },
        sceneAssetIds: { type: 'array', items: { type: 'string' } }, propAssetIds: { type: 'array', items: { type: 'string' } },
      } }, '分镜行，按顺序；镜号按顺序自动编。空数组就是一张空表', { maxItems: 100 }),
      ...KEY_ARG, ...PROJECT_ARGS, ...REVISION_ARG,
      assets: S.nobj('这张表自己的资产：{characters:[{id,name,description}], scenes:[…], props:[…]}，每类最多 100 条，id 唯一。只是文字，不出图'),
      x: S.num('横坐标'), y: S.num('纵坐标'),
    }, ['name', 'rows', 'idempotencyKey']),
    run: (a, ctx) => idempotent(ctx, 'create_script_v2', a, async (key) => {
      const p = await loadProject(a, ctx)
      assertRevision(p, a.expectedRevision)
      const name = str(a.name) || fail('name 不能为空')
      const assets = cardAssetsFrom(a.assets)
      const rawRows = Array.isArray(a.rows) ? a.rows.filter(isObj) : fail('rows 要是数组')
      if (rawRows.length > 100) fail('rows 最多 100 行')
      if (Buffer.byteLength(JSON.stringify({ rows: rawRows, assets })) > 1_048_576) fail('内容超过 1 MiB')
      const chars = (assets?.characters ?? []).map((c) => ({ ...c, role: 'character' as const, linkedNodeId: null, createdAt: 0, updatedAt: 0 }))
      const ids = new Set<string>()
      const rows = rawRows.map((r, i) => {
        const d = Number(r.durationSeconds)
        if (!(d >= 1 && d <= 15)) fail('第 ' + (i + 1) + ' 行的 durationSeconds 要在 1 到 15 之间')
        if (typeof r.id === 'string' && r.id) { if (ids.has(r.id)) fail('镜头 id「' + r.id + '」重复了'); ids.add(r.id) }
        return toCardRow(r, chars)
      })
      const id = uuidFor(ctx, key, 'script')
      await graphWrite(ctx, p, [{ op: 'addNode', node: { id, type: 'script', name, ...(typeof a.x === 'number' && typeof a.y === 'number' ? { x: a.x, y: a.y } : {}) } }], key, 'graph')
      await saveScript(ctx, p, id, { title: name, rows, ...(assets ? { assets } : {}) })
      const q = await loadFilm(p.filmId, p.canvasId, ctx)
      return { ...scriptView(q, ctx, q.byId.get(id)!), note: '只建了表，没有生成任何提示词或画面' }
    }),
  },
  {
    name: 'read_script_v2', title: '读脚本卡', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ node: S.str('脚本卡的 id 或全等名字'), ...PROJECT_ARGS }, ['node']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      return scriptView(p, ctx, scriptNode(p, str(a.node)))
    },
  },
  /*
   * 剧本卡（type: screenplay，剧本创作模式写的文学剧本）—— 2026-10-20 补。
   * 最初的 MCP 工具表没有剧本卡这一层（Script V2 是分镜表），也就漏了；
   * 可 skill.md 那条 HTTP 入口早就能读能改（GET /screenplay/:id、GET/PUT …/file），用户的 AI 从 MCP 进来就读不到正文。
   * 用户 10-20：「我那个做电影的 AI 告诉我它不能通过 mcp 去读到剧本卡内容」。三入口一致，搬过来，走同一组路由。
   */
  {
    name: 'read_screenplay', title: '读剧本卡', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ node: S.str('剧本卡的 id 或全等名字（type 是 screenplay 的那种）'), ...PROJECT_ARGS }, ['node']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      const n = findNode(p, str(a.node))
      if (n.type !== 'screenplay') fail(`「${n.name}」不是剧本卡（是 ${n.type}）${n.type === 'script' ? '；分镜表用 read_script_v2' : ''}`)
      const r = ok(await ctx.call('GET', `/api/films/${encodeURIComponent(p.filmId)}/screenplay/${encodeURIComponent(n.id)}`)) as {
        workKey?: string; title?: string; mode?: string; toc?: { name: string; paths?: string[]; childrens?: unknown[] }[]
        pairs?: { origin_path?: string }[]; checkpoint?: string; running?: boolean
      }
      const files: { name: string; path: string }[] = []
      const walk = (es: { name: string; paths?: string[]; childrens?: unknown[] }[], prefix: string) => {
        for (const e of es) {
          for (const path of e.paths ?? []) files.push({ name: prefix + e.name, path })
          walk((e.childrens ?? []) as typeof es, prefix + e.name + ' · ')
        }
      }
      walk(r.toc ?? [], '')
      return {
        projectId: p.filmId, node: { id: n.id, name: n.name }, workKey: r.workKey ?? '', mode: r.mode ?? 'create',
        files, pendingReviews: (r.pairs ?? []).map((x) => x.origin_path).filter(Boolean),
        checkpoint: r.checkpoint ?? '', running: r.running === true,
        note: files.length ? '正文用 read_screenplay_file 按 path 一份份读' : '这张剧本还没开写',
      }
    },
  },
  {
    name: 'read_screenplay_file', title: '读一份剧本正文', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({
      node: S.str('剧本卡的 id 或全等名字'),
      path: S.str('read_screenplay 回的 path，如 script/<k>/data/scripts/EP001.md'),
      ...PROJECT_ARGS,
    }, ['node', 'path']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      const n = findNode(p, str(a.node))
      if (n.type !== 'screenplay') fail(`「${n.name}」不是剧本卡（是 ${n.type}）`)
      const r = ok(await ctx.call('GET', `/api/films/${encodeURIComponent(p.filmId)}/screenplay/${encodeURIComponent(n.id)}/file?path=${encodeURIComponent(str(a.path))}`)) as {
        path: string; content: string; exists: boolean; draftContent: string | null; updatedAt: number
      }
      return {
        ...r,
        note: r.draftContent !== null ? 'draftContent 是画布助手改过、用户还没在编辑器里审的那份；别替他接受，照 content（正本）用' : undefined,
      }
    },
  },
  {
    name: 'write_screenplay_file', title: '改一份剧本正文', scope: 'popxtv:project:write', annotations: W,
    inputSchema: schema({
      node: S.str('剧本卡的 id 或全等名字'),
      path: S.str('要改的那份（只认这部剧本自己目录下的 .md）'),
      content: S.str('整份新正文（整份替换，不是追加）'),
      ...KEY_ARG, ...PROJECT_ARGS,
    }, ['node', 'path', 'content', 'idempotencyKey']),
    run: (a, ctx) => idempotent(ctx, 'write_screenplay_file', a, async () => {
      const p = await loadProject(a, ctx)
      const n = findNode(p, str(a.node))
      if (n.type !== 'screenplay') fail(`「${n.name}」不是剧本卡（是 ${n.type}）`)
      return ok(await ctx.call('PUT', `/api/films/${encodeURIComponent(p.filmId)}/screenplay/${encodeURIComponent(n.id)}/file`, { path: str(a.path), content: typeof a.content === 'string' ? a.content : '' }))
    }),
  },
  {
    name: 'edit_script_v2', title: '改分镜行', scope: 'popxtv:project:write', annotations: W,
    inputSchema: schema({
      node: S.str('脚本卡的 id 或全等名字'),
      operations: S.arr({ type: 'object', required: ['op'], properties: {
        op: { type: 'string', enum: ['update_shot', 'insert_shot', 'delete_shot', 'move_shot', 'split_shot', 'merge_shots'] },
        shotId: { type: 'string' }, patch: { type: 'object' }, shot: { type: 'object' },
        index: { type: 'integer', minimum: 0 }, beforeShotId: { type: 'string' }, afterShotId: { type: 'string' },
        atSeconds: { type: 'number', exclusiveMinimum: 0 }, newShotId: { type: 'string' },
        firstShotId: { type: 'string' }, secondShotId: { type: 'string' },
      } }, '按顺序做的操作，整批要么全成要么全不成', { minItems: 1, maxItems: 100 }),
      expectedRevision: S.str('read_script_v2 回的 revision', { pattern: '^sha256-[a-f0-9]{64}$' }),
      ...KEY_ARG, ...PROJECT_ARGS,
    }, ['node', 'operations', 'expectedRevision', 'idempotencyKey']),
    run: (a, ctx) => idempotent(ctx, 'edit_script_v2', a, async () => {
      const p = await loadProject(a, ctx)
      const n = scriptNode(p, str(a.node))
      const cur = scriptRevision(n)
      if (str(a.expectedRevision) !== cur) fail('这张脚本卡在你上次读之后被改过（revision 变了）。重新 read_script_v2 再改', { currentRevision: cur })
      const ops = (Array.isArray(a.operations) ? a.operations : []).filter(isObj) as unknown as ShotOp[]
      if (!ops.length) fail('operations 至少一条')
      const { rows, changes } = asFailure(() => applyShotOps(n, ops))
      await saveScript(ctx, p, n.id, { rows })
      const q = await loadFilm(p.filmId, p.canvasId, ctx)
      const v = scriptView(q, ctx, q.byId.get(n.id)!)
      return { changes, revision: v.revision, rows: v.rows.map((r) => ({ id: r.id, shotNumber: r.shotNumber, durationSeconds: r.durationSeconds, plotDescription: r.plotDescription })), issues: v.issues, note: '只改了表，没有重新合成提示词或出图' }
    }),
  },
  {
    name: 'check_continuity', title: '查镜头连续性', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ node: S.str('脚本卡的 id 或全等名字'), ...PROJECT_ARGS }, ['node']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      const n = scriptNode(p, str(a.node))
      const v = scriptView(p, ctx, n)
      const byId = new Map([...v.assets.characters, ...v.assets.scenes, ...v.assets.props].map((x) => [x.id, x]))
      const label = (ids: string[]) => ids.map((id) => byId.get(id)?.name ?? id)
      const media = (id: string | null) => { const x = id ? p.byId.get(id) : null; const m = x ? mediaOf(p, x) : null; return m ? m.path : null }
      const pairs = v.rows.slice(1).map((cur, i) => {
        const prev = v.rows[i]!
        const shared = cur.characterIds.filter((x) => prev.characterIds.includes(x))
        const sceneSame = cur.sceneAssetIds.length > 0 && cur.sceneAssetIds.some((x) => prev.sceneAssetIds.includes(x))
        return {
          from: prev.shotNumber, to: cur.shotNumber,
          sharedCharacters: label(shared), enters: label(cur.characterIds.filter((x) => !prev.characterIds.includes(x))), exits: label(prev.characterIds.filter((x) => !cur.characterIds.includes(x))),
          sameScene: sceneSame, sceneChange: !sceneSame && (cur.sceneAssetIds.length > 0 || prev.sceneAssetIds.length > 0),
          evidence: { prevImage: media(prev.imageNodeId), curImage: media(cur.imageNodeId), prevVideo: media(prev.videoNodeId), curVideo: media(cur.videoNodeId) },
        }
      })
      const facts: string[] = [...v.issues]
      const used = new Set(v.rows.flatMap((r) => [...r.characterIds, ...r.sceneAssetIds, ...r.propAssetIds]))
      for (const id of used) { const x = byId.get(id); if (x && !x.hasImage) facts.push('「' + x.name + '」在镜头里出现了，但还没有设定图 —— 前后镜靠它保持一致') }
      for (const r of v.rows) if (!r.sceneAssetIds.length) facts.push('第 ' + r.shotNumber + ' 镜没挂场景')
      return {
        scriptNodeId: n.id, revision: v.revision, shots: v.rows.length, pairs, issues: facts,
        note: '这里只是结构上的事实（谁在、在哪、有没有设定图和画面）。画面到底接不接得上，要你自己看 evidence 里的图和片',
      }
    },
  },
  {
    name: 'read_timeline', title: '读时间线', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ node: S.str('成片卡（智能剪辑卡）的 id 或全等名字'), ...PROJECT_ARGS }, ['node']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      return timelineView(p, ctx, clipNode(p, str(a.node)))
    },
  },
  {
    name: 'apply_timeline_edit', title: '剪时间线', scope: 'popxtv:project:write', annotations: W,
    inputSchema: schema({
      node: S.str('智能剪辑卡的 id 或全等名字'),
      operations: S.arr({ type: 'object', required: ['op'], properties: {
        op: { type: 'string', enum: ['insert_clip', 'trim_clip', 'split_clip', 'move_clip', 'ripple_delete', 'set_transition', 'align_audio', 'set_gain', 'set_speed', 'set_transform'] },
        clip: { type: 'object' }, clipId: { type: 'string' }, sourceOffset: { type: 'number', minimum: 0 }, duration: { type: 'number', exclusiveMinimum: 0 },
        atSeconds: { type: 'number', exclusiveMinimum: 0 }, newClipId: { type: 'string' }, startTime: { type: 'number', minimum: 0 }, zIndex: { type: 'integer', minimum: 0 },
        rightClipId: { type: 'string' }, transition: { anyOf: [{ type: 'object', properties: { type: { type: 'string', enum: ['fade', 'fadeblack', 'fadewhite'] }, duration: { type: 'number', minimum: 0.2, maximum: 10 } }, required: ['type', 'duration'] }, { type: 'null' }] },
        videoClipId: { type: 'string' }, offsetSeconds: { type: 'number' }, decibel: { type: 'number', minimum: -60, maximum: 20 },
        speed: { type: 'number', minimum: 0.1, maximum: 10 }, transform: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
      } }, '按顺序做的剪辑操作', { minItems: 1, maxItems: 100 }),
      mode: S.enum(['plan', 'apply'], 'plan = 只算出结果给你看，不写；apply = 写进去（要 expectedRevision 和幂等键）', 'plan'),
      ...PROJECT_ARGS,
      expectedRevision: S.nstr('read_timeline 回的 revision（apply 必带）', { pattern: '^sha256-[a-f0-9]{64}$' }),
      idempotencyKey: S.nstr('幂等键（apply 必带）', { pattern: KEY_RE.source }),
    }, ['node', 'operations']),
    async run(a, ctx) {
      const plan = async () => {
        const p = await loadProject(a, ctx)
        const n = clipNode(p, str(a.node))
        if (n.params?.smartCut !== true) fail('「' + n.name + '」是快捷成片卡，没有可编辑的时间线。要剪就用 export_video 出一张智能剪辑卡')
        const before = n.data?.clipTimelineData ?? { clips: [] }
        const rev = timelineRevision(n.data?.clipTimelineData ?? null)
        const ops = (Array.isArray(a.operations) ? a.operations : []).filter(isObj) as unknown as TimelineOp[]
        if (!ops.length) fail('operations 至少一条')
        const { timeline, changes } = asFailure(() => applyTimelineOps(before, ops))
        const checked = asFailure(() => normalizeSmartTimeline(timeline, String(n.params?.aspectRatio ?? '16:9')))
        return { p, n, rev, changes, timeline: checked }
      }
      if (a.mode !== 'apply') {
        const r = await plan()
        return { mode: 'plan', node: { id: r.n.id, name: r.n.name }, currentRevision: r.rev, changes: r.changes, timeline: r.timeline, note: '还没写。确认后用 mode=apply、带上 currentRevision 当 expectedRevision、配一个幂等键再调一次' }
      }
      needScope(ctx, 'popxtv:project:write', '写时间线')
      if (!optStr(a.expectedRevision)) fail('apply 要带 expectedRevision（read_timeline 或 plan 回的那个）')
      if (!optStr(a.idempotencyKey)) fail('apply 要带幂等键')
      return idempotent(ctx, 'apply_timeline_edit', a, async (key) => {
        const r = await plan()
        if (r.rev !== str(a.expectedRevision)) fail('时间线在你读过之后被改过（revision 变了）。重新 read_timeline 再规划', { currentRevision: r.rev })
        // 新插进来的素材要连进这张卡，不然导出时报「素材未连接」
        const wired = new Set(r.p.d.graph.edges.filter((e) => e.targetId === r.n.id).map((e) => e.sourceId))
        const need = [...new Set((r.timeline.clips as { sourceNodeId?: string }[]).map((c) => c.sourceNodeId).filter((x): x is string => !!x && !wired.has(x)))]
        for (const id of need) if (!r.p.byId.has(id)) fail('片段引用的素材卡 ' + id + ' 不在这张画布上')
        await graphWrite(ctx, r.p, [
          ...need.map((sourceId) => ({ op: 'addEdge', edge: { sourceId, targetId: r.n.id } })),
          { op: 'updateNode', id: r.n.id, patch: { data: { clipTimelineData: r.timeline, smartCutExpectedRevision: r.n.data?.smartCutRevision ?? 0, smartCutManual: true } } },
        ], key, 'graph')
        const q = await loadFilm(r.p.filmId, r.p.canvasId, ctx)
        const v = timelineView(q, ctx, q.byId.get(r.n.id)!)
        return { mode: 'apply', applied: true, changes: r.changes, revision: v.revision, smartCutRevision: v.smartCutRevision, note: '只改了时间线，不会自动渲染。要出片：export_video 带 reuse_clip_node_key，或对这张卡 update_node run=true' }
      })
    },
  },
  {
    name: 'export_readiness', title: '导出前检查', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: { ...schema({
      project_id: S.str('项目 id'),
      clips: S.arr({ $ref: '#/$defs/ExportClip' }, '按成片顺序的片段'),
      audio_tracks: { anyOf: [{ type: 'array', items: { $ref: '#/$defs/ExportAudioTrack' } }, { type: 'null' }], default: null, description: '叠在成片上的音轨' },
    }, ['project_id', 'clips']), $defs: EXPORT_DEFS },
    async run(a, ctx) {
      const p = await loadFilm(str(a.project_id) || fail('project_id 不能为空'), null, ctx)
      const { clips, audios } = exportArgs(a)
      return { projectId: p.filmId, ...readiness(p, clips, audios) }
    },
  },
  {
    name: 'export_video', title: '导出成片', scope: 'popxtv:export:write', annotations: W, long: true,
    inputSchema: { ...schema({
      project_id: S.str('项目 id'),
      idempotency_key: S.str('幂等键（8–255 位字母数字和 ._:-）', { pattern: KEY_RE.source }),
      clips: S.arr({ $ref: '#/$defs/ExportClip' }, '按成片顺序的片段'),
      audio_tracks: { anyOf: [{ type: 'array', items: { $ref: '#/$defs/ExportAudioTrack' } }, { type: 'null' }], default: null, description: '叠在成片上的音轨（配乐、配音）' },
      title: { type: 'string', default: '成片', description: '成片卡的名字' },
      video_volume: { type: 'number', minimum: 0, maximum: 1, default: 1, description: '片段原声音量' },
      audio_volume: { type: 'number', minimum: 0, maximum: 1, default: 1, description: '音轨音量' },
      reuse_clip_node_key: S.nstr('在这张已有的智能剪辑卡上重新导出（不另起一对卡）'),
    }, ['project_id', 'idempotency_key', 'clips']), $defs: EXPORT_DEFS },
    run: (a, ctx) => idempotent(ctx, 'export_video', a, async (key, prior) => {
      if (prior) {
        const t = mcpTasks.get((prior.result as { taskId: string }).taskId) ?? fail('上一次导出的任务记录找不到了')
        return { resumed: true, task: await exportView(ctx, t!) }
      }
      const p = await loadFilm(str(a.project_id) || fail('project_id 不能为空'), null, ctx)
      const { clips, audios } = exportArgs(a)
      const r = readiness(p, clips, audios)
      if (!r.ready) fail('还不能导出：' + r.issues.join('；'), { readiness: r })
      const vv = typeof a.video_volume === 'number' ? a.video_volume : 1, av = typeof a.audio_volume === 'number' ? a.audio_volume : 1
      const edited = clips.some((c) => c.start_position != null || c.end_position != null) || audios.length > 0 || vv !== 1 || av !== 1
      let clipId: string, filmNodeId: string | null = null
      const reuse = optStr(a.reuse_clip_node_key)
      if (reuse) {
        const n = clipNode(p, reuse)
        if (n.params?.smartCut !== true) fail('「' + n.name + '」是快捷成片卡，不能拿来重新导出')
        clipId = n.id
      } else {
        const made = ok(await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/assemble', { nodeIds: (r.clips as { nodeId: string }[]).map((c) => c.nodeId), card: true, name: str(a.title) || '成片' }))
        clipId = made.clipNodeId; filmNodeId = made.filmNodeId ?? null
        if (!edited) {
          const t = mcpTasks.create({ grantId: ctx.grant.id, sub: ctx.grant.sub, kind: 'export', filmId: p.filmId, nodeId: clipId, data: { canvasId: p.canvasId, filmNodeId } })
          const done = made.status === 'done' || !!made.path
          if (done) mcpTasks.finish(t.id, 'succeeded', { status: 'succeeded', clipNodeId: clipId, filmNodeId, notes: made.notes ?? [] })
          else mcpReceipts.set(ctx.grant.id, key, 'submitted', { taskId: t.id })
          return { task: await exportView(ctx, mcpTasks.get(t.id)!), _open: !done }
        }
      }
      // 要裁剪 / 叠音轨 / 调音量：改这张智能剪辑卡的时间线，再跑一次它
      const q = await loadFilm(p.filmId, p.canvasId, ctx)
      const n = q.byId.get(clipId) ?? fail('导出用的智能剪辑卡找不到了')
      const tl = exportTimeline(n!.data?.clipTimelineData ?? { clips: [] }, r, clips, audios, vv, av)
      const checked = asFailure(() => normalizeSmartTimeline(tl, String(n!.params?.aspectRatio ?? '16:9')))
      // 时间线里用到的素材都得连进这张剪辑卡（叠上的音轨、复用旧卡时新加的片段），不连导出会报「素材未连接」
      const wired = new Set(q.d.graph.edges.filter((e) => e.targetId === clipId).map((e) => e.sourceId))
      const need = [...new Set((checked.clips as { sourceNodeId?: string }[]).map((c) => c.sourceNodeId).filter((x): x is string => !!x && !wired.has(x)))]
      await graphWrite(ctx, q, [
        ...need.map((sourceId) => ({ op: 'addEdge', edge: { sourceId, targetId: clipId } })),
        { op: 'updateNode', id: clipId, patch: { data: { clipTimelineData: checked, smartCutExpectedRevision: n!.data?.smartCutRevision ?? 0, smartCutManual: true } } },
      ], key, 'timeline')
      const run = await submitRun(ctx, q, clipId, key, 'run')
      const t = mcpTasks.create({ grantId: ctx.grant.id, sub: ctx.grant.sub, kind: 'export', filmId: p.filmId, nodeId: clipId, data: { canvasId: q.canvasId, filmNodeId, runTask: run.id } })
      mcpReceipts.set(ctx.grant.id, key, 'submitted', { taskId: t.id })
      const view = await exportView(ctx, t)
      return { task: view, _open: !TERMINAL.includes(view.status as TaskStatus) }
    }, 'idempotency_key'),
  },
  {
    name: 'export_status', title: '查导出', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ project_id: S.str('项目 id'), task_id: S.str('export_video 回的 task_id') }, ['project_id', 'task_id']),
    async run(a, ctx) {
      const t = findTask(ctx, str(a.task_id))
      if (!t || t.kind !== 'export') fail('找不到这个导出任务：' + str(a.task_id))
      if (t!.filmId !== str(a.project_id)) fail('这个导出任务不属于项目 ' + str(a.project_id))
      return await exportView(ctx, t!)
    },
  },
  {
    name: 'resource_info', title: '查一个文件', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({ file_ref: S.str('upload_complete 回的 file_ref') }, ['file_ref']),
    async run(a, ctx) {
      const ref = str(a.file_ref) || fail('file_ref 不能为空')
      const info = ok(await ctx.call('GET', '/api/uploads/info?path=' + encodeURIComponent(ref)))
      return { file_ref: info.path, ...info, url: signedMediaUrl(ctx.origin, ctx.grant.id, info.path) }
    },
  },
  {
    name: 'generation_submit', title: '提交生成', scope: 'popxtv:task:write', annotations: W,
    inputSchema: schema({
      project_id: S.str('项目 id'),
      idempotency_key: S.str('幂等键（8–255 位字母数字和 ._:-）。重发用同一个，只会认回原来那一单', { pattern: KEY_RE.source }),
      kind: S.enum(['image', 'audio', 'video'], '生成什么'),
      request: { type: 'object', additionalProperties: true, description: '{model, params:{prompt, …模型参数}, source_node_keys?, task_title?}。图片 / 音频必须带 model 和 params；视频不带 params 时其余字段直接当参数',
        properties: {
          model: { type: 'string', minLength: 1, maxLength: 255 }, params: { anyOf: [{ type: 'object' }, { type: 'string', minLength: 2 }] },
          source_node_keys: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: '参考素材卡（id 或名字），逗号分隔或数组，按顺序连进来' },
          task_title: { type: 'string', description: '新卡的名字' },
        } },
    }, ['project_id', 'idempotency_key', 'kind', 'request']),
    run: (a, ctx) => idempotent(ctx, 'generation_submit', a, async (key, prior) => {
      if (prior) { const t = mcpTasks.get((prior.result as { taskId: string }).taskId) ?? fail('上一次提交的任务记录找不到了'); return { resumed: true, task: await taskView(ctx, t!) } }
      const kind = String(a.kind)
      if (!['image', 'audio', 'video'].includes(kind)) fail('kind 只有 image / audio / video')
      const req = isObj(a.request) ? a.request : fail('request 要是对象')
      const model = optStr(req!.model)
      let params: Record<string, unknown>
      if (typeof req!.params === 'string') { try { params = JSON.parse(req!.params) } catch { return fail('request.params 不是合法的 JSON 对象') } }
      else if (isObj(req!.params)) params = { ...req!.params }
      else if (kind === 'video') { const { model: _m, provider: _p, source_node_keys: _s, task_title: _t, tag: _g, desc: _d, ...rest } = req!; params = rest }
      else return fail('图片和音频要带 request.params')
      if (!model && kind !== 'video') fail('图片和音频要带 request.model')
      // 模型名照 search_models 那一套解析（id / 网关原名 / 昵称，全等），对不上就拒 —— 不把一个认不出的名字写进卡、拖到下单才炸
      let modelId: string | null = null
      if (model) {
        const cat = ok(await ctx.call('GET', '/api/models')) as Record<string, { id: string; label?: string; nickname?: string }[]>
        const hits = (cat[kind] ?? []).filter((x) => x.id === model || (x.label ?? '').trim() === model || (x.nickname ?? '').trim() === model)
        if (!hits.length) fail('没有叫「' + model + '」的' + ({ image: '图片', audio: '音频', video: '视频' } as Record<string, string>)[kind] + '模型。先用 search_models 找，名字要全等')
        if (hits.length > 1) fail('「' + model + '」对得上不止一个模型，用 id', { candidates: hits.map((x) => ({ id: x.id, label: x.label })) })
        modelId = hits[0]!.id
      }
      const p = await loadFilm(str(a.project_id) || fail('project_id 不能为空'), null, ctx)
      const srcRaw = req!.source_node_keys
      const sources = (typeof srcRaw === 'string' ? srcRaw.split(',') : refs(srcRaw)).map((s) => String(s).trim()).filter(Boolean).map((r) => findNode(p, r))
      const id = uuidFor(ctx, key, 'node')
      const name = optStr(req!.task_title) ?? '生成 · ' + ({ image: '图片', audio: '音频', video: '视频' } as Record<string, string>)[kind]
      await graphWrite(ctx, p, [
        { op: 'addNode', node: { id, type: kind, name, params: { ...params, ...(modelId ? { model: modelId } : {}) } } },
        ...sources.map((s) => ({ op: 'addEdge', edge: { sourceId: s.id, targetId: id } })),
      ], key, 'graph')
      const t = await submitRun(ctx, p, id, key, 'run')
      mcpReceipts.set(ctx.grant.id, key, 'submitted', { taskId: t.id })
      return { task_id: t.id, node: { id, name, type: kind }, status: 'submitted', canvasUrl: canvasUrl(ctx.origin, p.filmId, p.canvasId), note: '已提交，立刻返回。用 task_status 带 task_id 查结果；同一个幂等键重发只会认回这一单' }
    }, 'idempotency_key'),
  },
  {
    name: 'validate_generation_plan', title: '生成预检', scope: 'popxtv:project:read', annotations: RO,
    inputSchema: schema({
      name: S.str('打算建的视频卡名字', { minLength: 1 }),
      prompt: S.str('视频提示词', { minLength: 1 }),
      model: S.str('视频模型 id 或全等名字', { minLength: 1 }),
      mode: S.enum(VIDEO_MODES, '建议 auto：按真实连上的参考和模型能力收敛到能跑的那一档'),
      ...PROJECT_ARGS,
      params: S.obj('模型特有参数（时长、清晰度、画幅、声音等）'),
      group: S.str('打算放进的分组'),
      referenceImageNodes: S.arr({ type: 'string', minLength: 1 }, '参考图卡（id 或全等名字）'),
      referenceVideoNodes: S.arr({ type: 'string', minLength: 1 }, '参考视频卡'),
      referenceAudioNodes: S.arr({ type: 'string', minLength: 1 }, '参考音频卡'),
    }, ['name', 'prompt', 'model', 'mode']),
    async run(a, ctx) {
      const p = await loadProject(a, ctx)
      const model = await videoModel(ctx, str(a.model))
      const pick = (list: string[]) => list.map((r) => findNode(p, r).id)
      const group = optStr(a.group) ? findGroup(p, optStr(a.group)!) : null
      const r = ok(await ctx.call('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/generation-preflight', {
        model: model.id, modeType: String(a.mode), prompt: str(a.prompt), params: isObj(a.params) ? a.params : {},
        referenceImageNodes: pick(refs(a.referenceImageNodes)), referenceVideoNodes: pick(refs(a.referenceVideoNodes)), referenceAudioNodes: pick(refs(a.referenceAudioNodes)),
      }))
      return {
        name: str(a.name), ...(group ? { group: { id: group.id, name: group.name } } : {}), ...r, projectRevision: p.revision,
        note: '只是预检：没建卡、没下单、没花钱。ok=false 照 errors 改；warnings 是建卡时会被自动调整的地方。通过了再用 generate_video 建卡生成',
      }
    },
  },
]

/** 导出任务的样子：剪辑卡那一次运行的状态 + 成片卡上现在的片子 */
async function exportView(ctx: ToolCtx, t: import('../db/index.ts').McpTask) {
  const head = { task_id: t.id, kind: 'export', project_id: t.filmId, clipNodeId: t.nodeId, filmNodeId: t.data?.filmNodeId ?? null }
  const runTask = t.data?.runTask ? mcpTasks.get(t.data.runTask) : null
  const base = runTask ? await taskView(ctx, runTask) : await taskView(ctx, t)
  const p = await loadFilm(t.filmId!, t.data?.canvasId ?? null, ctx)
  const filmNode = head.filmNodeId ? p.byId.get(head.filmNodeId) : [...p.d.graph.edges].reverse().map((e) => e.sourceId === t.nodeId ? p.byId.get(e.targetId) : null).find((x) => x && x.type === 'video') ?? null
  const fm = filmNode ? mediaOf(p, filmNode) : null
  const clip = p.byId.get(t.nodeId!)
  const out = typeof clip?.data?.output === 'string' && clip.data.output ? clip.data.output : null
  const output = fm ? mediaView(p, ctx, fm) : out ? mediaView(p, ctx, { path: out, kind: kindOfPath(out), source: 'export', artifactId: null }) : null
  const status = (base as { status: string }).status
  return { ...head, ...(base as object), task_id: t.id, kind: 'export', status, output: status === 'succeeded' ? output : null, filmNode: filmNode ? { id: filmNode.id, name: filmNode.name } : null }
}
