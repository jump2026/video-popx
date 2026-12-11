/**
 * 高级配置 `/account`，保留原地址兼容已有链接。
 * 外部 AI 接入是可选功能，使用内置画布助手无需配置。
 * 用户把连接指引复制给外部 AI 工具，工具自行读取 /connect.md；完成用户授权后才发凭据。
 * 默认不读取或创建旧令牌；只有显式打开 ?legacy=1 才显示旧方式，已有连接继续有效。
 *
 * 单独一个文件，不塞进 `page.ts`：那份的反引号只有 3 对，多加一对就把模板打坏，
 * 而 `tsc --noEmit` 拦不住这类错。分开写，各自的风险不叠加。
 *
 * 同样的规矩在这里也成立：**下面的 JS 里不许出现反引号和 ${**，一律字符串拼接。
 */
import { PALETTE_CSS } from './theme.ts'
import { lean } from './lean.ts'

const ACCOUNT_SRC = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title data-i18n="external:pageTitle">高级配置 · PopxTV</title>
<!-- 主题引导：必须在 <style> 之前跑完，晚一步就会先闪一下夜间再翻白 。
     四份壳各一份（模板里只给色板破了插值那一次，理由见 src/web/theme.ts） -->
<script>try{if(localStorage.getItem('pop_theme')==='light')document.documentElement.classList.add('light')}catch(e){}</script>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 26' fill='none'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='3' y1='4' x2='26' y2='23' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%237155f5'/%3E%3Cstop offset='.48' stop-color='%23b34be8'/%3E%3Cstop offset='1' stop-color='%23ff6b8f'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M5 5.5v8.1c0 5.3 3.2 8.7 7.8 8.7 3.3 0 5.7-1.6 7-4.4 1.1-2.3 3.1-3.7 5.7-3.7' stroke='url(%23g)' stroke-width='4.6' stroke-linecap='round'/%3E%3Cpath d='M20.6 8.2c-1.4 0-2.6 1-2.6 2.3s1.1 2.3 2.6 2.3 2.6-1 2.6-2.3-1.1-2.3-2.6-2.3Z' fill='url(%23g)'/%3E%3C/svg%3E">
<style>
${PALETTE_CSS}
  :root{--bg:var(--c141414);--float:var(--c262626);--line:var(--c363636);--text:var(--cf7f7f7);--dim:var(--c919191);--surface:var(--c171717);--groove:var(--c101010);--sh-card:0 6px 18px #0006;--accent:var(--c09caf5);--accent-h:var(--brand-h);--accent-a:var(--brand-a);--accent-ic:var(--brand-ic);--accent-w:var(--brand-w);--danger:var(--cff8a7a)}
  *{box-sizing:border-box}
  /* 自己托管 Inter，理由见 page.ts 那处 @font-face（一句话：栈里写了 Inter 却不发字面，
     Windows 上等于这一项没写，整段落空到 Microsoft YaHei，连拉丁都粗一档）。
     四份壳各一份，模板里不许插值，所以只能抄；scripts/check-fonts.ts 会把四份对一遍。 */
  @font-face{font-family:Inter;font-style:normal;font-weight:100 900;font-display:swap;
    src:url("/assets/fonts/Inter-latin-variable.woff2") format("woff2");
    unicode-range:U+0-FF,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+2000-206F,U+2074,
      U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
  /* 平滑跟主壳同一档，理由见 page.ts 那处 body。
     字体栈原来是另一条（没有 Inter / Noto Sans SC，末尾还挂着 system-ui）——
     2026-08-21 跟主壳对齐了：不然上面那份 @font-face 白发，栈里根本没人要 Inter；
     而 system-ui 在 Linux 上会解析成 Cantarell 一类，行高字宽全变。
     行高保留 1.7 不动 —— 这页和登录页是读长文的地方，比主壳松一档是有意的。 */
  body{margin:0;background:var(--bg);color:var(--text);
    -webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;
    font:14px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Inter","Noto Sans SC","Microsoft YaHei",sans-serif,"Apple Color Emoji","Segoe UI Emoji","Segoe UI Symbol"}
  a{color:var(--accent)}
  header{display:flex;align-items:center;gap:12px;padding:14px 22px;border-bottom:1px solid var(--line)}
  /* nowrap / min-width:0 这三条不是手机专用的，是这一行本来就该有的：
     顶栏是 flex 且不换行，子项会被压到内容宽以下，压不动就在字里折行 ——
     393 宽下整条顶栏从 50 长到 80（2026-08-29 量的）。名字留着不删（这一页的正题
     就是发某个账号的令牌，得看得见是谁），改成省略号收边。 */
  header h1{font-size:15px;font-weight:600;margin:0;letter-spacing:.5px;white-space:nowrap;flex:0 0 auto}
  header .sp{flex:1}
  header .who{color:var(--dim);font-size:12.5px;min-width:0;overflow:hidden;
    text-overflow:ellipsis;white-space:nowrap}
  header a{font-size:13px;text-decoration:none;margin-left:14px;white-space:nowrap;flex:0 0 auto}
  /* 620 不是拍的：那条链接 13px 等宽下约 600 宽，再宽也只是把它拉成一行又一行的空白。
     顶栏和卡片共用这个宽，页面才有一条竖直的对齐轴 */
  main{max-width:620px;margin:0 auto;padding:40px 22px 72px}

  /* ── 卡片 ──────────────────────────────────────────────────────────────
     这一页原来是「一段导语 + 一块代码 + 两条 border-top 分出来的脚注区」。
     分隔线只说得出「这儿断开了」，说不出「这一块是一件完整的事」——
     于是每日上限和换令牌看着像正文的附注，实际它们是两件独立的账号设置。
     换成卡：三张卡 = 三件事（接入 / 账目 / 令牌），卡与卡之间 12，卡内 16。
     三条规矩：悬停不改边框、没有光晕、内层深槽圆角比外层小一档（12 → 8）。 */
  .card{background:var(--surface);border:1px solid var(--line);border-radius:12px;
    box-shadow:var(--sh-card);padding:16px;margin-bottom:12px}
  .ai-channels{display:grid;gap:16px;margin-top:12px}
  .ai-channel{display:grid;gap:6px;min-width:0}
  .ai-channel-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px}
  .ai-channel-head .dim{min-width:116px}
  .ai-url{font-family:ui-monospace,monospace;font-size:12px;overflow-wrap:anywhere;line-height:1.6}
  .ai-key{font-family:ui-monospace,monospace;font-size:12px;color:var(--dim);overflow-wrap:anywhere}
  /* 卡头一行，12.5px --dim，右边留给动作。**不设 h2** —— 每张卡一句话就说完了，
     再压一层标题层级只会让这一页看着比它实际的内容重 */
  .ch{display:flex;align-items:center;gap:10px;margin:0 0 10px;color:var(--dim);font-size:12.5px;line-height:1.5}
  .ch b{color:var(--text);font-weight:600}
  .sp{flex:1}
  /* 带虚下划线的词：正文里只留一句短的，长解释挂在 title 上（2026-08-15 精简）。
     光把字删掉会把「为什么网页版不行」「重发一次就是更新」这些真问题一起删掉，
     所以是**收进悬停**，不是丢掉。cursor:help 是那个「还有话」的唯一提示。 */
  .more{border-bottom:1px dashed var(--c4a4a4a);cursor:help}
  /* 要复制走的那条链接。用 --groove 压在卡面下一档：卡是 #171717、槽是 #101010，
     一眼看得出「这块是内容，不是卡的一部分」。等宽 + 可换行，不要横向滚动条 */
  .one{background:var(--groove);border:1px solid var(--line);border-radius:8px;padding:11px 13px;
    font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;line-height:1.7;
    white-space:pre-wrap;word-break:break-all;color:var(--cc8c8c8);user-select:all;min-height:66px}
  .one.off{opacity:.4}
  .copy{display:block;width:100%;margin-top:10px;background:var(--accent);color:#000;border:0;
    border-radius:8px;padding:11px 0;font-size:15px;font-weight:600;letter-spacing:.5px;cursor:pointer;
    font-family:inherit;transition:background-color .15s cubic-bezier(.4,0,.2,1)}
  /* 悬停走品牌那一族的提亮支，不自己 brightness() 一个数出来 ——
     自己配 hover 色是走形的起点。顺带补上按下那一档（原来没有） */
  .copy:hover{background:var(--accent-h)}
  .copy:active{background:var(--accent-a)}
  .copy:disabled{opacity:.45;cursor:default}
  .how{margin:10px 0 0;text-align:center}
  .dim{color:var(--dim);font-size:12.5px}
  .connect-help{margin:0 0 12px}
  .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;color:var(--dim);font-size:12.5px}
  .row+.row{margin-top:10px}
  #grants:not(:empty){margin-top:12px}
  .row b{color:var(--text);font-weight:600}
  input[type=number]{background:var(--groove);border:1px solid var(--line);border-radius:8px;color:var(--text);
    padding:5px 9px;width:84px;font:12.5px inherit;font-family:inherit}
  button.sm{background:transparent;color:var(--dim);border:1px solid var(--line);border-radius:8px;
    padding:5px 12px;font-size:12.5px;cursor:pointer;font-family:inherit;
    transition:color .15s cubic-bezier(.4,0,.2,1),border-color .15s cubic-bezier(.4,0,.2,1)}
  button.sm:hover{color:var(--text);border-color:var(--c525252)}
  .ok{color:var(--c25b965)}

  /* ── 窄屏：收边距、放大触摸目标。
     用媒体查询而不是像首页/画布那样挂类：那两处的判据里「触摸」那一半是真需要的
     （悬停浮层、抽屉），这一页改的全是宽度驱动的边距与折行，没有一条跟指针类型有关。 */
  @media (max-width:640px){
    header{padding:12px 16px;gap:8px}
    header a{margin-left:12px}
    main{padding:24px 14px 56px}
    .card{padding:13px;margin-bottom:10px}
  }
  /* 触摸屏上把小控件撑到能戳的高度：sm 按钮算下来 33.25 高（12.5×1.7 + 5×2 + 边 2）、
     数字框 33.25，都在 44 以下。撑到 45.25 / 43.25。
     那颗大的「复制」不用管，它本来就是 55 高。这一条按指针类型分，不按宽度。 */
  @media (hover:none){
    button.sm{padding:11px 14px}
    input[type=number]{padding:10px 9px}
  }
  /* title 在触摸屏上是**够不着的** —— 2026-08-15 把三段解释收进 .more 的 title 时
     只考虑了鼠标。手机上那三段等于被删了，而其中一条是「怀疑泄漏就换一条」的
     操作说明，属于明文令牌那个决定的配套提醒，不能丢。所以：点一下摊开在下面。
     桌面维持原样（悬停出系统气泡），这一段只在 hover:none 下生效。 */
  @media (hover:none){
    .more{cursor:pointer}
    .more.open{display:block;border-bottom:0}
    .more.open::after{content:attr(title);display:block;margin:6px 0 0;text-align:left;
      color:var(--dim);font-size:12.5px;line-height:1.7;
      border-left:2px solid var(--line);padding-left:10px}
  }
</style>
</head>
<body>
<header>
  <h1 data-i18n="external:advanced">高级配置</h1>
  <div class="sp"></div>
  <span class="who" id="who"></span>
  <!-- href 由 boot() 现填：回的是**打开这一页之前那一页**，不是一律回首页。
       写死 "/" 的时候，从画布点进来的人回去发现片子没了、又要自己找一遍 -->
  <a id="back" href="/" data-i18n="external:backWorkbench">← 回工作台</a>
  <a href="/oauth/logout" data-i18n="external:signOut">退出</a>
</header>
<main>
  <!--
    2026-08-15 精简了一次（用户：「到了接入AI界面后文字信息过于复杂」）。
    2026-09-17 又砍一次，这回连**要复制的东西本身**一起砍：
    原来那段是 330 字符的 mkdir + curl + 令牌 + 四句叮嘱，占满四行；
    现在是一条链接（/j/<令牌>，见 server.ts 那个路由），mkdir 和落盘路径
    全挪进了链接抓回来的引导正文里 —— 那份是给机器读的，本来就该由它啰嗦。

    屏上的字按「能少一个字就少一个字」重过一遍：
    导语（35 字）→ 卡头 19 字；「装过了？重发一次就是更新」→「重发即更新」；
    「网页版 Claude 用不了」→「网页版不行」；「这段话带着你的令牌，等同于账号密码，
    只发给自己的 AI」→「令牌等同密码，只发给自己的 AI」。
    删的全是修饰语和标题行，**没有删掉任何一个判据** ——
    那几句长解释原样挂在 .more 的 title 上，悬停/点一下还在。
    风险提醒尤其不能删：它是「令牌写进明文」那个决定的配套。
  -->
  <section class="card" aria-labelledby="externalAiTitle">
    <h2 class="ch" id="externalAiTitle"><b data-i18n="external:title">外部 AI 接入</b></h2>
    <p class="dim connect-help" data-i18n="external:intro">让外部 AI 工具操作你的项目。使用内置画布助手无需配置。</p>
    <div class="one" id="one2" data-i18n="external:preparing">正在准备…</div>
    <button class="copy" id="copy2" data-i18n="external:copyInstructions">复制连接指引</button>
    <p class="how dim" data-i18n="external:authorizeHint">发给 Claude Code、Codex 等外部 AI 工具，按提示完成授权。</p>
    <div id="grants"></div>
  </section>

  <!-- 旧方式（令牌写进安装链接）2026-10-12 用户定「藏」：默认不显示、也不再自动发令牌；接口照常，已经接上的 AI 不受影响。
       要看、要换，打开 /account?legacy=1 -->
  <section class="card" id="legacy" hidden>
    <div class="ch"><span data-i18n="external:legacyToken">旧方式：令牌</span></div>
    <div class="one off" id="one" data-i18n="external:preparing">正在准备…</div>
    <button class="copy" id="copy" disabled data-i18n="workbench:copy">复制</button>
    <p class="how dim" id="ver">
      <span class="more" title="技能文件是装下来那一刻的副本，我们后来改的它不会自己跟上。这条链接是覆盖装，重发一遍就换成最新的 —— 站点换过域名的老用户也靠这一步接回来。" data-i18n-title="external:updateHint" data-i18n="external:updateOnResend">重发即更新</span>
      ·
      <span class="more" title="网页版 Claude 的技能沙箱连不到这台服务器，也发不了带鉴权的请求 —— 要的是本机跑的 Claude Code 或 Codex。" data-i18n-title="external:desktopHint" data-i18n="external:webUnsupported">网页版不行</span>
    </p>
  </section>

  <section class="card"><b data-i18n="external:currentChannels">当前 AI 渠道</b><div class="ai-channels" id="nums" aria-live="polite" data-i18n="external:loadingChannels">正在读取渠道…</div></section>

  <section class="card" id="legacy2" hidden>
    <div class="row">
      <span>令牌<b>等同密码</b>，<span class="more" title="别发群里、别提交进代码仓库、别贴进公开的截图。怀疑泄漏就点右边「换一条」，旧的立刻失效 —— 换完要把新链接重新发一次给 AI。" data-i18n-title="external:secretHint" data-i18n="external:ownAiOnly">只发给自己的 AI</span></span>
      <span class="sp"></span>
      <span class="ok" id="msg"></span>
      <button class="sm" id="regen" data-i18n="external:replace">换一条</button>
  </section>
</main>

<script>
const $ = (s) => document.querySelector(s)

/**
 * 跟主页那份 api() 同一个用意：重启那 30 秒别让用户看见红字（见 page.ts 的注释）。
 *
 * 这里**只重发 GET**。这一页的 POST 是「换一条令牌」，重发一次就多换一条 ——
 * 结果是上一条刚发给 AI 的令牌被悄悄作废。宁可让他自己再点一下，
 * 也不能替他把已经装好的技能文件弄失效。
 */
async function api(path, opts) {
  const o = Object.assign({ headers: { 'content-type': 'application/json' } }, opts || {})
  const retryable = !o.method || String(o.method).toUpperCase() === 'GET'
  const started = Date.now()
  let wait = 700
  for (;;) {
    let r = null
    try { r = await fetch(path, o) } catch (err) { r = null }
    const down = !r || r.status === 502 || r.status === 503 || r.status === 504
    if (retryable && down && Date.now() - started < 90000) {
      await new Promise((ok) => setTimeout(ok, wait))
      wait = Math.min(Math.round(wait * 1.6), 4000)
      continue
    }
    if (!r) throw new Error(((window.popT?window.popT("workbench:networkUnavailable"):"连不上服务，稍后再试一次")))
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status))
    return j
  }
}

