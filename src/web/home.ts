/**
 * 首页 `/` 和项目页 `/project`。
 *
 * 为什么单独一个文件：page.ts 那份已经是一整根 String.raw，反引号只有 3 对，
 * 多插一段就把模板打坏，而 tsc 拦不住这类错（CLAUDE.md「三个会反复咬人的坑」）。
 * account.ts 当初就是这么分出去的，这儿照办。
 *
 * **下面所有 JS 里不许出现反引号和 ${**，一律字符串拼接。
 *
 * 主栏从上到下是 Hero / 功能胶囊行 / Banner 轮播 / 「接入我的 AI」 / TV Show，section 之间 gap 60；
 * 「最近项目」在**侧栏**里（x=16 宽 207），不是主栏里的项目墙。
 *
 * 三处没有内容可放，都画出来置灰而不是删掉（跟玩法条一个规矩）：
 *
 * - **顶部活动条**（1600×64）。我们没有促销，
 *   编一个假倒计时是往界面里写假话，所以留形不留字。
 * - **Banner 轮播**：同上。
 * - **TV Show**：广场里是别人的片子，我们没有那个内容池。
 *
 * 「接入我的 AI」是 2026-08-07 用户定的：给用户自带的 AI 读的 HTTP 手册。
 */

import { PALETTE_CSS } from './theme.ts'
import { lean } from './lean.ts'
import { SHOP_CSS, SHOP_JS, SHOP_MAIN } from './shop.ts'
import { MD_LITE_JS } from './md-lite.ts'
import { SKILL_EDITOR_CSS, SKILL_EDITOR_JS } from './skill-editor.ts'
import { AGENT_COMPOSER_ICONS } from './agent-composer.ts'
import { HOME_AGENT_JS } from './home-agent.ts'
import { IME_JS } from './ime.ts'
import { ACCOUNT_PANEL_CSS, ACCOUNT_PANEL_JS } from './account-panel.ts'
import { SHARE_COMPOSER_CSS, SHARE_COMPOSER_JS } from './share-composer.ts'
import { LIB_CSS, LIB_JS } from './library-js.ts'
import { ONBOARDING_CSS, ONBOARDING_JS } from './onboarding.ts'

const homeAgentIcon = (key: keyof typeof AGENT_COMPOSER_ICONS) => '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' + AGENT_COMPOSER_ICONS[key] + '</svg>'

/** 外壳：240 侧栏 + 50 顶栏。首页 / 项目页 / 积分超市共用，所以三页的侧栏是同一份 DOM。 */
const SHELL_CSS = String.raw`
${PALETTE_CSS}
:root{
  --bg:var(--c141414); --float:var(--c262626); --line:var(--c363636); --text:var(--cf7f7f7); --dim:var(--c919191);
  /* 品牌那一族四枚，跟主壳同一份（page.ts 那段注释写了为什么是四枚不是一枚） */
  --accent:var(--c09caf5); --accent-h:var(--brand-h); --accent-a:var(--brand-a);
  --accent-ic:var(--brand-ic); --accent-w:var(--brand-w); --bad:var(--ce74c3c);
}
*{box-sizing:border-box}
/* 自己托管 Inter，理由见 page.ts 那处 @font-face（一句话：栈里写了 Inter 却不发字面，
   Windows 上等于这一项没写，整段落空到 Microsoft YaHei，连拉丁都粗一档）。
   四份壳各一份，模板里不许插值，所以只能抄；scripts/check-fonts.ts 会把四份对一遍。 */
@font-face{font-family:Inter;font-style:normal;font-weight:100 900;font-display:swap;
  src:url("/assets/fonts/Inter-latin-variable.woff2") format("woff2");
  unicode-range:U+0-FF,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+2000-206F,U+2074,
    U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
/* 平滑跟主壳同一档，理由见 page.ts 那处 body */
body{margin:0;background:var(--bg);color:var(--text);
  -webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;
  font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Inter","Noto Sans SC","Microsoft YaHei",sans-serif,"Apple Color Emoji","Segoe UI Emoji","Segoe UI Symbol"}
a{color:inherit;text-decoration:none}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
::-webkit-scrollbar{width:10px;height:10px}
::-webkit-scrollbar-thumb{background:var(--c3a3a3a);border-radius:6px;border:2px solid var(--bg)}
::-webkit-scrollbar-track{background:transparent}

/* 顶部那条 1600×64 的活动条**拆了**（2026-08-15，用户点名）：它整条就是一个
   「接入我的 AI」入口，而这一件事在首页曾经有四处（横幅 / hero 胶囊 / 侧栏卡 / 整段），
   多到成了噪音。留下的唯一入口在画布顶栏那颗金色的（page.ts）。
   拆掉之后 sticky 的原点跟着从 64 回到 0 —— 侧栏和主栏顶栏下面各有一条注释说这件事。 */

#shell{display:flex;min-height:100vh;flex-direction:column}
/* 宽档下压一条 1200 的最小宽：**宁可横向滚也不让桌面版继续缩**。
   窄档（<992）不加，那一档是抽屉版、不横滚。 */
:root:not(.nar) #shell{min-width:1200px}
#body{display:flex;flex:1;min-height:0}

/* ── 侧栏 240（内容 207，左右各 16）
   sticky 钉在活动条底下 —— 滚的是整个文档，
   侧栏跟着钉住。**活动条拆了之后原点是 0**（原来是 64 = 那条的高）：
   还写 64 的话侧栏底部会被顶出屏幕 64px，最近项目那一列就少一条。 */
aside{width:240px;flex:0 0 240px;border-right:1px solid var(--line);background:var(--c161616);
  display:flex;flex-direction:column;position:sticky;top:0;align-self:flex-start;
  height:100vh;padding-bottom:16px}
aside .logo{height:50px;display:flex;align-items:center;padding:0 16px;gap:8px;flex:0 0 auto}
aside .logo b{font-size:15px;font-weight:700;letter-spacing:.6px}
aside .logo .brand-mark{width:22px;height:22px;display:flex;align-items:center;justify-content:center;flex:0 0 auto}
aside .logo .brand-mark svg{width:22px;height:22px;display:block}
/* margin-top 12 是 aside 自己的 gap：头部 50 高，主体从相对 62 起，
   不留这 12 整列会整体上移，nav 四条跟着一起偏 */
aside .col{flex:1;min-height:0;display:flex;flex-direction:column;padding:0 16px;overflow:hidden;
  margin-top:12px}

/* 「＋ 新建项目」207×36、radius 8、padding 0 8、gap 8、底品牌渐变、字 14px 黑 */
.newproj{height:36px;border-radius:8px;background:linear-gradient(110deg,#7155f5,#b34be8 52%,#ff6b8f);color:#000;
  display:flex;align-items:center;padding:0 8px;gap:8px;font-size:14px;line-height:22px;flex:0 0 auto;
  box-shadow:inset 0 0 0 999px #ffffff00;transition:box-shadow .15s cubic-bezier(.4,0,.2,1)}
/* 悬停**整颗提亮**，不是换一种底。
   原来这儿是 background:var(--accent-h)，三条都踩在规范上：
   ① 反模式「悬停提亮文字 + 变底 + 加边 → 只变底色」—— 拿纯色顶掉渐变
      是换材质，比换色更狠：这颗按钮的身份（品牌渐变）在悬停那一刻整个没了；
   ② 那个值是 #ff6b8f，相对 #b34be8 是 280°→345° 的换色相，
      而「暗」档品牌的要求是同色提亮 ~20%；
   ③ **background-image 不可补间** —— 渐变跳到纯色是硬切，连 .15s 都没有，
      「不够高级」的直接来源就是这一下瞬变（而且这颗原本连 transition 都没写）。
   正解是：叠加层是唯一的交互着色手段，一套三档在**任何底色**上都成立，
   渐变底也在「任何底色」里。所以在渐变上盖一层白，底下那条渐变一动不动，
   #ffffff1a(10%) / #ffffff3a(23%) 就是那把梯子上的悬停档和按下档。

   **用 inset 阴影盖，不用 ::after 盖**，三个理由：
   ① 绝对定位的伪元素画在**内容之上**（定位层比行内层晚画），会把图标和字一起洗淡一档；
      inset 阴影画在背景之上、内容之下，正好是要的那一层；
   ② 它自己跟着 border-radius 走，不用再给壳加 overflow:hidden 去兜圆角；
   ③ box-shadow 可补间，而 background-image 不可 —— 这条是整件事的起点。
   静息态写成透明的同一条阴影（不是 none），是为了让插值只在颜色上走，别去补间尺寸。
   999px 的 spread 只要盖得住最宽的那颗就行，是实心填充，不额外花绘制。

   ⚠ 这层白写**字面 #ffffffxx**，不引 --cffffff 那一阶。判据是那条
   「我脚下这层底跟不跟主题翻」：品牌渐变两套主题同一条，不翻 ——
   而 --cffffff 在 :root.light 里是 #171717，引它的话白天悬停会变成**压暗**，
   同一颗按钮两套主题反着走。 */
.newproj:hover{box-shadow:inset 0 0 0 999px #ffffff1a}
.newproj:active{box-shadow:inset 0 0 0 999px #ffffff3a}
/* 图标 20 不是 18：文字从 x=52 起（16 + padding 8 + 图标 20 + gap 8），
   写 18 就整列左移 2px，四条 nav 跟着一起偏 */
.newproj svg{width:20px;height:20px;flex:0 0 auto}

/* nav 四条 207×36、pitch 38（= 36 + gap 2）、radius 8、padding 0 8、gap 8、14px 白 */
nav{display:flex;flex-direction:column;gap:2px;margin-top:16px;flex:0 0 auto}
nav a{height:36px;border-radius:8px;display:flex;align-items:center;padding:0 8px;gap:8px;
  font-size:14px;line-height:22px;color:var(--cfff)}
nav a:hover{background:var(--cffffff0f)}
nav a.on{background:var(--cffffff1a)}
nav a svg{width:20px;height:20px;flex:0 0 auto;opacity:.9}
nav a.off{color:var(--c6b6b6b);cursor:default}
nav a.off:hover{background:none}

/* 最近项目：组标题 h36 padding 0 8，13px/20 次文字；每条 207×50、radius 14、
   padding 6px 8px 6px 6px、gap 10、缩略图 48×38 */
.recent{margin-top:20px;display:flex;flex-direction:column;gap:2px;min-height:0;flex:1}
.recent .h{height:36px;display:flex;align-items:center;justify-content:space-between;
  padding:0 8px 0 8px;font-size:13px;line-height:20px;color:var(--dim);flex:0 0 auto}
/* 「查看全部」—— 2026-08-30 用户点名缺的那颗：
   98×32、全圆角、左右垫 10、文字外面再垫 4、图标和字之间 2、13px/400，
   悬停换底、.1s cubic-bezier(0,0,.2,1)。宽度不写死，是这几个垫子加出来正好 98。
   主栏那一行（.mr-hd 那份）有一颗，宽档的最近项目还在侧栏里，
   所以同一颗按钮在两处各挂一次，样式共用。 */
.mr-all{height:32px;border-radius:9999px;display:inline-flex;align-items:center;gap:2px;
  padding:0 10px;font-size:13px;line-height:20px;font-weight:400;color:var(--cfff);
  flex:0 0 auto;transition:background .1s cubic-bezier(0,0,.2,1)}
.mr-all:hover{background:var(--cffffff0f)}
.mr-all:active{background:var(--cffffff1a)}
.mr-all span{padding:0 4px}
.mr-all svg{width:16px;height:16px;display:block;flex:0 0 auto}
.recent .ls{display:flex;flex-direction:column;gap:2px;overflow:auto;min-height:0}
/* 这条得收进 .ls，不能写成 .recent a —— 组头里现在也有一个 a（那颗「查看全部」），
   而 .recent a 是 (0,1,1)、比 .mr-all 的 (0,1,0) 高，又排在它后面，
   于是那颗按钮会被这条按成 50 高、圆角 14 的「一条最近项目」。
   量到过：computed height 50px。这就是 CLAUDE.md 里那个反复咬人的裸类名撞车，
   只不过这回漏进来的是元素选择器 a 本身。收进 .ls 之后两边各管各的。 */
.recent .ls a{height:50px;border-radius:14px;display:flex;align-items:center;
  padding:6px 8px 6px 6px;gap:10px}
.recent .ls a:hover{background:var(--cffffff0f)}
.recent .th{width:48px;height:38px;border-radius:8px;border:1px solid var(--line);
  background:var(--c212121);flex:0 0 auto;overflow:hidden}
.recent .th img{width:100%;height:100%;object-fit:cover;display:block}
.recent .nm{flex:1;min-width:0;font-size:14px;line-height:22px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.recent .none{padding:0 8px;font-size:13px;color:var(--c6b6b6b)}

/* 侧栏底部那张 207×62 的推广位（「接入我的 AI / 一段话给你的 Claude →」）
   和顶部活动条一起拆了（同上）。没有第二件事往里放，
   空着比摆一张重复的入口卡好。 */

/* ── 主栏。顶栏 50 高吸顶（活动条拆了，所以 top 是 0 不是 64），右组 gap 8。
   padding 0 12：内组从 x=252 起、右缘落在 1588，两头都是 12。 */
main{flex:1;min-width:0;display:flex;flex-direction:column}
main>header{height:50px;flex:0 0 auto;position:sticky;top:0;z-index:20;background:var(--bg);
  display:flex;align-items:center;padding:0 12px 0 12px}
main>header .sp{flex:1}
main>header .r{display:flex;align-items:center;gap:8px}
/* 三颗是同一个壳：radius 8、padding 0 10、gap 4、13px、底 rgb(38,38,38)/.8、1px 边 */
.tbtn{height:32px;border-radius:8px;border:1px solid var(--line);
  background:var(--c262626cc);display:flex;align-items:center;padding:0 10px;gap:4px;font-size:13px}
.tbtn:hover{background:var(--float)}
.tbtn.off{opacity:.45;cursor:default}
.tbtn.off:hover{background:var(--c262626cc)}
.tbtn b{font-weight:600;font-size:13px}
.tbtn .dot{width:6px;height:6px;border-radius:50%;background:var(--accent)}
/* 第四件是 32×32 的头像（内 24 圆图）。我们没有头像图，就画首字 ——
   摆成这个尺寸的圆，比塞一颗写着「我」的方胶囊更接近 */
.av{width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;
  background:var(--float);border:1px solid var(--line);font-size:13px;font-weight:600;flex:0 0 auto}
.av:hover{background:var(--c333)}
/* 头像从 a 换成 button（10-13，开账号面板），按钮的默认边、字、内距抹掉 */
button.av{padding:0;font-family:inherit;color:inherit;cursor:pointer;overflow:hidden}
button.av img{width:100%;height:100%;object-fit:cover;display:block}
/* 主栏内容：外层左右 40，内层居中、最宽 1440。
   1600 视口下主栏 1360、内容 1280 —— 卡宽 (1280-4*16)/5 = 243.2。
   这两层不能合成一层：合了之后宽屏上
   内容会跟着主栏一直长，该卡在 1440。 */
.wrap{flex:1;min-width:0;padding:0 40px 80px;width:100%}
.mx{max-width:1440px;margin:0 auto;width:100%}

/* ── 弹框。**放在外壳里是因为两页都在用**：项目页的两个删除框，
   首页那面墙的「用这个模板」。样式一份、DOM 一份（shell() 里那个 #mask），
   谁要用谁往里塞 innerHTML —— 复制一份 CSS 到 HOME_CSS 的话，
   改一处就得记得改两处，而这种「记得」是留不住的。 */
#mask{position:fixed;inset:0;z-index:150;background:rgba(0,0,0,.6);display:none;
  align-items:center;justify-content:center}
#mask.on{display:flex}
.dlg{width:min(344px,calc(100vw - 32px));padding:16px;border-radius:12px;border:1px solid var(--line);
  background:var(--float);box-shadow:0 8px 32px rgba(0,0,0,.15),0 2px 8px rgba(0,0,0,.1);
  backdrop-filter:blur(16px)}
.dlg .hd{display:flex;align-items:center;gap:8px}
.dlg .hd svg{width:18px;height:18px;color:var(--bad);flex:0 0 auto}
.dlg p.t{margin:0;font-size:14px;font-weight:700}
.dlg p.b{margin:8px 0 0;font-size:13px;line-height:1.7;color:var(--dim)}
.dlg input{width:100%;height:32px;margin-top:10px;padding:0 10px;border-radius:8px;background:var(--c171717);
  border:1px solid var(--line);outline:none;color:var(--text);font:inherit;font-size:13px}
.dlg input:focus{border-color:var(--c525252)}
.dlg .row{display:flex;justify-content:flex-end;gap:12px;margin-top:16px}
.dlg .row button{height:32px;border-radius:8px;padding:0 12px;font-size:13px}
.dlg .no{background:var(--cffffff1a);color:var(--text)}
.dlg .yes{background:var(--text);color:var(--c171717)}
.dlg .yes.red{background:var(--bad);color:var(--cfff)}
.dlg .yes:disabled{opacity:.4;cursor:default}

/* toast：新建文件夹那一下弹的是绿色的 */
#toast{position:fixed;left:50%;top:18px;transform:translateX(-50%) translateY(-20px);z-index:200;
  padding:9px 16px;border-radius:10px;font-size:13px;opacity:0;pointer-events:none;
  transition:opacity .18s,transform .18s;background:var(--c0c4327);color:var(--ca6f4c5);border:1px solid var(--c167a45)}
#toast.on{opacity:1;transform:translateX(-50%) translateY(0)}
#toast.bad{background:var(--c4e1714);color:var(--cffa49a);border-color:var(--c6f221d)}

/* ══ 窄屏外壳（:root.nar）══════════════════════════════════════════
   判据是并集：移动 UA **或** 视口 < 992。媒体查询写不出来（它看不见 UA），
   所以靠 head 里那句引导脚本挂类。为什么不干脆只看宽度：桌面窗口拖窄也该收侧栏，
   而 iPad 竖屏 768 宽度够、却仍然是手指在戳 —— 两条判据各自都漏一半人。

   **992 不是 768，这两档是分开的**：
   收侧栏在 **992**，而换网格列数在 **768**。
   所以这一段（抽屉 / 汉堡 / 顶栏只留余额 / 20 边距）挂 .nar，
   HOME_CSS 和 PROJECT_CSS 里那些换列数、常显浮层、直角卡挂 .mob。
   一开始两件事都写了 768，900 宽下就会出现「侧栏还在但内容已经是手机版」的怪样子。

   顶栏窄屏保留头像，账号菜单和后台入口仍然可用。

   改之前这一页在 393 宽下是：侧栏照旧占 240，主栏被挤成 153，
   整页横向溢出到 576 —— 顶栏那四颗和搜索框全撞出屏幕右边。 */

/* 侧栏整条收起来，变成左侧抽屉。实测 .mantine-Drawer-content 是 0,0,275,852，
   过渡 0.25s ease，遮罩 z400 / 内容 z401 —— 这四个数照量到的用。
   position 从 sticky 换成 fixed 是必须的：留着 sticky 它还占着 flex 的一列，
   main 就还是拿不到整屏宽。 */
:root.nar aside{position:fixed;left:0;top:0;z-index:401;width:275px;flex-basis:275px;
  height:100vh;border-right:0;transform:translateX(-100%);transition:transform .25s ease;
  will-change:transform;contain:layout paint}
:root.nar body.drawer aside{transform:none}
#drawer{display:none}
/* touch-action:none 是**锁滚动**的那件事，不是可有可无的修饰。
   2026-08-29 用户报「点击空白区域，左侧的界面收起卡顿，反应迟钝」——
   根因是原来这儿配的 body.drawer{overflow:hidden}：body 就是本页的滚动容器，
   一开一关各改它一次 overflow，浏览器要把**整份文档**重新布一遍，
   而首页文档很长（TV Show 那面墙）。这一下是同步的、发生在过渡开始之前，
   于是「点下去 → 卡一下 → 才开始滑」，两头都卡。
   遮罩盖满整屏，在它身上写 touch-action:none 一样挡住了背后的滚动，
   代价却只是合成器上的一个标记 —— 零重排。滚轮那一路另接了一个 preventDefault。 */
:root.nar #drawer{display:block;position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.6);
  opacity:0;pointer-events:none;transition:opacity .25s ease;
  will-change:opacity;touch-action:none}
:root.nar body.drawer #drawer{opacity:1;pointer-events:auto}
/* 抽屉里那条列表滚到底之后别把滚动传给背后的文档 */
:root.nar .recent .ls{overscroll-behavior:contain}
/* 抽屉里那颗 logo 撤掉 —— 窄屏下 logo 在顶栏，留着就是两份 */
:root.nar aside .logo{display:none}
:root.nar aside .col{margin-top:16px}

/* 这儿曾经有一条我自己加的「账号 / 接入我的 AI」。2026-08-29 用户看了截图就问
   「是你自己做主加的吧？去掉」—— 是。当时的理由是「窄屏顶栏没了头像，/account 没入口了」。
   /account 的窄屏入口另说。 */

/* 顶栏：☰ 在最左。图标 18×18 落在 19,16 —— 32×32 的按钮从 padding-left 12 起
   （12..44），中心正好 (28,25)；gap 8 之后 logo 从 52 起。 */
.ham,.hlogo{display:none}
:root.nar main>header{gap:8px}
:root.nar .ham{display:flex;align-items:center;justify-content:center;width:32px;height:32px;
  border-radius:8px;flex:0 0 auto}
:root.nar .ham:hover{background:var(--cffffff0f)}
/* 手指没有悬停，所以按下去这一下必须看得见（@12,9 32x32 r=8 svg 18）。
   差的不是尺寸，是**按下去什么都不显**：
   一颗看不出边界的图标，手感上就比一颗有框的小。 */
:root.nar .ham:active{background:var(--cffffff1a)}
:root.nar .ham:focus-visible{background:var(--cffffff0f);outline:1px solid var(--c545454);
  outline-offset:0}
:root.nar .ham svg{width:18px;height:18px}
:root.nar .hlogo{display:flex;align-items:center;gap:8px;flex:0 0 auto}
:root.nar .hlogo b{font-size:15px;font-weight:700;letter-spacing:.6px}
:root.nar .hlogo .brand-mark{width:22px;height:22px;display:flex;align-items:center;justify-content:center;flex:0 0 auto}
:root.nar .hlogo .brand-mark svg{width:22px;height:22px;display:block}
/* 窄屏右边保留头像，菜单里的后台入口与桌面一致。 */
:root.nar main>header .r>*:not(.tavw){display:none}

/* 内容左右 20 —— 整个窄档都是这个数，不只是手机：
   393 宽内容列 20,…,353，900 宽 20,114,860，两头都是 20。
   桌面那两层（wrap 40 + mx 1440）在窄档没有第二层的意义，mx 自然就是满宽。 */
:root.nar .wrap{padding:0 20px 40px}

/* ══ 抽屉里装什么 ══════════
   这儿原来是把桌面侧栏原样塞进抽屉：新建项目 + 四条 nav + 最近项目。
   抽屉是**另一套编排**，不是侧栏的窄版。从上到下是：

     外壳 275 满高、padding 16 → 内容列 243，列内 gap 12
     ① 头部    243×38   头像 38 圆 + gap 12 + 名字 13px/500
     ② 会员    243×38   radius 8、底 rgb(48,48,48)、居中、图标 16 + gap 4 + 14px/500 金
     ③ 导航区  flex 1   列内 gap 8；每条 243×50、底边 1px rgb(45,46,51)、
                        图标 20 + gap 12 + 16px 字，右端 chevron 16；末条 49 无底边
     ④ 模式切换 243×53  同上行式样 + 右端 54×28 的开关（内 24 圆点，两枚 14 图标）
     ⑤ 退出登录 243×49  行式样，右端 chevron 16
     ⑥ 页脚    243×168  三枚社交 36×24 / 协议两条 11px / 公司·地址·电话·备案五行 11px

   三处按我们真有的东西落：
   - ② 我们没有会员体系。顶栏那颗早就判成「我们没有，置灰」了（见 topbar），
     抽屉里这一颗照同一个判法办 —— 同一件事在两处不能一处置灰一处编个新名字。
   - ③ 只放首页 / 项目两条，把暂未开放的 Skills / 创作者挑战赛入口移除。
   - ⑥ **整块不做**。里面六行全是「公司名 / 注册地址 / 客服电话 / ICP 备案号」——
     那是一家公司运营公众服务的法定披露，PopxTV 是用户自己的工具，没有那家公司、
     没有那个备案号。编一份进去就是往界面里写假话（跟活动条倒计时同一条规矩），
     而留一块空的灰底也不是「留形」，是留了个没有内容的洞。
     社交三枚同理：我们没有那三个账号。

   桌面上这几块一律 display:none —— 它们跟 .newproj / .recent 是同一份 DOM 的两种编排。 */
.dw-top,.dw-vip,.dw-sp,.dw-mode,.dw-cli,.dw-out{display:none}
:root.nar aside .col{margin-top:0;padding:16px;gap:12px}
:root.nar .newproj,:root.nar .recent{display:none}
:root.nar .dw-top{display:flex;align-items:center;gap:12px;height:38px;flex:0 0 auto}
:root.nar .dw-top .fc{width:38px;height:38px;border-radius:50%;flex:0 0 auto;overflow:hidden;
  background:var(--float);border:1px solid var(--line);
  display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:600}
:root.nar .dw-top .fc img{width:100%;height:100%;object-fit:cover;display:block}
:root.nar .dw-top .nm{flex:1;min-width:0;font-size:13px;line-height:20px;font-weight:500;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
:root.nar .dw-vip{display:flex;align-items:center;justify-content:center;gap:4px;height:38px;
  border-radius:8px;background:var(--c303030);flex:0 0 auto;
  font-size:14px;line-height:22px;font-weight:500;color:var(--c6b6b6b);cursor:default}
:root.nar .dw-vip svg{width:16px;height:16px;flex:0 0 auto}
/* 导航在窄档换成行式样：不再是 36 高的圆角胶囊，而是 50 高、底边分隔的一整条。
   .off 那两条只掉字色，不掉边 —— 灰的是「还没有」，不是「这条不存在」。 */
/* gap 8（行 y=116/173/231，
   节距 57.8 = 行 49.8 + 8）。上一轮这儿写的是 0，四条就贴成了一整块 ——
   1px 底边下面要留着 8px 空，行与行之间读得出「一条一条」。 */
:root.nar nav{margin-top:0;gap:8px;flex:0 0 auto}
:root.nar nav a{height:50px;border-radius:0;padding:0;gap:12px;font-size:16px;line-height:25px;
  border-bottom:1px solid var(--line);position:relative}
:root.nar nav a:last-child{border-bottom:0;height:49px}
:root.nar nav a:hover,:root.nar nav a.on{background:none}
:root.nar nav a.on{color:var(--accent)}
:root.nar nav a svg{width:20px;height:20px;opacity:1}
:root.nar nav a.off:hover{background:none}
/* 右端那枚 chevron 用伪元素画，省一份 SVG：16 见方的框、里面 5×9 的角 */
:root.nar nav a::after,:root.nar .dw-cli::after,:root.nar .dw-out::after{content:"";width:6px;height:6px;flex:0 0 auto;
  margin-right:5px;border-right:1.4px solid currentColor;border-top:1.4px solid currentColor;
  transform:rotate(45deg)}
:root.nar nav a span{flex:1;min-width:0}
:root.nar .dw-sp{display:block;flex:1 1 auto;min-height:0}
:root.nar .dw-mode{display:flex;align-items:center;gap:12px;height:53px;flex:0 0 auto;
  border-bottom:1px solid var(--line);font-size:16px;line-height:25px}
:root.nar .dw-mode > svg{width:20px;height:20px;flex:0 0 auto}
:root.nar .dw-mode .nm{flex:1;min-width:0}
/* 开关 54×28：轨道暗、圆点中灰、两枚 14 的图标一左一右各占 24。
   亮着的那一枚在圆点上（白），暗的那一枚留在轨道上（#6f6f6f，rgb(115,115,115) 在调色板里最近的一阶）。
   圆点靠 transform 移，切换时是合成器上的一次位移。 */
:root.nar .dw-sw{width:54px;height:28px;border-radius:9999px;background:var(--c242424);
  flex:0 0 auto;position:relative;display:flex;align-items:center;padding:2px}
:root.nar .dw-sw i{position:absolute;left:2px;top:2px;width:24px;height:24px;border-radius:50%;
  background:var(--c4a4a4a);transform:translateX(26px);transition:transform .18s ease}
:root:not(.light).nar .dw-sw i{transform:translateX(26px)}
:root.light.nar .dw-sw i{transform:translateX(0)}
:root.nar .dw-sw b{width:24px;height:24px;flex:0 0 auto;position:relative;z-index:1;
  display:flex;align-items:center;justify-content:center;color:var(--c6f6f6f)}
:root.nar .dw-sw b svg{width:14px;height:14px;display:block}
:root:not(.light).nar .dw-sw b.mn{color:var(--cfff)}
:root.light.nar .dw-sw b.sn{color:var(--cfff)}
/* 跟 .dw-mode 同一套行式样，多一条底边 —— 它不是这一列的末条，末条是退出登录 */
:root.nar .dw-cli{display:flex;align-items:center;gap:12px;height:50px;flex:0 0 auto;
  border-bottom:1px solid var(--line);font-size:16px;line-height:25px;color:inherit}
:root.nar .dw-cli > svg{width:20px;height:20px;flex:0 0 auto}
:root.nar .dw-cli .nm{flex:1;min-width:0}
:root.nar .dw-out{display:flex;align-items:center;gap:12px;height:49px;flex:0 0 auto;
  font-size:16px;line-height:25px;color:inherit}
:root.nar .dw-out > svg{width:20px;height:20px;flex:0 0 auto}
:root.nar .dw-out .nm{flex:1;min-width:0}
`

