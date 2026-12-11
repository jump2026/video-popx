import './agent-billing.ts'
import { createHash } from 'node:crypto'
import { db } from '../db/index.ts'
import { config } from '../config.ts'
import { effectivePointsPerYuan } from './finance-policy.ts'
import { profitOf, revenueOf } from './finance-profit.ts'

db.function('finance_trade_ref', {deterministic:true}, (sub,id) => 'popxtv-'+createHash('sha256').update(String(sub)+':'+String(id)).digest('hex').slice(0,24))

const datasets = {
  orders: "SELECT o.orderId id,o.sub,o.createdAt,o.amountYuan amount,o.points,o.status,o.credited,o.creditedAt,o.outTradeNo ref,json_extract(p.quote,'$.basePoints') basePoints,json_extract(p.quote,'$.bonusPoints') bonusPoints,json_extract(p.quote,'$.policyRevision') policyRevision FROM orders o LEFT JOIN order_pricing p ON p.orderId=o.orderId",
  usage: "SELECT a.id,a.userId sub,a.createdAt,a.kind,a.model,a.status,a.points,a.settled,a.refunded,a.filmId,COALESCE(f.title,'独立素材') project,a.id ref FROM billable_usage a LEFT JOIN films f ON f.id=a.filmId",
  ledger: "SELECT id,sub,createdAt,kind,delta,balance,ref FROM credit_ledger",
  ai: "SELECT id,sub,createdAt,kind,model,CASE WHEN costKnown=0 THEN NULL ELSE yuan END yuan,inputTokens,outputTokens,cachedTokens,ref FROM llm_spend",
  exceptions: "SELECT o.orderId id,o.sub,o.createdAt,o.amountYuan amount,o.points,o.status,o.outTradeNo ref,CASE WHEN c.outcome='mismatch' THEN '订单信息不一致，已暂停入账' WHEN c.outcome='query_failed' THEN '上游查询失败，自动退避重试' WHEN o.status='paid' THEN '订单创建超过5分钟，已支付仍未到账' ELSE '待支付超过40分钟未关闭' END reason FROM orders o LEFT JOIN payment_checks c ON c.orderId=o.orderId WHERE o.credited=0 AND (c.outcome IN ('mismatch','query_failed') OR (o.status='paid' AND o.createdAt<:paidBefore) OR (o.status='pending' AND o.createdAt<:pendingBefore)) UNION ALL SELECT id,sub,createdAt,amount,0 points,'unknown' status,finance_trade_ref(sub,id) ref,'创建超过2分钟，结果待核对' reason FROM topup_requests WHERE state='started' AND createdAt<:createBefore",
} as const
export type FinanceTab = keyof typeof datasets
const columns: Record<FinanceTab, [string,string][]> = {
  orders: [['createdAt','创建时间'],['name','用户'],['sub','用户ID'],['id','订单号'],['ref','商户订单号'],['amount','订单金额（元）'],['points','锁定点数'],['basePoints','基础点数'],['bonusPoints','赠送点数'],['policyRevision','优惠版本'],['status','状态'],['creditedAt','到账时间']],
  usage: [['createdAt','任务创建时间'],['name','用户'],['sub','用户ID'],['id','任务ID'],['project','项目'],['filmId','项目ID'],['model','模型'],['kind','类型'],['status','状态'],['netPoints','净扣点'],['refunded','已退点']],
  ledger: [['createdAt','发生时间'],['name','用户'],['sub','用户ID'],['id','流水ID'],['kind','类型'],['delta','点数变动'],['balance','变动后余额'],['ref','关联记录']],
  ai: [['createdAt','发生时间'],['name','用户'],['sub','用户ID'],['id','记录ID'],['model','模型'],['kind','用途'],['inputTokens','输入Token'],['outputTokens','输出Token'],['cachedTokens','缓存Token'],['yuan','平台成本（元）'],['ref','关联记录']],
  exceptions: [['createdAt','创建时间'],['name','用户'],['sub','用户ID'],['id','订单或请求ID'],['ref','商户订单号'],['amount','订单金额（元）'],['status','状态'],['reason','待核对原因']],
}
const dateValue = (text: string | null, fallback: number) => {
  if (!text) return fallback
  const value=Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text)?text+'T00:00:00+08:00':text)
  if (!Number.isFinite(value)) throw Error('日期无效')
  return value
}
/**
 * @param allowedSubs 只看这些人（管理员的管理范围，`permOf(me).subs`）；`null` = 全站（超管）。
 *   2026-10-08 加：勾了「财务中心」的管理员只读、按范围筛（用户拍板）——
 *   明细（`where`）和顶上那排汇总（`userWhere`）两套条件**都**要加，只加一套就会出现
 *   「明细是他的人、汇总是全站」，那排数字正是最容易被拿去转述的。
 */
