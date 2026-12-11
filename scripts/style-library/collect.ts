/** Read-only public discovery. Output is a review queue, never a published style.
 * node scripts/style-library/collect.ts /tmp/style-candidates
 * Sources are explicit public galleries; ranking only covers returned candidates.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const run=promisify(execFile),dir=resolve(process.argv[2]||'/tmp/popx-style-candidates')
await mkdir(dir,{recursive:true})
const get=async(url:string)=>{const {stdout}=await run('curl',['--fail','--silent','--show-error','--location','--proto','=https','--max-time','30',url],{maxBuffer:16*1024*1024});return stdout}
export function publicGalleryItems(html:string): any[] {
 const chunks:string[]=[]
 for(const match of html.matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/g)){
  try{const v=JSON.parse(match[1]);if(typeof v[1]==='string')chunks.push(v[1])}catch{}
 }
 const stream=chunks.join(''),bytes=Buffer.from(stream),items=new Map()
 // Decode JSON roots by matching bracket depth; strings can contain quoted braces.
 for(const match of stream.matchAll(/[0-9a-f]+:(?=[\[{])/g)){
  const start=match.index!+match[0].length;let depth=0,inString=false,escape=false,end=start
  for(;end<stream.length;end++){
   const ch=stream[end]
   if(inString){if(escape)escape=false;else if(ch==='\\')escape=true;else if(ch==='"')inString=false;continue}
   if(ch==='"')inString=true
   else if(ch==='['||ch==='{')depth++
   else if(ch===']'||ch==='}'){if(--depth===0){end++;break}}
  }
  try{
   const walk=(v:any)=>{
    if(!v||typeof v!=='object')return
    if(v.id&&v.sourceLink&&Array.isArray(v.media)){
     for(const key of ['content','translatedContent'])if(/^\$[0-9a-f]+$/.test(v[key]||'')){
      const marker=Buffer.from(v[key].slice(1)+':T'),at=bytes.indexOf(marker),comma=bytes.indexOf(44,at)
      if(at>=0&&comma>at){const length=parseInt(bytes.subarray(at+marker.length,comma).toString(),16);if(Number.isFinite(length))v[key]=bytes.subarray(comma+1,comma+1+length).toString()}
     }
     items.set(v.id,v)
    }else for(const child of Object.values(v))walk(child)
   };walk(JSON.parse(stream.slice(start,end)))
  }catch{}
 }
 return [...items.values()]
}
const groups=[['nano-banana-pro','Nano Banana Pro'],['gpt-image-2-5','GPT Image 2.5'],['gpt-image-2','GPT Image 2']]
const categories=[['character','人物'],['landscape-nature','场景'],['comic-storyboard','分镜']]
const found=new Map(),evidence=[]
for(const [slug,model] of groups)for(const [tag,category] of categories){
 const url='https://youmind.com/'+slug+'-prompts/explore?categories='+tag+'&sortBy=likes&sortOrder=desc'
 try{
  const body=await get(url),items=publicGalleryItems(body)
  await writeFile(resolve(dir,slug+'-'+tag+'.html'),body)
  for(const item of items)if(!found.has(item.id))found.set(item.id,{...item,discoveryModel:model,discoveryCategory:category,discoveryUrl:url})
  evidence.push({url,returned:items.length});console.log(model,category,items.length)
 }catch(error){evidence.push({url,error:(error as Error).message})}
}
for(const item of found.values()){
 const match=String(item.sourceLink).match(/https:\/\/x\.com\/[^/]+\/status\/(\d+)/)
 if(!match)continue
 try{
  const data=JSON.parse(await get('https://cdn.syndication.twimg.com/tweet-result?id='+match[1]+'&lang=en&token=1'))
  item.verifiedLikes=Number.isSafeInteger(data.favorite_count)?data.favorite_count:null
  item.originalText=data.text||'';item.collectedAt=Date.now();item.metricSource='twitter-syndication'
  await writeFile(resolve(dir,'source-'+match[1]+'.json'),JSON.stringify(data))
 }catch{item.verifiedLikes=null}
 // Third party gallery placement and reverse-engineered prompts are NOT original model/prompt evidence.
 item.needsReview=true;item.promptKind=String(item.sourceLink).includes('#reversed-')?'inferred':'unverified'
}
await writeFile(resolve(dir,'candidates.json'),JSON.stringify({evidence,items:[...found.values()].sort((a,b)=>(b.verifiedLikes??-1)-(a.verifiedLikes??-1))},null,2))
console.log('Review queue:',found.size,'entries; no publication performed')
