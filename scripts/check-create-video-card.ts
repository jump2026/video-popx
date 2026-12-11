import assert from 'node:assert/strict'
import vm from 'node:vm'
import {CANVAS_JS} from '../src/web/canvas.ts'
const source={id:'image-source',type:'upload',params:{path:'image.png'}}
const graph={nodes:[source],edges:[]}
const context=vm.createContext({G:()=>graph,data:{film:{draftVideoModel:'video-test'}},specs:{videoModels:[{id:'video-test',maxReferenceImages:1,modes:['first_frame']}]},styleish:()=>false,mentKindKey:()=> 'image'})
const modelCode=CANVAS_JS.slice(CANVAS_JS.indexOf('function modelFor('),CANVAS_JS.indexOf('/** 一次按运行会回来几张'))
const validateCode=CANVAS_JS.slice(CANVAS_JS.indexOf('function videoRefError('),CANVAS_JS.indexOf('async function doOps('))
const brokenModel=modelCode.replace(/  \/\/ 建卡批次[^\n]*\n  n = \{ \.\.\.n, params: n.params \|\| \{\} \}\n/,'')
vm.runInContext(brokenModel+validateCode,context)
const fresh={id:'new-video',type:'video',name:'',x:500,y:100}
context.ops=[{op:'addNode',node:fresh},{op:'addEdge',edge:{sourceId:source.id,targetId:fresh.id}}]
assert.throws(()=>vm.runInContext('addedVideoRefError(ops)',context),/tier/)
vm.runInContext(modelCode,context)
assert.equal(vm.runInContext('addedVideoRefError(ops)',context),'')
assert.equal(Object.hasOwn(fresh,'params'),false,'validation must not mutate pending node')
context.ops.push({op:'addNode',node:{...source,id:'second'}},{op:'addEdge',edge:{sourceId:'second',targetId:fresh.id}})
assert.match(vm.runInContext('addedVideoRefError(ops)',context),/最多支持 1/)
console.log('PASS pending video without params, static reference, max reference guard and immutable validation')
