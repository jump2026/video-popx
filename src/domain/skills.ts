import { randomUUID } from 'node:crypto'
import { seedMinimaxSkills } from './minimax-skills.ts'
import { seedOfficialTextSkills } from './official-text-skills.ts'
import { seedOssSkills } from './oss-skills.ts'
import { edges, nodes, skills } from '../db/index.ts'
import { discover } from '../gateway/client.ts'
import { imagePoints, videoPoints } from '../gateway/params.ts'
import { NODE_SPECS, isNodeType, validateParams } from './nodeTypes.ts'
import { PLAYBOOKS, playbookPatch } from './playbooks.ts'
import type { Playbook } from './playbooks.ts'
import { CULLY_HILL_BOYS_GUIDANCE, FILM_DIRECTOR_GUIDANCE } from './director-guidance.ts'
import type { GraphOp } from './graph.ts'
import type { GraphNode, Skill, SkillCategory, SkillGuidance } from './types.ts'

/**
 * Skill 这一层的领域逻辑 —— 「一条做法」怎么存、怎么落地、怎么校验。
 *
 * 工作流型的形状是用户 2026-08-14 拍的板：**节点图 + 参数 + 提示词**，而且
 * **不许依赖我们自己的 AI** —— 用户拿他自己的 Claude 读 `/api/skills/<id>`
 * 也得能照着把图摆出来。指导型则是官方中文规则模块，启用后每轮按当前任务挑章节，
 * 不摆图、不生成。两类都以数据形式下发，不藏一发额外 LLM。
 *
 * 界面那三个入口：窄补全 / 面板 / 大库。
 */

// ---------------------------------------------------------------- 落地

/** 局部 id → 真 id。Skill 里写的是 `n1`/`src` 这种自己的名字，落地前统一换掉 */
type IdMap = Map<string, string>

const remapId = (map: IdMap, local: unknown): string => {
  const k = String(local ?? '')
  if (!map.has(k)) map.set(k, randomUUID())
  return map.get(k)!
}

/**
 * 把一条 Skill 的图纸变成能直接交给 `applyOps` 的一批 op。
 *
 * 做的只有三件事，一件都不涉及「理解」这张图：
 *
 * 1. **换 id。** 图纸里的 id 是局部名（`src`、`gen1`），两次落地要是用同一批 id，
 *    第二次就撞主键了。换成新 uuid，并且**边里的引用跟着换** —— 这是最容易漏的一步。
 * 2. **挪位置。** 图纸的坐标是相对的（左上角当原点），落地时整体平移到 `at`，
 *    否则每条 Skill 都摆在 (0,0)，第二次用就叠在第一次上面。
 * 3. **父子排序。** 分组节点必须先建，否则孩子的 `parentId` 指向一个还不存在的 id。
 *
 * 认不出来的 op 一律丢掉并记在 `dropped` 里 —— 图纸可能是别的版本存的，
 * 宁可少摆几个节点，也不能让整条 Skill 因为一个不认识的 op 全盘失败。
 */
