/**
 * 链接导入的**后台任务**（2026-10-28，用户拍板「后台任务 + 一卡多链接」）。
 *
 * 原来那条路是同步的：一张链接卡一条链接、一条链接里几样挨个下，进度只活在那一屏的内存里，
 * 刷新就没了；人中途关了页面，文件照样下完、卡却建不出来（建卡是前端在做）。三个入口各建各的卡（画布前端一份、
 * 画布 Agent 一份、HTTP 让调用方自己建），MCP 干脆没有。
 *
 * 现在：
 *   · 一单 = 一张链接卡上的一批链接（一段话里捞出几条就几条），每条一个子任务，各报各的进度；
 *   · 服务端跑、服务端建卡（`buildCards`），四个入口（画布、画布 Agent、HTTP / MCP、CLI）建出来的卡一个样；
 *   · 下完之后按选项接着做：抽音轨（音频卡）、抓文案（文本卡：平台文案 + 本机转写的口播）、拉片（逐帧拉片卡，花点）；
 *   · 落盘（`data/link-import-jobs/<id>.json`）+ 进程锁，照 audio-separation.ts 那套：刷新、关页面、热交接都不丢；
 *     热交接时老进程手上的单子新进程不抢（锁里的 pid 还活着），老进程中途退了，新进程定时扫一遍接着跑。
 *
 * 并发：同时最多 6 条链接在下，每人最多 3 条，其余排队。一条链接里几样同时 3 样（link-import.ts）。
 *
 * 建卡全部幂等：节点 id 由「单号 + 第几条 + 哪一样」算出来，续跑时已经建过的不再建；
 * 同一个文件（内容哈希同名）在这张画布上已经有卡的，不另建，连上就是（「同样的内容不重复建卡」）。
 */
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { archive } from '../archive.ts'
import { config, paths } from '../config.ts'
import { canvases, edges, films, nodes } from '../db/index.ts'
import { probe } from '../pipeline/assemble.ts'
import { splitLinks, type LinkMeta, type Platform } from '../pipeline/link-source.ts'
import { applyOps, type GraphOp } from './graph.ts'
import { importLink, landFile, normTrim, type ImportedItem, type LinkTrim } from './link-import.ts'

const execFileAsync = promisify(execFile)

// ---------------------------------------------------------------- 形状

export type BreakdownDims = { storyboard: boolean; cameraMoves: boolean; musicRef: boolean }
export type LinkJobOptions = {
  /** 视频里的声音单独落一张音频卡（BGM / 原声），从视频卡连过去 */
  audio: boolean
  /** 一张文本卡：标题、作者、原链接、平台文案；视频再加本机转写的口播 */
  text: boolean
  /** 每段视频接一张逐帧拉片卡并跑（花点，同在卡上点运行）；null = 不拉 */
  breakdown: BreakdownDims | null
}
/** 拉片默认勾哪几样：复刻爆款要的是分镜和运镜；配乐另有「抽音轨」 */
export const DEFAULT_BREAKDOWN: BreakdownDims = { storyboard: true, cameraMoves: true, musicRef: false }

export type LinkInput = {
  /** 一条链接，或 App 分享的那整段话 */
  url: string
  /** 画布上先解析过的（15 分钟内有效）；续跑或过期了就重新解析，indices 照样对得上 */
  previewId?: string | null
  indices?: number[] | null
  quality?: number | null
  trim?: LinkTrim | null
}

export type LinkStage = 'queued' | 'resolve' | 'download' | 'mux' | 'trim' | 'cards' | 'audio' | 'text' | 'breakdown' | 'done'
export type LinkState = {
  raw: string
  previewId: string | null
  indices: number[] | null
  quality: number | null
  trim: { start: number; end: number | null } | null
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'
  stage: LinkStage
  got: number
  total: number | null
  platform?: Platform
  title?: string
  meta?: LinkMeta
  /** 落好盘的素材（下完就记下，续跑时不再下） */
  items?: ImportedItem[]
  /** 建出来的卡 */
  cards?: { material: string[]; audio: string[]; text: string | null; breakdown: string[]; clip: string | null }
  /** 每一步做了 / 没做的话，原样回给人看（「这段视频没有音轨」「拉片扣了 3.2 点」） */
  notes: string[]
  error?: string
}

export type LinkJob = {
  id: string
  owner: string
  filmId: string
  canvasId: string
  /** 挂素材的那张链接卡。画布上点的就是那一张；画布 Agent / MCP / CLI 不给就新建一张 */
  linkNodeId: string | null
  origin: 'canvas' | 'agent' | 'mcp' | 'http' | 'cli'
  requestId: string | null
  /** 卡名（不给用页面标题） */
  name: string | null
  createdAt: number
  updatedAt: number
  status: 'queued' | 'running' | 'done' | 'partial' | 'error' | 'cancelled'
  options: LinkJobOptions
  links: LinkState[]
  message?: string
}

