/** Real detector frame extraction, ffmpeg and tool receipts; scripted vision, isolated DB. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
const dir=mkdtempSync('/tmp/popxtv-erase-')
process.env.DATA_DIR=dir
process.env.LLM_API_KEY='local-test'
process.env.LLM_MODEL='gpt-5.6-sol'
process.env.LLM_GROUP='auto'
process.env.POINT_COST_YUAN='0.01'
const nativeFetch=globalThis.fetch
const {db,users,films,nodes,agentSessions}=await import('../src/db/index.ts')
const {AGENT_TOOLS,uncertainToolMessage}=await import('../src/domain/agent.ts')
const {deliveries}=await import('../src/domain/agent-delivery.ts')
const {probe}=await import('../src/pipeline/assemble.ts')
const {eraseDetectionPrompt}=await import('../src/pipeline/desub.ts')
const tool=AGENT_TOOLS.find(t=>t.name==='erase_subtitles')!
const user=users.upsert({sub:'erase-test',username:'test',name:'test',picture:''},'')
const film=films.create({title:'擦除回归',ownerSub:user.sub}),session=agentSessions.create(user.sub,film.id)
const ctx={user,session,emit:()=>{},signal:new AbortController().signal,gate:()=>({ok:true})}
let mode:'missing'|'watermark'|'uncertain'|'failed'='missing',calls=0
globalThis.fetch=async(input,init)=>{
  const path=new URL(String(input)).pathname
  if(path.endsWith('/pricing'))return Response.json({data:[{model_name:'gpt-5.6-sol',model_ratio:1,completion_ratio:1,cache_ratio:1,create_cache_ratio:1,enable_groups:['auto']}],group_ratio:{auto:1}})
  if(path.endsWith('/status'))return Response.json({data:{quota_per_unit:500000,price:7.3}})
  assert.ok(path.endsWith('/responses'),path)
  const body=JSON.parse(String(init?.body));calls++
  if(mode==='failed')return Response.json({error:{message:'vision request failed',type:'invalid_request_error'}},{status:400})
  if(mode==='missing')assert.match(body.instructions,/台标、水印/)
  else assert.match(body.instructions,/目标是水印\/台标/)
  const raw=mode==='missing'?{found:false,why:'画面中只有固定的 STUDIO CHOOM 台标水印，没有对白或翻译字幕。',boxes:[]}
    :{found:true,why:'角落叠加水印',boxes:[{x:.8,y:.78,w:.15,h:.12,confident:mode==='watermark',note:'固定水印'}]}
  return Response.json({status:'completed',output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify(raw)}]}],usage:{input_tokens:100,output_tokens:20}})
}
try{
  const file=join(dir,'source.mp4')
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=gray:s=320x180:d=2:r=30','-vf','drawbox=x=256:y=140:w=48:h=22:color=white:t=fill','-c:v','libx264','-pix_fmt','yuv420p',file])
  const original=readFileSync(file)
  const source=nodes.create(film.id,{type:'upload',name:'测试原片',params:{path:'source.mp4'}})
  const invoke=(id:string,args:Record<string,unknown>)=>deliveries.tool(session.id,id,{tool:tool.name,args},()=>tool.run(args,ctx)) as Promise<any>
  const args={nodeId:source.id,boxes:null,target:'subtitles'}
  const missing=await invoke('attempt:detect',args)
  assert.equal(missing.未执行擦除,true,JSON.stringify(missing));assert.equal(missing.未生成产物,true)
  assert.equal(missing.检测已执行,true);assert.ok(missing.检测点数>0)
  assert.equal(missing.未执行,undefined,'paid detection must not be labelled completely unexecuted')
  assert.equal(uncertainToolMessage([{tool:tool.name,out:missing}]),null)
  assert.equal(nodes.list(film.id).length,1)
  assert.equal(db.prepare('SELECT state FROM agent_tool_delivery WHERE sessionId=? AND id=?').get(session.id,'attempt:detect')!.state,'completed')
  assert.deepEqual(await invoke('attempt:detect',args),missing);assert.equal(calls,1,'no repeat vision cost on receipt replay')
  const manual=await invoke('attempt:manual',{...args,target:'watermark',boxes:[{x:252,y:136,w:56,h:30}]})
  assert.ok(manual.新节点?.length===1,JSON.stringify(manual));assert.equal(calls,1)
  mode='watermark'
  const auto=await invoke('watermark:auto',{...args,target:'watermark'})
  assert.ok(auto.新节点?.length===1,JSON.stringify(auto));assert.equal(calls,2)
  const result=nodes.get(auto.新节点[0].id)!
  assert.match(result.name,/去水印/)
  assert.equal((result.data.editParams as any).target,'watermark')
  const boxes=(result.data.editParams as any).boxes
  assert.ok(boxes[0].w<70,'compact logo box must not expand to a whole subtitle row')
  mode='uncertain'
  const unsure=await invoke('uncertain:detect',{...args,target:'watermark'})
  assert.equal(unsure.未生成产物,true,'uncertain logo must not be erased automatically')
  assert.equal(nodes.list(film.id).length,3)
  const invalid=await invoke('shape:bad',{...args,boxes:[{x:0,y:0,w:-1,h:20}]})
  assert.equal(invalid.未执行,true);assert.equal(calls,3)
  mode='failed'
  const detectionFailed=await invoke('vision:fail',{...args,target:'watermark'})
  assert.equal(detectionFailed.未生成产物,true);assert.equal(detectionFailed.检测成本可能已发生,true)
  assert.equal(uncertainToolMessage([{tool:tool.name,out:detectionFailed}]),null)
  const afterFailure=calls
  await invoke('vision:fail',{...args,target:'watermark'});assert.equal(calls,afterFailure)
  assert.deepEqual(readFileSync(file),original)
  const mean=(path:string)=>{
    const pixels=execFileSync('ffmpeg',['-v','error','-i',path,'-frames:v','1','-vf','crop=20:10:270:145,format=gray','-f','rawvideo','-'])
    return pixels.reduce((sum,n)=>sum+n,0)/pixels.length
  }
  for(const n of nodes.list(film.id).filter(n=>n.id!==source.id)){
    const {videoOfNode}=await import('../src/domain/edit.ts')
    const output=videoOfNode(n)!.path,info=await probe(output);assert.equal(info.width,320);assert.equal(info.height,180);assert.ok(Math.abs(info.duration-2)<.1)
    assert.ok(mean(file)-mean(output)>50,'watermark pixels must actually be removed')
  }
  assert.match(JSON.stringify(eraseDetectionPrompt('watermark').schema),/水印/)
  await assert.rejects(()=>deliveries.tool(session.id,'unknown:first',{},async()=>{await new Promise(r=>setTimeout(r,1));throw Error('write outcome unknown')}),/未确认/)
  await assert.rejects(()=>invoke('unknown:next',args),/后续写入已暂停/)
  console.log('PASS exact no-subtitle incident, paid-detection receipt replay, same-request manual recovery, watermark target and compact box, uncertain logo rejected, 2 real videos, source preserved, unknown-write guard')
}finally{globalThis.fetch=nativeFetch;db.close();rmSync(dir,{recursive:true,force:true})}
