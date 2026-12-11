/**
 * 财务中心的「收入 / 成本 / 毛利」（2026-10-13 用户拍板）。
 *
 * - **收入 = 用户实际用掉的点 × 他买的单价。** 单价 = 他累计付的钱 ÷ 他累计到手的点（买的、送的、手动加的都算）。
 *   到手的点不用一笔笔追来源：守恒就行 —— 到手 = 现在的余额 + 累计用掉的（已结算、没退款）。
 *   这样**赠送的点用掉时只有成本、没有收入**（用户拍板「赠送的点算我的成本」）：送得越多，那个人每点的单价越低。
 *   单价按「到今天为止」的累计数算，以后他再充值，过去期间的收入会跟着微调 —— 混合单价的代价，换来的是不用做逐批先进先出。
 * - **成本**三样：
 *   1. 生成进货 = 已完成的图片 / 视频 / 音频任务的上游点数 × 进货单价（config.pay.pointCostYuan，所有者说的「1 点 1 毛」）。
 *      只算 completed：失败的单上游不收；已完成后又退给用户的照算（上游收过了，是我们的损失）。
 *      不看结算状态和计费方式 —— 所有者自己用 PopX 账号跑的那段（8 月 popx 计费）、CLI 没挂人的，进货都是真钱。
 *   2. 拉片 / 剧本 / 文本：走中转模型，花的人民币没记进 llm_spend，只有按「人民币 × 汇率 × 毛利系数」折出来的收费点数，
 *      这里反推回人民币（llm.ts 的 pointsFor）。量很小（截至 10-13 全站 377 点）。
 *   3. 助手成本 = llm_spend.yuan（免费、付费调用都算，助手免费也是所有者在付钱）。
 * - **支付手续费 = 确认收入 × 费率**，费率是页面上的可填项。跟收入同一口径：充值进来的钱还没变成收入的那部分，手续费也先不记。
 * - **退款总额**是页面上的可填项（人民币），只从累计毛利里扣 —— 它没有日期，摊不进某个期间。
 *
 * 只给超管看（成本和进货价是所有者的生意数据），收入那一格管理员按范围也看得到。
 */
import { randomUUID } from 'node:crypto'
import { db } from '../db/index.ts'
import { config } from '../config.ts'
import { effectivePointsPerYuan } from './finance-policy.ts'

/* 不进 db/index.ts 的迁移：建表幂等、只有这个模块用（同 director-mode.ts 的 director_sessions） */
db.exec('CREATE TABLE IF NOT EXISTS finance_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt INTEGER NOT NULL,updatedBy TEXT NOT NULL)')

export interface ProfitSettings { feePercent: number; refundYuan: number; updatedAt: number; updatedBy: string }

export function profitSettings(): ProfitSettings {
  const rows = db.prepare('SELECT key,value,updatedAt,updatedBy FROM finance_settings').all() as { key: string; value: string; updatedAt: number; updatedBy: string }[]
  const get = (k: string) => rows.find((r) => r.key === k)
  const num = (k: string) => { const v = Number(get(k)?.value); return Number.isFinite(v) ? v : 0 }
  const last = rows.reduce((a, r) => (r.updatedAt > (a?.updatedAt ?? 0) ? r : a), null as (typeof rows)[number] | null)
  return { feePercent: num('feePercent'), refundYuan: num('refundYuan'), updatedAt: Number(last?.updatedAt ?? 0), updatedBy: String(last?.updatedBy ?? '') }
}

const cents = (n: number) => Math.abs(Math.round(n * 100) - n * 100) < 1e-7

export function saveProfitSettings(input: { feePercent?: unknown; refundYuan?: unknown }, actor: string): ProfitSettings {
  const fee = Number(input.feePercent), refund = Number(input.refundYuan)
  if (!(Number.isFinite(fee) && fee >= 0 && fee <= 100 && cents(fee))) throw Error('支付手续费率需在 0–100% 之间，最多两位小数')
  if (!(Number.isFinite(refund) && refund >= 0 && refund <= 100_000_000 && cents(refund))) throw Error('退款总额不能为负，最多两位小数')
  const at = Date.now()
  db.exec('BEGIN IMMEDIATE')
  try {
    const before = profitSettings()
    const put = db.prepare('INSERT INTO finance_settings VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt,updatedBy=excluded.updatedBy')
    put.run('feePercent', String(fee), at, actor)
    put.run('refundYuan', String(refund), at, actor)
    const after = profitSettings()
    db.prepare('INSERT INTO finance_audit VALUES(?,?,?,?,?,?)').run(randomUUID(), 'profit_settings', actor, 'settings', JSON.stringify({ before, after }), at)
    db.exec('COMMIT')
    return after
  } catch (e) { db.exec('ROLLBACK'); throw e }
}

