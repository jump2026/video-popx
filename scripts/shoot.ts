/**
 * 用 Chromium 的 DevTools 协议给页面拍照，顺便把控制台报错捞出来。
 *
 * 为什么要有这个：这个工程唯一没被验证过的一层就是「浏览器里到底长什么样」。
 * 语法检查证明不了布局，接口 200 证明不了画面。装 puppeteer 就为了截个图不值当，
 * Node 24 自带 WebSocket，CDP 本来就是 WebSocket + JSON，直接说就行。
 *
 *   node scripts/shoot.ts <url> <out.png> [--cookie k=v] [--w 1600] [--h 1000] [--wait 2500]
 *
 * 多步交互用 `--step`，按写的顺序跑：
 *
 *   --step 'drag #a .port@-534,-187'  --step 'key ctrl+z'  --step 'eval JSON.stringify(...)'
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    cookie: { type: 'string', multiple: true, default: [] },
    w: { type: 'string', default: '1600' },
    h: { type: 'string', default: '1000' },
    wait: { type: 'string', default: '2500' },
    click: { type: 'string', multiple: true, default: [] },
    tap: { type: 'string', multiple: true, default: [] },
    drag: { type: 'string', multiple: true, default: [] },
    eval: { type: 'string' },
    'eval-timeout': { type: 'string', default: '30000' },
    pre: { type: 'string' },
    step: { type: 'string', multiple: true, default: [] },
    proxy: { type: 'string' },
    touch: { type: 'boolean', default: false },
    ua: { type: 'string' },
    dpr: { type: 'string', default: '1' },
    cpu: { type: 'string' },
    net: { type: 'string' },
    'reduced-motion': { type: 'boolean', default: false },
    webgl: { type: 'boolean', default: false },
    mic: { type: 'string' },
  },
})

const url = positionals[0] ?? 'http://127.0.0.1:5199/'
const out = positionals[1] ?? 'shot.png'
const width = Number(values.w), height = Number(values.h)
const evalTimeout = Number(values['eval-timeout']) > 0 ? Number(values['eval-timeout']) : 30000

/**
 * 截外网站点得走代理，而且这里的代理是要密码的。
 *
 * Chromium **不认 `--proxy-server` URL 里的用户名密码** —— 它会把这当成一次
 * 401/407 挑战弹框问人，headless 里没人应答，结果是 `ERR_INVALID_AUTH_CREDENTIALS`，
 * 页面停在 `chrome-error://`。所以凭据得走 CDP 的 Fetch 域现应答。
 *
 * 本机地址一律不走代理（`no_proxy` 里本来就有），否则连自己的服务都要绕一圈。
 */
