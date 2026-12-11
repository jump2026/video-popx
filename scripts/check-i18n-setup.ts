import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext, Script } from 'node:vm'
import { injectI18n } from '../src/i18n/inject.ts'
import { SETUP_JS } from '../src/web/setup.ts'
const source=readFileSync(new URL('../src/setup/index.ts',import.meta.url),'utf8')
const start=source.indexOf('function serveSetupPage('),end=source.indexOf('// POST /setup/single',start)
const render=stripTypeScriptTypes(source.slice(start,end))
for(const locale of ['zh-CN','en'])for(const managedBy of ['local-file','env-file']){
 let body='';let headers:Record<string,string>={}
 const res={writeHead:(status:number,h:Record<string,string>)=>{assert.equal(status,200);headers=h},end:(html:string)=>{body=html}}
 runInNewContext(render+';serveSetupPage({},res)',{res,configEncryptionStatus:()=>({managedBy}),resolveRequestLocale:()=>locale,injectI18n,SETUP_JS,MIN_PASSWORD_LENGTH:4,PASSWORD_PATTERN:'test-pattern',PASSWORD_RULE:'test-rule'})
 assert.equal(headers['content-language'],locale)
 assert.ok(body.includes('lang="'+locale+'"'))
 assert.ok(body.includes('id="setupLanguage"'))
 assert.ok(body.includes(locale==='en'?'Create account and continue':'创建账号并继续'))
 assert.ok(body.includes(locale==='en'?'Configuration encryption':'配置文件加密'))
 assert.ok(body.includes(locale==='en'?'Confirm password':'确认密码'))
 assert.ok(body.includes(managedBy==='env-file'?(locale==='en'?'Use the server’s configured encryption key':'使用服务器已配置的加密密钥'):(locale==='en'?'Generate an RSA key pair':'自动生成 RSA 密钥对')))
 for(const m of body.matchAll(/<script>([\s\S]*?)<\/script>/g))new Script(m[1]!)
}
console.log('✓ i18n setup: real render function, zh/en labels, encryption branches, language entry and emitted script syntax (no installation performed)')
