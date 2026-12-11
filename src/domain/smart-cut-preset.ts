import presets from './smart-cut-presets.json' with {type:'json'}
import {SMART_CUT_CONFIG} from './smart-cut-config.ts'
import {nodeInputs} from './run.ts'
import {fileKind} from './media.ts'
import {paths,config} from '../config.ts'
import {copyFile,mkdir} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {resolve,relative} from 'node:path'
import type {GraphNode} from './types.ts'
import type {GraphOp} from './graph.ts'
/** Prepare an undoable batch. No generation, no graph writes, no replacement of existing user sources. */
export async function smartCutPreset(node:GraphNode,modeKey:string):Promise<GraphOp[]>{
 if(node.type!=='video-clip'||!node.params.smartCut)throw Error('请选择智能剪辑节点')
 const mode=SMART_CUT_CONFIG.modes.find(m=>m.modeKey===modeKey)
 const preset=presets[modeKey as keyof typeof presets]
 if(!mode||!preset)throw Error('剪辑预设不存在')
 const kinds=new Set(nodeInputs(node.id).flatMap(u=>u.files.map(fileKind)))
 const material=preset.materials.filter(m=>!kinds.has(m.nodeType as 'video'|'image'|'audio'))
 const params={cutMode:modeKey,...('params'in mode?mode.params:{}),...(!String(node.params.prompt||'').trim()?{prompt:preset.prompt}:{})}
 const ops:GraphOp[]=[{op:'updateNode',id:node.id,patch:{params}}]
 const dir=resolve(paths.out(node.filmId),'smart-cut-presets');await mkdir(dir,{recursive:true})
 const group=node.parentId||randomUUID()
 if(material.length&&!node.parentId){ops.push({op:'addNode',node:{id:group,type:'group',name:mode.name,x:node.x-740,y:node.y-40,w:1350,h:Math.max(430,material.length*390+80)}});ops.push({op:'updateNode',id:node.id,patch:{parentId:group}})}
 for(const [i,m]of material.entries()){
  const source=resolve(import.meta.dirname,'../../assets/smart-cut/presets',m.file),dest=resolve(dir,m.file)
  await copyFile(source,dest)
  const id=randomUUID(),kind=m.nodeType,ratio='width'in m&&'height'in m?Number(m.width)/Number(m.height):1
  ops.push({op:'addNode',node:{id,type:kind==='audio'?'audio':'upload',name:({'audio':'音频参考','productImage':'产品图','refVideo':'参考视频','video':'口播素材','generatedVideo':'视频素材'}as Record<string,string>)[m.slotKey]+' '+(i+1),x:node.x-740,y:node.y+i*390,parentId:group,params:{path:relative(config.dataDir,dest)},data:{natRatio:ratio,smartCutPreset:modeKey}}})
  ops.push({op:'addEdge',edge:{sourceId:id,targetId:node.id,sourceHandle:'out',targetHandle:'in'}})
 }
 return ops
}
