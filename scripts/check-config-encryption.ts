/** 配置加密回归：仅 /tmp、假凭据、离线处理器；不加载 .env、不启动应用。 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createCipheriv, createHash, createPrivateKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'popxtv-config-encryption-'))
for (const k of Object.keys(process.env)) if (/^(DATA_DIR|POPX_|LLM_|OIDC_|QWEN_|BYTEPLUS_|OPENGW_)/.test(k)) delete process.env[k]
process.env.DATA_DIR = root
const originalFetch = globalThis.fetch
globalThis.fetch = async () => { throw new Error('配置加密回归禁止网络访问') }
const crypto = await import('../src/config-encryption.ts')
const source = await import('../src/source/config.ts')
const credentials = await import('../src/credentials.ts')
const state = await import('../src/setup/state.ts')
const sourceSecret = 'mock-source-secret-for-offline-test'
const llmSecret = 'mock-custom-llm-secret-for-offline-test'
const oidcSecret = 'mock-oidc-secret-for-offline-test'
const self = { status:'active',keyId:'mock',instanceId:'mock-instance',scopes:[],expiresAt:null,workspace:{id:'mock-workspace',label:'mock'},balance:{points:0},sourceVersion:'mock' } as any
const instance = { initialized:true,mode:'multi',createdAt:123,oidc:{issuer:'https://oidc.example.invalid',clientId:'mock-client',clientSecret:oidcSecret,redirectUri:'https://local.example.invalid/oauth/callback',scope:'openid profile'} } as const
let database: typeof import('../src/db/index.ts') | undefined
try {
  const keyFile = join(root,'private/config-rsa-private.pem')
  assert.equal(crypto.configEncryptionStatus().mode, 'unconfigured')
  assert.equal(existsSync(keyFile),false,'读取状态不生成密钥')
  source.saveConnection('https://source.example.invalid',sourceSecret,self)
  assert.equal(crypto.configEncryptionStatus().mode,'rsa')
  assert.equal(createPrivateKey(readFileSync(keyFile)).asymmetricKeyDetails?.modulusLength,3072)
  assert.equal(statSync(keyFile).mode & 0o777,0o600)
  assert.equal(statSync(join(root,'private')).mode & 0o777,0o700)
  assert.equal(source.currentConnection()?.skey,sourceSecret)
  credentials.saveCustom('llm',{key:llmSecret,baseUrl:'https://custom.example.invalid/v1'})
  state.saveInstanceConfig(instance)
  assert.equal(credentials.fileKey('llm'),llmSecret)
  assert.equal(state.loadInstanceConfig().oidc?.clientSecret,oidcSecret)
  for(const [file,secret] of [['source.json',sourceSecret],['credentials.json',llmSecret],['instance.json',oidcSecret]]) {
    assert.ok(!readFileSync(join(root,file!),'utf8').includes(secret!),'配置不含明文业务密钥')
    assert.equal(statSync(join(root,file!)).mode & 0o777,0o600)
  }
  const fresh = "const s=await import('./src/source/config.ts'),c=await import('./src/credentials.ts'),o=await import('./src/setup/state.ts');if(s.currentConnection().skey!==process.env.MOCK_SOURCE||c.fileKey('llm')!==process.env.MOCK_LLM||o.loadInstanceConfig().oidc.clientSecret!==process.env.MOCK_OIDC)throw Error('restart-read-failed');console.log('restart-ok')"
  assert.match(execFileSync(process.execPath,['--input-type=module','-e',fresh],{cwd:new URL('..',import.meta.url),env:{...process.env,MOCK_SOURCE:sourceSecret,MOCK_LLM:llmSecret,MOCK_OIDC:oidcSecret},encoding:'utf8'}),/restart-ok/)
  const sealed = crypto.sealConfigSecret('mock-bound-value','purpose-a') as import('../src/config-encryption.ts').RsaSealed
  assert.equal(crypto.openConfigSecret(sealed,'purpose-a'),'mock-bound-value')
  assert.throws(()=>crypto.openConfigSecret(sealed,'purpose-b'),/密钥/,'跨用途复制不能解密')
  for(const field of ['data','tag','wrappedKey'] as const) {
    const bytes=Buffer.from(sealed[field],'base64');bytes[0]^=1
    assert.throws(()=>crypto.openConfigSecret({...sealed,[field]:bytes.toString('base64')},'purpose-a'),/密钥/,'篡改认证失败')
  }
  const pem = readFileSync(keyFile,'utf8'), fingerprint=crypto.configEncryptionStatus().fingerprint
  const snapshot = readFileSync(join(root,'source.json'),'utf8')
  renameSync(keyFile,keyFile+'.backup')
  assert.equal(source.currentConnection(),null)
  assert.equal(credentials.fileKey('llm'),'')
  assert.equal(credentials.channelOf('llm'),'custom','解密失败不能切换到源站')
  assert.equal(credentials.keySource('llm'),'file')
  assert.equal(state.loadInstanceConfig().initialized,true)
  assert.equal(state.loadInstanceConfig().oidc?.clientSecret,'')
  assert.equal(crypto.configEncryptionStatus().mode,'unreadable')
  assert.throws(()=>crypto.initializeConfigEncryption({mode:'generate'}),/密钥/,'不自动换钥')
  assert.throws(()=>source.saveConnection('https://source.example.invalid','mock-replacement',self),/密钥/)
  assert.equal(existsSync(keyFile),false)
  assert.equal(readFileSync(join(root,'source.json'),'utf8'),snapshot,'失钥失败保留原密文')
  const wrongPem=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'}).toString()
  assert.throws(()=>crypto.initializeConfigEncryption({mode:'import',privateKeyPem:wrongPem}),/密钥/)
  crypto.initializeConfigEncryption({mode:'import',privateKeyPem:pem})
  assert.equal(crypto.configEncryptionStatus().fingerprint,fingerprint)
  assert.equal(source.currentConnection()?.skey,sourceSecret)
  assert.throws(()=>crypto.initializeConfigEncryption({mode:'import',privateKeyPem:wrongPem}),/不能直接覆盖/)
  const wrongFile=join(root,'wrong-private.pem');writeFileSync(wrongFile,wrongPem,{mode:0o600})
  process.env.POPX_CONFIG_RSA_PRIVATE_KEY_FILE=wrongFile
  assert.equal(crypto.configEncryptionStatus().mode,'unreadable')
  assert.throws(()=>credentials.saveCustom('llm',{key:'mock-overwrite'}),/密钥/)
  delete process.env.POPX_CONFIG_RSA_PRIVATE_KEY_FILE

  // 旧明文升级保留标识、连接状态、日期和额外字段。
  writeFileSync(join(root,'source.json'),JSON.stringify({baseUrl:'https://source.example.invalid',skey:sourceSecret,self,state:'connected',checkedAt:456,savedAt:123,error:''}))
  writeFileSync(join(root,'credentials.json'),JSON.stringify({llmKey:llmSecret,llmChannel:'custom',llmBaseUrl:'https://custom.example.invalid/v1',marker:'keep'}))
  writeFileSync(join(root,'instance.json'),JSON.stringify(instance))
  assert.equal(crypto.configEncryptionStatus().plaintext,3)
  crypto.migrateConfigSecrets()
  assert.equal(crypto.configEncryptionStatus().plaintext,0)
  assert.equal(JSON.parse(readFileSync(join(root,'source.json'),'utf8')).savedAt,123)
  assert.equal(JSON.parse(readFileSync(join(root,'credentials.json'),'utf8')).marker,'keep')
  assert.equal(credentials.channelOf('llm'),'custom')
  assert.equal(credentials.fileKey('llm'),llmSecret)
  assert.equal(state.loadInstanceConfig().oidc?.clientSecret,oidcSecret)

  // 旧环境密钥（含原 OIDC 的 16 字节 IV）仍可读，并可显式迁移至 RSA。
  const legacy=join(root,'legacy');mkdirSync(legacy)
  process.env.DATA_DIR=legacy;process.env.POPX_SOURCE_CONFIG_KEY=' mock-legacy-config-master '
  source.saveConnection('https://source.example.invalid',sourceSecret,self)
  credentials.saveCustom('llm',{key:llmSecret})
  const iv=randomBytes(16),cipher=createCipheriv('aes-256-gcm',createHash('sha256').update(process.env.POPX_SOURCE_CONFIG_KEY).digest(),iv)
  const bytes=Buffer.concat([cipher.update(oidcSecret),cipher.final()])
  writeFileSync(join(legacy,'instance.json'),JSON.stringify({...instance,oidc:{...instance.oidc,clientSecret:'encrypted:aes-256-gcm:'+iv.toString('base64')+':'+bytes.toString('base64')+':'+cipher.getAuthTag().toString('base64')}}))
  assert.equal(state.loadInstanceConfig().oidc?.clientSecret,oidcSecret)
  assert.equal(crypto.configEncryptionStatus().legacy,3,'三类旧环境密钥密文都计入迁移状态')
  crypto.initializeConfigEncryption({mode:'generate'});crypto.migrateConfigSecrets()
  delete process.env.POPX_SOURCE_CONFIG_KEY
  assert.equal(source.currentConnection()?.skey,sourceSecret)
  assert.equal(state.loadInstanceConfig().oidc?.clientSecret,oidcSecret)
  assert.equal(credentials.fileKey('llm'),llmSecret)
  assert.equal(crypto.configEncryptionStatus().legacy,0)
  // 迁移前任何一项解不开，所有配置文件原文不变。
  const prior=readFileSync(join(legacy,'source.json'),'utf8')
  writeFileSync(join(legacy,'credentials.json'),JSON.stringify({llmKey:{iv:'bad',tag:'bad',data:'bad'}}))
  assert.throws(()=>crypto.migrateConfigSecrets(),/密钥/)
  assert.equal(readFileSync(join(legacy,'source.json'),'utf8'),prior)

  process.env.DATA_DIR=root
  database=await import('../src/db/index.ts')
  const owner=database.users.upsert({sub:'mock-crypto-owner',username:'mock_owner',name:'Mock owner',picture:''},'mock_owner')
  const member=database.users.upsert({sub:'mock-crypto-member',username:'mock_member',name:'Mock member',picture:''},'')
  const {credentialsRoute}=await import('../src/auth/credentials-route.ts')
  async function invoke(me: any,viaToken=false,type='application/json',input:unknown={mode:'auto'}) {
    let status=200,response=''
    await credentialsRoute({path:'/api/admin/credentials/encryption',method:'POST',me,viaToken,req:{headers:{'content-type':type}} as any,res:{setHeader(){}} as any,
      readJson:async<T>()=>input as T,json:(_r,v,s=200)=>{status=s;response=JSON.stringify(v)}})
    assert.ok(!response.includes(pem)&&!response.includes(sourceSecret)&&!response.includes(llmSecret)&&!response.includes(oidcSecret),'管理接口不回传私钥或业务密钥')
    assert.ok(!response.includes(root)&&!response.includes('keyFile'),'管理接口不回传服务器文件路径')
    return {status,response}
  }
  assert.equal((await invoke(null)).status,401)
  assert.equal((await invoke(member)).status,403)
  assert.equal((await invoke(owner,true)).status,403)
  assert.equal((await invoke(owner,false,'text/plain')).status,415)
  assert.equal((await invoke(owner)).status,200)
  let credentialSnapshot: any
  await credentialsRoute({path:'/api/admin/credentials',method:'GET',me:owner,viaToken:false,req:{headers:{}} as any,res:{setHeader(){}} as any,
    readJson:async<T>()=>({}) as T,json:(_r,v)=>{credentialSnapshot=v}})
  assert.equal(credentialSnapshot.encryption,undefined,'安装后渠道接口不再下发加密面板数据')
  assert.ok(!JSON.stringify(credentialSnapshot).includes(root),'渠道接口不暴露服务器文件路径')
  assert.ok(!JSON.stringify(crypto.configEncryptionStatus()).includes('PRIVATE KEY'))
  const installer = "const {handleSetup}=await import('./src/setup/index.ts');const {loadInstanceConfig}=await import('./src/setup/state.ts');const {configEncryptionStatus}=await import('./src/config-encryption.ts');let result;const body={issuer:'https://oidc.example.invalid',clientId:'mock-client',clientSecret:'mock-installer-oidc-secret',redirectUri:'https://local.example.invalid/oauth/callback',scope:'openid profile',encryption:process.env.MOCK_IMPORT_KEY?{mode:'import',privateKeyPem:process.env.MOCK_IMPORT_KEY}:{mode:'auto'}};await handleSetup({path:'/setup/multi',method:'POST',req:{headers:{'content-type':'application/json'}},res:{},readJson:async()=>body,json:(_r,v,s=200)=>{if(s!==200)throw Error('installer-failed');result=v}});if(!loadInstanceConfig().initialized||configEncryptionStatus().mode!=='rsa'||JSON.stringify(result).includes('PRIVATE KEY'))throw Error('installer-crypto-failed');console.log('installer-ok')"
  for(const [name,extra] of [['import-install',{MOCK_IMPORT_KEY:pem}],['mounted-install',{POPX_CONFIG_RSA_PRIVATE_KEY_FILE:keyFile}]] as const) {
    assert.match(execFileSync(process.execPath,['--input-type=module','-e',installer],{cwd:new URL('..',import.meta.url),env:{...process.env,DATA_DIR:join(root,name),...extra},encoding:'utf8'}),/installer-ok/)
    assert.equal(existsSync(join(root,name,'private/config-rsa-private.pem')),name==='import-install','外部挂载不创建另一把私钥')
  }
  console.log('✓ 配置加密：默认 RSA、导入与恢复、AES 历史兼容、三类凭据迁移、重读、篡改拒绝、失钥不明文、不换渠道、管理权限与脱敏')
} finally { globalThis.fetch=originalFetch;database?.db.close();rmSync(root,{recursive:true,force:true}) }
