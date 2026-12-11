import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm,copyFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {join} from 'node:path'
import {createAnalysisReuse} from '../src/pipeline/analysis-reuse.ts'
import {validateTranscript} from '../src/pipeline/transcript-validation.ts'
import {analyzeCutAudio} from '../src/pipeline/smart-cut-analysis.ts'
const dir=await mkdtemp('/tmp/popxtv-analysis-reuse-')
try {
  assert.equal(validateTranscript({},22).transcriptValidation.status,'needs_review')
  assert.equal(validateTranscript({},22,false).transcriptValidation.status,'not_requested')
  const invalid=validateTranscript({text:'错误歌词',chunks:[{text:'valid',timestamp:[1,2]},{text:'late',timestamp:[22,30]},{text:'missing',timestamp:[0,null]}]},22)
  assert.equal(invalid.transcriptValidation.status,'needs_review')
  assert.equal(invalid.transcriptValidation.excludedChunks,2)
  assert.deepEqual(invalid.chunks,[{text:'valid',timestamp:[1,2]}])
  assert.equal(invalid.text,'valid')
  // 末句止点比素材长一点点（识别模型取整，10-15 实测 5.9 秒的旁白回 [0,6]）按结尾算；超得多的照旧排除
  const rounded=validateTranscript({text:'整句',chunks:[{text:'整句',timestamp:[0,6]}]},5.9)
  assert.deepEqual([rounded.transcriptValidation.status,rounded.chunks[0]?.timestamp],['valid_timestamps',[0,5.9]])
  assert.equal(validateTranscript({text:'超了',chunks:[{text:'超了',timestamp:[0,6.5]}]},5.9).transcriptValidation.excludedChunks,1)
  const chorus=validateTranscript({text:'chorus',chunks:Array.from({length:8},(_,i)=>({text:'same lyric',timestamp:[i,i+1]}))},10)
  assert.equal(chorus.transcriptValidation.status,'needs_review');assert.equal(chorus.chunks.length,8)
  const reuse=createAnalysisReuse<{v:number}>(v=>v.v>0,2,30)
  let runs=0,underlyingAborts=0
  const run=async(signal:AbortSignal)=>{runs++;signal.addEventListener('abort',()=>underlyingAborts++);await delay(20,undefined,{signal});return {v:1}}
  const a=new AbortController(),b=new AbortController()
  const first=reuse('same',run,a.signal),second=reuse('same',run,b.signal)
  const rejection=assert.rejects(first);await delay(2);a.abort();await rejection
  assert.deepEqual(await second,{v:1});assert.equal(runs,1);assert.equal(underlyingAborts,0)
  const hit=await reuse('same',run);hit.v=99;assert.deepEqual(await reuse('same',run),{v:1});assert.equal(runs,1)
  await reuse('different-owner',run);assert.equal(runs,2)
  await delay(35);await reuse('same',run);assert.equal(runs,3)
  const stop=new AbortController(),aborted=reuse('stop',run,stop.signal),rejected=assert.rejects(aborted)
  await delay(2);stop.abort();await rejected;await delay(2);assert.equal(underlyingAborts,1)
  await reuse('stop',run);assert.equal(runs,5)
  let invalidRuns=0;const unreliable=()=>{invalidRuns++;return Promise.resolve({v:0})}
  await reuse('bad',unreliable);await reuse('bad',unreliable);assert.equal(invalidRuns,2)
  await assert.rejects(reuse('error',async()=>{throw Error('upstream')}));await reuse('error',run)
  const path=join(dir,'test.wav'),other=join(dir,'same.wav')
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=1',path])
  await copyFile(path,other)
  const one=await analyzeCutAudio(path,{scope:'film-a'}),two=await analyzeCutAudio(other,{scope:'film-a'})
  assert.deepEqual(one,two);assert.ok(one.duration>.9&&one.duration<1.1)
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=880:duration=2',path])
  const changed=await analyzeCutAudio(path,{scope:'film-a'});assert.ok(changed.duration>1.9)
  const cancelled=new AbortController();cancelled.abort();await assert.rejects(analyzeCutAudio(path,{scope:'film-a',signal:cancelled.signal}))
  console.log('PASS: timestamp exclusion, repetition retained, one shared job, isolated stop, bounded cache/expiry, errors not cached, real ffmpeg/source replacement')
} finally {await rm(dir,{recursive:true,force:true})}
