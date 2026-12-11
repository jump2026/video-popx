/**
 * 裸类名撞车的闸。
 *
 * CLAUDE.md 记了「三个会反复咬人的坑」，这是第四个 —— 咬得最多的那个：
 * 到 2026-08-14 已经六回，`.tb` / `.tabs` / `.au` / `.fr` / `.tp` / `.bd`。
 *
 * 坑长这样：page.ts 和 canvas.ts 里有一批**裸类名**的全局规则（`.tp{…}`、`.bd{…}`），
 * 我在 Agent 段里写 `#agt .a-ask .bd{…}`，以为 `#agt` 把它圈住了。
 * 圈住的只有我**显式写了**的那几个属性 —— 没写的（height、border、background、display）
 * 照旧从全局那条漏进来。第六回的现场：设置弹窗里「通知设置」那四个字实测长成
 * 600×32、四边 1px 边、r8、底 rgba(38,38,38,.8)、display:flex、cursor:pointer ——
 * 一句说明文字看着像一颗能点的按钮，鼠标移上去还跟着变色。
 * 旁边同级的「协作模式」是 29 高、无边、透明、block。两行本该一模一样。
 *
 * 为什么必须做成脚本：这类错**看不出来**。单看一行不觉得哪儿不对，
 * 要跟旁边同级那一行对比着量才发现。而且症状离原因几千行远 ——
 * 另一个会话改素材卡的 `.bd`，坏的是 Agent 的删除确认弹窗。
 *
 *   node scripts/check-css.ts          # 只查登记过的作用域（见 SCOPES）
 *   node scripts/check-css.ts --all    # 连「今天不漏」的也列出来
 *   node scripts/check-css.ts --wide   # 全文件扫，噪音很大，见下
 *
 * **为什么只查登记过的几个作用域，不全文件扫。** 全文件扫过一次：38 处「会漏」，
 * 里面绝大多数是**正当的**层叠写法 —— 先写一条 `.pd-sel{…}` 当底子，
 * 再写 `#ped.crop .pd-sel{…}` 改其中一两个属性，剩下的**本来就是要继承的**。
 * 从 CSS 文本上看，这跟撞车一模一样：都是「同名全局规则 + 带作用域的覆盖」。
 * 分得开这两者的是「这个名字归谁」——`.pd-sel` 只在 `#ped` 里发出来，
 * 那条全局规则就是它自己的底子；`.bd` 有 19 处在节点卡上、1 处在 Agent 弹窗里，
 * 那就是两拨人借同一个名字。这件事光看 CSS 判不了，得数 HTML 是谁发的，
 * 而我们的 HTML 是拼字符串拼出来的，静态数不准。
 *
 * 所以退一步：**按作用域登记**。登记的那几个（现在只有 #agt）里面，
 * 规矩是「自己的类名一律带前缀」，于是「叶子类名有同名全局规则」在这里面
 * 只可能是事故，一条误报都没有 —— 手工扫那一遍就是这个结果：
 * 71 个短类名里挑出 3 个，`.bd` `.dim` `.tp`，三个全是真的。
 * 别人的段要进来，往 SCOPES 里加一条，前提是那一段也守「自己的名字带前缀」。
 */
import { readFileSync } from 'node:fs'

const FILES = ['src/web/page.ts', 'src/web/canvas.ts', 'src/web/board.ts', 'src/web/scriptv2.ts', 'src/web/screenplay.ts']

/**
 * 守「自己的类名一律带前缀」的作用域。key 是选择器第一节，pfx 是它自己的前缀。
 * 带 pfx 的叶子类名一眼就知道是自己的，不用查；不带的才要查有没有同名全局规则。
 *
 * `shared` 是这一段**故意借用**的全局组件名单。区别在于「谁定义了这个名字」：
 * 撞车是两拨人各自发同名的 HTML、互相不知道；借用是这一段**就想要**全局那条当底子
 * （管理台的页签本来就是全局那个 .tabs 组件，只在这儿改了外边距）。
 * 每加一条要写清楚借的是谁 —— 空着不写等于把这个作用域的报警关掉一格。
 */
