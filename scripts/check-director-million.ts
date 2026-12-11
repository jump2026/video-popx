import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {DIRECTOR_ASSETS} from '../src/web/director-assets.ts'
const dir=mkdtempSync(join(tmpdir(),'popx-director-million-'))
const script=String.raw`
import * as T from '/director/three.module.js';import {buildSplats} from '/director/director-splat.js';import {createSplatCompositor} from '/director/director-splat-compositor.js';
try{
 const check=(ok,label)=>{if(!ok)throw Error(label)},scene=new T.Scene(),world=new T.Group(),renderer=new T.WebGLRenderer({antialias:false});renderer.setSize(512,256);renderer.setClearColor('#101015');document.body.append(renderer.domElement);scene.add(world);const camera=new T.PerspectiveCamera(50,2,.1,100);camera.position.set(0,0,10);camera.lookAt(0,0,0);let shaderError='';renderer.debug.onShaderError=()=>shaderError='shader failed';const started=performance.now();
 for(let m=0;m<5;m++){const count=200000,positions=new Float32Array(count*3),scales=new Float32Array(count*3).fill(.008),rotations=new Float32Array(count*4),colors=new Float32Array(count*4);for(let i=0;i<count;i++){positions[i*3]=(i%500)/50-5;positions[i*3+1]=(Math.floor(i/500)%400)/100-2;positions[i*3+2]=-m*.15;rotations[i*4+3]=1;colors[i*4]=m%2;colors[i*4+1]=.4;colors[i*4+2]=1-m/6;colors[i*4+3]=.6;}world.add(buildSplats({count,positions,scales,rotations,colors,min:[-6,-3,-2],max:[6,3,1],shDegree:0}));}
 const compositor=createSplatCompositor(scene,world);compositor.update(camera);check(compositor.mesh.geometry.instanceCount===1000000,'one million merged instances');const buildMs=performance.now()-started,frames=[],gl=renderer.getContext();
 for(let i=0;i<3;i++){const start=performance.now();camera.position.x=i*.1;camera.lookAt(0,0,0);compositor.update(camera);renderer.render(scene,camera);gl.finish();frames.push(performance.now()-start);}
 check(!shaderError,shaderError);check(gl.getError()===0,'WebGL error');const pixels=new Uint8Array(512*256*4);gl.readPixels(0,0,512,256,gl.RGBA,gl.UNSIGNED_BYTE,pixels);let visible=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i+2]>60)visible++;check(visible>1000,'one million actual colored pixels');const geometries=renderer.info.memory.geometries;compositor.dispose();for(const mesh of world.children){check(mesh.material.visible,'original visibility restored');mesh.geometry.dispose();mesh.material.dispose();}world.clear();renderer.render(scene,camera);check(renderer.info.memory.geometries===0,'GPU geometry released');window.bodyCheck={ok:true,count:1000000,buildMs,frameMs:frames,visiblePixels:visible,geometries,renderer:gl.getParameter(gl.RENDERER)};
}catch(e){window.bodyCheck={error:e.message};}
`
const server=createServer((req,res)=>{const name=(req.url||'').replace('/director/',''),asset=DIRECTOR_ASSETS.get(name);if(asset!==undefined){res.setHeader('Content-Type','text/javascript');res.end(asset);return;}res.setHeader('Content-Type','text/html');res.end('<body style="margin:0;background:#101015"><script type="module">'+script+'</script></body>')})
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
const shoot=join(dir,'shoot.ts');writeFileSync(shoot,readFileSync(new URL('./shoot.ts',import.meta.url),'utf8').replace(')), 30000)', ')), 180000)').replace("'--disable-gpu',","'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
try{const child=spawn('node',[shoot,'http://127.0.0.1:'+(server.address() as any).port,join(dir,'bodies.png'),'--wait','2500','--eval-timeout','240000','--eval','JSON.stringify(window.bodyCheck)'],{env:{...process.env,SHOOT_PORT:String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);const code=await new Promise(r=>child.on('exit',r));assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);console.log(output);console.log('PASS: million-point software WebGL rendering and resource release. '+dir)}finally{server.close()}
