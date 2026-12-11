/**
 * 中转能不能联网搜索（画布 Agent 的 web_search 用它）。
 *
 * 08 月 agent.md 记的是「没有，渠道也不给」，但那句没有探针记录。10-01 列模型时中转上有
 * Gemini / Grok 两族，这两家上游都自带联网（Gemini 的 google_search grounding、xAI 的 web_search），
 * 能不能透过中转用，只能真发一次看。挨个试中转常见的几种透传写法，问一件**模型训练截止之后**的事，
 * 再看回包里有没有引用（groundingMetadata / annotations / citations）。
 *
 * 每发几分钱（只有 LLM token，不碰图片视频）。不写库、不打印密钥。
 *
 *   node --env-file-if-exists=.env scripts/probe-web-search.ts [组: auto|default|high]
 *   node --env-file-if-exists=.env scripts/probe-web-search.ts --respond [模型，默认 grok-4.5]
 *     ↑ 走我们自己的 gateway respond({ webSearch: true })（流式拼 output 那条路），看 citations / searches 摘不摘得出来
 */
if (process.argv[2] === '--respond') {
  const { respond } = await import('../src/gateway/llm.ts')
  const model = process.argv[3] || 'grok-4.5'
  const t0 = Date.now()
  const r = await respond({
    model, webSearch: true, maxOutputTokens: 1500,
    text: '今天是 2026 年 10 月 1 日。联网搜索：今年国庆档首日票房第一的电影是哪部？两句话，带出处。',
  })
  console.log(`${model} ${((Date.now() - t0) / 1000).toFixed(1)}s  ${r.points} 点  in ${r.usage.inputTokens} out ${r.usage.outputTokens}`)
  console.log('答：' + r.text.replace(/\s+/g, ' ').slice(0, 300))
  console.log('搜了：' + JSON.stringify(r.searches))
  console.log('出处：' + JSON.stringify(r.citations?.slice(0, 8)))
  process.exit(r.citations?.length ? 0 : 1)
}
const group = process.argv[2] || 'auto'
const KEY = { auto: process.env.LLM_API_KEY, default: process.env.LLM_DEFAULT_API_KEY, high: process.env.LLM_HIGH_API_KEY }[group]
if (!KEY) { console.error('这个组没配密钥：' + group); process.exit(1) }
const BASE = (process.env.LLM_BASE_URL || 'https://ai.popx.com/v1').replace(/\/+$/, '')
const ROOT = BASE.replace(/\/v1$/, '')
const Q = '今天是 2026 年 10 月 1 日。请联网搜索后回答：Node.js 官网目前列出的最新 Current 版本号是多少？只回一行：版本号 + 出处网址。'

type Try = { name: string, url: string, body: unknown, headers?: Record<string, string> }
const chat = (model: string, extra: Record<string, unknown>) => ({
  model, max_tokens: 400, messages: [{ role: 'user', content: Q }], ...extra,
})
const tries: Try[] = [
  { name: 'gemini 原生 google_search', url: `${ROOT}/v1beta/models/gemini-3-flash:generateContent`,
    headers: { 'x-goog-api-key': KEY },
    body: { contents: [{ role: 'user', parts: [{ text: Q }] }], tools: [{ google_search: {} }] } },
  { name: 'gemini 兼容口 googleSearch 函数名', url: `${BASE}/chat/completions`,
    body: chat('gemini-3-flash', { tools: [{ type: 'function', function: { name: 'googleSearch', description: 'Google Search', parameters: { type: 'object', properties: {} } } }] }) },
  { name: 'gemini 兼容口 web_search_options', url: `${BASE}/chat/completions`,
    body: chat('gemini-3-flash', { web_search_options: {} }) },
  { name: 'grok 兼容口 search_parameters', url: `${BASE}/chat/completions`,
    body: chat('grok-4.5', { search_parameters: { mode: 'on', return_citations: true } }) },
  { name: 'grok responses web_search', url: `${BASE}/responses`,
    body: { model: 'grok-4.5', input: Q, tools: [{ type: 'web_search' }], max_output_tokens: 600 } },
  { name: '对照：gemini 兼容口不给工具', url: `${BASE}/chat/completions`,
    body: chat('gemini-3-flash', {}) },
]

const cite = (j: any): string[] => {
  const out: string[] = []
  const walk = (v: any, depth = 0) => {
    if (!v || depth > 8) return
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return }
    if (typeof v !== 'object') return
    for (const [k, x] of Object.entries(v)) {
      if (/groundingChunks|annotations|citations|url_citation|search_results|sources/i.test(k)) out.push(k + '=' + JSON.stringify(x).slice(0, 240))
      walk(x, depth + 1)
    }
  }
  walk(j)
  return out
}
const textOf = (j: any): string =>
  j?.choices?.[0]?.message?.content
  ?? j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('')
  ?? j?.output_text
  ?? (j?.output || []).flatMap((o: any) => o.content || []).map((c: any) => c.text || '').join('')
  ?? ''

for (const t of tries) {
  const t0 = Date.now()
  try {
    const r = await fetch(t.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY, ...(t.headers || {}) },
      body: JSON.stringify(t.body),
      signal: AbortSignal.timeout(90_000),
    })
    const raw = await r.text()
    let j: any = null
    try { j = JSON.parse(raw) } catch {}
    const s = Math.round((Date.now() - t0) / 100) / 10
    if (!r.ok || !j) { console.log(`✗ ${t.name}  HTTP ${r.status} ${s}s  ${raw.slice(0, 260).replace(/\s+/g, ' ')}`); continue }
    const c = cite(j)
    console.log(`${c.length ? '✓' : '·'} ${t.name}  ${s}s  答：${String(textOf(j)).replace(/\s+/g, ' ').slice(0, 200)}`)
    for (const x of c.slice(0, 3)) console.log('    引用 ' + x)
  } catch (e) {
    console.log(`✗ ${t.name}  ${(e as Error).message}`)
  }
}
