import { BILLING_JS as USER_BILLING_JS } from './billing.ts'
import { FINANCE_JS } from './finance.ts'
const BILLING_JS = USER_BILLING_JS + FINANCE_JS
import { BOARD_CSS, BOARD_JS } from './board.ts'
import { SCRIPTV2_CSS, SCRIPTV2_JS } from './scriptv2.ts'
import { SCREENPLAY_CSS, SCREENPLAY_JS } from './screenplay.ts'
import { ACCOUNT_PANEL_CSS, ACCOUNT_PANEL_JS } from './account-panel.ts'
import { ADMIN_ACCOUNT_CSS, ADMIN_ACCOUNT_JS } from './admin-account.ts'
import { SHARE_COMPOSER_CSS, SHARE_COMPOSER_JS } from './share-composer.ts'
import { GEN_LOOK_CSS, GEN_LOOK_JS } from './gen-look.ts'
import { CANVAS_CSS as CANVAS_CORE_CSS, CANVAS_JS as CANVAS_CORE_JS } from './canvas.ts'
import { MD_LITE_JS } from './md-lite.ts'
import { SKILL_EDITOR_CSS, SKILL_EDITOR_JS } from './skill-editor.ts'
import { MASCOT_JS } from './mascot-js.ts'
import { IME_JS } from './ime.ts'
import { LIB_CSS, LIB_JS } from './library-js.ts'
import { PALETTE_CSS } from './theme.ts'
import { lean } from './lean.ts'
import { ONBOARDING_CSS, ONBOARDING_JS } from './onboarding.ts'

/**
 * 前端。整页就一个字符串，没有构建步骤 —— 改完刷新就生效。
 *
 * 三个视图，同一份数据：
 *   影片   —— 卡片墙，进哪部片
 *   画布   —— 节点图。节点和边本身就是数据，可以建、可以连、可以删。
 *             它在 canvas.ts 里，那东西自己就有六百行，塞进来这个文件没法看。
 *   分镜表 —— 一镜一行，同类信息同一列。
 *             连续性出问题几乎总是「某一列在某几行不一致」——
 *             光线跨镜漂移、角色换了件衣服、景别连着三镜都是特写。
 *             竖着扫一列就能看出来，这是表格相对画布唯一但决定性的优势。
 */

// 莎莎的脸（mascot-js.ts）排在最前：canvas.ts 里挂顶栏球和面板球的代码在初始化时就要用 window.PopMascot。
// 输入法判据（ime.ts）也在前面：它只挂两条 window 捕获监听、定义 imeKey，谁先谁后都不影响，放前面图个一眼看见
// md-lite（agtMd）和 Skill 编辑器原来长在 canvas.ts 里，10-02 挪出去给 /skill/create 整页共用，拼在画布脚本前面
// 资源库网格（library-js.ts，首页 /library 同一份）只往外挂 window.PopLib，画布里点开角色库才用，排在哪都行
const CANVAS_JS = IME_JS + MASCOT_JS + BILLING_JS + MD_LITE_JS + SKILL_EDITOR_JS + LIB_JS + ADMIN_ACCOUNT_JS + CANVAS_CORE_JS
const CANVAS_CSS = CANVAS_CORE_CSS + SKILL_EDITOR_CSS + LIB_CSS + ADMIN_ACCOUNT_CSS
const CSS = String.raw`
${ONBOARDING_CSS}
  /* 色板：中性灰打底，唯一的彩色是品牌色。
     我们原来那套是蓝调的（bg 0f1115 / accent 5b9dff，这两个数字这儿只是记账，别再当色值读），
     这一步就是把蓝调整片换掉。

     一个例外：--character/--location/--prop/--style 这四枚资产色不能也变成灰，
     它们的职责就是「一眼分清四类资产」。取的是 accent 那一族
     （blue/lime/amber/violet），保住了区分度。 */
${PALETTE_CSS}
  :root {
    --bg:var(--c141414);      /* 页面底，也是画布底，rgb(20,20,20) */
    --float:var(--c262626);   /* 浮层底：菜单、面板、工具条、卡片外框。
                          别叫它 --panel —— --panel 通常指 #212121（抽屉/侧栏），
                          同名不同值会让人静默换掉这一族的底色 */
    --line:var(--c363636);    /* 浮层描边，rgb(54,54,54) */
    --text:var(--cf7f7f7);    /* 主文字 */
    --dim:var(--c919191);     /* 次文字，rgb(145,145,145) */
    --accent:var(--c09caf5);  /* 全站唯一的彩色 */
    /* 品牌那一族四枚，不是一枚。值和推法在 theme.ts 那段注释里：
       -h 悬停 = 同色提亮（原来指到 --c5ddcff，那是换色相不是提亮）
       -a 按下 = 同色压暗（原来根本没有）
       -ic 品牌色**当图标/文字**用的那一支（原来也没有，商城图标就是这么暗下去的）
       -w 弱底 12% */
    --accent-h:var(--brand-h); --accent-a:var(--brand-a);
    --accent-ic:var(--brand-ic); --accent-w:var(--brand-w);
    --warn:var(--cf28a2e);
    --bad:var(--ce74c3c);
    --ok:var(--c2ecc71);
    --character:var(--c7b8fff); --location:var(--ca3e05a); --prop:var(--cf2a93a); --style:var(--cbfa5ff);
  }
  *{box-sizing:border-box}
  /* 页面滚动条也走同一套中性灰：10px 槽里只画 6px 拇指，轨道透明。
     浏览器默认的白条在深色页面上会像另一套控件。 */
  #members{scrollbar-width:thin;scrollbar-color:var(--cffffff66) transparent}
  #members::-webkit-scrollbar{width:10px;height:10px}
  #members::-webkit-scrollbar-track{background:transparent}
  #members::-webkit-scrollbar-thumb{background:var(--cffffff66);border:2px solid transparent;
    background-clip:padding-box;border-radius:9999px}
  #members::-webkit-scrollbar-thumb:hover{background:var(--cffffff66);background-clip:padding-box}
  /* 字体栈比我们原来那份多了 Inter 和 Noto Sans SC，
     并且把 system-ui 拿掉了 —— system-ui 在 Linux 上会解析成 Cantarell 之类，
     行高和字宽就对不上，量尺寸的时候差的那 1px 多半是从这儿来的 */
  /* 那两行 font-smoothing：我们全站原来一处都没写，计算值是 auto。
     **只在 macOS 上有效**（Windows / Linux 的 Chrome 里它是空操作）——
     而 macOS 上 auto 走亚像素渲染、antialiased 走灰度渲染，同一个字重前者肉眼就是粗一号。
     这就是「字偏粗」的第二条原因（第一条是卡片标题的 600，见 canvas.ts .n-h b）。 */
  /* 第三条原因，也是最要紧的那条：**栈里写了 Inter 却不发这个字面，等于这一项没写。**
     Windows 上前五项一个都不在（-apple-system / BlinkMacSystemFont 是 Mac 的别名，
     PingFang SC 是 Mac 自带，Inter 和 Noto Sans SC 得自己装），整段落空掉到 Microsoft YaHei ——
     连拉丁字母和数字都由 YaHei 画，而它的拉丁比正常无衬线明显更粗更宽。
     所以 @font-face 自己托管 Inter，任何机器上拉丁都落在 Inter 上。

     字体文件 48256 字节、SHA256 3100e775…，是 @fontsource-variable/inter 的 latin 子集。
     来处、许可、为什么不发汉字，全在 assets/fonts/README.md。

     **这条规则四份壳里各有一份**（本文件的主壳和登录页、home.ts、account.ts）——
     模板里不许插值（见文件头），所以只能抄四遍。改一处要改四处，
     scripts/check-fonts.ts 会把四份对一遍，漏改会出声。 */
  @font-face{font-family:Inter;font-style:normal;font-weight:100 900;font-display:swap;
    src:url("/assets/fonts/Inter-latin-variable.woff2") format("woff2");
    unicode-range:U+0-FF,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+2000-206F,U+2074,
      U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
  body{margin:0;background:var(--bg);color:var(--text);overflow:hidden;
    -webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;
    font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Inter","Noto Sans SC","Microsoft YaHei",sans-serif,"Apple Color Emoji","Segoe UI Emoji","Segoe UI Symbol"}
  /* 顶栏：
     nav 1600×**32** @top 16、padding 0 16、space-between；
     左右两组同高 32，**组内 padding 0**：子件也是 32，贴着组的边框排，
     上下各压住那 1px 边（子件 32 > 内容盒 30）。
     一个组就是一颗胶囊：底 rgba(38,38,38,.8)、圆角 **8**、1px rgb(54,54,54)。
     子件自己不带底，圆角 8，悬停才浮出来 —— 这是整条顶栏的语法，
     不是「每个按钮各画一个框」。

     nowrap 是必须的：header 是死高 48px，而 main 从 48px 起。
     一旦允许换行，第二行就压在影片墙上面（logline 长一点就会触发）。
     该让步的是那句 logline —— 下面 #meta 那条让它省略号截断 */
  /* 顶栏这两条**必须钉死在 body 的直接子元素上**（body > header，不是光秃秃的 header）。
     故事板那三块卡的标题也是 header 元素（文本 / 图片 / 视频），
     而 body.cvtop header 的特异度 0,1,2 比 .bd-p > header 的 0,1,1 高 ——
     裸选择器会把那三条标题一起变成 position:fixed / top:16 / 高 48 / pointer-events:none。
     .bd-p 上有 backdrop-filter，fixed 的包含块就是卡本身，
     于是标题浮在卡顶、列表从卡的第 1 像素起铺，第一条的标题正好被标题栏压住。 */
  body > header{position:relative;z-index:30;background:var(--float);border-bottom:1px solid var(--line);
    padding:0 16px;display:flex;gap:8px;align-items:center;flex-wrap:nowrap;height:48px;
    justify-content:space-between}
  h1{font-size:13px;margin:0;font-weight:400;white-space:nowrap;color:var(--cf7f7f7)}
  .dim{color:var(--dim);font-size:12.5px}
  .hg{display:flex;align-items:center;gap:8px;min-width:0}
  .hg.r{flex:none}
  .pill{display:flex;align-items:center;gap:4px;height:32px;padding:0;box-sizing:border-box;
    border:1px solid var(--c363636);border-radius:8px;background:var(--c262626cc);min-width:0}
  .pill > *{flex:none;height:32px}
  /* 片名和那句 logline 都收省略号：logline 一长，整条顶栏就被它顶出屏幕，
     而左组该是「这是哪一部片」，不是「这部片讲什么」 */
  .pill > h1,.pill > .dim{height:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;
    white-space:nowrap}
  .pill > .dim{max-width:220px}
  /* 组里的子件：透明底、圆角 8、悬停才有底。按钮全长这样。
     （原来这两条挂着 :not(.gold)，是给金色那颗「接入我的 AI」的渐变底让路。
       2026-08-28 那颗整颗撤走了，例外跟着一起去掉。） */
  .pill button,.pill select,.pill > a{background:transparent;border:0;border-radius:8px;
    color:var(--cf7f7f7);font-size:13px;padding:0 8px;height:32px;display:flex;align-items:center;gap:4px}
  .pill button:hover,.pill select:hover,.pill > a:hover{background:var(--cffffff1a);border-color:transparent}
  /* Wave emblem + quiet wordmark, based on the user's MiniMax style reference. */
  .pill .plogo{padding:0 8px;justify-content:center;gap:8px}
  .pl-mark{display:flex;align-items:center;gap:8px;width:108px;height:24px;color:var(--text);flex:none}
  .pl-mark .pl-emblem{width:30px;height:24px;display:block;flex:none;overflow:visible}
  .pl-orbit{transform-box:fill-box;transform-origin:center;animation:pl-orbit-breathe 4s ease-in-out infinite}
  .pl-orbit:nth-child(2){animation-delay:-.45s}.pl-orbit:nth-child(3){animation-delay:-.9s}
  .pl-word{font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:750;letter-spacing:-.55px;line-height:24px;white-space:nowrap}
  @keyframes pl-orbit-breathe{0%,100%{transform:scale(.94) rotate(-2deg)}50%{transform:scale(1) rotate(2deg)}}
  .pill .plogo .pl-ar{width:12px;height:12px;display:block;color:var(--c919191);transition:transform .2s}
  .plogo[aria-expanded="true"] .pl-ar{transform:rotate(180deg)}
  @media(prefers-reduced-motion:reduce){.pl-orbit{animation:none;transform:none}}
  .pill > h1.pl-nm{border-radius:8px;padding:0 6px;line-height:32px}
  .pill > h1.pl-ren{cursor:pointer}
  .pill > h1.pl-ren:hover{background:var(--cffffff1a)}
  .pill .pl-title{display:none;field-sizing:content;min-width:30px;max-width:100px;height:21px;padding:0 4px;border:0;border-bottom:1px dashed transparent;border-radius:0;background:transparent;color:var(--text);font-family:inherit;font-size:13px;font-weight:400;line-height:20px;outline:none;text-overflow:ellipsis;transition:border-color .15s}
  .pill .pl-title:hover,.pill .pl-title:focus{border-bottom-color:var(--c525252)}
  .pill .pl-title:disabled{opacity:.6;cursor:default;border-color:transparent}
  body.cvtop .pill > #title,body.cvtop .pill > #meta{display:none}
  body.cvtop .pill .pl-title{display:block}
  #cvBtn{min-width:92px;justify-content:space-between}
  #cvBtn[aria-expanded="true"]{background:var(--cffffff1a)}
  #cvNm{max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  :root.mob body.cvtop .pill .pl-title{display:none}
  /* 项目名和项目下拉之间那道 1×21 */
  .vsep{width:1px;height:21px;background:var(--c363636);flex:none}
  /*
    「只读」牌。管理员打开别人的工程时挂在片名后面，右边带一颗解锁。
    色借 .b-bad 那一对（--c4e1714 / --cffa49a）—— 全站「这一步有代价」都是这对，
    换一对新的等于多一种要记的红。
    高 22 是为了在 32 高的顶栏里居中还留得下 5px 上下气；
    不复用 .badge 是因为那一族是纯标签（display:inline-block、没有交互），
    这颗里面有按钮，得是 flex。
    ro- 前缀不能省，理由跟 cv- 一样（CLAUDE.md 裸类名撞车咬过六回）。
  */
  .ro-chip{display:flex;align-items:center;gap:6px;height:22px;padding:0 4px 0 8px;
    border-radius:4px;background:var(--c4e1714);color:var(--cffa49a);
    font-size:10.5px;white-space:nowrap;flex:none}
  /* 写成 .ro-chip button：顶栏有一条 .pill button{height:32px;padding:0 8px}，
     裸类名赢不了它（同 .cv-add 那段的教训） */
  .ro-chip button{height:18px;padding:0 6px;border-radius:3px;font-size:10.5px;
    background:var(--cffffff1a);border:0;color:var(--cffa49a);flex:none}
  .ro-chip button:hover{background:var(--cffffff29);border-color:transparent}
  /*
    画布下拉：
    浮层 214 宽、圆角 12、'#262626' 实色（没有半透明也没有 blur）、
    1px '#363636' 边、阴影 '0 4px 10px rgba(0,0,0,.1)' 很淡、z 400、内距 '8px 0'；
    行 196×28 圆角 8、内距 '4px 2px 4px 8px'、字 14/400、节距 36（高 + 8）。

    钮本身不写样式 —— '.pill button' 那条给的正好是
    110×32 / 圆角 8 / '0 8' / gap 4 / 13px。别再补一遍，补了就是两处数要同步。

    类名一律带 'cv-' 前缀。裸类名撞车这台机器上咬过六回，
    每回都是「以为祖先选择器圈住了」而没写的属性从全局漏进来（见 CLAUDE.md）。
  */
  .cv-wrap{position:relative;display:flex;align-items:center}
  /* z 是 300 不是 400：阶梯是下拉 300、二级浮层 400，
     头像面板 .apan 和画布上那几颗浮层都是 300，
     跟着它走才不会出现「同一排两颗下拉，一颗盖得住另一颗」。 */
  .cv-pop{position:absolute;top:38px;left:0;width:214px;padding:8px 0;border-radius:12px;
    background:var(--c262626cc);backdrop-filter:blur(16px);border:1px solid var(--c363636);box-shadow:0 4px 10px rgba(0,0,0,.1);z-index:300;display:none}
  .cv-pop.on{display:block}
  .cv-head{height:28px;display:flex;align-items:center;gap:8px;padding:0 8px 0 16px;color:var(--c919191);font-size:13px;font-weight:500}
  .cv-head .spacer{flex:1}
  .cv-pop .cv-add{width:24px;height:24px;flex:none;display:flex;align-items:center;justify-content:center;background:transparent;border:0;border-radius:8px;color:var(--text);padding:0}
  .cv-list{max-height:220px;overflow:auto;padding:0 8px;scrollbar-width:thin}
  .cv-row{position:relative;height:28px;margin-top:8px;padding:4px 2px 4px 8px;border-radius:8px;display:flex;align-items:center;gap:4px;color:var(--text);font-size:14px}
  .cv-row:hover{background:var(--cffffff1a)}
  .cv-pop .cv-select{flex:1;min-width:0;height:20px;padding:0 32px 0 0;border-radius:0;font-size:14px;text-align:left;background:transparent}
  .cv-nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .cv-row .cv-ok,.cv-pop .cv-more{position:absolute;right:2px;top:2px;width:24px;height:24px;display:flex;align-items:center;justify-content:center;padding:0;border-radius:8px}
  .cv-row .cv-ok{pointer-events:none}
  .cv-pop .cv-more{opacity:0;pointer-events:none;font-size:20px;color:var(--dim)}
  .cv-row:hover .cv-more,.cv-more:focus-visible,.cv-more[aria-expanded="true"]{opacity:1;pointer-events:auto}
  .cv-row:hover .cv-ok,.cv-row:focus-within .cv-ok,.cv-row:has(.cv-more[aria-expanded="true"]) .cv-ok{opacity:0}
  .cv-list::-webkit-scrollbar{width:3px}
  .cv-list::-webkit-scrollbar-thumb{background:var(--cffffff33);border-radius:4px}
  .cv-actions{position:fixed;width:180px;padding:4px;display:flex;flex-direction:column;gap:4px;background:var(--float);border:1px solid var(--line);border-radius:12px;box-shadow:0 4px 10px rgba(0,0,0,.1);z-index:400;backdrop-filter:blur(16px)}
  .cv-actions::before{content:"";height:0;flex:none}
  .cv-actions button{height:32px;padding:0 8px;border:0;border-radius:8px;text-align:left;background:transparent;color:var(--text);font-family:inherit;font-size:13px;font-weight:400;line-height:20px;cursor:pointer}
  .cv-actions button:hover{background:var(--cffffff1a)}
  .cv-actions button:disabled{opacity:.45;cursor:not-allowed}
  .cv-row input{flex:1;min-width:0;height:20px;background:transparent;border:1px solid var(--c525252);border-radius:4px;color:var(--text);font-size:14px;padding:0 4px;font-family:inherit}
  /*
    品牌标点开的那张菜单（回到主页 / 全部项目 ── 创建新项目 / 删除项目）。

    几何整套借 .cv-pop（同一条顶栏、同一类下拉，两张形状不同才是怪的）；
    分隔线把「去哪儿」和「对这个项目做什么」分成两组。
    类名一律 pl- 前缀，理由同 cv-（裸类名撞车咬过六回）。
  */
  .pl-wrap{position:relative;display:flex;align-items:center}
  .pl-pop{position:absolute;top:38px;left:0;width:214px;padding:8px 0;border-radius:12px;
    background:var(--c262626);border:1px solid var(--c363636);box-shadow:0 4px 10px rgba(0,0,0,.1);
    z-index:300;display:none}
  .pl-pop.on{display:block}
  /* 这条得写成 .pl-pop .pl-row：行是 button，长在 .pill 里面，
     裸类名 (0,1,0) 打不过 .pill button (0,1,1)，会被压回 32 高 + padding 0 8。
     跟 .cv-add 那处记的是同一笔账。 */
  .pl-pop .pl-row{width:196px;height:28px;margin:0 8px;padding:4px 2px 4px 8px;border-radius:8px;
    display:flex;align-items:center;gap:8px;cursor:pointer;color:var(--cfff);font-size:14px;
    background:transparent;border:0;font-family:inherit;text-align:left}
  .pl-pop .pl-row + .pl-row{margin-top:4px}
  .pl-pop .pl-row:hover{background:var(--cffffff1a);border-color:transparent}
  .pl-pop .pl-row svg{width:16px;height:16px;flex:none;color:var(--c919191)}
  .pl-pop .pl-hr{height:1px;background:var(--c363636);margin:8px 0}
  .spacer{flex:1}
  button{background:var(--c2a2a2a);color:var(--text);border:1px solid var(--line);border-radius:6px;
    padding:5px 11px;cursor:pointer;font-size:13px;font-family:inherit}
  button:hover{border-color:var(--accent)}
  button:disabled{opacity:.4;cursor:not-allowed}
  /* 主按钮跟侧栏那颗「＋ 新建项目」是同一族，悬停也走同一把梯子（home.ts 那段写了为什么）。
     它原来**没有自己的悬停**，落到上面那条通用 button:hover{border-color:var(--accent)} ——
     紫底上再描一圈紫边，等于按上去没反应；要的是「只变底色」。
     白层写字面 #fff 的理由同 home.ts：脚下这条渐变不跟主题翻。 */
  button.primary{background:linear-gradient(110deg,#7155f5,#b34be8 52%,#ff6b8f);border-color:#b34be8;color:#000;font-weight:600;
    box-shadow:inset 0 0 0 999px #ffffff00;transition:box-shadow .15s cubic-bezier(.4,0,.2,1)}
  button.primary:hover{box-shadow:inset 0 0 0 999px #ffffff1a}
  button.primary:active{box-shadow:inset 0 0 0 999px #ffffff3a}
  button.primary:disabled{box-shadow:inset 0 0 0 999px #ffffff00}
  select,input{background:var(--c2a2a2a);color:var(--text);border:1px solid var(--line);border-radius:6px;
    padding:5px 8px;font-family:inherit;font-size:13px}
  /* 页签和视图切换共用「深槽」那一套：
     槽底是 rgb(16,16,16) —— 比胶囊还暗，选中的那颗才浮起来到 rgb(54,54,54)。
     胶囊是「一组东西」，深槽是「几选一」，两种底色说的是两件事，别混。 */
  .tabs{display:flex;align-items:center;gap:4px;height:40px;padding:4px;box-sizing:border-box;
    background:var(--c101010);border:1px solid var(--c363636);border-radius:12px}
  /* 顶栏挤的时候（右栏 Agent 一开就挤）该让的是片名那一组 —— 它自己带省略号。
     不写死这两条的话，「项目 / 画布 / 成员」会被压成每字一行的两行竖排。

     几何在条上要**换成band 那一套**：条是 32 高的一条带子，
     而 .tabs 的底子（40 / padding 4 / 圆角 12 / 深槽 #101010）是老一版的数，
     摆进 32 的带子里会上下各鼓出 4px、颜色还比左右暗一档 —— 一眼就看得出是外来户。
     底子那套留给 #members 那条页签（它在页面里，不在带子里）。 */
  header .tabs{flex:none;height:32px;padding:0;border-radius:8px;background:var(--c262626cc)}
  .tabs button,.tabs a{border:0;background:transparent;padding:0 10px;height:32px;border-radius:8px;
    font-size:13px;color:var(--c919191);display:flex;align-items:center;text-decoration:none;
    flex:none;white-space:nowrap}
  .tabs button:hover,.tabs a:hover{background:var(--cffffff14);color:var(--cf7f7f7)}
  .tabs button.on{background:var(--c363636);color:var(--cf7f7f7)}
  /* 页签里那个待审数是独立的 flex 子件，字之间的空格会被吃掉，得自己让出来 */
  .tabs .warn{margin-left:4px}

  main{position:absolute;inset:48px 0 0 0}

  /* ── 画布视图：顶栏浮起来，不占布局
   *
   * nav：top:16、**高 32**、底透明、pointer-events:none（子件各自 auto），
   * 画布铺满整屏从 y=0 起，nav 只是浮在上面；transition 一条 top .18s ease-out（滚动时上下让位）。
   * 我们原来是 header 实底占 48 高、main 从 48 起 —— 同一块屏画布少 48 高，
   * 顶上还横着一条实底杠。
   *
   * 只在画布视图这么做：影片墙 / 分镜表 / 成员是正常文档流的页面，
   * 顶栏浮起来会盖住第一行内容。
   */
  body.cvtop > header{position:fixed;left:0;right:0;top:16px;height:32px;
    background:transparent;border-bottom:0;z-index:40;pointer-events:none;
    transition:top .18s ease-out}
  body.cvtop > header > *{pointer-events:auto}
  body.cvtop main{inset:0}
  /* 左侧面板开着的时候，logo / 片名 / 换片这一组归面板：
     同一件东西不会同时摆两个地方（面板头 92 里装的正是这三样）。
     顶栏浮起来之后这两处是**重叠**的，不是并排：面板从 y=0 起，
     导航钉在 y=16，片名那行正好压在面板的 logo 行上。
     所以左胶囊整个收起来，剩下的视图切换往右挪一个面板宽 ——
     16 + 280 = 296，落在画布的左上角。 */
  body.cvtop.lpOn header .hg:not(.r) > .pill{display:none}
  body.cvtop.lpOn header .hg:not(.r){margin-left:var(--lp)}
  /* 右栏 Agent 抽屉开着的时候同理，只是这一组不能收起来（退出、分享都在里面），
     所以整组往左让一个抽屉宽。顶栏是 z-index:40、抽屉是 22 ——
     不让位的话它们会浮在抽屉上面，看着像两层东西糊在一起（第一版就是这样）。 */
  body.cvtop.rpOn header .hg.r{margin-right:var(--ap)}
  /* 抽屉开着的时候这颗药丸**消失** ——
     顶栏是主动换内容，不是被盖住。而且它开着的时候本来也没用：再点一次是收起，
     收起那颗就在抽屉自己的头上。
     药丸自己：88.63×32、内缩 12、gap 8、字 13/500 纯白（比旁边几颗重一档、白一档），
     图标是双气泡。
     **20 不是 24**：图标阶梯只有 12 / 14 / 16 / 20，没有 24。
     同一排别的几颗是 .tb svg 14 / .tp svg 16，这颗写 24 就占掉 32 高条子的 75%，
     旁边全是 stroke-width 1.4 的线性图，它一颗实色填充又大一圈 —— 「腻」先是尺寸的账。
     20 是那张表里的「强调图标」档，比邻居大，但还在表上。 */
  #agtBtn{padding:0 12px;gap:8px;font-weight:500;color:var(--cfff)}
  #agtBtn svg{width:20px;height:20px;display:block}
  /* 莎莎的脸在顶栏的坑位。**和面板里同一个 36**（用户 2026-09-23：两处大小要一致）：
     svg 的视框 316 里球径只占 200，36 的 svg 画出来的球是 23px，装在 32 高的药丸里刚好 ——
     所以坑位比药丸高 4，上下各出 2，靠负 margin 收回、overflow 不裁。
     球飞进面板时这格留空（.away），飞回来再填上 */
  #agtBtn .agt-face{width:36px;height:36px;display:block;flex:none;margin:-2px 0 -2px -8px;transition:opacity .2s}
  #agtBtn .agt-face.away{opacity:0}
  #agtBtn{overflow:visible}
  /* .tp svg 那条 16×16 是给图标钮的；球的 svg 要吃满自己的坑位，否则 36 的坑里画的是 16 */
  #agtBtn .agt-face svg{width:36px;height:36px}
  /* 「消失」不是啪一下，是**两层各动各的**：
     外面那层壳 overflow:hidden、max-width 200→0 / 250ms ease；
     里面的按钮自己 translateX(100%) + opacity 0，也是 250ms ease。
     壳在收窄、按钮在往右滑出去，右边那几颗跟着滑回来填上。
     所以这里得真有一层壳（.agtw）——**不能把 max-width 写在按钮自己身上**：
     那样左右各 12 的内缩撑着，缩到 24 就停了，得再去收 padding 和边框，
     文字是被挤扁的，不是被裁掉的。
     **反过来不倒放**：关抽屉时药丸瞬间出现。
     这个不对称靠过渡只写在 .rpOn 这一态上 —— 撤掉这一态时没有过渡可依，自然瞬现。
     margin-left 那一下顶的是卸载：壳收完之后连带 flex 的 gap 8 也该没了；
     我们摘不掉壳（还要瞬现回来），就在第 250ms 整把这 8 抵掉。 */
  .agtw{flex:none;overflow:hidden;max-width:200px;display:flex}
  body.rpOn .agtw{max-width:0;margin-left:-8px;
    transition:max-width .25s ease,margin-left 0s linear .25s}
  body.rpOn #agtBtn{opacity:0;transform:translateX(100%);pointer-events:none;
    transition:transform .25s ease,opacity .25s ease}

  /* ── 手机档：画布顶栏收成两颗
   *
   * 393 屏上的 nav 里**只剩两件**：logo 和画布名。
   * 连桌面上那个「项目名称」都收了，右边那一组除了 Agent 也全收（见下）。
   *
   * 为什么非收不可：393 屏去掉左右各 16 只剩 361，
   * 而左组 130 + 页签 156 + Agent 88 + 两道 gap 16 = 390，**放不下**。
   * 顶栏是 nowrap 死高 32 的浮条，放不下的结果是右边那几颗被挤出屏幕。
   *
   * 只作用在画布这一屏（body.cvtop）：别的屏顶栏是正常文档流。
   *
   * 走了之后还回不回得去：logo 本身是 <a href="/">，点它回首页。
   */
  :root.mob body.cvtop header .pill > h1,
  :root.mob body.cvtop header .pill > .dim,
  :root.mob body.cvtop header .pill > .vsep,
  :root.mob body.cvtop header .hg:not(.r) > .vpair,
  :root.mob body.cvtop > header > .tabs{display:none}
  /*
   * 右组：**除了 Agent 全收**。
   *
   * 用户 2026-08-29 明说的「我希望 agent 在手机上我们要保留」。
   */
  :root.mob body.cvtop header .hg.r > *:not(.agtw){display:none}
  /* 抽屉在手机上铺满整屏，于是那条「右组往左让一个抽屉宽」的规则会把 Agent 药丸
     整个推出左边缘。手机上抽屉一开药丸本来就该消失（.agtw 那段），不需要再让位 */
  :root.mob body.cvtop.rpOn header .hg.r{margin-right:0}
  /*
   * 画布**以外**那几屏（影片 / 成员）的顶栏在手机上是溢出的：
   * 393 宽的视口里 scrollWidth 483，右组从 x=230 排到 483 ——
   * 头像整颗落在 x=451，**在屏幕外面**，于是这一页上根本点不开账号面板。
   * 这就是「窄屏进不去 /account」的另一半（另一半在 home.ts 的抽屉里）。
   *
   * 收哪两颗：手机的项目页顶栏只留 ☰ + logo + 点数三件，
   * **不要新建按钮、不要第二颗充值**：
   *   ＋新建影片 —— 影片墙第一格本来就是「＋ 新建影片」卡（22,152,349×232），
   *                 收掉顶栏这颗不会让人建不了片。
   *   充值那颗   —— 和点数那颗同一个落点，手机上留一颗就够（跟 home.ts
   *                 那条「右边只留余额」是同一个判法）。
   * 收完右组剩 点数 75 + 头像 32，排在页签之后放得下，头像回到屏幕里。
   */
  :root.mob body:not(.cvtop) header .hg.r > #newFilm,
  :root.mob body:not(.cvtop) header .hg.r > #topShop{display:none}
  /* 左边同理：影片名和「10 部影片」那行小字在 393 上压着页签印
     （左组的盒子被挤到 32 宽，字照旧溢出来）。手机的项目页顶栏左边
     只留 logo，**不要工程名** ——
     画布屏那条规则本来就是这么收的，这儿只是把同一条铺到别的屏。 */
  :root.mob body:not(.cvtop) header .pill > h1,
  :root.mob body:not(.cvtop) header .pill > .dim{display:none}
  .view{position:absolute;inset:0;display:none}
  .view.on{display:block}

  /* 资产类型的色点和角标：画布、表格、检视面板都在用 */
  .kind{width:7px;height:7px;border-radius:50%;flex:none}
  .k-character{background:var(--character)} .k-location{background:var(--location)}
  .k-prop{background:var(--prop)} .k-style{background:var(--style)}
  .badge{flex:none;display:inline-block;padding:0 5px;border-radius:4px;font-size:10.5px;
    margin-left:4px;white-space:nowrap;overflow:visible}
  .b-run{background:var(--accent-w);color:var(--accent-ic)} .b-bad{background:var(--c4e1714);color:var(--cffa49a)}
  .b-ok{background:var(--c0c4327);color:var(--ca6f4c5)}

  /* ---------------------------------------------------------- 画布（canvas.ts） */
${CANVAS_CSS}
${BOARD_CSS}
${SCRIPTV2_CSS}
${SCREENPLAY_CSS}
${ACCOUNT_PANEL_CSS}
${SHARE_COMPOSER_CSS}
${GEN_LOOK_CSS}

  /* ---------------------------------------------------------- 影片墙 */
  #films,#assets,#members{position:absolute;inset:0;overflow:auto;padding:22px}
  /*
   * 这条 table 现在只剩 #llmDetail 那张流水表在用 —— 成员那张 2026-09-02 改成了卡片。
   * 用户指着这一屏说「这页没有卡片风格化式设计，文字也没有居中对齐，或者说项目风格排布，
   * 控件也是」。原来这儿的注释写的是「列不多，不做卡片」，那句判断只考虑了「横向比」，
   * 没考虑这一屏跟同一个管理台里的模型那一屏并排时长得完全不像一个产品。
   * **卡片 + 网格保住了横向比**（九列还在同一行、列宽由 grid 统一，比 table 对得更齐），
   * 所以那条理由不再成立。
   */
  #members table{border-collapse:collapse;font-size:13px;max-width:1180px;margin:0 auto}
  #members th{text-align:center;font-weight:500;color:var(--dim);font-size:11.5px;
    padding:0 14px 8px 0;white-space:nowrap}
  #members td{padding:11px 14px 11px 0;border-top:1px solid var(--line);white-space:nowrap}
  #members .star{color:var(--accent)}
  /* ---- 成员卡。类名一律 mb- 前缀（这个文件里裸类名撞车已经六回了，两个字符别省） ----
   *
   * 九栏由一份 grid-template-columns 同时定死表头和每张卡，所以列是真对齐的
   * （table 靠内容撑，两屏之间对不上）。模板由 JS 现算并写在 style 上：
   * 列可以拖着换位置，宽度得跟着走。
   */
  #members button{transition:background-color .15s var(--ease,cubic-bezier(.4,0,.2,1))} #members button:active{background:var(--cffffff1f)} @media(prefers-reduced-motion:reduce){#members button{transition:none}}
  #members .mb-top{display:flex;align-items:center;justify-content:center;gap:10px;
    margin:0 auto 14px;flex-wrap:wrap}
  #members .mb-top select{height:32px;border:1px solid var(--line);border-radius:8px;padding:0 12px;background:var(--bg);color:var(--text);font:inherit}
  #members .acts a{display:inline-flex;align-items:center;justify-content:center;min-height:32px;padding:0 12px;border:1px solid var(--line);border-radius:8px;color:var(--text);text-decoration:none;transition:background-color .15s cubic-bezier(.4,0,.2,1)}
  #members .acts a:hover{background:var(--cffffff0d)}
  #members .ap-toolbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 16px}
  #members .ap-toolbar strong{font-size:14px;font-weight:500;margin-right:auto}
  #members .ap-toolbar button,#members .ap-toolbar input{height:32px;min-height:32px;padding:0 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--text);font:inherit;font-size:13px;box-sizing:border-box}
  #members .ap-toolbar button:hover{background:var(--cffffff0d)}
  #members .ap-toolbar input{width:240px;max-width:100%}
  #members .mb-q{width:220px;text-align:center}
  /* 三颗控件对齐成同一条：高度写死 30，圆角跟卡的 10 靠一档（8），别一颗 6 一颗 10 */
  #members .mb-top input,#members .mb-top button{
    height:30px;border-radius:8px}
  #members .mb-q:focus{border-color:var(--accent);outline:none}
  #members .mb-sort{position:relative;height:30px}
  #members .mb-sort-btn{min-width:164px;display:flex;align-items:center;justify-content:space-between;gap:12px}
  #members .mb-sort-btn .mb-chev{width:12px;color:var(--dim);transition:transform .15s cubic-bezier(.4,0,.2,1)}
  #members .mb-sort-btn[aria-expanded="true"] .mb-chev{transform:rotate(180deg)}
  #members .mb-sort-pop{position:absolute;z-index:300;top:38px;left:0;width:196px;padding:8px 0;
    border:1px solid var(--c363636);border-radius:12px;background:var(--c262626);
    box-shadow:0 4px 10px rgba(0,0,0,.25),0 2px 4px rgba(0,0,0,.3);display:none}
  #members .mb-sort-pop{opacity:0;transition:opacity .15s cubic-bezier(.4,0,.2,1),display .15s allow-discrete}
  #members .mb-sort-pop.on{display:block;opacity:1}
  @starting-style{#members .mb-sort-pop.on{opacity:0}}
  #members .pm-pop,#members .pm-join-pop,#members .ag-pop,#members .ag-gpop{animation:admin-menu-enter .15s cubic-bezier(.4,0,.2,1)}
  #members .mb-sort-opt,#members .pm-join-row,#members .ag-gop{transition:background-color .2s cubic-bezier(.4,0,.2,1)}
  @keyframes admin-menu-enter{from{opacity:0}to{opacity:1}}
  @media(prefers-reduced-motion:reduce){#members .mb-sort-pop{transition:none}#members .pm-pop,#members .pm-join-pop,#members .ag-pop,#members .ag-gpop{animation:none}}
  #members .mb-sort-opt{width:180px;height:28px;margin:0 8px 8px;padding:4px 2px 4px 8px;
    display:flex;align-items:center;gap:8px;border:0;border-radius:8px;background:transparent;
    color:var(--text);font-size:13px;text-align:left}
  #members .mb-sort-opt:last-child{margin-bottom:0}
  #members .mb-sort-opt:hover{background:var(--cffffff1a);border-color:transparent}
  #members .mb-sort-opt .mb-ok{width:16px;margin-left:auto;color:var(--text)}
  #members .mb-top .mb-dir{width:28px;padding:5px 0;text-align:center;line-height:1}
  /* 没选排序栏时那颗方向键没意义 —— 灰掉，别让人点了没反应还以为坏了 */
  #members .mb-dir:disabled{opacity:.35;cursor:default}
  #members .mb-dir:disabled:hover{border-color:var(--line)}
  /* 表头：跟卡同一套列宽，不给底、不给边，只是一行淡字。指上去才露出可拖的样子 */
  #members .mb-hd{display:grid;align-items:center;gap:0 10px;padding:0 12px 8px;
    font-size:11.5px;color:var(--dim)}
  #members .mb-h{text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
    padding:3px 4px;border-radius:6px;cursor:grab;user-select:none;touch-action:none;
    transition:transform .2s cubic-bezier(.4,0,.2,1),background .12s cubic-bezier(.4,0,.2,1),
      color .12s cubic-bezier(.4,0,.2,1)}
  #members .mb-h:hover{background:var(--c1f1f1f);color:var(--text)}
  #members .mb-h.on{color:var(--accent)}
  /* 抓在手里的那一栏：抬起来、不跟别人做补间（transform 每帧写）。
     投影**照抄 .mdl-drag 那个值**，不另起一个 —— 同一个管理台里「抓在手里」只该有一种样子，
     差一档没人说得出为什么差 */
  #members .mb-h.mb-drag{cursor:grabbing;background:var(--float);color:var(--text);
    box-shadow:0 10px 28px rgba(0,0,0,.5);transition:box-shadow .15s cubic-bezier(.4,0,.2,1),
      background .15s cubic-bezier(.4,0,.2,1),color .15s cubic-bezier(.4,0,.2,1)}
  #members .mb-ls{display:block}
  /* 定高一行（10-13）：每格单行，细节在 title —— 原来名字 / 余额 / 中转几格折成两三行，行高 48–90 不等 */
  #members .mb-r{display:grid;align-items:center;gap:0 10px;padding:0 12px;height:48px;box-sizing:border-box;
    background:var(--c171717);border:1px solid transparent;border-radius:10px;margin:0 0 6px;
    font-size:13px;transition:background .15s cubic-bezier(.4,0,.2,1),
      border-color .15s cubic-bezier(.4,0,.2,1)}
  #members .mb-r:hover{background:var(--c1f1f1f)}
  /* 每一格居中 —— 用户点名要的。名字那格的头像和字作为一组一起居中 */
  #members .mb-c{text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
  #members .mb-c>span{display:inline-flex;align-items:center;gap:8px;vertical-align:middle;
    max-width:100%;overflow:hidden;text-overflow:ellipsis}
  #members .mb-c img{width:22px;height:22px;border-radius:50%;flex:none}
  /* 姓名与分组分行，分组不再参与姓名行的宽度分配 */
  #members .mb-c .mb-nm{min-width:0;flex:0 1 auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:20px;padding:4px 2px;color:var(--text)}
  /* 备注名：跟在名字后面同一行的灰字，挤不下先省略它；没写的那颗 ✎ 平时不显形（同模型页「默认」胶囊的做法） */
  #members .mb-rmk{background:none;border:0;padding:0;font-size:11.5px;line-height:18px;color:var(--dim);
    cursor:pointer;white-space:nowrap;flex:0 2 auto;max-width:100%;min-width:0;overflow:hidden;text-overflow:ellipsis}
  #members .mb-rmk:hover{color:var(--text)}
  #members .mb-rmk.add{flex:none;width:18px;font-size:12px;opacity:0;transition:opacity .12s cubic-bezier(.4,0,.2,1)}
  #members .mb-r:hover .mb-rmk.add{opacity:1}
  #members .mb-identity{width:100%;justify-content:center}
  #members .mb-identity .star{flex:none}
  #members .mb-acct{flex:0 3 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:var(--c6b6b6b)}
  #members .mb-gds{display:inline-flex;gap:3px;flex:none}
  #members .mb-gds i{width:6px;height:6px;border-radius:50%}
  /* 提醒那格的小胶囊：中性灰，到日限 / 失败多这两档用琥珀字（同 .stuck 那个色） */
  #members .mb-tag{display:inline-block;height:20px;line-height:20px;padding:0 8px;margin:0 2px;border-radius:9999px;font-style:normal;font-size:11.5px;background:var(--cffffff14);color:var(--text)}
  #members .mb-tag.hot{color:var(--ce0a233)}
  #members .mb-c button{font-size:12.5px;padding:3px 10px}
  #members .mb-none{color:var(--dim);font-size:13px;padding:24px 0;text-align:center}
  /* ── 分组与权限（pm- 前缀）。裸类名撞车这是第八次防，别省这三个字符 ─────────── */
  /* 分组栏和选中操作栏共用一个 32px 坑位。点成员时只原位换内容，名单不再上下跳。 */
  #members .pm-stage{position:relative;height:32px;margin:0 0 10px}
  #members .pm-bar{display:flex;align-items:center;gap:8px;height:32px;overflow-x:auto;overflow-y:hidden;
    white-space:nowrap;scrollbar-width:none}
  #members .pm-bar::-webkit-scrollbar{display:none}
  #members .pm-item{--pm-c:#a8a8a8;--pm-bg:#ffffff1a;--pm-bd:#ffffff33;display:inline-flex;align-items:center;
    height:32px;flex:none;border:1px solid var(--pm-bd);border-radius:9999px;background:var(--pm-bg);overflow:hidden}
  #members .pm-item.on{box-shadow:inset 0 0 0 1px var(--accent)}
  #members .pm-g{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 8px 0 10px;
    border:0;border-radius:9999px;background:transparent;font-size:12.5px;color:var(--text);
    cursor:pointer;user-select:none}
  #members .pm-g:hover{background:var(--cffffff14);border-color:transparent}
  #members .pm-more{width:28px;height:30px;padding:0;border:0;border-left:1px solid var(--pm-bd);
    border-radius:0;background:transparent;color:var(--dim);font-size:15px;line-height:1}
  #members .pm-more:hover{background:var(--cffffff14);color:var(--text);border-color:var(--pm-bd)}
  #members .pm-dot{width:10px;height:10px;border-radius:50%;flex:none;background:var(--c525252)}
  #members .pm-n{color:var(--dim);font-size:11.5px}
  #members .pm-new{height:32px;padding:0 12px;border-radius:8px;font-size:12.5px;flex:none}
  /* 选中条和上面的分组条严格等高，不增删任何布局高度。 */
  #members .pm-sel{display:flex;align-items:center;gap:4px;height:32px;padding:0 4px 0 10px;
    width:fit-content;max-width:100%;border:1px solid var(--line);border-radius:8px;
    background:var(--c262626);font-size:12.5px}
  #members .pm-sel b{color:var(--accent)}
  #members .pm-sel .pm-sel-act{height:30px;padding:0 9px;border:0;background:transparent;border-radius:8px}
  #members .pm-sel .pm-sel-act:hover{background:var(--cffffff14);border-color:transparent}
  #members .pm-sel .pm-cancel{margin-left:auto;color:var(--dim)}
  #members .pm-join{position:relative;height:30px}
  #members .pm-join-pop{position:absolute;z-index:300;top:38px;left:0;width:240px;max-height:280px;
    overflow-y:auto;scrollbar-width:none;padding:6px;border:1px solid var(--line);border-radius:12px;
    background:var(--c262626f2);box-shadow:0 4px 10px rgba(0,0,0,.25),0 2px 4px rgba(0,0,0,.3);
    backdrop-filter:blur(16px)}
  #members .pm-join-pop::-webkit-scrollbar{width:0}
  #members .pm-join-row{display:flex;align-items:center;gap:8px;width:100%;height:32px;padding:0 8px;
    border:0;border-radius:8px;background:transparent;text-align:left;color:var(--text)}
  #members .pm-join-row:hover{background:var(--cffffff1a);border-color:transparent}
  #members .pm-join-row .pm-n{margin-left:auto}
  #members .pm-join-cut{height:1px;margin:6px 8px;background:var(--line)}
  /* 行的选中态与组色。组名用带底色的标签露出来，不再只靠左侧 3px。 */
  #members .mb-r.pm-on{border-color:var(--accent);background:var(--c1f1f1f)}
  #members .mb-r{position:relative}
  #members .pm-label{display:inline-flex;align-items:center;max-width:72px;height:18px;padding:0 6px;
    border:1px solid var(--pm-bd);border-radius:9999px;background:var(--pm-bg);color:var(--pm-c);
    font-size:10.5px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none}
  #members .pm-label.pm-plus{max-width:none;color:var(--dim);background:var(--cffffff0d);border-color:var(--line)}
  /* 建组 / 改组共用贴附面板，覆盖在表头上方，不再把整张名单往下推。 */
  #members .pm-pop{position:absolute;z-index:300;top:40px;left:0;width:344px;padding:12px;
    border:1px solid var(--line);border-radius:16px;background:var(--c262626f2);
    box-shadow:0 4px 10px rgba(0,0,0,.25),0 2px 4px rgba(0,0,0,.3);backdrop-filter:blur(32px)}
  #members .pm-pop-head{display:flex;align-items:center;height:28px;margin:0 0 8px;font-size:13px;font-weight:500}
  #members .pm-pop-head button{width:28px;height:28px;margin-left:auto;padding:0;border:0;background:transparent}
  #members .pm-pop-head button:hover{background:var(--cffffff14);border-color:transparent}
  #members .pm-name-row{display:flex;align-items:center;gap:8px}
  #members .pm-name-row input{height:32px;min-width:0;flex:1;border-radius:8px}
  #members .pm-name-row button{height:32px;border-radius:8px}
  #members .pm-color-title{margin:12px 0 8px;color:var(--dim);font-size:11px}
  #members .pm-colors{display:flex;align-items:center;gap:8px}
  #members .pm-color{width:28px;height:28px;padding:0;border:1px solid transparent;border-radius:8px;
    background:var(--pm-c);opacity:.72}
  #members .pm-color:hover{border-color:transparent;opacity:1}
  #members .pm-color.on{border-color:transparent;opacity:1;box-shadow:inset 0 0 0 2px var(--text)}
  #members .pm-pop-foot{display:flex;align-items:center;gap:8px;margin-top:12px}
  #members .pm-pop-foot .pm-grow{flex:1;color:var(--dim);font-size:11px}
  #members .pm-pop-foot button{height:32px;border-radius:8px}
  #members .pm-pop-foot .pm-danger{color:var(--bad);border-color:transparent;background:transparent}
  /* 框选那个方框。fixed 定位，跟着滚动条走不歪 */
  #members .pm-band{position:fixed;z-index:60;border:1px solid var(--accent);
    background:rgba(45,124,255,.12);pointer-events:none;border-radius:4px}
  /* 权限页 */
  #members .pm-row{display:flex;align-items:center;gap:10px;padding:11px 12px;margin:0 0 6px;
    background:var(--c171717);border:1px solid transparent;border-radius:10px;font-size:13px;
    transition:background .15s cubic-bezier(.4,0,.2,1)}
  #members .pm-row:hover{background:var(--c1f1f1f)}
  #members .pm-row img{width:26px;height:26px;border-radius:50%;flex:none}
  #members .pm-who{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #members .pm-badge{font-size:11.5px;color:var(--dim)}
  #members .pm-badge.on{color:var(--accent)}
  /* 「设为隐藏」。默认压得比「发权限」低一档 —— 它是例外手段，不该抢主动作的位置；
     标上之后才变亮，因为那时它是这一行最要紧的信息 */
  #members .pm-hide{font-size:11.5px;opacity:.6}
  #members .pm-hide:hover{opacity:1}
  #members .pm-hide.on{opacity:1;color:var(--accent);border-color:var(--accent)}
  /* 「设为认证」。同上压低一档；标上之后是金色，跟模型页那颗宝石同一个色 ——
     两处说的是同一件事，一眼要对得上（#ffc65d） */
  #members .pm-crt{font-size:11.5px;opacity:.6}
  #members .pm-crt:hover{opacity:1}
  #members .pm-crt.on{opacity:1;color:#ffc65d;border-color:#ffc65d66}
  #members .pm-panel{margin:0 0 10px;padding:12px;border:1px solid var(--accent);
    border-radius:10px;background:var(--c171717);font-size:12.5px}
  #members .pm-ck{display:inline-flex;align-items:center;gap:6px;margin:0 14px 8px 0;cursor:pointer}
  #members .pm-hd{color:var(--dim);font-size:11.5px;margin:0 0 8px}
  #members .pm-ids{max-height:190px;overflow:auto;margin:8px 0 0;padding:8px;
    border:1px solid var(--line);border-radius:8px}
  /* 卡在「有资产、没影片」的人要一眼看得出来 —— 这一屏就是为他做的 */
  #members .stuck{color:var(--ce0a233)}
  #members .zero{color:var(--c525252)}
  #members .hint{max-width:760px;margin:20px auto 0;color:var(--dim);font-size:13px;line-height:1.8}
  /*
   * 管理台是**居中的一栏**，不是贴着左沿铺。1500 宽的屏上贴左的话，
   * 右边一半永远空着，人的视线要一直斜着往左上角够 —— 用户指着截图说的就是这件事。
   * 栏宽 1180 是成员表那张最宽的表定的（#members table 那条），比它窄的块各自再居中。
   */
  /* 滚动容器覆盖两侧留白，1180px 内容宽度由内边距保持，避免右侧滚轮失效。 */
  #members{overflow:hidden;padding:22px 0 0}
  #members .mb-col{width:100%;margin:0;height:100%;min-height:0;display:flex;flex-direction:column}
  #members .admin-nav{flex:none;width:min(1180px,calc(100% - 44px));margin:0 auto;overflow-x:auto;overflow-y:hidden;padding-bottom:18px;scrollbar-width:thin}
  /* 后台的页签换的是整块内容，按规范 §5.11 用下划线型（2026-10-12；原来是深槽，那是「换看法」用的）：
     h40、未选 --dim、选中 --text + 底部 2px 品牌色、悬停只变字色 */
  #members .admin-nav .tabs{margin:0 auto;width:100%;height:auto;padding:0;gap:4px;background:transparent;border:0;border-bottom:1px solid var(--cffffff14);border-radius:0}
  /* 页签多了就一起变窄、不往右溢出：10-19 加「人像库」后 12 颗要 1292 宽、行只有 1180，末尾的「权限」被挤到滚动区外，
     超管以为权限页没了（10-21）。104 是原宽，最窄 80（四个字 + 两边留白刚好） */
  #members .admin-nav .tabs button{box-sizing:border-box;display:inline-flex;width:104px;min-width:80px;flex:0 1 104px;justify-content:center;align-items:center;text-align:center;height:40px;padding:0 12px;border-radius:0;background:transparent;color:var(--dim);font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:color .15s,box-shadow .2s}
  html[lang="en"] #members .admin-nav .tabs button{width:max-content;min-width:104px;flex:0 0 auto}
  #members .admin-nav .tabs button:hover{background:transparent;color:var(--text)}
  #members .admin-nav .tabs button.on{background:transparent;color:var(--text);box-shadow:inset 0 -2px 0 var(--accent)}
  #members #adminTabContent{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable;padding:0 max(22px,calc((100% - 1180px)/2)) 16px;box-sizing:border-box}
  /* 管理台的标签条用深槽（几选一，见 .tabs 那段），宽度贴着内容，不占满一行 */
  #members .tabs{width:max-content;margin:0 auto 18px}
  /* 待审那个数：管理台的标签条上一处，顶栏「成员」页签上一处，同一个颜色 */
  .warn{color:var(--warn)}
  /* 审核队列。一行一份投稿：封面 / 名字作者 / 状态 / 按钮 */
  #members .q{display:flex;flex-direction:column;gap:8px;max-width:1180px}
  #members .qr{display:flex;align-items:center;gap:12px;background:var(--float);
    border:1px solid var(--line);border-radius:10px;padding:10px 12px}
  #members .qr>img,#members .qr>.ph{width:72px;height:41px;border-radius:6px;flex:none;
    object-fit:contain;background:var(--c171717)}
  #members .qr>.ph{display:flex;align-items:center;justify-content:center;color:var(--c525252);font-size:11px}
  #members .qr .qt{flex:1;min-width:0}
  #members .qr .qt>div{margin-top:3px}
  #members .qr .acts{display:flex;gap:6px;flex:none}
  #members .empty{color:var(--dim);font-size:13px;padding:28px 0}
  /* ---- 工程页（2026-10-12）。类名一律 af- 前缀。表格照规范 §5.8、分页 §5.9、右栏 §2.5（400 宽、头 52、底 #212121） ---- */
  #members .af-wrap{display:flex;align-items:flex-start;gap:16px}
  #members .af-main{flex:1;min-width:0}
  #members .af-bar{display:flex;align-items:center;gap:8px;margin:0 0 12px;flex-wrap:wrap}
  #members .af-q{height:32px;width:260px;box-sizing:border-box;border:0;border-radius:8px;background:var(--c2a2a2a);color:var(--text);font-size:13px;padding:0 12px;outline:none}
  #members .af-q::placeholder{color:var(--c6b6b6b)}
  #members .af-btn{height:32px;padding:0 12px;border:0;border-radius:8px;background:var(--c2a2a2a);color:var(--text);font-size:13px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;transition:background-color .15s}
  #members .af-btn:hover{background:var(--c363636)}
  #members .af-btn.af-ghost{background:transparent;color:var(--dim)}
  #members .af-btn.af-ghost:hover{background:var(--cffffff14);color:var(--text)}
  #members .af-own{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 4px 0 12px;border-radius:9999px;background:var(--cffffff1a);font-size:13px;box-sizing:border-box}
  /* 关闭钮：画出来的 12 叉 + flex 居中。原来是字符 ✕ 又没清内距，叉落在钮的右下角（10-12 用户截图） */
  #members .af-own button{width:20px;height:20px;min-height:0;padding:0;margin:0;flex:none;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:9999px;background:transparent;color:var(--dim);cursor:pointer}
  #members .af-own button svg{display:block;flex:none}
  #members .af-own button:hover{background:var(--cffffff14);color:var(--text)}
  #members .af-gap{flex:1}
  #members .af-fresh{font-size:12px;color:var(--c6b6b6b)}
  #members .af-chips{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}
  #members .af-chip{height:28px;padding:0 12px;white-space:nowrap;border:0;border-radius:9999px;background:transparent;color:var(--dim);font-size:13px;cursor:pointer;transition:background-color .15s,color .15s}
  #members .af-chip:hover{background:var(--cffffff0f);color:var(--text)}
  #members .af-chip.on{background:var(--cffffff1a);color:var(--text)}
  #members .af-chip b{font-weight:400;margin-left:4px;font-variant-numeric:tabular-nums}
  #members .af-tb{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;table-layout:fixed}
  #members .af-tb th{height:36px;padding:0 12px;text-align:left;font-size:12px;font-weight:400;color:var(--dim);position:sticky;top:0;z-index:1;background:var(--bg);border-bottom:1px solid var(--cffffff14);white-space:nowrap;user-select:none}
  html[lang="en"] #members .af-tb th{white-space:normal;line-height:1.35}
  @media(max-width:760px){
    html[lang="en"] #members .pm-row{flex-wrap:wrap}
    html[lang="en"] #members .pm-who{flex-basis:calc(100% - 46px)}
  }
  #members .af-tb th[data-af-sort]{cursor:pointer}
  #members .af-tb th[data-af-sort]:hover,#members .af-tb th.on{color:var(--text)}
  #members .af-tb th i{font-style:normal;margin-left:4px}
  /* 全局 td 是 vertical-align:top + 上下边线，这里两样都要显式改掉（10-12 用户截图：行里的字和封面贴着上沿） */
  #members .af-tb td{height:40px;padding:0 12px;border:0;vertical-align:middle;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  /* 悬停 / 选中是圆角 8 的底板（首尾两格各圆两角），行间不画分隔线 —— 直线会在圆角那儿戳出尖角（10-12 用户判尖角不合规范） */
  #members .af-tb tr.af-r{cursor:pointer}
  #members .af-tb tr.af-r td{transition:background-color .2s}
  #members .af-tb tr.af-r td:first-child{border-radius:8px 0 0 8px;position:relative}
  #members .af-tb tr.af-r td:last-child{border-radius:0 8px 8px 0}
  #members .af-tb tr.af-r:hover td{background:var(--cffffff0f)}
  #members .af-tb tr.af-r.on td{background:var(--cffffff26)}
  #members .af-tb tr.af-r.on td:first-child::before{content:'';position:absolute;left:0;top:10px;bottom:10px;width:2px;border-radius:2px;background:var(--accent)}
  #members .af-num{text-align:right!important;font-variant-numeric:tabular-nums}
  #members .af-name{display:flex;align-items:center;gap:8px;min-width:0}
  #members .af-name span{overflow:hidden;text-overflow:ellipsis}
  #members .af-thumb{width:43px;height:24px;border-radius:6px;object-fit:cover;background:var(--c171717);flex:none;display:block}
  #members .af-live{display:inline-flex;align-items:center;gap:6px;color:var(--accent)}
  #members .af-live i{width:6px;height:6px;border-radius:50%;background:var(--accent);animation:af-pulse 1.6s ease-in-out infinite}
  @keyframes af-pulse{0%,100%{opacity:1}50%{opacity:.35}}
  #members .af-faint{color:var(--c6b6b6b)}
  #members .af-sub{color:var(--dim)}
  #members .af-open{height:28px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--dim);font-size:12px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
  #members .af-open:hover{background:var(--cffffff14);color:var(--text)}
  #members .af-pg{display:flex;justify-content:center;gap:4px;margin:12px 0 4px}
  #members .af-pg button{min-width:28px;height:28px;padding:0 6px;border:0;border-radius:8px;background:transparent;color:var(--dim);font-size:13px;cursor:pointer;font-variant-numeric:tabular-nums}
  #members .af-pg button:hover{background:var(--cffffff1a);color:var(--text)}
  #members .af-pg button.on{background:var(--c363636);color:var(--text)}
  #members .af-pg button:disabled{opacity:.4;cursor:default;background:transparent}
  #members .af-pg span{min-width:20px;text-align:center;color:var(--c6b6b6b);line-height:28px}
  #members .af-dr{flex:none;width:400px;box-sizing:border-box;background:var(--c212121);border-radius:12px;position:sticky;top:0;max-height:calc(100vh - 160px);overflow:auto;animation:af-in .25s ease}
  @keyframes af-in{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:none}}
  #members .af-drh{height:52px;display:flex;align-items:center;gap:8px;padding:0 8px 0 16px;border-bottom:1px solid var(--cffffff14)}
  #members .af-drh b{flex:1;min-width:0;font-size:14px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #members .af-x{width:32px;height:32px;padding:0;flex:none;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:8px;background:transparent;color:var(--dim);cursor:pointer}
  #members .af-x svg{display:block;flex:none}
  #members .af-x:hover{background:var(--cffffff14);color:var(--text)}
  #members .af-sec{padding:12px 16px;border-bottom:1px solid var(--cffffff14)}
  #members .af-sec:last-child{border-bottom:0}
  #members .af-sec h4{margin:0 0 8px;font-size:12px;font-weight:400;color:var(--dim)}
  #members .af-kv{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 8px;font-size:13px}
  #members .af-kv>div>span{display:block;font-size:12px;color:var(--c6b6b6b);margin-bottom:2px}
  #members .af-kv div b{font-weight:400;font-variant-numeric:tabular-nums}
  #members .af-li{display:flex;align-items:center;gap:8px;min-height:28px;font-size:13px}
  #members .af-li>span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #members .af-li time{flex:none;color:var(--c6b6b6b);font-size:12px;font-variant-numeric:tabular-nums}
  #members .af-acts{display:flex;gap:8px;padding:12px 16px}
  #members .af-gbar{margin:0 0 10px}
  #members .af-h4b{margin-top:12px!important}
  #members .af-fail{cursor:pointer;border-radius:6px;margin:0 -6px;padding:0 6px;transition:background-color .15s}
  #members .af-fail:hover{background:var(--cffffff0f)}
  #members .af-hot{color:var(--ce0a233)}
  /* 失败数可点（10-14）：长得还是一个数，悬停才露出能点；浮窗挂在 body 上，所以那几条不进 #members 作用域，靠 af- 前缀圈住 */
  #members .af-failn{height:24px;min-width:24px;padding:0 6px;margin-right:-6px;border:0;border-radius:6px;background:transparent;color:var(--text);font:inherit;font-variant-numeric:tabular-nums;cursor:pointer;transition:background-color .15s}
  #members .af-failn.af-hot{color:var(--ce0a233)}
  #members .af-failn:hover,#members .af-failn[aria-expanded=true]{background:var(--cffffff14)}
  .fc-pop.af-pop{border-radius:16px;padding:12px;min-width:200px}
  .af-pop .af-ph{display:flex;justify-content:space-between;gap:16px;margin:0 0 6px;font-size:12px;color:var(--dim)}
  .af-pop .af-ph b{font-weight:400;color:var(--text);font-variant-numeric:tabular-nums}
  .af-pop .af-pk{display:flex;justify-content:space-between;gap:16px;padding:6px 0 2px;border-top:1px solid var(--cffffff14);font-size:13px;line-height:20px}
  .af-pop .af-pk b{font-weight:500;font-variant-numeric:tabular-nums}
  .af-pop .af-pr{display:flex;justify-content:space-between;gap:16px;padding-left:12px;font-size:12px;line-height:20px;color:var(--dim);font-variant-numeric:tabular-nums}
  #members .af-gdot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:1px}
  #members .af-gsub{display:block;font-style:normal;font-size:12px;color:var(--dim);margin-top:2px;white-space:normal}
  /* 手机宽：表格横向滚（同财务那几张表），详情栏改成顶栏以下整屏一张 */
  @media(max-width:760px){#members .af-main{overflow-x:auto}#members .af-tb{min-width:840px}#members .af-q{width:100%}#members .af-dr{position:fixed;left:0;right:0;top:48px;bottom:0;z-index:40;width:auto;max-height:none;border-radius:12px 12px 0 0;border-top:1px solid var(--cffffff14)}}
  /* ---- 模型配置。一张卡一个模型：抓住上下拖，中间起昵称写描述，右边价钱、默认、开关 ----
     类名一律 mdl- 前缀。这个文件里裸类名撞车已经六回了，两个字符别省。 */
  #members .mdl-seg{display:flex;gap:2px;width:max-content;margin:0 auto 8px;
    padding:2px;background:var(--c171717);border-radius:8px}
  #members .mdl-seg button{border:0;background:transparent;color:var(--dim);
    font-size:12.5px;padding:5px 16px;border-radius:6px;cursor:pointer}
  #members .mdl-seg button.on{background:var(--float);color:var(--text)}
  #members .mdl-ls{max-width:880px;margin:0 auto}
  /*
   * 一张卡。五栏：抓手 / 正文 / 价 / 默认 / 开关，只有正文那栏会伸。
   * 上一版这儿是一条条带上边框的行，挪位置靠左边一对 ⌃⌄ —— 用户看了一眼就否了：
   * 「一点 ios 高端的感觉都没有」。要抓得住就得先长得像块能抓的东西，所以做成卡。
   * touch-action:none 是给触屏的：不掐掉，指头一往下就变成滚页面，拖不动。
   */
  #members .mdl-r{position:relative;display:grid;
    grid-template-columns:10px minmax(0,1fr) auto auto 36px;
    align-items:center;gap:0 12px;padding:9px 12px 9px 10px;
    background:var(--c171717);border:1px solid transparent;border-radius:10px;
    margin:0 0 6px;cursor:grab;user-select:none;touch-action:none;
    transition:transform .2s cubic-bezier(.4,0,.2,1),
      box-shadow .15s cubic-bezier(.4,0,.2,1),
      border-color .15s cubic-bezier(.4,0,.2,1),
      background .15s cubic-bezier(.4,0,.2,1)}
  #members .mdl-r:hover{background:var(--c1f1f1f)}
  /*
   * 抓在手里：抬起来（放大 + 投影）、不跟着别人做补间（transform 由 JS 每帧写）。
   * 别人让路走的是上面那条 .2s transform —— 拖的那张必须把它关掉，
   * 否则手指到哪儿它慢半拍才到，手感立刻散。
   */
  #members .mdl-r.mdl-drag{z-index:3;cursor:grabbing;background:var(--float);
    border-color:var(--c525252);box-shadow:0 10px 28px rgba(0,0,0,.5);
    transition:box-shadow .15s cubic-bezier(.4,0,.2,1),
      border-color .15s cubic-bezier(.4,0,.2,1),
      background .15s cubic-bezier(.4,0,.2,1)}
  /* 抓手：两列三行的点阵，CSS 画的不是字符 —— ⠿ 这种字要碰运气看装了什么字体 */
  #members .mdl-gr{width:10px;height:16px;color:var(--c525252);opacity:0;align-self:start;margin-top:2px;
    background-image:radial-gradient(currentColor .9px,transparent 1.1px);
    background-size:5px 5px;background-position:0 1px;
    transition:opacity .12s cubic-bezier(.4,0,.2,1)}
  #members .mdl-r:hover .mdl-gr,#members .mdl-r.mdl-drag .mdl-gr{opacity:1}
  /* 停用的整卡压暗，但**不隐藏也不划掉** —— 后台就是唯一能把它打开的地方 */
  #members .mdl-r.off .mdl-b,#members .mdl-r.off .mdl-c{opacity:.42}
  #members .mdl-b{min-width:0}
  /* 名字、渠道、真身同一行 —— 单开一行的时候每行 89px 高，二十五个模型要滚三屏 */
  #members .mdl-hd{display:flex;align-items:center;gap:7px;min-width:0}
  #members .mdl-n{font-size:13.5px;color:var(--text);outline:0;border-radius:4px;
    padding:1px 4px;margin-left:-4px;min-height:20px;line-height:18px;
    cursor:text;user-select:text;white-space:nowrap}
  /* **宽度贴着字走。** 它是块级的，占满整条就等于卡的下半截全是输入框 ——
     那块地方按下去只会进光标，抓不动卡。min-width 是给空描述留的下手处 */
  #members .mdl-d{font-size:12px;color:var(--dim);outline:0;border-radius:4px;
    padding:0 4px;margin:1px 0 0 -4px;min-height:17px;line-height:17px;
    width:fit-content;min-width:170px;max-width:100%;
    cursor:text;user-select:text}
  #members .mdl-n:hover,#members .mdl-d:hover{background:var(--c1f1f1f)}
  #members .mdl-n:focus,#members .mdl-d:focus{background:var(--c171717)}
  /*
   * 空备注格里**常驻**显示卡上那行灰字的现值（data-ph 由服务端的 spec 填）。
   * 原来这条是 :hover 才出，占位文案是通用的「加一句描述」—— 那时候常驻确实是废话，
   * 二十五张挂同一句。换成每张自己的那行之后它有信息量了，而且这一格本来就占着位，
   * 常驻不改变任何一张卡的高度。悬停/聚焦时提亮一档，好和真写过的字分开。
   */
  #members .mdl-d:empty:before{content:attr(data-ph);color:var(--c363636)}
  #members .mdl-r:hover .mdl-d:empty:before,#members .mdl-d:focus:empty:before{
    color:var(--c525252)}
  /*
   * 渠道尾缀。**常驻，不跟着 hover 走** —— 同名的两三条只能靠它分：
   * 「Seedance 2」有三条（渠道C 45 点 / 官方 140 点 / 渠道I 分辨率拆开卖），
   * 藏起来就等于三张一模一样的卡，改名停用全凭猜。
   * label 里自己写了渠道的（MiniMax H3 官方 · 768P）不再标一遍，判据照 canvas 的 modelName。
   *
   * 长相走「分类色族」的 blue：字 --c7b8fff 全亮、底同色 10%，
   * 几何是「小角标」那一档（h16、r4、10px、内距 0 6）—— 和旁边那颗青色角标是同一族的兄弟，
   * 只差色相：青说「这条有点特别」，蓝说「这条是谁家的」。原来是描边灰字（--dim 配 --line），
   * 用户 2026-09-22 指着说太暗；分类色不参与交互态，所以悬停不变色。
   * 三处清单共一份数（canvas.ts 的 .m-ch / .a-ch），改一处要一起改。
   */
  #members .mdl-ch{flex:none;box-sizing:border-box;height:16px;padding:0 6px;border-radius:4px;
    background:var(--c7b8fff1a);color:var(--c7b8fff);
    font-size:10px;font-weight:500;line-height:16px;white-space:nowrap}
  /*
   * 这三颗**只有这一屏能配**，画布那两处清单只负责画（canvas.ts 的 markChips）。
   *
   * 角标那颗的数：10px/700/大写、r4、内距 2/6、
   * 字 rgb(93,220,255)、底 rgba(60,181,204,.25)。三处共一份数，改一处要一起改。
   */
  #members .mdl-tg{flex:none;box-sizing:border-box;padding:1px 6px;border-radius:4px;
    background:rgba(60,181,204,.25);color:#5ddcff;
    font-size:10px;font-weight:700;line-height:13px;text-transform:uppercase}
  /* 两颗都是能写的。空的时候不显形（位置照占、指上去才亮），同旁边那颗「默认」——
     .mdl-au 是「有值、或者推断得出值」，那两种常驻。
     （名字里那三个字符不能省：裸的 .au 是画布上的音频节点，第七次撞车就是这么来的） */
  #members .mdl-ed{outline:0;cursor:text;user-select:text;white-space:nowrap;min-width:20px}
  #members .mdl-ed:empty:before{content:attr(data-ph);color:var(--c363636)}
  #members .mdl-ed:not(.mdl-au){opacity:0;transition:opacity .12s cubic-bezier(.4,0,.2,1)}
  #members .mdl-r:hover .mdl-ed:not(.mdl-au),#members .mdl-ed:focus{opacity:1}
  #members .mdl-ch:focus{background:var(--c7b8fff59)}
  #members .mdl-tg:empty:before{color:#5ddcff99}
  #members .mdl-ch:empty:before{color:var(--c7b8fff)}
  /* 会员宝石 = 「仅认证用户可用」。灭着的时候只在悬停时露一个轮廓，亮着常驻金色
     （14×14、rgb(255,198,93)，同一份规格）。超管之外画出来的那颗是 span，按不动 */
  #members .mdl-gem{flex:none;width:16px;height:16px;padding:0;border:0;background:transparent;
    display:flex;align-items:center;justify-content:center;cursor:pointer;
    opacity:0;transition:opacity .12s cubic-bezier(.4,0,.2,1)}
  #members .mdl-gem svg{width:14px;height:14px;fill:var(--c525252)}
  #members .mdl-r:hover .mdl-gem{opacity:1}
  #members .mdl-gem.on{opacity:1}
  #members .mdl-gem.on svg{fill:#ffc65d}
  #members span.mdl-gem{cursor:default}
  /* 真身：网关那个 id。平时不显示，指上去才出来 —— 起了昵称之后这是唯一的对照口 */
  #members .mdl-i{font-size:11px;color:var(--c525252);flex:0 1 auto;min-width:0;
    opacity:0;transition:opacity .12s cubic-bezier(.4,0,.2,1);
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
    font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  #members .mdl-r:hover .mdl-i{opacity:1}
  /*
   * 右边这三格**跟名字那一行对齐，不跟卡居中**。描述那一行是常驻的（写没写都占位，
   * 不占位就会「一悬停整张卡长高、底下二十几张跟着跳」），于是不写描述的卡里
   * 名字在上半截、价钱在正中，差 9px —— 二十五张里有二十四张是这个样子，看着就是没对齐。
   * 一律 align-self:start 顶到第一行，再各自在 20px 高（= 名字那行的高）里居中。
   */
  #members .mdl-c{font-size:12px;color:var(--dim);white-space:nowrap;min-width:86px;
    align-self:start;height:20px;display:flex;align-items:center;justify-content:flex-end}
  #members .mdl-df{display:flex;gap:4px;align-self:start;height:20px;align-items:center;min-width:44px;justify-content:flex-end}
  #members .mdl-p{border:1px solid var(--line);background:transparent;color:var(--c525252);
    font-size:11px;padding:3px 9px;border-radius:999px;cursor:pointer;white-space:nowrap}
  /* 没当默认的那颗平时不显形（位置照占，指上去才亮）—— 不然二十五行摆五十颗灰胶囊 */
  #members .mdl-p{opacity:0;transition:opacity .12s cubic-bezier(.4,0,.2,1),
    color .15s cubic-bezier(.4,0,.2,1),border-color .15s cubic-bezier(.4,0,.2,1)}
  #members .mdl-p.on{opacity:1;cursor:default}
  #members .mdl-r:hover .mdl-p{opacity:1}
  #members .mdl-p:hover{color:var(--dim)}
  #members .mdl-p.on{border-color:var(--accent);color:var(--accent)}
  /* 「AI」那颗可以取消（没配 = 跟「默认」走），亮着也给手型；清晰度下拉照胶囊的样子画 */
  #members .mdl-pa.on{cursor:pointer}
  #members .mdl-ar{font-size:11px;height:20px;padding:0 4px;border:1px solid var(--accent);border-radius:999px;
    background:transparent;color:var(--accent);cursor:pointer}
  /* 开关照 iOS 的比例（轨 1.7:1、钮内缩 2），缩到这一行的高度 */
  #members .mdl-sw{position:relative;width:36px;height:21px;border-radius:999px;border:0;align-self:start;
    background:var(--c525252);cursor:pointer;padding:0;transition:background .15s cubic-bezier(.4,0,.2,1)}
  #members .mdl-sw:after{content:"";position:absolute;top:2px;left:2px;width:17px;height:17px;
    border-radius:50%;background:#fff;transition:transform .15s cubic-bezier(.4,0,.2,1)}
  #members .mdl-sw.on{background:var(--accent)}
  #members .mdl-sw.on:after{transform:translateX(15px)}
  /* 上游删掉的 id，库里还留着一张皮。给一颗清理，不给编 */
  #members .mdl-gone{max-width:880px;margin:20px auto 0;font-size:12px;color:var(--dim);line-height:2}
  #members .mdl-gone button{font-size:11px;padding:2px 8px;margin-left:8px}
  /* ---- 画布工具。**卡、抓手、角标、开关一律沿用上面那套 mdl-** ——
     用户要的就是「模型页那种卡片式」，另画一套只会画歪，而且两套会各自漂。
     这儿只加它自己多出来的两样：竖线那颗、右边那行标记。
     卡列表顶上原来还有一条「条的预览」（把条上的按钮缩小排一横排）和一段三行的说明，
     2026-09-22 用户说多余、字多，整块删了 —— 每张卡上的 title 本来就把三态、角标、
     名字说明各自讲了一遍，说明段里唯一别处没有的「上下拖 = 改先后」挪进了抓手的 title。
     新名字一律 cvt- 前缀（这个文件里裸类名撞车已经七回了）。 */
  /* 比模型那张少一格：条上不存在「默认工具」这回事。耗点那一格是 2026-09-16 补的 */
  #members .mdl-r.cvt-r{grid-template-columns:10px minmax(0,1fr) auto auto 36px}
  /* ---- 耗点那一格。三档一排小钮 + 一个数字框，窄，因为主角是名字那一栏。 */
  #members .cvt-p{display:flex;align-items:center;gap:6px;align-self:start;height:20px}
  #members .cvt-pm{display:flex;border:1px solid var(--line);border-radius:6px;overflow:hidden}
  #members .cvt-pm button{height:20px;padding:0 6px;border:0;background:transparent;
    color:var(--c525252);font-size:11px;line-height:20px;cursor:pointer;
    transition:background .12s cubic-bezier(.4,0,.2,1),color .12s cubic-bezier(.4,0,.2,1)}
  #members .cvt-pm button:hover{color:var(--text)}
  #members .cvt-pm button.on{background:var(--accent);color:var(--c0c0c0)}
  /* 数字框。按上游那一档没有数可填，收掉而不是画灰 —— 画灰的空框看着像坏了 */
  #members .cvt-pv{width:58px;height:20px;padding:0 6px;border:1px solid var(--line);border-radius:6px;
    background:var(--c1f1f1f);color:var(--text);font-size:11px;text-align:right}
  #members .cvt-pv:focus{outline:0;border-color:var(--accent)}
  /* 本机干活那几颗印一句话。灰到跟「待开发」一档 —— 它不是配置，是一句交代 */
  #members .cvt-pl{font-size:11px;color:var(--c525252);white-space:nowrap}
  #members .mdl-r.off .cvt-p{opacity:.42}
  /* 只有图标的那几颗名字改不动（条上根本不印它），把手型和悬停底色收掉，别装成能写 */
  #members .mdl-n.cvt-ro{cursor:inherit}
  #members .mdl-n.cvt-ro:hover{background:transparent}
  /* 「前面画一条竖线」。三态：跟名册（淡，悬停才出）/ 明确画（主色）/ 明确不画（划掉）。
     为什么要三态见 db 那张表上的注释 —— 「没配过」和「配成不画」混在一起，
     名册哪天改了默认就会把所有者配过的那份悄悄顶掉 */
  #members .cvt-sp{flex:none;width:14px;height:16px;padding:0;border:0;background:transparent;
    color:var(--c525252);font-size:13px;line-height:16px;cursor:pointer;
    opacity:0;transition:opacity .12s cubic-bezier(.4,0,.2,1),color .15s cubic-bezier(.4,0,.2,1)}
  #members .mdl-r:hover .cvt-sp{opacity:1}
  #members .cvt-sp.on{opacity:1;color:var(--accent)}
  #members .cvt-sp.no{opacity:1;color:var(--bad);text-decoration:line-through}
  /* 右边那行标记（图标 / 待开发）。跟 mdl-c 一样顶到第一行，别跟着卡居中 */
  #members .cvt-m{font-size:11px;color:var(--c525252);white-space:nowrap;align-self:start;
    height:20px;display:flex;align-items:center;justify-content:flex-end;min-width:52px}
  #members .mdl-r.off .cvt-m{opacity:.42}
  /*
   * 说明那一行的占位符在这一屏**要看得见**（模型页那条是 #363636，几乎看不出来）。
   * 不是审美，是两屏的默认状态不一样：模型卡的描述天生有内容（点/秒、时长、分辨率），
   * 占位符是个罕见的空态；工具卡的说明**默认全是占位符** —— 所有者一句都没写过的时候
   * 三十一颗全是空的，照 #363636 画出来就是三十一张白卡，谁是哪颗全看名字猜。
   * 提到 #525252（= 模型页悬停时那一档），比写过的那句（--dim）暗一档，仍分得开。
   */
  #members .cvt-r .mdl-d:empty:before{color:var(--c525252)}
  /* ---- 官方风格库（仅超管）。左边先扫封面，右边再编辑；风格的第一身份是视觉，
     不压成普通后台表格里的 22px 小头像。 */
  #members .osc-top{max-width:1040px;margin:0 auto 12px;display:flex;align-items:center;gap:10px}
  #members .osc-top .osc-note{flex:1;color:var(--dim);font-size:12px;line-height:1.7}
  #members .osc-new{height:32px;padding:0 13px;border-radius:8px;border:0;background:var(--accent);
    color:var(--c0c0c0);font-size:12.5px;font-weight:500}
  #members .osc-wrap{max-width:1040px;margin:0 auto;display:grid;grid-template-columns:minmax(0,1fr) 370px;
    gap:16px;align-items:start}
  #members .osc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(164px,1fr));gap:10px;
    align-content:start;min-width:0}
  #members .osc-card{position:relative;min-width:0;padding:0;overflow:hidden;text-align:left;color:var(--text);
    border:1px solid var(--line);border-radius:12px;background:var(--c212121);cursor:pointer;
    transition:background-color .15s cubic-bezier(.4,0,.2,1),border-color .15s cubic-bezier(.4,0,.2,1)}
  #members .osc-card:hover{background:var(--cffffff0f);border-color:var(--c525252)}
  #members .osc-card.on{border-color:var(--c919191);background:var(--cffffff14)}
  #members .osc-card.off{opacity:.48}
  #members .osc-card img,#members .osc-card .osc-no{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;
    background:var(--c171717)}
  #members .osc-card .osc-no{display:grid;place-items:center;color:var(--c525252);font-size:11px}
  #members .osc-card .osc-name{display:block;padding:8px 9px 1px;font-size:12.5px;font-weight:500;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #members .osc-card .osc-meta{display:block;padding:0 9px 8px;color:var(--dim);font-size:10.5px;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #members .osc-order{position:absolute;right:6px;top:6px;display:flex;gap:4px;opacity:0;
    transition:opacity .15s cubic-bezier(.4,0,.2,1)}
  #members .osc-card:hover .osc-order,#members .osc-card.on .osc-order{opacity:1}
  #members .osc-order button{width:32px;height:32px;padding:0;border:1px solid var(--cffffff33);border-radius:8px;
    background:var(--c171717dd);color:var(--text);font-size:12px;backdrop-filter:blur(4px)}
  #members .osc-order button:hover{background:var(--c363636);border-color:var(--c525252)}
  #members .osc-order button:disabled{opacity:.28;cursor:default}
  #members .osc-edit{position:sticky;top:0;padding:14px;border:1px solid var(--line);border-radius:12px;
    background:var(--float);min-width:0}
  #members .osc-edit h3{margin:0 0 12px;font-size:14px;font-weight:500}
  #members .osc-cover{position:relative;width:100%;aspect-ratio:4/3;margin:0 0 12px;overflow:hidden;
    border:1px solid var(--line);border-radius:12px;background:var(--c171717)}
  #members .osc-cover img{display:block;width:100%;height:100%;object-fit:cover}
  #members .osc-cover .osc-no{height:100%;display:grid;place-items:center;color:var(--c525252);font-size:12px}
  #members .osc-cover button{position:absolute;inset:auto 8px 8px auto;height:32px;padding:0 10px;border-radius:8px;
    border:1px solid var(--cffffff33);background:var(--c171717dd);color:var(--text);font-size:11.5px}
  #members .osc-fields{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  #members .osc-f{display:flex;flex-direction:column;gap:4px;min-width:0}
  #members .osc-f.wide{grid-column:1/-1}
  #members .osc-f label{color:var(--dim);font-size:11px}
  #members .osc-f input,#members .osc-f textarea{width:100%;border:1px solid var(--line);border-radius:8px;
    background:var(--c171717);color:var(--text);font:12.5px/1.6 inherit;padding:7px 9px;outline:none}
  #members .osc-f input{height:32px}
  #members .osc-f textarea{min-height:66px;resize:vertical}
  #members .osc-f textarea.prompt{min-height:116px}
  #members .osc-f input:focus,#members .osc-f textarea:focus{border-color:var(--accent)}
  #members .osc-pub{display:flex;align-items:center;gap:8px;margin:11px 0;color:var(--dim);font-size:12px}
  #members .osc-pub input{accent-color:var(--accent)}
  #members .osc-acts{display:flex;align-items:center;gap:8px}
  #members .osc-save{height:32px;padding:0 15px;border:0;border-radius:8px;background:var(--accent);
    color:var(--c0c0c0);font-size:12.5px}
  #members .osc-del{height:32px;padding:0 10px;margin-left:auto;border:0;border-radius:8px;
    background:transparent;color:var(--bad);font-size:12px}
  #members .osc-del:hover{background:color-mix(in srgb,var(--bad) 12%,transparent);border-color:transparent}
  #members .osc-f select{height:32px;width:100%;border:1px solid var(--line);border-radius:8px;background:var(--c212121);color:var(--text);padding:0 8px;font:inherit;font-size:13px}
  #members .osc-images{display:flex;flex-direction:column;gap:12px}
  #members .osc-image{padding:8px;border:1px solid var(--line);border-radius:8px}
  #members .osc-image>img{width:100%;height:128px;object-fit:contain;background:var(--c171717);border-radius:6px}
  #members .osc-image>div{display:flex;gap:4px;margin:4px 0}
  #members .osc-image button,#members .osc-f>button{height:32px;border:0;border-radius:8px;background:var(--cffffff0f);color:var(--text);padding:0 8px}
  #members .osc-image textarea{margin-bottom:4px}
  #members .osc-empty{grid-column:1/-1;padding:80px 16px;text-align:center;color:var(--dim);font-size:13px;
    border:1px dashed var(--line);border-radius:12px}
  @media(max-width:900px){
    #members .osc-wrap{grid-template-columns:1fr}
    #members .osc-edit{position:relative;top:auto}
  }
  /* 助手配置集中保存；单独确认的测试才调用模型。类名统一使用 ag- 前缀。 */
  #members .ag-ls{max-width:880px;margin:0 auto}
  #members .ag-r{position:relative;display:grid;grid-template-columns:minmax(180px,1fr) 140px minmax(180px,240px) 140px 32px;
    align-items:center;gap:0 12px;padding:12px;margin:0 0 8px;
    background:var(--c171717);border:1px solid transparent;border-radius:10px;
    transition:border-color .2s cubic-bezier(.4,0,.2,1)}
  #members .ag-r:before{content:"";position:absolute;inset:0;border-radius:inherit;background:var(--cffffff0f);
    opacity:0;pointer-events:none;transition:opacity .2s cubic-bezier(.4,0,.2,1)}
  #members .ag-r:hover:before{opacity:1}
  #members .ag-r.ag-on:before,#members .ag-r.ag-gon:before{background:var(--cffffff14);opacity:1}
  #members .ag-r.ag-on,#members .ag-r.ag-gon{border-color:var(--c363636)}
  #members .ag-r.ag-on,#members .ag-r.ag-gon{z-index:10}
  #members .ag-r>*{position:relative;z-index:1}
  #members .ag-b{min-width:0}
  #members .ag-b{display:flex;align-items:center;min-width:0}
  #members .ag-nm{font-size:13.5px;color:var(--text);outline:0;border-radius:4px;
    padding:1px 4px;margin-left:-4px;min-height:20px;line-height:18px;
    width:fit-content;max-width:100%;cursor:text;user-select:text;white-space:nowrap}
  #members .ag-nm:hover{background:var(--cffffff1a)}
  #members .ag-nm:focus{background:var(--c171717)}
  #members .ag-marks{display:flex;align-items:center;gap:4px;margin:0 0 0 8px;min-height:16px;flex:none}
  /* 资质 / 角标 / 宝石用的是上面 .mdl-ch / .mdl-tg / .mdl-gem 那几条（agRow 里写了为什么）。
     宝石和球在这一格**常驻**，灭着的宝石画灰、没配过的球画默认白：助手最多十二行，
     每行认证没认证、什么颜色本身就是要一眼看的状态，悬停才露 = 看着像没配（用户 2026-09-29）。
     模型那一格二十几行，宝石照旧灭着就藏 */
  #members .ag-r .mdl-gem{opacity:1}
  /* 球：一颗 18 圆色块，点开头像编辑器 */
  #members .ag-sw{position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;cursor:pointer}
  #members .ag-sw i{width:18px;height:18px;border-radius:50%;border:1px solid var(--c363636);box-sizing:border-box}
  #members .ag-sw{padding:0;border:0;background:transparent}
  /* 头像编辑器（agFace）。挂在 body 上、不进 #members：成员页的 adminPatch 重画会剥掉它不认识的 svg */
  #agMs{position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,.55);display:none;align-items:center;justify-content:center}
  #agMs.on{display:flex}
  #agMs .am-dlg{width:min(880px,calc(100vw - 32px));max-height:calc(100vh - 48px);display:flex;flex-direction:column;
    background:var(--c171717);border:1px solid var(--c363636);border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.5);color:var(--text);overflow:hidden}
  #agMs .am-hd{display:flex;align-items:center;justify-content:space-between;height:52px;padding:0 12px 0 20px;flex:none}
  #agMs .am-t{font-size:15px;font-weight:600}
  #agMs .am-x{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--dim);font-size:18px;line-height:28px;cursor:pointer}
  #agMs .am-x:hover{background:var(--cffffff1a);color:var(--text)}
  #agMs .am-bd{display:flex;gap:20px;padding:0 20px;min-height:0;flex:1}
  #agMs .am-pv{flex:none;width:200px;height:200px;border-radius:12px;background:var(--c212121);display:flex;align-items:center;justify-content:center}
  #agMs .am-main{flex:1;min-width:0;overflow:auto;padding-bottom:16px}
  #agMs .am-sec{margin-bottom:18px}
  #agMs .am-h{font-size:12px;line-height:20px;color:var(--dim);margin:0 0 6px}
  #agMs .am-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(68px,1fr));gap:6px}
  #agMs .am-c{display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 0 5px;border:1px solid transparent;border-radius:10px;
    background:var(--c212121);color:var(--dim);font-size:11px;line-height:14px;cursor:pointer;transition:border-color .12s cubic-bezier(.4,0,.2,1),color .12s cubic-bezier(.4,0,.2,1)}
  #agMs .am-c:hover{border-color:var(--c363636);color:var(--text)}
  #agMs .am-c.on{border-color:rgba(255,255,255,.7);color:var(--text)}
  #agMs .am-f{display:block;line-height:0}
  #agMs .am-f svg{display:block}
  #agMs .am-cl{display:flex;flex-wrap:wrap;gap:6px}
  #agMs .am-sw{position:relative;width:30px;height:30px;border-radius:50%;border:0;padding:0;background:transparent;cursor:pointer;
    display:flex;align-items:center;justify-content:center}
  #agMs .am-sw:before{content:"";position:absolute;inset:11%;border-radius:50%;background:var(--am-c);box-shadow:inset 0 0 0 1px rgba(255,255,255,.14)}
  #agMs .am-sw:hover{box-shadow:0 0 0 1px var(--c363636)}
  #agMs .am-sw.on{box-shadow:0 0 0 2px rgba(255,255,255,.8)}
  #agMs .am-sw b{position:relative;font-size:15px;font-weight:500;color:#111;mix-blend-mode:difference;filter:invert(1)}
  #agMs .am-sw input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;padding:0;border:0}
  #agMs .am-tabs{position:sticky;top:0;z-index:1;display:flex;gap:4px;padding:0 0 14px;background:var(--c171717)}
  #agMs .am-tb{height:32px;padding:0 14px;border:0;border-radius:8px;background:transparent;color:var(--dim);font-size:13px;cursor:pointer}
  #agMs .am-tb:hover{color:var(--text);background:var(--cffffff1a)}
  #agMs .am-tb.on{background:var(--c212121);color:var(--text);font-weight:600}
  #agMs .am-note{font-size:12px;line-height:18px;color:var(--dim);margin:0 0 8px}
  #agMs .am-list{display:flex;flex-direction:column;gap:4px}
  #agMs .am-r{display:flex;align-items:center;gap:10px;width:100%;height:52px;padding:0 12px 0 8px;border:1px solid transparent;border-radius:10px;
    background:var(--c212121);color:var(--text);text-align:left;cursor:pointer;flex:none}
  #agMs .am-r:hover{border-color:var(--c363636)}
  #agMs .am-r.on{border-color:rgba(255,255,255,.7)}
  #agMs .am-rt{display:flex;flex-direction:column;width:170px;flex:none;min-width:0}
  #agMs .am-rl{font-size:13px;line-height:18px;font-weight:600;white-space:nowrap}
  #agMs .am-rh{font-size:11.5px;line-height:16px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #agMs .am-rv{flex:1;min-width:0;font-size:12.5px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #agMs .am-ch{flex:none;font-size:12px;color:var(--dim)}
  #agMs .am-r:hover .am-ch,#agMs .am-r.on .am-ch{color:var(--text)}
  #agMs .am-list .am-pk{margin:2px 0 8px}
  #agMs .am-pk{padding:12px;border-radius:12px;background:var(--c171717);border:1px solid var(--c262626)}
  #agMs .am-pk .am-sec{margin-bottom:12px}
  #agMs .am-pk .am-sec:last-child{margin-bottom:0}
  #agMs .am-ft{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--c262626);flex:none}
  #agMs .am-rs,#agMs .am-ok{height:32px;padding:0 14px;border-radius:8px;font-size:13px;cursor:pointer}
  #agMs .am-rs{border:1px solid var(--c363636);background:transparent;color:var(--text)}
  #agMs .am-rs:hover{background:var(--cffffff1a)}
  #agMs .am-ok{border:0;background:var(--cf7f7f7);color:var(--c171717)}
  @media (max-width:640px){
    #agMs .am-bd{flex-direction:column;gap:12px;overflow:auto}
    #agMs .am-pv{width:100%;height:140px}
    #agMs .am-main{overflow:visible}
    #agMs .am-rt{width:auto;flex:1}
    #agMs .am-rv{display:none}
  }
  #members .ag-sub{display:none}
  #members .ag-sub b{color:var(--accent);font-weight:400}
  #members .ag-f{display:flex;flex-direction:column;gap:4px;min-width:0}
  #members .ag-fl{height:20px;font-size:12px;line-height:20px;color:var(--dim)}
  #members .ag-gf,#members .ag-mf{position:relative}
  #members .ag-gr{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;height:32px;
    border:1px solid var(--line);border-radius:8px;background:var(--c2a2a2a);color:var(--text);
    font-size:13px;padding:0 8px;outline:0;cursor:pointer;transition:background-color .15s cubic-bezier(.4,0,.2,1),
    border-color .15s cubic-bezier(.4,0,.2,1),color .15s cubic-bezier(.4,0,.2,1)}
  #members .ag-gr:hover{background:var(--cffffff1a);border-color:var(--line)}
  #members .ag-r.ag-gon .ag-gr{border-color:var(--accent)}
  #members .ag-chev{color:var(--dim);font-size:12px;transition:transform .15s cubic-bezier(.4,0,.2,1)}
  #members .ag-r.ag-gon .ag-chev{transform:rotate(180deg)}
  /* 底座这颗**常驻显形**：全屏就这一件能点的东西，藏起来等于这一格没有入口 */
  #members .ag-pk{width:100%;height:32px;flex:none;max-width:280px;font-size:13px;padding:0 8px;border-radius:8px;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
    font-family:ui-monospace,SFMono-Regular,Menlo,monospace;transition:background-color .15s cubic-bezier(.4,0,.2,1),
    border-color .15s cubic-bezier(.4,0,.2,1),color .15s cubic-bezier(.4,0,.2,1)}
  #members .ag-pk:hover{background:var(--cffffff1a);border-color:var(--line)}
  #members .ag-r.ag-on .ag-pk{border-color:var(--accent);color:var(--accent)}
  #members .ag-del{width:32px;height:32px;padding:0;border:0;border-radius:8px;
    background:transparent;color:var(--dim);font-size:18px;cursor:pointer;
    transition:background-color .15s cubic-bezier(.4,0,.2,1),color .15s cubic-bezier(.4,0,.2,1)}
  #members .ag-del:hover{color:var(--bad);background:color-mix(in srgb,var(--bad) 12%,transparent)}
  #members .ag-del:disabled:hover{background:transparent;color:var(--dim)}
  #members .ag-top{display:flex;align-items:center;justify-content:space-between;margin:0 0 10px}
  #members .ag-count{font-size:11.5px;color:var(--dim)}
  #members .ag-add{height:32px;padding:0 12px;border-radius:8px;border:0;background:transparent;
    color:var(--text);font-size:13px;cursor:pointer;transition:background-color .15s cubic-bezier(.4,0,.2,1),
    color .15s cubic-bezier(.4,0,.2,1)}
  #members .ag-add:hover{background:var(--cffffff1a)}
  #members .ag-add:disabled{opacity:.4;cursor:not-allowed;color:var(--dim)}
  #members .ag-add:disabled:hover{background:transparent}
  /* 选型号的浮层。四百来行，全靠搜 —— 所以搜框钉在顶上，只有列表滚 */
  #members .ag-pop{position:absolute;z-index:300;top:calc(100% + 8px);right:0;width:min(520px,calc(100vw - 32px));
    background:var(--c262626f2);border:1px solid var(--line);border-radius:16px;
    box-shadow:0 4px 10px rgba(0,0,0,.25),0 2px 4px rgba(0,0,0,.3);padding:4px;overflow:hidden;
    backdrop-filter:blur(32px);animation:agFade .15s cubic-bezier(.4,0,.2,1)}
  #members .ag-q{width:100%;height:32px;border-radius:8px;margin:0 0 4px}
  #members .ag-q:focus{border-color:var(--accent);outline:none}
  #members .ag-pls{max-height:264px;overflow-y:auto;margin:0 -4px;padding:0 4px}
  #members .ag-o{display:flex;width:100%;height:36px;flex:none;align-items:center;justify-content:space-between;gap:10px;
    border:0;background:transparent;color:var(--text);font-size:12.5px;text-align:left;
    padding:0 8px;border-radius:8px;cursor:pointer;transition:background-color .2s cubic-bezier(.4,0,.2,1)}
  #members .ag-o:hover{background:var(--cffffff14)}
  #members .ag-o.on{background:var(--cffffff26);color:var(--text)}
  #members .ag-o:disabled{opacity:.32;cursor:default}
  #members .ag-o:disabled:hover{background:transparent}
  #members .ag-oi{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
    font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  #members .ag-or{flex:none;font-size:11px;color:var(--c525252)}
  #members .ag-none{color:var(--dim);font-size:12.5px;padding:14px 8px;text-align:center}
  #members .ag-old{display:block;width:100%;height:36px;border:0;background:transparent;cursor:pointer;
    color:var(--dim);font-size:12px;padding:0 8px;border-radius:8px;text-align:center;
    transition:background-color .2s cubic-bezier(.4,0,.2,1),color .2s cubic-bezier(.4,0,.2,1)}
  #members .ag-old:hover{color:var(--text);background:var(--cffffff14)}
  #members .ag-gpop{position:absolute;z-index:300;top:calc(100% + 8px);left:0;min-width:100%;width:230px;
    background:var(--c262626f2);border:1px solid var(--line);border-radius:16px;padding:4px;
    box-shadow:0 4px 10px rgba(0,0,0,.25),0 2px 4px rgba(0,0,0,.3);backdrop-filter:blur(32px);
    max-height:300px;overflow-y:auto;animation:agFade .15s cubic-bezier(.4,0,.2,1)}
  #members .ag-gop{display:flex;align-items:center;justify-content:space-between;width:100%;height:36px;
    padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--text);font-size:13px;text-align:left;
    transition:background-color .2s cubic-bezier(.4,0,.2,1),color .2s cubic-bezier(.4,0,.2,1)}
  #members .ag-gop:hover{background:var(--cffffff14);border-color:transparent}
  #members .ag-gop.on{background:var(--cffffff26)}
  #members .ag-gop:disabled{opacity:.4;cursor:not-allowed}
  #members .ag-gop:disabled:hover{background:transparent}
  #members .ag-gwhy{font-size:11px;color:var(--dim)}
  @keyframes agFade{from{opacity:0}to{opacity:1}}
  @media(max-width:680px){
    #members .ag-r{grid-template-columns:minmax(0,1fr) 32px;gap:8px 12px}
    #members .ag-b{grid-column:1;grid-row:1}
    #members .ag-del{grid-column:2;grid-row:1}
    #members .ag-gf,#members .ag-mf{grid-column:1/-1}
    #members .ag-gf{grid-row:2}#members .ag-mf{grid-row:3}
    #members .ag-pk{max-width:none}
    #members .ag-pop{left:0;right:auto;width:100%}
  }
  #members .ag-note{max-width:640px;margin:16px auto 0;font-size:12px;color:var(--dim);
    line-height:1.9;text-align:center}
  /* 竖着排：探不过时那句原话是中转回的整段，横着摆会把保存键挤出屏幕 */
  #members .ag-bar{display:flex;flex-direction:column;align-items:center;gap:10px;margin:18px 0 0}
  #members .ag-msg{font-size:12px;color:var(--dim);max-width:640px;text-align:center;line-height:1.7}
  #members .ag-msg.ag-bad,#members .ag-check-msg.ag-bad{color:var(--bad)}
  #members .ag-check{grid-column:1/-1;display:flex;align-items:center;flex-wrap:wrap;gap:10px;border-top:1px solid var(--line);padding-top:10px;font-size:12px;color:var(--dim);min-width:0}
  #members .ag-check-msg{flex:1;min-width:160px;overflow-wrap:anywhere;line-height:1.7}
  #members .ag-check-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;max-width:100%}
  #members .ag-check-actions select{max-width:100%;background:var(--float);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:7px;font:inherit}
  #members .ag-check-actions button{white-space:nowrap}
  #members .ag-check-actions button:disabled{opacity:.4;cursor:default}
  #members .ag-go{height:32px;padding:0 22px;border-radius:8px;font-size:12.5px;
    border-color:var(--accent);color:var(--accent)}
  #members .ag-go.off{opacity:.35;cursor:default;border-color:var(--line);color:var(--dim)}
  #members .ag-go.off:hover{border-color:var(--line)}
  /* Assistant cards reuse model/tool card geometry, grip and switches. */
  #members .ag-ls{max-width:1040px}
  #members .mdl-r.ag-r{grid-template-columns:10px minmax(180px,1fr) 140px minmax(180px,300px) 32px;gap:12px;padding:12px;margin:0 0 8px;min-height:76px}
  #members .ag-r:before{display:none}
  #members .ag-r .ag-b,#members .ag-r .ag-gf,#members .ag-r .ag-mf,#members .ag-r .ag-del{grid-column:auto;grid-row:auto}
  #members .ag-r .ag-sub{max-width:100%;line-height:20px}
  #members .ag-r .ag-nm{font-size:14px;font-weight:500;max-width:100%;overflow:hidden;text-overflow:ellipsis}
  #members .ag-r .ag-pk{max-width:none;text-align:left;font-family:inherit}
  #members .ag-failed{display:inline-flex;flex:none;align-items:center;margin-left:6px;padding:1px 5px;border-radius:4px;
    font-size:11px;line-height:16px;color:var(--warn,#e0a233);background:rgba(224,162,51,.12);white-space:nowrap}
  #members .ag-grip{opacity:.6;align-self:center;margin:0;cursor:grab}
  #members .ag-grip:focus-visible{outline:2px solid var(--accent);outline-offset:4px}
  #members .ag-r .ag-nm:focus{outline:1px solid var(--line)}
  #members .ag-bar{margin:20px auto 0;max-width:1040px;align-items:flex-end}
  #members .ag-note{max-width:1040px;text-align:left;margin:16px auto 0}
  #members .ag-r.mdl-drag{z-index:20}
  @media(max-width:1100px){
    #members .mdl-r.ag-r{grid-template-columns:10px minmax(0,1fr) minmax(0,1fr) 32px;gap:12px}
    #members .ag-r .ag-grip{grid-column:1;grid-row:1/4}
    #members .ag-r .ag-b{grid-column:2/4;grid-row:1}
    #members .ag-r .ag-del{grid-column:4;grid-row:1}
    #members .ag-r .ag-gf{grid-column:2;grid-row:2}
    #members .ag-r .ag-mf{grid-column:3/5;grid-row:2}
    #members .ag-r .ag-pop{left:auto;right:0;width:min(520px,calc(100vw - 64px))}
  }
  /* 中转成本这一格：钱做成按钮（点开是流水），后面跟一串灰的次数/今日 */
  /* 流水表跟在成员表下面。**这里的字要更窄**：token 数是六七位的，
     等宽字体才对得齐，一眼看得出哪一发不正常 */
  #llmDetail{max-width:1180px;margin:24px 0 0}
  #llmDetail h3{font-size:13px;font-weight:500;margin:0 0 10px}
  #llmDetail table{font-size:12.5px;font-variant-numeric:tabular-nums}
  #members .fin-table th,#members .fin-table td,#members .ua-table th,#members .ua-table td,#members .bill-table th,#members .bill-table td{padding:0 16px;text-align:center;vertical-align:middle;border-top:0}
  #members .fin-table th,#members .ua-table th,#members .bill-table th{height:40px;font-size:12px;font-weight:500}
  #members .fin-table td,#members .ua-table td,#members .bill-table td{height:44px}
  /* 资产卡的图是定妆照，人脸和全身都要看得清，比影片封面高一些且不裁 */
  #assets .card .cov{height:190px;object-fit:contain;cursor:zoom-in}
  /* 类型角标。**不能叫 .kind** —— 全局那个 .kind 是 7px 的圆色点（画布和表格在用），
     沿用会被 width/height 压成一个方块，字全被裁掉 */
  #assets .ktag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:99px;
    background:var(--c2a2a2a);color:var(--c919191);margin-left:6px;vertical-align:1px}
  /* 描述**可改**（检视面板删掉之后这是唯一入口）。平时照旧 clamp 三行 ——
     一墙二十张卡，谁也不想在这儿读整段设定；一进编辑态就解开，
     看不见正在打的那一行等于这个框没法用 */
  #assets .desc{margin-top:6px;font-size:12px;color:var(--dim);line-height:1.55;
    display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;
    min-height:19px;padding:2px 4px;margin-left:-4px;margin-right:-4px;
    background:transparent;border:0;border-radius:5px;cursor:text}
  #assets .desc:hover{background:var(--c1c1c1c)}
  #assets .desc:focus{display:block;overflow:visible;color:var(--ca8a8a8);
    background:var(--c171717);box-shadow:0 0 0 1px var(--accent)}
  #assets .desc:empty::before{content:attr(data-ph);color:var(--c525252)}
  /* 参考图那一栏默认收着。summary 长得像原来那条「共 N 张」，因为它接的就是那件事 */
  #assets .refs-fold{margin-top:7px}
  #assets .refs-fold>summary{font-size:11.5px;color:var(--accent-ic);cursor:pointer;list-style:none}
  #assets .refs-fold>summary::-webkit-details-marker{display:none}
  #assets .refs-fold>summary::before{content:'▸ '}
  #assets .refs-fold[open]>summary::before{content:'▾ '}
  #assets .refs-fold .fld{margin-top:6px}
  #assets .hint{max-width:680px;margin:0 0 20px;color:var(--dim);font-size:13px;line-height:1.8}
  /* 类别筛子。画布底部条第 4、5 格（素材库 / 角色库）带着类别进来就落在这条上。
     数字跟在名字后面 —— 「角色 12」比一个孤零零的「角色」多告诉你一件事 */
  #assets .kinds{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
  #assets .ktab{height:28px;padding:0 12px;font-size:13px;border-radius:8px;cursor:pointer;
    background:transparent;border:1px solid var(--c2f2f2f);color:var(--dim)}
  #assets .ktab:hover{background:var(--c1c1c1c);color:var(--ca8a8a8)}
  #assets .ktab.on{background:var(--c2a2a2a);border-color:var(--c3a3a3a);color:var(--cf7f7f7)}
  /* align-items:start 是跟着「封面不裁」一起来的：卡片高度现在由封面画幅决定，
     一行里混着 16:9 和 9:16 就会被同一行的最高者拉平，16:9 那几张底下拖出一大片空 */
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;
    max-width:1200px;align-items:start}
  .card{background:var(--float);border:1px solid var(--line);border-radius:10px;overflow:hidden;cursor:pointer}
  .card:hover{border-color:var(--accent)}
  /* 封面：**格子统一 16:9，图 contain 不裁**。
     两版都试过，各自解决的是不同的病：
     - 最早是定死 146px 高 + cover → 竖片被裁成人物的下巴，九宫格只剩中间一格。
       影片墙上这张图是「这片子长什么样」的唯一线索，裁掉一半等于把线索删了。
     - 于是改成按每部片自己的画幅撑格子 → 图是全了，但一部 9:16 的片子
       把整行撑到三倍高，旁边的 16:9 卡片下面全是空洞，后面的片子被挤到下一行去。
     真正要的是「既不裁、又不打乱队形」，而 contain 本来就能做到 ——
     竖片在 16:9 的格子里加左右黑边，一个像素都没少，队形还是齐的。 */
  .card .cov{width:100%;aspect-ratio:16/9;object-fit:contain;display:block;background:var(--c171717)}
  .card .cov.ph{display:flex;align-items:center;justify-content:center;color:var(--c525252);font-size:12px}
  .card .b{padding:10px 12px}
  .card .b b{font-size:14px}
  .bar{height:3px;background:var(--c2a2a2a);border-radius:2px;margin-top:8px;overflow:hidden}
  .bar i{display:block;height:100%;background:var(--accent)}
  /* 重命名/删除平时不出现：影片墙首先是用来「进片子」的，管理动作不该抢视线 */
  .card .acts{display:flex;gap:6px;margin-top:9px;opacity:0;transition:opacity .12s}
  .card:hover .acts{opacity:1}
  .card .acts button{padding:2px 8px;font-size:11.5px}
  button.danger{color:var(--cffa49a);border-color:var(--c6f221d)}
  button.danger:hover{background:var(--c4e1714)}
  .card.new{display:flex;align-items:center;justify-content:center;min-height:232px;
    background:transparent;border:1px dashed var(--line);color:var(--dim);text-align:center;line-height:2}
  .card.new:hover{border-color:var(--accent);color:var(--accent)}
  /* 一部片子都没有时占满整面墙的着陆区。只在这一刻出现，有片子之后永远不再见 */
  .onboard{max-width:600px;margin:7vh auto 0;background:var(--float);border:1px solid var(--line);
    border-radius:14px;padding:26px 30px}
  .onboard h2{margin:0 0 12px;font-size:17px;font-weight:600}
  .onboard p{margin:0 0 12px;line-height:1.85;font-size:13.5px}
  .onboard .go{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:20px 0 16px}
  .onboard a.btn{background:var(--accent);color:#000;border-radius:7px;padding:8px 18px;
    font-size:13px;font-weight:600;text-decoration:none;display:inline-block;
    transition:background-color .15s cubic-bezier(.4,0,.2,1)}
  /* 悬停走品牌族的提亮支，不自己 brightness() 一个数。
     **选择器必须带 .onboard** —— 主壳里 a.btn 是裸类名，去掉前缀就会顺着层叠
     糊到别处的按钮上（CLAUDE.md「裸类名撞车」，已经咬过六回）。 */
  .onboard a.btn:hover{background:var(--accent-h)}
  .onboard a.btn:active{background:var(--accent-a)}
  /* ---------------------------------------------------------- 欢迎页

     第一次登录看到的第一屏。**只说一件事：片子是你的 AI 做的，画布是用来把它调好的。**
     这两句要是没在第一分钟说清，他会把这里当成又一个「在网页上一个个点按钮生成图」的站，
     然后对着一张空画布发呆 —— 而这个产品的用法恰恰不是显然的。
     写得短是有意的：这一屏只需要他记住一句话，多写一段就是少记一句。 */
  #welcome{position:fixed;inset:0;z-index:80;display:none;align-items:center;justify-content:center;
    background:var(--c101010ee);backdrop-filter:blur(3px);padding:24px}
  #welcome.on{display:flex}
  #welcome .box{max-width:520px;background:var(--float);border:1px solid var(--line);
    border-radius:16px;padding:30px 34px;box-shadow:0 24px 60px #000a}
  #welcome h2{margin:0 0 6px;font-size:19px;font-weight:600}
  #welcome .sub{margin:0 0 22px;color:var(--dim);font-size:13px}
  #welcome .two{display:flex;gap:14px;margin:0 0 22px}
  #welcome .two>div{flex:1;background:var(--c1c1c1c);border:1px solid var(--line);border-radius:11px;padding:14px 16px}
  #welcome .two b{display:block;font-size:13.5px;margin-bottom:5px}
  #welcome .two span{color:var(--dim);font-size:12.5px;line-height:1.7}
  #welcome .go{display:flex;gap:10px;align-items:center}
  #welcome .go .btn{background:var(--accent);color:#000;border:0;border-radius:8px;padding:9px 20px;
    font-size:13px;font-weight:600;cursor:pointer;font-family:inherit}
  /* .plain 那条随第二颗按钮（「我先自己看看」）一起删了 —— 现在只剩一颗「开始」 */
  /* 「显示所有人的影片」那条。只有所有者能看到，所以做得克制些，别抢卡片的视线 */
  .scope{display:flex;align-items:baseline;gap:10px;margin:0 0 12px;font-size:12.5px;flex-wrap:wrap}
  .scope label{display:flex;align-items:center;gap:6px;cursor:pointer;color:var(--fg)}
  .scope input{accent-color:var(--accent);cursor:pointer}
  /* 「只看某某的工程」那条上的退出按钮，跟这行字一样矮 */
  .scope button{height:26px;padding:0 10px;font-size:12px;align-self:center}

  /* ---------------------------------------------------------- 表格 */
  #tableWrap{position:absolute;inset:0;overflow:auto}
  table{border-collapse:separate;border-spacing:0;width:100%;font-size:13px}
  th{position:sticky;top:0;z-index:10;background:var(--c212121);text-align:left;
    padding:7px 9px;border-bottom:1px solid var(--line);white-space:nowrap;font-weight:600;color:var(--dim)}
  td{padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}
  tr:hover td{background:var(--c1f1f1f)}
  th.watch,td.watch{background:#1a1d17}
  tr:hover td.watch{background:#20241b}
  td .cell{min-width:130px;max-width:280px;background:transparent;border:0;padding:2px 4px}
  td .cell:focus{background:var(--c171717);box-shadow:0 0 0 1px var(--accent)}
  .num{font-variant-numeric:tabular-nums;color:var(--dim);white-space:nowrap}
  .ro{color:var(--dim);font-size:12px;max-width:120px}
  /* 本镜参考帧。原来只是个只读的 📎 图钉（挂没挂由 title 说），挂和取都得进检视面板 ——
     面板删掉之后这一格自己得能挂能取，所以做成 34×34 的一个小方块：
     有图就是那张图（点开看大的，角上 × 取下），没图就是个落点（点 / 拖 / 粘三条路都通）。
     .pin.drop 这一串是覆盖 canvas.ts 里通用 .drop 的大盒子形状，两个类名都写上才压得过 */
  .pin{position:absolute;right:4px;top:4px;width:34px;height:34px;z-index:2}
  .pin.drop{margin:0;padding:0;display:flex;align-items:center;justify-content:center;
    font-size:14px;line-height:1;overflow:hidden;border-radius:6px;background:var(--c141414cc)}
  .pin img{width:100%;height:100%;object-fit:cover;border-radius:6px;
    border:1px solid var(--line);cursor:zoom-in;display:block}
  /* × 平时藏着：这一格主要是用来看「挂没挂」的，别让一个删除按钮长期占着注意力 */
  .pin b{position:absolute;top:-5px;right:-5px;width:16px;height:16px;border-radius:50%;
    background:var(--c141414);border:1px solid var(--line);color:var(--dim);
    font-size:11px;line-height:14px;text-align:center;cursor:pointer;opacity:0;transition:opacity .1s ease}
  .pin:hover b{opacity:1}
  .pin b:hover{color:var(--bad);border-color:var(--bad)}
  .frame{width:168px}
  .frame img,.frame video{width:168px;border-radius:5px;display:block;background:#000;cursor:pointer}
  .ph{width:168px;height:94px;border:1px dashed var(--line);border-radius:5px;display:flex;
    align-items:center;justify-content:center;color:var(--c525252);font-size:12px}
  .row-acts{display:flex;gap:4px;margin-top:5px}
  .row-acts button{padding:2px 7px;font-size:11px}
  /* 一镜抽了好几版才出现的那一排 v1 v2 v3。只有一版就不画 ——
     一个永远只有一个选项的选择器，看着像坏了 */
  .vars{display:flex;gap:3px;margin-top:4px}
  .vars button{padding:1px 6px;font-size:11px;line-height:1.5;color:var(--dim)}
  .vars button.on{color:var(--accent);border-color:var(--accent)}
  /* 「这张画面是改行之前出的」。多数格子都会挂上它，
     所以做成一条贴在图底下的暗带，不是红点也不是警告 —— 常态不该长得像故障 */
  .fw{position:relative;width:168px}
  .stale{position:absolute;left:0;right:0;bottom:0;padding:2px 5px;font-size:10.5px;line-height:1.4;
    background:#000000c4;color:var(--ce0a233);border-radius:0 0 5px 5px;cursor:help}
  /* 行上那格「最终提示词」。格子里那颗触发钮三档 ——
     待生成提示词 / 查看提示词 / 待更新。
     「生成方式」那颗开关**不在行上**，在点开之后那张面板里。
     档位写在 data-m 上而不是新开三个类名 —— 裸类名撞车在这份文件里已经咬过六回。
     过期那一档是橙描边，跟 .stale 一条道理：常态不该长得像故障 */
  .pmb{padding:2px 7px;font-size:11px;line-height:1.6;white-space:nowrap;color:var(--dim)}
  .pmb[data-m="ok"]{color:var(--text)}
  .pmb[data-m="stale"]{color:var(--warn);border-color:var(--warn)}
  /* 「合成中」那一档。蓝是徽标 generating 的 blue-500，
     两处同一个状态用同一个颜色，人才不用再学一遍 */
  .pmb[data-m="run"]{color:var(--c3b82f6);border-color:var(--c3b82f6)}
  /* 面板里「生成方式」当前那一档。**不用 disabled** —— 全局 button:disabled 是 opacity:.4，
     当前档反而画得比另一档还淡，看着像「这一档用不了」，正好说反了 */
  .pmb[data-cur]{color:var(--accent);border-color:var(--accent);cursor:default}

  /* ---------------------------------------------------------- 通用 */
  /* 驳回理由的常用项（审核台，10-13） */
  .rj-chip{height:28px;padding:0 12px;border-radius:9999px;font-size:12px}
  dialog{background:var(--float);color:var(--text);border:1px solid var(--line);border-radius:10px;
    max-width:860px;width:92vw;padding:0}
  dialog::backdrop{background:#000a}
  .dlg-h{padding:12px 16px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px}
  .dlg-b{padding:16px;max-height:70vh;overflow:auto}
  /* 导出弹窗：一行一个成片文件 */
  .out{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--line);
    border-radius:7px;margin-bottom:6px;background:var(--c1c1c1c)}
  .out b{font-size:13px;flex:none}
  /* 分享那条的三态。审核中是橙、驳回是红，别的都跟原样 */
  .out b.wait{color:var(--warn)} .out b.bad{color:var(--bad)}
  .dlg-b .go{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0 2px}
  /* 主按钮是亮蓝底，.dim 那个灰在上面基本看不见 —— 大小是这按钮最该看清的一半 */
  button.primary .dim{color:var(--c141414b8)}
  pre{background:var(--c171717);border:1px solid var(--line);border-radius:6px;padding:11px;
    white-space:pre-wrap;word-break:break-word;margin:0 0 14px;font-size:12.5px;line-height:1.7}
  .lbl{color:var(--dim);font-size:12px;margin-bottom:5px}

  /* ------------------------------------------------- 最终提示词工作台 / 批量合成窗
     两个窗共用全站那一个 <dialog>，
     宽度靠开窗时挂的类换：工作台 760、批量窗 800。
     **新类名一律 pw- / pwb- 前缀**（撞车那条坑已经咬过六回）。 */
  dialog.pw{max-width:760px}
  dialog.pwb{max-width:800px}
  /* 两段（分镜图 / 视频运动）之间 gap-4 = 16 */
  .pw-tr{display:flex;flex-direction:column;gap:8px;margin-bottom:16px}
  .pw-tr:last-of-type{margin-bottom:0}
  .pw-hd{display:flex;align-items:center;gap:8px;font-size:13px}
  /* 右端那句「自动保存 / 别处改过… / 保存失败，请重试」：ml-auto text-[10px] #919191 */
  .pw-st{margin-left:auto;font-size:10px;color:var(--c919191);flex:none}
  .pw-st[data-b="1"]{color:var(--warn)}
  .pw-w{position:relative;overflow:hidden;border-radius:12px;border:.5px solid var(--c363636);
    background:var(--c141414);transition:border-color .15s}
  .pw-w:focus-within{border-color:var(--c525252)}
  /* min 180 / max 360 是量到的输入框上下限（minHeightPx / maxHeightPx） */
  .pw-ta{display:block;width:100%;min-height:180px;max-height:360px;box-sizing:border-box;
    resize:vertical;border:0;outline:none;background:transparent;color:var(--text);
    padding:8px 12px;font:14px/1.8 inherit}
  .pw-ta::placeholder{color:var(--c919191)}
  .pw-ta:disabled{color:var(--c919191)}
  /* 状态徽标。rounded-full text-[10px] px-1.5 py-0.5，三档底色是各自 500 号色的 12%。
     **「未生成」不画徽标**，而不是画一颗灰的：一格「未生成」旁边再挂一颗写着「未生成」的圆点是重复的 */
  .pw-b{display:inline-flex;align-items:center;gap:4px;border-radius:999px;
    font-size:10px;line-height:1;padding:2px 6px;min-width:0}
  .pw-b svg{width:12px;height:12px;flex:none}
  .pwb-sp{width:12px;height:12px;flex:none;margin-right:6px;animation:tstSpin 1s linear infinite}
  /* 转速从 1s 改成 1.6s，是为了跟字上那道流光**同一个周期**（2026-09-04）。
     图标不撤；但一行里两个不同周期、
     互不同步的节奏合起来读出来是抖，不是「在干活」—— 那正是 09-03
     把状态行上那颗点的 agtBlink 撤掉时用户点出来的同一件事。
     同周期之后两个动效每 1.6 秒对齐一次，读起来是一件事的两个面。 */
  .pw-b[data-s="generating"] svg{animation:tstSpin 1.6s linear infinite}
  /* 「合成中」那几个字挂流光，语言和端点约定在 canvas.ts 的 .wk-shim 那段。
     两个端点按徽标自己的蓝：静止是它本来的 --c3b82f6，亮带顶给浅两档的 #bfdbfe。
     选择器带 [data-s] 是为了赢过 .wk-shim 里那两个默认端点（那份是灰的，
     贴在蓝底上会变成一道灰光扫过蓝字）。 */
  .pw-b[data-s="generating"] .wk-shim{--shim-a:var(--c3b82f6);--shim-b:#bfdbfe}
  .pw-b[data-s="synced"]{background:var(--c10b9811f);color:var(--c10b981)}
  .pw-b[data-s="stale"]{background:var(--cf59e0b1f);color:var(--cf59e0b)}
  .pw-b[data-s="generating"]{background:var(--c3b82f61f);color:var(--c3b82f6)}
  /* 底条：sticky bottom / justify-between / border-t / px-4 py-3 */
  .pw-ft{display:flex;align-items:center;justify-content:space-between;gap:12px;
    border-top:1px solid var(--line);padding:12px 16px;margin:16px -16px -16px;
    position:sticky;bottom:-16px;background:var(--float);z-index:1}
  .pw-ft .l,.pw-ft .r{display:flex;align-items:center;gap:8px;min-width:0}
  /* 生成方式那对单选：fieldset flex gap-3，label gap-1.5 text-xs，钮 3.5×3.5 accent-current */
  .pw-md{display:flex;align-items:center;gap:12px;border:0;padding:0;margin:0;flex:none}
  .pw-md label{display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer}
  .pw-md input{width:14px;height:14px;margin:0;accent-color:currentColor;cursor:pointer}
  .pw-md[disabled] label{cursor:not-allowed;opacity:.5}
  /* 「已替换当前稿 · 撤销」那颗 chip：rounded-md px-2 py-1 text-xs，暗色底 white/5 字 white/60 */
  .pw-un{display:flex;align-items:center;gap:8px;border-radius:6px;padding:4px 8px;
    font-size:12px;background:var(--cffffff0d);color:var(--cffffff99)}
  .pw-un button{border:0;background:none;padding:0;font-weight:500;color:var(--c3b82f6);cursor:pointer}
  .pw-un button:hover{text-decoration:underline}
  /* 主钮：h-8 rounded-md px-3 text-xs，暗色是白底黑字（--cffffff/--c141414 这一对切到
     白天正好翻成黑底白字） */
  .pw-go{height:32px;border:0;border-radius:6px;padding:0 12px;font-size:12px;cursor:pointer;
    background:var(--cffffff);color:var(--c141414)}
  .pw-go:hover{filter:brightness(.92)}
  .pw-go:disabled{background:var(--cffffff0d);color:var(--cffffff66);cursor:not-allowed;filter:none}

  /* 批量窗。列表 max-h 420 圆角 8 一圈边，行 flex gap-4 px-3 py-3 一条底边 */
  .pwb-l{max-height:420px;overflow-y:auto;border:1px solid var(--line);border-radius:8px}
  .pwb-r{display:flex;gap:16px;align-items:center;border-bottom:1px solid var(--line);padding:12px}
  .pwb-r:last-child{border-bottom:0}
  .pwb-r.open{align-items:flex-start}
  .pwb-r>.k{display:flex;align-items:center;gap:8px;flex:none;font-size:12px}
  .pwb-r>.p{flex:1;font-size:12px;color:var(--c919191);white-space:nowrap;overflow:hidden;
    text-overflow:ellipsis;min-width:0}
  .pwb-r.open>.p{white-space:pre-wrap;overflow-wrap:anywhere;text-overflow:clip}
  .pwb-r>.d{flex:none;font-size:12px;color:var(--c919191);background:none;border:0;cursor:pointer}
  .pwb-r>.d:hover{color:var(--text)}
  .pwb-e{padding:24px 16px;text-align:center;font-size:13px;color:var(--c919191)}
  /* 标题右边一颗 14×14 的问号，那句「会覆盖、撤不回」是它的 tooltip，
     不是标题下面一行常驻的字。摆成常驻的话，每开一次窗都要重读一遍同一句警告 */
  .pwb-tip{display:inline-flex;align-items:center;margin-left:4px;cursor:default;
    color:var(--ca8a8a8);vertical-align:-2px}
  /* 确认钮：h-8 rounded-lg px-3 text-[13px]，暗色 #F7F7F7 底 / #171717 字 */
  .pwb-go{height:32px;border:0;border-radius:8px;padding:0 12px;font-size:13px;cursor:pointer;
    display:inline-flex;align-items:center;background:var(--cf7f7f7);color:var(--c171717)}
  .pwb-go:hover{filter:brightness(.92)}
  .pwb-go:disabled{background:var(--cffffff0d);color:var(--cffffff66);cursor:not-allowed;filter:none}
  /* 脚上那颗「让谁跑」下拉（脚的左边一组，浮层宽 248）。

     **浮层朝上开**：它长在窗脚，朝下会开到弹窗外面去。
     原生 <dialog> 里的浮层飞不出弹窗，所以位置反过来。

     没用原生 <select>：那东西的弹出列表宽度跟着控件走，248 这个数就落不了地
     （要么控件被撑成 248、把脚上另外两块挤没，要么这个数根本没实现）。 */
  .pwb-md{position:relative;display:flex;align-items:center}
  .pwb-mdb{display:inline-flex;align-items:center;gap:4px;height:28px;max-width:150px;
    padding:0 8px;border:1px solid var(--line);border-radius:6px;background:none;
    color:var(--text);font-size:12px;cursor:pointer}
  .pwb-mdb:hover{background:var(--cffffff0d)}
  .pwb-mdb:disabled{opacity:.5;cursor:not-allowed;background:none}
  .pwb-mdb>b{font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .pwb-mdp{position:absolute;bottom:calc(100% + 6px);left:0;width:248px;z-index:10;
    border:1px solid var(--line);border-radius:8px;padding:4px;background:var(--float);
    box-shadow:0 8px 24px rgba(0,0,0,.45)}
  .pwb-mdp button{display:flex;width:100%;align-items:center;justify-content:space-between;
    gap:8px;border:0;border-radius:6px;padding:7px 8px;background:none;color:var(--text);
    font-size:13px;text-align:left;cursor:pointer}
  .pwb-mdp button:hover{background:var(--cffffff0d)}
  .pwb-mdp i{font-style:normal;flex:none;color:var(--accent)}
  /* ------------------------------------------------------------ 单镜窗里的版本下拉

     图、视频各一颗，versions.length > 1 才出现。
     行是 V{i}/{n} · 月/日 时:分 · ←{图源版本} · 一颗「设为当前」，
     末尾一条说明：点击行 = 跳转到画布节点；←标记表示绑定的图源版本。

     跟上面那颗共用不了样式：这颗挂在段标题那一行、**朝下**开，宽度也不是 248。 */
  .pw-vs{position:relative;display:inline-flex;align-items:center;margin-left:6px}
  .pw-vsb{display:inline-flex;align-items:center;gap:3px;height:20px;padding:0 6px;
    border:1px solid var(--line);border-radius:999px;background:none;color:var(--dim);
    font-size:10px;line-height:1;cursor:pointer;font-variant-numeric:tabular-nums}
  .pw-vsb:hover{color:var(--text)}
  .pw-vsp{position:absolute;top:calc(100% + 6px);left:0;width:272px;z-index:12;
    max-height:280px;overflow-y:auto;border:1px solid var(--line);border-radius:8px;
    padding:4px;background:var(--float);box-shadow:0 8px 24px rgba(0,0,0,.45)}
  .pw-vsr{display:flex;align-items:center;gap:6px;border-radius:6px;padding:6px 8px;
    font-size:12px;cursor:pointer}
  .pw-vsr:hover{background:var(--cffffff0d)}
  .pw-vsr>b{font-weight:500;flex:none;font-variant-numeric:tabular-nums}
  .pw-vsr>time{color:var(--dim);font-variant-numeric:tabular-nums}
  .pw-vsr>.src{color:var(--dim);flex:none}
  .pw-vsr>.sp{flex:1}
  .pw-vsr>.cur{flex:none;color:var(--accent);font-size:11px}
  .pw-vsr button{flex:none;border:0;background:none;padding:0;font-size:11px;
    color:var(--c3b82f6);cursor:pointer}
  .pw-vsr button:hover{text-decoration:underline}
  .pw-vsl{padding:6px 8px 4px;font-size:11px;line-height:1.5;color:var(--dim)}
  /* ------------------------------------------------------------ 看大图的灯箱

     上一版这件事挂在通用弹窗上：
     一张图塞进 640 宽的对话框里，底下加一颗「下载原文件」。
     这件根本不该是对话框 —— 是**整屏铺开**的一层：

       壳   fixed inset-0 / z 700 / 底 rgba(0,0,0,.8) / flex 居中
       画面 85vw × 80vh / 圆角 8 / overflow hidden / cursor grab（能拖能滚着放大）
       关闭 32×32 圆钮，钉在画面右上角**外面** −12/−12，底 rgba(0,0,0,.6)，过渡 .15s

     外面那层 wrap 还带 max-w 85vw / max-h 90vh：90 比画面的 80 多出来的那一档，
     是留给探出去的关闭钮的，不然它会被视口边缘切掉半颗。 */
  #lbox{position:fixed;inset:0;z-index:700;display:none;align-items:center;justify-content:center;
    background:rgba(0,0,0,.8)}
  #lbox.on{display:flex}
  #lbox .lb-w{position:relative;max-width:85vw;max-height:90vh}
  #lbox .lb-s{width:85vw;height:80vh;border-radius:8px;overflow:hidden;
    display:flex;align-items:center;justify-content:center;cursor:grab}
  #lbox .lb-s.grab{cursor:grabbing}
  #lbox .lb-i{position:relative;flex:none;transform-origin:50% 50%}
  /* 两条上限都写视口单位，不写 100% —— .lb-i 是 flex:none，它的宽本来就是被这张图撑出来的，
     max-width:100% 拿它当基准等于没设上限，21:9 的图会横着顶出台子被切掉两头。
     按 contain 算，不会切图 */
  #lbox .lb-i img,#lbox .lb-i video{display:block;max-width:85vw;max-height:80vh;
    user-select:none;-webkit-user-drag:none}
  #lbox .lb-x{position:absolute;top:-12px;right:-12px;z-index:10;width:32px;height:32px;
    display:flex;align-items:center;justify-content:center;padding:0;
    border:0;border-radius:9999px;background:rgba(0,0,0,.6);color:var(--cfff);cursor:pointer;
    transition:background-color .15s cubic-bezier(.4,0,.2,1)}
  #lbox .lb-x:hover{background:rgba(0,0,0,.85)}
  /* 下载那颗：看到了就想留下来是同一个动作的两半，
     位置放左上角对称着关闭钮，不压画面中间 */
  #lbox .lb-dl{position:absolute;top:-12px;left:-12px;z-index:10;height:32px;
    display:flex;align-items:center;gap:6px;padding:0 12px;
    border:0;border-radius:9999px;background:rgba(0,0,0,.6);color:var(--cfff);font-size:13px;cursor:pointer;
    transition:background-color .15s cubic-bezier(.4,0,.2,1)}
  #lbox .lb-dl:hover{background:rgba(0,0,0,.85)}
  /* ── 系统提示：从右下角搬到顶部居中
   *
   * **254×50 @(673,60) z9999**：
   * 1600 宽的窗口里 673 + 254/2 = 800 = 正中；y=60 是顶栏（48）下面留 12；
   * z 直接顶到 9999 —— 全站最高的一个数，比 z801 那件同意书还高。
   *
   * 我们原来是 right:16 / bottom:16 / z60，两头各错一件，而且是两种不同的错：
   *   - **遮挡**：#agt 是右侧通栏（top:0;bottom:0），右下角这个位置正好压在
   *     Agent 抽屉的输入行上 —— 用户正在打字的那一格被提示盖住。
   *   - **看不到**：z60 在 #lbox(700) / .a-mask(60) / #ment(603) / #slash(602) / #gpop(300)
   *     之下。这些层一开，提示就发在它们背面，等于没发。
   * home.ts:178 那份**早就是顶部居中**了，漏掉的一直是这一份（画布/影片这一屏）。
   *
   * 顶居中这一带我们自己也有条子（#refbar top12 高56、#place top0），
   * 所以 top 不写死：每次开提示前量一遍它们的下沿（toastTop()），往下让开 8。
   * 容器 pointer-events:none，只有提示本体收事件 —— 鼠标压上去暂停倒计时（读得完），
   * 点一下立刻收走（不用等）。倒计时那条 2px 的线就是动画本体：
   * animation-play-state 一暂停，animationend 也跟着推后，两件事天生同步，不用另开定时器。 */
  #toast{position:fixed;left:50%;top:60px;transform:translateX(-50%);z-index:9999;
    display:flex;flex-direction:column;align-items:center;gap:8px;
    width:max-content;max-width:min(560px,calc(100vw - 32px));pointer-events:none}
  /* **必须带前缀。** 这一份原来叫裸的 .t，而三份 CSS 是拼进同一个 style 标签的，
     canvas.ts 里 .bd-sec 那两截曾经就叫 .t / .n，于是卡上两行字长成了两块吐司
     （canvas.ts:302 那段事故记录）。共享作用域里不起裸名字 */
  .tst{--tone:var(--accent);position:relative;overflow:hidden;
    display:flex;align-items:center;gap:10px;min-height:50px;padding:9px 14px;
    border-radius:12px;background:var(--c262626f2);border:1px solid var(--line);
    backdrop-filter:blur(16px);box-shadow:0 8px 24px rgba(0,0,0,.45);
    font-size:13px;line-height:17px;color:var(--text);text-align:left;
    pointer-events:auto;cursor:pointer;
    opacity:0;transform:translateY(-8px);
    transition:opacity .18s cubic-bezier(.4,0,.2,1),transform .18s cubic-bezier(.4,0,.2,1)}
  .tst.on{opacity:1;transform:none}
  .tst.ok{--tone:var(--ok)}
  .tst.warn{--tone:var(--warn)}
  .tst.bad{--tone:var(--bad)}
  /* 颜色只落在这枚 22 见方的图标和底下那条线上：整块染色在 13px 字上太吵，
     而「哪一类」得一眼分得出来（彩色只用在一个点上） */
  .tst-ic{flex:none;width:22px;height:22px;border-radius:7px;display:flex;
    align-items:center;justify-content:center;background:var(--cffffff14);color:var(--tone)}
  .tst-ic svg{width:14px;height:14px}
  .tst-tx{flex:1 1 auto;min-width:0;word-break:break-word}
  /* 同一句话连着来第二次不叠第二块，就地记个 ×2 —— 画布上有 165 处调用点，
     一次操作连弹三条同样的话是常事，叠起来才是真遮挡 */
  .tst-n{flex:none;height:18px;padding:0 6px;border-radius:9px;
    background:var(--cffffff1f);color:var(--dim);font-size:11px;line-height:18px}
  .tst-bar{position:absolute;left:0;bottom:0;height:2px;width:100%;opacity:.5;
    background:var(--tone);transform-origin:left center;animation:tstRun 4.2s linear 1 forwards}
  @keyframes tstRun{from{transform:scaleX(1)}to{transform:scaleX(0)}}
  .tst:hover .tst-bar{animation-play-state:paused}
  .tst:hover{background:var(--c2e2e2ef7);border-color:var(--c4a4a4a)}
  /* 长驻的那条（正在重连…）：不倒计时，图标自己转，收不收由代码说 */
  .tst.hold{cursor:default}
  .tst.hold .tst-bar{display:none}
  .tst.hold .tst-ic svg{animation:tstSpin 1s linear infinite}
  @keyframes tstSpin{to{transform:rotate(360deg)}}
  /* 减少动效只关掉滑入那一下。倒计时那条线**不能关** —— 它就是自动消失的发条 */
  @media (prefers-reduced-motion:reduce){.tst{transition:none}}
  /* ── 顶栏右上角这一排
   *
   * **各自独立**的小框：高 **32**、圆角 8、底 #262626cc、字 13、彼此 gap 8，
   * 整排右缘距窗口 16。我们原来是两个 40 高的胶囊，第二个里塞着
   * 「头像 + 名字 + 余额 + 充值 + 退出」一长条 —— 用户 2026-08-14 的原话是「账号信息太长」。
   * 名字和退出收进头像菜单，余额收成一颗**只有数字**的点数键（解释全在 title 上）。
   *
   * 边框统一走 #363636 那一档，不另起 rgba(255,255,255,.08) ——
   * 差 8% 白的一道发丝边，在我们这套底色上分不出来，多一个变量不如少一个。
   *
   * 整条顶栏是**一条 32 高的带子（16–47）**，左右两组同高同上下沿。
   * 左胶囊原来做成 40 高、圆角 12、padding 4，于是顶栏左右两边上下沿差了 4px。
   * 修的是 .pill 和 body.cvtop > header 的高，不是这儿。
   * 图标不动：14px 的 svg 出来的墨迹是 11×12。
   */
  .tb,.tp{height:32px;box-sizing:border-box;border:1px solid var(--c363636);border-radius:8px;
    background:var(--c262626cc);color:var(--cf7f7f7);font-size:13px;font-family:inherit;
    display:flex;align-items:center;cursor:pointer;padding:0;
    transition:background-color .15s cubic-bezier(.4,0,.2,1),
      border-color .15s cubic-bezier(.4,0,.2,1),color .15s cubic-bezier(.4,0,.2,1)}
  .tb{width:32px;justify-content:center}
  .tp{gap:4px;padding:0 10px;white-space:nowrap}
  .tb:hover,.tp:hover{background:var(--c363636cc);border-color:var(--c363636)}
  /* 「分享与发布」浮层（10-15）：
     钮下方 8、右缘对齐，360 宽（含 1px 边）、内边 8、圆角 16、毛玻璃 16；小标题 14/500 白 60% 左缩 8；
     行 = 内边 8、间距 12、圆角 12、高 56.5，悬停 白 10%；图标块 40×40 圆角 8 白 15%、图标 16；标题 14/500、说明 12/16.5 白 70%。字和图标是我们的 */
  #shm{position:fixed;z-index:300;width:360px;box-sizing:border-box;padding:8px;
    background:var(--c262626);border:1px solid var(--c363636);border-radius:16px;backdrop-filter:blur(16px);
    box-shadow:0 4px 10px #00000040,0 2px 4px #0000004d;animation:popFade .15s cubic-bezier(0,0,.2,1);user-select:none}
  #shm .shm-col{display:flex;flex-direction:column;gap:8px}
  #shm .shm-h{padding-left:8px;font-size:14px;font-weight:500;line-height:20px;color:var(--cffffff99)}
  #shm .shm-row{display:flex;align-items:center;gap:12px;width:100%;padding:8px;border:0;border-radius:12px;
    background:none;color:var(--cfff);font:inherit;text-align:left;cursor:pointer;transition:background-color .15s cubic-bezier(.4,0,.2,1)}
  #shm .shm-row:hover{background:var(--cffffff1a)}
  #shm .shm-ic{flex:none;width:40px;height:40px;border-radius:8px;background:var(--cffffff26);display:flex;align-items:center;justify-content:center}
  #shm .shm-ic svg{width:16px;height:16px}
  #shm .shm-t{display:flex;flex-direction:column;gap:4px;min-width:0}
  #shm .shm-t b{font-size:14px;font-weight:500;line-height:20px}
  #shm .shm-t i{font-style:normal;font-size:12px;line-height:16.5px;color:var(--cffffffb3)}
  /* 「分享链接」弹窗：480 宽、边 1、圆角 16；背后 黑 50% + 模糊 3；
     头 高 53（内边 16、底边 1）标题 14/500，✕ 20×20 距右 12 距上 16；
     第一块 内边 24/24/0：一行 40 高、间距 8 —— 链接框（左右 12、边 1、圆角 8、白 5%，字 13 灰 #919191 截断）+ 复制钮 98×40（反色、左右 12、图标与字间距 4、字 14）；
     分隔线上下各 24；第二块 内边 0/24/24：小标题 13 白，间距 12，一行 32 高：左 13 灰、右下拉 160×32（内边 4/12、圆角 8、白 5%、字 13）；
     下拉**向上**弹、距钮 4、右缘对齐：200 宽、内边 6、边 1、圆角 12；项 高 32（内边 6/8、圆角 6、字 13）、项间 4，选中 白 15%、悬停 白 10% */
  #shlDlg{width:480px;max-width:calc(100vw - 32px);box-sizing:border-box;padding:0;border:1px solid var(--c363636);border-radius:16px;
    background:var(--c262626);color:var(--cfff);box-shadow:0 4px 10px #00000040,0 2px 4px #0000004d;overflow:visible}
  #shlDlg::backdrop{background:#00000080;backdrop-filter:blur(3px)}
  #shlDlg .shl-hd{position:relative;height:53px;box-sizing:border-box;padding:16px;border-bottom:1px solid var(--c363636);
    font-size:14px;font-weight:500;line-height:20px}
  #shlDlg .shl-x{position:absolute;right:12px;top:16px;width:20px;height:20px;padding:0;border:0;border-radius:4px;background:none;
    color:var(--cffffffd9);cursor:pointer;display:flex;align-items:center;justify-content:center}
  #shlDlg .shl-x:hover{background:var(--cffffff1a)}
  #shlDlg .shl-x svg{width:14px;height:14px}
  #shlDlg .shl-b1{padding:24px 24px 0}
  #shlDlg .shl-row{display:flex;align-items:center;gap:8px;height:40px}
  #shlDlg .shl-url{flex:1;min-width:0;height:40px;box-sizing:border-box;display:flex;align-items:center;padding:0 12px;
    border:1px solid var(--c363636);border-radius:8px;background:var(--cffffff0d);font-size:13px;line-height:20.15px;color:var(--c919191)}
  #shlDlg .shl-url span{min-width:0;flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  #shlDlg .shl-copy{flex:none;width:98px;height:40px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:4px;
    padding:0 12px;border:0;border-radius:8px;background:var(--cfff);color:var(--c141414);font:inherit;font-size:14px;line-height:14px;cursor:pointer}
  #shlDlg .shl-copy svg{width:14px;height:14px;flex:none}
  #shlDlg .shl-copy span{white-space:nowrap}
  #shlDlg .shl-sep{height:1px;margin:24px 0;background:var(--c363636)}
  #shlDlg .shl-b2{padding:0 24px 24px;display:flex;flex-direction:column;gap:12px}
  #shlDlg .shl-t{font-size:13px;line-height:20.15px}
  #shlDlg .shl-line{display:flex;align-items:center;justify-content:space-between;height:32px}
  #shlDlg .shl-lbl{font-size:13px;line-height:20.15px;color:var(--c919191)}
  #shlDlg .shl-pick{position:relative}
  #shlDlg .shl-sel{width:160px;height:32px;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;
    padding:4px 12px;border:0;border-radius:8px;background:var(--cffffff0d);color:var(--cfff);font:inherit;font-size:13px;line-height:20.15px;cursor:pointer}
  #shlDlg .shl-sel svg{width:12px;height:12px;opacity:.7}
  #shlDlg .shl-dd{position:absolute;right:0;bottom:calc(100% + 4px);width:200px;box-sizing:border-box;padding:6px;
    border:1px solid var(--c363636);border-radius:12px;background:var(--c262626);box-shadow:0 4px 10px #00000040,0 2px 4px #0000004d;
    display:flex;flex-direction:column;gap:4px;z-index:2;animation:popFade .15s cubic-bezier(0,0,.2,1)}
  #shlDlg .shl-dd[hidden]{display:none}
  #shlDlg .shl-op{height:32px;box-sizing:border-box;display:flex;align-items:center;padding:6px 8px;border:0;border-radius:6px;
    background:none;color:var(--cfff);font:inherit;font-size:13px;line-height:20.15px;text-align:left;cursor:pointer}
  #shlDlg .shl-op:hover{background:var(--cffffff1a)}
  #shlDlg .shl-op.on{background:var(--cffffff26)}
  /* 别人分享来的画布（只读）：收起创作工具和 Agent，顶栏换成「复制项目」。
     选中一张卡也只是选中 —— 卡上那条动作条（#nbar）和底下的生成面板（#gbar）都是动手用的，分享页点卡不出 */
  body.share-view #cbar,body.share-view .agtw,body.share-view #agt,body.share-view [data-share-hide],
  body.share-view #nbar,body.share-view #gbar{display:none!important}
  /* 嵌在 TV Show 详情页「查看制作过程」浮层里（?embed=1，10-15）：顶栏由浮层自己画（片名 + 复制项目 + 关闭），这边整条收掉 */
  body.share-embed > header{display:none!important}
  /* 左边清单只留「画布」那一页：素材是看的人自己的库、Agent 是片主的工作区，都不属于这张分享出来的画布 */
  body.share-view .c-tab[data-ctab="media"],body.share-view .c-tab[data-ctab="agent"]{display:none!important}
  .tb svg{width:14px;height:14px;flex:none}
  .tp svg{width:16px;height:16px;flex:none}
  /* 积分超市那颗的图标是整排唯一一处彩色（原来是青的 rgb(4,202,246)）。
     换成紫粉品牌之后这颗一度直接引 --accent（#b34be8），在这块 #222 的底上
     对比度只有 3.9:1，比原来那枚青的 8.2:1 掉了一半 —— 「不够亮」是量得出来的。
     走 --accent-ic（品牌色当图标用的那一支，#d08bff，6.7:1）。
     **不加发光**：彩色光晕表示选中是反模式（该用 1px 实边 + 更深阴影），
     亮度不够要靠色本身补，不靠在边上糊一圈光。 */
  .tb.cy svg{color:var(--accent-ic)}
  /* 余额见底：整颗转警示色 */
  .tp.low{color:var(--warn)}
  /* 头像那颗是**额度环**：24 的头像，外面套一个 32 的双环、
     inset −4，所以环比头像大一圈；进度环 r=14 / stroke 2 / rotate(-90) / #5ddcff。
     环**只在问得出分母的时候画** —— 所有者报过 PopX 基准，那就有「剩余 ÷ 基准」；
     会员那边只有余额、没有上限，画个环等于凭空造一个分母出来（同上下文余量环，
     没有数就先不画）。 */
  /* 壳就是环本身的 32，
     跟同一排别的小框上下沿齐平，不用再套一层。 */
  /* .tavw 和账号面板（.apan / .ap-*）搬进 account-panel.ts 了，首页和这一页共用（2026-10-13） */
  .tav{position:relative;width:32px;height:32px;border:0;background:transparent;padding:0;
    cursor:pointer;display:flex;align-items:center;justify-content:center}
  .tav img,.tav .ini{width:24px;height:24px;border-radius:50%;background:var(--c2a2a2a);
    display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--ca8a8a8)}
  .tav svg{position:absolute;left:0;top:0;width:32px;height:32px}
  .tav svg circle{fill:none;stroke-width:2}
  .tav svg .trk{stroke:var(--cffffff1a)}
  .tav svg .prg{stroke:var(--c5ddcff);stroke-linecap:round}

`

const PAGE_SRC = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PopxTV</title>
<!-- 主题引导：必须在 <style> 之前跑完，晚一步就会先闪一下夜间再翻白 。
     四份壳各一份（模板里只给色板破了插值那一次，理由见 src/web/theme.ts） -->
<script>try{if(localStorage.getItem('pop_theme')==='light')document.documentElement.classList.add('light')}catch(e){}</script>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 26' fill='none'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='3' y1='4' x2='26' y2='23' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%237155f5'/%3E%3Cstop offset='.48' stop-color='%23b34be8'/%3E%3Cstop offset='1' stop-color='%23ff6b8f'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M5 5.5v8.1c0 5.3 3.2 8.7 7.8 8.7 3.3 0 5.7-1.6 7-4.4 1.1-2.3 3.1-3.7 5.7-3.7' stroke='url(%23g)' stroke-width='4.6' stroke-linecap='round'/%3E%3Cpath d='M20.6 8.2c-1.4 0-2.6 1-2.6 2.3s1.1 2.3 2.6 2.3 2.6-1 2.6-2.3-1.1-2.3-2.6-2.3Z' fill='url(%23g)'/%3E%3C/svg%3E">
<!-- 移动档引导。跟主题那条一样必须赶在 <style> 之前，晚一步就先闪一下桌面版。

     判据是**两个条件任一命中**：移动 UA，或者视口窄过 768。
     宽度不是唯一判据，UA 也不是，少写哪一条都只对一半。

     为什么不用纯 CSS 的 max-width:767px：UA 那一半 CSS 表达不了，
     而写成两套一模一样的规则（一套挂媒体查询、一套挂类）下一个人改一处漏一处。
     一个类当唯一开关，宽度那一半靠底下 mobSync 的 resize 补。

     userAgentData.mobile 排在正则前面：Chrome 那串 UA 里的「Mobile」将来会被冻结，
     客户端提示才是它给的正经答案；正则留着兜住 iOS 和老浏览器。 -->
<script>try{var d=document.documentElement,u=navigator.userAgentData;
d.classList.toggle('mob',(u&&u.mobile===true)||/Android|iPhone|iPad|iPod|IEMobile|BlackBerry|Opera Mini/i.test(navigator.userAgent)||d.clientWidth<768)}catch(e){}</script>
<style>${CSS}</style>
<link rel="stylesheet" href="/director/smart-cut.css">
</head>
<body>
<header>
  <!--
    左组：一颗胶囊装「这是哪一部片」，
    外面跟着视图切换那颗深槽。胶囊里第一格是 logo ——
    这一格 2026-08-28 之前摆的是「接入我的 AI」，当天换成了产品标，
    那颗收进右上角头像面板里去了。
  -->
  <div class="hg">
    <div class="pill">
      <!--
        产品标。这个位置原来是金色的「接入我的 AI」——2026-08-28 用户指的：
        这儿该是产品自己的标，「接入我的 AI」做在账号悬停面板里，
        那颗收进右上角头像面板去了。
        所以这颗不再是「入口」，它就是产品的脸，点一下回首页。

        形状：一块圆角屏幕，中间掏空一个播放三角 ——
        跟 <link rel=icon> 那枚 favicon 同一个形，标签页和顶栏是同一张脸，
        这是它比「随手画一枚」值钱的地方。
        掏空靠 fill-rule="evenodd"：两条子路径叠着，里面那条自动成洞，
        不用画第二种颜色，所以它在任何底色上都对（顶栏浮起来那一档底是透明的）。
      -->
      <span class="pl-wrap" id="plWrap">
        <button class="plogo" id="plBtn" title="PopxTV" aria-label="PopxTV 菜单" data-i18n-aria-label="workflow:appMenu" aria-haspopup="menu"><span class="pl-mark" aria-hidden="true"><svg class="pl-emblem" viewBox="0 0 30 26" fill="none"><defs><linearGradient id="pl-spectrum" x1="3" y1="4" x2="26" y2="23" gradientUnits="userSpaceOnUse"><stop stop-color="#7155f5"/><stop offset=".48" stop-color="#b34be8"/><stop offset="1" stop-color="#ff6b8f"/></linearGradient></defs><path class="pl-orbit" d="M5 5.5v8.1c0 5.3 3.2 8.7 7.8 8.7 3.3 0 5.7-1.6 7-4.4 1.1-2.3 3.1-3.7 5.7-3.7" stroke="url(#pl-spectrum)" stroke-width="4.6" stroke-linecap="round"/><path d="M20.6 8.2c-1.4 0-2.6 1-2.6 2.3s1.1 2.3 2.6 2.3 2.6-1 2.6-2.3-1.1-2.3-2.6-2.3Z" fill="url(#pl-spectrum)"/></svg><span class="pl-word">PopxTV</span></span><svg class="pl-ar" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5L6 7.5L9 4.5"></path></svg></button>
        <div class="pl-pop" id="plPop" role="menu"></div>
      </span>
      <h1 id="title" class="pl-nm" data-i18n="workbench:loading">载入中…</h1>
      <input id="projectTitle" class="pl-title" aria-label="项目名称" data-i18n-aria-label="workflow:projectName" maxlength="120" autocomplete="off" spellcheck="false" value="载入中…">
      <span class="dim" id="meta"></span>
      <!--
        只读牌。管理员（含超管）打开别人的工程时默认锁住，见 roLocked / roBlocked。
        **不写 data-in**：它的显隐要同时看视图和锁两件事，
        写成 data-in 就变成 syncHeader 和 syncRo 两处各管一半，最后是谁后跑谁说了算。
      -->
      <span class="ro-chip" id="roChip" style="display:none"><span id="roTxt"></span><button id="roUn" type="button" title="解除只读（只在这一次会话里有效）" data-i18n-title="workflow:unlockForSession" data-i18n="workflow:unlock">解锁</button></span>
      <!--
        画布下拉。顶栏是「工程名（纯文字）+ 画布名（带 ⌄ 的钮）」两块，
        #title 就是工程名那一块，这颗接在它后面，当前项带 ✓ 标记。

        只在画布屏出现（data-in）：别的屏没有画布这回事，
        挂着一颗切不动的下拉比没有更让人犯嘀咕。
      -->
      <span class="vsep" data-in="canvas"></span>
      <span class="cv-wrap" id="cvWrap" data-in="canvas">
        <button id="cvBtn" title="切换画布" data-i18n-title="workflow:switchCanvas" aria-haspopup="dialog" aria-expanded="false"><span id="cvNm" data-i18n="workbench:canvas">画布</span><svg id="cvArrow" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5L6 7.5L9 4.5"/></svg></button>
        <div class="cv-pop" id="cvPop"></div>
      </span>
      <!--
        这儿原来有一颗「切到另一部片」的下拉。撤掉了 —— 胶囊里只留
        logo + 项目名，**没有换项目的入口**：换项目回 /project 那一页挑，
        那一页就是「影片」页签，本来就在中间那组里。
        留着等于同一件事有两个入口。
        换片的通路本身还在，改成 switchFilm(id)：影片墙、节点目录里的换片都走它。
      -->
    </div>
    <!--
      工作流 / 故事板。**它切的不是视图**：故事板是盖在画布上的一层，
      地址不变、画布不卸载、选中不丢。所以它不进 .tabs，单独一对 32×32 摆在这儿。
      壳 78×40：padding 4 + 32 + gap 4 + 32 + padding 4 + 两条 1px 边。
    -->
    <div class="vpair" id="vpair" data-in="canvas">
      <button data-b="canvas" class="on" title="工作流：节点连成的那张图" data-i18n-title="workflow:workflowHelp"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="3" width="6" height="4.6" rx="1.2"/><rect x="11.8" y="12.4" width="6" height="4.6" rx="1.2"/><rect x="2.2" y="12.4" width="6" height="4.6" rx="1.2"/><path d="M5.2 7.6v4.8M8.2 5.3h3.4a2 2 0 012 2v7.4"/></svg></button>
      <button data-b="board" title="故事板：把这部片的关键元素、文本、图片、视频摊成三栏（Esc 回画布）" data-i18n-title="workflow:storyboardHelp"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.4" y="3.2" width="4.2" height="13.6" rx="1.2"/><rect x="7.9" y="3.2" width="4.2" height="13.6" rx="1.2"/><rect x="13.4" y="3.2" width="4.2" height="13.6" rx="1.2"/></svg></button>
    </div>
  </div>
  <!--
    /project 落地之后（阶段 6），「影片」这个页签换成了指向那一页的链接 ——
    挑片子是那一页的事，跟这条上的「切视图」不是同一类动作，所以它是 <a> 不是 button。
    影片墙那一屏（#v-films）本身留着：一部片都没有时 loadOnce 还会落到它。

    旧「资产」页签已经下线。它和后来的画布左栏「素材」表达的是同一个
    用户意图，却落在两套不同数据上，是删除节点后误以为素材也没了的根源。
    角色 / 场景 / 道具的底层数据仍保留给分镜、提示词和角色库使用，不在顶栏再开一面墙。
  -->
  <div class="tabs" id="tabs">
    <a href="/project" title="回项目管理挑片子" data-i18n-title="workbench:projectBackHint" data-i18n="workbench:project">项目</a>
    <button data-v="canvas" data-i18n="workbench:canvas">画布</button>
    <!--
      「分镜表」这一格撤掉了：分镜表在**脚本节点里**，
      不是顶栏上一个跟画布并列的页签；顶栏上跟画布并列的只有故事板，
      而故事板已经在左边那对 32×32 里了。表本身（#v-table）还在，只是没有入口了。
    -->

    <!-- 成员只有所有者看得见，由 renderWho 决定显不显示 -->
    <button data-v="members" id="tabMembers" style="display:none" data-i18n="workbench:admin">后台管理</button>
  </div>
  <!--
    右组（2026-08-14 重排）：**各自独立**的小框、彼此 gap 8、整排右缘距窗口 16 —
    分享 │ 导出 │ 充值 │ ⚡点数 │ 头像 32（带额度环）│ Agent 药丸。

    分享 + 导出是两个方向（拿回自己手里 / 放到首页给别人照着开工）。

    原来这儿是两个 40 高的胶囊，第二个里塞着「头像 + 名字 + 余额 + 充值 + 退出」一长条 ——
    用户 2026-08-14：「目前我们的账号信息太长」。名字/角色/退出收进头像菜单，
    余额收成一颗只有数字的点数键（解释全挂在 title 上）。

    这儿原来还有一颗「看草稿 / 看成片」下拉，早先撤掉了 —— 哪一档是**每个视频节点自己**
    的事（params.tier），顶栏一个全局开关等于替每个节点猜。整片打包那两档在导出弹窗里。

    Agent 那颗原来不画（对应物是「接入我的 AI」那颗）。
    用户 2026-08-13 推翻了那条决定：「Agent 我们按照有付过费的会员先免费使用，
    后面根据情况再考虑会员问题」。所以两件并存 ——
    「接入我的 AI」（2026-08-28 起在右上角头像面板里）是「把 PopxTV 接进你自己的 AI」，
    这颗是「用 PopxTV 自己的 AI」，
    方向相反的两件事。它排**最后**。
  -->
  <div class="hg r">
    <button id="newFilm" class="tp" data-in="films" title="新建一部影片，自动铺一张空画布" data-i18n-title="workflow:newFilmHelp" data-i18n="workflow:newFilm">＋ 新建影片</button>
    <!-- 分享：三个节点两条连线，我们自己画的（16 格描边，和 SCP_I 同一套写法），显示 14×14 不变 -->
    <button class="tb" onclick="shareMenu(event)" data-in="canvas table" data-share-hide aria-label="分享与发布" data-i18n-aria-label="workflow:sharePublish" title="分享与发布：放到首页，或者给人一个链接" data-i18n-title="workflow:sharePublishHelp"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12.2" cy="3.6" r="2"/><circle cx="3.8" cy="8" r="2"/><circle cx="12.2" cy="12.4" r="2"/><path d="M5.57 7.07 10.43 4.53M5.57 8.93l4.86 2.54"/></svg></button>
    <button class="tp" id="shareCopy" style="display:none" onclick="shareCopyFilm()" title="把这张画布整份复制到你自己名下，复制出来的你可以随便改" data-i18n-title="workflow:copyCanvasHelp"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V3.7a1.2 1.2 0 0 0-1.2-1.2H3.7a1.2 1.2 0 0 0-1.2 1.2v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8"/></svg>复制项目</button>
    <button class="tb" onclick="openExport()" data-in="canvas table" data-share-hide title="导出：下载成片，或把整部片打成一个包带走" data-i18n-title="workflow:exportFilmHelp"><svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 1.8v6.6M4.2 5.9 7 8.7l2.8-2.8M2.4 11.6h9.2"/></svg></button>
    <!-- 充值。图标造型是我们自己的，
         青色 rgb(4,202,246) —— 整排唯一一处彩色。
         我们换了品牌之后这颗走 --accent-ic（CSS 里 .tb.cy 那段写了为什么不是 --accent） -->
    <!-- 悬停开合写成行内属性而不是 addEventListener：这两个元素是模板里的静态节点，
         而脚本在文件末尾，挂监听得先等 DOM ——写在这儿就不用管顺序。
         onclick 照旧留着：触屏和键盘上没有「悬停」这回事，只留悬停等于把这块板子
         从触屏上删掉（收起时同理，点第二下） -->
    <div class="tavw" onmouseenter="apHover(1)" onmouseleave="apHover(0)">
      <button class="tav" id="topAv" onclick="topMenu(event)" aria-label="账号" data-i18n-aria-label="workflow:account"></button>
      <div class="apan" id="topMenuBox"></div>
    </div>
    <!-- 顶栏那颗 Agent 键：图标位换成莎莎的脸（mascot.ts，从 bloub 搬的球），canvas.ts 的 mascotBoot 往 .agt-face 里挂 svg。
         原来那枚双气泡紫图标撤了（用户 2026-09-23）。面板打开时球从这儿飞进面板，关掉飞回来 -->
    <span class="agtw" data-in="canvas"><button id="agtBtn" class="tp" onclick="agtToggle()" title="让 PopxTV 自己的 AI 在这张画布上干活（对着它说话就行）" data-i18n-title="workflow:canvasAssistantHelp"><span class="agt-face" aria-hidden="true"></span>Agent</button></span>
  </div>
</header>

<main>
  <section class="view" id="v-films"><div id="obHome" hidden aria-label="快速开始" data-i18n-aria-label="workflow:quickStart"></div><div id="films"></div></section>

  <!--
    成员视图，只有所有者看得到。它解决的是「所有者看不到有人在花钱」——
    一个人在建出第一部影片之前就已经在扣点了，而在那之前他在所有按影片算的地方
    都是隐形的。纯只读。
  -->
  <section class="view" id="v-members"><div id="members"></div></section>

  <section class="view" id="v-canvas">
    <div id="canvasWrap">
      <!-- #wcut 是连线上那把剪刀。放在 #nodes 后面 = 压在卡片之上，
           不然线从卡片底下穿过去的时候剪刀会被卡片盖掉半个。 -->
      <div id="stage"><svg id="wires"><g id="wbase"></g><g id="wflow"></g></svg><div id="nodes"></div><div id="wcut"></div><div id="marquee"></div></div>
      <!-- 空画布引导。**放在 #stage 外面**：#stage 整层被 transform 缩放和平移，
           而这一组是固定钉在视口正中的，跟着缩就成了「画布上的一个物件」。
           内容由 canvas.ts 的 drawEmpty() 填，0 节点时才显形。 -->
      <div id="emp" class="off"></div>
      <div id="createWait" role="status" aria-live="polite"><div class="cr-in">
        <i class="cr-spin" aria-hidden="true"></i><b data-i18n="workflow:creatingProject">正在创建项目</b>
        <span data-i18n="workflow:canvasWillOpen">画布准备好后会自动进入</span><button onclick="retryFilmCreation()" data-i18n="workbench:retry">重试</button>
      </div></div>
    </div>
    <!-- 150×110。真正的 width/height/viewBox
         由 canvas.ts 的 drawMap() 每次重画时现写，这儿这两个数只是首帧还没画时的占位。
         外面那层壳分出来：实底 / 毛玻璃 / 1px 边 / 圆角 / 裁剪 / 定位全在壳上，
         svg 只管画内容（原因写在 canvas.ts 的 #mapBox 那段） -->
    <div id="mapBox"><svg id="minimap" width="150" height="110"></svg></div>
    <div id="linkTip"></div>
    <!--
      节点上面那条标题。**不能画在节点里面** ——
      它是固定 24px 高、不跟画布缩放缩的，而 #stage 整层是被 transform 缩的。
      内容由 canvas.ts 的 drawTitles() 填，位置由 syncTitles() 每帧现算。
    -->
    <div id="titles"></div>
    <div id="nbar"></div>
    <!--
      选中两个以上之后浮在选区上方那条。
      排布 | 保存到素材 创建副本 | 批量下载 打组▾。
      内容由 canvas.ts 的 mbarHTML() 填，位置由 syncMbar() 每帧现算。
    -->
    <div id="mbar"></div>
    <!--
      多选选区那道虚线框。比选中卡的外接框大一圈，
      四边留白不等（左右 45 / 上 56 / 下 20），整层 pointer-events:none。
      位置由 canvas.ts 的 syncMbar() 每帧现算，工具条和加号都挂在它的边上。
    -->
    <div id="msel"></div>
    <!--
      多选选区右侧那颗加号。按住往外拖 = **一次拉 N 条线**，
      一个选中节点一条；松在空白处弹「引用选中的 N 个…节点」那张菜单。
      位置由 canvas.ts 的 syncMbar() 跟着选区外接框现算，命中区 80×80、里面那颗 24×24。
    -->
    <div id="mplus"><i></i></div>
    <!--
      选中一个组框之后浮在框上方那条。
      色点 排布 | 解组 批量下载。跟 #mbar 是同一套壳。
      内容由 canvas.ts 的 gtbHTML() 填，位置由 syncGtb() 每帧现算。
    -->
    <div id="gtb"></div>
    <div id="gbar"></div>
    <!--
      视频卡按下「剪辑」之后接管生成条那个位置的时间线条。
      337 + 轨道宽、轨道就是卡宽；里面是 12 格胶片 + 白框选区 + 时长药丸 + 播放头 + 五颗键。
      内容由 canvas.ts 的 openClip() 填，位置由 syncClip() 每帧现算。
      开着的时候 #nbar 和 #gbar 都让位（Esc 收掉之后动词条才回来）。
    -->
    <div id="vclip"></div>
    <!--
      视频卡按下「裁剪」之后盖在卡面上的那一层。
      跟上面那条剪辑分工不同：剪辑接管卡底下那条，裁剪盖在画面上。
      它自己是个 0x0 的锚点，里面两层坐标 —— 台跟画布一起缩，底下那颗药丸不缩。
      内容由 canvas.ts 的 openVcrop() 填，位置由 syncVcrop() 每帧现算。
    -->
    <div id="vcrop"></div>
    <!--
      「参考」点开之后那条模式条。
      294×56 @(653,12)：653+147=800，正好是 1600 视口的正中 ——
      跟「标记」那条 316×56 @(642,12) 一样是**顶端居中**，不是钉死的 x。
      内容由 canvas.ts 的 startRefPick() 填。
    -->
    <div id="refbar"></div>
    <!--
      文本节点进编辑态之后头顶那条富文本工具条。
      535×50、十二颗五分隔，**只在编辑态出**：单击只是选中，双击才进编辑、条才挂上来。
      内容由 canvas.ts 的 tbarHTML() 填，位置由 syncTbar() 每帧现算。
      形状写在 .rtb 上而不是 #tbar 上：「展开编辑」全屏层里那条是同一件东西（少一颗）。
    -->
    <div id="tbar" class="rtb"></div>
    <!--
      条上最后一颗「展开编辑」开出来的全屏层。
      fixed inset-0 / z400，顶条 56 + 正文一栏 768 居中。内容由 canvas.ts 的 openFull() 填。
    -->
    <div id="tfull"></div>
    <div id="gpop"></div>
    <!--
      生成条上那排参考图小方块，鼠标压上去在**正上方**浮出的大预览
      （170×170）。
      非画在 .g-up 里面：那一行是 overflow-x:auto 的滚动条，浮层长在里面会被裁掉。
      位置由 canvas.ts 的 showGPrev() 现算，跟 #gpop 同一套（相对 #canvasWrap）。
    -->
    <div id="gprev"></div>
    <!--
      右键菜单 / ＋ 菜单 / 条上那几颗 ⌄ 共用的这一张（canvas.ts 的 showMenu）。

      **摆在 #gpop 后面**，理由和下面 #dockPop 那句一样：它和 #gpop 同是 z300，
      同级只能靠文档顺序分先后。portal 的做法是后开的追加在 body 末尾，
      于是天然「后开的在上面」；我们这几层是写死在模板里的固定 div，
      不挪位置的话「悬停条上的 ⌄」永远压在早就开着的设置浮层底下（实测数字在 canvas.ts 的 #menu 那段）。
    -->
    <div id="menu"></div>
    <div id="slash"></div>
    <!--
      提示词框里打「@」弹的素材面板。
      **两列**：左边是这个节点自己那几条引用 + 四行种类导航，
      点一行往右长出第二列 —— 整部片里这一种的所有节点，挑一个顺手把线接上。
      两列的壳画在里层的 .m-col 上，这一层只是个 flex 容器。
    -->
    <div id="ment"></div>
    <!--
      画布外壳的两条工具条。内容由 canvas.ts 的 drawBars() 填，不写在这儿 ——
      八个纯图标按钮全是内联 SVG，摊在 HTML 模板里会把这一段撑到读不了。

      形状：
      底部条居中、bottom:12、50 高、圆角 12、32×32 的图标 pitch 40；
      左下角条 bottom:12 left:16、40 高、透明底、28×28 的图标 pitch 32。
    -->
    <div class="cbar" id="cbar"></div>
    <div class="cbar-l" id="cbarL"></div>
    <!--
      底部条那几颗弹出来的浮卡（素材库 240×163.7 / 教程 104×154.6 / 移动 168×86.3），
      和贴着工具条上方 12px 的快捷键面板 1152×437。内容由 canvas.ts 现填。
      摆在 .cbar 后面 —— 它们要盖住工具条，同级靠文档顺序压过去比堆 z-index 稳。
    -->
    <div id="dockPop"></div>
    <div id="keysPanel"></div>
    <!-- 新建节点之后跟着光标走，点一下才落地 -->
    <div id="place"></div>
    <!--
      画面编辑（裁剪 / 旋转与镜像 / 标注）。整块盖满视口，不是 dialog ——
      裁剪要一大片地方摆图，缩在弹窗里就得靠猜。内容由 canvas.ts 的 openPicEditor 填。
    -->
    <div id="ped"></div>
    <!-- 上游图片操作：列表、参数、蒙版与运行结果共用这一层。 -->
    <div id="iop"></div>
  </section>

  <!--
    左侧工作区面板。**故意放在 #v-canvas 外面**：
    它一开，整块 #v-canvas 往右挪 280，画布上那一堆浮层（标题条、动词条、菜单、
    放置提示）跟着一起走，各自按屏幕坐标算的位置一行都不用改。
    塞在里面的话，就得挨个给它们补一个 280 的偏移 —— 漏一个就错一个。
    显不显示由 CSS 判：#v-canvas 同时有 .on（当前是画布这一屏）和 .catOn（面板开着）。
  -->
  <div id="cat"></div>

  <!--
    右栏 Agent（400 宽的右侧抽屉）。

    原来的决定是「不做右侧 Agent 对话」，
    理由是我们的用户自带 AI。用户 2026-08-13 改了主意：自带 AI 的那条路
    （「接入我的 AI」→ /account → /skill.md）照旧留着，同时给没自带的人做这一条。
    两条并存，不是替换。

    和 #cat 一样**故意放在 #v-canvas 外面**、也是同一个理由：它是把画布挤开的一格，
    不是浮在画布上的一层 —— 浮着的话它盖住的正好是右边那一列节点。
    内容由 canvas.ts 的 agtDraw() 填。
  -->
  <div id="agt"></div>

  <!--
    二次确认弹层。**故意不放在 #agt 里面**（2026-09-01 用户报「从素材库移除删除不掉」的根因）：
    #agt 关着的时候是 opacity:0 + transform:translateX(100%) + pointer-events:none，
    而 agtAsk 的遮罩是 position:fixed —— 祖先一有 transform，fixed 就被关进那个盒子里，
    连同 opacity:0 一起，弹窗根本画不出来也点不着。
    左栏素材页的「从素材库移出」「删除文件夹」都在抽屉没开过的时候按，
    于是 agtAsk 拿不到 #agtAskMask、直接 resolve(false)，一声不吭什么也没发生。
    内容由 canvas.ts 的 agtAsk() 第一次要用的时候填。
  -->
  <div id="ask"></div>

  <!--
    故事板。和 #cat 一样**故意放在 #v-canvas 外面**，
    但理由反过来：它是要盖住画布连同左栏一起的一层，搁在里面就会跟着左栏那 280 一起挪。

    三栏用绝对定位分 1/3，不是 flex + gap —— 缝是「后两栏各让 12」让出来的
    （left 401.333 而 33.3333% 是 389.3），所以中右两栏比左栏窄 12。
    flex 平分做不出这个不等宽。
  -->
  <div id="board"><div class="bd-in" id="bdIn">
    <div class="bd-col bd-l">
      <div class="bd-p bd-keys">
        <div class="bd-h5">
          <div class="bd-drop"><button id="bdKind"></button></div>
        </div>
        <div class="bd-chips" id="bdChips"></div>
      </div>
      <div class="bd-p">
        <header><h3 data-i18n="workbench:text">文本</h3></header>
        <div class="bd-body" id="bdTexts"></div>
      </div>
    </div>
    <div class="bd-col bd-m">
      <div class="bd-p">
        <header><h3 data-i18n="workbench:image">图片</h3><div class="bd-acts">
          <button class="bd-ico bd-big" data-big="m" onclick="bdBig('m')" title="这一栏占满整版，另外两栏收起来"><svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.6 1.8h3.6v3.6M5.4 12.2H1.8V8.6M12.2 8.6v3.6H8.6M1.8 5.4V1.8h3.6"/></svg></button>
        </div></header>
        <div class="bd-body" id="bdImgs"></div>
      </div>
    </div>
    <div class="bd-col bd-r">
      <div class="bd-p">
        <header><h3 data-i18n="workbench:video">视频</h3><div class="bd-acts">
          <button class="bd-pill" id="bdVk" title="挑出成片，或者只看片段" data-i18n-title="workflow:chooseCutHelp"></button>
          <button class="bd-ico bd-big" data-big="r" onclick="bdBig('r')" title="这一栏占满整版，另外两栏收起来"><svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.6 1.8h3.6v3.6M5.4 12.2H1.8V8.6M12.2 8.6v3.6H8.6M1.8 5.4V1.8h3.6"/></svg></button>
        </div></header>
        <div class="bd-body" id="bdVids"></div>
      </div>
    </div>
  </div></div>
  <div id="bdPop"></div>

  <section class="view" id="v-table">
    <div id="tableWrap"><table>
      <thead><tr>
        <th>镜</th><th data-i18n="editing:finalPrompts">最终提示词</th><th data-i18n="workflow:stillFrame">静帧</th><th data-i18n="workbench:video">视频</th><th data-i18n="workflow:plot">情节</th><th data-i18n="editing:shotSize">景别</th><th data-i18n="workflow:cameraPosition">机位</th><th data-i18n="nodes:cameraMovement">运镜</th>
        <th data-i18n="workflow:characterMotion">角色动作</th><th data-i18n="workflow:expression">神情</th><th data-i18n="workbench:prop">道具</th><th data-i18n="workbench:location">场景</th>
        <th class="watch" data-i18n="workflow:lightingMood">光线与氛围</th><th data-i18n="workflow:dialogueLine">台词</th><th data-i18n="editing:soundEffects">音效</th><th data-i18n="workbench:seconds">秒</th><th></th>
      </tr></thead>
      <tbody id="rows"></tbody>
    </table></div>
  </section>
</main>

<div id="welcome"><div class="box">
  <h2 data-i18n="workflow:createByTalking">这里是用「说话」做片子的</h2>
  <p class="sub" data-i18n="workflow:createByTalkingHelp">可以直接使用画布助手，也可以接入自己的 Claude 或 Codex。AI 渠道由实例所有者统一配置。</p>
  <div class="two">
    <div><b data-i18n="workflow:planThenGenerate">先聊创意，再确认生成</b><span data-i18n="workflow:planThenGenerateHelp">用画布助手整理故事、角色和分镜。运行模型前核对参数与报价，生成结果和任务记录会保留在项目里。</span></div>
    <div><b data-i18n="workflow:refineOnCanvas">画布用来调好它</b><span data-i18n="workflow:refineOnCanvasHelp">做出来哪一镜不对，在画布上改那一处、重抽那一张。画布不是用来从零搭片子的，是用来把片子变好的。</span></div>
  </div>
  <!-- 原来这儿第一颗是「先接上我的 AI →」（跳 /account）。2026-08-15 按用户口径拆了：
       接入这件事在产品里曾经有五处入口（首页四处 + 这一颗），首页那四处同一轮全删了，
       留下的唯一一处在顶栏（2026-08-28 之前是最左边那颗金色的，之后在头像面板里）。
       首次进来先被推去接入，也不再成立了 ——
       画布右栏的 Agent 是现成能用的，人可以什么都不装就开工。 -->
  <div class="go">
    <button class="btn" onclick="welcomeGo('')" data-i18n="workflow:start">开始</button>
  </div>
</div></div>

<!-- dlgX 是给弹窗自己往标题条上挂东西的空槽。眼下只有「历史资产」用它，
     挂的是那条 −／100%／＋ 的缩略图缩放（那条在头里，不在页签行里）。
     平时是空的，占不了位；每次开弹窗由 canvas.ts 的 close 事件清干净 -->
<div id="shm" hidden></div>
<dialog id="shlDlg" aria-label="分享链接" data-i18n-aria-label="workflow:shareLink"></dialog>
<dialog id="dlg"><div class="dlg-h"><b id="dlgT"></b><span class="spacer"></span>
  <span id="dlgX"></span>
  <button id="dlgXb" onclick="dlgClose()" data-i18n="workbench:close">关闭</button></div>
  <div class="dlg-b" id="dlgB"></div>
</dialog>
<!-- 看大图的灯箱：
     整屏 z700、底 rgba(0,0,0,.8)，画面 85vw × 80vh 圆角 8，
     关闭钮在右上角**外面** −12/−12。内容由 page.ts 的 zoom() 填 -->
<div id="lbox"><div class="lb-w">
  <button class="lb-dl" id="lbDl" title="下载原文件" data-i18n-title="workflow:downloadOriginal">
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path
      d="M8,2.6 V10.4 M4.8,7.2 L8,10.4 L11.2,7.2 M2.6,13.4 H13.4"
      fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"
      stroke-linejoin="round"/></svg>下载原文件</button>
  <button class="lb-x" onclick="lbClose()" title="关闭（Esc）" data-i18n-title="workflow:closeEsc">
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4,4 L12,12 M12,4 L4,12"
      fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
  <div class="lb-s" id="lbS"><div class="lb-i" id="lbI"></div></div>
</div></div>
<!-- 组工具条上「整组执行」按下去之后那张确认卡。
     344×156.7 的模态，内容由 canvas.ts 的 grcOpen() 填。
     **摆在这儿而不是 v-canvas 里面**：它是 position:fixed 的整屏遮罩，
     而画布那一屏里 #stage 整层挂着 transform —— 祖先一有 transform，
     fixed 就被关进那个盒子里，遮罩盖不满屏（CLAUDE.md 里记着这一坑）。 -->
<div id="grc"></div>
<div id="toast"></div>

<script>
/*
 * 冻住记录的前哨（10-16）。那天几次冻住都是「切回这一页 → 立刻冻住」，连整拉的数据都没等到；
 * 冻 120 秒那次缓过来的一瞬间，用户冻住时按的 F5 也生效了，长任务报告没来得及发就刷没了。
 * 所以切回可见之后 8 秒内，每个**开始执行**的动画帧 / 定时器回调、「切回可见」监听器都记一笔名字 ——
 * 冻住之前的最后一条足迹就是那个回调，不用等它缓过来。只在这 8 秒里记，平时只多一层函数包装。
 * 必须装在所有代码之前：后面排的回调才包得到。**只记不改行为**：回调原样调、返回值和 id 原样交回，cancel / clear 照常管用。
 * 冻住记录本身那一拍心跳（canvas.ts stallWatch）走 __stallNative 的原生 setInterval，不进足迹，免得刷掉别的。
 */
;(() => {
  let until = 0
  const P = performance
  const tag = (f) => {
    if (typeof f !== 'function') return 'str'
    if (f.name) return f.name
    try { return String(f).replace(/\s+/g, ' ').slice(0, 60) } catch (e) { return 'anon' }
  }
  const mark = (k, f) => { if (P.now() < until && window.stallCrumb) { try { window.stallCrumb(k, tag(f)) } catch (e) {} } }
  document.addEventListener('visibilitychange', () => { until = document.visibilityState === 'visible' ? P.now() + 8000 : 0 }, true)
  const raf = window.requestAnimationFrame.bind(window)
  const st = window.setTimeout, si = window.setInterval
  window.__stallNative = { setInterval: si.bind(window) }
  window.requestAnimationFrame = (cb) => raf(typeof cb === 'function' ? (t) => { mark('raf', cb); return cb(t) } : cb)
  const wrapT = (orig, k) => function (cb, ms) {
    if (typeof cb !== 'function') return orig.apply(window, arguments)
    const rest = Array.prototype.slice.call(arguments, 2)
    return orig.call(window, function () { mark(k, cb); return cb.apply(this, arguments) }, ms, ...rest)
  }
  window.setTimeout = wrapT(st, 'timeout')
  window.setInterval = wrapT(si, 'interval')
  const ael = EventTarget.prototype.addEventListener, rel = EventTarget.prototype.removeEventListener
  const wrapped = new WeakMap()
  EventTarget.prototype.addEventListener = function (type, fn, opt) {
    if (type === 'visibilitychange' && typeof fn === 'function') {
      let w = wrapped.get(fn)
      if (!w) { w = function (e) { mark('visfn', fn); return fn.call(this, e) }; wrapped.set(fn, w) }
      return ael.call(this, type, w, opt)
    }
    return ael.call(this, type, fn, opt)
  }
  EventTarget.prototype.removeEventListener = function (type, fn, opt) {
    return rel.call(this, type, (type === 'visibilitychange' && typeof fn === 'function' && wrapped.get(fn)) || fn, opt)
  }
})()
const $ = (s) => document.querySelector(s)
const entryParams = new URLSearchParams(location.search)
const createFilmHref = () => '/canvas?newProject=true&createWorkspace=true'
let creatingFilm = entryParams.get('newProject') === 'true' &&
  entryParams.get('createWorkspace') === 'true' && !entryParams.get('film')
const createFolderId = creatingFilm ? (entryParams.get('folderId') || '') : ''
let filmId = creatingFilm ? '' : (entryParams.get('film') || '')
if (creatingFilm) document.body.classList.add('creating-film')
/**
 * 当前在看这部片的哪一张画布。**记在浏览器里，不记在服务端** ——
 * 存服务端的话，两个标签页开同一部片会互相把对方切走，而且两边各自看都正常。
 *
 * 按片存（键带 filmId）：换回一部片应当回到上次那张，那是他离开时的现场。
 * 值可能是过期的（另一个标签页把这张删了），所以只当**建议**发出去，
 * 认不出来时服务端退回第一张、把真正的那张回给我们（server.ts 的 myCanvas）。
 */
const cvKey = (id) => 'popxtv.canvas.' + id
let canvasId = filmId ? (new URLSearchParams(location.search).get('canvas') || localStorage.getItem(cvKey(filmId)) || '') : ''
/**
 * 进来先看哪一屏。**没带 ?film= 就一律去影片墙**，不管上次停在哪。
 *
 * 之前是无条件恢复上次的视图，于是登录后直接落进上一部片的画布 ——
 * 一个刚登录的人看到的是一张陌生的图，而且不知道从哪回到「我有几部片」。
 * 只有带着 ?film= 进来（点封面、或者别人发的链接）才尊重上次那个选择。
 */
let view = creatingFilm || filmId ? 'canvas' : 'films'
let adminEntryPending = entryParams.get('admin') === '1'
// 旧资产墙已经下线。迁走历史视图值，否则曾停在那一屏的人刷新后会落进不存在的页面。
if (view === 'assets') view = filmId ? 'canvas' : 'films'
let data = null, films = [], me = null, timer = null
/*
 * 进度这一维**单独走一条窄路**：只问在途的那几个任务，2.13 秒一趟，任务一完就停。
 * 那条链在下面的 pollTasks / syncTaskPoll，这两个是它的全部状态。
 */
const TASK_POLL_MS = 1000
let taskTimer = null, taskIds = []
/* 闲着 + 页面在后台，那一棒没排出去。切回来的时候要靠它知道「欠了一次」，见 loadOnce 末尾 */
let idleSuspended = false
// 资产不跟着某一部片走，自己拉自己存。null = 还没拉过，跟「拉到了但一个都没有」不是一回事
let assetList = null
/**
 * 影片墙看全站还是只看自己。**默认只看自己的，所有者也一样。**
 *
 * 用户实测的原话是「测试用户新建的工程，我的账户也能显示了？理论上应该账号分离」——
 * 别人的半成品混进自己那面墙，多几个人就没法用了。所有者仍然管得着每一部片
 * （能查、能删、能对账），只是得自己把这个开关打开，而不是被动看着一堆不是自己的东西。
 */
let showAll = localStorage.getItem('popxtv.allFilms') === '1'
/*
 * 两面墙**各自一个开关**。
 *
 * 原来是一个开关管两面，写的理由是「分成两个会出现解释不通的中间态」。那条理由输了：
 * 用户为了看一眼成员的项目把影片墙那个勾打开，勾是记在 localStorage 里的，
 * 于是**资产墙从此也变成所有人的**——他再进资产屏看到的是一墙别人的角色，
 * 而他要的是「用户的资产要做账号隔离，即便是超管」。
 * 中间态解释得通，悄悄换掉另一面墙的作用域解释不通。
 */
let showAllAssets = localStorage.getItem('popxtv.allAssets') === '1'
/**
 * 「只看某个成员的工程」，值是他的 sub。空 = 不筛。
 *
 * **故意不写进 localStorage**：它是从管理台点进来的一次性视角，不是他的常态。
 * 记住的话，明天他从顶栏点「影片」进来看到的是别人的一墙片子，而且不知道为什么。
 */
let memberOnly = ''
/**
 * 「看得到别人东西」的判据。**只有一处**，别在别的地方自己写 role 等于 owner ——
 * 那样写的每一处都会把管理员判成外人，而权限是 2026-09-02 才有的，
 * 之前所有 owner 判断都是在「除了所有者没有第二个人进得来」的前提下写的。
 *
 * 服务端那半在 scopeOf：超管不过滤，管理员过滤成「他管得着的人 + 他自己」，
 * 普通成员传了 all=1 也还是只有自己的。所以这边放开不等于放权，
 * 放开的只是「发不发这个参数」；真正的闸在服务端。
 */
const canSeeOthers = () => !!(me && (me.role === 'owner' || (me.admin && me.admin.pages && me.admin.pages.length)))
const scopeQ = (wall) =>
  ((wall === 'assets' ? showAllAssets : showAll) && canSeeOthers() ? '?all=1' : '')
const assetManageUrl = () => '/assets?manage=1' + (scopeQ('assets') ? '&all=1' : '')
window.assetEndpoint = (id) => {
  if (view === 'assets' || !data || !data.film) return '/assets/' + id + '?manage=1'
  return '/assets/' + id + '?filmId=' + encodeURIComponent(data.film.id)
}
// 按人筛的时候必须看全站，不然筛出来的只会是自己那几部
const filmsUrl = () => '/films' + (memberOnly ? '?all=1' : scopeQ('films'))

/*
 * 系统提示（254×50 @673,60 z9999）
 * 搬到了顶部居中 —— 为什么必须从右下角搬走，CSS 那段里写了（遮挡 / 看不到各一件）。
 *
 * **签名一个字都没动**：toast(msg, bad)。page.ts 34 处 + canvas.ts 165 处调用点一处都不用改，
 * 第二个参数传真值照旧是红的。顺手多认两种写法：
 *   - 字符串 'ok' / 'warn' / 'bad' / 'info' —— 挑颜色和图标（默认 info，青色）
 *   - 对象 {kind, ms, hold} —— ms 自己定倒计时；hold 是长驻，只有「正在重连…」用
 * 返回值是**收掉它**那个函数，长驻的靠它收。
 */
const TOAST_MAX = 3     // 同时最多三条，再多就是刷屏，先收最老的（长驻那条不算）
const TOAST_MS = 4200   // 13px 一句话读完约两秒，留一倍；鼠标压上去会暂停，读不完的自己停
const TOAST_ART = {
  info: '<circle cx="8" cy="8" r="6"/><path d="M8 7.3v3.9"/><path d="M8 5.1v.01"/>',
  ok: '<circle cx="8" cy="8" r="6"/><path d="m5.4 8.3 1.8 1.8 3.4-3.7"/>',
  warn: '<path d="M8 2.7 14 12.9H2z"/><path d="M8 6.3v3"/><path d="M8 11.1v.01"/>',
  bad: '<circle cx="8" cy="8" r="6"/><path d="M8 4.8v4.1"/><path d="M8 11.2v.01"/>',
  hold: '<path d="M8 2.2a5.8 5.8 0 1 1-5.75 6.63"/>',
}
const toastKind = (v) =>
  (v === 'ok' || v === 'warn' || v === 'bad' || v === 'info' ? v : v ? 'bad' : 'info')
/**
 * 顶部居中这一带我们自己也有条子：参考模式条 #refbar（top 12、高 56）、落位条 #place（top 0）。
 * 提示盖在它们上面就又是一次「遮挡」，所以每次开之前量一遍它们的下沿，往下让开 8。
 * 用 getClientRects().length 判可见 —— offsetParent 对 position:fixed 的 #place 恒为 null，
 * 拿它判会以为条子没开。
 */
const toastTop = () => {
  let y = 60
  for (const s of ['#refbar', '#place']) {
    const e = document.querySelector(s)
    if (!e || !e.getClientRects().length) continue
    const b = e.getBoundingClientRect().bottom
    if (b + 8 > y) y = b + 8
  }
  return y
}
const toastLive = new Map()
const toast = (msg, opt) => {
  const o = opt && typeof opt === 'object' ? opt : { kind: opt }
  const kind = toastKind(o.kind)
  const text = String(msg == null ? '' : msg)
  const key = kind + '\n' + text
  // 同一句话连着来第二次不叠第二块，就地记个 ×2 并把倒计时重新上弦
  const live = toastLive.get(key)
  if (live && !o.hold) { live.again(); return live.close }

  const box = $('#toast')
  const d = document.createElement('div')
  d.className = 'tst ' + kind + (o.hold ? ' hold' : '') + (o.dismissible ? ' dismissible' : '')
  // 出错那条读屏软件要打断着读，别的排队读就行
  d.setAttribute('role', kind === 'bad' ? 'alert' : 'status')
  d.innerHTML =
    '<span class="tst-ic"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor"' +
    ' stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    TOAST_ART[o.hold ? 'hold' : kind] +
    '</svg></span><span class="tst-tx"></span><span class="tst-n" hidden></span>' +
    (o.hold ? '' : '<i class="tst-bar"></i>') + (o.dismissible ? ("<button class=\"tst-close\" aria-label=\"" + (window.popH?window.popH("editing:closeNotice"):"关闭提示") + "\">×</button>") : '')
  // 文字走 textContent：提示里带的是模型名、文件名、网关回的原话，不能当 HTML 使
  d.querySelector('.tst-tx').textContent = text
  const bar = d.querySelector('.tst-bar')
  const num = d.querySelector('.tst-n')
  let n = 1
  let gone = false
  const close = () => {
    if (gone) return
    gone = true
    toastLive.delete(key)
    d.classList.remove('on')
    setTimeout(() => d.remove(), 200)   // 等淡出走完，跟 CSS 那条 .18s 对齐
  }
  const again = () => {
    num.hidden = false
    num.textContent = '×' + ++n
    if (!bar) return
    // 重新起那条线 = 重新上弦。**只换 animationName**，不能整条 style.animation 清空 ——
    // 清空会把下面那行内联的 duration 一起带走，CSS 里那份就成了唯一的值
    bar.style.animationName = 'none'
    void bar.offsetWidth
    bar.style.animationName = 'tstRun'
  }
  if (bar) {
    bar.style.animationDuration = (o.ms || TOAST_MS) + 'ms'
    // 倒计时那条线就是发条本身：鼠标压上去 animation-play-state:paused，
    // animationend 自然跟着推后。不另开 setTimeout，两件事就不会各走各的
    bar.addEventListener('animationend', close)
  }
  d.addEventListener('click', () => { if (!o.hold) close() })
  d.__tstClose = close
  const dismiss=d.querySelector('.tst-close');if(dismiss)dismiss.onclick=e=>{e.stopPropagation();if(typeof o.onDismiss==='function')o.onDismiss();close();}
  box.style.top = toastTop() + 'px'
  box.append(d)
  toastLive.set(key, { again, close })
  // 超出 TOAST_MAX 的先收最老的。长驻那条不参与 —— 断网时正好会刷一串失败提示，
  // 不能让它们把「正在重连…」冲掉
  const rest = [...box.children].filter((e) => !e.classList.contains('hold'))
  for (let i = 0; i < rest.length - TOAST_MAX; i++) rest[i].__tstClose()
  requestAnimationFrame(() => d.classList.add('on'))
  return close
}

/**
 * 我们发布新版本的方式就是重启容器，那期间服务大约 30 秒不在。
 * 这一层的活儿是**让那 30 秒对用户只表现为「这下点得有点慢」** ——
 * 不弹红字、不用刷新页面、不用重点一次。
 *
 * 两种失败才重发，别的一律照旧抛出去：
 * - fetch 直接抛：**连都没连上**，请求百分之百没到服务端，重发绝对安全。
 * - 502 / 503 / 504：网关在说「后面那台还没起来」，也没到应用。
 *
 * 400 / 402 / 409 这些是服务端想清楚了才回的，重发只会得到同样的答复。
 *
 * 花钱的请求靠 idempotency-key 兜底。**同一次点击的所有重发共用一个 key**
 * （所以在循环外面生成），服务端认 key 不认次数 —— 见 server.ts 的 firstTime()。
 * 没有它就不敢重发 POST：网络断在半路时，「没送到」和「送到了、活干了、回包丢了」
 * 从客户端这边看长得一模一样，赌错一次就是重复下单重复扣费。
 */
const RETRY_WINDOW = 90000   // 重启实测 30–45 秒，留一倍余量
const RETRY_TIP_AFTER = 3000 // 3 秒内恢复的就别打扰他，闪一下提示比卡一下更烦人
/*
 * 退避封顶。**这个数就是「服务回来了、页面还不知道」的最坏时长。**
 *
 * 2026-09-17 用户说「每次重启用户总是显示重连半天」，量下来这样：
 * 老进程退出 ≤5 秒（server.ts 的 SIGTERM 有硬上限）、新进程 1.2 秒就能应答，
 * 我们自己只占 6 秒；一次重启实测 30 秒，剩下约 24 秒是平台换容器，代码里改不动。
 * 能改的只有这条尾巴 —— 原来封顶 4 秒，等于服务活了之后还要瞎等最多 4 秒。
 *
 * 压到 1 秒的代价是那 30 秒里多发几十个注定失败的请求。它们不花钱、不扣点、
 * 也到不了服务端（进程根本不在），换来的是「一回来立刻活」。
 * 别再压到 1 秒以下：那时候省下的已经小于一次 fetch 的开销，只是在刷日志。
 */
const RETRY_BACKOFF_MAX = 1000
/*
 * **一发请求的硬超时。没有它，上面那个 90 秒窗口是假的。**
 *
 * 2026-09-20 用户报「页面没事显示正在重连，害得我重启了一次服务器」。
 * 服务端从头到尾是好的：线上 901 行日志里 502/503/504 一条都没有、
 * 没有崩溃记录，公网探测十次全 200（0.039–0.060 秒）。错在这儿 ——
 * 浏览器的 fetch **本身没有超时**，而 RETRY_WINDOW 那句判断
 * 只在 fetch **返回之后**才轮得到执行。于是：
 * 前一发已经失败够 3 秒、挂出了「正在重连…」，
 * 下一发挂死在 await fetch 上（合盖、切 WiFi、连接被中间设备静默丢弃 ——
 * 这几种 TCP 要几分钟到十几分钟才报错），循环就停在那一行，
 * 底下的 finally 永远执行不到，**提示一直挂着，哪怕服务早就好好的**。
 * 用户能看到的唯一信号就是那句「正在重连」，于是他去重启了服务器。
 *
 * 所以超时不是优化，是让那 90 秒真的成为一堵墙：每一发都必须在有限时间内
 * 回来或者失败，循环才推得动、窗口才数得下去、提示才收得掉。
 * 同一份代码里 canvas.ts 那条 /api/release 探针早就写了 AbortSignal.timeout(8000)，
 * 漏的只有这条主路。
 *
 * 45 秒是「比任何正常接口都慢、又还能在窗口内重试一次」的取值。
 * 上传另算：body 不是字符串的那几路（深度图回传的是整个文件）本来就该跑很久，
 * 拿 45 秒去掐等于把正常上传判死。
 */
const TRY_TIMEOUT = 45000
const TRY_TIMEOUT_UPLOAD = 600000

const retrying = new Set()
let reconnOff = null
const syncReconn = () => {
  // 这一条是**长驻**的：不倒计时、点不掉、图标自己转，收不收由这儿说。
  // hold 的另一半意思是「刷屏冲不掉它」—— 见 toast() 里那段淘汰
  if (retrying.size && !reconnOff) {
    reconnOff = toast(((window.popT?window.popT("workflow:reconnecting"):"正在重连…")), { kind: 'warn', hold: true })
  } else if (!retrying.size && reconnOff) {
    reconnOff(); reconnOff = null
    /* 断线刚恢复：立刻问一次版本，别等画布那条 30 秒一轮的探针。
       2026-09-23 实测一次发版，公网只 502 了 2.5 秒（12:38:46→48，api 和页面同时断），
       ship.ts 整轮 13.1 秒。可画布要等下一轮探针才知道有新版，
       于是「服务早回来了、页面还停在旧版」最坏能拖到半分钟 ——
       用户说的「重启流程怎么这么慢」就是这一段，不是平台换容器那 2.5 秒。
       typeof 判一下：这层重试是全站共用的，别的屏没有画布那半边。 */
    if (typeof canvasReleasePoll === 'function') canvasReleasePoll()
  }
  // 左侧面板右上角那颗 24×24 的网络灯也认这个状态。
  // 判空是因为它只在画布这一屏存在，别的屏进来时 canvas.ts 那半边还没画过
  if (window.setNetDot) window.setNetDot(retrying.size > 0)
}
const napMs = (ms) => new Promise((r) => setTimeout(r, ms))

/*
 * ---------------------------------------------------------------- 别人的工程默认只读
 *
 * 用户 2026-09-02 的原话：「管理员包括超管 查看别人工程时，
 * 要做卡片素材移动误操作保护，就是不会误操作移动了别人的素材卡坐标保护」。
 *
 * **闸设在 api() 这一层，不是逐颗按钮加判断。** 画布上能写库的入口上百处
 * （拖卡、连边、改字失焦、右键菜单、快捷键、跑生成……），逐个去加，
 * 漏掉的那几处恰好是最贵的那几处 —— 而「漏了一处」和「拦住了」在界面上长得一样，
 * 要等到把人家的图重抽掉才发现。一条路进出，才敢说这句「只读」是真的。
 *
 * roOff 记的是**手动解锁过的那一部**，只活在这一次会话里，不落 localStorage：
 * 误操作保护要是能被一次点击永久关掉，它就只保护到第一次点击为止。
 */
let roOff = ''
/** 正开着的这部片是不是别人的、并且还没解锁。owner 由服务端判（不是自己才带值） */
function roLocked() {
  return Boolean(data && data.film && (data.owner || new URLSearchParams(location.search).get('observe') === '1') && roOff !== data.film.id)
}
/** 片主叫什么，只用来说人话 */
function roOwner() {
  return (data && data.owner && data.owner.name) || (data && !data.owner && me && (me.name || me.username)) || '别人'
}
/*
 * 这一条请求会不会写进「正开着的这部片」。只拦三样：
 *
 *   /films/<正开着的这部>/…  画布、分镜、片名、改设置、跑生成全在这底下
 *   /shots/…                分镜行的路径里不带片 id，但它只可能属于开着的这部
 *   /assets/<这部片名下的>    资产屏管的是自己的那些，只有这部片名下那几条要拦
 *
 * **管理通道故意放行**：复制 / 恢复 / 永久删除，还有把它删进回收站。
 * 那几颗每一颗都自带确认框（永久删除还要手抄片名），是想清楚了才按的，
 * 不是拖鼠标拖出来的；而且回收站里点「看工程」进来的那一部**恰好就是正开着的这部**，
 * 拦了等于把刚做完的后台功能锁死。PATCH 不在里面 —— 改片设置是编辑，不是管理。
 *
 * **跟莎莎说话（/agent/…）也故意不锁。** 这道闸防的是「误操作」——
 * 手滑拖歪一张卡、按到 Delete、点到运行。打一句话给 Agent 不在这一类里：
 * 那是想好了才敲出来的。锁它得到的不是更安全，是「管理员看别人的工程时问不了问题」。
 * （莎莎那头照样能改画布，那是**她**的能力边界，不是这道闸的事。）
 */
const RO_ADMIN = ['copy', 'restore', 'purge', 'shares']
function roBlocked(path, method) {
  if (method === 'GET' || !roLocked()) return false
  const p = path.split('?')[0].split('/').filter(Boolean)
  if (p[0] === 'films' && p[1] === filmId) {
    return p.length === 2 ? method !== 'DELETE' : RO_ADMIN.indexOf(p[2]) < 0
  }
  if (p[0] === 'shots') return true
  if (p[0] === 'assets' && p[1] && data.assets) return data.assets.some((a) => a.id === p[1])
  return false
}

const apiRequest = async (path, opts) => {
  const o = Object.assign({}, opts)
  const method = (o.method || 'GET').toUpperCase()
  /* 拦在发出去之前。**这是整条只读唯一的一道闸**，别在别处再补第二道 */
  if (roBlocked(path, method)) {
    throw new Error(data && data.shareView ? window.popT('workflow:readOnlyShared',{owner:roOwner()}) : window.popT('workflow:readOnlyOwner',{owner:roOwner()}))
  }
  if (method !== 'GET') {
    const key = 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2)
    o.headers = Object.assign({ 'idempotency-key': key }, o.headers)
  }
  const tag = {}   // 这次调用的身份牌，用来在「有几路在重连」里记名
  const started = Date.now()
  let wait = 700
  // 上传本来就该慢（深度图回传的是整个文件），不能拿 45 秒去掐它
  const uploading = Boolean(o.body) && typeof o.body !== 'string'
  try {
    for (;;) {
      let r = null
      /*
       * 每一发套一个自己的 AbortController，而不是 AbortSignal.timeout ——
       * 调用方可能已经传了 signal 进来（画布的深度图、Agent 那两路都传），
       * 两条路都得能掐断这一发，所以把调用方那条转发到我们这条上。
       * 不用 AbortSignal.any 是为了少依赖一个较新的接口。
       */
      const ac = new AbortController()
      // 窗口还剩多少就只给多少：到第 80 秒了再给 45 秒，等于把 90 秒撑成 125 秒
      const left = Math.max(2000, started + RETRY_WINDOW - Date.now())
      const to = setTimeout(() => ac.abort(), (path === '/source/catalog' || path.startsWith('/source/storage/')) && method === 'POST' ? 180000 : uploading ? TRY_TIMEOUT_UPLOAD : Math.min(TRY_TIMEOUT, left))
      const relay = () => ac.abort()
      if (o.signal) {
        if (o.signal.aborted) ac.abort()
        else o.signal.addEventListener('abort', relay, { once: true })
      }
      try { r = await fetch('/api' + path, Object.assign({}, o, { signal: ac.signal })) } catch (err) { r = null }
      finally {
        clearTimeout(to)
        if (o.signal) o.signal.removeEventListener('abort', relay)
      }
      /*
       * **调用方自己掐的那一下不算「服务挂了」。** 不分开的话，
       * 人点了「停止」，这儿会把它当成网络故障接着重发满 90 秒 ——
       * 停止键按下去等于没按，而花钱的那几路还会带着同一个 idempotency-key 再去敲门。
       */
      if (!r && o.signal && o.signal.aborted) throw new DOMException('已取消', 'AbortError')
      // 明确缺配置时直接给配置入口，不能作为服务故障反复等待 90 秒。
      const j = r ? await r.json().catch(() => ({})) : {}
      const configMissing = j && /^(SOURCE_NOT_CONFIGURED|CHANNEL_NOT_CONFIGURED_(LLM|GENERATION))$/.test(j.code || j.error && j.error.code || '')
      const down = !r || r.status === 502 || r.status === 503 || r.status === 504
      if (down && !configMissing && path !== '/source/catalog' && path !== '/admin/agents/probe' && !(path.startsWith('/source/storage/') && method !== 'GET') && !(path.startsWith('/source-media/') && ['POST', 'PUT', 'DELETE'].includes(o.method)) && Date.now() - started < RETRY_WINDOW) {
        if (Date.now() - started > RETRY_TIP_AFTER) { retrying.add(tag); syncReconn() }
        await napMs(wait)
        wait = Math.min(Math.round(wait * 1.6), RETRY_BACKOFF_MAX)
        continue
      }
      if (!r) throw new Error(path === '/admin/agents/probe' ? ((window.popT?window.popT("workflow:connectionInterrupted"):"测试连接中断，本次调用结果未确认；请核对原调用，不要自动重发")) : ((window.popT?window.popT("workbench:networkUnavailable"):"连不上服务，稍后再试一次")))
      retrying.delete(tag); syncReconn()
      if (r.status === 401) {
        location.href = '/oauth/login?returnTo=' + encodeURIComponent(location.pathname + location.search)
        throw new Error(((window.popT?window.popT("workbench:notSignedIn"):"未登录")))
      }
      if (!r.ok) {
        /* 源站连接那组接口回的是 { error: { code, message, requestId } }，不拆开就会显示成 [object Object] */
        const je = j.error && typeof j.error === 'object' ? j.error : null
        const e = new Error((je ? je.message + (je.requestId ? '（' + je.requestId + '）' : '') : j.error) || r.status)
        e.status = r.status
        e.code = je ? je.code : j.code || ''
        e.retryAt = je && typeof je.retryAt === 'number' ? je.retryAt : null
        e.requestId = je ? je.requestId : null
        e.jobId = je ? je.jobId : null
        e.retryAction = je ? je.retryAction : null
        e.providerCode = je ? je.providerCode : null
        e.needTopUp = Boolean(j.needTopUp)
        // 提示词被别处改过那种 409：调用方要能分辨出来，才好给「刷新看看新的」这条出路，
        // 而不是把它当成又一条普通报错弹一下就算
        e.conflict = Boolean(j.conflict)
        e.current = j.current
        e.saved = Boolean(j.saved)
        // 分片上传那条 409 自带「从第几片接着发」。不转出来的话调用方只看得到一个 409，
        // 而它恰恰是**能自己接上**的那种失败（见 server.ts 的 /uploads/chunk）
        e.expect = typeof j.expect === 'number' ? j.expect : null
        obApiError(e)
        throw e
      }
      return j
    }
  } finally {
    retrying.delete(tag); syncReconn()
  }
}
// Track real write completion, including title/shot autosaves outside the graph queue.
const localeWrites = new Set(), localeSaveFaults = new Set()
const api = (path, opts) => {
  const method = String(opts && opts.method || 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD') return apiRequest(path, opts)
  const saving = /^(?:\/films\/[^/]+(?:$|\/graph$)|\/shots\/[^/]+$|\/assets\/[^/]+$)/.test(path) || /\/file$/.test(path)
  const request = apiRequest(path, opts)
  localeWrites.add(request)
  request.then(() => { if (saving) localeSaveFaults.delete(path) }, () => { if (saving) localeSaveFaults.add(path) })
    .finally(() => localeWrites.delete(request))
  return request
}
/*
 * 第二个参数是可选的请求体 —— 不传就还是「空 POST」，跟 2026-08-21 之前一字不差，
 * 所以现有那几十处 post(...) 一个都不用改。
 *
 * 加它是为了让点生成能把**屏幕上那份提示词**一起带走（run 路由的 {prompt, base}）：
 * 以前是空请求体、服务端现读库，于是「失焦存盘」和「run」两发请求的先后顺序
 * 决定了到底拿哪一份去花钱。下单请求要自带全套参数。
 */
const post = (p, body) => api(p, body === undefined
  ? { method: 'POST' }
  : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
/* 眼下只有提示词工作台那两段的自动保存走 PUT（带指纹的幂等写），单开一个是为了不给 post 加分支 */
const put = (p, body) => api(p, {
  method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]))
const media = (p) => p ? '/media/' + p.split('/').map(encodeURIComponent).join('/') : null
const artUrl = (a) => a && a.path ? media(a.path) : null

/**
 * 卡片上那块画面用的地址 —— 服务端缩过的一份，不是原图。
 *
 * 为什么必须分成两个函数：画布上一张卡在 12% 缩放下只显示 74×42，而产物是
 * 2048×1152 的 PNG。降采样的成本按**源像素**算，跟显示多大无关，于是缩得越小越贵；
 * 25 张一起就是 222 MB 位图，把整个页面的 GPU 预算打爆（连画布外面 agentUI 那块
 * backdrop-filter 都会采样失败，底板剩一半黑）。1024 那一档同样 25 张是 55 MB。
 * 整件事的实测数记在 src/thumb.ts 文件头。
 *
 * **只给「卡片上那一块」用。** 看大图、下载、当参考图送出去，一律还是 media()
 * 的原图 —— 那几处要的就是每一个像素。
 *
 * 宽度只能填服务端白名单里那几档（现在是 512 / 1024），填别的会被当没填、发原图回来。
 * 不接受任意值是有意的：一张图刷出几千个缓存文件，每个还烧一次 ffmpeg 的 CPU。
 */
const thumbSrc = (p, w) => { const u = media(p); return u ? u + '?w=' + (w || 1024) : null }
const artThumb = (a, w) => a && a.path ? thumbSrc(a.path, w) : null

/**
 * 存到本地。
 *
 * 直接改 location 而不是开新标签：服务端带了 Content-Disposition: attachment，
 * 浏览器会当下载处理，当前页面留在原地 —— 开新标签反而会闪一个空白窗口。
 * 有卡名就一起送给服务端；服务端保留真实扩展名并清理文件系统禁字符。
 * 没有卡上下文的旧入口仍由服务端按影片 / 镜头起名。
 */
const dl = (p, name) => {
  if (!p) return
  const q = new URLSearchParams({ download: '1' })
  if (String(name || '').trim()) q.set('name', String(name).trim())
  location.href = media(p) + '?' + q.toString()
}
window.dl = dl

// ================================================================ 登录态

/**
 * 点数显示。充值按 1 元 = N 点算出来的余额是浮点数，
 * 原样打出来是「50.109999999999985 点」—— 用户看见的第一反应是我们的账算错了。
 */
const pts = (n) => String(Math.sign(Number(n))*Math.round(Math.abs(Number(n))))

/**
 * 右上角那一排的账号部分。原来是「头像 + 名字 + 余额 + 充值 + 退出」一长条挂在顶栏上，
 * 顶栏只保留头像；名字、后台管理和其他账号操作收进菜单。
 */
function renderWho() {
  if (!me) return
  const owner = me.role === 'owner'
  const name = me.name || me.username || me.sub

  $('#topAv').innerHTML = (me.picture
    ? '<img src="' + esc(me.picture) + '" alt="">'
    : '<span class="ini">' + esc(String(name).slice(0, 1)) + '</span>')
  $('#topAv').title = name + (owner ? ' · 所有者' : '')

  $('#topMenuBox').innerHTML = apPanelHtml(me, { theme: 'toggleTheme()' })

  // 成员那个页签：所有者，加上**拿到后台权限的管理员**（2026-09-02 补的）。
  // 原先只判 owner —— 于是发完权限那个人根本没有入口，权限发出去了等于没发。
  // 判据跟服务端同一套：/api/me 带回来的 admin（服务端算的是 permOf），
  // 这边只是照它画，不自己判「谁算管理员」。
  if (owner || canSeeOthers()) {
    $('#tabMembers').style.display = ''
    // 有人投了分享等着审 —— 这件事得自己冒出来，没人会没事去翻管理台。
    // 没有「审核」这一页的管理员不查：那趟请求他会吃 403，而红点本来也轮不到他管
    if (owner || me.admin.pages.includes('review')) syncReviewDot()
  }
}

/* 改昵称的对话框和面板的悬停开合在 account-panel.ts（两页共用）；这一页改完要重画顶栏（头像首字、面板）再报一声 */
window.apNickDone = (r) => {
  renderWho()
  toast(r.nickname ? window.popT('workflow:nicknameChanged',{name:r.nickname}) : ((window.popT?window.popT("workflow:clearNickname"):"已清掉昵称，显示账号名")), 'ok')
}

/*
 * 白天／夜间。切的是 documentElement 上的一个类，色板那 130 阶跟着换（见 src/web/theme.ts）。
 *
 * 记在 localStorage 而不是库里：这是**这台机器上这块屏**的事，
 * 同一个人在笔记本上要白天、在工位的大屏上要夜间，是常事；
 * 记进账号等于让他每换一台机器就被翻一次。代价是换机器要再选一次，
 * 这一条写在行的 title 上，不让人以为是掉了设置。
 *
 * 这儿只翻类、不碰 DOM：那颗轨和日月两枚图标都是纯 CSS 跟着 :root.light 走的，
 * 所以面板开着点也当场就动 —— 面板本身只在拿到 me 的时候渲一次，指望重渲会停在旧图标上。
 */
/*
 * 三个字面量原来**漏了引号**（写成了 contains(light) / setItem(pop_theme, on ? light : dark)），
 * 于是这函数一进来就 ReferenceError，点了整个没反应。
 * 语法是合法的，所以 tsc 和 check-tpl 那道 vm.Script 都拦不住 ——
 * PAGE_SRC 里的 script 本来也不在 check-tpl 编译的那两段里（它只抠 CANVAS_JS / BOARD_JS）。
 * 这类错只有**真点一下**才现形，别指望闸。
 */
window.toggleTheme = () => {
  const on = !document.documentElement.classList.contains('light')
  document.documentElement.classList.toggle('light', on)
  try { localStorage.setItem('pop_theme', on ? 'light' : 'dark') } catch (e) {}
}

window.topUp = (why) => {
  toast(why || ((window.popT?window.popT("workflow:sourceBalanceHelp"):"请到所选模型渠道核对余额和额度；本站不提供点数充值。")), 'bad')
}

/* 恢复后台挂起的画布轮询。 */
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !idleSuspended) return
  idleSuspended = false
  // load() 自己管失败重排（5 秒后再来），这儿吞掉就行，不然是一条没人接的 rejection
  load().catch(() => {})
})

// ================================================================ 视图切换

/** 等 /api/me 返回后才处理头像菜单的后台入口，不借 URL 扩大权限。 */
function enterRequestedAdmin() {
  if (!adminEntryPending || !me) return
  adminEntryPending = false
  if (canSeeOthers()) {
    if (entryParams.get('tab') === 'keys' && me.admin && me.admin.super) {
      memberTab = 'keys'
      loadKeyAdmin()
    }
    setView('members')
  }
}

function setView(v) {
  // 兼容旧书签和旧 localStorage；旧资产墙没有入口，也不再允许脚本把人送回去。
  if (v === 'assets') v = filmId && data ? 'canvas' : 'films'
  view = v
  localStorage.setItem('popxtv.view', v)
  // 画布是唯一一屏顶栏该浮起来的。别的视图是正常文档流的页面
  document.body.classList.toggle('cvtop', v === 'canvas')
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.v === v)
  for (const s of document.querySelectorAll('.view')) s.classList.remove('on')
  $('#v-' + v).classList.add('on')
  syncHeader()
  // 故事板是盖在**画布**上的一层。人从顶栏点走了，这层就得收 ——
  // 它是 fixed 铺满的，留着的话下一屏整个在它底下，看着像页面卡死了
  if (v !== 'canvas' && window.boardOn) setBoard(false)
  // 成员也一样跟影片无关，而且它的用处正是「看还没建片的人」
  if (v === 'members') return loadMembers()
  if (data) render()
  // 藏着的时候欠下的那次「适应」，现在有尺寸了，补上
  if (v === 'canvas' && window.needFit) fitView()
}
/**
 * 顶栏按视图收放。「导出」是**对着一部片**才成立的动作 ——
 * 站在影片墙上它们没有对象，摆在那儿只是让人多读三样此刻用不上的东西；
 * 反过来「＋ 新建影片」只在影片墙上出现，那才是他在挑片子的时刻。
 *
 * 显隐必须只有这一个出口 —— 两处各写各的，最后是谁后跑谁说了算。
 */
function syncHeader() {
  for (const el of document.querySelectorAll('header [data-in]')) {
    el.style.display = el.dataset.in.split(' ').indexOf(view) >= 0 ? '' : 'none'
  }
  /* 只读牌也在左边那颗胶囊里，所以要赶在下面那道空壳清扫**之前**定下显隐 */
  syncRo()
  // 胶囊是「一组东西」的壳。里面一件都不剩的时候壳自己也得走 ——
  // 否则影片墙上会挂着一颗 40 高的空框，看着像什么东西没加载出来。
  // 右边那两个胶囊 2026-08-14 拆散了（各自独立），所以这一条现在只管左边那组；
  // 拆散之后右边不需要这道清扫 —— 每一件自己就是自己的壳，藏起来不留框
  for (const p of document.querySelectorAll('header .hg:not(.r) .pill')) {
    const live = [...p.children].some((c) => c.style.display !== 'none')
    p.style.display = live ? '' : 'none'
  }
}

/**
 * 只读牌的显隐。跟 syncHeader 一样**只有这一个出口**（那颗牌不写 data-in 就是为了这个）。
 *
 * 只在画布和分镜表这两屏出现：影片墙、成员屏上没有「正在改谁的东西」这回事，
 * 挂一条红牌只会让人以为整个后台被锁了。
 */
function syncRo() {
  const el = $('#roChip')
  if (!el) return
  const on = roLocked() && (view === 'canvas' || view === 'table')
  /* 写 style.display 而不是切个类：顶栏那道「壳里一件不剩就把壳也藏了」的清扫
     读的正是 style.display，类名它看不见 —— 留成 '' 的话影片墙上会挂着一颗空胶囊 */
  el.style.display = on ? 'flex' : 'none'
  /* 别人分享来的（10-15）：只读、没有解锁（服务端本来也不让写），收起创作工具和 Agent，顶栏给「复制项目」，左边清单默认打开 */
  const share = on && !!data.shareView
  if (on) $('#roTxt').textContent = share ? '只读 · ' + roOwner() + '分享的画布' : '只读 · ' + roOwner() + '的工程'
  $('#roUn').style.display = share ? 'none' : ''
  document.body.classList.toggle('share-view', share)
  document.body.classList.toggle('share-embed', share && new URLSearchParams(location.search).get('embed') === '1')
  if (window.catShareSync) catShareSync(share)
  const sc = $('#shareCopy')
  if (sc) sc.style.display = share ? 'flex' : 'none'
  /* 嵌在 TV Show「查看制作过程」里不自动打开清单：预览画布左边不要抽屉 */
  if (share && view === 'canvas' && window.toggleCat && !$('#v-canvas').classList.contains('catOn') && shareCatFor !== data.film.id &&
    new URLSearchParams(location.search).get('embed') !== '1') { shareCatFor = data.film.id; toggleCat() }
}
let shareCatFor = ''

$('#roUn').onclick = () => {
  if (!data || !data.film) return
  const who = roOwner()
  if (!confirm(window.popT('workflow:unlockConfirm',{owner:who}))) return
  roOff = data.film.id
  syncRo()
  toast(window.popT('workflow:unlockedOwner',{owner:who}))
}

$('#tabs').onclick = (e) => { if (e.target.dataset.v) setView(e.target.dataset.v) }

/**
 * 移动档判据的「宽度」那一半。UA 那一半在 <head> 里判过一次就不会变了，
 * 宽度会 —— 手机转屏、桌面窗口拖窄，都得当场翻档。
 *
 * 跟 head 里那段用的是同一个表达式，**这是故意重复的**：head 那次是为了不闪，
 * 这次是为了跟得上。两处要一起改，所以判据本身抄成一行、别拆函数 ——
 * 拆了以后 head 那段引不到它（它在 <style> 之前跑，脚本还没解析）。
 *
 * 转屏用 resize 就够，不用 orientationchange：后者在部分浏览器上先于新尺寸落定，
 * 读到的还是旧宽度。
 */
function mobSync() {
  const d = document.documentElement, u = navigator.userAgentData
  d.classList.toggle('mob',
    (u && u.mobile === true) ||
    /Android|iPhone|iPad|iPod|IEMobile|BlackBerry|Opera Mini/i.test(navigator.userAgent) ||
    d.clientWidth < 768)
}
addEventListener('resize', mobSync)

${CANVAS_JS}
${BOARD_JS}
${SCRIPTV2_JS}
${SCREENPLAY_JS}
${ACCOUNT_PANEL_JS}
${ONBOARDING_JS}
${SHARE_COMPOSER_JS}
${GEN_LOOK_JS}

// ================================================================ 最终提示词（生成方式 · 付费档「智能合成」）

/*
 * 行上是**最终提示词**这一格（只说提示词到没到位），
 * 生成方式在**点开之后**那张面板里。摆在行上的后果不是难看，是把一件
 * 「要花钱」的事放在了一格宽的地方，手一滑就是一次计费。
 *
 * 两句新鲜度文案（还新鲜 / 分镜改过了）是服务端 domain/dirty.ts 的常量，
 * 随 prompts 一起下发 —— 前端不自己判，
 * 否则同一镜在网页和 pop prompt 上会给出两种说法。
 */
/**
 * 那一格现在该写什么。**网页表和画布节点表共用这一个** —— 原来两处各判一遍
 * （page.ts 的 pmCell、canvas.ts 的 pmCellN），加「合成中」那一档时就得改两处，
 * 而漏掉的那一处的症状是「同一镜在两个屏上是两种状态」。
 *
 * 四档的字（短标签）：
 *   待生成提示词 / 查看提示词 / 待更新 / 合成中 / 合成中 {percent}%
 *
 * 「合成中」这一档的来源不是这一行，是**服务端那张在跑清单**（compose.ts 的 running，
 * 随影片一起下发的 data.composing）。非这样不可的理由：合成是一个几十秒的请求，
 * 发起的那个页面自己知道，同一部片开着的另一个页面、画布、别的入口全都不知道 ——
 * 那几个屏上这一格会一直显示旧状态，直到某一次轮询突然变样。
 */
function pmState(s) {
  const p = s.prompts || {}
  const run = data.composing
  if (run && run.shots && run.shots.indexOf(s.shotNumber) >= 0) {
    return {
      mode: 'run',
      // 百分比按写回去的镜数算，拿不到就不编一个
      label: run.percent == null ? ((window.popT?window.popT("workflow:synthesizing"):"合成中")) : '合成中 ' + run.percent + '%',
      tip: '这一镜正在合成，模型要写几十秒。\n别的页面、画布上看到的是同一句',
    }
  }
  // 三档：这一行还拼不出东西 / 提示词到位了 / 合成过但行又改了
  const mode = !((p.image || '').trim()) ? 'none' : (p.composeStale ? 'stale' : 'ok')
  const label = { none: '待生成提示词', ok: '查看提示词', stale: '待更新' }[mode]
  const tip = (p.composeNote || '点击查看提示词') +
    (mode === 'none' ? '\n这一行还没填出可拼的内容' : '') +
    (p.composeEdited ? '\n这段字被人手改过：重算前记得勾「保留手编版」，否则会被覆盖' : '')
  return { mode, label, tip }
}

function pmCell(s) {
  const st = pmState(s)
  return '<td class="num"><button class="pmb" data-m="' + st.mode + '" title="' + esc(st.tip) +
    '" onclick="showPrompt(\'' + s.id + '\')">' + st.label + '</button></td>'
}

/** 表尾那句账：几镜是付费档、其中几镜的行在合成之后又改过 */
function composedCount() {
  const n = data.shots.filter((x) => (x.prompts || {}).promptMode === 'ai').length
  if (!n) return ''
  const bad = data.shots.filter((x) => (x.prompts || {}).composeStale).length
  return n + ' 镜是智能合成档' + (bad ? '，其中 ' + bad + ' 镜在合成之后改过行' : '')
}

let pmBusy = false

/**
 * 合成 / 退回都走这一条。**跟 CLI 的 pop compose、画布 Agent 的 compose_prompts
 * 打的是同一个服务端函数**，所以口径天然一致，前端一个字都不另判。
 *
 * 三个数（成功 / 跳过 / 失败）原样念出来（服务端那句 summary），
 * 三栏不能合成一栏的理由是**下一步动作正好相反**：跳过是手编版被保住了
 * （要覆盖就去掉「保留手编版」再跑），失败是那几镜一个标点都没动（补跑要再付一次钱）。
 *
 * notes 用 alert 弹出来而不是塞进 toast：那几句是「替你做了主」——
 * 风格是模型自己定的、时间边界被拉直了、漏写或多写了镜。
 * 现在说一句还能改，出完图再说就是重花一次钱。
 */
async function composeCall(body) {
  if (pmBusy) return toast('上一发还在跑，等它回来', true)
  if (!body.revert && me && !me.canSpend) return topUp(me.reason)
  pmBusy = true
  toast(body.revert ? '自动拼接…' : '合成中…模型要写几十秒，别关页面')
  try {
    const r = await post('/films/' + filmId + '/compose-prompts', body)
    if (body.revert) {
      // 免费档也有三个数：拼接读的是行上那些列，**列全空的行拼出来就是空串**，得单独点出来。
      // 只说「退回了几镜」的话，人会以为提示词回来了，直到点重抽才发现是空的
      toast(r.summary + (r.reverted && r.reverted.length ? '' : '（这几镜本来就是自动拼接档）'))
      if (r.skipped) alert('拼接完成，但有 ' + r.skipped + ' 镜拼不出东西：\n\n' +
        '这几镜行上的情节 / 角色 / 景别那几列是空的，拼接没有料可读。\n' +
        '把那几列填上再看，或者用「智能合成」让模型自己写。')
    } else {
      toast('合成完成：' + r.composed.length + ' 镜成功、' + (r.skipped || []).length +
        ' 镜跳过、' + (r.failed || []).length + ' 镜失败。这一发 ' + Math.round(Number(r.points)) + ' 点')
      const lines = []
      if ((r.skipped || []).length) {
        lines.push('跳过第 ' + r.skipped.join('、') + ' 镜 —— 这几镜的提示词被人手改过，' +
          '「保留手编版」原样留着了（0 点）。真要覆盖就去掉那个勾再跑一次。')
      }
      if ((r.failed || []).length) {
        lines.push('失败第 ' + r.failed.join('、') + ' 镜 —— 送进去了、模型没写回来，' +
          '这几镜的字一个标点都没动。想要就单独再合成这几镜，那要再付一次 token 的钱。')
      }
      for (const n of (r.notes || [])) lines.push(n)
      if (lines.length) alert('这一发一路上的实话：\n\n· ' + lines.join('\n· '))
    }
    await load()
  } catch (err) {
    if (err.needTopUp) return topUp(err.message)
    toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true)
  } finally { pmBusy = false }
}

/** 表尾那句账：几镜是付费档、其中几镜的行在合成之后又改过 */
function composedCount() {
  const n = data.shots.filter((x) => (x.prompts || {}).promptMode === 'ai').length
  if (!n) return ''
  const bad = data.shots.filter((x) => (x.prompts || {}).composeStale).length
  const hand = data.shots.filter((x) => (x.prompts || {}).composeEdited).length
  return n + ' 镜是智能合成档' + (bad ? '，其中 ' + bad + ' 镜在合成之后改过行' : '') +
    (hand ? '，' + hand + ' 镜的提示词手改过' : '')
}

/* ================================================================ 最终提示词工作台
 *
 * 点开行上那格「最终提示词」之后的那张面板。
 *
 * 上一版这儿是**只读的两段 pre**，加一颗「立即合成」。差的不是好不好看，是三件事：
 *   1. 那两段字**能改**。改完自动存（500ms 防抖 + 失焦 + 关窗前各冲一次），
 *      服务端按指纹判「这中间有没有别人改过」，撞上就说「内容已在其他位置更新」。
 *   2. 「生成方式」原来是**点一下当场花钱**的开关，摆错了。
 *      它该是一对**单选**，选完还要按那颗按钮才真跑。
 *      一格宽的地方放一件要花钱的事，手一滑就是一次计费。
 *   3. 合成完那两段字是被**盖掉**的，所以底下要有「已替换当前稿 · 撤销」。
 *
 * 状态徽标四档：已生成 / 需重算 / 合成中 / 未生成，
 * 「未生成」那一档**不画徽标**。
 */

/* 一次只开一张，一个模块级对象就够。null = 没开着 */
let pw = null
let pwFlying = null

const PW_PLACEHOLDER = '按下方按钮合成；再按一次会覆盖'
/* 和 domain/dirty.ts 的 PROMPT_CONFLICT_TEXT 同一句（服务端回包也说它） */
const PW_CONFLICT = '这段刚在别处改过，重新打开再编辑'
const PW_SAVE_FAILED = '保存失败，请重试'
/* 标题旁那颗问号里的话。两张窗各挂一句、内容不同 */
const PW_USE_TIP = '批量生图、生视频时用这段，生成前还能改'
const PWB_USE_TIP = '会同时覆盖图片和视频两段提示词，不能撤销'
/* helpCircle 14×14，两张窗共用一份 */
const PW_HELP_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>'
const pwTip = (t) => '<span class="pwb-tip" title="' + esc(t) + '">' + PW_HELP_SVG + '</span>'

const pwShot = () => (pw ? data.shots.find((x) => x.id === pw.id) : null)

/** 这一段现在是什么状态：服务端算的四档，叠上「这部片此刻在不在跑」 */
function pwTrackState(track) {
  const s = pwShot()
  if (!s) return 'none'
  const run = data.composing
  if (run && run.shots && run.shots.indexOf(s.shotNumber) >= 0) return 'generating'
  const st = (s.prompts || {}).promptStates || {}
  return st[track] || 'none'
}

/*
 * 徽标：
 *
 *   档名   已生成 / 需重算 / 合成中；合成中拿得到百分比时是「合成中 · 45%」
 *   前缀   非 compact 且给了 fullPrefix 就用它（分镜图提示词 / 视频运动提示词），
 *          否则退到单字「图」/「视」
 *   文字   stale 那一档整句换成那句长的，其余是「前缀·档名」
 *
 * **看得见的字和 title 是同一串**，不是我原来那样「短的显示、长的塞 title」——
 * 规格里看得见的字就是 title 那一串。塞 title 里等于把「需重算」
 * 为什么需重算藏起来，而那正是这一档唯一要说的事。
 * 每一档前面还有一颗 12×12 的图标，合成中那颗自己转。
 */
const PW_BADGE_ICON = {
  synced: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  stale: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  generating: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
}
function pwBadge(track) {
  const st = pwTrackState(track)
  if (st === 'none') return ''
  const word = { synced: '已生成', stale: '需重算', generating: '合成中' }[st]
  const pct = st === 'generating' && data.composing && data.composing.percent != null
    ? ' · ' + data.composing.percent + '%' : ''
  const full = track === 'image' ? '分镜图提示词' : '视频运动提示词'
  const txt = st === 'stale'
    ? '脚本改过了，看看最终提示词要不要重新合成'
    : full + '·' + word + pct
  // 合成中那一档，字上挂流光（2026-09-04，全产品同一套「AI 在干活」的画法）。
  // 另外两档是**结论**不是过程，一个字都不该动
  const cls = st === 'generating' ? ' class="wk-shim"' : ''
  return '<span class="pw-b" data-s="' + st + '" title="' + esc(txt) + '">'
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"'
    + ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PW_BADGE_ICON[st] + '</svg>'
    + '<span' + cls + '>' + esc(txt) + '</span></span>'
}

/** 重画徽标 / 状态字 / 按钮 / 撤销条 —— **不碰两个输入框的值**，那是人正在打的字 */
function pwPaint() {
  if (!pw) return
  const s = pwShot()
  if (!s) return
  const running = pwTrackState('image') === 'generating' || pwTrackState('video') === 'generating'
  for (const t of ['image', 'video']) {
    const b = $('#pwb-' + t); if (b) b.innerHTML = pwBadge(t)
    // 版本下拉。整颗由 pwVersionHtml 决定画不画 —— 只有一版时它回空串
    const vs = $('#pwv-' + t); if (vs) vs.innerHTML = pwVersionHtml(t)
    const st = $('#pws-' + t)
    if (st) {
      const v = pw.st[t]
      st.textContent = v === 'conflict' ? PW_CONFLICT : v === 'error' ? PW_SAVE_FAILED : ((window.popT?window.popT("workflow:autoSave"):"自动保存"))
      st.dataset.b = (v === 'conflict' || v === 'error') ? '1' : ''
    }
    const ta = $('#pw-' + t); if (ta) ta.disabled = running
  }
  const un = $('#pw-undo')
  if (un) un.style.display = pw.undo ? '' : 'none'
  const go = $('#pw-go')
  if (go) {
    const had = (s.prompts.image || '').trim() || (s.prompts.video || '').trim()
    go.textContent = running
      ? (data.composing && data.composing.percent != null
          ? '合成中 ' + data.composing.percent + '%...' : ((window.popT?window.popT("workflow:synthesizingEllipsis"):"合成中...")))
      : (had ? ((window.popT?window.popT("workflow:regeneratePrompt"):"重新合成提示词")) : ((window.popT?window.popT("workflow:composePrompt"):"立即合成提示词")))
    go.disabled = running || pmBusy
  }
  const md = $('#pw-md'); if (md) md.disabled = running
}

/* ---------------------------------------------------------------- 版本下拉
 *
 * 单镜窗里两段各挂一颗（图、视频），**versions.length > 1 才出现**。
 * 行长这样：V{i}/{n} · 月/日 时:分 · ←{图源版本} · 一颗「设为当前」，
 * 末尾一条说明「点击行 = 跳转到画布节点；←标记表示绑定的图源版本」。
 *
 * **一个服务端接口都不用新加**：这一镜的全部产物本来就随影片那份数据下发
 *（shots[].variants，服务端 shotsWithArtifacts），「设为当前」是现成的
 * POST /api/artifacts/:id/select（window.pick），跳节点是现成的 focusNode。
 * 这颗下拉一直缺的不是数据，是入口。
 *
 * 两处是我们这条流水线多出来的维度：
 *   1. 视频分**草稿档 / 成片档**两条链。两档并在同一份列表里
 *      按时间排，档位写在行上 —— 分成两颗下拉的话，「这段字出过哪几版画面」
 *      这个问题要点两个地方才答得完。
 *   2. ←图源版本我们是拿**视频产物记下的首帧路径**去比每一版静帧的落盘路径算出来的
 *      （params.firstFrame），不是解文件名。文件名的形状随时会变，路径相等不会。
 */

/** 这一段有哪几版。只认真跑出来了的（有文件），排队里的不算一版 */
function pwVersions(track) {
  const s = pwShot()
  if (!s) return []
  const kind = track === 'image' ? 'image' : 'video'
  return (s.variants || [])
    .filter((v) => v.kind === kind && v.status === 'completed' && v.path)
    .slice().sort((a, b) => a.createdAt - b.createdAt)
}

/** 此刻这一段用的是哪一版（服务端选中的那个）。没有就 null */
function pwCurrent(track) {
  const s = pwShot()
  if (!s) return null
  return track === 'image' ? s.image : (s.draft || s.final)
}

/** 这一版视频是拿哪一版静帧当首帧跑的。比的是落盘路径，不解文件名 */
function pwFrom(v) {
  const p = v && v.params ? v.params.firstFrame : null
  if (!p) return 0
  const imgs = pwVersions('image')
  const i = imgs.findIndex((x) => x.path === p)
  return i < 0 ? 0 : i + 1
}

const pwTime = (ms) => {
  const d = new Date(ms)
  const p2 = (n) => (n < 10 ? '0' : '') + n
  return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes())
}

const PW_VS_LABEL = '点击行 = 跳转到画布节点；←标记表示绑定的图源版本'

function pwVersionHtml(track) {
  const list = pwVersions(track)
  if (list.length < 2) return ''
  const cur = pwCurrent(track)
  const at = cur ? list.findIndex((v) => v.id === cur.id) : -1
  const tiers = new Set(list.map((v) => v.tier).filter(Boolean))
  const open = pw && pw.vs === track
  const rows = list.map((v, i) => {
    const on = cur && v.id === cur.id
    const from = track === 'video' ? pwFrom(v) : 0
    return '<div class="pw-vsr" onclick="pwVsGo(\'' + v.id + '\')">' +
      '<b>V' + (i + 1) + '/' + list.length + '</b>' +
      '<time>' + pwTime(v.createdAt) + '</time>' +
      // 档位只在两档都出现过时才写 —— 恒等的一个字是噪音
      (tiers.size > 1 && v.tier ? '<span class="src">' + (v.tier === 'final' ? '成片档' : '草稿档') + '</span>' : '') +
      (from ? '<span class="src">←V' + from + '</span>' : '') +
      '<span class="sp"></span>' +
      (on ? ("<span class=\"cur\">" + (window.popH?window.popH("workflow:current"):"当前") + "</span>")
          : '<button onclick="pwVsPick(event,\'' + v.id + ("')\">" + (window.popH?window.popH("workflow:setCurrent"):"设为当前") + "</button>")) +
    '</div>'
  }).join('')
  return '<span class="pw-vs">' +
    '<button class="pw-vsb" onclick="pwVsTog(\'' + track + '\')" aria-expanded="' + (open ? 'true' : 'false') + '">' +
      'V' + (at < 0 ? '?' : at + 1) + '/' + list.length + ' ▾</button>' +
    (open ? '<div class="pw-vsp">' + rows + '<div class="pw-vsl">' + PW_VS_LABEL + '</div></div>' : '') +
  '</span>'
}

window.pwVsTog = (track) => { if (pw) { pw.vs = pw.vs === track ? '' : track; pwPaint() } }

/**
 * 点一行 = 跳到画布上那张卡。
 *
 * 跳之前**先把这两段字存下来**：这一下会关掉窗，没存的草稿就没了。
 * 卡不在当前这张画布上时说一句 —— 一部片可以有好几张画布，
 * 静悄悄什么都不发生的话，人只会以为按钮坏了。
 */
window.pwVsGo = async (id) => {
  const s = pwShot(); if (!s) return
  const v = (s.variants || []).find((x) => x.id === id)
  if (!v || !v.nodeId) return toast('这一版没记下是哪张卡跑出来的（早期的产物会这样）', true)
  if (!nodeById(v.nodeId)) return toast('那张卡不在当前这张画布上', true)
  await pwFlush()
  pw = null
  $('#dlg').close()
  focusNode(v.nodeId, true)
}

/** 「设为当前」。stopPropagation 是必须的 —— 整行还挂着「跳过去」那一下 */
window.pwVsPick = async (e, id) => {
  e.stopPropagation()
  await pick(id)
  if (pw) { pw.vs = ''; pwPaint() }
}

/**
 * 把改动写回去。**一段一段串着发**，因为指纹是三列一起算的
 *（服务端 hashComposeOut）—— 两段并发发，后发那一发拿的是过期指纹，
 * 会得到一句莫名其妙的「别处改过」（PW_CONFLICT）。
 */
function pwFlush() {
  if (!pw) return Promise.resolve(true)
  if (pwFlying) return pwFlying
  const job = (async () => {
    let ok = true
    // 最多三轮：冲的过程中人还在打字是常事，冲完再看一眼还脏不脏
    for (let pass = 0; pass < 3; pass++) {
      let any = false
      for (const t of ['image', 'video']) {
        clearTimeout(pw.timer[t]); pw.timer[t] = 0
        const el = $('#pw-' + t)
        if (!el || el.value === pw.saved[t]) continue
        any = true
        const v = el.value
        try {
          const r = await put('/shots/' + pw.id + '/prompt',
            { track: t, value: v, expectedFingerprint: pw.fp })
          if (r.status === 'conflict') {
            // 指纹换成服务端手上那一份：不换的话下一发还是同一句冲突，人永远走不出去
            pw.fp = r.contentFingerprint; pw.st[t] = 'conflict'; ok = false; continue
          }
          pw.fp = r.contentFingerprint
          pw.saved[t] = v
          pw.st[t] = 'saved'
          // 本地那份跟着更新：行上那一格、表尾那句账读的都是它
          const sh = pwShot()
          if (sh) sh.prompts = r.prompts
        } catch (err) { pw.st[t] = 'error'; ok = false }
      }
      if (!any) break
    }
    pwPaint()
    return ok
  })()
  pwFlying = job
  const clear = () => { if (pwFlying === job) pwFlying = null }
  job.then(clear, clear)
  return job
}

/** 打字。500ms 防抖 */
window.pwEdit = (track) => {
  if (!pw) return
  clearTimeout(pw.timer[track])
  pw.st[track] = 'idle'
  pwPaint()
  pw.timer[track] = setTimeout(() => pwFlush(), 500)
}

/**
 * 关窗。**存不下来就不关**（全存住了才关）。
 *
 * 但这条路上有个死结：撞了冲突之后每一次冲都立刻返回 conflict，
 * 于是这张窗**再也关不上**。我们在那儿多问一句「丢掉我这份改动关掉吗」——
 * 拦是要拦的（不然改的字会静悄悄丢），可拦到人出不去就不是拦了。
 */
window.pwClose = async () => {
  if (!pw) return $('#dlg').close()
  const ok = await pwFlush()
  if (!ok) {
    const bad = pw.st.image === 'conflict' || pw.st.video === 'conflict'
    if (!confirm((bad ? PW_CONFLICT : PW_SAVE_FAILED) + '\n\n' + window.popT('workflow:discardPromptChanges'))) return
  }
  pw = null
  $('#dlg').close()
}

/** 生成方式那对单选。**选完不花钱**，要按底下那颗按钮才真跑 */
window.pwMode = (m) => { if (pw) { pw.mode = m; pwPaint() } }

/** 撤销：把合成之前那两段字写回去 */
window.pwUndoRun = async () => {
  if (!pw || !pw.undo) return
  const u = pw.undo
  for (const t of ['image', 'video']) {
    const el = $('#pw-' + t); if (el) el.value = u[t]
  }
  pw.undo = null
  const ok = await pwFlush()
  if (ok) toast('已撤销，换回合成之前那一稿')
  await load()
  pwRefresh()
}

/** 跑这一镜。合成 / 自动拼接由上面那对单选决定 */
window.pwRun = async () => {
  if (!pw) return
  const s = pwShot(); if (!s) return
  if (!await pwFlush()) return toast('这两段还没存下来，先把上面那句话处理掉', true)
  // 合成会把这两段盖掉，所以先留一份底 —— 「已替换当前稿 · 撤销」靠的就是它
  const before = { image: $('#pw-image').value, video: $('#pw-video').value }
  await composeCall(pw.mode === 'concat'
    ? { shotNumbers: [s.shotNumber], revert: true }
    : { shotNumbers: [s.shotNumber] })
  if (!pw) return
  const after = pwShot()
  if (after && (after.prompts.image !== before.image || after.prompts.video !== before.video)) {
    pw.undo = before
  }
  pwRefresh()
}

/** 服务端那份变了（合成完 / 撤销完），把两个框和指纹换成新的 */
function pwRefresh() {
  if (!pw) return
  const s = pwShot(); if (!s) return
  pw.fp = s.prompts.fingerprint || ''
  for (const t of ['image', 'video']) {
    const el = $('#pw-' + t)
    if (el) { el.value = s.prompts[t === 'image' ? 'image' : 'video'] || ''; pw.saved[t] = el.value }
    pw.st[t] = 'idle'
  }
  pwPaint()
}

window.showPrompt = (shotId) => {
  const s = data.shots.find((x) => x.id === shotId)
  if (!s) return
  const p = s.prompts
  pw = {
    id: shotId, fp: p.fingerprint || '',
    saved: { image: p.image || '', video: p.video || '' },
    st: { image: 'idle', video: 'idle' }, timer: { image: 0, video: 0 },
    // vs = 哪一段的版本下拉开着（'' / 'image' / 'video'）。一次只开一颗
    mode: 'smart', undo: null, vs: '',
  }
  $('#dlg').className = 'pw'
  // 标题里那个是**冒号**，不是间隔点
  // 标题旁那颗问号：那句话是**问号里的**，不是正文里一行常驻小字。
  // 批量窗那颗上一轮已经改对了，单镜窗这颗当时漏了 —— 同一个错法，另一张窗
  $('#dlgT').innerHTML = esc('第 ' + s.shotNumber + ' 镜：最终提示词') + pwTip(PW_USE_TIP)
  const track = (t, label) =>
    '<div class="pw-tr">' +
      '<div class="pw-hd"><span>' + label + '</span><span id="pwb-' + t + '"></span>' +
      '<span id="pwv-' + t + '"></span>' +
      '<span class="pw-st" id="pws-' + t + ("\">" + (window.popH?window.popH("workflow:autoSave"):"自动保存") + "</span></div>") +
      '<div class="pw-w"><textarea class="pw-ta" id="pw-' + t + '" spellcheck="false"' +
      ' placeholder="' + esc(PW_PLACEHOLDER) + '" oninput="pwEdit(\'' + t + '\')"' +
      ' onblur="pwFlush()">' + esc(pw.saved[t]) + '</textarea></div>' +
    '</div>'
  const radio = (m, name, tip) =>
    '<label title="' + esc(tip) + '"><input type="radio" name="pw-mode" value="' + m + '"' +
    (m === 'smart' ? ' checked' : '') + ' onchange="pwMode(\'' + m + '\')">' + name + '</label>'
  $('#dlgB').innerHTML =
    track('image', '分镜提示词') +
    track('video', '视频运动提示词') +
    ("<div class=\"lbl\" style=\"margin:10px 0 0\">" + (window.popH?window.popH("workflow:referenceImage"):"参考图") + " ") + p.imageReferences.length + ' 张 · 资产：' +
      esc(p.usedAssets.map((a) => a.name).join('、') || '无') + '</div>' +
    '<div class="pw-ft">' +
      ("<div class=\"l\"><span class=\"pw-un\" id=\"pw-undo\" style=\"display:none\">" + (window.popH?window.popH("workflow:promptReplaced"):"已替换当前稿")) +
        ("<button onclick=\"pwUndoRun()\">" + (window.popH?window.popH("external:revoke"):"撤销") + "</button></span></div>") +
      '<div class="r"><fieldset class="pw-md" id="pw-md" aria-label="生成方式">' +
        radio('smart', '智能合成',
          '让模型读剧本、分镜和资产，写成一段完整提示词。更自然，花积分。') +
        radio('concat', '自动拼接',
          '在本地按固定模板把各列（角色、场景、道具、画面、光影、运镜、对白…）拼成提示词，马上好，不花积分。') +
      '</fieldset>' +
      ("<button class=\"pw-go\" id=\"pw-go\" onclick=\"pwRun()\">" + (window.popH?window.popH("workflow:composePrompt"):"立即合成提示词") + "</button></div>") +
    '</div>'
  pwPaint()
  $('#dlg').showModal()
}

/* ================================================================ 批量：合成最终提示词
 *
 * size 800、圆角 2xl、列表 max-h 420。挑镜、挑生成方式、确认。
 *
 * **默认勾中的是「两段里有一段是空的」那些镜**（规格里的默认勾选判据），不是全选 ——
 * 全选的默认会让人顺手把已经写好的那些也重跑一遍，而重跑是覆盖、撤不回。
 *
 * 「保留手编版」那个勾摆在这张窗里：画布上没有单独的「批量重算」工具条，
 * 两个入口在这儿合成了一个，那个选项就得跟过来。
 */
let pwb = null

const pwbRows = () => data.shots.slice()

function pwbPaint() {
  if (!pwb) return
  const rows = pwbRows()
  const list = rows.length
    ? rows.map((s) => {
        const on = pwb.open.has(s.id)
        const plot = (s.plotDescription || '').trim() || '（空）'
        return '<div class="pwb-r' + (on ? ' open' : '') + '">' +
          '<span class="k"><input type="checkbox"' + (pwb.sel.has(s.id) ? ' checked' : '') +
          ' aria-label="选择镜头 ' + s.shotNumber + '" onchange="pwbTog(\'' + s.id + '\')">' +
          '镜头' + s.shotNumber + '</span>' +
          '<span class="p">' + esc(plot) + '</span>' +
          '<button class="d" aria-label="镜头 ' + s.shotNumber + ' 详情" onclick="pwbOpen(\'' +
          s.id + '\')">' + (on ? '收起' : '详情') + '</button></div>'
      }).join('')
    : ("<div class=\"pwb-e\">" + (window.popH?window.popH("workflow:noSelectableShots"):"无可选分镜") + "</div>")
  $('#pwb-list').innerHTML = list
  const sel = rows.filter((x) => pwb.sel.has(x.id))
  const hand = sel.filter((x) => (x.prompts || {}).composeEdited).length
  $('#pwb-cnt').textContent = ((window.popT?window.popT("workbench:selected"):"已选")) + sel.length + '/' + rows.length
  const all = $('#pwb-all')
  all.checked = rows.length > 0 && sel.length === rows.length
  all.indeterminate = sel.length > 0 && sel.length < rows.length
  // 「保留手编版」只有智能合成这一档有意义：自动拼接本来就是把行现拼一遍，无所谓保不保
  $('#pwb-mg').style.display = pwb.mode === 'smart' ? '' : 'none'
  // 模型下拉同理（自动拼接根本不打模型），只在 smart 档出现
  $('#pwb-md').innerHTML = pwbAgentHtml()
  /*
   * 手改过的那几镜会被这一发盖掉 —— 两档都会，说法不一样：
   * 智能合成是「模型重写一遍」，勾上「保留手编版」就躲得过；
   * 自动拼接是把那三列清空、退回按列现拼，**没有开关躲得过**，而且批量这条路
   * 不像单镜面板那样有「撤销」。原来这句只在智能合成那一档说，
   * 于是最不可逆的那一档反而一声不吭。
   */
  const wipe = hand && (pwb.mode === 'concat' || !pwb.merge)
  $('#pwb-mgw').textContent = wipe
    ? '这 ' + hand + ' 镜的提示词是手改过的，' + (pwb.mode === 'concat'
        ? '自动拼接会把手写的那几段清掉、退回按列现拼'
        : '不勾「保留手编版」会被模型重写一遍') + '，且无法撤销'
    : ''
  $('#pwb-go').disabled = sel.length === 0 || pmBusy
  $('#pwb-go').innerHTML = pmBusy
    ? '<svg class="pwb-sp" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"'
      + (" stroke-linecap=\"round\" aria-hidden=\"true\"><path d=\"M21 12a9 9 0 1 1-6.219-8.56\"/></svg>" + (window.popH?window.popH("workflow:synthesizingEllipsis"):"合成中..."))
    : '确认合成'
  // 跑起来之后：关闭钮整颗不渲染、生成方式禁用。窗**不关**
  const x = $('#dlgXb'); if (x) x.style.display = pwb.busy ? 'none' : ''
  for (const el of document.querySelectorAll('#dlgB .pw-md input, #pwb-mg input')) {
    el.disabled = Boolean(pwb.busy)
  }
}

/* ---------------------------------------------------------------- 脚上那颗模型下拉
 *
 * 窗脚的左边一组是「全选框 + 已选N/M +（smart 档才有的）模型下拉」，
 * 下拉浮层宽 248。禁用理由只有一句：生成中不可切换模型 ——
 * 这张窗没有「只读模式」这个状态（画布上也没有）。
 *
 * 下拉里摆谁不是照 config.llm.agents 全摆：合成走的是 strict json_schema，
 * 而「function calling 通」不等于「json_schema 通」（config.ts 里记着 DeepSeek 那条：
 * 46 件工具一发全调对，换到 json_schema 上一个 token 都吐不出来）。
 * 2026-08-30 拿 scripts/probe-compose-agents.ts 真跑过一遍，两位都写得出七段式
 *（莎莎 71.5s / 媞米 43.8s，一共 2.7 点），所以现在两位都摆得上。
 * **以后加助手要先跑那个探针**，别直接往名单里塞。
 */
function pwbAgentHtml() {
  const list = (specs && specs.agents) || []
  // 只有一位的时候不画：一颗只能选中它自己的下拉，除了占地方什么都不做
  if (pwb.mode !== 'smart' || list.length < 2) return ''
  const cur = pwb.agent || list[0]
  const off = Boolean(pwb.busy || pmBusy)
  const open = pwb.agentOpen && !off
  const rows = list.map((n) =>
    '<button onclick="pwbPickAgent(\'' + esc(n) + '\')">' + esc(n) +
    (n === cur ? '<i>✓</i>' : '') + '</button>').join('')
  return '<button class="pwb-mdb"' + (off ? ' disabled title="正在生成，先别换模型"' : '') +
      ' onclick="pwbAgentTog()" aria-expanded="' + (open ? 'true' : 'false') + '">' +
      '<b>' + esc(cur) + '</b>▾</button>' +
    (open ? '<div class="pwb-mdp">' + rows + '</div>' : '')
}

window.pwbAgentTog = () => { if (pwb) { pwb.agentOpen = !pwb.agentOpen; pwbPaint() } }
window.pwbPickAgent = (name) => {
  if (!pwb) return
  pwb.agent = name
  pwb.agentOpen = false
  pwbPaint()
}

window.pwbTog = (id) => {
  if (!pwb) return
  if (pwb.sel.has(id)) pwb.sel.delete(id); else pwb.sel.add(id)
  pwbPaint()
}
window.pwbOpen = (id) => {
  if (!pwb) return
  if (pwb.open.has(id)) pwb.open.delete(id); else pwb.open.add(id)
  pwbPaint()
}
window.pwbAll = (on) => {
  if (!pwb) return
  pwb.sel = on ? new Set(pwbRows().map((x) => x.id)) : new Set()
  pwbPaint()
}
window.pwbMode = (m) => { if (pwb) { pwb.mode = m; pwbPaint() } }
window.pwbMerge = (on) => { if (pwb) { pwb.merge = on; pwbPaint() } }

window.pwbRun = async () => {
  if (!pwb) return
  const nums = pwbRows().filter((x) => pwb.sel.has(x.id)).map((x) => x.shotNumber)
  if (!nums.length) return
  const mode = pwb.mode, merge = pwb.merge, agent = pwb.agent
  const sourceScriptNodeId = pwb.sourceScriptNodeId
  /*
   * **窗留着**（规格里就是这样：提交期间关闭钮不渲染、Esc 和点外面都关不掉）。
   * 原来这儿一提交就 close() —— 那是我自己加的一步，不是量出来的。
   * 差别不只是好看：这一发要跑几十秒到几分钟，窗一关，「我刚才勾了哪几镜、
   * 选的是哪一档」当场就没了，回来只剩一句 toast。
   */
  pwb.busy = true
  pwbPaint()
  try {
    await composeCall(mode === 'concat'
      ? { shotNumbers: nums, revert: true, ...(sourceScriptNodeId ? { sourceScriptNodeId } : {}) }
      // agent 空着就不发这个键 —— 服务端「不给 = 默认那位」，发个空串等于说「有人叫空字符串」
      : { shotNumbers: nums, merge, ...(agent ? { agent } : {}),
          ...(sourceScriptNodeId ? { sourceScriptNodeId } : {}) })
  } finally { if (pwb) pwb.busy = false }
  // 跑完了才关。中途被人从别处关掉（pwb 已清）就什么都不做
  if (pwb) { pwb = null; $('#dlg').close() }
}

/** 整表那颗「合成最终提示词」。画布节点上那颗也走这一条（同一份实现） */
window.composeAll = async (sourceScriptNodeId) => {
  if (!data.shots.length) return toast(window.popT('workflow:needStoryboardToCompose'), true)
  /*
   * 默认勾中哪几行 —— 规格里的判据是「两段最终提示词里有一段是空的」。
   *
   * **这条规则照搬字面会一行都勾不中。** 它假定那一列只有一个身份：
   * 合成出来的成品，没合成过就是空的。我们那一列身兼两职（免费档是「画面那一段的料」，
   * 付费档才是成品），而且预览拼出来的字**永远非空** —— 组装器末尾那句【要求】保底。
   * 于是「空」这个条件在我们这儿是恒假的，默认选中永远 0/N，那个规则等于没写。
   *
   * 对得上的是「这一行还没有成品」：免费档（promptMode 不是 ai）从来没合成过，
   * 付费档里某一段是空的说明那一段没写出来。判据换了，问的还是那一句话。
   */
  const need = data.shots.filter((s) => {
    const p = s.prompts || {}
    const st = p.promptStates || {}
    return p.promptMode !== 'ai' || st.image === 'none' || st.video === 'none'
  })
  pwb = {
    sel: new Set(need.map((s) => s.id)), open: new Set(), mode: 'smart', merge: false,
    sourceScriptNodeId: sourceScriptNodeId || '',
    // agent = 让谁跑（空 = 默认那位）。agentOpen = 那颗下拉的浮层开着没
    agent: '', agentOpen: false,
  }
  $('#dlg').className = 'pwb'
  $('#dlgT').innerHTML = ((window.popT?window.popT("workflow:composeFinalPrompt"):"合成最终提示词")) + pwTip(PWB_USE_TIP)
  $('#dlgB').innerHTML =
    '<div class="pwb-l" id="pwb-list"></div>' +
    '<div class="pw-ft">' +
      '<div class="l"><label style="display:flex;align-items:center;gap:6px;font-size:12px">' +
        ("<input type=\"checkbox\" id=\"pwb-all\" onchange=\"pwbAll(this.checked)\">" + (window.popH?window.popH("workflow:selectAllShots"):"全选镜头") + "</label>") +
        '<span class="dim" id="pwb-cnt" style="font-size:12px"></span>' +
        '<span class="pwb-md" id="pwb-md"></span></div>' +
      '<div class="r">' +
        '<label class="pw-un" id="pwb-mg" title="' + esc('手改过的那几镜原样留着，只重算没被人动过的' +
          '（merge 档）。跳过的镜一发 token 都不花') + '">' +
          '<input type="checkbox" onchange="pwbMerge(this.checked)">保留手编版</label>' +
        '<fieldset class="pw-md" aria-label="生成方式">' +
          '<label title="' + esc('让模型读剧本、分镜和资产，写成一段完整提示词。更自然，花积分。') +
            ("\"><input type=\"radio\" name=\"pwb-mode\" value=\"smart\" checked onchange=\"pwbMode('smart')\">" + (window.popH?window.popH("workflow:smartCompose"):"智能合成") + "</label>") +
          '<label title="' + esc('在本地按固定模板把各列（角色、场景、道具、画面、光影、运镜、对白…）拼成提示词，马上好，不花积分。') +
            ("\"><input type=\"radio\" name=\"pwb-mode\" value=\"concat\" onchange=\"pwbMode('concat')\">" + (window.popH?window.popH("nodes:autoConcat"):"自动拼接") + "</label>") +
        '</fieldset>' +
        '<button class="pwb-go" id="pwb-go" onclick="pwbRun()">确认合成</button></div>' +
    '</div>' +
    '<div class="dim" id="pwb-mgw" style="font-size:11.5px;margin:8px 0 0;color:var(--warn)"></div>'
  pwbPaint()
  $('#dlg').showModal()
}

/*
 * 关窗这三条都要经过工作台，否则「改了没存」会静悄悄丢：
 *   头上那颗「关闭」 → dlgClose（全站共用那一个 <dialog> 的关法，别的弹窗照旧直接关）
 *   Esc            → cancel 事件里拦下来，走同一条
 *   关掉之后        → 把两张窗的状态清干净，不然下一次开进来还带着上一镜的草稿
 * 点窗外不关，<dialog> 默认就不关，不用做什么。
 */
window.dlgClose = () => {
  if (pwb && pwb.busy) return   // 跑起来之后这张窗关不掉
  if (pw) return pwClose()
  $('#dlg').close()
}
$('#dlg').addEventListener('cancel', (e) => {
  if (pwb && pwb.busy) return e.preventDefault()
  if (!pw) return
  e.preventDefault()
  pwClose()
})
$('#dlg').addEventListener('close', () => { pw = null; pwb = null })
/*
 * 两颗浮层（版本下拉、模型下拉）点别处就收起来。
 *
 * 挂在 <dialog> 上而不是 document 上：这两颗只可能开在这张窗里，
 * 而挂 document 会在窗关掉之后继续吃全站的每一次点击。
 * 冒泡阶段（不是 capture）—— 浮层自己那几颗按钮要先跑完：
 * 「设为当前」靠 stopPropagation 挡住这一段，点行那一路本来就在浮层里、这儿判不中。
 * 写成 capture 的话，这一段会赶在按钮的 onclick 之前把整层重画掉，
 * 症状是「点了什么都没发生」。
 */
$('#dlg').addEventListener('click', (e) => {
  if (pw && pw.vs && !e.target.closest('.pw-vs')) { pw.vs = ''; pwPaint() }
  if (pwb && pwb.agentOpen && !e.target.closest('.pwb-md')) { pwb.agentOpen = false; pwbPaint() }
})

// ================================================================ 表格

function renderTable() {
  $('#rows').innerHTML = data.shots.map((s) => {
    const cell = (k, ph, cls) =>
      '<td class="' + (cls || '') + '"><div class="cell" contenteditable data-t="shot" data-id="' + s.id +
      '" data-f="' + k + '" data-ph="' + ph + '">' + esc(s[k]) + '</div></td>'
    const propNames = (s.propIds || [])
      .map((id) => (data.assets.find((a) => a.id === id) || {}).name).filter(Boolean).join('、')
    /**
     * 本镜参考帧（referenceImage，管「构图像这样」，只管这一镜）。
     * 挂 / 取原来只在检视面板里有，面板删了就落到这一格来 —— 用的还是 canvas.ts 那套
     * attachRefs / dropRef，一份实现两个入口，不再抄一遍上传逻辑。
     */
    const pin = s.referenceImage
      ? '<span class="pin" title="本镜参考帧：' + esc(s.referenceImage) + '&#10;点图看大的，角上的 × 取下">' +
        '<img src="' + media(s.referenceImage) + '" onclick="zoom(this.src)">' +
        '<b onclick="dropRef(\'shot\',\'' + s.id + '\',0)" title="取下这张">×</b></span>'
      : '<span class="pin drop" data-k="shot" data-did="' + s.id + '"' +
        ' title="挂一张构图参考图，只管这一镜。点一下选文件 · 拖进来 · 停在这儿 Ctrl+V 粘贴 · 不花点数">📎</span>'
    /**
     * v1 / v2 / v3。重抽是往后追加一版，不是覆盖 —— 挑哪一版当这一镜的图，
     * 原来只有检视面板上有按钮，window.pick 这条路本身一直都在。
     * 按钮上挂模型名：几版常常是换着模型抽出来的，而「哪个模型更适合这一镜」
     * 才是重抽真正要学到的东西。
     */
    const vars = (s.variants || []).filter((v) => v.kind === 'image' && v.status === 'completed')
    const varRow = vars.length > 1
      ? '<div class="vars">' + vars.map((v) => '<button class="' +
          (s.image && v.id === s.image.id ? 'on' : '') + '" title="' +
          esc(modelById(v.model) || v.model || '') + '" onclick="pick(\'' + v.id + '\')">v' +
          v.variant + '</button>').join('') + '</div>'
      : ''
    /**
     * 「这张是改行之前出的」只在**真有画面**的时候说 ——
     * 一个还没生成的空位挂「已过期」是自相矛盾的。
     * 不拦任何操作，也不自动重跑：整图几十块钱，重跑得他自己点。
     */
    // extra 是贴在画面右上角的东西（现在只有静帧那格的参考帧图钉）。
    // 摆进 .fw 里而不是跟在后面浮动：.fw 是 position:relative 的那一层，
    // 浮在外面的话它会跟着底下那排按钮换行，跑到跟画面无关的位置去
    const frame = (a, isVideo, extra) => {
      const src = artUrl(a)
      const stale = src && s[isVideo ? 'videoPromptState' : 'imagePromptState'] === 'none'
        ? '<div class="stale" title="这一行在生成之后改过。想让画面跟上，点「重抽」——&#10;不点也没关系，现在这张会一直留着">这行改过</div>'
        : ''
      const body = src
        ? (isVideo ? '<video src="' + src + '" controls preload="metadata"></video>'
                   : '<img src="' + src + '" loading="lazy" onclick="zoom(this.src)">')
        : '<div class="ph">未生成</div>'
      return '<div class="fw">' + body + stale + (extra || '') + '</div>'
    }
    /**
     * 每一格底下挂「重抽 / 下载」。下载按钮只在真有文件时才出现 ——
     * 一个点了没反应的按钮比没有按钮更让人怀疑是坏了。
     */
    const acts = (a, kind) =>
      '<div class="row-acts"><button onclick="gen(\'' + s.id + '\',\'' + kind + '\')">重抽</button>' +
      (a && a.path ? '<button onclick="dl(\'' + esc(a.path) + ("')\">" + (window.popH?window.popH("workbench:download"):"下载") + "</button>") : '') + '</div>'
    const vid = s.draft   // 顶栏那颗草稿/成片下拉撤了，这张表恒看草稿档
    return '<tr>' +
      '<td class="num"><a href="#" onclick="showPrompt(\'' + s.id + '\');return false">' + s.shotNumber + '</a></td>' +
      pmCell(s) +
      '<td class="frame">' + frame(s.image, false, pin) + varRow + acts(s.image, 'still') + '</td>' +
      '<td class="frame">' + frame(vid, true) + acts(vid, 'motion') + '</td>' +
      cell('plotDescription', '情节') + cell('shotSize', '景别') +
      cell('cameraAngle', '机位') + cell('cameraMovement', '运镜') +
      cell('characterAction', '动作') + cell('emotion', '神情') +
      '<td class="ro">' + esc(propNames) + '</td>' +
      cell('sceneTags', '场景') +
      cell('lightingAndAtmosphere', '光线', 'watch') +
      cell('dialogue', '台词') + cell('audioEffects', '音效') +
      // 时长 0 = 还没定，格子留空（清空这一格也就是把它退回未定）。
      // 显示 0 的话人会以为自己已经定了一个数，而实际下单走的是模型默认档
      '<td class="num"><div class="cell" contenteditable data-t="shot" data-id="' + s.id +
        '" data-f="durationSeconds" title="留空 = 按模型默认档">' +
        (Number(s.durationSeconds) > 0 ? s.durationSeconds : '') + '</div></td>' +
      '<td class="num"><button class="danger" onclick="dropShot(\'' + s.id + '\')">删</button></td>' +
      '</tr>'
  }).join('') +
    '<tr><td colspan="17" style="padding:8px;display:flex;gap:8px;align-items:center">' +
    ("<button onclick=\"addShot()\">" + (window.popH?window.popH("workflow:addShot"):"＋ 加一镜") + "</button>") +
    /* 整片合成摆在这儿而不是顶栏：它是「对这张表做一件事」，跟＋加一镜同一族。
       顶栏那个位置放的东西越少，剩下的越好懂（同影片墙那条注释） */
    ("<button onclick=\"composeAll()\" title=\"用模型把这些镜的提示词写成成品（七段式：按秒分段 · 每段一条禁止清单 · 站位与朝向）。&#10;按用量计费，不出图、不下单\">" + (window.popH?window.popH("workflow:composeFinalPrompt"):"合成最终提示词") + "</button>") +
    '<span class="dim" style="font-size:11.5px">' + composedCount() + '</span>' +
    '</td></tr>'
}

// ================================================================ 影片墙

function renderFilms() {
  /**
   * 从管理台点进来的「只看某某的工程」。筛在前端做，因为服务端那条 ?all=1
   * 本来就把 ownerSub 一起给了，再加一个按人过滤的查询参数只是多一套要维护的东西。
   * ownerSub 为空 = 所有者的老数据（服务端 mine() 那段），归到所有者名下。
   */
  const shown = memberOnly
    ? films.filter((f) => (f.ownerSub || (me && me.sub)) === memberOnly)
    : films
  const cards = shown.map((f) => {
    // 别人的片子挂个名字。自己的不挂 —— 一墙都是「我的」等于没信息
    const own = f.owner
      ? '<div class="dim" style="margin-top:4px">' + esc(f.owner.name) + ' 的</div>' : ''
    // 格子一律 16:9，图 contain 不裁（见 .cov 那段注释）。不再按每部片的画幅撑格子 ——
    // 那样一部竖片就能把整行顶到三倍高，把后面的片子挤到下一行
    const cov = f.cover
      ? '<img class="cov" src="' + media(f.cover) + '" loading="lazy">'
      : '<div class="cov ph">还没有静帧</div>'
    const pct = f.shots ? Math.round((f.done / f.shots) * 100) : 0
    // 改名和删除挂在卡片上而不是顶栏：顶栏那个位置放的东西越少，剩下的越好懂
    // 「复制」跟它们同一批：也是管理动作，也只在悬停时出现，不抢「进片子」那一下
    const acts = '<div class="acts">' +
      '<button onclick="event.stopPropagation();renameFilm(\'' + f.id + ("')\">" + (window.popH?window.popH("workbench:rename"):"重命名") + "</button>") +
      '<button onclick="event.stopPropagation();copyFilmTo(\'' + f.id + ("')\">" + (window.popH?window.popH("workbench:copy"):"复制") + "</button>") +
      '<button class="danger" onclick="event.stopPropagation();dropFilm(\'' + f.id + ("')\">" + (window.popH?window.popH("workbench:delete"):"删除") + "</button></div>")
    // logline 从卡面上撤掉，挪进 title：影片墙是「认出这是哪部片」的地方，
    // 而认片子靠的是封面和名字。十部片里九部没写 logline，那一行显示的其实是
    // 一整墙的「（没写 logline）」—— 占着位置、挤掉封面、一个字的信息量都没有。
    // 写了的仍然读得到，鼠标停在卡片上就出来
    return '<div class="card" onclick="openFilm(\'' + f.id + '\')"' +
      (f.logline ? ' title="' + esc(f.logline) + '"' : '') + '>' + cov +
      '<div class="b"><b>' + esc(f.title) + '</b>' +
      '<div class="dim" style="margin-top:6px">' + f.shots + ' 镜 · ' + f.seconds + 's · ' +
        Math.round(Number(f.spend.points)) + (" " + (window.popH?window.popH("billing:pointsUnit"):"点") + "</div>") +
      '<div class="bar"><i style="width:' + pct + '%"></i></div>' + own + acts + '</div></div>'
  })
  // 「＋ 新建影片」钉在第一行第一个，**不跟着片子数量漂**。
  // 原来是 push 到最后：三部片的时候它在第一行末尾，四部就掉到第二行开头，
  // 开了「显示所有人的」又换一个位置 —— 同一个按钮每次在不同的地方，
  // 每次都得先找一遍。放在左上角这个位置它永远不动，肌肉记忆才立得住。
  // 按人筛的时候不摆「＋ 新建影片」：这一刻他在看别人的工位，
  // 从这儿建出来的片却会落到他自己名下 —— 一颗按了会去到别处的按钮
  if (!memberOnly) {
    cards.unshift('<div class="card new" onclick="newFilm()"><div>＋<br>新建影片</div></div>')
  }
  // 开关只给所有者看：member 传 ?all=1 服务端也不认，给他一个按不动的开关是骗人
  const who = memberOnly && memberList ? memberList.find((u) => u.sub === memberOnly) : null
  const bar = memberOnly
    ? '<div class="scope">只看 <b>' + esc(who ? who.name : '这个成员') + '</b> 的工程' +
      '<button onclick="clearMemberOnly()">看全部</button></div>'
    : scopeBar('films', '影片', '别人的片子你照样管得着，只是不占你这面墙。')
  if (memberOnly) $('#meta').textContent = shown.length + ' 部影片'
  // 一部片子都没有 = 这个人是第一次来。这一刻只该讲一件事：把你的 AI 接进来。
  // 一面空墙加一个「＋」按钮，等于让他自己去猜这东西怎么用 —— 而这个产品的用法恰恰不是显然的。
  const empty = !shown.length && !memberOnly
  $('#films').innerHTML = bar + (empty ? onboardPanel() : '') +
    '<div class="grid"' + (empty ? ' style="display:none"' : '') + '>' + cards.join('') + '</div>'
}

/**
 * 影片墙和资产墙各自那条开关。wall 是 films / assets，两面墙各记各的（见 scopeQ）。
 *
 * 开关只给看得到别人东西的人：普通成员传 all=1 服务端也不认，给他一个按不动的开关是骗人。
 * 管理员按得动，但他的「所有人」是**他管得着的那批人 + 他自己**（服务端 adminScope 算的），
 * 所以这行小字对他不算谎 —— 他勾上之后看到的确实是他那个「所有人」。
 */
function scopeBar(wall, noun, tail) {
  if (!canSeeOthers()) return ''
  const on = wall === 'assets' ? showAllAssets : showAll
  return '<div class="scope"><label><input type="checkbox"' + (on ? ' checked' : '') +
    ' onchange="toggleAll(\'' + wall + '\', this.checked)"> 显示所有人的' + noun + '</label>' +
    '<span class="dim">默认只看你自己建的。' + tail + '</span></div>'
}

// ================================================================ 资产墙

/**
 * 资产不属于任何一部片，所以单独拉一次，不搭 /films/<id> 那趟车。
 *
 * 每次切进来都重拉：这一屏最常见的用法就是「我的 AI 刚说建好了，我来看看」，
 * 此刻拿缓存等于告诉他没建成。一次 GET 不花点数，不值得为它做失效判断。
 */
/**
 * 只看某一类。这一屏是一面全的墙，顶上那排 .ktab 是筛子，空串 = 全都看。
 *
 * （原来这儿还有一个 openLib()，给画布底部条第 4、5 格用 —— 点一下切到这一屏来。
 *  那是错的：那两颗弹的是**压在画布上的浮层**，挑完节点落到图上，人不离开画布。
 *  现在两颗都走 canvas.ts 的 assetPick()，这个函数没人叫了，删掉。） */
let assetKind = ''
window.setAssetKind = (kind) => { assetKind = kind || ''; renderAssets() }

async function loadAssets() {
  setTitle('PopxTV', false)
  try {
    assetList = await api(assetManageUrl())
    $('#meta').textContent = assetList.length + ' 个资产'
  } catch (err) {
    $('#assets').innerHTML = '<div class="hint">没拉到资产：' + esc(err.message) + '</div>'
    return
  }
  renderAssets()
}

/**
 * 一张卡 = 一个资产。图取 refImages 的**最后一张** ——
 * 重出定妆照是往后追加的，最后那张才是他现在认的那个长相。
 */
function renderAssets() {
  if (!assetList) return
  const label = { character: '角色', location: '场景', prop: '道具', style: '风格', audio: '音频', other: '其它' }
  // 筛子那条：只列**这面墙上真有的**类别。摆一颗点开是空的「音频」不如不摆
  const kinds = ['character', 'location', 'prop', 'style', 'audio', 'other']
    .filter((k) => assetList.some((a) => a.kind === k))
  const tabs = kinds.length < 2 ? '' : '<div class="kinds">' +
    ['', ...kinds].map((k) => '<button class="ktab' + (assetKind === k ? ' on' : '') +
      '" onclick="setAssetKind(\'' + k + '\')">' + (k ? label[k] : '全部') + ' ' +
      (k ? assetList.filter((a) => a.kind === k).length : assetList.length) + '</button>').join('') +
    '</div>'
  const shown = assetKind ? assetList.filter((a) => a.kind === assetKind) : assetList
  const cards = shown.map((a) => {
    const last = a.refImages && a.refImages.length ? a.refImages[a.refImages.length - 1] : null
    const cov = last
      ? '<img class="cov" src="' + media(last) + '" loading="lazy" onclick="zoom(this.src)">'
      : ("<div class=\"cov ph\">" + (window.popH?window.popH("workflow:noPortrait"):"还没有定妆照") + "</div>")
    /**
     * 参考图那一栏折在 <details> 里。
     *
     * 展开的内容是 canvas.ts 的 refBox —— 检视面板删掉之后，「改描述 / 加参考图 / 取下参考图」
     * 这三件事只剩这一处能做，所以它必须完整（八张全铺、每张一个取下、一个能点能拖能粘的落点），
     * 不能只留一句「共 N 张」。
     * 但**默认收着**：这一屏的用处是「我有哪些资产」，二十个资产每个铺八张缩略图，
     * 这一页就得滚一分钟。<details> 是浏览器原生的，不用写一行 JS，键盘也能开。
     */
    const n = (a.refImages || []).length
    const refs = ("<details class=\"refs-fold\"><summary>" + (window.popH?window.popH("workflow:referenceImage"):"参考图") + " ") + n + ' 张 · 加 / 取下 / 看大图</summary>' +
      refBox('asset', a.id, a.refImages || []) + '</details>'
    // 别人的资产挂个名字，跟影片卡一个规矩。自己的不挂 —— 一墙都是「我的」等于没信息
    const own = a.owner
      ? '<div class="dim" style="margin-top:6px;font-size:12px">' + esc(a.owner.name) + ' 的</div>' : ''
    /**
     * 描述**就地可改**（data-t="asset" 走的是本文件末尾那个 focusout）。
     * 改这里会传播到引用它的每一镜 —— 这正是原来检视面板上那一格干的事。
     */
    return '<div class="card" style="cursor:default">' + cov + '<div class="b">' +
      '<b>' + esc(a.name) + '</b><span class="ktag">' + (label[a.kind] || a.kind) + '</span>' +
      '<div class="desc cell" contenteditable data-t="asset" data-id="' + a.id +
        '" data-f="description" data-ph="写一句描述（它是重出定妆照时的依据）">' +
        esc(a.description || '') + '</div>' + refs + own + '</div></div>'
  })
  /**
   * 空态要说的不是「这里没东西」，而是**东西该从哪来**。
   * 会走到这一屏的人多半是 AI 刚跟他说「建好了 4 个资产」，他来找那 4 个 ——
   * 一句「暂无资产」会让他以为白花了钱。
   */
  const hint = assetList.length
    ? '<div class="hint">角色、场景、道具、风格。<b>每项默认属于创建它的项目</b>；' +
      '要给另一部片使用，先明确发布到共享库，再导入一份独立副本。' +
      '<b>让每一镜长得一样的是定妆照那张图，不是这段描述</b> —— 描述改了要重出定妆照才算数。' +
      '定妆照就是这个角色的长相依据，点图看大的。</div>'
    : '<div class="hint">还没有资产。<b>资产是项目里的角色、场景、道具和风格</b>，' +
      '也是连续性的锚点 —— 同一个角色在十二镜里长得一样，靠的就是这里的一张定妆照。<br>' +
      '让你的 AI 建就行（「先把角色和场景定下来」），它建完这一屏就有了；' +
      '也可以进画布自己加资产节点。</div>'
  // 筛出来一个都没有的时候也得说话，否则看着像「资产全没了」
  const empty = assetList.length && !cards.length
    ? '<div class="hint">这一类还没有。上面切「全部」看别的。</div>' : ''
  $('#assets').innerHTML = scopeBar('assets', '资产',
    '这个勾跟影片墙那个是<b>分开</b>的：那边打开不会把别人的角色带到这面墙上。' +
    '别人建的角色和场景勾上能看到，但别去改 —— 那是他片子的连续性依据。') +
    hint + tabs + empty + '<div class="grid">' + cards.join('') + '</div>'
}

/* zoomAll 拆了。它的名字是「把历次定妆照全铺出来」，实际只 zoom 了最后一张 ——
   而卡片上那条「共 N 张，都看看 →」正是点它。现在参考图那一栏真把 N 张全铺出来了
   （refBox，折在 <details> 里），每张自己就能点开看大的，这个函数没有调用方了。 */

// ================================================================ 成员（只有所有者）

let memberList = null, shareQueue = null, memberTab = 'people', trashList = null
/**
 * 从回收站点进来的那一部（所有者专用，一次一部）。
 *
 * 非有不可：影片名单默认只列活着的，而 loadOnce 里那条
 *「名单里没有这个 filmId 就退回 films[0]」会把人当场弹到别的片子上 ——
 * 接口是通的、按钮是亮的，点下去开的却是另一部，比报错更难查。
 * 所以把它**临时并进名单**，直到他自己开别的片为止（刷新即失效，那正好）。
 */
let adminFilm = null

/**
 * 所有者的管理台。**一屏装三件事**：成员的钱、成员的工程、别人投上来的分享。
 *
 * 原来这里只有一张只读的账表，理由是「动别人的钱和凭据，隔一层命令行挡住手滑」。
 * 那条理由只管得住发点 / 设上限 / 吊令牌，管不住另外两件事：
 * 分账号之后所有者**再也点不进成员的工程**（出了事只能问「你那部片叫什么」），
 * 而分享审核如果没有入口，投上来的东西要么谁也审不了、要么直接上墙。
 * 这两件都是「看一眼、按一下」的活，本来就该在页面上。
 *
 * 一次拉两趟接口：标签条上那个待审数是这一屏存在的理由，
 * 藏在第二个标签后面等人点开才算，等于没有。
 */
async function loadMembers() {
  setTitle('PopxTV', false)
  /* 审核队列是「审核」页的东西。管理员可能只发了成员页 —— 那趟请求会 403，
     跟名单一起 Promise.all 就是整屏「没拉到」，所以按权限决定拉不拉 */
  const canReview = !me || !me.admin || !me.admin.pages || me.admin.pages.includes('review')
  try {
    const [list, queue] = await Promise.all([(!me?.admin?.pages||me.admin.pages.includes('people'))?api('/members'):[], canReview ? api('/shares?queue=1') : []])
    memberList = list
    shareQueue = queue
    paintReviewDot()
    const wait = queue.filter((s) => s.status === 'pending').length
    $('#meta').textContent = list.length + ' 个成员' + (wait ? ' · ' + wait + ' 份待审' : '')
  } catch (err) {
    $('#members').innerHTML = '<div class="hint">' + window.popH('workflow:loadDetailsFailed',{reason:err.message}) + '</div>'
    return
  }
  if (!groupList&&(!me?.admin?.pages||me.admin.pages.includes('people'))) loadGroups()
  renderMembers()
}

window.setMemberTab = (t) => {
  if(memberTab===t)return
  memberTab = t
  renderMembers()
  /* 模型清单要走一趟网关（discover 有 10 分钟缓存），点开才拉，别让进管理台先等它 */
  if (t === 'models' && !modelData) loadModelCfg()
  /* 画布工具是本机查库，快得多，但没必要在成员页首屏白查一次 */
  if (t === 'tools' && !toolData) loadToolCfg()
  /* 助手这格要拉中转那四百来行价目表，同理点开才拉 */
  if (t === 'agents' && !agentData) loadAgentCfg()
  /* 官方风格库只给超管，封面不少，仍然按需拉，不拖慢成员页首屏。 */
  if (t === 'styles' && !officialStyleData) loadOfficialStyleCfg()
  /* 人像库（官方数字人 / 真人素材，只给超管）同理按需拉 */
  if (t === 'portraits' && !portraitAdmin) loadPortraitAdmin()
  /* 密钥（只给超管）：每次点开都重拉，环境变量或别的窗口可能刚改过 */
  if (t === 'keys') loadKeyAdmin()
  if (t === 'storage') storageLoad()
  /* 回收站是另一趟查询（deleted=1），跟成员表没关系，点开才拉 */
  if (t === 'trash' && !trashList) loadTrash()
}

/** 顶栏「后台管理」页签上那个待审数，画的是手里这份 shareQueue（2026-10-12 从「成员」改名） */
function paintReviewDot() {
  const n = (shareQueue || []).filter((s) => s.status === 'pending').length
  const el = $('#tabMembers')
  if (el) el.innerHTML = ((window.popT?window.popT("workbench:admin"):"后台管理")) + (n ? ' <span class="warn">' + n + '</span>' : '')
}

/**
 * 重拉队列并刷页签。**不轮询** —— 投分享是一天按几次的动作，
 * 为它每几秒问一趟服务端不值当。进站问一次，审完就地更新。
 */
async function syncReviewDot() {
  try {
    shareQueue = await api('/shares?queue=1')
    paintReviewDot()
  } catch (err) { /* 拉不到就不标那个数，页签照旧能点 */ }
}

/** 相对时间。管理员看的是「多久没动静了」，不是「几点几分」 */
function ago(ts) {
  if (!ts) return ("<span class=\"zero\">" + (window.popH?window.popH("workflow:never"):"从未") + "</span>")
  const m = Math.floor((Date.now() - ts) / 60000)
  if (m < 1) return window.popT('admin:innerRelativeNow')
  if (m < 60) return window.popT('admin:innerRelativeMinute',{count:m})
  if (m < 1440) return window.popT('admin:innerRelativeHour',{count:Math.floor(m/60)})
  return window.popT('admin:innerRelativeDay',{count:Math.floor(m/1440)})
}

// Reconcile server-rendered admin markup without remounting unchanged controls.
function adminPatch(root,html){
 const template=document.createElement('template');template.innerHTML=html
 function sync(parent,next){
  const wanted=[...next.childNodes]
  for(let i=0;i<wanted.length;i++){
   const fresh=wanted[i];let old=parent.childNodes[i]
   const same=(a,b)=>a&&a.nodeType===b.nodeType&&(a.nodeType!==1||(a.tagName===b.tagName&&a.id===b.id))
   if(!same(old,fresh)){const match=fresh.nodeType===1&&fresh.id?[...parent.childNodes].slice(i+1).find(n=>same(n,fresh)):null;if(match){parent.insertBefore(match,old||null);old=match}else{parent.insertBefore(fresh.cloneNode(true),old||null);continue}}
   if(old.nodeType!==1){if(old.nodeValue!==fresh.nodeValue)old.nodeValue=fresh.nodeValue;continue}
   if(['financeBody','analyticsBody','accountSettingsBody','accountBillingBody'].includes(old.id)&&old.childNodes.length)continue
   if(old.id==='llmDetail'&&old.childNodes.length&&!fresh.childNodes.length)continue
   if(old===document.activeElement&&old.matches('input,textarea,[contenteditable]'))continue
   // 这些折叠区由用户开关；后台刷新只更新内容，不重置同一节点的展开状态。
   if(old.id&&old.matches('details[data-admin-disclosure]')&&fresh.hasAttribute('data-admin-disclosure'))fresh.open=old.open
   for(const attr of [...old.attributes])if(!fresh.hasAttribute(attr.name)&&attr.name!=='data-pm'&&attr.name!=='data-admin-scrolling')old.removeAttribute(attr.name)
   for(const attr of fresh.attributes)if(old.getAttribute(attr.name)!==attr.value)old.setAttribute(attr.name,attr.value)
   if(old.matches('input')){old.value=fresh.value;old.checked=fresh.checked}
   sync(old,fresh)
  }
  while(parent.childNodes.length>wanted.length)parent.lastChild.remove()
 }
 const top=root.scrollTop,left=root.scrollLeft;sync(root,template.content);root.scrollTop=top;root.scrollLeft=left
}

function renderMembers() {
  if (!memberList) return
  /*
   * **手指还按在卡片上的时候，一次都不许重画。**
   *
   * 重画走 adminPatch 的 sync()，它会把 fresh HTML 里没有的属性全删掉 ——
   * 包括拖动时挂在行上的 style.transform。拖到一半被外面重画一次
   * （画布工具那一屏改完就重拉，成员那屏还有轮询），手底下这张卡当场归位，
   * 而手指还在动 —— 剩下的路全是错的。
   * 松手时 dragRows 自己把这个标志清掉，紧接着按新次序重画一次，那一次必须放行。
   */
  if (dragBusy) return
  const wait = (shareQueue || []).filter((s) => s.status === 'pending').length
  const tab = (k, label) => '<button class="' + (memberTab === k ? 'on' : '') +
    '" onclick="setMemberTab(\'' + k + '\')">' + label + '</button>'
  /* 能进哪几个页由服务端算好放在 me.admin.pages 里（超管是全的）。
     这里只是不画 —— 拦在路由上，藏起来的页直接发请求照样 403 */
  const ok = (k) => !me || !me.admin || !me.admin.pages || me.admin.pages.includes(k)
  const isSuper = !!(me && me.admin && me.admin.super)
  /* 停在一个自己进不去的页 = 满屏 403。落到第一个进得去的页上 */
  /* 风格库、财务中心 2026-10-08 起按勾选显示（只读，写操作服务端仍只认超管）；原来写死成只给超管，
     权限页上勾了也看不到。权限页本身仍只给超管 */
  /* 单机版（docs/STANDALONE_PLAN.md C1）只有一个人：成员、审核、权限、财务、数据分析这几页没有对象，不画。
     密钥排第一个 —— 单机版进后台头一件事就是填 key */
  const solo = !!(me && me.standalone)
  const SOLO_HIDE = ['people', 'review', 'perms', 'finance', 'analytics']
  const allow = (solo ? ['keys'] : []).concat(['people', 'films', 'models', 'tools', 'agents', 'styles', 'review', 'trash', 'analytics', 'finance'].filter((k) => ok(k === 'films' ? 'people' : k))
    .concat(isSuper ? ['portraits', 'perms', 'storage'].concat(solo ? [] : ['keys']) : []))
    .filter((k) => !solo || !SOLO_HIDE.includes(k)).concat(['account', 'accountBilling'])
  const show = (k) => allow.includes(k)
  if (!allow.includes(memberTab)) {
    memberTab = allow[0] || 'people'
    // 落到的是密钥页、又还没拉过：setMemberTab 那条按需加载没走到，这里补一发
    if (memberTab === 'keys' && !keyAdmin) loadKeyAdmin()
  }
  // 财务中心包含长时间运行的使用分析；后台轮询更新成员数据时不要销毁它。
  if (memberTab === 'finance' && document.getElementById('financeBody')?.querySelector('.ua-root')) return
  const markup = '<div class="mb-col">' +
    '<div class="admin-nav"><div class="tabs">' + (solo && show('keys') ? tab('keys', ((window.popT?window.popT("admin:channelsTitle"):"AI 渠道"))) : '') +
    (show('people') ? tab('people', window.popH('admin:membersCount',{count:memberList.length})) : '') + (show('films') ? tab('films', window.popH('admin:projects')) : '') +
    (show('models') ? tab('models', ((window.popT?window.popT("workbench:model"):"模型"))) : '') +
    (show('tools') ? tab('tools', ((window.popT?window.popT("workflow:canvasTools"):"画布工具"))) : '') +
    (show('agents') ? tab('agents', window.popH('admin:assistant')) : '') +
    (show('styles') ? tab('styles', ((window.popT?window.popT("workflow:styles"):"风格库"))) : '') +
    (show('portraits') ? tab('portraits', ((window.popT?window.popT("workflow:portraits"):"人像库"))) : '') +
    (show('review') ? tab('review', window.popH('admin:review') + (wait ? ' <span class="warn">' + wait + '</span>' : '')) : '') +
    (show('trash') ? tab('trash', ((window.popT?window.popT("workflow:trash"):"回收站")) + (trashList && trashList.length ? ' ' + trashList.length : '')) : '') +
    (show('analytics') ? tab('analytics', ((window.popT?window.popT("billing:analysis"):"数据分析"))) : '') + (show('finance') ? tab('finance', ((window.popT?window.popT("workflow:billingHistory"):"历史账单"))) : '') + (show('perms') ? tab('perms', ((window.popT?window.popT("workbench:permissions"):"权限"))) : '') +
    (!solo && show('keys') ? tab('keys', ((window.popT?window.popT("admin:channelsTitle"):"AI 渠道"))) : '') +
    (show('storage') ? tab('storage', ((window.popT?window.popT("admin:cloudStorage"):"云存储"))) : '') +
    tab('account', ((window.popT?window.popT("external:advanced"):"高级配置"))) + tab('accountBilling', ((window.popT?window.popT("workflow:accountLedger"):"账户明细"))) + '</div></div>' +
    '<div id="adminTabContent">' + (memberTab === 'review' ? reviewPane()
      : memberTab === 'models' ? modelsPane()
      : memberTab === 'tools' ? toolsPane()
      : memberTab === 'agents' ? agentsPane()
      : memberTab === 'styles' ? officialStylesPane()
      : memberTab === 'portraits' ? portraitAdminPane()
      : memberTab === 'trash' ? trashPane()
      : memberTab === 'analytics' ? '<div id=analyticsBody></div>'
      : memberTab === 'finance' ? '<div id="financeBody"></div>'
      : memberTab === 'perms' ? permsPane()
      : memberTab === 'films' ? adminFilmsPane()
      : memberTab === 'keys' ? keyAdminPane()
      : memberTab === 'storage' ? storageAdminPane()
      : memberTab === 'account' ? '<div id="accountSettingsBody"></div>'
      : memberTab === 'accountBilling' ? '<div id="accountBillingBody"></div>'
      : peoplePane()) + '</div></div>'
  const changed=$('#members').dataset.motionTab!==memberTab;$('#members').dataset.motionTab=memberTab;
  adminPatch($('#members'),markup)
  if(changed){$('#adminTabContent').scrollTop=0;$('#adminTabContent').scrollLeft=0;adminFade($('#adminTabContent'))}
  if(changed){
    const nav=$('#members .admin-nav'),selected=nav.querySelector('button.on')
    if(selected){const b=selected.getBoundingClientRect(),n=nav.getBoundingClientRect();const shift=b.left<n.left?b.left-n.left:b.right>n.right?b.right-n.right:0;if(shift)nav.scrollTo({left:nav.scrollLeft+shift,behavior:'instant'})}
  }
  adminScrollbars()
  if (memberTab === 'people') pmBind()
  if (memberTab === 'films' && !adminFilms.data && !adminFilms.loading && !adminFilms.error) adminFilmsLoad()
  if(memberTab==='analytics'&&!$('#analyticsBody').childNodes.length)usageAnalysisMount($('#analyticsBody'),'/admin/analytics',true,{standalone:true})
  if (memberTab === 'finance'&&!$('#financeBody').childNodes.length) financeMount($('#financeBody'))
  if (memberTab === 'account'&&!$('#accountSettingsBody').childNodes.length) adminAccountMount($('#accountSettingsBody'),me)
  if (memberTab === 'accountBilling'&&!$('#accountBillingBody').childNodes.length) billingMount($('#accountBillingBody'),'/billing',false)
}

/* ---------------------------------------------------------- 模型配置（管理台第三格）
 *
 * 这里改的**全是给人看的那层皮**：昵称、描述、顺序、开关、默认。
 * 网关那个 id 一个字都不动 —— 上游 2026-09-01 一天之内把四个视频模型改了名
 * （doubao-seedance-2-0-* → ark-doubao-*），谁把 id 当身份存进库谁就得跟着改。
 * 整条理由在 src/domain/models.ts 开头。
 *
 * 三处手感是想过之后故意做成不一样的：
 * 名字和描述**点一下就改、失焦即存**，没有保存键 —— 全后台就这两个可写字段，
 * 给它们摆一颗保存键等于每次改名多点一下；
 * 价钱**是灰的，永远不给编** —— 能编价就会有「页面写 28、实扣 42」那类账，刚修完一轮；
 * 顺序只在人看的地方生效，AI 拿到的清单照旧按网关的次序（server.ts 那条 videoRank 注释）。
 */
let modelData = null, modelScene = 'video', dragBusy = false

async function loadModelCfg() {
  try { modelData = await api('/admin/models') } catch (err) { modelData = { error: err.message } }
  renderMembers()
}

window.setModelScene = (s) => { modelScene = s; renderMembers() }

function modelsPane() {
  const seg = (k, label) => '<button class="' + (modelScene === k ? 'on' : '') +
    '" onclick="setModelScene(\'' + k + '\')">' + label + '</button>'
  /* 视频 / 图片两档上头：这类卡在跑时卡面上那层流动渐变的参数和预览（10-15，web/gen-look.ts）。
     它不靠模型清单，清单还在拉、或者拉不到的时候照样给 */
  const glk = modelScene === 'video' || modelScene === 'image' ? glkEditor(modelScene) : ''
  if (!modelData) return '<div class="mdl-seg">' + seg('video', ((window.popH?window.popH("admin:innerVideo"):"视频"))) + seg('image', ((window.popH?window.popH("admin:innerImage"):"图片"))) + seg('audio', ((window.popH?window.popH("admin:innerAudio"):"音频"))) + '</div>' + glk + ("<div class=\"empty\">" + (window.popH?window.popH("workflow:modelsLoading"):"模型清单载入中…") + "</div>")
  if (modelData.error) return '<div class="mdl-seg">' + seg('video', ((window.popH?window.popH("admin:innerVideo"):"视频"))) + seg('image', ((window.popH?window.popH("admin:innerImage"):"图片"))) + seg('audio', ((window.popH?window.popH("admin:innerAudio"):"音频"))) + '</div>' + glk +
    ("<div class=\"hint\">" + (window.popH?window.popH("admin:innerModelLoadError"):"模型清单没拉到：")) + esc(modelData.error) + '</div>'
  const list = modelData[modelScene] || []
  const gone = (modelData.gone || []).filter((g) => g.scene === modelScene)
  /* 第三档「音频」2026-09-22 补：音频模型 09-21 接上之后这一屏一直只有两档，昵称 / 停用 / 默认对它一格都配不了 */
  return '<div class="mdl-seg">' + seg('video', ((window.popH?window.popH("admin:innerVideo"):"视频"))) + seg('image', ((window.popH?window.popH("admin:innerImage"):"图片"))) + seg('audio', ((window.popH?window.popH("admin:innerAudio"):"音频"))) + '</div>' +
    glk +
    '<div class="mdl-ls">' + list.map(modelRow).join('') + '</div>' +
    (gone.length
      ? '<div class="mdl-gone">' + gone.map((g) => '<div><b>' + esc(g.id) + '</b>' +
          (g.nickname ? '（' + esc(g.nickname) + '）' : '') + ((window.popH?window.popH("admin:innerRemovedModel"):" 上游已经没有这个 id 了")) +
          '<button onclick="mdlDrop(\'' + esc(g.id) + ("')\">" + (window.popH?window.popH("workflow:clear"):"清掉") + "</button></div>")).join('') + '</div>'
      : '')
}

/** 一张卡：左抓手 / 中 名字·渠道·真身·描述 / 右 价钱·默认·开关 */
function modelRow(m) {
  const id = esc(m.id)
  /*
   * **一个模型一颗「默认」。** 这儿原来是「草稿 / 成片」两颗 —— 用户 2026-09-01 指着说
   * 「不知道什么意思」，而同一套词 2026-08-14 已经在画布浮层上被否过一次
   * （那次的处置是把卡上那颗 tier 删掉，见 nodeTypes.ts）。同一个词被否两回就不该再摆。
   * 两档合成一颗之后，草稿和成片用同一个模型（defaultModels），要给成片单配走 CLI。
   */
  const slot = modelScene === 'image' ? 'image' : modelScene === 'audio' ? 'audio' : 'draft'
  /* renderMembers 里那个同名的是它的局部变量，这儿够不着，重算一次（判据一字不差） */
  const isSuper = !!(me && me.admin && me.admin.super)
  const on = m.isDefault === true
  const pills = '<button class="mdl-p' + (on ? ' on' : '') + ("\" title=\"" + (window.popH?window.popH("admin:innerNewCardDefault"):"新建的卡默认选它") + "\"") +
    ' onclick="mdlSlot(\'' + id + '\',\'' + slot + '\',' + (on ? 1 : 0) + (")\">" + (window.popH?window.popH("workbench:default"):"默认") + "</button>")
  /*
   * 「AI」那颗：用户自己的 AI（令牌建的片）没指定时用它（2026-10-07 用户拍板，服务端见 db 的 aiDefaults）。
   * 和「默认」不同，它可以不配 —— 没配就跟「默认」走，所以亮着的再按一下是取消。
   * 停用的、仅认证用户的不给配（服务端也拦），已经配上的照样画出来好让人取消。
   * 视频那条亮着时左边带一个清晰度下拉：只列这个模型给得出的档，「跟片子」= 不管。
   */
  const aiOn = m.aiDefault === true
  const aiPill = modelScene === 'audio' || ((m.hidden || m.certified) && !aiOn) ? '' :
    '<button class="mdl-p mdl-pa' + (aiOn ? ' on' : '') + '"' +
    (" title=\"" + (window.popH?window.popH("admin:innerExternalDefault"):"用户自己的 AI 没指定时用它")) + (aiOn ? ((window.popH?window.popH("admin:innerClickCancel"):"，再按一下取消")) : '') + '"' +
    ' onclick="mdlAi(\'' + id + '\',' + (aiOn ? 0 : 1) + ')">AI</button>'
  const aiRes = modelScene === 'video' && aiOn
    ? ("<select class=\"mdl-ar\" title=\"" + (window.popH?window.popH("admin:innerAiResolution"):"AI 默认用哪档清晰度") + "\" onchange=\"mdlAiRes('") + id + '\',this.value)">' +
      ("<option value=\"\">" + (window.popH?window.popH("workflow:followFilm"):"跟片子") + "</option>") +
      (m.resolutions || []).map((r) =>
        '<option value="' + esc(r) + '"' + (r === m.aiResolution ? ' selected' : '') + '>' + esc(r) + '</option>').join('') +
      '</select>'
    : ''
  const ed = (cls, field, html, extra) =>
    '<div class="' + cls + '" contenteditable="plaintext-only" spellcheck="false"' + extra +
    ' onfocus="mdlFocus(this)" onblur="mdlSave(this,\'' + id + '\',\'' + field + '\')"' +
    ' onkeydown="mdlKey(event,this)">' + html + '</div>'
  /*
   * 名字后面那三颗标记。**这一屏是唯一能配它们的地方**，另外两处（画布下拉、
   * Agent 选择器）只负责画（canvas.ts 的 markChips）。
   *
   * 资质胶囊是这一轮要修的那件事：它原来纯靠推断（网关报了渠道、且名字里没写过），
   * 所有者把昵称改成「MiniMax H3 官方 · 768P」之后推断自己就熄火了，
   * 而他没有任何地方能把它标回来。现在这一格空着 = 照旧推断（淡的那个就是推断值），
   * 写字顶掉，写一个减号 = 明确不标。
   *
   * 空的时候不显形（位置照占，指上去才亮）—— 和旁边那颗「默认」同一条：
   * 不然二十五行上摆五十颗空框。有值的、以及推断得出值的，常驻。
   */
  const chip = (cls, field, val, ph, tip) =>
    '<div class="' + cls + ' mdl-ed' + (val || ph ? ' mdl-au' : '') + '"' +
    ' contenteditable="plaintext-only" spellcheck="false" data-ph="' + esc(ph) + '"' +
    ' title="' + esc(tip) + '"' +
    ' onfocus="mdlFocus(this)" onblur="mdlSave(this,\'' + id + '\',\'' + field + '\')"' +
    ' onkeydown="mdlKey(event,this)">' + esc(val) + '</div>'
  const ch = chip('mdl-ch', 'badge', m.badge === '-' ? '-' : (m.badge || ''), m.badgeAuto || window.popT('admin:innerBadge'), window.popT('admin:innerBadgeHelp'))
  const tg = chip('mdl-tg', 'tag', m.tag || '', ((window.popH?window.popH("admin:innerTag"):"角标")),
    ((window.popH?window.popH("admin:innerTagHelp"):"名字后面那颗青色角标。写什么是什么（NEW / 限免 / Beta），空着 = 不画")))
  /* 「仅认证用户」。**不是展示，是闸** —— 非认证账号在三个入口都下不了这个模型的单。
     只有超管画得出来（服务端 PATCH 还判一次 isSuper）：一个只勾了「模型」页的管理员
     不该能把某个模型划成自己人专用，那等于绕过认证名单发权限。 */
  const gem = isSuper
    ? '<button class="mdl-gem' + (m.certified ? ' on' : '') + '"' +
      ' title="' + (m.certified ? ((window.popH?window.popH("admin:innerCertifiedClear"):"仅认证用户可用 —— 按一下取消")) : ((window.popH?window.popH("admin:innerCertifiedSet"):"标成「仅认证用户可用」"))) + '"' +
      ' onclick="mdlCert(\'' + id + '\',' + (m.certified ? 0 : 1) + ')">' +
      '<svg viewBox="0 0 14 14"><path d="M3.4 1.6h7.2l2.6 3.5L7 12.6 0.8 5.1z"/></svg></button>'
    : (m.certified
      ? ("<span class=\"mdl-gem on\" title=\"" + (window.popH?window.popH("admin:innerCertifiedSuper"):"仅认证用户可用（只有超管能改）") + "\">") +
        '<svg viewBox="0 0 14 14"><path d="M3.4 1.6h7.2l2.6 3.5L7 12.6 0.8 5.1z"/></svg></span>'
      : '')
  return '<div class="mdl-r' + (m.hidden ? ' off' : '') + '" data-m="' + id + '"' +
      ' onpointerdown="mdlGrab(event,this)">' +
    '<div class="mdl-gr"></div>' +
    '<div class="mdl-b">' +
      '<div class="mdl-hd">' +
        ed('mdl-n', 'nickname', esc(m.nickname || m.label), ' data-base="' + esc(m.label) + '"') + ch + tg + gem +
        '<span class="mdl-i">' + id + (m.inUse ? ' · ' + m.inUse + ((window.popH?window.popH("admin:innerUsedCards"):" 张卡在用")) : '') + '</span>' +
      '</div>' +
      /*
       * 备注这一格的占位符**发的是卡上那行灰字的现值**（服务端 spec），不是一句通用提示。
       *
       * 用户 2026-09-02 说「我想要改的现在的备注，根本没地方找，就是非原有描述替换的过程」：
       * 他在画布上看见一行字，回后台想改，可这一格是空的、而且只在悬停时才浮出四个字，
       * 于是那行字和这一格之间没有任何看得出来的关系。
       * 现在这一格里躺着的就是他看见的那行，写字就是把它顶掉 —— 「替换」这件事自己说清楚了。
       *
       * 原来那条「二十五张都挂着同样四个字 = 二十五条废话」的理由**没被推翻，是被绕开了**：
       * 现在每张挂的都是它自己的那行，不是同一句话，所以可以常驻。
       */
      ed('mdl-d', 'description', esc(m.description),
        ' data-ph="' + esc(m.spec || '') + '"' +
        (" title=\"" + (window.popH?window.popH("admin:innerDescriptionHelp"):"卡上那行灰字。空着 = 显示型号参数（就是这行淡的），写一句就把它顶掉") + "\"")) +
    '</div>' +
    /* 只印头一段：视频那串「最高 28 点/秒（480p 6 / 720p 12 / 1080p 28）」在这一屏是噪音，
       分辨率分档要看的时候在选片那边看，这儿把全文挂 title 上 */
    '<div class="mdl-c" title="' + esc(m.price) + '">' + esc(String(m.price).split('（')[0]) + '</div>' +
    '<div class="mdl-df">' + aiRes + aiPill + pills + '</div>' +
    '<button class="mdl-sw' + (m.hidden ? '' : ' on') +
      '" title="' + (m.hidden ? ((window.popH?window.popH("admin:innerDisabled"):"已停用：谁都调不动它")) : ((window.popH?window.popH("admin:innerInUse"):"在用"))) + '"' +
      ' onclick="mdlHide(\'' + id + '\',' + (m.hidden ? 0 : 1) + ')"></button>' +
  '</div>'
}

/* 进来时先记住原值：没改过的失焦不该发请求（点进去看一眼再点走，很常见） */
window.mdlFocus = (el) => { el.dataset.was = el.textContent.trim() }
window.mdlKey = (e, el) => {
  if (imeKey(e)) return
  if (e.key === 'Enter') { e.preventDefault(); el.blur() }
  if (e.key === 'Escape') { el.textContent = el.dataset.was || ''; el.blur() }
}
window.mdlSave = (el, id, field) => {
  const v = el.textContent.trim()
  if (v === (el.dataset.was == null ? '' : el.dataset.was)) return
  el.dataset.was = v
  /* 昵称跟网关原名一字不差 = 等于没起昵称，存空串。这样上游改了 label，显示跟着走 */
  const val = field === 'nickname' && v === el.dataset.base ? '' : v
  const row = (modelData[modelScene] || []).find((m) => m.id === id)
  if (row) row[field] = val
  /* 空的资质/角标格要跟着藏回去（.au 那条），不然刚清空的框会一直亮着一个空盒 */
  if (field === 'badge' || field === 'tag') el.classList.toggle('mdl-au', !!(val || el.dataset.ph))
  mdlWrite({ modelId: id, [field]: val }, false)
}

/*
 * 「仅认证用户」那颗宝石。**要重拉**：它改的不是这一行的长相，是「谁调得动它」，
 * 而画布那两处清单的 locked 是服务端按看的人算的 —— 本地改一个字段假装成功，
 * 下一次刷新才发现服务端没收（比如自己其实不是超管），中间这段时间屏幕在说谎。
 */
window.mdlCert = (id, on) => mdlWrite({ modelId: id, certified: Boolean(on) }, true)

/**
 * 写一条。**停用和默认这两件要重拉，改名改描述不用。**
 * 服务端在这两件上会顺手动别的行（设了新默认，旧那条得清掉；
 * 停用了正在当默认的，它的默认槽也跟着清），只更新本地这一行会让屏幕上出现两个默认。
 */
async function mdlWrite(patch, reload) {
  const body = { scene: modelScene }
  Object.keys(patch).forEach((k) => { if (patch[k] !== undefined) body[k] = patch[k] })
  try {
    await api('/admin/models', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (err) { toast(((window.popH?window.popH("admin:innerSaveError"):"没存上：")) + err.message, 'bad'); await loadModelCfg(); return }
  if (reload) await loadModelCfg()
}

window.mdlHide = (id, hide) => mdlWrite({ modelId: id, hidden: Boolean(hide) }, true)
/*
 * 默认这三颗是**单选，不是开关**：一个槽永远有默认（配没配都有，配了走库、没配走常量），
 * 所以「取消默认」这个动作不存在 —— 点亮着的那颗只会打出一发什么都不改的请求，
 * 那就是上一版刚修掉的「点了什么都不发生」。亮着的直接不受理，样式上也不给手型。
 */
window.mdlSlot = (id, slot, on) => { if (!on) mdlWrite({ modelId: id, defaultSlot: slot }, true) }
/* 「AI」那颗是开关（可以不配），清晰度改了也重拉 —— 服务端会顺手摘掉同一页别的那条 */
window.mdlAi = (id, on) => mdlWrite({ modelId: id, aiDefault: Boolean(on) }, true)
window.mdlAiRes = (id, v) => mdlWrite({ modelId: id, aiResolution: v }, true)

/**
 * 抓住一张卡上下拖。
 *
 * 上一版是左边一对 ⌃⌄ 小箭头，用户当场否掉：「模型应该是卡片式可以上下抓住移动，
 * 就像是下拉列表那样的动画」。箭头的毛病不只是丑 —— 从第 23 位挪到第 2 位要点二十一下，
 * 每下都重画一次整个面板，中间那二十趟还各发一次 POST。
 *
 * 动画分三件，各自的活儿不一样：
 *   **抓起来的那张** transform 由这儿每帧写，CSS 里 .mdl-drag 把 transform 的补间关掉 ——
 *     留着的话手指到哪儿它慢半拍才到，那正是「不跟手」。抬升（放大 + 投影）走 .15s。
 *   **让路的那些** 只写一次 translateY(±一格)，补间交给 .mdl-r 上那条 .2s ——
 *     这是「下拉列表那样的动画」的来源：它们是滑开的，不是跳开的。
 *   **松手** 一步到位：transform 连同过渡一起摘掉，同一帧按新次序重画，画面不动 ——
 *     因为让路的那几张早就滑到位了，被拖的这张也正压在它该在的格子上。
 *     这儿原来还有一段「滑进整数格」的落位动画（2026-09-16 撤掉）：它和紧接着那次重画
 *     对不上拍 —— 重画是瞬间换内容、transform 却带着 .2s 归零，卡片先闪到上一格再滑回来。
 *
 * 一格多高不写死：读头两张卡的 offsetTop 差 —— 描述有没有写不影响卡高，但内边距改了会。
 */
function dragRows(e, el, commit) {
  if (e.button !== 0 || dragBusy) return
  /* 名字、描述、胶囊、开关、取色器上按下的是「点」，不是「抓」。这几处放行，别的地方都能抓。
     取色器（label 包着 input type=color）没放行时，这里的 preventDefault + setPointerCapture 把点击吞了，
     后台那颗色点怎么点都不开（用户 2026-09-23） */
  if (e.target.closest && e.target.closest('[contenteditable],button,input,select,label')) return
  const rows = [...el.parentNode.children]
  const from = rows.indexOf(el)
  if (from < 0) return
  const step = rows.length > 1 ? rows[1].offsetTop - rows[0].offsetTop : el.offsetHeight
  const y0 = e.clientY
  let to = from, moved = false
  e.preventDefault()
  el.setPointerCapture(e.pointerId)

  const move = (ev) => {
    const dy = ev.clientY - y0
    /* 4px 的死区：手一抖就当拖，contenteditable 的光标定位会被抢走 */
    if (!moved) {
      if (Math.abs(dy) < 4) return
      moved = true
      dragBusy = true                       // 拖动全程挡住重画，见 renderMembers 开头
      el.classList.add('mdl-drag')
    }
    el.style.transform = 'translateY(' + dy + 'px) scale(1.015)'
    const k = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / step)))
    if (k === to) return
    to = k
    rows.forEach((r, i) => {
      if (r === el) return
      const shift = (from < to && i > from && i <= to) ? -step
        : (from > to && i >= to && i < from) ? step : 0
      r.style.transform = shift ? 'translateY(' + shift + 'px)' : ''
    })
  }

  const up = () => {
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', up)
    el.removeEventListener('pointercancel', up)
    el.classList.remove('mdl-drag')
    /*
     * **松手就落在新位置，不留那段落位动画。**
     *
     * 原来是：松手先把它滑进整数格（.2s），210ms 之后再重画一次。可重画走的是
     * adminPatch 的 sync() —— 行上没有 id，它按**索引**就地改内容、顺手把 style 删掉。
     * 于是内容是瞬间换的、transform 却带着 .2s 过渡归零，两件事错开一整段：
     * 那张卡先闪到上一格，再滑回它该在的格子 —— 看着就是
     * 「落到原来的位置，再到新的位置」。
     *
     * 所以这儿把让路的那几行连同被拖的这张，transform 和过渡一起摘掉，
     * 再同一帧按新次序重画。松手那一下画面不动，因为该在哪儿它已经在哪儿了。
     */
    rows.forEach((r) => { r.style.transition = 'none'; r.style.transform = '' })
    void el.offsetWidth                     // 强制回流：让「不带过渡地归零」真的落地，别跟下一行合并成一帧
    rows.forEach((r) => { r.style.transition = '' })
    /* 拖动期间挡下的重画到此为止 —— commit 里那一次正是要落位的那次，必须放行 */
    dragBusy = false
    if (moved && to !== from) commit(from, to)
  }

  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', up)
  el.addEventListener('pointercancel', up)
}

/*
 * 模型那一屏的落点：把这一行挪到新位置，再把整份顺序发上去。
 * **动画和「挪的是什么」分开** —— 上面那套手感（死区、抬升、让路、落位那 .2s）
 * 是量出来的，画布工具那一屏原样用同一份，不再抄一遍。
 */
window.mdlGrab = (e, el) => dragRows(e, el, (from, to) => {
  const list = modelData[modelScene] || []
  list.splice(to, 0, list.splice(from, 1)[0])
  renderMembers()              // 先按新次序画出来 —— 松手那一下就得是最终样子
  mdlOrder(list)
})

/* 顺序整份发。服务端要的就是全量 order，一次拖只有一发请求 */
async function mdlOrder(list) {
  try {
    await api('/admin/models', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scene: modelScene, order: list.map((m) => m.id) }),
    })
  } catch (err) { toast(((window.popH?window.popH("admin:innerReorderError"):"没排上：")) + err.message, 'bad'); await loadModelCfg() }
}

window.mdlDrop = async (id) => {
  try {
    await api('/admin/models', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scene: modelScene, modelId: id }),
    })
  } catch (err) { toast(((window.popH?window.popH("admin:innerRemoveError"):"没清掉：")) + err.message, 'bad') }
  await loadModelCfg()
}

/* ---------------------------------------------------------- 画布工具配置（管理台第四格）
 *
 * 画布上选中一张卡，头顶浮出来的那条动词条 —— **条上有哪几颗、排第几、叫什么、
 * 带不带角标、前面有没有竖线，从这一屏改，改完不用重启。**
 *
 * 在这之前这些全写死在 canvas.ts 的 nbarHTML 里：要给「打光」挂个「限免」、
 * 要把「深度图」挪到「九宫格」后面，都得改前端代码再重启 —— 而重启是对所有人发布，
 * 为了挪一颗按钮把所有人的画布断三十秒。名册还在代码里（src/domain/canvas-tools.ts），
 * 这一屏只写覆盖值，两份在服务端合起来随 /api/node-specs 下发。
 *
 * **两样刻意没做，各有各的理由，别当成漏了：**
 *
 *   · **没有「仅认证用户」那颗宝石。** 模型那颗是真闸（下单时 assertUsable 拦一道），
 *     工具没有一个下单口能拦 —— 挂上去只会把按钮画灰，请求照旧发得出去。
 *     **一个拦不住的闸比没有闸更坏**：它让人以为已经拦住了。
 *   · **没有资质胶囊。** 一颗 32 高的按钮上没地方画第二枚胶囊，
 *     画了也不会出现在条上。配得出来、哪儿都不显形的格子就是在说谎。
 *
 * **耗点那一栏 2026-09-16 补上了**（原来这儿写着「刻意没做」，那两个问号现在有答案了）：
 *
 *   · 自定义倍率**不盖过任何东西**，它是第二本账 —— 上游收的记进
 *     artifacts.upstreamPoints，向用户收的记进 artifacts.points，
 *     形状照 Agent 那两本（domain/agent-billing.ts:76-85）；
 *   · 账单那一行**照旧**，因为账单读的一直是 points，而 points 的语义
 *     本来就是「用户被扣了多少」—— 改的是谁往里写，不是谁往外读；
 *   · 「实扣以 chargedPoints 为准」也照旧：那是上游那一侧的实收，
 *     它照样进 upstreamPoints，倍率在它之后乘。算术全站只有
 *     domain/tool-pricing.ts 一处。
 *
 * **本机干活那几颗不给这一格**（下载 / 预览 / 标注 / 旋转 / 宫格切分 / 音视频分离 /
 * 导出 CSV）—— 它们根本不调上游，配出来的价是纯服务费，用户拍板不做。
 * 那一格改印一句「本机干活，上游不收钱」，旁边带一句归类依据。
 */
let toolData = null, toolGroup = 'image'

async function loadToolCfg() {
  try { toolData = await api('/admin/canvas-tools') } catch (err) { toolData = { error: err.message } }
  renderMembers()
}

window.setToolGroup = (g) => { toolGroup = g; renderMembers() }

function toolsPane() {
  if (!toolData) return ("<div class=\"empty\">" + (window.popH?window.popH("workbench:loading"):"载入中…") + "</div>")
  if (toolData.error) return '<div class="hint">' + window.popH('workflow:loadDetailsFailed',{reason:toolData.error}) + '</div>'
  const groups = toolData.groups || []
  if (!groups.some((g) => g.key === toolGroup)) toolGroup = (groups[0] || {}).key
  const seg = groups.map((g) => '<button class="' + (g.key === toolGroup ? 'on' : '') +
    '" title="' + esc(window.popLabel(g.hint || '')) + '" onclick="setToolGroup(\'' + esc(g.key) + '\')">' +
    esc(window.popLabel(g.label)) + '</button>').join('')
  const list = (toolData.tools || {})[toolGroup] || []
  return '<div class="mdl-seg">' + seg + '</div>' +
    '<div class="mdl-ls">' + list.map(cvtRow).join('') + '</div>'
}

/** 一张卡：左抓手 / 中 名字·角标·竖线·id·说明 / 右 标记·开关。栏目比模型那张少两格 */
function cvtRow(t) {
  const id = esc(t.id)
  /* 这两个字符串原样嵌进 onclick 属性里，组名和 id 都是我们自己的名册给的，不是用户输入 */
  const q = '\'' + esc(toolGroup) + '\',\'' + id + '\''
  /*
   * 名字。跟模型那格同一条：**跟名册里那个一字不差 = 等于没改**，存空串 ——
   * 这样哪天名册改了默认名，没改过的那几颗跟着走。
   * 只有图标的那几颗不给编：条上根本不印这个名字，编了哪儿都看不出来。
   */
  const name = t.icon
    ? ("<div class=\"mdl-n cvt-ro\" title=\"" + window.popT("admin:innerToolIconHint") + "\">") +
      esc(t.labelSet ? t.label : window.popLabel(t.label)) + '</div>'
    : '<div class="mdl-n" contenteditable="plaintext-only" spellcheck="false"' +
      ' data-base="' + esc(t.labelAuto) + '"' +
      (" title=\"" + window.popT("admin:innerToolLabelHint") + "\"") +
      ' onfocus="mdlFocus(this)" onblur="cvtSave(this,' + q + ',\'label\')"' +
      ' onkeydown="mdlKey(event,this)">' + esc(t.labelSet ? t.label : window.popLabel(t.label)) + '</div>'
  /*
   * 角标 —— 用户指着模型页那一排要的就是这颗（青色那枚 NEW，三处共一份数）。
   * **名册里一颗默认角标都没有**：条上挂不挂「新」，说的是所有者自己的发布节奏，
   * 不是写死的默认值（canvas-tools.ts 头上记了这件事）。
   * 所以这格空着就是不挂，也就不需要「明确不挂」那个减号哨兵。
   * 图标钮不给挂：一颗方框按钮里塞不下一枚胶囊，挂了会把整条挤变形。
   */
  const tag = t.icon ? ''
    : '<div class="mdl-tg mdl-ed mdl-au" contenteditable="plaintext-only" spellcheck="false"' +
      (" data-ph=\"" + window.popT("admin:innerTag") + "\"") +
      (" title=\"" + window.popT("admin:innerToolTagHint")) +
      (window.popT("admin:innerToolTagDefault") + "\"") +
      ' onfocus="mdlFocus(this)" onblur="cvtSave(this,' + q + ',\'tag\')"' +
      ' onkeydown="mdlKey(event,this)">' + esc(t.tag) + '</div>'
  /* 竖线三态。下一步按的是「跟名册 → 明确画 → 明确不画 → 跟名册」 */
  const next = !t.sepSet ? 'true' : (t.sep ? 'false' : 'null')
  const sepTip = !t.sepSet
    ? (window.popT("admin:innerSeparatorDefault")) + (t.sep ? (window.popT("admin:innerSeparatorShown")) : (window.popT("admin:innerSeparatorHidden"))) + (window.popT("admin:innerSeparatorEnable"))
    : t.sep ? (window.popT("admin:innerSeparatorHide"))
      : (window.popT("admin:innerSeparatorReset"))
  const sep = '<button class="cvt-sp' + (t.sepSet ? (t.sep ? ' on' : ' no') : '') +
    '" title="' + esc(sepTip) + '" onclick="cvtSep(' + q + ',' + next + ')">│</button>'
  /* 右边那行：这颗在条上是什么样子。两件可以同时成立（分镜那颗导出就是又灰又只有图标） */
  const marks = []
  if (t.icon) marks.push((window.popT("admin:innerIcon")))
  if (t.soon) marks.push((window.popT("admin:innerPlanned")))
  /*
   * 开关。**待开发那几颗也能停用** —— 停用不是把它变灰（它本来就是灰的），
   * 是把它整颗从条上撤掉，而「一颗按不动的灰按钮，我不想让用户看见」是个正当诉求。
   */
  const sw = '<button class="mdl-sw' + (t.hidden ? '' : ' on') +
    '" title="' + (t.hidden ? (window.popT("admin:innerToolDisabled")) : (t.soon ? (window.popT("admin:innerToolPlanned")) : (window.popT("admin:innerToolShown")))) + '"' +
    ' onclick="cvtHide(' + q + ',' + (t.hidden ? 0 : 1) + ')"></button>'
  return '<div class="mdl-r cvt-r' + (t.hidden ? ' off' : '') + '" data-t="' + id + '"' +
      ' onpointerdown="cvtGrab(event,this)">' +
    ("<div class=\"mdl-gr\" title=\"" + window.popT("admin:innerToolOrder") + "\"></div>") +
    '<div class="mdl-b">' +
      '<div class="mdl-hd">' + name + tag + sep +
        '<span class="mdl-i">' + id + '</span>' +
      '</div>' +
      /* 说明那格的占位符**发的是条上那句 title 的现值**（没写过就是名册里的默认），
         不是一句通用提示 —— 模型页那格 2026-09-02 改过同一件事，理由在 mdl-d 上 */
      /* **别给它挂 mdl-ed** —— 那个类是给两颗胶囊用的「空了就隐形」，
         挂在说明这一行上，整句默认状态的灰字会连带 opacity:0，一屏全是空卡 */
      '<div class="mdl-d" contenteditable="plaintext-only" spellcheck="false"' +
        ' data-ph="' + esc(window.popLabel(t.tipAuto)) + '"' +
        (" title=\"" + window.popT("admin:innerToolTip") + "\"") +
        ' onfocus="mdlFocus(this)" onblur="cvtSave(this,' + q + ',\'tip\')"' +
        ' onkeydown="mdlKey(event,this)">' + esc(t.tipSet ? t.tip : '') + '</div>' +
    '</div>' +
    cvtPrice(t, q) +
    '<div class="cvt-m">' + marks.join(' · ') + '</div>' + sw +
  '</div>'
}

/**
 * 耗点那一格。**三档：按上游（默认）/ 上游×倍率 / 一口价。**
 *
 * 默认档不是「没配」的托词 —— 它就是今天的行为，一分不差。所以那颗钮是选中态，
 * 数字框收掉（没数可填），旁边那句证据照印。所有者什么都不点，账单不动。
 *
 * 本机干活那几颗（bill === 'local'）没有控件，只印一句话 + 依据。
 * 依据那句是要紧的：归类是从代码里数出来的（谁打了上游、钱落哪张表），
 * 不是照着一句「不花点数」的文案定的。
 * 把依据摆出来，所有者才有办法反驳「这颗你归错了」。
 */
function cvtPrice(t, q) {
  if (t.bill === 'local') return ("<div class=\"cvt-p\"><span class=\"cvt-pl\">" + (window.popH?window.popH("workflow:localProcessing"):"本机处理，不调用模型渠道") + "</span></div>")
  const hint = typeof t.upstreamHint === 'number' && t.bill !== 'llm' ? t.upstreamHint : null
  const label = hint === null ? (window.popT("admin:innerChannelSettlement")) : (window.popT("admin:innerChannelEstimate")) + String(Math.round(hint * 1000) / 1000) + ' 点'
  return ("<div class=\"cvt-p\"><span class=\"cvt-pl\" title=\"" + window.popT("admin:innerQuoteHint") + "\">") + label + '</span></div>'
}

/* 抓住一张卡上下拖。手感那一整套在 dragRows 里，跟模型页共一份 */
window.cvtGrab = (e, el) => dragRows(e, el, (from, to) => {
  const list = (toolData.tools || {})[toolGroup] || []
  list.splice(to, 0, list.splice(from, 1)[0])
  renderMembers()              // 先按新次序画出来 —— 松手那一下就得是最终样子
  cvtOrder(toolGroup, list)
})

/* 顺序整份发。停用的那几颗也在里面 —— 它们只是条上不摆，位置还占着，
   不发的话所有者把它开回来就会掉到队尾 */
async function cvtOrder(grp, list) {
  try {
    await api('/admin/canvas-tools', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ group: grp, order: list.map((t) => t.id) }),
    })
  } catch (err) { toast('没排上：' + err.message, 'bad') }
  await loadToolCfg()
}

window.cvtSave = (el, grp, id, field) => {
  const v = el.textContent.trim()
  if (v === (el.dataset.was == null ? '' : el.dataset.was)) return
  el.dataset.was = v
  /* 名字跟名册那个一字不差 = 等于没起名，存空串（同 mdlSave 的 nickname） */
  cvtWrite(grp, id, { [field]: field === 'label' && v === el.dataset.base ? '' : v })
}

window.cvtHide = (grp, id, hide) => cvtWrite(grp, id, { hidden: Boolean(hide) })
window.cvtSep = (grp, id, next) => cvtWrite(grp, id, { sep: next })

/**
 * 写一条，**然后重拉**。
 *
 * 模型那边改名改描述是不重拉的（只动这一行的长相）。这儿不一样：上面那条预览
 * 画的就是这几个字段合起来的样子 —— 改完不重拉，预览和卡片当场就对不上，
 * 而这一屏的正题恰恰是「条上排出来什么样」。一次 GET 是本机查库，不走网关。
 */
async function cvtWrite(grp, id, patch) {
  const body = { group: grp, toolId: id }
  Object.keys(patch).forEach((k) => { body[k] = patch[k] })
  try {
    await api('/admin/canvas-tools', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (err) { toast('没存上：' + err.message, 'bad') }
  await loadToolCfg()
}

/* ---------------------------------------------------------- 官方风格库（仅超管）
 *
 * 每条预设有两份缺一不可的内容：封面图给视觉参考，prompt 给模型稳定复现语义。
 * 用户引用时服务端/画布会把两份都做快照，所以后台后续改名、换图或下架不会静默改变
 * 已经在制作的项目。这里管理的是全站内容，不混进任何一个项目的 assets。
 */
let officialStyleData = null, officialStylePick = '', officialStyleDraft = null
let officialStyleDirty = false, officialStyleBusy = false

const officialStyleEdit = (s) => s ? {
  id: s.id || '', name: s.name || '', category: s.category || '',
  description: s.description || '', prompt: s.prompt || '', coverPath: s.coverPath || '',
  tags: (s.tags || []).join('，'), enabled: s.enabled !== false,
  content: JSON.parse(JSON.stringify(s.content || {images: s.coverPath ? [{id:'cover',path:s.coverPath,prompt:'',promptKind:'none'}] : [],model:'',originalText:'',promptKind:'none',source:{url:'',author:'',platform:'',likes:null,collectedAt:null}})),
} : { id: '', name: '', category: '人物', description: '', prompt: '', coverPath: '', tags: '', enabled: false, content: {images:[],model:'',originalText:'',promptKind:'none',source:{url:'',author:'',platform:'',likes:null,collectedAt:null}} }

/* ---------------------------------------------------------------- AI 渠道（只给超管）
 * 大模型和图片 / 视频 / 音频各选一个渠道：PopxTV（官方源站，地址预填，只粘 skey）或自定义（各自的 Key + 地址）。
 * 两个渠道互不回退。服务端只回打码值，完整 key / skey 进来就不再出去；环境变量管着的那一项只读。 */
let keyAdmin = null
let keyDraft = { llm: { key: '', baseUrl: '' }, generation: { key: '', baseUrl: '' } }
let srcDraft = { baseUrl: '', skey: '' }
let keyBusy = ''
let keyFeedback = null
let srcCatalog = null
let srcCatalogError = ''
let srcCatalogTimer = null

async function loadKeyAdmin() {
  try { keyAdmin = await api('/admin/credentials') } catch (err) { keyAdmin = { error: err.message, items: [] } }
  renderMembers()
  srcCatalog = null; srcCatalogError = ''
  if (keyAdmin.source && keyAdmin.source.configured) {
    try { srcCatalog = await api('/source/catalog') } catch (err) { srcCatalogError = err.message }
    renderMembers(); srcCatalogCountdown()
  }
}

function srcCatalogCountdown() {
  clearTimeout(srcCatalogTimer)
  if (srcCatalog && srcCatalog.retryAt > Date.now()) srcCatalogTimer = setTimeout(() => {
    if (memberTab === 'keys') renderMembers()
    srcCatalogCountdown()
  }, 1000)
}
function srcCatalogPane() {
  const c = srcCatalog
  const wait = c && c.retryAt > Date.now() ? Math.ceil((c.retryAt - Date.now()) / 1000) : 0
  const disabled = keyBusy || !c || !c.supported || c.running || wait
  const refresh = c && c.refresh
  const stale = c ? Object.keys(c.sections || {}).filter(k => c.sections[k].stale) : []
  const result = refresh ? (refresh.status === 'partial' ? ((window.popT?window.popT("admin:syncPartial"):"部分同步完成")) : ((window.popT?window.popT("admin:syncComplete"):"目录同步完成"))) + ' · ' + keyWhen(refresh.syncedAt) + ' · revision ' + esc(refresh.revision) : ((window.popT?window.popT("admin:syncNever"):"尚未手动同步"))
  return ("<div class=\"key-catalog\"><div class=\"key-tool-head\"><strong>" + (window.popH?window.popH("admin:catalog"):"模型目录") + "</strong><button class=\"osc-save key-secondary\" onclick=\"srcSyncCatalog()\"") + (disabled ? ' disabled' : '') + '>' + (keyBusy === 'catalog' ? ((window.popT?window.popT("admin:syncBusy"):"同步中…")) : wait ? window.popT('admin:waitSeconds', {seconds:wait}) : ((window.popT?window.popT("admin:syncCatalog"):"同步源站模型"))) + '</button><span>' + (refresh ? result : c && !c.supported ? ((window.popT?window.popT("admin:syncUnavailable"):"暂未开放同步")) : ((window.popT?window.popT("admin:syncHint"):"按需同步模型与价格"))) + '</span></div>' +
    (srcCatalogError ? '<p class="key-warning">' + esc(srcCatalogError) + '</p>' : '') +
    (stale.length ? '<p class="key-warning">' + window.popH('admin:staleCatalog', {sections:stale.join(', ')}) + '</p>' : '') +
    ((refresh && refresh.errors) || []).map(e => '<p class="key-warning">' + esc(e.section + ' · ' + e.code + (e.requestId ? ' · requestId ' + e.requestId : '') + ' · ' + e.message) + '</p>').join('') +
    ("<details id=\"keySourceCatalogHelp\" class=\"key-details\" data-admin-disclosure><summary>" + (window.popH?window.popH("admin:syncHelp"):"同步说明") + "</summary><p>") + (c ? esc(c.reason || '') : ((window.popT?window.popT("admin:syncCheck"):"配置连接后检查源站协议"))) + '<br>' + result + '<br>' + window.popH('admin:syncDisclaimer') + '</p></details></div>'
}
window.srcSyncCatalog = async () => {
  if (keyBusy || !srcCatalog || !srcCatalog.supported || srcCatalog.retryAt > Date.now()) return
  keyBusy = 'catalog'; srcCatalogError = ''; renderMembers()
  try {
    srcCatalog = await api('/source/catalog', keyJson('POST', {}))
    toast(srcCatalog.refresh.status === 'partial' ? ((window.popT?window.popT("admin:syncPartialFailed"):"部分目录同步失败，旧快照已标记过期")) : ((window.popT?window.popT("admin:syncDoneNotice"):"源站目录已同步；未验证真实生成")))
  } catch (err) {
    srcCatalogError = err.message
    if (err.retryAt) srcCatalog.retryAt = err.retryAt
  } finally {
    // 同步失败也清除旧选择许可，避免当前页和其它标签页继续使用旧清单。
    if (typeof invalidateSourceCatalogUi === 'function') await invalidateSourceCatalogUi().catch(() => {})
    try { localStorage.setItem('popxtv-source-catalog', String(Date.now())) } catch {}
    keyBusy = ''; renderMembers(); srcCatalogCountdown()
  }
}

const KEY_SRC = { env: ((window.popT?window.popT("admin:environment"):"环境变量")), file: ((window.popT?window.popT("admin:adminInput"):"后台填写")), none: ((window.popT?window.popT("workbench:notConfigured"):"未配置")), default: ((window.popT?window.popT("workbench:default"):"默认")) }
const SRC_STATE = { connected: ((window.popT?window.popT("sourceAdmin:connected"):"已连接")), invalid_skey: ((window.popT?window.popT("admin:invalidKey"):"凭据无效")), revoked_skey: ((window.popT?window.popT("external:revoked"):"已撤销")), expired_skey: ((window.popT?window.popT("admin:expiredKey"):"已过期")), platform_disabled: ((window.popT?window.popT("admin:sourceDisabled"):"源站入口未开放")), unavailable: ((window.popT?window.popT("admin:sourceUnavailable"):"源站不可用")) }
const SRC_SCOPE_LABEL = {
  'catalog:read': ((window.popT?window.popT("admin:scopeCatalog"):"模型清单、客户价、能力")),
  'agent:use': ((window.popT?window.popT("admin:scopeAgent"):"对话（chat / responses）与 Agent 会话")),
  'media:submit': ((window.popT?window.popT("admin:scopeSubmit"):"提交图片 / 视频 / 音频任务")),
  'media:read': ((window.popT?window.popT("admin:scopeMediaRead"):"查任务、下载产物")),
  'storage:write': ((window.popT?window.popT("admin:scopeStorageWrite"):"上传素材、分片、完成与取消上传")),
  'storage:read': ((window.popT?window.popT("admin:scopeStorageRead"):"读本空间素材及内容")),
  'project:read': ((window.popT?window.popT("admin:scopeProjectRead"):"读项目")),
  'project:write': ((window.popT?window.popT("admin:scopeProjectWrite"):"建项目")),
}
const keyDis = (k) => (keyBusy ? ' disabled' : '')
const keyRow = (label, input) => '<div class="osc-f wide"><label>' + label + '</label>' + input + '</div>'
const keyWhen = (t) => esc(new Date(t).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN'))

/** PopxTV 渠道：一份源站连接，大模型和图视频共用 */
function keySourcePane() {
  const s = keyAdmin.source || {}
  const env = s.managedBy === 'env'
  const ok = s.configured && s.state === 'connected'
  const badge = '<span class="badge ' + (ok ? 'b-ok' : 'b-bad') + '">' + (s.configured ? (SRC_STATE[s.state] || ((window.popT?window.popT("admin:unverified"):"未校验"))) : ((window.popT?window.popT("workbench:notConfigured"):"未配置"))) + '</span>'
  const info = [
    s.keyId ? 'keyId ' + esc(s.keyId) : '',
    s.instanceId ? window.popH('admin:instance', {id:s.instanceId}) : '',
    s.workspaceLabel ? window.popH('admin:workspace', {name:s.workspaceLabel}) : '',
    s.scopes && s.scopes.length ? window.popH('admin:authorized') + s.scopes.map(v => '<span title="' + esc(v) + '">' + esc(SRC_SCOPE_LABEL[v] || v) + '</span>').join('；') : '',
    s.expiresAt ? window.popH('admin:expires', {time:new Date(s.expiresAt).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN')}) : '',
    s.checkedAt ? window.popH('admin:lastChecked', {time:new Date(s.checkedAt).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN')}) : '',
  ].filter(Boolean).join(' · ')
  const warn = [
    s.error ? esc(s.error) : '',
    s.unreadable ? ((window.popT?window.popT("admin:sourceUndecryptable"):"已存 skey 无法解密：请恢复原 RSA 私钥或原 POPX_SOURCE_CONFIG_KEY，不要生成新私钥替代。")) : '',
    s.managedBy === 'file' && s.encrypted === false ? ((window.popT?window.popT("admin:sourcePlaintext"):"检测到旧版明文 skey，下次保存时自动加密；如需统一迁移，请联系运维。")) : '',
  ].filter(Boolean)
  const base = srcDraft.baseUrl || s.baseUrl || keyAdmin.defaultSourceBaseUrl || ''
  let accountHref = keyAdmin.defaultSourceBaseUrl + '/account'
  try { const u = new URL(base); if (/^https?:$/.test(u.protocol) && !u.username && !u.password) accountHref = u.origin + '/account' } catch {}
  return ("<section id=\"keySourceConnection\" class=\"key-card key-source\"><div class=\"key-card-head\"><h3>" + (window.popH?window.popH("admin:sourceConnection"):"PopxTV 源站连接") + " ") + badge + '</h3>' +
    (s.balancePoints != null ? '<span class="key-source-balance">' + window.popH('admin:sourceBalance', {points:s.balancePoints}) + '</span>' : '') + '</div>' +
    '<p class="key-copy" id="obSourceHint">' + window.popH('admin:issuePrefix') + '<a class="key-inline" href="' + esc(accountHref) + '" target="_blank" rel="noopener noreferrer">' + window.popH('admin:issueLink') + '</a>' + window.popH('admin:issueSuffix') + '</p>' +
    warn.map(w => '<p class="key-warning">' + w + '</p>').join('') +
    (env
      ? '<p class="key-copy">' + window.popH('admin:sourceEnv', {url:s.baseUrl || ''}) + '</p>' +
        '<div class="osc-acts key-source-actions"><button class="osc-save key-secondary" onclick="srcTest()"' + keyDis('source') + '>' + (keyBusy === 'source' ? ((window.popT?window.popT("admin:verifyBusy"):"校验中…")) : ((window.popT?window.popT("sourceAdmin:verify"):"测试连接"))) + '</button></div>'
      : ("<div class=\"osc-fields key-source-fields\"><div class=\"osc-f\"><label for=\"keySourceBase\">" + (window.popH?window.popH("admin:sourceUrlHint"):"源站地址（无需加 /v1）") + "</label><input id=\"keySourceBase\" aria-label=\"" + (window.popH?window.popH("admin:sourceUrl"):"源站地址") + "\" autocomplete=\"off\" spellcheck=\"false\" value=\"") + esc(base) + '" oninput="srcField(\'baseUrl\',this.value)"></div>' +
        '<div class="osc-f"><label for="keySourceSkey">' + (s.configured ? ((window.popT?window.popT("admin:replaceSourceKey"):"更换 skey（留空可测试已存连接）")) : ((window.popT?window.popT("admin:sourceKey"):"源站 skey"))) + '</label>' +
          ("<input id=\"keySourceSkey\" type=\"password\" aria-label=\"" + (window.popH?window.popH("admin:sourceKey"):"源站 skey") + "\" aria-describedby=\"obSourceHint\" autocomplete=\"off\" spellcheck=\"false\" placeholder=\"" + (window.popH?window.popH("admin:pasteSourceKey"):"粘贴源站签发的 skey") + "\" value=\"") + esc(srcDraft.skey) + '" oninput="srcField(\'skey\',this.value)"></div></div>' +
        '<div class="osc-acts key-source-actions"><button class="osc-save key-secondary" onclick="srcTest()"' + keyDis('source') + '>' + (keyBusy === 'source' ? ((window.popT?window.popT("admin:verifyBusy"):"校验中…")) : ((window.popT?window.popT("sourceAdmin:verify"):"测试连接"))) + '</button>' +
        '<button class="osc-save" onclick="srcSave()"' + keyDis('source') + (">" + (window.popH?window.popH("admin:verifyAndSave"):"校验并保存") + "</button>") +
        (s.configured ? '<button class="osc-del" onclick="srcClear()"' + keyDis('source') + (">" + (window.popH?window.popH("admin:clearConnection"):"清除连接") + "</button>") : '') + '</div>') +
    (info ? ("<details id=\"keySourceConnectionDetails\" class=\"key-details key-connection-details\" data-admin-disclosure><summary>" + (window.popH?window.popH("admin:connectionDetails"):"连接详情") + "</summary><p>") + info + '</p></details>' : '') +
    '<div class="key-source-tools">' + srcCatalogPane() + ("<button class=\"key-storage-link\" onclick=\"setMemberTab('storage')\">" + (window.popH?window.popH("admin:cloudStorageLink"):"管理云存储 ↗") + "</button></div></section>")
}

/** 一类（大模型 / 图视频）的渠道选择和自定义渠道的 Key + 地址 */
function keyChannelPane(k) {
  const c = k.custom
  const locked = k.channelSource === 'env'
  const pick = (ch, label) => '<button class="key-choice" aria-pressed="' + (k.channel === ch) + '"' +
    ' onclick="keyChannel(\'' + k.kind + '\',\'' + ch + '\')"' + (locked || keyBusy ? ' disabled' : '') + '>' + label + '</button>'
  const d = keyDraft[k.kind]
  const body = k.channel === 'popxtv'
    ? ("<p class=\"key-copy\">" + (window.popH?window.popH("admin:reuseConnection"):"使用上方保存的源站连接，无需重复填写凭据。") + "</p><p class=\"key-copy\">") + (k.kind === 'llm' ? ((window.popT?window.popT("admin:sourceModelHint"):"用于画布助手、剧本与 AI 分析；模型和能力以源站目录为准。")) : ((window.popT?window.popT("admin:sourceMediaHint"):"用于图片、视频与音频生成；模型和参考素材能力以源站目录为准。"))) + '</p>'
    : keyRow(k.kind === 'llm' ? ((window.popT?window.popT("admin:customModelHint"):"填写 OpenAI 兼容接口的 Key 与 API 根地址（通常以 /v1 结尾）。保存时只读取 /models 校验，不发送对话。")) : ((window.popT?window.popT("admin:customMediaHint"):"填写 PopX 生成网关的 Key 与根地址，不要加 /v1。普通 OpenAI 接口或供应商 Key 不能直接替代此协议。保存时只读取图片模型目录，不创建任务。")), '') +
      keyRow(((window.popH?window.popH("admin:currentKey"):"当前 key") + " <span class=\"badge ") + (c.unreadable || c.keySource === 'none' ? 'b-bad' : 'b-ok') + '">' + (c.unreadable ? ((window.popT?window.popT("admin:keyUnencrypted"):"无法解密，请恢复原配置私钥")) : KEY_SRC[c.keySource]) + '</span>', '<input readonly value="' + esc(c.masked || ((window.popT?window.popT("admin:keyMissing"):"（还没有）"))) + '">') +
      (c.keySource === 'env'
        ? keyRow(window.popH('admin:keyEnv', {names:c.keyEnvs.join(' / ')}), '')
        : keyRow(c.keySource === 'none' ? ((window.popT?window.popT("admin:newKey"):"填写 key")) : ((window.popT?window.popT("admin:replaceKey"):"换一把新 key")), ("<input type=\"password\" autocomplete=\"off\" spellcheck=\"false\" placeholder=\"" + (window.popH?window.popH("admin:pasteKey"):"粘贴 key") + "\" value=\"") + esc(d.key) + '" oninput="keyField(\'' + k.kind + '\',\'key\',this.value)">')) +
      (c.baseUrlSource === 'env'
        ? keyRow(window.popH('admin:urlEnv', {name:c.baseUrlEnv,url:c.baseUrl}), '')
        : keyRow(window.popH('admin:protocolUrl', {protocol:k.kind === 'llm' ? 'OpenAI' : 'PopX'}), '<input aria-label="' + window.popH('admin:customApiUrl', {kind:window.popT(k.kind === 'llm' ? 'admin:llm' : 'admin:media')}) + '" autocomplete="off" spellcheck="false" placeholder="' + esc(c.defaultBaseUrl) + '" value="' + esc(d.baseUrl || c.baseUrl) + '" oninput="keyField(\'' + k.kind + '\',\'baseUrl\',this.value)">')) +
      '<div class="osc-acts"><button class="osc-save" onclick="keySave(\'' + k.kind + '\')"' + keyDis(k.kind) + '>' + (keyBusy === k.kind ? ((window.popT?window.popT("admin:verifyBusy"):"校验中…")) : ((window.popT?window.popT("admin:verifyAndSave"):"校验并保存"))) + '</button>' +
      (c.keySource === 'file' ? '<button class="osc-del" onclick="keyClear(\'' + k.kind + '\')"' + keyDis(k.kind) + (">" + (window.popH?window.popH("billing:clear"):"清除") + "</button>") : '') + '</div>'
  return '<section class="key-card" data-key-kind="' + esc(k.kind) + '"><div class="key-card-head"><h3>' + (k.kind === 'llm' ? ((window.popT?window.popT("onboarding:llm"):"大模型")) : ((window.popT?window.popT("onboarding:media"):"图片 / 视频 / 音频"))) + '</h3></div>' +
    '<div class="key-choices" role="group" aria-label="' + (k.kind === 'llm' ? ((window.popT?window.popT("onboarding:llm"):"大模型")) : ((window.popT?window.popT("admin:media"):"媒体"))) + '渠道">' + pick('popxtv', ((window.popT?window.popT("admin:sourceChannel"):"PopxTV 渠道"))) + pick('custom', ((window.popT?window.popT("admin:customChannel"):"自定义渠道"))) + '</div><div class="key-channel-body">' +
    (locked ? '<p class="key-copy">' + window.popH('admin:channelEnv', {name:k.channelEnv}) + '</p>' : '') + body + '</div></section>'
}

function keyAdminPane() {
  if (!keyAdmin) return ("<div class=\"empty\">" + (window.popH?window.popH("workbench:loading"):"载入中…") + "</div>")
  if (keyAdmin.error) return '<div class="hint">' + window.popH('workflow:loadDetailsFailed',{reason:keyAdmin.error}) + '</div>'
  const state = obState
  const first = state && !state.channels.llm.configured && !state.channels.generation.configured
  const guide = first ? ("<div class=\"key-guide\"><strong>" + (window.popH?window.popH("admin:firstConnect"):"先连接你需要的渠道") + "</strong><span>" + (window.popH?window.popH("admin:firstConnectHint"):"PopxTV 保存一把 skey；自定义分别填写 Key 和地址。") + "</span><a href=\"/\">" + (window.popH?window.popH("admin:browseHome"):"先浏览首页 ↗") + "</a></div>") : ''
  const feedback = keyFeedback ? '<div class="key-feedback' + (keyFeedback.ok ? '' : ' is-error') + '" role="status"><div><strong>' + (keyFeedback.preview ? ((window.popT?window.popT("admin:verifyResult"):"连接校验结果")) : keyFeedback.ok ? ((window.popT?window.popT("admin:configurationUpdated"):"配置已更新")) : ((window.popT?window.popT("admin:configurationIncomplete"):"配置未完成"))) + '</strong><p>' + esc(keyFeedback.message) + '</p></div>' +
    (keyFeedback.ok && !keyFeedback.preview && state && (!obNeeds(state, 'llm') || !obNeeds(state, 'generation')) ? ("<a href=\"/canvas\">" + (window.popH?window.popH("admin:backCanvas"):"返回画布 →") + "</a>") : '') + ("<button class=\"key-feedback-close\" aria-label=\"" + (window.popH?window.popH("admin:dismissFeedback"):"关闭配置反馈") + "\" onclick=\"keyDismissFeedback()\">×</button></div>") : ''
  return ("<div class=\"key-admin\"><header class=\"key-page-head\"><h2>" + (window.popH?window.popH("admin:channelsTitle"):"AI 渠道") + "</h2><p>" + (window.popH?window.popH("admin:channelsIntro"):"大模型与媒体分别选择渠道。两个渠道互不回退；凭据保存后立即生效。") + "</p></header>") + guide + feedback +
    keySourcePane() + '<div class="key-channel-grid">' + (keyAdmin.items || []).map(keyChannelPane).join('') + '</div></div>'
}
window.keyDismissFeedback = () => { keyFeedback = null; renderMembers() }

async function keyRun(busy, task, done, preview) {
  if (keyBusy) return
  keyBusy = busy; renderMembers()
  try {
    const r = await task()
    keyFeedback = {ok:true,message:done ? done(r) : window.popT('admin:configurationUpdated'),preview:!!preview}
    toast(keyFeedback.message)
  } catch (err) { keyFeedback = {ok:false,message:err.message}; toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message) }
  keyBusy = ''
  try { const fresh = await api('/me'); obSetState(fresh.onboarding) } catch {}
  await loadKeyAdmin()
}
const keyJson = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

window.keyChannel = (kind, channel) => keyRun(kind, () => api('/admin/credentials', keyJson('PUT', { kind, channel })), () => window.popT('admin:switched'))
window.keyField = (kind, f, v) => { keyDraft[kind][f] = v }
window.keySave = (kind) => {
  const d = keyDraft[kind]
  const body = { kind }
  if (d.key.trim()) body.key = d.key.trim()
  if (d.baseUrl.trim()) body.baseUrl = d.baseUrl.trim()
  if (!body.key && !body.baseUrl) return toast(((window.popT?window.popT("admin:enterKeyOrUrl"):"先填 key 或地址")))
  return keyRun(kind, async () => { await api('/admin/credentials', keyJson('PUT', body)); keyDraft[kind] = { key: '', baseUrl: '' } }, () => window.popT('admin:saved'))
}
window.keyClear = (kind) => {
  if (keyBusy || !confirm(((window.popT?window.popT("admin:clearCustomConfirm"):"清除自定义渠道的 key 和地址？清除后这一类功能在自定义渠道下会停用，直到重新填写。")))) return
  return keyRun(kind, () => api('/admin/credentials/' + kind, { method: 'DELETE' }), () => window.popT('admin:cleared'))
}
window.srcField = (f, v) => { srcDraft[f] = v }
const srcCandidate = () => {
  const s = (keyAdmin && keyAdmin.source) || {}
  return { baseUrl: (srcDraft.baseUrl || s.baseUrl || keyAdmin.defaultSourceBaseUrl || '').trim(), skey: srcDraft.skey.trim() }
}
window.srcTest = () => {
  const c = srcCandidate()
  // 不填 skey 就是重测已存的那份（两项都不传）
  return keyRun('source', () => api('/source/verify', keyJson('POST', c.skey ? c : {})),
    (r) => window.popT('admin:connectionOk') + (r.self && r.self.balancePoints != null ? window.popT('admin:connectedBalance', {points:r.self.balancePoints}) : '') + (c.skey ? window.popT('admin:notSaved') : ''), true)
}
window.srcSave = () => {
  const c = srcCandidate()
  if (!c.skey) return toast(((window.popT?window.popT("admin:pasteSourceKeyFirst"):"先粘贴源站签发的 skey")))
  return keyRun('source', async () => { await api('/source/save', keyJson('POST', c)); srcDraft = { baseUrl: '', skey: '' } }, () => window.popT('admin:saved'))
}
window.srcClear = () => {
  if (keyBusy || !confirm(((window.popT?window.popT("admin:clearSourceConfirm"):"清除源站连接？清除后选了 PopxTV 渠道的功能立即停用，直到重新配置。")))) return
  return keyRun('source', () => api('/source', { method: 'DELETE' }), () => window.popT('admin:cleared'))
}

/* ---------------------------------------------------------------- 云存储：复用源站连接，仅所有者可见 */
let storageAdmin = null
let storageBusy = ''
let storageError = ''
let storageNotice = ''
let storageObjectsPage = null
let storagePlan = null
const STORAGE_STATE = { pending:((window.popT?window.popT("admin:archiving"):"归档中")), uploading:((window.popT?window.popT("admin:uploading"):"上传中")), ready:((window.popT?window.popT("admin:archived"):"云端完成")), failed:((window.popT?window.popT("admin:archiveFailed"):"归档失败")), deleting:((window.popT?window.popT("admin:deletePending"):"删除待确认")), deleted:((window.popT?window.popT("workbench:removed"):"已删除")) }
function storageBytes(n) {
  if (typeof n !== 'number') return '—'
  if (n < 1024) return n + ' B'
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KiB'
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MiB'
  return (n / 1073741824).toFixed(2) + ' GiB'
}
function storageErrorText(err) {
  return [err.message,err.code,err.requestId ? 'requestId ' + err.requestId : '',err.providerCode,err.retryAction].filter(Boolean).join(' · ')
}
function storageButton(label,call,disabled) {
  return '<button class="osc-save" onclick="' + call + '"' + (disabled || storageBusy ? ' disabled' : '') + '>' + label + '</button>'
}
async function storageLoad(offset) {
  if (storageBusy) return
  storageBusy = 'load'; storageError = ''; renderMembers()
  try {
    const next = await api('/source/storage/overview?offset=' + (offset || 0))
    if (!storageAdmin || next.revision !== storageAdmin.revision) { storageObjectsPage = null; storagePlan = null; storageNotice = '' }
    storageAdmin = next
  } catch (err) { storageError = storageErrorText(err) }
  finally { storageBusy = ''; renderMembers() }
}
window.storageLoad = storageLoad
window.storageList = async (next) => {
  if (storageBusy || !storageAdmin || !storageAdmin.status || !storageAdmin.status.readable) return
  storageBusy = 'objects'; storageError = ''; renderMembers()
  try {
    const marker = next && storageObjectsPage ? storageObjectsPage.nextMarker : ''
    storageObjectsPage = await api('/source/storage/objects?revision=' + encodeURIComponent(storageAdmin.revision) + (marker ? '&marker=' + encodeURIComponent(marker) : ''))
  } catch (err) { storageError = storageErrorText(err) }
  finally { storageBusy = ''; renderMembers() }
}
window.storageAction = async (action,index) => {
  if (storageBusy || !storageAdmin) return
  const row = storageAdmin.local.items[index]
  const status = storageAdmin.status || {}
  if (action !== 'migration-preview' && (!row || row.state !== 'ready' || !row.objectId || (action === 'restore' ? !status.supported : !status.readable || !status.archiveEnabled))) return
  if (action === 'restore' && !confirm(window.popT('admin:coldRestoreConfirm', {key:row.key}))) return
  if (action === 'pull' && !confirm(window.popT('admin:pullConfirm', {key:row.key}))) return
  storageBusy = action; storageError = ''; storageNotice = ''; renderMembers()
  try {
    const body = { revision:storageAdmin.revision }
    if (row) { body.key = row.key; body.objectId = row.objectId }
    const result = await api('/source/storage/' + action,keyJson('POST',body))
    if (action === 'migration-preview') storagePlan = result
    else if (action === 'pull') { row.localAvailable = true; storageNotice = '文件已在本地可用' }
    else storageNotice = window.popT('admin:restoreNotice', {status:result.restoreStatus,id:result.id})
  } catch (err) { storageError = storageErrorText(err) }
  finally { storageBusy = ''; renderMembers() }
}
function storageAdminPane() {
  const d = storageAdmin, s = d && d.status || {}, local = d && d.local
  const section = (title,body) => '<div class="osc-edit" style="position:static;margin-bottom:12px"><h3>' + title + '</h3><div class="osc-fields">' + body + '</div></div>'
  const error = (e) => e ? keyRow('<span style="color:var(--bad)">' + esc(storageErrorText(e)) + '</span>','') : ''
  const table = (head,rows) => '<div style="grid-column:1/-1;overflow:auto"><table style="width:100%;text-align:left"><thead><tr>' + head.map(t=>'<th>' + t + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>'
  const intro = keyRow(((window.popT?window.popT("admin:storageIntro"):"云存储复用 AI 渠道中的源站连接。文件经本站后端鉴权归档和读取。")),storageButton(((window.popT?window.popT("admin:configureSource"):"配置源站连接")),"setMemberTab('keys')",false) + storageButton(storageBusy === 'load' ? ((window.popT?window.popT("admin:refreshBusy"):"刷新中…")) : ((window.popT?window.popT("admin:refreshStatus"):"刷新状态")),'storageLoad()',false))
  if (!d) return section(((window.popT?window.popT("admin:cloudStorage"):"云存储")),intro + error(storageError ? {message:storageError} : null) + keyRow(storageBusy ? ((window.popT?window.popT("admin:queryBusy"):"正在查询…")) : ((window.popT?window.popT("admin:refreshStorageHint"):"点击刷新状态查看存储配置")),''))
  const u = d.usage
  const connection = intro + keyRow(window.popH('admin:storageConnectionDetail',{state:d.connection.configured ? SRC_STATE[d.connection.state] || window.popT('admin:unverified') : window.popT('workbench:notConfigured'),workspace:d.connection.workspaceLabel || '—'}),'') +
    keyRow(window.popH('admin:storageProtocolDetail',{version:s.sourceVersion || window.popT('admin:notConfirmed'),enabled:window.popT(s.archiveEnabled ? 'admin:enabled' : 'admin:notEnabled'),capability:s.supported ? window.popT('admin:archivePermission') : s.reason || window.popT('admin:archiveUnknown')}),'') +
    (s.missingScopes && s.missingScopes.length ? keyRow(window.popH('admin:storageMissingScopes',{scopes:s.missingScopes.join(', ')}),'') : '') +
    keyRow(((window.popT?window.popT("admin:archiveDisclaimer"):"能力声明不代表真实云端读写已通过验证。归档失败保留本地文件。")),'') + error(d.statusError)
  const usagePane = (u ? keyRow(window.popH('admin:storageUsageDetail',{count:u.objectCount,used:storageBytes(u.totalBytes),limit:storageBytes(u.limitBytes),ready:storageBytes(u.readyBytes)}),'') : keyRow(s.readable ? ((window.popT?window.popT("admin:noUsage"):"暂无用量数据")) : ((window.popT?window.popT("admin:usagePermission"):"取得 storage:read 权限并确认协议后可查询用量")),'')) +
    keyRow(((window.popT?window.popT("admin:usageSeparate"):"这是当前工作空间的登记容量；与源站账户点数余额分别统计。")),'') + error(d.usageError)
  const records = keyRow(window.popH('admin:storageMappingDetail',{count:local.total,queue:local.queue}) + local.states.map(r=>' ' + (STORAGE_STATE[r.state] || r.state) + ' ' + r.count).map(esc).join('；'),'') +
    (local.items.length ? table([((window.popT?window.popT("admin:file"):"文件")),((window.popT?window.popT("admin:archiveLocal"):"归档 / 本地")),((window.popT?window.popT("admin:size"):"大小")),((window.popT?window.popT("nodes:action"):"操作"))],local.items.map((r,i)=>{
      const ready = r.state === 'ready' && r.objectId
      return '<tr><td style="overflow-wrap:anywhere">' + esc(r.key) + '<br><small>' + esc(r.objectId || ((window.popT?window.popT("admin:objectNotRegistered"):"尚未登记对象"))) + '</small></td><td>' + esc(STORAGE_STATE[r.state] || r.state) + '<br>' + (r.localAvailable ? ((window.popT?window.popT("admin:localAvailable"):"本地可用")) : ((window.popT?window.popT("admin:localMissing"):"本地无缓存"))) + (r.error ? '<br>' + esc(r.error) : '') + '</td><td>' + storageBytes(r.size) + '</td><td>' +
        storageButton(((window.popT?window.popT("admin:pullLocal"):"恢复到本地")),"storageAction('pull'," + i + ')',!ready || r.localAvailable || !s.readable || !s.archiveEnabled) +
        storageButton(((window.popT?window.popT("admin:restoreDay"):"解冻 1 天")),"storageAction('restore'," + i + ')',!ready || !s.supported) +
        storageButton(((window.popT?window.popT("admin:restoreStatus"):"查询解冻")),"storageAction('restore-status'," + i + ')',!ready || !s.readable || !s.archiveEnabled) + '</td></tr>'
    })) : keyRow(((window.popT?window.popT("admin:noMappings"):"当前连接暂无文件映射。历史连接的记录不会沿用。")),'')) +
    keyRow(((window.popT?window.popT("admin:archiveRestoreHint"):"冷归档先解冻，再查询状态；解冻完成后才可恢复到本地。恢复不重新生成媒体。")),'') +
    '<div class="osc-acts">' + storageButton(((window.popT?window.popT("workflow:previous"):"上一页")),'storageLoad(' + Math.max(0,local.offset-30) + ')',local.offset===0) + storageButton(((window.popT?window.popT("workflow:next"):"下一页")),'storageLoad(' + (local.offset+30) + ')',!local.hasMore) + '</div>'
  const objects = storageObjectsPage
  const remote = keyRow(((window.popT?window.popT("admin:queryWorkspaceHint"):"只查询当前工作空间；素材 / 任务托管对象与本站文件映射分别展示。")),storageButton(((window.popT?window.popT("admin:queryObjects"):"查询 / 回到首页")),'storageList(false)',!s.readable)) +
    (objects ? (objects.items.length ? table([((window.popT?window.popT("admin:object"):"对象")),((window.popT?window.popT("admin:typeStatus"):"类型 / 状态")),((window.popT?window.popT("admin:size"):"大小"))],objects.items.map(r=>'<tr><td style="overflow-wrap:anywhere">' + esc(r.id) + '<br>' + esc(r.key) + '</td><td>' + esc(({client:((window.popT?window.popT("admin:userArchive"):"用户归档")),asset:((window.popT?window.popT("admin:hostedAsset"):"托管素材")),job:((window.popT?window.popT("admin:hostedOutput"):"托管产物"))})[r.origin] || r.origin) + ' · ' + esc(STORAGE_STATE[r.state] || r.state) + (r.error ? '<br>' + esc(r.error) : '') + '</td><td>' + storageBytes(r.size) + '</td></tr>')) : keyRow(((window.popT?window.popT("admin:noObjects"):"当前页没有对象")),'')) + '<div class="osc-acts">' + storageButton(((window.popT?window.popT("workflow:next"):"下一页")),'storageList(true)',!objects.hasMore) + '</div>' : keyRow(s.readable ? ((window.popT?window.popT("admin:loadObjectsHint"):"点击查询加载对象列表，每页最多 30 项")) : ((window.popT?window.popT("admin:objectsUnavailable"):"源站未满足读取权限或协议要求，暂不能查询")),''))
  const p = storagePlan
  const migration = keyRow(((window.popT?window.popT("admin:migrationIntro"):"先扫描本地媒体并核对映射，预览不会上传或删除文件。")),storageButton(storageBusy === 'migration-preview' ? ((window.popT?window.popT("admin:scanning"):"扫描中…")) : ((window.popT?window.popT("admin:migrationPreview"):"预览存量迁移")),"storageAction('migration-preview')",false)) +
    (p ? keyRow(window.popH('admin:storageMigrationDetail',{total:p.total,upload:p.upload,size:storageBytes(p.bytes)}) + (p.truncated ? window.popH('admin:storageTruncated') : ''),'') + table([((window.popT?window.popT("admin:file"):"文件")),((window.popT?window.popT("admin:plan"):"计划"))],p.files.map(f=>'<tr><td style="overflow-wrap:anywhere">' + esc(f.path) + '</td><td>' + esc(({upload:((window.popT?window.popT("admin:uploadPending"):"待上传")),already_mapped:((window.popT?window.popT("admin:mapped"):"已映射")),too_large:((window.popT?window.popT("admin:fileTooLarge"):"超过 500MiB，跳过"))})[f.action] || f.action) + '</td></tr>')) : '') +
    keyRow(window.popH('admin:storageCliHelp'),'')
  return '<div style="max-width:1000px;margin:0 auto">' + error(storageError ? {message:storageError} : null) + (storageNotice ? keyRow(esc(storageNotice),'') : '') +
    section(((window.popT?window.popT("workflow:storageConnection"):"云存储连接")),connection) + section(((window.popT?window.popT("workflow:storageUsage"):"空间用量")),usagePane) + section(((window.popT?window.popT("workflow:fileArchives"):"本站文件归档")),records) + section(((window.popT?window.popT("workflow:sourceObjects"):"源站对象")),remote) + section(((window.popT?window.popT("workflow:storageMigration"):"存量迁移")),migration) + '</div>'
}

/* ---------------------------------------------------------------- 人像库（官方数字人 / 真人素材）
 * 国际账号素材库里的 asset://（domain/portraits.ts）。素材库要 AK/SK、我们没有，所以手登：贴素材 ID、传一份预览。
 * 素材 ID 没法免费验真伪（上游先查参数、后查素材），这里只查格式。只给超管。 */
let portraitAdmin = null
let portraitDraft = null
let portraitBusy = false
const PT_KIND = { preset: window.popT('workflow:officialAvatar'), authorized: window.popT('workflow:realPersonAsset') }

async function loadPortraitAdmin(pick) {
  try {
    portraitAdmin = await api('/admin/portraits')
    const row = (portraitAdmin.items || []).find((p) => p.id === pick) || null
    portraitDraft = row ? portraitEdit(row) : portraitDraft
  } catch (err) { portraitAdmin = { error: err.message, items: [] } }
  renderMembers()
}

function portraitEdit(p) {
  return p ? {
    id: p.id, kind: p.kind, name: p.name, tags: (p.tags || []).join('，'), description: p.description || '', enabled: p.enabled !== false,
    expiresAt: p.expiresAt ? new Date(p.expiresAt).toISOString().slice(0, 10) : '',
    assets: p.assets.map((a) => ({ id: a.id, assetId: a.assetId, mediaType: a.mediaType, label: a.label, preview: a.previewPath })),
  } : { id: '', kind: 'preset', name: '', tags: '', description: '', enabled: true, expiresAt: '', assets: [{ assetId: '', mediaType: 'image', label: '', preview: '' }] }
}

function portraitAdminPane() {
  if (!portraitAdmin) return ("<div class=\"empty\">" + (window.popH?window.popH("workbench:loading"):"载入中…") + "</div>")
  if (portraitAdmin.error) return '<div class="hint">' + window.popH('workflow:loadDetailsFailed',{reason:portraitAdmin.error}) + '</div>'
  const list = portraitAdmin.items || []
  const cards = list.length ? list.map((p) => {
    const pic = p.assets.find((a) => a.mediaType === 'image')
    const dead = !p.enabled || (p.expiresAt && p.expiresAt <= Date.now())
    return '<div class="osc-card' + (portraitDraft && portraitDraft.id === p.id ? ' on' : '') + (dead ? ' off' : '') +
      '" role="button" tabindex="0" onclick="ptPick(\'' + esc(p.id) + '\')">' +
      (pic ? '<img src="' + media(pic.previewPath) + '?w=512" loading="lazy" alt="' + esc(p.name) + '">' : ("<span class=\"osc-no\">" + (window.popH?window.popH("workflow:noImagePreview"):"没有图片预览") + "</span>")) +
      '<span class="osc-name">' + esc(p.name) + '</span><span class="osc-meta">' + PT_KIND[p.kind] + ' · ' + p.assets.length + (window.popT("admin:innerAssetCount")) +
      (!p.enabled ? (window.popT("admin:innerPortraitDisabled")) : p.expiresAt ? ' · ' + (p.expiresAt <= Date.now() ? (window.popT("admin:innerExpired")) : new Date(p.expiresAt).toISOString().slice(0, 10) + (window.popT("admin:innerExpiresSuffix"))) : '') + '</span></div>'
  }).join('') : ("<div class=\"osc-empty\">" + (window.popH?window.popH("workflow:noPortraits"):"还没有。点右上角「新增人像」登记第一个。") + "</div>")
  return ((("<div class=\"osc-top\"><div class=\"osc-note\">" + window.popT("admin:innerPortraitIntro") + "<b>") + (window.popH?window.popH("workflow:officialAvatar"):"官方数字人") + ("</b>" + window.popT("admin:innerPortraitEveryone") + "<b>")) + (window.popH?window.popH("workflow:realPersonAsset"):"真人素材") + ("</b>" + window.popT("admin:innerPortraitVerified"))) +
    (window.popT("admin:innerPortraitReference") + "</div>") +
    '<button class="osc-new" onclick="ptNew()"' + (portraitBusy ? ' disabled' : '') + (">" + (window.popH?window.popH("workflow:addPortrait"):"＋ 新增人像") + "</button></div>") +
    '<div class="osc-wrap"><div class="osc-grid">' + cards + '</div>' + (portraitDraft ? portraitEditor(portraitDraft) : '') + '</div>'
}

function portraitEditor(d) {
  const field = (key, label, value, wide) => '<div class="osc-f' + (wide ? ' wide' : '') + '"><label>' + label + '</label><input value="' + esc(value) +
    '" oninput="ptField(\'' + key + '\',this.value)"></div>'
  const opt = (v, label, cur) => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + label + '</option>'
  const rows = d.assets.map((a, i) => ("<div class=\"osc-f wide\"><label>" + (window.popH?window.popH("nodes:assets"):"素材") + " ") + (i + 1) + '</label>' +
    '<input placeholder="asset-20261019120000-abcde" value="' + esc(a.assetId) + '" oninput="ptAsset(' + i + ',\'assetId\',this.value.trim())">' +
    '<select onchange="ptAsset(' + i + ',\'mediaType\',this.value);renderMembers()">' + opt('image', ((window.popT?window.popT("workbench:image"):"图片")), a.mediaType) + opt('video', ((window.popT?window.popT("workbench:video"):"视频")), a.mediaType) + opt('audio', ((window.popT?window.popT("workbench:sound"):"声音")), a.mediaType) + '</select>' +
    ("<input placeholder=\"" + window.popT("admin:innerAssetDescription") + "\" value=\"") + esc(a.label) + '" oninput="ptAsset(' + i + ',\'label\',this.value)">' +
    (a.preview ? (a.mediaType === 'image' ? '<img src="' + media(a.preview) + ("?w=256\" alt=\"" + (window.popH?window.popH("workbench:preview"):"预览") + "\" style=\"width:auto;max-width:100%;max-height:96px;object-fit:contain;border-radius:6px\">") : '<span class="osc-meta">' + esc(a.preview.split('/').pop()) + '</span>') : '') +
    '<button type="button" onclick="ptPreview(' + i + ')"' + (portraitBusy ? ' disabled' : '') + '>' + (a.preview ? (window.popT("admin:innerChangePreview")) : (window.popT("admin:innerUploadPreview"))) + '</button>' +
    (d.assets.length > 1 ? '<button type="button" onclick="ptDropAsset(' + i + (")\">" + (window.popH?window.popH("workflow:deleteEntry"):"删掉这条") + "</button>") : '') + '</div>').join('')
  return '<aside class="osc-edit"><h3>' + (d.id ? (window.popT("admin:innerEditPortrait")) : (window.popT("admin:innerNewPortrait"))) + '</h3><div class="osc-fields">' +
    ("<div class=\"osc-f\"><label>" + (window.popH?window.popH("workflow:categoryType"):"类别") + "</label><select onchange=\"ptField('kind',this.value);renderMembers()\">") + opt('preset', ((window.popT?window.popT("workflow:officialAvatar"):"官方数字人")), d.kind) + opt('authorized', ((window.popT?window.popT("workflow:realPersonAsset"):"真人素材")), d.kind) + '</select></div>' +
    field('name', (window.popT("admin:innerName")), d.name, false) + field('tags', (window.popT("admin:innerTagsHint")), d.tags, true) +
    ("<div class=\"osc-f wide\"><label>" + (window.popH?window.popH("workflow:publicDescription"):"给用户看的说明") + "</label><textarea oninput=\"ptField('description',this.value)\">") + esc(d.description) + '</textarea></div>' +
    (d.kind === 'authorized' ? field('expiresAt', (window.popT("admin:innerAuthorizationExpiry")), d.expiresAt, true) : '') +
    rows + ("<div class=\"osc-f wide\"><button type=\"button\" onclick=\"ptAddAsset()\">" + (window.popH?window.popH("workflow:addAnotherAsset"):"＋ 再加一条素材") + "</button></div></div>") +
    '<label class="osc-pub"><input type="checkbox"' + (d.enabled ? ' checked' : '') + (" onchange=\"ptField('enabled',this.checked)\">" + (window.popH?window.popH("workflow:publishCharacter"):"在角色库里上架") + "</label>") +
    '<div class="osc-acts"><button class="osc-save" onclick="ptSave()"' + (portraitBusy ? ' disabled' : '') + (">" + (window.popH?window.popH("workbench:save"):"保存") + "</button>") +
    (d.id ? '<button class="osc-del" onclick="ptDelete()"' + (portraitBusy ? ' disabled' : '') + (">" + (window.popH?window.popH("workbench:delete"):"删除") + "</button>") : '') + '</div></aside>'
}

window.ptNew = () => { portraitDraft = portraitEdit(null); renderMembers() }
window.ptPick = (id) => { const p = ((portraitAdmin && portraitAdmin.items) || []).find((x) => x.id === id); if (!p) return; portraitDraft = portraitEdit(p); renderMembers() }
window.ptField = (k, v) => { if (portraitDraft) portraitDraft[k] = v }
window.ptAsset = (i, k, v) => { const a = portraitDraft && portraitDraft.assets[i]; if (a) a[k] = v }
window.ptAddAsset = () => { portraitDraft.assets.push({ assetId: '', mediaType: 'image', label: '', preview: '' }); renderMembers() }
window.ptDropAsset = (i) => { portraitDraft.assets.splice(i, 1); renderMembers() }
window.ptPreview = (i) => {
  const a = portraitDraft && portraitDraft.assets[i]
  if (!a || portraitBusy) return
  pickFiles(false, async (files) => {
    const file = files && files[0]
    if (!file) return
    portraitBusy = true
    renderMembers()
    try { a.preview = await uploadImage(file) } catch (err) { toast('预览没传上：' + err.message, 'bad') }
    portraitBusy = false
    renderMembers()
  }, a.mediaType === 'video' ? 'video/mp4,video/quicktime' : a.mediaType === 'audio' ? 'audio/mpeg,audio/wav' : 'image/*')
}
window.ptSave = async () => {
  const d = portraitDraft
  if (!d || portraitBusy) return
  portraitBusy = true
  renderMembers()
  try {
    const saved = await api('/admin/portraits' + (d.id ? '/' + encodeURIComponent(d.id) : ''), {
      method: d.id ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: d.kind, name: d.name.trim(), tags: d.tags, description: d.description, enabled: Boolean(d.enabled),
        expiresAt: d.kind === 'authorized' && d.expiresAt ? d.expiresAt + 'T23:59:59+08:00' : null,
        assets: d.assets.map((a) => ({ id: a.id, assetId: a.assetId, mediaType: a.mediaType, label: a.label, preview: a.preview })) }),
    })
    toast(((window.popT?window.popT("workbench:saved"):"已保存")))
    portraitBusy = false
    await loadPortraitAdmin(saved.id)
  } catch (err) {
    portraitBusy = false
    toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, 'bad')
    renderMembers()
  }
}
window.ptDelete = async () => {
  const d = portraitDraft
  if (!d || !d.id || portraitBusy || !confirm('删掉「' + d.name + '」？画布上已经放出去的卡下次跑会被拦下。')) return
  try { await api('/admin/portraits/' + encodeURIComponent(d.id), { method: 'DELETE' }); portraitDraft = null; await loadPortraitAdmin() }
  catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, 'bad') }
}

async function loadOfficialStyleCfg(pick) {
  try {
    officialStyleData = await api('/admin/styles')
    const list = officialStyleData.items || []
    const wanted = pick || officialStylePick
    const row = list.find((s) => s.id === wanted) || list[0] || null
    officialStylePick = row ? row.id : ''
    officialStyleDraft = row ? officialStyleEdit(row) : null
    officialStyleDirty = false
  } catch (err) {
    officialStyleData = { error: err.message, items: [] }
    officialStyleDraft = null
  }
  renderMembers()
}

function officialStyleCategoryLabel(category) {
  const keys = { '人物': 'admin:innerCategoryCharacter', '场景': 'admin:innerCategoryScene', '分镜': 'admin:innerCategoryStoryboard' }
  return Object.prototype.hasOwnProperty.call(keys,category) ? window.popT(keys[category]) : category
}
function officialStylesPane() {
  if (!officialStyleData) return ("<div class=\"empty\">" + (window.popH?window.popH("workbench:loading"):"载入中…") + "</div>")
  if (officialStyleData.error) return '<div class="hint">' + window.popH('workflow:loadDetailsFailed',{reason:officialStyleData.error}) + '</div>'
  const list = officialStyleData.items || []
  /* 勾了「风格库」的管理员只读：不给排序、不给新增、点卡不开编辑器（写接口服务端也只认超管） */
  const sup = !!(me && me.admin && me.admin.super)
  const cards = list.length ? list.map((s, i) => {
    const id = esc(s.id)
    const cover = s.coverPath
      ? '<img src="' + media(s.coverPath) + '?w=512" loading="lazy" alt="' + esc(s.name) + '">'
      : ("<span class=\"osc-no\">" + (window.popH?window.popH("workbench:noCover"):"还没有封面") + "</span>")
    return '<div class="osc-card' + (s.id === officialStylePick ? ' on' : '') +
      (s.enabled ? '' : ' off') + '"' + (sup ? ' role="button" tabindex="0" onclick="osSelect(\'' + id + '\')"' +
      ' onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();osSelect(\'' + id + '\')}"' : '') + '>' + cover +
      (sup ? '<span class="osc-order">' +
        ("<button title=\"" + window.popT("admin:innerMoveEarlier") + "\"") + (i ? '' : ' disabled') +
          ' onclick="event.stopPropagation();osMove(\'' + id + '\',-1)">↑</button>' +
        ("<button title=\"" + window.popT("admin:innerMoveLater") + "\"") + (i < list.length - 1 ? '' : ' disabled') +
          ' onclick="event.stopPropagation();osMove(\'' + id + '\',1)">↓</button>' +
      '</span>' : '') + '<span class="osc-name">' + esc(s.name) + '</span>' +
      '<span class="osc-meta">' + esc(officialStyleCategoryLabel(s.category || window.popT("admin:innerOfficialFeatured"))) +
        (' · ' + (s.content?.images?.length || 1) + (window.popT("admin:innerImageCount"))) + (s.enabled ? '' : (window.popT("admin:innerUnpublished"))) + '</span></div>'
  }).join('') : ("<div class=\"osc-empty\">" + (window.popH?window.popH("workflow:noOfficialStyles"):"还没有官方风格。点右上角“新增风格”发布第一套。") + "</div>")
  const d = sup ? officialStyleDraft : null
  const editor = d ? officialStyleEditor(d) : ''
  return '<div class="osc-top"><div class="osc-note">' +
    (sup ? (window.popT("admin:innerStylesIntro"))
      : (window.popT("admin:innerStylesReadOnly"))) +
    '</div>' + (sup ? '<button class="osc-new" onclick="osNew()"' + (officialStyleBusy ? ' disabled' : '') +
    (">" + (window.popH?window.popH("workflow:addStyle"):"＋ 新增风格") + "</button>") : '') + '</div><div class="osc-wrap"><div class="osc-grid">' + cards +
    '</div>' + editor + '</div>'
}

function officialStyleContentEditor(d) {
  const c = d.content
  const field = (key,label,value) => '<div class="osc-f wide"><label>' + label + '</label><input value="' + esc(value ?? '') + '" oninput="osContent(\'' + key + '\',this.value)"></div>'
  const kinds = (value,action) => ("<select aria-label=\"" + (window.popH?window.popH("nodes:sourcePrompt"):"提示词来源") + "\" onchange=\"") + action + '">' + [['none',(window.popT("admin:innerUnlabeled"))],['original',(window.popT("admin:innerOriginalPrompt"))],['ocr',(window.popT("admin:innerOcrPrompt"))],['curated',(window.popT("admin:innerCuratedPrompt"))],['inferred',(window.popT("admin:innerInferredPrompt"))]].map(x => '<option value="' + x[0] + '"' + (x[0] === value ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select>'
  return ("<div class=\"osc-f wide\"><label>" + window.popT("admin:innerImageSet")) + c.images.length + ' / 40）</label><button type="button" onclick="osImages()"' + (officialStyleBusy ? ' disabled' : '') + (">" + (window.popH?window.popH("workflow:addImages"):"添加多张图片") + "</button>") +
    '<div class="osc-images">' + c.images.map((im,i) => '<div class="osc-image"><img src="' + media(im.path) + '?w=256" alt="' + window.popH('admin:innerImageNumber',{count:i+1}) + '"><div><button onclick="osImageCover(' + i + ')">' + (im.path === d.coverPath ? (window.popT("admin:innerCurrentCover")) : (window.popT("admin:innerSetCover"))) + ("</button><button aria-label=\"" + window.popT("admin:innerImageEarlier") + "\" onclick=\"osImageMove(") + i + ',-1)"' + (i ? '' : ' disabled') + (">↑</button><button aria-label=\"" + window.popT("admin:innerImageLater") + "\" onclick=\"osImageMove(") + i + ',1)"' + (i < c.images.length - 1 ? '' : ' disabled') + '>↓</button><button onclick="osImageRemove(' + i + (")\">" + (window.popH?window.popH("workbench:remove"):"移除") + "</button></div><textarea aria-label=\"") + window.popH('admin:innerImagePromptNumber',{count:i+1}) + ("\" placeholder=\"" + window.popT("admin:innerImagePromptHint") + "\" oninput=\"osImageField(") + i + ',\'prompt\',this.value)">' + esc(im.prompt || '') + '</textarea>' + kinds(im.promptKind, "osImageField(" + i + ",'promptKind',this.value)") + '</div>').join('') + '</div></div>' +
    field('model',(window.popT("admin:innerModelVersion")),c.model) +
    ("<div class=\"osc-f wide\"><label>" + (window.popH?window.popH("workflow:groupPromptSource"):"整组提示词来源") + "</label>") + kinds(c.promptKind,"osContent('promptKind',this.value)") + '</div>' +
    ("<div class=\"osc-f wide\"><label>" + (window.popH?window.popH("workflow:sourceText"):"来源原文") + "</label><textarea oninput=\"osContent('originalText',this.value)\">") + esc(c.originalText) + '</textarea></div>' +
    field('url',(window.popT("admin:innerSourceUrl")),c.source.url) + field('author',(window.popT("admin:innerAuthor")),c.source.author) + field('platform',(window.popT("admin:innerSourcePlatform")),c.source.platform) + field('likes',(window.popT("admin:innerSourceLikes")),c.source.likes)
}
window.osContent = (key,value) => {
  if (!officialStyleDraft || officialStyleBusy) return
  const c=officialStyleDraft.content
  if (['url','author','platform','likes'].includes(key)) {
    c.source[key] = key === 'likes' ? (String(value).trim() === '' ? null : Number(value)) : value
    c.source.collectedAt = Date.now()
  } else c[key]=value
  officialStyleDirty=true
}
window.osImageField = (index,key,value) => { if (officialStyleBusy) return; const im=officialStyleDraft?.content.images[index]; if(im){im[key]=value;officialStyleDirty=true} }
window.osImageCover = (index) => { if(officialStyleBusy)return;officialStyleDraft.coverPath=officialStyleDraft.content.images[index].path;officialStyleDirty=true;renderMembers() }
window.osImageRemove = (index) => {
  if(officialStyleBusy)return
  const d=officialStyleDraft, removed=d.content.images.splice(index,1)[0]
  if(removed.path===d.coverPath)d.coverPath=d.content.images[0]?.path || ''
  officialStyleDirty=true;renderMembers()
}
window.osImageMove = (index,delta) => {
  if(officialStyleBusy)return
  const images=officialStyleDraft.content.images,target=index+delta
  if(target<0||target>=images.length)return
  ;[images[index],images[target]]=[images[target],images[index]]
  officialStyleDirty=true;renderMembers()
}
window.osImages = () => {
  if(officialStyleBusy)return
  const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp,image/gif';input.multiple=true
  input.onchange=async()=>{
    const draft=officialStyleDraft, files=[...input.files]
    if(!draft||!files.length)return
    if(draft.content.images.length+files.length>40)return toast(((window.popT?window.popT("workflow:styleImagesLimit"):"每套最多 40 张图片")),'bad')
    officialStyleBusy=true;renderMembers()
    try {
      for(const file of files){const path=await uploadImage(file);draft.content.images.push({id:crypto.randomUUID(),path,prompt:'',promptKind:'none'});if(!draft.coverPath)draft.coverPath=path;officialStyleDirty=true}
    }catch(err){toast('部分图片未上传：'+err.message,'bad')}
    finally{officialStyleBusy=false;renderMembers()}
  };input.click()
}

function officialStyleEditor(d) {
  const cover = d.coverPath
    ? '<img src="' + media(d.coverPath) + ("?w=1024\" alt=\"" + window.popT("admin:innerStyleCover") + "\">")
    : ("<div class=\"osc-no\">" + (window.popH?window.popH("workflow:styleCoverHelp"):"上传一张能代表这套风格的图片") + "</div>")
  const field = (key, label, value, wide) => '<div class="osc-f' + (wide ? ' wide' : '') + '">' +
    '<label>' + label + '</label><input value="' + esc(value) + '" oninput="osField(\'' + key +
    '\',this.value)"></div>'
  return '<aside class="osc-edit"><h3>' + (d.id ? (window.popT("admin:innerEditStyle")) : (window.popT("admin:innerNewStyle"))) +
    (officialStyleDirty ? (" · " + window.popT("admin:innerUnsaved")) : '') + '</h3>' +
    '<div class="osc-cover">' + cover + '<button onclick="osCover()"' +
      (officialStyleBusy ? ' disabled' : '') + '>' + (officialStyleBusy ? (window.popT("admin:innerUploading")) : (d.coverPath ? (window.popT("admin:innerChangeCover")) : (window.popT("admin:innerUploadCover")))) +
      '</button></div><div class="osc-fields">' +
      field('name', (window.popT("admin:innerNameLabel")), d.name, false) + ("<div class=\"osc-f\"><label>" + (window.popH?window.popH("workflow:category"):"分类") + "</label><select onchange=\"osField('category',this.value)\">") + [...new Set(['人物','场景','分镜',d.category].filter(Boolean))].map(c=>'<option value="'+esc(c)+'"'+(c===d.category?' selected':'')+'>'+esc(officialStyleCategoryLabel(c))+'</option>').join('')+'</select></div>' +
      field('tags', (window.popT("admin:innerTagsHint")), d.tags, true) +
      ("<div class=\"osc-f wide\"><label>" + (window.popH?window.popH("workflow:publicDescription"):"给用户看的说明") + "</label><textarea oninput=\"osField('description',this.value)\">") +
        esc(d.description) + '</textarea></div>' +
      ("<div class=\"osc-f wide\"><label>" + (window.popH?window.popH("workflow:groupPromptOptional"):"整组提示词（可留空）") + "</label>") +
        '<textarea class="prompt" oninput="osField(\'prompt\',this.value)">' + esc(d.prompt) +
        '</textarea></div>' + officialStyleContentEditor(d) + '</div>' +
    '<label class="osc-pub"><input type="checkbox"' + (d.enabled ? ' checked' : '') +
      (" onchange=\"osField('enabled',this.checked)\">" + (window.popH?window.popH("workflow:publishStyle"):"在用户风格库中发布") + "</label>") +
    '<div class="osc-acts"><button class="osc-save" onclick="osSave()"' +
      (officialStyleBusy ? ' disabled' : '') + (">" + (window.popH?window.popH("workbench:save"):"保存") + "</button>") +
      (d.id ? '<button class="osc-del" onclick="osDelete()"' +
        (officialStyleBusy ? ' disabled' : '') + (">" + (window.popH?window.popH("workbench:delete"):"删除") + "</button>") : '') + '</div></aside>'
}

window.osField = (key, value) => {
  if (!officialStyleDraft || officialStyleBusy) return
  officialStyleDraft[key] = value
  officialStyleDirty = true
}

window.osNew = () => {
  if (officialStyleBusy) return
  if (officialStyleDirty && !confirm(((window.popT?window.popT("workflow:confirmDiscardStyle"):"当前修改还没保存，确定放弃并新增一套风格？")))) return
  officialStylePick = ''
  officialStyleDraft = officialStyleEdit(null)
  officialStyleDirty = false
  renderMembers()
}

window.osSelect = (id) => {
  if (officialStyleBusy) return
  if (id === officialStylePick && officialStyleDraft && officialStyleDraft.id) return
  if (officialStyleDirty && !confirm(((window.popT?window.popT("workflow:confirmDiscard"):"当前修改还没保存，确定放弃？")))) return
  const row = (officialStyleData.items || []).find((s) => s.id === id)
  if (!row) return
  officialStylePick = id
  officialStyleDraft = officialStyleEdit(row)
  officialStyleDirty = false
  renderMembers()
}

window.osCover = () => {
  if (officialStyleBusy) return
  pickFiles(false, async (files) => {
    const file = files && files[0]
    if (!file) return
    officialStyleBusy = true
    renderMembers()
    try {
      const path = await uploadImage(file)
      if (!officialStyleDraft) officialStyleDraft = officialStyleEdit(null)
      const d=officialStyleDraft, previous=d.coverPath
      const existing=d.content.images.find(im=>im.path===previous)
      if(existing)existing.path=path
      else d.content.images.push({id:crypto.randomUUID(),path,prompt:'',promptKind:'none'})
      d.coverPath = path
      officialStyleDirty = true
    } catch (err) { toast('封面没传上：' + err.message, 'bad') }
    officialStyleBusy = false
    renderMembers()
  })
}

window.osSave = async () => {
  const d = officialStyleDraft
  if (!d || officialStyleBusy) return
  if (!d.name.trim()) return toast(((window.popT?window.popT("workflow:styleNameRequired"):"先填写风格名称")), 'bad')
  if (!d.coverPath) return toast(((window.popT?window.popT("workflow:styleCoverRequired"):"先上传一张风格封面")), 'bad')
  officialStyleBusy = true
  renderMembers()
  const body = {
    name: d.name.trim(), category: d.category.trim(), description: d.description.trim(),
    prompt: d.prompt.trim(), coverPath: d.coverPath, tags: d.tags, enabled: Boolean(d.enabled), content: d.content,
  }
  try {
    const saved = await api('/admin/styles' + (d.id ? '/' + encodeURIComponent(d.id) : ''), {
      method: d.id ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    officialStyleBusy = false
    officialStyleDirty = false
    toast(d.id ? ((window.popT?window.popT("workflow:styleUpdated"):"风格已更新")) : ((window.popT?window.popT("workflow:stylePublished"):"风格已发布")), 'ok')
    await loadOfficialStyleCfg(saved.id)
  } catch (err) {
    officialStyleBusy = false
    toast('没存上：' + err.message, 'bad')
    renderMembers()
  }
}

window.osDelete = async () => {
  const d = officialStyleDraft
  if (!d || !d.id || officialStyleBusy) return
  if (!confirm('删除“' + d.name + '”？已经引用到项目里的快照会保留。')) return
  officialStyleBusy = true
  renderMembers()
  try {
    await api('/admin/styles/' + encodeURIComponent(d.id), { method: 'DELETE' })
    officialStyleBusy = false
    officialStylePick = ''
    officialStyleDraft = null
    officialStyleDirty = false
    toast(((window.popT?window.popT("workflow:styleDeleted"):"风格已删除")), 'ok')
    await loadOfficialStyleCfg()
  } catch (err) {
    officialStyleBusy = false
    toast('没删掉：' + err.message, 'bad')
    renderMembers()
  }
}

window.osMove = async (id, by) => {
  if (officialStyleBusy) return
  const list = [...(officialStyleData.items || [])]
  const from = list.findIndex((s) => s.id === id), to = from + by
  if (from < 0 || to < 0 || to >= list.length) return
  list.splice(to, 0, list.splice(from, 1)[0])
  officialStyleData.items = list
  renderMembers()
  try {
    const r = await api('/admin/styles', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ order: list.map((s) => s.id) }) })
    officialStyleData.items = r.items || list
  } catch (err) {
    toast('顺序没存上：' + err.message, 'bad')
    await loadOfficialStyleCfg(officialStylePick)
  }
  renderMembers()
}


/* ---------------------------------------------------------- 助手底座（管理台第三格）
 *
 * 助手清单原来只写在环境变量 LLM_AGENTS 里，
 * 换一个要改 .env 再重启 —— 而重启是**对所有人发布**，代价是把别人正在跑的会话一起掐掉。
 * 搬进库之后这一屏改完写库，**下一发消息就走新底座，不用重启**。
 *
 * 保存不调用模型。模型清单来自已配置分组对应 Key 的 /models；价目表和能力标签只作提示。
 * 每位已保存的助手可单独确认一次可能计费的测试，结果不冒充永久可用保证。
 */
let agentData = null, agDraft = null, agOpen = -1, agGroupOpen = -1
let agQ = '', agBusy = false, agMsg = '', agBad = false
let agTests = {}, agProtocols = {}, agConfirming = false
let agAll = false
let agBadgeTimer = 0

function agTestWire(p) { return agentData.channel === 'popxtv' ? 'responses' : agProtocols[p.id] || p.wire || 'responses' }
function agFailure(model, groupName, wire) {
  const rows = (agentData.models || []).filter(m => m.id === model).concat((agentData.personas || []).filter(p => p.model === model))
  return rows.flatMap(r => r.testFailures || []).find(f => f.groupName === groupName && f.wire === wire && f.expiresAt > Date.now()) || null
}
function agFailureBadge(failure) {
  return failure && failure.expiresAt > Date.now() ? '<span class="ag-failed" data-model-test-until="' + Number(failure.expiresAt) + (("\" title=\"" + window.popT("admin:innerFailureAdvisory") + "\">") + (window.popH?window.popH("sourceAdmin:testFailed"):"测试不通过") + "</span>") : ''
}
function agScheduleExpiry() {
  clearTimeout(agBadgeTimer)
  const times = (agentData.models || []).concat(agentData.personas || []).flatMap(r => r.testFailures || [])
    .map(f => f.expiresAt).filter(t => Number.isFinite(t) && t > Date.now())
  if (!times.length) return
  agBadgeTimer = setTimeout(() => {
    document.querySelectorAll('[data-model-test-until]').forEach(el => { if (Number(el.dataset.modelTestUntil) <= Date.now()) el.remove() })
    agScheduleExpiry()
  }, Math.max(20, Math.min.apply(null, times) - Date.now() + 20))
}

async function loadAgentCfg() {
  if (agBusy) return
  agTests = {};agProtocols = {}
  try { agentData = await api('/admin/agents') } catch (err) { agentData = { error: err.message } }
  agDraft = agentData.personas ? agentData.personas.map((p) => ({
    id: p.id, name: p.name, groupName: p.groupName, model: p.model, wire: p.wire || '', badge: p.badge || '', tag: p.tag || '', certified: Boolean(p.certified), color: p.color || '', mascot: p.mascot || '',
  })) : null
  agOpen = -1
  agGroupOpen = -1
  agQ = ''
  renderMembers()
}

const agNum = (n) => String(Math.round(Number(n) * 1000) / 1000)
const agShape = (list) => (list || []).map((p) => [p.id, p.name, p.groupName, p.model, p.badge || '', p.tag || '', Boolean(p.certified), p.color || '', p.mascot || ''])
const agDirty = () => Boolean(agDraft) && (agentData.fromEnv ||
  JSON.stringify(agShape(agDraft)) !== JSON.stringify(agShape(agentData.personas)))
const agValid = () => Boolean(agDraft && agDraft.length) &&
  agDraft.every((p) => p.id && p.name && p.groupName && p.model)

function agentsPane() {
  if (!agentData) return ("<div class=\"empty\">" + (window.popH?window.popH("workbench:loading"):"载入中…") + "</div>")
  if (agentData.error) return '<div class="hint">' + window.popH('workflow:loadDetailsFailed',{reason:agentData.error}) + '</div>'
  if (!agDraft) return ("<div class=\"hint\">" + (window.popH?window.popH("workflow:noAssistants"):"一位助手都没配") + "</div>")
  agScheduleExpiry()
  const ready = agDirty() && agValid() && !agBusy
  return '<div class="ag-ls"><div class="ag-top"><span class="ag-count">' +
    (window.popH("admin:innerAssistantCount",{count:agDraft.length}) + "</span><div><button class=\"ag-add\" onclick=\"agRefreshModels()\"") + (agBusy ? ' disabled' : '') + (">" + (window.popH?window.popH("workflow:refreshModels"):"刷新模型清单") + "</button><button class=\"ag-add\" onclick=\"agAdd()\"") +
    (agDraft.length >= 12 || agBusy ? ' disabled' : '') + (">" + (window.popH?window.popH("workflow:addAssistant"):"＋ 新增助手") + "</button></div></div>") +
    '<div class="ag-cards">'+agDraft.map(agRow).join('') + '</div></div>' +
    '<div class="ag-note">' +
    (window.popT("admin:innerAssistantInstructions")) +
    ("<br>" + (window.popH?window.popH("workflow:saveAssistantDisclaimer"):"保存只校验配置和模型清单，不调用模型、不产生测试费用。测试助手需单独确认，可能计费。")) +
    ("<br>" + (window.popH?window.popH("workflow:modelVisibilityDisclaimer"):"模型清单仅表示对应 Key 可见，不保证当前渠道可调用；模型 ID 按清单原样保存。")) +
    ("<br>" + (window.popH?window.popH("workflow:modelWarningDisclaimer"):"测试失败或明确不可用会标记「测试不通过」30 分钟，仅作提醒，不限制选择；到期不代表已经恢复。")) +
    (agentData.modelsError
      ? ("<br>" + window.popT("admin:innerModelsFailed")) + esc(agentData.modelsError)
      : '') +
    '</div>' +
    '<div class="ag-bar">' +
    (agMsg ? '<span class="ag-msg' + (agBad ? ' ag-bad' : '') + '">'
      + esc(agMsg) + '</span>' : '') +
    '<button class="ag-go' + (ready ? '' : ' off') + '" onclick="agSave()"' + (ready ? '' : ' disabled') + '>' +
    (agBusy ? (window.popT("admin:innerProcessing")) : (window.popT("admin:innerSaveConfig"))) + '</button></div>'

}

function agRow(p, i) {
  const was = (agentData.personas || []).find((x) => x.id === p.id)
  const m = (agentData.models || []).find((x) => x.id === p.model)
  const changed = was && (was.model !== p.model || was.groupName !== p.groupName)
  /* 副标题同时把实际入口露出来；这是区分同型号不同分组的关键，不再藏在说明里。 */
  const wire = p.wire === 'chat' ? '/v1/chat/completions'
    : p.wire === 'anthropic' ? ("/v1/messages" + window.popT("admin:innerAnthropicNative"))
    : p.wire === 'gemini' ? ("generateContent" + window.popT("admin:innerGeminiNative"))
    : p.wire === 'responses' ? '/v1/responses' : (window.popT("admin:innerWireUntested"))
  const sub = changed
    ? (window.popT("admin:innerPreviousModel")) + esc(was.groupName + ' / ' + was.model) + (window.popT("admin:innerTestAfterSave"))
    /* 倍率照原样印会出来 ×4.964285714286 这种 —— 那是浮点，不是精度 */
    /* 按表达式计费的型号，倍率那两栏是中转的默认值（gpt-6.1-sol 显示 ×37.5），照印就是一个高几十倍的假价（2026-10-09） */
    : m ? (window.popT("admin:innerActualEndpoint")) + wire + ' · ' + (m.billingExpr ? (window.popT("admin:innerExpressionBilling")) + esc(m.billingExpr) : m.ratio == null ? (window.popT("admin:innerUnknownPrice")) : (window.popT("admin:innerRatio")) + agNum(m.ratio) + (m.completionRatio == null ? '' : (window.popT("admin:innerCompletionRatio")) + agNum(m.completionRatio) + '）')) + ' · ' +
      (m.window
        ? (window.popT("admin:innerContextWindow")) + agWinTxt(m.window) + '（' + (AG_WIN_FROM[m.windowSource] || (window.popT("admin:innerUnknownSource"))) + '）'
        : (window.popT("admin:innerUnknownWindow"))) +
      /* 压缩策略是按这个型号算出来的，换底座就跟着换。挑的时候就要看得见：
         「压缩点」= 上下文涨到这儿自动压一次，「一发上限」= 摘要和回答能写多长 */
      (m.compactAt
        ? (window.popT("admin:innerCompactAt")) + agWinTxt(m.compactAt) + (AG_COMPACT_WHY[m.compactWhy] || '') +
          (window.popT("admin:innerMaxOutput")) + agWinTxt(m.maxOutput) +
          (m.modelMaxOutput ? (window.popT("admin:innerPublishedOutput")) + agWinTxt(m.modelMaxOutput) + '）' : (window.popT("admin:innerFallbackOutput")))
        : '')
    : (window.popT("admin:innerMissingCatalogModel"))
  const isSuper = !!(me && me.admin && me.admin.super)
  /*
   * 资质、角标、宝石**直接用模型那一格的类**（mdlRow 的 chip / gem），不另抄一份 ——
   * 抄过一版 .ag-*：胶囊有值也只在悬停时露（.ag-au 从没画进 HTML），
   * 宝石灭着时悬停也是同一个金色，点一下取消了看着还是亮的（用户 2026-09-29 两条一起报）。
   */
  const chip = (cls, field, ph, tip) => '<span class=\"' + cls + ' mdl-ed mdl-au\" contenteditable=\"plaintext-only\" spellcheck=\"false\" data-ph=\"' + ph + '\" title=\"' + tip + '\" onfocus=\"agMarkFocus(this)\" onblur=\"agMarkSave(this,' + i + ',&quot;' + field + '&quot;)\" onkeydown=\"mdlKey(event,this)\">' + esc(p[field] || '') + '</span>'
  const gemSvg = '<svg viewBox=\"0 0 14 14\"><path d=\"M3.4 1.6h7.2l2.6 3.5L7 12.6 0.8 5.1z\"/></svg>'
  const marks = '<div class=\"ag-marks\">' + chip('mdl-ch', 'badge', (window.popT("admin:innerBadge")), (window.popT("admin:innerBadgeHint"))) + chip('mdl-tg', 'tag', (window.popT("admin:innerTag")), (window.popT("admin:innerTagHint"))) + (isSuper ? '<button class=\"mdl-gem' + (p.certified ? ' on' : '') + '\" title=\"' + (p.certified ? (window.popT("admin:innerCertifiedClear")) : (window.popT("admin:innerCertifiedSet"))) + '\" onclick=\"agCertify(' + i + ',' + (!p.certified) + ')\">' + gemSvg + '</button>' : '<span class=\"mdl-gem' + (p.certified ? ' on' : '') + '\" title=\"' + (p.certified ? (window.popT("admin:innerVerifiedOnly")) : (window.popT("admin:innerAllUsersAccess"))) + (window.popT("admin:innerSuperOnlyChange") + "\">") + gemSvg + '</span>')
    /* 这位助手那颗球（画布 Agent 键和面板里那张脸）：点开头像编辑器（造型 / 颜色 / 各时机的动画） */
    + ("<button class=\"ag-sw\" title=\"" + window.popT("admin:innerAvatar") + "\" onclick=\"agFace(") + i + ')\"><i style=\"background:' + esc(p.color || '#f7f7f7') + '\"></i></button>' + '</div>'
  return '<div class=\"mdl-r ag-r' + (agOpen === i ? ' ag-on' : '') + (agGroupOpen === i ? ' ag-gon' : '') + '\" data-agent-id=\"'+esc(p.id)+'\" onpointerdown=\"agGrab(event,this)\">' +
    ("<div class=\"mdl-gr ag-grip\" tabindex=\"0\" role=\"button\" aria-label=\"" + window.popT("admin:innerMove"))+esc(p.name)+(window.popT("admin:innerMoveKeys") + "\" onkeydown=\"agMoveKey(event,")+i+')"></div>' +
    '<div class="ag-b">' +
      '<div class="ag-nm" contenteditable="plaintext-only" spellcheck="false"' +
      ' onblur="agName(this,' + i + ')" onkeydown="agKey(event,this,' + i + ')">' + esc(p.name) + '</div>' + marks +
      '<div class="ag-sub" title="'+esc(sub.replace(/<[^>]*>/g,''))+'">' + sub + '</div>' +
    '</div>' +
    '<div class="ag-f ag-gf"><span class="ag-fl">' + (agentData.channel === 'popxtv' ? (window.popT("admin:innerSourceChannel")) : (window.popT("admin:innerCredentialGroup"))) + '</span>' +
      '<button class="ag-gr" onclick="agGroupPick(' + i + ')" onkeydown="agKey(event,this,' + i + ')"' +
        ' aria-expanded="' + (agGroupOpen === i) + '">' +
        '<span>' + esc(p.groupName) + '</span><span class="ag-chev">⌄</span></button>' +
      (agGroupOpen === i ? agGroupPop(i) : '') + '</div>' +
    ("<div class=\"ag-f ag-mf\"><span class=\"ag-fl\">" + (window.popH?window.popH("workbench:model"):"模型")) + agFailureBadge(agFailure(p.model, p.groupName, agTestWire(p))) + '</span><button class="ag-pk" onclick="agPick(' + i + ')"' +
      ' onkeydown="agKey(event,this,' + i + (")\" title=\"" + window.popT("admin:innerChangeModel") + "\">") +
      esc(p.model || (window.popT("admin:innerChooseModel"))) + '</button>' + (agOpen === i ? agPop(i) : '') + '</div>' +
    '<button class="ag-del" onclick="agDrop(' + i + (")\" title=\"" + (window.popH?window.popH("workflow:deleteAssistant"):"删除这位助手") + "\"") +
      (agBusy||agDraft.length <= 1 ? ' disabled' : '') + '>×</button>' +
    agTestControl(p, was) +
  '</div>'
}

function agReorder(from,to){
 if(agBusy||from===to||to<0||to>=agDraft.length)return
 const id=agDraft[from].id
 agDraft.splice(to,0,agDraft.splice(from,1)[0]);agOpen=-1;agGroupOpen=-1;agQ='';agClearNotice();agMsg='顺序已调整，点击保存后生效';renderMembers()
 return id
}
window.agGrab=(e,el)=>{
 if(agBusy||agOpen>=0||agGroupOpen>=0)return
 dragRows(e,el,agReorder)
}
window.agMoveKey=(e,i)=>{
 if(!['ArrowUp','ArrowDown'].includes(e.key))return
 e.preventDefault();e.stopPropagation();const to=i+(e.key==='ArrowUp'?-1:1),id=agReorder(i,to)
 if(id)document.querySelectorAll('[data-agent-id]')[to]?.querySelector('.ag-grip')?.focus({preventScroll:true})
}

function agGroupPop(i) {
  const current = agDraft[i].groupName
  return '<div class="ag-gpop">' + (agentData.groups || []).filter(g => g.configured).map(g =>
    '<button class="ag-gop' + (g.name === current ? ' on' : '') + '" onclick="agGroup(' + i + ',&quot;' + esc(g.name) + '&quot;)">' +
      '<span>' + esc(g.name) + '</span></button>').join('') + '</div>'
}

function agTestControl(p, was) {
  const pending = agentData.fromEnv || !was || was.model !== p.model || was.groupName !== p.groupName
  const wire = agentData.channel === 'popxtv' ? 'responses' : agProtocols[p.id] || p.wire || 'responses'
  const result = agTests[p.id]
  const current = result && result.model === p.model && result.groupName === p.groupName && result.wire === wire ? result : null
  const listed = (agentData.models || []).some(m => m.id === p.model && agModelAllowed(m, p.groupName))
  const label = current ? (current.ok ? (window.popT("admin:innerTestPassed")) : (window.popT("admin:innerTestFailed"))) + (current.ok && /^调了 [A-Za-z_][A-Za-z0-9_]*$/.test(current.why) ? window.popT("admin:probeCalledTool",{tool:current.why.slice(3)}) : current.why)
    : pending ? (window.popT("admin:innerTestAfterSaving")) : listed ? (window.popT("admin:innerListedTestNeeded"))
    : agentData.modelsError ? (window.popT("admin:innerCatalogIncomplete")) : (window.popT("admin:innerModelNotListed"))
  const options = [['responses','Responses API'],['chat','Chat Completions'],['anthropic','Anthropic Messages'],['gemini','Gemini generateContent']]
  return '<div class="ag-check"><span class="ag-check-msg' + (current && !current.ok ? ' ag-bad' : '') + '" role="status">' + esc(label) + '</span><div class="ag-check-actions">' +
    (agentData.channel === 'popxtv' ? ("<span>" + (window.popH?window.popH("workflow:sourceResponses"):"源站 Responses API") + "</span>") : '<select aria-label="' + esc(p.name) + (window.popT("admin:innerTestEndpoint") + "\" onchange=\"agProtocol(&quot;") + esc(p.id) + '&quot;,this.value)"' + (agBusy ? ' disabled' : '') + '>' + options.map(o => '<option value="' + o[0] + '"' + (wire === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>') +
    '<button class="ag-go" onclick="agTest(&quot;' + esc(p.id) + '&quot;)"' + (agBusy || pending ? ' disabled' : '') + ((" title=\"" + window.popT("admin:innerPaidTestHint") + "\">") + (window.popH?window.popH("workflow:testAssistant"):"测试助手") + "</button></div></div>")
}
window.agProtocol = (id, wire) => { if (!agBusy) { agProtocols[id] = wire;renderMembers() } }
window.agRefreshModels = async () => {
  if (agBusy) return
  agBusy = true;renderMembers()
  try {
    const r = await api('/admin/agents?refresh=1')
    for (const k of ['models','groups','modelsError','channel']) agentData[k] = r[k]
    // 刷新失败标签不覆盖管理员尚未保存的草稿。
    if (r.personas) for (const p of agentData.personas || []) { const saved = r.personas.find(a => a.id === p.id);if (saved) p.testFailures = saved.testFailures || [] }
    agMsg = window.popT("admin:probeRefreshed");agBad = false
  } catch (e) { agMsg = e.message;agBad = true }
  agBusy = false;renderMembers()
}
window.agTest = async (id) => {
  if (agBusy || agConfirming) return
  const p = agDraft.find(p => p.id === id), was = (agentData.personas || []).find(p => p.id === id)
  if (!p || !was || agentData.fromEnv || p.model !== was.model || p.groupName !== was.groupName) { toast(((window.popT?window.popT("workflow:saveAssistantFirst"):"请先保存这位助手的配置")), 'bad');return }
  const wire = agentData.channel === 'popxtv' ? 'responses' : agProtocols[id] || p.wire || 'responses'
  const model = p.model, groupName = p.groupName, channel = agentData.channel
  let confirmed = false
  agConfirming = true
  try {
    confirmed = await adminConfirm({title:((window.popT?window.popT("workflow:confirmAssistantTest"):"确认测试助手")),description:window.popT("admin:probeDescription"),cost:window.popT("admin:probeCost"),
      details:[[window.popT("admin:probeAssistant"),p.name],[window.popT("admin:probeModel"),model,true],[window.popT("admin:probeEndpoint"),({responses:'Responses API',chat:'Chat Completions',anthropic:'Anthropic Messages',gemini:'Gemini generateContent'})[wire] || wire]],
      note:window.popT("admin:probeNote"),confirmLabel:window.popT("admin:probeConfirm")})
  } finally { agConfirming = false }
  if (!confirmed || agBusy) return
  const current = agDraft.find(a => a.id === id), saved = (agentData.personas || []).find(a => a.id === id)
  if (!current || !saved || agentData.fromEnv || current.model !== model || current.groupName !== groupName || saved.model !== model || saved.groupName !== groupName || agentData.channel !== channel || agTestWire(current) !== wire) { toast(((window.popT?window.popT("workflow:assistantChanged"):"助手配置已变化，请重新确认后再测试")), 'bad');return }
  agBusy = true;agMsg = window.popT("admin:probeRunning",{name:p.name});agBad = false;renderMembers()
  try {
    const r = await api('/admin/agents/probe', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id,wire,confirmPaid:true})})
    agTests[id] = r
    if (r.personas) {
      agentData.personas = r.personas
      if (r.ok) for (const draft of agDraft) { const saved = r.personas.find(a => a.id === draft.id && a.model === draft.model && a.groupName === draft.groupName);if (saved) draft.wire = saved.wire }
    }
    for (const m of agentData.models || []) if (m.id === r.model && r.testFailures) m.testFailures = (m.testFailures || []).filter(f => f.groupName !== r.groupName).concat(r.testFailures)
    agMsg = r.ok ? window.popT("admin:probePassedNotice") : window.popT("admin:probeFailedNotice")
    agBad = !r.ok
  } catch (e) {
    agTests[id] = {ok:false,id,model:p.model,groupName:p.groupName,wire,why:e.message}
    agMsg = window.popT("admin:probeUnconfirmed");agBad = true
  }
  agBusy = false;renderMembers()
}

/* 500000 → 500K；1310720 → 1.3M。挑底座时右边那一列就靠它，短到能塞进一行 */
function agWinTxt(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(0).replace(/\.0$/, '') + 'M'
  if (n >= 1000) return Math.round(n / 1000) + 'K'
  return String(n)
}

/* 出处要写在数旁边：同一个 500K，是中转标的还是第三方表抄的，可信度不一样。
   这五档的定义在 gateway/llm.ts 的 resolveWindow，改那儿要回来改这儿 */
var AG_WIN_FROM = {
  relay: window.popT('admin:innerWindowRelay'), env: window.popT('admin:innerWindowEnv'), spec: window.popT('admin:innerWindowSpec'), gear: window.popT('admin:innerWindowGear'), public: window.popT('admin:innerWindowPublic'),
}

/* 压缩以当前模型有效窗口的 60% 为目标，小窗口保留回答及工具结果的余量。 */
var AG_COMPACT_WHY = {
  ratio: window.popT('admin:innerCompactRatio'), headroom: window.popT('admin:innerCompactHeadroom'),
}

function agPop(i) {
  return '<div class="ag-pop">' +
    ("<input class=\"ag-q\" id=\"agQ\" placeholder=\"" + window.popT("admin:innerSearchModel") + "\"") +
    ' value="' + esc(agQ) + '" oninput="agFilter(this.value)" onkeydown="agKey(event,this,' + i + ')">' +
    '<div class="ag-pls" id="agPls">' + agOpts(i) + '</div></div>'
}

/* 一次最多画 120 行：四百来行全铺出来，滚三屏也找不着，搜一下比滚快 */
function agOpts(i) {
  const q = agQ.trim().toLowerCase()
  const groupName = agDraft[i].groupName
  const taken = agDraft.filter((_, n) => n !== i && agDraft[n].groupName === groupName).map((a) => a.model)
  const hit = (agentData.models || []).filter((m) =>
    agModelAllowed(m, groupName) && (!q || m.id.toLowerCase().indexOf(q) >= 0))
  /* 默认只列各家还在更新的那一两代。中转那四百来行里绝大多数是同一族的旧版本
     （qwen 一族就四十来个），铺出来全是噪音。旧的没删，压在末尾那一行后面，点一下全出来 */
  const all = agAll ? hit : hit.filter((m) => m.fresh)
  const old = hit.length - all.length
  if (!all.length && !old) return '<div class="ag-none">' + (agentData.modelsError ? (window.popT("admin:innerIncompleteRefresh")) : (window.popT("admin:innerNoModel"))) + '</div>'
  const list = all.slice(0, 120)
  return list.map((m) => {
    const used = taken.indexOf(m.id) >= 0
    return '<button class="ag-o' + (m.id === agDraft[i].model ? ' on' : '') + '"' +
      (used
        ? (" disabled title=\"" + (window.popH?window.popH("workflow:modelUsedInGroup"):"这个分组里另一位助手已经在用该模型") + "\"")
        : ' onclick="agSet(' + i + ',&quot;' + esc(m.id) + '&quot;)"') +
      '><span class="ag-oi">' + esc(m.id) + '</span>' + agFailureBadge(agFailure(m.id, groupName, agTestWire(agDraft[i]))) +
      '<span class="ag-or">' + (m.window ? agWinTxt(m.window) + ' · ' : '') +
      (m.ratio == null ? (window.popT("admin:innerUnknownQuote")) : '×' + agNum(m.ratio)) + '</span></button>'
  }).join('') +
    (all.length > list.length
      ? ("<div class=\"ag-none\">" + window.popT("admin:innerMoreModels")) + (all.length - list.length) + (window.popT("admin:innerModelsSearchRemainder") + "</div>")
      : '') +
    (old ? ("<button class=\"ag-old\" onclick=\"agMore()\">" + window.popT("admin:innerMoreModels")) + old + (window.popT("admin:innerOldModels") + "</button>") : '')
}

window.agMore = () => {
  agAll = true
  const el = $('#agPls')
  if (el && agOpen >= 0) el.innerHTML = agOpts(agOpen)
}

/* 搜的时候**只重画列表**：整屏重画会把光标从搜框里弹出去，打第二个字就得再点一次 */
window.agFilter = (v) => {
  agQ = v
  const el = $('#agPls')
  if (el && agOpen >= 0) el.innerHTML = agOpts(agOpen)
}

window.agPick = (i) => {
  agOpen = agOpen === i ? -1 : i
  agGroupOpen = -1
  agQ = ''
  agAll = false
  renderMembers()
  const q = $('#agQ')
  if (q) q.focus()
}

window.agSet = (i, id) => {
  if (agBusy || !(agentData.models || []).some(m => m.id === id && agModelAllowed(m, agDraft[i].groupName))) return
  if (agDraft[i].model === id) {
    agOpen = -1
    agQ = ''
    renderMembers()
    return
  }
  agDraft[i].model = id
  agDraft[i].wire = ''
  agOpen = -1
  agGroupOpen = -1
  agQ = ''
  agClearNotice()
  renderMembers()
}

function agModelAllowed(m, groupName) {
  return (agentData.groups || []).some(g => g.name === groupName && g.configured) && (m.groups || []).indexOf(groupName) >= 0
}

function agClearNotice() {
  agMsg = ''
  agBad = false
}

window.agGroupPick = (i) => {
  agGroupOpen = agGroupOpen === i ? -1 : i
  agOpen = -1
  agQ = ''
  renderMembers()
}

window.agGroup = (i, groupName) => {
  if (agBusy || !(agentData.groups || []).some(g => g.name === groupName && g.configured)) return
  const p = agDraft[i]
  if (p.groupName === groupName) {
    agGroupOpen = -1
    renderMembers()
    return
  }
  p.groupName = groupName
  p.wire = ''
  const current = (agentData.models || []).find((m) => m.id === p.model)
  const duplicated = agDraft.some((a, n) => n !== i && a.groupName === groupName && a.model === p.model)
  if (!current || !agModelAllowed(current, groupName) || duplicated) {
    p.model = ''
  }
  agGroupOpen = -1
  agOpen = p.model ? -1 : i
  agQ = ''
  agClearNotice()
  renderMembers()
}

window.agAdd = () => {
  if (!agDraft || agDraft.length >= 12) return
  const groups = (agentData.groups || []).filter((g) => g.configured)
  const preferred = groups.find((g) => g.name === agentData.defaultGroup) || groups[0]
  if (!preferred) { toast(((window.popT?window.popT("workflow:noGroupTokens"):"没有配置任何可用分组令牌")), 'bad'); return }
  let n = agDraft.length + 1
  while (agDraft.some((a) => a.name === '新助手 ' + n)) n++
  const id = self.crypto && crypto.randomUUID
    ? crypto.randomUUID()
    : 'agent-' + Date.now() + '-' + Math.random().toString(36).slice(2)
  agDraft.push({ id, name: '新助手 ' + n, groupName: preferred.name, model: '', wire: '' })
  agOpen = agDraft.length - 1
  agGroupOpen = -1
  agQ = ''
  agClearNotice()
  renderMembers()
}

window.agDrop = (i) => {
  if (!agDraft || agDraft.length <= 1 || agBusy) return
  agDraft.splice(i, 1)
  agOpen = -1
  agGroupOpen = -1
  agQ = ''
  agClearNotice()
  renderMembers()
}

window.agName = (el, i) => {
  const v = el.textContent.trim()
  if (!v) { el.textContent = agDraft[i].name; return }   // 空名字不受理，退回去
  agDraft[i].name = v
  renderMembers()
}
window.agMarkFocus = (el) => { el.dataset.was = el.textContent.trim() }
window.agMarkSave = (el, i, field) => {
  const v = el.textContent.trim().slice(0, 8)
  if (v === (el.dataset.was || '')) return
  agDraft[i][field] = v
  el.dataset.was = v
  agMsg = '标记已修改，点击保存后生效'; agBad = false
  renderMembers()
}
window.agCertify = (i, on) => {
  if (!(me && me.admin && me.admin.super)) return
  agDraft[i].certified = Boolean(on)
  agMsg = '认证设置已修改，点击保存后生效'; agBad = false
  renderMembers()
}
/*
 * 头像编辑器：每位助手一颗球的造型、颜色、十三个时机各播哪个形态（用户 2026-09-23 要「用 bloub 的配置方式进助手页」）。
 * 格子照 bloub 定制器：造型 / 形态 / 表情都是**静帧**（Mascot 的 frozenAt，停在那个形态最好认的一刻，不起动画循环），
 * 颜色是一排圆钮 + 自定义取色器。时机那段是我们自己的 —— bloub 只有一颗球，没有 Agent 在干什么这回事。
 * 左边那颗是活的：点哪个格子它就把那个形态完整播一遍（时长取 max(duration, minDuration)）。
 * 改动只写进 agDraft，跟名字、模型一样要点保存；存的是**跟默认不一样的那几项**（mascotConfig 补回默认）。
 */
let amI = -1, amCfg = null, amSel = '', amPrev = null, amTimer = 0
/* 两页：外观（造型 + 颜色）/ 状态动画。用户 2026-09-23 第一版在一页里没找到「每个状态选动画」，分开放 */
let amTab = 'look'
const AM_INK = '#f7f7f7'
/* 球的「纸」色要跟格子底一样（眼睛是在纸上挖的洞），跟着亮 / 暗主题走 */
const amPaper = () => (getComputedStyle(document.documentElement).getPropertyValue('--c212121').trim() || '#212121')
const amInk = () => (agDraft && agDraft[amI] && agDraft[amI].color) || AM_INK
function amStore() {
  const P = window.PopMascot, def = P.mascotConfig('')
  const out = {}, moods = {}
  if (amCfg.shape !== def.shape) out.shape = amCfg.shape
  for (const t of P.MASCOT_TRIGGERS) {
    const a = amCfg.moods[t.id], d = def.moods[t.id]
    if (a.state !== d.state || a.expr !== d.expr) moods[t.id] = t.face ? { state: a.state, expr: a.expr } : { state: a.state }
  }
  if (Object.keys(moods).length) out.moods = moods
  agDraft[amI].mascot = Object.keys(out).length ? JSON.stringify(out) : ''
  agMsg = '头像已修改，点击保存后生效'; agBad = false
  renderMembers()
}
/* 预览：播一遍这个时机配的形态，换上它的表情，播完回待机 */
function amShow(m) {
  if (!amPrev) return
  const idle = amCfg.moods.idle
  clearTimeout(amTimer)
  amPrev.setExpression(m.expr || idle.expr || 'neutre')
  amPrev.play(m.state, idle.state)
  const info = window.PopMascot.MASCOT_STATE_INFO[m.state]
  if (m !== idle) amTimer = setTimeout(() => { if (amPrev) amPrev.setExpression(idle.expr || 'neutre') }, Math.max(1600, Math.max(info.duration, info.minDuration) * 1000))
}
function amDraw() {
  const main = document.getElementById('amMain')
  if (!main || !agDraft || !agDraft[amI]) return
  const P = window.PopMascot, L = P.MASCOT_LABELS, c = agDraft[amI].color || ''
  const t = P.MASCOT_TRIGGERS.find((x) => x.id === amSel) || null, cur = t ? amCfg.moods[amSel] : null
  const sec = (title, body) => '<div class="am-sec"><div class="am-h">' + title + '</div>' + body + '</div>'
  const cell = (on, click, face, label) => '<button class="am-c' + (on ? ' on' : '') + '" onclick="' + click + '"><span class="am-f" data-am="' + face + '"></span><span>' + label + '</span></button>'
  const shapes = '<div class="am-g">' + P.MASCOT_SHAPES.map((id) => cell(amCfg.shape === id, 'amShape(\'' + id + '\')', 'shape:' + id, L.shapes[id])).join('') + '</div>'
  const custom = c && !P.MASCOT_COLORS.some((k) => k.hex === c)
  const colors = '<div class="am-cl">' +
    '<button class="am-sw' + (!c ? ' on' : '') + '" style="--am-c:' + AM_INK + ("\" title=\"" + (window.popH?window.popH("workbench:default"):"默认") + "\" onclick=\"amColor('')\"></button>") +
    P.MASCOT_COLORS.map((k) => '<button class="am-sw' + (c === k.hex ? ' on' : '') + '" style="--am-c:' + k.hex + '" title="' + L.colors[k.id] + '" onclick="amColor(\'' + k.hex + '\')"></button>').join('') +
    '<label class="am-sw' + (custom ? ' on' : '') + '" style="--am-c:' + esc(custom ? c : '#3a3a3a') + ("\" title=\"" + (window.popH?window.popH("workbench:custom"):"自定义") + "\"><b>+</b>") +
    '<input type="color" value="' + esc(c || AM_INK) + '" oninput="amInkLive(this.value)" onchange="amColor(this.value)"></label></div>'
  /* 选中那一行的挑选器，就地展开在那一行下面 */
  const picker = () => {
    const states = '<div class="am-g">' + P.MASCOT_STATES.map((id) => cell(cur.state === id, 'amState(\'' + id + '\')', 'state:' + id, L.states[id])).join('') + '</div>'
    const exprs = t.face ? sec('表情', '<div class="am-g">' + P.MASCOT_EXPRESSIONS.map((id) => cell(cur.expr === id, 'amExpr(\'' + id + '\')', 'expr:' + id, L.expressions[id])).join('') + '</div>') : ''
    return '<div class="am-pk">' + sec('动画', states) + exprs + '</div>'
  }
  const rows = P.MASCOT_TRIGGERS.map((x) => {
    const m = amCfg.moods[x.id], on = x.id === amSel
    return '<button class="am-r' + (on ? ' on' : '') + '" onclick="amPick(\'' + x.id + '\')">' +
      '<span class="am-f" data-am="mood:' + x.id + '" data-px="34"></span>' +
      '<span class="am-rt"><span class="am-rl">' + x.label + '</span><span class="am-rh">' + x.hint + '</span></span>' +
      '<span class="am-rv">' + L.states[m.state] + (x.face && m.expr ? ' · ' + L.expressions[m.expr] : '') + '</span>' +
      '<span class="am-ch">' + (on ? '收起' : '更改') + '</span></button>' + (on ? picker() : '')
  }).join('')
  const tabs = '<div class="am-tabs">' +
    '<button class="am-tb' + (amTab === 'look' ? ' on' : '') + ("\" onclick=\"amTabSet('look')\">" + (window.popH?window.popH("workflow:appearanceSettings"):"外观") + "</button>") +
    '<button class="am-tb' + (amTab === 'mood' ? ' on' : '') + '" onclick="amTabSet(\'mood\')">状态动画 · ' + P.MASCOT_TRIGGERS.length + '</button></div>'
  const top = main.scrollTop
  main.innerHTML = tabs + (amTab === 'look' ? sec('造型', shapes) + sec('颜色', colors)
    : ("<div class=\"am-note\">" + (window.popH?window.popH("workflow:agentAnimationHelp"):"Agent 在不同状态下，这颗球播哪个动画") + "</div><div class=\"am-list\">") + rows + '</div>')
  main.scrollTop = top
  const ink = amInk()
  main.querySelectorAll('[data-am]').forEach((el) => {
    const [k, v] = el.dataset.am.split(':')
    const m = k === 'mood' ? amCfg.moods[v] : null
    const o = k === 'shape' ? { shape: v, frozenAt: 1 }
      : k === 'state' ? { state: v, frozenAt: P.MASCOT_POSES[v], expression: t && t.face ? cur.expr : 'neutre' }
      : k === 'expr' ? { state: cur.state, expression: v, frozenAt: P.MASCOT_POSES[cur.state] }
      : { state: m.state, expression: m.expr || 'neutre', frozenAt: P.MASCOT_POSES[m.state] }
    new P.Mascot(Object.assign({ size: Number(el.dataset.px) || 52, ink, paper: amPaper(), shape: amCfg.shape }, o)).mount(el)
  })
}
const amKey = (e) => { if (e.key === 'Escape') window.amClose() }
window.agFace = (i) => {
  const P = window.PopMascot
  if (!P || !agDraft || !agDraft[i]) return
  amI = i; amCfg = P.mascotConfig(agDraft[i].mascot || ''); amSel = ''; amTab = 'look'
  let box = document.getElementById('agMs')
  if (!box) {
    box = document.createElement('div'); box.id = 'agMs'
    box.addEventListener('pointerdown', (e) => { if (e.target === box) window.amClose() })
    document.body.appendChild(box)
  }
  box.innerHTML = '<div class="am-dlg" role="dialog" aria-label="头像">' +
    '<div class="am-hd"><span class="am-t">' + esc(agDraft[i].name) + (" · 头像</span><button class=\"am-x\" onclick=\"amClose()\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">×</button></div>") +
    '<div class="am-bd"><div class="am-pv" id="amPv"></div><div class="am-main" id="amMain"></div></div>' +
    ("<div class=\"am-ft\"><button class=\"am-rs\" onclick=\"amReset()\">" + (window.popH?window.popH("workflow:restoreDefaults"):"恢复默认") + "</button><button class=\"am-ok\" onclick=\"amClose()\">" + (window.popH?window.popH("workflow:complete"):"完成") + "</button></div></div>")
  box.classList.add('on')
  if (amPrev) amPrev.destroy()
  const idle = amCfg.moods.idle
  amPrev = new P.Mascot({ size: 150, ink: amInk(), paper: amPaper(), shape: amCfg.shape, state: idle.state, expression: idle.expr || 'neutre', follow: true })
  amPrev.mount(document.getElementById('amPv'))
  amDraw()
  document.addEventListener('keydown', amKey)
}
window.amClose = () => {
  const box = document.getElementById('agMs')
  if (box) { box.classList.remove('on'); box.innerHTML = '' }
  clearTimeout(amTimer)
  if (amPrev) { amPrev.destroy(); amPrev = null }
  document.removeEventListener('keydown', amKey)
}
window.amShape = (id) => { amCfg.shape = id; amPrev.setShape(id); amStore(); amDraw() }
/* 取色器给的一定是 #rrggbb；跟默认色一样就存空（= 没配），免得默认色以后一换，老记录还钉着旧值 */
window.amColor = (hex) => {
  const v = String(hex || '').toLowerCase()
  agDraft[amI].color = v === AM_INK ? '' : v
  amPrev.setInk(v || AM_INK); amStore(); amDraw()
}
/* 拖取色器的过程中只换预览，不重画格子（重画会把正开着的取色器拆掉） */
window.amInkLive = (hex) => { if (amPrev) amPrev.setInk(hex) }
window.amTabSet = (t) => { amTab = t; const m = document.getElementById('amMain'); if (m) m.scrollTop = 0; amDraw() }
window.amPick = (id) => { amSel = amSel === id ? '' : id; if (amSel) amShow(amCfg.moods[id]); amDraw() }
window.amState = (id) => { amCfg.moods[amSel].state = id; amShow(amCfg.moods[amSel]); amStore(); amDraw() }
window.amExpr = (id) => { amCfg.moods[amSel].expr = id; amShow(amCfg.moods[amSel]); amStore(); amDraw() }
window.amReset = () => {
  amCfg = window.PopMascot.mascotConfig('')
  agDraft[amI].color = ''
  amPrev.setShape(amCfg.shape); amPrev.setInk(AM_INK); amShow(amCfg.moods.idle)
  amStore(); amDraw()
}

window.agKey = (e, el, i) => {
  if (imeKey(e)) return
  if (e.key === 'Escape') {
    if (agOpen === i || agGroupOpen === i) {
      agOpen = -1; agGroupOpen = -1; agQ = ''; renderMembers(); return
    }
    if (el.isContentEditable) {
      el.textContent = agDraft[i].name
      el.blur()
    }
    return
  }
  if (e.key === 'Enter' && el.isContentEditable) { e.preventDefault(); el.blur() }
}

/* 下拉只依附触发件；点到两只浮层之外就收起，避免整屏留下一个无主菜单。 */
document.addEventListener('pointerdown', (e) => {
  if (agOpen < 0 && agGroupOpen < 0) return
  if (e.target.closest('.ag-pop,.ag-pk,.ag-gpop,.ag-gr')) return
  agOpen = -1
  agGroupOpen = -1
  agQ = ''
  renderMembers()
})

/** 保存配置与真实测试分开；目录校验失败时保留编辑中的草稿。 */
window.agSave = async () => {
  if (agBusy || !agDirty()) return
  if (!agValid()) { toast(((window.popT?window.popT("workflow:assistantModelRequired"):"请先给每位助手选择模型")), 'bad'); return }
  agBusy = true
  agMsg = ''
  agBad = false
  renderMembers()
  try {
    const r = await api('/admin/agents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ personas: agDraft }),
    })
    agentData = Object.assign({}, agentData, r)
    agDraft = r.personas.map((p) => ({
      id: p.id, name: p.name, groupName: p.groupName, model: p.model, wire: p.wire || '',
      badge: p.badge || '', tag: p.tag || '', certified: Boolean(p.certified), color: p.color || '', mascot: p.mascot || '',
    }))
    agMsg = '配置已保存，未调用模型；可单独测试每位助手，测试可能计费'
    agBad = false
    toast(((window.popT?window.popT("workflow:saved"):"存好了")), 'ok')
  } catch (err) {
    // 具体配置错误持续展示，不只显示一次 toast。
    agMsg = err.message
    agBad = true
    toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, 'bad')
  }
  agBusy = false
  renderMembers()
}


/**
 * 成员这一屏的八栏（「操作」那栏只有一颗「查看工程」，10-12 工程拆成单独页签后撤了）。**一份定义同时管四件事**：表头写什么、卡上那一格画什么、
 * 按这栏排序时比的是哪个数、这栏多宽。分开写过一版，加一栏要改四处，必漏。
 *
 * w 那一栏里的 minmax 下限是这一栏内容的实际最窄宽度（"最后一次花钱" 是 "12 小时前 · 定妆照"），
 * 原来九栏下限加上八道缝和左右内边距是 1038px，撤掉一栏只会更窄，塞得进 .mb-col 那 1180 —— 所以不会横向挤出滚动条。
 * v 拿来排序：字符串走 localeCompare('zh')，别的都当数。
 * 「自有点数」的余额记成 -1 —— 它不是 0 点，是「这一栏对他不适用」，排在最底下比混在 0 里强。
 */
/* 成员页管人（2026-10-13 用户拍板）：身份 / 接入 / 付费 / 贡献（毛利）/ 活跃 / 提醒。
   每一格只占一行，细节放 title（指上去看）—— 原来名字、余额、中转那几格常常折成两三行，一屏看不了几个人。 */
const MB_COLS = [
  { k: 'usr', t: '成员', w: 'minmax(170px,1.6fr)', v: (u) => u.remark || u.name || '' },
  { k: 'acc', t: '接入', w: 'minmax(116px,1.1fr)', v: (u) => mbAccAt(u) },
  { k: 'bal', t: '历史余额', w: 'minmax(88px,.85fr)', v: (u) => (u.billing === 'popx' ? -1 : u.credits || 0) },
  { k: 'paid', t: '累计付款', w: 'minmax(84px,.85fr)', v: (u) => (u.profit && u.profit.paid) || 0 },
  { k: 'gross', t: '毛利', w: 'minmax(88px,.9fr)', v: (u) => (u.profit ? u.profit.gross : 0) },
  { k: 'today', t: '今天', w: 'minmax(60px,.6fr)', v: (u) => u.today || 0 },
  { k: 'act', t: '最后活动', w: 'minmax(92px,.9fr)', v: (u) => u.activeAt || 0 },
  { k: 'days', t: '近 7 天', w: 'minmax(56px,.55fr)', v: (u) => u.days7 || 0 },
  { k: 'films', t: '片', w: 'minmax(40px,.4fr)', v: (u) => u.films || 0 },
  { k: 'warn', t: '提醒', w: 'minmax(116px,1.2fr)', v: (u) => mbScore(u) },
]

/**
 * 「有资产、没影片」要标出来。这不是异常，是手册的正常中间态 ——
 * 第 1 步建资产、出定妆照，第 2 步才建影片。但它是**最容易卡住**的那一步：
 * AI 按手册停下来等人过目，人可能根本没看到。标黄不是报警，是提醒你去问一句。
 */
const mbStuck = (u) => u.films === 0 && u.assets > 0

/* 提醒的门槛。都是一眼说得清的数，指上去的 title 写着为什么亮 */
const MB_LOW = 100, MB_FAIL = 0.3, MB_FAIL_MIN = 5, MB_LOSS = 10
const mbYuan = (v) => v == null ? '未知' : '¥' + Number(v).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN', { maximumFractionDigits: 2 })
/** 接入：新方式是连进来的 AI（一个 AI 一条授权）；旧令牌只当后备显示 */
const mbAccAt = (u) => (u.access && u.access.grants ? (u.access.lastUsedAt || 1) : 0)
function mbWarn(u) {
  const w = []
  if (u.tasks7 >= MB_FAIL_MIN && u.failed7 / u.tasks7 >= MB_FAIL) w.push({ s: 2, t: '失败 ' + Math.round(u.failed7 / u.tasks7 * 100) + '%', d: '近 7 天下了 ' + u.tasks7 + ' 单，失败 ' + u.failed7 + ' 单' })
  /* 倒贴：累计亏过 ¥10 才提醒（几分钱的负数是噪音）；所有者自己用的是内部成本，不提醒他自己 */
  if (u.role !== 'owner' && u.profit && -u.profit.gross >= MB_LOSS) w.push({ s: 1, t: '倒贴 ' + mbYuan(-u.profit.gross), d: '累计收入 ' + mbYuan(u.profit.revenue) + '，成本 ' + mbYuan(u.profit.cost) })
  if (mbStuck(u)) w.push({ s: 0, t: '还没建片', d: '有资产、没影片：可能停在定妆照那一步等人过目' })
  return w
}
/* 按 10 的幂加：重的一档永远压过轻的几档（一个「到日限」排在「失败多 + 余额不足」前面） */
const mbScore = (u) => mbWarn(u).reduce((n, x) => n + Math.pow(10, x.s), 0)
/** 名字那格的 title：昵称 / 账号名 / 备注 / 账号 id，有几样写几样 */
const mbNames = (u) => [u.nickname ? '昵称：' + u.nickname : '', '账号名：' + (u.accountName || u.username || u.sub), u.remark ? '备注：' + u.remark : '', u.username && u.username !== u.accountName ? '登录名：' + u.username : ''].filter(Boolean).join('\n')
/** 名字后面那几颗组色点（指上去写组名）。分组只为工程管理用，这里只做标识 */
function mbGroupDots(sub) {
  const gs = (groupList || []).filter((g) => (g.members || []).includes(sub))
  if (!gs.length) return ''
  return '<span class="mb-gds" title="分组：' + esc(gs.map((g) => g.name).join('、')) + '">' +
    gs.slice(0, 3).map((g) => '<i style="background:' + pmColor(g.color) + '"></i>').join('') + '</span>'
}

/** 每一格画什么。键跟 MB_COLS 一一对应；**全部单行**，多的放 title */
const MB_CELL = {
  usr: (u) => '<span class="mb-identity">' + (u.picture ? '<img src="' + esc(u.picture) + '" alt="">' : '') +
    /* 三个名字（10-13）：显示名是昵称优先；设了昵称的，后面跟一截灰的原账号名；备注再往后。指到名字上三样都写 */
    '<button class="mb-nm" title="' + esc(mbNames(u)) + '" onclick="openMemberLlm(\'' + esc(u.sub) + '\')">' + esc(u.name || u.username || u.sub) + '</button>' +
    (u.nickname && u.accountName && u.accountName !== u.nickname ? '<span class="mb-acct" title="PopX 账号名">' + esc(u.accountName) + '</span>' : '') +
    (u.role === 'owner' ? '<span class="star">★</span>' : '') +
    /* 备注名：管理员共用一份，用户本人看不到（2026-10-08）。跟在名字后面同一行，挤不下就省略号 */
    (u.remark
      ? '<button class="mb-rmk" title="备注名：' + esc(u.remark) + '（只有管理员看得到。点一下改，留空就删掉）" onclick="mbRemark(\'' + esc(u.sub) + '\')">' + esc(u.remark) + '</button>'
      : '<button class="mb-rmk add" title="写备注名（只有管理员看得到）" onclick="mbRemark(\'' + esc(u.sub) + '\')">✎</button>') +
    mbGroupDots(u.sub) + '</span>',
  acc: (u) => {
    const a = u.access || {}
    if (a.grants) return '<span title="连进来的 AI：' + esc(a.client) + (a.grants > 1 ? ' 等 ' + a.grants + ' 个' : '') + '">' +
      esc(a.grants > 1 ? a.grants + ' 个 AI' : (a.client || 'AI')) + '<span class="zero"> · ' + (a.lastUsedAt ? ago(a.lastUsedAt) : '没用过') + '</span></span>'
    if (u.token && u.token.lastUsedAt) return '<span class="zero" title="旧方式：技能文件里的令牌（10-12 起藏成旧方式）">旧令牌 · ' + ago(u.token.lastUsedAt) + '</span>'
    return ("<span class=\"zero\">" + (window.popH?window.popH("workflow:notConnectedShort"):"未接入") + "</span>")
  },
  bal: (u) => '<span title="仅保留历史记录，不影响当前模型调用">' + pts(u.credits) + (" " + (window.popH?window.popH("billing:pointsUnit"):"点") + "</span>"),
  paid: (u) => (u.profit && u.profit.paid > 0 ? mbYuan(u.profit.paid) : '<span class="zero">0</span>'),
  gross: (u) => {
    const p = u.profit
    if (p && p.cost == null) return ("<span class=\"zero\" title=\"部分渠道费用未知，不能计算毛利\">" + (window.popH?window.popH("workflow:unknown"):"未知") + "</span>")
    if (!p || !(p.revenue || p.cost)) return '<span class="zero">0</span>'
    return '<span title="收入 ' + mbYuan(p.revenue) + ' − 成本 ' + mbYuan(p.cost) + '（进货 ' + mbYuan(p.gateway + p.tools) + ' · 助手 ' + mbYuan(p.assistant) + ' · 手续费 ' + mbYuan(p.fee) + '）">' +
      (p.gross < 0 ? '−' + mbYuan(-p.gross) : mbYuan(p.gross)) + '</span>'
  },
  today: (u) => (u.today > 0 ? pts(u.today) + ' 点' : '<span class="zero">0</span>'),
  act: (u) => (u.activeAt ? ago(u.activeAt) : ("<span class=\"zero\">" + (window.popH?window.popH("workflow:unchanged"):"没动过") + "</span>")),
  days: (u) => (u.days7 > 0 ? u.days7 + ' 天' : '<span class="zero">0</span>'),
  films: (u) => '<span title="' + (u.assets || 0) + ' 资产 · ' + (u.films || 0) + ' 片">' + (u.films || '<span class="zero">0</span>') + '</span>',
  warn: (u) => {
    const w = mbWarn(u).sort((x, y) => y.s - x.s)
    if (!w.length) return '<span class="zero">—</span>'
    return '<span title="' + esc(w.map((x) => x.t + '：' + x.d).join('\n')) + '">' + w.slice(0, 2).map((x) => '<i class="mb-tag' + (x.s >= 2 ? ' hot' : '') + '">' + esc(x.t) + '</i>').join('') +
      (w.length > 2 ? '<i class="mb-tag">+' + (w.length - 2) + '</i>' : '') + '</span>'
  },
}

/*
 * 栏序 / 排序记在这台机器上，搜索词**不记** —— 前两件是「我习惯这么看」，
 * 搜索是「我这会儿在找谁」，下次进来还留着上次的关键词只会让人以为成员少了几个。
 */
let mbOrder = null, mbSortK = '', mbSortD = -1, mbQuery = '', mbBusy = false, mbSortOpen = false
try {
  const raw = JSON.parse(localStorage.getItem('popxtv.mb') || '{}')
  if (Array.isArray(raw.order)) mbOrder = raw.order
  if (raw.sort) { mbSortK = raw.sort; mbSortD = raw.dir < 0 ? -1 : 1 }
} catch (e) { /* 存坏了就用默认序，不值得为它拦住整屏 */ }

function mbSave() {
  try {
    localStorage.setItem('popxtv.mb', JSON.stringify({
      order: mbCols().map((c) => c.k), sort: mbSortK, dir: mbSortD,
    }))
  } catch (e) { /* 无痕模式写不进去，页面照跑 */ }
}

/** 当前栏序。存的是键名数组，这儿对回定义 —— 以后加/删一栏，旧的存档也不会把新栏弄丢 */
function mbCols() {
  if (!mbOrder) return MB_COLS.slice()
  const seen = mbOrder.map((k) => MB_COLS.find((c) => c.k === k)).filter(Boolean)
  return seen.concat(MB_COLS.filter((c) => !seen.includes(c)))
}

const mbGrid = () => mbCols().map((c) => c.w).join(' ')

function mbHead() {
  return mbCols().map((c) => '<div class="mb-h' + (mbSortK === c.k ? ' on' : '') + '" data-k="' + c.k +
    '" onpointerdown="mbGrab(event,this)" title="拖着换位置 · 点一下按这栏排">' + c.t +
    (mbSortK === c.k ? (mbSortD < 0 ? ' ↓' : ' ↑') : '') + '</div>').join('')
}

function mbRows() {
  const g = mbGrid(), cols = mbCols(), q = mbQuery.trim().toLowerCase()
  /* 搜索连 sub 一起搜：改过名的人认不出来，但所有者手里常常正好只有那串 id */
  let list = memberList.filter((u) => !q ||
    (u.name || '').toLowerCase().includes(q) || (u.sub || '').toLowerCase().includes(q) ||
    (u.remark || '').toLowerCase().includes(q) || (u.accountName || '').toLowerCase().includes(q) ||
    (u.username || '').toLowerCase().includes(q))
  /* 点了上面某个组的色片就只看那个组。筛的是行，不是选择 —— 选中的人筛走了还在 mbSel 里 */
  if (pmFilter) {
    const mem = ((groupList || []).find((x) => x.id === pmFilter) || {}).members || []
    list = list.filter((u) => mem.includes(u.sub))
  }
  const c = mbSortK && MB_COLS.find((x) => x.k === mbSortK)
  if (c) {
    list = list.slice().sort((a, b) => {
      const x = c.v(a), y = c.v(b)
      return (typeof x === 'string' ? x.localeCompare(String(y), 'zh') : x - y) * mbSortD
    })
  } else {
    /* 默认：需要处理的在前（到日限 > 失败多 > 余额不足 / 倒贴 > 还没建片），同档按最后活动 */
    list = list.slice().sort((a, b) => mbScore(b) - mbScore(a) || (b.activeAt || 0) - (a.activeAt || 0))
  }
  if (!list.length) {
    return '<div class="mb-none">' +
      (pmFilter ? '这个组里还没有人 —— 去掉筛选，框几个人加进来'
        : q ? '没有匹配「' + esc(mbQuery.trim()) + '」的账号' : '还没有成员') + '</div>'
  }
  return list.map((u) => '<div class="mb-r' + (mbSel.has(u.sub) ? ' pm-on' : '') +
    '" data-sub="' + esc(u.sub) + '" style="grid-template-columns:' + g + '">' +
    /* 格子的类名是 mb- 加栏键，**不能直接拿栏键当类名**：out 这个名字在这个文件的
       导出弹窗里已经有一条全局规则（本文件 .out{…border…}），套上去这一格就长成了
       一个输入框 —— 一眼看去像能在成员表里改产出。同一个坑这是第七回，
       前六回是 tb / tabs / au / fr / tp / bd */
    cols.map((x) => '<div class="mb-c mb-' + x.k + '">' + MB_CELL[x.k](u) + '</div>').join('') + '</div>').join('')
}

/**
 * 只重画表头和卡，**不碰上面那条搜索框** —— 整屏 innerHTML 重来会把焦点和光标位置一起冲掉，
 * 打第二个字就得重新点一次输入框。
 */
function mbPaint() {
  const hd = $('#mbHd'), ls = $('#mbLs')
  if (!hd || !ls) return
  hd.style.gridTemplateColumns = mbGrid()
  hd.innerHTML = mbHead()
  adminPatch(ls,mbRows())
  const sort = $('#mbSortCtl')
  if (sort) sort.innerHTML = mbSortHtml()
  const dir = $('#mbDir')
  if (dir) {
    dir.textContent = mbSortD < 0 ? '↓' : '↑'
    dir.disabled = !mbSortK
    dir.title = mbSortK ? (mbSortD < 0 ? ((window.popT?window.popT("workflow:sortDescending"):"大的在上，点一下反过来")) : ((window.popT?window.popT("workflow:sortAscending"):"小的在上，点一下反过来"))) : ((window.popT?window.popT("workflow:selectColumn"):"先选一栏"))
  }
}

window.mbSearch = (v) => { mbQuery = v; const ls = $('#mbLs'); if (ls) adminPatch(ls,mbRows()) }
/* 改备注名。服务端判「成员」页权限和管理范围；改完只重画这一张表，不重拉整份成员数据 */
window.mbRemark = async (sub) => {
  const u = (memberList || []).find((x) => x.sub === sub)
  if (!u) return
  const v = prompt('「' + (u.name || u.username || sub) + '」的备注名（只有管理员看得到，留空就删掉，最多 30 个字）', u.remark || '')
  if (v === null) return
  try {
    const r = await api('/members/' + encodeURIComponent(sub) + '/remark', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ remark: v }),
    })
    u.remark = r.remark
    const ls = $('#mbLs'); if (ls) adminPatch(ls, mbRows())
  } catch (err) { toast('备注没存上：' + err.message, 'bad') }
}

function mbSortHtml() {
  const col = MB_COLS.find((c) => c.k === mbSortK)
  const label = col ? '按' + col.t : '需要处理的在前'
  const row = (k, text) => '<button class="mb-sort-opt" onclick="mbSortPick(\'' + k + '\')">' +
    text + '<span class="mb-ok">' + (mbSortK === k ? '✓' : '') + '</span></button>'
  return '<button id="mbSortBtn" class="mb-sort-btn" aria-expanded="' + mbSortOpen +
    '" onclick="mbToggleSort()">' + label + '<span class="mb-chev">⌄</span></button>' +
    '<div id="mbSortPop" class="mb-sort-pop' + (mbSortOpen ? ' on' : '') + '">' +
    row('', '需要处理的在前') + MB_COLS.map((c) => row(c.k, '按' + c.t)).join('') + '</div>'
}

window.mbToggleSort = () => {
  mbSortOpen = !mbSortOpen
  const ctl = $('#mbSortCtl')
  if (ctl) adminPatch(ctl,mbSortHtml())
}

window.mbSortPick = (k) => { mbSortOpen = false; mbSortBy(k) }

/** 点表头 / 换下拉都走这儿。再点同一栏是掉个头，不是取消 —— 取消走下拉里的「默认顺序」 */
window.mbSortBy = (k) => {
  if (!k) { mbSortK = ''; mbSortD = -1 }
  else if (k === mbSortK) mbSortD = -mbSortD
  else { mbSortK = k; mbSortD = k === 'usr' ? 1 : -1 }   // 名字默认 A→Z，数默认大的在上
  mbSave()
  mbPaint()
}

window.mbDir = () => { if (mbSortK) { mbSortD = -mbSortD; mbSave(); mbPaint() } }

/**
 * 抓住一栏左右拖着换位置 —— 用户要的「每个栏目的位置要像模型那样可以改变位置」。
 *
 * 跟 mdlGrab 是同一套手感（4px 死区、让路的只写一次 transform 交给 CSS 补间、
 * 松手先强制回流再写落点、.2s 走完才重画），两处**唯一的实质差别是「一格多宽」**：
 * 模型卡每张一样高，读头两张的 offsetTop 差就够了；栏宽九个都不一样，
 * 所以让路的距离取**被抓那一栏自己的宽 + 一道缝**（它离开原位，中间那几栏正好补上这么多），
 * 而它自己的落点得把跨过去的那几栏宽度**逐栏加起来**，不能拿格数乘。
 *
 * 没走出死区就当点了一下 —— 拖和点共用同一颗表头，多一颗排序按钮反而更难找。
 */
window.mbGrab = (e, el) => {
  if (e.button !== 0 || mbBusy) return
  const cells = [...el.parentNode.children]
  const from = cells.indexOf(el)
  if (from < 0) return
  const rects = cells.map((c) => c.getBoundingClientRect())
  const gap = cells.length > 1 ? rects[1].left - rects[0].right : 0
  const span = rects[from].width + gap
  const mid = (n) => rects[n].left + rects[n].width / 2
  const x0 = e.clientX
  let to = from, moved = false
  e.preventDefault()
  el.setPointerCapture(e.pointerId)

  const move = (ev) => {
    const dx = ev.clientX - x0
    if (!moved) {
      if (Math.abs(dx) < 4) return
      moved = true
      el.classList.add('mb-drag')
    }
    el.style.transform = 'translateX(' + dx + 'px)'
    const cx = mid(from) + dx
    let k = from
    while (k > 0 && cx < mid(k - 1)) k--
    while (k < cells.length - 1 && cx > mid(k + 1)) k++
    if (k === to) return
    to = k
    cells.forEach((c, n) => {
      if (c === el) return
      const shift = (from < to && n > from && n <= to) ? -span
        : (from > to && n >= to && n < from) ? span : 0
      c.style.transform = shift ? 'translateX(' + shift + 'px)' : ''
    })
  }

  const up = () => {
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', up)
    el.removeEventListener('pointercancel', up)
    if (!moved) { el.style.transform = ''; mbSortBy(el.dataset.k); return }
    el.classList.remove('mb-drag')
    void el.offsetWidth                     // 强制回流：不然摘类和改 transform 合并成一帧，直接跳过去
    let dist = 0
    if (to > from) for (let n = from + 1; n <= to; n++) dist += rects[n].width + gap
    if (to < from) for (let n = to; n < from; n++) dist -= rects[n].width + gap
    el.style.transform = dist ? 'translateX(' + dist + 'px)' : ''
    if (to === from) return
    const cols = mbCols()
    cols.splice(to, 0, cols.splice(from, 1)[0])
    mbOrder = cols.map((c) => c.k)
    mbSave()
    mbBusy = true
    setTimeout(() => { mbBusy = false; mbPaint() }, 210)
  }

  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', up)
  el.addEventListener('pointercancel', up)
}

/* ══════════════════════════════════════════════════ 分组、框选、权限
 *
 * 三件事共用这一段状态。口径跟服务端一致（src/domain/perm.ts 是判据的唯一入口）：
 * 这里画出来的页签、按钮只是**不画**，拦是拦在路由上的 —— 前端藏起来的东西
 * 直接发请求照样 403，所以别把「藏了」当成「防住了」。
 */
let groupList = null, permData = null, pmFilter = '', pmEdit = '', pmForm = null, pmQuery = ''
let pmJoinOpen = false, pmNewColor = ''
let mbSel = new Set()

/** 分类色族；组色只负责区分类别，不借交互和告警色。 */
const PM_COLORS = ['#7b8fff', '#3bc7b8', '#a3e05a', '#f2a93a', '#ff8a7a', '#f06a9b', '#bfa5ff', '#c3cce0']

/**
 * 分组这几发要 PATCH / DELETE，而 post() 只会 POST。
 * 出错走 api 的异常（它 !ok 就 throw），这里统一转成一句 toast —— 后台不是花钱的地方，
 * 失败了让人看见原因、原样再点一次就行，不需要各自写一套回滚。
 */
const pmReq = (path, body, method) => api(path, body === undefined || body === null
  ? { method: method || 'POST' }
  : { method: method || 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

async function loadGroups() {
  groupList = await api('/admin/groups').catch(() => [])
  renderMembers()
}

async function loadPerms() {
  permData = await api('/admin/perms').catch(() => null)
  renderMembers()
}

/** 颜色只收六位十六进制，避免旧数据里的异常值钻进 style。空色走中性灰。 */
function pmColor(color) {
  return /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#a8a8a8'
}

function pmTint(color) {
  const c = pmColor(color)
  return '--pm-c:' + c + ';--pm-bg:' + c + '1a;--pm-bd:' + c + '33'
}

/** 一个人可以在多个组里：名单露出第一组的实色标签，其余用 +N 收住。 */
/** 分组筛选和批量操作占同一个固定坑位；选中时只换内容，不改变名单的 y 坐标。 */
function groupBar() {
  return '<div class="pm-stage" id="pmStage">' + pmToolbarHtml() + '</div>'
}

function pmToolbarHtml() {
  const gs = groupList || []
  let bar
  if (mbSel.size) {
    bar = selBarHtml()
  } else {
    const all = '<span class="pm-item' + (!pmFilter ? ' on' : '') + '">' +
      ("<button class=\"pm-g\" onclick=\"pmFilterBy('')\">" + (window.popH?window.popH("workbench:all"):"全部")) +
      '<span class="pm-n">' + memberList.length + '</span></button></span>'
    const chip = (g) => '<span class="pm-item' + (pmFilter === g.id ? ' on' : '') + '" style="' + pmTint(g.color) + '">' +
      '<button class="pm-g" onclick="pmFilterBy(\'' + g.id + '\')">' +
      '<i class="pm-dot" style="background:var(--pm-c)"></i>' + esc(g.name) +
      '<span class="pm-n">' + (g.members || []).length + '</span></button>' +
      '<button class="pm-more" onclick="pmOpenGroup(\'' + g.id + ("')\" title=\"" + (window.popH?window.popH("workflow:editGroup"):"编辑分组") + "\">···</button></span>")
    bar = '<div class="pm-bar">' + all + gs.map(chip).join('') +
      ("<button class=\"pm-new\" onclick=\"pmNewGroup()\">" + (window.popH?window.popH("workflow:addGroup"):"＋ 新建分组") + "</button></div>")
  }
  return bar + (pmEdit === '__new' ? newGroupPanel() : pmEdit ? groupPanel(pmEdit) : '')
}

function pmColorsHtml(active, action) {
  return PM_COLORS.map((c) => '<button class="pm-color' + (active === c ? ' on' : '') +
    '" data-color="' + c + '" style="' + pmTint(c) + '" onclick="' + action + '(\'' + c + '\')"' +
    ' title="' + c + '"></button>').join('')
}

function newGroupPanel() {
  const join = mbSel.size
  return ("<div class=\"pm-pop\" id=\"pmEditor\"><div class=\"pm-pop-head\">" + (window.popH?window.popH("workflow:newGroup"):"新建分组")) +
    ("<button onclick=\"pmCloseGroup()\" title=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">×</button></div>") +
    '<div class="pm-name-row"><input id="pmNewName" maxlength="40" placeholder="分组名称"' +
    ' onkeydown="if(event.key===\'Enter\'){event.preventDefault();pmCreateGroup()}">' +
    ("<button class=\"primary\" onclick=\"pmCreateGroup()\">" + (window.popH?window.popH("workflow:create"):"创建")) + (join ? '并加入 ' + join + ' 人' : '') + '</button></div>' +
    ("<div class=\"pm-color-title\">" + (window.popH?window.popH("workflow:groupColor"):"分组颜色") + "</div><div class=\"pm-colors\">") +
    pmColorsHtml(pmNewColor, 'pmChooseNewColor') + '</div></div>'
}

/** 改一个组：明确的 ··· 入口，不再把关键操作藏在双击里。 */
function groupPanel(id) {
  const g = (groupList || []).find((x) => x.id === id)
  if (!g) return ''
  return ("<div class=\"pm-pop\" id=\"pmEditor\"><div class=\"pm-pop-head\">" + (window.popH?window.popH("workflow:editGroup"):"编辑分组")) +
    ("<button onclick=\"pmCloseGroup()\" title=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">×</button></div>") +
    '<div class="pm-name-row"><input id="pmName" maxlength="40" value="' + esc(g.name) +
    '" placeholder="分组名称" onkeydown="if(event.key===\'Enter\'){event.preventDefault();pmRenameGroup(\'' + g.id + '\')}">' +
    '<button onclick="pmRenameGroup(\'' + g.id + ("')\">" + (window.popH?window.popH("workbench:save"):"保存") + "</button></div>") +
    '<div class="pm-color-title">分组颜色 · ' + (g.members || []).length + ' 人</div>' +
    '<div class="pm-colors">' + pmColorsHtml(g.color, 'pmEditColor') + '</div>' +
    ("<div class=\"pm-pop-foot\"><span class=\"pm-grow\">" + (window.popH?window.popH("workflow:groupColorHelp"):"颜色会显示在筛选项和成员名字旁") + "</span>") +
    (me && me.admin && me.admin.super
      ? '<button class="pm-danger" onclick="pmDeleteGroup(\'' + g.id + ("')\">" + (window.popH?window.popH("workflow:deleteGroup"):"删除分组") + "</button>") : '') +
    '</div></div>'
}

function selBarHtml() {
  const gs = groupList || []
  const rows = gs.length
    ? gs.map((g) => '<button class="pm-join-row" onclick="pmAddTo(\'' + g.id + '\')">' +
      '<i class="pm-dot" style="background:' + pmColor(g.color) + '"></i>' + esc(g.name) +
      '<span class="pm-n">' + (g.members || []).length + ' 人</span></button>').join('')
    : ("<div class=\"pm-n\" style=\"padding:8px\">" + (window.popH?window.popH("workflow:noGroups"):"还没有分组") + "</div>")
  return ("<div class=\"pm-sel\"><span>" + (window.popH?window.popH("workbench:selected"):"已选") + " <b>") + mbSel.size + '</b> 人</span>' +
    ("<div class=\"pm-join\"><button class=\"pm-sel-act\" onclick=\"pmToggleJoin()\">" + (window.popH?window.popH("workflow:joinGroup"):"加入分组⌄") + "</button>") +
    (pmJoinOpen ? '<div class="pm-join-pop">' + rows + '<div class="pm-join-cut"></div>' +
      ("<button class=\"pm-join-row\" onclick=\"pmNewGroup()\">" + (window.popH?window.popH("workflow:addGroup"):"＋ 新建分组") + "</button></div>") : '') + '</div>' +
    ("<button class=\"pm-sel-act\" onclick=\"pmNewGroup()\">" + (window.popH?window.popH("workflow:addGroup"):"＋ 新建分组") + "</button>") +
    (pmFilter ? ("<button class=\"pm-sel-act\" onclick=\"pmRemoveFrom()\">" + (window.popH?window.popH("workflow:leaveGroup"):"移出当前组") + "</button>") : '') +
    ("<button class=\"pm-sel-act pm-cancel\" onclick=\"pmClearSel()\">" + (window.popH?window.popH("workflow:cancelSelection"):"取消选择") + "</button></div>")
}

function pmPaintTools() {
  const stage = $('#pmStage')
  if (stage) stage.innerHTML = pmToolbarHtml()
}

function pmPaintSel() {
  pmEdit = ''
  pmJoinOpen = false
  const ls = $('#mbLs')
  if (ls) ls.querySelectorAll('.mb-r').forEach((r) => r.classList.toggle('pm-on', mbSel.has(r.dataset.sub)))
  pmPaintTools()
}

window.pmClearSel = () => { mbSel = new Set(); pmPaintSel() }
window.pmFilterBy = (id) => {
  pmFilter = id ? (pmFilter === id ? '' : id) : ''
  pmEdit = ''; pmJoinOpen = false; renderMembers()
}
window.pmOpenGroup = (id) => { pmEdit = pmEdit === id ? '' : id; pmJoinOpen = false; pmPaintTools() }
window.pmCloseGroup = () => { pmEdit = ''; pmJoinOpen = false; pmPaintTools() }
window.pmToggleJoin = () => { pmJoinOpen = !pmJoinOpen; pmEdit = ''; pmPaintTools() }

window.pmNewGroup = () => {
  pmEdit = '__new'
  pmJoinOpen = false
  pmNewColor = PM_COLORS[(groupList || []).length % PM_COLORS.length]
  pmPaintTools()
  setTimeout(() => { const el = $('#pmNewName'); if (el) el.focus() }, 0)
}

window.pmChooseNewColor = (color) => {
  pmNewColor = color
  const box = $('#pmEditor')
  if (box) box.querySelectorAll('.pm-color').forEach((el) => el.classList.toggle('on', el.dataset.color === color))
}

window.pmEditColor = (color) => { if (pmEdit && pmEdit !== '__new') window.pmSetColor(pmEdit, color) }

window.pmCreateGroup = async () => {
  const input = $('#pmNewName')
  const name = input && input.value.trim()
  if (!name) { if (input) input.focus(); return }
  const subs = [...mbSel]
  let g
  try {
    g = await pmReq('/admin/groups', { name, color: pmNewColor })
  } catch (err) { toast('建不了组：' + err.message); return }
  if (subs.length) {
    try {
      g = await pmReq('/admin/groups/' + g.id, { add: subs }, 'PATCH')
    } catch (err) {
      groupList = (groupList || []).concat([g])
      pmEdit = ''
      renderMembers()
      toast('组已建立，但成员没加进去：' + err.message)
      return
    }
  }
  groupList = (groupList || []).concat([g])
  mbSel = new Set()
  pmEdit = ''
  toast(subs.length ? '已创建「' + g.name + '」并加入 ' + subs.length + ' 人' : '已创建「' + g.name + '」')
  renderMembers()
}

window.pmAddTo = async (id) => {
  if (!id || !mbSel.size) return
  const subs = [...mbSel]
  pmJoinOpen = false
  pmPaintTools()
  try {
    const r = await pmReq('/admin/groups/' + id, { add: subs }, 'PATCH')
    groupList = (groupList || []).map((g) => (g.id === id ? r : g))
    mbSel = new Set()
    toast('已把 ' + subs.length + ' 个人加进「' + r.name + '」')
    renderMembers()
  } catch (err) { toast('加不进去：' + err.message) }
}

window.pmRemoveFrom = async () => {
  if (!pmFilter || !mbSel.size) return
  try {
    const r = await pmReq('/admin/groups/' + pmFilter, { remove: [...mbSel] }, 'PATCH')
    groupList = (groupList || []).map((g) => (g.id === pmFilter ? r : g))
    mbSel = new Set()
    renderMembers()
  } catch (err) { toast('移不出来：' + err.message) }
}

window.pmSetColor = async (id, color) => {
  try {
    const r = await pmReq('/admin/groups/' + id, { color }, 'PATCH')
    groupList = (groupList || []).map((g) => (g.id === id ? r : g))
    renderMembers()
  } catch (err) { toast('改不了颜色：' + err.message) }
}

window.pmRenameGroup = async (id) => {
  const v = $('#pmName')
  if (!v || !v.value.trim()) return
  try {
    const r = await pmReq('/admin/groups/' + id, { name: v.value.trim() }, 'PATCH')
    groupList = (groupList || []).map((g) => (g.id === id ? r : g))
    pmEdit = ''
    renderMembers()
  } catch (err) { toast('改不了名字：' + err.message) }
}

window.pmDeleteGroup = async (id) => {
  const g = (groupList || []).find((x) => x.id === id)
  if (!confirm('删掉「' + (g ? g.name : '这个组') + '」？组里的人一个都不会少，只是不再成组。只管这个组的管理员会当场变成谁都管不着。')) return
  try {
    await pmReq('/admin/groups/' + id, null, 'DELETE')
    groupList = (groupList || []).filter((x) => x.id !== id)
    if (pmFilter === id) pmFilter = ''
    pmEdit = ''
    renderMembers()
  } catch (err) { toast('删不掉：' + err.message) }
}

/* 页面级下拉都由自己画；点到浮层之外就收起，不留一张无主菜单。 */
document.addEventListener('pointerdown', (e) => {
  if (mbSortOpen && !e.target.closest('.mb-sort')) {
    mbSortOpen = false
    const ctl = $('#mbSortCtl')
    if (ctl) adminPatch(ctl,mbSortHtml())
  }
  if ((pmEdit || pmJoinOpen) && !e.target.closest('.pm-stage')) {
    pmEdit = ''
    pmJoinOpen = false
    pmPaintTools()
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || (!mbSortOpen && !pmEdit && !pmJoinOpen)) return
  mbSortOpen = false
  pmEdit = ''
  pmJoinOpen = false
  const ctl = $('#mbSortCtl')
  if (ctl) adminPatch(ctl,mbSortHtml())
  pmPaintTools()
})

/**
 * 框选。按下去拖出一个方框，框到哪几行就选哪几行；没拖动就是点了一下（切换那一行）。
 *
 * 按住 shift / ⌘ / ctrl 是在原有选择上加，不按就是重新选一批 ——
 * 跟画布上框选节点同一套手感，那边的人换到这边不用重新学。
 * 事件挂在容器上、只挂一次（dataset.pm 记着），每次重画名单不重复挂。
 */
function pmBind() {
  const ls = $('#mbLs')
  if (!ls || ls.dataset.pm) return
  ls.dataset.pm = '1'
  ls.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    // 行里那几颗按钮（看流水、看工程）自己有事干，别把点它当成选人
    if (e.target.closest('button,a,select,input')) return
    const row = e.target.closest('.mb-r')
    const x0 = e.clientX, y0 = e.clientY
    const base = e.shiftKey || e.metaKey || e.ctrlKey ? new Set(mbSel) : new Set()
    let band = null, moved = false
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 5) return
      moved = true
      if (!band) {
        band = document.createElement('div')
        band.className = 'pm-band'
        document.body.appendChild(band)
      }
      const l = Math.min(x0, ev.clientX), t = Math.min(y0, ev.clientY)
      const w = Math.abs(ev.clientX - x0), h = Math.abs(ev.clientY - y0)
      band.style.left = l + 'px'; band.style.top = t + 'px'
      band.style.width = w + 'px'; band.style.height = h + 'px'
      const hit = new Set(base)
      ls.querySelectorAll('.mb-r').forEach((r) => {
        const b = r.getBoundingClientRect()
        if (b.right > l && b.left < l + w && b.bottom > t && b.top < t + h) hit.add(r.dataset.sub)
      })
      mbSel = hit
      pmPaintSel()
    }
    const up = () => {
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', up)
      if (band) band.remove()
      if (!moved) {
        if (row) {
          const sub = row.dataset.sub
          if (mbSel.has(sub)) mbSel.delete(sub)
          else mbSel.add(sub)
        } else mbSel = new Set()
        pmPaintSel()
      }
    }
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  })
}

/* ── 权限页（只有超管） ─────────────────────────────────────────────── */

function permsPane() {
  if (!me || !me.admin || !me.admin.super) return ("<div class=\"mb-none\">" + (window.popH?window.popH("workflow:onlyOwnerGrants"):"只有超管能发权限") + "</div>")
  if (!permData) { loadPerms(); return ("<div class=\"hint\">" + (window.popH?window.popH("workflow:readingPermissions"):"读权限…") + "</div>") }
  /* 超管自己那一行（10-15）：只有一颗「我的工程给不给别的管理员看」，默认藏。认证、发权限对超管没有意义，不画 */
  const self = (memberList || []).find((u) => u.role === 'owner') || me
  const open = !!permData.ownerOpen
  const selfRow = '<div class="pm-row"><img src="' + esc(self.picture || '') + '" alt="">' +
    '<span class="pm-who">' + esc(self.name || self.username || (window.popT("admin:innerMe"))) + ("<span class=\"dim\"> · " + window.popT("admin:innerMe") + "</span></span>") +
    ("<span class=\"pm-badge on\">" + (window.popH?window.popH("workflow:owner"):"超管") + "</span>") +
    '<button class="pm-hide' + (open ? '' : ' on') + '" onclick="pmOwnerOpen(' + (open ? 'false' : 'true') + ')" ' +
    'title="' + (open ? (window.popT("admin:innerHideSelf")) : (window.popT("admin:innerShowSelf"))) + '">' +
    (open ? (window.popT("admin:innerHideUser")) : (window.popT("admin:innerHiddenUser"))) + '</button></div>'
  return '<div class="pm-hd" style="margin:0 0 10px">' +
    (window.popT("admin:innerGrantIntro")) +
    (window.popT("admin:innerGrantReserved") + "<br>") +
    ((window.popH?window.popH("workflow:excludeSelfHelp"):"「全部用户」不含你自己：帮你看后台的人不该顺带拿到你自己的片子和账目。") + "<br>") +
    (window.popT("admin:innerHiddenHelp") + "<br>") +
    (window.popT("admin:innerVerifiedHelp")) +
    (window.popT("admin:innerVerifiedEnforced") + "</div>") +
    selfRow +
    ("<div class=\"mb-top\"><input id=\"pmQ\" class=\"mb-q\" placeholder=\"" + window.popT("admin:innerSearchAccounts") + "\" value=\"") + esc(pmQuery) + '" oninput="pmSearch(this.value)"></div>' +
    '<div id="pmLs">' + pmRows() + '</div>'
}

/* 权限页的名单，跟成员页搜同几格（名字、备注、账号名、用户名、id）；搜索框只重画这一张表，框里的字和光标留着 */
function pmRows() {
  const byId = {}
  for (const a of permData.admins) byId[a.sub] = a
  const q = pmQuery.trim().toLowerCase()
  /* 登不进来的系统号、虚拟作者不列（服务端标的 system，10-21）：给它们发权限、设认证、设隐藏都没意义 */
  const people = (memberList || []).filter((u) => u.role !== 'owner' && !u.system).filter((u) => !q ||
    [u.name, u.sub, u.remark, u.accountName, u.username].some((v) => (v || '').toLowerCase().includes(q)))
  const scopeText = (a) => a.scope === 'all' ? (window.popT("admin:innerAllUsers"))
    : a.scope === 'groups'
      ? a.scopeIds.map((id) => { const g = permData.groups.find((x) => x.id === id); return g ? g.name : (window.popT("admin:innerDeletedGroup")) }).join('、')
      : a.scopeIds.length + (window.popT("admin:innerSelectedAccounts"))
  const row = (u) => {
    const a = byId[u.sub]
    const hid = (permData.protected || []).includes(u.sub)
    const crt = (permData.certified || []).includes(u.sub)
    return '<div class="pm-row"><img src="' + (u.picture || '') + '" alt="">' +
      '<span class="pm-who">' + esc(u.name || u.sub.slice(0, 8)) + (u.remark ? '<span class="dim"> · ' + esc(u.remark) + '</span>' : '') + '</span>' +
      '<span class="pm-badge' + (a ? ' on' : '') + '">' +
      (a ? a.pages.length + (window.popT("admin:innerPageCount")) + scopeText(a) : (window.popT("admin:innerRegularUser"))) + '</span>' +
      /* 认证 —— **跟左边那颗后台权限不是一个轴**：这一颗管的是他花不花得动
         模型页上标了宝石的那几条，跟他进不进得了后台没有关系。
         所以它是一颗独立的钮，不进「发权限」那张表单：那张表单是全量提交的，
         搭进去的话撤他管理员会顺手把认证也撤了。 */
      '<button class="pm-crt' + (crt ? ' on' : '') + '" onclick="pmCertify(\'' + u.sub + '\',' + (crt ? 'false' : 'true') + ')" ' +
      'title="' + (crt ? (window.popT("admin:innerVerifiedRevoke")) : (window.popT("admin:innerVerifyHint"))) + '">' +
      (crt ? (window.popT("admin:innerVerified")) : (window.popT("admin:innerVerify"))) + '</button>' +
      '<button class="pm-hide' + (hid ? ' on' : '') + '" onclick="pmProtect(\'' + u.sub + '\',' + (hid ? 'false' : 'true') + ')" ' +
      'title="' + (hid ? (window.popT("admin:innerShowUser")) : (window.popT("admin:innerHideUserHint"))) + '">' +
      (hid ? (window.popT("admin:innerHiddenUser")) : (window.popT("admin:innerHideUser"))) + '</button>' +
      '<button onclick="pmConfig(\'' + u.sub + '\')">' + (a ? (window.popT("admin:innerEditPermissions")) : (window.popT("admin:innerGrantPermissions"))) + '</button></div>' +
      (pmForm && pmForm.sub === u.sub ? permPanel(u) : '')
  }
  return people.length ? people.map(row).join('')
    : '<div class="mb-none">' + (q ? (window.popT("admin:innerNoMatchingAccountStart")) + esc(pmQuery.trim()) + (window.popT("admin:innerNoMatchingAccountEnd")) : (window.popT("admin:innerNoOtherUsers"))) + '</div>'
}
window.pmSearch = (v) => { pmQuery = v; const ls = $('#pmLs'); if (ls) adminPatch(ls, pmRows()) }
window.pmOwnerOpen = async (open) => {
  try {
    await pmReq('/admin/owner-projects', { open })
    toast(open ? ((window.popT?window.popT("workflow:projectVisible"):"已放开：别的管理员看得见你的工程了")) : ((window.popT?window.popT("workflow:projectHidden"):"已隐藏：别的管理员看不见你的工程了")))
    permData = null
    loadPerms()
  } catch (err) {
    toast('改不了：' + err.message)
  }
}

function permPanel(u) {
  const f = pmForm
  const ck = (k, label, hint) => '<label class="pm-ck"><input type="checkbox"' +
    (f.pages.includes(k) ? ' checked' : '') + ' onchange="pmTogglePage(\'' + k + '\')">' +
    label + '<span class="pm-n">' + hint + '</span></label>'
  const rd = (v, label) => '<label class="pm-ck"><input type="radio" name="pmScope"' +
    (f.scope === v ? ' checked' : '') + ' onchange="pmSetScope(\'' + v + '\')">' + label + '</label>'
  const idBox = f.scope === 'groups'
    ? '<div class="pm-ids">' + (permData.groups.length
      ? permData.groups.map((g) => '<label class="pm-ck"><input type="checkbox"' +
        (f.ids.includes(g.id) ? ' checked' : '') + ' onchange="pmToggleId(\'' + g.id + '\')">' +
        '<i class="pm-dot" style="background:' + (g.color || '#525252') + '"></i>' + esc(g.name) +
        '<span class="pm-n">' + (g.members || []).length + (window.popT("admin:innerPeopleCount") + "</span></label>")).join('')
      : (window.popT("admin:innerNoGroups"))) + '</div>'
    : f.scope === 'users'
      ? '<div class="pm-ids">' + (memberList || []).filter((x) => x.role !== 'owner' && x.sub !== u.sub)
        .map((x) => '<label class="pm-ck"><input type="checkbox"' +
          (f.ids.includes(x.sub) ? ' checked' : '') + ' onchange="pmToggleId(\'' + x.sub + '\')">' +
          esc(x.name || x.sub.slice(0, 8)) + '</label>').join('') + '</div>'
      : ''
  return ("<div class=\"pm-panel\"><div class=\"pm-hd\">" + (window.popH?window.popH("workflow:adminPages"):"能进哪几个后台页") + "</div>") +
    permData.pages.map((p) => ck(p.key, window.popLabel(p.label), window.popLabel(p.hint))).join('') +
    ("<div class=\"pm-hd\" style=\"margin:12px 0 6px\">" + (window.popH?window.popH("workflow:managedUsers"):"管得着谁") + "</div>") +
    rd('all', (window.popT("admin:innerAllExceptOwner"))) + rd('groups', (window.popT("admin:innerSpecificGroups"))) + rd('users', (window.popT("admin:innerSpecificAccounts"))) + idBox +
    ("<div style=\"margin-top:12px\"><button class=\"go\" onclick=\"pmSavePerm()\">" + (window.popH?window.popH("workbench:save"):"保存") + "</button> ") +
    ("<button onclick=\"pmCancelPerm()\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button>") +
    (f.pages.length ? '' : (" <span class=\"pm-n\">" + (window.popH?window.popH("workflow:emptyPagesRevokes"):"一个页都没勾 = 撤销他的后台权限") + "</span>")) + '</div></div>'
}

window.pmConfig = (sub) => {
  if (pmForm && pmForm.sub === sub) { pmForm = null; renderMembers(); return }
  const a = (permData.admins || []).find((x) => x.sub === sub)
  pmForm = { sub, pages: a ? a.pages.slice() : [], scope: a ? a.scope : 'all', ids: a ? a.scopeIds.slice() : [] }
  renderMembers()
}
window.pmCancelPerm = () => { pmForm = null; renderMembers() }
window.pmTogglePage = (k) => {
  pmForm.pages = pmForm.pages.includes(k) ? pmForm.pages.filter((x) => x !== k) : pmForm.pages.concat([k])
  renderMembers()
}
window.pmSetScope = (v) => { pmForm.scope = v; pmForm.ids = []; renderMembers() }
window.pmToggleId = (id) => {
  pmForm.ids = pmForm.ids.includes(id) ? pmForm.ids.filter((x) => x !== id) : pmForm.ids.concat([id])
  renderMembers()
}

/**
 * 设为隐藏 / 放开。改的是黑名单，不是这个人的权限 ——
 * 他自己该能进的页照旧进得去，变的是**别的管理员**还看不看得见他。
 */
window.pmProtect = async (sub, on) => {
  try {
    await pmReq('/admin/protect', { sub, on })
    toast(on ? ((window.popT?window.popT("workflow:userHidden"):"已隐藏：别的管理员看不见他了")) : '已放开')
    permData = null
    loadPerms()
  } catch (err) {
    toast('改不了：' + err.message)
  }
}

/**
 * 设为认证 / 收回。改的是「花不花得动那几个模型」，一个字都不碰他的后台权限。
 * 收回之后他手上已经选好那个模型的卡不会消失 —— 但一按运行就会被 assertUsable 拦下，
 * 说的是同一句「仅供认证用户」。这是有意的：悄悄替他换个模型才是更坏的那件事。
 */
window.pmCertify = async (sub, on) => {
  try {
    await pmReq('/admin/certify', { sub, on })
    toast(on ? '已认证：标了宝石的模型他调得动了' : '已收回认证')
    permData = null
    loadPerms()
  } catch (err) {
    toast('改不了：' + err.message)
  }
}

window.pmSavePerm = async () => {
  const f = pmForm
  try {
    await pmReq('/admin/perms', { sub: f.sub, pages: f.pages, scope: f.scope, scopeIds: f.ids })
    toast(f.pages.length ? ((window.popT?window.popT("workflow:permissionUpdated"):"权限已更新")) : ((window.popT?window.popT("workflow:adminPermissionRevoked"):"已撤销后台权限")))
    pmForm = null
    permData = null
    loadPerms()
  } catch (err) { toast('存不下：' + err.message) }
}

/** 成员账。谁有多少点、花到哪儿、卡在哪一步，外加一颗点进他工程的按钮 */
function peoplePane() {
  return '<div class="mb-top">' +
    '<input id="mbQ" class="mb-q" placeholder="搜索账号" value="' + esc(mbQuery) + '"' +
      ' oninput="mbSearch(this.value)">' +
    '<div id="mbSortCtl" class="mb-sort">' + mbSortHtml() + '</div>' +
    '<button id="mbDir" class="mb-dir" onclick="mbDir()"' + (mbSortK ? '' : ' disabled') + '>' +
      (mbSortD < 0 ? '↓' : '↑') + '</button>' +
    '</div>' + groupBar() +
    '<div id="mbHd" class="mb-hd" style="grid-template-columns:' + mbGrid() + '">' + mbHead() + '</div>' +
    '<div id="mbLs" class="mb-ls">' + mbRows() + '</div>' +
    '<div id="llmDetail"></div>' +
    '<div class="hint">表头能<b>拖着换位置</b>，点一下按那一栏排 —— 顺序记在这台机器上。指到一格上看细节。<br>' +
    '毛利 = 他用掉的点 × 他的实付单价 − 进货 − 助手（免费的也算）− 手续费，口径同财务中心。点名字看他的账单。<br>' +
    ((window.popH?window.popH("workflow:historicalBalanceHelp"):"历史本地余额与点数仅供核对；当前模型费用、余额和额度在所选渠道管理。") + "</div>")
}

/**
 * 点开某个人的中转流水。**按需拉**，不跟成员表一起来：
 * 一发一行，重度用户几百行，塞进总账那一趟等于每次开成员页都背着它。
 */
window.openMemberLlm = async (sub) => {
 const name=(memberList||[]).find(u=>u.sub===sub)?.name||sub
 const modal=adminModal('memberBillingDialog','成员账单 · '+name,body=>{body._billingMount=null;body._analysisMount=null;body._fcObserver?.disconnect()})
 await billingMount(modal.body,'/members/'+encodeURIComponent(sub)+'/billing',true)
}

/**
 * 审核队列。**别人投的**分享都在这儿（?queue=1 已经把自己那些滤掉了），
 * 待审排最前，审过的按时间往下压 —— 改判也在同一行按。
 *
 * 驳回理由用 prompt 收：这一屏一天按不了几次，为它做个弹层不值当，
 * 而理由本身必须能填 —— 作者卡上显示的就是这句话，没有它他不知道该改什么。
 */
function reviewPane() {
  /* 待审最前；上架的里头精选按名次排在前面（就是详情页右栏的顺序），其余按时间 */
  const fk = (s) => (s.status === 'pending' ? 0 : s.featured != null ? 1 : 2)
  const list = (shareQueue || []).slice().sort((a, b) =>
    fk(a) - fk(b) || (a.featured != null && b.featured != null ? a.featured - b.featured : b.updatedAt - a.updatedAt))
  if (!list.length) return ("<div class=\"empty\">" + (window.popH?window.popH("workflow:noShareSubmissions"):"还没有人投分享上来。") + "</div>")
  const rows = list.map((s) => {
    // onerror 把 src 摘掉：文件不在了（作者那边删过盘）浏览器会画一个碎图标，
    // 那东西比一个空格子更像「页面坏了」
    const cov = s.cover
      ? '<img src="' + thumbSrc(s.cover, 256) + '" alt="" loading="lazy" decoding="async" onerror="this.removeAttribute(\'src\')">'
      : ("<div class=\"ph\">" + (window.popH?window.popH("workflow:noCover"):"没封面") + "</div>")
    const badge = s.status === 'pending' ? ("<span class=\"badge b-run\">" + (window.popH?window.popH("workflow:pendingReview"):"待审") + "</span>")
      : s.status === 'rejected' ? ("<span class=\"badge b-bad\">" + (window.popH?window.popH("workbench:rejected"):"已驳回") + "</span>")
      : ("<span class=\"badge b-ok\">" + (window.popH?window.popH("workflow:onHome"):"在首页") + "</span>") + (s.featured != null ? ("<span class=\"badge b-run\">" + (window.popH?window.popH("workflow:featured"):"精选") + " ") + (s.featured + 1) + '</span>' : '')
    const btn = (act, label, cls) => '<button' + (cls ? ' class="' + cls + '"' : '') +
      ' onclick="reviewShare(\'' + s.id + '\',\'' + act + '\')">' + label + '</button>'
    /* 10-13：待审的多一颗「调整后通过」—— 用同一个发布面板换封面、去掉一条视频、改标题，再通过（源片还在才行） */
    const adj = s.filmId ? '<button onclick="reviewAdjust(\'' + s.id + ("')\">" + (window.popH?window.popH("workflow:approveAfterEdits"):"调整后通过") + "</button>") : ''
    /* 精选推荐（10-15，详情页右栏那一列）：上架的才能设；设了的能上下挪 */
    const fx = (body, label, title) => '<button title="' + title + '" onclick="featureShare(\'' + s.id + '\',' + body + ')">' + label + '</button>'
    const feat = s.status !== 'approved' ? ''
      : s.featured == null ? fx('{on:true}', '设为精选', '放进详情页右栏「精选推荐」，排在最后')
      : fx('{move:-1}', '↑', '在精选推荐里往前挪一位') + fx('{move:1}', '↓', '往后挪一位') + fx('{on:false}', '取消精选', '从精选推荐里拿掉')
    const acts = s.status === 'pending'
      ? btn('approve', '通过', 'primary') + adj + btn('reject', '驳回')
      : s.status === 'approved' ? feat + btn('reject', '下墙')
      /* 被驳回的：能改判通过，也能删掉这一行（10-15） */
      : btn('approve', '通过', 'primary') + '<button onclick="dropRejected(\'' + s.id + ("')\">" + (window.popH?window.popH("workbench:delete"):"删除") + "</button>")
    // 「看工程」开的是作者那部源片。所有者对每一部片都动得了（mine()），
    // 所以这颗能直接落进画布 —— 审之前看一眼原片，比对着封面猜强
    const look = s.filmId
      ? '<a target="_blank" rel="noopener" href="/canvas?observe=1&amp;film=' + encodeURIComponent(s.filmId) + ("\">" + (window.popH?window.popH("workflow:viewReadOnly"):"只读观察 ↗") + "</a>") : ''
    return '<div class="qr">' + cov + '<div class="qt"><b>' + esc(s.title) + '</b>' + badge +
      '<div class="dim">' + esc(s.author) + ' · ' + ((s.videos || []).length ? s.videos.length + ' 条视频' : s.nodeCount + ' 节点 · ' + s.shotCount + ' 镜') +
      (s.template === false ? ' · 不开放模板' : '') + (s.publisher ? ' · ' + esc(s.publisher) + ' 代发' : '') +
      /* 发布弹窗上作者填的社媒链接（10-15）：审之前点过去看一眼他在别处发的那条 */
      (s.social && /^https?:\/\//i.test(s.social) ? ' · <a target="_blank" rel="noopener" href="' + esc(s.social) + ("\">" + (window.popH?window.popH("workflow:socialLink"):"社媒链接 ↗") + "</a>") : '') + ' · ' +
      ago(s.updatedAt) + (s.copies ? ' · 被复制 ' + s.copies + ' 次' : '') +
      (s.reviewNote ? ' · <span class="' + (s.status === 'rejected' ? 'warn' : 'dim') + '">' + esc(s.reviewNote) + '</span>' : '') +
      '</div></div><div class="acts">' + look + acts + '</div></div>'
  })
  return '<div class="q">' + rows.join('') + '</div>'
}

/* 驳回理由：几个常用的点一下就行，也能自己写（作者在自己那块卡上看得到）。原来是浏览器自带的 prompt */
const REJECT_REASONS = ['封面不合适', '视频里有不宜公开的内容', '作品还没做完', '标题或简介不合适', '和已有作品重复']
window.reviewShare = async (id, action, noteIn) => {
  let note = noteIn || ''
  if (action === 'reject' && noteIn === undefined) {
    const s = (shareQueue || []).find((x) => x.id === id)
    $('#dlgT').textContent = (s && s.status === 'approved' ? ((window.popT?window.popT("workflow:unpublish"):"下墙")) : ((window.popT?window.popT("workflow:reject"):"驳回"))) + '《' + (s ? s.title : '') + '》'
    $('#dlgB').innerHTML = ("<div class=\"lbl\">" + (window.popH?window.popH("workflow:rejectionReason"):"理由（作者看得到）") + "</div>") +
      '<div style="display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 10px">' + REJECT_REASONS.map((r) => '<button class="rj-chip" onclick="$(\'#rjNote\').value=this.textContent">' + r + '</button>').join('') + '</div>' +
      '<textarea id="rjNote" maxlength="200" style="width:100%;height:64px" placeholder="点上面的常用理由，或者自己写（可不填）"></textarea>' +
      ("<div style=\"margin-top:14px\"><button class=\"primary\" id=\"rjOk\">" + (window.popH?window.popH("workflow:confirm"):"确定") + "</button></div>")
    $('#dlg').showModal()
    $('#rjOk').onclick = () => { const v = $('#rjNote').value; $('#dlg').close(); reviewShare(id, 'reject', v) }
    return
  }
  try {
    await api('/shares/' + encodeURIComponent(id) + '/review', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, note }),
    })
    await syncReviewDot()
    renderMembers()
    toast(action === 'approve' ? ((window.popT?window.popT("workflow:publishedHome"):"已放上首页")) : ((window.popT?window.popT("workflow:unpublishedHome"):"已下墙")))
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}
/** 删掉一条被驳回的（10-15）。只删这一行记录，作者的源片不动 */
window.dropRejected = async (id) => {
  const s = (shareQueue || []).find((x) => x.id === id)
  if (!confirm('删除被驳回的《' + (s ? s.title : '') + '》？\n\n只删这条发布记录，作者自己的工程不受影响。删了作者那边也看不到这条了。')) return
  try {
    await api('/shares/' + encodeURIComponent(id), { method: 'DELETE' })
    shareQueue = (shareQueue || []).filter((x) => x.id !== id)
    renderMembers()
    toast(((window.popT?window.popT("workbench:removed"):"已删除")))
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}
/** 精选推荐：设 / 取消 / 上下挪。挪完整页重画（名次是服务端排的，前端不自己算） */
window.featureShare = async (id, body) => {
  try {
    await api('/shares/' + encodeURIComponent(id) + '/feature', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    shareQueue = await api('/shares?queue=1')
    renderMembers()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}
/** 调整后通过：同一个发布面板，带着作者原来的选择打开；提交 = 用调整后的版本替掉这条待审、直接上架 */
window.reviewAdjust = (id) => {
  const s = (shareQueue || []).find((x) => x.id === id)
  if (!s || !s.filmId) return toast(((window.popT?window.popT("workflow:sourceFilmMissing"):"源片不在了，没法调整")), true)
  shcOpen({ filmId: s.filmId, replaces: s.id, adjust: true, prefill: s, onDone: async () => { await syncReviewDot(); renderMembers() } })
}

/* ---------------------------------------------------------- 回收站（管理台第五格）
 *
 * 用户 2026-09-02 定的：**他删掉的工程只是他看不见了，库里永久留着，管理员查得到。**
 * 服务端那半在 films.remove（盖 deletedAt 戳，不 DELETE）和 GET /api/films?deleted=1，
 * 这一格是它的另一半 —— 没有一个列得出来的地方，「留着」等于没留：
 * 那些行谁也看不见，只能开 sqlite 手查。
 *
 * 行的样子直接借审核队列那套（.q / .qr / .qt / .acts）：两边问的是同一种问题
 * 「这是谁的哪一部片、什么时候的事、我要不要点进去看」，没理由长成两种样子。
 *
 * **「恢复」这颗按钮只有超管看得见**（用户 2026-09-02 的原话：「1 是后台超管
 * 超管具备恢复能力，而不是帮用户恢复」）。发了「回收站」页权限的管理员
 * 列得出来、点得进去、按不动 —— 服务端那道闸判的是 isSuper，不是页权限，
 * 这里不画只是不让他去按一颗必定 403 的按钮，拦在路由上（见 server.ts 那条 restore）。
 *
 * **「永久删除」同一道闸，还多一把钥匙**（2026-09-03 补的）：超管才画得出来、
 * 服务端 isSuper 再判一次，而且要把片名一字不差打一遍才发得出去。
 * 那不是嫌确认框不够吓人 —— 这一屏上全是别人的片子，行与行之间只差一个封面和一个名字，
 * 打一遍片名是唯一能证明「我删的是我看着的这一部」的动作。
 */
async function loadTrash() {
  /* all=1 才是全站的（服务端 scopeOf 判的）。这一屏的意义就是替别人看着，
     不带的话只剩所有者自己删掉的那几部，等于白开一格 */
  try { trashList = await api('/films?deleted=1&all=1') } catch (err) { trashList = { error: err.message } }
  renderMembers()
}

let trashView='users',trashUser='',trashQuery='',trashFrom='',trashTo=''
function trashOwner(f){return f.owner?.name||(memberList||[]).find(u=>u.sub===(f.ownerSub||me.sub))?.name||((f.ownerSub||me.sub)===me.sub?(me.name||me.username):'未知用户')}
window.trashFilter=(key,value)=>{if(key==='view'){trashView=value;trashUser=''}if(key==='user'){trashUser=value;trashView='projects'}if(key==='query')trashQuery=value;if(key==='from')trashFrom=value;if(key==='to')trashTo=value;renderMembers();if(key!=='query')adminFade($('#trashResults'))}
window.trashDate=(button,key)=>{financialControls(document.createElement('div'));if(fcOpen)fcOpen();const native=document.createElement('input');native.type='date';native.value=key==='from'?trashFrom:trashTo;native.addEventListener('change',()=>trashFilter(key,native.value));fcDate(native,button)}
function trashFilterBar(){return '<div class="ap-toolbar"><button onclick="trashFilter(&quot;view&quot;,&quot;users&quot;)" aria-pressed="'+(trashView==='users')+("\">" + (window.popH?window.popH("workflow:viewByUser"):"按用户查看") + "</button><button onclick=\"trashFilter(&quot;view&quot;,&quot;projects&quot;)\" aria-pressed=\"")+(trashView==='projects'&&!trashUser)+("\">" + (window.popH?window.popH("workflow:allProjects"):"全部工程") + ("</button><input aria-label=\"" + window.popT("admin:innerSearchTrash") + "\" placeholder=\"" + window.popT("admin:innerSearchTrashHint") + "\" value=\""))+esc(trashQuery)+("\" oninput=\"trashFilter(&quot;query&quot;,this.value)\"><button onclick=\"trashDate(this,&quot;from&quot;)\">" + window.popT("admin:innerDeletedFrom"))+esc(trashFrom||(window.popT("admin:innerUnlimited")))+("</button><button onclick=\"trashDate(this,&quot;to&quot;)\">" + window.popT("admin:innerDeletedTo"))+esc(trashTo||(window.popT("admin:innerUnlimited")))+("</button><button onclick=\"trashQuery=trashFrom=trashTo=trashUser=String();trashView=&quot;users&quot;;renderMembers()\">" + (window.popH?window.popH("workbench:reset"):"重置") + "</button></div>")+(trashUser?("<p>" + window.popT("admin:innerTrash") + " › ")+esc(trashOwner((trashList||[]).find(f=>(f.ownerSub||me.sub)===trashUser)||{ownerSub:trashUser}))+(" <button onclick=\"trashFilter(&quot;view&quot;,&quot;users&quot;)\">" + (window.popH?window.popH("workflow:returnUsers"):"返回用户列表") + "</button></p>"):'')}
function trashPane() {
  // 判据跟服务端同一处（domain/perm.ts）：能进这一页 ≠ 按得动恢复
  const sup = !!(me && me.admin && me.admin.super)
  if (!trashList) return ("<div class=\"empty\">" + (window.popH?window.popH("workbench:loading"):"载入中…") + "</div>")
  if (trashList.error) return '<div class="hint">' + window.popH('workflow:loadDetailsFailed',{reason:trashList.error}) + '</div>'
  if (!trashList.length) return ("<div class=\"empty\">" + (window.popH?window.popH("workflow:trashEmpty"):"还没有人删过工程。") + "</div>")
  const bar=trashFilterBar(),from=trashFrom?Date.parse(trashFrom+'T00:00:00+08:00'):0,to=trashTo?Date.parse(trashTo+'T00:00:00+08:00')+86400000:Infinity
  if(from>=to)return bar+("<p role=\"status\">" + (window.popH?window.popH("workflow:invalidDateRange"):"开始日期不能晚于结束日期") + "</p>")
  const matches=trashList.filter(f=>(!trashUser||(f.ownerSub||me.sub)===trashUser)&&f.deletedAt>=from&&f.deletedAt<to&&(!trashQuery||(trashOwner(f)+' '+f.title+' '+f.id).toLowerCase().includes(trashQuery.toLowerCase()))).sort((a,b)=>b.deletedAt-a.deletedAt||String(a.id).localeCompare(String(b.id)))
  if(trashView==='users'){
   const users=new Map();for(const f of matches){const id=f.ownerSub||me.sub;if(!users.has(id))users.set(id,{id,name:trashOwner(f),count:0});users.get(id).count++}
   return bar+'<div id="trashResults" class="q">'+([...users.values()].map(u=>'<div class="qr"><div class="qt"><b>'+esc(u.name)+'</b><div class="dim">'+u.count+(window.popT("admin:innerDeletedProjectCount") + "</div></div><button data-sub=\"")+esc(u.id)+("\" onclick=\"trashFilter(&quot;user&quot;,this.dataset.sub)\">" + (window.popH?window.popH("workflow:viewProject"):"查看工程") + "</button></div>")).join('')||("<p>" + (window.popH?window.popH("workflow:noUserProjectMatches"):"没有匹配的用户或工程") + "</p>"))+'</div>'
  }
  const rows = matches.map((f) => {
    // onerror 摘 src 的理由同审核队列：文件不在了，碎图标比空格子更像「页面坏了」
    const cov = f.cover
      ? '<img src="' + media(f.cover) + '" alt="" loading="lazy" onerror="this.removeAttribute(\'src\')">'
      : ("<div class=\"ph\">" + (window.popH?window.popH("workflow:noCover"):"没封面") + "</div>")
    const who = f.owner ? f.owner.name : (window.popT("admin:innerMe"))
    // 谁按的删除：跟片主不是同一个人才值得写出来（后台代删过的那几部）
    const by = f.deletedByName && (!f.owner || f.deletedByName !== f.owner.name)
      ? (window.popT("admin:innerDeletedBy")) + esc(f.deletedByName) + (window.popT("admin:innerDeletedSuffix")) : ''
    return '<div class="qr">' + cov + '<div class="qt"><b>' + esc(f.title) + '</b>' +
      ("<span class=\"badge b-bad\">" + (window.popH?window.popH("workbench:removed"):"已删除") + "</span>") +
      '<div class="dim">' + esc(who) + ' · ' + f.shots + (window.popT("admin:innerShotsSuffix")) + Math.round(Number(f.spend.points)) + (window.popT("admin:innerPointsDelimiter")) +
      ago(f.deletedAt) + (window.popT("admin:innerDeletedShort")) + by + '</div></div>' +
      // 顺序照审核队列：先「看工程」再动作键，那一屏的手势是「看一眼再决定」
      '<div class="acts"><a target="_blank" rel="noopener" href="/canvas?observe=1&amp;film=' + encodeURIComponent(f.id) + ("\">" + (window.popH?window.popH("workflow:viewReadOnly"):"只读观察 ↗") + "</a>") +
      (sup ? '<button class="primary" onclick="restoreFilm(\'' + f.id + ("')\">" + (window.popH?window.popH("workflow:restore"):"恢复") + "</button>") +
        // 危险的那颗放最后：手要多走一段才够得着，误点的成本这一行最高
        '<button class="danger" onclick="purgeFilm(\'' + f.id + ("')\">" + (window.popH?window.popH("workflow:permanentlyDelete"):"永久删除") + "</button>") : '') +
      '</div></div>'
  })
  return bar+'<div id="trashResults" class="q">' + (rows.join('')||("<p>" + (window.popH?window.popH("workflow:noProjectMatches"):"没有匹配的工程") + "</p>")) + '</div>' +
    ("<div class=\"hint\">" + window.popT("admin:innerTrashHelp1") + "<b>" + window.popT("admin:innerTrashHelp2") + "</b>" + window.popT("admin:innerTrashHelp3")) +
    (window.popT("admin:innerTrashHelp4") + "<br>") +
    (sup
      ? (window.popT("admin:innerRestoreHelp1") + "<b>" + window.popT("admin:innerRestoreHelp2") + "</b>" + window.popT("admin:innerRestoreHelp3")) +
        (window.popT("admin:innerRestoreHelp4") + "<br>") +
        (window.popT("admin:innerPurgeHelp1") + "<b>" + window.popT("admin:innerPurgeHelp2") + "</b>" + window.popT("admin:innerPurgeHelp3")) +
        (window.popT("admin:innerPurgeHelp4")) +
        ("<b>" + window.popT("admin:innerPurgeHelp5") + "</b>" + window.popT("admin:innerPurgeHelp6")) +
        (window.popT("admin:innerPurgeHelp7"))
      : (window.popT("admin:innerTrashSuperOnly"))) + '</div>'
}

/**
 * 点进某个成员的工程。
 *
 * 分账号之后所有者那面墙默认只有自己的片子（showAll 那个开关），于是「打开成员的工程」
 * 这条路断了。这里不去动他那个开关（开关是记在 localStorage 里的，替他打开等于
 * 从此把一墙别人的半成品塞给他），而是**只这一次**带上 ?all=1 再按人筛一遍，
 * 影片墙顶上挂一条「只看某某的」，他自己按「看全部」退出来。
 */
/*
 * 后台「工程」页（2026-10-12）。原来是「成员」页里的子视图：一屏 7 张大卡、每行只有「片主 · N 镜 · N 点」，
 * 看不出最后一次有人动是什么时候、现在有没有东西在跑。现在单独一个页签，表格照规范 §5.8；
 * 数据、筛选、排序、分页都在服务端（GET /api/admin/films，见 domain/admin-films.ts），点一行右边出详情。
 * 权限跟「成员」页走（用户拍板，不另开权限项）。
 */
let adminFilms={q:'',owner:'',group:'',status:'all',sort:'activity',dir:'',page:1,data:null,loading:false,error:'',sel:'',detail:null,dseq:0,seq:0,timer:0,qTimer:0}
/* 复制给别人：超管和有「成员」页的管理员（10-14 用户拍板「和超管一致」）；服务端 POST /api/films/:id/copy 判的是同一条 */
function canCopyFilmAny(){return !!(me&&me.admin&&(me.admin.super||(me.admin.pages||[]).includes('people')))}
function adminProjectName(f){
 const title=String(f.title||'').trim()
 if(title&&!/^未命名/.test(title))return title
 const brief=String(f.logline||'').trim().split(/[。！？]/)[0]
 if(brief)return brief.length>36?brief.slice(0,36)+'…':brief
 const owner=f.owner?.name||(memberList||[]).find(u=>u.sub===(f.ownerSub||me.sub))?.name||'成员'
 const created=new Date(f.createdAt||0),date=Number.isFinite(created.getTime())&&f.createdAt?created.toLocaleDateString(window.__POPXTV_I18N__?.locale || 'zh-CN',{timeZone:'Asia/Shanghai'}):'日期未记录'
 return owner+' · '+date+' · '+String(f.id).slice(0,8)
}
const AF_KIND={canvas:((window.popH?window.popH("admin:innerCanvasEdited"):"改画布")),agent:((window.popH?window.popH("admin:innerAssistantChat"):"助手对话")),image:((window.popH?window.popH("admin:innerImageCreated"):"出图")),video:((window.popH?window.popH("admin:innerVideoCreated"):"出视频")),audio:((window.popH?window.popH("admin:innerAudioCreated"):"出音频")),created:((window.popH?window.popH("admin:innerNew"):"新建"))}
const AF_MODE={screenplay:((window.popH?window.popH("admin:innerScreenwriting"):"剧本创作")),director:((window.popH?window.popH("admin:innerStoryboarding"):"导演分镜")),omni:((window.popH?window.popH("admin:innerFreeCreation"):"自由创作"))}
/** 「3 分钟前」；悬停给具体时刻 */
function afRel(t,now){
 if(!t)return '<span class="af-faint">—</span>'
 const d=Math.max(0,(now||Date.now())-t),m=Math.floor(d/60000)
 const txt=m<1?window.popH('admin:innerRelativeNow'):m<60?window.popH('admin:innerRelativeMinute',{count:m}):m<1440?window.popH('admin:innerRelativeHour',{count:Math.floor(m/60)}):m<10080?window.popH('admin:innerRelativeDay',{count:Math.floor(m/1440)}):new Date(t).toLocaleDateString(window.__POPXTV_I18N__?.locale || 'zh-CN',{month:'numeric',day:'numeric',timeZone:'Asia/Shanghai'})
 return '<span title="'+esc(new Date(t).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN',{timeZone:'Asia/Shanghai'}))+'">'+txt+'</span>'
}
/*
 * 近 7 天失败（10-14 用户：只写数量，点开浮窗看图片 / 视频 / 助手各失败多少）。
 * 数量 = 生成失败 + 助手跑挂的轮数；生成单失败过三成仍用琥珀字（反复失败的多半是卡住了或被审核拦了）。
 */
const AF_FAIL_KIND=[['image',((window.popH?window.popH("admin:innerImage"):"图片"))],['video',((window.popH?window.popH("admin:innerVideo"):"视频"))],['audio',((window.popH?window.popH("admin:innerAudio"):"音频"))],['agent',((window.popH?window.popH("admin:innerAssistant"):"助手"))]]
function afFailN(h){return h?(h.failed7||0)+(h.agentFailed7||0):0}
function afFail(r){
 const h=r.health,n=afFailN(h)
 if(!n)return '<span class="af-faint">0</span>'
 const hot=h.tasks7&&h.failed7/h.tasks7>=.3
 return '<button class="af-failn'+(hot?' af-hot':'')+'" aria-haspopup="dialog" aria-expanded="false" aria-label="'+window.popH('admin:innerFailureCount',{count:n})+'" onclick="event.stopPropagation();afFailPop(this,\''+esc(r.id)+'\')">'+n+'</button>'
}
function afFailHtml(h){
 const k=(h&&h.kinds)||{}
 return ("<div class=\"af-ph\">" + (window.popH?window.popH("admin:innerFailuresWeek"):"近 7 天失败") + "<b>")+afFailN(h)+'</b></div>'+AF_FAIL_KIND.filter(([key])=>k[key]&&k[key].n).map(([key,label])=>
  '<div class="af-pk"><span>'+label+'</span><b>'+k[key].n+'</b></div>'+(k[key].top||[]).map(x=>'<div class="af-pr"><span>'+esc(x.t)+'</span><span>'+x.n+'</span></div>').join('')).join('')
}
/* 浮层底座用后台下拉那一个（fcPanel：点外面 / Esc / 滚动关、淡入淡出）；数在表格右侧，按 UI-STANDARD §4.5 右沿对齐、顶沿在下方 8px */
window.afFailPop=(button,id)=>{
 if(fcOpen){const again=button.getAttribute('aria-expanded')==='true';fcOpen();if(again)return}
 const r=((adminFilms.data&&adminFilms.data.items)||[]).find(x=>x.id===id)
 if(!r)return
 financialControls(document.createElement('div'))
 const {pop}=fcPanel(button,220)
 pop.classList.add('af-pop');pop.setAttribute('role','dialog');pop.setAttribute('aria-label',((window.popT?window.popT("workflow:recentFailures"):"近 7 天失败明细")))
 pop.innerHTML=afFailHtml(r.health)
 const b=button.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight
 pop.style.left=Math.max(8,Math.min(b.right-w,innerWidth-w-8))+'px'
 pop.style.top=(b.bottom+8+h>innerHeight-8?Math.max(8,b.top-8-h):b.bottom+8)+'px'
}
function afDate(t){return t?new Date(t).toLocaleDateString(window.__POPXTV_I18N__?.locale || 'zh-CN',{month:'numeric',day:'numeric',timeZone:'Asia/Shanghai'}):'—'}
function afDur(t,now){const m=Math.max(0,Math.floor(((now||Date.now())-t)/60000));return m<1?window.popH('admin:innerDurationShort'):m<60?window.popH('admin:innerDurationMinute',{count:m}):window.popH('admin:innerDurationHour',{hours:Math.floor(m/60),minutes:m%60})}
/* 状态并进最后活动（10-14）：在跑就写在跑什么，没在跑写多久前动的、动的是什么 —— 不再单写「空闲」 */
function afActivity(r,now){
 const a=r.running?.agents||0,g=r.running?.gens||0
 if(a||g)return '<span class="af-live"><i></i>'+[a?((window.popH?window.popH("admin:innerAssistant"):"助手") + "在跑 ")+a:'',g?'生成中 '+g:''].filter(Boolean).join(' · ')+'</span>'
 return afRel(r.lastActivityAt,now)+(AF_KIND[r.lastActivityKind]?'<span class="af-sub"> · '+AF_KIND[r.lastActivityKind]+'</span>':'')
}
function afThumb(f){
 return f.cover?'<img class="af-thumb" src="'+esc(thumbSrc(f.cover,256))+'" alt="" loading="lazy" decoding="async" onerror="this.style.visibility=\'hidden\'">':'<span class="af-thumb"></span>'
}
function adminFilmsQuery(){
 const s=adminFilms,qs=new URLSearchParams({status:s.status,sort:s.sort,page:String(s.page),size:'50'})
 if(s.q)qs.set('q',s.q);if(s.owner)qs.set('owner',s.owner);if(s.group)qs.set('group',s.group);if(s.dir)qs.set('dir',s.dir)
 return '/admin/films?'+qs.toString()
}
async function adminFilmsLoad(quiet){
 const s=adminFilms,seq=++s.seq
 if(!quiet){s.loading=true;if(memberTab==='films')renderMembers()}
 try{const d=await api(adminFilmsQuery());if(seq!==s.seq)return;s.data=d;s.error=''}catch(e){if(seq!==s.seq)return;s.error=((window.popH?window.popH("admin:innerReadError"):"读取失败："))+e.message}
 s.loading=false
 if(memberTab==='films')renderMembers()
 adminFilmsTick()
}
/* 有工程在跑才自动刷：15 秒一次，切走页签或页面藏起来就停 */
function adminFilmsTick(){
 clearTimeout(adminFilms.timer)
 const live=adminFilms.data&&adminFilms.data.counts&&adminFilms.data.counts.running>0
 if(!live&&!(adminFilms.detail&&(adminFilms.detail.running.agents.length||adminFilms.detail.running.gens.length)))return
 adminFilms.timer=setTimeout(()=>{
  if(memberTab!=='films'||document.hidden)return adminFilmsTick()
  adminFilmsLoad(true)
  if(adminFilms.sel)adminFilmDetailLoad(adminFilms.sel,true)
 },15000)
}
function adminFilmsPane(){
 const s=adminFilms,d=s.data,now=d?d.now:Date.now(),c=d?d.counts:{all:0,running:0,today:0,stale:0}
 const owner=s.owner?(memberList||[]).find(u=>u.sub===s.owner):null
 const chip=(k,label,n)=>'<button class="af-chip'+(s.status===k?' on':'')+'" onclick="adminFilmsSet(\'status\',\''+k+'\')">'+label+'<b>'+n+'</b></button>'
 const th=(k,label,cls)=>{const on=s.sort===k,dir=s.dir||(k==='name'?'asc':'desc');return '<th'+(cls?' class="'+cls+(on?' on':'')+'"':on?' class="on"':'')+' data-af-sort="'+k+'" onclick="adminFilmsSort(\''+k+'\')">'+label+(on?'<i>'+(dir==='asc'?'↑':'↓')+'</i>':'')+'</th>'}
 const bar=("<div class=\"af-bar\"><input class=\"af-q\" aria-label=\"" + (window.popH?window.popH("admin:innerSearchProjects"):"搜索工程") + "\" placeholder=\"" + (window.popH?window.popH("admin:innerProjectsSearch"):"搜索名称 / id / 所有者") + "\" value=\"")+esc(s.q)+'" oninput="adminFilmsQ(this.value)">'
  +(owner?("<span class=\"af-own\">" + (window.popH?window.popH("admin:innerOnlyOwner"):"只看 "))+esc(owner.name||owner.username||owner.sub)+("<button aria-label=\"" + (window.popH?window.popH("admin:innerClearOwner"):"清掉所有者筛选") + "\" onclick=\"adminFilmsSet('owner','')\"><svg width=\"12\" height=\"12\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\"><path d=\"M3 3l6 6M9 3l-6 6\"/></svg></button></span>"):("<button class=\"af-btn af-ghost\" onclick=\"adminFilmsOwnerMenu(this)\">" + (window.popH?window.popH("admin:innerOwnerMenu"):"所有者 ▾") + "</button>"))
  +'<span class="af-gap"></span>'+(d?'<span class="af-fresh">'+(c.running?((window.popH?window.popH("admin:innerAutoRefresh"):"15 秒自动刷新 · ")):'')+window.popH('admin:innerUpdatedPrefix')+afRel(now,Date.now())+'</span>' :'')+'</div>'
 const chips='<div class="af-chips">'+chip('all',((window.popH?window.popH("admin:innerAll"):"全部")),c.all)+chip('running',((window.popH?window.popH("admin:innerRunning"):"运行中")),c.running)+chip('today',((window.popH?window.popH("admin:innerActiveToday"):"今天活跃")),c.today)+chip('stale',((window.popH?window.popH("admin:innerInactiveWeek"):"7 天没动")),c.stale)+'</div>'
 /* 成员分组在这儿继承（10-13 用户拍板）：芯片就是成员页那套 pm- 芯片，数是片数；范围内没片的组不上 */
 const gs=(d&&d.groups)||[],gmap=new Map(gs.map(g=>[g.id,g]))
 const gchip=(g)=>'<span class="pm-item'+(s.group===g.id?' on':'')+'" style="'+pmTint(g.color)+'"><button class="pm-g" onclick="adminFilmsSet(\'group\',\''+esc(g.id)+'\')"><i class="pm-dot" style="background:var(--pm-c)"></i>'+esc(g.name)+'<span class="pm-n">'+g.n+'</span></button></span>'
 const groupsRow=gs.length?'<div class="pm-bar af-gbar"><span class="pm-item'+(!s.group?' on':'')+("\"><button class=\"pm-g\" onclick=\"adminFilmsSet('group','')\">" + (window.popH?window.popH("billing:allGroups"):"全部分组") + "<span class=\"pm-n\">")+d.groupAll+'</span></button></span>'+gs.map(gchip).join('')+'</div>':''
 const gdots=(ids)=>(ids||[]).map(id=>gmap.get(id)).filter(Boolean).slice(0,3).map(g=>'<i class="af-gdot" style="background:'+pmColor(g.color)+'"></i>').join('')
 const gnames=(ids)=>(ids||[]).map(id=>gmap.get(id)).filter(Boolean).map(g=>g.name).join('、')
 let body
 if(s.error)body='<div class="empty">'+esc(s.error)+(" <button class=\"af-btn\" onclick=\"adminFilmsLoad()\">" + (window.popH?window.popH("workbench:retry"):"重试") + "</button></div>")
 else if(!d)body=("<div class=\"empty\">" + (window.popH?window.popH("workflow:reading"):"在读…") + "</div>")
 else if(!d.items.length)body=("<div class=\"empty\">" + (window.popH?window.popH("admin:innerNoProjects"):"没有符合的工程"))+(s.q||s.owner||s.group||s.status!=='all'?(" <button class=\"af-btn\" onclick=\"adminFilmsReset()\">" + (window.popH?window.popH("admin:innerClearFilters"):"清掉筛选") + "</button>"):'')+'</div>'
 else{
  const rows=d.items.map(r=>'<tr class="af-r'+(s.sel===r.id?' on':'')+'" onclick="adminFilmOpen(\''+esc(r.id)+'\')">'
   +'<td><div class="af-name">'+afThumb(r)+'<span title="'+esc(adminProjectName(r))+'">'+esc(adminProjectName(r))+'</span></div></td>'
   +'<td class="af-sub" title="'+esc((r.owner?r.owner.name+(r.owner.account&&r.owner.account!==r.owner.name?((window.popH?window.popH("admin:innerAccountPrefix"):" · 账号 "))+r.owner.account:''):'')+(gnames(r.groups)?((window.popH?window.popH("admin:innerGroupPrefix"):" · 分组："))+gnames(r.groups):''))+'">'+gdots(r.groups)+esc(r.owner?r.owner.name:((window.popH?window.popH("admin:innerOwner"):"所有者")))+'</td>'
   +'<td>'+afActivity(r,now)+'</td>'
   +(s.sel?'':'<td class="af-num">'+afFail(r)+'</td>'
   +("<td class=\"af-num\" title=\"" + (window.popH?window.popH("admin:innerMediaSpend"):"素材 "))+r.spend.gen+((window.popH?window.popH("admin:innerAssistantSpend"):" · 助手 "))+r.spend.agent+'">'+(r.spend.total?r.spend.total:'<span class="af-faint">0</span>')+'</td>'
   +'<td class="af-num af-sub">'+afDate(r.createdAt)+'</td>'
   +'<td class="af-num"><a class="af-open" href="/canvas?observe=1&amp;film='+encodeURIComponent(r.id)+("\" target=\"_blank\" rel=\"noopener\" onclick=\"event.stopPropagation()\">" + (window.popH?window.popH("admin:innerReadOnly"):"只读打开 ↗") + "</a></td>"))+'</tr>').join('')
  /* 详情栏开着时右边四栏不画：栏宽 400 一占，固定宽的几栏刚好吃满，工程名那栏会被挤成 0（10-12 预演截图量到的）；那四样详情栏里都有 */
  const wide=!s.sel,openWidth=window.__POPXTV_I18N__?.locale==='en'?132:108
  body='<table class="af-tb"><colgroup><col><col style="width:120px"><col style="width:190px">'+(wide?'<col style="width:92px"><col style="width:80px"><col style="width:64px"><col style="width:'+openWidth+'px">':'')+'</colgroup><thead><tr>'
   +th('name',((window.popH?window.popH("admin:innerProject"):"工程")))+("<th>" + (window.popH?window.popH("admin:innerOwner"):"所有者") + "</th>")+th('activity',((window.popH?window.popH("admin:innerLastActivity"):"最后活动")))+(wide?th('failed',((window.popH?window.popH("admin:innerFailuresWeek"):"近 7 天失败")),'af-num')+th('spend',((window.popH?window.popH("admin:innerSpend"):"消耗")),'af-num')+th('created',((window.popH?window.popH("admin:innerCreated"):"创建")),'af-num')+'<th></th>':'')+'</tr></thead><tbody>'+rows+'</tbody></table>'
   +adminFilmsPager(d)
 }
 return '<div class="af-wrap"><div class="af-main">'+bar+groupsRow+chips+body+'</div>'+(s.sel?adminFilmDrawer():'')+'</div>'
}
function adminFilmsPager(d){
 if(d.pages<=1)return ''
 const p=d.page,n=d.pages,set=new Set([1,n,p-1,p,p+1].filter(x=>x>=1&&x<=n)),list=[...set].sort((x,y)=>x-y)
 let html=("<div class=\"af-pg\"><button aria-label=\"" + (window.popH?window.popH("workflow:previous"):"上一页") + "\"")+(p<=1?' disabled':'')+' onclick="adminFilmsSet(\'page\','+(p-1)+')">‹</button>',prev=0
 for(const x of list){if(x-prev>1)html+='<span>…</span>';html+='<button class="'+(x===p?'on':'')+'" onclick="adminFilmsSet(\'page\','+x+')">'+x+'</button>';prev=x}
 return html+("<button aria-label=\"" + (window.popH?window.popH("workflow:next"):"下一页") + "\"")+(p>=n?' disabled':'')+' onclick="adminFilmsSet(\'page\','+(p+1)+')">›</button></div>'
}
function adminFilmDrawer(){
 const s=adminFilms,d=s.detail
 const head=t=>'<div class="af-drh"><b>'+t+'</b>'+(d?'<a class="af-btn" href="/canvas?observe=1&amp;film='+encodeURIComponent(d.id)+("\" target=\"_blank\" rel=\"noopener\">" + (window.popH?window.popH("admin:innerReadOnly"):"只读打开 ↗") + "</a>"):'')+("<button class=\"af-x\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\" onclick=\"adminFilmClose()\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" aria-hidden=\"true\"><path d=\"M3 3l6 6M9 3l-6 6\"/></svg></button></div>")
 if(!d||d.id!==s.sel)return '<aside class="af-dr">'+head(((window.popH?window.popH("admin:innerReading"):"在读…")))+'</aside>'
 const now=d.now,fails=d.failures||{reasons:[],recent:[]},li=(a,b)=>'<div class="af-li"><span>'+a+'</span>'+(b?'<time>'+b+'</time>':'')+'</div>'
 const running=d.running.agents.map(x=>li('<span class="af-live"><i></i>'+esc(AF_MODE[x.mode]||((window.popH?window.popH("admin:innerAssistant"):"助手")))+'</span> · '+esc(x.title||((window.popH?window.popH("admin:innerUnnamedSession"):"未命名对话"))),((window.popH?window.popH("admin:innerElapsedPrefix"):"已跑 "))+afDur(x.createdAt,now)))
  .concat(d.running.gens.map(x=>li('<span class="af-live"><i></i>'+(x.kind==='video'?((window.popH?window.popH("admin:innerVideo"):"视频")):x.kind==='audio'?((window.popH?window.popH("admin:innerAudio"):"音频")):((window.popH?window.popH("admin:innerImage"):"图片")))+'</span> · '+esc(x.node||((window.popH?window.popH("admin:innerUnnamedCard"):"未命名卡")))+' · '+esc(x.model),((window.popH?window.popH("admin:innerElapsedPrefix"):"已跑 "))+afDur(x.createdAt,now))))
 const sessions=d.sessions.map(x=>li((x.live?'<span class="af-live"><i></i></span> ':'')+esc(x.title||((window.popH?window.popH("admin:innerUnnamedSession"):"未命名对话")))+' <span class="af-sub">· '+esc(AF_MODE[x.mode]||'')+' · '+x.rounds+((window.popH?window.popH("admin:innerRoundsSuffix"):" 轮 · "))+(Math.round(x.points*10)/10)+(" " + (window.popH?window.popH("billing:pointsUnit"):"点") + "</span>"),afRel(x.updatedAt,now)))
 const events=d.events.map(x=>li(esc(x.text),afRel(x.at,now)))
 const kv=(k,v)=>'<div><span>'+k+'</span><b>'+v+'</b></div>'
 return ("<aside class=\"af-dr\" aria-label=\"" + (window.popH?window.popH("admin:innerProjectDetails"):"工程详情") + "\">")+head(esc(adminProjectName(d)))
  +'<div class="af-sec"><div class="af-kv">'+kv(((window.popH?window.popH("admin:innerOwner"):"所有者")),esc(d.owner?d.owner.name:'—')+((d.groups||[]).length?'<i class="af-gsub">'+d.groups.map(g=>'<i class="af-gdot" style="background:'+pmColor(g.color)+'"></i>'+esc(g.name)).join('　')+'</i>':''))+kv(((window.popH?window.popH("admin:innerLastActivity"):"最后活动")),afRel(d.lastActivityAt,now)+(AF_KIND[d.lastActivityKind]?' · '+AF_KIND[d.lastActivityKind]:''))+kv(((window.popH?window.popH("admin:innerCreated"):"创建")),afDate(d.createdAt))
  +kv(((window.popH?window.popH("admin:innerCanvas"):"画布")),d.canvases.length+((window.popH?window.popH("admin:innerCanvasCountSuffix"):" 张 · "))+d.nodes+((window.popH?window.popH("admin:innerCardCountSuffix"):" 卡")))+kv(((window.popH?window.popH("admin:innerSpendWeek"):"7 天消耗")),d.spend.d7.points+((window.popH?window.popH("admin:innerPointsSuffix"):" 点")))+kv(((window.popH?window.popH("admin:innerSpendTotal"):"累计消耗")),d.spend.total.points+((window.popH?window.popH("admin:innerPointsSuffix"):" 点")))
  +kv(((window.popH?window.popH("admin:innerVideoCards"):"视频卡")),d.progress&&d.progress.video?d.progress.videoDone+' / '+d.progress.video+((window.popH?window.popH("admin:innerCompleteSuffix"):" 完成")):'—')+kv(((window.popH?window.popH("admin:innerFailuresWeek"):"近 7 天失败")),d.health&&(d.health.tasks7||d.health.agentFailed7)?[d.health.tasks7?d.health.failed7+' / '+d.health.tasks7+((window.popH?window.popH("admin:innerJobCountSuffix"):" 单")):'',d.health.agentFailed7?((window.popH?window.popH("admin:innerAssistantPrefix"):"助手 "))+d.health.agentFailed7+((window.popH?window.popH("admin:innerTimeCountSuffix"):" 次")):''].filter(Boolean).join(' · '):'—')+kv(((window.popH?window.popH("admin:innerPerVideo"):"每条视频")),d.videoAvgPoints!=null?'≈ '+d.videoAvgPoints+((window.popH?window.popH("admin:innerPointsSuffix"):" 点")):'—')+'</div></div>'
  +("<div class=\"af-sec\"><h4>" + (window.popH?window.popH("admin:innerInProgress"):"正在跑") + "</h4>")+(running.length?running.join(''):("<div class=\"af-faint\" style=\"font-size:13px\">" + (window.popH?window.popH("admin:innerNothingRunning"):"没有在跑的") + "</div>"))+'</div>'
  /* 失败归因（10-13）：原因用画布失败条同一份判据（failure.ts readFailure）；最近失败点一条复制给 AI 排查用的整块详情 */
  +("<div class=\"af-sec\"><h4>" + (window.popH?window.popH("admin:innerFailuresWeek"):"近 7 天失败") + "</h4>")+(fails.reasons.length?fails.reasons.map(x=>li(esc(x.kind+' · '+x.head),x.n+(x.kind==='助手'?((window.popH?window.popH("admin:innerTimeCountSuffix"):" 次")):((window.popH?window.popH("admin:innerJobCountSuffix"):" 单"))))).join(''):("<div class=\"af-faint\" style=\"font-size:13px\">" + (window.popH?window.popH("admin:innerNoFailures"):"没有失败") + "</div>"))
  +(fails.recent.length?("<h4 class=\"af-h4b\">" + (window.popH?window.popH("admin:innerRecentFailures"):"最近失败") + "<span class=\"af-faint\">" + (window.popH?window.popH("admin:innerCopyFailureHint"):" · 点一条复制错误详情") + "</span></h4>")+fails.recent.map((x,i)=>'<div class="af-li af-fail" title="'+esc(x.why+' '+x.next+' '+x.money+((window.popH?window.popH("admin:innerCopyFailureTitle"):"（点一下复制整块详情，给 AI 排查用）")))+'" onclick="adminFilmCopyFail('+i+')"><span>'+esc(x.kind+' · '+(x.node||((window.popH?window.popH("admin:innerUnnamedCard"):"未命名卡")))+' · '+x.head)+'</span><time>'+afRel(x.at,now)+'</time></div>').join(''):'')+'</div>'
  +("<div class=\"af-sec\"><h4>" + (window.popH?window.popH("billing:spend"):"消耗") + "</h4><div class=\"af-kv\">")+kv(((window.popH?window.popH("admin:innerWeekGeneration"):"近 7 天 · 生成")),d.spend.d7.gen+((window.popH?window.popH("admin:innerPointsSuffix"):" 点")))+kv(((window.popH?window.popH("admin:innerWeekAssistant"):"近 7 天 · 助手")),d.spend.d7.agent+((window.popH?window.popH("admin:innerPointsSuffix"):" 点")))+kv(((window.popH?window.popH("admin:innerImagesVideos"):"出图 / 视频")),d.spend.total.images+' / '+d.spend.total.videos)+'</div></div>'
  +("<div class=\"af-sec\"><h4>" + (window.popH?window.popH("admin:innerRecentActivity"):"最近活动") + "</h4>")+(events.length?events.join(''):("<div class=\"af-faint\" style=\"font-size:13px\">" + (window.popH?window.popH("admin:innerNoActivity"):"还没有动静") + "</div>"))+'</div>'
  +("<div class=\"af-sec\"><h4>" + (window.popH?window.popH("admin:innerSessions"):"会话") + "</h4>")+(sessions.length?sessions.join(''):("<div class=\"af-faint\" style=\"font-size:13px\">" + (window.popH?window.popH("admin:innerNoSessions"):"还没有会话") + "</div>"))+'</div>'
  +'<div class="af-acts"><button class="af-btn" onclick="shcOpen({filmId:\''+esc(d.id)+'\',onDone:()=>adminFilmDetailLoad(\''+esc(d.id)+("',true)})\">" + (window.popH?window.popH("workbench:publish"):"发布到 TV Show") + "</button><button class=\"af-btn af-ghost\" onclick=\"adminFilmCopyId('")+esc(d.id)+("')\">" + (window.popH?window.popH("admin:innerCopyId"):"复制 id") + "</button>")+(canCopyFilmAny()?'<button class="af-btn af-ghost" data-copy-film="'+esc(d.id)+("\" onclick=\"copyFilmTo(this.dataset.copyFilm)\">" + (window.popH?window.popH("admin:innerCopyMember"):"复制给成员") + "</button>"):'')+'</div>'
  +'</aside>'
}
async function adminFilmDetailLoad(id,quiet){
 const s=adminFilms,seq=++s.dseq
 if(!quiet){s.detail=null;renderMembers()}
 try{const d=await api('/admin/films/'+encodeURIComponent(id));if(seq!==s.dseq||s.sel!==id)return;s.detail=d}catch(e){if(seq!==s.dseq)return;toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message,true)}
 if(memberTab==='films')renderMembers()
 adminFilmsTick()
}
window.adminFilmsSet=(key,value)=>{const s=adminFilms;s[key]=value;if(key!=='page')s.page=1;adminFilmsLoad();if(key==='page'){const c=$('#adminTabContent');if(c)c.scrollTop=0}}
window.adminFilmsQ=v=>{clearTimeout(adminFilms.qTimer);adminFilms.qTimer=setTimeout(()=>{adminFilms.q=v.trim();adminFilms.page=1;adminFilmsLoad(true)},250)}
window.adminFilmsSort=k=>{const s=adminFilms,def=k==='name'?'asc':'desc';if(s.sort===k)s.dir=(s.dir||def)==='asc'?'desc':'asc';else{s.sort=k;s.dir=''};s.page=1;adminFilmsLoad(true)}
window.adminFilmsReset=()=>{Object.assign(adminFilms,{q:'',owner:'',group:'',status:'all',page:1});adminFilmsLoad()}
window.adminFilmOpen=id=>{if(adminFilms.sel===id)return adminFilmClose();adminFilms.sel=id;adminFilmDetailLoad(id)}
window.adminFilmClose=()=>{adminFilms.sel='';adminFilms.detail=null;renderMembers()}
window.adminFilmCopyFail=i=>{const x=adminFilms.detail&&adminFilms.detail.failures&&adminFilms.detail.failures.recent[i];if(!x)return;try{navigator.clipboard.writeText(x.detail);toast(((window.popT?window.popT("workflow:errorDetailsCopied"):"已复制错误详情")))}catch(e){toast(x.detail)}}
window.adminFilmCopyId=id=>{try{navigator.clipboard.writeText(id);toast(((window.popT?window.popT("workflow:projectIdCopied"):"已复制工程 id")))}catch(e){toast(id)}}
window.adminFilmsOwnerMenu=button=>{
 if(fcOpen){fcOpen();return}
 financialControls(document.createElement('div'))
 const select=document.createElement('select');select.add(new Option(((window.popH?window.popH("admin:innerAllOwners"):"全部所有者")),''))
 for(const u of (memberList||[]).filter(u=>u.films>0))select.add(new Option((u.name||u.username||u.sub)+'（'+u.films+'）',u.sub))
 select.value=adminFilms.owner
 select.addEventListener('change',()=>adminFilmsSet('owner',select.value));fcSelect(select,button)
}
window.clearMemberOnly = async () => {
  memberOnly = ''
  try {
    films = await api(filmsUrl())
    renderFilms()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}

/**
 * 空墙着陆区。两条路都给，但顺序是有主张的：
 * 「接入 AI」排第一，因为这才是 PopxTV 的正常用法 —— 我们没有文本模型，
 * 想创意、拆分镜、写描述这些活本来就得由用户自己的 AI 来干。
 * 「自己建一部」排第二并且说清它也走得通，免得没接 AI 的人以为这站点对他关着门。
 */
function onboardPanel() {
  /**
   * 「还没有片子」和「什么都没发生」是两回事。
   *
   * 手册让 AI 先建资产、出定妆照，再建影片 —— 中间那段时间他一部片都没有，
   * 但已经**花掉了点数**。这一刻给他看一句「先把你的 AI 接进来」，
   * 等于告诉他刚才那几十秒白干了。已经有资产就先说这件事，接入引导退到后面。
   */
  if (assetList && assetList.length) {
    return '<div class="onboard">' +
      '<h2>已有 ' + assetList.length + ' 个创作元素，数据都保留着</h2>' +
      '<p>角色、场景、道具和风格仍会参与分镜引用与提示词。旧资产墙已下线，' +
      '新建工程后可从画布里的角色库继续使用。</p>' +
      '<div class="go"><button class="btn" onclick="newFilm()" ' +
      'style="background:var(--accent);color:#000;border:0;border-radius:7px;padding:8px 18px;' +
      'font-size:13px;font-weight:600;cursor:pointer;font-family:inherit">新建工程 →</button></div>' +
      '<p class="dim" style="margin:0">画布文件请用右键「保存到我的素材」；删除画布节点不会删除素材库记录。</p></div>'
  }
  return '<div class="onboard">' +
    '<h2>从一个想法开始</h2>' +
    '<p>新建项目后，用画布助手写剧本、拆分镜，也可以自己摆卡片、上传素材。AI 能力需要先配置对应渠道。</p>' +
    ("<div class=\"go\"><button onclick=\"newFilm()\">" + (window.popH?window.popH("workbench:newProject"):"新建项目") + "</button></div>") +
    '<p class="dim" style="margin:0">对话、AI 分析和媒体生成按所选渠道报价计费；打开画布和手动编辑不会调用模型。</p></div>'
}

/**
 * 勾哪面墙就只动哪面墙。wall 是 films / assets。
 *
 * 两面墙各记各的 key —— 理由写在 showAllAssets 上面那段：一个开关管两面的时候，
 * 用户为了看成员的项目打开影片墙那个勾，资产墙就跟着永久变成所有人的了。
 */
window.toggleAll = async (wall, on) => {
  if (wall === 'assets') {
    showAllAssets = on
    localStorage.setItem('popxtv.allAssets', on ? '1' : '')
    try { await loadAssets() } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
    return
  }
  showAll = on
  localStorage.setItem('popxtv.allFilms', on ? '1' : '')
  try {
    films = await api(filmsUrl())
    renderFilms()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}

// ================================================================ 建 / 改 / 删影片

/** 重命名仍在当前工程里完成；新建已经统一改走画布创建路由。 */
function filmDialog(f) {
  $('#dlgT').textContent = ((window.popT?window.popT("workbench:rename"):"重命名"))
  $('#dlgB').innerHTML =
    '<div class="lbl">片名</div>' +
    '<input id="nfTitle" maxlength="120" placeholder="例如：雨夜" style="width:100%" value="' +
      esc(f.title) + '">' +
    '<div class="lbl" style="margin-top:12px">一句话简介（可以空着，之后再补）</div>' +
    '<input id="nfLog" maxlength="200" placeholder="例如：一个人在雨里等一班不会来的车" style="width:100%" value="' +
      esc(f.logline) + '">' +
    ("<div style=\"margin-top:14px\"><button class=\"primary\" id=\"nfOk\">" + (window.popH?window.popH("workbench:save"):"保存") + "</button></div>")
  $('#dlg').showModal()
  const submit = () => saveFilm(f.id)
  $('#nfOk').onclick = submit
  // 片名多半是中文：拼音里按回车上屏那一下不能当成「保存」（ime.ts）
  for (const s of ['#nfTitle', '#nfLog']) $(s).onkeydown = (e) => { if (!imeKey(e) && e.key === 'Enter') submit() }
  setTimeout(() => $('#nfTitle').focus(), 30)
}

window.newFilm = () => { location.href = createFilmHref() }
window.renameFilm = (id) => {
  const f = films.find((x) => x.id === id)
  if (!f) return toast(((window.popT?window.popT("workflow:projectMissing"):"这部片已经不在了")), true)
  filmDialog(f)
}

const filmForm = () => ({
  title: $('#nfTitle').value.trim(),
  logline: $('#nfLog').value.trim(),
})

window.saveFilm = async (id) => {
  const b = filmForm()
  if (!b.title) return toast(((window.popT?window.popT("workflow:projectTitleRequired"):"片名不能为空")), true)
  try {
    await api('/films/' + id, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
    })
    $('#dlg').close()
    toast(((window.popT?window.popT("workbench:saved"):"已保存"))); load()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}

/**
 * 删片不删磁盘上的图和视频 —— 那是真花过钱的东西，删库不该顺手删钱。
 *
 * 措辞是 2026-09-02 改软删那轮跟着改的：原来写「分镜、画布节点、连边、产物记录一起没」，
 * 那句话现在是假的（服务端只盖了个 deletedAt 戳，行全留着）。
 * 现在写的是**他那边真实发生的事** ——「从你这儿消失、你自己找不回来」——
 * 一个字不提后台留档：那是所有者的管理面，不是每个人删片时该被科普的东西。
 */
window.dropFilm = async (id) => {
  // films 是当前这一屏拉到的列表，未必包含正开着的这部（filmsUrl 可能带文件夹过滤），
  // 而品牌菜单里的「删除项目」删的就是正开着的那部 —— 兜到 data.film 上，
  // 否则 f 是 undefined，确认框在读 f.title 时就抛了，人看到的是「点了没反应」
  const f = films.find((x) => x.id === id) || (data && data.film && data.film.id === id ? data.film : null)
  if (!f) return toast(((window.popT?window.popT("workflow:projectMissing"):"这部片已经不在了")), true)
  if (!confirm('删掉《' + f.title + '》？\n\n' +
    '这部片连同分镜、画布节点、连边、产物记录会从你这儿消失，你自己找不回来。' +
    '已经生成的图和视频文件留在磁盘上，不会删。\n\n' +
    '这一步你自己撤不回来。')) return
  try {
    await api('/films/' + id, { method: 'DELETE' })
    toast('已删除《' + f.title + '》，文件还在')
    if (filmId === id) { filmId = ''; history.replaceState(null, '', location.pathname) }
    load()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}

/**
 * 复制走的时候**缺什么**。用户 2026-09-02 要「复制工程到自己或者指定给某个账号」，
 * 这一句是它的另一半：复制走的是分享那套快照（share.ts 文件头写了为什么），
 * 于是资产绑定、重抽历史、成片都不跟着走。
 *
 * **按之前说，不是按完再说。** 复制完打开发现人物绑定全断了，
 * 跟事先知道「绑定会断、提示词文本还在」是两种完全不同的心情 ——
 * 后者他会顺手把人物重绑一遍，前者他以为工程复制坏了。
 */
const COPY_DROPS = '复制过去的是<b>此刻画布上的样子</b>：分镜、节点、连线、参数，' +
  '外加每张卡当前显示的那一版图和视频。<br>' +
  '人物 / 场景 / 道具的<b>资产绑定会断开</b>（那些资产在收件人库里根本不存在），' +
  '重抽历史和成片不带 —— 拿到手是一部「还没跑过」的片子。'

/** 同一段话的纯文本版，给 confirm() 用（那里画不了标签） */
const COPY_DROPS_TXT = '复制过去的是此刻画布上的样子：分镜、节点、连线、参数，' +
  '外加每张卡当前显示的那一版图和视频。\n' +
  '人物 / 场景 / 道具的资产绑定会断开，重抽历史和成片不带。'

/**
 * 卡片上那颗「复制」。用户 2026-09-02 要的两件事共用它：
 * 「复制到自己」谁都按得动，「复制给某个账号」只有超管多出那一档选择 ——
 * 服务端 POST /api/films/:id/copy 判的也是这个（往别人账号里写东西是危险动作）。
 * 10-14 起有「成员」页的管理员和超管一致，判据收在 canCopyFilmAny。
 *
 * 所以按不动的那一支**不开弹层**：一个只有一个选项的下拉框比 confirm 还费解。
 */
window.copyFilmTo = async (id) => {
  const f = (adminFilms.detail?.id === id ? adminFilms.detail : adminFilms.data?.items?.find((x) => x.id === id)) || films.find((x) => x.id === id) || (data && data.film && data.film.id === id ? data.film : null)
  if (!f) return toast(((window.popT?window.popT("workflow:projectMissing"):"这部片已经不在了")), true)
  if (!canCopyFilmAny()) {
    if (!confirm('复制《' + f.title + '》到你自己名下？\n\n' + COPY_DROPS_TXT)) return
    return doCopyFilm(f, '')
  }
  // 能复制给别人才需要选人。成员名单按需拉一次 —— 影片墙这一屏平时不会去拉它
  if (!memberList) {
    try { memberList = await api('/members') } catch (err) { return toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  }
  const mine = (me && me.sub) || ''
  const others = memberList.filter((u) => u.sub !== mine)
    .sort((a, b) => (a.name || a.sub).localeCompare(b.name || b.sub, 'zh-CN'))
  $('#dlgT').textContent = '复制工程'
  $('#dlgB').innerHTML =
    '<div class="lbl">把《' + esc(f.title) + '》复制给谁</div>' +
    '<select id="cpTo" style="width:100%">' +
      '<option value="">我自己</option>' +
      others.map((u) => '<option value="' + esc(u.sub) + '">' + esc(u.name || u.username || u.sub.slice(0, 8)) +
        '</option>').join('') +
    '</select>' +
    '<div class="hint" style="margin-top:12px">' + COPY_DROPS + '<br><span id="cpNote"></span></div>' +
    ("<div style=\"margin-top:14px\"><button class=\"primary\" id=\"cpOk\">" + (window.popH?window.popH("workbench:copy"):"复制") + "</button></div>")
  $('#dlg').showModal()
  /* 最后那一句跟着选谁变。「他下次刷新就看得见」是给收件人是别人时说的，
     复制给自己还这么写，人会以为自己要去刷新别人的页面 */
  const note = () => {
    const to = $('#cpTo').value
    const who = to ? ($('#cpTo').selectedOptions[0].textContent) : ''
    $('#cpNote').innerHTML = (to
      ? '复制出来的那部落在 <b>' + esc(who) + '</b> 名下，他下次刷新就看得见，'
      : '复制出来的那部落在你自己名下，') + '叫《' + esc(f.title) + ' - 副本》。'
  }
  note()
  $('#cpTo').onchange = note
  $('#cpOk').onclick = () => doCopyFilm(f, $('#cpTo').value)
}

/** 真发那一下。to 空串 = 复制给自己（服务端不传 to 就落在自己名下） */
async function doCopyFilm(f, to) {
  const button = $('#cpOk')
  if (button?.disabled) return
  if (button) { button.disabled = true; button.textContent = ((window.popT?window.popT("workbench:copying"):"正在复制…")) }
  try {
    const r = await api('/films/' + f.id + '/copy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(to ? { to } : {}),
    })
    if ($('#dlg').open) $('#dlg').close()
    toast(r.to.sub === (me && me.sub)
      ? '已复制成《' + r.film.title + '》'
      : '已把《' + f.title + '》复制给 ' + r.to.name + '，他那边叫《' + r.film.title + '》', 'ok')
    if (view === 'members' && memberTab === 'films') adminFilmsLoad()
    else load()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  finally { if (button) { button.disabled = false; button.textContent = ((window.popT?window.popT("workbench:copy"):"复制")) } }
}

window.openFilm = (id) => {
  // 开的是别的片子，那次后台探视就结束了 —— 留着它名单里会一直挂着一部删掉的片
  if (adminFilm && adminFilm.id !== id) adminFilm = null
  filmId = id
  history.replaceState(null, '', '?film=' + id)
  setView('canvas')
  load().then(() => fitView())
}

/**
 * 回收站里那颗「恢复」。**只有超管画得出来**，服务端还有一道 isSuper。
 *
 * 确认框里写的是「回到谁的账号」而不是「恢复这部片」—— 这一屏上全是别人的片子，
 * 按下去影响的是别人看到的东西，那句话得把「别人是谁」摆出来。
 * 恢复完两件事一起刷：回收站（这一部要从名单里消失）和影片墙
 * （所有者开着 ?all=1 的话，它要在那边出现）。
 */
window.restoreFilm = async (id) => {
  const f = (trashList || []).find((x) => x.id === id)
  if (!f) return toast(((window.popT?window.popT("workflow:projectNotInTrash"):"这部片已经不在回收站里了")), true)
  const who = f.owner ? f.owner.name : '你自己'
  if (!confirm('把《' + f.title + '》恢复到 ' + who + ' 的账号？\n\n' +
    '他下次刷新就能看见这部片，分镜、画布、产物跟删之前一模一样。')) return
  try {
    const r = await api('/films/' + id + '/restore', { method: 'POST' })
    toast(r.renamedFrom
      ? '已恢复 —— 那边已经有一部同名的，这部改叫《' + r.title + '》'
      : '已把《' + r.title + '》恢复到 ' + who + ' 的账号')
    loadTrash()
    load()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}

/**
 * 回收站里那颗「永久删除」。**只有超管画得出来**，服务端还有一道 isSuper。
 *
 * 两道确认，问的不是同一件事：
 *
 * 1. confirm 说**会失去什么** —— 谁的片、多少镜、花过多少点、连文件一起删、按完变不回来。
 * 2. prompt 要他把片名**打一遍**，说的是**删的是哪一部**。
 *    这一屏上全是别人的片子，行与行之间只差一个封面和一个名字；
 *    确认框拦得住「我不知道这会删掉文件」，拦不住「我点错了一行」。
 *    片名同时也是服务端那把钥匙（?title=），两边是同一个东西，不是界面自己加的戏。
 *
 * 墙上那块不跟着删（shareKept），单独说一句 —— 它是「删干净了吗」的唯一漏项，
 * 混在成功那句里等于没说。
 */
window.purgeFilm = async (id) => {
  const f = (trashList || []).find((x) => x.id === id)
  if (!f) return toast(((window.popT?window.popT("workflow:projectNotInTrash"):"这部片已经不在回收站里了")), true)
  const who = f.owner ? f.owner.name : '你自己'
  if (!confirm('永久删除《' + f.title + '》？\n\n' +
    '这是 ' + who + ' 的工程：' + f.shots + ' 镜，花过 ' + Math.round(Number(f.spend.points)) + ' 点。\n' +
    '库里那一行连同分镜、画布节点、连线、产物记录会被真删掉，' +
    '磁盘和云上的图和视频一起删。\n\n' +
    '按下去谁也变不回来 ——「恢复」那颗按钮从此对它无效。')) return
  const typed = prompt('确认要删，就把片名一字不差地打一遍：\n\n' + f.title)
  if (typed === null) return
  if (typed.trim() !== f.title) return toast('片名对不上，没删', true)
  try {
    const r = await api('/films/' + id + '/purge?title=' + encodeURIComponent(f.title), { method: 'DELETE' })
    const mb = r.bytes >= 1048576 ? (r.bytes / 1048576).toFixed(1) + ' MB'
      : r.bytes >= 1024 ? Math.round(r.bytes / 1024) + ' KB' : r.bytes + ' 字节'
    toast('已永久删除《' + r.title + '》：' + r.nodes + ' 个节点 · ' +
      r.files + ' 个文件 · ' + mb, 'ok')
    if (r.shareKept) {
      toast('他投在首页墙上的那块还挂着 —— 快照是独立一份，要撤去「审核」那一格撤', 'warn')
    }
    loadTrash()
    load()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}

/** 回收站里那颗「看工程」。跟 openFilm 的差别只有一件：先把这一部并进名单（见 adminFilm） */
window.openTrashFilm = (id) => {
  adminFilm = (trashList || []).find((f) => f.id === id) || null
  openFilm(id)
}

// ================================================================ 渲染分发

/**
 * 顶栏那块标题。**「能不能点」和「写的是什么」必须一次决定** ——
 * 它有四个写入点（资产屏、成员屏、render、一部片都没有那支），
 * 其中三个写的是「PopxTV」这种不是片名的东西。
 * 光挂个 onclick 判 view，光标和悬停底色还是会在那三屏上照常出现，
 * 人点下去没反应 —— 那种「看着能点其实不能」比不给点更糟。
 */
function setTitle(t, ren) {
  const h = $('#title')
  h.textContent = t
  const input = $('#projectTitle')
  if (input && document.activeElement !== input && !input.dataset.saving) input.value = t
  if (input) { input.disabled = !ren || roLocked() || !!input.dataset.saving; input.title = t }
  h.classList.toggle('pl-ren', !!ren)
  h.title = ren ? '点一下改名' : ''
}

function render() {
  // 成员屏跟当前是哪部片无关：标题和计数由自己的 load 写。
  if (view === 'members') return renderMembers()
  // 冻住记录的足迹（canvas.ts stallWatch）：卡在这一趟里的话，足迹停在 start、没有 end
  if (window.stallCrumb) window.stallCrumb('render', view + ' start')
  const { film, shots, spend, pending } = data
  // 影片墙上顶栏不该顶着某一部片的名字 —— 那部片只是「上次打开的」，
  // 而他此刻正在这一屏里挑片子，两个书名号对不上会让人以为自己已经进去了
  setTitle(view === 'films' ? 'PopxTV' : film.title, view !== 'films')
  $('#meta').textContent = view === 'films' ? films.length + ' 部影片'
    : (film.logline ? film.logline + ' · ' : '') +
      shots.length + ' 镜 · ' + Math.round(Number(spend.points)) + ' 点' +
      (pending ? ' · ' + pending + ' 个任务进行中' : '')
  /* loadOnce 里 syncHeader 跑在拉这部片**之前**，那一轮还不知道片主是谁。
     换片、切画布之后也一样 —— 所以数据落地这一刻要再对一次只读牌 */
  syncRo()
  if (view === 'canvas') renderCanvas()
  else if (view === 'table') renderTable()
  else renderFilms()
  // 故事板读的是同一份 data，所以每次重渲都得跟着刷 ——
  // 底下画布上刚跑完的那张图，盖在上面的这一层不能还写着「未出图」
  if (window.boardOn) renderBoard()
  /*
   * 开着的那张提示词窗跟着刷。**只刷徽标 / 状态 / 按钮，不碰输入框的值** ——
   * 合成是别的地方发起的也算数（另一个页面、画布、莎莎），
   * 那时候这张窗要自己长出「合成中 45%」，而不是等人关掉再打开。
   */
  if (pw) pwPaint()
  if (pwb) pwbPaint()
  if (window.stallCrumb) window.stallCrumb('render', 'end')
}

// 失焦即保存。写数据库的是字段，不是拼好的提示词 —— 改资产能传播到每一镜靠的就是这个。
document.addEventListener('focusout', async (e) => {
  const el = e.target
  if (!el.classList || !el.classList.contains('cell')) return
  // 节点自己的字段（param / nodeName）归 canvas.ts 那个 handler 管
  if (el.dataset.t !== 'shot' && el.dataset.t !== 'asset') return
  const field = el.dataset.f
  const isShot = el.dataset.t === 'shot'
  /**
   * 资产在内存里有**两份**：画布那份来自 GET /films/:id（data.assets），
   * 资产墙那份来自 GET /assets（assetList，见 loadAssets）。
   * 原来只有检视面板能改资产，那时手里永远是 data.assets 那一份，一份就够。
   * 现在改的入口挪到了资产墙上，而资产墙上 data 可能压根是 null（一部片都没建的人）——
   * 所以两份都要找，找到几份改几份。只改一份的话，切一下顶栏的视图，刚写的描述看着像没存上。
   */
  const rows = isShot
    ? [((data && data.shots) || []).find((s) => s.id === el.dataset.id)].filter(Boolean)
    : assetRows(el.dataset.id)
  if (!rows.length) return
  const src = rows[0]
  /**
   * 时长这一格：清空或者填了不是数的东西，都当「未定」（0，下单按模型默认档），
   * 不能让 NaN 出门 —— JSON 里 NaN 会变成 null，而这一列是 NOT NULL，
   * 用户看到的是一句「保存失败」，而他做的只是把格子擦干净。
   */
  const num = Number(String(el.textContent).trim())
  const val = field === 'durationSeconds'
    ? (Number.isFinite(num) && num > 0 ? num : 0)
    : el.textContent
  if (String(src[field] === undefined || src[field] === null ? '' : src[field]) === String(val)) return
  try {
    await api(isShot ? '/shots/' + src.id : window.assetEndpoint(src.id), {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ [field]: val }),
    })
    for (const r of rows) r[field] = val
    toast(((window.popT?window.popT("workbench:saved"):"已保存")))
    if (view === 'canvas') renderCanvas()
  } catch (err) { toast(((window.popT?window.popT("sourceAdmin:saveFailed"):"保存失败：")) + err.message, true) }
})

/**
 * 分镜表里那个「重抽」。
 *
 * 打的是**画布上绑这一镜的那个节点**，不是 /shots/:id/still 那条老路 ——
 * 老路径只读影片配置，你在节点上改的模型、画幅、提示词一个都不生效，界面还不告诉你。
 * 同一件事两个入口两种结果，是最难查的那类 bug。
 *
 * 节点被删掉的镜头**不偷偷回落老路径**，明说没有节点。
 * 悄悄用另一套参数把图出了，比不出更坏。
 */
window.gen = async (shotId, what) => {
  if (me && !me.canSpend) return topUp(me.reason)
  const type = what === 'motion' ? 'video' : 'image'
  const label = what === 'motion' ? '生视频' : '出图'
  const n = G().nodes.find((x) => x.type === type && x.refKind === 'shot' && x.refId === shotId)
  if (!n) return toast('这一镜在画布上没有' + label + '节点，先去画布上建一个', true)
  try {
    await post('/films/' + filmId + '/nodes/' + n.id + '/run')
    toast('已下单「' + (n.name || label) + '」，生成中…'); load()
  } catch (err) {
    if (err.needTopUp) return topUp(err.message)
    toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true)
  }
}

window.pick = async (id) => { await post('/artifacts/' + id + '/select'); load() }

/** 加一镜只增加结构化行；画布生成节点由后续显式动作创建。 */
window.addShot = async () => {
  if (!filmId) return toast('先建一部影片', true)
  try {
    const r = await api('/films/' + filmId + '/shots', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    toast('加了第 ' + r.shot.shotNumber + ' 镜；尚未创建图片或视频节点')
    load()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}

/** 删一镜：绑它的节点一起走，已生成的文件留在磁盘上 */
window.dropShot = async (id) => {
  const s = data.shots.find((x) => x.id === id)
  if (!confirm('删掉第 ' + s.shotNumber + ' 镜？\n\n' +
    '画布上绑这一镜的节点会一起删掉，后面的镜号自动往前排。\n' +
    '已经生成的图和视频文件留在磁盘上，不会删。')) return
  try {
    const r = await api('/shots/' + id, { method: 'DELETE' })
    toast('删了第 ' + s.shotNumber + ' 镜，连带 ' + r.removedNodes + ' 个节点')
    load()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}

/* ---------------------------------------------------------------- 看大图的灯箱
 *
 * 形状和「为什么不是对话框」写在 CSS 的 #lbox 那段上。
 * 这儿只管三件事：填内容、拖着挪、滚轮缩放。
 *
 * 缩放和平移是 cursor-grab 带出来的 —— 一张 4K 图铺在 80vh 里
 * 是缩着看的，「看大图」看不到原尺寸就等于没看。倍率和位移每次开都清零：
 * 上一张放大到 300% 拖到角落，下一张开出来还停在那儿的话，人会以为图裂了。
 */
let lbSrc = '', lbK = 1, lbX = 0, lbY = 0

const lbFit = () => {
  const el = $('#lbI')
  if (el) el.style.transform = 'translate(' + lbX + 'px,' + lbY + 'px) scale(' + lbK + ')'
}

const lbOpen = (src, inner) => {
  lbSrc = src; lbK = 1; lbX = 0; lbY = 0
  $('#lbI').innerHTML = inner
  lbFit()
  $('#lbox').classList.add('on')
}

window.lbClose = () => {
  $('#lbox').classList.remove('on')
  // 视频得**真的停下来**：只藏起来的话声音还在放，人得回来找一个看不见的东西
  $('#lbI').innerHTML = ''
  lbSrc = ''
}

window.zoom = (src) => lbOpen(src, '<img src="' + src + '" alt="">')

const openVideo = (src, title) => {
  if (!src) return toast('还没有视频', true)
  lbOpen(src, '<video src="' + src + '" controls autoplay></video>')
}

$('#lbDl').addEventListener('click', () => { if (lbSrc) location.href = lbSrc + '?download=1' })

// Esc 收摊。画布那份全局键盘在灯箱开着的时候会整支让开（canvas.ts 里那条注释），
// 所以这一处就是唯一收 Esc 的地方，不会两边抢
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !$('#lbox').classList.contains('on')) return
  e.preventDefault()
  window.lbClose()
})

// 点底那层空处收摊（壳自己就是遮罩）。点在画面或者按钮上不算
$('#lbox').addEventListener('mousedown', (e) => {
  if (e.target === $('#lbox') || e.target === $('#lbox').querySelector('.lb-w')) window.lbClose()
})

$('#lbS').addEventListener('wheel', (e) => {
  if (!$('#lbox').classList.contains('on')) return
  e.preventDefault()
  const k = Math.min(8, Math.max(1, lbK * (e.deltaY < 0 ? 1.12 : 1 / 1.12)))
  // 缩到 1 就把位移一起归零 —— 不然缩回去之后画面还偏在一边，看着像没缩回来
  if (k === 1) { lbX = 0; lbY = 0 }
  lbK = k
  lbFit()
}, { passive: false })

$('#lbS').addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !$('#lbI').firstChild) return
  // 视频那一档要留给控制条：按在 <video> 上不进拖拽，否则进度条拖不动
  if (e.target.tagName === 'VIDEO') return
  e.preventDefault()
  const sx = e.clientX - lbX, sy = e.clientY - lbY
  const st = $('#lbS')
  st.classList.add('grab')
  const mv = (ev) => { lbX = ev.clientX - sx; lbY = ev.clientY - sy; lbFit() }
  const up = () => {
    st.classList.remove('grab')
    removeEventListener('mousemove', mv); removeEventListener('mouseup', up)
  }
  addEventListener('mousemove', mv); addEventListener('mouseup', up)
})

// ================================================================ 分享到首页

/**
 * 分享弹窗（顶栏「分享」那一颗）。
 *
 * 四句话是必须写在人眼前的，不能只写在代码注释里：
 *
 * 1. **发的是快照。** 之后改自己的片子，墙上那块不跟着变 —— 要顶上去得再按一次「更新分享」。
 *    别人正照着这份模板开工，作者手一改就把人家的底图换掉，那不叫分享。
 * 2. **图会被拷进公开目录，撤下也不删。** 撤下只是从墙上摘掉，
 *    已经复制走的人画布上还指着那些文件。所以「分享」这一下是不可逆的公开，得先说清楚。
 * 3. **不带视频、不带资产绑定、不带运行记录。** 免得有人以为分享 = 把成片发出去了。
 * 4. **要过所有者那一关。** 成员投的稿先进队列，通过了才上墙；
 *    这件事得在按下去之前说，不然人按完去首页找不到自己那块，只会以为坏了。
 */
window.openShare = () => {
  if (!data) return toast('先进一部片子', true)
  /* 10-13 起是发布面板（share-composer.ts）：挑视频、封面、标题、开不开放模板。原来那段「整张画布拍快照、同一个 id 覆盖更新」的说明框撤了 */
  shcOpen({ filmId })
}

/*
 * 「分享与发布」浮层（2026-10-15：一个入口两条路，各一句话说清谁看得到）。
 * 发布到首页还是走原来那个发布面板；分享链接是新的：链接固定、不带令牌，谁能打开由「谁能打开」那一格决定，默认只有自己。
 */
const SHM_I = {
  pub: '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="6.6"/><path d="M2.6 9h12.8M9 2.4c1.9 1.8 2.8 4 2.8 6.6S10.9 13.8 9 15.6M9 2.4C7.1 4.2 6.2 6.4 6.2 9s.9 4.8 2.8 6.6"/></svg>',
  link: '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M7.6 10.4a3 3 0 0 0 4.2 0l2.4-2.4a3 3 0 0 0-4.2-4.2l-.9.9M10.4 7.6a3 3 0 0 0-4.2 0L3.8 10a3 3 0 0 0 4.2 4.2l.9-.9"/></svg>',
}
window.shareMenu = (ev) => {
  const el = $('#shm')
  if (!el) return
  if (!el.hidden) return shmClose()
  if (!data) return toast('先进一部片子', true)
  const b = ev.currentTarget.getBoundingClientRect()
  const row = (k, ic, t, d) => '<button class="shm-row" onclick="shmPick(\'' + k + '\')"><span class="shm-ic">' + ic + '</span><span class="shm-t"><b>' + t + '</b><i>' + d + '</i></span></button>'
  el.innerHTML = ("<div class=\"shm-col\"><div class=\"shm-h\">" + (window.popH?window.popH("workflow:sharePublish"):"分享与发布") + "</div>")
    + row('pub', SHM_I.pub, '发布到 TV Show', '把作品和做法放到首页，让更多人看到。')
    + row('link', SHM_I.link, '分享链接', '拿到链接的人能看这张画布，也能复制一份。') + '</div>'
  el.style.top = Math.round(b.bottom + 8) + 'px'
  el.style.right = Math.max(8, Math.round(innerWidth - b.right)) + 'px'
  el.hidden = false
  setTimeout(() => document.addEventListener('pointerdown', shmOutside, true))
}
function shmOutside(e) { if (!e.target.closest || !e.target.closest('#shm')) shmClose() }
function shmClose() {
  const el = $('#shm')
  if (el) el.hidden = true
  document.removeEventListener('pointerdown', shmOutside, true)
}
window.shmPick = (k) => { shmClose(); return k === 'pub' ? openShare() : openShareLink() }

/*
 * 「分享链接」弹窗（尺寸见 CSS 那段注释）：头 + ✕、链接框 + 反色「复制链接」、分隔线、
 * 「访问权限」一行（左标签、右 160 宽下拉，向上弹两项），选了即存、没有保存钮；没有说明文字。
 */
const SHL_I = {
  x: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8"/></svg>',
  copy: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V3.7a1.2 1.2 0 0 0-1.2-1.2H3.7a1.2 1.2 0 0 0-1.2 1.2v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8"/></svg>',
  down: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>',
}
const SHL_SCOPE = [['public', '登录的人都能看'], ['private', '只有我']]
window.openShareLink = async () => {
  if (!data || !data.film) return toast('先进一部片子', true)
  const fid = data.film.id
  const link = location.origin + '/canvas?film=' + encodeURIComponent(fid)
  let policy = data.access || 'private'
  try { policy = (await api('/films/' + fid + '/access')).policy } catch (err) { /* 拿不到就按刚才那份 */ }
  const d = $('#shlDlg')
  const label = (p) => (SHL_SCOPE.find((x) => x[0] === p) || SHL_SCOPE[1])[1]
  d.innerHTML =
    (("<div class=\"shl-hd\">" + (window.popH?window.popH("workflow:shareLink"):"分享链接") + "<button class=\"shl-x\" type=\"button\" aria-label=\"") + (window.popH?window.popH("workbench:close"):"关闭") + "\" onclick=\"shlClose()\">") + SHL_I.x + '</button></div>' +
    '<div class="shl-b1"><div class="shl-row"><div class="shl-url"><span id="shlUrl">' + esc(link) + '</span></div>' +
      '<button class="shl-copy" type="button" id="shlCopy">' + SHL_I.copy + '<span>复制链接</span></button></div></div>' +
    '<div class="shl-sep"></div>' +
    '<div class="shl-b2"><div class="shl-t">访问权限</div><div class="shl-line"><span class="shl-lbl">谁能打开</span>' +
      '<span class="shl-pick"><button class="shl-sel" type="button" id="shlSel" aria-haspopup="listbox" aria-expanded="false"><span id="shlVal">' + esc(label(policy)) + '</span>' + SHL_I.down + '</button>' +
      '<div class="shl-dd" id="shlDd" role="listbox" hidden>' + SHL_SCOPE.map((x) => '<button class="shl-op' + (x[0] === policy ? ' on' : '') + '" type="button" role="option" data-v="' + x[0] + '">' + esc(x[1]) + '</button>').join('') + '</div></span>' +
    '</div></div>'
  const dd = $('#shlDd'), sel = $('#shlSel')
  const ddShow = (on) => { dd.hidden = !on; sel.setAttribute('aria-expanded', on ? 'true' : 'false') }
  sel.onclick = (e) => { e.stopPropagation(); ddShow(dd.hidden) }
  d.onclick = (e) => {
    if (e.target === d) return shlClose()      // 点到弹窗外那层（backdrop）就关
    if (!e.target.closest('#shlDd') && !e.target.closest('#shlSel')) ddShow(false)
  }
  dd.onclick = async (e) => {
    const op = e.target.closest('.shl-op')
    if (!op) return
    ddShow(false)
    const want = op.dataset.v
    if (want === (data.access || policy)) return
    try {
      const r = await api('/films/' + fid + '/access', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ policy: want }) })
      data.access = r.policy
      $('#shlVal').textContent = label(r.policy)
      dd.querySelectorAll('.shl-op').forEach((b) => b.classList.toggle('on', b.dataset.v === r.policy))
      toast(r.policy === 'public' ? '已打开：拿到链接的人都能看' : '已收回：只有你自己打得开')
    } catch (err) { toast('没改成：' + err.message, true) }
  }
  $('#shlCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(link); toast(((window.popT?window.popT("gallery:linkCopied"):"链接已复制"))) }
    catch (err) {
      const r = document.createRange(); r.selectNodeContents($('#shlUrl'))
      const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r)
      toast('没复制上，链接已选中，按 Ctrl+C 复制', true)
    }
  }
  data.access = policy
  d.showModal()
}
window.shlClose = () => { const d = $('#shlDlg'); if (d && d.open) d.close() }

/* 看别人分享来的画布时，顶栏那颗「复制项目」：整份复制到自己名下，复制完直接打开那一份 */
window.shareCopyFilm = async () => {
  if (!data || !data.film) return
  const b = $('#shareCopy')
  if (b) b.disabled = true
  try {
    const r = await api('/films/' + data.film.id + '/copy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    toast('复制好了：《' + r.film.title + '》，正在打开')
    location.href = '/canvas?film=' + encodeURIComponent(r.film.id)
  } catch (err) { toast('没复制成：' + err.message, true) }
  finally { if (b) b.disabled = false }
}

// ================================================================ 导出

/**
 * 导出弹窗。两件事：拿走拼好的成片，或者把整部片打成一个包带走。
 *
 * 为什么整片打包值得单开一个入口：一部 12 镜的片子是 25 个文件，
 * 一个个右键另存是 25 次操作，而且存下来全是内容哈希文件名，回头分不清哪个是哪个。
 * 「东西是你的」这句话要能兑现，就得有一个「整个带走」的按钮。
 */
window.openExport = async () => {
  if (!data) return toast('先进一部片子', true)
  const outs = data.outputs || []
  const cur = 'draft'
  const other = cur === 'final' ? 'draft' : 'final'
  const label = (t) => t === 'final' ? '成片档' : '草稿档'
  $('#dlgT').textContent = '导出《' + data.film.title + '》'
  $('#dlgB').innerHTML =
    '<div class="lbl">拼好的成片</div>' +
    (outs.length
      ? outs.map((o) =>
          // 文件名也要露出来：同一档可能拼过好几次（成片节点各拼各的），
          // 光有「草稿档 5.2 MB」两行长得一模一样，分不清该下哪个
          '<div class="out"><b>' + label(o.tier) + '</b>' +
          '<span class="dim" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
            esc(o.path.split('/').pop()) + ' · ' + (o.size / 1048576).toFixed(1) + ' MB · ' +
            new Date(o.at).toLocaleString(window.__POPXTV_I18N__?.locale || 'zh-CN', { hour12: false }) + '</span>' +
          '<button class="primary" onclick="dl(\'' + esc(o.path) + '\')">下载 mp4</button></div>').join('')
      : '<p class="dim">还没拼过成片。去画布上的「成片」节点点一下「拼成片」，拼好了这里就能下。</p>') +
    '<div class="lbl" style="margin-top:18px">整部片打包（ZIP）</div>' +
    '<p class="dim" style="margin:4px 0 0;line-height:1.9">' +
      '每一镜<b>当前选中</b>的静帧和视频、已经拼好的成片，再加一份写明哪个文件是哪一镜的清单。<br>' +
      '装的就是你在页面上看到的这一版 —— 想换版本，回画布上选中另一版再导一次。</p>' +
    '<div class="go">' +
      '<button class="primary" id="zip-' + cur + '" onclick="dlZip(\'' + cur + '\')">' +
        '打包' + label(cur) + '<span class="dim" data-sz></span></button>' +
      '<button id="zip-' + other + '" onclick="dlZip(\'' + other + '\')">' +
        '打包' + label(other) + '<span class="dim" data-sz></span></button>' +
    '</div>'
  $('#dlg').showModal()
  // 先问一次大小：让人知道自己点下去的是 8 MB 还是 800 MB，也顺手把云端的文件拉回本地
  probeZip(cur); probeZip(other)
}

/** HEAD 同一条路由：服务端只回头不回体，Content-Length 就是包的准确大小 */
async function probeZip(tier) {
  const btn = $('#zip-' + tier)
  if (!btn) return
  const sz = btn.querySelector('[data-sz]')
  sz.textContent = ' · 算大小…'
  try {
    const r = await fetch('/api/films/' + filmId + '/zip?tier=' + tier, { method: 'HEAD' })
    if (!r.ok) {
      btn.disabled = true
      sz.textContent = r.status === 409 ? ' · 这一档还没东西' : ' · 打不了（' + r.status + '）'
      return
    }
    const n = Number(r.headers.get('content-length') || 0)
    sz.textContent = ' · 约 ' + (n / 1048576).toFixed(1) + ' MB'
  } catch (err) {
    sz.textContent = ''
  }
}

window.dlZip = (tier) => { location.href = '/api/films/' + filmId + '/zip?tier=' + tier }


// ================================================================ 载入

/**
 * 「新建」做成画布路由指令：画布壳先出现，workspace 和默认画布随后创建，
 * 成功后再用真实 id 替换地址。这里的 film 就是我们的 workspace，films.create 会同时
 * 配好「画布 1」，所以一趟 POST 就是一次组合创建。
 *
 * history.state 里的 intent 跨刷新保留，但不会出现在分享地址里。它同时作为服务端幂等键：
 * 如果创建已经落库、只是回包丢了，刷新或重试拿回的是同一部片，不会再多建一部。
 */
const CREATE_INTENT_STATE = 'popxCreateFilmIntent'
let createOperation = null

function createIntent() {
  const cur = history.state && typeof history.state === 'object' ? history.state : {}
  let id = typeof cur[CREATE_INTENT_STATE] === 'string' ? cur[CREATE_INTENT_STATE] : ''
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() :
      Date.now().toString(36) + Math.random().toString(36).slice(2)
    history.replaceState(Object.assign({}, cur, { [CREATE_INTENT_STATE]: id }), '', location.href)
  }
  return id
}

function paintFilmCreation(err) {
  const box = $('#createWait')
  box.classList.add('on')
  box.classList.toggle('bad', Boolean(err))
  $('.cr-in b').textContent = err ? '项目创建失败' : ((window.popT?window.popT("workflow:creatingProject"):"正在创建项目"))
  $('.cr-in span').textContent = err ? String(err.message || err) : ((window.popT?window.popT("workflow:canvasWillOpen"):"画布准备好后会自动进入"))
  setTitle(err ? '项目创建失败' : ((window.popT?window.popT("workflow:creatingProject"):"正在创建项目")), false)
  $('#meta').textContent = err ? '可以直接重试' : '正在准备画布…'
}

function createIntentIsCurrent(id) {
  const q = new URLSearchParams(location.search)
  const s = history.state && typeof history.state === 'object' ? history.state : {}
  return q.get('newProject') === 'true' && q.get('createWorkspace') === 'true' &&
    s[CREATE_INTENT_STATE] === id
}

const HOME_AGENT_DRAFT_KEY = 'popxtv.home-agent-draft.v1'
let homeAgentStarting = false
/** 创建项目完成后，把首页保存的第一句话交给画布 Agent；正文永远不放进 URL。 */
async function startHomeAgentDraft() {
  const q = new URLSearchParams(location.search)
  if (q.get('homeAgent') !== '1' || !filmId || homeAgentStarting) return false
  let draft = null
  try { draft = JSON.parse(sessionStorage.getItem(HOME_AGENT_DRAFT_KEY) || 'null') } catch { draft = null }
  const text = draft && typeof draft.text === 'string' ? draft.text.trim().slice(0, 4000) : ''
  // 首页挂上的 Skill 芯片（只带 id 和显示用的几格，正文由服务端按 id 取）
  const skills = draft && Array.isArray(draft.skills) ? draft.skills.filter((s) => s && typeof s.id === 'string' && s.id).slice(0, 3) : []
  if (!text && !skills.length) {
    try { sessionStorage.removeItem(HOME_AGENT_DRAFT_KEY) } catch {}
    q.delete('homeAgent')
    history.replaceState(history.state, '', q.toString() ? location.pathname + '?' + q.toString() : location.pathname)
    return false
  }
  if (typeof window.agtStartFromHome !== 'function') {
    setTimeout(startHomeAgentDraft, 80)
    return false
  }
  homeAgentStarting = true
  try {
    const ok = await window.agtStartFromHome(text, skills)
    if (!ok) return false
    try { sessionStorage.removeItem(HOME_AGENT_DRAFT_KEY) } catch {}
    q.delete('homeAgent')
    history.replaceState(history.state, '', q.toString() ? location.pathname + '?' + q.toString() : location.pathname)
    return true
  } finally { homeAgentStarting = false }
}

async function startFilmCreation() {
  if (!creatingFilm) return
  if (createOperation) return createOperation
  paintFilmCreation(null)
  const intent = createIntent()
  createOperation = (async () => {
    let made
    try {
      made = await api('/films', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'create-film:' + intent },
        body: JSON.stringify(createFolderId ? { folderId: createFolderId } : {}),
      })
    } catch (err) {
      createOperation = null
      paintFilmCreation(err)
      return
    }
    // commit gate：请求回来时，账号页可能已经跳走，
    // 或这条创建指令已经被另一条路由替换；旧请求不能再接管当前画布。
    if (!createIntentIsCurrent(intent)) return

    filmId = made.id
    canvasId = ''
    creatingFilm = false
    document.body.classList.remove('creating-film')
    $('#createWait').classList.remove('on', 'bad')
    const nextState = history.state && typeof history.state === 'object'
      ? Object.assign({}, history.state) : {}
    delete nextState[CREATE_INTENT_STATE]
    // 首页带过来的两个记号（第一句话交给 Agent、资源库勾的那几张）跟着换过去的地址走，载完各自去取
    const was = new URLSearchParams(location.search)
    history.replaceState(nextState, '', '/canvas?film=' + encodeURIComponent(filmId) +
      (was.get('homeAgent') === '1' ? '&homeAgent=1' : '') +
      ['libAdd', 'libIds', 'libName'].map((k) => (was.get(k) ? '&' + k + '=' + encodeURIComponent(was.get(k)) : '')).join(''))
    try {
      await load()
      fitView()
      /* 新建的项目落到画布时 Agent 面板**默认打开**（用户 2026-09-23 要的）。
         首页带着第一句话进来的那条路
         agtStartFromHome 自己会开面板并把话发出去，不在这儿重复开 */
      const fromHome = await startHomeAgentDraft()
      const quick = was.get('quickStart')
      if (!fromHome && ['assistant','script','breakdown'].includes(quick) && typeof window.obCanvasStart === 'function') await window.obCanvasStart(quick)
      else if (!fromHome && typeof window.agtOpenForNewProject === 'function') await window.agtOpenForNewProject()
      // 首页资源库勾的那几张：排在面板展开之后，镜头才按被面板让过之后的视口框
      await window.libHandoff?.()
    } catch (err) {
      toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true)
    }
  })()
  return createOperation
}

window.retryFilmCreation = () => startFilmCreation()

/**
 * 欢迎页。第一次登录弹一次，之后再也不弹。
 *
 * 「看过了」记在账号上（PATCH /api/me），不是 localStorage —— 换台机器再弹一遍
 * 就等于没记住。**先写库再关**，反过来的话他手一抖刷新页面，这一屏又回来了。
 */
window.welcomeGo = async (href) => {
  $('#welcome').classList.remove('on')
  try {
    await api('/me', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ welcomed: true }),
    })
  }
  catch (err) { /* 记不上就下次再弹一次，比在这儿拦着他进不去强 */ }
  if (href) location.href = href
}

/**
 * **只问「这几个任务此刻到哪了」** —— 进度不再从整份影片负载里捎带。
 *
 * 体里带 taskIds 数组，**任务一完就停**。
 *
 * 我们原来没有这条路：要百分比只能整拉这部片（图、边、产物、资产、账一起下来），
 * 于是「看一眼进度」每 4 秒付一次整份负载的钱。现在整拉退到 20 秒一棒，
 * 百分比走这条窄路，**而且任务一落地立刻整拉一次** ——
 * 所以「跑完了界面多久才变」反倒从最坏 4 秒缩到 2 秒出头。
 *
 * 停轮的判据：**看响应里的 status 变没变终态**，不是看「这一轮结束了」。
 */
async function pollTasks() {
  taskTimer = null
  if (!taskIds.length) return
  let out = null
  try {
    out = await api('/progress', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ taskIds }),
    })
  } catch (err) {
    // 这一趟没拉到不算数，下一棒照排（api 自己已经扛过 90 秒重连，走到这儿是真没戏了）
    taskTimer = setTimeout(pollTasks, TASK_POLL_MS)
    return
  }
  const p = (out && out.progresses) || {}
  /*
   * **合进 data.progress 就完事，不重画。** 进度只有 tickGen（canvas.ts）在读，
   * 它自己 1 秒一跳，只改 .n-pct / .n-eta / .n-msg 三个字。
   * 在这儿 render() 一次就是整卡 diff —— 那正是这条窄路要省掉的东西。
   */
  const previous = (data && data.progress) || {}
  const candidatesChanged = taskIds.some(id => p[id] && ((p[id].candidateSavedCount || 0) !== (previous[id]?.candidateSavedCount || 0)))
  if (data) data.progress = Object.assign({}, previous, p)
  const live = taskIds.filter((id) => {
    const st = p[id] && p[id].status
    return st === 'pending' || st === 'running' || !!p[id]?.candidatePending
  })
  // 响应里没这一条（被删了、越权、已归档）也算落地，不能让它把这条链一直吊着
  if (live.length < taskIds.length || candidatesChanged) {
    taskIds = live
    clearTimeout(timer)
    load().catch(() => {})
    return
  }
  taskTimer = setTimeout(pollTasks, TASK_POLL_MS)
}

/**
 * 在途任务变了就重新对一次。整拉每回来一次调一遍，幂等 —— 已经在轮的不重新点火。
 */
function syncTaskPoll() {
  const P = (data && data.progress) || {}
  // node: 开头那一份是同一条的别名（server.ts 的 filmProgress 挂了两把钥匙），
  // 不去掉的话同一个任务会被问两遍
  taskIds = Object.keys(P).filter((k) => k.indexOf('node:') !== 0)
  if (!taskIds.length) { clearTimeout(taskTimer); taskTimer = null; return }
  if (!taskTimer) taskTimer = setTimeout(pollTasks, TASK_POLL_MS)
}

/**
 * 轮询链的一环**必须自己负责把下一棒排出去**。
 *
 * 原来只在成功路径上排下一棒：中间任何一个 api() 抛了，
 * 这条链就断在那儿，之后页面永远停在旧数据上 —— 用户唯一的出路是手动刷新。
 * 重启正好会制造这种一次性失败，那就等于「重启会把人打断」。
 * api() 已经扛了 90 秒的重连，扛不住也只是这一轮没拉到，下一轮照排。
 */
async function load() {
  try { await loadOnce() } catch (err) {
    clearTimeout(timer)
    timer = setTimeout(load, 5000)
    throw err
  }
}

async function loadProjectDetail() {
  const requestedFilm = filmId
  try {
    return await api('/films/' + encodeURIComponent(requestedFilm) + (canvasId ? '?canvas=' + encodeURIComponent(canvasId) : ''))
  } catch (err) {
    // 浏览器恢复的旧书签可能指向已删除或无权访问的项目。
    // 只处理详情接口的 404；断网和服务异常仍由 load() 重试。
    if (err.status !== 404 || filmId !== requestedFilm) throw err
    clearTimeout(timer)
    try { localStorage.removeItem(cvKey(requestedFilm)) } catch {}
    location.replace('/project')
    return null
  }
}

async function loadOnce() {
  // 足迹：整拉是 20 秒一趟的定时器 / 切回标签页 / 助手收尾触发的，原来哪条都看不见
  if (window.stallCrumb) window.stallCrumb('load', document.hidden ? 'start hidden' : 'start')
  me = await api('/me'); renderWho()
  obSetState(me.onboarding)
  enterRequestedAdmin()
  // 新引导由非阻塞的快速开始卡承接；旧欢迎弹层仅兼容尚无 onboarding 字段的服务端。
  if (me && !me.onboarding && me.welcomed === false && view !== 'members' && new URLSearchParams(location.search).get('embed') !== '1') $('#welcome').classList.add('on')
  await loadSpecs()
  films = await api(filmsUrl())
  /* 回收站点进来的那一部不在名单里（名单只列活着的），并进来，否则下面两条
     「一部都没有」和「名单里没有就退回 films[0]」都会把他弹走。见 adminFilm */
  // An explicit project link is authorized by its detail endpoint, not by the personal list.
  let linkedProject = null
  if (filmId && !films.some(f => f.id === filmId)) {
    linkedProject = await loadProjectDetail()
    if (!linkedProject) return
    films = films.concat([linkedProject.film])
  }
  if (adminFilm && !films.some((f) => f.id === adminFilm.id)) films = films.concat([adminFilm])
  if (!films.length) {
    // data 不清的话，下面 setView 会拿刚删掉那部片的旧数据再渲一遍标题 —— 片没了，标题还在
    data = null; filmId = ''
    setTitle('PopxTV', false)
    $('#meta').textContent = '还没有影片'
    /**
     * 「一部片都没有」不等于「只能待在影片墙」。
     * 手册第 1 步产出的资产和定妆照恰恰是在建片**之前**，这时候把人踢回影片墙，
     * 他刚花掉的点数就又看不见了 —— 这正是这一屏被补出来的那个事故。
     */
    // 成员屏不需要影片；其余旧视图一律回影片墙。
    syncTaskPoll()   // data 已经清成 null，这一句把窄路那条链一起收掉
    setView(view === 'members' ? view : 'films')
    if (view === 'films') {
      /**
       * 一部片都没有时才多拉这一次：着陆区要判「是真的什么都没有，还是资产已经建好了」。
       * 这里**故意不带 ?all=1** —— 着陆区那句话是「**你的** AI 已经建好 N 个资产了」，
       * 混进别人的资产就成了假话。资产屏上那个开关是另一回事。
       */
      if (assetList === null) { try { assetList = await api('/assets?manage=1') } catch (err) { assetList = [] } }
      renderFilms()
    }
    return
  }
  if (!filmId || !films.some((f) => f.id === filmId)) filmId = films[0].id
  syncHeader()
  data = linkedProject || await loadProjectDetail()
  // 足迹：数据回来了。停在 load start、没有这一条 = 请求没回来；有这一条、没有 render start = 卡在中间那几步
  if (window.stallCrumb) window.stallCrumb('load', data ? 'got' : 'empty')
  if (!data) return
  // 服务端说了算：我们发的可能是一张已经被删掉的。它回哪张就记哪张
  if (data.canvasId && data.canvasId !== canvasId) {
    canvasId = data.canvasId
    localStorage.setItem(cvKey(filmId), canvasId)
  }
  renderCanvasPick()
  render()
  syncTaskPoll()
  // 有任务在跑就快轮询，闲着就慢下来，别把服务打满
  clearTimeout(timer)
  /*
   * **闲着 + 页面在后台 = 这一棒不排。**
   *
   * 我们没有 WebSocket 推的通道，闲时轮询是「别人改了东西我这儿也能看见」的唯一来源，
   * 整条砍掉是降级 —— 所以只砍**证明没人在看**的那一段。
   *
   * 一次 loadOnce 是四个请求（me / 规格 / 影片列表 / 这部片），
   * 一个后台标签页挂一夜就是 4×3×60×8 ≈ 5760 个。停掉它没有任何人看得见差别：
   * 切回来的 visibilitychange 会立刻补一次，拿到的还比中途那些更新。
   *
   * **有任务在跑的那一档照旧轮** —— 它不只是画进度，
   * 跑完了要弹通知，人正因为不想盯着才切走的。
   * （那一档原来是 4 秒；进度挪到 pollTasks 那条窄路之后退到 20 秒，见下面那段。）
   */
  /*
   * **合成中也算「有事在跑」**：它不是任务表里的 job（没有 jobId、不落库），
   * 但界面上那一格正显示「合成中 45%」，20 秒一跳的话那个数看着像卡住了。
   * 后台标签页那条也一样 —— 跑完要弹一句，人正因为不想盯着才切走的。
   */
  const busy = data.pending || data.composing
  if (!busy && document.hidden) { idleSuspended = true; return }
  idleSuspended = false
  /*
   * **有任务在途时整拉退到 20 秒。** 那一档原来 4 秒，付的是「拿百分比」这一件事的钱，
   * 而百分比现在走 pollTasks 那条 2.13 秒的窄路（一趟只有几个字段），
   * 落地了还会立刻插一次整拉 —— 所以看得见的那两件事（数字在跳、跑完了变样）都更快，
   * 省掉的是每 4 秒一份完整影片负载和随之而来的整卡 diff。
   *
   * **合成中是例外，仍然 4 秒。** 它不是任务表里的 job（没有 jobId、不落库），
   * 窄路上根本没有它的 id 可问，只剩整拉这一条路；
   * 20 秒一跳的话界面上那句「合成中 45%」看着像卡住了。
   */
  timer = setTimeout(load, busy && !taskIds.length ? 4000 : 20000)
}

/**
 * 顶栏那颗画布下拉。**这是入口之一**；另一个在节点目录里（renderDirCanvases），
 * 两个共用下面这几个函数，别在那边重写一套。
 *
 * 「节点目录里也能切」，
 * 理由是节点目录本来就是「这张图上有什么」的那一栏，人在那儿找卡找不到时，
 * 第一个该问的正是「是不是在另一张画布上」。
 */
function renderCanvasPick() {
  const list = (data && data.canvases) || []
  const cur = list.find((c) => c.id === canvasId) || list[0]
  if ($('#cvNm')) $('#cvNm').textContent = cur ? cur.name : ((window.popT?window.popT("workbench:canvas"):"画布"))
  const pop = $('#cvPop')
  if (!pop) return
  if (pop.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return
  document.querySelector('.cv-actions')?.remove()
  pop.innerHTML =
    ("<div class=\"cv-head\"><span>" + (window.popH?window.popH("workbench:canvas"):"画布") + "</span><span class=\"spacer\"></span>") +
    '<button class="cv-add" id="cvAdd" title="新建画布">' +
    '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M9 3.5v11M3.5 9h11"/></svg></button></div>' +
    '<div class="cv-list">' + list.map((c) => {
      const on = c.id === canvasId
      return '<div class="cv-row" data-cv="' + c.id + '">' +
        '<button class="cv-select" aria-label="切换到画布 ' + esc(c.name) + '"' + (on ? ' aria-current="true"' : '') + '><span class="cv-nm">' + esc(c.name) + '</span></button>' +
        (on ? '<span class="cv-ok">✓</span>' : '') +
        '<button class="cv-more" data-more="' + c.id + '" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false">⋯</button></div>'
    }).join('') + '</div>'
}

const cvOpen = (on) => {
  const pop = $('#cvPop')
  if (!pop) return
  pop.classList.toggle('on', on)
  $('#cvBtn').setAttribute('aria-expanded', String(on))
  if (!on) { document.querySelector('.cv-actions')?.remove(); document.querySelectorAll('.cv-more').forEach(e=>e.setAttribute('aria-expanded','false')) }
  const a = $('#cvArrow')
  if (a) a.style.transform = on ? 'rotate(180deg)' : ''
}

/**
 * 就地起名。**建和改名共用这一个** —— ＋ 是「插一行 + 原地输入」，
 * 改名也照这个形状，两件事一个手感。
 *
 * 提交条件是回车**或失焦**，Esc 撤销。空名字当撤销处理，不是报错：
 * 用户把字删光多半是想放弃，弹个「不能为空」拦在那儿只会让他找不到出口。
 */
function cvEdit(row, preset, done) {
  const keep = row.innerHTML
  row.innerHTML = '<input>'
  const inp = row.querySelector('input')
  inp.value = preset
  inp.focus(); inp.select()
  let over = false
  const finish = (ok) => {
    if (over) return
    over = true
    const v = inp.value.trim()
    if (!ok || !v) { if (keep) row.innerHTML = keep; else row.remove(); return }
    if (!v) { row.innerHTML = keep; return }
    row.innerHTML = keep
    done(v)
  }
  inp.onkeydown = (e) => {
    e.stopPropagation()
    if (imeKey(e)) return
    if (e.key === 'Enter') { e.preventDefault(); finish(true) }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
  }
  inp.onblur = () => finish(true)
  inp.onclick = (e) => e.stopPropagation()
}

/**
 * 换一张画布。和 switchFilm 一样是「换了一张图」：选中、撤销栈、本地坐标全部作废。
 * 不清的话会拿上一张的坐标去画这一张 —— 卡片会在正确的位置上闪出错误的残影。
 */
window.switchCanvas = (id) => {
  if (!id || id === canvasId) { cvOpen(false); return false }
  canvasId = id
  const url = new URL(location.href); url.searchParams.set('canvas',id); history.replaceState(null,'',url.href)
  localStorage.setItem(cvKey(filmId), canvasId)
  selN.clear(); selE.clear(); pos.clear(); pinned.clear()
  graphEpoch++; graphSaveFailed = false; undoStack.length = 0; redoStack.length = 0
  lastSig = null; nodeHtml.clear()
  cvOpen(false)
  load().then(() => fitView())
  return true
}

window.newCanvas = async (name) => {
  const r = await api('/films/' + filmId + '/canvases', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: name || '' }),
  })
  data.canvases = r.canvases
  // 建完直接切过去：他没别的理由建一张画布
  window.switchCanvas(r.canvas.id)
}

window.renameCanvas = async (id, name) => {
  await api('/films/' + filmId + '/canvases/' + id, {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  const c = (data.canvases || []).find((x) => x.id === id)
  if (c) c.name = name
  renderCanvasPick(); renderDirCanvases()
}

window.delCanvas = async (id) => {
  const c = (data.canvases || []).find((x) => x.id === id)
  if (!c) return
  /*
   * 数量先问一次服务端再问用户 —— 「连带删掉 N 个节点」这句里的 N 必须是真的。
   * 前端这份 data.graph 只有当前那一张，别的画布上有多少卡它根本不知道，
   * 拿它去凑一个数就是骗人。所以走一次 GET /canvases 之后……
   *
   * 其实不用：DELETE 的响应里就带着 nodes。但确认要在删之前问。
   * 折中是直接问「删掉《X》？上面的卡会一起删掉」——
   * 不报数，因为报不准的数比不报更坏。
   */
  if (!confirm('删掉画布《' + c.name + '》？上面的卡片和连线会跟着一起删掉，撤不回来。')) return
  // confirm= 是服务端那道闸要的（非空画布才查）。上面这一问就是「一字不差」那一下，
  // 名字从我们自己的清单里取，不用再让人打一遍
  const r = await api('/films/' + filmId + '/canvases/' + id +
    '?confirm=' + encodeURIComponent(c.name), { method: 'DELETE' })
  data.canvases = r.canvases
  toast('已删掉《' + c.name + '》' + (r.nodes ? '，连带 ' + r.nodes + ' 个节点' : ''))
  if (id === canvasId) {
    // 删的正是当前这张：切到剩下的第一张，别停在一个已经不存在的 id 上
    canvasId = ''
    localStorage.removeItem(cvKey(filmId))
    load().then(() => fitView())
  } else {
    renderCanvasPick(); renderDirCanvases()
  }
}

/**
 * ＋ 在清单最上面插一行草稿，回车（或失焦）才落库
 * —— 点 ＋ 时一条请求都不发。
 *
 * **建画布只有这一条路。** 顶栏那颗 ＋ 和节点目录那颗画布下拉标题行右边的 ＋
 * 都走它，后者顺手把顶栏这颗下拉打开 —— 让人看得见自己正在往哪儿打字，
 * 也免得两个入口各自实现一次「建完叫什么名字」。
 */
window.newCanvasDraft = () => {
  cvOpen(true)
  const pop = $('#cvPop')
  const row = document.createElement('div')
  row.className = 'cv-row'
  const list = pop.querySelector('.cv-list')
  list.insertBefore(row, list.firstChild)
  const n = ((data.canvases || []).length + 1)
  cvEdit(row, '画布 ' + n, (v) => window.newCanvas(v).catch((err) => toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true)))
}

function cvMore(button) {
  document.querySelector('.cv-actions')?.remove()
  document.querySelectorAll('.cv-more').forEach(e => e.setAttribute('aria-expanded','false'))
  const id = button.dataset.more, c = data.canvases.find(c => c.id === id)
  if (!c) return
  button.setAttribute('aria-expanded','true')
  const menu = document.createElement('div'); menu.className = 'cv-actions'; menu.setAttribute('role','menu')
  menu.innerHTML = '<button role="menuitem" data-action="open">在新窗口打开</button><button role="menuitem" data-action="rename">重命名画布</button><button role="menuitem" data-action="copy">复制画布</button><button role="menuitem" data-action="delete"' + (data.canvases.length < 2 ? ' disabled title="项目至少保留一张画布"' : '') + '>删除画布</button>'
  document.body.appendChild(menu)
  const rect = button.getBoundingClientRect()
  menu.style.left = Math.max(8,Math.min(rect.right+6,innerWidth-188))+'px'
  menu.style.top = Math.max(8,Math.min(rect.top,innerHeight-menu.offsetHeight-8))+'px'
  menu.onclick = async e => {
    e.stopPropagation()
    const action = e.target.closest('[data-action]')?.dataset.action
    if (!action) return
    menu.remove(); button.setAttribute('aria-expanded','false')
    if (action === 'open') { const url = new URL(location.href); url.searchParams.set('canvas',id); window.open(url.href,'_blank','noopener'); return }
    if (action === 'rename') { cvEdit(button.closest('.cv-row'),c.name,v=>window.renameCanvas(id,v).catch(err=>{renderCanvasPick();toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message,true)})); return }
    try {
      if (action === 'delete') await window.delCanvas(id)
      if (action === 'copy') {
        const r = await api('/films/'+filmId+'/canvases/'+id+'/copy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({targetId:crypto.randomUUID()})})
        data.canvases = r.canvases; window.switchCanvas(r.canvas.id); toast('画布已复制，已有生成任务仍在原画布')
      }
    } catch(err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message,true) }
  }
  menu.onkeydown = e => {e.stopPropagation();if(e.key==='Escape'){menu.remove();button.setAttribute('aria-expanded','false');button.focus()}}
}

$('#cvBtn').onclick = (e) => {
  e.stopPropagation()
  cvOpen(!$('#cvPop').classList.contains('on'))
}
$('#cvPop').onclick = (e) => {
  e.stopPropagation()
  const more = e.target.closest('[data-more]')
  if (more) return cvMore(more)
  const add = e.target.closest('#cvAdd')
  if (add) return window.newCanvasDraft()
  const ren = e.target.closest('[data-ren]')
  if (ren) {
    const id = ren.dataset.ren
    const c = (data.canvases || []).find((x) => x.id === id)
    cvEdit(ren.closest('.cv-row'), c ? c.name : '', (v) =>
      window.renameCanvas(id, v).catch((err) => toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true)))
    return
  }
  const del = e.target.closest('[data-del]')
  if (del) { window.delCanvas(del.dataset.del).catch((err) => toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true)); return }
  const row = e.target.closest('[data-cv]')
  if (row) window.switchCanvas(row.dataset.cv)
}
document.addEventListener('click', () => cvOpen(false))

/**
 * 品牌标那张菜单。四行两组。
 *
 * 「全部项目」和「回到主页」在我们这儿是两个真地址：/ 是首页，/project 是项目管理页。
 * 「创建新项目」走统一的画布创建路由；「删除项目」复用已有的 dropFilm。
 *
 * 删除只在**真打开着一部片**时才给点：影片墙那一屏没有「当前项目」这回事，
 * 摆一颗删不掉东西的按钮比不摆更让人犯嘀咕（跟画布下拉 data-in 一个道理）。
 */
const PL_ICO = {
  home: 'M8 2.2 2.6 6.6V13a.9.9 0 0 0 .9.9h3v-3.6h3v3.6h3a.9.9 0 0 0 .9-.9V6.6z',
  grid: 'M2.6 4.4a1 1 0 0 1 1-1h2.4l1.1 1.4h5.3a1 1 0 0 1 1 1v5.8a1 1 0 0 1-1 1H3.6a1 1 0 0 1-1-1z',
  plus: 'M8 3.4v9.2M3.4 8h9.2',
  del: 'M3.6 4.6h8.8M6.4 4.6V3.4h3.2v1.2M5 4.6l.5 8h5l.5-8',
}
const plRow = (act, label, d, fill) =>
  '<button class="pl-row" role="menuitem" data-pl="' + act + '">' +
  '<svg viewBox="0 0 16 16" fill="' + (fill ? 'currentColor' : 'none') +
  '" stroke="' + (fill ? 'none' : 'currentColor') +
  '" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="' + d + '"/></svg><span>' + label + '</span></button>'

const plOpen = (on) => {
  const pop = $('#plPop')
  if (on) {
    const cur = view !== 'films' && data && data.film
    pop.innerHTML =
      plRow('home', '回到主页', PL_ICO.home, true) +
      plRow('all', '全部项目', PL_ICO.grid, false) +
      '<div class="pl-hr"></div>' +
      plRow('new', '创建新项目', PL_ICO.plus, false) +
      (cur ? plRow('del', '删除项目', PL_ICO.del, false) : '')
  }
  pop.classList.toggle('on', on)
  $('#plBtn').setAttribute('aria-expanded', String(on))
}

$('#plBtn').onclick = (e) => {
  e.stopPropagation()
  cvOpen(false)
  plOpen(!$('#plPop').classList.contains('on'))
}
$('#plPop').onclick = (e) => {
  e.stopPropagation()
  const b = e.target.closest('[data-pl]')
  if (!b) return
  plOpen(false)
  const a = b.dataset.pl
  if (a === 'home') return void (location.href = '/')
  if (a === 'all') return void (location.href = '/project')
  if (a === 'new') return window.newFilm()
  if (a === 'del' && data && data.film) return window.dropFilm(data.film.id)
}
document.addEventListener('click', () => plOpen(false))

/**
 * 项目名点一下改名。用户 2026-08-29 要的「项目名字重命名」——
 * 顶栏那块工程名要可改，我们原来是一行读死的文字。
 *
 * 走的还是 filmDialog（新建/改名同一个表单），但**不能用 films.find**：
 * 画布屏根本没拉过影片墙那份列表，那儿 films 是空的，
 * 拿它去 find 会得到 undefined，于是弹出来的是「新建影片」的空表单 ——
 * 人以为在改名，按下去多了一部片。当前这部片在 data.film 里，直接用它。
 */
const projectTitle = $('#projectTitle')
let projectTitleEdit = null
projectTitle.onfocus = () => {
  if (!data?.film || roLocked()) return projectTitle.blur()
  projectTitleEdit = { id: data.film.id, title: data.film.title }
}
projectTitle.onkeydown = (e) => {
  e.stopPropagation()
  // 只判 isComposing 在 Safari 上漏：它回车上屏时先结束拼字、再发 keydown（ime.ts）
  if (imeKey(e)) return
  if (e.key === 'Escape') { e.preventDefault(); projectTitle.value = projectTitleEdit?.title || data.film.title; projectTitleEdit = null; projectTitle.blur() }
  if (e.key === 'Enter') { e.preventDefault(); projectTitle.blur() }
}
projectTitle.onblur = async () => {
  const edit = projectTitleEdit
  projectTitleEdit = null
  if (!edit || projectTitle.dataset.saving) return
  const title = projectTitle.value.trim()
  if (!title || title === edit.title) { projectTitle.value = edit.title; return }
  projectTitle.dataset.saving = '1'; projectTitle.disabled = true
  try {
    await api('/films/' + edit.id, {method:'PATCH', headers:{'content-type':'application/json'}, body:JSON.stringify({title})})
    if (data?.film?.id === edit.id) { data.film.title = title; projectTitle.value = title; $('#title').textContent = title }
    toast('项目名称已保存')
  } catch (err) { if (data?.film?.id === edit.id) projectTitle.value = edit.title; toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  finally { delete projectTitle.dataset.saving; setTitle(data?.film?.title || 'PopxTV', !!data?.film && view !== 'films') }
}

$('#title').onclick = () => {
  if (!$('#title').classList.contains('pl-ren') || !data || !data.film) return
  filmDialog(data.film)
}

/**
 * 换一部片。顶栏那颗下拉撤掉之后，这里是**唯一**的换片通路
 * （影片墙点一部片走 openFilm，节点目录里换片走这个）。
 * 换片等于换一张图：选中、撤销栈、本地坐标全部作废，不清就会拿旧片的坐标去画新片。
 *
 * **回一个布尔：到底换没换。** 画布 Agent 要用它 —— 一次对话里可能既换了片又改了图，
 * 换了片就由这儿负责重拉（还顺带 fitView），而 open_film 打开的正好是当前这部时
 * 这儿是空转，得让调用方自己 load 一次。不回这一格的话，两条路里必有一条漏掉重拉，
 * 症状是「Agent 说加好了，画布上没有」。
 */
window.switchFilm = (id) => {
  if (!id || id === filmId) return false
  filmId = id
  // 新片记着的那张（没记过就空着让服务端给第一张）。不清的话会拿上一部片的画布 id
  // 去请求新片，服务端认不出、退回第一张 —— 结果对，但白跑一次而且日志里像出了错
  canvasId = localStorage.getItem(cvKey(filmId)) || ''
  history.replaceState(null, '', '?film=' + filmId)
  selN.clear(); selE.clear(); pos.clear(); pinned.clear()
  graphEpoch++; graphSaveFailed = false; undoStack.length = 0; redoStack.length = 0
  lastSig = null; nodeHtml.clear()
  load().then(() => fitView())
  return true
}
$('#newFilm').onclick = () => newFilm()

if (window.popRegisterLocaleGuard) window.popRegisterLocaleGuard(async () => {
  const message = key => window.popT ? window.popT('account:' + key) : '页面有未保存的修改，请先保存后再切换语言'
  const portraitChanged = portraitDraft && JSON.stringify(portraitDraft) !== JSON.stringify(portraitEdit(((portraitAdmin && portraitAdmin.items) || []).find(row => row.id === portraitDraft.id) || null))
  if (document.querySelector('dialog[open],#agse,#agseo') || portraitChanged || portraitBusy || officialStyleDirty || officialStyleBusy || agDirty() || keyBusy ||
      srcDraft.baseUrl || srcDraft.skey || Object.values(keyDraft).some(d => d.key || d.baseUrl)) return message('unsaved')
  if (document.querySelector('#director,#sc-workbench') || audioEditing) return message('closeEditorFirst')
  if (depthLocalRuns.size || depthSubmitting.size) return message('localTaskRunning')
  // Drafts with reference chips/files must remain untouched; do not serialize/replay HTML.
  if (document.getElementById('agtIn')?.textContent.trim() || agtRefIds.length || agtFilePaths.length || agtPasteIds.length) return message('unsentDraft')
  if (typeof dirMd !== 'undefined' && dirMd && (dirMd.dirty || dirMd.busy)) return message('unsaved')
  document.activeElement?.blur()
  await Promise.resolve()
  if (typeof scpEd !== 'undefined' && scpEd && (scpEd.dirty || scpEd.saving || scpEd.diff)) return message('unsaved')
  if (gSave.timer && await flushGbarSave() === false) return message('saveFailed')
  const deadline = Date.now() + 15000
  while (localeWrites.size) {
    if (Date.now() >= deadline) return message('savePending')
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  const tail = graphWriteTail
  await tail
  if (tail !== graphWriteTail || localeWrites.size) return message('savePending')
  if (localeSaveFaults.size || graphSaveFailed) return message('saveFailed')
  return true
})

setView(view)
if (creatingFilm) startFilmCreation()
else load().then(async () => {
  if (view === 'canvas' && !window.restoreCanvasRefreshState?.()) fitView()
  await window.libHandoff?.()
  await startHomeAgentDraft()
}).catch((e) => toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true))
</script>
</body>
</html>`

/**
 * 上面那一整块是**发给浏览器的原文**，注释也一样发。所以出门前过一道 `lean()`：
 * 摘掉注释再送，页面从 829K 掉到 446K，工程日志留在仓库里。见 web/lean.ts。
 */
export const PAGE = lean(PAGE_SRC)

/**
 * 未登录时的落地页。
 *
 * 故意只有一个按钮：这台服务的每一次生成都在花真钱，
 * 匿名访客不该看到影片列表，连有几部片都不该知道。
 */
const LOGIN_SRC = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PopxTV</title>
<!-- 主题引导：必须在 <style> 之前跑完，晚一步就会先闪一下夜间再翻白 。
     四份壳各一份（模板里只给色板破了插值那一次，理由见 src/web/theme.ts） -->
<script>try{if(localStorage.getItem('pop_theme')==='light')document.documentElement.classList.add('light')}catch(e){}</script>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 26' fill='none'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='3' y1='4' x2='26' y2='23' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%237155f5'/%3E%3Cstop offset='.48' stop-color='%23b34be8'/%3E%3Cstop offset='1' stop-color='%23ff6b8f'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M5 5.5v8.1c0 5.3 3.2 8.7 7.8 8.7 3.3 0 5.7-1.6 7-4.4 1.1-2.3 3.1-3.7 5.7-3.7' stroke='url(%23g)' stroke-width='4.6' stroke-linecap='round'/%3E%3Cpath d='M20.6 8.2c-1.4 0-2.6 1-2.6 2.3s1.1 2.3 2.6 2.3 2.6-1 2.6-2.3-1.1-2.3-2.6-2.3Z' fill='url(%23g)'/%3E%3C/svg%3E">
<style>
${PALETTE_CSS}
  :root{--bg:var(--c141414);--float:var(--c262626);--line:var(--c363636);--text:var(--cf7f7f7);--dim:var(--c919191);--accent:var(--c09caf5);--accent-h:var(--brand-h);--accent-a:var(--brand-a);--accent-ic:var(--brand-ic);--accent-w:var(--brand-w)}
  *{box-sizing:border-box}
  /* 自己托管 Inter，理由见本文件上面那处 @font-face。这一份**尤其不能省** ——
     字体路由是不鉴权的，就是为了这一页：没登录的人先看回退字面、登进来字突然换一副，
     比一直不对更难看。四份壳各一份，scripts/check-fonts.ts 会把四份对一遍。 */
  @font-face{font-family:Inter;font-style:normal;font-weight:100 900;font-display:swap;
    src:url("/assets/fonts/Inter-latin-variable.woff2") format("woff2");
    unicode-range:U+0-FF,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+2000-206F,U+2074,
      U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
  /* 平滑跟主壳同一档，理由见本文件上面那处 body。
     字体栈原来是另一条（没有 Inter / Noto Sans SC，末尾还挂着 system-ui）——
     2026-08-21 跟主壳对齐了，理由同 account.ts 那处。行高保留 1.7 不动。 */
  body{margin:0;height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--text);
    -webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;
    font:14px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Inter","Noto Sans SC","Microsoft YaHei",sans-serif,"Apple Color Emoji","Segoe UI Emoji","Segoe UI Symbol"}
  .card{background:var(--float);border:1px solid var(--line);border-radius:12px;
    padding:34px 38px;width:min(92vw,380px);text-align:center}
  h1{font-size:20px;margin:0 0 6px;font-weight:600;letter-spacing:.5px}
  p{color:var(--dim);font-size:13px;margin:0 0 22px}
  a.btn{display:block;background:var(--accent);color:#000;font-weight:600;text-decoration:none;
    border-radius:8px;padding:11px 0;font-size:14px;
    transition:background-color .15s cubic-bezier(.4,0,.2,1)}
  /* 同 /account 那颗「复制」：原来是 filter:brightness(1.08)，自己配 hover 色是
     走形的起点。换成品牌族的提亮支，顺带补上原来没有的按下那一档。
     这一份壳是独立的 <style>，a.btn 在里面就这一处，不用作用域前缀。 */
  a.btn:hover{background:var(--accent-h)}
  a.btn:active{background:var(--accent-a)}
  .fine{color:var(--c6b6b6b);font-size:12px;margin:18px 0 0;line-height:1.6}
</style>
</head>
<body>
<div class="card">
  <h1>PopxTV</h1>
  <p data-i18n="auth:oidcIntro">AI 影片工作台 · 分镜 → 静帧 → 视频 → 成片</p>
  <a class="btn" href="/oauth/login" data-i18n="auth:oidcLogin">用 PopX 账号登录</a>
  <p class="fine"><span data-i18n="auth:billingFirst">模型费用由管理员配置的渠道结算。</span><br><span data-i18n="auth:billingSecond">本站不收取本地点数。</span></p>
</div>
</body>
</html>`

/** 同上，出门摘注释 */
export const LOGIN_PAGE = lean(LOGIN_SRC)
