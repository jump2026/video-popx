import { createImageJob, waitForJob, downloadArtifact, chargedPoints, discover } from '../src/gateway/client.ts'
import { writeFile } from 'node:fs/promises'

const d = await discover()
console.log('图片模型:', d.imageModels.map(m => m.id).join(', '), '| 默认:', d.imageModelDefault)

const job = await createImageJob({
  prompt: '一只橘猫坐在窗台上，雨夜，霓虹反光，电影感',
  model: 'gpt-image-2',
  size: '1024x1024',
})
console.log('\n=== 创建响应 ===\n' + JSON.stringify(job.raw, null, 1).slice(0, 1500))

const done = await waitForJob('images', job.id, { onProgress: (j) => console.log('  ->', j.status) })
console.log('\n=== 终态 ===\n' + JSON.stringify(done.raw, null, 1).slice(0, 2000))
console.log('\n实际扣点:', chargedPoints(done))

if (done.status === 'completed') {
  const bytes = await downloadArtifact('images', job.id)
  await writeFile('/tmp/probe.png', bytes)
  console.log('下载:', bytes.length, 'bytes -> /tmp/probe.png')
}
