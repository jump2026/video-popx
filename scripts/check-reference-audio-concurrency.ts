import assert from 'node:assert/strict'
import {mkdtempSync,readdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
const dir=mkdtempSync('/tmp/refaudio-check-');process.env.DATA_DIR=dir
const {fitRefAudio,probe}=await import('../src/pipeline/assemble.ts')
const file=join(dir,'source.m4a')
const create=(hz:number)=>execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i',`sine=frequency=${hz}:duration=3`,'-c:a','aac',file])
const hash=(p:string)=>createHash('sha256').update(execFileSync('ffmpeg',['-v','error','-i',p,'-f','s16le','-ac','1','-ar','16000','pipe:1'])).digest('hex')
create(440)
const results=await Promise.all(Array.from({length:4},()=>fitRefAudio(file)))
assert.equal(new Set(results.map(r=>r.path)).size,1)
assert.ok(Math.abs((await probe(results[0]!.path)).duration-3)<.15)
const before=hash(results[0]!.path)
create(880)
const changed=await fitRefAudio(file)
assert.notEqual(changed.path,results[0]!.path)
assert.notEqual(hash(changed.path),before,'same path replacement must not reuse old audio')
assert.equal(readdirSync(join(dir,'cache')).filter(f=>f.includes('.tmp.')).length,0)
console.log('PASS: 4 concurrent conversions, replacement changes delivered PCM, atomic temporary cleanup')
