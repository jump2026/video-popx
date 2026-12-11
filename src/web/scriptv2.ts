/**
 * 脚本卡（script-v2）的卡面、整屏编辑器、批量弹窗。
 *
 * 数据存在卡上（node.data.rows / assets），
 * 服务端那一族接口在 server.ts 的「脚本卡编辑器那一族」、逻辑在 src/domain/scriptCard.ts。
 *
 * 单独一个文件的理由同 board.ts：整块自成一体。**整个文件是两个 String.raw 模板串**，
 * 里面（含注释）一个反引号、一个美元花括号都不能有。新类名一律 sv- 前缀（check-css 登记的作用域 #sv2）。
 */

export const SCRIPTV2_CSS = String.raw`
  /* ---------------------------------------------------------- 脚本卡卡面 */
  .sv-card{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;
    border-radius:12px;background:#212121;color:var(--text)}
  .sv-card .sv-ico{width:32px;height:32px;color:#919191;margin-bottom:26px}
  .sv-steps{display:flex;align-items:flex-start;gap:0;margin-bottom:40px}
  .sv-step{display:flex;flex-direction:column;align-items:center;gap:6px;width:76px;font-size:12px;color:#f7f7f7}
  .sv-dot{width:18px;height:18px;border-radius:50%;border:1.5px solid #f7f7f7;display:flex;align-items:center;justify-content:center;
    font-size:11px;line-height:1;color:#f7f7f7}
  .sv-dot.ok{background:#f7f7f7;color:#141414;border-color:#f7f7f7}
  .sv-line{width:40px;height:1px;background:#525252;margin-top:9px}
  .sv-open{width:230px;height:32px;border-radius:6px;border:0;background:#363636;color:#f7f7f7;font-size:12px;font-weight:600;cursor:pointer}
  .sv-open:hover{background:#424242}
  .sv-busy{font-size:13px;color:#f7f7f7;display:flex;flex-direction:column;align-items:center;gap:10px}
  .sv-busy button{background:none;border:0;color:#919191;font-size:12px;cursor:pointer}
  .sv-fail{display:flex;flex-direction:column;align-items:center;gap:8px;padding:0 24px;text-align:center}
  .sv-fail b{color:#f53f3f;font-size:12px;font-weight:500}
  .sv-fail span{font-size:11px;color:#919191;line-height:1.5}

  /* ---------------------------------------------------------- 整屏编辑器 */
  #sv2{position:fixed;inset:0;z-index:400;display:none;flex-direction:column;background:rgba(10,10,10,.95);
    backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:var(--text);font-size:13px}
  #sv2.on{display:flex}
  #sv2 .sv-top{position:relative;height:64px;flex:none;display:flex;align-items:center;justify-content:center}
  #sv2 .sv-bar{display:flex;align-items:center}
  #sv2 .sv-tab{display:flex;align-items:center;gap:10px;padding:4px 8px;border-radius:8px;border:0;background:none;cursor:pointer;text-align:left}
  #sv2 .sv-tab.cur{background:rgba(255,255,255,.08)}
  #sv2 .sv-tab .sv-dot{width:24px;height:24px;font-size:12px}
  #sv2 .sv-tab.cur .sv-dot{background:#f7f7f7;color:#141414}
  #sv2 .sv-tab .sv-tt{display:flex;flex-direction:column}
  #sv2 .sv-tab .sv-t1{font-size:13px;line-height:19.5px;color:#919191}
  #sv2 .sv-tab .sv-t2{font-size:12px;line-height:16px;color:#919191}
  #sv2 .sv-tab.cur .sv-t1{color:#f7f7f7}
  #sv2 .sv-tab.cur .sv-t2{color:#a8a8a8}
  #sv2 .sv-sep{width:120px;height:1px;background:#363636;margin:0 12px}
  #sv2 .sv-right{position:absolute;right:16px;top:18px;display:flex;align-items:center;gap:16px;font-size:12px;color:#f7f7f7}
  #sv2 .sv-x{width:28px;height:28px;border:0;background:none;color:#919191;font-size:20px;cursor:pointer;border-radius:6px}
  #sv2 .sv-x:hover{background:rgba(255,255,255,.08);color:#f7f7f7}
  #sv2 .sv-body{flex:1;min-height:0;display:flex;flex-direction:column;padding:8px 24px 16px}
  #sv2 .sv-box{flex:1;min-height:0;display:flex;flex-direction:column;border:1px solid #363636;border-radius:12px;background:#1f1f1f;overflow:hidden}
  #sv2 .sv-scroll{flex:1;min-height:0;overflow:auto}
  #sv2 table{border-collapse:separate;border-spacing:0;table-layout:fixed;width:100%;min-width:1500px}
  #sv2 th{position:sticky;top:0;z-index:2;height:48px;padding:14px 8px;background:#1f1f1f;font-size:12px;font-weight:500;color:#919191;
    text-align:center;border-right:1px solid #363636;border-bottom:1px solid #363636;white-space:nowrap;cursor:default}
  #sv2 td{height:61px;padding:0;border-right:1px solid #363636;border-bottom:1px solid #363636;vertical-align:middle;font-size:12px;line-height:18px}
  #sv2 th:last-child,#sv2 td:last-child{border-right:0}
  #sv2 tr:hover td{background:rgba(255,255,255,.1)}
  #sv2 tr.sv-c-red td:first-child{box-shadow:inset 3px 0 #f53f3f}
  #sv2 tr.sv-c-yellow td:first-child{box-shadow:inset 3px 0 #ffc600}
  #sv2 tr.sv-c-green td:first-child{box-shadow:inset 3px 0 #1ed869}
  #sv2 tr.sv-c-blue td:first-child{box-shadow:inset 3px 0 #00b0ff}
  #sv2 tr.sv-c-gray td:first-child{box-shadow:inset 3px 0 #696969}
  #sv2 .sv-cell{min-height:60px;padding:8px;cursor:pointer;white-space:pre-wrap;word-break:break-word;color:#f7f7f7;
    display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  #sv2 .sv-cell.mid{display:flex;align-items:center;justify-content:center;text-align:center}
  #sv2 .sv-cell.nil{color:#6b6b6b}
  #sv2 .sv-num{position:relative;text-align:center;color:#919191}
  #sv2 .sv-grip{position:absolute;left:2px;top:50%;transform:translateY(-50%);width:12px;height:12px;color:#525252;opacity:0;cursor:grab}
  #sv2 tr:hover .sv-grip{opacity:1}
  #sv2 .sv-ent{display:inline-block;padding:0 2px;border-radius:4px;background:rgba(60,181,204,.1);color:#5ddcff;line-height:1.2;cursor:pointer}
  #sv2 .sv-fp{display:flex;align-items:center;justify-content:center;height:60px}
  #sv2 .sv-fp button{height:20px;padding:0 8px;border:0;border-radius:6px;background:none;color:#6b6b6b;font-size:12px;cursor:pointer;transition:all .15s}
  #sv2 .sv-fp button.ok{color:#f7f7f7}
  #sv2 .sv-fp button.chg{color:#ff981e}
  #sv2 tr:hover .sv-fp button{height:32px;width:96px;background:#363636;color:#f7f7f7}
  #sv2 .sv-ops{display:flex;align-items:center;justify-content:center;height:60px}
  #sv2 .sv-ops button{width:20px;height:20px;border:0;background:none;color:#919191;cursor:pointer;font-size:14px;letter-spacing:1px}
  #sv2 .sv-foot{flex:none;height:65px;display:flex;align-items:center;justify-content:space-between;padding:16px 24px;
    background:#1f1f1f;border-top:1px solid #363636}
  #sv2 .sv-add{display:flex;align-items:center;gap:6px;border:0;background:none;color:#f7f7f7;font-size:13px;cursor:pointer;padding:6px 12px;border-radius:8px}
  #sv2 .sv-add:hover{background:rgba(255,255,255,.08)}
  #sv2 .sv-next{height:32px;padding:0 20px;border-radius:8px;border:0;background:#fff;color:#141414;font-size:13px;cursor:pointer}
  #sv2 .sv-next:disabled{opacity:.4;cursor:default}
  #sv2 .sv-warn{display:flex;align-items:center;gap:8px;font-size:12px;color:rgba(255,255,255,.85)}
  #sv2 .sv-warn i{font-style:normal;color:#ff981e}

  /* 资产页 */
  #sv2 .sv-assets{flex:1;min-height:0;overflow:auto;padding:4px 0 16px}
  #sv2 .sv-style{display:flex;gap:8px;align-items:flex-start;margin-bottom:16px;max-width:1000px}
  #sv2 .sv-style b{flex:none;font-size:12px;font-weight:400;line-height:20px;padding:0 8px;border-radius:4px;background:rgba(60,181,204,.1);color:#5ddcff}
  #sv2 .sv-style span{font-size:13px;line-height:20px;color:#f7f7f7;cursor:pointer}
  #sv2 .sv-group{margin-bottom:20px}
  #sv2 .sv-gt{font-size:13px;color:#fff;margin-bottom:8px}
  #sv2 .sv-cards{display:flex;flex-wrap:wrap;gap:12px}
  #sv2 .sv-ac{position:relative;width:277px;display:flex;flex-direction:column;gap:6px;cursor:pointer}
  #sv2 .sv-pic{position:relative;height:156px;border-radius:8px;border:1px dashed rgba(255,255,255,.15);background:rgba(255,255,255,.02);
    display:flex;align-items:center;justify-content:center;font-size:10px;color:rgba(255,255,255,.4);overflow:hidden}
  #sv2 .sv-pic.has{border-style:solid;border-color:rgba(255,255,255,.1);background:rgba(255,255,255,.04)}
  #sv2 .sv-pic img{width:100%;height:100%;object-fit:cover}
  #sv2 .sv-pic .sv-run{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);color:#f7f7f7;font-size:12px}
  #sv2 .sv-more{position:absolute;right:8px;top:8px;width:24px;height:20px;border:0;border-radius:4px;background:rgba(20,20,20,.7);color:#f7f7f7;cursor:pointer;z-index:2}
  #sv2 .sv-an{font-size:12px;font-weight:500;color:rgba(255,255,255,.85);line-height:16px}
  #sv2 .sv-ad{font-size:10px;color:rgba(255,255,255,.45);line-height:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #sv2 .sv-new{width:156px;height:156px;border-radius:8px;border:1px dashed rgba(255,255,255,.15);display:flex;flex-direction:column;
    align-items:center;justify-content:center;gap:4px;color:rgba(255,255,255,.4);font-size:10px;cursor:pointer;background:none}

  /* 浮层：单元格编辑、行菜单、资产菜单、列头说明 */
  .sv-pop{position:fixed;z-index:1100;background:#141414;border:1px solid #424242;border-radius:12px;padding:12px;color:#f7f7f7;
    box-shadow:0 12px 32px rgba(0,0,0,.4);font-size:13px}
  .sv-pop textarea,.sv-pop input,.sv-pop select{width:100%;box-sizing:border-box;background:#1f1f1f;border:1px solid #363636;border-radius:8px;
    color:#f7f7f7;font:inherit;padding:6px 8px;outline:none}
  .sv-pop textarea{min-height:64px;resize:vertical}
  .sv-pop .sv-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;font-size:12px;color:#919191}
  .sv-pop .sv-save{height:24px;padding:0 12px;border:0;border-radius:6px;background:#fff;color:#141414;font-size:12px;cursor:pointer}
  .sv-pop .sv-dl{display:flex;align-items:center;gap:6px;margin-bottom:6px}
  .sv-pop .sv-dl .sv-kind{flex:none;font-size:11px;padding:1px 6px;border-radius:4px;background:rgba(0,176,255,.15);color:#5ddcff}
  .sv-pop .sv-dl select{width:96px;flex:none}
  .sv-pop .sv-dl input{flex:1}
  .sv-pop .sv-dl .sv-del{flex:none;border:0;background:#363636;color:#919191;width:18px;height:18px;border-radius:50%;cursor:pointer;font-size:11px}
  .sv-pop .sv-addl{border:0;background:none;color:#919191;font-size:12px;cursor:pointer;margin-right:8px}
  .sv-menu{position:fixed;z-index:1200;min-width:148px;background:rgba(31,31,31,.95);border:1px solid #363636;border-radius:12px;padding:6px;
    box-shadow:0 2px 6px rgba(0,0,0,.12);backdrop-filter:blur(16px)}
  .sv-menu button{display:block;width:100%;height:32px;border:0;border-radius:8px;background:none;color:#f7f7f7;font-size:13px;text-align:left;padding:0 10px;cursor:pointer}
  .sv-menu button:hover{background:rgba(255,255,255,.08)}
  .sv-menu button.bad{color:#f53f3f}
  .sv-menu .sv-mt{font-size:12px;color:#919191;padding:4px 10px}
  .sv-menu .sv-colors{display:flex;gap:8px;padding:4px 10px 8px}
  .sv-menu .sv-colors button{width:20px;height:20px;padding:0;border-radius:50%;border:1px solid #525252}
  .sv-tip{position:fixed;z-index:1300;width:280px;background:#1d1d1d;border:1px solid rgba(255,255,255,.1);border-radius:4px;padding:12px;
    font-size:12px;line-height:18px;color:#fff;pointer-events:none}
  .sv-tip b{display:block;font-size:13px;margin-bottom:6px}
  .sv-tip i{display:block;font-style:normal;color:#919191;margin-top:8px}

  /* 模态：提示词窗、一键生成资产、合成、批量分镜、批量视频、资产抽屉 */
  .sv-mask{position:fixed;inset:0;z-index:1100;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center}
  .sv-modal{width:800px;max-height:85vh;display:flex;flex-direction:column;background:#181818;border:1px solid rgba(255,255,255,.1);border-radius:12px;color:#f7f7f7}
  .sv-modal.wide{width:760px;background:#212121}
  .sv-mh{display:flex;align-items:center;justify-content:space-between;padding:16px;font-size:16px;font-weight:500}
  .sv-mb{flex:1;min-height:0;overflow:auto;padding:0 16px}
  .sv-mf{flex:none;display:flex;align-items:center;gap:10px;padding:12px 16px;border-top:1px solid #2a2a2a;font-size:12px;color:#919191}
  .sv-mf .sv-sp{flex:1}
  .sv-mf select{height:32px;background:#262626;border:1px solid #363636;border-radius:8px;color:#f7f7f7;font-size:12px;padding:0 8px}
  .sv-mf .sv-go{height:32px;padding:0 14px;border:0;border-radius:8px;background:#fff;color:#141414;font-size:13px;cursor:pointer}
  .sv-mf .sv-go:disabled{opacity:.4;cursor:default}
  .sv-hint{padding:10px 12px;border-radius:8px;background:#262626;font-size:12px;color:#f7f7f7;margin-bottom:10px}
  .sv-sec{font-size:12px;color:#919191;margin:10px 0 6px}
  .sv-it{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid #2a2a2a;border-radius:8px;margin-bottom:6px}
  .sv-it input[type=checkbox]{margin-top:3px;accent-color:#fff}
  .sv-it .sv-ib{flex:1;min-width:0}
  .sv-it .sv-in{font-size:13px;font-weight:500;margin-bottom:6px}
  .sv-it .sv-in em{font-style:normal;font-size:11px;font-weight:400;padding:1px 6px;margin-left:6px;border-radius:4px;background:#2a2a2a;color:#919191}
  .sv-it textarea{width:100%;box-sizing:border-box;min-height:52px;background:#1f1f1f;border:1px solid #2a2a2a;border-radius:6px;color:#f7f7f7;font:12px/1.5 inherit;padding:6px 8px;resize:vertical}
  .sv-it .sv-line1{font-size:12px;color:#c8c8c8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sv-it .sv-line1.open{white-space:pre-wrap}
  .sv-it .sv-det{flex:none;border:0;background:none;color:#919191;font-size:12px;cursor:pointer}
  .sv-it .sv-dur{width:56px;flex:none;background:#1f1f1f;border:1px solid #2a2a2a;border-radius:6px;color:#f7f7f7;padding:2px 6px}
  .sv-pw{display:flex;flex-direction:column;gap:6px;margin-bottom:14px}
  .sv-pw .sv-row{display:flex;justify-content:space-between;font-size:13px}
  .sv-pw .sv-row span{font-size:11px;color:#919191}
  .sv-pw .sv-badge{font-size:11px;color:#1ed869;margin-left:6px}
  .sv-pw .sv-badge.chg{color:#ff981e}
  .sv-pw textarea{min-height:180px;background:#141414;border:1px solid #363636;border-radius:10px;color:#f7f7f7;font:13px/1.6 inherit;padding:10px;resize:vertical}
  /* 资产换图窗：量到的数（800 宽、边 .5px #363636、底 #212121、标题 14/500、页签 13px gap 24、内容区 480 高、
     画布网格 5 列 横 8 竖 12、方图圆角 8、悬停 1px 白 30%、当前那张半透明加「当前」遮罩） */
  .sv-modal.sv-rp{background:#212121;border:.5px solid #363636}
  .sv-rp .sv-mh{font-size:14px;border-bottom:.5px solid #363636}
  .sv-rp-tabs{display:flex;gap:24px;padding:0 16px;margin:16px 0;font-size:13px}
  .sv-rp-tab{border:0;background:none;padding:0;color:#919191;font-size:13px;cursor:pointer}
  .sv-rp-tab.cur{color:#f7f7f7}
  .sv-rp-bd{height:480px;padding:0 16px 16px;box-sizing:content-box}
  .sv-rp-grid{max-height:100%;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));column-gap:8px;row-gap:12px;align-content:start;overflow-y:auto;padding-right:4px}
  .sv-rp-it{display:flex;flex-direction:column;gap:6px;min-width:0;border:0;background:none;padding:0;color:#f7f7f7;cursor:pointer}
  .sv-rp-th{position:relative;aspect-ratio:1;border-radius:8px;overflow:hidden;background:#2a2a2a}
  .sv-rp-th img{width:100%;height:100%;object-fit:cover;display:block}
  .sv-rp-it:hover .sv-rp-th{box-shadow:0 0 0 1px rgba(255,255,255,.3)}
  .sv-rp-it:disabled{opacity:.5;cursor:default}
  .sv-rp-it:disabled .sv-rp-th{box-shadow:none}
  .sv-rp-now{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.5);font-size:12px}
  .sv-rp-nm{font-size:12px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sv-rp-empty{height:100%;display:flex;align-items:center;justify-content:center;font-size:12px;color:#919191}
  .sv-rp-up{height:100%;box-sizing:border-box;border:1px dashed rgba(255,255,255,.15);border-radius:8px;display:flex;flex-direction:column;
    align-items:center;justify-content:center;gap:8px;font-size:13px;color:#919191;cursor:pointer}
  .sv-rp-up.over{border-color:rgba(255,255,255,.45)}
  .sv-rp-up b{font-weight:500;color:#f7f7f7}
  .sv-rp-up small{font-size:12px}
  .sv-drawer{position:fixed;right:0;top:0;bottom:0;width:560px;z-index:1150;background:#212121;display:flex;flex-direction:column;color:#f7f7f7;
    box-shadow:-8px 0 24px rgba(0,0,0,.4)}
  .sv-drawer .sv-mb{padding:16px}
  .sv-drawer label{display:block;font-size:13px;margin:16px 0 8px}
  .sv-drawer input,.sv-drawer textarea{width:100%;box-sizing:border-box;background:#2a2a2a;border:0;border-radius:8px;color:#f7f7f7;font:13px/1.6 inherit;padding:8px 10px}
  .sv-drawer textarea{min-height:260px;resize:vertical}
  .sv-drawer .sv-big{height:344px;border-radius:8px;border:1px dashed rgba(255,255,255,.15);display:flex;align-items:center;justify-content:center;
    color:#919191;font-size:12px;overflow:hidden}
  .sv-drawer .sv-big img{width:100%;height:100%;object-fit:contain}
`

