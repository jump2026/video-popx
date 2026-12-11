import * as T from './three.module.js';
import {PoseFilter} from './director-retarget.js';
import {PersonTracker,handAngles,faceWeights} from './director-mocap-data.js';
export function landmarkAngles(points){
 const result={},down=new T.Vector3(0,-1,0);
 for(const [side,a,b,c,upper,lower] of [['left',11,13,15,'Arm','Elbow'],['right',12,14,16,'Arm','Elbow'],['left',23,25,27,'Leg','Knee'],['right',24,26,28,'Leg','Knee']]){
  if(![a,b,c].every(i=>points[i]&&points[i].visibility>=.6))continue;
  const direction=(a,b)=>new T.Vector3(points[b].x-points[a].x,points[a].y-points[b].y,points[a].z-points[b].z).normalize();
  const q=new T.Quaternion().setFromUnitVectors(down,direction(a,b));
  const local=direction(b,c).applyQuaternion(q.clone().invert());
  const elbow=new T.Quaternion().setFromUnitVectors(down,local);
  const angles=q=>{const e=new T.Euler().setFromQuaternion(q);return [e.x,e.y,e.z].map(T.MathUtils.radToDeg);};
  result[side+upper]=angles(q);result[side+lower]=angles(elbow);
 }
 return result;
}
export class DirectorMocap {
 constructor(video,onFrame,onStatus,options={}){this.video=video;this.onFrame=onFrame;this.onStatus=onStatus;this.options={...options,numPoses:Math.max(1,Math.min(4,Math.floor(Number(options.numPoses)||1)))};this.closed=false;this.paused=false;this.last=-1;this.filters=[];this.tracker=new PersonTracker(this.options.numPoses);this.filter=new PoseFilter();}
 async start(){
  this.onStatus('动捕模型加载中…');
  const {FilesetResolver,PoseLandmarker,FaceLandmarker,HandLandmarker}=await import('./vision_bundle.js');
  const files=await FilesetResolver.forVisionTasks('/director/wasm');if(this.closed)return;
  this.model=await PoseLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'/director/pose_landmarker_lite.task'},runningMode:'VIDEO',numPoses:this.options.numPoses||1});
  if(this.closed){this.model.close();return;}
  if(this.options.face){this.face=await FaceLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'/director/face_landmarker.task'},runningMode:'VIDEO',numFaces:this.options.numPoses||1,outputFaceBlendshapes:true});if(this.closed){this.face.close();return;}}
  if(this.options.hands){this.hands=await HandLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'/director/hand_landmarker.task'},runningMode:'VIDEO',numHands:(this.options.numPoses||1)*2});if(this.closed){this.hands.close();return;}}
  if(this.options.file){
   this.url=URL.createObjectURL(this.options.file);this.video.src=this.url;this.video.loop=false;this.video.onended=()=>{this.paused=true;this.onStatus('视频捕捉完成，动作已保留');};
   this.video.onseeking=()=>{this.last=-1;this.filters=[];this.tracker=new PersonTracker(this.options.numPoses||1);};
  }else{this.onStatus('请允许摄像头访问');this.stream=await navigator.mediaDevices.getUserMedia({video:{width:640,height:480},audio:false});if(this.closed){this.stream.getTracks().forEach(t=>t.stop());return;}this.video.srcObject=this.stream;}
  await this.video.play();if(this.closed)return;this.startedAt=performance.now();this.onStatus('动作捕捉运行中，请让人物完整进入画面');this.tick();
 }
 setPaused(value){if(value===this.paused)return;if(value)this.pauseAt=performance.now();else this.pausedMs=(this.pausedMs||0)+performance.now()-(this.pauseAt||performance.now());this.paused=value;if(this.options.file){if(value)this.video.pause();else this.video.play().catch(e=>this.onStatus(e.message));}}
 tick(){
  if(this.closed)return;this.timer=setTimeout(()=>this.tick(),Math.max(50,Math.round(1000/(this.options.sampleRate||10))));if(this.paused||this.video.readyState<2||this.last===this.video.currentTime)return;this.last=this.video.currentTime;
  try{
   const now=performance.now(),result=this.model.detectForVideo(this.video,now),normalized=result.landmarks||[],matches=this.tracker.update(normalized,now),frames=new Map();
   for(const match of matches){const points=result.worldLandmarks?.[match.index];if(!points)continue;const filter=this.filters[match.slot]||=(new PoseFilter());frames.set(match.index,{actorIndex:match.slot,angles:filter.update(landmarkAngles(points),now),morphs:{}});}
   const nearest=(point,indices)=>{let best=null,distance=.3;for(const [index,frame] of frames)for(const i of indices){const target=normalized[index]?.[i];if(!target)continue;const d=Math.hypot(point.x-target.x,point.y-target.y);if(d<distance){best=frame;distance=d;}}return best;};
   if(this.face){const faces=this.face.detectForVideo(this.video,now);for(let i=0;i<(faces.faceLandmarks?.length||0);i++){let frame=nearest(faces.faceLandmarks[i][1],[0]);if(!frame&&this.options.numPoses===1&&faces.faceLandmarks.length===1){frame={actorIndex:0,angles:{},morphs:{}};frames.set(0,frame);}if(frame)frame.morphs=faceWeights(faces.faceBlendshapes?.[i]?.categories);}}
   if(this.hands){const hands=this.hands.detectForVideo(this.video,now);for(let i=0;i<(hands.landmarks?.length||0);i++){
    const wrist=hands.landmarks[i][0],frame=nearest(wrist,[15,16]);if(!frame)continue;const match=matches.find(m=>m.slot===frame.actorIndex),body=match?normalized[match.index]:null;if(!body)continue;const distance=p=>p?Math.hypot(wrist.x-p.x,wrist.y-p.y):Infinity;const side=distance(body[15])<=distance(body[16])?'left':'right';Object.assign(frame.angles,handAngles(hands.worldLandmarks?.[i],side));
   }}
   for(const frame of frames.values())if(Object.keys(frame.angles).length||Object.keys(frame.morphs).length){
    /* Keep the existing angle/morph callback for live scene preview, while
     * also exposing the full 33-point pair for the project-scoped reference
     * capture stream. The raw video never leaves this browser. */
    const match=matches.find(m=>m.slot===frame.actorIndex),poseIndex=match?.index;
    const landmarks=poseIndex===undefined?undefined:normalized[poseIndex],worldLandmarks=poseIndex===undefined?undefined:result.worldLandmarks?.[poseIndex];
    this.onFrame(frame.angles,{actorIndex:frame.actorIndex,morphs:frame.morphs,sourceTime:this.options.file?this.video.currentTime:(now-this.startedAt-(this.pausedMs||0))/1000,landmarks,worldLandmarks});
   }
   this.onStatus(frames.size?'正在捕捉 · '+frames.size+' 人；遮挡时保留最后可信姿态':'未检测到人物，姿态已保持');
   }catch(e){this.onStatus(e.message);this.stop();}
 }
 stop(){if(this.closed)return;this.closed=true;clearTimeout(this.timer);this.stream?.getTracks().forEach(t=>t.stop());this.model?.close();this.face?.close();this.hands?.close();this.video.pause();this.video.onended=this.video.onseeking=null;this.video.srcObject=null;if(this.url){this.video.removeAttribute('src');this.video.load();URL.revokeObjectURL(this.url);this.url=null;}}
}
