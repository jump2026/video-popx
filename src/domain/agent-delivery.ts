import { createHash, randomUUID } from 'node:crypto'
import { db, agentMessages } from '../db/index.ts'
import { ToolPreflightError, toolExecution } from './tool-execution.ts'
const stable = (x: any): any => Array.isArray(x) ? x.map(stable) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, stable(x[k])])) : x
export const deliveryHash = (x: unknown) => createHash('sha256').update(JSON.stringify(stable(x))).digest('hex')
/* filmId is server-derived scope metadata, not the client's request identity.
   A request that opened another project before its stream disconnected must
   still replay with the same id; hashing the now-current film would turn that
   safe retry into a false payload conflict. Keep filmId in request_state for
   recovery filtering, but omit it from the idempotency digest. */
const idempotencyHash = (payload: unknown) => {
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && Object.prototype.hasOwnProperty.call(payload, 'filmId')) {
    const { filmId: _scope, ...identity } = payload as Record<string, unknown>
    return deliveryHash(identity)
  }
  return deliveryHash(payload)
}
db.exec('CREATE TABLE IF NOT EXISTS agent_delivery (sessionId TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE, id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, version TEXT NOT NULL, createdAt INTEGER NOT NULL, PRIMARY KEY(sessionId,id))')
db.exec('CREATE TABLE IF NOT EXISTS agent_tool_delivery (sessionId TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,id TEXT NOT NULL,payload TEXT NOT NULL,state TEXT NOT NULL,result TEXT,createdAt INTEGER NOT NULL,PRIMARY KEY(sessionId,id))')
db.exec('CREATE TABLE IF NOT EXISTS agent_approval (sessionId TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,id TEXT NOT NULL,payload TEXT NOT NULL,version TEXT NOT NULL,PRIMARY KEY(sessionId,id))')
db.exec('CREATE TABLE IF NOT EXISTS agent_request_state (sessionId TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,id TEXT NOT NULL,body TEXT NOT NULL,state TEXT NOT NULL,recorded INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(sessionId,id))')
// A persisted `started` receipt is ambiguous only when no live execution owns it.
// Keep ownership in this process: after a crash/restart, old receipts still block
// resubmission. The executor, not this receipt layer, decides which tools may run
// concurrently. Never treat a normally running sibling as a failed submission.
const activeTools = new Map<string, Set<string>>()

/*
 * 「这一发工具其实什么都没做」怎么判 —— 不看报错文字，看两件事实：
 *   1. 它在**第一次 await 之前**就抛了：async 函数到第一个 await 之前是同步跑的，这时抛，
 *      返回的 promise 一出来就是 rejected。发上游、等上游都得 await，所以这一档不可能已经把活交出去；
 *   2. 这期间库里**一行没动**（SQLite 的 total_changes，同一条连接）：同步写库也排除了。
 * 两条都满足就当预检失败（未执行、可修正），不再整轮暂停。任何一条拿不准都照旧按「结果未确认」停。
 *
 * 为什么要这一层（2026-09-29）：agent.ts 里有 101 处 `throw new ToolError`，绝大多数是开头的参数校验，
 * 可只有显式写成 ToolPreflightError 的才不暂停。弱一些的底座（doubao-seed-2-1-turbo）会顺手夹带
 * 一发参数全空的 video_depth / look_at，「nodeId 得是一个非空字符串」就把同一批里正经的建卡一起拖停，
 * 用户看到的是「操作已暂停，请联系管理员」。之前 0f424a0 / b41228a / 7d9a532 是一件一件补的，补不完。
 */
