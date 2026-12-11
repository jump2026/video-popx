import { bonusPolicy, type BonusPolicy, type TopupSettings } from './finance-policy.ts'
import { pointsPerYuanFor } from '../config.ts'
/**
 * 这个账号这一笔最低能充多少。首充没用过就是首充档金额，用过之后抬到第二档。
 *
 * **它不写进 topupQuote 的校验里**：那个函数后台预览优惠配置也在用，
 * 预览的是「这台部署的价目」，不该被「某个账号还能不能充这么少」挡住。
 * 真正拦钱的是下单那一条（server.ts 的 POST /api/topup），前端只是提前把话说了。
 */
export function topupFloorYuan(starterAvailable: boolean, settings: TopupSettings = bonusPolicy().settings): number {
 if(settings.catalog)return starterAvailable?settings.catalog.experience.yuan:settings.catalog.tiers[0]!.yuan
 const s=settings.starter
 return Math.max(settings.minYuan,starterAvailable?s.yuan:s.floorAfterYuan)
}
export function assertTopupFloor(yuan: number, starterAvailable: boolean, settings: TopupSettings = bonusPolicy().settings) {
 const floor=topupFloorYuan(starterAvailable,settings)
 if(yuan<floor)throw Error(starterAvailable?'单笔最低 '+floor+' 元':'首充档已用过，单笔最低 '+floor+' 元')
}
/**
 * 面额卡印哪几档。**筛的是部署硬下限 minYuan，不是这个账号的 floorYuan** ——
 * 首充用过之后下限抬到 100，拿它去筛会让 ¥50 那张整个消失，而它该留在原位置灰。
 */
export function topupPacks(settings: TopupSettings = bonusPolicy().settings): number[] {
 if(settings.catalog)return [settings.catalog.experience.yuan,...settings.catalog.tiers.map(t=>t.yuan)]
 const list=settings.packYuan.filter(v=>v>=settings.minYuan&&v<=settings.maxYuan)
 return list.length?list:[settings.minYuan]
}
/**
 * starterAvailable 默认 **false**：调用方不表态就按「普通充值」算。
 * 反过来默认 true 的话，后台预览、脚本、以后新加的调用点会白送一份首充价出去 ——
 * 少给了看得见（用户会问），多给了没人会来报。
 */
export function topupQuote(amount: number, policy: BonusPolicy = bonusPolicy(), starterAvailable = false) {
 const cfg=policy.settings,yuan=Math.round(amount*100)/100
 if(!Number.isFinite(amount)||Math.abs(amount*100-Math.round(amount*100))>1e-7)throw Error('金额最多保留两位小数')
 if(!Number.isFinite(yuan)||yuan<cfg.minYuan||yuan>cfg.maxYuan)throw Error('金额需在 '+cfg.minYuan+'–'+cfg.maxYuan+' 元之间')
 if(cfg.catalog){
  const c=cfg.catalog,starter=starterAvailable&&yuan===c.experience.yuan
  const tier=starter?c.experience:c.tiers.filter(t=>yuan>=t.yuan).at(-1)
  if(!tier)throw Error(yuan===c.experience.yuan?'体验包已购买，每账号限购一次':'自定义充值最低 '+c.tiers[0]!.yuan+' 元')
  const cents=Math.round(yuan*100),tierCents=Math.round(tier.yuan*100)
  const points=Number(BigInt(cents)*BigInt(tier.points)/BigInt(tierCents))
  return {policyRevision:policy.revision,amountYuan:yuan,basePoints:points,bonusPoints:0,bonusPercent:0,starter,pointsPerYuan:tier.points/tier.yuan,points,
   campaign:c.campaign,tierYuan:tier.yuan,unitYuan:tier.yuan/tier.points}
 }
 const rules=policy.enabled?policy.rules:[]
 const ladderPercent=Math.max(0,...rules.filter(r=>yuan>=r.minYuan).map(r=>r.bonusPercent))
 const s=cfg.starter
 // 只有真比阶梯划算才算「用掉了首充」—— 后台把阶梯调到 15% 以上时，这一发不该白吃掉用户的名额
 const starter=starterAvailable&&s.yuan>0&&yuan===s.yuan&&s.bonusPercent>ladderPercent
 const bonusPercent=starter?s.bonusPercent:ladderPercent
 // 汇率跟着**这份报价用的那套配置**算，不读 config —— 后台预览改过加价率之后要当场看见新价
 const pointsPerYuan=pointsPerYuanFor(cfg.markupPercent)
 const basePoints=Math.round(yuan*pointsPerYuan*100)/100,bonusPoints=Math.round(basePoints*bonusPercent)/100
 return {policyRevision:policy.revision,amountYuan:yuan,basePoints,bonusPoints,bonusPercent,starter,pointsPerYuan,points:Math.round((basePoints+bonusPoints)*100)/100}
}
