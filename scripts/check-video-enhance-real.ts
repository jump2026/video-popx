/** Explicit live acceptance: one short clip, at most 6 points for professional, 5 otherwise. */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
if(process.env.ENHANCE_TEST_REAL!=='1')throw Error('Set ENHANCE_TEST_REAL=1 to run one paid gateway acceptance')
const dir=process.env.ENHANCE_REAL_DIR||mkdtempSync('/tmp/popx-enhance-real-')
if(!dir.startsWith('/tmp/popx-enhance-real-'))throw Error('Use an isolated acceptance directory')
process.env.DATA_DIR=dir
process.env.POPX_OPEN_STORAGE_CLIENT_ID=''
process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
const {films,nodes,artifacts}=await import('../src/db/index.ts')
const hd=await import('../src/domain/video-enhance.ts')
const owner='enhance-real-acceptance',stateFile=join(dir,'acceptance.json')
const version=process.env.ENHANCE_REAL_VERSION||'fast'
if(!['fast','standard','generative','professional'].includes(version))throw Error('Unknown enhancement version')
const parameters={version,resolution:'1080p',fps:version==='professional'?30:24,...(version==='standard'?{scene:'common'}:{}),...(version==='professional'?{bit_depth:8,bitrate:5000}:{})}
let state:{id:string;quoteId?:string;started:number;parameters?:Record<string,unknown>}
if(existsSync(stateFile))state=JSON.parse(readFileSync(stateFile,'utf8'))
else{
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24','-f','lavfi','-i','sine=frequency=660:sample_rate=48000','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',join(dir,'source.mp4')])
  const film=films.create({title:'高清真实验收',ownerSub:owner})
  const source=nodes.create(film.id,{type:'upload',params:{path:'source.mp4'}})
  const j=await hd.createEnhanceDraft(owner,source.id,'live-one')
  state={id:j.id,started:Date.now(),parameters};writeFileSync(stateFile,JSON.stringify(state))
}
console.log('Live acceptance directory:',dir)
const maxPoints=(state.parameters?.version||version)==='professional'?6:5
let j=await hd.refreshEnhance(owner,state.id)
if(j.status==='draft'){
  j=await hd.quoteEnhance(owner,state.id,state.parameters||parameters)
  state.quoteId=j.quoteId;writeFileSync(stateFile,JSON.stringify(state))
  console.log('Quote:',JSON.stringify(j.quote))
}
if(j.status==='draft'||j.status==='uncertain'){
  j=await hd.confirmEnhance(owner,state.id,state.quoteId!,points=>{if(!Number.isFinite(points)||points>maxPoints)throw Error('Acceptance exceeds point ceiling: '+maxPoints)})
}
for(let i=0;i<80&&j.status!=='completed'&&j.status!=='failed';i++){
  console.log('Status:',j.status,'elapsed seconds:',Math.round((Date.now()-state.started)/1000))
  await new Promise(r=>setTimeout(r,15000))
  j=await hd.refreshEnhance(owner,state.id)
}
assert.equal(j.status,'completed',j.message||'Not completed; resume using ENHANCE_REAL_DIR')
const a=artifacts.get(j.artifactId!)!
const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',join(dir,a.path!)],{encoding:'utf8'}))
const video=probe.streams.find((s:any)=>s.codec_type==='video'),audio=probe.streams.find((s:any)=>s.codec_type==='audio')
const report={parameters:state.parameters||parameters,normalizedParameters:j.parameters,status:j.status,points:j.points,elapsedSeconds:(Date.now()-state.started)/1000,width:video.width,height:video.height,fps:video.avg_frame_rate,pixelFormat:video.pix_fmt,videoBitrate:video.bit_rate,duration:Number(probe.format.duration),hasAudio:!!audio}
writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report))
assert.equal(video.width,1920);assert.equal(video.height,1080);assert.ok(audio,'audio must be preserved')
const [num,den]=video.avg_frame_rate.split('/').map(Number)
assert.equal(num/den,Number((state.parameters||parameters).fps),'requested frame rate must be delivered')
assert.ok(Math.abs(Number(probe.format.duration)-2)<0.2,'duration must remain stable')
assert.ok(Number(j.points)>=0&&Number(j.points)<=maxPoints,'settled charge within acceptance ceiling')
console.log('PASS real upload, quote, submit, collect, dimensions, duration, audio and settlement; visual quality still requires review')
