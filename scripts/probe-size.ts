/** 探测各渠道是否真的兑现 aspectRatio / imageSize。参数被静默忽略会毁掉整片的画质与构图。 */
import { writeFile } from 'node:fs/promises'
import { createImageJob, downloadArtifact, waitForJob, chargedPoints } from '../src/gateway/client.ts'

function dims(b: Uint8Array): string {
  if (b[0] === 0x89) {
    const dv = new DataView(b.buffer, b.byteOffset)
    return `png ${dv.getUint32(16)}x${dv.getUint32(20)}`
  }
  let i = 2
  while (i < b.length) {
    if (b[i] !== 0xff) { i++; continue }
    const m = b[i + 1]!
    if (m >= 0xc0 && m <= 0xc3) {
      const dv = new DataView(b.buffer, b.byteOffset)
      return `jpeg ${dv.getUint16(i + 7)}x${dv.getUint16(i + 5)}`
    }
    i += 2 + new DataView(b.buffer, b.byteOffset).getUint16(i + 2)
  }
  return '未知'
}

const PROMPT = '一只橘猫坐在窗台上，窗外下雨'

const cases = [
  { label: 'gemini_y 16:9 4K', model: 'gemini-3-pro-image', channel: 'gemini_y', aspectRatio: '16:9', imageSize: '4K' },
  { label: 'gpt-image-2 2048x1152', model: 'gpt-image-2', size: '2048x1152', outputFormat: 'png' as const },
]

for (const c of cases) {
  const { label, ...input } = c
  const job = await createImageJob({ prompt: PROMPT, ...input })
  const done = await waitForJob('images', job.id)
  if (done.status !== 'completed') {
    console.log(`${label.padEnd(24)} 失败: ${JSON.stringify(done.error)}`)
    continue
  }
  const bytes = await downloadArtifact('images', job.id)
  await writeFile(`/tmp/probe-${label.replace(/[^\w]/g, '_')}.png`, bytes)
  console.log(`${label.padEnd(24)} → ${dims(bytes).padEnd(20)} ${chargedPoints(done)} 点`)
}
