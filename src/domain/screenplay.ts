import { randomUUID } from 'node:crypto'
import { db, agentFiles, nodes, canvases } from '../db/index.ts'
import { NODE_SPECS } from './nodeTypes.ts'
import { findFreeSpot } from './graph.ts'
import type { GraphNode } from './types.ts'

/*
 * 剧本创作的数据那一层。
 *
 * 三样东西：
 *
 *  1. **一条会话 = 一部作品**。会话挂在 agent_sessions 上，这张表只多记剧本创作自己的状态：
 *     它是「原创」还是「改编」、绑的是哪张剧本节点、work_key、检查点、分集计划、原稿切章结果。
 *     **单开一张表而不是给 agent_sessions 加列**：那张表是活表，加列要走「先演练后跑闸」那一套，
 *     而这里的字段多是 JSON 状态，还会变。CREATE TABLE IF NOT EXISTS 天然幂等，同 agent_billing 的做法。
 *
 *  2. **产物是工作区里的一组 md**：script/<work_key>/skeleton.md、…/data/characters.md、
 *     …/data/scripts/EP001.md。存在 agent_files（按片子分），跟画布 Agent 的锚点 / 分镜文件同一张表。
 *
 *  3. **画布上一张 screenplay 节点**，data 里只放目录（script_content.vfs_paths）和一句 file_desc，
 *     正文不进节点。
 */

db.exec(`CREATE TABLE IF NOT EXISTS screenplay_sessions (
  sessionId TEXT PRIMARY KEY REFERENCES agent_sessions(id) ON DELETE CASCADE,
  filmId TEXT NOT NULL,
  mode TEXT NOT NULL,
  nodeId TEXT,
  workKey TEXT,
  state TEXT NOT NULL DEFAULT '{}',
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
)`)
db.exec('CREATE INDEX IF NOT EXISTS screenplay_sessions_node ON screenplay_sessions(nodeId)')

/*
 * 按集收费的账（计费卡：「第 N 集剧本预计消耗 30 积分」）。
 * 一集一行，(sessionId, episode) 唯一 —— 放行过就不再扣，重跑、改稿都不再收。
 * 0 积分的限免那一集也记一行：「这个人还有没有用过限免」就是数这张表。
 *
 * 2026-10-08 起**不再写**：用户拍板剧本 / 导演和自由创作同一套收费（只按助手底座计 token），
 * 按集那 30 点撤了，读写它的几个函数一起删了。表留着，里面是撤之前的老账。
 */
db.exec(`CREATE TABLE IF NOT EXISTS screenplay_charges (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL,
  sessionId TEXT NOT NULL,
  filmId TEXT,
  workKey TEXT,
  episode INTEGER NOT NULL,
  points REAL NOT NULL,
  listPoints REAL NOT NULL,
  createdAt INTEGER NOT NULL,
  UNIQUE(sessionId, episode)
)`)
db.exec('CREATE INDEX IF NOT EXISTS screenplay_charges_sub ON screenplay_charges(sub)')

/** 界面上的两支：原创剧本 / 故事改编（scriptPreset.mode 的 create / adapt） */
export type ScreenplayMode = 'create' | 'adapt'
/** 检查点，用工具返回里的原词。episodes 是第 2 集起的逐集阶段（1 集的作品没有这一段） */
export type Checkpoint = '' | 'direction' | 'outline' | 'first_episode' | 'episodes' | 'completed'
export const CHECKPOINTS: Checkpoint[] = ['direction', 'outline', 'first_episode', 'episodes', 'completed']

export interface PlanEpisode { episode: number; title: string; must_keep: string; ending: string }
export interface ScreenplayPlan { total_episodes: number; episode_duration_seconds: number; episodes: PlanEpisode[] }
export interface SourceSegment { index: number; number: number; title: string; start_line: number; end_line: number; chars: number }
export interface EpisodeSpan { episode: number; chapter: number; start_line: number; end_line: number }

