/**
 * 前端那些 String.raw 模板文件的语法闸。
 *
 * CLAUDE.md「三个会反复咬人的坑」第一条要求每一轮都数一遍反引号和 ${，
 * 因为 page.ts / canvas.ts / account.ts / board.ts 整个文件各是一条模板串，
 * 里面多一个反引号（**包括写在注释里的**）就把文件劈开，而 tsc 报的错在几百行之外。
 *
 * 手工数有两个毛病：这台机器的 grep 是 ugrep，少个 -F 就永远报平安；
 * 而且「认得的那几处」是靠人记的，记错了没人拦。所以做成脚本：
 *
 *   node scripts/check-tpl.ts
 *
 * 它判的不是「出现了几个」，是**每一个出现在哪** ——
 * 模板外面（代码、文件头注释）随便写，模板里面只准两样：转义过的 \` 和登记过的插值。
 * 顺带把名字以 _JS 结尾的那几段抠出来编译一次（tsc 看不见 String.raw 里面，
 * 这一步才是真能拦住语法错的那个）。
 *
 * **要查哪些文件不再写死**（2026-08-14 改）：原来钉死四个，于是 home.ts / shop.ts /
 * lean.ts 这三个同样是 String.raw 的文件从来没进过闸 —— 闸看着在跑，其实漏了一半。
 * 改成扫出来。但「自动发现」有个反效果：新文件里的插值要是跟着自动放行，
 * 覆盖变广的同时判据变松了，等于拿广度换严格。所以白名单**按文件登记**（见 OK_IP）：
 * 没登记的文件，模板里出现任何插值都算错，让人显式加一条 —— 那一眼正是这道闸的价值。
 *
 * **两个漏洞，2026-08-14 补**（起因：我在 PAGE_SRC 的注释里写了一对反引号包代码，
 * 这道闸打出「7 个模板文件干净」，是 tsc 拦住的 —— 闸报了平安，正是它最不该做的事）：
 *
 * 1. **收尾之后那一截没人看**。散落在模板里的反引号会把区段就地截断，
 *    而截断点后面剩的那一截（我那次是「toast(msg, bad)`。page.ts 34 处…」）
 *    以前直接扔掉了，于是区段看着「正常收了尾」。现在要求收尾之后只准是
 *    空白 / `)` / `,` / `;` —— 出现别的就是这个反引号根本不是收尾。
 * 2. **开头认得太宽**。MARK 是「String.raw 紧跟一个反引号」，而 lean.ts 文件头注释里
 *    有一句拿反引号包着的 String.raw，那个收尾的反引号刚好跟它凑出 MARK ——
 *    于是闸给 lean.ts 报了一段「anon 5–8」的模板，那段东西根本不存在。
 *    现在开头必须是赋值形态（左边得有「名字 =」），不是的就当散文跳过并出声。
 *    这个文件自己也进过一次这个坑：MARK 拼出来正是为了别把自己扫进去，
 *    可注释里照原样写一遍就又凑出来了。所以 discover() 里另加了一条自己不扫自己。
 *
 * 还差一件（记在这儿，别当它已经做了）：page.ts 的 PAGE_SRC 是 HTML，里面那一大段
 * 内联 <script> 没被抠出来编译过。这轮那个错是 tsc 顺手拦下的，不是这道闸拦的 ——
 * 换一个「劈开之后剩下的部分刚好是合法 TS」的写法，两道闸就都放行了。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { mediaInputErrors } from '../src/gateway/limits.ts'
import { modeAcceptsAudio } from '../src/domain/modes.ts'

const BT = '`' // 反引号本体。这个文件自己不是模板文件，写字面量无妨
const IP = '${' // ${
const MARK = 'String.raw' + BT // 拼出来的，免得这个文件把自己扫进去

/** 从这几个目录往下找。别扫 node_modules / data / docs */
const ROOTS = ['src', 'scripts']

/**
 * 模板串里准出现的插值，**按文件登记**。
 * 加新的要连这张表一起改 —— 那正是要人过一眼的地方。
 * 文件不在表里 = 它的模板里一个插值都不准有。
 */
