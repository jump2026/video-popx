/**
 * 认平台，把一条**页面地址**解析成「该去下哪几个文件」。
 *
 * 这一层**只解析，不下载**。下载、合轨、落盘全在 `domain/link-import.ts`，
 * 分开的理由是安全边界画在这儿：解析拿到的直链要原样交给
 * `pipeline/media.ts` 的四道闸，中间不能有一步「顺手就下了」。
 *
 * ---- 一条不能省事破掉的规矩：只取编号，其余全丢 ----
 *
 * 三支平台解析的形状是同一个，**必须保持**：从用户给的地址里 `match` 出编号
 * （BV 号 / 笔记 id / 视频号），然后**用写死的域名重新造一条请求**，
 * 绝不把用户那条 URL 整个拿去 `fetch`。
 *
 * 写下来是因为这条规矩现在靠的是三处各自的写法，没有任何东西守着 ——
 * 哪天有人觉得「直接 fetch 用户给的地址不是更省事」，功能一点都不会坏，
 * 坏掉的两样东西都不会当场显形：
 *
 * 1. **SSRF**：用户 URL 永不直接出网，是这一层唯一的防线（四道闸在下载那一层，
 *    够不着解析阶段发的这几个请求）。
 * 2. **用户的身份**：分享链接展开后带的是跟踪参数，不是装饰 ——
 *    B 站的 `vd_source` 是设备指纹、小红书的 `shareRedId` 编码了分享者的 red id、
 *    抖音的 `u_code`/`share_token` 同理，平台后台都能反查到「这是谁分享的」。
 *    现在的写法让这些参数**根本没有机会离开这台机器**：长链一个字节都不发出去，
 *    只有短链（`v.douyin.com/xxx`、`xhslink.com/xxx`、`b23.tv/xxx`）要跟一跳，
 *    而短链里除了那个码本来也没别的，那一跳的含义就是「有人点了一次这条分享链接」。
 *
 * 唯一带出去的票是小红书的 `xsec_token`（不带就取不到内容，见下面第 2 条）。
 *
 * 顺带记一句现在成立、以后别弄丢的事：**三支都不带用户的登录 cookie**
 * （抖音用服务器自己领的访客票，B 站和小红书是裸请求），所以平台那边
 * 没有账号可以关联。把登录态加进来是另一回事，代价写在 `config.ts` 的 `douyinCookies` 那栏。
 *
 * ---- 这些知识是从哪儿来的 ----
 *
 * 本机 `/root/Frame2Plan_API` 有一套跑通过的爬虫（Python 6255 行 + Node 5911 行），
 * 但它背着 cookie 账号池、第三方转码中转、腾讯视频 m3u8、ASR 字幕一整套
 * 跟 PopxTV 无关的东西。**这里一行代码都没搬，搬的是它验证过的知识**：
 * 打哪个接口、带什么头、拿不到时往哪儿回落。B 站挑轨那段的判断参考了
 * `/root/.codex/skills/bilibili-downloader/download.cjs`（本机最干净的一份实现）。
 *
 * ---- 2026-09-16 实测下来的四条结论 ----
 *
 * 1. **B 站不能用 yt-dlp**：`HTTP 412 Precondition Failed`，补 UA + Referer 仍然 412。
 *    官方 web 接口反而畅通（免 cookie），所以这一支是自己打 HTTP。
 *    免登录能到 1080P，靠 `try_look=1`（2026-10-13 补上，之前一直只拿到 480P），见 `resolveBilibili`。
 * 2. **小红书的链接必须带 `xsec_token`**：裸 explore 地址**照样回 HTTP 200**、
 *    网页也有九万多字节，只是 `noteDetailMap` 是空的 —— 不是报错，是返回空，
 *    看着像「这篇笔记没内容」，其实是没带票。App 分享菜单复制出来的链接自带它。
 *    空的形状见过两种（空数组和空对象），所以判「取不到」不能只判其中一种。
 * 3. **YouTube 在这台机器上是拦着的**：yt-dlp 四个 player_client
 *    （tv / android_vr / web_safari / ios）全部 `Sign in to confirm you're not a bot`，
 *    Frame2Plan 用的那个第三方中转回 `403 DATACENTER_NETWORK`（明说拒绝机房 IP）。
 *    它的两条出路是先 `LINK_PROXY`（换住宅出口）、再 `YOUTUBE_COOKIES`。
 * 4. **抖音免登录能下**，同日打通，见 `resolveDouyin`。
 *    这一条**推翻了当天早些时候写在这儿的判断** —— 那会儿把抖音和 YouTube
 *    归成了一类（「拦的是机房 IP 段」），六条路全试过全堵，于是以为只剩换出口或给 cookie。
 *    错在**那六条路一条都没做签名**：抖音对 `aweme/detail` 这类接口要求请求自带
 *    `a_bogus` 和 `x-secsdk-web-signature`，缺了就回 `Uifid Not Found`，
 *    而那句话长得很像「你没登录」。同一个线上机房出口带上签名当场 200。
 *    **别把 YouTube 那条结论外推到别的平台**，这就是外推错的现场。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { access, constants } from 'node:fs/promises'
import { config } from '../config.ts'
import { signRequest } from './douyin-sign.ts'
import { getIdentity, dropIdentity } from './douyin-identity.ts'

const execFileAsync = promisify(execFile)

/**
 * 一个真浏览器的 UA。
 *
 * 不是为了伪装成别人 —— B 站和小红书的 CDN 对**没有 UA 的请求**直接 403，
 * 而 Node 的 `fetch` 默认不发 UA。这一条是「让请求长得像个正常的浏览器请求」，
 * 不带任何身份，也不绕过任何登录。
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

/** B 站的 CDN 认 Referer，不带就是 403。Origin 一起带上，跟真浏览器一致 */
const BILI_HEADERS = {
  'user-agent': UA,
  referer: 'https://www.bilibili.com/',
  origin: 'https://www.bilibili.com',
}

const XHS_HEADERS = {
  'user-agent': UA,
  referer: 'https://www.xiaohongshu.com/',
}

/**
 * 抖音的短链跟随要**移动端 UA**。
 *
 * 2026-09-16 实测：桌面 UA 打 `www.douyin.com/video/…` 换来的是一页
 * `__ac_nonce` 反爬挑战（一段要在浏览器里跑的 JS），移动 UA 打
 * `iesdouyin.com/share/video/…` 则直接是正常页面。我们只用它跟一跳短链拿视频号，
 * 但那一跳也得长得像手机 —— 分享链接本来就是从手机上发出来的。
 */
const DY_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const DY_HEADERS = { 'user-agent': DY_UA }

