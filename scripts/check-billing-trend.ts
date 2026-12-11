import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
process.env.DATA_DIR=mkdtempSync('/tmp/popxtv-billing-trend-')
const {db,users}=await import('../src/db/index.ts')
const {billingReport}=await import('../src/domain/billing.ts')
try{
 users.upsert({sub:'trend',username:'trend',name:'Trend',picture:''},'trend')
 const insert=db.prepare("INSERT INTO artifacts(id,variant,userId,kind,model,status,createdAt,updatedAt,points,settled,refunded) VALUES (?,1,'trend',?,?,?, ?,?, ?,?,?)")
 const at=Date.parse('2026-09-01T00:00:00+08:00')
 for(let i=0;i<65;i++)insert.run('item-'+i,i%2?'video':'image',i%2?'video-model':'image-model',i%2?'done':'completed',at,at,1.25,1,0)
 insert.run('refunded','video','video-model','done',at,at,999,1,1)
 insert.run('unsettled','image','image-model','running',at,at,999,0,0)
 insert.run('before','image','image-model','completed',at-1,at-1,10,1,0)
 const run=(extra:Record<string,string>={})=>billingReport('trend',new URLSearchParams({from:'2026-09-01T00:00:00+08:00',to:'2026-09-01T00:00:00+08:00',...extra}))
 const report=run()
 assert.equal(report.usage.length,50)
 assert.equal(report.dailyModels.reduce((n,r)=>n+Number(r.points),0),81.25,'all matching records, not just current page')
 assert.equal(report.daily.reduce((n,r)=>n+Number(r.points),0),81.25)
 assert.equal(run({status:'done'}).counts.usage,66,'completed and done both satisfy completed filter')
 assert.equal(run({model:'image-model'}).dailyModels.reduce((n,r)=>n+Number(r.points),0),41.25)
 assert.equal(billingReport('trend',new URLSearchParams()).dailyModels.reduce((n,r)=>n+Number(r.points),0),91.25,'all time includes earlier records')
 console.log('PASS: model stacks match full net consumption, date boundaries, all-time and completed filters; refunded/unsettled charges excluded')
}finally{db.close();rmSync(process.env.DATA_DIR!,{recursive:true,force:true})}