/**
 * 首页主栏。section 之间 gap 60，内容宽 1280。
 * 六张玩法卡 302×170、四枚功能胶囊 311×58 —— 卡上写的必须是这台工作台真做得到的事。
 */
const HOME_MAIN = String.raw`
<div class="secs">
  <section id="obHome" hidden aria-label="快速开始" data-i18n-aria-label="workflow:quickStart"></section>

  <!--
    这儿原来是 hero 整块（「只需一张画布 / 连接你的多种创意想法」+ ＋新建画布创作
    + 六张玩法卡 + 四枚功能胶囊），2026-08-15 按用户口径整块拆了。

    拆的理由是那四枚胶囊里有一枚「接入我的 AI」—— 首页当时四处都在喊同一件事。
    连着六张卡一起拆是用户拍的板：卡上那六段文案是编的、封面位没有真样片图，
    空着的封面加编的文案，撑起 376px 却什么都没说。
    「新建」这个动作侧栏那颗「＋ 新建项目」一直在，没有丢。
  -->

  <!-- 输入框直接展开；教学只出现在输入区的空态。 -->
  <section class="home-agent" id="homeAgent">
    <h1 class="home-agent-title" data-i18n="home:heroTitle">和 PopxTV 聊聊创作想法</h1>
    <div class="home-agent-compose">
      <div class="home-agent-editor">
        <div id="homeAgentIntro" class="home-agent-intro" aria-hidden="true"><span data-i18n="home:heroIntro">说个想法，AI 帮你拆成分镜</span></div>
        <div id="homeAgentInput" class="a-in" contenteditable="true" role="textbox" aria-multiline="true" aria-label="开始你的创作，或者 @ 引用工作流、节点、资源"></div>
      </div>
      <div id="homeAgentChips" class="home-agent-chips" hidden></div>
      <div class="home-agent-tools">
        <button type="button" data-home-tool="attach" aria-label="添加附件" title="添加附件"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M7.4 2.2h1.2v5.2h5.2v1.2H8.6v5.2H7.4V8.6H2.2V7.4h5.2z"/></svg></button>
        <button type="button" data-home-tool="model" aria-label="选择模型" data-i18n-aria-label="workbench:chooseModel" title="选择图片或视频模型"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.6l5.6 3.1L8 7.8 2.4 4.7z"/><path d="M2 5.7l5.4 3v6.1L2 11.8z"/><path d="M14 5.7v6.1l-5.4 3V8.7z"/></svg></button>
        <button type="button" data-home-tool="skill" aria-label="导演与 Skill" data-i18n-aria-label="assistant:skills" title="导演与 Skill" data-i18n-title="assistant:skills"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.6 2.4H4.2a1.4 1.4 0 0 0-1.4 1.4v8.6a1.4 1.4 0 0 0 1.4 1.4h7.6a1.4 1.4 0 0 0 1.4-1.4V8M2.8 11h10.4M5.6 5.4h3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.6 1.2l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z"/></svg></button>
        <button type="button" data-home-tool="mode" aria-label="生成模式" data-i18n-aria-label="assistant:generationMode" title="生成模式" data-i18n-title="assistant:generationMode"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6M13.2 2.6v2.6h-2.6M5.8 8.2l1.6 1.6 3-3.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        <button type="button" class="home-agent-who" data-home-tool="who" aria-label="选择助手" data-i18n-aria-label="workbench:chooseAssistant" title="选择助手" data-i18n-title="workbench:chooseAssistant"><span id="homeAgentWho">莎莎</span></button>
        <span class="home-agent-ring" title="上下文：新对话" aria-label="上下文：新对话"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" stroke="var(--c525252)"/></svg></span>
        <button id="homeAgentSend" type="button" disabled aria-label="开始对话" title="发送（Enter）" data-i18n-title="workflow:sendEnter"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 16V4M4.5 9.5 10 4l5.5 5.5"/></svg></button>
      </div>
      <div id="homeAgentMenu" class="home-agent-menu" hidden></div>
      <input type="file" id="homeAgentFiles" accept="image/*,video/*" multiple hidden>
    </div>
    <div class="home-agent-examples" aria-label="示例"><button type="button" data-home-prompt="帮我把一个故事拆成分镜和拍摄计划" data-i18n="home:example1">拆解一个故事</button><button type="button" data-home-prompt="为我的角色建立人物小传和关系线" data-i18n="home:example2">设计角色关系</button><button type="button" data-home-prompt="把这个想法整理成一份导演方案" data-i18n="home:example3">整理导演方案</button></div>
    <div class="home-agent-foot" data-i18n="home:heroFoot">发送后创建项目 · 对话与生成费用以所选渠道的模型报价为准</div>
  </section>

  <!--
    最近项目 —— 同样只在窄档。位置是用户 2026-08-29 定的：
    「那我们从上到下就是新建，最近项目和 TVshow」。
    一整行：组头 h32 + 右边一颗「查看全部」，卡 311×90 圆角 24。
    窄档下侧栏 = 抽屉，藏起来的东西等于不存在，所以这一行留在主栏；
    宽档仍不摊开，因为宽档侧栏一直在，摊开就是同一份东西摆两遍。
  -->
  <section class="mr-sec">
    <div class="mr-hd">
      <div class="tv-h" data-i18n="home:recentProjects">最近项目</div>
      <a class="mr-all" href="/project"><span data-i18n="home:viewAll">查看全部</span><svg viewBox="0 0 16 16" fill="none"
        stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"
        aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg></a>
    </div>
    <div class="mr-ls" id="mrLs"></div>
  </section>

  <!--
    这儿原来是「接入我的 AI」整段（标题 + 去接入 + 两段说明 + 三步清单），
    2026-08-15 按用户口径删了：
    画布右栏的 Agent 已经做出来了，画布顶栏还有那颗金色的「接入我的 AI」——
    这一段是第四份重复。**接入这件事没有消失，只是不在首页喊了。**
  -->

  <!--
    TV Show：首页那面墙。以前这儿是一片置灰的骨架，写着「我们没有那个内容池」——
    现在内容池有了，它由**用户自己按下「分享」**填出来。

    墙上每一块是一份**快照**，不是活项目：作者接着改自己的片子，这块不跟着变。
    分类条换成了两颗真能用的（全部 / 我分享的）—— 没有运营给内容打的那套标，
    多画几颗就是按下去什么都不会发生的假按钮。搜索框同理，改成真的。
  -->
  <section class="tv">
    <div class="tv-h" data-i18n="home:tvShow">TV Show</div>
    <div class="tv-bar">
      <div class="tv-cats" id="tvCats"></div>
      <div class="tv-search"><input id="tvQ" placeholder="搜索画布" data-i18n-placeholder="home:tvSearch"></div>
    </div>
    <div class="tv-grid" id="tvGrid"></div>
    <div class="tv-tip" id="tvTip"></div>
  </section>

</div>
`