/** 通读事件表的一行（一章一行）。failed = 两次都没读成、按占位行留着；short = 太短跳过 */
export interface IngestEvent {
  chapter: number; core_event: string; characters: string[]; density: string; est_episodes: number; suggested_cuts: number[]
  failed?: boolean; short?: boolean
}
/** 通读登记的人物。tier / role / speech / identity 是终稿升格那一步写的；读的过程中只有前几栏 */
export interface IngestPerson {
  name: string; aliases: string[]; setting: string; first: number; chapters: number[]
  tier?: 'main' | 'supporting' | 'minor'; role?: string; speech?: string; identity?: string
}
export interface IngestThing { name: string; alias: string; setting: string; first: number }
/**
 * `ingest_source` 一批批读下来的累加器（2026-10-10：顺序通读、边读边长、调到 done 为止）。
 * 跨章的事实（同一个人换了叫法、前面埋后面收的物件）只有带着前面的登记往下读才认得出来，所以它必须是一份、顺序长。
 */
export interface IngestState {
  events: IngestEvent[]
  characters: IngestPerson[]
  locations: IngestThing[]
  props: IngestThing[]
  redlines: string[]
  /** 每批一句「这几章在全书里处在什么位置」，终稿升格时拿它和事件表一起分篇章 */
  arcNotes: { from: number; to: number; note: string }[]
  /** 终稿升格分出来的篇章 */
  arcs: { title: string; chapters: string; position: string; summary: string; keep: string }[]
  overview: string
  /** 读失败的章（占位行），回包里的 warnings */
  warnings: { chapter: number; reason: string }[]
  /** 这一批（按起始章号记）没读成几次。第一次留着下回重读，第二次就占位往下走 */
  tries: Record<string, number>
  finalized: boolean
  finalizeGaveUp: boolean
  /** 终稿升格没成几次（同上：第一次下回再试，第二次按出场章数兜底分档） */
  finalizeTries: number
}

