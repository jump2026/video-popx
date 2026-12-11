/**
 * 首充档那条「一个账号限购一次」。
 *
 * 为什么值得一道闸：这件事的钱不在报价里，在**名额**里 ——
 * 报价算错了看得见（页面上数字不对），名额判错了看不见
 * （每个人都能反复吃首充价，只有月底对账才发现少收了钱）。
 * 所以下面每一条都在问同一个问题：这一发到底算不算「用掉了」。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
process.env.DATA_DIR = mkdtempSync('/tmp/popxtv-starter-')
process.env.POINTS_PER_YUAN = '8.5'
process.env.TOPUP_BONUS_TIERS = '[{"minYuan":50,"bonusPercent":6},{"minYuan":300,"bonusPercent":12},{"minYuan":1000,"bonusPercent":16}]'
const { db, users, orders, creditTransaction } = await import('../src/db/index.ts')
const { topupQuote, topupFloorYuan, assertTopupFloor } = await import('../src/domain/topup-pricing.ts')
const { bonusPolicy, defaultSettings } = await import('../src/domain/finance-policy.ts')

const quote = (yuan: number, available: boolean) => topupQuote(yuan, bonusPolicy(), available)
const place = (orderId: string, sub: string, yuan: number, available: boolean) => {
  const q = quote(yuan, available)
  orders.create({ orderId, outTradeNo: 'out-' + orderId, sub, amountYuan: yuan, points: q.points, status: 'pending', qrUrl: '' })
  db.prepare('INSERT OR IGNORE INTO order_pricing VALUES (?,?,?)').run(orderId, JSON.stringify(q), Date.now())
  return q
}

try {
  users.upsert({ sub: 's-one', username: 'one', name: '首充甲', picture: '' }, 'one')
  users.upsert({ sub: 's-two', username: 'two', name: '首充乙', picture: '' }, 'two')

  // 首充生效：¥50 平时只赠 6%，首充给 15%
  const first = quote(50, true)
  assert.equal(first.starter, true);assert.equal(first.bonusPercent, 15)
  assert.equal(first.basePoints, 425);assert.equal(first.bonusPoints, 63.75);assert.equal(first.points, 488.75)
  // 同一笔钱，没有名额就是阶梯价
  const plain = quote(50, false)
  assert.equal(plain.starter, false);assert.equal(plain.bonusPercent, 6);assert.equal(plain.points, 450.5)
  // 别的金额沾不上：首充是「那一档」，不是「第一次充值」
  assert.equal(quote(100, true).starter, false);assert.equal(quote(100, true).bonusPercent, 6)
  // 调用方不表态 = 按普通充值算，绝不白送
  assert.equal(topupQuote(50).starter, false)

  // 下限：没用过是首充档，用过抬到第二档
  assert.equal(topupFloorYuan(true), 50);assert.equal(topupFloorYuan(false), 100)
  assertTopupFloor(50, true);assertTopupFloor(100, false)
  assert.throws(() => assertTopupFloor(50, false), /首充档已用过/)
  assert.throws(() => assertTopupFloor(99, false), /100 元/)

  // 名额：下了单不算，**到账了才算**
  assert.equal(orders.starterUsed('s-one'), false)
  const q = place('o-starter', 's-one', 50, true)
  assert.equal(orders.starterUsed('s-one'), false, '没付钱的单不该占掉名额')
  creditTransaction(() => orders.claimCredit('o-starter'), 's-one', q.points, 'topup', 'o-starter')
  assert.equal(orders.starterUsed('s-one'), true)
  assert.equal(orders.starterUsed('s-two'), false, '名额是按账号算的')

  // 用过之后再充 ¥50（走自定义框）只拿得到阶梯价，而且不会被再记一次
  const again = place('o-again', 's-one', 50, !orders.starterUsed('s-one'))
  assert.equal(again.starter, false);assert.equal(again.points, 450.5)
  creditTransaction(() => orders.claimCredit('o-again'), 's-one', again.points, 'topup', 'o-again')
  assert.equal(orders.starterUsed('s-one'), true)

  // 普通充值到账不占名额 —— 判据是报价单上的 starter，不是「充过 50 元」
  const two = place('o-two', 's-two', 100, true)
  creditTransaction(() => orders.claimCredit('o-two'), 's-two', two.points, 'topup', 'o-two')
  assert.equal(orders.starterUsed('s-two'), false)

  /*
   * 后台把 ¥50 那档的阶梯赠送调到 20%（比首充的 15% 还高）：
   * 这一发首充**没有任何优势**，就不该吃掉用户的名额。
   */
  const rich = topupQuote(50, { revision: 9, enabled: true, rules: [{ minYuan: 50, bonusPercent: 20 }], settings: defaultSettings(), updatedAt: 0, updatedBy: '闸' }, true)
  assert.equal(rich.starter, false);assert.equal(rich.bonusPercent, 20)

  console.log('✓ 首充档限购一次：报价、下限、名额三处口径一致')
} finally { rmSync(process.env.DATA_DIR!, { recursive: true, force: true }) }
