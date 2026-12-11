/**
 * `recall_memory` 的纯数据部分：把整条会话记录（含已被摘要吃掉的）和工作区文件摊成可搜的文本，
 * 按词逐字找，摘出带出处的片段，再把模型答案里的证据编号对回出处。调模型那两步在 agent.ts 的工具里。
 *
 * 为什么要有它（2026-10-12）：有一次豆包压了三次，剧本原句全在被折叠的「读文件」工具结果里 ——
 * `search_conversation` 只查消息的 text 栏，而工具行的 text 只存了开头几百字，全文在 items 里，搜不到。
 * recall_memory 翻会话记录和工作区文件，回带出处、带核验状态的结论。
 */

import type { StoredAgentMessageLike } from './agent-history.ts'

export interface RecallDoc {
  kind: 'message' | 'file'
  /** 消息是 `#序号`，文件是路径 */
  ref: string
  role?: string
  seq?: number
  path?: string
  text: string
}

export interface RecallHit {
  /** 给模型引用的编号：e1、e2…… */
  id: string
  kind: 'message' | 'file'
  ref: string
  role?: string
  seq?: number
  path?: string
  /** 文件里第一处命中所在的行号（从 1 起） */
  line?: number
  snippet: string
  /** 这一段命中了几个检索词 —— 排序用 */
  score: number
}

/** 这些工具的结果是检索自己的回显，再收进来会自己搜到自己 */
const SELF_TOOLS = /^(recall_memory|search_conversation|read_conversation) →/

/** 一行消息模型当时看到的全部文字：正文、input_text、工具结果全文 */
function fullText(m: StoredAgentMessageLike): string {
  const parts: string[] = []
  if (m.text) parts.push(m.text)
  try {
    const items = JSON.parse(m.items || '[]') as Record<string, unknown>[]
    for (const it of items) {
      if (it.type === 'function_call_output' && typeof it.output === 'string') parts.push(it.output)
      const content = Array.isArray(it.content) ? it.content as { type?: string; text?: unknown }[] : []
      for (const c of content) if ((c?.type === 'input_text' || c?.type === 'output_text') && typeof c.text === 'string') parts.push(c.text)
    }
  } catch { /* 坏 JSON 只用 text */ }
  // 工具行 text 是结果的开头，items 里是全文：去掉被全文包含的那段，免得同一段命中两次
  const uniq = parts.filter((p, i) => !parts.some((q, j) => j !== i && q.length > p.length && q.includes(p)))
  return [...new Set(uniq)].join('\n')
}

export function messageDocs(messages: (StoredAgentMessageLike & { seq: number })[]): RecallDoc[] {
  return messages
    .filter((m) => m.role !== 'tool' || !SELF_TOOLS.test(m.text))
    .map((m) => ({ kind: 'message' as const, ref: `#${m.seq}`, role: m.role, seq: m.seq, text: fullText(m) }))
    .filter((d) => d.text.trim())
}

export function fileDocs(files: { path: string; content: string }[]): RecallDoc[] {
  return files.filter((f) => f.content.trim()).map((f) => ({ kind: 'file' as const, ref: f.path, path: f.path, text: f.content }))
}

/**
 * 问题里能直接拿来逐字搜的词：引号、书名号里的原样片段，加上按标点切开的短句。
 * 模型拆词那一发失败时用它兜底；成功时也并进去（用户原话里的引号片段最可能逐字出现）。
 */
