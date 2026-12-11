import assert from 'node:assert/strict'
import {mediaLimits,mediaInputErrors} from '../src/gateway/limits.ts'
import {applyOfficialSeedance} from '../src/gateway/seedance.ts'
import type {VideoModel} from '../src/gateway/types.ts'
const raw={id:'dreamina-seedance-2-5-260628',modes:['text','first_frame','first_last_frame','references'],durations:[4,27,30],maxPromptLength:4000} as VideoModel
const model=applyOfficialSeedance([raw])[0]!,l=mediaLimits(model,'video')
assert.equal(model.maxPromptLength,undefined);assert.equal(model.channelPromptMax,4000)
assert.equal(l.promptMax,undefined);assert.equal(mediaLimits(raw,'video').promptMax,undefined)
assert.equal('promptAdvice' in l,false)
assert.equal(l.audioOnly,true);assert.equal(l.frameAspectRatio,'adaptive')
assert.deepEqual(mediaInputErrors(l,{prompt:'字'.repeat(10216),images:30,videos:10,audios:10}),[])
for(const key of ['images','videos','audios'] as const)assert.equal(mediaInputErrors(l,{[key]:l[key]!+1}).length,1)
const image={kind:'image',width:300,height:750,bytes:30*1048576-1,format:'png'}
const video={kind:'video',width:614,height:664,duration:30,fps:24,format:'mp4',codec:'h264',audioCodec:'aac',bytes:200*1048576}
const audio={kind:'audio',duration:30,format:'mp3',bytes:15*1048576}
const valid=(f:any)=>assert.deepEqual(mediaInputErrors(l,{files:[f]}),[])
const invalid=(f:any,re:RegExp)=>assert.match(mediaInputErrors(l,{files:[f]}).join(),re)
valid(image);valid(video);valid(audio)
invalid({...image,bytes:30*1048576},/小于/)
invalid({...image,width:299},/宽度/);invalid({...image,width:6001},/宽度/)
invalid({...image,width:300,height:751},/宽高比/)
invalid({...image,format:'svg'},/格式/)
invalid({...video,bytes:200*1048576+1},/单段视频上限/)
invalid({...video,width:600,height:600},/像素/)
invalid({...video,width:3000,height:3000},/像素/)
invalid({...video,fps:23.976},/帧率/);invalid({...video,fps:61},/帧率/)
invalid({...video,codec:'vp9'},/视频编码/)
invalid({...video,audioCodec:'pcm_s16le'},/音频编码/)
valid({...video,format:'mov',audioCodec:'pcm_s16le'})
invalid({...video,duration:1.9},/至少需要/);invalid({...video,duration:30.1},/单条上限/)
invalid({...audio,format:'m4a'},/格式/);invalid({...audio,duration:30.1},/单条上限/)
invalid({...audio,bytes:15*1048576+1},/单段音频上限/)
assert.match(mediaInputErrors(l,{files:[{...audio,duration:16},{...audio,duration:16}]}).join(),/合计/)
// Local multipart files need not equal the upstream URL-based official request body.
assert.equal(l.requestBytes,undefined);assert.equal(l.officialRequestBytes,64*1048576)
const old=mediaLimits({...raw,id:'ark-doubao-seedance-2-0-260128'},'video')
assert.equal(old.audioOnly,false);assert.equal(old.audioDurationMax,15);assert.equal(old.frameAspectRatio,undefined)
console.log('PASS: official Seedance limits, inclusive/exclusive boundaries, container codecs, pure audio and no invented prompt cap')

const sourceAudio={...audio,format:'m4a',bytes:20*1048576}
assert.deepEqual(mediaInputErrors(l,{prepareAudio:true,files:[sourceAudio]}),[])
assert.match(mediaInputErrors(l,{files:[sourceAudio]}).join(),/格式/)
assert.match(mediaInputErrors(l,{files:[{...sourceAudio,format:'mp3'}]}).join(),/单段音频上限/)
assert.match(mediaInputErrors(l,{prepareAudio:true,files:[{...sourceAudio,duration:31}]}).join(),/单条上限/)
assert.match(mediaInputErrors(l,{prepareAudio:true,files:[{...sourceAudio,duration:16},{...sourceAudio,duration:16}]}).join(),/合计/)
console.log('PASS: source conversion defers format/bytes only; final files and source durations retain official limits')
