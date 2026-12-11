import { createHash, randomUUID } from 'node:crypto'

/**
 * 智能剪辑卡时间线（clipTimelineData）的逐条操作（2026-10-12，apply_timeline_edit 那十种）。
 *
 * 纯函数，不碰库、不渲染：拿当前的时间线算出新的，结构校验交给 normalizeSmartTimeline（剪辑台存盘那一份），
 * 落库走画布写入（updateNode.patch.data.clipTimelineData + smartCutExpectedRevision，那条路自己核修订号）。
 * 片段的字段就是剪辑台时间线那一套：
 *   id / sourceNodeId / type(video|audio) / zIndex(轨) / startTime / duration / sourceOffset / speed / decibel / transform / transitionIn
 * revision 是时间线的内容哈希（sha256-<64 位>），先规划后应用时拿它防止中间被人改过。
 */
type Clip = Record<string, unknown> & { id: string; type?: string; startTime: number; duration: number; sourceOffset?: number; speed?: number; zIndex?: number }
export interface Timeline { clips: Clip[]; [k: string]: unknown }
export type TimelineOp =
  | { op: 'insert_clip'; clip: Record<string, unknown> }
  | { op: 'trim_clip'; clipId: string; sourceOffset: number; duration: number }
  | { op: 'split_clip'; clipId: string; atSeconds: number; newClipId?: string }
  | { op: 'move_clip'; clipId: string; startTime: number; zIndex?: number }
  | { op: 'ripple_delete'; clipId: string }
  | { op: 'set_transition'; rightClipId: string; transition: { type: string; duration: number } | null }
  | { op: 'align_audio'; clipId: string; videoClipId: string; offsetSeconds?: number }
  | { op: 'set_gain'; clipId: string; decibel: number }
  | { op: 'set_speed'; clipId: string; speed: number }
  | { op: 'set_transform'; clipId: string; transform: number[][] }

function stable(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ':' + stable((v as any)[k])).join(',') + '}'
  return JSON.stringify(v ?? null)
}
export const timelineRevision = (t: unknown) => 'sha256-' + createHash('sha256').update(stable(t ?? null)).digest('hex')

const r3 = (v: number) => Math.round(v * 1000) / 1000
const num = (v: unknown, what: string) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(what + ' 要是数字'); return v }

