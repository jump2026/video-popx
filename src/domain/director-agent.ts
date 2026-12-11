import { randomUUID } from 'node:crypto'
import { canvases, edges, films, nodes } from '../db/index.ts'
import { AGENT_TOOLS, type AgentCtx, type AgentPromptCard, type AgentTool } from './agent.ts'
import { ToolPreflightError } from './tool-execution.ts'
import { applyOps, type GraphOp } from './graph.ts'
import {
  DIRECTOR_SYSTEM, directorRoles, directorSessions, DEFAULT_ROLE_ID, HIDDEN_SKILLS, ROLE_DESC_MAX, ROLE_NAME_MAX, ROLE_RULES_MAX,
} from './director-mode.ts'

/*
 * 导演分镜的 Agent：工具表 + 系统提示 + 每轮的任务输入。
 *
 *  - `Skill`：每条用户消息挂着导演角色那条 skill，第一轮先装进来，同一会话第二轮不再装。
 *  - `create_video_node`：参数 prompt / reference_nodes / resolution / duration_sec / title /
 *    ai_model / aspect_ratio / sound，**只建不跑**；返回节点号、没在跑、怎么开跑、怎么引用 + 一段 JSON。
 *  - `show_optimized_prompts`：{items:[{node_key?, optimized_prompt}]} → {"status":"accepted","count":N,"canvas_id":…}；
 *    卡片上的「应用该提示词 / 全部应用 / 重新生成」是前端做的，这件工具本身不写节点。
 *  - `get_node_details {node_keys:[…]}`（回一段英文 + agent_task_params）、
 *    `update_video_node {node_key, duration_sec, prompt}`（回改了哪几项、没在跑）、
 *    `handoff {agent_name, prompt}`（交接卡两颗：继续在这里对话 / 使用自由创作继续）。
 *  - `save_skill_biz {biz_type:2, name, description, markdown_content}`：存自定义角色，skill_uuid 用来改。
 *  - `ask_human`、找节点的 list_nodes：借自由创作现成的。
 *  - 系统提示词 director-skills/system.md：职责三条、交付形式、几个默认约定。
 */

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const nullable = (type: string) => ({ type: [type, 'null'] })

function filmOf(ctx: AgentCtx) {
  const id = ctx.session.filmId
  const f = id ? films.get(id) : null
  if (!f) throw new Error('这条会话还没绑定画布')
  return f
}
function canvasOf(ctx: AgentCtx, filmId: string): string {
  const id = ctx.session.canvasId
  const c = id ? canvases.get(id) : null
  return c && c.filmId === filmId ? c.id : canvases.defaultId(filmId)
}
function roleOf(ctx: AgentCtx) {
  const d = directorSessions.get(ctx.session.id)
  return directorRoles.get(ctx.user.sub, d?.roleId ?? DEFAULT_ROLE_ID) ?? directorRoles.get(ctx.user.sub, DEFAULT_ROLE_ID)!
}
/** {{node_key}} → 画布上的节点（本片、本画布） */
function nodeOn(filmId: string, cid: string, key: string) {
  const id = key.trim().replace(/^\{\{\s*|\s*\}\}$/g, '').replace(/^node:\s*/, '')
  const n = id ? nodes.get(id) : null
  return n && n.filmId === filmId && (n.canvasId ?? cid) === cid ? n : null
}
const REF_TYPES = new Set(['image', 'upload', 'video', 'audio'])

/**
 * 提示词里引用节点写 {{v-xxx}} 或 {{ node:v-xxx }}（Panorama720 除外）；
 * 画布的令牌是 {{Node <id>}}（mentions.ts）。原样落进节点，送给模型的就是一串 id。
 * 这里把指得着的换成 {{Node <id>}}，并交出被引用的节点 —— 前端「应用」时会把这些节点连成参考线。
 */
