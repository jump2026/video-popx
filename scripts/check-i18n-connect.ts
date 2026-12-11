/** Public authorization views: translations must never change authorization fields. */
import assert from 'node:assert/strict'
import { Script } from 'node:vm'
import { connectConsentPage, connectCodePage, connectMessagePage } from '../src/web/connect.ts'
import { authErrorPage } from '../src/web/auth-error.ts'
import { assistantLanguageInstruction } from '../src/i18n/assistant.ts'
const fields={id:'request/id',csrf:'csrf<&"',account:'创作账号<img>',client:'External AI <script>',scopes:['popxtv:project:read','popxtv:media:write','not:a:scope'],createdAt:1793831700000,startIp:'127.0.0.1'}
for(const locale of ['zh-CN','en'] as const){
 const error=authErrorPage('provider','access_denied<&\"',locale)
 assert.ok(error.includes('lang=\"'+locale+'\"')&&error.includes('access_denied&lt;&amp;&quot;'))
 assert.ok(!error.includes('<script>')&&error.includes('href=\"/oauth/login\"'))
 assert.ok(error.includes(locale==='en'?'PopX returned an error:':'PopX 返回错误：'))
 assert.ok(authErrorPage('expired','',locale).includes(locale==='en'?'Your sign-in session has expired':'登录状态已失效'))
 const html=connectConsentPage(fields,locale)
 assert.ok(html.includes('lang="'+locale+'"'))
 assert.ok(html.includes('/connect/request%2Fid/decision'))
 assert.ok(html.includes('name="csrf" value="csrf&lt;&amp;&quot;"'))
 assert.ok(html.includes('name="decision" value="allow"')&&html.includes('name="decision" value="deny"'))
 assert.ok(!html.includes('not:a:scope')&&!html.includes('<img>')&&!html.includes('<script>'))
 assert.ok(html.includes(locale==='en'?'Read your projects':'看你的项目'))
 assert.ok(html.includes('创作账号&lt;img&gt;'),'account name preserved and escaped')
 const code=connectCodePage('AB<&"12',locale)
 assert.ok(code.includes('AB&lt;&amp;&quot;12'))
 assert.ok(code.includes(locale==='en'?'Send this code to your AI':'把这个码发给你的 AI'))
 for(const attr of code.matchAll(/onclick="([^"]*)"/g))new Script(attr[1]!)
 const raw='未知安全原因 <img>'
 assert.ok(connectMessagePage('Unknown title',raw,locale).includes('未知安全原因 &lt;img&gt;'),'unknown safe detail remains unchanged')
 const instruction=assistantLanguageInstruction(locale)
 assert.ok(instruction.includes(locale==='en'?'English':'Simplified Chinese'))
 assert.ok(instruction.includes('take precedence')&&instruction.includes('JSON keys, tool arguments'))
}
console.log('✓ i18n connect / assistant: zh/en, CSRF, decisions, scopes, escaping, code copying and per-run default language')
