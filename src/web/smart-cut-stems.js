import {clipSpeed} from './smart-cut-shape.js'
// A stem is generated for the full source; use the current clip's source interval.
export function stemTimeline(timeline,job,source){
 const next=structuredClone(timeline),clip=next.clips.find(c=>c.id===job.timeline?.clipId&&c.sourceNodeId===job.nodeId)
 if(!clip)throw Error('原片段已删除或更换，分离产物已保留在画布，请手动使用')
 if(clip.sourceOffset+clip.duration*clipSpeed(clip)>source.duration+.05)throw Error('分离音频时长不足，未替换原片段')
 next.clips=next.clips.filter(c=>c.stemForClipId!==clip.id)
 if(next.clips.length>=60)throw Error('时间线已达到60片段上限，请删除片段后重试回填')
 const layer=Array.from({length:8},(_,i)=>i).find(i=>!next.clips.some(c=>c.type==='audio'&&(c.zIndex||0)===i&&c.startTime<clip.startTime+clip.duration&&clip.startTime<c.startTime+c.duration))
 if(layer===undefined)throw Error('音频轨道已满，请空出轨道后重试回填')
 const {transitionIn,width,height,embedAudioMuted,muted,playbackRate,linkedVideoClipId,...rest}=clip
 next.clips.push({...rest,id:'stem-'+job.id,sourceNodeId:source.nodeId,type:'audio',speed:clipSpeed(clip),transform:[[1,0,0],[0,1,0]],sourceDuration:source.duration,zIndex:layer,stemForClipId:clip.id})
 clip.embedAudioMuted=true;delete clip.muted
 next.sourceNodeIds=[...new Set([...(next.sourceNodeIds||next.clips.map(c=>c.sourceNodeId)),source.nodeId])]
 return next
}
