/**
 * Agent 工具的 schema 闸。**每轮跟另外两个闸一起跑。**
 *
 * 为什么要有它：2026-08-15 整个 Agent 一句话都跑不起来，根因是
 * `list_playbooks` 的 `required` 里漏了一个 `id`。中转（上游 OpenAI）回的是
 *
 *   Invalid schema for function 'list_playbooks': In context=(), 'required' is required
 *   to be supplied and to be an array including every key in properties. Missing 'id'.
 *
 * 这件事有三个特别难查的地方，所以必须挡在提交之前：
 *
 * 1. **strict 是整包一起校的** —— 十三件工具里坏一件，整次请求被拒。
 *    表现出来是「模型什么都做不了」，不是「某个工具不好用」。
 * 2. `tsc` 拦不住 —— schema 是运行时数据，类型上完全合法。
 * 3. 单元测也未必拦得住 —— 只有真发一次带全部工具的请求才会暴露。
 *
 * strict 模式的三条硬规矩（OpenAI 的结构化输出/函数调用文档）：
 *   · `required` 必须包含 `properties` 里的**每一个**键
 *   · 可选参数的写法是 `type: ['string', 'null']`，然后**照样进 required**
 *   · 对象必须写 `additionalProperties: false`
 *
 * 我们的 `converse()` 默认 `strict: true`（`t.strict ?? true`），所以这三条对 strict 工具成立。
 * 明确写了 `strict:false` 的工具跳过这组三条；apply_ops 的 GraphOp/params 是动态联合，
 * 非 strict 才能直接传对象，避免把长提示词再套一层 JSON 字符串。
 */
// 必须排在 agent.ts 前面：ESM 按声明顺序求值，而 agent.ts 会连带打开数据库。
import './gate-env.ts'
import { AGENT_TOOLS } from '../src/domain/agent.ts'
import { PLAYBOOKS } from '../src/domain/playbooks.ts'
import { SCREENPLAY_TOOLS } from '../src/domain/screenplay-agent.ts'
import { directorTools } from '../src/domain/director-agent.ts'

interface Schema {
  type?: unknown
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: unknown
  items?: Schema
}

const problems: string[] = []

/** 递归查一个对象节点。`where` 是给人看的路径，报错要能指到具体哪一层 */
function walk(node: Schema, where: string): void {
  if (!node || typeof node !== 'object') return
  // Strict schemas may make an object nullable with `type: ['object', 'null']`.
  // Treat that union as an object here; otherwise a missing nested
  // `additionalProperties: false` slips through the preflight and the relay
  // rejects the entire tool bundle at runtime.
  const isObject = (Array.isArray(node.type) ? node.type.includes('object') : node.type === 'object') || !!node.properties
  if (isObject) {
    const props = Object.keys(node.properties ?? {})
    const req = node.required ?? []
    const missing = props.filter((k) => !req.includes(k))
    const extra = req.filter((k) => !props.includes(k))
    if (missing.length) problems.push(`${where}: required 少了 ${missing.join(', ')}`)
    if (extra.length) problems.push(`${where}: required 里有 properties 中不存在的键 ${extra.join(', ')}`)
    if (node.additionalProperties !== false) problems.push(`${where}: 缺 additionalProperties: false`)
    for (const [k, v] of Object.entries(node.properties ?? {})) walk(v, `${where}.${k}`)
  }
  // 数组的 items 里也可能藏着对象（比如 apply_ops 的 op 列表）
  if (node.items) walk(node.items, `${where}[]`)
}

for (const t of AGENT_TOOLS) if (t.strict !== false) walk(t.parameters as Schema, t.name)
// 剧本创作是另一张工具表（另一个 agent，2026-09-27），同样整包 strict 发出去，一件坏整场对话跑不起来
for (const t of SCREENPLAY_TOOLS) if (t.strict !== false) walk(t.parameters as Schema, '剧本创作.' + t.name)
// 导演分镜同理（2026-09-27）：一张小表，借来的三件在上面已经校过，这里整张再校一遍不碍事
const DIRECTOR = directorTools()
for (const t of DIRECTOR) if (t.strict !== false) walk(t.parameters as Schema, '导演分镜.' + t.name)
if (new Set(DIRECTOR.map((t) => t.name)).size !== DIRECTOR.length) problems.push('导演分镜: 工具表里有重名')

/*
 * 顺带把**玩法提示词里的 Markdown** 一起挡了（2026-08-31 加）。
 *
 * 跟 schema 那件事挂在同一道闸上，是因为它们是同一种毛病：
 * 运行时数据、`tsc` 看不见、屏幕上看着完全正常、代价要等到花钱之后才显形。
 *
 * 现场：用户 2026-08-31 那张九宫格卡的提示词里躺着「九格拍的是 **同一个瞬间**」——
 * `promptMode: 'manual'` 是**原样**送出去的，收件人是 gpt-image-2 不是聊天窗，
 * 星号要么当噪声要么被当成字面要求。而提示词框把它渲染成粗体，
 * 看上去恰恰像「这里特意标了重点」，肉眼永远查不出来。
 */
for (const p of PLAYBOOKS) {
  for (const [k, v] of [['prompt', p.prompt], ['promptNoRef', p.promptNoRef]] as const) {
    const hit = String(v ?? '').match(/\*\*[^*]+\*\*|__[^_]+__|`[^`]+`/g)
    if (hit) problems.push(`玩法 ${p.id}.${k}: 提示词里有 Markdown 记号 ${hit.join(' / ')} —— 这段是原样送给出图模型的`)
  }
}

if (problems.length) {
  console.error(`✗ Agent 工具 schema 有 ${problems.length} 处不合 strict 规矩：\n`)
  for (const p of problems) console.error('   ' + p)
  console.error(`
strict 是整包一起校的 —— 上面任意一处没改，`
    + `模型收到的是「整次请求被拒」，界面上看着像它什么都不会干。
可选参数的正确写法：type: ['string', 'null'] + 照样写进 required（参考 read_edges 的 nodeId）。`)
  process.exit(1)
}

console.log(`✓ ${AGENT_TOOLS.filter((t) => t.strict !== false).length} 件 strict 工具 schema 合规；`
  + `${AGENT_TOOLS.filter((t) => t.strict === false).length} 件动态工具明确走非 strict；`
  + `剧本创作 ${SCREENPLAY_TOOLS.length} 件、导演分镜 ${DIRECTOR.length} 件合规`)
