/**
 * 随包发的字面这条链的闸：**四份 `@font-face` 抄本别走散、栈别走散、发不出来别没人知道。**
 *
 * 为什么要一道闸。这条链上有四个环，断任何一环，症状**都只在别人机器上出现**，
 * 而且都长成同一个样子 ——「字看着粗一档」，本机（Linux 无头 Chrome）一切正常：
 *
 *   ① 栈里写着 Inter → ② 页面里有 `@font-face` → ③ url 指的名字在白名单里 → ④ 文件真在盘上
 *
 * 断 ① 是白发字面（栈里没人要它）；断 ② 是白放文件（谁都不知道有这份字面）；
 * 断 ③ 是 404；断 ④ 是 404。四种都不报错、不影响功能，只是拉丁字母悄悄换回
 * `Microsoft YaHei` 来画，比正常无衬线粗一档 —— 2026-08-21 用户报的就是这个现象，
 * 从报上来到定位到字面，隔了三小时。所以值得一条命令挡住。
 *
 * **最要紧的是「四份抄本」这件事。** 前端是 `String.raw` 模板串、里面不许插值
 * （见 CLAUDE.md 那条坑），所以 `@font-face` 那块**只能在四份壳里各抄一遍**：
 * page.ts 的主壳、page.ts 的登录页、home.ts 的外壳、account.ts 的接入页。
 * 抄本会走散，而走散之后坏掉的那一页**不是你改的那一页** —— 这正是静态闸的活儿。
 *
 *   node scripts/check-fonts.ts
 */
import { readFileSync, statSync } from 'node:fs'
import { FONTS } from '../src/web/fonts.ts'

const FILES = ['src/web/page.ts', 'src/web/home.ts', 'src/web/account.ts', 'src/web/canvas.ts',
  'src/web/board.ts', 'src/web/shop.ts']

const src = new Map(FILES.map((f) => [f, readFileSync(f, 'utf8')]))
const lineOf = (text: string, at: number) => text.slice(0, at).split('\n').length
/** 抄本要比的是「浏览器看到的东西」，缩进换行不算差异 */
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

const bad: string[] = []

// ---------------------------------------------------------------- ① 主字体栈
/**
 * 判据是「family 列表里有 `-apple-system`」= 这是全站主栈。
 * 不按 `body{` 找：CSS 是拼出来的，body 那条规则前后有什么不好静态确定；
 * 而按 `-apple-system` 找**不会误抓** —— `font:14px/1 inherit`（shop.ts）、
 * `font:12px/1.4 ui-monospace…`（代码块）、Agent 对话区那条以 `ui-sans-serif` 开头的，
 * 都不该跟主栈比，它们也确实不含这一项。谁哪天要新写一条含 `-apple-system` 的栈，
 * 那本来就该跟主栈一字不差，被抓住是对的。
 */
const stacks: { file: string; line: number; list: string }[] = []
for (const [file, text] of src) {
  for (const m of text.matchAll(/font: ?[0-9][0-9.]*px\/[0-9.]+ ([^;}\n]*-apple-system[^;}]*)/g)) {
    stacks.push({ file, line: lineOf(text, m.index), list: flat(m[1]) })
  }
}
const lists = new Set(stacks.map((s) => s.list))
if (lists.size !== 1) {
  bad.push('主字体栈有 ' + lists.size + ' 个版本，应当只有一个：\n'
    + [...lists].map((l) => '    ' + stacks.filter((s) => s.list === l)
      .map((s) => s.file + ':' + s.line).join(' ') + '\n      ' + l).join('\n'))
}
/** 栈里写了名字却不发字面 = 这一项等于没写。反过来（发了没人要）由 ② 那条抓。 */
const stack = stacks[0]?.list ?? ''
if (stack && !/"?Inter"?/.test(stack)) {
  bad.push('主字体栈里没有 Inter，但仓库里发着这份字面 —— 要么把它写回栈里，'
    + '要么把 assets/fonts/ 和字体路由一起删掉')
}

