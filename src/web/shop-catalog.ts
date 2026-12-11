/** Approved recharge design, mounted inside the existing authenticated shop shell. */
export const SHOP_CATALOG_CSS = String.raw`
/* Recharge uses its own cyan palette, including shell controls and top-layer dialogs. */
:root:has(#shopBody){--accent:#50d7f5;--accent-h:#82e5fc;--accent-a:#09caf5;--accent-ic:#50d7f5;--accent-w:#50d7f51f;--brand-h:#82e5fc;--brand-a:#09caf5;--brand-ic:#50d7f5;--brand-w:#50d7f51f;--c09caf5:#50d7f5;--c09caf533:#50d7f533;--c04caf6:#50d7f5;--c04cafa:#50d7f5;--c3fdafd:#82e5fc;--c7fdcf7:#82e5fc;--c5ddcff:#82e5fc;--c5ddcff1f:#50d7f51f;accent-color:#50d7f5}
:root:has(#shopBody) ::selection{background:#50d7f54d;color:#fff}
:root:has(#shopBody) .newproj{background:linear-gradient(110deg,#50d7f5,#82e5fc)}
:root:has(#shopBody) .brand-mark stop{stop-color:#50d7f5}
.shop-h{text-align:center;padding-top:32px}.shop-h h1{font-size:38px;line-height:1.4;font-weight:750}.shop-h p{font-size:14px;color:#a6adb5}
#shopBody .rc-balance{display:flex;justify-content:space-between;gap:16px;align-items:center;margin:26px 0 20px;font-size:13px;color:#a6adb5}
#shopBody .rc-balance strong{font-size:18px;color:#f5f5f5;font-variant-numeric:tabular-nums}.rc-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}
.rc-card{border:1px solid #343434;border-radius:20px;background:linear-gradient(145deg,#222,#191919 53%,#131313);padding:24px;min-height:306px;display:flex;flex-direction:column;color:#f5f5f5;transition:border-color .18s}.rc-card:hover{border-color:#62676a}.rc-card.rc-selected{border-color:#50d7f5;background:linear-gradient(140deg,#213f47,#1a2b2e 52%,#141819)}
.rc-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:23px}.rc-head h2{font-size:16px;font-weight:650;margin:0}.rc-tag{font-size:11px;line-height:19px;color:#50d7f5;border:1px solid #35606a;padding:0 6px;border-radius:4px;white-space:nowrap}.rc-selected .rc-tag{background:#50d7f5;color:#08242b;border-color:#50d7f5;font-weight:650}
.rc-points{display:flex;gap:9px;align-items:center;margin-top:16px;font-variant-numeric:tabular-nums;white-space:nowrap}.rc-points svg{width:17px;height:23px;fill:currentColor;flex-shrink:0}.rc-points b{font-size:36px;line-height:1.25;letter-spacing:-1px;font-weight:750}.rc-points span{font-size:13px;color:#aeb9bc;align-self:flex-end;margin-bottom:6px}.rc-rate{font-size:13px;color:#a6adb5;line-height:21px;margin-top:5px}.rc-bottom{margin-top:auto;padding-top:30px}.rc-price{font-size:26px;line-height:34px;font-weight:650;font-variant-numeric:tabular-nums}
.rc-action{display:block;width:100%;height:44px;border:1px solid #50d7f5;background:transparent;color:#50d7f5;border-radius:11px;font-size:15px;font-weight:650;margin-top:17px;cursor:pointer}.rc-action:hover{background:#50d7f51a}.rc-selected .rc-action,.rc-primary{background:#50d7f5;color:#06232a}.rc-selected .rc-action:hover,.rc-primary:hover{background:#82e5fc}.rc-action:disabled{border-color:#3f4547;background:#252829;color:#7a8488;cursor:default}.rc-caption{margin:11px 0 0;font-size:12px;color:#a6adb5;text-align:center;line-height:18px}.rc-used .rc-tag{color:#a6adb5;border-color:#444}
.rc-custom-bottom{padding-top:14px;margin-top:auto}.rc-amount{display:flex;align-items:center;gap:10px;border:1px solid #464646;border-radius:9px;height:42px;background:#292929;padding:0 12px}.rc-amount:focus-within{border-color:#50d7f5}.rc-amount label{font-size:12px;white-space:nowrap;color:#a6adb5}.rc-amount span{margin-left:auto}.rc-amount input{width:130px;min-width:0;max-width:55%;text-align:right;background:transparent;border:0;color:#fff;outline:none;font:16px inherit;font-variant-numeric:tabular-nums}.rc-amount input::placeholder{font-size:12px;color:#81878c}.rc-hint{font-size:11px;color:#a6adb5;line-height:18px;min-height:22px;margin-top:6px}.rc-hint.rc-error{color:#ffacac}.rc-upgrade{border:0;background:none;color:#50d7f5;font-size:11px;padding:0 0 0 5px;text-decoration:underline;cursor:pointer}.rc-custom .rc-action{margin-top:7px}
.rc-dialog{background:#1b1b1b;border:1px solid #414141;color:#f5f5f5;border-radius:20px;width:min(440px,calc(100vw - 32px));padding:28px;box-shadow:0 24px 100px #0009}.rc-dialog::backdrop{background:#000a;backdrop-filter:blur(5px)}.rc-dialog header{display:flex;align-items:center;justify-content:space-between;gap:12px}.rc-dialog h2{font-size:20px;margin:0}.rc-close{width:32px;height:32px;border:0;background:#2c2c2c;color:#bbb;border-radius:50%;font-size:22px;cursor:pointer}.rc-summary{background:#232727;border:1px solid #354347;border-radius:12px;margin:22px 0 16px;padding:20px}.rc-summary p{display:flex;justify-content:space-between;gap:16px;font-size:14px;margin:0 0 15px;color:#a6adb5}.rc-summary p:last-child{margin:0;align-items:center}.rc-summary strong{color:#fff}.rc-summary .rc-total{color:#50d7f5;font-size:28px}.rc-dialog-note{font-size:12px;color:#a6adb5;line-height:1.9}
/* 付款弹层：跟确认弹窗同一个壳（.rc-dialog），只换里面的内容。骨架：
   标题居中、一行倒计时、大金额、150 见方白底二维码、一句状态。
   再加一颗「去收银台」：手机上打不开扫码这条路，PopX 收银台里还有钱包支付 */
.rc-pay header{justify-content:center;position:relative}.rc-pay .rc-close{position:absolute;right:0;top:-2px}.rc-pay h2{font-size:16px}
.rc-pay-timer{margin:14px 0 0;text-align:center;font-size:13px;color:#a6adb5;min-height:18px;font-variant-numeric:tabular-nums}
.rc-pay-amount{margin-top:6px;text-align:center;font-size:28px;line-height:36px;font-weight:650;color:#50d7f5;font-variant-numeric:tabular-nums}
.rc-qr{width:150px;height:150px;margin:16px auto 0;background:#fff;border-radius:8px;overflow:hidden}.rc-qr img{display:block;width:150px;height:150px}
.rc-pay-state{margin:16px 0 0;text-align:center;font-size:13px;color:#a6adb5;line-height:20px;min-height:20px}
.rc-pay-link{display:flex;align-items:center;justify-content:center;text-decoration:none;margin-top:14px}
.rc-pay .rc-dialog-note{text-align:center;margin:14px 0 0}
/* hidden 属性会被 .rc-action{display:block} 压掉（作者 display 赢过 UA 的 display:none），这条把它接回来 */
.rc-pay [hidden]{display:none}
.rc-pay-ok .rc-qr,.rc-pay-dead .rc-qr,.rc-pay-ok .rc-pay-link,.rc-pay-dead .rc-pay-link{display:none}.rc-pay-ok .rc-pay-state{color:#f5f5f5}
/* 关掉弹层之后留在页面上的那一条「待支付」：不锁卡片，只提醒还有一笔没付完、能续能放弃 */
#shopBody #order.rc-pend{display:block;margin-top:20px;padding:14px 20px;border-radius:12px;border:1px solid #343434;background:#191919}
.rc-pending{display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:13px;color:#f5f5f5}.rc-pending b{font-weight:650}.rc-pending .rc-dim{color:#a6adb5;font-variant-numeric:tabular-nums}.rc-pending .sp{flex:1}
.rc-mini{height:32px;padding:0 12px;border-radius:8px;border:1px solid #50d7f5;background:transparent;color:#50d7f5;font-size:13px;font-weight:600;cursor:pointer}.rc-mini:hover{background:#50d7f51a}.rc-mini.rc-ghost{border-color:#3f4547;color:#a6adb5}.rc-mini.rc-ghost:hover{background:#ffffff0d}
#shopBody.rc-active #order a.link{background:#50d7f5;color:#06232a}#shopBody.rc-active .shop-foot{text-align:center;color:#a6adb5;font-size:12px;line-height:1.8}.rc-card:not(.rc-used){cursor:pointer}#shopBody.rc-active button:focus-visible,#shopBody .rc-card:focus-visible{outline:2px solid #50d7f5;outline-offset:4px}#shopBody .rc-amount input:focus-visible{outline:none}
@media(max-width:1100px){.rc-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.rc-card{padding:22px}.shop-h h1{font-size:32px}}
@media(max-width:600px){.rc-grid{grid-template-columns:1fr;gap:16px}.rc-card{min-height:300px}.shop-h h1{font-size:30px}.shop-h p{font-size:12px}#shopBody .rc-balance{flex-wrap:wrap;font-size:12px}#shopBody.rc-active .shop-foot{text-align:left}}
@media(prefers-reduced-motion:reduce){.rc-card{transition:none}}
`

