/**
 * 工具表**前缀稳定性**那道闸。
 *
 * 守的是一件容易被悄悄改回去的事：`tools` 数组在 prompt 前缀里，动一次整段缓存作废。
 * 所以 `load_tools` 必须**一次升满**、并且升满之后**再也不变**。
 * 退回「一件件加」不会报错、不会崩，只会让账单慢慢变贵、每轮多一次往返 ——
 * 没有这道闸就没人会发现。判据和实测数在 `agent-tool-access.ts` 的 loadAll 注释里。
 */
import './gate-env.ts'
import { readFileSync } from 'node:fs'
import { createToolAccess } from '../src/domain/agent-tool-access.ts'
import type { LlmTool } from '../src/gateway/llm.ts'

const tool = (name: string): LlmTool => ({
  name, description: `${name} 干这个。`, strict: true,
  parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
})
const ALL = ['list_nodes', 'read_node', 'read_edges', 'read_film', 'ask_human', 'request_feedback',
  'apply_ops', 'run_node', 'run_nodes', 'assemble_film', 'write_shot', 'list_models', 'look_at'].map(tool)

let bad = 0
const check = (ok: boolean, what: string) => {
  if (!ok) { console.error(`✗ ${what}`); bad++ } else console.log(`✓ ${what}`)
}

/* 1. 开局就是全量 —— 不按用户的话挑，不挂 load_tools，不发目录清单 */
{
  const a = createToolAccess(ALL, () => true)
  check(a.offered().length === ALL.length, `开局就给全部 ${ALL.length} 件`)
  check(a.offered().some((t) => t.name === 'look_at'), '看图那件开局就在（10-11 两次误伤都是它没加载）')
  check(!a.offered().some((t) => t.name === 'load_tools'), '不再挂 load_tools')
  check(!a.catalog.includes('完整工具目录'), '系统提示里不再发一份目录清单')
}

/* 2. 前缀不许变：同一条会话里每一发拿到的 tools 和那一句逐字相同 */
{
  const a = createToolAccess(ALL, () => true)
  const names = a.offered().map((t) => t.name).join(',')
  const cat = a.catalog
  check(a.offered().map((t) => t.name).join(',') === names, '再取一次 tools 不变（前缀稳定）')
  check(createToolAccess(ALL, () => true).catalog === cat, 'catalog 那一句逐字不变')
}

/* 3. 全量不等于越权：本轮不可执行的照旧拿不到（恢复模式靠这个收窄） */
{
  const deny = new Set(['run_node', 'run_nodes', 'assemble_film'])
  const a = createToolAccess(ALL, (t) => !deny.has(t.name))
  check(![...deny].some((n) => a.offered().some((t) => t.name === n)), 'allowed 挡掉的不给定义')
  check(a.offered().length === ALL.length - deny.size, '全量 = 全部允许的，不多不少')
}

/* 4. agent.ts 不许退回按话预选（toolSelectionText / 预选正则），也不许把 load_tools 接回去 */
{
  const src = readFileSync(new URL('../src/domain/agent.ts', import.meta.url), 'utf8')
  check(!src.includes('toolSelectionText'), 'agent.ts 不再按用户原话预选工具')
  check(src.includes('createToolAccess(AGENT_TOOLS, (t) =>'), 'agent.ts 用全量那一版 createToolAccess')
  const access = readFileSync(new URL('../src/domain/agent-tool-access.ts', import.meta.url), 'utf8')
  check(!/name: 'load_tools'/.test(access), 'agent-tool-access.ts 里没有 load_tools 的定义')
}

/*
 * 8. 每轮都在变的东西不许回到系统提示里（2026-09-17）。
 *
 * 台账和工作区清单原来是 `instructions()` 数组的第 3 项，身后压着约 530 行逐字不变的规矩。
 * Responses 的缓存前缀是 `instructions` → `tools` → `input`，它一变，后面整条按十成价重发。
 * 回放库里 119 条真实多轮会话：前缀作废率 77.7%~89.1%（判定宽严两个口径），搬到 `input`
 * 末尾之后是 9.1%（只剩工具表第一次升满那一下）。
 *
 * 搬回去同样不会报错、不会崩 —— 只会让账单慢慢变贵，所以得有这道闸。
 */
{
  const src = readFileSync(new URL('../src/domain/agent.ts', import.meta.url), 'utf8')
  const ins = src.slice(src.indexOf('export function instructions('))
  const body = ins.slice(0, ins.indexOf("].join('\n')"))
  check(!/\bledger\b/.test(body) && !/\bworkspace\b/.test(body),
    'instructions() 里没有台账/工作区 —— 系统提示必须整段逐字不变')
  check(src.includes('export function sessionState('), '台账和工作区单列成 sessionState()')
  /*
   * 四个落点：首发、首发前压缩重建、切工程重建、工具循环里压缩重建。
   * 每一处 `input = historyInput(sid)` 之后都得把这三样瞬态材料补回去，
   * 漏一处的症状是「压缩之后她突然不知道台账写了什么」—— 不报错，只是失忆。
   */
  const skill = src.split('input.push(...turnSkillInput)').length - 1
  const state = src.split('input.push(...stateInput())').length - 1
  check(skill === state, `台账和指导要成对补回：turnSkillInput ${skill} 处、stateInput ${state} 处`)
}

console.log(bad ? `\n${bad} 项不合格` : '\n前缀稳定性：全部通过')
process.exit(bad ? 1 : 0)
