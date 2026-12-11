/**
 * 画布动词条：**名册和真正画出来的那条不许分家**（2026-09-16）。
 *
 * 这一轮把「条上有哪几颗、排第几、叫什么、带不带角标、前面有没有竖线」
 * 从 `src/web/canvas.ts` 搬进了名册（`src/domain/canvas-tools.ts`）+ 后台那一屏。
 * 于是多了一种**谁都看不见的坏法**：两份对不上。
 *
 *   · 有人往 `nbarHTML` 里加一颗 `btn('newthing', …)`，忘了写进名册 ——
 *     它在条上画得出来，但后台那一屏里没有它，排不了序、挂不了角标、关不掉。
 *   · 有人从名册里删一颗，`nbarHTML` 那句还在 —— 后台看不到，条上却还有。
 *   · 有人在名册里加一颗，`nbarHTML` 没有对应的分支 —— 后台配了半天，条上一直不出现。
 *   · 后台改了次序/名字/角标，`nbarHTML` 却没照着来（比如哪天有人手滑把 `sort` 忘了用）。
 *
 * 这四种 `tsc` 一条都拦不住：名册是数据，`nbarHTML` 在 `String.raw` 里面，
 * 两边**从来不在同一个类型系统里见面**。所以这道闸的办法是笨办法 ——
 * **把 `nbarHTML` 真的跑一遍**，拿它吐出来的那条 HTML 去跟名册对。
 *
 * 跑法：从 `canvas.ts` 里抠出 `nbGroup` / `nbarHTML` / `nbArrange` 三个函数，
 * 在 `vm` 里给它一套最小替身（`esc` / `vbIco` / `pbHas` / `nbVid` / `specs` …），
 * 再把 `nbArrange` 换成一个「记一笔再转给真的」的壳，这样连**禁用的那几颗**
 * （`soon()` 画出来的按钮没有 `data-vb`，从 HTML 上认不出来）也数得着。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import vm from 'node:vm'

process.env.DATA_DIR = mkdtempSync('/tmp/popxtv-cvtools-')
const { db, canvasToolPrefs } = await import('../src/db/index.ts')
const { BILLABLE_TOOLS, CANVAS_TOOLS, CANVAS_TOOL_GROUPS, billableTool, canvasToolbar, resolveGroup, toolPriceRule } =
  await import('../src/domain/canvas-tools.ts')
const { toolPrice } = await import('../src/domain/tool-pricing.ts')

/* ---------------------------------------------------------- 把那三个函数抠出来 */
const src = readFileSync('src/web/canvas.ts', 'utf8').split('\n')
const from = src.findIndex((l) => l.startsWith('function nbGroup('))
const at = src.findIndex((l) => l.startsWith('function nbArrange('))
assert.ok(from >= 0 && at > from, '没找到 nbGroup / nbArrange —— 这道闸认的是函数名，改名了就在这儿改')
let to = at
while (src[to] !== '}') to++
const code = src.slice(from, to + 1).join('\n')

/*
 * 硬编码的复查：这两样搬走之后 `nbarHTML` 里**一个都不该剩**。
 * 剩一个的后果不是画错，是「后台改了它不动」—— 那正是这一轮要根治的病。
 */
const barBody = src.slice(from, at).join('\n')
assert.ok(!barBody.includes('<span class="sep">'), 'nbarHTML 里还留着写死的竖线 —— 竖线只能由 nbArrange 按配置画')
/* 角标那一句只准出现在 tg() 里：那是**画**角标的地方。出现第二处就是有人又把某颗的
   NEW 焊死在自己那一行上了 —— 后台清不掉，而页面上看着跟配出来的一模一样 */
const badge = barBody.split('class="new"').length - 1
assert.equal(badge, 1, 'nbarHTML 里有 ' + badge + ' 处在画角标，只准 tg() 那一处')
assert.ok(/const tg = \(act\)[^\n]*class="new"/.test(barBody), '画角标的那一处不是 tg()')

/* ---------------------------------------------------------- 最小替身 */
const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))

