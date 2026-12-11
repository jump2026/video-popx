import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import { FINANCE_CONTROLS_JS } from '../src/web/finance-controls.ts'
const pageSource=readFileSync('src/web/page.ts','utf8');const modalStart=pageSource.indexOf('window.openMemberLlm = async');const modalCode=pageSource.slice(modalStart,pageSource.indexOf('/**',modalStart));
const patch=FINANCE_CONTROLS_JS+";var memberList=[{sub:'member-test',name:'测试成员'}];var billingMount=async box=>{box._billingMount={};box.innerHTML='<select><option>全部模型</option></select>';financialControls(box)};"+modalCode
const dir=mkdtempSync(join(tmpdir(),'admin-stability-'))
try{
 const body=String.raw`
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const root=document.getElementById('root');root.innerHTML='<select><option>A</option><option>B</option></select><section hidden>面板</section>';
 adminScrollbars();const scroller=document.createElement('div');const members=document.createElement('div');members.id='members';document.body.appendChild(members);members.appendChild(scroller);scroller.style.cssText='width:100px;height:80px;overflow:auto';scroller.innerHTML='<div style="height:400px"></div>';
 check(!scroller.hasAttribute('data-admin-scrolling'),'scrollbar initially hidden');scroller.dispatchEvent(new Event('scroll'));check(scroller.hasAttribute('data-admin-scrolling'),'scroll reveals scrollbar');check(getComputedStyle(scroller).transitionDuration==='0.15s','scrollbar fade duration');
 financialControls(root);const button=root.querySelector('.fc-trigger');button.click();
 const pop=document.querySelector('.fc-pop'),enter=pop.getAnimations()[0];check(!!enter,'dropdown has entry animation');enter.pause();enter.currentTime=75;
 const halfway=Number(getComputedStyle(pop).opacity);check(halfway>0&&halfway<1,'dropdown intermediate opacity');check(getComputedStyle(pop).transform==='none','dropdown has no transform');check(enter.effect.getTiming().duration===150,'dropdown 150ms');enter.finish();
 fcOpen(true);check(pop.isConnected&&pop.inert,'closing dropdown remains visible and noninteractive');const leave=pop.getAnimations().find(a=>a.playState!=='finished');leave.pause();leave.currentTime=75;check(Number(getComputedStyle(pop).opacity)>0&&Number(getComputedStyle(pop).opacity)<1,'dropdown exit intermediate opacity');leave.finish();
 const panel=root.querySelector('section');adminPanelVisible(panel,true);check(!panel.hidden&&panel.getAnimations()[0].effect.getTiming().duration===250,'panel enters in 250ms');adminPanelVisible(panel,false);adminPanelVisible(panel,true);check(!panel.hidden&&!panel.inert,'rapid reopen stays interactive');
 const tab=document.createElement('div');root.appendChild(tab);adminFade(tab);const fade=tab.getAnimations()[0];fade.pause();fade.currentTime=75;check(Number(getComputedStyle(tab).opacity)>0&&Number(getComputedStyle(tab).opacity)<1,'tab intermediate opacity');check(getComputedStyle(tab).transform==='none','tab has no slide');
 const original=window.matchMedia;window.matchMedia=()=>({matches:true});const reduced=document.createElement('div');root.appendChild(reduced);adminFade(reduced);check(reduced.getAnimations().length===0,'reduced motion skips animation');window.matchMedia=original;
 const opener=document.createElement('button');document.body.appendChild(opener);opener.focus();const previousScroll=window.scrollY;window.openMemberLlm('member-test');const dialog=document.getElementById('memberBillingDialog');check(dialog.open,'member details open as modal');check(window.scrollY===previousScroll,'opening member modal does not scroll page');dialog.querySelector('.fc-trigger').click();check(dialog.contains(document.querySelector('.fc-pop:not([inert])')),'dropdown inside dialog top layer');dialog.oncancel({preventDefault(){}});check(dialog._closing&&dialog.querySelector('[data-member-billing]')._billingMount===null,'escape closes and invalidates pending updates');
 document.getElementById('result').textContent='PASS';
`
 writeFileSync(join(dir,'test.html'),'<div id="root"></div><pre id="result">pending</pre><script>'+patch+'try{'+body+'}catch(e){document.getElementById("result").textContent="FAIL: "+e.message}</script>')
 const run=spawnSync('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--user-data-dir='+join(dir,'profile'),'--dump-dom','--virtual-time-budget=2000','file://'+join(dir,'test.html')],{encoding:'utf8',timeout:30000})
 assert.equal(run.status,0);assert.ok(run.stdout.includes('<pre id="result">PASS</pre>'),run.stdout)
 console.log('PASS: admin motion intermediate opacity, duration, exit, rapid reopen and reduced motion')
}finally{rmSync(dir,{recursive:true,force:true})}
