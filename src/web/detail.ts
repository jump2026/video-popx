/**
 * 作品详情页 `/detail/<shareId>` —— 首页 TV Show 那面墙点进来的那一页。
 *
 * 满屏的片子 + 浮在上面的顶栏 + 底部一条控制钮 + 最底下一条作品带。
 *
 *   顶栏 sticky 64：「‹ 返回」16/500
 *   主体 grid minmax(0,1fr) 336，列距 24，左右垫 56
 *     左：播放器 16:9 圆角 12（进页自动静音播）
 *         标题行（距播放器 12）：h1 18/500 · 右边「查看制作过程」胶囊 36 高 · ♡ 数 · 分享 36 圆
 *         作者：头像 42 · 名字 14/500
 *         作品描述卡：「作品描述」13 灰 · 描述 · 「更新时间」14 淡 · 右下「含 AI 生成内容」
 *     右：「精选推荐」—— 一行 336×68、圆角 12、内距 4、间距 8；缩略图 106×60 圆角 8；标题 14/22、作者 12、♡ 12
 *   窄档（<992）：单栏，推荐排到最下面
 *
 * 手机（视口 393×852）：
 *   返回 @16,12 62×28 字 13 · 作者/标题 14px · 没有更新时间那一栏
 *   控制条 y=696 四颗 36×36 间距 8（第二颗塌成只剩图标）
 *   作品带 y=750 卡 150×84 间距 8，容器垫 2/16，没有左右箭头（横滑）
 *
 * 三处取舍：
 *
 * 1. 第二颗写的是**「用这个模板」**：没有只读画布，只有「把这份快照复制到我名下」。
 *    跟首页墙上那颗同一个词、同一件事（三处口径要一致，CLAUDE.md 那条）。
 *    **只读地看别人的制作过程是一件还没做的事**。
 * 2. 顶栏右边那行「更新时间」和「含 AI 生成内容」——
 *    这儿每一块本来就都是 AI 生成的，这句话是真的。
 * 3. 作品带里是**这面墙上的其他作品**（不是这部片的分镜）：
 *    看完一支顺手翻下一支。
 */
import { bareShell, HLS_JS } from './home.ts'

