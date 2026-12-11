import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
const dir=mkdtempSync('/tmp/popx-admin-copy-');process.env.DATA_DIR=dir
const {users,films,sessions,admins}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
for(const sub of ['copy-owner','copy-a','copy-b','copy-adm'])users.upsert({sub,username:sub,name:sub,picture:''},'copy-owner')
const film=films.create({title:'A的工程',ownerSub:'copy-a'})
applyOps(film.id,[{op:'addNode',node:{id:'copy-source-text',type:'text',name:'复制验收',params:{text:'源工程保留'}}}])
// 10-14 起有「成员」页的管理员复制权限和超管一致：同一套真点再用管理员跑一遍（作用域只点名 A，收件人 B 在范围外照样能给）
admins.set('copy-adm',{pages:['people'],scope:'users',scopeIds:['copy-a']})
const sid=sessions.create('copy-owner'),admSid=sessions.create('copy-adm'),memberSid=sessions.create('copy-a')
const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:port,HOST:'127.0.0.1'},stdio:'ignore'})
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const forbidden=await fetch(base+'/api/films/'+film.id+'/copy',{method:'POST',headers:{cookie:'pop_sid='+memberSid,'content-type':'application/json'},body:JSON.stringify({to:'copy-b'})});assert.equal(forbidden.status,403)
 // 10-12 起工程是后台单独一个页签：按所有者筛 → 点行开详情栏 → 复制给成员在详情栏里（列表行上不放）
 const steps=[
  'eval (async()=>{await welcomeGo();await loadMembers();setView("members");setMemberTab("films");adminFilmsSet("owner","copy-a");films=[];window.check=(ok,msg)=>{if(!ok)throw Error(msg)}})()',
  'wait 300','eval check(memberTab==="films"&&document.querySelector(".af-tb").textContent.includes("A的工程"),"films tab filtered to A")',
  'eval check(!document.querySelector(".af-tb [data-copy-film]"),"copy button must not sit on list rows")',
  'tap .af-tb tr.af-r','wait 500',
  'eval check(document.querySelector(".af-dr [data-copy-film]"),"drawer offers copy to super admin")',
  'tap .af-dr [data-copy-film]','wait 400','eval JSON.stringify({toast:document.querySelector("#toast").textContent,dialog:document.querySelector("#dlg").open,admin:me.admin,sel:adminFilms.sel,html:document.querySelector("[data-copy-film]")?.outerHTML})',
  'eval check(document.querySelector("#dlg").open,"copy dialog did not open from the drawer")',
  'eval document.querySelector("#cpTo").value="copy-b";document.querySelector("#cpTo").dispatchEvent(new Event("change"))',
  'eval check(document.querySelector("#cpNote").textContent.includes("copy-b"),"recipient feedback")',
  'tap #cpOk','wait 1200',
  'eval check(!document.querySelector("#dlg").open,"copy did not finish")',
  'eval adminFilmsSet("owner","copy-b")','wait 400',
  'eval check(document.querySelector(".af-tb").textContent.includes("A的工程- 副本"),"B copy missing")',
 ]
 for(const [who,cookie] of [['super',sid],['admin',admSid]] as const){
 const child=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas',join(dir,'copy-'+who+'.png'),'--cookie','pop_sid='+cookie,'--wait','1600',...steps.flatMap(s=>['--step',s]),'--eval','JSON.stringify({ok:document.querySelector(".af-tb").textContent.includes("A的工程- 副本")})'],{env:{...process.env,SHOOT_PORT:String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
 let output='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d)
 const [code]=await once(child,'exit');writeFileSync(join(dir,'browser-'+who+'.log'),output)
 assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);assert.ok(!/✗|Error:/.test(output),output)
 }
 const db=new DatabaseSync(join(dir,'popxtv.db'),{readOnly:true})
 const copies=db.prepare('select id from films where ownerSub=?').all('copy-b');assert.equal(copies.length,2,'超管、管理员各复制一份给 B')
 assert.equal(db.prepare('select ownerSub from films where id=?').get(film.id)?.ownerSub,'copy-a')
 assert.equal(db.prepare('select count(*) as n from nodes where filmId=?').get(copies[0]!.id)?.n,1)
 console.log('PASS admin films tab -> drawer -> copy dialog -> B owns independent copy, A retained (super and people-page admin); ordinary member denied',dir)
}finally{server.kill()}
