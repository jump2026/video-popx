/**
 * 顶栏头像的账号面板 —— 首页 / 项目页（home.ts）和画布那一页（page.ts）**共用这一份**（2026-10-13）。
 *
 * 起因：用户截了两张图，画布那颗头像悬停出来是整块面板（身份、点数、修改昵称、接入我的 AI、充值、模式切换、退出），
 * 首页那颗却只是一个跳去「接入我的 AI」的链接 ——「是否应该和内部一样？」应该：同一颗头像、同一块面板，
 * 不该因为人从哪一页进来就少了改昵称、余额这些本事。
 *
 * 两页只在「钱那一栏怎么算、充值 / 对账点了做什么、主题怎么切」上不同，这几样由调用方算好传进 apPanelHtml 的 o；
 * 其余（几何、行、图标、改昵称对话框、悬停开合）都在这里。原来这一套写在 page.ts 里，几何和取舍的来历见下面 CSS 的注释。
 *
 * 「当前用户」：画布页有全局 me；首页那个 me 是 fillTop 里的局部变量（积分超市那页顶层另有一个 let me，外壳里不能再声明一个），
 * 所以首页拿到 /api/me 之后挂一份到 window.apMe —— 这里先认页面的 me，没有就用 apMe（apCurrent）。
 * 两页都有 api(path, init)（自动加 /api 前缀、非 2xx 抛错），这里直接用。
 * 自己的小工具一律 ap 前缀（apEsc / apPts），不借页面里的 esc / pts —— 两页那几个工具的名字和行为不保证一样。
 */