const DETAIL_CSS = String.raw`
#dt{min-height:100vh;background:var(--bg);color:var(--text)}
/* ── 顶栏 */
#dtHd{position:sticky;top:0;z-index:5;height:64px;display:flex;align-items:center;padding:0 20px;background:var(--bg)}
.dt-back{display:inline-flex;align-items:center;gap:4px;height:36px;padding:0 12px 0 8px;border-radius:8px;
  font-size:16px;font-weight:500;color:var(--cfff);transition:background .15s ease}
.dt-back:hover,.dt-back:active{background:var(--cffffff0f)}
.dt-back svg{width:18px;height:18px;flex:none;display:block}

/* ── 主体两栏 */
#dtGrid{display:grid;grid-template-columns:minmax(0,1fr) 336px;column-gap:24px;align-items:start;padding:0 56px 24px}
.dt-l{min-width:0;display:flex;flex-direction:column}
#dtPl{position:relative;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#000}
#dtVid{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;display:block}
#dtNone{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,.55);font-size:14px}
/* 清晰度：浮在播放器右上，悬停才亮（下面那条原生控制条占着底边） */
#dtQ{position:absolute;top:12px;right:12px;display:flex;gap:2px;padding:2px;border-radius:9999px;background:rgba(0,0,0,.45);
  opacity:0;transition:opacity .2s ease;z-index:2}
#dtPl:hover #dtQ,#dtQ:focus-within{opacity:1}
:root.mob #dtQ{opacity:1}
.dt-qb{height:26px;padding:0 10px;border-radius:9999px;font-size:12px;color:#fff;white-space:nowrap}
.dt-qb.on{background:#fff;color:#000}
/* 好几条视频时那一排（10-13 发布面板能选多条） */
.dt-ql{display:flex;gap:6px;overflow-x:auto;margin-top:12px;scrollbar-width:none}
.dt-ql::-webkit-scrollbar{display:none}
.dt-ql[hidden]{display:none}
.dt-q{flex:none;height:32px;max-width:220px;padding:0 12px;border-radius:9999px;background:var(--cffffff0f);
  font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dt-q:hover{background:var(--cffffff1a)}
.dt-q.on{background:var(--cfff);color:var(--c171717)}

/* 标题行 */
.dt-tr{display:flex;align-items:center;gap:16px;margin-top:12px}
.dt-tr h1{flex:1;min-width:0;margin:0;font-size:18px;font-weight:500;line-height:26px;color:var(--cfff);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dt-acts{display:flex;align-items:center;gap:8px;flex:none}
.dt-pill,.dt-rd{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;border-radius:9999px;
  background:var(--cffffff0f);color:var(--cfff);font-size:14px;transition:background .15s ease}
.dt-pill{padding:0 12px;min-width:80px}
.dt-rd{width:36px}
.dt-pill:hover,.dt-rd:hover,.dt-pill:active,.dt-rd:active{background:var(--cffffff1a)}
.dt-pill svg,.dt-rd svg{width:18px;height:18px;flex:none;display:block}
#dtLike.on{color:var(--bad)}
.dt-pill[disabled]{opacity:.5;cursor:default}

/* 作者 */
.dt-au{display:flex;align-items:center;gap:10px;margin-top:4px;min-height:48px}
.dt-face{width:42px;height:42px;border-radius:50%;flex:none;overflow:hidden;display:flex;align-items:center;justify-content:center;
  background:var(--cffffff1a);color:var(--cfff);font-size:16px}
.dt-face img{width:100%;height:100%;object-fit:cover;display:block}
.dt-an{font-size:14px;font-weight:500;color:var(--cfff);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

/* 作品描述卡 */
.dt-desc{margin-top:12px;padding:12px;border-radius:12px;background:var(--cffffff0f)}
.dt-desc .k{font-size:13px;color:var(--dim)}
.dt-desc .v{font-size:14px;line-height:22px;margin-top:4px;white-space:pre-wrap;word-break:break-word}
.dt-desc .f{display:flex;justify-content:space-between;gap:12px;margin-top:8px;font-size:14px;color:var(--c6b6b6b)}

/* ── 精选推荐 */
.dt-r{min-width:0}
.dt-r h2{margin:0 0 8px;padding:0 6px;font-size:14px;font-weight:500;line-height:22px;color:var(--cfff)}
#dtRec{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.dt-rc{display:flex;align-items:flex-start;gap:8px;width:100%;padding:4px;border-radius:12px;text-align:left;
  transition:background .15s ease}
.dt-rc:hover{background:var(--cffffff0a)}
.dt-rc.on{background:var(--cffffff0f)}
.dt-rc .tn{width:106px;height:60px;border-radius:8px;flex:none;object-fit:cover;background:#000;display:block}
.dt-rc .tx{flex:1;min-width:0;min-height:60px;display:flex;flex-direction:column}
.dt-rc .t{font-size:14px;line-height:22px;color:var(--cfff);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dt-rc .a{font-size:12px;line-height:18px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 2px}
.dt-rc .l{font-size:12px;line-height:16px;color:var(--dim);display:flex;align-items:center;gap:2px;margin-top:2px}
.dt-rc .l svg{width:12px;height:12px}

/* ── 窄档：单栏，推荐到最下面；播放器贴边 */
:root.nar #dtGrid{grid-template-columns:minmax(0,1fr);padding:0 0 24px;row-gap:24px}
:root.nar #dtPl{border-radius:0}
:root.nar .dt-tr,:root.nar .dt-au,:root.nar .dt-desc,:root.nar .dt-ql,:root.nar .dt-r{margin-left:20px;margin-right:20px}
:root.nar .dt-tr{flex-wrap:wrap;gap:12px}
:root.nar .dt-tr h1{flex-basis:100%}

/* ── 查看制作过程浮层：盖满整页，地址不变 */
#pv{position:fixed;inset:0;z-index:50;background:var(--bg);display:flex;flex-direction:column;opacity:0;transition:opacity .2s ease}
#pv.on{opacity:1}
#pv[hidden]{display:none}
.pv-hd{flex:none;height:48px;display:flex;align-items:center;gap:8px;padding:0 8px 0 24px;border-bottom:1px solid var(--line)}
.pv-ti{flex:1;min-width:0;font-size:13px;color:var(--cfff);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pv-ro{font-size:13px;color:var(--cfff);white-space:nowrap}
.pv-cp{display:inline-flex;align-items:center;gap:4px;height:32px;padding:0 13px;border-radius:9999px;background:#fff;color:#000;
  font-size:14px;font-weight:500;flex:none}
.pv-cp:hover{background:#e6e6e6}
.pv-cp[disabled]{opacity:.6;cursor:default}
.pv-cp svg{width:16px;height:16px}
.pv-x{width:32px;height:32px;border-radius:8px;display:flex;align-items:center;justify-content:center;color:var(--cfff);flex:none}
.pv-x:hover{background:var(--cffffff0f)}
.pv-x svg{width:16px;height:16px}
.pv-bd{flex:1;min-height:0;position:relative}
.pv-bd iframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:var(--bg)}
.pv-ld{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--dim);font-size:14px}
:root.nar .pv-ro{display:none}
`