// ------------------------------------------------------- ② 四份抄本 + 逐壳配对
/**
 * `@font-face\s*\{` 不会命中注释里的「@font-face」—— 那些后面跟的是中文或全角括号，
 * 不是空白加左花括号。块里没有嵌套花括号，所以 `[^}]*` 到第一个 `}` 就是整块。
 */
const faces: { file: string; line: number; css: string }[] = []
for (const [file, text] of src) {
  for (const m of text.matchAll(/@font-face\s*\{[^}]*\}/g)) {
    faces.push({ file, line: lineOf(text, m.index), css: flat(m[0]) })
  }
}
const shapes = new Set(faces.map((f) => f.css))
if (shapes.size > 1) {
  bad.push('@font-face 的 ' + faces.length + ' 份抄本走散成了 ' + shapes.size + ' 个版本：\n'
    + [...shapes].map((c) => '    ' + faces.filter((f) => f.css === c)
      .map((f) => f.file + ':' + f.line).join(' ') + '\n      ' + c).join('\n'))
}
/**
 * 逐文件配对：有几条主栈就该有几块 `@font-face`。
 *
 * 这一条抓的是**新加一份壳忘了抄**（0 块对 1 条栈），也抓反过来
 * （抄了块但那份壳的 body 没用主栈，字面白发）。按文件数不按「壳」数，
 * 是因为壳是拼字符串拼出来的、静态数不准；而「主栈和字面写在同一份文件里」
 * 这条习惯今天四份壳都成立，破了它就该有人来看一眼。
 */
for (const [file] of src) {
  const s = stacks.filter((x) => x.file === file).length
  const f = faces.filter((x) => x.file === file).length
  if (s !== f) {
    bad.push(file + ' 里 ' + s + ' 条主字体栈对 ' + f + ' 块 @font-face —— '
      + (s > f ? '有壳没抄字面声明（那一页的 Inter 不会被下载）'
        : '抄了字面声明但没有用主栈的 body（要么多抄了一份，要么栈被改走了）'))
  }
}

// ----------------------------------------------------- ③④ url → 白名单 → 盘上
for (const f of faces) {
  const url = f.css.match(/url\("([^"]+)"\)/)?.[1]
  if (!url) { bad.push(f.file + ':' + f.line + ' 的 @font-face 里读不出 url()'); continue }
  const name = FONTS[url]
  if (!name) {
    bad.push(f.file + ':' + f.line + ' 要 ' + url + '，但它不在 src/web/fonts.ts 的白名单里 ——'
      + ' 这条路由只发白名单里的名字，现在这一页拿到的是 404')
    continue
  }
  try {
    const n = statSync('assets/fonts/' + name).size
    if (!n) bad.push('assets/fonts/' + name + ' 是个空文件')
  } catch {
    bad.push('assets/fonts/' + name + ' 不在盘上，但 ' + url + ' 指着它')
  }
}

// ---------------------------------------------------------------- 反过来那一头
/** 白名单里登记了、四份壳里没人要 —— 不是错，但发着一份没人下载的文件，值得说一声 */
for (const url of Object.keys(FONTS)) {
  if (!faces.some((f) => f.css.includes('"' + url + '"'))) {
    console.log('· ' + url + ' 在白名单里，但没有任何 @font-face 引用它'
      + '（发得出去，没人会去下）')
  }
}

if (bad.length) {
  console.log('字面这条链断了 ' + bad.length + ' 处：\n')
  for (const b of bad) console.log('  ✗ ' + b)
  console.log('\n断了任何一处的症状都一样：那一页的拉丁字母悄悄换回系统字体来画，'
    + '比正常无衬线粗一档，本机看不出来。原委见 assets/fonts/README.md')
  process.exit(1)
}
console.log('字面这条链完整：' + stacks.length + ' 条主字体栈同一个版本、'
  + faces.length + ' 块 @font-face 一字不差、' + Object.keys(FONTS).length + ' 份字面在盘上')