function ourMentions(prompt: string, filmId: string, cid: string): { prompt: string; refs: string[] } {
  const refs: string[] = []
  const out = prompt.replace(/\{\{\s*(?:node:\s*)?([\w-]+)\s*\}\}/g, (all, key: string) => {
    if (key === 'Panorama720') return all
    const n = nodeOn(filmId, cid, key)
    if (!n || !REF_TYPES.has(n.type)) return all
    if (!refs.includes(n.id)) refs.push(n.id)
    return `{{Node ${n.id}}}`
  })
  return { prompt: out, refs }
}

/** get_node_details 的回包：画布上每个节点的名字、类型、状态和已存的生成参数（参数表用我们节点上的键） */
function nodeDetailsText(ns: { id: string; name: string; type: string; params: Record<string, unknown>; ran: boolean }[], cid: string): string {
  const head = `Canvas ${cid} has ${ns.length} node${ns.length === 1 ? '' : 's'}.\nRefer to nodes by node_key; in prompts and parameters write them as {{node_key}}.\n`
  return head + ns.map((n) => {
    const p = n.params
    const saved: Record<string, unknown> = {}
    for (const [k, v] of [['model', p.model], ['modeType', p.modeType], ['prompt', p.prompt], ['ratio', p.aspectRatio], ['resolution', p.resolution],
      ['duration', p.durationSeconds], ['enableSound', p.enableSound]] as const) if (v !== undefined && v !== null && v !== '') saved[k] = v
    return `\nnode_key=${n.id}\n  name: ${n.name || n.type}\n  type: ${n.type}\n`
      + `  ${n.ran ? 'status: generated' : 'status: not started (run it with run_node on this node_key)'}\n`
      + `  agent_task_params (saved generation inputs):\n` + JSON.stringify(saved, null, 2).split('\n').map((l) => '    ' + l).join('\n')
  }).join('\n')
}

const VIDEO_PARAM_NOTE = '生成参数（分辨率、时长、画幅、模型、是否出声）走各自的参数，不写进提示词正文。'

