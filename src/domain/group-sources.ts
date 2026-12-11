/*
 * 单独一个文件、一行 import 都没有：`modes.ts` 要用它，而 `modes.ts` 被 `nodeTypes.ts` 引，
 * 放进 `groups.ts`（它引 `nodeTypes.ts`）就成了一个环。
 */

/**
 * 上游里的组换成组里的卡：
 * 组当上游时，喂下去的是它的成员，逐层往下（组套组），最深 8 层；组本身不喂任何东西。
 *
 * 成员顺序按 `childNodeIds`，没有这格的老组按画布位置（先行后列）。
 */
export function expandGroupSources<T extends { id: string; type: string; parentId: string | null; x: number; y: number; data: Record<string, unknown> }>(
  list: T[], all: T[],
): T[] {
  if (!list.some((n) => n.type === 'group')) return list
  const kids = new Map<string, T[]>()
  for (const n of all) {
    if (!n.parentId) continue
    const arr = kids.get(n.parentId)
    if (arr) arr.push(n)
    else kids.set(n.parentId, [n])
  }
  const seen = new Set<string>()
  const out: T[] = []
  const walk = (n: T, depth: number) => {
    if (seen.has(n.id)) return
    seen.add(n.id)
    if (n.type !== 'group') { out.push(n); return }
    if (depth >= 8) return
    const members = kids.get(n.id) ?? []
    const order = Array.isArray(n.data.childNodeIds) ? (n.data.childNodeIds as unknown[]).map(String) : []
    const rank = (m: T) => { const i = order.indexOf(m.id); return i < 0 ? Number.MAX_SAFE_INTEGER : i }
    members.sort((a, b) => rank(a) - rank(b) || a.y - b.y || a.x - b.x)
    for (const m of members) walk(m, depth + 1)
  }
  for (const n of list) walk(n, 0)
  return out
}

