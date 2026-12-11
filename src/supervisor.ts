/**
 * 发布不打断正在干活的助手（2026-10-09 用户：「服务器更新有可能设计成不影响用户 agent 工作的形式？不然我们一重启就断」）。
 *
 * 容器跑的是这个（`npm start`），它在对外端口上当一层薄代理，真正的服务（`src/server.ts`）起在本机内网端口上。
 * 容器本来就直接读工作区，所以发布不必重启整个容器：
 *
 *   1. `scripts/ship.ts` 打 `POST /__supervisor/reload`（拿部署密钥签名）；
 *   2. 这边在另一个内网端口起新版本，带 `POPX_STANDBY=1`「待命」—— 能接请求，但开机恢复那一串先不跑；
 *   3. 新版本 `/api/release` 应答了，**新请求立刻全归它**，回执马上回给 ship.ts（发布还是秒完成）；
 *   4. 老版本收到 `drain`：不再接新活，把手上正在跑的助手会话跑完。那几条会话的请求（流、插话、停止）照旧路由回老版本；
 *   5. 老版本手上空了就让它退出；所有老版本都退了，叫新版本 `activate`，它才补跑开机恢复（续收生成任务、续跑会话、巡检……）。
 *      两边同时收同一批任务会收两遍，所以必须等老的走完。
 *
 * 老版本最多排空两小时，到点照旧 SIGTERM（它的会话留着 running，新版本 activate 时接着跑 —— 就是原来重启的那条路）。
 * 同时最多三个版本在跑：再来一次发布时最老的那个直接收尾。
 *
 * 这个文件自己改了，热交接换不掉它 —— ship.ts 比对它的指纹，对不上就退回整容器重启。所以这里越少改越好。
 * 本机调试照旧直接 `node src/server.ts`，没有这层。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Agent, createServer, request, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultHost, isLoopbackHost, runMode, standalonePassword } from './mode.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.PORT ?? 3000)
const HOST = process.env.HOST ?? defaultHost()
const BASE = Number(process.env.POPX_WORKER_PORT ?? PORT + 10000)
const SECRET = process.env.POPX_OPEN_DEPLOY_CLIENT_SECRET ?? ''
/** 自己的指纹：ship.ts 拿本机这个文件算一遍来比，对不上说明 supervisor 本身换了，只能整容器重启 */
const SELF = createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex').slice(0, 16)
const DRAIN_MAX_MS = 2 * 60 * 60 * 1000
const MAX_WORKERS = 3

const log = (...a: unknown[]) => console.log('[supervisor]', ...a)
const upstream = new Agent({ keepAlive: true, maxSockets: 256 })

interface Worker {
  port: number
  token: string
  proc: ChildProcess
  version: string
  /** 起来了、/api/release 应答了 */
  ready: Promise<boolean>
  /** 排空中：手上还在跑的会话，这几条的请求路由回它 */
  draining: null | { since: number; sessions: Set<string> }
  exited: boolean
  /** 排空中连着问不到几次了（忙的时候一发 5 秒超时不算它死了，连着 3 次才算） */
  misses: number
}

let active: Worker | null = null
const drainers: Worker[] = []
let reloading = false
let stopping = false

function get(w: Worker, path: string, method = 'GET'): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((ok) => {
    const r = request({ host: '127.0.0.1', port: w.port, path, method, agent: upstream, timeout: 5000,
      headers: { 'x-supervisor-token': w.token, 'content-length': 0 } }, (res) => {
      let s = ''
      res.on('data', (d) => { s += d })
      res.on('end', () => { try { ok({ status: res.statusCode ?? 0, body: JSON.parse(s) }) } catch { ok({ status: res.statusCode ?? 0, body: {} }) } })
    })
    r.on('error', () => ok({ status: 0, body: {} }))
    r.on('timeout', () => r.destroy())
    r.end()
  })
}