/**
 * 触摸屏上把 .more 的 title 点开（对应 CSS 那段 @media (hover:none)）。
 * 用委托是因为 .more 有三处、以后还会增减；判 hover:none 是为了别在桌面上
 * 既弹系统气泡又摊开一段，那会变成同一句话说两遍。
 */
document.addEventListener('click', (e) => {
  if (!matchMedia('(hover: none)').matches) return
  const m = e.target && e.target.closest ? e.target.closest('.more') : null
  if (m) m.classList.toggle('open')
})

function flash(text, bad) {
  const el = $('#msg')
  el.textContent = text
  el.style.color = bad ? 'var(--danger)' : ''
  setTimeout(() => { el.textContent = '' }, 2600)
}

let me = null

/** 充值算出来的余额是浮点数，原样打出来是「50.109999999999985 点」，看着像我们把账算错了 */
const pts = (n) => String(Math.sign(Number(n))*Math.round(Math.abs(Number(n))))

/**
 * 「← 回工作台」回哪儿：**打开这一页之前那一页**（用户 2026-08-15 点名：
 * 「返回工作台每次都返回到了首页，应该是返回打开前在哪里就在哪里」）。
 *
 * 判据用 document.referrer，而不是给每个入口的链接都挂一个 ?back= ——
 * 进这一页的口有四个（画布顶栏那颗金色的、Agent 抽屉头部那颗、首页头像、项目页空态卡），
 * 挂参数就得四处都记得挂，漏一处又回首页。referrer 是浏览器自己填的，一处都不用改。
 * 同源导航（含 JS 的 location.href）浏览器给的是**完整路径**，
 * 所以 /canvas?film=xxx 里那个 film 跟着一起回去，人回去还在原来那部片上。
 * 工作台自己记得当时在哪一屏（page.ts 的 setView 写 localStorage popxtv.view），
 * 所以「资产 / 成员」那两屏也能回到原处。
 *
 * 三种情况回首页：没有 referrer（收藏夹直接进来）、跨站进来的、referrer 就是本页
 * （从 /account#pay 弹到 /shop 再回来这种），后者不判会原地打转。
 */