const OK_IP: Record<string, string[]> = {
  // Exact shared pure validator: browser and server use identical input limits.
  'src/web/canvas.ts': ['MEDIA_INPUT_VALIDATOR_JS', 'MODE_ACCEPTS_AUDIO_JS'],
  'src/web/page.ts': ['CSS', 'CANVAS_CSS', 'CANVAS_JS', 'BOARD_CSS', 'BOARD_JS', 'SCRIPTV2_CSS', 'SCRIPTV2_JS', 'SCREENPLAY_CSS', 'SCREENPLAY_JS', 'PALETTE_CSS', 'ACCOUNT_PANEL_CSS', 'ACCOUNT_PANEL_JS', 'SHARE_COMPOSER_CSS', 'SHARE_COMPOSER_JS', 'GEN_LOOK_CSS', 'GEN_LOOK_JS', 'ONBOARDING_CSS', 'ONBOARDING_JS'],
  // 账号面板（account-panel.ts）首页和画布页共用一份，2026-10-13 起；首页那边是字符串拼的，不走插值
  // 色板 130 阶要四份壳共用，抄四遍改一阶要改四处，漏一处就是「那个页面切白天还有一块黑的」。
  // 破例的理由和边界写在 src/web/theme.ts 顶部。
  'src/web/home.ts': ['PALETTE_CSS'],
  'src/web/account.ts': ['PALETTE_CSS'],
  'src/web/source-admin.ts': ['PALETTE_CSS'],
}

/** 这几个必须被扫到。哪天改名或者挪走了，闸要出声，不能安安静静少查一个 */
const MUST = ['src/web/page.ts', 'src/web/canvas.ts', 'src/web/account.ts', 'src/web/board.ts', 'src/web/scriptv2.ts', 'src/web/screenplay.ts']

type Region = { file: string; name: string; from: number; to: number; body: string }

/** 递归找出所有含 String.raw 模板的源文件 */
function discover(dir: string, out: string[] = []) {
  let ents: string[]
  try { ents = readdirSync(dir) } catch { return out }
  for (const e of ents.sort()) {
    if (e.startsWith('.') || e === 'node_modules') continue
    const p = join(dir, e)
    if (statSync(p).isDirectory()) { discover(p, out); continue }
    if (!/\.(ts|js|mts|cts)$/.test(e)) continue
    // 自己不扫自己：这个文件通篇在谈模板，注释里难免写到那两个字符，
    // 一写就被自己当成模板开头（MARK 拼出来只挡住了代码那一层，挡不住注释）
    if (p === 'scripts/check-tpl.ts' || p === join('scripts', 'check-tpl.ts')) continue
    if (readFileSync(p, 'utf8').includes(MARK)) out.push(p)
  }
  return out
}

/**
 * 走一遍文件，切出每一段模板串。
 *
 * 模板只可能从带 String.raw 的那一行开始 —— 所以在模板**外面**遇到的反引号
 * 一律是注释里的散文（account.ts 文件头就有三对），不算数。
 * 模板**里面**第一个没转义的反引号就是结尾。
 */
function scan(src: string, file: string) {
  const lines = src.split('\n')
  const regions: Region[] = []
  const bad: string[] = []
  const note: string[] = []
  let open: { name: string; from: number; buf: string[] } | null = null

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]
    const no = i + 1
    if (!open) {
      const k = ln.indexOf(MARK)
      if (k < 0) continue
      const m = ln.slice(0, k).match(/(\w+)\s*=\s*$/)
      // 不是赋值形态就不是模板开头。lean.ts 文件头那句拿反引号包着的 String.raw
      // 刚好跟收尾那个反引号凑出 MARK，以前会在这儿开一段不存在的模板出来
      if (!m) { note.push(file + ':' + no + ' 这儿的 String.raw' + BT + ' 不是赋值形态，当散文跳过'); continue }
      open = { name: m[1], from: no, buf: [] }
      // String.raw 那一行的反引号之后就已经是内容了（PAGE_SRC 的 <!doctype html> 就在这行）
      const rest = ln.slice(k + MARK.length)
      const end = unescaped(rest)
      if (end >= 0) {
        regions.push(close(file, open, rest.slice(0, end), no))
        tail(bad, file, open.name, no, rest.slice(end + 1))
        open = null
        continue
      }
      open.buf.push(rest)
      continue
    }
    const end = unescaped(ln)
    if (end >= 0) {
      open.buf.push(ln.slice(0, end))
      regions.push(close(file, open, open.buf.join('\n'), no))
      tail(bad, file, open.name, no, ln.slice(end + 1))
      open = null
      continue
    }
    open.buf.push(ln)
  }
  if (open) bad.push(file + ':' + open.from + ' 模板 ' + open.name + ' 没有收尾 —— 少了一个反引号，或者里面多了一个')

  // 模板里的 ${：只准这个文件登记过的那几处
  const ok = OK_IP[file] || []
  for (const r of regions) {
    const rl = r.body.split('\n')
    for (let i = 0; i < rl.length; i++) {
      let at = rl[i].indexOf(IP)
      while (at >= 0) {
        const name = (rl[i].slice(at + IP.length).match(/^(\w+)\}/) || [])[1] || ''
        if (!ok.includes(name)) {
          bad.push(file + ':' + (r.from + i) + ' 模板 ' + r.name + ' 里有插值 ' + IP + (name || '…')
            + ' —— 这会当成表达式求值。' + (ok.length
              ? '这个文件只登记了 ' + ok.join(' / ')
              : '这个文件一处都没登记：确认它真该有插值，再去 check-tpl.ts 的 OK_IP 里加一条'))
        }
        at = rl[i].indexOf(IP, at + 1)
      }
    }
  }
  return { regions, bad, note }
}