const DETAIL_MAIN = String.raw`
<div id="dt">
  <div id="dtHd"></div>
  <div id="dtGrid">
    <div class="dt-l">
      <div id="dtPl">
        <video id="dtVid" playsinline controls></video>
        <div id="dtNone" data-i18n="workbench:opening">正在打开…</div>
        <div id="dtQ"></div>
      </div>
      <div class="dt-ql" id="dtQl" hidden></div>
      <div class="dt-tr"><h1 id="dtTi"></h1><div class="dt-acts" id="dtActs"></div></div>
      <div class="dt-au" id="dtAu"></div>
      <div class="dt-desc" id="dtDesc"></div>
    </div>
    <section class="dt-r" aria-label="精选推荐">
      <h2>精选推荐</h2>
      <ul id="dtRec"></ul>
    </section>
  </div>
</div>
<div id="pv" hidden role="dialog" aria-label="查看制作过程" data-i18n-aria-label="gallery:process">
  <div class="pv-hd">
    <span class="pv-ti" id="pvTi"></span>
    <span class="pv-ro">只读模式，如需创建请点击</span>
    <button class="pv-cp" id="pvCp"></button>
    <button class="pv-x" id="pvX" title="关闭" data-i18n-title="workbench:close" aria-label="关闭" data-i18n-aria-label="workbench:close"></button>
  </div>
  <div class="pv-bd"><iframe id="pvIf" title="制作过程"></iframe><div class="pv-ld" id="pvLd" data-i18n="workbench:opening">正在打开…</div></div>
</div>
`

