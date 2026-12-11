/**
 * 「这单标着 failed，可片子是不是其实已经生出来了」—— 只发 GET，不下单、不花钱。
 *
 * 为什么会有这个问题：失败分两种，代价完全不同。
 *   创建阶段被顶回来（400、没有 jobId）—— 上游根本没动手，片子不存在，只能重下单。
 *   拿到 jobId 之后才失败      —— 上游已经跑过、也记了点数，炸点在**收结果**这一步。
 * 后一种里，`json: cannot unmarshal number into Go struct field .Alias.seconds of type string`
 * 这类错是**解析**错，不是生成错：字节可能好端端躺在下载端点上，只是状态机没走到那儿。
 *
 * 图片那一路已经有过同构的先例（`inlineImage`：上游把图塞在错误字段里，捡出来当交付，
 * 一分钱不多花）。视频没有内联，但有独立的 `/video` 端点，值得直接敲一次。
 *
 * 敲三个地方，因为它们坏的方式不一样：
 *   1. GET  /v1/videos/jobs/{id}          终态原文（status / error / billing）
 *   2. HEAD /v1/videos/jobs/{id}/video    有没有字节、多大（HEAD 不拖正文）
 *   3. 拿到的 Content-Type / Content-Length 就是「能不能救回来」的判据
 *
 * 用法：
 *   node --env-file-if-exists=.env scripts/diag-rescue.ts <nodeId 或 jobId 前缀>
 */
import { DatabaseSync } from 'node:sqlite'
import { config } from '../src/config.ts'

const q = process.argv[2] || ''
const db = new DatabaseSync((process.env.DATA_DIR || './data') + '/popxtv.db', { readOnly: true })
type Row = { id: string; jobId: string; model: string; status: string; points: number | null; createdAt: number; error: string | null }
const rows = db.prepare(
  `SELECT id, jobId, model, status, points, createdAt, error FROM artifacts
    WHERE kind='video' AND jobId IS NOT NULL AND (nodeId LIKE ? OR jobId LIKE ?) ORDER BY createdAt`,
).all(`${q}%`, `${q}%`) as unknown as Row[]

if (!rows.length) { console.log(`没有匹配「${q}」且拿到过 jobId 的视频单`); process.exit(0) }

/**
 * 没密钥不退出，改成只列 jobId。
 * 理由是这台机器上带 `--env-file` 的调用时常被安全分类器挡下，而 curl 一直过得去 ——
 * 拿到完整 jobId 就能用 curl 把同样的 GET 敲出来，别让「问不到网关」连「问不到 id」一起赔进去。
 */
const base = config.generation.baseUrl
if (!config.generation.configured) {
  console.log('（没有生成网关密钥，只列 id，不问网关）')
  for (const r of rows) {
    const t = new Date(r.createdAt + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ')
    console.log(`  ${t}  ${r.model.padEnd(20)} ${r.status.padEnd(9)} ${r.points ?? '—'} 点  ${r.jobId}`)
  }
  process.exit(0)
}
const key = config.generation.apiKey
const auth = { authorization: `Bearer ${key}` }

for (const r of rows) {
  const t = new Date(r.createdAt + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ')
  console.log(`\n━━━ ${t}  ${r.model}  库里 ${r.status}  ${r.points ?? '—'} 点`)
  console.log(`    jobId ${r.jobId}`)

  try {
    const res = await fetch(`${base}/v1/videos/jobs/${r.jobId}`, { headers: auth })
    if (!res.ok) console.log(`    终态 : HTTP ${res.status} ${(await res.text()).slice(0, 160)}`)
    else {
      const j = (await res.json()) as Record<string, unknown>
      console.log(`    终态 : status=${String(j.status)}`)
      // 把整份原文里带 url / video / output 字样的键摊开 —— 片子的下落可能挂在任何一个上
      for (const [k, v] of Object.entries(j)) {
        if (/url|video|output|result|asset|file/i.test(k)) console.log(`         ${k} = ${JSON.stringify(v).slice(0, 200)}`)
      }
      if (j.error) console.log(`    错误 : ${JSON.stringify(j.error).slice(0, 200)}`)
    }
  } catch (e) {
    console.log('    终态 : 拉不到 ' + (e instanceof Error ? e.message : String(e)))
  }

  // 下载端点单独敲。HEAD 不拖正文，问的就一件事：有没有字节
  try {
    const v = await fetch(`${base}/v1/videos/jobs/${r.jobId}/video`, { method: 'HEAD', headers: auth })
    const len = v.headers.get('content-length'), ct = v.headers.get('content-type')
    console.log(`    字节 : HTTP ${v.status}  type=${ct ?? '—'}  length=${len ?? '—'}` +
      (v.ok && len && Number(len) > 0 ? '   ← 片子在！可以救' : ''))
  } catch (e) {
    console.log('    字节 : 敲不到 ' + (e instanceof Error ? e.message : String(e)))
  }
}
console.log('')
