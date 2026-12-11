/**
 * 财务中心「收入 / 成本 / 毛利」（domain/finance-profit.ts，2026-10-13 用户拍板的口径）。
 * 临时数据目录，不碰真库、不联网、不花钱。
 *
 *   node --env-file-if-exists=.env scripts/check-finance-profit.ts
 *
 * 场景（期间 = 2026-09-01 一天）：
 * - 甲付了 ¥100 买 1000 点，又被送了 1000 点 → 到手 2000 点，实付单价 ¥0.05 / 点（送的点把单价摊薄 = 赠送算成本）
 * - 乙一分没付、全是送的 → 单价 0，用掉多少都只有成本
 * - 甲一单视频完成后又退了点：收入不算，进货照算；一单失败的视频：上游不收，进货不算
 * - CLI 没挂人的一张图：全站视图算进货，按人筛时不算
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
process.env.DATA_DIR = mkdtempSync('/tmp/popxtv-profit-')
process.env.POINTS_PER_YUAN = '8'
process.env.POINT_COST_YUAN = '0.1'
const { db, users, orders } = await import('../src/db/index.ts')
const { financeReport } = await import('../src/domain/finance.ts')
const { saveProfitSettings, profitSettings } = await import('../src/domain/finance-profit.ts')

const at = Date.parse('2026-09-01T12:00:00+08:00'), before = Date.parse('2026-08-20T12:00:00+08:00')
const query = (data: Record<string, string> = {}) => new URLSearchParams(data)
const close = (a: number | null | undefined, b: number, msg: string) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) < 0.006, msg + '：得到 ' + a + '，应为 ' + b)
try {
  users.upsert({ sub: 'p-a', username: 'pa', name: '甲', picture: '' }, 'pa')
  users.upsert({ sub: 'p-g', username: 'pg', name: '乙', picture: '' }, 'pg')
  orders.create({ orderId: 'p-o1', outTradeNo: 'p-o1', sub: 'p-a', amountYuan: 100, points: 1000, status: 'pending', qrUrl: '' })
  db.prepare('UPDATE orders SET credited=1,creditedAt=?,createdAt=? WHERE orderId=?').run(before, before, 'p-o1')
  const art = db.prepare('INSERT INTO artifacts(id,kind,variant,status,model,createdAt,updatedAt,userId,points,settled,refunded) VALUES (?,?,1,?,?,?,?,?,?,?,?)')
  art.run('a-video', 'video', 'completed', 'v', at, at, 'p-a', 600, 1, 0)
  art.run('a-old-image', 'image', 'completed', 'i', before, before, 'p-a', 100, 1, 0)
  art.run('a-breakdown', 'breakdown', 'completed', 'gpt', at, at, 'p-a', 13, 1, 0)
  art.run('a-refunded', 'video', 'completed', 'v', at, at, 'p-a', 200, 1, 1)
  art.run('a-failed', 'video', 'failed', 'v', at, at, 'p-a', 500, 0, 0)
  art.run('g-video', 'video', 'completed', 'v', at, at, 'p-g', 300, 1, 0)
  art.run('cli-image', 'image', 'completed', 'i', at, at, null, 10, 0, 0)
  // 余额 = 到手 − 已用：甲 2000 − (600+100+13) = 1287；乙 800 − 300 = 500
  db.prepare("UPDATE users SET credits=?,billing='credits' WHERE sub=?").run(1287, 'p-a')
  db.prepare("UPDATE users SET credits=?,billing='credits' WHERE sub=?").run(500, 'p-g')
  const spend = db.prepare("INSERT INTO llm_spend(id,sub,kind,model,yuan,createdAt) VALUES (?,?,'agent','m',?,?)")
  spend.run('s-a', 'p-a', 2.5, at)
  spend.run('s-g', 'p-g', 1.5, at)

  saveProfitSettings({ feePercent: 0.6, refundYuan: 20 }, 'owner')
  const day = { from: '2026-09-01', to: '2026-09-01' }
  const o = financeReport(query(day)).overview
  const pf = o.profit!
  assert.ok(pf, '超管（全站）看得到利润')
  // 期间：收入 (600+13)×0.05；进货 (600+200+300+10)×0.1；拉片 (13−1)/(8×3)；助手 4；手续费 收入×0.6%
  close(pf.period.revenue, 30.65, '期间收入 = 用掉的点 × 实付单价（乙全是送的，收入 0）')
  assert.equal(pf.period.gatewayPoints, 1110, '进货点数：已完成的都算（含退了点的、含 CLI），失败的不算')
  close(pf.period.gateway, 111, '生成进货')
  close(pf.period.tools, 0.5, '拉片按收费反推模型费')
  close(pf.period.assistant, 4, '助手成本（免费也算）')
  close(pf.period.fee, 0.18, '手续费 = 收入 × 费率')
  close(pf.period.cost, 115.68, '期间成本')
  close(pf.period.gross, -85.03, '期间毛利')
  close(pf.period.margin, -85.0339 / 30.65, '毛利率')
  // 累计：多了 8 月那张 100 点的图
  close(pf.total.revenue, 35.65, '累计收入')
  close(pf.total.gateway, 121, '累计进货')
  close(pf.total.grossAfterRefund, -90.0639 - 20, '累计毛利扣掉退款总额')
  close(pf.deferred.yuan, 64.35, '已收未交付 = 余额 × 各自单价（乙的余额是送的，不算）')
  close(pf.deferred.costYuan, 178.7, '交付还要进货 = 余额 × 进货价')
  close(o.revenue.period.yuan, 30.65, '收入那格和利润里的收入是同一个数')

  // 按人筛：CLI 那张不算；乙一个人看是纯成本
  const g = financeReport(query({ ...day, sub: 'p-g' })).overview.profit!
  close(g.period.revenue, 0, '全送的人收入 0')
  assert.equal(g.period.gatewayPoints, 300, '按人筛时没挂人的生成不算进来')
  // 管理员（有范围）：收入看得到，成本 / 进货价 / 可填项一个都不发
  const scoped = financeReport(query(day), ['p-a']).overview as Record<string, unknown> & { revenue: { period: { yuan: number } } }
  assert.equal(scoped.profit, undefined, '管理员拿不到成本和毛利')
  close(scoped.revenue.period.yuan, 30.65, '管理员看得到范围内的收入')
  assert.ok(!JSON.stringify(scoped).includes('pointCostYuan'), '进货价不发给管理员')

  // 可填项：校验 + 留痕
  assert.throws(() => saveProfitSettings({ feePercent: -1, refundYuan: 0 }, 'owner'), /手续费率/)
  assert.throws(() => saveProfitSettings({ feePercent: 0.123, refundYuan: 0 }, 'owner'), /两位小数/)
  assert.throws(() => saveProfitSettings({ feePercent: 1, refundYuan: -5 }, 'owner'), /退款/)
  assert.equal(profitSettings().feePercent, 0.6, '校验失败不落库')
  assert.equal(Number((db.prepare("SELECT COUNT(*) n FROM finance_audit WHERE kind='profit_settings'").get() as { n: number }).n), 1, '每次保存记一笔审计')
  console.log('✓ 财务利润：收入按实付单价（送的点只有成本）、进货只算已完成（含退点、CLI）、拉片反推、助手含免费、手续费按收入、退款只扣累计、已收未交付、管理员拿不到成本、可填项校验与留痕')
} finally { rmSync(process.env.DATA_DIR!, { recursive: true, force: true }) }
