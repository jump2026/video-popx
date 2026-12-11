/** Real error normalization/classification and media-duration boundary; no paid requests. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import vm from 'node:vm'
import { jobErrorMessage } from '../src/gateway/client.ts'
import { failCard, readFailure } from '../src/domain/failure.ts'
import { mediaInputErrors } from '../src/gateway/limits.ts'
import type { Job } from '../src/gateway/types.ts'
import type { Artifact } from '../src/domain/types.ts'

const reason = 'The request failed because the input video may be related to copyright restrictions.'
const wrapped = 'preupload video_url to asset library failed: cloudwise asset processing failed: '
  + JSON.stringify({ ResponseMetadata: { RequestId: 'audit-request', detail: 'metadata '.repeat(65) },
    Result: { URL: 'https://example.invalid/asset?X-Tos-Signature=private-token&X-Tos-Credential=private-key', Error: reason } })
const normalize = (error: Job['error']) => jobErrorMessage({ error } as Job)
const saved = JSON.parse(JSON.stringify({ error: normalize(wrapped) })).error
assert.ok(saved.includes(reason), 'Asset wrapper must not truncate its rejection reason')
assert.doesNotMatch(saved, /private-token|private-key|https:\/\//)
assert.equal(readFailure(saved).reason, 'video_policy')
assert.match(readFailure(saved).why, /参考视频素材未通过上游版权审核/)
const card = failCard({ id: 'test', error: saved, kind: 'video', model: 'dreamina-seedance-2-5-260628',
  params: {}, status: 'failed', refunded: 1, settled: 1, points: 212, createdAt: 0, updatedAt: 0 } as unknown as Artifact)
assert.equal(card.head, '参考视频未通过审核')
assert.match(card.detail, /copyright restrictions/)
assert.doesNotMatch(card.why, /未提供/)
assert.equal(readFailure(normalize({ code: 'asset_failed', message: 'Asset rejected',
  details: { wrapper: 'x'.repeat(1000), error: reason } })).reason, 'video_policy')
const huge = normalize('x'.repeat(100_000) + reason)
assert.ok(huge.length < 17_000)
assert.ok(huge.includes(reason))
assert.match(normalize('<!DOCTYPE html><title>gateway | 502</title>'), /错误网页/)
assert.match(normalize('data:image/jpeg;base64,' + 'A'.repeat(1000)), /图片直接塞/)
assert.equal(readFailure(normalize('unexplained failure')).cat, 'unknown')
assert.equal(readFailure(normalize('output new_sensitive')).reason, 'output_policy')

const limits = { sources: [], timedMax: 30, timedTotal: 30, audioDurationMax: 30, audioTotal: 30 }
// This function is also shipped verbatim to the browser. Check both copies.
const browserCheck = vm.runInNewContext('(' + mediaInputErrors.toString() + ')') as typeof mediaInputErrors
for (const check of [mediaInputErrors, browserCheck]) {
  assert.equal(check(limits, { files: [{ kind: 'video', duration: 30 }, { kind: 'audio', duration: 30 }] }).length, 0,
    '30 seconds is inclusive, and audio/video totals are separate')
  const errors = check(limits, { files: [{ kind: 'audio', name: 'cut-0.mp3', duration: 30.040816 }] })
  assert.equal(errors.length, 2)
  assert.ok(errors.every(e => e.includes('30.040816') && e.includes('30 秒（含）')))
  assert.ok(check(limits, { files: [{ kind: 'video', duration: 30.0000001 }] })[0].includes('30.0000001'))
}
const dir = mkdtempSync('/tmp/popx-error-duration-')
try {
  const file = join(dir, 'cut-0.mp3')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=30',
    '-c:a', 'libmp3lame', '-b:a', '320k', file])
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of',
    'default=noprint_wrappers=1:nokey=1', file], { encoding: 'utf8' }).trim())
  assert.ok(seconds > 30 && seconds < 30.1, 'MP3 framing can exceed the requested 30-second content')
  const decoded = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1',
    '-ar', '44100', '-f', 'f32le', 'pipe:1'], { maxBuffer: 8 * 1024 * 1024 })
  assert.equal(decoded.length / 4 / 44100, 30, 'Decoded content is exactly 30 seconds despite MP3 padding')
  assert.ok(mediaInputErrors(limits, { files: [{ kind: 'audio', duration: seconds }] })[0].includes(String(seconds)))
  console.log(`PASS error preservation/redaction/card copy; inclusive 30s in server/browser; real MP3 duration=${seconds}`)
} finally { rmSync(dir, { recursive: true, force: true }) }
