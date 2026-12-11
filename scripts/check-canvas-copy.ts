import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
const dir=mkdtempSync('/tmp/popxtv-canvas-copy-');process.env.DATA_DIR=dir
const {db,users,films,canvases,nodes,edges}=await import('../src/db/index.ts')
const {copyCanvas}=await import('../src/domain/canvas-copy.ts')
try {
users.upsert({sub:'copy-check',username:'check',name:'check',picture:''},'check')
const film=films.create({title:'复制校验',ownerSub:'copy-check'}),source=canvases.list(film.id)[0]!
const group=nodes.create(film.id,{type:'group',name:'分组',canvasId:source.id})
const a=nodes.create(film.id,{type:'text',name:'提示',parentId:group.id,canvasId:source.id,params:{text:'橙色 X'}})
const b=nodes.create(film.id,{type:'image',name:'图片',parentId:group.id,canvasId:source.id,params:{prompt:'参考提示'},data:{run:{status:'running',jobId:'must-not-copy'},sourceNodeId:a.id}})
edges.create(film.id,{sourceId:a.id,targetId:b.id,createdAt:10})
const target=randomUUID(),copied=copyCanvas(film.id,source.id,target)
assert.equal(copied.id,target)
const copies=nodes.list(film.id,target),cg=copies.find(n=>n.type==='group')!,ca=copies.find(n=>n.type==='text')!,cb=copies.find(n=>n.type==='image')!
assert.equal(copies.length,3);assert.equal(ca.parentId,cg.id);assert.equal(cb.parentId,cg.id)
assert.equal(cb.data.run,undefined);assert.equal(cb.data.sourceNodeId,ca.id)
assert.equal(edges.list(film.id,target)[0]!.sourceId,ca.id);assert.equal(edges.list(film.id,target)[0]!.createdAt,10)
assert.equal((nodes.get(b.id)!.data.run as {status:string}).status,'running')
copyCanvas(film.id,source.id,target);assert.equal(canvases.list(film.id).length,2);assert.equal(nodes.list(film.id,target).length,3)
const other=films.create({title:'其他项目',ownerSub:'copy-check'})
assert.throws(()=>copyCanvas(other.id,source.id,randomUUID()),/不存在/)
assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
console.log('PASS canvas copy: structure, parents, references, edge order, no inherited job, replay and isolation')
} finally {db.close();rmSync(dir,{recursive:true,force:true})}
