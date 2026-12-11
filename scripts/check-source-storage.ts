/** Offline source storage contract checks. No application listener, provider traffic, real DATA_DIR or env file. */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm, stat, utimes, symlink, truncate } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { Readable, Writable } from 'node:stream'
import { createReadStream, existsSync } from 'node:fs'
import { relative, extname } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'
import vm from 'node:vm'
import { execFileSync } from 'node:child_process'
import { createServerT } from '../src/i18n/server.ts'
const dir = await mkdtemp(resolve(tmpdir(),'popxtv-source-storage-'))
Object.assign(process.env,{DATA_DIR:dir,POPX_SOURCE_BASE_URL:'https://storage.mock.invalid',POPX_SOURCE_SKEY:'skey_live_1111111111111111_' + 'A'.repeat(43),POPX_SOURCE_ALLOW_INSECURE:'',POPX_OPEN_STORAGE_CLIENT_ID:'must-not-be-used',POPX_OPEN_STORAGE_CLIENT_SECRET:'must-not-be-used'})
const originalFetch = globalThis.fetch, oldLog = console.log, oldWarn = console.warn
const originalNow = Date.now
const logs: string[] = []; console.log = console.warn = (...a:unknown[]) => { logs.push(a.map(String).join(' ')) }
let mode = '', calls = 0, posts = 0, feature = true, legacy = false, workspace = 'workspace-a'
let scopes = ['storage:read','storage:write']
const objects = new Map<string,{id:string;key:string;size:number;sha256:string;state:string;bytes:Buffer;origin:string}>()
const sha = (bytes:Buffer) => createHash('sha256').update(bytes).digest('hex')
const json = (v:unknown,s=200) => new Response(JSON.stringify(v),{status:s,headers:{'content-type':'application/json','x-request-id':'req_storage'}})
const fail = (code:string,status:number) => json({error:{code,message:'unsafe upstream ' + process.env.POPX_SOURCE_SKEY,providerCode:'OPEN_STORAGE_UPLOAD_CONFIRM_MISMATCH',retryAction:'contact_source'}},status)
let hold: (() => Promise<void>) | null = null
const hits: string[] = []
globalThis.fetch = async (input,init) => {
  const url = new URL(String(input)); calls++; hits.push((init?.method ?? 'GET') + ' ' + url.pathname)
  assert.equal(url.origin,process.env.POPX_SOURCE_BASE_URL,'only current source is reachable')
  assert.equal(new Headers(init?.headers).get('authorization'),'Bearer ' + process.env.POPX_SOURCE_SKEY)
  assert.equal(init?.redirect,'manual')
  const method = init?.method ?? 'GET', path = url.pathname
  if(mode==='auth')return fail('invalid_skey',401)
  if (path === '/v1/agent/self') return json({keyId:'1111111111111111',instanceId:'instance-a',status:'active',scopes,sourceVersion:'2026.10.30.2',workspace:{id:workspace,label:'Mock'},balance:{points:500}})
  if (path === '/v1/agent/capabilities') return json({...(legacy ? {version:'2026.10.30.2'} : {sourceVersion:'2026.10.30.2'}),features:{storageArchive:feature}})
  if (path === '/v1/storage/usage') return json({objectCount:objects.size,totalBytes:32,readyBytes:20,limitBytes:5368709120,accounting:'workspace_registered',configured:feature,providerSecret:'must-not-leave'})
  if (path === '/v1/storage/objects' && method === 'POST') {
    posts++
    assert.ok(init?.body instanceof Readable,'archive uses stream rather than whole file Buffer')
    assert.equal((init as {duplex?:string}).duplex,'half')
    const bytes = Buffer.from(await new Response(init?.body as never).arrayBuffer())
    assert.equal(new Headers(init?.headers).get('content-length'),String(bytes.length),'accurate Content-Length')
    const statuses:Record<string,[string,number]> = {quota:['storage_quota_exceeded',413],unconfigured:['storage_unavailable',503],confirm:['storage_provider_error',502],conflict:['object_conflict',409]}
    if (statuses[mode]) return fail(...statuses[mode])
    const key = url.searchParams.get('key')!, old = [...objects.values()].find(o=>o.key===key)
    if (old && (old.state === 'deleted' || !old.bytes.equals(bytes))) return fail('object_conflict',409)
    if (old) return json(old,201)
    const r = {id:'so_' + String(objects.size + 1).padStart(32,'0'),key,size:bytes.length,sha256:sha(bytes),state:mode==='pending'?'uploading':'ready',bytes,origin:'client',mimeType:'application/octet-stream'}
    objects.set(r.id,r)
    if (hold) await hold()
    return json(r,201)
  }
  if (path === '/v1/storage/objects') {
    const items = [...objects.values()].filter(o=>o.key.startsWith(url.searchParams.get('prefix') || ''))
    const marker = url.searchParams.get('marker'), offset = marker ? items.findIndex(o=>o.id===marker) + 1 : 0
    const page = items.slice(offset,offset+1)
    return mode==='stuck-page' ? json({items:page,hasMore:true,nextMarker:'so_stuck'}) : json({items:page,hasMore:offset+1<items.length,nextMarker:offset+1<items.length?page[0]?.id:null})
  }
  const match = /^\/v1\/storage\/objects\/(so_\w+)(?:\/(content|restore|restore-status))?$/.exec(path)
  assert.ok(match,'fixed storage routes only: ' + path)
  const o = objects.get(match[1]!)
  if (!o) return fail('resource_forbidden',403)
  if (match[2] === 'content') {
    if (mode==='cold') return fail('storage_restore_required',409)
    if (mode==='redirect') return new Response(null,{status:302,headers:{location:'https://provider.invalid/private'}})
    return new Response(mode==='corrupt'?Buffer.from('corrupt'):o.bytes)
  }
  if (match[2] === 'restore') { assert.equal(JSON.parse(String(init?.body)).days,1); return json({id:o.id,restoreStatus:'restoring'}) }
  if (match[2] === 'restore-status') return json({id:o.id,restoreStatus:'restored'})
  if (method==='DELETE') {
    if (mode==='delete-failed') return fail('storage_provider_error',502)
    o.state='deleted'; return json(o)
  }
  return json(o)
}
let db:typeof import('../src/db/index.ts')|undefined
let checks = 0
const check = async (label:string,fn:()=>unknown|Promise<unknown>) => { await fn(); checks++; oldLog('✓ ' + label) }
try {
  const storage = await import('../src/gateway/storage.ts')
  const conn = await import('../src/source/config.ts')
  const client = await import('../src/source/client.ts')
  const archive = await import('../src/archive.ts')
  const cache = await import('../src/local-cache.ts')
  const {SourceError} = await import('../src/source/errors.ts')
  db = await import('../src/db/index.ts')
  const rel = 'uploads/mock/file.bin', file = storage.localOf(rel)
  const put = async (key:string,bytes='same') => { const p=storage.localOf(key); await mkdir(dirname(p),{recursive:true}); await writeFile(p,bytes); return p }
  await put(rel)
  await check('archive UI shows local availability separately from archive state',async()=>{
    const code=await readFile(resolve('src/web/canvas.ts'),'utf8'),start=code.indexOf('function archiveLabel('),end=code.indexOf('function costChip(',start)
    let state='ready'
    const context=vm.createContext({nodeArt:()=>({path:rel,archive:{objectId:'so_mock',state,error:null,localAvailable:true}}),esc:(s:string)=>s})
    vm.runInContext(code.slice(start,end),context)
    for(const [value,label] of [['ready','云端完成'],['pending','归档中'],['failed','归档失败'],['disabled','仅本地']]) {
      state=value;const html=context.archiveChip({});assert.ok(html.includes(label));assert.ok(html.includes('本地可用'))
    }
  })
  await check('sourceVersion protocol and storage scopes',async()=>assert.equal((await storage.storageStatus()).supported,true))
  await check('legacy version protocol',async()=>{legacy=true;assert.equal((await storage.storageStatus()).supported,true);legacy=false})
  await check('storageArchive false is not success',async()=>{feature=false;assert.equal((await storage.storageStatus()).supported,false);feature=true})
  await check('legacy direct ledger cannot authorize eviction',()=>{db!.db.prepare('INSERT INTO storage_objects VALUES (?,?,?)').run(rel,4,Date.now());assert.equal(db!.storedFiles.has(rel),false)})
  let first = ''
  await check('stream upload; immutable key; durable ready mapping',async()=>{
    const got=await storage.upload(rel);first=got.objectId
    const row=db!.storedFiles.get(rel)!;assert.ok(row);assert.equal(row.logicalKey,'files/'+rel+'/'+sha(Buffer.from('same')));assert.equal(row.objectId,first)
    assert.equal(row.state,'ready'); assert.ok(row.uploadedAt>0)
  })
  await check('same key and identical bytes replay returns original so_id',async()=>assert.equal((await storage.upload(rel)).objectId,first))
  await check('mapping survives separate process restart',()=>{
    const value=execFileSync(process.execPath,['--input-type=module','-e',"const {storedFiles,db}=await import('./src/db/index.ts'); console.log(JSON.stringify(storedFiles.get('uploads/mock/file.bin'))); db.close()"],{cwd:process.cwd(),env:process.env,encoding:'utf8',stdio:['ignore','pipe','pipe']})
    assert.equal(JSON.parse(value.trim()).objectId,first)
  })
  await check('same size rewrite gets a new content version; retains old version',async()=>{
    await writeFile(file,'next');const v=await storage.upload(rel);assert.notEqual(v.objectId,first);assert.equal(db!.storedFiles.versions(rel).length,2)
  })
  await check('opaque object-id pagination',async()=>{const all=await storage.list('files/uploads/mock/');assert.equal(all.length,2);assert.ok(all.every(o=>o.id.startsWith('so_')))})
  await check('stuck opaque cursor fails explicitly instead of looping',async()=>{mode='stuck-page';await assert.rejects(storage.list());mode=''})
  await check('source archive IDs cannot be used as media references',async()=>{const {uploadSourceFile}=await import('../src/source/storage.ts');const before=calls;await assert.rejects(uploadSourceFile(first));assert.equal(calls,before)})
  await check('usage scoped to workspace with whitelisted fields',async()=>{const u=await storage.usage();assert.equal(u.limitBytes,5368709120);assert.equal(u.providerSecret,undefined)})
  for (const [m,code,status] of [['conflict','object_conflict',409],['quota','storage_quota_exceeded',413],['unconfigured','storage_unavailable',503],['confirm','storage_provider_error',502]] as const) {
    await check(m+' keeps local file; does not fake ready or retry',async()=>{
      const p=await put('uploads/mock/'+m+'.bin'), before=posts;mode=m
      await assert.rejects(storage.upload('uploads/mock/'+m+'.bin'),e=>e instanceof SourceError && e.code===code && e.status===status && e.extra.providerCode==='OPEN_STORAGE_UPLOAD_CONFIRM_MISMATCH')
      assert.equal(posts,before+1);assert.ok(await stat(p));assert.equal(db!.storedFiles.has('uploads/mock/'+m+'.bin'),false);mode=''
    })
  }
  await check('unconfirmed mapping cannot claim remote deletion success',async()=>{
    const before=hits.filter(h=>h.startsWith('DELETE')).length
    await assert.rejects(storage.remove('uploads/mock/quota.bin'),e=>e instanceof SourceError&&e.code==='storage_mapping_unconfirmed')
    assert.equal(hits.filter(h=>h.startsWith('DELETE')).length,before);assert.ok(await stat(storage.localOf('uploads/mock/quota.bin')))
  })
  await check('objects above 500MiB rejected locally without upload or whole-file read',async()=>{
    const k='uploads/mock/large.bin',p=await put(k);await truncate(p,storage.OBJECT_BYTES+1)
    const before=posts;await assert.rejects(storage.upload(k),e=>e instanceof SourceError&&e.status===413);assert.equal(posts,before);await rm(p)
  })
  await check('pending source response cannot authorize eviction',async()=>{
    const k='uploads/mock/pending.bin';await put(k);mode='pending';await assert.rejects(storage.upload(k));mode='';assert.equal(db!.storedFiles.status(k)?.state,'uploading');assert.equal(db!.storedFiles.has(k),false)
  })
  await check('download verifies SHA256 and byte count before atomic publish',async()=>{await rm(file);await storage.pull(rel);assert.equal(await readFile(file,'utf8'),'next')})
  await check('corrupt stream keeps target absent',async()=>{await rm(file);mode='corrupt';await assert.rejects(storage.pull(rel));assert.equal(await stat(file).catch(()=>null),null);mode=''})
  await check('cold archive surfaces 409 and safe providerCode',async()=>{
    mode='cold';await assert.rejects(storage.pull(rel),e=>e instanceof SourceError&&e.code==='storage_restore_required'&&e.extra.providerCode==='OPEN_STORAGE_UPLOAD_CONFIRM_MISMATCH');mode=''
  })
  await check('explicit restore and status; no automatic restore',async()=>{
    assert.deepEqual(await storage.restoreObject(rel,1,'Standard'),{id:db!.storedFiles.get(rel)!.objectId,restoreStatus:'restoring'})
    assert.deepEqual(await storage.restoreStatus(rel),{id:db!.storedFiles.get(rel)!.objectId,restoreStatus:'restored'})
  })
  await check('redirect never followed; no source credential sent to provider',async()=>{mode='redirect';await assert.rejects(storage.pull(rel));mode=''})
  await check('local recovery via protected source, no signed URL',async()=>{assert.equal(await archive.ensureLocal(rel),true);assert.equal(await readFile(file,'utf8'),'next')})
  await check('actual media handler restores privately and supports Range/HEAD without redirects',async()=>{
    const code=await readFile(resolve('src/server.ts'),'utf8')
    const start=code.indexOf('async function serveMedia('), end=code.indexOf('// ---------------------------------------------------------------- 画布右栏',start)
    const cfg=await import('../src/config.ts')
    const context=vm.createContext({config:cfg.config,paths:cfg.paths,resolve,relative,extname,stat,existsSync,createReadStream,
      MIME:{'.mp4':'video/mp4'},libIdOf:()=>null,thumbWidth:()=>null,cloudCurrent:archive.cloudCurrent,cloudLocal:archive.cloudLocal,storagePull:storage.pull,
      touchLocal:cache.touchLocal,touchCache:cache.touchCache,shipDerived:archive.shipDerived,storedFiles:db!.storedFiles,DERIVED:'derived/',SourceError,
      httpStatusOf:(e:InstanceType<typeof SourceError>)=>e.status===401?502:e.status,
      json:(res:Writable & {writeHead:(n:number,h:unknown)=>void},body:unknown,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body))}})
    vm.runInContext(stripTypeScriptTypes(code.slice(start,end)),context)
    const k='uploads/mock/private.mp4',p=await put(k,'0123456789');await storage.upload(k);await rm(p)
    const invoke=async(method:string,range?:string)=>{
      const chunks:Buffer[]=[];let status=0,headers:Record<string,unknown>={}
      const res=new Writable({write(chunk,_encoding,callback){chunks.push(Buffer.from(chunk));callback()}}) as Writable & {writeHead:(n:number,h:Record<string,unknown>)=>void}
      res.writeHead=(n,h)=>{status=n;headers=h}
      const done=new Promise<void>((ok,fail)=>{res.on('finish',ok);res.on('error',fail)})
      await context.serveMedia(res,k,{method,headers:range?{range}:{}},false,null,false,null,null,false);await done
      return {status,headers,bytes:Buffer.concat(chunks)}
    }
    const range=await invoke('GET','bytes=2-5');assert.equal(range.status,206);assert.equal(range.bytes.toString(),'2345');assert.equal(range.headers.location,undefined)
    const head=await invoke('HEAD');assert.equal(head.status,200);assert.equal(head.bytes.length,0);assert.equal(head.headers['content-length'],10)
    await rm(p);mode='cold';const cold=await invoke('GET');mode=''
    assert.equal(cold.status,409);assert.equal(JSON.parse(cold.bytes.toString()).error.code,'storage_restore_required')
    assert.ok(!cold.bytes.toString().includes(process.env.POPX_SOURCE_SKEY!));await rm(p,{force:true})
  })
  await check('BaseURL switch hides all old mappings',async()=>{
    process.env.POPX_SOURCE_BASE_URL='https://other.mock.invalid';assert.equal(db!.storedFiles.has(rel),false);assert.equal(db!.storedFiles.all().length,0)
    process.env.POPX_SOURCE_BASE_URL='https://storage.mock.invalid';assert.equal(db!.storedFiles.has(rel),true)
  })
  await check('Key rotation hides old mappings',()=>{const old=process.env.POPX_SOURCE_SKEY;process.env.POPX_SOURCE_SKEY='skey_live_1111111111111111_'+'B'.repeat(43);assert.equal(db!.storedFiles.has(rel),false);process.env.POPX_SOURCE_SKEY=old})
  await check('workspace switch hides old mappings',async()=>{workspace='workspace-b';await client.sourceSelf();assert.equal(db!.storedFiles.has(rel),false);workspace='workspace-a';await client.sourceSelf();assert.equal(db!.storedFiles.has(rel),true)})
  await check('inflight source switch never publishes ready mapping',async()=>{
    const k='uploads/mock/race.bin';await put(k);hold=async()=>{process.env.POPX_SOURCE_BASE_URL='https://other.mock.invalid'}
    await assert.rejects(storage.upload(k));hold=null;process.env.POPX_SOURCE_BASE_URL='https://storage.mock.invalid';assert.equal(db!.storedFiles.has(k),false)
  })
  await check('path traversal and symlinked local inputs blocked',async()=>{
    for(const k of ['../x','/absolute','a/../b','a\\b','a//b','a\u0000b']) assert.throws(()=>storage.localOf(k))
    const p=storage.localOf('uploads/mock/symlink.bin');await symlink('/etc/hostname',p);await assert.rejects(storage.upload('uploads/mock/symlink.bin'));await rm(p)
  })
  await check('ready mapping plus source confirmation plus matching bytes permits cache eviction',async()=>{
    const future = originalNow()+4*3600000; Date.now=()=>future
    await storage.upload(rel);const old=new Date(Date.now()-3*3600000);await utimes(file,old,old)
    const r=await cache.sweepLocal({apply:true,includeOld:true});assert.ok(r.removed.uploads?.files);assert.equal(await stat(file).catch(()=>null),null);assert.equal(db!.storedFiles.has(rel),true)
  })
  await check('evicted original is recoverable after restart',async()=>{await storage.pull(rel);assert.equal(await readFile(file,'utf8'),'next')})
  await check('disabled source archive capability never evicts a ready local copy',async()=>{
    feature=false;await cache.sweepLocal({apply:true,includeOld:true});assert.ok(await stat(file));feature=true
  })
  await check('same size changed bytes never evicted',async()=>{
    await writeFile(file,'oops');const old=new Date(Date.now()-3*3600000);await utimes(file,old,old);await cache.sweepLocal({apply:true,includeOld:true});assert.equal(await readFile(file,'utf8'),'oops')
  })
  await check('failed remote verification never evicts local original',async()=>{
    await writeFile(file,'next');const old=new Date(Date.now()-3*3600000);await utimes(file,old,old);const row=db!.storedFiles.get(rel)!,o=objects.get(row.objectId!)!;o.state='failed'
    await cache.sweepLocal({apply:true,includeOld:true});assert.ok(await stat(file));o.state='ready'
  })
  await check('queue blocks cache eviction',async()=>{
    db!.db.prepare('INSERT INTO source_archive_queue VALUES (?,?,?)').run(conn.storageConnectionIdentity(),rel,Date.now()+1000000)
    await cache.sweepLocal({apply:true,includeOld:true});assert.ok(await stat(file));db!.db.prepare('DELETE FROM source_archive_queue').run()
  })
  await check('explicit remote delete failure retains compensation state and local bytes',async()=>{
    mode='delete-failed';await assert.rejects(storage.remove(rel));assert.ok(db!.storedFiles.versions(rel).some(r=>r.state==='deleting'));assert.ok(await stat(file));mode=''
  })
  await check('explicit delete removes all registered versions; cache operations never DELETE',async()=>{
    await storage.remove(rel);assert.ok(db!.storedFiles.versions(rel).every(r=>r.state==='deleted'));assert.ok(await stat(file));await storage.remove(rel)
  })
  await check('deleted immutable key cannot silently be reused',async()=>{await writeFile(file,'same');await assert.rejects(storage.upload(rel),e=>e instanceof SourceError&&e.code==='object_conflict');assert.ok(await stat(file))})
  await check('explicit migration previews without network writes',async()=>{
    const {previewStorageMigration}=await import('../src/source/storage-migration.ts')
    const before=posts,plan=await previewStorageMigration()
    assert.equal(plan.preview,true);assert.equal(posts,before);assert.ok(plan.files.length)
  })
  await check('explicit migration backs up mappings, preserves originals and old cloud versions',async()=>{
    // Use a new file; remove earlier intentional error fixtures so the migration has a valid immutable plan.
    for(const k of ['conflict','quota','unconfigured','confirm','pending','race']) await rm(storage.localOf('uploads/mock/'+k+'.bin'),{force:true})
    await rm(file);const p=await put('uploads/mock/migrate.bin','migration')
    const {applyStorageMigration}=await import('../src/source/storage-migration.ts')
    const result=await applyStorageMigration();assert.equal(result.uploaded,1);assert.equal(result.originalsDeleted,0)
    assert.equal(await readFile(p,'utf8'),'migration');const backup=await readFile(result.backup,'utf8')
    assert.ok(!backup.includes(process.env.POPX_SOURCE_SKEY!));assert.ok(JSON.parse(backup).mappings.length>0)
    assert.ok([...objects.values()].some(o=>o.state==='deleted'))
  })
  await check('source archive failure leaves succeeded generation and billing unchanged',async()=>{
    const {sourceJobAsGateway}=await import('../src/source/media.ts')
    const job=sourceJobAsGateway({id:'pj_archive',kind:'videos',model:'fixture',state:'succeeded',reservedPoints:10,chargedPoints:10,billingState:'settled',error:null,
      outputs:[{index:0,mimeType:'video/mp4',path:'https://unsafe.invalid/private',archive:{objectId:'so_fixture',state:'failed',error:'OPEN_STORAGE_UPLOAD_CONFIRM_MISMATCH',size:5}}]})
    assert.equal(job.status,'completed');assert.equal(job.billing?.chargedPoints,10)
    const out=job.raw.outputs as {archive:{state:string;error:string}}[]
    assert.equal(out[0]!.archive.state,'failed');assert.equal(out[0]!.archive.error,'OPEN_STORAGE_UPLOAD_CONFIRM_MISMATCH')
    assert.ok(!JSON.stringify(job).includes('unsafe.invalid'))
  })
  const admin=await import('../src/source/storage-admin.ts')
  const adminKey='uploads/mock/admin.bin', adminFile=await put(adminKey,'admin')
  await storage.upload(adminKey)
  let overview=await admin.storageOverview(null)
  await check('admin overview shows usage/current mappings without writes or private fields',async()=>{
    const before=posts,read=await admin.storageOverview(null)
    assert.equal(posts,before);assert.equal(read.usage?.limitBytes,5368709120)
    assert.ok(read.local.items.some(r=>r.key===adminKey&&r.localAvailable&&r.state==='ready'))
    assert.ok(read.local.states.some(r=>r.state==='failed'))
    const text=JSON.stringify(read);assert.ok(!text.includes(process.env.POPX_SOURCE_SKEY!));assert.ok(!text.includes(conn.storageConnectionIdentity()!));assert.ok(!text.includes(dir));assert.ok(!text.includes('providerSecret'))
  })
  await check('admin read-only key can inspect usage even when archive configuration is absent',async()=>{
    scopes=['storage:read'];feature=false
    const read=await admin.storageOverview(null)
    assert.equal(read.status?.readable,true);assert.equal(read.status?.supported,false);assert.ok(read.usage)
    assert.deepEqual(read.status?.missingScopes,['storage:write'])
    const before=hits.filter(h=>h.startsWith('POST')).length
    await assert.rejects(admin.storageAdminAction('restore',{revision:read.revision,key:adminKey,objectId:db!.storedFiles.get(adminKey)?.objectId}),e=>e instanceof SourceError&&e.status===409)
    assert.equal(hits.filter(h=>h.startsWith('POST')).length,before);feature=true;scopes=['storage:read','storage:write']
  })
  await check('admin missing read scope disables remote reads, with local mappings intact',async()=>{
    scopes=['storage:write'];const before=hits.filter(h=>h==='GET /v1/storage/usage').length
    const read=await admin.storageOverview(null);assert.equal(read.status?.readable,false);assert.equal(read.usage,null);assert.ok(read.local.total>0)
    await assert.rejects(admin.storageObjects(null,read.revision));assert.equal(hits.filter(h=>h==='GET /v1/storage/usage').length,before)
    scopes=['storage:read','storage:write']
  })
  await check('admin remote inventory is bounded, validates opaque marker and does not mutate',async()=>{
    overview=await admin.storageOverview(null);const before=hits.filter(h=>h.startsWith('POST')).length
    const page=await admin.storageObjects(null,overview.revision);assert.equal(page.items.length,1);assert.equal(page.hasMore,true)
    const next=await admin.storageObjects(page.nextMarker!,overview.revision);assert.notEqual(next.items[0]?.id,page.items[0]?.id)
    await assert.rejects(admin.storageObjects('../invalid',overview.revision));assert.equal(hits.filter(h=>h.startsWith('POST')).length,before)
  })
  await check('admin migration preview scans originals but never uploads',async()=>{
    const before=posts
    const plan=await admin.storageAdminAction('migration-preview',{revision:overview.revision}) as {preview:boolean;total:number}
    assert.equal(plan.preview,true);assert.ok(plan.total>0);assert.equal(posts,before);assert.equal(await readFile(adminFile,'utf8'),'admin')
  })
  await check('admin stale object mapping blocks actions before content/provider requests',async()=>{
    const before=hits.length
    await assert.rejects(admin.storageAdminAction('pull',{revision:overview.revision,key:adminKey,objectId:'so_wrong'}),e=>e instanceof SourceError&&e.code==='object_not_ready')
    assert.ok(hits.slice(before).every(h=>!h.includes('/objects/')))
  })
  await check('admin explicit cold restore/status and cache recovery use the mapped object',async()=>{
    const body={revision:overview.revision,key:adminKey,objectId:db!.storedFiles.get(adminKey)?.objectId}
    const before=hits.filter(h=>h.startsWith('POST')&&h.endsWith('/restore')).length
    assert.deepEqual(await admin.storageAdminAction('restore',body),{id:body.objectId,restoreStatus:'restoring'})
    assert.equal(hits.filter(h=>h.startsWith('POST')&&h.endsWith('/restore')).length,before+1)
    assert.deepEqual(await admin.storageAdminAction('restore-status',body),{id:body.objectId,restoreStatus:'restored'})
    await rm(adminFile);await admin.storageAdminAction('pull',body);assert.equal(await readFile(adminFile,'utf8'),'admin')
  })
  await check('admin recovery errors retain safe code/requestId without retry or losing originals',async()=>{
    await rm(adminFile);mode='cold'
    await assert.rejects(admin.storageAdminAction('pull',{revision:overview.revision,key:adminKey,objectId:db!.storedFiles.get(adminKey)?.objectId}),e=>e instanceof SourceError&&e.code==='storage_restore_required'&&e.requestId==='req_storage')
    assert.ok(!existsSync(adminFile));mode='';await storage.pull(adminKey)
  })
  await check('admin connection switch isolates ledger and rejects an old page action',async()=>{
    const oldRevision=overview.revision;workspace='admin-other';await client.sourceSelf()
    const other=await admin.storageOverview(null);assert.equal(other.local.total,0);assert.notEqual(other.revision,oldRevision)
    const before=calls;await assert.rejects(admin.storageAdminAction('migration-preview',{revision:oldRevision}),e=>e instanceof SourceError&&e.status===409);assert.equal(calls,before)
    workspace='workspace-a';await client.sourceSelf();overview=await admin.storageOverview(null)
  })
  await check('admin HTTP routes preserve malformed JSON and source errors safely',async()=>{
    const {handleSourceApi}=await import('../src/api/source.ts')
    let response:unknown,code=0
    const request=async(url:string,method:string,body:unknown)=>handleSourceApi({req:{url,method} as never,res:{setHeader:()=>{}} as never,readJson:async()=>body as never,json:(_r,value,status=200)=>{response=value;code=status}})
    await request('/api/source/storage/restore','POST',[]);assert.equal(code,400)
    await request('/api/source/storage/restore','POST',{revision:'stale'});assert.equal(code,409)
    assert.equal((response as {error:{code:string}}).error.code,'source_connection_changed')
    await request('/api/source/storage/overview?offset=invalid','GET',null);assert.equal(code,400)
    await request('/api/source/storage/objects?revision='+overview.revision,'GET',null);assert.equal(code,200)
  })
  await check('admin HTTP gate denies anonymous, API token and delegated admin before handler',async()=>{
    const server=await readFile(resolve('src/server.ts'),'utf8'),start=server.indexOf("  if (path === '/api/source' || path.startsWith('/api/source/')) {"),end=server.indexOf("  if (path === '/api/ai/capabilities'",start)
    const gate=stripTypeScriptTypes('(async()=>{'+server.slice(start,end)+'})()')
    for (const [me,token,method,contentType,status] of [[null,false,'GET','',401],[{owner:true},true,'GET','',403],[{owner:false},false,'GET','',403],[{owner:true},false,'POST','text/plain',415],[{owner:true},false,'POST','application/json',200]] as const) {
      let actual=0,called=false
      const context=vm.createContext({path:'/api/source/storage/restore',method,me,viaToken:token,req:{headers:{'content-type':contentType}},res:{setHeader:()=>{}},readJson:()=>{},isSuper:(u:{owner:boolean})=>u.owner,json:(_r:unknown,_v:unknown,s:number)=>{actual=s},handleSourceApi:async()=>{called=true;actual=200;return true}})
      await vm.runInContext(gate,context);assert.equal(actual,status);assert.equal(called,status===200)
    }
  })
  await check('cloud storage pane renders scope failures, mapping states and escaped filenames',async()=>{
    const code=await readFile(resolve('src/web/page.ts'),'utf8'),start=code.indexOf('let storageAdmin = null'),end=code.indexOf('/* ---------------------------------------------------------------- 人像库',start)
    const t=createServerT('zh-CN')
    const context=vm.createContext({window:{popT:t,popH:t},api:async()=>{},keyJson:()=>{},renderMembers:()=>{},confirm:()=>false,esc:(v:unknown)=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),keyRow:(a:string,b:string)=>a+b,SRC_STATE:{connected:'已连接'}})
    vm.runInContext(code.slice(start,end),context)
    const render=(value:unknown)=>{context.fixture=value;return vm.runInContext('storageAdmin = fixture; storageAdminPane()',context) as string}
    let html=render({...overview,status:{...overview.status,supported:false,readable:false,missingScopes:['storage:read','storage:write'],reason:'缺少存储权限'}})
    assert.ok(html.includes('storage:read'));assert.ok(html.includes('storage:write'));assert.match(html,/onclick="storageList\(false\)" disabled/)
    assert.ok(html.includes('归档失败'));assert.ok(html.includes('本地可用'));assert.ok(html.includes('预览存量迁移'))
    html=render({...overview,local:{...overview.local,items:[{key:'<script>alert(1)</script>',state:'ready',objectId:'so_mock',size:5,localAvailable:false}]}})
    assert.ok(html.includes('&lt;script>'));assert.ok(!html.includes('<script>'))
    assert.match(html,/onclick="storageAction\('pull',0\)"/)
    assert.ok(!html.includes('CLIENT_SECRET'));assert.ok(!html.includes(process.env.POPX_SOURCE_SKEY!))
    assert.ok(code.includes("isSuper ? ['portraits', 'perms', 'storage']"))
  })
  await check('browser storage writes never auto-retry network/502 failures',async()=>{
    const code=await readFile(resolve('src/web/page.ts'),'utf8'),start=code.indexOf('const apiRequest = async (path, opts) =>'),end=code.indexOf('\n}',start)+2
    assert.ok(start>=0&&end>start,'找到当前前端请求实现 apiRequest')
    let fetched=0
    const context=vm.createContext({AbortController,DOMException,Date,Math,Set,setTimeout,clearTimeout,roBlocked:()=>false,RETRY_WINDOW:90000,TRY_TIMEOUT:45000,TRY_TIMEOUT_UPLOAD:180000,RETRY_TIP_AFTER:1,RETRY_BACKOFF_MAX:3000,retrying:new Set(),syncReconn:()=>{},obApiError:()=>{},napMs:()=>{throw new Error('must not retry')},location:{},fetch:async()=>{fetched++;return json({error:{code:'storage_provider_error',message:'安全错误',requestId:'req_ui',providerCode:'OPEN_STORAGE_UPLOAD_CONFIRM_MISMATCH'}},502)}})
    vm.runInContext(code.slice(start,end)+'\nthis.callApi = apiRequest',context)
    await assert.rejects(context.callApi('/source/storage/restore',{method:'POST',body:'{}'}),(e:unknown)=>(e as {providerCode:string}).providerCode==='OPEN_STORAGE_UPLOAD_CONFIRM_MISMATCH');assert.equal(fetched,1)
  })
  await check('401 invalidates source connection and blocks further requests',async()=>{
    mode='auth';const before=calls
    await assert.rejects(storage.usage(),e=>e instanceof SourceError&&e.code==='invalid_skey')
    assert.equal(conn.connectionState(),'invalid_skey');assert.equal(calls,before+1)
    await assert.rejects(storage.usage());assert.equal(calls,before+1);mode=''
  })
  await check('storage errors/logs never contain full skey or Authorization',()=>{assert.ok(!logs.join('\n').includes(process.env.POPX_SOURCE_SKEY!));assert.ok(!logs.join('\n').includes('Bearer '));assert.ok(hits.every(h=>!h.includes('openstorage')))})
  oldLog('PASS source storage: '+checks+' scenarios ('+calls+' offline source requests; no listener, cloud writes or paid calls)')
} finally {
  globalThis.fetch=originalFetch;console.log=oldLog;console.warn=oldWarn
  Date.now=originalNow
  db?.db.close();await rm(dir,{recursive:true,force:true})
}
