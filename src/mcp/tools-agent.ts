import { createHash } from 'node:crypto'
import { mcpTasks, type McpTask } from '../db/index.ts'
import { fail, isObj, ok, optStr, PROJECT_ARGS, S, schema, str, type ToolCtx, type ToolDef } from './common.ts'
import { allMedia, canvasUrl, loadFilm, mediaView, resolveProject } from './project.ts'

/**
 * P1c 交给画布助手那 7 件（2026-10-12）。说明在 text/tools.md。
 *
 * 底下全是 10-11 已经开给用户的 AI 的那几条会话路由：建会话、发消息带 detach（立刻回、她在后台跑）、
 * ?status=1 简明进度、interject 插话、stop、confirm 确认花钱。会话那几条经主控端口走（dispatch.ts），发布期间也找得到原进程。
 *
 * 身份：agentSession / sessionId 就是我们的会话 id；runId 是这边记的任务号（mcp_tasks，kind = agent-run），
 * 记着是哪条会话、哪一次发言。她的提问本身没有 id，这里按问句算一个稳定的 toolCallId，答的时候核对还是不是她现在问的那一题；
 * 要花钱的确认，toolCallId 就是那张确认单的 id。
 */

const KEY_RE = /^[A-Za-z0-9._:-]{8,255}$/
const SESSION_ARGS = {
  ...PROJECT_ARGS,
  agentSession: S.nstr('run_agent 回的 agentSession（就是会话 id）'),
  sessionId: S.nstr('同 agentSession'),
  runId: S.nstr('run_agent 回的 runId'),
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const routeKey = (ctx: ToolCtx, key: string, step: string) => 'mcp-' + sha(ctx.grant.id + '\n' + key + '\n' + step).slice(0, 40)
const sessionPath = (id: string) => '/api/agent/sessions/' + encodeURIComponent(id)
const needScope = (ctx: ToolCtx, scope: string, what: string) => {
  if (!ctx.grant.scopes.includes(scope)) fail(what + '要「' + scope + '」权限，这条授权没有。回 PopxTV 重新连接并允许')
}

/** 从几种身份里认出会话（和 runId 对应的那次发言） */
function sessionOf(ctx: ToolCtx, a: Record<string, unknown>, required = true): { sessionId: string; run: McpTask | null } {
  const runId = optStr(a.runId)
  const run = runId ? mcpTasks.mine(runId, ctx.grant.sub) : null
  if (runId && (!run || run.kind !== 'agent-run')) fail('不认识这个 runId：' + runId + '（只认 run_agent 回的号）')
  const sid = optStr(a.agentSession) ?? optStr(a.sessionId) ?? run?.data?.sessionId ?? null
  if (run && sid && sid !== run.data?.sessionId) fail('runId 和 agentSession 指的不是同一条会话')
  if (!sid && required) fail('要指明是哪一次：带 runId 或 agentSession')
  return { sessionId: sid ?? '', run }
}

interface Status {
  session?: { id: string; filmId?: string; canvasId?: string | null; title?: string } & Record<string, unknown>
  running: boolean; autoGenerate: boolean; reply: string | null
  question: { tool: string; question: string; blocking: boolean; options?: string[] | null; why?: string | null; form?: { question: string; mode: 'single' | 'multi'; options: { type: string; content: string }[] }[] } | null
  approvals: ({ confirmationId: string; tool?: string; args?: unknown; label?: string; points?: number } & Record<string, unknown>)[]
  steps: string[]
}
async function readStatus(ctx: ToolCtx, sessionId: string): Promise<Status> {
  const r = await ctx.call('GET', sessionPath(sessionId) + '?status=1')
  if (r.status === 404) fail('找不到这条会话：' + sessionId)
  return ok(r) as Status
}
const questionId = (sessionId: string, q: string) => 'q_' + sha(sessionId + '\n' + q).slice(0, 16)

/** 把她的提问整理成「题号 / 选项号」的形状，答的时候按号对回原题 */
function questionView(sessionId: string, q: NonNullable<Status['question']>) {
  const form = q.form?.length ? q.form : [{ question: q.question, mode: 'single' as const, options: (q.options ?? []).map((content) => ({ type: 'text', content })) }]
  return {
    toolCallId: questionId(sessionId, q.question), kind: q.blocking ? 'question' : 'feedback',
    question: q.question, why: q.why ?? null,
    questions: form.map((f, i) => ({
      key: 'q_' + i, question: f.question, multiple: f.mode === 'multi',
      options: f.options.filter((o) => o.type === 'text').map((o, j) => ({ key: 'option_' + j, label: o.content })),
      allowsCustomText: f.options.some((o) => o.type === 'input') || !f.options.length,
    })),
  }
}

function statusView(ctx: ToolCtx, sessionId: string, s: Status, run: McpTask | null) {
  const state = s.running ? 'running' : s.approvals.length ? 'waiting_for_approval' : s.question?.blocking ? 'waiting_for_user' : 'idle'
  return {
    runId: run?.id ?? null, agentSession: sessionId, sessionId, status: state,
    autoGenerate: s.autoGenerate,
    reply: s.reply,
    pendingQuestion: s.question ? questionView(sessionId, s.question) : null,
    pendingApprovals: s.approvals.map((x) => ({ toolCallId: x.confirmationId, action: x.label ?? x.tool ?? null, estimatedPoints: x.points ?? null })),
    recentSteps: s.steps,
    ...(s.session?.filmId ? { projectId: s.session.filmId, canvasUrl: canvasUrl(ctx.origin, String(s.session.filmId), (s.session.canvasId as string | null) ?? null) } : {}),
    note: state === 'running' ? '她还在做。隔一会儿再查；用户要改方向用 steer_agent_run，要停用 stop_agent_run'
      : state === 'waiting_for_user' ? '她在问用户。把问题原样转给用户，拿到回答后用 answer_agent_questions 带同一个 toolCallId 回给她，别替用户编答案'
      : state === 'waiting_for_approval' ? '有要花钱的步骤在等确认。先问过用户，再用 answer_agent_questions 带那一项的 toolCallId 确认'
      : '这一轮停下了。她说做完了不等于验收：自己回读画布上的卡和产物再告诉用户',
  }
}

/** answer_agent_questions 的回答 → 发给她的一句话（单题就是答案本身，多题一行一题「题目：答案」） */
type Choice = { key?: string; label?: string; custom_text?: string }
function choiceText(c: unknown, opts: { key: string; label: string }[]): string {
  const one = (x: Choice) => (typeof x.custom_text === 'string' && x.custom_text.trim()) ? x.custom_text.trim()
    : (typeof x.label === 'string' && x.label.trim()) ? x.label.trim() : opts.find((o) => o.key === x.key)?.label ?? String(x.key ?? '')
  if (c === null || c === undefined) return '（跳过）'
  if (Array.isArray(c)) return c.filter(isObj).map((x) => one(x as Choice)).filter(Boolean).join('、')
  return isObj(c) ? one(c as Choice) : String(c)
}

export const AGENT_TOOLS: ToolDef[] = [
  {
    name: 'run_agent', title: '交给画布助手', scope: 'popxtv:project:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: schema({
      message: S.str('用户的原话，一字不改', { minLength: 1 }),
      autoGenerate: { type: 'boolean', description: 'true = 她可以直接出图出片（花点数，要「出图出片」权限）；false = 只规划，要花钱的步骤停下来等确认' },
      idempotencyKey: S.str('幂等键。断线重发用同一个，只会认回原来那一次，不会再发一遍', { pattern: KEY_RE.source }),
      ...SESSION_ARGS,
      skills: { anyOf: [{ type: 'array', maxItems: 1, items: { type: 'object', additionalProperties: true } }, { type: 'null' }], default: null, description: '让她照哪条 Skill 做：search_skill_templates 回的 selection，最多一条。挂上之后这条会话一直有效，续一轮不用再带' },
    }, ['message', 'autoGenerate', 'idempotencyKey']),
    async run(a, ctx) {
      const key = str(a.idempotencyKey)
      if (!KEY_RE.test(key)) fail('idempotencyKey 要是 8–255 位的字母、数字或 ._:-')
      if (a.autoGenerate === true) needScope(ctx, 'popxtv:task:write', '让她直接出图出片')
      const text = str(a.message) || fail('message 不能为空')
      // 同一个键：认回原来那一次（任务号按键派生，查得到就是发过了）
      const runId = 'run_' + sha(ctx.grant.id + '\n' + key).slice(0, 24)
      const prior = mcpTasks.mine(runId, ctx.grant.sub)
      if (prior) {
        const s = await readStatus(ctx, prior.data.sessionId)
        return { ...statusView(ctx, prior.data.sessionId, s, prior), replayed: true }
      }
      let { sessionId } = sessionOf(ctx, a, false)
      let filmId: string
      if (!sessionId) {
        const { filmId: fid, canvasId } = resolveProject(a, ctx)
        const created = ok(await ctx.call('POST', '/api/agent/sessions', { filmId: fid, ...(canvasId ? { canvasId } : {}) }))
        sessionId = String(created.id); filmId = fid
      } else {
        filmId = String((await readStatus(ctx, sessionId)).session?.filmId ?? '')
      }
      ok(await ctx.call('PATCH', sessionPath(sessionId), { autoSpend: a.autoGenerate === true }))
      const skillIds = (Array.isArray(a.skills) ? a.skills : []).filter(isObj)
        .map((s) => optStr(s.id) ?? optStr(s.skillRefId) ?? optStr(s.templateUuid)).filter((x): x is string => !!x).slice(0, 1)
      const r = await ctx.call('POST', sessionPath(sessionId) + '/message', { text, detach: true, requestId: routeKey(ctx, key, 'msg'), ...(skillIds.length ? { skillIds } : {}) })
      if (r.status === 409) fail('这条会话她还在做上一件事。要改方向用 steer_agent_run；要另起一件，等她停下（get_agent_status）再发', { agentSession: sessionId })
      ok(r)
      const t = mcpTasks.create({ id: runId, grantId: ctx.grant.id, sub: ctx.grant.sub, kind: 'agent-run', filmId, nodeId: null, data: { sessionId, requestId: r.body?.requestId ?? null, autoGenerate: a.autoGenerate === true } })
      return {
        runId: t.id, agentSession: sessionId, sessionId, status: 'running', autoGenerate: a.autoGenerate === true,
        projectId: filmId, canvasUrl: canvasUrl(ctx.origin, filmId),
        note: '她已经在后台开始做了。用 get_agent_status 看进度（出片要几分钟，别催）；这不是出片任务号，别拿去 task_status 查',
      }
    },
  },
  {
    name: 'get_agent_status', title: '看助手进度', scope: 'popxtv:project:read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: schema({ ...SESSION_ARGS }),
    async run(a, ctx) {
      const { sessionId, run } = sessionOf(ctx, a)
      return statusView(ctx, sessionId, await readStatus(ctx, sessionId), run)
    },
  },
  {
    name: 'show_agent_progress', title: '给用户看助手做到哪了', scope: 'popxtv:project:read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: schema({ ...SESSION_ARGS }),
    async run(a, ctx) {
      const { sessionId, run } = sessionOf(ctx, a)
      const s = await readStatus(ctx, sessionId)
      const view = statusView(ctx, sessionId, s, run)
      const filmId = s.session?.filmId ? String(s.session.filmId) : null
      if (!filmId) return view
      // 这一轮做出来的东西：提交以后才出现的媒体，最新的几张附图给你看
      const p = await loadFilm(filmId, (s.session?.canvasId as string | null) ?? null, ctx)
      const since = run?.submittedAt ?? 0
      const fresh = allMedia(p).filter((m) => m.at >= since && m.kind !== 'audio').slice(0, 12)
      const images = []
      for (const m of fresh.slice(0, 4)) {
        const rel = '/media/' + m.path.split('/').map(encodeURIComponent).join('/') + (m.kind === 'video' ? '?still=256' : '?w=512')
        const pic = await ctx.fetch(rel)
        if (pic.status === 200 && pic.type.startsWith('image/')) images.push({ data: pic.bytes.toString('base64'), mimeType: pic.type.split(';')[0]! })
      }
      return {
        ...view,
        newMedia: fresh.map((m) => ({ ...mediaView(p, ctx, m), nodeId: m.nodeId, nodeName: m.nodeName })),
        shown: images.length ? '附了最新的 ' + images.length + ' 张（视频是首帧）' : null,
        _images: images,
      }
    },
  },
  {
    name: 'answer_agent_questions', title: '替用户回答助手', scope: 'popxtv:project:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['feedback', 'toolCallId'],
      properties: {
        feedback: {
          description: '用户的回答。多题：{"type":"multi","answers":{"q_0":{"key":"option_1","label":"选项原文"}}}；自己写的用 custom_text；单题：{"type":"single","question":"题目","answer":{…}}。确认花钱：{"type":"single","question":"确认","answer":{"key":"approve"}}',
          oneOf: [
            { type: 'object', required: ['type', 'question', 'answer'], properties: { type: { const: 'single' }, question: { type: 'string' }, answer: { anyOf: [{ $ref: '#/$defs/Choice' }, { type: 'array', items: { $ref: '#/$defs/Choice' } }, { type: 'null' }] } } },
            { type: 'object', required: ['type', 'answers'], properties: { type: { const: 'multi' }, reason: { type: 'string', default: '' }, answers: { type: 'object', minProperties: 1, additionalProperties: { anyOf: [{ $ref: '#/$defs/Choice' }, { type: 'array', items: { $ref: '#/$defs/Choice' } }, { type: 'null' }] } } } },
          ],
        },
        toolCallId: S.str('get_agent_status 里那一题（或那一项确认）的 toolCallId', { minLength: 1, maxLength: 200 }),
        ...SESSION_ARGS,
        idempotencyKey: S.nstr('幂等键', { pattern: KEY_RE.source }),
      },
      $defs: { Choice: { type: 'object', required: ['key'], properties: { key: { type: 'string' }, label: { type: 'string' }, custom_text: { type: 'string' } } } },
    },
    async run(a, ctx) {
      const { sessionId, run } = sessionOf(ctx, a)
      const s = await readStatus(ctx, sessionId)
      const callId = str(a.toolCallId)
      const fb = isObj(a.feedback) ? a.feedback : fail('feedback 要是一个对象')
      const key = optStr(a.idempotencyKey)
      // 一、确认花钱的那一项
      const approval = s.approvals.find((x) => x.confirmationId === callId)
      if (approval) {
        needScope(ctx, 'popxtv:task:write', '确认花钱的步骤')
        const ans = fb!.type === 'single' ? (fb!.answer as Choice | null) : null
        if (!ans || !/^(approve|confirm|yes|ok|确认|同意|可以)$/i.test(String(ans.key ?? ans.label ?? ''))) {
          fail('确认只收「approve」。用户不同意的话，用 steer_agent_run 或 run_agent 把他的原话告诉她')
        }
        const r = await ctx.call('POST', sessionPath(sessionId) + '/confirm', { tool: approval.tool, args: approval.args, confirmationId: approval.confirmationId, detach: true })
        ok(r)
        return { confirmed: true, toolCallId: callId, action: approval.label ?? approval.tool ?? null, estimatedPoints: approval.points ?? null, runId: run?.id ?? null, agentSession: sessionId, note: '已确认，她接着做。用 get_agent_status 看' }
      }
      // 二、她的提问
      if (!s.question || questionId(sessionId, s.question.question) !== callId) {
        fail('这一题已经不是她现在在问的了（可能已经答过，或者她换了问题）。先 get_agent_status 看现在的情况')
      }
      if (s.running) fail('她还在跑，等这一轮停下再答')
      const qv = questionView(sessionId, s.question!)
      let text: string
      if (fb!.type === 'multi' && isObj(fb!.answers)) {
        const answers = fb!.answers as Record<string, unknown>
        text = qv.questions.filter((q) => q.key in answers).map((q) => (qv.questions.length > 1 ? q.question + '：' : '') + choiceText(answers[q.key], q.options)).join('\n')
        if (!text) fail('answers 里的题号对不上（应该是 ' + qv.questions.map((q) => q.key).join(' / ') + '）')
      } else if (fb!.type === 'single') {
        text = choiceText(fb!.answer, qv.questions[0]?.options ?? [])
      } else return fail('feedback.type 只有 single / multi')
      const r = await ctx.call('POST', sessionPath(sessionId) + '/message', { text, detach: true, requestId: key ? routeKey(ctx, key, 'answer') : undefined })
      if (r.status === 409) fail('她还在跑，等这一轮停下再答')
      const body = ok(r)
      return { answered: true, toolCallId: callId, sent: text, replayed: body?.replayed === true, runId: run?.id ?? null, agentSession: sessionId, note: '已转给她，她接着做。用 get_agent_status 看' }
    },
  },
  {
    name: 'steer_agent_run', title: '中途插话', scope: 'popxtv:project:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: schema({
      message: S.str('用户的原话', { minLength: 1 }),
      idempotencyKey: S.str('幂等键。不确定送没送到时用同一个重发', { pattern: KEY_RE.source }),
      ...SESSION_ARGS,
    }, ['message', 'idempotencyKey']),
    async run(a, ctx) {
      const key = str(a.idempotencyKey)
      if (!KEY_RE.test(key)) fail('idempotencyKey 要是 8–255 位的字母、数字或 ._:-')
      const { sessionId, run } = sessionOf(ctx, a)
      const r = await ctx.call('POST', sessionPath(sessionId) + '/interject', { text: str(a.message) || fail('message 不能为空'), steerId: routeKey(ctx, key, 'steer') })
      if (r.status === 409 || r.status === 400) fail(String(r.body?.error ?? '她现在没在跑') + '。她停下了的话，用 run_agent 带同一个 agentSession 发新的一轮')
      const body = ok(r)
      return { queued: true, replayed: body?.replayed === true, runId: run?.id ?? null, agentSession: sessionId, note: '她会在当前这一步做完后接着按这句话改。不会另起一轮，也不改是否自动生成' }
    },
  },
  {
    name: 'stop_agent_run', title: '让助手停下', scope: 'popxtv:project:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: schema({ ...SESSION_ARGS }),
    async run(a, ctx) {
      const { sessionId, run } = sessionOf(ctx, a)
      const r = await ctx.call('POST', sessionPath(sessionId) + '/stop', {})
      const body = ok(r)
      return { requested: true, response: body, runId: run?.id ?? null, agentSession: sessionId, note: '已经请她停。用 get_agent_status 查到 status 不再是 running 才算停下；已经下到上游的生成单停不下来，会照常出结果、照常扣点' }
    },
  },
  {
    name: 'ask_followup_questions', title: '整理要问用户的问题', scope: 'popxtv:project:read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['fields'],
      properties: {
        fields: { type: 'array', minItems: 1, maxItems: 3, description: '最多三题，只问这一步真正要用户拍板的', items: {
          type: 'object', required: ['id', 'label', 'type'], properties: {
            id: { type: 'string' }, label: { type: 'string' }, description: { anyOf: [{ type: 'string' }, { type: 'null' }] },
            type: { type: 'string', enum: ['single', 'multi', 'text', 'visual'] },
            required: { anyOf: [{ type: 'boolean' }, { type: 'null' }] }, placeholder: { anyOf: [{ type: 'string' }, { type: 'null' }] },
            options: { type: 'array', items: { type: 'object', required: ['id', 'label'], properties: {
              id: { type: 'string' }, label: { type: 'string' }, description: { anyOf: [{ type: 'string' }, { type: 'null' }] },
              imageUrl: { anyOf: [{ type: 'string' }, { type: 'null' }] }, skill: { anyOf: [{ type: 'object', additionalProperties: true }, { type: 'null' }] },
            } } },
          } } },
        purpose: { anyOf: [{ const: 'skill_template_selection' }, { type: 'null' }], default: null, description: '在让用户挑 Skill 时填 skill_template_selection' },
        title: S.nstr('这组问题的标题', { maxLength: 200 }),
        prompt: S.nstr('问之前的一句说明', { maxLength: 1000 }),
        skip: { anyOf: [{ type: 'object', required: ['label', 'message'], properties: { label: { type: 'string' }, message: { type: 'string' } } }, { type: 'null' }], default: null, description: '「跳过」那一项：显示的字和选它等于说的话' },
      },
    },
    async run(a) {
      const fields = (Array.isArray(a.fields) ? a.fields : []).filter(isObj)
      if (!fields.length || fields.length > 3) fail('fields 要 1–3 题')
      for (const f of fields) {
        if (!['single', 'multi', 'text', 'visual'].includes(String(f.type))) fail('题型只有 single / multi / text / visual')
        if (f.type !== 'text' && !(Array.isArray(f.options) && f.options.length)) fail('「' + String(f.label) + '」是选择题，要给 options')
      }
      return {
        questionnaire: {
          title: optStr(a.title), prompt: optStr(a.prompt), purpose: a.purpose ?? null,
          fields: fields.map((f) => ({ id: f.id, label: f.label, description: f.description ?? null, type: f.type, required: f.required ?? null,
            options: (Array.isArray(f.options) ? f.options : []).filter(isObj).map((o) => ({ id: o.id, label: o.label, description: o.description ?? null, imageUrl: o.imageUrl ?? null, skill: o.skill ?? null })) })),
          skip: a.skip ?? null,
        },
        how: '这边没有表单卡片。把这几题照原样问用户（选项编上号列出来，有图的附上链接），然后停下来等他回答。他的回答是他说的话，不是核实过的事实；选了某条 Skill 也不等于同意开跑',
      }
    },
  },
]
