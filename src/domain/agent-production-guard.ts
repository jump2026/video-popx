import { agentFiles, agentMessages, edges, nodes } from '../db/index.ts'

/**
 * **做片编排里那几条「写了也会被跳过」的规矩，由建卡工具当场把关。**（2026-10-11）
 *
 * 起因：有一部片装了编排、读了分镜规则，还是给 33 镜各出一张静帧、
 * 每镜 4–5 秒、分镜文件里一条续镜标记都没有，准备拿静帧当首帧出视频 —— 跟编排正相反：
 * 分镜直接建视频卡、锚点图和音色卡进参考、同场景连着的镜头抽前镜尾帧接上、往模型单次上限里并。
 * 数近两天剧本做成视频的 8 条会话：4 条照编排、4 条出了每镜静帧（54 / 50 / 24 / 5 张），
 * 底座是同一个。旧的工具说明和规矩里那套「分镜 → 首帧 → 视频」的写法同日已清，但文字清干净了
 * 底座照样会漂（有一条用的是编排的分镜模板，还是出了 24 张静帧），所以关键几条落成代码。
 *
 * 「在做片」怎么判见 productionMode：会话装过编排，**或者这部片里已经有编排格式的分镜文件**（10-11 晚补）。
 * 用户自己明说要先看每镜静帧 / 首帧图 / 分镜图，前两条放行 —— 那是正当的情形，不是偏差。
 *
 * 〔10-11 夜，建卡关卡全部撤掉〕：
 * 每镜静帧、续镜标记、规划核对、承接方式、firstFrame、提示词分区、音色 —— 服务端一律不拦，交给编排文字。用户定的。
 * 这个模块现在只剩**判据**：在不在做片、走到哪一段（系统送哪份子规则）、故事名（自动归组）、卡名像不像分镜、
 * 相邻分镜能不能并（只提醒）。日报 report-agent-compliance.ts 也用它数。服务端只补了两道，在 agent.ts：
 * 视频卡一张参考都不挂先提醒（noAnchorReminder）、一轮只准一种工具（执行器 batchTool）。
 */

/**
 * 这条会话是不是在做片。
 *
 * 原来只认「这条会话自己调过 Skill 装编排」。10-11 晚一部片重拍：新开的对话读了上一条留下的
 * 总表、锚点集、分镜文件就直接建视频卡，一次都没装编排（规矩 39 要求接着做也要重装），于是这里的几道关、
 * 做片自动归组全都没生效；它还把分镜文件重写成了自己编的简化格式（时长 / 景别机位 / 内容 / 续镜，没有原文片段、
 * 阶段与镜头、台词轮次）。所以加一条按画布状态判的：这部片里有**编排上线（09-29）以后写过的分镜文件**，就是在做片 ——
 * 那之后写的分镜本来就该是编排格式，格式不对由下面的关卡退回去重写；更早的老故事不算，免得把老片子上的小活卷进来。
 */
export function productionMode(sessionId: string, filmId?: string | null): boolean {
  if (filmId && hasPlaybookBoard(filmId)) return true
  return loadedPlaybook(sessionId)
}

/** 编排上线那天（2026-09-29，src/domain/omni-skills/ 装进来的那一版）；那之后写过的分镜文件都按编排的规矩管 */
const PLAYBOOK_SINCE = Date.parse('2026-09-29T00:00:00+08:00')

/** 这部片里有没有编排上线以后写过的分镜文件（story_boards/…/board*.md） */
export function hasPlaybookBoard(filmId: string): boolean {
  return agentFiles.list(filmId).some((f) => /^story_boards\/.+\/board[^/]*\.md$/.test(f.path) && f.updatedAt >= PLAYBOOK_SINCE)
}

/** 这条会话自己装过编排没有（历史里有一发 Skill 装 popxtv/video-production） */
export function loadedPlaybook(sessionId: string): boolean {
  for (const m of agentMessages.list(sessionId)) {
    if (m.role !== 'assistant' || !m.items.includes('video-production')) continue
    try {
      for (const it of JSON.parse(m.items) as { type?: string; name?: string; arguments?: string }[]) {
        if (it.type === 'function_call' && it.name === 'Skill' && String(it.arguments ?? '').includes('video-production')) return true
      }
    } catch { /* 坏历史不算装过 */ }
  }
  return false
}

const ASKED_STILLS = /静帧|首帧图|分镜图|分镜画面|分镜稿|故事板|storyboard|每一?镜的?首帧|关键帧/i

