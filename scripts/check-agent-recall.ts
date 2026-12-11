/**
 * recall_memory 的纯数据部分（src/domain/agent-recall.ts）：不碰库、不联网、不花钱。
 *
 * 为什么有这份（2026-10-12）：有一次剧本原句全在被折叠的「读文件」工具结果里，
 * search_conversation 只查消息 text 栏（工具行只存开头几百字），搜不到。recall_memory 补上这一块，
 * 这里守住三件事：工具结果全文搜得到、文件给得出行号、模型编出来的证据编号不认。
 *
 *   node scripts/check-agent-recall.ts
 */
import { strict as assert } from 'node:assert'
import { evidenceBlock, fileDocs, messageDocs, parseJsonObject, resolveRecall, searchDocs, termsFromGoal } from '../src/domain/agent-recall.ts'

const longScript = '第2集 第一把牌\n' + '△ 光散开。\n'.repeat(80) + '阿蘅：铃给你。我欠你一条命。\n△ 无七低头看铜铃。'
const msgs = [
  { role: 'user', seq: 1, folded: 1, text: '开始做前 2 集', items: '[]' },
  // 工具行：text 只存开头，全文在 items 里 —— 剧本原句常躺在这种地方
  { role: 'tool', seq: 2, folded: 1, text: 'read_file → {"路径":"script/EP002.md","正文":"第2集 第一把牌…', items: JSON.stringify([{ type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ 正文: longScript }) }]) },
  { role: 'tool', seq: 3, folded: 0, text: 'recall_memory → {"summary":"铃给你"}', items: '[]' },
  { role: 'summary', seq: 4, folded: 0, text: '［之前对话的摘要］阿蘅送铃', items: '[]' },
]
const docs = [...messageDocs(msgs), ...fileDocs([{ path: 'story_boards/样片/board_01.md', content: '# 分镜\n\n## 分镜 13\n- 原文片段：\n阿蘅：铃给你。我欠你一条命。\n' }])]
assert.ok(!docs.some((d) => d.ref === '#3'), '检索自己的回显不收进来，免得自己搜到自己')
const hits = searchDocs(docs, ['我欠你一条命', '铃给你'])
assert.ok(hits.some((h) => h.ref === '#2' && h.snippet.includes('我欠你一条命')), '被折叠的读文件结果，全文里的台词搜得到')
const fileHit = hits.find((h) => h.kind === 'file')
assert.equal(fileHit?.line, 5, '文件命中给的是命中那一处所在的行号')
assert.equal(hits[0]?.kind, 'file', '同分时当前文件排在会话记录前面')
assert.ok(hits.every((h, i) => h.id === `e${i + 1}`), '证据按 e1、e2… 编号')
assert.ok(evidenceBlock(hits).includes('[e1] 文件 story_boards/样片/board_01.md 第 5 行'))

const resolved = resolveRecall({
  status: 'found', summary: '阿蘅的台词是「铃给你。我欠你一条命。」',
  items: [
    { topic: '阿蘅的台词', content: '铃给你。我欠你一条命。', state: 'confirmed', evidence: ['e1', 'e2'] },
    { topic: '编出来的', content: '小弟弟，姐姐帮你', state: 'confirmed', evidence: ['e99'] },
  ],
  missing: '', conflicts: [],
}, hits)
assert.equal(resolved.items[0]!.state, 'confirmed')
assert.ok(resolved.items[0]!.出处.length === 2 && resolved.items[0]!.出处.every((r) => r.已核对))
assert.equal(resolved.items[1]!.state, 'uncertain', '证据编号对不上（模型编的）就降成 uncertain，出处为空')
assert.equal(resolved.items[1]!.出处.length, 0)

assert.deepEqual(termsFromGoal('查「铃给你」那句是谁说的').slice(0, 1), ['铃给你'], '引号里的原样片段优先当检索词')
assert.deepEqual(parseJsonObject('好的：{"terms":["阿蘅"]} 完'), { terms: ['阿蘅'] })
assert.equal(parseJsonObject('没有 JSON'), null)
assert.equal(searchDocs(docs, ['x']).length, 0, '一个字的词不搜')

console.log('✓ recall_memory：折叠掉的工具结果全文搜得到、文件给行号、编出来的证据不认')