export const ACCOUNT_PANEL_CSS = String.raw`
  .tavw{position:relative;flex:none;height:32px;display:flex;align-items:center}
  /* ── 账号面板：顶栏头像**悬停**出来的那一块（2026-08-28）
   *
   * 行的几何：行 40 高、圆角 8、字 14/500、图标 18；行内左内距 8 + 图标框 20 + gap 10，
   * 跟 UI-STANDARD §4.6「单行·宽松」对得上；壳走我们自己的 §4.5「下拉 / 面板」档（#262626f2 + 1px 边 + 32 模糊），
   * 全站浮层同一种底，不为这一块另造 #1c1c1c。宽度 280：最长一行六个字，用不着更宽。
   * 里面只放我们真有的东西（没有会员体系、水印、站外母站、个人存储配额），编一行摆上去是假的。
   */
  .apan{position:absolute;top:40px;right:0;z-index:300;width:280px;padding:12px;box-sizing:border-box;
    background:var(--c262626f2);border:1px solid var(--c363636);border-radius:16px;
    box-shadow:0 8px 32px #00000073;backdrop-filter:blur(32px);color:var(--cfff);text-align:left;
    opacity:0;transform:translateY(-4px);pointer-events:none;
    transition:opacity .15s cubic-bezier(.4,0,.2,1),transform .15s cubic-bezier(.4,0,.2,1)}
  .apan.on{opacity:1;transform:none;pointer-events:auto}
  /* 头像下沿到面板顶沿之间那 8px，鼠标穿过去面板就关 —— ::before 把它补成面板的一部分，只在开着时存在 */
  .apan::before{content:"";position:absolute;left:0;right:0;top:-8px;height:8px}
  .ap-id{display:flex;align-items:center;gap:10px;padding:4px 8px 12px;min-width:0}
  .ap-face{width:40px;height:40px;border-radius:50%;flex:none;overflow:hidden;background:var(--c2a2a2a);
    display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:600;color:var(--cf7f7f7)}
  .ap-face img{width:100%;height:100%;object-fit:cover;display:block}
  .ap-nm{min-width:0;display:flex;flex-direction:column;gap:1px}
  .ap-nm b{font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ap-nm i{font-style:normal;font-size:12px;color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ap-bal{border-radius:8px;background:var(--cffffff0d);padding:10px 12px;margin-bottom:8px}
  .ap-bal .ap-t{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
  .ap-bal .ap-t > span{font-size:12px;color:var(--dim)}
  .ap-num{font-size:18px;font-weight:700;line-height:1.35}
  .ap-num.low{color:var(--warn,var(--ce0a233))}
  .ap-go{font-size:12px;color:var(--accent);text-decoration:none;background:transparent;
    border:0;padding:0;font-family:inherit;cursor:pointer;flex:none}
  .ap-go:hover{text-decoration:underline}
  .ap-row{display:flex;align-items:center;gap:10px;width:100%;height:40px;box-sizing:border-box;
    padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--cfff);
    font-size:14px;font-weight:500;font-family:inherit;text-align:left;text-decoration:none;cursor:pointer}
  .ap-row:hover{background:var(--cffffff14)}
  .ap-row svg{width:18px;height:18px;flex:none;margin:0 1px}
  .ap-sep{height:1px;background:var(--c363636);margin:8px 4px}
  /* 轨 36×20 / 钮 16；轨道和圆钮使用固定对比色，避免浅色主题把亮钮映射成暗色。 */
  .ap-sw{margin-left:auto;flex:none;width:36px;height:20px;border-radius:9999px;
    background:#c4b5fd;position:relative;transition:background .18s ease-out}
  .ap-sw::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;
    border-radius:50%;background:#24143f;transition:transform .18s cubic-bezier(.4,0,.2,1)}
  .ap-row .th-d,:root.light .ap-row .th-n{display:none}
  :root.light .ap-row .th-d{display:block}
  :root.light .ap-sw{background:#6d28d9}
  :root.light .ap-sw::after{background:#fff;transform:translateX(16px)}

  /* 改昵称的对话框。两页共用这一个（首页原来没有对话框那一套，只能 prompt） */
  dialog.apn{padding:0;width:min(420px,calc(100vw - 32px));box-sizing:border-box;border:1px solid var(--c363636);
    border-radius:16px;background:var(--c262626);color:var(--cfff);box-shadow:0 16px 48px #00000080}
  dialog.apn::backdrop{background:#00000099}
  .apn-h{display:flex;align-items:center;justify-content:space-between;height:52px;padding:0 10px 0 20px;
    border-bottom:1px solid var(--c363636);font-size:14px;font-weight:600}
  .apn-x{width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:var(--dim);
    display:flex;align-items:center;justify-content:center;cursor:pointer}
  .apn-x:hover{background:var(--cffffff14);color:var(--cfff)}
  .apn-b{padding:16px 20px 20px}
  .apn-l{display:block;font-size:12px;color:var(--dim);margin-bottom:8px}
  .apn-in{width:100%;height:36px;box-sizing:border-box;border:1px solid var(--c363636);border-radius:8px;
    background:var(--c171717);color:var(--cfff);padding:0 12px;font:inherit;font-size:14px;outline:none}
  .apn-in:focus{border-color:var(--accent)}
  .apn-hint{font-size:12px;color:var(--dim);margin-top:8px;line-height:18px}
  .apn-err{font-size:12px;color:var(--warn,var(--ce0a233));margin-top:6px;min-height:18px}
  .apn-f{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}
  .apn-f button{height:32px;padding:0 16px;border-radius:8px;border:0;font:inherit;font-size:13px;cursor:pointer}
  .apn-no{background:var(--cffffff14);color:var(--cfff)}
  .apn-no:hover{background:var(--cffffff26)}
  /* 同 page.ts 的 button.primary（品牌那条渐变），两页的「保存」长一个样 */
  .apn-ok{background:linear-gradient(110deg,#7155f5,#b34be8 52%,#ff6b8f);color:#000;font-weight:600}
  .apn-ok:disabled{opacity:.5;cursor:default}

  /* ── 语言切换子面板（.ap-lng-* 前缀，2026-11-20）
     从账号面板主视图滑到语言选择网格，再滑回来。
     宽度和圆角继承父级 .apan（280px / 16px），子面板不额外撑宽。 */
  .ap-lng-hd{display:flex;align-items:center;gap:6px;height:40px;padding:0 4px 0 0;margin-bottom:4px}
  .ap-lng-back{display:flex;align-items:center;justify-content:center;width:32px;height:32px;
    border:0;border-radius:8px;background:transparent;color:var(--dim);cursor:pointer;flex:none}
  .ap-lng-back:hover{background:var(--cffffff14);color:var(--cfff)}
  .ap-lng-hd span{font-size:14px;font-weight:600;color:var(--cfff)}
  /* 2列网格，每格等宽；间距 8，纵向也是 8 */
  .ap-lng-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  /* 每颗语言卡片：高 44、圆角 10、左对齐、flag + 名字横排 */
  .ap-lng-btn{min-width:0;box-sizing:border-box;display:flex;align-items:center;gap:7px;height:44px;padding:0 10px;
    border:1.5px solid var(--c363636);border-radius:10px;background:transparent;
    color:var(--cfff);font-size:13px;font-weight:500;font-family:inherit;
    cursor:pointer;text-align:left;transition:border-color .12s,background .12s;position:relative}
  .ap-lng-btn:hover:not(.off){border-color:var(--c525252);background:var(--cffffff0d)}
  /* 当前选中语言：品牌色边框 */
  .ap-lng-btn.cur{border-color:var(--accent,#09caf5);background:var(--cffffff0d)}
  /* 不可用：文字变暗，右上角显示 ✕ 徽章，不可点 */
  .ap-lng-btn.off{opacity:.45;cursor:default}
  .ap-lng-x{position:absolute;top:4px;right:4px;width:14px;height:14px;
    display:flex;align-items:center;justify-content:center;
    border:1px solid var(--c525252);border-radius:3px;color:var(--dim)}
  .ap-lng-x svg{width:9px;height:9px}
  .ap-lng-flag{font-size:16px;line-height:1;flex:none}
  .ap-lng-nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
`