/**
 * 用户**自己的话**里有没有要每镜静帧。只看他打的字：
 * - 句子后面系统拼的上下文块（［他当前选中的节点］那些，卡名里常带「首帧」）切掉；
 * - 回答 ask_human 的那句是「问题：答案」，问题是助手写的，只看答案那半 ——
 *   否则助手问一句「要不要先出静帧」，他选「不用」，这里也会当成他要。
 */
export function askedForStills(sessionId: string, turnTexts: readonly string[] = []): boolean {
  const questions: string[] = []
  for (const m of agentMessages.list(sessionId)) {
    // arguments 在 items 里是二次转义的 JSON 串（\"question\"），这里只粗筛字样
    if (m.role !== 'assistant' || !m.items.includes('question')) continue
    try {
      for (const it of JSON.parse(m.items) as { type?: string; name?: string; arguments?: string }[]) {
        if (it.type !== 'function_call' || (it.name !== 'ask_human' && it.name !== 'request_feedback')) continue
        const q = (JSON.parse(it.arguments || '{}') as { question?: unknown }).question
        if (typeof q === 'string' && q.trim()) questions.push(q.trim())
      }
    } catch { /* 坏参数跳过 */ }
  }
  for (const raw of [...agentMessages.userTexts(sessionId), ...turnTexts]) {
    let own = raw.split('\n\n［')[0]
    const q = questions.find((x) => own.startsWith(x))
    if (q) own = own.slice(q.length)
    if (ASKED_STILLS.test(own)) return true
  }
  return false
}

/** 卡名像不像「某一镜的静帧」（分镜03｜…、镜头3、第3镜、S03、Shot03、…首帧 / 静帧）；尾帧、锚点、站位、变体、定妆不算 */
export function isShotStillName(name: string): boolean {
  if (/尾帧|尾段|末帧|站位|锚点|变体|定妆|视图/.test(name)) return false
  return /^\s*(?:分镜|镜头)\s*\d|^\s*第\s*\d+\s*镜|^\s*(?:S|Shot)\s*\d{1,3}(?!\d)|首帧|静帧|分镜图/i.test(name)
}

/**
 * 这张视频卡是不是一条分镜（「分镜3｜…」「第1集·分镜3」「S03」「镜头3」）。做片关卡只管分镜卡：
 * 做片的片里用户临时要一段跟这支片无关的视频（「做个十秒的产品展示」），不该被这支片的分镜文件拦（10-11 审计）。
 */
export function isShotCardName(name: string): boolean {
  if (/尾帧|尾段|末帧/.test(name)) return false
  return /(?:分镜|镜头)\s*\d|第\s*\d+\s*镜|^\s*(?:S|Shot)\s*\d{1,3}(?!\d)/i.test(name)
}

/** 这张图是不是从视频里抽出来的帧（edit_frames 落的卡带 params.at、有一条从源视频进来的边），或者用户自己传的图 */
export function isExtractedOrUploaded(nodeId: string): boolean {
  const n = nodes.get(nodeId)
  if (!n) return false
  if (n.type === 'upload') return true
  if (n.type !== 'image') return false
  if (n.params && Object.prototype.hasOwnProperty.call(n.params, 'at')) return true
  return edges.incoming(nodeId).some((e) => nodes.get(e.sourceId)?.type === 'video')
}

export type BoardShot = { file: string; title: string; hasMark: boolean; continued: boolean; seconds: number | null; refs: string[] }

const SHOT_HEAD = /^#{2,5}\s*((?:分镜|镜头)\s*\d+[^\n]*|S\d{1,3}(?!\d)[^\n]*|第\s*\d+\s*镜[^\n]*)$/gm

