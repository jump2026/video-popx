import { randomUUID } from 'node:crypto'
import { localize } from '../archive.ts'
import { edges, nodes } from '../db/index.ts'
import { probe } from '../pipeline/assemble.ts'
import { videoOfNode } from './edit.ts'
import { applyOps, type GraphOp } from './graph.ts'
import { runNode } from './run.ts'
import { normalizeSmartTimeline } from './smart-cut.ts'
import type { GraphNode } from './types.ts'

/*
 * 在画布上把几段视频合成一条：画布 Agent 的 assemble_film、HTTP 的 /assemble（card）、CLI 的 pop assemble --card 共用这一份。
 *
 * **默认走智能剪辑（2026-10-10 用户拍板）**。合片之后画布上是这个形状：
 *   分镜视频 ──▶ 「智能剪辑」卡（时间线：各段按顺序首尾相接、整段不剪、音量 0 dB、没有转场 / 字幕 / 配乐）──▶ 成片视频卡
 * 好处是合完之后用户打开剪辑台就能接着加字幕、配乐、转场，助手也能改同一条时间线再导出。
 * 成片落在下游那张视频卡上（run.ts 手动导出之后调 landFilmCard），智能剪辑卡本身留着时间线。
 *
 * **快捷成片卡（quick）**：原来那张硬切拼接卡，规格一致时流拷贝、几秒完事，打不开剪辑台。
 * 用户自己在画布上建、或者点名要「快速拼一下」时才走这条。
 *
 * 同一批片段、同一个顺序再合一次：智能剪辑卡还是合片时那条时间线（没人改过）就在原卡上重排重导；
 * 有人改过（加了字幕、配了乐）就另起一对，别把他的剪辑冲掉。
 */

export class AssembleRefused extends Error {}

export interface AssembleInput {
  filmId: string
  canvasId: string
  ids: string[]
  /** 成片卡的名字（快捷模式下是那张成片卡自己的名字） */
  name?: string | null
  quick?: boolean
  userId: string | null
  signal?: AbortSignal
  onNote?: (message: string) => void
}

export interface AssembleOutcome {
  mode: 'smart' | 'quick'
  /** 智能剪辑卡；快捷模式下就是那张成片卡 */
  cardId: string
  cardName: string
  /** 成片视频卡（智能剪辑模式才有） */
  filmCardId: string | null
  filmCardName: string | null
  reused: boolean
  status: string
  message: string | null
  notes: string[]
  /** 手里没视频、没进时间线的那几段 */
  missing: string[]
  file: string | null
}

const RATIOS: [string, number][] = [['21:9', 21 / 9], ['16:9', 16 / 9], ['4:3', 4 / 3], ['1:1', 1], ['3:4', 3 / 4], ['9:16', 9 / 16]]
export const ratioOf = (w: number, h: number) => RATIOS.reduce((best, r) => (Math.abs(Math.log(w / h / r[1])) < Math.abs(Math.log(w / h / best[1])) ? r : best))[0]
export const resolutionOf = (w: number, h: number) => { const s = Math.min(w, h); return s <= 540 ? '480P' : s <= 800 ? '720P' : '1080P' }

export async function assembleOnCanvas(p: AssembleInput): Promise<AssembleOutcome> {
  const picked = p.ids.map((id) => {
    const n = nodes.get(id)
    if (!n || n.filmId !== p.filmId) throw new AssembleRefused(`节点 ${id} 不在这部片里`)
    return n
  })
  const away = picked.filter((n) => n.canvasId !== p.canvasId)
  if (away.length) throw new AssembleRefused('这几张不在同一张画布上：' + away.map((n) => n.name || n.id).join('、') + '。合片的卡和片段得在同一张画布上')
  const notVideo = picked.filter((n) => n.type !== 'video' && n.type !== 'video-clip' && n.type !== 'upload')
  if (notVideo.length) throw new AssembleRefused('这几张不是视频卡，合不进去：' + notVideo.map((n) => `${n.name || n.id}（${n.type}）`).join('、'))
  // 一段都没有就别先建一张空卡挂红条；有几段缺的照常合，缺的在结果里点名
  if (!picked.some((n) => videoOfNode(n))) throw new AssembleRefused('这几张卡手里一段视频都还没有，先跑出来再合')
  return p.quick ? quickCard(p, picked) : smartCard(p, picked)
}

const runEvents = (p: AssembleInput) => ({
  userId: p.userId ?? undefined,
  signal: p.signal,
  onEvent: (e: { type: string; message?: string }) => { if (e.type === 'note' && e.message) p.onNote?.(e.message) },
})

