import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
const source=readFileSync('src/web/page.ts','utf8')
const patch=source.slice(source.indexOf('function adminPatch('),source.indexOf('function renderMembers()'))
const dir=mkdtempSync(join(tmpdir(),'admin-stability-'))
try{
 const body=String.raw`
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const root=document.getElementById('root');
 const markup='<nav><button id="tab">成员</button></nav><div id="mbLs"><input id="search" value="saved"><img id="avatar" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="><span id="count">1</span></div><div id="llmDetail"></div>';
 adminPatch(root,markup);const tab=document.getElementById('tab'),input=document.getElementById('search'),avatar=document.getElementById('avatar'),list=document.getElementById('mbLs');
 list.dataset.pm='1';input.focus();input.value='draft';input.setSelectionRange(2,2);document.getElementById('llmDetail').innerHTML='<button id="detail">账单</button>';const detail=document.getElementById('detail');
 for(let i=0;i<10;i++)adminPatch(root,markup.replace('>1<','>'+i+'<'));
 check(document.getElementById('tab')===tab,'tab retained');check(document.getElementById('avatar')===avatar,'avatar retained');check(document.activeElement===input&&input.value==='draft'&&input.selectionStart===2,'focus and draft retained');check(list.dataset.pm==='1','selection listener marker retained');check(document.getElementById('detail')===detail,'member detail retained');
 const disclosures='<section id="connection"><details id="connectionDetails" data-admin-disclosure><summary>连接详情</summary><p>已连接</p></details><details id="catalogHelp" data-admin-disclosure><summary>同步说明</summary><p>目录版本 1</p></details></section>';
 adminPatch(root,disclosures);const connection=document.getElementById('connectionDetails'),help=document.getElementById('catalogHelp');connection.querySelector('summary').click();help.querySelector('summary').click();
 for(let i=0;i<3;i++)adminPatch(root,disclosures.replace('版本 1','版本 '+i));
 check(connection===document.getElementById('connectionDetails')&&help===document.getElementById('catalogHelp'),'disclosure nodes retained');check(connection.open&&help.open,'user-expanded details survive background updates');check(help.textContent.includes('版本 2'),'expanded content still updates');
 help.querySelector('summary').click();adminPatch(root,disclosures);check(connection.open&&!help.open,'manual close survives background updates independently');
 adminPatch(root,'<div id="feedback">已更新</div>'+disclosures);adminPatch(root,disclosures);check(document.getElementById('connectionDetails')===connection&&connection.open,'conditional feedback does not reset details');
 adminPatch(root,disclosures.replace('id="catalogHelp"','id="otherHelp"'));check(!document.getElementById('otherHelp').open,'a different disclosure starts closed');
 adminPatch(root,'<div id="financeBody"></div>');document.getElementById('financeBody').innerHTML='<input id="filter" value="month">';const filter=document.getElementById('filter');adminPatch(root,'<div id="financeBody"></div>');check(document.getElementById('filter')===filter,'finance mount retained');
 document.getElementById('result').textContent='PASS';
`
 writeFileSync(join(dir,'test.html'),'<div id="root"></div><pre id="result">pending</pre><script>'+patch+'try{'+body+'}catch(e){document.getElementById("result").textContent="FAIL: "+e.message}</script>')
 const run=spawnSync('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--user-data-dir='+join(dir,'profile'),'--dump-dom','--virtual-time-budget=2000','file://'+join(dir,'test.html')],{encoding:'utf8',timeout:30000})
 assert.equal(run.status,0);assert.ok(run.stdout.includes('<pre id="result">PASS</pre>'),run.stdout)
 console.log('PASS: admin DOM stability, focus, avatar, expanded and manually closed details, mounted detail and finance')
}finally{rmSync(dir,{recursive:true,force:true})}
