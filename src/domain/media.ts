import { extname } from 'node:path'
import type { GraphNode } from './types.ts'

/**
 * 「这条线上流的是什么东西」—— 图、片，还是一段声音。
 *
 * 单独一个文件，是因为**同一份判断有四个地方要用**，而它们以前各判各的：
 *   `modes.ts` 定生成模式（连了几张图几条片）
 *   `run.ts`   取素材（首帧只能是图，参考视频只能是片）
 *   `runClip`  拼片（`uploadedVideo` 那份正则）
 *   `produceVideo` 分三份清单送网关（送错字段 = 400，不是「当图片用」）
 * 判得不一样的下场是真出过的：素材节点里躺着一段 mp4，`modes.ts` 把它数成一张图，
 * 于是模式定成「图生视频」，然后 `pics` 把它当首帧送进 `referenceImages[]`。
 *
 * **只认扩展名。** 落盘那一步已经按魔数认过一次了（`POST /api/uploads` 不信扩展名
 * 也不信 Content-Type），到这一层文件名是我们自己起的，可信；
 * 而为了判个种类去 ffprobe 每一条边，画布上每次连线都要等 I/O。
 */

export type MediaKind = 'image' | 'video' | 'audio'

/** 拉片那边的 `videoFrom`、拼片的 `uploadedVideo` 用的是同一份 */
export const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv)$/i
/** 音频：拉片音乐维度出的是 m4a，网关只收 mp3/wav（转码在 `fitRefAudio`） */
export const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i

/** 一个文件是哪一类。认不出的按图片算 —— 画布上的素材绝大多数是图 */
export function fileKind(path: string): MediaKind {
  if (VIDEO_EXT.test(path)) return 'video'
  if (AUDIO_EXT.test(path)) return 'audio'
  return 'image'
}

/**
 * 一个节点**产出**的是哪一类东西。`null` = 它不出画面也不出声
 * （文本、脚本、分镜表、分组）。
 *
 * 素材节点和音频节点按它手里那个文件判，别的按类型判：
 * 出图节点永远出图，生视频节点永远出片，成片节点出的是一条片子。
 */
export function nodeKind(n: Pick<GraphNode, 'type' | 'params'>): MediaKind | null {
  if (n.type === 'image') return 'image'
  if (n.type === 'video' || n.type === 'video-clip') return 'video'
  if (n.type === 'audio') return 'audio'
  /* 3D 卡对下游喂的是它那张预览图（run.ts 的 outputFiles），所以在「谁出画面」这件事上它就是一张图 */
  if (n.type === 'model3d') return 'image'
  if (n.type === 'upload') {
    const p = typeof n.params.path === 'string' ? n.params.path : ''
    return p ? fileKind(p) : 'image'
  }
  return null
}

/**
 * 用卡名给下载文件命名，同时保留文件真实扩展名。
 *
 * 卡名来自用户输入，Windows / macOS / Linux 对文件名的禁字符交集在这里一次洗掉。
 * 卡名若已经带图片或视频扩展名，就用真实扩展名替换，避免得到 `方案.mov.mp4`。
 */
export function mediaDownloadName(name: string, actualPath: string): string {
  const ext = extname(actualPath)
  let stem = String(name ?? '').trim()
    .replace(/[\x00-\x1f\x7f/\\:*?"<>|]+/g, '_')
    .replace(/^\.+/, '_')
    .replace(/[ .]+$/g, '')
  if (/\.(?:png|jpe?g|webp|gif|avif|bmp|mp4|mov|webm|m4v|mkv|bvh|glb|gltf|json)$/i.test(stem)) {
    stem = stem.slice(0, stem.lastIndexOf('.')).replace(/[ .]+$/g, '')
  }
  if (!stem) stem = '下载'
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem)) stem = '_' + stem
  // 常见文件系统单段上限是 255 bytes；给 UTF-8 扩展和浏览器临时后缀留余量。
  stem = [...stem].slice(0, 160).join('').replace(/[ .]+$/g, '') || '下载'
  return stem + ext
}