export type Platform = 'bilibili' | 'xiaohongshu' | 'youtube' | 'douyin' | 'direct'

/**
 * 一条「要下的东西」。两种形态，`via` 分开：
 *
 * - `remote`：一条（或两条，dash 分轨）直链，交给四道闸去取。绝大多数走这条。
 * - `local`：已经躺在本地临时目录里的文件。只有 YouTube 是这样 ——
 *   它的取流得靠 yt-dlp 子进程，那个进程自己把文件下完了，
 *   我们再去「取一次直链」只是多一次可能失败的机会。
 */
export type LinkItem =
  | {
      via: 'remote'
      kind: 'image' | 'video'
      name: string
      url: string
      /** 只有 B 站 dash 有：纯音频轨，要 ffmpeg 合到画面上去 */
      audioUrl?: string
      /** 音频轨的上限。一小时的 192k 音轨就 86 MB，按音频那档 64 MB 收会把声音静默丢掉 */
      audioMaxBytes?: number
      /** 片长（秒）。B 站 dash 有，切分段时用 */
      seconds?: number
      headers?: Record<string, string>
      /** 这一条大概多大。交给下载那头封顶用，省得坏地址白下两百兆 */
      maxBytes?: number
      previewUrl?: string
      quality?: number
      /** `tooBig`：这一档连声音估下来超过 `LINK_MAX_BYTES`，列出来但不给选 */
      qualities?: { id: number; label: string; url: string; maxBytes?: number; tooBig?: boolean }[]
    }
  | { via: 'local'; kind: 'video'; name: string; path: string }
  /**
   * B 站多 P / 合集里**没点到的那几集**：解析时只列出来让人勾，不问播放地址（几十集就是几十发接口）。
   * 勾上了才在下载那一刻按 cid 现取（`biliPlayItem`），取法和清晰度规矩跟点到的那一集一模一样
   */
  | { via: 'bili'; kind: 'video'; name: string; key: Record<string, string>; cid: string; seconds?: number; previewUrl?: string }

/**
 * 默认勾不勾。`false` = 列出来但默认不选：B 站多 P / 合集只默认选链接里点到的那一集
 * （一套课几十 P，贴一条链接不该换来三十张卡），其余全都默认选
 */
export type Picked = { selected?: false }

/** 出处：素材卡上记着（来源平台、原链接、作者），发布到 TV Show 时提醒「含外站素材」用 */
export type LinkMeta = { url: string; author?: string; desc?: string }

export type LinkSource = {
  platform: Platform
  title: string
  items: (LinkItem & Picked)[]
  meta?: LinkMeta
  /** 有临时文件要收的时候留一手。调用方**必须**在 finally 里调它 */
  cleanup?: () => Promise<void>
}

/* ------------------------------------------------------------------ *
 * 平台识别与短链展开
 * ------------------------------------------------------------------ */

const HOSTS: Record<Exclude<Platform, 'direct'>, string[]> = {
  bilibili: ['bilibili.com', 'b23.tv', 'acg.tv'],
  xiaohongshu: ['xiaohongshu.com', 'xhslink.com'],
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  /*
   * `iesdouyin.com` 要跟 `douyin.com` 并列：抖音的分享短链
   * （`v.douyin.com/xxx`）跳的落点就在那个域上，不写进来的话
   * expandShort 会判成「跳到了站外」，把一条正常的分享链接拦死。
   */
  douyin: ['douyin.com', 'iesdouyin.com'],
}

/** `a.b.com` 算命中 `b.com`，`xb.com` 不算 —— 后缀比较必须卡在点上 */
function hostIn(host: string, roots: string[]): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  return roots.some((r) => h === r || h.endsWith('.' + r))
}

export function platformOf(u: URL): Platform {
  for (const [name, roots] of Object.entries(HOSTS)) {
    if (hostIn(u.hostname, roots)) return name as Platform
  }
  return 'direct'
}

/**
 * 短链跟一跳（`b23.tv` / `xhslink.com` / `v.douyin.com`）。
 *
 * **跟完之后必须重新验落点还在不在同一个平台的域名里。** 这不是洁癖：
 * 短链服务的重定向目标是对方说了算的，不校验就等于「用户给一条 b23.tv
 * 就能让服务器去打任意地址」——四道闸在下载那一层，解析这一层要自己守住。
 */
async function expandShort(u: URL, roots: string[], headers: Record<string, string>, landed?: (x: URL) => boolean): Promise<URL> {
  let cur = u
  for (let hop = 0; hop < 3; hop++) {
    /*
     * 落点已经看得见要的东西（视频号 / 笔记号）就停，不再去打那条长链：
     * 长链里是分享者的跟踪参数（B 站 buvid / mid / share_session_id，抖音 u_code / did / secuid），发出去不该；
     * 而且 B 站视频页本身对这台机器回 412，多打一发白挨一次拦（10-28 子 agent 查出来的）
     */
    if (hop > 0 && landed?.(cur)) return cur
    const r = await fetch(cur, {
      redirect: 'manual',
      headers,
      signal: AbortSignal.timeout(15_000),
    })
    if (r.status < 300 || r.status >= 400) return cur
    const loc = r.headers.get('location')
    if (!loc) return cur
    const next = new URL(loc, cur)
    if (!hostIn(next.hostname, roots)) {
      throw new Error(`这条短链跳到了站外（${next.hostname}），没跟过去`)
    }
    cur = next
  }
  return cur
}

/* ------------------------------------------------------------------ *
 * Bilibili
 * ------------------------------------------------------------------ */

/**
 * B 站访客票（buvid3 / buvid4）。不带它，这台机器打 `/x/web-interface/view` 回 **HTTP 412**（风控拦截页）——
 * 2026-10-28 实测：裸请求 412，先问 `/x/frontend/finger/spi` 领一张票带上当场 200。线上从 B 站导入在那之前一直是坏的。
 * 不用登录，票是给没登录的浏览器发的那种；领一次用 6 小时，被拦了重领。领不到就空着发（掉回原来的行为）
 */
let biliTicket: { cookie: string; at: number } | null = null
async function biliCookie(fresh = false): Promise<string> {
  if (!fresh && biliTicket && Date.now() - biliTicket.at < 6 * 3600_000) return biliTicket.cookie
  try {
    const r = await fetch('https://api.bilibili.com/x/frontend/finger/spi', { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10_000) })
    const d = (await r.json()) as any
    if (typeof d?.data?.b_3 === 'string' && d.data.b_3) {
      biliTicket = { cookie: `buvid3=${d.data.b_3}; buvid4=${encodeURIComponent(String(d.data.b_4 ?? ''))}`, at: Date.now() }
      return biliTicket.cookie
    }
  } catch { /* 领不到就不带 */ }
  return biliTicket?.cookie ?? ''
}

