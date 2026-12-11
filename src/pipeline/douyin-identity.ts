/**
 * 抖音的访客票（uifid），以及它的缓存。
 *
 * `douyin-sign.ts` 里那两道签名是纯函数，唯一算不出来的就是这张票 ——
 * 它由抖音自己的 JS 在浏览器里跑一轮风控之后才发下来，落在 cookie `UIFID_TEMP` 上。
 * 所以这一步绕不开一只真浏览器。
 *
 * **但只绕不开一次。** 2026-09-16 实测：同一张票连发两次 detail 都是 200，
 * 票是可以存下来反复用的。所以这个模块的形状是「铸一次、存进 data/、以后直接读」，
 * 平时一次浏览器都不开；只有票被平台拒了才回去重铸一张。
 *
 * 浏览器走 CDP，跟 `scripts/shoot.ts` 同一只 chromium、同一套 WebSocket 说法 ——
 * **没有引入 playwright**（调研阶段拿它验过，那是 /tmp 里的一次性脚本，不是这条路）。
 */
import { spawn } from 'node:child_process'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { config } from '../config.ts'
import { connect, type Cdp } from './cdp.ts'

/** 抖音自己的 SDK 认这几个名字，第一个非空的算数。铸出来的是 `UIFID_TEMP` */
const UIFID_NAMES = ['uifid', 'uifid_temp', 'uifidtemp', 'UIFID', 'UIFID_TEMP', 'UIFIDTEMP']

/**
 * 跟票绑在一起的 UA。
 *
 * **不能用无头 chromium 自报的那个** —— 它带 `HeadlessChrome/`，一眼就能认出来。
 * 而且签名盖住了 UA，铸票时用哪个、后面发请求就得用哪个，所以这儿定死一个，
 * 铸票时 `setUserAgentOverride` 成它，存进票里一起带走。
 */
export const DY_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

export type DouyinIdentity = {
  /** 整个 cookie 罐，发请求时原样带上 */
  cookies: Record<string, string>
  /** 签名要的那一项，从罐里挑出来放这儿省得每次找 */
  uifid: string
  userAgent: string
  /** 毫秒时间戳。只用来在日志和排查里说「这张票多久了」 */
  mintedAt: number
}

const cachePath = () => resolve(config.dataDir, 'douyin-identity.json')

export function pickUifid(cookies: Record<string, string>): string {
  for (const name of UIFID_NAMES) if (cookies[name]) return cookies[name]!
  return ''
}

