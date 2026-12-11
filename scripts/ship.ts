#!/usr/bin/env node
/*
 * 上线 = 重启容器（容器直接读这个工作区，没有构建产物那一层）。这个脚本做四件事，
 * 自己那部分加起来几秒；平台换容器约 30 秒，那一段代码里改不动：
 *
 *   ① 两道本地闸并行（check-tpl / check-css，约 1 秒）。只留这两道，因为只有它们拦的是
 *      「整页打不开」这一类，而 tsc 拦不住（String.raw 模板串里的语法错）。
 *   ② 问公网 /api/release 现在跑的是哪个版本：和本地一样就不重启（没什么可发）。
 *   ③ POST /deployment/restart，只发一次。
 *   ④ 每秒问一次 /api/release，直到它报出本地这个版本号 —— 这是「换了进程」的唯一判据，
 *      不用 cookie、不用指纹、不用拉日志（--no-wait 可以跳过）。
 *
 * 2026-09-22 用户拍板改成这样：「历史没用的闸全拿掉，重启要非常快，不能等用户任务，秒完成」。
 * 上一版跑 24 道闸（含真打 LLM 的）、查会话表判有没有人在聊、持 /api/admin/release 闸门
 * 最多等 20 分钟让在途工作收口、再用三个判官轮询证明换了进程。那些闸每道背后都是一次真事故，
 * 但它们不看这次改了什么，而等待等的是别人的任务 —— 全拿掉。脚本还在 scripts/check-*.ts 里，
 * 谁改了对应模块自己跑（CLAUDE.md「每一轮收尾」那节）。服务端 /api/admin/release 那套闸门
 * 代码还在，只是这儿不再持它。
 *
 * 唯一留的一点等待：产物表里「下了单、jobId 还没回来」的那几百毫秒窗口，撞上就是钱打水漂
 * 且事后无从对账。这儿最多等 3 秒、只等一次、到点照样按 —— 它等的不是用户的任务，是一次写入。
 *
 * 用法：
 *   node --env-file-if-exists=.env scripts/ship.ts             # 闸 → 重启 → 等新版本应答
 *   node --env-file-if-exists=.env scripts/ship.ts --check     # 只跑闸，不重启
 *   node --env-file-if-exists=.env scripts/ship.ts --no-wait   # 发完重启就退，不等它起来
 *   node --env-file-if-exists=.env scripts/ship.ts --force     # 公网已是本地版本也照样重启
 *
 * 它不替你做的事：git commit。
 * 重启请求只发一次；回执不明也不重试 —— 重复 restart 会把日志排出十段启动行。
 */
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { createHash, createHmac } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { config } from '../src/config.ts'
import { RELEASE_VERSION } from '../src/release.ts'

const args = process.argv.slice(2)
const checkOnly = args.includes('--check')
const noWait = args.includes('--no-wait')
// --yes 是旧写法，以前的意思是「跳过会话闸」；现在没有那道闸了，当 --force 用
const force = args.includes('--force') || args.includes('--yes')
// 不走热交接、直接整容器重启（会打断正在跑的助手）。supervisor 本身改了、或者热交接出了毛病时才用
const restartContainer = args.includes('--restart-container')
const PROD = 'https://video.host.popx.com'
// 只给本机演练 supervisor 用（SHIP_BASE=http://127.0.0.1:<端口>）。指着演练地址时绝不退回整容器重启 —— 那会去重启线上
const base = process.env.SHIP_BASE || PROD

