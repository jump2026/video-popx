/*
 * 智能剪辑台四个预设的示例素材，用自己的图片 / 视频 / 语音 API 生成一套：
 *   讲解视频：一段 10 秒左右的配音（语音模型念一段科普开场）
 *   批量广告：一张产品图 + 一条拿它当首帧的竖版 10 秒参考广告
 *   口播精剪：一张主播图 + 4 段拿它当首帧的 8 秒口播（台词里故意带停顿、口头禅、说重了的半句 —— 精剪要剪的就是这些）
 *   素材混剪：拿产品图当首帧出 5 段 5 秒空镜
 * 转场三张动图不花钱：scripts 里用 ffmpeg 拿上面两张图做（见 --transitions）。
 *
 * 写到 assets/smart-cut/_regen/（gitignore 之外，成品挑好再拷进 presets/）：
 *   raw/<键>.<ext>  网关交回来的原样；manifest.json 每一项的 jobId / 实扣 / 提示词 / 失败原因。
 *
 * 用法：node --env-file-if-exists=.env scripts/smart-cut-samples-regen.ts [--dry] [--only 键,键]
 *       node --env-file-if-exists=.env scripts/smart-cut-samples-regen.ts --transitions   只做三张转场动图（不花钱）
 *
 * 花钱的规矩同 cover-regen.ts：已有成品跳过；manifest 里有 jobId 的只续等不重下；
 * 只有网关明确回 4xx（确定没建成）才算没下单；5xx / 断网 / 读不出任务号一律停在那一项、记下来、不重试。
 * 依赖：视频首帧要先有图，所以分两轮 —— 第一轮出两张图和配音，第二轮出视频。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  GatewayError, chargedPoints, createAudioJob, createImageJob, createVideoJob, discoverAudio, downloadArtifact, jobErrorMessage, waitForJob,
} from '../src/gateway/client.ts'
import type { Job, JobKind } from '../src/gateway/types.ts'

const ROOT = resolve(import.meta.dirname, '..', 'assets', 'smart-cut', '_regen')
const RAW = resolve(ROOT, 'raw')
const MANIFEST = resolve(ROOT, 'manifest.json')
mkdirSync(RAW, { recursive: true })
const manifest: Record<string, Record<string, unknown>> = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {}
const save = () => writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2))
const args = process.argv.slice(2)
const dry = args.includes('--dry')
const only = (() => { const i = args.indexOf('--only'); return i >= 0 ? new Set(args[i + 1]!.split(',')) : null })()

const IMAGE_MODEL = 'gpt-image-2.5-flare'
const VIDEO_MODEL = 'MiniMax-H3'
const SPEECH_MODEL = 'speech-2.8-hd'

/* 画面统一：明亮干净的商业棚拍 / 室内，非写实人像也行，但口播要像真人在说话，所以主播用写实风格的虚构人物 */
const PRODUCT = '一只哑光雾蓝色的保温杯，杯身简洁无字无标志，杯盖是浅木色，放在浅米色台面上，背景是柔和的暖白色渐变，'
  + '棚拍柔光，产品居中，清晰锐利，商业产品摄影，干净极简'
const HOST = '一位三十岁左右的虚构女性主播，短发，穿浅灰色针织衫，坐在明亮的书房里，身后是书架和一盆绿植，'
  + '正面中景、平视、自然光，像在录一段知识分享视频，写实摄影风格，面部自然'

type Item =
  | { key: string; kind: 'image'; prompt: string; size: string }
  | { key: string; kind: 'video'; prompt: string; seconds: number; ratio: string; first: string }
  | { key: string; kind: 'speech'; text: string }