export function instantiate(
  skill: Pick<Skill, 'graph' | 'params'>,
  at: { x: number; y: number } = { x: 0, y: 0 },
): { ops: GraphOp[]; dropped: string[] } {
  const raw = Array.isArray(skill.graph) ? skill.graph : []
  const map: IdMap = new Map()
  const dropped: string[] = []

  const adds = raw.filter((o): o is { op: 'addNode'; node: Record<string, unknown> } =>
    !!o && typeof o === 'object' && (o as { op?: string }).op === 'addNode'
    && typeof (o as { node?: unknown }).node === 'object' && (o as { node?: unknown }).node !== null)

  /* 原点：图纸自己的左上角。存的时候已经归过零，但手写的图纸未必，所以再算一次 */
  const xs = adds.map((o) => Number(o.node.x) || 0)
  const ys = adds.map((o) => Number(o.node.y) || 0)
  const dx = at.x - (xs.length ? Math.min(...xs) : 0)
  const dy = at.y - (ys.length ? Math.min(...ys) : 0)

  /* 先父后子。层数不会深（分组不嵌套分组），所以一轮一轮挑就够，不用真拓扑排序 */
  const ordered: typeof adds = []
  const pending = [...adds]
  const done = new Set<string>()
  for (let guard = 0; pending.length && guard < 200; guard++) {
    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i].node.parentId
      const parent = p === undefined || p === null ? null : String(p)
      if (parent && !done.has(parent) && pending.some((q) => String(q.node.id ?? '') === parent)) continue
      ordered.push(pending[i])
      done.add(String(pending[i].node.id ?? ''))
      pending.splice(i, 1)
    }
  }
  ordered.push(...pending) // 环或者指向图外的父节点：照原样摆，applyOps 会把 parentId 当普通字段收下

  const ops: GraphOp[] = []
  for (const o of ordered) {
    const n = o.node
    if (!isNodeType(n.type)) {
      dropped.push(`节点类型 ${String(n.type)} 这套部署里没有`)
      continue
    }
    const node: Partial<GraphNode> & { type: string } = {
      id: remapId(map, n.id),
      type: n.type, // 上面那道 isNodeType 已经把它收窄成 NodeType 了，String() 会把收窄丢掉
      name: typeof n.name === 'string' ? n.name : '',
      x: (Number(n.x) || 0) + dx,
      y: (Number(n.y) || 0) + dy,
      w: n.w === null || n.w === undefined ? null : Number(n.w),
      h: n.h === null || n.h === undefined ? null : Number(n.h),
      parentId: n.parentId ? remapId(map, n.parentId) : null,
      params: (n.params && typeof n.params === 'object' ? n.params : {}) as Record<string, unknown>,
    }
    ops.push({ op: 'addNode', node })
  }
  for (const o of raw) {
    if (!o || typeof o !== 'object') continue
    const op = o as { op?: string; edge?: Record<string, unknown> }
    if (op.op !== 'addEdge' || !op.edge) continue
    const src = String(op.edge.sourceId ?? '')
    const tgt = String(op.edge.targetId ?? '')
    /* 只连图纸里有的节点。连到外面去的边落地时没有对象，加了就是一条飘着的线 */
    if (!map.has(src) || !map.has(tgt)) {
      dropped.push(`边 ${src} → ${tgt} 的两头不都在这张图纸里`)
      continue
    }
    ops.push({
      op: 'addEdge',
      edge: {
        sourceId: map.get(src)!,
        targetId: map.get(tgt)!,
        sourceHandle: typeof op.edge.sourceHandle === 'string' ? op.edge.sourceHandle : 'out',
        targetHandle: typeof op.edge.targetHandle === 'string' ? op.edge.targetHandle : 'in',
      },
    })
  }
  return { ops, dropped }
}

// ---------------------------------------------------------------- 从画布存一条

/**
 * 把现在画布上的图**存成图纸**（Agent 的 `save_skill`、界面上的「保存为 Skill」）。
 *
 * 三样东西故意不带走，和 `ShareSnapshot` 的规矩一条不差（`types.ts` §Share 那段）：
 *
 * - **`refKind` / `refId`**：它们指着作者自己的资产和镜头。带走了，别人落地时
 *   要么一片 403，要么顺着引用摸到作者的定妆照。图纸要的是「这儿接一张角色参考图」
 *   这件事，不是「接张三那张」。
 * - **`data`**：里面是跑过的状态和产物指针。图纸是空的图，不是别人跑过的账。
 * - **绝对坐标**：整体归零到左上角，落地时再平移。
 *
 * 提示词和模型**留着** —— 那正是这条 Skill 的内容。
 */
export function graphFromFilm(filmId: string, only?: string[]): unknown[] {
  const all = nodes.list(filmId)
  const pick = only?.length ? all.filter((n) => only.includes(n.id)) : all
  if (!pick.length) return []
  const keep = new Set(pick.map((n) => n.id))
  const local = new Map<string, string>()
  pick.forEach((n, i) => local.set(n.id, `n${i + 1}`))
  const minX = Math.min(...pick.map((n) => n.x))
  const minY = Math.min(...pick.map((n) => n.y))
  const out: unknown[] = pick.map((n) => ({
    op: 'addNode',
    node: {
      id: local.get(n.id),
      type: n.type,
      name: n.name,
      x: Math.round(n.x - minX),
      y: Math.round(n.y - minY),
      w: n.w,
      h: n.h,
      parentId: n.parentId && keep.has(n.parentId) ? local.get(n.parentId) : null,
      params: n.params,
    },
  }))
  for (const e of edges.list(filmId)) {
    if (!keep.has(e.sourceId) || !keep.has(e.targetId)) continue
    out.push({
      op: 'addEdge',
      edge: {
        sourceId: local.get(e.sourceId),
        targetId: local.get(e.targetId),
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
      },
    })
  }
  return out
}

