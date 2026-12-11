/**
 * 画布**前端**那半提示词引用的闸。**每轮跟另外几个闸一起跑。**
 *
 * `check-mentions.ts` 守的是服务端 `resolveMentions`：那句话真送出去之前变成了什么。
 * 这一份守的是它前面那一步 —— **药丸**：用户在提示词框里看见的那个预演。
 *
 * 为什么要单独守：这两半必须说同一句话，而它们**在两个文件里、用两套代码写**
 * （服务端 `domain/mentions.ts` 是纯 TS 函数，前端在 `web/canvas.ts` 的 `String.raw`
 * 模板串里）。走偏了是两种骗人，方向相反、都要花钱才看得见：
 *
 * - 药丸**亮着**说「指着林夏」，服务端到时候 error 拦下 —— 用户以为写对了，跑一次才知道；
 * - 药丸**灰着**说指不着，服务端其实认得 —— 用户会去改一句本来就对的话，越改越不对。
 *
 * 第二种我自己就差点写出来：前端比名字用的是节点身上的原值，而服务端比的是
 * `slotsOf` trim 过的那份（`check-mentions.ts` 第 99 条守的就是这个）。
 * 节点叫「  外景  」的时候，两边结论正好相反。所以这儿有一条专门守 trim。
 *
 * `tsc` 拦不住（模板串里的 JS 它看不见），`check-tpl.ts` 也拦不住
 * （它只编译语法、不跑）。只有真跑一遍。
 *
 * 跑法：把 `CANVAS_JS` 里那几个函数**按名字抠出来**，塞进 `vm` 跑。
 * 抠的判据是「顶层函数从 `function X(` 那行开始、到列 0 的 `}` 那行结束」——
 * 这个文件的缩进风格保证了它可靠（函数体一律缩进 2）。不按花括号配对数，
 * 因为这几个函数体里**本来就有花括号字符串**（`{{Node "…"}}` 那些提示语）。
 */
import vm from 'node:vm'
import { CANVAS_JS } from '../src/web/canvas.ts'

/** 从 CANVAS_JS 里抠一段顶层声明。`function X(…)` 或 `const X = …` 都认 */
function grab(name: string): string {
  const lines = CANVAS_JS.split('\n')
  const at = lines.findIndex(
    (l) => l.startsWith(`function ${name}(`) || l.startsWith(`const ${name} =`),
  )
  if (at < 0) throw new Error(`抠不到 ${name} —— 它改名了、或者不再是顶层声明`)
  if (lines[at].startsWith('const ')) return lines[at]
  for (let i = at + 1; i < lines.length; i++) if (lines[i] === '}') return lines.slice(at, i + 1).join('\n')
  throw new Error(`${name} 没找到列 0 的收尾花括号`)
}

const SRC = [
  'MENT_RE', 'MENT_NODE_RE', 'MENT_REF',
  'mentKind', 'mentList', 'mentName', 'mentRoster', 'mentNodeHit',
  /*
   * `segOn` 是 2026-08-2x 加的，加完这份闸就红了（`segOn is not defined`）——
   * `promptHTML` 里那一支 `if (segOn(n))` 是**无条件求值**的，走不进去也得先有它。
   * 它跟「药丸指着谁」无关，抠进来只为让那句 if 跑得过去。
   *
   * 同一支里面的 `SEG_RE` / `segBadge` **故意不抠**：那一支永远不进
   * （这副牌里没有 `segSrc`），而 `segBadge` 是四行的 `const`，
   * `grab` 对 `const` 只取一行 —— 抠进来反倒把整段 `vm` 劈成语法错。
   */
  'segOn',
  'mentBadge', 'nodeBadge', 'promptHTML',
].map(grab).join('\n\n')

/* ---------------- 一副牌：四条入边，其中两条重名 ----------------
 *
 * 名字这一栏故意配得刁一点，每一条都对应服务端那份表里的一行：
 *   @1 林夏（图）｜@2 林夏（图，重名）｜@3 外景（图，名字带空格）｜@4 剧本（文本，不出附件）
 */
