import { readFileSync, existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { config } from '../config.ts'
import { shrink } from '../pipeline/breakdown.ts'
import { agentFiles, agentMessages, agentSessions, nodes, skills } from '../db/index.ts'
import { outputFile } from './run.ts'
import { billedConverse } from './agent-billing.ts'
import { LlmError } from '../gateway/llm.ts'
import { agentOf, parseAskQuestions, type AgentCtx, type AgentTool, type AskFormQuestion } from './agent.ts'
import {
  screenplaySessions, patchState, vfsPath, shownPath, normRel, readWork, writeWork,
  episodeRel, episodeOf, syncScreenplayNode, claimWorkKey, workKeyBase, cnNum, createScreenplayNode, removeFile, sessionIsEmpty,
  type Checkpoint, type ScreenplaySession, type ScreenplayState, type SourceSegment, type EpisodeSpan, type PlanEpisode,
  type IngestState, type IngestPerson, type IngestThing,
} from './screenplay.ts'
import { checkEpisode, listNames, type Violation } from './screenplay-check.ts'
import { CHAPTER_RE, headLines, segmentsByHeads, segmentsByLength, deriveSpans, closestLine, shortSpans, episodeSecondsOf, CHARS_PER_SECOND, type Pin } from './screenplay-source.ts'

/*
 * 剧本创作的 Agent：工具表 + 系统提示。
 *
 * 返回值里写给模型的那几句英文（checkpoint_note / next / next_step）是收口规矩：
 * 它们**写在工具返回值里反复喂给模型**，不在系统提示里，少一条就等于换了一套规矩。
 */

// ---------------------------------------------------------------- 常量

/*
 * 这儿原来是「一集剧本 30 积分」（计费卡「第 1 集剧本预计消耗 30 积分」，第一部作品第 1 集限免），
 * 写第 K 集前弹卡、确认后扣点。2026-10-08 用户拍板：剧本 / 导演和自由创作同一套收费，只按助手底座计 token，
 * 按集那 30 点连卡一起撤了。screenplay_charges 表留着老账，不再写。
 */

/*
 * 系统提示词和四份 Skill（原创 / 改编各一份链路、一份垂类），放在 screenplay-skills/。
 * 纯 .md、启动读一次：正文里满是反引号，放进 TS 字符串要全转义。
 * 工具用途表不写进系统提示词，由每件工具的 description 承担。
 *
 * 改这几份 Skill 时注意长度：Skill 回包走 agent.ts 里 12 万字的宽闸，JSON.stringify({name, content}).length 别超过它，
 * 超了会被截尾巴，模型照半本手册干活。
 */
const SKILL_DIR = new URL('./screenplay-skills/', import.meta.url)
const skillText = (f: string): string | null => {
  const u = new URL(f, SKILL_DIR)
  return existsSync(u) ? readFileSync(u, 'utf8') : null
}
const SCREENPLAY_SYSTEM = skillText('system.md') ?? ''
/** Skill 工具认的名字 → 正文。改编那两份文件不在时，调到就如实报「不可用」（报错才算加载失败） */
const SCREENPLAY_SKILLS: Record<string, string | null> = {
  'popxtv/script-agent-craft-copilot': skillText('craft-copilot.md'),
  'popxtv/script-agent-craft-planning': skillText('craft-planning.md'),
  'popxtv/script-agent-adapt-copilot': skillText('adapt-copilot.md'),
  'popxtv/script-agent-adapt-planning': skillText('adapt-planning.md'),
}

const CHECKPOINT_NOTE = (cp: string) => `Checkpoint "${cp}": wrap up in this order. First, one finish_script_task call hands over what you wrote. Then a single reply that holds two things together: a normal chat message carrying the actual content, and an ask_human call (question = a one-line ask; options = a few short labels plus one free-text input). If that reply lacks the ask_human call, the turn ends right there and the user never gets the choices. Long text belongs in the message, never inside question.`
const NEXT_STEP_CHECKPOINT = 'Checkpoint turn: finish it with exactly one reply made of two parts sent together. (a) A normal chat message holding the content: at the direction checkpoint, all four directions spelled out completely; at later checkpoints, what you produced and which values you had to infer. (b) An ask_human call whose question is a single line and whose options are short labels plus one free-text input. Without (b) the turn simply ends and no options reach the user. Keep the long material in (a), never in the question. finish_script_task is already done for this turn; do not call it again.'
/** 结构类改动不支持时用户看到的那一句（SYS-082 / L-83；工具回包里叫模型原样回这句） */
const FIXED_NO_RESTRUCTURE = '暂不支持修改集数，请新建一个剧本节点重建'
const SWEEP_HINT ='Global edits (renaming someone, changing a character\'s setup) have to reach every file that references them. That includes the lists shown above that you have not opened yet, and every episode already written.'

// ---------------------------------------------------------------- 小工具

function spOf(ctx: AgentCtx): ScreenplaySession {
  const sp = screenplaySessions.get(ctx.session.id)
  if (!sp) throw new Error('这条会话不是剧本创作会话')
  return sp
}
function workOf(ctx: AgentCtx): ScreenplaySession & { workKey: string } {
  const sp = spOf(ctx)
  if (!sp.workKey) throw new Error('还没有建档。先调用 init_work')
  return sp as ScreenplaySession & { workKey: string }
}
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const intOr = (v: unknown, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : d)
const nullable = (type: string) => ({ type: [type, 'null'] })

/** 当前文件落在「几集之后」：写哪一集就是哪一集的正文，其余算大纲阶段 */
function checkpointNow(s: ScreenplayState): Checkpoint {
  return s.checkpoint || 'direction'
}

/**
 * 进入下一个检查点。用户在一个检查点「交付了、等回话」之后开口说话 = 这一关过了。
 * 判定放在服务端（runScreenplayTurn 开头），不靠模型自报：checkpoint 一直是服务端说了算的。
 */
export function advanceOnUserReply(sessionId: string, userText = ''): void {
  const before = screenplaySessions.get(sessionId)
  if (!before) return
  /*
   * 同一部作品还有别的对话在改（10-18 起新对话 @ 老剧本就地绑上，老对话照样能改）：上次开工之后别的对话往作品里写过 →
   * 作品状态（计划、检查点、标题…）从最后写的那条抄过来，这一轮任务输入多一行 changed_elsewhere 叫它先重读。
   * 自己那个「等用户回哪一关」也作废：作品已经在别处往前走了，这句话不再是对那一关的回复，照它推检查点会把进度推回去
   */
  const newer = before.workKey
    ? latestWriter(screenplaySessions.allByWorkKey(before.filmId, before.workKey)
      .filter((x) => x.sessionId !== sessionId && (x.state.touchedAt ?? 0) > (before.state.syncedAt ?? 0)))
    : null
  // 新一轮：修改轮标记清零，记下这一轮开始时盘上有哪些作品文件（正式区）
  const root = before.workKey ? 'script/' + before.workKey + '/' : ''
  const sp = patchState(sessionId, (s) => {
    s.revising = false
    s.roundFiles = root ? agentFiles.list(before.filmId).map((f) => f.path).filter((p) => p.startsWith(root)).map((p) => p.slice(root.length)) : []
    s.syncedAt = Date.now()
    if (newer) {
      Object.assign(s, workStateOf(newer.state))
      s.awaiting = null
      s.staleAt = newer.state.touchedAt ?? Date.now()
      s.syncedAt = Math.max(s.syncedAt, s.staleAt)   // 同一次改动只提醒一回
    } else s.staleAt = null
  })
  if (!sp.state.awaiting) return
  patchState(sessionId, (s) => {
    const a = s.awaiting
    s.awaiting = null
    if (userText.trim()) s.lastAnswers = userText.trim().slice(0, 2000)
    const total = s.plan?.total_episodes ?? 1
    if (a === 'direction') s.checkpoint = 'outline'
    else if (a === 'outline') s.checkpoint = 'first_episode'
    else if (a === 'first_episode' || a === 'episodes') {
      const done = episodesDone(sp)
      s.checkpoint = done >= total ? 'completed' : 'episodes'
      // 加出来的集全写完了：加集流程结束
      if (s.checkpoint === 'completed') s.extend = null
    }
  })
}

function episodesDone(sp: ScreenplaySession): number {
  if (!sp.workKey) return 0
  const re = new RegExp('^script/' + sp.workKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/data/scripts/EP(\\d+)\\.md$')
  return agentFiles.list(sp.filmId).filter((f) => re.test(f.path)).length
}

// ---------------------------------------------------------------- 原稿

/** 只用章头正则切（不问模型）。split_source 之外的地方兜底用：正常情况下 segments 早已落在 state 里 */
function splitSource(text: string): SourceSegment[] {
  const lines = text.split('\n')
  const heads = headLines(lines, (l) => CHAPTER_RE.test(l))
  return heads.length ? segmentsByHeads(lines, heads) : segmentsByLength(lines, (n) => '第' + cnNum(n) + '段')
}

/*
 * 正则认不出两章以上 → 问一次模型这份原稿的章头长什么样，按它给的写法重切
 * （切不出章节时工具自己降级问模型，把结论回填再切一次）。
 * 10-10 查出来的：`.md` 上传口收，可 `# 第1集` 这种 Markdown 章头正则认不出，整部被当成一章或按 3000 字乱切；
 * `第1集《重逢》`、全角数字也一样。正则那张表是我们猜的，
 * 猜不全的那部分交给这一步，不再往正则里一条条加。
 * 模型给的是一条正则：只拿去试 60 字以内的行（章头不会更长，也免得一条坏正则在长行上跑太久），
 * 认出来不到两处、或者认出来的多到不像章头（超过总行数四分之一）、或者它自己举的例子都匹配不上 —— 都当没认出来，退回原来的切法。
 */
const SPLIT_PROMPT = [
  '下面是一份要改编成分集剧本的原稿，程序没认出它的章节标题。看一眼它是怎么分章（分集、分回）的，告诉程序标题行长什么样。',
  '每行开头的「123| 」是行号，不是原文。前一段是原稿开头，后一段是从全文里挑出来的短行。',
  '场次行（例如「1-1 日 内 客厅」）、小标题、对白、字幕都不是章标题；只要把整部切成几章、几集、几回的那一种标题。',
  '只输出一个 JSON 对象：{"pattern": "一条 JavaScript 正则，匹配一整行章标题（不带两头的斜杠和标志位）", "examples": ["从原稿里原样抄两三行章标题"]}。',
  '原稿根本不分章，就输出 {"pattern": null, "examples": []}。',
].join('\n')

async function headsByModel(ctx: AgentCtx, lines: string[]): Promise<{ heads: number[]; pattern: string } | null> {
  const opening = numbered(lines.slice(0, 120), 1)
  const shortLines = lines.map((l, i) => ({ n: i + 1, t: l.trim() })).filter((x) => x.n > 120 && x.t && x.t.length <= 40)
  const step = Math.max(1, Math.ceil(shortLines.length / 200))
  const sample = shortLines.filter((_, i) => i % step === 0).map((x) => `${x.n}| ${x.t}`).join('\n')
  const persona = agentOf(ctx.session.model, ctx.session.groupName)
  const bill = { sub: ctx.user.sub, sessionId: ctx.session.id, filmId: ctx.session.filmId, assistant: persona.name, policies: ctx.billingPolicies }
  let j: Record<string, unknown>
  try {
    const r = await billedConverse(bill, {
      instructions: SPLIT_PROMPT, input: [{ role: 'user', content: `【原稿开头】\n${opening.slice(0, 8000)}\n\n【全文里的短行】\n${sample.slice(0, 8000)}` }],
      model: persona.model, groupName: persona.groupName, maxOutputTokens: 1200, effort: 'minimal',
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(90_000)]),
    })
    j = firstJson(r.text ?? '')
  } catch (e) {
    if (ctx.signal.aborted) throw e
    return null
  }
  const pattern = str(j.pattern).trim()
  if (!pattern || pattern.length > 200) return null
  let re: RegExp
  try { re = new RegExp(pattern) } catch { return null }
  const examples = strList(j.examples)
  if (examples.length && !examples.some((x) => re.test(x))) return null
  const heads = headLines(lines, (l) => l.trim().length <= 60 && re.test(l.trim()), 60)
  if (heads.length < 2 || heads.length > lines.length / 4) return null
  return { heads, pattern }
}

function sourceText(sp: ScreenplaySession): string {
  if (!sp.state.sourcePath) throw new Error('这部作品没有原稿')
  const f = agentFiles.read(sp.filmId, sp.state.sourcePath)
  if (!f) throw new Error('原稿文件不见了：' + sp.state.sourcePath)
  return f.content
}

function numbered(lines: string[], from: number): string {
  return lines.map((l, i) => `${from + i}| ${l.length ? l : '⌀'}`).join('\n')
}

// ---------------------------------------------------------------- 表单

const parseQuestions = parseAskQuestions

/**
 * 这一发写该落哪（09-30，「修改轮」的系统路由）：
 * - 完稿之后：一律草稿（原样）。
 * - 大纲确认之后（checkpoint 已过了 outline）、这一轮里改「本轮开始前就在盘上」的文件 → 这一轮成了修改轮，落草稿；
 *   修改轮里再新建文件 → 拦下（改的过程中不许新建产物，被拦就说明该收口了）。
 * - 大纲那一轮本身（还在写大纲和清单）照旧直写，这时候改已有文件是正常的分片续写。
 * 返回 'draft' | 'formal' | 'blocked'。
 */
function writeRoute(sp: ScreenplaySession, rel: string, existingDraft: boolean): 'draft' | 'formal' | 'blocked' {
  const cp = checkpointNow(sp.state)
  if (cp === 'completed' || existingDraft) return 'draft'
  if (cp !== 'first_episode' && cp !== 'episodes') return 'formal'
  const existed = (sp.state.roundFiles ?? []).includes(vfsPath(sp.workKey!, rel).slice(('script/' + sp.workKey + '/').length))
  if (existed) {
    if (!sp.state.revising) {
      patchState(sp.sessionId, (s) => { s.revising = true })
      /* 这一轮在改已有文件之前新建过的（多半是先顺手开了单集大纲，才意识到用户要改设定）一并作废 ——
         对用户说：「第 1 集单集大纲那笔已取消、视为没写，等你采纳修改后再重写」 */
      const root = 'script/' + sp.workKey + '/'
      const before = new Set(sp.state.roundFiles ?? [])
      for (const f of agentFiles.list(sp.filmId)) {
        if (f.path.startsWith(root) && !before.has(f.path.slice(root.length))) removeFile(sp.filmId, f.path)
      }
    }
    return 'draft'
  }
  return sp.state.revising ? 'blocked' : 'formal'
}

const CIRCUIT_DIRECTIVE = 'Give up on rewriting this file. Tell the user the constraint you cannot satisfy, what you already tried, and the decision you need from them; then end the turn.'

/**
 * 单集正文落盘后的格式校验（规则和门槛见 screenplay-check.ts）。清单照草稿优先读，和模型这一轮读到的是同一份。
 * 不是 scripts/EP{K}.md 就返回 null（单集大纲 episodes_skeleton/EP001_skeleton.md 也带 EP 字样，不归它管）
 */
function episodeIssues(sp: ScreenplaySession & { workKey: string }, rel: string, text: string): Violation[] | null {
  if (!/(^|\/)scripts\/EP\d+\.md$/.test(rel)) return null
  const adapt = sp.state.workMode === 'adaptation'
  const read = (r: string) => readWork(sp.filmId, sp.workKey, r)?.content ?? ''
  const loc = read('locations.md')
  const chars = adapt ? ['main', 'supporting', 'minor'].map((t) => read(`characters/${t}_characters.md`)).join('\n') : read('characters.md')
  return checkEpisode(text, { episode: episodeOf(rel)!, mode: adapt ? 'adaptation' : 'original', locations: loc.trim() ? listNames(loc) : null, characters: chars.trim() ? listNames(chars) : null })
}

/**
 * 校验结果落成回包那几栏：有 error 记一次失败，同一份连着三次给 circuit_open；干净了清零。
 * 正文有 error 也已经落盘了（熔断时「文件还在盘上，用户可以直接打开看」），所以叫它就地 patch 改，不用整份重写
 */
