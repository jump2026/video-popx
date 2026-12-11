/**
 * 直连 Seedance 的探针（src/gateway/direct-seedance.ts，GW / 国际两家）。走的就是产品里那几个函数，不另写一套请求。
 *
 *   node --env-file-if-exists=.env scripts/probe-direct-seedance.ts asset <gw|intl> <图片>
 *       不花钱：只走素材库（传开放存储 → 按名字认 / CreateAsset → 等 Active），印素材 ID
 *   node --env-file-if-exists=.env scripts/probe-direct-seedance.ts video <模型 id> <图> [清晰度=480p] [秒数=4] [提示词]
 *       **花钱**（扣的是 OpenGW / BytePlus 账户，不扣站内点数）：图入库 → 建任务 → 轮询到终态，印我们会记的扣点。
 *       模型 id 是 gw-… / intl-… 那几条；<图> 默认当首帧，写成 ref=a.png,b.png 就当参考图（references 那一档）
 *
 * 素材缓存写的是 DATA_DIR 下那份（opengw-assets.json / intl-assets.json）；不想动线上那份就带 DATA_DIR=快照目录。
 * 会往开放存储的 gw-inputs/ 下传文件（生产桶，和线上同一个前缀），探完不用删：同一张图按哈希只占一份。
 */
import { config } from '../src/config.ts'
import { createDirectVideoJob, getDirectJob, probeImageAsset } from '../src/gateway/direct-seedance.ts'

const [cmd, ...args] = process.argv.slice(2)
throw new Error('直连素材桥不可用：源站存储不提供公网签名外链，本探针不再发起请求')
const redact = (s: string) => s.replace(/https?:\/\/[^\s"]+/g, (u) => u.split('?')[0] + (u.includes('?') ? '?…' : ''))

if (cmd === 'asset') {
  const t0 = Date.now()
  console.log('素材：', await probeImageAsset(args[0] as 'gw' | 'intl', args[1]!), `${((Date.now() - t0) / 1000).toFixed(1)} 秒`)
} else if (cmd === 'video') {
  const [model, first, resolution = '480p', secs = '4', prompt = '人物看向镜头，轻轻点头微笑，镜头缓慢推近'] = args
  const t0 = Date.now()
  const refs = first!.startsWith('ref=') ? first!.slice(4).split(',') : null
  const job = await createDirectVideoJob({
    model: model!, prompt, resolution, durationSeconds: Number(secs), generateAudio: false,
    ...(refs ? { mode: 'references', referenceImages: refs } : { mode: 'first_frame', firstFrame: first }),
  } as never)
  console.log('已下单', job.id, `${((Date.now() - t0) / 1000).toFixed(1)} 秒（含素材入库）`)
  for (;;) {
    await new Promise((r) => setTimeout(r, 5000))
    const j = await getDirectJob(job.id)
    if (j.status !== 'completed' && j.status !== 'failed') { process.stdout.write('.'); continue }
    console.log('\n终态', j.status, `共 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`)
    console.log('扣点（我们会记的）', j.pricing?.chargedPoints, '时长', j.media?.durationSeconds, '错误', j.error ? JSON.stringify(j.error) : '无')
    console.log('回包', redact(JSON.stringify(j.raw)))
    break
  }
} else {
  console.log('用法见文件头')
}
