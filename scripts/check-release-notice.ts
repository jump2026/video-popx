/**
 * Execute the actual version observer in an isolated DOM, with every request observed.
 *
 * 2026-09-15 `c3be71e` 把「立即更新 / 稍后提醒」那张提示卡整个删了，改成无缝自动刷新。
 * 这道闸原本 assert 那张卡存在（`assert.ok(el)`），于是从那天起**永远红**，
 * 而 `ship.ts` 把它当硬闸 —— 发布这条路被自己的闸堵了两天，
 * 09-17 那笔缓存修复（前缀作废率 89%→9.1%）差点因此发不出去。
 * 所以这一版测的是**新行为**，但安全属性一条没减：
 * 「问用户要不要刷」换成了「先把草稿和视口存下来、存成功才刷」，
 * 二者要守的是同一件事 —— **用户正在干的活不能因为我们发版而丢**。
 *
 * 判据全在「什么情况下绝对不许 reload」这一侧，因为误刷是不可逆的（草稿没了就是没了），
 * 而漏刷只是下一个 30 秒轮询再来一次。
 */
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { CANVAS_JS } from '../src/web/canvas.ts'

let response: any = { version: 'new-version', draining: false, refreshSafe: true }
const requests: any[] = []
/** 调用顺序，用来验「存在刷之前」—— 顺序反了等于没存 */
let calls: string[] = []
let saveAgent = true, saveCanvas = true
const listeners: Record<string, any> = {}
const timers: { fn: any; ms: number; kind: string }[] = []

const globals: any = {
  document: {
    hidden: false,
    querySelector: () => ({ content: 'initial-version' }),
    addEventListener(name: string, fn: any) { listeners[name] = fn },
  },
  fetch: async (url: string, init?: any) => {
    requests.push({ url, init })
    if (!response) throw Error('offline')
    if (response.httpError) return { ok: false, json: async () => ({}) }
    return { ok: true, json: async () => response }
  },
  AbortSignal,
  setInterval(fn: any, ms: number) { timers.push({ fn, ms, kind: 'interval' }) },
  setTimeout(fn: any, ms: number) { timers.push({ fn, ms, kind: 'timeout' }) },
  agtSaveRefresh: () => { calls.push('saveAgent'); return saveAgent },
  saveCanvasRefreshState: () => { calls.push('saveCanvas'); return saveCanvas },
  location: { reload() { calls.push('reload') } },
}
const code = CANVAS_JS.slice(CANVAS_JS.indexOf('const canvasReleaseVersion ='), CANVAS_JS.indexOf('// Only structured text/chip data'))
/**
 * 包进 IIFE 再跑：`runInNewContext` 对同一个 globals 复用同一个 context，
 * 直接重跑会撞 `const canvasReleaseVersion` 已声明。函数作用域让每一份自带词法环境，
 * 再把轮询显式挂出来给断言用。
 */
const boot = () => runInNewContext('(function(){' + code + '\nglobalThis.canvasReleasePoll = canvasReleasePoll })()', globals)
boot()

const reloads = () => calls.filter((c) => c === 'reload').length
/** 每条断言独立起算，省得前一条的调用记录混进来 */
async function poll() { calls = []; await globals.canvasReleasePoll() }

// ── 1. 轮询本身：只读、不写、带 no-store ──────────────────────────────────────
await poll()
assert.ok(requests.length > 0, 'The observer actually polls')
assert.ok(requests.every((r) => r.url === '/api/release'), 'Only /api/release is polled')
assert.ok(requests.every((r) => !r.init?.method), 'Version polling never writes')
assert.ok(requests.every((r) => r.init?.cache === 'no-store'), 'Version polling is never served from cache')
assert.ok(requests.every((r) => r.init?.signal), 'Every poll is bounded by a timeout')

// ── 2. 换了版本、后端说安全、两份状态都存下了 → 刷，且存在刷之前 ──────────────
assert.equal(reloads(), 1, 'A new release refreshes the client')
assert.deepEqual(calls, ['saveAgent', 'saveCanvas', 'reload'], 'Draft and viewport are saved BEFORE reloading')