export const ACCOUNT_PANEL_JS = String.raw`
/* ================================================================ 账号面板（account-panel.ts，首页和画布页共用） */
const apText = (key, fallback, params) => typeof window.popT === 'function' ? window.popT(key, params) : (params ? fallback.replace(/\{\{(\w+)\}\}/g, (_, k) => String(params[k] == null ? '' : params[k])) : fallback)
const apEsc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const apPts = (n) => String(Math.sign(Number(n) || 0) * Math.round(Math.abs(Number(n) || 0)))
const AP_SVG = (vb, body) => '<svg viewBox="' + vb + '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>'
const AP_ICO = {
  pen: AP_SVG('0 0 18 18', '<path d="M11.6 3.6l2.8 2.8M3.4 14.6l.6-3.2 8.4-8.4a1.4 1.4 0 0 1 2 0l.8.8a1.4 1.4 0 0 1 0 2l-8.4 8.4z"/>'),
  cli: AP_SVG('0 0 18 18', '<rect x="2" y="3.2" width="14" height="11.6" rx="2.4"/><path d="M5.6 7.2 7.9 9.4 5.6 11.6M10 11.6h2.8"/>'),
  admin: AP_SVG('0 0 18 18', '<rect x="2.5" y="2.5" width="5" height="5" rx="1"/><rect x="10.5" y="2.5" width="5" height="5" rx="1"/><rect x="2.5" y="10.5" width="5" height="5" rx="1"/><rect x="10.5" y="10.5" width="5" height="5" rx="1"/>'),
  shop: AP_SVG('0 0 16 16', '<path d="M2.4 5.2h11.2l-.7 7.1a1.5 1.5 0 0 1-1.5 1.3H4.6a1.5 1.5 0 0 1-1.5-1.3z"/><path d="M5.6 5.2V4a2.4 2.4 0 0 1 4.8 0v1.2"/>'),
  out: AP_SVG('0 0 18 18', '<path d="M11.4 12.6V14a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 14V4a1.6 1.6 0 0 1 1.6-1.6h5.2A1.6 1.6 0 0 1 11.4 4v1.4M15.4 9H7.2M13 6.6 15.4 9 13 11.4"/>'),
  lang: AP_SVG('0 0 18 18', '<circle cx="9" cy="9" r="6.5"/><path d="M9 2.5c-2 2-3.2 4.1-3.2 6.5s1.2 4.5 3.2 6.5M9 2.5c2 2 3.2 4.1 3.2 6.5S11 13.5 9 15M2.5 9h13"/><path d="M3 6h12M3 12h12"/>'),
  back: AP_SVG('0 0 16 16', '<path d="M10 3L5 8l5 5"/>'),
  xsm: AP_SVG('0 0 9 9', '<path d="M2 2l5 5M7 2L2 7"/>'),
  /* 月牙和太阳两枚都发，显示哪一枚交给 CSS（:root.light）—— 面板只在拿到 me 时渲一次，条件渲染会停在切换之前那一枚 */
  theme: '<svg class="th-n" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M15.2 10.6A6.6 6.6 0 0 1 7.4 2.8a6.6 6.6 0 1 0 7.8 7.8z"/></svg>' +
    '<svg class="th-d" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="3.4"/><path d="M9 1.6v1.8M9 14.6v1.8M1.6 9h1.8M14.6 9h1.8M3.8 3.8l1.3 1.3M12.9 12.9l1.3 1.3M14.2 3.8l-1.3 1.3M5.1 12.9l-1.3 1.3"/></svg>',
  x: AP_SVG('0 0 16 16', '<path d="M4 4l8 8M12 4l-8 8"/>'),
}

/** Shared identity and account actions. o.theme selects the page theme handler. */
function apPanelHtml(me, o) {
  const name = me.name || me.username || me.sub
  const face = me.picture ? '<img src="' + apEsc(me.picture) + '" alt="">' : apEsc(Array.from(String(name))[0] || '·')
  const canManage = me.role === 'owner' || (me.admin && Array.isArray(me.admin.pages) && me.admin.pages.length > 0)
  return '<div class="ap-id"><span class="ap-face">' + face + '</span><span class="ap-nm">' +
      '<b>' + apEsc(name) + '</b><i>' + (me.nickname ? apEsc(apText('account:account', '账号 {{name}}', {name:me.accountName || me.username})) + ' · ' : '') +
      apEsc(me.role === 'owner' ? apText('account:owner', '所有者') : apText('account:member', '成员')) + '</i></span></div>' +
    (canManage ? '<a class="ap-row" href="/canvas?admin=1">' + AP_ICO.admin + apEsc(apText('account:admin', '后台管理')) + '</a>' : '') +
    /* 昵称（10-13）：TV Show、后台、画布上一律昵称优先；留空退回账号名 */
    '<button class="ap-row" onclick="editNickname()" title="' + apEsc(apText('account:nicknameTitle', '改成你想被大家看到的名字。TV Show 和后台都优先显示昵称')) + '">' + AP_ICO.pen + apEsc(apText('account:editNickname', '修改昵称')) + '</button>' +
    /* 语言切换（2026-11-20）*/
    '<button class="ap-row" onclick="apOpenLang()">' + AP_ICO.lang + '语言 / Language' +
      '<span style="margin-left:auto;font-size:12px;color:var(--dim)">' + apLangLabel() + ' ›</span></button>' +
    '<button class="ap-row" onclick="' + (o.theme || 'apToggleTheme()') + '" title="' + apEsc(apText('account:themeTitle', '在夜间和白天之间切换。选择记在这台机器上，换台机器要再选一次')) + '">' +
      AP_ICO.theme + apEsc(apText('account:theme', '模式切换')) + '<span class="ap-sw"></span></button>' +
    /* 阶段 O1：单机版也有账号密码登录，所以始终显示退出按钮 */
    '<div class="ap-sep"></div>' +
    '<a class="ap-row" href="/oauth/logout">' + AP_ICO.out + apEsc(apText('account:logout', '退出登录')) + '</a>'
}

/* 悬停开、离开 180ms 之后才关 —— 鼠标从头像挪到面板要斜着走，中途会蹭出 .tavw 一两帧，立刻关就点不到里面的行 */
let apT = 0
window.apHover = (on) => {
  clearTimeout(apT)
  const box = document.getElementById('topMenuBox')
  if (!box) return
  if (on) box.classList.add('on')
  else apT = setTimeout(() => box.classList.remove('on'), 180)
}
/** 头像点击：触屏和键盘上没有「悬停」；点外面关掉，监听只在开着的时候挂 */
window.topMenu = (ev) => {
  if (ev) ev.stopPropagation()
  clearTimeout(apT)
  const box = document.getElementById('topMenuBox')
  if (!box) return
  if (!box.classList.toggle('on')) return
  const away = (e) => {
    if (e.target.closest('.tavw')) return
    box.classList.remove('on')
    document.removeEventListener('click', away)
  }
  setTimeout(() => document.addEventListener('click', away), 0)
}
/** 首页那一套没有自己的主题函数：跟画布页 setTheme 同一份存法（localStorage 的 pop_theme + :root.light） */
window.apToggleTheme = () => {
  const on = !document.documentElement.classList.contains('light')
  document.documentElement.classList.toggle('light', on)
  try { localStorage.setItem('pop_theme', on ? 'light' : 'dark') } catch (e) {}
}

/* ── 语言切换（2026-11-20）
   支持的语言列表。flag 是 Emoji 旗，自称用本语言写。
   available:true = 本站已上线；available:false = 界面显示但不可切换（带 ✕ 标记）。
   首期仅 zh-CN 和 en 可用；其余保留位，让用户看到「路线图」。 */
const AP_LANGS = [
  { code: 'zh-CN', flag: '🇨🇳', name: '简体中文',         available: true  },
  { code: 'zh-TW', flag: '🇹🇼', name: '繁體中文',         available: false },
  { code: 'en',    flag: '🇺🇸', name: 'English',          available: true  },
  { code: 'ja',    flag: '🇯🇵', name: '日本語',            available: false },
  { code: 'ko',    flag: '🇰🇷', name: '한국어',            available: false },
  { code: 'fr',    flag: '🇫🇷', name: 'Français',          available: false },
  { code: 'de',    flag: '🇩🇪', name: 'Deutsch',           available: false },
  { code: 'es',    flag: '🇪🇸', name: 'Español',           available: false },
  { code: 'ru',    flag: '🇷🇺', name: 'Русский',           available: false },
  { code: 'pt',    flag: '🇧🇷', name: 'Português (Brasil)',available: false },
  { code: 'it',    flag: '🇮🇹', name: 'Italiano',          available: false },
  { code: 'id',    flag: '🇮🇩', name: 'Bahasa Indonesia',  available: false },
  { code: 'tr',    flag: '🇹🇷', name: 'Türkçe',            available: false },
  { code: 'th',    flag: '🇹🇭', name: 'ไทย',               available: false },
]

/** 读当前语言代码（从注入的引导数据或 Cookie） */
function apCurrentLocale() {
  if (window.__POPXTV_I18N__) return window.__POPXTV_I18N__.locale
  const m = (document.cookie || '').match(/(?:^|;\s*)popxtv-locale=([^;]+)/)
  return m ? m[1] : 'zh-CN'
}

/** 拿当前语言的自称（用于主面板那一行的右侧提示） */
function apLangLabel() {
  const cur = apCurrentLocale()
  const found = AP_LANGS.find(l => l.code === cur)
  return found ? found.name : cur
}

/** 渲染语言子面板内容 */
function apLangPanelHtml() {
  const cur = apCurrentLocale()
  let grid = ''
  for (const l of AP_LANGS) {
    const isCur = l.code === cur
    const cls = 'ap-lng-btn' + (isCur ? ' cur' : '') + (l.available ? '' : ' off')
    const badge = l.available ? '' : '<span class="ap-lng-x" aria-hidden="true">' + AP_ICO.xsm + '</span>'
    const click = l.available && !isCur ? ' onclick="apSwitchLang(\'' + l.code + '\')"' : ''
    const aria = isCur ? ' aria-pressed="true"' : (l.available ? '' : ' aria-disabled="true"')
    grid += '<button class="' + cls + '"' + click + aria + ' title="' + apEsc(l.name) + '">' +
      '<span class="ap-lng-flag" aria-hidden="true">' + l.flag + '</span>' +
      '<span class="ap-lng-nm">' + apEsc(l.name) + '</span>' +
      badge + '</button>'
  }
  return '<div class="ap-lng-hd">' +
    '<button class="ap-lng-back" onclick="apCloseLang()" aria-label="' + apEsc(apText('common:back', '返回')) + '">' + AP_ICO.back + '</button>' +
    '<span>' + apEsc(apText('account:switchLanguage', '切换语言')) + '</span></div>' +
    '<div class="ap-lng-grid">' + grid + '</div><p data-lang-error role="alert"></p>'
}

/** 打开语言子面板（用内容替换 topMenuBox） */
window.apOpenLang = () => {
  const box = document.getElementById('topMenuBox')
  if (!box) return
  box.dataset.apMain = box.innerHTML   // 保存主视图 HTML
  box.innerHTML = apLangPanelHtml()
}

/** 关闭语言子面板，回到主视图 */
window.apCloseLang = () => {
  const box = document.getElementById('topMenuBox')
  if (!box || !box.dataset.apMain) return
  box.innerHTML = box.dataset.apMain
  delete box.dataset.apMain
}

/** 切换语言：PUT /api/me/locale，成功后重新加载 */
let apSwitchBusy = false
window.apSwitchLang = async (code) => {
  if (apSwitchBusy || !AP_LANGS.some(l => l.code === code && l.available) || code === apCurrentLocale()) return
  apSwitchBusy = true
  let edited = false
  const markEdited = () => { edited = true }
  document.addEventListener('input', markEdited, true)
  document.addEventListener('change', markEdited, true)
  document.addEventListener('pointerdown', markEdited, true)
  document.addEventListener('keydown', markEdited, true)
  const box = document.getElementById('topMenuBox')
  const error = box && box.querySelector('[data-lang-error]')
  if (error) error.textContent = ''
  try {
    if (typeof window.popCheckLocaleChange === 'function') {
      const allowed = await window.popCheckLocaleChange()
      if (allowed !== true) {
        if (error) error.textContent = typeof allowed === 'string' ? allowed : apText('account:unsaved', '页面有未保存的修改，请先保存后再切换语言')
        return
      }
    }
    if (typeof window.popBeforeLocaleChange === 'function' && await window.popBeforeLocaleChange() === false) return
    if (edited) { if (error) error.textContent = apText('account:unsaved', '页面有未保存的修改，请先保存后再切换语言'); return }
    const res = await fetch('/api/me/locale', {method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({locale:code})})
    if (!res.ok) throw new Error('locale_save_failed')
    if (edited) { if (error) error.textContent = apText('account:unsaved', '页面有未保存的修改，请先保存后再切换语言'); return }
    window.location.reload()
  } catch (e) {
    if (error) error.textContent = apText('account:switchFailed', '语言切换失败，请重试')
  } finally {
    document.removeEventListener('input', markEdited, true)
    document.removeEventListener('change', markEdited, true)
    document.removeEventListener('pointerdown', markEdited, true)
    document.removeEventListener('keydown', markEdited, true)
    apSwitchBusy = false
  }
}

/** 改完昵称之后页面要做什么（重画面板、顶栏头像、提示）。各页自己挂 */
window.apNickDone = window.apNickDone || null
/**
 * 改昵称（10-13）。服务端判长度和保留字（PUT /api/me/nickname），这里只管填、存、回显；错误就写在对话框里，不依赖页面的 toast。
 */
const apCurrent = () => (typeof me !== 'undefined' && me) || window.apMe || null
window.editNickname = () => {
  const me = apCurrent()
  if (!me) return
  const box = document.getElementById('topMenuBox'); if (box) box.classList.remove('on')
  let d = document.getElementById('apNick')
  if (!d) { d = document.createElement('dialog'); d.id = 'apNick'; d.className = 'apn'; document.body.appendChild(d) }
  const account = me.accountName || me.username || ''
  d.innerHTML = '<div class="apn-h">' + apEsc(apText('account:editNickname', '修改昵称')) + '<button class="apn-x" aria-label="' + apEsc(apText('common:close', '关闭')) + '" data-apn-close>' + AP_ICO.x + '</button></div>' +
    '<div class="apn-b"><label class="apn-l" for="apNickIn">' + apEsc(apText('account:nickname', '昵称')) + '</label>' +
    '<input class="apn-in" id="apNickIn" maxlength="20" placeholder="' + apEsc(account) + '" value="' + apEsc(me.nickname || '') + '">' +
    '<div class="apn-hint">' + apEsc(apText('account:nicknameHint', 'TV Show 和后台都会优先显示昵称。最多 20 个字，留空就用账号名「{{account}}」。', {account})) + '</div>' +
    '<div class="apn-err" id="apNickErr"></div>' +
    '<div class="apn-f"><button class="apn-no" data-apn-close>' + apEsc(apText('common:cancel', '取消')) + '</button><button class="apn-ok" id="apNickOk">' + apEsc(apText('common:save', '保存')) + '</button></div></div>'
  for (const b of d.querySelectorAll('[data-apn-close]')) b.onclick = () => d.close()
  d.showModal()
  const input = document.getElementById('apNickIn'), ok = document.getElementById('apNickOk'), err = document.getElementById('apNickErr')
  input.focus(); input.select()
  const save = async () => {
    if (ok.disabled) return
    ok.disabled = true; ok.textContent = apText('account:saving', '正在保存…'); err.textContent = ''
    try {
      const r = await api('/me/nickname', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nickname: input.value }) })
      Object.assign(me, { name: r.name, nickname: r.nickname, accountName: r.accountName })
      d.close()
      if (typeof window.apNickDone === 'function') window.apNickDone(r)
    } catch (e) { err.textContent = e.message; ok.disabled = false; ok.textContent = apText('common:save', '保存') }
  }
  ok.onclick = save
  input.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) save() }
}
`
