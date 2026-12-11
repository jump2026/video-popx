/** 首页、项目墙、AI 渠道页共用的新手指引。动作只导航或准备输入，不自动发送或下单。 */
export const ONBOARDING_CSS = String.raw`
.ob-card{padding:24px;border:1px solid var(--line);border-radius:16px;background:var(--float);color:var(--text);text-align:left;max-width:900px;margin:0 auto 20px}
.ob-card[hidden],#obHome[hidden]{display:none}
.ob-card .ob-eyebrow{color:var(--accent);font-size:12px;font-weight:600;letter-spacing:.06em;margin:0 0 8px}
.ob-card h2{margin:0 0 8px;font-size:20px;line-height:1.5}
.ob-card p{font-size:13px;line-height:1.8;margin:8px 0;color:var(--dim);overflow-wrap:anywhere}
.ob-card .ob-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.ob-card .ob-close{font-size:12px;color:var(--dim);padding:6px 0;white-space:nowrap;background:none;border:0;cursor:pointer}
.ob-card .ob-status{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}
.ob-card .ob-status span{font-size:12px;border:1px solid var(--line);border-radius:999px;padding:4px 10px}
.ob-card .ob-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}
.ob-card .ob-link{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:8px 14px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--text);font:inherit;font-size:13px;text-decoration:none;cursor:pointer}
.ob-card .ob-link.primary{background:var(--accent);border-color:var(--accent);color:#000;font-weight:600}
.ob-card .ob-link:hover{filter:brightness(1.12)}
.ob-card a.ob-inline{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.ob-card :focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.ob-dialog{width:min(92vw,560px);padding:0;background:transparent;color:var(--text);border:0;max-height:85vh;overflow:auto}
.ob-dialog::backdrop{background:#0009}
.ob-dialog .ob-card{margin:0}
#members .key-admin{width:100%;max-width:1040px;margin:0 auto;display:grid;gap:18px}
#members .key-admin .key-page-head h2{margin:0 0 6px;font-size:22px;font-weight:600}
#members .key-admin .key-page-head p{margin:0;color:var(--dim);font-size:13px;line-height:1.7}
#members .key-admin .key-guide{display:flex;align-items:center;gap:12px;flex-wrap:wrap;color:var(--dim);font-size:13px;line-height:1.7}
#members .key-admin .key-guide strong{color:var(--text);font-weight:500}
#members .key-admin .key-guide a{margin-left:auto;color:var(--accent);white-space:nowrap}
#members .key-admin .key-feedback{display:flex;align-items:flex-start;gap:14px;padding:12px 16px;border:1px solid var(--line);border-left:3px solid var(--accent);border-radius:10px;background:var(--float)}
#members .key-admin .key-feedback.is-error{border-left-color:var(--bad)}
#members .key-admin .key-feedback>div{flex:1;min-width:0}
#members .key-admin .key-feedback strong{font-size:13px;font-weight:500}
#members .key-admin .key-feedback p{margin:4px 0 0;color:var(--dim);font-size:12px;line-height:1.7;overflow-wrap:anywhere}
#members .key-admin .key-feedback a{align-self:center;color:var(--accent);font-size:12px;white-space:nowrap}
#members .key-admin .key-feedback-close{flex:none;border:0;background:transparent;color:var(--dim);font-size:20px;line-height:20px;cursor:pointer;padding:0 2px}
#members .key-admin .key-card{position:static;margin:0;padding:20px;border:1px solid var(--line);border-radius:12px;background:var(--float);min-width:0}
#members .key-admin .key-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px}
#members .key-admin .key-card-head h3{display:flex;align-items:center;gap:10px;margin:0;font-size:15px;font-weight:600}
#members .key-admin .key-card-head .badge{font-size:11px;font-weight:400}
#members .key-admin .key-copy{margin:0 0 14px;color:var(--dim);font-size:12px;line-height:1.8;overflow-wrap:anywhere}
#members .key-admin a.key-inline{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
#members .key-admin .key-source-balance{color:var(--dim);font-size:12px;line-height:1.6}
#members .key-admin .key-source-fields{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
#members .key-admin .key-source-fields input{height:38px}
#members .key-admin .key-source-actions{margin-top:14px}
#members .key-admin .key-secondary{background:transparent;color:var(--text);border:1px solid var(--line)}
#members .key-admin .key-details{margin-top:16px;color:var(--dim);font-size:12px;line-height:1.8;overflow-wrap:anywhere}
#members .key-admin .key-details summary{cursor:pointer;width:fit-content}
#members .key-admin .key-details p{margin:8px 0 0}
#members .key-admin .key-warning{color:var(--bad);font-size:12px;line-height:1.8;margin:0 0 12px;overflow-wrap:anywhere}
#members .key-admin .key-source-tools{margin-top:18px;padding-top:16px;border-top:1px solid var(--line);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px 20px;align-items:start}
#members .key-admin .key-catalog{min-width:0}
#members .key-admin .key-tool-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
#members .key-admin .key-tool-head strong{font-size:12px;font-weight:500}
#members .key-admin .key-tool-head span{font-size:12px;color:var(--dim)}
#members .key-admin .key-catalog .key-details{margin-top:8px}
#members .key-admin .key-storage-link{color:var(--dim);background:transparent;border:1px solid var(--line);border-radius:8px;height:32px;padding:0 12px;white-space:nowrap;font-size:12px;cursor:pointer}
#members .key-admin .key-channel-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;align-items:start}
#members .key-admin .key-choices{display:flex;gap:4px;padding:4px;border:1px solid var(--line);border-radius:9px;background:var(--c171717);margin-bottom:14px}
#members .key-admin .key-choice{flex:1;min-width:0;min-height:34px;padding:6px 10px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dim);font:inherit;font-size:12px;white-space:nowrap;cursor:pointer}
#members .key-admin .key-choice[aria-pressed="true"]{background:var(--c363636);border-color:var(--line);color:var(--text)}
#members .key-admin .key-choice:disabled{opacity:.5;cursor:default}
#members .key-admin .key-channel-body{display:grid;gap:12px}
#members .key-admin .key-channel-body .key-copy{margin:0}
#members .key-admin .key-channel-body .osc-f{grid-column:1/-1}
#members .key-admin .osc-acts{grid-column:1/-1;flex-wrap:wrap}
#members .key-admin .osc-acts button{white-space:nowrap;flex:0 0 auto}
#members .key-admin .osc-f label{font-size:12px;line-height:1.7;overflow-wrap:anywhere}
#members .key-admin :focus-visible{outline:2px solid var(--accent);outline-offset:3px}
@media(max-width:720px){#members .key-admin .key-channel-grid,#members .key-admin .key-source-fields{grid-template-columns:1fr}#members .key-admin .key-card{padding:16px}#members .key-admin .key-source-tools{grid-template-columns:1fr}#members .key-admin .key-storage-link{justify-self:start}#members .key-admin .key-feedback{flex-wrap:wrap}#members .key-admin .key-feedback>div{flex-basis:calc(100% - 48px)}#members .key-admin .key-feedback-close{order:1}#members .key-admin .key-feedback a{order:2}}
@media(max-width:600px){.ob-card{padding:18px;border-radius:12px}.ob-card h2{font-size:18px}.ob-card .ob-actions{display:grid;grid-template-columns:1fr}.ob-card .ob-link{width:100%}}
`

