/** Execute the actual editor guards and save functions without listeners or providers. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
const page=readFileSync(new URL('../src/web/page.ts',import.meta.url),'utf8')
const canvas=readFileSync(new URL('../src/web/canvas.ts',import.meta.url),'utf8')
const start=page.indexOf('if (window.popRegisterLocaleGuard) window.popRegisterLocaleGuard(async () => {')
assert.ok(start>0)
const guardSource=page.slice(start,page.indexOf('\nsetView(view)',start))
function fixture(patch: Record<string,unknown>={}){
 let guard!:()=>Promise<true|string>
 const state:any={
  window:{popRegisterLocaleGuard:(fn:typeof guard)=>{guard=fn},popT:(key:string)=>key},
  document:{querySelector:()=>null,getElementById:()=>null,activeElement:{blur:()=>{}}},
  portraitDraft:null,portraitAdmin:null,portraitBusy:false,portraitEdit:()=>({id:"",name:""}),officialStyleDraft:null,officialStyleDirty:false,officialStyleBusy:false,agDirty:()=>false,keyBusy:'',srcDraft:{skey:''},keyDraft:{llm:{},generation:{}},
  audioEditing:null,depthLocalRuns:new Map(),depthSubmitting:new Set(),agtRefIds:[],agtFilePaths:[],agtPasteIds:[],dirMd:null,scpEd:null,
  gSave:{timer:0},flushGbarSave:()=>{throw Error('Unexpected save')},localeWrites:new Set(),localeSaveFaults:new Set(),graphWriteTail:Promise.resolve(),graphSaveFailed:false,
  Date,Promise,setTimeout,...patch,
 }
 runInNewContext(guardSource,state);return {state,guard:()=>guard()}
}
assert.equal(await fixture().guard(),true)
assert.equal(await fixture({portraitDraft:{id:'',name:''}}).guard(),true,'an unchanged portrait form does not lock language switching')
assert.equal(await fixture({portraitDraft:{id:'',name:'New name'}}).guard(),'account:unsaved')
assert.equal(await fixture({officialStyleDirty:true}).guard(),'account:unsaved')
assert.equal(await fixture({srcDraft:{baseUrl:'https://changed.invalid',skey:''}}).guard(),'account:unsaved')
assert.equal(await fixture({depthLocalRuns:new Map([['local',{}]])}).guard(),'account:localTaskRunning')
assert.equal(await fixture({agtPasteIds:['pending-reference']}).guard(),'account:unsentDraft')
assert.equal(await fixture({localeSaveFaults:new Set(['/shots/shot'])}).guard(),'account:saveFailed')
assert.equal(await fixture({graphSaveFailed:true}).guard(),'account:saveFailed')
assert.equal(await fixture({scpEd:{dirty:true}}).guard(),'account:unsaved')
assert.equal(await fixture({gSave:{timer:1},flushGbarSave:async()=>false}).guard(),'account:saveFailed')
const pending=fixture();let saved=false
const write=new Promise<void>(resolve=>setTimeout(()=>{saved=true;pending.state.localeWrites.delete(write);resolve()},50))
pending.state.localeWrites.add(write)
assert.equal(await pending.guard(),true);assert.equal(saved,true,'real outstanding write must finish')
const changed=fixture();changed.state.graphWriteTail=Promise.resolve().then(()=>{changed.state.graphWriteTail=Promise.resolve()})
assert.equal(await changed.guard(),true) // settled before the guard reaches its final queue snapshot
function fn(source:string,name:string){const start=source.indexOf('function '+name+'(');assert.ok(start>0);return source.slice(source.lastIndexOf('async ',start)>start-7?start-6:start,source.indexOf('\n}\n',start)+3)}
let rejectSave=true
const el={dataset:{base:'old',id:'shot',p:'imagePrompt'},isConnected:true}
const state:any={gSave:{sent:null},richText:()=> 'new prompt',api:async()=>{if(rejectSave)throw Error('fixture save failed');return {shot:{id:'shot'}}},data:{shots:[]},toast:()=>{}}
const saveShot=runInNewContext(fn(canvas,'saveShotP')+';saveShotP',state)
assert.equal(await saveShot(el),false)
assert.equal(el.dataset.base,'old','failed write must not advance persisted baseline')
assert.equal(state.gSave.sent,null)
rejectSave=false;assert.equal(await saveShot(el),true);assert.equal(el.dataset.base,'new prompt')
const control={dataset:{},isConnected:true}
const s:any={gSave:{timer:0,el:control,id:'n',key:'prompt',sent:null},clearTimeout,fieldValue:()=> 'edited',nodeById:()=>({id:'n',params:{prompt:'old'}}),segOn:()=>false,paramPatch:(_n:unknown,key:string,value:string)=>({[key]:value}),doOps:async()=>false}
const commit=runInNewContext(fn(canvas,'commitSave')+';commitSave',s)
assert.equal(await commit(),false);assert.equal(s.gSave.sent,null,'unsuccessful graph update is not a saved value')
s.doOps=async()=>true;assert.equal(await commit(),true);assert.equal(s.gSave.sent,'edited')
console.log('✓ i18n editor guards: pending writes, local tasks, unsent references, save failures and confirmed persisted baselines')
