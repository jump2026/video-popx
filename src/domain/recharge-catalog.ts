import { db, orders } from '../db/index.ts'
import { bonusPolicy, saveBonusPolicy, type BonusPolicy } from './finance-policy.ts'

export const RECHARGE_CAMPAIGN = 'experience-2026-09'
/** One-time, audited activation; later administrator edits remain authoritative. */
export function ensureRechargeCatalog() {
 const requestId='recharge-catalog-2026-09-v1'
 if(db.prepare('SELECT 1 FROM finance_audit WHERE id=?').get(requestId))return
 const p=bonusPolicy()
 saveBonusPolicy({revision:p.revision,requestId,enabled:false,rules:[],settings:{...p.settings,
  minYuan:9.9,maxYuan:Math.max(p.settings.maxYuan,999),packYuan:[9.9,19.9,99,299,999],
  starter:{yuan:9.9,bonusPercent:0,floorAfterYuan:19.9},
  catalog:{campaign:RECHARGE_CAMPAIGN,experience:{yuan:9.9,points:90},tiers:[
   {yuan:19.9,points:120,name:'轻量创作'},
   {yuan:99,points:660,name:'日常创作',recommended:true},
   {yuan:299,points:2100,name:'高频创作'},
   {yuan:999,points:7400,name:'工作室'},
  ]},
 }},'system:recharge-catalog')
}

export function rechargeStarterUsed(sub:string,policy:BonusPolicy=bonusPolicy()):boolean {
 const campaign=policy.settings.catalog?.campaign
 if(!campaign)return orders.starterUsed(sub)
 return !!db.prepare(`SELECT 1 FROM orders o JOIN order_pricing p ON p.orderId=o.orderId
  WHERE o.sub=? AND o.credited=1 AND json_extract(p.quote,'$.starter')=1
  AND json_extract(p.quote,'$.campaign')=? LIMIT 1`).get(sub,campaign)
}

/** Called inside admission's synchronous SQLite transaction, before any upstream await. */
export function assertExperienceAvailable(sub:string,policy:BonusPolicy) {
 if(rechargeStarterUsed(sub,policy))throw Error('体验包已购买，每账号限购一次')
 const campaign=policy.settings.catalog?.campaign
 const pending=db.prepare(`SELECT 1 FROM topup_requests r JOIN topup_quotes q ON q.sub=r.sub AND q.requestId=r.id
  LEFT JOIN orders o ON o.orderId=r.orderId
  WHERE r.sub=? AND json_extract(q.quote,'$.starter')=1
  AND (? IS NULL OR json_extract(q.quote,'$.campaign')=?)
  AND (o.orderId IS NULL OR (o.credited=0 AND o.status!='failed')) LIMIT 1`).get(sub,campaign??null,campaign??null)
 if(pending)throw Error('体验包有待完成订单，请在充值记录中继续支付；创建结果待核对时请勿重复下单')
}
