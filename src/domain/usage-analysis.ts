import { usageNames } from './usage-names.ts'
import './agent-billing.ts'
import { db } from '../db/index.ts'
import { config } from '../config.ts'
import { effectivePointsPerYuan } from './finance-policy.ts'

// One event per generation task or billed LLM request. No balance mutations.
const source = `
 SELECT a.id,a.userId sub,a.createdAt,a.kind category,a.model,COALESCE(a.filmId,'') filmId,
 COALESCE(f.title,CASE WHEN a.filmId IS NULL OR a.filmId='' THEN '未关联工程' ELSE '已删除工程' END) project,
 CASE WHEN a.settled=1 AND a.refunded=0 THEN COALESCE(a.points,0) ELSE 0 END points,
 0 yuan,0 inputTokens,0 outputTokens,0 cachedTokens,0 cacheWriteTokens,
 '' assistant,'' sessionId,a.status,CASE WHEN a.refunded=1 THEN '已退点' WHEN a.settled=1 THEN '已结算' ELSE '未扣余额' END purpose
 FROM artifacts a LEFT JOIN films f ON f.id=a.filmId WHERE a.kind IN ('image','video')
 UNION ALL
 SELECT l.id,l.sub,l.createdAt,'ai',l.model,COALESCE(t.filmId,''),
 COALESCE(NULLIF(t.project,''),f.title,CASE WHEN t.filmId IS NULL OR t.filmId='' THEN '未关联工程' ELSE '已删除工程' END),
 CASE WHEN c.state='settled' THEN COALESCE(c.points,0) ELSE 0 END,CASE WHEN l.costKnown=0 THEN NULL ELSE l.yuan END,l.inputTokens,l.outputTokens,l.cachedTokens,l.cacheWriteTokens,
 COALESCE(NULLIF(t.assistant,''),c.assistant,''),COALESCE(NULLIF(t.sessionId,''),c.sessionId,''),'billed',l.kind
 FROM llm_spend l LEFT JOIN agent_charges c ON c.spendId=l.id LEFT JOIN llm_attribution t ON t.spendId=l.id LEFT JOIN films f ON f.id=t.filmId
`
const measures = 'COUNT(*) calls,COALESCE(SUM(r.points),0) points,CASE WHEN COUNT(r.yuan)<COUNT(*) THEN NULL ELSE COALESCE(SUM(r.yuan),0) END yuan,COALESCE(SUM(r.inputTokens),0) inputTokens,COALESCE(SUM(r.outputTokens),0) outputTokens,COALESCE(SUM(r.cachedTokens),0) cachedTokens,COALESCE(SUM(r.cacheWriteTokens),0) cacheWriteTokens'
function dateValue(value:string|null,fallback:number){
 if(!value)return fallback
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('日期格式无效')
 const parsed=Date.parse(value+'T00:00:00+08:00')
 if(!Number.isFinite(parsed)||new Date(parsed+28800000).toISOString().slice(0,10)!==value)throw Error('日期无效')
 return parsed
}
/** ownSub is supplied by authorization, never taken from query parameters. */
export function usageAnalysis(query:URLSearchParams,ownSub:string|null,admin=false,allowedSubs:string[]|null=null){
 const now=Date.now(),from=dateValue(query.get('from'),0),to=dateValue(query.get('to'),now)+(query.get('to')?86400000:1)
 if(from>=to)throw Error('开始日期不能晚于结束日期')
 const page=Number(query.get('page')||1),size=Number(query.get('pageSize')||50)
 if(!Number.isSafeInteger(page)||page<1||![20,50,100].includes(size))throw Error('分页参数无效')
 const period=query.get('period')||'day'
 if(!['day','week','month'].includes(period))throw Error('统计粒度无效')
 const params:Record<string,string|number>={from,to},scope=['r.createdAt>=:from','r.createdAt<:to']
 if(allowedSubs!==null){scope.push('r.sub IN (SELECT value FROM json_each(:allowedSubs))');params.allowedSubs=JSON.stringify(allowedSubs)}
 const sub=ownSub??(query.get('sub')||null),group=ownSub===null?query.get('groupId'):null
 if(sub!==null){scope.push('r.sub=:sub');params.sub=sub}
 if(group){scope.push('EXISTS(SELECT 1 FROM group_members gm WHERE gm.sub=r.sub AND gm.groupId=:groupId)');params.groupId=group}
 const filters=[...scope]
 for(const key of ['model','filmId','category','assistant']){
   const value=query.get(key);if(!value)continue
   if(value.length>200)throw Error('筛选条件过长')
   if(key==='category'&&!['image','video','ai'].includes(value))throw Error('类型无效')
   filters.push('r.'+key+'=:'+key);params[key]=value==='__unknown__'?'':value
 }
 const cte='WITH events AS ('+source+') ',base=' FROM events r WHERE '+filters.join(' AND ')
 const scopeParams=Object.fromEntries(Object.entries(params).filter(([k])=>['from','to','sub','groupId','allowedSubs'].includes(k)))
 const choicesBase=' FROM events r WHERE '+scope.join(' AND ')
 db.exec('SAVEPOINT usage_analysis')
 try{
   const all=(sql:string,p=params)=>db.prepare(cte+sql).all(p)
   const get=(sql:string)=>db.prepare(cte+sql).get(params)!
   const summary=get('SELECT '+measures+base)
   const total=Number(summary.calls),pages=Math.max(1,Math.ceil(total/size)),current=Math.min(page,pages)
   const rows=all("SELECT r.*,COALESCE(NULLIF(u.nickname,''),NULLIF(u.name,''),u.username,r.sub,'未知用户') name FROM events r LEFT JOIN users u ON u.sub=r.sub WHERE "+filters.join(' AND ')+' ORDER BY r.createdAt DESC,r.id DESC,r.category DESC LIMIT :limit OFFSET :offset',{...params,limit:size,offset:(current-1)*size})
   const day="date(r.createdAt/1000,'unixepoch','+8 hours')"
   const bucket=period==='month'?"strftime('%Y-%m-01',r.createdAt/1000,'unixepoch','+8 hours')":period==='week'?"date("+day+",'-'||((CAST(strftime('%w',"+day+") AS INTEGER)+6)%7)||' days')":day
   const timeline=all('SELECT '+bucket+' bucket,r.category,r.model,'+measures+base+' GROUP BY bucket,r.category,r.model ORDER BY bucket,r.category,r.model')
   const models=all('SELECT r.model id,r.model label,r.category,'+measures+base+' GROUP BY r.model,r.category ORDER BY points DESC,yuan DESC,calls DESC,r.model')
   const projects=all('SELECT r.filmId id,MAX(r.project) label,r.category,r.model,'+measures+base+' GROUP BY r.filmId,r.category,r.model ORDER BY points DESC,yuan DESC,r.filmId')
   const people=ownSub===null?all("SELECT r.sub id,COALESCE(NULLIF(u.nickname,''),NULLIF(u.name,''),u.username,r.sub,'未知用户') label,r.category,r.model,"+measures+' FROM events r LEFT JOIN users u ON u.sub=r.sub WHERE '+filters.join(' AND ')+' GROUP BY r.sub,r.category,r.model ORDER BY points DESC,yuan DESC,r.sub'):[]
   const groups=ownSub===null?all('SELECT g.id,g.name label,r.category,r.model,'+measures+' FROM events r JOIN group_members gm ON gm.sub=r.sub JOIN groups g ON g.id=gm.groupId WHERE '+filters.join(' AND ')+(group?' AND g.id=:groupId':'')+' GROUP BY g.id,r.category,r.model ORDER BY points DESC,yuan DESC,g.id'):[]
   const choices={
     models:all('SELECT DISTINCT r.model id,r.model label,r.category'+choicesBase+' ORDER BY label',scopeParams),
     projects:all('SELECT r.filmId id,MAX(r.project) label'+choicesBase+' GROUP BY r.filmId ORDER BY label',scopeParams),
     assistants:all("SELECT DISTINCT r.assistant id,r.assistant label"+choicesBase+" AND r.assistant<>'' ORDER BY label",scopeParams),
     users:ownSub===null?all("SELECT DISTINCT r.sub id,COALESCE(NULLIF(u.nickname,''),NULLIF(u.name,''),u.username,r.sub,'未知用户') label FROM events r LEFT JOIN users u ON u.sub=r.sub WHERE "+scope.join(' AND ')+' ORDER BY label',scopeParams):[],
     groups:ownSub===null?(allowedSubs===null?db.prepare('SELECT id,name label FROM groups ORDER BY sort,name').all():db.prepare('SELECT g.id,g.name label FROM groups g WHERE EXISTS(SELECT 1 FROM group_members gm WHERE gm.groupId=g.id AND gm.sub IN (SELECT value FROM json_each(?))) ORDER BY g.sort,g.name').all(JSON.stringify(allowedSubs))):[],
   }
   // Customer consumption uses the same current base exchange rate as finance.
   // Keep it separate from yuan, which is the platform's upstream assistant cost.
   const pointsPerYuan=effectivePointsPerYuan()
   const amounts=[summary,...rows,...timeline,...models,...projects,...people,...groups]
   for(const row of amounts)row.consumptionYuan=Number.isFinite(pointsPerYuan)&&pointsPerYuan>0?Number(row.points)/pointsPerYuan:null
   const names=usageNames()
   const assistantNames=new Map<string,Set<string>>()
   for(const row of all("SELECT DISTINCT r.model,r.assistant"+choicesBase+" AND r.category='ai' AND r.assistant<>''",scopeParams)){const id=String(row.model);if(!assistantNames.has(id))assistantNames.set(id,new Set());assistantNames.get(id)!.add(names.assistant(row.assistant))}
   const modelName=(category:unknown,id:unknown)=>{const label=names.model(category,id);return category==='ai'&&label==='未命名助手'?[...(assistantNames.get(String(id))||[])].join(' / ')||label:label}
   for(const row of [...rows,...timeline,...models,...projects,...people,...groups])row.modelLabel=modelName(row.category,row.model??row.id)
   for(const row of models)row.label=modelName(row.category,row.id)
   for(const row of choices.models)row.label=modelName(row.category,row.id)
   choices.models=choices.models.filter((row,index,all)=>{const first=all.findIndex(r=>r.id===row.id);if(first!==index)return false;row.label=[...new Set(all.filter(r=>r.id===row.id).map(r=>r.label))].join(' / ');return true})
   for(const row of rows)row.assistantLabel=names.assistant(row.assistant)
   for(const row of choices.assistants)row.label=names.assistant(row.id)
   // Personal use exposes customer consumption and tokens, never private upstream cost.
   if(!admin)for(const row of amounts)delete row.yuan
   return {summary,rows,timeline,models,projects,users:people,groups,choices,total,page:current,pages,pageSize:size,period,admin,generatedAt:now}
 }finally{db.exec('RELEASE usage_analysis')}
}
