/**
 * 助手底座的第四条口：Gemini 原生 generateContent（2026-11-02，接高可用 / gemini-4-argon）。纯函数 + 构造的流，不联网、不花钱。
 *
 * 验两件事：
 * 1. toGeminiBody 把一段真实形状的 Responses 历史翻对 —— systemInstruction、角色交替、functionCall / functionResponse 同 id 同名
 *    （回送不带 id 那台中转整发 400）、半截历史（缺结果的调用补「没有结果」、找不到名字的结果改文字）、图片、思考项丢掉、
 *    工具原样走 parametersJsonSchema、思考档 minimal 翻成 low（那条渠道不收 minimal）；
 * 2. collectGemini 把流拼回 Responses 的形状 —— 文字一路往外递、一块一个完整的 functionCall、用量取最后一份且思考算进输出、
 *    顶额度交「没答完」、被安全策略拦下照原因报错不当空流重试、流里的错按 Gemini 的数字码归类、非流 / 块数组也认。
 *
 *   node --env-file-if-exists=.env scripts/check-agent-gemini-wire.ts
 */
import assert from 'node:assert/strict'
import { collectGemini, geminiUrl, LlmError, toGeminiBody } from '../src/gateway/llm.ts'

type Part = Record<string, unknown>
type Content = { role: string; parts: Part[] }

// ── 1. 请求体翻译 ───────────────────────────────────────────────────────────────
const png = 'data:image/png;base64,iVBORw0KGgo='
const body = toGeminiBody({
  model: 'gemini-4-argon',
  instructions: '你是画布助手。',
  max_output_tokens: 8000,
  reasoning: { effort: 'minimal' },
  tool_choice: 'auto',
  tools: [
    { type: 'function', name: 'list_nodes', description: '列节点', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false }, strict: true },
    { type: 'function', name: 'read_node', description: '读一张卡', parameters: { type: 'object', properties: { id: { type: ['string', 'null'] } }, required: ['id'], additionalProperties: false }, strict: true },
    { type: 'web_search' },
  ],
  input: [
    { role: 'developer', content: [{ type: 'input_text', text: '本轮只读不写。' }] },
    { role: 'user', content: [{ type: 'input_text', text: '画布上有什么？' }, { type: 'input_text', text: '' }] },
    { type: 'reasoning', id: 'rs_1', summary: [] },
    { type: 'function_call', call_id: 'c1', name: 'list_nodes', arguments: '{}' },
    { type: 'function_call', call_id: 'c2', name: 'read_node', arguments: '{"id":"n1"}' },
    { type: 'function_call_output', call_id: 'c1', output: '[{"id":"n1"}]' },
    { type: 'function_call_output', call_id: 'c2', output: '' },
    { role: 'user', content: [{ type: 'input_text', text: '附图：' }, { type: 'input_image', image_url: png }, { type: 'input_image', image_url: 'https://x.test/a.png' }] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '有一张卡。' }] },
    { role: 'user', content: '再看看' },
    { type: 'function_call', call_id: 'c3', name: 'read_node', arguments: 'not json' },
    { type: 'function_call_output', call_id: 'ghost', output: '对不上号的结果' },
  ],
}) as { contents: Content[]; systemInstruction: { parts: Part[] }; tools: { functionDeclarations: Part[] }[]; toolConfig: unknown; generationConfig: Record<string, unknown> }

assert.match(String(body.systemInstruction.parts[0]!.text), /你是画布助手。[\s\S]*本轮只读不写。/, 'instructions 和 developer 并进 systemInstruction')
assert.deepEqual(body.generationConfig, { maxOutputTokens: 8000, thinkingConfig: { thinkingLevel: 'low' } }, '额度带上、minimal 翻成 low')
assert.equal(body.tools[0]!.functionDeclarations.length, 2, 'web_search 这类内置工具丢掉')
assert.deepEqual(body.tools[0]!.functionDeclarations[1], {
  name: 'read_node', description: '读一张卡',
  parametersJsonSchema: { type: 'object', properties: { id: { type: ['string', 'null'] } }, required: ['id'], additionalProperties: false },
}, 'strict 的 schema 原样走 parametersJsonSchema（type 数组、additionalProperties 实测收）')
assert.deepEqual(body.toolConfig, { functionCallingConfig: { mode: 'AUTO' } })

