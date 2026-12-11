/**
 * 直连 Seedance 参考视频入库前的规格处理（2026-10-19，见 direct-seedance.ts 的 VIDEO_ASSET_SPEC / videoAssetPlan）：
 * 合规格的原样入；像素 / 帧率 / 大小 / 封装不对的转一份合格的；时长、宽高比救不回来的退回外链。
 * 再拿 ffmpeg 现做一段 1080p 30fps 的视频真转一次，量转出来的文件落在规格里。
 * 不联网、不碰库、不花钱。
 *
 *   node --env-file-if-exists=.env scripts/check-direct-video-asset.ts
 */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-video-asset-`)
const { videoAssetPlan, videoForAsset, VIDEO_ASSET_SPEC: S, evictCountFor, audioForAsset } = await import('../src/gateway/direct-seedance.ts')

const base = { w: 854, h: 480, fps: 24, sec: 5, bytes: 600_000, ext: '.mp4' }
const inSpec = (w: number, h: number) => w * h >= S.minPixels && w * h <= S.maxPixels && w % 2 === 0 && h % 2 === 0

// 一、各档怎么处理
assert.equal(videoAssetPlan(base).kind, 'ok', '480p 24fps 5 秒 mp4：原样入（10-19 那段续拍片段就是这个规格）')
assert.equal(videoAssetPlan({ ...base, ext: '.mov' }).kind, 'ok', 'mov 也收')
assert.equal(videoAssetPlan({ ...base, sec: 29 }).kind, 'ok', '29 秒照官方 2–30 秒收（10-19 起，原来 15 秒上限会退外链）')
for (const [w, h, what] of [[1920, 1080, '1080p 缩'], [1280, 720, '720p 原样'], [640, 360, '360p 放大'], [1080, 1920, '竖 1080p 缩'], [720, 1280, '竖 720p 原样']] as const) {
  const plan = videoAssetPlan({ ...base, w, h })
  if (w * h <= S.maxPixels && w * h >= S.minPixels) { assert.equal(plan.kind, 'ok', what); continue }
  assert.equal(plan.kind, 'transcode', what)
  if (plan.kind === 'transcode') {
    assert.ok(inSpec(plan.w, plan.h), `${what}：转成 ${plan.w}x${plan.h}，像素 ${plan.w * plan.h} 要落在 ${S.minPixels}–${S.maxPixels}、宽高偶数`)
    assert.ok(Math.abs(plan.w / plan.h - w / h) < 0.02, `${what}：宽高比不变`)
    assert.equal(plan.fps, null, `${what}：帧率本来合格，不动`)
  }
}
const slow = videoAssetPlan({ ...base, fps: 15 })
assert.ok(slow.kind === 'transcode' && slow.fps === 24, '15fps：补到 24')
const fast = videoAssetPlan({ ...base, fps: 120 })
assert.ok(fast.kind === 'transcode' && fast.fps === 60, '120fps：降到 60')
assert.equal(videoAssetPlan({ ...base, ext: '.webm' }).kind, 'transcode', 'webm：转成 mp4')
assert.equal(videoAssetPlan({ ...base, bytes: 60 * 1024 * 1024 }).kind, 'transcode', '超过 50 MB：重压')
for (const [m, why] of [[{ sec: 1 }, '1 秒太短'], [{ sec: 31 }, '31 秒太长'], [{ w: 1600, h: 400 }, '4:1 太扁'], [{ w: 300, h: 900 }, '1:3 太窄'], [{ w: 0 }, '读不出宽高']] as const) {
  assert.equal(videoAssetPlan({ ...base, ...m }).kind, 'skip', why + '：进不了库，退回外链')
}

// 二、真转一次：1080p 30fps 4 秒带声音 → 合规格的 mp4
const src = join(process.env.DATA_DIR, 'src-1080p.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src])
const out = await videoForAsset(src)
assert.notEqual(out, src, '1080p 要转')
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate:format=duration', '-of', 'json', out]).toString()) as { streams: { codec_type: string; width?: number; height?: number }[]; format: { duration: string } }
const v = probe.streams.find((s) => s.codec_type === 'video')!
assert.ok(inSpec(v.width!, v.height!), `转出来 ${v.width}x${v.height}`)
assert.ok(probe.streams.some((s) => s.codec_type === 'audio'), '声音留着')
assert.ok(Math.abs(Number(probe.format.duration) - 4) < 0.2, '时长不变')
assert.ok(statSync(out).size <= S.maxBytes)
const ok480 = join(process.env.DATA_DIR, 'ok-480p.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=854x480:rate=24:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', ok480])
assert.equal(await videoForAsset(ok480), ok480, '合规格的原样返回，不转')
const short = join(process.env.DATA_DIR, 'short.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=854x480:rate=24:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', short])
await assert.rejects(videoForAsset(short), /时长/, '1 秒的抛 video_spec，调用方退回外链')

// 素材库空位（10-19 深夜：先腾空间再走正常流程；要腾就一次腾到 40 个空位）
assert.equal(evictCountFor(17, 5), 0, '装得下：不删')
assert.equal(evictCountFor(98, 2), 0, '刚好装得下：不删')
assert.equal(evictCountFor(99, 2), 39, '差 1 个：腾到 40 个空位（删 39）')
assert.equal(evictCountFor(100, 45), 45, '这一单要 45 个：腾 45 个')

// 参考音频入库规格：wav / mp3、2–30 秒、15 MB
const tone = (name: string, sec: number, args: string[]) => {
  const f = join(process.env.DATA_DIR!, name)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${sec}`, ...args, f])
  return f
}
const okMp3 = tone('ok.mp3', 5, ['-c:a', 'libmp3lame'])
assert.equal(await audioForAsset(okMp3), okMp3, 'mp3 5 秒：原样')
const okWav = tone('ok.wav', 5, [])
assert.equal(await audioForAsset(okWav), okWav, 'wav 5 秒：原样')
const m4a = tone('in.m4a', 5, ['-c:a', 'aac'])
const conv = await audioForAsset(m4a)
assert.ok(conv !== m4a && conv.endsWith('.mp3'), 'm4a：转一份 mp3')
await assert.rejects(audioForAsset(tone('short.mp3', 1, ['-c:a', 'libmp3lame'])), /时长 1\.0 秒/, '1 秒：进不了')
await assert.rejects(audioForAsset(tone('long.mp3', 31, ['-c:a', 'libmp3lame'])), /时长 31\.0 秒/, '31 秒：进不了')

console.log(`✓ 参考视频入库规格：合格原样入、1080p 转成 ${v.width}x${v.height}、360p 放大、帧率补齐、太短太长太扁进不了库（下单前停下）`)
