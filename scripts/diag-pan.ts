/**
 * 量**手势过程中**的帧率和卡顿，而不是静止时的内存。
 *
 * 起因：2026-08-19 量出 `#stage{will-change:transform}` 把栅格化比例锁在 1.0、
 * 撑出 215 个合成层 264 MB（`diag-layers.ts`）。去掉它内存立刻回到 17 MB ——
 * 但 `will-change` 本来就是「提前准备好，别在手势里现搭」的意思，
 * **去掉之后手势会不会反而变卡，是这条修复能不能交的前提**。内存好看不算数。
 *
 *   node scripts/diag-pan.ts <url> --cookie pop_sid=<会话id> [--k 0.25] [--pre '<JS>']
 *
 * 三种手势各量一遍，都是**真的派发鼠标事件**（`Input.dispatchMouseEvent`），
 * 不是调 `zoomBy` —— 调函数绕开了命中测试、事件派发和合成，量的不是用户手上那件事：
 *
 * - **中键平移**：按下中键横着拖，正是用户报「素材卡消失」的那个手势
 * - **滚轮缩放**：连续滚，用户报「选中一张卡再滚轮，卡片会消失」
 * - **框选**：空地上左键拖出选框，用户报「无论什么缩放，必闪」
 *
 * 判据不看平均 FPS 看**最长帧间隔**：闪和「整块不画」都是单帧事故，
 * 平均值会把它抹平 —— 60 帧里有一帧卡了 300ms，平均还有 55 FPS，
 * 但用户看见的就是那一下。所以三个数一起打：FPS、最长帧、超 50ms 的帧数。
 *
 * 无头 Chromium 走 swiftshader 软件合成，绝对值偏低，**相对关系有效** ——
 * 改前改后必须同一条命令、同一实例、前后脚跑完，别跨运行比。
 *
 * 只读：不点生成、不发写请求。跑预演实例，别对着公网跑。
 */
import { spawn } from 'node:child_process'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    cookie: { type: 'string', multiple: true, default: [] },
    k: { type: 'string', default: '0.25' },
    w: { type: 'string', default: '1600' },
    h: { type: 'string', default: '900' },
    wait: { type: 'string', default: '5000' },
    pre: { type: 'string' },
    nogpu: { type: 'boolean', default: false },
    // 手势**正进行到一半**时截一张。丢图块是合成器线程的事故，
    // 主线程的 rAF 照样 60 帧，只有画面本身能作证。
    shots: { type: 'string' },
  },
})

const url = positionals[0] ?? 'http://127.0.0.1:8917/'
const width = Number(values.w), height = Number(values.h)
const PORT = Number(process.env.SHOOT_PORT) || 9351

const chrome = spawn('chromium', [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--no-sandbox',
  '--disable-dev-shm-usage', '--hide-scrollbars', `--window-size=${width},${height}`,
  '--force-device-scale-factor=1',
  ...(values.nogpu ? ['--disable-gpu'] : ['--use-gl=swiftshader', '--enable-unsafe-swiftshader']),
  'about:blank',
], { stdio: 'ignore' })

const killChrome = () => { try { chrome.kill('SIGKILL') } catch { /* 已经没了 */ } }
process.on('exit', killChrome)
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(sig, () => { killChrome(); process.exit(1) })
}

async function waitPort(): Promise<string> {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      return ((await r.json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl
    } catch { await new Promise((r) => setTimeout(r, 150)) }
  }
  throw new Error('Chromium 没起来')
}

const ws = new WebSocket(await waitPort())
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
const waiting = new Map<number, (v: any) => void>()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data))
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)!(m); waiting.delete(m.id) }
})
function send(method: string, params: unknown = {}, sessionId?: string): Promise<any> {
  const id = ++seq
  ws.send(JSON.stringify({ id, method, params, sessionId }))
  return new Promise((res, rej) => {
    waiting.set(id, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)))
    setTimeout(() => rej(new Error(`${method} 超时`)), 30000)
  })
}
const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
const S = (m: string, p: unknown = {}) => send(m, p, sessionId)

