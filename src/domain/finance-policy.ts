import { db } from '../db/index.ts'
import { config, pointsPerYuanFor } from '../config.ts'
export interface BonusTier {minYuan:number;bonusPercent:number}
/**
 * **点数购买的全部价格旋钮**（2026-09-16 用户拍板：「进配置，除了 agent 费率不显示。点数购买都进配置」）。
 *
 * 在这之前这些数只在 `.env` 里，改一个要重启 —— 而重启是对所有人发布，
 * 代价是把别人正在跑的会话一起掐掉。跟助手底座（`agent_personas`）走的是同一条路：
 * env 里那份降级成**新部署的种子**，库里存过一次之后就以库为准。
 *
 * **Agent 加价率不在这里**，也不在后台任何一屏上（用户 2026-09-16：「agent 的加价也不在后台显示」）。
 * 它在 `model_billing.markup` 那一列，只能用 `scripts/agent-markup.ts` 改。
 */
export interface TopupSettings {
 /** 精确套餐模式；不改变生成/Agent 侧原有汇率。 */
 catalog?: { campaign:string; experience:{yuan:number;points:number}; tiers:{yuan:number;points:number;name:string;recommended?:boolean}[] }
 /** 点数加价率（%）。汇率由它和进货价算出来，见 config.ts 的 pointsPerYuanFor */
 markupPercent:number
 minYuan:number
 maxYuan:number
 /** 面额卡印哪几档。超出上下限的在 topup-pricing.ts 里筛掉 */
 packYuan:number[]
 starter:{yuan:number;bonusPercent:number;floorAfterYuan:number}
}
export interface BonusPolicy {revision:number;enabled:boolean;rules:BonusTier[];settings:TopupSettings;updatedAt:number;updatedBy:string}
export function defaultSettings():TopupSettings{
 const p=config.pay
 return {markupPercent:p.markupPercent,minYuan:p.minYuan,maxYuan:p.maxYuan,packYuan:[...p.packYuan],starter:{...p.starter}}
}
/** 两位小数是收钱的口径：再细的分位这条支付通道收不了，存进去只会让预览和实收对不上 */
const cents=(n:number)=>Math.abs(Math.round(n*100)-n*100)<1e-7
/**
 * 合并一份**可能残缺**的配置。库里那行是历史快照：今天加一格字段，
 * 昨天存的行里没有 —— 缺的退回种子值，而不是变成 undefined 再一路算成 NaN。
 */
