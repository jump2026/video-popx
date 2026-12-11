/** Real Agent loop + simulated upstream: retry only the uncommitted model step. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
const dir = mkdtempSync('/tmp/popxtv-auto-continue-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-only'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_ROUTE_FAILS = '99'
process.env.LLM_ATTEMPT_TIMEOUT_MS = '180'
process.env.LLM_RETRY_MAX_ATTEMPTS = '3'
process.env.LLM_RETRY_BASE_DELAY_MS = '10'
process.env.POINT_COST_YUAN = '0.01'
const nativeFetch = globalThis.fetch
let mode = '', requests: any[] = [], heartbeatTimedOut = false
const item = (name: string, id: string, args: unknown = {}) => ({ type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) })
const reply = (output: unknown[]) => Response.json({ status: 'completed', output,
  usage: { input_tokens: 50, output_tokens: 10 } })
const final = () => reply([{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '流程完成。' }] }])
const broken = () => new Response('data: '+JSON.stringify({type:'response.output_text.delta',delta:'这段尚未完成'})+'\n\n'+
  'data: '+JSON.stringify({type:'response.output_item.done',output_index:0,item:item('run_node','discard-me',{nodeId:'target'})})+'\n\n', { headers: { 'content-type': 'text/event-stream' } })
function stream(signal: AbortSignal | null | undefined, active: boolean, heartbeat = false) {
  return new Response(new ReadableStream({ async start(c) {
    const send = (e: unknown) => c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(e)+'\n\n'))
    try {
      send({type:'response.output_item.added',item:{type:'function_call',call_id:'unfinished',name:'run_node'}})
      if (active) {
        for (let i=0;i<6;i++) { await delay(60,undefined,{signal:signal??undefined}); send({type:'response.function_call_arguments.delta',delta:' '}) }
        send({type:'response.completed',response:{status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'完成'}]}],usage:{input_tokens:50,output_tokens:10}}})
        c.close()
      } else if (heartbeat) {
        for (let i=0;i<6;i++) { await delay(60,undefined,{signal:signal??undefined}); send({type:'ping'}) }
        throw Error('Heartbeats incorrectly extended idle timeout')
      } else {
        await delay(10_000, undefined, { signal:signal??undefined })
        c.close()
      }
    } catch { if (heartbeat) heartbeatTimedOut = signal?.aborted === true; c.error(signal?.reason ?? Error('broken')) }
  }}), { headers:{'content-type':'text/event-stream'} })
}
globalThis.fetch = async (url, init) => {
  const path = new URL(String(url)).pathname
  if (path.endsWith('/pricing')) return Response.json({data:[{model_name:'gpt-5.6-sol',model_ratio:1,completion_ratio:1,cache_ratio:1,create_cache_ratio:1,tags:'372K',enable_groups:['auto']}],group_ratio:{auto:1}})
  if (path.endsWith('/status')) return Response.json({data:{quota_per_unit:500000,price:7.3}})
  assert.ok(path.endsWith('/responses') || path.endsWith('/chat/completions'))
  const body = JSON.parse(String(init?.body)); requests.push(body)
  const n = requests.length
  if (mode === 'agent') {
    if (n===1) return reply([item('apply_ops','saved-edit')])
    if (n===2) return broken()
    if (n===3) return reply([item('run_node','generate-once',{nodeId:'target'})])
    return final()
  }
  if (mode === 'active') return stream(init?.signal, true)
  if (mode === 'idle') return n===1 ? stream(init?.signal,false) : final()
  if (mode === 'heartbeat') return n===1 ? stream(init?.signal,false,true) : final()
  if (mode === 'failed') return n===1 ? new Response('data: '+JSON.stringify({type:'response.output_text.delta',delta:'partial'})+'\n\ndata: '+JSON.stringify({type:'response.failed',response:{status:'failed',error:{code:'server_error',message:'Upstream request failed'}}})+'\n\n',{headers:{'content-type':'text/event-stream'}}) : final()
  if (mode === 'endless') return broken()
  if (mode === 'schema') return new Response('data: '+JSON.stringify({type:'response.output_text.delta',delta:'partial'})+'\n\ndata: '+JSON.stringify({type:'error',error:{code:'invalid_request_error',message:'Invalid schema: additionalProperties missing'}})+'\n\n',{headers:{'content-type':'text/event-stream'}})
  if (mode === 'chat') {
    if (n===1) return new Response('data: '+JSON.stringify({choices:[{delta:{content:'partial',tool_calls:[{index:0,id:'incomplete',function:{name:'run_node',arguments:'{'}}]}}]})+'\n\n',{headers:{'content-type':'text/event-stream'}})
    return Response.json({choices:[{message:{content:'recovered'},finish_reason:'stop'}],usage:{prompt_tokens:50,completion_tokens:10}})
  }
  return n===1 ? broken() : final()
}
const { converse, noteWire } = await import('../src/gateway/llm.ts')
const { db, users, films, agentSessions, agentMessages } = await import('../src/db/index.ts')
const { runAgent, AGENT_TOOLS } = await import('../src/domain/agent.ts')
const originals = AGENT_TOOLS.map(tool=>({tool,run:tool.run}))
try {
  for (const kind of ['partial','idle','heartbeat','failed']) {
    mode=kind;requests=[];const deltas:string[]=[]
    await converse({input:[],retryUncommitted:true,onDelta:d=>deltas.push(d.kind)})
    assert.equal(requests.length,2)
    assert.deepEqual(requests[0],requests[1], 'Retry the exact checkpoint; do not append partial tools or a new user message')
    if(kind==='partial')assert.ok(deltas.includes('reset'))
    if(kind==='heartbeat')assert.ok(heartbeatTimedOut,'Heartbeats must not extend the idle deadline')
  }
  mode='active';requests=[];const start=Date.now()
  await converse({input:[],retryUncommitted:true})
  assert.ok(Date.now()-start>300)
  assert.equal(requests.length,1,'Active tool arguments must survive the old absolute deadline')
  mode='partial';requests=[]
  await assert.rejects(converse({input:[]}))
  assert.equal(requests.length,1,'Other LLM clients retain the conservative policy')
  mode='schema';requests=[]
  await assert.rejects(converse({input:[],retryUncommitted:true}))
  assert.equal(requests.length,1,'Invalid schema must not retry')
  mode='endless';requests=[]
  await assert.rejects(converse({input:[],retryUncommitted:true}))
  assert.equal(requests.length,3,'Automatic retry remains bounded')
  for (const reason of ['user-stop','steer']) {
    mode='partial';requests=[];const ctl=new AbortController()
    await assert.rejects(converse({input:[],retryUncommitted:true,signal:ctl.signal,onRetry:()=>ctl.abort(reason)}))
    assert.equal(requests.length,1,'Stop/steer wins over retry')
  }
  noteWire('gpt-5.6-sol','chat','auto');mode='chat';requests=[]
  assert.equal((await converse({input:[],retryUncommitted:true})).text,'recovered')
  assert.equal(requests.length,2,'Chat EOF with partial arguments must never execute them')
  noteWire('gpt-5.6-sol','responses','auto')
  const user=users.upsert({sub:'auto-test',username:'auto-test',name:'test',picture:''},'')
  const film=films.create({title:'auto-test',ownerSub:user.sub})
  const session=agentSessions.create(user.sub,film.id,'auto-test','gpt-5.6-sol','auto')
  session.autoSpend=1;agentSessions.patch(session.id,{autoSpend:1})
  agentMessages.add(session.id,'assistant','',[item('load_tools','prior-load')])
  agentMessages.add(session.id,'tool','',[{type:'function_call_output',call_id:'prior-load',output:'loaded'}])
  let edits=0,generations=0
  AGENT_TOOLS.find(t=>t.name==='apply_ops')!.run=async()=>{edits++;return {状态:'done'}}
  AGENT_TOOLS.find(t=>t.name==='run_node')!.run=async()=>{generations++;return {状态:'done'}}
  mode='agent';requests=[];const events:any[]=[]
  await runAgent({user,session,signal:new AbortController().signal,emit:e=>events.push(e),gate:()=>({ok:true})},'修改视频卡并生成',{})
  assert.equal(requests.length,4);assert.equal(edits,1);assert.equal(generations,1)
  assert.deepEqual(requests[1],requests[2], 'Completed edit checkpoint survives retry unchanged')
  const history=agentMessages.list(session.id)
  assert.equal(history.filter(m=>m.role==='user').length,1,'No fake continue message')
  assert.ok(!JSON.stringify(history).includes('discard-me'),'Aborted tool never entered execution/history')
  assert.ok(!events.some(e=>e.type==='error'))
  const charges=db.prepare('SELECT state,result FROM agent_charges WHERE sessionId=?').all(session.id)
  assert.equal(charges.length,3,'One reservation per logical round, not per retry')
  assert.ok(charges.every(c=>c.state==='settled'))
  assert.ok(charges.some(c=>JSON.parse(String(c.result)).timing.attempts===2))
  console.log('PASS: Agent checkpoint continuation; edits/generation once; billing once; partial Responses/chat; idle retry; active stream; stop/steer/schema/attempt bounds')
} finally {
  originals.forEach(({tool,run})=>tool.run=run)
  globalThis.fetch=nativeFetch;db.close();rmSync(dir,{recursive:true,force:true})
}
