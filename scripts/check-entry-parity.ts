/**
 * 三个写卡入口发出去的是不是同一单 —— 不花钱的干跑对比。
 *
 * 起因是 2026-10-07：同一部 480p 的片，用户自己的 AI 走分镜接口发出去 720p + 关声音，
 * 走画布卡是 480p + 有声。三个入口（画布 Agent 的 apply_ops、用户 AI 的 POST /graph、
 * 本机 CLI 的 pop node add/set）各有一份「写卡时补默认」的代码，已经分了叉，
 * 以前只是读代码比，从没把三条路真跑一遍、比发出去的东西。
 *
 * 这个脚本做的就是那一遍：同一批写卡意图分别走三条路写进**快照**，然后
 *   ① 比落库的 params（会影响卡上显示和之后的每一次运行）；
 *   ② 对每张视频卡跑一次 runNode dry-run，比**真要发给网关**的那几栏
 *      （produceVideo 的 dry-run 那行：model / mode / resolution / generateAudio / 画幅 / 秒数 / 提示词尾）。
 * 外加旧分镜接口（generateMotion）同一镜的出站参数，和画布卡对一遍。
 *
 * **只在快照上跑**：它会建片、写卡、改库，还会起一个预演进程。DATA_DIR 不是快照就拒绝。
 * 全程 dryRun，一单不下；跑卡那层万一漏了 dryRun，assertUsable 之后的下单也只会打到快照里那条
 * 已经被 snap-db 掐掉在途任务的库 —— 但别依赖这一点，脚本里每一处 runNode 都显式带 dryRun。
 *
 * 用法：
 *   node scripts/snap-db.ts /tmp/parity
 *   DATA_DIR=/tmp/parity node --env-file-if-exists=.env scripts/check-entry-parity.ts            # 比三条路，有差异非零退出
 *   DATA_DIR=/tmp/parity node --env-file-if-exists=.env scripts/check-entry-parity.ts --save x.json   # 另存一份（改代码前留基线）
 *   DATA_DIR=/tmp/parity node --env-file-if-exists=.env scripts/check-entry-parity.ts --against x.json # 和基线比画布 Agent 那一路
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const DATA = process.env.DATA_DIR ?? ''
if (!DATA || resolve(DATA) === resolve('data') || !existsSync(resolve(DATA, 'popxtv.db'))) {
  console.error('只在快照上跑：先 node scripts/snap-db.ts /tmp/<dir>，再带 DATA_DIR=/tmp/<dir>')
  process.exit(2)
}
const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined }

const { db, films, nodes, tokens, users } = await import('../src/db/index.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { runNode } = await import('../src/domain/run.ts')
const { generateMotion } = await import('../src/pipeline/generate.ts')

const owner = users.owner()
if (!owner) { console.error('快照里没有所有者'); process.exit(2) }
const token = tokens.issue(owner.sub).id

// ---------------------------------------------------------------- 起一个预演进程给 HTTP 那条路
const port = 20000 + Math.floor(Math.random() * 20000)
const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
  env: { ...process.env, DATA_DIR: DATA, HOST: '127.0.0.1', PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
server.stdout.on('data', (d) => { serverLog += d })
server.stderr.on('data', (d) => { serverLog += d })
const base = `http://127.0.0.1:${port}`
for (let i = 0; i < 90 && !serverLog.includes('PopxTV →'); i++) await new Promise((r) => setTimeout(r, 1000))
if (!serverLog.includes('PopxTV →')) { console.error('预演进程没起来：\n' + serverLog.slice(-2000)); server.kill(); process.exit(2) }

// ---------------------------------------------------------------- 三条路
type Op = Record<string, unknown>
type Path = 'agent' | 'http' | 'cli'
const PATHS: Path[] = ['agent', 'http', 'cli']

async function viaAgent(filmId: string, ops: Op[]): Promise<string | null> {
  const tool = AGENT_TOOLS.find((t) => t.name === 'apply_ops')!
  const ctx = {
    user: owner, emit: () => {}, gate: () => ({ ok: true }), signal: new AbortController().signal, turnTexts: ['做一条短片'],
    session: { id: 'parity', ownerSub: owner!.sub, filmId, canvasId: null } as never,
  }
  const r = await tool.run({ ops } as never, ctx as never) as Record<string, unknown>
  return r && (r.出错了 as string) ? String(r.出错了) : null
}

async function viaHttp(filmId: string, ops: Op[]): Promise<string | null> {
  const r = await fetch(`${base}/api/films/${filmId}/graph`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ops }),
  })
  if (r.ok) return null
  return `${r.status} ${(await r.text()).slice(0, 160)}`
}

/** CLI 只有单卡的 add / set，复杂的批（同批先建后改、op 形状别名）它本来就没有对应写法，记成「不适用」 */
function viaCli(filmId: string, ops: Op[]): string | null | 'n/a' {
  if (ops.length !== 1) return 'n/a'
  const op = ops[0] as { op: string; node?: { type: string; params?: Record<string, unknown> }; id?: string; patch?: { params?: Record<string, unknown> } }
  const sets = (p: Record<string, unknown> = {}) => Object.entries(p).flatMap(([k, v]) => ['--set', `${k}=${v}`])
  const argv = op.op === 'addNode' && op.node
    ? ['node', 'add', filmId, '--type', op.node.type, ...sets(op.node.params)]
    : op.op === 'updateNode' && op.id && op.patch?.params
      ? ['node', 'set', op.id, ...sets(op.patch.params)]
      : null
  if (!argv) return 'n/a'
  const r = spawnSync(process.execPath, ['--env-file-if-exists=.env', 'src/cli.ts', ...argv], { env: { ...process.env, DATA_DIR: DATA }, encoding: 'utf8' })
  return r.status === 0 ? null : (r.stderr || r.stdout).trim().split('\n').filter((l) => !/Warning|trace-warnings/.test(l)).slice(-2).join(' ').slice(0, 160)
}