const ITEMS: Item[] = [
  { key: 'product', kind: 'image', prompt: PRODUCT, size: '1024x1024' },
  { key: 'host', kind: 'image', prompt: HOST, size: '1536x864' },
  {
    key: 'explainer-voice', kind: 'speech',
    text: '你有没有想过，手机是怎么认出你的脸的？答案要从七十多年前说起。那时候，科学家第一次尝试用电路去模仿大脑里的神经元。',
  },
  {
    key: 'ad-ref', kind: 'video', seconds: 10, ratio: '9:16', first: 'product',
    prompt: '竖版产品短广告，节奏明快：镜头先从杯盖特写快速拉远，杯子在台面上缓缓旋转半圈，'
      + '接着一束暖光从侧面扫过杯身，最后镜头推近定格在杯子正面。轻快的电子音乐卡点，没有人物，没有字幕。',
  },
  ...[
    '大家好，今天跟大家聊一聊……嗯……怎么挑一个好用的保温杯。那个，其实，其实最重要的就是看杯盖。',
    '首先呢，杯盖的密封圈……这个，这个一定要……嗯，一定要能拆下来洗，不然时间长了会有味道。',
    '然后就是那个……保温时间。一般来说，嗯，六个小时以上，六个小时以上就够日常用了。',
    '最后，就是……嗯……看重量。太重的话，你，你带出门其实会觉得很累。好，那今天就先说到这儿。',
  ].map((line, i): Item => ({
    key: `talk-${i + 1}`, kind: 'video', seconds: 8, ratio: '16:9', first: 'host',
    prompt: `画面里的女主播面对镜头说话，表情自然，偶尔停顿想一想、低头看一眼手边的笔记，手势轻微。她说：“${line}” 镜头固定不动，没有背景音乐，没有字幕。`,
  })),
  ...[
    '保温杯在台面上缓慢旋转，柔光从左向右扫过杯身，微距质感',
    '镜头从杯底向上缓缓摇到杯盖，背景虚化，干净的棚拍光',
    '一只手轻轻拧开杯盖，热气缓缓升起，特写',
    '保温杯放在木桌一角，旁边一本打开的书和一束阳光，镜头缓慢推近',
    '保温杯被放进一个浅色帆布包里，镜头跟随，生活感',
  ].map((p, i): Item => ({
    key: `mix-${i + 1}`, kind: 'video', seconds: 5, ratio: '16:9', first: 'product',
    prompt: p + '。产品是画面里这只雾蓝色保温杯，没有人脸，没有字幕，没有背景音乐。',
  })),
]

function sniff(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return 'webp'
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x41) return 'wav'
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'mp4'
  if ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return 'mp3'
  return 'bin'
}
const rawOf = (key: string) => {
  const r = manifest[key]?.raw
  return typeof r === 'string' && existsSync(r) ? r : null
}

/* ---------------------------------------------------------------- 转场三张动图（不花钱） */
if (args.includes('--transitions')) {
  const a = rawOf('product'), b = rawOf('host')
  if (!a || !b) { console.log('先跑一轮出 product / host 两张图'); process.exit(1) }
  const out = resolve(ROOT, 'transitions')
  mkdirSync(out, { recursive: true })
  // 和原件同样的形状（量过：960×960、25 帧/秒、75 帧 = 3 秒一遍）：A 停 0.9 秒 → 转场 1.2 秒 → B 停 0.9 秒。
  // 卡片上那格很小，出 480 方就够（原件 2.7MB，一张够加载半天）
  const base = '[0:v]scale=480:480:force_original_aspect_ratio=increase,crop=480:480,setsar=1,fps=25,format=yuv420p[a];'
    + '[1:v]scale=480:480:force_original_aspect_ratio=increase,crop=480:480,setsar=1,fps=25,format=yuv420p[b];'
  const xf = (t: string) => base + `[a][b]xfade=transition=${t}:duration=1.2:offset=0.9[o]`
  for (const [name, t] of [['fade', 'fade'], ['fadeblack', 'fadeblack'], ['fadewhite', 'fadewhite']] as const) {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-loop', '1', '-t', '2.1', '-i', a, '-loop', '1', '-t', '2.1', '-i', b,
      '-filter_complex', xf(t), '-map', '[o]', '-c:v', 'libwebp', '-quality', '70', '-loop', '0', resolve(out, `${name}.webp`)])
    console.log('✓ 转场', name)
  }
  process.exit(0)
}

/* ---------------------------------------------------------------- 装进仓库（不花钱） */
/*
 * --install：成品转成和原件同一规格（视频 400 宽 h264 + aac、faststart；配音 mp3；产品图 1024 方 jpg），
 * 拷进 assets/smart-cut/presets/、三张转场拷到 assets/smart-cut/，重写 smart-cut-presets.json
 * （sha256 / 字节 / 宽高按新文件算），先清空 presets/ 里原有的文件。
 */
