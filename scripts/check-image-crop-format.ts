/** Real ffmpeg output: format signatures, alpha, dimensions and no-op preservation. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const dir = mkdtempSync('/tmp/popxtv-crop-format-')
process.env.DATA_DIR = dir
const { normalizeAspect, probe } = await import('../src/pipeline/assemble.ts')
try {
  for (const [ext, codec, signature] of [
    ['png', ['-c:v', 'png'], '89504e470d0a1a0a'],
    ['webp', ['-c:v', 'libwebp', '-lossless', '1'], '52494646'],
    ['jpg', ['-c:v', 'mjpeg', '-q:v', '2'], 'ffd8'],
  ] as const) {
    const file = join(dir, 'alpha.' + ext)
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      'color=red@0.25:s=120x80,format=rgba', '-frames:v', '1', ...codec, file])
    const result = await normalizeAspect(file, 1)
    assert.equal(result.to, '80x80')
    assert.equal(result.changed, true)
    const bytes = readFileSync(file)
    assert.ok(bytes.toString('hex').startsWith(signature), ext + ' format changed')
    if (ext === 'webp') assert.equal(bytes.toString('ascii', 8, 12), 'WEBP')
    const size = await probe(file)
    assert.equal(size.width, 80)
    assert.equal(size.height, 80)
    if (ext !== 'jpg') {
      const alpha = execFileSync('ffmpeg', ['-v', 'error', '-i', file,
        '-vf', 'alphaextract', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'])
      assert.ok(alpha.every(v => v >= 62 && v <= 65), ext + ' transparency lost')
    }
    assert.equal((await normalizeAspect(file, 1)).changed, false)
    assert.deepEqual(readFileSync(file), bytes, 'No-op must not re-encode')
    assert.ok(!readdirSync(dir).some(f => f.includes('.crop-')), 'Temporary file leaked')
  }
  console.log('✓ PNG/WebP/JPEG裁切编码、透明度、尺寸及无需裁切时原字节保留通过')
} finally { rmSync(dir, { recursive: true, force: true }) }
