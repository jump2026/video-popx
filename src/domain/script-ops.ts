import { createHash, randomUUID } from 'node:crypto'
import { cardAssets, cardRows, parseDialogue, type CardAsset } from './scriptCard.ts'

/**
 * 脚本卡分镜行的逐行操作（2026-10-12，edit_script_v2 那六种：改 / 插 / 删 / 挪 / 拆 / 并）。
 *
 * 纯函数，不碰库：拿当前的行，算出新的行，交给 applyCardEdit（脚本卡编辑器存盘那一条）去收干净、补派生值、落库 ——
 * 镜号重排、实体引用重扫、对白重拼、「内容已变更」的标记全在那一处，这里一格都不重写。
 * revision 是行 + 资产 + 片名 + 风格的内容哈希，格式 sha256-<64 位>，不落库；改之前比一下，免得盖掉别人刚做的修改。
 */
type Row = Record<string, unknown> & { id: string }
export type ShotOp =
  | { op: 'update_shot'; shotId: string; patch: Record<string, unknown> }
  | { op: 'insert_shot'; index?: number; beforeShotId?: string; afterShotId?: string; shot: Record<string, unknown> }
  | { op: 'delete_shot'; shotId: string }
  | { op: 'move_shot'; shotId: string; index?: number; beforeShotId?: string; afterShotId?: string }
  | { op: 'split_shot'; shotId: string; atSeconds: number; newShotId?: string }
  | { op: 'merge_shots'; firstShotId: string; secondShotId: string }

function stable(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ':' + stable((v as any)[k])).join(',') + '}'
  return JSON.stringify(v ?? null)
}
export function scriptRevision(node: { data: Record<string, unknown> }): string {
  const d = node.data ?? {}
  return 'sha256-' + createHash('sha256').update(stable({ rows: d.rows ?? [], assets: d.assets ?? {}, title: d.title ?? null, style: d.styleDescription ?? null })).digest('hex')
}

/** 行里不让 update_shot 直接改的：身份和派生值（applyCardEdit 会重算，改了也白改，不如明说） */
const LOCKED = ['id', 'shotNumber', 'plotDescriptionEntityRefs', 'dialogue', 'textHash', 'imagePromptState', 'videoPromptState', 'imageNodeId', 'videoNodeId']

/**
 * 接口那种行（characters: [{characterAssetId}]、dialogue 一整串）→ 我们卡上的形状（characterIds、dialogueLines）。
 * 两种写法都收：已经是我们的形状就原样过。
 */
export function toCardRow(raw: Record<string, unknown>, chars: CardAsset[]): Record<string, unknown> {
  const row: Record<string, unknown> = { ...raw }
  if (!Array.isArray(row.characterIds) && Array.isArray(raw.characters)) {
    row.characterIds = (raw.characters as Record<string, unknown>[]).map((c) => {
      const id = typeof c?.characterAssetId === 'string' ? c.characterAssetId : ''
      if (id) return id
      const name = typeof c?.characterName === 'string' ? c.characterName.trim() : ''
      return chars.find((a) => a.name === name)?.id ?? ''
    }).filter(Boolean)
  }
  delete row.characters
  if (!Array.isArray(row.dialogueLines) && typeof raw.dialogue === 'string' && raw.dialogue.trim()) row.dialogueLines = parseDialogue(raw.dialogue, chars)
  delete row.dialogue
  return row
}

const newShotId = (taken: Set<string>, want?: string) => {
  if (want && !taken.has(want)) return want
  if (want) throw new Error('镜头 id「' + want + '」已经有了')
  let id = ''
  do id = 'shot-' + randomUUID().slice(0, 8)
  while (taken.has(id))
  return id
}
const where = (rows: Row[], o: { index?: number; beforeShotId?: string; afterShotId?: string }, fallback: number): number => {
  if (o.beforeShotId) { const i = rows.findIndex((r) => r.id === o.beforeShotId); if (i < 0) throw new Error('找不到镜头 ' + o.beforeShotId); return i }
  if (o.afterShotId) { const i = rows.findIndex((r) => r.id === o.afterShotId); if (i < 0) throw new Error('找不到镜头 ' + o.afterShotId); return i + 1 }
  if (typeof o.index === 'number' && Number.isInteger(o.index) && o.index >= 0) return Math.min(o.index, rows.length)
  return fallback
}
const dur = (r: Row) => Math.round(Number(r.durationSeconds) || 5)

