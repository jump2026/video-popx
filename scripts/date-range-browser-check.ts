import assert from 'node:assert/strict'

/** Exercise the real controls with a fixed clock, including coincident Monday/month-start ranges. */
export async function checkDateRangeButtons(evaluate:(expression:string)=>Promise<any>,loaded:()=>Promise<void>,attribute:string,fromSelector:string,toSelector:string){
 const cases=[['today','今天','2026-06-01','2026-06-01'],['yesterday','昨天','2026-05-31','2026-05-31'],['week','本周','2026-06-01','2026-06-01'],['lastWeek','上周','2026-05-25','2026-05-31'],['month','本月','2026-06-01','2026-06-01'],['lastMonth','上月','2026-05-01','2026-05-31'],['all','全部','','']]
 assert.deepEqual(await evaluate(`[...document.querySelectorAll('[${attribute}]')].map(b=>b.textContent)`),cases.map(r=>r[1]))
 await evaluate("window.dateRangeRealNow=Date.now;Date.now=()=>Date.parse('2026-06-01T04:00:00Z')")
 try{
  for(const [key,,from,to] of cases){
   await evaluate(`document.querySelector('[${attribute}="${key}"]').click()`);await loaded()
   assert.deepEqual(await evaluate(`['${fromSelector}','${toSelector}'].map(s=>document.querySelector(s).value)`),[from,to],attribute+' '+key)
   assert.deepEqual(await evaluate(`[...document.querySelectorAll('[${attribute}][aria-pressed=true]')].map(b=>b.getAttribute('${attribute}'))`),[key])
   assert.deepEqual(await evaluate(`['${fromSelector}','${toSelector}'].map(s=>document.querySelector(s)._fcButton.textContent)`),[from||'选择日期',to||'选择日期'],'visible date controls stay in sync')
  }
  await evaluate(`document.querySelector('${fromSelector}').value='2099-01-01';document.querySelector('${fromSelector}').dispatchEvent(new Event('input'));document.querySelector('${fromSelector}').dispatchEvent(new Event('change'))`);await loaded()
  assert.equal(await evaluate(`document.querySelectorAll('[${attribute}][aria-pressed=true]').length`),0,'manual dates clear preset selection')
 }finally{await evaluate('Date.now=window.dateRangeRealNow;delete window.dateRangeRealNow')}
 await evaluate(`document.querySelector('[${attribute}=month]').click()`);await loaded()
}
