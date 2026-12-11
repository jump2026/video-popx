import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
const dir=mkdtempSync('/tmp/popxtv-clip-selected-');process.env.DATA_DIR=dir
const {films,nodes,artifacts,db}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {runNode}=await import('../src/domain/run.ts')
const {probe}=await import('../src/pipeline/assemble.ts')
const {failCardOf}=await import('../src/domain/failure.ts')
const film=films.create({title:'成片选中档位'})
const clip=nodes.create(film.id,{type:'video-clip',name:'成片节点 1',params:{}})
const nativeFetch=globalThis.fetch
let networkCalls=0
globalThis.fetch=async()=>{networkCalls++;throw Error('No model or media network expected')}
try{
 for(const [i,tier] of ['final','draft'].entries()){
  const file=join(dir,`${tier}.mp4`)
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=${i?'blue':'red'}:s=160x90:r=24:d=1`,'-c:v','libx264','-threads','1',file])
  const n=nodes.create(film.id,{type:'video',name:`片段${i+1}`,params:{tier}})
  const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'video',tier:tier as 'final'|'draft',model:'fixture',prompt:'',params:{}})
  artifacts.patch(a.id,{status:'completed',path:`${tier}.mp4`})
  applyOps(film.id,[{op:'addEdge',edge:{sourceId:n.id,targetId:clip.id,sourceHandle:'out',targetHandle:'in'}}])
 }
 const result=await runNode(clip.id);assert.equal(result.status,'done',JSON.stringify(result))
 const output=join(dir,String(nodes.get(clip.id)!.data.output)),p=await probe(output);assert.ok(Math.abs(p.duration-2)<.15)
 for(const [t,channel] of [[.5,0],[1.5,2]]){
  const b=execFileSync('ffmpeg',['-v','error','-ss',String(t),'-i',output,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);assert.ok(b[channel!]>150)
 }
 const old=readFileSync(output)
 nodes.update(clip.id,{params:{tier:'draft'}})
 const specified=await runNode(clip.id);assert.equal(specified.status,'done','Legacy destination tier must never override selected sources')
 assert.deepEqual(readFileSync(output),old,'Legacy settings must keep exactly the selected resources')
 nodes.update(clip.id,{params:{}})
 const empty=nodes.create(film.id,{type:'video',name:'还没生成',params:{tier:'draft'}})
 applyOps(film.id,[{op:'addEdge',edge:{sourceId:empty.id,targetId:clip.id,sourceHandle:'out',targetHandle:'in'}}])
 const missing=await runNode(clip.id);assert.equal(missing.status,'failed');assert.match(missing.message!,/还没生成/)
 assert.equal(networkCalls,0,'Plain clip cannot generate missing sources')
 assert.equal(db.prepare('select count(*) n from artifacts').get()!.n,2)
 const failure=failCardOf(missing.message,true);assert.equal(failure.head,'合成未完成');assert.ok(!failure.why.includes('上游未提供'));assert.match(failure.money,/不扣/)
 assert.deepEqual(readFileSync(output),old)
 console.log('PASS selected mixed tiers, real 2s red-blue output, legacy destination tier ignored, missing input preserves output, no generation: '+dir)
}finally{globalThis.fetch=nativeFetch;db.close()}