export const SCRIPTV2_JS = String.raw`
// ================================================================ 脚本卡（script-v2）

/* 表格那十列的宽（1600 宽下） */
const SV_COLS = [
  ['num', '镜号', 68], ['dur', '时长', 76], ['plot', '画面描述', 372], ['size', '景别', 88], ['light', '光影氛围', 169],
  ['talk', '对白·旁白', 273], ['sfx', '音效', 149], ['cam', '运镜', 151], ['fp', '最终提示词', 116], ['ops', '操作', 68],
]
/* 列头说明：每列四段 —— 标题 / 这列管什么 / 预设（可空）/ 怎么改（可空）。字是我们自己写的 */
const SV_TIPS = {
  num: ['镜号', '这一镜排第几，成片按这个顺序往下接。', '', '系统自动编号，不用填。'],
  dur: ['时长', '这一镜在成片里占几秒。短了紧凑，长了能停住，适合铺情绪、放慢节奏。',
    '短镜: 5–7s — 紧凑，对话和动作常用\n中镜: 8–10s — 稍作停留，铺氛围\n长镜: 11–15s — 沉浸，一镜讲完一段',
    '点格子改秒数（5–15），离开输入框就保存。'],
  plot: ['画面描述', '这一镜里发生的事：谁在做什么、在什么地方、剧情往哪走。最要紧的一列，出图和出视频都照它来。', '',
    '点格子编辑，打 @ 可插入角色、场景或道具；离开输入框就保存。'],
  size: ['景别', '主体（一般是人）在画面里占多大。景别决定看点：特写看细节和情绪，远景看环境和空间。',
    '特写: 脸的局部或物件细节，放大情绪与质感\n近景: 胸口以上，看表情、听对话\n中景: 腰部以上，看动作和互动\n全景: 全身入画，看姿态和站位\n远景: 环境为主、人很小，交代地点和气氛',
    '点格子从预设里挑，也能自己写；离开输入框就保存。'],
  light: ['光影氛围', '这一镜的光和情绪调子，比如「傍晚斜阳」「冷月清辉」「雨天散射光」。出图时会照这里调光。', '',
    '点格子用文字写光和氛围；离开输入框就保存。'],
  talk: ['对白·旁白', '这一镜里说出来的话。分两种：「对白」是某个角色说的，「旁白」是画外的叙述。',
    '对白: 角色说的话，要选是谁说的\n旁白: 画外叙述或解说，不归任何角色',
    '点格子编辑；每行可在对白 / 旁白间切换，对白要选说话人；离开就保存。'],
  sfx: ['音效', '台词以外的声音：环境声、动作声、配乐提示。生成时会参考它，让声音和画面对得上。', '',
    '点格子写音效；没有特别的可以留空或写「无」；离开输入框就保存。'],
  cam: ['运镜', '镜头怎么动。运镜带出节奏，生成视频时照这里的设定走。',
    '推镜头: 往前贴近主体，把视线收到它身上\n拉镜头: 往后退，把更大的空间露出来\n摇镜头: 机位不动，镜头左右或上下转着看\n跟镜头: 跟着主体走，构图大体不变\n俯拍: 从上往下拍，人显得小\n仰拍: 从下往上拍，人显得高大', ''],
  /* 「已生成 / 内容已变更」两行的说明和 domain/dirty.ts 的两个常量同一句 */
  fp: ['最终提示词', '照你填的分镜各列合成出来的生图 / 生视频指令，可直接拿去生成。点图标查看。',
    '已生成: 和分镜一致，可以直接生成\n内容已变更: 分镜改过了，先重新合成提示词再生成',
    '点图标打开提示词窗：看内容，或让 AI 按最新分镜重写；能看历史版本。'],
  ops: ['操作', '管这一行：删掉、标颜色。', '', '点「···」打开菜单。'],
}
const SV_SIZES = ['特写', '近景', '中景', '全景', '远景']
const SV_ROLE = Object.fromEntries(Object.entries({ character: ['characters', '角色'], scene: ['scenes', '场景'], prop: ['props', '道具'] }).map(([kind, pair]) => [kind, [pair[0], window.popLabel ? window.popLabel(pair[1]) : pair[1]]]))

const sv = { id: null, tab: 'shots', saving: null }

function svNode() { return sv.id ? nodeById(sv.id) : null }
function svRows(n) { return (n && n.data && Array.isArray(n.data.rows)) ? n.data.rows : [] }
function svAssets(n) {
  const a = (n && n.data && n.data.assets) || {}
  return { characters: a.characters || [], scenes: a.scenes || [], props: a.props || [] }
}
function svAll(a) { return a.characters.concat(a.scenes, a.props) }
function svAsset(n, id) { return svAll(svAssets(n)).find((x) => x.id === id) || null }
/* 资产那张卡的画面（出图卡的产物 / 素材卡的原图）。没有卡、卡没图都回 null */
function svPic(a) {
  const c = a && a.linkedNodeId ? nodeById(a.linkedNodeId) : null
  const p = c ? picPath(c) : null
  return p ? thumbSrc(p, 512) : null
}
function svRunning(a) {
  const c = a && a.linkedNodeId ? nodeById(a.linkedNodeId) : null
  return Boolean(c && c.data && c.data.run && c.data.run.status === 'running')
}

/* 三步的完成度（副行文案） */
function svStage(n) {
  const rows = svRows(n)
  const ready = rows.filter((r) => String(r.plotDescription || '').trim()).length
  const list = svAll(svAssets(n))
  const got = list.filter((a) => svPic(a)).length
  const synced = rows.filter((r) => String(r.imageGenerationPrompt || '').trim() && r.imagePromptState !== 'changed').length
  const s1 = ready > 0 && ready === rows.length
  const s2 = list.length > 0 && got === list.length
  const s3 = rows.length > 0 && synced === rows.length
  return {
    rows: rows.length, ready, list: list.length, got, synced,
    done: [s1, s2, s3], count: [s1, s2, s3].filter(Boolean).length,
    t1: ready === rows.length ? rows.length + '个镜头已就绪' : (rows.length - ready) + '个镜头待核对',
    t2: list.length ? got + '/' + list.length + ' 已生成' + (got < list.length ? '、还差 ' + (list.length - got) + ' 个' : '') : '暂无资产',
    t3: rows.length ? synced + '/' + rows.length + ' 已合成' : '暂无提示词',
  }
}

/* 浮条上后两颗为什么灰：列出还差哪几步，全做完回空串 */
function scv2Missing(n) {
  if (!svRows(n).length) return '请先生成脚本'
  const st = svStage(n)
  const need = []
  if (!st.ready) need.push('「确认镜头」— 至少一镜写了画面')
  if (!st.done[1]) need.push('「准备资产」— 角色、场景、道具都有图')
  if (!st.done[2]) need.push('「合成提示词」— 每镜的分镜和视频提示词都合成好')
  return need.length ? '批量生成之前还差这几步：\n' + need.map((x, i) => (i + 1) + '. ' + x).join('\n') : ''
}

/* 卡面：生成中 / 失败 / 三步进度卡 */
function scv2Body(n) {
  const run = (n.data && n.data.run) || {}
  if (run.status === 'running') {
    return ("<div class=\"n-b pad0\"><div class=\"sv-card\"><div class=\"sv-busy\">" + (window.popH?window.popH("workflow:generating"):"生成中…")) +
      '<button onclick="event.stopPropagation();scv2Cancel(\'' + n.id + ("')\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button></div></div></div>")
  }
  if (run.status === 'failed' && !svRows(n).length) {
    return '<div class="n-b pad0"><div class="sv-card"><div class="sv-fail">' +
      '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#f53f3f" stroke-width="1.6"><path d="M12 3 2 20h20zM12 10v4M12 17v.5"/></svg>' +
      ("<b>" + (window.popH?window.popH("editing:generationFailed"):"生成失败") + "</b><span>") + esc(run.message || run.error || '生成失败，请稍后重试') + '</span></div></div></div>'
  }
  const st = svStage(n)
  const dot = (i) => '<span class="sv-dot' + (st.done[i] ? ' ok' : '') + '">' + (st.done[i] ? '✓' : (i + 1)) + '</span>'
  const step = (i, t) => '<div class="sv-step">' + dot(i) + '<span>' + t + '</span></div>'
  return '<div class="n-b pad0"><div class="sv-card">' +
    '<svg class="sv-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M5 7h14M5 11h14M5 15h14M8 19h8"/></svg>' +
    '<div class="sv-steps">' + step(0, '确认镜头') + '<i class="sv-line"></i>' + step(1, '准备资产') + '<i class="sv-line"></i>' + step(2, '合成提示词') + '</div>' +
    '<button class="sv-open" onclick="event.stopPropagation();scv2Open(\'' + n.id + ("','shots')\">" + (window.popH?window.popH("workflow:openScriptNode"):"打开脚本节点 →") + "</button>") +
    '</div></div>'
}

/* 生成器卡上的 ↑：有镜头时先问一句（会覆盖卡上已有的镜头和提示词） */
window.scv2Run = (id) => {
  const n = nodeById(id)
  if (!n) return
  if (svRows(n).length && !confirm(((window.popT?window.popT("editing:replaceShotsConfirm"):"重新生成会替换这张卡上的镜头和提示词，继续吗？")))) return
  runNode(id)
}
window.scv2Cancel = async (id) => {
  try { await post('/films/' + filmId + '/nodes/' + id + '/cancel') } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  load()
}

/* 「剧本生成分镜脚本」：左边落一张示例剧本文本卡并连过来（行为见 script-v2-2026-09-24.md）。
   示例是我们自己写的：古风穿越爽文短剧，序幕 + 三幕，60–90 秒的量 */
const SV_SAMPLE = '《针落汴京》\n类型：古风 / 穿越 / 爽文漫剧\n时长建议：60–90秒\n基调：紧张 × 宋韵市井 × 反转打脸\n\n' +
  '【序幕】\n【现代 · 急诊室 · 夜】\n监护仪尖鸣。急诊医生林晚（女，29岁）连做三台抢救，靠墙摘下口罩。走廊灯忽明忽暗，她眼前一黑——\n\n' +
  '【第一幕】\n【北宋 · 汴京宫门外 · 晨】\n冷雨。林晚猛地惊醒，戴着木枷跪在宫门石阶下，四周禁军持枪围住。\n' +
  '太监尖声：“罪医之女，冒名入宫行医，按律杖毙！”\n林晚低头看见自己一身粗布襦裙，喃喃：“北宋……汴京？”\n宫门里一阵大乱，有人高喊：“太后晕厥，太医束手！”\n\n' +
  '【第二幕】\n【北宋 · 慈宁殿 · 日】\n满殿太医跪地不敢抬头。太后面色青紫，气息将断。\n林晚挣开木枷上前，按脉、听心，解开太后衣领。\n' +
  '老太医怒斥：“大胆！一介罪女也敢碰凤体？”\n林晚头也不回：“再等半刻，诸位就都不必救了。”\n她拔下银簪，三针落下，双手按压胸口——\n太后猛地咳出一口气，睁开了眼。\n\n' +
  '【第三幕】\n【北宋 · 慈宁殿外 · 黄昏】\n雨停，夕阳照上宫墙。\n皇帝亲手扶起林晚：“你要什么赏？”\n林晚望向城中，轻声：“不要赏。我要一间医馆，开在汴河边。”\n镜头拉远，汴京万家灯火铺满画面。'
window.scv2Sample = async (n) => {
  const id = crypto.randomUUID()
  const ok = await doOps([
    { op: 'addNode', node: { id, type: 'text', name: '文本', x: Math.round(n.x - 700 - 120), y: Math.round(n.y), w: 700, h: 400, params: { text: SV_SAMPLE } } },
    { op: 'addEdge', edge: { sourceId: id, targetId: n.id, sourceHandle: 'out', targetHandle: 'in' } },
  ])
  if (ok) { selN = new Set([n.id]); renderCanvas(); markSel(); redrawGbar(true); toast(((window.popT?window.popT("workflow:exampleConnected"):"示例剧本已连上。换成你自己的剧本，再按生成器卡上的 ↑"))) }
}
/* 「自己编写分镜脚本」：不调模型，直接开编辑器、先放一行空镜头 */
window.scv2Manual = async (n) => {
  if (!svRows(n).length) {
    await svSave(n, { rows: [{ id: '', durationSeconds: 5, plotDescription: '', dialogueLines: [], cinematics: {} }] })
  }
  scv2Open(n.id, 'shots')
}

/* ---------------------------------------------------------------- 存盘
 * 整份 rows / assets 送回服务端（scriptCard.ts applyCardEdit 逐格收干净、派生格现算），
 * 回来的那份替换本地节点。串行：上一发没回来之前不发下一发，最后一次改动一定落库。 */
async function svSave(n, patch) {
  const run = async () => {
    const r = await post('/films/' + filmId + '/nodes/' + n.id + '/script-card', patch)
    // 换图 / 清图 / 删资产会动资产图连到脚本卡的边，整张图一起换（scriptCard.ts syncAssetEdges）
    if (r && r.graph) data.graph = r.graph
    const i = G().nodes.findIndex((x) => x.id === n.id)
    if (r && r.node && i >= 0) data.graph.nodes[i] = r.node
    svPaint()
    renderCanvas()
    return r
  }
  const prev = sv.saving || Promise.resolve()
  const next = prev.catch(() => {}).then(run)
  sv.saving = next
  try { return await next } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true); load() }
}
function svRowPatch(n, rowId, fields) {
  const rows = svRows(n).map((r) => (r.id === rowId ? Object.assign({}, r, fields) : r))
  return svSave(n, { rows })
}

/* ---------------------------------------------------------------- 整屏编辑器 */
window.scv2Open = (id, tab) => {
  const n = nodeById(id)
  if (!n) return
  sv.id = id
  if (tab === 'board' || tab === 'video') {
    const miss = scv2Missing(n)
    if (miss) return toast(miss.replace(/\n/g, ' '), true)
    return tab === 'board' ? svBoardModal(n) : svVideoModal(n)
  }
  sv.tab = tab || 'shots'
  let box = document.getElementById('sv2')
  if (!box) {
    box = document.createElement('div')
    box.id = 'sv2'
    document.body.appendChild(box)
  }
  box.classList.add('on')
  svPaint()
}
function svClose() {
  const box = document.getElementById('sv2')
  if (box) box.classList.remove('on')
  svPopClose()
  sv.id = null
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !sv.id) return
  if (document.querySelector('.sv-pop,.sv-menu,.sv-mask,.sv-drawer')) { svPopClose(); e.stopPropagation(); return }
  const box = document.getElementById('sv2')
  if (box && box.classList.contains('on')) { svClose(); e.stopPropagation() }
}, true)

function svPaint() {
  const box = document.getElementById('sv2')
  const n = svNode()
  if (!box || !box.classList.contains('on') || !n) return
  const keep = box.querySelector('.sv-scroll,.sv-assets')
  const top = keep ? keep.scrollTop : 0
  const st = svStage(n)
  const tab = (key, i, t1, t2) => '<button class="sv-tab' + (sv.tab === key ? ' cur' : '') + '" onclick="svTab(\'' + key + '\')">' +
    '<span class="sv-dot' + (st.done[i] ? ' ok' : '') + '">' + (i + 1) + '</span>' +
    '<span class="sv-tt"><span class="sv-t1">' + t1 + '</span><span class="sv-t2">' + esc(t2) + '</span></span></button>'
  const head = '<div class="sv-top"><div class="sv-bar">' +
    tab('shots', 0, '确认镜头', st.t1) + '<i class="sv-sep"></i>' +
    tab('assets', 1, '准备资产', st.t2) + '<i class="sv-sep"></i>' +
    tab('prompts', 2, '合成提示词', st.t3) + '</div>' +
    '<div class="sv-right">' + st.count + '/3，三步齐了可批量生视频' +
    '<button class="sv-x" aria-label="关闭 (ESC)" title="关闭 (ESC)" onclick="svClose()">×</button></div></div>'
  box.innerHTML = head + '<div class="sv-body">' + (sv.tab === 'assets' ? svAssetsHTML(n, st) : svTableHTML(n)) + '</div>'
  const again = box.querySelector('.sv-scroll,.sv-assets')
  if (again) again.scrollTop = top
}
window.svTab = (k) => { sv.tab = k; svPopClose(); svPaint() }
window.svClose = svClose

/* 画面描述里的实体蓝字：按资产名切开，逐段转义 */
function svPlotHTML(n, row) {
  const text = String(row.plotDescription || '')
  if (!text.trim()) return ''
  const names = svAll(svAssets(n)).map((a) => a.name).filter(Boolean).sort((a, b) => b.length - a.length)
  let out = ''
  let i = 0
  while (i < text.length) {
    const hit = names.find((nm) => text.startsWith(nm, i))
    if (hit) { out += '<span class="sv-ent">' + esc(hit) + '</span>'; i += hit.length }
    else { out += esc(text[i]); i++ }
  }
  return out
}
function svTalkHTML(n, row) {
  const lines = row.dialogueLines || []
  if (!lines.length) return ''
  return lines.map((l) => {
    if (l.kind === 'voiceover') return '[旁白]' + esc(l.text)
    const who = svAsset(n, l.characterRef)
    return (who ? '<span class="sv-ent">' + esc(who.name) + '</span>：' : '') + esc(l.text)
  }).join('\n')
}

function svTableHTML(n) {
  const rows = svRows(n)
  const promptsTab = sv.tab === 'prompts'
  const cols = '<colgroup>' + SV_COLS.map((c) => '<col style="width:' + c[2] + 'px">').join('') + '</colgroup>'
  const th = '<tr>' + SV_COLS.map((c) => '<th onmouseenter="svTipShow(this,\'' + c[0] + '\')" onmouseleave="svTipHide()">' + esc(window.popLabel ? window.popLabel(c[1]) : c[1]) + '</th>').join('') + '</tr>'
  const cell = (row, key, html, cls) => '<div class="sv-cell' + (cls || '') + (html ? '' : ' nil') + '" onclick="svEdit(this,\'' + row.id + '\',\'' + key + '\')">' + (html || '+') + '</div>'
  const body = rows.map((r) => {
    const fpTxt = !String(r.imageGenerationPrompt || '').trim() ? '待生成提示词' : r.imagePromptState === 'changed' ? '内容已变更' : '查看提示词'
    const fpCls = !String(r.imageGenerationPrompt || '').trim() ? '' : r.imagePromptState === 'changed' ? 'chg' : 'ok'
    return '<tr class="' + (r.color ? 'sv-c-' + esc(r.color) : '') + '" data-row="' + esc(r.id) + '" draggable="true" ondragstart="svDragStart(event)" ondragover="event.preventDefault()" ondrop="svDrop(event)">' +
      '<td><div class="sv-num sv-cell mid" style="cursor:default"><svg class="sv-grip" viewBox="0 0 12 12" fill="currentColor"><circle cx="4" cy="3" r="1"/><circle cx="8" cy="3" r="1"/><circle cx="4" cy="6" r="1"/><circle cx="8" cy="6" r="1"/><circle cx="4" cy="9" r="1"/><circle cx="8" cy="9" r="1"/></svg>' + r.shotNumber + '</div></td>' +
      '<td>' + cell(r, 'dur', esc(r.durationSeconds) + 's', ' mid') + '</td>' +
      '<td>' + cell(r, 'plot', svPlotHTML(n, r)) + '</td>' +
      '<td>' + cell(r, 'size', esc(r.shotSize || (r.cinematics && r.cinematics.shotSize) || ''), ' mid') + '</td>' +
      '<td>' + cell(r, 'light', esc(r.lightingAndAtmosphere || '')) + '</td>' +
      '<td>' + cell(r, 'talk', svTalkHTML(n, r)) + '</td>' +
      '<td>' + cell(r, 'sfx', esc(r.audioEffects || '')) + '</td>' +
      '<td>' + cell(r, 'cam', esc((r.cinematics && r.cinematics.cameraMovement) || '')) + '</td>' +
      '<td><div class="sv-fp"><button class="' + fpCls + '" onclick="svPromptModal(\'' + r.id + '\')">' + fpTxt + '</button></div></td>' +
      '<td><div class="sv-ops"><button aria-label="行操作" onclick="svRowMenu(this,\'' + r.id + '\')">···</button></div></td></tr>'
  }).join('')
  const empty = rows.length ? '' : ("<tr><td colspan=\"10\" style=\"height:120px;text-align:center;color:#6b6b6b\">" + (window.popH?window.popH("workflow:noShotsAvailable"):"暂无镜头") + "</td></tr>")
  const right = promptsTab
    ? ("<button class=\"sv-next\" onclick=\"svComposeModal()\">" + (window.popH?window.popH("workflow:composeAllPrompts"):"合成全部提示词") + "</button>")
    : '<button class="sv-next"' + (rows.length ? '' : ' disabled') + (" onclick=\"svTab('assets')\">" + (window.popH?window.popH("workflow:nextPrepareAssets"):"→ 下一步：准备资产") + "</button>")
  return '<div class="sv-box"><div class="sv-scroll"><table>' + cols + '<thead>' + th + '</thead><tbody>' + body + empty + '</tbody></table></div>' +
    ("<div class=\"sv-foot\"><button class=\"sv-add\" onclick=\"svAddRow()\"><span style=\"font-size:18px\">+</span>" + (window.popH?window.popH("workflow:addShotPlain"):"添加镜头") + "</button>") + right + '</div></div>'
}

window.svTipShow = (el, key) => {
  svTipHide()
  const t = SV_TIPS[key] && SV_TIPS[key].map(value => window.popLabel ? window.popLabel(value) : value)
  if (!t) return
  const d = document.createElement('div')
  d.className = 'sv-tip'
  d.innerHTML = '<b>' + esc(t[0]) + '</b>' + esc(t[1]) +
    (t[2] ? '<i>' + window.popH('editing:preset') + '</i>' + esc(t[2]).replace(/\n/g, '<br>') : '') + (t[3] ? '<i>' + window.popH('editing:editingMethod') + '</i>' + esc(t[3]) : '')
  document.body.appendChild(d)
  const r = el.getBoundingClientRect()
  d.style.left = Math.max(8, Math.min(innerWidth - 288, r.left)) + 'px'
  d.style.top = (r.bottom + 4) + 'px'
}
window.svTipHide = () => { document.querySelectorAll('.sv-tip').forEach((x) => x.remove()) }

function svPopClose() {
  document.querySelectorAll('.sv-pop,.sv-menu,.sv-tip').forEach((x) => x.remove())
  document.querySelectorAll('.sv-mask,.sv-drawer').forEach((x) => x.remove())
}
window.svPopClose = svPopClose
function svPopAt(el, html, w) {
  svPopClose()
  const d = document.createElement('div')
  d.className = 'sv-pop'
  d.style.width = w + 'px'
  d.innerHTML = html
  document.body.appendChild(d)
  const r = el.getBoundingClientRect()
  const h = d.offsetHeight
  d.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px'
  d.style.top = (r.bottom + 4 + h > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4) + 'px'
  setTimeout(() => {
    const f = d.querySelector('textarea,input,select')
    if (f) { f.focus(); if (f.select && f.tagName !== 'SELECT') f.select() }
  }, 0)
  const outside = (e) => { if (!d.contains(e.target)) { document.removeEventListener('mousedown', outside, true); d.dataset.blur = '1'; const s = d.querySelector('.sv-save'); if (s) s.click(); else d.remove() } }
  setTimeout(() => document.addEventListener('mousedown', outside, true), 0)
  return d
}

/* 单元格编辑：失焦自动保存 */
window.svEdit = (el, rowId, key) => {
  const n = svNode()
  const row = svRows(n).find((r) => r.id === rowId)
  if (!n || !row) return
  if (key === 'talk') return svTalkEdit(el, n, row)
  const map = {
    dur: ['number', row.durationSeconds, '5–15 秒；离开即保存', 320],
    plot: ['area', row.plotDescription, '打 @ 插入资产；离开即保存', 480],
    size: ['size', row.shotSize || (row.cinematics && row.cinematics.shotSize) || '', '挑一个景别或自己写；离开即保存', 320],
    light: ['area', row.lightingAndAtmosphere, '离开即保存', 360],
    sfx: ['area', row.audioEffects, '离开即保存', 360],
    cam: ['area', (row.cinematics && row.cinematics.cameraMovement) || '', '离开即保存', 360],
  }
  const m = map[key]
  if (!m) return
  const field = m[0] === 'number' ? '<input type="number" min="1" max="15" value="' + esc(m[1]) + '">'
    : m[0] === 'size' ? '<input list="sv-sizes" value="' + esc(m[1]) + '"><datalist id="sv-sizes">' + SV_SIZES.map((x) => '<option value="' + x + '">').join('') + '</datalist>'
    : '<textarea>' + esc(m[1] || '') + '</textarea>'
  const pop = svPopAt(el, field + '<div class="sv-row"><span>' + m[2] + ("</span><button class=\"sv-save\">" + (window.popH?window.popH("workbench:save"):"保存") + "</button></div>"), m[3])
  const input = pop.querySelector('textarea,input')
  if (key === 'plot') input.addEventListener('input', () => svAtMenu(input, n))
  pop.querySelector('.sv-save').onclick = () => {
    const v = input.value
    pop.remove()
    const f = {}
    if (key === 'dur') f.durationSeconds = Math.min(15, Math.max(1, Math.round(Number(v) || 5)))
    if (key === 'plot') f.plotDescription = v.replace(/@/g, '')
    if (key === 'size') { f.shotSize = v; f.cinematics = Object.assign({}, row.cinematics, { shotSize: v }) }
    if (key === 'light') f.lightingAndAtmosphere = v
    if (key === 'sfx') f.audioEffects = v
    if (key === 'cam') f.cinematics = Object.assign({}, row.cinematics, { cameraMovement: v })
    svRowPatch(n, rowId, f)
  }
}
/* 画面描述里打 @ 出资产清单，点一下插进名字 */
function svAtMenu(input, n) {
  document.querySelectorAll('.sv-menu').forEach((x) => x.remove())
  const at = input.value.lastIndexOf('@', input.selectionStart)
  if (at < 0 || input.selectionStart - at > 12) return
  const q = input.value.slice(at + 1, input.selectionStart)
  const list = svAll(svAssets(n)).filter((a) => a.name.includes(q)).slice(0, 12)
  if (!list.length) return
  const m = document.createElement('div')
  m.className = 'sv-menu'
  m.innerHTML = list.map((a, i) => '<button data-i="' + i + '">' + esc(SV_ROLE[a.role][1]) + ' · ' + esc(a.name) + '</button>').join('')
  document.body.appendChild(m)
  const r = input.getBoundingClientRect()
  m.style.left = r.left + 'px'
  m.style.top = (r.bottom + 4) + 'px'
  m.onmousedown = (e) => {
    const b = e.target.closest('button')
    if (!b) return
    e.preventDefault()
    const a = list[Number(b.dataset.i)]
    input.value = input.value.slice(0, at) + a.name + input.value.slice(input.selectionStart)
    m.remove()
    input.focus()
  }
}
function svTalkEdit(el, n, row) {
  const chars = svAssets(n).characters
  let lines = (row.dialogueLines || []).map((l) => Object.assign({}, l))
  const paint = (pop) => {
    pop.querySelector('.sv-lines').innerHTML = lines.length ? lines.map((l, i) =>
      '<div class="sv-dl"><span class="sv-kind">' + (l.kind === 'voiceover' ? '旁白' : '台词') + '</span>' +
      (l.kind === 'voiceover' ? '' : '<select data-i="' + i + '"><option value="">未绑定</option>' +
        chars.map((c) => '<option value="' + esc(c.id) + '"' + (c.id === l.characterRef ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') + '</select>') +
      '<input data-t="' + i + '" value="' + esc(l.text) + '" placeholder="' + (l.kind === 'voiceover' ? '旁白（可 @ 资产）…' : '台词（可 @ 资产）…') + '">' +
      '<button class="sv-del" data-d="' + i + '" title="删掉这行">×</button></div>').join('')
      : ("<div style=\"font-size:12px;color:#6b6b6b;margin-bottom:6px\">" + (window.popH?window.popH("workflow:noDialogueAdd"):"还没有台词，用下面的按钮加一行") + "</div>")
  }
  const pop = svPopAt(el, ("<div class=\"sv-lines\"></div><div class=\"sv-row\"><span><button class=\"sv-addl\" data-k=\"speech\">" + (window.popH?window.popH("workflow:addDialogue"):"＋ 台词") + "</button>") +
    (("<button class=\"sv-addl\" data-k=\"voiceover\">" + (window.popH?window.popH("workflow:addNarration"):"＋ 旁白") + "</button></span><button class=\"sv-save\">") + (window.popH?window.popH("workbench:save"):"保存") + "</button></div>"), 360)
  paint(pop)
  pop.addEventListener('input', (e) => { const i = e.target.dataset.t; if (i !== undefined) lines[Number(i)].text = e.target.value })
  pop.addEventListener('change', (e) => { const i = e.target.dataset.i; if (i !== undefined) lines[Number(i)].characterRef = e.target.value })
  pop.addEventListener('click', (e) => {
    const d = e.target.dataset && e.target.dataset.d
    if (d !== undefined) { lines.splice(Number(d), 1); paint(pop) }
    const k = e.target.dataset && e.target.dataset.k
    if (k) { lines.push({ text: '', characterRef: '', kind: k }); paint(pop) }
  })
  pop.querySelector('.sv-save').onclick = () => {
    pop.remove()
    svRowPatch(n, row.id, { dialogueLines: lines.filter((l) => String(l.text).trim()) })
  }
}

/* 行操作 ···：标注颜色 + 删除该行 */
window.svRowMenu = (el, rowId) => {
  svPopClose()
  const n = svNode()
  const m = document.createElement('div')
  m.className = 'sv-menu'
  const sw = [['', '#262626', '清除颜色'], ['red', '#f53f3f', '标记为红色'], ['yellow', '#ffc600', '标记为黄色'], ['green', '#1ed869', '标记为绿色'], ['blue', '#00b0ff', '标记为蓝色'], ['gray', '#696969', '标记为灰色']]
  m.innerHTML = ("<div class=\"sv-mt\">" + (window.popH?window.popH("workflow:chooseColor"):"请选择颜色") + "</div><div class=\"sv-colors\">") +
    sw.map((c) => '<button aria-label="' + c[2] + '" title="' + c[2] + '" data-c="' + c[0] + '" style="background:' + c[1] + '"></button>').join('') +
    ("</div><button class=\"bad\" data-del=\"1\">" + (window.popH?window.popH("workflow:removeRow"):"删除该行") + "</button>")
  document.body.appendChild(m)
  const r = el.getBoundingClientRect()
  m.style.left = Math.min(innerWidth - 190, r.left - 140) + 'px'
  m.style.top = (r.bottom + 4) + 'px'
  const off = (e) => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', off, true) } }
  setTimeout(() => document.addEventListener('mousedown', off, true), 0)
  m.onclick = (e) => {
    const b = e.target.closest('button')
    if (!b) return
    m.remove()
    if (b.dataset.del) {
      const row = svRows(n).find((x) => x.id === rowId)
      if (!confirm(window.popT('workflow:deleteShotConfirm',{shot:row ? row.shotNumber : ''}))) return
      return svSave(n, { rows: svRows(n).filter((x) => x.id !== rowId) })
    }
    svRowPatch(n, rowId, { color: b.dataset.c })
  }
}
window.svAddRow = () => {
  const n = svNode()
  svSave(n, { rows: svRows(n).concat([{ id: '', durationSeconds: 5, plotDescription: '', dialogueLines: [], cinematics: {} }]) })
}
window.svDragStart = (e) => { e.dataTransfer.setData('text/plain', e.target.closest('tr').dataset.row) }
window.svDrop = (e) => {
  e.preventDefault()
  const from = e.dataTransfer.getData('text/plain')
  const to = e.target.closest('tr') && e.target.closest('tr').dataset.row
  const n = svNode()
  if (!from || !to || from === to) return
  const rows = svRows(n).slice()
  const a = rows.findIndex((r) => r.id === from)
  const moved = rows.splice(a, 1)[0]
  rows.splice(rows.findIndex((r) => r.id === to), 0, moved)
  svSave(n, { rows })
}

/* ---------------------------------------------------------------- 最终提示词窗 */
window.svPromptModal = (rowId) => {
  const n = svNode()
  const row = svRows(n).find((r) => r.id === rowId)
  if (!row) return
  svPopClose()
  const badge = (txt, state) => txt.trim()
    ? '<span class="sv-badge' + (state === 'changed' ? ' chg' : '') + '">' + (state === 'changed' ? '内容已变更' : '已生成') + '</span>' : ''
  const mask = document.createElement('div')
  mask.className = 'sv-mask'
  mask.innerHTML = '<div class="sv-modal wide"><div class="sv-mh">第 ' + row.shotNumber + ' 镜：最终提示词' +
    '<button class="sv-x" style="border:0;background:none;color:#919191;font-size:20px;cursor:pointer" onclick="svPopClose()">×</button></div>' +
    ("<div class=\"sv-mb\"><div class=\"sv-pw\"><div class=\"sv-row\"><b>" + (window.popH?window.popH("workflow:shotPrompt"):"分镜提示词")) + badge(row.imageGenerationPrompt || '', row.imagePromptState) + ("</b><span>" + (window.popH?window.popH("workflow:autoSave"):"自动保存") + "</span></div>") +
    '<textarea data-k="imageGenerationPrompt" placeholder="按下方按钮合成；再按一次会覆盖">' + esc(row.imageGenerationPrompt || '') + '</textarea></div>' +
    ("<div class=\"sv-pw\"><div class=\"sv-row\"><b>" + (window.popH?window.popH("workflow:videoMotionPrompt"):"视频运动提示词")) + badge(row.videoMotionPrompt || '', row.videoPromptState) + ("</b><span>" + (window.popH?window.popH("workflow:autoSave"):"自动保存") + "</span></div>") +
    '<textarea data-k="videoMotionPrompt" placeholder="按下方按钮合成；再按一次会覆盖">' + esc(row.videoMotionPrompt || '') + '</textarea></div></div>' +
    '<div class="sv-mf">' + svAgentSelect() + '<span class="sv-sp"></span>' + svModeRadio() +
    '<button class="sv-go">' + (String(row.imageGenerationPrompt || '').trim() ? ((window.popT?window.popT("workflow:regeneratePrompt"):"重新合成提示词")) : ((window.popT?window.popT("workflow:composePrompt"):"立即合成提示词"))) + '</button></div></div>'
  document.body.appendChild(mask)
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) svPopClose() })
  mask.querySelectorAll('textarea').forEach((t) => t.addEventListener('change', () => svRowPatch(n, rowId, { [t.dataset.k]: t.value })))
  mask.querySelector('.sv-go').onclick = async (e) => {
    const mode = (mask.querySelector('input[name=sv-mode]:checked') || {}).value || 'ai'
    e.target.disabled = true
    e.target.textContent = ((window.popT?window.popT("workflow:synthesizingEllipsis"):"合成中..."))
    await svCompose([rowId], mode, (mask.querySelector('.sv-agent') || {}).value)
    svPopClose()
    svPromptModal(rowId)
  }
}
function svAgentSelect() {
  const list = (specs && specs.agents) || []
  if (!list.length) return ''
  return '<select class="sv-agent">' + list.map((a) => '<option>' + esc(a) + '</option>').join('') + '</select>'
}
function svModeRadio() {
  return ("<label><input type=\"radio\" name=\"sv-mode\" value=\"ai\" checked> " + (window.popH?window.popH("workflow:smartCompose"):"智能合成") + "</label>") +
    ("<label title=\"不调模型，按各列原样拼出两段，不花点数\"><input type=\"radio\" name=\"sv-mode\" value=\"assemble\"> " + (window.popH?window.popH("nodes:autoConcat"):"自动拼接") + "</label>")
}
async function svCompose(rowIds, mode, agent) {
  const n = svNode()
  try {
    const r = await post('/films/' + filmId + '/nodes/' + n.id + '/script-compose', { rowIds, mode, agent })
    const i = G().nodes.findIndex((x) => x.id === n.id)
    if (r && r.node && i >= 0) data.graph.nodes[i] = r.node
    svPaint(); renderCanvas()
    const tail = r.failed && r.failed.length ? '，第 ' + r.failed.join('、') + ' 镜没写回来' : ''
    toast(mode === 'ai' ? '合成完成：' + (r.composed || []).length + ' 镜，' + (r.points || 0) + ' 点' + tail : '拼接完成：' + (r.composed || []).length + ' 镜')
  } catch (err) {
    if (err.needTopUp) return topUp(err.message)
    toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true)
  }
}

/* 合成最终提示词：勾镜头 + 生成方式 */
window.svComposeModal = () => {
  const n = svNode()
  const rows = svRows(n)
  svPopClose()
  const mask = document.createElement('div')
  mask.className = 'sv-mask'
  mask.innerHTML = ("<div class=\"sv-modal\" style=\"background:#212121;border-radius:16px\"><div class=\"sv-mh\">" + (window.popH?window.popH("workflow:composeFinalPrompt"):"合成最终提示词")) +
    '<button style="border:0;background:none;color:#919191;font-size:20px;cursor:pointer" onclick="svPopClose()">×</button></div>' +
    '<div class="sv-mb">' + rows.map((r) => '<div class="sv-it"><input type="checkbox" data-r="' + esc(r.id) + '" checked>' +
      ("<div class=\"sv-ib\"><div class=\"sv-in\">" + (window.popH?window.popH("workflow:shot"):"镜头")) + r.shotNumber + '</div><div class="sv-line1">' + esc(r.plotDescription || '（空）') + '</div></div>' +
      ("<button class=\"sv-det\" onclick=\"this.previousElementSibling.querySelector('.sv-line1').classList.toggle('open');this.textContent=this.textContent==='详情'?'收起':'详情'\">" + (window.popH?window.popH("workflow:details"):"详情") + "</button></div>")).join('') + '</div>' +
    ("<div class=\"sv-mf\"><label><input type=\"checkbox\" class=\"sv-all\" checked> " + (window.popH?window.popH("workflow:selectAllShots"):"全选镜头") + "</label><span class=\"sv-cnt\"></span>") + svAgentSelect() +
    '<span class="sv-sp"></span>' + svModeRadio() + '<button class="sv-go">确认合成</button></div></div>'
  document.body.appendChild(mask)
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) svPopClose() })
  const cnt = () => {
    const on = mask.querySelectorAll('.sv-mb input:checked').length
    mask.querySelector('.sv-cnt').textContent = ((window.popT?window.popT("workbench:selected"):"已选")) + on + '/' + rows.length
    mask.querySelector('.sv-go').disabled = !on
  }
  mask.querySelector('.sv-all').onchange = (e) => { mask.querySelectorAll('.sv-mb input').forEach((x) => { x.checked = e.target.checked }); cnt() }
  mask.querySelector('.sv-mb').onchange = cnt
  cnt()
  mask.querySelector('.sv-go').onclick = async (e) => {
    const ids = [].slice.call(mask.querySelectorAll('.sv-mb input:checked')).map((x) => x.dataset.r)
    const mode = (mask.querySelector('input[name=sv-mode]:checked') || {}).value || 'ai'
    e.target.disabled = true
    e.target.textContent = ((window.popT?window.popT("workflow:synthesizingEllipsis"):"合成中..."))
    await svCompose(ids, mode, (mask.querySelector('.sv-agent') || {}).value)
    svPopClose()
  }
}

/* ---------------------------------------------------------------- ② 准备资产 */
function svAssetsHTML(n, st) {
  const a = svAssets(n)
  const style = String(n.data.styleDescription || '')
  const card = (x) => {
    const pic = svPic(x)
    return '<div class="sv-ac" aria-label="' + esc(SV_ROLE[x.role][1] + '资产：' + x.name + '，' + (pic ? '已就绪' : '待创建')) + '" onclick="svDrawer(\'' + x.id + '\')">' +
      '<div class="sv-pic' + (pic ? ' has' : '') + '">' + (pic ? '<img src="' + pic + '" loading="lazy">' : window.popH('workflow:generateOrUploadAsset',{role:SV_ROLE[x.role][1]})) +
      (svRunning(x) ? ("<div class=\"sv-run\">" + (window.popH?window.popH("workflow:generating"):"生成中…") + "</div>") : '') +
      '<button class="sv-more" aria-label="资产卡操作菜单" onclick="event.stopPropagation();svAssetMenu(this,\'' + x.id + '\')">···</button></div>' +
      '<div class="sv-an">' + esc(x.name || '未命名资产') + '</div><div class="sv-ad">' + esc(x.description || '') + '</div></div>'
  }
  const group = (role) => '<div class="sv-group"><div class="sv-gt">' + SV_ROLE[role][1] + '</div><div class="sv-cards">' +
    a[SV_ROLE[role][0]].map(card).join('') +
    '<button class="sv-new" onclick="svAddAsset(\'' + role + ("')\"><span style=\"font-size:18px\">+</span>" + (window.popH?window.popH("workflow:newItem"):"新增") + "</button></div></div>")
  const missing = svAll(a).filter((x) => !svPic(x))
  const counts = ['character', 'scene', 'prop'].map((r) => [r, missing.filter((x) => x.role === r).length]).filter((x) => x[1])
  const words = counts.map((x) => x[1] + ' 个' + (x[0] === 'character' ? '人物角色' : x[0] === 'scene' ? '场景' : '道具')).join('和')
  const foot = missing.length
    ? '<span class="sv-warn"><i>ⓘ</i>还有 ' + words + (" " + (window.popH?window.popH("workflow:noDesignImageHelp"):"没有设定图：可以手动上传，或让 AI 批量生成") + "</span><button class=\"sv-next\" onclick=\"svAssetBatchModal()\">" + (window.popH?window.popH("workflow:generateAllAssets"):"一键生成所有资产") + "</button>")
    : ("<span class=\"sv-warn\">" + (window.popH?window.popH("workflow:assetsReady"):"资产都齐了；单个要改，点卡片右上的「···」。") + "</span><button class=\"sv-next\" onclick=\"svTab('prompts')\">" + (window.popH?window.popH("workflow:nextComposePrompts"):"→ 下一步：合成提示词") + "</button>")
  return ("<div class=\"sv-assets\"><div class=\"sv-style\"><b>" + (window.popH?window.popH("workflow:globalStyle"):"全局风格") + "</b><span onclick=\"svEditStyle(this)\" title=\"点击修改全局风格\">") + esc(style || '未设置') + '</span></div>' +
    group('character') + group('scene') + group('prop') + '</div>' +
    '<div class="sv-foot" style="margin:0 -24px -16px">' + foot + '</div>'
}
window.svEditStyle = (el) => {
  const n = svNode()
  const pop = svPopAt(el, '<textarea>' + esc(n.data.styleDescription || '') + (("</textarea><div class=\"sv-row\"><span>" + (window.popH?window.popH("workflow:globalStyleHelp"):"全局美术风格；合成提示词时会挂在每一镜末尾") + "</span><button class=\"sv-save\">") + (window.popH?window.popH("workbench:save"):"保存") + "</button></div>"), 520)
  pop.querySelector('.sv-save').onclick = () => { const v = pop.querySelector('textarea').value; pop.remove(); svSave(n, { styleDescription: v }) }
}
function svAssetsPatch(n, fn) {
  const a = JSON.parse(JSON.stringify(svAssets(n)))
  fn(a)
  return svSave(n, { assets: a })
}
window.svAddAsset = (role) => {
  const n = svNode()
  const name = prompt(window.popT('workflow:createAssetName',{role:SV_ROLE[role][1]}))
  if (!name || !name.trim()) return
  const desc = prompt('描述（外貌 / 材质 / 空间，越具体出图越稳）') || ''
  svAssetsPatch(n, (a) => { a[SV_ROLE[role][0]].push({ id: '', role, name: name.trim(), description: desc.trim(), linkedNodeId: null }) })
}
window.svAssetMenu = (el, assetId) => {
  svPopClose()
  const n = svNode()
  const x = svAsset(n, assetId)
  if (!x) return
  const pic = svPic(x)
  const m = document.createElement('div')
  m.className = 'sv-menu'
  m.innerHTML = '<button data-a="pick">' + (pic ? '替换图片' : '选择图片') + '</button>' +
    ("<button data-a=\"ai\">" + (window.popH?window.popH("workflow:aiGenerateShort"):"AI 生")) + SV_ROLE[x.role][1] + '</button>' +
    '<button data-a="jump"' + (x.linkedNodeId ? '' : (" disabled title=\"" + (window.popH?window.popH("workflow:assetNotConnected"):"这个资产没连到画布上的卡") + "\"")) + (">" + (window.popH?window.popH("workflow:goToNode"):"跳转至节点") + "</button>") +
    '<button data-a="clear"' + (x.linkedNodeId ? '' : ' disabled') + (">" + (window.popH?window.popH("workflow:clearImage"):"清除图片") + "</button>") +
    ("<button class=\"bad\" data-a=\"del\">" + (window.popH?window.popH("workbench:delete"):"删除") + "</button>")
  document.body.appendChild(m)
  const r = el.getBoundingClientRect()
  m.style.left = Math.min(innerWidth - 160, r.left - 120) + 'px'
  m.style.top = (r.bottom + 4) + 'px'
  const off = (e) => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', off, true) } }
  setTimeout(() => document.addEventListener('mousedown', off, true), 0)
  m.onclick = (e) => {
    const b = e.target.closest('button')
    if (!b || b.disabled) return
    m.remove()
    const act = b.dataset.a
    if (act === 'pick') return svReplaceModal(n, x)
    if (act === 'ai') return svAssetBatchModal([x.id])
    if (act === 'jump') { svClose(); return focusNode(x.linkedNodeId) }
    if (act === 'clear') return svAssetsPatch(n, (a) => { const y = svAll(a).find((z) => z.id === x.id); if (y) y.linkedNodeId = null })
    if (act === 'del') {
      if (!confirm(window.popT('workflow:deleteAssetConfirm',{name:x.name,role:SV_ROLE[x.role][1]}))) return
      return svAssetsPatch(n, (a) => { const k = SV_ROLE[x.role][0]; a[k] = a[k].filter((z) => z.id !== x.id) })
    }
  }
}
/*
 * 换图窗：默认「从当前画布选择」，另一页「本地上传」。
 * 选画布上现成的卡只改 linkedNodeId，服务端顺手把「新图 → 脚本卡」的边补上、
 * 旧图不再被别的资产引用就删掉它那条边（scriptCard.ts syncAssetEdges）。
 * 规格里还有「AI生成」「个人资产库」两页：前者我们在菜单上单列了一项，后者我们没有这个库。
 */
const SV_UP_MAX = 30 * 1024 * 1024
const SV_UP_TYPES = 'image/png,image/jpeg,image/webp,image/gif'
function svReplaceModal(n, x) {
  svPopClose()
  /* 候选：画布上有画面的图卡；视频、音频那几种不算 */
  const cands = G().nodes.filter((c) => {
    if (c.type !== 'image' && c.type !== 'upload') return false
    const p = picPath(c)
    return p && !isVidPath(p) && !isAudPath(p)
  })
  const mask = document.createElement('div')
  mask.className = 'sv-mask'
  mask.innerHTML = (("<div class=\"sv-modal sv-rp\"><div class=\"sv-mh\">" + (window.popH?window.popH("workflow:chooseImage"):"选择图片") + "<button aria-label=\"") + (window.popH?window.popH("workbench:close"):"关闭") + "\" style=\"border:0;background:none;color:#919191;font-size:20px;cursor:pointer\" onclick=\"svPopClose()\">×</button></div>") +
    ("<div class=\"sv-rp-tabs\"><button class=\"sv-rp-tab cur\" data-t=\"pick\">" + (window.popH?window.popH("workflow:chooseFromCanvas"):"从当前画布选择") + "</button><button class=\"sv-rp-tab\" data-t=\"upload\">本地上传</button></div>") +
    '<div class="sv-rp-bd"></div></div>'
  document.body.appendChild(mask)
  const bd = mask.querySelector('.sv-rp-bd')
  const pickHTML = () => cands.length
    ? '<div class="sv-rp-grid" data-testid="asset-replace-pick-grid">' + cands.map((c) => {
      const now = c.id === x.linkedNodeId
      const nm = c.name || specOf(c).label
      return '<button class="sv-rp-it" data-n="' + esc(c.id) + '"' + (now ? ' disabled' : '') + ' title="' + esc(nm) + '">' +
        '<div class="sv-rp-th"><img loading="lazy" src="' + esc(thumbSrc(picPath(c), 240)) + '" alt="">' + (now ? ("<div class=\"sv-rp-now\">" + (window.popH?window.popH("workflow:current"):"当前") + "</div>") : '') + '</div>' +
        '<div class="sv-rp-nm">' + esc(nm) + '</div></button>'
    }).join('') + '</div>'
    : ("<div class=\"sv-rp-empty\" data-testid=\"asset-replace-pick-empty\">" + (window.popH?window.popH("workflow:noCanvasImages"):"画布上还没有图片") + "</div>")
  const upHTML = ("<div class=\"sv-rp-up\"><div><b>" + (window.popH?window.popH("workflow:clickUpload"):"点击上传") + "</b>，或把图片拖进来</div><small>" + (window.popH?window.popH("workflow:uploadCreatesCard"):"会在画布上新建一张图片卡，并换成这张图") + "</small></div>")
  const show = (t) => {
    mask.querySelectorAll('.sv-rp-tab').forEach((b) => b.classList.toggle('cur', b.dataset.t === t))
    bd.innerHTML = t === 'pick' ? pickHTML() : upHTML
    if (t === 'upload') svUploadZone(bd.querySelector('.sv-rp-up'), n, x)
  }
  mask.querySelector('.sv-rp-tabs').onclick = (e) => { const b = e.target.closest('.sv-rp-tab'); if (b) show(b.dataset.t) }
  bd.onclick = (e) => {
    const b = e.target.closest('.sv-rp-it')
    if (!b || b.disabled) return
    const id = b.dataset.n
    svPopClose()
    svAssetsPatch(n, (a) => { const y = svAll(a).find((z) => z.id === x.id); if (y) y.linkedNodeId = id })
      .then((r) => { if (r) toast(window.popT('workflow:assetAppearanceSet',{name:x.name})) })
  }
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) svPopClose() })
  show('pick')
}
function svUploadZone(zone, n, x) {
  const inp = document.createElement('input')
  inp.type = 'file'
  inp.accept = SV_UP_TYPES
  inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) svUploadAssetImage(n, x, f) }
  zone.onclick = () => inp.click()
  zone.ondragover = (e) => { e.preventDefault(); zone.classList.add('over') }
  zone.ondragleave = () => zone.classList.remove('over')
  zone.ondrop = (e) => {
    e.preventDefault()
    zone.classList.remove('over')
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
    if (f) svUploadAssetImage(n, x, f)
  }
}
async function svUploadAssetImage(n, x, f) {
  if (SV_UP_TYPES.split(',').indexOf(f.type) < 0) return toast(((window.popT?window.popT("workflow:imageFileRequired"):"请选择图片文件")), true)
  if (f.size > SV_UP_MAX) return toast(((window.popT?window.popT("workflow:imageSizeLimit"):"图片不能超过 30MB")), true)
  svPopClose()
  try {
    const up = await uploadBytes(f)
    const r = await post('/films/' + filmId + '/nodes/' + n.id + '/script-asset-image', { assetId: x.id, path: up.path })
    if (r && r.graph) data.graph = r.graph
    svPaint(); renderCanvas()
    toast(window.popT('workflow:assetAppearanceSet',{name:x.name}))
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}
window.svDrawer = (assetId) => {
  const n = svNode()
  const x = svAsset(n, assetId)
  if (!x) return
  svPopClose()
  const pic = svPic(x)
  const d = document.createElement('div')
  d.className = 'sv-drawer'
  d.innerHTML = ("<div class=\"sv-mh\">" + (window.popH?window.popH("workbench:edit"):"编辑")) + SV_ROLE[x.role][1] + ("<button aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\" style=\"border:0;background:none;color:#919191;font-size:22px;cursor:pointer\" onclick=\"svPopClose()\">×</button></div>") +
    '<div class="sv-mb"><label>' + SV_ROLE[x.role][1] + ((window.popH?window.popH("workflow:appearance"):"形象") + "</label><div class=\"sv-big\">") + (pic ? '<img src="' + pic.replace('?w=512', '?w=1024') + '">' : '＋ ' + window.popH('workflow:generateOrUploadAsset',{role:SV_ROLE[x.role][1]})) + '</div>' +
    '<label>' + SV_ROLE[x.role][1] + ((window.popH?window.popH("workbench:name"):"名称") + "</label><input class=\"sv-dn\" value=\"") + esc(x.name) + '">' +
    '<label>' + SV_ROLE[x.role][1] + ((window.popH?window.popH("workflow:description"):"描述") + "</label><textarea class=\"sv-dd\">") + esc(x.description) + '</textarea></div>'
  document.body.appendChild(d)
  d.querySelector('.sv-big').onclick = () => svAssetMenu(d.querySelector('.sv-big'), x.id)
  const save = () => svAssetsPatch(n, (a) => {
    const y = svAll(a).find((z) => z.id === x.id)
    if (y) { y.name = d.querySelector('.sv-dn').value.trim() || y.name; y.description = d.querySelector('.sv-dd').value }
  })
  d.querySelector('.sv-dn').addEventListener('change', save)
  d.querySelector('.sv-dd').addEventListener('change', save)
}

/* 模型下拉：选项一律来自 /api/node-specs 的清单（不写死），默认跟影片设置 */
function svImageModelSelect(cls) {
  const list = (specs && specs.imageModels) || []
  const cur = (data.film && data.film.imageModel) || specs.imageModelDefault || (list[0] && list[0].id)
  return '<select class="' + cls + '">' + list.map((m) => '<option value="' + esc(m.id) + '"' + (m.id === cur ? ' selected' : '') + '>' + esc(m.label || m.id) + '</option>').join('') + '</select>'
}
function svRatioSelect(cls, def) {
  const opts = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '2:1']
  return '<select class="' + cls + '">' + opts.map((o) => '<option' + (o === def ? ' selected' : '') + '>' + o + '</option>').join('') + '</select>'
}

/* 一键生成所有资产：列没图的，每条可改描述（描述就是出图提示词）；「生成(N)」本身就是下单 */
window.svAssetBatchModal = (only) => {
  const n = svNode()
  const all = svAll(svAssets(n))
  const list = only ? all.filter((x) => only.includes(x.id)) : all.filter((x) => !svPic(x))
  svPopClose()
  const mask = document.createElement('div')
  mask.className = 'sv-mask'
  const sec = (role) => {
    const xs = list.filter((x) => x.role === role)
    return xs.length ? '<div class="sv-sec">' + SV_ROLE[role][1] + ' (' + xs.length + ')</div>' + xs.map((x) =>
      '<div class="sv-it"><input type="checkbox" data-a="' + esc(x.id) + '" checked><div class="sv-ib"><div class="sv-in">' + esc(x.name) +
      '<em>' + SV_ROLE[role][1] + '</em></div><textarea data-d="' + esc(x.id) + '">' + esc(x.description) + '</textarea></div></div>').join('') : ''
  }
  mask.innerHTML = ("<div class=\"sv-modal\"><div class=\"sv-mh\">" + (window.popH?window.popH("workflow:generateAllAssets"):"一键生成所有资产") + "<button style=\"border:0;background:none;color:#919191;font-size:20px;cursor:pointer\" onclick=\"svPopClose()\">×</button></div>") +
    '<div class="sv-mb">' + (list.length ? sec('character') + sec('scene') + sec('prop')
      : '<div class="sv-hint">资产都有图了（' + all.length + ' 个）。要重画请到画布上操作</div>') + '</div>' +
    '<div class="sv-mf"><label><input type="checkbox" class="sv-all" checked> <span class="sv-cnt"></span></label>' +
    svImageModelSelect('sv-m') + svRatioSelect('sv-r', '16:9') + '<span class="sv-sp"></span><span class="sv-pts"></span>' +
    '<button class="sv-go">生成(0)</button></div></div>'
  document.body.appendChild(mask)
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) svPopClose() })
  const picked = () => [].slice.call(mask.querySelectorAll('.sv-mb input[type=checkbox]:checked')).map((x) => x.dataset.a)
  const quote = async () => {
    const ids = picked()
    mask.querySelector('.sv-cnt').textContent = '已选 ' + ids.length + '/' + list.length
    const go = mask.querySelector('.sv-go')
    go.textContent = '生成(' + ids.length + ')'
    go.disabled = !ids.length
    const pts = mask.querySelector('.sv-pts')
    pts.textContent = ''
    if (!ids.length) return
    try {
      const model = mask.querySelector('.sv-m').value
      const q = await post('/quote/nodes', { film: filmId, asks: ids.map((id) => ({ type: 'image', model, params: { aspectRatio: mask.querySelector('.sv-r').value } })) })
      const sum = (q.quotes || []).reduce((s, x) => (s === null || x.points == null ? null : s + x.points), 0)
      pts.textContent = sum === null ? '⚡ ?' : '⚡ ' + Math.round(sum)
    } catch (err) { pts.textContent = '⚡ ?' }
  }
  mask.querySelector('.sv-all').onchange = (e) => { mask.querySelectorAll('.sv-mb input[type=checkbox]').forEach((x) => { x.checked = e.target.checked }); quote() }
  mask.querySelector('.sv-mb').addEventListener('change', (e) => { if (e.target.type === 'checkbox') quote() })
  mask.querySelector('.sv-m').onchange = quote
  mask.querySelector('.sv-r').onchange = quote
  quote()
  mask.querySelector('.sv-go').onclick = async (e) => {
    const ids = picked()
    if (!ids.length) return
    if (me && !me.canSpend) return topUp(me.reason)
    e.target.disabled = true
    e.target.textContent = ((window.popT?window.popT("workflow:submitting"):"提交中..."))
    // 先把弹窗里改过的描述存回卡上：描述就是这一发的提示词
    const edits = {}
    mask.querySelectorAll('textarea[data-d]').forEach((t) => { edits[t.dataset.d] = t.value })
    await svAssetsPatch(n, (a) => { svAll(a).forEach((y) => { if (edits[y.id] !== undefined) y.description = edits[y.id] }) })
    try {
      const r = await post('/films/' + filmId + '/nodes/' + n.id + '/script-assets', {
        assetIds: ids, run: true, params: { model: mask.querySelector('.sv-m').value, aspectRatio: mask.querySelector('.sv-r').value },
      })
      if (r && r.graph) data.graph = r.graph
      svPopClose(); svPaint(); renderCanvas()
      toast('开始生成 ' + ids.length + ' 个资产，出图后自动出现在这里')
      load()
    } catch (err) {
      svPopClose()
      if (err.needTopUp) return topUp(err.message)
      toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true)
      load()
    }
  }
}

/* ---------------------------------------------------------------- 批量生成分镜 / 批量生视频 */
function svShotList(rows, pick, extra) {
  return rows.map((r) => '<div class="sv-it"><input type="checkbox" data-r="' + esc(r.id) + '" checked><div class="sv-ib">' +
    ("<div class=\"sv-in\">" + (window.popH?window.popH("workflow:shot"):"镜头")) + r.shotNumber + '</div><div class="sv-line1">' + esc(pick(r)) + '</div></div>' + (extra ? extra(r) : '') +
    ("<button class=\"sv-det\" onclick=\"var l=this.parentNode.querySelector('.sv-line1');l.classList.toggle('open');this.textContent=l.classList.contains('open')?'收起':'详情'\">" + (window.popH?window.popH("workflow:details"):"详情") + "</button></div>")).join('')
}
function svBatchWire(mask, total, go, quoteFn) {
  const picked = () => [].slice.call(mask.querySelectorAll('.sv-mb input[type=checkbox]:checked')).map((x) => x.dataset.r)
  const sync = () => {
    const ids = picked()
    mask.querySelector('.sv-cnt').textContent = '已选 ' + ids.length + '/' + total
    mask.querySelector('.sv-go').disabled = !ids.length
    mask.querySelector('.sv-go').textContent = go + ' (' + ids.length + ')'
    if (quoteFn) quoteFn(ids)
  }
  mask.querySelector('.sv-all').onchange = (e) => { mask.querySelectorAll('.sv-mb input[type=checkbox]').forEach((x) => { x.checked = e.target.checked }); sync() }
  mask.querySelector('.sv-mb').addEventListener('change', (e) => { if (e.target.type === 'checkbox') sync() })
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) svPopClose() })
  sync()
  return picked
}
async function svAfterGroup(r, what) {
  if (r && r.graph) data.graph = r.graph
  svPopClose(); svClose(); renderCanvas()
  const g = r && nodeById(r.groupId)
  if (g) { selN = new Set([g.id]); markSel(); focusNode(g.id) }
  toast(what + ((window.popT?window.popT("workflow:groupReady"):"已创建。选中这个组，在组的工具条上按「整组执行」开始生成")))
}
function svBoardModal(n) {
  const rows = svRows(n)
  svPopClose()
  const mask = document.createElement('div')
  mask.className = 'sv-mask'
  mask.innerHTML = ("<div class=\"sv-modal\"><div class=\"sv-mh\">" + (window.popH?window.popH("workflow:batchStoryboardImages"):"分镜批量生图") + "<button style=\"border:0;background:none;color:#919191;font-size:20px;cursor:pointer\" onclick=\"svPopClose()\">×</button></div>") +
    ("<div class=\"sv-mb\"><div class=\"sv-hint\">" + (window.popH?window.popH("workflow:batchStoryboardImagesHelp"):"优先拿已生成的角色、场景、道具图当参考，画面更贴近分镜") + "</div>") +
    svShotList(rows, (r) => r.imageGenerationPrompt || '（空）') + '</div>' +
    '<div class="sv-mf"><label><input type="checkbox" class="sv-all" checked> <span class="sv-cnt"></span></label>' +
    svImageModelSelect('sv-m') + svRatioSelect('sv-r', (data.film && data.film.aspectRatio) || '16:9') + '<span class="sv-sp"></span>' +
    ("<button class=\"sv-go\" title=\"建好组后，在画布上整组跑\">" + (window.popH?window.popH("workflow:createGeneratorGroup"):"创建生成器组") + "</button></div></div>")
  document.body.appendChild(mask)
  const picked = svBatchWire(mask, rows.length, '创建生成器组')
  mask.querySelector('.sv-go').onclick = async (e) => {
    e.target.disabled = true
    try {
      const r = await post('/films/' + filmId + '/nodes/' + n.id + '/script-storyboard', {
        rowIds: picked(), params: { model: mask.querySelector('.sv-m').value, aspectRatio: mask.querySelector('.sv-r').value },
      })
      svAfterGroup(r, '分镜图生成器组')
    } catch (err) { e.target.disabled = false; toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  }
}
function svVideoModal(n) {
  const rows = svRows(n)
  const list = (specs && specs.videoModels) || []
  const cur = (data.film && data.film.draftVideoModel) || (list[0] && list[0].id)
  svPopClose()
  const mask = document.createElement('div')
  mask.className = 'sv-mask'
  mask.innerHTML = ("<div class=\"sv-modal\"><div class=\"sv-mh\">" + (window.popH?window.popH("workflow:batchVideos"):"批量生视频") + "<button style=\"border:0;background:none;color:#919191;font-size:20px;cursor:pointer\" onclick=\"svPopClose()\">×</button></div>") +
    ("<div class=\"sv-mb\"><div class=\"sv-hint\">" + (window.popH?window.popH("workflow:batchVideosHelp"):"优先拿已生成的角色、场景、道具图当参考，视频更贴近分镜") + "</div>") +
    ("<div class=\"sv-hint\" style=\"background:none;padding:0 2px;color:#919191\">" + (window.popH?window.popH("workflow:videoBatchDurationHelp"):"默认带音频，音质随视频档位。这里改的时长只用于这一次，不写回脚本表。") + "</div>") +
    svShotList(rows, (r) => r.videoMotionPrompt || '（空）', (r) => '<input class="sv-dur" type="number" min="1" max="15" data-dur="' + esc(r.id) + '" value="' + esc(r.durationSeconds) + ("\" title=\"" + (window.popH?window.popH("workbench:seconds"):"秒") + "\">")) + '</div>' +
    '<div class="sv-mf"><label><input type="checkbox" class="sv-all" checked> <span class="sv-cnt"></span></label>' +
    '<select class="sv-m">' + list.map((m) => '<option value="' + esc(m.id) + '"' + (m.id === cur ? ' selected' : '') + '>' + esc(m.label || m.id) + '</option>').join('') + '</select>' +
    '<select class="sv-res"><option>720P</option><option>1080P</option><option>480P</option></select><span class="sv-sp"></span>' +
    ("<button class=\"sv-go\" title=\"建好组后，在画布上整组跑\">" + (window.popH?window.popH("workflow:createVideoGeneratorGroup"):"创建视频生成器组") + "</button></div></div>")
  document.body.appendChild(mask)
  const picked = svBatchWire(mask, rows.length, '创建视频生成器组')
  mask.querySelector('.sv-go').onclick = async (e) => {
    e.target.disabled = true
    const durations = {}
    mask.querySelectorAll('[data-dur]').forEach((x) => { durations[x.dataset.dur] = Number(x.value) })
    try {
      const r = await post('/films/' + filmId + '/nodes/' + n.id + '/script-videos', {
        rowIds: picked(), durations, params: { model: mask.querySelector('.sv-m').value, resolution: mask.querySelector('.sv-res').value },
      })
      svAfterGroup(r, '视频生成器组')
    } catch (err) { e.target.disabled = false; toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  }
}

/* 浮条 ⬇：镜头表导 CSV（同 sbCsv 的写法，列同编辑器那十列） */
function scv2Csv(n) {
  const rows = svRows(n)
  if (!rows.length) return toast(((window.popT?window.popT("workflow:noShots"):"还没有镜头")), true)
  const q = (v) => { const s = String(v == null ? '' : v); return /[,"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
  const talk = (r) => (r.dialogueLines || []).map((l) => l.kind === 'voiceover' ? '[旁白]' + l.text : ((svAsset(n, l.characterRef) || {}).name ? svAsset(n, l.characterRef).name + '：' : '') + l.text).join(' / ')
  const cols = [['镜号', (r) => r.shotNumber], ['时长', (r) => r.durationSeconds], ['画面描述', (r) => r.plotDescription], ['景别', (r) => r.shotSize],
    ['光影氛围', (r) => r.lightingAndAtmosphere], ['对白·旁白', talk], ['音效', (r) => r.audioEffects], ['运镜', (r) => (r.cinematics || {}).cameraMovement],
    ['分镜提示词', (r) => r.imageGenerationPrompt], ['视频运动提示词', (r) => r.videoMotionPrompt]]
  const csv = '﻿' + [cols.map((c) => q(c[0])).join(',')].concat(rows.map((r) => cols.map((c) => q(c[1](r))).join(','))).join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
  const a = document.createElement('a')
  a.href = url
  a.download = String(n.name || '脚本').replace(/[\\\/:*?"<>|]/g, '_') + '.csv'
  a.click()
  URL.revokeObjectURL(url)
  toast('导出了 ' + rows.length + ' 镜')
}

/* 画布数据刷新之后，开着的编辑器跟着重画（资产出图、合成完成都靠轮询回来） */
setInterval(() => {
  if (!sv.id || document.querySelector('.sv-pop,.sv-mask,.sv-drawer,.sv-menu')) return
  const box = document.getElementById('sv2')
  if (box && box.classList.contains('on') && !box.contains(document.activeElement)) svPaint()
}, 3000)
`