function spawnWorker(standby: boolean): Worker {
  const used = new Set([active, ...drainers].filter(Boolean).map((w) => w!.port))
  let port = BASE
  while (used.has(port)) port++
  const token = randomBytes(24).toString('hex')
  const proc = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
    cwd: ROOT,
    stdio: 'inherit',
    // 进程自己的 PORT / HOST 压过 .env 里那两行（--env-file 不覆盖已有的环境变量）
    // POPX_SUPERVISOR_PORT（10-11）：/mcp 的工具回调「插话 / 停止 / 确认」这几条会话路由时要经这里，pick() 才能把它送到还在跑那条会话的老进程
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', POPX_SUPERVISOR_TOKEN: token, POPX_STANDBY: standby ? '1' : '0', POPX_SUPERVISOR_PORT: String(PORT) },
  })
  const w: Worker = { port, token, proc, version: '', ready: Promise.resolve(false), draining: null, exited: false, misses: 0 }
  w.ready = (async () => {
    const until = Date.now() + 180_000
    while (Date.now() < until && !w.exited) {
      const r = await get(w, '/api/internal/runs')
      if (r.status === 200) { w.version = String(r.body.version ?? ''); return true }
      await new Promise((ok) => setTimeout(ok, 300))
    }
    return false
  })()
  proc.on('exit', (code, sig) => {
    w.exited = true
    log(`进程 :${port} 退出（${sig ?? code}）`)
    const i = drainers.indexOf(w)
    if (i >= 0) { drainers.splice(i, 1); void activateIfClear() }
    if (w === active && !stopping && !reloading) {
      // 当班的那个意外死了：马上补一个。还有老版本在排空就先待命，等它们走完再 activate
      log('当班进程意外退出，重起一个')
      active = spawnWorker(drainers.length > 0)
    }
  })
  log(`起进程 :${port}${standby ? '（待命）' : ''}`)
  return w
}

/** 老版本都走了，叫新版本补跑开机恢复 */
async function activateIfClear() {
  if (drainers.length || !active) return
  const r = await get(active, '/api/internal/activate', 'POST')
  if (r.status === 200) log(`:${active.port} 已接手开机恢复`)
}

function drain(w: Worker) {
  w.draining = { since: Date.now(), sessions: new Set() }
  drainers.push(w)
  void get(w, '/api/internal/drain', 'POST').then((r) => {
    for (const id of (r.body.sessions as string[] | undefined) ?? []) w.draining!.sessions.add(id)
    log(`:${w.port} 排空，手上 ${w.draining!.sessions.size} 条会话`)
  })
  // 再多就把最老的那个直接收尾
  while (drainers.length + 1 > MAX_WORKERS) {
    const old = drainers[0]!
    log(`同时在跑的版本太多，:${old.port} 直接收尾`)
    old.proc.kill('SIGTERM')
    drainers.shift()
  }
}

/** 每秒问一遍排空中的老版本：手上还剩哪几条；空了就让它走 */
setInterval(async () => {
  for (const w of [...drainers]) {
    if (w.exited) continue
    const r = await get(w, '/api/internal/runs')
    w.misses = r.status === 200 ? 0 : w.misses + 1
    if (r.status === 200) w.draining!.sessions = new Set((r.body.sessions as string[] | undefined) ?? [])
    const idle = r.status === 200 && w.draining!.sessions.size === 0 && Number(r.body.requests ?? 0) === 0
    const tooLong = Date.now() - w.draining!.since > DRAIN_MAX_MS
    if (idle || tooLong || w.misses >= 3) {
      log(`:${w.port} ${idle ? '手上空了' : tooLong ? '排空超过两小时' : '连着问不到'}，让它退出`)
      w.proc.kill('SIGTERM')
    }
  }
}, 1000).unref()

