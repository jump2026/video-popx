/** Exercise the real preference store against in-memory SQLite; no application data/provider access. */
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { normalizeLocale } from '../src/i18n/locale.ts'
const db=new DatabaseSync(':memory:')
const source=readFileSync(new URL('../src/domain/user-prefs.ts',import.meta.url),'utf8')
  .replace(/^import .*$/gm,'').replace(/\bexport /g,'')
const load=()=>runInNewContext(stripTypeScriptTypes(source)+';({userPrefs,sessionPrefs,EMPTY_PREFS})',{db,normalizeLocale}) as typeof import('../src/domain/user-prefs.ts')
try{
 const {userPrefs,sessionPrefs}=load()
 assert.equal(userPrefs.get('new').locale,'')
 db.prepare('INSERT INTO user_prefs(sub,prefs,updatedAt)VALUES(?,?,?)').run('legacy',JSON.stringify({auto:false,image:'original-image'}),1)
 assert.equal(userPrefs.get('legacy').locale,'')
 userPrefs.set('legacy',{locale:'en'})
 assert.equal(userPrefs.get('legacy').image,'original-image')
 assert.equal(userPrefs.get('legacy').auto,false)
 // Simulate asynchronous model validation: model payload captured before language write.
 const {locale:_unused,...modelEdit}=userPrefs.get('legacy')
 const waiting=Promise.resolve().then(()=>{userPrefs.set('legacy',{locale:'zh-CN'})})
 await waiting
 userPrefs.set('legacy',{...modelEdit,video:'saved-video',resolution:'768p'})
 assert.equal(userPrefs.get('legacy').locale,'zh-CN','write-time merge preserves the language saved during validation')
 userPrefs.set('legacy',{locale:'en'})
 assert.equal(userPrefs.get('legacy').video,'saved-video','language does not overwrite model settings')
 const reloaded=load()
 assert.equal(reloaded.userPrefs.get('legacy').locale,'en','module reload reads persistent preference')
 sessionPrefs.snapshot('session',userPrefs.get('legacy'))
 assert.equal(Object.hasOwn(sessionPrefs.get('session')!,'locale'),false,'language does not leak into model snapshots')
 console.log('✓ i18n preferences: old accounts, write-time merge, interleaved saves, reload and model-only snapshots')
}finally{db.close()}
