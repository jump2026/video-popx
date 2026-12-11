/**
 * 把 mascot.ts 变成能拼进 CANVAS_JS 的浏览器脚本。
 *
 * 别的前端模块都是 String.raw 模板串，里面只能写 JS；mascot.ts 是从 bloub 搬来的引擎，
 * 带类型、带泛型，硬改成模板串等于把 500 行 TS 手工降级，还得守 CLAUDE.md 那条反引号禁忌。
 * 所以走另一条路：**启动时读它自己的源码，用 Node 的原生类型剥离（strip 模式，和运行仓库的
 * 那套是同一个）剥掉类型，再包成一个 IIFE 挂到 window.PopMascot**。
 *
 * 为什么是 strip 不是 transform：仓库跑 .ts 靠的就是 strip，一份文件两种模式过不了
 * 就意味着它在服务端也跑不起来 —— 一个模式，一次验证。代价是 mascot.ts 里不能用
 * 参数属性、enum、namespace 这些要 transform 的语法（那儿注释里记着）。
 *
 * 读一次进内存，之后只拼字符串（同 skill.ts / fonts.ts）。剥失败直接抛：
 * 这块少了顶栏只是少一颗球，但静默降级会让下一个人以为「引擎没加载」是浏览器的账。
 */
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { resolve } from 'node:path'

const SRC = readFileSync(resolve(import.meta.dirname, 'mascot.ts'), 'utf8')

/** 剥掉类型、去掉 export、包进 IIFE。`export const/class X` → 局部声明，末尾统一挂到 window */
function toBrowserScript(ts: string): string {
  const js = stripTypeScriptTypes(ts, { mode: 'strip' })
  const names: string[] = []
  const body = js.replace(/^export (const|class|function) ([A-Za-z_$][\w$]*)/gm, (_m, kind: string, name: string) => {
    names.push(name)
    return `${kind} ${name}`
  })
  // interface / type 已被 strip 抹成空行；剩下的 export 只该是上面三种
  if (/^export /m.test(body)) throw new Error('[mascot] 还有没处理的 export 形式，检查 mascot.ts')
  /* 开头那个分号不是多余的：这段拼在 page.ts 一句没带分号的 addEventListener(...) 后面，
     IIFE 的左括号会被当成对它的调用（"addEventListener(...) is not a function"，2026-09-23 预演当场撞上），
     整份画布脚本在第 522 行就死了。以分号起头，前面那句无论怎么收尾都断开。 */
  return '\n;/* ---- 莎莎的脸：从 src/web/mascot.ts 剥类型得来，别在这儿改，改源文件 ---- */\n'
    + '(function(){\n' + body + '\nwindow.PopMascot = { ' + names.join(', ') + ' };\n})();\n'
}

export const MASCOT_JS = toBrowserScript(SRC)