/** `k=v; k=v` 或 Netscape cookie 文件，两种都认 —— 用户手上那份多半是浏览器导出的 */
export function parseCookies(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (text.includes('\t')) {
    for (const line of text.split('\n')) {
      if (!line.trim() || line.startsWith('#')) continue
      const f = line.split('\t')
      if (f.length >= 7) out[f[5]!.trim()] = f[6]!.trim()
    }
    return out
  }
  for (const part of text.split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

/** 配了 `DOUYIN_COOKIES` 就完全不开浏览器。值可以是 cookie 串本身，也可以是文件路径 */
async function fromConfig(): Promise<DouyinIdentity | null> {
  const raw = config.linkImport.douyinCookies
  if (!raw) return null
  let text = raw
  if (!raw.includes('=') || raw.startsWith('/')) {
    try {
      text = await readFile(raw, 'utf8')
    } catch {
      throw new Error(`DOUYIN_COOKIES 指着的文件读不到：${raw}`)
    }
  }
  const cookies = parseCookies(text)
  const uifid = pickUifid(cookies)
  if (!uifid) throw new Error('DOUYIN_COOKIES 里没有 uifid / UIFID_TEMP 这一项，签名没法算')
  return { cookies, uifid, userAgent: DY_UA, mintedAt: 0 }
}

/* ---------------------------------------------------------------- *
 * 铸票：CDP + chromium
 * ---------------------------------------------------------------- */

// Cdp / connect 挪到了 cdp.ts：智能剪辑导出文字层也要起一只 chromium。

/**
 * 开一只浏览器，打开抖音首页，等它把票发下来。
 *
 * 票是它跑完自己那套风控之后种的 cookie，什么时候种没有信号可等，所以这儿是轮询 ——
 * 每 400ms 问一次 cookie 罐，有 uifid 就收工。40 秒还没有就当这条路堵了。
 */
export async function mintIdentity(): Promise<DouyinIdentity> {
  const proxy = config.linkImport.proxy ? new URL(config.linkImport.proxy) : null
  // 端口别写死：另一只 chromium（比如 scripts/shoot.ts）可能正占着。
  // 撞上的症状极具误导性 —— 端口探得通（探到的是别人那只），第一条 CDP 命令才报错。
  const port = 9500 + Math.floor(Math.random() * 400)
  const chrome = spawn(config.linkImport.chromium, [
    '--headless=new', `--remote-debugging-port=${port}`, '--no-sandbox', '--disable-gpu',
    '--disable-dev-shm-usage', '--window-size=1600,900',
    // 凭据故意不带进 URL：chromium 不认，会当成 407 挑战去问人，
    // 无头里没人应答，结果是 ERR_INVALID_AUTH_CREDENTIALS。凭据走下面的 Fetch 域。
    ...(proxy ? [`--proxy-server=${proxy.protocol}//${proxy.host}`] : []),
    'about:blank',
  ], { stdio: 'ignore' })

  let cdp: Cdp | null = null
  try {
    cdp = await connect(port, '铸票用的 chromium ')
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    const s = (m: string, p?: unknown) => cdp!.send(m, p, sessionId)

    await s('Page.enable')
    await s('Network.enable')

    if (proxy?.username) {
      // 开了 Fetch 之后每一发请求都会停下来等指令，所以两个分支都必须放行，出错也要放。
      await s('Fetch.enable', { handleAuthRequests: true })
      cdp.on((m) => {
        if (m.method === 'Fetch.authRequired') {
          s('Fetch.continueWithAuth', {
            requestId: m.params.requestId,
            authChallengeResponse: {
              response: 'ProvideCredentials',
              username: decodeURIComponent(proxy.username),
              password: decodeURIComponent(proxy.password),
            },
          }).catch(() => {})
        } else if (m.method === 'Fetch.requestPaused') {
          s('Fetch.continueRequest', { requestId: m.params.requestId }).catch(() => {})
        }
      })
    }

    // UA 必须在导航之前设：第一发请求就带着它，而票是那一串请求换回来的
    await s('Emulation.setUserAgentOverride', { userAgent: DY_UA, acceptLanguage: 'zh-CN,zh;q=0.9' })
    await s('Page.navigate', { url: 'https://www.douyin.com/' })

    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 400))
      const { cookies } = (await s('Network.getAllCookies')) as { cookies: { name: string; value: string }[] }
      const jar: Record<string, string> = {}
      for (const c of cookies) jar[c.name] = c.value
      const uifid = pickUifid(jar)
      if (uifid) return { cookies: jar, uifid, userAgent: DY_UA, mintedAt: Date.now() }
    }
    throw new Error('抖音没有发访客票（40 秒内 cookie 里一直没有 uifid）')
  } finally {
    cdp?.close()
    try { chrome.kill('SIGKILL') } catch { /* 已经没了 */ }
  }
}

/* ---------------------------------------------------------------- *
 * 缓存
 * ---------------------------------------------------------------- */

let memo: DouyinIdentity | null = null
/** 同时来两条链接不该开两只浏览器 —— 后到的等前一发的结果 */
let inflight: Promise<DouyinIdentity> | null = null

/**
 * 拿一张能用的票。顺序：配置里的 cookie → 进程内存 → data/ 里的缓存 → 开浏览器铸一张。
 *
 * 平时这个函数一次浏览器都不开。
 */
export async function getIdentity(): Promise<DouyinIdentity> {
  const configured = await fromConfig()
  if (configured) return configured
  if (memo) return memo
  if (inflight) return inflight

  inflight = (async () => {
    try {
      const saved = JSON.parse(await readFile(cachePath(), 'utf8')) as DouyinIdentity
      if (saved?.uifid) {
        memo = saved
        return saved
      }
    } catch { /* 没有缓存或者存坏了，下面铸一张新的 */ }

    const fresh = await mintIdentity()
    memo = fresh
    await mkdir(dirname(cachePath()), { recursive: true })
    await writeFile(cachePath(), JSON.stringify(fresh, null, 2))
    return fresh
  })()

  try {
    return await inflight
  } finally {
    inflight = null
  }
}

/**
 * 票被平台拒了就丢掉，下一次 `getIdentity()` 会重铸。
 *
 * 只在**真的收到 403** 时调 —— 网络超时、代理断了都不该丢票，
 * 那样会把一次网络抖动变成一次开浏览器。
 */
export async function dropIdentity(): Promise<void> {
  memo = null
  await rm(cachePath(), { force: true })
}
