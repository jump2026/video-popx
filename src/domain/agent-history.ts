/**
 * Agent 历史的纯数据闸。单独放文件是为了能拿故障现场形状做无数据库回归。
 */

import { createHash } from 'node:crypto'

export interface StoredAgentMessageLike {
  role: string
  folded: number
  text: string
  items: string
  seq?: number
}

/**
 * 压缩之后**原样带回这条会话的第一条用户消息**（2026-10-12 补）。
 * 用户开工那一句往往就带着剧本、片长、画幅这些硬要求，
 * 摘要转述一遍就会走样；有一次豆包压了三次之后，剧本原句一句都不剩。
 *
 * 上限是我们自己定的。首条要是一整部剧本（几万字），
 * 每次压缩都压不掉它，压缩会一轮接一轮白跑 —— 所以超过就截头，并给序号让它回读剩下的。
 */
export const FIRST_MESSAGE_KEEP_CHARS = 20_000

/** 一行用户消息模型当时看到的正文：items 里的 input_text 优先（库里的 text 只给人看），没有再退回 text */
function userMessageBody(m: StoredAgentMessageLike): string {
  try {
    const list = JSON.parse(m.items || '[]') as { content?: { type?: string; text?: unknown }[] }[]
    const text = list.flatMap((it) => (Array.isArray(it.content) ? it.content : []))
      .filter((c) => c?.type === 'input_text' && typeof c.text === 'string')
      .map((c) => c.text as string).join('\n')
    if (text.trim()) return text
  } catch { /* 坏 JSON 退回 text */ }
  return m.text
}

/** 第一条用户消息已经被摘要吃掉时，回放要补的那一条；没被吃掉（或根本没有）就是 null */
export function firstUserMessageCarry(messages: StoredAgentMessageLike[]): string | null {
  const first = messages.find((m) => m.role === 'user')
  if (!first || !first.folded) return null
  const body = userMessageBody(first).trim()
  if (!body) return null
  const at = first.seq ? `#${first.seq}` : ''
  const head = `［系统·这条会话的第一条用户消息${at ? '（' + at + '）' : ''}，上下文压缩后原样保留，不是新的要求］\n`
  if (body.length <= FIRST_MESSAGE_KEEP_CHARS) return head + body
  return head + body.slice(0, FIRST_MESSAGE_KEEP_CHARS)
    + `\n［后面还有 ${body.length - FIRST_MESSAGE_KEEP_CHARS} 字没放进来；要原文用 read_conversation 回读${at ? ' ' + at : ''}，从第 ${FIRST_MESSAGE_KEEP_CHARS} 字往后读］`
}

/**
 * 用户在输入框里 @ 工作区文件时，正文作为一条普通 Responses input 落进历史；
 * 这枚只存在于本地消息 `text` 的标记负责回答“当前未折叠上下文里是哪一版”。
 *
 * 不把元数据塞进 Responses item：未知字段会被不同上游用不同方式拒绝。标记行本身
 * 不送模型，真正送的是同一行 `items` 里的标准 user/input_text。
 */
const AGENT_FILE_REF_PREFIX = '［工作区文件引用］'

export interface AgentFileReferenceMark {
  path: string
  version: string
}

/** 内容相同就是同一版；不能只看 updatedAt，同一毫秒内连续覆写也必须分得开。 */
export function agentFileReferenceVersion(content: string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 24)
}

export function encodeAgentFileReference(path: string, version: string): string {
  return AGENT_FILE_REF_PREFIX + JSON.stringify({ path, version })
}

export function decodeAgentFileReference(text: string): AgentFileReferenceMark | null {
  if (!text.startsWith(AGENT_FILE_REF_PREFIX)) return null
  try {
    const raw = JSON.parse(text.slice(AGENT_FILE_REF_PREFIX.length)) as Record<string, unknown>
    return typeof raw.path === 'string' && raw.path && typeof raw.version === 'string' && raw.version
      ? { path: raw.path, version: raw.version }
      : null
  } catch {
    return null
  }
}

/**
 * 只认未折叠标记。摘要一旦把那一段吃掉，模型手里已经没有原文，下一次 @ 必须重读；
 * 文件内容变过则 version 对不上，也必须重读。
 */
export function activeAgentFileReferenceVersions(
  messages: readonly Pick<StoredAgentMessageLike, 'role' | 'folded' | 'text'>[],
): Map<string, string> {
  const out = new Map<string, string>()
  for (const message of messages) {
    // 用户正文可能刚好长得像标记；只有我们自己写下的 tool 行有资格证明全文进过上下文。
    if (message.folded || message.role !== 'tool') continue
    const mark = decodeAgentFileReference(message.text)
    if (mark) out.set(mark.path, mark.version)
  }
  return out
}

