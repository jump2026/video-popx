/**
 * 发出去之前把页面里的注释摘掉。
 *
 * 起因是一件很容易被忽略的事：`page.ts` / `canvas.ts` / `home.ts` 整个文件就是一个
 * `String.raw` 模板，也就是说**文件里的注释不是给我们自己看的，是直接发给浏览器的**。
 * canvas.ts 从第 15 行往下全在模板里，浏览器「查看源代码」能一行不差地读到我们
 * 边写边留的工程日志 —— 那些是给维护者看的取舍记录，不是产品的一部分。
 * 顺带的好处是整页小一大截（`/canvas` 一次要发几百 KB，注释占了将近三成）。
 *
 * 所以做法是**只在发出去的那一刻摘**，仓库里的注释一个字不动：
 * 想知道为什么这么写，永远去看源码；用户拿到的是一份干净的页面。
 *
 * 三个入口：
 *
 * - `lean(html)` —— 整页。摘掉 HTML 注释，再进 `<style>` / `<script>` 各摘各的
 * - `stripCss(src)` / `stripJs(src)`
 *
 * ## 为什么不能拿正则删
 *
 * `/\/\/.*$/` 这种写法会把 `'https://…'` 里的双斜杠当成注释开头，把半行代码吃掉；
 * `/\*[\s\S]*?\*\//` 会踩到 `content:"/*"`。字符串、模板串、正则字面量里长得像注释的
 * 东西必须原样留着，所以下面是个老老实实的状态机，一个字符一个字符走。
 *
 * ## 万一状态机判错了
 *
 * JS 里 `/` 既可能是除号也可能是正则开头，这件事没有词法层面的完美解法
 * （得先知道上一个 token 是值还是运算符）。下面用「回看上一个有意义的字符 +
 * 关键字表」来判，覆盖得了我们自己写的代码，但不敢说覆盖所有写法。
 * 所以摘完**先编译一遍**（`new AsyncFunction(src)`，只编译不执行）：
 * 摘之前编得过、摘之后编不过，说明状态机判错了，那就原样发出去 ——
 * 页面能用永远比页面干净重要。
 */

/** 只编译不执行。用 AsyncFunction 是为了让顶层 `await` 也算合法 */
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as
  new (body: string) => unknown

function compiles(src: string): boolean {
  try {
    new AsyncFunction(src)
    return true
  } catch {
    return false
  }
}

/** 标识符字符。判断 `/` 前面是不是一个值 */
const isWord = (c: string) => /[A-Za-z0-9_$]/.test(c)

/**
 * 这些关键字后面跟的 `/` 一定是正则，不是除号。
 *
 * 少了这张表，`return /\d+/.test(s)` 会被当成「return 除以…」，
 * 于是从那个斜杠一路吃到下一个斜杠为止 —— 半行代码就没了。
 */
const REGEX_AFTER = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'case', 'do', 'else', 'yield', 'await',
])

/** 取 out 末尾那个单词，用来查上面那张表 */
function tailWord(s: string): string {
  let i = s.length
  while (i > 0 && isWord(s[i - 1])) i--
  return s.slice(i)
}

/**
 * 摘 JS 注释。字符串 / 模板串 / 正则字面量里的内容原样留着。
 *
 * 块注释换成一个空格而不是直接删：`a/**\/b` 删干净就粘成 `ab` 了。
 * 行注释停在换行符前面，换行本身留着 —— 少了它，`return` 后面的自动分号补全会变。
 */