const close = (file: string, o: { name: string; from: number }, body: string, to: number): Region =>
  ({ file, name: o.name, from: o.from, to, body })

/**
 * 收尾那个反引号后面剩的那一截。真收尾只可能剩这些：什么都不剩（一行一个反引号）、
 * `)` `,` `;`（一行式模板当参数传出去）。剩下别的东西，说明这个反引号不是收尾，
 * 而是模板**里面**多出来的一个 —— 十次有九次是注释里拿反引号包了代码。
 */
function tail(bad: string[], file: string, name: string, no: number, rest: string) {
  if (/^[\s),;]*$/.test(rest)) return
  bad.push(file + ':' + no + ' 模板 ' + name + ' 收在这一行，可后面还剩「' + rest.trim().slice(0, 40) +
    '」—— 这个反引号八成不是收尾，是模板里多出来的一个（注释里别拿反引号包代码）')
}

/**
 * CSS 注释提前闭合。**2026-08-21 新加，起因是我自己踩的一次**：
 *
 * 我在 canvas.ts 的一条 CSS 注释里写「13/ 星星500星星 /20.15」记实测值，
 * 那两颗星加斜杠正好凑出一个注释结束符 —— web/lean.ts 的 stripCss 找的是
 * **第一个**结束符（indexOf），于是注释在 500 那儿就闭合了，
 * 剩下半句中文变成裸 CSS 文本，浏览器解析器把它**连着紧跟的那条规则一起吞掉**。
 * 症状是那条规则一声不响不生效（页签字重明明写了 500，量出来还是继承来的 400）。
 *
 * 三道现有的闸全部放行：tsc 看不见 String.raw 里面；反引号/插值那两道不管星号；
 * check-css.ts 查的是类名撞车。curl 下来的字节里那句 font-weight:500 **明明在**，
 * 所以连「有没有发出去」都验不出问题，只能靠在浏览器里读计算值才发现 —— 太贵了。
 *
 * stripJs 那一侧本来就防着这一类（它编译一遍，编不过就原样返回并出声），
 * 只有 CSS 这条路上什么都没有。所以在这儿补：
 * 拿和 stripCss **同一套**字符串识别走一遍，注释外面出现的结束符一律是事故 ——
 * 合法 CSS 里 `*` 紧跟 `/` 没有任何别的写法（选择器里的 `*` 后面不会是斜杠）。
 * 字符串照样要认，`content:"*\/"` 是合法的。
 */
function strayCommentEnd(text: string) {
  const hits: number[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '/' && text[i + 1] === '*') {
      const j = text.indexOf('*/', i + 2)
      i = j < 0 ? text.length : j + 2
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      while (j < text.length) {
        if (text[j] === '\\') { j += 2; continue }
        if (text[j] === c) { j++; break }
        j++
      }
      i = j
      continue
    }
    if (c === '*' && text[i + 1] === '/') { hits.push(i); i += 2; continue }
    i++
  }
  return hits
}

/**
 * 一段模板里所有该按 CSS 看的文本，连同它在模板里的起始偏移。
 * 两种来源：名字以 CSS 结尾的整段（CSS / CANVAS_CSS / BOARD_CSS），
 * 以及页面模板里的 <style> 块 —— 跟 lean() 划的是同一条界（它也是找 <style 到 </style）。
 */
