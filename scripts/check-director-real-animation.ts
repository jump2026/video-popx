import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {DIRECTOR_ASSETS} from '../src/web/director-assets.ts'
const dir=mkdtempSync(join(tmpdir(),'popx-director-real-animation-'))
const fixtureDir=process.env.DIRECTOR_ANIMATION_DIR;assert.ok(fixtureDir,"Set DIRECTOR_ANIMATION_DIR to the Khronos GLB fixture directory")
const script=String.raw`
import * as T from '/director/three.module.js';import {DirectorModels} from '/director/director-models.js';
try{
 const check=(ok,label)=>{if(!ok)throw Error(label)},assets=new DirectorModels(p=>'/fixture/'+p),renderer=new T.WebGLRenderer({antialias:true});renderer.setSize(1280,720);renderer.setClearColor('#101015');document.body.append(renderer.domElement);const scene=new T.Scene(),camera=new T.PerspectiveCamera(35,1280/720,.1,100);camera.position.set(0,2,9);camera.lookAt(0,1,0);scene.add(new T.HemisphereLight(0xffffff,0x888888,3));
 const snapshot=m=>{const values=[];m.traverse(n=>values.push(...n.position.toArray(),...n.quaternion.toArray(),...n.scale.toArray()));return values;},same=(a,b)=>a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<1e-6),report=[];
 for(const [i,name] of ['Fox','CesiumMan','RiggedSimple'].entries()){
  const model=await assets.load(name+'.glb'),other=await assets.load(name+'.glb'),player=model.userData.directorClipPlayer;check(player?.clips.length,'real source clips '+name);const baseline=snapshot(model),independent=snapshot(other),clip=player.clips[0],segments=[{id:'real',clip:0,start:0,end:2,in:0,out:clip.duration,speed:1,loop:true,weight:1,fadeIn:0,fadeOut:0}];
  player.evaluate(segments,.4);const direct=snapshot(model);check(!same(direct,baseline),'real animation changes pose '+name);player.evaluate(segments,0);for(let t=1;t<=20;t++)player.evaluate(segments,t*.02);check(same(snapshot(model),direct),'real direct seek equals playback '+name);check(same(snapshot(other),independent),'real cloned animation isolation '+name);player.evaluate([],0);check(same(snapshot(model),baseline),'removed segment restores real model '+name);player.evaluate(segments,.4);assets.disposeInstance(other);
  const box=new T.Box3().setFromObject(model),size=box.getSize(new T.Vector3()),holder=new T.Group();holder.add(model);holder.scale.setScalar(2/Math.max(size.x,size.y,size.z));holder.position.set((i-1)*2.7,-box.min.y*holder.scale.y,0);scene.add(holder);report.push({name,clips:player.clips});
 }
 renderer.render(scene,camera);check(renderer.getContext().getError()===0&&renderer.info.render.triangles>0,'real animated GLBs rendered');window.bodyCheck={ok:true,report};
}catch(e){window.bodyCheck={error:e.message};}
`
const server=createServer((req,res)=>{if(/^\/fixture\/(Fox|CesiumMan|RiggedSimple)\.glb$/.test(req.url||'')){res.end(readFileSync(join(fixtureDir!,req.url!.split('/').at(-1)!)));return;}const name=(req.url||'').replace('/director/',''),asset=DIRECTOR_ASSETS.get(name);if(asset!==undefined){res.setHeader('Content-Type','text/javascript');res.end(asset);return;}res.setHeader('Content-Type','text/html');res.end('<body style="margin:0;background:#101015"><script type="module">'+script+'</script></body>')})
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
const shoot=join(dir,'shoot.ts');writeFileSync(shoot,readFileSync(new URL('./shoot.ts',import.meta.url),'utf8').replace("'--disable-gpu',","'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
try{const child=spawn('node',[shoot,'http://127.0.0.1:'+(server.address() as any).port,join(dir,'bodies.png'),'--wait','6000','--eval','JSON.stringify(window.bodyCheck)'],{env:{...process.env,SHOOT_PORT:String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);const code=await new Promise(r=>child.on('exit',r));assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);console.log(output);console.log('PASS: real Khronos animations, seek parity and clone isolation. '+dir)}finally{server.close()}
