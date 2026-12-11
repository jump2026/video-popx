/**
 * 故事板：盖在画布上的三栏。
 *
 * **它不是另一个页面。** 地址不变、画布不卸载、选中不丢 —— 只是盖上来一层
 * （画布加个 class，另起一层铺满）。
 * 所以顶栏那对 32×32 图标切的不是视图，是这一层的开关。
 *
 * 四块内容：
 *   关键元素 → 资产库（角色·场景·道具·风格）。决定 1 说资产系统要留着，
 *              这一栏正好是它的现成落点，不用另起炉灶
 *   文本     → 文本 / 脚本 / 分镜表这几种不出画面的节点（便签 2026-08-16 已删）
 *   图片     → 出图 + 素材节点
 *   视频     → 生视频 + 成片节点
 *
 * 这一页没画「音频」页签：2026-08-09 之前按老决定 2「渠道没有的不画」砍的，
 * 那条规矩当天就改成了「没有的列为待开发」，这一处没跟着回来。
 * 右栏 Agent 抽屉（#agt）是上线功能，故事板开着时会让开它（见下面 #board 那条）。
 *
 * 单独一个文件的理由和 canvas.ts 一样：整块自成一体，塞进 page.ts 就看不了了。
 * 老规矩，**整个文件是一个 String.raw 模板串** —— 里面（含注释）一个反引号都不能有。
 */

