/** Actual Agent tool, delivery storage and ffmpeg; isolated data, no generation. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
const dir = mkdtempSync('/tmp/popxtv-agent-audio-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-test'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.POINT_COST_YUAN = '0.01'
const nativeFetch = globalThis.fetch
const { db, users, films, nodes, agentSessions } = await import('../src/db/index.ts')
const { AGENT_TOOLS, runAgent } = await import('../src/domain/agent.ts')
const { deliveries } = await import('../src/domain/agent-delivery.ts')
const { editAudioNode } = await import('../src/domain/audio-edit.ts')
const { probe } = await import('../src/pipeline/assemble.ts')
const { toolExecution, toolRequestId } = await import('../src/domain/tool-execution.ts')
const user = users.upsert({sub:'audio-agent-test',username:'test',name:'test',picture:''}, '')
const film = films.create({title:'音频工具验证',ownerSub:user.sub})
const session = agentSessions.create(user.sub, film.id)
const ctx = {user,session,emit:()=>{},signal:new AbortController().signal,gate:()=>({ok:true})}
const tool = AGENT_TOOLS.find(t=>t.name==='audio_edit')!
const invalidIds = ['a1b2c3d4-e5f6-7890-ab12-pd-audio-7cuts','7c9e4a12-b3d8-4f01-9e2a-pd7cuts01aa']
try {
  assert.ok(!('requestId' in (tool.parameters.properties as Record<string,unknown>)))
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','4',join(dir,'source.wav')])
  const source = nodes.create(film.id,{type:'audio',name:'保留原件',params:{path:'source.wav'}})
  const args = {nodeId:source.id,operation:'custom',speed:null,groups:[[{start:0,end:1}],[{start:1,end:2}]]}
  const invoke = (id:string, a:any) => deliveries.tool(session.id,id,{tool:tool.name,args:a},()=>tool.run(a,ctx)) as Promise<any>
  for (const [i,requestId] of invalidIds.entries()) {
    const id = `legacy-${i}:call`
    const a = {...args,requestId}
    const result = await invoke(id,a)
    assert.ok(!result.出错了,JSON.stringify(result))
    const count = nodes.list(film.id).length
    assert.deepEqual(await invoke(id,a),result)
    assert.equal(nodes.list(film.id).length,count,'receipt replay must not create nodes')
    // Recover from persisted media even if the delivery result needs to be rebuilt.
    await toolExecution.run({sessionId:session.id,id},()=>tool.run(a,ctx))
    assert.equal(nodes.list(film.id).length,count,'same execution uses stable media identity')
  }
  const count = nodes.list(film.id).length
  const bad = await invoke('correct:bad',{...args,groups:[[{start:0,end:99}]]})
  assert.equal(bad.未执行,true);assert.equal(bad.可修正,true)
  assert.equal(nodes.list(film.id).length,count)
  assert.equal(db.prepare('SELECT state FROM agent_tool_delivery WHERE sessionId=? AND id=?').get(session.id,'correct:bad')!.state,'completed')
  assert.ok(!(await invoke('correct:good',args)).出错了,'corrected call continues in same request')
  const malformed = await invoke('shape:bad',{...args,groups:[null]})
  assert.equal(malformed.未执行,true)
  assert.ok(!(await invoke('shape:good',args)).出错了)
  const missing = await invoke('source:bad',{...args,nodeId:'missing'})
  assert.equal(missing.未执行,true)
  for(const requestId of invalidIds) {
    const r:any = await deliveries.tool(session.id,requestId,{requestId},()=>editAudioNode(source.id,user.sub,{op:'trim',groups:[[[0,1]]]},requestId))
    assert.equal(r.未执行,true,'HTTP-style invalid identity is a definite preflight rejection')
  }
  // 「提交后断连」要等过上游才抛；第一次 await 之前就抛、库没动的算预检失败（09-29 起，agent-delivery.ts 的 earlyOutcome）
  await assert.rejects(()=>deliveries.tool(session.id,'unknown:first',{},async()=>{await new Promise(r=>setTimeout(r,1));throw Error('submitted but disconnected')}),/未确认/)
  let ran=false
  await assert.rejects(()=>deliveries.tool(session.id,'unknown:second',{},async()=>{ran=true}),/后续写入已暂停/)
  assert.equal(ran,false,'genuine uncertainty must still block subsequent writes')
  const identity = (sessionId:string,id:string)=>toolExecution.run({sessionId,id},toolRequestId)
  assert.equal(identity(session.id,'x'),identity(session.id,'x'))
  assert.notEqual(identity(session.id,'x'),identity(session.id,'y'))
  assert.notEqual(identity(session.id,'x'),identity('other','x'))
  for(const node of nodes.list(film.id).filter(n=>n.id!==source.id)) {
    assert.ok(Math.abs((await probe(join(dir,String(node.params.path)))).duration-1)<.01)
    assert.match(String(node.data.audioEditRequestId),/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-a[a-f0-9]{3}-[a-f0-9]{12}$/)
  }
  assert.equal(nodes.get(source.id)!.params.path,'source.wav')
  // The real executor must give the model the rejection and run its correction,
  // rather than terminate with the generic uncertain-write pause.
  let turns=0
  globalThis.fetch=async (input,init)=>{
    const path=new URL(String(input)).pathname
    if(path.endsWith('/pricing'))return Response.json({data:[{model_name:'gpt-5.6-sol',model_ratio:1,completion_ratio:1,cache_ratio:1,create_cache_ratio:1,tags:'372K',enable_groups:['auto']}],group_ratio:{auto:1}})
    if(path.endsWith('/status'))return Response.json({data:{quota_per_unit:500000,price:7.3}})
    assert.ok(path.endsWith('/responses'),path)
    const body=JSON.parse(String(init?.body))
    const outputs=body.input.filter((i:any)=>i.type==='function_call_output')
    const turn=++turns
    if(turn===3)assert.ok(outputs.some((o:any)=>JSON.parse(o.output).未执行===true))
    if(turn===4)assert.ok(outputs.some((o:any)=>JSON.parse(o.output).新节点),JSON.stringify(outputs))
    const output=turn===1?[{type:'function_call',id:'fc-load',call_id:'audio-load',name:'load_tools',arguments:JSON.stringify({names:['audio_edit']})}]:turn<4?[{type:'function_call',id:'fc-'+turn,call_id:'audio-call-'+turn,name:'audio_edit',arguments:JSON.stringify({...args,groups:[[{start:0,end:turn===2?99:1}]]})}]
      :[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'音频已裁切，原件保留。'}]}]
    return Response.json({status:'completed',output,usage:{input_tokens:50,output_tokens:10}})
  }
  const loopSession=agentSessions.create(user.sub,film.id,'音频修正','gpt-5.6-sol','auto')
  const beforeLoop=nodes.list(film.id).length
  await runAgent({...ctx,session:loopSession,deliveryId:'audio-loop'},'只裁切现有音频0到1秒，保留原件。',{})
  assert.equal(turns,4,'preflight failure must allow another model turn')
  assert.equal(nodes.list(film.id).length,beforeLoop+1)
  console.log('PASS Agent audio: 2 incident IDs, stable replay, 8 real 1-second outputs plus executor clip, preflight correction, unknown-write stop, source retained')
  console.log('PASS real executor: rejected range → model correction → one new clip, no generic pause; scripted model, no network')
} finally {globalThis.fetch=nativeFetch;db.close();rmSync(dir,{recursive:true,force:true})}
