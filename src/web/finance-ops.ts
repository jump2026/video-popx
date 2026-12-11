export const FINANCE_OPS_JS = String.raw`
async function financeCatalogEditor(host,policy,active){
 const q=s=>host.querySelector(s);let attempt=null,serial=0
 host.innerHTML=("<div class=\"fin-head\"><h3>充值套餐配置</h3><button data-close>" + (window.popH?window.popH("workbench:collapse"):"收起") + "</button></div><p>固定金额对应固定点数；自定义充值按最高适用档位整笔折算，向下取整。不叠加赠点，已创建订单保留原报价。</p><div class=\"fin-toolbar\"><label>单笔最高 <input data-max type=\"number\" step=\"0.01\" aria-label=\"单笔充值上限\"></label><label>体验包金额 <input data-exp-yuan type=\"number\" step=\"0.01\" aria-label=\"体验包金额\"></label><label>体验包点数 <input data-exp-points type=\"number\" step=\"1\" aria-label=\"体验包点数\"></label></div><p>体验包每账号限购一次；修改金额或点数不会重置已购买资格。</p><div data-tiers></div><div class=\"fin-toolbar\"><button data-add>添加档位</button><label>预览金额 <input data-amount type=\"number\" step=\"0.01\" value=\"200\" aria-label=\"预览金额\"></label><label><input data-experience type=\"checkbox\"> 体验包资格可用</label><button data-preview>预览到账</button><button data-save class=\"fin-primary\">保存并生效</button></div><p data-result role=\"status\"></p><p data-version></p>")
 const add=t=>{const row=document.createElement('div');row.className='fin-toolbar';row.dataset.tier='';row.style.margin='12px 0';row.innerHTML=("<label>" + (window.popH?window.popH("workbench:name"):"名称") + " <input data-name maxlength=\"30\" aria-label=\"套餐名称\"></label><label>金额 <input data-yuan type=\"number\" step=\"0.01\" aria-label=\"套餐金额\"></label><label>到账点数 <input data-points type=\"number\" step=\"1\" aria-label=\"套餐到账点数\"></label><label><input data-recommend type=\"checkbox\"> 推荐</label><button data-remove>" + (window.popH?window.popH("workbench:delete"):"删除") + "</button>");row.querySelector('[data-name]').value=t.name||'';row.querySelector('[data-yuan]').value=t.yuan||'';row.querySelector('[data-points]').value=t.points||'';row.querySelector('[data-recommend]').checked=!!t.recommended;row.querySelector('[data-remove]').onclick=()=>row.remove();q('[data-tiers]').append(row)}
 const paint=()=>{const c=policy.settings.catalog;q('[data-max]').value=policy.settings.maxYuan;q('[data-exp-yuan]').value=c.experience.yuan;q('[data-exp-points]').value=c.experience.points;q('[data-tiers]').innerHTML='';c.tiers.forEach(add);q('[data-version]').textContent='当前版本 '+policy.revision}
 const body=()=>{const experience={yuan:Number(q('[data-exp-yuan]').value),points:Number(q('[data-exp-points]').value)},tiers=[...host.querySelectorAll('[data-tier]')].map(row=>({name:row.querySelector('[data-name]').value.trim(),yuan:Number(row.querySelector('[data-yuan]').value),points:Number(row.querySelector('[data-points]').value),recommended:row.querySelector('[data-recommend]').checked})).sort((a,b)=>a.yuan-b.yuan);return {enabled:false,rules:[],settings:{...policy.settings,minYuan:experience.yuan,maxYuan:Number(q('[data-max]').value),packYuan:[experience.yuan,...tiers.map(t=>t.yuan)],starter:{yuan:experience.yuan,bonusPercent:0,floorAfterYuan:tiers[0]?.yuan||0},catalog:{...policy.settings.catalog,experience,tiers}}}}
 paint();q('[data-close]').onclick=()=>adminPanelVisible(host,false);q('[data-add]').onclick=()=>{if(host.querySelectorAll('[data-tier]').length>=10){q('[data-result]').textContent='最多10档套餐';return}add({})}
 q('[data-preview]').onclick=async()=>{const n=++serial;try{const r=await api('/admin/finance/promotion/preview',{method:'POST',body:JSON.stringify({...body(),amount:Number(q('[data-amount]').value),starter:q('[data-experience]').checked})});if(active()&&n===serial)q('[data-result]').textContent='¥'+r.amountYuan+' → '+r.points.toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN')+' 点'+(r.starter?' · 体验包':' · 已享 ¥'+r.tierYuan+' 档优惠')}catch(e){if(active()&&n===serial)q('[data-result]').textContent=e.message}}
 q('[data-save]').onclick=async()=>{serial++;const data={revision:policy.revision,...body()},signature=JSON.stringify(data);if(!attempt||attempt.signature!==signature)attempt={signature,requestId:crypto.randomUUID()};for(const e of host.querySelectorAll('input,button'))e.disabled=true;try{const saved=await api('/admin/finance/promotion',{method:'PUT',body:JSON.stringify({...data,requestId:attempt.requestId})});if(!active())return;policy=saved;attempt=null;paint();q('[data-result]').textContent='已保存，新订单即刻按此套餐成交。'}catch(e){if(active())q('[data-result]').textContent=e.message}finally{if(active())for(const e of host.querySelectorAll('input,button'))e.disabled=false}}
}

async function financeOperations(box,kind){
 const host=box.querySelector('[data-fin-ops]');if(!host)return
 if(!host.hidden&&host.dataset.kind===kind){adminPanelVisible(host,false);return}
 adminPanelVisible(host,true);host.dataset.kind=kind;host.className='fin-detail';host.style.marginBottom='24px';const token={};host._ops=token;const active=()=>host.isConnected&&!host.hidden&&host._ops===token
 host.setAttribute('aria-busy','true');host.inert=true;if(!host.childNodes.length)host.textContent='正在加载…';else{const status=document.createElement('p');status.setAttribute('role','status');status.textContent='正在更新操作面板…';host.prepend(status)}
 const q=s=>host.querySelector(s),number=v=>Math.round(Number(v||0)).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN')
 try{
  if(kind==='promotion'){
   let policy=await api('/admin/finance/promotion'),attempt=null,previewSerial=0;if(!active())return
   if(policy.settings.catalog){await financeCatalogEditor(host,policy,active);return}
   host.innerHTML=("<div class=\"fin-head\"><h3>点数购买配置</h3><button data-ops-close>" + (window.popH?window.popH("workbench:collapse"):"收起") + "</button></div><p>这一屏管「用户花钱买点数」的全部价格：汇率、单笔上下限、面额卡、首充档、赠送阶梯。保存后对新订单生效，旧订单保留原点数；改完不用重启。</p>")+
    '<div class="fin-toolbar"><label>点数加价率 <input data-set-markup type="number" min="0" max="1000" step="0.01" aria-label="点数加价率"> %</label><span data-set-rate></span></div>'+
    ("<div class=\"fin-toolbar\"><label>单笔最低 <input data-set-min type=\"number\" min=\"0.01\" step=\"0.01\" aria-label=\"单笔充值下限\"> " + (window.popH?window.popH("billing:yuanUnit"):"元") + "</label><label>单笔最高 <input data-set-max type=\"number\" min=\"0.01\" step=\"0.01\" aria-label=\"单笔充值上限\"> " + (window.popH?window.popH("billing:yuanUnit"):"元") + "</label><label>面额卡 <input data-set-packs size=\"26\" aria-label=\"面额卡，逗号分隔\"> " + (window.popH?window.popH("billing:yuanUnit"):"元") + "</label></div>")+
    ("<div class=\"fin-toolbar\"><label>首充档 <input data-set-starter type=\"number\" min=\"0\" step=\"0.01\" aria-label=\"首充档金额\"> " + (window.popH?window.popH("billing:yuanUnit"):"元") + "</label><label>首充赠送 <input data-set-starter-bonus type=\"number\" min=\"0\" max=\"100\" step=\"0.01\" aria-label=\"首充赠送比例\"> %</label><label>用过之后单笔最低 <input data-set-starter-floor type=\"number\" min=\"0\" step=\"0.01\" aria-label=\"首充用过之后的单笔下限\"> " + (window.popH?window.popH("billing:yuanUnit"):"元") + "</label></div>")+
    '<p data-set-note></p>'+
    '<p>按充值金额匹配最高适用档位，不叠加。</p><label class="fin-check"><input data-promo-enabled type="checkbox"> 启用充值赠点</label><div data-promo-rows></div><div class="fin-toolbar"><button data-promo-add>添加档位</button><label>预览金额 <input data-promo-amount type="number" min="1" value="1000" aria-label="预览金额"></label><label class="fin-check"><input data-promo-starter type="checkbox"> 按首充价</label><button data-promo-preview>预览到账</button><button class="fin-primary" data-promo-save>保存并生效</button></div><p data-promo-result role="status"></p><p data-promo-version></p><p>赠点增加实际服务成本，请结合平台AI与支付通道费用制定活动。</p>'
   q('[data-promo-enabled]').checked=policy.enabled
   const add=(rule={minYuan:0,bonusPercent:0})=>{const row=document.createElement('div');row.className='fin-toolbar';row.style.margin='12px 0';row.innerHTML='<label>充值满 <input data-promo-min type="number" step="0.01" aria-label="充值门槛" value="'+Number(rule.minYuan)+("\"> " + (window.popH?window.popH("billing:yuanUnit"):"元") + "</label><label>赠送 <input data-promo-percent type=\"number\" min=\"0\" max=\"100\" step=\"0.01\" aria-label=\"赠送比例\" value=\"")+Number(rule.bonusPercent)+'"> %</label><button data-promo-remove>删除此档</button>';q('[data-promo-rows]').appendChild(row);row.querySelector('[data-promo-remove]').onclick=()=>{row.remove();note()};row.querySelector('[data-promo-percent]').oninput=()=>note()}
   policy.rules.forEach(add);const version=()=>{q('[data-promo-version]').textContent='当前版本 '+policy.revision+' · '+(policy.updatedAt?new Date(policy.updatedAt).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN',{timeZone:'Asia/Shanghai'}):'来自部署配置')};version()
   /* 面额是一串逗号分隔的数：一档一个输入框会让这一屏长出十二行，而这串数是一眼扫过去的东西 */
   const paint=()=>{const s=policy.settings
    q('[data-set-markup]').value=s.markupPercent;q('[data-set-min]').value=s.minYuan;q('[data-set-max]').value=s.maxYuan
    q('[data-set-packs]').value=s.packYuan.join(',');q('[data-set-starter]').value=s.starter.yuan
    q('[data-set-starter-bonus]').value=s.starter.bonusPercent;q('[data-set-starter-floor]').value=s.starter.floorAfterYuan;note()}
   const settings=()=>({markupPercent:Number(q('[data-set-markup]').value),minYuan:Number(q('[data-set-min]').value),maxYuan:Number(q('[data-set-max]').value),packYuan:String(q('[data-set-packs]').value).split(',').map(s=>Number(s.trim())).filter(n=>Number.isFinite(n)&&n>0),starter:{yuan:Number(q('[data-set-starter]').value),bonusPercent:Number(q('[data-set-starter-bonus]').value),floorAfterYuan:Number(q('[data-set-starter-floor]').value)}})
   /* 汇率公式跟 config.ts 的 pointsPerYuanFor 是同一条：分位截断，不四舍五入 */
   const rateOf=m=>{const unit=Number(policy.pointCostYuan)*(1+Number(m)/100);return unit>0?Math.floor(100/unit)/100:0}
   const pinned=Number(policy.pointsPerYuan)>0&&Math.abs(Number(policy.pointsPerYuan)-rateOf(policy.settings.markupPercent))>1e-9
   /*
    * 赠送比例的毛利是 (1+加价率)/(1+赠送) − 1 —— 赠到跟加价率一样高就归零，再高就是倒贴。
    * 这一行把那条线**算给所有者看**，不拦他：促销期故意贴钱是他的账，
    * 但「我不知道自己已经在贴钱」不该是这个界面造成的。
    */
   const note=()=>{
    const s=settings(),rate=pinned?Number(policy.pointsPerYuan):rateOf(s.markupPercent)
    const over=[...host.querySelectorAll('[data-promo-percent]')].map(i=>Number(i.value)).concat([s.starter.bonusPercent]).filter(v=>v>=s.markupPercent)
    const el=q('[data-set-note]')
    el.textContent='1 元 = '+rate+' 点'+(pinned?'（汇率被 POINTS_PER_YUAN 钉死，加价率暂时不影响售价）':'（进货 ¥'+policy.pointCostYuan+'/点，加价 '+s.markupPercent+'%）')+
     ' · 赠送比例到 '+s.markupPercent+'% 毛利归零'+(over.length?'，当前有 '+over.length+' 项已到或超过这条线，那几档是在贴钱卖':'')
    el.style.color=over.length?'var(--bad)':''
   }
   const body=()=>({enabled:q('[data-promo-enabled]').checked,settings:settings(),rules:[...host.querySelectorAll('[data-promo-min]')].map(input=>({minYuan:Number(input.value),bonusPercent:Number(input.parentElement.parentElement.querySelector('[data-promo-percent]').value)}))})
   for(const el of host.querySelectorAll('[data-set-markup],[data-set-starter-bonus]'))el.oninput=note
   paint()
   q('[data-promo-add]').onclick=()=>{if(host.querySelectorAll('[data-promo-min]').length>=10){q('[data-promo-result]').textContent='最多10档优惠';return}add()}
   q('[data-promo-preview]').onclick=async()=>{const n=++previewSerial;try{const quote=await api('/admin/finance/promotion/preview',{method:'POST',body:JSON.stringify({...body(),amount:Number(q('[data-promo-amount]').value),starter:q('[data-promo-starter]').checked})});if(active()&&n===previewSerial)q('[data-promo-result]').textContent='¥'+quote.amountYuan+' → '+number(quote.points)+' 点（基础 '+number(quote.basePoints)+' + 赠送 '+number(quote.bonusPoints)+'，'+quote.bonusPercent+'%）· 1 元 = '+quote.pointsPerYuan+' 点'+(quote.starter?' · 走的是首充价':'')}catch(e){if(active())q('[data-promo-result]').textContent=e.message}}
   q('[data-promo-save]').onclick=async()=>{
    previewSerial++;const data={revision:policy.revision,...body()},signature=JSON.stringify(data)
    if(!attempt||attempt.signature!==signature)attempt={signature,requestId:crypto.randomUUID()}
    for(const el of host.querySelectorAll('button,input'))el.disabled=true
    try{const saved=await api('/admin/finance/promotion',{method:'PUT',body:JSON.stringify({...data,requestId:attempt.requestId})});if(!active())return;policy={...saved,pointCostYuan:policy.pointCostYuan,pointsPerYuan:policy.pointsPerYuan};attempt=null;version();paint();q('[data-promo-result]').textContent='已保存，新订单即刻按这份价目成交。'}catch(e){if(active())q('[data-promo-result]').textContent=/版本|冲突/.test(e.message)?e.message+'。请收起后重新打开配置。':e.message+'；结果不明时可使用同一配置再次保存核对。'}finally{if(active())for(const el of host.querySelectorAll('button,input'))el.disabled=false}
   }
  }else{
   host.innerHTML=("<div class=\"fin-head\"><h3>自动对账</h3><button data-ops-close>" + (window.popH?window.popH("workbench:collapse"):"收起") + ("</button></div><p>自动查询已知订单，只有上游确认到账才补记点数。每批最多20笔，网络失败自动退避，重复核对不会重复入账。</p><div class=\"fin-toolbar\"><button data-reconcile-run>立即核对一批</button><button data-reconcile-refresh>" + (window.popH?window.popH("admin:refreshStatus"):"刷新状态") + "</button></div><p data-reconcile-status role=\"status\"></p><div data-reconcile-log></div><p>当前接入不支持现金退款，也未接入按商户订单号查单。缺少上游订单ID且本地无法恢复的记录会继续列为待人工核对，不重新下单。</p>"))
   let timer,busy=false
   const refresh=async()=>{if(busy||!active())return;busy=true;clearTimeout(timer);try{const data=await api('/admin/finance/reconcile');if(!active())return;q('[data-reconcile-run]').disabled=data.running||!data.enabled;q('[data-reconcile-status]').textContent=(data.enabled?(data.running?'正在核对':'自动对账已启用'):'支付通道未配置')+' · 上次检查 '+number(data.checked)+' 笔 · 确认到账 '+number(data.credited)+' 笔 · 查询异常 '+number(data.errors)+' 笔 · 创建结果待核对 '+number(data.unknown)+' 笔'+(data.lastRunAt?' · '+new Date(data.lastRunAt).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN',{timeZone:'Asia/Shanghai'}):'')
    const outcomes={credited:'确认到账',failed:'上游已关闭',paid:'已支付待到账',pending:'等待支付',mismatch:'订单信息不一致，暂停入账',query_failed:'查询失败，将自动重试',request_recovered:'恢复本地订单关联'}
    q('[data-reconcile-log]').innerHTML='<h3>最近操作记录</h3>'+ (data.recent.length?(("<div class=\"fin-table-wrap\"><table class=\"fin-table\"><thead><tr><th>" + (window.popH?window.popH("billing:time"):"时间") + "</th><th>操作人</th><th>") + (window.popH?window.popH("nodes:action"):"操作") + ("</th><th>" + (window.popH?window.popH("billing:relatedRecord"):"关联记录") + "</th><th>结果</th></tr></thead><tbody>"))+data.recent.map(r=>'<tr><td>'+new Date(r.createdAt).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN',{timeZone:'Asia/Shanghai'})+'</td><td>'+esc(r.actor==='system'?'系统':r.actor)+'</td><td>'+({promotion:'优惠配置',reconcile:'订单核对',reconcile_batch:'批量核对'}[r.kind]||esc(r.kind))+'</td><td>'+esc(r.ref)+'</td><td>'+esc(r.kind==='promotion'?'已保存版本 '+r.payload.after.revision:r.kind==='reconcile_batch'?'已检查 '+r.payload.checked+' 笔':outcomes[r.payload.outcome]||r.payload.outcome||'已记录')+'</td></tr>').join('')+'</tbody></table></div>':'<p>暂无操作记录</p>')
    if(data.running)timer=setTimeout(refresh,3000)
   }catch(e){if(active())q('[data-reconcile-status]').textContent=e.message}finally{busy=false}}
   q('[data-reconcile-refresh]').onclick=refresh
   q('[data-reconcile-run]').onclick=async()=>{q('[data-reconcile-run]').disabled=true;try{await api('/admin/finance/reconcile',{method:'POST',body:'{}'});await refresh()}catch(e){if(active()){q('[data-reconcile-status]').textContent=e.message;q('[data-reconcile-run]').disabled=false}}}
   await refresh()
  }
  if(active())q('[data-ops-close]').onclick=()=>adminPanelVisible(host,false)
 }catch(e){if(active())host.textContent='加载失败：'+e.message}finally{if(host._ops===token){host.inert=false;host.setAttribute('aria-busy','false')}}
}
`
