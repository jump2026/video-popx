import catalog from '../domain/smart-cut-fonts.json' with {type:'json'}
import {config} from '../config.ts'
import {mkdir,readFile,writeFile,rename,rm,stat} from 'node:fs/promises'
import {resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const exec=promisify(execFile)
const bundled:Record<string,string>={'Source Han Sans CN':'SourceHanSansCN-Regular.otf','Noto Sans SC':'NotoSansSC.ttf','Noto Serif SC':'NotoSerifSC.ttf','Roboto':'Roboto.ttf','Inter':'Inter.ttf'}
const pending=new Map<string,Promise<string>>()
export async function smartCutFont(family:string,signal?:AbortSignal):Promise<string>{
 signal?.throwIfAborted()
 const local=bundled[family]
 if(local){const path=resolve(import.meta.dirname,'../../assets/fonts/smart-cut',local);try{await stat(path);return path}catch{}}
 const font=catalog.find(f=>f.family===family)
 if(!font)throw Error('字体不在可用目录中')
 const dir=resolve(config.dataDir,'cache','smart-fonts'),path=resolve(dir,font.id+'.ttf')
 try{await stat(path);return path}catch{}
 let task=pending.get(font.id)
 if(!task){
  if(pending.size>=6)throw Error('字体加载繁忙，请稍后重试')
  task=(async()=>{
   await mkdir(dir,{recursive:true});const temp=path+'.'+randomUUID()+'.tmp'
   try{
    const response=await fetch(font.url,{signal:AbortSignal.timeout(45000)})
    if(!response.ok||Number(response.headers.get('content-length'))>40*1024*1024)throw Error('字体下载失败，请重试')
    const reader=response.body!.getReader(),chunks:Uint8Array[]=[];let size=0
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>40*1024*1024)throw Error('字体文件过大');chunks.push(value)}}finally{await reader.cancel()}
    const bytes=Buffer.concat(chunks)
    if(bytes.length<12||!['00010000','4f54544f','74746366','774f4646','774f4632'].includes(bytes.subarray(0,4).toString('hex')))throw Error('字体文件格式无效')
    await writeFile(temp,bytes)
    const result=await exec('fc-scan',['--format','%{family}',temp],{timeout:10000,maxBuffer:65536})
    if(!result.stdout.trim())throw Error('此字体无法用于视频导出')
    await rename(temp,path);return path
   }finally{await rm(temp,{force:true})}
  })().finally(()=>pending.delete(font.id));pending.set(font.id,task)
 }
 const pathResult=await task;signal?.throwIfAborted();return pathResult
}
export async function smartCutFontBytes(id:string){const font=catalog.find(f=>f.id===id);if(!font)return null;return readFile(await smartCutFont(font.family))}