export function financeReport(query: URLSearchParams, allowedSubs: string[] | null = null) {
  const tab=query.get('tab')||'orders'
  if (!Object.hasOwn(datasets,tab)) throw Error('财务分类无效')
  const key=tab as FinanceTab, now=Date.now()
  const from=dateValue(query.get('from'),0),to=dateValue(query.get('to'),now)+ (query.get('to')?86400000:1)
  if(from>=to)throw Error('开始日期不能晚于结束日期')
  const page=Number(query.get('page')||1),size=Number(query.get('pageSize')||50)
  if(!Number.isSafeInteger(page)||page<1||![20,50,100].includes(size))throw Error('分页参数无效')
  const sub=query.get('sub')||'',user=(query.get('user')||'').trim()
  if([sub,user,query.get('q')||'',query.get('model')||'',query.get('filmId')||''].some(v=>v.length>200))throw Error('筛选条件过长')
  const params: Record<string,string|number>={from,to}
  const where=['r.createdAt>=:from','r.createdAt<:to']
  const userWhere=['1=1'],userParams:Record<string,string|number>={}
  if(allowedSubs!==null){
    const list=JSON.stringify(allowedSubs)
    where.push('r.sub IN (SELECT value FROM json_each(:allowedSubs))');params.allowedSubs=list
    userWhere.push('u.sub IN (SELECT value FROM json_each(:allowedSubs))');userParams.allowedSubs=list
  }
  if(sub){where.push('r.sub=:sub');params.sub=sub;userWhere.push('u.sub=:sub');userParams.sub=sub}
  if(user){where.push("(r.sub=:user OR u.username LIKE :userLike ESCAPE '!' OR u.name LIKE :userLike ESCAPE '!' OR u.nickname LIKE :userLike ESCAPE '!')");params.user=user;params.userLike='%'+user.replace(/[!%_]/g,'!$&')+'%';userWhere.push("(u.sub=:user OR u.username LIKE :userLike ESCAPE '!' OR u.name LIKE :userLike ESCAPE '!' OR u.nickname LIKE :userLike ESCAPE '!')");userParams.user=params.user;userParams.userLike=params.userLike}
  const search=query.get('q')?.trim();if(search){where.push("(r.id LIKE :search ESCAPE '!' OR r.ref LIKE :search ESCAPE '!')");params.search='%'+search.replace(/[!%_]/g,'!$&')+'%'}
  for(const field of ['model','filmId','status','kind']){
    const value=query.get(field);if(!value)continue
    const permitted=field==='model'?['usage','ai']:field==='filmId'?['usage']:field==='status'?['orders','usage','exceptions']:['usage','ledger','ai']
    if(!permitted.includes(tab))throw Error('当前分类不支持此筛选')
    if(field==='status'&&tab==='orders'&&value==='credited')where.push('r.credited=1')
    else{where.push('r.'+field+'=:'+field);params[field]=value;if(field==='status'&&tab==='orders')where.push('r.credited=0')}
  }
  let source: string=datasets[key]
  if(key==='exceptions'){
    // Inline server-owned thresholds, never user text.
    source=source.replaceAll(':paidBefore',String(now-300000)).replaceAll(':pendingBefore',String(now-2400000)).replaceAll(':createBefore',String(now-120000))
  }
  const base=' FROM ('+source+') r LEFT JOIN users u ON u.sub=r.sub WHERE '+where.join(' AND ')
  db.exec('SAVEPOINT finance_read')
  try {
    const total=Number(db.prepare('SELECT COUNT(*) n'+base).get(params)!.n)
    const exporting=query.get('format')==='csv'
    if(exporting&&total>10000)throw Error('单次最多导出10000条，请缩小筛选范围；未截断导出')
    const pages=Math.max(1,Math.ceil(total/size)),current=Math.min(page,pages)
    const rows=db.prepare("SELECT r.*,COALESCE(NULLIF(u.nickname,''),NULLIF(u.name,''),u.username,r.sub,'未知用户') name"+base+' ORDER BY r.createdAt DESC,r.id DESC,r.sub DESC LIMIT :limit OFFSET :offset').all({...params,limit:exporting?10000:size,offset:exporting?0:(current-1)*size})
    for(const r of rows){
      if(key==='usage')r.netPoints=r.settled&&!r.refunded?Number(r.points||0):0
      if(key==='orders'&&r.credited)r.status='credited'
      if(key==='exceptions'&&r.status==='unknown')r.ref='popxtv-'+createHash('sha256').update(r.sub+':'+r.id).digest('hex').slice(0,24)
    }
    const summaryExpr=key==='orders'?"COALESCE(SUM(CASE WHEN r.credited=1 THEN r.amount ELSE 0 END),0) paidYuan,COALESCE(SUM(CASE WHEN r.credited=1 THEN r.points ELSE 0 END),0) creditedPoints":key==='usage'?"COALESCE(SUM(CASE WHEN r.settled=1 AND r.refunded=0 THEN r.points ELSE 0 END),0) netPoints":key==='ledger'?"COALESCE(SUM(r.delta),0) delta":key==='ai'?"CASE WHEN COUNT(r.yuan)<COUNT(*) THEN NULL ELSE COALESCE(SUM(r.yuan),0) END aiYuan,COALESCE(SUM(r.inputTokens+r.outputTokens),0) tokens":"COALESCE(SUM(r.amount),0) reviewYuan"
    const summary=db.prepare('SELECT '+summaryExpr+base).get(params)
    const modelExpr=key==='usage'?"COALESCE(SUM(CASE WHEN r.settled=1 AND r.refunded=0 THEN r.points ELSE 0 END),0)":'CASE WHEN COUNT(r.yuan)<COUNT(*) THEN NULL ELSE COALESCE(SUM(r.yuan),0) END'
    const models=['usage','ai'].includes(key)?db.prepare('SELECT r.model,COUNT(*) calls,'+modelExpr+' value'+base+' GROUP BY r.model ORDER BY value DESC,r.model').all(params):[]
    const scope='SELECT u.sub FROM users u WHERE '+userWhere.join(' AND ')
    const periodParams={...userParams,from,to}
    const topups=db.prepare('SELECT COALESCE(SUM(amountYuan),0) yuan,COALESCE(SUM(points),0) points FROM orders WHERE sub IN ('+scope+') AND credited=1 AND creditedAt>=:from AND creditedAt<:to').get(periodParams)
    const cumulativeTopups=db.prepare('SELECT COALESCE(SUM(amountYuan),0) yuan FROM orders WHERE sub IN ('+scope+') AND credited=1').get(userParams)
    // Classify at the time of the call, not by today's model policy or user billing mode.
    // Legacy calls and auxiliary calls without a customer charge were platform-funded.
    const paidCall="COALESCE(json_extract(c.snapshot,'$.charge'),c.points>0,0)=1"
    const costs=db.prepare('SELECT CASE WHEN MIN(l.costKnown)=0 THEN NULL ELSE COALESCE(SUM(l.yuan),0) END yuan,CASE WHEN MIN(CASE WHEN '+paidCall+' THEN l.costKnown ELSE 1 END)=0 THEN NULL ELSE COALESCE(SUM(CASE WHEN '+paidCall+' THEN l.yuan ELSE 0 END),0) END paidYuan,CASE WHEN MIN(CASE WHEN '+paidCall+' THEN 1 ELSE l.costKnown END)=0 THEN NULL ELSE COALESCE(SUM(CASE WHEN '+paidCall+' THEN 0 ELSE l.yuan END),0) END freeYuan FROM llm_spend l LEFT JOIN agent_charges c ON c.spendId=l.id WHERE l.sub IN ('+scope+') AND l.createdAt>=:from AND l.createdAt<:to').get(periodParams)
    const ledger=db.prepare("SELECT COALESCE(SUM(CASE WHEN kind IN ('generation','agent_reserve','agent_settle') THEN -delta ELSE 0 END),0) charged,COALESCE(SUM(CASE WHEN kind IN ('refund','agent_release','agent_refund') THEN delta ELSE 0 END),0) refunded FROM credit_ledger WHERE sub IN ("+scope+') AND createdAt>=:from AND createdAt<:to').get(periodParams)
    const balance=db.prepare("SELECT COALESCE(SUM(credits),0) points,COUNT(*) users FROM users u WHERE billing='credits' AND "+userWhere.join(' AND ')).get(userParams)
    const usageSource=" FROM billable_usage WHERE userId IN ("+scope+") AND refunded=0 AND settled=1 AND kind IN ('image','video','agent')"
    const usage=db.prepare('SELECT COALESCE(SUM(points),0) points'+usageSource).get(userParams)!
    const periodUsage=db.prepare('SELECT COALESCE(SUM(points),0) points'+usageSource+' AND createdAt>=:from AND createdAt<:to').get(periodParams)!
    // This is the RMB equivalent of customer consumption, not upstream cost or cash revenue.
    const pointsPerYuan=effectivePointsPerYuan()
    for(const item of [usage,periodUsage])item.yuan=Number.isFinite(pointsPerYuan)&&pointsPerYuan>0?Number(item.points)/pointsPerYuan:null
    /*
     * 收入 = 用掉的点 × 该用户实付单价（2026-10-13 用户拍板，算法见 finance-profit.ts）。管理员按范围看得到收入；
     * 成本、毛利、进货价只给超管（allowedSubs === null）。上面 usage / periodUsage 那两份按汇率折的「创作消耗」不再上页面，
     * 字段留着是 check-finance 在验点数口径。
     */
    const everyone=allowedSubs===null&&!sub&&!user
    const profit=allowedSubs===null?profitOf(scope,userParams,periodParams,everyone):null
    const revenue=profit?{period:{yuan:profit.period.revenue,points:profit.period.revenuePoints},total:{yuan:profit.total.revenue,points:profit.total.revenuePoints}}:{period:revenueOf(scope,periodParams,true),total:revenueOf(scope,userParams,false)}
    return {tab:key,columns:columns[key],rows,total,page:current,pageSize:size,pages,summary,models,overview:{topups,cumulativeTopups,costs,ledger,balance,usage,periodUsage,revenue,...(profit?{profit}:{})},generatedAt:now}
  } finally {db.exec('RELEASE finance_read')}
}
export function financeCsv(report:ReturnType<typeof financeReport>){
  const cell=(value:unknown)=>{
    let s=String(value??'')
    if(typeof value!=='number'&&/^\s*[=+@-]/.test(s))s="'"+s
    return '"'+s.replaceAll('"','""')+'"'
  }
  const lines=[report.columns.map(([,label])=>label)]
  for(const row of report.rows)lines.push(report.columns.map(([field])=>field.endsWith('At')&&row[field]?new Date(Number(row[field])).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'}):row[field]) as any)
  return '\uFEFF'+lines.map(row=>row.map(cell).join(',')).join('\r\n')
}