const NODES = [
  { id: 'n-lin', name: '林夏', type: 'image', params: { path: '/m/a.png' } },
  { id: 'n-lin2', name: '林夏', type: 'image', params: { path: '/m/b.png' } },
  { id: 'n-bg', name: '  外景  ', type: 'image', params: { path: '/m/c.png' } },
  { id: 'n-txt', name: '剧本', type: 'text', params: {} },
  { id: 'me', name: '出片', type: 'image', params: {} },
]
const EDGES = [
  { sourceId: 'n-lin', targetId: 'me' },
  { sourceId: 'n-lin2', targetId: 'me' },
  { sourceId: 'n-bg', targetId: 'me' },
  { sourceId: 'n-txt', targetId: 'me' },
]

/* 桩：这几个只影响药丸长什么样，不影响它指着谁 —— 这份闸守的是后者 */
const ctx: Record<string, unknown> = {
  esc: (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string)),
  stillOf: () => null,
  specOf: () => ({ label: '素材' }),
  isVidPath: (p: unknown) => String(p ?? '').endsWith('.mp4'),
  pbHead: () => '',
  pbChip: () => '',
  camBadge: (tok: string) => `<span class="mb cam" data-tok="${tok}">运镜</span>`,
  G: () => ({ nodes: NODES, edges: EDGES }),
  nodeById: (id: string) => NODES.find((n) => n.id === id) || null,
}
vm.createContext(ctx)
vm.runInContext(SRC, ctx)

const render = (prompt: string): string =>
  (ctx.promptHTML as (n: unknown) => string)({ id: 'me', params: { prompt } })

/**
 * 药丸拆出来：是不是灰的、上面写的字、tip。
 *
 * **得数着 span 配对找结尾**，不能用非贪婪匹配到第一个 `</span>` ——
 * 药丸里面还套着一层 `<span class="ic">`（缩略图那个位），
 * 图省事的写法会在那一层就收尾，于是药丸上的字永远只读到半截。
 */