const roles = body.contents.map((m) => m.role)
assert.equal(roles[0], 'user', '开头是用户')
for (let i = 1; i < roles.length; i++) assert.notEqual(roles[i], roles[i - 1], `第 ${i} 条和前一条同角色：${roles.join(',')}`)
const [u1, m1, u2, m2, u3] = body.contents
assert.deepEqual(u1!.parts, [{ text: '画布上有什么？' }], '空文本不带、思考项丢掉')
assert.deepEqual(m1!.parts, [
  { functionCall: { id: 'c1', name: 'list_nodes', args: {} } },
  { functionCall: { id: 'c2', name: 'read_node', args: { id: 'n1' } } },
], '两个调用并在模型那一条里、带 id')
assert.deepEqual(u2!.parts.slice(0, 2), [
  { functionResponse: { id: 'c1', name: 'list_nodes', response: { result: '[{"id":"n1"}]' } } },
  { functionResponse: { id: 'c2', name: 'read_node', response: { result: '（空）' } } },
], '工具结果同 id、按 call_id 找回工具名、排最前，空结果给一句')
assert.deepEqual(u2!.parts.slice(2), [{ text: '附图：' }, { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }, { text: '［图：https://x.test/a.png］' }],
  'data: 图走 inlineData，网址图改成一句文字（Gemini 的 fileData 只收它自己的文件）')
assert.deepEqual(m2!.parts, [{ text: '有一张卡。' }])
assert.equal(u3!.parts[0]!.text, '再看看')
const last = body.contents.at(-2)!, tail = body.contents.at(-1)!
assert.deepEqual(last.parts, [{ functionCall: { id: 'c3', name: 'read_node', args: {} } }], '参数不是 JSON 就给空对象，不让整发 400')
assert.deepEqual(tail.parts, [
  { functionResponse: { id: 'c3', name: 'read_node', response: { result: '（没有结果）' } } },
  { text: '［工具结果 ghost］对不上号的结果' },
], '缺结果的调用补一条、对不上号的结果改文字')

const solo = toGeminiBody({ model: 'm', input: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '接着' }] }] }) as { contents: Content[]; generationConfig?: unknown; tools?: unknown }
assert.equal(solo.contents[0]!.role, 'user', '历史以模型开头时补一条用户')
assert.equal(solo.generationConfig, undefined, '没额度、没思考档就不带 generationConfig')
assert.equal(solo.tools, undefined)
assert.deepEqual((toGeminiBody({ model: 'm', reasoning: { effort: 'high' }, input: [] }) as { generationConfig?: unknown }).generationConfig, undefined, '别的思考档交给渠道默认')
assert.deepEqual((toGeminiBody({ model: 'm', tool_choice: 'required', tools: [{ type: 'function', name: 'a', parameters: {} }], input: [] }) as { toolConfig: unknown }).toolConfig, { functionCallingConfig: { mode: 'ANY' } })
assert.deepEqual((toGeminiBody({ model: 'm', tool_choice: { type: 'function', name: 'a' }, tools: [{ type: 'function', name: 'a', parameters: {} }], input: [] }) as { toolConfig: unknown }).toolConfig,
  { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['a'] } })
assert.match(geminiUrl('gemini-4-argon'), /\/v1beta\/models\/gemini-4-argon:streamGenerateContent\?alt=sse$/)
assert.doesNotMatch(geminiUrl('gemini-4-argon'), /\/v1\/v1beta/, 'Gemini 口挂在根上，不在 /v1 下')
assert.match(geminiUrl('gemini-4-argon', false), /:generateContent$/)

