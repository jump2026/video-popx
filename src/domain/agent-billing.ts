import { randomUUID } from 'node:crypto'
import { config } from '../config.ts'
import { db, users, llmSpend, type ModelBillingPolicy } from '../db/index.ts'
import { converse, respond, prepareSourceRespond, quotedCostYuan, pricing, cachedPricing, LlmError, type RespondInput, type RespondResult, type ConverseInput, type ConverseResult, type LlmPricing } from '../gateway/llm.ts'
import { channelOf } from '../credentials.ts'

// Compatibility ledger: keep usage, successful responses and request identity.
// New calls are billed only by the selected provider, never by this instance.
db.exec("CREATE TABLE IF NOT EXISTS agent_charges(id TEXT PRIMARY KEY,sub TEXT NOT NULL,sessionId TEXT NOT NULL,filmId TEXT,assistant TEXT NOT NULL,model TEXT NOT NULL,state TEXT NOT NULL,reserved REAL NOT NULL,points REAL NOT NULL DEFAULT 0,actualPoints REAL NOT NULL DEFAULT 0,yuan REAL NOT NULL DEFAULT 0,snapshot TEXT NOT NULL,usage TEXT,pricing TEXT,result TEXT,reason TEXT NOT NULL DEFAULT '',pid INTEGER NOT NULL,createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL)")
if (!db.prepare('PRAGMA table_info(agent_charges)').all().some(c => c.name === 'spendId')) db.exec('ALTER TABLE agent_charges ADD COLUMN spendId TEXT')
if (!db.prepare('PRAGMA table_info(agent_charges)').all().some(c => c.name === 'costKnown')) db.exec('ALTER TABLE agent_charges ADD COLUMN costKnown INTEGER NOT NULL DEFAULT 1')
db.exec('CREATE INDEX IF NOT EXISTS agent_charges_user_time ON agent_charges(sub,createdAt)')
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS agent_charges_spend ON agent_charges(spendId) WHERE spendId IS NOT NULL')
// 输入区那枚「这条对话花了多少」要按会话聚合已结算的账。没这条索引就是 2744 行全表扫，
// 每开一次会话 2.4ms、而且随表线性变长；建完同一句是 0.02ms（2026-09-17 在库快照上量的）。
db.exec('CREATE INDEX IF NOT EXISTS agent_charges_session_state ON agent_charges(sessionId,state)')
// Common shape lets the existing bill filters, pagination, totals and CSV include Agent calls.
db.exec("CREATE VIEW IF NOT EXISTS billable_usage AS SELECT id,userId,createdAt,kind,model,status,points,refunded,settled,filmId FROM artifacts UNION ALL SELECT id,sub,createdAt,'agent',assistant,CASE state WHEN 'reserved' THEN 'running' WHEN 'settled' THEN 'done' ELSE 'failed' END,points,CASE state WHEN 'refunded' THEN 1 ELSE 0 END,CASE state WHEN 'settled' THEN 1 ELSE 0 END,filmId FROM agent_charges")

db.exec('CREATE TABLE IF NOT EXISTS agent_billing_runs(sessionId TEXT NOT NULL,requestId TEXT NOT NULL,policies TEXT NOT NULL,createdAt INTEGER NOT NULL,PRIMARY KEY(sessionId,requestId))')
export function agentBillingSnapshot(sessionId: string, requestId: string, resume = false): ModelBillingPolicy[] {
  const old = resume
    ? db.prepare('SELECT policies FROM agent_billing_runs WHERE sessionId=? ORDER BY createdAt DESC,rowid DESC LIMIT 1').get(sessionId)
    : db.prepare('SELECT policies FROM agent_billing_runs WHERE sessionId=? AND requestId=?').get(sessionId,requestId)
  if (old) return JSON.parse(String(old.policies))
  const policies: ModelBillingPolicy[] = []
  db.prepare('INSERT OR IGNORE INTO agent_billing_runs VALUES (?,?,?,?)').run(sessionId,requestId,JSON.stringify(policies),Date.now())
  return JSON.parse(String(db.prepare('SELECT policies FROM agent_billing_runs WHERE sessionId=? AND requestId=?').get(sessionId,requestId)!.policies))
}
const processStartedAt = Date.now() - process.uptime() * 1000

interface Charge { id: string; sub: string; sessionId: string; filmId: string | null; assistant: string; model: string; state: string; reserved: number; snapshot: string; result: string | null; pid: number }
export interface BillingContext { sub: string; sessionId: string; filmId: string | null; assistant: string; kind?: 'agent' | 'look'; policies?: ModelBillingPolicy[] }
interface Snapshot { policy?: ModelBillingPolicy; pointsPerYuan: number; charge: boolean; quotedPricing: LlmPricing; kind: 'agent' | 'look'; requestedModel?: string; billingMode?: 'provider' }
const atomic = <T>(fn: () => T): T => {
  db.exec('SAVEPOINT agent_billing')
  try { const r = fn(); db.exec('RELEASE agent_billing'); return r }
  catch (e) { db.exec('ROLLBACK TO agent_billing'); db.exec('RELEASE agent_billing'); throw e }
}
const amount = (v: number) => {
  if (!Number.isFinite(v) || v < 0) throw new LlmError('模型计费数据异常，当前调用已停止', 503, false, '', true)
  return Math.round(v * 10000) / 10000
}
const row = (id: string) => db.prepare('SELECT * FROM agent_charges WHERE id=?').get(id) as unknown as Charge | undefined

