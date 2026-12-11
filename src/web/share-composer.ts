/**
 * 「发布到 TV Show」弹窗 —— 作者、管理员代发、管理员「调整后通过」、作者「去修改」**共用这一个**。
 * 挂在画布页（page.ts：顶栏「分享与发布」、后台工程详情栏、审核台）和首页 / 项目页（home.ts：项目卡「⋯」、我分享的那几块）。
 *
 * 左边是这条作品在 TV Show 上的样子（封面、标题、作者、几条视频，悬停按顺序播）；右边四块：
 *   视频（成片 / 视频卡，单选多选、1–9 条、点选顺序就是播放顺序、已选那一排能拖着换顺序）、
 *   封面（画布里的图 / 所选视频的首帧 / 上传，统一裁成卡片的 16:9）、标题简介、允许别人「用这个模板」。
 * 封面在前端裁好、作为一张图上传（/api/uploads），服务端只认这部片的候选图或本人刚上传的图。
 *
 * 页面里要有 api(path, init)（自动加 /api 前缀、非 2xx 抛错）；toast 有就用。上传走自己的 fetch（要读 409 的 expect 续传）。
 */

export const SHARE_COMPOSER_CSS = String.raw`
  /* 只淡入、不位移（UI-STANDARD 下拉那一档）；首页没有 canvas.ts 的 popFade，自带一份 */
  @keyframes shcFade{from{opacity:0}to{opacity:1}}
  dialog.shc{width:480px;max-width:calc(100vw - 32px);max-height:90vh;box-sizing:border-box;padding:16px;margin:auto;
    border:1px solid var(--c363636);border-radius:16px;background:var(--c262626);color:var(--cfff);
    overflow-x:hidden;overflow-y:auto;scrollbar-width:none;box-shadow:0 4px 10px #00000040,0 2px 4px #0000004d}
  dialog.shc::-webkit-scrollbar{display:none}
  .shc-ext{margin:-4px 0 0;color:var(--warn,#f28a2e)}
  dialog.shc::backdrop{background:#00000099;backdrop-filter:blur(4px)}
  dialog.shc[open]{animation:shcFade .2s cubic-bezier(.4,0,.2,1)}
  /* 头图：我们自己画风封面里那张黑白电影感的（assets/covers）。往下压到 80%，人脸落在可见区上面、标题底下只剩路灯和街景 */
  .shc-ban{position:absolute;top:-60px;left:0;right:-25px;height:214px;pointer-events:none;z-index:0;
    background:linear-gradient(#00000040 70%,var(--c262626) 100%),url(/assets/covers/style/classic_hollywood-v2.webp) 50% 80%/cover}
  .shc-x{position:absolute;top:16px;right:16px;z-index:2;width:32px;height:32px;padding:0;display:flex;align-items:center;justify-content:center;
    border:0;border-radius:9999px;background:transparent;color:var(--cffffffcc);cursor:pointer}
  .shc-x:hover{background:var(--cffffff1a)}
  .shc-x svg{width:16px;height:16px;flex:none}
  .shc-col{position:relative;z-index:1;display:flex;flex-direction:column;gap:16px}
  .shc-hd{display:flex;flex-direction:column;gap:8px;padding:12px 26px 23px 0}
  .shc-hd p{margin:0}
  .shc-t{font-size:16px;line-height:24.8px;font-weight:500}
  .shc-st{font-size:14px;line-height:21px;color:var(--cffffffd9)}
  .shc-who{font-size:12px;line-height:18px;color:var(--cffffff99)}
  .shc-ups{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  .shc-up{position:relative;height:120px;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;
    border:1px solid var(--c363636);border-radius:8px;background:var(--cffffff1a);cursor:pointer;overflow:hidden;transition:background .15s}
  .shc-up:hover{background:var(--cffffff26)}
  .shc-up > svg{width:12px;height:12px;flex:none;color:var(--cffffffd9)}
  .shc-ul{font-size:14px;line-height:17.5px;color:var(--cffffffb3)}
  .shc-uh{font-size:12px;line-height:15px;padding:0 12px;color:var(--cffffff73)}
  .shc-uh.shc-hid{visibility:hidden}
  .shc-up.shc-has{background:#000}
  .shc-up.shc-has video,.shc-up.shc-has img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:8px;display:block}
  .shc-tag,.shc-rep,.shc-cnt{position:absolute;display:flex;align-items:center;gap:4px;padding:4px 8px;border-radius:8px;
    font-size:13px;line-height:20.15px;color:#fff;background:#00000066;backdrop-filter:blur(8px)}
  .shc-tag{left:8px;top:8px}
  .shc-rep{right:8px;top:8px;opacity:0;transition:opacity .15s;border:0;font:inherit;font-size:13px;cursor:pointer}
  .shc-rep svg{width:12px;height:12px;flex:none}
  .shc-up:hover .shc-rep{opacity:1}
  .shc-cnt{right:8px;bottom:8px;font-size:12px;line-height:16px;padding:2px 8px}
  .shc-up .shc-pg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:13px;color:#fff;background:#00000080}
  .shc-f{display:flex;flex-direction:column;gap:6px}
  .shc-f8{display:flex;flex-direction:column;gap:8px;min-width:0}
  .shc-lb{display:flex;align-items:center;gap:4px;font-size:14px;line-height:20px;font-weight:500}
  .shc-lb.shc-sm{font-size:13px;line-height:20.15px}
  .shc-req{color:#f53f3f}
  .shc-i{display:flex;width:12px;height:12px;color:var(--cffffffd9);cursor:help}
  .shc-i svg{width:12px;height:12px}
  .shc-v{margin:0;font-size:14px;line-height:20px;color:var(--cffffffd9)}
  .shc-in,.shc-ta{width:100%;box-sizing:border-box;border:1px solid var(--c363636);border-radius:8px;background:transparent;color:var(--cfff);
    font:inherit;font-size:14px;outline:none;transition:border-color .15s}
  .shc-in{height:36px;padding:0 12px}
  .shc-ta{height:79px;padding:5.5px 12px;line-height:21.7px;resize:none;display:block}
  .shc-in::placeholder,.shc-ta::placeholder{color:var(--cffffff59)}
  .shc-in:focus,.shc-ta:focus{border-color:var(--cffffff4d)}
  .shc-two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  .shc-sel{position:relative;width:100%;height:32px;box-sizing:border-box;padding:0 34px 0 12px;border:1px solid var(--c363636);border-radius:8px;
    background:transparent;color:var(--cfff);font:inherit;font-size:13px;text-align:left;cursor:pointer;
    overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .shc-sel.shc-ph{color:var(--cffffff59)}
  /* 画布页有一条全局 button:hover 描紫边、button:disabled 整颗压到 .4 —— 这两颗下拉都不要 */
  .shc-sel:hover{border-color:var(--c363636)}
  .shc-sel:disabled{cursor:not-allowed;opacity:1}
  .shc-sel svg{position:absolute;right:9px;top:7px;width:16px;height:16px;color:var(--cffffffd9)}
  .shc-dd{position:absolute;z-index:5;box-sizing:border-box;padding:6px;border:1px solid var(--c363636);border-radius:12px;background:var(--c262626);
    box-shadow:0 4px 10px #00000040;animation:shcFade .15s cubic-bezier(.4,0,.2,1)}
  .shc-dd button{display:flex;align-items:center;width:100%;height:34px;padding:0 8px;border:0;border-radius:8px;background:transparent;
    color:var(--cfff);font:inherit;font-size:14px;text-align:left;cursor:pointer}
  .shc-dd button:hover,.shc-dd button.on{background:var(--cffffff1a)}
  .shc-um{position:absolute;z-index:5;display:flex;flex-direction:column;box-sizing:border-box;padding:4px;border:1px solid var(--c363636);
    border-radius:8px;background:var(--c262626);animation:shcFade .15s cubic-bezier(.4,0,.2,1)}
  .shc-um button{height:32px;padding:8px 12px;border:0;border-radius:6px;background:transparent;color:var(--cfff);font:inherit;
    font-size:12px;line-height:16px;white-space:nowrap;cursor:pointer;text-align:left}
  .shc-um button:hover{background:var(--cffffff1a)}
  .shc-tg{display:flex;flex-direction:column;gap:12px}
  .shc-row{display:flex;align-items:center;justify-content:space-between;min-height:20px}
  .shc-sw{position:relative;flex:none;width:32px;height:16px;padding:0;border:0;border-radius:1000px;background:var(--cffffff40);cursor:pointer;transition:background .15s}
  .shc-sw::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:1000px;background:var(--cf7f7f7);
    transition:left .15s cubic-bezier(.4,0,.2,1),background .15s}
  .shc-sw.on{background:var(--cf7f7f7)}
  .shc-sw.on::after{left:18px;background:var(--c171717)}
  .shc-sw:disabled{opacity:.4;cursor:not-allowed}
  .shc-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:32px}
  .shc-agree{display:flex;align-items:center;gap:4px;min-width:0;font-size:10px;line-height:12.5px;color:var(--cffffff99);cursor:pointer}
  .shc-agree input{appearance:none;-webkit-appearance:none;flex:none;width:12px;height:12px;margin:0;padding:0;border:1px solid var(--c363636);border-radius:4px;background:transparent;
    display:grid;place-content:center;cursor:pointer}
  .shc-agree input::after{content:"";width:6px;height:3px;margin-top:-2px;border:solid var(--cfff);border-width:0 0 1.2px 1.2px;transform:rotate(-45deg);opacity:0}
  .shc-agree input:checked::after{opacity:1}
  .shc-agree a{color:#478eff;text-decoration:none;cursor:pointer}
  .shc-go{flex:none;height:32px;padding:0 12px;border:1px solid transparent;border-radius:8px;background:var(--cfff);color:var(--c141414);
    font:inherit;font-size:12px;line-height:12px;font-weight:600;cursor:pointer}
  .shc-go:hover{border-color:transparent}
  .shc-go:disabled{opacity:.6;cursor:default}
  .shc-tip{position:fixed;inset:auto;margin:0;box-sizing:border-box;max-width:280px;padding:4px 8px;border:1px solid var(--c363636);border-radius:8px;
    background:var(--c262626);color:var(--cfff);font-size:12px;line-height:normal;pointer-events:none;overflow:visible}
  .shc-done a{color:#478eff;text-decoration:none}
  .shc-done a:hover{text-decoration:underline}
  /* 发布钮上那颗：画布 tooltip 那一档（§4.9 纯黑）、200 宽、朝上带一个小尖 */
  .shc-tip.shc-dark{background:#000;line-height:18px}
  .shc-tip.shc-dark::after{content:"";position:absolute;left:50%;bottom:-5px;width:8px;height:8px;margin-left:-4px;background:#000;
    border-right:1px solid var(--c363636);border-bottom:1px solid var(--c363636);transform:rotate(45deg)}
  .shc-load{padding:40px 0;text-align:center;color:var(--cffffff99);font-size:13px}
  /* 发布成功那一屏（10-15 用户：成功的状态不明显 —— 原来只是关掉弹窗冒一条 toast，一眨眼就没了） */
  .shc-ok{display:flex;flex-direction:column;align-items:center;gap:12px;padding:28px 8px 8px;text-align:center}
  .shc-ok-i{width:48px;height:48px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--c0c4327);color:var(--ca6f4c5)}
  .shc-ok-i svg{width:24px;height:24px}
  .shc-ok-t{margin:0;font-size:16px;line-height:24px;font-weight:500}
  .shc-ok-d{margin:0;font-size:13px;line-height:20px;color:var(--cffffffd9);max-width:360px}
  .shc-ok-cv{width:217px;aspect-ratio:16/9;border-radius:8px;object-fit:cover;background:var(--c363636);display:block}
  .shc-ok-b{display:flex;gap:8px;margin-top:8px}
  .shc-ok-b a,.shc-ok-b button{height:32px;padding:0 14px;display:inline-flex;align-items:center;border:1px solid var(--c363636);border-radius:8px;
    background:transparent;color:var(--cfff);font:inherit;font-size:12px;font-weight:500;text-decoration:none;cursor:pointer}
  .shc-ok-b .pri{background:var(--cfff);color:var(--c141414);border-color:transparent}

  /* 选片器：1440×753（视口四周各留 80）、圆角 12、#1f1f1f；头 / 页签 / 类型 / 六列卡片 / 分页 + 确定 */
  dialog.shp{width:calc(100vw - 160px);height:calc(100vh - 160px);max-width:none;max-height:none;box-sizing:border-box;padding:16px 0 0;margin:auto;
    display:none;flex-direction:column;border:1px solid var(--c2f2f2f);border-radius:12px;background:var(--c1f1f1f);color:var(--cf7f7f7);
    box-shadow:0 1px 3px #0000000d,0 1px 2px #0000000d;overflow:hidden}
  dialog.shp[open]{display:flex;animation:shcFade .2s cubic-bezier(.4,0,.2,1)}
  dialog.shp::backdrop{background:#00000099}
  .shp-h{flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 24px 16px;font-size:16px;line-height:24px;font-weight:500}
  .shp-x{width:24px;height:24px;padding:0;display:flex;align-items:center;justify-content:center;border:0;border-radius:8px;background:transparent;color:var(--c919191);cursor:pointer}
  .shp-x:hover{background:var(--cffffff1a);color:var(--cfff)}
  .shp-x svg{width:14px;height:14px}
  .shp-line{flex:none;height:1px;margin:0 24px;background:var(--c2f2f2f)}
  .shp-tabs{flex:none;display:flex;align-items:center;gap:12px;padding:16px 24px 0}
  .shp-tg{flex:1;display:flex;gap:4px;min-width:0}
  .shp-tab{height:32px;padding:4px 12px;border:0;border-radius:8px;background:transparent;color:#787878;font:inherit;font-size:13px;line-height:20.15px;cursor:pointer}
  .shp-tab:hover{color:var(--cf7f7f7)}
  .shp-tab.on{background:var(--cffffff1f);color:var(--cf7f7f7);font-weight:500}
  .shp-cnt{flex:none;font-size:13px;line-height:20.15px;color:var(--c919191)}
  .shp-cnt b{font-weight:400;color:#478eff}
  .shp-types{flex:none;display:flex;gap:8px;padding:12px 24px 0}
  .shp-type{height:28px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:#787878;font:inherit;font-size:12px;line-height:18.6px}
  .shp-type.on{background:var(--cffffff1f);color:var(--cf7f7f7);font-weight:500}
  .shp-type:disabled{opacity:.4}
  .shp-body{flex:1;min-height:0;overflow:auto;padding:16px 24px 0}
  .shp-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
  .shp-card{position:relative;aspect-ratio:225/277;border:1px solid var(--c4a4a4a);border-radius:8px;overflow:hidden;background:var(--c363636);cursor:pointer}
  .shp-card img,.shp-card video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
  .shp-card video{opacity:0;transition:opacity .2s}
  .shp-card:hover video.on{opacity:1}
  .shp-top,.shp-bot{position:absolute;left:0;right:0;display:flex;padding:8px;box-sizing:border-box;opacity:0;transition:opacity .15s}
  .shp-top{top:0;height:36px;background:linear-gradient(#00000029,#0000)}
  .shp-bot{bottom:0;height:40px;justify-content:flex-end;gap:8px;background:linear-gradient(to top,#000000b3,#0000)}
  .shp-card:hover .shp-top,.shp-card:hover .shp-bot,.shp-card.on .shp-top{opacity:1}
  .shp-ck{width:20px;height:20px;padding:0;display:flex;align-items:center;justify-content:center;box-sizing:border-box;border:1px solid #ffffffb3;border-radius:9999px;
    background:#00000033;color:#fff;font-size:11px;font-weight:600;cursor:pointer}
  .shp-card.on .shp-ck{border:0;background:#05a3c5}
  .shp-ck svg{width:12px;height:12px}
  .shp-act{width:24px;height:24px;padding:0;display:flex;align-items:center;justify-content:center;border:0;border-radius:4px;background:#000000a6;color:#fff;cursor:pointer}
  .shp-act svg{width:14px;height:14px}
  .shp-empty{padding:60px 0;text-align:center;font-size:13px;color:var(--c919191)}
  .shp-f{flex:none;display:flex;align-items:center;gap:8px;padding:16px 24px 17px}
  .shp-pg{display:flex;align-items:center;gap:8px}
  .shp-pg button{min-width:28px;height:28px;padding:0 6px;border:0;border-radius:8px;background:transparent;color:#b0b0b0;font:inherit;font-size:13px;cursor:pointer}
  .shp-pg button.on{background:var(--c303030);color:var(--ce6e6e6)}
  .shp-pg button:disabled{opacity:.4;cursor:default}
  .shp-pg svg{width:14px;height:14px;display:block}
  .shp-dots{width:26px;text-align:center;color:#b0b0b0}
  .shp-f select,.shp-f input{height:28px;box-sizing:border-box;border:0;border-radius:8px;background:var(--c303030);color:#b0b0b0;font:inherit;font-size:13px;outline:none}
  .shp-f select{width:90px;padding:0 8px}
  .shp-f input{width:40px;padding:0 6px;text-align:center}
  .shp-jt{font-size:13px;color:#b0b0b0;display:flex;align-items:center;gap:4px}
  .shp-ok{margin-left:auto;height:32px;padding:0 14px;border:0;border-radius:8px;background:var(--cfff);color:var(--c141414);font:inherit;font-size:13px;font-weight:500;cursor:pointer}
  /* 卡片右下「放大看」那一颗打开的看片层 */
  dialog.shv{width:auto;max-width:calc(100vw - 80px);max-height:calc(100vh - 80px);padding:0;border:0;background:transparent;overflow:visible}
  dialog.shv::backdrop{background:#000000cc}
  dialog.shv video,dialog.shv img{display:block;max-width:calc(100vw - 80px);max-height:calc(100vh - 80px);border-radius:8px}
  /* 「发布须知」：点协议那两个字开的小框 */
  dialog.shr{width:400px;max-width:calc(100vw - 32px);box-sizing:border-box;padding:20px;border:1px solid var(--c363636);border-radius:16px;background:var(--c262626);color:var(--cfff)}
  dialog.shr::backdrop{background:#00000066}
  dialog.shr h4{margin:0 0 12px;font-size:15px;font-weight:500}
  dialog.shr ul{margin:0 0 16px;padding-left:18px;font-size:13px;line-height:21px;color:var(--cffffffd9)}
  dialog.shr button{float:right;height:32px;padding:0 14px;border:0;border-radius:8px;background:var(--cfff);color:var(--c141414);font:inherit;font-size:13px;cursor:pointer}
`