const HOME_CSS = String.raw`
.secs{display:flex;flex-direction:column;gap:60px;padding-top:24px}
section{display:flex;flex-direction:column}
/* 首页把画布的输入框直接展开；主题跟随全站的同一套令牌。 */
.home-agent{position:relative;width:min(832px,100%);margin:0 auto;padding:16px 0 0;gap:0}
.home-agent-title{margin:0 0 28px;text-align:center;font-size:26px;line-height:36px;font-weight:500}
.home-agent-compose{position:relative;min-height:210px;padding:24px 24px 16px;border:1px solid var(--c363636);
  border-radius:24px;background:var(--c1a1a1a);transition:border-color .15s ease}
.home-agent-compose:focus-within{border-color:var(--c5a5a5a)}
.home-agent-editor{position:relative;min-height:112px}
.home-agent-editor .a-in{position:relative;min-height:112px;max-height:240px;overflow-y:auto;
  padding:0;outline:none;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text);font:inherit;font-size:18px;line-height:30px}
.home-agent-intro{position:absolute;inset:0;pointer-events:none;color:var(--c8a8a8a);
  font-size:18px;line-height:30px;transition:opacity .15s ease}
.home-agent-intro.fade{opacity:0}
.home-agent-intro[hidden]{display:none}
.home-agent-intro::before{content:"";display:inline-block;height:22px;width:1px;margin-right:2px;
  vertical-align:-4px;background:var(--dim);animation:homeAgentCaret 1s step-end infinite}
.home-agent-compose:focus-within .home-agent-intro::before{visibility:hidden}
@keyframes homeAgentCaret{50%{opacity:0}}
.home-agent-tools{display:flex;align-items:center;gap:8px;margin-top:16px}
.home-agent-tools button{position:relative;display:flex;align-items:center;justify-content:center;flex:none;
  width:36px;height:36px;padding:0;border-radius:8px;color:var(--dim);transition:background .15s ease}
.home-agent-tools button:hover,.home-agent-tools button[aria-expanded="true"]{background:var(--cffffff0a);color:var(--text)}
.home-agent-tools button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.home-agent-tools button svg{width:20px;height:20px;display:block}
.home-agent-tools .home-agent-who{width:auto;max-width:180px;padding:0 10px;font-size:16px;overflow:hidden}
.home-agent-who span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.home-agent-ring{display:flex;align-items:center;justify-content:center;margin-left:auto;width:32px;height:36px;color:var(--dim);flex:none}
.home-agent-ring svg{width:16px;height:16px}
.home-agent-tools #homeAgentSend{width:44px;height:44px;border-radius:14px;background:linear-gradient(135deg,#7155f5,#b34be8 58%,#ff6b8f);color:#000}
.home-agent-tools #homeAgentSend:hover{filter:brightness(1.08)}
.home-agent-tools #homeAgentSend:disabled{background:var(--c484848);color:var(--c171717);cursor:default;filter:none}
.home-agent-tools #homeAgentSend svg{width:20px;height:20px}
.home-agent-chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.home-agent-chips[hidden]{display:none}
.home-agent-chips button{display:inline-flex;align-items:center;gap:8px;max-width:200px;padding:3px 8px;
  border:1px solid var(--c525252);border-radius:8px;font-size:12px}
.home-agent-chips button span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.home-agent-chips button.bad{color:var(--bad)}
.home-agent-menu{position:absolute;left:16px;top:calc(100% + 8px);z-index:30;width:min(370px,calc(100% - 32px));max-height:340px;
  overflow:auto;padding:10px;border:1px solid var(--line);border-radius:14px;background:var(--float);box-shadow:0 8px 32px rgba(0,0,0,.24)}
.home-agent-menu[hidden]{display:none}
.home-agent-menu .home-menu-title{display:block;margin:4px 8px 8px;font-size:13px;font-weight:500}
.home-agent-menu button{display:flex;flex-direction:column;align-items:flex-start;text-align:left;width:100%;gap:2px;padding:8px;border-radius:8px;font-size:13px}
.home-agent-menu .home-model-tabs{display:flex;flex-direction:row;gap:4px;padding:0;margin:0 0 8px;background:transparent}
.home-agent-menu .home-model-tabs button{display:block;width:auto;flex:1;text-align:center;padding:6px 8px;border:1px solid var(--line)}
.home-agent-menu .home-model-tabs button.on{background:var(--cffffff1a);color:var(--text)}
.home-agent-menu .home-model-list{display:flex;flex-direction:column}
.home-agent-menu .home-skill-row{display:flex;flex-direction:row;align-items:center;gap:9px}
.home-agent-menu .home-skill-row img{width:42px;height:30px;object-fit:cover;border-radius:6px;background:var(--c262626);flex:none}
.home-agent-menu button:hover{background:var(--cffffff0a)}
.home-agent-menu button small,.home-agent-menu p{font-size:12px;color:var(--dim)}
.home-agent-menu p{margin:8px}
.home-agent-menu input{width:100%;padding:7px 8px;border:1px solid var(--line);border-radius:8px;
  background:var(--bg);color:var(--text);font:inherit;font-size:13px;outline:none;margin-bottom:8px}
.home-agent-menu button:disabled{opacity:.5;cursor:default}
.home-agent-examples{display:flex;justify-content:center;gap:8px;margin-top:18px;overflow:auto;scrollbar-width:none}
.home-agent-examples::-webkit-scrollbar{display:none}
.home-agent-examples button{height:28px;flex:none;padding:0 11px;border:1px solid var(--cffffff1a);border-radius:999px;
  color:var(--ca8a8a8);font-size:12px;line-height:20px;transition:background .15s ease,color .15s ease}
.home-agent-examples button:hover{background:var(--cffffff14);color:var(--text)}
.home-agent-foot{text-align:center;margin-top:12px;color:var(--c8a8a8a);font-size:12px;line-height:18px}
@media(prefers-reduced-motion:reduce){
  .home-agent-intro{transition:none}
  .home-agent-intro::before{animation:none}
}
/* hero 那一整块（.hero* / .cta / .hc* / .caps / .cap-i*）的样式随 HOME_MAIN 里
   那一块一起拆了（见那儿的注释）。padding-top 从 0 改成 24：活动条拆掉之后
   第一块紧贴顶栏，24 是原来 hero 上面那口气。 */

/* Banner：3 张 416×178 可见、gap 16、radius 20，下面一排圆点。
   轨道用 translateX 走位，一次走一张（--bn-w 是「一张 + 一个 gap」，JS 不参与算尺寸，
   免得响应式换档时 JS 和 CSS 各算一份、对不上）。 */
.bn-sec{gap:0}
.bn{height:178px;position:relative;overflow:hidden;border-radius:20px}
.bn-tk{display:flex;gap:16px;height:100%;will-change:transform;
  transition:transform .4s cubic-bezier(.33,.68,0,1)}
.bn-tk.no-a{transition:none}
.bn-s{flex:0 0 calc((100% - 32px)/3);border-radius:20px;background:var(--c1c1c1c);
  border:1px solid var(--line)}
.bn-tip{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
  color:var(--c525252);font-size:13px;pointer-events:none}
.bn-dots{height:24px;display:flex;align-items:center;justify-content:center;gap:6px;padding-bottom:8px}
.bn-dots i{width:6px;height:6px;border-radius:50%;background:var(--c3a3a3a);display:block;
  cursor:pointer;transition:width .25s ease,background .25s ease}
.bn-dots i.on{background:var(--c6b6b6b);width:16px;border-radius:3px}

/* ── 「新建画布创作」大卡。窄档才出现。
   两个动画模块的变量名：连线格 lk、幽灵卡 nd、端口点 pt、点阵 dg。 */
.ncv-sec,.mr-sec{display:none}
:root.nar .ncv-sec,:root.nar .mr-sec{display:block}
.ncv{position:relative;display:block;width:100%;height:160px;border-radius:12px;
  border:1px solid var(--cffffff29);background:var(--cffffff0f);overflow:hidden;padding:0;
  --lkw:104px;--lkh:50px;--ndw:112px;--ndh:64px;--ndr:10px;--nds:1.5px;
  --ptz:6px;--pgp:6px;--ndx:48px;--dg:18px}
/* iPad 竖屏落在 768–1279 那一档，那档整组数都不一样 */
@media (min-width:768px){
  .ncv{--lkw:120px;--lkh:58px;--ndw:140px;--ndh:80px;--ndr:10.5px;
    --ptz:7px;--pgp:7px;--ndx:34px}
}
.ncv:active{background:var(--cffffff1a)}

/* ── 底纹点阵 + 涟漪。
   root 上那张椭圆 mask 是给中间挖洞用的：胶囊和字底下那圈点要淡下去，
   不然白胶囊压在密点上，边缘会毛。 */
.ncv-bg{position:absolute;inset:0;overflow:hidden;contain:paint;
  -webkit-mask-image:radial-gradient(ellipse 210px 72px at 50% 50%,transparent 0%,transparent 28%,
    var(--cffffff59) 55%,var(--cfff) 100%);
  mask-image:radial-gradient(ellipse 210px 72px at 50% 50%,transparent 0%,transparent 28%,
    var(--cffffff59) 55%,var(--cfff) 100%)}
.ncv-d0,.ncv-d1{position:absolute;inset:0;background-size:var(--dg) var(--dg)}
.ncv-d0{background-image:radial-gradient(circle,var(--cffffff1a) .3px,transparent 1.4px)}
/* 亮的那层平时整层透明，靠一张**环形** mask 从中间往外扩，扩到哪儿哪儿的点才亮 */
.ncv-d1{opacity:0;background-image:radial-gradient(circle,var(--cffffffb3) .3px,transparent 1.4px);
  -webkit-mask-image:radial-gradient(circle,transparent 18%,var(--cffffff33) 32%,
    var(--cffffffd9) 50%,var(--cffffff33) 68%,transparent 82%);
  mask-image:radial-gradient(circle,transparent 18%,var(--cffffff33) 32%,
    var(--cffffffd9) 50%,var(--cffffff33) 68%,transparent 82%);
  -webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;
  -webkit-mask-position:center;mask-position:center;
  animation:ncvRipple 4s cubic-bezier(.33,0,.2,1) infinite}
/* -2s = 半个周期。不是「第二圈晚两秒」，是它一上来就已经跑到一半了 */
.ncv-d2{animation-delay:-2s}
@keyframes ncvRipple{
  0%{-webkit-mask-size:80px 80px;mask-size:80px 80px;opacity:0}
  16%{opacity:1}
  100%{-webkit-mask-size:1200px 1200px;mask-size:1200px 1200px;opacity:0}
}
/* 那层向下的辉光：暗色下是从透明到 15% 白，整块虚化 20px */
.ncv-gl{position:absolute;inset:-24%;z-index:0;pointer-events:none;filter:blur(20px);
  background:linear-gradient(to bottom,transparent 40%,var(--cffffff26))}

/* ── 连线与幽灵卡。
   舞台就是胶囊本身，两组连线各自挂在它左右外面，右边那组整组镜像。 */
.ncv-m{position:relative;z-index:1;height:100%;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:13px}
.ncv-st{position:relative}
.ncv-gp{position:absolute;top:50%;width:var(--lkw);height:calc(var(--lkh) * 2);
  translate:0 -50%}
.ncv-gpl{right:calc(100% + var(--pgp))}
.ncv-gpr{left:calc(100% + var(--pgp));transform:scaleX(-1)}
.ncv-lk{position:absolute;left:0;width:var(--lkw);height:var(--lkh);overflow:visible;
  display:block}
.ncv-lku{top:0}
.ncv-lkl{bottom:0;transform:scaleY(-1)}
.ncv-lk path{fill:none;stroke-width:var(--nds);vector-effect:non-scaling-stroke}
.ncv-lb{stroke:var(--cffffff29)}
/* 流光：pathLength=1 之后 dasharray 说的是「整条路的百分比」，
   .24 长的一小段亮、2.76 长的空 —— 一条路上只可能有一段，不会串成虚线。
   35% 之后停住，剩下 65% 是**空档**，所以看着是「隔一会儿走一趟」而不是一直转 */
.ncv-lf{stroke:var(--cfff);opacity:.5;stroke-linecap:round;stroke-dasharray:.24 2.76;
  stroke-dashoffset:-1;animation:ncvFlow 4s cubic-bezier(.4,0,.2,1) 1.6s infinite}
.ncv-lf2{animation-delay:-.4s}
@keyframes ncvFlow{0%{stroke-dashoffset:-1}35%,100%{stroke-dashoffset:.24}}
.ncv-nd{position:absolute;width:var(--ndw);height:var(--ndh);border-radius:var(--ndr);
  border:var(--nds) solid var(--cffffff29);background:var(--cffffff0a);
  backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}
.ncv-ndu{top:calc(var(--ndh) / -2);right:calc(100% - var(--ndx))}
.ncv-ndl{top:calc(var(--lkh) * 2 - var(--ndh) / 2 + 22px);right:calc(100% - var(--ndx))}
/* 端口点：留一颗淡的，不是 opacity:0 ——
   全隐掉的话「线接在哪儿」这件事就没有落点了 */
.ncv-pt{position:absolute;top:50%;right:0;width:var(--ptz);height:var(--ptz);
  border-radius:9999px;background:var(--cffffff40);translate:50% -50%}

/* ── 中间那颗胶囊：白底黑图标，不是品牌色方块 */
.ncv-c{position:relative;z-index:2;width:98px;height:56px;border-radius:17.5px;
  border:1.75px solid var(--c2a2a2a);overflow:hidden;
  background:linear-gradient(to bottom,var(--cfff) 25.3%,var(--cffffffd9) 89%);
  box-shadow:0 1.75px 21px var(--cffffff1f);
  display:flex;align-items:center;justify-content:center;
  transition:transform .2s ease-out}
.ncv:hover .ncv-c{transform:scale(1.05)}
.ncv-i{width:42px;height:42px;display:flex;align-items:center;justify-content:center;
  color:var(--c0a0a0a)}
.ncv-i svg{width:20.125px;height:20.125px;display:block}
.ncv-t{font-size:16px;line-height:24px;font-weight:500;color:var(--cf7f7f7)}
/* 关了动效就别动。涟漪停在中景、流光停在起点，图还是完整的一幅 */
@media (prefers-reduced-motion:reduce){
  .ncv-d1{animation:none;opacity:.3;-webkit-mask-size:280px 280px;mask-size:280px 280px}
  .ncv-d2{display:none}
  .ncv-lf{animation:none;stroke-dashoffset:-.38}
  .ncv-lf2{display:none}
  .ncv:hover .ncv-c{transform:none}
}

/* ── 最近项目（窄档主栏）。侧栏那份是 207 宽的窄条，这儿有 353，
   所以缩略图放到 64×44、名字底下补一行日期 —— 侧栏那条挤不下日期，这儿挤得下。 */
/* 组头：整行 h32、左垫 8、标题和按钮两端对齐。
   标题沿用 .tv-h（18px），不改成 20px —— 那是整页块头的号，
   单独把这一行放大会跟下面 TV Show 那行错开半档。 */
.mr-hd{display:flex;align-items:center;justify-content:space-between;height:32px;
  padding-left:4px;margin-bottom:20px}
.mr-hd .tv-h{margin:0}
.mr-ls{display:flex;flex-direction:column;gap:4px}
.mr-ls a{height:56px;border-radius:14px;display:flex;align-items:center;
  padding:6px 10px 6px 6px;gap:12px}
.mr-ls a:active{background:var(--cffffff0f)}
/* 点下去到新页面画出来，中间有小半秒屏幕上什么都不动 —— 手机上那半秒会被当成「没点着」，
   于是有人连点两三下（用户 2026-08-30 报的就是这件事）。
   :active 只活到手指抬起，抬手到新页面之间正是空的那一段，所以点中的那一行挂一个 .go：
   按下的底色留住、日期那一行换成「正在打开…」。整页导航自己会把它连页面一起换掉，不用收尾。 */
.mr-ls a.go{background:var(--cffffff0f)}
.mr-ls .th{width:64px;height:44px;border-radius:8px;border:1px solid var(--line);
  background:var(--c212121);flex:0 0 auto;overflow:hidden}
.mr-ls .th img{width:100%;height:100%;object-fit:cover;display:block}
.mr-ls .bx{flex:1;min-width:0;display:flex;flex-direction:column}
.mr-ls .nm{font-size:14px;line-height:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mr-ls .dt{font-size:12px;line-height:18px;color:var(--dim)}
.mr-ls .none{padding:0 8px;font-size:13px;color:var(--c6b6b6b)}

/* 块头（.sec-h / .sec-more）和 .agent* 那一套跟着「接入我的 AI」整段一起拆了 ——
   块头只有那一段在用（TV Show 走的是自己的 .tv-h）。 */

/* TV Show：块头 18px、分类条 h34、搜索框 280×40、卡 308×237.3（封面 aspect-video + 信息 64） */
.tv{gap:0}
.tv-h{font-size:18px;line-height:27px;margin:0 0 20px 4px}
.tv-bar{display:flex;align-items:center;gap:16px;margin-bottom:24px}
.tv-cats{flex:1;min-width:0;height:34px;display:flex;align-items:center;gap:8px;overflow:hidden}
.tv-cats i{height:34px;border-radius:8px;padding:0 12px;display:flex;align-items:center;
  font-style:normal;font-size:13px;color:var(--c525252);background:var(--c1c1c1c);flex:0 0 auto}
.tv-cats i.on{color:var(--c6b6b6b);background:var(--c262626)}
.tv-search{width:280px;height:40px;border-radius:10px;border:1px solid var(--line);
  background:var(--c1c1c1c);display:flex;align-items:center;padding:0 17px;flex:0 0 auto}
.tv-search input{flex:1;min-width:0;background:none;border:0;outline:none;color:var(--text);
  font:inherit;font-size:13px}
.tv-search input::placeholder{color:var(--c525252)}
.tv-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
/* 卡 308×237 = 封面 308×173（aspect-video）+ 信息条 64，radius 12。 */
.tvc{border-radius:12px;overflow:hidden;cursor:pointer;transition:background .2s cubic-bezier(.4,0,.2,1)}
.tvc:hover{background:var(--c1c1c1c)}
.tvc .co{position:relative;aspect-ratio:16/9;background:var(--c212121);border-radius:12px;overflow:hidden}
.tvc .co img{width:100%;height:100%;object-fit:cover;display:block}
/* 悬停预览片。盖在封面图上，靠 opacity 换，.2s。
   pointer-events:none：卡整块可点，这层视频不能把点击吃掉 */
.tvc .co video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;
  opacity:0;pointer-events:none;transition:opacity .2s cubic-bezier(.4,0,.2,1)}
.tvc .co video.on{opacity:1}
/* 点赞药丸 53.78×32 @ 距右 12 距上 12，r8、黑 40% + blur 6，图标 16、数字 12/500。
   平时不露、悬停才显，而且**移入立刻、移出等 150ms**（delay 150 挂基态、
   0 挂悬停态）—— 鼠标从一张卡蹭过另一张的边角时不会闪 */
.tvc .lk{height:32px;border-radius:8px;padding:0 12px;
  display:flex;align-items:center;gap:6px;border:0;color:var(--cfff);
  background:rgba(0,0,0,.4);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);
  opacity:0;transition:opacity .2s cubic-bezier(.4,0,.2,1) .15s,background .2s}
.tvc:hover .lk{opacity:1;transition-delay:0s}
.tvc .lk:hover{background:rgba(0,0,0,.6)}
.tvc .lk svg{width:16px;height:16px;flex:0 0 auto;display:block}
/* font-variant-numeric:tabular-nums：8→9、99→100 的时候药丸不跟着抖 */
.tvc .lk b{font-size:12px;font-weight:500;line-height:16px;font-variant-numeric:tabular-nums}
.tvc .lk.on svg{color:var(--cf76560)}
.tvc .co .none{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
  color:var(--c424242);font-size:12px}
/* 左上角标：69×24 带边胶囊在 +8/+8。写的是这份快照有多大 —— 真话，不是标签 */
.tvc .bg{position:absolute;left:8px;top:8px;height:24px;border-radius:8px;padding:0 8px;
  display:flex;align-items:center;font-size:12px;color:var(--cfff);background:var(--c14141480);
  border:1px solid var(--cffffff14)}
/* 右上那一格。平时只放一颗 ♡，**自己分享的**那块上还要多一颗「撤下」，
   所以这儿是一行 flex，不是两个各自 absolute 的东西 ——
   两个都写 right:12px 就会叠在一起，而「叠没叠」取决于这块卡是不是我的，
   等于把一个只在少数卡上出现的 bug 留在那儿。 */
.tvc .tr{position:absolute;right:12px;top:12px;display:flex;align-items:center;gap:6px;z-index:10}
/* 62×32 那格（常驻、z10）。源片删了之后 filmId 变 null，
   画布里那条入口就找不到它了，这颗是唯一能撤下的地方 */
.tvc .own{height:32px;border-radius:8px;padding:0 10px;
  display:flex;align-items:center;font-size:12px;color:var(--cfff);background:var(--c14141499);
  border:1px solid var(--cffffff1f)}
.tvc .own:hover{background:var(--c141414eb)}
/* 审核角标。只有作者自己看得见自己那块的状态 —— 墙上根本不挂别人没过审的。
   卡整块压暗，一眼就能跟已经在墙上的那些分开 */
.tvc.off .co img{opacity:.45}
.tvc .st{position:absolute;left:8px;bottom:8px;height:24px;border-radius:8px;padding:0 8px;
  display:flex;align-items:center;font-size:12px;border:1px solid transparent}
.tvc .st.wait{background:rgba(242,138,46,.16);color:var(--cf2a95e);border-color:rgba(242,138,46,.3)}
.tvc .st.bad{background:rgba(231,76,60,.16);color:var(--cff9c92);border-color:rgba(231,76,60,.3)}
/* 信息条：padding 12px 8px，里面一行 292×40 两端对齐 */
.tvc .in{height:64px;padding:12px 8px;display:flex;align-items:center;justify-content:space-between;gap:8px}
.tvc .tx{flex:1;min-width:0;display:flex;flex-direction:column}
.tvc .tx b{font-size:14px;font-weight:500;line-height:20px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tvc .tx span{font-size:12px;line-height:20px;color:var(--dim);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 「用这个模板」112×32，
   **平时收起来、悬停才滑出**（max-width 0 + transition all .2s）：
   那一行 292 宽，作者名和片名平时要整条用 */
.tvc .use{width:112px;height:32px;border-radius:8px;flex:0 0 auto;max-width:0;padding:0;
  overflow:hidden;white-space:nowrap;border:0 solid var(--line);background:var(--c262626cc);
  font-size:13px;display:flex;align-items:center;justify-content:center;
  transition:all .2s cubic-bezier(.4,0,.2,1)}
/* 收起来的时候连边框一起收：max-width:0 只收内容，1px 的左右边还在，
   四张卡之间就会各立一条竖线 —— 第一版截图上那三道就是这么来的 */
.tvc:hover .use{max-width:112px;border-width:1px}
.tvc .use:hover{background:var(--float)}
.tv-tip{margin-top:20px;color:var(--c525252);font-size:13px;text-align:center}
/* 墙上那张卡点开之后的详情框。比删除框宽一点，因为要摆一张封面 */
.tv-dlg{width:min(420px,calc(100vw - 32px))}
.tv-dlg .co{margin-top:12px;aspect-ratio:16/9;border-radius:8px;overflow:hidden;background:var(--c171717)}
.tv-dlg .co img{width:100%;height:100%;object-fit:cover;display:block}

/* ══ 手机 ══（393×852） */
/* 段间距 60 → 24。
   padding-top 0：手机上第一块就贴在 50 高的顶栏底下，y 正好 50。 */
:root.mob .secs{gap:24px;padding-top:0}
/* 窄屏仍然只有一个输入框；工具保持可点，长提示可自然换行。 */
:root.mob .home-agent{width:100%;padding:20px 0 0}
:root.mob .home-agent-title{font-size:20px;line-height:28px;margin-bottom:20px}
:root.mob .home-agent-compose{padding:18px 14px 12px;border-radius:20px;min-height:196px}
:root.mob .home-agent-editor,:root.mob .home-agent-editor .a-in{min-height:106px}
:root.mob .home-agent-editor .a-in,:root.mob .home-agent-intro{font-size:15px;line-height:26px}
:root.mob .home-agent-intro::before{height:18px;vertical-align:-3px}
:root.mob .home-agent-tools{gap:2px;margin-top:12px}
:root.mob .home-agent-tools button{width:32px;height:36px}
:root.mob .home-agent-tools button svg{width:18px;height:18px}
:root.mob .home-agent-tools .home-agent-who{width:auto;padding:0 6px;max-width:85px;font-size:14px}
:root.mob .home-agent-ring{width:22px}
:root.mob .home-agent-tools #homeAgentSend{width:36px;height:36px;border-radius:12px}
:root.mob .home-agent-examples{gap:6px;margin-top:14px}
:root.mob .home-agent-examples button{padding:0 9px;font-size:11px}
:root.mob .home-agent-foot{font-size:11px;line-height:17px}
/* Banner：手机上一张 353×44 的图，圆角 12，
   一屏一张、片间距 12（相邻片 x 差 365 = 353 + 12）。 */
:root.mob .bn{height:44px;border-radius:12px}
:root.mob .bn-tk{gap:12px}
:root.mob .bn-s{flex:0 0 100%;border-radius:12px}
/* 块头 18 → 16（768 以下落回默认） */
:root.mob .tv-h{font-size:16px;line-height:24px;margin:0 0 16px 4px}
/* 分类条和搜索框竖着摞（768 以下是 flex-col），中间 12。
   分类条**横向滚**，不是截断 —— 出了 393 的那几颗还照样能划到。 */
:root.mob .tv-bar{flex-direction:column;align-items:stretch;gap:12px;margin-bottom:16px}
:root.mob .tv-cats{overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
:root.mob .tv-cats::-webkit-scrollbar{display:none}
:root.mob .tv-search{width:100%;flex:1 1 auto}
/* 墙：两列 gap 8（卡落在 x=20 和 x=200，各 172 宽；纵向 pitch 157 = 149 + 8） */
:root.mob .tv-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
/* 手机上卡和封面**没有圆角**：圆角只在 768 以上生效。 */
:root.mob .tvc,:root.mob .tvc .co{border-radius:0}
/* 信息条 64 → 52，padding 12px 8px → 6px 8px */
:root.mob .tvc .in{height:52px;padding:6px 8px}
/* 悬停才出的那些，手机上常显：悬停隐藏只在 768 以上生效。
   触摸屏没有悬停，不常显等于在手机上把这颗点赞删了。
   「用这个模板」不在此列：手机上照样是收起来的。 */
:root.mob .tvc .lk{opacity:1;transition-delay:0s}
/* 左上那颗「N 镜 · M 节点」角标手机上**整颗不出现**。
   393 宽下的卡是 172×149 = 封面 172×97 + 信息条 172×52，封面上一颗角标都没有。
   这两个数不是没地方去 —— 是该去点进卡之后那一页，那页还没做。 */
:root.mob .tvc .bg{display:none}
/* 角标没了之后右上那一格不用再避让，回到横排。 */
:root.mob .tvc .tr{flex-direction:row;align-items:center}
`

