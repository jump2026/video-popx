// Manual export profiles measured from the reference editor (xh / iD).
export function directorExportSize(ratio){
 if(!Number.isFinite(ratio)||ratio<=0)throw Error('画幅比例无效');
 const preset=[[16/9,1280,720],[9/16,720,1280],[1,1080,1080],[4/3,1440,1080]].find(p=>Math.abs(p[0]-ratio)<.001);
 if(preset)return {width:preset[1],height:preset[2]};
 const even=v=>Math.max(2,Math.round(v/2)*2);
 return ratio>=1?{width:even(720*ratio),height:720}:{width:720,height:even(720/ratio)};
}
/**
 * Resolve one of the director's version-transition records to an overlay for
 * the local previs export. Transition records intentionally have no timeline
 * timestamp: they describe the order of version proposals, while the current
 * export is one saved scene. We therefore place valid records at deterministic
 * evenly spaced slots and cap each effect to its slot. This makes the metadata
 * visible in the exported preview without pretending that it is a second
 * version viewport or a cross-scene edit.
 *
 * `cut` has no overlay and a zero-duration record is ignored. The returned
 * opacity is an envelope (0 at the slot edges, 1 at its midpoint); the caller
 * only needs to paint the returned color over the rendered frame.
 */
export function directorTransitionOverlay(transitions,time,duration){
 if(!Array.isArray(transitions)||!Number.isFinite(time)||!Number.isFinite(duration)||duration<=0)return null;
 const records=transitions.filter(t=>t&&typeof t==='object'&&['cut','dissolve','fadeblack','fadewhite'].includes(t.type)&&Number.isFinite(t.duration)&&t.duration>=0);
 if(!records.length)return null;
 const slot=duration/(records.length+1);
 for(let i=0;i<records.length;i++){
  const transition=records[i],span=Math.min(transition.duration,slot);
  if(span<=0)continue;
  const center=slot*(i+1),start=center-span/2,end=center+span/2;
  if(time<start||time>end)continue;
  const progress=Math.max(0,Math.min(1,(time-start)/span));
  if(transition.type==='cut')return null;
  const opacity=Math.sin(Math.PI*progress)*(transition.type==='dissolve'?.35:1);
  return {type:transition.type,color:transition.type==='fadewhite'?'#fff':transition.type==='fadeblack'?'#000':'#888',opacity,progress};
 }
 return null;
}
// Minimal single-track AVC MP4 writer. Sample timestamps are explicit and are
// independent of wall-clock scheduling, renderer speed and tab throttling.
const bufferBytes=value=>ArrayBuffer.isView(value)?new Uint8Array(value.buffer,value.byteOffset,value.byteLength):new Uint8Array(value);
const bytes=(...parts)=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;};
const u32=(...values)=>{const b=new Uint8Array(values.length*4),v=new DataView(b.buffer);values.forEach((n,i)=>v.setUint32(i*4,n));return b;};
const u16=(...values)=>{const b=new Uint8Array(values.length*2),v=new DataView(b.buffer);values.forEach((n,i)=>v.setUint16(i*2,n));return b;};
const str=value=>new TextEncoder().encode(value),zero=n=>new Uint8Array(n),box=(name,...parts)=>{const body=bytes(...parts);return bytes(u32(body.length+8),str(name),body);},full=(name,flags,...parts)=>box(name,u32(flags),...parts);
const matrix=u32(0x10000,0,0,0,0x10000,0,0,0,0x40000000);
export function muxDirectorMp4(samples,description,width,height,fps=30){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||width>65535||height>65535||fps!==30||samples.length>450)throw Error('视频尺寸、帧率或长度无效');
 if(!samples.length||!description?.byteLength||!samples[0].key)throw Error('视频缺少编码帧或 AVC 配置');
 const timescale=90000,step=timescale/fps,duration=samples.length*step;
 const ftyp=box('ftyp',str('isom'),u32(0x200),str('isomiso2avc1mp41'));
 const mdat=box('mdat',...samples.map(s=>s.data));
 const avc1=box('avc1',zero(6),u16(1),zero(16),u16(width,height),u32(0x480000,0x480000,0),u16(1),zero(32),u16(24,0xffff),box('avcC',bufferBytes(description)));
 const stbl=box('stbl',full('stsd',0,u32(1),avc1),full('stts',0,u32(1,samples.length,step)),full('stsc',0,u32(1,1,samples.length,1)),full('stsz',0,u32(0,samples.length),u32(...samples.map(s=>s.data.length))),full('stco',0,u32(1,ftyp.length+8)),full('stss',0,u32(samples.filter(s=>s.key).length),u32(...samples.flatMap((s,i)=>s.key?[i+1]:[]))));
 const minf=box('minf',full('vmhd',1,u16(0,0,0,0)),box('dinf',full('dref',0,u32(1),full('url ',1))),stbl);
 const mdia=box('mdia',full('mdhd',0,u32(0,0,timescale,duration),u16(0x55c4,0)),full('hdlr',0,u32(0),str('vide'),zero(12),str('Director Video\0')),minf);
 const trak=box('trak',full('tkhd',7,u32(0,0,1,0,duration),zero(8),u16(0,0,0,0),matrix,u32(width*65536,height*65536)),mdia);
 const moov=box('moov',full('mvhd',0,u32(0,0,timescale,duration,0x10000),u16(0x100,0),zero(8),matrix,zero(24),u32(2)),trak);
 return new Blob([ftyp,mdat,moov],{type:'video/mp4'});
}
export async function createDirectorVideoEncoder(width,height){
 if(typeof VideoEncoder==='undefined'||typeof VideoFrame==='undefined')return null;
 const config={codec:'avc1.420033',width,height,bitrate:6000000,framerate:30,avc:{format:'avc'},latencyMode:'realtime'};
 let supported;try{supported=await VideoEncoder.isConfigSupported(config);}catch{return null;}if(!supported.supported)return null;
 let error=null,description=null,closed=false,count=0,total=0;const samples=[];
 const encoder=new VideoEncoder({output(chunk,metadata){if(closed)return;const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);total+=data.length;if(total>128*1024*1024){error=Error('导出视频超过128 MB');return;}samples.push({data,key:chunk.type==='key'});if(metadata?.decoderConfig?.description)description=bufferBytes(metadata.decoderConfig.description).slice().buffer;},error:e=>error=e});try{encoder.configure(config);}catch(error){encoder.close();throw error;}
 return {async frame(canvas,shouldAbort){
   if(closed)throw Error('编码器已关闭');
   if(shouldAbort?.())return false;
   if(error)throw error;
   /*
    * WebCodecs 允许 encode() 比编码器实际消费得更快。无头 SwiftShader
    * 会把整段 WebGL 画面堆到队列里，最后 flush() 永远等不到收敛；
    * 每帧只在低水位后继续，既限制内存又让编码器持续排空队列。
    */
   const deadline=performance.now()+30000;
   while(encoder.encodeQueueSize>4){
     if(shouldAbort?.())return false;
     if(closed)throw Error('编码器已关闭');
     if(error)throw error;
     if(performance.now()>deadline)throw Error('视频编码排队超时');
     await new Promise(resolve=>setTimeout(resolve,2));
   }
   if(shouldAbort?.())return false;
   const frame=new VideoFrame(canvas,{timestamp:Math.round(count*1e6/30),duration:Math.round(1e6/30)});
   try{encoder.encode(frame,{keyFrame:count%60===0});count++;}finally{frame.close();}
   if(error)throw error;
   return true;
 },async finish(){await encoder.flush();if(error)throw error;if(samples.length!==count)throw Error('视频编码丢帧');return muxDirectorMp4(samples,description,width,height);},close(){if(closed)return;closed=true;encoder.close();samples.length=0;}};
}
