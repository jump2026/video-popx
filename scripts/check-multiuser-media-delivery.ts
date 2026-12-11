import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp, readFile, stat, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as pause} from 'node:timers/promises'
import {spawn, execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'

if (process.argv.includes('--child')) {
  const {downloadMediaFile} = await import('../src/gateway/media-download.ts')
  console.log(await downloadMediaFile('videos', 'restart', process.env.FIXTURE_URL!, undefined, {owner:'restart',cacheKey:'restart'}))
  process.exit(0)
}
const dir = await mkdtemp(join(tmpdir(), 'popx-multiuser-media-'))
process.env.DATA_DIR = dir
process.env.POPX_GENERATION_API_KEY = 'fixture'
process.env.MEDIA_DOWNLOAD_CONCURRENCY = '6'
process.env.MEDIA_DOWNLOAD_PER_USER = '2'
process.env.MEDIA_DOWNLOAD_VIDEOS = '4'
const bytes = Buffer.alloc(3 * 1024 * 1024 + 731)
for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + 71) % 256
const large = process.argv.includes('--large')
const loadSize = large ? 128 * 1024 * 1024 : bytes.length
const hits: {path: string; start: number; ifRange?: string}[] = []
let broken = false, changed = false, invalid = false, completeTime = 0
const server = createServer(async (req, res) => {
  assert.equal(req.method, 'GET', 'no generation POST')
  const url = new URL(req.url!, 'http://fixture')
  const name = url.pathname
  const match = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '')
  const start = Number(match?.[1]) || 0
  hits.push({path: name, start, ifRange: typeof req.headers['if-range'] === 'string' ? req.headers['if-range'] : undefined})
  if (name === '/pending') {res.writeHead(503, {'content-type':'application/json'});res.end(JSON.stringify({code:'media_backup_pending',error:'pending'}));return}
  if (name === '/forbidden') {res.writeHead(403);res.end('forbidden');return}
  let payload = bytes
  if (name === '/long') payload = await readFile(join(dir, 'tiny.mp4'))
  if (name === '/changed' && changed) payload = Buffer.from(bytes).fill(124)
  const payloadSize = name.startsWith('/load/') ? loadSize : payload.length
  const tag = name === '/changed' && changed ? '"v2"' : '"v1"'
  const ignore = name === '/ignore' || name === '/long' || (name === '/changed' && changed)
  const end = Math.min(Number(match?.[2] ?? payloadSize - 1), payloadSize - 1)
  if (name === '/invalid' && invalid) {
    res.writeHead(206, {'content-type':'video/mp4', 'content-range':'bytes 0-99/100','etag':tag});res.end(Buffer.alloc(100));return
  }
  const lo = ignore ? 0 : start, hi = ignore ? payloadSize - 1 : end
  res.writeHead(ignore ? 200 : 206, {'content-type': 'video/mp4', 'content-length': String(hi-lo+1), etag:tag,
    ...(!ignore ? {'content-range':'bytes '+lo+'-'+hi+'/'+payloadSize} : {})})
  const step = name === '/long' ? Math.ceil(payload.length / 66) : 64*1024
  for (let i=lo; i<=hi && !res.destroyed; i+=step) {
    res.write(name.startsWith('/load/') ? bytes.subarray(i % 256, i % 256 + Math.min(step, hi + 1 - i)) : payload.subarray(i, Math.min(i+step, hi+1)))
    if (['/resume','/restart','/changed','/invalid'].includes(name) && !broken && i >= 128*1024) {
      broken = true;await pause(10);res.destroy();return
    }
    await pause(name === '/long' ? 5000 : name === '/slice' && start === 0 ? 1500 : 3)
  }
  if (!res.destroyed) res.end()
})
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
const base = 'http://127.0.0.1:'+(server.address() as {port:number}).port
process.env.POPX_API_BASE = base
const {downloadMediaFile, discardDownload} = await import('../src/gateway/media-download.ts')
const {mediaScheduler,MediaScheduler} = await import('../src/gateway/media-scheduler.ts')
const {receiveMediaFile} = await import('../src/pipeline/media-delivery.ts')
const keepAlive = setInterval(()=>{},1000)
const fileHash = async (path: string) => {const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex')}
const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
try {
  if (process.argv.includes('--long')) {
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=64x64:d=1','-c:v','libx264','-threads','1',join(dir,'tiny.mp4')])
    const began=Date.now(), file=await downloadMediaFile('videos','long',base+'/long')
    const elapsed=Date.now()-began
    assert.ok(elapsed>300_000);assert.equal(hash(await readFile(file)),hash(await readFile(join(dir,'tiny.mp4'))))
    console.log('PASS continuous real MP4 transfer beyond five minutes: '+elapsed+'ms '+dir)
  } else {
    // Scheduling cancellation and fairness are independent of socket timing.
    const pool=new MediaScheduler(2,2,2,2)
    const first=await pool.acquire('busy','one','videos'), second=await pool.acquire('busy','two','videos')
    const order:string[]=[]
    const old=pool.acquire('busy','three','videos').then(r=>{order.push('busy');return r})
    const newcomer=pool.acquire('new','four','videos').then(r=>{order.push('new');return r})
    const stop=new AbortController(),cancelled=pool.acquire('cancel','five','videos',stop.signal)
    stop.abort();await assert.rejects(cancelled);first();const rnew=await newcomer;assert.equal(order[0],'new');rnew();(await old)();second();assert.equal(pool.snapshot().active,0)

    const rotation=new MediaScheduler(1,1,1,1)
    const rotateHeld=await rotation.acquire('a','a0','images'), rotated:string[]=[]
    const repeat=rotation.acquire('a','a1','images').then(r=>{rotated.push('a');r()})
    const b=rotation.acquire('b','b1','images').then(r=>{rotated.push('b');r()})
    const c=rotation.acquire('c','c1','images').then(r=>{rotated.push('c');r()})
    rotateHeld();await Promise.all([repeat,b,c]);assert.deepEqual(rotated,['b','c','a'],'three-way round robin cannot alternate two users forever')
    const reserved=new MediaScheduler(2,2,2,2)
    const held=await reserved.acquire('same','mj','images',undefined,true)
    const otherPrimary=reserved.acquire('same','mj','images',undefined,true)
    const backup=await reserved.acquire('same','mj','images')
    assert.equal(reserved.snapshot().active,2,'pending primary cannot occupy the backup slot of the same job')
    backup();held();(await otherPrimary)()

    // Connection break, process restart, changed object, ignored Range, and malformed ranges.
    for (const mode of ['resume','restart','changed','invalid']) {
      broken=false;changed=false;invalid=false
      await assert.rejects(downloadMediaFile('videos',mode,base+'/'+mode,undefined,{owner:mode,cacheKey:mode}))
      if(mode==='changed')changed=true
      if(mode==='invalid') {
        invalid=true;await assert.rejects(downloadMediaFile('videos',mode,base+'/'+mode,undefined,{cacheKey:mode}),/分段/);invalid=false
      }
      let path:string
      if(mode==='restart') {
        path=await new Promise<string>((resolve,reject)=>{
          const child=spawn(process.execPath,['scripts/check-multiuser-media-delivery.ts','--child'],{env:{...process.env,FIXTURE_URL:base+'/restart'},stdio:['ignore','pipe','pipe']})
          let out='',err='';child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b)
          child.on('exit',c=>c?reject(Error(err)):resolve(out.trim()))
        })
      } else path=await downloadMediaFile('videos',mode,base+'/'+mode,undefined,{owner:mode,cacheKey:mode})
      assert.equal(hash(await readFile(path)),hash(mode==='changed'?Buffer.from(bytes).fill(124):bytes));await discardDownload(path)
      if(mode!=='invalid') assert.ok(hits.some(h=>h.path==='/'+mode&&h.start>0&&h.ifRange==='"v1"'))
    }
    if (process.argv.includes('--slice')) {
      const p=await downloadMediaFile('videos','slice',base+'/slice')
      assert.equal(await fileHash(p),hash(bytes));await discardDownload(p)
      assert.ok(hits.some(h=>h.path==='/slice'&&h.start>0&&h.start<1024*1024),'slow Range yields before finishing its chunk, then resumes exact offset')
    }
    const ignored=await downloadMediaFile('videos','ignore',base+'/ignore');assert.equal(hash(await readFile(ignored)),hash(bytes));await discardDownload(ignored)

    let peak=0,peakVideos=0,waiting=0,imageBeforeVideos=false
    const sample=setInterval(()=>{const s=mediaScheduler.snapshot();peak=Math.max(peak,s.active);peakVideos=Math.max(peakVideos,s.videos);waiting=Math.max(waiting,s.waiting)},2)
    const expectedHash=createHash('sha256')
    for(let at=0;at<loadSize;at+=65536)expectedHash.update(bytes.subarray(at%256,at%256+Math.min(65536,loadSize-at)))
    const expected=expectedHash.digest('hex')
    const began=Date.now(),rss=process.memoryUsage().rss
    const work=Array.from({length:24},(_,i)=>downloadMediaFile('videos','load-'+i,base+'/load/'+i,undefined,{owner:'user-'+i%6}).then(async path=>{
      assert.equal(await fileHash(path),expected);assert.equal((await stat(path)).size,loadSize);await discardDownload(path);completeTime=Date.now()
    }))
    await pause(15)
    const image=await downloadMediaFile('images','small',base+'/small',undefined,{owner:'image-user'})
    imageBeforeVideos=work.length>0 && mediaScheduler.snapshot().videos>0
    await discardDownload(image);await Promise.all(work);clearInterval(sample)
    assert.ok(peak<=6&&peakVideos<=4);assert.ok(waiting>0);assert.ok(imageBeforeVideos,'video workload leaves slots for images')
    assert.equal(mediaScheduler.snapshot().active,0)
    console.log(JSON.stringify({test:'24 videos / 6 users + image',fileSizeMB:loadSize/1048576,elapsedMs:Date.now()-began,peak,peakVideos,waiting,rssDeltaMB:Math.round((process.memoryUsage().rss-rss)/1048576),imageBeforeVideos}))
    try {await receiveMediaFile('videos','errors',[base+'/forbidden',base+'/pending'],async()=>{},{timeoutMs:100,retryMs:10})}
    catch(e){assert.match(String(e),/原文件.*403/);assert.match(String(e),/备用文件/)}
    assert.equal(mediaScheduler.snapshot().active,0)
    console.log('PASS fairness, cancellation, reserved image capacity, disk resume, fresh-process resume, If-Range change, ignored Range, invalid range rejection, source-specific errors, exact hashes, zero generation: '+dir)
  }
} finally {clearInterval(keepAlive);server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()))}