const proxyUrl = (() => {
  if (values.proxy === '') return null // --proxy '' 显式关掉
  const raw = values.proxy || process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || ''
  if (!raw) return null
  const host = new URL(url).hostname
  const bypass = (process.env.NO_PROXY || process.env.no_proxy || '').split(',').map((s) => s.trim()).filter(Boolean)
  const skip = bypass.some((b) => (b.startsWith('.') ? host.endsWith(b) : host === b)) ||
    /^(localhost|127\.|0\.0\.0\.0|\[?::1)/.test(host)
  return skip ? null : new URL(raw)
})()

/**
 * 调试端口。**别写死** —— 另一个会话可能正开着自己那只 chromium。
 *
 * 撞上的样子极具误导性：我们这只 `--remote-debugging-port` 绑不上，
 * 而 `waitPort()` 一探 127.0.0.1:9333 **是通的**（探到的是别人那只），
 * 于是脚本兴高采烈接上去，第一条 `Target.createTarget` 才报
 * 「Target position can only be set for new windows」。
 * 这句话跟「端口被占」看不出半点关系（下面 killChrome 那段注释里记的是同一个坑的另一半：
 * 自己留下的僵尸进程）。真相是**这一发根本不是在开自己的浏览器**。
 *
 * 所以要并行跑就各自给个端口：`SHOOT_PORT=9433 node scripts/shoot.ts …`。
 * 同 CLAUDE.md 里预演实例「端口别写死 8899」那一条，一个道理。
 */
const PORT = Number(process.env.SHOOT_PORT) || 9333
/**
 * 这一次的 Chromium 临时目录，退出时整个删掉。
 *
 * 不给的话它把临时配置建在 /tmp/org.chromium.Chromium.scoped_dir.*，而我们收尾是 SIGKILL，
 * 它来不及自己清 —— 一次 40～200 MB，2026-10-15 两个会话同时截图时 /tmp 攒到 693 个、11 GB，用户来问机器怎么满了。
 * Chromium 的临时目录认 TMPDIR，所以给它一个本次专用的、退出时（killChrome）连根删。
 */
const chromeTmp = mkdtempSync(join(tmpdir(), 'shoot-chrome-'))
const chrome = spawn('chromium', [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--no-sandbox',
  /**
   * 默认关 GPU，于是 `getContext('webgl')` 是 null —— 剧本设定器的水面着色器那层永远起不来，
   * 截到的是 CSS 降级那层（2026-10-01 撞上过：拍了三张定帧，其实一张着色器都没拍到）。
   * 要拍着色器就加 `--webgl`：走 SwiftShader 软件渲染，慢但画得出来。
   *
   * **下面关 GPU 那一行（单引号括着、末尾带逗号）一个字都别改，这段注释里也别原样写出它。**
   * 18 个导演台浏览器检查（check-director*.ts）是把这个文件拷一份、文本替换那一串（只换第一处）来开 WebGL 的。
   * 10-01 改成数组里不带逗号的写法之后替换落空，那 18 条全在没有 WebGL 的浏览器里跑：
   * 要么报「建不了 WebGL」，要么根本没测到画面（10-27 跑导演台闸时撞到）。注释里写出原样，替换就先命中注释
   */
  ...(values.webgl ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [
    '--disable-gpu',
  ]),
  '--disable-dev-shm-usage', '--hide-scrollbars', `--window-size=${width},${height}`,
  '--force-device-scale-factor=1',
  /**
   * 骗它说「我有鼠标」。
   *
   * 无头 Chromium 没有指针设备，`matchMedia('(hover: hover)')` 恒为 false、
   * `(hover: none)` 恒为 true。而 Tailwind 的 `hover:` 工具类全都生成在
   * `@media (hover: hover)` 里 —— 于是**整站的悬停样式一条都不参与层叠**。
   * 量出来是「按钮悬停背景 rgba(0,0,0,0)」，看着像页面没做悬停态，
   * 实际是这台浏览器自称没有指针：
   * `document.querySelectorAll(':hover')` 明明匹配到了按钮，背景照样透明。
   *
   * `Emulation.setEmulatedMedia` 的 features 管不了这几个（试过，值不变），
   * 只有 blink-settings 能改。数是 Blink 的位枚举：
   * HoverType none = 1 / hover = 2，PointerType none = 1 / coarse = 2 / fine = 4。
   *
   * **`--touch` 要把这几个位反过来。** 平板上 `(hover: none)` 和 `(pointer: coarse)`
   * 才是真的，而 Tailwind 的 `hover:` 全生成在 `@media (hover: hover)` 里 ——
   * 不反过来就等于「拿一台有鼠标的机器缩到平板宽度」，
   * 截回来的是桌面布局塞进窄窗口，不是真正的平板视图。
   * 这两件事在截图上分不开，而结论差得很远。
   */
  values.touch
    ? '--blink-settings=primaryHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2'
    : '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
  // 凭据故意不带进来：带了 Chromium 也不用，见上面
  ...(proxyUrl ? [`--proxy-server=${proxyUrl.protocol}//${proxyUrl.host}`] : []),
  /**
   * 假麦克风（2026-10-14 加：克隆音色那一屏只有录音、没有上传，无头里没有麦克风就点不下去）。
   * `--mic <wav>`：授权弹框自动放行，getUserMedia 拿到的就是这个文件的声音。只认 WAV。
   */
  ...(values.mic ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${resolve(values.mic)}`] : []),
  'about:blank',
], { stdio: 'ignore', env: { ...process.env, TMPDIR: chromeTmp } })

/**
 * 脚本怎么死，Chromium 都得跟着死。
 *
 * 不加这段的后果是实打实的：一次 `timeout` 超时（SIGTERM）或者中途抛错，
 * node 退了，chromium 是它的子进程但 Linux 不会连坐，于是它活着占住 9333。
 * 下一次跑就报 `Target.createTarget: Target position can only be set for new windows`——
 * 这个报错跟「端口被占」看不出半点关系，因此白废过两轮。
 */
const killChrome = () => {
  try { chrome.kill('SIGKILL') } catch { /* 已经没了 */ }
  try { rmSync(chromeTmp, { recursive: true, force: true }) } catch { /* 删不掉就算了，别挡退出 */ }
}
process.on('exit', killChrome)
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(sig, () => { killChrome(); process.exit(1) })
}

/** Chromium 起来要点时间，端口通了才算 */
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
const events: { method: string; params: any }[] = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data))
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)!(m)
    waiting.delete(m.id)
  } else if (m.method) events.push(m)
})

function send(method: string, params: unknown = {}, sessionId?: string): Promise<any> {
  const id = ++seq
  ws.send(JSON.stringify({ id, method, params, sessionId }))
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`${method} 超时`)), evalTimeout)
    waiting.set(id, (m) => {
      clearTimeout(t)
      m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)
    })
  })
}

const { targetId } = await send('Target.createTarget', { url: 'about:blank', width, height })
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
const s = (m: string, p?: unknown) => send(m, p, sessionId)

await s('Page.enable')
await s('Runtime.enable')
await s('Log.enable')
await s('Network.enable')
if (values['reduced-motion']) {
  await s('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  })
}


// headless 里 confirm() 没人应答，页面就卡在那儿不动了 —— 一律点「确定」。
// 要测的本来就是「确认之后会发生什么」，弹窗本身不是被测对象。
ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data))
  if (m.method === 'Page.javascriptDialogOpening') {
    console.log('  ↳ 对话框:', JSON.stringify(m.params.message).slice(0, 120), '→ 确定')
    s('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
  }
})

/**
 * 代理要密码：开 Fetch 域接管请求，407 挑战来了现给凭据。
 *
 * 开了 Fetch 之后**每一发请求都会停在这里等指令**，忘了 continue 页面就一直转圈，
 * 所以下面两个分支都必须把请求放行，包括出错的时候。
 */
if (proxyUrl?.username) {
  await s('Fetch.enable', { handleAuthRequests: true })
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data))
    if (m.method === 'Fetch.authRequired') {
      s('Fetch.continueWithAuth', {
        requestId: m.params.requestId,
        authChallengeResponse: {
          response: 'ProvideCredentials',
          username: decodeURIComponent(proxyUrl.username),
          password: decodeURIComponent(proxyUrl.password),
        },
      }).catch(() => {})
    } else if (m.method === 'Fetch.requestPaused') {
      s('Fetch.continueRequest', { requestId: m.params.requestId }).catch(() => {})
    }
  })
}

/**
 * 平板仿真。**必须在导航之前设**，否则页面第一次布局用的还是桌面那套。
 *
 * 三件一起才算数，少一件测到的就是另一个东西：
 *   ① 触摸点 —— 没有它 `'ontouchstart' in window` 是假的，
 *      靠这个分叉的站会走桌面那条路；React Flow 那类库也是靠它决定挂不挂手势。
 *   ② 设备度量 + `mobile: true` —— 宽高、像素比，外加「这是移动设备」这个标志位。
 *   ③ hover/pointer 媒体特性 —— 在上面 blink-settings 那儿，见那段注释。
 *
 * 顺带一个好处：`setDeviceMetricsOverride` 给的 height **就是视口高**，
 * 不像 `--w/--h` 那样是窗口高（CLAUDE.md 记的那条坑：视口比它少 87）。
 * 所以 `--touch` 模式下 `--h 820` 量出来的 `innerHeight` 就是 820。
 *
 * `screenWidth` / `screenHeight` 不能省，虽然看着是冗余的。
 * `mobile: true` 会打开 viewport meta 那一套，而 `width=device-width` 里的
 * device-width 读的是 **screen 宽**，不是这儿的 width —— 不覆盖 screen 的话，
 * 它还是浏览器窗口那个数，页面就按那个宽度布版。
 *
 * **`--touch` 下别拿 `innerWidth` 当视口。** 2026-08-29 实测，同一发里：
 *   `screen` 1180x820 · `visualViewport.width` 1180 · `documentElement.clientWidth` 1180
 *   —— 但 `innerWidth` 报 **1580**（1580/1180 == 1098/820 == 1.339）。
 * 也就是说版是按 1180 布的（媒体查询、`vw`、断点全按 1180 算），
 * 只有 `innerWidth/innerHeight` 这一对在 `mobile:true` 下不可信。
 * 量「这一档视口下界面收成什么样」一律读 `document.documentElement.clientWidth`。
 * 这跟 CLAUDE.md 那条「`--h` 给的是窗口高、视口比它少 87」是**两个不同的坑**：
 * 那条是没开 `--touch` 时的，这条只在开了 `--touch` 时现。
 */
if (values.touch) {
  await s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await s('Emulation.setDeviceMetricsOverride', {
    width, height, screenWidth: width, screenHeight: height,
    deviceScaleFactor: Number(values.dpr), mobile: true,
  })
}

/*
 * 第五件、第六件：**CPU 和网络**。前四件仿真的都是「屏幕和身份」，
 * 一个字都没改「这台机器有多快」—— 而手机慢在的正是这两处：
 * CPU 大约是这台开发机的 4～6 分之一，链路多一个几十毫秒的 RTT。
 * 不给这两件的话，「手机上点进去要等」在无头浏览器里永远量不出来
 * （本机 loopback + 桌面 CPU，什么都是几十毫秒）。
 *
 *   --cpu 4        CPU 降到四分之一
 *   --net 3g       下行 1.6 Mbps / 上行 750 Kbps / RTT 150ms（Chrome DevTools 的 Fast 3G）
 *   --net 4g       下行 9 Mbps / 上行 9 Mbps / RTT 40ms
 */
if (values.cpu) await s('Emulation.setCPUThrottlingRate', { rate: Number(values.cpu) })
if (values.net) {
  const P: Record<string, { d: number; u: number; l: number }> = {
    '3g': { d: 1.6e6 / 8, u: 750e3 / 8, l: 150 },
    '4g': { d: 9e6 / 8, u: 9e6 / 8, l: 40 },
  }
  const c = P[values.net] ?? P['4g']
  await s('Network.enable', {})
  await s('Network.emulateNetworkConditions', {
    offline: false, latency: c.l, downloadThroughput: c.d, uploadThroughput: c.u,
  })
}

/**
 * 第四件：User-Agent。上面那三件全是**浏览器能力**的仿真，一个字都没改
 * 「我自称是谁」—— 站点如果按 UA 分手机版，前三件做全了照样走的是桌面分支。
 *
 * 这不是理论风险：只靠前三件、UA 从头到尾都是桌面 Chrome 的话，
 * 393 宽下量到的可能是**窄桌面**，不是手机。
 * 「入口没了」和「走错分支了」在 DOM 上长得一模一样。
 *
 * 用 `Emulation.setUserAgentOverride` 而不是 `Network.` 那个：它能一起设
 * `platform` 和 `userAgentMetadata`，于是 `navigator.platform` 和
 * `navigator.userAgentData.mobile`（新站更爱读这个）也跟着对。
 * 只设 UA 字符串的话，读 userAgentData 的站还是判你是桌面。
 *
 *   --ua iphone / --ua android    两个内置档
 *   --ua '<整串>'                 自己给
 */
const UA_PRESET: Record<string, { ua: string; platform: string; mobile: boolean; brands: string }> = {
  iphone: {
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    platform: 'iPhone', mobile: true, brands: '',
  },
  android: {
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    platform: 'Android', mobile: true, brands: 'Chromium',
  },
}
if (values.ua) {
  const p = UA_PRESET[values.ua as string]
  await s('Emulation.setUserAgentOverride', {
    userAgent: p ? p.ua : (values.ua as string),
    platform: p ? p.platform : 'Linux armv8l',
    userAgentMetadata: {
      platform: p ? p.platform : 'Android',
      platformVersion: '14', architecture: '', model: '', mobile: p ? p.mobile : true,
      brands: p?.brands ? [{ brand: p.brands, version: '126' }] : [],
    },
  })
}

// Cookie 得在导航之前种，否则第一发请求就是未登录
for (const c of values.cookie as string[]) {
  const i = c.indexOf('=')
  await s('Network.setCookie', {
    name: c.slice(0, i), value: c.slice(i + 1),
    domain: new URL(url).hostname, path: '/',
  })
}

/**
 * 探针要在**页面第一行脚本之前**就装上。
 *
 * 只在导航完成之后 `Runtime.evaluate` 是不够的 —— 页面启动那几秒里发出去的请求
 * 一发都没经过钩子。2026-08-14 就是这么被咬的：广场 Skill 的清单
 * （`POST /api/community/skill/template/feed/stream`）在这段窗口里发完了，
 * 于是 `NET()` 里翻不到、`FIND()` 也找不到那些名字，看着像「清单是凭空来的」。
 * 更要紧的是**写闸在这段窗口里等于没挂**：`量测脚本` 拦不到它没看见的请求。
 *
 * 所以先 `addScriptToEvaluateOnNewDocument`，再导航。下面那次 evaluate 留着：
 * 一是拿返回值当「装上了」的凭据（探针都幂等，第二次会回「已在」），
 * 二是 `--pre` 里偶尔要读已经渲染好的 DOM。
 */
if (values.pre) await s('Page.addScriptToEvaluateOnNewDocument', { source: values.pre })

await s('Page.navigate', { url })
await new Promise((r) => setTimeout(r, Number(values.wait)))

// --pre 在任何交互之前跑，用来装探针；--eval 在之后跑，用来读结果
if (values.pre) {
  const r = await s('Runtime.evaluate', { expression: values.pre, returnByValue: true })
  console.log('pre →', JSON.stringify(r.result?.value ?? r.result?.description ?? null))
}

for (const sel of values.click as string[]) {
  await s('Runtime.evaluate', {
    expression: `(document.querySelector(${JSON.stringify(sel)})||{click(){}}).click()`,
  })
  await new Promise((r) => setTimeout(r, 900))
}

/**
 * 元素中心的视口坐标。拖过的画布得按真实位置点，不能按 DOM 顺序猜。
 *
 * `js:<表达式>` 是给别的界面留的口子：
 * Tailwind 的类名带 `:` `(` `)`（`z-(--z-panel)`、`b768:bottom-3`），
 * 纯 CSS 选择器根本写不出来。表达式返回元素即可。
 *
 * 也认**直接给点**：表达式返回 `{x,y}` 就按那个坐标算。多指手势要在同一张卡上
 * 摁两个**不同**的点，而「卡的中心」只有一个 —— 只能先在页面里算好点位
 * （`window.__C1={x:…,y:…}`），再拿 `js:window.__C1` 引它。
 */
async function center(sel: string): Promise<{ x: number; y: number }> {
  const find = sel.startsWith('js:') ? sel.slice(3) : `document.querySelector(${JSON.stringify(sel)})`
  const r = await s('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => { const e = ${find};
      if (!e) return null;
      if (typeof e.getBoundingClientRect !== 'function')
        return (typeof e.x === 'number' && typeof e.y === 'number') ? { x: e.x, y: e.y } : null;
      const b = e.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`,
  })
  if (!r.result?.value) throw new Error(`找不到元素 ${sel}`)
  return r.result.value
}

const mouse = (type: string, x: number, y: number, modifiers = 0) =>
  s('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 1, clickCount: 1, modifiers })

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 起点：`#sel` 或直接给视口坐标 `320,700` */
const originOf = (spec: string): Promise<{ x: number; y: number }> => {
  const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(spec.trim())
  return m ? Promise.resolve({ x: Number(m[1]), y: Number(m[2]) }) : center(spec)
}

/**
 * 真手指。**`--touch` 不会把上面那些 `dispatchMouseEvent` 变成触摸** ——
 * 2026-08-29 实测：开着 `--touch` 拖一下，页面收到的是
 * `pointerdown:mouse ×2 / pointermove:mouse ×16 / pointerup:mouse ×2`，
 * `touchstart` **一条都没有**。`Emulation.setTouchEmulationEnabled` 只改
 * 「这台设备有没有触摸」这个能力位和 hover/pointer 媒体特性，不改输入派发。
 *
 * 这个差别是会骗人的那一种：在 `--touch` 下用 `drag` 拖通了，很容易写成
 * 「触摸能用」，而真机上那一下走的是完全另一条事件链（还可能被
 * `touch-action` 判给浏览器）。所以要验触摸行为，只能用下面这两个动词。
 *
 *   finger <起点>@<dx>,<dy>          一根手指从起点划到 +dx,+dy
 *   pinch  <中心>@<起距>,<末距>       两根手指绕中心横向捏合／张开
 *   fingers <指1>;<指2>…              任意根手指，各走各的路，可先后落下
 *
 * `dispatchTouchEvent` 的 `touchPoints` 是**当前还按着的所有点**的全量快照，
 * 不是增量；`touchEnd` 那一发要给空数组。少了这条，第二根手指抬起时
 * 浏览器认为还有手指在，后面所有手势全乱。
 */
async function touchAt(type: string, pts: { x: number; y: number; id: number }[]) {
  await s('Input.dispatchTouchEvent', {
    type,
    touchPoints: pts.map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 12, radiusY: 12, force: 1 })),
  })
}

