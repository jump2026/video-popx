/** 后台内的高级配置：只展示当前渠道和管理本人的外部 AI 授权。 */
export const ADMIN_ACCOUNT_CSS = String.raw`
  .admin-account{max-width:960px;margin:0 auto;padding:20px 0 24px}
  .admin-account .aa-heading{margin-bottom:20px}
  .admin-account h2{margin:0 0 8px;font-size:20px;line-height:1.5}
  .admin-account h3{margin:0;font-size:15px;line-height:1.6}
  .admin-account p{margin:8px 0;color:var(--dim);font-size:13px;line-height:1.7}
  .admin-account .aa-card{padding:20px;border:1px solid var(--line);border-radius:12px;background:var(--c171717);margin-bottom:16px}
  .admin-account .aa-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
  .admin-account .aa-channels{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin-top:16px}
  .admin-account .aa-channel{min-width:0}
  .admin-account .aa-channel h4{margin:0 0 8px;font-size:13px;font-weight:500;color:var(--dim)}
  .admin-account .aa-channel b{font-size:15px}
  .admin-account .aa-channel dl{margin:12px 0 0;font-size:12px;line-height:1.8}
  .admin-account .aa-channel dt{color:var(--dim)}
  .admin-account .aa-channel dd{margin:0 0 8px;overflow-wrap:anywhere;font-family:ui-monospace,monospace}
  .admin-account .aa-guide{margin:16px 0;padding:12px;border:1px solid var(--line);border-radius:8px;background:var(--c101010);font:12px/1.8 ui-monospace,monospace;overflow-wrap:anywhere;user-select:all}
  .admin-account button{min-height:32px;padding:6px 12px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--text);font-family:inherit;font-size:13px;line-height:1.5;cursor:pointer}
  .admin-account button:hover{background:var(--cffffff0d)}
  .admin-account button:disabled{opacity:.5;cursor:default}
  .admin-account :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  .admin-account .aa-grant{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:12px;padding-top:12px;border-top:1px solid var(--line);font-size:13px}
  .admin-account .aa-grant-name{flex:1;min-width:100px;overflow-wrap:anywhere}
  .admin-account .aa-grant-time{font-size:12px;color:var(--dim)}
  .admin-account .aa-feedback{min-height:20px;color:var(--dim);font-size:12px;line-height:1.7;overflow-wrap:anywhere}
  @media(max-width:760px){.admin-account .aa-channels{grid-template-columns:1fr;gap:16px}.admin-account .aa-card{padding:16px}}
`