// ---------------------------------------------------------------- 校验

export interface SkillCheck {
  ok: boolean
  /** 这张图纸要建几个节点、其中几个能跑 */
  nodes: number
  runnable: number
  /** 拦路的问题：节点类型这套部署没有、模型下架了…… */
  problems: string[]
  /** 只是提醒，不拦：模型名对不上会落回默认值 */
  notes: string[]
  /** 全跑一遍大概几点。null = 算不出来（拉不到清单，或者图里没有花钱的节点） */
  points: number | null
}

type Discovery = Awaited<ReturnType<typeof discover>>

/**
 * 一个节点跑一次大概几点。
 *
 * **图片和视频不是一套算法**：图片看模型单价，视频得连时长一起算
 * （`params.ts` 里两种计费口径：按秒 pointRate 和一口价 fixedPoints）。
 * 全用 `imagePoints` 的话，视频模型根本不在图片渠道的价目里，一律回 null ——
 * 一条出片的 Skill 会报出个偏低到离谱的数，那比不报还坏。
 */
function nodePoints(d: Discovery, type: string, p: Record<string, unknown>, model: string) {
  // 清晰度一起传，理由见 imagePoints（卡上没填就是跟随影片设置，那一层调用方兜）
  if (type !== 'video') return imagePoints(d, model, typeof p.quality === 'string' ? p.quality : null)
  const m = d.videoModels.find((v) => v.id === model)
  // 时长没填 = 「按模型默认档」，照它报的第一档估，别自己兜 5 秒（同 agent.ts 的 estimate）
  const secs = Number(p.durationSeconds) > 0 ? Number(p.durationSeconds) : (m?.durations?.[0] ?? 0)
  // 清晰度一起传，理由同 run.ts：seedance 的单价按清晰度分档，不传就按最贵那档报
  const res = typeof p.resolution === 'string' ? p.resolution : (m?.defaults?.resolution ?? null)
  return m && secs > 0 ? videoPoints(m, secs, res) : null
}

/**
 * 这种节点会不会让人挑生成模型。
 *
 * 「能跑」和「会挑模型」是两件事：脚本卡和文本卡都能跑，但它们烧的是中转的 token，
 * 画布模型表（`/api/models`）里没有它们的位置。分不清的后果见下面 blank 那段。
 */
const picksModel = (spec: (typeof NODE_SPECS)[keyof typeof NODE_SPECS]) =>
  spec.params.some((p) => p.key === 'model')

/**
 * 这条 Skill 在**这套部署**上跑得起来吗、大概多少点。
 *
 * 为什么必须有这一步：
 * Skill 是长期存着的，而「有哪些模型、各自多少钱」是网关说了算而且会变
 * （CLAUDE.md「花钱这件事」）。一条去年存的图纸里写着一个已经下架的模型，
 * 落地时该是**落回默认值 + 告诉人一声**，不是报错，也不是悄悄跑一个别的模型。
 */
