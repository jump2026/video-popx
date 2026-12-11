/*
 * 某个模型 / 分组**真看不看得见图**（2026-09-30，给剧本模型下拉挑型号用）。
 * 发一张图 + 一句「只描述你看到的」，看回答里有没有只有看了图才说得出的东西；
 * 同时把中转回的报错原样打出来（不支持图片时中转多半直接 400）。一发几分钱，不写库。
 *
 *   node --env-file-if-exists=.env scripts/probe-vision.ts <分组> <模型> [图片路径]
 * 图片默认是剧本设定器「喜剧」那张封面（assets/covers/genre/comedy-v2.webp）。
 */
import { readFileSync } from 'node:fs'
import { config } from '../src/config.ts'
import { agentRoute } from '../src/gateway/llm.ts'

const [groupName = 'default', model = 'deepseek-v4-flash', img = 'assets/covers/genre/comedy-v2.webp'] = process.argv.slice(2)
const ext = img.split('.').pop()!.toLowerCase()
const mime = ext === 'jpg' ? 'image/jpeg' : 'image/' + ext
const url = 'data:' + mime + ';base64,' + readFileSync(img).toString('base64')
const route = agentRoute(groupName)
const ask = '只用一两句话描述这张图里你真正看到的东西（人物、颜色、构图）。看不到图就直接说看不到，不要猜。'

async function once(wire: 'chat' | 'responses') {
  const t0 = Date.now()
  const body = wire === 'chat'
    ? { model, max_tokens: 300, messages: [{ role: 'user', content: [{ type: 'text', text: ask }, { type: 'image_url', image_url: { url } }] }] }
    : { model, max_output_tokens: 300, input: [{ role: 'user', content: [{ type: 'input_text', text: ask }, { type: 'input_image', image_url: url }] }] }
  const r = await fetch(config.llm.baseUrl + (wire === 'chat' ? '/chat/completions' : '/responses'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + route.apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  })
  const text = await r.text()
  let say = ''
  try {
    const j = JSON.parse(text)
    say = wire === 'chat'
      ? String(j.choices?.[0]?.message?.content ?? '')
      : String((j.output ?? []).flatMap((o: { content?: { text?: string }[] }) => o.content ?? []).map((c: { text?: string }) => c.text ?? '').join(''))
    if (!say && j.error) say = '报错：' + JSON.stringify(j.error).slice(0, 300)
    // 回包里的 model 是中转实际转给的那个名字（auto 分组会自己挑渠道，看它是不是还是同一个模型）
    if (j.model) say = '〔回包 model=' + j.model + '〕' + say
  } catch { say = text.slice(0, 300) }
  console.log(`[${groupName} ${model} ${wire}] HTTP ${r.status} ${Math.round((Date.now() - t0) / 100) / 10}s → ${say.replace(/\s+/g, ' ').slice(0, 300)}`)
}

for (const w of ['chat', 'responses'] as const) {
  try { await once(w) } catch (e) { console.log(`[${groupName} ${model} ${w}] 失败 ${(e as Error).message}`) }
}