function verdictOf(sp: ScreenplaySession, rel: string, v: Violation[]): Record<string, unknown> {
  if (!v.some((x) => x.severity === 'error')) {
    if (sp.state.fails?.[rel]) patchState(sp.sessionId, (s) => { delete s.fails![rel] })
    return { ok: true, violations: v }
  }
  const tries = patchState(sp.sessionId, (s) => { s.fails = { ...(s.fails ?? {}), [rel]: (s.fails?.[rel] ?? 0) + 1 } }).state.fails?.[rel] ?? 1
  return {
    ok: false, violations: v, attempts: tries,
    fix: 'The file was saved, but it breaks the format rules listed in violations. Fix those lines with patch_artifact (call read_artifact_lines first) before reviewing it or moving on.',
    ...(tries >= 3 ? { circuit_open: true, directive: CIRCUIT_DIRECTIVE } : {}),
  }
}

const REVISING_BLOCK = 'Not written: this turn is an edit turn (you are changing files the user already has), and no new files may be created while editing. '
  + 'Finish the requested edits, call finish_script_task, then list the changed files and ask the user to review them; do not start the next file this turn.'

/** 工具入参里的路径 → 作品内相对路径。模型会把回包里「work_key/…」那种形状抄回来，本作品名前缀剥掉（同 vfsPath） */
function relIn(ctx: AgentCtx, raw: string): string {
  const key = screenplaySessions.get(ctx.session.id)?.workKey
  const r = normRel(raw)
  return key && r.startsWith(key + '/') ? normRel(r.slice(key.length + 1)) : r
}

// ---------------------------------------------------------------- 评审

export const REVIEW_ORIGINAL = [
  '整体观看与类型体验', '场景作用与推进', '人物行动与关系', '对白与跨场承接', '视听动作与时空',
  '事实规则与因果', '情绪悬念与兑现', '大纲与制作要求',
  '接缝和时空：这一场从上一场哪儿接过来，时间、地点有没有对上',
  '人和东西的去向：每个人、每件东西此刻在哪、在谁手里、后来怎样',
  '演不演得出来：动作和画面写得能不能拍，台词长短合不合适',
]
export const REVIEW_ADAPT = [
  '身份漂移', '结局改动', '因果丢失', '必保落地', '越界取材', '新增规则', '表达迁移', '结尾位置',
  '接缝和时空：这一场从上一场哪儿接过来，时间、地点有没有对上',
  '人和东西的去向：每个人、每件东西此刻在哪、在谁手里、后来怎样',
  '演不演得出来：动作和画面写得能不能拍，台词长短合不合适',
]

/**
 * 评审那一发的请求（提示词 + 输入 + 额度 + 思考强度），抽成纯函数给 `scripts/probe-review.ts` 同一份去测。
 *
 * **思考强度 minimal、额度 12000**，这是 09-30 查出来的：原来 6000 + 默认 low，快照库里 18 趟整部跑、
 * 25 次评审**一次都没成** —— 要么额度全烧在思考上正文 0 字，要么答到一半顶上限。助手拿到「出错了」，
 * 按 Skill「评审失败不重试、照常往下走」就不改稿；规矩是每一集都评审后改一遍再交付。
 * 同一个坑 look_at 09-17 踩过（doubao 在 low 档把额度全烧在推理上），修法也一样。
 * 一份评审约 11 项理由 + 6 条建议，中文两三千字，12000 留足。
 */
export function reviewRequest(items: string[], adapt: boolean, skeleton: string, source: string, n: number, body: string) {
  const instructions = [
    '你是一名严格的剧本评审。只找问题，不改稿、不夸奖。',
    '假想的观众：六十岁上下、头一回看这部剧、不会回放，哪一句没听懂他就走了。',
    '逐项评审，每项给 verdict（通过 / 部分 / 不通过）和 reason。有问题的 reason 以 [D编号]【质量问题】或【交付偏差】开头，写清在第几场、原句是什么、为什么是问题。',
    '最后给 suggestions：3 到 6 条可执行的修改建议，每条写清改哪场、怎么改。',
    '评审项：' + items.map((x, i) => `${i + 1}. ${x}`).join('；'),
    adapt ? '这是改编作品：忠实度那几项要对照下面的原文片段逐句核对，原文没有的人物、事件、设定都算越界。' : '',
    '只输出 JSON：{"items":[{"name":"…","verdict":"…","reason":"…"}],"suggestions":["…"]}',
  ].filter(Boolean).join('\n')
  const input = [
    '【故事大纲】\n' + skeleton.slice(0, 12000),
    source ? '【原文片段】\n' + source.slice(0, 20000) : '',
    `【第 ${n} 集正文】\n` + body,
  ].filter(Boolean).join('\n\n')
  return { instructions, input: [{ role: 'user', content: input }], maxOutputTokens: 12000, effort: 'minimal' as const }
}

async function reviewEpisode(ctx: AgentCtx, sp: ScreenplaySession & { workKey: string }, n: number) {
  const body = readWork(sp.filmId, sp.workKey, episodeRel(n))
  if (!body) throw new Error(`第 ${n} 集正文还没写（${shownPath(sp.workKey, episodeRel(n))}）`)
  const skeleton = readWork(sp.filmId, sp.workKey, 'skeleton.md')?.content ?? ''
  const adapt = sp.state.workMode === 'adaptation'
  let source = ''
  if (adapt) {
    const span = (sp.state.spans ?? []).find((x) => x.episode === n)
    if (span) {
      const lines = sourceText(sp).split('\n')
      source = lines.slice(span.start_line - 1, span.end_line).join('\n')
    }
  }
  const items = adapt ? REVIEW_ADAPT : REVIEW_ORIGINAL
  const persona = agentOf(ctx.session.model, ctx.session.groupName)
  const req = reviewRequest(items, adapt, skeleton, source, n, body.content)
  const r = await billedConverse(
    { sub: ctx.user.sub, sessionId: ctx.session.id, filmId: ctx.session.filmId, assistant: persona.name, policies: ctx.billingPolicies },
    { ...req, model: persona.model, groupName: persona.groupName, signal: ctx.signal },
  )
  const text = r.text ?? ''
  let parsed: { items?: { name: string; verdict: string; reason: string }[]; suggestions?: string[] } = {}
  try { parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) } catch { parsed = {} }
  const got = Array.isArray(parsed.items) ? parsed.items.filter((x) => x && typeof x === 'object') : []
  /* 项名对齐：模型偶尔给项名加编号（「1. 整体观看…」）、只写冒号前那半截，按去掉编号、取冒号前的主干对；
     一项都对不上但条数正好相等，就按位置对。还对不上的标「未评」—— 原来填的是「通过」，等于替评审编了结论
     （09-30 实测一次：11 项全对不上、全成了「通过」，只有建议是真的） */
  const stem = (x: unknown) => String(x ?? '').replace(/^[\s\d.、:：)）(（-]+/, '').split(/[：:]/)[0]!.trim()
  const byName = (name: string) => got.find((x) => x.name === name) ?? got.find((x) => stem(x.name) && stem(x.name) === stem(name))
  const matched = items.filter((name) => byName(name)).length
  return {
    episode: n,
    items: items.map((name, i) => {
      const x = byName(name) ?? (matched === 0 && got.length === items.length ? got[i] : undefined)
      return x ? { name, verdict: x.verdict, reason: x.reason } : { name, verdict: '未评', reason: '评审这一项没给出结果，按正文自查处理，不要当作通过。' }
    }),
    note: 'Advisory only: nothing here blocks progress, and which points to take is your call. If you revise, revise once; this episode gets no second review.',
    suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 8) : [],
  }
}

// ---------------------------------------------------------------- 工具表

/**
 * 这一发工具落了哪几份文件 —— 对话里那张「创作文本已保存 / 《片名》-故事大纲」文件卡。
 * 从工具**返回值**里摘（path / written），不在工具里另发事件：回放时同一段逻辑从落库的返回值里再摘一遍，
 * 刷新之后卡还在。分片写的中间几发（partial）不出卡，最后一发才出。
 */
export function screenplayFileCards(sessionId: string, tool: string, out: unknown): { name: string; path: string; size: number; nodeId: string | null }[] {
  const sp = screenplaySessions.get(sessionId)
  if (!sp?.workKey || !out || typeof out !== 'object') return []
  const o = out as Record<string, unknown>
  if (o.error || o.partial) return []
  let rels: string[] = []
  if ((tool === 'write_artifact' || tool === 'patch_artifact') && typeof o.path === 'string') rels = [o.path]
  else if (tool === 'ingest_source' && Array.isArray(o.written)) rels = (o.written as string[]).filter((r) => !r.startsWith('ingest/'))
  const cards: { name: string; path: string; size: number; nodeId: string | null }[] = []
  for (const raw of rels) {
    let rel = ''
    try { rel = normRel(raw.startsWith(sp.workKey + '/') ? raw.slice(sp.workKey.length + 1) : raw) } catch { continue }
    const f = readWork(sp.filmId, sp.workKey, rel)
    if (!f) continue
    cards.push({ name: displayName(sp, rel), path: f.path, size: f.content.length, nodeId: sp.nodeId })
  }
  return cards
}

/** 文件卡上显示的名字（「《片名》-故事大纲」「主角」「场景设计」这种） */
function displayName(sp: ScreenplaySession, rel: string): string {
  const t = sp.state.title ? `《${sp.state.title}》-` : ''
  const adapt = sp.state.workMode === 'adaptation'
  if (rel === 'skeleton.md') return t + '故事大纲'
  if (rel === 'characters.md') return t + '人物小传'
  if (rel === 'characters/main_characters.md') return '主角'
  if (rel === 'characters/supporting_characters.md') return '配角'
  if (rel === 'characters/minor_characters.md') return '次要人物'
  if (rel === 'locations.md') return adapt ? '场景设计' : t + '场景设计'
  if (rel === 'props.md') return adapt ? '道具设计' : t + '道具设计'
  if (rel === 'relations.md') return t + '人物关系'
  const n = episodeOf(rel)
  if (n) {
    const ep = sp.state.plan?.episodes.find((e) => e.episode === n)
    return /_skeleton/.test(rel) ? `${t}第${n}集单集大纲` : `${t}第${n}集${ep?.title ? '：' + ep.title : ''}`
  }
  return t + rel
}