export const ADMIN_ACCOUNT_JS = String.raw`
function adminAccountChannels(channels) {
  const items = Array.isArray(channels) ? channels : []
  return ['llm', 'generation'].map((kind) => {
    const item = items.find((c) => c.kind === kind)
    const channel = item && item.channel === 'popxtv' ? 'POPXTV' : item && item.channel === 'custom' ? ((window.popT?window.popT("external:customAi"):"自定义 AI")) : ((window.popT?window.popT("external:channelNotLoaded"):"渠道未读取"))
    const key = item && item.configured && item.maskedKey ? item.maskedKey : ((window.popT?window.popT("external:notLoaded"):"未配置或不可读取"))
    return '<div class="aa-channel"><h4>' + (kind === 'llm' ? ((window.popT?window.popT("onboarding:llm"):"大模型")) : ((window.popT?window.popT("onboarding:media"):"图片 / 视频 / 音频"))) + '</h4><b>' + channel + '</b>' +
      '<dl><dt>BaseURL</dt><dd>' + esc(item && item.baseUrl || ((window.popT?window.popT("external:notLoaded"):"未配置或不可读取"))) + '</dd><dt>Key</dt><dd>' + esc(key) + '</dd></dl></div>'
  }).join('')
}

async function adminAccountMount(box, account) {
  const token = {}
  box._accountMount = token
  const active = () => box.isConnected && box._accountMount === token
  const q = (s) => box.querySelector(s)
  box.innerHTML = ("<div class=\"admin-account\"><div class=\"aa-heading\"><h2>" + (window.popH?window.popH("external:advanced"):"高级配置") + ("</h2><p>" + (window.popH?window.popH("admin:advancedIntro"):"查看当前实例使用的 AI 渠道，管理本人的外部 AI 连接。") + "</p></div>")) +
    ("<section class=\"aa-card\"><div class=\"aa-row\"><h3>" + (window.popH?window.popH("external:currentChannels"):"当前 AI 渠道") + ("</h3><button data-aa-refresh>" + (window.popH?window.popH("admin:refreshInfo"):"刷新信息") + "</button></div>")) +
    '<div class="aa-channels" data-aa-channels>' + adminAccountChannels(account && account.aiChannels) + '</div><div class="aa-feedback" data-aa-channel-status role="status" aria-live="polite"></div></section>' +
    ("<section class=\"aa-card\"><h3>" + (window.popH?window.popH("external:title"):"外部 AI 接入") + ("</h3><p>" + (window.popH?window.popH("external:intro"):"让外部 AI 工具操作你的项目。使用内置画布助手无需配置。") + "</p>")) +
    ("<div class=\"aa-guide\" data-aa-guide></div><button data-aa-copy>" + (window.popH?window.popH("external:copyInstructions"):"复制连接指引") + "</button><p>" + (window.popH?window.popH("external:authorizeHint"):"发给 Claude Code、Codex 等外部 AI 工具，按提示完成授权。") + "</p>") +
    '<div class="aa-feedback" data-aa-status role="status" aria-live="polite"></div><div data-aa-grants></div></section></div>'
  q('[data-aa-guide]').textContent = window.popT('admin:guide', {url:location.origin + '/connect.md'})
  async function refreshChannels() {
    const button = q('[data-aa-refresh]')
    if (button.disabled) return
    button.disabled = true
    q('[data-aa-channel-status]').textContent = ((window.popT?window.popT("workbench:loading2"):"正在读取…"))
    try {
      const latest = await api('/me')
      if (!active()) return
      q('[data-aa-channels]').innerHTML = adminAccountChannels(latest.aiChannels)
      q('[data-aa-channel-status]').textContent = ''
    } catch (e) {
      if (active()) q('[data-aa-channel-status]').textContent = ((window.popT?window.popT("admin:loadChannelFailed"):"渠道信息读取失败：")) + e.message
    } finally { if (active()) button.disabled = false }
  }
  async function loadGrants() {
    q('[data-aa-status]').textContent = ((window.popT?window.popT("admin:loadingConnections"):"正在读取已有连接…"))
    try {
      const list = await api('/agent-grants')
      if (!active()) return
      if (!Array.isArray(list)) throw new Error(((window.popT?window.popT("admin:invalidConnections"):"连接列表格式错误")))
      q('[data-aa-grants]').innerHTML = list.map((g) => '<div class="aa-grant"><b class="aa-grant-name">' + esc(g.client) + '</b>' +
        '<span class="aa-grant-time">' + esc(g.lastUsedAt ? window.popT('admin:lastUsed', {time:new Date(g.lastUsedAt).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN', {timeZone:'Asia/Shanghai'})}) : window.popT('admin:neverUsed')) + '</span>' +
        '<button data-aa-revoke="' + esc(g.id) + ("\">" + (window.popH?window.popH("external:revoke"):"撤销") + "</button></div>")).join('')
      q('[data-aa-status]').textContent = list.length ? '' : ((window.popT?window.popT("admin:noConnections"):"尚无外部 AI 连接"))
      for (const button of box.querySelectorAll('[data-aa-revoke]')) button.onclick = async () => {
        if (button.disabled || !confirm(((window.popT?window.popT("external:revokeConfirm"):"撤销后这个 AI 立刻断开，要再连得重新授权。继续？")))) return
        button.disabled = true
        try {
          await api('/agent-grants/' + encodeURIComponent(button.dataset.aaRevoke), {method:'DELETE'})
          if (active()) await loadGrants()
        } catch (e) {
          if (active()) { q('[data-aa-status]').textContent = ((window.popT?window.popT("admin:revokeFailed"):"撤销失败：")) + e.message; button.disabled = false }
        }
      }
    } catch (e) {
      if (active()) q('[data-aa-status]').textContent = ((window.popT?window.popT("admin:loadConnectionsFailed"):"连接读取失败：")) + e.message
    }
  }
  q('[data-aa-refresh]').onclick = refreshChannels
  q('[data-aa-copy]').onclick = async () => {
    try {
      await navigator.clipboard.writeText(q('[data-aa-guide]').textContent)
      if (active()) q('[data-aa-status]').textContent = ((window.popT?window.popT("admin:instructionsCopied"):"连接指引已复制"))
    } catch (e) {
      if (!active()) return
      const range = document.createRange()
      range.selectNodeContents(q('[data-aa-guide]'))
      const selection = window.getSelection()
      selection.removeAllRanges(); selection.addRange(range)
      q('[data-aa-status]').textContent = ((window.popT?window.popT("admin:instructionsSelected"):"已选中连接指引，请按 Ctrl/⌘ + C 复制"))
    }
  }
  await Promise.all([refreshChannels(), loadGrants()])
}
`