/** 每人的实付单价（元 / 点）。见文件头 */
const PRICE = `WITH paid AS (SELECT sub,SUM(amountYuan) yuan FROM orders WHERE credited=1 GROUP BY sub),
 used AS (SELECT userId sub,SUM(points) pts FROM billable_usage WHERE settled=1 AND refunded=0 AND userId IS NOT NULL GROUP BY userId),
 price AS (SELECT u.sub,u.billing,MAX(u.credits,0) credits,
  CASE WHEN COALESCE(paid.yuan,0)>0 AND MAX(u.credits,0)+COALESCE(used.pts,0)>0 THEN paid.yuan/(MAX(u.credits,0)+COALESCE(used.pts,0)) ELSE 0 END p
  FROM users u LEFT JOIN paid ON paid.sub=u.sub LEFT JOIN used ON used.sub=u.sub) `

const GATEWAY_KINDS = "('image','video','audio')"
const LLM_TOOL_KINDS = "('breakdown','script','text')"
const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * 只算收入（管理员按范围也看）。scope 是 financeReport 那条「范围内的人」子查询，参数原样带进来。
 */
export function revenueOf(scope: string, params: Record<string, string | number>, period: boolean) {
  const row = db.prepare(PRICE + 'SELECT COALESCE(SUM(b.points*pr.p),0) yuan,COALESCE(SUM(b.points),0) points FROM billable_usage b JOIN price pr ON pr.sub=b.userId WHERE b.settled=1 AND b.refunded=0 AND b.userId IN (' + scope + ')' + (period ? ' AND b.createdAt>=:from AND b.createdAt<:to' : '')).get(params) as { yuan: number; points: number }
  return { yuan: r2(Number(row.yuan)), points: Number(row.points) }
}

/**
 * 收入、成本、毛利，期间和累计各一份。
 * @param everyone 全站、没按人筛：没挂人的生成（CLI）也算进成本
 */
export function profitOf(scope: string, userParams: Record<string, string | number>, periodParams: Record<string, string | number>, everyone: boolean) {
  const settings = profitSettings()
  const unit = Number(config.pay.pointCostYuan) || 0
  const ppy = effectivePointsPerYuan(), margin = Number(config.llm.margin) || 1, fixed = Number(config.llm.fixedPoints) || 0
  const who = (col: string) => '(' + col + ' IN (' + scope + ')' + (everyone ? ' OR ' + col + ' IS NULL' : '') + ')'
  const one = (period: boolean) => {
    const p = period ? periodParams : userParams
    const range = period ? ' AND createdAt>=:from AND createdAt<:to' : ''
    const revenue = revenueOf(scope, p, period)
    const gatewayPoints = Number((db.prepare('SELECT COALESCE(SUM(COALESCE(upstreamPoints,points)),0) n FROM artifacts WHERE status=\'completed\' AND kind IN ' + GATEWAY_KINDS + ' AND ' + who('userId') + range).get(p) as { n: number }).n)
    const toolRow = db.prepare('SELECT COALESCE(SUM(COALESCE(upstreamPoints,points)),0) n,COUNT(*) jobs FROM artifacts WHERE status=\'completed\' AND kind IN ' + LLM_TOOL_KINDS + ' AND ' + who('userId') + range).get(p) as { n: number; jobs: number }
    const assistantRow = db.prepare('SELECT COALESCE(SUM(yuan),0) n,MIN(costKnown) known FROM llm_spend WHERE ' + who('sub') + range).get(p)!
    const assistant = assistantRow.known === 0 ? null : Number(assistantRow.n)
    const gateway = gatewayPoints * unit
    /* 收费点 = 人民币 × 汇率 × 毛利系数 + 每单固定项，倒过来算 */
    const tools = ppy > 0 && Number.isFinite(ppy) ? Math.max(0, Number(toolRow.n) - fixed * Number(toolRow.jobs)) / (ppy * margin) : 0
    const fee = revenue.yuan * settings.feePercent / 100
    const cost = assistant === null ? null : gateway + tools + assistant + fee
    const gross = cost === null ? null : revenue.yuan - cost
    return {
      revenue: revenue.yuan, revenuePoints: revenue.points,
      gatewayPoints, gateway: r2(gateway), tools: r2(tools), assistant: assistant === null ? null : r2(assistant), fee: r2(fee),
      cost: cost === null ? null : r2(cost), gross: gross === null ? null : r2(gross), margin: gross !== null && revenue.yuan > 0 ? gross / revenue.yuan : null,
    }
  }
  const period = one(true), total = one(false)
  /* 已收未交付：余额 × 各自单价（用户付过钱、还没用掉的）；交付还要进货：余额 × 进货单价（按全用在生成上估） */
  const owed = db.prepare(PRICE + "SELECT COALESCE(SUM(credits*p),0) yuan,COALESCE(SUM(credits),0) points FROM price WHERE billing='credits' AND sub IN (" + scope + ')').get(userParams) as { yuan: number; points: number }
  return {
    period, total: { ...total, refund: r2(settings.refundYuan), grossAfterRefund: total.gross === null ? null : r2(total.gross - settings.refundYuan) },
    deferred: { yuan: r2(Number(owed.yuan)), points: Number(owed.points), costYuan: r2(Number(owed.points) * unit) },
    settings, pointCostYuan: unit,
  }
}

