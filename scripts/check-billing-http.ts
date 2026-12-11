import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {createServer} from 'node:net'
const probe=createServer().listen(0,'127.0.0.1');await once(probe,'listening');const port=(probe.address() as any).port;await new Promise<void>(r=>probe.close(()=>r()))
const dir=mkdtempSync('/tmp/popxtv-hell-ui-billing-'),base='http://127.0.0.1:'+port
const child=spawn(process.execPath,['scripts/hell-fault-server.ts'],{env:{...process.env,BILLING_FAKE_PAY:'1',TOPUP_BONUS_TIERS:'[{"minYuan":300,"bonusPercent":2},{"minYuan":1000,"bonusPercent":4},{"minYuan":3000,"bonusPercent":6}]',DATA_DIR:dir,PORT:String(port),HOST:'127.0.0.1'},stdio:'ignore'})
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{}await new Promise(r=>setTimeout(r,100))}
 const fixture=JSON.parse(readFileSync(dir+'/fixture.json','utf8')),headers={cookie:'pop_sid='+fixture.cookie,'content-type':'application/json'}
 const request=(path:string,body?:unknown)=>fetch(base+path,{headers,method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{})})
 assert.equal((await fetch(base+'/api/billing')).status,401)
 const store=new DatabaseSync(dir+'/popxtv.db')
 store.prepare('INSERT INTO users(sub,username,name,createdAt,lastLoginAt) VALUES (?,?,?,?,?)').run('ordinary','ordinary','普通用户',Date.now(),Date.now())
 store.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run('ordinary-cookie','ordinary',Date.now(),Date.now()+60000)
 store.close()
 const adminStore=new DatabaseSync(dir+'/popxtv.db')
 adminStore.prepare("INSERT INTO admins(sub,pages,scope,grantedAt) VALUES ('ordinary','people','all',?)").run(Date.now())
 adminStore.close()
 const stranger={cookie:'pop_sid=ordinary-cookie'}
 // 10-13 起有「成员」页的管理员看数据和超管一样（含超管自己的账单），见 perm.ts canViewData；没给财务页照样进不了财务
 assert.equal((await fetch(base+'/api/members/ui-test/billing',{headers:stranger})).status,200)
 assert.equal((await fetch(base+'/api/admin/finance',{headers:stranger})).status,403)
 assert.equal((await fetch(base+'/api/admin/finance?format=csv',{headers:stranger})).status,403)
 assert.equal((await fetch(base+'/api/admin/finance')).status,401)
 const financial=await request('/api/admin/finance?tab=orders&pageSize=20');assert.equal(financial.status,200)
 assert.equal((await request('/api/admin/finance?tab=bad')).status,400)

 const own=await (await fetch(base+'/api/billing?sub=ui-test',{headers:stranger})).json() as any
 assert.equal(own.orders.length,0);assert.equal(own.llm,undefined)
 for(const [amount,points,bonusPercent] of [[100,800,0],[299,2392,0],[300,2448,2],[999,8151.84,2],[1000,8320,4],[2999,24951.68,4],[3000,25440,6],[5000,42400,6]]){
   const quote=await (await request('/api/topup-quote?amount='+amount)).json() as any
   assert.equal(quote.points,points);assert.equal(quote.bonusPercent,bonusPercent)
 }
 const body={amount:3000,requestId:'payment-stable-id'}
 const first=await request('/api/topup',body);assert.equal(first.status,200);const order=await first.json() as any
 const replay=await request('/api/topup',body);assert.equal((await replay.json() as any).orderId,order.orderId)
 assert.equal((await request('/api/topup',{...body,amount:200})).status,409)
 await Promise.all([request('/api/topup/'+order.orderId),request('/api/topup/'+order.orderId)])
 const billing=await (await request('/api/billing')).json() as any
 assert.equal(billing.balance,25440);assert.equal(order.points,25440);assert.equal(billing.orders.length,1);assert.equal(billing.ledger.filter((r:any)=>r.kind==='topup').length,1)
 assert.equal(readFileSync(dir+'/fake-pay.jsonl','utf8').trim().split('\n').length,1)
 const paidFinance=await (await request('/api/admin/finance?tab=orders')).json() as any
 assert.equal(paidFinance.total,1);assert.equal(paidFinance.summary.paidYuan,3000);assert.equal(paidFinance.rows[0].points,25440);assert.equal(paidFinance.rows[0].qrUrl,undefined)
 assert.ok((await (await request('/api/admin/finance?tab=orders&format=csv')).text()).includes(order.orderId))

 const download=await request('/api/billing?format=csv&tab=orders');assert.equal(download.status,200);assert.ok(download.headers.get('content-type')?.includes('text/csv'));assert.ok((await download.text()).includes(order.orderId))
 assert.equal((await fetch(base+'/api/members/ui-test/billing?format=csv',{headers:stranger})).status,200)
 const privateCsv=await fetch(base+'/api/billing?format=csv&tab=orders&sub=ui-test',{headers:stranger});assert.ok(!(await privateCsv.text()).includes(order.orderId))
 assert.equal((await request('/api/billing?format=csv&tab=bad')).status,400)
 assert.equal((await fetch(base+'/api/admin/finance/promotion',{headers:stranger})).status,403)
 assert.equal((await fetch(base+'/api/admin/finance/promotion',{method:'PUT',headers:{...stranger,'content-type':'application/json'},body:'{}'})).status,403)
 assert.equal((await fetch(base+'/api/admin/finance/reconcile',{method:'POST',headers:stranger})).status,403)
 const policy=await (await request('/api/admin/finance/promotion')).json() as any
 const update={revision:policy.revision,enabled:true,rules:[{minYuan:300,bonusPercent:10}],requestId:'http-policy-change'}
 const save=()=>fetch(base+'/api/admin/finance/promotion',{method:'PUT',headers,body:JSON.stringify(update)})
 assert.equal((await save()).status,200);assert.equal((await (await save()).json() as any).revision,1)
 assert.equal((await (await request('/api/topup-quote?amount=3000')).json() as any).points,26400)
 assert.equal((await request('/api/topup',{amount:3000,requestId:'stale-quote-new',policyRevision:0})).status,409)
 const old=await (await request('/api/topup',body)).json() as any;assert.equal(old.points,25440)
 const financeAfter=await (await request('/api/admin/finance?tab=orders')).json() as any
 assert.equal(financeAfter.rows[0].bonusPoints,1440);assert.equal(financeAfter.rows[0].basePoints,24000);assert.equal(financeAfter.rows[0].policyRevision,0)
 assert.equal((await fetch(base+'/api/admin/finance/promotion',{method:'PUT',headers,body:JSON.stringify({...update,requestId:'stale-http-policy'})})).status,409)
 const preview=await request('/api/admin/finance/promotion/preview',{enabled:false,rules:update.rules,amount:3000});assert.equal((await preview.json() as any).points,24000)
 assert.equal((await (await request('/api/topup-quote?amount=3000')).json() as any).points,26400)
 const reconcile=await (await request('/api/admin/finance/reconcile',{})).json() as any;assert.equal(reconcile.accepted,true);assert.equal(reconcile.capabilities.cashRefund,false)

 assert.equal((await request('/api/billing?from=invalid')).status,400)
 assert.equal((await request('/api/topup-quote?amount=10001')).status,400)
 console.log('✓ 模拟支付HTTP：阶梯赠点边界、3000元到账25440点、相同身份只下一单、金额冲突拦截、重复补偿只到账一次、账单与余额一致；真实付款0')
}finally{const done=once(child,'exit');child.kill('SIGKILL');await done;rmSync(dir,{recursive:true,force:true})}