/** 一份分镜文件里每一条的续镜标记 / 预估时长。有版本节（## 版本 vN）就只看最后一版 */
export function parseBoard(file: string, content: string): BoardShot[] {
  const last = content.lastIndexOf('\n## 版本')
  const body = last >= 0 ? content.slice(last) : content
  const heads = [...body.matchAll(SHOT_HEAD)]
  return heads.map((h, i) => {
    const part = body.slice(h.index!, i + 1 < heads.length ? heads[i + 1].index : body.length)
    const mark = part.match(/续镜标记\s*[:：]\s*([^\n]*)/)
    const sec = part.match(/预估时长\s*[:：][^\n\d]*(\d+(?:\.\d+)?)\s*秒/)
    const refLine = part.match(/引用锚点\s*[:：]\s*([^\n]*)/)?.[1] ?? ''
    return {
      file,
      title: h[1].trim().split(/\s*[\/｜|]\s*/)[0],
      hasMark: !!mark,
      continued: !!mark && !/^\s*[（(]?\s*无/.test(mark[1]),
      seconds: sec ? Number(sec[1]) : null,
      refs: [...new Set(refLine.match(/\b(?:SC|C|P)\d+(?:-S\d+)?/g) ?? [])],
    }
  })
}

/**
 * 这一趟要核的分镜文件：这条会话里写过的（updatedAt 不早于会话开始）；一份都没有就取这部片最新那份。
 * 一部片可以有好几个故事（agent-workspace.md），老故事的旧格式不该拦住新故事。
 */
export function currentBoards(filmId: string, since: number): { path: string; content: string }[] {
  const all = agentFiles.list(filmId).filter((f) => /^story_boards\/.+\/board[^/]*\.md$/.test(f.path))
  if (!all.length) return []
  const recent = all.filter((f) => f.updatedAt >= since)
  const pick = recent.length ? recent : [all.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a))]
  return pick.map((f) => ({ path: f.path, content: agentFiles.read(filmId, f.path)?.content ?? '' }))
}

/**
 * 这一趟做的是哪个故事：分镜文件的目录名（story_boards/<故事名>/…），没有就取最新那份锚点集（anchors/<故事名>.md）。
 * 做片时自动归组（「<故事名>·锚点」「<故事名>·分镜视频」）拿它起组名；都没有回 null，调用方用片名。
 */