const DIRECTOR_OWN_TOOLS: AgentTool[] = [
  {
    name: 'get_node_details',
    parallel: true,
    description: 'Read canvas nodes by node_key: name, type, whether it has been generated, and the saved generation inputs (prompt, model, ratio, resolution, duration, sound). Read the target node before optimizing its own prompt.',
    parameters: {
      type: 'object',
      properties: { node_keys: { type: 'array', items: { type: 'string' }, description: 'node_key 列表，一次可以读多张' } },
      required: ['node_keys'],
      additionalProperties: false,
    },
    async run(a, ctx) {
      const film = filmOf(ctx)
      const cid = canvasOf(ctx, film.id)
      const keys = Array.isArray(a.node_keys) ? a.node_keys.map(String) : []
      const found = keys.map((k) => nodeOn(film.id, cid, k)).filter((n): n is NonNullable<typeof n> => Boolean(n))
      if (!found.length) throw new Error(`当前画布上没有这些节点：${keys.join('、')}`)
      return nodeDetailsText(found.map((n) => ({ id: n.id, name: n.name, type: n.type, params: n.params, ran: Boolean(n.data?.run) })), cid)
    },
  },
  {
    name: 'Skill',
    description: 'Returns the full text of a skill from <available_skills>. At the start of a directing task, first load the director persona attached to the user\'s message; one already loaded earlier in this conversation need not be loaded again. Only use names from that list; never invent or guess one.',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false },
    parallel: true,
    async run(a, ctx) {
      const r = directorRoles.bySkill(ctx.user.sub, str(a.name))
      if (!r) return { error: `Skill not found: ${str(a.name)}` }
      return { name: r.skill, content: r.rules }
    },
  },
  {
    name: 'create_video_node',
    description:
      'Adds a video node to the canvas but does not start generation. Laying out planned shots means exactly this by default: every shot becomes a node that is set up yet not run, the user looks it over and edits it, and 自由创作 then runs it. '
      + '一句话分镜用它把每一镜落成一张待运行的视频卡；不运行、不花点数。'
      + 'prompt 写这一镜的成品提示词，引用画布素材用 {{node_key}}，并把这些 node_key 列进 reference_nodes。'
      + VIDEO_PARAM_NOTE
      + 'resolution 默认 720p；ai_model 只在用户明确指定时填，否则 null 用默认模型。',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '这一镜的成品提示词' },
        reference_nodes: { type: 'array', items: { type: 'string' }, description: '参考素材节点的 node_key（图片 / 视频 / 音频）；没有就空数组' },
        title: nullable('string'),
        duration_sec: { type: ['number', 'null'], description: '目标时长（秒）；null 或 -1 交给后端按模型自动选，用户明确要求才设' },
        resolution: { type: ['string', 'null'], description: '720p / 1080p …，默认 720p' },
        aspect_ratio: { type: ['string', 'null'], description: '16:9 / 9:16 …；用户没说就 null' },
        ai_model: { type: ['string', 'null'], description: '模型 id；只有用户明确指定才填' },
        sound: { type: ['boolean', 'null'], description: '是否生成音频；null 用默认（开），用户明确要静音才 false' },
        need_bgm: { type: ['boolean', 'null'], description: '要不要背景音乐；默认 false（不加），用户明确要才 true' },
      },
      required: ['prompt', 'reference_nodes', 'title', 'duration_sec', 'resolution', 'aspect_ratio', 'ai_model', 'sound', 'need_bgm'],
      additionalProperties: false,
    },
    mutates: true,
    async run(a, ctx) {
      const film = filmOf(ctx)
      const cid = canvasOf(ctx, film.id)
      const raw = str(a.prompt).trim()
      if (!raw) throw new Error('prompt 是空的')
      const { prompt, refs: inline } = ourMentions(raw, film.id, cid)
      const listed = Array.isArray(a.reference_nodes) ? a.reference_nodes.map(String) : []
      for (const id of inline) if (!listed.includes(id)) listed.push(id)
      a = { ...a, reference_nodes: listed }
      const refs = (Array.isArray(a.reference_nodes) ? a.reference_nodes : []).map((k) => nodeOn(film.id, cid, String(k)))
      const missing = (Array.isArray(a.reference_nodes) ? a.reference_nodes : []).filter((_k, i) => !refs[i] || !REF_TYPES.has(refs[i]!.type))
      if (missing.length) throw new Error(`reference_nodes 里这些不是当前画布上的图片 / 视频 / 音频节点：${missing.join('、')}`)
      const id = randomUUID()
      /*
       * need_bgm 默认 false 时在提示词末尾补一句「 No BGM」——
       * 模型自己会配乐，不写就常常带一段。用户要配乐（need_bgm=true）就不补。
       */
      const finalPrompt = a.need_bgm === true || /\bNo BGM\s*$/i.test(prompt) ? prompt : prompt + ' No BGM'
      const params: Record<string, unknown> = { prompt: finalPrompt, promptMode: 'manual' }
      const dur = Number(a.duration_sec)
      if (Number.isFinite(dur) && dur > 0) params.durationSeconds = Math.round(dur)
      params.resolution = str(a.resolution).trim() || '720p'
      // 建出来的卡默认 16:9、声音开
      params.aspectRatio = str(a.aspect_ratio).trim() || '16:9'
      if (str(a.ai_model).trim()) params.model = str(a.ai_model).trim()
      params.enableSound = a.sound === false ? 'off' : 'on'
      const ops: GraphOp[] = [{
        op: 'addNode',
        node: { id, type: 'video', name: str(a.title).trim().slice(0, 40) || '', params },
        ...(refs[0] ? { near: refs[0].id } : {}),
      }]
      for (const r of refs) if (r) ops.push({ op: 'addEdge', edge: { sourceId: r.id, targetId: id } })
      applyOps(film.id, ops, { canvasId: cid })
      // 回包：一句英文 + 一段 JSON
      return `Video node node_key=${id} is set up but not running (task_id: N/A). Start it with run_node on this node_key; older tool tables name it run_generate_video. In later steps refer to it as {{${id}}}.\n`
        + JSON.stringify({ node_key: id, node_type: 'video', canvas_id: cid, async_poll: false })
    },
  },
  {
    name: 'update_video_node',
    description:
      'Update an existing VIDEO node\'s prompt or generation params without running it. '
      + '改一张已有视频卡的提示词或生成参数（时长、分辨率、画幅、名字）。用户明确说「写进去 / 存到节点 / 把时长改成…」时才用；'
      + '只是要优化提示词就用 show_optimized_prompts 出卡，让用户在卡上点应用。不运行节点。不改的字段传 null。',
    parameters: {
      type: 'object',
      properties: {
        node_key: { type: 'string' },
        prompt: nullable('string'),
        duration_sec: nullable('number'),
        resolution: nullable('string'),
        aspect_ratio: nullable('string'),
        title: nullable('string'),
      },
      required: ['node_key', 'prompt', 'duration_sec', 'resolution', 'aspect_ratio', 'title'],
      additionalProperties: false,
    },
    mutates: true,
    async run(a, ctx) {
      const film = filmOf(ctx)
      const cid = canvasOf(ctx, film.id)
      const n = nodeOn(film.id, cid, str(a.node_key))
      if (!n) throw new Error(`当前画布上没有节点 ${str(a.node_key)}`)
      if (n.type !== 'video') throw new Error(`「${n.name || n.id}」不是视频节点`)
      const params: Record<string, unknown> = {}
      const extra: GraphOp[] = []
      if (str(a.prompt).trim()) {
        const m = ourMentions(str(a.prompt).trim(), film.id, cid)
        params.prompt = m.prompt
        params.promptMode = 'manual'
        const have = new Set(edges.incoming(n.id).map((e) => e.sourceId))
        for (const id of m.refs) if (!have.has(id)) extra.push({ op: 'addEdge', edge: { sourceId: id, targetId: n.id } })
      }
      const dur = Number(a.duration_sec)
      if (a.duration_sec !== null && Number.isFinite(dur) && dur > 0) params.durationSeconds = Math.round(dur)
      if (str(a.resolution).trim()) params.resolution = str(a.resolution).trim()
      if (str(a.aspect_ratio).trim()) params.aspectRatio = str(a.aspect_ratio).trim()
      const patch: Record<string, unknown> = {}
      if (Object.keys(params).length) patch.params = params
      if (str(a.title).trim()) patch.name = str(a.title).trim().slice(0, 40)
      if (!Object.keys(patch).length) return `No changes to apply on node node_key=${n.id}.`
      applyOps(film.id, [...extra, { op: 'updateNode', id: n.id, patch }], { canvasId: cid })
      // 回包：改了哪几项 + 没在跑 + 一段 JSON
      const KEY: Record<string, string> = { prompt: 'prompt', durationSeconds: 'duration', resolution: 'resolution', aspectRatio: 'ratio' }
      const updated = [...Object.keys(params).map((k) => KEY[k]).filter(Boolean), ...(patch.name ? ['title'] : [])]
      return `Node node_key=${n.id}: changed ${updated.join(', ')}. The new parameters are saved and nothing has started; run it with run_node on this node_key.\n`
        + JSON.stringify({ node_key: n.id, canvas_id: cid, updated, async_poll: false })
    },
  },
  {
    name: 'show_optimized_prompts',
    description:
      'Presents optimized prompts to the user as prompt cards. Give node_key only for a prompt that belongs to an existing node and is meant to become that node\'s own prompt (this includes nodes you just made with create_video_node); the card then gets Apply and Regenerate for that node. For every other prompt node_key is null. Once called, don\'t restate the prompts in your reply.',
    parameters: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              node_key: nullable('string'),
              optimized_prompt: { type: 'string' },
            },
            required: ['node_key', 'optimized_prompt'],
            additionalProperties: false,
          },
        },
      },
      required: ['items'],
      additionalProperties: false,
    },
    async run(a, ctx) {
      const film = filmOf(ctx)
      const cid = canvasOf(ctx, film.id)
      const raw = Array.isArray(a.items) ? a.items : []
      const cards: AgentPromptCard[] = []
      const seen = new Set<string>()
      /* node_key 给了空串就退回让它重发（界面上留一行失败）。空串多半是「本想绑节点、忘了填」—— 当成没给混过去，卡上就少了应用 / 重新生成，人却看不出为什么 */
      raw.slice(0, 12).forEach((it, i) => {
        const k = it && typeof it === 'object' ? (it as { node_key?: unknown }).node_key : undefined
        if (typeof k === 'string' && !k.trim()) {
          throw new ToolPreflightError(`items[${i}].node_key 给了空串：要绑节点就填那个节点的 node_key，不绑就填 null。改好了马上重发 show_optimized_prompts，别就此收尾、也别把提示词改写进回复里`)
        }
      })
      for (const it of raw.slice(0, 12)) {
        const o = (it && typeof it === 'object' ? it : {}) as { node_key?: unknown; optimized_prompt?: unknown }
        const raw = str(o.optimized_prompt).trim()
        if (!raw) continue
        const { prompt, refs } = ourMentions(raw, film.id, cid)
        const n = str(o.node_key).trim() ? nodeOn(film.id, cid, str(o.node_key)) : null
        // 同一张卡只留第一条（按 node_key 去重，行为同规格）
        if (n && seen.has(n.id)) continue
        if (n) seen.add(n.id)
        cards.push({ title: null, prompt, nodeId: n?.id ?? null, nodeName: n ? (n.name || null) : null, written: false, ...(refs.length ? { refs } : {}) })
      }
      if (!cards.length) throw new Error('items 里没有一条能交的提示词')
      return { status: 'accepted', count: cards.length, canvas_id: cid, promptCards: cards }
    },
  },
  {
    name: 'handoff',
    description:
      'Hand the request back to 自由创作 (the main agent), which can run nodes and generate images / videos / audio. '
      + 'Use it when the user wants the planned shots generated, or asks for anything outside directing (editing, voice-over, image generation). '
      + '`prompt` is the self-contained instruction the main agent should start with, in the user\'s language, naming the node_keys it should act on — it cannot see this conversation. '
      + 'Call this tool ALONE, with nothing else in parallel; then stop — the switch only happens once the user taps it on a card.',
    parameters: {
      type: 'object',
      properties: {
        agent_name: { type: 'string', enum: ['popxtv_agent_copilot'], description: 'Target agent: popxtv_agent_copilot (自由创作).' },
        prompt: { type: 'string' },
      },
      required: ['agent_name', 'prompt'],
      additionalProperties: false,
    },
    halts: true,
    async run(a, ctx) {
      const prompt = str(a.prompt)
      ctx.emit({ type: 'handoff', handoff: { mode: 'omni', prompt, reason: '' } })
      // prompt 回给模型的同时也给回放用（刷新后交接卡靠它重新摆出来）
      return { 已请求切换: '自由创作', prompt, 说明: '卡片已摆在用户面前，他点「换到自由创作」才会切过去；这一轮到此为止。' }
    },
  },
  {
    name: 'save_skill_biz',
    /*
     * save_skill_biz {biz_type:2, name, description, markdown_content}
     * → {"namespace":…,"version":"1.0.0","name":…,"bizType":2,"resultType":2,"createdAt":…,"skillUuid":…,"skillKey":…}。
     * 调之前它先用 Skill 装 custom-director-builder-0（那份写的是怎么问、怎么写、确认后再存）。
     * 改一位用 skill_uuid。
     */
    description:
      'Save a director role as the user\'s own skill (biz_type 2 = director role). '
      + '把一位导演角色存成用户自己的 Skill（导演分镜的「自定义角色」）。先按 custom-director-builder 那份 Skill 的流程问清、写好 markdown_content，用户确认或明确要求直接保存后再调用。'
      + '修改用户自己的某一位时传 skill_uuid（只能改用户自己的）；新建传 null。存好后它会出现在导演角色转轮里。',
    parameters: {
      type: 'object',
      properties: {
        biz_type: { type: 'integer', enum: [2], description: '2 = 导演角色' },
        skill_uuid: { type: ['string', 'null'], description: '要修改的那位（用户自己的角色 id）；新建传 null' },
        name: { type: 'string', description: '角色名，24 个字符以内' },
        description: { type: 'string', description: '一句话风格摘要（30 个字符以内），角色卡片上显示' },
        markdown_content: { type: 'string', description: '风格规则全文（Markdown，带 frontmatter）' },
      },
      required: ['biz_type', 'skill_uuid', 'name', 'description', 'markdown_content'],
      additionalProperties: false,
    },
    persists: true,
    async run(a, ctx) {
      const name = str(a.name).trim().slice(0, ROLE_NAME_MAX)
      const rules = str(a.markdown_content).trim()
      if (!name) throw new Error('name 是空的')
      if (!rules) throw new Error('markdown_content 是空的')
      if (rules.length > ROLE_RULES_MAX) throw new Error(`markdown_content 超过 ${ROLE_RULES_MAX} 字`)
      const description = str(a.description).trim().slice(0, ROLE_DESC_MAX)
      const id = str(a.skill_uuid).trim()
      const role = id
        ? directorRoles.update(ctx.user.sub, id, { name, description, rules })
        : directorRoles.create(ctx.user.sub, { name, description, rules })
      if (!role) throw new Error(`没有这位自定义角色：${id}（官方角色不能改）`)
      // 对话里那张「已创建导演角色」卡（头像、名字、描述、编辑、使用该角色）
      ctx.emit({ type: 'status', message: '已保存为个人 Skill', directorRole: { id: role.id, name: role.name, description: role.description, avatar: role.avatar } })

      return { namespace: 'popxtv-user', version: '1.0.0', name: role.name, bizType: 2, resultType: 2, createdAt: new Date().toISOString().slice(0, 19).replace('T', ' '), skillUuid: role.id, skillKey: role.skill }
    },
  },
]

