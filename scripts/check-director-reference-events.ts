/** Deterministic local Stage 7 camera/performance proxy check. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const dir = mkdtempSync('/tmp/popxtv-director-reference-events-')
const staticSource = join(dir, 'static.mp4')
const source = join(dir, 'moving.mp4')
try {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=320x180:rate=24:duration=2', '-c:v', 'libx264', '-threads', '1', staticSource], { stdio: 'pipe' })
  // A moving crop gives the global-motion pass a reproducible camera proxy;
  // testsrc2 alone mostly cancels during alignment and is a weak fixture.
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', "testsrc2=s=640x180:r=24:d=2,crop=320:180:x='20+80*t':y=0", '-c:v', 'libx264', '-threads', '1', source], { stdio: 'pipe' })
  const { DIRECTOR_REFERENCE_EVENT_LIMITS, extractDirectorReferenceEvents } = await import('../src/pipeline/director-reference-events.ts')
  const input = { source, sourceHash: 'a'.repeat(64), analysisId: 'refana_events_check', segments: [{ id: 'refshot_01', in: 0, out: 2 }] }
  const still = await extractDirectorReferenceEvents({ ...input, source: staticSource, analysisId: 'refana_events_static' })
  assert.ok(still.shots[0]!.cameraEvents.every(event => event.type === 'hold'))
  assert.ok(still.shots[0]!.beats.every(event => event.type === 'hold'))
  assert.equal(still.shots[0]!.metrics?.motionFrames, 0)
  const first = await extractDirectorReferenceEvents(input)
  const second = await extractDirectorReferenceEvents(input)
  assert.deepEqual(second, first)
  assert.equal(first.algorithm, 'ffmpeg-motion-v1')
  assert.equal(first.shots.length, 1)
  assert.ok(first.shots[0]!.cameraEvents.length)
  assert.ok(first.shots[0]!.beats.length)
  const shot = first.shots[0]!
  // A changing test pattern must result in at least one non-hold proxy. The
  // detector cannot promise which channel (camera or performance) wins, so
  // keep this assertion semantic instead of pinning a fragile event type.
  assert.ok(shot.metrics && shot.metrics.motionFrames > 0, JSON.stringify(shot.metrics))
  assert.ok(shot.cameraEvents.some(event => event.type !== 'hold') || shot.beats.some(event => event.type !== 'hold'), JSON.stringify(shot))
  assert.ok(shot.cameraEvents.every(event => event.start >= 0 && event.end <= 2 && event.end > event.start && event.confidence >= 0 && event.confidence <= 1))
  assert.ok(shot.beats.every(event => event.start >= 0 && event.end <= 2 && event.end > event.start && event.confidence >= 0 && event.confidence <= 1))

  // The public extractor has a bounded segment budget. Keep this check before
  // any ffmpeg work so an invalid request is rejected deterministically.
  const overBudget = Array.from({ length: 201 }, (_, index) => ({ id: `refshot_${String(index + 1).padStart(3, '0')}`, in: 0, out: 1 }))
  await assert.rejects(
    () => extractDirectorReferenceEvents({ ...input, segments: overBudget }),
    /片段列表无效/,
  )
  const overSeconds = Array.from({ length: Math.ceil(DIRECTOR_REFERENCE_EVENT_LIMITS.maxTotalSeconds / 150) + 1 }, (_, index) => ({ id: `refshot_long_${index}`, in: 0, out: 150 }))
  await assert.rejects(
    () => extractDirectorReferenceEvents({ ...input, segments: overSeconds }),
    /所选片段总时长过大/,
  )
  const overFrames = Array.from({ length: 4 }, (_, index) => ({ id: `refshot_frames_${index}`, in: 0, out: 100 }))
  await assert.rejects(
    () => extractDirectorReferenceEvents({ ...input, sampleRate: 12, segments: overFrames }),
    /采样帧数过多/,
  )
  console.log(`PASS Stage 7 deterministic camera/performance extraction (${first.shots[0]!.cameraEvents.length} camera, ${first.shots[0]!.beats.length} beat events)`)
} finally { rmSync(dir, { recursive: true, force: true }) }