await S('Page.enable'); await S('Runtime.enable')
for (const c of values.cookie) {
  const i = c.indexOf('=')
  await S('Network.setCookie', { name: c.slice(0, i), value: c.slice(i + 1), domain: new URL(url).hostname, path: '/' })
}
await S('Page.navigate', { url })
await new Promise((r) => setTimeout(r, Number(values.wait)))

const evalJs = async (expr: string) => {
  const r = await S('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? '页面里报错了')
  return r.result.value
}

await evalJs(`(() => {
  const cur = new DOMMatrix(getComputedStyle(document.querySelector('#stage')).transform).a
  window.zoomBy(${Number(values.k)} / cur)
})()`)
if (values.pre) console.log(`对照：${values.pre}\n  → ${JSON.stringify(await evalJs(values.pre))}`)
await new Promise((r) => setTimeout(r, 1000))

/** 帧计时器挂上去，之后所有手势都摊在同一把尺子上量 */
const FRAME_HOOK = `(() => {
  window.__ft = []
  let last = performance.now()
  const tick = (t) => { window.__ft.push(t - last); last = t; requestAnimationFrame(tick) }
  requestAnimationFrame(tick)
  // #wires 被推倒重建了多少次。drawWires 是 innerHTML 整个重写，
  // 每重写一次这一层的栅格就作废一次 —— 「闪」有多少发，看的就是这个数。
  // 从外面数 DOM 变动，不用碰页面里的函数，改前改后同一把尺子。
  window.__wm = 0
  new MutationObserver((rs) => { for (const r of rs) if (r.type === 'childList') window.__wm++ })
    .observe(document.querySelector('#wires'), { childList: true })
  return 'ok'
})()`
await evalJs(FRAME_HOOK)

const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
  S('Input.dispatchMouseEvent', { type, x, y, ...extra })

/**
 * 手势中途截一张，同时数「画面里有多少像素不是背景色」。
 * 卡片整块没画出来，这个数会掉一大截 —— 比肉眼看截图可复现。
 * 背景取左上角那一点：画布底色是纯的，卡片和线都不是它。
 */
const midShots: string[] = []
async function shotNow(tag: string) {
  if (!values.shots) return
  const { data } = await S('Page.captureScreenshot', { format: 'png' })
  const path = `${values.shots}/${tag}.png`
  await (await import('node:fs/promises')).writeFile(path, Buffer.from(data, 'base64'))
  midShots.push(path)
}

/** 数一段时间里的帧：平均 FPS、最长一帧、超 50ms 的帧数 */
async function measure(label: string, sent: () => number, run: () => Promise<void>) {
  await evalJs(`window.__ft.length = 0; window.__wm = 0`)
  const t0 = Date.now()
  await run()
  const ms = Date.now() - t0
  const r = await evalJs(`(() => {
    const f = window.__ft.slice(1)
    if (!f.length) return JSON.stringify({帧数: 0})
    const sorted = [...f].sort((a, b) => a - b)
    return JSON.stringify({
      帧数: f.length,
      FPS: +(1000 / (f.reduce((a, b) => a + b, 0) / f.length)).toFixed(1),
      最长帧ms: +Math.max(...f).toFixed(1),
      超50ms的帧: f.filter((x) => x > 50).length,
      连线重建: window.__wm,
    })
  })()`)
  console.log(`  ${label.padEnd(11)} ${String(ms).padStart(4)}ms  派发${String(sent()).padStart(4)}发  ${r}`)
}

const cx = width / 2, cy = height / 2

console.log(`\n手势帧率 —— k=${values.k}  ${values.nogpu ? '软件合成' : 'swiftshader'}`)
console.log(values.pre ? '（跑的是对照组）\n' : '（跑的是现状）\n')

// ① 中键平移：按下中键横着来回拖。button 用 middle，走的正是 canvas.ts 里
//    「panning() || e.button === 1」那条分支，和用户手上的抓手是同一条路。
let sentPan = 0
await measure('中键平移', () => sentPan, async () => {
  await mouse('mousePressed', cx, cy, { button: 'middle', buttons: 4, clickCount: 1 })
  for (let f = 0; f < 40; f++) {
    // 一帧之内塞 8 发 —— 高回报率鼠标（500–1000 Hz）就是这个样子。
    // 原来每发之间 sleep 16ms 等于一帧一发，那正好把合帧的效果抹平了，量不出东西。
    // **不能逐发 await**：每发 CDP 是一个来回（实测约 18ms），逐发等于把速率压到 53Hz、
    // 一帧一发，正好把合帧的效果抹平 —— 第一版就是这么量的，得出「合帧没生效」的假结论。
    // 一次性发出去再一起等，浏览器端才会在同一帧里收到好几发。
    const ps = []
    for (let j = 0; j < 8; j++) {
      const i = f + j / 8
      const dx = Math.round(Math.sin(i / 6) * 260)
      ps.push(mouse('mouseMoved', cx + dx, cy + Math.round(Math.cos(i / 9) * 60), { button: 'middle', buttons: 4 }))
      sentPan++
    }
    await Promise.all(ps)
    await new Promise((r) => setTimeout(r, 16))
    if (f === 20 || f === 30) await shotNow(`pan-${f}${values.pre ? '-B' : '-A'}`)
  }
  await mouse('mouseReleased', cx, cy, { button: 'middle', buttons: 0, clickCount: 1 })
})

// ② 选中一张卡再滚轮缩放 —— 用户报的第三条。选中态会改这张卡的画法，
//    如果层树跟着重建，滚轮这一路就会看见它消失。
let sentWheel = 0
await measure('选中+滚轮', () => sentWheel, async () => {
  const p = await evalJs(`(() => {
    const n = document.querySelector('#nodes > *')
    if (!n) return null
    const r = n.getBoundingClientRect()
    return JSON.stringify({x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2)})
  })()`)
  if (p) {
    const { x, y } = JSON.parse(p)
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 })
    await mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 })
  }
  for (let i = 0; i < 40; i++) {
    await S('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x: cx, y: cy, deltaX: 0, deltaY: i % 20 < 10 ? -120 : 120,
    })
    sentWheel++
    await new Promise((r) => setTimeout(r, 16))
  }
})