/** 这个请求归谁：排空中的老版本手上那几条会话归它，其余归当班的 */
function pick(url: string): Worker | null {
  const m = /^\/api\/agent\/sessions\/([^/?#]+)/.exec(url)
  if (m) for (const w of drainers) if (!w.exited && w.draining?.sessions.has(decodeURIComponent(m[1]!))) return w
  return active
}

function json(res: ServerResponse, body: unknown, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** ship.ts 的签名：HMAC-SHA256(部署密钥, 时间戳)，五分钟内有效 */
function signed(req: IncomingMessage): boolean {
  const ts = Number(req.headers['x-reload-ts'])
  const sig = String(req.headers['x-reload-sig'] ?? '')
  if (!SECRET || !ts || Math.abs(Date.now() - ts) > 300_000 || !/^[0-9a-f]{64}$/.test(sig)) return false
  const want = createHmac('sha256', SECRET).update(String(ts)).digest()
  return timingSafeEqual(want, Buffer.from(sig, 'hex'))
}

function state() {
  return {
    supervisor: SELF,
    active: active && { port: active.port, version: active.version },
    draining: drainers.map((w) => ({ port: w.port, version: w.version, sessions: [...(w.draining?.sessions ?? [])].length, since: w.draining?.since })),
  }
}

async function reload(res: ServerResponse) {
  if (reloading) return json(res, { error: '上一次发布还在起新版本' }, 409)
  reloading = true
  try {
    const prev = active
    const next = spawnWorker(true)
    if (!(await next.ready)) {
      // 新版本起不来：老的原样当班，什么都不动
      next.proc.kill('SIGTERM')
      return json(res, { error: '新版本没起来（看容器日志），老版本照常在跑', ...state() }, 500)
    }
    active = next
    log(`新请求切到 :${next.port}（${next.version}）`)
    if (prev && !prev.exited) drain(prev)
    else void activateIfClear()
    return json(res, { ok: true, version: next.version, ...state() })
  } finally { reloading = false }
}

const server = createServer(async (req, res) => {
  const url = req.url ?? '/'
  if (url.startsWith('/__supervisor/')) {
    if (!signed(req)) return json(res, { error: '不存在' }, 404)
    if (url === '/__supervisor/reload' && req.method === 'POST') return reload(res)
    if (url === '/__supervisor/status') return json(res, state())
    return json(res, { error: '不存在' }, 404)
  }
  // 给服务进程的内部口子，外面来的一律当不存在（服务进程那边还有口令那道）
  if (url.startsWith('/api/internal/')) return json(res, { error: '不存在' }, 404)
  if (url === '/health') return json(res, { ok: Boolean(active && !active.exited) })

  const w = pick(url)
  if (!w || !(await w.ready)) {
    res.setHeader('retry-after', '3')
    return json(res, { error: '服务正在启动，稍后再试' }, 503)
  }
  const headers = { ...req.headers }
  delete headers.connection
  delete headers['keep-alive']
  const fwd = req.headers['x-forwarded-for']
  headers['x-forwarded-for'] = (fwd ? fwd + ', ' : '') + (req.socket.remoteAddress ?? '')
  const up = request({ host: '127.0.0.1', port: w.port, method: req.method, path: url, headers, agent: upstream }, (r) => {
    const out = { ...r.headers }
    delete out.connection
    delete out['keep-alive']
    res.writeHead(r.statusCode ?? 502, out)
    r.pipe(res)
  })
  up.on('error', () => {
    if (!res.headersSent) json(res, { error: '服务正在切换版本，请稍后重试' }, 502)
    else res.destroy()
  })
  // 浏览器断了就别让上游那条连接空挂着（助手会话本身在服务进程里照跑，不靠这条连接）
  res.on('close', () => { if (!res.writableFinished) up.destroy() })
  req.pipe(up)
})
// 助手的流一跑几十分钟，别让代理自己掐
server.requestTimeout = 0
server.headersTimeout = 60_000
server.keepAliveTimeout = 65_000

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    if (stopping) process.exit(0)
    stopping = true
    log(`收到 ${sig}，让所有版本收尾`)
    const all = [active, ...drainers].filter((w): w is Worker => Boolean(w) && !w!.exited)
    for (const w of all) w.proc.kill('SIGTERM')
    server.close()
    const check = setInterval(() => { if (all.every((w) => w.exited)) process.exit(0) }, 100)
    setTimeout(() => { clearInterval(check); process.exit(0) }, 8000).unref()
  })
}

active = spawnWorker(false)
server.listen(PORT, HOST, () => {
  log(`对外 http://${HOST}:${PORT}，服务进程在 :${active!.port}，自己的指纹 ${SELF}`)
  // 阶段 O1：单机版有账号密码登录，不再警告对外监听
})
