import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { USAGE_ANALYSIS_JS } from "../src/web/usage-analysis.ts"
import { FINANCE_CONTROLS_JS } from "../src/web/finance-controls.ts"

const dir=mkdtempSync(join(tmpdir(),"usage-filters-"))
try {
 const html=`<!doctype html><html><body><div id="box"></div><pre id="result">pending</pre><script>
 const esc=v=>String(v??"");
 ${FINANCE_CONTROLS_JS}
 ${USAGE_ANALYSIS_JS}
 ;(async()=>{
 const check=(ok,label)=>{if(!ok)throw Error(label)},requests=[],pending=[];
 const report={summary:{calls:2,points:100,consumptionYuan:12.5,inputTokens:10,outputTokens:2,yuan:1},rows:[],models:[{id:"m1",model:"m1",category:"image",calls:2,points:100,consumptionYuan:12.5}],timeline:[{bucket:"2026-09-01",model:"m1",category:"image",calls:2,points:100,consumptionYuan:12.5}],projects:[],users:[{id:"u1",label:"用户1",model:"m1",calls:2,points:100,consumptionYuan:12.5}],groups:[],choices:{models:[{id:"m1",label:"模型1"}],projects:[{id:"p1",label:"工程1"}],assistants:[],users:[{id:"u1",label:"用户1"}],groups:[{id:"g300",label:"创作者300"}]},total:1,page:1,pages:2};
 let delay=false;
 window.fetch=async url=>{requests.push(new URL(url,location.href));if(delay)return new Promise(resolve=>pending.push(resolve));return {ok:true,json:async()=>structuredClone(report)}};
 const box=document.getElementById("box"),field=k=>box.querySelector("[data-ua-field="+k+"]"),last=()=>requests.at(-1).searchParams;
 const change=async(k,v)=>{field(k).value=v;await field(k).onchange()};
 sessionStorage.setItem("popxtv:usage-analysis:/admin/finance/analysis",JSON.stringify({from:"2026-08-01",to:"2026-08-31",groupId:"g300"}));
 await usageAnalysisMount(box,"/admin/finance/analysis",true,{from:"2026-09-01",to:"2026-09-30"});
 check(!last().has("from")&&!last().has("to")&&!last().has("groupId"),"opens all history without inherited or cached filters");
 const count=requests.length;
 box.querySelector('[data-ua-rank="users"]').click();
 check(requests.length===count&&box.querySelector('dialog').open,"preview does not filter");
 box.querySelector('[data-ua-dismiss]').click();
 check(!box.querySelector('dialog').open,"preview closes without losing overview");
 check(box.querySelector('svg').textContent.includes('2026-09'),"monthly tick labels include year");
 box.querySelector('[data-ua-rank="users"]').click();box.querySelector('[data-ua-confirm]').click();
 await new Promise(r=>setTimeout(r,0));check(last().get('sub')==='u1',"explicit preview filter");
 box.querySelector('[data-ua-undo]').click();await new Promise(r=>setTimeout(r,0));check(!last().has('sub'),"undo restores overview");
 await change("period","month");check(last().get("period")==="month","period queries immediately");
 await change("groupId","g300");check(last().get("groupId")==="g300","group queries immediately");
 await change("sub","u1");await change("filmId","p1");await change("model","m1");
 check(last().get("sub")==="u1"&&last().get("filmId")==="p1"&&last().get("model")==="m1","combined filters");
 await change("sub","");check(!last().has("sub"),"all users omits empty sub");
 check(box.querySelector('[data-ua-metric=consumptionYuan]').getAttribute('aria-pressed')==='true','default metric is RMB consumption');
 check(box.querySelectorAll('[data-ua-category]').length===3,'three separate category charts');
 check(box.querySelector('[data-ua-category=image] [data-ua-category-total]').textContent==='12.50 元','image chart RMB precision');
 check(box.querySelector('[data-ua-category=ai] [data-ua-category-total]').textContent==='0.00 元','assistant category does not reuse image amount');
 box.querySelector('[data-ua-metric=points]').click();
 await change("category","ai");check(box.querySelector("[data-ua-metric=points]").getAttribute("aria-pressed")==="true","assistant retains actual consumption metric");
 await change("category","video");check(box.querySelector("[data-ua-metric=points]").getAttribute("aria-pressed")==="true","video selects points");
 await change("from","2026-08-01");check(last().get("from")==="2026-08-01","dates query immediately");
 delay=true;
 const chart=box.querySelector('[data-ua-charts]').innerHTML;
 const older=change("groupId",""),newer=change("groupId","g300");
 check(box.querySelector('[data-ua-charts]').innerHTML===chart,"refresh retains chart without clearing");
 pending[1]({ok:true,json:async()=>({...report,total:7})});await newer;
 pending[0]({ok:true,json:async()=>({...report,total:0})});await older;
 check(box.querySelector("[data-ua-page]").textContent.includes("7 条"),"old response cannot overwrite new result");
 document.getElementById("result").textContent="PASS: usage analysis filters";
 })().catch(e=>{document.getElementById("result").textContent="FAIL: "+e.stack});
 </script></body></html>`
 writeFileSync(join(dir,"test.html"),html)
 const run=spawnSync("chromium",["--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--user-data-dir="+join(dir,"profile"),"--dump-dom","--virtual-time-budget=5000","file://"+join(dir,"test.html")],{encoding:"utf8",timeout:30000,maxBuffer:4*1024*1024})
 assert.equal(run.status,0,run.stderr)
 assert.ok(run.stdout.includes('<pre id="result">PASS: usage analysis filters</pre>'),run.stdout.match(/<pre id="result">[\s\S]*?<\/pre>/)?.[0]||run.stdout.slice(-4000))
 console.log("PASS: usage analysis filters (Chromium)")
} finally { rmSync(dir,{recursive:true,force:true}) }