async function finger(spec: string) {
  const at = spec.lastIndexOf('@')
  const [dx, dy] = spec.slice(at + 1).split(',').map(Number)
  const p = await originOf(spec.slice(0, at))
  await touchAt('touchStart', [{ x: p.x, y: p.y, id: 0 }])
  // 0,0 是一次真正的轻点：真人轻点通常没有 touchmove。硬塞十发原地 move 会让
  // Chromium 取消后续 click，测到的是“按住不动”，不是触屏按钮。
  if (!dx && !dy) {
    await pause(60)
    await touchAt('touchEnd', [])
    await pause(700)
    return
  }
  for (let i = 1; i <= 10; i++) {
    await touchAt('touchMove', [{ x: p.x + (dx * i) / 10, y: p.y + (dy * i) / 10, id: 0 }])
    await pause(16)
  }
  await touchAt('touchEnd', [])
  await pause(700)
}

/**
 * 长按。触摸屏上这一下等于桌面的右键 —— 移动端没有右键，长按是它唯一的替身，
 * 所以**验触摸绝不能只验滑动和捏合**：漏了它就会把「我没测的手势」
 * 写成「没有的功能」。
 *
 *   longpress <点>            按住不动 700ms 再松（浏览器的阈值通常 500ms）
 *   longpress <点>@<毫秒>      自己指定按住多久
 *
 * 中途**必须发几发原地不动的 touchMove**：一发不发的话，
 * 有些实现认为手指「没有真的按住」而是瞬时点击；抖一两像素又会被当成拖动，
 * 所以这里发的是坐标完全相同的 move。
 */
