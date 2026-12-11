import { usageNames } from './usage-names.ts'
import './agent-billing.ts'
import { db, users } from '../db/index.ts'
import { usageSettlement } from './billing-settlement.ts'
export function billingReport(sub: string, query: URLSearchParams, admin = false) {
  db.exec('SAVEPOINT billing_read')
  try { return readBillingReport(sub, query, admin) }
  finally { db.exec('RELEASE billing_read') }
}
function readBillingReport(sub: string, query: URLSearchParams, admin: boolean) {
  const from = query.get('from') ? Date.parse(query.get('from')!) : 0
  const to = query.get('to') ? Date.parse(query.get('to')!) + 86400000 : Date.now() + 1
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw Error('日期范围无效')
  const page = Math.max(1, Math.min(100000, Number(query.get('page')) || 1))
  if (!Number.isFinite(page)) throw Error('页码无效')
  const exporting = query.get('format') === 'csv'
  const limit = exporting ? 10001 : 50
  const offset = exporting ? 0 : (Math.floor(page) - 1) * 50
  const filter = [sub, from, to]
  let extra = ''
  const usageFilter: (string | number)[] = [...filter]
  for (const key of ['model', 'filmId', 'status']) { const v=query.get(key); if(v){if(key==='status'&&v==='done'){extra+=" AND a.status IN ('done','completed')"}else{extra+=' AND a.'+key+'=?';usageFilter.push(v)}} }
  const selector = 'a.userId=? AND a.createdAt>=? AND a.createdAt<?' + extra
  const orders = db.prepare('SELECT orderId,amountYuan,points,status,credited,createdAt,creditedAt,qrUrl FROM orders WHERE sub=? AND createdAt>=? AND createdAt<? ORDER BY createdAt DESC,orderId DESC LIMIT ? OFFSET ?').all(...filter, limit, offset)
  // Historical orders are read-only; never expose an old active payment URL.
  for(const row of orders) delete row.qrUrl
  const usage = db.prepare("SELECT a.id,a.createdAt,a.kind,a.model,a.status,a.points,a.refunded,a.settled,a.filmId,f.title project,c.snapshot _snapshot,c.reserved _reserved,x.params _params,x.jobId _jobId FROM billable_usage a LEFT JOIN films f ON f.id=a.filmId LEFT JOIN agent_charges c ON a.kind='agent' AND c.id=a.id AND c.sub=a.userId LEFT JOIN artifacts x ON a.kind<>'agent' AND x.id=a.id AND x.userId=a.userId WHERE " + selector + " ORDER BY a.createdAt DESC,a.id DESC LIMIT ? OFFSET ?").all(...usageFilter, limit, offset).map(row => {
    const { _snapshot, _reserved, _params, _jobId, ...record } = row
    return { ...record, ...usageSettlement(record, { snapshot: _snapshot, reserved: _reserved, params: _params, jobId: _jobId }) } as Record<string, unknown>
  })
  const ledger = db.prepare('SELECT * FROM credit_ledger WHERE sub=? AND createdAt>=? AND createdAt<? ORDER BY createdAt DESC,rowid DESC LIMIT ? OFFSET ?').all(...filter, limit, offset)
  const counts = {
    orders: db.prepare('SELECT COUNT(*) n FROM orders WHERE sub=? AND createdAt>=? AND createdAt<?').get(...filter)!.n,
    usage: db.prepare('SELECT COUNT(*) n FROM billable_usage a WHERE '+selector).get(...usageFilter)!.n,
    ledger: db.prepare('SELECT COUNT(*) n FROM credit_ledger WHERE sub=? AND createdAt>=? AND createdAt<?').get(...filter)!.n,
  }
  const models = db.prepare('SELECT a.model,MIN(a.kind) kind,COUNT(*) calls,SUM(CASE WHEN a.settled=1 AND a.refunded=0 THEN COALESCE(a.points,0) ELSE 0 END) points FROM billable_usage a WHERE '+selector+' GROUP BY a.model ORDER BY points DESC').all(...usageFilter)
  const topups = db.prepare('SELECT COALESCE(SUM(amountYuan),0) yuan,COALESCE(SUM(points),0) points FROM orders WHERE sub=? AND creditedAt>=? AND creditedAt<? AND credited=1').get(...filter)
  const daily = db.prepare("SELECT strftime('%Y-%m-%d',a.createdAt/1000,'unixepoch','+8 hours') day,COUNT(*) calls,SUM(CASE WHEN a.settled=1 AND a.refunded=0 THEN COALESCE(a.points,0) ELSE 0 END) points FROM billable_usage a WHERE "+selector+" GROUP BY day ORDER BY day").all(...usageFilter)
  const dailyModels=db.prepare("SELECT strftime('%Y-%m-%d',a.createdAt/1000,'unixepoch','+8 hours') day,a.model,a.kind,SUM(CASE WHEN a.settled=1 AND a.refunded=0 THEN COALESCE(a.points,0) ELSE 0 END) points FROM billable_usage a WHERE "+selector+" GROUP BY day,a.model,a.kind ORDER BY day,a.kind,a.model").all(...usageFilter)
  const names=usageNames()
  for(const row of [...usage,...models,...dailyModels])row.modelLabel=names.model(row.kind==='agent'?'ai':row.kind,row.model)
  return { daily,dailyModels, choices: { models: db.prepare('SELECT model,MIN(kind) kind FROM billable_usage WHERE userId=? GROUP BY model ORDER BY model').all(sub).map(r=>({...r,modelLabel:names.model(r.kind==='agent'?'ai':r.kind,r.model)})), projects: db.prepare('SELECT DISTINCT f.id,f.title FROM billable_usage a JOIN films f ON f.id=a.filmId WHERE a.userId=? ORDER BY f.title').all(sub) }, balance: users.get(sub)?.credits ?? 0, topups, models, orders, usage, ledger, counts, page,
    ...(admin ? { llm: db.prepare('SELECT model,COUNT(*) calls,CASE WHEN MIN(costKnown)=0 THEN NULL ELSE SUM(yuan) END yuan,SUM(inputTokens) inputTokens,SUM(outputTokens) outputTokens,SUM(cachedTokens) cachedTokens FROM llm_spend WHERE sub=? AND createdAt>=? AND createdAt<? GROUP BY model ORDER BY yuan DESC').all(...filter).map(r=>({...r,modelLabel:names.model('ai',r.model)})) } : {}) }
}