export async function check(skill: Pick<Skill, 'kind' | 'graph' | 'params' | 'guidance'>): Promise<SkillCheck> {
  const problems: string[] = []
  const notes: string[] = []
  if (skill.kind === 'guidance') {
    const modules = skill.guidance?.modules ?? []
    if (!modules.length) problems.push('这条指导型 Skill 没有规则模块')
    else notes.push(`启用后每轮按当前任务装入 ${modules.length} 个专业模块；引用本身不建节点、不生成、不扣点`)
    return { ok: !problems.length, nodes: 0, runnable: 0, problems, notes, points: 0 }
  }
  const raw = Array.isArray(skill.graph) ? skill.graph : []
  let count = 0
  let runnable = 0
  let blank = 0
  let points: number | null = null

  let d: Awaited<ReturnType<typeof discover>> | null = null
  try {
    d = await discover()
  } catch {
    notes.push('拉不到模型清单，模型名和点数这一轮没校验')
  }
  const known = new Set<string>(d ? [...d.imageModels, ...d.videoModels].map((m) => m.id) : [])

  for (const o of raw) {
    if (!o || typeof o !== 'object') continue
    const op = o as { op?: string; node?: Record<string, unknown> }
    if (op.op !== 'addNode' || !op.node) continue
    count++
    const type = String(op.node.type ?? '')
    if (!isNodeType(type)) {
      problems.push(`节点类型 ${type} 这套部署里没有`)
      continue
    }
    const spec = NODE_SPECS[type]
    if (spec?.runnable) runnable++
    const p = (op.node.params ?? {}) as Record<string, unknown>
    const model = typeof p.model === 'string' ? p.model : ''
    if (model && d && !known.has(model)) {
      notes.push(`模型 ${model} 现在不在清单里，落地时会落回这部片的默认模型`)
    }
    if (d && spec?.runnable && model && known.has(model)) {
      const per = nodePoints(d, type, p, model)
      if (typeof per === 'number') points = (points ?? 0) + per
    }
    /*
     * 没写死模型的，落地时用那部片的默认模型 —— 这儿没有片，估不出来。
     *
     * **只数「会挑模型」的那些**（2026-08-23）。脚本节点和文本节点也是 runnable，
     * 但它们跑的是中转 `config.llm`，画布模型表里根本没有它们的位置 ——
     * 一律计进 blank 的话，一条只有一张文本卡的 Skill 会被告知
     * 「有 1 个节点没写死模型，落地时跟这部片的默认模型走」，**那是假的**：
     * 它不跟片子的默认模型走，那个默认模型是出图模型，跟它无关。
     * 判据从 spec 的参数表读，不硬编码类型名 —— 下一个走中转的节点类型不用回来改这儿。
     */
    if (spec?.runnable && picksModel(spec) && !model) blank++
  }
  if (blank) {
    notes.push(`有 ${blank} 个节点没写死模型，落地时跟这部片的默认模型走，点数没把它们算进去`)
  }
  if (!count) problems.push('这条 Skill 的节点图是空的')
  return { ok: !problems.length, nodes: count, runnable, problems, notes, points }
}

// ---------------------------------------------------------------- 给 Agent 看的那一段

/**
 * 一条 Skill 变成 Agent 这一轮的任务书。
 *
 * 为什么要连**图纸的 op 原文**一起给它：芯片进来之后，它要么自己照图摆
 * （`apply_ops`，把这些 op 抄过去），要么调 `use_skill` 让我们摆。
 * 只给提示词的话，它会自己发明一张图 —— 那这条 Skill 存节点图就白存了。
 */
/* 导演（指导型）10-24 起不走这儿：它按标准 Skill 交出去（skill-text.ts guidanceAsText），她自己用 Skill / skill_file 读 */
export function briefForAgent(skill: Skill): string {
  const { ops } = instantiate(skill, { x: 0, y: 0 })
  /* null = 这行没有内容，去掉；'' = **故意留的空行**。
     两个都写成 '' 的话，最后那道 filter 会把段落之间的空行一起吃掉，
     整段挤成一坨 —— 提示词和「不要自己另画一张图」那句就糊在一起了 */
  const lines: (string | null)[] = [
    `用户挂了一条 Skill：**${skill.name}**（/${skill.slug}）`,
    skill.blurb ? `一句话：${skill.blurb}` : null,
    /* 三字段契约（types.ts 的 Skill）。
       这三栏是**给执行者看的接口**：
       `needs` 让它知道开跑之前该问用户要什么（而不是拿空参考图硬跑，钱照扣），
       `yields` 让它知道跑完拿什么去接下一步。空的就整行不出现 —— 别给它编。 */
    skill.scenario ? `什么时候用：${skill.scenario}` : null,
    skill.needs ? `**开跑之前要先有**：${skill.needs}` : null,
    skill.yields ? `跑完会拿到：${skill.yields}` : null,
    '',
    '这条 Skill 的提示词（照它做，不要另起一套）：',
    skill.prompt,
    '',
    `它自带一张 ${ops.length} 条 op 的节点图。**直接调 use_skill 把图摆下来**，`,
    '摆完再按提示词填内容、跑节点。不要自己重新设计一张图 —— 图纸就是这条 Skill 的主体。',
  ]
  if (skill.params && Object.keys(skill.params).length) {
    lines.push('', `它带的参数默认值：${JSON.stringify(skill.params)}`)
  }
  return lines.filter((l): l is string => l !== null).join('\n')
}