/** 原来那张硬切成片卡（快捷模式）。逻辑照旧：同一批同一个顺序已有就在原卡重拼 */
async function quickCard(p: AssembleInput, picked: GraphNode[]): Promise<AssembleOutcome> {
  const twice = [...new Set(p.ids.filter((id, i) => p.ids.indexOf(id) !== i))]
  // 成片卡的入边一对源 / 目标只存得下一条，同一段连两次会被吞掉一次
  if (twice.length) throw new AssembleRefused('同一张卡出现了不止一次：' + twice.join('、') + '。快捷成片卡上一张卡只连得进一条线；要重复用一段就走智能剪辑（不加 quick）')
  const same = nodes.list(p.filmId, p.canvasId).find((n) => {
    if (n.type !== 'video-clip' || n.params.smartCut) return false
    const ins = edges.incoming(n.id).map((e) => e.sourceId)
    return ins.length === p.ids.length && ins.every((s, i) => s === p.ids[i])
  })
  let cardId = same?.id
  if (!cardId) {
    cardId = randomUUID()
    const name = p.name?.trim() || '成片'
    applyOps(p.filmId, [
      { op: 'addNode', node: { id: cardId, type: 'video-clip', name, params: {} }, near: p.ids[p.ids.length - 1] },
      ...p.ids.map((s): GraphOp => ({ op: 'addEdge', edge: { sourceId: s, sourceHandle: 'out', targetId: cardId!, targetHandle: 'in' } })),
    ], { canvasId: p.canvasId })
  }
  const r = await runNode(cardId, runEvents(p))
  const card = nodes.get(cardId)!
  return {
    mode: 'quick', cardId, cardName: card.name || '成片', filmCardId: null, filmCardName: null, reused: !!same,
    status: r.status, message: r.message ?? null, notes: r.notes, missing: picked.filter((n) => !videoOfNode(n)).map((n) => n.name || n.id),
    file: typeof card.data.output === 'string' ? card.data.output : null,
  }
}

async function smartCard(p: AssembleInput, picked: GraphNode[]): Promise<AssembleOutcome> {
  // 每段整段进时间线、首尾相接；时长和画幅以真文件为准（卡上记的时长可能是请求值，不是实际出来的）
  const parts: { node: GraphNode; duration: number; width: number; height: number }[] = []
  const missing: string[] = []
  for (const n of picked) {
    const v = videoOfNode(n)
    if (!v) { missing.push(n.name || n.id); continue }
    await localize(v.path) // 本机只做临时中转：片段可能只在云上
    const m = await probe(v.path)
    if (!(m.duration > 0)) { missing.push(n.name || n.id); continue }
    parts.push({ node: n, duration: m.duration, width: m.width, height: m.height })
  }
  const first = parts[0]!
  const aspectRatio = ratioOf(first.width, first.height)
  const resolution = resolutionOf(first.width, first.height)
  const order = parts.map((x) => x.node.id)

  // 能不能接着用上回那张：同一批同一个顺序，而且时间线还是合片时写的那条（修订号没动过）
  const reuse = nodes.list(p.filmId, p.canvasId).find((n) => {
    const a = n.data.assembled as { ids?: string[]; revision?: number } | undefined
    return n.type === 'video-clip' && n.params.smartCut === true && Array.isArray(a?.ids)
      && a!.ids!.length === order.length && a!.ids!.every((x, i) => x === order[i])
      && Number(n.data.smartCutRevision ?? 0) === Number(a!.revision ?? -1)
  })
  let cardId = reuse?.id
  if (!cardId) {
    cardId = randomUUID()
    const sources = [...new Set(order)]
    applyOps(p.filmId, [
      { op: 'addNode', node: { id: cardId, type: 'video-clip', name: '智能剪辑', params: { smartCut: true, cutMode: 'default', aspectRatio, resolution, cutExportFormat: 'MP4' } }, near: order[order.length - 1] },
      ...sources.map((s): GraphOp => ({ op: 'addEdge', edge: { sourceId: s, sourceHandle: 'out', targetId: cardId!, targetHandle: 'in' } })),
    ], { canvasId: p.canvasId })
  }
  let at = 0
  const timeline = normalizeSmartTimeline({
    clips: parts.map((x) => {
      const clip = { id: randomUUID(), sourceNodeId: x.node.id, type: 'video', zIndex: 0, startTime: at, duration: x.duration, sourceOffset: 0, sourceDuration: x.duration, speed: 1, decibel: 0, transform: [[1, 0, 0], [0, 1, 0]] }
      at += x.duration
      return clip
    }),
  }, aspectRatio)
  const card = nodes.get(cardId)!
  const filmName = p.name?.trim() || (typeof card.data.filmName === 'string' ? card.data.filmName : '') || '成片'
  nodes.update(cardId, {
    params: { ...card.params, aspectRatio, resolution, cutExportFormat: 'MP4' },
    data: { ...card.data, clipTimelineData: timeline, smartCutManual: true, smartCutRevision: Number(card.data.smartCutRevision ?? 0) + 1, filmName, assembled: { ids: order } },
  })
  const r = await runNode(cardId, runEvents(p))
  const done = nodes.get(cardId)!
  // 记下导出之后的修订号：之后谁在剪辑台动过一刀，修订号就对不上，再合同一批就另起一对
  nodes.update(cardId, { data: { ...done.data, assembled: { ids: order, revision: Number(done.data.smartCutRevision ?? 0) } } })
  const film = edges.outgoing(cardId).map((e) => nodes.get(e.targetId)).find((n): n is GraphNode => !!n && n.type === 'video' && n.data.editOp === 'film') ?? null
  return {
    mode: 'smart', cardId, cardName: done.name || '智能剪辑', filmCardId: film?.id ?? null, filmCardName: film?.name ?? null, reused: !!reuse,
    status: r.status, message: r.message ?? null, notes: r.notes, missing,
    file: typeof done.data.output === 'string' ? done.data.output : null,
  }
}
