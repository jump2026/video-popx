/**
 * 探 `POST /v1/audio/cover-preprocess`（翻唱特征提取）的真实形状。
 *
 * 官方文档只给了一句话的用法：multipart 字段 `audio` 上传 → 轮询
 * `GET /v1/audio/cover-preprocess/{id}` → 拿回 `lyrics` → 以 model=music-cover
 * + prompt + lyrics + coverPreprocessId 建任务。字段名、状态机、回包里还有什么，
 * 文档都没写死，只能实拉。
 *
 * **它不建音频任务，不扣点**（文档：提取不单独收费，但要求账户至少有 11 点可用余额）。
 *   node --env-file-if-exists=.env scripts/probe-cover-preprocess.ts <本地音频文件>
 */
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { mediaRequest } from '../src/gateway/client.ts'

const path = process.argv[2]
if (!path) { console.error('用法：probe-cover-preprocess.ts <音频文件>'); process.exit(2) }

const buf = await readFile(path)
console.log('上传', basename(path), buf.byteLength, 'bytes')

const form = new FormData()
form.append('audio', new Blob([new Uint8Array(buf)], { type: 'audio/mpeg' }), basename(path))

const res = await mediaRequest('/v1/audio/cover-preprocess', { method: 'POST', body: form, signal: AbortSignal.timeout(120_000) })
const text = await res.text()
console.log('POST', res.status, text.slice(0, 3000))
if (!res.ok) process.exit(0)

let id: string | undefined
try {
  const j = JSON.parse(text) as Record<string, unknown>
  id = String(j.id ?? j.taskId ?? (j.data as Record<string, unknown> | undefined)?.id ?? '')
} catch { /* 非 JSON 就只看上面那段 */ }
if (!id) { console.log('回包里没找到 id，停在这儿'); process.exit(0) }

for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 3000))
  const g = await mediaRequest(`/v1/audio/cover-preprocess/${id}`, { signal: AbortSignal.timeout(30_000) })
  const t = await g.text()
  console.log(`GET #${i + 1}`, g.status, t.slice(0, 3000))
  if (!g.ok) break
  if (/"(status|state)"\s*:\s*"(succeeded|success|completed|done|failed|error)"/i.test(t)) break
}