export const agentCharges = {
  reserve(id: string, ctx: BillingContext, p: LlmPricing, inputTokens: number, outputTokens: number, requestedModel = p.model) {
    return atomic(() => {
      const old = row(id)
      if (old) {
        if (old.sub !== ctx.sub || old.sessionId !== ctx.sessionId || old.model !== p.model) throw Error('计费请求标识冲突')
        throw new LlmError('这次调用已在处理中或已关闭，请勿重复提交',409,false,'',true)
      }
      const user = users.get(ctx.sub)
      if (!user) throw Error('用户不存在')
      // Ignore legacy model policies, balances and exchange rates on both channels.
      const snapshot: Snapshot = { billingMode: 'provider', pointsPerYuan: 0, charge: false, quotedPricing: p, kind: ctx.kind ?? 'agent', requestedModel }
      db.prepare("INSERT INTO agent_charges(id,sub,sessionId,filmId,assistant,model,state,reserved,snapshot,pid,createdAt,updatedAt) VALUES(?,?,?,?,?,?,'reserved',?,?,?,?,?)")
        .run(id,ctx.sub,ctx.sessionId,ctx.filmId,ctx.assistant,p.model,0,JSON.stringify(snapshot),process.pid,Date.now(),Date.now())
      return row(id)!
    })
  },
  settle(id: string, result: ConverseResult) {
    return atomic(() => {
      const r = row(id)
      if (!r || r.state !== 'reserved') return false
      const snapshot = JSON.parse(r.snapshot) as Snapshot
      const u = result.usage
      if (result.pricing.model !== r.model || ![u.inputTokens,u.outputTokens,u.cachedTokens,u.cacheWriteTokens].every(v => Number.isFinite(v) && v >= 0) || u.cachedTokens + u.cacheWriteTokens > u.inputTokens) throw Error('上游用量数据无效')
      const yuan = result.unbilled ? null : quotedCostYuan(u, result.pricing)
      // Only release an actual legacy reservation; never calculate a new debit.
      // The state transition is atomic, so replay cannot release it twice.
      if (r.reserved > 0) users.addCredits(r.sub, r.reserved, 'agent_release', id)
      const spend = result.unbilled ? null : llmSpend.add({ sub:r.sub,kind:snapshot.kind ?? 'agent',ref:r.sessionId,sessionId:r.sessionId,filmId:r.filmId,assistant:r.assistant,model:r.model,...u,yuan,points:0,
        // 这一发等了多久 / 重了几次 / 走的哪条线。只记不判，见 db/index.ts 那三列的注释
        latencyMs:result.timing?.latencyMs,attempts:result.timing?.attempts,routeGroup:result.timing?.routeGroup })
      db.prepare("UPDATE agent_charges SET state='settled',spendId=?,points=?,actualPoints=?,yuan=?,costKnown=?,usage=?,pricing=?,result=?,reason=?,updatedAt=? WHERE id=? AND state='reserved'")
        .run(spend?.id ?? null,0,0,yuan ?? 0,yuan === null ? 0 : 1,JSON.stringify(u),JSON.stringify(result.pricing),JSON.stringify(result),r.reserved > 0 ? 'local_billing_retired' : '',Date.now(),id)
      return true
    })
  },
  /**
   * 这条会话到现在**真被扣走**的点数。
   *
   * 为什么不用现成的 `agent_sessions.points`：那一列记的是 `pointsForTokens(r.yuan)`，
   * 是**成本折算**——不含加价、也不管这位用户到底收不收费。2026-09-17 抽了 6 条会话对，
   * 两个口径差 2 倍多，其中一条计数器 53.8、用户实际被扣 **0**（免费档）。
   * 把那个数摆到界面上就是假账，所以这里从 `agent_charges` 重新聚合。
   *
   * **只数 settled**：`reserved` 是按最坏情况预扣的，退款那一步还没发生
   * （抽样里 19.923 预扣 → 实收 6.5026，虚高约 3 倍）。把在途那笔算进去，
   * 就是在复现用户已经抱怨过的那件事——「显示 90 点、实际扣 200 多」，只是方向反过来。
   * 代价是跑完一轮才跳一次数，那是对的：没结算的钱本来就还不算花掉。
   */
  spent(sessionId: string): number {
    const r = db.prepare("SELECT COALESCE(SUM(points),0) p FROM agent_charges WHERE sessionId=? AND state='settled'").get(sessionId)
    return amount(Number(r?.p ?? 0))
  },
  refund(id: string, reason: string) {
    return atomic(() => {
      const r = row(id)
      if (!r || r.state !== 'reserved') return false
      if (r.reserved) users.addCredits(r.sub,r.reserved,'agent_refund',id)
      db.prepare("UPDATE agent_charges SET state='refunded',reason=?,updatedAt=? WHERE id=? AND state='reserved'").run(reason,Date.now(),id)
      return true
    })
  },
  recover() {
    let count = 0
    for (const r of db.prepare("SELECT id,pid,createdAt FROM agent_charges WHERE state='reserved'").all()) {
      if (Number(r.pid) === process.pid && Number(r.createdAt) < processStartedAt) {
        if (agentCharges.refund(String(r.id),'process_interrupted_usage_unknown')) count++
        continue
      }
      try { process.kill(Number(r.pid), 0) } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ESRCH' && agentCharges.refund(String(r.id),'process_interrupted_usage_unknown')) count++
      }
    }
    return count
  },
}