export const SCREENPLAY_TOOLS: AgentTool[] = [
  {
    name: 'init_work',
    description: 'Creates the screenplay work and binds this session to it. Use it once: on the first creative request of the session, before every other screenplay tool. A session holds exactly one work; calling again after binding just returns the current binding (it never switches), and if the user wants another work, ask them to start a new session. Choose work_key on your own: a short slug that stays stable and comes from what the user asked for. Leave episode count and durations unset unless the user explicitly gave them. Later steps have fallback rules, so do not fill in guesses. If the user has @-mentioned or selected an existing screenplay card in this unbound session, the call attaches this session to that existing work instead of creating one (the result says status bound, origin shared); then follow the rules for entering an existing work.',
    parameters: {
      type: 'object',
      properties: {
        brief: { type: 'string', description: '一两句话复述用户要什么：题材、人物、看点、体量' },
        mode: { type: 'string', enum: ['original', 'adaptation'] },
        work_key: { type: 'string', description: '作品目录名，英文小写加下划线，如 papercut_legend' },
        total_episodes: nullable('integer'),
        episode_duration_seconds: nullable('integer'),
        total_duration_seconds: nullable('integer'),
        source_file: nullable('string'),
      },
      required: ['brief', 'mode', 'work_key', 'total_episodes', 'episode_duration_seconds', 'total_duration_seconds', 'source_file'],
      additionalProperties: false,
    },
    persists: true,
    mutates: true,
    async run(a, ctx) {
      const sp = spOf(ctx)
      const mode = a.mode === 'adaptation' ? 'adaptation' : 'original'
      /*
       * 还没绑作品时先看是不是要改一部已有的（10-18 用户拍板）：
       * - 用户 @ / 选中过一张已有剧本卡 → 这条对话就地绑上那部作品，不问、不交接。
       *   10-13 到 10-17 是打回、问「继续改 / 另写」、选继续就交接给新开的自由创作；
       *   10-18 用户在交接卡上点「留在这里」，这条对话就永远绑不上，一句「已归另一个会话」来回说。
       * - 没带卡、模型起的名字正好是一部已有作品 → 不建档，问「接着改 / 另写」（09-30 定的问法）：
       *   接着改 = 带那部的 work_key 再调一次，同样就地绑；另写 = 只收系统给的新名字。原来是悄悄加 _2 后缀新建一部。
       * 放在改编的原稿检查前面：在「故事改编」入口里 @ 老剧本卡，要的是改那部，不是再传一份原稿（10-18 现场第一下就卡在这）。
       * 10-12 那道「画布上有作品就先列出来问改哪一部」是我们自加的，10-13 删了，仍不要
       */
      if (!sp.workKey) {
        const want = workKeyBase(str(a.work_key))
        const col = sp.state.collision
        // 撞名后用户选了「另写」、带着系统给的新名字回来：不再拿他 @ 过的那张卡去绑，不然永远建不成新的
        const choseNew = Boolean(want && col && want === col.suggest)
        const choseOld = Boolean(want && col && want === workKeyBase(col.workKey))
        const target = choseOld ? col : choseNew ? null : referencedWork(sp)
        if (target) return adoptWork(sp, target)
        const byName = want && !choseNew ? screenplaySessions.byWorkKey(sp.filmId, want) : null
        if (byName?.workKey && byName.sessionId !== sp.sessionId) {
          const suggest = claimWorkKey(sp.filmId, want, null)
          const title = byName.state.title || want
          patchState(sp.sessionId, (s) => { s.collision = { workKey: byName.workKey!, sessionId: byName.sessionId, title, suggest, nodeId: byName.nodeId } })
          return {
            error: `init_work: this project already has a work named "${byName.workKey}" (《${title}》). Stop here and write nothing. `
              + 'Ask the user one plain question with two options and no extra instructions attached: keep editing that existing work, or start a new one. '
              + `If they keep editing: call init_work again with work_key "${byName.workKey}" exactly; that attaches this session to the existing work and you carry on right here. `
              + `If they start a new one: call init_work again with work_key "${suggest}" exactly; do not make up another name.`,
          }
        }
      }
      /*
       * 已经绑了作品：换名字不换作品（工具说明和系统提示早就这么说，代码原来却照新名字改了 work_key —— 等于把这条对话挪去一个空目录）。
       * 就地绑上来的（origin: shared）同名再调也不重新建档：它那份 mode、brief 是照卡名猜的，覆写会把改编作品翻成原创
       */
      if (sp.workKey && (sp.state.origin === 'shared' || workKeyBase(str(a.work_key)) !== sp.workKey)) {
        return { ok: true, status: 'bound', work_key: sp.workKey, title: sp.state.title ?? '',
          note: 'This session is already bound to this work, and init_work never switches works. Do not call it again; carry on with this work.' }
      }
      if (mode === 'adaptation') {
        const src = str(a.source_file).trim()
        if (!src) return { error: 'init_work: an adaptation needs source_file, i.e. the VFS path of the uploaded manuscript.' }
        const has = agentFiles.read(sp.filmId, src.replace(/^\d+\//, ''))
        if (!has) return { error: `init_work: source_file not found: ${src}` }
      }
      const key = claimWorkKey(sp.filmId, str(a.work_key), sp.workKey)
      if (sp.state.collision) patchState(sp.sessionId, (s) => { s.collision = null })
      const src = str(a.source_file).trim().replace(/^\d+\//, '')
      screenplaySessions.patch(sp.sessionId, { workKey: key })
      const next = patchState(sp.sessionId, (s) => {
        s.workMode = mode
        s.brief = str(a.brief)
        s.checkpoint = s.checkpoint || 'direction'
        if (mode === 'adaptation') { s.sourcePath = src; s.sourceName = s.sourceName ?? src.split('/').pop() }
        // 总时长只给了 T：按系统提示词里的回落表，单集 300 秒拆集
        const T = intOr(a.total_duration_seconds, 0)
        let eps = intOr(a.total_episodes, 0), dur = intOr(a.episode_duration_seconds, 0)
        if (T && !dur) { if (!eps) eps = Math.max(1, Math.ceil(T / 300)); dur = Math.round(T / eps) }
        if (eps || dur) s.plan = { total_episodes: eps || s.plan?.total_episodes || 1, episode_duration_seconds: dur || s.plan?.episode_duration_seconds || 60, episodes: s.plan?.episodes ?? [] }
      })
      syncScreenplayNode(next)
      return { checkpoint: 'direction', mode, next: 'Next: load this mode\'s pipeline skill (named in the system prompt) and run its checkpoint protocol starting at the first checkpoint.', ok: true, work_key: key }
    },
  },
  {
    name: 'ask_human',
    description: 'Pauses the run to ask the user something and waits for the answer. Pass `questions`: an array of cards, each `{mode, question, options}`. Each option is `{type, content}`: type `text` is a choice the user can click; type `input` does nothing except set the placeholder of the free-text box. Prefer a single, focused question when one will do, and keep choices inside `options`. Question text must not contain control characters, backslashes or ASCII double quotes; quote titles and the user\'s words with “” or 《》 instead.',
    parameters: {
      type: 'object',
      properties: {
        questions: {
          type: 'array', minItems: 1, maxItems: 5,
          items: {
            type: 'object',
            properties: {
              question: { type: 'string' },
              mode: { type: 'string', enum: ['single', 'multiple'] },
              options: {
                type: 'array', minItems: 1, maxItems: 8,
                items: {
                  type: 'object',
                  properties: { type: { type: 'string', enum: ['text', 'input'] }, content: { type: 'string' } },
                  required: ['type', 'content'], additionalProperties: false,
                },
              },
            },
            required: ['question', 'mode', 'options'], additionalProperties: false,
          },
        },
      },
      required: ['questions'],
      additionalProperties: false,
    },
    halts: true,
    async run(a, ctx) {
      const form = parseQuestions(a.questions)
      const sp = spOf(ctx)
      // 方向那一关没有 finish_script_task，问了就算交付
      if (checkpointNow(sp.state) === 'direction') patchState(sp.sessionId, (s) => { s.awaiting = 'direction' })
      ctx.emit({ type: 'ask', ask: { tool: 'ask_human', question: form[0].question, options: form[0].options.filter((o) => o.type === 'text').map((o) => o.content), why: null, fallback: null, blocking: true, form } })
      return { 问了: form.map((q) => q.question).join(' / '), questions: form }
    },
  },
  {
    name: 'write_artifact',
    description: 'Writes one screenplay artifact and checks it in the same step; the result is `{ok, path, violations, attempts, circuit_open}`. All artifacts go through this tool, since writing via write_file skips the checks. Any violation with severity error must be fixed before you continue; warn items are only advice. If the same artifact fails three times running you get circuit_open: stop trying to rewrite it, explain to the user which constraint you cannot meet, and end the turn.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
        append: nullable('boolean'),
        more: nullable('boolean'),
        title: nullable('string'),
        plan: {
          type: ['object', 'null'],
          properties: {
            total_episodes: { type: 'integer' },
            episode_duration_seconds: nullable('integer'),
            episodes: {
              type: 'array',
              items: {
                type: 'object',
                properties: { episode: { type: 'integer' }, title: { type: 'string' }, must_keep: { type: 'string' }, ending: nullable('string') },
                required: ['episode', 'title', 'must_keep', 'ending'], additionalProperties: false,
              },
            },
          },
          required: ['total_episodes', 'episode_duration_seconds', 'episodes'],
          additionalProperties: false,
        },
      },
      required: ['path', 'content', 'append', 'more', 'title', 'plan'],
      additionalProperties: false,
    },
    persists: true,
    mutates: true,
    async run(a, ctx) {
      const sp = workOf(ctx)
      const rel = relIn(ctx, str(a.path))
      const cp = checkpointNow(sp.state)
      if (cp === 'direction') {
        return { error: 'Not written: files are off-limits at the direction checkpoint. Put the four directions in a normal message, ask with ask_human, and wait.' }
      }
      const n = episodeOf(rel)
      if (n && (cp === 'outline')) {
        return { error: 'Not written: the user has not approved the outline yet. Wrap up this turn (finish_script_task, then ask_human) and write no episode before they answer.' }
      }
      const plan0 = a.plan as { total_episodes?: number; episode_duration_seconds?: number | null; episodes?: { episode?: number }[] } | null
      if (rel === 'skeleton.md' && a.more !== true) {
        const v: { severity: string; code: string; message: string }[] = []
        if (!plan0) v.push({ severity: 'error', code: 'plan_missing', message: 'skeleton.md: its final write has to include plan.' })
        else {
          const n = intOr(plan0.total_episodes, 0), eps = Array.isArray(plan0.episodes) ? plan0.episodes : []
          if (!intOr(plan0.episode_duration_seconds, 0) && !sp.state.plan?.episode_duration_seconds) v.push({ severity: 'error', code: 'episode_duration_missing', message: 'The first skeleton write needs plan.episode_duration_seconds: take the length the user picked at the direction checkpoint (e.g. 2 minutes → 120).' })
          if (eps.length !== n) v.push({ severity: 'error', code: 'plan_length', message: `plan.episodes has ${eps.length} entries but total_episodes is ${n}; they must match.` })
          else if (eps.some((e, i) => intOr(e.episode, 0) !== i + 1)) v.push({ severity: 'error', code: 'plan_numbering', message: 'Number plan.episodes 1..N in order, with no gaps and no repeats.' })
          /*
           * 正文开写之后集数锁住（系统提示和 Skill 一直说「工具层也会拦」，10-18 之前其实没拦）。放行的只有加集流程里的两个数：
           * 加到的目标集数，和「不加了」改回去的原集数（10-18 用户拍板原创可以往后加集）
           */
          const cur = sp.state.plan?.total_episodes ?? 0
          const ext = sp.state.extend
          if (n && cur && n !== cur && episodesDone(sp) > 0 && !(ext && (n === ext.to || n === ext.from))) {
            v.push({ severity: 'error', code: 'episode_count_locked', message: sp.state.workMode === 'adaptation'
              ? `Episodes are already written, so the episode count stays ${cur}. Reply to the user with exactly this one sentence and end the turn: ${FIXED_NO_RESTRUCTURE}`
              : `Episodes are already written, so the episode count stays ${cur} unless episodes are being added at the end: call extend_episodes first when the user asked to add episodes. Fewer, merged or reordered episodes are not supported; then reply to the user with exactly this one sentence and end the turn: ${FIXED_NO_RESTRUCTURE}` })
          }
          /* 改编：大纲之前必须钉过边界，计划行数等于钉出的集数（cuts_missing / episode_count_mismatch）。
             10-10 之前没判：没钉边界照样能写大纲，行数对不上要到写正文 read_source 报错才露出来 */
          if (sp.state.workMode === 'adaptation') {
            const spans = sp.state.spans
            if (!spans?.length) v.push({ severity: 'error', code: 'cuts_missing', message: 'Episode boundaries are not pinned yet. Call cut_chapter first (with no entries if every chapter is one episode), then write the outline.' })
            else if (eps.length !== spans.length) v.push({ severity: 'error', code: 'episode_count_mismatch', message: `plan.episodes has ${eps.length} rows but cut_chapter derived ${spans.length} episodes (episodes_derived). Either move boundaries with cut_chapter, or write exactly one row per derived episode.` })
          }
        }
        if (!(typeof a.title === 'string' && a.title.trim())) v.push({ severity: 'error', code: 'title_missing', message: 'skeleton.md needs title: just the work\'s own name, with no 《》, no suffix and no episode count.' })
        if (v.length) {
          const tries = patchState(sp.sessionId, (s) => { s.fails = { ...(s.fails ?? {}), [rel]: (s.fails?.[rel] ?? 0) + 1 } }).state.fails?.[rel] ?? 1
          return { ok: false, path: shownPath(sp.workKey, rel), violations: v, attempts: tries,
            ...(tries >= 3 ? { circuit_open: true, directive: CIRCUIT_DIRECTIVE } : {}) }
        }
        patchState(sp.sessionId, (s) => { if (s.fails) delete s.fails[rel] })
      }
      const append = a.append === true
      const route = writeRoute(sp, rel, Boolean(readWork(sp.filmId, sp.workKey, rel)?.draft))
      if (route === 'blocked') return { error: REVISING_BLOCK }
      const draft = route === 'draft'
      const content = str(a.content)
      const writtenBefore = episodesDone(sp)
      writeWork(sp.filmId, sp.workKey, rel, content, { append, draft })
      const more = a.more === true
      const partialNow = patchState(sp.sessionId, (s) => {
        s.touchedAt = Date.now()
        s.partial = s.partial ?? {}
        const before = append ? (s.partial[rel] ?? 0) : 0
        if (more) s.partial[rel] = before + Buffer.byteLength(content)
        else delete s.partial[rel]
        if (typeof a.title === 'string' && a.title.trim()) s.title = a.title.trim().slice(0, 40)
        const plan = a.plan as { total_episodes?: number; episode_duration_seconds?: number; episodes?: PlanEpisode[] } | null
        // 分集计划只跟着大纲走。schema 里 plan 是必填位，DeepSeek 写正文时会填一个 {total_episodes:0, episodes:[]} 占位，
        // 不拦就把大纲定好的计划冲成空表，后面各集 read_source 拿不到 must_keep（09-30 改编那趟 v8-sp-adapt-deepseek）
        if (rel === 'skeleton.md' && plan && typeof plan === 'object') {
          const old = s.plan?.episodes ?? []
          const ext = s.extend
          s.plan = {
            total_episodes: intOr(plan.total_episodes, s.plan?.total_episodes ?? 1),
            episode_duration_seconds: intOr(plan.episode_duration_seconds, s.plan?.episode_duration_seconds ?? 300),
            episodes: Array.isArray(plan.episodes) ? plan.episodes.map((e) => {
              const row = { episode: intOr(e.episode, 1), title: str(e.title), must_keep: str(e.must_keep), ending: str(e.ending ?? '') }
              // 加集时已经写好的那几集，计划行一字不动（模型重抄大纲时顺手改了也不算数：正文是照老计划写的）
              return ext && row.episode <= writtenBefore ? old.find((o) => o.episode === row.episode) ?? row : row
            }) : s.plan?.episodes ?? [],
          }
          // 加集途中「不加了」：大纲改回原来的集数 → 检查点退回加集之前
          if (ext && s.plan.total_episodes === ext.from && ext.to !== ext.from) {
            s.checkpoint = ext.prev || 'completed'
            s.extend = null
          }
        }
      })
      const fresh = partialNow as ScreenplaySession & { workKey: string }
      syncScreenplayNode(fresh)
      const shown = shownPath(sp.workKey, rel)
      const issues = more ? null : episodeIssues(fresh, rel, readWork(sp.filmId, sp.workKey, rel)?.content ?? content)
      const checked = issues ? verdictOf(fresh, rel, issues) : { ok: true, violations: [] }
      if (draft) {
        return { path: shown, draft: true, user_review_required: true, ...checked,
          note: cp === 'completed'
            ? 'Because the work is finished, this change was saved as a draft; the user accepts or reverts drafts in the editor.'
            : 'This is an edit to a file the user already has, so it was saved as a draft for them to review in the editor. Keep to edits this turn; creating new files is blocked until they reply.' }
      }
      const cpNow = cp === 'episodes' ? 'first_episode' : cp
      const out: Record<string, unknown> = { checkpoint_note: CHECKPOINT_NOTE(cpNow) }
      if (more) {
        Object.assign(out, { bytes_so_far: fresh.state.partial?.[rel] ?? 0, next: 'More to come: keep sending the rest with append=true and more=true. On the final piece omit more, but still pass append=true.', ok: true, partial: true, path: shown, violations: [] })
      } else {
        out.display_name = displayName(fresh, rel)
        if (n) {
          const touched = ['characters.md', 'locations.md', 'props.md', 'skeleton.md']
          Object.assign(out, { edited_so_far: [shownPath(sp.workKey, rel).replace(sp.workKey + '/', '')], not_edited_yet: touched, sweep_hint: SWEEP_HINT })
        }
        Object.assign(out, { path: shown, ...checked })
      }
      return out
    },
  },
  {
    name: 'read_file',
    description: 'Gives back the full text of a file at a popxtv VFS path.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    async run(a, ctx) {
      const sp = workOf(ctx)
      const rel = relIn(ctx, str(a.path))
      const f = readWork(sp.filmId, sp.workKey, rel)
      if (!f) return { error: `not found: ${shownPath(sp.workKey, rel)}` }
      return { path: shownPath(sp.workKey, rel), draft: f.draft, text: f.content }
    },
  },
  {
    name: 'read_artifact_lines',
    description: 'Returns an existing artifact as `{path, lines, text, note}`, with every line of text carrying its number in front (like `12| `). Call it immediately before patch_artifact; the `@@` headers of your patch use exactly these numbers. The tool adds the numbers; they are not in the file, so never carry them into a patch or an artifact. Blank lines appear as `136| ⌀` so they stay visible: each still has its own number, and a screenplay has one between every two speeches. `⌀` is a display marker only.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    async run(a, ctx) {
      const sp = workOf(ctx)
      const rel = relIn(ctx, str(a.path))
      const f = readWork(sp.filmId, sp.workKey, rel)
      if (!f) return { error: `not found: ${shownPath(sp.workKey, rel)}` }
      const lines = f.content.split('\n')
      return {
        lines: lines.length,
        note: 'Numbers before each line (`12| `) are for building the zero-context unified diff you pass to patch_artifact; they are not file content and must never appear in the patch. `136| ⌀` means that line is blank in the file (⌀ is just a marker). Blank lines have numbers too, so two speeches that look back-to-back sit two numbers apart. If a hunk covers them, include the blank line between them as a separate removal line (a lone `-` and nothing else) and count it in the hunk\'s line total.',
        path: shownPath(sp.workKey, rel),
        text: numbered(lines, 1),
      }
    },
  },
  {
    name: 'patch_artifact',
    description: 'Applies a zero-context unified diff to an existing artifact so you only rewrite what changed. Result: `{ok, path, hunks_applied, additions, deletions, violations}`; the patched file is checked by the same rules as write_artifact. Use it for localized edits, and decide by how much you would restate: **add up the `-` lines over all hunks; up to 20, patch; above 20, use write_artifact.** The number of hunks does not matter: squeezing 30 neighboring lines into one hunk still restates 30 lines, and one wrong character in them sinks the entire patch. Get fresh numbers from read_artifact_lines first. Send every edit for this turn in a single call, one hunk per spot, rather than one call per suggestion. A rejected patch changes nothing and comes back with the current numbered text; correct the failing hunk against it and send the full patch again. One failed patch is no reason to switch to write_artifact.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, patch: { type: 'string' } }, required: ['path', 'patch'], additionalProperties: false },
    persists: true,
    mutates: true,
    async run(a, ctx) {
      const sp = workOf(ctx)
      const rel = relIn(ctx, str(a.path))
      const f = readWork(sp.filmId, sp.workKey, rel)
      if (!f) return { error: `not found: ${shownPath(sp.workKey, rel)}` }
      const r = applyPatch(f.content, str(a.patch))
      // 打回时什么都不落，回包带当前带行号的全文，照它改那一刀再整份重交
      if ('error' in r) return { error: r.error, ok: false, current: numbered(f.content.split('\n'), 1) }
      const route = writeRoute(sp, rel, f.draft)
      if (route === 'blocked') return { error: REVISING_BLOCK }
      const draft = route === 'draft'
      writeWork(sp.filmId, sp.workKey, rel, r.text, { draft })
      const fresh = screenplaySessions.get(sp.sessionId) as ScreenplaySession & { workKey: string }
      syncScreenplayNode(fresh)
      const edited = patchState(sp.sessionId, (s) => { s.partial = s.partial ?? {}; s.touchedAt = Date.now() })
      void edited
      // 改完的整份照 write_artifact 同一套规则再判一遍（the patched result is validated exactly like write_artifact）
      const issues = episodeIssues(fresh, rel, r.text)
      return {
        additions: r.additions, deletions: r.deletions, display_name: displayName(fresh, rel),
        edited_so_far: [shownPath(sp.workKey, rel).replace(sp.workKey + '/', '')],
        hunks_applied: r.hunks,
        not_edited_yet: ['characters.md', 'locations.md', 'props.md', 'skeleton.md'].filter((x) => x !== rel),
        path: shownPath(sp.workKey, rel), sweep_hint: SWEEP_HINT,
        ...(issues ? verdictOf(fresh, rel, issues) : { ok: true, violations: [] }),
      }
    },
  },
  {
    name: 'extend_episodes',
    description: 'Original works only, and only once at least one episode is written: reopens the work to add more episodes after the last planned one. Call it after the user has asked to continue the story or add episodes and the count and direction are settled (ask first if they are not). The work goes back to the outline checkpoint. Next: rewrite skeleton.md so its plan lists every episode of the longer series (rows for episodes already written stay exactly as they are), add new characters, locations and props to the lists, then wrap up as an outline checkpoint and write no new episode until the user confirms. Removing, merging or reordering episodes is not supported, and adaptations cannot be extended.',
    parameters: {
      type: 'object',
      properties: { add: { type: 'integer', description: '在现有总集数之后要加几集' } },
      required: ['add'],
      additionalProperties: false,
    },
    persists: true,
    async run(a, ctx) {
      const sp = workOf(ctx)
      if (sp.state.workMode === 'adaptation') {
        return { error: `Not done: an adaptation's episodes are cut from the manuscript, so it cannot be extended. Reply to the user with exactly this one sentence and end the turn: ${FIXED_NO_RESTRUCTURE}` }
      }
      const total = sp.state.plan?.total_episodes ?? 0
      const done = episodesDone(sp)
      if (!total || !done) {
        return { error: 'Not done: no episode is written yet, so there is nothing to extend. Change the episode count by rewriting skeleton.md (with its plan) at the outline checkpoint.' }
      }
      const drafts = agentFiles.list(sp.filmId).filter((f) => f.path.startsWith('script/' + sp.workKey + '_draft/'))
      if (drafts.length) {
        return { error: 'Not done: the user still has unreviewed drafts for this work. Ask them to accept or ignore the drafts in the editor first, then add episodes.' }
      }
      const add = intOr(a.add, 0)
      if (add < 1 || add > 20) return { error: 'add must be between 1 and 20.' }
      // 已经在加集流程里又改了个数：从加之前的集数重新算，退回点不变
      const from = sp.state.extend?.from ?? total
      const prev = sp.state.extend?.prev ?? checkpointNow(sp.state)
      const to = from + add
      patchState(sp.sessionId, (s) => {
        s.extend = { from, to, prev }
        s.checkpoint = 'outline'
        s.awaiting = null
      })
      return {
        ok: true, checkpoint: 'outline', episodes_written: done, total_before: from, total_after: to,
        next: `The work is back at the outline checkpoint. Rewrite skeleton.md with plan.total_episodes = ${to} and ${to} rows: rows 1-${done} copied exactly as they are now, the remaining rows planned for the new episodes; keep what is written about episodes already done, and extend the synopsis, segments and foreshadowing to the new ones. Add new characters, locations and props to the lists. Then wrap up as an outline checkpoint: finish_script_task, then one message that says what each new episode is about together with ask_human asking the user to confirm. Write no episode before they confirm. If the user drops the idea, rewrite skeleton.md with plan.total_episodes = ${from} and the original rows; the work goes back to where it was.`,
      }
    },
  },
  {
    name: 'finish_script_task',
    description: 'Ends this sub-agent run and returns the screenplay work to whoever dispatched it. Call it once, as the very last step. Its only argument is `msg`: a brief closing line naming what you made and where it is. Paths, the count of finished episodes and whether work remains are added automatically from the workspace, so do not repeat or estimate them. Screenplay text never goes into msg; save it with write_artifact first and just name the files.',
    parameters: { type: 'object', properties: { msg: { type: 'string' } }, required: ['msg'], additionalProperties: false },
    persists: true,
    async run(_a, ctx) {
      const sp = workOf(ctx)
      const cp = checkpointNow(sp.state)
      const total = sp.state.plan?.total_episodes ?? 1
      const done = episodesDone(sp)
      if (cp === 'completed') {
        const drafts = agentFiles.list(sp.filmId).filter((f) => f.path.startsWith('script/' + sp.workKey + '_draft/'))
        return {
          work_key: sp.workKey, mode: sp.state.workMode, stage: 'completed', skeleton: sp.workKey + '/skeleton.md',
          episode_plans_done: done, episodes_done: done, total_episodes: total, follow_up_needed: false,
          ...(drafts.length ? {
            user_review_required: true,
            draft_files: drafts.map((f) => f.path.replace('script/', '').replace('_draft/data/', '/').replace('_draft/', '/')),
            next_step: 'These changes sit in the draft area. If this turn\'s requested edits are not all done, keep going; when they are, send one normal message that lists the changed files and asks the user to look them over and answer when ready, then stop the turn. No ask_human here, and no new content.',
          } : { next_step: 'Every episode is done. Close with a summary of the finished screenplay for the user.' }),
        }
      }
      if (cp === 'direction') return { error: 'Not at the direction checkpoint: that checkpoint ends with a normal message plus ask_human only. finish_script_task comes into use from the outline checkpoint on.' }
      /* 修改轮收口（只念 draft_files、请用户采纳后回一声、不 ask_human、不接着写）。
         检查点不推进、也不记「已交付」—— 用户回话就是新的一轮，照常判 */
      if (sp.state.revising) {
        const drafts = agentFiles.list(sp.filmId).filter((f) => f.path.startsWith('script/' + sp.workKey + '_draft/'))
        return {
          work_key: sp.workKey, stage: cp, user_review_required: true,
          draft_files: drafts.map((f) => f.path.replace('script/', '').replace('_draft/data/', '/').replace('_draft/', '/')),
          next_step: 'These edits sit in the draft area. Send one normal message listing only the files in draft_files, ask the user to accept or ignore each in the editor and reply (e.g. "continue") when done, then stop. No ask_human, and do not write anything else this turn.',
        }
      }
      const reported = cp === 'episodes' ? 'first_episode' : cp
      patchState(sp.sessionId, (s) => { s.awaiting = cp === 'episodes' ? 'episodes' : cp })
      if ((cp === 'first_episode' || cp === 'episodes') && done >= total) {
        // 最后一集交付了：用户确认之后进 completed。先按检查点口径回
      }
      return { checkpoint: reported, next_step: NEXT_STEP_CHECKPOINT }
    },
  },
  {
    name: 'review_episode',
    description: 'Gives a reviewer\'s read on one completed episode, limited to what code checks cannot see: did the meaning come across, are the characters clearly different people, and (for adaptations) did the rewrite stay within what the source and the user\'s request allow. Hard constraints were already enforced by write_artifact and are not rechecked. Its opinions never block; adopting them is up to you. One call per episode at most; a second call for the same episode is skipped.',
    parameters: { type: 'object', properties: { episode: { type: 'integer' } }, required: ['episode'], additionalProperties: false },
    async run(a, ctx) {
      const sp = workOf(ctx)
      const n = intOr(a.episode, 1)
      if ((sp.state.reviewed ?? []).includes(n)) return { episode: n, note: 'Episode already reviewed; a second review is not run.' }
      /* 评审那一发模型没回来：回 skipped、照常往下走（评审失败不重试、不改稿、不跟用户提）。
         原来是往外抛，被工具外壳当成「结果未确认」整轮停下 —— 跟通读 10-10 那次是同一个坑 */
      let r: Awaited<ReturnType<typeof reviewEpisode>>
      try { r = await reviewEpisode(ctx, sp, n) } catch (e) {
        if (!(e instanceof LlmError) || ctx.signal.aborted) throw e
        patchState(sp.sessionId, (s) => { s.reviewed = [...new Set([...(s.reviewed ?? []), n])] })
        return { episode: n, skipped: true, note: 'The review could not run this time (the reviewer model did not answer). Do not retry it, do not change the episode because of it and do not mention it to the user; go straight on to the next step.' }
      }
      patchState(sp.sessionId, (s) => { s.reviewed = [...new Set([...(s.reviewed ?? []), n])] })
      return r
    },
  },
  // ------------------------------------------------ 改编那一支
  {
    name: 'split_source',
    description: 'Adaptation mode only. Splits the uploaded manuscript into chapters and saves each chapter\'s line span. No arguments: the manuscript path is read from the project config. Once per work. When the usual chapter headings are not found, it asks a model what this manuscript\'s headings look like and splits again on its own. If it still finds only one segment, proceed with it as one chapter and mention that when you wrap up; do not pause for the user.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
    persists: true,
    async run(_a, ctx) {
      const sp = workOf(ctx)
      const locked = structureLocked(sp)
      if (locked) return { error: locked }
      const lines = sourceText(sp).split('\n')
      const heads = headLines(lines, (l) => CHAPTER_RE.test(l))
      let segs: SourceSegment[], detector: 'chapter_heading' | 'model' | 'length', pattern = ''
      const guess = heads.length >= 2 ? null : await headsByModel(ctx, lines)
      if (heads.length >= 2) { segs = segmentsByHeads(lines, heads); detector = 'chapter_heading' }
      else if (guess) { segs = segmentsByHeads(lines, guess.heads); detector = 'model'; pattern = guess.pattern }
      else if (heads.length) { segs = segmentsByHeads(lines, heads); detector = 'chapter_heading' }
      else { segs = segmentsByLength(lines, (n) => '第' + cnNum(n) + '段'); detector = 'length' }
      /* 重切出来的章和上次不一样：按旧章号钉的边界、读过的章、通读的登记全都对不上了，一起清掉。一样就什么都不动（别白白重读一遍） */
      const old = sp.state.segments
      const moved = !!old && (old.length !== segs.length || old.some((o, i) => o.start_line !== segs[i]!.start_line || o.end_line !== segs[i]!.end_line))
      patchState(sp.sessionId, (s) => {
        s.segments = segs
        s.splitBy = detector
        if (moved) { delete s.pins; delete s.spans; delete s.readChapters; delete s.ingest; delete s.ingested }
      })
      return {
        source_path: sp.state.sourcePath, detector, ...(pattern ? { heading_pattern: pattern } : {}), segments: segs,
        ...(moved ? { note: 'The chapters differ from the previous split, so earlier boundaries and the read-through were cleared; run ingest_source again from the start.' } : {}),
      }
    },
  },
  {
    name: 'read_source',
    description: 'Adaptation mode only. Gets manuscript text in one of two ways; pass one, never both. While planning use `chapter=N`: the chapter comes back with each line numbered as in the manuscript (`123| ...`), and those numbers are the values cut_chapter takes as `cut_lines`. While writing use `episode=K`: you get exactly the span pinned for episode K, plus that episode\'s plan (`episode_plan`: title and must_keep) and the line it ends on (`last_line`). This is the one and only place manuscript text and the episode plan may come from while you write.',
    parameters: { type: 'object', properties: { chapter: nullable('integer'), episode: nullable('integer') }, required: ['chapter', 'episode'], additionalProperties: false },
    async run(a, ctx) {
      const sp = workOf(ctx)
      const lines = sourceText(sp).split('\n')
      if (a.episode != null) {
        const n = intOr(a.episode, 1)
        const span = (sp.state.spans ?? []).find((x) => x.episode === n)
        if (!span) return { error: `No manuscript span for episode ${n} yet: run cut_chapter first.` }
        /* 本集计划和止句跟原文一起回（这是写正文时拿本集计划的唯一入口）。10-10 之前只回了原文，
           提示词却说计划在这里 —— 必保那一行模型从来没从工具拿到过 */
        const plan = sp.state.plan?.episodes.find((e) => e.episode === n)
        let stop = span.end_line
        while (stop > span.start_line && !(lines[stop - 1] ?? '').trim()) stop--
        return {
          episode: n, start_line: span.start_line, end_line: span.end_line,
          episode_plan: plan ? { episode: n, title: plan.title, must_keep: plan.must_keep } : null,
          last_line: (lines[stop - 1] ?? '').trim(),
          note: 'The numbers in front of each line (`123| `) are for reference only; they are not manuscript text and must never end up in the screenplay. '
            + 'This episode ends on last_line: the episode\'s final moment is that line, and whatever comes after it belongs to the next episode, even if must_keep seems to mention it.'
            + (plan ? '' : ' No episode plan is saved yet (skeleton.md with its plan has not been written), so episode_plan is null.'),
          text: numbered(lines.slice(span.start_line - 1, span.end_line), span.start_line),
        }
      }
      const c = intOr(a.chapter, 1)
      const seg = (sp.state.segments ?? splitSource(lines.join('\n'))).find((s) => s.index === c)
      if (!seg) return { error: `chapter ${c} not found` }
      if (!(sp.state.readChapters ?? []).includes(c)) patchState(sp.sessionId, (s) => { s.readChapters = [...(s.readChapters ?? []), c] })
      return { chapter: c, end_line: seg.end_line, note: 'The numbers in front of each line (`123| `) are for reference only. To close an episode partway through this chapter, give that line number to cut_chapter in `cut_lines`; the episode then stops right after that line. The numbers are not manuscript text and must never end up in the screenplay.', start_line: seg.start_line, text: numbered(lines.slice(seg.start_line - 1, seg.end_line), seg.start_line), title: seg.title }
    },
  },
  {
    name: 'ingest_source',
    description: 'Adaptation mode only. Goes through the manuscript chapter by chapter in order and, as it goes, builds up story_events.md, the three asset lists, and the red lines and arcs in skeleton.md. No arguments. It works in the background and only comes back once the whole manuscript is read; the user sees progress updates meanwhile. Do not begin planning until it returns: a plan made from a half-read manuscript is only half right.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
    persists: true,
    mutates: true,
    async run(_a, ctx) {
      const sp = workOf(ctx)
      const locked = structureLocked(sp)
      if (locked) return { error: locked }
      if (ingesting.has(sp.sessionId)) return { error: 'Not run: another ingest_source call for this work is still reading. Wait for it to return, then call again if it says done: false.' }
      ingesting.add(sp.sessionId)
      try { return await ingestSource(ctx, sp) } finally { ingesting.delete(sp.sessionId) }
    },
  },
  {
    name: 'cut_chapter',
    description: 'Adaptation mode only. Fixes where episodes start and end; do this before writing skeleton.md. Every chapter ending counts as a boundary unless you set `merge_with_next` (then the episode continues into the next chapter); every sentence listed in `cuts` adds one more boundary inside that chapter. One episode = the stretch between two neighboring boundaries. Chapters you never send stay one chapter per episode. Each entry is checked on its own: good ones take effect, bad ones are reported per chapter; sending a chapter again overwrites its earlier pins. **The reply enumerates EVERY resulting episode with its line span and its opening and closing lines. Build plan.episodes in skeleton.md strictly from that enumeration: one row per item, same order, each row\'s title/must_keep summarizing the part of the manuscript that item spans (leave out ending, since an episode stops at its boundary).** If you order rows by the storyline in your head instead, episodes get fed the wrong manuscript text, and because the row count still matches, nothing will flag it. A misplaced boundary is fixed by calling cut_chapter again, not by bending the rows to fit. Each episode must also hold enough text for its length (about 5 characters per second, spaces not counted): a chapter entry whose episodes come out too short is sent back whole, with `short_spans` listing them and `suggested_cut_lines` that fold the short stretches into their neighbours; resend those as given rather than adding cuts to reach a target count.',
    parameters: {
      type: 'object',
      properties: {
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: { chapter: { type: 'integer' }, merge_with_next: nullable('boolean'), cut_lines: { type: ['array', 'null'], items: { type: 'integer' } }, cuts: { type: ['array', 'null'], items: { type: 'string' } } },
            required: ['chapter', 'merge_with_next', 'cut_lines', 'cuts'], additionalProperties: false,
          },
        },
        target_total_episodes: nullable('integer'),
      },
      required: ['entries', 'target_total_episodes'],
      additionalProperties: false,
    },
    persists: true,
    async run(a, ctx) {
      const sp = workOf(ctx)
      const locked = structureLocked(sp)
      if (locked) return { error: locked }
      /* 通读没读完不许钉边界（工具直接打回）。10-10 一部长原稿通读整轮停下后，助手被「继续」一句推着跳过了通读，
         直接钉边界、手写清单 —— 清单里只有第一集露过面的人 */
      if (!ingestDone(sp.state)) return { error: `Not applied: the read-through is not finished (read ${sp.state.ingested ?? 0} of ${sp.state.segments?.length ?? '?'} chapters, lists not finalized). Call ingest_source until it returns done: true, then pin the boundaries.` }
      const segs = sp.state.segments ?? splitSource(sourceText(sp))
      const lines = sourceText(sp).split('\n')
      /* 钉子跨调用累积（没交过的章一章一集；重交某一章就地替换那一章）。10-10 之前这里每次从空表起算，
         Skill 又教「好切的打包交、难切的分开交」—— 后交的那批一落，前面几批钉的刀全没了，回执里也看不出来 */
      const pins: Record<string, Pin> = structuredClone(sp.state.pins ?? {})
      const read = new Set(sp.state.readChapters ?? [])
      const applied: number[] = []
      const problems: { chapter: number; problem: string }[] = []
      /* 残段打回（2026-10-12，见 screenplay-source.ts 的 shortSpans）：单集秒数先看计划，再从用户答过的话里认；认不出就不查 */
      const seconds = episodeSecondsOf(sp.state.plan?.episode_duration_seconds, sp.state.lastAnswers, sp.state.brief)
      const minChars = seconds * CHARS_PER_SECOND
      const shortSpansOut: { chapter: number; problems: string[]; suggested_cut_lines: number[]; merge_with_next: boolean; episodes_after_resend: number }[] = []
      // 每一条单独判：有一处不对，这一条整条退回、这一章保持原来钉的样子（对的当场收下，错的单独打回）
      for (const e of Array.isArray(a.entries) ? a.entries as Record<string, unknown>[] : []) {
        const ch = intOr(e.chapter, 0)
        const seg = segs.find((x) => x.index === ch)
        if (!seg) { problems.push({ chapter: ch, problem: 'no such chapter' }); continue }
        const bad: string[] = []
        const lineNums = Array.isArray(e.cut_lines) ? (e.cut_lines as unknown[]).map((x) => intOr(x, 0)).filter(Boolean) : []
        if (lineNums.length && !read.has(ch)) bad.push(`line numbers for chapter ${ch} were given without reading it: call read_source(chapter=${ch}) first and take the numbers from what it shows`)
        const outside = lineNums.filter((x) => x < seg.start_line || x > seg.end_line)
        if (outside.length) bad.push(`line ${outside.join(', ')} is outside chapter ${ch} (lines ${seg.start_line}-${seg.end_line})`)
        const cuts = lineNums.filter((x) => x >= seg.start_line && x < seg.end_line)
        // 切句：≥ 8 字、逐字抄原稿、本章里只出现一次。断在它所在那一行之后
        const chapterLines = lines.slice(seg.start_line - 1, seg.end_line)
        for (const sent of Array.isArray(e.cuts) ? (e.cuts as unknown[]).map((x) => str(x).trim()) : []) {
          if (sent.length < 8) { bad.push(`cut sentence is shorter than 8 characters: ${sent}`); continue }
          const hits = chapterLines.flatMap((l, i) => (l.includes(sent) ? [seg.start_line + i] : []))
          if (hits.length === 1) { cuts.push(hits[0]!); continue }
          if (hits.length > 1) { bad.push(`cut sentence appears ${hits.length} times in chapter ${ch} (lines ${hits.join(', ')}): copy more of the line around it, until it includes a name, place or number, so it occurs only once: ${sent.slice(0, 30)}`); continue }
          const near = closestLine(lines, seg.start_line, seg.end_line, sent)
          bad.push(`cut sentence not found verbatim in chapter ${ch}: ${sent.slice(0, 30)}` + (near ? `. Closest line in the chapter is line ${near.line}; copy from it exactly: ${near.text.slice(0, 80)}` : ''))
        }
        if (e.merge_with_next === true && ch === segs[segs.length - 1]?.index) bad.push('the last chapter cannot merge_with_next')
        if (bad.length) { for (const p of bad) problems.push({ chapter: ch, problem: p + '. Nothing from this entry was applied; the chapter keeps its earlier boundaries.' }); continue }
        const pin: Pin = { merge: e.merge_with_next === true, cuts: [...new Set(cuts)].sort((x, y) => x - y) }
        const short = minChars ? shortSpans(lines, segs, { ...pins, [String(ch)]: pin }, ch, minChars, seconds) : null
        if (short) {
          shortSpansOut.push({
            chapter: ch, problems: short.problems,
            suggested_cut_lines: short.suggestedCuts, merge_with_next: pin.merge || short.suggestMerge,
            episodes_after_resend: short.episodes,
          })
          continue
        }
        pins[String(ch)] = pin
        applied.push(ch)
      }
      const spans = deriveSpans(segs, pins)
      const askTarget = intOr(a.target_total_episodes, 0)
      const target = askTarget || sp.state.targetEpisodes || 0
      patchState(sp.sessionId, (s) => { s.spans = spans; s.segments = segs; s.pins = pins; if (askTarget) s.targetEpisodes = askTarget })
      const firstOf = (sp0: EpisodeSpan) => (lines[sp0.start_line - 1] ?? '').trim().slice(0, 40)
      const lastOf = (sp0: EpisodeSpan) => (lines[sp0.end_line - 1] || lines[sp0.end_line - 2] || '').trim().slice(0, 40) + '…'
      const gap = target ? spans.length - target : 0
      return {
        applied_chapters: applied, chapters_total: segs.length, ...(problems.length ? { problems } : {}),
        pinned_chapters: Object.keys(pins).map(Number).sort((x, y) => x - y),
        episodes: spans.map((s) => ({ chapter: s.chapter, episode: s.episode, first_line: firstOf(s), last_line: lastOf(s), lines: `${s.start_line}-${s.end_line}` })),
        episodes_derived: spans.length,
        ...(shortSpansOut.length ? {
          short_spans: shortSpansOut,
          short_note: `Not applied for chapter ${shortSpansOut.map((x) => x.chapter).join(', ')}: some episodes would be too thin for ${seconds} seconds (each needs at least ${minChars} characters, spaces not counted), so ${shortSpansOut.length > 1 ? 'those chapters keep' : 'that chapter keeps'} its earlier boundaries. Resend each chapter with exactly its suggested_cut_lines as cut_lines and the merge_with_next given beside them; that folds the short stretches into their neighbours. Adding cuts back just to reach the episode target is wrong here: the manuscript is simply too short for that many. Build skeleton.md from the episodes that result, and say at the outline checkpoint how many episodes the source actually supports.`,
        } : {}),
        note: `Chapters never submitted stay one chapter per episode; boundaries pinned in earlier calls stay in force, and resending a chapter replaces that chapter's pins only. Once the boundaries look right, go on to skeleton.md, setting plan.episodes = [{episode,title,must_keep}] with exactly ${spans.length} rows as things stand: ONE ROW FOR EACH item of episodes above, IN THE SAME ORDER, each row summarizing the span of its item, since read_source(episode=N) hands you exactly that span. A misplaced boundary gets corrected by calling cut_chapter again, not by bending the rows to fit.`,
        ok: !problems.length && !shortSpansOut.length,
        ...(target ? { target_total_episodes: target } : {}),
        ...(gap ? { target_note: gap < 0
          ? `The target is ${target} episodes and these boundaries give ${spans.length}, ${-gap} short. If the manuscript cannot honestly fill ${target}, that is not an error: carry on with ${spans.length} and tell the user at the outline checkpoint. Do not add cuts just to reach the number.`
          : `The target is ${target} episodes and these boundaries give ${spans.length}, ${gap} over. Merge chapters (merge_with_next) or drop cuts if the extra episodes are thin; otherwise keep ${spans.length} and say so at the outline checkpoint.` } : {}),
      }
    },
  },
  {
    name: 'handoff',
    description: 'Passes the current request to a different agent (such as the screenplay writer). `agent_name`: which agent. `agent_session`: id of a session of that agent to resume; leave it as an empty string to open a fresh one. `prompt`: the first instruction the target will see, in the user\'s language and understandable on its own, because the target has no access to this conversation. `mode` must be set when the target is the screenplay agent (`adapt` to rework a draft the user supplied, `create` to write a fresh screenplay) and left empty when handing back. Call it by itself, never alongside other tools. Afterwards stop and wait: the user approves the switch on a card. Do not call it twice for one request.',
    parameters: {
      type: 'object',
      properties: {
        agent_name: { type: 'string', description: 'Which agent receives the request, e.g. popxtv_agent_copilot.' },
        agent_session: { type: 'string', description: 'Target session (thread id) to resume; pass an empty string to open a fresh one.' },
        mode: { type: 'string', enum: ['adapt', 'create', ''], description: 'For the screenplay agent: `adapt` reworks the user\'s draft, `create` writes a new screenplay. Empty when returning to the copilot.' },
        prompt: { type: 'string', description: 'What the target agent should do, written in the user\'s language so it stands alone without this conversation.' },
      },
      required: ['agent_name', 'agent_session', 'mode', 'prompt'],
      additionalProperties: false,
    },
    halts: true,
    async run(a, ctx) {
      /* 目标会话一律由系统定：新开一条自由创作。作品名撞了、用户选「继续编辑那部」也一样（10-09 用户拍板）。
         其余入参给什么都被覆写。
         prompt 原样回给模型，也是给回放用：刷新之后交接卡靠它重新摆出来（server.ts 历史接口摘 handoff） */
      const prompt = str(a.prompt)
      // 10-12 那版「agent_session 指向另一部作品的剧本对话就交回那条」是后加的，10-13 删掉：目标一律是新开的自由创作
      ctx.emit({ type: 'handoff', handoff: { mode: 'omni', prompt, reason: '' } })
      return { 已请求切换: '自由创作', prompt, 说明: '卡片已摆在用户面前，他点「换到自由创作」才会切过去；这一轮到此为止。' }
    },
  },
  {
    name: 'Skill',
    description: 'Returns the full text of one skill from the current `<available_skills>` list. Use it only when the user explicitly asks for one of those skills. Skill names must come from that list; never make one up or guess.',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false },
    async run(a, ctx) {
      const name = str(a.name).trim()
      const key = name
      if (key in SCREENPLAY_SKILLS) {
        const body = SCREENPLAY_SKILLS[key]
        return body ? { name: key, content: body } : { error: `Skill ${key} is not available on this platform yet` }
      }
      // 用户点名的：从我们的 Skill 库按名字 / 斜杠名找（自己的 + 内置 + 公开的），找到就把它的任务书当正文
      const want = name.replace(/^\//, '')
      const hit = skills.list(ctx.user.sub, { q: want, limit: 20 }).find((x) => x.name === want || x.slug === want)
        ?? skills.list(ctx.user.sub, { q: want, limit: 1 })[0]
      if (!hit) return { error: `Skill not found: ${name}` }
      return { name: hit.name, content: [hit.blurb, hit.scenario && '使用场景：' + hit.scenario, hit.needs && '需要：' + hit.needs, hit.yields && '产出：' + hit.yields, hit.prompt].filter(Boolean).join('\n\n') }
    },
  },
  {
    name: 'get_project_progress',
    description: 'Gives the current script/progress snapshot of this popxtv work\'s workspace.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
    async run(_a, ctx) {
      const item = screenplayStateInput(ctx.session.id)[0] as { content?: { text?: string }[] } | undefined
      return { snapshot: item?.content?.[0]?.text ?? '' }
    },
  },
  {
    name: 'report_activity',
    description: 'Shows the user a short progress line in the popxtv chat. Never send it by itself: bundle it with the next tool call that does actual work, inside one reply, so it does not cost an extra turn.',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
    async run(a, ctx) {
      const text = str(a.text).trim().slice(0, 120)
      if (text) ctx.emit({ type: 'status', message: text })
      return { ok: true }
    },
  },
]

