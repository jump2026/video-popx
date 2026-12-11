import {AnimationMixer,LoopOnce} from './three.module.js';
import {clipSample} from './director-clip-time.js';
export function cloneClips(source,target){
 const original=[],ids=new Map();source.traverse(node=>original.push(node));let index=0;target.traverse(node=>ids.set(original[index++].uuid,node.uuid));
 return (source.animations||[]).map(clip=>{const copy=clip.clone();for(const track of copy.tracks){const dot=track.name.indexOf('.'),id=track.name.slice(0,dot);if(ids.has(id))track.name=ids.get(id)+track.name.slice(dot);}return copy;});
}
export function createClipPlayer(root,clips){
 const mixer=new AnimationMixer(root),actions=new Map();
 const morphs=[];root.traverse(node=>{if(node.morphTargetInfluences)morphs.push({node,base:node.morphTargetInfluences.slice()});});
 return {
  clips:clips.map((clip,index)=>({index,name:clip.name||'动作 '+(index+1),duration:clip.duration})),
  evaluate(segments,time){
   mixer.stopAllAction();
   for(const {node,base} of morphs)node.morphTargetInfluences.splice(0,base.length,...base);
   for(const segment of segments||[]){
    const clip=clips[segment.clip],sample=clipSample(segment,time);
    if(!clip||!sample||sample.weight<=0)continue;
    // Separate actions also allow two slices of the same source clip to crossfade.
    let action=actions.get(segment.id);if(!action||action.getClip().userDataSourceIndex!==segment.clip){
     if(action){mixer.uncacheAction(action.getClip(),root);}
     const copy=clip.clone();copy.userDataSourceIndex=segment.clip;action=mixer.clipAction(copy);actions.set(segment.id,action);
    }
    action.reset();action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.paused=true;
    action.time=Math.min(clip.duration,sample.time);action.setEffectiveWeight(sample.weight);action.play();
   }
   const ids=new Set((segments||[]).map(s=>s.id));for(const [id,action] of actions)if(!ids.has(id)){mixer.uncacheAction(action.getClip(),root);actions.delete(id);}
   mixer.update(0);root.updateMatrixWorld(true);
  },
  dispose(){mixer.stopAllAction();mixer.uncacheRoot(root);actions.clear();}
 };
}
