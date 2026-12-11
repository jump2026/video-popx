// Stateless evaluation shared by playback, seeking and recording.
export function curveValue(value,curve,points=[.25,.1,.25,1]){
 const x=Math.max(0,Math.min(1,value));
 if(curve==='smooth')return x*x*(3-2*x);
 if(curve==='in')return x*x;
 if(curve==='out')return 1-(1-x)**2;
 if(curve==='inout')return x<.5?2*x*x:1-2*(1-x)**2;
 if(curve!=='bezier'||x===0||x===1)return x;
 const [x1,y1,x2,y2]=points,at=(t,a,b)=>3*(1-t)**2*t*a+3*(1-t)*t*t*b+t**3;
 let lo=0,hi=1;for(let i=0;i<30;i++){const mid=(lo+hi)/2;if(at(mid,x1,x2)<x)lo=mid;else hi=mid;}return at((lo+hi)/2,y1,y2);
}