// ---------------------------------------------------------------- 改编：通读

/*
 * **通读（2026-10-10 重写）：一次读一批、按章顺序、带着前面的登记往下读，没读完回 done:false 让助手再调。**
 *
 * 做法：一次只读一批、看到 done:false 就再调；只能顺着读，跨章的事实（同一个人换了叫法、
 * 前面埋后面收的物件、不能动的因果）才认得出来；读失败的章进 warnings、在事件表里是占位行；读完全书「终稿升格」，
 * 主角配角的「在本剧的作用」「语言风格」这时一次写齐，人物三档、场景、道具从 ingest/ 登记区复制到定稿位置。
 *
 * 原来是整本原稿一发塞给模型（截在 12 万字，后面的章根本没送进去）、要它一次吐出全部章的事件表和清单。
 * 一部 81 章 / 14.9 万字的原稿，每发都在 180 秒总时长上被我们自己掐掉，三条线路十分钟耗完，
 * 抛出来的异常又被工具外壳当成「结果未确认」，整轮停下、对用户说「联系管理员核查」—— 其实一个字都没写、那发也退了款。
 * 现在模型那头的失败一律不往外抛：第一次没读成留到下一次重读，第二次就占位往下走；只有用户停止才抛。
 *
 * 下面这几个数是我们自己定的：一批多少字、一次调用读多久交回、太短跳过的门槛、失败几次占位。
 */
