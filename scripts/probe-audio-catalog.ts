/**
 * 探上游音频那一族接口的形状。GET 清单/音色；POST 只发**缺必填项**的体去看 400 报什么，不建任务。
 *   node --env-file-if-exists=.env scripts/probe-audio-catalog.ts
 */
import { writeFileSync } from 'node:fs'
import { mediaRequest } from '../src/gateway/client.ts'
const voices = await (await mediaRequest('/v1/audio/voices')).text()
writeFileSync('/tmp/popx-voices.json', voices)
const vj = JSON.parse(voices) as { items: { id: string; name: string; description: string[]; type: string }[] }
const byType: Record<string, number> = {}
for (const v of vj.items) byType[v.type] = (byType[v.type] ?? 0) + 1
console.log('voices', vj.items.length, byType, 'extra keys:', Object.keys(vj).filter(k => k !== 'items'), 'item keys:', Object.keys(vj.items[0]))
for (const q of ['?model=speech-2.8-hd', '?type=cloned', '?page=2', '?limit=500']) {
  try { const t = await (await mediaRequest('/v1/audio/voices' + q)).text(); console.log('voices' + q, t.length + 'B', (JSON.parse(t).items || []).length) } catch (e) { console.log('voices' + q, String((e as Error).message).slice(0, 200)) }
}
const bodies: Record<string, unknown>[] = [
  { model: 'speech-2.8-hd' },
  { model: 'speech-2.8-hd', text: '' },
  { model: 'speech-2.8-hd', prompt: '' },
  { model: 'speech-2.8-hd', text: '你好', voice_id: 'no-such-voice' },
  { model: 'speech-2.8-hd', text: '你好', voiceId: 'no-such-voice' },
  { model: 'speech-2.8-hd', text: '你好', voice: 'no-such-voice' },
  { model: 'music-3.0', mode: 'instrumental' },
  { model: 'music-3.0', mode: 'lyrics', prompt: 'x' },
  { model: 'music-3.0', mode: 'bogus', prompt: 'x', lyrics: 'y' },
  { model: 'music-cover' },
  { model: 'music-cover', mode: 'cover', prompt: 'x' },
  { model: 'no-such-model' },
]
for (const b of bodies) {
  try {
    const r = await mediaRequest('/v1/audio/jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b), signal: AbortSignal.timeout(20_000) })
    console.log('POST', JSON.stringify(b), '→', r.status, (await r.text()).slice(0, 800))
  } catch (e) {
    console.log('POST', JSON.stringify(b), '→', String((e as Error).message).slice(0, 800))
  }
}