// ---------------------------------------------------------------- 落盘

const root = resolve(config.dataDir, 'link-import-jobs')
const jobs = new Map<string, LinkJob>()
const running = new Map<string, AbortController>()
const pending = new Set<string>()
const ACTIVE = (s: LinkJob['status']) => s === 'queued' || s === 'running'
/** 结束了的单子留多久（画布刷新后还要拿它补一句「下完了」；再久就只是垃圾） */
const KEEP_MS = 7 * 24 * 3600_000

function persist(job: LinkJob) {
  job.updatedAt = Date.now()
  mkdirSync(root, { recursive: true })
  const file = resolve(root, job.id + '.json'), temp = file + '.' + process.pid + '.tmp'
  writeFileSync(temp, JSON.stringify(job), { mode: 0o600 })
  renameSync(temp, file)
}
function readOne(id: string): LinkJob | null {
  try {
    const j = JSON.parse(readFileSync(resolve(root, id + '.json'), 'utf8')) as LinkJob
    return j.id === id && typeof j.owner === 'string' && Array.isArray(j.links) ? j : null
  } catch { return null }
}
/** 把盘上的单子读进来：别的进程（CLI、热交接的老进程）建的、改的，都以盘上为准，除非是本进程正在跑的 */
function readAll() {
  if (!existsSync(root)) return
  for (const f of readdirSync(root)) {
    if (!/^[0-9a-f-]{36}\.json$/.test(f)) continue
    const id = f.slice(0, -5)
    if (running.has(id)) continue
    const j = readOne(id)
    if (!j) continue
    if (!ACTIVE(j.status) && Date.now() - j.updatedAt > KEEP_MS) { rmSync(resolve(root, f), { force: true }); jobs.delete(id); continue }
    jobs.set(id, j)
  }
}

/** 进程锁：目录 + pid，照 audio-separation.ts。拿到回 true；别的活进程拿着回 false */
function lease(id: string): boolean {
  const dir = resolve(root, id + '.lock')
  mkdirSync(root, { recursive: true })
  try { mkdirSync(dir); writeFileSync(resolve(dir, 'pid'), String(process.pid)); return true } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  try {
    const pid = Number(readFileSync(resolve(dir, 'pid'), 'utf8'))
    if (pid === process.pid) return true
    if (Number.isInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); return false } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') return false }
    }
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir); writeFileSync(resolve(dir, 'pid'), String(process.pid))
    return true
  } catch { return false }
}
const unlease = (id: string) => rmSync(resolve(root, id + '.lock'), { recursive: true, force: true })

// ---------------------------------------------------------------- 对外

/** 花钱前问一句（服务端设：能不能花、钱够不够）。CLI 是所有者本机，不设 = 放行 */
let spendGate: ((sub: string, need: number | null) => { ok: boolean; reason?: string }) | null = null
export function setLinkJobSpendGate(g: typeof spendGate) { spendGate = g }

export type StartInput = {
  owner: string
  filmId: string
  canvasId?: string | null
  linkNodeId?: string | null
  origin: LinkJob['origin']
  /** 逐条给（各带自己的选择、截取）；或者 text 一整段话，里面几条链接就几条，都按默认选择 */
  links?: LinkInput[] | null
  text?: string | null
  options?: Partial<LinkJobOptions> | null
  requestId?: string | null
  name?: string | null
}