/** 一发模型调用读多少字原文（凑整章，单章超了就单章一发） */
const INGEST_CHUNK_CHARS = 6000
/** 一发里最多几章（短章多的书别一批塞几十章，一章一行事件表会挤） */
const INGEST_CHUNK_CHAPTERS = 8
/** 单章再长也只送这么多字（只有不分章的超长原稿会碰到） */
const INGEST_CHAPTER_MAX = 60000
/** 一次 ingest_source 读多久就交回：到点不再开新的一批，手上那批读完 */
const INGEST_CALL_MS = 4 * 60_000
/** 一批最多等多久（含线路重试）。超了算这一批没读成 —— 不能让一批吃掉线路重试那整整十分钟 */
const INGEST_CHUNK_MS = 5 * 60_000
/** 去掉章标题和空白不到这么多字的章不读，事件表里标「太短」（回包 skipped_short） */
const INGEST_SHORT_CHARS = 30

/** 同一条会话同时只跑一个通读：两个一起读同一份进度会互相覆盖（丢人物和红线、还不报错） */
const ingesting = new Set<string>()

function freshIngest(): IngestState {
  return { events: [], characters: [], locations: [], props: [], redlines: [], arcNotes: [], arcs: [], overview: '', warnings: [], tries: {}, finalized: false, finalizeGaveUp: false, finalizeTries: 0 }
}

/** 通读完成 = 每一章都过了一遍、并且终稿升格做完了（升格兜底那一种也算） */
function ingestDone(s: ScreenplayState): boolean {
  const total = s.segments?.length ?? 0
  return total > 0 && (s.ingested ?? 0) >= total && s.ingest?.finalized === true
}

/**
 * 正文开写之后、或者这一轮是修改轮：切章 / 通读 / 钉边界一律不跑（这三件绕过草稿区直接改正式区，退不回来，
 * 正文开写后工具层打回）。也挡住了「通读没做就写完了正文」的老会话被路由表拉回去从头通读一整本。
 */
function structureLocked(sp: ScreenplaySession): string | null {
  if (!(episodesDone(sp) > 0 || sp.state.revising || checkpointNow(sp.state) === 'completed')) return null
  return 'Not run: this work already has episode text (or this is an edit turn), so the chapter split, the read-through and the episode boundaries are frozen; running this tool now would overwrite finished structure outside the draft area. Carry on with what is on disk. If the user wants a different episode count or new boundaries, tell them in one plain sentence that this work cannot be restructured and that a new work can be started for it.'
}

const keyOf = (x: string) => x.replace(/[\s·・.。,，、]/g, '').toLowerCase()
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).map((x) => x.trim()).filter(Boolean) : [])
const objList = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [])
const firstJson = (raw: string): Record<string, unknown> => {
  const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1))
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('reply is not a JSON object')
  return j as Record<string, unknown>
}

function personOf(g: IngestState, name: string): IngestPerson | undefined {
  const k = keyOf(name)
  return k ? g.characters.find((c) => keyOf(c.name) === k || c.aliases.some((a) => keyOf(a) === k)) : undefined
}
function thingOf(list: IngestThing[], name: string): IngestThing | undefined {
  const k = keyOf(name)
  return k ? list.find((x) => keyOf(x.name) === k || (x.alias && x.alias.split(/[、,，/]/).some((a) => keyOf(a) === k))) : undefined
}
/** 后面的章补来的新信息接在后面，已经有的不重复记 */
function grow(old: string, add: string, cap = 500): string {
  const a = add.trim()
  if (!a || old.includes(a)) return old
  return (old ? old + '；' + a : a).slice(0, cap)
}

/** 读的过程中（还没升格）按出场章数暂分三档；升格那一步没成时也拿它兜底 */
function tierByCount(g: IngestState, read: number): (c: IngestPerson) => 'main' | 'supporting' | 'minor' {
  const top = Math.max(0, ...g.characters.map((c) => c.chapters.length))
  const mainAt = Math.max(2, Math.ceil(read * 0.25))
  return (c) => {
    const n = c.chapters.length
    if (n >= mainAt || (n > 0 && n === top && read <= 3)) return 'main'
    return n >= 2 ? 'supporting' : 'minor'
  }
}