function backTarget() {
  if (new URLSearchParams(location.search).get('back') === 'admin') return '/canvas?admin=1'
  const raw = document.referrer
  if (!raw) return '/'
  let u = null
  try { u = new URL(raw) } catch (err) { return '/' }
  if (u.origin !== location.origin) return '/'
  if (u.pathname === '/account') return '/'
  return u.pathname + u.search
}
$('#back').href = backTarget()
if (new URLSearchParams(location.search).get('back') === 'admin') $('#back').textContent = ((window.popT?window.popT("external:adminBack"):"← 回后台管理"))

/**
 * 发给 AI 的那条链接。
 *
 * 2026-09-17 之前这里是 330 字符：mkdir + 带 Bearer 头的 curl + -o 落盘路径 +
 * 「Codex 换成 ~/.codex」+ 四句叮嘱，在页上占满四行。
 * 当时的理由写在旧注释里 ——「这段是给机器读的，可以啰嗦」。
 * 那句只对了一半：**给机器读的部分确实该啰嗦，但它不必长在页面上。**
 * 现在长的那半整个挪进了链接抓回来的引导正文（remote-package.ts 的 remoteBootstrap），
 * 页面上只剩「去哪儿拿」。
 *
 * 只保留三件不能少的：
 *   · 干什么（接上 PopxTV）—— 少了对面会把裸链接当成一篇要总结的网页。
 *   · 用 curl —— 必须是字节级原样落盘。让它用「读网页」那类工具会拿到摘要，
 *     而引导里那行 base64 凭据错一个字符就装不上。
 *   · 照做 —— 少了它 curl 完就停在那儿了。
 *
 * base 取 location.origin：用户此刻正打开的这个域名。老用户卡在旧域名上的那个死结，
 * 唯一的出口就是这里现算的这一下（server.ts 的 /j/ 路由注释里有全程）。
 */