/** 开一单。参数不对就抛（一张卡都还没建、一点没花）；同一个 requestId 再来一次回原来那一单 */
export function startLinkJob(input: StartInput): LinkJob {
  readAll()
  const rid = typeof input.requestId === 'string' && input.requestId.trim() ? input.requestId.trim().slice(0, 128) : null
  if (rid) {
    const same = [...jobs.values()].find((j) => j.owner === input.owner && j.requestId === rid)
    if (same) return same
  }
  const film = films.get(input.filmId)
  if (!film) throw new Error('影片不存在')
  const given = (input.links ?? []).filter((l) => l && typeof l.url === 'string' && l.url.trim())
  const fromText = typeof input.text === 'string' ? splitLinks(input.text).map((url) => ({ url })) : []
  // 一条 url 里其实贴了几条（一整段聊天记录）：拆开，各算一条；选择 / 截取只对单条的才有意义
  const links: LinkInput[] = [...given.flatMap((l) => {
    const parts = splitLinks(l.url)
    return parts.length > 1 ? parts.map((url) => ({ url })) : [{ ...l, url: l.url.trim() }]
  }), ...fromText]
  if (!links.length) throw new Error('没有链接。粘一条链接，或 App 分享的那整段话（里面要有 http:// 或 https:// 开头的地址）')
  if (links.length > 20) throw new Error(`一次最多 20 条链接，给了 ${links.length} 条；分几次贴`)
  let canvasId = input.canvasId ?? null
  let linkNodeId: string | null = null
  if (input.linkNodeId) {
    const n = nodes.get(input.linkNodeId)
    if (!n || n.filmId !== input.filmId) throw new Error('画布上没有这张链接卡')
    if (n.type !== 'link') throw new Error(`「${n.name}」不是链接卡（是 ${n.type}）`)
    linkNodeId = n.id
    canvasId = n.canvasId ?? canvasId
    const busy = [...jobs.values()].find((j) => j.linkNodeId === n.id && ACTIVE(j.status))
    if (busy) throw new Error(`「${n.name}」上一批还在下（${busy.id}），等它下完或先取消`)
  }
  canvasId ??= canvases.defaultId(input.filmId)
  const o = input.options ?? {}
  const options: LinkJobOptions = {
    audio: o.audio === true,
    text: o.text === true,
    breakdown: o.breakdown ? { ...DEFAULT_BREAKDOWN, ...o.breakdown } : null,
  }
  if (options.breakdown && !options.breakdown.storyboard && !options.breakdown.cameraMoves && !options.breakdown.musicRef) {
    throw new Error('拉片至少勾一样（分镜 / 动态 / 音乐）')
  }
  const job: LinkJob = {
    id: randomUUID(), owner: input.owner, filmId: input.filmId, canvasId, linkNodeId, origin: input.origin,
    requestId: rid, name: typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 40) : null,
    createdAt: Date.now(), updatedAt: Date.now(), status: 'queued', options,
    links: links.map((l) => ({
      raw: l.url, previewId: l.previewId ?? null, indices: Array.isArray(l.indices) ? l.indices : null,
      quality: typeof l.quality === 'number' ? l.quality : null, trim: normTrim(l.trim ?? null),
      status: 'queued', stage: 'queued', got: 0, total: null, notes: [],
    })),
  }
  // 链接卡先建好（画布 Agent / MCP / CLI 没给卡的时候）：人一眼看见这批东西会挂在哪；地址记在卡上
  ensureLinkCard(job)
  persist(job)
  jobs.set(job.id, job)
  void enqueue(job)
  return job
}

export function getLinkJob(owner: string, id: string): LinkJob | null {
  const j = running.has(id) ? jobs.get(id) : readOne(id) ?? jobs.get(id)
  return j && j.owner === owner ? j : null
}

export function listLinkJobs(owner: string, filmId: string, linkNodeId?: string | null): LinkJob[] {
  readAll()
  return [...jobs.values()]
    .filter((j) => j.owner === owner && j.filmId === filmId && (!linkNodeId || j.linkNodeId === linkNodeId))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 30)
}

export function cancelLinkJob(owner: string, id: string): LinkJob {
  const j = getLinkJob(owner, id)
  if (!j) throw new Error('任务不存在')
  if (ACTIVE(j.status)) {
    j.status = 'cancelled'
    j.message = '已取消'
    for (const l of j.links) if (l.status === 'queued' || l.status === 'running') l.status = 'cancelled'
    persist(j)
    // 在别的进程跑的（CLI、热交接的老进程）：它下次存盘前会读到「已取消」自己停
    running.get(id)?.abort()
  }
  return j
}

/** 等一单到头（画布 Agent / CLI 用）。到 maxMs 还没完就回当时的样子，onTick 每次变化报一句 */
export async function waitLinkJob(owner: string, id: string, opts: { signal?: AbortSignal; maxMs?: number; onTick?: (j: LinkJob) => void } = {}): Promise<LinkJob> {
  const end = Date.now() + (opts.maxMs ?? 10 * 60_000)
  let last = ''
  for (;;) {
    const j = getLinkJob(owner, id)
    if (!j) throw new Error('任务不存在')
    const sig = linkJobLine(j)
    if (sig !== last) { last = sig; opts.onTick?.(j) }
    if (!ACTIVE(j.status) || Date.now() > end || opts.signal?.aborted) return j
    await new Promise((r) => setTimeout(r, 1500))
  }
}

/** 一句话说清这一单到哪了（Agent 进度、CLI 打印、MCP 进度通知同一句） */
export function linkJobLine(j: LinkJob): string {
  const stage: Record<LinkStage, string> = {
    queued: '排队', resolve: '解析', download: '下载', mux: '合轨', trim: '截取', cards: '建卡', audio: '抽音轨', text: '抓文案', breakdown: '拉片', done: '完成',
  }
  return j.links.map((l, i) => {
    const name = (l.title || `第 ${i + 1} 条`).slice(0, 16)
    if (l.status === 'error') return `${name} 失败`
    if (l.status === 'cancelled') return `${name} 已取消`
    if (l.status === 'done') return `${name} 完成`
    const pct = l.stage === 'download' && l.total ? ` ${Math.min(99, Math.round((l.got / l.total) * 100))}%` : l.stage === 'download' && l.got ? ` ${(l.got / 1048576).toFixed(0)} MB` : ''
    return `${name} ${stage[l.stage]}${pct}`
  }).join('；')
}