function pills(html: string) {
  const out: { dead: boolean; text: string; tip: string }[] = []
  const open = /<span class="mb([^"]*)"[^>]*title="([^"]*)"[^>]*>/g
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const tag = /<span\b[^>]*>|<\/span>/g
    tag.lastIndex = m.index
    let depth = 0, end = html.length
    for (let t = tag.exec(html); t; t = tag.exec(html)) {
      if (t[0] === '</span>') { if (--depth === 0) { end = t.index + 7; break } } else depth++
    }
    const seg = html.slice(m.index, end)
    // 头上那个图标位（缩略图，没图时是个编号）先整块摘掉，剩下的才是药丸上写的字。
    // 不摘的话「图 3」会读成「3图 3」—— 那个 3 是图标位顶替缩略图的编号，不是文字
    const body = seg.slice(seg.indexOf('>') + 1, -7)
      .replace(/^<span class="ic">(?:<img[^>]*>|<span class="no">[^<]*<\/span>)<\/span>/, '')
    out.push({
      dead: m[1].includes('gone'),
      text: body.replace(/<[^>]*>/g, '').trim(),
      // tip 是 HTML 属性，引号在里面是 &quot; —— 比对之前换回来，
      // 否则「话里要带正确写法 {{Node "外景"}}」这条永远判不过
      tip: m[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'),
    })
    open.lastIndex = end
  }
  return out
}

/** 药丸**外面**剩下的正文。令牌一个都不该漏在这儿 —— 漏了就是没认出来 */
const bare = (html: string) => html.replace(/<span class="mb[\s\S]*?<\/span>/g, '')

interface Case {
  name: string
  src: string
  /** 期望渲染出几枚药丸 */
  n?: number
  /** 第一枚是不是灰的 */
  dead?: boolean
  /** 第一枚药丸上写的字 */
  text?: string
  /** tip 里必须出现的话（服务端说什么，这儿就得说什么） */
  says?: string[]
}

const CASES: Case[] = [
  /* ---- 命中的四种（对着 check-mentions.ts 那份表） ---- */
  { name: '名字唯一命中（外景）', src: '画 {{Node "外景"}} 的天光', n: 1, dead: false, text: '图 3' },
  { name: '名字带空格照样命中（trim，服务端第 99 条）', src: '{{Node "外景"}}', n: 1, dead: false },
  { name: 'id 唯一命中', src: '画 {{Node n-lin}} 的侧脸', n: 1, dead: false, text: '图 1' },
  {
    name: '命中不出附件的文本节点也算命中（不灰）',
    src: '按 {{Node "剧本"}} 来写', n: 1, dead: false, text: '文本 4',
  },

  /* ---- 指不着的五种：每一条都得说清下一步干嘛 ---- */
  {
    name: '重名 → 灰，说清有几个、让人改用 id',
    src: '{{Node "林夏"}}', n: 1, dead: true, says: ['2 个', 'id'],
  },
  {
    name: '没连进来 → 灰，让人先连线，并报出现在连着谁',
    src: '{{Node "路人甲"}}', n: 1, dead: true, says: ['先把它连进来', '外景'],
  },
  {
    name: '漏引号 → 灰，直接给正确写法',
    src: '{{Node 外景}}', n: 1, dead: true, says: ['少了双引号', '{{Node "外景"}}'],
  },
  { name: '引号里是空的 → 灰', src: '{{Node ""}}', n: 1, dead: true, says: ['空的'] },
  {
    name: 'id 不存在 → 灰，教按名字要加引号',
    src: '{{Node zzz}}', n: 1, dead: true, says: ['双引号', '林夏'],
  },

  /* ---- 顺序：{{Node 2}} 两条正则都咬得住，Node 那条必须赢 ---- */
  {
    name: '{{Node 2}} 走 Node 那条（当成没加引号的 id），不被 MENT_RE 吃成「不认识的写法」',
    src: '{{Node 2}}', n: 1, dead: true, says: ['双引号'],
  },

  /* ---- 回归：老那套一个字都不能变 ---- */
  { name: '回归 {{Image 1}} 按边序', src: '{{Image 1}}', n: 1, dead: false, text: '图 1' },
  { name: '回归 {{Image 9}} 指不着照样画成灰', src: '{{Image 9}}', n: 1, dead: true },
  { name: '回归 {{Portrait 3}} 原样认', src: '{{Portrait 3}}', n: 1, dead: false, text: '图 3' },
  {
    name: '回归 不认识的种类照样画成灰',
    src: '{{Sticker 1}}', n: 1, dead: true, says: ['不是我们认识的引用写法'],
  },

  /* ---- 混排：位置和顺序 ---- */
  { name: '两种写法混在一句里，各画各的', src: '{{Node "外景"}} 站在 {{Image 1}} 里', n: 2 },
]

let bad = 0
for (const c of CASES) {
  const html = render(c.src)
  const ps = pills(html)
  const errs: string[] = []

  if (c.n != null && ps.length !== c.n) errs.push(`药丸 ${ps.length} 枚，期望 ${c.n} 枚`)
  if (ps.length) {
    if (c.dead != null && ps[0].dead !== c.dead) {
      errs.push(c.dead ? '期望是灰的，实际亮着（药丸认了、服务端会拦下）'
        : '期望亮着，实际是灰的（用户会去改一句本来就对的话）')
    }
    if (c.text != null && ps[0].text !== c.text) errs.push(`药丸上写着「${ps[0].text}」，期望「${c.text}」`)
    for (const w of c.says ?? []) {
      if (!ps[0].tip.includes(w)) errs.push(`tip 里没有「${w}」：${ps[0].tip}`)
    }
  }
  // 对每一行都成立的不变量：令牌不许漏在药丸外面
  if (bare(html).includes('{{')) errs.push(`令牌没被认出来，还留在正文里：${bare(html)}`)

  if (errs.length) { bad++; console.log(`✗ ${c.name}\n    ${errs.join('\n    ')}`) }
  else console.log(`✓ ${c.name}`)
}

console.log(bad ? `\n${bad} 条没过` : `\n${CASES.length} 条全过`)
if (bad) process.exit(1)
