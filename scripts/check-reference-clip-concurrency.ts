import assert from 'node:assert/strict'
import {mkdtempSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
const dir=mkdtempSync('/tmp/refclip-concurrency-');process.env.DATA_DIR=dir
const {fitRefClip,refMediaFor,probe}=await import('../src/pipeline/assemble.ts')
const file=join(dir,'reference.mp4')
const create=(color:string)=>execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','color='+color+':s=400x712:r=24:d=3','-c:v','libx264','-threads','1',file])
create('red')
const limits=refMediaFor('ark-doubao-seedance-2-0-mini-260615')
assert.equal(limits.minVideoPixels,407696);assert.equal(refMediaFor('unrelated-model').minVideoPixels,undefined)
const results=await Promise.all(Array.from({length:4},()=>fitRefClip(file,2,2,limits.minVideoPixels)))
assert.equal(new Set(results.map(r=>r.path)).size,1)
for(const result of results){assert.ok(!result.refused);assert.match(result.note!,/等比放大/)}
const info=await probe(results[0]!.path);assert.ok(info.width*info.height>=407696);assert.ok(Math.abs(info.duration-2)<.1)
assert.ok(Math.abs(info.width/info.height-400/712)<.005)
assert.equal(readdirSync(join(dir,'cache')).filter(f=>f.includes('.tmp.')).length,0)
create('blue')
const changed=await fitRefClip(file,2,2,limits.minVideoPixels);assert.notEqual(changed.path,results[0]!.path,'changed source reused stale cache')
const pixel=execFileSync('ffmpeg',['-v','error','-i',changed.path,'-vf','scale=1:1','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1']);assert.ok(pixel[2]!>pixel[0]!+100)
console.log('PASS concurrent reference preparation, minimum pixels, trim, source replacement and temporary cleanup',dir)
