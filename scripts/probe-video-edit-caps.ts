/**
 * 只读：拉一次模型清单，把会「视频编辑」的那几条（Seedance 2.5 各渠道）报的
 * aspectRatios / durations / capabilities.autoDuration 打出来。
 *
 * 为什么：片段重拍要送 `ratio:adaptive` + `duration:-1`，而 `params.ts` 只在
 * 模型自报 `capabilities.autoDuration` 时才翻成 -1、只在 aspectRatios 里有 adaptive 时才送 adaptive ——
 * 目录里少报一栏，我们就会悄悄降级成 16:9 + 5 秒，上游再判成编辑任务后回
 * 「ratio must be adaptive / duration must be -1」。
 *
 *   env -u POPX_API_KEY node --env-file-if-exists=.env scripts/probe-video-edit-caps.ts
 */
import { discover } from '../src/gateway/client.ts'
import { supportsVideoEdit } from '../src/gateway/seedance.ts'

const d = await discover(true)
for (const m of d.videoModels) {
  if (!/seedance/i.test(m.id)) continue
  console.log(`${supportsVideoEdit(m.id) ? '✓edit' : '     '} ${m.id.padEnd(40)} ratios=${JSON.stringify(m.aspectRatios)} durations=${JSON.stringify(m.durations)} autoDuration=${String(m.capabilities?.autoDuration)} defaults.duration=${String(m.defaults?.durationSeconds)} modes=${JSON.stringify(m.modes)}`)
}