/**
 * 项目页主栏。居中、最宽 1440，网格
 * 768 起 3 列、1024 起 4 列、1280 起 5 列，gap 16。
 * 侧栏展开时内容 1280 宽，(1280-4*16)/5 = **243.2** 的卡宽。
 */
const PROJECT_MAIN = String.raw`
<div class="crumb">
  <button class="back" id="back">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5L5.5 8l4.5 4.5"/></svg>
    <span data-i18n="workbench:back">返回</span>
  </button>
  <div class="here" id="here" data-i18n="home:allProjects">全部项目</div>
  <div class="sp"></div>
  <button class="mkdir" id="mkdir">新建文件夹</button>
</div>
<div class="grid" id="grid"></div>
<div class="end" id="end">没有更多了</div>
<div id="menu"></div>
<div id="pop"></div>
<input type="file" id="pick" accept="image/*" hidden>
`

const PROJECT_CSS = String.raw`
/* 面包屑行：**壳 40 高**、里面的件 32 高顶对齐，上 8 下 24，而且是 sticky 的
   （z 20 + 页面底色，滚下去这一行还钉在顶上）。
   行 280,122,1280,40 → 网格落在 122+40+24 = 186。
   「返回」72×32；当前位置 16px/500 在 +4 处；右「新建文件夹」108×32 */
/* top 50 = 主栏顶栏的高。**原来是 114**（= 活动条 64 + 顶栏 50），活动条 2026-08-15
   拆了之后这个数就大了 64：它自己钉在 114、原来那个位子空着，于是整片项目卡被它压掉一截
   （第一行卡的上沿被切）。sticky 的偏移必须跟着上面钉住的那几层的总高走 */
.crumb{height:40px;display:flex;align-items:flex-start;margin:8px 0 24px;
  position:sticky;top:50px;z-index:10;background:var(--c161616)}
/* 宽度写死 72 / 108，不靠 padding 推：字体不一样时，
   同样的 13px + padding 12 算出来是 70 和 89，一路把「全部项目」顶偏。
   对得住的是**盒子**。 */
.crumb .back{width:72px;height:32px;border-radius:8px;display:flex;align-items:center;
  justify-content:center;gap:4px;font-size:13px}
.crumb .back:hover{background:var(--cffffff0f)}
.crumb .back svg{width:16px;height:16px}
.crumb .here{margin-left:17px;margin-top:4px;font-size:16px;line-height:24px;font-weight:500;
  white-space:nowrap}
.crumb .sp{flex:1}
.crumb .mkdir{width:108px;height:32px;border-radius:8px;display:flex;align-items:center;
  justify-content:center;gap:4px;font-size:13px;background:var(--cffffff1a);color:var(--text)}
.crumb .mkdir:hover{background:var(--cffffff29)}

/* 列表末尾那条「没有更多了」：整行 1440×84，字块 70×20（14px/600），居中。
   一次全取，所以它恒显 */
.end{height:84px;display:flex;align-items:center;justify-content:center;
  font-size:14px;line-height:20px;font-weight:600;color:var(--dim)}

/* 网格 5 列 gap 16 —— 卡宽算出来 243.2 */
.grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:16px}
@media (max-width:1279px){.grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (max-width:1023px){.grid{grid-template-columns:repeat(3,minmax(0,1fr))}}

/* 「开始创作」卡 **243×137，就只有缩略图那一截**：
   aspect-video、radius 12、1px rgb(82,82,82)、底 rgb(42,42,42)、gap 8，
   居中一枚图标 +「开始创作」14px/500。

   这张卡先后错过几次，都是想当然：
   1. 按「新建卡」的惯例画了一圈 **dashed** —— 应该是**实线**；
   2. 发现虚线不对之后，拿 ffmpeg 在卡里面取了三个点全是 rgb(42,42,42)，
      就断定「根本没有边」把它删了 —— 取样点全落在卡内部，1px 的边压根没被采到。
   3. 底下那条「创建新的视频项目」是多加的 —— 这张卡**没有信息条**，
      194.8 - 137 = 57.8 就是这么差出来的。

   align-self:start：grid 默认 stretch 会把它拉到跟项目卡一样高，那 57.8 就没了。 */
.mk{align-self:start;cursor:pointer}
.mk .co{aspect-ratio:16/9;border-radius:12px;background:var(--c2a2a2a);border:1px solid var(--c525252);
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px}
.mk:hover .co{background:var(--c333)}
.mk .co svg{width:24px;height:24px;color:var(--cc8c8c8)}
.mk .co b{font-size:14px;font-weight:500;line-height:22px}

/* 项目卡 / 文件夹卡是**同一个壳**：radius 12、缩略图 aspect-video、底栏 58 padding 8。
   缩略图外面那圈 1px：卡 243×137，里面的 img 是 241×135 落在 +1,+1 */
.card{border-radius:12px;overflow:hidden;position:relative}
.card .co{aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:var(--c212121);
  border:1px solid var(--line);display:flex;align-items:center;justify-content:center;
  cursor:pointer;position:relative}
.card .co img{width:100%;height:100%;object-fit:cover;display:block}
/* 项目空态：底 rgb(33,33,33) + 66×66 的图标。
   图标色是 rgb(66,66,66) —— 33 + (255−33)×0.15 = 66，即「白 15%」压在这块底上。
   直接写渲染值。 */
.card .co .ph{width:66px;height:66px;color:var(--c424242)}
/* 文件夹缩略图：左上带页签的文件夹形状，底 rgb(42,42,42) */
.card.dir .co{background:var(--c2a2a2a)}
.card.dir .co svg{width:64px;height:64px;color:var(--c525252)}
/* gap 8 是倒推出来的：8 + 左列 195.2 + gap + ⋯24 + 8 = 243.2。
   写 4 的那版就地改名框量出来 199.2，宽了 4 —— 差就差在这儿 */
.card .ft{height:58px;padding:8px;display:flex;align-items:flex-start;gap:8px}
.card .ft .l{flex:1;min-width:0}
.card .ft .t{height:20px;margin-bottom:6px;display:flex;align-items:center}
.card .ft .t p{margin:0;font-size:14px;font-weight:500;line-height:22px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;width:100%}
.card .ft .d{margin:0;font-size:12px;line-height:16px;color:var(--c919191)}
/* 就地重命名的输入框：195.2×24、padding 0 6、radius 4、底 #171717、1px #525252 的环 */
.card .ft .t input{width:100%;height:24px;padding:0 6px;border-radius:4px;background:var(--c171717);
  border:0;outline:none;color:var(--text);font:inherit;font-size:14px;font-weight:500;line-height:20px;
  box-shadow:0 0 0 1px var(--c525252)}
/* ⋯ **常驻**，不是悬停才出。
   整张卡唯一的悬停反馈就是这 24×24 的底 —— 卡本身不缩放也不换底色，别加戏 */
.card .dots{width:24px;height:24px;border-radius:6px;display:flex;align-items:center;
  justify-content:center;color:var(--dim);flex:0 0 auto}
.card .dots:hover,.card .dots.on{background:var(--cffffff1a)}
.card .dots svg{width:12px;height:12px}
.card .badge{position:absolute;left:8px;top:8px;height:22px;border-radius:6px;padding:0 8px;
  display:flex;align-items:center;font-size:12px;background:var(--c14141499);color:var(--cfff)}

/* ⋯ 菜单：项目 150 宽六条、文件夹 140 宽四条。padding 6、radius 12、底 #363636 */
#menu,#pop{position:fixed;z-index:120;display:none;padding:6px;border-radius:12px;
  background:var(--c363636);box-shadow:0 8px 32px rgba(0,0,0,.15),0 2px 8px rgba(0,0,0,.1);
  backdrop-filter:blur(16px);flex-direction:column}
#menu.on,#pop.on{display:flex}
#pop{border:1px solid var(--c525252);width:140px}
#menu button,#pop button{height:36px;border-radius:8px;display:flex;align-items:center;
  padding:8px 10px;gap:8px;font-size:13px;line-height:20px;color:var(--cf7f7f7);text-align:left;width:100%}
#menu button:hover,#pop button:hover{background:var(--cffffff1a)}
#menu button.off{color:var(--c6b6b6b);cursor:default}
#menu button.off:hover{background:none}
#menu button .ch{margin-left:auto;width:16px;height:16px;opacity:.7}
#pop .none{height:36px;padding:8px;font-size:13px;line-height:20px;color:var(--dim)}

.empty{grid-column:1/-1;padding:60px 0;text-align:center;color:var(--c6b6b6b);font-size:13px}

/* ══ 手机 ══（393×852） */
/* 面包屑折成两行：第一行「返回 + 全部项目」，第二行是新建文件夹。
   这一行只有三件，所以只需要让 .sp 独占一行把右边那颗顶下去。 */
:root.mob .crumb{height:auto;flex-wrap:wrap;row-gap:8px;margin:8px 0 16px}
:root.mob .crumb .sp{flex:1 0 100%;height:0}
:root.mob .crumb .here{margin-left:17px}
/* 网格两列 gap 8：卡落在 x=20 和 x=201，各 173 宽，纵向 pitch 163 = 155 + 8。
   注意跟 TV 墙不一样，项目卡在手机上**是有圆角的**。 */
:root.mob .grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
`

/** 两页共用的那点脚手架：api / toast / 侧栏最近项目。 */
/**
 * 前半截：$ / esc / api / media / thumb / toast / 弹框 / ymd。
 * 拆出来是因为**详情页没有侧栏也没有顶栏**，却要这几件工具 ——
 * 整份 SHELL_JS 塞过去会去找 #drawer、aside、#recentLs，全是 null。
 * 模板里不许插值（CLAUDE.md 那条坑），所以在 TS 这一层用 + 接起来。
 */
