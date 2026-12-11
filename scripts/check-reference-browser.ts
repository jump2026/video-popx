import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync('/tmp/ref-browser-')
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(24000+Math.floor(Math.random()*3000));delete process.env.LLM_API_KEY
const {users,sessions,films,nodes}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
users.upsert({sub:'ref-test',username:'ref-test',name:'参考测试',picture:''},'')
mkdirSync(join(dir,'uploads/ref-test'),{recursive:true})
const sid=sessions.create('ref-test'),film=films.create({title:'音视频参考验证',ownerSub:'ref-test'})
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=512x512','-frames:v','1','-threads','1',join(dir,'uploads/ref-test/i.png')])
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=3',join(dir,'uploads/ref-test/a.wav')])
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=512x512:r=24:d=3','-c:v','libx264','-threads','1',join(dir,'uploads/ref-test/v.mp4')])
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=3','-c:a','aac',join(dir,'uploads/ref-test/a.m4a')])
applyOps(film.id,[
 {op:'addNode',node:{id:'audio-ref',type:'audio',params:{path:'uploads/ref-test/a.m4a'}}},
 {op:'addNode',node:{id:'audio-target',type:'video',params:{model:'dreamina-seedance-2-5-260628',modeType:'text2video',promptMode:'manual',prompt:'随音乐生成海边镜头',durationSeconds:5}}},
 ...['i.png','v.mp4','a.wav'].map((p,i)=>({op:'addNode' as const,node:{id:'ref'+i,type:'upload' as const,name:['图片','视频','音频'][i],params:{path:'uploads/ref-test/'+p},x:70,y:80+i*350}})),
 {op:'addNode',node:{id:'target',type:'video',name:'参考生成',x:750,y:240,params:{model:'MiniMax-H3',modeType:'mixed2video',promptMode:'manual',prompt:'参考 {{Mixed 1}} 与 {{Mixed 2}} 和 {{Mixed 3}} 生成安静镜头',aspectRatio:'1:1',durationSeconds:5}}},
 ...[0,1,2].map(i=>({op:'addEdge' as const,edge:{id:'e'+i,sourceId:'ref'+i,targetId:'target',createdAt:100+i}})),
])
const base='http://127.0.0.1:'+process.env.PORT
const server=spawn(process.execPath,['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log='';server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
const test=`(async()=>{
const wait=ms=>new Promise(r=>setTimeout(r,ms)),check=(v,m)=>{if(!v)throw Error(m)},until=async(fn,m)=>{for(let i=0;i<100;i++){if(fn())return;await wait(100)}throw Error(m)};
await until(()=>nodeById('target'),'graph loads');document.querySelector('#welcome .btn')?.click();selN=new Set(['target']);selE.clear();renderCanvas();syncGbar();await wait(600);
check(document.querySelectorAll('#gbar .g-ref-mention').length===3,'three reference buttons');
const cards=()=>[...document.querySelectorAll('#gbar .g-up .u')];check(cards()[1].title.includes('参考视频'),'video role');check(cards()[2].title.includes('参考音频'),'audio upload role');
const original=nodeById('target').params.prompt;cards()[0].querySelector('b').click();await until(()=>document.querySelectorAll('#gbar .g-up .u').length===2,'delete persisted and rendered');
check(nodeById('target').params.prompt.includes('{{Mixed 2}}')&&!nodeById('target').params.prompt.includes('{{Mixed 3}}'),'references renumbered');check(document.querySelector('#gbar .g-p').textContent.includes('音频 2'),'audio pill renumbered');
await undoGraph();check(nodeById('target').params.prompt===original,'undo restores prompt');check(cards().length===3,'undo restores cards');await redoGraph();check(cards().length===2,'redo');await undoGraph();
document.activeElement?.blur();document.querySelector('#gbar [aria-label="引用3"]').click();await until(()=>nodeById('target').params.prompt!==original,'@ persisted');check(nodeById('target').params.prompt.endsWith('{{Mixed 3}}'),'@ inserts matching token');check(document.querySelector('#gbar .g-p').textContent.includes('音频 3'),'@ rendered');document.activeElement?.blur();
check(nodeById('audio-target').params.modeType==='text2video','starts in text mode');
check((await doOps([{op:'addEdge',edge:{id:'audio-edge',sourceId:'audio-ref',targetId:'audio-target'}}]))!==false,'audio connects from text mode');
check(nodeById('audio-target').params.modeType==='mixed2video','audio switches to references');
check(modelInputErrors(nodeById('audio-target')).length===0,'m4a and audio-only pass source validation');
check(modeAvail(nodeById('audio-target')).find(o=>o.value==='text2video').disabled,'text mode unavailable with audio');
await undoGraph();check(nodeById('audio-target').params.modeType==='text2video','undo restores previous mode');await redoGraph();
const audioTarget=nodeById('audio-target'),audioModel=audioTarget.params.model;audioTarget.params.model='MiniMax-H3';check(modelInputErrors(audioTarget).some(e=>e.includes('不支持纯音频')),'H3 keeps explicit audio-only rejection');audioTarget.params.model=audioModel;
selN=new Set(['audio-target']);renderCanvas();syncGbar();
return JSON.stringify({ok:true,prompt:nodeById('target').params.prompt,referenceKinds:cards().map(e=>e.title)});
})().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))`
try {
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const child=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+nodes.get('target')!.canvasId,join(dir,'reference.png'),'--cookie','pop_sid='+sid,'--wait','2200','--step','eval '+test,'--step','shot '+join(dir,'reference-before-reload.png'),'--step','eval location.reload()','--step','wait 1600','--eval','JSON.stringify({reloaded:nodeById("target")?.params.prompt.endsWith("{{Mixed 3}}")&&G().edges.length===4&&nodeById("audio-target")?.params.modeType==="mixed2video"&&modelInputErrors(nodeById("audio-target")).length===0})'],{env:{...process.env,SHOOT_PORT:String(41000+Math.floor(Math.random()*1000))},stdio:['ignore','pipe','pipe']})
 let output='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
 const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
 assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);assert.ok(output.includes('"reloaded":true'),output)
 console.log('PASS: real browser attachment roles, delete, renumber, undo/redo, @ button, save and reload; '+dir)
}finally{writeFileSync(join(dir,'server.log'),log);server.kill()}
