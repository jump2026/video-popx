import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
process.env.DATA_DIR=mkdtempSync('/tmp/refidentity-check-')
const {films,nodes,edges}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {gatewayModeForVideoNode}=await import('../src/domain/video-mode.ts')
const f=films.create({title:'reference identity'})
const apply=(ops:any[])=>applyOps(f.id,ops)
apply([
 ...['image','video','audio'].map((kind,i)=>({op:'addNode',node:{id:kind,type:'upload',params:{path:['i.png','v.mp4','a.mp3'][i]}}})),
 {op:'addNode',node:{id:'target',type:'video',params:{prompt:'图 {{Mixed 1}} 视频 {{Mixed 2}} 声音 {{Mixed 3}} 运镜 {{CameraPreset 1}}',modeType:'mixed2video'}}},
 ...['image','video','audio'].map((id,i)=>({op:'addEdge',edge:{id:'e'+i,sourceId:id,targetId:'target',createdAt:100+i}})),
])
const prompt=()=>String(nodes.get('target')!.params.prompt)
const original=prompt()
let undo=apply([{op:'removeEdge',id:'e0'}])
assert.equal(prompt(),'图  视频 {{Mixed 1}} 声音 {{Mixed 2}} 运镜 {{CameraPreset 1}}')
const after=prompt();let redo=apply(undo);assert.equal(prompt(),original)
undo=apply(redo);assert.equal(prompt(),after);apply(undo)
undo=apply([{op:'removeNode',id:'video'}]);assert.equal(prompt(),'图 {{Mixed 1}} 视频  声音 {{Mixed 2}} 运镜 {{CameraPreset 1}}');apply(undo);assert.equal(prompt(),original)
undo=apply([{op:'removeEdge',id:'e0'},{op:'addEdge',edge:{sourceId:'image',targetId:'target',createdAt:200}}])
assert.equal(prompt(),'图 {{Mixed 3}} 视频 {{Mixed 1}} 声音 {{Mixed 2}} 运镜 {{CameraPreset 1}}');apply(undo);assert.equal(prompt(),original)
undo=apply([{op:'removeEdge',id:'e0'},{op:'updateNode',id:'target',patch:{params:{prompt:'新视频 {{Mixed 1}}'}}}]);assert.equal(prompt(),'新视频 {{Mixed 1}}');apply(undo);assert.equal(prompt(),original)
assert.throws(()=>apply([{op:'removeEdge',id:'e0'},{op:'addEdge',edge:{sourceId:'missing',targetId:'target'}}]));assert.equal(prompt(),original);assert.equal(edges.incoming('target').length,3)
assert.equal(gatewayModeForVideoNode('mixed2video',0),'references')
console.log('PASS: removal, reconnect order, source deletion, explicit prompt, undo/redo, rollback, video-only reference mode')

apply([{op:'addNode',node:{id:'audio-target',type:'video',params:{modeType:'text2video'}}}])
undo=apply([{op:'addEdge',edge:{sourceId:'audio',targetId:'audio-target'}}])
assert.equal(nodes.get('audio-target')!.params.modeType,'mixed2video')
redo=apply(undo);assert.equal(nodes.get('audio-target')!.params.modeType,'text2video')
apply(redo);assert.equal(nodes.get('audio-target')!.params.modeType,'mixed2video')
console.log('PASS: audio connection chooses references; undo/redo restores mode')