export const BASE_JS = String.raw`
const ht = (key, fallback, params) => typeof window.popT === 'function' ? window.popT(key, params) : fallback
const $ = (s, r) => (r || document).querySelector(s)
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/**
 * 新建项目只表达一个路由意图，真正的创建由画布页接管。
 * 入口形状：先进入画布壳，再在壳里创建 workspace + 默认画布。
 */
const createFilmHref = (folderId) =>
  '/canvas?newProject=true&createWorkspace=true' +
  (folderId ? '&folderId=' + encodeURIComponent(folderId) : '')

async function shellApiRequest(p, init) {
  const r = await fetch('/api' + p, Object.assign({ headers: { 'content-type': 'application/json' } }, init || {}))
  if (r.status === 401) { location.href = '/oauth/login?returnTo=' + encodeURIComponent(location.pathname + location.search); throw new Error(((window.popT?window.popT("workbench:notSignedIn"):"未登录"))) }
  const t = await r.text()
  let j = null
  try { j = t ? JSON.parse(t) : null } catch (e) { j = null }
  if (!r.ok) {
    const je = j && j.error
    const e = new Error((je && typeof je === 'object' ? je.message : je) || ('HTTP ' + r.status))
    e.code = je && typeof je === 'object' ? je.code : ''
    obApiError(e)
    throw e
  }
  return j
}

/** 封面存的是 data/ 下的相对路径，发出去要走 /media。跟 page.ts 那份是同一个写法 */
const media = (p) => (p ? '/media/' + String(p).split('/').map(encodeURIComponent).join('/') : null)

/**
 * 封面一律走缩略图。**这一屏原来发的是原图**，用户 2026-08-29 报的「首页预览非常卡顿」
 * 就是它：量到 7 张封面原图合计 22 962 132 字节，最大的两张 5.8 MB / 8.5 MB，
 * 而它们落在 173×97 的格子里 —— 浏览器要先把整张解码进内存再缩到 1.7 万像素。
 * 换成 512 那一档之后同样 7 张是 209 670 字节，1/110。
 * 卡的不是网速，是主线程上的解码。
 *
 * 512 这一档：卡在电脑上宽 308（手机 173），2 倍屏要 616 —— 白名单里
 * 256 / 512 / 1024 三档，512 是「够清楚又不浪费」的那一档，
 * 1024 只在放大看的地方才值得（thumb.ts 的白名单和这几档的账在那儿）。
 * 缩不出来（ffmpeg 缺了、格式怪）服务端会原样发原图，所以这一步坏不了功能。
 */
const thumb = (p, w) => { const u = media(p); return u ? u + '?w=' + (w || 512) : null }

let toastT = 0
const shellLocaleWrites = new Set(), shellLocaleFaults = new Set()
function api(p, init) {
  const request = shellApiRequest(p, init)
  if (init && init.method && !/^(GET|HEAD)$/i.test(init.method)) {
    shellLocaleWrites.add(request)
    request.then(() => shellLocaleFaults.delete(p), () => shellLocaleFaults.add(p)).finally(() => shellLocaleWrites.delete(request))
  }
  return request
}
if (window.popRegisterLocaleGuard) window.popRegisterLocaleGuard(async () => {
  const message = key => ht('account:' + key, '页面有未保存的修改，请先保存后再切换语言')
  if (document.querySelector('dialog[open],#dlg.on')) return message('unsaved')
  document.activeElement?.blur()
  await Promise.resolve()
  const deadline = Date.now() + 15000
  while (shellLocaleWrites.size) {
    if (Date.now() >= deadline) return message('savePending')
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  return shellLocaleFaults.size ? message('saveFailed') : true
})

function toast(msg, bad) {
  const el = $('#toast')
  el.textContent = msg
  el.classList.toggle('bad', !!bad)
  el.classList.add('on')
  clearTimeout(toastT)
  toastT = setTimeout(() => el.classList.remove('on'), 2600)
}

/** 弹框壳。填 innerHTML 的是各页自己，开关和「点空白处关掉」在这儿，两页共用 */
function openDlg(html) { const m = $('#mask'); m.innerHTML = html; m.classList.add('on'); return m }
function closeDlg() { $('#mask').classList.remove('on'); $('#mask').innerHTML = '' }
if ($('#mask')) $('#mask').onmousedown = (e) => { if (e.target.id === 'mask') closeDlg() }

/** 日期：卡片底栏只有年月日 */
function ymd(ms) {
  const d = new Date(ms)
  const p = (n) => (n < 10 ? '0' + n : String(n))
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
}

`

/** 后半截：侧栏 / 顶栏 / 抽屉，只有 shell() 那三页要。 */
const SHELL_REST_JS = String.raw`
/**
 * 侧栏「最近项目」。点进去是画布。
 * 只取前 5 条 —— 那块高 296，一条 pitch 52，装得下的就是 5 条多一点。
 */
async function fillRecent() {
  const box = $('#recentLs')
  if (!box) return
  let list = []
  try { list = await api('/films') } catch (e) { return }
  list.sort((a, b) => b.updatedAt - a.updatedAt)
  if (!list.length) { box.innerHTML = '<div class="none">' + esc(ht('home:noProjects', '还没有项目')) + '</div>'; return }
  box.innerHTML = list.slice(0, 5).map((f) =>
    '<a href="/canvas?film=' + encodeURIComponent(f.id) + '" title="' + esc(f.title || ht('home:unnamed', '未命名项目')) + '">' +
    /* 这块缩略图只有几十像素宽，发原图等于让人白下几百 KB（三倍屏也只要 200 上下）。
       ?w= 只认 256/512/1024 三档，256 是够得着的那一档 */
    '<span class="th">' + (f.cover ? '<img src="' + esc(thumb(f.cover, 256)) + '" alt="" decoding="async">' : '') + '</span>' +
    '<span class="nm">' + esc(f.title || ht('home:unnamed', '未命名项目')) + '</span></a>').join('')
}

/**
 * 顶栏账号入口；与画布页共用账号菜单。
 */
async function fillTop() {
  let me = null
  try { me = await api('/me') } catch (e) { return }
  window.apMe = me // 账号面板和改昵称对话框（account-panel.ts）读它，见那边文件头
  obSetState(me.onboarding)
  // 单用户模式没有站内充值，继续隐藏积分超市和会员占位。
  if (me && me.standalone) {
    for (const id of ['#tbShop', '#tbVip']) { const b = $(id); if (b) b.style.display = 'none' }
  }
  const nm = me ? (me.name || me.username || ht('home:me', '我')) : null
  const who = $('#who')
  if (who && nm) {
    who.innerHTML = me.picture ? '<img src="' + esc(me.picture) + '" alt="">' : esc(Array.from(nm)[0])
    who.title = nm
  }
  homePanel()
  // 抽屉头上那条账号（手机上顶栏没有头像，这是唯一一处）。
  // 有头像图就发图，没有就画首字 —— 跟画布顶栏那颗（page.ts 的 topAv）同一个规矩
  const face = $('#dwFace')
  if (face && me) {
    face.innerHTML = me.picture
      ? '<img src="' + esc(me.picture) + '" alt="">'
      : esc(Array.from(nm || '·')[0])
  }
  if ($('#dwName') && nm) $('#dwName').textContent = nm
}

/** Shared account actions; provider balances are not estimated locally. */
function homePanel() {
  const box = $('#topMenuBox'), me = window.apMe
  if (!box || !me) return
  box.innerHTML = apPanelHtml(me, { theme: 'apToggleTheme()' })
}
/* 改完昵称：头像首字、抽屉里那条名字、面板当场跟着变（原来那版是 prompt + 整页重刷） */
window.apNickDone = () => {
  const me = window.apMe
  const nm = me.name || me.username || ht('home:me', '我')
  const who = $('#who')
  if (who && !me.picture) who.textContent = Array.from(nm)[0]
  if (who) who.title = nm
  if ($('#dwName')) $('#dwName').textContent = nm
  if (!me.picture && $('#dwFace')) $('#dwFace').textContent = Array.from(nm)[0]
  homePanel()
}

/**
 * 抽屉底下那颗深浅色开关。
 *
 * 主题是**整站一份**（localStorage 的 pop_theme + :root.light），
 * 画布那边早就有这颗（page.ts 的 setTheme），首页/项目页一直没有入口。
 *
 * 三个字面量都带引号：page.ts 那处曾经漏过引号，写成 contains(light)，
 * 结果整颗按钮静悄悄地什么都不干。
 */
if ($('#dwSw')) {
  $('#dwSw').onclick = () => {
    const on = !document.documentElement.classList.contains('light')
    document.documentElement.classList.toggle('light', on)
    try { localStorage.setItem('pop_theme', on ? 'light' : 'dark') } catch (e) {}
  }
}

/**
 * 抽屉的开关。手机上侧栏平时收在屏幕左边外头，☰ 把它推出来。
 * 关的路子留三条：点遮罩、按 Esc、点中里面任何一条链接 ——
 * 最后这条不是多余的：那一下要跳页，浏览器回退回来时 body 上的类还在，
 * 人看到的是一张自己没打开过的抽屉。
 */
function drawer(on) { document.body.classList.toggle('drawer', !!on) }
if ($('#ham')) $('#ham').onclick = () => drawer(!document.body.classList.contains('drawer'))
if ($('#drawer')) {
  /* 关：用 pointerdown 不用 click。click 要等浏览器确认这一下不是双击/不是拖拽，
     手指抬起来之后还得再等一小会儿；pointerdown 是手指刚碰上就走。
     用户报的「反应迟钝」有一半在这儿，另一半是原来那个 body overflow 重排（见 CSS）。 */
  $('#drawer').addEventListener('pointerdown', () => drawer(false))
  /* 滚轮那一路：遮罩的 touch-action 只管手指，鼠标滚轮还得挡一下 */
  $('#drawer').addEventListener('wheel', (e) => e.preventDefault(), { passive: false })
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') drawer(false) })
if ($('aside')) $('aside').addEventListener('click', (e) => { if (e.target.closest('a')) drawer(false) })

/**
 * 视口变了要重算这两个类。宽度那一半是会跨来跨去的（转屏、拖窗口），
 * UA 那一半是常量、重算不会把它算没。
 *
 * **两档不是一档**：
 * 侧栏收成抽屉是 **992**，900 宽还是抽屉 + 汉堡，
 * 1000 宽侧栏才回来；而网格列数换的是 **768**。
 * 所以 .nar 管外壳（抽屉 / 汉堡 / 20 边距 —— 900 宽内容列 20,114,860 也是 20 边距），
 * .mob 管内容（两列网格、常显浮层、直角卡）。
 *
 * 回到桌面档时顺手把抽屉关掉：不关的话 body 上留着的那个类
 * 会在下次变窄时让抽屉凭空张开。
 */
function mobSync() {
  const d = document.documentElement
  const u = navigator.userAgentData
  const ua = (u && u.mobile === true) ||
    /Android|iPhone|iPad|iPod|IEMobile|BlackBerry|Opera Mini/i.test(navigator.userAgent)
  const m = ua || d.clientWidth < 768
  const n = ua || d.clientWidth < 992
  d.classList.toggle('mob', m)
  d.classList.toggle('nar', n)
  if (!n) drawer(false)
}
addEventListener('resize', mobSync)

document.addEventListener('DOMContentLoaded', () => { if (window.popApply) window.popApply(); fillRecent(); fillTop() })

/**
 * 回到这一页时把内容重新拉一遍。**2026-08-30 加的，用户报「点击回首页，
 * 历史项目和 tvshow 内容不刷新」。**
 *
 * 根因是 bfcache：浏览器按「后退」回来时，整页是从内存里原样端出来的 ——
 * DOMContentLoaded 不再触发、脚本一行都不重跑，所以画面停在你离开时那一刻。
 * 刚在画布里改完名字、刚发了一支片上墙，退回来看见的还是旧的，
 * 于是人就会去点刷新，或者以为「点了没反应」。
 *
 * 每一页把自己要重拉的东西 push 进 POP_RE，这儿统一在 pageshow 上跑一遍。
 * 只认 e.persisted —— 那才是「从缓存里端出来的」；正常导航本来就会重跑脚本，
 * 再跑一次等于每次进首页都打两遍接口。
 *
 * 另外压 8 秒的节流：iOS 上前后台切换会连发 pageshow，
 * 而这几个接口一次要跑几张表，连着打没有意义。
 */
let POP_RE = [fillRecent, fillTop]
let popReAt = 0
addEventListener('pageshow', (e) => {
  if (!e.persisted) return
  const now = Date.now()
  if (now - popReAt < 8000) return
  popReAt = now
  POP_RE.forEach((f) => { try { f() } catch (err) {} })
})
`

const HOME_JS_A = String.raw`
/* HERO 六张卡、CAPS 四枚胶囊、STEPS 三步清单三份数据跟着 hero 和「接入我的 AI」
   那两块一起删了（2026-08-15）。首页现在剩 Banner 轮播、新建大卡（窄档）、
   最近项目（窄档）和 TV Show 那面墙。 */

/**
 * Banner 轮播。2026-08-29 用户「轮播片也抄」，所以这儿是**真的轮子**：
 * 自己走、圆点跟着亮、手指能划、按住不走。
 *
 * 尺寸一律不进 JS：一步走多远靠量**第一张片到第二张片的 x 差**，
 * 也就是 CSS 里那个 flex-basis 加 gap 算出来的实数。
 * 宽档一屏三张、窄档一屏一张，两档只差 CSS，这段代码一个字都不用改。
 *
 * 片数写 6 不是 3：宽档一屏就露三张，只有三张的话轮子转不起来（走一步就到头）。
 * 内容仍是空板 —— 我们确实没有运营图，这一点没变。
 */
const BN_N = 6
const BN_MS = 4500
let bnI = 0, bnT = 0

function bnStep() {
  const tk = $('#bnTk')
  if (!tk) return
  const s = tk.children
  if (s.length < 2) return
  /* 一步 = 相邻两片的 x 差。读实测值，不自己算 —— 换档时 CSS 先变，
     自己算的那份会慢一帧，看着就是「跳一下再对齐」。 */
  const step = s[1].getBoundingClientRect().left - s[0].getBoundingClientRect().left
  tk.style.transform = 'translateX(' + (-step * bnI) + 'px)'
  const ds = $('#bnDots')
  if (ds) for (let i = 0; i < ds.children.length; i++)
    ds.children[i].classList.toggle('on', i === bnI)
}

function bnGo(i, quiet) {
  const tk = $('#bnTk')
  if (!tk) return
  /* 一屏露几张就少几个停位：宽档三张可见、六张片，最后一个停位是 3 不是 5，
     再往后就是右边空一块。用实测宽度反推，同样不写死。 */
  const per = Math.max(1, Math.round($('#bn').clientWidth / tk.children[0].getBoundingClientRect().width))
  const last = Math.max(0, BN_N - per)
  bnI = i > last ? 0 : (i < 0 ? last : i)
  tk.classList.toggle('no-a', !!quiet)
  bnStep()
  if (quiet) requestAnimationFrame(() => tk.classList.remove('no-a'))
}

function bnTick() { clearInterval(bnT); bnT = setInterval(() => bnGo(bnI + 1), BN_MS) }

function bnInit() {
  const tk = $('#bnTk'), ds = $('#bnDots')
  if (!tk || !ds) return
  let a = '', b = ''
  for (let i = 0; i < BN_N; i++) { a += '<div class="bn-s"></div>'; b += '<i></i>' }
  tk.innerHTML = a
  ds.innerHTML = b
  for (let i = 0; i < ds.children.length; i++)
    ds.children[i].onclick = ((k) => () => { bnGo(k); bnTick() })(i)

  /* 手指划。只认横向、超过 40px 才算一次翻页 —— 低于这个数的是滚页面时蹭到的。 */
  let x0 = null, y0 = null
  tk.addEventListener('touchstart', (e) => {
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; clearInterval(bnT)
  }, { passive: true })
  tk.addEventListener('touchend', (e) => {
    if (x0 == null) return
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) bnGo(bnI + (dx < 0 ? 1 : -1))
    x0 = null; bnTick()
  }, { passive: true })

  /* 页面在后台时别空转 —— 回来那一下会连着补好几步，看着像抽风。 */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInterval(bnT); else bnTick()
  })
  addEventListener('resize', () => bnGo(bnI, true))
  bnGo(0, true)
  bnTick()
}

/**
 * 窄档主栏那份「最近项目」。侧栏那份（fillRecent）照旧，两份读同一个接口。
 * 只在窄档渲染：宽档侧栏一直在，摊开就是同一份东西摆两遍。
 */
async function fillMobRecent() {
  const box = $('#mrLs')
  if (!box || !document.documentElement.classList.contains('nar')) return
  let list = []
  try { list = await api('/films') } catch (e) { return }
  list.sort((a, b) => b.updatedAt - a.updatedAt)
  if (!list.length) { box.innerHTML = '<div class="none">' + esc(ht('home:noProjects', '还没有项目')) + '</div>'; return }
  box.innerHTML = list.slice(0, 5).map((f) =>
    '<a href="/canvas?film=' + encodeURIComponent(f.id) + '">' +
    /* 这块缩略图只有几十像素宽，发原图等于让人白下几百 KB（三倍屏也只要 200 上下）。
       ?w= 只认 256/512/1024 三档，256 是够得着的那一档 */
    '<span class="th">' + (f.cover ? '<img src="' + esc(thumb(f.cover, 256)) + '" alt="" decoding="async">' : '') + '</span>' +
    '<span class="bx"><span class="nm">' + esc(f.title || ht('home:unnamed', '未命名项目')) + '</span>' +
    '<span class="dt">' + ymd(f.updatedAt) + '</span></span></a>').join('')
  /* 不 preventDefault —— 该走的还是那条整页导航，这儿只负责让人看见「收到了」 */
  box.onclick = (e) => {
    const a = e.target.closest('a')
    if (!a) return
    a.classList.add('go')
    const d = a.querySelector('.dt')
    if (d) d.textContent = ht('home:opening', '正在打开…')
  }
}

/**
 * 分类条。没有运营给内容打的那套标 —— 多画几颗就是按下去什么都不会发生的假按钮。
 * 所以只有两颗真的：全部 / 我分享的。形状：h34 胶囊、选中态换底。
 */
const TVCATS = [
  { t: ht('home:tvAll', '全部'), mine: false },
  { t: ht('home:tvMine', '我分享的'), mine: true },
]

let SHARES = []
let tvMine = false
let tvQ = ''

function renderHome() {
  renderCats()
}

function renderCats() {
  $('#tvCats').innerHTML = TVCATS.map((c) =>
    '<i class="' + (c.mine === tvMine ? 'on' : '') + '" data-mine="' + (c.mine ? '1' : '') + '">' +
    esc(c.t) + '</i>').join('')
}

// ================================================================ 首页那面墙

/**
 * 墙上的一块。每一块是一份快照，不是活项目 —— 作者接着改自己的片子，这块不跟着变。
 *
 * 卡的形状：封面 aspect-video、信息条 64、
 * 右边那颗 112×32 平时收着悬停才滑出来。这面墙是**给人照着开工**的，
 * 片名和「被复制过几次」才是要一眼看见的东西。
 */
/**
 * 那颗心。点亮了是实心，没点是空心线条 —— 描边和填充是**同一条路径**，
 * 只换 fill/stroke，所以两态的形状严丝合缝，不会在切换那一下跳一下。
 * 颜色一律 currentColor，红是 CSS 里 .lk.on svg 那条给的。
 */
function heart(on) {
  const d = 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78' +
    'l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z'
  return '<svg viewBox="0 0 24 24" ' +
    (on ? 'fill="currentColor" stroke="none"' :
      'fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"') +
    '><path d="' + d + '"></path></svg>'
}

function tvCard(s) {
  const cover = s.cover
    ? '<img src="' + esc(thumb(s.cover)) + '" alt="" loading="lazy" decoding="async">'
    : '<span class="none">' + esc(ht('home:tvNoCover', '还没有封面')) + '</span>'
  /* 悬停播的那一层。**一支预览片都没转好就根本不发这个标签** —— 于是
     wireHover 找不到 video、这块卡连回调都不挂，安安静静停在封面
     （用户 2026-08-27 拍的板）。preload=none 和空 src 一样：
     一面墙二三十块，谁都不该在页面打开的那一秒去连二三十条流。

     data-hls 是**一串**：一张画布可以有好几张成片卡，挨个播（用户 08-27 拍的板）。
     不写 loop —— 一支的循环和多支的接续在这儿是同一件事，都由 ended 那个回调推进，
     留着 loop 的话多支那一路会卡在第一支上永远转圈。 */
  const list = (s.hls || []).map(media)
  const play = list.length
    ? '<video muted playsinline preload="none" data-hls="' + esc(JSON.stringify(list)) + '"></video>'
    : ''
  // 没过审的只有作者自己看得见（服务端 /api/shares 过滤的），所以状态角标只会出现在自己那几块上
  const wait = s.status === 'pending'
  const bad = s.status === 'rejected'
  const st = wait
    ? '<span class="st wait">' + esc(ht('home:tvPending', '审核中')) + '</span>'
    : bad
      ? '<span class="st bad" title="' + esc(s.reviewNote || ht('home:tvNoReason', '没写理由')) + '">' + esc(ht('home:tvRejected', '已驳回')) + '</span>'
      : ''
  return '<div class="tvc' + (wait || bad ? ' off' : '') + '" data-id="' + esc(s.id) + '">' +
    '<div class="co">' + cover + play +
    '<span class="bg">' + ((s.videos || []).length ? ht('home:tvVideos', s.videos.length + ' 条视频', {count:s.videos.length}) : ht('home:tvShots', s.shotCount + ' 镜 · ' + s.nodeCount + ' 节点', {shots:s.shotCount,nodes:s.nodeCount})) + '</span>' + st +
    (s.mine && s.publisher && !wait && !bad ? '<span class="st" title="' + esc(ht('home:tvAdminHint', s.publisher + ' 帮你发布的，你可以随时撤下', {name:s.publisher})) + '">' + esc(ht('home:tvAdmin', '管理员代发')) + '</span>' : '') +
    '<div class="tr">' +
    (s.mine ? '<button class="own" data-act="drop">' + esc(ht('home:tvWithdraw', '撤下')) + '</button>' : '') +
    '<button class="lk' + (s.liked ? ' on' : '') + '" data-act="like">' + heart(s.liked) +
    '<b>' + s.likes + '</b></button>' +
    '</div></div>' +
    '<div class="in"><div class="tx"><b>' + esc(s.title) + '</b><span>' +
    esc(s.author) + (s.mine ? esc(ht('home:tvMe', '（我）')) : '') + ' · ' + esc(ht('home:tvCopies', '被复制 ' + s.copies + ' 次', {count:s.copies})) + '</span></div>' +
    (wait || bad || s.template === false ? '' : '<button class="use" data-act="use">' + esc(ht('home:tvUse', '用这个模板')) + '</button>') +
    '</div></div>'
}

/* ---------------------------------------------------------------- 悬停预览片

  一百来行的 HLS，不引播放器库。为什么值得自己写，src/hls.ts 文件头写了：
  段转成了 fMP4，可以原样 appendBuffer，省掉 hls.js 里那一大坨 TS→fMP4 remux。

  真正让它省流量的是**下面那个「缓冲够 6 秒就停手」的循环**，不是分辨率。
  一部 13 分钟的片子，鼠标扫过去一秒钟只落地一两段（一段 2 秒）；
  换成 <video src=整片.mp4> 的话浏览器会一路往下缓，停不住。 */

`