export const SHOP_CATALOG_JS = String.raw`
const rcNum=n=>Number(n).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN',{maximumFractionDigits:2})
const rcMoney=n=>Number(n).toFixed(Math.round(Number(n)*100)%100?2:0)
const rcUnit=(yuan,points)=>(yuan/points).toFixed(3).replace(/0+$/,'').replace(/\.$/,'')
const rcBolt='<svg viewBox="0 0 20 26" aria-hidden="true"><path d="M12 0 1 15h7L6 26l13-16h-8z"/></svg>'
// Selection is an interaction state, independent of the recommendation label.
function rcSelectCard(card){
 if(!card||ordering||card.querySelector('[data-locked="1"]'))return false
 for(const item of document.querySelectorAll('.rc-card')){
  const selected=item===card;item.classList.toggle('rc-selected',selected)
  item.querySelector('[data-buy],#cGo')?.setAttribute('aria-pressed',String(selected))
 }
 return true
}
function rcMarkUsed(){const card=$('.rc-experience');if(!card)return;card.classList.add('rc-used');card.classList.remove('rc-selected');card.tabIndex=-1;card.querySelector('.rc-tag').textContent='已享受';const b=card.querySelector('[data-buy]');b.disabled=true;b.dataset.locked='1';b.setAttribute('aria-pressed','false');b.textContent='已购买';card.querySelector('.rc-caption').textContent='每账号限购一次'}
function renderCatalog(p){
 const box=$('#shopBody'),c=p.catalog;box.classList.add('rc-active')
 const list=[{...c.experience,name:'超值体验',experience:true},...c.tiers]
 box.innerHTML='<div class="rc-balance"><span>当前余额 <strong id="rcBalance">'+rcNum(me.credits)+("</strong> " + (window.popH?window.popH("billing:pointsUnit"):"点") + "</span><span>今日已用 ")+rcNum(me.today||0)+' 点 · 按需充值</span></div><div class="rc-grid">'+list.map((t,i)=>{
  const tag=t.experience?'每账号限购一次':t.recommended?'推荐套餐':i===list.length-1?'常规最低单价':''
  const caption=t.experience?'新老用户均可购买一次':i===1?'按需补充，轻松开始':t.recommended?'适合日常持续创作':i===list.length-1?'适合团队与批量创作':'适合高频创作需求'
  return '<article class="rc-card '+(t.experience?'rc-experience':'')+'"><div class="rc-head"><h2>'+esc(t.name)+'</h2>'+(tag?'<span class="rc-tag">'+tag+'</span>':'')+'</div><div class="rc-points">'+rcBolt+'<b>'+rcNum(t.points)+("</b><span>" + (window.popH?window.popH("billing:pointsUnit"):"点") + "</span></div><div class=\"rc-rate\">约 ¥")+rcUnit(t.yuan,t.points)+'／点</div><div class="rc-bottom"><div class="rc-price">¥'+rcMoney(t.yuan)+'</div><button class="rc-action" data-buy="'+t.yuan+'" data-index="'+i+'">'+(t.experience?'立即体验':'立即充值')+'</button><p class="rc-caption">'+caption+'</p></div></article>'
 }).join('')+'<article class="rc-card rc-custom"><div class="rc-head"><h2>自定义充值</h2><span class="rc-tag">满额享优惠</span></div><div class="rc-points" aria-live="polite">'+rcBolt+("<b id=\"cPts\">—</b><span>" + (window.popH?window.popH("billing:pointsUnit"):"点") + "</span></div><div class=\"rc-rate\" id=\"cRate\">输入金额，自动匹配对应档位优惠</div><div class=\"rc-custom-bottom\"><div class=\"rc-amount\"><label for=\"cAmt\">充值金额</label><span>¥</span><input id=\"cAmt\" type=\"text\" inputmode=\"decimal\" autocomplete=\"off\" placeholder=\"最低 ")+rcMoney(c.tiers[0].yuan)+'" aria-describedby="cBreakdown cRate"></div><div class="rc-hint" id="cBreakdown" aria-live="polite">与套餐享受相同的阶梯单价</div><button class="rc-action" id="cGo" disabled>输入金额后充值</button><p class="rc-caption" id="cCaption">自由输入金额，按需补充点数</p></div></article></div><div id="order"></div><p class="shop-foot" id="shopFoot">体验包每账号限购一次，不与其他优惠叠加。自定义充值满额享对应档位优惠，到账点数向下取整。单笔最高 ¥'+rcMoney(p.maxYuan)+("。</p><dialog class=\"rc-dialog\" id=\"rcConfirm\" aria-labelledby=\"rcTitle\"><header><h2 id=\"rcTitle\">确认充值</h2><button class=\"rc-close\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">×</button></header><div class=\"rc-summary\"><p><span>充值套餐</span><strong id=\"rcName\"></strong></p><p><span>到账点数</span><strong id=\"rcPoints\"></strong></p><p><span>支付金额</span><strong class=\"rc-total\" id=\"rcPrice\"></strong></p></div><p class=\"rc-dialog-note\">确认后创建支付订单。完成付款后，点数自动到账。</p><button class=\"rc-action rc-primary\" id=\"rcPay\">确认并前往支付</button></dialog>")
 if(p.starterUsed)rcMarkUsed()
 const amt=$('#cAmt'),hint=$('#cBreakdown'),go=$('#cGo'),dialog=$('#rcConfirm');let revision=0,timer,customQuote=null,confirmQuote=null,confirmKind='pack',fetching=false
 const sync=()=>{
  const n=++revision,raw=amt.value.trim(),v=Number(raw);customQuote=null;go.disabled=true;clearTimeout(timer);$('#cPts').textContent='—';$('#cRate').textContent='输入金额，自动匹配对应档位优惠';$('#cCaption').textContent='自由输入金额，按需补充点数';go.textContent='输入金额后充值';hint.className='rc-hint';hint.textContent='与套餐享受相同的阶梯单价';amt.setAttribute('aria-invalid','false')
  if(!raw)return
  if(!/^\d+(?:\.\d{1,2})?$/.test(raw)||!Number.isFinite(v)||v<c.tiers[0].yuan||v>p.maxYuan){hint.className='rc-hint rc-error';hint.textContent='请输入 '+rcMoney(c.tiers[0].yuan)+'–'+rcMoney(p.maxYuan)+' 元，最多两位小数';amt.setAttribute('aria-invalid','true');return}
  hint.textContent='正在核对到账点数…'
  timer=setTimeout(async()=>{try{const q=await api('/topup-quote?kind=custom&amount='+encodeURIComponent(raw));if(n!==revision)return;customQuote=q;$('#cPts').textContent=rcNum(q.points);$('#cRate').textContent='已享 ¥'+rcMoney(q.tierYuan)+' 档优惠 · 约 ¥'+Number(q.unitYuan).toFixed(3).replace(/0+$/,'').replace(/\.$/,'')+'／点';$('#cCaption').textContent='最终到账 '+rcNum(q.points)+' 点';go.textContent='支付 ¥'+rcMoney(q.amountYuan);go.disabled=ordering;hint.textContent='与套餐享受相同的阶梯单价';const next=c.tiers.find(t=>t.yuan>v);if(next&&(Math.round(next.yuan*100)-Math.round(v*100))<=Math.round(next.yuan*10)){hint.textContent='再充 ¥'+rcMoney(next.yuan-v)+'，可享 ¥'+rcMoney(next.yuan)+' 档优惠';const b=document.createElement('button');b.className='rc-upgrade';b.textContent='升至该档';b.onclick=()=>{if(ordering)return;amt.value=rcMoney(next.yuan);sync();amt.focus()};hint.append(b)}}catch(e){if(n===revision){hint.className='rc-hint rc-error';hint.textContent=e.message}}},180)
 }
 amt.oninput=sync;resync=sync
 const confirm=async(t,kind)=>{
  if(ordering||fetching)return;fetching=true
  try{const q=await api('/topup-quote?amount='+t.yuan+(kind==='custom'?'&kind=custom':''));if(q.policyRevision!==p.policyRevision){const fresh=await api('/me');me=fresh;render();toast('套餐已更新，请重新选择并核对到账点数',true);return}confirmQuote=q;confirmKind=kind;$('#rcName').textContent=t.name;$('#rcPoints').textContent=rcNum(q.points)+' 点';$('#rcPrice').textContent='¥'+rcMoney(q.amountYuan);$('#rcPay').textContent='确认支付 ¥'+rcMoney(q.amountYuan);dialog.showModal()}
  catch(e){toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message,true);if(t.experience){try{const fresh=await api('/me');me.pay=fresh.pay;if(fresh.pay.starterUsed)rcMarkUsed()}catch{}}}finally{fetching=false}
 }
 for(const card of box.querySelectorAll('.rc-card')){
  card.tabIndex=card.classList.contains('rc-used')?-1:0
  card.setAttribute('aria-label',card.querySelector('h2').textContent)
  card.onclick=()=>rcSelectCard(card)
  card.addEventListener('focusin',()=>rcSelectCard(card))
  card.onkeydown=e=>{if(e.target===card&&(e.key==='Enter'||e.key===' ')){e.preventDefault();rcSelectCard(card)}}
 }
 for(const b of box.querySelectorAll('[data-buy]'))b.onclick=()=>{if(rcSelectCard(b.closest('.rc-card')))confirm(list[Number(b.dataset.index)],'pack')}
 go.onclick=()=>{if(customQuote&&rcSelectCard(go.closest('.rc-card')))confirm({name:'自定义充值',yuan:customQuote.amountYuan},'custom')}
 $('.rc-close').onclick=()=>dialog.close()
 // 确认弹窗不先关：下单成功后原地换成付款弹层，失败就留在这儿把错误 toast 出来，钮恢复可点
 $('#rcPay').onclick=()=>{if(!confirmQuote||ordering)return;checkoutQuote=confirmQuote;buy(confirmQuote.amountYuan,confirmKind,{name:$('#rcName').textContent,button:$('#rcPay'),from:dialog})}
 amt.addEventListener('input',()=>rcSelectCard(amt.closest('.rc-card')))
 const restored=paymentIdentity?.kind==='custom'?$('.rc-custom'):[...box.querySelectorAll('[data-buy]')].find(b=>Number(b.dataset.buy)===paymentIdentity?.amount)?.closest('.rc-card')
 const initial=restored||[...box.querySelectorAll('[data-buy]')].find(b=>list[Number(b.dataset.index)].recommended)?.closest('.rc-card')
 rcSelectCard(initial||box.querySelector('.rc-card:not(.rc-used)'))
 if(paymentIdentity?.kind==='custom'){amt.value=rcMoney(paymentIdentity.amount);sync()}
}
`
