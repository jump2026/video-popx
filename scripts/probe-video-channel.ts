/**
 * 上游新接了一条视频渠道 / 模型，真跑一条最便宜的看两件事（2026-10-09，OpenGW 那两条 Seedance 时写的）：
 *   1. 我们照常拼的请求这条线收不收、出不出片；
 *   2. 实扣（任务回包的 chargedPoints）和我们报的价（params.ts videoPoints）对不对得上。
 * **真花钱**：默认 4 秒、480p、纯文生视频，每条先把估价打出来。
 *
 *   node --env-file-if-exists=.env scripts/probe-video-channel.ts <模型 id> [<模型 id>…] [--seconds 4] [--res 480p]
 */
import { randomUUID } from 'node:crypto'
import { chargedPoints, createVideoJob, discover, jobErrorMessage, waitForJob } from '../src/gateway/client.ts'
import { videoPoints } from '../src/gateway/params.ts'
import { officialSeedance } from '../src/gateway/seedance.ts'

const argv = process.argv.slice(2)
const flag = (k: string, d: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1]! : d }
const seconds = Number(flag('--seconds', '4'))
const res = flag('--res', '480p')
const ids = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'))
if (!ids.length) { console.error('给至少一个模型 id'); process.exit(2) }

const d = await discover(true)
for (const id of ids) {
  const m = d.videoModels.find((x) => x.id === id)
  if (!m) { console.log(`✗ ${id}：清单里没有`); continue }
  const quote = videoPoints(m, seconds, res, false)
  const o = officialSeedance(id)
  const ch = (m as { channelLabel?: string }).channelLabel
  console.log(`\n== ${id}（${m.label}${ch ? ' · ' + ch : ''}）`)
  console.log(`   我们认成：${o ? o.family : '不是 Seedance 官方规格'}；参考 图${m.maxReferenceImages ?? '?'} / 视频${m.maxReferenceVideos ?? '?'} / 音频${m.maxReferenceAudios ?? '?'}；时长 ${m.durations[0]}–${m.durations.at(-1)} 秒`)
  console.log(`   估价：${seconds} 秒 ${res} 纯文生视频 = ${quote} 点`)
  const t0 = Date.now()
  const job = await createVideoJob({
    clientToken: randomUUID(), model: id, mode: 'text', durationSeconds: seconds, resolution: res, aspectRatio: '16:9',
    prompt: '清晨的海边小镇，一只橘猫沿着石板路慢慢走过，镜头缓缓跟随，柔和的晨光。',
  })
  console.log(`   已下单 ${job.id}`)
  const done = await waitForJob('videos', job.id)
  const got = chargedPoints(done)
  console.log(`   ${done.status}，${Math.round((Date.now() - t0) / 1000)} 秒；实扣 ${got ?? '（回包没给）'} 点${got != null && quote != null ? (Math.abs(got - quote) < 0.01 ? ' == 估价' : ` ≠ 估价 ${quote}`) : ''}`)
  if (done.status !== 'completed') console.log(`   失败原因：${jobErrorMessage(done)}`)
}