// ---------------------------------------------------------------- 用例
const owned = { ownerSub: owner.sub }
const film480 = films.create({ title: `对比-480p-${Date.now()}`, aspectRatio: '16:9', resolution: '480p', imageQuality: '2K',
  imageModel: 'gpt-image-2.5-flare', draftVideoModel: 'ark-doubao-seedance-2-5-260628', finalVideoModel: 'ark-doubao-seedance-2-5-260628', ...owned } as never)
const film1080 = films.create({ title: `对比-1080p-${Date.now()}`, aspectRatio: '16:9', resolution: '1080p', imageQuality: '2K', ...owned } as never)

/** 先用最原始的 applyOps（不补任何默认）铺一张底卡，给「改已有卡」那几条用 */
function baseCard(filmId: string, params: Record<string, unknown>, type = 'video'): string {
  const id = randomUUID()
  applyOps(filmId, [{ op: 'addNode', node: { id, type: type as never, name: '底卡', params } }])
  return id
}

/** writesVideoPrompt：这一条写了视频卡的提示词 —— 只有这种才查「不加背景音乐。」补没补对 */
interface Case { name: string; film: string; writesVideoPrompt?: boolean; ops: () => { ops: Op[]; target: () => string | null } }
const addCase = (name: string, film: string, type: string, params: Record<string, unknown>): Case => ({
  name, film, writesVideoPrompt: type === 'video' && Boolean(params.prompt), ops: () => {
    const before = new Set(nodes.list(film).map((n) => n.id))
    return {
      ops: [{ op: 'addNode', node: { type, name, params: { ...params } } }],
      target: () => nodes.list(film).find((n) => !before.has(n.id) && n.type === type)?.id ?? null,
    }
  },
})
const CASES: Case[] = [
  addCase('视频新卡，什么都不写（480p 片）', film480.id, 'video', { prompt: '雨夜，女孩撑伞走过街角', modeType: 'text2video' }),
  addCase('视频新卡，什么都不写（1080p 片，跟后台默认）', film1080.id, 'video', { prompt: '雨夜，女孩撑伞走过街角', modeType: 'text2video' }),
  addCase('视频新卡，enableSound=true、modeType=references（别名）', film1080.id, 'video',
    { prompt: '雨夜，女孩撑伞走过街角', modeType: 'references', enableSound: 'true', model: 'ark-doubao-seedance-2-5-260628' }),
  addCase('视频新卡，成片档、不写清晰度', film1080.id, 'video', { prompt: '雨夜，女孩撑伞走过街角', modeType: 'text2video', tier: 'final' }),
  addCase('图片新卡，3:4、指定 sunburst', film1080.id, 'image', { prompt: '雨夜街角，女孩撑伞', aspectRatio: '3:4', model: 'gpt-image-2.5-sunburst' }),
  {
    name: '改已有的成片档卡（库里没存清晰度）的模型', film: film1080.id, ops: () => {
      const id = baseCard(film1080.id, { prompt: '雨夜，女孩撑伞走过街角', modeType: 'text2video', tier: 'final' })
      return { ops: [{ op: 'updateNode', id, patch: { params: { model: 'ark-doubao-seedance-2-0-260128' } } }], target: () => id }
    },
  },
  {
    name: 'op 形状写歪：nodeId 当 id、params 写在顶层', film: film1080.id, writesVideoPrompt: true, ops: () => {
      const id = baseCard(film1080.id, { prompt: '雨夜', modeType: 'text2video' })
      return { ops: [{ op: 'updateNode', nodeId: id, params: { prompt: '雨夜，改过' } }], target: () => id }
    },
  },
]

