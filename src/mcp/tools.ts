import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { noArgs, ok, S, schema, type McpTool, type ToolDef } from './common.ts'
import { READ_TOOLS } from './tools-read.ts'
import { WRITE_TOOLS } from './tools-write.ts'
import { AGENT_TOOLS } from './tools-agent.ts'
import { SCRIPT_TOOLS } from './tools-script.ts'

export { ToolFailure, type McpTool, type ToolCtx } from './common.ts'

/**
 * /mcp 的工具表（2026-10-11 起分批加）。
 * 每件工具只经 ctx.call 回调自家路由（见 dispatch.ts），不直接碰库 —— 行为跟用户的 AI 走 HTTP 那条路是同一份。
 * 分文件：tools-read（只读）、tools-write（写卡与生成）、tools-agent（交给画布助手）、tools-script（脚本卡 / 时间线 / 导出）。
 */

/** 说明文字在 text/tools.md，一件一节（标题是工具名）。放纯文本是为了避开模板串的坑，也方便量重合度 */
const TEXT = readFileSync(resolve(import.meta.dirname, 'text/tools.md'), 'utf8')
const describe = (name: string): string => {
  const m = TEXT.split(/^## /m).find((s) => s.startsWith(name + '\n'))
  if (!m) throw new Error('src/mcp/text/tools.md 里没有 ' + name + ' 那一节')
  return m.slice(name.length + 1).trim()
}
export const INSTRUCTIONS = readFileSync(resolve(import.meta.dirname, 'text/instructions.md'), 'utf8').trim()

/**
 * 能力地图：八类业务 + 交给画布助手。每类列现在能用的工具；还没做的只列名字，让 AI 知道别去找、也别以为能用。
 * recommend_video_models 10-11 用户定的不做、10-14 改口要做，列在「出视频」那一类。
 */
const CATS: { id: string; title: string; summary: string; tools: string[] }[] = [
  { id: 'project-canvas', title: '项目与画布', summary: '找项目、选定这次要做的那部；读卡、建卡改卡删卡、连线、分组。',
    tools: ['account_user', 'doctor', 'get_capabilities', 'list_projects', 'project_list', 'project_info', 'create_project', 'update_project', 'target_project', 'read_project_context', 'read_project', 'read_node', 'get_project_snapshot', 'create_node', 'update_node', 'delete_node', 'manage_group'] },
  { id: 'image-creation', title: '出图', summary: '查模型、建图片卡并生成、看进度和结果。', tools: ['search_models', 'get_model', 'create_node', 'generation_submit', 'task_status', 'task_cancel', 'show_generation_result'] },
  { id: 'video-creation', title: '出视频', summary: '查模型、先校验再生成视频、看进度和结果。', tools: ['search_models', 'get_model', 'recommend_video_models', 'validate_generation_plan', 'generate_video', 'generation_submit', 'task_status', 'task_cancel', 'show_generation_result'] },
  { id: 'audio-creation', title: '出声音', summary: '配音、音乐、音效。', tools: ['search_models', 'get_model', 'create_node', 'generation_submit', 'task_status', 'show_generation_result'] },
  /* 3D 卡（model3d，Tripo，10-27）：一次做一个资产用 make_3d_asset（10-27 下午加，等整条流水线、回交付物和验收图）；单张卡走通用建卡 / 改卡，规矩在 get_model 里 */
  { id: 'model3d-creation', title: '出 3D 模型', summary: '用户明说要 3D 才建：一次做一个资产（按场景跑完整条、拿交付文件和验收图）；或者查 3D 版本和价目、建生成卡 / 后处理卡并等结果、看面数骨骼和验收图。做法在 /api/agent-skill?name=popxtv/3d-asset。', tools: ['make_3d_asset', 'search_models', 'get_model', 'create_node', 'update_node', 'task_status', 'show_generation_result', 'inspect_media'] },
  { id: 'script-storyboard', title: '剧本、脚本卡与分镜', summary: '剧本卡（文学剧本）的读、改；分镜行的建、读、改，和相邻镜头的连续性检查。', tools: ['read_screenplay', 'read_screenplay_file', 'write_screenplay_file', 'create_script_v2', 'read_script_v2', 'edit_script_v2', 'check_continuity'] },
  { id: 'editing-composition', title: '剪辑与导出', summary: '读时间线、先规划后应用的剪辑、导出前检查、导出成片。', tools: ['read_timeline', 'apply_timeline_edit', 'export_readiness', 'export_video', 'export_status'] },
  { id: 'media-delivery', title: '素材', summary: '上传、从 B 站 / 小红书 / 抖音 / YouTube 链接导入（可截取、抽音轨、抓文案、拉片）、浏览项目里的媒体、按资源 id 查文件；从公共资源库搜现成的角色放进项目。', tools: ['upload_ticket', 'upload_complete', 'import_from_link', 'resource_info', 'browse_project_media', 'search_library', 'place_library'] },
  { id: 'media-understanding', title: '看媒体', summary: '已存下的时长、尺寸、编码，和供你自己看的首帧 / 胶片 / 预览链接。', tools: ['inspect_media'] },
  { id: 'agent-delegation', title: '交给画布助手', summary: '把一整件事交给画布助手做，盯进度、转达它的提问、中途插话或停下。', tools: ['run_agent', 'get_agent_status', 'show_agent_progress', 'steer_agent_run', 'answer_agent_questions', 'stop_agent_run', 'search_skill_templates', 'ask_followup_questions'] },
]
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }

