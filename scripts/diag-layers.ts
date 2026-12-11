/**
 * 数画布到底建了多少个合成层，以及**每一层为什么被提上来**。
 *
 * 起因：2026-08-19 用户报「中键抓手在 20–30% 之间左右拖动，不闪了，但素材卡整块消失、
 * UI 截断不渲染」。上一轮治的是解码带宽（缩略图）和每帧 JS（合帧），那两条治好之后
 * 「闪」没了 —— 剩下的「整块不画」是**合成**这一层的事，跟解码无关。
 *
 * `diag-zoom.ts` 只按面积打前 6 个层，看到的是「谁最大」；这个脚本回答的是另一个问题：
 * **一共有多少个层、加起来吃多少显存、以及每一层是被什么理由提上来的**。
 * 层不是越少越好，但「每张卡、每条线各自一个层」一定是事故 ——
 * Chrome 的合成器内存有预算，超了它就丢图块，症状正是「整块不画」。
 *
 *   node scripts/diag-layers.ts <url> --cookie pop_sid=<会话id> [--k 0.25] [--top 12]
 *
 * `LayerTree.compositingReasonIds` 回的是短 id（如 `willChange`、`overlap`、
 * `assumedOverlap`），这里翻成人话再打。**`overlap` 系列是级联的信号**：
 * 一个元素成了层，压在它上面又跟它重叠的兄弟会被迫跟着成层，一路传染下去。
 *
 * 必须带 `--gpu`（swiftshader）：`--disable-gpu` 的软件合成路径下层树建得不一样，
 * 数出来的层数没有参考价值。脚本默认就开着。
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
    top: { type: 'string', default: '12' },
    w: { type: 'string', default: '1600' },
    h: { type: 'string', default: '900' },
    wait: { type: 'string', default: '5000' },
    nogpu: { type: 'boolean', default: false },
    // 量之前先在页面里跑一段 JS，用来做「拿掉某一类元素之后还剩多少层」的对照实验。
    // 定位 overlap 传染源全靠它：传染源是谁不能猜，得一样一样拿掉再数。
    pre: { type: 'string' },
  },
})

const url = positionals[0] ?? 'http://127.0.0.1:8917/'
const width = Number(values.w), height = Number(values.h)
const TOP = Number(values.top)
const PORT = Number(process.env.SHOOT_PORT) || 9347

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
    } catch {
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  throw new Error('Chromium 没起来')
}

const ws = new WebSocket(await waitPort())
await new Promise((r) => ws.addEventListener('open', r, { once: true }))

let seq = 0
const waiting = new Map<number, (v: any) => void>()
let layers: any[] = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data))
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)!(m); waiting.delete(m.id) } else if (m.method === 'LayerTree.layerTreeDidChange') {
    layers = m.params.layers ?? []
  }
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

await S('Page.enable'); await S('Runtime.enable'); await S('DOM.enable')
for (const c of values.cookie) {
  const i = c.indexOf('=')
  await S('Network.setCookie', {
    name: c.slice(0, i), value: c.slice(i + 1), domain: new URL(url).hostname, path: '/',
  })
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

if (values.pre) {
  const n = await evalJs(values.pre)
  console.log(`\n对照实验先跑了：${values.pre}\n  返回 ${JSON.stringify(n)}`)
  await new Promise((r) => setTimeout(r, 1200))
}

await S('LayerTree.enable')
await new Promise((r) => setTimeout(r, 1500))

/**
 * 收到空层树不等于「一个层都没有」——`layerTreeDidChange` 的 `layers` 是**可选**字段，
 * 缺席的含义是「这一发不带层树」。改完 DOM 之后正好撞上一发空包，看着就像层全没了。
 * 所以关掉再开一次强制重推，并且**空了就多试几轮**；真的重推之后还是空，才敢说是 0。
 */
for (let i = 0; i < 3 && layers.length === 0; i++) {
  await S('LayerTree.disable')
  await new Promise((r) => setTimeout(r, 200))
  await S('LayerTree.enable')
  await evalJs(`window.camFlush ? window.camFlush() : window.zoomBy(1.0001)`)
  await new Promise((r) => setTimeout(r, 1200))
}

