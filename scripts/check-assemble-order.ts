import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'assemble-order-'));process.env.DATA_DIR=dir
const {films}=await import('../src/db/index.ts');const {assembleFilm,probe}=await import('../src/pipeline/assemble.ts')
const film=films.create({title:'拼接顺序与时基回归'})
const paths:string[]=[]
for(const [i,color] of ['red','blue','green'].entries()){
 const p=join(dir,color+'.mp4');paths.push(p)
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color='+color+':s=160x90:r=24:d=1','-f','lavfi','-i','sine=frequency=440:duration=1','-c:v','libx264','-threads','1','-video_track_timescale',String([12288,90000,24000][i]),'-c:a','aac','-ar',String([32000,48000,44100][i]),'-shortest',p])
}
const r=await assembleFilm(film.id,'draft',{key:'timing',clips:paths.map((file,i)=>({file,label:String(i)}))})
assert.ok(Math.abs(r.durationSeconds-3)<.15,JSON.stringify(r))
for(const [t,channel] of [[.5,0],[1.5,2],[2.5,1]]){
 const b=execFileSync('ffmpeg',['-v','error','-ss',String(t),'-i',join(dir,r.path),'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);assert.ok(b[channel!]>b[(channel!+1)%3]+30&&b[channel!]>b[(channel!+2)%3]+30,'wrong picture at '+t+': '+[...b])
}
const before=(await import('node:fs/promises')).readFile
const old=await before(join(dir,r.path))
await assert.rejects(assembleFilm(film.id,'draft',{key:'timing',clips:[{label:'invalid',file:join(dir,'absent.mp4')}]}))
assert.deepEqual(await before(join(dir,r.path)),old,'failed run replaced previous output')
const mixed=join(dir,'mixed.mp4')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=yellow:s=240x120:r=30:d=1','-f','lavfi','-i','sine=frequency=880:duration=2','-c:v','libx264','-threads','1','-c:a','aac',mixed])
const pair=await assembleFilm(film.id,'draft',{key:'mixed',clips:[{label:'red',file:paths[0]!},{label:'yellow',file:mixed}]})
assert.ok(Math.abs(pair.durationSeconds-2)<.15,'audio tail prolonged video: '+JSON.stringify(pair))
const parallel=await Promise.all(['parallel-a','parallel-b'].map(key=>assembleFilm(film.id,'draft',{key,clips:[{label:'red',file:paths[0]!},{label:'yellow',file:mixed}]})))
for(const result of parallel)assert.ok(Math.abs(result.durationSeconds-2)<.15)
console.log('PASS concat timebases/audio rates, red-blue-green order and 3s duration: '+dir)