if (args.includes('--install')) {
  const { createHash } = await import('node:crypto')
  const { readdirSync, rmSync, statSync, copyFileSync } = await import('node:fs')
  const REPO = resolve(import.meta.dirname, '..')
  const PRESETS = resolve(REPO, 'assets/smart-cut/presets')
  const STAGE = resolve(ROOT, 'install')
  rmSync(STAGE, { recursive: true, force: true }); mkdirSync(STAGE, { recursive: true })
  const need = (k: string) => { const r = rawOf(k); if (!r) { console.log(`✗ 还缺 ${k}，先跑生成`); process.exit(1) } return r! }
  const probe = (f: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', f], { encoding: 'utf8' })).streams?.[0] ?? {}
  // mute：混剪那几条是空镜，原件也是静音轨（音乐由剪辑另配），模型自己配的声音去掉
  const vid = (k: string, name: string, mute = false) => {
    const out = resolve(STAGE, name)
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', need(k), '-vf', 'scale=400:-2:flags=lanczos', '-c:v', 'libx264', '-preset', 'slow', '-crf', '27',
      '-pix_fmt', 'yuv420p', ...(mute ? ['-an'] : ['-c:a', 'aac', '-b:a', '96k']), '-movflags', '+faststart', out])
    return out
  }
  const meta = (file: string, slotKey: string, nodeType: string) => {
    const b = readFileSync(file)
    const d = nodeType === 'audio' ? {} : probe(file)
    return { slotKey, nodeType, ...(d.width ? { width: d.width, height: d.height } : {}), file: file.split('/').pop()!, sha256: createHash('sha256').update(b).digest('hex'), bytes: b.length }
  }
  const voice = resolve(STAGE, 'explainerVideo-0.mp3')
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', need('explainer-voice'), '-c:a', 'libmp3lame', '-b:a', '96k', voice])
  const product = resolve(STAGE, 'batchAd-1.jpg')
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', need('product'), '-vf', 'scale=1024:1024:flags=lanczos', '-q:v', '3', product])
  const presets = {
    explainerVideo: {
      prompt: '用这段声音当旁白，做一条讲解视频，讲讲神经网络是怎么一步步发展起来的',
      materials: [meta(voice, 'audio', 'audio')],
    },
    batchAd: {
      prompt: '照着这条参考视频的节奏和镜头走法，拿我的产品图做一组同款广告',
      materials: [meta(vid('ad-ref', 'batchAd-0-preview.mp4'), 'refVideo', 'video'), meta(product, 'productImage', 'image')],
    },
    talkingHeadVideo: {
      prompt: '把这几段口播里的停顿、口头禅和说重了的地方剪掉，接成一条顺的完整口播',
      materials: [1, 2, 3, 4].map((i) => meta(vid(`talk-${i}`, `talkingHeadVideo-${i - 1}-preview.mp4`), 'video', 'video')),
    },
    smartMixCut: {
      prompt: '把这些素材剪成一条跟着节拍走的快剪，产品镜头多给一些',
      materials: [1, 2, 3, 4, 5].map((i) => meta(vid(`mix-${i}`, `smartMixCut-${i - 1}-preview.mp4`, true), 'generatedVideo', 'video')),
    },
  }
  for (const f of readdirSync(PRESETS)) rmSync(resolve(PRESETS, f))
  for (const f of readdirSync(STAGE)) copyFileSync(resolve(STAGE, f), resolve(PRESETS, f))
  for (const t of ['fade', 'fadeblack', 'fadewhite']) copyFileSync(resolve(ROOT, 'transitions', `${t}.webp`), resolve(REPO, 'assets/smart-cut', `${t}.webp`))
  rmSync(resolve(REPO, 'assets/smart-cut/reference.json'), { force: true })
  writeFileSync(resolve(REPO, 'src/domain/smart-cut-presets.json'), JSON.stringify(presets, null, 2) + '\n')
  const total = readdirSync(PRESETS).reduce((n, f) => n + statSync(resolve(PRESETS, f)).size, 0)
  console.log(`✓ 装好：presets/ ${readdirSync(PRESETS).length} 个文件 ${(total / 1048576).toFixed(1)}MB；三张转场；smart-cut-presets.json 已重写`)
  process.exit(0)
}

