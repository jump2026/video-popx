/**
 * 资源库网格的浏览器脚本和样式，拼进两张页面：画布（page.ts 的 CANVAS_JS / CANVAS_CSS）和首页的 /library（home.ts）。
 *
 * 三段，启动时拼一次：
 *   1. domain/library-search.ts 剥掉类型 —— 服务端搜和浏览器搜是同一份代码，三个入口同一个词出同一批（做法同 mascot-js.ts）；
 *   2. 国标 GB2312 那 6763 字的读音（约 25 KB）：只用来把**输入的**同音错字转成读音；库里用到的字由 /api/library 的 py 补齐
 *      （全表 2 万字 72 KB，进每张页面不值）；
 *   3. web/library-ui.js 网格本体。纯 JS 文件读进来，不进 String.raw 模板串。
 * 拼完包一层 IIFE，只往外挂 window.PopLib。开头那个分号的理由见 mascot-js.ts（拼在一句没带分号的语句后面）。
 */
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { resolve } from 'node:path'
import { pinyinMap, pinyinTableOf } from '../domain/library-search.ts'
import { PINYIN_TABLE } from '../domain/pinyin-table.ts'

const read = (rel: string) => readFileSync(resolve(import.meta.dirname, rel), 'utf8')

function searchScript(): string {
  const js = stripTypeScriptTypes(read('../domain/library-search.ts'), { mode: 'strip' })
  const body = js.replace(/^export (function|const|class) /gm, '$1 ')
  if (/^export /m.test(body)) throw new Error('[library-js] library-search.ts 里还有没处理的 export 形式')
  if (/^import /m.test(body)) throw new Error('[library-js] library-search.ts 不许 import 任何东西：它要原样进浏览器')
  return body
}

/** GB2312 一二级汉字：把 0xB0A1–0xF7FE 那片双字节按 GBK 解一遍，解得出来的就是 */
function gb2312Table(): string {
  const dec = new TextDecoder('gbk')
  const chars: string[] = []
  for (let hi = 0xb0; hi <= 0xf7; hi++) {
    for (let lo = 0xa1; lo <= 0xfe; lo++) {
      const c = dec.decode(new Uint8Array([hi, lo]))
      if (c.length === 1 && c !== '�') chars.push(c)
    }
  }
  return pinyinTableOf(chars, pinyinMap(PINYIN_TABLE))
}

export const LIB_JS = '\n;/* ---- 资源库网格：src/domain/library-search.ts + src/web/library-ui.js，别在这儿改 ---- */\n' +
  '(function(){\n' + searchScript() + '\nconst PY_GB = ' + JSON.stringify(gb2312Table()) + '\n' + read('library-ui.js') + '\n})();\n'

export const LIB_CSS = read('library-ui.css')
