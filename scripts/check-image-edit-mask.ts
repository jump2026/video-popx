import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { compositeEditMask } from '../src/pipeline/image-edit-mask.ts'

const exec = promisify(execFile)
const dir = await mkdtemp(join(tmpdir(), 'popx-edit-mask-'))
async function png(name: string, w: number, h: number, pixel: (x: number, y: number) => number[]) {
  const data = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(pixel(x, y), (y * w + x) * 4)
  const raw = join(dir, name + '.rgba'), path = join(dir, name + '.png')
  await writeFile(raw, data)
  await exec('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${w}x${h}`, '-i', raw, '-frames:v', '1', path])
  return { path, data }
}
const w = 80, h = 48
const source = await png('source', w, h, (x, y) => [x * 3 % 256, y * 5 % 256, (x + y) * 2 % 256, (x + y) % 256])
const generated = await png('generated', w / 2, h / 2, () => [23, 78, 190, 255])
const mask = await png('mask', w, h, (x, y) => {
  const v = x >= 20 && x < 60 && y >= 12 && y < 36 ? 255 : 0
  return [v, v, v, 255]
})
const result = await compositeEditMask(source.path, generated.path, mask.path)
const decoded = join(dir, 'result.rgba')
await exec('ffmpeg', ['-y', '-v', 'error', '-i', result, '-f', 'rawvideo', '-pix_fmt', 'rgba', decoded])
const pixels = await readFile(decoded)
assert.equal(pixels.length, source.data.length, 'must retain original dimensions')
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const i = (y * w + x) * 4
  const inside = x >= 20 && x < 60 && y >= 12 && y < 36
  assert.deepEqual([...pixels.subarray(i, i + 4)], inside
    ? [23, 78, 190, source.data[i + 3]] : [...source.data.subarray(i, i + 4)], `pixel ${x},${y}`)
}
const firstBytes = await readFile(result)
assert.equal(await compositeEditMask(source.path, generated.path, mask.path), result)
assert.deepEqual(await readFile(result), firstBytes, 'delivery retry must not blend a second time')
await assert.rejects(compositeEditMask(source.path, generated.path, generated.path), /蒙版尺寸与原图不一致/)
console.log('PASS source dimensions and protected RGBA pixels exact; edit pixels replaced; atomic retry stable; mismatched mask rejected')
