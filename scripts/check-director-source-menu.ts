import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {CANVAS_JS} from '../src/web/canvas.ts'
const source={id:'picture',type:'upload',params:{path:'/uploads/reference.png'}}
const menu:any={dataset:{},style:{},getBoundingClientRect:()=>({width:196,height:300})},batches:any[]=[]
const context:any={window:{},crypto:{randomUUID:()=> 'new-director'},SNAP:10,
 nodeById:(id:string)=>id===source.id?source:null,
 hasImage:(n:any)=>['upload','image'].includes(n.type)&&Boolean(n.params.path),
 mediaPath:(n:any)=>n.params.path,isVidPath:(p:string)=>p.endsWith('.mp4'),
 specs:{specs:{director:{label:'导演台',size:{w:480,h:300},inputs:[{id:'in',label:'输入'}],outputs:[{id:'out',label:'输出'}]}}},
 wrap:()=>({getBoundingClientRect:()=>({width:1200,height:900})}),$:()=>menu,esc:(s:string)=>s,tIco:()=>'',
 doOps:async(ops:any[])=>{batches.push(ops);return true},toast:()=>{}}
const section=(start:string,end:string)=>CANVAS_JS.slice(CANVAS_JS.indexOf(start),CANVAS_JS.indexOf(end,CANVAS_JS.indexOf(start)))
runInNewContext(section('function directorImageSource(', 'function linkMenu(')+section('const menuRow =', 'function nodeMenu(')+section('window.addNode =', 'window.delSelection =')+';window.targets=linkTargets;window.show=showMenu',context)
const from={node:source.id,side:'out',port:'out'}
for(const [type,path,enabled] of [['upload','/uploads/ref.png',true],['image','/uploads/ref.png',true],['upload','/uploads/movie.mp4',false],['video','/uploads/movie.mp4',false],['image','',false]] as const){
 source.type=type;source.params.path=path
 const targets=context.window.targets(from)
 assert.equal(targets[0].disabled,!enabled)
 context.window.show(10,10,{x:600,y:100},{from,targets})
 assert.match(menu.innerHTML,/data-type="director"/)
 assert.equal(menu.innerHTML.includes(' disabled'),!enabled)
 const before=batches.length
 await context.window.addNode('director',{x:600,y:100},{from,handle:'in'})
 assert.equal(batches.length,before+(enabled?1:0))
 if(enabled){const ops=batches.at(-1);assert.equal(ops[0].node.data.directorImageSourceId,source.id);assert.equal(ops[1].edge.sourceId,source.id);assert.equal(ops[1].edge.targetId,ops[0].node.id)}
}
assert.equal(context.window.targets({...from,side:'in'}).length,0)
await context.window.addNode('director',{x:600,y:100},null)
assert.equal(batches.at(-1).length,1)
console.log('PASS: image reference and edge; video/empty disabled; standalone director unchanged')
