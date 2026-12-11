import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-video-tools-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(20000+Math.floor(Math.random()*10000));delete process.env.LLM_API_KEY
const {users,sessions,films,canvases,nodes,edges}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {probe}=await import('../src/pipeline/assemble.ts')
const {separateAV}=await import('../src/pipeline/edit.ts')
const source=join(dir,'source.mp4')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2','-c:v','libx264','-c:a','aac',source])
const split=await separateAV(source,join(dir,'split'))
assert.equal((await probe(split.video)).hasAudio,false);assert.equal((await probe(split.audio)).hasAudio,true)
await assert.rejects(()=>separateAV(split.video,join(dir,'invalid')),/没有音轨/)
const webm=join(dir,'source.webm')
execFileSync('ffmpeg',['-v','error','-i',source,'-c:v','libvpx','-c:a','libopus',webm])
const compatible=await separateAV(webm,join(dir,'webm-split'))
assert.equal((await probe(compatible.video)).hasAudio,false);assert.equal((await probe(compatible.audio)).hasAudio,true)
users.upsert({sub:'video-test',username:'video-test',name:'视频测试',picture:''},'video-test')
const sid=sessions.create('video-test'),film=films.create({title:'视频工具验证',ownerSub:'video-test'})
applyOps(film.id,[{op:'addNode',node:{id:'video-browser',type:'upload',name:'视频素材',params:{path:'source.mp4'}}}])
const canvas=nodes.get('video-browser')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log='';server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
const shoot=join(dir,'shoot.ts');writeFileSync(shoot,readFileSync(new URL('./shoot.ts',import.meta.url),'utf8'))
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const script=readFileSync(new URL('./video-tools-browser.js',import.meta.url),'utf8')
 let output='';const child=spawn('node',[shoot,base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'canvas.png'),'--cookie','pop_sid='+sid,'--wait','2500','--step','eval document.querySelector("#welcome .btn")?.click()','--step','wait 300','--step','tap 520,360','--step','wait 600','--eval',script],{env:{...process.env,SHOOT_PORT:String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']});child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
 const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output);assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
 const localOutputs=nodes.list(film.id,canvas).filter(n=>n.data.processingLocation==='browser')
 assert.equal(localOutputs.length,2,'real menu uses user-device processing, not server fallback')
 const wav=localOutputs.find(n=>n.type==='audio')!
 const audioInfo=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',join(dir,String(wav.params.path))],{encoding:'utf8'})).streams[0]
 assert.equal(audioInfo.codec_name,'pcm_s16le');assert.equal(audioInfo.sample_rate,'32000');assert.equal(audioInfo.channels,1)
 const headers={cookie:'pop_sid='+sid,'content-type':'application/json'}
 const second=canvases.create(film.id).id
 const anchor=nodes.create(film.id,{canvasId:second,type:'upload',name:'第二画布视频',x:100,y:100,params:{path:'source.mp4'}})
 nodes.create(film.id,{canvasId:canvas,type:'upload',x:0,y:0,w:10000,h:10000,params:{path:'source.mp4'}})
 const firstIds=nodes.list(film.id,canvas).map(n=>n.id)
 const splitResponse=await fetch(base+'/api/films/'+film.id+'/edit/separate-av',{method:'POST',headers,body:JSON.stringify({nodeId:anchor.id})})
 const landed=await splitResponse.json() as {nodes:{id:string;type:string;path:string}[]}
 assert.equal(splitResponse.status,200,JSON.stringify(landed));assert.equal(landed.nodes.length,2)
 for(const item of landed.nodes){
   const node=nodes.get(item.id)!;assert.equal(node.canvasId,second);assert.equal(node.y<1500,true,'other canvas does not displace split results')
   const info=await probe(join(dir,item.path));assert.equal(info.hasAudio,item.type==='audio');assert.ok(Math.abs(info.duration-2)<0.15)
 }
 assert.deepEqual(nodes.list(film.id,canvas).map(n=>n.id),firstIds,'split leaves other canvas unchanged')
 assert.equal(edges.list(film.id,second).length,2)
 for(const edge of edges.list(film.id,second)){assert.equal(edge.sourceId,anchor.id);assert.equal(nodes.get(edge.targetId)!.canvasId,second)}
 for(const [params,width,height,duration] of [[{from:0.5,to:1.5},320,180,1],[{x:32,y:18,w:160,h:90},160,90,2]] as const){
   const response=await fetch(base+'/api/films/'+film.id+'/edit/crop',{method:'POST',headers,body:JSON.stringify({nodeId:'video-browser',...params})})
   const result=await response.json() as {nodes:{id:string;path:string}[]};assert.equal(response.status,200,JSON.stringify(result));assert.ok(result.nodes?.length)
   assert.ok(nodes.get(result.nodes[0].id));const path=result.nodes[0].path;assert.ok(path)
   const info=await probe(join(dir,path));assert.equal(info.width,width);assert.equal(info.height,height);assert.ok(Math.abs(info.duration-duration)<0.15);assert.equal(info.hasAudio,true)
 }
 const history=await(await fetch(base+'/api/films/'+film.id+'/history',{headers})).json() as {items:{nodeId:string;canvasId:string}[]};assert.ok(history.items.length);for(const item of history.items)assert.equal(item.canvasId,nodes.get(item.nodeId)!.canvasId);
 assert.equal(nodes.get('video-browser')!.params.path,'source.mp4')
 console.log('PASS: trim/crop submenu and cancellation, actual trim/crop dimensions/duration/audio, source preservation, AV split and missing audio rejection. '+dir)
}finally{server.kill()}
