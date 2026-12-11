import { runAudioWorker } from './audio-runtime.ts'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { config } from '../config.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { probe } from './assemble.ts'
import { separateAV, encodeSeparatedAudio } from './edit.ts'

export const STEM_MODEL = 'model_bs_roformer_ep_317_sdr_12.9755.ckpt'
export function audioSeparationAvailable() {
  try{
    const ready=JSON.parse(readFileSync(resolve(config.audioSeparation.modelDir,'ready.json'),'utf8'))
    return ready.model===STEM_MODEL && ready.sha256==='5b84f37e8d444c8cb30c79d77f613a41c05868ff9c9ac6c7049c00aefae115aa' && existsSync(config.audioSeparation.python) && existsSync(resolve(config.audioSeparation.modelDir, STEM_MODEL))
  }catch{return false}
}
export async function separateStems(source: string, directory: string, signal: AbortSignal) {
  if (!audioSeparationAvailable()) throw Error('音源分离模型尚未安装')
  const info = await probe(source)
  if (!info.hasAudio) throw Error('该素材没有音轨，无法提取')
  if (!info.duration) throw Error('源素材无法读取')
  if (info.duration > 180) throw Error('人声与背景音提取支持不超过3分钟的素材')
  await mkdir(directory, { recursive: true })
  const lock=resolve(config.audioSeparation.modelDir,'.worker-lock')
  let locked=false
  while(!locked){
    signal.throwIfAborted()
    try{
      await mkdir(lock);locked=true
      const {writeFile}=await import('node:fs/promises')
      await writeFile(resolve(lock,'pid'),String(process.pid))
    }catch(error){
      if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error
      try{
        const pid=Number(await readFile(resolve(lock,'pid'),'utf8'))
        if(Number.isInteger(pid)&&pid>0){try{process.kill(pid,0)}catch(e){if((e as NodeJS.ErrnoException).code==='ESRCH')await rm(lock,{recursive:true,force:true})}}
      }catch{}
      await delay(1000,undefined,{signal})
    }
  }
  // Every attempt has its own directory; only verified outputs can be landed.
  try {
    const split = info.width&&info.height?await separateAV(source, directory, signal, true):{video:'',audio:source,durationSeconds:info.duration,audioDurationSeconds:info.audioDuration||info.duration,width:0,height:0}
    await runAudioWorker(split.audio, directory, signal)
    const stems = JSON.parse(await readFile(resolve(directory, 'stems.json'), 'utf8')) as Record<string, string>
    for (const name of ['vocals', 'background']) {
      if (stems[name] !== resolve(directory, name + '.wav')) throw Error('音源分离输出路径不正确')
      const output = await probe(stems[name]!)
      if (!output.hasAudio || output.width || Math.abs(output.duration - split.audioDurationSeconds) > .5) throw Error('音源分离输出不完整')
    }
    const [vocals,background]=await Promise.all(['vocals','background'].map(name=>encodeSeparatedAudio(stems[name]!,resolve(directory,name+'.mp3'),signal)))
    return { ...split, vocals: vocals!, background: background! }
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  } finally { if(locked)await rm(lock,{recursive:true,force:true}) }
}
