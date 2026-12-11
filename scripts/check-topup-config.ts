/**
 * 点数购买配置进后台之后的那条路（2026-09-16）。
 *
 * 为什么值得单独一道闸：这些数从 `.env` 挪进了库里，**改错了页面上看不出来** ——
 * 汇率算低一分钱、面额被吃掉一档、上下限把阶梯门槛关在外面，
 * 都不会报错，只会安安静静地按错价成交。所以下面逐条问的是同一件事：
 * 库里存的那份，和真正拿去收钱的那份，是不是同一份。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
process.env.DATA_DIR = mkdtempSync('/tmp/popxtv-topupcfg-')
// 不设 POINTS_PER_YUAN：这一道闸要验的正是「加价率 → 汇率」那段算式
delete process.env.POINTS_PER_YUAN
process.env.POINT_COST_YUAN = '0.0999'
process.env.MARKUP_PERCENT = '17.7'
process.env.TOPUP_BONUS_TIERS = '[{"minYuan":50,"bonusPercent":6},{"minYuan":300,"bonusPercent":12},{"minYuan":1000,"bonusPercent":16}]'
const { db } = await import('../src/db/index.ts')
const { bonusPolicy, saveBonusPolicy, validateSettings, validateRules, defaultSettings, effectivePointsPerYuan } =
  await import('../src/domain/finance-policy.ts')
const { topupQuote, topupFloorYuan, topupPacks } = await import('../src/domain/topup-pricing.ts')

let seq = 0
const save = (patch: Record<string, unknown>, rules: unknown = bonusPolicy().rules, id = 'gate-' + (++seq) + '-0000000') =>
  saveBonusPolicy({ revision: bonusPolicy().revision, enabled: true, rules, settings: { ...bonusPolicy().settings, ...patch }, requestId: id }, '闸')

try {
  // ① 一行都没存过 → 整份配置来自 env 那颗种子，汇率照分位截断算出 8.5
  const seed = bonusPolicy()
  assert.equal(seed.revision, 0);assert.equal(seed.settings.markupPercent, 17.7)
  assert.equal(effectivePointsPerYuan(), 8.5, '0.0999 × 1.177 分位截断应落 8.5 点/元')
  assert.deepEqual(seed.settings.packYuan, [50, 100, 300, 1000, 3000])
  assert.equal(topupQuote(50, seed, true).points, 488.75)

  // ② 改加价率：不重启、不碰 .env，下一次报价就是新价（25% → 8 点/元）
  save({ markupPercent: 25 })
  assert.equal(effectivePointsPerYuan(), 8, '0.0999 × 1.25 = 0.124875，100/0.124875 = 800.8 → 截断 8.00')
  assert.equal(topupQuote(100, bonusPolicy()).basePoints, 800)
  assert.equal(bonusPolicy().revision, 1)
  save({ markupPercent: 17.7 })

  // ③ 面额卡：乱序写进去，读出来是去重排过的；超出上下限的由 topupPacks 筛掉
  save({ packYuan: [3000, 50, 50, 100, 20000] })
  assert.deepEqual(bonusPolicy().settings.packYuan, [50, 100, 3000, 20000])
  assert.deepEqual(topupPacks(bonusPolicy().settings), [50, 100, 3000], '20000 超过单笔上限，不该印在卡上')
  save({ packYuan: [50, 100, 300, 1000, 3000] })

  // ④ 首充三个数也归后台管：金额、专享比例、用过之后的下限
  save({ starter: { yuan: 20, bonusPercent: 30, floorAfterYuan: 60 } })
  const cfg = bonusPolicy()
  assert.equal(topupFloorYuan(true, cfg.settings), 20);assert.equal(topupFloorYuan(false, cfg.settings), 60)
  const cheap = topupQuote(20, cfg, true)
  assert.equal(cheap.starter, true);assert.equal(cheap.bonusPercent, 30)
  save({ starter: { yuan: 50, bonusPercent: 15, floorAfterYuan: 100 } })

  // ⑤ 单笔上下限：抬了下限，低于它的金额直接报不出价
  save({ minYuan: 20 })
  assert.throws(() => topupQuote(10, bonusPolicy()), /20/)
  assert.equal(topupQuote(20, bonusPolicy()).amountYuan, 20)

  /*
   * ⑥ 阶梯门槛要落在**这一次提交的**上下限里，不是上一版的。
   * 先校限额再校阶梯这个顺序不能反：反了的话「下限抬到 100」和「还留着 50 那一档」
   * 会一起存进去，而那一档从此永远匹配不上 —— 一条谁都点不着的优惠。
   */
  assert.throws(() => save({ minYuan: 100, starter: { yuan: 100, bonusPercent: 15, floorAfterYuan: 100 } }, [{ minYuan: 50, bonusPercent: 6 }]), /门槛/)
  // 顺带：首充档金额自己也得落在新的上下限里 —— 只抬下限、不动首充，先撞上的是这一条
  assert.throws(() => save({ minYuan: 100 }), /首充档金额/)
  save({ minYuan: 1 })

  // ⑦ 参数校验：这几样都该当场顶回去，而不是存进库里慢慢收错钱
  for (const bad of [
    { markupPercent: -1 }, { markupPercent: 1001 }, { markupPercent: 1.234 },
    { minYuan: 0 }, { maxYuan: 0.5 }, { minYuan: 1.005 },
    { packYuan: Array.from({ length: 13 }, (_, i) => i + 1) }, { packYuan: [1.234] },
    { starter: { yuan: -1, bonusPercent: 10, floorAfterYuan: 100 } },
    { starter: { yuan: 50, bonusPercent: 101, floorAfterYuan: 100 } },
    { starter: { yuan: 99999, bonusPercent: 10, floorAfterYuan: 100 } },
    { starter: { yuan: 50, bonusPercent: 10, floorAfterYuan: 99999 } },
  ]) assert.throws(() => validateSettings({ ...bonusPolicy().settings, ...bad }), 'should reject ' + JSON.stringify(bad))

  // ⑧ 版本号还是那道防并发的闸；同一个 requestId 重放拿回同一份，不会连存两版
  assert.throws(() => saveBonusPolicy({ revision: 0, enabled: true, rules: [], requestId: 'stale-0000000' }, '闸'), /版本/)
  const rev = bonusPolicy().revision
  const once = saveBonusPolicy({ revision: rev, enabled: true, rules: [{ minYuan: 50, bonusPercent: 6 }], settings: bonusPolicy().settings, requestId: 'replay-0000000' }, '闸')
  const twice = saveBonusPolicy({ revision: rev, enabled: true, rules: [{ minYuan: 50, bonusPercent: 6 }], settings: bonusPolicy().settings, requestId: 'replay-0000000' }, '闸')
  assert.deepEqual(once, twice);assert.equal(bonusPolicy().revision, rev + 1)

  // ⑨ settings 不传 = 只改优惠、不动价目，别把整套购买配置悄悄重置成默认
  save({ markupPercent: 30 })
  saveBonusPolicy({ revision: bonusPolicy().revision, enabled: false, rules: [], requestId: 'keep-00000000' }, '闸')
  assert.equal(bonusPolicy().settings.markupPercent, 30);assert.equal(bonusPolicy().enabled, false)

  /*
   * ⑩ **老行兼容**：09-16 之前存进去的那一列整个就是个阶梯数组。
   * 那种行按种子配置读 —— 它存的时候后台还没有这些格子，
   * 把当时的 env 值当成「他配过」是替用户瞎拍板。
   */
  db.prepare('UPDATE finance_policy SET rules=? WHERE id=1').run('[{"minYuan":88,"bonusPercent":9}]')
  const legacy = bonusPolicy()
  assert.deepEqual(legacy.rules, [{ minYuan: 88, bonusPercent: 9 }])
  assert.deepEqual(legacy.settings, defaultSettings(), '老行读出来该是种子配置，不是 undefined')
  assert.equal(validateRules(legacy.rules, legacy.settings).length, 1)

  // ⑪ 缺字段的行也不能算成 NaN 一路算下去
  db.prepare('UPDATE finance_policy SET rules=? WHERE id=1').run('{"tiers":[],"settings":{"markupPercent":20}}')
  const partial = bonusPolicy().settings
  assert.equal(partial.markupPercent, 20);assert.equal(partial.maxYuan, defaultSettings().maxYuan)
  assert.deepEqual(partial.starter, defaultSettings().starter)

  // ⑫ POINTS_PER_YUAN 那道逃生门仍然压得过后台：钉死了就是钉死了
  process.env.POINTS_PER_YUAN = '9'
  assert.equal(effectivePointsPerYuan(), 9)
  assert.equal(topupQuote(100, bonusPolicy()).basePoints, 900)
  delete process.env.POINTS_PER_YUAN

  console.log('✓ 点数购买配置：汇率/面额/上下限/首充改完即生效，老行兼容，逃生门优先，真实支付0')
} finally { db.close();rmSync(process.env.DATA_DIR!, { recursive: true, force: true }) }
