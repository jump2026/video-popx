/**
 * 顶栏头像的账号面板（src/web/account-panel.ts，2026-10-13 起首页 / 项目页 / 积分超市和画布页共用一份）。
 * 用户原话：「图 1 的功能和首页不一致，首页只有登录和退出，是否应该和内部一样？」—— 这道闸守的就是「一样」。
 *
 *   node scripts/check-account-panel.ts
 */
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { ACCOUNT_PANEL_JS } from '../src/web/account-panel.ts'
import { ACCOUNT_PAGE } from '../src/web/account.ts'
const home = await import('../src/web/home.ts')
const page = await import('../src/web/page.ts')

// 每一张带顶栏的整页都挂着同一块面板，脚本都编得过（同一段脚本里重名的 let 也在这儿炸）
for (const [k, html] of Object.entries({ HOME_PAGE: home.HOME_PAGE, PROJECT_PAGE: home.PROJECT_PAGE, SHOP_PAGE: home.SHOP_PAGE, PAGE: page.PAGE })) {
  const s = String(html)
  assert.ok(s.includes('id="topMenuBox"') && s.includes('apHover(1)') && s.includes('function apPanelHtml'), k + ' 挂着账号面板')
  assert.ok(!/id="(?:bal|topPts|topPtsN)"/.test(s), k + ' 移除独立点数按钮')
  for (const m of s.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(m[1]!)
}
assert.ok(!String(home.HOME_PAGE).includes('href="/account" id="who"'), '首页头像不再是跳去「接入我的 AI」的链接')

// 面板内容
const ctx: any = { window: {}, document: { documentElement: { classList: { contains: () => false } } }, setTimeout, clearTimeout }
vm.runInNewContext(ACCOUNT_PANEL_JS + ';globalThis.__p=apPanelHtml', ctx)
const rows = (h: string) => [...h.matchAll(/class="ap-row"[^>]*>(?:<svg[\s\S]*?<\/svg>)+([^<]+)/g)].map((m) => m[1])
const member = ctx.__p({ name: '小甲', nickname: '小甲', accountName: 'PopX 甲', role: 'member', spent: 12 }, { n: '300', tip: '余额 300 点', gw: false, theme: 'apToggleTheme()' })
assert.deepEqual(rows(member), ['修改昵称', '语言 / Language', '模式切换', '退出登录'], '头像菜单移除高级设置，保留昵称、模式切换和退出')
assert.ok(!member.includes('href="/account"') && !member.includes('接入我的 AI'), '高级配置入口移至后台')
assert.ok(!home.HOME_PAGE.includes('class="dw-cli" href="/account"'), '手机抽屉也移除高级设置入口')
assert.ok(!home.HOME_PAGE.includes('id="tbShop"'), '独立账户历史入口移至后台')
const onboarding = page.PAGE.slice(page.PAGE.indexOf('function onboardPanel('), page.PAGE.indexOf('function onboardPanel(') + 3300)
assert.ok(onboarding.includes('从一个想法开始') && !onboarding.includes('href="/account"'), '新建项目引导不再推荐外部 AI 接入')
assert.ok(/<title[^>]*>高级配置 · PopxTV<\/title>/.test(ACCOUNT_PAGE) &&  /id="externalAiTitle"><b[^>]*>外部 AI 接入<\/b>/.test(ACCOUNT_PAGE), '高级配置明确区分页面与外部 AI 功能')
assert.ok(ACCOUNT_PAGE.includes('让外部 AI 工具操作你的项目。使用内置画布助手无需配置。'), '明确用途与可选性')
for (const m of ACCOUNT_PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(m[1]!)
// 渠道摘要只在配置页展示，不再塞进头像菜单。
const aiChannels = [
  { kind: 'llm', channel: 'custom', configured: true, maskedKey: '••••••ABC123', baseUrl: 'https://llm.example.invalid/v1' },
  { kind: 'generation', channel: 'popxtv', configured: true, maskedKey: '••••••XYZ789', baseUrl: 'https://source.example.invalid' },
]
const channelPanel = ctx.__p({ name: '成员', role: 'member', aiChannels }, {})
for (const text of ['大模型', '图片 / 视频 / 音频', '自定义 AI', 'POPXTV', '••••••ABC123', '••••••XYZ789']) assert.ok(!channelPanel.includes(text), '头像移除渠道摘要：' + text)
assert.ok(!channelPanel.includes('点数余额') && !channelPanel.includes('充值'), '头像不显示本地余额或充值')
const renderNums = ACCOUNT_PAGE.match(/function renderNums\(\) \{[\s\S]*?\n\}/)![0]
const nums = { innerHTML: '' }
const accountCtx: any = { window: {}, me: { aiChannels }, $: () => nums,
  escHtml: (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!) }
vm.runInNewContext(renderNums + '\nrenderNums()', accountCtx)
for (const text of ['自定义 AI', 'POPXTV', '••••••ABC123', '••••••XYZ789', 'https://llm.example.invalid/v1', 'https://source.example.invalid']) assert.ok(nums.innerHTML.includes(text), '高级配置显示渠道摘要：' + text)
accountCtx.me = { aiChannels: [{ kind: 'llm', channel: 'custom', configured: false, maskedKey: '' }] }
vm.runInNewContext('renderNums()', accountCtx)
assert.ok(nums.innerHTML.includes('Key 未配置或不可读取') && nums.innerHTML.includes('渠道未读取'), '缺少 Key 和旧服务未返回摘要均明确显示')
const malicious = [{ kind: 'llm', channel: 'custom', configured: true, maskedKey: '<img src=x onerror=alert(1)>', baseUrl: '<svg onload=alert(1)>' }]
accountCtx.me = { aiChannels: malicious }
vm.runInNewContext('renderNums()', accountCtx)
assert.ok(nums.innerHTML.includes('&lt;img') && !nums.innerHTML.includes('<img'), '设置页摘要转义')
assert.ok(nums.innerHTML.includes('&lt;svg') && !nums.innerHTML.includes('<svg'), '地址也转义')
assert.ok(!ctx.__p({ name: 'a', aiChannels: malicious }, {}).includes('<img'), '头像不渲染传入的渠道字段')
assert.ok(member.includes('<b>小甲</b>') && member.includes('账号 PopX 甲 · 成员'), '身份行：昵称 + 原账号名')
assert.ok(!member.includes('href="/shop"') && !member.includes('点数余额') && !member.includes('模型费用由所选渠道结算'))
// 所有者走 PopX 账户：没有充值；画布页能对账（给了 baseline），首页不能
const ownerHome = ctx.__p({ name: 'boss', role: 'owner', spent: 0 }, { n: '—', noBase: true, gw: true, theme: 'apToggleTheme()' })
const ownerCanvas = ctx.__p({ name: 'boss', role: 'owner', spent: 0 }, { n: '对账', noBase: true, gw: true, baseline: 'askPopxBaseline()', topUp: 'topUp()', theme: 'toggleTheme()' })
assert.ok(!rows(ownerHome).includes('充值') && !ownerHome.includes('askPopxBaseline'), '首页没有本地充值或估算上游余额的入口')
assert.ok(!ownerCanvas.includes('askPopxBaseline') && ownerCanvas.includes('onclick="toggleTheme()"'), '画布页保留主题功能，不展示本地余额')
assert.ok(rows(ownerHome).includes('后台管理') && rows(ownerCanvas).includes('后台管理'), '所有者在首页和画布头像菜单均可进入后台')
assert.ok(ownerHome.includes('href="/canvas?admin=1"'), '后台链接落到现有管理视图')
assert.ok(!rows(member).includes('后台管理'), '普通成员不显示后台入口')
for (const [admin, allowed] of [[{ pages: ['models'] }, true], [{ pages: [] }, false], [undefined, false]] as const) {
  const html = ctx.__p({ name: '成员', role: 'member', spent: 0, admin }, { n: '0', gw: false })
  assert.equal(rows(html).includes('后台管理'), allowed, '头像入口沿用服务端授予的后台权限')
}
const pageCode = String(page.PAGE)
assert.ok(/tab\('account',[^\n]*高级配置/.test(pageCode), '高级配置使用后台原生页签')
assert.ok(/tab\('accountBilling',[^\n]*账户明细/.test(pageCode), '账户明细使用后台原生页签')
assert.ok(!pageCode.includes('href="/account?back=admin"') && !pageCode.includes('href="/shop?back=admin"'), '后台入口不跳转到独立页面')
assert.ok(pageCode.includes("billingMount($('#accountBillingBody'),'/billing',false)"), '账户明细只查询本人账单，不使用全站财务接口')
const backTarget = ACCOUNT_PAGE.match(/function backTarget\(\) \{[\s\S]*?\n\}/)![0]
for (const [search, referrer, expected] of [
  ['?back=admin', '', '/canvas?admin=1'],
  ['?back=https://evil.example', 'https://site.example/canvas?film=existing', '/canvas?film=existing'],
  ['', 'https://evil.example/canvas', '/'],
  ['', 'https://site.example/account', '/'],
] as const) {
  const target = vm.runInNewContext(backTarget + '\nbackTarget()', { URL, URLSearchParams, location: { search, origin: 'https://site.example' }, document: { referrer } })
  assert.equal(target, expected, '返回后台使用固定目标，拒绝任意返回地址')
}
const adminEntry = pageCode.match(/function enterRequestedAdmin\(\) \{[\s\S]*?\n\}/)![0]
const permission = pageCode.match(/const canSeeOthers = [^\n]+/)![0]
const entered: string[] = []
const entryCtx: any = { adminEntryPending: true, entryParams: new URLSearchParams(), me: null, setView: (v: string) => entered.push(v) }
vm.runInNewContext(permission + '\n' + adminEntry + '\nenterRequestedAdmin()', entryCtx)
assert.equal(entryCtx.adminEntryPending, true, '登录身份未加载前不进入后台')
assert.deepEqual(entered, [])
entryCtx.me = { role: 'owner' }
vm.runInNewContext('enterRequestedAdmin(); enterRequestedAdmin()', entryCtx)
assert.deepEqual(entered, ['members'], '身份加载后进入后台一次，后续刷新不会抢回视图')
for (const [me, allowed] of [[{ role: 'member', admin: { pages: ['models'] } }, true], [{ role: 'member', admin: { pages: [] } }, false], [{ role: 'member' }, false]] as const) {
  const called: string[] = []
  const c: any = { adminEntryPending: true, entryParams: new URLSearchParams(), me, setView: (v: string) => called.push(v) }
  vm.runInNewContext(permission + '\n' + adminEntry + '\nenterRequestedAdmin()', c)
  assert.deepEqual(called, allowed ? ['members'] : [], '手填后台链接不能为普通成员开启入口')
}
const fillTop = String(home.HOME_PAGE).match(/async function fillTop\(\) \{[\s\S]*?\n\}/)![0]
const elements: Record<string, any> = { '#tbShop': { style: {} }, '#tbVip': { style: {} }, '#who': {} }
let panelCalls = 0
const homeCtx: any = { window: {}, api: async () => ({ name: '管理员', role: 'owner', standalone: true }),
  $: (s: string) => elements[s] ?? null, esc: String, homePanel: () => panelCalls++, obSetState: () => {} }
await vm.runInNewContext(fillTop + '\nfillTop()', homeCtx)
assert.equal(panelCalls, 1, '没有点数按钮仍能渲染头像菜单')
assert.equal(elements['#tbShop'].style.display, 'none', '单用户模式继续隐藏站内充值')
assert.equal(elements['#tbVip'].style.display, 'none')
assert.ok(ctx.__p({ name: 'a<b', role: 'member', spent: 0 }, { n: '0', gw: false }).includes('a&lt;b'), '名字转义')
console.log('✓ 账号面板与后台入口：菜单按权限、配置与明细集中后台、渠道与地址转义、安全返回；保留昵称、主题和退出')
