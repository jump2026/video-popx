import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
const dir = mkdtempSync(join(tmpdir(), 'popx-director-'))
process.env.DATA_DIR = dir
const { films, nodes } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { validateDirectorScene } = await import('../src/domain/director.ts')
const { DIRECTOR_ASSETS, directorBinary } = await import('../src/web/director-assets.ts')
const film = films.create({ title: '导演台独立验证' })
applyOps(film.id, [{ op: 'addNode', node: { id: 'director-test', type: 'director' } }])
let saved: any = null
let uploadedImage: Buffer | null = null
const server = createServer(async (req, res) => {
 const name = (req.url || '').split('?')[0]!
 if(name==='/check-progress'){if(process.env.DIRECTOR_CHECK_PROGRESS)console.log('CHECK',decodeURIComponent((req.url||'').split('?')[1]||''));res.end('ok');return;}
 if(name==='/upload'&&req.method==='POST'){const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk);uploadedImage=Buffer.concat(chunks);res.end('ok');return}
 if(name==='/media/uploads/test/test.png'){res.setHeader('Content-Type','image/png');res.end(uploadedImage);return}
 if (name.startsWith('/director/')) { const binary=directorBinary(name.slice(10));if(binary){res.setHeader('Content-Type','application/octet-stream');res.end(binary);return;}const body = DIRECTOR_ASSETS.get(name.slice(10)); res.setHeader('Content-Type',name.endsWith('.css')?'text/css':'text/javascript');res.end(body);return }
 if (name === '/save') {let raw='';for await(const c of req)raw+=c;try{const s=JSON.parse(raw);validateDirectorScene(s);applyOps(film.id,[{op:'updateNode',id:'director-test',patch:{data:{directorScene:s}}}]);saved=nodes.get('director-test')!.data.directorScene;res.end(JSON.stringify(saved));}catch(e){res.statusCode=400;res.end(String(e))}return}
 res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><html><meta charset="utf-8"><body style="margin:0"><button id="entry">导演台测试</button><script type="module">'+String.raw`
 import {openDirector} from '/director/editor.js';
 window.saved=null;window.captures=[];window.errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
 window.host={references:[],media:p=>'/media/'+p,save:async s=>{const r=await fetch('/save',{method:'POST',body:JSON.stringify(s)});if(!r.ok)throw Error(await r.text());window.saved=await r.json()},upload:async file=>{await fetch('/upload',{method:'POST',body:file});return 'uploads/test/test.png'},capture:async(b,n)=>{if(b.size<100)throw Error('empty capture');let videoSize=null;if(n.endsWith('.mp4')){const video=document.createElement('video'),url=URL.createObjectURL(b);video.preload='auto';video.muted=true;try{await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('MP4 decode timeout')),5000);video.onloadeddata=()=>{clearTimeout(timeout);resolve()};video.onerror=()=>{clearTimeout(timeout);reject(Error('MP4 cannot decode'))};video.src=url;});videoSize=[video.videoWidth,video.videoHeight];if(!videoSize.every(v=>v>0))throw Error('MP4 has no video frame');}finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}}captures.push({name:n,size:b.size,videoSize})}};
 window.dc=await openDirector(host);window.ready=true;
 `+'</script></body></html>')
})
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const port=(server.address() as any).port
const shoot = join(dir,'shoot.ts')
writeFileSync(shoot,readFileSync(new URL('./shoot.ts',import.meta.url),'utf8').replace(')), 30000)', ')), 180000)').replace("'--disable-gpu',", "'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
const check=readFileSync(new URL('./director-performance-browser.js',import.meta.url),'utf8');
let output='';const child=spawn('node',[shoot,'http://127.0.0.1:'+port,join(dir,'performance.png'),'--wait','3000','--eval',check],{env:{...process.env,SHOOT_PORT:String(10000+Math.floor(Math.random()*20000))},stdio:['ignore','pipe','pipe']});child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c);
try{const code=await new Promise(r=>child.on('exit',r));assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);console.log(output);console.log('Performance evidence: '+dir)}finally{server.close()}