function promptLine(token) {
  const url = location.origin + '/j/' + token
  return window.popT ? window.popT('external:legacyInstruction', {url}) : '接上 PopxTV：curl 读 ' + url + ' 照做'
}

function renderNums() {
  const channels = me && Array.isArray(me.aiChannels) ? me.aiChannels : []
  $('#nums').innerHTML = ['llm', 'generation'].map((kind) => {
    const item = channels.find((c) => c.kind === kind)
    const label = kind === 'llm' ? '大模型' : '图片 / 视频 / 音频'
    const channel = item && item.channel === 'popxtv' ? 'POPXTV' : item && item.channel === 'custom' ? '自定义 AI' : '渠道未读取'
    const key = item && item.configured && item.maskedKey ? 'Key ' + item.maskedKey : item ? 'Key 未配置或不可读取' : ''
    const base = item && item.baseUrl ? item.baseUrl : '未配置或不可读取'
    return '<div class="ai-channel"><div class="ai-channel-head"><span class="dim">' + label + '</span><b>' + channel + '</b></div>' +
      '<div class="ai-url">BaseURL：' + escHtml(base) + '</div><div class="ai-key">' + escHtml(key) + '</div></div>'
  }).join('')
}

async function copyFrom(el) {
  try {
    await navigator.clipboard.writeText(el.textContent)
    flash(((window.popT?window.popT("workbench:copySuccess"):"已复制")))
  } catch (e) {
    // 剪贴板权限被拒（或非安全上下文）：把它整段选中，用户按一下 Ctrl+C 就行
    const r = document.createRange()
    r.selectNodeContents(el)
    const sel = window.getSelection()
    sel.removeAllRanges(); sel.addRange(r)
    flash(((window.popT?window.popT("external:copyShortcut"):"已选中，按 Ctrl/⌘ + C 复制")), true)
  }
}
$('#copy').onclick = () => copyFrom($('#one'))
$('#copy2').onclick = () => copyFrom($('#one2'))

