// Source observations stay separate from saved scene objects and Three.js bones.
export const fingerNames=['Thumb','Index','Middle','Ring','Pinky'];
export const fingerKeys=['left','right'].flatMap(side=>fingerNames.flatMap(name=>[1,2,3].map(i=>side+name+i)));
const finitePoint=p=>p&&[p.x,p.y,p.z].every(Number.isFinite);
export function handAngles(points,side){
 if(!['left','right'].includes(side)||points?.length!==21||!points.every(finitePoint))return {};
 const out={},vector=(a,b)=>[b.x-a.x,b.y-a.y,b.z-a.z];
 for(let f=0;f<5;f++)for(let j=0;j<3;j++){
  const i=1+f*4+j,a=vector(points[j===0?0:i-1],points[i]),b=vector(points[i],points[i+1]),la=Math.hypot(...a),lb=Math.hypot(...b);if(la<1e-6||lb<1e-6)continue;
  const bend=Math.acos(Math.max(-1,Math.min(1,a.reduce((sum,v,k)=>sum+v*b[k],0)/(la*lb))))*180/Math.PI;
  out[side+fingerNames[f]+(j+1)]=[Math.min(120,bend),0,0];
 }
 return out;
}
export function faceWeights(categories){
 const out={};for(const c of categories||[])if(typeof c.categoryName==='string'&&c.categoryName!=='_neutral'&&Number.isFinite(c.score))out[c.categoryName]=Math.max(0,Math.min(1,c.score));return out;
}
export function mappedFaceWeights(weights,names){
 const aliases={'まばたき':['eyeBlinkLeft','eyeBlinkRight'],'ウィンク':['eyeBlinkLeft'],'ウィンク右':['eyeBlinkRight'],'あ':['jawOpen'],'い':['mouthSmileLeft','mouthSmileRight'],'う':['mouthPucker'],'にこり':['mouthSmileLeft','mouthSmileRight']},out={};
 for(const name of names){if(weights[name]!==undefined)out[name]=weights[name];else if(aliases[name])out[name]=aliases[name].reduce((v,k)=>v+(weights[k]||0),0)/aliases[name].length;}
 return out;
}
/** Match pelvis centers across frames instead of binding the detector's unstable result order. */
export class PersonTracker {
 constructor(limit=1){this.limit=limit;this.slots=[];}
 update(landmarks,now){
  const points=(landmarks||[]).map((p,index)=>({index,x:((p[23]||p[0]).x+(p[24]||p[0]).x)/2,y:((p[23]||p[0]).y+(p[24]||p[0]).y)/2})).filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y));
  const pairs=[];for(let slot=0;slot<this.slots.length;slot++){const old=this.slots[slot];if(!old||now-old.at>1500)continue;for(const p of points){const distance=Math.hypot(p.x-old.x,p.y-old.y);if(distance<.3)pairs.push({slot,p,distance});}}
  pairs.sort((a,b)=>a.distance-b.distance);const used=new Set(),taken=new Set(),out=[];
  for(const {slot,p} of pairs)if(!used.has(p.index)&&!taken.has(slot)){used.add(p.index);taken.add(slot);this.slots[slot]={...p,at:now};out.push({slot,index:p.index});}
  for(const p of points.sort((a,b)=>a.x-b.x)){if(used.has(p.index))continue;const slot=Array.from({length:this.limit},(_,i)=>i).find(i=>!taken.has(i)&&(!this.slots[i]||now-this.slots[i].at>1500));if(slot===undefined)continue;this.slots[slot]={...p,at:now};taken.add(slot);out.push({slot,index:p.index});}
  return out;
 }
}
