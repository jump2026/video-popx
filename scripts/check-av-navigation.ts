import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
const source=readFileSync('src/web/canvas.ts','utf8')
const fn=source.slice(source.indexOf('async function videoTool(n,act)'),source.indexOf('const videoSplitting=new Set();'))
for(const phase of ['request','reload','stay','failure'] as const){
 let resolveRequest!:(v:unknown)=>void,resolveLoad!:()=>void,rejectRequest!:(e:Error)=>void
 let requests=0,loads=0,renders=0
 const messages:string[]=[]
 const context:any={filmId:'film',canvasId:'source',selN:new Set(['original']),selE:new Set(['edge']),videoSplitting:new Set(),audioSplitActive:new Set(),
   api:()=>{requests++;return new Promise((resolve,reject)=>{resolveRequest=resolve;rejectRequest=reject})},
   load:()=>{loads++;return new Promise<void>(resolve=>{resolveLoad=resolve})},
   toast:(s:string)=>messages.push(s),renderCanvas:()=>renders++,markSel:()=>{},drawWires:()=>{}}
 runInNewContext(fn+';globalThis.invoke=videoTool',context)
 context.separateVideoForCanvas=()=>context.api()
 const pending=context.invoke({id:'video'},'asplit')
 await context.invoke({id:'video'},'asplit');assert.equal(requests,1,'double click does not start duplicate work')
 if(phase==='failure'){rejectRequest(Error('missing audio'));await pending;assert.equal(context.videoSplitting.size,0);assert.equal(messages.at(-1),'missing audio');continue}
 if(phase==='request')context.canvasId='other'
 resolveRequest({nodes:[{id:'video-result'},{id:'audio-result'}]})
 await new Promise(resolve=>setTimeout(resolve,0))
 if(phase!=='request'){assert.equal(loads,1);if(phase==='reload')context.canvasId='other';resolveLoad()}
 await pending
 if(phase==='stay'){assert.deepEqual([...context.selN],['audio-result']);assert.equal(context.selE.size,0);assert.equal(renders,1)}
 else {assert.deepEqual([...context.selN],['original']);assert.deepEqual([...context.selE],['edge']);assert.equal(renders,0);assert.match(messages.at(-1)!,/原画布/)}
 assert.equal(context.videoSplitting.size,0)
}
console.log('PASS: AV split duplicate clicks, canvas changes during request/reload, successful selection and error recovery')
