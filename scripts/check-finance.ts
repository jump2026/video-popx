import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
process.env.DATA_DIR=mkdtempSync('/tmp/popxtv-finance-')
process.env.POINTS_PER_YUAN='8'
const {db,users,orders,creditTransaction}=await import('../src/db/index.ts')
const {usageAnalysis}=await import('../src/domain/usage-analysis.ts')
const {financeReport,financeCsv}=await import('../src/domain/finance.ts')
const at=Date.parse('2026-09-01T00:00:00+08:00')
const query=(data:Record<string,string|undefined>={})=>new URLSearchParams(Object.entries(data).flatMap(([k,v]):[string,string][]=>typeof v==='string'?[[k,v]]:[]))
try {
 users.upsert({sub:'f-one',username:'one',name:'财务甲',picture:''},'one')
 users.upsert({sub:'f-two',username:'two',name:'=SUM(1,2)',picture:''},'two')
 users.upsert({sub:'f-three',username:'literal_%',name:'百分号',picture:''},'literal_%')
 for(let i=0;i<65;i++){
   orders.create({orderId:'fin-'+String(i).padStart(3,'0'),outTradeNo:'external-'+i,sub:'f-one',amountYuan:300,points:2448,status:'pending',qrUrl:'https://private.invalid/payment'})
   db.prepare('UPDATE orders SET createdAt=?,updatedAt=? WHERE orderId=?').run(at+i,at+i,'fin-'+String(i).padStart(3,'0'))
 }
 creditTransaction(()=>orders.claimCredit('fin-000'),'f-one',2448,'topup','fin-000')
 db.prepare("UPDATE orders SET creditedAt=? WHERE orderId='fin-000'").run(at+100)
 orders.create({orderId:'second',outTradeNo:'external-second',sub:'f-two',amountYuan:1000,points:8320,status:'pending',qrUrl:'https://private.invalid/payment'})
 db.prepare("UPDATE orders SET status='paid',updatedAt=?,createdAt=? WHERE orderId='second'").run(at,at)
 const first=financeReport(query({tab:'orders',pageSize:'20'}))
 assert.equal(financeReport(query({tab:'orders',status:'credited'})).total,1);assert.equal(financeReport(query({tab:'orders',status:'pending'})).total,64)
 assert.equal(first.total,66);assert.equal(first.rows.length,20);assert.equal(first.pages,4);assert.equal(first.summary!.paidYuan,300)
 assert.ok(!JSON.stringify(first).includes('private.invalid'))
 const second=financeReport(query({tab:'orders',pageSize:'20',page:'2'}))
 assert.ok(!second.rows.some(r=>first.rows.some(x=>x.id===r.id)))
 assert.equal(financeReport(query({tab:'orders',pageSize:'100'})).rows.length,66)
 assert.equal(financeReport(query({tab:'orders',page:'999'})).page,2)
 assert.equal(financeReport(query({tab:'orders',user:'财务甲'})).total,65)
 assert.equal(financeReport(query({tab:'orders',sub:'f-two'})).total,1)
 assert.equal(financeReport(query({tab:'orders',user:'_%'})).total,0)
 assert.equal(financeReport(query({tab:'orders',q:"' OR 1=1 --"})).total,0)
 const window=financeReport(query({from:'2026-09-01',to:'2026-09-01'}))
 assert.equal(window.total,66);assert.equal(window.overview.topups!.yuan,300)
 assert.equal(financeReport(query({from:'2026-09-02',to:'2026-09-02'})).total,0)
 assert.equal(financeReport(query({sub:'missing'})).overview.balance!.points,0)
 const insert=db.prepare("INSERT INTO artifacts(id,kind,variant,status,model,createdAt,updatedAt,userId,points,settled,refunded) VALUES (?,'image',1,'done',?,?,?, ?,?,1,?)")
 for(let i=0;i<55;i++)insert.run('task-'+i,i%2?'a':'b',at,at,'f-one',2,i===0?1:0)
 insert.run('other-task','c',at,at,'f-two',99,0)
 assert.equal(financeReport(query({sub:'f-one',from:'2026-09-02',to:'2026-09-02'})).overview.usage!.points,108)
 assert.equal(financeReport(query({sub:'f-two'})).overview.usage!.points,99)
 assert.equal(financeReport(query({sub:'missing'})).overview.usage!.points,0)
 const scopedAnalysis=usageAnalysis(new URLSearchParams(),null,true,['f-one'])
 assert.equal(scopedAnalysis.total,55)
 assert.ok(scopedAnalysis.choices.users.every(u=>u.id==='f-one'))
 assert.equal(usageAnalysis(new URLSearchParams({sub:'f-two'}),null,true,['f-one']).total,0)
 assert.equal(usageAnalysis(new URLSearchParams(),null,true,[]).total,0)
 const usage=financeReport(query({tab:'usage',sub:'f-one',pageSize:'20'}))
 assert.equal(usage.total,55);assert.equal(usage.summary!.netPoints,108);assert.equal(usage.models.reduce((n,m)=>n+Number(m.value),0),108)
 assert.equal(financeReport(query({tab:'usage',sub:'f-one',model:'a'})).summary!.netPoints,54)
 db.prepare("INSERT INTO llm_spend(id,sub,kind,model,yuan,inputTokens,outputTokens,cachedTokens,createdAt) VALUES ('cost','f-one','agent','ai-test',1.25,100,20,50,?)").run(at)
 const ai=financeReport(query({tab:'ai',sub:'f-one'}));assert.equal(ai.summary!.aiYuan,1.25);assert.equal(ai.models[0]!.value,1.25)
 users.addCredits('f-one',-20,'generation','task-fin');users.addCredits('f-one',20,'refund','task-fin')
 const ledger=financeReport(query({tab:'ledger',sub:'f-one',kind:'refund'}));assert.equal(ledger.total,1);assert.equal(ledger.summary!.delta,20)
 db.prepare("INSERT INTO topup_requests VALUES ('f-one','unknown-request',300,'started',NULL,?)").run(at)
 const exceptions=financeReport(query({tab:'exceptions'}))
 assert.equal(exceptions.total,66);assert.equal(financeReport(query({tab:'exceptions',status:'paid'})).rows[0]!.reason,'订单创建超过5分钟，已支付仍未到账')
 const unknown=financeReport(query({tab:'exceptions',status:'unknown'}));assert.equal(unknown.total,1);assert.match(String(unknown.rows[0]!.ref),/^popxtv-[a-f0-9]{24}$/)
 assert.equal(financeReport(query({tab:'exceptions',q:String(unknown.rows[0]!.ref)})).total,1)
 const csv=financeCsv(financeReport(query({tab:'orders',format:'csv',pageSize:'20'})))
 assert.equal(csv.split('\r\n').length,67);assert.ok(csv.includes("'=SUM(1,2)"));assert.ok(csv.includes('2026-09-01 00:00:00'));assert.ok(!csv.includes('private.invalid'))
 // Overview pairs period and lifetime amounts, independently of list-only filters.
 users.upsert({sub:'overview',username:'overview',name:'概览验收',picture:''},'overview')
 const before=at-1,end=at+86400000
 for(const [id,yuan,creditedAt] of [['old',100,before],['period',200,at],['end',50,end]] as const){
   orders.create({orderId:'overview-'+id,outTradeNo:'overview-'+id,sub:'overview',amountYuan:yuan,points:yuan*8,status:'pending',qrUrl:''})
   db.prepare('UPDATE orders SET credited=1,creditedAt=?,createdAt=? WHERE orderId=?').run(creditedAt,before,'overview-'+id)
 }
 for(const [id,time,points,refund] of [['old',before,80,0],['period',at,16,0],['end',end,24,0],['refund',at,800,1]] as const)insert.run('overview-'+id,'a',time,time,'overview',points,refund)
 insert.run('overview-pending','a',at,at,'overview',800,0)
 db.prepare("UPDATE artifacts SET settled=0,status='running' WHERE id='overview-pending'").run()
 const spend=db.prepare("INSERT INTO llm_spend(id,sub,kind,model,yuan,createdAt) VALUES (?,'overview','agent','ai-test',?,?)")
 const charge=db.prepare("INSERT INTO agent_charges(id,sub,sessionId,assistant,model,state,reserved,points,snapshot,spendId,pid,createdAt,updatedAt) VALUES (?,'overview','session','assistant','ai-test','settled',0,?,?,?,?,?,?)")
 for(const [id,time,yuan,points,paid] of [['paid',at,1.25,10,true],['free',at,0.5,0,false],['shortfall',at,0.25,0,true],['old',before,2,16,true],['end',end,3,24,true]] as const){
   spend.run('overview-cost-'+id,yuan,time)
   charge.run('overview-agent-'+id,points,JSON.stringify({charge:paid,policy:{chargeEnabled:true},pointsPerYuan:8}),'overview-cost-'+id,process.pid,time,time)
 }
 spend.run('overview-legacy',0.75,at)
 const overviewQuery={sub:'overview',from:'2026-09-01',to:'2026-09-01'}
 const overview=financeReport(query(overviewQuery)).overview
 assert.equal(overview.topups!.yuan,200);assert.equal(overview.cumulativeTopups!.yuan,350)
 assert.equal(overview.periodUsage.yuan,3.25);assert.equal(overview.usage.yuan,21.25)
 assert.equal(overview.costs!.yuan,2.75);assert.equal(overview.costs!.paidYuan,1.5);assert.equal(overview.costs!.freeYuan,1.25)
 const later=financeReport(query({...overviewQuery,from:'2026-09-02',to:'2026-09-02'})).overview
 assert.equal(later.topups!.yuan,50);assert.equal(later.periodUsage.yuan,6)
 assert.deepEqual(later.cumulativeTopups,overview.cumulativeTopups);assert.deepEqual(later.usage,overview.usage);assert.deepEqual(later.balance,overview.balance)
 assert.deepEqual(financeReport(query({...overviewQuery,tab:'usage',q:'no-matching-task',model:'missing'})).overview,overview)
 assert.deepEqual(financeReport(query({user:'概览验收',from:'2026-09-01',to:'2026-09-01'})).overview,overview)
 const all=financeReport(query({sub:'overview'})).overview
 assert.equal(all.topups!.yuan,all.cumulativeTopups!.yuan);assert.equal(all.periodUsage.yuan,all.usage.yuan)
 const empty=financeReport(query({sub:'missing'})).overview
 assert.equal(empty.periodUsage.yuan,0);assert.equal(empty.cumulativeTopups!.yuan,0);assert.equal(empty.costs!.paidYuan,0);assert.equal(empty.costs!.freeYuan,0)
 process.env.POINTS_PER_YUAN='Infinity'
 assert.equal(financeReport(query(overviewQuery)).overview.periodUsage.yuan,null)
 process.env.POINTS_PER_YUAN='8'
 for(const bad of [{page:'0'},{page:'NaN'},{pageSize:'21'},{tab:'secrets'},{from:'bad'},{from:'2026-09-02',to:'2026-09-01'},{tab:'ledger',model:'a'}])assert.throws(()=>financeReport(query(bad)))
 db.exec('BEGIN')
 const mass=db.prepare("INSERT INTO credit_ledger(id,sub,kind,ref,delta,balance,createdAt) VALUES (?,'f-three','adjustment','',1,1,?)")
 for(let i=0;i<10001;i++)mass.run('mass-'+i,at)
 db.exec('COMMIT')
 assert.throws(()=>financeReport(query({tab:'ledger',sub:'f-three',format:'csv'})),/10000/)
 console.log('✓ 财务中心：人民币期间/累计配对、到账时间边界、已退款/未结算排除、历史免费/付费成本、零扣款付费调用、未知汇率、用户隔离、分页、异常与CSV安全；真实支付0')
}finally{db.close();rmSync(process.env.DATA_DIR!,{recursive:true,force:true})}