export function stripJs(src: string): string {
  let out = ''
  let i = 0
  let last = '' // 上一个有意义的字符
  let inTpl = false
  const tplStack: number[] = [] // 每进一层 ${ 压一个当时的花括号深度
  let brace = 0

  const push = (s: string) => {
    out += s
    const t = s.trimEnd()
    if (t) last = t[t.length - 1]
  }

  while (i < src.length) {
    const c = src[i]
    const d = src[i + 1]

    if (inTpl) {
      if (c === '\\') { out += src.slice(i, i + 2); i += 2; continue }
      if (c === '`') { push(c); inTpl = false; i++; continue }
      if (c === '$' && d === '{') {
        out += '${'
        tplStack.push(brace)
        inTpl = false
        i += 2
        last = '{'
        continue
      }
      out += c
      i++
      continue
    }

    if (c === '/' && d === '/') {
      const j = src.indexOf('\n', i)
      i = j < 0 ? src.length : j
      continue
    }
    if (c === '/' && d === '*') {
      const j = src.indexOf('*/', i + 2)
      // 块注释里可能夹着换行，删掉之后行号会错位，但发出去的东西不需要对行号
      out += ' '
      i = j < 0 ? src.length : j + 2
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      while (j < src.length) {
        if (src[j] === '\\') { j += 2; continue }
        if (src[j] === c) { j++; break }
        j++
      }
      push(src.slice(i, j))
      i = j
      continue
    }
    if (c === '`') { push(c); inTpl = true; i++; continue }
    if (c === '{') { brace++; push(c); i++; continue }
    if (c === '}') {
      if (tplStack.length && brace === tplStack[tplStack.length - 1]) {
        tplStack.pop()
        inTpl = true
        push(c)
        i++
        continue
      }
      brace--
      push(c)
      i++
      continue
    }
    if (c === '/') {
      // 是正则还是除号：上一个有意义的字符是值（标识符 / 数字 / 右括号 / 引号）就是除号，
      // 但 return、typeof 这些关键字也以标识符字符结尾，得再查一次词表
      const word = tailWord(out)
      const div = last && (isWord(last) || last === ')' || last === ']' || last === '}' ||
        last === '"' || last === "'" || last === '`') && !REGEX_AFTER.has(word)
      if (div) { push(c); i++; continue }
      let j = i + 1
      let cls = false // 在 [...] 里，斜杠不算结束
      while (j < src.length) {
        const e = src[j]
        if (e === '\\') { j += 2; continue }
        if (e === '\n') break // 正则不能跨行，走到这儿说明前面判错了，交给编译那道闸
        if (e === '[') cls = true
        else if (e === ']') cls = false
        else if (e === '/' && !cls) { j++; break }
        j++
      }
      while (j < src.length && isWord(src[j])) j++ // 后缀 gimsuy
      push(src.slice(i, j))
      i = j
      continue
    }
    push(c)
    i++
  }

  // 一行只剩空白的（整行都是注释的那些）收掉，别留一屏空行
  const clean = out.replace(/[ \t]+$/gm, '').replace(/\n{2,}/g, '\n\n')
  if (compiles(src) && !compiles(clean)) {
    console.warn('[lean] JS 注释剥离后语法不过，原样发出（去 src/web/lean.ts 看为什么）')
    return src
  }
  return clean
}

/** 摘 CSS 注释。只需要认字符串，`content:"/*"` 这种不能被吃掉 */
export function stripCss(src: string): string {
  let out = ''
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '/' && src[i + 1] === '*') {
      const j = src.indexOf('*/', i + 2)
      out += ' '
      i = j < 0 ? src.length : j + 2
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      while (j < src.length) {
        if (src[j] === '\\') { j += 2; continue }
        if (src[j] === c) { j++; break }
        j++
      }
      out += src.slice(i, j)
      i = j
      continue
    }
    out += c
    i++
  }
  return out.replace(/[ \t]+$/gm, '').replace(/\n{2,}/g, '\n')
}

/**
 * 整页。HTML 注释直接删，`<style>` 和 `<script>` 里的交给上面两位。
 *
 * 页面常量是模块加载时就拼好的静态串，所以这一趟在启动时跑一次，每个请求零开销。
 */
export function lean(html: string): string {
  let out = ''
  let i = 0
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const j = html.indexOf('-->', i + 4)
      i = j < 0 ? html.length : j + 3
      continue
    }
    const tag = html.startsWith('<script', i) ? 'script' : html.startsWith('<style', i) ? 'style' : ''
    if (tag) {
      const open = html.indexOf('>', i)
      const close = open < 0 ? -1 : html.indexOf('</' + tag, open)
      if (open < 0 || close < 0) { out += html[i]; i++; continue }
      const body = html.slice(open + 1, close)
      out += html.slice(i, open + 1) + (tag === 'script' ? stripJs(body) : stripCss(body))
      i = close
      continue
    }
    out += html[i]
    i++
  }
  return out
}