/** 一批：从 through 之后起，凑到够字数或够章数（至少一章） */
function nextBatch(segs: SourceSegment[], through: number): SourceSegment[] {
  const out: SourceSegment[] = []
  let chars = 0
  for (const s of segs) {
    if (s.index <= through) continue
    if (out.length && (chars + s.chars > INGEST_CHUNK_CHARS || out.length >= INGEST_CHUNK_CHAPTERS)) break
    out.push(s)
    chars += s.chars
  }
  return out
}

/** 这一章正文（去掉开头那行章标题）够不够一读 */
function chapterBody(seg: SourceSegment, lines: string[]): string {
  const body = lines.slice(seg.start_line - 1, seg.end_line)
  if (body.length && body[0]!.trim() === seg.title) body.shift()
  return body.join('').replace(/\s+/g, '')
}

const INGEST_READ_PROMPT = [
  '你在按章顺序通读一部要改编成短剧的原稿，这一次只读下面这几章。',
  '只登记原文写明的事实：不创作、不评价、不补原文没有的东西；外貌、衣着这类长相描写不登记。',
  '前面几章已经登记过的人物、场景、道具和底线列在最前面。本批里的人如果其实就是已登记的某一位（换了称呼、用了化名、身份揭开），用登记名，把新叫法放进 aliases，不要另起一条。',
  '原文每行开头的「123| 」是行号，不是原文。',
  '只输出一个 JSON 对象：',
  '- events：本批每章一条 {chapter（章号）, core_event（一句话：这一章发生了什么）, characters（本章出场的人，用登记名）, density（剧情密度：高 / 中 / 低）, est_episodes（这一章大约够拍几集，整数）, suggested_cuts（这一章要拆成几集时，在哪些行号之后断开；不拆给空数组）}',
  '- characters：本批第一次出场的人，或者已登记的人在本批有新信息要补的 {name, aliases, setting（身份、处境、性格、和别人的关系，只写原文写到的）, first（首次出场的章号）}',
  '- locations：本批第一次出现的场景 {name, alias（别名，没有给空串）, setting（这是什么地方、在这里发生了什么）, first}',
  '- props：本批第一次出现、对剧情有用的物件 {name, setting（是什么、在谁手里、起什么作用）, first}',
  '- redlines：读到这里新看出来的、改编时不能动的底线（身份、结局、关键因果、信物来历这一类），每条写成「不能改成什么」；没有就给空数组',
  '- arc_note：一句话，这几章在整个故事里处在什么位置',
  '全部用中文。',
].join('\n')

const INGEST_FINAL_PROMPT = [
  '你刚按章读完了一部要改编成短剧的原稿。下面是逐章事件表，以及读的过程中登记下来的人物、场景、道具、底线和每一批在全书里的位置。',
  '现在做收尾整理，只依据这些材料，不补原稿里没有的东西。',
  '只输出一个 JSON 对象：',
  '- characters：每个登记过的人一条，一个都不能漏 {name（照登记名原样写，不要加括号注别名）, tier（main / supporting / minor：主要看出场章数，其次看戏份）, role（在本剧的作用，一两句）, speech（语言风格：原文里这个人怎么说话）}。role 和 speech 只给 main、supporting 写；minor 只写 name 和 tier，别的留空串',
  '- redlines：3 到 5 条改编时绝不能动的底线，从登记的底线里合并、挑最要紧的，每条写成「不能改成什么」',
  '- arcs：把全书分成几个篇章，按章序排、首尾相接、覆盖全书 [{title, chapters（起止章号，如 "1-12"）, position（开局立局 / 中段升级 / 收束兑现 三选一）, summary（这一篇章讲什么）, keep（这几章里必须保到成片的东西）}]',
  '- overview：300 字以内的全书梗概，按时间顺序，不加工',
  '全部用中文。',
].join('\n')

function registrySummary(g: IngestState): string {
  if (!g.characters.length && !g.locations.length && !g.props.length && !g.redlines.length) return '【已登记】还没有登记任何东西（这是第一批）。'
  return [
    '【已登记】',
    '人物：' + (g.characters.map((c) => `${c.name}${c.aliases.length ? `（又称${c.aliases.join('、')}）` : ''}，首次第 ${c.first} 章：${c.setting.slice(0, 40)}`).join('；') || '无'),
    '场景：' + (g.locations.map((x) => x.name + (x.alias ? `（${x.alias}）` : '')).join('、') || '无'),
    '道具：' + (g.props.map((x) => x.name).join('、') || '无'),
    '底线：' + (g.redlines.map((x, i) => `${i + 1}. ${x}`).join(' ') || '无'),
  ].join('\n')
}

/**
 * 名字里夹着别名的拆开：「陈默（又称林默）」「陈默（林默/林惊蛰）」→ 陈默 + [林默, 林惊蛰]。
 * 10-10 预演那部是转世文，每一世换个名字，模型就写成「陈默（林惊蛰）」「陈默（叶玄）」，不拆的话同一个人登记成六个，
 * 主角的作用和语言风格只落在其中一个身上。
 */
function splitName(raw: string): { name: string; aliases: string[] } {
  const m = /^(.+?)[（(【[](.*?)[）)】\]]\s*$/.exec(raw.trim())
  if (!m) return { name: raw.trim(), aliases: [] }
  const aliases = m[2]!.replace(/^(?:又称|又名|即|化名|别名|本名|原名)[:：]?/, '').split(/[/、,，;；]|又称|又名/).map((x) => x.trim()).filter(Boolean)
  return { name: m[1]!.trim(), aliases }
}
/** 章号：模型偶尔写成「第18集」或字符串，抠数字 */
const chapterNo = (v: unknown) => Number(String(v ?? '').match(/\d+/)?.[0] ?? 0)

/**
 * 把一批读回来的登记并进累加器。**先对事件行，对不全就整批算没读成**（抛出去，下一次重读）——
 * 10-10 预演里第 18–20 章那批回来有位置说明、却没有能对上章号的事件行，当场占位就白丢了三章；
 * 改成先查齐再动累加器，一行都不并，交给外面「第一次没读成留着重读」那套。
 */
function mergeBatch(g: IngestState, batch: SourceSegment[], j: Record<string, unknown>) {
  const evs = objList(j.events)
  const byNo = (seg: SourceSegment) => evs.find((x) => chapterNo(x.chapter) === seg.index)
  const rows = batch.map((seg, i) => byNo(seg) ?? (evs.length === batch.length && !batch.some(byNo) ? evs[i] : undefined))
  const missing = batch.filter((_, i) => !rows[i]).map((s) => s.index)
  if (missing.length) throw new Error(`reply had no event row for chapter ${missing.join(', ')}`)
  const register = (raw: string, first: number, setting = ''): IngestPerson | null => {
    const { name, aliases } = splitName(raw)
    if (!name) return null
    const hit = personOf(g, name) ?? aliases.map((a) => personOf(g, a)).find(Boolean)
    if (!hit) {
      const p: IngestPerson = { name, aliases: aliases.filter((a) => keyOf(a) !== keyOf(name)), setting: setting.trim().slice(0, 500), first, chapters: [] }
      g.characters.push(p)
      return p
    }
    for (const a of [name, ...aliases]) if (keyOf(a) !== keyOf(hit.name) && !hit.aliases.some((x) => keyOf(x) === keyOf(a))) hit.aliases.push(a)
    hit.setting = grow(hit.setting, setting)
    hit.first = Math.min(hit.first, first)
    return hit
  }
  for (const c of objList(j.characters)) {
    const p = register(str(c.name), intOr(chapterNo(c.first), batch[0]!.index), str(c.setting))
    if (!p) continue
    /* 别名也会整串给成一项：「林默、狂狼、林惊蛰」—— 先按顿号斜杠拆开 */
    for (const a of strList(c.aliases).flatMap((x) => x.split(/[/、,，;；]/)).map((x) => x.trim()).filter(Boolean)) {
      const s = splitName(a)
      for (const x of [s.name, ...s.aliases]) if (x && keyOf(x) !== keyOf(p.name) && !p.aliases.some((y) => keyOf(y) === keyOf(x))) p.aliases.push(x)
    }
  }
  for (const [key, list] of [['locations', g.locations], ['props', g.props]] as const) {
    for (const x of objList(j[key])) {
      const name = str(x.name).trim()
      if (!name) continue
      const hit = thingOf(list, name)
      if (hit) hit.setting = grow(hit.setting, str(x.setting), 300)
      else list.push({ name, alias: str(x.alias).trim(), setting: str(x.setting).trim().slice(0, 300), first: intOr(chapterNo(x.first), batch[0]!.index) })
    }
  }
  for (const r of strList(j.redlines)) if (!g.redlines.some((x) => keyOf(x) === keyOf(r))) g.redlines.push(r)
  /* 留得宽：终稿升格才从里面挑 3–5 条，结局、后半本揭开的因果都在后面几十章。原来卡 20 条，
     10-10 预演里 81 章的书读到第 14 章就满了，后面的底线全被扔掉 */
  g.redlines = g.redlines.slice(0, 80)
  const note = str(j.arc_note).trim()
  if (note) g.arcNotes.push({ from: batch[0]!.index, to: batch[batch.length - 1]!.index, note })
  batch.forEach((seg, i) => {
    if (g.events.some((e) => e.chapter === seg.index)) return
    const e = rows[i]!
    const who: string[] = []
    for (const n of strList(e.characters)) {
      const p = register(n, seg.index)
      if (!p) continue
      if (!who.includes(p.name)) who.push(p.name)
      if (!p.chapters.includes(seg.index)) p.chapters.push(seg.index)
    }
    const cuts = (Array.isArray(e.suggested_cuts) ? e.suggested_cuts as unknown[] : []).map((x) => intOr(x, 0)).filter((x) => x >= seg.start_line && x < seg.end_line)
    g.events.push({ chapter: seg.index, core_event: str(e.core_event).trim(), characters: who, density: str(e.density).trim(), est_episodes: intOr(e.est_episodes, 1), suggested_cuts: cuts })
  })
}

/** 读的过程中按批写 ingest/ 登记区；finalized 之后再把人物三档、场景、道具复制到定稿位置 */
function renderIngest(sp: ScreenplaySession & { workKey: string }, segs: SourceSegment[], lines: string[], g: IngestState, through: number): string[] {
  const written: string[] = []
  const w = (rel: string, body: string) => { writeWork(sp.filmId, sp.workKey, rel, body); written.push(rel) }
  const firstLast = (s: SourceSegment) => [(lines[s.start_line - 1] ?? '').trim().slice(0, 60), (lines[s.end_line - 1] || lines[s.end_line - 2] || '').trim().slice(0, 60)]
  const cell = (x: string) => x.replace(/\|/g, '／').replace(/\n+/g, ' ')
  const read = segs.filter((s) => s.index <= through)
  const est = g.events.reduce((n, e) => n + (e.short ? 0 : e.est_episodes), 0)
  const tier = g.finalized ? (c: IngestPerson) => c.tier ?? 'minor' : tierByCount(g, through)
  w('ingest/story_events.md', [
    '# Story Events', '',
    `Source: ${sp.state.sourceName ?? sp.state.sourcePath}`,
    `Progress: read ${through} / ${segs.length} chapters`, '',
    'The First line / Last line columns are quoted from the manuscript by the system so you can verify each chapter\'s span. By default a chapter boundary is also an episode boundary.', '',
    '**Suggested cuts = line numbers noted while this chapter was being read; an episode would end right after that line. To split an episode mid-chapter, hand these numbers to cut_chapter as cut_lines; there is no need to read_source the chapter again.** Open the manuscript only if you want a different position or the chapter has no number.', '',
    'A row marked "not read" is a placeholder: the read failed twice. The episode plan still has to cover that chapter; read_source it when you need its text.', '',
    '| Ch | Title | Core events | Characters | Density | Est. episodes | Suggested cuts | First line | Last line |',
    '|---|---|---|---|---|---|---|---|---|',
    ...read.map((s) => {
      const e = g.events.find((x) => x.chapter === s.index)
      const [fl, ll] = firstLast(s)
      const core = !e || e.failed ? '(not read)' : e.short ? '(too short to read)' : cell(e.core_event)
      const cuts = e?.suggested_cuts.length ? e.suggested_cuts.join(', ') : '-'
      return `| ${s.index} | ${cell(s.title)} | ${core} | ${(e?.characters ?? []).join(', ')} | ${e?.density || '-'} | ${e && !e.short ? e.est_episodes : '-'} | ${cuts} | ${cell(fl ?? '')} | ${cell(ll ?? '')} |`
    }), '',
    'Characters are grouped into tiers by the number of chapters they appear in; each tier has its own list under characters/:', '',
    ...(['main', 'supporting', 'minor'] as const).map((t) => {
      const names = g.characters.filter((c) => tier(c) === t).map((c) => c.name)
      const file = t === 'main' ? 'main_characters.md' : t === 'supporting' ? 'supporting_characters.md' : 'minor_characters.md'
      return names.length ? `- **${t === 'main' ? 'lead' : t}** (characters/${file}): ${names.join(', ')}` : ''
    }).filter(Boolean), '',
    `Per-chapter estimates add up to **${est}** episodes${through < segs.length ? ' so far' : ''}. If that is far off the target count, rework the episode plan before writing it: merge chapters to get fewer episodes, split them to get more.`,
  ].join('\n'))
  const people = (t: 'main' | 'supporting' | 'minor') => g.characters.filter((c) => tier(c) === t).map((c) => [
    `## ${c.name}`, '',
    ...(c.aliases.length ? [`- **别名**：${c.aliases.join('、')}`] : []),
    ...(t === 'minor'
      ? [`- **身份**：${c.identity || c.setting.split('；')[0] || ''}`]
      : [`- **人物设定**：${c.setting}`, ...(g.finalized ? [`- **在本剧的作用**：${c.role ?? ''}`, `- **语言风格**：${c.speech ?? ''}`] : [])]),
    `- **首次出现**：第 ${c.first} 章`, '',
  ].join('\n')).join('\n') || '这一档暂时没有人物。\n'
  const places = g.locations.map((x) => [`## ${x.name}`, '', ...(x.alias ? [`- **别名**：${x.alias}`] : []), `- **场景设定**：${x.setting}`, `- **首次出现**：第 ${x.first} 章`, ''].join('\n')).join('\n')
  const things = g.props.map((x) => [`## ${x.name}`, '', `- **道具设定**：${x.setting}`, `- **首次出现**：第 ${x.first} 章`, ''].join('\n')).join('\n')
  const lists: [string, string][] = [
    ['characters/main_characters.md', people('main')], ['characters/supporting_characters.md', people('supporting')], ['characters/minor_characters.md', people('minor')],
    ['locations.md', places], ['props.md', things],
  ]
  for (const [rel, body] of lists) w('ingest/' + rel, body)
  /* 骨架初稿：英文标题的材料（Skill：Section 1 — Overview 下的 Must keep = 必须保留，Section 3 — Arcs = 篇章划分）。
     Section 2 放人物分档 */
  const names = (t: 'main' | 'supporting') => g.characters.filter((c) => tier(c) === t).map((c) => c.name).join(', ') || '-'
  w('ingest/skeleton_draft.md', [
    '# Skeleton Draft', '',
    'Generated by the read-through. Read-only material: carry Must keep into section 【一】 and the arcs into section 【三】 of skeleton.md, adding but never dropping items.', '',
    '## Section 1 — Overview', '',
    `- Source: ${sp.state.sourceName ?? sp.state.sourcePath}, ${segs.length} chapters (read ${through})`,
    `- Synopsis: ${g.overview || '(written once the whole manuscript has been read)'}`, '',
    '### Must keep', '',
    ...(g.redlines.length ? g.redlines.map((x, i) => `${i + 1}. ${x}`) : ['(none registered yet)']), '',
    '## Section 2 — Characters', '',
    `- Lead: ${names('main')}`, `- Supporting: ${names('supporting')}`, '',
    '## Section 3 — Arcs', '',
    ...(g.arcs.length
      ? g.arcs.flatMap((a, i) => [`### Arc ${i + 1} — ${a.title} (chapters ${a.chapters}) · ${a.position}`, '', `- What happens: ${a.summary}`, `- Must not lose: ${a.keep}`, ''])
      : [g.finalized ? '(arcs were not grouped; plan from story_events.md)' : '(grouped once the whole manuscript has been read; notes per batch so far:)', '',
        ...g.arcNotes.map((n) => `- Ch ${n.from}–${n.to}: ${n.note}`), '']),
  ].join('\n'))
  if (g.finalized) for (const [rel, body] of lists) w(rel, body)
  return written
}

