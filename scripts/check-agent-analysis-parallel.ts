import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {createAnalysisQueue} from '../src/pipeline/analysis-queue.ts'
const dir=mkdtempSync('/tmp/popxtv-agent-analysis-');process.env.DATA_DIR=dir
process.env.LLM_RETRY_MAX_ATTEMPTS='1'
process.env.LLM_API_KEY='local-only';process.env.LLM_MODEL='gpt-6-astra';process.env.LLM_AGENTS='佩姬:gpt-6-astra';process.env.LLM_AGENT_GROUP='auto';process.env.POINT_COST_YUAN='.01'
const {db,users,films,nodes,agentSessions,agentMessages}=await import('../src/db/index.ts')
const {runAgent,AGENT_TOOLS}=await import('../src/domain/agent.ts')
const tool=AGENT_TOOLS.find(t=>t.name==='analyze_media')!,originalRun=tool.run,nativeFetch=globalThis.fetch
try{
 const user=users.upsert({sub:'analysis-parallel',username:'test',name:'test',picture:''},'')
 const film=films.create({title:'analysis',ownerSub:user.sub}),session=agentSessions.create(user.sub,film.id,'analysis','gpt-6-astra','auto')
 const ids=Array.from({length:6},(_,i)=>nodes.create(film.id,{type:'audio',name:'segment-'+i,params:{path:'fixture.wav'}}).id)
 const queue=createAnalysisQueue();let active=0,peak=0,calls=0;const completed:string[]=[],started:string[]=[]
 let stop:AbortController|undefined
 tool.run=async(a,ctx)=>queue(async()=>{active++;started.push(String(a.nodeId));peak=Math.max(peak,active);if(stop&&started.length===1)setTimeout(()=>stop!.abort(),1);try{await delay(a.nodeId===ids[0]?30:5,undefined,{signal:ctx.signal});completed.push(String(a.nodeId));return {nodeId:a.nodeId,duration:22,chunks:[],text:'unchanged'}}finally{active--}},ctx.signal)
 globalThis.fetch=async(url,init)=>{
  const path=new URL(String(url)).pathname
  if(path.endsWith('/pricing'))return Response.json({data:[{model_name:'gpt-6-astra',model_ratio:1,completion_ratio:1,cache_ratio:1,create_cache_ratio:1,tags:'1050K',enable_groups:['auto']}],group_ratio:{auto:1}})
  if(path.endsWith('/status'))return Response.json({data:{quota_per_unit:500000,price:7.3}})
  assert.ok(path.endsWith('/responses'));const body=JSON.parse(String(init?.body));calls++
  if(calls===1)return Response.json({status:'completed',output:ids.map((nodeId,i)=>({type:'function_call',call_id:'analysis-'+i,name:'analyze_media',arguments:JSON.stringify({nodeId,speech:true})})),usage:{input_tokens:100,output_tokens:50}})
  const outputs=body.input.filter((x:any)=>x.type==='function_call_output')
  assert.deepEqual(outputs.map((x:any)=>x.call_id),ids.map((_,i)=>'analysis-'+i))
  assert.deepEqual(outputs.map((x:any)=>JSON.parse(x.output).nodeId),ids)
  return Response.json({status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'六段分析完成。'}]}],usage:{input_tokens:100,output_tokens:50}})
 }
 await runAgent({user,session,signal:new AbortController().signal,emit:()=>{},gate:()=>({ok:true})},'为剪辑分析六段音频')
 assert.equal(calls,2);assert.equal(peak,2);assert.equal(completed.length,6)
 const stored=agentMessages.list(session.id).filter(m=>m.role==='tool').flatMap(m=>JSON.parse(m.items))
 assert.deepEqual(stored.map(x=>x.call_id),ids.map((_,i)=>'analysis-'+i))
 assert.notDeepEqual(completed,ids,'Fixture must exercise out-of-order completion')
 const stoppedSession=agentSessions.create(user.sub,film.id,'stop','gpt-6-astra','auto')
 calls=0;started.length=0;completed.length=0;stop=new AbortController()
 const stopped=await runAgent({user,session:stoppedSession,signal:stop.signal,emit:()=>{},gate:()=>({ok:true})},'为剪辑分析六段音频')
 assert.equal(stopped.stopped,true);assert.equal(calls,1);assert.equal(started.length,2);assert.equal(completed.length,0);assert.equal(active,0)
 const stopOutputs=agentMessages.list(stoppedSession.id).filter(m=>m.role==='tool').flatMap(m=>JSON.parse(m.items))
 assert.equal(stopOutputs.length,6,'Cancelled batch must retain all call/result pairs')
 console.log('PASS actual Agent: 6 analyses, concurrency 2, 2 model rounds, original result order, durable call pairing, stop cancels pending work without another model call')
}finally{tool.run=originalRun;globalThis.fetch=nativeFetch;db.close();rmSync(dir,{recursive:true,force:true})}
