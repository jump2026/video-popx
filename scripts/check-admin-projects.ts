/**
 * 后台「工程」页的前端逻辑（2026-10-12 起是单独的页签，原来是「成员」页里的子视图）。
 * 截 page.ts 里 `let adminFilms=` 到 `window.clearMemberOnly` 那一段，在沙箱里跑：
 * 按人筛、状态芯片、点表头排序、分页、最后活动（10-14 并进状态）、失败数与浮窗、整部片消耗、详情栏、复制给成员给超管和有成员页的管理员。
 * 成员页上原来的「查看工程」「查看全部工程」两个入口 10-12 撤了（工程是单独页签），这里验它们真没了。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createServerT } from '../src/i18n/server.ts'

const source = readFileSync('src/web/page.ts', 'utf8')
const code = source.slice(source.indexOf('let adminFilms='), source.indexOf('window.clearMemberOnly'))
const now = Date.UTC(2026, 9, 12, 10, 0, 0)
const item = (i: number, extra: Record<string, unknown> = {}) => ({
  id: 'f' + i, title: '工程' + String(i).padStart(2, '0'), logline: '', ownerSub: 'u', owner: { sub: 'u', name: '成员甲' },
  cover: i === 0 ? 'c.png' : null, canvases: 1, nodes: 10 + i, spend: { total: 10 * i, gen: 8 * i, agent: 2 * i }, running: { agents: 0, gens: 0 },
  health: {
    tasks7: 5, failed7: 2, agentFailed7: 1, top: [{ t: '审核', n: 1 }, { t: '超时', n: 1 }],
    kinds: { video: { n: 1, top: [{ t: '审核', n: 1 }] }, image: { n: 1, top: [{ t: '超时', n: 1 }] }, agent: { n: 1, top: [{ t: '线路超时', n: 1 }] } },
  },
  lastActivityAt: now - i * 60000, lastActivityKind: 'canvas', createdAt: now - 86400000, ...extra,
})
const calls: string[] = []
let listResp: any = {
  total: 120, page: 1, pages: 3, size: 50, now,
  counts: { all: 120, running: 1, today: 30, stale: 50 },
  groups: [{ id: 'g1', name: 'KOL', color: '#f2a93a', n: 7 }], groupAll: 120,
  items: [item(0, { running: { agents: 1, gens: 2 }, lastActivityKind: 'agent', groups: ['g1'] }), item(1), item(2, { title: '未命名项目', logline: '雨夜的旅人。第二句' })],
}
const detail = {
  id: 'f0', title: '工程00', logline: '', owner: { sub: 'u', name: '成员甲' }, groups: [{ id: 'g1', name: 'KOL', color: '#f2a93a' }], createdAt: now - 86400000, now,
  lastActivityAt: now - 30000, lastActivityKind: 'agent', canvases: [{ id: 'c', name: '画布 1', nodes: 10 }], nodes: 10,
  running: { agents: [{ id: 's1', title: '样片剧本', mode: 'screenplay', createdAt: now - 5 * 60000, updatedAt: now }], gens: [{ id: 'a', nodeId: 'n', kind: 'video', model: 'H3', node: '分镜01', createdAt: now - 3 * 60000 }] },
  events: [{ at: now - 60000, kind: 'video', text: '出视频 · 分镜01 · 90 点' }],
  health: { tasks7: 5, failed7: 3, agentFailed7: 1 },
  failures: { reasons: [{ kind: '视频', head: '提示词未通过审核', cat: '审核', n: 3 }, { kind: '助手', head: '线路超时', cat: '线路超时', n: 1 }], recent: [{ at: now - 120000, kind: '视频', node: '分镜02', model: 'H3', head: '提示词未通过审核', why: 'w', next: 'n', money: '已退回。', detail: '[生成失败 moderation] video · H3\n原文  xxx' }] },
  sessions: [{ id: 's1', title: '样片剧本', status: 'running', rounds: 12, points: 3.21, updatedAt: now, createdAt: now - 3600000, mode: 'screenplay', live: true }],
  spend: { total: { points: 500, gen: 480, agent: 20, images: 3, videos: 4 }, d7: { points: 100, gen: 90, agent: 10, images: 1, videos: 1 } },
}
const ctx: any = {
  window: {popT:createServerT('zh-CN'),popH:createServerT('zh-CN')}, me: { sub: 'owner' }, memberList: [{ sub: 'u', name: '成员甲', films: 3 }], memberTab: 'people',
  esc: (s: any) => String(s ?? ''), thumbSrc: (p: string, w: number) => '/media/' + p + '?w=' + w, toast: () => {}, renderMembers: () => {},
  pmTint: (c: string) => '--pm-c:' + c, pmColor: (c: string) => c || '#a8a8a8',
  $: () => ({ scrollTop: 0 }), document: { hidden: false, createElement: () => ({}) }, setTimeout: () => 0, clearTimeout: () => {},
  URLSearchParams, Date, Math, Number, String, Set, Object, JSON,
  api: async (url: string) => { calls.push(url); return url.startsWith('/admin/films/') ? detail : listResp },
  /* 失败浮窗用后台下拉那个底座（finance-controls.ts 的 fcPanel），这里换成一个记账的假浮层 */
  fcOpen: null, financialControls: () => {}, innerWidth: 1600, innerHeight: 900,
  fcPanel: (_b: unknown, w: number) => { ctx.lastPop = { w, cls: [] as string[], attrs: {} as Record<string, string>, innerHTML: '', style: {} as Record<string, string>, offsetWidth: 220, offsetHeight: 150 }; const p = ctx.lastPop; p.classList = { add: (c: string) => p.cls.push(c) }; p.setAttribute = (k: string, v: string) => { p.attrs[k] = v }; return { pop: p } },
}
runInNewContext(code, ctx)

