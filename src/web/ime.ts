/**
 * 「这一下按键是不是输入法的」—— 画布页和首页共用一份判据（page.ts 拼进 CANVAS_JS，home.ts 拼在首页和项目页两个 shell 的脚本最前面）。
 *
 * 用户 2026-09-25 报的：中英文切换的时候很容易把话不小心发出去。根因是中文输入法里
 * 打英文单词的常见手法是**敲完字母按回车上屏**，而 Agent 输入框的 Enter = 发送，
 * 按键处理里没有让开输入法 —— 那一下回车在浏览器看来就是一个 key === 'Enter'。
 * 对齐 Codex 的手感：拼字时的回车只上屏，上屏之后再按一次回车才发。
 *
 * 三家浏览器报法不一样，只判一条哪一条都会漏：
 *
 *   - Chrome / Edge / Firefox（macOS）：拼字中的 keydown 带 isComposing = true，
 *     Chrome 还带 keyCode 229；回车上屏那一下也是（compositionend 在它**之后**才发）
 *   - Safari（macOS / iOS）：回车上屏时**先**发 compositionend、**再**发 keydown，
 *     这时 isComposing 已经是 false，只剩 keyCode 229 认得出来 ——
 *     所以只判 isComposing 在 Safari 上照样误发（首页那份原来就是这么漏的）
 *   - Windows 上的 Chrome / Edge / Firefox：拼字中 key 报 'Process'、keyCode 229，
 *     key 不是 'Enter'，原来就碰不上；判 229 顺手把它也归进来
 *
 * 第四条是兜底，**只在 Apple 的 WebKit 上开**（Safari，以及 iOS 上所有浏览器 —— 它们内核都是 WebKit）：
 * compositionend 之后紧跟着的**第一个** keydown、而且 100ms 以内，也算输入法的。
 * 那是同一次按键派出来的两个事件，万一哪个版本在这一下连 229 都不带，靠它接住
 * （ProseMirror 为同一件事兜的也是这一层，也只在 Safari 上开）。
 * 只认紧跟着的第一个：拿空格选词上屏时，紧跟着的是那个空格自己的 keydown，
 * 名额被它用掉，人接着按的回车不会被吞。时间差可能是负的（keydown 的时间戳取自系统按键时刻，
 * 比 compositionend 派发得早），负的照样算「紧跟着」。
 * 不在别家开，是因为安卓输入法（Gboard）打英文也是拼字态，回车可能也是先收拼字、再发一个
 * 真回车 —— 那一下是要发送的，吞掉就成了「手机上要按两次」。
 *
 * 标记挂在 window 的捕获阶段、按事件对象记：同一个 keydown 被好几层监听各判一次
 * （确认框在 document 捕获阶段、输入框在自己身上），结论必须一样 ——
 * 要是「判一次就清掉」，先判的那层会把后面那层的结论吃掉。
 *
 * 调用方的写法统一是**按键处理的第一行** if (imeKey(e)) return：
 * 拼字时的 Enter / Esc / 方向键 / 退格全归输入法（Esc 是取消拼字、方向键是翻候选），
 * 我们一个都不接，也不 preventDefault。
 *
 * 包成幂等的 IIFE、以分号起头：它会被拼进别的脚本中间，前一段没收分号的话会被当成调用；
 * 同一页万一拼进两份，第二份直接让开，不会重复挂监听。
 */
export const IME_JS = String.raw`
;(function () {
  if (window.imeKey) return
  const webkit = /^Apple/.test(navigator.vendor || '')
  let endAt = -1, tail = null
  if (webkit) {
    addEventListener('compositionend', (e) => { endAt = e.timeStamp }, true)
    addEventListener('keydown', (e) => {
      tail = endAt >= 0 && e.timeStamp - endAt < 100 ? e : null
      endAt = -1
    }, true)
  }
  window.imeKey = (e) => Boolean(e) && (e.isComposing || e.keyCode === 229 || e === tail)
})();
`