export interface UserProfit { paid: number; revenue: number; gateway: number; tools: number; assistant: number | null; fee: number; cost: number | null; gross: number | null }

/**
 * 每个人的累计账（成员页「毛利」那一格，2026-10-13）。口径跟 profitOf 一模一样，只是按人分组、不分期间：
 * 收入 = 用掉的点 × 他的实付单价；成本 = 进货 + 拉片反推 + 助手 + 手续费。没挂人的生成（CLI）不归任何人。
 */
export function profitByUser(): Map<string, UserProfit> {
  const unit = Number(config.pay.pointCostYuan) || 0
  const ppy = effectivePointsPerYuan(), margin = Number(config.llm.margin) || 1, fixed = Number(config.llm.fixedPoints) || 0
  const rate = profitSettings().feePercent / 100
  const out = new Map<string, UserProfit>()
  const row = (sub: string) => out.get(sub) ?? out.set(sub, { paid: 0, revenue: 0, gateway: 0, tools: 0, assistant: 0, fee: 0, cost: 0, gross: 0 }).get(sub)!
  for (const r of db.prepare('SELECT sub,SUM(amountYuan) n FROM orders WHERE credited=1 GROUP BY sub').all() as { sub: string; n: number }[]) row(r.sub).paid = Number(r.n)
  for (const r of db.prepare(PRICE + 'SELECT b.userId sub,SUM(b.points*pr.p) n FROM billable_usage b JOIN price pr ON pr.sub=b.userId WHERE b.settled=1 AND b.refunded=0 GROUP BY b.userId').all() as { sub: string; n: number }[]) row(r.sub).revenue = Number(r.n)
  for (const r of db.prepare("SELECT userId sub,SUM(COALESCE(upstreamPoints,points)) n FROM artifacts WHERE status='completed' AND userId IS NOT NULL AND kind IN " + GATEWAY_KINDS + ' GROUP BY userId').all() as { sub: string; n: number }[]) row(r.sub).gateway = Number(r.n) * unit
  for (const r of db.prepare("SELECT userId sub,SUM(COALESCE(upstreamPoints,points)) n,COUNT(*) jobs FROM artifacts WHERE status='completed' AND userId IS NOT NULL AND kind IN " + LLM_TOOL_KINDS + ' GROUP BY userId').all() as { sub: string; n: number; jobs: number }[]) {
    row(r.sub).tools = ppy > 0 && Number.isFinite(ppy) ? Math.max(0, Number(r.n) - fixed * Number(r.jobs)) / (ppy * margin) : 0
  }
  for (const r of db.prepare('SELECT sub,CASE WHEN MIN(costKnown)=0 THEN NULL ELSE SUM(yuan) END n FROM llm_spend WHERE sub IS NOT NULL GROUP BY sub').all() as { sub: string; n: number | null }[]) row(r.sub).assistant = r.n === null ? null : Number(r.n)
  for (const p of out.values()) {
    p.fee = p.revenue * rate
    p.cost = p.assistant === null ? null : p.gateway + p.tools + p.assistant + p.fee
    p.gross = p.cost === null ? null : p.revenue - p.cost
    for (const k of Object.keys(p) as (keyof UserProfit)[]) if (typeof p[k] === 'number') p[k] = r2(p[k])
  }
  return out
}