const changesStmt = db.prepare('SELECT total_changes() AS n')
const dbChanges = (): number => Number((changesStmt.get() as { n: number }).n)
const PENDING = Symbol('pending')
async function earlyOutcome<T>(p: Promise<T>): Promise<{ state: 'resolved'; value: T } | { state: 'rejected'; error: unknown } | { state: 'pending' }> {
  // p 若已落定，它的回调排在 PENDING 前面先跑；还在跑就是 PENDING 先到
  try {
    const v = await Promise.race([p, Promise.resolve(PENDING)])
    return v === PENDING ? { state: 'pending' } : { state: 'resolved', value: v as T }
  } catch (error) {
    return { state: 'rejected', error }
  }
}
export const deliveries = {
  /**
   * 「这条会话此刻正在跑工具」的广播口。`server.ts` 启动时接到运行表上。
   *
   * 卡死看门狗要分得开两种静默：在等模型（上限 10 分钟）和在等一支视频
   * （`waitForJob` 上限 20 分钟）。工具调用全都经过下面的 `tool()`，
   * 而它手上正好有 sessionId —— 这是唯一一个不用改 `agent.ts` 就能拿到相位的地方。
   * 没接钩子时（脚本、单测）整个机制静默失效，不影响任何既有行为。
   */
  onToolPhase: null as null | ((sessionId: string, active: boolean) => void),
  recordUser(sessionId: string, id: string | undefined, text: string, filmId?: string | null) {
    if (!id) { if (text) agentMessages.add(sessionId, 'user', text, [], 0, filmId); return }
    db.exec('BEGIN IMMEDIATE')
    try {
      const r = db.prepare('SELECT recorded FROM agent_request_state WHERE sessionId=? AND id=?').get(sessionId, id)
      if (r && !r.recorded) {
        if (text) agentMessages.add(sessionId, 'user', text, [], 0, filmId)
        db.prepare('UPDATE agent_request_state SET recorded=1 WHERE sessionId=? AND id=?').run(sessionId, id)
      }
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
  },
  finish(sessionId: string, id: string | undefined, state: string) {
    if (id) db.prepare('UPDATE agent_request_state SET state=? WHERE sessionId=? AND id=?').run(state, sessionId, id)
  },
  recoveryInputs(sessionId: string) {
    const rows = db.prepare("SELECT body FROM agent_request_state WHERE sessionId=? AND state='accepted'").all(sessionId)
    const currentFilmId = (db.prepare('SELECT filmId FROM agent_sessions WHERE id=?').get(sessionId) as { filmId: string | null } | undefined)?.filmId ?? null
    const bodies = rows.map(r => JSON.parse(String(r.body))).filter((b) =>
      b.filmId === undefined || b.filmId === currentFilmId,
    )
    return { skillIds: [...new Set<string>(bodies.flatMap(b => b.skillIds || []))], fileRefs: [...new Set<string>(bodies.flatMap(b => b.fileRefs || []))] }
  },
  cancel(sessionId: string) {
    const rows = db.prepare("SELECT id,body FROM agent_request_state WHERE sessionId=? AND state='accepted'").all(sessionId)
    for (const row of rows) {
      const body = JSON.parse(String(row.body))
      this.recordUser(sessionId, String(row.id), body.text || '', body.filmId)
      this.finish(sessionId, String(row.id), 'cancelled')
    }
  },
  recover(sessionId: string) {
    const rows = db.prepare("SELECT r.* FROM agent_request_state r JOIN agent_delivery d ON d.sessionId=r.sessionId AND d.id=r.id WHERE r.sessionId=? AND r.state='accepted' ORDER BY d.createdAt,d.rowid").all(sessionId)
    const currentFilmId = (db.prepare('SELECT filmId FROM agent_sessions WHERE id=?').get(sessionId) as { filmId: string | null } | undefined)?.filmId ?? null
    for (const row of rows) {
      const body = JSON.parse(String(row.body))
      const filmId = body.filmId === undefined ? currentFilmId : body.filmId
      this.recordUser(sessionId, String(row.id), body.text || '', filmId)
      // Keep an accepted request in its original project; never inject its
      // file references or recovery note into a different current project.
      if (filmId !== currentFilmId) {
        this.finish(sessionId, String(row.id), 'interrupted')
        continue
      }
      const note = '［系统恢复］中断前已接收的指令已保留；核对进度，禁止自动重做。附件与确认信息：' + JSON.stringify(body)
      db.exec('BEGIN IMMEDIATE')
      try {
        agentMessages.add(sessionId, 'tool', note, [{ role: 'user', content: [{ type: 'input_text', text: note }] }], 0, filmId)
        this.finish(sessionId, String(row.id), 'interrupted')
        db.exec('COMMIT')
      } catch (e) { db.exec('ROLLBACK'); throw e }
    }
    return rows.length
  },
  unfinishedSessions(): string[] {
    return db.prepare("SELECT DISTINCT sessionId FROM agent_request_state WHERE state='accepted'").all().map(r => String(r.sessionId))
  },
  approvals(sessionId: string) {
    return db.prepare("SELECT a.id,a.payload FROM agent_approval a LEFT JOIN agent_delivery d ON d.sessionId=a.sessionId AND d.id='confirm:'||a.id WHERE a.sessionId=? AND d.id IS NULL").all(sessionId)
      .flatMap(r => { try { const p = JSON.parse(String(r.payload)); return [{ ...p.request, ...p.display, confirmationId: r.id }] } catch { return [] } })
  },
  check(sessionId: string, id: string, kind: string, payload: unknown): 'new' | 'replay' | 'conflict' {
    const row = db.prepare('SELECT kind,payload FROM agent_delivery WHERE sessionId=? AND id=?').get(sessionId, id)
    return !row ? 'new' : row.kind === kind && row.payload === idempotencyHash(payload) ? 'replay' : 'conflict'
  },
  claim(sessionId: string, id: string, kind: string, payload: unknown, version: string) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const inserted = db.prepare('INSERT OR IGNORE INTO agent_delivery VALUES (?,?,?,?,?,?)').run(sessionId, id, kind, idempotencyHash(payload), version, Date.now()).changes
      if (inserted) db.prepare('INSERT INTO agent_request_state(sessionId,id,body,state) VALUES (?,?,?,?)').run(sessionId, id, JSON.stringify(payload), 'accepted')
      db.exec('COMMIT')
      return inserted ? 'new' : this.check(sessionId, id, kind, payload)
    } catch (e) { db.exec('ROLLBACK'); throw e }
  },
  approve(sessionId: string, payload: unknown, version: string, display?: { label: string; points: number | null } & Record<string, unknown>) {
    const id = randomUUID(); db.prepare('INSERT INTO agent_approval VALUES (?,?,?,?)').run(sessionId, id, JSON.stringify({ request: payload, display }), version); return id
  },
  approval(sessionId: string, id: string, payload: unknown, version: string) {
    const r = db.prepare('SELECT payload,version FROM agent_approval WHERE sessionId=? AND id=?').get(sessionId, id)
    return !!r && deliveryHash(JSON.parse(String(r.payload)).request) === deliveryHash(payload) && r.version === version
  },
  async tool(sessionId: string, id: string, payload: unknown, execute: () => Promise<unknown>): Promise<unknown> {
    const digest = deliveryHash(payload)
    const existing = db.prepare('SELECT * FROM agent_tool_delivery WHERE sessionId=? AND id=?').get(sessionId, id)
    if (existing) {
      if (existing.payload !== digest) throw Error('工具调用ID冲突，未执行')
      if (existing.state === 'completed') return JSON.parse(String(existing.result))
      throw Error('这次工具调用已开始但结果尚未确认，禁止重复执行；先核对已保存的任务和产物')
    }
    // A model may invent a new call id after an ambiguous error. Freeze all writes in that request.
    const prefix = id.slice(0, id.lastIndexOf(':') + 1)
    const active = activeTools.get(sessionId) ?? new Set<string>()
    if (prefix && db.prepare("SELECT id FROM agent_tool_delivery WHERE sessionId=? AND substr(id,1,?)=? AND state='started'").all(sessionId, prefix.length, prefix)
      .some(row => !active.has(String(row.id)))) {
      throw Error('本条指令有结果未确认的工具调用，后续写入已暂停；先核对已有任务，禁止换调用ID重试')
    }
    db.prepare('INSERT INTO agent_tool_delivery VALUES (?,?,?,?,?,?)').run(sessionId, id, digest, 'started', null, Date.now())
    active.add(id)
    activeTools.set(sessionId, active)
    // An exception is ambiguous: the operation may already have written or submitted upstream.
    // 进出工具相位要对称，异常路径也得报——否则一次抛错之后这条会话就永远算「在跑工具」，
    // 看门狗会一直按 20 分钟那档量它，等于把兜底放宽了一倍。
    let result: unknown
    try {
      if (active.size === 1) this.onToolPhase?.(sessionId, true)
      const before = dbChanges()
      const pending = toolExecution.run({ sessionId, id }, execute)
      const first = await earlyOutcome(pending)
      try {
        if (first.state === 'rejected') {
          const e = first.error
          if (e instanceof ToolPreflightError) throw e
          // 第一次 await 之前就抛、这期间库里一行没动 = 什么都没做成（见 earlyOutcome 的注释）
          if (dbChanges() === before) throw new ToolPreflightError(e instanceof Error ? e.message : String(e), { cause: e })
          throw e
        }
        result = first.state === 'resolved' ? first.value : await pending
      } catch (error) {
        if (!(error instanceof ToolPreflightError)) throw error
        result = { 出错了: error.message, 未执行: true, 可修正: true }
      }
      db.prepare('UPDATE agent_tool_delivery SET state=?,result=? WHERE sessionId=? AND id=?').run('completed', JSON.stringify(result ?? null), sessionId, id)
    } catch (error) {
      // Retain started: an exception can follow a partial write or upstream
      // submission. Tell the executor to stop now, before another model turn.
      throw new Error(`工具执行结果未确认：${error instanceof Error ? error.message : String(error)}`, { cause: error })
    } finally {
      active.delete(id)
      // A faster sibling finishing must not tell the watchdog all tools stopped.
      if (!active.size) {
        activeTools.delete(sessionId)
        this.onToolPhase?.(sessionId, false)
      }
    }
    return result
  },
}
