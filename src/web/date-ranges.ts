/** Shared calendar shortcuts. Date inputs and API end dates are inclusive Beijing dates. */
export const DATE_RANGES_JS = String.raw`
const queryDateRanges=[['today',((window.popT?window.popT("billing:today"):"今天"))],['yesterday',((window.popT?window.popT("billing:yesterday"):"昨天"))],['week',((window.popT?window.popT("billing:thisWeek"):"本周"))],['lastWeek',((window.popT?window.popT("billing:lastWeek"):"上周"))],['month',((window.popT?window.popT("billing:thisMonth"):"本月"))],['lastMonth',((window.popT?window.popT("billing:lastMonth"):"上月"))],['all',((window.popT?window.popT("workbench:all"):"全部"))]]
function queryDateRange(key,now=Date.now()){
 const date=new Date(now+8*3600000),year=date.getUTCFullYear(),month=date.getUTCMonth(),day=date.getUTCDate()
 const today=Date.UTC(year,month,day),monday=today-((date.getUTCDay()+6)%7)*86400000
 let from=today,to=today
 switch(key){
  case 'all':return {from:'',to:''}
  case 'today':break
  case 'yesterday':from=to=today-86400000;break
  case 'week':from=monday;break
  case 'lastWeek':from=monday-7*86400000;to=monday-86400000;break
  case 'month':from=Date.UTC(year,month,1);break
  case 'lastMonth':from=Date.UTC(year,month-1,1);to=Date.UTC(year,month,0);break
  default:throw Error('未知日期范围')
 }
 return {from:new Date(from).toISOString().slice(0,10),to:new Date(to).toISOString().slice(0,10)}
}
function queryDateButtons(attribute){
 return queryDateRanges.map(([key,label])=>'<button type="button" '+attribute+'="'+key+'" aria-pressed="false">'+label+'</button>').join('')
}
function queryDateSelection(root,attribute,from,to,preferred){
 const buttons=[...root.querySelectorAll('['+attribute+']')],now=Date.now()
 const matches=buttons.filter(b=>{const range=queryDateRange(b.getAttribute(attribute),now);return range.from===from&&range.to===to})
 const selected=matches.find(b=>b.getAttribute(attribute)===preferred)||matches.find(b=>b.getAttribute('aria-pressed')==='true')||matches[0]
 for(const b of buttons)b.setAttribute('aria-pressed',String(b===selected))
}
`
