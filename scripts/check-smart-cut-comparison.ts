/** Same remote source URLs as the reference capture; input and raw logs stay private. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
const sourceFile=process.argv[2];if(!sourceFile)throw Error('Pass a private source JSON file')
const sources=JSON.parse(readFileSync(sourceFile,'utf8'))
assert.ok(Array.isArray(sources)&&sources.length>0)
const dir=mkdtempSync('/tmp/popx-cut-comparison-');process.env.DATA_DIR=dir
mkdirSync(join(dir,'uploads/comparison'),{recursive:true})
for(const [i,source]of sources.entries())if(source.path){const path='uploads/comparison/source-'+i+'.mp4';copyFileSync(source.path,join(dir,path));source.path=path}
const {users,sessions,films}=await import('../src/db/index.ts')
users.upsert({sub:'comparison',username:'comparison',name:'test',picture:''},'test')
const film=films.create({title:'Isolated loading comparison',ownerSub:'comparison'}),sid=sessions.create('comparison')
const {applyOps}=await import('../src/domain/graph.ts')
applyOps(film.id,sources.filter(source=>source.path).map(source=>({op:'addNode',node:{id:source.nodeId,type:'upload',name:source.name,params:{path:source.path}}})))
const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:port,HOST:'127.0.0.1'},stdio:'ignore'})
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const test=`(async function(sources){
  await welcomeGo();const {openWorkbench}=await import('/director/smart-cut-timeline.js');
  const wait=ms=>new Promise(r=>setTimeout(r,ms));for(const s of sources)if(s.path)s.url=media(s.path);
  const measure=async()=>{
   const start=performance.now();await openWorkbench({node:{name:'同源速度验收',params:{},data:{}},sources,save:async()=>{},closed:()=>{}});
   const root=document.querySelector('#sc-workbench'),timelineMs=performance.now()-start;
   if(root.querySelectorAll('[data-clip]').length!==sources.length)throw Error('source loading failed');
   const v=root.querySelector('.sc-video-layer:not([hidden])');
   for(let i=0;i<600&&v.readyState<2;i++)await wait(25);
   if(v.readyState<2)throw Error('first frame missing');
   const firstFrameMs=performance.now()-start,total=root.querySelector('.sc-total').textContent;
   root.querySelector('[data-action=close]').click();await wait(300);
   return {timelineMs,firstFrameMs,total};
  };
  const first=await measure(),reopen=await measure();
  return JSON.stringify({ok:true,sourceCount:sources.length,first,reopen,scope:sources.some(s=>s.path)?'same media bytes imported locally; same machine; own media transport; not controlled cold cache':'same remote source URLs; same machine; ordinary browser cache, not controlled cold cache'});
 })(${JSON.stringify(sources)}).catch(e=>JSON.stringify({error:e.message}))`;
 const child=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'comparison.png'),'--cookie','pop_sid='+sid,'--wait','1200','--eval',test],{env:{...process.env,SHOOT_PORT:String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
 let out='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d);const [code]=await once(child,'exit')
 writeFileSync(join(dir,'browser.log'),out)
 assert.equal(code,0,'Browser failed; see '+dir)
 const line=out.split('\n').find(line=>line.startsWith('eval → '));assert.ok(line,'No result: '+dir)
 const result=JSON.parse(line.slice('eval → '.length));assert.equal(result.ok,true,JSON.stringify(result))
 writeFileSync(join(dir,'verification.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({...result,evidence:dir}))
}finally{server.kill()}
