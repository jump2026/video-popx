import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
const source=readFileSync('src/web/page.ts','utf8')
const patch=source.slice(source.indexOf('function adminPatch('),source.indexOf('function renderMembers()'))
const selectors=['#members{','#members .mb-col{','#members .admin-nav{','#members .admin-nav .tabs{','#members .admin-nav .tabs button{','#members #adminTabContent{','.tabs{','.tabs button,.tabs a{']
selectors.push('#members th{','#members .fin-table th,#members .fin-table td,#members .ua-table th,#members .ua-table td,#members .bill-table th,#members .bill-table td{')
const css=selectors.map(selector=>{const start=source.indexOf(selector==='#members{'?'#members{overflow:hidden':selector);assert.ok(start>=0);return source.slice(start,source.indexOf('}',start)+1)}).join(' ')
const financeSource=readFileSync('src/web/finance.ts','utf8');const cssStart=financeSource.indexOf("style.textContent='")+19;const financeCss=financeSource.slice(cssStart,financeSource.indexOf("';document.head",cssStart))
const dir=mkdtempSync(join(tmpdir(),'admin-stability-'))
try{
 const body=String.raw`
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const root=document.getElementById('root');root.id='members';root.style.cssText='position:absolute;inset:0;box-sizing:border-box';
 const css=document.createElement('style');css.textContent=ADMIN_NAV_CSS;document.head.appendChild(css);
 const markup=count=>'<div class="mb-col"><div class="admin-nav"><div class="tabs">'+['成员 '+count,'模型','助手','风格库','审核','回收站 '+count,'财务中心','权限'].map(t=>'<button>'+t+'</button>').join('')+'<button data-account-tab>高级配置</button><button data-account-tab>账户明细</button></div></div><div id="adminTabContent"><div style="height:4000px">成员列表</div></div></div>';
 for(const width of [1280,390]){
 root.style.width=width+'px';adminPatch(root,markup(1));const nav=root.querySelector('.admin-nav'),button=nav.querySelector('button'),before=button.getBoundingClientRect();
 root.querySelector('#adminTabContent').scrollTop=1200;
 adminPatch(root,markup(999).replace('height:4000px','height:40px'));
 const after=button.getBoundingClientRect();check(nav===root.querySelector('.admin-nav')&&button===nav.querySelector('button'),'navigation nodes retained');check(before.x===after.x&&before.y===after.y&&before.width===after.width,'navigation coordinates stable at '+width);
 check(nav.scrollWidth<=nav.clientWidth||width===390,'desktop navigation fits');check(root.scrollTop===0,'outer container does not scroll');
 const links=nav.querySelectorAll('[data-account-tab]');check(links.length===2,'both native account tabs exist');
 check(getComputedStyle(links[0]).height===getComputedStyle(button).height,'account tabs align with other tabs');
 links[1].scrollIntoView({block:'nearest',inline:'end'});const last=links[1].getBoundingClientRect(),navBox=nav.getBoundingClientRect();check(last.left>=navBox.left-1&&last.right<=navBox.right+1,'account history is reachable on narrow screens');
 const area=root.querySelector('#adminTabContent').getBoundingClientRect(),outer=root.getBoundingClientRect();check(area.left===outer.left&&area.right===outer.right,'content scroll area includes both gutters at '+width);
 }
 root.style.width='1280px';root.style.height='600px';root.innerHTML='<div class="mb-col"><div class="admin-nav"><div class="tabs"><button>数据分析</button><button>财务中心</button></div></div><div id="adminTabContent"><div class="fin-root"><div class="fin-tabs"><button>充值订单</button><button>消费明细</button></div><div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>创建时间</th><th>订单金额（元）</th></tr></thead><tbody>'+Array.from({length:60},()=>'<tr><td>订单</td><td>100</td></tr>').join('')+'</tbody></table></div></div></div></div>';
 const wrap=root.querySelector('.fin-table-wrap'),content=root.querySelector('#adminTabContent'),finButton=root.querySelector('.fin-tabs button');
 check(getComputedStyle(root.querySelector('.fin-table th')).textAlign==='center','actual finance header overrides legacy members styles');check(getComputedStyle(root.querySelector('.fin-table td')).textAlign==='center','actual finance data centered');
 check(wrap.scrollHeight<=wrap.clientHeight+1,'finance table has no inner vertical scrolling');check(content.scrollHeight>content.clientHeight,'page content owns vertical scrolling');check(getComputedStyle(finButton).justifyContent==='center'&&getComputedStyle(finButton).alignItems==='center','finance tabs center labels');check(finButton.getBoundingClientRect().height===32,'finance tabs use 32px controls');
 document.getElementById('result').textContent='PASS';
`
 writeFileSync(join(dir,'test.html'),'<div id="root"></div><pre id="result">pending</pre><script>'+'const ADMIN_NAV_CSS='+JSON.stringify(css+financeCss)+';'+patch+'try{'+body+'}catch(e){document.getElementById("result").textContent="FAIL: "+e.message}</script>')
 const run=spawnSync('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+join(dir,'profile'),'--dump-dom','--virtual-time-budget=2000','file://'+join(dir,'test.html')],{encoding:'utf8',timeout:30000})
 assert.equal(run.status,0);assert.ok(run.stdout.includes('<pre id="result">PASS</pre>'),run.stdout)
 console.log('PASS: fixed admin navigation coordinates at desktop and mobile widths')
}finally{rmSync(dir,{recursive:true,force:true})}