export function storyNameOf(filmId: string, since: number): string | null {
  const board = currentBoards(filmId, since)[0]?.path.match(/^story_boards\/([^/]+)\//)?.[1]
  if (board) return board
  const anchors = agentFiles.list(filmId).filter((f) => /^anchors\/[^/]+\.md$/.test(f.path))
  const newest = anchors.reduce<{ path: string; updatedAt: number } | null>((a, b) => (!a || b.updatedAt > a.updatedAt ? b : a), null)
  return newest?.path.match(/^anchors\/([^/]+)\.md$/)?.[1] ?? null
}

/**
 * 这条会话在做哪张剧本卡：他话里 @ 过 / 选中过的剧本卡（最后一次为准），没有就取这张画布上唯一的那张。
 * 做片自动归组把组摆在它旁边（锚点在上方、各集视频往右），找不到就不摆、组落在成员原位。
 */
export function scriptCardOf(sessionId: string, filmId: string, canvasId: string, turnTexts: readonly string[] = []): string | null {
  let hit: string | null = null
  for (const t of [...agentMessages.userTexts(sessionId), ...turnTexts]) {
    for (const line of t.match(/［(?:他在这句话里 @ 到的节点|他当前选中的节点)］[^\n]*/g) ?? []) {
      for (const id of line.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []) {
        const n = nodes.get(id)
        if (n?.type === 'screenplay' && n.filmId === filmId) hit = id
      }
    }
  }
  if (hit) return hit
  const cards = nodes.list(filmId, canvasId).filter((n) => n.type === 'screenplay')
  return cards.length === 1 ? cards[0].id : null
}

/**
 * **规划核对写全了没有**（10-11 晚，用户拍板的硬关卡）。
 *
 * 编排 specs/audit.md §9 要求核对结论写进「规划核对」，有一项不是通过就不进生成 —— 可它只是写在规则里：
 * 09-29 编排上线后装过编排的 26 条会话只有 4 条读过 audit.md，有一部片 v3 的规划核对核了时长、承接、剧情修订，
 * 站位锚、音色、逐字一个字没提；站位锚自上线起一次都没被问过。所以建分镜视频卡之前由这里查结论在不在。
 *
 * 查的是分镜文件和同目录总表里「规划核对」那几段的字：逐字、时长、反碎化、续镜闭合、站位锚、音色、容量七项要有。
 * 站位锚多一条：同一条分镜里有锚点的**角色**（C 开头，状态变体算同一个人）三个及以上的，算候选 ——
 * 结论里要么写「已问 / 用户选了…」，要么把每条候选点名写理由（specs/anchors.md §5：相对位置是不是剧情或镜头依赖的）。
 */
export function auditStatus(filmId: string, since: number): { missing: string[]; candidates: string[] } {
  const boards = currentBoards(filmId, since).filter((b) => /续镜标记\s*[:：]/.test(b.content))
  if (!boards.length) return { missing: [], candidates: [] }
  const section = (text: string): string => {
    const out: string[] = []
    for (let at = text.indexOf('规划核对'); at >= 0; at = text.indexOf('规划核对', at + 4)) {
      const next = text.indexOf('\n## ', at + 4)
      out.push(text.slice(at, next >= 0 ? next : undefined))
    }
    return out.join('\n')
  }
  const dirs = [...new Set(boards.map((b) => b.path.slice(0, b.path.lastIndexOf('/') + 1)))]
  const text = [...boards.map((b) => section(b.content)), ...dirs.map((d) => section(agentFiles.read(filmId, d + 'index.md')?.content ?? ''))].join('\n')
  /*
   * 查的是编排「规划核对」收尾那八项（audit.md §9）。
   * 10-11 晚一度多查了站位锚（有锚点的角色三个及以上同场就要逐条判）、音色、容量 —— 那是后加的，收尾清单里没有，
   * 用户定「不要无中生有」后撤掉。candidates 留着空数组，调用方不用改。
   */
  const need: [string, RegExp][] = [['回读过的分镜文件', /回读/], ['各文件分镜数', /分镜数|条分镜|\d+\s*条/], ['逐字比对', /逐字/], ['时长', /时长/],
    ['反碎化', /反碎化|合并|可并/], ['制作清单', /制作清单/], ['锚点对账', /锚点对账|对账/], ['续镜闭合', /续镜/]]
  const missing = need.filter(([, re]) => !re.test(text)).map(([label]) => label)
  return { missing, candidates: [] }
}

export type ProductionStage = 'draft' | 'anchors' | 'planning' | 'audit' | 'generate'

/**
 * 做片走到哪一段了，照编排 SKILL.md §1 的顺序：没有总表 → draft（定稿、落总表）；有总表没锚点集 → anchors；
 * 还没有编排格式的分镜 → planning；规划核对没写全 → audit；写全了 → generate。
 * 原来前三段并成一个 planning、一律送 storyboard.md，定稿和登记锚点那两步被引去直接拆分镜（10-11 审计）。
 */
export function productionStage(filmId: string, since: number): ProductionStage {
  if (!currentBoards(filmId, since).some((b) => /续镜标记\s*[:：]/.test(b.content))) {
    const story = storyNameOf(filmId, since)
    const files = agentFiles.list(filmId).map((f) => f.path)
    const index = story ? files.includes('story_boards/' + story + '/index.md') : files.some((f) => /^story_boards\/[^/]+\/index\.md$/.test(f))
    if (!index) return 'draft'
    const anchors = story ? files.includes('anchors/' + story + '.md') : files.some((f) => /^anchors\/[^/]+\.md$/.test(f))
    return anchors ? 'planning' : 'anchors'
  }
  return auditStatus(filmId, since).missing.length ? 'audit' : 'generate'
}

/** 分镜文件同目录的总表里记没记承接方式（尾帧承接 / 视频续写） */
export function continuationRecorded(filmId: string, boardPath: string): boolean {
  const dir = boardPath.slice(0, boardPath.lastIndexOf('/') + 1)
  const index = agentFiles.read(filmId, dir + 'index.md')?.content ?? ''
  /* 照抄模板的占位行（「〔尾帧承接 ／ 视频续写 ／ 待用户确认〕」）两种都写着，不算记了 —— 要的是二选一的结果（10-11 审计） */
  return index.split('\n').some((l) => {
    const m = l.match(/承接方式[^\n]*/)
    if (!m) return false
    const v = m[0]
    return /尾帧承接|视频续写/.test(v) && !(/尾帧承接/.test(v) && /视频续写/.test(v)) && !/待用户确认|待定|〔/.test(v)
  })
}

/**
 * 相邻两条合起来还在单次上限里 —— 编排 storyboard.md §4.3「必须合并」的头一条（不分是不是同一场景）。
 * 另外两条（引用装不装得下、用户要不要留这条边界）这里判不了，所以只提醒、不拦。
 */
export function mergeHints(shots: readonly BoardShot[], maxSeconds: number | null): string[] {
  if (!maxSeconds) return []
  const out: string[] = []
  for (let i = 1; i < shots.length; i++) {
    const a = shots[i - 1]
    const b = shots[i]
    if (a.file !== b.file || a.seconds === null || b.seconds === null) continue
    if (a.seconds + b.seconds <= maxSeconds) out.push(`${a.title}（${a.seconds} 秒）+ ${b.title}（${b.seconds} 秒）= ${a.seconds + b.seconds} 秒`)
  }
  return out
}
