/**
 * 给系统音色生成试听（音色弹窗每行那颗 ▶，见 src/domain/voice-previews.ts）：
 *
 *   node --env-file-if-exists=.env scripts/voice-previews.ts [--only id1,id2] [--model speech-2.8-turbo] [--jobs 3] [--retry r1] [--dry]
 *
 * **花真点数**：每条一句话，按字计价，一条约 0.1～0.2 点（上游 minPoints 0.1）。已有的跳过，所以重跑只补缺的；
 * clientToken 由「音色 + 念的字 + 模型」定，中途断了重跑同一条不会重复下单。--dry 只列要念什么、不下单。
 * 上游失败过的那条，同一个 clientToken 再发拿回的还是那张失败的单 —— 重试失败的要带 --retry <新后缀>（失败的单不扣点，换个后缀才是重新下一单）。
 * --jobs 是同时几单（默认 3）。10-26 头一趟三单并发，前 26 条全成，之后大多回「Audio generation failed.」、偶尔成一条，像上游限流。
 * 带 DATA_DIR 就写到那儿（预演），不带写 ./data。不碰数据库。
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from '../src/config.ts'
import { chargedPoints, createAudioJob, discoverAudio, downloadArtifact, jobErrorMessage, waitForJob } from '../src/gateway/client.ts'
import { VOICE_SAMPLE, previewDir, previewKey, readPreviews, voiceLang, writePreviews } from '../src/domain/voice-previews.ts'

const args = process.argv.slice(2)
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const only = opt('--only')?.split(',').map((x) => x.trim()).filter(Boolean)
const model = opt('--model') ?? 'speech-2.8-turbo'
const dry = args.includes('--dry')
const retry = opt('--retry')
const jobs = Math.max(1, Math.min(6, Number(opt('--jobs')) || 3))

const ad = await discoverAudio(true)
if (!ad.models.some((m) => m.id === model)) throw new Error(`网关没有 ${model}（有：${ad.models.map((m) => m.id).join('、')}）`)
const index = readPreviews(config.dataDir)
const todo = ad.voices
  .filter((v) => !only || only.includes(v.id) || only.includes(v.id.trim()))
  .map((v) => ({ v, lang: voiceLang(v) }))
  .filter((x) => {
    if (!x.lang) { console.log(`跳过 ${x.v.id}：认不出语言`); return false }
    const text = VOICE_SAMPLE[x.lang]!, have = index.items[x.v.id]
    return !(have && have.file.startsWith(previewKey(x.v.id, text, model)))
  })
console.log(`${ad.voices.length} 个音色，要生成 ${todo.length} 条（${model}）${dry ? '，--dry 不下单' : ''}`)
if (dry) {
  for (const { v, lang } of todo) console.log(`${lang}\t${v.id}\t${v.name}`)
  process.exit(0)
}
mkdirSync(previewDir(config.dataDir), { recursive: true })

let spent = 0, ok = 0, bad = 0
const queue = [...todo]
const worker = async () => {
  for (let x = queue.shift(); x; x = queue.shift()) {
    const { v, lang } = x
    const text = VOICE_SAMPLE[lang!]!
    const key = previewKey(v.id, text, model)
    try {
      const job = await createAudioJob({ clientToken: 'voice-preview-' + key + (retry ? '-' + retry : ''), model, text, voiceId: v.id })
      const done = await waitForJob('audio', job.id, { timeoutMs: 5 * 60_000 })
      if (done.status !== 'completed') throw new Error(jobErrorMessage(done))
      const bytes = await downloadArtifact('audio', job.id)
      // 认格式：ID3 / 帧同步是 mp3，RIFF 是 wav —— 扩展名要对，浏览器才肯播
      const ext = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 ? 'wav' : 'mp3'
      const file = `${key}.${ext}`
      writeFileSync(resolve(previewDir(config.dataDir), file), bytes)
      const charged = chargedPoints(done) ?? null
      spent += charged ?? 0
      index.items[v.id] = { file, text, lang: lang!, model, bytes: bytes.length, charged, at: Date.now() }
      writePreviews(config.dataDir, index)
      ok++
      console.log(`✓ ${v.id}（${lang}）${bytes.length} 字节，实扣 ${charged ?? '?'} 点`)
    } catch (err) {
      bad++
      console.log(`✗ ${v.id}（${lang}）：${(err as Error).message.slice(0, 200)}`)
    }
  }
}
await Promise.all(Array.from({ length: jobs }, worker))
console.log(`完成：成功 ${ok}、失败 ${bad}，实扣合计 ${Math.round(spent * 1000) / 1000} 点（${previewDir(config.dataDir)}）`)
