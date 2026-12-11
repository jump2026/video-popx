import { randomUUID, createHash } from 'node:crypto'
import { db, orders, creditTransaction } from '../db/index.ts'
import { getOrder } from './openpay.ts'
const inflight=new Map<string,Promise<ReturnType<typeof orders.get>>>()
function audit(kind:string,actor:string,ref:string,payload:unknown){db.prepare('INSERT INTO finance_audit VALUES (?,?,?,?,?,?)').run(randomUUID(),kind,actor,ref,JSON.stringify(payload),Date.now())}
export function syncPayment(orderId:string,actor='system'){
 const existing=inflight.get(orderId);if(existing)return existing
 const task=(async()=>{
  const local=orders.get(orderId);if(!local||local.credited)return local
  const now=Date.now()
  try{
   const remote=await getOrder(orderId)
   if(remote.orderId!==orderId||(remote.outTradeNo&&remote.outTradeNo!==local.outTradeNo)||(remote.amount!=null&&(!Number.isFinite(remote.amount)||Math.round(remote.amount*100)!==Math.round(local.amountYuan*100)))||!['pending','paid','credited','failed'].includes(remote.status))throw Error('mismatch')
   if(remote.status==='credited'&&remote.credited!==true)throw Error('mismatch')
   let credited=false
   if(remote.credited===true){
    credited=creditTransaction(()=>{
     const claimed=orders.claimCredit(orderId)
     const at=remote.creditedAt?Date.parse(remote.creditedAt):NaN
     if(claimed&&Number.isFinite(at)&&at>=local.createdAt&&at<=Date.now()+60000)db.prepare('UPDATE orders SET creditedAt=? WHERE orderId=?').run(at,orderId)
     return claimed
    },local.sub,local.points,'topup',orderId)
   }else if(remote.status!==local.status)orders.setStatus(orderId,remote.status)
   const outcome=remote.credited===true?'credited':remote.status
   db.prepare('INSERT INTO payment_checks VALUES (?,?,?,?,?) ON CONFLICT(orderId) DO UPDATE SET lastCheckedAt=excluded.lastCheckedAt,nextAt=excluded.nextAt,failures=0,outcome=excluded.outcome').run(orderId,now,now+(outcome==='failed'?86400000:Date.now()-local.createdAt>2400000?300000:4000),0,outcome)
   if(credited||remote.status!==local.status)audit('reconcile',actor,orderId,{outcome,credited,points:credited?local.points:0})
   return orders.get(orderId)
  }catch(e){
   const prior=db.prepare('SELECT failures,outcome FROM payment_checks WHERE orderId=?').get(orderId),failures=Number(prior?.failures||0)+1
   const outcome=e instanceof Error&&e.message==='mismatch'?'mismatch':'query_failed'
   db.prepare('INSERT INTO payment_checks VALUES (?,?,?,?,?) ON CONFLICT(orderId) DO UPDATE SET lastCheckedAt=excluded.lastCheckedAt,nextAt=excluded.nextAt,failures=excluded.failures,outcome=excluded.outcome').run(orderId,now,now+Math.min(3600000,15000*2**Math.min(failures,8)),failures,outcome)
   if(prior?.outcome!==outcome)audit('reconcile',actor,orderId,{outcome,credited:false})
   throw Error(outcome==='mismatch'?'支付订单信息不一致，已暂停自动入账，请核对':'暂时无法核对支付状态，将自动重试')
  }
 })()
 inflight.set(orderId,task);task.finally(()=>inflight.delete(orderId)).catch(()=>{});return task
}
export function reconciliationStatus(){
 const state=db.prepare('SELECT lastRunAt,checked,credited,unknown,errors,leaseUntil FROM payment_reconcile WHERE id=1').get() as unknown as {lastRunAt:number;checked:number;credited:number;unknown:number;errors:number;leaseUntil:number}
 return {...state,running:Number(state.leaseUntil)>Date.now(),capabilities:{queryOrders:true,cashRefund:false,lookupByTradeNo:false},recent:db.prepare("SELECT kind,actor,ref,payload,createdAt FROM finance_audit ORDER BY createdAt DESC LIMIT 30").all().map(r=>({...r,payload:JSON.parse(String(r.payload))}))}
}
export async function reconcilePayments(actor='system',force=false){
 const lease=randomUUID(),now=Date.now()
 const got=db.prepare('UPDATE payment_reconcile SET lease=?,leaseUntil=? WHERE id=1 AND leaseUntil<=?').run(lease,now+600000,now)
 if(!got.changes)return {started:false,...reconciliationStatus()}
 let checked=0,credited=0,errors=0
 try{
  // Repair local request mapping only; a missing upstream order ID never causes another POST.
  const pending=db.prepare("SELECT r.*,q.quote FROM topup_requests r LEFT JOIN topup_quotes q ON q.sub=r.sub AND q.requestId=r.id WHERE r.state='started' ORDER BY r.createdAt").all()
  for(const r of pending){
   const trade='popxtv-'+createHash('sha256').update(String(r.sub)+':'+String(r.id)).digest('hex').slice(0,24)
   const order=db.prepare('SELECT orderId FROM orders WHERE sub=? AND outTradeNo=?').get(r.sub,trade)
   if(order){
    db.exec('SAVEPOINT repair_topup')
    try{if(r.quote)db.prepare('INSERT OR IGNORE INTO order_pricing VALUES (?,?,?)').run(order.orderId,r.quote,Date.now());db.prepare("UPDATE topup_requests SET state='created',orderId=? WHERE sub=? AND id=?").run(order.orderId,r.sub,r.id);db.exec('RELEASE repair_topup')}
    catch(e){db.exec('ROLLBACK TO repair_topup');db.exec('RELEASE repair_topup');throw e}
    audit('reconcile',actor,String(order.orderId),{outcome:'request_recovered',credited:false})
   }
  }
  const batch=db.prepare("SELECT o.orderId FROM orders o LEFT JOIN payment_checks c ON c.orderId=o.orderId WHERE o.credited=0 AND (?=1 OR COALESCE(c.nextAt,0)<=?) ORDER BY COALESCE(c.lastCheckedAt,0),o.createdAt LIMIT 20").all(force?1:0,Date.now())
  // At most 20*15 seconds; lease stays valid for the entire batch, including slow networks.
  for(const row of batch){
   checked++
   try{const result=await syncPayment(String(row.orderId),actor);if(result?.credited)credited++}catch{errors++}
  }
  const unknown=Number(db.prepare("SELECT COUNT(*) n FROM topup_requests WHERE state='started' AND createdAt<?").get(Date.now()-120000)!.n)
  db.prepare('UPDATE payment_reconcile SET lastRunAt=?,checked=?,credited=?,unknown=?,errors=? WHERE id=1 AND lease=?').run(Date.now(),checked,credited,unknown,errors,lease)
  if(actor!=='system')audit('reconcile_batch',actor,'batch',{checked,credited,unknown,errors})
  return {started:true,...reconciliationStatus()}
 } finally {db.prepare("UPDATE payment_reconcile SET lease='',leaseUntil=0 WHERE id=1 AND lease=?").run(lease)}
}