/** 按顺序一条条做，任何一条不成立整批作废（抛错），不会只做一半 */
export function applyShotOps(node: { data: Record<string, unknown> }, ops: ShotOp[]): { rows: Record<string, unknown>[]; changes: string[] } {
  const chars = cardAssets(node as never).characters
  const rows: Row[] = cardRows(node as never).map((r) => ({ ...(r as unknown as Row) }))
  const changes: string[] = []
  const find = (id: string) => { const i = rows.findIndex((r) => r.id === id); if (i < 0) throw new Error('找不到镜头 ' + id); return i }
  ops.forEach((op, k) => {
    const at = '第 ' + (k + 1) + ' 条（' + String((op as { op?: unknown }).op) + '）：'
    try {
      switch (op.op) {
        case 'update_shot': {
          const i = find(op.shotId)
          const bad = Object.keys(op.patch ?? {}).filter((x) => LOCKED.includes(x))
          if (bad.length) throw new Error(bad.join(' / ') + ' 不能直接改（身份或者派生值，存盘时会重算）')
          rows[i] = { ...rows[i]!, ...toCardRow(op.patch ?? {}, chars), id: rows[i]!.id }
          changes.push('改了镜头 ' + op.shotId)
          break
        }
        case 'insert_shot': {
          const taken = new Set(rows.map((r) => r.id))
          const shot = toCardRow(op.shot ?? {}, chars)
          const id = newShotId(taken, typeof shot.id === 'string' && shot.id ? shot.id : undefined)
          const i = where(rows, op, rows.length)
          rows.splice(i, 0, { durationSeconds: 5, ...shot, id })
          changes.push('在第 ' + (i + 1) + ' 镜的位置插入 ' + id)
          break
        }
        case 'delete_shot': rows.splice(find(op.shotId), 1); changes.push('删了镜头 ' + op.shotId); break
        case 'move_shot': {
          const [r] = rows.splice(find(op.shotId), 1)
          const i = where(rows, op, rows.length)
          rows.splice(i, 0, r!)
          changes.push('把 ' + op.shotId + ' 挪到第 ' + (i + 1) + ' 镜')
          break
        }
        case 'split_shot': {
          const i = find(op.shotId)
          const r = rows[i]!
          const total = dur(r), cut = Math.round(Number(op.atSeconds))
          if (!(cut >= 1 && cut <= total - 1)) throw new Error('这一镜 ' + total + ' 秒，atSeconds 要在 1 到 ' + (total - 1) + ' 之间（每段至少 1 秒）')
          const id = newShotId(new Set(rows.map((x) => x.id)), op.newShotId)
          const { imageNodeId: _a, videoNodeId: _b, ...rest } = r
          rows[i] = { ...r, durationSeconds: cut }
          rows.splice(i + 1, 0, { ...rest, id, durationSeconds: total - cut, imageGenerationPrompt: '', videoMotionPrompt: '' })
          changes.push('把 ' + op.shotId + ' 在第 ' + cut + ' 秒拆成两镜（后一镜 ' + id + '，提示词待重新合成）')
          break
        }
        case 'merge_shots': {
          const i = find(op.firstShotId), j = find(op.secondShotId)
          if (j !== i + 1) throw new Error('只能合并相邻的两镜，而且前一镜在前')
          const a = rows[i]!, b = rows[j]!
          const total = dur(a) + dur(b)
          if (total > 15) throw new Error('合起来 ' + total + ' 秒，一镜最多 15 秒')
          const union = (k: string) => [...new Set([...(Array.isArray(a[k]) ? a[k] as string[] : []), ...(Array.isArray(b[k]) ? b[k] as string[] : [])])]
          rows[i] = {
            ...a, durationSeconds: total,
            plotDescription: [a.plotDescription, b.plotDescription].filter((x) => typeof x === 'string' && x.trim()).join('\n'),
            dialogueLines: [...(Array.isArray(a.dialogueLines) ? a.dialogueLines : []), ...(Array.isArray(b.dialogueLines) ? b.dialogueLines : [])],
            characterIds: union('characterIds'), sceneAssetIds: union('sceneAssetIds'), propAssetIds: union('propAssetIds'),
            imageGenerationPrompt: '', videoMotionPrompt: '',
          }
          rows.splice(j, 1)
          changes.push('把 ' + op.secondShotId + ' 并进 ' + op.firstShotId + '（' + total + ' 秒，提示词待重新合成）')
          break
        }
        default: throw new Error('不认识的操作')
      }
    } catch (e) { throw new Error(at + (e instanceof Error ? e.message : String(e))) }
  })
  for (const r of rows) {
    const d = Number(r.durationSeconds)
    if (!Number.isFinite(d) || d < 1 || d > 15) throw new Error('镜头 ' + r.id + ' 的 durationSeconds 要在 1 到 15 秒之间')
  }
  return { rows, changes }
}
