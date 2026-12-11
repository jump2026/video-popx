/**
 * 验证 Agent 输入框那排芯片的两件行为：
 *   1. @ 进来的芯片，一次退格就整枚删掉（agtChipBefore / agtCaretEnd）
 *   2. 框选碰到分组时只浮分组那一枚，成员让位（agtCoveredByGroup）
 *
 * 原来还有第三条「『更多』那枚不给删」。**2026-09-03 摘了** —— 那枚芯片
 * 在 `a1bc3aa`（多选不再一股脑塞进对话框）连同它的 a-more 分支一起删干净了
 * （`canvas.ts` 那句「溢出这件事不存在」），`agtChipBefore` 里那道 a-more 判断
 * 也是同一次去掉的。留着它，门测的就是产品里不存在的 DOM ——
 * 而它报的红会盖住真出问题的那一天。
 *
 * 为什么要单开一个：这条判断全靠 Range/Selection 的真实语义 ——
 * 「光标后面还有没有东西」是 `range.toString()` 说了算，「前一个兄弟是谁」
 * 在文本节点和元素节点两种落点下走的是两条不同的分支。自己搭一套假 DOM 来测，
 * 测的是我对 Range 的理解，不是浏览器的行为，测过了也不作数。
 * 所以这里把函数**原样从 canvas.ts 抠出来**（不重抄一份，免得代码改了测试还绿），
 * 塞进真 Chromium，构造真的 contenteditable + Selection 跑。
 *
 *   node scripts/check-agt-chips.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const src = readFileSync(new URL('../src/web/canvas.ts', import.meta.url), 'utf8').split('\n')

/**
 * 抠函数：从签名那行到第一个**顶格** `}`。
 * CANVAS_JS 里的函数都顶格写，函数体内的收尾至少缩两格 ——
 * 认成 `  }` 会在第一个 if 块那儿就截断，抠出来是个缺收尾的残片，
 * 后面拼的测试代码被吞进函数体，症状是「Identifier 'el' has already been declared」。
 */
function grab(name: string) {
  const a = src.findIndex((l) => l.trim().startsWith(`function ${name}(`))
  if (a < 0) throw new Error(`canvas.ts 里找不到 ${name}`)
  for (let i = a + 1; i < src.length; i++) {
    if (src[i] === '}') return src.slice(a, i + 1).join('\n')
  }
  throw new Error(`${name} 没收尾`)
}

const fn = grab('agtChipBefore') + '\n' + grab('agtCaretEnd') + '\n' + grab('agtCoveredByGroup')

/** 芯片长什么样，照 agtTagHtml 那行；尾随空格照 agtTagIns 那行 */
const CHIP = '<span class="a-tag" contenteditable="false" data-tok="@图1" data-nid="n1"><b>图1</b></span>'

/**
 * 每个 case：怎么摆 DOM、光标落哪、期望 agtChipBefore 返回谁。
 * `at` 收到 el，返回 [容器, 偏移]；期望值写芯片的 data-tok，null 表示「交给浏览器默认行为」。
 */
const CASES = `[
  { name: '@完就退格（真实场景：芯片 + 尾随空格，光标在空格后）',
    html: CHIP + ' ', at: (el) => [el.lastChild, 1], want: '@图1' },

  { name: '光标夹在芯片和空格之间',
    html: CHIP + ' ', at: (el) => [el.lastChild, 0], want: '@图1' },

  { name: '芯片后面已经打了字 —— 退格该删字，不是删芯片',
    html: CHIP + ' 你好', at: (el) => [el.lastChild, 3], want: null },

  { name: '光标在字中间，后面还有字',
    html: CHIP + ' 你好', at: (el) => [el.lastChild, 2], want: null },

  { name: '纯文本没芯片',
    html: 'abc', at: (el) => [el.firstChild, 3], want: null },

  { name: '空输入框',
    html: '', at: (el) => [el, 0], want: null },

  { name: '芯片没有尾随空格，光标落在元素边界上',
    html: CHIP, at: (el) => [el, 1], want: '@图1' },

  { name: '两枚芯片，删最后那枚',
    html: CHIP + ' ' + CHIP2 + ' ', at: (el) => [el.lastChild, 1], want: '@图2' },


  { name: '选中了一段（非折叠选区）—— 让浏览器删选区',
    html: CHIP + ' abc', at: (el) => [el.lastChild, 1, el.lastChild, 4], want: null }
]`