const t0 = Date.now()
const ms = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`
// 类型标在变量上，tsc 才把它当断言函数（`if (!B) die(…)` 之后能把 B 收窄）
const die: (msg: string) => never = (msg) => {
  console.error(`\n✗ ${msg}`)
  process.exit(1)
}
const nap = (n: number) => new Promise((r) => setTimeout(r, n))

// ── ① 两道本地闸，并行 ────────────────────────────────────────────────────────
// DATA_DIR 指到临时目录：万一哪道闸顺着 import 链打开了库，也别碰 data/ 里活的那份
const checkDataDir = mkdtempSync(resolve(tmpdir(), 'popxtv-ship-check-'))
function run(cmd: string, argv: string[]): Promise<{ ok: boolean; out: string; took: number }> {
  const at = Date.now()
  return new Promise((done) => {
    const p = spawn(cmd, argv, { cwd: process.cwd(), env: { ...process.env, DATA_DIR: checkDataDir } })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    p.on('close', (code) => done({ ok: code === 0, out, took: Date.now() - at }))
  })
}
const GATES: [string, string, string[]][] = [
  ['check-tpl', 'node', ['scripts/check-tpl.ts']],
  ['check-css', 'node', ['scripts/check-css.ts']],
]
const results = await Promise.all(GATES.map(async ([name, c, a]) => [name, await run(c, a)] as const))
rmSync(checkDataDir, { recursive: true, force: true })
let bad = false
for (const [name, r] of results) {
  console.log(`${r.ok ? '✓' : '✗'} ${name.padEnd(12)} ${String(r.took).padStart(5)}ms`)
  if (!r.ok) {
    bad = true
    console.error(r.out.trimEnd())
  }
}
if (bad) die('闸没过，别上线')

// ── ② 公网现在是哪个版本 ─────────────────────────────────────────────────────
/** '' = 问不到（断着、或边缘在回 5xx） */
/** 用户的入口是 CDN（2026-10-26）：源站报了新版本之后再问一句 CDN 那边，只打印、不拦（CDN 抖一下不该让发布算失败） */
async function cdnCheck() {
  try {
    const r = await fetch('https://video.cdn.popx.com/api/release', { cache: 'no-store', signal: AbortSignal.timeout(6000) })
    const v = r.ok ? ((await r.json().catch(() => null)) as { version?: string } | null)?.version : ''
    console.log(v === RELEASE_VERSION ? `✓ CDN 入口      video.cdn.popx.com 也报 ${v}` : `! CDN 入口      video.cdn.popx.com 报 ${v || r.status}，和源站不一样 —— 看一眼 CDN 缓存规则`)
  } catch (err) { console.log(`! CDN 入口      video.cdn.popx.com 没问通：${(err as Error).message.slice(0, 80)}`) }
}

async function liveVersion(): Promise<string> {
  try {
    const r = await fetch(`${base}/api/release`, { cache: 'no-store', signal: AbortSignal.timeout(4000) })
    if (!r.ok) return ''
    const j = (await r.json().catch(() => null)) as { version?: string } | null
    return j?.version || ''
  } catch {
    return ''
  }
}
const before = await liveVersion()
console.log(`· 公网版本     ${before || '（问不到，可能正断着）'}`)
console.log(`· 本地版本     ${RELEASE_VERSION}`)
if (checkOnly) {
  console.log(`\n只跑闸，没重启。用时 ${ms()}`)
  process.exit(0)
}
if (before === RELEASE_VERSION && !force) {
  console.log('✓ 公网已经是本地这个版本，没什么可发（要硬重启加 --force）')
  process.exit(0)
}

// ── 在途写入窗口：最多等 3 秒、只等一次 ───────────────────────────────────────
const dbPath = resolve(process.env.DATA_DIR ?? './data', 'popxtv.db')
function noJob(): number {
  if (!existsSync(dbPath)) return 0
  const d = new DatabaseSync(dbPath, { readOnly: true })
  const row = d.prepare(
    "SELECT COUNT(*) AS n FROM artifacts WHERE status IN ('pending','running') AND jobId IS NULL",
  ).get() as { n: number }
  d.close()
  return row.n
}
let pending = noJob()
if (pending) {
  console.log(`· ${pending} 个产物刚下单、单号还没回来，等 3 秒让它落地`)
  await nap(3000)
  pending = noJob()
  if (pending) console.log(`! 仍有 ${pending} 个没单号，照拍板不再等 —— 这几单若丢了，得从上游对账`)
}

// ── ③ 换版本 ──────────────────────────────────────────────────────────────────
const B = config.deploy.baseUrl
const R = config.deploy.region
const id = config.deploy.clientId
const sec = config.deploy.clientSecret
if (!B || !R || !id || !sec) die('缺部署凭据，脚本要 --env-file-if-exists=.env 跑')

/*
 * 先走热交接（src/supervisor.ts，2026-10-09 用户：「服务器更新不影响用户 agent 工作」）：
 * 容器里的 supervisor 把新版本起在旁边，新请求归新版本，老版本把手上的助手会话跑完再走 —— 谁都不断。
 * 三种情况退回整容器重启：线上还没有 supervisor（第一次上它）、supervisor 这个文件自己改了（热交接换不掉它）、--restart-container。
 * 签名 = HMAC(部署密钥, 时间戳)，五分钟内有效；supervisor 那边验不过一律回 404。
 */
const localSupervisor = createHash('sha256').update(readFileSync(resolve('src/supervisor.ts'))).digest('hex').slice(0, 16)
function sign(): Record<string, string> {
  const ts = String(Date.now())
  return { 'x-reload-ts': ts, 'x-reload-sig': createHmac('sha256', sec).update(ts).digest('hex') }
}
async function hotSwap(): Promise<'ok' | 'none' | 'stale'> {
  let st: Response
  try { st = await fetch(`${base}/__supervisor/status`, { headers: sign(), cache: 'no-store', signal: AbortSignal.timeout(8000) }) } catch { return 'none' }
  if (st.status !== 200) return 'none'
  const s = (await st.json().catch(() => null)) as { supervisor?: string } | null
  if (s?.supervisor !== localSupervisor) return 'stale'
  let r: Response
  try {
    r = await fetch(`${base}/__supervisor/reload`, { method: 'POST', headers: sign(), signal: AbortSignal.timeout(200_000) })
  } catch {
    die('热交接回执不明；先 GET /__supervisor/status 看现在谁在当班，别自动再发一次')
  }
  const b = (await r.json().catch(() => null)) as { error?: string; version?: string; draining?: { port: number; sessions: number }[] } | null
  // 新版本没起来：老版本原样当班。这时候别退回整容器重启 —— 那会把起不来的代码硬拉起来，整站一起挂
  if (r.status !== 200) die(`热交接失败：HTTP ${r.status} ${b?.error ?? ''}（老版本照常在跑，看容器日志）`)
  /* 回执里的「手上几条」不能直接报：supervisor 发出 drain 之后不等老版本应答就回执了，那一刻集合还是空的，
     于是这儿永远印「0 条」（2026-10-16 演练：库里那条明明在跑，supervisor 自己的日志一秒后写着「手上 1 条」）。
     差一秒再问一次 status 才是真数；问不到就照实说不知道，别印一个看着很放心的 0 */
  await nap(1500)
  const later = await fetch(`${base}/__supervisor/status`, { headers: sign(), cache: 'no-store', signal: AbortSignal.timeout(8000) })
    .then((x) => x.json() as Promise<{ draining?: { sessions: number }[] }>).catch(() => null)
  const busy = later ? (later.draining ?? []).reduce((n, d) => n + d.sessions, 0) : null
  console.log(`✓ 已热交接      新请求归 ${b?.version}；老版本手上 ${busy ?? '?'} 条会话跑完再退  (${ms()})`)
  return 'ok'
}
const swapped = restartContainer ? 'none' : await hotSwap()
if (base !== PROD && swapped !== 'ok') die(`演练地址上热交接没成（${swapped}），这里不做整容器重启`)
if (swapped === 'stale') console.log('! supervisor 本身改了，热交接换不掉它 —— 这次只能整容器重启，正在跑的助手会被打断（重启后自动续跑）')
if (swapped === 'none' && !restartContainer) console.log('· 线上还没有 supervisor（或问不到），退回整容器重启')
if (swapped === 'ok') {
  // 热交接回执里已经是新版本应答的，再问一遍公网确认
  const v = await liveVersion()
  if (v === RELEASE_VERSION) { console.log(`✓ 上线完成      公网已报 ${v}，用时 ${ms()}`); await cdnCheck(); process.exit(0) }
  die(`热交接回执说好了，公网却报 ${v || '断'} —— 先 GET /__supervisor/status 看看`)
}

// 整容器重启。成功的回包是 {"status":"running"}，没有 success 字段
const auth = `Basic ${Buffer.from(`${id}:${sec}`).toString('base64')}`
let res: Response
try {
  res = await fetch(`${B}/deployment/restart`, {
    method: 'POST',
    headers: { authorization: auth, 'content-type': 'application/json' },
    body: JSON.stringify({ region: R }),
    signal: AbortSignal.timeout(30000),
  })
} catch {
  die('重启请求结果不明；先用 scripts/deploy-status.sh 查平台状态，别自动再发一次')
}
const body = (await res.json().catch(() => null)) as { status?: string } | null
if (res.status !== 200 || body?.status !== 'running') {
  die(`平台没接受重启：HTTP ${res.status} ${body ? JSON.stringify(body) : ''}`)
}
console.log(`✓ 已发重启     HTTP 200 status=running  (${ms()})`)
if (noWait) {
  console.log('· --no-wait：不等它起来。平台换容器约 30 秒，之后公网就是新版本')
  process.exit(0)
}

// ── ④ 等新进程报出本地这个版本号 ────────────────────────────────────────────
/*
 * 为什么只认这一条：版本号是 src/release.ts 对整棵源码树算的 sha256，
 * 新进程报出本地这个号 == 它跑的就是本机这份代码，前端后端都成立、不需要 cookie。
 * --force 时前后版本相同，就得先看见它断一次再回来，否则「没重启」和「重启完了」分不开。
 */
let sawDown = false
const deadline = Date.now() + 150_000
while (Date.now() < deadline) {
  const v = await liveVersion()
  if (!v && !sawDown) {
    sawDown = true
    console.log(`· 容器断了      ${ms()}`)
  }
  if (v === RELEASE_VERSION && (sawDown || before !== RELEASE_VERSION)) {
    console.log(`✓ 上线完成      公网已报 ${v}，用时 ${ms()}`)
    process.exit(0)
  }
  await nap(1000)
}
die(`150 秒内公网没报出 ${RELEASE_VERSION}（最后见到的是 ${(await liveVersion()) || '断'}）—— 别自动重发 restart，先看 scripts/deploy-logs.sh`)