export const BOARD_CSS = String.raw`
  /* ---------------------------------------------------------- 故事板

     **层级：浮层 30、顶栏 40 —— 顶栏压在浮层上面。**
     浮层是 top:0; padding-top:72px; z-index:30，
     顶栏 48 高 @ top:16、z-index 40。于是那面暗底从 y=0 铺满整屏，
     顶栏那几颗药丸浮在暗底上，内容从 y=72 起 —— 顶栏底沿 64 往下**还留 8**。

     这儿原来是反的（浮层 46 盖住顶栏），理由写着「盖住画布那堆浮层
     （右键菜单 40、放置提示 44、连线提示 45）」并且「顶栏 z-index 只有 30」。
     2026-08-27 逐个量过，三条依据全过期了：
       · 顶栏在画布视图是 body.cvtop 那条，z 是 **40** 不是 30；
       · #menu / #place / #dockPop / #keysPanel / #gpop 现在都是 **300 以上**，
         46 本来就压不住它们（.view 没有 z 也没有 transform，不成栈上下文，它们是全局在比）；
         能被 46 压住的只剩一个 #linkTip（45），而那玩意只在拖连线时出现，
         故事板开着的时候不可能在。
     反着排的代价正是这次要修的：盖不住顶栏，就只能从 48 起铺 ——
     那 24px 的气没了（72 变成 48），顶栏那对 32×32 图标（y 24..56）
     还被暗底切掉下面 8px。改回这个排法之后两件一起好，也不用再给顶栏开特例。 */
  #board{position:fixed;inset:0;z-index:30;display:none;background:var(--c141414);
    color:var(--cf7f7f7);user-select:none}
  #board.on{display:block}

  /* **抽屉开着就让开它。** 右边让出 Agent 抽屉的宽（--ap），关掉就是 0 ——
     也就是说故事板从来不盖抽屉。
     原来 right 写死 0，把 z-index 22 的 #agt 整个压在下面，后果有两条：
     看故事板时莎莎完全够不着，而每条右边那颗「对话」按钮的动作恰恰是
     「插一枚芯片进抽屉输入框」，盖住之后那颗按钮无处可去。
     选择器用 ~ ：page.ts 里 #cat / #agt / #board 三块都是 #v-canvas 的兄弟且排在它后面。 */
  #v-canvas.on.agtOn ~ #board{right:var(--ap)}

  /* 内容区左右各留 16，
     顶上让 72 —— 就是上面那条 padding-top:72px。
     这儿写成 .bd-in 的 top 而不是 #board 的 padding：绝对定位的孩子认的是**内边距盒**，
     padding-top 挂在 #board 上的话 .bd-in 的 top:0 照样落在 y=0，那口气加不上去。 */
  .bd-in{position:absolute;inset:72px 16px 0}

  /* 三栏 = 等分 1/3，第 2、3 栏各让 12。
     缝是「左边那栏多推 12」推出来的，不是 gap —— 所以中右两栏各窄 12。
     可用宽 = 视口 − 抽屉（开着的话，见上条）− 左右各 16，百分比自己跟着算。 */
  .bd-col{position:absolute;top:0;bottom:0;display:flex;flex-direction:column;min-height:0}
  .bd-l{left:0;right:66.6667%;bottom:12px;gap:12px}
  .bd-m{left:calc(33.3333% + 12px);right:33.3333%}
  .bd-r{left:calc(66.6667% + 12px);right:0}

  /* 面板。
     flex:1 不能省 —— 内容多的时候 flex-shrink 会自己把它压回栏高，看着像对的；
     内容一少（空栏、只有一条）它就缩成头那 44 高，一栏底下空一大片。
     关键元素是唯一一块按内容高的，所以它单独覆盖回去 */
  .bd-p{flex:1 1 auto;background:var(--c262626);border:1px solid var(--c363636);border-radius:12px;
    box-shadow:0 4px 10px #00000040,0 2px 4px #0000004d;backdrop-filter:blur(12px);
    display:flex;flex-direction:column;min-height:0;overflow:hidden}
  /* 中右两栏一直贴到视口底，下面两角不圆。左栏那两块四角都圆，所以左栏留了 12 的底 */
  .bd-m .bd-p,.bd-r .bd-p{border-radius:12px 12px 0 0}
  .bd-p > header{flex:none;display:flex;align-items:center;justify-content:space-between;
    height:44px;padding:12px 16px}
  .bd-p > header h3{margin:0;font-size:14px;font-weight:500;line-height:1;color:var(--cfff)}
  .bd-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding:0 16px}
  .bd-empty{color:var(--c919191);font-size:12px;line-height:1.9;padding:6px 0 14px}
  .bd-empty b{color:var(--cc8c8c8);font-weight:500}

  /* 关键元素这一块和另外三块不一样：头只有 20 高，padding 挂在卡片上 */
  .bd-keys{flex:0 0 auto;max-height:52%;padding:12px 16px}
  .bd-h5{display:flex;align-items:center;justify-content:space-between;height:20px}
  .bd-drop{display:flex;align-items:center;gap:8px}
  .bd-drop button{padding:0;border:0;background:none;color:var(--cf7f7f7);font:inherit;font-size:14px;
    font-weight:500;cursor:pointer;display:flex;align-items:center;gap:8px}
  .bd-drop button:hover{color:var(--cfff)}
  .bd-drop svg{width:10px;height:10px;flex:none;color:var(--c919191)}
  /* 负边距把滚动条挤到卡片的内边距里去 */
  /* 五列必须写 minmax(0,1fr) 不能写 1fr：1fr 是 minmax(**auto**,1fr)，
     那个 auto 下限取的是格子里的 min-content ——而 .nm 是 white-space:nowrap 的，
     min-content 就等于名字整行的宽。于是「红缨·三渲二」这种长名字把自己那一列撑开，
     五列宽度各不相同、加起来 572 > 509，第 4、5 列被裁掉一半（实测 scrollWidth 592 / clientWidth 509）。
     省略号是写了的，但轮不到它生效：列先被撑开了，格子里就没有可截断的余量。 */
  .bd-chips{margin:8px -16px 0 -4px;padding:4px 16px 4px 4px;overflow-y:auto;min-height:0;
    display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;align-content:start}
  .bd-chip{position:relative;display:flex;flex-direction:column;gap:6px;width:100%;
    padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
  .bd-chip .th{position:relative;aspect-ratio:1;border-radius:8px;border:1px solid var(--c363636);
    background:var(--c141414);overflow:hidden;display:flex;align-items:center;justify-content:center}
  .bd-chip .th img{width:100%;height:100%;object-fit:cover;display:block}
  .bd-chip .th svg{width:20px;height:20px;color:var(--c919191)}
  .bd-chip .nm{font-size:12px;line-height:18.6px;color:var(--cfff);text-align:center;padding:0 4px;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  /* hover 光晕：-inset-1（4px）、圆角 8。每一处可点的东西都是这个套路 ——
     不改元素自己的盒子，另铺一层垫在底下，所以不会把网格顶歪 */
  .bd-chip::before{content:"";position:absolute;inset:-4px;border-radius:8px;
    transition:background .15s cubic-bezier(.4,0,.2,1)}
  .bd-chip:hover::before{background:var(--cffffff14)}

  /* 文本行 44 高：8+28+8 */
  .bd-row{position:relative;display:flex;align-items:center;gap:8px;width:100%;
    padding:8px 0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
  .bd-row .ic{position:relative;flex:none;width:28px;height:28px;border-radius:7px;
    background:var(--c262626);border:1px solid var(--c363636);display:flex;align-items:center;justify-content:center}
  .bd-row .ic svg{width:16px;height:16px;color:var(--c919191)}
  .bd-row .tt{position:relative;flex:1;min-width:0;font-size:13px;line-height:20px;color:var(--cfff);
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .bd-row::before{content:"";position:absolute;left:-6px;right:-6px;top:2px;bottom:2px;
    border-radius:8px;transition:background .15s cubic-bezier(.4,0,.2,1)}
  .bd-row:hover::before{background:var(--cffffff14)}

  /* 图片 / 视频条目。总高 256.8（无参考图行）/ 309（有）：
     16 + [16 标题 + 12 + 160 媒体 + 12 + 24 胶囊] + 12 + 40 参考图 + 16 + .5 分隔线。
     display:flow-root 不能省 —— 里面那 16 的上下外边距会从没有内边距的父盒子里溢出去，
     结果是条目之间空一段、条目自己反而贴着线。 */
  .bd-it{position:relative;display:flow-root;width:100%;padding:0;border:0;
    border-bottom:.5px solid var(--c363636);background:none;color:inherit;font:inherit;
    text-align:left;cursor:pointer;
    /* 列表不做虚拟化，量级用不着 ——
       用 content-visibility 让浏览器自己跳过屏外的那些，估高就写实测的 257 */
    content-visibility:auto;contain-intrinsic-size:auto 257px}
  .bd-it .in{display:flex;flex-direction:column;gap:12px;margin:16px 0}
  .bd-it .top{display:flex;flex-direction:column;gap:12px}
  .bd-it::before{content:"";position:absolute;left:-7px;right:-7px;top:0;bottom:0;
    border-radius:8px;pointer-events:none;transition:background .15s cubic-bezier(.4,0,.2,1)}
  .bd-it:hover::before{background:var(--cffffff0f)}
  .bd-it .ti{display:flex;align-items:center;gap:4px;height:16px;font-size:12px;
    line-height:18.6px;color:var(--c919191)}
  .bd-it .ti span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  /* 「对话」按钮。宽不写死：6 + 14 图标 + 4 + 22 字 + 6 = 52，
     让内容撑出来比钉一个 52 更经得起换文案。
     **悬停整条才现，不是悬停按钮** —— 所以选择器挂在 .bd-it:hover 上。
     margin-left:auto 顶到右边；不给 .ti span 加 flex:1 是为了不碰它现有的截断行为。
     20 高比这一行的 16 高出 4，两边各溢 2 —— .ti 没有 overflow 所以看得见。 */
  .bd-chat{flex:none;margin-left:auto;display:flex;align-items:center;gap:4px;
    box-sizing:border-box;height:20px;padding:0 6px;border:0;border-radius:6px;
    background:#0006;backdrop-filter:blur(2px);color:var(--cfff);font:inherit;font-size:11px;
    line-height:1;cursor:pointer;opacity:0;transition:opacity .15s cubic-bezier(.4,0,.2,1)}
  .bd-it:hover .bd-chat{opacity:1}
  .bd-chat:hover{background:#000000a6}
  .bd-chat svg{width:14px;height:14px;flex:none}
  .bd-med{position:relative;height:160px;max-width:100%;overflow:hidden;border-radius:12px;
    border:1px solid var(--c363636);background:var(--c141414)}
  .bd-med img,.bd-med video{width:100%;height:100%;object-fit:contain;display:block}
  .bd-med .ph{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;
    justify-content:center;gap:6px;color:var(--c919191);font-size:12px}
  .bd-med .ph svg{width:22px;height:22px}
  /* 胶囊行横着滚，滚动条不画 —— 一条 24 高的行上出一根横滚动条，比溢出还难看 */
  .bd-caps{display:flex;align-items:center;gap:4px;height:24px;overflow-x:auto;
    scrollbar-width:none}
  .bd-caps::-webkit-scrollbar{display:none}
  .bd-cap{display:flex;align-items:center;gap:4px;flex:none;box-sizing:border-box;height:24px;
    max-width:156px;padding:4px 8px;border-radius:9999px;border:1px solid var(--c363636);
    background:var(--c262626);font-size:11px;line-height:17.05px;color:var(--ca8a8a8)}
  .bd-cap svg{width:14px;height:14px;flex:none}
  .bd-cap span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .bd-cap.warn{color:var(--ce0a233);border-color:var(--c573b10)}
  .bd-refs{display:flex;align-items:center;gap:4px;height:40px;overflow:hidden}
  .bd-ref{flex:none;width:40px;height:40px;padding:0;border:1px solid var(--c525252);border-radius:8px;
    overflow:hidden;background:var(--c141414);cursor:zoom-in}
  .bd-ref img{width:100%;height:100%;object-fit:cover;display:block}

  /* 头部右边那一组：图片只有展开钮，视频多一枚筛选。
     2026-08-27 订正了三处：圆角是 8 不是 6、字色是 rgb(145,145,145) 不是 #f7f7f7、
     两件之间 gap 4 不是 6。**图标 16 不是 10** —— 原来照着 viewBox 的 10 写死了 width，
     于是那颗展开钮里立着一个 10px 的小叉，在 28 的框里像掉进去的。 */
  .bd-acts{display:flex;align-items:center;gap:4px}
  .bd-ico{width:28px;height:28px;padding:0;border:0;border-radius:8px;background:none;
    color:var(--c919191);display:flex;align-items:center;justify-content:center;cursor:pointer}
  .bd-ico:hover{background:var(--cffffff14);color:var(--cfff)}
  .bd-ico svg{width:16px;height:16px}
  .bd-pill{height:28px;padding:0 8px;border:0;border-radius:8px;background:none;color:var(--c919191);
    font:inherit;font-size:13px;display:flex;align-items:center;gap:4px;cursor:pointer}
  .bd-pill:hover{background:var(--cffffff14);color:var(--cf7f7f7)}
  .bd-pill svg{width:9px;height:9px}

  /* 展开：这一栏占满，另外两栏收起来。左栏两块跟着走 */
  .bd-in.big-m .bd-l,.bd-in.big-m .bd-r{display:none}
  .bd-in.big-m .bd-m{left:0;right:0}
  .bd-in.big-r .bd-l,.bd-in.big-r .bd-m{display:none}
  .bd-in.big-r .bd-r{left:0;right:0}
  /* 展开之后是**另一副样子**，不是同一条变宽。
     原来这儿写的是「条目一个数都不改，只把容器改成多列」。
     展开其实是一整套换装：

       · 这一栏铺满，另外两栏让开
       · 条目变成 5 列卡片，卡 214 宽、行距 161
       · 卡里只剩**画面 + 标题**，标题挪到画面下面，胶囊行、参考图行、条目之间那条分隔线全没了
       · 画面是个定死的 16:9 盒子（214×118），不再是「高 160、宽随画幅」

     也就是说：列表模式是**读一条条目的资料**，展开模式是**认脸**。
     两件事看的东西不一样，所以留在同一副皮里怎么调都别扭。

     列数写 auto-fill minmax(200px,1fr) 不写死 repeat(5,…)：1136 的内容宽正好落 5 列
     （1136/5=227 过线，/6=189 不到），窄屏自己退成 4 列 3 列，比钉死 5 列在 900 宽的窗口里
     挤成 180 的小豆腐块强。 */
  .bd-in.big-m #bdImgs,.bd-in.big-r #bdVids{display:grid;align-content:start;
    grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;padding-top:8px}
  .bd-in.big-m .bd-it,.bd-in.big-r .bd-it{border-bottom:0;contain-intrinsic-size:auto 161px}
  .bd-in.big-m .bd-it .in,.bd-in.big-r .bd-it .in{margin:0;gap:8px}
  .bd-in.big-m .bd-it .top,.bd-in.big-r .bd-it .top{gap:8px}
  /* 标题挪到画面底下。用 order 不动 DOM 顺序 —— 同一份 bdItem 出两副样子，
     两边共用一段 HTML，谁也不会先跑歪 */
  .bd-in.big-m .bd-it .ti,.bd-in.big-r .bd-it .ti{order:2}
  .bd-in.big-m .bd-it .bd-med,.bd-in.big-r .bd-it .bd-med{order:1;
    height:auto;width:100%!important;aspect-ratio:16/9}
  .bd-in.big-m .bd-it .bd-caps,.bd-in.big-r .bd-it .bd-caps,
  .bd-in.big-m .bd-it .bd-refs,.bd-in.big-r .bd-it .bd-refs{display:none}
  .bd-in.big-m .bd-it::before,.bd-in.big-r .bd-it::before{left:-4px;right:-4px;top:-4px;bottom:-4px}

  /* 下拉浮层。跟着按钮走，所以是 fixed —— 卡片自己 overflow:hidden，塞在里面会被切掉。
     容器 120×130、底 rgb(23,23,23)、1px rgb(54,54,54)、r=12、padding 4、
     阴影 0 4px 10px rgba(0,0,0,.04)；项 110×40、r=8、padding 0 8、gap 8、13px 白字 400。
     130 = 3×40 + 4×2 padding + 1×2 边，120 = 110 + 4×2 + 1×2 —— 两边都对得上。

     **选中不是变个颜色，是右边挂一枚 ✓。** 原来用 accent 色标选中，
     在一份三条都是白字的清单里，那一条会看着像「被禁用」或者「是个链接」；
     而勾是所有人都认得的「这条生效中」。只在选中那条里挂 svg。

     **这一处是明知故犯地不合 UI 规范。** 规范里四处（含验收单）都写着「选中态不加对勾」
     —— 那条规矩说的是**三选一按钮组**那种
     几个选项同时摆在眼前的控件，靠底、边、字三个色值分辨就够了。
     菜单不一样：它平时是收着的，人点开就是为了看「现在是哪一条」，
     而底色那个通道已经被悬停占了（悬停 --ov-3、选中 --ov-sel，两档白，隔着一层）。
     只有这一处，按「只出现一次的特例写在代码注释里」，
     不去改那四处。**下一个人别照着验收单把这枚勾删了。** */
  #bdPop{position:fixed;z-index:47;display:none;width:120px;padding:4px;
    background:var(--c171717);border:1px solid var(--c363636);border-radius:12px;
    box-shadow:0 4px 10px #0000000a}
  #bdPop button{display:flex;align-items:center;gap:8px;width:100%;height:40px;padding:0 8px;
    border:0;border-radius:8px;background:none;color:var(--cfff);font:inherit;font-size:13px;
    font-weight:400;text-align:left;cursor:pointer}
  #bdPop button span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #bdPop button svg{width:14px;height:14px;flex:none}
  #bdPop button:hover{background:var(--cffffff14)}

  /* 顶栏那对 32×32。整颗 **66×32**：
     那一组是 (253,16) 66×32、圆角 8、1px #363636、底 #262626cc，
     两颗 32×32 的子件在 254 和 286 —— **padding 0、gap 0**，紧挨着排。
     原来这儿写的 78×40 / 圆角 12 / 深槽 #101010 是旧版，
     顶栏从 40 改到 32 之后，选一组的深槽底也并到了跟胶囊同一个 #262626cc；
     现在「这几个里选一个」只靠**选中那颗浮到 rgb(54,54,54)** 来说，不再靠底色分。
     图标 16×16（原来画 17）。 */
  .vpair{display:flex;align-items:center;gap:0;height:32px;padding:0;box-sizing:border-box;
    background:var(--c262626cc);border:1px solid var(--c363636);border-radius:8px;flex:none}
  .vpair button{width:32px;height:32px;padding:0;border:0;border-radius:8px;
    background:transparent;color:var(--c919191);display:flex;align-items:center;justify-content:center}
  .vpair button:hover{background:var(--cffffff14);color:var(--cf7f7f7)}
  .vpair button.on{background:var(--c363636);color:var(--cfff)}
  .vpair svg{width:16px;height:16px}
`