/** 播放器本体。首页那面墙悬停要用，详情页整片播放也要用，所以单独一段。 */
export const HLS_JS = String.raw`
/**
 * 挂上去开始播这一支，返回一个 stop()。放不了返回 null —— 调用方就让卡停在封面。
 * 播完了叫一次 onEnd（多支时是「下一支」，一支时是「从头再来」）。
 */
function hlsAttach(video, master, onEnd) {
  const done = () => { video.removeEventListener('ended', done); onEnd() }
  video.addEventListener('ended', done)

  // Safari 原生就认 HLS，直接把清单丢给它，不进 MSE 这条路（src/hls.ts 文件头 §1）
  if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = master
    video.play().catch(() => {})
    return () => { video.removeEventListener('ended', done); video.removeAttribute('src'); video.load() }
  }
  if (!window.MediaSource) { video.removeEventListener('ended', done); return null }

  const ac = new AbortController()
  const ms = new MediaSource()
  const obj = URL.createObjectURL(ms)
  video.src = obj
  ms.addEventListener('sourceopen', () => {
    pump(video, ms, master, ac.signal).catch((e) => {
      // 放不出来不是错误路径，是「这块卡不播」。别弹 toast，别红字
      if (e.name !== 'AbortError') console.warn('[hls] ' + e.message)
    })
  }, { once: true })

  return () => {
    video.removeEventListener('ended', done)
    ac.abort()
    try { if (ms.readyState === 'open') ms.endOfStream() } catch (e) {}
    URL.revokeObjectURL(obj)
    video.removeAttribute('src')
    video.load()
  }
}

async function pump(video, ms, master, signal) {
  const txt = async (u) => (await fetch(u, { signal })).text()
  const bin = async (u) => (await fetch(u, { signal })).arrayBuffer()
  const dir = (u) => u.slice(0, u.lastIndexOf('/') + 1)

  const m = await txt(master)
  /* CODECS 必须从清单里读，不能写死：没声轨的片子多一个 mp4a 就会**一直等音频**，
     画面不动而且什么都不报（src/hls.ts 写清单那段记了这件事） */
  const codecs = (/CODECS="([^"]+)"/.exec(m) || [])[1] || 'avc1.4d401f'
  const rel = m.split('\n').map((l) => l.trim()).find((l) => l && l[0] !== '#')
  if (!rel) throw new Error('主清单里没有一档')

  const idx = dir(master) + rel
  const it = await txt(idx)
  const init = (/#EXT-X-MAP:URI="([^"]+)"/.exec(it) || [])[1]
  if (!init) throw new Error('缺 EXT-X-MAP —— 这份不是 fMP4')
  const segs = it.split('\n').map((l) => l.trim()).filter((l) => l && l[0] !== '#')

  const type = 'video/mp4; codecs="' + codecs + '"'
  if (!MediaSource.isTypeSupported(type)) throw new Error('浏览器不认 ' + type)
  const sb = ms.addSourceBuffer(type)

  const push = (buf) => new Promise((ok, no) => {
    sb.addEventListener('updateend', ok, { once: true })
    sb.addEventListener('error', () => no(new Error('appendBuffer 失败')), { once: true })
    sb.appendBuffer(buf)
  })

  await push(await bin(dir(idx) + init))
  for (let i = 0; i < segs.length; i++) {
    if (signal.aborted) return
    /* **省流量的就是这五行。** 已经缓了 6 秒以上就歇着，等播过去再拉下一段。
       6 秒是拍的：再小会在网络抖一下的时候断，再大就等于替用户下了他没看的部分 */
    while (!signal.aborted && sb.buffered.length &&
           sb.buffered.end(sb.buffered.length - 1) - video.currentTime > 6) {
      await new Promise((r) => setTimeout(r, 200))
    }
    if (signal.aborted) return
    await push(await bin(dir(idx) + segs[i]))
    if (i === 0) video.play().catch(() => {})
  }
  if (!signal.aborted && ms.readyState === 'open') ms.endOfStream()
}

`

const HOME_JS_B = String.raw`
/**
 * 给刚渲染出来的这批卡接上悬停播放。
 *
 * 用 onmouseenter/onmouseleave 直接挂在卡上，不做事件委托 —— renderWall 每次
 * 整块 innerHTML 重画，委托要处理 mouseover 的冒泡和 relatedTarget，
 * 而卡里还套着按钮，判起来比直接挂两个回调长。重画一次挂十来个回调不值得优化。
 */
function wireHover(root) {
  root.querySelectorAll('.tvc').forEach((card) => {
    const v = card.querySelector('video')
    if (!v) return // 没成片（或还没转完）的那块：什么都不做，停在封面
    let list = []
    try { list = JSON.parse(v.dataset.hls) } catch (e) { list = [] }
    if (!list.length) return
    let stop = null
    let pend = 0
    let i = 0
    /* 播第 n 支。多支就是接着播下一支，一支就是它自己 —— 同一条路，
       所以「循环」和「接续」不需要两套代码。
       整份拆掉重挂而不是只换 src：MSE 那条流是绑在 MediaSource 上的，
       换清单必须换一个新的 MediaSource，src 改一下没用。 */
    const playAt = (n) => {
      if (stop) { stop(); stop = null }
      i = n % list.length
      stop = hlsAttach(v, list[i], () => playAt(i + 1))
      if (!stop) v.classList.remove('on')
    }
    card.onmouseenter = () => {
      // 上一次移出的拆除还挂在 200ms 的定时器上就撤掉它 ——
      // 不撤的话它会在这一次挂好之后才响，把刚起来的那条流拆掉，画面停在黑屏
      if (pend) { clearTimeout(pend); pend = 0 }
      if (stop) { v.classList.add('on'); return }
      playAt(i) // 从上次停下的那一支接着来，不是每次都回到第一支
      if (stop) v.classList.add('on')
    }
    card.onmouseleave = () => {
      v.classList.remove('on')
      /* 等淡出走完再拆。立刻拆的话画面会在 .2s 的淡出里**闪回第一帧**——
         src 一撤视频就绘不出东西了，露出来的是它底下的封面图，而两张图不一样 */
      const s = stop
      stop = null
      if (s) pend = setTimeout(() => { pend = 0; s() }, 200)
    }
  })
}

function renderWall() {
  const q = tvQ.trim().toLowerCase()
  const list = SHARES.filter((s) =>
    (!tvMine || s.mine) &&
    (!q || ((s.title || '') + ' ' + (s.author || '') + ' ' + (s.logline || '')).toLowerCase().indexOf(q) >= 0))
  $('#tvGrid').innerHTML = list.map(tvCard).join('')
  wireHover($('#tvGrid'))
  // 空态分三种，说的是三件不同的事，不能合成一句「没有内容」
  $('#tvTip').textContent = SHARES.length === 0
    ? ht('home:tvEmpty', '还没有人往这儿放东西。进一部片子的画布，右上角按「分享」，它就会出现在这面墙上。')
    : list.length === 0
      ? (tvMine ? ht('home:tvMineEmpty', '你还没有分享过片子。') : ht('home:tvNoMatch', '没有匹配的画布。'))
      : ht('home:tvHint', '每一块都是作者按下分享那一刻的快照 —— 拿走一份是你自己的，不花点数。')
}

async function loadWall() {
  try { SHARES = await api('/shares') } catch (e) { SHARES = [] }
  renderWall()
}

/**
 * 「用这个模板」。在**我自己**名下建一部新片灌进去，然后直接进那张画布 ——
 * 复制完停在首页，人还得自己去项目页里找那部「- 副本」，那是把最后一步扔给用户。
 */
async function useShare(id, btn) {
  const back = btn ? btn.textContent : ''
  if (btn) { btn.disabled = true; btn.textContent = ((window.popT?window.popT("workbench:copying"):"正在复制…")) }
  try {
    const r = await api('/shares/' + encodeURIComponent(id) + '/copy', { method: 'POST' })
    toast(((window.popT?window.popT("workbench:copyCompleted"):"已经复制到你名下：")) + r.film.title)
    location.href = '/canvas?film=' + encodeURIComponent(r.film.id)
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = back }
    toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true)
  }
}

/** 点开一块：先让人看清是什么、带什么不带什么，再决定拿不拿 */
function tvDetail(s) {
  // 自己那块还没过审 / 被驳回的时候，框里该说的是「它现在什么状态」，不是「要不要拿」
  const wait = s.status === 'pending'
  const bad = s.status === 'rejected'
  const m = openDlg('<div class="dlg tv-dlg"><p class="t">' + esc(s.title) + '</p>' +
    '<p class="b">' + esc(s.logline || '（作者没写简介）') + '</p>' +
    (s.cover ? '<div class="co"><img src="' + esc(media(s.cover)) + '" alt=""></div>' : '') +
    '<p class="b">' + esc(s.author) + ' 分享于 ' + ymd(s.createdAt) +
      ' · ' + ((s.videos || []).length ? ht('home:tvVideos', s.videos.length + ' 条视频', {count:s.videos.length}) : s.shotCount + ' 镜 / ' + s.nodeCount + ' 节点') + ' · 被复制 ' + s.copies + (" " + (window.popH?window.popH("billing:callsUnit"):"次") + "</p>") +
    (wait
      ? ("<p class=\"b\">" + (window.popH?window.popH("workbench:underReviewHint"):"审核通过之后它才会出现在 TV Show 上。这期间只有你自己看得见这一块。") + "</p>")
      : bad
        ? '<p class="b">没有通过：' + esc(s.reviewNote || ht('home:tvNoReason', '没写理由')) + '。点「去修改」，会带着原来的选择重新打开发布面板，改完再提交。</p>'
        : '<p class="b">拿走的是这份快照：画布上的节点和连线、图和视频（作者选的成片也在），角色 / 场景 / 道具的绑定会断开（那些资产在你库里不存在），提示词的文字都在。' +
          ((window.popH?window.popH("workbench:copy"):"复制") + ("<b>" + (window.popH?window.popH("workflow:noPoints"):"不花点数") + "</b>，之后你怎么改都跟作者没关系了。</p>"))) +
    '<div class="row"><button class="no">' + (wait || bad ? '知道了' : '再看看') + '</button>' +
    (bad && s.filmId ? ("<button class=\"yes fix\">" + (window.popH?window.popH("workbench:fix"):"去修改") + "</button>") : '') +
    (wait || bad || s.template === false ? '' : ("<button class=\"yes\">" + (window.popH?window.popH("workbench:useTemplate"):"用这个模板") + "</button>")) + '</div></div>')
  $('.no', m).onclick = closeDlg
  if ($('.fix', m)) $('.fix', m).onclick = () => { closeDlg(); shcOpen({ filmId: s.filmId, replaces: s.id, prefill: s, onDone: () => loadWall() }) }
  else if ($('.yes', m)) $('.yes', m).onclick = (e) => useShare(s.id, e.currentTarget)
}

/** 撤下。已经复制走的人不受影响，这句必须在框里说，不然没人敢按 */
function askDropShare(s) {
  const m = openDlg('<div class="dlg"><p class="t">把《' + esc(s.title) + '》从首页撤下？</p>' +
    '<p class="b">首页上不再有这一块。' + (s.copies ? '已经复制走它的 ' + s.copies + ' 个人不受影响，' : '') +
    // 源片删了之后 filmId 是 null。这时候说「你自己的片子还在」就是假话 ——
    // 那份快照是这部片仅剩的东西，撤下就真没了，得先讲明白
    (s.filmId
      ? '你自己的片子也还在。'
      : '<b>但你的源项目已经删了</b> —— 这份快照是它最后一份拷贝，撤下之后就找不回来了。') +
    '</p>' +
    ("<div class=\"row\"><button class=\"no\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button>") +
    ("<button class=\"yes red\">" + (window.popH?window.popH("workbench:unpublish"):"撤下") + "</button></div></div>"))
  $('.no', m).onclick = closeDlg
  $('.yes', m).onclick = async () => {
    try {
      await api('/shares/' + encodeURIComponent(s.id), { method: 'DELETE' })
      closeDlg(); toast(((window.popT?window.popT("workbench:unpublished"):"已经从首页撤下"))); await loadWall()
    } catch (e) { toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true) }
  }
}

renderHome()
loadWall()

// 一个委托顶三种点击：卡（看详情）、右上「撤下」、右边「用这个模板」
$('#tvGrid').onclick = (e) => {
  const card = e.target.closest('.tvc')
  if (!card) return
  const s = SHARES.find((x) => x.id === card.dataset.id)
  if (!s) return
  const act = e.target.closest('[data-act]')
  if (act && act.dataset.act === 'use') { e.stopPropagation(); return useShare(s.id, act) }
  if (act && act.dataset.act === 'drop') { e.stopPropagation(); return askDropShare(s) }
  if (act && act.dataset.act === 'like') { e.stopPropagation(); return toggleLike(s, act) }
  /*
   * 过审的进 /detail/<id>，**新标签打开**（卡上没有 a href）。
   * 首页这一屏滚到哪儿、滑到第几块，回来之后原样还在。
   *
   * 还剩那个弹框：只留给作者自己那块**待审 / 被驳回**的。
   * 它讲的是「现在什么状态、怎么才能上墙」，那些话在详情页上没有位置 ——
   * 详情页是给看片的人的，不是给等审核的人的。
   */
  if (s.status === 'approved') { location.href = '/detail/' + encodeURIComponent(s.id); return }
  tvDetail(s)
}

/**
 * 点赞。**先画后发**（乐观更新）——
 * 一颗心等一个来回才亮，手感就是坏的。
 *
 * 失败要回滚到**发之前那个值**，不是「减一」：连点两下再失败的话，
 * 减一减出来的是个中间态，跟服务端的数对不上，而下一次刷新又会跳回去。
 * 服务端返回的 likes 是权威值，成功了就照它写 —— 别人同时点的那些也一并对齐了。
 */
async function toggleLike(s, btn) {
  const was = { liked: !!s.liked, likes: s.likes || 0 }
  s.liked = !was.liked
  s.likes = was.likes + (s.liked ? 1 : -1)
  paintLike(btn, s)
  try {
    const r = await api('/shares/' + encodeURIComponent(s.id) + '/like', { method: 'POST' })
    s.liked = r.liked
    s.likes = r.likes
  } catch (e) {
    s.liked = was.liked
    s.likes = was.likes
    toast(e.message || ((window.popT?window.popT("workbench:likeFailed"):"点赞没成功")))
  }
  paintLike(btn, s)
}

function paintLike(btn, s) {
  btn.classList.toggle('on', !!s.liked)
  btn.innerHTML = heart(!!s.liked) + '<b>' + s.likes + '</b>'
}

$('#tvCats').onclick = (e) => {
  const i = e.target.closest('i')
  if (!i) return
  tvMine = i.dataset.mine === '1'
  renderCats()
  renderWall()
}

$('#tvQ').oninput = (e) => { tvQ = e.target.value; renderWall() }

/* 首页比别的壳多两块要重拉的：那面墙和窄档的最近项目（上面 pageshow 那段） */
POP_RE.push(loadWall, fillMobRecent)
/* 从宽档拖窄的那一下，最近项目那块才刚显示出来，里面还是空的 —— 补一次。
   已经填过就不再打接口（列表里有 a 就算填过）。 */
addEventListener('resize', () => {
  const b = $('#mrLs')
  if (b && !b.children.length && document.documentElement.classList.contains('nar')) fillMobRecent()
})


`

