import assert from 'node:assert/strict'
const {readOrderedSources,readMetadata}=await import(new URL('../src/web/smart-cut-media.js',import.meta.url).href)
let active=0,maximum=0,created=0,released=0
const delays=[80,60,10,30,40,20]
;(globalThis as any).document={createElement:()=>{
 created++;let started=false,timer:ReturnType<typeof setTimeout>
 const el:any={duration:2,pause(){},load(){},removeAttribute(){if(started){started=false;active--;released++}clearTimeout(timer)}}
 Object.defineProperty(el,'src',{set(url:string){started=true;active++;maximum=Math.max(maximum,active);const i=Number(url.split(':')[1]);timer=setTimeout(()=>el.onloadedmetadata?.(),delays[i]??1000)}})
 return el
}}
const items=delays.map((_,i)=>({url:'fixture:'+i,name:String(i),kind:'video'})),controller=new AbortController(),completion:number[]=[]
const results=await readOrderedSources(items,controller.signal,(_:unknown,i:number)=>completion.push(i))
assert.equal(maximum,4);assert.equal(active,0);assert.equal(released,6)
assert.notDeepEqual(completion,[0,1,2,3,4,5]);assert.deepEqual(results.map((r:any)=>r.source.name),['0','1','2','3','4','5'])
await readMetadata(items[0],controller.signal);assert.equal(created,6,'metadata should be reused on reopen')
const cancel=new AbortController(),pending=readMetadata({url:'fixture:99',name:'cancel',kind:'video'},cancel.signal);cancel.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(active,0)
console.log('PASS bounded concurrency, completion-independent order, metadata reuse, active-reader cancellation')