export interface ScreenplayState {
  /** init_work 的 mode：original / adaptation */
  workMode?: 'original' | 'adaptation'
  checkpoint?: Checkpoint
  /** 交付过、等用户回话的那个检查点（finish_script_task 或 direction 上的 ask_human 记下）。用户一开口就推进 */
  awaiting?: Checkpoint | null
  brief?: string
  title?: string
  plan?: ScreenplayPlan
  /** 原稿（故事改编）：工作区里的 uploads/<id>.txt */
  sourcePath?: string
  sourceName?: string
  segments?: SourceSegment[]
  /** 章是怎么切出来的：章头正则 / 正则认不出、问模型认出的章头 / 都认不出、按字数切的段 */
  splitBy?: 'chapter_heading' | 'model' | 'length'
  /** cut_chapter 定下来的集 → 原文行区间 */
  spans?: EpisodeSpan[]
  /**
   * cut_chapter 钉过的每一章（章号 → 拔不拔章尾、章内断在哪几行之后）。**跨调用累积**：重交某一章只换那一章，
   * 没再交的章保持上次钉的样子（10-10 之前每次调用从零算，分批交的前几批会被后一批悄悄冲掉）
   */
  pins?: Record<string, { merge: boolean; cuts: number[] }>
  /** C0 用户选的集数，cut_chapter 第一次带上来就记下，之后每次回执拿它报差额 */
  targetEpisodes?: number
  /** read_source(chapter=N) 读过的章。没读过的章不收行号 —— 没见过行号就交，十有八九切在半场戏中间 */
  readChapters?: number[]
  /** ingest_source 通读到第几章 */
  ingested?: number
  /** 通读的累加器（见 IngestState）。读完全书、终稿升格之后 finalized=true，这时才算通读完成 */
  ingest?: IngestState
  /** 已放行的集（手动模式下点过计费卡「确认生成」，或自动模式下直接放行）。2026-10-08 撤了按集计费，老会话里还留着，不再读 */
  approved?: number[]
  /** 已评审过的集。每集只评一次 */
  reviewed?: number[]
  /** 写到一半的分片（write_artifact more=true）：路径 → 已写字节 */
  partial?: Record<string, number>
  /** 计费卡上「本对话自动确认」勾过：这条对话之后的集不再弹卡。2026-10-08 撤了按集计费卡，只剩老会话里的值 */
  autoConfirm?: boolean
  /** 上一张问题卡的答案原话（用户对 ask_human 的回复）。进任务输入的 last_ask_human_answers，它压过更早的说法 */
  lastAnswers?: string
  /** 同一份产物连续校验失败次数（三次给 circuit_open） */
  fails?: Record<string, number>
  /**
   * 剧本设定器画风「自定义」传的风格参考图（`uploads/<sub>/…`，2026-09-30）。
   * 每轮任务输入里当一张图送给模型（screenplayStateInput），不进历史 —— 压缩之后它也还在
   */
  styleImage?: string
  /**
   * 用户在这条剧本对话里给过的图：选中、@、附上的图片卡（2026-10-09）。
   * 存的是数据目录下的相对路径，
   * 最多留最近 4 张，每轮任务输入里跟画风参考图一起当图送进去（screenplayImageInput）。文本卡、分组不收
   */
  refImages?: { path: string; name: string }[]
  /**
   * init_work 撞名：想用的作品名已经归这部片里另一条剧本会话（回 error 让助手问
   * 「继续编辑已有作品 / 新建一个」）。记下撞的是谁：选继续 → handoff 转到那条会话；选新建 → 只收 suggest 那个名字
   */
  collision?: { workKey: string; sessionId: string; title: string; suggest: string; nodeId?: string | null } | null
  /**
   * 两条对话改同一部作品（10-18 用户拍板：新对话 @ 老剧本就地绑上，老对话照样能改，卡跟最新那条）。
   * touchedAt：这条对话最后一次往作品里写东西的时刻；syncedAt：这条对话上一次开工（或绑上）的时刻；
   * staleAt：这一轮开工时发现别的对话在 syncedAt 之后改过 —— 任务输入多一行叫它先重读，作品状态也从那条抄过来。
   * 三样都是这条对话自己的，绑作品时不抄（PER_SESSION_STATE）
   */
  touchedAt?: number
  syncedAt?: number
  staleAt?: number | null
  /**
   * 往后加集进行中（10-18 用户拍板）。extend_episodes 记下：
   * 原来 from 集、加到 to 集、调用时在哪个检查点（prev，「不加了」时退回去）。全剧再次完稿时清掉。作品级的，绑定 / 同步时跟着抄
   */
  extend?: { from: number; to: number; prev: Checkpoint } | null
  /**
   * 这条会话是绑到别的会话建的作品上的（2026-10-12：从剧本卡「编辑」进来、找不到关联会话时新开的那条，
   * 任务输入多一行 origin: shared，助手不建档、先读大纲和清单）。见 screenplay-agent.ts 的 bindScreenplayWork
   */
  origin?: 'shared'
  /**
   * 这一轮是不是「修改轮」（09-30：大纲确认那一问里用户顺带提了改动，就把改动落进草稿区等审，
   * 已经开了头的单集大纲作废，助手列清单请用户采纳后回一声才接着写）。
   * 用户每开口一次清零；这一轮里第一次改「本轮开始前就在盘上的文件」就置位 —— 之后本轮改已有文件都进草稿，
   * 新建文件一律拦（改的过程中不许新建任何产物）
   */
  revising?: boolean
  /** 这一轮开始时盘上已有的作品文件（相对路径）。判「改已有」还是「新建」用它，不用当下的盘面 */
  roundFiles?: string[]
}

export interface ScreenplaySession {
  sessionId: string
  filmId: string
  mode: ScreenplayMode
  nodeId: string | null
  workKey: string | null
  state: ScreenplayState
  createdAt: number
  updatedAt: number
}

interface Row { sessionId: string; filmId: string; mode: string; nodeId: string | null; workKey: string | null; state: string; createdAt: number; updatedAt: number }
const parse = (r: Row | undefined): ScreenplaySession | null => {
  if (!r) return null
  let state: ScreenplayState = {}
  try { state = JSON.parse(r.state) as ScreenplayState } catch { state = {} }
  return { ...r, mode: r.mode === 'adapt' ? 'adapt' : 'create', state }
}

