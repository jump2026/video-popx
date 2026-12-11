// Real browser/ONNX/WebCodecs test. Uses isolated HTTP files and no account or server inference.
import {createServer} from 'node:http'
import {readFileSync,createReadStream,mkdtempSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const gpuProbe=process.env.DEPTH_TEST_GPU==='1'
const dir=mkdtempSync('/tmp/popx-depth-browser-')
execFileSync('ffmpeg',['-v','error','-y','-i','.tools/video-depth-anything/assets/example_videos/davis_rollercoaster.mp4','-t','0.25','-an','-c:v','libx264',join(dir,'source.mp4')])
const hash=createHash('sha256').update(readFileSync(join(dir,'source.mp4'))).digest('hex')
const server=createServer((req,res)=>{
 const name=new URL(req.url!,'http://localhost').pathname
 if(name==='/'){res.setHeader('content-type','text/html');return res.end('<!doctype html><title>Depth browser test</title>')}
 if(name==='/result'&&req.method==='POST'){const parts:Buffer[]=[];req.on('data',c=>parts.push(c));req.on('end',()=>{writeFileSync(join(dir,'result.mp4'),Buffer.concat(parts));res.end('ok')});return}
 const paths:Record<string,string>={
  '/source.mp4':join(dir,'source.mp4'),
  '/gpu-probe.js':'scripts/depth/browser-gpu-probe.js',
  '/director/depth-ort.mjs':'node_modules/onnxruntime-web/dist/ort.all.min.mjs',
  '/director/depth-ort-wasm-simd-threaded.jsep.mjs':'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs',
  '/director/depth-ort-wasm-simd-threaded.jsep.wasm':'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm',
  '/director/mediabunny.js':'node_modules/mediabunny/dist/bundles/mediabunny.min.mjs',
 }
 for(const file of ['LICENSE.txt','manifest.json','encoder.onnx','temporal.onnx','decoder.onnx','position.f32'])paths['/depth-models/'+file]='.tools/video-depth-browser/'+file
 for(const file of ['video-depth-client.js','video-depth-worker.js','video-depth-core.js'])paths['/director/'+file]='src/web/'+file
 if(!paths[name]){res.writeHead(404);res.end();return}
 res.setHeader('content-type',name.endsWith('.wasm')?'application/wasm':name.endsWith('.js')||name.endsWith('.mjs')?'text/javascript':name.endsWith('.json')?'application/json':'application/octet-stream')
 createReadStream(paths[name]).pipe(res)
})
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
const port=(server.address() as any).port,debug=33000+Math.floor(Math.random()*10000)
const chrome=spawn('chromium',['--headless=new','--no-sandbox',...(process.env.DEPTH_TEST_GPU?['--enable-unsafe-webgpu','--use-angle=swiftshader']:['--disable-gpu']),'--disable-dev-shm-usage','--remote-debugging-port='+debug,'--user-data-dir='+join(dir,'chrome'),'about:blank'],{stdio:'ignore'})
let ws:WebSocket|undefined,seq=0
const calls=new Map<number,{resolve:(v:any)=>void,reject:(e:Error)=>void}>()
const delay=(ms:number)=>new Promise(r=>setTimeout(r,ms))
try{
 let tab:any
 for(let i=0;i<100;i++){try{tab=(await(await fetch('http://127.0.0.1:'+debug+'/json')).json() as any[])[0];break}catch{await delay(100)}}
 assert.ok(tab,'Chromium start')
 ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise(r=>ws!.addEventListener('open',r,{once:true}))
 ws.addEventListener('message',e=>{const data=JSON.parse(String(e.data));if(data.id){const p=calls.get(data.id);calls.delete(data.id);data.error?p?.reject(Error(JSON.stringify(data.error))):p?.resolve(data.result)}})
 const call=(method:string,params:any={})=>new Promise<any>((resolve,reject)=>{const id=++seq;calls.set(id,{resolve,reject});ws!.send(JSON.stringify({id,method,params}))})
 await call('Page.navigate',{url:'http://127.0.0.1:'+port});await delay(500)
 const job={id:'test',sourceUrl:'/source.mp4',sourceHash:hash,width:854,height:480,seconds:.25,resolution:'480p'}
 await call('Runtime.evaluate',{expression:
  gpuProbe?'import("/gpu-probe.js").then(m=>m.probe()).then(r=>window.depthState=r).catch(e=>window.depthState={error:e.message,stack:e.stack});void 0':
  '(async()=>{window.depthState={};try{const {extractDepthInBrowser}=await import("/director/video-depth-client.js");const start=performance.now();const result=await extractDepthInBrowser('+JSON.stringify(job)+',{onProgress:(progress,stage)=>window.depthState={progress,stage}});await fetch("/result",{method:"POST",body:result.file});window.depthState={done:true,device:result.device,elapsedSeconds:(performance.now()-start)/1000};}catch(e){window.depthState={error:e.message,stack:e.stack};}})();void 0'})
 let last='',result:any
 for(let i=0;i<1200;i++){
  await delay(1000);const value=await call('Runtime.evaluate',{expression:'JSON.stringify(window.depthState)',returnByValue:true});result=JSON.parse(value.result.value||'{}')
  if(JSON.stringify(result)!==last){last=JSON.stringify(result);console.log(last)}
  if(result.error||result.done)break
 }
 writeFileSync(join(dir,'result.json'),JSON.stringify(result,null,2));assert.ok(result.done,JSON.stringify(result))
 if(gpuProbe){assert.equal(result.device,'webgpu');console.log('PASS browser WebGPU model compatibility',dir);}
 else {
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',join(dir,'result.mp4')],{encoding:'utf8'}))
 assert.equal(probe.streams.length,1);assert.equal(probe.streams[0].width,854);assert.equal(probe.streams[0].height,480);assert.ok(Math.abs(Number(probe.format.duration)-.25)<.05)
 const pixels=execFileSync('ffmpeg',['-v','error','-i',join(dir,'result.mp4'),'-frames:v','1','-vf','scale=160:90','-pix_fmt','gray','-f','rawvideo','-'])
 assert.ok(Math.max(...pixels)-Math.min(...pixels)>50,'actual depth is non-flat')
 console.log('PASS real browser VDA decode/inference/encode',dir)
 }
}finally{ws?.close();chrome.kill();server.close()}
