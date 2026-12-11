export interface TranscriptChunk { text: string; timestamp: [number, number] }
/** Structural validity is not proof of lyrical accuracy or a singing/phoneme detector. */
export function validateTranscript(raw: unknown, duration: number, requested = true) {
  if (!requested) return {text:'',chunks:[] as TranscriptChunk[],transcriptValidation:{status:'not_requested',excludedChunks:0,warnings:[] as string[],guidance:'本次未请求语句识别；静音和能量起点不代表歌声起止或音乐拍点。'}}
  const transcript = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const source = Array.isArray(transcript.chunks) ? transcript.chunks : []
  const chunks: TranscriptChunk[] = []
  let invalid = 0, previousStart = -1
  for (const item of source) {
    const t = item?.timestamp
    /*
     * 末句的止点比素材长一点点（≤ 0.25 秒）是识别模型的取整，不是虚构：10-15 实测 5.9 秒的中文旁白，整句回 [0, 6]，
     * 原来照「超出素材时长」整句排除，识别结果成了空串。这一点点按素材结尾算；超得多的照旧排除、不裁。
     */
    const end = Array.isArray(t) && Number.isFinite(t[1]) && t[1] > duration && t[1] <= duration + .25 ? duration : Array.isArray(t) ? t[1] : NaN
    if (!Array.isArray(t) || t.length !== 2 || !Number.isFinite(t[0]) || !Number.isFinite(end)
      || t[0] < 0 || end <= t[0] || end > duration || t[0] < previousStart || typeof item.text !== 'string') {
      invalid++; continue
    }
    chunks.push({ text: item.text, timestamp: [t[0], end] })
    previousStart = t[0]
  }
  const text = typeof transcript.text === 'string' ? transcript.text : ''
  const counts = new Map<string, number>()
  for (const c of chunks) { const s = c.text.trim(); if (s) counts.set(s, (counts.get(s) ?? 0) + 1) }
  // Flag for review, never delete a possible chorus merely because it repeats.
  const repetition = chunks.length >= 6 && Math.max(0, ...counts.values()) / chunks.length >= .6
  const missing = Boolean(text.trim() && !chunks.length)
  const issues: string[] = []
  const malformed = !Array.isArray(transcript.chunks) || typeof transcript.text !== 'string'
  if (malformed) issues.push('识别返回结构不完整，不能作为语句识别成功的依据。')
  if (invalid) issues.push(`${invalid} 个语句时间戳缺失、倒序或超出素材时长，已排除，未裁成虚构时间。`)
  if (missing) issues.push('没有可用的语句时间戳，不能据此安排对口型。')
  if (repetition) issues.push('识别中有大量相同语句，可能是重复歌词或识别异常，需核对原音。')
  const status = malformed || invalid || missing || repetition ? 'needs_review' : chunks.length ? 'valid_timestamps' : 'no_speech_detected'
  return {
    text: invalid ? chunks.map(c => c.text).join('') : text,
    chunks,
    transcriptValidation: {
      status,
      excludedChunks: invalid,
      warnings: issues,
      guidance: status === 'needs_review'
        ? '这份语句识别不可直接作为确定的歌词或对口型时间依据；保留原音，核对后再设计。静音和能量测量仍可参考。'
        : '时间戳已通过范围校验，不代表歌词识别准确；语音识别和能量起点都不等于歌声起止、音素对齐或音乐拍点。',
    },
  }
}