type Fixture = { grp: string; node: Record<string, unknown>; pbHas: boolean; vid: boolean; pbOn?: boolean; layers?: boolean }

function run(f: Fixture) {
  const seen: string[] = []
  const ctx: Record<string, unknown> = {
    esc,
    vbIco: () => '',
    NB_TID: {},
    data: { shots: [] },
    pbHas: () => f.pbHas,
    hasImage: () => f.pbHas,
    pbOn: () => f.pbOn !== false,
    nbVid: () => f.vid,
    scText: () => '',
    scRun: () => ({ ok: true, label: '', tip: '脚本这会儿能跑' }),
    // This fixture checks toolbar catalog parity with a ready script, not stage prerequisites.
    scv2Missing: () => '',
    sourceMediaWhy: () => '', sourceLlmWhy: () => '',
    specs: {
      toolbar: canvasToolbar(),
      model3d: {},
      imageModels: f.layers === false ? [] : [{ id: 'seedream-4-0-layer' }],
    },
  }
  vm.createContext(ctx)
  vm.runInContext(code, ctx)
  /* 把落位那一步截下来。**禁用的那几颗只有在这儿认得出来** —— 它们没有 data-vb */
  const real = ctx.nbArrange as (p: { act: string; html: string }[], of: unknown) => string
  ctx.nbArrange = (parts: { act: string; html: string }[], of: unknown) => {
    const html = real(parts, of)
    for (const p of parts) seen.push(p.act)
    return html
  }
  const html = (ctx.nbarHTML as (n: unknown) => string)(f.node)
  return { acts: seen, html, grp: (ctx.nbGroup as (n: unknown) => string)(f.node) }
}

const FIXTURES: Fixture[] = [
  { grp: 'audio', node: { type: 'audio', data: {} }, pbHas: false, vid: false },
  { grp: 'script', node: { type: 'script', data: {} }, pbHas: false, vid: false },
  { grp: 'storyboard', node: { type: 'storyboard', data: {} }, pbHas: false, vid: false },
  { grp: 'image', node: { type: 'image', data: {} }, pbHas: true, vid: false },
  { grp: 'video', node: { type: 'video-clip', data: {} }, pbHas: false, vid: true },
]

