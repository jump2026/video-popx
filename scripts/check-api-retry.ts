/*
 * 「页面没事显示正在重连」那条事故的回归。
 *
 * 2026-09-20：用户报「页面没事显示正在重连，害得我重启了一次服务器」。
 * 服务端从头到尾是好的 —— 线上 901 行日志里 502/503/504 一条都没有、
 * 没有崩溃记录、公网探测十次全 200（0.039–0.060 秒）。
 * 错在 page.ts 的 api()：那发 fetch **没有超时**，而「90 秒就放弃」那句判断
 * 只在 fetch **返回之后**才轮得到执行。于是一旦某一发挂死在 await fetch 上
 * （合盖、切 WiFi、连接被中间设备静默丢弃 —— 这几种 TCP 要几分钟才报错），
 * 循环就停在那一行，底下清提示的 finally 永远执行不到，
 * 「正在重连…」一直挂着，哪怕服务早就好好的。
 *
 * tsc 看不见（是运行时行为），四道闸也查不出来（语法和 schema 都没问题）。
 * 只有真拿一个挂死的 fetch 喂进去才暴露。
 *
 * **这里跑的是下面那份副本，不是 page.ts 里那份。** 前端代码住在 String.raw
 * 模板串里，import 不进来。所以分两步：
 *   1. §1 逐条查 page.ts 里那些关键行还在不在 —— 副本漂了就在这儿报
 *   2. §2 拿副本跑挂死 fetch 的行为测试
 * 改过 api() 的重试逻辑，就把副本同步过来，再跑一次这条。
 */
import { readFileSync } from 'node:fs'

// ---------------------------------------------------------------- §1 副本没漂
const src = readFileSync('src/web/page.ts', 'utf8')
const MUST: Array<[string, string]> = [
  ['每一发有自己的 AbortController', 'const ac = new AbortController()'],
  ['超时真的挂上去了', 'const to = setTimeout(() => ac.abort(),'],
  ['窗口剩多少就只给多少', 'started + RETRY_WINDOW - Date.now()'],
  ['调用方的 signal 转发进来', "o.signal.addEventListener('abort', relay, { once: true })"],
  ['signal 交给 fetch', "Object.assign({}, o, { signal: ac.signal })"],
  ['定时器收干净', 'clearTimeout(to)'],
  ['调用方自己掐的不当成服务挂了', "if (!r && o.signal && o.signal.aborted) throw new DOMException"],
  ['提示最后一定收掉', 'retrying.delete(tag); syncReconn()'],
]
const missing = MUST.filter(([, needle]) => !src.includes(needle))
if (missing.length) {
  for (const [what, needle] of missing) console.error('✗ page.ts 里找不到「' + what + '」：' + needle)
  console.error('  api() 改了形状。把下面那份副本同步过来，再改这张表。')
  process.exit(1)
}
console.log('✓ page.ts 的 api() 里 ' + MUST.length + ' 条关键行都在')

// ---------------------------------------------------------------- §2 行为
// 窗口和超时按比例缩小，逻辑和 page.ts 那份一字不差，只是跑得完
const RETRY_WINDOW = 3000, RETRY_TIP_AFTER = 200, RETRY_BACKOFF_MAX = 100
const TRY_TIMEOUT = 400, TRY_TIMEOUT_UPLOAD = 400

const retrying = new Set<object>()
let tipShown = false
const syncReconn = () => { if (retrying.size) tipShown = true }
const napMs = (ms: number) => new Promise((r) => setTimeout(r, ms))

// 事故现场：连上了，但永远不回。浏览器的 fetch 没有超时，所以它永远 pending。
let sent = 0
const hangingFetch = (): Promise<Response> => { sent++; return new Promise(() => {}) }

/** page.ts:2391 那个 api() 的重试循环，逐行抄过来（去掉只读闸和 JSON 解析那两段） */
async function apiCopy(path: string, opts?: RequestInit & { signal?: AbortSignal }) {
  const o: RequestInit & { signal?: AbortSignal } = Object.assign({}, opts)
  const tag = {}
  const started = Date.now()
  let wait = 700
  const uploading = Boolean(o.body) && typeof o.body !== 'string'
  try {
    for (;;) {
      let r: Response | null = null
      const ac = new AbortController()
      const left = Math.max(2000, started + RETRY_WINDOW - Date.now())
      const to = setTimeout(() => ac.abort(), uploading ? TRY_TIMEOUT_UPLOAD : Math.min(TRY_TIMEOUT, left))
      const relay = () => ac.abort()
      if (o.signal) {
        if (o.signal.aborted) ac.abort()
        else o.signal.addEventListener('abort', relay, { once: true })
      }
      try { r = await hangingFetch() } catch { r = null }
      finally {
        clearTimeout(to)
        if (o.signal) o.signal.removeEventListener('abort', relay)
      }
      if (!r && o.signal && o.signal.aborted) throw new DOMException('已取消', 'AbortError')
      const down = !r || r.status === 502 || r.status === 503 || r.status === 504
      if (down && Date.now() - started < RETRY_WINDOW) {
        if (Date.now() - started > RETRY_TIP_AFTER) { retrying.add(tag); syncReconn() }
        await napMs(wait)
        wait = Math.min(Math.round(wait * 1.6), RETRY_BACKOFF_MAX)
        continue
      }
      if (!r) throw new Error('连不上服务，稍后再试一次')
      return {}
    }
  } finally {
    retrying.delete(tag); syncReconn()
  }
}

const t0 = Date.now()
let err: Error | null = null
try { await apiCopy('/whatever') } catch (e) { err = e as Error }
const spent = Date.now() - t0

console.log('耗时 ' + spent + ' ms（重连窗口设的是 3000）')
console.log('发出去 ' + sent + ' 发、每发都挂死 —— 说明超时在推着循环往前走')
console.log('最后抛出：' + (err ? err.message : '（什么都没抛）'))
console.log('中途挂过「正在重连」：' + (tipShown ? '是' : '否'))
console.log('结束后 retrying 里还剩 ' + retrying.size + ' 个')

const bad: string[] = []
if (sent < 2) bad.push('只发了 ' + sent + ' 发 —— 循环没推动，超时没起作用')
if (!err) bad.push('窗口到期了却没抛错')
if (spent > 8000) bad.push('花了 ' + spent + ' ms，远超窗口 —— 还是卡住了')
if (!tipShown) bad.push('一次都没挂过提示 —— 这条测试没测到它该测的东西')
if (retrying.size !== 0) bad.push('retrying 里还剩 ' + retrying.size + ' 个 —— 「正在重连」收不掉，就是那条事故')
if (bad.length) {
  for (const b of bad) console.error('✗ ' + b)
  process.exit(1)
}
console.log('✓ 挂死的 fetch 也推得动循环、窗口到期抛错、提示收得干净')
