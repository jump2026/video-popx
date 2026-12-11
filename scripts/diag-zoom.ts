/**
 * 量画布在低缩放下到底发生了什么 —— 合成层尺寸、图片解码规模、每帧 JS 开销。
 *
 * 起因：2026-08-19 用户报「缩到 50% 以下卡片/线条/UI 开始闪，继续缩还会渲染截断」。
 * 前两样（闪、截断）都是**渲染层**的事，`tsc` 看不见、截图也未必拍得到（闪是过程不是状态），
 * 只有把浏览器自己的合成层树掏出来看才有凭据。
 *
 *   node scripts/diag-zoom.ts <url> --cookie pop_sid=<会话id> [--k 0.48,0.24,0.12]
 *
 * 三件事各自的判据：
 *
 * 1. **合成层**（CDP 的 LayerTree 域）。`#stage` 带常驻 `will-change:transform`，
 *    自己是一个合成层；它的层有多大，是「渲染截断」这条唯一能直接看的证据 ——
 *    浏览器的层有尺寸上限，超了就只画一部分。这里把每一层的 width/height 都打出来，
 *    并按面积排序，谁在膨胀一眼就看得见。
 * 2. **图片**。每张 img 的 naturalWidth 对显示宽度的比值。缩得越小这个比值越大，
 *    而位图内存是按 natural 算的，跟显示尺寸无关 —— 这是解码/重采样成本的来源。
 * 3. **每帧 JS**。一发完整的相机更新（applyCam + syncOverlays + drawMap）多少毫秒。
 *    60fps 的预算是 16.7ms，这一发吃掉多少要有数。
 *
 *    量的是 `window.camFlush()` 而不是 `zoomBy` —— 2026-08-19 起连续手势都合帧了
 *    （`canvas.ts` 的 `scheduleCam`），`zoomBy` 的同步耗时必然接近 0，那已经不是
 *    「这一发多贵」而是「活儿挪走了」。camFlush 就是为了留住这把尺子才有的，
 *    合帧前后量的是同一件事。老页面上没有它，那就退回 zoomBy（脚本会自己判并注明）。
 *
 * 只读：不点任何生成按钮、不发任何写请求。跑预演实例，别对着公网跑。
 */
import { spawn } from 'node:child_process'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    cookie: { type: 'string', multiple: true, default: [] },
    k: { type: 'string', default: '1,0.6,0.48,0.3,0.12' },
    w: { type: 'string', default: '1600' },
    h: { type: 'string', default: '900' },
    wait: { type: 'string', default: '5000' },
    gpu: { type: 'boolean', default: false },
  },
})

const url = positionals[0] ?? 'http://127.0.0.1:8913/'
const width = Number(values.w), height = Number(values.h)
const ks = values.k.split(',').map(Number).filter((n) => n > 0)

const PORT = Number(process.env.SHOOT_PORT) || 9344
// --disable-gpu 是软件合成：层树照样建，但「超限截断」这种 GPU 侧的行为可能不复现。
// 所以给一个 --gpu 开关走 swiftshader，两边都量一遍再下结论。
const gpuArgs = values.gpu
  ? ['--use-gl=swiftshader', '--enable-unsafe-swiftshader']
  : ['--disable-gpu']