const html = `<!doctype html><meta charset="utf-8"><body style="background:#1a1a1a;color:#eee;font:13px monospace">
<div id="agtIn" contenteditable="true" style="min-height:24px;border:1px solid #444;padding:6px"></div>
<pre id="out"></pre>
<script>
const $ = (s) => document.querySelector(s)
/* agtCoveredByGroup 要的那几样，喂假的：它只读 selN / 节点表，不碰 DOM */
let selN = new Set(), NODES = []
const G = () => ({ nodes: NODES })
const nodeById = (id) => NODES.find((n) => n.id === id) || null
const kidsOf = (gid) => NODES.filter((n) => n.parentId === gid)
${fn}
const CHIP = ${JSON.stringify(CHIP)}
const CHIP2 = ${JSON.stringify(CHIP.replace(/图1/g, '图2').replace('n1', 'n2'))}
const el = $('#agtIn')
window.R = []
for (const c of ${CASES}) {
  el.innerHTML = c.html
  const p = c.at(el)
  const r = document.createRange()
  r.setStart(p[0], p[1])
  if (p.length === 4) r.setEnd(p[2], p[3]); else r.collapse(true)
  const sel = window.getSelection()
  sel.removeAllRanges(); sel.addRange(r)
  let got = null, err = null
  try { const n = agtChipBefore(); got = n ? (n.dataset.tok || '(空tok)') : null }
  catch (e) { err = String(e) }
  window.R.push({ name: c.name, want: c.want, got, err, ok: !err && got === c.want })
}
/**
 * agtCaretEnd：光标必须落进**文本节点**里。
 * 落在元素边界上（startContainer 是那个 div）接着打的字会被塞进芯片内部 ——
 * 这是这工程咬过好几回的坑，所以断言的是落点类型，不是「有没有报错」。
 */
for (const c of [
  { name: '末尾是芯片（元素）—— 得补出文本节点再落进去', html: CHIP },
  { name: '末尾本来就是空格', html: CHIP + ' ' },
  { name: '末尾是用户打的字', html: CHIP + ' 你好' },
  { name: '空输入框', html: '' }
]) {
  el.innerHTML = c.html
  el.focus()
  let got, err = null
  try {
    agtCaretEnd()
    const r = window.getSelection().getRangeAt(0)
    const atEnd = r.startContainer.nodeType === 3 &&
      r.startOffset === r.startContainer.nodeValue.length &&
      !r.startContainer.nextSibling
    got = r.startContainer.nodeType === 3 ? (atEnd ? '文本节点末尾' : '文本节点但不在末尾') : '元素边界'
  } catch (e) { err = String(e) }
  window.R.push({ name: 'agtCaretEnd：' + c.name, want: '文本节点末尾', got, err, ok: !err && got === '文本节点末尾' })
}
/**
 * agtCoveredByGroup：选中里只要有祖先分组，成员就让位。
 * 算的是「最终会浮哪几枚」，照 agtPrepSync 里那句 list 的算法 ——
 * 逐个问 covered 不够，要看合起来的结果对不对。
 *
 * 两条操作路径都在下面：框选必然把分组一起圈进来（sel 里带 G）→ 一枚；
 * 点选点中的是成员本身（sel 里没有 G）→ 成员那几枚。
 */
const nd = (id, parentId) => ({ id, parentId: parentId || null, type: id[0] === 'G' ? 'group' : 'image' })
for (const c of [
  { name: '框住整个分组 —— 成员全让位',
    nodes: [nd('G'), nd('A', 'G'), nd('B', 'G'), nd('C', 'G')],
    sel: ['G', 'A', 'B', 'C'], want: 'G' },

  { name: '组内画小框只选两个 —— 照样只剩分组那一枚（框选碰到组就是组）',
    nodes: [nd('G'), nd('A', 'G'), nd('B', 'G'), nd('C', 'G')],
    sel: ['G', 'A', 'B'], want: 'G' },

  { name: '组套组，整个外层框住 —— 只剩最外那一枚',
    nodes: [nd('G1'), nd('G2', 'G1'), nd('A', 'G2'), nd('B', 'G2')],
    sel: ['G1', 'G2', 'A', 'B'], want: 'G1' },

  { name: '点选成员、分组不在选中里 —— 一枚都不让位（这是「只要组里那两个」的走法）',
    nodes: [nd('G'), nd('A', 'G'), nd('B', 'G')],
    sel: ['A', 'B'], want: 'A,B' },

  { name: '空分组',
    nodes: [nd('G')], sel: ['G'], want: 'G' },

  { name: '组外的节点跟着一起框 —— 它不属于任何组，照出',
    nodes: [nd('G'), nd('A', 'G'), nd('B', 'G'), nd('X')],
    sel: ['G', 'A', 'B', 'X'], want: 'G,X' },

  { name: 'parentId 成环（脏数据）—— 不许死循环',
    nodes: [{ id: 'A', parentId: 'B' }, { id: 'B', parentId: 'A' }],
    sel: ['A', 'B'], want: '' }
]) {
  NODES = c.nodes
  selN = new Set(c.sel)
  let got, err = null
  try {
    got = [...selN].map(nodeById).filter(Boolean)
      .filter((n) => !agtCoveredByGroup(n)).map((n) => n.id).join(',')
  } catch (e) { err = String(e) }
  window.R.push({ name: '分组：' + c.name, want: c.want, got, err, ok: !err && got === c.want })
}
$('#out').textContent = window.R.map(r => (r.ok ? 'PASS ' : 'FAIL ') + r.name).join('\\n')
</script>`

writeFileSync('/tmp/bs-test.html', html)

const shot = spawnSync(
  process.execPath,
  [new URL('./shoot.ts', import.meta.url).pathname, 'file:///tmp/bs-test.html', '/tmp/bs-test.png',
   '--proxy', '', '--wait', '800', '--step', 'eval JSON.stringify(window.R)'],
  { encoding: 'utf8' },
)
const out = shot.stdout + shot.stderr
const m = out.match(/\[\{.*\}\]/s)
if (!m) {
  console.error('没拿到结果，shoot.ts 的输出：\n' + out)
  process.exit(1)
}
const rows = JSON.parse(JSON.parse(m[0].startsWith('"') ? m[0] : JSON.stringify(m[0])))
let bad = 0
for (const r of rows) {
  const show = (v: unknown) => (v === null ? '不接管' : String(v))
  if (r.ok) console.log(`  ✓ ${r.name} → ${show(r.got)}`)
  else {
    bad++
    console.log(`  ✗ ${r.name}\n      期望 ${show(r.want)}，实得 ${show(r.err ?? r.got)}`)
  }
}
console.log(bad ? `\n${bad}/${rows.length} 条不对` : `\n${rows.length} 条全过`)
process.exit(bad ? 1 : 0)
