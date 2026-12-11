/**
 * Stage 6/7 reference-video panel.
 *
 * This module deliberately stops at objective media analysis: source media,
 * measured metadata, scene cuts and selectable time ranges. Stage 7 adds an
 * explicit extraction action after a saved selection. The server returns
 * reviewable events and a difference draft; this panel never applies it.
 */

const html = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]))

const number = (value, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

const statusOf = (value) => ['ready', 'queued', 'running', 'completed', 'failed', 'cancelled'].includes(value)
  ? value : 'ready'
const statusLabel = (value) => ({ready:'待分析', queued:'排队中', running:'分析中', completed:'已完成', failed:'失败', cancelled:'已取消'})[statusOf(value)]

const terminal = (value) => ['completed', 'failed', 'cancelled'].includes(value)

const uid = () => `refui_${crypto.randomUUID().replace(/-/g, '')}`

/**
 * Install the panel in an existing director root.
 *
 * Host methods are intentionally passed in rather than importing the canvas
 * API. This keeps the editor usable in readonly/replay hosts and makes the
 * project/canvas guard a host responsibility.
 */
export function installDirectorReferencePanel({
  root,
  host = {},
  getRevision = () => 0,
  status = () => {},
  save = async () => true,
  isDirty = () => false,
  isClosed = () => false,
} = {}) {
  if (!root) throw new Error(((window.popT?window.popT("workflow:referencePanelMissing"):"导演台参考面板缺少根节点")))

  const scope = String(host.sceneId || host.nodeId || host.canvasId || 'director')
  const storageKey = `director-reference:${scope}`
  const readLocal = () => {
    try { return JSON.parse(localStorage.getItem(storageKey) || '{}') || {} } catch { return {} }
  }
  const writeLocal = (value) => {
    try { localStorage.setItem(storageKey, JSON.stringify(value)) } catch { /* private mode */ }
  }

  const state = {
    open: false,
    busy: false,
    loading: false,
    data: { sources: [], references: [] },
    sourceId: readLocal().sourceId || '',
    referenceId: readLocal().referenceId || '',
    analysisId: readLocal().analysisId || '',
    eventTaskId: readLocal().eventTaskId || '',
    eventTask: null,
    motionTask: null,
    motionBusy: false,
    motionStatus: '',
    motionActors: Number(readLocal().motionActors || 1) === 2 ? 2 : 1,
    motionSampleRate: [5, 10, 15].includes(Number(readLocal().motionSampleRate)) ? Number(readLocal().motionSampleRate) : 10,
    motionBindingIds: Array.isArray(readLocal().motionBindingIds) ? readLocal().motionBindingIds : [],
    sourceIn: readLocal().sourceIn ?? '',
    sourceOut: readLocal().sourceOut ?? '',
    selected: new Set(readLocal().selected || []),
    error: '',
    poll: null,
    eventPoll: null,
  }

  const persist = (extra = {}) => writeLocal({
    sourceId: state.sourceId,
    referenceId: state.referenceId,
    analysisId: state.analysisId,
    sourceIn: state.sourceIn,
    sourceOut: state.sourceOut,
    selected: [...state.selected],
    eventTaskId: state.eventTaskId,
    motionTaskId: state.motionTask?.id || '',
    motionActors: state.motionActors,
    motionSampleRate: state.motionSampleRate,
    motionBindingIds: state.motionBindingIds,
    ...extra,
  })

  const panel = document.createElement('section')
  panel.className = 'dc-reference-panel'
  panel.dataset.referencePanel = 'true'
  panel.hidden = true
  root.append(panel)

  const nav = root.querySelector('nav')
  const navButton = document.createElement('button')
  navButton.type = 'button'
  navButton.className = 'dc-reference-nav'
  navButton.dataset.referenceNav = 'true'
  navButton.setAttribute('aria-label', '参考视频')
  navButton.title = '参考视频'
  navButton.innerHTML = '<span aria-hidden="true">▶</span><span class="dc-reference-nav-label">参考视频</span>'

  const ensureNav = () => {
    const current = root.querySelector('[data-reference-nav]')
    if (current) return
    const target = root.querySelector('nav')
    if (!target) return
    const spacer = target.querySelector('.dc-spacer')
    target.insertBefore(navButton, spacer || null)
  }
  const navObserver = new MutationObserver(ensureNav)
  if (nav) navObserver.observe(nav, { childList: true })
  ensureNav()

  const source = () => state.data.sources.find((item) => item.id === state.sourceId) || null
  const referenceMatchesSource = (item) => !state.sourceId
    || item?.source?.nodeId === state.sourceId
    || item?.sourceNodeId === state.sourceId
  const reference = () => state.data.references.find((item) => item.id === state.referenceId && referenceMatchesSource(item))
    || state.data.references.find((item) => item.nodeId === host.nodeId && referenceMatchesSource(item))
    || null
  const analysis = () => {
    const ref = reference()
    if (!ref) return null
    if (state.analysisId && Array.isArray(ref.analyses)) {
      const exact = ref.analyses.find((item) => item.id === state.analysisId)
      if (exact) return exact
    }
    return ref.analysis || ref.analyses?.[0] || null
  }
  const sourceUrl = (item) => {
    const value = item?.url || item?.path || item?.media?.url || ''
    if (!value) return ''
    if (/^(?:blob:|data:|https?:\/\/)/i.test(value)) return value
    try { return typeof host.media === 'function' ? host.media(value) : value } catch { return value }
  }

  const refStatus = (item) => statusOf(item?.status || item?.analysis?.status)
  const requestPayload = (kind, payload) => {
    const key = `${storageKey}:pending`
    const pending = { kind, payload, savedAt: Date.now() }
    try { localStorage.setItem(key, JSON.stringify(pending)) } catch { /* private mode */ }
    return () => { try { localStorage.removeItem(key) } catch {} }
  }

  // A retry keeps exactly the same request id. This is safe for an uncertain
  // network response because the server's request id is idempotent.
  const call = async (kind, payload, fn) => {
    const clear = requestPayload(kind, payload)
    let last
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const result = await fn(payload)
        clear()
        return result
      } catch (error) {
        last = error
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 260))
      }
    }
    throw last || new Error(((window.popT?window.popT("workflow:referenceVideoRequestFailed"):"参考视频请求失败")))
  }

  // Every new mutation gets a fresh id; `call()` closes over that payload so a
  // transport retry (or a recovered pending request) reuses the same id.
  const requestId = (kind = 'operation') => {
    const value = uid()
    persist({ [`${kind}RequestId`]: value })
    return value
  }

  const clearPoll = () => {
    if (state.poll) clearTimeout(state.poll)
    state.poll = null
  }

  const clearEventPoll = () => {
    if (state.eventPoll) clearTimeout(state.eventPoll)
    state.eventPoll = null
  }

  const scheduleEventPoll = () => {
    clearEventPoll()
    const ref = reference(); const task = state.eventTask
    if (!state.open || !ref || !task || terminal(statusOf(task.status)) || typeof host.getReferenceEvents !== 'function') return
    state.eventPoll = setTimeout(async () => {
      state.eventPoll = null
      try {
        const fresh = await host.getReferenceEvents(ref.id, task.id)
        const next = fresh?.task || fresh?.extraction || fresh
        if (next) { state.eventTask = next; state.eventTaskId = next.id || state.eventTaskId; persist(); render() }
      } catch (error) {
        state.error = error instanceof Error ? error.message : String(error)
        render()
      }
      scheduleEventPoll()
    }, 1400)
  }

  const schedulePoll = () => {
    clearPoll()
    const ref = reference()
    const current = analysis()
    if (!state.open || !ref || !current || terminal(statusOf(current.status)) || typeof host.getReference !== 'function') return
    state.poll = setTimeout(async () => {
      state.poll = null
      try {
        const fresh = await host.getReference(ref.id, current.id)
        if (fresh) {
          const index = state.data.references.findIndex((item) => item.id === ref.id)
          if (index >= 0) state.data.references[index] = fresh
          state.analysisId = fresh.analysis?.id || current.id
          persist()
          render()
        }
      } catch (error) {
        state.error = error instanceof Error ? error.message : String(error)
        render()
      }
      schedulePoll()
    }, 1400)
  }

  const refresh = async () => {
    if (typeof host.listReferenceVideos !== 'function') {
      state.error = '当前画布尚未提供参考视频服务'
      render()
      return
    }
    state.loading = true
    state.error = ''
    render()
    try {
      const result = await host.listReferenceVideos()
      const isVideoSource = (item) => {
        const kind = String(item?.kind || item?.type || item?.media?.kind || '').toLowerCase()
        if (kind) return kind === 'video' || kind === 'movie'
        const url = String(item?.url || item?.path || '')
        return !url || /\.(?:mp4|mov|webm|m4v|avi|mkv)(?:$|[?#])/i.test(url)
      }
      state.data = {
        sources: (Array.isArray(result?.sources) ? result.sources : []).filter(isVideoSource).slice().sort((a, b) => Number(Boolean(b.linked)) - Number(Boolean(a.linked))),
        references: Array.isArray(result?.references) ? result.references : [],
      }
      if (!source() && state.data.sources[0]) state.sourceId = state.data.sources[0].id
      if (!reference() && state.data.references[0]) {
        state.referenceId = state.data.references[0].id
        state.analysisId = state.data.references[0].analysis?.id || ''
      }
      if (state.eventTask && state.eventTask.referenceVideoId !== reference()?.id) {
        state.eventTask = null; state.eventTaskId = ''
      }
      const current = analysis()
      if (current?.result?.segments && !state.selected.size) state.selected = new Set(current.result.segments.map((item) => item.id))
      if (typeof host.listReferenceEvents === 'function' && reference()) {
        try {
          const tasks = await host.listReferenceEvents(reference().id)
          const currentSelectionId = reference()?.selection?.id
          const latest = Array.isArray(tasks?.tasks)
            ? tasks.tasks.find((task) => !currentSelectionId || task.selectionId === currentSelectionId) || null
            : null
          if (latest) { state.eventTask = latest; state.eventTaskId = latest.id || state.eventTaskId }
          else if (currentSelectionId) { state.eventTask = null; state.eventTaskId = '' }
        } catch { /* older hosts may not expose Stage 7 yet */ }
      }
      if (typeof host.listMotionCaptures === 'function' && reference()) {
        try {
          const tasks = await host.listMotionCaptures(reference().id)
          const currentSelectionId = reference()?.selection?.id
          const latestMotion = Array.isArray(tasks?.tasks)
            ? tasks.tasks.find((task) => !currentSelectionId || task.selectionId === currentSelectionId) || null
            : null
          state.motionTask = latestMotion ? { ...latestMotion, imported: typeof host.getMotionCaptureImported === 'function' && host.getMotionCaptureImported(latestMotion.id) } : null
        } catch { /* older hosts may not expose Stage 8 yet */ }
      }
      persist()
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error)
    } finally {
      state.loading = false
      render()
      schedulePoll()
      scheduleEventPoll()
    }
  }

  const recoverPending = async () => {
    let pending
    try { pending = JSON.parse(localStorage.getItem(`${storageKey}:pending`) || 'null') } catch { pending = null }
    if (!pending || !pending.payload) return
    if (Date.now() - number(pending.savedAt, 0) > 24 * 60 * 60 * 1000) {
      try { localStorage.removeItem(`${storageKey}:pending`) } catch {}
      return
    }
    const motionKind = ['motion-import', 'motion-draft', 'motion-remove'].includes(pending.kind)
    const fn = pending.kind === 'analyze' ? host.analyzeReference : pending.kind === 'select' ? host.selectReference : pending.kind === 'extract' ? host.extractReferenceEvents : pending.kind === 'motion-import' ? host.importMotionCapture : pending.kind === 'motion-draft' ? host.motionCaptureDraft : pending.kind === 'motion-remove' ? host.removeMotionCapture : null
    if (!fn || state.busy) return
    state.busy = true; state.error = ''; render()
    try {
      const callFn = motionKind ? (payload) => fn(payload.referenceVideoId, payload.taskId, payload.input) : fn
      const result = await call(pending.kind, pending.payload, callFn)
      const ref = result?.reference || result
      if (ref?.id) {
        state.referenceId = ref.id
        const index = state.data.references.findIndex((item) => item.id === ref.id)
        if (index >= 0) state.data.references[index] = ref
        else state.data.references.unshift(ref)
      }
      if (pending.kind === 'analyze') state.analysisId = result?.analysisId || ref?.analysis?.id || state.analysisId
      if (pending.kind === 'extract') {
        state.eventTask = result?.task || result?.extraction || result
        state.eventTaskId = state.eventTask?.id || state.eventTaskId
      }
      if (motionKind) {
        if (result?.scene && typeof host.applyScene === 'function') host.applyScene(result.scene)
        state.motionTask = { ...(state.motionTask || {}), ...(result?.task || {}), id: pending.payload.taskId, imported: pending.kind === 'motion-import' }
        state.motionStatus = pending.kind === 'motion-remove' ? '已删除动作捕捉关键帧' : pending.kind === 'motion-import' ? '已导入导演台' : '草稿已生成，请检查动作时间轴'
      }
      status('已恢复上次参考视频请求')
      persist()
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error)
    } finally {
      state.busy = false; render(); schedulePoll(); scheduleEventPoll()
    }
  }

  const saveBeforeMutation = async () => {
    if (host.readonly) throw new Error(((window.popT?window.popT("workflow:readOnlyVideoAnalysis"):"当前场景为只读，无法分析参考视频")))
    if (!isDirty()) return
    const ok = await save()
    if (ok === false) throw new Error(((window.popT?window.popT("workflow:saveSceneBeforeAnalysis"):"请先保存当前场景，再分析参考视频")))
  }

  const analyzeReference = async () => {
    const selectedSource = source()
    if (!selectedSource) throw new Error(((window.popT?window.popT("workflow:selectVideoNode"):"请先选择一个视频节点")))
    if (typeof host.analyzeReference !== 'function') throw new Error(((window.popT?window.popT("workflow:videoAnalysisUnavailable"):"当前画布尚未提供参考视频分析服务")))
    const sourceIn = state.sourceIn === '' ? undefined : number(state.sourceIn)
    const sourceOut = state.sourceOut === '' ? undefined : number(state.sourceOut)
    if (sourceIn !== undefined && sourceIn < 0) throw new Error(((window.popT?window.popT("workflow:negativeStart"):"开始时间不能小于 0")))
    if (sourceOut !== undefined && sourceOut <= (sourceIn ?? 0)) throw new Error(((window.popT?window.popT("workflow:invalidEnd"):"结束时间必须大于开始时间")))
    await saveBeforeMutation()
    const payload = {
      sourceNodeId: selectedSource.id,
      sourceIn,
      sourceOut,
      baseRevision: Number(getRevision()),
      requestId: requestId('analyze'),
    }
    state.busy = true
    state.error = ''
    render()
    try {
      const result = await call('analyze', payload, host.analyzeReference)
      const ref = result?.reference || result
      if (ref?.id) state.referenceId = ref.id
      state.analysisId = result?.analysisId || ref?.analysis?.id || ''
      if (ref?.id) {
        const index = state.data.references.findIndex((item) => item.id === ref.id)
        if (index >= 0) state.data.references[index] = ref
        else state.data.references.unshift(ref)
      }
      state.selected.clear()
      persist()
      status('参考视频分析任务已提交')
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error)
      status(`参考视频分析失败：${state.error}`)
    } finally {
      state.busy = false
      render()
      schedulePoll()
    }
  }

  const cancelReference = async () => {
    const ref = reference(); const current = analysis()
    if (!ref || !current || typeof host.cancelReference !== 'function') return
    state.busy = true; render()
    try {
      const result = await call('cancel', { referenceVideoId: ref.id, analysisId: current.id }, host.cancelReference)
      const index = state.data.references.findIndex((item) => item.id === ref.id)
      if (index >= 0) state.data.references[index] = result?.reference || result
      status('已取消参考视频分析')
    } catch (error) { state.error = error instanceof Error ? error.message : String(error) }
    finally { state.busy = false; render(); schedulePoll() }
  }

  const selectReference = async () => {
    const ref = reference(); const current = analysis()
    if (!ref || !current || current.status !== 'completed') throw new Error(((window.popT?window.popT("workflow:analyzeReferenceFirst"):"请先完成一项参考视频分析")))
    if (!state.selected.size) throw new Error(((window.popT?window.popT("workflow:selectReferenceSegment"):"至少选择一个参考片段")))
    if (typeof host.selectReference !== 'function') throw new Error(((window.popT?window.popT("workflow:referenceSaveUnavailable"):"当前画布尚未提供参考片段保存服务")))
    await saveBeforeMutation()
    const payload = {
      referenceVideoId: ref.id,
      analysisId: current.id,
      segmentIds: [...state.selected],
      expectedRevision: Number(getRevision()),
      requestId: requestId('select'),
    }
    state.busy = true; state.error = ''; render()
    try {
      const result = await call('select', payload, host.selectReference)
      const index = state.data.references.findIndex((item) => item.id === ref.id)
      if (index >= 0) state.data.references[index] = result?.reference || result
      status('参考片段已保存，可供下一阶段导入')
      state.eventTask = null; state.eventTaskId = ''
      persist()
    } catch (error) { state.error = error instanceof Error ? error.message : String(error) }
    finally { state.busy = false; render(); schedulePoll() }
  }

  const extractReferenceEvents = async () => {
    const ref = reference(); const current = analysis()
    if (!ref || !current || current.status !== 'completed') throw new Error(((window.popT?window.popT("workflow:completeReferenceAnalysis"):"请先完成参考视频分析")))
    if (!ref.selection?.id) throw new Error(((window.popT?window.popT("workflow:saveReferenceSelection"):"请先保存参考片段选择")))
    if (typeof host.extractReferenceEvents !== 'function') throw new Error(((window.popT?window.popT("workflow:referenceExtractionUnavailable"):"当前画布尚未提供运镜与表演提取服务")))
    if (!state.selected.size) throw new Error(((window.popT?window.popT("workflow:selectReferenceSegment"):"至少选择一个参考片段")))
    await saveBeforeMutation()
    const payload = {
      referenceVideoId: ref.id,
      selectionId: ref.selection.id,
      analysisId: ref.selection.analysisId || current.id,
      segmentIds: [...state.selected],
      expectedRevision: Number(getRevision()),
      requestId: requestId('extract'),
    }
    state.busy = true; state.error = ''; render()
    try {
      const result = await call('extract', payload, host.extractReferenceEvents)
      state.eventTask = result?.task || result?.extraction || result
      state.eventTaskId = state.eventTask?.id || result?.id || ''
      persist()
      status('运镜与表演提取任务已提交')
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error)
      status(`运镜与表演提取失败：${state.error}`, true)
    } finally { state.busy = false; render(); scheduleEventPoll(); schedulePoll() }
  }

  const cancelReferenceEvents = async () => {
    const ref = reference(); const task = state.eventTask
    if (!ref || !task || typeof host.cancelReferenceEvents !== 'function') return
    state.busy = true; render()
    try {
      const result = await call('extract-cancel', { referenceVideoId: ref.id, taskId: task.id }, host.cancelReferenceEvents)
      state.eventTask = result?.task || result?.extraction || result
      status('已取消运镜与表演提取')
    } catch (error) { state.error = error instanceof Error ? error.message : String(error) }
    finally { state.busy = false; render(); scheduleEventPoll() }
  }

  const motionCharacters = () => typeof host.getMotionCharacters === 'function' ? host.getMotionCharacters() : []
  const motionBindings = () => {
    const available = motionCharacters().filter((character) => !character.locked)
    const used = new Set()
    return Array.from({ length: state.motionActors }, (_, actorIndex) => {
      const selected = available.find((character) => character.id === state.motionBindingIds[actorIndex] && !used.has(character.id)) || available.find((character) => !used.has(character.id))
      if (selected) used.add(selected.id)
      return selected ? { actorIndex, targetObjectId: selected.id } : null
    }).filter(Boolean)
  }
  const captureReferenceMotion = async () => {
    const ref = reference(); const current = analysis()
    if (!ref?.selection?.id || !current?.id || current.status !== 'completed') throw new Error(((window.popT?window.popT("workflow:saveReferenceSelection"):"请先保存参考片段选择")))
    if (typeof host.captureReferenceMotion !== 'function') throw new Error(((window.popT?window.popT("workflow:videoMocapUnavailable"):"当前画布尚未提供视频动作捕捉服务")))
    const characters = motionCharacters()
    if (characters.filter((character) => !character.locked).length < state.motionActors) throw new Error(`当前导演台至少需要 ${state.motionActors} 个未锁定角色`)
    await saveBeforeMutation()
    const segments = (current.result?.segments || []).filter((segment) => state.selected.has(segment.id)).map((segment) => ({ id: segment.id, in: number(segment.in), out: number(segment.out) }))
    if (!segments.length) throw new Error(((window.popT?window.popT("workflow:selectReferenceSegment"):"至少选择一个参考片段")))
    const bindings = motionBindings()
    if (bindings.length < state.motionActors || new Set(bindings.map((binding) => binding.targetObjectId)).size !== bindings.length) throw new Error(((window.popT?window.popT("workflow:uniqueUnlockedCharacters"):"每个人物必须绑定不同的未锁定角色")))
    const payload = { sourceNodeId: state.sourceId, selectionId: ref.selection.id, analysisId: ref.selection.analysisId || current.id, segmentIds: segments.map((segment) => segment.id), segments, expectedRevision: Number(getRevision()), requestId: requestId('motion'), numActors: state.motionActors, sampleRate: state.motionSampleRate, options: { smooth: true, fillGaps: true, footLock: true, rootMotion: true } }
    state.motionBusy = true; state.motionStatus = '准备在浏览器本地捕捉姿态…'; state.error = ''; render()
    try {
      const result = await host.captureReferenceMotion(ref.id, payload, (message) => { state.motionStatus = String(message || '动作捕捉运行中'); render() })
      state.motionTask = result?.task || result
      state.motionStatus = '动作捕捉完成，可生成动作草稿'; persist(); status('视频动作捕捉完成，姿态数据已保存到当前工程')
    } catch (error) { state.error = error instanceof Error ? error.message : String(error); state.motionStatus = '动作捕捉失败'; status(`视频动作捕捉失败：${state.error}`, true) }
    finally { state.motionBusy = false; render() }
  }

  const motionDraft = async (commit = false) => {
    const ref = reference(); const task = state.motionTask
    if (!ref || !task?.id) throw new Error(((window.popT?window.popT("workflow:completeMocapFirst"):"请先完成视频动作捕捉")))
    const fn = commit ? host.importMotionCapture : host.motionCaptureDraft
    if (typeof fn !== 'function') throw new Error(((window.popT?window.popT("workflow:motionDraftUnavailable"):"当前画布尚未提供动作草稿服务")))
    const input = { requestId: requestId(commit ? 'motionImport' : 'motionDraft'), expectedRevision: Number(getRevision()), bindings: motionBindings(), options: { smooth: true, fillGaps: true, footLock: true, rootMotion: true } }
    state.motionBusy = true; state.error = ''; render()
    try {
      const result = await call(commit ? 'motion-import' : 'motion-draft', { referenceVideoId: ref.id, taskId: task.id, input }, (payload) => fn(payload.referenceVideoId, payload.taskId, payload.input))
      if (commit) {
        if (result?.scene && typeof host.applyScene === 'function') host.applyScene(result.scene)
        state.motionTask = { ...task, ...(result?.task || {}), imported: true }
        status('动作捕捉已导入导演台，可继续调整或撤销')
      } else status(`动作草稿已生成：${result?.draft?.stats?.keyframes || 0} 个关键帧`)
      state.motionStatus = commit ? '已导入导演台' : '草稿已生成，请检查动作时间轴'
    }
    catch (error) { state.error = error instanceof Error ? error.message : String(error); status(state.error, true) }
    finally { state.motionBusy = false; render() }
  }

  const removeMotion = async () => {
    const ref = reference(); const task = state.motionTask
    if (!ref || !task?.id || typeof host.removeMotionCapture !== 'function') return
    state.motionBusy = true; render()
    try {
      const input = { requestId: requestId('motionRemove'), expectedRevision: Number(getRevision()) }
      const result = await call('motion-remove', { referenceVideoId: ref.id, taskId: task.id, input }, (payload) => host.removeMotionCapture(payload.referenceVideoId, payload.taskId, payload.input))
      if (result?.scene && typeof host.applyScene === 'function') host.applyScene(result.scene)
      state.motionStatus = '已删除动作捕捉关键帧'; status('动作捕捉已从导演台删除，可重新绑定'); state.motionTask = { ...task, ...(result?.task || {}), imported: false }
    }
    catch (error) { state.error = error instanceof Error ? error.message : String(error); status(state.error, true) }
    finally { state.motionBusy = false; render() }
  }

  const formatTime = (value) => `${number(value).toFixed(2)}s`
  const boundaryLabel = (value) => ({ source: '源边界', detected: '检测切点', sampled: '采样边界' }[value] || '未知边界')

  function render() {
    const ref = reference(); const current = analysis(); const selectedSource = source(); const eventTask = state.eventTask
    const result = current?.result || null
    const segments = Array.isArray(result?.segments) ? result.segments : []
    if (segments.length) {
      const valid = new Set(segments.map((item) => item.id))
      state.selected = new Set([...state.selected].filter((id) => valid.has(id)))
    }
    const readOnly = Boolean(host.readonly)
    const canAnalyze = Boolean(selectedSource && !readOnly && !state.busy)
    const statusText = current ? statusOf(current.status) : '未分析'
    const warning = current?.error || state.error || (!current && '请先分析参考视频')
    const confidenceNote = result ? '<span class="dc-reference-confidence">阶段 6 只测量切点；保存片段后可进入阶段 7 提取运镜与表演。</span>' : ''
    const sourceOptions = state.data.sources.map((item) => `<option value="${html(item.id)}" ${item.id === state.sourceId ? 'selected' : ''}>${item.linked ? '已连线 · ' : ''}${html(item.name || item.id)}</option>`).join('')
    const metadata = result?.source || selectedSource?.media || {}
    const cuts = Array.isArray(result?.cuts) ? result.cuts : []
    const selectedCount = state.selected.size
    const analyses = Array.isArray(ref?.analyses) ? ref.analyses : (current ? [current] : [])
    const historyBlock = analyses.length
      ? `<details class="dc-reference-history" open><summary>分析历史（${analyses.length}）</summary>${analyses.map((item) => `<button type="button" class="dc-reference-history-row ${item.id === current?.id ? 'active' : ''}" data-reference-analysis="${html(item.id)}"><span>${html(item.id)}</span><small>${html(statusLabel(item.status))} · ${new Date(number(item.createdAt, Date.now())).toLocaleString()}</small></button>`).join('')}</details>`
      : ''
    const segmentHtml = segments.map((segment) => {
      const checked = state.selected.has(segment.id) ? 'checked' : ''
      const disabled = statusText !== 'completed' || readOnly ? 'disabled' : ''
      return `<label class="dc-reference-segment"><input type="checkbox" data-reference-segment="${html(segment.id)}" ${checked} ${disabled}><span><b>${html(segment.id)}</b> ${formatTime(segment.in)}–${formatTime(segment.out)} · ${formatTime(segment.duration)}</span><small>${boundaryLabel(segment.startBoundary)} → ${boundaryLabel(segment.endBoundary)}</small></label>`
    }).join('')
    const segmentsBlock = segments.length
      ? `<div class="dc-reference-segments"><div class="dc-reference-segment-title"><strong>选择参考片段</strong><span>${selectedCount}/${segments.length}</span></div>${segmentHtml}</div>`
      : ''
    const eventResult = eventTask?.result || null
    const eventShots = Array.isArray(eventResult?.shots) ? eventResult.shots : []
    const eventRows = eventShots.flatMap((shot) => [
      ...(Array.isArray(shot.cameraEvents) ? shot.cameraEvents.map((event) => ({ ...event, kind: '运镜', shotId: shot.shotId })) : []),
      ...(Array.isArray(shot.beats) ? shot.beats.map((event) => ({ ...event, kind: '表演', shotId: shot.shotId })) : []),
    ])
    const eventStatus = eventTask ? statusOf(eventTask.status) : ''
    const eventBlock = ref?.selection?.id
      ? `<section class="dc-reference-events"><div class="dc-reference-segment-title"><strong>阶段 7：运镜与表演</strong><span>${html(eventStatus ? statusLabel(eventStatus) : '未提取')}</span></div>
        <div class="dc-reference-actions"><button type="button" data-reference-action="extract" class="dc-primary" ${readOnly || state.busy || ['queued', 'running'].includes(eventStatus) ? 'disabled' : ''}>提取运镜与表演</button>${['queued', 'running'].includes(eventStatus) ? '<button type="button" data-reference-action="extract-cancel" class="dc-secondary">取消任务</button>' : ''}</div>
        ${eventTask?.id ? `<p class="dc-reference-status">任务：${html(eventTask.id)} · ${html(statusLabel(eventStatus))}</p>` : ''}
        ${eventResult ? `<p class="dc-reference-event-summary">事件 ${eventRows.length} · 镜头 ${eventShots.length} · 算法 ${html(eventResult.algorithm || '本地分析')}</p>${eventRows.length ? `<div class="dc-reference-event-list">${eventRows.map((event) => `<div class="dc-reference-event"><b>${html(event.kind)}</b><span>${html(event.shotId)} · ${formatTime(event.start)}–${formatTime(event.end)}</span><small>置信度 ${Math.round(number(event.confidence) * 100)}%</small></div>`).join('')}</div>` : '<p class="dc-hint">没有检测到可审阅事件。</p>'}${eventResult.warnings?.length ? `<p class="dc-reference-warning">${eventResult.warnings.map((item) => html(item)).join('<br>')}</p>` : ''}${eventResult.draft ? `<p class="dc-reference-draft-ok">已生成差异草稿：${eventResult.draft.commands?.length || 0} 条命令，需在导演台复核后手动应用。</p>` : eventResult.draftError ? `<p class="dc-reference-warning">${html(eventResult.draftError)}</p>` : ''}` : '<p class="dc-hint">先保存参考片段，再运行阶段 7 提取。</p>'}
      </section>`
      : ''
    const characters = motionCharacters().filter((character) => !character.locked)
    const motionTask = state.motionTask
    const motionStatus = motionTask?.status || ''
    const motionStatusLabel = motionTask ? statusLabel(motionTask.status) : (state.motionStatus ? '准备中' : '未捕捉')
    const motionBlock = ref?.selection?.id
      ? `<section class="dc-reference-events dc-reference-motion"><div class="dc-reference-segment-title"><strong>阶段 8：动作捕捉与骨架重定向</strong><span>${html(motionStatusLabel)}</span></div>
        <p class="dc-hint">浏览器本地运行姿态识别，只把稀疏姿态点写入当前工程；原始视频不会上传。</p>
        <div class="dc-reference-range"><label>人物数<select data-motion-actors ${state.motionBusy ? 'disabled' : ''}><option value="1" ${state.motionActors === 1 ? 'selected' : ''}>1 人</option><option value="2" ${state.motionActors === 2 ? 'selected' : ''}>2 人</option></select></label><label>采样率<select data-motion-rate ${state.motionBusy ? 'disabled' : ''}><option value="5" ${state.motionSampleRate === 5 ? 'selected' : ''}>5 fps</option><option value="10" ${state.motionSampleRate === 10 ? 'selected' : ''}>10 fps</option><option value="15" ${state.motionSampleRate === 15 ? 'selected' : ''}>15 fps</option></select></label></div>
        <div class="dc-hint">绑定目标（可重绑定）：${Array.from({ length: state.motionActors }, (_, actorIndex) => { const selected = motionBindings().find((binding) => binding.actorIndex === actorIndex); return `<label>人物 ${actorIndex + 1}<select data-motion-binding="${actorIndex}" ${state.motionBusy ? 'disabled' : ''}>${characters.map((character) => `<option value="${html(character.id)}" ${selected?.targetObjectId === character.id ? 'selected' : ''}>${html(character.name || character.id)}</option>`).join('')}</select></label>` }).join('') || '当前没有可绑定角色'}</div>
        <div class="dc-reference-actions"><button type="button" data-reference-action="motion-capture" class="dc-primary" ${readOnly || state.motionBusy || characters.length < state.motionActors ? 'disabled' : ''}>开始本地动作捕捉</button>${motionTask?.status === 'completed' ? `<button type="button" data-reference-action="motion-draft" class="dc-secondary" ${readOnly || state.motionBusy ? 'disabled' : ''}>生成动作草稿</button><button type="button" data-reference-action="motion-import" class="dc-primary" ${readOnly || state.motionBusy ? 'disabled' : ''}>导入导演台</button>${motionTask.imported ? `<button type="button" data-reference-action="motion-remove" class="dc-secondary" ${readOnly || state.motionBusy ? 'disabled' : ''}>删除捕捉</button>` : ''}` : ''}</div>
        ${state.motionStatus ? `<p class="dc-reference-status">${html(state.motionStatus)}</p>` : ''}${motionTask?.result?.metadata ? `<p class="dc-reference-event-summary">姿态帧 ${html(motionTask.result.metadata.frameCount)} · 人物样本 ${html(motionTask.result.metadata.actorSamples)} · 时长 ${formatTime(motionTask.result.metadata.duration)}</p>` : ''}
      </section>` : ''
    panel.innerHTML = `<header class="dc-reference-head"><div><strong>参考视频</strong><p class="dc-hint">按工程与画布登记，先分析再选择可审阅片段。</p></div><button type="button" data-reference-action="close" aria-label="关闭参考视频">×</button></header>
      <div class="dc-reference-body">
        ${state.loading ? '<p class="dc-hint">正在读取本工程的视频节点…</p>' : ''}
        ${state.data.sources.length ? `<label class="dc-field">视频来源<select data-reference-source>${sourceOptions}</select></label>` : '<p class="dc-hint">当前画布没有可用的视频上传或生成节点。</p>'}
        ${selectedSource ? `<video class="dc-reference-preview" controls preload="metadata" src="${html(sourceUrl(selectedSource))}" data-reference-preview></video>` : ''}
        <div class="dc-reference-range"><label>开始（秒）<input type="number" min="0" step="0.01" value="${html(state.sourceIn)}" data-reference-in></label><label>结束（秒）<input type="number" min="0" step="0.01" value="${html(state.sourceOut)}" data-reference-out></label></div>
        <div class="dc-reference-actions"><button type="button" data-reference-action="analyze" class="dc-primary" ${canAnalyze ? '' : 'disabled'}>分析参考视频</button>${current && ['queued', 'running'].includes(statusText) ? '<button type="button" data-reference-action="cancel" class="dc-secondary">取消任务</button>' : ''}${statusText === 'failed' ? ("<button type=\"button\" data-reference-action=\"analyze\" class=\"dc-secondary\">" + (window.popH?window.popH("workbench:retry"):"重试") + "</button>") : ''}</div>
        <p class="dc-reference-status" data-reference-status>状态：${html(statusLabel(statusText))}${current?.id ? ` · ${html(current.id)}` : ''}</p>
        ${historyBlock}
        ${metadata && Object.keys(metadata).length ? `<div class="dc-reference-meta"><span>尺寸 ${html(metadata.width || '—')}×${html(metadata.height || '—')}</span><span>时长 ${html(metadata.duration || '—')}s</span><span>帧率 ${html(metadata.fps || '—')}</span><span>编码 ${html(metadata.codec || '—')}</span></div>` : ''}
        ${result ? `<div class="dc-reference-stats"><strong>切点 ${cuts.length} · 段落 ${segments.length}</strong><span>平均 ${formatTime(result.tempo?.averageShotDuration)}</span><span>中位 ${formatTime(result.tempo?.medianShotDuration)}</span><span>检测边界 ${html(result.tempo?.detectedBoundaryCount ?? 0)} · 采样边界 ${html(result.tempo?.sampledBoundaryCount ?? 0)}</span>${confidenceNote}</div>` : ''}
        ${warning ? `<p class="dc-reference-warning">${html(warning)}</p>` : ''}
        ${segmentsBlock}
        ${current?.status === 'completed' ? `<button type="button" data-reference-action="select" class="dc-primary dc-reference-save" ${readOnly || state.busy || !selectedCount ? 'disabled' : ''}>保存参考片段（${selectedCount}）</button>` : ''}
        ${eventBlock}
        ${motionBlock}
        <p class="dc-hint dc-reference-footnote">分析和提取记录带有不可变 ID；差异草稿只供审阅，不会自动写入导演台场景。</p>
      </div>`
    panel.hidden = !state.open
  }

  const open = async () => {
    state.open = true
    navButton.classList.add('active')
    panel.hidden = false
    render()
    await refresh()
    await recoverPending()
  }
  const close = () => {
    const wasInside = panel.contains(document.activeElement)
    state.open = false; navButton.classList.remove('active'); clearPoll(); clearEventPoll(); panel.hidden = true
    if (wasInside && navButton.isConnected) navButton.focus()
  }

  root.addEventListener('click', (event) => {
    const navEntry = event.target.closest?.('[data-reference-nav]')
    const action = event.target.closest?.('[data-reference-action]')
    const historyRow = event.target.closest?.('[data-reference-analysis]')
    if (!navEntry && !action && !historyRow) return
    event.preventDefault(); event.stopPropagation()
    if (navEntry) { void open(); return }
    if (historyRow) {
      state.analysisId = historyRow.dataset.referenceAnalysis || ''
      state.selected.clear(); persist(); render(); schedulePoll(); return
    }
    const value = action.dataset.referenceAction
    if (value === 'close') { close(); return }
    const run = value === 'analyze' ? analyzeReference : value === 'cancel' ? cancelReference : value === 'select' ? selectReference : value === 'extract' ? extractReferenceEvents : value === 'extract-cancel' ? cancelReferenceEvents : value === 'motion-capture' ? captureReferenceMotion : value === 'motion-draft' ? (() => motionDraft(false)) : value === 'motion-import' ? (() => motionDraft(true)) : value === 'motion-remove' ? removeMotion : null
    if (run) void run().catch((error) => { state.error = error instanceof Error ? error.message : String(error); render(); status(state.error, true) })
  }, true)

  root.addEventListener('change', (event) => {
    const target = event.target
    if (target.matches?.('[data-reference-source]')) {
      state.sourceId = target.value; state.referenceId = ''; state.analysisId = ''; state.eventTask = null; state.eventTaskId = ''; state.selected.clear(); persist(); render(); return
    }
    if (target.matches?.('[data-motion-actors]')) { state.motionActors = target.value === '2' ? 2 : 1; persist(); render(); return }
    if (target.matches?.('[data-motion-rate]')) { state.motionSampleRate = [5, 10, 15].includes(Number(target.value)) ? Number(target.value) : 10; persist(); render(); return }
    if (target.matches?.('[data-motion-binding]')) { state.motionBindingIds[Number(target.dataset.motionBinding)] = target.value; persist(); render(); return }
    if (target.matches?.('[data-reference-in]')) { state.sourceIn = target.value; persist(); return }
    if (target.matches?.('[data-reference-out]')) { state.sourceOut = target.value; persist(); return }
    if (target.closest?.('[data-reference-analysis]')) {
      const row = target.closest('[data-reference-analysis]')
      state.analysisId = row.dataset.referenceAnalysis || ''
      state.eventTask = null; state.eventTaskId = ''; state.selected.clear(); persist(); render(); schedulePoll(); scheduleEventPoll(); return
    }
    const segment = target.closest?.('[data-reference-segment]')
    if (segment) {
      const id = segment.dataset.referenceSegment
      if (target.checked) state.selected.add(id); else state.selected.delete(id)
      persist(); render()
    }
  }, true)

  root.addEventListener('keydown', (event) => {
    if (!state.open || event.key !== 'Escape') return
    event.preventDefault(); event.stopPropagation()
    close()
  }, true)

  const destroy = () => { clearPoll(); clearEventPoll(); navObserver.disconnect(); panel.remove(); navButton.remove() }
  render()
  return { open, close, refresh, destroy, getState: () => ({ ...state, selected: [...state.selected] }) }
}
