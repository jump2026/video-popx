/**
 * 手机档上「点最近项目 → 画布出来」到底慢在哪（用户 2026-08-30 报的「反应延迟还是大」）。
 *
 * 量三段：HTML 本身多大 / 多久到手、页面里那些请求各花多久、
 * 从导航开始到画布上真的画出第一张卡是多少毫秒。
 * 会话 id 只进参数，不进 stdout（同 ab-run.ts）。
 *
 *   DATA_DIR=/tmp/mtest PORT=8921 node scripts/probe-mob-open.ts
 */
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'

const dir = process.env.DATA_DIR ?? 'data'
const base = process.env.BASE ?? `http://127.0.0.1:${process.env.PORT ?? '8921'}`
const db = new DatabaseSync(`${dir}/popxtv.db`, { readOnly: true })
const row = db.prepare(
  'SELECT s.id FROM sessions s JOIN users u ON u.sub = s.sub'
  + ' WHERE u.role = ? AND s.expiresAt > ? ORDER BY s.expiresAt DESC LIMIT 1',
).get('owner', Date.now()) as { id?: string } | undefined
if (!row?.id) { console.error('没有可用的 owner 会话'); process.exit(1) }
const film = (db.prepare('SELECT id,title FROM films ORDER BY updatedAt DESC LIMIT 1').get() as
  { id: string; title: string })
console.log('片子', film.title)

// 一、HTML 有多大、多久到手（不经浏览器，纯服务端）
for (const enc of ['identity', 'br', 'gzip']) {
  const t0 = Date.now()
  const rr = await fetch(`${base}/canvas?film=${film.id}`, {
    headers: { cookie: `pop_sid=${row.id}`, 'accept-encoding': enc },
  })
  await rr.arrayBuffer()
  // fetch 会自动解压，所以量的是**响应头里的长度**，不是解出来的字节数
  console.log(`  ${enc}: 头里 content-length ${rr.headers.get('content-length')}`
    + `  编码 ${rr.headers.get('content-encoding') ?? '（没压）'}  ${Date.now() - t0} ms`
    + `  etag ${rr.headers.get('etag') ?? '无'}`)
}
{
  const t0 = Date.now()
  const first = await fetch(`${base}/canvas?film=${film.id}`, {
    headers: { cookie: `pop_sid=${row.id}`, 'accept-encoding': 'br' },
  })
  await first.arrayBuffer()
  const tag = first.headers.get('etag') ?? ''
  const rr = await fetch(`${base}/canvas?film=${film.id}`, {
    headers: { cookie: `pop_sid=${row.id}`, 'accept-encoding': 'br', 'if-none-match': tag },
  })
  await rr.arrayBuffer()
  console.log(`  拿着上一次的 etag 再来一发: HTTP ${rr.status}（${Date.now() - t0} ms）`)
}

// 二、浏览器里跑一遍，读 performance
/* 第一张卡什么时候画出来的：用 MutationObserver 打点，导航前就装上 */
const PRE = `(()=>{if(window.__fc)return '已在';window.__fc=1;
  const o=new MutationObserver(()=>{const n=document.querySelector('#stage .node');
    if(n){window.__firstCardAt=Math.round(performance.now());o.disconnect()}});
  document.addEventListener('DOMContentLoaded',()=>o.observe(document.body,{childList:1,subtree:1}));
  return '装上了'})()`

const probe = `JSON.stringify((()=>{
  const n=performance.getEntriesByType('navigation')[0]||{}
  const res=performance.getEntriesByType('resource').map(e=>({
    n:e.name.replace(/^https?:\\/\\/[^/]+/,'').slice(0,60),
    d:Math.round(e.duration), s:Math.round((e.transferSize||0)/1024)}))
    .sort((a,b)=>b.d-a.d).slice(0,12)
  return {ttfb:Math.round(n.responseStart||0), htmlDone:Math.round(n.responseEnd||0),
    dcl:Math.round(n.domContentLoadedEventEnd||0), load:Math.round(n.loadEventEnd||0),
    cards:document.querySelectorAll('#stage .node').length,
    firstCard:window.__firstCardAt||null, res}
})())`

const args = [
  'scripts/shoot.ts', `${base}/canvas?film=${film.id}`, '/tmp/mobopen.png',
  '--cookie', `pop_sid=${row.id}`,
  ...(process.env.DESK ? ['--w', '1600', '--h', '913'] : ['--w', '393', '--h', '939', '--touch', '--ua', 'iphone']),
  '--wait', '9000', '--cpu', process.env.CPU ?? '4', '--net', process.env.NET ?? '4g',
  '--pre', PRE,
  '--step', `eval ${probe}`,
  /* 用户 2026-08-30 补的一句：「准确的说应该是第二次第三次重新刷新页面打开的时候」——
     所以真正要量的是**回头再来**那一次：HTML 走 304 不下载了，
     可 825KB 的 HTML 照样要重新解析，里面那几万行内联脚本照样要重新编译执行
     （内联脚本吃不到 V8 的代码缓存）。刷两次，把第二次、第三次分别量出来。 */
  '--step', 'eval location.reload()', '--step', 'wait 9000',
  '--step', `eval ${probe}`,
  '--step', 'eval location.reload()', '--step', 'wait 9000',
  '--step', `eval ${probe}`,
]
const p = spawnSync('node', args, { encoding: 'utf8' })
process.stdout.write(p.stdout.split('\n').filter((l) => !l.includes('loadingFailed')).join('\n'))
process.stderr.write(p.stderr)
