/** Real ffmpeg focused check for the objective director reference analyzer. */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const dir = mkdtempSync('/tmp/popxtv-director-reference-')
const run = (args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: 'pipe' })

try {
  const cutsSource = join(dir, 'cuts.mp4')
  run([
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=24:d=2',
    '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=24:d=2',
    '-f', 'lavfi', '-i', 'color=c=white:s=320x180:r=24:d=2',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p',
    '-c:v', 'libx264', '-threads', '1', cutsSource,
  ])

  const longSource = join(dir, 'long.mp4')
  run([
    '-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=24:d=28',
    '-c:v', 'libx264', '-threads', '1', longSource,
  ])

  const { analyzeDirectorReference } = await import('../src/pipeline/director-reference.ts')
  const cutResult = await analyzeDirectorReference({ source: cutsSource, sourceName: 'cuts.mp4' })
  const cutRepeat = await analyzeDirectorReference({ source: cutsSource, sourceName: 'cuts.mp4' })
  assert.deepEqual(cutRepeat.cuts, cutResult.cuts)
  assert.deepEqual(cutRepeat.segments, cutResult.segments)
  assert.deepEqual(cutRepeat.tempo, cutResult.tempo)
  assert.equal(cutResult.version, 1)
  assert.equal(cutResult.source.name, 'cuts.mp4')
  assert.equal(cutResult.source.width, 320)
  assert.equal(cutResult.source.height, 180)
  assert.equal(cutResult.source.codec, 'h264')
  assert.ok(cutResult.source.duration > 5.8 && cutResult.source.duration < 6.2, String(cutResult.source.duration))
  assert.ok(cutResult.cuts.some((at) => Math.abs(at - 2) < 0.2), JSON.stringify(cutResult.cuts))
  assert.ok(cutResult.cuts.some((at) => Math.abs(at - 4) < 0.2), JSON.stringify(cutResult.cuts))
  assert.ok(cutResult.segments.length >= 3, JSON.stringify(cutResult.segments))
  assert.ok(cutResult.segments.some((segment) => segment.startBoundary === 'detected'))
  assert.equal(cutResult.segments.some((segment) => segment.startBoundary === 'sampled' || segment.endBoundary === 'sampled'), false)
  assert.ok(Math.abs(cutResult.segments.reduce((sum, segment) => sum + segment.duration, 0) - cutResult.source.duration) < 0.08)
  assert.equal(cutResult.tempo.sampledBoundaryCount, 0)

  const longResult = await analyzeDirectorReference({ source: longSource, sourceName: 'long.mp4' })
  assert.equal(longResult.cuts.length, 0, JSON.stringify(longResult.cuts))
  assert.equal(longResult.segments.length, 3, JSON.stringify(longResult.segments))
  assert.ok(longResult.segments.every((segment) => segment.duration <= 12), JSON.stringify(longResult.segments))
  assert.ok(longResult.segments[1]!.startBoundary === 'sampled')
  assert.ok(longResult.segments[0]!.endBoundary === 'sampled')
  assert.ok(longResult.segments[2]!.endBoundary === 'source')
  assert.ok(Math.abs(longResult.segments.reduce((sum, segment) => sum + segment.duration, 0) - longResult.source.duration) < 0.08)
  assert.ok(longResult.tempo.sampledBoundaryCount >= 2)
  assert.match(longResult.notes.join('\n'), /sampled/)
  assert.match(longResult.notes.join('\n'), /不调用付费模型/)
  console.log(`PASS director reference metadata/cuts/timecodes and long-shot sampled boundaries (${dir})`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
