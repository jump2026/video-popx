import { nodes } from '../db/index.ts'
import { applyOps, groupCheck, groupNodesByName, type GroupSide } from './graph.ts'
import type { GroupLayout } from './groups.ts'
import { natRatioPatches } from './nat-ratio.ts'

/**
 * 打组的公共入口（2026-10-31）：画布助手的 group_nodes 和做片自动归组、CLI 的 `pop node group`、
 * 用户的 AI（`POST /api/films/:id/groups`，MCP 的 manage_group 走它）都走这一段。
 *
 * 起因：MCP 的 manage_group 一直是自己拼 addNode + 改 parentId，没走 groupNodesByName ——
 * 不按名字并、不排成员、框贴着散在各处的成员撑开。2026-10-31 真库上它建的 259 个组里 116 个框盖着组外的卡（合计 1644 张），
 * 34 个父框里一张卡都没框住；另外两个入口建的 809 个组这两项是 73 / 0。三入口本该是同一件事，那一处是漏了，不是定下的。
 *
 * 做的事：先把要排的上传卡缺的真实比例量好（不量就按片子画幅当横卡排，竖图那截露在框外），
 * 默认排法新组 4 张以内一行、多了宫格（10-11 用户定），然后 groupNodesByName，再用 groupCheck 核一遍框。
 */
export async function groupCards(
  filmId: string, name: string, ids: string[],
  opts: {
    layout?: GroupLayout | null; beside?: { id: string; side: GroupSide } | null
    groupId?: string | null; parentId?: string | null; id?: string | null; canvasId?: string | null
  } = {},
) {
  const all = nodes.list(filmId)
  const exist = opts.groupId
    ? all.find((n) => n.type === 'group' && n.id === opts.groupId)
    : all.find((n) => n.type === 'group' && (n.name ?? '').trim() === name.trim())
  const members = [...new Set([...(exist ? all.filter((n) => n.parentId === exist.id).map((n) => n.id) : []), ...ids])]
  const heal = await natRatioPatches(members)
  if (heal.length) applyOps(filmId, heal, { canvasId: opts.canvasId ?? undefined })
  const layout = opts.layout ?? (exist ? undefined : members.length <= 4 ? 'row' : 'grid')
  const r = groupNodesByName(filmId, name, ids, {
    layout, beside: opts.beside ?? undefined, groupId: opts.groupId, parentId: opts.parentId, id: opts.id,
  })
  return { r, check: groupCheck(filmId, r.id) }
}

/**
 * 只有一两张的组，回包里提一句（不拒）。自己点名打组的那几条路才挂（group_nodes / manage_group / pop node group），
 * 做片自动归组不挂 —— 那是流程建的，第一批只有一张是常态。
 */
export function smallGroupHint(members: number): string | null {
  return members <= 2
    ? `这个组只有 ${members} 张。一组装一件交付物（一个角色的全部定妆、一段 OP、一集的视频）用户才好找；零散的一两张不用单独打组，或者并进已有的组`
    : null
}