// ── 2. 收流 ─────────────────────────────────────────────────────────────────────
const sse = (events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
const deltas: string[] = []
// 11-02 实测的形状：一块一个完整的 functionCall（参数一次给全），用量每块都带、是累计数，最后一块带 finishReason
const raw = await collectGemini(sse([
  { candidates: [{ content: { role: 'model', parts: [{ text: '我去', thought: false }] } }], usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 2 } },
  { candidates: [{ content: { role: 'model', parts: [{ text: '查一下。' }] } }], usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 5 } },
  { candidates: [{ content: { role: 'model', parts: [{ text: '（思考）', thought: true }] } }] },
  { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'get_time', args: { tz: 'Asia/Shanghai' }, id: 'call_1' }, thoughtSignature: 'sig' }] } }] },
  { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'list_nodes' } }] } }] },
  { candidates: [{ content: { role: 'model', parts: [{ text: '' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 144, candidatesTokenCount: 42, thoughtsTokenCount: 16, cachedContentTokenCount: 100 } },
]), true, (d) => { if (d.kind === 'text') deltas.push(d.text) }) as {
  status: string; output: Part[]; output_text: string
  usage: { input_tokens: number; output_tokens: number; input_tokens_details: { cached_tokens: number }; output_tokens_details?: { reasoning_tokens: number } }
}
assert.equal(raw.status, 'completed')
const calls = raw.output.filter((o) => o.type === 'function_call')
assert.deepEqual(calls.slice(0, 1).map((o) => [o.call_id, o.name, o.arguments]), [['call_1', 'get_time', '{"tz":"Asia/Shanghai"}']], '整个 functionCall 一块到')
assert.equal(calls[1]!.name, 'list_nodes')
assert.match(String(calls[1]!.call_id), /^call_/, '没带 id 的自己起一个')
assert.equal(calls[1]!.arguments, '{}')
assert.equal(raw.output_text, '我去查一下。', '思考内容不进正文')
assert.equal(deltas.join(''), '我去查一下。', '正文一路往外递')
assert.deepEqual(raw.usage, { input_tokens: 144, output_tokens: 58, input_tokens_details: { cached_tokens: 100 }, output_tokens_details: { reasoning_tokens: 16 } },
  '用量取最后一份、思考按输出算')

const cut = await collectGemini(sse([
  { candidates: [{ content: { parts: [{ text: '写到一半' }] }, finishReason: 'MAX_TOKENS' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 9 } },
]), true) as { status: string; incomplete_details?: { reason: string } }
assert.equal(cut.status, 'incomplete')
assert.equal(cut.incomplete_details?.reason, 'max_output_tokens', '顶了上限交给 converse 那条「降档重发一次」')
const thinkOnly = await collectGemini(sse([{ candidates: [{ content: { parts: [{ text: '…', thought: true }] }, finishReason: 'MAX_TOKENS' }] }]), true) as { status: string; output: Part[] }
assert.equal(thinkOnly.status, 'incomplete', '只想了没出字就顶了额度：交「没答完」，不当空流重试')
assert.equal(thinkOnly.output.length, 0)

await assert.rejects(collectGemini(sse([{ candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }] }]), true),
  (e: unknown) => e instanceof LlmError && e.status === 400 && /SAFETY/.test(e.message + e.detail), '被安全策略拦下照原因报 400，不重试')
await assert.rejects(collectGemini(sse([{ error: { code: 503, message: 'The model is overloaded', status: 'UNAVAILABLE' } }]), true),
  (e: unknown) => e instanceof LlmError && e.status === 503, 'Gemini 的数字码照用')
await assert.rejects(collectGemini(sse([{ error: { code: 'x', message: 'quota', status: 'RESOURCE_EXHAUSTED' } }]), true),
  (e: unknown) => e instanceof LlmError && e.status === 429, 'RESOURCE_EXHAUSTED 归「忙」')
await assert.rejects(collectGemini(sse([{ candidates: [{ content: { parts: [] } }] }]), true),
  (e: unknown) => e instanceof LlmError && e.interrupted, '一个字没有、也没跑到结束：算断流')

const plain = await collectGemini(new Response(JSON.stringify({
  candidates: [{ content: { parts: [{ text: '好' }, { functionCall: { name: 'list_nodes', args: { a: 1 }, id: 't9' } }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 },
}), { headers: { 'content-type': 'application/json' } }), true) as { output: Part[]; usage: { input_tokens: number } }
assert.deepEqual(plain.output.map((o) => o.type), ['function_call', 'message'], '中转不走流也认')
assert.equal(plain.output[0]!.arguments, '{"a":1}')
assert.equal(plain.usage.input_tokens, 3)
const arr = await collectGemini(new Response(JSON.stringify([
  { candidates: [{ content: { parts: [{ text: '块' }] } }] },
  { candidates: [{ content: { parts: [{ text: '数组' }] }, finishReason: 'STOP' }] },
]), { headers: { 'content-type': 'application/json' } }), true) as { output_text: string }
assert.equal(arr.output_text, '块数组', '不加 alt=sse 回的块数组也认')

console.log('✓ Gemini 原生口：请求体翻译（交替 / 同 id 配对 / 半截历史 / 图片 / strict schema / 思考档）、收流（文字 / 整块调用 / 用量 / 截断 / 安全拦截 / 报错 / 非流 / 块数组）')