/**
 * status='running' 跨重启留下来时，要不要真的再唤醒模型。
 *
 * 最后一条 assistant 没有工具调用，说明模型已经把最终答复落库，只差状态从 running
 * 改回 idle；这时再问一次会凭空多说一轮。其余形状（user、tool、未完成 call）都需要续跑。
 */
export function agentHistoryNeedsContinuation(messages: StoredAgentMessageLike[]): boolean {
  const last = messages.at(-1)
  if (!last || last.role !== 'assistant') return true
  try {
    const items = JSON.parse(last.items || '[]') as Record<string, unknown>[]
    return items.some((item) => item.type === 'function_call')
  } catch {
    // 脏历史交给 rebuildAgentInput 的保险处理；启动扫描本身不能被一条坏 JSON 拖死。
    return true
  }
}

/**
 * 找「该被摘要吃掉的前缀」。切点只能落在 user / summary 之前：
 * assistant 行里存 function_call，紧随的 tool 行存 function_call_output，按固定条数生切会拆散二者。
 *
 * 优先在名义保留区里向后找最近的新回合；确认卡恢复等没有新 user 的形状再向前找。
 */
export function compactablePrefix<T extends Pick<StoredAgentMessageLike, 'role'>>(all: T[], keep: number): T[] {
  const nominal = Math.max(0, all.length - Math.max(2, keep))
  const boundary = (m: T) => m.role === 'user' || m.role === 'summary'
  let keepFrom = all.findIndex((m, i) => i >= nominal && boundary(m))
  if (keepFrom < 0) {
    for (let i = nominal - 1; i >= 0; i--) {
      if (boundary(all[i])) {
        keepFrom = i
        break
      }
    }
  }
  return keepFrom > 0 ? all.slice(0, keepFrom) : []
}

/**
 * 存量历史里那些**我们自己捏出来的** assistant 项，补一个 `status`。
 *
 * 为什么必须在回放这一侧兜底，而不是只改写的那一头（`agent.ts` 的轮数上限那条）：
 * 坏项已经**落库**了，改代码救不了任何一条老会话 —— 而那条会话的每一发都要重放它，
 * 于是它一直坏到用户换个会话为止。这儿补一手，老会话下一句话就活。
 *
 * 判据窄到只补「`type:'message'` 且没有 `status`」：doubao 的 /responses 对这一项
 * 强制要求 `status`，缺了整包 400 `MissingParameter param=input.status`，
 * 而 gpt-5.6-sol 不要求 —— 所以这是一条**只在换底座之后才暴露**的旧账。
 * 模型自己吐回来的项本来就带 `status:'completed'`，走到这儿是无操作。
 *
 * 不动别的类型：`function_call` / `function_call_output` 实测不需要（2026-08-31 对照实验），
 * 而给不需要的项塞字段是另一种猜。
 */
function withStatus(item: Record<string, unknown>): Record<string, unknown> {
  return item.type === 'message' && item.status === undefined
    ? { ...item, status: 'completed' }
    : item
}

/**
 * 「发出去了、没留下结果」的那一步，回放时补给模型的结果。
 *
 * 抄 Codex 的做法（codex-rs 重放历史时给缺结果的调用合成一条 aborted 输出）：
 * 原来这一步整条丢掉，模型下一轮**看不见自己发过它** —— 跨一轮以后，执行层那道
 * 「同一条指令里禁止换调用 ID 重试」的闸就不在了（它按本轮 executionId 圈范围），
 * 剩下能拦住重发的只有模型自己知道「这一步悬着」。
 *
 * 措辞刻意不判它跑没跑：部署重启时可能已经下单，也可能根本没开始。
 * 键名用 `出错了`，和执行层的「结果尚未确认」同一个形状，模型已经学过怎么对待它。
 * 只在回放时合成、**不落库**：同一份历史每次重建都一字不差，不打坏前缀缓存。
 */
export const INTERRUPTED_CALL_OUTPUT = JSON.stringify({
  出错了: '这一步发出后没有留下结果（服务中断或本轮被停下），结果未确认：可能没执行，也可能已经执行或已经下单。'
    + '读取类的重新读一次即可；写入和生成类的禁止直接重发，先用读取工具核对画布、任务台账和生成记录，确认没做过再做。',
  结果未确认: true,
})