// 成员页上不再有跳到工程的入口
assert.ok(!source.includes('openMemberFilms') && !source.includes('查看全部工程'), '成员页的工程入口已撤')
// 工程页签里按人筛
ctx.memberTab = 'films'
ctx.window.adminFilmsSet('owner', 'u')
await new Promise((r) => setImmediate(r))
assert.ok(calls.at(-1)!.includes('owner=u') && calls.at(-1)!.includes('sort=activity') && calls.at(-1)!.includes('page=1'))
let html = runInNewContext('adminFilmsPane()', ctx)
assert.ok(html.includes('只看 成员甲'), '按人筛时顶上挂「只看某某」')
assert.ok(html.includes('全部<b>120</b>') && html.includes('运行中<b>1</b>') && html.includes('7 天没动<b>50</b>'), '状态芯片带数')
assert.ok(html.includes('助手在跑 1 · 生成中 2') && html.includes('af-live'), '在跑的写清哪样、几个')
assert.ok(!html.includes('空闲') && !html.includes('<th>状态</th>'), '状态并进最后活动，不再写空闲（10-14）')
assert.ok(html.includes('1 分钟前') && html.includes('改画布'), '没在跑的：最后活动的相对时间 + 做了什么')
assert.ok(!html.includes('刚刚') && !html.includes('助手对话'), '在跑的那行只写在跑什么，不再并排写时间')
assert.ok(html.includes('雨夜的旅人'), '未命名的片按梗概起名')
assert.ok(html.includes('observe=1&amp;film=f0') && html.includes('target="_blank"'), '只读打开新标签页')
assert.ok(html.includes('/media/c.png?w=256'), '封面走 256 那一档（128 不在白名单，会发原图）')
assert.ok(!html.includes('af-prog') && !html.includes('data-af-sort="progress"'), '进度那栏撤了（10-14）')
assert.ok(html.includes('class="af-failn af-hot"') && html.includes('看明细" onclick="event.stopPropagation();afFailPop(this,\'f1\')">3</button>'), '失败只写数量（生成 2 + 助手 1），生成失败过三成仍琥珀字，点了不开详情栏')
assert.ok(!html.includes(' · 40%'), '不再写占比')
assert.ok(html.includes('title="素材 8 · 助手 2">10<'), '消耗写整部片的数，悬停分素材 / 助手')
assert.ok(html.includes('data-af-sort="failed"') && html.includes('data-af-sort="spend"') && html.includes('>消耗<') && !html.includes('7 天消耗'), '失败、消耗能排序；消耗不再限 7 天')
// 点失败数：浮窗按图片 / 视频 / 助手分开，各带原因；在数的下方 8px、右沿对齐
const btn = { getAttribute: () => 'false', getBoundingClientRect: () => ({ right: 1000, bottom: 300, top: 276 }) }
ctx.window.afFailPop(btn, 'f1')
const pop = ctx.lastPop
assert.ok(pop.cls.includes('af-pop') && pop.attrs.role === 'dialog', '浮窗壳')
assert.ok(pop.innerHTML.includes('近 7 天失败<b>3</b>'), '浮窗头写总数')
assert.ok(['<span>图片</span><b>1</b>', '<span>视频</span><b>1</b>', '<span>助手</span><b>1</b>', '<span>线路超时</span><span>1</span>', '<span>审核</span><span>1</span>'].every((x) => pop.innerHTML.includes(x)), '按类型分开，各带原因')
assert.ok(!pop.innerHTML.includes('音频'), '没失败的类型不列')
assert.ok(pop.innerHTML.indexOf('图片') < pop.innerHTML.indexOf('视频') && pop.innerHTML.indexOf('视频') < pop.innerHTML.indexOf('助手'), '固定顺序：图片 / 视频 / 音频 / 助手')
assert.deepEqual([pop.style.left, pop.style.top], ['780px', '308px'], '右沿对齐数的右沿（1000 − 220），顶沿在数下方 8px')
const low = { getAttribute: () => 'false', getBoundingClientRect: () => ({ right: 1000, bottom: 860, top: 836 }) }
ctx.window.afFailPop(low, 'f1')
assert.equal(ctx.lastPop.style.top, '678px', '下面放不下就开到上方（836 − 8 − 150）')
assert.ok(html.includes('pm-bar af-gbar') && html.includes('全部分组<span class="pm-n">120') && html.includes('KOL<span class="pm-n">7'), '成员分组芯片继承过来，数是片数')
assert.ok(html.includes('class="af-gdot" style="background:#f2a93a"') && html.includes('title="成员甲 · 分组：KOL"'), '所有者那格带分组色点')
assert.ok(html.includes('af-pg') && html.includes('>3</button>'), '分页')
assert.ok(!html.includes('data-copy-film'), '列表行里不放复制给成员')

