import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {parseAudioCuts,speedFromSlider,sliderFromSpeed,stretchAudio} from '../src/web/audio-edit-core.js'
const dir=mkdtempSync('/tmp/popx-audio-edit-');process.env.DATA_DIR=dir
const {films,nodes,users,edges}=await import('../src/db/index.ts')
const {editAudioNode,audioFingerprint,replaceAudioNode}=await import('../src/domain/audio-edit.ts')
const {probe}=await import('../src/pipeline/assemble.ts')
assert.deepEqual(parseAudioCuts('删除1-2秒',4),[[[0,1],[2,4]]])
assert.deepEqual(parseAudioCuts('在第1秒和第3秒处切开',4),[[[0,1]],[[1,3]],[[3,4]]])
assert.deepEqual(parseAudioCuts('分别截取0-1秒和2-3秒',4),[[[0,1]],[[2,3]]])
assert.throws(()=>parseAudioCuts('截取0-9秒',4),/时长/)
for(const speed of [.1,.3,.5,1,1.5,2,3,4])assert.ok(Math.abs(speedFromSlider(sliderFromSpeed(speed))-speed)<.001)
assert.equal(stretchAudio([new Float32Array(48000)],2)[0]!.length,24000)
users.upsert({sub:'audio-test',username:'audio-test',name:'audio-test',picture:''},'audio-test')
const film=films.create({title:'音频编辑',ownerSub:'audio-test'})
const source=join(dir,'source.wav');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','4',source])
const node=nodes.create(film.id,{type:'audio',name:'原音频',params:{path:'source.wav'}})
const id=randomUUID(),spec={op:'trim' as const,groups:[[[.5,1.5]]] as [number,number][][]}
const first=await editAudioNode(node.id,'audio-test',spec,id)
assert.ok(Math.abs((await probe(join(dir,first.nodes[0]!.path))).duration-1)<.01)
await editAudioNode(node.id,'audio-test',spec,id);assert.equal(nodes.list(film.id).length,2)
await assert.rejects(()=>editAudioNode(node.id,'audio-test',{op:'speed',speed:2},id),/身份/)
const speed=await editAudioNode(node.id,'audio-test',{op:'speed',speed:2},randomUUID())
assert.ok(Math.abs((await probe(join(dir,speed.nodes[0]!.path))).duration-2)<.01)
const body=readFileSync(join(dir,first.nodes[0]!.path)),hash=await audioFingerprint(source)
async function* chunks(bytes:Buffer){for(let i=0;i<bytes.length;i+=777)yield bytes.subarray(i,i+777)}
const local=await editAudioNode(node.id,'audio-test',spec,randomUUID(),{hash,sizes:[body.length],body:chunks(body)})
assert.equal(nodes.get(local.nodes[0]!.id)!.data.processingLocation,'browser')
await assert.rejects(()=>editAudioNode(node.id,'audio-test',spec,randomUUID(),{hash:'0'.repeat(64),sizes:[body.length],body:chunks(body)}),/更换/)
await assert.rejects(()=>editAudioNode(node.id,'audio-test',spec,randomUUID(),{hash,sizes:[body.length+1],body:chunks(body)}),/不完整/)
assert.equal(edges.list(film.id).length,3)
await replaceAudioNode(node.id,'source.wav',chunks(body));assert.ok(Math.abs(Number(nodes.get(node.id)!.data.seconds)-1)<.01)
await assert.rejects(()=>replaceAudioNode(node.id,'source.wav',chunks(body)),/更换/)
assert.equal(readFileSync(source).length>body.length,true,'original file retained')
console.log('PASS audio edit ranges, speeds, true files, streamed browser output, identity conflict, invalid upload, replacement. '+dir)