const chrome = spawn('chromium', [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--no-sandbox',
  '--disable-dev-shm-usage', '--hide-scrollbars', `--window-size=${width},${height}`,
  '--force-device-scale-factor=1', ...gpuArgs, 'about:blank',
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

await S('Page.enable')
await S('Runtime.enable')
await S('DOM.enable')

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

// 层树要在页面加载完之后再开，否则收到的是 about:blank 那一棵
await S('LayerTree.enable')
await new Promise((r) => setTimeout(r, 800))

/** 层树里那些层各自多大。按面积排序，膨胀的那个一眼看得见 */
async function layerReport() {
  const out: string[] = []
  const sorted = [...layers].sort((a, b) => b.width * b.height - a.width * a.height).slice(0, 6)
  for (const l of sorted) {
    let who = '(匿名层)'
    if (l.backendNodeId) {
      try {
        const d = await S('DOM.describeNode', { backendNodeId: l.backendNodeId })
        const n = d.node
        who = n.nodeName.toLowerCase() +
          (n.attributes ? attrOf(n.attributes, 'id') ? '#' + attrOf(n.attributes, 'id') : '' : '') +
          (n.attributes && attrOf(n.attributes, 'class') ? '.' + attrOf(n.attributes, 'class').split(' ')[0] : '')
      } catch { /* 节点可能已经没了 */ }
    }
    const px = l.width * l.height
    out.push(`    ${who.padEnd(22)} ${Math.round(l.width)}×${Math.round(l.height)}` +
      `  = ${(px / 1e6).toFixed(1)}M px  ≈ ${(px * 4 / 1048576).toFixed(0)} MB`)
  }
  return out.join('\n')
}
const attrOf = (attrs: string[], name: string) => {
  for (let i = 0; i < attrs.length; i += 2) if (attrs[i] === name) return attrs[i + 1]
  return ''
}

console.log(`\n画布低缩放诊断 —— ${url}`)
console.log(`合成模式：${values.gpu ? 'swiftshader（有 GPU 合成）' : '--disable-gpu（软件合成）'}\n`)

const base = await evalJs(`(() => {
  const im = [...document.querySelectorAll('#nodes img')]
  const px = im.reduce((a, i) => a + i.naturalWidth * i.naturalHeight, 0)
  return JSON.stringify({
    节点卡: document.querySelectorAll('#nodes > *').length,
    连线path: document.querySelectorAll('#wires path').length,
    标题条: document.querySelectorAll('#titles > *').length,
    DOM总数: document.querySelectorAll('*').length,
    图片张数: im.length,
    位图MB: Math.round(px * 4 / 1048576),
  })
})()`)
console.log('画布规模：', base)

for (const k of ks) {
  // 直接把相机推到这一档：zoomBy 是乘法，先读当前 k 再算需要乘多少
  await evalJs(`(() => {
    const cur = new DOMMatrix(getComputedStyle(document.querySelector('#stage')).transform).a
    window.zoomBy(${k} / cur)
  })()`)
  await new Promise((r) => setTimeout(r, 1200))

  const shot = await evalJs(`(() => {
    const st = document.querySelector('#stage')
    const k = new DOMMatrix(getComputedStyle(st).transform).a
    const im = [...document.querySelectorAll('#nodes img')]
    // 过采样倍数：一张图解码了多少像素，屏幕上真正用掉多少
    let over = 0, shown = 0, nat = 0
    for (const i of im) {
      const r = i.getBoundingClientRect()
      if (r.width < 1) continue
      nat += i.naturalWidth * i.naturalHeight
      shown += r.width * r.height
    }
    over = shown > 0 ? nat / shown : 0
    // 标题条：k<0.5 之后 syncTitles 会给每一条写 transform:scale()，宽度还要除以 f 放大回去
    const tt = document.querySelector('#titles > *')
    // 合帧之后 zoomBy 只排一发 rAF，量它等于量「排队要多久」。camFlush 才是那一发本身
    const flush = window.camFlush || (() => window.zoomBy(1.0001))
    const ts = []
    for (let i = 0; i < 12; i++) { const a = performance.now(); flush(); ts.push(performance.now() - a) }
    ts.sort((a, b) => a - b)
    return JSON.stringify({
      k: +k.toFixed(3),
      标题条transform: tt ? tt.style.transform || 'none' : '(没有)',
      标题条DOM宽: tt ? tt.style.width : '(没有)',
      标题条屏幕宽: tt ? Math.round(tt.getBoundingClientRect().width) : 0,
      图片过采样倍数: Math.round(over),
      源像素合计M: +(nat / 1e6).toFixed(1),
      位图MB: Math.round(nat * 4 / 1048576),
      一发相机更新中位数ms: +ts[6].toFixed(2),
      尺子: window.camFlush ? 'camFlush（合帧后）' : 'zoomBy（合帧前）',
    })
  })()`)

  console.log(`\n── k = ${k} ${'─'.repeat(40)}`)
  console.log('  ', shot)
  console.log('   合成层（面积前 6）：')
  console.log(await layerReport())
}

console.log('')
killChrome()
process.exit(0)
