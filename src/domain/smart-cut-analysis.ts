import {outputFiles} from './run.ts'
import {localize} from '../archive.ts'
import {fileKind} from './media.ts'
import {analyzeCutAudio} from '../pipeline/smart-cut-analysis.ts'
import type {GraphNode} from './types.ts'
export async function analyzeCutNode(node:GraphNode,speech:boolean,signal?:AbortSignal){
 const file=outputFiles(node).find(f=>['video','audio'].includes(fileKind(f)))
 if(!file)throw Error('节点没有已完成的视频或音频')
 await localize(file) // 本机只做临时中转：素材可能只在云上
 // 语音卡上写的是中文就按中文识别：自己判语言时 tiny 会把中文旁白认成英文（10-14）
 const script=/speech|tts/i.test(String(node.params.model??''))&&typeof node.params.prompt==='string'?node.params.prompt:''
 const language=/[\u4e00-\u9fff]/.test(script)?'chinese':undefined
 return {nodeId:node.id,...await analyzeCutAudio(file,{speech,signal,scope:node.filmId,language})}
}
