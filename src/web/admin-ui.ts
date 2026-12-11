/** Shared admin surfaces work both inside the page and in the dialog top layer. */
export const ADMIN_UI_JS = String.raw`
function adminSurfaceStyles(){
 if(document.getElementById('admin-surface-style'))return
 const style=document.createElement('style');style.id='admin-surface-style';style.textContent='.admin-dialog{box-sizing:border-box;width:calc(100vw - 48px);max-width:1120px;max-height:calc(100dvh - 48px);padding:0;border:1px solid var(--line);border-radius:12px;background:var(--float);color:var(--text);box-shadow:0 16px 48px #00000040;overflow:visible}.admin-dialog[open]{display:flex;flex-direction:column}.admin-dialog::backdrop{background:#00000066;opacity:1;transition:opacity .25s cubic-bezier(.4,0,.2,1)}@starting-style{.admin-dialog[open]::backdrop{opacity:0}}.admin-dialog[data-closing]::backdrop{opacity:0}.admin-dialog__head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex:none;padding:16px 24px;border-bottom:1px solid var(--line);background:var(--float);border-radius:12px 12px 0 0}.admin-dialog__head h2{margin:0;font-size:16px;font-weight:500;line-height:24px;overflow-wrap:anywhere}.admin-dialog__body{min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;background:var(--bg);border-radius:0 0 12px 12px}.admin-surface button{min-height:32px;padding:0 12px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--text);font:inherit;font-size:13px;cursor:pointer;transition:background-color .15s cubic-bezier(.4,0,.2,1)}.admin-surface button:hover{background:var(--cffffff0d)}.admin-surface button:active{background:var(--cffffff1f)}.admin-surface button:disabled{opacity:.4;cursor:default}.admin-dialog__head button{flex:none}.admin-surface :focus-visible{outline:2px solid var(--accent);outline-offset:2px}.admin-dialog .billing-surface .bill-shell{margin:0;padding:24px;border:0;border-radius:0;background:transparent}.admin-dialog .billing-surface .bill-heading h2,.admin-dialog .billing-surface .bill-heading .bill-hint{display:none}.admin-dialog .billing-surface .bill-heading{justify-content:flex-end;margin-bottom:16px}.admin-dialog .billing-surface .bill-heading .bill-toolbar{margin:0}.admin-dialog .billing-surface .bill-tabs{display:flex;align-items:center;width:max-content;max-width:100%;overflow:auto;gap:4px;padding:4px;border:1px solid var(--line);border-radius:12px;background:var(--c101010);margin:20px 0 16px}.admin-dialog .billing-surface .bill-tabs button{width:104px;flex:none;display:flex;justify-content:center;align-items:center;height:32px;border:0;border-radius:8px;color:var(--text)}.admin-dialog .billing-surface .bill-tabs button[aria-pressed=true]{background:var(--c363636)}.admin-surface .bill-table th,.admin-surface .bill-table td{padding:0 16px;text-align:center;vertical-align:middle;border-top:0}.admin-surface .bill-table th{height:40px;background:var(--float);font-size:12px;font-weight:500;color:var(--dim)}.admin-surface .bill-table td{height:44px;font-size:13px}.admin-surface .bill-stat,.admin-surface .bill-trend,.admin-surface .bill-detail{background:var(--bg)}@media(max-width:600px){.admin-dialog{width:calc(100vw - 24px);max-height:calc(100dvh - 24px)}.admin-dialog__head,.admin-dialog .billing-surface .bill-shell{padding:16px}}@media(prefers-reduced-motion:reduce){.admin-dialog::backdrop,.admin-surface button{transition:none}}';document.head.appendChild(style)
 style.textContent+='.admin-dialog.admin-confirm{max-width:480px;border-radius:20px;box-shadow:0 24px 80px #0005;overflow:hidden}.admin-confirm::backdrop{background:#0008;backdrop-filter:blur(3px)}.admin-confirm .admin-dialog__head{padding:24px 24px 0;border:0;border-radius:0;gap:12px}.admin-confirm .admin-dialog__head h2{font-size:18px;font-weight:600;line-height:28px}.admin-confirm .admin-dialog__head button{width:32px;padding:0;border:0;font-size:0;color:var(--dim)}.admin-confirm .admin-dialog__head button::after{content:"×";font-size:23px;line-height:1}.admin-confirm .admin-dialog__body{padding:16px 24px 24px;background:transparent;border-radius:0;scrollbar-gutter:auto}.admin-confirm__description{margin:0;color:var(--dim);font-size:13px;line-height:1.8}.admin-confirm__cost{display:flex;align-items:center;gap:8px;margin:16px 0 0;padding:11px 13px;background:var(--accent-w);border:1px solid color-mix(in srgb,var(--accent) 24%,transparent);border-radius:10px;color:var(--brand-ic);font-size:13px;line-height:1.6}.admin-confirm__cost svg{width:17px;height:17px;flex:none}.admin-confirm__details{display:grid;grid-template-columns:52px minmax(0,1fr);gap:12px 16px;margin:18px 0;padding:16px;background:var(--bg);border:1px solid var(--line);border-radius:12px;font-size:13px;line-height:1.6}.admin-confirm__details dt{color:var(--dim)}.admin-confirm__details dd{margin:0;min-width:0;overflow-wrap:anywhere}.admin-confirm__details dd[data-mono]{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px}.admin-confirm__note{margin:0;color:var(--dim);font-size:12px;line-height:1.8}.admin-confirm__actions{display:flex;justify-content:flex-end;gap:10px;margin-top:24px}.admin-confirm__actions button{min-height:40px;padding:0 20px;border-radius:10px;font-size:13px;font-weight:500}.admin-confirm__actions .admin-confirm__submit{background:var(--brand-a);border-color:var(--brand-a);color:#fff}.admin-confirm__actions .admin-confirm__submit:hover{background:color-mix(in srgb,var(--brand-a) 86%,#000);border-color:transparent}.admin-confirm__actions .admin-confirm__submit:active{background:color-mix(in srgb,var(--brand-a) 78%,#000)}@media(max-width:600px){.admin-dialog.admin-confirm{width:calc(100vw - 32px);max-height:calc(100dvh - 32px)}.admin-confirm .admin-dialog__head{padding:20px 20px 0}.admin-confirm .admin-dialog__body{padding:14px 20px 20px}.admin-confirm__details{padding:14px;gap:10px 12px}.admin-confirm__actions button{flex:1;min-height:44px;padding:0 12px}}'
 adminScrollbars()
}
function adminModal(id,title,onClose){
 adminSurfaceStyles()
 let dialog=document.getElementById(id)
 if(!dialog){dialog=document.createElement('dialog');dialog.id=id;document.body.appendChild(dialog)}
 const token={},opener=document.activeElement;dialog._openToken=token;dialog._closing=false;dialog.inert=false;dialog.removeAttribute('data-closing');dialog.className='admin-dialog admin-surface';dialog.setAttribute('aria-label',title)
 dialog.innerHTML='<div class="admin-dialog__head"><h2></h2><button type="button" aria-label="关闭弹窗">关闭 ✕</button></div><div class="admin-dialog__body" data-member-billing></div>'
 dialog.querySelector('.admin-dialog__head button').textContent=window.popT('common:close');dialog.querySelector('.admin-dialog__head button').setAttribute('aria-label',window.popT('common:close'))
 dialog.querySelector('h2').textContent=title
 const body=dialog.querySelector('.admin-dialog__body')
 const close=()=>{if(dialog._closing||dialog._openToken!==token)return;dialog._closing=true;dialog.setAttribute('data-closing','');dialog.inert=true;if(fcOpen)fcOpen();onClose?.(body);adminFade(dialog,false,250).then(()=>{if(dialog._openToken!==token)return;dialog.close();dialog.innerHTML='';dialog._closing=false;dialog.inert=false;if(opener?.isConnected)opener.focus({preventScroll:true})})}
 dialog.querySelector('button').onclick=close;dialog.oncancel=e=>{e.preventDefault();close()}
 const outside=e=>{const r=dialog.getBoundingClientRect();return e.target===dialog&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)}
 let pressedOutside=false;dialog.onpointerdown=e=>{pressedOutside=outside(e)};dialog.onclick=e=>{if(pressedOutside&&outside(e))close();pressedOutside=false}
 if(!dialog.open)dialog.showModal();adminFade(dialog,true,250)
 return {dialog,body,close}
}
function adminConfirm(options){
 return new Promise(resolve=>{
  let accepted=false
  const modal=adminModal('adminConfirmDialog',options.title,()=>resolve(accepted))
  modal.dialog.classList.add('admin-confirm')
  modal.dialog.setAttribute('aria-describedby','adminConfirmDescription adminConfirmCost adminConfirmNote')
  modal.body.innerHTML='<p class="admin-confirm__description" id="adminConfirmDescription"></p><div class="admin-confirm__cost" id="adminConfirmCost"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><path d="M10 5.5v5M10 13v1"/></svg><span></span></div><dl class="admin-confirm__details"></dl><p class="admin-confirm__note" id="adminConfirmNote"></p><div class="admin-confirm__actions"><button type="button" data-confirm-cancel autofocus>取消</button><button type="button" class="admin-confirm__submit" data-confirm-submit></button></div>'
  modal.body.querySelector('.admin-confirm__description').textContent=options.description
  modal.body.querySelector('.admin-confirm__cost span').textContent=options.cost
  const details=modal.body.querySelector('dl')
  for(const [label,value,mono] of options.details||[]){
   const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;dd.setAttribute('translate','no')
   if(mono)dd.setAttribute('data-mono','')
   details.append(dt,dd)
  }
  modal.body.querySelector('.admin-confirm__note').textContent=options.note
  const cancel=modal.body.querySelector('[data-confirm-cancel]'),submit=modal.body.querySelector('[data-confirm-submit]')
  cancel.textContent=window.popT('common:cancel')
  submit.textContent=options.confirmLabel||window.popT('common:confirm')
  cancel.onclick=modal.close
  submit.onclick=()=>{if(modal.dialog._closing)return;accepted=true;submit.disabled=true;modal.close()}
  cancel.focus({preventScroll:true})
 })
}
`