/** One synchronous snapshot, same authorization and filters as the screen. */
export function billingCsv(report: ReturnType<typeof billingReport>, tab: string) {
  if (!['orders','usage','ledger'].includes(tab)) throw Error('请选择要导出的账单类型')
  const rows = report[tab as 'orders'|'usage'|'ledger']
  if (Number(report.counts[tab as keyof typeof report.counts]) > 10000) throw Error('单次最多导出10000条，请缩小日期范围')
  const time = (v: unknown) => v ? new Date(Number(v)).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'}) : ''
  const columns = tab === 'orders' ? ['创建时间（北京时间）','订单号','订单金额（元）','点数','状态','已到账','到账时间'] : tab === 'usage' ? ['时间（北京时间）','任务ID','项目','模型','类型','状态','历史本地实扣（点）','本地已退款（点）','结算说明','渠道实扣（点）'] : ['时间（北京时间）','流水ID','类型','点数变动','变动后余额','关联记录']
  const values = rows.map(r => tab === 'orders' ? [time(r.createdAt),r.orderId,r.amountYuan,r.points,r.status,r.credited?'是':'否',time(r.creditedAt)] : tab === 'usage' ? [time(r.createdAt),r.id,r.project,r.modelLabel||r.model,r.kind,r.statusLabel,r.localChargedPoints,r.localRefundedPoints,r.billingLabel,r.channelChargedPoints] : [time(r.createdAt),r.id,r.kind,r.delta,r.balance,r.ref])
  const cell = (v: unknown) => {
    let text = String(v ?? '')
    // Untrusted names must never become spreadsheet formulas. Keep numeric cells numeric.
    if (typeof v !== 'number' && /^[\s]*[=+@-]/.test(text)) text = "'" + text
    return '"' + text.replaceAll('"','""') + '"'
  }
  return '\uFEFF' + [columns,...values].map(row=>row.map(cell).join(',')).join('\r\n')
}
