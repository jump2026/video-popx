import { randomUUID } from 'node:crypto'
import { artifacts, canvases, db, edges, nodes } from '../db/index.ts'
import { nodeArtifact } from './run.ts'

/** Copy saved content atomically; never inherit or submit generation jobs. */
export function copyCanvas(filmId: string, sourceId: string, targetId: string) {
  if (!/^[a-f0-9-]{36}$/i.test(targetId) || targetId === sourceId) throw Error('副本标识无效')
  const source = canvases.get(sourceId)
  if (!source || source.filmId !== filmId) throw Error('画布不存在')
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = canvases.get(targetId)
    if (existing) {
      if (existing.filmId !== filmId) throw Error('副本标识已被使用')
      db.exec('COMMIT'); return existing
    }
    const created = canvases.create(filmId, source.name + ' - 副本')
    db.prepare('UPDATE canvases SET id=? WHERE id=?').run(targetId, created.id)
    const originals = nodes.list(filmId, sourceId)
    const ids = new Map(originals.map(n => [n.id, randomUUID()]))
    const remap = (value: unknown): any => {
      if (typeof value === 'string') {
        if (ids.has(value)) return ids.get(value)
        return value.replace(/\{\{Node "([^"]+)"\}\}/g, (all, id) => ids.has(id) ? '{{Node "' + ids.get(id) + '"}}' : all)
      }
      if (Array.isArray(value)) return value.map(remap)
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [ids.get(k) || k, remap(v)]))
      return value
    }
    for (const n of originals) {
      const data = remap(n.data)
      for (const key of ['run', 'lastRun', 'delivery', 'output']) delete data[key]
      nodes.create(filmId, { ...n, id: ids.get(n.id)!, canvasId: targetId, parentId: null,
        refKind: n.refKind === 'asset' ? n.refKind : null, refId: n.refKind === 'asset' ? n.refId : null,
        params: remap(n.params), data })
      const a = nodeArtifact(n)
      if (a?.status === 'completed') artifacts.copyToNode(a, ids.get(n.id)!, filmId)
    }
    for (const n of originals) if (n.parentId && ids.has(n.parentId)) nodes.update(ids.get(n.id)!, { parentId: ids.get(n.parentId)! })
    for (const e of edges.list(filmId, sourceId)) {
      if (ids.has(e.sourceId) && ids.has(e.targetId)) edges.create(filmId, { ...e, id: randomUUID(), sourceId: ids.get(e.sourceId)!, targetId: ids.get(e.targetId)! })
    }
    db.exec('COMMIT')
    return canvases.get(targetId)!
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
