import {DirectorMocap} from './director-mocap.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Run the reference-video pose pass in the browser and stream its sparse
 * landmarks to the project-scoped Stage 8 task. The server receives only
 * validated pose samples, never the source video bytes.
 */
export async function captureReferenceMotion({
 sourceUrl, create, append, complete, cancel, payload, onStatus = () => {}, signal,
} = {}) {
 if(typeof sourceUrl !== 'string' || !sourceUrl) throw new Error(((window.popT?window.popT("workflow:invalidReferenceVideoUrl"):"参考视频地址无效")));
 if(typeof create !== 'function' || typeof append !== 'function' || typeof complete !== 'function') throw new Error(((window.popT?window.popT("workflow:mocapNotConfigured"):"动作捕捉服务未配置")));
 const response = await fetch(sourceUrl, {signal});
 if(!response.ok) throw new Error(((window.popT?window.popT("workflow:referenceVideoReadFailed"):"参考视频读取失败")));
 const blob = await response.blob();
 const file = new File([blob], 'director-reference.mp4', {type: blob.type || 'video/mp4'});
 const task = await create(payload);
 const taskId = task?.id || task?.task?.id;
 if(!taskId) throw new Error(((window.popT?window.popT("workflow:mocapNotCreated"):"动作捕捉任务未创建")));
 const numActors = payload.numActors === 2 ? 2 : 1;
 const sampleRate = [5, 10, 15].includes(payload.sampleRate) ? payload.sampleRate : 10;
 const chunks = new Map();
 const video = document.createElement('video');
 video.muted = true; video.playsInline = true; video.preload = 'auto';
 video.onerror = () => { stopped = true; runner?.stop(); };
 document.body.append(video);
 let runner; let stopped = false;
 const onAbort = () => { stopped = true; runner?.stop(); };
 signal?.addEventListener('abort', onAbort, {once: true});
 try {
  runner = new DirectorMocap(video, (_angles, meta) => {
   if(!meta?.landmarks || !meta?.worldLandmarks) return;
   const sourceTime = Number(meta.sourceTime);
   if(!Number.isFinite(sourceTime) || sourceTime < 0) return;
   const time = Math.round(sourceTime * sampleRate) / sampleRate;
   const key = time.toFixed(4);
   let frame = chunks.get(key);
   if(!frame){ frame = {time, actors: new Map()}; chunks.set(key, frame); }
   frame.actors.set(meta.actorIndex, {
    actorIndex: meta.actorIndex,
    landmarks: meta.landmarks.map(p => ({x:Number(p.x), y:Number(p.y), z:Number(p.z), visibility:Number(p.visibility ?? 1)})),
    worldLandmarks: meta.worldLandmarks.map(p => ({x:Number(p.x), y:Number(p.y), z:Number(p.z), visibility:Number(p.visibility ?? 1)})),
   });
  }, onStatus, {file, numPoses: numActors, sampleRate});
  await runner.start();
  while(!stopped && !video.ended && !runner.closed){
   if(signal?.aborted) throw new DOMException('动作捕捉已取消', 'AbortError');
   await sleep(100);
  }
  if(video.error) throw new Error(((window.popT?window.popT("workflow:referencePlaybackFailed"):"参考视频播放失败，无法捕捉动作")));
  runner.stop();
  if(stopped && signal?.aborted) throw new DOMException('动作捕捉已取消', 'AbortError');
  const ranges = Array.isArray(payload.segments) ? payload.segments.filter(range => Number.isFinite(Number(range?.in)) && Number.isFinite(Number(range?.out))).map(range => ({in: Number(range.in), out: Number(range.out)})) : [];
  const frames = [...chunks.values()].sort((a,b) => a.time - b.time)
   .filter(frame => !ranges.length || ranges.some(range => frame.time >= range.in - 1e-3 && frame.time <= range.out + 1e-3))
   .map(frame => ({time: frame.time, actors: [...frame.actors.values()].sort((a,b) => a.actorIndex - b.actorIndex)}));
  let cursor = 0;
  for(let start = 0; start < frames.length; start += 40){
   const part = frames.slice(start, start + 40);
   const result = await append(taskId, {requestId: `mcap-frame-${taskId}-${cursor}`, cursor, frames: part});
   cursor = result?.task?.cursor ?? (cursor + part.length);
  }
  return await complete(taskId, {requestId: `mcap-complete-${taskId}`, cursor});
 } catch(error){
  if(taskId && typeof cancel === 'function' && !(error?.name === 'AbortError')){ try { await cancel(taskId); } catch {} }
  throw error;
 } finally {
  signal?.removeEventListener('abort', onAbort);
  video.onerror = null;
  runner?.stop(); video.remove();
 }
}
