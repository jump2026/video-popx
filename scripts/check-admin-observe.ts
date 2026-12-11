import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const source=readFileSync('src/web/page.ts','utf8')
const start=source.indexOf('  let linkedProject = null')
const end=source.indexOf('  if (adminFilm &&',start)
// 09-09 起取详情抽成了 loadProjectDetail（那之后这道闸一直红着），一起截进来
const detailFn=source.slice(source.indexOf('async function loadProjectDetail()'),source.indexOf('async function loadOnce()'))
const load=detailFn+source.slice(start,end)
for(const owned of [[],[{id:'mine'}]]){
 const calls:string[]=[]
 const c:any={filmId:'target',canvasId:'',films:owned,api:async(p:string)=>{calls.push(p);return {film:{id:'target'},owner:{name:'成员'}}}}
 await runInNewContext('(async()=>{'+load+'})()',c)
 assert.equal(c.filmId,'target');assert.ok(c.films.some((f:any)=>f.id==='target'));assert.deepEqual(calls,['/films/target'])
}
const denied:any={filmId:'denied',canvasId:'',films:[{id:'mine'}],api:async()=>{throw Error('无权访问')}}
await assert.rejects(runInNewContext('(async()=>{'+load+'})()',denied),/无权访问/)
assert.equal(denied.filmId,'denied')
const ro=source.slice(source.indexOf('function roLocked()'),source.indexOf('/** 片主叫什么'))
const c:any={data:{film:{id:'target'},owner:{name:'成员'}},roOff:'',location:{search:'?film=target'},URLSearchParams}
assert.equal(runInNewContext(ro+';roLocked()',c),true)
c.data.owner=null;c.location.search='?observe=1&film=target';assert.equal(runInNewContext(ro+';roLocked()',c),true)
c.roOff='target';assert.equal(runInNewContext(ro+';roLocked()',c),false)
console.log('PASS: explicit project outside personal list, denied access, observer lock and explicit unlock')