// 排序：点同一列翻方向，点别的列换列
ctx.window.adminFilmsSort('activity'); assert.ok(calls.at(-1)!.includes('dir=asc'))
ctx.window.adminFilmsSort('name'); assert.ok(calls.at(-1)!.includes('sort=name') && !calls.at(-1)!.includes('dir='))
// 状态芯片、翻页
ctx.window.adminFilmsSet('status', 'running'); assert.ok(calls.at(-1)!.includes('status=running') && calls.at(-1)!.includes('page=1'))
ctx.window.adminFilmsSet('page', 2); assert.ok(calls.at(-1)!.includes('page=2'))
ctx.window.adminFilmsSet('group', 'g1'); assert.ok(calls.at(-1)!.includes('group=g1') && calls.at(-1)!.includes('page=1'), '按分组筛')

// 详情栏
ctx.window.adminFilmOpen('f0')
await new Promise((r) => setImmediate(r))
html = runInNewContext('adminFilmsPane()', ctx)
assert.ok(html.includes('af-dr') && html.includes('正在跑') && html.includes('剧本创作') && html.includes('已跑 5 分钟'), '详情：在跑的助手和生成、跑了多久')
assert.ok(html.includes('af-gsub') && html.includes('KOL'), '详情里所有者下面写分组')
assert.ok(html.includes('近 7 天失败') && html.includes('视频 · 提示词未通过审核') && html.includes('3 单') && html.includes('视频 · 分镜02 · 提示词未通过审核'), '详情：失败原因分布和最近失败')
assert.ok(html.includes('3 / 5 单 · 助手 1 次') && html.includes('助手 · 线路超时') && html.includes('1 次'), '详情：近 7 天失败那格和原因表都算上助手，单位用「次」')
let copied = ''; ctx.navigator = { clipboard: { writeText: (x: string) => { copied = x } } }
ctx.window.adminFilmCopyFail(0); assert.ok(copied.includes('原文'), '点最近失败复制整块详情')
assert.ok(html.includes('出视频 · 分镜01 · 90 点') && html.includes('12 轮') && html.includes('累计消耗') && html.includes('500 点'), '详情：最近活动、会话、消耗')
assert.ok(!html.includes('data-copy-film'), '复制给成员不给非管理员')
ctx.me.admin = { super: false, pages: ['models'] }
assert.ok(!runInNewContext('adminFilmsPane()', ctx).includes('data-copy-film'), '没有成员页的管理员不给')
ctx.me.admin = { super: false, pages: ['people'] }
assert.ok(runInNewContext('adminFilmsPane()', ctx).includes('data-copy-film="f0"'), '有成员页的管理员和超管一致（10-14）')
assert.ok(!html.includes('data-af-sort="spend"') && !html.includes('af-open') && html.includes('data-af-sort="activity"'), '详情栏开着时表格收成四栏，工程名那栏不被挤没')
ctx.me.admin = { super: true }
assert.ok(runInNewContext('adminFilmsPane()', ctx).includes('data-copy-film="f0"'))
ctx.window.adminFilmClose()
html = runInNewContext('adminFilmsPane()', ctx)
assert.ok(!html.includes('af-dr') && html.includes('data-af-sort="spend"'), '关掉详情栏，右边几栏回来')

// 空结果给动作
listResp = { ...listResp, items: [], total: 0, counts: { all: 0, running: 0, today: 0, stale: 0 } }
ctx.window.adminFilmsReset()
await new Promise((r) => setImmediate(r))
assert.ok(runInNewContext('adminFilmsPane()', ctx).includes('清掉筛选') === false, '没筛选时空列表不给「清掉筛选」')
ctx.window.adminFilmsSet('status', 'stale')
await new Promise((r) => setImmediate(r))
assert.ok(runInNewContext('adminFilmsPane()', ctx).includes('清掉筛选'))

console.log('PASS: 工程页 —— 按人筛、状态芯片、排序、分页、最后活动（并进状态）、失败数与浮窗、整部片消耗、详情栏、复制给成员给超管和有成员页的管理员')
