import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {BILLING_JS} from '../src/web/billing.ts'
const dir=mkdtempSync(join(tmpdir(),'admin-surface-'))
for(const [theme,width] of [['dark',1280],['light',390]] as const){
 const vars=theme==='dark'?'--bg:#141414;--float:#262626;--text:#f7f7f7;--dim:#919191;--line:#363636;--c101010:#101010;--c363636:#363636;--cffffff0d:#ffffff0d;--cffffff1f:#ffffff1f':'--bg:#fafafa;--float:#ffffff;--text:#171717;--dim:#666666;--line:#dddddd;--c101010:#eeeeee;--c363636:#dddddd;--cffffff0d:#0000000d;--cffffff1f:#0000001f'
 const html='<meta charset="utf-8"><style>:root{'+vars+';--accent:#09caf5}body{margin:0;background:var(--bg);color:var(--text);font-family:Arial,sans-serif}*{box-sizing:border-box}</style><button id="opener">查看成员账单</button><pre id="result">pending</pre><script>'+BILLING_JS+String.raw`
 const esc=v=>String(v??'');
 const report={balance:29964,topups:{yuan:3000},daily:[],models:[],llm:[],choices:{models:[{model:'图像模型'}],projects:[]},counts:{usage:30,orders:0,ledger:0},usage:Array.from({length:30},(_,i)=>({createdAt:Date.now(),project:'项目 '+(i+1),model:'图像模型',kind:'image',status:'done',points:22,settled:true})),orders:[],ledger:[]};
 const api=async()=>report;
 (async()=>{
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};document.getElementById('opener').focus();
 const modal=adminModal('testDialog','成员账单 · 示例用户',body=>{body._billingMount=null});await billingMount(modal.body,'/members/example/billing',true);
 const {dialog,body}=modal;dialog.getAnimations().forEach(a=>a.finish());
 check(getComputedStyle(dialog).backgroundColor===getComputedStyle(dialog.querySelector('.admin-dialog__head')).backgroundColor,'title uses dialog surface');check(getComputedStyle(body).backgroundColor!==getComputedStyle(dialog).backgroundColor,'body has distinct surface');
 check(body.scrollHeight>body.clientHeight,'body owns vertical scrolling');check(dialog.scrollHeight<=dialog.clientHeight+1,'dialog shell does not scroll');
 check([...dialog.querySelectorAll('th')].every(th=>getComputedStyle(th).textAlign==='center'),'all headers centered');
 check(dialog.getBoundingClientRect().right<=innerWidth&&dialog.getBoundingClientRect().left>=0,'dialog fits viewport');
 const top=dialog.querySelector('.admin-dialog__head').getBoundingClientRect().top;body.scrollTop=200;body.dispatchEvent(new Event('scroll'));check(body.hasAttribute('data-admin-scrolling'),'modal scrollbar appears');check(dialog.querySelector('.admin-dialog__head').getBoundingClientRect().top===top,'title fixed while scrolling');
 await new Promise(r=>setTimeout(r,950));check(!body.hasAttribute('data-admin-scrolling'),'scrollbar disappears after idle');
 body.scrollTop=0;await new Promise(r=>setTimeout(r,950));document.getAnimations().forEach(a=>a.finish());
 check(getComputedStyle(dialog.querySelector('[data-result]')).opacity==='1','results fully visible after animation');
 document.getElementById('result').textContent='PASS';
 })().catch(e=>document.getElementById('result').textContent='FAIL: '+e.message);
`
 +'</script>'
 const file=join(dir,theme+'.html');writeFileSync(file,html)
 const run=spawnSync('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--user-data-dir='+join(dir,theme+'-profile'),'--window-size='+width+',900','--virtual-time-budget=4000','--screenshot='+join(dir,theme+'.png'),'--dump-dom','file://'+file],{encoding:'utf8',timeout:30000,maxBuffer:5*1024*1024})
 assert.equal(run.status,0,run.stderr);assert.ok(run.stdout.includes('<pre id="result">PASS</pre>'),run.stdout.slice(-1500))
}
console.log('PASS: real billing modal surfaces, centered headers, fixed title, single scroll, idle fade; screenshots '+dir)
