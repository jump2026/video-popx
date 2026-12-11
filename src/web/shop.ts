import { SHOP_CATALOG_CSS } from './shop-catalog.ts'
import { BILLING_JS } from './billing.ts'
/** Historical billing at the existing /shop URL. No new payment or point sales. */

const SHOP_LEGACY_CSS = String.raw`
/* 标题区。顶上是「积分超市」一行大字 + 一句副文案 */
.shop-h{padding:24px 0 0}
.shop-h h1{margin:0;font-size:24px;line-height:32px;font-weight:600;letter-spacing:.5px}
.shop-h p{margin:8px 0 0;font-size:13px;line-height:22px;color:var(--dim)}

/* 余额条。radius 12、底 #1c1c1c、1px 边 —— 跟 Hero 外框同一套壳，只是矮一档 */
.shop-bal{margin-top:20px;height:56px;border-radius:12px;background:var(--c1c1c1c);
  border:1px solid var(--line);display:flex;align-items:center;padding:0 20px;gap:20px;font-size:13px}
.shop-bal b{font-size:20px;line-height:28px;font-weight:600;color:var(--text)}
.shop-bal .s{color:var(--dim)}
.shop-bal .sp{flex:1}

/* 面额卡。五张一行、gap 16 —— 1280 内容宽下每张 243.2，跟项目卡同宽。
   只有「档名 / 大价格」两层和按钮，不列权益清单：
   没有会员分级，各档之间唯一的差别就是面额，硬编一份权益清单出来是写假话。 */
.packs{margin-top:16px;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:16px}
@media (max-width:1200px){.packs{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:760px){.packs{grid-template-columns:repeat(2,minmax(0,1fr))}}
.pack{border-radius:16px;background:var(--c1c1c1c);border:1px solid var(--line);
  padding:20px 18px 18px;display:flex;flex-direction:column;gap:2px;
  transition:border-color .15s,background .15s}
.pack:hover{border-color:rgba(179,75,232,.45);background:var(--c202020)}
.pack .amt{font-size:13px;line-height:20px;color:var(--dim)}
.pack .pt{display:flex;align-items:baseline;gap:4px;margin:2px 0 0}
.pack .pt b{font-size:28px;line-height:36px;font-weight:600;letter-spacing:.5px}
.pack .pt span{font-size:13px;color:var(--dim)}
.pack .yuan{font-size:13px;line-height:20px;color:var(--dim);margin-top:2px}
/* 「立即充值」：撑满卡宽、radius 10、主色底、**黑字** */
.pack button{margin-top:16px;height:38px;border-radius:10px;background:transparent;color:var(--text);border:1px solid var(--line);
  font-size:14px;font-weight:500;letter-spacing:.5px;width:100%}
.pack button:hover{background:var(--cffffff0d)}
.pack button:disabled{opacity:.45;cursor:default}

/* 自定义金额。跟面额卡同一条 grid 的下面，独占一行 */
.custom{margin-top:16px;border-radius:16px;background:var(--c1c1c1c);border:1px solid var(--line);
  padding:18px 20px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:13px}
.custom .lb{color:var(--dim)}
.custom input{height:36px;width:120px;border-radius:8px;border:1px solid var(--line);
  background:var(--c141414);color:var(--text);padding:0 12px;font:14px/1 inherit}
.custom input:focus{outline:none;border-color:rgba(179,75,232,.5)}
.custom b{font-size:16px;font-weight:600}
.custom .go{height:36px;border-radius:8px;background:var(--accent);color:#000;
  padding:0 18px;font-size:13px;font-weight:600}
.custom .go:hover{background:var(--accent-h)}
.custom .go:disabled{opacity:.45;cursor:default}
.custom .sp{flex:1}

/* 下单之后那一块。没下单的时候整块不占位 —— 空着一个「等待支付」的框比没有更让人慌 */
#order{margin-top:16px;border-radius:16px;background:var(--c1c1c1c);border:1px solid var(--line);
  padding:18px 20px;font-size:13px;line-height:24px;color:var(--dim);display:none}
#order.on{display:block}
#order .big{font-size:15px;color:var(--text);font-weight:600}
#order a.link{display:inline-flex;align-items:center;height:38px;border-radius:10px;
  background:var(--accent);color:#000;padding:0 18px;font-size:14px;font-weight:600;margin:10px 0 4px}
#order a.link:hover{background:var(--accent-h)}
#order .ok{color:var(--c25b965);font-weight:600}
#order .bad{color:var(--bad)}

/* 通道没开 / 所有者：一块说明，不摆一个按不动的表单 */
.notice{margin-top:20px;border-radius:16px;background:var(--c1c1c1c);border:1px solid var(--line);
  padding:20px;font-size:13px;line-height:24px;color:var(--dim)}
.notice b{color:var(--text)}
.notice .warn{color:var(--bad)}

#shopBody .shop-bal{height:auto;min-height:80px;padding:20px 24px;margin-top:24px}
#shopBody .shop-bal b{font-size:32px;line-height:40px;font-variant-numeric:tabular-nums}
#shopBody .pack{cursor:pointer;position:relative;padding:24px 20px;background:var(--c171717,var(--bg));border-radius:12px}
#shopBody .pack[aria-selected=true]{border-color:var(--accent)}
#shopBody .pack[aria-selected=true] button{background:var(--cffffff0d)}
#shopBody .pack .pt b{font-size:32px;line-height:40px;font-variant-numeric:tabular-nums;letter-spacing:0}
#shopBody .pack .yuan{margin-top:12px;color:var(--text);font-size:16px}
#shopBody .pack button{height:32px;border-radius:8px;font-size:13px}
#shopBody .custom{border-radius:12px;padding:24px;gap:16px}
#shopBody .custom input{height:32px;font-family:inherit;font-size:14px}
#shopBody .custom .go{height:40px;border-radius:8px;min-width:160px}
#shopBody .shop-quote{display:flex;flex-direction:column;gap:4px;min-width:160px}
/* 「850+51」那一行。绿色是用户点名要的（2026-09-16）：卡上大数是到账总数，
   这一行把它拆成基础+赠送，绿色让人一眼扫到多出来的那截。没有赠送时退回灰字，
   不能让一句「按基础比例到账」也穿着促销色。 */
#shopBody .shop-pack-bonus{min-height:20px;font-size:12px;color:var(--c25b965);line-height:20px;font-variant-numeric:tabular-nums}
#shopBody .shop-pack-bonus.shop-pack-flat{color:var(--dim)}
/* 首充档的角标与「用过了」的压暗态。压暗不是隐藏：卡还在原位，只是按不动 */
#shopBody .shop-pack-tag{margin-left:6px;padding:0 6px;border-radius:6px;font-style:normal;
  background:rgba(37,185,101,.14);color:var(--c25b965);font-size:11px;line-height:18px;display:inline-block}
#shopBody .shop-pack-used{opacity:.45;cursor:default}
#shopBody .shop-pack-used:hover{border-color:var(--line);background:var(--c171717,var(--bg))}
#shopBody .shop-pack-used .shop-pack-tag{background:var(--cffffff0d);color:var(--dim)}
#shopBody .shop-pack-used .shop-pack-bonus{color:var(--dim)}
#shopBody .shop-quote small{font-size:12px;color:var(--dim)}
#shopBody .shop-quote b{font-size:20px;font-variant-numeric:tabular-nums}
#shopBody .shop-step{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-top:32px}
#shopBody .shop-step h2{font-size:16px;margin:0;font-weight:600}
#shopBody .shop-step span{font-size:12px;color:var(--dim)}
#shopBody :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(max-width:760px){#shopBody .shop-bal{gap:8px;padding:16px;flex-wrap:wrap}#shopBody .shop-bal b{font-size:24px}#shopBody .packs{gap:8px}#shopBody .pack{padding:16px}#shopBody .pack .pt b{font-size:24px}#shopBody .custom{padding:16px;gap:12px}#shopBody .custom .go{width:100%}#shopBody .custom .sp{display:none}#shopBody .shop-step{align-items:flex-start;flex-direction:column;gap:8px}}

.shop-foot{margin-top:20px;font-size:12.5px;line-height:22px;color:var(--c6b6b6b)}
`

export const SHOP_CSS = SHOP_LEGACY_CSS + SHOP_CATALOG_CSS

export const SHOP_MAIN = String.raw`
<div class="shop-h">
  <a id="shopBack" class="link" href="/" data-i18n="external:backWorkbench">← 回工作台</a>
  <h1 data-i18n="workflow:accountLedger">账户明细</h1>
  <p>模型费用由所选渠道结算；以下展示当前账户的任务结算、历史账单和用量记录。</p>
</div>
<div id="billingBody"></div>
`

const SHOP_CORE_JS = String.raw`
let me = null
if (new URLSearchParams(location.search).get('back') === 'admin') {
  $('#shopBack').href = '/canvas?admin=1'
  $('#shopBack').textContent = ((window.popT?window.popT("external:adminBack"):"← 回后台管理"))
}
api('/me').then(function (m) {
  me = m
  return billingMount($('#billingBody'), '/billing', false)
}).catch(function (e) {
  $('#billingBody').textContent = '历史记录载入失败：' + e.message
})
`

export const SHOP_JS = BILLING_JS + SHOP_CORE_JS