async function longpress(spec: string) {
  const at = spec.lastIndexOf('@')
  const hasMs = at > 0 && /^\d+$/.test(spec.slice(at + 1))
  const ms = hasMs ? Number(spec.slice(at + 1)) : 700
  const p = await originOf(hasMs ? spec.slice(0, at) : spec)
  await touchAt('touchStart', [{ x: p.x, y: p.y, id: 0 }])
  const steps = Math.max(3, Math.round(ms / 100))
  for (let i = 0; i < steps; i++) {
    await touchAt('touchMove', [{ x: p.x, y: p.y, id: 0 }])
    await pause(ms / steps)
  }
  await touchAt('touchEnd', [])
  await pause(800)
}

/**
 * 触摸双击。跟 `dbltap` 是两码事 —— 那个发的是鼠标事件，`detail` 递到 2；
 * 触摸这边没有 detail，判据是**两次 touchend 之间隔了多久**（0 < Δ < 300ms）。
 * 连发两次 `finger` 不行：`finger` 收尾要停 700ms，间隔天然超窗。
 *
 *   dbltouch <点>            默认间隔 120ms
 *   dbltouch <点>@<间隔ms>    自己指定，用来量页面的判定窗口
 */
async function dbltouch(spec: string) {
  const at = spec.lastIndexOf('@')
  const hasMs = at > 0 && /^\d+$/.test(spec.slice(at + 1))
  const gap = hasMs ? Number(spec.slice(at + 1)) : 120
  const p = await originOf(hasMs ? spec.slice(0, at) : spec)
  for (let i = 0; i < 2; i++) {
    await touchAt('touchStart', [{ x: p.x, y: p.y, id: 0 }])
    await pause(40)
    await touchAt('touchEnd', [])
    if (i === 0) await pause(gap)
  }
  await pause(800)
}

async function pinch(spec: string) {
  const at = spec.lastIndexOf('@')
  const [from, to] = spec.slice(at + 1).split(',').map(Number)
  const c = await originOf(spec.slice(0, at))
  const pair = (d: number) => [
    { x: c.x - d / 2, y: c.y, id: 0 },
    { x: c.x + d / 2, y: c.y, id: 1 },
  ]
  await touchAt('touchStart', pair(from))
  for (let i = 1; i <= 10; i++) {
    await touchAt('touchMove', pair(from + ((to - from) * i) / 10))
    await pause(16)
  }
  await touchAt('touchEnd', [])
  await pause(700)
}