/**
 * 系统只送一次的规则（做片编排全文、导演 Skill 规则）落库那一行的 `text` 开头（agent.ts 的 onceBlocks，2026-10-17）。
 * 以「［系统］」起头：回放给人看的历史里整行藏掉（server.ts 那段 flatMap），模型看的是同一行 items 里的全文。
 */
export const SYSTEM_ONCE_PREFIX = '［系统］已送入'

/**
 * 重建时把**紧跟在用户消息后面**的「只送一次」规则行挪到这句话前面。
 *
 * 落库顺序是「用户这句 → 规则」：规则要等压缩判完才知道该不该送，而用户这句一进来就记下了。
 * 这一发请求里用户原话又排在最后（agent.ts 的 takeTurnUser，10-15 那条），规则在它前面。
 * 不挪的话下一发重建出来是「这句 → 规则」，跟上一发「规则 → 这句」对不上，前缀缓存从这儿断，
 * 上一轮的内容和规则全文又要按原价重读 —— 那正是「只送一次」要省的钱。
 * 中间只能隔着折叠掉的行、不进上下文的状态行（items 为空）；隔着别的输入（摘要、工具结果、图纸任务书）就不挪：
 * 那几种场景这一发本来就没把原话挪到最后，两边顺序一致。
 */
export function hoistSystemOnce<T extends StoredAgentMessageLike>(messages: readonly T[]): T[] {
  const silent = (m: T) => {
    if (m.folded) return true
    if (m.role !== 'tool') return false
    try { return !(JSON.parse(m.items || '[]') as unknown[]).length } catch { return false }
  }
  const out: T[] = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!
    if (m.role !== 'user' || m.folded) { out.push(m); continue }
    const lifted: T[] = []
    const kept: T[] = []
    let j = i + 1
    for (; j < messages.length; j++) {
      const n = messages[j]!
      if (n.role === 'tool' && !n.folded && n.text.startsWith(SYSTEM_ONCE_PREFIX)) lifted.push(n)
      else if (silent(n)) kept.push(n)
      else break
    }
    out.push(...lifted, m, ...kept)
    i = j - 1
  }
  return out
}

/**
 * 重建时把**当前那份摘要**挪到它保留下来的那段尾巴最前面（2026-10-18）：
 * 顺序是「系统提示 → 第一条用户消息 → [compact_summary] → 触发压缩的那条用户消息 → 之后几轮」。
 *
 * 落库顺序是「切点之后留下的那几行（多半就是用户刚说的这句）→ 摘要」：压缩要等这句进来、算完用量才判，
 * 摘要只能后写。不挪的话模型读到的是「这句 → 六千字摘要 → 规则 → 状态快照」，他这句被压在最前面，
 * 和 10-15 那次「把状态快照当成这一轮的话」是同一个形状（10-01 以来 114 次压缩里 33 次是用户刚说完就压）。
 * 挪完是「摘要 → 这句 → 之后」，takeTurnUser 还能照常把这句拿到最后。
 *
 * 只挪没折叠的最后一份摘要；更早的摘要已经被它吃掉（folded）。摘要前面没有没折叠的行就是无操作。
 * **要在 hoistSystemOnce 之前做**：不然「只送一次」的规则行被摘要隔开，挪不到用户这句前面。
 */
export function hoistSummary<T extends StoredAgentMessageLike>(messages: readonly T[]): T[] {
  let s = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'summary' && !messages[i]!.folded) { s = i; break }
  }
  if (s < 0) return [...messages]
  const first = messages.findIndex((m, i) => i < s && !m.folded)
  if (first < 0) return [...messages]
  return [...messages.slice(0, first), messages[s]!, ...messages.slice(first, s), ...messages.slice(s + 1)]
}

/** 送给模型之前的排序：摘要归位，再把只送一次的规则挪到用户原话前面。主请求和压缩那一发共用，前缀才对得上 */
export function historyOrder<T extends StoredAgentMessageLike>(messages: readonly T[]): T[] {
  return hoistSystemOnce(hoistSummary(messages))
}

/**
 * 把存量消息还原成 Responses input，并处理历史脏数据里配不成对的工具项。
 *
 * 两种坏法都发生过：旧压缩留下「只有结果没有调用」，部署重启留下「只有调用没有结果」。
 * Responses 两种都会整包 400，所以先按 call_id 做一次完整配对，再按原顺序重建：
 * - 只有结果没有调用：丢掉（调用本身已经不在上下文里，结果无处可挂）；
 * - 只有调用没有结果：补一条 `INTERRUPTED_CALL_OUTPUT`，排在紧跟它的那串工具项之后 ——
 *   不插在调用和别的结果中间，是为了照顾把 Responses 转成 chat/completions 的线路，
 *   那边要求 assistant 的 tool_calls 后面紧跟一整组 tool 消息；
 * - call_id 为空或重复的调用：没法唯一配对，照旧丢掉。
 * 正常新数据一条都不会动；用户消息和摘要也不受影响。
 */