function cssChunks(r: Region) {
  if (/CSS$/.test(r.name)) return [{ at: 0, text: r.body }]
  const out: { at: number; text: string }[] = []
  let i = 0
  for (;;) {
    const s = r.body.indexOf('<style', i)
    if (s < 0) break
    const open = r.body.indexOf('>', s)
    const close = open < 0 ? -1 : r.body.indexOf('</style', open)
    if (open < 0 || close < 0) break
    out.push({ at: open + 1, text: r.body.slice(open + 1, close) })
    i = close
  }
  return out
}

/** 这一行里第一个**没被转义**的反引号在哪。\` 不算 */
function unescaped(s: string) {
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== BT) continue
    let bs = 0
    for (let j = i - 1; j >= 0 && s[j] === '\\'; j--) bs++
    if (bs % 2 === 0) return i
  }
  return -1
}

let fail = 0
const files: string[] = []
for (const root of ROOTS) discover(root, files)

for (const m of MUST) {
  if (files.includes(m)) continue
  console.log('✗ ' + m + ' 没被扫到 —— 它要么改名挪走了，要么不再是 String.raw 模板。'
    + '闸不能少查一个文件还一声不吭，确认过就去改 MUST')
  fail++
}

const seen: Region[] = []
for (const f of files) {
  const { regions, bad, note } = scan(readFileSync(f, 'utf8'), f)
  for (const b of bad) { console.log('✗ ' + b); fail++ }
  for (const n of note) console.log('  · ' + n)
  for (const r of regions) {
    seen.push(r)
    const reg = OK_IP[f] ? '' : '（插值：一处都不准）'
    console.log('  ' + f + ' ' + r.name + ' ' + r.from + '–' + r.to
      + '（' + r.body.split('\n').length + ' 行）' + reg)
  }
}

/** CSS 注释提前闭合，见上面 strayCommentEnd */
for (const r of seen) {
  for (const ck of cssChunks(r)) {
    for (const off of strayCommentEnd(ck.text)) {
      // body 的第一行就是模板起始那一行，所以数它前面有几个换行加上去就是文件里的真行号
      const line = r.from + (r.body.slice(0, ck.at + off).match(/\n/g) || []).length
      const near = ck.text.slice(Math.max(0, off - 46), off + 2).replace(/\n/g, '⏎')
      console.log('✗ ' + r.file + ':' + line + ' ' + r.name + ' 里有一个多出来的注释结束符，'
        + '前文「…' + near + '」—— 注释在它之前就已经闭合了，剩下的半句会当成 CSS 发给浏览器，'
        + '把紧跟着的那条规则一起吞掉（症状：那条规则一声不响不生效）。'
        + '记实测值别用星号当分隔，写「13px、字重 500、行高 20.15」这种')
      fail++
    }
  }
}

/**
 * 抠出来编译一次。vm.Script 只编译不执行 —— 跟 node --check 一个效果，
 * 但不用落地临时文件。这几段是浏览器里的经典脚本，没有顶层 await，直接编就行。
 */
for (const r of seen) {
  if (!r.name.endsWith('_JS')) continue
  try {
    new vm.Script(r.file === 'src/web/canvas.ts' ? r.body.replace(IP + 'MEDIA_INPUT_VALIDATOR_JS}', mediaInputErrors.toString()).replace(IP + 'MODE_ACCEPTS_AUDIO_JS}', modeAcceptsAudio.toString()) : r.body, { filename: r.name })
    console.log('✓ ' + r.name + ' 语法干净')
  } catch (err) {
    // vm 报的行号是模板里的第几行，加上起始行才是文件里的真行号
    const m = String((err as Error).stack || '').match(/^[^\n]*:(\d+)\n/)
    const at = m ? '（' + r.name + ' 第 ' + m[1] + ' 行 ≈ ' + r.file + ' 第 ' + (r.from + Number(m[1])) + ' 行）' : ''
    console.log('✗ ' + r.name + ' 语法错' + at + '：' + (err as Error).message)
    fail++
  }
}

