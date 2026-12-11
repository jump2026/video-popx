export function clipSample(segment,time){
 if(time<segment.start||time>segment.end)return null;
 const length=segment.out-segment.in,elapsed=(time-segment.start)*segment.speed;
 const source=segment.loop?segment.in+elapsed%length:Math.min(segment.out,segment.in+elapsed);
 const fadeIn=segment.fadeIn?Math.min(1,(time-segment.start)/segment.fadeIn):1;
 const fadeOut=segment.fadeOut?Math.min(1,(segment.end-time)/segment.fadeOut):1;
 return {time:source,weight:segment.weight*Math.max(0,Math.min(fadeIn,fadeOut))};
}
