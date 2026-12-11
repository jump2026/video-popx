/** 离线验收：隔离 /tmp 数据，不启动应用、不读 .env、不调用真实模型。 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { ONBOARDING_JS } from '../src/web/onboarding.ts'
import { HOME_PAGE } from '../src/web/home.ts'
import { PAGE } from '../src/web/page.ts'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-onboarding-'))
for (const k of Object.keys(process.env)) if (/^(DATA_DIR|POPX_|LLM_|OIDC_|QWEN_|BYTEPLUS_|OPENGW_)/.test(k)) delete process.env[k]
process.env.DATA_DIR = dir
process.env.POPX_SOURCE_CONFIG_KEY = 'mock-onboarding-config-key'
const originalFetch = globalThis.fetch
globalThis.fetch = async () => { throw new Error('此回归禁止网络访问') }
const data = await import('../src/db/index.ts')
const { onboardingStatus, dismissOnboarding } = await import('../src/domain/onboarding.ts')
const credentials = await import('../src/credentials.ts')
const source = await import('../src/source/config.ts')

try {
  const { handleSetup, SETUP_LOGIN_REDIRECT } = await import('../src/setup/index.ts')
  const setupBody = {issuer:'https://oidc.example.invalid',clientId:'mock-client',clientSecret:'mock-oidc-secret-only-for-tests',redirectUri:'https://local.example.invalid/oauth/callback',scope:'openid profile'}
  let saved: any
  await handleSetup({path:'/setup/multi',method:'POST',req:{headers:{'content-type':'application/json'}},res:{},readJson:async()=>setupBody,json:(_res:unknown,body:unknown)=>{saved=body}} as any)
  assert.equal(saved.redirect, SETUP_LOGIN_REDIRECT, '多用户安装也保留登录后的配置目标')
  const user = (sub: string, owner = false) => data.users.upsert({sub,username:sub,name:sub,picture:''}, owner ? sub : '')
  const owner = user('mock-owner', true), member = user('mock-member')
  let status = onboardingStatus(owner)
  assert.equal(status.canConfigure, true)
  assert.equal(status.showQuickStart, true)
  assert.equal(status.channels.llm.configured, false)
  assert.equal(status.channels.generation.configured, false)
  assert.equal(onboardingStatus(member).canConfigure, false)

  credentials.saveChannel('llm','custom')
  credentials.saveCustom('llm',{key:'mock-custom-local-only',baseUrl:'https://example.invalid/v1'})
  status = onboardingStatus(owner)
  assert.equal(status.channels.llm.configured, true)
  assert.equal(status.channels.generation.configured, false, '两类渠道可分别配置')
  credentials.saveChannel('llm','popxtv')
  assert.equal(onboardingStatus(owner).channels.llm.configured, false, '源站没配不能借用自定义凭据')
  process.env.POPX_SOURCE_SKEY = 'mock-source-local-only'
  source.recordCheck('connected', '')
  assert.equal(onboardingStatus(owner).channels.llm.configured, true)
  source.recordCheck('invalid_skey','mock invalid')
  assert.equal(onboardingStatus(owner).channels.llm.needsAttention, true)
  assert.equal(onboardingStatus(owner).channels.generation.needsAttention, true)
  delete process.env.POPX_SOURCE_SKEY

  const started = user('mock-started')
  const project = data.films.create({title:'Mock project',ownerSub:started.sub})
  assert.equal(onboardingStatus(started).showQuickStart, false, '实际建过自己的项目后隐藏引导')
  data.db.prepare('DELETE FROM canvases WHERE filmId = ?').run(project.id)
  data.db.prepare('DELETE FROM films WHERE id = ?').run(project.id)
  assert.equal(onboardingStatus(started).showQuickStart, false, '以后清空自己的项目也不会重现新手引导')
  assert.equal(onboardingStatus(owner).showQuickStart, true, '其他用户的项目不能隐藏自己的引导')
  const assetOwner = user('mock-asset')
  data.assets.create({kind:'character',name:'Mock character',ownerSub:assetOwner.sub})
  assert.equal(onboardingStatus(assetOwner).showQuickStart, false, '建过创作元素也算已开始')
  const emptySessionOwner = user('mock-empty-session')
  data.agentSessions.create(emptySessionOwner.sub, null)
  assert.equal(onboardingStatus(emptySessionOwner).showQuickStart, true, '空对话不算已开始')
  dismissOnboarding(owner.sub)
  dismissOnboarding(owner.sub)
  assert.equal(onboardingStatus(owner).showQuickStart, false)
  assert.equal(onboardingStatus(member).showQuickStart, true, '关闭只影响本人')
  const persisted = execFileSync(process.execPath, ['--input-type=module','-e',
    "const {users,db}=await import('./src/db/index.ts');const {onboardingStatus}=await import('./src/domain/onboarding.ts');if(onboardingStatus(users.get('mock-owner')).showQuickStart)throw Error('lost dismissal');db.close();console.log('persisted')"],
    {cwd:new URL('..',import.meta.url),env:process.env,encoding:'utf8'})
  assert.match(persisted,/persisted/, '重读进程后仍记得关闭状态')

  for (const html of [HOME_PAGE,PAGE]) for (const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]!)
  const elements: Record<string, any> = { obHome: { hidden:true,innerHTML:'' } }
  const calls: string[] = []
  let apiState = { canConfigure:true,channels:{llm:{channel:'popxtv',configured:false,needsAttention:false},generation:{channel:'popxtv',configured:false,needsAttention:false}},showQuickStart:true }
  const ctx: any = { window:{},URL,URLSearchParams,Date,setTimeout,clearTimeout,
    document:{ hidden:false,addEventListener(){},getElementById:(id:string)=>elements[id] ?? null,
      createElement:()=>({innerHTML:'',setAttribute(){},showModal(){ this.open=true },open:false}),
      body:{appendChild:(e:any)=>{elements[e.id]=e}} },
    toast:()=>{},renderMembers:()=>{},api:async(path:string,opts?:{method:string})=>{
      calls.push(path + ':' + (opts?.method || 'GET'))
      return {onboarding:{...apiState,showQuickStart:opts?.method === 'PATCH' ? false : apiState.showQuickStart}}
    },
  }
  ctx.window = ctx
  vm.createContext(ctx)
  const run = (s:string) => vm.runInContext(s,ctx)
  run(ONBOARDING_JS)
  ctx.fixture = apiState
  run('obSetState(fixture)')
  assert.ok(elements.obHome.innerHTML.includes('/canvas?admin=1&tab=keys'))
  assert.ok(!elements.obHome.innerHTML.includes('>写第一份剧本<'), '未配置大模型时不诱导 AI 任务')
  run('obSetState(Object.assign({},fixture,{canConfigure:false}))')
  assert.ok(!elements.obHome.innerHTML.includes('/canvas?admin=1'), '普通成员没有不可访问的配置入口')
  assert.ok(elements.obHome.innerHTML.includes('联系实例所有者'))
  run('obSetState(fixture)')
  assert.equal(await run("obGuard('llm')"),false)
  assert.ok(elements.obHelp.open)
  apiState.channels.llm.configured = true
  apiState.channels.llm.needsAttention = true
  assert.equal(await run("obGuard('llm')"),true, '历史连接异常只提醒，不能阻止已配置渠道恢复后的正常请求')
  apiState.channels.llm.configured = false
  apiState.channels.llm.needsAttention = false
  elements.obHelp.open = false
  run("obApiError({code:'content_rejected',message:'内容审核拒绝'})")
  assert.equal(elements.obHelp.open,false, '审核拒绝不会被误报为需要配置')
  run("obApiError({code:'SOURCE_NOT_CONFIGURED',message:'<img src=x onerror=alert(1)>'})")
  assert.ok(elements.obHelp.open)
  assert.ok(elements.obHelp.innerHTML.includes('&#60;img'))
  assert.ok(!elements.obHelp.innerHTML.includes('<img'))
  await run('obDismiss()')
  assert.equal(elements.obHome.hidden,true)
  assert.ok(calls.includes('/me:PATCH'))

  // 真实管理入口函数：登录前不处理；只允许所有者深链到密钥页；只进入一次。
  const entry = PAGE.match(/function enterRequestedAdmin\(\) \{[\s\S]*?\n\}/)![0]
  const permission = PAGE.match(/const canSeeOthers = [^\n]+/)![0]
  const entered: string[] = []
  let loaded = 0
  const adminCtx: any = {adminEntryPending:true,entryParams:new URLSearchParams('admin=1&tab=keys'),me:{role:'owner',admin:{super:true}},memberTab:'people',loadKeyAdmin:()=>loaded++,setView:(v:string)=>entered.push(v)}
  vm.runInNewContext(permission + '\n' + entry + '\nenterRequestedAdmin();enterRequestedAdmin()',adminCtx)
  assert.equal(adminCtx.memberTab,'keys')
  assert.equal(loaded,1)
  assert.deepEqual(entered,['members'])
  for (const me of [{role:'member',admin:{super:false,pages:[]}},{role:'member',admin:{super:false,pages:['models']}}]) {
    const c = {...adminCtx,me,memberTab:'people',adminEntryPending:true}
    vm.runInNewContext(permission + '\n' + entry + '\nenterRequestedAdmin()',c)
    assert.equal(c.memberTab,'people','管理员页权限不能升级为源站凭据权限')
  }

  // 明确缺配置的 503 必须一次返回，不能被通用重连等待掩盖。
  const apiCode = PAGE.match(/const apiRequest = async \(path, opts\) => \{[\s\S]*?\n\}/)?.[0]
  const apiWrapper = PAGE.match(/const api = \(path, opts\) => \{[\s\S]*?\n\}/)?.[0]
  assert.ok(apiCode, '找到当前前端请求实现 apiRequest')
  assert.ok(apiWrapper, '找到当前前端 API 包装入口')
  let requests = 0, helped = 0
  const apiCtx: any = {roBlocked:()=>false,Date,Math,AbortController,setTimeout,clearTimeout,DOMException,
    RETRY_WINDOW:90000,TRY_TIMEOUT:45000,TRY_TIMEOUT_UPLOAD:100000,RETRY_TIP_AFTER:1000,RETRY_BACKOFF_MAX:1000,
    retrying:new Set(),syncReconn:()=>{},napMs:()=>{throw Error('不应重连')},obApiError:()=>helped++,
    fetch:async()=>{requests++;return {status:503,ok:false,json:async()=>({error:{code:'SOURCE_NOT_CONFIGURED',message:'未配置源站连接'}})}}}
  await assert.rejects(vm.runInNewContext(apiCode + '\n' + apiWrapper + ";api('/test')",apiCtx), (e:any)=>e.code === 'SOURCE_NOT_CONFIGURED')
  assert.equal(requests,1)
  assert.equal(helped,1)
  const quick = PAGE.match(/window\.obCanvasStart = async \(kind\) => \{[\s\S]*?\n\}/)![0]
  assert.ok(!/agtFire|agtSend|\/run|\.click\(/.test(quick), '快速开始不自动发送或运行')
  const actions: string[] = []
  const quickCtx: any = {window:{},filmId:'mock-film',agtOn:()=>false,fitView:()=>actions.push('fit'),toast:()=>{},
    scpPickMode:async(mode:string)=>actions.push('mode:'+mode),$:()=>({focus:()=>actions.push('focus')})}
  quickCtx.window={addNode:async(type:string)=>actions.push('node:'+type),agtOpenForNewProject:async()=>actions.push('open')}
  vm.runInNewContext(quick,quickCtx)
  await quickCtx.window.obCanvasStart('script')
  assert.deepEqual(actions,['open','mode:create','focus'], '剧本入口进入真实原创模式并聚焦输入')
  actions.length=0
  await quickCtx.window.obCanvasStart('breakdown')
  assert.deepEqual(actions,['node:breakdown','fit'], '拉片入口只准备本地空白卡')
  assert.ok(!JSON.stringify(onboardingStatus(owner)).includes('mock-custom-local-only'), '只下发就绪状态，不下发凭据')
  console.log('✓ 新手引导：渠道隔离、按账号持久关闭、真实创作判据、权限深链、错误操作入口、缺配置不重连、快速开始不自动付费')
} finally {
  globalThis.fetch = originalFetch
  data.db.close()
  rmSync(dir,{recursive:true,force:true})
}
