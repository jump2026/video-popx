import assert from 'node:assert/strict'
import {mkdtempSync,existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
const input=process.argv[2],audioOnly=process.argv.includes("--audio")
if(!input||!existsSync(input))throw Error('提供一份本地人声与背景音混合样本 WAV')
const dir=mkdtempSync('/tmp/popx-audio-real-http-');process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(22000+Math.floor(Math.random()*9000))
const {users,sessions,films,nodes}=await import('../src/db/index.ts')
const {probe}=await import('../src/pipeline/assemble.ts')
const {renderEditorTimeline}=await import('../src/pipeline/smart-cut-timeline.ts')
// @ts-ignore Browser helper is shared directly to verify the actual result mapping.
const {stemTimeline}=await import('../src/web/smart-cut-stems.js')
users.upsert({sub:'real-audio-test',username:'real-audio-test',name:'真实分离验证',picture:''},'real-audio-test')
const film=films.create({title:'真实音源分离验收',ownerSub:'real-audio-test'}),sid=sessions.create('real-audio-test')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24','-i',resolve(input),'-shortest','-c:v','libx264','-c:a','aac',join(dir,'source.mp4')])
if(audioOnly)execFileSync('ffmpeg',['-v','error','-i',resolve(input),join(dir,'source.wav')])
const originalAudio=audioOnly?readFileSync(join(dir,'source.wav')):null
const original=readFileSync(join(dir,'source.mp4'))
const expected=await probe(join(dir,'source.mp4'))
const n=nodes.create(film.id,{type:audioOnly?'audio':'upload',name:'人声背景混合',params:{path:audioOnly?'source.wav':'source.mp4'}})
const timeline={sourceNodeIds:[n.id],clips:[{id:'real-clip',sourceNodeId:n.id,type:audioOnly?'audio':'video',startTime:0,sourceOffset:.5,duration:2,playbackRate:1.5,zIndex:0}],subtitles:[]}
assert.ok(expected.duration>=3.5,'real sample must contain at least 3.5 seconds')
const target=nodes.create(film.id,{type:'video-clip',params:{smartCut:true},data:{clipTimelineData:timeline}})
const evidence:unknown[]=[],stems:Buffer[]=[]
const base='http://127.0.0.1:'+process.env.PORT,server=spawn('node',['src/server.ts'],{env:process.env,stdio:'ignore'})
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const headers={cookie:'pop_sid='+sid,'content-type':'application/json'}
 for(const pick of ['vocals','background']){
  const at=Date.now()
  const start=await fetch(base+'/api/films/'+film.id+'/audio-separation',{method:'POST',headers,body:JSON.stringify({nodeId:n.id,pick,requestId:pick+'-real',timeline:{nodeId:target.id,clipId:'real-clip'}})})
  assert.equal(start.status,202);const {job}=await start.json() as any
  let result:any
  while(Date.now()-at<180000){
   const state=await(await fetch(base+'/api/films/'+film.id+'/audio-separation',{headers})).json() as any
   result=state.jobs.find((j:any)=>j.id===job.id)
   if(['done','error'].includes(result.status))break
   await new Promise(r=>setTimeout(r,1000))
  }
  assert.equal(result.status,'done',result.message??'finishes before test deadline')
  assert.equal(result.result.nodes.length,audioOnly?1:2)
  for(const output of result.result.nodes){
   const info=await probe(join(dir,output.path));assert.equal(info.hasAudio,output.type==='audio');assert.ok(Math.abs(info.duration-(output.type==='audio'?expected.audioDuration:expected.videoDuration))<.2)
   const media=await fetch(base+'/media/'+output.path,{headers});assert.equal(media.status,200);assert.ok((await media.arrayBuffer()).byteLength>1000)
  }
  assert.deepEqual(readFileSync(join(dir,'source.mp4')),original)
  const audio=result.result.nodes.find((o:any)=>o.type==='audio'),audioPath=join(dir,audio.path),audioInfo=await probe(audioPath)
  stems.push(readFileSync(audioPath))
  const mapped=stemTimeline(timeline,result,{nodeId:audio.id,duration:audioInfo.duration})
  assert.equal(mapped.clips[0].embedAudioMuted,true)
  assert.equal(mapped.clips[1].sourceOffset,.5);assert.equal(mapped.clips[1].speed,1.5);assert.equal(mapped.clips[1].duration,2)
  if(audioOnly){assert.deepEqual(readFileSync(join(dir,'source.wav')),originalAudio);mapped.clips.push({id:'picture',sourceNodeId:'picture',type:'video',startTime:0,sourceOffset:.5,duration:2,speed:1.5,zIndex:0,embedAudioMuted:true})}
  const output=join(dir,pick+'-timeline.mp4')
  const rendered=await renderEditorTimeline({sources:[{nodeId:n.id,name:'原素材',path:join(dir,audioOnly?'source.wav':'source.mp4'),duration:expected.duration,hasAudio:true,kind:audioOnly?'audio':'video'},{nodeId:'picture',name:'画面',path:join(dir,'source.mp4'),duration:expected.duration,hasAudio:true,kind:'video'},{nodeId:audio.id,name:pick,path:audioPath,duration:audioInfo.duration,hasAudio:true,kind:'audio'}],timeline:mapped,aspectRatio:'16:9',resolution:'480P',output,workDir:join(dir,pick+'-render')})
  assert.ok(Math.abs(rendered.duration-2)<.15);assert.equal(rendered.hasAudio,true)
  // Compare exported PCM to an independent trim/tempo transform of the stem.
  const pcm=(path:string,filter?:string)=>execFileSync('ffmpeg',['-v','error','-i',path,...filter?['-af',filter]:[],'-vn','-ac','1','-ar','16000','-f','f32le','pipe:1'])
  const actual=pcm(output),reference=pcm(audioPath,'atrim=start=0.5:end=3.5,asetpts=PTS-STARTPTS,atempo=1.5')
  let dot=0,aa=0,bb=0;const samples=Math.min(actual.length,reference.length)/4
  // AAC and atempo packet boundaries change waveform phase; compare 50ms RMS envelopes.
  for(let i=1600;i+800<samples-1600;i+=800){let a=0,b=0;for(let j=i;j<i+800;j++){a+=actual.readFloatLE(j*4)**2;b+=reference.readFloatLE(j*4)**2}a=Math.sqrt(a/800);b=Math.sqrt(b/800);dot+=a*b;aa+=a*a;bb+=b*b}
  const correlation=dot/Math.sqrt(aa*bb);assert.ok(correlation>.95,'exported stem envelope mismatch: '+correlation)
  evidence.push({audioOnly,pick,jobId:job.id,seconds:(Date.now()-at)/1000,output,sourceOffset:.5,playbackRate:1.5,duration:rendered.duration,correlation})
  console.log('PASS real '+pick+': '+((Date.now()-at)/1000).toFixed(1)+'s; audio/video readable; source unchanged')
 }
 assert.ok(!stems[0]!.equals(stems[1]!),'model returned identical stems')
 writeFileSync(join(dir,'verification.json'),JSON.stringify(evidence,null,2))
 console.log(dir)
}finally{server.kill()}
