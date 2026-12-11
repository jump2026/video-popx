import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
process.env.DATA_DIR=mkdtempSync('/tmp/popxtv-pay-ops-')
process.env.POINTS_PER_YUAN='8'
process.env.POPX_OPEN_PAY_CLIENT_ID='simulation'
process.env.POPX_OPEN_PAY_CLIENT_SECRET='simulation'
process.env.POPX_OPEN_PAY_BASE_URL='https://simulation.invalid/pay'
process.env.TOPUP_BONUS_TIERS='[{"minYuan":300,"bonusPercent":2},{"minYuan":1000,"bonusPercent":4},{"minYuan":3000,"bonusPercent":6}]'
const {db,users,orders}=await import('../src/db/index.ts')
const {bonusPolicy,saveBonusPolicy}=await import('../src/domain/finance-policy.ts')
const {topupQuote}=await import('../src/domain/topup-pricing.ts')
const {syncPayment,reconcilePayments,reconciliationStatus}=await import('../src/pay/reconcile.ts')
const calls:string[]=[]
const originalFetch=globalThis.fetch
let failed=true
const fetcher:typeof fetch=async(input,init)=>{
 assert.ok(!init?.method||init.method==='GET','Reconciliation never creates payments')
 const id=decodeURIComponent(String(input).split('/').at(-1)!);calls.push(id)
 await new Promise(r=>setTimeout(r,10))
 if(id==='network'&&failed)throw Error('simulated network loss')
 return Response.json({orderId:id,amount:id==='wrong'?999:300,status:id==='pending'?'paid':'credited',credited:!['pending','contradiction'].includes(id)})
}
globalThis.fetch=fetcher
try{
 users.upsert({sub:'payer',username:'payer',name:'payer',picture:''},'payer')
 assert.equal(topupQuote(3000).points,25440)
 const input={revision:0,enabled:true,rules:[{minYuan:300,bonusPercent:3}],requestId:'policy-operation-1'}
 const saved=saveBonusPolicy(input,'admin');assert.equal(saved.revision,1);assert.equal(topupQuote(300).points,2472)
 assert.equal(saveBonusPolicy(input,'admin').revision,1)
 assert.throws(()=>saveBonusPolicy({...input,enabled:false},'admin'),/冲突/)
 assert.throws(()=>saveBonusPolicy({...input,requestId:'policy-operation-2'},'admin'),/版本/)
 assert.throws(()=>saveBonusPolicy({revision:1,enabled:true,rules:[{minYuan:300,bonusPercent:5},{minYuan:1000,bonusPercent:2}],requestId:'policy-operation-3'},'admin'))
 saveBonusPolicy({revision:1,enabled:false,rules:saved.rules,requestId:'policy-operation-4'},'admin');assert.equal(topupQuote(300).points,2400)
 for(const id of ['old-failed','wrong','network','pending','contradiction']){
  orders.create({orderId:id,outTradeNo:'trade-'+id,sub:'payer',amountYuan:300,points:2448,status:'failed',qrUrl:''})
  db.prepare('UPDATE orders SET createdAt=? WHERE orderId=?').run(Date.now()-86400000,id)
 }
 await Promise.all([syncPayment('old-failed'),syncPayment('old-failed')]);assert.equal(calls.filter(x=>x==='old-failed').length,1);assert.equal(users.get('payer')!.credits,2448)
 await syncPayment('old-failed');assert.equal(users.get('payer')!.credits,2448)
 const trade='popxtv-'+createHash('sha256').update('payer:known-request').digest('hex').slice(0,24)
 orders.create({orderId:'known',outTradeNo:trade,sub:'payer',amountYuan:300,points:2448,status:'pending',qrUrl:''})
 db.prepare("INSERT INTO topup_requests VALUES ('payer','known-request',300,'started',NULL,?)").run(Date.now()-300000)
 db.prepare("INSERT INTO topup_quotes VALUES ('payer','known-request',?,?)").run(JSON.stringify({points:2448,basePoints:2400,bonusPoints:48,policyRevision:0}),Date.now())
 db.prepare("INSERT INTO topup_requests VALUES ('payer','unknown-request',300,'started',NULL,?)").run(Date.now()-300000)
 const results=await Promise.all([reconcilePayments('admin',true),reconcilePayments('admin',true)])
 assert.ok(results.some(r=>r.started===false));assert.equal(users.get('payer')!.credits,4896)
 assert.equal(orders.get('contradiction')!.credited,0);assert.equal(orders.get('wrong')!.credited,0);assert.equal(orders.get('network')!.credited,0);assert.equal(orders.get('pending')!.credited,0)
 assert.equal(orders.get('pending')!.status,'paid')
 assert.equal(db.prepare("SELECT outcome FROM payment_checks WHERE orderId='wrong'").get()!.outcome,'mismatch')
 assert.equal(db.prepare("SELECT state FROM topup_requests WHERE id='known-request'").get()!.state,'created')
 assert.equal(JSON.parse(String(db.prepare("SELECT quote FROM order_pricing WHERE orderId='known'").get()!.quote)).bonusPoints,48)
 assert.equal(reconciliationStatus().unknown,1);assert.equal(reconciliationStatus().capabilities.cashRefund,false)
 assert.ok(!calls.includes('unknown-request'))
 const count=calls.length;await reconcilePayments();assert.equal(calls.length,count,'Backoff suppresses immediate retries')
 failed=false;await syncPayment('network');assert.equal(users.get('payer')!.credits,7344)
 db.prepare("UPDATE payment_reconcile SET lease='expired',leaseUntil=? WHERE id=1").run(Date.now()-1)
 await reconcilePayments();assert.equal(reconciliationStatus().running,false)
 assert.equal(db.prepare("SELECT COUNT(*) n FROM credit_ledger WHERE kind='topup'").get()!.n,3)
 assert.equal(bonusPolicy().revision,2)
 console.log('✓ 优惠版本/幂等/停用、旧失败订单补账、并发只入一次、金额不匹配拦截、网络退避、租约恢复、未知订单不重下、报价快照；真实支付0')
}finally{globalThis.fetch=originalFetch;db.close();rmSync(process.env.DATA_DIR!,{recursive:true,force:true})}
