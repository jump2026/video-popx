import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import type {BreakdownResult} from '../src/pipeline/breakdown.ts'
process.env.DATA_DIR=mkdtempSync(join(tmpdir(),'popx-breakdown-canvas-'))
const {db,films,canvases,nodes,edges,artifacts}=await import('../src/db/index.ts')
const {landBreakdown}=await import('../src/domain/breakdownLand.ts')
const film=films.create({title:'多画布拉片验证'})
const first=canvases.defaultId(film.id),second=canvases.create(film.id).id
const source=nodes.create(film.id,{canvasId:second,type:'breakdown',x:100,y:100})
const unrelated=nodes.create(film.id,{canvasId:first,type:'group',x:0,y:0,w:10000,h:10000})
const result:BreakdownResult={runId:'run-1',segments:[],frames:[{index:0,path:'frame.jpg',in:0,out:1,name:'分镜'}],clips:[{index:0,path:'clip.mp4',in:0,out:1,seconds:1,name:'动态'}],audios:[{path:'audio.wav',in:0,out:1,seconds:1,name:'音乐',whole:true}],groups:[{kind:'image',title:'分镜',members:[0]},{kind:'video',title:'动态',members:[0]},{kind:'audio',title:'音乐',members:[0]}],delivery:'0–1 秒',named:false,model:null,usage:null,points:0,notes:[]}
function land(runId:string){db.exec('BEGIN');try{const landed=landBreakdown(source,{...result,runId},null);db.exec('COMMIT');return landed}catch(e){db.exec('ROLLBACK');throw e}}
assert.deepEqual(land('run-1'),{nodes:3,groups:3,edges:3})
assert.deepEqual(nodes.list(film.id,first).map(n=>n.id),[unrelated.id],'other canvas remains unchanged')
const groups=nodes.list(film.id,second).filter(n=>n.type==='group')
assert.equal(groups.length,3)
assert.ok(Math.min(...groups.map(n=>n.y))<1000,'other canvas does not push output away')
for(const edge of edges.list(film.id,second)){assert.equal(nodes.get(edge.sourceId)!.canvasId,second);assert.equal(nodes.get(edge.targetId)!.canvasId,second)}
for(const node of nodes.list(film.id,second).filter(n=>n.parentId)){assert.equal(nodes.get(node.parentId!)!.canvasId,second);if(node.type!=='audio')assert.ok(artifacts.selectedForNode(node.id,node.type==='video'?'video':'image',node.type==='video'?'draft':null)?.path)}
const positions=groups.map(n=>({id:n.id,x:n.x,y:n.y}))
land('run-2')
assert.equal(nodes.list(film.id,second).length,13)
assert.equal((nodes.get(source.id)!.data.outputGroupIds as string[]).length,6)
for(const before of positions){const after=nodes.get(before.id)!;assert.equal(after.x,before.x);assert.equal(after.y,before.y)}
console.log('PASS: breakdown outputs, groups and edges stay on source canvas; layout ignores other canvases; reruns preserve old outputs. '+process.env.DATA_DIR)
