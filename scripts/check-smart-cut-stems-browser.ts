import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,chmodSync} from 'node:fs'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
const audioOnly=process.argv.includes('--audio')
const dir=mkdtempSync('/tmp/popx-cut-loading-');process.env.DATA_DIR=dir
const {users,sessions,films}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
users.upsert({sub:'loading-test',username:'loading-test',name:'test',picture:''},'loading-test')
const film=films.create({title:'loading verification',ownerSub:'loading-test'}),sid=sessions.create('loading-test')
mkdirSync(join(dir,'models'))
process.env.AUDIO_SEPARATION_MODEL_DIR=join(dir,'models');process.env.AUDIO_SEPARATION_PYTHON=join(dir,'worker')
writeFileSync(join(dir,'models','model_bs_roformer_ep_317_sdr_12.9755.ckpt'),'test fixture')
writeFileSync(join(dir,'models','ready.json'),JSON.stringify({model:'model_bs_roformer_ep_317_sdr_12.9755.ckpt',sha256:'5b84f37e8d444c8cb30c79d77f613a41c05868ff9c9ac6c7049c00aefae115aa'}))
writeFileSync(join(dir,'worker'),readFileSync('scripts/audio/test-worker.py','utf8').replace('time.sleep(0.3)','time.sleep(3)'));chmodSync(join(dir,'worker'),0o700)
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=24:d=4','-f','lavfi','-i','sine=frequency=440:duration=4','-c:v','libx264','-c:a','aac','-threads','1',join(dir,'source.mp4')])
if(audioOnly)execFileSync('ffmpeg',['-v','error','-i',join(dir,'source.mp4'),'-vn',join(dir,'source.wav')])
applyOps(film.id,[{op:'addNode',node:{id:'source',type:audioOnly?'audio':'upload',name:audioOnly?'原音频':'原视频',params:{path:audioOnly?'source.wav':'source.mp4'}}},{op:'addNode',node:{id:'cut',type:'video-clip',params:{smartCut:true},data:{clipTimelineData:{sourceNodeIds:['source'],clips:[{id:'c',sourceNodeId:'source',type:audioOnly?'audio':'video',startTime:2,sourceOffset:.5,duration:1,playbackRate:2,zIndex:0}],subtitles:[]}}}},{op:'addEdge',edge:{sourceId:'source',targetId:'cut'}}])
const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:port,HOST:'127.0.0.1'},stdio:'ignore'})
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const test=readFileSync('scripts/smart-cut-stems-browser.js','utf8')
 const child=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'wave.png'),'--cookie','pop_sid='+sid,'--wait','1600','--step','tap body','--step',"eval welcomeGo();openSmartCut('cut')",'--step','wait 1000','--step','rtap [data-clip]','--step','hover [data-context=stems]','--step','shot '+join(dir,'submenu.png'),'--step','eval '+test,'--step','shot '+join(dir,'wave-preview.png'),'--step','wait 300','--eval','JSON.stringify({closed:!document.querySelector("#sc-workbench")})'],{env:{...process.env,SHOOT_PORT:process.env.SHOOT_PORT||String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
 let out='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d);const [code]=await once(child,'exit');writeFileSync(join(dir,'browser.log'),out)
 assert.equal(code,0,out);assert.ok(out.includes('"ok":true'),out);assert.ok(!/✗|Error:/.test(out),out)
 console.log('PASS stem menu, uncertain POST recovery, current trim/rate, failed save retry, undo; fixture worker only',dir)
}finally{server.kill()}