// ---------------------------------------------------------------- 内置那批

/**
 * 17 条玩法上架成内置 Skill。
 *
 * 每条上架成「一个图片节点 + 预置提示词」的一步图纸 —— 玩法本来就是这个形状：
 * 一段预置提示词 + 一张源图。
 */
function builtinCategory(group: string | null): SkillCategory {
  if (group === '分镜叙事') return '专业影视'
  if (group === '空间与机位') return '专业影视'
  if (group === '质感调节') return '自媒体创作'
  if (group === '设定图') return '动漫游戏'
  return '通用技能'
}

/**
 * 三字段契约里的「要你给什么」，从玩法自己的 `inputRequirement` 现算。
 *
 * 这一栏**不是文案，是闸**：`image` 那几条没有源图就该被拦住，
 * `prompt_or_image` 那几条没图时走的是 `promptNoRef` 那一版
 * （理由在 `playbooks.ts`：不换的话「以参考图为唯一依据」指向空气，图跑偏、钱照扣）。
 * 写清楚了，执行者才会在开跑之前问用户要图，而不是拿空附件硬跑一次。
 */
function builtinNeeds(p: Playbook): string {
  const head = p.inputRequirement === 'image'
    ? '必须先接一张源图 —— 没有源图这条跑不了。'
    : p.inputRequirement === 'prompt_or_image'
      ? '源图可给可不给：给了就以它为准，不给就纯文生。'
      : '不用源图，直接跑。'
  // placeholder 是提示词框里那句灰字（playbooks.ts），正好就是「这一栏该填什么」
  return p.placeholder ? `${head}想指定内容就在提示词后面补一句，比如：${p.placeholder}` : head
}

/** 「产出什么」。玩法都是一步出一张图，画幅和清晰度是玩法自己锁死的，照实写 */
function builtinYields(p: Playbook): string {
  const bits = ['一张图']
  if (p.ratio) bits.push(p.ratio.default)
  if (p.resolution) bits.push(p.resolution.default)
  return `${bits.join(' · ')}。落成画布上一个图片节点，可以直接接下一步。`
}

/**
 * 一条玩法上架成图纸时，那个图片节点身上该写什么。
 *
 * **不自己拼** —— 直接问玩法那边要（`playbookPatch`）。这儿原本手拼了一份
 * `{ playbook, prompt, resolution, aspectRatio }`，三个键错了三样：
 * `playbook` 是 `data` 的键不是 `params` 的（运行期在 `run.ts` 从 `node.data` 读）、
 * 清晰度那个键叫 `quality`、还漏了 `promptMode: 'manual'`。
 * 前两个会被 `validateParams` 挡在 `applyOps` 门口（17 条全 400），
 * 第三个更阴：默认是 `auto`，也就是预置好的模板提示词**运行时被忽略**、改去自动拼接。
 *
 * `data` 那一半（`playbook` / `playbookLabel` / 芯片那几个键）**故意不带** ——
 * `instantiate` 和 `graphFromFilm` 都把 `data` 剔掉，理由在它们注释里
 * （图纸是空的图，不是别人跑过的账）。所以图纸落地长出来的是一张
 * 提示词已经填好的普通出图卡，不带玩法芯片。
 */
function builtinNodeParams(p: Playbook): Record<string, unknown> {
  // draft: true —— 两块故事板的 inputRequirement 是 `prompt`，不给这个会被那道
  // 「必须先写一句要演什么」拦住。跟画布上挑玩法一样：卡先落下来，话在卡上补
  return playbookPatch(p, { draft: true }, null).params
}

