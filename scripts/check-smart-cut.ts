import {renderEditorTimeline,validateEditorTimeline} from '../src/pipeline/smart-cut-timeline.ts'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {validateSmartCut} from '../src/domain/smart-cut.ts'
import {renderSmartCut,validateCutSegments,type CutSource} from '../src/pipeline/smart-cut.ts'
const exec=promisify(execFile)
const dir=await mkdtemp(join(tmpdir(),'smart-cut-test-'))
try {
  const settings={modeKey:'default',prompt:'先红后蓝',aspectRatio:'9:16',resolution:'480P',duration:2}
  assert.equal(validateSmartCut(settings,[{nodeId:'red',kind:'video',slotKey:'video'}]).modeKey,'default')
  assert.throws(()=>validateSmartCut(settings,[]))
  assert.throws(()=>validateSmartCut({...settings,duration:NaN},[]))
  assert.throws(()=>validateSmartCut(settings,[{nodeId:'red',kind:'image',slotKey:'video'}]))
  const sources: CutSource[]=[]
  for(const color of ['red','blue']) {
    const path=join(dir,color+'.mp4')
    await exec('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c='+color+':s=320x240:r=30','-t','1','-c:v','libx264','-threads','1',path])
    sources.push({nodeId:color,name:color,path,duration:1,hasAudio:false})
  }
  assert.throws(()=>validateCutSegments([{sourceNodeId:'other',sourceOffset:0,duration:1}],sources))
  assert.throws(()=>validateCutSegments([{sourceNodeId:'red',sourceOffset:.5,duration:1}],sources))
  assert.throws(()=>validateCutSegments([{sourceNodeId:'red',sourceOffset:0,duration:Infinity}],sources))
  const segments=[{sourceNodeId:'red',sourceOffset:.1,duration:.6},{sourceNodeId:'blue',sourceOffset:.2,duration:.5}]
  const output=join(dir,'out.mp4')
  const info=await renderSmartCut({sources,segments,...settings,workDir:dir,output})
  assert.equal(info.width,480)
  assert.equal(info.height,854)
  assert.equal(info.hasAudio,true)
  assert.ok(Math.abs(info.duration-1.1)<.15,JSON.stringify(info))
  for(const [at,channel] of [[.2,0],[.9,2]]) {
    const {stdout}=await exec('ffmpeg',['-v','error','-ss',String(at),'-i',output,'-vf','crop=100:100:(iw-100)/2:(ih-100)/2,scale=1:1','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer'})
    assert.ok(stdout[channel!]!>180,'expected source color at '+at)
    assert.ok(stdout[channel===0?2:0]!<40,'unexpected source order at '+at)
  }
  const timelineSources=sources.map(s=>({...s,kind:'video' as const}))
  const timeline={clips:[
    {id:'base',sourceNodeId:'red',type:'video',startTime:0,sourceOffset:0,duration:1,zIndex:0},
    {id:'overlay',sourceNodeId:'blue',type:'video',startTime:.4,sourceOffset:0,duration:.3,playbackRate:2,zIndex:1},
  ],subtitles:[],volume:1}
  assert.throws(()=>validateEditorTimeline({...timeline,volume:Infinity},timelineSources))
  assert.throws(()=>validateEditorTimeline({...timeline,clips:[{...timeline.clips[0],sourceNodeId:'foreign'}]},timelineSources))
  assert.throws(()=>validateEditorTimeline({...timeline,clips:[{...timeline.clips[0],playbackRate:99}]},timelineSources))
  // 变速 0.1–10 倍、音量增益 -60–+20 dB；视频轨全隐藏不让导
  assert.equal(validateEditorTimeline({...timeline,clips:[{...timeline.clips[0],duration:.1,speed:10,decibel:20}]},timelineSources).clips[0]!.speed,10)
  assert.throws(()=>validateEditorTimeline({...timeline,clips:[{...timeline.clips[0],duration:.09,speed:10.5}]},timelineSources),/speed/)
  assert.throws(()=>validateEditorTimeline({...timeline,clips:[{...timeline.clips[0],decibel:20.5}]},timelineSources),/decibel/)
  assert.throws(()=>validateEditorTimeline({...timeline,videoTrackHiddenPerTrack:[true,true]},timelineSources),/视频轨全隐藏，先显示一条/)
  const edited=join(dir,'timeline.mp4')
  const rendered=await renderEditorTimeline({sources:timelineSources,timeline,...settings,workDir:dir,output:edited})
  assert.equal(rendered.width,480);assert.equal(rendered.height,854)
  for(const [at,channel] of [[.2,0],[.55,2],[.85,0]]) {
    const {stdout}=await exec('ffmpeg',['-v','error','-ss',String(at),'-i',edited,'-vf','crop=100:100:(iw-100)/2:(ih-100)/2,scale=1:1','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer'})
    assert.ok(stdout[channel!]!>180,'timeline layering at '+at)
  }
  const transitionClips=[{id:'r',sourceNodeId:'red',type:'video',startTime:0,sourceOffset:0,duration:1,zIndex:0},{id:'b',sourceNodeId:'blue',type:'video',startTime:.6,sourceOffset:0,duration:1,zIndex:0}]
  for(const effect of ['fade','fadeblack','fadewhite']){
    const timeline={clips:transitionClips,transitions:[{fromClipId:'r',toClipId:'b',type:effect,duration:.4}]}
    const output=join(dir,effect+'.mp4')
    const result=await renderEditorTimeline({sources:timelineSources,timeline,aspectRatio:'4:3',resolution:'480P',workDir:dir,output})
    assert.ok(Math.abs(result.duration-1.6)<.1)
    const {stdout}=await exec('ffmpeg',['-v','error','-ss','0.8','-i',output,'-vf','scale=1:1','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer'})
    if(effect==='fade')assert.ok(stdout[0]!>70&&stdout[2]!>70&&stdout[1]!<30,'crossfade must mix red and blue: '+[...stdout])
    if(effect==='fadeblack')assert.ok([...stdout].every(v=>v<30),'black transition midpoint: '+[...stdout])
    if(effect==='fadewhite')assert.ok([...stdout].every(v=>v>220),'white transition midpoint: '+[...stdout])
  }
  const webm=join(dir,'export.webm')
  await renderEditorTimeline({sources:timelineSources,timeline,aspectRatio:'4:3',resolution:'480P',format:'WEBM',workDir:dir,output:webm})
  const codecs=await exec('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','json',webm])
  assert.deepEqual(JSON.parse(codecs.stdout).streams.map((s:{codec_name:string})=>s.codec_name),['vp9','opus'])
  const captioned=join(dir,'captioned.mp4')
  const captionTimeline={clips:[timeline.clips[0]],subtitles:[{id:'cue',start:.1,end:.9,text:'TEST 字幕',style:{fontSize:100,color:'#ffff00',outline:0}}]}
  assert.throws(()=>validateEditorTimeline({...captionTimeline,subtitles:[{...captionTimeline.subtitles[0],style:{fontSize:Infinity}}]},timelineSources))
  await renderEditorTimeline({sources:timelineSources,timeline:captionTimeline,aspectRatio:'4:3',resolution:'480P',workDir:dir,output:captioned})
  const caption=await exec('ffmpeg',['-v','error','-ss','0.5','-i',captioned,'-vf','crop=400:100:120:360','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer'})
  let yellow=0;for(let i=0;i<caption.stdout.length;i+=3)if(caption.stdout[i]!>170&&caption.stdout[i+1]!>170&&caption.stdout[i+2]!<60)yellow++
  assert.ok(yellow>100,'styled Chinese subtitles must be burned into output')
  // 新形状：transform、接点转场、逐轨隐藏
  const pixel=async (file:string,at:number,x:number,y:number)=>[...(await exec('ffmpeg',['-v','error','-ss',String(at),'-i',file,'-vf','crop=2:2:'+x+':'+y+',scale=1:1','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer'})).stdout]
  const split=join(dir,'split.mp4')
  await exec('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c=green:s=320x240:r=30,drawbox=x=160:y=0:w=160:h=240:color=red:t=fill','-t','1','-c:v','libx264','-threads','1',split])
  const sized=[...timelineSources.map(s=>({...s,width:320,height:240})),{nodeId:'split',name:'split',path:split,duration:1,hasAudio:false,kind:'video' as const,width:320,height:240}]
  const shape=(clips:object[],extra:object={})=>({clips,...extra})
  assert.throws(()=>validateEditorTimeline(shape([{id:'x',sourceNodeId:'red',startTime:0,sourceOffset:0,duration:1,transform:[[1,.2,0],[0,1,0]]}]),sized),/旋转/)
  assert.throws(()=>validateEditorTimeline(shape([{id:'x',sourceNodeId:'red',startTime:0,sourceOffset:0,duration:1,transitionIn:{type:'fade',duration:1}}]),sized),/紧挨着/)
  assert.throws(()=>validateEditorTimeline({...shape([{id:'x',sourceNodeId:'red',startTime:0,sourceOffset:0,duration:1}]),transition:'fade'},sized),/重新设置/)
  const legacy=validateEditorTimeline({clips:transitionClips,transitions:[{fromClipId:'r',toClipId:'b',type:'fade',duration:.4}],muted:true},sized,'4:3')
  assert.deepEqual(legacy.clips.map(c=>[c.startTime,c.duration,c.sourceOffset]),[[0,.8,0],[.8,.8,.2]])
  assert.deepEqual(legacy.clips[1]!.transitionIn,{type:'fade',duration:.4})
  assert.equal(legacy.videoAudioMuted,true);assert.equal(legacy.audioTrackMuted,true)
  // 缩到一半贴左上角：左上是红，右下是黑
  const quarter=join(dir,'quarter.mp4')
  await renderEditorTimeline({sources:sized,timeline:shape([{id:'q',sourceNodeId:'red',type:'video',startTime:0,sourceOffset:0,duration:1,transform:[[.5,0,0],[0,.5,0]]}]),aspectRatio:'4:3',resolution:'480P',workDir:dir,output:quarter})
  assert.ok((await pixel(quarter,.5,160,120))[0]!>180,'scaled clip in top-left')
  assert.ok((await pixel(quarter,.5,480,360)).every(v=>v<30),'outside scaled clip must be black')
  // 往右挪半个画布：只看得见素材左半（绿），画面左半是黑
  const shifted=join(dir,'shifted.mp4')
  await renderEditorTimeline({sources:sized,timeline:shape([{id:'s',sourceNodeId:'split',type:'video',startTime:0,sourceOffset:0,duration:1,transform:[[1,0,720],[0,1,0]]}]),aspectRatio:'4:3',resolution:'480P',workDir:dir,output:shifted})
  const seen=await pixel(shifted,.5,480,240)
  assert.ok(seen[1]!>100&&seen[0]!<60,'off-canvas clip must crop the left half of the source: '+seen)
  assert.ok((await pixel(shifted,.5,160,240)).every(v=>v<30),'left of shifted clip must be black')
  // 后段入点是 0、没有前余量：冻结首帧垫满，窗口中点照样是两色混合
  const frozen=join(dir,'frozen.mp4')
  const frozenInfo=await renderEditorTimeline({sources:sized,timeline:shape([{id:'r',sourceNodeId:'red',type:'video',startTime:0,sourceOffset:0,duration:.8},{id:'b',sourceNodeId:'blue',type:'video',startTime:.8,sourceOffset:0,duration:.8,transitionIn:{type:'fade',duration:.4}}]),aspectRatio:'4:3',resolution:'480P',workDir:dir,output:frozen})
  assert.ok(Math.abs(frozenInfo.duration-1.6)<.1,JSON.stringify(frozenInfo))
  const mid=await pixel(frozen,.8,320,240)
  assert.ok(mid[0]!>70&&mid[2]!>70,'centred crossfade with frozen head: '+mid)
  assert.ok((await pixel(frozen,.5,320,240))[0]!>180,'before the window only the outgoing clip')
  assert.ok((await pixel(frozen,1.2,320,240))[2]!>180,'after the window only the incoming clip')
  // 隐藏上面那条视频轨：叠在上面的蓝不出现
  const hidden=join(dir,'hidden.mp4')
  await renderEditorTimeline({sources:sized,timeline:{...timeline,videoTrackHiddenPerTrack:[false,true]},aspectRatio:'4:3',resolution:'480P',workDir:dir,output:hidden})
  const under=await pixel(hidden,.55,320,240)
  assert.ok(under[0]!>180&&under[2]!<40,'hidden track must not be drawn: '+under)
  const ctl=new AbortController();ctl.abort()
  await assert.rejects(()=>renderSmartCut({sources,segments,...settings,workDir:dir,output,signal:ctl.signal}))
  console.log('Smart cut: validation, source order, portrait output, silent audio, timing, transform, centred transitions, hidden tracks and cancellation passed')
} finally {await rm(dir,{recursive:true,force:true})}
