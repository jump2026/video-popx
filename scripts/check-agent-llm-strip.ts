/**
 * 回传历史时删掉上游不认的栏（2026-10-20，gateway/llm.ts 的 stripInputFields / unknownInputField）。
 * 现场：高可用线路转到一家严格上游，回 400 `json: unknown field "logprobs"`，剧本会话两次「继续」都秒退。
 *
 *   node scripts/check-agent-llm-strip.ts
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-llmstrip-`)
const { stripInputFields, unknownInputField } = await import('../src/gateway/llm.ts')

// 10-20 线上原话（日志里是 JSON 正文，引号带反斜杠转义）
const real = '{"error":{"message":"The parameter `***.content` specified in the request are not valid: `json: unknown field \\"logprobs\\"`. Request id: 0217924893…","type":"BadRequest","param":"input.content","code":"InvalidParameter"}}'
assert.equal(unknownInputField(400, real), 'logprobs', '线上那句：认出 logprobs')
assert.equal(unknownInputField(400, 'json: unknown field "phase"'), 'phase', '不转义的写法也认')
assert.equal(unknownInputField(400, 'json: unknown field "content"'), null, '骨架栏不删')
assert.equal(unknownInputField(500, 'json: unknown field "phase"'), null, '只认 400')
assert.equal(unknownInputField(400, 'invalid reasoning_effort'), null)

const item = () => ({
  type: 'message', id: 'msg_1', role: 'assistant', phase: 'commentary', internal_chat_message_metadata_passthrough: { x: 1 }, status: 'completed',
  content: [{ type: 'output_text', text: '第1集单集大纲已经落盘。', annotations: [], logprobs: [] }],
})
const user = { role: 'user', content: [{ type: 'input_text', text: '继续' }] }
const b1: Record<string, unknown> = { model: 'm', input: [user, item()] }
stripInputFields(b1, new Set(['logprobs']))
const m1 = (b1.input as Record<string, unknown>[])[1]!
assert.equal('logprobs' in (m1.content as Record<string, unknown>[])[0]!, false, 'logprobs 删掉')
assert.equal(m1.phase, 'commentary', 'phase 没被点名就留着（真 OpenAI 那头有用）')
assert.deepEqual((b1.input as Record<string, unknown>[])[0], user, '用户那条原样')
const b2: Record<string, unknown> = { model: 'm', input: [user, item()] }
stripInputFields(b2, new Set(['logprobs', 'phase']))
const m2 = (b2.input as Record<string, unknown>[])[1]!
assert.equal('phase' in m2, false, '被点名之后 phase 也删')
assert.equal((m2.content as Record<string, unknown>[])[0]!.text, '第1集单集大纲已经落盘。', '正文一字不动')
const orig = item()
const b3: Record<string, unknown> = { input: [orig] }
stripInputFields(b3, new Set(['logprobs']))
assert.equal('logprobs' in orig.content[0]!, true, '不改调用方手里的原对象（历史还要存）')

console.log('✓ 回传历史删栏：线上那句认得、骨架栏不删、logprobs 一律删、phase 点名才删、正文和原对象不动')