async function ingestSource(ctx: AgentCtx, sp: ScreenplaySession & { workKey: string }) {
  const text = sourceText(sp)
  const segs = sp.state.segments ?? splitSource(text)
  const lines = text.split('\n')
  const total = segs.length
  const persona = agentOf(ctx.session.model, ctx.session.groupName)
  const bill = { sub: ctx.user.sub, sessionId: ctx.session.id, filmId: ctx.session.filmId, assistant: persona.name, policies: ctx.billingPolicies }
  const g: IngestState = sp.state.ingest ? { ...freshIngest(), ...structuredClone(sp.state.ingest) } : freshIngest()
  let through = Math.min(sp.state.ingested ?? 0, total)
  const started = Date.now()
  let readNow = 0
  let retry = ''
  let stopped = ''
  const written = new Set<string>()
  const say = (m: string) => ctx.emit({ type: 'status', message: m })
  const save = () => {
    const fresh = patchState(sp.sessionId, (s) => { s.segments = segs; s.ingest = g; s.ingested = through; s.touchedAt = Date.now() }) as ScreenplaySession & { workKey: string }
    for (const r of renderIngest(fresh, segs, lines, g, through)) written.add(r)
    syncScreenplayNode(fresh)
  }
  /** 一发模型调用：用户停止照旧往外抛；别的失败交给调用方记次数。单发按「多久没新输出」计时，整批另有上限 */
  const ask = async (instructions: string, content: string, maxOutputTokens: number) => {
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(INGEST_CHUNK_MS)])
    const r = await billedConverse(bill, { instructions, input: [{ role: 'user', content }], model: persona.model, groupName: persona.groupName, maxOutputTokens, effort: 'minimal', longOutput: true, signal })
    return firstJson(r.text ?? '')
  }
  /** 余额不足这一类，重读多少次都一样：不占位、不往下读，原话交回 */
  const hard = (e: unknown) => e instanceof LlmError && (e.status === 401 || e.status === 402 || e.status === 403)

  while (through < total && !stopped) {
    if (readNow > 0 && Date.now() - started > INGEST_CALL_MS) break
    const batch = nextBatch(segs, through)
    const first = batch[0]!.index, last = batch[batch.length - 1]!.index
    const readable = batch.filter((s) => chapterBody(s, lines).length >= INGEST_SHORT_CHARS)
    for (const s of batch) if (!readable.includes(s) && !g.events.some((e) => e.chapter === s.index)) {
      g.events.push({ chapter: s.index, core_event: '', characters: [], density: '', est_episodes: 0, suggested_cuts: [], short: true })
    }
    if (readable.length) {
      say(`通读原稿：第 ${first === last ? first : `${first}–${last}`} 章 / 共 ${total} 章`)
      const body = readable.map((s) => {
        const chunk = numbered(lines.slice(s.start_line - 1, s.end_line), s.start_line)
        if (chunk.length > INGEST_CHAPTER_MAX && !g.warnings.some((x) => x.chapter === s.index)) g.warnings.push({ chapter: s.index, reason: `only the first ${INGEST_CHAPTER_MAX} characters of this chapter were read` })
        return `### 第 ${s.index} 章 ${s.title}（行 ${s.start_line}-${s.end_line}）\n` + chunk.slice(0, INGEST_CHAPTER_MAX)
      }).join('\n\n')
      try {
        const j = await ask(INGEST_READ_PROMPT, registrySummary(g) + '\n\n【本批原文】\n' + body, 8000)
        mergeBatch(g, readable, j)
        delete g.tries[String(first)]
      } catch (e) {
        if (ctx.signal.aborted) throw e
        const why = e instanceof Error ? e.message : String(e)
        if (hard(e)) { stopped = why; break }
        const n = (g.tries[String(first)] ?? 0) + 1
        g.tries[String(first)] = n
        if (n < 2) {
          retry = `Chapters ${first}-${last} could not be read this time (${why.slice(0, 120)}); nothing was skipped. Calling ingest_source again retries them.`
          say(`第 ${first}–${last} 章这次没读成，下一步重读`)
          save()
          break
        }
        for (const s of readable) {
          g.events.push({ chapter: s.index, core_event: '', characters: [], density: '', est_episodes: 1, suggested_cuts: [], failed: true })
          g.warnings.push({ chapter: s.index, reason: `read failed twice: ${why.slice(0, 120)}` })
        }
        delete g.tries[String(first)]
        say(`第 ${first}–${last} 章读不出来，先空着往下读`)
      }
    }
    through = last
    readNow += batch.length
    save()
  }

  if (through >= total && !g.finalized && !stopped && !retry && (readNow === 0 || Date.now() - started <= INGEST_CALL_MS)) {
    say('通读完毕，整理人物、场景、道具')
    const events = [...g.events].sort((a, b) => a.chapter - b.chapter).map((e) => `第 ${e.chapter} 章：${e.failed ? '（没读成）' : e.short ? '（太短）' : e.core_event}${e.characters.length ? `｜出场：${e.characters.join('、')}` : ''}`).join('\n')
    const people = g.characters.map((c) => `${c.name}${c.aliases.length ? `（又称${c.aliases.join('、')}）` : ''}：出场 ${c.chapters.length} 章，首次第 ${c.first} 章。${c.setting}`).join('\n')
    const input = [
      `【逐章事件】（共 ${total} 章）\n${events}`,
      `【人物】\n${people || '无'}`,
      `【场景】${g.locations.map((x) => x.name).join('、') || '无'}`,
      `【道具】${g.props.map((x) => x.name).join('、') || '无'}`,
      `【底线】\n${g.redlines.map((x, i) => `${i + 1}. ${x}`).join('\n') || '无'}`,
      `【每批的位置】\n${g.arcNotes.map((n) => `第 ${n.from}–${n.to} 章：${n.note}`).join('\n') || '无'}`,
    ].join('\n\n')
    try {
      const j = await ask(INGEST_FINAL_PROMPT, input, 16000)
      const byCount = tierByCount(g, total)
      /* 模型回名字常带上别名：「小女孩（年轻女医生）」「陈默/陈老爷」—— 拆开挨个对，对不上的那位作用和语言风格就是空的（10-10 预演里见过） */
      const whoIs = (raw: string) => [raw, raw.replace(/[（(【[].*?[）)】\]]/g, ''), ...raw.split(/[（()）/、,，【】[\]]/)].map((x) => personOf(g, x.trim())).find(Boolean)
      for (const c of g.characters) {
        const x = objList(j.characters).find((y) => whoIs(str(y.name)) === c)
        const t = str(x?.tier)
        c.tier = t === 'main' || t === 'supporting' || t === 'minor' ? t : byCount(c)
        c.role = str(x?.role).trim(); c.speech = str(x?.speech).trim()
      }
      const red = strList(j.redlines)
      if (red.length) g.redlines = red.slice(0, 5)
      g.arcs = objList(j.arcs).map((a) => ({ title: str(a.title).trim(), chapters: str(a.chapters).trim() || String(a.chapters ?? ''), position: str(a.position).trim(), summary: str(a.summary).trim(), keep: str(a.keep).trim() })).filter((a) => a.title)
      g.overview = str(j.overview).trim()
      g.finalized = true
    } catch (e) {
      if (ctx.signal.aborted) throw e
      const why = e instanceof Error ? e.message : String(e)
      if (hard(e)) stopped = why
      else if (++g.finalizeTries < 2) {
        retry = `The read-through is complete but tidying the lists failed this time (${why.slice(0, 120)}). Calling ingest_source again retries only that step.`
        say('清单整理这次没成，下一步重试')
      } else {
        const byCount = tierByCount(g, total)
        for (const c of g.characters) c.tier = byCount(c)
        g.redlines = g.redlines.slice(0, 5)
        g.finalized = true
        g.finalizeGaveUp = true
        say('清单整理没成，人物先按出场章数分档')
      }
    }
    save()
  }

  const done = through >= total && g.finalized
  return {
    arcs: g.arcs.length, chapters_total: total, characters: g.characters.length, done,
    finalize_gave_up: g.finalizeGaveUp, finalized: g.finalized,
    locations: g.locations.length, props: g.props.length, read_this_call: readNow, read_through: through,
    redlines: g.redlines.length, ...(done ? { redline_list: g.redlines } : {}),
    revised_through: through, skipped_short: g.events.filter((e) => e.short).length,
    ...(g.warnings.length ? { warnings: g.warnings } : {}),
    written: [...written],
    ...(stopped ? { error: stopped } : retry ? { retry_note: retry } : {}),
    ...(done || stopped ? {} : { next: `Not finished: read through chapter ${through} of ${total}. Call ingest_source again, one call at a time and only after this one has returned, until done is true. Do not cut_chapter, plan or write any list before that.` }),
  }
}

// ---------------------------------------------------------------- diff

function applyPatch(text: string, patch: string): { text: string; additions: number; deletions: number; hunks: number } | { error: string } {
  const lines = text.split('\n')
  const hunks: { start: number; count: number; body: string[] }[] = []
  let cur: { start: number; count: number; body: string[] } | null = null
  for (const l of patch.replace(/\r\n?/g, '\n').split('\n')) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l)
    if (h) { cur = { start: Number(h[1]), count: h[2] === undefined ? 1 : Number(h[2]), body: [] }; hunks.push(cur); continue }
    if (!cur || l.startsWith('---') || l.startsWith('+++')) continue
    if (l.startsWith('-') || l.startsWith('+') || l.startsWith(' ')) cur.body.push(l)
  }
  if (!hunks.length) return { error: 'The patch contains no hunks (@@ -a,b +c,d @@).' }
  let additions = 0, deletions = 0
  // 从后往前改，前面的行号不动
  for (const h of [...hunks].sort((x, y) => y.start - x.start)) {
    const olds = h.body.filter((l) => l[0] === '-' || l[0] === ' ').map((l) => l.slice(1))
    const news = h.body.filter((l) => l[0] === '+' || l[0] === ' ').map((l) => l.slice(1))
    const at = h.count === 0 ? h.start : h.start - 1
    const have = lines.slice(at, at + olds.length)
    const same = have.length === olds.length && have.every((l, i) => l === olds[i] || l.trim() === olds[i].trim())
    if (!same) {
      return { error: `hunk @@ -${h.start},${h.count} does not match the file. Expected (first 3 lines): ${JSON.stringify(olds.slice(0, 3))} Actual (first 3 lines): ${JSON.stringify(have.slice(0, 3))}. Re-read with read_artifact_lines and try again.` }
    }
    lines.splice(at, olds.length, ...news)
    additions += h.body.filter((l) => l[0] === '+').length
    deletions += h.body.filter((l) => l[0] === '-').length
  }
  return { text: lines.join('\n'), additions, deletions, hunks: hunks.length }
}

// ---------------------------------------------------------------- 系统提示

/**
 * 系统提示词 = screenplay-skills/system.md + 末尾一小段本平台约定。
 * 约定只写系统提示词里不该写死的三件：我们的名字、消息通道是纯文本（附件拼成方括号开头的行）、任务输入的形状。
 * 创作方法全在两份 Skill 里，由模型用 Skill 工具运行时装载，不进系统提示。
 * mode 参数留着不用：系统提示词里两种模式写在一起，由 init_work 判定。
 */
export function screenplayInstructions(_mode: 'create' | 'adapt', personaName: string): string {
  return [
    SCREENPLAY_SYSTEM.trim(),
    '',
    '## 本平台约定（补在上文之后；和上文冲突时以上文为准）',
    `- 你在本平台对用户的名字是${personaName}。不透露内部底座或型号。回复里别用表情符号。`,
    '- 本平台的用户消息只有文本，附件拼成方括号开头的行：',
    '  - 「［剧本设定］…」：剧本设定器里选的题材、受众、角色、时代、看点、画风、结构、集数（中文显示值）。当 brief 用，集数当 C0 集数题的默认选项。',
    '  - 「［剧本设定·画风参考图］」后面跟着一张图：用户给画风传的参考。只借它的画风写视觉描述，图里的人和事不是剧情。',
    '  - 「［原稿］文件名 → 工作区路径 …」：改编上传的原稿。init_work 的 source_file 原样传这个路径。',
    '  - 「［改编设定］改编方向：…；集数：…」：改编方向与集数，当 C0 的默认值。',
    '  - 「［划选］文件、行号、原文」＋修改要求：用户在编辑器里选中的一段，按「修改」处理。',
    '  - ask_human 的答案以「问题：答案」一题一行出现在用户消息里，也列在任务输入的 last_ask_human_answers。',
    '- 每轮最末尾附一段 <task_input>（status、项目配置、进度快照），就是上文说的「任务输入」，以它为准。',
    '',
    '<available_skills>',
    ...Object.entries(SCREENPLAY_SKILLS).filter(([, body]) => body).map(([name]) => '- ' + name),
    '- 用户在对话里点名的其他 Skill（本平台 Skill 库里的，按他说的名字加载）',
    '</available_skills>',
  ].join('\n')
}

/**
 * 剧本设定器里传的画风参考图，当一张图挂在每轮任务输入后面（2026-09-30）。
 * 缩到 frameWidth 的 jpg、按路径缓存 —— 一轮里任务输入要挂好几次（压缩、换工程之后重拼），别每次都跑一遍 ffmpeg。
 * 送 input_image 进用户那条信封：剧本这位没有 look_at，图只能直接给它看。两个剧本模型都实测过看得见（probe-vision.ts）。
 * 图没了 / 缩不出来就一句话说明，不让整轮挂掉。
 */
const styleImageCache = new Map<string, string>()
/** 缩一张图成 data URI（按路径缓存），读不到 / 缩不出来回 null */
async function imageUri(rel: string): Promise<string | null> {
  const hit = styleImageCache.get(rel)
  if (hit) return hit
  const dir = await mkdtemp(join(tmpdir(), 'popx-style-'))
  try {
    await shrink(resolve(config.dataDir, rel), join(dir, 's.jpg'), config.llm.frameWidth)
    const uri = 'data:image/jpeg;base64,' + (await readFile(join(dir, 's.jpg'))).toString('base64')
    styleImageCache.set(rel, uri)
    return uri
  } catch { return null } finally { await rm(dir, { recursive: true, force: true }) }
}

/**
 * 这一句里用户给的图片卡记下来：选中的（［他当前选中的节点］）、@ 的（［他在这句话里 @ 到的节点］）、
 * 随句附上的（［用户随本句附上的图片和视频］，发送前已落成画布素材卡）。只认这几行里的节点 id，
 * 只收这部片里、产物是图片的卡；视频、文本卡、分组都不收。
 */
const REF_LINE = /［(?:他当前选中的节点|他在这句话里 @ 到的节点|用户随本句附上的素材|用户随本句附上的图片和视频)］[^\n]*/g
const NODE_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
export function screenplayNoteRefImages(sessionId: string, text: string): void {
  const sp = screenplaySessions.get(sessionId)
  if (!sp || !text) return
  const found: { path: string; name: string }[] = []
  for (const line of text.match(REF_LINE) ?? []) {
    for (const id of line.match(NODE_ID) ?? []) {
      const n = nodes.get(id)
      if (!n || n.filmId !== sp.filmId) continue
      const abs = outputFile(n)
      if (!abs || !/\.(png|jpe?g|webp|gif)$/i.test(abs)) continue
      const rel = relative(config.dataDir, abs)
      if (rel.startsWith('..')) continue
      if (!found.some((x) => x.path === rel)) found.push({ path: rel, name: n.name || '图片' })
    }
  }
  if (!found.length) return
  patchState(sessionId, (s) => {
    const keep = (s.refImages ?? []).filter((x) => !found.some((f) => f.path === x.path))
    s.refImages = [...keep, ...found].slice(-4)
  })
}

/**
 * 每轮任务输入后面挂的图：剧本设定器的画风参考图（2026-09-30），
 * 加上用户在对话里给过的图片卡（2026-10-09，见 screenplayNoteRefImages）。
 * 缩到 frameWidth 的 jpg、按路径缓存 —— 一轮里任务输入要挂好几次（压缩、换工程之后重拼），别每次都跑一遍 ffmpeg。
 * 送 input_image 进用户那条信封：剧本这位没有 look_at，图只能直接给它看。两个剧本模型都实测过看得见（probe-vision.ts）。
 * 图没了 / 缩不出来就一句话说明，不让整轮挂掉。
 */