export function applyTimelineOps(input: unknown, ops: TimelineOp[]): { timeline: Timeline; changes: string[] } {
  const base = (input && typeof input === 'object' ? input : {}) as Timeline
  const t: Timeline = { ...base, clips: (Array.isArray(base.clips) ? base.clips : []).map((c) => ({ ...c })) }
  const changes: string[] = []
  const find = (id: string) => { const c = t.clips.find((x) => x.id === id); if (!c) throw new Error('时间线上没有片段 ' + id); return c }
  const freshId = (want?: string) => {
    if (want) { if (t.clips.some((c) => c.id === want)) throw new Error('片段 id「' + want + '」已经有了'); return want }
    return 'clip-' + randomUUID().slice(0, 8)
  }
  ops.forEach((op, k) => {
    const at = '第 ' + (k + 1) + ' 条（' + String((op as { op?: unknown }).op) + '）：'
    try {
      switch (op.op) {
        case 'insert_clip': {
          const c = op.clip ?? {}
          if (typeof c.sourceNodeId !== 'string' || !c.sourceNodeId) throw new Error('clip 要带 sourceNodeId（素材卡的 id）')
          const clip: Clip = {
            sourceOffset: 0, speed: 1, decibel: 0, zIndex: 0, transform: [[1, 0, 0], [0, 1, 0]], type: 'video',
            ...c, id: freshId(typeof c.id === 'string' ? c.id : undefined),
            startTime: num(c.startTime ?? 0, 'startTime'), duration: num(c.duration, 'duration'),
          }
          t.clips.push(clip)
          changes.push('加了片段 ' + clip.id + '（' + clip.type + '，' + clip.startTime + 's 起 ' + clip.duration + 's）')
          break
        }
        case 'trim_clip': {
          const c = find(op.clipId)
          c.sourceOffset = num(op.sourceOffset, 'sourceOffset'); c.duration = num(op.duration, 'duration')
          changes.push('裁了 ' + c.id + '：从素材第 ' + c.sourceOffset + ' 秒取 ' + c.duration + ' 秒')
          break
        }
        case 'split_clip': {
          const c = find(op.clipId)
          const cut = num(op.atSeconds, 'atSeconds')
          if (!(cut > 0 && cut < c.duration)) throw new Error('atSeconds 是从这一段开头算的秒数，要在 0 到 ' + c.duration + ' 之间')
          const speed = typeof c.speed === 'number' ? c.speed : 1
          const { transitionIn: _t, ...rest } = c
          const right: Clip = { ...rest, id: freshId(op.newClipId), startTime: r3(c.startTime + cut), duration: r3(c.duration - cut), sourceOffset: r3((c.sourceOffset ?? 0) + cut * speed) }
          c.duration = r3(cut)
          t.clips.push(right)
          changes.push('把 ' + c.id + ' 在第 ' + cut + ' 秒处切开，后半段是 ' + right.id)
          break
        }
        case 'move_clip': {
          const c = find(op.clipId)
          c.startTime = num(op.startTime, 'startTime')
          if (op.zIndex !== undefined) c.zIndex = num(op.zIndex, 'zIndex')
          changes.push('把 ' + c.id + ' 挪到 ' + c.startTime + 's' + (op.zIndex !== undefined ? '、第 ' + op.zIndex + ' 轨' : ''))
          break
        }
        case 'ripple_delete': {
          const c = find(op.clipId)
          const end = c.startTime + c.duration
          t.clips = t.clips.filter((x) => x !== c)
          for (const x of t.clips) if ((x.type ?? 'video') === (c.type ?? 'video') && (x.zIndex ?? 0) === (c.zIndex ?? 0) && x.startTime >= end - 1e-6) x.startTime = r3(x.startTime - c.duration)
          changes.push('删了 ' + c.id + '，同一轨后面的片段往前补了 ' + c.duration + 's')
          break
        }
        case 'set_transition': {
          const c = find(op.rightClipId)
          if (op.transition === null) { delete c.transitionIn; changes.push('去掉了 ' + c.id + ' 前面的转场') }
          else { c.transitionIn = { type: String(op.transition.type), duration: num(op.transition.duration, 'transition.duration') }; changes.push('给 ' + c.id + ' 前面加了 ' + op.transition.type + ' 转场 ' + op.transition.duration + 's') }
          break
        }
        case 'align_audio': {
          const a = find(op.clipId), v = find(op.videoClipId)
          if (a.type !== 'audio') throw new Error(a.id + ' 不是音频片段')
          a.startTime = r3(Math.max(0, v.startTime + (op.offsetSeconds ?? 0)))
          changes.push('把音频 ' + a.id + ' 对齐到 ' + v.id + (op.offsetSeconds ? '（偏 ' + op.offsetSeconds + 's）' : '') + '，起点 ' + a.startTime + 's')
          break
        }
        case 'set_gain': { const c = find(op.clipId); c.decibel = num(op.decibel, 'decibel'); changes.push(c.id + ' 音量 ' + c.decibel + 'dB'); break }
        case 'set_speed': { const c = find(op.clipId); c.speed = num(op.speed, 'speed'); changes.push(c.id + ' 变速 ' + c.speed + ' 倍'); break }
        case 'set_transform': { const c = find(op.clipId); c.transform = op.transform; changes.push(c.id + ' 改了缩放 / 位置'); break }
        default: throw new Error('不认识的操作')
      }
    } catch (e) { throw new Error(at + (e instanceof Error ? e.message : String(e))) }
  })
  t.clips.sort((a, b) => a.startTime - b.startTime || (a.zIndex ?? 0) - (b.zIndex ?? 0))
  return { timeline: t, changes }
}
