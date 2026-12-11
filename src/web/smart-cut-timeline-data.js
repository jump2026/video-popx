import {buildOverlay,parseOverlay} from './smart-cut-overlay.js'
import {dropBrokenTransitions} from './smart-cut-shape.js'
// Keep input membership separately from clips: deleting a clip is not disconnecting its source.
export function reconcileSources(state,sources){
 const ids=sources.map(s=>s.nodeId),hadManifest=Array.isArray(state.sourceNodeIds)
 const known=new Set(hadManifest?state.sourceNodeIds:ids)
 const added=sources.filter(s=>!known.has(s.nodeId))
 const removed=state.clips.filter(c=>!ids.includes(c.sourceNodeId)),kept=state.clips.filter(c=>ids.includes(c.sourceNodeId))
 const track=c=>(c.type==='audio'?'a':'v')+(c.zIndex||0),cuts=new Map()
 // Only close time occupied solely by disconnected clips; preserve overlaps with retained clips.
 for(const key of new Set(removed.map(track))){
  const gone=removed.filter(c=>track(c)===key),stay=kept.filter(c=>track(c)===key)
  const points=[...new Set([...gone,...stay].flatMap(c=>[c.startTime,c.startTime+c.duration]))].sort((a,b)=>a-b),ranges=[]
  for(let i=0;i<points.length-1;i++){const a=points[i],b=points[i+1],mid=(a+b)/2;if(gone.some(c=>mid>=c.startTime&&mid<c.startTime+c.duration)&&!stay.some(c=>mid>=c.startTime&&mid<c.startTime+c.duration))ranges.push([a,b])}
  cuts.set(key,ranges)
 }
 const move=(time,key)=>time-(cuts.get(key)||[]).reduce((sum,[a,b])=>sum+Math.max(0,Math.min(time,b)-a),0)
 const clips=kept.map(c=>({...c,startTime:move(c.startTime,track(c))}))
 dropBrokenTransitions(clips)
 // 文字层跟着主视频轨收拢：卡片的起止都按 v0 挪，挤没了的丢掉
 let overlayHtmlInline=state.overlayHtmlInline||''
 if(overlayHtmlInline&&cuts.has('v0')){
  const o=parseOverlay(overlayHtmlInline)
  const cues=o.cues.map(c=>{const start=move(c.start,'v0'),end=move(c.start+c.duration,'v0');return {...c,start,duration:end-start}}).filter(c=>c.duration>=.04)
  overlayHtmlInline=cues.length?buildOverlay(cues,{width:o.width,height:o.height,duration:Math.max(o.duration||0,...cues.map(c=>c.start+c.duration)),subtitlesHidden:o.subtitlesHidden}):''
 }
 let at=Math.max(0,...clips.filter(c=>c.type!=='audio').map(c=>c.startTime+c.duration))
 let truncated=false
 for(const source of added){
  const audio=source.kind==='audio',duration=Math.min(source.duration,Math.max(0,300-(audio?0:at)))
  if(duration<.04||clips.length>=60){truncated=true;continue}
  if(duration<source.duration)truncated=true
  const clip={id:crypto.randomUUID(),sourceNodeId:source.nodeId,type:audio?'audio':'video',zIndex:0,startTime:audio?0:at,duration,sourceOffset:0,speed:1,transform:[[1,0,0],[0,1,0]],decibel:0,sourceDuration:source.duration}
  if(!audio&&source.width&&source.height){clip.width=source.width;clip.height=source.height}
  clips.push(clip)
  if(!audio)at+=duration
 }
 return {state:{...state,clips,overlayHtmlInline,sourceNodeIds:ids},added:clips.length-kept.length,removed:removed.length,truncated,changed:JSON.stringify(state.sourceNodeIds)!==JSON.stringify(ids)||removed.length>0||clips.length!==state.clips.length}
}