export const ONBOARDING_JS = String.raw`
const obLabel = value => window.popLabel ? window.popLabel(value) : value
let obState = null
let obDismissBusy = false
const obConfigHref = '/canvas?admin=1&tab=keys'
const obCreateHref = (kind) => '/canvas?newProject=true&createWorkspace=true&quickStart=' + kind
const obEsc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
function obNeeds(s, kind) { const c = s && s.channels && s.channels[kind]; return !c || !c.configured || c.needsAttention }
function obStatusHtml(s) {
  return '<div class="ob-status">' + ['llm','generation'].map((k) => {
    const c = s.channels[k]
    return '<span>' + obEsc(obLabel(k === 'llm' ? '大模型' : '图片 / 视频 / 音频')) + ' · ' + obEsc(obLabel(!c.configured ? '待配置' : c.needsAttention ? '连接需检查' : '已配置')) + '</span>'
  }).join('') + '</div>'
}
function obConfigAction(s, newTab) {
  return s && s.canConfigure ? '<a class="ob-link primary" href="' + obConfigHref + '"' + (newTab ? ' target="_blank" rel="noopener"' : '') + (">" + (window.popH?window.popH("onboarding:configure"):"去配置 AI 渠道")) + (newTab ? ' ↗' : '') + '</a>' : ("<p>" + (window.popH?window.popH("onboarding:contactOwner"):"请联系实例所有者，在「后台管理 → AI 渠道」完成配置。") + "</p>")
}
function obNextHtml(s) {
  const ready = !obNeeds(s, 'llm')
  return '<div class="ob-actions">' +
    (ready ? '<a class="ob-link primary" href="' + obCreateHref('assistant') + ("\">" + (window.popH?window.popH("onboarding:tryAssistant"):"试试画布助手") + "</a><a class=\"ob-link\" href=\"") + obCreateHref('script') + ("\">" + (window.popH?window.popH("onboarding:firstScript"):"写第一份剧本") + "</a>") : '') +
    '<a class="ob-link" href="' + obCreateHref('breakdown') + ("\">" + (window.popH?window.popH("onboarding:breakdown"):"上传视频逐帧拉片") + "</a>") +
    (!ready ? '<a class="ob-link" href="' + obCreateHref('assistant') + ("\">" + (window.popH?window.popH("onboarding:browse"):"先逛逛画布") + "</a>") : '') + '</div>' +
    ("<p>" + (window.popH?window.popH("onboarding:costHint"):"打开入口不会调用模型。发送对话、AI 分析或生成前，请确认模型与费用。拉片需要模型明确支持视觉；未配置大模型时也可先做本地切分。") + "</p>")
}
function obCardHtml(s) {
  const missing = obNeeds(s, 'llm') || obNeeds(s, 'generation')
  const attention = s.channels.llm.needsAttention || s.channels.generation.needsAttention
  const title = attention ? '连接需要检查，创作内容仍然保留' : !missing ? '选一个入口，开始创作' : !obNeeds(s, 'llm') ? '先开始创作，媒体渠道可以稍后连接' : !obNeeds(s, 'generation') ? '媒体已配置，大模型渠道可以按需连接' : '先连接 AI，再把想法变成画面'
  return ("<div class=\"ob-card\"><div class=\"ob-head\"><div><p class=\"ob-eyebrow\">" + (window.popH?window.popH("onboarding:firstWork"):"开始你的第一部作品") + "</p><h2>") + obEsc(obLabel(title)) + '</h2></div>' +
    (s.showQuickStart ? '<button class="ob-close" onclick="obDismiss()"' + (obDismissBusy ? ' disabled' : '') + (">" + (window.popH?window.popH("onboarding:dismiss"):"不再显示") + "</button>") : '') + '</div>' +
    ("<p>" + (window.popH?window.popH("onboarding:channelHint"):"大模型负责对话、剧本与 AI 分析，媒体渠道负责图片、视频和音频。按需配置其中一项即可，不必一次填完。") + "</p>") + obStatusHtml(s) +
    (missing ? '<div class="ob-actions">' + obConfigAction(s, false) + '</div>' : ("<p>" + (window.popH?window.popH("onboarding:configuredHint"):"凭据已配置；可用模型、能力和价格以当前目录为准，是否生成成功以任务结果为准。") + "</p>")) +
    obNextHtml(s) + '</div>'
}
function obSetState(s) {
  if (!s) return
  obState = s
  const box = document.getElementById('obHome')
  if (!box) return
  box.hidden = !s.showQuickStart
  if (!box.hidden) box.innerHTML = obCardHtml(s)
}
window.obDismiss = async () => {
  if (obDismissBusy) return
  obDismissBusy = true
  obSetState(obState)
  try {
    const r = await api('/me', {method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({onboardingDismissed:true})})
    obSetState(r.onboarding)
  } catch (e) { toast(((window.popT?window.popT("onboarding:dismissFailed"):"未能保存关闭状态，请稍后重试"))) }
  finally { obDismissBusy = false; obSetState(obState) }
}
function obExplain(kind, reason) {
  if (!obState) return
  let d = document.getElementById('obHelp')
  if (!d) { d = document.createElement('dialog'); d.id = 'obHelp'; d.className = 'ob-dialog'; d.setAttribute('aria-labelledby','obHelpTitle'); document.body.appendChild(d) }
  d.innerHTML = '<div class="ob-card"><div class="ob-head"><h2 id="obHelpTitle">' + obEsc(obLabel(kind === 'generation' ? '请先配置媒体渠道' : '请先配置大模型渠道')) + ("</h2><button class=\"ob-close\" onclick=\"document.getElementById('obHelp').close()\">" + (window.popH?window.popH("workbench:close"):"关闭") + "</button></div><p>") + obEsc(reason || obLabel('当前选择的渠道尚未配置，内容会保留。')) + '</p><div class="ob-actions">' + obConfigAction(obState, true) + ("</div><p>" + (window.popH?window.popH("onboarding:returnHint"):"配置完成后回到这里，确认原任务状态，再继续操作。") + "</p></div>")
  if (!d.open) d.showModal()
}
function obApiError(e) {
  // 只给明确的配置问题加操作入口；审核、余额、超时、未知接单不能误导为换渠道。
  const message = String(e.message || '')
  if (/source_not_configured|channel_not_configured/i.test(e.code || '') || /还没配置.*(渠道|源站)|请先配置.*(渠道|大模型)|未配置.*(LLM_API_KEY|源站连接)/.test(message)) {
    obExplain(/图片|视频|音频|媒体|generation/i.test(message + ' ' + (e.code || '')) ? 'generation' : 'llm', message)
  }
}
async function obGuard(kind) {
  try { const fresh = await api('/me'); obSetState(fresh.onboarding) } catch (e) { toast(((window.popT?window.popT("onboarding:statusFailed"):"无法读取渠道状态，请稍后再试"))); return false }
  // 历史连接异常只作提醒，不能用旧状态持续封死已恢复的渠道；实际错误由请求当场返回。
  if (!obState || !obState.channels[kind].configured) { obExplain(kind); return false }
  return true
}
// 从配置标签页切回时重新读取本地状态；不探测、不重发任何创作请求。
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !obState) return
  api('/me').then((r) => obSetState(r.onboarding)).catch(() => {})
})
`