export const screenplaySessions = {
  get(sessionId: string): ScreenplaySession | null {
    return parse(db.prepare('SELECT * FROM screenplay_sessions WHERE sessionId = ?').get(sessionId) as Row | undefined)
  },
  byNode(nodeId: string): ScreenplaySession[] {
    return (db.prepare('SELECT * FROM screenplay_sessions WHERE nodeId = ? ORDER BY updatedAt DESC').all(nodeId) as unknown as Row[])
      .map((r) => parse(r)!)
  },
  create(sessionId: string, filmId: string, mode: ScreenplayMode): ScreenplaySession {
    const t = Date.now()
    db.prepare('INSERT OR IGNORE INTO screenplay_sessions (sessionId,filmId,mode,nodeId,workKey,state,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)')
      .run(sessionId, filmId, mode, null, null, JSON.stringify({ checkpoint: '' }), t, t)
    return screenplaySessions.get(sessionId)!
  },
  patch(sessionId: string, p: { nodeId?: string | null; workKey?: string | null; state?: ScreenplayState; filmId?: string }): ScreenplaySession {
    const cur = screenplaySessions.get(sessionId)
    if (!cur) throw new Error('这不是一条剧本创作会话')
    const next = {
      nodeId: p.nodeId !== undefined ? p.nodeId : cur.nodeId,
      workKey: p.workKey !== undefined ? p.workKey : cur.workKey,
      state: p.state ?? cur.state,
      filmId: p.filmId ?? cur.filmId,
    }
    db.prepare('UPDATE screenplay_sessions SET nodeId=?, workKey=?, state=?, filmId=?, updatedAt=? WHERE sessionId=?')
      .run(next.nodeId, next.workKey, JSON.stringify(next.state), next.filmId, Date.now(), sessionId)
    return screenplaySessions.get(sessionId)!
  },
  /** 这部片里哪条剧本会话拥有这个 work_key（撞名时要知道转给谁） */
  byWorkKey(filmId: string, workKey: string): ScreenplaySession | null {
    return parse(db.prepare('SELECT * FROM screenplay_sessions WHERE filmId = ? AND workKey = ? ORDER BY updatedAt DESC').get(filmId, workKey) as Row | undefined)
  },
  /** 同一部作品的全部剧本会话（一部作品可以有好几条对话在改，10-18 起） */
  allByWorkKey(filmId: string, workKey: string): ScreenplaySession[] {
    return (db.prepare('SELECT * FROM screenplay_sessions WHERE filmId = ? AND workKey = ? ORDER BY updatedAt DESC').all(filmId, workKey) as unknown as Row[])
      .map((r) => parse(r)!)
  },
  /** 同一部片里用过的 work_key（撞了就加后缀，免得两部作品写进同一个目录） */
  workKeysOf(filmId: string): string[] {
    return (db.prepare('SELECT workKey FROM screenplay_sessions WHERE filmId = ? AND workKey IS NOT NULL').all(filmId) as { workKey: string }[])
      .map((r) => r.workKey)
  },
}

/** 这条对话一句话都还没有（编辑器「找不到关联对话」时悄悄建的那种）。只查有没有一行，不把整条历史读出来 */
export function sessionIsEmpty(sessionId: string): boolean {
  return !db.prepare('SELECT 1 FROM agent_messages WHERE sessionId = ? LIMIT 1').get(sessionId)
}

export function patchState(sessionId: string, fn: (s: ScreenplayState) => void): ScreenplaySession {
  const cur = screenplaySessions.get(sessionId)
  if (!cur) throw new Error('这不是一条剧本创作会话')
  const s = structuredClone(cur.state)
  fn(s)
  return screenplaySessions.patch(sessionId, { state: s })
}


// ---------------------------------------------------------------- 路径

/**
 * 模型写的是**作品内的相对路径**（skeleton.md / characters.md / scripts/EP001.md），
 * 落盘时映射到 VFS 里的真路径：
 * 大纲、关系、单集大纲在作品根下；人物 / 场景 / 道具 / 分集正文在 data/ 下；改编通读产物在 ingest/ 下。
 */
export function vfsPath(workKey: string, rel: string, draft = false): string {
  /* 我们回给模型的路径是「work_key/…」形状（shownPath），模型会原样抄回来当相对路径写。
     09-30 豆包就这么写出一份 data/baozi_lifa/characters.md，和 data/characters.md 各一份。前缀是本作品名就剥掉 */
  let r = normRel(rel)
  if (r.startsWith(workKey + '/')) r = normRel(r.slice(workKey.length + 1))
  const root = 'script/' + workKey + (draft ? '_draft' : '')
  if (r === 'skeleton.md' || r === 'relations.md' || r.startsWith('episodes_skeleton/') || r.startsWith('ingest/')) return root + '/' + r
  if (r.startsWith('data/')) return root + '/' + r
  return root + '/data/' + r
}