/**
 * 任意根手指、各走各的路、可以**先后落下**。`pinch` 表达不了的三件事都归它：
 *
 *   1. 两指**平移**（两根同向走，不改变间距）—— `pinch` 永远绕固定中心对开
 *   2. **第一根先落、第二根后到**（真人捏合就是这样：不可能同一毫秒落两根）
 *   3. 一根按在卡上、另一根按在空白 —— 两根落点不同
 *
 * 第 2 件是这次非查不可的：我们自己的画布正是「第一根手指先把卡抓住了，
 * 第二根再来时捏合已经启动不了」，而同时落下的 `pinch` 根本走不到那条分支。
 *
 *   fingers <指1>;<指2>[;<指3>…]
 *   指 := [<落下毫秒>~]<起点>@<dx>,<dy>
 *
 * 例：`fingers js:window.__T@0,-80;200,700@0,-80`      两指同时落，一起上移 80
 *     `fingers js:window.__T@0,-80;300~200,700@0,-80`  第二根晚 300ms 才落
 *     `fingers 300,400@-60,0;300,400@60,0`             等价于向外捏合
 *
 * 全程 16ms 一发；某根手指还没到落下时刻就不出现在快照里，
 * 落下那一发是 `touchStart`（带上**所有**还按着的点，见 touchAt 的注释），
 * 之后是 `touchMove`，最后一起抬。
 */
async function fingers(spec: string) {
  const fs: { x: number; y: number; dx: number; dy: number; t0: number; id: number }[] = []
  const parts = spec.split(';').map((x) => x.trim()).filter(Boolean)
  for (let i = 0; i < parts.length; i++) {
    let sp = parts[i]
    let t0 = 0
    const tilde = sp.indexOf('~')
    if (tilde > 0 && /^\d+$/.test(sp.slice(0, tilde))) {
      t0 = Number(sp.slice(0, tilde))
      sp = sp.slice(tilde + 1)
    }
    const at = sp.lastIndexOf('@')
    if (at < 0) throw new Error(`fingers：第 ${i + 1} 根少了 @dx,dy —— 「${sp}」`)
    const [dx, dy] = sp.slice(at + 1).split(',').map(Number)
    const p = await originOf(sp.slice(0, at))
    fs.push({ x: p.x, y: p.y, dx, dy, t0, id: i })
  }
  const MOVE = 400
  const total = Math.max(...fs.map((f) => f.t0)) + MOVE
  const down = new Set<number>()
  for (let t = 0; t <= total; t += 16) {
    const live = fs.filter((f) => t >= f.t0)
    if (!live.length) { await pause(16); continue }
    const fresh = live.some((f) => !down.has(f.id))
    const pts = live.map((f) => {
      const k = Math.min(1, (t - f.t0) / MOVE)
      return { x: f.x + f.dx * k, y: f.y + f.dy * k, id: f.id }
    })
    await touchAt(fresh ? 'touchStart' : 'touchMove', pts)
    for (const f of live) down.add(f.id)
    await pause(16)
  }
  await touchAt('touchEnd', [])
  await pause(700)
}

// 真事件，不是 el.click()：画布靠 pointerdown/up 区分「点开」和「拖动」，
// 合成的 click 事件根本不经过那条路径。
async function tap(spec: string, modifiers = 0) {
  const p = await originOf(spec)
  await mouse('mousePressed', p.x, p.y, modifiers)
  await mouse('mouseReleased', p.x, p.y, modifiers)
  await pause(700)
}

/**
 * 双击。跟 rtap 是同一类问题：连发两次 `tap` 得到的是两次独立单击，
 * `detail` 恒为 1，页面判「双击」的那条 `e.detail === 2` 永远不成立。
 * 必须在同一串事件里把 clickCount 递到 2，浏览器才认。
 */