/** 打一发 B 站官方接口。`code !== 0` 时它的 `message` 就是给人看的中文，原样抛 */
async function biliApi(path: string, params: Record<string, string>): Promise<any> {
  const u = new URL(path, 'https://api.bilibili.com')
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  let r = await fetch(u, { headers: { ...BILI_HEADERS, cookie: await biliCookie() }, signal: AbortSignal.timeout(20_000) })
  // 412 = 风控拦了：多半是那张访客票过期 / 被拉黑了，换一张再试一次
  if (r.status === 412) r = await fetch(u, { headers: { ...BILI_HEADERS, cookie: await biliCookie(true) }, signal: AbortSignal.timeout(20_000) })
  if (r.status === 412) throw new Error('B 站把这台服务器的请求拦下了（HTTP 412 风控），过一会儿再试')
  if (!r.ok) throw new Error(`B 站接口回了 HTTP ${r.status}`)
  const d = (await r.json()) as any
  if (d?.code !== 0) throw new Error(`B 站说：${d?.message || '接口返回了 code ' + d?.code}`)
  return d.data
}

/**
 * 从 dash 的一堆轨里挑一条。
 *
 * **优先 H.264（`avc1`），哪怕它码率更高、文件更大。** 这一条不是随手定的：
 * 同一档清晰度 B 站会同时给 H.265 和 H.264 两条（2026-09-16 实测 852×480
 * 那一档，hev1 218 kbps / avc1 786 kbps）。H.265 省一半带宽，但
 * **浏览器的 `<video>` 放不出来** —— 素材卡最后是要在画布上播的，
 * 挑了小的那条等于下回来一段黑屏。
 *
 * 同编码里再按 `id`（清晰度档位）取最高，同档按 `bandwidth` 取最大。
 */
function pickTrack(tracks: any[], prefer: RegExp): any | null {
  if (!Array.isArray(tracks) || !tracks.length) return null
  const good = tracks.filter((t) => prefer.test(String(t?.codecs ?? '')))
  const pool = good.length ? good : tracks
  return pool.slice().sort((a, b) =>
    (Number(b?.id) || 0) - (Number(a?.id) || 0) ||
    (Number(b?.bandwidth) || 0) - (Number(a?.bandwidth) || 0),
  )[0]
}

/**
 * 一条链接最多下多少（画面 + 声音一起算）。**2026-10-13 用户拍板 2 GB**：
 * 1080P 约 1 小时 50 分、720P 约 5 小时。超过 500 MB 的会切成几段、画布再拼回整条
 * （切段在 `domain/link-import.ts`）。别写成 `2 << 30` —— 那在 JS 里是负数。
 */
export const LINK_MAX_BYTES = 2 * 1024 ** 3

/**
 * 按码率和时长估个字节数，给下载封顶用。估不出来就回 undefined，让默认上限接管。
 * **压在 `LINK_MAX_BYTES` 以内**：dash 轨走 `fetchRemoteToFile`，那条路上 `maxBytes` 是唯一的上限。
 */
function estBytes(bandwidth: unknown, seconds: unknown): number | undefined {
  const bw = Number(bandwidth) || 0
  const s = Number(seconds) || 0
  if (!bw || !s) return undefined
  // 放三倍余量：bandwidth 是平均值，实际峰值段会超
  return Math.min(Math.ceil((bw / 8) * s * 3), LINK_MAX_BYTES)
}

async function resolveBilibili(u: URL): Promise<LinkSource> {
  const full = hostIn(u.hostname, ['b23.tv', 'acg.tv'])
    ? await expandShort(u, HOSTS.bilibili, BILI_HEADERS, (x) => /\b(BV[0-9A-Za-z]{10})\b|\/av\d+/i.test(x.pathname))
    : u

  const bv = full.href.match(/\b(BV[0-9A-Za-z]{10})\b/)?.[1]
  const av = full.href.match(/\/av(\d+)/i)?.[1]
  if (!bv && !av) throw new Error('这条 B 站地址里找不到视频号（BV… 或 av…），换一条视频页地址试试')

  const key: Record<string, string> = bv ? { bvid: bv } : { aid: av! }
  const view = await biliApi('/x/web-interface/view', key)
  const title = String(view?.title ?? 'B 站视频').slice(0, 80)

  /*
   * 多 P 的视频：地址里带 `?p=2` 就是第 2 个分 P，不带就是第 1 个 —— **默认只勾这一个**。
   * 其余各 P（以及同一合集里的其它视频）列出来、默认不勾（10-28 起）：一套课程动辄几十 P，
   * 贴一条链接不该换来三十张卡和几个 G 的流量；可要整套的人原来只能一 P 一 P 地贴。
   * 没勾的那几集解析时不问播放地址，勾上了下载时再取（`via: 'bili'`）。
   */
  const pages: any[] = Array.isArray(view?.pages) ? view.pages : []
  const pno = Math.max(1, Number(full.searchParams.get('p')) || 1)
  const pidx = pages[pno - 1] ? pno - 1 : 0
  const page = pages[pidx]
  const cid = String(page?.cid ?? view?.cid ?? '')
  if (!cid) throw new Error('这条 B 站视频取不到分P编号（cid），可能是番剧或课程页，暂不支持')
  const pName = (i: number, p: any) => (pages.length > 1 && p?.part ? `${title} - P${i + 1} ${p.part}` : title).slice(0, 40)
  const meta: LinkMeta = {
    url: bv ? `https://www.bilibili.com/video/${bv}${pages.length > 1 ? `?p=${pidx + 1}` : ''}` : full.href,
    author: typeof view?.owner?.name === 'string' ? view.owner.name : undefined,
    desc: typeof view?.desc === 'string' && view.desc.trim() && view.desc.trim() !== '-' ? view.desc.trim().slice(0, 2000) : undefined,
  }
  const current = await biliPlayItem(key, cid, pName(pidx, page), Number(page?.duration ?? 0), view?.pic)
  const items: (LinkItem & Picked)[] = []
  if (pages.length > 1) {
    pages.slice(0, BILI_LIST_MAX).forEach((p, i) => items.push(i === pidx ? current : {
      via: 'bili', kind: 'video', name: pName(i, p), key, cid: String(p?.cid ?? ''), seconds: Number(p?.duration) || undefined,
      previewUrl: typeof p?.first_frame === 'string' ? p.first_frame : view?.pic, selected: false,
    }))
    if (pidx >= BILI_LIST_MAX) items.push(current)
  } else {
    // 合集（ugc_season）：同一合集里的其它视频，按合集里的顺序；每一集是个独立的 BV
    const eps: any[] = (Array.isArray(view?.ugc_season?.sections) ? view.ugc_season.sections : [])
      .flatMap((s: any) => (Array.isArray(s?.episodes) ? s.episodes : []))
    const mine = eps.findIndex((e) => (bv && e?.bvid === bv) || (!!av && String(e?.aid) === av))
    if (eps.length > 1 && mine >= 0) {
      eps.slice(0, BILI_LIST_MAX).forEach((e, i) => items.push(i === mine ? current : {
        via: 'bili', kind: 'video', name: String(e?.title || e?.arc?.title || `第 ${i + 1} 集`).slice(0, 40),
        key: e?.bvid ? { bvid: String(e.bvid) } : { aid: String(e?.aid) }, cid: String(e?.cid ?? ''),
        seconds: Number(e?.arc?.duration) || undefined, previewUrl: typeof e?.arc?.pic === 'string' ? e.arc.pic : undefined, selected: false,
      }))
      if (mine >= BILI_LIST_MAX) items.push(current)
    } else items.push(current)
  }
  return { platform: 'bilibili', title, items: items.filter((x) => x.via !== 'bili' || x.cid), meta }
}

