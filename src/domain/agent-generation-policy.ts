/** 助手生成授权的上下文闸；外部 run/手动 UI 不会创建这份策略。 */
import { agentSessions, artifacts, assets, edges, films, nodes, shots } from '../db/index.ts'
import { channelOf } from '../credentials.ts'
import { isCertified } from './perm.ts'
import { generationConnectionIdentity } from './model-cooldown.ts'
import type { AgentCtx } from './agent.ts'
import type { GenOptions } from '../pipeline/generate.ts'
import type { GraphNode } from './types.ts'

const canonical = (value: unknown) => JSON.stringify(value, (_k, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v)

export function agentGenerationPolicy(ctx: AgentCtx, node: GraphNode): GenOptions['modelFallback'] {
  if (channelOf('generation') !== 'popxtv' || !['image', 'video', 'audio'].includes(node.type)) return undefined
  if (node.params.modeType === 'longVideo' || node.params.modeType === 'segmentRetake' || Boolean(node.data.playbook)) return undefined
  const kind = node.type as 'image' | 'video' | 'audio'
  const target = () => {
    const n = nodes.get(node.id), f = films.get(node.filmId)
    const session = agentSessions.get(ctx.session.id)
    return canonical({ connection: generationConnectionIdentity(), type: n?.type, params: n?.params, refKind: n?.refKind, refId: n?.refId, canvasId: n?.canvasId,
      filmId: n?.filmId, owner: f?.ownerSub, sessionFilm: session?.filmId, autoSpend: session?.autoSpend,
      imageModel: f?.imageModel, imageQuality: f?.imageQuality, draftVideoModel: f?.draftVideoModel,
      finalVideoModel: f?.finalVideoModel, resolution: f?.resolution, aspectRatio: f?.aspectRatio,
      bound: n?.refKind === 'shot' && n.refId ? shots.get(n.refId) : n?.refKind === 'asset' && n.refId ? assets.get(n.refId) : null,
      links: edges.incoming(node.id) })
  }
  const inputs = () => {
    const seen = new Set<string>()
    const visit = (id: string): unknown => {
      if (seen.has(id)) return id
      seen.add(id)
      const n = nodes.get(id)
      if (!n) return null
      const { run: _run, ...data } = n.data
      return { id, type: n.type, params: n.params, data,
        // 对已生成引用记录真实文件身份；自己的失败尝试不加入引用指纹。
        artifacts: artifacts.forNode(id).filter(a => a.selected && a.status === 'completed').map(a => ({ id: a.id, path: a.path, model: a.model })),
        links: edges.incoming(id).map(e => ({ edge: e, source: visit(e.sourceId) })) }
    }
    return canonical(edges.incoming(node.id).map(e => visit(e.sourceId)))
  }
  const start = target()
  let materials: string | undefined
  return { nodeId: node.id, kind, automatic: Boolean(ctx.session.autoSpend), certified: isCertified(ctx.user), guard: points => {
    if (ctx.session.filmId !== node.filmId || target() !== start) return 'changed'
    // ensureUpstream 可以先补齐真实素材；第一次单次管线开始前才冻结引用身份。
    const currentInputs = inputs()
    if (materials !== undefined && currentInputs !== materials) return 'changed'
    materials = currentInputs
    return ctx.gate(points).ok ? 'ok' : 'budget'
  } }
}
