/**
 * 助手底座的第三条口：Anthropic 原生 /v1/messages（2026-10-14，接 claude-opus-5-5）。纯函数 + 构造的流，不联网、不花钱。
 *
 * 验三件事：
 * 1. toAnthropicBody 把一段真实形状的 Responses 历史翻对 —— 角色交替、工具配对、tool_result 排最前、
 *    半截历史（缺结果的 tool_use、对不上号的 tool_result）不让整发 400、缓存断点三处、图片、思考项丢掉；
 * 2. collectAnthropic 把流拼回 Responses 的形状 —— 参数分块拼、用量把缓存读写算进输入总数；
 * 3. 换口判据只认见过的那句。
 *
 *   node --env-file-if-exists=.env scripts/check-agent-anthropic-wire.ts
 */
import assert from 'node:assert/strict'
import { chatToolsRefused, collectAnthropic, endpointRefused, LlmError, toAnthropicBody } from '../src/gateway/llm.ts'

type Block = Record<string, unknown>
type Msg = { role: string; content: Block[] }

// ── 1. 请求体翻译 ───────────────────────────────────────────────────────────────
const png = 'data:image/png;base64,iVBORw0KGgo='
const body = toAnthropicBody({
  model: 'claude-opus-5-5',
  instructions: '你是画布助手。',
  max_output_tokens: 8000,
  reasoning: { effort: 'low' },
  tool_choice: 'auto',
  tools: [
    { type: 'function', name: 'list_nodes', description: '列节点', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false }, strict: true },
    { type: 'function', name: 'read_node', description: '读一张卡', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false }, strict: true },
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
}) as { model: string; max_tokens: number; system: Block[]; messages: Msg[]; tools: Block[]; tool_choice: Block; reasoning?: unknown }

assert.equal(body.max_tokens, 8000)
assert.equal(body.reasoning, undefined, '思考档不带过去')
assert.match(String(body.system[0].text), /你是画布助手。[\s\S]*本轮只读不写。/, 'instructions 和 developer 并进 system')
assert.deepEqual(body.system[0].cache_control, { type: 'ephemeral' })
assert.equal(body.tools.length, 2, 'web_search 这类内置工具丢掉')
assert.deepEqual(body.tools[0], { name: 'list_nodes', description: '列节点', input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } }, 'strict 不带、parameters 改名 input_schema')
assert.deepEqual(body.tools[1].cache_control, { type: 'ephemeral' }, '工具表末尾一个缓存断点')
assert.deepEqual(body.tool_choice, { type: 'auto' })

const roles = body.messages.map((m) => m.role)
assert.equal(roles[0], 'user', '开头是用户')
for (let i = 1; i < roles.length; i++) assert.notEqual(roles[i], roles[i - 1], `第 ${i} 条和前一条同角色：${roles.join(',')}`)
const [u1, a1, u2, a2, u3, a3, u4] = body.messages
assert.deepEqual(u1.content, [{ type: 'text', text: '画布上有什么？' }], '空文本块不带')
assert.deepEqual(a1.content.map((b) => [b.type, b.id, JSON.stringify(b.input)]), [['tool_use', 'c1', '{}'], ['tool_use', 'c2', '{"id":"n1"}']], '连着的工具调用并进一条助手消息，参数解析成对象')
assert.deepEqual(u2.content.map((b) => b.type), ['tool_result', 'tool_result', 'text', 'image', 'image'], '工具结果在前、附图跟在同一条用户消息里')
assert.equal(u2.content[1].content, '（空）', '空结果不留空串')
assert.deepEqual(u2.content[3].source, { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' })
assert.deepEqual(u2.content[4].source, { type: 'url', url: 'https://x.test/a.png' })
assert.deepEqual(a2.content, [{ type: 'text', text: '有一张卡。' }])
assert.deepEqual(u3.content, [{ type: 'text', text: '再看看' }])
assert.deepEqual(a3.content.map((b) => [b.type, b.id, JSON.stringify(b.input)]), [['tool_use', 'c3', '{}']], '参数不是 JSON 的落成空对象')
assert.equal(u4.content[0].type, 'tool_result', '缺结果的 tool_use 补一块')
assert.equal(u4.content[0].tool_use_id, 'c3')
assert.match(String(u4.content[1].text), /^［工具结果 ghost］对不上号的结果/, '对不上号的 tool_result 改成文字')
assert.deepEqual(u4.content.at(-1)!.cache_control, { type: 'ephemeral' }, '最后一条消息末尾一个缓存断点')
assert.equal(JSON.stringify(body).includes('reasoning'), false)

// tool_choice 的几种写法 / 没工具不带 tool_choice / 开头是助手要补一条用户
assert.deepEqual((toAnthropicBody({ model: 'm', tools: [{ type: 'function', name: 'a', parameters: { type: 'object' } }], tool_choice: 'required', input: [] }) as { tool_choice: unknown }).tool_choice, { type: 'any' })
assert.deepEqual((toAnthropicBody({ model: 'm', tools: [{ type: 'function', name: 'a', parameters: { type: 'object' } }], tool_choice: { type: 'function', name: 'a' }, input: [] }) as { tool_choice: unknown }).tool_choice, { type: 'tool', name: 'a' })
const bare = toAnthropicBody({ model: 'm', input: [{ role: 'assistant', content: '我先说' }] }) as { tool_choice?: unknown; tools?: unknown; messages: Msg[]; max_tokens: number }
assert.equal(bare.tool_choice, undefined)
assert.equal(bare.tools, undefined)
assert.equal(bare.messages[0].role, 'user')
assert.equal(bare.max_tokens, 4096, 'max_tokens 必填，没给就用默认')

// ── 2. 收流 ─────────────────────────────────────────────────────────────────────
const sse = (events: Record<string, unknown>[]) => new Response(
  events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''),
  { headers: { 'content-type': 'text/event-stream' } },
)
const deltas: string[] = []
const raw = await collectAnthropic(sse([
  { type: 'message_start', message: { id: 'msg_1', usage: { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50, output_tokens: 1 } } },
  { type: 'ping' },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '我去' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '查一下。' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_node', input: {} } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"id":' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"n1"}' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_2', name: 'list_nodes', input: {} } },
  { type: 'content_block_stop', index: 2 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 42 } },
  { type: 'message_stop' },
]), true, (d) => { if (d.kind === 'text') deltas.push(d.text) }) as {
  status: string; output: Block[]; output_text: string
  usage: { input_tokens: number; output_tokens: number; input_tokens_details: { cached_tokens: number; cache_write_tokens: number } }
}
assert.equal(raw.status, 'completed', 'stop_reason=tool_use 是正常结束')
assert.deepEqual(raw.output.filter((o) => o.type === 'function_call').map((o) => [o.call_id, o.name, o.arguments]),
  [['toolu_1', 'read_node', '{"id":"n1"}'], ['toolu_2', 'list_nodes', '{}']], '参数按块拼、没参数的给 {}')