/** 内置玩法 Skill 的三段文字。seed 和下面的 refreshBuiltinText 共用这一份，两边不会写出两样 */
function builtinText(p: (typeof PLAYBOOKS)[number]): { blurb: string; scenario: string; prompt: string } {
  return {
    blurb: p.blurb,
    // hint 本来就是「这个玩法什么时候用、换来什么」那一句，正好是使用场景，不用另写
    scenario: p.hint,
    // 长的那句给人看，玩法自己的模板留在 params.prompt 里原样送出去
    prompt: [p.hint, '', '这条玩法的模板提示词已经写在节点参数里，直接跑；',
      p.placeholder ? `补充说明填在提示词后面。输入要求：${p.inputRequirement}` : ''].join('\n').trim(),
  }
}

/**
 * 内置玩法的说明文字跟着代码走。
 *
 * `seedBuiltins` 见到已有的 slug 就跳过，所以 `playbooks.ts` 里改了说明（例如 2026-10-07 那次改写），
 * 活库里那 17 条还是第一次上架时的旧字 —— 画布上 Skill 卡、Agent 读到的都是旧的。
 * 这里和 `repairBuiltins` 的判据不一样、而且可以不一样：那边动的是图纸（用户摆出来就在用的东西），
 * 只修坏的；这边只动 blurb / scenario / prompt 三段文字，行是系统的（builtin、没有主人），
 * 文字本来就该和代码一致。改动走 `skills.update`，旧版进 `skill_versions`，回得去。
 */
function refreshBuiltinText(): number {
  let changed = 0
  for (const p of PLAYBOOKS) {
    const cur = skills.bySlug(p.id)
    if (!cur || !cur.builtin) continue
    const next = builtinText(p)
    if (cur.blurb === next.blurb && cur.scenario === next.scenario && cur.prompt === next.prompt) continue
    skills.update(cur.id, next, '说明文字跟上 playbooks.ts')
    changed++
  }
  if (changed) console.log(`[skill] ${changed} 条内置玩法的说明文字跟上代码（旧版已进 skill_versions）`)
  return changed
}

/**
 * 把已经上架的内置 Skill 里**摆不出来的图纸**修回去。
 *
 * 光改 `builtinNodeParams` 治不了活库：`hasSlug` 见到已有的 slug 就跳过，
 * 于是 17 条错的图纸原样躺在库里。而它们错得完全不出声 ——
 * 症状是用户点一条内置 Skill 得到 400，或者（`promptMode` 那一档）
 * 摆下来的卡看着好好的、跑出来的图跟玩法没关系。
 *
 * 判据不是「跟现在算出来的不一样」而是**「过不了 `validateParams`」**：
 * 前者会在以后每次改提示词时静默重写用户已经在用的图纸，
 * 后者只碰真的坏掉的行。改动走 `skills.update`，旧版进 `skill_versions`，回得去。
 */
function repairBuiltins(): number {
  let fixed = 0
  for (const p of PLAYBOOKS) {
    const cur = skills.bySlug(p.id)
    if (!cur || !cur.builtin) continue
    const graph = Array.isArray(cur.graph) ? cur.graph : []
    const broken = graph.some((o) => {
      const op = o as { op?: string; node?: { type?: unknown; params?: unknown; name?: unknown } }
      if (op.op !== 'addNode' || !op.node || !isNodeType(op.node.type)) return false
      const ps = (op.node.params ?? {}) as Record<string, unknown>
      // 名字也算坏：拼了 suffix 的那 9 条在画布上叫「故事板 · 故事板」
      return !validateParams(op.node.type, ps).ok || ps.promptMode !== 'manual'
        || op.node.name !== p.label
    })
    if (!broken) continue
    const params = builtinNodeParams(p)
    const next = graph.map((o) => {
      const op = o as { op?: string; node?: Record<string, unknown> }
      if (op.op !== 'addNode' || !op.node) return o
      return { ...op, node: { ...op.node, name: p.label, params } }
    })
    skills.update(
      cur.id,
      { graph: next },
      '修图纸：playbook→data、resolution→quality、补 promptMode、名字去掉重复的 suffix',
    )
    fixed++
  }
  if (fixed) console.log(`[skill] 修好 ${fixed} 条内置 Skill 的图纸参数（旧版已进 skill_versions）`)
  return fixed
}

