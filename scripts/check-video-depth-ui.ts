import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const source=readFileSync('src/web/canvas.ts','utf8'),begin=source.indexOf('const depthJobs='),end=source.indexOf('let audioSplitAvailable=',begin)
const code=source.slice(begin,end).replaceAll("import('/director/video-depth-client.js')",'Promise.resolve(localModule)')+';globalThis.submit=submitDepth;globalThis.poll=pollDepthJobs;'
const saved=new Map<string,string>(),confirmations:any[]=[],jobs:any[]=[{id:'job',nodeId:'result',status:'draft',resolution:'480p'}]
let sequence=0,lose='before',loads=0,failLoad=false,workers=0,uploads=0,cleaned=0,cards=0
const ctx:any={filmId:'film',canvasId:'canvas',gbarId:'result',isSecureContext:true,
 window:{addEventListener:()=>{}},navigator:{storage:{getDirectory:()=>{}}},VideoEncoder:class{},VideoDecoder:class{},
 document:{hidden:false,addEventListener:()=>{}},setInterval:()=>1,clearInterval:()=>{},setTimeout,AbortController,
 $:()=>({addEventListener:()=>{}}),
 localStorage:{getItem:(k:string)=>saved.get(k)??null,setItem:(k:string,v:string)=>saved.set(k,v),removeItem:(k:string)=>saved.delete(k)},
 crypto:{randomUUID:()=>String(++sequence)},redrawGbar:()=>{},toast:()=>{},
 // 卡片重画：任务一开跑，卡面要换成「生成中」那一档（百分比 + 动画），只刷顶部面板不够
 renderCanvas:()=>{cards++},markSel:()=>{},drawWires:()=>{},
 nodeById:(id:string)=>ctx.canvasId==='canvas'?{id,data:{isDepthMapRefOutput:true}}:null,
 load:async()=>{loads++;if(failLoad){failLoad=false;throw Error('load interrupted')}},
 localModule:{extractDepthInBrowser:async(_job:any,{onProgress}:any)=>{workers++;onProgress(50,'本机提取深度');return {file:'local-file',hash:'hash'}},cleanDepthFiles:async()=>{cleaned++}},
 api:async(url:string,options:any)=>{
  if(!options)return {available:true,execution:'browser',jobs:structuredClone(jobs)}
  if(url.endsWith('/result')){uploads++;assert.equal(options.body,'local-file');jobs[0].status='done';throw Error('upload response lost')}
  const body=JSON.parse(options.body)
  if(url.endsWith('/progress')){if(jobs[0].status!=='done')jobs[0]={...jobs[0],...body,status:body.error?'error':'running'};return {job:structuredClone(jobs[0])}}
  confirmations.push(body)
  if(lose==='before'){lose='after';throw Error('request lost')}
  jobs[0]={...jobs[0],...body,runRequestId:body.requestId,status:'queued'}
  if(lose==='after'){lose='';throw Error('response lost')}
  return {job:structuredClone(jobs[0])}
 }}
runInNewContext(code,ctx)
const node={id:'result',data:{depthJobId:'job'}}
await ctx.submit(node);await ctx.submit(node);await ctx.submit(node)
assert.equal(confirmations.length,3);assert.equal(new Set(confirmations.map(x=>x.requestId)).size,1,'uncertain confirmation retains identity')
assert.equal(workers,1);assert.equal(uploads,1);assert.equal(cleaned,1);assert.equal(jobs[0].status,'done')
assert.ok(cards>0,'任务开跑要把卡片重画成生成中，否则卡面停在按下确认之前的样子')
await ctx.submit(node);assert.equal(workers,1,'completed result cannot restart inference')
const baseline=loads
jobs[0].id='other';jobs[0].nodeId='other-result';ctx.canvasId='other';await ctx.poll();assert.equal(loads,baseline)
ctx.canvasId='canvas';failLoad=true;await ctx.poll();assert.equal(loads,baseline+1)
await ctx.poll();assert.equal(loads,baseline+2,'failed graph refresh retries')
await ctx.poll();assert.equal(loads,baseline+2)
const next={...ctx};runInNewContext(code,next);await next.poll();assert.equal(workers,1,'refresh never auto-starts model')
jobs[0]={id:'job',nodeId:'result',status:'running',resolution:'480p',clientId:'other-tab'}
await ctx.submit(node);assert.equal(workers,1,'other tab owns live task')
console.log('PASS browser task UI: uncertain confirmation, upload response loss, no duplicate workers, ownership, graph recovery, no refresh inference')
