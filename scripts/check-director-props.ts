import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {DIRECTOR_ASSETS} from '../src/web/director-assets.ts'
const dir=mkdtempSync(join(tmpdir(),'popx-director-props-'))
const script=String.raw`
import * as T from '/director/three.module.js';import {propPresets,buildReferenceProp} from '/director/director-props.js';
try{const check=(ok,label)=>{if(!ok)throw Error(label)},renderer=new T.WebGLRenderer({antialias:true});renderer.setSize(1280,720);renderer.setClearColor('#101015');document.body.append(renderer.domElement);const scene=new T.Scene(),camera=new T.PerspectiveCamera(40,1280/720,.1,100);camera.position.set(0,7,13);camera.lookAt(0,0,-1);scene.add(new T.HemisphereLight(0xffffff,0x666688,2));const light=new T.DirectionalLight(0xffffff,2);light.position.set(-3,5,5);scene.add(light);const report=[],materials=new Set(),geometries=new Set();
 for(const [i,name] of Object.keys(propPresets).entries()){const model=buildReferenceProp(name);check(model,'builder '+name);const box=new T.Box3().setFromObject(model),size=box.getSize(new T.Vector3());check(size.toArray().every(Number.isFinite)&&size.length()>0,'finite geometry '+name);report.push({name,size:size.toArray()});const holder=new T.Group();holder.add(model);holder.scale.setScalar(1.25/Math.max(size.x,size.y,size.z));holder.position.set((i%7-3)*1.9,0,(Math.floor(i/7)-1.5)*2);scene.add(holder);model.traverse(n=>{if(n.geometry)geometries.add(n.geometry);if(n.material)for(const m of Array.isArray(n.material)?n.material:[n.material])materials.add(m);});}
 renderer.render(scene,camera);check(renderer.getContext().getError()===0,'26 reference props render');const preview=document.createElement('img');preview.src=renderer.domElement.toDataURL();preview.style.cssText='position:absolute;top:0;left:0';document.body.append(preview);for(const item of geometries)item.dispose();for(const item of materials)item.dispose();check(renderer.info.memory.geometries===0,'all prop geometries released');window.bodyCheck={ok:true,count:report.length,report};
}catch(e){window.bodyCheck={error:e.message};}
`
const server=createServer((req,res)=>{const name=(req.url||'').replace('/director/',''),asset=DIRECTOR_ASSETS.get(name);if(asset!==undefined){res.setHeader('Content-Type','text/javascript');res.end(asset);return;}res.setHeader('Content-Type','text/html');res.end('<body style="margin:0;background:#101015"><script type="module">'+script+'</script></body>')})
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
const shoot=join(dir,'shoot.ts');writeFileSync(shoot,readFileSync(new URL('./shoot.ts',import.meta.url),'utf8').replace("'--disable-gpu',","'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
try{const child=spawn('node',[shoot,'http://127.0.0.1:'+(server.address() as any).port,join(dir,'bodies.png'),'--wait','2500','--eval','JSON.stringify(window.bodyCheck)'],{env:{...process.env,SHOOT_PORT:String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);const code=await new Promise(r=>child.on('exit',r));assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);console.log(output);console.log('PASS: 26 reference props and GPU resource release. '+dir)}finally{server.close()}