/*
 * 整页主脚本。上面那道只编名字以 _JS 结尾的段，而 page.ts 的主脚本写在 PAGE_SRC
 * （一整页 HTML）里 —— 全站最大的一段脚本（约 1.5 MB），从来没被编译过。
 * 2026-09-29 那里多了一个右括号，这道闸照样全绿，预演一打开就是
 * 「SyntaxError: Unexpected token ')'」、整页停在「载入中…」；
 * ship.ts 只跑这道和 check-css，要不是先截了一张图，就是对所有人发了一张白屏。
 * lean() 摘注释时编不过会**原样**把坏脚本发出去（它只保证不因为自己把页面弄坏），也拦不住。
 * 所以直接 import 发出去的那几张整页（插值都已经展开），里面每段经典脚本编一遍。
 * 这几个模块只拼字符串、不碰库，import 一次六百来毫秒。
 */
{
  const pages: [string, Record<string, unknown>][] = [
    ['src/web/page.ts', await import('../src/web/page.ts')],
    ['src/web/home.ts', await import('../src/web/home.ts')],
    ['src/web/account.ts', await import('../src/web/account.ts')],
    ['src/web/detail.ts', await import('../src/web/detail.ts')],
  ]
  let n = 0, bad = 0
  for (const [file, mod] of pages) {
    for (const [name, html] of Object.entries(mod)) {
      if (typeof html !== 'string' || !/^\s*<!doctype/i.test(html)) continue
      for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
        if (/\bsrc=|type=["']?(?:module|importmap|application\/)/i.test(m[1] || '') || !m[2].trim()) continue
        n++
        try {
          new vm.Script(m[2], { filename: name })
        } catch (err) {
          // 发出去的是摘过注释的版本，行号对不回源文件；把那一行原文印出来，拿它去 grep
          const ln = Number((String((err as Error).stack || '').match(/^[^\n]*:(\d+)\n/) || [])[1])
          const code = ln ? (m[2].split('\n')[ln - 1] || '').trim().slice(0, 160) : ''
          console.log('✗ ' + file + ' 的 ' + name + ' 第 ' + n + ' 段脚本语法错：' + (err as Error).message
            + (code ? '\n    出错那一行：' + code : ''))
          bad++
        }
      }
    }
  }
  fail += bad
  if (!bad) console.log('✓ 整页脚本 ' + n + ' 段语法干净')
}

/*
 * 同名覆盖。2026-09-01 用户报「素材库里点『从素材库移出』什么都不发生」，
 * 根因是 canvas.ts 里 function agtAsk(title, body)（二次确认）和
 * window.agtAsk = (i, k) => …（Agent 选项按钮）同名 —— 这几段是浏览器里的**经典脚本**，
 * 顶层函数声明本身就是 window 上的一个属性，后面那行赋值把前面整个盖掉。
 * 于是 await agtAsk('把「…」移出素材库？', …) 调进的是选项拾取器，
 * 第一行 agtMsgs[title] 是 undefined 直接 return，调用方拿到 undefined 就 return 了：
 * 不报错、不弹窗、不删除，从外面看就是「按钮坏了」。
 * tsc 拦不住（一个是声明、一个是 window 赋值，类型上各自成立），
 * 数反引号和查 CSS 名字更管不着 —— 只有在这儿数一遍名字才发现得了。
 * window.X = X 这种为了 inline onclick 的自赋值不算，那是同一个东西。
 */
for (const r of seen) {
  // 上面那段抠语法只认 _JS，这儿要宽一档：PAGE_SRC / ACCOUNT_SRC 也是脚本，
  // 撞车能撞在任何一段里。_CSS 是样式、_MAIN 是 HTML，跳过
  if (r.name.endsWith('_CSS') || r.name.endsWith('_MAIN')) continue
  const top = new Set<string>()
  for (const m of r.body.matchAll(/^(?:function|class)\s+([A-Za-z_$][\w$]*)/gm)) top.add(m[1])
  for (const m of r.body.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/gm)) top.add(m[1])
  for (const m of r.body.matchAll(/^window\.([A-Za-z_$][\w$]*)\s*=\s*([^\n]*)/gm)) {
    const [, name, rhs] = m
    if (!top.has(name)) continue
    if (rhs.trim().replace(/\s*\/\/.*$/, '') === name) continue   // window.X = X，自赋值
    const line = r.from + r.body.slice(0, m.index).split('\n').length
    console.log('✗ ' + r.file + ':' + line + ' ' + r.name + ' 里 window.' + name
      + ' 把同名的顶层 ' + name + ' 盖掉了 —— 经典脚本里顶层声明就是 window 上的属性，'
      + '后赋的这个赢。原来那个的调用方会静静地拿到错东西（不报错、不生效），换个名字')
    fail++
  }
}
if (!fail) console.log('✓ 没有 window.X 盖掉同名顶层声明')

if (fail) { console.log('\n' + fail + ' 处要改'); process.exit(1) }
console.log('\n' + files.length + ' 个模板文件干净（' + seen.length + ' 段模板）')