function mergeSettings(value:any):TopupSettings{
 const d=defaultSettings(),v=value&&typeof value==='object'?value:{},s=v.starter&&typeof v.starter==='object'?v.starter:{}
 const num=(x:unknown,fallback:number)=>Number.isFinite(Number(x))?Number(x):fallback
 return {
  ...(v.catalog?{catalog:structuredClone(v.catalog)}:{}),
  markupPercent:num(v.markupPercent,d.markupPercent),
  minYuan:num(v.minYuan,d.minYuan),
  maxYuan:num(v.maxYuan,d.maxYuan),
  packYuan:Array.isArray(v.packYuan)?v.packYuan.map(Number).filter((n:number)=>Number.isFinite(n)&&n>0):d.packYuan,
  starter:{yuan:num(s.yuan,d.starter.yuan),bonusPercent:num(s.bonusPercent,d.starter.bonusPercent),floorAfterYuan:num(s.floorAfterYuan,d.starter.floorAfterYuan)},
 }
}
export function validateSettings(value:unknown):TopupSettings{
 const s=mergeSettings(value)
 if(!(s.markupPercent>=0&&s.markupPercent<=1000)||!cents(s.markupPercent))throw Error('点数加价率需在 0–1000% 之间，最多两位小数')
 if(!(s.minYuan>=0.01)||!(s.maxYuan>=s.minYuan)||!(s.maxYuan<=1000000)||!cents(s.minYuan)||!cents(s.maxYuan))throw Error('单笔充值下限需不小于 0.01 元，上限不低于下限且不超过 1000000 元')
 if(s.packYuan.length>12)throw Error('最多配置12个面额')
 if(s.packYuan.some(n=>!cents(n)))throw Error('面额最多保留两位小数')
 s.packYuan=[...new Set(s.packYuan)].sort((a,b)=>a-b)
 const t=s.starter
 if(s.catalog){
  const c=s.catalog
  if(typeof c.campaign!=='string'||!/^[-\w]{1,80}$/.test(c.campaign)||!Array.isArray(c.tiers)||!c.tiers.length||c.tiers.length>10)throw Error('套餐配置无效')
  const all=[c.experience,...c.tiers]
  if(all.some(p=>!p||!Number.isFinite(p.yuan)||!cents(p.yuan)||p.yuan<s.minYuan||p.yuan>s.maxYuan||!Number.isSafeInteger(p.points)||p.points<1||p.points>100000000))throw Error('套餐金额需在充值范围内，到账点数需为正整数')
  if(c.experience.yuan>=c.tiers[0]!.yuan||c.tiers.some((p,i)=>typeof p.name!=='string'||!p.name.trim()||p.name.length>30||(i>0&&(p.yuan<=c.tiers[i-1]!.yuan||p.points/p.yuan<c.tiers[i-1]!.points/c.tiers[i-1]!.yuan))))throw Error('套餐须按金额递增，购买越多单价不能升高')
 }
 if(!(t.yuan>=0)||!(t.bonusPercent>=0&&t.bonusPercent<=100)||!(t.floorAfterYuan>=0)||!cents(t.yuan)||!cents(t.bonusPercent)||!cents(t.floorAfterYuan))throw Error('首充档金额与用后下限不能为负，赠送比例需为 0–100%，最多两位小数')
 if(t.yuan>0&&(t.yuan<s.minYuan||t.yuan>s.maxYuan))throw Error('首充档金额需在单笔充值上下限之内')
 if(t.floorAfterYuan>s.maxYuan)throw Error('首充用过之后的下限不能高于单笔充值上限')
 return s
}
export function validateRules(value:unknown,settings:TopupSettings=bonusPolicy().settings):BonusTier[]{
 if(!Array.isArray(value)||value.length>10)throw Error('最多配置10档优惠')
 const rules=value.map((r:any)=>{
  if(!r||!Number.isFinite(r.minYuan)||r.minYuan<settings.minYuan||r.minYuan>settings.maxYuan||!Number.isFinite(r.bonusPercent)||r.bonusPercent<0||r.bonusPercent>100)throw Error('优惠门槛需在充值范围内，赠送比例需为0–100%')
  if(!cents(r.minYuan)||!cents(r.bonusPercent))throw Error('金额和比例最多保留两位小数')
  return {minYuan:r.minYuan,bonusPercent:r.bonusPercent}
 }).sort((a,b)=>a.minYuan-b.minYuan)
 if(rules.some((r,i)=>i>0&&(r.minYuan===rules[i-1]!.minYuan||r.bonusPercent<rules[i-1]!.bonusPercent)))throw Error('门槛不能重复，充值越多赠送比例不能降低')
 return rules
}
export function bonusPolicy():BonusPolicy{
 const row=db.prepare('SELECT * FROM finance_policy WHERE id=1').get()
 if(row){
  /*
   * `rules` 是个存 JSON 的 TEXT 列，所以「把整套购买配置塞进同一份 JSON」
   * 不用动表结构、不用演练迁移（CLAUDE.md：动 db/index.ts 就得先演练，例行闸会在生产库上跑迁移）。
   * 2026-09-16 之前存的是**光秃秃一个阶梯数组**，那种行按种子配置读 —— 它存的时候
   * 后台还没有这些格子，把当时的 env 值当成「他配过」是替用户瞎拍板。
   */
  const stored=JSON.parse(String(row.rules))
  const legacy=Array.isArray(stored)
  return {revision:Number(row.revision),enabled:!!row.enabled,rules:legacy?stored:(Array.isArray(stored?.tiers)?stored.tiers:[]),
   settings:legacy?defaultSettings():mergeSettings(stored?.settings),updatedAt:Number(row.updatedAt),updatedBy:String(row.updatedBy)}
 }
 const settings=defaultSettings(),rules=validateRules(JSON.parse(process.env.TOPUP_BONUS_TIERS||'[]'),settings)
 return {revision:0,enabled:rules.length>0,rules,settings,updatedAt:0,updatedBy:'部署配置'}
}
/**
 * **当前真正生效的汇率。** 业务代码一律问这个，别读 `config.pay.pointsPerYuan` ——
 * 那一格只是 env 那一份，后台改过加价率之后它就是个旧数。
 *
 * 买和花用的是同一个汇率，这不是顺手：充值按 8.5 点/元卖、生成按别的汇率扣，
 * 等于两边对同一块钱记了两个价，报表里的「消耗折合人民币」当场失真。
 */
export function effectivePointsPerYuan():number{
 return pointsPerYuanFor(bonusPolicy().settings.markupPercent)
}
export function saveBonusPolicy(input:{revision:number;enabled:boolean;rules:unknown;settings?:unknown;requestId:string},actor:string){
 if(!Number.isSafeInteger(input.revision)||typeof input.enabled!=='boolean'||!/^[-\w]{8,100}$/.test(input.requestId||''))throw Error('优惠配置参数无效')
 // 先定购买配置再校阶梯：阶梯门槛要落在**这一次提交的**上下限里，不是上一版的
 const settings=validateSettings(input.settings===undefined?bonusPolicy().settings:input.settings)
 const rules=validateRules(input.rules,settings),body=JSON.stringify({revision:input.revision,enabled:input.enabled,rules,settings})
 db.exec('BEGIN IMMEDIATE')
 try{
  const prior=db.prepare("SELECT payload FROM finance_audit WHERE id=? AND kind='promotion'").get(input.requestId)
  if(prior){const data=JSON.parse(String(prior.payload));if(data.body!==body)throw Error('保存请求身份冲突');db.exec('COMMIT');return data.after as BonusPolicy}
  const before=bonusPolicy();if(before.revision!==input.revision)throw Error('配置版本已更新，请重新加载后保存')
  const after:BonusPolicy={revision:before.revision+1,enabled:input.enabled,rules,settings,updatedAt:Date.now(),updatedBy:actor}
  db.prepare('INSERT INTO finance_policy VALUES(1,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,enabled=excluded.enabled,rules=excluded.rules,updatedAt=excluded.updatedAt,updatedBy=excluded.updatedBy').run(after.revision,after.enabled?1:0,JSON.stringify({tiers:rules,settings}),after.updatedAt,actor)
  db.prepare('INSERT INTO finance_audit VALUES(?,?,?,?,?,?)').run(input.requestId,'promotion',actor,'policy',JSON.stringify({body,before,after}),after.updatedAt)
  db.exec('COMMIT');return after
 }catch(e){db.exec('ROLLBACK');throw e}
}