async function dbltap(spec: string) {
  const p = await originOf(spec)
  const at = { x: p.x, y: p.y, button: 'left', buttons: 1 }
  await s('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, clickCount: 1 })
  await s('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, clickCount: 1 })
  await s('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, clickCount: 2 })
  await s('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, clickCount: 2 })
  await pause(700)
}

/**
 * 拆成三步的拖动：`hold` 按下、`moveto` 挪到某处、`drop` 松手。
 *
 * 为什么 `drag` 不够：`drag` 是一口气按下-挪-松手，中间那一瞬没法插 `eval` 或 `shot`。
 * 而「加号拖到画布上多大范围内松手还能连上」这件事，要测的恰恰是**松手之前**
 * 界面在说什么（高亮的落点、吸附提示、那条橡皮筋连到哪儿）。
 * 一口气拖完只能看到结果是连上还是没连上，量不到判定区的边界在哪。
 */
let holding: { x: number; y: number; modifiers: number } | null = null

async function hold(spec: string, modifiers = 0) {
  const p = await originOf(spec)
  await mouse('mousePressed', p.x, p.y, modifiers)
  await mouse('mouseMoved', p.x + 2, p.y + 2, modifiers) // 挪一点，否则一些库还当是单击没进入拖动态
  holding = { x: p.x + 2, y: p.y + 2, modifiers }
  await pause(300)
}

/** 拖动中途挪到某处停住。`选择器` 或 `x,y` 是绝对落点；`@dx,dy` 是相对上一个落点 */
async function moveto(spec: string) {
  if (!holding) throw new Error('moveto 之前要先 hold —— 没有按下的指针可挪')
  const t = spec.trim()
  let x: number, y: number
  if (t.startsWith('@')) {
    const [dx, dy] = t.slice(1).split(',').map(Number)
    x = holding.x + dx
    y = holding.y + dy
  } else {
    const p = await originOf(t)
    x = p.x
    y = p.y
  }
  // 分几步挪。一步跳过去，中途经过的落点收不到 dragover/mousemove，
  // 有些实现是靠连续的 move 才更新吸附目标的
  const n = 6
  for (let i = 1; i <= n; i++) {
    await mouse('mouseMoved', holding.x + ((x - holding.x) * i) / n, holding.y + ((y - holding.y) * i) / n, holding.modifiers)
  }
  holding = { x, y, modifiers: holding.modifiers }
  await pause(400)
}

/** 就地松手（不带参数），或先挪到某处再松手 */
async function drop(spec = '') {
  if (!holding) throw new Error('drop 之前要先 hold —— 没有按下的指针可松')
  if (spec.trim()) await moveto(spec)
  await mouse('mouseReleased', holding.x, holding.y, holding.modifiers)
  holding = null
  await pause(700)
}

/**
 * 往页面里塞一份**真文件**，两个动词：
 *
 *   file     <选择器> <本机路径>    塞进已有的 <input type=file>（「加号 → 上传」那条路）
 *   dropfile <点>     <本机路径>    合成一次带真 File 的拖拽（「直接拖进画布」那条路）
 *
 * 为什么不能在页面里 `new File(['...'])` 造一个假的：上传那条路第一件事就是读字节 ——
 * 服务端按魔数认格式、前端按 duration 画波形，假文件在第一道闸就被打回，
 * 测到的是「假文件被拒了」，不是「这条路通不通」。`DOM.setFileInputFiles` 给的是
 * 浏览器自己从磁盘读的 File，跟人手点出来的那一份没有区别。
 *
 * `dropfile` 借同一条路拿到 File 之后再合成拖拽：先在页面里挂一个看不见的 input，
 * 塞完文件把 `input.files[0]` 装进 DataTransfer，然后往落点上依次派
 * dragenter / dragover / drop。**三发都得派** —— 只派 drop 的话，
 * 那些在 dragover 里 `preventDefault()` 才认这次拖拽的实现会当场忽略它。
 *
 * 两个动词都**自己回读一次**再返回（文件名 + 字节数）。理由是 2026-08-26 那条教训：
 * 「塞进去了」和「塞歪了」在日志里长得一模一样，不回读就只能等到几步之后
 * 才在一个不相干的地方炸出来。
 */
async function fileInto(sel: string, path: string) {
  const find = sel.startsWith('js:') ? sel.slice(3) : `document.querySelector(${JSON.stringify(sel)})`
  const r = await s('Runtime.evaluate', { expression: `(() => ${find})()` })
  const objectId = r.result?.objectId
  if (!objectId) throw new Error(`找不到元素 ${sel}`)
  await s('DOM.setFileInputFiles', { files: [resolve(path)], objectId })
  await pause(300)
}

/** `file <选择器> <本机路径>` */
async function putFile(spec: string) {
  const at = spec.lastIndexOf(' ')
  if (at < 0) throw new Error("file 要两个参数：file <选择器> <本机路径>")
  const sel = spec.slice(0, at).trim(), path = spec.slice(at + 1).trim()
  if (!existsSync(resolve(path))) throw new Error(`文件不存在：${resolve(path)}`)
  await fileInto(sel, path)
  const find = sel.startsWith('js:') ? sel.slice(3) : `document.querySelector(${JSON.stringify(sel)})`
  /* 回读要能等。`setFileInputFiles` 落地的同一瞬间 `change` 就烧起来了，
     而页面的处理程序可能把主线程占满好几十秒（传一段 4 MB 的 mp3 就是这样，
     30 秒的 evaluate 硬超时）—— 那不是塞失败，是**排不进去**。
     所以超时当「再等等」，不当「失败」；三次都问不到才作罢，并且**明说没验成**，
     不许静悄悄放过去（那就退回「塞进去了和塞歪了长一样」的老坑）。 */
  let got: any = null
  for (let i = 0; i < 3 && !got; i++) {
    try {
      const back = await s('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => { const e = ${find}, f = e && e.files && e.files[0];
          return f ? { name: f.name, bytes: f.size, type: f.type } : null })()`,
      })
      got = back.result?.value ?? null
    } catch { console.log(`step → 📎 file 回读第 ${i + 1} 次没排进去（页面主线程忙），再等`) }
  }
  console.log(got ? 'step → 📎 file ' + JSON.stringify(got)
                  : `step → 📎 file ⚠ 文件已交给 ${sel}，但回读一直排不进去，没验成`)
  await pause(800)
}

/** `dropfile <点> <本机路径>`。点可以是 `选择器` 或 `x,y` */
async function dropFile(spec: string) {
  const at = spec.lastIndexOf(' ')
  if (at < 0) throw new Error('dropfile 要两个参数：dropfile <点> <本机路径>')
  const where = spec.slice(0, at).trim(), path = spec.slice(at + 1).trim()
  if (!existsSync(resolve(path))) throw new Error(`文件不存在：${resolve(path)}`)
  const p = await originOf(where)
  await s('Runtime.evaluate', {
    expression: `(() => { let i = window.__DROPIN;
      if (!i) { i = window.__DROPIN = document.createElement('input'); i.type = 'file';
                i.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.appendChild(i) }
      return i })()`,
  })
  await fileInto('js:window.__DROPIN', path)
  const r = await s('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const f = window.__DROPIN.files[0]
      if (!f) return { error: '没塞进去' }
      const el = document.elementFromPoint(${p.x}, ${p.y})
      if (!el) return { error: '落点上没有元素' }
      const dt = new DataTransfer(); dt.items.add(f)
      const fire = (t) => el.dispatchEvent(new DragEvent(t, {
        bubbles: true, cancelable: true, composed: true, dataTransfer: dt,
        clientX: ${p.x}, clientY: ${p.y} }))
      fire('dragenter'); fire('dragover'); fire('drop')
      return { name: f.name, bytes: f.size, type: f.type,
               onto: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string'
                     ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '') } })()`,
  })
  const v = r.result?.value
  if (!v || v.error) throw new Error(`dropfile 失败：${v?.error || '页面没返回'}`)
  console.log('step → 📎 dropfile', JSON.stringify(v))
  await pause(1500)
}

/**
 * 右键。合成 MouseEvent('contextmenu') 打不开页面的菜单 —— 试过，画布一点反应没有；
 * 只有走 CDP 的 button:'right' 才会真正触发浏览器的上下文菜单路径。
 */
async function rtap(spec: string) {
  const p = await originOf(spec)
  const at = { x: p.x, y: p.y, button: 'right', buttons: 2, clickCount: 1 }
  await s('Input.dispatchMouseEvent', { type: 'mousePressed', ...at })
  await s('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at })
  await pause(700)
}

/**
 * 只把指针挪过去，不按下。
 *
 * 为什么单独有它：悬停态是真实存在的一层界面（连线上浮出剪刀、端口高亮、tooltip），
 * 用 `tap` 会连带按下去，测到的就不是悬停而是选中；用 `drag @0,0` 同理。
 */
async function hover(spec: string) {
  const p = await originOf(spec)
  await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, buttons: 0 })
  await pause(500)
}

/** `'选择器@dx,dy'` 或 `'x,y@dx,dy'` */
async function drag(spec: string, modifiers = 0) {
  const at = spec.lastIndexOf('@')
  const [dx, dy] = spec.slice(at + 1).split(',').map(Number)
  const p = await originOf(spec.slice(0, at))
  await mouse('mousePressed', p.x, p.y, modifiers)
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', p.x + (dx * i) / 8, p.y + (dy * i) / 8, modifiers)
  await mouse('mouseReleased', p.x + dx, p.y + dy, modifiers)
  await pause(700)
}

/**
 * 滚轮。`'选择器@dx,dy'` 或 `'x,y@dx,dy'`，dy 为负 = 往上滚。
 *
 * 为什么单独有它：React Flow 的缩放是 d3-zoom 挂在 wheel 上的，
 * 键盘和点击都够不着。而「量一个节点头顶那条工具条」必须先把视野推到 100% 左右
 * —— 缩到 20% 时干脆不出这条 —— 于是没有滚轮就一个数也量不到。
 *
 * 一次滚太多会被 d3-zoom 当成触控板的惯性滚动整段吃掉，所以分 6 次发。
 */
async function wheel(spec: string, modifiers = 0) {
  const at = spec.lastIndexOf('@')
  const [dx, dy] = spec.slice(at + 1).split(',').map(Number)
  const p = await originOf(spec.slice(0, at))
  for (let i = 0; i < 6; i++) {
    await s('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x: p.x, y: p.y, deltaX: dx / 6, deltaY: dy / 6, modifiers,
    })
    await pause(120)
  }
  await pause(500)
}

// CDP 的修饰键是位掩码。Shift 拖 = 框选，Alt 拖 = 不吸附，⌘/Ctrl 点 = 加选
const MOD: Record<string, number> = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, shift: 8 }
/**
 * 键名 → windowsVirtualKeyCode。没有它，Chromium 收得到 keydown 但 `e.key` 是空的。
 *
 * 兜底那条 `k.toUpperCase().charCodeAt(0)` 只对单字符成立：多字符键名会取首字母 ——
 * `Tab` 兜出来是 84（字母 T），页面上任何判 `e.code`/keyCode 的分支都不认。
 * 所以**每加一个多字符键名，都得在这张表里给它一行**。
 */
