/**
 * 画布 Agent 的进程内运行表。
 *
 * HTTP 流只是观察窗口。生产服务使用 keepDetached，刷新、断线或关闭页面不会取消
 * 已接收任务；任务仍受自身轮数、模型超时及额度限制。兼容模式保留重连宽限检查。
 *
 * 同一会话始终只有一个执行者。用户在跑动中再发一句时，不让两份执行同时写历史和
 * 画布，而是先 abort 旧执行，再由旧执行的 finally 原子接棒一个新 controller。这样既
 * 能立刻打断正在飞的模型请求，也不会出现旧 finally 把新执行者从运行表删掉的竞态。
 */

export type AgentAbortReason = 'user-stop' | 'steer' | 'reconnect-timeout' | 'shutdown' | 'stalled'

/** 跑动中要求 Agent 立刻转向的新消息。Skill 和工作区文件芯片仍由服务端展开。 */
export interface AgentSteer {
  /** 一次发送的身份牌；同一请求重发时靠它判重，不能再次打断已经接棒的新任务。 */
  id: string
  text: string
  skillIds: string[]
  fileRefs: string[]
}

interface RunState {
  controller: AbortController
  detachedUntil: number | null
  /** 上一次这条执行**证明自己还活着**的时刻。看门狗只看它，见 stalled() 的注释 */
  progressAt: number
  /** 正在跑某件工具的起点；不在工具里就是 null。工具相位的上限比空闲相位宽得多 */
  toolSince: number | null
  /** 当前执行是不是由一次转向启动；保留到结束，用来吞掉同一 HTTP 请求的重发。 */
  currentSteer: AgentSteer | null
  /** 旧执行退栈后要接棒的那一句。同一时刻只收一条，更多的留在前端待发队列。 */
  nextSteer: AgentSteer | null
}

export interface AgentRunHandoff {
  controller: AbortController
  steer: AgentSteer
}

export interface AgentRunFinish {
  next: AgentRunHandoff | null
}

const STEER_MAX_ID_CHARS = 100
const STEER_MAX_FILE_REFS = 5

const normalizedSteer = (said: AgentSteer): AgentSteer => ({
  id: said.id.trim().slice(0, STEER_MAX_ID_CHARS),
  text: said.text,
  skillIds: [...said.skillIds],
  fileRefs: said.fileRefs.filter((x) => typeof x === 'string' && x.trim()).slice(0, STEER_MAX_FILE_REFS),
})

const sameSteer = (a: AgentSteer, b: AgentSteer): boolean =>
  a.id === b.id && a.text === b.text
  && a.skillIds.length === b.skillIds.length && a.skillIds.every((x, i) => x === b.skillIds[i])
  && a.fileRefs.length === b.fileRefs.length && a.fileRefs.every((x, i) => x === b.fileRefs[i])

export class AgentRunRegistry {
  private readonly runs = new Map<string, RunState>()
  readonly graceMs: number
  readonly keepDetached: boolean

  constructor(graceMs: number, keepDetached = false) {
    if (!Number.isFinite(graceMs) || graceMs <= 0) throw new Error('Agent 重连宽限必须大于 0')
    this.graceMs = graceMs
    this.keepDetached = keepDetached
  }

  get activeCount(): number { return this.runs.size }
  /** 本进程手上正在跑的会话 id（发布交接时报给 supervisor：这几条的请求还得路由回老进程） */
  ids(): string[] { return [...this.runs.keys()] }

  has(id: string): boolean {
    return this.runs.has(id)
  }

  /** 同一会话只能有一个执行者。已有执行者时返回 null，不覆盖。 */
  start(id: string): AbortController | null {
    if (this.runs.has(id)) return null
    const controller = new AbortController()
    this.runs.set(id, {
      controller, detachedUntil: null, currentSteer: null, nextSteer: null,
      progressAt: Date.now(), toolSince: null,
    })
    return controller
  }

  /**
   * 跑动中发送：立刻 abort 当前执行，并把这句话交给 finish() 原子接棒。
   *
   * 不在路由里先 abort、再 start：旧执行此时还在退栈，那样不是 start 得到 409，
   * 就是放开互斥后让两份执行同时写同一条历史。接棒只发生在持有旧 controller 的
   * finish() 里，因此任何时刻运行表都只有一份合法执行者。
   *
   * 同一个 id 的自动重发返回 replay，不会二次打断；同 id 换正文则明确报冲突。
   */
  interject(id: string, said: AgentSteer, accept?: () => void): 'ok' | 'replay' | 'idle' | 'full' | 'conflict' {
    const run = this.runs.get(id)
    if (!run) return 'idle'
    const steer = normalizedSteer(said)
    if (!steer.id) return 'conflict'

    for (const existing of [run.currentSteer, run.nextSteer]) {
      if (!existing || existing.id !== steer.id) continue
      return sameSteer(existing, steer) ? 'replay' : 'conflict'
    }

    // 已经因停止、停机或上一条转向进入退栈阶段时，不能再改写这次接棒。
    if (run.controller.signal.aborted || run.nextSteer) return run.nextSteer ? 'full' : 'idle'
    accept?.()
    run.nextSteer = steer
    run.controller.abort('steer')
    return 'ok'
  }

  /** 原 NDJSON 流丢了：任务先留着，等浏览器回来续租。 */
  detach(id: string, at = Date.now()): boolean {
    const run = this.runs.get(id)
    if (!run) return false
    run.detachedUntil = at + this.graceMs
    return true
  }

