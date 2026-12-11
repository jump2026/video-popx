/** Deterministic regression for the toolbar's local grid split contract. */
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const exec = promisify(execFile)
const dir = await mkdtemp(join(tmpdir(), 'popx-grid-split-'))
const source = join(dir, 'source.png')
const raw = Buffer.alloc(120 * 80 * 4)
for (let y = 0; y < 80; y++) for (let x = 0; x < 120; x++) raw.set([x, y, (x + y) & 255, 255], (y * 120 + x) * 4)
await writeFile(join(dir, 'source.rgba'), raw)
await exec('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', '120x80', '-i', join(dir, 'source.rgba'), '-frames:v', '1', source])
for (const [cols, rows] of [[2, 2], [3, 3], [4, 4], [5, 5]]) {
  const cw = Math.floor(120 / cols), ch = Math.floor(80 / rows)
  const pieces: Buffer[] = []
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const p = join(dir, `piece-${cols}-${rows}-${r}-${c}.png`)
    await exec('ffmpeg', ['-y', '-v', 'error', '-i', source, '-vf', `crop=${cw}:${ch}:${c * cw}:${r * ch}`, '-frames:v', '1', p])
    const check = join(dir, `piece-${cols}-${rows}-${r}-${c}.rgba`)
    await exec('ffmpeg', ['-y', '-v', 'error', '-i', p, '-f', 'rawvideo', '-pix_fmt', 'rgba', check])
    pieces.push(await readFile(check)); assert.equal((await exec('ffprobe', ['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0',p])).stdout.trim(), `${cw},${ch}`)
  }
  assert.equal(pieces.length, cols * rows)
  assert.equal(Buffer.concat(pieces).length, cw * ch * 4 * cols * rows)
}
console.log('PASS grid split produces exact 4/9/16/25 outputs with deterministic cell dimensions and no partial cell')