/** 账号里给 AI 看的那几格（不回任何凭据） */
const accountView = (me: any) => ({
  sub: me?.sub, username: me?.username, name: me?.name, credits: me?.credits ?? null,
  dailyCap: me?.dailyCap ?? 0, todaySpent: me?.todaySpent ?? me?.spentToday ?? me?.today ?? null,
})

const CORE: ToolDef[] = [
  {
    name: 'account_user', title: '看当前账号', scope: 'popxtv:account:read', inputSchema: noArgs, annotations: RO,
    async run(_a, ctx) { return accountView(ok(await ctx.call('GET', '/api/me'))) },
  },
  {
    name: 'doctor', title: '连接自检', scope: null, inputSchema: noArgs, annotations: RO,
    async run(_a, ctx) {
      const me = ctx.grant.scopes.includes('popxtv:account:read') ? accountView(ok(await ctx.call('GET', '/api/me'))) : null
      return {
        ok: true, server: { name: 'popxtv', version: ctx.version, origin: ctx.origin },
        account: me ? { sub: me.sub, name: me.name || me.username } : null,
        connection: { grantId: ctx.grant.id, client: ctx.grant.client, scopes: ctx.grant.scopes },
        tools: TOOLS.length,
      }
    },
  },
  {
    name: 'get_capabilities', title: '能力地图', scope: null, annotations: { ...RO, openWorldHint: false },
    inputSchema: schema({
      category: S.nstr('只看这一类', { enum: CATS_IDS() }),
      query: S.nstr('按关键字筛（工具名或说明里包含即可）'),
      detail: S.enum(['summary', 'full'], 'full 会带上每件工具的说明全文', 'summary'),
    }),
    async run(a) { return capabilities(a) },
  },
]

const ALL: ToolDef[] = [...CORE, ...READ_TOOLS, ...WRITE_TOOLS, ...AGENT_TOOLS, ...SCRIPT_TOOLS]
export const TOOLS: McpTool[] = ALL
export const toolByName = (name: string) => TOOLS.find((t) => t.name === name)

function CATS_IDS() { return CATS.map((c) => c.id) }
function capabilities(a: Record<string, unknown>) {
  const q = typeof a.query === 'string' ? a.query.trim().toLowerCase() : ''
  const full = a.detail === 'full'
  const cats = CATS.filter((c) => !a.category || c.id === a.category).map((c) => {
    const names = c.tools.filter((n) => !q || n.includes(q) || (toolByName(n) && describe(n).toLowerCase().includes(q)))
    const live = names.filter((n) => toolByName(n))
    return {
      id: c.id, title: c.title, summary: c.summary,
      tools: full ? live.map((n) => ({ name: n, description: describe(n) })) : live,
      comingSoon: names.filter((n) => !toolByName(n)),
    }
  })
  return { schemaVersion: 2, categories: cats, note: '能调哪些、参数是什么，以工具清单为准；这张图只是导览，不必每次先读' }
}

export const toolDescription = describe