/** 多 P / 合集最多列多少集（再多的勾选框也没人一个个点；整套几百集的要分几次） */
const BILI_LIST_MAX = 200

/**
 * 一集（一个 cid）的播放地址和清晰度清单。解析时点到的那一集当场取；多 P / 合集里勾上的其它集下载时再取。
 * `quality` 给了就要那一档，没有就明说（不静默降档，同 selectLinkItems）
 */
export async function biliPlayItem(key: Record<string, string>, cid: string, partName: string, pageSeconds: number, pic?: string): Promise<Extract<LinkItem, { via: 'remote' }>> {
  /*
   * `try_look=1` 是 B 站网页播放器给**没登录的人**用的那一档：带上它，
   * 免登录就能拿到 720P / 1080P；不带只有 480P 和 360P。yt-dlp 也是这么取的。
   * 2026-10-13 实测（BV1GJ411x7h7）：不带 dash 只有 32/16，带上是 80/64/32/16，
   * 1080P 那条 avc1 轨 Range 探到整片 69759161 字节，跟码率×时长估的 70008947 对得上 ——
   * 是整段，不是试看的一截。1080P 60 帧 / 高码率 / 4K 带上它也没有，那几档要大会员。
   *
   * 平台哪天不认这个参数了，退回不带它的那一发 —— 掉回 480P 也比整条取不到强。
   */
  const playParams = {
    ...key,
    cid,
    qn: '127',
    fnval: '4048',   // 请求所有可用 DASH 清晰度，实际权限由平台决定
    fnver: '0',
    fourk: '1',
  }
  const play = await biliApi('/x/player/playurl', { ...playParams, try_look: '1' })
    .catch(() => biliApi('/x/player/playurl', playParams))

  const seconds = Number(play?.dash?.duration ?? pageSeconds ?? 0)
  const a = pickTrack(play?.dash?.audio ?? [], /^mp4a/i)
  const tracks: any[] = (play?.dash?.video ?? []).filter((t: any) => t?.baseUrl || t?.base_url)
  const labels: Record<number, string> = { 6: '240P', 16: '360P', 32: '480P', 64: '720P', 74: '720P 60帧', 80: '1080P', 112: '1080P 高码率', 116: '1080P 60帧', 120: '4K', 125: 'HDR', 126: '杜比视界', 127: '8K' }
  const byId = [...new Set(tracks.map((t) => Number(t.id)))].sort((a, b) => b - a)
    .map((id) => pickTrack(tracks.filter((t) => Number(t.id) === id), /^avc1/i))
  /*
   * 一档连声音估下来多大，跟 `LINK_MAX_BYTES` 比。按平均码率算（实测跟实收差 0.4%），
   * 再留一成余量；估不出来（缺 bandwidth 或时长）就当放得下，交给下载时的硬顶。
   */
  const est = (t: any) => ((Number(t?.bandwidth) || 0) + (Number(a?.bandwidth) || 0)) / 8 * seconds
  const tooBig = (t: any) => est(t) * 1.1 > LINK_MAX_BYTES
  const qualities = byId.map((t) => ({
    id: Number(t.id), label: labels[Number(t.id)] || `${t.height || t.id}P`, url: String(t.baseUrl || t.base_url),
    maxBytes: estBytes(t.bandwidth, seconds), ...(tooBig(t) ? { tooBig: true } : {}),
  }))
  /*
   * 不点名要哪一档时（Agent / CLI 没传 quality），取**放得进上限的最高一档**：
   * 超了自动降一档，降到最低还超才报错（10-13 用户拍板）。点名要的档超了不降，
   * 在 selectLinkItems 那儿明说 —— 「不静默降档」那条照旧。
   */
  if (byId.length && byId.every(tooBig)) {
    const low = byId[byId.length - 1]
    throw new Error(`这条视频太长：最低一档（${labels[Number(low.id)] || low.id}）连声音也要约 ` +
      `${(est(low) / 1024 ** 3).toFixed(1)} GB，超过一条链接 ${LINK_MAX_BYTES / 1024 ** 3} GB 的上限`)
  }
  // 只有 H.265 的档不当默认，理由见 pickTrack
  const avc = byId.filter((t) => /^avc1/i.test(String(t?.codecs ?? '')))
  const pool = (avc.length ? avc : byId).filter((t) => !tooBig(t))
  const v = pool[0] ?? byId.find((t) => !tooBig(t))

  if (v?.baseUrl || v?.base_url) {
    return {
      via: 'remote',
      kind: 'video',
      name: partName.slice(0, 40),
      url: String(v.baseUrl || v.base_url),
      audioUrl: a?.baseUrl || a?.base_url || undefined,
      audioMaxBytes: estBytes(a?.bandwidth, seconds),
      seconds: seconds || undefined,
      quality: Number(v.id),
      qualities,
      previewUrl: pic,
      headers: BILI_HEADERS,
      maxBytes: estBytes(v.bandwidth, seconds),
    }
  }

  /*
   * 没有 dash 就回落到 `durl`（老的整段 flv/mp4）。分段的只取第一段 ——
   * 多段拼接要 ffmpeg concat，而会走到这一支的基本是很老的视频，
   * 为它做拼接不如把「这条取不到」说清楚。
   */
  const durl: any[] = Array.isArray(play?.durl) ? play.durl : []
  if (durl[0]?.url) {
    if (durl.length > 1) {
      throw new Error(`这条 B 站视频是分成 ${durl.length} 段的老格式，还拼不了。换一条新一点的视频试试`)
    }
    return {
      via: 'remote',
      kind: 'video',
      name: partName.slice(0, 40),
      url: String(durl[0].url),
      quality: Number(play.quality),
      qualities: [{ id: Number(play.quality), label: labels[Number(play.quality)] || `${play.quality}`, url: String(durl[0].url) }],
      previewUrl: pic,
      headers: BILI_HEADERS,
      maxBytes: Number(durl[0].size) ? Math.ceil(Number(durl[0].size) * 1.2) : undefined,
    }
  }

  throw new Error('这条 B 站视频取不到可下的画面流，可能是大会员限定或已下架')
}

