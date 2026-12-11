/**
 * 原生控件那层皮 —— **七张页面共一份**（2026-09-16，用户点名）。
 *
 * 用户当天指的是同一件事在四个地方各冒一次头：后台耗点那个数字框右边顶出来的
 * 上下小箭头（图1）、充值页金额框上同一颗（图5）、画布三栏和「历史资产」弹窗
 * 滚动条两头那对三角（图2/3/4）。**它们全是浏览器默认皮，不是我们画的** ——
 * 所以它不是某一处的样式漏改，是「我们从来没给原生控件定过基线」。
 *
 * 为什么非得有这个文件，而不是各页各写一遍：
 *
 *   · 全站 `type=number` 有 30 处、横跨 10 个文件（后台 / 充值 / 财务 / 导演台 /
 *     智能剪辑 / 画布…）。逐处写等于三十份抄本，下一个人加第 31 处照样是裸的。
 *   · 滚动条更糟：`::-webkit-scrollbar` 在仓库里已经有六十来条规则，各写各的宽度和颜色，
 *     而写过 `-button` 的只有六个选择器（canvas.ts 的 #gbar .g-up / #catCard .c-ctxt /
 *     #cat .c-list，finance-controls.ts 的 .fc-pop / .fin-table-wrap / [data-result]）。
 *     也就是说**有人一处一处地补过** —— 补到哪儿哪儿干净，没补到的就是用户截的那几张图。
 *     一件要靠逐处补的事，正说明它该有个基线。
 *
 * 挂载点选在 `server.ts` 拼页那一层（`externalize` 之前），因为那儿是七张页面
 * **唯一的共同出口**。往每张页面的 CSS 常量里各插一段，等于又造了七份抄本。
 *
 * 位置是 `<head>` 紧后 —— 也就是**各页自己那段 `<style>` 之前**。
 * 这样特异性相同的时候后写的赢，任何一页想改回来、或者想要更细的滚动条，
 * 照旧在自己那段里写就行，不用回来动这个文件。
 *
 * 这一段带 `data-chrome` 属性，所以 `externalize` 不会把它抠成外链
 * （那儿的规矩是「带属性的一律不碰」）——几百字节留在页面里，
 * 换来的是它一定在所有外链样式表之前生效，不用赌加载次序。
 */

/**
 * 只定**浏览器默认皮盖不住的那几件**，不碰颜色尺寸之外的任何行为。
 *
 * 数字框：`appearance:textfield` 是给 Firefox 的，两条 `-webkit-*-spin-button`
 * 是给 Chromium 的，两边都要写。去掉箭头之后框照样能键入、照样认上下方向键，
 * 丢的只有「拿鼠标点那两颗」——而那两颗在我们这套暗色里本来就丑得像块补丁。
 *
 * 滚动条：`-button{display:none}` 才是这一轮的正题，但**不能只写这一条** ——
 * 只要有任何一条 `::-webkit-scrollbar*` 规则命中，Chromium 就整个切到自定义渲染，
 * 没被指定的部分会画成透明，滚动条会直接消失。所以宽度/轨道/滑块得一起给齐。
 *
 * 那几个数不是现挑的，是**照全站已有的那份配方原样抄的**：10px 宽、透明轨道、
 * 滑块 `var(--cffffff66)` + 999px 圆角 + 2px 透明边 + `background-clip:padding-box`
 * （那两句是让滑块看着比轨道细一圈的办法）。canvas.ts 和 page.ts 里这副配方各写过一遍，
 * 一模一样 —— 也就是说这份基线不会在任何一页引入新长相，只是把它铺到没写过的地方。
 *
 * **颜色必须走令牌，不能写 `#ffffff66`。** theme.ts 白天主题把 `--cffffff66`
 * 整个重映射成 `#00000066`（theme.ts:137），硬编码那个白值在白天就是一条白底上的白滑块。
 * 七张页面实测都拿得到调色板（`/shop` `/detail` 也在内，当场读 `getPropertyValue` 验的），
 * 而且自定义属性是按计算值解析的、跟样式表先后无关 —— 这一段插在调色板**之前**照样取得到值。
 */
export const CHROME_CSS = String.raw`
input[type=number]{appearance:textfield;-moz-appearance:textfield}
input[type=number]::-webkit-outer-spin-button,
input[type=number]::-webkit-inner-spin-button{-webkit-appearance:none;appearance:none;margin:0}
::-webkit-scrollbar{width:10px;height:10px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:var(--cffffff66);border-radius:999px;
  border:2px solid transparent;background-clip:padding-box}
::-webkit-scrollbar-thumb:hover{background:var(--cffffff8c);background-clip:padding-box}
::-webkit-scrollbar-button{display:none;width:0;height:0}
::-webkit-scrollbar-corner{background:transparent}
`

/*
 * 媒体请求的 Service Worker 注册（web/media-sw.js，为什么要它见 server.ts 的 mayOffload）。
 * 跟着这一段一起进每张页面，所以只写这一处。注册失败（隐私模式、不是 https）就算了：没有它图照旧由服务端转发，只是不分流。
 */
const SW = "<script>if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('/media-sw.js',{updateViaCache:'none'}).catch(function(){})</script>"

const TAG = '<style data-chrome>' + CHROME_CSS + '</style>' + SW

/**
 * 插进一张拼好的整页里。
 *
 * 认 `<head>` 优先，没有就退到第一段 `<style>` 之前 —— 七张页面里
 * 「一定有 `<style>`」比「一定有 `<head>`」更靠得住（登录页那种小页面是裸的
 * `<!doctype>` + `<meta>` 开头）。两个都没有的页面本来也没有要修的控件，原样返回。
 */
export function withChrome(html: string): string {
  const head = html.indexOf('<head>')
  if (head >= 0) return html.slice(0, head + 6) + TAG + html.slice(head + 6)
  const style = html.indexOf('<style')
  if (style >= 0) return html.slice(0, style) + TAG + html.slice(style)
  return html
}
