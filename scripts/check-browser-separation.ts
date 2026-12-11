import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs'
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
copyFileSync(process.argv[2]??'/tmp/av-benchmark-source.mp4',source)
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
 const headers={cookie:'pop_sid='+sid,'content-type':'application/octet-stream','x-node-id':'video-browser','x-request-id':String(wav.data.browserSeparationId),'x-source-sha256':String(wav.data.sourceHash),'x-audio-bytes':String(readFileSync(join(dir,String(wav.params.path))).length)}
 const silent=localOutputs.find(n=>n.type==='video')!
 const body=Buffer.concat([readFileSync(join(dir,String(wav.params.path))),readFileSync(join(dir,String(silent.data.separationPath)))])
 const url=base+'/api/films/'+film.id+'/edit/separate-av-local'
 const again=await fetch(url,{method:'POST',headers,body});assert.equal(again.status,200);assert.equal(nodes.list(film.id,canvas).length,3,'retry reuses committed outputs')
 assert.equal((await fetch(url,{method:'POST',headers:{...headers,'x-source-sha256':'0'.repeat(64)},body})).status,400,'changed source rejected')
 assert.equal((await fetch(url,{method:'POST',headers:{...headers,cookie:''},body})).status,401,'upload requires authentication')
 const videoDigest=(path:string)=>execFileSync('ffmpeg',['-v','error','-i',path,'-map','0:v:0','-c','copy','-f','hash','-'],{encoding:'utf8'}).trim()
 assert.equal(videoDigest(source),videoDigest(join(dir,String(silent.data.separationPath))),'browser preserves encoded video packets')
 console.log('PASS browser separation; real source; local outputs verified. '+dir)
}finally{server.kill()}
