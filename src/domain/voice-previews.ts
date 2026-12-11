/**
 * 系统音色的试听（2026-10-26）。音色弹窗每行左边那颗图标要能点试听，
 * 可上游 `/v1/audio/voices` 只给 id / 名字 / 描述，没有试听 —— 照 10-24 那条「上游缺的先用自己的模型补」，
 * 拿已接入的 MiniMax Speech 给每个音色用它自己的语言念一句，存下来当试听（scripts/voice-previews.ts，一次约 0.1～0.2 点 / 条）。
 *
 * 这个模块不碰数据库（生成脚本要 import 它，db/index.ts 一 import 就在生产库上跑迁移）。
 *
 * 磁盘上：dataDir/voice-previews/<sha1(音色 id + 念的字 + 模型) 前 12 位>.<mp3|wav> + index.json。
 * 文件名由内容决定，换了句子或模型就是新文件 —— 所以可以给一年缓存（server.ts 媒体短路）。
 * 不上云（同资源库）：丢了重跑脚本就回来。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** 每种语言念的那一句：打招呼 + 一个问句，听得出音色和语气起伏，又不涉及任何具体作品 */
export const VOICE_SAMPLE: Record<string, string> = {
  zh: '你好，很高兴见到你。今天想听我讲一个什么样的故事呢？',
  yue: '你好，好高兴见到你。今日想听我讲个点样嘅故事呀？',
  en: 'Hi, it\'s so nice to meet you. What kind of story would you like to hear today?',
  ja: 'こんにちは、はじめまして。今日はどんなお話を聞きたいですか？',
  ko: '안녕하세요, 만나서 반가워요. 오늘은 어떤 이야기를 들려드릴까요?',
  es: 'Hola, ¡qué gusto conocerte! ¿Qué historia te gustaría escuchar hoy?',
  pt: 'Olá, é um prazer te conhecer. Que história você gostaria de ouvir hoje?',
  fr: 'Bonjour, quel plaisir de vous rencontrer. Quelle histoire aimeriez-vous entendre aujourd\'hui ?',
  de: 'Hallo, schön, dich kennenzulernen. Welche Geschichte möchtest du heute hören?',
  it: 'Ciao, che piacere conoscerti. Che storia ti piacerebbe ascoltare oggi?',
  ru: 'Привет! Очень приятно познакомиться. Какую историю ты хочешь услышать сегодня?',
  uk: 'Привіт! Дуже приємно познайомитися. Яку історію ти хочеш почути сьогодні?',
  id: 'Halo, senang bertemu denganmu. Cerita apa yang ingin kamu dengar hari ini?',
  nl: 'Hallo, leuk je te ontmoeten. Welk verhaal wil je vandaag horen?',
  vi: 'Xin chào, rất vui được gặp bạn. Hôm nay bạn muốn nghe câu chuyện gì?',
  ar: 'مرحبًا، تشرفت بلقائك. أي قصة تحب أن تسمعها اليوم؟',
  tr: 'Merhaba, tanıştığımıza memnun oldum. Bugün hangi hikâyeyi dinlemek istersin?',
}

/** 音色 id 的语言前缀（上游的写法，如 Korean_xxx、Chinese (Mandarin)_xxx） */
const PREFIX: [RegExp, string][] = [
  [/^Chinese/i, 'zh'], [/^Cantonese/i, 'yue'], [/^English/i, 'en'], [/^Japanese/i, 'ja'], [/^Korean/i, 'ko'],
  [/^Spanish/i, 'es'], [/^Portuguese/i, 'pt'], [/^French/i, 'fr'], [/^German/i, 'de'], [/^Italian/i, 'it'],
  [/^Russian/i, 'ru'], [/^Ukrainian/i, 'uk'], [/^Indonesian/i, 'id'], [/^Dutch/i, 'nl'], [/^Vietnamese/i, 'vi'],
  [/^Arabic/i, 'ar'], [/^Turkish/i, 'tr'],
]

/**
 * 这个音色说哪种语言。有语言前缀照前缀；没前缀的两类：名字是中文、或者 id 是 male-qn-qingse / bingjiao_didi 这种拼音的 → 普通话；
 * 剩下的（Santa_Claus、Grinch、Charming_Lady…节日 / 角色音色）是英语。认不出的语言前缀回 null，脚本跳过、不瞎念。
 */
export function voiceLang(v: { id: string; name: string }): string | null {
  const id = v.id.trim()
  for (const [re, lang] of PREFIX) if (re.test(id)) return lang
  if (/^[A-Z][a-z]+_[A-Z]/.test(id) && /^(Hindi|Thai|Polish|Romanian|Greek|Czech|Finnish|Malay|Filipino|Persian|Hebrew|Swedish|Norwegian|Danish|Hungarian|Bulgarian|Tamil)/.test(id)) return null
  if (/\p{Script=Han}/u.test(v.name) || /^(male|female)-|^[a-z]+_[a-z]+$/.test(id)) return 'zh'
  return 'en'
}

export interface VoicePreview { file: string; text: string; lang: string; model: string; bytes: number; charged: number | null; at: number }
export interface VoicePreviewIndex { items: Record<string, VoicePreview> }

export const previewDir = (dataDir: string) => resolve(dataDir, 'voice-previews')
const indexPath = (dataDir: string) => resolve(previewDir(dataDir), 'index.json')
/** 文件名：音色 id + 念的字 + 模型 → sha1 前 12 位（内容一变名字就变，缓存不会拿到旧的） */
export const previewKey = (voiceId: string, text: string, model: string) =>
  createHash('sha1').update(voiceId + '\n' + text + '\n' + model).digest('hex').slice(0, 12)

let cache: { at: number; dir: string; index: VoicePreviewIndex } | null = null
export function readPreviews(dataDir: string): VoicePreviewIndex {
  const p = indexPath(dataDir)
  if (!existsSync(p)) return { items: {} }
  const at = statSync(p).mtimeMs
  if (cache && cache.at === at && cache.dir === dataDir) return cache.index
  const index = JSON.parse(readFileSync(p, 'utf8')) as VoicePreviewIndex
  cache = { at, dir: dataDir, index }
  return index
}
export function writePreviews(dataDir: string, index: VoicePreviewIndex) {
  const p = indexPath(dataDir), tmp = `${p}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(index))
  renameSync(tmp, p)
}

/** 这个音色的试听文件（相对 dataDir），没有回 null */
export function previewOf(dataDir: string, voiceId: string): string | null {
  const x = readPreviews(dataDir).items[voiceId]
  return x ? `voice-previews/${x.file}` : null
}