/**
 * 官方指导型 Skill 不是那 17 条玩法之一。它没有图纸，靠 kind 分支把中文专业规则
 * 按当前任务装进 Agent；规则修订号变化时推进一版，避免活库永远停在第一次 seed 的内容。
 */
function seedFilmDirector(): number {
  const id = 'builtin-film-director'
  const cover = 'https://higgsfield.ai/cdn-cgi/image/fit=cover,format=webp,width=1200,height=675,quality=82/'
    + 'https://d2ol7oe51mr4n9.cloudfront.net/content_user_id/cced503f-0f9d-43d1-994a-da2ed3de53ce.png'
  const preferred = skills.bySlug('film-director')
  const current = skills.get(id) ?? (preferred?.builtin ? preferred : null)
  // 用户如果早就占了 /film-director，不能覆盖他的内容；官方项退到一个稳定的备用 slug。
  const slug = current?.slug ?? (!preferred ? 'film-director' : skills.claimSlug('popxtv-film-director'))
  const base = {
    name: 'HELL GRIND',
    blurb: '用高压现场与连续性检查推进影视任务',
    scenario: '剧本拆解、角色表演、静帧美术、镜头设计、视频生成、连续性检查和局部返工。',
    needs: '直接描述这次要完成或检查的内容；有参考素材、指定模型、预算和时长时一并提供。',
    yields: '更可执行的制作决定、提示词、画布操作与验收结论；引用本身不会自动生成内容。',
    category: '专业影视' as const,
    output: 'guidance' as const,
    prompt: '以 HELL GRIND 的导演方法处理当前任务：先理解现场和限制，再调用 PopxTV 已有能力执行，并用实际结果验收。',
    graph: [] as unknown[],
    params: {},
    guidance: FILM_DIRECTOR_GUIDANCE,
  }
  if (!current) {
    skills.create({
      id, slug, ownerSub: null, kind: 'guidance', ...base,
      cover, visibility: 'public', builtin: 1,
    })
    return 1
  }
  if (current.kind === 'guidance' && current.guidance?.revision === FILM_DIRECTOR_GUIDANCE.revision) return 0
  skills.update(current.id, { kind: 'guidance', cover, ...base }, `HELL GRIND 官方指导升级到 r${FILM_DIRECTOR_GUIDANCE.revision}`)
  return 0
}

/** Seed the second official director guidance Skill below HELL GRIND. */
function seedCullyHillBoysDirector(): number {
  const id = 'builtin-cully-hill-boys-director'
  const cover = 'https://higgsfield.ai/cdn-cgi/image/fit=cover,format=webp,width=1200,height=630,quality=85/'
    + 'https://d2ol7oe51mr4n9.cloudfront.net/user_3GNcyaSCltezE7ot4WtRdn0jfo0/75d860f8-6dde-45d6-ae81-756ddbfe563e.jpg'
  const preferred = skills.bySlug('cully-hill-boys')
  const current = skills.get(id) ?? (preferred?.builtin ? preferred : null)
  const slug = current?.slug ?? (!preferred ? 'cully-hill-boys' : skills.claimSlug('popxtv-cully-hill-boys'))
  const base = {
    name: 'CULLY HILL BOYS',
    blurb: '用群像动作喜剧与节拍驱动方法推进影视任务',
    scenario: '三人群像、城市犯罪喜剧、追逐冲突、音乐节拍、关系化学反应和连续性检查。',
    needs: '描述人物目标、场景空间、动作节拍、声音/音乐意图和需要验收的连续性；有参考素材、模型和时长时一并提供。',
    yields: '可执行的群像镜头、节拍表、表演提示、画面/声音设计与具体验收结论；引用本身不会自动生成内容。',
    category: '专业影视' as const,
    output: 'guidance' as const,
    prompt: '以 CULLY HILL BOYS 的群像动作喜剧方法处理当前任务：先锁定人物目标、城市空间和节拍，再调用 PopxTV 已有能力执行，并用实际结果验收。',
    graph: [] as unknown[],
    params: {},
    guidance: CULLY_HILL_BOYS_GUIDANCE,
  }
  if (!current) {
    skills.create({ id, slug, ownerSub: null, kind: 'guidance', ...base, cover, visibility: 'public', builtin: 1 })
    return 1
  }
  if (current.kind === 'guidance' && current.guidance?.revision === CULLY_HILL_BOYS_GUIDANCE.revision) return 0
  skills.update(current.id, { kind: 'guidance', cover, ...base }, `CULLY HILL BOYS 官方指导升级到 r${CULLY_HILL_BOYS_GUIDANCE.revision}`)
  return 0
}



