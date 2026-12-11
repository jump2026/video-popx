/**
 * 查「裸类选择器撞车」。
 *
 *   node scripts/css-clash.ts
 *
 * 为什么需要它：`page.ts` 把 CANVAS_CSS / BOARD_CSS 拼进**同一个** style 标签，
 * 把 CANVAS_JS / BOARD_JS 拼进**同一个** script 标签（page.ts 里那两行 ${...}）。
 * 所以这三份文件共享一个 CSS 作用域和一个 JS 顶层作用域 —— 一个裸的 `.t{...}`
 * 是全局规则，一个顶层 `function bdIco()` 是全局函数。
 *
 * 已经踩过两次，两次都**不报错、只是静静地长错**：
 *
 * 1. `bdIco` —— canvas 和 board 各有一个同名顶层函数，后拼进去的 board 版通吃，
 *    拉片卡上三颗维度图标和 ⇄ 全是空的（拿到的是 board 版对未知 id 返回的空 svg）。
 * 2. `.t` —— page.ts 里 `.t` 是**吐司**（panel 底 + 1px 边 + 3px 青色左条 + padding 8/13）。
 *    拉片卡上「视频素材」「拆解维度」两行标题就地长成了两块吐司，18 的行高被撑成 36。
 *    是用户先看出来的，不是我们查出来的。
 *
 * 这个脚本查的是**类名**那一半（函数名那一半在下面 `--fn` 里）。它按「A 文件里的
 * 裸单类规则」×「B 文件标签上用到的类名」求交集 —— 报出来的不一定是错的
 * （有些短类名是三份共用的工具类，比如 .dim / .num），但每一条都得是你认得的。
 * 新加类名之后跑一遍，多出来的那条就是新撞的。
 */
import { readFileSync } from 'node:fs'

const FILES = { page: 'src/web/page.ts', canvas: 'src/web/canvas.ts', board: 'src/web/board.ts' }

/** 已知且有意共用的工具类。加进来之前先确认它在三处的**样式是同一份**，不是碰巧同名 */
const SHARED = new Set(['dim', 'spacer', 'tabs', 'kind', 'num', 'ph', 'fw', 'out', 'lbl', 'cell', 'drop', 'vars'])

type Sets = Record<string, Set<string>>

const read = (f: string) => readFileSync(f, 'utf8')

/** 裸的单类选择器：`.foo{` 或 `.foo,`，且前面不是别的选择器的一截（`.a .foo{` 不算） */
function bareRules(src: string): Set<string> {
  const out = new Set<string>()
  for (const m of src.matchAll(/(^|[{}\n,])\s*\.([a-zA-Z][\w-]*)\s*(?=[,{])/g)) out.add(m[2]!)
  return out
}

/** 标签上真的写了的类名。`class="a b"` 和 `classList.add('x')` 两条路都算 */
function usedClasses(src: string): Set<string> {
  const out = new Set<string>()
  for (const m of src.matchAll(/class="([^"$]*)"/g)) {
    for (const c of m[1]!.split(/\s+/)) if (c) out.add(c)
  }
  for (const m of src.matchAll(/classList\.(?:add|remove|toggle|contains)\(.([\w-]+)./g)) out.add(m[1]!)
  return out
}

/** 顶层函数名。`function foo(` 顶格写的那种 —— 拼进同一个 script 之后它们互相盖 */
function topFns(src: string): Set<string> {
  const out = new Set<string>()
  for (const m of src.matchAll(/\n\s{0,2}function\s+([A-Za-z_$][\w$]*)\s*\(/g)) out.add(m[1]!)
  return out
}

const bare: Sets = {}
const used: Sets = {}
const fns: Sets = {}
for (const [k, f] of Object.entries(FILES)) {
  const s = read(f)
  bare[k] = bareRules(s)
  used[k] = usedClasses(s)
  fns[k] = topFns(s)
}

let bad = 0
const keys = Object.keys(FILES)

/**
 * `page.ts` 是**外壳**：`#cbar` / `#tbar` / `#board` 那几个容器的标签写在它里面，
 * 样式写在 canvas.ts / board.ts。所以 `canvas → page`、`board → page` 这两个方向
 * 天生就该有交集，那是分工不是撞车。
 *
 * 危险的是反过来 —— page.ts 自己那些短名字的组件类（`.t` 是吐司、`.who` 是头像行）
 * 落到 canvas / board **动态拼出来**的标签上，以及 canvas 和 board 互相落。
 * 那种没人会想到去查，症状还只是「长得不对」而不是报错。
 */
const BY_DESIGN = new Set(['canvas→page', 'board→page'])

console.log('— 裸类选择器 × 别处的标签 —')
for (const a of keys) {
  for (const b of keys) {
    if (a === b || BY_DESIGN.has(`${a}→${b}`)) continue
    const hit = [...bare[a]!].filter((c) => used[b]!.has(c) && !SHARED.has(c))
    if (hit.length) {
      bad += hit.length
      console.log(`  ${a} 的 .${hit.join(' / .')}  →  长在 ${b} 的标签上`)
    }
  }
}
if (!bad) console.log('  干净')

console.log('— 顶层函数重名 —')
let dup = 0
for (let i = 0; i < keys.length; i++) {
  for (let j = i + 1; j < keys.length; j++) {
    const hit = [...fns[keys[i]!]!].filter((n) => fns[keys[j]!]!.has(n))
    if (hit.length) {
      dup += hit.length
      console.log(`  ${keys[i]} × ${keys[j]}：${hit.join(' ')}  ← 后拼进去的那份通吃`)
    }
  }
}
if (!dup) console.log('  干净')

console.log(`\n共 ${bad} 处类名撞车、${dup} 处函数重名。`)
if (bad || dup) process.exitCode = 1