// ── 3. 触发过就不再触发 —— 一次发布只刷一次 ───────────────────────────────────
await poll()
assert.equal(reloads(), 0, 'One release triggers at most one reload')
assert.equal(calls.length, 0, 'After triggering, polling stops entirely')

/** 3 那条把 canvasReleaseTriggered 永久置位了，后面每条都得拿干净的一份观察器 */
const fresh = boot

// ── 4. 同一个版本 → 不刷，也不该白跑保存 ──────────────────────────────────────
fresh(); response = { version: 'initial-version', draining: false, refreshSafe: true }
await poll()
assert.equal(reloads(), 0, 'The same release does not refresh')
assert.equal(calls.length, 0, 'An unchanged release does not even touch the draft')

// ── 5. 新进程还在排空 → 不刷（否则刷进一个正在关门的进程）────────────────────
fresh(); response = { version: 'new-version', draining: true, refreshSafe: true }
await poll()
assert.equal(reloads(), 0, 'Never reload into a draining process')

// ── 6. 后端没给出安全承诺 → 不刷（旧后端不能继承新后端的承诺）────────────────
fresh(); response = { version: 'new-version', draining: false, refreshSafe: false }
await poll()
assert.equal(reloads(), 0, 'Older backend cannot inherit the safety promise')

// ── 7. 网络失败 / 非 200 → 不刷，保留现场 ─────────────────────────────────────
fresh(); response = null
await poll()
assert.equal(reloads(), 0, 'Network failure preserves current state')
fresh(); response = { httpError: true }
await poll()
assert.equal(reloads(), 0, 'A non-200 answer is not a release signal')

// ── 8. 存不下就绝不刷 —— 这是新行为唯一的安全网 ───────────────────────────────
// agtSaveRefresh 为假涵盖了三种真实情况：未被服务端接收的 AI 任务正在跑、
// 输入框里有正在上传的附件、sessionStorage 写不进去（隐私模式 / 配额满）。
fresh(); response = { version: 'new-version', draining: false, refreshSafe: true }
saveAgent = false
await poll()
assert.equal(reloads(), 0, 'An unsaved draft or an in-flight AI task blocks the refresh')
assert.ok(!calls.includes('saveCanvas'), 'A failed draft save short-circuits before touching the canvas')

fresh(); saveAgent = true; saveCanvas = false
await poll()
assert.equal(reloads(), 0, 'A failed viewport save blocks the refresh')
saveCanvas = true

// ── 9. 页面在后台 → 一个请求都不发；回到前台补一次 ───────────────────────────
fresh(); globals.document.hidden = true
requests.length = 0          // 上面的断言已经把累积的那批查完了，这条要数「这一次发没发」
await poll()
assert.equal(requests.length, 0, 'A hidden tab costs the server nothing')
assert.equal(reloads(), 0, 'A hidden tab is never reloaded underneath the user')
globals.document.hidden = false
assert.ok(listeners.visibilitychange, 'Returning to the tab re-checks for a release')
// 那个 listener 自己不是 async，await 它只拿到 undefined —— 要多让一轮微任务才看得到结果
calls = []; listeners.visibilitychange(); await new Promise((r) => setImmediate(r))
assert.equal(reloads(), 1, 'Coming back to the foreground picks up the release')

// ── 10. 轮询是自己装起来的，不靠别人调 ────────────────────────────────────────
assert.ok(timers.some((t) => t.kind === 'interval' && t.ms >= 10000), 'Polling is self-installing and not chatty')
assert.ok(timers.some((t) => t.kind === 'timeout'), 'The first check does not wait a whole interval')

// ── 11. 与发布无关，但同属「刷新之后接得回来」这条线：恢复不靠 requestId ───────
assert.equal(CANVAS_JS.slice(CANVAS_JS.indexOf('function agtAttachRecovery()'), CANVAS_JS.indexOf('async function agtGo(')).includes('body.requestId'), false)

console.log('✓ 版本轮询只GET/no-store；排空·不安全·离线·存不下一律不刷；草稿与视口存成功才刷；一次发布只刷一次')
