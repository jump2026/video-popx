import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-video-tools-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(20000+Math.floor(Math.random()*10000));delete process.env.LLM_API_KEY
const {users,sessions,films,canvases,nodes,edges}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {probe}=await import('../src/pipeline/assemble.ts')
const {separateAV}=await import('../src/pipeline/edit.ts')
const filename=process.argv[2]?'source.mp3':'source.wav',source=join(dir,filename)
if(process.argv[2])copyFileSync(process.argv[2],source);else execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','6',source])
users.upsert({sub:'video-test',username:'video-test',name:'视频测试',picture:''},'video-test')
const sid=sessions.create('video-test'),film=films.create({title:'视频工具验证',ownerSub:'video-test'})
applyOps(film.id,[{op:'addNode',node:{id:'audio-test',type:'audio',name:'音频素材',params:{path:filename}}}])
const canvas=nodes.get('audio-test')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log='';server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
const shoot=join(dir,'shoot.ts');writeFileSync(shoot,readFileSync(new URL('./shoot.ts',import.meta.url),'utf8'))
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const script=readFileSync(new URL('./audio/edit-browser.js',import.meta.url),'utf8')
 let output='';const child=spawn('node',[shoot,base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'canvas.png'),'--cookie','pop_sid='+sid,'--wait','2500','--step','eval document.querySelector("#welcome .btn")?.click()','--step','wait 300','--step','tap 520,360','--step','wait 600','--eval',script],{env:{...process.env,SHOOT_PORT:String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']});child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
 const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output);assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
 const outputs=nodes.list(film.id,canvas).filter(n=>n.id!=='audio-test')
 assert.equal(outputs.length,4)
 for(const output of outputs){assert.equal(output.data.processingLocation,'browser');const info=await probe(join(dir,String(output.params.path)));assert.ok(info.hasAudio);assert.ok(Math.abs(info.duration-Number(output.data.seconds))<.15)}
 assert.notEqual(nodes.get('audio-test')!.params.path,filename)
 assert.equal(existsSync(source),true,'history replacement retains original source file')
 console.log('PASS real browser trim, speed, custom cuts, cancel, replacement history, output durations and local execution. '+dir)
}finally{server.kill()}