/* ------------------------------------------------------------------ *
 * 小红书
 * ------------------------------------------------------------------ */

/**
 * 从笔记页里挖出 `window.__INITIAL_STATE__`。
 *
 * 两个坑，都踩过：
 *
 * 1. **那段 JSON 里有裸的 `undefined`**（他们的 SSR 直接把 JS 值印出来了，
 *    不是合法 JSON）。不换成 `null`，`JSON.parse` 当场就炸。
 * 2. **`noteDetailMap` 是空的而不是报错**，当链接没带 `xsec_token` 的时候。
 *    2026-09-16 两次实测见过两种形状：空数组、空对象（`{}`，`Object.keys` 为 0），
 *    所以下面那句判断两种都得挡住，只判 `Array.isArray` 会漏掉后一种。
 *    所以「解析出来是空的」要翻译成「你的链接缺票」，不能说「这篇笔记没内容」。
 */
function digInitialState(html: string): any {
  const m = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})\s*<\/script>/)
  if (!m) return null
  try {
    return JSON.parse(m[1]!.replace(/\bundefined\b/g, 'null'))
  } catch {
    return null
  }
}

async function resolveXiaohongshu(u: URL): Promise<LinkSource> {
  const full = hostIn(u.hostname, ['xhslink.com'])
    ? await expandShort(u, HOSTS.xiaohongshu, XHS_HEADERS)
    : u

  const id = full.pathname.match(/\/(?:explore|discovery\/item|item)\/([0-9a-f]{12,32})/i)?.[1]
  if (!id) throw new Error('这条小红书地址里找不到笔记编号，要的是笔记详情页的地址')

  const token = full.searchParams.get('xsec_token')
  if (!token) {
    throw new Error(
      '这条小红书链接缺 xsec_token，取不到内容。' +
      '请在小红书 App 里点笔记右上角「分享 → 复制链接」，那样复制出来的地址自带它。',
    )
  }

  const page = new URL(`https://www.xiaohongshu.com/explore/${id}`)
  page.searchParams.set('xsec_token', token)
  page.searchParams.set('xsec_source', full.searchParams.get('xsec_source') || 'pc_feed')

  const r = await fetch(page, { headers: XHS_HEADERS, signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`小红书回了 HTTP ${r.status}`)
  let state = digInitialState(await r.text())

  const map = state?.note?.noteDetailMap
  // 空数组就是「票不对」那一种。上面那段注释写了为什么不能照字面报「没内容」
  let note = map && !Array.isArray(map) ? (map[id]?.note ?? null) : null
  // PC 分享页可能 200 跳登录页，移动端公开分享页仍包含同一笔记。
  // 只用编号和必需的票构造 URL；不携带分享者追踪参数，也不使用登录 cookie。
  if (!note) {
    const mobile = new URL(`https://www.xiaohongshu.com/discovery/item/${id}`)
    mobile.search = page.search
    const response = await fetch(mobile, {
      headers: { ...XHS_HEADERS, 'user-agent': DY_UA }, signal: AbortSignal.timeout(20_000),
    })
    if (response.ok) {
      state = digInitialState(await response.text())
      const candidate = state?.noteData?.data?.noteData
      if (candidate?.noteId === id) note = candidate
    }
  }
  if (!note) {
    throw new Error('这条小红书笔记解析不出内容：可能是 xsec_token 过期了（它有时效），重新从 App 复制一次链接试试')
  }

  const title = String(note?.title || note?.desc || '小红书笔记').slice(0, 80).trim() || '小红书笔记'
  const meta: LinkMeta = {
    url: `https://www.xiaohongshu.com/explore/${id}`,
    author: typeof note?.user?.nickname === 'string' ? note.user.nickname : typeof note?.user?.nickName === 'string' ? note.user.nickName : undefined,
    desc: typeof note?.desc === 'string' && note.desc.trim() ? note.desc.trim().slice(0, 2000) : undefined,
  }

  return { platform: 'xiaohongshu', title, items: xiaohongshuItems(note, title), meta }
}

/** 一条视频的不同编码/码率是同一素材；图集中的实况视频则是独立可选项。 */
export function xiaohongshuItems(note: any, title: string): LinkItem[] {
  const items: LinkItem[] = []
  const seen = new Set<string>()
  const add = (kind: 'image' | 'video', url: unknown, previewUrl?: string, size?: unknown) => {
    if (typeof url !== 'string' || !/^https?:\/\//.test(url) || seen.has(url)) return
    seen.add(url)
    items.push({ via: 'remote', kind, name: `${title.slice(0, 32)} ${items.length + 1}`,
      url, previewUrl: kind === 'image' ? url : previewUrl, headers: XHS_HEADERS,
      maxBytes: Number(size) > 0 ? Math.ceil(Number(size) * 1.2) : undefined })
  }
  const video = (v: any, poster?: string) => {
    const streams = v?.media?.stream ?? v?.stream ?? {}
    const variants = ['h264', 'h265', 'av1'].map((k) => streams[k]).find((x) => Array.isArray(x) && x.length)
    const pick = variants?.[0]
    add('video', pick?.masterUrl || v?.masterUrl || v?.url, poster, pick?.size || v?.size)
  }
  const list: any[] = Array.isArray(note?.imageList) ? note.imageList : []
  const poster = list[0]?.urlDefault || list[0]?.urlPre || list[0]?.url
  if (note?.video) video(note.video, poster)
  // 部分多视频笔记独立列出 videoList；同一视频重复出现只保留一次。
  for (const v of Array.isArray(note?.videoList) ? note.videoList : []) video(v, v?.cover?.url || poster)
  for (const im of list) {
    const url = im?.urlDefault || im?.urlPre || im?.url || im?.infoList?.find((i: any) => i?.url)?.url
    // 普通视频笔记的 imageList 是封面，不作为额外图片导入。
    if (String(note?.type) !== 'video') add('image', url)
    if (im?.stream) video({ stream: im.stream }, url)
    if (im?.video) video(im.video, url)
  }
  if (!items.length) throw new Error('这条小红书笔记里没有可下载的图片或视频')
  return items
}

/* ------------------------------------------------------------------ *
 * YouTube
 * ------------------------------------------------------------------ */

/** 按「本机哪儿可能已经有一份」的顺序找 yt-dlp。找不到就 null */
async function findYtdlp(): Promise<string | null> {
  const cands = [
    config.linkImport.ytdlpBin,
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
    '/root/Frame2Plan_API/tools/yt-dlp-nightly',
  ].filter(Boolean) as string[]
  for (const c of cands) {
    try {
      await access(c, constants.X_OK)
      return c
    } catch { /* 下一个 */ }
  }
  return null
}

/**
 * 跑一趟 yt-dlp，把视频下进一个临时目录。
 *
 * YouTube 和抖音共用这一段。抽出来不是为了省那二十行，是因为里面有三件
 * **写岔了不会当场报错**的事：二进制去哪几个位置找、临时目录谁负责收、
 * 下完之后 `.part` 残片算不算数。两边各抄一遍，迟早各错各的。
 *
 * 平台专属的只有两样，留给调用方：
 *
 * - **拼哪条页面地址**。一律用各家的号自己拼，**不把用户原样的 URL 递给子进程** ——
 *   那是一个会去网上取东西的外部程序，喂给它的地址应该是我们构造的。
 * - **被风控拒的时候说哪句中文**。两家拒绝的措辞不一样，判断也就不一样；
 *   回 null 表示「这不是风控，是别的毛病」，那就把 yt-dlp 的原话带出去。
 */
async function runYtdlp(
  what: string,
  pageUrl: string,
  cookies: string,
  translate: (raw: string) => string | null,
): Promise<{ dir: string; file: string; cleanup: () => Promise<void> }> {
  const bin = await findYtdlp()
  if (!bin) {
    throw new Error(
      `${what} 这一支要靠 yt-dlp，这台机器上没找到它。` +
      '把可执行文件路径写进环境变量 YTDLP_BIN 再试。',
    )
  }

  const dir = await mkdtemp(join(tmpdir(), 'popxtv-yt-'))
  const cleanup = () => rm(dir, { recursive: true, force: true }).catch(() => {})
  try {
    const args = [
      '--no-playlist',
      '--no-warnings',
      '--max-filesize', '200M',
      // 优先 mp4 容器 + H.264：理由和 B 站挑 avc1 一样，素材卡要在浏览器里播
      '-f', 'bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b',
      '--merge-output-format', 'mp4',
      '-o', join(dir, '%(title).60s.%(ext)s'),
    ]
    if (cookies) args.push('--cookies', cookies)
    /*
     * 代理放在 cookie **后面**只是为了读起来顺，两者互不影响、可以只配一个。
     * 真要只配一个，先配这个 —— 拦住我们的首先是机房 IP 段，见 `config.linkImport.proxy`。
     */
    if (config.linkImport.proxy) args.push('--proxy', config.linkImport.proxy)
    args.push(pageUrl)

    try {
      await execFileAsync(bin, args, { timeout: 10 * 60_000, maxBuffer: 8 << 20 })
    } catch (err) {
      const raw = String((err as any)?.stderr || (err as Error)?.message || err)
      throw new Error(
        translate(raw) ??
        `yt-dlp 没能下下来：${raw.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)}`,
      )
    }

    const files = (await readdir(dir)).filter((f) => !f.endsWith('.part'))
    if (!files.length) {
      throw new Error('yt-dlp 跑完了但没留下文件，可能是超过了 200 MB 上限')
    }
    return { dir, file: files[0]!, cleanup }
  } catch (err) {
    await cleanup()
    throw err
  }
}

/** yt-dlp 下完的那个文件 → 一条 LinkSource。两支共用，省得各写一遍截名字 */
const withMeta = (meta: LinkMeta, src: LinkSource): LinkSource => ({ ...src, meta })

function ytdlpSource(platform: Platform, got: { dir: string; file: string; cleanup: () => Promise<void> }): LinkSource {
  const base = got.file.replace(/\.[^.]+$/, '')
  return {
    platform,
    title: base,
    items: [{ via: 'local', kind: 'video', name: base.slice(0, 40), path: join(got.dir, got.file) }],
    cleanup: got.cleanup,
  }
}

/**
 * YouTube 这一支**下到本地临时文件**，不走「解析出直链再自己下」。
 *
 * 理由：YouTube 的直链带着 IP 绑定和 n 参数节流，拿到手再自己去取
 * 只是多一次会失败的机会 —— 而这条路本来就已经够脆了（见文件头第 3 条）。
 * yt-dlp 自己下完的文件是确定能用的。
 */
async function resolveYoutube(u: URL): Promise<LinkSource> {
  // 只从用户地址里取**视频号**，再用它拼一条我们自己的地址交给 yt-dlp
  const vid = u.hostname.toLowerCase().endsWith('youtu.be')
    ? u.pathname.slice(1).split('/')[0]
    : u.searchParams.get('v') || u.pathname.match(/\/(?:shorts|embed|live)\/([\w-]{6,})/)?.[1]
  if (!vid || !/^[\w-]{6,20}$/.test(vid)) {
    throw new Error('这条 YouTube 地址里找不到视频号，要的是 watch?v=… 或 youtu.be/… 那种')
  }

  const meta: LinkMeta = { url: `https://www.youtube.com/watch?v=${vid}` }
  return withMeta(meta, ytdlpSource('youtube', await runYtdlp(
    'YouTube',
    `https://www.youtube.com/watch?v=${vid}`,
    config.linkImport.youtubeCookies,
    // 机房 IP 被拦是这台机器上的**常态**，单独翻译一句，别让人对着英文堆猜。
    // 403 也算这一类：2026-09-16 实测这台机器上拿到的正是
    // `unable to download video data: HTTP Error 403: Forbidden` ——
    // 跟那句英文的 bot 提示是同一件事的两种说法，别让人对着 403 去查防火墙
    (raw) => /confirm you'?re not a bot|Sign in to confirm|HTTP Error 403/i.test(raw)
      ? 'YouTube 判定这台服务器是机器人 —— 拦的首先是机房 IP 段（这台机器出网就是机房 IP）。' +
        '两条出路，先试第一条：① 把一个住宅出口的代理地址写进环境变量 LINK_PROXY' +
        '（http:// 或 socks5:// 都行，这条真的不用登录）；' +
        '② 把一个 Netscape 格式的 cookie 文件路径写进 YOUTUBE_COOKIES。'
      : null,
  )))
}

/* ------------------------------------------------------------------ *
 * 抖音
 * ------------------------------------------------------------------ */

/**
 * 每一发抖音 web 接口都要带的那一堆参数。
 *
 * 这些值会被平台拿去和 UA 比对，所以**要和 `douyin-identity.ts` 里那条 UA 自洽** ——
 * 一条 query 里写着 Chrome 130、请求头里却是别的版本，那是浏览器里不可能出现的组合。
 * `version_code` / `version_name` 是抖音 web 端自己的版本号，落后太多它会拒；
 * 哪天真拒了就去浏览器里抄一份新的，那是抄数不是改代码。
 */
const DY_BASE_PARAMS: Record<string, string> = {
  device_platform: 'webapp', aid: '6383', channel: 'channel_pc_web', pc_client_type: '1',
  version_code: '290100', version_name: '29.1.0', cookie_enabled: 'true',
  screen_width: '1920', screen_height: '1080',
  browser_language: 'zh-CN', browser_platform: 'Win32', browser_name: 'Chrome',
  browser_version: '130.0.0.0', browser_online: 'true',
  engine_name: 'Blink', engine_version: '130.0.0.0',
  os_name: 'Windows', os_version: '10', cpu_core_num: '12', device_memory: '8',
  platform: 'PC', downlink: '10', effective_type: '4g', round_trip_time: '0',
  update_version_code: '170400',
}

const dyCookieHeader = (jar: Record<string, string>) =>
  Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ')

/**
 * 打 `aweme/detail`，把一条视频的元数据拿回来。
 *
 * 这个接口是抖音**签名保护**的那一批之一，所以请求要自带 uifid 和两道签名，
 * 全在 `douyin-sign.ts` / `douyin-identity.ts` 里办。缺任何一样都回
 * `403 Blocked by ArgusSecurityPlugin Uifid Not Found`。
 *
 * 票会过期，过期的症状和「一开始就没票」一模一样。所以 403 要**丢票重铸再来一次** ——
 * 但只来一次：第二次还 403 就是别的原因了（比如抖音换了盐），
 * 无限重试只会把它变成一串开浏览器。
 */
async function douyinDetail(id: string, retry = true): Promise<any> {
  const who = await getIdentity()
  const { query, headers } = signRequest({ ...DY_BASE_PARAMS, aweme_id: id }, who.uifid, who.userAgent)

  const res = await fetch(`https://www.douyin.com/aweme/v1/web/aweme/detail/?${query}`, {
    headers: {
      ...headers,
      'user-agent': who.userAgent,
      referer: `https://www.douyin.com/video/${id}`,
      'accept-language': 'zh-CN,zh;q=0.9',
      cookie: dyCookieHeader(who.cookies),
    },
    signal: AbortSignal.timeout(20_000),
  })
  const text = await res.text()

  if (retry && (res.status === 403 || /Uifid Not Found|Signature Not Found/i.test(text))) {
    await dropIdentity()
    return douyinDetail(id, false)
  }
  if (!res.ok) throw new Error(`抖音接口回了 HTTP ${res.status}`)

  let json: any
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('抖音接口没回 JSON，多半是被风控挡了一页挑战脚本')
  }
  const detail = json?.aweme_detail
  if (!detail) throw new Error('抖音没给这条内容的数据，可能已删除、设了私密或仅粉丝可见')
  return detail
}

/** 一串候选地址里挑一条能用的。抖音同一个资源会给好几条 CDN 域，取第一条非空的就行 */
const dyFirstUrl = (list: unknown): string =>
  (Array.isArray(list) ? list : []).map(String).find((x) => /^https?:\/\//.test(x)) ?? ''

/**
 * 抖音。**免登录能下**，2026-09-16 打通，不需要 cookie、不需要换出口。
 *
 * 之前六条路全军覆没（裸接口 / 桌面页 / 移动分享页 / 老接口 / yt-dlp / 无头浏览器），
 * 而它们的共同点是**一条都没做签名** —— 那才是真正的堵点，不是登录态，也不是机房 IP
 * （同一个线上机房出口，带上签名当场 200）。算法和证据在 `douyin-sign.ts`。
 *
 * 这一支不用 yt-dlp：接口直接给播放地址，我们照 B 站那样把直链交给四道闸下载，
 * 少一个外部二进制依赖。图集和视频都认 —— 抖音的图文帖和小红书一个形状。
 */
const images0 = (detail: any) => Array.isArray(detail?.images) && detail.images.length > 0

async function resolveDouyin(u: URL): Promise<LinkSource> {
  /*
   * 分享短链（`v.douyin.com/xxx`）里没有视频号，得先跟一跳。
   * 判据用「路径里有没有视频号」而不是「域名是不是 v.douyin.com」——
   * 抖音的短链域名不止一个，而「已经能看见号了就不用跳」这件事是确定的。
   */
  const idIn = (x: URL) => x.pathname.match(/\/(?:video|share\/video|note|share\/note)\/(\d{6,25})/)?.[1]
  const full = idIn(u) ? u : await expandShort(u, HOSTS.douyin, DY_HEADERS, (x) => !!idIn(x))
  const id = idIn(full)
  if (!id) {
    throw new Error(
      '这条抖音地址里找不到视频号。要的是 App 里「分享 → 复制链接」出来的那条' +
      '（v.douyin.com/… 开头的整段话直接粘进来就行）',
    )
  }

  const detail = await douyinDetail(id)
  const title = String(detail?.desc || '抖音视频').replace(/\s+/g, ' ').trim().slice(0, 80) || '抖音视频'
  const meta: LinkMeta = {
    url: `https://www.douyin.com/${images0(detail) ? 'note' : 'video'}/${id}`,
    author: typeof detail?.author?.nickname === 'string' ? detail.author.nickname : undefined,
    desc: typeof detail?.desc === 'string' && detail.desc.trim() ? detail.desc.trim().slice(0, 2000) : undefined,
  }
  // 播放地址认 Referer，不带是 403；cookie 不带，那是给接口的不是给 CDN 的
  const headers = { 'user-agent': (await getIdentity()).userAgent, referer: 'https://www.douyin.com/' }

  /*
   * 图文帖：`images` 非空就按图集下，一张图一张卡，跟小红书那支一个形状。
   * 判它而不是判 `aweme_type`，理由和小红书一样 —— 数据在不在是确定的，
   * 类型枚举是平台自己的分类，会变。
   */
  const images: any[] = Array.isArray(detail?.images) ? detail.images : []
  if (images.length) {
    const items: LinkItem[] = images.map((img, i) => ({
      via: 'remote' as const,
      kind: 'image' as const,
      name: (images.length > 1 ? `${title.slice(0, 34)} - ${i + 1}` : title).slice(0, 40),
      url: dyFirstUrl(img?.url_list),
      headers,
    })).filter((x) => x.url)
    if (!items.length) throw new Error('这条抖音图文取不到可下的图片地址')
    return { platform: 'douyin', title, items, meta }
  }

  const video = detail?.video ?? {}
  // `play_addr` 是常规清晰度；取不到就从码率清单里挑第一条，那是同一份东西的另一种给法
  const url = dyFirstUrl(video?.play_addr?.url_list) ||
    dyFirstUrl(video?.bit_rate?.[0]?.play_addr?.url_list)
  if (!url) throw new Error('这条抖音视频取不到可下的画面流，可能是直播回放或已下架')

  const size = Number(video?.play_addr?.data_size) || 0
  return {
    platform: 'douyin',
    title,
    meta,
    items: [{
      via: 'remote',
      kind: 'video',
      name: title.slice(0, 40),
      url,
      headers,
      // 留两成余量：这个数是平台报的，实收比它多一点点是常事
      maxBytes: size ? Math.ceil(size * 1.2) : undefined,
    }],
  }
}

/* ------------------------------------------------------------------ *
 * 入口
 * ------------------------------------------------------------------ */

/**
 * 认平台，解析出「该下哪几个文件」。
 *
 * **认不出平台的一律当裸直链**，原样交给四道闸 —— 那条路上
 * `fetchRemoteMedia` 会按魔数判它到底是不是媒体，判不出就拒。
 * 这意味着「贴一条图片地址进来」也是这个入口支持的用法，不是漏网。
 */
/**
 * 从用户粘进来的**一整段话**里把那条链接捞出来。
 *
 * App 的「分享 → 复制链接」给的从来不是一条干净的 URL，是一段带文案的话：
 *
 *   89 复制本条信息，打开【小红书】App查看精彩内容！😆 xxx 😆 http://xhslink.com/a/AbCdEf
 *   7.92 XPa:/ i@f.WN 复制打开抖音，看看【某某的作品】 https://v.douyin.com/AbCdEf/
 *   【某某视频】 https://b23.tv/AbCdEf
 *
 * 让用户自己从里面把链接抠出来再粘，是把我们两行就能干的活推给他 ——
 * 而且**手机上抠不准**，这才是真要命的地方。
 *
 * 字符集照 RFC 3986 那一套，所以撞上中文、emoji、全角标点会自己停 ——
 * **不能靠「链接后面有个空格」断句**，真实的分享文案里经常没有。
 */
/**
 * 一段话里**几条**链接（10-28 起一张链接卡能一次贴一批）：按每条地址出现的位置切成几段，每段原样交给 resolveLink ——
 * 那边先整条试、再从段里捞，所以路径带中文的直链、带表情的分享文案，单独一条时怎么认，混在一批里还是怎么认。
 * 同一条地址贴了两遍只算一次。只有一条地址（或一条都没有）就原样回一段，行为跟原来一字不差
 */
export function splitLinks(raw: string): string[] {
  const text = String(raw ?? '')
  const starts = [...text.matchAll(/https?:\/\//g)].map((m) => m.index!)
  if (starts.length <= 1) return text.trim() ? [text.trim()] : []
  const out: string[] = []
  const seen = new Set<string>()
  starts.forEach((at, i) => {
    // 头一段把前面的文案带上（「复制打开抖音…」那一截），后面几段从各自的地址起
    const seg = text.slice(i === 0 ? 0 : at, starts[i + 1] ?? text.length).trim()
    const url = pickUrl(text.slice(at, starts[i + 1] ?? text.length))
    if (!url || seen.has(url)) return
    seen.add(url)
    out.push(seg)
  })
  return out
}

function pickUrl(raw: string): string | null {
  const m = raw.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/)
  if (!m) return null
  /*
   * 句读不是地址的一部分：「…看看 https://x.com/a。」尾巴上那个点要剥掉。
   * 只剥这几个半角标点，**不剥 = 号** —— 小红书的 xsec_token 是 base64，
   * 结尾常常正好是一个等号，剥掉换来的是一句「token 过期了」。
   */
  return m[0].replace(/[.,;:!?]+$/, '')
}

export async function resolveLink(raw: string, previewOnly = false): Promise<LinkSource> {
  let u: URL
  try {
    /*
     * **先按「整条就是地址」试一次。** 这一步不能省，也不能让下面的正则取代：
     * 路径里带中文的直链（`https://example.com/图片.jpg`）是合法地址，
     * 而 pickUrl 的字符集撞上中文就停，会把它截成半条。
     * 先整条试、失败了才去一段话里捞 —— 对原来那些干净地址，行为一个字没变。
     */
    /*
     * 中间带空白的不是一条地址：「https://b23.tv/xx 【标题】」这种链接在前、文字在后的贴法，
     * `new URL` 会把后面那截编进路径 / 参数里照收（小红书的票变成「…=+复制后打开…」），然后报找不到视频号。交给下面去捞
     */
    if (/\s/.test(raw.trim())) throw new Error('not a bare url')
    u = new URL(raw.trim())
  } catch {
    const picked = pickUrl(raw)
    if (!picked) {
      throw new Error(
        /[一-鿿]/.test(raw)
          ? '这段文字里没找到链接。App 分享出来的那整段话可以直接粘进来，但里面得有一条 http:// 或 https:// 开头的地址'
          : `这不是一条完整的网址：${raw.slice(0, 120)}。要带 https:// 开头`,
      )
    }
    try {
      u = new URL(picked)
    } catch {
      throw new Error(`从这段文字里捞出来的这条地址不合法：${picked.slice(0, 120)}`)
    }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`只收 http / https 的地址，这条是 ${u.protocol.replace(':', '')}`)
  }

  switch (platformOf(u)) {
    case 'bilibili': return resolveBilibili(u)
    case 'xiaohongshu': return resolveXiaohongshu(u)
    case 'youtube': return previewOnly ? { platform: 'youtube', title: 'YouTube 视频', items: [], meta: { url: u.href } } : resolveYoutube(u)
    case 'douyin': return resolveDouyin(u)
    default: return {
      platform: 'direct',
      meta: { url: u.href },
      title: decodeURIComponent(u.pathname.split('/').pop() || '') || u.hostname,
      items: [{
        via: 'remote',
        kind: 'image',   // 只是个占位：真正算数的是下载时按魔数认出来的那一个
        name: (decodeURIComponent(u.pathname.split('/').pop() || '') || u.hostname).slice(0, 40),
        url: u.href,
      }],
    }
  }
}
