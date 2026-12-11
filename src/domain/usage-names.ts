import { agentList, modelPrefs } from '../db/index.ts'
import { resolveGroup } from './canvas-tools.ts'
import { discover } from '../gateway/client.ts'

let catalogNames=new Map<string,string>(),lastAttempt=0,pending:Promise<void>|null=null
/** Share the catalog labels used by the admin model picker, with bounded report latency. */
export async function prepareUsageNames(){
 if(!pending&&Date.now()-lastAttempt>60_000){
  lastAttempt=Date.now()
  pending=discover().then(d=>{catalogNames=new Map([
   ...d.imageModels.map(m=>['image:'+m.id,m.label||m.id] as const),
   ...d.videoModels.map(m=>['video:'+m.id,m.label||m.id] as const),
  ])}).catch(()=>{}).finally(()=>{pending=null})
 }
 if(!pending)return
 let timer:ReturnType<typeof setTimeout>|undefined
 try{await Promise.race([pending,new Promise<void>(resolve=>{timer=setTimeout(resolve,1500)})])}
 finally{clearTimeout(timer)}
}

/** Resolve current admin names once per report; never change stored identities or totals. */
export function usageNames() {
 const prefs=modelPrefs.map(),agents=agentList()
 const tools=new Map(['image','video'].flatMap(group=>resolveGroup(group as 'image'|'video').map(r=>[r.id,r.label] as const)))
 const model=(category:unknown,id:unknown):string=>{
  const key=String(id||'')
  const nickname=prefs.get(String(category)+':'+key)?.nickname
  if(nickname)return nickname
  if(category==='ai'){const named=agents.find(a=>a.id===key||a.name===key);if(named)return named.name;return [...new Set(agents.filter(a=>a.model===key).map(a=>a.name))].join(' / ')||'未命名助手'}
  if(key==='video-enhance')return tools.get('video-hd')||'视频高清'
  if(key==='depth-anything')return tools.get('image-depth')||'深度图'
  if(key==='ffmpeg')return '剪辑处理'
  return catalogNames.get(String(category)+':'+key)||key||'未记录模型'
 }
 const assistant=(id:unknown)=>{const key=String(id||'');return agents.find(a=>a.id===key||a.name===key)?.name||key}
 return {model,assistant}
}