/**
 * 下架的内置导演。
 *
 * - 2026-09-22 那三条 MV 导演（RHYTHM / URBAN / PERFORMANCE）。
 * - 2026-09-23 上架的七位导演（自动 / TVC广告 / 悬疑短剧 / 口播带货 / 动画剧情 / 纪录片 / 卡点MV）：
 *   原先是按题材写的指导型 Skill，挂在 Skill 下拉里。09-27 导演分镜做成了独立模式
 *   （模式菜单第三格、空态角色转轮、独立的 agent），这七位就从指导型 Skill 里撤掉，
 *   换成 director-mode.ts 里的七位导演角色。
 *   Skill 下拉只剩用户自己做的 HELL GRIND / CULLY HILL BOYS（用户 2026-09-27：「只保留那 2 个我之前做的」）。
 */
const RETIRED_DIRECTOR_IDS = [
  'builtin-rhythm-mv-director', 'builtin-urban-mv-director', 'builtin-performance-director',
  'builtin-auto-director', 'builtin-tvc-director', 'builtin-suspense-director', 'builtin-spoken-sales-director',
  'builtin-animation-director', 'builtin-documentary-director', 'builtin-beat-mv-director',
]

function retireDirectorGuidanceSkills(): void {
  for (const id of RETIRED_DIRECTOR_IDS) {
    if (skills.removeBuiltin(id)) console.log(`[skill] 下架内置导演 ${id}`)
  }
}

export function seedBuiltins(): { added: number; total: number } {
  let added = 0
  for (const p of PLAYBOOKS) {
    const slug = p.id
    if (skills.hasSlug(slug)) continue
    const params = builtinNodeParams(p)
    skills.create({
      id: randomUUID(),
      slug,
      ownerSub: null,
      kind: 'workflow',
      name: p.label,
      ...builtinText(p),
      needs: builtinNeeds(p),
      yields: builtinYields(p),
      cover: null,
      category: builtinCategory(p.group),
      output: 'image',
      graph: [{
        op: 'addNode',
        /*
         * 名字就是玩法名，**不拼 `suffix`**。`suffix` 是「接在源节点名后面」的那一截
         * （`playbooks.ts` 那条落新卡的路：`${源节点名}·${suffix}`），
         * 图纸落地这一刻还没有源节点，拼上去就变成玩法名跟自己重复一遍 ——
         * 17 条里 9 条这样（`故事板 · 故事板`、`产品三视图 · 产品三视图`）。
         */
        node: { id: 'gen', type: 'image', name: p.label, x: 0, y: 0, params },
      }],
      params: p.ratio ? { aspectRatio: p.ratio.default } : {},
      guidance: null,
      visibility: 'public',
      builtin: 1,
    })
    added++
  }
  added += seedFilmDirector()
  added += seedCullyHillBoysDirector()
  // PopxTV 自己写的官方文字型（10-17：Seedance 2.5 写法 / 一镜到底长镜头 / 提示词诊断），排在两位官方指导后面，见 official-text-skills.ts
  added += seedOfficialTextSkills()
  // 开源许可的第三方 Skill（10-21 起：漫剧老李打戏那套，MIT 原样用），排在官方文字型和 MiniMax 中间，见 oss-skills.ts
  added += seedOssSkills()
  // MiniMax H3 官方仓库那 9 条（文字型，排在上面那几条后面），见 minimax-skills.ts
  added += seedMinimaxSkills()
  retireDirectorGuidanceSkills()
  repairBuiltins()
  refreshBuiltinText()
  return { added, total: skills.countBuiltin() }
}