export async function screenplayImageInput(sessionId: string): Promise<Record<string, unknown>[]> {
  const sp = screenplaySessions.get(sessionId)
  if (!sp) return []
  const out: Record<string, unknown>[] = []
  const rel = sp.state.styleImage
  if (rel) {
    const uri = await imageUri(rel)
    out.push(uri
      ? { role: 'user', content: [
        { type: 'input_text', text: '［剧本设定·画风参考图］用户在剧本设定器里给画风传了这张参考图。写视觉描述（场景、道具、人物外形）时照它的画风走；图里的人物和情节不是剧情，别写进故事。' },
        { type: 'input_image', image_url: uri },
      ] }
      : { role: 'user', content: [{ type: 'input_text', text: '［剧本设定·画风参考图］用户传过一张画风参考图，但现在读不到了。画风按文字设定走，不要猜图里是什么。' }] })
  }
  const refs = sp.state.refImages ?? []
  if (refs.length) {
    const parts: Record<string, unknown>[] = []
    const lost: string[] = []
    for (const r of refs) {
      const uri = await imageUri(r.path)
      if (uri) parts.push({ type: 'input_text', text: '「' + r.name + '」' }, { type: 'input_image', image_url: uri })
      else lost.push(r.name)
    }
    out.push({ role: 'user', content: [
      { type: 'input_text', text: '［用户给的图］下面是用户在这条对话里选中、@ 或附上的图片卡（按给的先后）。他让照哪张写什么就照哪张写：'
        + '人物外形、衣着、场景、道具照图里实际看到的样子落到文字里；没说用途的当参考看，不要把图里没有的细节当成用户的要求。'
        + (lost.length ? '其中「' + lost.join('」「') + '」现在读不到了，别猜它长什么样。' : '') },
      ...parts,
    ] })
  }
  return out
}

/** 每轮挂在对话末尾的任务输入（不进系统提示：前缀每轮一字不变才吃得到缓存）。字段照系统提示词 §二 / §四 */
export function screenplayStateInput(sessionId: string): Record<string, unknown>[] {
  const sp = screenplaySessions.get(sessionId)
  if (!sp) return []
  const s = sp.state
  const key = sp.workKey
  const files = key ? agentFiles.list(sp.filmId).map((f) => f.path).filter((p) => p.startsWith('script/' + key + '/')) : []
  const has = (rel: string) => files.includes('script/' + key + '/' + rel)
  const count = (re: RegExp) => files.filter((p) => re.test(p)).length
  const adapt = s.workMode === 'adaptation'
  const total = s.plan?.total_episodes
  const dur = s.plan?.episode_duration_seconds
  const lines: string[] = ['<task_input>']
  if (!key) {
    lines.push('status: not_initialized')
    if (sp.mode === 'adapt') lines.push('入口：故事改编（用户在界面上选的是改编）')
  } else {
    lines.push('status: bound', ...(s.origin === 'shared' ? ['origin: shared'] : []), `【work_mode】${adapt ? 'adaptation' : 'original'}`, `work_key: ${key}${s.title ? `（《${s.title}》）` : ''}`)
    // 10-18：往后加集进行中（extend_episodes 记的）。进度快照里的检查点照常是系统判的，这一行只说清在加集
    if (s.extend) lines.push(`extending: 往后加集中，原来 ${s.extend.from} 集，加到 ${s.extend.to} 集（已写 ${episodesDone(sp)} 集）。按系统提示「往后加集」走；已写各集不改。`)
    // 10-18：同一部作品别的对话在你上次开工之后改过（advanceOnUserReply 判的，作品状态已经换成那条的）
    if (s.staleAt) lines.push('changed_elsewhere: 这部作品在你上次动手之后被另一条对话改过。这一轮要动哪份先重读哪份，大纲和人物 / 场景 / 道具清单也先看一眼；别凭上文里的旧内容写。下面的项目配置和进度快照已经是最新的。')
    lines.push('项目配置：',
      `- 故事来源：${adapt ? `改编，原稿 ${s.sourcePath ?? '未知'}` : '原创'}`,
      `- 总集数 N：${total ?? '未定'}`,
      `- 单集时长 M：${dur ? dur + ' 秒' : '未定'}`,
      `- 总时长 T：${total && dur ? total * dur + ' 秒' : '未定'}`,
      `- 其他需求：${s.brief || '无'}`)
    const arcs = count(new RegExp('^script/' + key + '/data/arcs/ARC\\d+/arc\\.md$'))
    lines.push('进度快照：',
      `- mode: ${adapt ? 'adaptation' : 'original'}`,
      `- skeleton_ready: ${has('skeleton.md')}`,
      `- assets_ready: ${has('data/locations.md') && (has('data/characters.md') || files.some((p) => p.includes('/data/characters/')))}`,
      ...(!adapt && total && total > 6 ? [`- arcs_done: ${arcs}`] : []),
      ...(!adapt ? [`- episodes_skeleton_done: ${count(/\/episodes_skeleton\/EP\d+_skeleton\.md$/)}`] : []),
      ...(adapt ? [`- chapters_total: ${s.segments?.length ?? 0}`, `- ingest_done: ${ingestDone(s)}`] : []),
      `- next_episode: ${episodesDone(sp) + 1}`,
      `- total_episodes: ${total ?? '未定'}`,
      `- last_ask_human_answers: ${s.lastAnswers ? '\n' + s.lastAnswers.split('\n').map((l) => '  ' + l).join('\n') : '无'}`)
    // 审完就把草稿删掉，所以「还挂着的」就是没审的
    const drafts = agentFiles.list(sp.filmId).map((f) => f.path).filter((p) => p.startsWith('script/' + key + '_draft/'))
    lines.push(`- 未决修改提案：${drafts.length ? drafts.map((p) => p.replace('script/' + key + '_draft/', '').replace(/^data\//, '')).join('、') + '（用户还没在编辑器里采纳或忽略）' : '无'}`)
    const partial = Object.keys(s.partial ?? {})
    if (partial.length) lines.push(`写到一半、还没收尾的文件：${partial.join('、')}（接着 append，最后一片不带 more）`)
    lines.push(`检查点（系统判定）：${checkpointNow(s)}${s.awaiting ? `；${s.awaiting} 已交付，用户这句话就是对它的回复` : ''}`)
  }
  lines.push('</task_input>')
  return [{ role: 'user', content: [{ type: 'input_text', text: lines.join('\n') }] }]
}

/**
 * 这条还没绑作品的会话里，用户 @ 过或选中过的那部已有作品（最近一句里的算数）。init_work 拿它当撞名。
 *
 * 为什么要有它（2026-10-13）：新开剧本对话 @ 一张已有剧本卡说「评一下、改一下」，模型会把卡名当作品名去建档，
 * 撞上那部的目录才会问「继续改 / 另写一部」。可目录名不一定跟得上卡名 —— 作品改过名的模型猜不中，
 * 只比名字就会悄悄另建一部。带着卡来的，直接按那张卡的作品判撞名，问法和后路跟撞名一样。
 */
function referencedWork(sp: ScreenplaySession): { workKey: string; sessionId: string; title: string; nodeId: string } | null {
  const msgs = agentMessages.list(sp.sessionId)
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]
    if (m.role !== 'user' || !m.text) continue
    for (const line of m.text.match(REF_LINE) ?? []) {
      if (!/^［(?:他当前选中的节点|他在这句话里 @ 到的节点)］/.test(line)) continue
      for (const id of line.match(NODE_ID) ?? []) {
        const n = nodes.get(id)
        if (!n || n.type !== 'screenplay' || n.filmId !== sp.filmId || id === sp.nodeId) continue
        const owner = screenplaySessions.byNode(id).find((x) => x.workKey && x.sessionId !== sp.sessionId)
        if (owner?.workKey) return { workKey: owner.workKey, sessionId: owner.sessionId, title: owner.state.title || n.name, nodeId: id }
        // 复制出来的卡还没有会话（10-15）：只有卡上记的目录名。10-18 之前这里把空的 sessionId 也当成「归别的会话」
        const fromCard = (n.data?.script_content as { work_key?: unknown } | undefined)?.work_key
        if (typeof fromCard === 'string' && fromCard) return { workKey: fromCard, sessionId: '', title: n.name, nodeId: id }
      }
    }
  }
  return null
}

/**
 * 把这条还没绑作品的对话就地绑到一部已有作品上（10-18 用户拍板，理由见 init_work 那段）。
 * - 有卡：走 bindScreenplayWork，跟从卡上「编辑」进来那条路一样 —— 作品状态从最后改过它的那条对话抄，卡的关联对话换成这条。
 * - 卡没了（只剩名字撞上的那部）：作品状态照样抄，卡就用这条对话自己那张。
 * 顺手收拾两样，都是 10-18 现场：
 * - 这条对话发第一句时建的那张空剧本卡（「剧本1」）删掉 —— 绑走之后它谁也不归，只会在画布上挂一张「暂无剧本内容」；
 * - 编辑器「找不到关联对话」时悄悄建的那条空对话（一句话都没有）删掉 —— 「已归另一个会话」里的那个「另一个」就是它。
 * 有历史的老对话照样留着、照样能改；两边谁后改，谁的作品状态算数（advanceOnUserReply 开工时同步）。
 */
function adoptWork(sp: ScreenplaySession, t: { workKey: string; sessionId: string; title: string; nodeId?: string | null }): Record<string, unknown> {
  const own = sp.nodeId
  const card = t.nodeId ? nodes.get(t.nodeId) : null
  const bound = card && card.type === 'screenplay' && card.filmId === sp.filmId
    ? bindScreenplayWork(sp.sessionId, card.id)
    : bindByWorkKey(sp, t.workKey)
  if (!bound?.workKey) {
    return { error: `init_work: could not attach this session to 《${t.title}》. Write nothing; tell the user it did not work and ask them to @ that screenplay card and say it again.` }
  }
  if (own && own !== bound.nodeId) dropBlankCard(own, sp.sessionId)
  for (const x of screenplaySessions.allByWorkKey(sp.filmId, bound.workKey)) {
    if (x.sessionId !== sp.sessionId && sessionIsEmpty(x.sessionId)) agentSessions.remove(x.sessionId)
  }
  /* 这一轮开工时还没绑作品，advanceOnUserReply 记下的「本轮开始前盘上有哪些文件」是空的 ——
     不补的话这一轮改已有的集会被当成新建、直接写进正本，不进草稿区（10-18 快照实跑第 1 集就是这么落的） */
  const root = 'script/' + bound.workKey + '/'
  const next = patchState(sp.sessionId, (s) => {
    s.collision = null
    s.roundFiles = agentFiles.list(sp.filmId).map((f) => f.path).filter((p) => p.startsWith(root)).map((p) => p.slice(root.length))
  })
  syncScreenplayNode(next)
  return {
    ok: true, status: 'bound', origin: 'shared', work_key: next.workKey, title: next.state.title || t.title,
    work_mode: next.state.workMode ?? 'original', checkpoint: checkpointNow(next.state),
    next: 'This session is now attached to the existing work above; nothing new was created. Do not call init_work again and do not hand off. '
      + 'Load the pipeline skill for work_mode, follow its part on entering an existing work (outline and the character, location and prop lists first, then only the episodes this request touches), then do what the user asked in this conversation.',
  }
}

/** 名字撞上、那部作品的卡已经删了：作品状态从最后改过它的那条对话抄，卡用自己这张（syncScreenplayNode 会把它填上） */
function bindByWorkKey(sp: ScreenplaySession, workKey: string): ScreenplaySession | null {
  const src = latestWriter(screenplaySessions.allByWorkKey(sp.filmId, workKey).filter((x) => x.sessionId !== sp.sessionId))
  if (!src) return null
  return screenplaySessions.patch(sp.sessionId, { workKey, state: { ...workStateOf(src.state), origin: 'shared', syncedAt: Date.now() } })
}

/** 这条对话自己建的、还什么都没写的剧本卡：没记作品目录、也没别的对话挂着，才删 */
function dropBlankCard(nodeId: string, sessionId: string): void {
  const n = nodes.get(nodeId)
  if (!n || n.type !== 'screenplay') return
  if ((n.data?.script_content as { work_key?: unknown } | undefined)?.work_key) return
  if (n.data?.sessionId && n.data.sessionId !== sessionId) return
  if (screenplaySessions.byNode(nodeId).some((x) => x.sessionId !== sessionId)) return
  nodes.remove(nodeId)
}

/** 同一部作品的几条对话里，最后往作品里写过东西的那条（都没写过就按最近更新） */
function latestWriter(list: ScreenplaySession[]): ScreenplaySession | null {
  return [...list].sort((a, b) => (b.state.touchedAt ?? 0) - (a.state.touchedAt ?? 0) || b.updatedAt - a.updatedAt)[0] ?? null
}

/**
 * 作品本身的状态（计划、来源、切章、标题、检查点…）；这条对话自己的对话进度不算 ——
 * 等谁回话、上一轮的回答、写到一半的文件、撞名记录、修改轮、读过哪几章（模型自己上下文里见没见过行号）、两条对话同步用的时间戳
 */
const PER_SESSION_STATE = ['awaiting', 'lastAnswers', 'partial', 'collision', 'revising', 'roundFiles', 'refImages', 'fails', 'autoConfirm', 'readChapters', 'touchedAt', 'syncedAt', 'staleAt', 'origin'] as const
function workStateOf(state: ScreenplayState): ScreenplayState {
  const work = structuredClone(state) as ScreenplayState & Record<string, unknown>
  for (const k of PER_SESSION_STATE) delete work[k]
  return work
}

/**
 * 把一条刚建的剧本会话绑到画布上一部已有的作品上（2026-10-12）。
 * 从剧本卡点「编辑」、找不到关联会话时，静默新建一条带 nodeKey + workKey 的剧本会话；剧本助手看到
 * status: bound + origin: shared，不建档、先读大纲和人物 / 场景 / 道具清单，再按用户的要求改。
 * 我们的系统提示早就写了这条路（system.md「进入已有作品」），但一直没有代码把新会话绑上去，于是照样新建一部。
 *
 * 作品状态从这部作品最近那条会话抄过来，只抄作品本身的（计划、来源、切章、标题、检查点…）；
 * 那条会话自己的对话进度（等谁回话、上一轮的回答、写到一半的文件、撞名记录、修改轮）不抄。
 * 那部作品的会话都删光了（状态跟着级联删了），就只凭卡上记的作品目录名绑：助手照样读大纲和清单接上。
 */
export function bindScreenplayWork(sessionId: string, nodeId: string): ScreenplaySession | null {
  const me = screenplaySessions.get(sessionId)
  const node = nodes.get(nodeId)
  if (!me || !node || node.type !== 'screenplay' || node.filmId !== me.filmId) return null
  // 一部作品可以有好几条对话（10-18 起）：抄最后往作品里写过东西的那条
  const src = latestWriter(screenplaySessions.byNode(nodeId).filter((x) => x.sessionId !== sessionId && x.workKey))
  const fromCard = (node.data?.script_content as { work_key?: unknown } | undefined)?.work_key
  const workKey = src?.workKey ?? (typeof fromCard === 'string' && fromCard ? fromCard : null)
  if (!workKey) return null
  /* 复制出来的卡（10-15，screenplay.ts cloneScreenplayWork）自己还没有会话：作品状态从原卡那部作品最近的会话抄，目录名用副本自己的 */
  const copied = node.data?.copiedFrom as { nodeId?: unknown } | undefined
  const origin = src ? null : typeof copied?.nodeId === 'string' ? screenplaySessions.byNode(copied.nodeId).find((x) => x.workKey) ?? null : null
  const work = workStateOf(src?.state ?? origin?.state ?? { checkpoint: '' })
  if (!src && !work.title) work.title = node.name
  const bound = screenplaySessions.patch(sessionId, { nodeId, workKey, state: { ...work, origin: 'shared', syncedAt: Date.now() } })
  // 卡上的关联会话改成这一条：关联会话认「同一张卡最新的那条」
  nodes.update(nodeId, { data: { ...(node.data ?? {}), sessionId } })
  return bound
}

/**
 * 剧本节点：这条会话还没有就建一张，发出第一句话时建，
 * 名字「剧本N」，写完大纲改成片名。返回新建的节点（已有就回 null）。
 */
export function ensureScreenplayNode(sessionId: string, canvasId: string | null) {
  const sp = screenplaySessions.get(sessionId)
  if (!sp) return null
  if (sp.nodeId && nodes.get(sp.nodeId)) return null
  const node = createScreenplayNode(sp.filmId, canvasId)
  nodes.update(node.id, { data: { ...node.data, sessionId } })
  screenplaySessions.patch(sessionId, { nodeId: node.id })
  return node
}