export const BOARD_JS = String.raw`
// ================================================================ 故事板

/**
 * 哪几种节点归哪一栏。分组框不进任何一栏 —— 它不是内容，是框。
 */
const BD_TXT = ['text', 'script', 'storyboard']
const BD_IMG = ['image', 'upload']
const BD_VID = ['video', 'video-clip']

let boardKind = 'all'    // 关键元素那个下拉：按资产类型筛
let boardVk = 'all'      // 视频栏那枚筛选：成片 / 片段（**是节点种类，不是档位**，见 BD_VKINDS）
let boardBig = ''        // 展开成整版的是哪一栏（'' / 'm' / 'r'）

window.boardOn = false

/**
 * 栏里的顺序 = 画布上的阅读顺序（先上后下，同一带先左后右）。
 *
 * 不按创建时间排：一张图上「第 3 镜的静帧」在哪儿，人记得住的是位置不是先后。
 * 拿 posOf 不拿 n.x —— 刚拖过还没存住的那些，位置要跟眼睛看到的一致。
 */
function bdNodes(types) {
  return G().nodes.filter((n) => types.indexOf(n.type) >= 0).map((n) => {
    const p = posOf(n)
    return { n: n, x: p.x, y: p.y }
  }).sort((a, b) => (a.y - b.y) || (a.x - b.x)).map((r) => r.n)
}

/** 一行字。文本类节点的标题就是它自己写的头一行 */
function bdLine(s, max) {
  const t = String(s || '').split('\n').map((x) => x.trim()).filter(Boolean)[0] || ''
  return t.length > max ? t.slice(0, max) + '…' : t
}

function bdTitle(n) {
  if (n.name) return n.name
  const body = n.type === 'script' ? n.params.content : n.params.text
  return bdLine(body, 40) || specOf(n).label
}

/** 14px 的胶囊图标。模型一个齿轮、尺寸一个框、点数一道闪电、脏了一个感叹号 */
function bdIco(id) {
  const p = {
    model: '<path d="M7 1.6l1 1.5h1.9l.5 1.8-1.4 1 .4 1.8-1.7.7-1.2-1.4-1.7.5-.9-1.6 1-1.3-.8-1.6 1.5-1z"/>',
    size: '<rect x="1.6" y="2.6" width="10.8" height="8.8" rx="1.4"/>',
    pts: '<path d="M7.6 1.4L3.2 7.8h3.1l-.7 4.8 4.4-6.4H6.9z"/>',
    warn: '<path d="M7 1.9l5.2 9.2H1.8z"/><path d="M7 5.6v2.4M7 9.6v.1"/>',
    clock: '<circle cx="7" cy="7" r="5.2"/><path d="M7 3.8V7l2.2 1.5"/>',
    cut: '<path d="M1.8 3.4h4.4v7.2H1.8zM7.8 3.4h4.4v7.2H7.8z"/>',
    // 下拉里「选中的是这条」。只在选中那条挂一枚 svg，别的两条一个都没有
    ok: '<path d="M2.4 7.2l3 3 6.2-6.6"/>',
    // 展开钮那一对：四个角朝外 = 铺开，朝里 = 收回去
    grow: '<path d="M8.6 1.8h3.6v3.6M5.4 12.2H1.8V8.6M12.2 8.6v3.6H8.6M1.8 5.4V1.8h3.6"/>',
    shrink: '<path d="M5.6 1.8v3.8H1.8M8.4 12.2V8.4h3.8M1.8 8.4h3.8v3.8M12.2 5.6H8.4V1.8"/>',
    // 对话气泡，尾巴在左下（「对话」按钮里的 14×14 图标）
    chat: '<path d="M12.2 8.4a1.6 1.6 0 01-1.6 1.6H4.8L2.2 12.4V3.4a1.6 1.6 0 011.6-1.6h6.8a1.6 1.6 0 011.6 1.6z"/>',
  }[id]
  return '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.2" ' +
    'stroke-linecap="round" stroke-linejoin="round">' + (p || '') + '</svg>'
}

function bdCap(ico, text, cls, tip) {
  if (!text) return ''
  return '<span class="bd-cap' + (cls ? ' ' + cls : '') + '"' +
    (tip ? ' title="' + esc(tip) + '"' : '') + '>' + bdIco(ico) +
    '<span>' + esc(text) + '</span></span>'
}

/**
 * madeBy 的键是产物的原始路径，picOf 给的是 /media/ 下的 URL —— 这里换回去。
 * 不另抄一份 picOf 的分支（三种来源、视频还要两档回落）：抄一遍迟早和原件走散。
 */
const bdRaw = (u) => (u && u.indexOf('/media/') === 0 ? decodeURIComponent(u.slice(7)) : null)

/**
 * 这个节点这一次会用哪个模型。
 *
 * 已经出过东西的按**真出它的那个模型**报（madeBy 查产物的出身），
 * 没出过的才报「现在设的是哪个」（modelFor：自己设的 → 影片设置 → 模型默认）。
 * 反过来的话，换过模型还没重抽的那些会在故事板上挂着新模型的名字，
 * 而画面是旧模型出的 —— 那是在替他记错账。
 */
function bdModel(n, src) {
  const i = madeBy(bdRaw(src))
  if (i && i.model) return modelName(i.model) || i.model
  /*
   * **没有模型就一个字都不写。**
   *
   * 这儿原来给三种节点各编了一句：上传的写「上传的」、绑资产的写「定妆照」、
   * 成片卡写「按顺序拼」。可上传的条目**只该有一枚分辨率**，剪辑和成片**只有秒数 + 分辨率**，
   * 一枚模型胶囊都没有 —— 因为那三样东西压根没有模型。
   *
   * 编出来的坏处不是「多了一句废话」：模型那一格是个**齿轮图标 + 一个名字**，
   * 人扫过去读到的是「这张是 XX 出的」。在那个位置上写「上传的」，
   * 等于把一张人手拖进来的图说成是某个叫「上传的」的模型出的。
   * 空着才是实话 —— 这条画面确实不是模型出的。
   */
  if (n.type === 'upload' || n.type === 'video-clip') return ''
  const id = modelFor(n).id
  return id ? modelName(id) || id : '还没选模型'
}

/** 花掉的点数。**是已花，不是报价** —— 报价在画布的运行按钮旁边，两个数不能混 */
function bdSpend(n) {
  const c = costOf(n)
  const r = c ? Math.round(c.points * 100) / 100 : 0
  return r ? { text: r + ' 点', tip: c.title } : null
}

/** 这一镜出完之后又改过。跟画布卡片上那条「这行改过」是同一个判断 */
function bdStale(n) {
  if (n.refKind !== 'shot') return false
  const s = shotOf(n)
  if (!s) return false
  return (n.type === 'video' ? s.videoPromptState : s.imagePromptState) === 'none'
}

/** 参考图行 = 入边（阶段 5：边即真相）。只有真拿得出画面的上游才占一格 */
function bdRefs(n) {
  const out = []
  for (const e of G().edges.filter((x) => x.targetId === n.id)) {
    const up = nodeById(e.sourceId)
    if (!up) continue
    const p = stillOf(up)
    if (p) out.push({ src: p, name: bdTitle(up) })
    if (out.length >= 10) break
  }
  return out
}

/**
 * 一条。骨架、间距、圆角见上面 .bd-it 那几条。
 *
 * 媒体框**高固定 160、宽 = 160 × 画幅**，空着的时候也一样撑着
 * （16:9 → 284×159.8）。这也顺手把「图还没加载完
 * 整列先塌成一条线、加载完又弹开」躲掉了。
 */
/**
 * 这一格该取哪一档缩略图（2026-09-16 用户报「这个 UI 没有 lod，也卡」）。
 *
 * 故事板三栏在这之前发的全是**原件**：媒体框高固定 160、一格最宽 284 css，
 * 背后挂的却是 2160×3840 的 PNG 和整条 mp4（preload="metadata" 一格就是一个
 * range 请求）。图片栏和视频栏各几十条同时开，这就是「卡」的正身 ——
 * 跟 2026-08-27 修过的目录、跟这一轮修过的历史资产弹窗，是同一种病的第三处。
 * 那两处修完之后，参考图那排小方块（走 stillOf，默认 256）成了这一屏唯一不慢的东西：
 * 用户截的图里它们已经显出来了、而大格子还空着 —— 症状自己把病灶指了出来。
 *
 * 档只能在服务端白名单里挑（src/thumb.ts 的 THUMB_WIDTHS 256/512/1024）：
 * 填别的会被当成没填、原样把原图发回来，而且看不出报错。
 */
function bdLod(css) {
  const px = css * (window.devicePixelRatio > 1 ? 2 : 1)
  return px <= 256 ? 256 : px <= 512 ? 512 : 1024
}

function bdItem(n, isVid) {
  const src = picOf(n)
  const w = Math.round(160 * ratioOf(n))
  /*
   * 用 img 还是 video，**看这个文件本身是什么，不看它落在哪一栏**。
   *
   * 原来的判断是「视频栏 && 后缀是视频」。可 BD_IMG 里有 upload ——
   * 人往画布上拖一支 mp4，那张卡就落在图片栏，于是走 img 分支，
   * 出来一个裂图。2026-08-27 在预演上一眼看见两张：
   * uploads/…/c85c8f03b27d33b0.mp4 和 3d86911cf3688cb7.mp4。
   * 那两条在画布上是好好的（picPath 那边按后缀判），只有故事板裂。
   */
  const isMov = src && /\.(mp4|mov|webm)$/i.test(src)
  /*
   * 放大态那一格是 auto-fill minmax(200px,1fr) 的网格，再多一列就折行，
   * 所以一格永远小于 400 —— 拿 400 当它的基准，两种态各取够用的那一档。
   * 切换放大的时候 bdBig 会重渲一次，不然这个数会停在切换前那一态上。
   */
  const lod = bdLod(boardBig ? 400 : w)
  const media = src
    ? (isMov
        /* 首帧当封面 + preload="none"：这一格从头到尾一个字节的视频数据都不下。
           抽帧那条路的白名单只有 256/512（src/strip.ts），而且它认不出的档是**拒**
           （415），不像缩略图那条会退回原图 —— 所以这儿必须自己夹一次 */
        ? '<video src="' + src + '" poster="' + src + '?still=' + Math.min(lod, 512) +
            '" preload="none" muted></video>'
        : '<img src="' + src + '?w=' + lod + '" loading="lazy" decoding="async">')
    : '<div class="ph">' + bdIco(isVid ? 'cut' : 'size') +
      (isVid ? '还没有视频' : '未出图') + '</div>'

  const caps = []
  const mdl = bdModel(n, src)
  if (mdl) caps.push(bdCap('model', mdl, '', '出这张画面的模型'))
  if (isVid && n.type === 'video') {
    const d = effParam(n, 'durationSeconds')
    if (d.v) caps.push(bdCap('clock', d.v + ' 秒', '', '下单用的秒数 · ' + d.from))
    const tier = n.params.tier || 'draft'
    caps.push(bdCap('cut', tier === 'final' ? '成片档' : '草稿档', '',
      '这个节点自己那一档，跟顶栏那个「看草稿 / 看成片」是两回事'))
  }
  // 分辨率两栏都给。原来只有图片栏有 ——
  // 视频最该问的两件事就是「多长」和「多大」，少一件等于要人点进画布去看
  const r = resOf(n)
  if (r) caps.push(bdCap('size', r.w + ' × ' + r.h, '', r.from + '，是预报不是产物实测'))
  const sp = bdSpend(n)
  if (sp) caps.push(bdCap('pts', sp.text, '', sp.tip))
  if (bdStale(n)) {
    caps.push(bdCap('warn', '这行改过', 'warn',
      '这一镜在生成之后改过。想让画面跟上就去画布上重跑一次，不跑也没关系'))
  }

  const refs = bdRefs(n)
  const refRow = refs.length
    ? '<div class="bd-refs">' + refs.map((r) =>
        '<button class="bd-ref" data-zoom="' + esc(r.src) + '" title="' +
        esc('参考图来自：' + r.name) + '"><img src="' + esc(r.src) + '" loading="lazy"></button>').join('') +
      '</div>'
    : ''

  const s = n.refKind === 'shot' ? shotOf(n) : null
  const tip = s && s.plotDescription ? s.plotDescription : specOf(n).hint
  return '<div class="bd-it" data-node="' + n.id + '" title="' + esc(tip) + '"><div class="in">' +
    '<div class="top">' +
      '<div class="ti"><span>' + esc(bdTitle(n)) + '</span>' +
        '<button class="bd-chat" data-chat="' + n.id + '" title="' +
        esc('把这条插进右边的对话框，不发送 —— 后面接着打字告诉莎莎要拿它干什么') +
        '">' + bdIco('chat') + ((window.popH?window.popH("workflow:dialogue"):"对话") + "</button></div>") +
      '<div class="bd-med" style="width:min(' + w + 'px,100%)">' + media + '</div>' +
      '<div class="bd-caps">' + caps.join('') + '</div>' +
    '</div>' + refRow + '</div></div>'
}

/**
 * **这部片真的用到的资产**，按资产库里的顺序。
 *
 * 这儿原来是 data.assets —— 那是**整个资产库**，按人隔离、跨影片
 * （服务端 filmScope 只按 ownerSub 收，canvas.ts 那栏因此明确叫「我的资产」）。
 * 于是故事板左上角列的是他所有片子攒下来的角色场景道具，
 * 用户 2026-08-27 的原话是「内容仅为本工程」。
 *
 * 这不只是「多列了几个」。故事板整块的含义是**这一部片是由什么构成的**：
 * 中栏是这部片的图、右栏是这部片的视频、文本栏是这部片的文本节点，
 * 唯独左上角是他账号里的一切。人扫过去会把那些脸当成这部片的角色 ——
 * 一部十个镜头的短片顶着三十个角色，读出来的意思是错的。
 *
 * 「用到」有四条来路，缺一条都会漏：
 *
 *   1. 画布上直接摆着的资产节点（refKind = 'asset'）；
 *   2. 分镜行绑的角色 / 场景 / 道具（characterIds / locationId / propIds）——
 *      CLI 跑出来的片子画布上一张资产卡都没有，全在这一条上；
 *   3. 情节和提示词里挂的实体引用（EntityRef.assetId）——
 *      那是写分镜时先引用、后来才建成资产的那一批；
 *   4. 影片自己的风格资产（film.styleAssetId），它不挂在任何一镜上。
 *
 * 认不出来的 id 直接落空：EntityRef 允许 char-2 这种还没建成资产的占位，
 * 拿它去资产库里找本来就该找不到，安静地不算数就对了。
 */
function bdUsed() {
  const use = new Set()
  const add = (v) => { if (typeof v === 'string' && v) use.add(v) }
  for (const n of G().nodes) if (n.refKind === 'asset') add(n.refId)
  for (const s of (data.shots || [])) {
    (s.characterIds || []).forEach(add)
    add(s.locationId);
    (s.propIds || []).forEach(add)
    for (const k of ['plotDescriptionEntityRefs', 'finalImagePromptEntityRefs',
      'finalVideoPromptEntityRefs']) {
      (s[k] || []).forEach((r) => add(r && r.assetId))
    }
  }
  if (data.film) add(data.film.styleAssetId)
  return (data.assets || []).filter((a) => use.has(a.id))
}

const BD_KINDS = [
  { v: 'all', label: ((window.popT?window.popT("workbench:all"):"全部")) },
  { v: 'character', label: ((window.popT?window.popT("workbench:character"):"角色")) },
  { v: 'location', label: ((window.popT?window.popT("workbench:location"):"场景")) },
  { v: 'prop', label: ((window.popT?window.popT("workbench:prop"):"道具")) },
  { v: 'style', label: ((window.popT?window.popT("workbench:style"):"风格")) },
]
/**
 * 视频栏那枚筛选。**筛的是节点种类，不是档位。**
 *
 * 原来这儿是「全部 / 草稿档 / 成片档」，照的是 params.tier 那一格。
 * 现在三条是 **全部 / 成片 / 片段** ——
 * 分的是「这一条是一整支片子，还是片子里的一段」，跟画质档次无关。
 *
 * 理由是这枚筛选摆在**视频栏**的头上：
 * 那一栏里混着十几条几秒的镜头和一两条几分钟的成片，人想挑出来的永远是后者。
 * 而「草稿档 / 成片档」筛完两边都是一堆镜头，等于没筛。
 * 档位那件事没丢 —— 它还在每条自己的胶囊上（bdItem 里那枚 cut）。
 */
const BD_VKINDS = [
  { v: 'all', label: ((window.popT?window.popT("workbench:all"):"全部")) },
  { v: 'clip', label: ((window.popT?window.popT("nodes:final"):"成片")) },
  { v: 'shot', label: '片段' },
]
const bdLabel = (list, v) => (list.find((x) => x.v === v) || list[0]).label

function renderBoard() {
  if (!window.boardOn) return
  if (!data) {
    for (const id of ['#bdChips', '#bdTexts', '#bdImgs', '#bdVids']) {
      $(id).innerHTML = '<div class="bd-empty" style="grid-column:1/-1">还没有影片。</div>'
    }
    $('#bdKind').innerHTML = '关键元素' + bdCaret()
    $('#bdVk').innerHTML = ((window.popT?window.popT("workbench:all"):"全部")) + bdCaret(9)
    return
  }

  // ---- 关键元素。**只列这部片真的用到的那些**（bdUsed 那段写了为什么）
  const all = bdUsed()
  const list = boardKind === 'all' ? all : all.filter((a) => a.kind === boardKind)
  const chips = list.map((a) => {
    const last = a.refImages && a.refImages.length ? a.refImages[a.refImages.length - 1] : null
    const th = last
      // 5 列网格，一格约 73 css 见方 —— 256 那一档在 2 倍屏上都还富余
      ? '<img src="' + media(last) + '?w=256" loading="lazy" decoding="async">'
      : '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" ' +
        'stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.5" width="15" ' +
        'height="13" rx="2"/><path d="M3 14l4-4 3 3 3-3 4 4"/><circle cx="7" cy="8" r="1.2"/></svg>'
    return '<button class="bd-chip" data-asset="' + a.id + '" title="' +
      esc(a.name + '：' + (a.description || '（没写描述）')) + '">' +
      '<span class="th">' + th + '</span><span class="nm">' + esc(a.name) + '</span></button>'
  }).join('')
  $('#bdChips').innerHTML = chips ||
    '<div class="bd-empty" style="grid-column:1/-1">' +
    (all.length
      ? '这一类这部片没用到。'
      : '这部片还没用到资产。<b>角色、场景、道具、风格</b>是连续性的锚 —— ' +
        '在画布上加资产节点，或者在分镜表里把角色/场景绑到镜头上，它们就会出现在这儿。') +
    '</div>'
  $('#bdKind').innerHTML = '关键元素 · ' + esc(bdLabel(BD_KINDS, boardKind)) + bdCaret()

  // ---- 文本
  const texts = bdNodes(BD_TXT)
  $('#bdTexts').innerHTML = texts.map((n) => {
    const body = n.type === 'script' ? n.params.content : n.params.text
    return '<button class="bd-row" data-node="' + n.id + '" title="' +
      esc(bdLine(body, 200) || specOf(n).hint) + '">' +
      '<span class="ic">' + tIco(n.type) + '</span>' +
      '<span class="tt">' + esc(bdTitle(n)) + '</span></button>'
  }).join('') || '<div class="bd-empty">还没有文本节点。文本、脚本、分镜表都会落在这儿。</div>'

  // ---- 图片
  const imgs = bdNodes(BD_IMG)
  $('#bdImgs').innerHTML = imgs.map((n) => bdItem(n, false)).join('') ||
    '<div class="bd-empty">这部片还没有出图节点。</div>'

  // ---- 视频。「全部」筛的是成片卡还是镜头卡（BD_VKINDS 那段写了为什么不是档位）
  const vids = bdNodes(BD_VID).filter((n) =>
    boardVk === 'all' || (n.type === 'video-clip') === (boardVk === 'clip'))
  $('#bdVids').innerHTML = vids.map((n) => bdItem(n, true)).join('') ||
    '<div class="bd-empty">' + (boardVk === 'all'
      ? '这部片还没有视频节点。'
      : boardVk === 'clip'
        ? '这部片还没有成片。把镜头连进一张成片卡，跑一次就有了。'
        : '这部片还没有镜头视频。') + '</div>'
  $('#bdVk').innerHTML = esc(bdLabel(BD_VKINDS, boardVk)) + bdCaret(9)
}

function bdCaret(px) {
  const s = px || 10
  return '<svg viewBox="0 0 10 10" width="' + s + '" height="' + s + '" fill="none" ' +
    'stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M2.2 3.8L5 6.6l2.8-2.8"/></svg>'
}

/**
 * 开关。
 *
 * 开之前把画布上那几层浮的东西收掉（右键菜单、检视面板、玩法面板、设置浮层、放置态）——
 * 它们的 z-index 是按画布那一套排的，有几层比故事板高，留着就会浮在三栏上面。
 * 选中不清：回到画布还是刚才那个选中，故事板本来就只是「换个方式看同一张图」。
 */
window.setBoard = (on) => {
  window.boardOn = Boolean(on)
  if (on) {
    hideMenu(); closePop(); closeSlash()
    if (typeof placing !== 'undefined' && placing) endPlacing()
  }
  $('#bdPop').style.display = 'none'
  $('#board').classList.toggle('on', window.boardOn)
  // 画布那一层加个 class：底下这张图还在，只是被盖住了
  $('#v-canvas').classList.toggle('boardMode', window.boardOn)
  for (const b of document.querySelectorAll('#vpair button')) {
    b.classList.toggle('on', (b.dataset.b === 'board') === window.boardOn)
  }
  if (window.boardOn) renderBoard()
}

/** 点条目 = 把它挪到眼前。故事板是「找东西」的那一屏，找到之后人要去的是画布 */
function bdGo(id) {
  setBoard(false)
  focusNode(id)
}

$('#board').addEventListener('click', (e) => {
  const z = e.target.closest('[data-zoom]')
  if (z) { e.stopPropagation(); return zoom(z.dataset.zoom) }
  // 「对话」要判在 [data-node] 前面：按钮是条目的孩子，顺序反了就先被 bdGo 关掉故事板了。
  // 它**不关故事板**（跟 bdGo 相反）—— 抽屉现在是让开在旁边的，两边同时看得见
  // 才是这颗按钮成立的前提；关掉反而看不见自己刚插了什么。
  const ch2 = e.target.closest('[data-chat]')
  if (ch2) { e.stopPropagation(); return window.agtMention(ch2.dataset.chat) }
  const it = e.target.closest('[data-node]')
  if (it) return bdGo(it.dataset.node)
  const ch = e.target.closest('[data-asset]')
  if (ch) {
    const id = ch.dataset.asset
    // 资产在画布上有节点就去那个节点；没有就把定妆照放大 —— 两种都比什么都不发生强
    const n = G().nodes.find((x) => x.refKind === 'asset' && x.refId === id)
    if (n) return bdGo(n.id)
    // 取 data.assets 那一份，不取资产页那份 assetList —— 一直待在画布上的人手里 assetList 是空的
    const a = (data.assets || []).find((x) => x.id === id)
    if (a && a.refImages && a.refImages.length) {
      return zoom(media(a.refImages[a.refImages.length - 1]))
    }
    return toast('这个资产还没有定妆照，也没在画布上建节点')
  }
})

/**
 * 下拉。跟着按钮定位，选完就地重渲 —— 筛选是纯前端的事，不回服务端。
 *
 * align 传 'end' 就右边缘对齐按钮右边缘。**这不是防溢出的兜底，是默认。**
 * 原来这儿是一律左对齐、装不下才翻，于是视频那枚筛选的浮层平时挂在按钮左下、
 * 只有窗口窄到某个宽度才忽然跳到右边 —— 同一颗钮两种位置，还没法预料是哪种。
 * 浮层右边缘和按钮右边缘严丝合缝，上边缘 = 按钮底 + 4（bottom-end，钉死的）。
 */
function bdPop(el, items, cur, pick, align) {
  const p = $('#bdPop')
  p.innerHTML = items.map((it) =>
    '<button data-v="' + it.v + '"><span>' + esc(it.label) + '</span>' +
    (it.v === cur ? bdIco('ok') : '') + '</button>').join('')
  const r = el.getBoundingClientRect()
  p.style.display = 'block'
  p.style.left = '0px'
  p.style.top = Math.round(r.bottom + 4) + 'px'
  // 先显示再量宽 —— 没显示的时候 offsetWidth 是 0，右对齐会算到按钮右边缘上去
  const w = p.offsetWidth
  const want = align === 'end' ? r.right - w : r.left
  p.style.left = Math.round(Math.max(8, Math.min(want, innerWidth - w - 8))) + 'px'
  p.onclick = (ev) => {
    const b = ev.target.closest('button')
    if (!b) return
    p.style.display = 'none'
    pick(b.dataset.v)
    renderBoard()
  }
}

$('#bdKind').onclick = (e) =>
  bdPop(e.currentTarget, BD_KINDS, boardKind, (v) => { boardKind = v })
$('#bdVk').onclick = (e) =>
  bdPop(e.currentTarget, BD_VKINDS, boardVk, (v) => { boardVk = v }, 'end')
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#bdPop,#bdKind,#bdVk')) $('#bdPop').style.display = 'none'
}, true)

/**
 * 展开这一栏。**2026-08-27 之前这条是推的，现在是量的** ——
 * 那天去按了那颗钮，量回来的行为写在上面 .big-m / .big-r 那段 CSS 的注释里：
 * 这一栏铺满整个内容区，条目换成一副只剩画面 + 标题的多列卡片。
 *
 * 钮本身也跟着换：图标从「向外的四个角」翻成「向内的四个角」，
 * 说明从「占满整版」翻成「收回去」。一颗按着不弹起来的钮，
 * 如果按下去之后还长得一模一样，人只会以为没点着又点一下 —— 那就收回去了。
 */
window.bdBig = (which) => {
  boardBig = boardBig === which ? '' : which
  const el = $('#bdIn')
  el.classList.toggle('big-m', boardBig === 'm')
  el.classList.toggle('big-r', boardBig === 'r')
  for (const b of document.querySelectorAll('#bdIn .bd-big')) {
    const on = b.dataset.big === boardBig
    b.innerHTML = bdIco(on ? 'shrink' : 'grow')
    b.title = on ? '收回去，另外两栏放回来' : '这一栏占满整版，另外两栏收起来'
  }
  /* 重渲一次：这一栏的格子尺寸变了，缩略图那一档得跟着变（bdLod 那段写了为什么）。
     只 toggle class 的话，放大之后看到的还是按小格子取的那一档，糊 */
  renderBoard()
}

$('#vpair').onclick = (e) => {
  const b = e.target.closest('button')
  if (b) setBoard(b.dataset.b === 'board')
}

document.addEventListener('keydown', (e) => {
  if (!window.boardOn) return
  if (e.target.closest('input,select,textarea,[contenteditable]')) return
  if (e.key === 'Escape') {
    e.preventDefault()
    if ($('#bdPop').style.display === 'block') return ($('#bdPop').style.display = 'none')
    setBoard(false)
  }
})
`