export function rebuildAgentInput(messages: StoredAgentMessageLike[]): {
  input: Record<string, unknown>[]
  orphanCallIds: string[]
  /** 没法补的（空 / 重复 call_id），整条丢掉了 */
  danglingCallIds: string[]
  /** 补了中断结果的 */
  interruptedCallIds: string[]
} {
  const rows = messages.filter((m) => !m.folded).map((m) => ({
    message: m,
    items: JSON.parse(m.items || '[]') as Record<string, unknown>[],
  }))
  const open = new Map<string, number>()
  const paired = new Set<number>()
  const orphanAt = new Map<number, string>()
  const danglingAt = new Map<number, string>()
  const calledTimes = new Map<string, number>()
  let at = 0
  for (const row of rows) {
    for (const item of row.items) {
      const type = String(item.type ?? '')
      const callId = String(item.call_id ?? '')
      if (type === 'function_call') {
        calledTimes.set(callId, (calledTimes.get(callId) ?? 0) + 1)
        if (callId && !open.has(callId)) open.set(callId, at)
        else danglingAt.set(at, callId || '（空 call_id）')
      } else if (type === 'function_call_output') {
        const callAt = callId ? open.get(callId) : undefined
        if (callAt === undefined) orphanAt.set(at, callId || '（空 call_id）')
        else {
          paired.add(callAt)
          paired.add(at)
          open.delete(callId)
        }
      }
      at++
    }
  }
  // 留在 open 里、且整段历史只出现过这一次的调用 —— 这些补中断结果。
  // 同一个 call_id 前面已经配过对的，再补一条就是两条同 id 的结果，照旧丢掉
  const interruptedAt = new Map<number, string>()
  for (const [callId, callAt] of open) {
    if (calledTimes.get(callId) === 1) interruptedAt.set(callAt, callId)
    else danglingAt.set(callAt, callId)
  }

  const input: Record<string, unknown>[] = []
  const orphanCallIds: string[] = []
  const danglingCallIds: string[] = []
  const interruptedCallIds: string[] = []
  // 第一条用户消息被摘要吃掉了就原样补在最前面（见 firstUserMessageCarry）。只依赖库里的原文，每次重建一字不差，不打坏前缀缓存
  const carry = rows.length ? firstUserMessageCarry(messages) : null
  if (carry) input.push({ role: 'user', content: [{ type: 'input_text', text: carry }] })
  // 等着补结果的调用；遇到第一个不是工具项的东西（或历史末尾）之前一起放下
  let owed: string[] = []
  const settle = () => {
    for (const callId of owed) {
      input.push({ type: 'function_call_output', call_id: callId, output: INTERRUPTED_CALL_OUTPUT })
    }
    owed = []
  }
  at = 0
  for (const row of rows) {
    if (row.items.length) {
      for (const item of row.items) {
        const type = String(item.type ?? '')
        if (type === 'function_call' && !paired.has(at)) {
          const callId = interruptedAt.get(at)
          if (callId) {
            if (owed.length && input.at(-1)?.type === 'function_call_output') settle()
            input.push(withStatus(item))
            interruptedCallIds.push(callId)
            owed.push(callId)
          } else {
            danglingCallIds.push(danglingAt.get(at) || String(item.call_id ?? '') || '（空 call_id）')
          }
          at++
          continue
        }
        if (type === 'function_call_output' && !paired.has(at)) {
          orphanCallIds.push(orphanAt.get(at) || String(item.call_id ?? '') || '（空 call_id）')
          at++
          continue
        }
        if (type !== 'function_call' && type !== 'function_call_output') settle()
        // 上一组调用的结果已经收完、这一组又开了新调用：先把上一组欠的补上
        else if (type === 'function_call' && owed.length && input.at(-1)?.type === 'function_call_output') settle()
        input.push(withStatus(item))
        at++
      }
      continue
    }
    if (row.message.role === 'user' || row.message.role === 'summary') {
      settle()
      input.push({ role: 'user', content: [{ type: 'input_text', text: row.message.text }] })
    }
  }
  settle()
  return { input, orphanCallIds, danglingCallIds, interruptedCallIds }
}
