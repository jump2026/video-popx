/** 工作区文件 @ 引用回归：同版本复用，内容变化或上下文压缩后重读。 */
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import {
  activeAgentFileReferenceVersions, agentFileReferenceVersion, decodeAgentFileReference,
  encodeAgentFileReference, type StoredAgentMessageLike,
} from '../src/domain/agent-history.ts'
import { AgentRunRegistry } from '../src/domain/agent-run.ts'

const path = 'story_boards/船长.md'
const v1 = agentFileReferenceVersion('第一版正文')
const v1Again = agentFileReferenceVersion('第一版正文')
const v2 = agentFileReferenceVersion('第二版正文')
assert.equal(v1, v1Again, '内容相同必须得到同一指纹')
assert.notEqual(v1, v2, '正文变了必须换指纹')

const marker = encodeAgentFileReference(path, v1)
assert.deepEqual(decodeAgentFileReference(marker), { path, version: v1 })
assert.equal(decodeAgentFileReference('read_file → {}'), null)

const row = (folded: number): StoredAgentMessageLike => ({
  role: 'tool', folded, text: marker, items: '[]',
})
assert.equal(activeAgentFileReferenceVersions([row(0)]).get(path), v1,
  '未折叠标记说明全文仍在模型上下文，可复用')
assert.equal(activeAgentFileReferenceVersions([row(1)]).has(path), false,
  '标记被压缩折叠后必须视为正文已离开上下文')
assert.equal(activeAgentFileReferenceVersions([{ ...row(0), role: 'user' }]).has(path), false,
  '用户不能靠伪造标记让服务端跳过正文读取')
assert.notEqual(activeAgentFileReferenceVersions([row(0)]).get(path), v2,
  '文件当前指纹变化时不能误复用旧正文')

// 跑动中转向的新一轮也必须保住文件路径，不能只保住文字和 Skill。
const runs = new AgentRunRegistry(1000)
const old = runs.start('s')!
assert.equal(runs.interject('s', { id: 'turn-file', text: '看这个', skillIds: [], fileRefs: [path] }), 'ok')
assert.deepEqual(runs.finish('s', old)?.next?.steer.fileRefs, [path])

const canvas = readFileSync('src/web/canvas.ts', 'utf8')
assert.match(canvas, /data-file/)
assert.match(canvas, /fileRefs: c.fileRefs/)
assert.match(canvas, /agtFilePaths = it.files/)
const server = readFileSync('src/server.ts', 'utf8')
assert.match(server, /fileRefsOf\(b\.fileRefs\)/)
const agent = readFileSync('src/domain/agent.ts', 'utf8')
assert.match(agent, /expandFileReferences\(ctx, \[\.\.\.turnFileRefs\]\)/,
  '任务中途压缩后必须把这一趟仍在引用的文件重新注入')
assert.match(server, /fileRefs = finished\.next\.steer\.fileRefs/,
  '立即转向的新执行必须带着原消息的文件引用接棒')

console.log('✓ 工作区文件 @ 引用：同版本复用，改版/压缩后重读，即时转向不丢引用')