/** 回给前端 / 接口的样子：内部的东西（预览号、截取的原始参数）不往外带 */
export function linkJobView(j: LinkJob) {
  return {
    id: j.id, status: j.status, filmId: j.filmId, canvasId: j.canvasId, linkNodeId: j.linkNodeId, origin: j.origin,
    createdAt: j.createdAt, updatedAt: j.updatedAt, options: j.options, message: j.message ?? null, line: linkJobLine(j),
    links: j.links.map((l) => ({
      url: l.meta?.url ?? l.raw, platform: l.platform ?? null, title: l.title ?? null, author: l.meta?.author ?? null,
      status: l.status, stage: l.stage, got: l.got, total: l.total, trim: l.trim,
      items: (l.items ?? []).map((it) => ({ kind: it.kind, name: it.name, path: it.path, bytes: it.bytes, width: it.width, height: it.height, duration: it.duration, ...(it.part ? { part: it.part } : {}) })),
      cards: l.cards ?? null, notes: l.notes, error: l.error ?? null,
    })),
  }
}

// ---------------------------------------------------------------- 排队

const RUN_GLOBAL = 6
const RUN_PER_OWNER = 3
let active = 0
const activeBy = new Map<string, number>()
const waiters: { owner: string; go: () => void }[] = []
function pump() {
  for (let i = 0; i < waiters.length && active < RUN_GLOBAL; i++) {
    const w = waiters[i]!
    if ((activeBy.get(w.owner) ?? 0) >= RUN_PER_OWNER) continue
    waiters.splice(i--, 1)
    active++; activeBy.set(w.owner, (activeBy.get(w.owner) ?? 0) + 1)
    w.go()
  }
}
function slot(owner: string): Promise<() => void> {
  return new Promise((ok) => {
    waiters.push({ owner, go: () => ok(() => { active--; activeBy.set(owner, (activeBy.get(owner) ?? 1) - 1); pump() }) })
    pump()
  })
}

function enqueue(job: LinkJob): Promise<void> {
  if (!ACTIVE(job.status) || pending.has(job.id)) return Promise.resolve()
  if (!lease(job.id)) return Promise.resolve()
  pending.add(job.id)
  return runJob(job).finally(() => { pending.delete(job.id); unlease(job.id) })
}

/** 服务起来时和之后每 15 秒：盘上还没跑完、又没有活进程拿着的单子，接着跑（热交接时老进程中途退了的那种） */
export function startLinkJobs() {
  const sweep = () => {
    try {
      readAll()
      for (const j of jobs.values()) if (ACTIVE(j.status) && !pending.has(j.id)) void enqueue(j)
    } catch (e) { console.error('[link-jobs] 扫任务出错：', (e as Error).message) }
  }
  sweep()
  setInterval(sweep, 15_000).unref()
}

// ---------------------------------------------------------------- 跑

async function runJob(job: LinkJob) {
  const ctl = new AbortController()
  running.set(job.id, ctl)
  job.status = 'running'
  persist(job)
  try {
    await Promise.all(job.links.map(async (l, i) => {
      if (l.status === 'done' || l.status === 'error' || l.status === 'cancelled') return
      const release = await slot(job.owner)
      try {
        if (ctl.signal.aborted) { l.status = 'cancelled'; return }
        await runLink(job, i, ctl.signal)
      } catch (err) {
        if (ctl.signal.aborted) { l.status = 'cancelled'; return }
        l.status = 'error'
        l.error = err instanceof Error ? err.message : String(err)
      } finally {
        release()
        save(job, ctl, true)
      }
    }))
    const st = job.links.map((l) => l.status)
    job.status = ctl.signal.aborted || (job.status as LinkJob['status']) === 'cancelled' ? 'cancelled'
      : st.every((s) => s === 'done') ? 'done'
      : st.some((s) => s === 'done') ? 'partial' : 'error'
    if (job.status === 'error') job.message = job.links.map((l) => l.error).filter(Boolean).join('；') || '没下成'
  } finally {
    running.delete(job.id)
    persist(job)
  }
}

/**
 * 存盘（进度太勤就隔一秒存一次）。存之前先看一眼盘上：别的进程把它标成「已取消」了就停 ——
 * 画布上点取消的人和正在跑它的不一定是同一个进程（CLI、热交接）
 */
const lastSave = new Map<string, number>()
function save(job: LinkJob, ctl: AbortController, force = false) {
  const now = Date.now()
  if (!force && now - (lastSave.get(job.id) ?? 0) < 1000) return
  lastSave.set(job.id, now)
  const disk = readOne(job.id)
  if (disk?.status === 'cancelled' && job.status !== 'cancelled') { job.status = 'cancelled'; ctl.abort() }
  persist(job)
}

