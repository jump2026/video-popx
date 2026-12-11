import type { GraphNode, GraphEdge } from './types.ts'
import type { GraphOp } from './graph.ts'

const fields = ['name', 'x', 'y', 'w', 'h', 'parentId', 'z', 'params', 'data'] as const
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Diff the committed batch, including cascades and derived group changes. */
export function graphInverse(before: GraphNode[], oldEdges: GraphEdge[], after: GraphNode[], newEdges: GraphEdge[], deletedArtifacts: Map<string, string[]>): GraphOp[] {
  const was = new Map(before.map(n => [n.id, n])), now = new Map(after.map(n => [n.id, n]))
  const old = new Map(oldEdges.map(e => [e.id, e])), next = new Map(newEdges.map(e => [e.id, e]))
  const ops: GraphOp[] = []
  for (const e of newEdges) if (!old.has(e.id)) ops.push({op: 'removeEdge', id: e.id})
  // Delete children first; restore parents before children and edges after both ends.
  const depth = (n: GraphNode, map: Map<string, GraphNode>) => {
    let d = 0, p = n.parentId
    const seen = new Set([n.id])
    while (p && map.has(p) && !seen.has(p)) { seen.add(p); d++; p = map.get(p)!.parentId }
    return d
  }
  for (const n of after.filter(n => !was.has(n.id)).sort((a, b) => depth(b, now) - depth(a, now))) ops.push({op: 'removeNode', id: n.id})
  for (const n of before.filter(n => !now.has(n.id)).sort((a, b) => depth(a, was) - depth(b, was))) {
    ops.push({op: 'addNode', node: n, restoreArtifactIds: deletedArtifacts.get(n.id) ?? [], restoreGroupFrame: n.type === 'group'})
  }
  for (const n of before) {
    const current = now.get(n.id)
    if (!current) continue
    const patch: Partial<GraphNode> = {}, unset: {params?: string[]; data?: string[]} = {}
    for (const key of fields) {
      if (same(n[key], current[key])) continue
      if (key === 'params' || key === 'data') {
        const values: Record<string, unknown> = {}, missing: string[] = []
        for (const k of new Set([...Object.keys(n[key]), ...Object.keys(current[key])])) {
          // Revision numbers are concurrency guards, never travel backwards.
          if (key === 'data' && (k === 'smartCutRevision' || n.type === 'director' && k === 'directorRevision')) continue
          if (same(n[key][k], current[key][k])) continue
          if (Object.hasOwn(n[key], k)) values[k] = n[key][k]
          else missing.push(k)
        }
        if (Object.keys(values).length || missing.length) patch[key] = values
        if (missing.length) unset[key] = missing
      } else Object.assign(patch, {[key]: n[key]})
    }
    if (n.type === 'director' && (Object.hasOwn(patch.data ?? {}, 'directorScene') || unset.data?.includes('directorScene'))) {
      const revision = Number(current.data.directorRevision ?? (current.data.directorScene as any)?.revision ?? 0)
      patch.data ??= {}
      patch.data.directorExpectedRevision = revision
      if (patch.data.directorScene) patch.data.directorScene = {...structuredClone(patch.data.directorScene as any), revision: revision + 1}
    }
    const keys = Object.keys(patch)
    if (keys.length && keys.every(k => k === 'x' || k === 'y')) {
      ops.push({op: 'moveNodes', moves: [{id: n.id, x: n.x, y: n.y}]})
    } else if (keys.length) ops.push({op: 'updateNode', id: n.id, patch,
      ...(Object.keys(unset).length ? {unset} : {}), restoreGroupFrame: n.type === 'group'})
  }
  for (const e of oldEdges) if (!next.has(e.id)) ops.push({op: 'addEdge', edge: e})
  return ops
}