  /** GET 会话就是重连心跳；只给已经断流的任务续租，不影响还连着的流。 */
  touch(id: string, at = Date.now()): boolean {
    const run = this.runs.get(id)
    if (!run || run.detachedUntil === null) return false
    run.detachedUntil = at + this.graceMs
    return true
  }

  /**
   * 只收掉自己启动的执行者。若它是被 steer 打断的，就在同一临界区内装上接棒者。
   * 返回 null 表示调用者已经不是当前执行者，绝不能误删或启动任何东西。
   */
  finish(id: string, controller: AbortController): AgentRunFinish | null {
    const run = this.runs.get(id)
    if (!run || run.controller !== controller) return null
    if (run.nextSteer) {
      const steer = run.nextSteer
      const next = new AbortController()
      this.runs.set(id, {
        controller: next,
        detachedUntil: run.detachedUntil,
        currentSteer: steer,
        nextSteer: null,
        // 接棒是新的一轮，活性从此刻重新计时；否则旧轮攒下的静默会误判新轮卡死。
        progressAt: Date.now(),
        toolSince: null,
      })
      return { next: { controller: next, steer } }
    }
    this.runs.delete(id)
    return { next: null }
  }

  abort(id: string, reason: AgentAbortReason): boolean {
    const run = this.runs.get(id)
    if (!run) return false
    // 明确停止/停机必须连尚未接棒的新消息一起取消；否则用户按停止后它反而又跑起来。
    if (reason !== 'steer') run.nextSteer = null
    if (run.controller.signal.aborted) return reason !== 'steer'
    // 留在表里直到执行函数 finally 调 finish；否则旧执行还在退栈时新执行就能插进来。
    run.controller.abort(reason)
    return true
  }

  /* 不提供 abortOthers：不同会话可以并发；互斥只管同一条会话。 */

  abortAll(reason: AgentAbortReason): number {
    let count = 0
    for (const id of [...this.runs.keys()]) if (this.abort(id, reason)) count++
    return count
  }

  /** 当前这份执行是不是已经收到过 abort。看门狗靠它分清「僵尸」和「同名的新一轮」 */
  aborted(id: string): boolean {
    return this.runs.get(id)?.controller.signal.aborted ?? false
  }

  /** 这条执行还活着。任何一帧往流上写的事件都算数（server.ts 包了 emit）。 */
  progress(id: string, at = Date.now()): void {
    const run = this.runs.get(id)
    if (run) run.progressAt = at
  }

  /**
   * 进/出工具相位。由 `deliveries.onToolPhase` 驱动，服务端在启动时接上。
   *
   * 分相位是因为两种静默的合法上限差一个数量级：空闲相位（在等模型）由
   * `LLM_RETRY_TOTAL_MS` 兜到 10 分钟；工具相位可能是一支视频，`waitForJob`
   * 兜到 20 分钟。用一个阈值的话，要么误杀视频，要么等模型要等半小时。
   */
  markTool(id: string, active: boolean, at = Date.now()): void {
    const run = this.runs.get(id)
    if (!run) return
    run.toolSince = active ? at : null
    run.progressAt = at
  }

  /**
   * **卡死兜底。返回该被掐掉的会话 id。**
   *
   * 为什么非有不可：2026-09-16 查 某用户 的卡顿时量到一段 **1761 秒（29.4 分钟）**
   * 的死寂。逐层查下来，每一步其实都是有界的 —— 模型 10 分钟、`waitForJob` 20 分钟、
   * 单次 `getJob` 10 秒 —— **可是整一轮没有任何人兜底**。而生产用的是
   * `keepDetached`，`sweep()` 直接返回空；`server.ts` 里又只在 `!agentRuns.has()`
   * 时才续跑。于是一条卡住的执行留在表里，续跑永远进不来，库里的 `status='running'`
   * 让前端一直渲染「连接已恢复，任务继续进行中…」—— 用户看到的正是这句话配上没反应。
   *
   * 掐掉之后走的是和 'reconnect-timeout' 同一条路：会话保持 `running`、这一次请求
   * **不**标 finished，执行退栈后 `resumeAgentSession` 就能接手续跑。
   *
   * 只 abort，不从表里强删。强删能让续跑早一点进来，但万一那条执行根本不理会
   * abort（它 hang 在一个跟 signal 无关的 promise 上），就会有两份执行同时写同一条
   * 历史 —— 那比卡住坏得多。掐不动的情况下面由调用方大声记一条日志。
   */
  stalled(limits: { idleMs: number; toolMs: number }, at = Date.now()): string[] {
    const out: string[] = []
    for (const [id, run] of this.runs) {
      if (run.controller.signal.aborted) continue
      const limit = run.toolSince !== null ? limits.toolMs : limits.idleMs
      if (at - run.progressAt > limit) out.push(id)
    }
    return out
  }

  /** 返回被宽限期收掉的会话 id，便于服务端记日志。 */
  sweep(at = Date.now()): string[] {
    if (this.keepDetached) return []
    const expired: string[] = []
    for (const [id, run] of this.runs) {
      if (run.detachedUntil !== null && run.detachedUntil <= at) {
        if (this.abort(id, 'reconnect-timeout')) expired.push(id)
      }
    }
    return expired
  }
}