assert.equal(raw.output_text, '我去查一下。')
assert.equal(deltas.join(''), '我去查一下。', '正文一路往外递')
assert.deepEqual(raw.usage, { input_tokens: 1060, output_tokens: 42, input_tokens_details: { cached_tokens: 1000, cache_write_tokens: 50 } },
  '输入总数 = 未命中 + 缓存读 + 缓存写')

const cut = await collectAnthropic(sse([
  { type: 'message_start', message: { usage: { input_tokens: 5 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '写到一半' } },
  { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 9 } },
  { type: 'message_stop' },
]), true) as { status: string; incomplete_details?: { reason: string } }
assert.equal(cut.status, 'incomplete')
assert.equal(cut.incomplete_details?.reason, 'max_output_tokens', '顶了上限交给 converse 那条「降档重发一次」')

await assert.rejects(collectAnthropic(sse([
  { type: 'message_start', message: { usage: { input_tokens: 5 } } },
  { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
]), true), (e: unknown) => e instanceof LlmError && e.status === 429, '流里的 overloaded_error 归「忙」')
await assert.rejects(collectAnthropic(sse([
  { type: 'message_start', message: { usage: { input_tokens: 5 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '断' } },
]), true), (e: unknown) => e instanceof LlmError && e.interrupted && e.spent === true, '没跑到终止事件算断流、记作烧过')

const plain = await collectAnthropic(new Response(JSON.stringify({
  content: [{ type: 'text', text: '好' }, { type: 'tool_use', id: 't9', name: 'list_nodes', input: { a: 1 } }],
  stop_reason: 'tool_use', usage: { input_tokens: 3, output_tokens: 4 },
}), { headers: { 'content-type': 'application/json' } }), true) as { output: Block[]; usage: { input_tokens: number } }
assert.deepEqual(plain.output.map((o) => o.type), ['function_call', 'message'], '中转不走流也认')
assert.equal(plain.output[0].arguments, '{"a":1}')
assert.equal(plain.usage.input_tokens, 3)

// 文字在块开始就一次给全（没有 text_delta）也要收
const early = await collectAnthropic(sse([
  { type: 'message_start', message: { usage: { input_tokens: 5 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '红色 蓝色' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } },
  { type: 'message_stop' },
]), true) as { output_text: string }
assert.equal(early.output_text, '红色 蓝色')

// 10-14 实测：只有空的 thinking 块、额度被思考吃光 → 交「没答完」，不当空流重试
const thinkOnly = await collectAnthropic(sse([
  { type: 'message_start', message: { usage: { input_tokens: 39, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'ping' },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: '' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
  { type: 'message_stop' },
]), true) as { status: string; output: Block[] }
assert.equal(thinkOnly.status, 'incomplete')
assert.equal(thinkOnly.output.length, 0)

// minimal 档 → 关思考；别的档交给渠道默认
assert.deepEqual((toAnthropicBody({ model: 'm', reasoning: { effort: 'minimal' }, input: [] }) as { thinking?: unknown }).thinking, { type: 'disabled' })
assert.equal((toAnthropicBody({ model: 'm', reasoning: { effort: 'low' }, input: [] }) as { thinking?: unknown }).thinking, undefined)

// ── 3. 换口判据 ─────────────────────────────────────────────────────────────────
const seen = "tools.0: Input tag 'function' found using 'type' does not match any of the expected tags: 'advisor_20260301', 'bash_20250124', 'browser_toolset_20260801'"
assert.ok(chatToolsRefused(400, seen), '10-14 亲眼见过的那句 → 换 Anthropic 原生口')
assert.ok(!chatToolsRefused(400, 'Invalid schema for function list_nodes'), '别的 400 不换')
assert.ok(!chatToolsRefused(503, seen), '只认 400')
assert.ok(endpointRefused(400, '请求体不是合法的 JSON: missing field `messages` at line 1 column 112873'), '/responses 缺 messages 照旧换 chat')

console.log('✓ Anthropic 原生口：请求体翻译（交替 / 配对 / 半截历史 / 缓存断点 / 图片）、收流（分块参数 / 缓存用量 / 截断 / 报错 / 非流）、换口判据')
