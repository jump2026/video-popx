import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'

const exec = promisify(execFile)

async function dimensions(path: string) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'json', path], { timeout: 15_000 })
  const s = JSON.parse(stdout).streams?.[0]
  const width = Number(s?.width), height = Number(s?.height)
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new Error('无法读取局部编辑图片尺寸')
  }
  return { width, height }
}

/** White edits, black protects. Always keep source size and protected RGBA
 * pixels. Publish a separate PNG atomically; the downloaded original remains
 * available for retry and is never accidentally served as the edited result. */
export async function compositeEditMask(source: string, generated: string, mask: string): Promise<string> {
  const { width, height } = await dimensions(source)
  const matte = await dimensions(mask)
  if (matte.width !== width || matte.height !== height) {
    throw new Error('蒙版尺寸与原图不一致，请重新绘制蒙版')
  }
  const destination = generated + '.masked.png'
  const temp = destination + '.' + randomUUID() + '.png'
  try {
    await exec('ffmpeg', ['-y', '-v', 'error', '-filter_complex_threads', '1',
      '-i', source, '-i', generated, '-i', mask,
      '-filter_complex', `[0:v]format=gbrap[base];[1:v]scale=${width}:${height}:flags=lanczos,format=gbrap[edit];[2:v]format=gbrap[matte];[base][edit][matte]maskedmerge=planes=7,format=rgba[out]`,
      '-map', '[out]', '-frames:v', '1', temp], { timeout: 60_000 })
    await rename(temp, destination)
    return destination
  } finally {
    await rm(temp, { force: true })
  }
}