/** Source point prices are display-only. Custom-provider prices are not converted.
 * A cached source quote may be warmed without invoking a model. */
const warming = new Set<string>()
function warmPricing(model: string, groupName?: string) {
  const k = `${groupName ?? ''}\u0000${model}`
  if (warming.has(k)) return
  warming.add(k)
  pricing(model, false, groupName).catch(() => {}).finally(() => warming.delete(k))
}

export function agentRateCard(model: string, groupName?: string) {
  if (channelOf('llm') !== 'popxtv') return null
  const p = cachedPricing(model, groupName)
  if (!p) { warmPricing(model, groupName); return null }
  // PopxTV 渠道：报源站给的客户价（已是点 / 百万 token），不叠本地加价 —— 本地本来就不收这一份
  if (p.viaSource) {
    const s = p.sourcePoints
    return s ? { input: amount(s.input), cached: amount(s.cached), output: amount(s.output) } : null
  }
  // A custom provider's currency price is not a local point price.
  return null
}

/** Preserve request identity, successful results and usage without local charging. */
export async function billedConverse(ctx: BillingContext, input: ConverseInput, id: string = randomUUID(), deps = { pricing, converse }): Promise<ConverseResult> {
  const prior = row(id)
  if (prior) {
    const snapshot = JSON.parse(prior.snapshot) as Snapshot
    const requested = (input.model ?? config.llm.model).toLowerCase()
    if (prior.sub !== ctx.sub || prior.sessionId !== ctx.sessionId || ![prior.model.toLowerCase(), snapshot.requestedModel?.toLowerCase()].includes(requested)) throw Error('计费请求标识冲突')
    if (prior.state === 'settled' && prior.result) return JSON.parse(prior.result)
    throw new LlmError('这次调用已在处理中或已关闭，请勿重复提交',409,false,'',true)
  }
  input.signal?.throwIfAborted()
  // Pricing is part of the cancellable request path.  It used to be fetched
  // without the caller's AbortSignal, so a hung /api/pricing request could
  // keep a stopped Agent turn alive before the actual model call even began.
  // The default gateway implementation forwards this signal to both pricing
  // endpoints; test/custom providers that accept fewer arguments continue to
  // work because JavaScript simply ignores the extra argument.
  const p = await deps.pricing(input.model, false, input.groupName, input.signal)
  input.signal?.throwIfAborted()
  agentCharges.reserve(id,ctx,p,0,0,input.model ?? config.llm.model)
  try {
    input.signal?.throwIfAborted()
    const result = await deps.converse(input)
    agentCharges.settle(id,result)
    return result
  } catch (e) {
    agentCharges.refund(id, input.signal?.aborted ? 'cancelled_usage_unknown' : 'failed_usage_unknown')
    throw e
  }
}

/** Vision invoked from the Agent preserves usage and identity in the same ledger. */
export async function billedRespond(ctx: BillingContext, input: RespondInput, id: string = randomUUID(), deps = { pricing, respond }): Promise<RespondResult> {
  input = await prepareSourceRespond(input)
  const r = await billedConverse({...ctx,kind:'look'}, {
    instructions: input.instructions, model:input.model ?? config.llm.model, groupName:input.groupName,
    // Estimate context size only; no local point reservation is made.
    input:[{role:'user',content:input.text, imageEstimateTokens:(input.images?.length ?? 0)*4096 + (input.webSearch ? 60000 : 0)}],
    maxOutputTokens:input.maxOutputTokens,signal:input.signal,
  },id,{pricing:deps.pricing,converse:async()=>{
    const result = await deps.respond(input)
    if (!result.text.trim()) throw new LlmError('模型未返回有效内容，请稍后重试',502,true,'',true)
    return {...result,output:[],calls:[],unbilled:result.usage.inputTokens===0 && result.usage.outputTokens===0}
  }})
  return {...r,points:0}
}
