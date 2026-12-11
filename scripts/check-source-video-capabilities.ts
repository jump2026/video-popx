/** Offline source response -> snapshot/adapter -> real Agent/HTTP/MCP/CLI.
 * No listener, .env, real provider, media submission, or business-data reads.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { runInNewContext } from 'node:vm'
import { stripTypeScriptTypes } from 'node:module'
import { Server } from 'node:net'
import { parseVideoCapabilities, modelVideoCapabilities } from '../src/source/video-capabilities.ts'
import { recommendVideoModels, RecommendError, RECOMMEND_PROPERTIES, RECOMMEND_AGENT_SCHEMA, recommendCliRequirements, type RecommendInput, type RecommendModel } from '../src/domain/video-recommend.ts'
import { requirementsFromVideoInputs } from '../src/domain/video-requirements.ts'
import { compactModelCatalog, packModelCatalogResult } from '../src/domain/agent-model-catalog.ts'

let checks=0
const eq=(a:unknown,b:unknown,n:string)=>{assert.deepEqual(a,b,n);checks++}
const yes=(a:unknown,n:string)=>{assert.ok(a,n);checks++}
const throws=(f:()=>unknown,n:string)=>{assert.throws(f);checks++}
const facts={contract:'popxtv-video-capabilities-v1',modes:['text','first_frame','first_last_frame','references','extend'],blockedModes:[],
 support:{textToVideo:true,imageToVideo:true,firstLastFrame:true,imageReference:true,videoReference:true,audioReference:true,videoEdit:false,videoExtend:true},
 parameters:{durationSeconds:[6,10],aspectRatios:['16:9'],resolutions:['720p','768p'],generateAudio:true,nativeAudio:false,autoDuration:true,negativePrompt:true,watermark:true,webSearch:true,seed:true,seedRange:{min:0,max:100},numInferenceSteps:[4,8]},
 referenceLimits:{images:{max:3,limitStatus:'known'},videos:{max:1,limitStatus:'known'},audios:{max:null,limitStatus:'unlimited'}},variants:[],defaults:{mode:'text',resolution:'720p'}}
const base:RecommendModel={id:'fixture-video',label:'用户模型名',provider:'PopxTV',viaSource:true,selectable:true,available:null,availability:{status:'unknown',reason:null,retryAt:null},pointRate:null,modes:['text'],durations:[],aspectRatios:[],resolutions:[],maxReferenceImages:null,maxReferenceVideos:null,maxReferenceAudios:null,defaults:{},capabilities:{},generationCapabilities:parseVideoCapabilities(facts)}
const change=(edit:(v:any)=>void):RecommendModel=>{const m=structuredClone(base);edit(m.generationCapabilities);return m}
const req={task:'Keep existing inputs',mode:'first_frame',referenceImageCount:1,referenceVideoCount:0,referenceAudioCount:0,durationSeconds:6,aspectRatio:'16:9',resolution:'720p',generateAudio:false,seed:0} as const
const run=(m=base,r:RecommendInput=req)=>recommendVideoModels([m],r,{certified:true})
const fit=(m=base,r:RecommendInput=req)=>run(m,r).candidates.length
const rejected=(m:RecommendModel,r:RecommendInput,n:string)=>eq(fit(m,r),0,n)
eq(parseVideoCapabilities(facts),facts,'C01 v1 facts retained exactly')
for(const raw of [undefined,{}, {...facts,contract:'v99'}, {...facts,support:{imageToVideo:'yes'}},{...facts,modes:['oops']},{...facts,variants:'oops'}])eq(parseVideoCapabilities(raw),undefined,'C22 malformed or unversioned contract rejected')
const injected={...facts,privateKey:'secret-fixture',defaults:{...facts.defaults,apiKey:'secret-fixture'},support:{...facts.support,providerUrl:'secret-fixture'}}
yes(!JSON.stringify(parseVideoCapabilities(injected)).includes('secret-fixture'),'C22 nested whitelist strips private data')
eq(fit(),1,'C01 exact request succeeds without falling back to legacy empty arrays')
const firstOnly=change(c=>{c.modes=['text','first_frame'];c.support.firstLastFrame=false;c.support.imageReference=false;c.support.videoReference=false;c.support.audioReference=false;c.support.videoExtend=false;c.referenceLimits.images={max:0,limitStatus:'known'}})
eq(fit(firstOnly),1,'C02 first frame ignores zero content-reference limit')
rejected(firstOnly,{task:'references',needs:['reference-images']},'C02 first frame is not content reference')
rejected(change(c=>{c.modes=c.modes.filter((s:string)=>s!=='first_frame');c.support.imageToVideo=false}),req,'C03 references do not imply first frame')
rejected(change(c=>{c.modes=['extend'];for(const k of Object.keys(c.support))c.support[k]=k==='videoExtend'}),{task:'reference',needs:['video-reference']},'C04 extend does not imply video reference')
rejected(change(c=>{c.modes=['edit'];for(const k of Object.keys(c.support))c.support[k]=false}),{task:'edit',needs:['video-edit']},'C05 raw edit is not supported reference edit')
rejected(change(c=>c.blockedModes=['first_frame']),req,'C06 contradictory blocked mode fails closed')
for(const value of [null,undefined])rejected(change(c=>c.support.imageToVideo=value),req,'C07 unknown capability never becomes support')
for(const [max,status,expected] of [[0,'known',0],[3,'known',1],[null,'unlimited',1],[null,'unknown',0]] as const){
 const m=change(c=>{c.referenceLimits.images={max,limitStatus:status};if(max===0)c.support.imageReference=false})
 eq(fit(m,{task:'refs',mode:'references',referenceImageCount:2,referenceVideoCount:0,referenceAudioCount:0}),expected,'C08 '+status+' '+max)
}
for(const [mode,count,expected] of [['first_frame',0,0],['first_frame',1,1],['first_frame',2,0],['first_last_frame',1,0],['first_last_frame',2,1]] as const)eq(fit(base,{task:'frame',mode,referenceImageCount:count}),expected,'C09 exact frame cardinality')
rejected(change(c=>c.parameters.nativeAudio=true),req,'C10 native sound cannot promise silence')
eq(fit(change(c=>{c.parameters.nativeAudio=true;c.parameters.generateAudio=false}),{...req,generateAudio:true}),1,'C10 native sound may satisfy sound without switch')
rejected(change(c=>{c.parameters.nativeAudio=null;c.parameters.generateAudio=null}),req,'C10 unknown sound fails requirement')
for(const field of ['durationSeconds','aspectRatio','resolution'] as const)rejected(base,{...req,[field]:field==='durationSeconds'?7:field==='resolution'?'1080p':'9:16'},'C11 exact '+field)
const variants=change(c=>c.variants=[{id:'first',modes:['first_frame'],resolutions:['720p'],resolution:'720p',denoiseSteps:8},{id:'refs',modes:['references'],resolutions:['768p'],resolution:'768p',denoiseSteps:4}])
rejected(variants,{...req,resolution:'768p'},'C12 variants cannot combine mode and resolution unions')
rejected(variants,{...req,loraVariant:'refs'},'C12 explicitly selected variant is exact')
rejected(variants,{task:'both',needs:['image-to-video','reference-images']},'C12 multiple needed modes must fit one variant')
rejected(variants,{...req,numInferenceSteps:8},'C13 fixed variant rejects custom sampling')
for(const seed of [0,100])eq(fit(base,{...req,seed}),1,'C14 valid seed '+seed)
rejected(base,{...req,seed:101},'C14 out-of-range seed')
for(const field of ['watermark','webSearch','autoDuration'] as const){eq(fit(base,{...req,[field]:false}),1,'C14 false '+field);rejected(change(c=>c.parameters[field]=null),{...req,[field]:false},'C14 unknown explicit false '+field)}
rejected(base,{...req,autoDuration:true},'C15 automatic and fixed duration conflict')
rejected({...base,limits:{audioOnly:false,sources:[]}},{task:'sound',mode:'references',referenceImageCount:0,referenceVideoCount:0,referenceAudioCount:1},'C16 pure audio input forbidden')
rejected(base,{task:'sound',mode:'references',referenceAudioCount:1},'C16 unknown pure audio permission')
eq(run(base,{...req,model:'other'}).candidates,[],'C17 specified absent model never replaced')
rejected(base,{...req,excludedModelIds:[base.id]},'C18 exclude precise ID even when nickname matches')
eq(run().candidates[0]!.selection.可用,null,'C19 capability fit is not verified health')
eq(run().candidates[0]!.selection.可选,true,'C19 explicit unknown-health selection allowed')
for(const edit of [{selectable:false},{available:false},{declaredAvailable:false},{selectable:undefined,available:true,availability:{status:'available',verifiedAt:1,validUntil:2}},{availability:{status:'temporarily_unavailable'}}])rejected({...base,...edit} as RecommendModel,req,'C20 permission/cooldown/expiry cannot be bypassed')
eq(fit({...base,testFailures:[{expiresAt:Date.now()+1800000}]} as RecommendModel),1,'C21 advisory test label never vetoes capability fit')
rejected({...base,generationCapabilities:undefined},req,'C22 missing source contract never uses legacy guesses')
eq(run().candidates[0]!.pricing.pointRate,null,'C23 missing price stays unknown')
eq(run().candidates[0]!.pricing.pointsFor5s,null,'C23 never extrapolate five-second price')
const frozen=JSON.stringify(base);run();eq(JSON.stringify(base),frozen,'C26 matching never normalizes or writes a card')
throws(()=>requirementsFromVideoInputs('task',{firstFrame:'resolved.png'}),'C09 ambiguous role must be explicit')
throws(()=>requirementsFromVideoInputs('task',{mode:'references',referenceImages:['']}),'C26 unresolved artifacts rejected')
throws(()=>requirementsFromVideoInputs('task',{mode:'first_frame',firstFrame:'a',referenceImages:['b']}),'C09 cannot merge input roles')
const collected=requirementsFromVideoInputs('task',{mode:'first_frame',firstFrame:'resolved-user-artifact'},{generateAudio:false,seed:0})
eq(collected,{task:'task',mode:'first_frame',referenceImageCount:1,referenceVideoCount:0,referenceAudioCount:0,generateAudio:false,seed:0},'C26 resolved artifact adapter preserves explicit parameters')
eq(RECOMMEND_AGENT_SCHEMA.required,Object.keys(RECOMMEND_PROPERTIES),'C25 strict schema has every nullable field')
throws(()=>run(base,{task:'t',mode:'bogus'}),'input enums validated')
throws(()=>run(base,{task:'t',referenceImageCount:1}),'input role cannot be guessed')
throws(()=>run(base,{...req,candidateLimit:1.5}),'fractional limit rejected')
throws(()=>recommendCliRequirements('task',{audio:'yes'}),'CLI boolean cannot silently become false')
const packed=compactModelCatalog({video:[{id:base.id,能力:base.generationCapabilities,输入限制:{sources:['x'.repeat(400)]}}]})
eq(JSON.parse(packModelCatalogResult(packed)),packed,'C01 serialization retains whole capability facts')
eq(JSON.parse(packModelCatalogResult({video:[{能力:base.generationCapabilities}],padding:'x'.repeat(31000)})).video[0].能力,base.generationCapabilities,'C01 capability JSON not truncated at old 30K boundary')

const dir=mkdtempSync('/tmp/popxtv-source-capability-')
for(const k of Object.keys(process.env))if(/^(POPX_|LLM_|OIDC_|QWEN_|OPENGW_|BYTEPLUS_)/.test(k))delete process.env[k]
Object.assign(process.env,{DATA_DIR:dir,POPX_SOURCE_SKEY:'skey_offline_capability_fixture',POPX_SOURCE_BASE_URL:'https://source.mock.invalid',POPX_MEDIA_CHANNEL:'popxtv',POPX_LLM_CHANNEL:'popxtv'})
const nativeFetch=globalThis.fetch,nativeListen=Server.prototype.listen
Server.prototype.listen=function(){throw Error('No listeners allowed')} as typeof nativeListen
const hits:string[]=[]
const wireModel={...base,limits:{audioOnly:false,sources:['fixture']},generationCapabilities:{...facts,defaults:{...facts.defaults,apiKey:'private-fixture'}}}
globalThis.fetch=async(input,init)=>{
 const u=new URL(String(input));eq(u.origin,'https://source.mock.invalid','only mock source may be queried');eq(init?.method??'GET','GET','C27 no generation writes')
 hits.push(u.pathname)
 if(u.pathname==='/v1/videos/models')return Response.json({models:[wireModel]})
 if(u.pathname==='/v1/agent/capabilities')return Response.json({sourceVersion:'fixture',features:{mediaUnverifiedSelection:true}})
 if(/\/(images|audio)\/(models|operations|voices|capabilities)$/.test(u.pathname))return Response.json({models:[],items:[]})
 throw Error('Unexpected mock route '+u.pathname)
}
let database:any
try {
 const {discoverSourceMedia}=await import('../src/source/media.ts')
 const first=await discoverSourceMedia();eq(first.videoModels[0]!.generationCapabilities,facts,'C01 adapter whitelists complete facts')
 const before=hits.length;await discoverSourceMedia();eq(hits.length,before,'C24 snapshot caches capability facts without force refresh')
 const {AGENT_TOOLS,instructions}=await import('../src/domain/agent.ts')
 const db=await import('../src/db/index.ts');database=db.db
 const user=db.users.upsert({sub:'capability-fixture',username:'capability-fixture',name:'用户名字',picture:''},'')
 const film=db.films.create({title:'用户卡片不翻译',ownerSub:user.sub}),session=db.agentSessions.create(user.sub,film.id,'fixture')
 const ctx={user,session,emit:()=>{},signal:new AbortController().signal,gate:()=>({ok:true})}
 const tool=AGENT_TOOLS.find(t=>t.name==='list_models')!
 yes(!('spends' in tool&&tool.spends)&&!('mutates' in tool&&tool.mutates),'C27 catalog tool remains read only')
 yes(instructions(ctx).includes('写卡后检查 notes 并重读关键参数'),'C26 runtime rule requires checking normalized write receipts')
 const selected=await tool.run({kind:'video',requirements:req},ctx) as any
 eq(selected.videoRecommendation.candidates.map((v:any)=>v.modelKey),[base.id],'C25 actual canvas uses shared matching')
 eq(selected.video[0].能力,facts,'C01 actual canvas retains exact facts')
 await assert.rejects(()=>tool.run({kind:'image',requirements:req},ctx));checks++
 const {READ_TOOLS}=await import('../src/mcp/tools-read.ts')
 for(const name of ['recommend_video_models','search_models']){
   const t=READ_TOOLS.find(t=>t.name===name)!;let result:any
   await t.run({...req,action:'recommend-video'}, {call:async(method:string,path:string,body:any)=>{eq(method,'POST','C25 recommendation method');eq(path,'/api/models/recommend-video','C25 same local endpoint');eq(body,req,'C25 complete MCP forwarding');result=recommendVideoModels(first.videoModels,body,{certified:true});return {status:200,body:result}}} as any)
   eq(result.candidates.map((c:any)=>c.modelKey),[base.id],'C25 MCP outcome matches canvas')
 }
 // Execute the actual HTTP route body with read-only dependencies; never import/start server.ts.
 const server=readFileSync('src/server.ts','utf8'),begin=server.indexOf("    if (method === 'POST' && seg[1] === 'models' && seg[2] === 'recommend-video'")
 const end=server.indexOf("    if (method === 'GET' && seg[1] === 'models'",begin)
 const http=runInNewContext(stripTypeScriptTypes('async function route(){'+server.slice(begin,end)+'};route'),{method:'POST',seg:['api','models','recommend-video'],req:{},res:{},me:user,discover:async()=>first,readJson:async()=>req,json:(_r:any,v:any)=>v,decorate:(_k:any,rows:any)=>rows,isCertified:()=>true,automaticModelCooldowns:()=>new Map(),recommendVideoModels,RecommendError})
 const response=await http();eq(response.candidates.map((c:any)=>c.modelKey),[base.id],'C25 actual HTTP route matches canvas')
 const videoStart=server.indexOf("video: decorate('video', d.videoModels",end)
 const videoEnd=server.indexOf('\n        })),',videoStart)+14
 yes(videoStart>0&&videoEnd>videoStart,'actual API video projection located')
 const projection=server.slice(videoStart+7,videoEnd).replace(/,\s*$/,'')
 const projected=runInNewContext(stripTypeScriptTypes('const result='+projection+';result'),{d:first,decorate:(_k:any,rows:any)=>rows,forAi:{},siteDefaults:{},priceLabel:()=>null,refusedVideoModes:()=>[],supportsVideoEdit:()=>{throw Error('source must not infer model names')},certMarks:()=>({}),aiCert:true})
 eq(projected[0].generationCapabilities,facts,'C01 actual /api/models video projection preserves contract')
 const preload=join(dir,'fixture.mjs')
 writeFileSync(preload,`import{Server}from'node:net';Server.prototype.listen=function(){throw Error('No listening')};globalThis.fetch=async(input,init)=>{const u=new URL(String(input));if(u.origin!=='https://source.mock.invalid'||init?.method&&init.method!=='GET')throw Error('Only mock catalog GET');if(u.pathname==='/v1/videos/models')return Response.json({models:[${JSON.stringify(wireModel)}]});if(u.pathname==='/v1/agent/capabilities')return Response.json({features:{mediaUnverifiedSelection:true}});if(/\\/(images|audio)\\/(models|operations|voices|capabilities)$/.test(u.pathname))return Response.json({models:[],items:[]});throw Error('Unexpected '+u.pathname)};`)
 const cli=JSON.parse(execFileSync(process.execPath,['--import',preload,'src/cli.ts','models','recommend','Keep existing inputs','--mode','first_frame','--images','1','--videos','0','--audios','0','--duration','6','--ratio','16:9','--resolution','720p','--audio','false','--seed','0','--json'],{encoding:'utf8',env:{...process.env,DATA_DIR:join(dir,'cli')},timeout:30000}))
 eq(cli.candidates.map((c:any)=>c.modelKey),[base.id],'C25 real CLI subprocess matches HTTP/MCP/Agent')
 eq(cli.requested.generateAudio,false,'C25 real CLI retains false');eq(cli.requested.seed,0,'C25 real CLI retains zero')
 for(const table of ['artifacts','source_jobs','credit_ledger'])eq((database.prepare('SELECT count(*) AS n FROM '+table).get() as any).n,0,'C27 zero business rows '+table)
 yes(hits.every(p=>!p.includes('/jobs')),'C27 zero submissions or job polling')
 yes(!JSON.stringify(selected).includes('private-fixture'),'C22 no secret defaults reach agent')
 eq(selected.video[0].名字,'用户模型名','C28 public labels remain unchanged')
 const {readSourceSnapshot,resetSourceSnapshots}=await import('../src/source/snapshot.ts')
 resetSourceSnapshots();let release!:(value:any)=>void
 const old=readSourceSnapshot('videos',()=>new Promise<any>(resolve=>{release=resolve})).catch(e=>e.code)
 process.env.POPX_SOURCE_SKEY+='-other-connection'
 const freshFacts=structuredClone(facts);freshFacts.parameters.durationSeconds=[8]
 await readSourceSnapshot('videos',async()=>({models:[{id:'new',generationCapabilities:freshFacts}]}))
 release({models:[{id:'old',generationCapabilities:facts}]})
 eq(await old,'resource_forbidden','C24 old connection response cannot return to a new connection')
 const current=await readSourceSnapshot<any>('videos',async()=>{throw Error('must cache fresh facts')})
 eq(current.models[0].generationCapabilities,freshFacts,'C24 new connection retains only its own contract')

}finally{database?.close();globalThis.fetch=nativeFetch;Server.prototype.listen=nativeListen;rmSync(dir,{recursive:true,force:true})}
console.log('PASS source video capability contract and wiring: '+checks+' assertions; mock GET only, zero listeners or generation submissions')