/**
 * 项目页脚本。六条 ⋯ 菜单里能真做的四条都做了：
 * 打开 / 就地重命名 / 修改封面 / 移动至文件夹 / 删除。
 * 「创建副本」置灰 —— 服务端没有这个接口。
 */
const PROJECT_JS = String.raw`
let folderId = new URLSearchParams(location.search).get('folder') || ''
let folderList = []
let items = []
let menuFor = null

const ICON = {
  dots: '<svg viewBox="0 0 12 12" fill="currentColor"><circle cx="2" cy="6" r="1.2"/><circle cx="6" cy="6" r="1.2"/><circle cx="10" cy="6" r="1.2"/></svg>',
  film: '<svg class="ph" viewBox="0 0 66 66" fill="none" stroke="currentColor" stroke-width="3"><rect x="6" y="13" width="54" height="40" rx="5"/><path d="M6 25h54M6 41h54M19 13v40M47 13v40"/></svg>',
  dir: '<svg viewBox="0 0 64 64" fill="currentColor"><path d="M6 16a4 4 0 014-4h14l5 6h25a4 4 0 014 4v26a4 4 0 01-4 4H10a4 4 0 01-4-4z"/></svg>',
  plus: '<svg viewBox="0 0 26 26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M13 5v16M5 13h16"/></svg>',
  chev: '<svg class="ch" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5L10.5 8L6 12.5"/></svg>',
  warn: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10" cy="10" r="8"/><path d="M10 6v5M10 13.6v.4"/></svg>',
}

async function reload() {
  folderList = await api('/folders')
  const films = await api('/films?folder=' + encodeURIComponent(folderId || 'root'))
  films.sort((a, b) => b.updatedAt - a.updatedAt)
  // 文件夹只在根上列 —— 没有嵌套文件夹，进了一层就只剩项目
  const dirs = folderId ? [] : folderList
  items = dirs.map((d) => ({ kind: 'dir', ...d })).concat(films.map((f) => ({ kind: 'film', ...f })))
  const here = folderId ? (folderList.find((f) => f.id === folderId) || {}).name : ht('home:allProjects', '全部项目')
  $('#here').textContent = here || ht('home:allProjects', '全部项目')
  // 「返回」在根上也是显示的（280,122,72,32，跟「全部项目」并排），只是那时它退回首页
  $('#mkdir').style.display = folderId ? 'none' : ''
  render()
}

function render() {
  const mk = '<div class="mk" id="mkFilm"><div class="co">' + ICON.plus + '<b>' + esc(ht('home:startCreating', '开始创作')) + '</b></div></div>'
  $('#grid').innerHTML = mk + items.map(cardHtml).join('')
  $('#mkFilm').onclick = newFilm
  bind()
}

function cardHtml(it) {
  const dir = it.kind === 'dir'
  const co = it.cover
    ? '<img src="' + esc(thumb(it.cover)) + '" alt="" loading="lazy" decoding="async">'
    : (dir ? ICON.dir : ICON.film)
  const sub = dir
    ? ht('project:itemCount', (it.films || 0) + ' 个项目', {count:it.films || 0}) + ' · ' + ymd(it.createdAt)
    : ymd(it.updatedAt)
  return '<div class="card' + (dir ? ' dir' : '') + '" data-k="' + it.kind + '" data-id="' + esc(it.id) + '">' +
    '<div class="co">' + co + '</div>' +
    (dir || !it.owner ? '' : '<span class="badge">' + esc(it.owner.name) + '</span>') +
    '<div class="ft"><div class="l"><div class="t"><p>' + esc(dir ? it.name : it.title) + '</p></div>' +
    '<p class="d">' + esc(sub) + '</p></div>' +
    '<button class="dots">' + ICON.dots + '</button></div></div>'
}

function bind() {
  document.querySelectorAll('.card').forEach((el) => {
    const id = el.dataset.id
    const kind = el.dataset.k
    $('.co', el).onclick = () => open(kind, id)
    $('.dots', el).onclick = (e) => { e.stopPropagation(); openMenu(el, kind, id) }
  })
}

function open(kind, id) {
  if (kind === 'dir') { folderId = id; history.pushState(null, '', '/project?folder=' + encodeURIComponent(id)); reload() }
  else location.href = '/canvas?film=' + encodeURIComponent(id)
}

$('#back').onclick = () => {
  if (!folderId) { location.href = '/'; return }
  folderId = ''
  history.pushState(null, '', '/project')
  reload()
}
addEventListener('popstate', () => {
  folderId = new URLSearchParams(location.search).get('folder') || ''
  reload()
})

/* ── 新建。文件夹**不弹框**，点一下就建出来，顶部弹绿 toast */
$('#mkdir').onclick = async () => {
  try {
    await api('/folders', { method: 'POST', body: JSON.stringify({}) })
    toast(((window.popT?window.popT("workbench:folderCreated"):"文件夹创建成功")))
    await reload()
  } catch (e) { toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true) }
}

/**
 * 首页不再等创建接口。先切到画布，创建、失败恢复和地址接管都由画布页负责。
 * folderId 仍作为创建指令的一部分带过去，文件夹里的入口不会把新项目丢到根目录。
 */
function newFilm() { location.href = createFilmHref(folderId) }
if (new URLSearchParams(location.search).get('new')) location.replace(createFilmHref(folderId))

/* ── ⋯ 菜单：项目六条 150 宽，文件夹四条 140 宽 */
function openMenu(card, kind, id) {
  const dir = kind === 'dir'
  const m = $('#menu')
  menuFor = { card, kind, id }
  const rows = dir
    ? [['打开', 'open'], ['重命名', 'rename'], ['更换封面', 'cover'], ['删除文件夹', 'del']]
    : [['打开', 'open'], ['重命名', 'rename'], ['修改封面', 'cover'], ['发布到 TV Show', 'share'], ['创建副本', 'dup'],
       ['移动至文件夹', 'move'], ['删除项目', 'del']]
  m.style.width = (window.__POPXTV_I18N__?.locale === 'en' ? 210 : dir ? 140 : 150) + 'px'
  m.innerHTML = rows.map((r) =>
    '<button data-a="' + r[1] + '"' + (r[1] === 'dup' ? (" class=\"off\" title=\"" + (window.popH?window.popH("workbench:copyUnavailable"):"服务端还没有复制项目这个接口") + "\"") : '') + '>' +
    esc(window.popLabel ? window.popLabel(r[0]) : r[0]) + (r[1] === 'move' ? ICON.chev : '') + '</button>').join('')
  const b = $('.dots', card).getBoundingClientRect()
  m.classList.add('on')
  const h = m.offsetHeight
  m.style.left = Math.min(b.right - (dir ? 140 : 150), innerWidth - (dir ? 148 : 158)) + 'px'
  m.style.top = (b.bottom + 6 + h > innerHeight ? b.top - 6 - h : b.bottom + 6) + 'px'
  $('.dots', card).classList.add('on')
  m.querySelectorAll('button').forEach((btn) => {
    btn.onmouseenter = () => { if (btn.dataset.a !== 'move') closePop() }
    btn.onclick = (e) => { e.stopPropagation(); act(btn.dataset.a, btn) }
  })
}

function closeMenu() {
  $('#menu').classList.remove('on')
  closePop()
  document.querySelectorAll('.dots.on').forEach((d) => d.classList.remove('on'))
  menuFor = null
}
function closePop() { $('#pop').classList.remove('on') }
addEventListener('mousedown', (e) => {
  if ($('#menu').contains(e.target) || $('#pop').contains(e.target)) return
  if (e.target.closest && e.target.closest('.dots')) return
  closeMenu()
})
addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); closeDlg() } })

function act(a, btn) {
  const it = menuFor
  if (!it) return
  if (a === 'open') { closeMenu(); open(it.kind, it.id) }
  else if (a === 'rename') { closeMenu(); rename(it) }
  else if (a === 'cover') { closeMenu(); pickCover(it) }
  else if (a === 'share') { closeMenu(); shcOpen({ filmId: it.id }) }
  else if (a === 'dup') { /* 置灰，什么都不做 */ }
  else if (a === 'move') moveMenu(it, btn)
  else if (a === 'del') { closeMenu(); askDelete(it) }
}

/* 就地重命名：标题那一行整个换成输入框，卡片其余部分一动不动 */
function rename(it) {
  const card = it.card
  const t = $('.ft .t', card)
  const old = $('p', t).textContent
  t.innerHTML = '<input value="' + esc(old) + '" maxlength="' + (it.kind === 'dir' ? 60 : 120) + '">'
  const inp = $('input', t)
  inp.focus(); inp.select()
  let done = false
  const finish = async (ok) => {
    if (done) return
    done = true
    const v = inp.value.trim()
    if (!ok || !v || v === old) { render(); return }
    try {
      if (it.kind === 'dir') await api('/folders/' + it.id, { method: 'PATCH', body: JSON.stringify({ name: v }) })
      else await api('/films/' + it.id, { method: 'PATCH', body: JSON.stringify({ title: v }) })
      await reload()
    } catch (e) { toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true); render() }
  }
  inp.onblur = () => finish(true)
  inp.onkeydown = (e) => {
    if (imeKey(e)) return
    if (e.key === 'Enter') { e.preventDefault(); finish(true) }
    if (e.key === 'Escape') { e.preventDefault(); finish(false) }
  }
}

/**
 * 修改封面走系统文件框（卡片自带一个隐藏的 input[type=file]）。
 *
 * POST /api/uploads **只收裸二进制或 base64，不收 multipart**（它按魔数认格式，
 * multipart 的包头会让它判成「认不出是图片」直接 415）。所以这里发 arrayBuffer，
 * 文件名走 x-filename 头。
 */
let coverFor = null
function pickCover(it) { coverFor = it; $('#pick').value = ''; $('#pick').click() }
$('#pick').onchange = async () => {
  const f = $('#pick').files[0]
  if (!f || !coverFor) return
  const it = coverFor
  try {
    const buf = await f.arrayBuffer()
    const r = await fetch('/api/uploads', {
      method: 'POST',
      headers: { 'content-type': f.type || 'application/octet-stream', 'x-filename': encodeURIComponent(f.name) },
      body: buf,
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status))
    const ref = j.path
    if (it.kind === 'dir') await api('/folders/' + it.id, { method: 'PATCH', body: JSON.stringify({ cover: ref }) })
    else await api('/films/' + it.id, { method: 'PATCH', body: JSON.stringify({ cover: ref }) })
    toast(((window.popT?window.popT("workbench:coverUpdated"):"封面已更新")))
    await reload()
  } catch (e) { toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true) }
}

/* 移动至文件夹是右侧展开的 Popover，不是弹框；空态「暂无文件夹」 */
function moveMenu(it, btn) {
  const p = $('#pop')
  const dests = folderList.filter((f) => f.id !== it.id)
  p.innerHTML = (folderId ? ("<button data-f=\"\">" + (window.popH?window.popH("workbench:removeFromFolder"):"移出文件夹") + "</button>") : '') +
    (dests.length
      ? dests.map((f) => '<button data-f="' + esc(f.id) + '">' + esc(f.name) + '</button>').join('')
      : (folderId ? '' : ("<div class=\"none\">" + (window.popH?window.popH("workbench:noFolders"):"暂无文件夹") + "</div>")))
  const b = btn.getBoundingClientRect()
  p.classList.add('on')
  p.style.left = (b.right + 6 + 140 > innerWidth ? b.left - 6 - 140 : b.right + 6) + 'px'
  p.style.top = Math.min(b.top - 6, innerHeight - p.offsetHeight - 8) + 'px'
  p.querySelectorAll('button').forEach((x) => {
    x.onclick = async (e) => {
      e.stopPropagation()
      closeMenu()
      try {
        await api('/films/' + it.id, { method: 'PATCH', body: JSON.stringify({ folderId: x.dataset.f || null }) })
        toast(x.dataset.f ? ((window.popT?window.popT("workbench:moved"):"已移动")) : ((window.popT?window.popT("workbench:movedOut"):"已移出")))
        await reload()
      } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
    }
  })
}

/**
 * 两个删除框，强度不一样：
 * 项目直接确认；文件夹「里面的东西一起没」，必须把名字一字不差打进去。
 * 服务端也是这么判的（DELETE /api/folders/:id 要 confirm），所以这不只是前端拦一道。
 */
function askDelete(it) {
  const m = $('#mask')
  if (it.kind === 'film') {
    m.innerHTML = ("<div class=\"dlg\"><p class=\"t\">" + (window.popH?window.popH("workbench:deleteProject"):"删除项目") + "</p>") +
      ("<p class=\"b\">" + (window.popH?window.popH("workbench:confirmDeleteProject"):"确定删除这个项目吗？") + "</p>") +
      ("<div class=\"row\"><button class=\"no\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button><button class=\"yes\">" + (window.popH?window.popH("workbench:confirm"):"确认") + "</button></div></div>")
    $('.no', m).onclick = closeDlg
    $('.yes', m).onclick = async () => {
      try { await api('/films/' + it.id, { method: 'DELETE' }); closeDlg(); toast(((window.popT?window.popT("workbench:removed"):"已删除"))); await reload() }
      catch (e) { toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true) }
    }
  } else {
    const name = (folderList.find((f) => f.id === it.id) || {}).name || ''
    m.innerHTML = '<div class="dlg"><div class="hd">' + ICON.warn +
      '<p class="t">确认删除「' + esc(name) + '」文件夹吗?</p></div>' +
      '<p class="b">里面的项目会一起删掉，找不回来。输入「' + esc(name) + '」确认。</p>' +
      '<input placeholder="' + esc(name) + '">' +
      ("<div class=\"row\"><button class=\"no\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button>") +
      ("<button class=\"yes red\" disabled>" + (window.popH?window.popH("workbench:confirm"):"确认") + "</button></div></div>")
    const inp = $('input', m)
    const yes = $('.yes', m)
    inp.oninput = () => { yes.disabled = inp.value.trim() !== name }
    inp.focus()
    $('.no', m).onclick = closeDlg
    yes.onclick = async () => {
      try {
        await api('/folders/' + it.id, { method: 'DELETE', body: JSON.stringify({ confirm: inp.value.trim() }) })
        closeDlg(); toast(((window.popT?window.popT("workbench:removed"):"已删除"))); await reload()
      } catch (e) { toast(window.popErrorMessage ? window.popErrorMessage(e) : e.message, true) }
    }
  }
  m.classList.add('on')
}

reload().catch((e) => { $('#grid').innerHTML = '<div class="empty">' + esc(e.message) + '</div>' })
/* 项目页也吃 bfcache 的亏：进画布改完标题/封面再后退回来，卡墙还是旧的（见 pageshow 那段） */
POP_RE.push(reload)
`

/**
 * 侧栏。两页共用同一份 DOM，只有 nav 的选中项不同。
 * 首页 / 项目是当前可用的两条导航；暂未开放的 Skills / 创作者挑战赛不在首页展示。
 */