// ---------------------------------------------------------------- 跑
const KEYS = ['model', 'tier', 'resolution', 'duration', 'aspectRatio', 'enableSound', 'modeType', 'promptMode', 'prompt']
const pick = (p: Record<string, unknown> = {}) => Object.fromEntries(KEYS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]))

async function wire(nodeId: string): Promise<string> {
  let line = ''
  try {
    await runNode(nodeId, { dryRun: true, userId: owner!.sub, onEvent: (e) => {
      if (e.type === 'note' && e.message.startsWith('[dry-run]')) line = e.message
    } })
  } catch (err) { return 'ERR ' + (err instanceof Error ? err.message : String(err)).slice(0, 120) }
  const json = line.match(/\{.*\}$/)?.[0]
  return json ?? (line ? line.replace(/^\[dry-run\] /, '') : '（没跑到下单那一步）')
}

const results: Record<string, Record<Path, { error: string | null; stored: Record<string, unknown> | null; wire: string | null }>> = {}
for (const c of CASES) {
  results[c.name] = {} as never
  for (const path of PATHS) {
    const { ops, target } = c.ops()
    const error = path === 'agent' ? await viaAgent(c.film, ops) : path === 'http' ? await viaHttp(c.film, ops) : viaCli(c.film, ops)
    if (error === 'n/a') { results[c.name][path] = { error: '不适用', stored: null, wire: null }; continue }
    const id = error ? null : target()
    const n = id ? nodes.get(id) : null
    results[c.name][path] = {
      error,
      stored: n ? pick(n.params) : null,
      wire: n && n.type === 'video' ? await wire(n.id) : null,
    }
  }
}

// 旧分镜接口：同一部 480p 片建一镜（无静帧 → 文生），和画布卡那一路的出站参数对一遍
let legacy = ''
{
  const shotId = randomUUID()
  db.prepare(`INSERT INTO shots (id, filmId, shotNumber, durationSeconds, motionPrompt, createdAt, updatedAt) VALUES (?, ?, 1, 5, ?, ?, ?)`)
    .run(shotId, film480.id, '雨夜，女孩撑伞走过街角', Date.now(), Date.now())
  try {
    await generateMotion(shotId, 'draft', { dryRun: true, allowTextFallback: true, userId: owner.sub, onEvent: (e) => {
      if (e.type === 'note' && e.message.startsWith('[dry-run]')) legacy = e.message.match(/\{.*\}$/)?.[0] ?? e.message
    } })
  } catch (err) { legacy = 'ERR ' + (err instanceof Error ? err.message : String(err)) }
}

