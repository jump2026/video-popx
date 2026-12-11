import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
const dir=mkdtempSync('/tmp/popxtv-complete-read-');process.env.DATA_DIR=dir
process.env.LLM_API_KEY='local-only';process.env.LLM_MODEL='gpt-6-astra';process.env.LLM_AGENTS='佩姬:gpt-6-astra';process.env.LLM_AGENT_GROUP='auto';process.env.POINT_COST_YUAN='.01'
const {completeReadResult,readResultBudget}=await import('../src/domain/agent-read-result.ts')
const {estimateContextTokens}=await import('../src/domain/agent-compaction.ts')
const {db,users,films,nodes,agentSessions,agentMessages}=await import('../src/db/index.ts')
const {runAgent}=await import('../src/domain/agent.ts')
const {cacheDiagnostics}=await import('../src/gateway/llm-cache-diagnostics.ts')
const nativeFetch=globalThis.fetch
try{
 const value={卡:Array.from({length:7},(_,i)=>({id:'card-'+i,参数:{prompt:('第'+i+'镜🌸舞蹈\n').repeat(900)}}))}
 assert.equal(completeReadResult(value,200_000),value)
 assert.equal(completeReadResult(value,readResultBudget(500_000,16_000,35_000,1,6)),value,'Mixed batch must not unnecessarily split a 50k character read')
 let cursor:unknown=null,joined='',pages=0,firstCursor:unknown
 do{const page=completeReadResult(value,1800,cursor);assert.equal(page.分段读取,true)
  assert.ok(estimateContextTokens(JSON.stringify(page))<=1800,'Complete wrapper fits budget')
  assert.equal(page.起点,joined.length);joined+=page.原文片段;cursor=page.cursor;firstCursor??=cursor;pages++
  assert.ok(pages<400)
 }while(cursor)
 assert.deepEqual(JSON.parse(joined),value)
 assert.equal(completeReadResult({changed:true},1800,firstCursor).内容已变化,true)
 assert.throws(()=>completeReadResult(value,1800,'bad'),/游标/)
 const a=cacheDiagnostics({model:'a',tools:[{name:'read'}],instructions:'rules',input:[{role:'user',content:'private'}]},'responses')
 const b=cacheDiagnostics({model:'a',tools:[{name:'read'}],instructions:'rules',input:[{role:'user',content:'private'},{role:'assistant',content:'new'}]},'responses')
 assert.equal(a.instructionsHash,b.instructionsHash);assert.deepEqual(a.inputPrefixes[0],b.inputPrefixes[0]);assert.ok(!JSON.stringify(a).includes('private'))
 const user=users.upsert({sub:'read-test',username:'test',name:'test',picture:''},'')
 const film=films.create({title:'read',ownerSub:user.sub})
 const session=agentSessions.create(user.sub,film.id,'read','gpt-6-astra','auto')
 session.ctxWindow=1_050_000;agentSessions.patch(session.id,{ctxWindow:1_050_000})
 const text='完整人物与舞蹈内容🌸\n'.repeat(4000)
 const node=nodes.create(film.id,{type:'text',name:'大段创作',params:{text}})
 let calls=0,observed=''
 globalThis.fetch=async(url,init)=>{
  const path=new URL(String(url)).pathname
  if(path.endsWith('/pricing'))return Response.json({data:[{model_name:'gpt-6-astra',model_ratio:1,completion_ratio:1,cache_ratio:1,create_cache_ratio:1,tags:'1050K',enable_groups:['auto']}],group_ratio:{auto:1}})
  if(path.endsWith('/status'))return Response.json({data:{quota_per_unit:500000,price:7.3}})
  assert.ok(path.endsWith('/responses'));const body=JSON.parse(String(init?.body));calls++
  if(calls===1)return Response.json({status:'completed',output:[{type:'function_call',call_id:'read-full',name:'read_node',arguments:JSON.stringify({nodeIds:[node.id],cursor:null})}],usage:{input_tokens:100,output_tokens:50}})
  const result=body.input.find((i:any)=>i.type==='function_call_output'&&i.call_id==='read-full');observed=result.output
  assert.equal(JSON.parse(observed).参数.text,text)
  return Response.json({status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'全文已读完。'}]}],usage:{input_tokens:100,output_tokens:50}})
 }
 await runAgent({user,session,signal:new AbortController().signal,emit:()=>{},gate:()=>({ok:true})},'读取大段创作内容')
 assert.equal(calls,2);assert.ok(observed.length>30_000);assert.ok(!observed.includes('截断'))
 const row=agentMessages.list(session.id).find(m=>m.role==='tool'&&m.text.startsWith('read_node'))!
 assert.equal(JSON.parse(row.items)[0].output,observed)
 const charges=db.prepare("select result from agent_charges where sessionId=? and state='settled'").all(session.id)
 assert.ok(charges.every(c=>JSON.parse(String(c.result)).timing.cacheDiagnostics))
 console.log(`PASS: ${observed.length} chars reach actual Agent and durable history in 2 rounds; ${pages} bounded pages round-trip; stale cursor rejected; cache hashes persisted`)
}finally{globalThis.fetch=nativeFetch;db.close();rmSync(dir,{recursive:true,force:true})}