/** 提层原因翻成人话。overlap 那一族是级联的信号，单独标出来 */
const WHY: Record<string, string> = {
  root: '根层',
  willChangeTransform: 'will-change:transform',
  willChangeOpacity: 'will-change:opacity',
  willChangeOther: 'will-change:其他属性',
  activeTransformAnimation: 'transform 动画在跑',
  activeOpacityAnimation: 'opacity 动画在跑',
  activeFilterAnimation: 'filter 动画在跑',
  activeBackdropFilterAnimation: 'backdrop-filter 动画在跑',
  transform3D: '3D transform',
  backfaceVisibilityHidden: 'backface-visibility:hidden',
  video: '视频',
  canvas: 'canvas',
  iFrame: 'iframe',
  backdropFilter: 'backdrop-filter',
  overlap: '★被重叠传染',
  assumedOverlap: '★被重叠传染（推定）',
  negativeZIndexChildren: '负 z-index 子元素',
  squashingDisallowed: '不能合并',
  fixedPosition: 'position:fixed',
  stickyPosition: 'position:sticky',
  scroll: '可滚动',
  overflowScrolling: '滚动容器',
}
const why = (ids: string[]) => ids.map((i) => WHY[i] ?? i).join(' + ') || '(没给原因)'

const attrOf = (attrs: string[] | undefined, name: string) => {
  if (!attrs) return ''
  for (let i = 0; i < attrs.length; i += 2) if (attrs[i] === name) return attrs[i + 1]
  return ''
}
async function nameOf(backendNodeId?: number) {
  if (!backendNodeId) return '(匿名层 / 合并层)'
  try {
    const { node: n } = await S('DOM.describeNode', { backendNodeId })
    const id = attrOf(n.attributes, 'id'), cls = attrOf(n.attributes, 'class')
    return n.nodeName.toLowerCase() + (id ? '#' + id : '') + (cls ? '.' + cls.split(' ').join('.') : '')
  } catch { return '(节点已消失)' }
}

const scale = await evalJs(`new DOMMatrix(getComputedStyle(document.querySelector('#stage')).transform).a`)
const dom = await evalJs(`JSON.stringify({
  节点卡: document.querySelectorAll('#nodes > *').length,
  连线path: document.querySelectorAll('#wires path').length,
  DOM总数: document.querySelectorAll('*').length,
})`)

console.log(`\n合成层普查 —— ${url}`)
console.log(`缩放 k = ${(+scale).toFixed(3)}   视口 ${width}×${height}   ${values.nogpu ? '软件合成' : 'swiftshader'}`)
console.log('画布规模：', dom)

let totalPx = 0
const byWhy = new Map<string, { n: number; mb: number }>()
const rows: { name: string; w: number; h: number; mb: number; why: string }[] = []

for (const l of layers) {
  const px = l.width * l.height
  totalPx += px
  let reasons: string[] = []
  try {
    const r = await S('LayerTree.compositingReasons', { layerId: l.layerId })
    reasons = r.compositingReasonIds ?? []
  } catch { /* 层可能已经没了 */ }
  const w = why(reasons)
  const cur = byWhy.get(w) ?? { n: 0, mb: 0 }
  cur.n++; cur.mb += px * 4 / 1048576
  byWhy.set(w, cur)
  rows.push({ name: await nameOf(l.backendNodeId), w: l.width, h: l.height, mb: px * 4 / 1048576, why: w })
}

console.log(`\n层总数 ${layers.length} 个，合计 ${(totalPx / 1e6).toFixed(1)}M px ≈ ${(totalPx * 4 / 1048576).toFixed(0)} MB 显存\n`)

console.log('按提层原因归类：')
for (const [w, v] of [...byWhy].sort((a, b) => b[1].mb - a[1].mb)) {
  console.log(`  ${String(v.n).padStart(4)} 层  ${v.mb.toFixed(0).padStart(5)} MB   ${w}`)
}

console.log(`\n最大的 ${TOP} 层：`)
for (const r of rows.sort((a, b) => b.mb - a.mb).slice(0, TOP)) {
  console.log(`  ${r.mb.toFixed(0).padStart(4)} MB  ${String(Math.round(r.w)).padStart(5)}×${String(Math.round(r.h)).padEnd(6)}  ${r.name.slice(0, 46).padEnd(46)} ${r.why}`)
}
console.log('')
killChrome()
process.exit(0)