export function termsFromGoal(goal: string): string[] {
  const out: string[] = []
  for (const m of goal.matchAll(/[「“"『《]([^」”"』》]{2,40})[」”"』》]/g)) out.push(m[1]!.trim())
  for (const piece of goal.split(/[，。；、！？,.;!?\s：:（）()【】\[\]]+/)) {
    const p = piece.trim()
    if (p.length >= 2 && p.length <= 12) out.push(p)
  }
  return [...new Set(out)].slice(0, 12)
}

const ROLE_CN: Record<string, string> = { user: '用户', assistant: '助手', tool: '工具', summary: '摘要' }

/**
 * 逐字搜（不分大小写）。每个文档里命中的位置合并成不重叠的片段，片段前后各带 `around` 字；
 * 命中词多的排前面，同分的文件排在消息前面（文件是当前版本），最后按出现先后。
 */
export function searchDocs(
  docs: RecallDoc[],
  terms: string[],
  opts: { maxHits?: number; around?: number; maxChars?: number } = {},
): RecallHit[] {
  const maxHits = opts.maxHits ?? 40, around = opts.around ?? 160, maxChars = opts.maxChars ?? 24_000
  const words = [...new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 2))]
  if (!words.length) return []
  const found: Omit<RecallHit, 'id'>[] = []
  for (const d of docs) {
    const low = d.text.toLowerCase()
    const spans: { from: number; to: number; at: number; words: Set<string> }[] = []
    for (const w of words) {
      const lw = w.toLowerCase()
      let at = low.indexOf(lw)
      let n = 0
      while (at >= 0 && n < 20) {
        spans.push({ from: Math.max(0, at - around), to: Math.min(d.text.length, at + lw.length + around), at, words: new Set([w]) })
        at = low.indexOf(lw, at + lw.length)
        n++
      }
    }
    if (!spans.length) continue
    spans.sort((a, b) => a.from - b.from)
    const merged: typeof spans = []
    for (const s of spans) {
      const last = merged.at(-1)
      if (last && s.from <= last.to) { last.to = Math.max(last.to, s.to); last.at = Math.min(last.at, s.at); for (const w of s.words) last.words.add(w) }
      else merged.push({ ...s, words: new Set(s.words) })
    }
    for (const s of merged) {
      // 行号报命中那一处所在的行，不是片段起点（片段往前带了 around 个字）
      const line = d.kind === 'file' ? d.text.slice(0, s.at).split('\n').length : undefined
      found.push({
        kind: d.kind, ref: d.ref, role: d.role, seq: d.seq, path: d.path, line,
        snippet: (s.from > 0 ? '…' : '') + d.text.slice(s.from, s.to) + (s.to < d.text.length ? '…' : ''),
        score: s.words.size,
      })
    }
  }
  found.sort((a, b) => b.score - a.score || (a.kind === b.kind ? 0 : a.kind === 'file' ? -1 : 1) || (a.seq ?? 0) - (b.seq ?? 0))
  const out: RecallHit[] = []
  let used = 0
  for (const h of found) {
    if (out.length >= maxHits || used + h.snippet.length > maxChars) break
    out.push({ ...h, id: `e${out.length + 1}` })
    used += h.snippet.length
  }
  return out
}

/** 交给模型的证据清单，每条一行头 + 原文片段 */
export function evidenceBlock(hits: RecallHit[]): string {
  return hits.map((h) => {
    const where = h.kind === 'file' ? `文件 ${h.path} 第 ${h.line} 行` : `会话 ${h.ref}（${ROLE_CN[h.role ?? ''] ?? h.role ?? ''}）`
    return `[${h.id}] ${where}\n${h.snippet}`
  }).join('\n\n')
}

export interface RecallAnswer {
  status?: string
  summary?: string
  items?: { topic?: string; content?: string; state?: string; evidence?: unknown[] }[]
  missing?: string
  conflicts?: unknown[]
}

/** 把模型给的证据编号换成出处；编号对不上的（它编出来的）不认，那一条降成 uncertain */
export function resolveRecall(ans: RecallAnswer, hits: RecallHit[]) {
  const byId = new Map(hits.map((h) => [h.id, h]))
  const items = (Array.isArray(ans.items) ? ans.items : []).map((it, i) => {
    const ids = (Array.isArray(it.evidence) ? it.evidence : []).map(String)
    const refs = ids.flatMap((id) => {
      const h = byId.get(id)
      if (!h) return []
      return [h.kind === 'file'
        ? { 文件: h.path, 行: h.line, 已核对: true }
        : { 消息: h.ref, 谁说的: ROLE_CN[h.role ?? ''] ?? h.role, 已核对: true }]
    })
    const state = refs.length ? (it.state === 'uncertain' ? 'uncertain' : 'confirmed') : 'uncertain'
    return { id: `item_${i + 1}`, topic: String(it.topic ?? ''), content: String(it.content ?? ''), state, 出处: refs }
  })
  const status = ['found', 'partial', 'not_found'].includes(String(ans.status)) ? String(ans.status)
    : items.some((x) => x.state === 'confirmed') ? 'partial' : 'not_found'
  return {
    status,
    summary: String(ans.summary ?? ''),
    items,
    missing: String(ans.missing ?? ''),
    conflicts: Array.isArray(ans.conflicts) ? ans.conflicts.map(String) : [],
  }
}

/** 从模型回的文字里抠出第一段 JSON 对象；抠不出来给 null */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const a = text.indexOf('{'), b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try { return JSON.parse(text.slice(a, b + 1)) as Record<string, unknown> } catch { return null }
}