/** 新连接方式那一行：只叫 AI 去读 /connect.md 照做，里面没有任何凭据（授权是用户点了允许以后才发的） */
function connectLine() {
  const url = location.origin + '/connect.md'
  return window.popT ? window.popT('external:connectInstruction', {url}) : '连上 PopxTV：读 ' + url + ' 照做'
}

const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const when = (t) => new Date(t).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/** 已连接的 AI：每条一行，名字是它自己报的；撤了它下一次调用就 401 */
async function loadGrants() {
  const list = await api('/api/agent-grants')
  const box = $('#grants')
  if (!list || !list.length) { box.innerHTML = ''; return }
  box.innerHTML = list.map((g) => '<div class="row"><span><b>' + escHtml(g.client) + '</b></span><span class="sp"></span>'
    + '<span>' + (g.lastUsedAt ? (window.popT ? window.popT('external:lastUsed', {time:when(g.lastUsedAt)}) : '最近 ' + when(g.lastUsedAt)) : (window.popT ? window.popT('external:neverUsed') : '还没用过')) + '</span>'
    + '<button class="sm" data-revoke="' + escHtml(g.id) + ("\">" + (window.popH?window.popH("external:revoke"):"撤销") + "</button></div>")).join('')
  box.querySelectorAll('[data-revoke]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm(((window.popT?window.popT("external:revokeConfirm"):"撤销后这个 AI 立刻断开，要再连得重新授权。继续？")))) return
      b.disabled = true
      try { await api('/api/agent-grants/' + encodeURIComponent(b.dataset.revoke), { method: 'DELETE' }); flash(((window.popT?window.popT("external:revoked"):"已撤销"))); loadGrants() }
      catch (e) { flash(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true); b.disabled = false }
    }
  })
}


