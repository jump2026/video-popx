import assert from 'node:assert/strict'
// @ts-ignore shared browser module, tested here without browser globals
import {muxDirectorMp4,directorExportSize} from '../src/web/director-video.js'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-director-video-')),source=join(dir,'source.mp4'),result=join(dir,'result.mp4')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=128x72:rate=30','-frames:v','6','-c:v','libx264','-profile:v','baseline','-bf','0',source])
const b=readFileSync(source),packets=JSON.parse(execFileSync('ffprobe',['-v','error','-show_packets','-show_data','-select_streams','v:0','-of','json',source],{encoding:'utf8'})).packets
const avcAt=b.indexOf(Buffer.from('avcC'));assert.ok(avcAt>4);const avcSize=b.readUInt32BE(avcAt-4)-8,description=b.subarray(avcAt+4,avcAt+4+avcSize)
const samples=packets.map((p:any)=>({data:b.subarray(Number(p.pos),Number(p.pos)+Number(p.size)),key:p.flags.includes('K')}))
const blob=muxDirectorMp4(samples,description,128,72);writeFileSync(result,Buffer.from(await blob.arrayBuffer()))
const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_streams','-of','json',result],{encoding:'utf8'})).streams[0]
assert.equal(probe.width,128);assert.equal(probe.height,72);assert.equal(probe.nb_read_frames,'6');assert.equal(probe.r_frame_rate,'30/1');assert.ok(Math.abs(Number(probe.duration)-.2)<.00001)
execFileSync('ffmpeg',['-v','error','-i',result,'-f','null','-'])
assert.throws(()=>muxDirectorMp4([],description,128,72));assert.throws(()=>muxDirectorMp4([{...samples[0],key:false}],description,128,72))
console.log('PASS: real AVC samples muxed, all 6 frames decoded at 30 fps and 0.2s; missing keyframe/config rejected. '+dir)

for(const [ratio,width,height] of [[16/9,1280,720],[9/16,720,1280],[1,1080,1080],[4/3,1440,1080],[3/4,720,960],[21/9,1680,720]])assert.deepEqual(directorExportSize(ratio),{width,height});
assert.throws(()=>directorExportSize(NaN),/画幅/);
console.log('PASS: manual export profiles match reference portrait, square, landscape and fallback rules');