try {
  /* ① 分组对得上：nbGroup 那几行三元和名册的 key 是同一套 */
  for (const f of FIXTURES) assert.equal(run(f).grp, f.grp, f.node.type + ' 落错组了')
  assert.deepEqual(
    CANVAS_TOOL_GROUPS.map((g) => g.key).slice().sort(),
    FIXTURES.map((f) => f.grp).sort(),
    '名册里多/少了一组，而这道闸没有对应的样本卡 —— 补一个进 FIXTURES，别把这行改宽',
  )

  /*
   * ② 两边一颗不多一颗不少。
   * 这是整道闸的正题：条上画得出来的每一颗，后台都配得着；名册里写着的每一颗，条上都画得出来。
   */
  for (const f of FIXTURES) {
    const drawn = run(f).acts
    const roster = CANVAS_TOOLS[f.grp as 'image'].map((t) => t.id)
    assert.deepEqual(
      drawn.slice().sort(), roster.slice().sort(),
      f.grp + ' 那条对不上：条上 [' + drawn.join(' ') + ']，名册 [' + roster.join(' ') + ']',
    )
  }

  /*
   * ②b **反着也要查一遍，而且只能静态查。**
   * ② 那条查不出「条上多一颗名册没有的」—— `add()` 那句是
   * 「后台没发下来的就不摆」，于是名册里没有的 id 会被安安静静地吞掉：
   * 按钮凭空消失，一行报错都没有。所以这儿改成数源码里的调用点。
   */
  const roster = new Set(CANVAS_TOOL_GROUPS.flatMap((g) => CANVAS_TOOLS[g.key].map((t) => t.id)))
  const called = new Set<string>()
  for (const m of barBody.matchAll(/(?:^|[^\w.])(?:btn|ico|soon|pb|add)\(\s*'([a-z0-9-]+)'/g)) called.add(m[1])
  assert.ok(called.size >= roster.size, '只数出 ' + called.size + ' 个调用点，正则漏了 —— 这道闸认的是 btn/ico/soon/pb/add')
  for (const id of called) {
    assert.ok(roster.has(id), 'nbarHTML 里画了一颗「' + id + '」，名册里没有它 —— ' +
      '后台配不着它，而且 add() 会把它整颗吞掉，条上根本不出现')
  }

  /* ③ 次序是名册说了算，不是 nbarHTML 里那几句的先后 */
  for (const f of FIXTURES) {
    assert.deepEqual(run(f).acts, resolveGroup(f.grp as 'image').map((t) => t.id), f.grp + ' 的次序没跟着配置走')
  }

  /* ④ 竖线只画在名册说要画的那几颗前面，而且左边空着的时候不画 */
  const img = run(FIXTURES[3])
  assert.equal(
    (img.html.match(/<span class="sep">/g) || []).length,
    CANVAS_TOOLS.image.filter((t, i) => t.sep && i > 0).length,
    '图片那条的竖线条数不对',
  )
  assert.ok(!img.html.startsWith('<span class="sep">'), '第一颗前面不该有竖线')
  /*
   * **一颗角标都不该自己冒出来。** 名册里没有 tag 这一栏了（2026-09-16 用户拍板：
   * 「人像的 NEW 默认是被加上去的，不对，应该是配置的」）—— 写死的 NEW
   * 就成了条上一句永远为真的假话。
   * 这一条守的是「别又有人顺手在名册里写回一枚默认角标」。
   */
  assert.ok(!img.html.includes('class="new"'), '一条都没配过，条上却已经有角标了')

  /*
   * ⑤ **后台改了，条上真的跟着变。**
   * 上面四条证明的是「两份对得上」，这一条证明的是「配置那条路通到底」——
   * 少了它，把 canvasToolbar() 整个返回空对象，前四条照样全绿（退化成名册原序）。
   */
  canvasToolPrefs.patch('image', 'light', { label: '布光', tag: '限免', sep: 1 })
  canvasToolPrefs.patch('image', 'pano', { hidden: true })
  canvasToolPrefs.reorder('image', ['light', 'tone', 'image-depth'])
  const after = run(FIXTURES[3])
  assert.equal(after.acts[0], 'light', '拖到第一位的那颗没排到最前')
  assert.ok(!after.acts.includes('pano'), '后台停用的那颗还画在条上')
  assert.ok(after.html.includes('布光'), '后台改的名字没生效')
  assert.ok(!after.html.includes('>打光'), '名册里那个旧名字还在条上')
  assert.ok(after.html.includes('<span class="new">限免</span>'), '后台挂的角标没生效')
  assert.ok(!after.html.startsWith('<span class="sep">'), '竖线跟着那颗排到第一位，左边空着就不该画')
  /* 只被 reorder 碰过的那颗，竖线仍然照名册 —— 三态默认值 -1 就是为这一条留的 */
  assert.equal(canvasToolPrefs.map().get('image:tone')!.sep, -1, 'reorder 把没配过的 sep 擦成 0 了')
  assert.ok(run(FIXTURES[3]).html.includes('<span class="sep">'), '重排之后九宫格那条竖线整个没了')

  /* ⑥ 角标清空 = 摘掉。没有哨兵值这一档 —— 名册不给默认值，空着就是不挂 */
  canvasToolPrefs.patch('image', 'light', { tag: '' })
  assert.ok(!run(FIXTURES[3]).html.includes('>限免<'), '角标清空之后条上那枚还挂着')

  /*
   * ⑦ 现算的那两句说明压得过名册默认，压不过所有者写的。
   * 三层次序（写过的 > 现算的 > 名册默认）是这一轮为了不把「现在有几镜」冲掉才加的，
   * 冲掉了页面上看不出来 —— 只是那句 title 从「把这 8 镜导成 CSV」退回一句通用的废话。
   */
  const sb = () => run(FIXTURES[2]).html
  assert.ok(sb().includes('还没有分镜'), '导出 CSV 那句现算的说明被名册默认顶掉了')
  canvasToolPrefs.patch('storyboard', 'sbcsv', { tip: '导给剪辑用' })
  assert.ok(sb().includes('导给剪辑用'), '所有者写的那句说明没顶掉现算的')

  /*
   * ⑧ **每颗都归了类，而且归的那一类决定了它有没有价格格。**
   * `bill` 是这一轮加的（2026-09-16）：`upstream` 走上游出图出片、`llm` 烧大模型 token、
   * `local` 本机干活上游一分不收。漏填一颗的后果不是报错，是**那一颗在后台那一屏上
   * 长什么样全看默认值** —— 归成 local 就永远印着「上游不收钱」，所有者一辈子发现不了。
   */
  for (const g of CANVAS_TOOL_GROUPS) {
    for (const t of CANVAS_TOOLS[g.key]) {
      assert.ok(['upstream', 'llm', 'local'].includes(t.bill), g.key + '/' + t.id + ' 的 bill 不是那三种之一')
      assert.ok(t.billWhy.length > 0, g.key + '/' + t.id + ' 没写 billWhy —— ' +
        '归类必须留下代码级证据，不然下一个人没法复核它归对了没有')
      assert.equal(!!billableTool(t.id), t.bill !== 'local',
        g.key + '/' + t.id + ' 的 bill 和 BILLABLE_TOOLS 对不上')
      /* local 那几颗永远配不着价 —— 后台那一屏不给控件，PATCH 那道门也拒 */
      if (t.bill === 'local') assert.equal(toolPriceRule(t.id), null, t.id + ' 是本机干活的，却查得出价')
    }
  }

  /*
   * ⑨ **没配过 = 一分不变。这一条是整个耗点功能的安全网。**
   * 上面那几次 patch 已经往 `canvas_tool_prefs` 里写了好几行（改名字、挂角标、重排），
   * 但一次都没碰过 priceMode —— 也就是「库里有行、可没配过价」这个最常见的状态。
   * 它必须和「库里连行都没有」给出同一个答案：原样返回上游那个数。
   */
  for (const id of ['light', 'grid', 'video-hd', 'breakdown', 'retake']) {
    assert.equal(toolPriceRule(id), null, id + ' 没配过价，却查出了规则')
    assert.equal(toolPrice(toolPriceRule(id), 12.5), 12.5, id + ' 没配过价，报价却变了')
    assert.equal(toolPrice(toolPriceRule(id), null), null, id + ' 把「算不出来」算成了一个数')
  }

  /* Historical local multipliers must not change current channel quotes or reappear in admin controls. */
  canvasToolPrefs.patch('image', 'light', { priceMode: 'x', priceValue: 2 })
  assert.equal(canvasToolPrefs.map().get('image:light')?.priceMode, 'x', 'fixture retains the historical rule')
  assert.equal(toolPriceRule('light'), null, 'retired local rules cannot affect new calls')
  assert.equal(toolPrice(toolPriceRule('light'), 12.5), 12.5, 'channel price is not marked up locally')
  assert.equal(toolPrice({ mode: 'x', value: 2 }, null), null, 'missing channel price remains unknown')
  const admin = resolveGroup('image').find((t) => t.id === 'light')!
  assert.equal(admin.priceMode, '', 'retired price mode is not exposed as active')
  assert.equal(admin.priceValue, 0, 'retired multiplier is not exposed as active')
  const wire = JSON.stringify(canvasToolbar())
  assert.ok(!wire.includes('priceMode') && !wire.includes('priceValue'),
    '发给浏览器的那份带上了价 —— 倍率是所有者自己看的，不该出现在任何前端载荷里')

  console.log('✓ 画布动词条：5 组 ' + FIXTURES.reduce((n, f) => n + CANVAS_TOOLS[f.grp as 'image'].length, 0) +
    ' 颗，名册与条上一颗不差；次序/名字/角标/竖线/停用改完即生效；' +
    BILLABLE_TOOLS.size + ' 颗渠道能力，历史本地倍率不影响渠道报价')
} finally { db.close();rmSync(process.env.DATA_DIR!, { recursive: true, force: true }) }