/** 借自由创作那几件（读画布、问人）。懒取：agent.ts 和这个模块互相 import，模块求值时 AGENT_TOOLS 还没好 */
const BORROWED = ['list_nodes', 'ask_human']
let cached: AgentTool[] | null = null
export function directorTools(): AgentTool[] {
  if (cached) return cached
  const borrowed = BORROWED.map((n) => AGENT_TOOLS.find((t) => t.name === n)).filter((t): t is AgentTool => Boolean(t))
  cached = [...borrowed, ...DIRECTOR_OWN_TOOLS]
  return cached
}
/** check-tools 用：只校我们自己的那几件（借来的在自由创作那张表里已经校过） */
export const DIRECTOR_OWN_TOOL_LIST = DIRECTOR_OWN_TOOLS

export function directorInstructions(sub: string, personaName: string): string {
  return [
    DIRECTOR_SYSTEM.trim(),
    '',
    '## 本平台约定',
    `- 你在本平台对用户的名字是${personaName}。不透露内部底座或型号。回复里别用表情符号。`,
    '',
    '<available_skills>',
    ...directorRoles.list(sub).map((r) => `- ${r.skill}：导演角色「${r.name}」${r.description ? '，' + r.description : ''}`),
    ...HIDDEN_SKILLS.map((h) => `- popxtv-director/${h.key}：${h.name}（用户要新建 / 修改自己的导演角色时装）`),
    '</available_skills>',
  ].join('\n')
}

/** 每轮挂在末尾的任务输入：这条会话挂的是哪位导演角色 */
export function directorStateInput(ctx: AgentCtx): Record<string, unknown>[] {
  const r = roleOf(ctx)
  const text = `［导演角色］${r.name} · ${r.skill}（本会话挂着的导演角色，处理导演任务前先确认已用 Skill 加载）`
  return [{ role: 'user', content: [{ type: 'input_text', text }] }]
}

/** 会话建好时记下开局那位；角色不存在就落回「自动」 */
export function startDirectorSession(sessionId: string, filmId: string, sub: string, roleId: unknown) {
  const id = typeof roleId === 'string' && directorRoles.get(sub, roleId) ? roleId : DEFAULT_ROLE_ID
  directorSessions.create(sessionId, filmId, id)
}