const DETAIL_JS = String.raw`
const ICO = {
  back: 'M10 12.5 5.5 8 10 3.5',
  copy: 'M5.5 5.5V3.6h7.9v7.9h-1.9M2.6 6.4h7.9v7.9H2.6z',
  share: 'M11.5 2.6a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zM4.5 6.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zM11.5 10a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zM6 7.3l4-1.6M6 8.7l4 1.6',
  flow: 'M3 4.5h3.5v3H3zM9.5 8.5H13v3H9.5zM6.5 6h1.5a1.5 1.5 0 0 1 1.5 1.5V10',
  x: 'M4 4l8 8M12 4l-8 8',
}
const svg = (d) => '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg>'
/* 心跟首页那面墙同一条路径：描边和填充共用，切换时形状不跳（home.ts 的 heart 同源） */
const dtHeart = (on) => '<svg viewBox="0 0 24 24" ' +
  (on ? 'fill="currentColor" stroke="none"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"') +
  '><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>'

let ALL = []      // 墙上过审的全部（加上当前这条，哪怕它是我自己还在待审的）
let REC = []      // 右栏那一列：进页算一次，之后点推荐不重算
let cur = null
let stop = null   // 当前在放的那一支的 stop()
let qi = 0        // 第几条视频
let hq = false    // 原画

const idFromUrl = () => decodeURIComponent((location.pathname.split('/')[2] || ''))

/** 精选推荐：精选按名次取 10 条（剔掉当前），不够用最新上架的补；当前那条插第 6 位 */
function buildRec(s) {
  const others = ALL.filter((x) => x.id !== s.id)
  const feat = others.filter((x) => x.featured != null).sort((a, b) => a.featured - b.featured)
  const fill = others.filter((x) => x.featured == null).sort((a, b) => b.createdAt - a.createdAt)
  const list = feat.concat(fill).slice(0, 10)
  list.splice(Math.min(5, list.length), 0, s)
  return list
}

function paintHd() {
  $('#dtHd').innerHTML = '<a class="dt-back" href="/" id="dtBack">' + svg(ICO.back) + 'TV Show</a>'
  /* 有上一页就退回去（从墙上点进来的），没有就落到首页。href 留给中键 / 右键 */
  $('#dtBack').onclick = (e) => { if (history.length > 1 && document.referrer.startsWith(location.origin)) { e.preventDefault(); history.back() } }
}

function paintInfo() {
  const s = cur
  $('#dtTi').textContent = s.title
  $('#dtActs').innerHTML =
    /* 作者关了模板（发布面板那颗开关）就没有画布可看（卡上写「用户未公开画布」） */
    (s.template === false ? '' : ("<button class=\"dt-pill\" id=\"dtPv\" aria-label=\"" + (window.popH?window.popH("gallery:process"):"查看制作过程") + "\">" + (window.popH?window.popH("gallery:process"):"查看制作过程") + "</button>")) +
    '<button class="dt-pill' + (s.liked ? ' on' : '') + ("\" id=\"dtLike\" aria-label=\"" + (window.popH?window.popH("gallery:like"):"点赞") + "\">") + dtHeart(s.liked) + '<span>' + (s.likes || 0) + '</span></button>' +
    ("<button class=\"dt-rd\" id=\"dtShare\" title=\"" + (window.popH?window.popH("gallery:share"):"分享") + "\" aria-label=\"" + (window.popH?window.popH("gallery:share"):"分享") + "\">") + svg(ICO.share) + '</button>'
  if ($('#dtPv')) $('#dtPv').onclick = openPv
  $('#dtLike').onclick = like
  $('#dtShare').onclick = shareIt
  const face = s.avatar ? '<img src="' + esc(s.avatar) + '" alt="">' : esc(Array.from(s.author || '·')[0])
  $('#dtAu').innerHTML = '<span class="dt-face">' + face + '</span><span class="dt-an">' + esc(s.author || '') + (s.mine ? ((window.popT?window.popT("workbench:me"):"（我）")) : '') + '</span>'
  $('#dtDesc').innerHTML = ("<div class=\"k\">" + (window.popH?window.popH("gallery:description"):"作品描述") + "</div>") +
    (s.logline ? '<div class="v">' + esc(s.logline) + '</div>' : '') +
    '<div class="f"><span>更新时间: ' + ymd(s.createdAt) + ("</span><span>" + (window.popH?window.popH("gallery:aiContent"):"含 AI 生成内容") + "</span></div>")
  const vids = s.hls || []
  $('#dtQl').hidden = vids.length < 2
  $('#dtQl').innerHTML = vids.length < 2 ? '' : vids.map((_, i) => {
    const t = (s.videos && s.videos[i] && s.videos[i].title) || '第 ' + (i + 1) + ' 条'
    return '<button class="dt-q" data-q="' + i + '" title="' + esc(t) + '">' + (i + 1) + ' · ' + esc(t) + '</button>'
  }).join('')
  for (const b of document.querySelectorAll('#dtQl .dt-q')) b.onclick = () => playFrom(Number(b.dataset.q), false)
  paintQ()
}

function paintQ() {
  const has = !!(cur && cur.videos && cur.videos.length)
  $('#dtQ').innerHTML = has ? '<button class="dt-qb' + (hq ? '' : ' on') + '" data-hq="0">480p</button><button class="dt-qb' + (hq ? ' on' : '') + ("\" data-hq=\"1\">" + (window.popH?window.popH("gallery:original"):"原画") + "</button>") : ''
  for (const b of document.querySelectorAll('#dtQ .dt-qb')) b.onclick = () => { const want = b.dataset.hq === '1'; if (want !== hq) { hq = want; playFrom(qi, true) } }
}

function paintRec() {
  $('#dtRec').innerHTML = REC.map((s) =>
    '<li><button class="dt-rc' + (s.id === cur.id ? ' on' : '') + '" data-id="' + esc(s.id) + '"' + (s.id === cur.id ? ' aria-current="true"' : '') + '>' +
    (s.cover ? '<img class="tn" src="' + esc(thumb(s.cover, 256)) + '" alt="" loading="lazy" decoding="async">' : '<span class="tn"></span>') +
    '<span class="tx"><span class="t">' + esc(s.title) + '</span><span class="a">' + esc(s.author || '') + '</span>' +
    '<span class="l">' + dtHeart(false) + (s.likes || 0) + '</span></span></button></li>').join('')
}

/* 一条一条往下放，放完最后一条从头（同墙上悬停的规矩）。keepTime：切清晰度时接着原来的位置 */
function playFrom(i, keepTime) {
  const v = $('#dtVid')
  const at = keepTime ? v.currentTime : 0
  const wasMuted = v.muted
  if (stop) { stop(); stop = null }
  v.onerror = null; v.onended = null
  const n = (cur.hls || []).length || (cur.videos || []).length
  if (!n) { $('#dtNone').textContent = ((window.popT?window.popT("gallery:previewNotReady"):"这一条还没转好预览片")); $('#dtNone').style.display = ''; return }
  qi = i % n
  for (const b of document.querySelectorAll('#dtQl .dt-q')) b.classList.toggle('on', Number(b.dataset.q) === qi)
  $('#dtNone').style.display = 'none'
  v.muted = wasMuted
  const orig = cur.videos && cur.videos[qi] && cur.videos[qi].path
  if (hq && orig) {
    v.src = media(orig)
    v.onended = () => playFrom(qi + 1, false)
    /* 原片放不了（HEVC、文件太大中途断）就退回 480p，别留一块黑屏 */
    v.onerror = () => { if (!hq) return; hq = false; paintQ(); toast(((window.popT?window.popT("gallery:originalUnsupported"):"这条原片浏览器放不了，已换回 480p"))); playFrom(qi, true) }
    v.addEventListener('loadedmetadata', () => { if (at) v.currentTime = at }, { once: true })
    v.play().catch(() => {})
    stop = () => { v.onerror = null; v.onended = null; v.removeAttribute('src'); v.load() }
    return
  }
  if (!(cur.hls || [])[qi]) { $('#dtNone').textContent = ((window.popT?window.popT("gallery:previewNotReady"):"这一条还没转好预览片")); $('#dtNone').style.display = ''; return }
  stop = hlsAttach(v, media(cur.hls[qi]), () => { stop = null; playFrom(qi + 1, false) })
  if (!stop) { $('#dtNone').textContent = ((window.popT?window.popT("gallery:playFailed"):"这一条放不出来")); $('#dtNone').style.display = ''; return }
  if (at) v.addEventListener('loadedmetadata', () => { v.currentTime = at }, { once: true })
}

function show(s, push) {
  cur = s
  qi = 0
  const v = $('#dtVid')
  v.poster = s.cover ? thumb(s.cover, 1024) : ''
  /* 进页自动播，静音（浏览器只允许静音自动播）。人点过声音之后换作品就保持他选的 */
  if (!show.touched) v.muted = true
  document.title = s.title + ' · PopxTV'
  paintInfo()
  for (const b of document.querySelectorAll('#dtRec .dt-rc')) {
    const on = b.dataset.id === s.id
    b.classList.toggle('on', on)
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current')
  }
  if (push && location.pathname !== '/detail/' + s.id) history.pushState(null, '', '/detail/' + s.id)
  window.scrollTo(0, 0)
  playFrom(0, false)
}
/* 只认「人把声音打开了」：代码里设 muted=true 也会触发 volumechange，不能算他碰过 */
$('#dtVid').addEventListener('volumechange', () => { if (!$('#dtVid').muted) show.touched = true })

$('#dtRec').onclick = (e) => {
  const b = e.target.closest('.dt-rc')
  if (!b) return
  const s = REC.find((x) => x.id === b.dataset.id)
  if (s && s.id !== cur.id) show(s, true)
}
window.addEventListener('popstate', () => {
  const s = ALL.find((x) => x.id === idFromUrl())
  if (s && s.id !== cur.id) { closePv(); show(s, false) }
})

/* 先画后发，失败回滚到**发之前那个值**（不是减一）—— 理由跟首页那面墙同一条 */
async function like() {
  const s = cur
  const was = { liked: !!s.liked, likes: s.likes || 0 }
  s.liked = !was.liked
  s.likes = was.likes + (s.liked ? 1 : -1)
  paintInfo(); paintRec()
  try {
    const r = await api('/shares/' + encodeURIComponent(s.id) + '/like', { method: 'POST' })
    s.liked = r.liked; s.likes = r.likes
  } catch (err) { s.liked = was.liked; s.likes = was.likes; toast(err.message || ((window.popT?window.popT("workbench:likeFailed"):"点赞没成功"))) }
  if (s === cur) paintInfo()
  paintRec()
}

async function shareIt() {
  const u = location.origin + '/detail/' + cur.id
  try { await navigator.clipboard.writeText(u); toast(((window.popT?window.popT("gallery:linkCopied"):"链接已复制"))) } catch (e) {
    const el = document.createElement('textarea')
    el.value = u; document.body.appendChild(el); el.select()
    try { document.execCommand('copy'); toast(((window.popT?window.popT("gallery:linkCopied"):"链接已复制"))) } catch (e2) { toast(u) }
    el.remove()
  }
}

/* ── 查看制作过程 */
let pvFor = ''
async function openPv() {
  const s = cur
  const b = $('#dtPv')
  if (b) b.disabled = true
  $('#dtVid').pause()
  $('#pvTi').textContent = s.title
  $('#pvLd').textContent = ((window.popT?window.popT("workbench:opening"):"正在打开…"))
  $('#pvLd').style.display = ''
  const pv = $('#pv')
  pv.hidden = false
  requestAnimationFrame(() => pv.classList.add('on'))
  try {
    const r = await api('/shares/' + encodeURIComponent(s.id) + '/preview', { method: 'POST' })
    if (pv.hidden || cur !== s) return
    pvFor = s.id
    const f = $('#pvIf')
    f.onload = () => { if (f.src && f.src !== 'about:blank') $('#pvLd').style.display = 'none' }
    f.src = '/canvas?film=' + encodeURIComponent(r.filmId) + '&embed=1'
  } catch (err) {
    $('#pvLd').textContent = err.message || ((window.popT?window.popT("gallery:openFailed"):"打不开"))
  } finally { if (b) b.disabled = false }
}
function closePv() {
  const pv = $('#pv')
  if (pv.hidden) return
  pv.classList.remove('on')
  /* 卸掉 iframe 里那整张画布（几百张卡的页面不该在后台挂着） */
  $('#pvIf').src = 'about:blank'
  pvFor = ''
  setTimeout(() => { if (!pv.classList.contains('on')) pv.hidden = true }, 200)
}
$('#pvX').innerHTML = svg(ICO.x)
$('#pvX').onclick = closePv
$('#pvCp').innerHTML = svg(ICO.copy) + ((window.popT?window.popT("gallery:copyProject"):"复制项目"))
$('#pvCp').onclick = async (e) => {
  const b = e.currentTarget
  const id = pvFor || (cur && cur.id)
  if (!id) return
  b.disabled = true
  try {
    const r = await api('/shares/' + encodeURIComponent(id) + '/copy', { method: 'POST' })
    toast(((window.popT?window.popT("gallery:copyDone"):"复制好了：")) + r.film.title + '，正在打开')
    location.href = '/canvas?film=' + encodeURIComponent(r.film.id)
  } catch (err) { b.disabled = false; toast(((window.popT?window.popT("gallery:copyFailed"):"复制项目失败：")) + (err.message || ((window.popT?window.popT("workbench:retryLater"):"请稍后重试"))), true) }
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (!$('#pv').hidden) { closePv(); return }
})

async function boot() {
  paintHd()
  let all = []
  try { all = await api('/shares') } catch (e) { $('#dtNone').textContent = e.message; return }
  const id = idFromUrl()
  const s = all.find((x) => x.id === id)
  if (!s) { $('#dtNone').textContent = ((window.popT?window.popT("gallery:removed"):"这一条已经不在墙上了")); return }
  // 推荐里只放**过审的**：待审和被驳回的只有作者自己看得见
  ALL = all.filter((x) => x.status === 'approved')
  if (!ALL.some((x) => x.id === s.id)) ALL = [s].concat(ALL)
  REC = buildRec(s)
  cur = s
  paintRec()
  show(s, false)
}
boot()
`

export const DETAIL_PAGE = bareShell('作品 · PopxTV', DETAIL_CSS, DETAIL_MAIN, HLS_JS + DETAIL_JS)
