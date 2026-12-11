/** Import an explicitly curated manifest through the same superadmin HTTP API as the UI.
 * Usage: STYLE_BASE_URL=... STYLE_SESSION=... node scripts/style-library/import.ts manifest.json [--publish]
 * No tokens in args/output. Read/download/write concurrency is deliberately bounded.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
const file=process.argv[2]
if(!file)throw Error('Usage: import.ts manifest.json [--publish]')
const base=(process.env.STYLE_BASE_URL||'http://127.0.0.1:3000').replace(/\/$/,'')
const session=process.env.STYLE_SESSION
if(!session)throw Error('STYLE_SESSION is required')
const manifest=JSON.parse(await readFile(file,'utf8'))
const publish=process.argv.includes('--publish')
const api=async(path:string,body?:unknown)=>{
 const response=await fetch(base+'/api'+path,{method:body?'POST':'GET',headers:{cookie:'pop_sid='+session,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(60000)})
 const value=await response.json() as any
 if(!response.ok)throw Error(value.error||String(response.status))
 return value
}
const existing=await api('/admin/styles'),known=new Set(existing.items.map((x:any)=>x.content?.source?.url).filter(Boolean))
const result=[]
for(const entry of manifest.items){
 if(!entry.reviewed)throw Error('Manifest contains unreviewed entry: '+entry.name)
 if(known.has(entry.content.source.url)){result.push({name:entry.name,status:'existing'});continue}
 try{
  const images=[]
  for(const image of entry.content.images){
   const full=resolve(resolve(file,'..'),image.file),bytes=await readFile(full)
   if(image.sha256&&createHash('sha256').update(bytes).digest('hex')!==image.sha256)throw Error('Image content changed since review')
   const response=await fetch(base+'/api/uploads',{method:'POST',headers:{cookie:'pop_sid='+session,'content-type':'application/octet-stream'},body:bytes,signal:AbortSignal.timeout(60000)})
   const upload=await response.json() as any
   if(!response.ok)throw Error(upload.error||'Upload failed')
   images.push({id:image.id,path:upload.path,prompt:image.prompt||'',promptKind:image.promptKind||'none'})
  }
  const {reviewed, ...record}=entry
  const saved=await api('/admin/styles',{...record,enabled:publish,coverPath:images[0].path,content:{...entry.content,images}})
  known.add(entry.content.source.url)
  // Warm only the two small gallery levels; full size remains on demand.
  for(const width of [256,512]){
   const response=await fetch(base+'/media/'+saved.coverPath+'?w='+width,{headers:{cookie:'pop_sid='+session},signal:AbortSignal.timeout(60000)})
   if(!response.ok)throw Error('Thumbnail warmup failed: '+response.status)
   await response.arrayBuffer()
  }
  result.push({id:saved.id,name:saved.name,status:publish?'published':'draft',images:images.length})
  console.log(JSON.stringify(result.at(-1)))
 }catch(error){result.push({name:entry.name,status:'failed',error:(error as Error).message});console.error(JSON.stringify(result.at(-1)))}
}
await writeFile(file+'.import-result.json',JSON.stringify(result,null,2))
if(result.some(x=>x.status==='failed'))process.exitCode=1
