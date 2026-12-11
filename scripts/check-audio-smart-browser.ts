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
const filename='source.wav',source=join(dir,filename)
if(process.argv[2])copyFileSync(process.argv[2],source);else execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','6',source])
users.upsert({sub:'video-test',username:'video-test',name:'视频测试',picture:''},'video-test')
const sid=sessions.create('video-test'),film=films.create({title:'视频工具验证',ownerSub:'video-test'})
applyOps(film.id,[{op:'addNode',node:{id:'audio-test',type:'audio',name:'音频素材',params:{path:filename}}}])
const canvas=nodes.get('audio-test')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log='';server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
const shoot=join(dir,'shoot.ts');writeFileSync(shoot,readFileSync(new URL('./shoot.ts',import.meta.url),'utf8').replace(')), 30000)', ')), 240000)'))
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const mainScript=String.raw`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),start=performance.now();selN=new Set(['audio-test']);markSel();syncNbar();document.querySelector('[data-vb="audio-smart"]').click();for(let i=0;i<1800&&G().nodes.length<2;i++)await wait(100);if(G().nodes.length<2)throw Error('no smart outputs: '+document.querySelector('#toast').innerText);let localCheck;try{const {editAudioInBrowser}=await import('/director/media-separation.js');const check=await editAudioInBrowser('/media/'+nodeById('audio-test').params.path,G().nodes.find(n=>n.id!=='audio-test').data.audioEditSpec);localCheck=check.files.map(f=>f.size);}catch(e){localCheck=e.message;}return JSON.stringify({ok:true,localCheck,ms:Math.round(performance.now()-start),outputs:G().nodes.filter(n=>n.id!=='audio-test').map(n=>({id:n.id,seconds:n.data.seconds,location:n.data.processingLocation}))});})().catch(e=>JSON.stringify({error:e.message}))`

 const script='(async()=>{await '+readFileSync(new URL('./audio/smart-cancel-browser.js',import.meta.url),'utf8')+';return await '+mainScript+'})()';
 let output='';const child=spawn('node',[shoot,base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'canvas.png'),'--cookie','pop_sid='+sid,'--wait','2500','--step','eval document.querySelector("#welcome .btn")?.click()','--step','wait 300','--step','tap 520,360','--step','wait 600','--eval',script],{env:{...process.env,SHOOT_PORT:String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']});child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
 const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output);assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
 const outputs=nodes.list(film.id,canvas).filter(n=>n.id!=='audio-test');assert.ok(outputs.length>=2);for(const output of outputs){assert.equal(output.data.processingLocation,'browser');const p=await probe(join(dir,String(output.params.path)));assert.ok(Math.abs(p.duration-Number(output.data.seconds))<.15)}
 console.log('PASS real browser smart analysis, cut output playback files and durations. '+dir)
}finally{writeFileSync(join(dir,'server.log'),log);server.kill()}