/** 返回给模型看的那种路径：「papercut_legend/scripts/EP001.md」 */
export function shownPath(workKey: string, rel: string): string {
  return workKey + '/' + normRel(rel).replace(/^data\//, '')
}

export function normRel(raw: string): string {
  let p = String(raw ?? '').replace(/\\/g, '/').trim().replace(/^\.\//, '').replace(/^\/+/, '')
  // 模型偶尔把返回里那种「work_key/…」甚至完整 VFS 路径原样抄回来，都认
  p = p.replace(/^script\/[^/]+?(?:_draft)?\//, '')
  if (!p || p.split('/').includes('..')) throw new Error(`路径不对：${JSON.stringify(raw)}`)
  return p
}

/** 把「完整 VFS 路径」反解回作品内相对路径。不是这部作品的回 null */
export function relOf(workKey: string, full: string): { rel: string; draft: boolean } | null {
  for (const draft of [false, true]) {
    const root = 'script/' + workKey + (draft ? '_draft' : '') + '/'
    if (full.startsWith(root)) return { rel: full.slice(root.length), draft }
  }
  return null
}

/** 某集的正文 / 单集大纲的相对路径。三位补零：EP001 */
export const episodeRel = (n: number) => 'scripts/EP' + String(n).padStart(3, '0') + '.md'
export const episodeSkeletonRel = (n: number) => 'episodes_skeleton/EP' + String(n).padStart(3, '0') + '_skeleton.md'

/** 从相对路径认出它是第几集的东西（正文或单集大纲） */
export function episodeOf(rel: string): number | null {
  const m = /(?:^|\/)EP(\d{1,4})(?:_skeleton)?\.md$/i.exec(rel)
  return m ? Number(m[1]) : null
}

// ---------------------------------------------------------------- 读写（含草稿区）

/**
 * 读一份：有草稿就读草稿（那是最新的样子），没有读正本。
 * 草稿区是「修改审阅」那一套的底子：作品完成之后再改，改动先落草稿，
 * 用户在编辑器里逐处接受 / 撤回。
 */
export function readWork(filmId: string, workKey: string, rel: string): { path: string; content: string; draft: boolean } | null {
  const d = agentFiles.read(filmId, vfsPath(workKey, rel, true))
  if (d) return { path: d.path, content: d.content, draft: true }
  const o = agentFiles.read(filmId, vfsPath(workKey, rel))
  return o ? { path: o.path, content: o.content, draft: false } : null
}

export function writeWork(filmId: string, workKey: string, rel: string, content: string, opt: { append?: boolean; draft?: boolean } = {}): string {
  const path = vfsPath(workKey, rel, opt.draft)
  if (opt.draft && !agentFiles.read(filmId, path)) {
    // 草稿第一次落：从正本起一份，再在上面改。不然「追加」会追加在空文件上
    const origin = agentFiles.read(filmId, vfsPath(workKey, rel))
    if (origin) agentFiles.write(filmId, path, origin.content)
  }
  agentFiles.write(filmId, path, content, opt.append)
  return path
}

export function removeFile(filmId: string, path: string): boolean {
  return Number(db.prepare('DELETE FROM agent_files WHERE filmId = ? AND path = ?').run(filmId, path).changes) > 0
}

/** 这部作品下的全部文件（正本 + 草稿） */
export function workFiles(filmId: string, workKey: string): { path: string; size: number; updatedAt: number }[] {
  return agentFiles.list(filmId).filter((f) => f.path.startsWith('script/' + workKey + '/') || f.path.startsWith('script/' + workKey + '_draft/'))
}

/** 草稿 ↔ 正本对照（回包形状：pairs[{origin_path, change_path}]） */
export function draftPairs(filmId: string, workKey: string): { origin_path: string; change_path: string }[] {
  const root = 'script/' + workKey + '_draft/'
  return agentFiles.list(filmId).filter((f) => f.path.startsWith(root))
    .map((f) => ({ origin_path: 'script/' + workKey + '/' + f.path.slice(root.length), change_path: f.path }))
}

// ---------------------------------------------------------------- 节点

const CN = '零一二三四五六七八九'
/** 第一集、第十二集……（目录里用中文数字） */
export function cnNum(n: number): string {
  if (n <= 10) return n === 10 ? '十' : CN[n]
  if (n < 20) return '十' + CN[n - 10]
  if (n < 100) return CN[Math.floor(n / 10)] + '十' + (n % 10 ? CN[n % 10] : '')
  return String(n)
}

export interface TocEntry { name: string; paths?: string[]; childrens?: TocEntry[] }

/**
 * 节点目录（data.script_content.vfs_paths）的形状：
 *   故事大纲 / 人物小传（改编拆成 主角 / 配角 / 次要人物 三个孩子）/ 场景设计 / 道具设计 / 分集剧本 › 第一集…
 * **只列已经写出来的文件**：没写到的那几格目录里就没有它。
 * 关系、单集大纲、通读产物不进目录。
 */
export function buildToc(filmId: string, workKey: string): TocEntry[] {
  const has = new Set(agentFiles.list(filmId).map((f) => f.path))
  const p = (rel: string) => vfsPath(workKey, rel)
  const toc: TocEntry[] = []
  if (has.has(p('skeleton.md'))) toc.push({ name: '故事大纲', paths: [p('skeleton.md')] })
  const tiers = [['main_characters.md', '主角'], ['supporting_characters.md', '配角'], ['minor_characters.md', '次要人物']] as const
  const tiered = tiers.filter(([f]) => has.has(p('characters/' + f)))
  if (tiered.length) toc.push({ name: '人物小传', childrens: tiered.map(([f, name]) => ({ name, paths: [p('characters/' + f)] })) })
  else if (has.has(p('characters.md'))) toc.push({ name: '人物小传', paths: [p('characters.md')] })
  if (has.has(p('locations.md'))) toc.push({ name: '场景设计', paths: [p('locations.md')] })
  if (has.has(p('props.md'))) toc.push({ name: '道具设计', paths: [p('props.md')] })
  const eps = [...has].map((x) => relOf(workKey, x)).filter((r): r is { rel: string; draft: boolean } => !!r && !r.draft)
    .map((r) => /^data\/scripts\/EP(\d+)\.md$/.exec(r.rel)).filter((m): m is RegExpExecArray => !!m)
    .map((m) => Number(m[1])).sort((a, b) => a - b)
  if (eps.length) toc.push({ name: '分集剧本', childrens: eps.map((n) => ({ name: '第' + cnNum(n) + '集', paths: [p(episodeRel(n))] })) })
  return toc
}

/**
 * 新建一张剧本节点。时机：**发出第一句话时就建**，名字「剧本N」，写完大纲改成片名。
 * 落点找画布上的空位。
 */
export function createScreenplayNode(filmId: string, canvasId: string | null): GraphNode {
  const cid = canvasId ?? canvases.defaultId(filmId)
  const size = NODE_SPECS.screenplay.size
  const spot = findFreeSpot(filmId, size, null, cid)
  // 「剧本1」「剧本2」——默认名不带空格也不带「节点」两字，
  // 所以不走 uniqueNodeName 那套「图片节点 3」的词根，单独数一遍
  const taken = new Set(nodes.list(filmId).map((n) => n.name))
  let k = 1
  while (taken.has('剧本' + k)) k++
  return nodes.create(filmId, {
    type: 'screenplay', canvasId: cid,
    name: '剧本' + k,
    x: spot.x, y: spot.y,
    data: { type: 'screenplay' },
  })
}

/**
 * 把目录、片名、file_desc 同步到节点上。每次写文件后调一次。
 * file_desc 那句是给**别的 Agent**读的（自由创作接手做角色图时靠它找文件）。
 */
export function syncScreenplayNode(sp: ScreenplaySession): GraphNode | null {
  if (!sp.nodeId || !sp.workKey) return null
  const node = nodes.get(sp.nodeId)
  if (!node) return null
  const toc = buildToc(sp.filmId, sp.workKey)
  const title = sp.state.title?.trim()
  const adapt = sp.state.workMode === 'adaptation'
  const root = 'script/' + sp.workKey + '/data'
  const fileDesc = title
    ? `《${title}》这部剧本是${adapt ? '改编' : '原创'}的，文件都在 ${root} 里：人物看 ${adapt ? 'characters/ 目录（主角 main_characters.md、配角 supporting_characters.md、次要人物 minor_characters.md）' : 'characters.md'}，场景看 locations.md，道具看 props.md；`
      + `每集正文单独一份，放在 data/scripts（EP001.md 是第一集，往后按号排）；故事大纲在 script/${sp.workKey}/skeleton.md。`
    : ''
  const data = {
    ...node.data,
    type: 'screenplay',
    sessionId: node.data.sessionId ?? sp.sessionId,
    script_content: { work_key: sp.workKey, vfs_paths: toc },
    ...(fileDesc ? { file_desc: fileDesc } : {}),
  }
  return nodes.update(node.id, { name: title || node.name, data })
}

/**
 * 复制一张剧本卡（2026-10-15 用户要的：「我希望我们能复制」）。原来不让复制剧本卡，理由是：卡只是作品的门面，正文在工作区文件里、跟一条剧本对话一一对应，
 * 复制出来两张卡指着同一组文件，改哪张都在改同一部。所以复制 = **作品文件整份拷一份、另起一个作品目录**，副本卡指着新目录：
 *
 * - 不带对话：副本上的 sessionId 摘掉，记下 copiedFrom；在副本上点「编辑」时 bindScreenplayWork 新起一条对话绑上来，
 *   作品状态（计划、检查点、标题…）从原作品那条会话抄（跨片也行）。
 * - 草稿区（script/<key>_draft/）不拷：那是某一条对话改到一半、等人审的，换了对话没人认。
 * - 跨片：文件拷进目标片的工作区；源片得他自己能写（调用方判）。
 *
 * 返回副本卡该写的 data（调用方塞进 addNode）。会写 agent_files，放在 applyOps 同一个事务里调。
 */
export function cloneScreenplayWork(src: GraphNode, destFilmId: string): Record<string, unknown> {
  const data: Record<string, unknown> = { ...(src.data ?? {}), type: 'screenplay' }
  for (const k of ['sessionId', 'run', 'lastRun', 'delivery', 'output']) delete data[k]
  const sc = data.script_content as { work_key?: unknown } | undefined
  const oldKey = typeof sc?.work_key === 'string' && sc.work_key ? sc.work_key : null
  data.copiedFrom = { filmId: src.filmId, nodeId: src.id, workKey: oldKey }
  if (!oldKey) return data
  const newKey = claimWorkKey(destFilmId, oldKey + '_copy')
  const from = 'script/' + oldKey + '/', to = 'script/' + newKey + '/'
  for (const f of agentFiles.list(src.filmId)) {
    if (!f.path.startsWith(from)) continue
    const file = agentFiles.read(src.filmId, f.path)
    if (file) agentFiles.write(destFilmId, to + f.path.slice(from.length), file.content)
  }
  data.script_content = { ...(sc ?? {}), work_key: newKey, vfs_paths: buildToc(destFilmId, newKey) }
  if (typeof data.file_desc === 'string') data.file_desc = data.file_desc.split(from).join(to)
  return data
}

/** work_key 规范化 + 撞名加后缀 */
/** 助手给的作品名 → 目录名（英文小写、数字、下划线、连字符，最长 40） */
export function workKeyBase(raw: string): string {
  return String(raw || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)
}

/**
 * 这部片里已经有人用的作品目录名：剧本会话认领过的、剧本卡上记着的、工作区里已经有 script/<key>/ 文件的。
 * 后两样是 10-15 复制剧本卡加的 —— 复制出来的作品一开始没有会话，只数会话的话，下一部新作品会撞进它的目录。
 */
function takenWorkKeys(filmId: string): Set<string> {
  const taken = new Set(screenplaySessions.workKeysOf(filmId))
  for (const n of nodes.list(filmId)) {
    const k = (n.data?.script_content as { work_key?: unknown } | undefined)?.work_key
    if (n.type === 'screenplay' && typeof k === 'string' && k) taken.add(k)
  }
  for (const f of agentFiles.list(filmId)) {
    const m = /^script\/([^/]+?)(?:_draft)?\//.exec(f.path)
    if (m) taken.add(m[1]!)
  }
  return taken
}

export function claimWorkKey(filmId: string, raw: string, mine?: string | null): string {
  const base = workKeyBase(raw) || 'work_' + randomUUID().slice(0, 6)
  if (mine === base) return base
  const taken = takenWorkKeys(filmId)
  if (!taken.has(base)) return base
  for (let i = 2; i < 100; i++) if (!taken.has(base + '_' + i)) return base + '_' + i
  return base + '_' + randomUUID().slice(0, 4)
}
