import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'popx-history-'))
const {films,nodes,edges,artifacts,canvases} = await import('../src/db/index.ts')
const {applyOps} = await import('../src/domain/graph.ts')
const film = films.create({title:'撤销回归'})
const cid = canvases.defaultId(film.id)
const op = (list: import('../src/domain/graph.ts').GraphOp[]) => applyOps(film.id,structuredClone(list),{canvasId:cid})
const snapshot = () => ({nodes:nodes.list(film.id).map(({createdAt,updatedAt,...n})=>n).sort((a,b)=>a.id.localeCompare(b.id)), edges:edges.list(film.id).sort((a,b)=>a.id.localeCompare(b.id))})
let passed=0
function roundtrip(label:string, batch:import('../src/domain/graph.ts').GraphOp[]) {
 const before=snapshot(),undo=op(batch),after=snapshot()
 let redo=op(undo);assert.deepEqual(snapshot(),before,label+' undo')
 for(let i=0;i<3;i++){const back=op(redo);assert.deepEqual(snapshot(),after,label+' redo '+i);redo=op(back);assert.deepEqual(snapshot(),before,label+' undo '+i)}
 passed++;console.log('PASS '+label)
}
op([{op:'addNode',node:{id:'a',type:'upload',name:'视频素材',params:{path:'sample.mp4'},x:100,y:100,data:{natRatio:16/9}}},{op:'addNode',node:{id:'b',type:'video',x:800,y:100}},{op:'addNode',node:{id:'c',type:'image',x:1600,y:100}}])
const add=op([{op:'addEdge',edge:{sourceId:'a',targetId:'b'}}]);const eid=edges.list(film.id)[0]!.id
op(op([{op:'removeEdge',id:eid}]))
assert.equal(edges.list(film.id)[0]!.id,eid,'restored edge ID must be stable')
op(add);assert.equal(edges.list(film.id).length,0,'older add-edge history must still remove restored edge');passed++
op([{op:'addEdge',edge:{sourceId:'a',targetId:'b'}},{op:'addEdge',edge:{sourceId:'c',targetId:'b'}}])
const disconnected=edges.list(film.id)[0]!.id
const reconnect=op([{op:'removeEdge',id:disconnected}])
const restoreSource=op([{op:'removeNode',id:'a'}]);op(restoreSource)
assert.ok(!edges.list(film.id).some(e=>e.id===disconnected),'node restore must not resurrect previously deleted edge');op(reconnect);passed++
roundtrip('删除连线及参考顺序',[{op:'removeEdge',id:edges.list(film.id)[0]!.id}])
roundtrip('删除两端节点和关联连线',[{op:'removeNode',id:'a'},{op:'removeNode',id:'b'}])
roundtrip('首次添加颜色和文本字段',[{op:'updateNode',id:'b',patch:{params:{prompt:'新提示词'},data:{temporaryFlag:true}}}])
roundtrip('移动素材',[{op:'moveNodes',moves:[{id:'a',x:300,y:500}]}])
roundtrip('打组',[{op:'addNode',node:{id:'g',type:'group'}},{op:'updateNode',id:'a',patch:{parentId:'g'}},{op:'updateNode',id:'b',patch:{parentId:'g'}}])
op([{op:'addNode',node:{id:'g',type:'group'}},{op:'updateNode',id:'a',patch:{parentId:'g'}},{op:'updateNode',id:'b',patch:{parentId:'g'}}])
op([{op:'updateNode',id:'g',patch:{x:-100,y:-120,w:2100,h:1200,data:{groupColor:'#ff9500'}}}])
const frameBefore=nodes.get('g')!
const removeLoose=op([{op:'addNode',node:{id:'unrelated',type:'text'}}])
assert.equal(nodes.get('g')!.w,frameBefore.w,'unrelated node creation must not resize groups');op(removeLoose);passed++
roundtrip('解组恢复自定义组框',[{op:'removeNode',id:'g'}])
roundtrip('删除组和成员：组在前',[{op:'removeNode',id:'g'},{op:'removeNode',id:'a'},{op:'removeNode',id:'b'}])
roundtrip('删除组和成员：成员在前',[{op:'removeNode',id:'b'},{op:'removeNode',id:'a'},{op:'removeNode',id:'g'}])
roundtrip('删除组内视频恢复边和组框',[{op:'removeNode',id:'a'}])
roundtrip('组色和名称',[{op:'updateNode',id:'g',patch:{name:'新组名',data:{groupColor:'#007aff'}}}])
const a=artifacts.create({filmId:film.id,nodeId:'b',kind:'video',tier:'draft',model:'fixture',prompt:'',params:{}})
artifacts.patch(a.id,{status:'completed',path:'video-v1.mp4',points:8})
const v2=artifacts.create({filmId:film.id,nodeId:'b',kind:'video',tier:'draft',model:'fixture',prompt:'',params:{}})
artifacts.patch(v2.id,{status:'completed',path:'video-v2.mp4',points:12})
roundtrip('生成视频删除恢复',[{op:'removeNode',id:'b'}])
assert.deepEqual(artifacts.forNode('b').map(a=>a.id).sort(),[a.id,v2.id].sort());assert.equal(artifacts.get(a.id)!.points,8)
const before=snapshot();assert.throws(()=>op([{op:'removeNode',id:'a'},{op:'addEdge',edge:{sourceId:'missing',targetId:'b'}}]));assert.deepEqual(snapshot(),before);passed++
assert.deepEqual(op([{op:'updateNode',id:'b',patch:{name:nodes.get('b')!.name}},{op:'removeEdge',id:'nonexistent'}]),[],'no-op must not consume history');passed++
console.log('PASS '+passed+' history scenarios; isolated DB '+process.env.DATA_DIR)
