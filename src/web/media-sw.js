/*
 * 媒体请求的 Service Worker（2026-10-22，GET /media-sw.js 发出去，web/chrome.ts 里注册）。
 * 为什么要它：公网入口按「同一 IP 同时在途的请求」限 100 个，过线回它自己的 429 页；一张一百多张卡的画布一开就过，
 * 同一个出口 IP 后面的人还共用这 100 个。来龙去脉在 server.ts 的 mayOffload。
 *
 * 只管本站 /media/ 底下的图、视频、音频，做两件事：
 *  1. 改成 cors 模式再要（带 _sw=1），服务端据此 302 到云存储，字节不再从部署入口过。
 *     cors 拿回来的跨域响应是干净的 —— 页面上不带 crossorigin 的 <img> / <video> 照样能画进 canvas 导出（截帧、旋转、拆图）。
 *     视频的每一段 Range 都先回服务端拿一次新的跳转，所以签名一小时过期也不会播到一半断。
 *  2. 图片排队：一个浏览器所有标签页合起来同时最多 16 个，入口回 429 就退避重试。
 *     画布一次发一百多张时，从入口过的永远只有这十几个、每个只是一次几毫秒的跳转。
 *
 * 云上那份取不到（网络、跨域、签名不认）就带 _sw=0 再要一次，服务端照旧转发 —— 分流坏了不能把图弄没。
 * 别的请求（页面、接口、下载、HLS、页面里 fetch 拿的字节）一律不碰，让浏览器自己发。
 *
 * 要整个撤掉：把这个文件换成只有 install 里 skipWaiting、activate 里 self.registration.unregister() 的版本发布，
 * 浏览器下次查更新就自己卸了（chrome.ts 里的注册那行同时删掉，不然卸完又装回来）。
 */
const MAX = 16
let active = 0
const waiting = []
const take = () => (active < MAX ? (active++, Promise.resolve()) : new Promise((go) => waiting.push(go)))
const give = () => {
  const next = waiting.shift()
  if (next) next()
  else active--
}
const sleep = (ms) => new Promise((go) => setTimeout(go, ms))

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const kind = req.destination
  if (kind !== 'image' && kind !== 'video' && kind !== 'audio') return
  const url = new URL(req.url)
  if (url.origin !== location.origin || !url.pathname.startsWith('/media/') || url.pathname.includes('/hls/')) return
  if (url.searchParams.has('download') || url.searchParams.has('ms') || url.searchParams.has('_sw')) return
  // 视频、音频不排队：一页就那么几条，排在一百张图后面会让播放卡住
  e.respondWith(get(req, url, kind === 'image'))
})

async function get(req, url, queued) {
  if (queued) await take()
  try {
    return await viaCloud(req, url)
  } finally {
    // fetch 一拿到响应头就让位：入口那一跳早就结束了，后面是正文从云上流过来，不占入口
    if (queued) give()
  }
}

async function viaCloud(req, url) {
  const headers = {}
  const range = req.headers.get('range')
  if (range) headers.range = range
  const ask = (sw) => {
    const u = new URL(url)
    u.searchParams.set('_sw', sw)
    return fetch(u, { mode: 'cors', credentials: 'same-origin', headers })
  }
  for (let i = 0; ; i++) {
    let r
    try {
      r = await ask('1')
    } catch {
      return ask('0')
    }
    if (r.status === 429 && i < 5) {
      await sleep(300 * 2 ** i + Math.random() * 300)
      continue
    }
    // 跳到云上之后才失败的，退回服务端转发；服务端自己回的错（404、415）原样交回去，页面上那些兜底照常认
    if (r.redirected && !r.ok) return ask('0')
    return r
  }
}