const VK: Record<string, number> = {
  Delete: 46, Backspace: 8, Escape: 27, Enter: 13, Tab: 9, ' ': 32, Space: 32,
  // 方向键是 2026-08-22 补的：剪辑条快捷键表里「移动选区 ← →」
  // 「扩展/收缩选区 ↑ ↓」全靠这四个，而兜底会把 'ArrowLeft' 算成字母 A(65)，
  // 页面收到的是 keyCode 65 —— 看着像「这个快捷键不好使」，其实是我们没敲对
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  a: 65, c: 67, f: 70, h: 72, v: 86, y: 89, z: 90,
}

/** `'shift+ctrl+z'` —— 修饰键在前，最后一段是主键 */
async function key(spec: string) {
  const parts = spec.split('+')
  const k = parts.pop()!
  const modifiers = parts.reduce((m, p) => m | (MOD[p.toLowerCase()] ?? 0), 0)
  const code = VK[k] ?? VK[k.toLowerCase()] ?? k.toUpperCase().charCodeAt(0)
  // 数字键的 code 是 Digit0 不是 Key0 —— 画布上 Ctrl+0 那条判的就是 e.code
  const dom = /^[0-9]$/.test(k) ? `Digit${k}`
    : k === ' ' || k === 'Space' ? 'Space'
    : k.length === 1 ? `Key${k.toUpperCase()}` : k
  // 空格得两副名字：e.code 是 'Space'，而 e.key 是一个空格字符。
  // 写 `key: 'Space'` 的话，判 `e.key === ' '` 的那一半代码全都判不中
  const evKey = k === 'Space' ? ' ' : k
  const base = { key: evKey, code: dom, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers }
  await s('Input.dispatchKeyEvent', { ...base, type: 'rawKeyDown' })
  await s('Input.dispatchKeyEvent', { ...base, type: 'keyUp' })
  await pause(700)
}

/**
 * 真的敲一个字符 —— keyDown（带 text）+ char + keyUp，三件一起发。
 *
 * 为什么 `type` 和 `key` 都不够：`type` 走 `Input.insertText`，只有 input 事件没有按键；
 * `key` 只发 rawKeyDown/keyUp，一个字符都不会进去。
 * 而「空输入框打 `/` 唤起玩法面板」这种交互，两边都要：
 * 编辑器靠 keydown 认出这是斜杠命令，靠 text 把字符写进去。
 * 拿 insertText 试过一次，面板不出来，看着像「没这个功能」——
 * 其实是这一步根本没模拟对。
 */
async function press(ch: string) {
  // 虚拟键码**只给字母和数字**。原来这儿一律写 ch.toUpperCase().charCodeAt(0)，
  // 那对 A-Z / 0-9 恰好成立（ASCII 和 VK 编号是对上的），对标点就是灾难：
  // ASCII 33–47 整段撞在功能键上 —— `.` 是 46 = **VK_DELETE**、`#` 是 35 = VK_HOME、
  // `!"$%&'()` 分别是 PageUp/PageDown/End/←/↑/→/↓。浏览器按虚拟键码判，
  // 于是这些字符**一个都不会进去**，还顺手把光标挪走或删掉后面一个字。
  //
  // 2026-08-26 就是这么把一次测试打歪的：往输入框打 `notes/dir_probe.md`，
  // 发出去的是 `notes/dir_probemd` —— 而日志里只看得到「已点发送」，
  // 是回头读发送前那次框内容才发现的。**打完字一定要读一次框再点发送。**
  //
  // 非字母数字就把键码留 0：`key`/`text` 照旧带着，编辑器判 e.key === '/'
  // 那种斜杠命令仍然认得出（那正是下面这段注释说的场景），字符也照样写得进去。
  const alnum = /^[A-Za-z0-9]$/.test(ch)
  const code = alnum ? ch.toUpperCase().charCodeAt(0) : 0
  const base = { key: ch, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code }
  // keyDown 带了 text 就已经把字符写进去了，再补一发 char 会**敲两下** ——
  // 打一个 `/` 结果框里是 `//`，玩法面板照样弹但搜索框已经被污染。
  await s('Input.dispatchKeyEvent', { ...base, type: 'keyDown' })
  await s('Input.dispatchKeyEvent', { ...base, type: 'keyUp' })
  await pause(500)
}

async function evaluate(js: string, label = 'eval') {
  const r = await s('Runtime.evaluate', { expression: js, returnByValue: true, awaitPromise: true })
  const v = r.result?.value ?? r.result?.description ?? null
  console.log(`${label} →`, typeof v === 'string' ? v : JSON.stringify(v, null, 2))
}

for (const sel of values.tap as string[]) await tap(sel)
for (const spec of values.drag as string[]) await drag(spec)

/**
 * `--step '<动作> <参数>'`，按命令行上的先后跑。
 *
 * 为什么要有它：`--tap` / `--drag` 是按选项分组跑的，无论写的顺序如何，
 * 所有 tap 都在所有 drag 前面。而「拉一条边 → 撤销 → 重做」这种验证，
 * 顺序本身就是被测的东西，分了组就测不了。
 */