const SAFE_ID = (seed: string) => {
  const h = createHash('sha256').update(seed).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const idFor = (job: LinkJob, ...parts: (string | number)[]) => SAFE_ID(['link-job', job.id, ...parts].join('\n'))

async function runLink(job: LinkJob, i: number, signal: AbortSignal) {
  const l = job.links[i]!
  const ctl = running.get(job.id)!
  l.status = 'running'
  if (!l.items?.length) {
    l.stage = 'resolve'; save(job, ctl, true)
    const per = new Map<number, { got: number; total: number | null }>()
    const onProgress = (p: { item: number; got: number; total: number | null; stage: 'download' | 'mux' | 'trim' }) => {
      per.set(p.item, { got: p.got, total: p.total })
      l.stage = p.stage
      l.got = [...per.values()].reduce((s, x) => s + x.got, 0)
      l.total = [...per.values()].every((x) => x.total != null) ? [...per.values()].reduce((s, x) => s + (x.total ?? 0), 0) : null
      save(job, ctl)
    }
    const sel = { previewId: l.previewId, indices: l.indices, quality: l.quality, trim: l.trim }
    let got
    try {
      got = await importLink(job.owner, l.raw, sel, { signal, onProgress })
    } catch (err) {
      // 预览号只活在解析它的那个进程里、15 分钟：续跑或放久了就重新解析（解析结果按同样的顺序排，indices 照样对得上）
      if (!l.previewId || !/过期/.test(String((err as Error)?.message))) throw err
      l.previewId = null
      got = await importLink(job.owner, l.raw, { ...sel, previewId: null }, { signal, onProgress })
    }
    l.platform = got.platform
    l.title = got.title
    if (got.meta) l.meta = got.meta
    l.items = got.items
    if (got.note) l.notes.push(got.note)
    save(job, ctl, true)
  }
  signal.throwIfAborted()
  l.stage = 'cards'; save(job, ctl, true)
  if (!l.cards) { l.cards = buildCards(job, i); save(job, ctl, true) }
  const cards = l.cards
  // 超过 500 MB 切成几段的：按段序拼回整条（快捷成片卡，硬切、不花点），跟原来画布那颗下载键一个形状
  const parts = l.items!.map((it, k) => (it.part ? cards.material[k] : null)).filter((x): x is string => !!x)
  if (parts.length > 1 && !cards.clip) {
    try {
      const { assembleOnCanvas } = await import('./assemble-card.ts')
      const r = await assembleOnCanvas({ filmId: job.filmId, canvasId: job.canvasId, ids: parts, name: l.title ?? null, quick: true, userId: job.owner, signal })
      cards.clip = r.cardId
      l.notes.push(`超过 500 MB，切成了 ${parts.length} 段（不重编码），已按顺序接进快捷成片卡拼回整条`)
    } catch (err) { l.notes.push('段卡拼回整条没成：' + (err instanceof Error ? err.message : String(err)) + '。段卡已经在画布上，按顺序拼一下就行') }
    save(job, ctl, true)
  }
  const videos = l.items!.map((it, k) => ({ it, id: cards.material[k]! })).filter((x) => x.it.kind === 'video')
  if (job.options.audio && !cards.audio.length) {
    l.stage = 'audio'; save(job, ctl, true)
    await extractAudio(job, i, videos, signal)
    save(job, ctl, true)
  }
  if (job.options.text && !cards.text) {
    l.stage = 'text'; save(job, ctl, true)
    await captureText(job, i, videos, signal)
    save(job, ctl, true)
  }
  if (job.options.breakdown && !cards.breakdown.length) {
    l.stage = 'breakdown'; save(job, ctl, true)
    await runBreakdowns(job, i, videos, signal)
  }
  l.stage = 'done'
  l.status = 'done'
}

// ---------------------------------------------------------------- 建卡

const PLATFORM_LABEL: Record<Platform, string> = { bilibili: 'B 站', xiaohongshu: '小红书', youtube: 'YouTube', douyin: '抖音', direct: '直链' }
export const platformLabel = (p: Platform | null | undefined) => (p ? PLATFORM_LABEL[p] : '直链')

/** 这一单的链接卡：给了就用（地址不一样就写进去）；没给就在这张画布上建一张，记进 job */
function ensureLinkCard(job: LinkJob) {
  const url = job.links.map((l) => l.raw).join('\n')
  const have = job.linkNodeId ? nodes.get(job.linkNodeId) : null
  if (have) {
    if (String(have.params.url ?? '') !== url) applyOps(job.filmId, [{ op: 'updateNode', id: have.id, patch: { params: { ...have.params, url } } }], { canvasId: have.canvasId })
    return
  }
  const id = idFor(job, 'link-card')
  if (!nodes.get(id)) {
    applyOps(job.filmId, [{ op: 'addNode', node: { id, type: 'link', name: job.name ?? '链接导入', params: { url } } } as GraphOp], { canvasId: job.canvasId })
  }
  job.linkNodeId = id
}

/** 卡上记的出处（素材卡 data.source）：发布到 TV Show 时提醒「含外站素材」就是认它 */
function sourceOf(job: LinkJob, l: LinkState, it: ImportedItem) {
  return {
    platform: l.platform ?? 'direct', label: platformLabel(l.platform), url: l.meta?.url ?? l.raw.slice(0, 500),
    title: l.title ?? null, author: l.meta?.author ?? null, linkNodeId: job.linkNodeId, jobId: job.id, at: Date.now(),
    ...(it.trimmed ? { trim: it.trimmed } : {}),
  }
}

/**
 * 落好的素材建成卡：图和视频是素材卡（upload），音频是音频卡，都从链接卡连出来，摊在它右边（applyOps 那套批量网格）。
 * 同一个文件在这张画布上已经有卡（内容哈希同名 = 同一份内容）：不另建，补一条线连上
 */
function buildCards(job: LinkJob, i: number): NonNullable<LinkState['cards']> {
  const l = job.links[i]!
  const link = job.linkNodeId ? nodes.get(job.linkNodeId) : null
  const cid = link?.canvasId ?? job.canvasId
  const ops: GraphOp[] = []
  const material: string[] = []
  const onCanvas = nodes.list(job.filmId, cid)
  const linked = new Set(link ? edges.list(job.filmId).filter((e) => e.sourceId === link.id).map((e) => e.targetId) : [])
  const items = l.items ?? []
  items.forEach((it, k) => {
    const type = it.kind === 'audio' ? 'audio' : 'upload'
    const dup = onCanvas.find((n) => n.type === type && n.params.path === it.path)
    if (dup) {
      material.push(dup.id)
      if (link && !linked.has(dup.id)) ops.push({ op: 'addEdge', edge: { sourceId: link.id, targetId: dup.id, sourceHandle: 'out', targetHandle: 'in' } })
      return
    }
    const id = idFor(job, i, 'item', it.path)
    material.push(id)
    if (nodes.get(id)) return
    const base = job.name ?? null
    const name = (base ? (items.length > 1 ? `${base} ${k + 1}` : base) : it.name || (it.kind === 'audio' ? '音频' : '素材')).slice(0, 40)
    const data: Record<string, unknown> = {
      source: sourceOf(job, l, it),
      ...(it.width && it.height ? { natRatio: Math.round((it.width / it.height) * 10000) / 10000 } : {}),
      inputMeta: { w: it.width, h: it.height, bytes: it.bytes, duration: it.duration, format: it.format },
      ...(it.kind === 'audio' && it.duration ? { seconds: it.duration } : {}),
    }
    ops.push({ op: 'addNode', node: { id, type, name, params: { path: it.path }, data } } as GraphOp)
    if (link) ops.push({ op: 'addEdge', edge: { sourceId: link.id, targetId: id, sourceHandle: 'out', targetHandle: 'in' } })
  })
  if (ops.length) applyOps(job.filmId, ops, { canvasId: cid })
  return { material, audio: [], text: null, breakdown: [], clip: null }
}

/** 下完之后接的卡（音轨、文案、拉片）：从 from 连出来、摊在它右边 */
function addCard(job: LinkJob, from: string, node: { id: string; type: string; name: string; params: Record<string, unknown>; data?: Record<string, unknown> }) {
  if (nodes.get(node.id)) return
  const src = nodes.get(from)
  applyOps(job.filmId, [
    { op: 'addNode', node } as GraphOp,
    { op: 'addEdge', edge: { sourceId: from, targetId: node.id, sourceHandle: 'out', targetHandle: 'in' } },
  ], { canvasId: src?.canvasId ?? job.canvasId })
}

// ---------------------------------------------------------------- 抽音轨

/**
 * 视频里的声音单独落一张音频卡（MP3 320k、48k 双声道 —— 配乐 / 对口型 / 卡点用，不是给语音识别的 16k 单声道）。
 * 切成几段的同一条视频：几段接起来抽成一条，不是几条。没有音轨的明说
 */
async function extractAudio(job: LinkJob, i: number, videos: { it: ImportedItem; id: string }[], signal: AbortSignal) {
  const l = job.links[i]!
  if (!videos.length) { l.notes.push('抽音轨：这条链接里没有视频'); return }
  const groups = new Map<string, { it: ImportedItem; id: string }[]>()
  for (const v of videos) {
    const key = v.it.part ? `part-${v.it.source ?? 0}` : v.id
    groups.set(key, [...(groups.get(key) ?? []), v])
  }
  const dir = paths.uploads(job.owner)
  for (const g of groups.values()) {
    signal.throwIfAborted()
    const files = g.map((x) => resolve(config.dataDir, x.it.path))
    const head = await probe(files[0]!).catch(() => null)
    const name = (g[0]!.it.part ? (l.title ?? g[0]!.it.name) : nodes.get(g[0]!.id)?.name ?? g[0]!.it.name).slice(0, 34)
    if (!head?.hasAudio) { l.notes.push(`抽音轨：「${name}」没有音轨`); continue }
    const work = await mkdtemp(join(tmpdir(), 'popxtv-link-audio-'))
    try {
      let input = ['-i', files[0]!]
      if (files.length > 1) {
        const list = join(work, 'list.txt')
        await writeFile(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'))
        input = ['-f', 'concat', '-safe', '0', '-i', list]
      }
      const out = join(work, 'audio.mp3')
      await execFileAsync('ffmpeg', ['-v', 'error', '-y', ...input, '-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-b:a', '320k', '-ar', '48000', out], { timeout: 20 * 60_000, signal })
      const { rel, bytes } = await landFile(dir, out, 'mp3')
      void archive(rel)
      const seconds = (await probe(resolve(config.dataDir, rel)).catch(() => null))?.duration ?? null
      const id = idFor(job, i, 'audio', g[0]!.id)
      const from = l.cards?.clip && g[0]!.it.part ? l.cards.clip : g[0]!.id
      addCard(job, from, {
        id, type: 'audio', name: `${name}·音轨`, params: { path: rel },
        data: { ...(seconds ? { seconds } : {}), source: { ...sourceOf(job, l, g[0]!.it), derived: 'audio' }, inputMeta: { bytes, duration: seconds, format: 'mp3' } },
      })
      l.cards!.audio.push(id)
    } catch (err) {
      if (signal.aborted) throw err
      l.notes.push(`抽音轨「${name}」没成：${err instanceof Error ? err.message : String(err)}`)
    } finally { await rm(work, { recursive: true, force: true }).catch(() => {}) }
  }
}

// ---------------------------------------------------------------- 抓文案

/** 本机转写最长多少秒（语音分析那边的上限 30 分钟） */
const TRANSCRIBE_MAX_S = 30 * 60

/**
 * 一张文本卡：标题、作者、原链接、平台给的文案（描述）；视频再加口播转写（本机 whisper，不花点；没有人声就没有这一节）。
 * 平台字幕没接：B 站 / 抖音 / 小红书的字幕接口都要登录，拿不到 —— 转写顶上
 */
async function captureText(job: LinkJob, i: number, videos: { it: ImportedItem; id: string }[], signal: AbortSignal) {
  const l = job.links[i]!
  const lines: string[] = [`# ${l.title ?? '链接导入'}`, '', `来源：${platformLabel(l.platform)}${l.meta?.author ? ' · ' + l.meta.author : ''}`, `链接：${l.meta?.url ?? l.raw}`]
  if (l.trim) lines.push(`截取：第 ${l.trim.start} 秒${l.trim.end != null ? ` 到第 ${l.trim.end} 秒` : '到结尾'}`)
  if (l.meta?.desc && l.meta.desc !== l.title) lines.push('', '## 平台文案', '', l.meta.desc)
  const spoken: string[] = []
  const singles = videos.filter((v) => !v.it.part)
  if (videos.some((v) => v.it.part)) l.notes.push('抓文案：切成几段的长视频没转写口播（太长），截一段再抓')
  if (singles.length && existsSync(resolve('.tools/audio-smart/ready.json'))) {
    const { analyzeCutAudio } = await import('../pipeline/smart-cut-analysis.ts')
    for (const v of singles) {
      signal.throwIfAborted()
      const name = nodes.get(v.id)?.name ?? v.it.name
      if ((v.it.duration ?? 0) > TRANSCRIBE_MAX_S) { l.notes.push(`抓文案：「${name}」超过 30 分钟，没转写口播（截一段再抓）`); continue }
      // 没声音的视频（纯画面、静音素材）没有口播可转，不算失败、不说话
      if (!(await probe(resolve(config.dataDir, v.it.path)).catch(() => null))?.hasAudio) continue
      try {
        const r = await analyzeCutAudio(resolve(config.dataDir, v.it.path), { speech: true, signal, ...(l.platform === 'youtube' ? {} : { language: 'chinese' }) })
        const text = String((r as { text?: unknown }).text ?? '').trim()
        if (text) spoken.push(singles.length > 1 ? `### ${name}\n\n${text}` : text)
        else l.notes.push(`抓文案：「${name}」没听出口播（纯音乐或没人说话）`)
      } catch (err) {
        if (signal.aborted) throw err
        l.notes.push(`抓文案：「${name}」口播转写没成：${err instanceof Error ? err.message : String(err)}`)
      }
    }
  } else if (singles.length) l.notes.push('抓文案：这台服务器没装语音识别模型，只抓了平台文案')
  if (spoken.length) lines.push('', '## 口播（机器转写，可能有错字）', '', spoken.join('\n\n'))
  const id = idFor(job, i, 'text')
  const from = job.linkNodeId ?? videos[0]?.id
  if (!from) return
  addCard(job, from, {
    id, type: 'text', name: `${(l.title ?? '链接').slice(0, 30)}·文案`, params: { text: lines.join('\n') },
    data: { source: { platform: l.platform ?? 'direct', label: platformLabel(l.platform), url: l.meta?.url ?? l.raw.slice(0, 500), title: l.title ?? null, author: l.meta?.author ?? null, linkNodeId: job.linkNodeId, jobId: job.id, at: Date.now(), derived: 'text' } },
  })
  l.cards!.text = id
}

// ---------------------------------------------------------------- 拉片

/** 拉片一张大概几点（同 run.ts quoteNode：按 20 帧估）。估不出回 null */
export async function breakdownEstimate(): Promise<number | null> {
  if (!config.llmReady) return null
  const { estimatePoints } = await import('../gateway/llm.ts')
  return await estimatePoints(Math.min(config.llm.maxFrames, 20)).catch(() => null)
}

/**
 * 每段视频接一张逐帧拉片卡并跑（同在卡上点运行：runNode，扣点、退款、每日上限照原来那套）。
 * 切成几段的接在拼回整条的那张成片卡后面（拼好了才拉）。跑之前问一句钱够不够，不够就只建卡不跑、说一句
 */
async function runBreakdowns(job: LinkJob, i: number, videos: { it: ImportedItem; id: string }[], signal: AbortSignal) {
  const l = job.links[i]!
  const dims = job.options.breakdown!
  const targets = [...videos.filter((v) => !v.it.part).map((v) => v.id), ...(l.cards?.clip ? [l.cards.clip] : [])]
  if (!targets.length) { l.notes.push('拉片：这条链接里没有视频'); return }
  const { runNode } = await import('./run.ts')
  const each = await breakdownEstimate()
  for (const from of targets) {
    signal.throwIfAborted()
    const id = idFor(job, i, 'breakdown', from)
    const name = `${(nodes.get(from)?.name ?? '视频').slice(0, 34)}·拉片`
    addCard(job, from, { id, type: 'breakdown', name, params: { ...dims } })
    l.cards!.breakdown.push(id)
    const gate = spendGate?.(job.owner, each)
    if (gate && !gate.ok) { l.notes.push(`拉片「${name}」建好了没跑：${gate.reason ?? '现在不能花点'}`); continue }
    try {
      const r = await runNode(id, { userId: job.owner, signal })
      l.notes.push(r.status === 'done' ? `拉片「${name}」做完了，扣了 ${r.points ?? 0} 点`
        : r.status === 'running' ? `拉片「${name}」还在跑，会自己收回来`
        : `拉片「${name}」没成：${r.message ?? '未知原因'}（卡在画布上，可以原地重跑）`)
    } catch (err) {
      if (signal.aborted) throw err
      l.notes.push(`拉片「${name}」没成：${err instanceof Error ? err.message : String(err)}（卡在画布上，可以原地重跑）`)
    }
  }
}

/**
 * 这张卡（一条视频 / 成片）用到了哪些外站素材：顺着入边往上游找，带 data.source 的素材卡（链接导入落的、抽出来的音轨、截过的段）都算。
 * 发布到 TV Show 时提醒一句「含外站素材」（10-28 用户拍板：提醒，不拦）。同一个原链接只算一次；最多看 400 张卡、20 层
 */
export type ExternalSource = { platform: string; label: string; url: string; title: string | null; author: string | null }
export function externalSourcesOf(nodeId: string): ExternalSource[] {
  const start = nodes.get(nodeId)
  if (!start) return []
  const all = edges.list(start.filmId)
  const into = new Map<string, string[]>()
  for (const e of all) into.set(e.targetId, [...(into.get(e.targetId) ?? []), e.sourceId])
  const seen = new Set<string>([nodeId])
  const out = new Map<string, ExternalSource>()
  let layer = [nodeId]
  for (let depth = 0; depth < 20 && layer.length && seen.size < 400; depth++) {
    const next: string[] = []
    for (const id of layer) {
      const n = nodes.get(id)
      const src = n?.data?.source as Record<string, unknown> | undefined
      if (src && typeof src.url === 'string' && !out.has(src.url)) {
        out.set(src.url, {
          platform: String(src.platform ?? 'direct'), label: String(src.label ?? platformLabel(src.platform as Platform)),
          url: src.url, title: typeof src.title === 'string' ? src.title : null, author: typeof src.author === 'string' ? src.author : null,
        })
      }
      for (const up of into.get(id) ?? []) if (!seen.has(up)) { seen.add(up); next.push(up) }
    }
    layer = next
  }
  return [...out.values()]
}

/** 测试 / 脚本用：这一单的盘上文件还在不在（清理快照时） */
export const linkJobFile = (id: string) => { const f = resolve(root, id + '.json'); return existsSync(f) ? statSync(f).size : 0 }
