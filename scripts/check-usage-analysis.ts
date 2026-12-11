import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
process.env.DATA_DIR=mkdtempSync('/tmp/popxtv-usage-analysis-')
process.env.POINTS_PER_YUAN='8'
const {db,users,modelPrefs,canvasToolPrefs,agentPersonas}=await import('../src/db/index.ts')
const {usageAnalysis}=await import('../src/domain/usage-analysis.ts')
const at=Date.parse('2026-09-01T00:00:00+08:00'),end=at+3*86400000
const run=(params:Record<string,string>={},admin=true,allowed:string[]|null=null)=>usageAnalysis(new URLSearchParams({from:'2026-09-01',to:'2026-09-03',period:'day',...params}),null,admin,allowed)
try{
 for(const sub of ['one','two'])users.upsert({sub,username:sub,name:sub,picture:''},sub)
 const artifact=db.prepare('INSERT INTO artifacts(id,kind,variant,status,model,createdAt,updatedAt,userId,points,settled,refunded) VALUES (?,?,1,?,?,?,?,?,?,?,?)')
 for(const [id,kind,sub,time,points,settled,refunded] of [
  ['image','image','one',at,80,1,0],['video','video','one',end-1,120,1,0],
  ['refunded','image','one',at,800,1,1],['pending','video','one',at,800,0,0],
  ['old','image','one',at-1,800,1,0],['after','video','one',end,800,1,0],
  ['other','image','two',at,40,1,0],
 ] as const)artifact.run(id,kind,settled?'done':'running','shared-model',time,time,sub,points,settled,refunded)
 const spend=db.prepare("INSERT INTO llm_spend(id,sub,kind,model,yuan,inputTokens,outputTokens,cachedTokens,createdAt) VALUES (?,'one','agent','shared-model',?,100,20,50,?)")
 const charge=db.prepare("INSERT INTO agent_charges(id,sub,sessionId,assistant,model,state,reserved,points,snapshot,spendId,pid,createdAt,updatedAt) VALUES (?,'one','session','assistant','shared-model',?,0,?,?,?,1,?,?)")
 for(const [id,time,points,yuan,state] of [['paid',at,20,2.5,'settled'],['free',at,0,1.25,'settled'],['refund',at,80,10,'refunded'],['old',at-1,80,10,'settled'],['after',end,80,10,'settled']] as const){
  spend.run(id,yuan,time);charge.run(id,state,points,JSON.stringify({charge:points>0}),id,time,time)
 }
 const report=run({sub:'one'})
 assert.equal(report.summary.points,220);assert.equal(report.summary.consumptionYuan,27.5)
 assert.equal(report.models.length,3,'same model name stays separated by category')
 assert.deepEqual(Object.fromEntries(report.models.map(m=>[m.category,m.consumptionYuan])),{image:10,video:15,ai:2.5})
 for(const rows of [report.models,report.timeline,report.projects,report.users])assert.equal(rows.reduce((n,r)=>n+Number(r.consumptionYuan),0),27.5)
 for(const id of ['refunded','pending','refund','free'])assert.equal(report.rows.find(r=>r.id===id)!.consumptionYuan,0)
 assert.equal(report.rows.find(r=>r.id==='paid')!.assistant,'assistant')
 assert.equal(report.summary.inputTokens,300);assert.equal(report.summary.outputTokens,60);assert.equal(report.summary.cachedTokens,150)
 assert.equal(report.summary.yuan,13.75,'platform cost is independent of actual customer charge')
 const ai=run({sub:'one',category:'ai',model:'shared-model'})
 assert.equal(ai.models.length,1);assert.equal(ai.summary.consumptionYuan,2.5)
 assert.equal(run({sub:'one',assistant:'assistant'}).summary.consumptionYuan,2.5)
 assert.equal(run({sub:'one',from:'2026-09-02',to:'2026-09-02'}).summary.consumptionYuan,0)
 assert.equal(run({sub:'one',from:'2026-09-03',to:'2026-09-03'}).summary.consumptionYuan,15)
 assert.equal(run({sub:'one',period:'week'}).summary.consumptionYuan,27.5)
 assert.equal(run({sub:'one',period:'month'}).summary.consumptionYuan,27.5)
 assert.equal(run({},true,['one']).summary.consumptionYuan,27.5)
 assert.equal(run({sub:'two'},true,['one']).summary.consumptionYuan,0)
 const personal=usageAnalysis(new URLSearchParams({from:'2026-09-01',to:'2026-09-03',sub:'two'}),'one',false)
 assert.equal(personal.summary.consumptionYuan,27.5)
 for(const r of [personal.summary,...personal.rows,...personal.timeline,...personal.models,...personal.projects])assert.equal(r.yuan,undefined)
 db.prepare("INSERT INTO model_prefs(scene,modelId,nickname,updatedAt) VALUES ('image','shared-model','图片昵称',?),('video','shared-model','视频昵称',?)").run(at,at)
 agentPersonas.save([{id:'stable-assistant',name:'助手昵称',groupName:'default',model:'shared-model',wire:''}])
 db.prepare("INSERT INTO canvas_tool_prefs(grp,toolId,label,updatedAt) VALUES ('video','video-hd','高清昵称',?)").run(at)
 const {usageNames}=await import('../src/domain/usage-names.ts')
 assert.equal(usageNames().model('video','video-enhance'),'高清昵称')
 assert.equal(usageNames().model('video','ffmpeg'),'剪辑处理')
 const named=run({sub:'one'})
 assert.deepEqual(Object.fromEntries(named.models.map(r=>[r.category,r.label])),{image:'图片昵称',video:'视频昵称',ai:'助手昵称'})
 assert.equal(named.models[0]!.id,'shared-model','display names never replace filter identities')
 assert.equal(named.summary.points,report.summary.points,'renaming never changes consumption')
 db.prepare("UPDATE model_prefs SET nickname='新的图片昵称' WHERE scene='image'").run()
 assert.equal(run({sub:'one',category:'image'}).models[0]!.label,'新的图片昵称','admin rename visible on next report')
 process.env.POINTS_PER_YUAN='Infinity'
 assert.equal(run({sub:'one'}).summary.consumptionYuan,null)
 console.log('PASS: category consumption sums, RMB conversion, same-name model separation, paid/free/refunded assistant calls, date boundaries, scope isolation and private cost redaction')
}finally{db.close();rmSync(process.env.DATA_DIR!,{recursive:true,force:true})}
