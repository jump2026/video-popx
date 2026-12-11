/**
 * 成员页「管人」那张表（2026-10-13）：每一格单行、接入看新方式、提醒和默认「需要处理的在前」。
 * 截 page.ts 里 MB_COLS 到 mbPaint 那一段，在沙箱里跑。
 *
 *   node scripts/check-member-rows.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync('src/web/page.ts', 'utf8')
const code = source.slice(source.indexOf('const MB_COLS = ['), source.indexOf('function mbPaint()'))
const now = Date.now()
const base = { billing: 'credits', role: 'member', picture: '', remark: '', dailyCap: 0, today: 0, assets: 1, films: 2, token: null,
  access: { grants: 0, client: '', lastUsedAt: null }, activeAt: now - 3600000, days7: 2, tasks7: 0, failed7: 0,
  profit: { paid: 99, revenue: 80, gateway: 30, tools: 0, assistant: 10, fee: 0, cost: 40, gross: 40 } }
const ctx: any = {
  esc: (s: unknown) => String(s ?? '').replace(/"/g, '&quot;'), pts: (n: number) => String(Math.round(Number(n) || 0)),
  ago: (t: number) => (t ? Math.round((Date.now() - t) / 3600000) + ' 小时前' : '—'), pmColor: (c: string) => c || '#a8a8a8',
  groupList: [{ id: 'g', name: 'KOL', color: '#f2a93a', members: ['a'] }], pmFilter: '', mbSel: new Set(),
  localStorage: { getItem: () => null, setItem: () => {} }, JSON, Math, Number, String, Date, Set, Object,
  memberList: [
    { ...base, sub: 'a', name: '一个名字特别长特别长特别长的成员', nickname: '一个名字特别长特别长特别长的成员', accountName: 'popx_acct_a', username: 'acct_a', remark: '老客户', credits: 5000, access: { grants: 1, client: 'Claude Code', lastUsedAt: now - 7200000 } },
    { ...base, sub: 'b', name: '撞上限', credits: 800, dailyCap: 500, today: 520 },
    { ...base, sub: 'c', name: '失败多', credits: 50, tasks7: 10, failed7: 4, token: { createdAt: 1, lastUsedAt: now - 86400000 } },
    { ...base, sub: 'd', name: '倒贴', credits: 900, profit: { paid: 0, revenue: 0, gateway: 30, tools: 0, assistant: 12, fee: 0, cost: 42, gross: -42 } },
    { ...base, sub: 'e', name: '没动静', credits: 20, days7: 0, activeAt: now - 30 * 86400000 },
    { ...base, sub: 'f', name: '亏几分钱', credits: 900, profit: { paid: 10, revenue: 9.99, gateway: 10, tools: 0, assistant: 0, fee: 0, cost: 10, gross: -0.01 } },
    { ...base, sub: 'o', name: '所有者', role: 'owner', credits: 900, profit: { paid: 0, revenue: 0, gateway: 300, tools: 0, assistant: 1, fee: 0, cost: 301, gross: -301 } },
  ],
}
runInNewContext(code + ';globalThis.__rows=mbRows;globalThis.__head=mbHead', ctx)
const html: string = ctx.__rows()
const rows = html.split('<div class="mb-r').slice(1)
assert.equal(rows.length, 7)

// 每一格单行：格子里不再有块级的 div / br（原来名字格、中转格各折成两三行）
for (const r of rows) {
  const cells = r.split('<div class="mb-c ').slice(1)
  assert.equal(cells.length, 10, '十栏')
  for (const c of cells) assert.ok(!/<div|<br/.test(c.replace(/<\/div>/g, '')), '格子里不许有块级元素：' + c.slice(0, 80))
}
// 默认：需要处理的在前 —— 到日限 > 失败多 > 倒贴 / 余额不足 > 其余按最后活动
const order = rows.map((r) => /data-sub="([^"]+)"/.exec(r)![1])
assert.deepEqual(order.slice(0, 3), ['b', 'c', 'd'], '到日限、失败多、倒贴排在前面：' + order.join(','))
assert.ok(order.indexOf('a') < order.indexOf('e'), '没提醒的按最后活动')
// 接入：新方式优先，旧令牌只作后备
assert.ok(rows.find((r) => r.includes('data-sub="a"'))!.includes('Claude Code'), '连进来的 AI 写客户端名')
assert.ok(rows.find((r) => r.includes('data-sub="c"'))!.includes('旧令牌'), '只有旧令牌的写「旧令牌」')
assert.ok(rows.find((r) => r.includes('data-sub="b"'))!.includes('未接入'))
// 提醒、毛利、分组、备注
assert.ok(rows.find((r) => r.includes('data-sub="b"'))!.includes('mb-tag hot">到日限'))
assert.ok(rows.find((r) => r.includes('data-sub="c"'))!.includes('失败 40%') && rows.find((r) => r.includes('data-sub="c"'))!.includes('余额不足'))
assert.ok(rows.find((r) => r.includes('data-sub="d"'))!.includes('倒贴 ¥42') && rows.find((r) => r.includes('data-sub="d"'))!.includes('−¥42'), '毛利为负写负号')
assert.ok(!rows.find((r) => r.includes('data-sub="e"'))!.includes('余额不足'), '这 7 天没用的人余额低不提醒')
assert.ok(!rows.find((r) => r.includes('data-sub="f"'))!.includes('倒贴'), '亏几分钱不提醒（满 ¥10 才算倒贴）')
assert.ok(!rows.find((r) => r.includes('data-sub="o"'))!.includes('倒贴'), '所有者自己用的不提醒他自己')
assert.ok(rows.find((r) => r.includes('data-sub="a"'))!.includes('mb-gds" title="分组：KOL"') && rows.find((r) => r.includes('data-sub="a"'))!.includes('>老客户</button>'), '分组色点、备注跟在名字后面同一行')
const rowA = rows.find((r) => r.includes('data-sub="a"'))!
assert.ok(rowA.includes('<span class="mb-acct" title="PopX 账号名">popx_acct_a</span>'), '设了昵称的，名字后面跟一截原账号名')
assert.ok(rowA.includes('昵称：一个名字特别长特别长特别长的成员') && rowA.includes('账号名：popx_acct_a') && rowA.includes('备注：老客户'), '指到名字上：昵称 / 账号名 / 备注')
assert.ok(!rows.find((r) => r.includes('data-sub="b"'))!.includes('mb-acct'), '没设昵称的不重复写账号名')
assert.ok(ctx.__head().includes('累计付款') && ctx.__head().includes('毛利') && !ctx.__head().includes('我垫的中转'), '表头换成新口径')
console.log('✓ 成员页：十栏全部单行、默认需要处理的在前、接入看新方式（旧令牌只作后备）、提醒 / 毛利 / 分组 / 备注')