function sidebar(active: 'home' | 'project' | 'library' | 'none'): string {
  const on = (k: string) => (k === active ? ' class="on"' : '')
  /** 20×20 线性图标，只占位不抢眼；stroke 用 currentColor 好跟着置灰走 */
  const ico = (d: string) =>
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" ' +
    'stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>'
  return [
    '<aside>',
    '<div class="logo"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 30 26" fill="none"><defs><linearGradient id="brand-spectrum" x1="3" y1="4" x2="26" y2="23" gradientUnits="userSpaceOnUse"><stop stop-color="#7155f5"/><stop offset=".48" stop-color="#b34be8"/><stop offset="1" stop-color="#ff6b8f"/></linearGradient></defs><path d="M5 5.5v8.1c0 5.3 3.2 8.7 7.8 8.7 3.3 0 5.7-1.6 7-4.4 1.1-2.3 3.1-3.7 5.7-3.7" stroke="url(#brand-spectrum)" stroke-width="4.6" stroke-linecap="round"/><path d="M20.6 8.2c-1.4 0-2.6 1-2.6 2.3s1.1 2.3 2.6 2.3 2.6-1 2.6-2.3-1.1-2.3-2.6-2.3Z" fill="url(#brand-spectrum)"/></svg></span><b>PopxTV</b></div>',
    '<div class="col">',
    // 抽屉头两块（桌面 display:none）。名字和头像由 SHELL_JS 拿到 /me 之后填
    '<div class="dw-top"><span class="fc" id="dwFace">·</span>' +
      '<span class="nm" id="dwName">载入中…</span></div>',
    '<span class="dw-vip" title="会员体系待开发">' +
      '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
      '<path d="M3.4 3h9.2l2.2 3.2L8 14 1.2 6.2z"/></svg>开通会员</span>',
    '<a class="newproj" href="/canvas?newProject=true&amp;createWorkspace=true">',
    ico('M10 4.2v11.6M4.2 10h11.6'),
    '<span data-i18n="home:newProject">新建项目</span></a>',
    '<nav>',
    '<a href="/"' + on('home') + '>' + ico('M3 8.6L10 3.2l7 5.4V16a1 1 0 01-1 1H4a1 1 0 01-1-1z') + '<span data-i18n="home:home">首页</span></a>',
    '<a href="/project"' + on('project') + '>' + ico('M2.8 5.6a1.4 1.4 0 011.4-1.4h3.4l1.6 2h6a1.4 1.4 0 011.4 1.4v6.8a1.4 1.4 0 01-1.4 1.4H4.2a1.4 1.4 0 01-1.4-1.4z') + '<span data-i18n="home:projects">项目</span></a>',
    '<a href="/library"' + on('library') + '>' + ico('M6.4 6.6h9.4a1 1 0 011 1v8a1 1 0 01-1 1H6.4a1 1 0 01-1-1v-8a1 1 0 011-1zM2.8 13.4V4.4a1 1 0 011-1h9.4M5.4 14.6l3.2-3.4 2.4 2.4 1.6-1.6 3.2 3.2') + '<span data-i18n="home:library">资源库</span></a>',
    '</nav>',
    '<div class="recent"><div class="h"><span data-i18n="home:recentSidebar">最近项目</span>' +
      '<a class="mr-all" href="/project"><span data-i18n="home:viewAll">查看全部</span><svg viewBox="0 0 16 16" fill="none" ' +
      'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg></a>' +
      '</div><div class="ls" id="recentLs"></div></div>',
    // 抽屉底下三块（桌面 display:none）。dw-sp 把下面两条推到底，
    // 导航区是 flex-1、底下的模式/退出贴着页脚 —— 少了它两条会顶在导航后面
    '<div class="dw-sp"></div>',
    '<div class="dw-mode">' +
      ico('M10 2.6a7.4 7.4 0 000 14.8zM10 2.6a7.4 7.4 0 010 14.8') +
      '<span class="nm" data-i18n="home:modeSwitch">模式切换</span>' +
      '<button class="dw-sw" id="dwSw" aria-label="切换深浅色" data-i18n-aria-label="home:themeToggle"><i></i>' +
      '<b class="sn"><svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" ' +
      'stroke-linecap="round"><circle cx="7" cy="7" r="3"/>' +
      '<path d="M7 .8v1.6M7 11.6v1.6M1.2 7h1.6M11.2 7h1.6M2.9 2.9l1.1 1.1M10 10l1.1 1.1' +
      'M11.1 2.9L10 4M4 10l-1.1 1.1"/></svg></b>' +
      '<b class="mn"><svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" ' +
      'stroke-linejoin="round"><path d="M11.8 8.3A5.2 5.2 0 015.7 2.2a5.2 5.2 0 106.1 6.1z"/>' +
      '</svg></b></button></div>',
    /* 窄屏与头像菜单一致；高级配置统一从后台管理进入。 */
    /* 改昵称（10-13）：首页没有对话框那一套，用 prompt —— 同成员页改备注名的做法 */
    '<a class="dw-cli" href="#" onclick="editNickname();return false">' +
      ico('M12.6 4.4l3 3M4 16l.6-3.4 9-9a1.5 1.5 0 012.1 0l.7.7a1.5 1.5 0 010 2.1l-9 9z') +
      '<span class="nm">修改昵称</span></a>',
    '<a class="dw-out" href="/oauth/logout">' +
      ico('M11.6 13.6V15a1.4 1.4 0 01-1.4 1.4H4.8A1.4 1.4 0 013.4 15V5a1.4 1.4 0 011.4-1.4h5.4' +
        'A1.4 1.4 0 0111.6 5v1.4M16.6 10H7.6M14.2 7.6L16.6 10l-2.4 2.4') +
      '<span class="nm">退出登录</span></a>',
    '</div></aside>',
  ].join('')
}

/**
 * 顶栏右组：积分超市 / 开通会员（我们没有，置灰）/ 余额。
 *
 * 积分超市和余额**两颗都是充值入口**。
 * 这一页刚落地时它们是死的：超市指向 /account 但那一页没有充值块，余额只是个 span ——
 * 而在那之前，充值只有画布页 #who 里那一个小链接，新用户从首页进来根本碰不到。
 * 是换外壳的时候把老入口漏掉了，不是设计如此。
 *
 * 落点 2026-08-10 从 `/account#pay` 改成了 `/shop`：充值块原来挂在接入页底下，
 * 从这两颗点进来，满屏是接入 AI / 令牌 / 每日上限，全是跟充值无关的字。
 */
const topbar = (active: 'home' | 'project' | 'library' | 'none' | 'shop') => {
  return [
  // 手机上顶栏左边是 ☰ + logo（桌面 display:none）。图标 18×18 在 19,16、
  // logo 从 52 起 —— 32 的按钮从 12 起、gap 8。
  '<header>',
  '<button class="ham" id="ham" aria-label="菜单">' +
    '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" ' +
    'stroke-linecap="round"><path d="M2.5 5h13M2.5 9h13M2.5 13h13"/></svg></button>',
  '<a class="hlogo" href="/"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 30 26" fill="none"><defs><linearGradient id="brand-spectrum-mobile" x1="3" y1="4" x2="26" y2="23" gradientUnits="userSpaceOnUse"><stop stop-color="#7155f5"/><stop offset=".48" stop-color="#b34be8"/><stop offset="1" stop-color="#ff6b8f"/></linearGradient></defs><path d="M5 5.5v8.1c0 5.3 3.2 8.7 7.8 8.7 3.3 0 5.7-1.6 7-4.4 1.1-2.3 3.1-3.7 5.7-3.7" stroke="url(#brand-spectrum-mobile)" stroke-width="4.6" stroke-linecap="round"/><path d="M20.6 8.2c-1.4 0-2.6 1-2.6 2.3s1.1 2.3 2.6 2.3 2.6-1 2.6-2.3-1.1-2.3-2.6-2.3Z" fill="url(#brand-spectrum-mobile)"/></svg></span><b>PopxTV</b></a>',
  '<div class="sp"></div><div class="r">',
  '<span class="tbtn off" id="tbVip" title="会员体系待开发">开通会员</span>',
  /* 头像：原来是一颗跳去「接入我的 AI」的链接，10-13 起和画布页同一块账号面板（account-panel.ts）—— 悬停开、点也开 */
  '<div class="tavw" onmouseenter="apHover(1)" onmouseleave="apHover(0)">' +
    '<button class="av" id="who" onclick="topMenu(event)" aria-label="账号">·</button>' +
    '<div class="apan" id="topMenuBox"></div></div>',
  '</div></header>',
  ].join('')
}

/**
 * 组装。这里**不能用模板串** —— 整个文件的规矩就是 String.raw 里不许出现 ${，
 * 所以拼接用 join，各段自己是 String.raw。
 */
function shell(
  title: string,
  active: 'home' | 'project' | 'library' | 'none' | 'shop',
  css: string,
  main: string,
  js: string,
): string {
  const doc = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title' + ({'项目 · PopxTV':' data-i18n="home:titleProject"','资源库 · PopxTV':' data-i18n="home:titleLibrary"','账户明细 · PopxTV':' data-i18n="home:titleShop"','创建 Skill · PopxTV':' data-i18n="home:titleSkill"'}[title] || '') + '>' + title + '</title>',
    // 主题引导：必须排在 <style> 之前，晚一步就会先闪一下夜间再翻白。四份壳各一份
    '<script>try{if(localStorage.getItem(\'pop_theme\')===\'light\')' +
      'document.documentElement.classList.add(\'light\')}catch(e){}</scr' + 'ipt>',
    // 手机引导：跟主题那句一样必须排在 <style> 之前，晚一步就会先闪一下
    // 「240 侧栏 + 挤扁的主栏」再收起来。判据是并集（移动 UA 或窄），
    // 媒体查询表达不了，所以只能挂类 —— 跟画布那份（page.ts）是同一句。
    // 两个门限：.nar 走外壳（992 收侧栏），.mob 走内容（768 换列数）。
    // 判据见 mobSync() 上面那段注释。
    '<script>try{var d=document.documentElement,u=navigator.userAgentData,' +
      'a=(u&&u.mobile===true)||' +
      '/Android|iPhone|iPad|iPod|IEMobile|BlackBerry|Opera Mini/i.test(navigator.userAgent);' +
      'd.classList.toggle(\'mob\',a||d.clientWidth<768);' +
      'd.classList.toggle(\'nar\',a||d.clientWidth<992)}catch(e){}</scr' + 'ipt>',
    FAVICON,
    '<style>' + SHELL_CSS + ACCOUNT_PANEL_CSS + SHARE_COMPOSER_CSS + ONBOARDING_CSS + css + '</style>',
    '</head>',
    '<body>',
    '<div id="shell">',
    '<div id="body">',
    sidebar(active === 'shop' ? 'none' : active),
    // wrap 管左右 40 的留白（跟着视口走），mx 管 1440 的封顶（内容不跟着走）——
    // 两层分开，合成一层的话超宽屏上留白会被 max-width 吃掉，卡片贴着侧栏
    '<main>' + topbar(active) + '<div class="wrap"><div class="mx">' + main + '</div></div></main>',
    '</div></div>',
    // 弹框的位子。两页都要（项目页的删除框、首页那面墙的「用这个模板」），
    // 所以摆在外壳里，谁用谁填 —— closeDlg() 用完会把里面清空
    // 抽屉的遮罩。桌面上 display:none，手机上盖住整屏（遮罩 z400，内容 z401）
    '<div id="drawer"></div>',
    '<div id="mask"></div>',
    '<div id="toast"></div>',
    // 输入法判据（ime.ts）挂在外壳上：首页的 Agent 输入框、项目页的改名框都要它
    '<script>' + IME_JS + ACCOUNT_PANEL_JS + SHARE_COMPOSER_JS + ONBOARDING_JS + SHELL_JS + js + '</scr' + 'ipt>',
    '</body></html>',
  ].join('\n')
  // 上面几段 String.raw 里的注释是写给维护者的，不摘就一起发给浏览器了。见 web/lean.ts
  return lean(doc)
}

/**
 * 没有侧栏、没有顶栏的那种壳 —— 详情页用。
 *
 * 为什么复用这一份而不是自己起一份 head：`@font-face` 那块**在模板里不许插值**，
 * 只能各壳抄一遍，而抄本会走散（check-fonts.ts 文件头写了这件事）。
 * 少一份抄本就少一处会走散的地方，所以宁可把 SHELL_CSS 整块带上 ——
 * 里面那些 aside / nav 的规则在这一页一条都匹配不上，白搭几 KB，换的是那条链不断。
 */
export function bareShell(title: string, css: string, main: string, js: string): string {
  const doc = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title' + ({'项目 · PopxTV':' data-i18n="home:titleProject"','资源库 · PopxTV':' data-i18n="home:titleLibrary"','账户明细 · PopxTV':' data-i18n="home:titleShop"','创建 Skill · PopxTV':' data-i18n="home:titleSkill"'}[title] || '') + '>' + title + '</title>',
    '<script>try{if(localStorage.getItem(\'pop_theme\')===\'light\')' +
      'document.documentElement.classList.add(\'light\')}catch(e){}</scr' + 'ipt>',
    '<script>try{var d=document.documentElement,u=navigator.userAgentData,' +
      'a=(u&&u.mobile===true)||' +
      '/Android|iPhone|iPad|iPod|IEMobile|BlackBerry|Opera Mini/i.test(navigator.userAgent);' +
      'd.classList.toggle(\'mob\',a||d.clientWidth<768);' +
      'd.classList.toggle(\'nar\',a||d.clientWidth<992)}catch(e){}</scr' + 'ipt>',
    FAVICON,
    '<style>' + SHELL_CSS + css + '</style>',
    '</head>',
    '<body>',
    main,
    '<div id="mask"></div>',
    '<div id="toast"></div>',
    '<script>' + IME_JS + BASE_JS + js + '</scr' + 'ipt>',
    '</body></html>',
  ].join('\n')
  return lean(doc)
}

/** 图标跟 page.ts 那份保持一致：主色底 + 黑三角 */
const FAVICON = `<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 30 26' fill='none'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='3' y1='4' x2='26' y2='23' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%237155f5'/%3E%3Cstop offset='.48' stop-color='%23b34be8'/%3E%3Cstop offset='1' stop-color='%23ff6b8f'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M5 5.5v8.1c0 5.3 3.2 8.7 7.8 8.7 3.3 0 5.7-1.6 7-4.4 1.1-2.3 3.1-3.7 5.7-3.7' stroke='url(%23g)' stroke-width='4.6' stroke-linecap='round'/%3E%3Cpath d='M20.6 8.2c-1.4 0-2.6 1-2.6 2.3s1.1 2.3 2.6 2.3 2.6-1 2.6-2.3-1.1-2.3-2.6-2.3Z' fill='url(%23g)'/%3E%3C/svg%3E">`

const SHELL_JS = BASE_JS + SHELL_REST_JS
const HOME_JS = HOME_JS_A + HLS_JS + HOME_JS_B + HOME_AGENT_JS

export const HOME_PAGE = shell('PopxTV', 'home', HOME_CSS, HOME_MAIN, HOME_JS)
export const PROJECT_PAGE = shell('项目 · PopxTV', 'project', PROJECT_CSS, PROJECT_MAIN, PROJECT_JS)
/** 积分超市。内容全在 web/shop.ts，这儿只是把它扣进同一个外壳 */
export const SHOP_PAGE = shell('账户明细 · PopxTV', 'shop', SHOP_CSS, SHOP_MAIN, SHOP_JS)

/*
 * 资源库整页 /library（2026-10-24）：所有人可看可用的公共资源库，第一批是 300英雄 的动漫角色设定板。
 * 网格本体在 web/library-ui.js（画布「角色库 › 公共角色」同一份），这儿只给两个动作：
 * 「新建项目」进画布新建、建好把勾的那几张放上去；「加入项目」挑一部最近的进去放。
 * 交接走 sessionStorage + ?libAdd=1（同首页那句话交给 Agent，page.ts startHomeAgentDraft）：id 清单不进地址栏，刷新不会再放一遍；
 * 存不进 sessionStorage（隐私模式）才退回把 id 写进地址。放卡由画布那边做（canvas.ts libHandoff），和画布里点「添加到画布」是同一段代码。
 */
const LIBRARY_MAIN = String.raw`<div id="libPage"></div>`
const LIBRARY_JS = String.raw`
;(function () {
  const KEY = 'popxtv.lib-add.v1'
  function go(items, q, href) {
    const ids = items.map((x) => x.id)
    let extra = '&libAdd=1'
    try { sessionStorage.setItem(KEY, JSON.stringify({ ids: ids, name: q || '' })) }
    catch (e) { extra += '&libIds=' + ids.join(',') + (q ? '&libName=' + encodeURIComponent(q) : '') }
    location.href = href + extra
    return new Promise(() => {}) // 页面要跳走了：别让网格先把勾清掉、闪一下
  }
  PopLib.mount($('#libPage'), {
    mode: 'page',
    actions: [
      { label: ((window.popT?window.popT("workbench:joinProject"):"加入项目")), menu: async () => {
        const list = (await api('/films')) || []
        list.sort((a, b) => b.updatedAt - a.updatedAt)
        return list.slice(0, 12).map((f) => ({ label: f.title || ((window.popT?window.popT("workbench:untitledProject"):"未命名项目")), run: (items, q) => go(items, q, '/canvas?film=' + encodeURIComponent(f.id)) }))
      } },
      { label: ((window.popT?window.popT("workbench:newProject"):"新建项目")), primary: true, run: (items, q) => go(items, q, createFilmHref()) },
    ],
  })
})()
`
export const LIBRARY_PAGE = shell('资源库 · PopxTV', 'library', LIB_CSS, LIBRARY_MAIN, LIB_JS + LIBRARY_JS)

/*
 * 创建 / 修改 Skill 整页（/skill/create，?id= 是改那一条）。画布 Skill 面板「＋创建 → 导入」新标签开这一页、
 * 详情「编辑详情」本页跳过来。表单就是画布弹窗那一份（skill-editor.ts），
 * 这儿只给一个 #sep 让它画在页面里、开机读地址决定建还是改。侧栏不点亮任何一项。
 */
const SKILL_CREATE_MAIN = String.raw`<div id="sep"></div>`
const SKILL_CREATE_CSS = String.raw`
#sep .se-miss{padding:80px 0;text-align:center;color:var(--c919191);font-size:14px}
#sep .se-miss a{color:var(--cf7f7f7);text-decoration:underline}
`
const SKILL_CREATE_JS = String.raw`
;(async () => {
  const q = new URLSearchParams(location.search)
  const id = q.get('id') || q.get('skillUuid') || ''
  const miss = (why) => { $('#sep').innerHTML = '<p class="se-miss">' + esc(why) + '<br><br><a href="/skill/create">新建一条</a></p>' }
  if (id) {
    let r = null
    try { r = await api('/skills/' + encodeURIComponent(id)) } catch (err) { return miss(err.message || '没找到这条 Skill') }
    const s = r && r.skill
    if (!s) return miss('没找到这条 Skill')
    if (s.kind !== 'text') return miss('这条不是文字型 Skill，这一页改不了')
    if (s.builtin || !s.mine) return miss('这条不是你的 Skill，改不了')
    document.title = ((window.popT?window.popT("assistant:editSkillTitle"):"修改 Skill · PopxTV"))
    return agtSkEditOpen({ mode: 'skill', skillId: id, layout: 'page' })
  }
  agtSkEditOpen({ mode: 'import', layout: 'page' })
})()
`
export const SKILL_CREATE_PAGE = shell('创建 Skill · PopxTV', 'none', SKILL_EDITOR_CSS + SKILL_CREATE_CSS, SKILL_CREATE_MAIN, MD_LITE_JS + SKILL_EDITOR_JS + SKILL_CREATE_JS)
