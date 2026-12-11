// Offline VDA window semantics (Apache-2.0; see scripts/depth/LICENSE-Video-Depth-Anything).
export const KEYFRAMES=[0,12,24,25,26,27,28,29,30,31],WINDOW=32,OVERLAP=10,STEP=22,INTERP=8;
export function dimensions(width,height,resolution) {
 const size=resolution==='720p'?720:480,scale=size/Math.min(width,height);
 const w=Math.round(width*scale/2)*2,h=Math.round(height*scale/2)*2;
 if(Math.max(w,h)>4096)throw Error('视频画幅过于狭长，请先裁切');
 const ratio=Math.max(h,w)/Math.min(h,w);
 const input=ratio>1.78?Math.round(Math.floor(518*1.777/ratio)/14)*14:518;
 const k=input/Math.min(h,w);
 const fit=x=>{let n=Math.round(x/14)*14;return n<input?Math.ceil(x/14)*14:n;};
 return {width:w,height:h,modelWidth:fit(w*k),modelHeight:fit(h*k)};
}
function cubic(t){t=Math.abs(t);return t<=1?1.25*t*t*t-2.25*t*t+1:t<2?-.75*t*t*t+3.75*t*t-6*t+3:0;}
// DINOv2 uses bicubic positional interpolation with the upstream 0.1 offset.
export function positionEmbedding(base,ph,pw) {
 if(ph===37&&pw===37)return base.slice();
 const c=384,out=new Float32Array((ph*pw+1)*c);out.set(base.subarray(0,c));
 for(let y=0;y<ph;y++)for(let x=0;x<pw;x++){
  const sy=(y+.5)*37/(ph+.1)-.5,sx=(x+.5)*37/(pw+.1)-.5;
  const iy=Math.floor(sy),ix=Math.floor(sx),dst=(1+y*pw+x)*c;
  for(let dy=-1;dy<=2;dy++)for(let dx=-1;dx<=2;dx++){
   const weight=cubic(sy-iy-dy)*cubic(sx-ix-dx);
   const src=(1+Math.max(0,Math.min(36,iy+dy))*37+Math.max(0,Math.min(36,ix+dx)))*c;
   for(let k=0;k<c;k++)out[dst+k]+=base[src+k]*weight;
  }
 }
 return out;
}
export function normalizeRGBA(data,width,height) {
 const n=width*height,out=new Float32Array(n*3),mean=[.485,.456,.406],std=[.229,.224,.225];
 for(let i=0;i<n;i++)for(let c=0;c<3;c++)out[c*n+i]=(data[i*4+c]/255-mean[c])/std[c];
 return out;
}
export function resizeDepth(data,sw,sh,w,h) {
 const out=new Float32Array(w*h);
 for(let y=0;y<h;y++){
  const sy=h===1?0:y*(sh-1)/(h-1),y0=Math.floor(sy),y1=Math.min(y0+1,sh-1),fy=sy-y0;
  for(let x=0;x<w;x++){
   const sx=w===1?0:x*(sw-1)/(w-1),x0=Math.floor(sx),x1=Math.min(x0+1,sw-1),fx=sx-x0;
   out[y*w+x]=(data[y0*sw+x0]*(1-fx)+data[y0*sw+x1]*fx)*(1-fy)+(data[y1*sw+x0]*(1-fx)+data[y1*sw+x1]*fx)*fy;
  }
 }
 return out;
}
export function scaleShift(predictions,references) {
 let aa=0,a=0,b=0,ab=0,n=0;
 for(let k=0;k<predictions.length;k++)for(let i=0;i<predictions[k].length;i++){
  const x=predictions[k][i],y=references[k][i];aa+=x*x;a+=x;b+=y;ab+=x*y;n++;
 }
 const det=aa*n-a*a;return Math.abs(det)>1e-12?[(n*ab-a*b)/det,(aa*b-a*ab)/det]:[1,0];
}
export function alignWindow(window,previous,reference) {
 if(!previous)return {frames:window,reference:[window[0].slice(),window[12].slice()]};
 const [scale,shift]=scaleShift(window.slice(0,2),reference);
 for(const frame of window)for(let i=0;i<frame.length;i++)frame[i]=Math.max(0,frame[i]*scale+shift);
 const blend=[];
 for(let k=0;k<8;k++){
  const out=new Float32Array(window[0].length),t=k/7;
  for(let i=0;i<out.length;i++)out[i]=previous[k][i]*(1-t)+window[k+2][i]*t;
  blend.push(out);
 }
 return {frames:[...blend,...window.slice(10)],reference:[reference[0],window[12].slice()]};
}