/* ---------------------------------------------------------------- 生成 */
const todo = ITEMS.filter((it) => !only || only.has(it.key))
if (dry) { for (const it of todo) console.log(`[${it.key}] ${it.kind}\n${'text' in it ? it.text : it.prompt}\n`); process.exit(0) }

let spent = 0
const kindOf = (it: Item): JobKind => (it.kind === 'image' ? 'images' : it.kind === 'video' ? 'videos' : 'audio')
async function one(it: Item) {
  if (rawOf(it.key)) return console.log(`跳过 ${it.key}（已有）`)
  const rec = (manifest[it.key] ??= {})
  let jobId = rec.status === 'failed' ? undefined : rec.jobId as string | undefined
  if (!jobId) {
    let first: string | null = null
    if (it.kind === 'video') {
      first = rawOf(it.first)
      if (!first) return console.log(`… ${it.key} 等 ${it.first} 那张图出来再下（下一轮）`)
    }
    try {
      let job: Job
      if (it.kind === 'image') job = await createImageJob({ prompt: it.prompt, model: IMAGE_MODEL, size: it.size, quality: 'high' } as never)
      else if (it.kind === 'video') job = await createVideoJob({ model: VIDEO_MODEL, prompt: it.prompt, mode: 'first_frame' as never, durationSeconds: it.seconds, aspectRatio: it.ratio, firstFrame: first! })
      else {
        const ad = await discoverAudio()
        const voice = ad.voices.find((v) => /知性|新闻|主持|讲解|沉稳/.test(String(v.name ?? '')) && /女/.test(String(v.name ?? '') + (v.description ?? []).join('')))
          ?? ad.voices.find((v) => /女/.test(String(v.name ?? ''))) ?? null
        job = await createAudioJob({ model: SPEECH_MODEL, text: it.text, mode: 'speech', ...(voice ? { voiceId: voice.id } : {}) })
        rec.voice = voice ? `${voice.id} ${voice.name}` : '默认'
      }
      jobId = job.id
      Object.assign(rec, { jobId, kind: it.kind, prompt: 'text' in it ? it.text : it.prompt, status: 'running', error: undefined, at: new Date().toISOString() })
      save()
    } catch (err) {
      if (err instanceof GatewayError && err.status >= 400 && err.status < 500) {
        Object.assign(rec, { status: 'rejected', error: `${err.status} ${err.message}` }); save()
        return console.log(`✗ ${it.key} 网关拒单 ${err.status}：${err.message}（确定没建成）`)
      }
      Object.assign(rec, { status: 'unknown', error: String(err) }); save()
      return console.log(`✗ ${it.key} 下单结果不明，不重试：${err}`)
    }
  }
  const job = await waitForJob(kindOf(it), jobId!)
  const points = chargedPoints(job)
  if (job.status !== 'completed') {
    Object.assign(rec, { status: 'failed', error: jobErrorMessage(job), points }); save()
    return console.log(`✗ ${it.key} 失败：${jobErrorMessage(job)}`)
  }
  const url = it.kind === 'image' ? job.results?.[0]?.imageUrl : it.kind === 'speech' ? job.media?.url : undefined
  const bytes = await downloadArtifact(kindOf(it), jobId!, url)
  const raw = resolve(RAW, `${it.key}.${sniff(bytes)}`)
  writeFileSync(raw, bytes)
  spent += points ?? 0
  Object.assign(rec, { status: 'done', points, raw }); save()
  console.log(`✓ ${it.key}  ${points ?? '?'} 点`)
}

const queue = [...todo]
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let it = queue.shift(); it; it = queue.shift()) {
    try { await one(it) } catch (err) { console.log(`✗ ${it.key} 出错：${err}`); manifest[it.key] = { ...(manifest[it.key] ?? {}), status: manifest[it.key]?.jobId ? 'running' : 'unknown', error: String(err) }; save() }
  }
}))
console.log(`这一轮实扣 ${spent} 点；manifest：${MANIFEST}`)