const SCOPES: { at: string; pfx: string[]; who: string; shared?: string[] }[] = [
  // scp- 是剧本创作（src/web/screenplay.ts）挂进抽屉的那几块：模式菜单、芯片、表单、计费卡，2026-09-27 登记
  { at: '#agt', pfx: ['a-', 'agt', 'scp-'], who: '画布右栏 Agent 抽屉' },
  // 二次确认弹层。它用的还是 Agent 那一族的 a- 名字（同一套视觉），
  // 只是宿主搬出了抽屉 —— 抽屉带 transform，关着的时候 fixed 遮罩会被关在里面
  { at: '#ask', pfx: ['a-', 'agt'], who: '二次确认弹层（原在 #agt 里）' },
  { at: '#vclip', pfx: ['vc-'], who: '视频卡剪辑条' },
  { at: '#emp', pfx: ['e-'], who: '空画布引导' },
  // 脚本 NEW 整屏编辑器（src/web/scriptv2.ts），2026-09-24 登记。sv-dot 和卡面共用（同一套三步圆点）
  { at: '#sv2', pfx: ['sv-'], who: '脚本 NEW 整屏编辑器' },
  // 剧本创作的编辑器和剧本设定器弹窗（src/web/screenplay.ts），2026-09-27 登记
  { at: '#scpe', pfx: ['scp-'], who: '剧本编辑器' },
  { at: '#scpd', pfx: ['scp-'], who: '剧本设定器弹窗' },
  // 管理台。成员那屏叫 mb-，模型那屏叫 mdl-，2026-09-02 成员卡改版时补登记的。
  // **说清楚它拦不住什么**：同一天那次事故（格子的类名直接写成栏键 out，
  // 撞上导出弹窗的 .out，那一格长成了输入框）这道闸**看不见** ——
  // 出事的是 HTML 里拼出来的 class 串，这儿只读 CSS 规则，而 #members 里从头到尾
  // 没有一条选择器提到过 .out。登记进来管的是这一段往后写的 CSS，不是那一次。
  // 借用两个：.tabs 是全局那个页签组件本体，.ph 是审核那屏的二维码占位（同 .qr 一族）。
  // af- 是 10-12 拆出来的「工程」页签。它头一版的次要按钮叫 .af-btn.ghost，撞上画布拖动影子那条全局 .ghost
  // （position:absolute + pointer-events:none），详情栏底下两颗按钮点不动、还把栏底撑破 20px —— 这道闸当时就报了，是没跑。
  { at: '#members', pfx: ['mb-', 'mdl-', 'ag-', 'af-'], who: '管理台（成员卡 / 模型卡 / 助手底座 / 工程）', shared: ['tabs', 'ph'] },
]

type Rule = { file: string; line: number; sel: string; props: Set<string> }

/**
 * 从源文件里捞 CSS 规则。这几个文件是 String.raw 模板，CSS 就是纯文本躺在里面，
 * 所以不用管模板边界 —— 认「选择器 { 属性: 值 }」这个形状就够。
 * 注释先剥掉（换行留着，行号才对得上）：注释里的花括号会把规则切错。
 */
function rules(file: string): Rule[] {
  const src = readFileSync(file, 'utf8')
  const out: Rule[] = []
  const clean = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const re = /([^{}\n;]+(?:\n[^{}\n;]*)?)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(clean))) {
    const sel = m[1].trim().replace(/\s+/g, ' ')
    if (!/^[.#@:a-zA-Z[]/.test(sel) || !/[.#]/.test(sel)) continue
    if (sel.includes('=>')) continue
    const props = new Set<string>()
    for (const d of m[2].split(';')) {
      const k = d.split(':')[0].trim()
      if (/^[a-z-]+$/.test(k)) props.add(k)
    }
    if (!props.size) continue
    out.push({ file, line: clean.slice(0, m.index).split('\n').length, sel, props })
  }
  return out
}

/** 一整条都只是 .foo（可带伪类/伪元素），没有祖先、没有 id —— 也就是「全局裸类名」 */
function bareClasses(sel: string): string[] {
  const names: string[] = []
  for (const one of sel.split(',')) {
    const s = one.trim()
    if (!s || s.includes(' ') || s.includes('>') || s.includes('#')) return []
    const m = s.match(/^\.([\w-]+)(?:::?[\w-]+(?:\([^)]*\))?)*$/)
    if (!m) return []
    names.push(m[1])
  }
  return names
}