export const SHARE_COMPOSER_JS = String.raw`
/* ================================================================ 发布到 TV Show（share-composer.ts，画布页和首页共用） */
const shcEsc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const shcMedia = (p) => '/media/' + String(p).split('/').map(encodeURIComponent).join('/')
/* 当封面源用的图走 1024 那档缩略图：原图常常是几 MB 的 PNG；导出 1280×720 用 1024 宽的源够了 */
const shcCoverSrc = (p) => shcMedia(p) + (/\.(png|jpe?g|webp)$/i.test(String(p)) ? '?w=1024' : '')
const SHC_OUT_W = 1280, SHC_OUT_H = 720
let SHC = null
const SHC_I = {
  x: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  plus: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true"><path d="M6 1v10M1 6h10"/></svg>',
  down: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 6.5 8 10l3.5-3.5"/></svg>',
  info: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true"><circle cx="6" cy="6" r="5"/><path d="M6 5.4v3M6 3.6v.1" stroke-linecap="round"/></svg>',
  swap: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.5h7.5L7.5 2.5M10 7.5H2.5l2 2"/></svg>',
  check: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.6 6.2 5 8.6l4.4-5"/></svg>',
  zoom: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 1.5h4v4M5.5 12.5h-4v-4M12.5 1.5 8 6M1.5 12.5 6 8"/></svg>',
  prev: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 3.5 5 7l3.5 3.5"/></svg>',
  next: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 3.5 9 7l-3.5 3.5"/></svg>',
}
const SHC_TIPS = {
  social: '在别的平台也发过这条作品的话，把链接贴在这儿；参加活动时必填，是评选的参考之一，记得带上活动话题。',
  tpl: '打开后，别人能预览这张画布，也能整份复制去改。',
}
const shcToast = (m) => { if (typeof toast === 'function') toast(m) }
const shcDlg = () => document.getElementById('shcDlg')

/**
 * 打开弹窗。args：
 *   filmId     必填
 *   preselect  预先选中的视频路径（成片卡上「发布这条」）
 *   replaces   重发哪一条还没上架的（作者「去修改」/ 管理员「调整后通过」）
 *   prefill    那一条原来的选择（{title, logline, template, cover, videos:[{nodeId}], social, activity, track}）
 *   adjust     管理员调整后通过：按钮写「调整后通过」，提交时报调整了哪几样
 *   onDone     发布成功之后（刷新列表之类）
 */
window.shcOpen = async (args) => {
  if (!args || !args.filmId) return
  let d = shcDlg()
  if (!d) {
    d = document.createElement('dialog'); d.id = 'shcDlg'; d.className = 'shc'; d.setAttribute('aria-label', ((window.popT?window.popT("workbench:publish"):"发布到 TV Show"))); document.body.appendChild(d)
    d.addEventListener('click', shcClick); d.addEventListener('input', shcInput); d.addEventListener('change', shcChange)
    d.addEventListener('pointerover', shcTipOn); d.addEventListener('pointerout', shcTipOff); d.addEventListener('scroll', shcTipOff)
    d.addEventListener('close', () => { shcTipOff(); for (const v of d.querySelectorAll('video')) v.pause() })
  }
  d.innerHTML = ("<div class=\"shc-ban\"></div><button class=\"shc-x\" data-shc=\"close\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">") + SHC_I.x + '</button><div class="shc-col"><div class="shc-hd"><p class="shc-t">发布作品到 TV Show</p></div><div class="shc-load">正在读这部片里的成片、视频和图…</div></div>'
  if (!d.open) d.showModal()
  let opt
  try { opt = await api('/films/' + encodeURIComponent(args.filmId) + '/share-options') }
  catch (e) { d.querySelector('.shc-load').textContent = '读不到这部片：' + e.message; return }
  const all = opt.cuts.concat(opt.videos)
  const pre = args.prefill || null
  let sel = []
  if (pre && Array.isArray(pre.videos) && pre.videos.length) {
    for (const v of pre.videos) { const c = all.find((x) => x.nodeId && x.nodeId === v.nodeId); if (c && !sel.includes(c.path)) sel.push(c.path) }
  } else if (args.preselect && args.preselect.length) {
    sel = args.preselect.filter((p) => all.some((x) => x.path === p))
  }
  const acts = Array.isArray(opt.activities) ? opt.activities : []
  const act0 = pre && pre.activity && acts.some((a) => a.id === pre.activity) ? pre.activity : ''
  SHC = {
    args, opt, sel, local: null, uploading: null, cover: null, coverKey: '', coverTouched: false,
    title: (pre && pre.title) || opt.film.title || '', logline: pre ? (pre.logline || '') : (opt.film.logline || ''),
    template: pre ? pre.template !== false : true, social: (pre && pre.social) || '',
    activity: act0, track: act0 ? pre.track || '' : '', agree: true, busy: false,
    /* 这一次发布的幂等键（10-15）：连点、出错后再点、请求超时被自动重发，带的都是它 —— 服务端认它，只出一条。
       每打开一次弹窗换一个：发完再从头开一次，就是有意再发一条（已上架的不改，再发是多一条） */
    key: 'shc-' + (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)),
  }
  if (act0) SHC.template = true
  shcRender()
  if (pre && pre.cover) shcSetCover(shcCoverSrc(pre.cover), 'prefill', false)
}

function shcAct() { return (SHC.opt.activities || []).find((a) => a.id === SHC.activity) || null }

function shcRender() {
  const s = SHC, o = s.opt, d = shcDlg()
  const who = o.film.owner ? o.film.owner.name : ''
  const head = s.args.adjust ? '调整后通过' : s.args.replaces ? '重新发布' : '发布作品到 TV Show'
  const req = '<span class="shc-req">*</span>'
  const info = (k) => '<span class="shc-i" data-tip="' + k + '">' + SHC_I.info + '</span>'
  d.innerHTML = ("<div class=\"shc-ban\"></div><button class=\"shc-x\" data-shc=\"close\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">") + SHC_I.x + '</button>' +
    '<div class="shc-col">' +
      '<div class="shc-hd"><p class="shc-t">' + head + '</p><p class="shc-st">作品会展示在 TV Show 首页，供大家观看、交流。</p>' +
        (o.onBehalf ? '<p class="shc-who">以 ' + shcEsc(who) + ' 的名义发布' + (s.args.adjust ? '' : '，直接上架；作者在「我分享的」里看得到，可以自己撤下') + '</p>' : '') +
        shcDoneLine() + '</div>' +
      '<div class="shc-ups"><div class="shc-up" id="shcVid" role="button" tabindex="0" data-shc="up" data-k="video"></div>' +
        '<div class="shc-up" id="shcCov" role="button" tabindex="0" data-shc="up" data-k="cover"></div></div>' +
      '<p class="shc-who shc-ext" id="shcExt" hidden></p>' +
      '<div class="shc-f"><span class="shc-lb">当前影片</span><p class="shc-v">' + shcEsc(o.film.title) + '</p></div>' +
      '<label class="shc-f"><span class="shc-lb">作品名称' + req + '</span><input class="shc-in" id="shcTitle" maxlength="40" placeholder="给作品起个名字" value="' + shcEsc(s.title) + '"></label>' +
      ("<label class=\"shc-f\"><span class=\"shc-lb\">" + (window.popH?window.popH("gallery:description"):"作品描述")) + req + '</span><textarea class="shc-ta" id="shcLog" maxlength="200" placeholder="说说这条作品讲了什么">' + shcEsc(s.logline) + '</textarea></label>' +
      /* 活动 / 赛道这一行只在办着活动时出（10-15 用户：「我们没有可以隐藏」）—— 没活动时它只有「不参与」和一颗点不开的赛道，白占一行 */
      ((o.activities || []).length ? '<div class="shc-two"><div class="shc-f8"><span class="shc-lb">活动标签</span><button class="shc-sel" id="shcActSel" data-shc="sel" data-k="act"></button></div>' +
        '<div class="shc-f8"><span class="shc-lb">参赛赛道</span><button class="shc-sel" id="shcTrkSel" data-shc="sel" data-k="trk"></button></div></div>' : '') +
      '<label class="shc-f"><span class="shc-lb" id="shcSocLb">社媒链接' + info('social') + '</span><input class="shc-in" id="shcSoc" maxlength="500" placeholder="贴上你在其他平台发布这条作品的链接" value="' + shcEsc(s.social) + '"></label>' +
      '<div class="shc-tg"><div class="shc-row"><span class="shc-lb shc-sm">公开画布' + info('tpl') + '</span><button class="shc-sw" id="shcTpl" data-shc="tpl" role="switch" aria-label="公开画布"></button></div></div>' +
      '<div class="shc-foot"><label class="shc-agree"><input type="checkbox" id="shcAgree"' + (s.agree ? ' checked' : '') + '><span id="shcAgreeT"></span></label>' +
        '<button class="shc-go" id="shcGo" data-shc="go" data-tip="go">' + (s.args.adjust ? '调整后通过' : '发布并投稿') + '</button></div>' +
    '</div>' +
    '<input type="file" id="shcVf" accept="video/mp4,video/quicktime,video/webm" hidden><input type="file" id="shcCf" accept="image/png,image/jpeg,image/webp" hidden>' +
    '<div class="shc-tip" id="shcTip" popover="manual"></div>'
  shcPaintUps(); shcPaintMeta()
}

/**
 * 这部片已经发过的（没被驳回的）。已上架的不改（10-13），再发是多一条，
 * 所以在标题下写明白，免得以为没发出去、又发一遍（10-15 有用户这样）。
 */
function shcDoneLine() {
  const s = SHC, ex = (s.opt.shares || []).filter((x) => x.id !== s.args.replaces && x.status !== 'rejected')
  if (!ex.length) return ''
  return '<p class="shc-who shc-done">这部片已经发过 ' + ex.length + ' 条：' + ex.slice(0, 2).map((x) =>
    '<a href="/detail/' + encodeURIComponent(x.id) + '" target="_blank" rel="noopener">《' + shcEsc(x.title) + '》</a>' + (x.status === 'approved' ? '已上架' : '审核中')).join('、') +
    (ex.length > 2 ? ' 等' : '') + '。再发会多一条，不会替换。</p>'
}

/** 两块格子：空的是「＋ 选择视频 / 选择封面」，选好了整块换成那条视频 / 那张图 */
function shcPaintUps() {
  const s = SHC, v = document.getElementById('shcVid'), c = document.getElementById('shcCov')
  if (!v || !c) return
  const empty = (label, hint) => SHC_I.plus + '<span class="shc-ul">' + label + '</span><span class="shc-uh' + (hint ? '' : ' shc-hid') + '">' + (hint || label) + '</span>'
  const rep = '<button class="shc-rep" data-shc="up" data-k="__K__" tabindex="-1">' + SHC_I.swap + '替换</button>'
  if (s.uploading != null) { v.className = 'shc-up shc-has'; v.innerHTML = ("<span class=\"shc-pg\">" + (window.popH?window.popH("admin:uploading"):"上传中") + " ") + s.uploading + '%</span>' }
  else if (s.sel.length) {
    /* 画布里的片子放服务端抽好的首帧（?still=512，几十 KB），不拉原片 —— 原片几百 MB、还可能是浏览器放不了的 HEVC，
       原来 preload=metadata 照样要去原片头尾各取一截，格子要等好几秒才出画面（10-15 用户：选资源很慢）。本地刚传的那条是 blob，直接放 */
    const local = s.local && s.sel[0] === s.local.path
    v.className = 'shc-up shc-has'
    v.innerHTML = (local ? '<video muted playsinline preload="metadata" src="' + shcEsc(s.local.url) + '"></video>'
      : '<img alt="" src="' + shcEsc(shcMedia(s.sel[0]) + '?still=512') + '">') + '<span class="shc-tag">作品</span>' + rep.replace('__K__', 'video') +
      (s.sel.length > 1 ? '<span class="shc-cnt">共 ' + s.sel.length + ' 条</span>' : '')
  } else { v.className = 'shc-up'; v.innerHTML = empty('选择视频', '') }
  if (s.cover) { c.className = 'shc-up shc-has'; c.innerHTML = '<img alt="" src="' + shcEsc(s.cover.url) + '"><span class="shc-tag">封面</span>' + rep.replace('__K__', 'cover') }
  else { c.className = 'shc-up'; c.innerHTML = empty('选择封面', '横版图片效果最好') }
  shcPaintExt()
}

/**
 * 选中的视频用到了外站素材（链接导入的卡带着出处，服务端顺着连线找出来的 ext）：提醒一句，照样能发（10-28 用户拍板：提醒，不拦）
 */
function shcPaintExt() {
  const s = SHC, el = document.getElementById('shcExt')
  if (!el) return
  const all = (s.opt.cuts || []).concat(s.opt.videos || [])
  const seen = new Map()
  for (const p of s.sel) for (const x of ((all.find((c) => c.path === p) || {}).ext || [])) if (!seen.has(x.url)) seen.set(x.url, x)
  const list = Array.from(seen.values())
  el.hidden = !list.length
  if (!list.length) return
  el.innerHTML = '含外站素材：' + list.slice(0, 3).map((x) => shcEsc(x.label) + (x.title ? '《' + shcEsc(x.title) + '》' : '') + (x.author ? ' · ' + shcEsc(x.author) : '')).join('、') +
    (list.length > 3 ? ' 等 ' + list.length + ' 条' : '') + '。发布前确认你有权使用这些内容。'
}

/** 活动 / 赛道两格、社媒链接的必填星、公开画布开关、协议那一行 —— 都跟着「选没选活动」变 */
function shcPaintMeta() {
  const s = SHC, a = shcAct()
  const as = document.getElementById('shcActSel'), ts = document.getElementById('shcTrkSel')
  if (as && ts) {
    as.innerHTML = '<span>' + shcEsc(a ? a.name : '不参与') + '</span>' + SHC_I.down
    const t = a && a.tracks.find((x) => x.id === s.track)
    ts.innerHTML = '<span>' + shcEsc(t ? t.name : '选择参赛赛道') + '</span>' + SHC_I.down
    ts.classList.toggle('shc-ph', !t); ts.disabled = !a
  }
  const lb = document.getElementById('shcSocLb'), star = lb.querySelector('.shc-req')
  if (a && !star) lb.insertAdjacentHTML('beforeend', '<span class="shc-req">*</span>')
  if (!a && star) star.remove()
  const sw = document.getElementById('shcTpl')
  sw.classList.toggle('on', s.template); sw.setAttribute('aria-checked', String(s.template)); sw.disabled = Boolean(a)
  sw.title = a ? ((window.popT?window.popT("workflow:publicCanvasRequired"):"参加活动必须公开画布")) : ''
  document.getElementById('shcAgreeT').innerHTML = '发布即表示同意<a data-shc="rules">《TV Show 发布须知》</a>' +
    (a && a.rulesUrl ? '及<a href="' + shcEsc(a.rulesUrl) + '" target="_blank" rel="noopener">《' + shcEsc(a.name) + '规则》</a>' : '')
}

/* ---------- 浮层：上传小菜单、下拉、提示 ---------- */
/** 元素在弹窗内容坐标里的位置（弹窗自己在滚，浮层是它的绝对定位子元素） */
function shcBox(el) {
  const d = shcDlg(), r = el.getBoundingClientRect(), b = d.getBoundingClientRect()
  return { x: r.left - b.left - d.clientLeft + d.scrollLeft, y: r.top - b.top - d.clientTop + d.scrollTop, w: r.width, h: r.height }
}
function shcPopClose() { for (const p of document.querySelectorAll('#shcDlg .shc-um,#shcDlg .shc-dd')) p.remove() }
function shcPop(cls, html, x, y, w) {
  shcPopClose()
  const p = document.createElement('div'); p.className = cls; p.innerHTML = html
  p.style.left = x + 'px'; p.style.top = y + 'px'; if (w) p.style.width = w + 'px'
  shcDlg().appendChild(p)
  return p
}
/** 格子上的小菜单：落在格子正中、往下 6（82×74，左上角在格子中心） */
function shcUpMenu(k) {
  const tile = document.getElementById(k === 'video' ? 'shcVid' : 'shcCov'), b = shcBox(tile)
  shcPop('shc-um', '<button data-shc="local" data-k="' + k + '">本地上传</button><button data-shc="lib" data-k="' + k + '">从画布选</button>', Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2 + 6))
}
/** 两颗下拉：跟触发钮一样宽、往下 8，项 34 高 */
function shcSelMenu(k) {
  const s = SHC, btn = document.getElementById(k === 'act' ? 'shcActSel' : 'shcTrkSel'), b = shcBox(btn), a = shcAct()
  const list = k === 'act' ? [{ id: '', name: '不参与' }].concat(s.opt.activities || []) : (a ? a.tracks : [])
  const cur = k === 'act' ? s.activity : s.track
  shcPop('shc-dd', list.length ? list.map((x) => '<button data-shc="pick" data-k="' + k + '" data-id="' + shcEsc(x.id) + '"' + (x.id === cur ? ' class="on"' : '') + '>' + shcEsc(x.name) + '</button>').join('')
    : '<button disabled>这个活动还没有赛道</button>', b.x, b.y + b.h + 8, b.w)
}
function shcTipOn(e) {
  const i = e.target.closest('[data-tip]'), tip = document.getElementById('shcTip')
  if (!i || !tip) return
  const go = i.dataset.tip === 'go'
  if (go) tip.innerHTML = (SHC.args.adjust || SHC.opt.direct ? '发出去直接上架到 TV Show，不用等审核。' : '发布后要经过审核，通过了才出现在 TV Show。') +
    '<br>发过的作品在首页「我分享的」里查看和撤下。'
  else tip.textContent = SHC_TIPS[i.dataset.tip] || ''
  tip.classList.toggle('shc-dark', go)
  tip.style.maxWidth = i.dataset.tip === 'social' ? '350px' : go ? '200px' : '280px'
  try { tip.showPopover() } catch (err) { tip.style.display = 'block' }
  const r = i.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight
  tip.style.left = Math.max(8, Math.round(r.left + r.width / 2 - w / 2)) + 'px'
  tip.style.top = Math.round(r.top - (go ? 10 : 7) - h) + 'px'
}
function shcTipOff(e) {
  if (e && e.type === 'pointerout' && !(e.target.closest && e.target.closest('[data-tip]'))) return
  const tip = document.getElementById('shcTip')
  if (!tip) return
  try { tip.hidePopover() } catch (err) { tip.style.display = '' }
}

/* ---------- 封面：一张图进来，居中裁成 16:9 ---------- */
function shcSetCover(url, key, touched) {
  const s = SHC, img = new Image()
  img.onload = () => { if (SHC !== s) return; s.cover = { url, img }; s.coverKey = key; if (touched) s.coverTouched = true; shcPaintUps() }
  img.onerror = () => shcToast('这张图读不出来，换一张')
  img.src = url
}
/**
 * 取一条视频的首帧当封面：服务端抽（?still=1280，跟封面导出的 1280×720 同宽），缓存在服务端。
 * 原来是在页面里开一个看不见的 video、preload=auto 拉原片再画下来 —— 几百 MB 的片子要先下一大截才画得出，
 * HEVC 的干脆画不出（10-15 用户：选资源很慢）。
 */
function shcFrame(path, touched) {
  shcSetCover(shcMedia(path) + '?still=1280', 'frame:' + path, touched)
}
/** 导出封面：居中裁满 16:9，1280×720 jpeg 的 data URL */
function shcExportCover() {
  const img = SHC.cover.img, W = img.naturalWidth, H = img.naturalHeight
  const k = Math.max(SHC_OUT_W / W, SHC_OUT_H / H), sw = SHC_OUT_W / k, sh = SHC_OUT_H / k
  const cv = document.createElement('canvas'); cv.width = SHC_OUT_W; cv.height = SHC_OUT_H
  cv.getContext('2d').drawImage(img, (W - sw) / 2, (H - sh) / 2, sw, sh, 0, 0, SHC_OUT_W, SHC_OUT_H)
  return cv.toDataURL('image/jpeg', 0.88)
}

/* ---------- 本地上传视频：小的一发，大的按 16 MB 分片（同画布上传那条，服务端说从第几片续就听它的） ----------
   用 XHR 不用 fetch：要 upload.onprogress 一个字节一个字节地报。10-15 用户报的「点了一瞬间没反应、好几秒才出百分比」——
   原来 fetch 只能等一整片（16 MB）传完才报一次，小文件更是传完才报；再加上 0% 被当成「没在传」画不出来。
   应该选完文件当场出「上传中（0%）」、之后跟着字节走 */
function shcPost(url, body, type, onBytes) {
  return new Promise((ok, bad) => {
    const x = new XMLHttpRequest()
    x.open('POST', '/api' + url)
    x.setRequestHeader('content-type', type || 'application/octet-stream')
    if (onBytes) x.upload.onprogress = (e) => onBytes(e.loaded)
    x.onload = () => {
      let j = null
      try { j = JSON.parse(x.responseText) } catch (e) { j = null }
      if (x.status >= 200 && x.status < 300) return ok(j)
      const e = new Error((j && j.error) || ('上传失败（' + x.status + '）')); e.status = x.status; e.expect = j && j.expect; bad(e)
    }
    x.onerror = () => bad(new Error(((window.popT?window.popT("workflow:networkUploadFailed"):"网络断了，没传上去，再试一次"))))
    x.send(body)
  })
}
async function shcUpload(file, onP) {
  const CH = 16 * 1048576, pct = (n) => onP(Math.min(99, Math.floor(n / file.size * 100)))
  if (file.size <= CH) { const r = await shcPost('/uploads', file, file.type, pct); onP(100); return r }
  const id = crypto.randomUUID(), total = Math.ceil(file.size / CH)
  let i = 0, budget = total * 2 + 8
  while (i < total) {
    if (--budget < 0) throw new Error(((window.popT?window.popT("workflow:chunkMismatchRetry"):"分片上传一直对不上号，再试一次")))
    let r
    const done = i * CH
    try { r = await shcPost('/uploads/chunk?uploadId=' + id + '&index=' + i + '&total=' + total + '&chunk=' + CH, file.slice(done, Math.min(file.size, done + CH)), '', (n) => pct(done + n)) }
    catch (e) { if (e.status === 409 && typeof e.expect === 'number') { i = e.expect; continue } throw e }
    i++
    if (r && r.path) { onP(100); return r }
  }
  throw new Error(((window.popT?window.popT("workflow:noUploadResult"):"分片都发完了，服务端却没给出结果")))
}
async function shcLocalVideo(file) {
  const s = SHC
  if (file.size > 2048 * 1048576) return shcToast('视频最大 2 GB')
  s.uploading = 0; shcPaintUps()
  try {
    const r = await shcUpload(file, (p) => {
      if (SHC !== s || s.uploading === p) return
      s.uploading = p
      // 只改那一行字：整块重画会把旁边封面那张图也重载一遍（一闪一闪）
      const pg = document.querySelector('#shcVid .shc-pg')
      if (pg) pg.textContent = '上传中 ' + p + '%'; else shcPaintUps()
    })
    if (SHC !== s) return
    if (s.local) URL.revokeObjectURL(s.local.url)
    s.local = { path: r.path, url: URL.createObjectURL(file) }
    s.sel = [r.path]
  } catch (e) { shcToast(e.message) }
  s.uploading = null; shcPaintUps()
}

/* ---------- 选片器（「从画布选」）：页签 = 这部片里的来源，类型只开当前那一种，六列卡片，分页 ---------- */
let SHP = null
function shpOpen(kind) {
  const s = SHC, o = s.opt, frames = o.cuts.concat(o.videos)
  const tabs = kind === 'video'
    ? [['cut', '成片', o.cuts], ['video', '视频卡', o.videos]]
    : [['image', '画布图片', o.images], ['frame', '视频首帧', frames]]
  const max = kind === 'video' ? o.maxVideos : 1
  const tab = tabs.find((t) => t[2].length) || tabs[0]
  const sel = kind === 'video' ? s.sel.filter((p) => frames.some((x) => x.path === p)) : []
  SHP = { kind, tabs, tab: tab[0], page: 1, size: 15, sel, max }
  let d = document.getElementById('shpDlg')
  if (!d) {
    d = document.createElement('dialog'); d.id = 'shpDlg'; d.className = 'shp'; document.body.appendChild(d)
    d.addEventListener('click', shpClick); d.addEventListener('change', shpChange)
    d.addEventListener('pointerover', (e) => { const c = e.target.closest('.shp-card'); const v = c && c.querySelector('video'); if (v && !v.src) { v.src = v.dataset.src; v.classList.add('on') } if (v) v.play().catch(() => {}) })
    d.addEventListener('pointerout', (e) => { const c = e.target.closest('.shp-card'); const v = c && c.querySelector('video'); if (v && !c.contains(e.relatedTarget)) v.pause() })
  }
  shpRender()
  if (!d.open) d.showModal()
}
function shpItems() { return (SHP.tabs.find((t) => t[0] === SHP.tab) || SHP.tabs[0])[2] }
function shpRender() {
  const P = SHP, d = document.getElementById('shpDlg'), items = shpItems()
  const pages = Math.max(1, Math.ceil(items.length / P.size)); if (P.page > pages) P.page = pages
  const show = items.slice((P.page - 1) * P.size, P.page * P.size)
  const isV = P.kind === 'video' || P.tab === 'frame'
  const card = (x) => {
    const i = P.sel.indexOf(x.path)
    const th = isV ? shcMedia(x.path) + '?still=256' : shcMedia(x.path) + '?w=256'
    return '<div class="shp-card' + (i >= 0 ? ' on' : '') + '" data-shp="pick" data-p="' + shcEsc(x.path) + '" title="' + shcEsc(x.title) + '">' +
      '<img src="' + th + '" alt="" loading="lazy">' + (isV ? '<video muted loop playsinline preload="none" data-src="' + shcMedia(x.path) + '"></video>' : '') +
      '<div class="shp-top"><span class="shp-ck">' + (i >= 0 ? (P.max > 1 ? String(i + 1) : SHC_I.check) : '') + '</span></div>' +
      '<div class="shp-bot"><button class="shp-act" data-shp="view" data-p="' + shcEsc(x.path) + '" data-v="' + (isV ? 1 : '') + '" aria-label="放大看">' + SHC_I.zoom + '</button></div></div>'
  }
  const nums = []
  for (let n = 1; n <= pages; n++) if (n <= 5 || n === pages || Math.abs(n - P.page) <= 1) nums.push(n)
  let pg = '<button data-shp="pg" data-n="' + (P.page - 1) + '"' + (P.page <= 1 ? ' disabled' : '') + (" aria-label=\"" + (window.popH?window.popH("workflow:previous"):"上一页") + "\">") + SHC_I.prev + '</button>'
  nums.forEach((n, k) => { if (k && n - nums[k - 1] > 1) pg += '<span class="shp-dots">…</span>'; pg += '<button data-shp="pg" data-n="' + n + '"' + (n === P.page ? ' class="on"' : '') + '>' + n + '</button>' })
  pg += '<button data-shp="pg" data-n="' + (P.page + 1) + '"' + (P.page >= pages ? ' disabled' : '') + (" aria-label=\"" + (window.popH?window.popH("workflow:next"):"下一页") + "\">") + SHC_I.next + '</button>'
  const empty = P.kind === 'video' ? (P.tab === 'cut' ? '这部片里还没有成片。用剪辑卡拼一条，或者换到「视频卡」' : '这部片里还没有出好的视频')
    : (P.tab === 'image' ? '画布里没有图片。可以用视频首帧，或者本地上传一张' : '这部片里还没有视频，取不了首帧')
  d.innerHTML = '<div class="shp-h"><span>' + (P.kind === 'video' ? '选择视频' : '选择封面') + ("</span><button class=\"shp-x\" data-shp=\"close\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">") + SHC_I.x + '</button></div>' +
    '<div class="shp-line"></div>' +
    '<div class="shp-tabs"><span class="shp-tg">' + P.tabs.map((t) => '<button class="shp-tab' + (t[0] === P.tab ? ' on' : '') + '" data-shp="tab" data-k="' + t[0] + '">' + t[1] + '</button>').join('') + '</span>' +
      ("<span class=\"shp-cnt\">" + (window.popH?window.popH("workbench:selected"):"已选") + " <b>") + P.sel.length + '/' + P.max + '</b> ' + (P.kind === 'video' ? '条' : '张') + '</span></div>' +
    '<div class="shp-types">' + [['image', '图片'], ['video', '视频'], ['audio', '音频']].map((t) => {
      const on = t[0] === (P.kind === 'video' ? 'video' : 'image')
      return '<button class="shp-type' + (on ? ' on' : '') + '"' + (on ? '' : ' disabled') + '>' + t[1] + '</button>'
    }).join('') + '</div>' +
    '<div class="shp-body">' + (show.length ? '<div class="shp-grid">' + show.map(card).join('') + '</div>' : '<div class="shp-empty">' + empty + '</div>') + '</div>' +
    '<div class="shp-f"><span class="shp-pg">' + pg + '</span>' +
      '<select id="shpSize" aria-label="每页条数">' + [15, 30, 60].map((n) => '<option value="' + n + '"' + (n === P.size ? ' selected' : '') + '>' + n + '条/页</option>').join('') + '</select>' +
      '<span class="shp-jt">跳至<input id="shpJump" inputmode="numeric" aria-label="页码">页</span>' +
      ("<button class=\"shp-ok\" data-shp=\"ok\">" + (window.popH?window.popH("workflow:confirm"):"确定") + "</button></div>")
}
function shpClick(e) {
  const b = e.target.closest('[data-shp]'); if (!b || !SHP) return
  const P = SHP, k = b.dataset.shp
  if (k === 'close') return document.getElementById('shpDlg').close()
  if (k === 'tab') { P.tab = b.dataset.k; P.page = 1; if (P.kind === 'cover') P.sel = []; return shpRender() }
  if (k === 'pg') { P.page = Number(b.dataset.n) || 1; return shpRender() }
  if (k === 'view') {
    e.stopPropagation()
    let v = document.getElementById('shvDlg')
    if (!v) { v = document.createElement('dialog'); v.id = 'shvDlg'; v.className = 'shv'; v.addEventListener('click', () => { v.close(); v.innerHTML = '' }); document.body.appendChild(v) }
    v.innerHTML = b.dataset.v ? '<video controls autoplay playsinline src="' + shcMedia(b.dataset.p) + '"></video>' : '<img alt="" src="' + shcMedia(b.dataset.p) + '">'
    return v.showModal()
  }
  if (k === 'pick') {
    const p = b.dataset.p, i = P.sel.indexOf(p)
    if (i >= 0) P.sel.splice(i, 1)
    else if (P.max === 1) P.sel = [p]
    else if (P.sel.length >= P.max) return shcToast('最多选 ' + P.max + ' 条')
    else P.sel.push(p)
    return shpRender()
  }
  if (k === 'ok') {
    const s = SHC
    if (P.kind === 'video') { if (P.sel.length) { s.sel = P.sel.slice(); s.local = null } }
    else if (P.sel.length) { const p = P.sel[0]; if (P.tab === 'frame') shcFrame(p, true); else shcSetCover(shcCoverSrc(p), 'img:' + p, true) }
    document.getElementById('shpDlg').close()
    return shcPaintUps()
  }
}
function shpChange(e) {
  const P = SHP; if (!P) return
  if (e.target.id === 'shpSize') { P.size = Number(e.target.value) || 15; P.page = 1; shpRender() }
  if (e.target.id === 'shpJump') { const n = parseInt(e.target.value, 10); if (n > 0) { P.page = n; shpRender() } }
}

/* ---------- 弹窗里的点击 / 输入 ---------- */
function shcClick(e) {
  const b = e.target.closest('[data-shc]')
  if (!e.target.closest('.shc-um,.shc-dd') && !(b && (b.dataset.shc === 'up' || b.dataset.shc === 'sel'))) shcPopClose()
  if (!b || !SHC) return
  const s = SHC, k = b.dataset.shc
  if (k === 'close') return shcDlg().close()
  if (k === 'up') { e.stopPropagation(); if (s.uploading != null && b.dataset.k === 'video') return; const open = shcDlg().querySelector('.shc-um'); if (open && open.dataset.k === b.dataset.k) return shcPopClose(); shcUpMenu(b.dataset.k); shcDlg().querySelector('.shc-um').dataset.k = b.dataset.k; return }
  if (k === 'local') { shcPopClose(); return document.getElementById(b.dataset.k === 'video' ? 'shcVf' : 'shcCf').click() }
  if (k === 'lib') { shcPopClose(); return shpOpen(b.dataset.k) }
  if (k === 'sel') { if (b.disabled) return; const open = shcDlg().querySelector('.shc-dd'); if (open && open.dataset.k === b.dataset.k) return shcPopClose(); shcSelMenu(b.dataset.k); shcDlg().querySelector('.shc-dd').dataset.k = b.dataset.k; return }
  if (k === 'pick') {
    shcPopClose()
    if (b.dataset.k === 'act') {
      if (s.activity !== b.dataset.id) { s.activity = b.dataset.id; s.track = '' }
      if (s.activity) s.template = true
    } else s.track = b.dataset.id
    return shcPaintMeta()
  }
  if (k === 'tpl') { if (b.disabled) return; s.template = !s.template; return shcPaintMeta() }
  if (k === 'rules') { e.preventDefault(); return shcRules() }
  if (k === 'go') return shcSubmit()
}
function shcInput(e) {
  const s = SHC; if (!s) return
  if (e.target.id === 'shcTitle') s.title = e.target.value
  else if (e.target.id === 'shcLog') s.logline = e.target.value
  else if (e.target.id === 'shcSoc') s.social = e.target.value
}
function shcChange(e) {
  const s = SHC; if (!s) return
  if (e.target.id === 'shcAgree') s.agree = e.target.checked
  const f = e.target.files && e.target.files[0]
  if (!f) return
  if (e.target.id === 'shcVf') shcLocalVideo(f)
  if (e.target.id === 'shcCf') {
    if (f.size > 20 * 1048576) shcToast('图片最大 20 MB')
    else { const r = new FileReader(); r.onload = () => shcSetCover(String(r.result), 'upload', true); r.readAsDataURL(f) }
  }
  e.target.value = ''
}
/** 「发布须知」：发出去之后谁能看到什么、撤下意味着什么 —— 原来写在面板底下那一行，挪到这里 */
function shcRules() {
  let d = document.getElementById('shrDlg')
  if (!d) { d = document.createElement('dialog'); d.id = 'shrDlg'; d.className = 'shr'; document.body.appendChild(d); d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('button')) d.close() }) }
  d.innerHTML = '<h4>TV Show 发布须知</h4><ul>' +
    '<li>封面、作品名称、描述和所选视频会公开展示在 TV Show 首页。</li>' +
    '<li>打开「公开画布」，别人能预览并复制整张画布；关掉就只展示视频，不拷画布。</li>' +
    '<li>成员发布的作品要审核，通过后才上首页。</li>' +
    '<li>已上架的作品不能改；要换内容就先撤下，再发一条新的。</li>' +
    ("<li>撤下只是从 TV Show 拿掉，别人已经复制走的不受影响。</li></ul><button>" + (window.popH?window.popH("workbench:gotIt"):"知道了") + "</button>")
  d.showModal()
}

async function shcSubmit() {
  const s = SHC, a = shcAct(), ok = document.getElementById('shcGo')
  if (s.busy) return
  if (s.uploading != null) return shcToast('视频还在上传，等它传完')
  const miss = []
  if (!s.sel.length) miss.push('选视频')
  if (!s.cover) miss.push('选封面')
  if (!s.title.trim()) miss.push('写作品名称')
  if (!s.logline.trim()) miss.push('写作品描述')
  if (a && !s.track) miss.push('选参赛赛道')
  if (a && !s.social.trim()) miss.push('填社媒链接')
  if (!s.agree) miss.push('勾选同意发布须知')
  if (miss.length) return shcToast('还差：' + miss.join('、'))
  s.busy = true; ok.disabled = true; ok.textContent = '发布中…'
  try {
    const up = await api('/uploads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: shcExportCover(), filename: 'tvshow-cover.jpg' }) })
    const pre = s.args.prefill
    const adjusted = []
    if (s.args.adjust && pre) {
      if (s.coverTouched) adjusted.push('封面')
      const all = s.opt.cuts.concat(s.opt.videos)
      const nodesOf = (list) => list.join('|')
      if (nodesOf(s.sel.map((p) => (all.find((x) => x.path === p) || {}).nodeId)) !== nodesOf((pre.videos || []).map((v) => v.nodeId))) adjusted.push('视频')
      if (s.title.trim() !== (pre.title || '')) adjusted.push('标题')
      if ((s.logline || '').trim() !== (pre.logline || '')) adjusted.push('简介')
      if (s.template !== (pre.template !== false)) adjusted.push('模板')
    }
    const r = await api('/films/' + encodeURIComponent(s.args.filmId) + '/shares', {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': s.key },
      body: JSON.stringify({ videos: s.sel, cover: up.path, title: s.title, logline: s.logline, template: s.template, social: s.social.trim(),
        activity: s.activity, track: s.track, replaces: s.args.replaces || undefined, adjusted }),
    })
    s.done = r.share
    shcDone(r.share)
    if (typeof s.args.onDone === 'function') s.args.onDone(r.share)
  } catch (e) { shcToast(e.message) }
  s.busy = false
  if (ok.isConnected) { ok.disabled = false; ok.textContent = s.args.adjust ? ((window.popT?window.popT("workflow:approveAfterEdits"):"调整后通过")) : '发布并投稿' }
}

/**
 * 发布成功那一屏：弹窗不关，整块换成「已上架 / 已提交审核」+ 封面 + 下一步（10-15 用户：发布成功的状态不明显）。
 * 原来是关掉弹窗冒一条 toast，两秒就没了，人不确定发没发出去，就会再点一次 —— 那正是后台出现好几条的另一半原因。
 */
function shcDone(share) {
  const s = SHC, d = shcDlg(), up = share.status === 'approved'
  const t = s.args.adjust ? '调整好了，已经上架' : up ? (s.opt.onBehalf ? '代发成功，已经上架' : '发布成功，已经上架') : '已提交，等待审核'
  const tip = up ? '《' + share.title + '》现在出现在 TV Show 首页，所有人都能看到' + (share.template === false ? '。' : '，也能预览和复制画布。')
    : '《' + share.title + '》审核通过后会出现在 TV Show 首页。审核结果在首页 TV Show 的「我分享的」里看。'
  d.innerHTML = ("<div class=\"shc-ban\"></div><button class=\"shc-x\" data-shc=\"close\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">") + SHC_I.x + '</button>' +
    '<div class="shc-col"><div class="shc-ok" role="status">' +
      '<span class="shc-ok-i">' + SHC_I.check + '</span>' +
      '<p class="shc-ok-t">' + t + '</p><p class="shc-ok-d">' + shcEsc(tip) + '</p>' +
      (share.cover ? '<img class="shc-ok-cv" alt="" src="' + shcEsc(shcMedia(share.cover) + '?w=512') + '">' : '') +
      '<div class="shc-ok-b">' + (up ? '<a href="/detail/' + encodeURIComponent(share.id) + '" target="_blank" rel="noopener">去看看</a>' : '') +
        ("<button class=\"pri\" data-shc=\"close\">" + (window.popH?window.popH("workflow:complete"):"完成") + "</button></div>") +
    '</div></div>'
}
`
