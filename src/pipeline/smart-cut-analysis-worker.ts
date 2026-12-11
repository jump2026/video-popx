import {pipeline,env} from '@huggingface/transformers'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
const pcm=await readFile(process.argv[2]!)
const samples=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength))
env.allowLocalModels=true;env.allowRemoteModels=false
const model=resolve('.tools/audio-smart')
const language=process.argv[3]
const recognize=await pipeline('automatic-speech-recognition',model,{device:'cpu',dtype:'q8',session_options:{graphOptimizationLevel:'disabled',intraOpNumThreads:2,interOpNumThreads:1}})
try{
 const result=await recognize(samples,{return_timestamps:true,chunk_length_s:30,stride_length_s:5,task:'transcribe',...(language?{language}:{})})
 console.log('SMART_TRANSCRIPT '+JSON.stringify(result))
}finally{await recognize.dispose()}