/** 这条选择器最末一节里出现的类名。`#agt .a-ask .bd:hover` → ['bd'] */
function leafClasses(sel: string): string[] {
  const out = new Set<string>()
  for (const one of sel.split(',')) {
    const parts = one.trim().split(/\s+|>/).filter(Boolean)
    if (parts.length < 2) continue // 只有一节的不是「被圈住的」
    for (const m of parts[parts.length - 1].matchAll(/\.([\w-]+)/g)) out.add(m[1])
  }
  return [...out]
}

const wide = process.argv.includes('--wide')
const wantAll = process.argv.includes('--all')
const all = FILES.flatMap(rules)

/** 全局裸类名 → 它一共声明了哪些属性（同名多条并起来：`.tb,.tp` 和 `.tp` 是两条） */
const globals = new Map<string, { props: Set<string>; where: string[] }>()
for (const r of all) {
  for (const n of bareClasses(r.sel)) {
    const g = globals.get(n) || { props: new Set<string>(), where: [] }
    for (const p of r.props) g.props.add(p)
    g.where.push(r.file + ':' + r.line)
    globals.set(n, g)
  }
}

/** 这条规则在哪个登记过的作用域里；--wide 下所有带祖先的规则都算 */
function scopeOf(sel: string) {
  const head = sel.trim().split(/\s+|>/)[0] || ''
  for (const s of SCOPES) if (head === s.at || head.startsWith(s.at + '.') || head.startsWith(s.at + ':')) return s
  return wide ? { at: head.slice(0, 24), pfx: [] as string[], who: '（--wide）' } : null
}

type Hit = { at: string; sel: string; name: string; who: string; leak: string[]; where: string[] }
const leaky: Hit[] = [], safe: Hit[] = []

for (const r of all) {
  if (bareClasses(r.sel).length) continue // 自己就是那条全局规则
  const sc = scopeOf(r.sel)
  if (!sc) continue
  for (const n of leafClasses(r.sel)) {
    if (sc.pfx.some((p) => n.startsWith(p))) continue // 带自己前缀的，不用查
    if (sc.shared?.includes(n)) continue               // 明说了是借全局那条当底子的
    const g = globals.get(n)
    if (!g) continue
    const leak = [...g.props].filter((p) => !r.props.has(p)).sort()
    const hit: Hit = { at: r.file + ':' + r.line, sel: r.sel, name: n, who: sc.who, leak, where: g.where }
    ;(leak.length ? leaky : safe).push(hit)
  }
}

for (const h of leaky) {
  console.log('✗ ' + h.at + '  ' + h.sel + '   —— ' + h.who)
  console.log('    .' + h.name + ' 有同名全局裸规则（' + [...new Set(h.where)].join(' ')
    + '），这些属性会从那儿漏进来：' + h.leak.join(' '))
  console.log('    改法：把这一处连 CSS 带发 HTML 的地方一起改名、带上本段前缀，'
    + '别指望作用域前缀压得住 —— 它只压得住你显式写了的属性')
}

if (safe.length) {
  console.log((leaky.length ? '\n' : '') + '· ' + safe.length + ' 处重名但今天不漏'
    + '（全局那条声明的属性我都显式写了）' + (wantAll ? '：' : '，加 --all 看清单'))
  if (wantAll) for (const h of safe) {
    console.log('    ' + h.at + '  ' + h.sel + '  ← .' + h.name + ' ' + [...new Set(h.where)].join(' '))
  }
  console.log('  这一类是**下一次事故的预备队**：全局那条一加属性就开始漏，'
    + '而加的人不会知道有人在借这个名字')
}

if (leaky.length) {
  console.log('\n' + leaky.length + ' 处会漏')
  process.exit(1)
}
console.log('\n登记的 ' + (wide ? '全部' : SCOPES.length + ' 个') + '作用域里没有会漏的重名'
  + '（扫了 ' + all.length + ' 条规则、' + globals.size + ' 个全局裸类名）')