server.kill()

// ---------------------------------------------------------------- 报告
let diffs = 0
/*
 * 有意的差异（2026-10-08 用户拍板）：令牌那一路和本机 CLI 的视频卡，服务端在提示词末尾补「不加背景音乐。」，
 * 画布 Agent 那一路不补（编排要求她自己写）。比的时候先把这一句去掉，再单独查它补没补对。
 */
const BGM_TAIL = /。?不加背景音乐。$/
const unBgm = (x: unknown): unknown => JSON.parse(JSON.stringify(x ?? null).replace(/。?不加背景音乐。(?=\\?")/g, ''))
const same = (a: unknown, b: unknown) => JSON.stringify(unBgm(a)) === JSON.stringify(unBgm(b))
for (const [name, byPath] of Object.entries(results)) {
  const c = CASES.find((x) => x.name === name)!
  console.log(`\n■ ${name}`)
  for (const p of PATHS) {
    const r = byPath[p]
    console.log(`  ${p.padEnd(5)} ${r.error ? '✗ ' + r.error : JSON.stringify(r.stored)}`)
    if (r.wire) console.log(`        → ${r.wire}`)
  }
  const ran = PATHS.map((p) => byPath[p]).filter((r) => r.error !== '不适用')
  const okStored = ran.every((r) => same(r.error ? 'ERR' : r.stored, ran[0].error ? 'ERR' : ran[0].stored))
  const okWire = ran.every((r) => same(r.wire, ran[0].wire))
  if (!okStored || !okWire) { diffs++; console.log(`  ⚠ 不一致：${!okStored ? '落库' : ''}${!okStored && !okWire ? '、' : ''}${!okWire ? '出站' : ''}`) }
  // 视频卡写了提示词：令牌和 CLI 那两路末尾该有「不加背景音乐。」，画布 Agent 那一路不该被服务端补
  const vp = (r: (typeof ran)[number]) => (r.stored && typeof r.stored.prompt === 'string' && r.wire ? String(r.stored.prompt) : null)
  for (const p of PATHS) {
    const r = byPath[p], prompt = r.error || !c.writesVideoPrompt ? null : vp(r)
    if (prompt === null) continue
    const want = p !== 'agent'
    if (BGM_TAIL.test(prompt) !== want) { diffs++; console.log(`  ⚠ ${p} 的提示词${want ? '没补' : '被补了'}「不加背景音乐。」`) }
  }
}
const canvasWire = results[CASES[0].name].agent.wire
console.log(`\n■ 旧分镜接口（480p 片，一镜）\n        → ${legacy}`)
const strip = (s: string | null) => (s ?? '').replace(/"mode":"[^"]*",?/, '').replace(/"promptTail":"[^"]*"/, '')
if (strip(legacy) !== strip(canvasWire)) { diffs++; console.log('  ⚠ 和画布卡（第一条用例）出站参数不一致（不比 mode 和提示词，两条路的提示词本来就不同源）') }

if (arg('--save')) { writeFileSync(arg('--save')!, JSON.stringify(results, null, 2)); console.log(`\n已存 ${arg('--save')}`) }
if (arg('--against')) {
  const old = JSON.parse(readFileSync(arg('--against')!, 'utf8')) as typeof results
  console.log('\n■ 画布 Agent 那一路，和基线比')
  for (const name of Object.keys(results)) {
    const a = old[name]?.agent, b = results[name].agent
    const strip2 = (r: typeof b | undefined) => r && { ...r, wire: r.wire, stored: r.stored }
    console.log(`  ${same(strip2(a), strip2(b)) ? '=' : '≠'} ${name}`)
    if (!same(strip2(a), strip2(b))) console.log(`      基线 ${JSON.stringify(a)}\n      现在 ${JSON.stringify(b)}`)
  }
}
console.log(diffs ? `\n${diffs} 处不一致` : '\n三条路一致')
process.exit(diffs ? 1 : 0)