// ③ 框选：空地上左键拖出选框。找一块没有卡片的地方起手，否则拖的是卡片。
let sentMq = 0
await measure('框选', () => sentMq, async () => {
  const p = await evalJs(`(() => {
    const w = document.querySelector('#canvasWrap').getBoundingClientRect()
    for (let y = w.top + 60; y < w.bottom - 60; y += 40) {
      for (let x = w.left + 60; x < w.right - 60; x += 40) {
        const el = document.elementFromPoint(x, y)
        if (el && !el.closest('#nodes > *') && !el.closest('[data-edge]') && el.closest('#canvasWrap'))
          return JSON.stringify({x: Math.round(x), y: Math.round(y)})
      }
    }
    return null
  })()`)
  if (!p) { console.log('    （找不到空地，跳过框选）'); return }
  const { x, y } = JSON.parse(p)
  await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 })
  for (let f = 1; f <= 40; f++) {
    const ps = []                          // 同样一帧 8 发，同样不逐发 await
    for (let j = 0; j < 8; j++) {
      const i = f + j / 8
      ps.push(mouse('mouseMoved', x + Math.round(i * 12), y + Math.round(i * 8), { button: 'left', buttons: 1 }))
      sentMq++
    }
    await Promise.all(ps)
    await new Promise((r) => setTimeout(r, 16))
  }
  await mouse('mouseReleased', x + 480, y + 320, { button: 'left', buttons: 0, clickCount: 1 })
})

console.log('')
killChrome()
process.exit(0)