for (const step of values.step as string[]) {
  const i = step.indexOf(' ')
  const verb = (i < 0 ? step : step.slice(0, i)).trim()
  const arg = i < 0 ? '' : step.slice(i + 1).trim()
  const mods = (m: string) => (verb.startsWith(m) ? MOD[m] : 0)
  if (verb === 'tap' || verb === 'shift-tap' || verb === 'meta-tap' || verb === 'ctrl-tap') {
    // 加选到底是哪个键，别猜：Linux 上 CDP 的 meta 位对应 ⌘，而页面的判据多半写的是
    // `e.ctrlKey || e.metaKey`，也可能只认 shift。三个都得能发，才谈得上量出来是哪个。
    await tap(arg, mods('shift') | mods('meta') | mods('ctrl'))
  } else if (verb === 'dbltap') {
    await dbltap(arg)
  } else if (verb === 'drag' || verb === 'shift-drag' || verb === 'alt-drag') {
    await drag(arg, mods('shift') | mods('alt'))
  } else if (verb === 'finger') {
    await finger(arg)
  } else if (verb === 'longpress') {
    await longpress(arg)
  } else if (verb === 'pinch') {
    await pinch(arg)
  } else if (verb === 'fingers') {
    await fingers(arg)
  } else if (verb === 'dbltouch') {
    await dbltouch(arg)
  } else if (verb === 'hold' || verb === 'shift-hold' || verb === 'alt-hold') {
    await hold(arg, mods('shift') | mods('alt'))
  } else if (verb === 'moveto') {
    await moveto(arg)
  } else if (verb === 'drop') {
    await drop(arg)
  } else if (verb === 'events') {
    /* 页面「突然不说话了」时唯一能拿到证据的地方。Runtime.evaluate 一超时，
       光看日志分不出三件事：主线程在忙、弹了个模态对话框、渲染进程崩了 ——
       这三件的处置完全不同。CDP 早把答案送过来了（javascriptDialogOpening /
       Inspector.targetCrashed / frameNavigated），只是原来没人把它印出来。 */
    const want = arg.trim() ? new RegExp(arg.trim()) : /dialog|crash|Navigated|detached/i
    const hit = events.filter((e) => want.test(e.method))
    console.log(`step → 🩺 events ${hit.length}/${events.length} 条命中 ${want}`)
    for (const e of hit.slice(-12)) console.log('   ·', e.method, JSON.stringify(e.params).slice(0, 220))
  } else if (verb === 'compose') {
    /* 输入法拼字：把一段字挂成「还没上屏」的候选（Input.imeSetComposition）。
       接着 key Enter 发出来的 keydown 在 Blink 里就带 isComposing = true ——
       验「拼字时回车不发送」只能这么造：eval 里 new 一个 KeyboardEvent 验的只是判据本身，
       验不到浏览器在拼字态下真派出来的是什么。上屏用 type（insertText 会把拼字收掉） */
    await s('Input.imeSetComposition', { text: arg, selectionStart: arg.length, selectionEnd: arg.length })
    await pause(300)
  } else if (verb === 'file') {
    await putFile(arg)
  } else if (verb === 'dropfile') {
    await dropFile(arg)
  } else if (verb === 'wheel' || verb === 'ctrl-wheel' || verb === 'shift-wheel') {
    await wheel(arg, mods('ctrl') | mods('shift'))
  } else if (verb === 'viewport') {
    /* 中途改视口宽高：`viewport 1000,913`（2026-10-23 量「浏览器变窄时面板怎么处理」加的）。
       --w / --h 只能定开局那一下，量不到「开着面板时把窗口拖窄」；这一发会让页面收到真的 resize 事件。
       给的是**视口**宽高（不是窗口，不用再减那 87） */
    const [vw, vh] = arg.split(',').map(Number)
    await s('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: Number(values.dpr) || 1, mobile: false })
    await pause(600)
  } else if (verb === 'rtap') {
    await rtap(arg)
  } else if (verb === 'hover') {
    await hover(arg)
  } else if (verb === 'key') {
    await key(arg)
  } else if (verb === 'press') {
    for (const ch of arg) await press(ch)
  } else if (verb === 'type') {
    // 往当前焦点里敲字。contenteditable 的单元格靠这个测，不能直接改 textContent ——
    // 那样连输入事件都不会有，等于跳过了被测的那条路径
    await s('Input.insertText', { text: arg })
    await pause(400)
  } else if (verb === 'wait') {
    await pause(Number(arg) || 500)
  } else if (verb === 'eval') {
    await evaluate(arg, 'step')
  } else if (verb === 'shot') {
    await writeFile(arg, Buffer.from((await s('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    console.log('step → 📷', arg)
  } else {
    throw new Error(`不认识的步骤「${verb}」。可用：tap / shift-tap / meta-tap / ctrl-tap / dbltap / rtap / finger / fingers / pinch / dbltouch / longpress / hover / drag / shift-drag / alt-drag / hold / shift-hold / alt-hold / moveto / drop / file / dropfile / events / wheel / ctrl-wheel / shift-wheel / viewport / key / press / type / wait / eval / shot`)
  }
}

if (values.eval) await evaluate(values.eval)

const shot = await s('Page.captureScreenshot', { format: 'png' })
await writeFile(out, Buffer.from(shot.data, 'base64'))

// loadingFailed 只给 requestId，光看「ERR_ABORTED ×4」没法判断是真 404 还是关页面时的收尾。
// 自己留一张 requestId → url 的表，报错时把地址补回去。
const urlOf = new Map<string, string>()
for (const e of events) {
  if (e.method === 'Network.requestWillBeSent') urlOf.set(e.params.requestId, e.params.request.url)
}

// 控制台里的红字比截图更能说明问题，一并打出来
const bad = events.filter((e) =>
  (e.method === 'Runtime.exceptionThrown') ||
  (e.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(e.params.type)) ||
  (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') ||
  (e.method === 'Network.loadingFailed'))

console.log(`✓ ${out}  ${width}×${height}`)
if (bad.length) {
  console.log(`\n控制台/网络问题 ${bad.length} 条：`)
  for (const e of bad.slice(0, 25)) {
    const p = e.params
    const where = urlOf.get(p.requestId) ?? p.entry?.url ?? ''
    console.log('  ·', e.method, JSON.stringify(
      p.exceptionDetails?.exception?.description ?? p.entry?.text ?? p.errorText ??
      p.args?.map((a: any) => a.value ?? a.description).join(' ') ?? p).slice(0, 300),
      where && `← ${where.slice(0, 120)}`)
  }
} else console.log('控制台干净')

ws.close()
chrome.kill()
process.exit(0)