$('#regen').onclick = async () => {
  if (!confirm(((window.popT?window.popT("external:rotateConfirm"):"旧令牌立刻失效，正在用它的 AI 会断掉，要把新链接重发一次。继续？")))) return
  $('#regen').disabled = true
  try {
    const t = await api('/api/tokens', { method: 'POST' })
    show(t.token)
    flash(((window.popT?window.popT("external:rotated"):"已换，重发一次")))
  } catch (e) {
    flash(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true)
  }
  $('#regen').disabled = false
}

function show(token) {
  $('#one').textContent = promptLine(token)
  $('#one').classList.remove('off')
  $('#copy').disabled = false
}

/**
 * 默认只展示连接指引和已有授权；旧令牌仅在显式访问 legacy 模式时加载。
 */
async function boot() {
  $('#one2').textContent = connectLine()
  loadGrants().catch(() => {})
  // 旧方式藏起来了（2026-10-12）：只有 ?legacy=1 才摆出那两张卡、才取 / 发令牌 —— 不给没用它的人平白发一条
  if (new URLSearchParams(location.search).has('legacy')) {
    $('#legacy').hidden = false
    $('#legacy2').hidden = false
    let t = await api('/api/tokens')
    if (!t || !t.token) t = await api('/api/tokens', { method: 'POST' })
    show(t.token)
  }
  me = await api('/api/me')
  $('#who').textContent = me.name || me.username || ''
  // 版本号印在页上，是为了让「我手上这份是不是旧的」有一个能对得上的东西 ——
  // 技能文件头上写着同一串，对不上就该重装。没有它只能靠猜，我们已经因此白查过一次。
  // 精简那一轮它从「另起一行 + 一句解释」缩成同一行上的一节，解释进 title
  if (me.skillVersion) {
    $('#ver').insertAdjacentHTML('beforeend',
      (" · <span class=\"more\" title=\"" + (window.popH?window.popH("external:versionHint"):"和你本机那份 SKILL.md 开头那串对一下，对不上就把上面那条链接重发一次。") + "\">") +
      ((window.popH?window.popH("external:version"):"版本") + " <b>") + me.skillVersion + '</b></span>')
  }
  renderNums()
}
/*
 * 老链接 /account#pay 改派到积分超市。
 *
 * **必须在这儿做，不能在服务端** —— 井号后面那截浏览器根本不发出去，
 * 服务端看到的只是个光秃秃的 /account。
 * 也必须排在 boot() 前面：等 boot 跑完再跳，人已经看了半秒接入页。
 * 用 replace 不用 assign，免得「后退」又弹回这一页、再被弹走一次。
 */
if (location.hash === '#pay') location.replace('/shop')
boot().catch((e) => { $('#one2').textContent = ((window.popT?window.popT("workbench:loadingFailed"):"载入失败：")) + e.message })
</script>
</body>
</html>`

/** 出门摘注释：整页就是一个模板串，注释不摘就一起发给浏览器了。见 web/lean.ts */
export const ACCOUNT_PAGE = lean(ACCOUNT_SRC)
