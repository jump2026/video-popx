import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const source=readFileSync('src/web/canvas.ts','utf8')
const begin=source.indexOf('let audioSplitAvailable='),end=source.indexOf("$('#menu').addEventListener('click'",begin)
const code=source.slice(begin,end)
const saved=new Map<string,string>(),jobs:any[]=[],requests:any[]=[],messages:string[]=[]
let seq=0,failPost=false,loads=0,notices=0,available=true
const stemButtons=[{disabled:false,title:'',dataset:{audioStem:'vocals'}},{disabled:false,title:'',dataset:{audioStem:'background'}}]
const ctx:any={filmId:'film',canvasId:'canvas',document:{hidden:false,addEventListener:()=>{},querySelectorAll:()=>stemButtons},setInterval:()=>{},
 localStorage:{getItem:(k:string)=>saved.get(k)??null,setItem:(k:string,v:string)=>saved.set(k,v),removeItem:(k:string)=>saved.delete(k)},
 crypto:{randomUUID:()=>String(++seq)},selN:new Set(['original']),selE:new Set(['edge']),videoSplitting:new Set(),audioSplitActive:new Set(),
 nodeById:(id:string)=>ctx.canvasId==='canvas'?{id}:null,toast:(s:string,opt?:any)=>{messages.push(s);if(opt?.hold){notices++;return ()=>{notices--}}},load:async()=>{loads++},renderCanvas:()=>{},markSel:()=>{},drawWires:()=>{},
 api:async(url:string,options:any)=>{
   requests.push({url,options})
   if(!options)return {available,jobs:structuredClone(jobs)}
   if(failPost){failPost=false;throw Error('network interrupted')}
   const input=JSON.parse(options.body);jobs.push({...input,id:'job-'+input.requestId,status:'running'});return {job:jobs.at(-1)}
 }}
runInNewContext(code+';globalThis.start=startAudioSplit;globalThis.poll=pollAudioSplits',ctx)
assert.match(runInNewContext('audioSplitUnavailableReason()',ctx),/正在检查/,'unknown availability must not enable the menu')
runInNewContext('updateAudioSplitAvailability(false)',ctx)
assert.ok(stemButtons.every(b=>b.disabled&&b.title.includes('暂不可用')))
runInNewContext('updateAudioSplitAvailability(true)',ctx)
assert.ok(stemButtons.every(b=>!b.disabled&&!b.title))
assert.equal((stemButtons[0].dataset as any).videoTool,'vocals','open menu must update without reopening')
failPost=true;await ctx.start({id:'source'},'vocals')
const first=JSON.parse(requests.find(r=>r.options).options.body).requestId
await ctx.start({id:'source'},'vocals');await ctx.start({id:'source'},'vocals')
await ctx.start({id:'source'},'background')
assert.equal(notices,1,'processing feedback remains visible without duplicate notices')
assert.equal(requests.filter(r=>r.options).length,2,'unknown submit retries same identity, active task is only queried')
assert.equal(JSON.parse(requests.filter(r=>r.options).at(-1).options.body).requestId,first)
jobs[0].status='done';jobs[0].result={nodes:[{id:'audio'},{id:'silent'}]}
ctx.canvasId='other';await ctx.poll();assert.equal(loads,0);assert.deepEqual([...ctx.selN],['original'])
assert.equal(notices,0,'leaving source canvas clears its processing notice')
ctx.canvasId='canvas';await ctx.poll();assert.equal(loads,1);assert.deepEqual([...ctx.selN],['silent']);assert.equal(ctx.selE.size,0)
await ctx.poll();assert.equal(loads,1,'completion is applied once')
// Recreating the module on refresh keeps acknowledgement and does not POST.
const priorPosts=requests.filter(r=>r.options).length
const next={...ctx};runInNewContext(code+';globalThis.poll=pollAudioSplits',next);await next.poll()
assert.equal(loads,1);assert.equal(requests.filter(r=>r.options).length,priorPosts)
await Promise.all([ctx.start({id:'second'},'vocals'),ctx.start({id:'second'},'background')])
assert.equal(requests.filter(r=>r.options).length,priorPosts+1,'two simultaneous stem choices submit one source task')
jobs.at(-1).status='cancelled';await ctx.poll();assert.equal(notices,0,'cancelled tasks close processing feedback')
available=false;await ctx.start({id:'third'},'vocals');assert.equal(requests.filter(r=>r.options).length,priorPosts+1,'unavailable service cannot submit')
console.log('PASS: audio menu deduplication, uncertain submit identity, cross-canvas recovery, last output selection, refresh without resubmission')
