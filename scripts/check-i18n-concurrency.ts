/** Deterministic concurrent preference writes against a disposable SQLite file. */
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { normalizeLocale } from '../src/i18n/locale.ts'
const dir=mkdtempSync(join(tmpdir(),'popxtv-i18n-prefs-')),path=join(dir,'prefs.db')
const source=stripTypeScriptTypes(readFileSync(new URL('../src/domain/user-prefs.ts',import.meta.url),'utf8').replace(/^import .*$/gm,'').replace(/\bexport /g,''))+';({userPrefs})'
const db=new DatabaseSync(path)
const store=runInNewContext(source,{db,normalizeLocale}).userPrefs
const workers: Worker[]=[]
try{
 for(const [id,raw]of [['null','null'],['array','[]'],['broken','{broken']]){
  db.prepare('INSERT INTO user_prefs VALUES(?,?,?)').run(id,raw!,1)
  assert.equal(store.get(id).locale,'')
  assert.equal(store.set(id,{locale:'en',unknown:'not stored'}).locale,'en')
  assert.equal(JSON.parse(String(db.prepare('SELECT prefs FROM user_prefs WHERE sub=?').get(id)!.prefs)).unknown,undefined)
 }
 store.set('race',{locale:'zh-CN',image:'old-image'})
 const state=new Int32Array(new SharedArrayBuffer(8))
 const jobs=[{locale:'en'},{image:'new-image'}].map(patch=>{
  const worker=new Worker(`
   const {workerData,parentPort}=require('node:worker_threads');
   const {DatabaseSync}=require('node:sqlite');const {runInNewContext}=require('node:vm');
   const db=new DatabaseSync(workerData.path);db.exec('PRAGMA busy_timeout=5000');
   const state=new Int32Array(workerData.state);
   const proxy={exec:sql=>db.exec(sql),prepare:sql=>{
    const statement=db.prepare(sql);if(!sql.startsWith('INSERT INTO user_prefs'))return statement;
    const ready=()=>{Atomics.add(state,0,1);Atomics.notify(state,0);Atomics.wait(state,1,0,10000)};
    return {get:(...args)=>{ready();return statement.get(...args)},run:(...args)=>{ready();return statement.run(...args)}};
   }};
   const normalizeLocale=value=>value==='en'||value==='zh-CN'?value:null;
   try{const {userPrefs}=runInNewContext(workerData.source,{db:proxy,normalizeLocale});userPrefs.set('race',workerData.patch);parentPort.postMessage('saved')}
   finally{db.close()}
  `,{eval:true,workerData:{path,state:state.buffer,source,patch}})
  workers.push(worker)
  return new Promise<void>((resolve,reject)=>{worker.once('error',reject);worker.once('exit',code=>code===0?resolve():reject(Error('Preference worker exited: '+code)))})
 })
 const deadline=Date.now()+8000
 while(Atomics.load(state,0)<2&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10))
 assert.equal(Atomics.load(state,0),2,'both writers are poised at their final SQLite write')
 Atomics.store(state,1,1);Atomics.notify(state,1)
 await Promise.all(jobs)
 assert.equal(store.get('race').locale,'en')
 assert.equal(store.get('race').image,'new-image')
 console.log('✓ i18n preferences: atomic cross-process merge, simultaneous final writes, corrupt/legacy JSON and unknown-field filtering')
}finally{
 await Promise.all(workers.map(worker=>worker.terminate()))
 db.close();rmSync(dir,{recursive:true,force:true})
}
