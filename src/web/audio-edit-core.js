export const SPEED_STOPS=[.1,.5,1,1.5,2,3,4];
export function speedFromSlider(value){const i=Math.max(0,Math.min(6,Number(value)));const n=Math.min(5,Math.floor(i));return Math.round((SPEED_STOPS[n]+(SPEED_STOPS[n+1]-SPEED_STOPS[n])*(i-n))*100)/100;}
export function sliderFromSpeed(speed){const v=Math.max(.1,Math.min(4,speed));let i=0;while(i<5&&v>SPEED_STOPS[i+1])i++;return i+(v-SPEED_STOPS[i])/(SPEED_STOPS[i+1]-SPEED_STOPS[i]);}

// Reference uses a 1024-sample Hann overlap-add with a fixed output hop of 256.
export function stretchAudio(channels,speed){
 if(!Number.isFinite(speed)||speed<.1||speed>4)throw Error('变速倍率应为0.1至4');
 const size=Math.round(channels[0].length/speed),hop=Math.round(256*speed),window=Float32Array.from({length:1024},(_,i)=>.5*(1-Math.cos(2*Math.PI*i/1023)));
 if(size*channels.length>48_000_000)throw Error('变速后的音频超过本地内存预算');
 return channels.map(input=>{
  const output=new Float32Array(size+1024),weight=new Float32Array(size+1024);
  for(let target=0,source=0;target<size;target+=256,source+=hop)for(let j=0;j<1024;j++){output[target+j]+=(input[source+j]??0)*window[j];weight[target+j]+=window[j];}
  for(let i=0;i<size;i++)output[i]=weight[i]>1e-4?output[i]/weight[i]:0;
  return output.subarray(0,size);
 });
}
export function wavBytes(channels,sampleRate){
 const count=channels.length,length=channels[0].length,buffer=new ArrayBuffer(44+length*count*2),v=new DataView(buffer);
 const text=(offset,s)=>[...s].forEach((c,i)=>v.setUint8(offset+i,c.charCodeAt(0)));
 text(0,'RIFF');v.setUint32(4,buffer.byteLength-8,true);text(8,'WAVE');text(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,count,true);v.setUint32(24,sampleRate,true);v.setUint32(28,sampleRate*count*2,true);v.setUint16(32,count*2,true);v.setUint16(34,16,true);text(36,'data');v.setUint32(40,buffer.byteLength-44,true);
 for(let i=0,offset=44;i<length;i++)for(const ch of channels){const s=Math.max(-1,Math.min(1,ch[i]));v.setInt16(offset,s<0?s*32768:s*32767,true);offset+=2;}
 return buffer;
}
export function parseAudioCuts(text,duration){
 const input=String(text).trim().replaceAll('：',':'),time=s=>s.includes(':')?s.split(':').reduce((a,b)=>a*60+Number(b),0):Number(s);
 const atom='(?:\\d+:)?\\d+(?:\\.\\d+)?';
 const matches=[...input.matchAll(new RegExp('('+atom+')\\s*(?:秒)?\\s*[-–—~～至到]\\s*('+atom+')','g'))];
 const ranges=matches.map(m=>[time(m[1]),time(m[2])]);
 if(ranges.length){
  for(const [a,b] of ranges)if(a<0||b<=a||b>duration+.02)throw Error('截取区间必须在音频时长内，且终点晚于起点');
  if(/删除|去掉|移除/.test(input)){
   ranges.sort((a,b)=>a[0]-b[0]);const keep=[];let at=0;
   for(const [a,b] of ranges){if(a>at)keep.push([at,a]);at=Math.max(at,b);}if(at<duration)keep.push([at,duration]);
   if(!keep.length)throw Error('不能删除整段音频');return [keep];
  }
  return ranges.map(r=>[r]);
 }
 if(/切开|切分|分割/.test(input)){
  const points=[...new Set([...input.matchAll(new RegExp(atom,'g'))].map(m=>time(m[0])))].sort((a,b)=>a-b);
  if(points.length&&points.every(p=>p>0&&p<duration)){const all=[0,...points,duration];return all.slice(1).map((end,i)=>[[all[i],end]]);}
 }
 throw Error('请写明截取、删除的秒数区间，或需要切开的时间点');
}
