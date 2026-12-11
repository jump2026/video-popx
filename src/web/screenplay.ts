/**
 * 剧本创作的前端。
 *
 * 服务端在 src/domain/screenplay*.ts 和 server.ts 的「剧本创作那一族」。
 *
 * 管六样东西：
 *  1. 输入行左下的模式钮 + 菜单（自由创作 / 剧本创作 › 原创剧本 · 故事改编）
 *  2. 两支的空态、芯片（剧本设定器 / 上传剧本 / 改编设定 / 划选）、剧本设定器弹窗、改编设定浮层
 *  3. 检查点表单（ask_human 的分页表单，占输入框的位置）、按集计费卡、交接卡、文件卡
 *  4. 画布上的剧本节点卡面 + 浮条
 *  5. 编辑器（整屏，挂在 #v-canvas 里：停靠态自动让出右栏，浮窗态对话面板浮在它上面 ——
 *     划词改稿时对话面板就浮在编辑器上）
 *  6. 划词改稿 + 修改审阅
 *
 * 单独一个文件的理由同 scriptv2.ts。**整个文件是两个 String.raw 模板串**，
 * 里面（含注释）一个反引号、一个美元花括号都不能有。JS 全局名一律 scp 前缀、类名 scp- 前缀
 * （sp 前缀不能用：canvas.ts 的 nodeBody 里有局部变量 sp，撞名时不报错、只串味）。
 *
 * 导演分镜那一格不在模式菜单里：09-23 用户拍板导演走 Skill 下拉 + 画布上的卡面，不做成模式。
 * 「选择剧本模型」那颗 09-30 起画了（见 scpModelPopHtml）；
 * 10-08 起里面列的是后台助手那一批，和自由创作「让谁跑」同一份。
 */

export const SCREENPLAY_CSS = String.raw`
  /* ---------------------------------------------------------- 模式钮与菜单
     2026-09-27 重做，原因是用户反馈「选不中」：
     原来二级挂在「剧本创作」那一行正下方（top:-4px），靠 CSS :hover 撑着 —— 鼠标往右下斜着去点「故事改编」，
     一出那一行的下沿二级就收了。现在二级是**整张一级菜单的 right-start**（顶端对齐），
     「故事改编」和「剧本创作」在同一高度，鼠标横着过去；开合是 JS 状态：移进「剧本创作」开、
     移进别的行关、移出整块关、点这一行切换；两张之间 2px 的缝用二级的 ::before（左移 4、宽 4）补上。
     一级：160 宽、内边距 6、行 36 高 r10 px8、左边 26 宽的对勾列（勾 18）；二级：对勾在右。悬停 white/.08。 */
  #agt .scp-mb{width:auto;gap:1px;padding:0 4px 0 8px;border-radius:16px}
  #agt .scp-mb b{font-size:13px;font-weight:400;line-height:20px;white-space:nowrap;color:var(--cf7f7f7);
    max-width:104px;overflow:hidden;text-overflow:ellipsis}
  #agt .scp-mb svg{width:16px;height:16px;color:#919191;transition:transform .15s cubic-bezier(.4,0,.2,1)}
  #agt .scp-mb.scp-mbon{border-radius:8px;background:#ffffff1f}
  #agt .scp-mb.scp-mbon svg{transform:rotate(180deg)}
  #agt .scp-mm{position:absolute;width:160px;padding:6px;box-sizing:border-box;display:none;
    border-radius:16px;background:#242424;border:1px solid #353535;
    box-shadow:0 16px 24px -8px #0000000f,0 4px 8px -4px #0000000a,0 1px 1px #00000005;z-index:40}
  #agt .scp-mm.on{display:block}
  /* 「选择剧本模型」：钮同模式钮一族（名字过长截断）；浮层量的数 —— 宽 370、最高 384、内距 16、r16、.5px 白 12% 边；
     标题「选择模型」16/500、下距 16；行 min-h 58、r10、p8、gap 12；40 方图标格 r12 底白 6%；名字 14/500/22，说明 12/18 灰；行距 2 */
  /* 名字截断：剧本模式下两颗钮都截，不截会把发送键挤出抽屉 */
  #agt .scp-mdb b{max-width:84px;overflow:hidden;text-overflow:ellipsis}
  /* 导演分镜那一栏只剩四颗、模式名也短，整名露出来（「Doubao Seed Evolving ⌄」约 150 宽），不截 */
  #agt .scp-mdb.wide b{max-width:150px}
  #agt .scp-mdp{position:absolute;width:370px;max-width:calc(100% - 8px);max-height:384px;padding:16px;box-sizing:border-box;display:none;
    flex-direction:column;border-radius:16px;background:#242424;border:.5px solid #ffffff1f;
    box-shadow:0 16px 24px -8px #0000000f,0 4px 8px -4px #0000000a,0 1px 1px #00000005;z-index:40}
  #agt .scp-mdp.on{display:flex}
  #agt .scp-mdh{margin-bottom:16px;font-size:16px;font-weight:500;line-height:1;color:var(--cf7f7f7)}
  #agt .scp-mdi{display:flex;align-items:center;gap:12px;min-height:58px;width:100%;padding:8px;box-sizing:border-box;border:0;
    border-radius:10px;background:none;text-align:left;cursor:pointer;transition:background-color .2s}
  #agt .scp-mdi+.scp-mdi{margin-top:2px}
  #agt .scp-mdi:hover{background:#ffffff14}
  #agt .scp-mdic{display:flex;align-items:center;justify-content:center;width:40px;height:40px;flex:none;border-radius:12px;
    background:#ffffff0f;color:var(--cf7f7f7);font-size:15px;font-weight:600}
  #agt .scp-mdt{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
  #agt .scp-mdn{display:flex;align-items:center;gap:6px}
  #agt .scp-mdn b{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:500;line-height:22px;color:var(--cf7f7f7)}
  /* 10-08 起一行就是一位助手：名字后面跟「让谁跑」那排标记（标签 / 认证宝石），样式直接用那边的 .a-who-marks */
  #agt .scp-mdn .a-who-marks{margin-left:0;flex:none}
  #agt .scp-mdi:disabled{opacity:.46;cursor:not-allowed}
  #agt .scp-mdi:disabled:hover{background:none}
  #agt .scp-mdck{display:flex;width:16px;height:16px;flex:none;margin-left:auto;color:var(--cf7f7f7)}
  #agt .scp-mdck svg{width:16px;height:16px}
  #agt .scp-mdd{font-size:12px;line-height:18px;color:#919191}
  #agt .scp-mi{position:relative;display:flex;align-items:center;height:36px;padding:0 8px;
    box-sizing:border-box;border-radius:10px;color:var(--cf7f7f7);font-size:13px;line-height:20px;cursor:pointer;user-select:none;
    transition:background-color .15s cubic-bezier(.4,0,.2,1)}
  #agt .scp-mi:hover,#agt .scp-mi.scp-open{background:#ffffff14}
  #agt .scp-ck{width:26px;flex:none;display:flex;align-items:center}
  #agt .scp-ck svg{width:18px;height:18px}
  #agt .scp-ml{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #agt .scp-ar{flex:none;display:flex;padding-left:8px;color:var(--cf7f7f7)}
  #agt .scp-ar svg{width:18px;height:18px}
  #agt .scp-sub{position:absolute;left:100%;top:0;margin-left:2px;width:160px;padding:6px;box-sizing:border-box;display:none;
    border-radius:16px;background:#242424;border:1px solid #353535;
    box-shadow:0 16px 24px -8px #0000000f,0 4px 8px -4px #0000000a,0 1px 1px #00000005}
  #agt .scp-sub.scp-flip{left:auto;right:100%;margin-left:0;margin-right:2px}
  #agt .scp-sub::before,#agt .scp-sub::after{content:'';position:absolute;top:0;bottom:0;width:4px}
  #agt .scp-sub::before{left:-5px}
  #agt .scp-sub::after{right:-5px}
  #agt .scp-mm.scp-subon .scp-sub{display:block}
  #agt .scp-sub .scp-ck{width:auto;margin-left:8px}

  /* ---------------------------------------------------------- 输入框顶上的芯片（长在输入框第一行） */
  #agt .scp-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 6px}
  #agt .scp-chips:empty{display:none}
  #agt .scp-chip{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border-radius:8px;
    background:#ffffff14;color:#d9d9d9;font-size:12px;cursor:pointer;max-width:280px;user-select:none}
  #agt .scp-chip:hover{background:#ffffff1f}
  #agt .scp-chip svg{width:12px;height:12px;flex:none}
  #agt .scp-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #agt .scp-x{display:flex;margin-left:2px;color:#919191}
  #agt .scp-x:hover{color:#f7f7f7}
  #agt .scp-busy{opacity:.6;cursor:default}

  /* ---------------------------------------------------------- 改编设定浮层（280×206） */
  #agt .scp-ap{position:absolute;right:8px;width:280px;padding:12px;box-sizing:border-box;display:none;
    border-radius:16px;background:#242424;border:1px solid #ffffff14;box-shadow:0 8px 24px #0006;z-index:40}
  #agt .scp-ap.on{display:block}
  #agt .scp-aph{margin:0 0 10px;font-size:13px;font-weight:500;color:#f7f7f7}
  #agt .scp-dirs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}
  #agt .scp-dir{height:32px;border:.5px solid #ffffff26;border-radius:6px;background:none;color:#d9d9d9;font-size:13px;cursor:pointer}
  #agt .scp-dir:hover{background:#ffffff0a}
  #agt .scp-dir.on{border-color:#5ddcff;color:#5ddcff;background:#5ddcff14}
  #agt .scp-eprow{display:flex;align-items:center;gap:10px}
  #agt .scp-eprow input[type=range]{flex:1;min-width:0;accent-color:#5ddcff}
  #agt .scp-epn{display:flex;align-items:center;gap:4px;height:32px;padding:0 8px;border-radius:6px;background:#ffffff0f;font-size:13px;color:#919191}
  #agt .scp-epn input{width:34px;border:0;background:none;color:#f7f7f7;font:inherit;text-align:center;outline:none}

  /* ---------------------------------------------------------- 空态（原创：从爆款题材开始；自由创作底下两行入口） */
  #agt .scp-empty{margin-top:auto;margin-bottom:auto;display:flex;flex-direction:column;align-items:center;padding:0 4px}
  #agt .scp-eico{display:flex;width:36px;height:36px;color:#5ddcff;margin-bottom:12px}
  #agt .scp-eico svg{width:36px;height:36px}
  #agt .scp-et{font-size:16px;font-weight:600;color:#f7f7f7;margin-bottom:16px}
  #agt .scp-hots{display:grid;grid-template-columns:1fr 1fr;grid-auto-flow:column;grid-template-rows:repeat(4,38px);gap:4px;width:100%}
  #agt .scp-hot{display:flex;align-items:center;gap:6px;height:38px;padding:0 10px;border:.5px solid #ffffff1f;border-radius:6px;
    background:none;color:#f7f7f7;font-size:13px;cursor:pointer;text-align:left;min-width:0;white-space:nowrap;overflow:hidden}
  #agt .scp-hot:hover{background:#ffffff0f}
  #agt .scp-hot i{font-style:normal;color:#6b6b6b;font-size:12px}
  #agt .scp-entries{display:flex;flex-direction:column;gap:2px;margin-top:4px}
  #agt .scp-entry{display:flex;align-items:center;gap:8px;height:36px;padding:0 12px;border:0;border-radius:8px;background:none;
    color:#d9d9d9;font-size:13px;cursor:pointer;text-align:left}
  #agt .scp-entry:hover{background:#ffffff0f}
  #agt .scp-entry svg{width:16px;height:16px;flex:none;color:#919191}
  #agt .scp-entry em{margin-left:auto;font-style:normal;color:#6b6b6b}

  /* ---------------------------------------------------------- 检查点表单（占输入框的位置，1/N 分页） */
  #agt .a-foot.scp-asking .a-inwrap{display:none}
  #agt .scp-form{border:1px solid var(--c363636);border-radius:16px;background:var(--c1a1a1a);padding:14px 10px 10px 10px;box-sizing:border-box}
  #agt .scp-fh{display:flex;align-items:flex-start;gap:8px;padding:0 4px 10px 6px}
  #agt .scp-fq{flex:1;font-size:13px;font-weight:500;color:#f7f7f7;line-height:20px}
  #agt .scp-pg{display:flex;align-items:center;gap:2px;font-size:13px;color:#d9d9d9;flex:none}
  #agt .scp-pg button{width:20px;height:20px;border:0;background:none;color:#d9d9d9;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
  #agt .scp-pg button svg{width:12px;height:12px}
  #agt .scp-pg button:disabled{opacity:.3;cursor:default}
  #agt .scp-opts{display:flex;flex-direction:column;gap:2px;max-height:260px;overflow:auto}
  #agt .scp-opt{display:flex;align-items:center;gap:10px;min-height:36px;padding:6px 8px;border:1px solid transparent;border-radius:8px;
    background:none;color:#f7f7f7;font-size:13px;line-height:20px;text-align:left;cursor:pointer;box-sizing:border-box;width:100%}
  #agt .scp-opt:hover{background:#ffffff0a}
  #agt .scp-opt.on{background:#ffffff14;border-color:#ffffff1f}
  #agt .scp-on{flex:none;width:16px;height:16px;border-radius:4px;background:#ffffff14;color:#919191;font-style:normal;font-size:11px;
    display:flex;align-items:center;justify-content:center}
  #agt .scp-opt.on .scp-on{background:#f7f7f7;color:#141414}
  #agt .scp-on.scp-ck{background:none;border:1px solid #525252;box-sizing:border-box}
  #agt .scp-opt.on .scp-on.scp-ck{background:#f7f7f7;border-color:transparent;color:#141414}
  #agt .scp-opt input{flex:1;min-width:0;border:0;background:none;color:#f7f7f7;font:inherit;font-size:13px;outline:none;padding:0}
  #agt .scp-opt input::placeholder{color:#6b6b6b}
  #agt .scp-ff{display:flex;justify-content:flex-end;align-items:center;gap:8px;margin-top:8px}
  #agt .scp-ign,#agt .scp-go{height:32px;padding:0 12px;border:0;border-radius:10px;font-size:13px;cursor:pointer}
  #agt .scp-ign{background:none;color:#d9d9d9}
  #agt .scp-ign:hover{background:#ffffff0f}
  #agt .scp-go{background:#f7f7f7;color:#141414;font-weight:500}
  #agt .scp-go:disabled{opacity:.4;cursor:default}
  #agt .scp-askl{display:flex;align-items:center;gap:6px;font-size:13px;color:#d9d9d9;margin:6px 0}
  #agt .scp-askl svg{width:14px;height:14px}

  /* ---------------------------------------------------------- 按集计费卡（374×160） */
  #agt .scp-bill{border:1px solid #ffffff14;border-radius:14px;background:#262626;padding:14px 14px 12px;box-sizing:border-box;margin:8px 0}
  #agt .scp-bt{font-size:14px;font-weight:500;color:#f7f7f7;line-height:22px}
  #agt .scp-bt s,#agt .scp-bgo s{color:#919191}
  #agt .scp-bn{margin-top:6px;font-size:13px;line-height:22px;color:#a8a8a8}
  #agt .scp-bauto{display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12px;color:#a8a8a8;cursor:pointer;width:max-content}
  #agt .scp-bf{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}
  #agt .scp-bno,#agt .scp-bgo{height:32px;padding:0 14px;border:0;border-radius:8px;font-size:13px;cursor:pointer}
  #agt .scp-bno{background:#ffffff14;color:#f7f7f7}
  #agt .scp-bgo{background:#f7f7f7;color:#141414;font-weight:500}
  #agt .scp-bdone{margin-top:8px;font-size:12px;color:#919191}
  #agt .scp-bill.scp-blk{margin:0;border-radius:16px;padding:12px;min-height:160px;display:flex;flex-direction:column;justify-content:space-between}
  #agt .scp-brv{color:#d9d9d9;text-decoration:underline;text-underline-offset:2px;cursor:pointer}
  #agt .scp-bf2{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px}
  #agt .scp-bf2 .scp-bauto{margin-top:0}
  #agt .scp-bfb{display:flex;gap:8px;flex-shrink:0}
  #agt .scp-bpt{font-style:normal;opacity:.4;margin-left:2px}

  /* ---------------------------------------------------------- 交接卡 */
  #agt .scp-ho{border:1px solid #ffffff14;border-radius:14px;background:#262626;padding:14px;margin:8px 0}
  /* 占住输入框位置那两张（交接 / 切换关联对话）：r16、内距 12；标题 14/500/25，说明 13/23 白 60% */
  #agt .scp-ho.scp-blk{margin:0;border-radius:16px;padding:12px}
  #agt .scp-hot1{display:block;font-size:14px;font-weight:500;line-height:25px;color:#f7f7f7}
  #agt .scp-hop{margin:4px 0 0;font-size:13px;line-height:23px;color:#ffffff99}
  #agt .scp-hof{display:flex;gap:12px;margin-top:12px}
  #agt .scp-hob,#agt .scp-hon{flex:1;height:32px;padding:0 10px;border-radius:8px;font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap}
  #agt .scp-hob:disabled,#agt .scp-hon:disabled{opacity:.4;cursor:not-allowed}
  #agt .scp-hob{border:0;background:#f7f7f7;color:#141414}
  #agt .scp-hon{border:1px solid #ffffff1f;background:#ffffff0f;color:#f7f7f7}
  #agt .scp-hon:hover{background:#ffffff1a}

  /* ---------------------------------------------------------- 文件卡（「创作文本已保存」+ 一张一份） */
  #agt .scp-fs{margin:6px 0 8px}
  #agt .scp-fsh{display:flex;align-items:center;gap:6px;font-size:13px;color:#a8a8a8;margin-bottom:6px}
  #agt .scp-fsh svg{width:14px;height:14px}
  #agt .scp-f{display:flex;align-items:center;gap:10px;width:100%;height:56px;padding:0 16px;margin-bottom:6px;box-sizing:border-box;
    border:1px solid #ffffff14;border-radius:12px;background:#ffffff0a;color:#f7f7f7;font-size:13px;text-align:left;cursor:pointer}
  #agt .scp-f:hover{background:#ffffff14}
  #agt .scp-f svg{width:18px;height:18px;flex:none;color:#5ddcff}
  #agt .scp-f span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  /* 历史对话里剧本会话那枚「剧本」小标（紫底紫字） */
  #agt .a-sptag{flex:none;margin-left:6px;padding:0 4px;border-radius:4px;background:#7b61ff33;color:#a99bff;font-size:11px;line-height:16px;font-style:normal}

  /* ---------------------------------------------------------- 剧本节点卡面（640×350）
     盒子是「内边距 24、头和正文隔 32」，不再一格一格写 margin：标题 / 日期 / 目录 / 预览四处的纵向位置
     都从这三个数推出来（日期中心 = 1+24+32+12+9.5，第一条目录中心 = 头底 +32+4+15.6）。
     外框圆角 16、选中边 #ffffffe5 只属于剧本卡（别的卡是 12 / #a8a8a8），所以单写在 .node.t-screenplay 上 */
  .node.t-screenplay{border-radius:16px;background:#242424}
  .node.t-screenplay .n-in{border-radius:15px}
  .node.t-screenplay.sel{border-color:#ffffffe5}
  .scp-card{position:absolute;inset:0;display:flex;flex-direction:column;gap:32px;padding:24px;box-sizing:border-box;
    background:#242424;color:#f7f7f7;overflow:hidden}
  .scp-chd{flex:none;display:flex;flex-direction:column;align-items:center;gap:12px}
  /* 长片名折行，不截断（break-word）；左右各让 96 给「编辑」那颗 */
  .scp-ct{width:100%;box-sizing:border-box;padding:0 96px;text-align:center;font-size:24px;font-weight:600;line-height:32px;overflow-wrap:anywhere}
  .scp-cd{text-align:center;font-size:16px;line-height:19px;color:#ffffff4d}
  /* 72 宽 = 10 + 图标 16 + 2 + 字两侧各 4 夹「编辑」26 + 10；排在渐隐层后面，所以不被它盖灰 */
  .scp-ce{position:absolute;right:24px;top:24px;display:flex;align-items:center;justify-content:center;min-width:60px;height:32px;
    box-sizing:border-box;padding:0 10px;border:0;border-radius:8px;background:#ffffff0f;color:#f7f7f7;font-size:13px;line-height:20px;
    cursor:pointer;transition:background-color .15s}
  .scp-ce:hover{background:#ffffff14}
  .scp-ce svg{flex:none;width:16px;height:16px;margin-right:2px}
  .scp-ce span{padding:0 4px}
  .scp-cb{flex:1;min-height:0;display:flex;align-items:stretch}
  /* 目录这一栏自己会滚（挂 nowheel），预览那栏不滚 */
  .scp-ctoc{flex:none;width:92px;box-sizing:border-box;padding:4px 0 4px 12px;display:flex;flex-direction:column;gap:10px;
    overflow-x:hidden;overflow-y:auto;scrollbar-width:none;font-size:13px}
  .scp-ctoc::-webkit-scrollbar{display:none}
  .scp-cti{flex:none;display:flex;flex-direction:column;min-width:0}
  .scp-ctsub{display:flex;flex-direction:column;padding-left:12px;min-width:0}
  /* 顶层行高 2.4（13 → 31.2，加上间隔 10 正好是 41 一档），子层 2；没有文件的顶层只是个标题，点不了 */
  .scp-ctb{display:block;width:100%;padding:0;border:0;background:none;font:inherit;line-height:2.4;text-align:left;color:#f7f7f7;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;transition:color .15s}
  .scp-ctb:hover,.scp-ctb.scp-cur{color:#5ddcff}
  .scp-ctsub .scp-ctb{line-height:2;color:#919191}
  .scp-ctsub .scp-ctb:hover{color:#f7f7f7}
  .scp-ctsub .scp-ctb.scp-cur{color:#5ddcff}
  .scp-ctb.scp-ctn,.scp-ctb.scp-ctn:hover{cursor:default;color:#f7f7f7}
  .scp-ctsub .scp-ctb.scp-ctn{color:#919191}
  .scp-cdv{flex:none;display:flex;padding:8px 12px}
  .scp-cdv i{width:1px;background:#ffffff14}
  .scp-cpv{flex:1;min-width:0;display:flex;flex-direction:column;gap:24px;padding:8px 16px;overflow:hidden}
  .scp-cpt{flex:none;font-size:18px;font-weight:500;line-height:1.5;color:#f7f7f7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .scp-cerr{color:#919191;font-size:14px;line-height:22px}
  /* 预览正文：按块排的 markdown（scpMdHtml） */
  /* 正文中文字体打头（数字和拉丁字母也跟着中文字体走），全局的 Inter 字宽不同，同一行会在不同的字上折 */
  .scp-cmd{flex:1;min-height:0;overflow:hidden;font-family:"PingFang SC","Noto Sans SC",system-ui,sans-serif;font-size:14px;line-height:1.6;
    color:#f7f7f7;overflow-wrap:anywhere}
  .scp-cmd>:first-child{margin-top:0}
  .scp-cmd h1,.scp-cmd h2,.scp-cmd h3,.scp-cmd h4{font-weight:500;color:#f7f7f7}
  .scp-cmd h1{margin:0 0 12px;font-size:18px;line-height:1.2}
  .scp-cmd h2{margin:32px 0 16px;font-size:16px;line-height:1.4}
  .scp-cmd h3{margin:24px 0 12px;padding:8px 12px;border-left:3px solid #05a3c5;border-radius:8px;background:#363636;font-size:14px;line-height:1.4}
  .scp-cmd h4{margin:24px 0 12px;font-size:14px;line-height:1.4;color:#a8a8a8}
  .scp-cmd p{margin:0 0 16px}
  .scp-cmd ul,.scp-cmd ol{margin:8px 0;padding-left:1.6em}
  .scp-cmd ul{list-style:disc}
  .scp-cmd ol{list-style:decimal}
  .scp-cmd li{margin:0 0 8px}
  .scp-cmd li:last-child{margin-bottom:0}
  .scp-cmd blockquote{margin:12px 0 16px;padding:12px 16px;border-radius:8px;background:#363636}
  .scp-cmd blockquote p{margin:0}
  .scp-cmd h1+blockquote{margin:12px 0 24px;padding:0 0 0 14px;border-left:2px solid #5ddbff;border-radius:0;background:none}
  .scp-cmd h1+blockquote b{color:#5ddbff}
  .scp-cmd b{font-weight:600}
  .scp-cmd s{opacity:.6}
  .scp-cmd hr{margin:32px 0;border:0;border-top:1px solid #363636}
  /* 正文区往下渐隐到卡底色：从卡顶 114.5 开始一直盖到底，目录和预览一起灰下去 */
  .scp-cfade{position:absolute;left:0;right:0;top:114.5px;bottom:0;pointer-events:none;background:linear-gradient(transparent,#242424)}
  /* 读文件 / 生成中的骨架：灰条 + 一道走光。读文件超过 200ms 才露出来，快的那次不闪 */
  .scp-sk{position:relative;display:block;height:12px;border-radius:4px;background:#ffffff0f;overflow:hidden}
  .scp-sk::after{content:'';position:absolute;inset:0;transform:translateX(-100%);
    background:linear-gradient(90deg,transparent,#ffffff0f 40%,#ffffff1f 50%,#ffffff0f 60%,transparent);animation:scpSkRun 1.5s ease-in-out infinite}
  @keyframes scpSkRun{to{transform:translateX(100%)}}
  @media (prefers-reduced-motion:reduce){.scp-sk::after{animation:none}}
  .scp-skl{display:flex;flex-direction:column}
  .scp-skl>div{display:flex;align-items:center;height:22px}
  .scp-skl.scp-late{animation:scpSkLate .2s step-end both}
  @keyframes scpSkLate{from{visibility:hidden}to{visibility:visible}}
  .scp-skt{display:grid;row-gap:10px;width:100%}
  .scp-skt>div,.scp-skt>div>div{display:grid;row-gap:4px}
  .scp-skt>div>div{padding-left:12px}
  .scp-cempty{flex:1;display:flex;align-items:center;justify-content:center;color:#919191;font-size:14px;line-height:22px}
  /* 浮条「生成角色图 ⌄」那张下拉（160×122）：三项 36、项间 2（4 + 36×3 + 2×2 + 4 + 边 2 = 122） */
  .scp-bm{position:fixed;z-index:1000;display:flex;flex-direction:column;gap:2px;width:160px;padding:4px;box-sizing:border-box;border-radius:12px;background:#242424;
    border:1px solid #ffffff14;box-shadow:0 8px 24px #0008}
  .scp-bmi{display:flex;align-items:center;gap:8px;width:100%;height:36px;flex:none;padding:0 10px;border:0;border-radius:8px;background:none;
    color:#f7f7f7;font-size:13px;cursor:pointer;text-align:left}
  .scp-bmi:hover{background:#ffffff14}

  /* ---------------------------------------------------------- 编辑器（标题「编辑器 - 片名」、正文栏 680、目录 168） */
  #scpe{position:absolute;inset:0;z-index:90;background:#0a0a0a;color:#f7f7f7;display:flex;flex-direction:column;font-size:13px}
  #scpe .scp-top{flex:none;height:52px;display:flex;align-items:center;padding:0 12px 0 24px;border-bottom:1px solid #ffffff1a;position:relative}
  #scpe .scp-tt{font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:28%}
  #scpe .scp-tools{position:absolute;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:2px}
  #scpe .scp-tb{position:relative;width:32px;height:32px;border:0;border-radius:8px;background:none;color:#d9d9d9;display:flex;
    align-items:center;justify-content:center;cursor:pointer;padding:0;font-size:15px;font-family:inherit}
  #scpe .scp-tb:hover{background:#ffffff14}
  #scpe .scp-tb svg{width:16px;height:16px}
  #scpe .scp-tb:disabled{opacity:.35;cursor:default;background:none}
  #scpe .scp-zoom{min-width:52px;height:32px;padding:0 4px;border:0;border-radius:8px;background:none;text-align:center;font-size:14px;
    color:#d9d9d9;cursor:pointer;font-family:inherit}
  #scpe .scp-zoom:hover{background:#ffffff14}
  #scpe .scp-sep{width:1px;height:20px;background:#ffffff26;margin:0 6px}
  #scpe .scp-close{margin-left:auto}
  #scpe .scp-hm{position:absolute;top:36px;left:0;width:120px;padding:4px;border-radius:10px;background:#242424;border:1px solid #ffffff14;
    box-shadow:0 8px 24px #0008;display:none;z-index:8}
  #scpe .scp-hm.on{display:block}
  #scpe .scp-hmi{display:block;width:100%;height:32px;padding:0 10px;border:0;border-radius:6px;background:none;color:#f7f7f7;text-align:left;cursor:pointer;font-size:13px}
  #scpe .scp-hmi:hover{background:#ffffff14}
  #scpe .scp-body{flex:1;min-height:0;position:relative;display:grid;
    grid-template-columns:minmax(216px,1fr) minmax(0,680px) minmax(24px,1fr);grid-template-rows:minmax(0,1fr)}
  #scpe .scp-scroll{grid-row:1;grid-column:2 / 4;min-height:0;overflow:auto}
  #scpe .scp-page{width:100%;max-width:680px;box-sizing:border-box;margin:0;padding:56px 0 240px;position:relative}
  #scpe .scp-ft{font-size:20px;font-weight:600;color:#f7f7f7;margin:0 0 32px;line-height:28px}
  #scpe .scp-doc{--z:var(--scpz,1);outline:none;font-size:calc(15px * var(--z));line-height:calc(28px * var(--z));color:rgb(168,168,168);
    caret-color:#f7f7f7;white-space:pre-wrap;word-break:break-word}
  #scpe .scp-doc:empty::before{content:'输入剧本正文…';color:#6b6b6b}
  #scpe .scp-h1{font-size:calc(23.25px * var(--z));font-weight:600;color:#f7f7f7;line-height:calc(34px * var(--z));margin:0 0 calc(20px * var(--z))}
  #scpe .scp-h2{font-size:calc(19px * var(--z));font-weight:600;color:#f7f7f7;line-height:calc(30px * var(--z));margin:calc(16px * var(--z)) 0 calc(10px * var(--z))}
  #scpe .scp-h3{font-size:calc(16.8px * var(--z));font-weight:600;color:#f7f7f7;line-height:calc(28px * var(--z));margin:calc(20px * var(--z)) 0 calc(8px * var(--z))}
  #scpe .scp-q{border-left:2px solid #ffffff33;padding-left:calc(14px * var(--z));margin:calc(8px * var(--z)) 0 calc(16px * var(--z))}
  #scpe .scp-sp{font-weight:600;color:#f7f7f7}
  #scpe .scp-hint{font-style:italic}
  #scpe .scp-li{padding-left:calc(18px * var(--z));position:relative}
  #scpe .scp-li::before{content:'•';position:absolute;left:calc(4px * var(--z))}
  #scpe .scp-bl{height:calc(14px * var(--z));line-height:calc(14px * var(--z));font-size:calc(10px * var(--z))}
  #scpe .scp-doc b,#scpe .scp-doc strong{color:#f7f7f7}
  #scpe .scp-toc{grid-row:1;grid-column:1;justify-self:end;align-self:center;margin-right:24px;width:168px;max-height:80%;
    overflow:auto;box-sizing:border-box;padding:12px 8px;border-radius:12px;background:#ffffff0d;position:relative;z-index:2}
  #scpe .scp-ti{display:block;width:100%;border:0;background:none;text-align:left;color:#f7f7f7;font-size:13px;line-height:20px;
    padding:10px 8px;cursor:pointer;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #scpe .scp-ti:hover{background:#ffffff0a}
  #scpe .scp-ti.scp-cur{color:#5ddcff}
  #scpe .scp-tsub{margin-left:12px}
  #scpe .scp-tsub .scp-ti{padding:4px 8px}
  #scpe .scp-toutl{margin:2px 0 4px 12px;border-left:1px solid #ffffff26;padding-left:4px}
  #scpe .scp-toutl .scp-ti{padding:2px 8px;font-size:12px;color:#a8a8a8}
  /* 本章大纲：1–3 级标题，每深一级多缩 8（故事大纲那份 h1 / h2 差 8，分集那份 h1 / h3 差 16）；
     滚到哪条亮哪条（离滚动区顶 40 以内的最后一条） */
  #scpe .scp-toutl .scp-tl2{padding-left:16px}
  #scpe .scp-toutl .scp-tl3{padding-left:24px}
  #scpe .scp-toutl .scp-ton{color:#5ddcff}
  #scpe .scp-note{position:absolute;top:10px;right:16px;z-index:5;display:none;align-items:center;gap:8px;height:36px;padding:0 6px 0 14px;
    border-radius:10px;background:#262626;border:1px solid #ffffff1a;box-shadow:0 6px 18px #0008;font-size:13px}
  #scpe .scp-note.on{display:flex}
  #scpe .scp-nb{height:26px;padding:0 10px;border:0;border-radius:6px;background:#ffffff14;color:#f7f7f7;font-size:12px;cursor:pointer}
  #scpe .scp-err{color:#ff8a8a;cursor:pointer;padding-right:14px}

  /* 修改审阅：删掉的字 rgba(251,115,115,.65) 带删除线，新增的字青色 */
  #scpe .scp-dbar{position:sticky;top:10px;z-index:4;display:flex;align-items:center;gap:2px;width:max-content;margin:-40px auto 12px;height:40px;
    padding:0 6px;border-radius:10px;background:#262626;border:1px solid #ffffff1a;box-shadow:0 6px 18px #0008}
  #scpe .scp-db,#scpe .scp-sb{display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border:0;border-radius:6px;background:none;
    color:#f7f7f7;font-size:13px;cursor:pointer}
  #scpe .scp-db:hover,#scpe .scp-sb:hover{background:#ffffff14}
  #scpe .scp-db svg,#scpe .scp-sb svg{width:14px;height:14px}
  #scpe .scp-dn{font-size:13px;color:#d9d9d9;padding:0 2px}
  #scpe .scp-sbar{display:inline-flex;align-items:center;gap:2px;height:40px;padding:0 6px 0 12px;margin:10px 0 4px;border-radius:10px;
    background:#ffffff14;font-size:12px;color:#a8a8a8}
  #scpe .scp-rm{color:rgba(251,115,115,.65);text-decoration:line-through}
  #scpe .scp-ad{color:#5ddcff}
  #scpe .scp-hunk{position:relative;border-radius:4px;margin:0 -6px;padding:0 6px}
  #scpe .scp-hunk.scp-cur{background:#5ddcff12}
  #scpe .scp-hk{position:absolute;right:0;top:-30px;display:none;gap:2px;padding:2px;border-radius:8px;background:#262626;
    border:1px solid #ffffff1a;z-index:3}
  #scpe .scp-hunk:hover .scp-hk{display:flex}

  /* 划词浮条（360×50） */
  #scpe .scp-bub{position:absolute;z-index:6;width:360px;height:50px;box-sizing:border-box;display:flex;align-items:center;gap:6px;
    padding:0 8px 0 12px;border-radius:12px;background:#262626;border:1px solid #ffffff1f;box-shadow:0 8px 24px #0009}
  #scpe .scp-bin{flex:1;min-width:0;height:24px;border:0;border-right:1px solid #ffffff1a;background:none;color:#f7f7f7;font-size:13px;outline:none;margin-right:4px}
  #scpe .scp-bin::placeholder{color:#6b6b6b}
  #scpe .scp-badd,#scpe .scp-bsend{flex:none;height:32px;padding:0 10px;border:0;border-radius:8px;font-size:13px;cursor:pointer}
  #scpe .scp-badd{background:#ffffff0a;color:#f7f7f7;box-shadow:inset 0 0 0 1px #ffffff26}
  #scpe .scp-bsend{background:#f7f7f7;color:#141414;font-weight:500}
  #scpe .scp-bsend:disabled{background:#5a5a5a;color:#a8a8a8;cursor:default}

  /* ---------------------------------------------------------- 剧本设定器弹窗
     两段 section 同一个壳：h640 / max-h 85vh / r24 / .5px #363636 / 底 #212121。
     左栏 264 包在 .scp-rev 里：收起 = 宽 264→0、右距 8→0、左移 12、淡出，.26s cubic-bezier(.22,1,.36,1)。
     整窗淡入淡出 .2s。 */
  #scpd{position:fixed;inset:0;z-index:1100;display:flex;align-items:center;justify-content:center;background:#0009;
    opacity:0;transition:opacity .2s ease}
  #scpd.scp-in{opacity:1}
  #scpd .scp-dw{display:flex;align-items:stretch}
  #scpd .scp-sec{height:640px;max-height:85vh;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;
    border-radius:24px;border:.5px solid #363636;background:#212121;
    box-shadow:0 16px 24px -8px #0000000f,0 4px 8px -4px #0000000a,0 1px 1px #00000005}
  #scpd .scp-rev{flex:none;width:264px;margin-right:8px;overflow:hidden;opacity:1;transform:translate(0);
    transition:width .26s cubic-bezier(.22,1,.36,1),margin-right .26s cubic-bezier(.22,1,.36,1),opacity .18s ease-out,transform .26s cubic-bezier(.22,1,.36,1)}
  #scpd .scp-rev[data-expanded="0"]{width:0;margin-right:0;opacity:0;transform:translateX(-12px);pointer-events:none}
  #scpd .scp-dl{width:264px}
  #scpd .scp-dlh{flex:none;margin:0;padding:24px 24px 20px;font-size:18px;font-weight:600;line-height:26px;color:#f7f7f7;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #scpd .scp-hl{flex:1;min-height:0;display:flex;flex-direction:column;gap:12px;padding:0 24px 24px;overflow:auto;scrollbar-width:none}
  #scpd .scp-hl::-webkit-scrollbar{display:none}
  /* 一条爆款：r12、.5px white/.15、px16 py12、flex 1 0 56；前三条带封面（中心在 72%、放大 160%）+ 从左往右的底色渐变 */
  #scpd .scp-hp{position:relative;flex:1 0 56px;min-height:56px;display:flex;align-items:center;gap:12px;box-sizing:border-box;
    padding:12px 16px;border-radius:12px;border:.5px solid #ffffff26;background:none;color:#f7f7f7;cursor:pointer;
    text-align:left;overflow:hidden;font:inherit}
  #scpd .scp-hp::after{content:'';position:absolute;inset:0;background:#ffffff0f;opacity:0;transition:opacity .2s ease-out;pointer-events:none}
  #scpd .scp-hp:hover::after{opacity:1}
  #scpd .scp-hpi{position:absolute;left:72%;top:50%;width:160%;height:160%;max-width:none;transform:translate(-50%,-50%);object-fit:cover;pointer-events:none}
  #scpd .scp-hpg{position:absolute;inset:0;background:linear-gradient(90deg,#242424,#24242466);pointer-events:none}
  #scpd .scp-hn{position:relative;z-index:1;flex:none;width:24px;height:24px;display:flex;align-items:center;justify-content:center;
    font-style:normal;font-size:14px;font-weight:600;line-height:1;font-feature-settings:'lnum' 1,'tnum' 1;color:#f7f7f7}
  #scpd .scp-hn svg{width:16px;height:16px;flex:none;margin:0 -2px}
  #scpd .scp-hn svg + i + svg,#scpd .scp-hn svg:last-child{transform:scaleX(-1)}
  #scpd .scp-hn i{font-style:normal}
  #scpd .scp-hc{border-radius:50%;background:#ffffff24}
  #scpd .scp-ht{position:relative;z-index:1;flex:1;min-width:0;font-size:13px;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

  #scpd .scp-dm{position:relative;width:960px;max-width:calc(100vw - 48px)}
  #scpd .scp-dh{flex:none;display:flex;align-items:center;gap:8px;padding:24px 56px 24px 24px}
  #scpd .scp-dt{flex:1;min-width:0;margin:0;font-size:18px;font-weight:600;line-height:26px;color:#f7f7f7}
  #scpd .scp-dx{position:absolute;right:19px;top:24px;height:26px;padding:0 5px;border:0;border-radius:8px;background:none;color:#d9d9d9;
    cursor:pointer;display:flex;align-items:center;transition:background-color .15s}
  #scpd .scp-dx:hover{background:#ffffff14}
  #scpd .scp-dx svg{width:16px;height:16px}
  #scpd .scp-cs{flex:1 1 0;min-height:0;overflow:hidden auto;overscroll-behavior-y:contain;scrollbar-width:none}
  #scpd .scp-cs::-webkit-scrollbar{display:none}
  #scpd .scp-ci{display:flex;flex-direction:column;justify-content:flex-end;gap:36px;min-height:100%;box-sizing:border-box;padding:0 60px 36px}
  #scpd .scp-ci > *{flex-shrink:0}
  #scpd .scp-row{display:grid;grid-template-columns:minmax(0,1fr) 438px minmax(0,1fr);align-items:center;column-gap:10px;width:100%;min-height:284px;position:relative}
  #scpd .scp-wl{justify-self:start}
  #scpd .scp-wr{justify-self:end;opacity:0;pointer-events:none;transition:opacity .18s}
  #scpd .scp-wr.on{opacity:1;pointer-events:auto}
  #scpd .scp-hr{width:100%;border-top:1px solid #ffffff1f}

  /* 题材转轮：15 格全在，48 一格，translate3d 摆位、首尾相接；窗 112×264 上下渐隐；
     点 = 三次缓出滚到那一格（时长 min(280, 100 + 1.15×距离)）；滚轮 = 跟手走（单次 ±80 封顶）、停 80ms 吸附；
     拖 = 过 5px 才算拖、松手带 6 倍末速惯性再吸附。选中那格字重 500；另一侧选中的那格 .35 且点不了 */
  #scpd .scp-wh{position:relative;display:flex;align-items:center;height:284px;width:max-content;flex:none;overflow:hidden;
    touch-action:none;user-select:none;-webkit-user-select:none}
  #scpd .scp-whi{display:flex;align-items:center;gap:18px}
  #scpd .scp-mir .scp-whi{flex-direction:row-reverse}
  #scpd .scp-whw{position:relative;overflow:hidden;width:112px;height:264px;
    -webkit-mask-image:linear-gradient(180deg,transparent 0%,#000 50%,transparent 100%);mask-image:linear-gradient(180deg,transparent 0%,#000 50%,transparent 100%)}
  #scpd .scp-wht{position:absolute;left:0;right:0;top:50%;height:0}
  #scpd .scp-g{position:absolute;left:0;top:0;display:flex;align-items:center;gap:16px;width:100%;height:48px;padding:0;border:0;
    background:none;color:#f7f7f7;text-align:left;cursor:pointer;will-change:transform;font:inherit}
  #scpd .scp-mir .scp-g{flex-direction:row-reverse;text-align:right}
  #scpd .scp-g:disabled{cursor:default}
  #scpd .scp-g.scp-off{opacity:.35}
  #scpd .scp-gim{flex:none;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;
    background:center/cover no-repeat}
  #scpd .scp-gim.scp-free{background:#ffffff1a;color:#d9d9d9}
  #scpd .scp-gim svg{width:16px;height:16px}
  #scpd .scp-gn{flex:none;width:64px;font-size:16px;line-height:24px;color:#f7f7f7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #scpd .scp-g.on .scp-gn{font-weight:500}
  #scpd .scp-wha{flex:none;display:flex;width:12px;height:12px;color:#f7f7f7;pointer-events:none}
  #scpd .scp-wha svg{width:12px;height:12px}
  #scpd .scp-mir .scp-wha svg{transform:scaleX(-1)}

  /* 预览球（CSS 那一层）：
     漂浮 7s（圆角变形 + 1px/-2px + ±1°）、换题材时身子重新挂一次 → 挤压回弹 .85s、高光 8s 摆动、背后一团 64px 模糊的封面光晕。
     融合 / 自填的位移和缩放走 CSS 变量，由 scpWater 的弹簧（刚度 110、阻尼 21）逐帧写；静止时 24fps 只跑漂浮。
     有 WebGL 的浏览器上再盖一层水面着色器（scpWaterGL，10-01 起是我们照效果重写的），就绪后这层的 material / glow 藏掉；起不来就一直显示这层 */
  #scpd .scp-pv{flex:none;width:438px;height:284px;display:flex;align-items:center;justify-content:center;position:relative}
  #scpd .scp-stage{position:relative;isolation:isolate;inline-size:100%;block-size:100%;display:flex;align-items:center;justify-content:center}
  #scpd .scp-pri{position:relative;z-index:2;flex:none;width:200px;height:200px;border-radius:50%;
    translate:var(--w-px,0px) var(--w-py,0px);transform:translate(var(--w-phx,0px),var(--w-phy,0px));scale:calc(1 - var(--w-pc,0))}
  #scpd .scp-paired .scp-pri{transform:translate(var(--w-phx,-94px),var(--w-phy,19px))}
  #scpd .scp-glow{position:absolute;inset:0;border-radius:50%;opacity:.6;filter:blur(64px);background:center/cover no-repeat;pointer-events:none}
  #scpd .scp-mat,#scpd .scp-body,#scpd .scp-photo,#scpd .scp-rim,#scpd .scp-sheen{position:absolute;top:0;right:0;bottom:0;left:0;border-radius:inherit;pointer-events:none}
  #scpd .scp-mat{border-radius:48% 52% 51% 49% / 49% 46% 54% 51%;animation:scp-float 7s ease-in-out infinite}
  #scpd .scp-fus .scp-mat{animation-delay:-3s}
  #scpd .scp-body{overflow:hidden;animation:scp-settle .85s cubic-bezier(.22,1,.36,1) both;
    box-shadow:0 12px 28px -18px rgba(29,70,103,.5),inset 0 0 20px rgba(186,223,255,.35)}
  #scpd .scp-photo{background:50% center/cover no-repeat;transform:scale(1.06)}
  #scpd .scp-rim{background:radial-gradient(at 33% 19%,rgba(255,255,255,.62),transparent 12%),radial-gradient(at 78% 86%,rgba(171,220,255,.55),transparent 19%),
    radial-gradient(transparent 51%,rgba(151,196,228,.22) 72%,rgba(230,246,255,.72) 96%);border:1px solid rgba(216,238,255,.65);box-sizing:border-box;
    box-shadow:inset 5px 4px 9px rgba(233,247,255,.6),inset -5px -8px 14px rgba(169,213,247,.48),inset 0 0 4px 2px rgba(247,252,255,.5)}
  #scpd .scp-sheen{inset:5%;border-top:3px solid rgba(236,249,255,.8);border-left:2px solid rgba(225,245,255,.48);transform:rotate(-28deg);
    -webkit-mask-image:linear-gradient(125deg,#000,transparent 47%);mask-image:linear-gradient(125deg,#000,transparent 47%);
    animation:scp-gleam 8s ease-in-out infinite}
  /* 水面着色器那层（canvas，带 data-water-ready）：画布比舞台四边各大 72，就绪才显形；就绪后 CSS 那层的身子和光晕藏掉、动画停掉 */
  #scpd .scp-wcv{position:absolute;z-index:1;top:-72px;left:-72px;width:calc(100% + 144px);height:calc(100% + 144px);opacity:0;pointer-events:none}
  #scpd .scp-wcv[data-ready="true"]{opacity:1}
  #scpd .scp-stage[data-water-ready="true"] .scp-mat,#scpd .scp-stage[data-water-ready="true"] .scp-glow{visibility:hidden}
  #scpd .scp-stage[data-water-ready="true"] .scp-mat,#scpd .scp-stage[data-water-ready="true"] .scp-body,#scpd .scp-stage[data-water-ready="true"] .scp-sheen{animation:none}
  @keyframes scp-float{0%,100%{border-radius:48% 52% 51% 49% / 49% 46% 54% 51%;transform:translate(0) rotate(-1deg)}
    50%{border-radius:52% 48% 47% 53% / 47% 52% 48% 53%;transform:translate(1px,-2px) rotate(1deg)}}
  @keyframes scp-settle{0%{opacity:.45;transform:scale(.84,1.08)}40%{opacity:1;transform:scale(1.05,.95)}70%{transform:scale(.98,1.02)}100%{transform:scale(1)}}
  @keyframes scp-gleam{50%{opacity:.65;transform:rotate(-10deg)}}
  /* 融合：未融合时是一颗 120 的虚线圆（中心 +50 / -13），融合后变 200、两球按弹簧分开（主 -94/19，融合 94/-23） */
  #scpd .scp-fus{position:absolute;top:50%;left:50%;z-index:3;width:120px;height:120px;margin-top:-13px;margin-left:50px}
  #scpd .scp-paired .scp-fus{width:200px;height:200px;translate:var(--w-fx,0px) var(--w-fy,0px);
    margin-left:calc(var(--w-fhx,94px) - 100px);margin-top:calc(var(--w-fhy,-23px) - 100px);scale:calc(var(--w-fs,1) * (1 - var(--w-fc,0)))}
  #scpd .scp-stage[data-morph="1"]:not(.scp-paired) .scp-fus{pointer-events:none}
  #scpd .scp-fball{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;
    border-radius:50%;border:1px dashed #ffffff4d;background:#ffffff14;color:#f7f7f7;-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px);
    cursor:pointer;padding:0;font:inherit;font-size:14px;line-height:22px;opacity:1;transition:opacity .18s}
  #scpd .scp-fball svg{width:24px;height:24px;position:relative}
  #scpd .scp-fball span{position:relative}
  #scpd .scp-fball::before,#scpd .scp-frm::before{content:'';position:absolute;inset:0;border-radius:50%;background:#ffffff0f;opacity:0;
    transition:opacity .2s ease-out;pointer-events:none}
  #scpd .scp-fball:hover::before,#scpd .scp-frm:hover::before{opacity:1}
  #scpd .scp-fus.on .scp-fball{opacity:0;pointer-events:none}
  #scpd .scp-fin{position:absolute;inset:0;opacity:0;pointer-events:none;transition:opacity .18s;border-radius:50%}
  #scpd .scp-fus.on .scp-fin{opacity:1}
  #scpd .scp-frm{position:absolute;top:50%;left:50%;z-index:5;width:24px;height:24px;box-sizing:border-box;padding:0;
    margin-left:calc(var(--w-fhx,94px) + 74px);margin-top:calc(var(--w-fhy,-23px) - 84px);
    opacity:calc(var(--w-fs,0) * (1 - var(--w-fc,0)));scale:calc(.85 + .15 * var(--w-fs,0) * (1 - var(--w-fc,0)));pointer-events:none;
    display:flex;align-items:center;justify-content:center;border-radius:50%;border:1px dashed #ffffff4d;background:#ffffff14;color:#f7f7f7;
    -webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px);cursor:pointer}
  #scpd .scp-frm.on{pointer-events:auto}
  #scpd .scp-frm svg{width:10px;height:10px;position:relative}
  /* 「其他」题材自填：球缩没、原地淡出一张 180×90 的输入卡 */
  #scpd .scp-cin{position:absolute;top:50%;left:50%;z-index:4;margin-top:-45px;margin-left:-90px;width:180px;height:90px;box-sizing:border-box;
    overflow:hidden;border-radius:24px;border:1px solid #ffffff26;background:#212121;
    box-shadow:0 24px 16px #0000000f,0 8px 8px #0000000a,0 1px .5px #00000005}
  #scpd .scp-cin[data-active="0"]{pointer-events:none}
  #scpd .scp-cin.scp-p{opacity:var(--w-pf,0);scale:calc(.85 + var(--w-pf,0) * .15);
    translate:calc(var(--w-phx,0px) + var(--w-px,0px)) calc(var(--w-phy,0px) + var(--w-py,0px))}
  #scpd .scp-cin.scp-s{opacity:var(--w-ff,0);scale:calc(.85 + var(--w-ff,0) * .15);
    translate:calc(var(--w-fhx,0px) + var(--w-fx,0px)) calc(var(--w-fhy,0px) + var(--w-fy,0px))}
  #scpd .scp-cin textarea{display:block;width:100%;height:100%;box-sizing:border-box;resize:none;border:0;background:none;padding:16px;
    font:inherit;font-size:14px;line-height:25px;color:#f7f7f7;outline:none}
  #scpd .scp-cin textarea::placeholder{color:#ffffff4d}
  @media (prefers-reduced-motion:reduce){
    #scpd,#scpd .scp-rev{transition:none}
    #scpd .scp-mat,#scpd .scp-body,#scpd .scp-sheen{animation:none}
  }

  /* 字段卡：最宽 160、r14、p12；没填 = 1px 虚线 + 底上一层往下变亮的渐变，填了 = 实线 white/.15 + 底 white/.06；
     悬停一层 white/.06 淡入 .2s。图标格 40：.5px 边 + 自上而下的渐变 */
  #scpd .scp-fl{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%}
  #scpd .scp-fc{position:relative;flex:0 1 160px;min-width:0;display:flex;align-items:center;gap:8px;box-sizing:border-box;padding:12px;
    border-radius:14px;border:1px dashed #ffffff2e;background:linear-gradient(180deg,transparent 0%,#ffffff0f 100%),#171717;
    color:#f7f7f7;cursor:pointer;text-align:left;overflow:hidden;font:inherit}
  #scpd .scp-fc[data-filled="1"]{border-style:solid;border-color:#ffffff26;background:#ffffff0f}
  #scpd .scp-fc::before{content:'';position:absolute;inset:0;border-radius:inherit;background:#ffffff0f;opacity:0;transition:opacity .2s ease-out;pointer-events:none}
  #scpd .scp-fc:hover::before{opacity:1}
  #scpd .scp-fc > span{position:relative}
  #scpd .scp-fci{flex:none;width:48px;height:48px;display:flex;align-items:center;justify-content:center}
  #scpd .scp-fci > span{width:40px;height:40px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border-radius:8px;
    border:.5px solid #ffffff14;background:linear-gradient(180deg,#ffffff14,#ffffff0a);color:#d9d9d9}
  #scpd .scp-fci svg{width:24px;height:24px}
  #scpd .scp-fcu{min-width:0;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:4px}
  #scpd .scp-fcn{max-width:100%;font-size:11px;line-height:16px;color:#ffffff8c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #scpd .scp-fcv{max-width:100%;font-size:13px;line-height:20px;color:#f7f7f7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

  #scpd .scp-df{flex:none;display:flex;align-items:center;justify-content:space-between;padding:16px 24px}
  #scpd .scp-sw{display:flex;align-items:center;gap:8px;height:24px;font-size:14px;line-height:22px;cursor:pointer;border:0;background:none;color:#f7f7f7;padding:0;font-family:inherit}
  #scpd .scp-swk{width:36px;height:20px;border-radius:10px;background:#525252;position:relative;transition:background .15s}
  #scpd .scp-swk::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#1f1f1f;transition:left .15s}
  #scpd .scp-sw.on .scp-swk{background:#f7f7f7}
  #scpd .scp-sw.on .scp-swk::after{left:18px}
  #scpd .scp-dbn{display:flex;gap:8px}
  #scpd .scp-dno,#scpd .scp-dok{height:36px;min-width:80px;padding:0 16px;border:0;border-radius:10px;font-family:inherit;font-size:14px;line-height:22px;cursor:pointer;
    transition:background-color .15s,opacity .15s}
  #scpd .scp-dno{background:#ffffff0f;color:#f7f7f7}
  #scpd .scp-dno:hover{background:#ffffff1a}
  /* 底 #f7f7f7、悬停 .9（鼠标停在上面时是 247×.9 + 33×.1 ≈ 225） */
  #scpd .scp-dok{background:#f7f7f7;color:#141414}
  #scpd .scp-dok:hover{opacity:.9}

  /* 字段浮层（每张卡一个 Popover：position top、offset 8、z 1150、淡入淡出 .15s）：r16、.5px #363636、p16、底同弹窗。
     普通字段宽 312、选项三列 h32 r8；画风宽 380、先一个搜索框、三列封面卡（16:10 + 名字）最高 292 可滚；
     选到上限之后其余选项 .4 且点不了。选一项**只改那几颗的状态，不重画浮层**（原来整窗重画，画风滚到一半一选就跳回顶上） */
  #scpd .scp-fp{position:fixed;z-index:1150;box-sizing:border-box;padding:16px;border-radius:16px;border:.5px solid #363636;background:#212121;
    box-shadow:0 16px 24px -8px #0000000f,0 4px 8px -4px #0000000a;opacity:0;transition:opacity .15s ease;color:#f7f7f7;font-size:13px}
  #scpd .scp-fp.scp-in{opacity:1}
  #scpd .scp-fpb{display:flex;flex-direction:column;gap:12px}
  #scpd .scp-fph{display:flex;align-items:baseline;gap:8px}
  #scpd .scp-fpn{font-size:14px;font-weight:600;line-height:22px;color:#f7f7f7}
  #scpd .scp-fpm{font-size:11px;line-height:16px;color:#ffffff66}
  #scpd .scp-fps{display:flex;align-items:center;gap:8px;height:36px;padding:0 12px;border-radius:10px;background:#ffffff0f;cursor:text}
  #scpd .scp-fps svg{width:16px;height:16px;flex:none;color:#ffffff66}
  #scpd .scp-fps input{flex:1;min-width:0;border:0;background:none;color:#f7f7f7;font:inherit;font-size:13px;line-height:20px;outline:none;padding:0}
  #scpd .scp-fps input::placeholder{color:#ffffff59}
  #scpd .scp-fpo{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
  #scpd .scp-fpo.scp-img{max-height:292px;overflow-y:auto}
  #scpd .scp-o{height:32px;padding:0 8px;border-radius:8px;border:1px solid #ffffff24;background:none;color:#ffffffb3;font:inherit;font-size:13px;line-height:20px;
    cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:color .15s cubic-bezier(.4,0,.2,1),background-color .15s cubic-bezier(.4,0,.2,1),border-color .15s cubic-bezier(.4,0,.2,1)}
  #scpd .scp-o:hover{background:#ffffff0f}
  #scpd .scp-o.on{border-color:#ffffff66;background:#ffffff24;color:#fff;font-weight:500}
  #scpd .scp-o:disabled{opacity:.4;cursor:not-allowed;background:none}
  #scpd .scp-st{padding:0 12px;max-width:100%}
  #scpd .scp-sts{display:flex;flex-wrap:wrap;gap:8px}
  #scpd .scp-oi{display:flex;flex-direction:column;overflow:hidden;padding:0;border-radius:10px;border:1px solid #ffffff1a;background:none;color:#f7f7f7;
    font:inherit;cursor:pointer;text-align:left;transition:background-color .15s cubic-bezier(.4,0,.2,1),border-color .15s cubic-bezier(.4,0,.2,1)}
  #scpd .scp-oi:hover{background:#ffffff0f}
  #scpd .scp-oi.on{border-color:#ffffff80;background:#ffffff1f}
  #scpd .scp-oim{position:relative;display:block;width:100%;aspect-ratio:16/10;overflow:hidden}
  #scpd .scp-oim img{display:block;width:100%;height:100%;object-fit:cover}
  #scpd .scp-oim.scp-free{display:flex;align-items:center;justify-content:center;background:#ffffff14;color:#d9d9d9}
  #scpd .scp-oim svg{width:20px;height:20px}
  #scpd .scp-oin{padding:4px 6px;font-size:12px;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #scpd .scp-fpe{grid-column:span 3;padding:24px 0;text-align:center;font-size:13px;line-height:20px;color:#ffffff59}
  #scpd .scp-fpt{display:block;width:100%;height:60px;box-sizing:border-box;resize:none;border:0;border-radius:10px;background:#ffffff0f;color:#f7f7f7;
    padding:8px 12px;font:inherit;font-size:13px;line-height:20px;outline:none}
  #scpd .scp-fpt::placeholder{color:#ffffff59}
  #scpd .scp-fpt[hidden]{display:none}
  /* 画风「自定义」那一行：60 方上传格 + 想法框（间距 8；格 r10 1px 虚线白 18%、底白 4%、悬停 8%；× 16 圆 bg 黑 60% 在右上 −4） */
  #scpd .scp-fcu{display:flex;align-items:stretch;gap:8px;margin-top:8px}
  #scpd .scp-fcu[hidden]{display:none}
  #scpd .scp-fcu .scp-fpt{flex:1;min-width:0;width:auto}
  #scpd .scp-fci{position:relative;width:60px;height:60px;flex:none}
  #scpd .scp-fcb{display:flex;align-items:center;justify-content:center;width:100%;height:100%;padding:0;overflow:hidden;border-radius:10px;
    border:1px dashed #ffffff2e;background:#ffffff0a;color:#d9d9d9;cursor:pointer;transition:background-color .15s}
  #scpd .scp-fcb:hover{background:#ffffff14}
  #scpd .scp-fcb svg{width:20px;height:20px}
  #scpd .scp-fcb img{width:100%;height:100%;object-fit:cover}
  #scpd .scp-fcx{position:absolute;right:-4px;top:-4px;display:flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;
    border:0;border-radius:50%;background:#0009;color:#fff;cursor:pointer}
  #scpd .scp-fcx[hidden]{display:none}
  #scpd .scp-fcx svg{width:10px;height:10px}
  #scpd .scp-fcs{width:16px;height:16px;box-sizing:border-box;border:2px solid #fff3;border-top-color:#fff9;border-radius:50%;animation:scpFcSpin .8s linear infinite}
  @keyframes scpFcSpin{to{transform:rotate(360deg)}}
  #scpd .scp-fpr{display:flex;align-items:center;gap:12px}
  #scpd .scp-fpr input[type=range]{flex:1;min-width:0;height:6px;margin:0;border-radius:32px;-webkit-appearance:none;appearance:none;cursor:pointer;
    background:linear-gradient(90deg,#09caf5 var(--p,0%),#ffffff1f var(--p,0%))}
  #scpd .scp-fpr input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;border-radius:50%;background:#fff;border:3px solid #09caf5;box-sizing:border-box}
  #scpd .scp-fpr input[type=range]::-moz-range-thumb{width:16px;height:16px;border-radius:50%;background:#fff;border:3px solid #09caf5;box-sizing:border-box}
  #scpd .scp-fpv{flex:none;padding:4px 8px;border-radius:6px;background:#ffffff1a;font-size:12px;line-height:16px;color:#f7f7f7}

  /* ---------------------------------------------------------- 导演分镜：空态
     根 gap 20 pb 12；标题行 13/500 白 55%、下留 28；
     转轮视口 max 338 × 94、一格 70；头像 90 圆、1px 白 8% 边；两颗箭头 28 圆底白 6%；
     「切换角色」小钮 20 圆，钉在 left:50%+23 / top:70；气泡 12/18 黑底白字、圆角 10/10/10/2、最宽 160；
     两颗建议 28 高胶囊、13/20、底白 6%、悬停白 10%。挑选态（picking）时建议那一排降到 .3、不可点。
     动效：
     标题行展开 grid-template-rows .3s ease-out + opacity .22s ease-out；收起先淡（opacity .32s ease-in-out）、
     0.22s 之后才收高（.28s cubic-bezier(.4,0,.2,1)）。气泡进场 .22s ease-out（透明 0→1、下移 4→0），
     「导演角色 · 名字」换人时 .18s ease-out（透明 .4→1、下移 3→0）。系统「减少动态效果」时全关。 */
  #agt .dir-empty{gap:20px;padding:0 0 12px;width:100%}
  #agt .dir-st{font-size:13px;color:#ffffff8c}
  #agt .dir-roles{display:flex;flex-direction:column;align-items:center;width:100%}
  #agt .dir-ph{display:grid;grid-template-rows:1fr;width:100%;opacity:1;transition:grid-template-rows .3s ease-out,opacity .22s ease-out}
  #agt .dir-ph.off{grid-template-rows:0fr;opacity:0;pointer-events:none;transition-property:grid-template-rows,opacity;
    transition-duration:.28s,.32s;transition-timing-function:cubic-bezier(.4,0,.2,1),ease-in-out;transition-delay:.22s,0s}
  #agt .dir-ph>div{min-height:0;overflow:hidden}
  #agt .dir-pt{display:flex;align-items:center;justify-content:center;gap:6px;padding-bottom:28px}
  #agt .dir-pt>span{white-space:nowrap;font-size:13px;font-weight:500;line-height:20px;color:#ffffff8c}
  #agt .dir-cus{display:flex;align-items:center;justify-content:center;height:28px;min-width:60px;padding:0 8px 0 12px;border:0;
    border-radius:9999px;background:#ffffff0f;cursor:pointer;transition:background-color .15s}
  #agt .dir-cus:hover{background:#ffffff1a}
  #agt .dir-cus span{white-space:nowrap;font-size:13px;line-height:20px;color:#ffffff8c}
  #agt .dir-cus svg{width:16px;height:16px;flex:none;color:#ffffff8c;transition:transform .15s}
  #agt .dir-cus.on svg{transform:rotate(180deg)}
  #agt .dir-cm{position:fixed;width:300px;padding:6px;box-sizing:border-box;border-radius:16px;background:#242424;border:1px solid #353535;
    box-shadow:0 16px 24px -8px #0000000f,0 4px 8px -4px #0000000a,0 1px 1px #00000005;z-index:1100}
  #agt .dir-ci{display:flex;align-items:flex-start;gap:8px;width:100%;padding:8px;border:0;border-radius:10px;background:none;
    text-align:left;cursor:pointer;transition:background-color .15s}
  #agt .dir-ci:hover{background:#ffffff14}
  #agt .dir-ci>i{display:flex;align-items:center;justify-content:center;width:20px;height:20px;margin-top:2px;flex:none;color:#f7f7f7;font-style:normal}
  #agt .dir-ci>i svg{width:16px;height:16px}
  #agt .dir-ci b{display:block;font-size:14px;font-weight:400;line-height:22px;color:#f7f7f7}
  #agt .dir-ci em{display:block;font-style:normal;font-size:12px;line-height:18px;color:#ffffff4d}
  #agt .dir-body{display:flex;flex-direction:column;align-items:center;gap:16px;width:100%}
  #agt .dir-wr{position:relative;display:flex;align-items:center;justify-content:center;width:100%;min-width:0}
  #agt .dir-arr{display:flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;border:0;border-radius:50%;
    background:#ffffff0f;color:#f7f7f7;cursor:pointer;transition:opacity .3s cubic-bezier(.4,0,.2,1),background-color .3s cubic-bezier(.4,0,.2,1)}
  #agt .dir-arr svg{width:18px;height:18px}
  #agt .dir-arr:hover:not(:disabled){background:#ffffff1a}
  #agt .dir-arr:disabled{opacity:.3;cursor:not-allowed}
  #agt .dir-arr.hid{opacity:0!important;pointer-events:none}
  #agt .dir-vp{position:relative;flex:1;min-width:0;max-width:338px;height:94px;overflow:hidden;touch-action:pan-y;user-select:none}
  #agt .dir-vp.pick{cursor:grab}
  #agt .dir-vp.pick.drag{cursor:grabbing}
  #agt .dir-sl{position:absolute;left:50%;top:2px;width:90px;height:90px;margin-left:-45px;transition:opacity .3s}
  #agt .dir-sl.hid{opacity:0;pointer-events:none}
  #agt .dir-av{position:relative;display:block;width:90px;height:90px;padding:0;border:1px solid #ffffff14;border-radius:50%;
    overflow:hidden;background:#2a2a2a;cursor:pointer;opacity:.2;transform:scale(.444444)}
  #agt .dir-av img{display:block;width:100%;height:100%;object-fit:cover;user-select:none;-webkit-user-drag:none}
  #agt .dir-mk{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;border-radius:50%;
    background:#00000099;font-size:13px;font-weight:500;line-height:20px;color:#f7f7f7;opacity:0;transition:opacity .15s cubic-bezier(.4,0,.2,1)}
  #agt .dir-av.cur:hover .dir-mk,#agt .dir-av.cur:focus-visible .dir-mk{opacity:1}
  #agt .dir-sw{position:absolute;left:calc(50% + 23px);top:70px;display:flex;align-items:center;justify-content:center;width:20px;height:20px;
    padding:0;border:1px solid #ffffff14;border-radius:50%;background:#242424;color:#f7f7f7;cursor:pointer;
    box-shadow:0 8px 16px -4px #0000000a,0 2px 4px #0000000a;transition:opacity .3s,background-color .3s}
  #agt .dir-sw:hover{background:#333}
  #agt .dir-sw svg{width:12px;height:12px}
  #agt .dir-sw.hid{opacity:0;pointer-events:none}
  #agt .dir-hint{position:absolute;top:-10px;left:calc(50% + 23px);z-index:10;width:max-content;max-width:min(160px,calc(50% - 23px));
    padding:4px 8px;box-sizing:border-box;border-radius:10px 10px 10px 2px;background:#000;color:#fff;font-size:12px;line-height:18px;
    white-space:pre-wrap;word-break:break-word;pointer-events:none;opacity:0;transform:translateY(4px);transition:opacity .18s ease-out,transform .18s ease-out}
  #agt .dir-hint.on{opacity:1;transform:none;animation:dirHintIn .22s ease-out}
  @keyframes dirHintIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
  #agt .dir-lb{display:flex;align-items:center;gap:6px;max-width:100%;font-size:13px;line-height:20px;color:#ffffff8c}
  #agt .dir-lb p{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;animation:dirLabelIn .18s ease-out}
  @keyframes dirLabelIn{from{opacity:.4;transform:translateY(3px)}to{opacity:1;transform:none}}
  @media (prefers-reduced-motion:reduce){
    #agt .dir-ph,#agt .dir-ph.off,#agt .dir-hint,#agt .dir-hint.on{transition:none}
    #agt .dir-lb p,#agt .dir-hint,#agt .dir-hint.on{animation:none}
    #agt .dir-hint,#agt .dir-hint.on{transform:none}
  }
  #agt .dir-ed{display:flex;align-items:center;justify-content:center;width:20px;height:20px;flex:none;padding:0;border:0;border-radius:4px;
    background:none;color:#ffffff8c;cursor:pointer}
  #agt .dir-ed:hover{background:#ffffff14;color:#ffffffe6}
  #agt .dir-ed svg{width:16px;height:16px}
  #agt .dir-sugs{display:flex;align-items:flex-start;justify-content:center;flex-wrap:wrap;gap:16px;transition:opacity .3s}
  #agt .dir-sugs.dir-dim{opacity:.3;pointer-events:none}
  #agt .dir-sug{display:flex;align-items:center;gap:6px;height:28px;max-width:240px;padding:0 10px;border:0;border-radius:9999px;
    background:#ffffff0f;cursor:pointer;transition:background-color .15s}
  #agt .dir-sug:hover{background:#ffffff1a}
  #agt .dir-sug svg{width:16px;height:16px;flex:none;color:#ffffff8c}
  #agt .dir-sug span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:20px;color:#f7f7f7}

  /* 「已创建导演角色」卡 + 头部头像 */
  #agt .dir-cc{display:flex;flex-direction:column;gap:8px;width:100%;min-width:0;margin:8px 0}
  #agt .dir-cch{display:flex;align-items:center;gap:6px;height:24px;font-size:13px;line-height:20px;color:#a8a8a8}
  #agt .dir-cch svg{width:16px;height:16px;flex:none}
  #agt .dir-ccb{display:flex;align-items:center;gap:12px;min-width:0;padding:16px 12px;border:1px solid #ffffff14;border-radius:12px;background:#262626}
  #agt .dir-cca{width:40px;height:40px;flex:none;overflow:hidden;border-radius:50%;border:1px solid #ffffff14}
  #agt .dir-cca img{display:block;width:100%;height:100%;object-fit:cover}
  #agt .dir-cct{display:flex;flex-direction:column;gap:1px;flex:1;min-width:0}
  #agt .dir-cct b{font-size:13px;font-weight:400;line-height:20px;color:#f7f7f7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #agt .dir-cct i{font-style:normal;font-size:12px;line-height:18px;color:#a8a8a8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #agt .dir-cce{display:flex;align-items:center;justify-content:center;width:32px;height:32px;flex:none;border:1px solid #ffffff14;border-radius:8px;
    background:none;color:#f7f7f7;cursor:pointer;transition:background-color .15s}
  #agt .dir-cce:hover{background:#ffffff14}
  #agt .dir-cce svg{width:16px;height:16px}
  #agt .dir-ccu{height:32px;min-width:60px;flex:none;padding:0 10px;border:0;border-radius:8px;background:#f7f7f7;color:#141414;font-size:13px;line-height:20px;cursor:pointer}
  #agt .dir-ccu:hover:not(:disabled){opacity:.9}
  #agt .dir-ccu:disabled{opacity:.45;cursor:not-allowed}
  #agt .dir-hav{display:flex;width:28px;height:28px;flex:none;margin-right:6px;padding:0;border:0;border-radius:50%;overflow:hidden;background:none}
  #agt .dir-hav img{display:block;width:100%;height:100%;object-fit:cover;user-select:none}
  #agt .dir-havb{cursor:pointer;transition:opacity .15s}
  #agt .dir-havb:hover{opacity:.8}

  /* ---------------------------------------------------------- 导演分镜：自定义角色弹窗
     遮罩 rgba(0,0,0,.6) + blur 12；
     面板 min(600,92vw) × 86vh（封顶 780）、圆角 16、底 #262626 + blur 24、.5px #363636、菜单阴影；
     顶栏 px-6 pt-5 pb-3 右对齐（编辑时一颗 28「⋯」+ 关闭）；标题 16/24 600 居中；
     头像行 py-7、gap 40：两颗 28 圆箭头 + 120 圆头像（右下 28 圆上传钮）；名字框 216×36 胶囊、13/20 居中；
     「风格规则」13/20 次色；底栏 p-6 两颗 36 高（取消描边 / 保存反白），按钮 min-w 80、圆角 8。 */
  #dirm{position:fixed;inset:0;z-index:1220;display:flex;align-items:center;justify-content:center;
    background:rgba(0,0,0,.6);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
  #dirm .dm-box{position:relative;width:min(600px,92vw);height:86vh;max-height:780px;display:flex;flex-direction:column;box-sizing:border-box;
    border-radius:16px;background:#262626;-webkit-backdrop-filter:blur(24px);backdrop-filter:blur(24px);border:.5px solid #363636;
    box-shadow:0 8px 32px #00000026,0 2px 8px #0000001a;overflow:hidden}
  #dirm .dm-top{flex:none;display:flex;align-items:center;justify-content:flex-end;gap:4px;padding:20px 24px 12px}
  #dirm .dm-ic{display:flex;width:28px;height:28px;align-items:center;justify-content:center;border:0;border-radius:8px;background:none;color:#f7f7f7;cursor:pointer;transition:background-color .15s}
  #dirm .dm-ic:hover:not(:disabled){background:#ffffff14}
  #dirm .dm-ic:disabled{opacity:.45;cursor:not-allowed}
  #dirm .dm-ic.dm-more{background:#ffffff0f}
  #dirm .dm-ic svg{width:16px;height:16px}
  /* 全局 button 带左右内边距，28 宽的圆钮会把图标挤成 6px（09-28 预演量到）—— 这几颗一律清零、图标不收缩 */
  #dirm .dm-ic,#dirm .dm-rd,#dirm .dm-up,#agt .dir-arr,#agt .dir-sw,#agt .dir-ed,#agt .dir-cce,#agt .dir-hav{padding:0}
  #dirm button svg,#agt .dir-arr svg,#agt .dir-sw svg,#agt .dir-ed svg,#agt .dir-cce svg{flex:none}
  #dirm .dm-mm{position:absolute;top:52px;right:56px;width:132px;padding:4px;box-sizing:border-box;border-radius:12px;background:#262626;
    border:.5px solid #363636;box-shadow:0 8px 32px #00000026,0 2px 8px #0000001a;z-index:2;font-size:13px}
  #dirm .dm-mi{display:flex;align-items:center;gap:8px;width:100%;height:32px;padding:0 8px;border:0;border-radius:8px;background:none;color:#f7f7f7;cursor:pointer;text-align:left}
  #dirm .dm-mi:hover{background:#ffffff14}
  #dirm .dm-mi.red{color:#f76560}
  #dirm .dm-mi svg{width:16px;height:16px;flex:none}
  #dirm .dm-b{flex:1;min-height:0;display:flex;flex-direction:column;gap:12px;padding:0 24px 12px}
  #dirm .dm-t{flex:none;margin:0;text-align:center;font-size:16px;font-weight:600;line-height:24px;color:#f7f7f7}
  #dirm .dm-hd{flex:none;display:flex;flex-direction:column;align-items:center}
  #dirm .dm-av{display:flex;align-items:center;gap:40px;padding:28px 0}
  #dirm .dm-rd{display:flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;border:0;border-radius:50%;background:#ffffff0f;color:#f7f7f7;cursor:pointer;transition:background-color .15s}
  #dirm .dm-rd:hover:not(:disabled){background:#ffffff1a}
  #dirm .dm-rd:disabled{opacity:.3;cursor:not-allowed}
  #dirm .dm-rd svg{width:18px;height:18px}
  #dirm .dm-face{position:relative;width:120px;height:120px;flex:none}
  #dirm .dm-face img{display:block;width:100%;height:100%;border-radius:50%;object-fit:cover;border:1px solid #ffffff14;background:#2a2a2a;user-select:none}
  #dirm .dm-up{position:absolute;right:0;bottom:0;display:flex;width:28px;height:28px;align-items:center;justify-content:center;border-radius:50%;
    border:1px solid #ffffff1f;background:#262626;color:#f7f7f7;cursor:pointer;transition:background-color .15s}
  #dirm .dm-up:hover{background:#333}
  #dirm .dm-up svg{width:14px;height:14px}
  #dirm .dm-nm{display:flex;flex-direction:column;align-items:center;gap:4px}
  #dirm .dm-in{width:216px;height:36px;box-sizing:border-box;padding:0 12px;border:0;border-radius:9999px;background:#ffffff12;color:#f7f7f7;
    font:inherit;font-size:13px;line-height:20px;text-align:center;outline:none;transition:box-shadow .15s}
  #dirm .dm-in::placeholder{color:#ffffff59}
  #dirm .dm-in.bad{box-shadow:0 0 0 1px #f76560}
  #dirm .dm-err{font-size:12px;color:#f76560}
  #dirm .dm-rs{flex:1;min-height:0;display:flex;flex-direction:column;gap:12px}
  #dirm .dm-l{display:flex;align-items:center;gap:8px;flex:none;font-size:13px;line-height:20px;color:#ffffffa6}
  #dirm .dm-l span{margin-left:auto}
  #dirm .dm-ub{display:flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1px solid #ffffff1f;border-radius:8px;background:none;color:#f7f7f7;font-size:13px;cursor:pointer}
  #dirm .dm-ub:hover{background:#ffffff14}
  #dirm .dm-ub svg{width:14px;height:14px}
  #dirm .dm-ta{flex:1;min-height:120px;padding:10px 12px;border:1px solid #ffffff1f;border-radius:12px;background:#ffffff08;color:#f7f7f7;
    font:inherit;font-size:13px;line-height:20px;resize:none;outline:none}
  /* 风格规则那一块换成和 Skill 编辑弹窗同一种多文件编辑器：
     工具条 预览 / 代码 + 上传；左边文件列表（SKILL.md 锁定、其余可删、可新建），右边正文。存还是一份 Markdown，多份用 <!-- 路径 --> 隔开 */
  #dirm .dm-ed{flex:1;min-height:200px;display:flex;flex-direction:column;border:1px solid #ffffff1f;border-radius:12px;overflow:hidden;background:#ffffff08}
  #dirm .dm-ed.bad{border-color:#f76560}
  #dirm .dm-etb{flex:none;display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid #ffffff1f}
  #dirm .dm-seg{display:flex;gap:2px;padding:2px;border-radius:8px;background:#ffffff0a}
  #dirm .dm-seg button,#dirm .dm-etb .dm-tbb{height:26px;padding:0 8px;border:0;border-radius:6px;background:none;color:#ffffffaa;font-size:12px;cursor:pointer}
  #dirm .dm-seg button.on{background:#ffffff1a;color:#f7f7f7}
  #dirm .dm-etb .dm-tbb:hover{background:#ffffff1a;color:#f7f7f7}
  #dirm .dm-esp{flex:1}
  #dirm .dm-emain{flex:1;min-height:0;display:flex}
  #dirm .dm-tree{flex:none;width:150px;overflow-y:auto;padding:6px;box-sizing:border-box;border-right:1px solid #ffffff1f}
  #dirm .dm-fl{display:flex;align-items:center;gap:4px;padding:5px 8px;border-radius:6px;font-size:12px;color:#ffffffaa;cursor:pointer}
  #dirm .dm-fl span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #dirm .dm-fl.on,#dirm .dm-fl:hover{background:#ffffff1a;color:#f7f7f7}
  #dirm .dm-fl button{display:none;width:18px;height:18px;padding:0;border:0;background:none;color:inherit;cursor:pointer}
  #dirm .dm-fl:hover button{display:flex;align-items:center;justify-content:center}
  #dirm .dm-fl button svg{width:12px;height:12px}
  #dirm .dm-addf{width:100%;margin-top:4px;padding:5px 8px;border:0;border-radius:6px;background:none;color:#919191;font-size:12px;text-align:left;cursor:pointer}
  #dirm .dm-addf:hover{background:#ffffff1a}
  #dirm .dm-pane{flex:1;min-width:0;display:flex}
  #dirm .dm-pane .dm-ta{border:0;border-radius:0;background:none;min-height:0}
  #dirm .dm-pv{flex:1;overflow-y:auto;padding:10px 14px;font-size:13px;line-height:1.7;color:#f7f7f7}
  #dirm .dm-nil{color:#919191}
  #dirm .dm-ta:focus{border-color:#ffffff4d}
  #dirm .dm-ta.bad{border-color:#f76560}
  #dirm .dm-f{flex:none;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:24px}
  #dirm .dm-bt{display:inline-flex;align-items:center;justify-content:center;height:36px;min-width:80px;padding:0 12px;border-radius:8px;font-size:14px;line-height:22px;cursor:pointer;transition:background-color .15s,opacity .15s}
  #dirm .dm-no{border:1px solid #ffffff1f;background:none;color:#f7f7f7}
  #dirm .dm-no:hover:not(:disabled){background:#ffffff14}
  #dirm .dm-ok{border:0;background:#f7f7f7;color:#262626}
  #dirm .dm-ok:hover:not(:disabled){opacity:.9}
  #dirm .dm-ok:disabled{background:#ffffff17;color:#ffffff4d;cursor:not-allowed}
  #dirm .dm-bt:disabled{cursor:not-allowed}

  /* ---------------------------------------------------------- 上传 zip：选原稿（10-11 用户拍板）
     壳照 UI-STANDARD §4.5 大模态（遮罩 #00000099、z 1200、淡入 .2s），底和边同本文件 #scpd 那一族；
     行照 §5.1 复选框：整行 32 高可点、16 方框 r4、选中底 accent + 黑勾；按钮同 #dirm 底栏（36 高、r8、取消描边 / 确定反白） */
  #scpz{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;background:#00000099;
    opacity:0;transition:opacity .2s ease}
  #scpz.scp-in{opacity:1}
  #scpz .scp-zb{width:min(420px,calc(100vw - 32px));max-height:min(560px,85vh);display:flex;flex-direction:column;box-sizing:border-box;
    padding:24px 24px 20px;border-radius:16px;border:.5px solid #363636;background:#212121;
    box-shadow:0 16px 24px -8px #0000000f,0 4px 8px -4px #0000000a,0 1px 1px #00000005}
  #scpz .scp-zh{font-size:16px;font-weight:600;line-height:24px;color:#f7f7f7}
  #scpz .scp-zs{margin-top:4px;font-size:12px;line-height:18px;color:#919191}
  #scpz .scp-zl{flex:1;min-height:0;margin:16px -8px 0;overflow-y:auto}
  #scpz .scp-zr{display:flex;align-items:center;gap:8px;min-height:32px;padding:0 8px;border-radius:8px;font-size:13px;color:#f7f7f7;cursor:pointer}
  #scpz .scp-zr:hover{background:#ffffff1a}
  #scpz .scp-zr.off{opacity:.5;cursor:not-allowed}
  #scpz .scp-zr.off:hover{background:none}
  #scpz .scp-zr input{flex:none;width:16px;height:16px;margin:0;box-sizing:border-box;
    -webkit-appearance:none;appearance:none;border:1px solid #525252;border-radius:4px;background:none;cursor:inherit}
  #scpz .scp-zr:not(.off):hover input:not(:checked){border-color:#a8a8a8}
  #scpz .scp-zr input:checked{border-color:#09caf5;background:#09caf5 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2.5 6.2 5 8.5l4.5-5' fill='none' stroke='%23000' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/12px no-repeat}
  #scpz .scp-zn{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #scpz .scp-zr em{flex:none;font-style:normal;font-size:12px;color:#919191}
  #scpz .scp-zf{flex:none;display:flex;justify-content:flex-end;gap:8px;margin-top:20px}
  #scpz .scp-zbt{display:inline-flex;align-items:center;justify-content:center;height:36px;min-width:80px;padding:0 12px;border-radius:8px;
    font-size:14px;line-height:22px;cursor:pointer;transition:background-color .15s,opacity .15s}
  #scpz .scp-zno{border:1px solid #ffffff1f;background:none;color:#f7f7f7}
  #scpz .scp-zno:hover{background:#ffffff14}
  #scpz .scp-zok{border:0;background:#f7f7f7;color:#262626}
  #scpz .scp-zok:hover:not(:disabled){opacity:.9}
  #scpz .scp-zok:disabled{background:#ffffff17;color:#ffffff4d;cursor:not-allowed}
`

export const SCREENPLAY_JS = String.raw`
;// ================================================================ 剧本创作（src/web/screenplay.ts）

/** 下一条新会话走哪一支：'' = 自由创作，create = 原创剧本，adapt = 故事改编，director = 导演分镜。已有会话时以会话为准 */
let scpModeNew = ''
/** 剧本设定器的全部选项（GET /api/screenplay/presets，服务端下发） */
let scpCfg = null
let scpCfgLoading = null
/** 挂在「下一句话」上的四样：剧本设定 / 原稿 / 改编设定 / 划选。发出去就清 */
let scpPreset = null
let scpSource = null
let scpAdaptSet = null
let scpSelRef = null
/** 检查点表单：当前是哪条问答、翻到第几页、每题选了什么 */
let scpFormAns = null
/** 剧本节点卡面的缓存：nodeId → { cur, files: { path: 正文 }, loading: Set } */
const scpNodes = {}
/** 编辑器状态（开着时才有） */
let scpEd = null
/** 剧本设定器弹窗的草稿 */
let scpDraft = null
let scpFp = null
let scpFpQ = ''

const scpLabel = value => window.popLabel ? window.popLabel(value) : value
const SCP_ADAPT_DIRS = ['剧本浓缩', '故事扩写', '强化冲突', '强化钩子']
/** 改编集数 [最小, 最大, 默认]：2 / 100 / 100。
 *  没动过就不发，动过之后发一次就清 */
const SCP_AD_EPS = [2, 100, 100]
/* 浮条那四颗发给自由创作的话（按清单逐条出图 / 接着做分镜和视频）。
   文件名是接口字面量，留着 —— 它指明先读哪一份 */
const SCP_HANDOFF = {
  char: '读这部剧本的人物小传（characters.md），给主角和主要角色各画一张角色图，画风跟着剧本走。',
  loc: '读这部剧本的场景设计（locations.md），给主要场景各画一张场景图，画风跟着剧本走。',
  prop: '读这部剧本的道具设计（props.md），给里面每件关键道具各画一张道具图，画风跟着剧本走。',
  omni: '这部剧本写完了（大纲、人物、场景、道具、分集正文都在），接着往下做成视频：拆分镜、生成视频。',
}

const scpPath = (d, w) => '<svg viewBox="0 0 ' + (w || 16) + ' ' + (w || 16) + '" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>'
const SCP_I = {
  down: scpPath('M4 6l4 4 4-4'),
  up: scpPath('M4 10l4-4 4 4'),
  right: scpPath('M6 4l4 4-4 4'),
  left: scpPath('M10 4 6 8l4 4'),
  check: scpPath('M3.5 8.2 6.5 11 12.5 5'),
  x: scpPath('M4.5 4.5l7 7M11.5 4.5l-7 7'),
  doc: scpPath('M4 1.8h5.4L12.5 5v9.2H4zM9.4 1.8V5h3.1M6 8.2h4.5M6 10.8h4.5'),
  upload: scpPath('M8 10.5V2.8M5 5.6 8 2.6l3 3M3 10.5v2.7h10v-2.7'),
  script: scpPath('M4.5 2.5h8v9.5a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-1.5h7v1.5a2 2 0 0 0 2 2M4.5 2.5a2 2 0 0 0-2 2v1h2M7 5.5h3.5M7 8h3.5'),
  branch: scpPath('M4.5 2.5v11M4.5 9.5c0-3 7-2 7-5.5M11.5 4a1.5 1.5 0 1 0 0-.1'),
  pen: scpPath('M10.8 2.7l2.5 2.5-7.7 7.7-3 .5.5-3zM9.4 4.1l2.5 2.5'),
  face: scpPath('M8 2.2a5.8 5.8 0 1 1 0 11.6A5.8 5.8 0 0 1 8 2.2zM5.8 9.6c1.2 1.3 3.2 1.3 4.4 0M6 6.4v.5M10 6.4v.5'),
  // 浮条下拉「生成场景图 / 生成道具图」：舞台（台口 + 两侧幕）、方盒（等轴三面）。自己画的，和 face 同一套 1.4 描边
  stage: scpPath('M2 3h12M2 13h12M3.2 3v10M12.8 3v10M3.2 3c1.2 2.6 2.8 3.8 4.8 3.8S11.6 5.6 12.8 3'),
  box: scpPath('M8 1.8l5.6 3v6.4L8 14.2l-5.6-3V4.8zM2.4 4.8 8 7.8l5.6-3M8 7.8v6.4'),
  magic: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M8 1.5l1.3 3.9 3.9 1.3-3.9 1.3L8 11.9 6.7 8 2.8 6.7l3.9-1.3z"/><path d="M12.5 10.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" opacity=".7"/></svg>',
  expand: scpPath('M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9'),
  collapse: scpPath('M13.5 2.5 9.5 6.5M9.5 3v3.5H13M2.5 13.5l4-4M6.5 13V9.5H3'),
  download: scpPath('M8 2.5v8M4.8 7.5 8 10.7l3.2-3.2M3 13.2h10'),
  undo: scpPath('M5.5 4 2.8 6.7l2.7 2.7M3 6.7h6.5a3.5 3.5 0 0 1 0 7H7'),
  redo: scpPath('M10.5 4l2.7 2.7-2.7 2.7M13 6.7H6.5a3.5 3.5 0 0 0 0 7H9'),
  list: scpPath('M6 4h7.5M6 8h7.5M6 12h7.5M2.8 4h.1M2.8 8h.1M2.8 12h.1'),
  reject: scpPath('M4.5 3.8 2.3 6l2.2 2.2M2.5 6h6.5a4 4 0 0 1 0 8H6'),
  plus: scpPath('M8 3v10M3 8h10'),
  ask: scpPath('M3 3.5h10v7H7.5L5 13v-2.5H3z'),
  users: scpPath('M6 7.2a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8zM1.8 13.5c.4-2.4 2.2-3.8 4.2-3.8s3.8 1.4 4.2 3.8M10.8 2.7a2.3 2.3 0 0 1 0 4.4M12 9.9c1.2.5 2 1.7 2.2 3.4'),
  clock: scpPath('M8 2.2a5.8 5.8 0 1 1 0 11.6A5.8 5.8 0 0 1 8 2.2zM8 4.8V8l2.2 1.4'),
  spark: scpPath('M8 1.8v3M8 11.2v3M1.8 8h3M11.2 8h3M3.6 3.6l2 2M10.4 10.4l2 2M12.4 3.6l-2 2M5.6 10.4l-2 2'),
  image: scpPath('M2.5 3h11v10h-11zM2.5 11l3.2-3.2 2.6 2.6 2-2 3.2 3.2M10.5 5.8h.1'),
  film: scpPath('M2.5 2.5h11v11h-11zM5.2 2.5v11M10.8 2.5v11M2.5 6h2.7M2.5 10h2.7M10.8 6h2.7M10.8 10h2.7'),
}
/*
 * 剧本设定器和模式菜单用到的那几颗：16 视框、1.4 描边。
 */
Object.assign(SCP_I, {
  // 二级菜单箭头、转轮那颗三角
  chev: scpPath('M6.5 4.5 10 8l-3.5 3.5'),
  tri: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M4.6 8.6a.8.8 0 0 1 0-1.2l5-3.6a.7.7 0 0 1 1.1.6v7.2a.7.7 0 0 1-1.1.6z"/></svg>',
  // 热门预设前三名两侧的麦穗：一根弯枝 + 三片叶，另一侧同一颗镜像（调用处左右各放一颗）
  laurel: scpPath('M10.5 14C7 12.8 5 10 5.2 5.6M5.2 5.6c-.9-1-1-2.4-.2-3.4.8 1 .9 2.4.2 3.4M5.6 8.6c-1.3-.4-2.1-1.6-2-2.8 1.2.4 2 1.6 2 2.8M7 11.4c-1.4 0-2.5-.9-2.8-2.1 1.4 0 2.5.9 2.8 2.1'),
  // 字段卡：可以自己填那一格（纸 + 笔）
  penPaper: scpPath('M7.6 2.8H4.2a1.6 1.6 0 0 0-1.6 1.6v7.4a1.6 1.6 0 0 0 1.6 1.6h7.4a1.6 1.6 0 0 0 1.6-1.6V8.4M11.4 2.2l2.4 2.4-5.4 5.4-2.8.4.4-2.8z'),
  // 五个字段卡：亮点（鱼钩）、年代（戏台）、受众（几个人）、人物（一张脸）、画风（一幅画）
  hook: scpPath('M6.4 2.2a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4M6.4 5.6v5.6a2.5 2.5 0 0 0 5 0V9.4M11.4 9.4 9.8 11'),
  theater: scpPath('M2.2 3h11.6v10H2.2zM2.2 3c1.6 2.8 3.4 4 5.8 4s4.2-1.2 5.8-4M5 13v-2.4M11 13v-2.4'),
  people: SCP_I.users,
  character: SCP_I.face,
  picture: SCP_I.image,
  // 集数 / 结构那一格：一条胶片
  frames: SCP_I.film,
  search: scpPath('M7 2.6a4.4 4.4 0 1 1 0 8.8 4.4 4.4 0 0 1 0-8.8M10.2 10.2l3.4 3.4'),
  edit: scpPath('M10.4 2.8l2.8 2.8-6.8 6.8-3.2.4.4-3.2zM9 4.2 11.8 7M9.2 13.4h4.4'),
  add: SCP_I.plus,
  minus: scpPath('M3 8h10'),
  close: SCP_I.x,
})

// ---------------------------------------------------------------- 模式

function scpMode() {
  if (agtS) return (agtS.screenplay && agtS.screenplay.mode) || (agtS.director ? 'director' : '')
  return scpModeNew
}
/** 剧本创作那两支（原创 / 改编）。导演分镜也是非空的模式值，判「剧本」要用这个，别用 scpMode() 的真假 */
function scpIsScript(m) { return m === 'create' || m === 'adapt' }
/** 输入栏露「选择剧本模型」那颗的模式：剧本两支 + 导演分镜 */
function scpHasModelPick(m) { return scpIsScript(m) || m === 'director' }
function scpModeLabel(m) { return m === 'create' ? '剧本创作 · 原创' : m === 'adapt' ? '剧本创作 · 改编' : m === 'director' ? '导演分镜' : '自由创作' }
/** 占位符。自由创作回空串 = 用原来那句 */
function scpPh() {
  const m = scpMode()
  return m === 'create' ? '输入你的剧本想法...' : m === 'adapt' ? '输入你的改编想法...' : m === 'director' ? '选几个视频节点，或者直接说你的想法…' : ''
}

function scpModeBtnHtml() {
  return ("<button class=\"a-tb scp-mb\" id=\"scpModeBtn\" aria-label=\"" + (window.popH?window.popH("editing:switchMode"):"切换模式") + "\"><b>") + esc(scpModeLabel(scpMode())) + '</b>' + SCP_I.down + '</button>'
}

/*
 * 「选择剧本模型」（2026-09-30 用户拍板）：剧本那两支和导演分镜才有，
 * 钮上印当前那个的名字 + ⌄；浮层钉在钮正上方、间隔 8，宽 370、内距 16，标题「选择模型」，
 * 每行：40 方的图标格 + 名字 14/500 + 右侧对勾 + 一行说明 12/18。点一行 = 这条会话从下一句起换底座，不开新对话
 * （剧本的检查点、写到第几集都挂在这条会话上，换人开新对话等于把写了一半的剧本扔了 —— 所以不照「让谁跑」那条）。
 *
 * 2026-10-08 用户拍板：清单就是后台助手那一批（和自由创作「让谁跑」同一份），收费也同一套。
 * 服务端下发 specs.scriptModels：key 是助手 id、名字、说明（后台角标）、标签、认证锁；第一位是默认。
 * 名字后面那排标记和「让谁跑」画法一样；锁着的那位（仅认证用户）灰掉点不了。付费助手没充值，服务端回 402，toast 原话。
 */
/* 新对话还没建时在这颗里挑的那位（只在这一页里记）。原来存 localStorage，10-09 起默认交给「偏好」：
   两处都记「下次默认谁」会打架，而且 10-08 换成助手 id 之后本机存着的老 key 已经全失效了 */
let scpModelNew = ''
function scpModels() { return (specs && specs.scriptModels) || [] }
function scpModelNow() {
  const L = scpModels()
  const own = agtS && (agtS.screenplay || agtS.director)
  const k = own ? own.scriptModel : scpModelNew
  const pref = !own && typeof agtPrefPersona === 'function' ? agtPrefPersona() : null
  return L.find((m) => m.key === k) || (pref && L.find((m) => m.key === pref.key)) || L[0] || null
}
function scpModelBtnHtml() {
  const m = scpModelNow()
  if (!scpHasModelPick(scpMode()) || !m) return ''
  return '<button class="a-tb scp-mb scp-mdb' + (scpMode() === 'director' ? ' wide' : '') + ("\" id=\"scpMdlBtn\" aria-label=\"" + (window.popH?window.popH("editing:selectScriptModel"):"选择剧本模型") + "\" aria-haspopup=\"menu\"><b title=\"") + esc(m.label) + '">' + esc(m.label) + '</b>' + SCP_I.down + '</button>'
}
function scpModelPopHtml() {
  const cur = scpModelNow()
  return ("<div class=\"scp-mdp\" id=\"scpMdl\" role=\"menu\"><div class=\"scp-mdh\">" + (window.popH?window.popH("workbench:chooseModel"):"选择模型") + "</div>")
    + scpModels().map((m) => '<button type="button" class="scp-mdi" data-scp-mdl="' + esc(m.key) + '" aria-pressed="' + (cur && cur.key === m.key) + '"'
      + (m.locked ? (" disabled title=\"" + (window.popH?window.popH("editing:certifiedOnly"):"仅供认证用户使用") + "\"") : '') + '>'
      + '<span class="scp-mdic">' + esc(Array.from(m.label)[0] || '') + '</span>'
      + '<span class="scp-mdt"><span class="scp-mdn"><b>' + esc(m.label) + '</b>'
      + (m.tag || m.certified ? '<span class="a-who-marks">' + (m.tag ? '<span class="a-tg">' + esc(m.tag) + '</span>' : '')
        + (m.certified ? ("<span class=\"a-gem\" title=\"" + (window.popH?window.popH("editing:certifiedOnlyShort"):"仅认证用户可用") + "\">◆</span>") : '') + '</span>' : '')
      + agtModelTestBadge(m.testFailure)
      + '<span class="scp-mdck">' + (cur && cur.key === m.key ? SCP_I.check : '') + '</span></span>'
      + (m.description ? '<span class="scp-mdd">' + esc(m.description) + '</span>' : '') + '</span></button>').join('')
    + '</div>'
}
async function scpPickModel(key) {
  agtTogglePop('')
  const cur = scpModelNow()
  if (cur && cur.key === key) return
  const own = agtS && (agtS.screenplay || agtS.director)
  if (own) {
    if (agtRun) return toast(((window.popT?window.popT("editing:waitModelChange"):"正在生成，跑完再换模型")), true)
    try {
      await api('/agent/sessions/' + agtS.id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scriptModel: key }) })
      own.scriptModel = key
    } catch (err) { return toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  } else {
    scpModelNew = key
  }
  agtDraw()
}

function scpModeMenuHtml() {
  const m = scpMode()
  const ck = (on) => '<span class="scp-ck">' + (on ? SCP_I.check : '') + '</span>'
  const lb = (t) => '<span class="scp-ml">' + t + '</span>'
  // 二级是整张菜单的子元素（不是「剧本创作」那一行的），这样它钉在菜单顶上、和一级顶端对齐
  return '<div class="scp-mm" id="scpMode" role="menu">'
    + '<div class="scp-mi" data-scp-mode="" role="menuitem">' + ck(!m) + lb('自由创作') + '</div>'
    + '<div class="scp-mi" data-scp-parent="1" role="menuitem" aria-haspopup="menu">' + ck(scpIsScript(m)) + lb('剧本创作') + '<span class="scp-ar">' + SCP_I.chev + '</span></div>'
    // 第三格（菜单 160×122 = 三行 36 + 上下 6 内距 + 1px 边）
    + '<div class="scp-mi" data-scp-mode="director" role="menuitem">' + ck(m === 'director') + lb('导演分镜') + '</div>'
    + '<div class="scp-sub" id="scpSub" role="menu">'
    + '<div class="scp-mi" data-scp-mode="create" role="menuitem">' + lb('原创剧本') + (m === 'create' ? '<span class="scp-ck">' + SCP_I.check + '</span>' : '') + '</div>'
    + '<div class="scp-mi" data-scp-mode="adapt" role="menuitem">' + lb('故事改编') + (m === 'adapt' ? '<span class="scp-ck">' + SCP_I.check + '</span>' : '') + '</div>'
    + '</div></div>'
}

/** 二级开合。开的时候看右边放不放得下，放不下翻到左边（flip padding 8） */
function scpSubOpen(on) {
  const mm = $('#scpMode'), sub = $('#scpSub')
  if (!mm || !sub) return
  mm.classList.toggle('scp-subon', Boolean(on))
  const par = mm.querySelector('[data-scp-parent]')
  if (par) par.classList.toggle('scp-open', Boolean(on))
  if (!on) return
  sub.classList.remove('scp-flip')
  if (sub.getBoundingClientRect().right > innerWidth - 8) sub.classList.add('scp-flip')
}

/** 浮层钉在自己那颗钮的正上方（agtPopPos 只认同一个 offsetParent 里的钮，这颗钮在 .a-inwrap 里）。
 *  右边出界就往左推回来（「选择剧本模型」那张 370 宽，比抽屉右半截宽） */
function scpPos(pid, bid) {
  const p = $('#' + pid), b = $('#' + bid)
  if (!p || !b || !p.offsetParent) return
  const f = p.offsetParent.getBoundingClientRect(), r = b.getBoundingClientRect()
  p.style.left = Math.max(4, Math.min(Math.round(r.left - f.left), Math.round(f.width - p.offsetWidth - 4))) + 'px'
  p.style.bottom = Math.round(f.bottom - r.top + 8) + 'px'
}

/**
 * 换模式。**已经说过话的会话不能中途换 agent**（两个 agent 的工具表不重叠），
 * 所以换 = 开一条新对话，同「让谁跑」那颗的换人（agtPickWho）。旧的在历史里翻得回来。
 */
async function scpPickMode(m) {
  m = m || ''
  if (m === scpMode()) return
  // 剧本设定 / 原稿 / 改编设定**不清**：切走再切回来还在，只在带着它发出第一句之后才用掉
  scpModeNew = m
  if (agtS) {
    const back = await scpLatestOf(m)
    if (back && back.id !== agtS.id) {
      await window.agtOpen(back.id)
      toast('回到了最近的' + scpFamilyName(m) + ((window.popT?window.popT("workflow:dialogue"):"对话")) + (back.title ? '「' + back.title + '」' : '') + '；要另开一条点「新建对话」')
      return
    }
    await window.agtNew()
  }
  scpModeNew = m
  agtDraw()
  if (scpIsScript(m)) scpLoadCfg()
  if (m === 'director') dirLoadRoles()
}

/** 三类对话：剧本创作（原创 / 改编）、导演分镜、自由创作 */
function scpFamilyOf(m) { return scpIsScript(m) ? 'script' : m === 'director' ? 'director' : 'omni' }
function scpFamilyName(m) { const f = scpFamilyOf(m); return f === 'script' ? '剧本创作' : f === 'director' ? '导演分镜' : '自由创作' }
/** 这张画布上某一类里最近说过话的那条对话；拉不到列表或一条都没有就是 null */
async function scpLatestOf(m) {
  let list = []
  try { list = await api('/agent/sessions?filmId=' + encodeURIComponent(filmId)) } catch (err) { return null }
  const want = scpFamilyOf(m)
  const famOf = (s) => (s.screenplay ? 'script' : s.director ? 'director' : 'omni')
  return list.filter((s) => famOf(s) === want && (!s.canvasId || !canvasId || s.canvasId === canvasId))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null
}

async function scpLoadCfg() {
  if (scpCfg) return scpCfg
  if (!scpCfgLoading) {
    scpCfgLoading = api('/screenplay/presets').then((d) => { scpCfg = d; return d })
      .catch(() => null).finally(() => { scpCfgLoading = null })
  }
  const d = await scpCfgLoading
  if (d && scpMode() === 'create' && !agtMsgs.length) agtLogDraw()
  return d
}

function scpHotOn() {
  try { return localStorage.getItem('popxtv.scp.hot') !== '0' } catch (e) { return true }
}

// ---------------------------------------------------------------- 芯片（输入框第一行）

const SCP_RM = { preset: '去掉剧本设定', adapt: '去掉改编设定', src: '去掉剧本文件' }
function scpChip(k, ico, label, removable, busy) {
  const rm = SCP_RM[k] || '移除'
  return '<span class="scp-chip' + (busy ? ' scp-busy' : '') + '" data-scp-chip="' + k + '" contenteditable="false">'
    + ico + '<span>' + esc(label) + '</span>'
    + (removable ? '<span class="scp-x" data-scp-rm="' + k + '" role="button" title="' + rm + '" aria-label="' + rm + '">' + SCP_I.x + '</span>' : '') + '</span>'
}

function scpAdaptSummary() {
  if (!scpAdaptSet) return ''
  return [scpAdaptSet.dir, scpAdaptSet.eps ? scpAdaptSet.eps + ' 集' : ''].filter(Boolean).join(' · ')
}

function scpChipsHtml() {
  const m = scpMode()
  const out = []
  // 这三样只跟第一句走：对话一建起来就不露（仅草稿），没用掉的值留着给下一条新对话
  if (m === 'create' && !agtS) {
    out.push(scpPreset
      ? scpChip('preset', SCP_I.script, '剧本设定：' + scpPreset.summary, true)
      : scpChip('preset', SCP_I.script, '剧本设定器', false))
  }
  if (m === 'adapt' && !agtS) {
    out.push(scpSource
      ? scpChip('src', SCP_I.doc, scpSource.uploading ? '剧本上传中…' : scpSource.name, !scpSource.uploading, scpSource.uploading)
      : scpChip('src', SCP_I.upload, '上传剧本', false))
    out.push(scpChip('adapt', SCP_I.branch, scpAdaptSet ? '改编设定：' + scpAdaptSummary() : '改编设定', Boolean(scpAdaptSet)))
  }
  if (scpSelRef) out.push(scpChip('sel', SCP_I.doc, scpSelRef.label, true))
  return '<div class="scp-chips" id="scpChips">' + out.join('') + '</div>'
}

function scpChipsSync() {
  const box = $('#scpChips')
  if (box) {
    box.outerHTML = scpChipsHtml()
    scpChipsBind()
  }
  agtSendSync()
}

function scpChipsBind() {
  const box = $('#scpChips')
  if (!box) return
  for (const c of box.querySelectorAll('[data-scp-chip]')) {
    c.onmousedown = (e) => e.preventDefault()
    c.onclick = (e) => {
      e.stopPropagation()
      const rm = e.target.closest && e.target.closest('[data-scp-rm]')
      const k = c.dataset.scpChip
      if (rm) {
        if (k === 'preset') scpPreset = null
        if (k === 'src') scpSource = null
        if (k === 'adapt') { scpAdaptSet = null; if (agtPop === 'scpadapt') agtTogglePop('') }
        if (k === 'sel') scpSelRef = null
        scpChipsSync()
        if (k === 'adapt') scpApSync()
        return
      }
      if (k === 'preset') scpDlgOpen(null)
      if (k === 'src' && !scpSource) scpPickSource()
      if (k === 'adapt') agtTogglePop('scpadapt')
    }
  }
}

/**
 * 一个字没打、只挂着芯片，能不能发。只有划选能：它是插进输入框的行内标签。
 * 剧本设定 / 原稿 / 改编设定是发出那一刻才拼进去的，判能不能发时不算 ——
 * 设定器点完确认，发送钮还是灰的，停在对话上等人写一句想法（2026-10-09：
 * 原来亮着，一点就开跑）。发送闸只读输入框内容。
 */
function scpSaysAlone() {
  return Boolean(scpSelRef)
}
/* 原稿还在传：只挡改编草稿里的发送（原稿只跟那一句走）；切去别的模式说话不受它影响（「上传中 + 没有会话」才拦） */
function scpUploading() { return Boolean(scpSource && scpSource.uploading && scpMode() === 'adapt' && !agtS) }

/**
 * 发送时拼进这句话的上下文（agtCompose 调）。服务端剧本创作的系统提示认这几个方括号开头：
 * ［剧本设定］［原稿］［改编设定］［划选］（screenplay-agent.ts 的 screenplayInstructions）。
 * 消息通道只有文本，scriptPreset / file 都拼进这句话 ——
 * **preset 发的是中文显示值，不是 key**。
 */
function scpCompose() {
  const lines = [], notes = []
  const m = scpMode()
  let styleImage = ''
  /* 剧本设定 / 原稿 / 改编设定只跟这条对话的第一句走（发这一句时会话刚建好，所以按「还没有用户消息」判），
     而且只用掉这一句真带走的那几样 —— 自由创作里发话不碰剧本设定，它留着等下一条剧本对话 */
  const first = !agtMsgs.some((x) => x.k === 'u')
  const usePreset = first && m === 'create' && scpPreset
  const useSrc = first && m === 'adapt' && scpSource && scpSource.path
  const useAdapt = first && m === 'adapt' && scpAdaptSet
  if (usePreset) {
    lines.push('［剧本设定］' + scpPreset.detail)
    notes.push('剧本设定：' + scpPreset.summary)
    styleImage = scpPreset.styleImage || ''
  }
  if (useSrc) {
    lines.push('［原稿］' + scpSource.name + ' → 工作区路径 ' + scpSource.path)
    notes.push('剧本：' + scpSource.name)
  }
  if (useAdapt) {
    lines.push('［改编设定］' + [scpAdaptSet.dir ? '改编方向：' + scpAdaptSet.dir : '', scpAdaptSet.eps ? '集数：' + scpAdaptSet.eps + ' 集' : ''].filter(Boolean).join('；'))
    notes.push('改编设定：' + scpAdaptSummary())
  }
  if (scpSelRef) {
    const s = scpSelRef
    const at = s.lineStart === s.lineEnd ? '第 ' + s.lineStart + ' 行' : '第 ' + s.lineStart + '-' + s.lineEnd + ' 行'
    lines.push('［划选］文件 ' + s.path + '（' + s.fileName + '）' + at + '，原文：「' + String(s.text).slice(0, 800) + '」')
    notes.push('划选：' + s.label)
  }
  if (usePreset) scpPreset = null
  if (useSrc) scpSource = null
  if (useAdapt) scpAdaptSet = null
  scpSelRef = null
  scpChipsSync()
  return { ctx: lines.length ? '\n\n' + lines.join('\n') : '', note: notes.join('\n'), styleImage }
}

// ---------------------------------------------------------------- 故事改编：上传原稿 + 改编设定

function scpPickSource() {
  const inp = document.createElement('input')
  inp.type = 'file'
  inp.accept = '.pdf,.txt,.md,.markdown,.doc,.docx,.zip'
  inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) scpUpload(f) }
  inp.click()
}

/* 传的是 zip（10-11 用户拍板）：列出包里的文档让用户勾 —— 像正文的服务端已经勾好，猜对了点一下「确定」。
   回勾上的包内路径；取消（按钮 / Esc / 点遮罩）回 null。包里都在同一个顶层文件夹时，行里省掉那一截 */
function scpZipPick(entries) {
  return new Promise((done) => {
    const old = document.getElementById('scpz')
    if (old) old.remove()
    const segs = entries.map((e) => e.path.split('/'))
    const top = segs.every((p) => p.length > 1 && p[0] === segs[0][0]) ? segs[0][0].length + 1 : 0
    const size = (n) => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
    const wrap = document.createElement('div')
    wrap.id = 'scpz'
    wrap.setAttribute('role', 'dialog')
    wrap.setAttribute('aria-modal', 'true')
    wrap.innerHTML = ("<div class=\"scp-zb\"><div class=\"scp-zh\">" + (window.popH?window.popH("workflow:chooseOriginal"):"选择原稿") + "</div><div class=\"scp-zs\">" + (window.popH?window.popH("workflow:combineSelectedFiles"):"勾选的文件按顺序合成一份") + "</div><div class=\"scp-zl\">")
      + entries.map((e, i) => '<label class="scp-zr' + (e.note ? ' off' : '') + '" title="' + esc(e.path) + '">'
        + '<input type="checkbox" data-i="' + i + '"' + (e.pick ? ' checked' : '') + (e.note ? ' disabled' : '') + '>'
        + '<span class="scp-zn">' + esc(e.path.slice(top)) + '</span><em>' + esc(e.note || size(e.size)) + '</em></label>').join('')
      + ("</div><div class=\"scp-zf\"><button class=\"scp-zbt scp-zno\" type=\"button\">" + (window.popH?window.popH("workbench:cancel"):"取消") + ("</button><button class=\"scp-zbt scp-zok\" type=\"button\">" + (window.popH?window.popH("workflow:confirm"):"确定") + "</button></div></div>"))
    document.body.appendChild(wrap)
    const ok = wrap.querySelector('.scp-zok')
    const boxes = [...wrap.querySelectorAll('input[data-i]')]
    let shut = false
    const sync = () => { ok.disabled = !boxes.some((b) => b.checked) }
    const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(null) } }
    const close = (v) => {
      if (shut) return
      shut = true
      document.removeEventListener('keydown', key, true)
      wrap.classList.remove('scp-in')
      setTimeout(() => wrap.remove(), 200)
      done(v)
    }
    wrap.addEventListener('change', sync)
    wrap.addEventListener('mousedown', (ev) => { if (ev.target === wrap) close(null) })
    wrap.querySelector('.scp-zno').onclick = () => close(null)
    ok.onclick = () => close(boxes.filter((b) => b.checked).map((b) => entries[+b.dataset.i].path))
    document.addEventListener('keydown', key, true)
    sync()
    requestAnimationFrame(() => wrap.classList.add('scp-in'))
    ok.focus()
  })
}

function scpB64(f) {
  return new Promise((ok, no) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).split(',')[1] || '')
    r.onerror = () => no(new Error(((window.popT?window.popT("editing:readFileFailed"):"读文件失败"))))
    r.readAsDataURL(f)
  })
}

async function scpUpload(f) {
  if (!/\.(pdf|txt|md|markdown|doc|docx|zip)$/i.test(f.name)) return toast(((window.popT?window.popT("editing:scriptFormats"):"剧本仅支持 pdf / txt / md / doc / docx / zip")), true)
  if (f.size > 20 * 1024 * 1024) return toast(((window.popT?window.popT("editing:scriptSize"):"剧本文件不能超过 20MB")), true)
  const mine = { name: f.name, uploading: true }
  scpSource = mine
  scpChipsSync()
  try {
    const data = await scpB64(f)
    const url = '/films/' + encodeURIComponent(filmId) + '/screenplay/source'
    let r = await post(url, { name: f.name, data })
    if (scpSource !== mine) return
    /* zip：服务端先回包里的文档清单，勾完再把同一个包连同勾选传一次（服务端不暂存包，见 server.ts 那条路由） */
    if (r.entries) {
      const pick = await scpZipPick(r.entries)
      if (scpSource !== mine) return
      if (!pick) { scpSource = null; scpChipsSync(); return }
      r = await post(url, { name: f.name, data, pick })
      if (scpSource !== mine) return
    }
    scpSource = { name: r.name || f.name, path: r.path, chars: r.chars }
  } catch (err) {
    if (scpSource === mine) scpSource = null
    toast(err.message || ((window.popT?window.popT("editing:scriptUploadFailed"):"剧本上传失败")), true)
  }
  scpChipsSync()
}

function scpApHtml() {
  if (scpMode() !== 'adapt') return ''
  const a = scpAdaptSet || { dir: '', eps: SCP_AD_EPS[2] }
  return '<div class="scp-ap" id="scpAp">'
    + ("<div class=\"scp-aph\">" + (window.popH?window.popH("editing:adaptDirection"):"改编方向") + "</div><div class=\"scp-dirs\">")
    + SCP_ADAPT_DIRS.map((d) => '<button class="scp-dir' + (a.dir === d ? ' on' : '') + '" data-scp-dir="' + d + '">' + scpLabel(d) + '</button>').join('')
    + ("</div><div class=\"scp-aph\">" + (window.popH?window.popH("editing:episodes"):"集数") + "</div><div class=\"scp-eprow\">")
    + '<input type="range" min="' + SCP_AD_EPS[0] + '" max="' + SCP_AD_EPS[1] + '" step="1" value="' + a.eps + '" id="scpApR">'
    + '<span class="scp-epn"><input id="scpApN" value="' + a.eps + '" inputmode="numeric" maxlength="3">集</span></div></div>'
}

function scpApSync() {
  const ap = $('#scpAp')
  if (!ap) return
  const a = scpAdaptSet || { dir: '', eps: SCP_AD_EPS[2] }
  for (const b of ap.querySelectorAll('[data-scp-dir]')) b.classList.toggle('on', b.dataset.scpDir === a.dir)
  const r = $('#scpApR'), n = $('#scpApN')
  if (r && document.activeElement !== r) r.value = a.eps
  if (n && document.activeElement !== n) n.value = a.eps
}

function scpApBind() {
  const ap = $('#scpAp')
  if (!ap) return
  const set = (patch) => {
    scpAdaptSet = Object.assign({ dir: '', eps: SCP_AD_EPS[2] }, scpAdaptSet || {}, patch)
    scpApSync()
    scpChipsSync()
  }
  for (const b of ap.querySelectorAll('[data-scp-dir]')) {
    b.onclick = () => set({ dir: (scpAdaptSet && scpAdaptSet.dir === b.dataset.scpDir) ? '' : b.dataset.scpDir })
  }
  const r = $('#scpApR'), n = $('#scpApN')
  if (r) r.oninput = () => set({ eps: Number(r.value) })
  if (n) n.oninput = () => {
    const v = Math.max(SCP_AD_EPS[0], Math.min(SCP_AD_EPS[1], Math.round(Number(n.value) || 0)))
    if (n.value.trim() && v) set({ eps: v })
  }
}

// ---------------------------------------------------------------- 空态

/** 原创那支的空态：「从爆款题材开始」+ 8 颗预设。改编那支空着 */
function scpEmptyHtml() {
  const m = scpMode()
  if (m === 'director') return dirEmptyHtml()
  if (m !== 'create') return '<div class="a-empty scp-empty"></div>'
  if (!scpCfg) { scpLoadCfg(); return '<div class="a-empty scp-empty"></div>' }
  const hot = scpHotOn() ? ((scpCfg.scriptPreset && scpCfg.scriptPreset.hotPresets) || []).slice(0, 8) : []
  return '<div class="a-empty scp-empty"><span class="scp-eico">' + SCP_I.script + ("</span><div class=\"scp-et\">" + (window.popH?window.popH("editing:popularGenre"):"从爆款题材开始") + "</div>")
    + (hot.length ? '<div class="scp-hots">' + hot.map((h, i) => '<button class="scp-hot" data-scp-hot="' + esc(h.key) + '"><i>#' + (i + 1) + '</i>' + esc(h.name) + '</button>').join('') + '</div>' : '')
    + '</div>'
}

/**
 * 自由创作空态底下那几行：
 * 剧本那两行，加导演分镜那一行 —— 画布上有节点时是「批量优化提示词」（填「@ 帮我优化提示词」），
 * 空画布是「批量创建分镜」（填一句「我的想法是[...]…」）。点了切到导演分镜、只填不发。
 */
function scpEntriesHtml() {
  const has = Boolean(data && data.graph && data.graph.nodes && data.graph.nodes.length)
  return '<div class="scp-entries">'
    + '<button class="scp-entry" data-scp-entry="create">' + SCP_I.script + ((window.popH?window.popH("workflow:originalFromGenre"):"挑个热门题材，写一部原创剧本") + "<em>→</em></button>")
    + '<button class="scp-entry" data-scp-entry="adapt">' + SCP_I.pen + ((window.popH?window.popH("workflow:adaptStory"):"上传故事来改编") + "<em>→</em></button>")
    + '<button class="scp-entry" data-dir-entry="' + (has ? 'optimize' : 'storyboard') + '">' + SCP_I.frames + (has ? '批量优化提示词' : '批量创建分镜') + '<em>→</em></button></div>'
}

// ---------------------------------------------------------------- 检查点表单（ask_human 的 questions）

/** 还悬着的那张表单：最后一条问答带 form、没答过、之后没有用户消息 */
function scpFormMsg() {
  for (let i = agtMsgs.length - 1; i >= 0; i--) {
    const m = agtMsgs[i]
    if (m.k === 'u') return null
    if (m.k === 'qa' && m.form && m.form.length) return (m.done || (m.replay && !m.open)) ? null : m
  }
  return null
}

function scpFormOk(page) {
  const f = scpFormAns
  if (!f) return false
  const q = f.m.form[page], a = f.ans[page]
  if (!a.sel.length) return false
  return a.sel.every((k) => q.options[k] && (q.options[k].type !== 'input' || a.text.trim()))
}

function scpFormHtml() {
  const f = scpFormAns, n = f.m.form.length, q = f.m.form[f.page], a = f.ans[f.page]
  const last = f.page === n - 1
  /* 选项前那一格：单选是编号，多选是复选框（多选时 16 方框、勾上填满带对勾，不写编号） */
  const multi = q.mode === 'multi'
  const mark = (k) => multi
    ? '<i class="scp-on scp-ck">' + (a.sel.includes(k) ? '<svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.2l2 2 4-4.4"/></svg>' : '') + '</i>'
    : '<i class="scp-on">' + (k + 1) + '</i>'
  return '<div class="scp-form">'
    + '<div class="scp-fh"><span class="scp-fq">' + esc(q.question) + '</span>'
    + (n > 1 ? '<span class="scp-pg"><button data-scp-pg="-1"' + (f.page ? '' : ' disabled') + (" aria-label=\"" + (window.popH?window.popH("editing:previousQuestion"):"上一题") + "\">") + SCP_I.left + '</button>'
      + (f.page + 1) + '/' + n + '<button data-scp-pg="1"' + (last ? ' disabled' : '') + (" aria-label=\"" + (window.popH?window.popH("editing:nextQuestion"):"下一题") + "\">") + SCP_I.right + '</button></span>' : '')
    + '</div><div class="scp-opts">'
    + q.options.map((o, k) => o.type === 'input'
      ? '<div class="scp-opt' + (a.sel.includes(k) ? ' on' : '') + '" data-scp-opt="' + k + '">' + mark(k)
        + '<input data-scp-in="' + k + '" placeholder="' + esc(o.content) + '" value="' + esc(a.text) + '"></div>'
      : '<button class="scp-opt' + (a.sel.includes(k) ? ' on' : '') + '" data-scp-opt="' + k + '">' + mark(k) + '<span>' + esc(o.content) + '</span></button>').join('')
    + ("</div><div class=\"scp-ff\"><button class=\"scp-ign\" data-scp-ign=\"1\">" + (window.popH?window.popH("workflow:ignore"):"忽略") + "</button>")
    + '<button class="scp-go" data-scp-go="1"' + (scpFormOk(f.page) ? '' : ' disabled') + '>' + (last ? '提交' : '继续') + '</button></div></div>'
}

/*
 * 输入框位置一次只占一张卡，先后：
 * 交接卡 > 切换对话卡（screenplaySwitchSession*）> 检查点表单（> 计费卡，我们的计费卡画在消息流里）。
 */

/** 还悬着的交接卡：最后一张没点过、之后没有用户消息 */
function scpHoMsg() {
  for (let i = agtMsgs.length - 1; i >= 0; i--) {
    const m = agtMsgs[i]
    if (m.k === 'u') return null
    // 回放出来的也算：刷新之后没点过、之后没人说话的那张照样摆回输入框位置
    if (m.k === 'ho') return m.done || m.stay ? null : i
  }
  return null
}

/** 编辑器开着、眼前这条对话不是这张剧本的、也没点过「继续在这里对话」 → 该问要不要切 */
let scpSwStay = ''
function scpSwKey() {
  if (!scpEd) return ''
  const sid = scpLinkedSid()
  if (!sid || (agtS && agtS.id === sid)) return ''
  const k = scpEd.nodeId + ':' + (agtS ? agtS.id : '') + ':' + sid
  return k === scpSwStay ? '' : k
}

function scpSwHtml() {
  const dis = agtRun ? ' disabled' : ''
  return ("<section class=\"scp-ho scp-blk\" aria-live=\"polite\"><b class=\"scp-hot1\">" + (window.popH?window.popH("workflow:returnToScriptChat"):"回到这部剧本的对话？") + "</b>")
    + ("<p class=\"scp-hop\">" + (window.popH?window.popH("workflow:returnToScriptChatHelp"):"这部剧本是在另一段对话里写的，回到那里就能接着改。") + "</p>")
    + '<div class="scp-hof"><button class="scp-hon" data-scp-sw="stay"' + dis + (">" + (window.popH?window.popH("workflow:stayHere"):"留在这里") + "</button>")
    + '<button class="scp-hob" data-scp-sw="go"' + dis + (">" + (window.popH?window.popH("workflow:returnToConversation"):"回到那段对话") + "</button></div></section>")
}

/** 还悬着的确认卡（花钱那张）：最后一张没点过、之后没有用户消息 */
function scpCfMsg() {
  for (let i = agtMsgs.length - 1; i >= 0; i--) {
    const m = agtMsgs[i]
    if (m.k === 'u') return null
    if (m.k === 'cf') return m.done ? null : i
  }
  return null
}

/*
 * 生成确认卡，画在输入框的位置（「N 个素材提示词已预备，是否确认生成？」那张 374×160 的卡
 * 占住输入区，对话流里只留一行「询问中」；点「取消」输入框才回来）。字段是我们的：张数和种类从卡 id 数出来，
 * 价钱是服务端估的点数。剧本那张按集计费卡同一个位置，形状照 scpBillHtml。
 */
function scpCfKind(ids) {
  const kinds = new Set(ids.map((id) => { const n = nodeById(id); return n ? n.type : '' }))
  if (kinds.size !== 1) return '素材'
  const k = [...kinds][0]
  return k === 'image' ? '图片' : k === 'video' ? '视频' : k === 'audio' ? '音频' : '素材'
}
function scpCfHtml(m, i) {
  if (m.kind === 'script_episode') return scpBillHtml(m, i).replace('class="scp-bill"', 'class="scp-bill scp-blk"')
  const ids = agtRvIds(m)
  const known = m.points !== null && m.points !== undefined
  const title = ids.length ? ids.length + ' 张' + scpCfKind(ids) + '卡等着生成，确认吗？' : m.label
  return '<section class="scp-bill scp-blk" aria-live="polite"><div class="scp-bt">' + esc(title) + '</div>'
    + '<div class="scp-bn">' + (known ? '预计消耗 ' + esc(String(m.points)) + ' 点' : '估不出价，按实际扣点')
    + (ids.length ? '，<a class="scp-brv" onclick="agtReview(' + i + (")\">" + (window.popH?window.popH("workflow:reviewPrompts"):"逐张看提示词") + "</a>") : '') + '</div>'
    + '<div class="scp-bf2"><label class="scp-bauto"><input type="checkbox" id="agtCfAuto' + i + ("\">" + (window.popH?window.popH("workflow:autoConfirmConversation"):"本对话自动确认") + "</label>")
    + '<span class="scp-bfb"><button class="scp-bno" onclick="agtDrop(' + i + (")\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button>")
    + '<button class="scp-bgo" onclick="agtConfirm(' + i + ')">确认生成' + (known ? ' <i class="scp-bpt">⚡' + esc(String(m.points)) + '</i>' : '') + '</button></span></div></section>'
}

function scpFormSync() {
  const box = $('#scpForm'), foot = $('#agt .a-foot')
  if (!box || !foot) return
  const ho = agtRun ? null : scpHoMsg()
  const sw = ho === null ? scpSwKey() : ''
  const m = ho !== null || sw || agtRun ? null : scpFormMsg()
  // 优先级：交接 > 切换对话 > 表单 > 计费卡
  const cf = ho !== null || sw || m || agtRun ? null : scpCfMsg()
  /* 最后一档：「你想做什么？」那张 Skill 助手入口卡（排在计费卡后面；canvas.ts 的 agtSkIntakeOpen） */
  const ik = ho !== null || sw || m || cf !== null || agtRun ? null : agtSkIntake
  foot.classList.toggle('scp-asking', ho !== null || Boolean(sw) || Boolean(m) || cf !== null || Boolean(ik))
  if (ho !== null) { box.innerHTML = scpHoCard(agtMsgs[ho], ho); scpFormAns = null; return }
  if (cf !== null) { box.innerHTML = scpCfHtml(agtMsgs[cf], cf); scpFormAns = null; return }
  if (sw) {
    box.innerHTML = scpSwHtml()
    scpFormAns = null
    for (const b of box.querySelectorAll('[data-scp-sw]')) {
      b.onclick = async () => {
        if (b.dataset.scpSw === 'stay') { scpSwStay = sw; scpFormSync(); return }
        b.disabled = true
        await window.agtOpen(scpLinkedSid())
        scpFormSync()
      }
    }
    return
  }
  const fm = m || ik
  if (!fm) { box.innerHTML = ''; scpFormAns = null; return }
  // 入口卡默认选中第一项；问答表单照旧一项不选
  if (!scpFormAns || scpFormAns.m !== fm) scpFormAns = { m: fm, page: 0, ans: fm.form.map(() => ({ sel: fm.intake ? [0] : [], text: '' })) }
  const ae = document.activeElement
  const had = ae && ae.dataset ? ae.dataset.scpIn : undefined
  box.innerHTML = scpFormHtml()
  scpFormBind(box)
  if (had !== undefined) {
    const i = box.querySelector('[data-scp-in="' + had + '"]')
    if (i) { i.focus(); i.selectionStart = i.value.length }
  }
}

function scpFormBind(box) {
  const f = scpFormAns
  for (const b of box.querySelectorAll('[data-scp-pg]')) {
    b.onclick = () => { f.page = Math.max(0, Math.min(f.m.form.length - 1, f.page + Number(b.dataset.scpPg))); scpFormSync() }
  }
  for (const o of box.querySelectorAll('[data-scp-opt]')) {
    o.onclick = () => {
      const k = Number(o.dataset.scpOpt), q = f.m.form[f.page], a = f.ans[f.page]
      if (q.mode === 'multi') a.sel = a.sel.includes(k) ? a.sel.filter((x) => x !== k) : a.sel.concat(k)
      else a.sel = [k]
      scpFormSync()
      if (q.options[k].type === 'input') {
        const i = $('#scpForm [data-scp-in="' + k + '"]')
        if (i) i.focus()
      }
    }
  }
  for (const i of box.querySelectorAll('[data-scp-in]')) {
    i.onclick = (e) => e.stopPropagation()
    i.onfocus = () => {
      const k = Number(i.dataset.scpIn), q = f.m.form[f.page], a = f.ans[f.page]
      if (a.sel.includes(k)) return
      a.sel = q.mode === 'multi' ? a.sel.concat(k) : [k]
      for (const x of box.querySelectorAll('.scp-opt')) x.classList.toggle('on', a.sel.includes(Number(x.dataset.scpOpt)))
    }
    i.oninput = () => {
      f.ans[f.page].text = i.value
      const go = box.querySelector('[data-scp-go]')
      if (go) go.disabled = !scpFormOk(f.page)
    }
    i.onkeydown = (e) => {
      if (imeKey(e)) return
      if (e.key === 'Enter') {
        e.preventDefault()
        const go = box.querySelector('[data-scp-go]')
        if (go && !go.disabled) go.click()
      }
    }
  }
  const ign = box.querySelector('[data-scp-ign]')
  if (ign) ign.onclick = () => {
    if (f.m.intake) { agtSkIntake = null; scpFormAns = null; scpFormSync(); const inp = $('#agtIn'); if (inp) inp.focus(); return }
    f.m.done = '（已忽略）'
    scpFormAns = null
    agtLogDraw()
    const inp = $('#agtIn')
    if (inp) inp.focus()
  }
  const go = box.querySelector('[data-scp-go]')
  if (go) go.onclick = () => {
    if (!scpFormOk(f.page)) return
    if (f.page < f.m.form.length - 1) { f.page++; scpFormSync(); return }
    scpFormSubmit()
  }
}

/** 交表：一题一行「问题：答案」当一句用户消息发出去（通道只有文本） */
function scpFormSubmit() {
  const f = scpFormAns
  if (!f) return
  if (agtRun) return toast('它还在跑，等这一步结束再回。')
  /* 入口卡：发的就是选中那一项的字，不是「问题：答案」 */
  if (f.m.intake) {
    const a = f.ans[0], o = f.m.form[0].options[a.sel[0]]
    agtSkIntake = null
    scpFormAns = null
    scpFormSync()
    if (o) agtFire(o.content)
    return
  }
  const text = f.m.form.map((q, i) => {
    const a = f.ans[i]
    const picked = a.sel.map((k) => q.options[k].type === 'input' ? a.text.trim() : q.options[k].content).filter(Boolean)
    return q.question + '：' + (picked.join('、') || '（没选）')
  }).join('\n')
  f.m.done = text
  scpFormAns = null
  agtLogDraw()
  agtFire(text)
}

// ---------------------------------------------------------------- 对话流里的几张卡

/** 问答卡带 form 的那种：表单画在输入框位置，消息流里只留一行「询问中」 */
function scpQaHtml(m) {
  if (m.done || (m.replay && !m.open)) return ''
  return '<div class="scp-askl">' + SCP_I.ask + ((window.popH?window.popH("workflow:asking"):"询问中") + "</div>")
}

/**
 * 按集计费卡：「第 1 集剧本预计消耗 0/~~30~~ 积分，是否确认生成?」
 * 限免那一档划掉原价；不是限免的卡多一颗「本对话自动确认」。
 */
function scpBillHtml(m, i) {
  const pts = m.points == null ? 0 : m.points
  const list = m.listPoints == null ? pts : m.listPoints
  const price = (m.free || pts !== list) ? pts + '/<s>' + list + '</s>' : String(pts)
  const ep = m.episode || ''
  if (m.done) {
    return '<div class="scp-bill"><div class="scp-bt">第 ' + ep + ' 集剧本预计消耗 ' + price + ' 积分</div><div class="scp-bdone">' + esc(m.done) + '</div></div>'
  }
  return '<div class="scp-bill"><div class="scp-bt">第 ' + ep + ' 集剧本预计消耗 ' + price + ' 积分，是否确认生成?</div>'
    + (m.note ? '<div class="scp-bn">' + esc(m.note) + '</div>' : '')
    + (m.free ? '' : '<label class="scp-bauto"><input type="checkbox" id="scpBillAuto' + i + ("\">" + (window.popH?window.popH("workflow:autoConfirmConversation"):"本对话自动确认") + "</label>"))
    + '<div class="scp-bf"><button class="scp-bno" onclick="agtDrop(' + i + (")\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button>")
    + '<button class="scp-bgo" onclick="scpBillOk(' + i + ')">确认生成 ⚡' + price + '</button></div></div>'
}

window.scpBillOk = async (i) => {
  const box = $('#scpBillAuto' + i)
  if (box && box.checked && agtS) {
    try {
      await api('/agent/sessions/' + agtS.id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ screenplayAutoConfirm: true }) })
    } catch (err) { /* 没勾上就是下一集再问一次，不挡这一集 */ }
  }
  window.agtConfirm(i)
}

/**
 * 交接卡。
 * 两颗：「继续在这里对话」「使用自由创作继续」（左描边、右白底，等宽并排）。
 * 没点之前它**占住输入框的位置**（卡在面板底、输入框不见了），
 * 消息流里不画；点了「使用…继续」之后流里只留那句「我已切换到…」。选「继续在这里对话」卡就收起，用户接着打字。
 */
function scpHoHtml() { return '' }
function scpHoCard(m, i) {
  return ("<section class=\"scp-ho scp-blk\" aria-live=\"polite\"><b class=\"scp-hot1\">" + (window.popH?window.popH("workflow:switchToFreeCreation"):"换到自由创作接着做？") + "</b>")
    + ("<p class=\"scp-hop\">" + (window.popH?window.popH("workflow:freeCreationHelp"):"这件事在自由创作里做更顺手：出图、出视频这类活在那边跑。") + "</p>")
    + '<div class="scp-hof"><button class="scp-hon" onclick="scpHoStay(' + i + (")\">" + (window.popH?window.popH("workflow:stayHere"):"留在这里") + "</button>")
    + '<button class="scp-hob" onclick="scpHoGo(' + i + (")\">" + (window.popH?window.popH("workflow:goToFreeCreation"):"换到自由创作") + "</button></div></section>")
}
window.scpHoStay = (i) => {
  const m = agtMsgs[i]
  if (!m || m.done) return
  m.stay = true
  agtLogDraw()
  scpFormSync()
  const inp = $('#agtIn')
  if (inp) inp.focus()
}

window.scpHoGo = async (i) => {
  const m = agtMsgs[i]
  if (!m || m.done) return
  m.done = true
  agtLogDraw()
  const src = agtS ? agtS.id : null
  const nid = agtS && agtS.screenplay ? agtS.screenplay.nodeId : null
  await scpHandoff(m.prompt || SCP_HANDOFF.omni, nid)
  if (src) scpHoNotice(src)
}

/**
 * 交接之后给原来那条对话发一句真的用户消息，后台发、不切过去（源会话收到「已切换」那句，源助手回一声）。
 * 顺带把那条的自动 / 手动档对齐成新开这条的（那句不带上下文，发送前按当前会话的档位同步源会话）。
 * 那条还在跑就等它跑完再发：服务端 409 说明在跑，隔一会儿再试，最多等两分钟。
 */
async function scpHoNotice(sid) {
  const text = '我换到自由创作的新对话里接着做了。'
  try {
    await api('/agent/sessions/' + sid, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ autoSpend: Boolean(agtDlgAuto) }) })
  } catch (err) { /* 档位没对齐只是少一个副作用，不挡这句话 */ }
  for (let k = 0; k < 24; k++) {
    try {
      const r = await fetch('/api/agent/sessions/' + sid + '/message', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, canvasId: typeof canvasId !== 'undefined' ? canvasId : undefined }),
      })
      if (r.status === 409) { await new Promise((ok) => setTimeout(ok, 5000)); continue }
      // 流读到底，不然连接一直挂着；内容不用 —— 用户回那条对话时从历史里看得到
      if (r.body) { const rd = r.body.getReader(); while (!(await rd.read()).done) { /* 读空 */ } }
      return
    } catch (err) { return }
  }
}

/** 「创作文本已保存」+ 一份一张卡（Agent 写文件那条动态）。点一张 = 在编辑器里打开那一份 */
function scpFilesHtml(files) {
  if (!files || !files.length) return ''
  return '<div class="scp-fs"><div class="scp-fsh">' + SCP_I.doc + ((window.popH?window.popH("workflow:creativeTextSaved"):"创作文本已保存") + "</div>")
    + files.map((f) => '<button class="scp-f" data-scp-node="' + esc(f.nodeId || '') + '" data-scp-file="' + esc(f.path) + '"'
      + (f.nodeId && !nodeById(f.nodeId) ? (" title=\"" + (window.popH?window.popH("workflow:scriptOnOtherCanvas"):"这部剧本在另一张画布上，点一下过去") + "\"") : '') + '>' + SCP_I.doc + '<span>' + esc(f.name) + '</span></button>').join('')
    + '</div>'
}

/** 消息区画完之后挂的事件：空态预设、入口两行、文件卡（表单同步到输入框位置那一步在 agtLogDraw 里，不在这儿） */
function scpLogBind(box) {
  for (const b of box.querySelectorAll('[data-scp-hot]')) b.onclick = () => scpDlgOpen(b.dataset.scpHot)
  /* 自由创作空态那两行：原创 = 切过去并直接开剧本设定器；改编 = 切过去并直接弹选文件。
     选文件要趁这一下点击还算「用户手势」，所以先弹框、再等切模式；取消选文件就停在改编的空态 */
  for (const b of box.querySelectorAll('[data-scp-entry]')) {
    b.onclick = async () => {
      const m = b.dataset.scpEntry
      if (m === 'adapt') { const p = scpPickMode('adapt'); scpPickSource(); await p; return }
      await scpPickMode(m)
      if (m === 'create') scpDlgOpen(null)
    }
  }
  for (const b of box.querySelectorAll('[data-dir-entry]')) {
    b.onclick = async () => {
      await scpPickMode('director')
      agtSetVal(b.dataset.dirEntry === 'optimize' ? '@ 把这几条提示词改好' : '我的想法是[...]，帮我拆成视频分镜提示词')
      const inp = $('#agtIn')
      if (inp) { inp.focus(); agtCaretEnd() }
    }
  }
  for (const b of box.querySelectorAll('[data-scp-file]')) b.onclick = () => scpOpenFile(b.dataset.scpNode, b.dataset.scpFile)
  dirBind(box)
  /* 消息区虚拟化之后（canvas.ts 的 agtVlPaint）这儿是按块调的：一次重画可能调好几回，也可能一回都不调（块没变）。
     表单同步不跟着块走，由 agtLogDraw 每次画完调一次（和原来整块重建时一样，一次重画一次） */
}

/** agtBind 里调：模式钮、菜单、芯片、改编设定浮层 */
function scpBind() {
  const b = $('#scpModeBtn')
  if (b) b.onclick = () => agtTogglePop('scpmode')
  const mb = $('#scpMdlBtn')
  if (mb) mb.onclick = (e) => { e.stopPropagation(); agtTogglePop('scpmdl') }
  for (const r of document.querySelectorAll('#scpMdl [data-scp-mdl]')) r.onclick = (e) => { e.stopPropagation(); scpPickModel(r.dataset.scpMdl) }
  const mm = $('#scpMode')
  if (mm) {
    for (const r of mm.querySelectorAll('.scp-mi')) {
      const par = Boolean(r.dataset.scpParent), inSub = Boolean(r.closest('.scp-sub'))
      r.onclick = (e) => {
        e.stopPropagation()
        if (par) { scpSubOpen(!mm.classList.contains('scp-subon')); return }
        agtTogglePop('')
        scpPickMode(r.dataset.scpMode || '')
      }
      // 移进「剧本创作」开二级，移进一级的别的行关二级；二级里的行不动它
      if (!inSub) r.onmouseenter = () => scpSubOpen(par)
    }
    // 移出整块（一级 + 二级 + 缝上那条桥）才收二级
    mm.onmouseleave = () => scpSubOpen(false)
  }
  scpChipsBind()
  scpApBind()
}

/** 工具跑完落了文件：卡面缓存作废、编辑器里开着的那份提示「已更新本章」；别的文件的草稿重算，顶上那条跟着变 */
function scpOnFiles(files) {
  let rv = false
  for (const f of files || []) {
    const origin = scpOrigin(f.path)
    const c = f.nodeId && scpNodes[f.nodeId]
    if (c) { delete c.files[origin]; c.loading.delete(origin) }
    if (scpEd && scpEd.nodeId === f.nodeId) {
      rv = true
      if (scpEd.path === origin) scpEdRemote()
      else delete scpEd.rv[origin]
    }
  }
  if (rv) scpRvRefresh()
  scpSoon()
}

let scpSoonT = 0
// 卡面本地状态的版本号（scpCardSig）：凡是改了卡面缓存的地方都会叫 scpSoon，在这儿统一 +1，不用每处各记一次
let scpRev = 0
function scpSoon() {
  scpRev++
  if (scpSoonT) return
  scpSoonT = requestAnimationFrame(() => { scpSoonT = 0; if (view === 'canvas') renderCanvas() })
}

/** 草稿区路径 → 正本路径（script/k_draft/… → script/k/…） */
function scpOrigin(p) { return String(p || '').replace(/^(script\/[^/]+?)_draft\//, '$1/') }

// ---------------------------------------------------------------- 交接给自由创作

/**
 * 浮条那四颗、对话里那张交接卡都走这里：开一条自由创作的新对话（不在原对话里接着说 ——
 * 两个 agent 工具表不重叠），把剧本节点 @ 进句子，发那句写死的提示词。
 * 自由创作那位靠 read_node 看到剧本目录和 file_desc，再 read_file 读 characters.md 这些。
 */
async function scpHandoff(prompt, nodeId) {
  /*
   * 记下是从哪条会话交过来的，新会话第一条气泡头上画「从 ○X 继续，」（点它回到那条会话）。
   * 对话里那张交接卡：来源就是眼前这条。剧本卡浮条：眼前这条未必是写它的那条，按节点找最近写它的剧本会话。
   */
  let from = agtS && (agtS.screenplay || agtS.director) ? { id: agtS.id, title: agtS.title || '' } : null
  if (!from && nodeId) {
    try {
      const list = await api('/agent/sessions?filmId=' + encodeURIComponent(filmId))
      const s = (list || []).find((x) => x.screenplay && x.screenplay.nodeId === nodeId)
      if (s) from = { id: s.id, title: s.title || '' }
    } catch (err) { /* 找不到来源只是少画一行，照样交接 */ }
  }
  if (!agtOn()) await window.agtToggle()
  /* 一律另开新对话：四颗交接钮每点一次都是一条新会话（「角色图生成」「场景图设计」…）。
     原来只在眼前是剧本 / 导演会话时才新开 —— 页面恢复了一条自由创作会话时，交接那句就被塞进那条旧对话里
     （09-30 预演：「生成角色图」落进了全能交接那条的第 59 条）。眼前那条要是还在跑，agtNew 只是撒手，它在后台照跑 */
  if (agtS) await window.agtNew()
  scpModeNew = ''
  agtDraw()
  agtRefIds = nodeId && nodeById(nodeId) ? [nodeId] : []
  agtFilePaths = []
  agtPasteIds = []
  agtSkChips = []
  agtHoFrom = from
  /* 剧本卡在别的画布上（从对话里的文件卡交过来）就 @ 不上，至少把 id 写进这一句，不然它不知道是哪一部 */
  if (nodeId && !nodeById(nodeId)) prompt += '\n\n［他在这句话里 @ 到的节点］剧本 ' + nodeId
  // 交接出去的新对话自不自动生成按他的全局默认（偏好那颗），不跟剧本对话里勾过的「本对话自动确认」走
  agtDlgAuto = !(specs && specs.prefs && specs.prefs.auto === false)
  // 第一次用也要先过「确认 Agent 设置」：交接这一句和手打的一样走首发闸
  if (agtLS(agtSetupKey()) !== '1') {
    agtPend = { text: prompt, refs: agtRefIds, files: [], pasted: [], sk: [] }
    return agtDlgOpen(true)
  }
  await agtFire(prompt)
}

window.scpHandoffNode = (id, k) => {
  scpBarMenuClose()
  scpHandoff(SCP_HANDOFF[k] || SCP_HANDOFF.omni, id)
}

// ---------------------------------------------------------------- 剧本节点卡面

function scpNodeCache(id) {
  if (!scpNodes[id]) scpNodes[id] = { cur: '', files: {}, loading: new Set() }
  return scpNodes[id]
}

/** 目录拍平：[{name, path, top}]，top 是它属于哪个顶层条目（卡面左栏只列顶层） */
function scpTocFlat(toc) {
  const out = []
  const walk = (list, top) => {
    for (const e of list || []) {
      const t = top == null ? e.name : top
      if (Array.isArray(e.paths) && e.paths[0]) out.push({ name: e.name, path: e.paths[0], top: t })
      if (Array.isArray(e.childrens)) walk(e.childrens, t)
    }
  }
  walk(toc, null)
  return out
}

function scpDate(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate())
}

async function scpFetchFile(id, path) {
  const c = scpNodeCache(id)
  if (c.loading.has(path)) return
  c.loading.add(path)
  try {
    const r = await api('/films/' + encodeURIComponent(filmId) + '/screenplay/' + encodeURIComponent(id) + '/file?path=' + encodeURIComponent(path))
    c.files[path] = r.draftContent != null ? r.draftContent : r.content
  } catch (err) {
    c.files[path] = null  // null = 读失败（卡上说一句），undefined = 还没读
  }
  // 读完就摘掉：审阅接受 / 撤回只删 files 不删这里，留着的话那一份再也不会重读，卡面永远是骨架
  c.loading.delete(path)
  scpSoon()
}

/**
 * 卡面预览的 markdown：按块排（标题 / 引用 / 列表 / 分隔线 / 段落），不是编辑器那套「一行一块」——
 * 段落之间的空当、「# 标题」紧跟的那段引用要靠块才排得出来。连续几行并成一段，
 * 行尾两个空格（剧本里说话人那一行）照 markdown 当硬换行。只排前 160 行，卡上本来就只露一屏
 */
function scpMdHtml(md) {
  const lines = String(md || '').split('\n').slice(0, 160)
  const out = []
  let para = []
  const flush = () => {
    if (!para.length) return
    out.push('<p>' + para.map((l, i) => scpInl(l.trim()) + (i < para.length - 1 ? (/ {2,}$/.test(l) ? '<br>' : '\n') : '')).join('') + '</p>')
    para = []
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    let m
    if (!l.trim()) { flush(); continue }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) {
      flush()
      const h = Math.min(m[1].length, 4)
      out.push('<h' + h + '>' + scpInl(m[2]) + '</h' + h + '>')
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
      flush()
      out.push('<hr>')
    } else if (/^>/.test(l)) {
      flush()
      const q = []
      while (i < lines.length && /^>/.test(lines[i])) q.push(lines[i++].replace(/^> ?/, ''))
      i--
      out.push('<blockquote>' + scpMdHtml(q.join('\n')) + '</blockquote>')
    } else if ((m = /^\s*([-*+]|\d+[.)])\s+/.exec(l))) {
      flush()
      const ol = /\d/.test(m[1])
      const items = []
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ''))
      i--
      out.push((ol ? '<ol>' : '<ul>') + items.map((t) => '<li>' + scpInl(t) + '</li>').join('') + (ol ? '</ol>' : '</ul>'))
    } else para.push(l)
  }
  flush()
  return out.join('')
}

/** 骨架：n 条灰条，宽度一长一短错开（不整齐才像字） */
function scpSkLines(n, late) {
  const w = [100, 94, 98, 72, 100, 88, 96, 58]
  let s = ''
  for (let i = 0; i < n; i++) s += '<div><i class="scp-sk" style="width:' + w[i % w.length] + '%"></i></div>'
  return '<div class="scp-skl' + (late ? ' scp-late' : '') + '">' + s + '</div>'
}

/** 卡上的目录：整棵树都列（「分集剧本」下面露出「第1集」），当前那一项是哪个就亮哪个 */
function scpCardToc(id, list, cur, depth) {
  return (list || []).map((e) => {
    const path = Array.isArray(e.paths) && e.paths[0]
    const row = path
      ? '<button class="scp-ctb' + (path === cur ? ' scp-cur' : '') + '" data-scp-card="' + esc(id) + '" data-scp-path="' + esc(path) + '" title="' + esc(e.name) + '"'
        + ' onpointerdown="event.stopPropagation()" onclick="event.stopPropagation();scpCardPick(this)">' + esc(e.name) + '</button>'
      : '<div class="scp-ctb scp-ctn">' + esc(e.name) + '</div>'
    const kids = Array.isArray(e.childrens) && e.childrens.length
      ? '<div class="scp-ctsub">' + scpCardToc(id, e.childrens, cur, depth + 1) + '</div>' : ''
    return '<div class="scp-cti">' + row + kids + '</div>'
  }).join('')
}

function scpCardHtml(n) {
  const sc = (n.data && n.data.script_content) || {}
  const toc = Array.isArray(sc.vfs_paths) ? sc.vfs_paths : []
  const flat = scpTocFlat(toc)
  const c = scpNodeCache(n.id)
  const busy = agtRun && agtS && agtS.screenplay && agtS.screenplay.nodeId === n.id
  const divider = '<div class="scp-cdv"><i></i></div>'
  let body
  if (flat.length) {
    const it = flat.find((x) => x.path === c.cur) || flat[0]
    const txt = c.files[it.path]
    if (txt === undefined) scpFetchFile(n.id, it.path)
    body = '<div class="scp-cb"><div class="scp-ctoc nowheel">' + scpCardToc(n.id, toc, it.path, 0) + '</div>' + divider
      + '<div class="scp-cpv"><div class="scp-cpt">' + esc(it.name) + '</div>'
      + (txt === undefined ? scpSkLines(7, true) : txt === null ? ("<div class=\"scp-cerr\">" + (window.popH?window.popH("workflow:loadFailed"):"加载失败") + "</div>") : '<div class="scp-cmd">' + scpMdHtml(txt) + '</div>')
      + '</div></div>'
  } else if (busy) {
    // 还一份都没写出来、Agent 正在写：目录和正文两栏都是骨架
    const grp = '<div><i class="scp-sk" style="width:80px"></i><div><i class="scp-sk" style="width:68px"></i><i class="scp-sk" style="width:68px"></i></div></div>'
    body = '<div class="scp-cb"><div class="scp-ctoc"><div class="scp-skt">' + grp + grp + '</div></div>' + divider
      + '<div class="scp-cpv"><div class="scp-skl"><div style="height:27px"><i class="scp-sk" style="width:42%;height:16px"></i></div></div>' + scpSkLines(7) + '</div></div>'
  } else body = ("<div class=\"scp-cempty\">" + (window.popH?window.popH("workflow:noScriptContent"):"暂无剧本内容") + "</div>")
  return '<div class="n-b pad0"><div class="scp-card">'
    + '<div class="scp-chd"><div class="scp-ct">' + esc(n.name || '剧本') + '</div>'
    + '<div class="scp-cd">' + esc(scpDate(n.createdAt || n.updatedAt)) + '</div></div>'
    + body
    + '<div class="scp-cfade"></div>'
    + '<button class="scp-ce" onpointerdown="event.stopPropagation()" onclick="event.stopPropagation();scpOpen(\'' + esc(n.id) + '\')">' + SCP_I.pen + ("<span>" + (window.popH?window.popH("workbench:edit"):"编辑") + "</span></button>")
    + '</div></div>'
}

/**
 * 卡面的「本地状态」进画布指纹用：读到的正文、点的是哪一份、Agent 在不在写。
 * 这三样都不在节点数据里，不进指纹的话 renderCanvas 看指纹没变就原路返回 ——
 * 09-27 起卡面一直停在「正文加载中」、点目录不换，就是这个（要等别的东西改了节点才顺带刷出来）
 */
function scpCardSig() {
  return [scpRev, agtRun && agtS && agtS.screenplay ? agtS.screenplay.nodeId : '']
}

window.scpCardPick = (el) => {
  const c = scpNodeCache(el.dataset.scpCard)
  c.cur = el.dataset.scpPath
  scpSoon()
}

/**
 * 选中后的浮条（320×42）：生成角色图 ⌄ · ✦ 自由创作 ｜ 打开编辑器 · 下载。
 * 下载那颗只在目录里有文件时才有，空的「剧本1」只剩三颗
 */
function scpBarHtml(n) {
  const id = esc(n.id)
  const toc = n.data && n.data.script_content && n.data.script_content.vfs_paths
  return '<button onclick="event.stopPropagation();scpBarMenu(this,\'' + id + '\')" onmouseenter="scpBarHover(this,\'' + id + '\',1)" onmouseleave="scpBarHover(this,\'' + id + '\',0)"'
    + (" aria-haspopup=\"menu\" aria-label=\"" + (window.popH?window.popH("workflow:generateCharacterImage"):"生成角色图") + "\">") + SCP_I.face + ((window.popH?window.popH("workflow:generateCharacterImage"):"生成角色图") + "<span class=\"cv\">⌄</span></button>")
    + '<button onclick="event.stopPropagation();scpHandoffNode(\'' + id + '\',\'omni\')" title="交给自由创作：做分镜与视频生成">' + SCP_I.magic + ((window.popH?window.popH("editing:freeMode"):"自由创作") + "</button>")
    + '<span class="sep"></span>'
    + '<button class="ic" onclick="event.stopPropagation();scpOpen(\'' + id + '\')" title="打开编辑器" aria-label="打开编辑器">' + SCP_I.expand + '</button>'
    + (scpTocFlat(toc || []).length ? '<button class="ic" onclick="event.stopPropagation();scpDownload(\'' + id + ("')\" title=\"" + (window.popH?window.popH("workbench:download"):"下载") + "\" aria-label=\"" + (window.popH?window.popH("workbench:download"):"下载") + "\">") + SCP_I.download + '</button>' : '')
}

/*
 * 「生成角色图 ⌄」那张下拉：三项「生成角色图 / 生成场景图 / 生成道具图」各带一枚图标，按钮正下方居中、间隔 8；
 * 点开或悬停 100ms 开、移出 120ms 收（向下弹、间距 8）
 */
let scpBmT = 0
window.scpBarMenu = (btn, id, hover) => {
  clearTimeout(scpBmT)
  if ($('#scpBm')) { if (!hover) scpBarMenuClose(); return }
  const r = btn.getBoundingClientRect()
  const m = document.createElement('div')
  m.id = 'scpBm'
  m.className = 'scp-bm'
  m.setAttribute('role', 'menu')
  m.style.left = Math.round(r.left + r.width / 2 - 80) + 'px'
  m.style.top = Math.round(r.bottom + 8) + 'px'
  m.innerHTML = [['char', '生成角色图', SCP_I.face], ['loc', '生成场景图', SCP_I.stage], ['prop', '生成道具图', SCP_I.box]]
    .map((x) => '<button class="scp-bmi" role="menuitem" onclick="scpHandoffNode(\'' + esc(id) + '\',\'' + x[0] + '\')">' + x[2] + x[1] + '</button>').join('')
  m.onmouseenter = () => clearTimeout(scpBmT)
  m.onmouseleave = () => { scpBmT = setTimeout(scpBarMenuClose, 120) }
  document.body.appendChild(m)
  setTimeout(() => document.addEventListener('pointerdown', scpBarMenuAway, true), 0)
}
window.scpBarHover = (btn, id, on) => {
  clearTimeout(scpBmT)
  scpBmT = on ? setTimeout(() => window.scpBarMenu(btn, id, true), 100) : setTimeout(scpBarMenuClose, 120)
}
function scpBarMenuAway(e) {
  if (e.target.closest && e.target.closest('#scpBm')) return
  scpBarMenuClose()
}
function scpBarMenuClose() {
  const m = $('#scpBm')
  if (m) m.remove()
  document.removeEventListener('pointerdown', scpBarMenuAway, true)
}

window.scpDownload = (id) => {
  const a = document.createElement('a')
  a.href = '/api/films/' + encodeURIComponent(filmId) + '/screenplay/' + encodeURIComponent(id) + '/zip'
  a.download = ''
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/**
 * 对话里的文件卡点进来。剧本不在眼前这张画布上：卡上悬停提示「在另一张画布上」那句，
 * 点了就切过去再打开（悬停提示 + 点击跳转）
 */
async function scpOpenFile(nodeId, path) {
  if (!nodeId) return
  if (!nodeById(nodeId)) {
    let info
    try { info = await api(scpUrl(nodeId)) } catch (err) { return toast(((window.popT?window.popT("workflow:scriptNodeMissing"):"剧本节点不存在")), true) }
    if (!info.canvasId || !window.switchCanvas(info.canvasId)) return toast(((window.popT?window.popT("workflow:scriptNodeMissing"):"剧本节点不存在")), true)
    for (let t = 0; t < 50 && !nodeById(nodeId); t++) await new Promise((r) => setTimeout(r, 100))
    if (!nodeById(nodeId)) return
  }
  scpOpen(nodeId, scpOrigin(path))
}

// ---------------------------------------------------------------- markdown ⇄ 块
/*
 * 编辑器不引富文本库。剧本 md 是**按行**的：
 * 一行一个角色（场次标题 / 出场人物 / △ 动作 / **说话人：** / 台词 / *（表演提示）*），
 * 所以一行渲成一个块（div data-k），存盘时逐块按 data-k 拼回前缀。行号 = 块的序号，
 * 划词报的「第一集(15)」就是这么来的，和服务端 read_artifact_lines 的行号是同一套。
 */

function scpLineK(l) {
  let m
  if (l === '') return ['bl', '']
  if ((m = /^### (.*)$/.exec(l))) return ['h3', m[1]]
  if ((m = /^## (.*)$/.exec(l))) return ['h2', m[1]]
  if ((m = /^# (.*)$/.exec(l))) return ['h1', m[1]]
  if ((m = /^> ?(.*)$/.exec(l))) return ['q', m[1]]
  // 说话人行是「**名字：**」后面跟两个空格（markdown 硬换行）
  if ((m = /^\*\*([^*]+)\*\*( *)$/.exec(l))) return ['sp', m[1], m[2]]
  if ((m = /^\*([^*\s](?:[^*]*[^*\s])?)\*( *)$/.exec(l))) return ['hint', m[1], m[2]]
  if ((m = /^- (.*)$/.exec(l))) return ['li', m[1]]
  return ['p', l]
}

function scpInl(s) {
  return esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<i>$2</i>')
}

function scpBlockHtml(line, extra) {
  const kb = scpLineK(line)
  const k = kb[0]
  const inner = k === 'bl' ? '<br>' : (k === 'sp' || k === 'hint') ? esc(kb[1]) : scpInl(kb[1])
  // data-t 记着行尾那两个空格（硬换行），存盘时原样拼回 —— 不记的话改一个字整份文件每行都变
  return '<div class="scp-' + k + (extra ? ' ' + extra : '') + '" data-k="' + k + '"' + (kb[2] ? ' data-t="' + kb[2].length + '"' : '') + '>' + (inner || '<br>') + '</div>'
}

function scpSerInl(node) {
  let s = ''
  for (const ch of node.childNodes) {
    if (ch.nodeType === 3) { s += ch.textContent; continue }
    if (ch.nodeType !== 1) continue
    const t = ch.tagName
    if (t === 'BR') { s += '\n'; continue }
    const inner = scpSerInl(ch)
    if (!inner) continue
    if (t === 'B' || t === 'STRONG') s += '**' + inner + '**'
    else if (t === 'I' || t === 'EM') s += '*' + inner + '*'
    else if (t === 'S' || t === 'STRIKE' || t === 'DEL') s += '~~' + inner + '~~'
    else if (t === 'DIV' || t === 'P') s += '\n' + inner
    else s += inner
  }
  return s
}

function scpSerBlock(el) {
  const k = (el.dataset && el.dataset.k) || 'p'
  const plain = (k === 'sp' || k === 'hint')
  const raw = (plain ? el.textContent : scpSerInl(el)).replace(/ /g, ' ').replace(/\n+$/, '')
  const parts = raw.split('\n')
  const head = parts[0]
  let line = ''
  if (head.trim()) {
    const tail = ' '.repeat(Number((el.dataset && el.dataset.t) || 0))
    if (k === 'sp') line = '**' + head + '**' + tail
    else if (k === 'hint') line = '*' + head + '*' + tail
    else line = ({ h1: '# ', h2: '## ', h3: '### ', q: '> ', li: '- ' }[k] || '') + head
  }
  return [line].concat(parts.slice(1)).join('\n')
}

/** 编辑区里的块，按文档顺序拍平（浏览器偶尔把块套进块里，一律拆开） */
function scpBlocks(doc) {
  const out = []
  const walk = (el) => {
    for (const ch of el.children) {
      if (/^(DIV|P)$/.test(ch.tagName) && [...ch.children].some((c) => /^(DIV|P)$/.test(c.tagName))) walk(ch)
      else out.push(ch)
    }
  }
  walk(doc)
  return out
}

function scpSer(doc) {
  return scpBlocks(doc).map(scpSerBlock).join('\n')
}

// ---------------------------------------------------------------- 编辑器

function scpUrl(id, tail) {
  return '/films/' + encodeURIComponent(filmId) + '/screenplay/' + encodeURIComponent(id) + (tail || '')
}

function scpFileName(path) {
  const it = scpEd && scpEd.flat.find((x) => x.path === path)
  if (it) return it.name
  const m = /EP0*(\d+)(_skeleton)?\.md$/.exec(path)
  if (m) return '第' + m[1] + '集' + (m[2] ? '单集大纲' : '')
  return String(path).split('/').pop().replace(/\.md$/, '')
}

window.scpOpen = async (nodeId, path) => {
  const n = nodeById(nodeId)
  if (!n) return toast(((window.popT?window.popT("workflow:scriptNodeMissing"):"剧本节点不存在")), true)
  let info
  try { info = await api(scpUrl(nodeId)) } catch (err) { return toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  const flat = scpTocFlat(info.toc || [])
  if (!flat.length) return toast(((window.popT?window.popT("workflow:noScriptContent"):"暂无剧本内容")))
  if (scpEd) await scpEdClose(true)
  const c = scpNodeCache(nodeId)
  const want = path || c.cur || flat[0].path
  scpEd = { nodeId, info, flat, path: want, zoom: 1, dirty: false, timer: 0, diff: null, content: '', sel: null, cur: -1, curSec: 0, rv: {} }
  const host = $('#v-canvas') || document.body
  const el = document.createElement('div')
  el.id = 'scpe'
  host.appendChild(el)
  // 画布那一层的键盘（Delete 删节点、Ctrl+Z 撤销画布）和滚轮缩放都不该收到编辑器里的操作
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if ($('#scpBub')) scpBubHide(); e.stopPropagation(); return }
    e.stopPropagation()
  })
  el.addEventListener('wheel', (e) => e.stopPropagation())
  el.addEventListener('pointerdown', (e) => {
    if (!(e.target.closest && e.target.closest('#scpBub'))) scpBubHide()
    const hm = $('#scpHm')
    if (hm && !(e.target.closest && e.target.closest('#scpHm,[data-scp-t="h"]'))) hm.classList.remove('on')
  })
  scpEdShell()
  await scpEdLoad(want)
  scpFormSync()
  scpRvLoad()
  scpEnsureLinked(nodeId, info)
}

/**
 * 关联对话没了（删了，或这张卡从来没记过）：新开一条剧本对话**绑到这部作品上**，不另起一部（2026-10-12：
 * 静默新建一条带 nodeKey + workKey 的剧本会话）。不切过去，
 * 只把它记成关联对话，输入框位置照常出「回到这部剧本的对话？」，用户点了才过去。
 * 例外（10-18）：眼前这条就是还没绑作品的剧本对话 → 不另建。他在这条里 @ / 选中这张卡说话，服务端就把这条绑上去；
 * 另建一条空的反倒成了「已归另一个会话」里的那个「另一个」（10-18 现场就是这么被挡住的）。
 */
async function scpEnsureLinked(nodeId, info) {
  if (!info || info.linkedAlive || !info.workKey) return
  if (agtS && agtS.screenplay && !agtS.screenplay.workKey) return
  try {
    const s = await api('/agent/sessions', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filmId, canvasId, screenplay: info.mode === 'adapt' ? 'adapt' : 'create', screenplayNodeId: nodeId }),
    })
    const n = nodeById(nodeId)
    if (n) n.data = Object.assign({}, n.data, { sessionId: s.id })
    if (scpEd && scpEd.nodeId === nodeId) { scpEd.info = Object.assign({}, scpEd.info, { sessionId: s.id, linkedAlive: true }); scpFormSync() }
  } catch (err) { /* 没建成就是没有「回到对话」那张卡，编辑器照常能用 */ }
}

function scpEdShell() {
  const el = $('#scpe')
  const n = nodeById(scpEd.nodeId)
  const tb = (k, ico, tip) => '<button class="scp-tb" data-scp-t="' + k + '" title="' + tip + '" aria-label="' + tip + '">' + ico + '</button>'
  el.innerHTML = '<div class="scp-top"><span class="scp-tt">剧本 - ' + esc((n && n.name) || scpEd.info.title || '剧本') + '</span>'
    + '<div class="scp-tools">'
    + tb('undo', SCP_I.undo, '撤销') + tb('redo', SCP_I.redo, '重做') + '<i class="scp-sep"></i>'
    + tb('zout', '−', '缩小') + '<button class="scp-zoom" id="scpZoom" data-scp-t="zreset" title="恢复 100%" aria-label="恢复 100%">100%</button>'
    + tb('zin', '+', '放大') + '<i class="scp-sep"></i>'
    + '<span style="position:relative;display:flex">' + tb('h', 'H<small style="font-size:9px;margin-left:1px">⌄</small>', '标题')
    + '<div class="scp-hm" id="scpHm">'
    + [['p', '正文'], ['h1', '一级标题'], ['h2', '二级标题'], ['h3', '三级标题']].map((x) => '<button class="scp-hmi" data-scp-k="' + x[0] + '">' + x[1] + '</button>').join('')
    + '</div></span>'
    + tb('list', SCP_I.list, '列表') + '<i class="scp-sep"></i>'
    + tb('b', '<b>B</b>', '加粗') + tb('i', '<i style="font-family:serif">I</i>', '斜体') + tb('s', '<s>S</s>', '删除线')
    + '</div><button class="scp-tb scp-close" data-scp-t="close" title="收起编辑器" aria-label="收起编辑器">' + SCP_I.collapse + '</button></div>'
    + '<div class="scp-body"><div class="scp-note" id="scpNote"></div><nav class="scp-toc" id="scpToc"></nav>'
    + '<div class="scp-scroll" id="scpScroll"><div class="scp-page" id="scpPage"></div></div></div>'
  for (const b of el.querySelectorAll('[data-scp-t]')) {
    b.onmousedown = (e) => e.preventDefault()
    b.onclick = () => scpTool(b.dataset.scpT)
  }
  for (const b of el.querySelectorAll('[data-scp-k]')) {
    b.onmousedown = (e) => e.preventDefault()
    b.onclick = () => { $('#scpHm').classList.remove('on'); scpSetK(b.dataset.scpK) }
  }
  $('#scpScroll').addEventListener('scroll', scpBubHide)
  let olT = 0
  $('#scpScroll').addEventListener('scroll', () => { if (!olT) olT = requestAnimationFrame(() => { olT = 0; scpOutlineSync() }) })
}

async function scpEdLoad(path) {
  let r
  try { r = await api(scpUrl(scpEd.nodeId, '/file?path=' + encodeURIComponent(path))) } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true); return }
  if (!scpEd) return
  scpEd.path = path
  scpEd.content = r.content
  scpEd.dirty = false
  scpEd.fileName = scpFileName(path)
  // 之前在这份里点过的撤回 / 接受还留着（切走再切回来接着审），草稿或正本变了就重算
  const kept = scpEd.rv[path]
  delete scpEd.rv[path]
  scpEd.draft = r.draftContent
  scpEd.diff = r.draftContent != null && r.draftContent !== r.content
    ? (kept && kept.origin === r.content && kept.draft === r.draftContent ? kept.diff : scpMakeDiff(r.content, r.draftContent))
    : null
  scpEd.cur = -1
  scpEd.curSec = 0
  scpNodeCache(scpEd.nodeId).cur = scpEd.flat.some((x) => x.path === path) ? path : scpNodeCache(scpEd.nodeId).cur
  scpNoteHide()
  scpEdRender()
}

function scpEdRender() {
  const pg = $('#scpPage')
  if (!pg || !scpEd) return
  pg.style.setProperty('--scpz', String(scpEd.zoom))
  // 顶上那条在两种状态下都画：当前这份没改动、别的文件有，也要能从这儿走过去、一把全接受
  if (scpEd.diff) {
    pg.innerHTML = scpDiffBarHtml() + '<div class="scp-ft">' + esc(scpEd.fileName) + '</div><div class="scp-doc" id="scpDiff">' + scpDiffHtml() + '</div>'
    scpDiffBind(pg)
  } else {
    pg.innerHTML = scpDiffBarHtml() + '<div class="scp-ft">' + esc(scpEd.fileName) + '</div>'
      + '<div class="scp-doc" id="scpDoc" contenteditable="true" spellcheck="false">' + String(scpEd.content).split('\n').map((l) => scpBlockHtml(l)).join('') + '</div>'
    const doc = $('#scpDoc')
    try { document.execCommand('defaultParagraphSeparator', false, 'div'); document.execCommand('styleWithCSS', false, false) } catch (e) { /* 老浏览器不认就用默认 */ }
    doc.oninput = scpEdInput
    doc.onpaste = (e) => {
      e.preventDefault()
      const t = (e.clipboardData && e.clipboardData.getData('text/plain')) || ''
      document.execCommand('insertText', false, t)
    }
    doc.onmouseup = () => setTimeout(scpSelCheck, 0)
    doc.onkeyup = (e) => { if (e.shiftKey) scpSelCheck() }
  }
  for (const b of document.querySelectorAll('#scpe .scp-tools [data-scp-t]')) {
    const k = b.dataset.scpT
    if (k !== 'zin' && k !== 'zout' && k !== 'zreset') b.disabled = Boolean(scpEd.diff)
  }
  $('#scpZoom').textContent = Math.round(scpEd.zoom * 100) + '%'
  scpRvBarBind()
  scpTocRender()
}

function scpEdInput() {
  if (!scpEd) return
  scpEd.dirty = true
  clearTimeout(scpEd.timer)
  scpEd.timer = setTimeout(scpEdSave, 800)
  clearTimeout(scpEd.tocT)
  scpEd.tocT = setTimeout(scpTocRender, 400)
}

/** 手改存盘。失败挂「保存失败，点击重试」 */
async function scpEdSave() {
  if (!scpEd || !scpEd.dirty || scpEd.diff) return
  const doc = $('#scpDoc')
  if (!doc) return
  clearTimeout(scpEd.timer)
  const content = scpSer(doc)
  scpEd.dirty = false
  const ed = scpEd
  ed.saving = true
  try {
    await put(scpUrl(ed.nodeId, '/file'), { path: ed.path, content })
    ed.content = content
    const c = scpNodeCache(ed.nodeId)
    c.files[ed.path] = content
    if (scpEd === ed && ed.noteKind === 'err') scpNoteHide()
    scpSoon()
  } catch (err) {
    ed.dirty = true
    if (scpEd === ed) scpNote(((window.popT?window.popT("workflow:saveFailedRetry"):"保存失败，点击重试")), 'err')
  } finally { ed.saving = false }
}

function scpNote(text, kind, buttons) {
  const el = $('#scpNote')
  if (!el || !scpEd) return
  scpEd.noteKind = kind
  el.className = 'scp-note on' + (kind === 'err' ? ' scp-err' : '')
  el.innerHTML = '<span>' + esc(text) + '</span>' + (buttons || []).map((b, i) => '<button class="scp-nb" data-scp-nb="' + i + '">' + esc(b[0]) + '</button>').join('')
  el.onclick = kind === 'err' ? () => scpEdSave() : null
  for (const b of el.querySelectorAll('[data-scp-nb]')) b.onclick = (e) => { e.stopPropagation(); buttons[Number(b.dataset.scpNb)][1]() }
}
function scpNoteHide() {
  const el = $('#scpNote')
  if (el) { el.className = 'scp-note'; el.innerHTML = '' }
  if (scpEd) scpEd.noteKind = ''
}

/** Agent 在远端改了当前这一份（这句话是我们自己的） */
function scpEdRemote() {
  if (!scpEd) return
  if (!scpEd.dirty) { scpEdLoad(scpEd.path); return }
  scpNote(((window.popT?window.popT("workflow:chapterUpdatedByAssistant"):"剧本助手刚改过这一章")), 'remote', [
    ['载入最新', () => { scpEd.dirty = false; scpEdLoad(scpEd.path) }],
    ['保留我的修改', () => { scpNoteHide(); scpEdSave() }],
  ])
}

/** 退出前还有没处理的修改（哪一份都算）就问一次；确认 = 所有文件没处理的都撤回 */
async function scpEdClose(quiet) {
  if (!scpEd) return
  if (scpRvFiles().some((f) => f.n) || (scpEd.info.pairs || []).some((p) => p.origin_path !== scpEd.path)) {
    const ok = quiet ? true : await agtAsk(((window.popT?window.popT("workflow:confirmExitPending"):"还有改动没处理完，现在退出吗？")), ((window.popT?window.popT("workflow:unsavedLost"):"没处理的改动，退出后就找不回来了。")), { ok: '退出，不要了', no: '接着改' })
    if (!ok || !scpEd) return
    await scpRvAll('reject', true)
  }
  if (!scpEd) return
  await scpEdSave()
  scpBubHide()
  const el = $('#scpe')
  if (el) el.remove()
  scpEd = null
  scpFormSync()
  scpSoon()
}

/** 目录里切文件：不问、草稿留着，这一份点过的撤回 / 接受也留着 */
async function scpGoFile(path) {
  if (!scpEd || path === scpEd.path) return
  if (scpEd.diff) scpEd.rv[scpEd.path] = { origin: scpEd.content, draft: scpEd.draft, diff: scpEd.diff }
  await scpEdSave()
  scpBubHide()
  await scpEdLoad(path)
  const sc = $('#scpScroll')
  if (sc) sc.scrollTop = 0
}

/**
 * 左侧浮动目录（宽 168）：当前这一份下面展开「本章大纲」—— 它的 1–3 级标题，哪一份都展
 * （09-30 起大纲收 1–3 级标题，不分文件；原来只在分集正文下面展、只收 # 和 ###）
 */
function scpTocRender() {
  const box = $('#scpToc')
  if (!box || !scpEd) return
  const cur = scpEd.path
  const outline = () => {
    const doc = $('#scpDoc') || $('#scpDiff')
    if (!doc) return ''
    const rows = []
    scpBlocks(doc).forEach((b, i) => {
      const k = b.dataset && b.dataset.k
      const lv = k === 'h1' ? 1 : k === 'h2' ? 2 : k === 'h3' ? 3 : 0
      const t = lv ? b.textContent.trim() : ''
      if (t) rows.push('<button class="scp-ti scp-tl' + lv + '" data-scp-line="' + i + '" title="' + esc(t) + '">' + esc(t) + '</button>')
    })
    return rows.length ? '<div class="scp-toutl" aria-label="本章大纲">' + rows.join('') + '</div>' : ''
  }
  const item = (name, path) => '<button class="scp-ti' + (path === cur ? ' scp-cur' : '') + '" data-scp-go="' + esc(path) + '">' + esc(name) + '</button>' + (path === cur ? outline() : '')
  box.innerHTML = (scpEd.info.toc || []).map((e) => {
    if (Array.isArray(e.childrens) && e.childrens.length) {
      const first = scpTocFlat([e])[0]
      return '<button class="scp-ti" data-scp-go="' + esc(first ? first.path : '') + '">' + esc(e.name) + '</button>'
        + '<div class="scp-tsub">' + e.childrens.map((c) => c.paths && c.paths[0] ? item(c.name, c.paths[0]) : '').join('') + '</div>'
    }
    return e.paths && e.paths[0] ? item(e.name, e.paths[0]) : ''
  }).join('')
  for (const b of box.querySelectorAll('[data-scp-go]')) b.onclick = () => { if (b.dataset.scpGo) scpGoFile(b.dataset.scpGo) }
  for (const b of box.querySelectorAll('[data-scp-line]')) {
    b.onclick = () => {
      const doc = $('#scpDoc') || $('#scpDiff')
      const el = doc && scpBlocks(doc)[Number(b.dataset.scpLine)]
      if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }
  }
  scpOutlineSync()
}

/**
 * 大纲里亮哪条：标题顶边离滚动区顶 40 以内的最后一条；一条都没滚到就亮第一条。
 * 审阅时顶上那条浮在滚动区上面、盖住上沿那一截，「顶」从它下沿算
 */
function scpOutlineSync() {
  const sc = $('#scpScroll')
  const rows = document.querySelectorAll('#scpToc [data-scp-line]')
  if (!sc || !rows.length) return
  const doc = $('#scpDoc') || $('#scpDiff')
  const blocks = doc ? scpBlocks(doc) : []
  const top = sc.getBoundingClientRect().top
  const bar = $('#scpDbar')
  const cover = bar && !bar.hidden ? Math.max(0, bar.getBoundingClientRect().bottom - top) : 0
  let on = -1
  rows.forEach((r, i) => {
    const el = blocks[Number(r.dataset.scpLine)]
    if (el && el.getBoundingClientRect().top - top <= 40 + cover) on = i
  })
  rows.forEach((r, i) => r.classList.toggle('scp-ton', i === Math.max(on, 0)))
}

function scpCaretBlock() {
  const doc = $('#scpDoc')
  const s = getSelection()
  if (!doc || !s.rangeCount) return null
  let n = s.getRangeAt(0).startContainer
  while (n && n !== doc) {
    if (n.nodeType === 1 && n.parentNode && (n.parentNode === doc || (n.dataset && n.dataset.k))) {
      if (n.dataset && n.dataset.k) return n
    }
    n = n.parentNode
  }
  return null
}

function scpSetK(k) {
  const b = scpCaretBlock()
  if (!b) return
  b.dataset.k = k
  b.className = 'scp-' + k
  scpEdInput()
}

const SCP_ZOOM_STEPS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2]

function scpTool(k) {
  if (!scpEd) return
  if (k === 'close') return scpEdClose(false)
  if (k === 'zin' || k === 'zout' || k === 'zreset') {
    /* 八档（一路放大 100→110→125→150→200、一路缩小 →90→75→50，到头再点不动、钮也不灰）；
       中间那个百分比本身是「恢复 100%」 */
    const steps = SCP_ZOOM_STEPS
    const i = steps.indexOf(scpEd.zoom)
    scpEd.zoom = k === 'zreset' ? 1 : steps[Math.max(0, Math.min(steps.length - 1, (i < 0 ? steps.indexOf(1) : i) + (k === 'zin' ? 1 : -1)))]
    const pg = $('#scpPage')
    if (pg) pg.style.setProperty('--scpz', String(scpEd.zoom))
    $('#scpZoom').textContent = Math.round(scpEd.zoom * 100) + '%'
    return
  }
  if (scpEd.diff) return
  const doc = $('#scpDoc')
  if (!doc) return
  if (k === 'h') { $('#scpHm').classList.toggle('on'); return }
  if (document.activeElement !== doc && !doc.contains(document.activeElement)) doc.focus()
  if (k === 'undo' || k === 'redo') { document.execCommand(k); scpEdInput(); return }
  if (k === 'b' || k === 'i' || k === 's') {
    document.execCommand(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'strikeThrough')
    scpEdInput()
    return
  }
  if (k === 'list') {
    const b = scpCaretBlock()
    if (b) scpSetK(b.dataset.k === 'li' ? 'p' : 'li')
  }
}

// ---------------------------------------------------------------- 划词改稿

function scpBlockOf(node, doc) {
  const blocks = scpBlocks(doc)
  let n = node
  while (n && n !== doc) {
    const i = blocks.indexOf(n)
    if (i >= 0) return i
    n = n.parentNode
  }
  return -1
}

function scpSelCheck() {
  const doc = $('#scpDoc')
  if (!doc || !scpEd || scpEd.diff) return scpBubHide()
  const s = getSelection()
  if (!s.rangeCount || s.isCollapsed) return scpBubHide()
  const r = s.getRangeAt(0)
  if (!doc.contains(r.commonAncestorContainer)) return scpBubHide()
  const text = s.toString().trim()
  if (!text) return scpBubHide()
  const a = scpBlockOf(r.startContainer, doc), b = scpBlockOf(r.endContainer, doc)
  if (a < 0 || b < 0) return scpBubHide()
  scpEd.sel = { text, lineStart: a + 1, lineEnd: b + 1 }
  const at = a === b ? String(a + 1) : (a + 1) + '-' + (b + 1)
  const host = $('#scpe').getBoundingClientRect()
  const rr = r.getBoundingClientRect()
  let bub = $('#scpBub')
  if (!bub) {
    bub = document.createElement('div')
    bub.id = 'scpBub'
    bub.className = 'scp-bub'
    bub.setAttribute('role', 'dialog')
    bub.innerHTML = ("<input class=\"scp-bin\" placeholder=\"输入修改要求…\"><button class=\"scp-badd\">" + (window.popH?window.popH("workflow:addToChat"):"添加到聊天") + "</button><button class=\"scp-bsend\" disabled>" + (window.popH?window.popH("workflow:send"):"发送") + "</button>")
    $('#scpe').appendChild(bub)
    const inp = bub.querySelector('.scp-bin'), send = bub.querySelector('.scp-bsend')
    inp.oninput = () => { send.disabled = !inp.value.trim() }
    inp.onkeydown = (e) => {
      e.stopPropagation()
      if (imeKey(e)) return
      if (e.key === 'Enter' && inp.value.trim()) { e.preventDefault(); scpSelGo(true) }
      if (e.key === 'Escape') scpBubHide()
    }
    bub.querySelector('.scp-badd').onclick = () => scpSelGo(false)
    send.onclick = () => scpSelGo(true)
  }
  bub.setAttribute('aria-label', '划词操作 · ' + scpEd.fileName + '(' + at + ')')
  const left = Math.max(8, Math.min(rr.left - host.left, host.width - 368))
  const top = rr.bottom - host.top + 8 + 50 > host.height ? rr.top - host.top - 58 : rr.bottom - host.top + 8
  bub.style.left = Math.round(left) + 'px'
  bub.style.top = Math.round(top) + 'px'
}

function scpBubHide() {
  const b = $('#scpBub')
  if (b) b.remove()
}

/**
 * 「添加到聊天」= 这段划选变成输入框上方一枚芯片（「第一集(15)」），人接着打要求；
 * 「发送」= 带着浮条里那句要求直接发出去。两条都先把手改存盘 —— 行号是按服务端那份数的。
 * 当前对话不是这张剧本的，先问一句要不要切过去。
 */
async function scpSelGo(send) {
  if (!scpEd || !scpEd.sel) return
  const bub = $('#scpBub')
  const instr = bub ? bub.querySelector('.scp-bin').value.trim() : ''
  if (send && !instr) return
  const sel = scpEd.sel
  await scpEdSave()
  const at = sel.lineStart === sel.lineEnd ? String(sel.lineStart) : sel.lineStart + '-' + sel.lineEnd
  const ref = { label: scpEd.fileName + '(' + at + ')', path: scpEd.path, fileName: scpEd.fileName, lineStart: sel.lineStart, lineEnd: sel.lineEnd, text: sel.text }
  scpBubHide()
  getSelection().removeAllRanges()
  await scpLinkSession()
  scpSelRef = ref
  scpChipsSync()
  if (send) {
    if (agtRun) { toast(((window.popT?window.popT("workflow:selectionQueued"):"它还在跑，这段划选已放进输入框，等它说完再发。"))); if (instr) agtSetVal(instr); return }
    toast(((window.popT?window.popT("workflow:sentToAgent"):"已发送给 Agent")))
    await agtFire(instr)
    return
  }
  if (instr) agtSetVal(instr)
  const inp = $('#agtIn')
  if (inp) { inp.focus(); agtCaretEnd() }
}

/** 划选的「添加到聊天 / 发送」直接落到这张剧本关联的那条对话（不问） */
async function scpLinkSession() {
  if (!agtOn()) await window.agtToggle()
  const sid = scpLinkedSid()
  if (sid && !(agtS && agtS.id === sid)) await window.agtOpen(sid)
}

/** 编辑器开着的这张剧本关联的对话 id（建它的那条剧本会话） */
function scpLinkedSid() {
  const n = scpEd && nodeById(scpEd.nodeId)
  return (n && n.data && n.data.sessionId) || (scpEd && scpEd.info && scpEd.info.sessionId) || ''
}

// ---------------------------------------------------------------- 修改审阅
/*
 * 作品完成之后 Agent 的改动落在草稿区（script/<k>_draft/…），编辑器进审阅态：
 * 顶上浮条「⌃ 1/N ⌄ ｜ ↺ 全部撤回 ｜ ✓ 全部接受」，每节（### 场次）上方「本节共改动 N 处 全部撤回 全部接受」，
 * 每一处悬停出「撤回 / 接受」。全部处理完，把合好的正文交给 /review（accept 写回正本、删草稿；全撤回就只删草稿）。
 */

function scpDiffLines(A, B) {
  let s = 0
  while (s < A.length && s < B.length && A[s] === B[s]) s++
  let ea = A.length, eb = B.length
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb-- }
  const a = A.slice(s, ea), b = B.slice(s, eb), n = a.length, m = b.length
  const ops = []
  for (let i = 0; i < s; i++) ops.push(['=', i, i])
  if (n * m > 4000000) {
    for (let i = 0; i < n; i++) ops.push(['-', s + i])
    for (let j = 0; j < m; j++) ops.push(['+', s + j])
  } else {
    const W = m + 1, T = new Uint32Array((n + 1) * W)
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      T[i * W + j] = a[i] === b[j] ? T[(i + 1) * W + j + 1] + 1 : Math.max(T[(i + 1) * W + j], T[i * W + j + 1])
    }
    let i = 0, j = 0
    while (i < n && j < m) {
      if (a[i] === b[j]) { ops.push(['=', s + i, s + j]); i++; j++ }
      else if (T[(i + 1) * W + j] >= T[i * W + j + 1]) { ops.push(['-', s + i]); i++ }
      else { ops.push(['+', s + j]); j++ }
    }
    while (i < n) { ops.push(['-', s + i]); i++ }
    while (j < m) { ops.push(['+', s + j]); j++ }
  }
  for (let k = 0; k < A.length - ea; k++) ops.push(['=', ea + k, eb + k])
  return ops
}

function scpMakeDiff(origin, draft) {
  const A = String(origin).split('\n'), B = String(draft).split('\n')
  const segs = []
  let h = null
  for (const op of scpDiffLines(A, B)) {
    if (op[0] === '=') { h = null; segs.push({ eq: B[op[2]] }); continue }
    if (!h) { h = { dels: [], adds: [], state: null }; segs.push({ h }) }
    if (op[0] === '-') h.dels.push(A[op[1]])
    else h.adds.push(B[op[1]])
  }
  const hunks = segs.filter((x) => x.h).map((x) => x.h)
  hunks.forEach((x, i) => { x.i = i })
  return { segs, hunks }
}

function scpMerge(d) {
  const out = []
  for (const s of d.segs) {
    if (s.h) out.push(...(s.h.state === 'reject' ? s.h.dels : s.h.adds))
    else out.push(s.eq)
  }
  return out.join('\n')
}

function scpCharDiff(o, n) {
  const a = Array.from(o), b = Array.from(n)
  if (a.length * b.length > 250000) return '<span class="scp-rm">' + esc(o) + '</span><span class="scp-ad">' + esc(n) + '</span>'
  const W = b.length + 1, T = new Uint32Array((a.length + 1) * W)
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    T[i * W + j] = a[i] === b[j] ? T[(i + 1) * W + j + 1] + 1 : Math.max(T[(i + 1) * W + j], T[i * W + j + 1])
  }
  let i = 0, j = 0, out = '', run = '', kind = ''
  const flush = () => {
    if (!run) return
    out += kind === '=' ? esc(run) : '<span class="' + (kind === '-' ? 'scp-rm' : 'scp-ad') + '">' + esc(run) + '</span>'
    run = ''
  }
  const push = (k, c) => { if (k !== kind) { flush(); kind = k } run += c }
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push('=', a[i]); i++; j++ }
    else if (T[(i + 1) * W + j] >= T[i * W + j + 1]) { push('-', a[i]); i++ }
    else { push('+', b[j]); j++ }
  }
  while (i < a.length) { push('-', a[i]); i++ }
  while (j < b.length) { push('+', b[j]); j++ }
  flush()
  return out
}

function scpHunkHtml(h) {
  if (h.state) {
    return (h.state === 'reject' ? h.dels : h.adds).map((l) => scpBlockHtml(l)).join('')
  }
  let body = ''
  if (h.dels.length === h.adds.length) {
    body = h.dels.map((o, k) => {
      const ko = scpLineK(o), kn = scpLineK(h.adds[k])
      if (ko[0] !== kn[0]) return scpBlockHtml(o, 'scp-rm') + scpBlockHtml(h.adds[k], 'scp-ad')
      return '<div class="scp-' + kn[0] + '" data-k="' + kn[0] + '">' + (scpCharDiff(ko[1], kn[1]) || '<br>') + '</div>'
    }).join('')
  } else {
    body = h.dels.map((l) => scpBlockHtml(l, 'scp-rm')).join('') + h.adds.map((l) => scpBlockHtml(l, 'scp-ad')).join('')
  }
  return '<div class="scp-hunk' + (scpEd.cur === h.i ? ' scp-cur' : '') + '" data-scp-h="' + h.i + '">'
    + '<div class="scp-hk"><button class="scp-sb" data-scp-hr="' + h.i + '">' + SCP_I.reject + ((window.popH?window.popH("workflow:undo"):"撤回") + "</button>")
    + '<button class="scp-sb" data-scp-ha="' + h.i + '">' + SCP_I.check + ((window.popH?window.popH("workflow:accept"):"接受") + "</button></div>") + body + '</div>'
}

/**
 * 节 = 从一个 1–3 级标题到下一个（heading level 1–3 切节，
 * 改动从某个标题起头就算那个标题的节）。标题之前那一截算第 0 节
 */
function scpSections(d) {
  let sec = 0
  const of = []
  for (const s of d.segs) {
    if (s.eq !== undefined ? /^#{1,3} /.test(s.eq) : /^#{1,3} /.test(s.h.adds[0] || '')) sec++
    of.push(sec)
  }
  return of
}

/** 这一份里还有待处理修改的节（按出现顺序），每节带它那几处 */
function scpRvSecs(d) {
  if (!d) return []
  const secOf = scpSections(d)
  const out = []
  d.segs.forEach((s, i) => {
    if (!s.h || s.h.state) return
    const last = out[out.length - 1]
    if (last && last.sec === secOf[i]) last.hunks.push(s.h)
    else out.push({ sec: secOf[i], hunks: [s.h] })
  })
  return out
}

/*
 * 修改审阅是跨文件的（09-30 起）：
 * 顶上那条的 N = 所有有草稿的文件里待处理的节数之和（按目录顺序接起来），⌃⌄ 一节一节走、到头绕回，
 * 走到别的文件就打开那一份；顶上「全部撤回 / 全部接受」管所有文件；目录里切文件不问、草稿留着；
 * 退出编辑器问一次，确认后所有文件没处理的都撤回。
 * 当前这份的 diff 在 scpEd.diff；别的文件的在 scpEd.rv[path] = { origin, draft, diff }（带着已经点过的撤回 / 接受）。
 */
function scpRvDiff(path) {
  if (path === scpEd.path) return scpEd.diff
  return scpEd.rv[path] ? scpEd.rv[path].diff : null
}

/** 有待处理修改的文件，按目录顺序；每份带节数 n 和它在总数里的起点 off */
function scpRvFiles() {
  const order = scpEd.flat.map((x) => x.path)
  const paths = new Set(Object.keys(scpEd.rv))
  if (scpEd.diff) paths.add(scpEd.path)
  let off = 0
  return [...paths].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((path) => {
    const f = { path, n: scpRvSecs(scpRvDiff(path)).length, off }
    off += f.n
    return f
  })
}

/** 顶上计数的「当前第几」：在有改动的那份里就是它的起点 + 当前节；不在就是排在它前面那几份的节数 */
function scpRvAt(files) {
  const me = files.find((f) => f.path === scpEd.path)
  if (me && me.n) return { at: me.off + Math.min(Math.max(scpEd.curSec, 0), me.n - 1), has: true }
  const order = scpEd.flat.map((x) => x.path)
  const mine = order.indexOf(scpEd.path)
  return { at: files.filter((f) => order.indexOf(f.path) < mine).reduce((a, f) => a + f.n, 0), has: false }
}

/** 别的有草稿的文件读进来算节数（打开编辑器、提交一份、Agent 又落了文件之后各跑一次） */
async function scpRvLoad() {
  const ed = scpEd
  if (!ed) return
  for (const p of ed.info.pairs || []) {
    const path = p.origin_path
    if (path === ed.path || ed.rv[path]) continue
    try {
      const r = await api(scpUrl(ed.nodeId, '/file?path=' + encodeURIComponent(path)))
      if (scpEd !== ed) return
      if (path !== ed.path && r.draftContent != null && r.draftContent !== r.content) {
        ed.rv[path] = { origin: r.content, draft: r.draftContent, diff: scpMakeDiff(r.content, r.draftContent) }
      }
    } catch (err) { /* 这一份读不到就先不算它，下次刷新再来 */ }
  }
  if (scpEd === ed) scpRvBarSync()
}

/** 目录和草稿对重新拿一次（别的文件被改了、或者提交完） */
async function scpRvRefresh() {
  const ed = scpEd
  if (!ed) return
  try {
    const info = await api(scpUrl(ed.nodeId))
    if (scpEd !== ed) return
    ed.info = info
    ed.flat = scpTocFlat(info.toc || [])
    const live = new Set((info.pairs || []).map((p) => p.origin_path))
    for (const path of Object.keys(ed.rv)) if (!live.has(path)) delete ed.rv[path]
  } catch (err) { return }
  scpTocRender()
  await scpRvLoad()
}

function scpDiffBarHtml() {
  const files = scpRvFiles()
  const total = files.reduce((a, f) => a + f.n, 0)
  if (!total) return '<i id="scpDbar" hidden></i>'
  const p = scpRvAt(files)
  return '<div class="scp-dbar" id="scpDbar" role="toolbar" aria-label="修改审阅">'
    + '<button class="scp-db" data-scp-nav="-1" title="上一节的改动" aria-label="上一节的改动">' + SCP_I.up + '</button>'
    + '<span class="scp-dn">' + (p.has ? p.at + 1 : p.at) + '/' + total + '</span>'
    + '<button class="scp-db" data-scp-nav="1" title="下一节的改动" aria-label="下一节的改动">' + SCP_I.down + '</button><i class="scp-sep"></i>'
    + '<button class="scp-db" data-scp-all="reject">' + SCP_I.reject + ((window.popH?window.popH("workflow:revertAll"):"全部撤回") + "</button>")
    + '<button class="scp-db" data-scp-all="accept">' + SCP_I.check + ((window.popH?window.popH("workflow:acceptAll"):"全部接受") + "</button></div>")
}

function scpRvBarSync() {
  const old = $('#scpDbar')
  if (!old || !scpEd) return
  old.outerHTML = scpDiffBarHtml()
  scpRvBarBind()
}

function scpRvBarBind() {
  for (const b of document.querySelectorAll('#scpDbar [data-scp-nav]')) b.onclick = () => scpRvNav(Number(b.dataset.scpNav))
  for (const b of document.querySelectorAll('#scpDbar [data-scp-all]')) b.onclick = () => scpRvAll(b.dataset.scpAll)
}

/** ⌃⌄：一节一节走，到头绕回；落在别的文件就打开那一份 */
async function scpRvNav(dir) {
  if (!scpEd) return
  const files = scpRvFiles()
  const total = files.reduce((a, f) => a + f.n, 0)
  if (!total) return
  const p = scpRvAt(files)
  const to = ((dir === 1 ? (p.has ? p.at + 1 : p.at) : p.at - 1) % total + total) % total
  const f = files.find((x) => x.n && to < x.off + x.n)
  if (!f) return
  if (f.path !== scpEd.path) await scpGoFile(f.path)
  if (!scpEd || scpEd.path !== f.path) return
  scpRvReveal(to - f.off)
}

function scpRvReveal(local) {
  const secs = scpRvSecs(scpEd.diff)
  const s = secs[Math.min(local, secs.length - 1)]
  if (!s) return
  scpEd.curSec = Math.min(local, secs.length - 1)
  scpEd.cur = s.hunks[0].i
  scpEdRender()
  // 滚到这一节的标题；顶上那条浮在滚动区上面，所以停在它下沿之下
  const bar = document.querySelector('#scpDiff [data-scp-sec="' + s.sec + '"]')
  const head = bar && bar.nextElementSibling && /^h[123]$/.test(bar.nextElementSibling.dataset.k || '') ? bar.nextElementSibling : null
  const el = head || bar || document.querySelector('#scpDiff [data-scp-h="' + s.hunks[0].i + '"]')
  if (el) { el.style.scrollMarginTop = '60px'; el.scrollIntoView({ block: 'start', behavior: 'smooth' }) }
}

/** 别的文件那一份按点过的状态提交：还没点的一律按 st；全是撤回就只删草稿 */
async function scpRvCommit(ed, path, d, st) {
  for (const h of d.hunks) if (!h.state) h.state = st
  const r = await post(scpUrl(ed.nodeId, '/review'), d.hunks.every((h) => h.state === 'reject')
    ? { path, action: 'reject' } : { path, action: 'accept', content: scpMerge(d) })
  delete ed.rv[path]
  delete scpNodeCache(ed.nodeId).files[path]
  if (r && r.pairs) ed.info.pairs = r.pairs
}

/** 顶上「全部撤回 / 全部接受」：先别的文件、再当前这份（当前那份整份接受 / 撤回，其余逐份写回） */
async function scpRvAll(st, closing) {
  const ed = scpEd
  if (!ed || ed.rvBusy) return
  ed.rvBusy = true
  let ok = true
  try {
    await scpRvLoad()
    for (const path of Object.keys(ed.rv)) {
      try { await scpRvCommit(ed, path, ed.rv[path].diff, st) } catch (err) { ok = false }
    }
    // 读不进来的那几份：撤回只要删草稿，照样能做；接受得有草稿正文，只能留着下次
    for (const p of (ed.info.pairs || []).slice()) {
      if (p.origin_path === ed.path || st !== 'reject') continue
      try { await scpRvCommit(ed, p.origin_path, { segs: [], hunks: [] }, st) } catch (err) { ok = false }
    }
    if (ed.diff) {
      for (const h of ed.diff.hunks) if (!h.state) h.state = st
      await scpDiffCommit(Boolean(closing))
    }
  } finally { ed.rvBusy = false }
  if (!ok) toast(((window.popT?window.popT("workflow:saveFailed"):"保存失败")), true)
  if (!closing && scpEd === ed) scpRvBarSync()
  scpSoon()
}

function scpDiffHtml() {
  const d = scpEd.diff
  const secOf = scpSections(d)
  const open = {}
  d.segs.forEach((s, i) => { if (s.h && !s.h.state) open[secOf[i]] = (open[secOf[i]] || 0) + 1 })
  let out = ''
  let shown = -1
  d.segs.forEach((s, i) => {
    const sec = secOf[i]
    if (sec !== shown) {
      shown = sec
      if (open[sec]) {
        out += '<div class="scp-sbar" data-scp-sec="' + sec + '">这一节改了 ' + open[sec] + ' 处'
          + '<button class="scp-sb" data-scp-sr="' + sec + '">' + SCP_I.reject + ((window.popH?window.popH("workflow:revertAll"):"全部撤回") + "</button>")
          + '<button class="scp-sb" data-scp-sa="' + sec + '">' + SCP_I.check + ((window.popH?window.popH("workflow:acceptAll"):"全部接受") + "</button></div>")
      }
    }
    out += s.h ? scpHunkHtml(s.h) : scpBlockHtml(s.eq)
  })
  return out
}

function scpDiffBind(pg) {
  const d = scpEd.diff
  const secOf = scpSections(d)
  const setSec = (sec, st) => { d.segs.forEach((s, i) => { if (s.h && !s.h.state && secOf[i] === sec) s.h.state = st }); scpDiffAfter() }
  for (const b of pg.querySelectorAll('[data-scp-hr]')) b.onclick = () => { d.hunks[Number(b.dataset.scpHr)].state = 'reject'; scpDiffAfter() }
  for (const b of pg.querySelectorAll('[data-scp-ha]')) b.onclick = () => { d.hunks[Number(b.dataset.scpHa)].state = 'accept'; scpDiffAfter() }
  for (const b of pg.querySelectorAll('[data-scp-sr]')) b.onclick = () => setSec(Number(b.dataset.scpSr), 'reject')
  for (const b of pg.querySelectorAll('[data-scp-sa]')) b.onclick = () => setSec(Number(b.dataset.scpSa), 'accept')
}

function scpDiffAfter() {
  const sc = $('#scpScroll')
  const top = sc ? sc.scrollTop : 0
  if (scpEd.diff.hunks.every((h) => h.state)) { scpDiffCommit(false); return }
  scpEdRender()
  if (sc) sc.scrollTop = top
}

/** 这一份全部处理完：合好的正文写回正本、删草稿（全撤回就只删草稿）。回包带着剩下的草稿对，顶上那条跟着算 */
async function scpDiffCommit(quiet) {
  const ed = scpEd
  if (!ed || !ed.diff) return
  const d = ed.diff
  const allReject = d.hunks.every((h) => h.state === 'reject')
  const body = allReject ? { path: ed.path, action: 'reject' } : { path: ed.path, action: 'accept', content: scpMerge(d) }
  try {
    const r = await post(scpUrl(ed.nodeId, '/review'), body)
    if (r && r.pairs) ed.info.pairs = r.pairs
    delete scpNodeCache(ed.nodeId).files[ed.path]
    if (!quiet && scpEd === ed) await scpEdLoad(ed.path)
    scpSoon()
  } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
}

// ---------------------------------------------------------------- 剧本设定器
/*
 * 选项全部来自服务端下发的 scriptPreset，这里一项都不写死。
 * 画风「自定义」只收文字想法 —— 剧本 agent 不看图，传了也读不到。
 *
 * 2026-09-27 重做成「骨架只搭一次、之后逐块改」。
 * 原来每点一下整窗 innerHTML 重画：转轮没法有过渡、画风浮层一选就滚回顶上、悬停着的那颗被换掉 ——
 * 用户的原话是「初始选择容易选不中」「题材 + 画风没有动画」。
 */

const SCP_FIELD_ICO = { audience: 'people', characters: 'character', era: 'theater', highlights: 'hook', visualStyle: 'picture' }
/** 没封面的题材 / 画风按序号挑一对渐变 */
const SCP_GRAD = [['#7dd3fc', '#6366f1'], ['#f9a8d4', '#a855f7'], ['#fcd34d', '#f97316'], ['#86efac', '#0ea5e9'], ['#c4b5fd', '#ec4899'], ['#94a3b8', '#475569']]
/** 开着的设定器：两个转轮、球的弹簧、要在关的时候拆掉的监听 */
let scpDlgW = null

function scpP() { return scpCfg && scpCfg.scriptPreset }

/** 球、转轮小圆、画风卡的底：有封面用封面，没有按序号给渐变 */
function scpCover(g, i) {
  if (g && g.coverUrl) return 'background-image:url(' + esc(g.coverUrl) + ')'
  const c = SCP_GRAD[Math.max(i || 0, 0) % SCP_GRAD.length]
  return 'background-image:linear-gradient(135deg,' + c[0] + ',' + c[1] + ')'
}

/** 空草稿，或者照一条爆款预设填好的草稿（字段按上限截、集数夹在 min..max、结构没有就空） */
function scpDraftFrom(hotKey) {
  const P = scpP()
  const d = { genre: P.genres[0].key, other: '', fusion: null, fother: '', fields: {}, custom: '', styleImage: '', styleUploading: false,
    structure: P.structure.default || null, episodes: P.episodes.default == null ? null : P.episodes.default, hot: null, prompt: '' }
  const h = hotKey && P.hotPresets.find((x) => x.key === hotKey)
  if (!h) return d
  const fields = {}
  for (const f of P.fields) {
    const ks = ((h.fields || {})[f.fieldKey] || []).filter((k) => f.options.some((o) => o.key === k)).slice(0, f.maxSelect)
    if (ks.length) fields[f.fieldKey] = ks
  }
  const has = (k) => P.genres.some((g) => g.key === k)
  const genre = has(h.genreKey) ? h.genreKey : P.genres[0].key
  return Object.assign(d, {
    genre, fields,
    fusion: h.fusionGenreKey && h.fusionGenreKey !== genre && has(h.fusionGenreKey) ? h.fusionGenreKey : null,
    structure: h.structure && P.structure.options.some((o) => o.key === h.structure) ? h.structure : null,
    episodes: typeof h.episodes === 'number' ? Math.min(Math.max(h.episodes, P.episodes.min), P.episodes.max) : null,
    hot: h.key, prompt: h.prompt || '',
  })
}

async function scpDlgOpen(hotKey) {
  if (!scpCfg) await scpLoadCfg()
  if (!scpP()) return toast(((window.popT?window.popT("workflow:scriptSettingsUnavailable"):"剧本设定器没加载出来，稍后再试")), true)
  scpDlgClose(true)
  scpDraft = hotKey ? scpDraftFrom(hotKey)
    : scpPreset ? Object.assign(scpDraftFrom(null), JSON.parse(JSON.stringify(scpPreset.draft)), { prompt: '' }) : scpDraftFrom(null)
  scpFp = null
  scpFpQ = ''
  const el = document.createElement('div')
  el.id = 'scpd'
  document.body.appendChild(el)
  scpDlgBuild(el)
  requestAnimationFrame(() => el.classList.add('scp-in'))
}

/** 关：先淡出 .2s 再拆。now = 立刻拆，换一张新的时候用 */
function scpDlgClose(now) {
  if (scpDlgW) { for (const f of scpDlgW.off) f(); scpDlgW = null }
  scpDraft = null
  scpFp = null
  const el = $('#scpd')
  if (!el) return
  el.removeAttribute('id')
  if (now === true) { el.remove(); return }
  el.classList.remove('scp-in')
  el.style.pointerEvents = 'none'
  setTimeout(() => el.remove(), 200)
}

function scpFieldNames(f) {
  const d = scpDraft
  return (d.fields[f.fieldKey] || []).map((k) => {
    const o = f.options.find((x) => x.key === k)
    if (!o) return ''
    return o.freeInput && f.variant === 'image' ? (d.custom.trim() || o.name.trim()) : o.name.trim()
  }).filter(Boolean)
}

/** 卡上那行字 + 算不算「填了」（集数卡是「20 集 · 三幕式」，没选就「自动」） */
function scpCardVal(fk) {
  const P = scpP(), d = scpDraft
  if (fk === 'episodes') {
    const st = d.structure && P.structure.options.find((x) => x.key === d.structure)
    const eu = d.episodes != null ? d.episodes + ' 集' : '自动'
    return [st ? eu + ' · ' + st.name : eu, d.episodes != null || Boolean(st)]
  }
  const f = P.fields.find((x) => x.fieldKey === fk)
  const names = f ? scpFieldNames(f) : []
  return [names.length ? names.join('、') : '自动', names.length > 0]
}

function scpFcHtml(fk, name, ico) {
  return '<button type="button" class="scp-fc" data-scp-fc="' + fk + '" data-filled="0"><span class="scp-fci"><span>' + ico + '</span></span>'
    + '<span class="scp-fcu"><span class="scp-fcn">' + esc(name) + '</span><span class="scp-fcv"></span></span></button>'
}

function scpCardsSync() {
  for (const c of document.querySelectorAll('#scpd [data-scp-fc]')) {
    const [v, filled] = scpCardVal(c.dataset.scpFc)
    const t = c.querySelector('.scp-fcv')
    if (t.textContent !== v) t.textContent = v
    c.dataset.filled = filled ? '1' : '0'
  }
}

function scpOrbHtml() {
  const ph = '输入其他题材类型...'
  return '<div class="scp-pv" id="scpPv"><div class="scp-stage" id="scpStage"><canvas class="scp-wcv" id="scpWcv" aria-hidden="true"></canvas>'
    + '<div class="scp-pri" id="scpPri"><span class="scp-glow"></span><span class="scp-mat"></span></div>'
    + ("<div class=\"scp-fus\" id=\"scpFus\"><button type=\"button\" class=\"scp-fball\" data-scp-fu=\"add\" aria-label=\"" + (window.popH?window.popH("workflow:combineGenres"):"融合题材") + "\">") + SCP_I.add + ("<span>" + (window.popH?window.popH("workflow:combineGenres"):"融合题材") + "</span></button>")
    + '<div class="scp-fin"><span class="scp-glow"></span><span class="scp-mat"></span></div></div>'
    + '<button type="button" class="scp-frm" data-scp-fu="rm" aria-label="移除融合题材" tabindex="-1">' + SCP_I.minus + '</button>'
    + '<div class="scp-cin scp-p" data-active="0"><textarea id="scpOther" maxlength="20" placeholder="' + ph + '" aria-label="' + ph + '" tabindex="-1" disabled></textarea></div>'
    + '<div class="scp-cin scp-s" data-active="0"><textarea id="scpFother" maxlength="20" placeholder="' + ph + '" aria-label="' + ph + '" tabindex="-1" disabled></textarea></div>'
    + '</div></div>'
}

/** 给一颗球换题材。只在题材真变了的时候换 —— 身子重新挂一次，挤压回弹那段 .85s 就是靠这个重播的（按 genre key 重挂） */
function scpBall(host, g, i) {
  if (!host || !g) return
  const glow = host.querySelector('.scp-glow'), mat = host.querySelector('.scp-mat')
  if (mat.dataset.k === g.key) return
  mat.dataset.k = g.key
  const st = scpCover(g, i)
  glow.setAttribute('style', st)
  mat.innerHTML = '<span class="scp-body"><span class="scp-photo" style="' + st + '"></span><span class="scp-rim"></span><span class="scp-sheen"></span></span>'
}

/** 题材 / 融合一变就调：两颗球、融合钮、自填卡、右转轮的显隐和两边互相禁掉的那一格 */
function scpOrbSync() {
  const P = scpP(), d = scpDraft, W = scpDlgW
  if (!d || !W) return
  const gi = Math.max(0, P.genres.findIndex((g) => g.key === d.genre)), g = P.genres[gi]
  const fi = d.fusion ? P.genres.findIndex((x) => x.key === d.fusion) : -1, fu = fi >= 0 ? P.genres[fi] : null
  scpBall($('#scpPri'), g, gi)
  const fus = $('#scpFus')
  fus.classList.toggle('on', Boolean(fu))
  if (fu) scpBall(fus.querySelector('.scp-fin'), fu, fi)
  $('#scpStage').classList.toggle('scp-paired', Boolean(fu))
  const frm = $('#scpd .scp-frm')
  const rmOn = Boolean(fu) && !fu.freeInput
  frm.classList.toggle('on', rmOn)
  frm.tabIndex = rmOn ? 0 : -1
  const pf = Boolean(g.freeInput), ff = Boolean(fu && fu.freeInput)
  for (const [box, on] of [[$('#scpd .scp-cin.scp-p'), pf], [$('#scpd .scp-cin.scp-s'), ff]]) {
    const was = box.dataset.active === '1'
    box.dataset.active = on ? '1' : '0'
    const t = box.querySelector('textarea')
    t.disabled = !on
    t.tabIndex = on ? 0 : -1
    if (on && !was) t.focus({ preventScroll: true })
  }
  W.water.set(Boolean(fu), [pf, ff])
  const gk = g.key + ':' + (fu ? fu.key : '')
  if (W.gl && gk !== W.glKey) {
    W.glKey = gk
    W.gl.update({ primary: g.coverUrl, secondary: fu ? fu.coverUrl : undefined, primaryIndex: gi, secondaryIndex: fi, fusion: Boolean(fu) })
  }
  $('#scpWr').classList.toggle('on', Boolean(fu))
  W.wl.dis(d.fusion)
  W.wr.dis(d.genre)
  W.wr.live(Boolean(fu))
}

/**
 * 题材转轮：
 * 每格 48 高，所有格围成一圈首尾相接；状态只有一个数 pos ——「中线上是第几格」，按格计、可以带小数。
 * 点一格、滚轮、拖动三条路都只改 pos；转的途中压在中线上的那格就是选中（边转边换球），停手之后吸到最近一格能选的。
 * 手感的数照原来：三次缓出、时长 100 + 每 px 1.15ms、封顶 280；滚轮一下最多算 80px、停 80ms 算停手；
 * 拖过 5px 才算拖，松手前最后一下超过 2px 就顺势再滑 6 倍。
 */
function scpWheel(genres, opt) {
  const ROW = 48, n = genres.length
  const st = { pos: 0, sel: opt.sel || null, off: opt.dis || null, live: opt.live !== false }
  let frame = 0, settle = 0, press = null, swallowClick = false
  const ring = (x, span) => (span > 0 ? ((x % span) + span) % span : 0)
  // 环上取近的那个代表：落在 [-span/2, span/2)
  const near = (x, span) => ring(x + span / 2, span) - span / 2
  const centered = () => (n ? ring(Math.round(st.pos), n) : 0)
  const el = document.createElement('div')
  el.className = 'scp-wh' + (opt.mirrored ? ' scp-mir' : '')
  el.innerHTML = '<div class="scp-whi"><div class="scp-whw"><div class="scp-wht">'
    + genres.map((g, i) => '<button type="button" class="scp-g" data-i="' + i + '">'
      + (g.freeInput ? '<span class="scp-gim scp-free">' + SCP_I.penPaper + '</span>' : '<span class="scp-gim" style="' + scpCover(g, i) + '"></span>')
      + '<span class="scp-gn">' + esc(g.name) + '</span></button>').join('')
    + '</div></div><span class="scp-wha">' + SCP_I.tri + '</span></div>'
  const items = [...el.querySelectorAll('.scp-g')]
  // 第 i 格离中线 (i - pos) 格，环上取近的那一侧；减半格是让格子的中心（而不是顶边）对准中线
  const draw = () => items.forEach((b, i) => { b.style.transform = 'translate3d(0, ' + (near((i - st.pos) * ROW, n * ROW) - ROW / 2) + 'px, 0)' })
  const paintMarks = () => items.forEach((b, i) => {
    const k = genres[i].key, blocked = k === st.off
    b.classList.toggle('on', k === st.sel)
    b.classList.toggle('scp-off', blocked)
    b.setAttribute('aria-pressed', String(k === st.sel))
    b.disabled = blocked || !st.live
  })
  // 离第 i 格最近、能选的那一格（另一侧转轮正选着的那格不能选）；一样近的先往下数
  const pickable = (i) => {
    for (let d = 0; d < n; d++) {
      for (const j of d ? [i + d, i - d] : [i]) { const r = ring(j, n); if (genres[r].key !== st.off) return r }
    }
    return ring(i, n)
  }
  const choose = (k) => { if (k !== st.sel) { st.sel = k; paintMarks() } }
  // 转的途中：中线上那格能选、又不是现在选着的，就当场换过去
  const follow = () => {
    if (!n) return
    const k = genres[centered()].key
    if (k !== st.off && k !== st.sel) { choose(k); opt.onSelect(k) }
  }
  const halt = () => { if (frame) cancelAnimationFrame(frame); frame = 0 }
  const calm = () => { if (settle) clearTimeout(settle); settle = 0 }
  // 转到第 target 格，走近的那一圈
  const glide = (target, then) => {
    halt()
    const start = st.pos, delta = near(target - start, n), px = Math.abs(delta) * ROW
    if (px < 0.5) { st.pos = target; draw(); if (then) then(); return }
    const ms = Math.min(280, 100 + 1.15 * px), t0 = performance.now()
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / ms)
      st.pos = p < 1 ? start + delta * (1 - Math.pow(1 - p, 3)) : target
      draw()
      if (p < 1) frame = requestAnimationFrame(tick)
      else { frame = 0; if (then) then() }
    }
    frame = requestAnimationFrame(tick)
  }
  // 停手：吸到最近一格能选的；吸完再报一次（同一格也报，外面靠这一下收尾）
  const settleDown = () => {
    if (!n) return
    const i = pickable(centered())
    glide(i, () => { choose(genres[i].key); opt.onSelect(genres[i].key) })
  }
  const jump = (key, animate) => {
    calm()
    // 拖到一半被外面换了选中：松手后紧跟的那一下 click 不算
    swallowClick = Boolean(press && press.moved)
    press = null
    if (!n) return
    const i0 = key ? genres.findIndex((g) => g.key === key) : -1
    const target = pickable(i0 >= 0 ? i0 : 0)
    if (animate) glide(target)
    else { halt(); st.pos = target; draw() }
  }
  el.addEventListener('wheel', (e) => {
    if (!st.live || !n) return
    e.preventDefault()
    halt()
    st.pos += Math.max(-80, Math.min(80, e.deltaY)) / ROW
    draw()
    follow()
    calm()
    settle = setTimeout(() => { settle = 0; settleDown() }, 80)
  }, { passive: false })
  el.addEventListener('pointerdown', (e) => {
    if (!st.live || e.button !== 0) return
    halt()
    calm()
    press = { y: e.clientY, moved: false, last: 0 }
    swallowClick = false
  })
  el.addEventListener('pointermove', (e) => {
    if (!press) return
    const dy = e.clientY - press.y
    if (!press.moved) {
      if (Math.abs(dy) < 5) return
      press.moved = true
      try { el.setPointerCapture(e.pointerId) } catch (x) { /* 抓不住就不抓，照样能拖 */ }
    }
    press.y = e.clientY
    press.last = dy
    st.pos -= dy / ROW
    draw()
    follow()
  })
  const release = (e) => {
    if (!press) return
    const p = press
    press = null
    if (!p.moved) return
    swallowClick = true
    try { el.releasePointerCapture(e.pointerId) } catch (x) { /* 已经放掉了 */ }
    if (Math.abs(p.last) > 2) glide(st.pos - 6 * p.last / ROW, settleDown)
    else settleDown()
  }
  items.forEach((b, i) => {
    b.onclick = () => {
      if (swallowClick) { swallowClick = false; return }
      const k = genres[i].key
      if (k === st.off || !st.live) return
      calm()
      choose(k)
      opt.onSelect(k)
      glide(i)
    }
  })
  addEventListener('pointerup', release)
  addEventListener('pointercancel', release)
  paintMarks()
  jump(st.sel, false)
  return {
    el,
    /** 从外面换选中（爆款预设、融合开关）：转过去。force = 选中没变也转一次 */
    set(key, animate, force) { if (!force && key === st.sel) return; st.sel = key; paintMarks(); jump(key, animate) },
    dis(key) { if (key !== st.off) { st.off = key; paintMarks() } },
    live(b) { if (Boolean(b) !== st.live) { st.live = Boolean(b); paintMarks() } },
    stop() {
      halt()
      calm()
      removeEventListener('pointerup', release)
      removeEventListener('pointercancel', release)
    },
  }
}

/*
 * 预览球的水面着色器：
 *  - 形状：两颗球在平面上各是一个圆的距离场，三次平滑并集粘成一滴（融合时中间拉出水颈）。
 *    高度直接从距离场换算（单球时正好是半球），法线取高度的梯度 —— 不做光线步进。
 *  - 球里的封面：中间按 0.405 倍铺开、越靠边撑得越开（隔着玻璃珠看的样子），再顺着法线往里折一点；
 *    最外一圈渐渐换成上下倒过来的模糊封面（玻璃内壁的倒影）。
 *  - 光：球外一圈封面平均色的光晕；球面上三块柔光（左侧竖条、顶上一道、右下一块），
 *    靠反射方向只取平面分量，每块会照出内外两道弧；菲涅尔、右下一点亮斑、轮廓上一条细亮线。
 *  - 换题材 280ms smoothstep 交叉溶解。漂浮时轮廓轻微起伏，减少动效时静止。
 * 整段放进模板串里原样可用：没有反引号、没有美元花括号、没有反斜杠。
 */
const SCP_ORB_VS = [
  "attribute vec2 aCorner;",
  "void main() { gl_Position = vec4(aCorner, 0.0, 1.0); }",
].join('\n')
const SCP_ORB_FS = [
  "#ifdef GL_FRAGMENT_PRECISION_HIGH",
  "precision highp float;",
  "#else",
  "precision mediump float;",
  "#endif",
  "uniform vec2 uView;",
  "uniform float uPair;",
  "uniform vec2 uSelf;",
  "uniform vec4 uDrift;",
  "uniform vec2 uLive;",
  "uniform float uTime;",
  "uniform float uFade;",
  "uniform sampler2D uArtA;",
  "uniform sampler2D uArtB;",
  "uniform sampler2D uArtA2;",
  "uniform sampler2D uArtB2;",
  "uniform vec3 uToneA;",
  "uniform vec3 uToneB;",
  "uniform vec3 uToneA2;",
  "uniform vec3 uToneB2;",
  "",
  // 一单位 = 100 CSS px，y 朝下；球半径约 98px（CSS 那层是 200 的圆）
  "const float RADIUS = 0.983;",
  "const float GLUE = 0.22;",
  "const vec3 LUMA = vec3(0.30, 0.59, 0.11);",
  "vec2 cA;",
  "vec2 cB;",
  "float rA;",
  "float rB;",
  "",
  "float glue(float a, float b) {",
  "  float h = max(GLUE - abs(a - b), 0.0) / GLUE;",
  "  return min(a, b) - h * h * h * GLUE / 6.0;",
  "}",
  "",
  // 轮廓起伏：绕球心两个低频角向波，幅度 1.2%，漂浮停了就平
  "float swell(vec2 q, float live, float seed) {",
  "  if (live < 0.001 || dot(q, q) < 0.000001) return 1.0;",
  "  float ang = atan(q.y, q.x);",
  "  return 1.0 + live * 0.012 * (sin(2.0 * ang + uTime * 1.3 + seed) + 0.6 * sin(3.0 * ang - uTime * 0.9 + seed * 2.0));",
  "}",
  "float distA(vec2 p) { vec2 q = p - cA; return rA > 0.001 ? length(q) - rA * swell(q, uLive.x, 0.4) : 9.0; }",
  "float distB(vec2 p) { vec2 q = p - cB; return rB > 0.001 ? length(q) - rB * swell(q, uLive.y, 2.1) : 9.0; }",
  "float shape(vec2 p) { return glue(distA(p), distB(p)); }",
  "",
  // 距离 → 高度：离轮廓往里 s，等于离球心 r + d，半球上那一点的高就是 sqrt(r² - (r + d)²)
  "float height(float d, float r) { float s = r + d; return sqrt(max(r * r - s * s, 0.0)); }",
  "vec3 normalAt(vec2 p, float d, float r) {",
  "  const float e = 0.004;",
  "  vec2 g = vec2(shape(p + vec2(e, 0.0)) - shape(p - vec2(e, 0.0)), shape(p + vec2(0.0, e)) - shape(p - vec2(0.0, e))) / (2.0 * e);",
  "  return normalize(vec3(g * max(r + d, 0.0), height(d, r)));",
  "}",
  "",
  "vec3 inside(sampler2D art, vec2 local, vec3 n) {",
  "  float rho = min(length(local), 1.0);",
  "  float r3 = rho * rho * rho;",
  "  vec2 uv = clamp(0.5 + local * (0.5 + 0.06 * r3 * r3) - n.xy * 0.095, 0.005, 0.995);",
  "  vec3 sharp = texture2D(art, uv).rgb;",
  "  float band = smoothstep(0.78, 0.985, rho);",
  "  if (band < 0.001) return sharp;",
  "  vec2 m = vec2(uv.x, 1.0 - uv.y);",
  "  vec3 soft = texture2D(art, m).rgb * 0.25;",
  "  for (int i = 0; i < 6; i++) {",
  "    float a = float(i) * 1.0472;",
  "    soft += texture2D(art, clamp(m + 0.055 * vec2(cos(a), sin(a)), 0.005, 0.995)).rgb * 0.125;",
  "  }",
  "  return mix(sharp, soft, band * 0.86);",
  "}",
  "",
  "float lamp(vec2 r, vec2 at, vec2 size) { vec2 q = (r - at) / size; return exp(-dot(q, q)); }",
  "vec3 studio(vec3 n, vec3 tone) {",
  "  vec2 r = 2.0 * n.z * n.xy;",
  "  float side = lamp(r, vec2(-0.49, -0.26), vec2(0.22, 1.2));",
  "  float top = lamp(r, vec2(0.24, -0.75), vec2(0.9, 0.28));",
  "  float kick = lamp(r, vec2(0.6, 0.62), vec2(0.4, 0.6));",
  "  return tone * 0.035",
  "    + mix(vec3(0.92, 0.96, 1.0), tone, 0.40) * side * 1.6",
  "    + mix(vec3(0.90, 0.94, 1.0), tone, 0.28) * top * 1.15",
  "    + mix(vec3(0.82, 0.88, 0.96), tone, 0.50) * kick * 1.35;",
  "}",
  "",
  "vec3 tint(vec3 c) { return clamp(c / max(dot(c, LUMA), 0.08), vec3(0.45), vec3(1.75)); }",
  "",
  "void main() {",
  "  vec2 css = gl_FragCoord.xy / uView * vec2(582.0, 428.0);",
  "  vec2 p = vec2(css.x - 291.0, 214.0 - css.y) / 100.0;",
  "  cA = vec2(-0.94, 0.19) * uPair + uDrift.xy / 100.0;",
  "  cB = vec2(0.94, -0.23) * uPair + uDrift.zw / 100.0;",
  "  rA = RADIUS * (1.0 - uSelf.x);",
  "  rB = RADIUS * uPair * (1.0 - uSelf.y);",
  "  float dA = distA(p);",
  "  float dB = distB(p);",
  "  float d = glue(dA, dB);",
  "  float aa = 0.8 * 5.82 / uView.x;",
  "  float cover = 1.0 - smoothstep(-aa, aa, d);",
  "  vec3 toneA = mix(uToneA, uToneA2, uFade);",
  "  vec3 toneB = mix(uToneB, uToneB2, uFade);",
  // 光晕：两颗各算各的，贴着轮廓 0.22、往外 10px 衰到三成多、40px 收干净
  "  float hA = rA > 0.001 ? 0.22 * exp(-max(dA, 0.0) / 0.1) * (1.0 - smoothstep(0.25, 0.45, dA)) * smoothstep(-aa, aa, dA) * (1.0 - uSelf.x) : 0.0;",
  "  float hB = rB > 0.001 ? 0.22 * exp(-max(dB, 0.0) / 0.1) * (1.0 - smoothstep(0.25, 0.45, dB)) * smoothstep(-aa, aa, dB) * (1.0 - uSelf.y) * uPair : 0.0;",
  "  vec4 outer = vec4(toneA * hA + toneB * hB, max(hA * dot(toneA, LUMA), hB * dot(toneB, LUMA)) * 1.1);",
  "  if (cover < 0.001) { gl_FragColor = outer; return; }",
  "  float w = smoothstep(-GLUE, GLUE, dB - dA);",
  "  float r = mix(max(rB, 0.001), max(rA, 0.001), w);",
  "  vec3 n = normalAt(p, d, r);",
  "  vec3 a = mix(inside(uArtA, (p - cA) / max(rA, 0.001), n), inside(uArtA2, (p - cA) / max(rA, 0.001), n), uFade);",
  "  vec3 b = mix(inside(uArtB, (p - cB) / max(rB, 0.001), n), inside(uArtB2, (p - cB) / max(rB, 0.001), n), uFade);",
  "  vec3 photo = mix(b, a, w);",
  "  float seam = (1.0 - smoothstep(0.0, 0.11, abs(dA - dB))) * uPair * (1.0 - uSelf.x) * (1.0 - uSelf.y);",
  "  photo = mix(photo, (a + b) * 0.5, seam * 0.28);",
  "  vec3 tone = tint(mix(toneB, toneA, w));",
  "  float fres = 0.025 + 0.975 * (1.0 - clamp(n.z, 0.0, 1.0));",
  "  vec3 env = studio(n, tone);",
  "  vec3 col = photo * (0.84 + 0.16 * n.z);",
  "  col = mix(col, max(env, col * 0.55), clamp(0.25 * fres + 0.033, 0.0, 0.9));",
  "  col += env * (0.107 + 0.08 * fres);",
  "  col += mix(vec3(1.0), tone, 0.72) * pow(max(dot(n, normalize(vec3(0.5, 0.72, 0.23))), 0.0), 12.0) * 0.3;",
  "  col += mix(vec3(1.0), tone, 0.58) * seam * 0.16;",
  "  col += mix(vec3(0.88, 0.94, 1.0), tone, 0.32) * exp(-abs(d) * 88.0) * 0.25;",
  "  gl_FragColor = vec4(outer.rgb * (1.0 - cover) + col * cover, outer.a * (1.0 - cover) + cover);",
  "}",
].join('\n')

/**
 * 两颗球的动势。
 * 三根弹簧 —— 融合进度、主球自填、融合球自填（刚度 110、阻尼 21，步长夹在 1/240..1/30 秒）；
 * 再加漂浮：x 振 2px、周期 7 秒，y 振 2.5px、周期 9 秒，两颗错开相位；自填时收掉，融合那颗再乘融合进度。
 * 结果写到舞台的 CSS 变量上给 CSS 那层用，同时 tick() 交一份给着色器（含轮廓起伏的幅度）。
 * 动着的时候每帧推，静下来降到 24fps；按住球区、切走页面暂停；减少动效直接到终态、不漂。
 */
function scpWater(stage, pv, fusion, custom) {
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const spring = (on) => ({ x: on ? 1 : 0, v: 0, to: on ? 1 : 0 })
  const pair = spring(fusion), selfs = [spring(custom[0]), spring(custom[1])], springs = [pair, selfs[0], selfs[1]]
  // 两颗球漂浮的相位：[x, y]
  const PHASE = [[0.35, 1.1], [0.55, 1.3]], WX = 2 * Math.PI / 7, WY = 2 * Math.PI / 9
  const drift = [{ x: 0, y: 0 }, { x: 0, y: 0 }]
  const out = { pair: pair.x, selfA: selfs[0].x, selfB: selfs[1].x, ax: 0, ay: 0, bx: 0, by: 0, liveA: 0, liveB: 0 }
  let loop = 0, prev = 0, stamp = -1, paused = false, dead = false
  const settled = (s) => Math.abs(s.to - s.x) + Math.abs(s.v) <= 0.002
  const advance = (s, dt) => {
    s.v += ((s.to - s.x) * 110 - 21 * s.v) * dt
    s.x = Math.max(0, Math.min(1, s.x + s.v * dt))
    if (settled(s)) { s.x = s.to; s.v = 0 }
  }
  const publish = () => {
    const css = stage.style, o = pair.x
    css.setProperty('--w-phx', (-94 * o) + 'px')
    css.setProperty('--w-phy', (19 * o) + 'px')
    css.setProperty('--w-fhx', (94 * o) + 'px')
    css.setProperty('--w-fhy', (-23 * o) + 'px')
    css.setProperty('--w-fs', String(o))
    css.setProperty('--w-pc', String(selfs[0].x))
    css.setProperty('--w-fc', String(selfs[1].x))
    // 自填卡跟着球缩没淡进来；退出自填时直接收
    css.setProperty('--w-pf', String(selfs[0].to ? selfs[0].x : 0))
    css.setProperty('--w-ff', String(selfs[1].to ? selfs[1].x : 0))
    css.setProperty('--w-px', drift[0].x + 'px')
    css.setProperty('--w-py', drift[0].y + 'px')
    css.setProperty('--w-fx', drift[1].x + 'px')
    css.setProperty('--w-fy', drift[1].y + 'px')
    stage.dataset.morph = Math.abs(o - pair.to) > 0.001 ? '1' : '0'
    out.pair = o
    out.selfA = selfs[0].x
    out.selfB = selfs[1].x
    out.ax = drift[0].x
    out.ay = drift[0].y
    out.bx = drift[1].x
    out.by = drift[1].y
  }
  /** 推一步。同一个时间戳只推一次（自己的循环和着色器那边的循环会拿同一个 rAF 时间戳各来一次） */
  const step = (now) => {
    if (dead || paused || still.matches || document.hidden || now === stamp) return out
    stamp = now
    if (springs.every(settled) && prev && now - prev < 1000 / 24 - 1) return out
    const dt = prev ? Math.max(1 / 240, Math.min(1 / 30, (now - prev) / 1000)) : 1 / 60
    prev = now
    springs.forEach((s) => advance(s, dt))
    const t = now / 1000
    for (let i = 0; i < 2; i++) {
      const k = (1 - selfs[i].x) * (i ? pair.x : 1)
      drift[i].x = 2 * Math.sin(t * WX + PHASE[i][0]) * k
      drift[i].y = 2.5 * Math.sin(t * WY + PHASE[i][1]) * k
      out[i ? 'liveB' : 'liveA'] = k
    }
    publish()
    return out
  }
  const run = (now) => {
    loop = 0
    if (dead || paused || document.hidden) return
    step(now)
    loop = requestAnimationFrame(run)
  }
  const halt = () => { if (loop) cancelAnimationFrame(loop); loop = 0 }
  const wake = () => {
    if (dead) return
    if (still.matches) {
      halt()
      springs.forEach((s) => { s.x = s.to; s.v = 0 })
      drift.forEach((p) => { p.x = 0; p.y = 0 })
      out.liveA = out.liveB = 0
      publish()
      return
    }
    if (!loop && !paused && !document.hidden) { prev = 0; loop = requestAnimationFrame(run) }
  }
  const grab = () => { paused = true; halt() }
  const letGo = () => { if (paused) { paused = false; wake() } }
  const shown = () => { if (document.hidden) halt(); else wake() }
  pv.addEventListener('pointerdown', grab)
  addEventListener('pointerup', letGo)
  addEventListener('blur', letGo)
  document.addEventListener('visibilitychange', shown)
  still.addEventListener('change', wake)
  publish()
  wake()
  return {
    tick: step,
    set(f, cu) {
      pair.to = f ? 1 : 0
      selfs[0].to = cu[0] ? 1 : 0
      selfs[1].to = cu[1] ? 1 : 0
      wake()
    },
    stop() {
      dead = true
      halt()
      pv.removeEventListener('pointerdown', grab)
      removeEventListener('pointerup', letGo)
      removeEventListener('blur', letGo)
      document.removeEventListener('visibilitychange', shown)
      still.removeEventListener('change', wake)
    },
  }
}

/**
 * 一张封面裁成居中正方形、画进 512 的画布当贴图，顺手算出整张的平均色（光晕和高光染色用）。
 * 没封面就按序号画一张渐变。CDN 带 ACAO:*，跨域取图可以当贴图；平均色读不出来就当中灰。
 */
function scpWaterPhoto(url, signal, idx) {
  const toneOf = (cv) => {
    try {
      const s = document.createElement('canvas')
      s.width = s.height = 8
      const x = s.getContext('2d')
      x.drawImage(cv, 0, 0, 8, 8)
      const px = x.getImageData(0, 0, 8, 8).data, sum = [0, 0, 0]
      for (let i = 0; i < px.length; i += 4) { sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2] }
      return sum.map((v) => v / 64 / 255)
    } catch (e) { return [0.5, 0.5, 0.5] }
  }
  return new Promise((ok, no) => {
    const cv = document.createElement('canvas')
    cv.width = cv.height = 512
    const x = cv.getContext('2d')
    if (!x) { no(new Error('2d 画布不可用')); return }
    if (!url) {
      const pair = SCP_GRAD[Math.max(idx || 0, 0) % SCP_GRAD.length], g = x.createLinearGradient(0, 0, 512, 512)
      g.addColorStop(0, pair[0])
      g.addColorStop(1, pair[1])
      x.fillStyle = g
      x.fillRect(0, 0, 512, 512)
      ok({ canvas: cv, tone: toneOf(cv) })
      return
    }
    const im = new Image()
    let timer = 0
    const tidy = () => { clearTimeout(timer); signal.removeEventListener('abort', give); im.onload = im.onerror = null }
    const give = () => { tidy(); im.src = ''; no(new Error(((window.popT?window.popT("workbench:cancel"):"取消")))) }
    timer = setTimeout(give, 10000)
    signal.addEventListener('abort', give, { once: true })
    im.crossOrigin = 'anonymous'
    im.onload = () => {
      tidy()
      try {
        const side = Math.min(im.naturalWidth, im.naturalHeight)
        x.drawImage(im, (im.naturalWidth - side) / 2, (im.naturalHeight - side) / 2, side, side, 0, 0, 512, 512)
        ok({ canvas: cv, tone: toneOf(cv) })
      } catch (e) { no(e) }
    }
    im.onerror = () => { tidy(); no(new Error('封面取不到')) }
    im.src = url
  })
}

/**
 * 水面着色器的装配。画布 582×428，比舞台四边各大 72；
 * 四个贴图位：0 主球当前、1 融合球当前、2 主球目标、3 融合球目标。换题材时新封面放进目标位，
 * uFade 在 280ms 里从 0 走到 1（smoothstep），走完目标位和当前位对调；溶解途中又换了，就排在后面等这一段走完。
 * 静止 24fps、溶解中 60fps；减少动效时不溶解、直接换。
 * 起不来（没 WebGL、着色器编不过、上下文丢了）就回 null / 报 ready(false)，CSS 那一层照常显示。
 */
function scpWaterGL(canvas, ready, tick) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' })
  if (!gl) return null
  const own = { prog: gl.createProgram(), quad: gl.createBuffer(), shaders: [], tex: [] }
  const release = () => {
    own.tex.forEach((t) => gl.deleteTexture(t))
    own.shaders.forEach((s) => gl.deleteShader(s))
    gl.deleteBuffer(own.quad)
    gl.deleteProgram(own.prog)
  }
  const SLOT_NAMES = ['uArtA', 'uArtB', 'uArtA2', 'uArtB2'], TONE_NAMES = ['uToneA', 'uToneB', 'uToneA2', 'uToneB2']
  const U = {}
  try {
    if (!own.prog || !own.quad) throw new Error('分配失败')
    for (const [kind, src] of [[gl.VERTEX_SHADER, SCP_ORB_VS], [gl.FRAGMENT_SHADER, SCP_ORB_FS]]) {
      const s = gl.createShader(kind)
      if (!s) throw new Error(((window.popT?window.popT("workflow:shaderUnavailable"):"着色器不可用")))
      own.shaders.push(s)
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(((window.popT?window.popT("workflow:shaderCompileFailed"):"着色器编译失败")))
      gl.attachShader(own.prog, s)
    }
    gl.linkProgram(own.prog)
    if (!gl.getProgramParameter(own.prog, gl.LINK_STATUS)) throw new Error('链接失败')
    gl.useProgram(own.prog)
    // 一个盖满画布的四边形，三角带四个角
    gl.bindBuffer(gl.ARRAY_BUFFER, own.quad)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const corner = gl.getAttribLocation(own.prog, 'aCorner')
    gl.enableVertexAttribArray(corner)
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
    SLOT_NAMES.forEach((name, i) => {
      const t = gl.createTexture()
      if (!t) throw new Error(((window.popT?window.popT("workflow:textureAllocationFailed"):"贴图分配失败")))
      own.tex.push(t)
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, t)
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
      gl.uniform1i(gl.getUniformLocation(own.prog, name), i)
    })
    for (const k of ['uView', 'uPair', 'uSelf', 'uDrift', 'uLive', 'uTime', 'uFade', ...TONE_NAMES]) U[k] = gl.getUniformLocation(own.prog, k)
  } catch (e) { release(); return null }
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const tones = [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]]
  const cache = new Map()
  let dead = false, live = false, paired = false, frame = 0, lastPaint = 0, fadeAt = -1, queued = null, ctl = null
  const fill = (slot, pic) => {
    gl.activeTexture(gl.TEXTURE0 + slot)
    gl.bindTexture(gl.TEXTURE_2D, own.tex[slot])
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic.canvas)
    tones[slot] = pic.tone
  }
  // 目标位换成当前位：贴图对象和平均色一起对调，再按位重新绑一遍
  const promote = () => {
    for (const i of [0, 1]) {
      const t = own.tex[i]; own.tex[i] = own.tex[i + 2]; own.tex[i + 2] = t
      const c = tones[i]; tones[i] = tones[i + 2]; tones[i + 2] = c
    }
    own.tex.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t) })
  }
  const beginFade = (pics, now) => { fill(2, pics[0]); fill(3, pics[1]); fadeAt = now }
  const halt = () => { if (frame) cancelAnimationFrame(frame); frame = 0 }
  const paint = (now) => {
    frame = 0
    if (dead || !live || document.hidden || gl.isContextLost()) return
    const fading = fadeAt >= 0
    if (still.matches || now - lastPaint >= 1000 / (fading ? 60 : 24) - 1) {
      lastPaint = now
      let f = fading ? (still.matches ? 1 : Math.max(0, Math.min(1, (now - fadeAt) / 280))) : 0
      if (f >= 1) {
        promote()
        fadeAt = -1
        f = 0
        if (queued) {
          const q = queued
          queued = null
          beginFade(q, now)
          if (still.matches) { promote(); fadeAt = -1 }
        }
      }
      const s = tick ? tick(now) : null
      const dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(582 * dpr), h = Math.round(428 * dpr)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h) }
      gl.uniform2f(U.uView, w, h)
      gl.uniform1f(U.uPair, s ? s.pair : (paired ? 1 : 0))
      gl.uniform2f(U.uSelf, s ? s.selfA : 0, s ? s.selfB : 0)
      gl.uniform4f(U.uDrift, s ? s.ax : 0, s ? s.ay : 0, s ? s.bx : 0, s ? s.by : 0)
      gl.uniform2f(U.uLive, s ? s.liveA : 0, s ? s.liveB : 0)
      gl.uniform1f(U.uTime, now / 1000)
      gl.uniform1f(U.uFade, f * f * (3 - 2 * f))
      TONE_NAMES.forEach((k, i) => gl.uniform3f(U[k], tones[i][0], tones[i][1], tones[i][2]))
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    if (!still.matches) frame = requestAnimationFrame(paint)
  }
  const restart = () => { halt(); if (!dead && live && !document.hidden) frame = requestAnimationFrame(paint) }
  const lost = () => { halt(); live = false; if (ctl) ctl.abort(); ready(false) }
  canvas.addEventListener('webglcontextlost', lost)
  document.addEventListener('visibilitychange', restart)
  still.addEventListener('change', restart)
  return {
    async update(e) {
      if (dead || gl.isContextLost()) return
      if (ctl) ctl.abort()
      const ac = new AbortController()
      ctl = ac
      queued = null
      const loading = new Map()
      // 同一次换题材里同一张封面只取一次；取过的留 6 张
      const pic = (url, idx) => {
        const key = url || ('gradient:' + (idx || 0))
        if (cache.has(key)) return Promise.resolve(cache.get(key))
        if (!loading.has(key)) {
          loading.set(key, scpWaterPhoto(url, ac.signal, idx).then((p) => {
            if (!dead && !ac.signal.aborted) {
              cache.set(key, p)
              if (cache.size > 6) cache.delete(cache.keys().next().value)
            }
            return p
          }).catch((err) => {
            // 已经在显示了：取不到就退成渐变；还没起来：交给外面降级到 CSS 那层
            if (live && !ac.signal.aborted) return scpWaterPhoto(undefined, ac.signal, idx)
            throw err
          }))
        }
        return loading.get(key)
      }
      try {
        const pics = await Promise.all([pic(e.primary, e.primaryIndex), e.fusion ? pic(e.secondary, e.secondaryIndex) : pic(e.primary, e.primaryIndex)])
        if (dead || ac.signal.aborted || gl.isContextLost()) return
        paired = e.fusion
        const now = performance.now()
        if (!live) { fill(0, pics[0]); fill(1, pics[1]); fill(2, pics[0]); fill(3, pics[1]); live = true }
        else if (fadeAt < 0) beginFade(pics, now)
        else queued = pics
        halt()
        lastPaint = 0
        paint(now)
        ready(true)
      } catch (err) {
        ac.abort()
        if (!dead && ctl === ac && !live) ready(false)
      }
    },
    dispose() {
      if (dead) return
      dead = true
      if (ctl) ctl.abort()
      queued = null
      cache.clear()
      halt()
      canvas.removeEventListener('webglcontextlost', lost)
      document.removeEventListener('visibilitychange', restart)
      still.removeEventListener('change', restart)
      release()
    },
  }
}

function scpDlgBuild(el) {
  const P = scpP(), d = scpDraft
  const hot = P.hotPresets || []
  const left = hot.length ? '<div class="scp-rev" data-expanded="' + (scpHotOn() ? 1 : 0) + '"><section class="scp-sec scp-dl" aria-label="爆款预设 Top ' + hot.length + '">'
    + '<p class="scp-dlh">爆款预设 Top ' + hot.length + '</p><div class="scp-hl">'
    + hot.map((h, i) => {
      const g = P.genres.find((x) => x.key === h.genreKey)
      const cov = i < 3 ? (h.coverUrl || (g && g.coverUrl) || '') : ''
      return '<button type="button" class="scp-hp" data-scp-hp="' + esc(h.key) + '">'
        + (cov ? '<img class="scp-hpi" src="' + esc(cov) + '" alt="" draggable="false"><span class="scp-hpg"></span>' : '')
        + (i < 3 ? '<span class="scp-hn">' + SCP_I.laurel + '<i>' + (i + 1) + '</i>' + SCP_I.laurel + '</span>' : '<span class="scp-hn scp-hc">' + (i + 1) + '</span>')
        + '<span class="scp-ht">' + esc(h.name) + '</span></button>'
    }).join('') + '</div></section></div>' : ''
  const cards = P.fields.map((f) => scpFcHtml(f.fieldKey, f.name, SCP_I[SCP_FIELD_ICO[f.fieldKey]] || SCP_I.spark)).join('')
    + scpFcHtml('episodes', P.structure.options.length ? P.structure.name : P.episodes.name, SCP_I.frames)
  const main = ("<section class=\"scp-sec scp-dm\" aria-label=\"" + (window.popH?window.popH("editing:scriptSettings"):"剧本设定器") + "\">")
    + (("<div class=\"scp-dh\"><p class=\"scp-dt\">" + (window.popH?window.popH("editing:scriptSettings"):"剧本设定器") + "</p><button type=\"button\" class=\"scp-dx\" data-scp-dx=\"1\" aria-label=\"") + (window.popH?window.popH("workbench:close"):"关闭") + "\">") + SCP_I.close + '</button></div>'
    + '<div class="scp-cs"><div class="scp-ci"><div class="scp-row"><div class="scp-wl" id="scpWl"></div>' + scpOrbHtml() + '<div class="scp-wr" id="scpWr"></div></div>'
    + '<div class="scp-hr"></div><div class="scp-fl">' + cards + '</div></div></div>'
    + '<div class="scp-df">' + (hot.length ? '<button type="button" class="scp-sw' + (scpHotOn() ? ' on' : '') + ("\" data-scp-sw=\"1\"><span class=\"scp-swk\"></span>" + (window.popH?window.popH("workflow:showPopularPresets"):"展示爆款预设") + "</button>") : '<span></span>')
    + ("<div class=\"scp-dbn\"><button type=\"button\" class=\"scp-dno\" data-scp-dx=\"1\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button><button type=\"button\" class=\"scp-dok\" data-scp-ok=\"1\">" + (window.popH?window.popH("workbench:confirm"):"确认") + "</button></div></div></section>")
  el.innerHTML = '<div class="scp-dw">' + left + main + '</div>'
  const fus = d.fusion && P.genres.find((g) => g.key === d.fusion)
  const g0 = P.genres.find((g) => g.key === d.genre) || P.genres[0]
  const wl = scpWheel(P.genres, { sel: d.genre, dis: d.fusion, onSelect: (k) => {
    const x = scpDraft
    if (!x || k === x.fusion || k === x.genre) return
    x.genre = k
    scpOrbSync()
  } })
  const wr = scpWheel(P.genres, { sel: d.fusion, dis: d.genre, mirrored: true, live: Boolean(d.fusion), onSelect: (k) => {
    const x = scpDraft
    if (!x || !x.fusion || k === x.genre || k === x.fusion) return
    x.fusion = k
    scpOrbSync()
  } })
  $('#scpWl').appendChild(wl.el)
  $('#scpWr').appendChild(wr.el)
  const water = scpWater($('#scpStage'), $('#scpPv'), Boolean(fus), [Boolean(g0.freeInput), Boolean(fus && fus.freeInput)])
  const key = (e) => {
    if (e.key !== 'Escape' || !$('#scpd')) return
    e.stopPropagation()
    e.preventDefault()
    if (scpFp) scpFpClose()
    else scpDlgClose()
  }
  document.addEventListener('keydown', key, true)
  let gl = null
  try {
    gl = scpWaterGL($('#scpWcv'), (ok) => {
      const cv = $('#scpWcv'), st = $('#scpStage')
      if (cv) cv.dataset.ready = String(ok)
      if (st) st.dataset.waterReady = String(ok)
    }, (t) => water.tick(t))
  } catch (e) { gl = null }
  scpDlgW = { wl, wr, water, gl, glKey: '', off: [() => wl.stop(), () => wr.stop(), () => water.stop(), () => { if (gl) gl.dispose() }, () => document.removeEventListener('keydown', key, true)] }
  $('#scpOther').value = d.other
  $('#scpFother').value = d.fother
  scpOrbSync()
  scpCardsSync()
  scpDlgBind(el)
}

function scpDlgBind(el) {
  el.onmousedown = (e) => { if (e.target === el) scpDlgClose() }
  // 浮层外面点一下就收浮层；点卡片交给卡片自己的开关
  el.addEventListener('pointerdown', (e) => {
    if (scpFp && e.target !== el && !(e.target.closest && e.target.closest('.scp-fp,[data-scp-fc]'))) scpFpClose()
  })
  for (const b of el.querySelectorAll('[data-scp-dx]')) b.onclick = () => scpDlgClose()
  el.querySelector('[data-scp-ok]').onclick = scpDlgOk
  const sw = el.querySelector('[data-scp-sw]')
  if (sw) sw.onclick = () => {
    const next = !scpHotOn()
    try { localStorage.setItem('popxtv.scp.hot', next ? '1' : '0') } catch (e) { /* 存不下就只管这一次 */ }
    sw.classList.toggle('on', next)
    const rev = el.querySelector('.scp-rev')
    if (rev) rev.dataset.expanded = next ? '1' : '0'
    if (scpMode() === 'create' && !agtMsgs.length) agtLogDraw()
  }
  for (const b of el.querySelectorAll('[data-scp-hp]')) {
    b.onclick = () => {
      if (!scpDraft || !scpDlgW) return
      scpDraft = scpDraftFrom(b.dataset.scpHp)
      scpFpClose()
      $('#scpOther').value = ''
      $('#scpFother').value = ''
      scpOrbSync()
      scpDlgW.wl.set(scpDraft.genre, true, true)
      scpDlgW.wr.set(scpDraft.fusion, true, true)
      scpCardsSync()
    }
  }
  for (const b of el.querySelectorAll('[data-scp-fu]')) {
    b.onclick = () => {
      const d = scpDraft, P = scpP()
      if (!d) return
      if (b.dataset.scpFu === 'rm') { if (!d.fusion) return; d.fusion = null; d.fother = '' }
      else {
        if (d.fusion) return
        // 点「融合题材」不弹列表：直接挑第一个和主题材不同的，右边再出一个镜像转轮去换
        const f = P.genres.find((g) => g.key !== d.genre)
        if (!f) return
        d.fusion = f.key
      }
      scpOrbSync()
      scpDlgW.wr.set(d.fusion, true, true)
    }
  }
  for (const [id, k] of [['#scpOther', 'other'], ['#scpFother', 'fother']]) {
    const t = $(id)
    t.oninput = () => { if (scpDraft) scpDraft[k] = t.value }
    t.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); t.blur() } }
  }
  for (const c of el.querySelectorAll('[data-scp-fc]')) c.onclick = () => scpFpToggle(c.dataset.scpFc)
}

// ---- 字段浮层（每张卡一个，开在卡的正上方，淡入淡出 .15s）

function scpFpToggle(fk) {
  const same = scpFp === fk
  scpFpClose()
  if (!same) scpFpOpen(fk)
}

function scpFpClose() {
  scpFp = null
  scpFpQ = ''
  for (const fp of document.querySelectorAll('#scpd .scp-fp:not(.scp-out)')) {
    fp.classList.add('scp-out')
    fp.classList.remove('scp-in')
    fp.style.pointerEvents = 'none'
    setTimeout(() => fp.remove(), 150)
  }
}

function scpFpOpen(fk) {
  const root = $('#scpd')
  if (!root || !scpDraft) return
  scpFp = fk
  scpFpQ = ''
  const fp = document.createElement('div')
  fp.className = 'scp-fp'
  fp.dataset.fk = fk
  fp.innerHTML = scpFpHtml(fk)
  root.appendChild(fp)
  scpFpBind(fp, fk)
  scpFpPlace(fp)
  requestAnimationFrame(() => fp.classList.add('scp-in'))
}

function scpFpHtml(fk) {
  const P = scpP(), d = scpDraft
  if (fk === 'episodes') {
    const E = P.episodes, S = P.structure, n = d.episodes != null ? d.episodes : E.min
    return '<div class="scp-fpb" style="width:' + (S.options.length ? 340 : 280) + 'px"><span class="scp-fpn">' + esc(E.name) + '</span>'
      + '<div class="scp-fpr"><input type="range" data-scp-ep="1" min="' + E.min + '" max="' + E.max + '" step="' + (E.step || 1) + '" value="' + n + '">'
      + '<span class="scp-fpv">' + n + ' 集</span></div>'
      + (S.options.length ? '<span class="scp-fpn">' + esc(S.name) + '</span><div class="scp-sts">'
        + S.options.map((o) => '<button type="button" class="scp-o scp-st" data-scp-st="' + esc(o.key) + '" title="' + esc(o.name) + '">' + esc(o.name) + '</button>').join('') + '</div>' : '')
      + '</div>'
  }
  const f = P.fields.find((x) => x.fieldKey === fk)
  if (!f) return ''
  const img = f.variant === 'image'
  return '<div class="scp-fpb" style="width:' + (img ? 380 : 312) + 'px"><div class="scp-fph"><span class="scp-fpn">' + esc(f.name) + '</span>'
    + '<span class="scp-fpm">' + (f.maxSelect === 1 ? '单选' : '至多 ' + f.maxSelect + ' 项') + '</span></div>'
    + (img ? '<label class="scp-fps">' + SCP_I.search + '<input data-scp-q="1" placeholder="搜索' + esc(f.name) + '..."></label>' : '')
    + '<div class="scp-fpo' + (img ? ' scp-img' : '') + '">' + scpOptsHtml(f) + '</div>'
    /* 画风「自定义」：左边 60 方的上传格（60 方、r10 虚线边，传完显示缩略图、右上一颗 16 圆 ×），右边那格想法 */
    + (img ? '<div class="scp-fcu" data-scp-cu="1" hidden><span class="scp-fci"><button type="button" class="scp-fcb" data-scp-up="1" aria-label="上传风格参考图" title="上传风格参考图"></button>'
      + '<button type="button" class="scp-fcx" data-scp-uprm="1" aria-label="移除风格参考图" hidden>' + SCP_I.x + '</button></span>'
      + '<textarea class="scp-fpt" data-scp-t="1" placeholder="请输入你的想法..." maxlength="200"></textarea></div>' : '')
    + '</div>'
}

/** 选项格。画风那种带封面的只在它自己有搜索框 */
function scpOptsHtml(f) {
  const img = f.variant === 'image', q = scpFpQ.trim().toLowerCase()
  const list = img && q ? f.options.filter((o) => o.freeInput || o.name.toLowerCase().includes(q)) : f.options
  return list.map((o, i) => img
    ? '<button type="button" class="scp-oi" data-scp-o="' + esc(o.key) + '" title="' + esc(o.name.trim()) + '">'
      + (o.coverUrl ? '<span class="scp-oim"><img src="' + esc(o.coverUrl) + '" alt="" loading="lazy" draggable="false"></span>'
        : o.freeInput ? '<span class="scp-oim scp-free">' + SCP_I.edit + '</span>' : '<span class="scp-oim" style="' + scpCover(null, i) + '"></span>')
      + '<span class="scp-oin">' + esc(o.name.trim()) + '</span></button>'
    : '<button type="button" class="scp-o" data-scp-o="' + esc(o.key) + '" title="' + esc(o.name.trim()) + '">' + esc(o.name.trim()) + '</button>').join('')
    + (list.every((o) => o.freeInput) ? ("<p class=\"scp-fpe\">" + (window.popH?window.popH("workflow:noMatchingOptions"):"没有匹配的选项") + "</p>") : '')
}

/** 选中 / 上限置灰 / 自定义那格输入框，只改状态不重画（滚动位置、悬停都不丢） */
function scpOptsSync(fp, f) {
  const sel = scpDraft.fields[f.fieldKey] || []
  const full = f.maxSelect > 1 && sel.length >= f.maxSelect
  for (const b of fp.querySelectorAll('[data-scp-o]')) {
    const on = sel.includes(b.dataset.scpO)
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', String(on))
    if (b.classList.contains('scp-o')) b.disabled = full && !on
  }
  const t = fp.querySelector('[data-scp-t]')
  if (t) {
    const want = f.options.some((o) => o.freeInput && sel.includes(o.key))
    const box = fp.querySelector('[data-scp-cu]') || t
    if (box.hidden === want) { box.hidden = !want; t.value = scpDraft.custom; scpFpPlace(fp) }
    scpStyleUpSync(fp)
  }
}

/** 上传格三态：空（图标）/ 传着（转圈）/ 传完（缩略图 + 右上 ×）。只改这一格不重画 */
function scpStyleUpSync(fp) {
  const b = fp.querySelector('[data-scp-up]'), x = fp.querySelector('[data-scp-uprm]')
  if (!b || !scpDraft) return
  const img = scpDraft.styleImage
  b.innerHTML = img ? '<img src="' + esc(media(img)) + '" alt="" draggable="false">'
    : scpDraft.styleUploading ? '<span class="scp-fcs"></span>' : SCP_I.upload
  if (x) x.hidden = !img
}

/** 选一张图传上去（只收图片、20MB 封顶，上传失败报那句通用的图片上传失败） */
function scpStyleUp(fp) {
  pickFiles(false, async (fs) => {
    const file = fs && fs[0]
    if (!file || !scpDraft) return
    if (!/^image\//.test(file.type || '')) return toast(((window.popT?window.popT("workflow:imagesAccepted"):"这里只收图片")), true)
    if (file.size > 20 * 1024 * 1024) return toast((file.name || '这张图') + ' 超过 20MB', true)
    const d = scpDraft
    d.styleImage = ''
    d.styleUploading = true
    scpStyleUpSync(fp)
    try {
      const r = await uploadBytes(file, true)
      if (scpDraft === d) d.styleImage = r && r.path ? r.path : ''
      if (!d.styleImage) toast(((window.popT?window.popT("workflow:imageUploadFailed"):"图片上传失败")), true)
    } catch (err) { toast(((window.popT?window.popT("workflow:imageUploadFailed"):"图片上传失败")), true) }
    d.styleUploading = false
    if (scpDraft === d) { scpStyleUpSync(fp); scpCardsSync() }
  }, 'image/*')
}

function scpFpBind(fp, fk) {
  const P = scpP()
  if (fk === 'episodes') {
    const r = fp.querySelector('[data-scp-ep]'), v = fp.querySelector('.scp-fpv')
    const E = P.episodes
    const paint = () => { r.style.setProperty('--p', ((Number(r.value) - E.min) / Math.max(1, E.max - E.min) * 100) + '%') }
    paint()
    r.oninput = () => {
      if (!scpDraft) return
      scpDraft.episodes = Math.max(E.min, Math.min(E.max, Math.round(Number(r.value)) || E.min))
      v.textContent = scpDraft.episodes + ' 集'
      paint()
      scpCardsSync()
    }
    const stSync = () => { for (const b of fp.querySelectorAll('[data-scp-st]')) { const on = scpDraft.structure === b.dataset.scpSt; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)) } }
    for (const b of fp.querySelectorAll('[data-scp-st]')) {
      b.onclick = () => {
        if (!scpDraft) return
        scpDraft.structure = scpDraft.structure === b.dataset.scpSt ? null : b.dataset.scpSt
        stSync()
        scpCardsSync()
      }
    }
    stSync()
    return
  }
  const f = P.fields.find((x) => x.fieldKey === fk)
  if (!f) return
  // 点已选 = 取消；单选 = 换；多选到上限 = 不动（那几颗已经置灰点不了）
  const bindOpts = () => {
    for (const b of fp.querySelectorAll('[data-scp-o]')) {
      b.onclick = () => {
        const d = scpDraft
        if (!d) return
        const k = b.dataset.scpO, sel = d.fields[fk] || []
        if (sel.includes(k)) d.fields[fk] = sel.filter((x) => x !== k)
        else if (f.maxSelect === 1) d.fields[fk] = [k]
        else if (sel.length >= f.maxSelect) return
        else d.fields[fk] = sel.concat(k)
        scpOptsSync(fp, f)
        scpCardsSync()
      }
    }
  }
  bindOpts()
  scpOptsSync(fp, f)
  const q = fp.querySelector('[data-scp-q]')
  if (q) {
    q.oninput = () => {
      scpFpQ = q.value
      fp.querySelector('.scp-fpo').innerHTML = scpOptsHtml(f)
      bindOpts()
      scpOptsSync(fp, f)
      scpFpPlace(fp)
    }
  }
  const t = fp.querySelector('[data-scp-t]')
  if (t) t.oninput = () => { if (scpDraft) { scpDraft.custom = t.value; scpCardsSync() } }
  const up = fp.querySelector('[data-scp-up]'), uprm = fp.querySelector('[data-scp-uprm]')
  if (up) up.onclick = (e) => { e.stopPropagation(); if (!scpDraft || scpDraft.styleUploading) return; scpStyleUp(fp) }
  if (uprm) uprm.onclick = (e) => { e.stopPropagation(); if (scpDraft) { scpDraft.styleImage = ''; scpStyleUpSync(fp); scpCardsSync() } }
}

/** 钉在卡的正上方、水平居中，离卡 8；放不下就挪进视口 */
function scpFpPlace(fp) {
  const card = $('#scpd [data-scp-fc="' + fp.dataset.fk + '"]')
  if (!card) return
  const r = card.getBoundingClientRect(), w = fp.offsetWidth, h = fp.offsetHeight
  const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))
  let top = r.top - 8 - h
  if (top < 8) top = Math.max(8, Math.min(r.bottom + 8, innerHeight - h - 8))
  fp.style.left = Math.round(left) + 'px'
  fp.style.top = Math.round(top) + 'px'
}

/**
 * 确认：芯片变成「剧本设定：玄幻修仙 + 喜剧 · 90 集」（前缀 + 主题材 + 融合 · 集数），
 * 从爆款预设来的把那句预填提示词放进输入框（输入框空着时；选完预设再改别的，提示词照样带）。
 * 发出去的是中文显示值（preset 里是「小人物、专业型」，不是 key）。
 */
function scpDlgOk() {
  const P = scpP(), d = scpDraft
  if (!d) return
  if (d.styleUploading) return toast(((window.popT?window.popT("workflow:referenceUploading"):"参考图还在传，稍等一下")))
  const g = P.genres.find((x) => x.key === d.genre) || P.genres[0]
  const gname = g.freeInput ? (d.other.trim() || g.name) : g.name
  const fu = d.fusion && P.genres.find((x) => x.key === d.fusion)
  const fname = fu ? (fu.freeInput ? (d.fother.trim() || fu.name) : fu.name) : ''
  const rows = [['题材类型', gname + (fu ? '（融合' + fname + '）' : '')]]
  for (const f of P.fields) {
    const names = scpFieldNames(f)
    if (names.length) rows.push([f.name, names.join('、')])
  }
  const st = d.structure && P.structure.options.find((x) => x.key === d.structure)
  if (st) rows.push([P.structure.name, st.name])
  const eps = d.episodes != null ? d.episodes + ' 集' : '自动'
  rows.push([P.episodes.name, eps])
  // 参考图只在画风选了「自定义」时算数
  const vs = P.fields.find((f) => f.variant === 'image')
  const customOn = vs && vs.options.some((o) => o.freeInput && (d.fields[vs.fieldKey] || []).includes(o.key))
  if (customOn && d.styleImage) rows.push(['画风参考图', '已上传（随这一句一起发给剧本助手）'])
  scpPreset = { draft: JSON.parse(JSON.stringify(d)), rows, summary: gname + (fu ? ' + ' + fname : '') + ' · ' + eps, detail: rows.map((r) => r[0] + '：' + r[1]).join('；'),
    styleImage: customOn ? d.styleImage : '' }
  const prompt = d.prompt
  scpDlgClose()
  if (prompt && !agtVal().trim()) agtSetVal(prompt)
  scpChipsSync()
  const inp = $('#agtIn')
  if (inp) { inp.focus(); agtCaretEnd() }
}

// ================================================================ 导演分镜
/*
 * 模式菜单第三格：
 *
 *  - 空态一个转轮：官方七位 + 我自己的导演角色，正中 90 圆头像。**平时只露正中那一位**，
 *    点头像或右下那颗 20 圆「切换角色」进挑选态：两侧头像、两颗箭头、标题行「选择导演角色或 [自定义角色 ⌄]」出来，
 *    建议那一排降到 .3；再点正中（遮罩写「使用该角色」）、点外面或按 Esc 退出。
 *  - 转轮几何：一格 70；离中心 s 格的那张 scale = s≤1 ? 1−s·(1−48/90) : max(40/90, 48/90−(s−1)·8/90)，
 *    位移 = sign·(81·min(s,1) + 56·clamp(s−1,0,1) + 52·max(s−2,0))，透明 = max(.2, 1−.8s)。
 *    横向滚轮 / Shift+滚轮一格 70px，停 140ms 吸附；拖动也吸附到最近一格（可以一次拨过几格）。
 *  - 退出挑选态、或换了人之后，气泡显示这位的那一句 description，5 秒自己收。
 *  - 发出第一句话时会话才建，建的时候带上这一位；**会话里不换人，换人 = 新对话**。
 */
let dirRoles = null
let dirPresets = []
let dirRolesP = null
let dirCur = ''
let dirPick = false
let dirHint = false
let dirHintT = 0
let dirPos = 0
let dirRaf = 0
let dirWheelT = 0
let dirDrag = null
let dirNoClick = false

const DIR_I = {
  prev: scpPath('M10 3.5 5.5 8l4.5 4.5'),
  next: scpPath('M6 3.5 10.5 8 6 12.5'),
  regen: scpPath('M13 8a5 5 0 1 1-1.6-3.7M13 2.8v2.9h-2.9'),
  people: scpPath('M6.5 7.2a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM2 13.5c.4-2.4 2.2-3.9 4.5-3.9 1 0 1.9.3 2.6.8M12 9.5v4.5M9.8 11.8h4.5'),
  upload: scpPath('M8 10.5V2.8M5 5.6 8 2.6l3 3M3 10.5v2.7h10v-2.7'),
  folder: scpPath('M2 4.2h4.2l1.4 1.5H14v7.1H2z'),
  edit: SCP_I.edit,
  camera: scpPath('M2.5 5h2.3l1.2-1.6h4l1.2 1.6h2.3v7.5h-11zM8 11a2.2 2.2 0 1 0 0-4.4A2.2 2.2 0 0 0 8 11z'),
  board: scpPath('M2.5 3h11v10h-11zM2.5 8h11M8 3v10'),
  x: SCP_I.x,
}
/** 空态下面那两颗（点了只填进输入框，不发） */
const DIR_SUGS = [
  { id: 'batch_optimize_shots', label: ((window.popT?window.popT("workflow:optimizeShotLanguage"):"优化镜头语言")), prompt: '把这几条视频提示词一起改好[...]', ico: 'camera' },
  { id: 'one_line_storyboard', label: ((window.popT?window.popT("workflow:generateStoryboard"):"一句话生成分镜")), prompt: '我的想法是[...]，帮我拆成视频分镜提示词', ico: 'board' },
]
const DIR_FALLBACK_AV = '/assets/covers/director-preset/feature-film-3d.webp'

async function dirLoadRoles(force) {
  if (dirRoles && !force) return dirRoles
  if (!dirRolesP) {
    dirRolesP = api('/director/roles').then((d) => { dirRoles = d.roles || []; dirPresets = d.presetAvatars || []; return dirRoles })
      .catch(() => { dirRoles = dirRoles || []; return dirRoles }).finally(() => { dirRolesP = null })
  }
  const r = await dirRolesP
  if (!dirCur || !r.some((x) => x.id === dirCur)) dirCur = r[0] ? r[0].id : ''
  dirPos = Math.max(0, r.findIndex((x) => x.id === dirCur))
  if (scpMode() === 'director' && !agtMsgs.length) { agtLogDraw(); dirHintKick() }
  return r
}
const dirIdx = () => Math.max(0, (dirRoles || []).findIndex((r) => r.id === dirCur))

function dirEmptyHtml() {
  if (!dirRoles) { void dirLoadRoles(); return ("<div class=\"a-empty scp-empty dir-empty\"><div class=\"dir-st\">" + (window.popH?window.popH("workflow:loading"):"加载中") + "</div></div>") }
  if (!dirRoles.length) return ("<div class=\"a-empty scp-empty dir-empty\"><div class=\"dir-st\">" + (window.popH?window.popH("workflow:noData"):"暂无数据") + "</div></div>")
  const ci = dirIdx(), cur = dirRoles[ci]
  const slides = dirRoles.map((r, i) => '<div class="dir-sl' + (dirPick || i === ci ? '' : ' hid') + '" data-dir-i="' + i + '">'
    + '<button class="dir-av' + (i === ci ? ' cur' : '') + '" data-dir-av="' + i + '" aria-pressed="' + (i === ci) + '" title="' + esc(r.name) + '">'
    + '<img src="' + esc(r.avatar || DIR_FALLBACK_AV) + '" alt="" draggable="false" onerror="dirImgErr(this)">'
    + '<span class="dir-mk">' + (dirPick ? '使用该角色' : '切换角色') + '</span></button></div>').join('')
  return '<div class="a-empty scp-empty dir-empty" id="dirBox">'
    + '<div class="dir-roles" id="dirRoles">'
    + '<div class="dir-ph' + (dirPick ? '' : ' off') + '" id="dirPh"><div><div class="dir-pt"><span>选择导演角色或</span>'
    + ("<button class=\"dir-cus\" id=\"dirCus\" aria-haspopup=\"menu\"><span>" + (window.popH?window.popH("workflow:customPersona"):"自定义角色") + "</span>") + SCP_I.down + '</button></div></div></div>'
    + '<div class="dir-body">'
    + '<div class="dir-wr">'
    + '<button class="dir-arr' + (dirPick ? '' : ' hid') + '" id="dirPrev" aria-label="上一个角色"' + (ci <= 0 ? ' disabled' : '') + '>' + DIR_I.prev + '</button>'
    + '<div class="dir-vp' + (dirPick ? ' pick' : '') + '" id="dirVp">' + slides + '</div>'
    + '<button class="dir-arr' + (dirPick ? '' : ' hid') + '" id="dirNext" aria-label="下一个角色"' + (ci >= dirRoles.length - 1 ? ' disabled' : '') + '>' + DIR_I.next + '</button>'
    + '<div class="dir-hint' + (dirHint && !dirPick ? ' on' : '') + '" id="dirHint" role="status">' + esc(cur.description || '') + '</div>'
    + '<button class="dir-sw' + (dirPick ? ' hid' : '') + ("\" id=\"dirSw\" aria-label=\"" + (window.popH?window.popH("workflow:switchPersona"):"切换角色") + "\">") + DIR_I.regen + '</button>'
    + '</div>'
    + dirLabelHtml(cur)
    + '</div></div>'
    + '<div class="dir-sugs' + (dirPick ? ' dir-dim' : '') + '" id="dirSugs">'
    + DIR_SUGS.map((g) => '<button class="dir-sug" data-dir-sug="' + g.id + '">' + DIR_I[g.ico] + '<span>' + esc(g.label) + '</span></button>').join('')
    + '</div></div>'
}
function dirLabelHtml(r) {
  return '<div class="dir-lb" id="dirLb"><p>导演角色 · ' + esc(r.name) + '</p>'
    + (r.mine ? ("<button class=\"dir-ed\" id=\"dirEd\" aria-label=\"" + (window.popH?window.popH("workbench:edit"):"编辑") + "\" title=\"" + (window.popH?window.popH("workbench:edit"):"编辑") + "\">") + DIR_I.edit + '</button>' : '') + '</div>'
}
window.dirImgErr = (img) => { if (img.src !== DIR_FALLBACK_AV) img.src = DIR_FALLBACK_AV }

/** 按 dirPos 摆每一张（每帧都算） */
function dirLayout() {
  const vp = $('#dirVp')
  if (!vp) return
  for (const w of vp.querySelectorAll('.dir-sl')) {
    const d = Number(w.dataset.dirI) - dirPos, s = Math.abs(d)
    const sc = s <= 1 ? 1 - s * (1 - 48 / 90) : Math.max(40 / 90, 48 / 90 - (s - 1) * 8 / 90)
    const x = Math.sign(d) * (81 * Math.min(s, 1) + 56 * Math.min(Math.max(s - 1, 0), 1) + 52 * Math.max(s - 2, 0))
    const b = w.firstElementChild
    b.style.transform = 'translateX(' + x.toFixed(2) + 'px) scale(' + sc.toFixed(4) + ')'
    b.style.opacity = String(Math.max(.2, 1 - .8 * s))
  }
}

/** 就地改状态，不重画（重画会把正在走的吸附动画打断） */
function dirSync() {
  const box = $('#dirBox')
  if (!box || !dirRoles || !dirRoles.length) return
  const ci = dirIdx(), cur = dirRoles[ci]
  for (const w of box.querySelectorAll('.dir-sl')) {
    const i = Number(w.dataset.dirI)
    w.classList.toggle('hid', !dirPick && i !== ci)
    const b = w.firstElementChild
    b.classList.toggle('cur', i === ci)
    b.setAttribute('aria-pressed', String(i === ci))
    b.lastElementChild.textContent = dirPick ? ((window.popT?window.popT("workflow:usePersona"):"使用该角色")) : ((window.popT?window.popT("workflow:switchPersona"):"切换角色"))
  }
  const tg = (id, cls, on) => { const e = $('#' + id); if (e) e.classList.toggle(cls, on) }
  tg('dirPh', 'off', !dirPick)
  tg('dirVp', 'pick', dirPick)
  tg('dirPrev', 'hid', !dirPick)
  tg('dirNext', 'hid', !dirPick)
  tg('dirSw', 'hid', dirPick)
  tg('dirSugs', 'dir-dim', dirPick)
  const pv = $('#dirPrev'), nx = $('#dirNext')
  if (pv) pv.disabled = ci <= 0
  if (nx) nx.disabled = ci >= dirRoles.length - 1
  const h = $('#dirHint')
  if (h) { h.textContent = cur.description || ''; h.classList.toggle('on', dirHint && !dirPick && Boolean(cur.description)) }
  const lb = $('#dirLb')
  if (lb && lb.dataset.dirFor !== cur.id) {
    lb.outerHTML = dirLabelHtml(cur)
    const nl = $('#dirLb')
    if (nl) { nl.dataset.dirFor = cur.id; const ed = $('#dirEd'); if (ed) ed.onclick = () => dirModalOpen({ kind: 'edit', id: cur.id }) }
  }
  if (!dirPick) dirMenuShut()
}

/** 气泡：不在挑选态、这位有 description，就亮 5 秒 */
function dirHintKick() {
  clearTimeout(dirHintT)
  const r = dirRoles && dirRoles[dirIdx()]
  dirHint = Boolean(r && r.description && !dirPick)
  if (dirHint) dirHintT = setTimeout(() => { dirHint = false; dirSync() }, 5000)
  dirSync()
}

function dirSelect(i) {
  const r = dirRoles && dirRoles[i]
  if (!r || r.id === dirCur) return
  dirCur = r.id
  if (dirPick) { dirHint = false; dirSync() } else dirHintKick()
}
/*
 * 吸附 = embla 的 ScrollBody 算法（duration 25、friction .68，定步长 1000/60ms）：
 * 每一步 速度 += 差值 / 25，速度 *= .68，位置 += 速度。
 * 第 1 帧走 2.8%、第 3 帧 12.8%、100ms 31%、300ms 82%、500ms 96%，900ms 落定。
 * 算法是线性的，按「格」算和按像素算是同一条曲线。
 */
let dirVel = 0
function dirSnapTo(i, instant) {
  if (!dirRoles || !dirRoles.length) return
  i = Math.max(0, Math.min(dirRoles.length - 1, i))
  cancelAnimationFrame(dirRaf)
  if (instant || (matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    dirPos = i; dirVel = 0; dirLayout(); dirSelect(i); return
  }
  const STEP = 1000 / 60
  let last = performance.now(), acc = 0
  const frame = (t) => {
    acc += Math.min(t - last, 100)
    last = t
    while (acc >= STEP) {
      dirVel = (dirVel + (i - dirPos) / 25) * 0.68
      dirPos += dirVel
      acc -= STEP
    }
    dirLayout()
    if (Math.abs(i - dirPos) > 0.0005 || Math.abs(dirVel) > 0.0005) dirRaf = requestAnimationFrame(frame)
    else { dirPos = i; dirVel = 0; dirLayout() }
  }
  dirRaf = requestAnimationFrame(frame)
  dirSelect(i)
}
function dirPickOn() { dirPick = true; dirHint = false; clearTimeout(dirHintT); dirSync() }
function dirPickOff() { if (!dirPick) return; dirPick = false; dirSync(); dirHintKick() }

function dirMenuShut() {
  const m = $('#dirCm')
  if (m) m.remove()
  const b = $('#dirCus')
  if (b) b.classList.remove('on')
}
function dirMenuToggle() {
  if ($('#dirCm')) return dirMenuShut()
  const b = $('#dirCus'), host = $('#agt')
  if (!b || !host) return
  const r = b.getBoundingClientRect()
  const m = document.createElement('div')
  m.className = 'dir-cm'
  m.id = 'dirCm'
  m.setAttribute('role', 'menu')
  m.innerHTML = '<button class="dir-ci" data-dir-cm="create" role="menuitem"><i>' + DIR_I.people + ("</i><span><b>" + (window.popH?window.popH("workflow:createDirectorPersona"):"创建新的导演角色") + "</b><em>" + (window.popH?window.popH("workflow:askAssistantPersona"):"在对话里说清楚，助手帮你建") + "</em></span></button>")
    + '<button class="dir-ci" data-dir-cm="import" role="menuitem"><i>' + DIR_I.upload + ("</i><span><b>" + (window.popH?window.popH("workflow:importDirectorPersona"):"导入一位导演角色") + "</b><em>" + (window.popH?window.popH("workflow:uploadMarkdownFolder"):"传 .md 文件或整个文件夹") + "</em></span></button>")
  host.appendChild(m)
  const w = 300
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, Math.round(r.left + r.width / 2 - w / 2))) + 'px'
  m.style.top = Math.round(r.bottom + 8) + 'px'
  b.classList.add('on')
  for (const it of m.querySelectorAll('[data-dir-cm]')) {
    it.onclick = (e) => {
      e.stopPropagation()
      dirMenuShut()
      if (it.dataset.dirCm === 'create') dirCreateInChat()
      else dirModalOpen({ kind: 'create' })
    }
  }
}
/** 「通过对话创建」：在导演分镜里发一句话，交给 save_skill_biz 那件工具 */
function dirCreateInChat() {
  dirPickOff()
  agtRefIds = []
  agtFilePaths = []
  agtPasteIds = []
  void agtFire('我想新建一位导演角色')
}

function dirBind(box) {
  const root = box.querySelector('#dirBox')
  if (!root) return
  const lb = $('#dirLb')
  if (lb && dirRoles && dirRoles[dirIdx()]) lb.dataset.dirFor = dirRoles[dirIdx()].id
  dirLayout()
  const vp = $('#dirVp')
  for (const b of root.querySelectorAll('[data-dir-av]')) {
    b.onclick = (e) => {
      e.stopPropagation()
      if (dirNoClick) { dirNoClick = false; return }
      const i = Number(b.dataset.dirAv)
      if (!dirPick) { if (i === dirIdx()) dirPickOn(); return }
      if (i === dirIdx()) dirPickOff()
      else dirSnapTo(i)
    }
  }
  const pv = $('#dirPrev'), nx = $('#dirNext'), sw = $('#dirSw'), cus = $('#dirCus'), ed = $('#dirEd')
  if (pv) pv.onclick = (e) => { e.stopPropagation(); dirSnapTo(dirIdx() - 1) }
  if (nx) nx.onclick = (e) => { e.stopPropagation(); dirSnapTo(dirIdx() + 1) }
  if (sw) sw.onclick = (e) => { e.stopPropagation(); dirPickOn() }
  if (cus) cus.onclick = (e) => { e.stopPropagation(); if (dirPick) dirMenuToggle() }
  if (ed) ed.onclick = () => dirModalOpen({ kind: 'edit', id: dirCur })
  for (const g of root.querySelectorAll('[data-dir-sug]')) {
    g.onclick = () => {
      const s = DIR_SUGS.find((x) => x.id === g.dataset.dirSug)
      if (!s) return
      agtSetVal(s.prompt)
      const inp = $('#agtIn')
      if (inp) { inp.focus(); agtCaretEnd() }
    }
  }
  root.onkeydown = (e) => { if (dirPick && e.key === 'Escape') { e.stopPropagation(); dirPickOff() } }
  if (!vp) return
  // 拖动（只在挑选态）
  vp.onpointerdown = (e) => {
    if (!dirPick || e.button !== 0) return
    cancelAnimationFrame(dirRaf)
    dirVel = 0
    dirDrag = { x: e.clientX, pos: dirPos, moved: false, id: e.pointerId }
  }
  vp.onpointermove = (e) => {
    if (!dirDrag || e.pointerId !== dirDrag.id) return
    const dx = e.clientX - dirDrag.x
    if (!dirDrag.moved && Math.abs(dx) > 4) { dirDrag.moved = true; vp.classList.add('drag'); try { vp.setPointerCapture(e.pointerId) } catch (err) { /* 拿不到捕获也能拖 */ } }
    if (!dirDrag.moved) return
    dirPos = Math.max(0, Math.min(dirRoles.length - 1, dirDrag.pos - dx / 70))
    dirLayout()
    dirSelect(Math.round(dirPos))
  }
  const up = (e) => {
    if (!dirDrag || e.pointerId !== dirDrag.id) return
    if (dirDrag.moved) { dirNoClick = true; setTimeout(() => { dirNoClick = false }, 0); dirSnapTo(Math.round(dirPos)) }
    vp.classList.remove('drag')
    dirDrag = null
  }
  vp.onpointerup = up
  vp.onpointercancel = up
  // 横向滚轮 / Shift+滚轮（70px 一格、停 140ms 吸附、Ctrl 不接）
  vp.onwheel = (e) => {
    if (!dirPick || e.ctrlKey) return
    const n = e.shiftKey ? (e.deltaX || e.deltaY) : e.deltaX
    if (!n || (!e.shiftKey && Math.abs(n) <= Math.abs(e.deltaY))) return
    e.preventDefault()
    e.stopPropagation()
    cancelAnimationFrame(dirRaf)
    dirVel = 0
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? vp.clientWidth : 1
    dirPos = Math.max(0, Math.min(dirRoles.length - 1, dirPos + n * unit / 70))
    dirLayout()
    dirSelect(Math.round(dirPos))
    clearTimeout(dirWheelT)
    dirWheelT = setTimeout(() => dirSnapTo(Math.round(dirPos)), 140)
  }
}
// 挑选态下点外面就收（转轮那一块和自定义下拉除外）
document.addEventListener('pointerdown', (e) => {
  if (!dirPick) return
  const t = e.target
  if (!(t instanceof Node)) return
  const roles = $('#dirRoles'), cm = $('#dirCm'), md = $('#dirm')
  if ((roles && roles.contains(t)) || (cm && cm.contains(t)) || (md && md.contains(t))) return
  dirPickOff()
}, true)

// ---------------------------------------------------------------- 「已创建导演角色」卡 + 头部头像

/**
 * save_skill_biz 存好一位之后对话里那张卡（标签行一颗加人图标 + 「已创建导演角色」；
 * 卡 rounded-xl border、px-3 py-4；40 圆头像；名字 13/20、描述 12/18；右侧 32 高「编辑」方钮 + 「使用该角色」白底钮）。
 * 「使用该角色」发一句换导演的话（10-01 起字是我们的），
 * 并把这条会话挂的角色换成它（消息上挂这条 skill）。
 */
function dirCreatedHtml(m, i) {
  const r = m.role || {}
  return '<div class="dir-cc"><div class="dir-cch">' + DIR_I.people + ("<span>" + (window.popH?window.popH("workflow:directorPersonaCreated"):"已创建导演角色") + "</span></div>")
    + '<div class="dir-ccb"><span class="dir-cca"><img src="' + esc(r.avatar || DIR_FALLBACK_AV) + '" alt="" draggable="false" onerror="dirImgErr(this)"></span>'
    + '<div class="dir-cct"><b title="' + esc(r.name || '') + '">' + esc(r.name || '') + '</b>' + (r.description ? '<i title="' + esc(r.description) + '">' + esc(r.description) + '</i>' : '') + '</div>'
    + ("<button class=\"dir-cce\" aria-label=\"" + (window.popH?window.popH("workbench:edit"):"编辑") + "\" title=\"" + (window.popH?window.popH("workbench:edit"):"编辑") + "\" onclick=\"dirCreatedEdit(") + i + ')">' + DIR_I.edit + '</button>'
    + '<button class="dir-ccu" onclick="dirCreatedUse(' + i + ')"' + (agtRun ? ' disabled' : '') + (">" + (window.popH?window.popH("workflow:usePersona"):"使用该角色") + "</button></div></div>")
}
window.dirCreatedEdit = (i) => { const m = agtMsgs[i]; if (m && m.role) void dirModalOpen({ kind: 'edit', id: m.role.id }) }
window.dirCreatedUse = async (i) => {
  const m = agtMsgs[i]
  if (!m || !m.role || !agtS || agtRun) return
  try {
    agtS = await api('/agent/sessions/' + agtS.id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ directorRoleId: m.role.id }) })
  } catch (err) { return toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  dirCur = m.role.id
  agtDraw()
  agtRefIds = []; agtFilePaths = []; agtPasteIds = []
  void agtFire('接下来换「' + m.role.name + '」来当导演，照它的规矩往下做。')
}
/** 头部那枚：28 圆，悬停淡到 .8、title「导演角色 · 名字」；自己的角色点开编辑弹窗 */
function dirHeadAvHtml() {
  const d = agtS && agtS.director
  if (!d) return ''
  const img = '<img src="' + esc(d.avatar || DIR_FALLBACK_AV) + '" alt="" draggable="false" onerror="dirImgErr(this)">'
  const tip = esc('导演角色 · ' + d.roleName)
  return d.mine
    ? '<button class="dir-hav dir-havb" title="' + tip + ("\" aria-label=\"" + (window.popH?window.popH("workbench:edit"):"编辑") + "\" data-dir-edit=\"") + esc(d.roleId) + '" onclick="dirModalOpenId(this.dataset.dirEdit)">' + img + '</button>'
    : '<span class="dir-hav" title="' + tip + '">' + img + '</span>'
}
window.dirModalOpenId = (id) => { if (id) void dirModalOpen({ kind: 'edit', id }) }

// ---------------------------------------------------------------- 自定义角色弹窗
/*
 * 结构：
 *   顶栏右：编辑时一颗「⋯」（创建副本 / 删除）+ 关闭；标题「自定义导演角色」居中；
 *   头像：七张预设（+ 这位原来的头像）左右换，右下上传钮（png / jpeg / webp / gif）；名字 216 胶囊，最多 24 字；
 *   「风格规则」+ 编辑器（上传 .md 文件 / 文件夹）；底栏「取消」「保存」，名字空时保存禁用；
 *   关闭时有改动就二次确认；名字 / 规则缺了在字段下面红字。
 * 规则是一份 Markdown —— 传文件夹时按文件名拼成一份。
 * 上传头像走 /api/uploads 同一条（存成素材 URL）。
 */
let dirMd = null
/** 头像上传：走画布同一条 /uploads（20 MB 图片上限），回来的相对路径换成 /media/… 当头像地址 */
async function dirUploadAvatar(f) {
  const path = await uploadImage(f, false)
  return media(path)
}
const DIR_MORE = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="12.5" cy="8" r="1.2"/></svg>'
const DIR_COPY = scpPath('M5.5 5.5V3.2h7.3v7.3h-2.3M3.2 5.5h7.3v7.3H3.2z')
const DIR_TRASH = scpPath('M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5')
/*
 * 风格规则在库里是**一份** Markdown（director_roles.rules）。传文件夹时原来就是用「<!-- 路径 -->」一行隔开拼在一起的，
 * 编辑器反过来按这一行切回多份；只有一份 SKILL.md 时不带这行，跟老数据一样。导演 Agent 读到的还是拼好的那一整份。
 */
function dirRulesSplit(text) {
  const t = String(text || '')
  const re = /^<!-- (\S[^\n]*?\.(?:md|markdown)) -->\n?/gm
  const hits = [...t.matchAll(re)]
  if (!hits.length) return [{ path: 'SKILL.md', content: t }]
  const out = []
  const head = t.slice(0, hits[0].index).trim()
  if (head) out.push({ path: 'SKILL.md', content: head })
  hits.forEach((m, i) => {
    const end = i + 1 < hits.length ? hits[i + 1].index : t.length
    const path = /(^|\/)skill\.md$/i.test(m[1]) && !out.some((x) => x.path === 'SKILL.md') ? 'SKILL.md' : m[1]
    out.push({ path, content: t.slice(m.index + m[0].length, end).trim() })
  })
  if (!out.some((x) => x.path === 'SKILL.md')) out.unshift({ path: 'SKILL.md', content: '' })
  out.sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : 0))
  return out
}
function dirRulesJoin(files) {
  const real = files.filter((f, i) => i === 0 || f.content.trim())
  if (real.length === 1) return real[0].content
  return real.map((f) => '<!-- ' + f.path + ' -->\n' + f.content.trim()).join('\n\n')
}
function dirCountText() {
  const n = dirMd ? dirMd.files.filter((f) => f.content.trim()).length : 0
  return n ? n + ' 个文件' : '暂无文件'
}
function dirEdHtml() {
  const f = dirMd.files[dirMd.cur] || dirMd.files[0]
  const xIco = '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7"/></svg>'
  return '<div class="dm-etb"><span class="dm-seg">'
    + '<button data-dmv="preview" class="' + (dirMd.view === 'preview' ? 'on' : '') + ("\">" + (window.popH?window.popH("workbench:preview"):"预览") + "</button>")
    + '<button data-dmv="code" class="' + (dirMd.view === 'code' ? 'on' : '') + ("\">" + (window.popH?window.popH("workflow:code"):"代码") + "</button></span><span class=\"dm-esp\"></span>")
    + ("<button class=\"dm-tbb\" data-dmact=\"uf\">" + (window.popH?window.popH("workflow:uploadFile"):"上传文件") + "</button><button class=\"dm-tbb\" data-dmact=\"ud\">" + (window.popH?window.popH("workflow:uploadFolder"):"上传文件夹") + "</button></div>")
    + '<div class="dm-emain"><div class="dm-tree">'
    + dirMd.files.map((x, k) => '<div class="dm-fl' + (k === dirMd.cur ? ' on' : '') + '" data-dmf="' + k + '"><span>' + esc(x.path) + '</span>'
      + (k ? '<button data-dmdel="' + k + '" title="删掉这份" aria-label="删掉这份">' + xIco + '</button>' : '') + '</div>').join('')
    + ("<button class=\"dm-addf\" data-dmact=\"add\">" + (window.popH?window.popH("workflow:newFile"):"＋ 新文件") + "</button></div><div class=\"dm-pane\">")
    + (dirMd.view === 'preview'
      ? '<div class="dm-pv">' + (f.content.trim() ? agtMd(f.content) : ("<p class=\"dm-nil\">" + (window.popH?window.popH("workflow:fileIsEmpty"):"这份文件是空的") + "</p>")) + '</div>'
      : '<textarea class="dm-ta" placeholder="这位导演按什么规矩做（Markdown）">' + esc(f.content) + '</textarea>')
    + '</div></div>'
}

async function dirModalOpen(t) {
  if (!dirRoles) await dirLoadRoles()
  let r = null
  if (t.kind === 'edit') {
    try { r = await api('/director/roles/' + encodeURIComponent(t.id)) } catch (err) { return toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
    if (!r.mine) return
  }
  const presets = (dirPresets.length ? dirPresets : [DIR_FALLBACK_AV]).slice()
  if (r && r.avatar && !presets.includes(r.avatar)) presets.push(r.avatar)
  const files = dirRulesSplit(r ? r.rules : '')
  dirMd = { kind: t.kind, id: r ? r.id : '', avatar: (r && r.avatar) || presets[0], files, cur: 0, view: r ? 'preview' : 'code', dirty: false, busy: false, presets }
  const el = document.createElement('div')
  el.id = 'dirm'
  el.innerHTML = ("<div class=\"dm-box\" role=\"dialog\" aria-modal=\"true\" aria-label=\"" + (window.popH?window.popH("workflow:customDirector"):"自定义导演角色") + "\">")
    + '<div class="dm-top">'
    + (r ? ("<button class=\"dm-ic dm-more\" id=\"dmMore\" aria-label=\"" + (window.popH?window.popH("workbench:more"):"更多") + "\">") + DIR_MORE + '</button>' : '')
    + ("<button class=\"dm-ic\" id=\"dmX\" aria-label=\"" + (window.popH?window.popH("workbench:close"):"关闭") + "\">") + DIR_I.x + '</button></div>'
    + ("<div class=\"dm-b\"><h2 class=\"dm-t\">" + (window.popH?window.popH("workflow:customDirector"):"自定义导演角色") + "</h2>")
    + '<div class="dm-hd"><div class="dm-av">'
    + '<button class="dm-rd" id="dmPv" aria-label="上一个头像">' + DIR_I.prev + '</button>'
    + '<span class="dm-face"><img id="dmAv" src="' + esc(dirMd.avatar) + '" alt="" draggable="false" onerror="dirImgErr(this)">'
    + ("<button class=\"dm-up\" id=\"dmUp\" aria-label=\"" + (window.popH?window.popH("workflow:uploadAvatar"):"上传头像") + "\" title=\"" + (window.popH?window.popH("workflow:uploadAvatar"):"上传头像") + "\">") + DIR_I.upload + '</button></span>'
    + '<button class="dm-rd" id="dmNx" aria-label="下一个头像">' + DIR_I.next + '</button></div>'
    + ("<div class=\"dm-nm\"><input class=\"dm-in\" id=\"dmName\" maxlength=\"24\" placeholder=\"" + (window.popH?window.popH("workflow:directorNameRequired"):"给这位导演起个名字") + "\" aria-label=\"导演角色名字\" value=\"") + esc(r ? r.name : '') + '"><span class="dm-err" id="dmNameErr" hidden></span></div></div>'
    + ("<div class=\"dm-rs\"><div class=\"dm-l\">" + (window.popH?window.popH("workflow:styleRules"):"风格规则") + "<span id=\"dmCount\">") + dirCountText() + '</span></div>'
    + '<div class="dm-ed" id="dmEd"></div>'
    + '<span class="dm-err" id="dmRulesErr" hidden></span></div></div>'
    + ("<div class=\"dm-f\"><button class=\"dm-bt dm-no\" id=\"dmNo\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button><button class=\"dm-bt dm-ok\" id=\"dmOk\"") + (r ? '' : ' disabled') + (">" + (window.popH?window.popH("workbench:save"):"保存") + "</button></div></div>")
  document.body.appendChild(el)
  const shut = () => { el.remove(); dirMd = null }
  const close = async () => {
    if (!dirMd || dirMd.busy) return
    if (dirMd.dirty && !(await agtAsk(((window.popT?window.popT("workflow:confirmClose"):"确认关闭？")), ((window.popT?window.popT("workflow:unsavedCloseHelp"):"修改尚未保存，关闭后将丢失。"))))) return
    shut()
  }
  const mark = () => { if (dirMd) dirMd.dirty = true }
  el.addEventListener('pointerdown', (e) => { if (e.target === el) void close() })
  $('#dmX').onclick = () => void close()
  $('#dmNo').onclick = () => void close()
  const syncArrows = () => {
    const i = dirMd.presets.indexOf(dirMd.avatar)
    $('#dmPv').disabled = i <= 0
    $('#dmNx').disabled = i >= dirMd.presets.length - 1
  }
  const turn = (d) => {
    const i = Math.max(0, dirMd.presets.indexOf(dirMd.avatar)) + d
    if (i < 0 || i >= dirMd.presets.length) return
    dirMd.avatar = dirMd.presets[i]
    $('#dmAv').src = dirMd.avatar
    mark(); syncArrows()
  }
  $('#dmPv').onclick = () => turn(-1)
  $('#dmNx').onclick = () => turn(1)
  syncArrows()
  $('#dmUp').onclick = () => {
    const inp = document.createElement('input')
    inp.type = 'file'
    inp.accept = 'image/png,image/jpeg,image/webp,image/gif'
    inp.onchange = async () => {
      const f = inp.files && inp.files[0]
      if (!f || !dirMd) return
      if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) return toast('不支持的文件类型：' + f.name, true)
      const up = $('#dmUp')
      up.disabled = true; up.title = ((window.popT?window.popT("admin:uploading"):"上传中"))
      try {
        const url = await dirUploadAvatar(f)
        if (!dirMd) return
        if (!dirMd.presets.includes(url)) dirMd.presets.push(url)
        dirMd.avatar = url
        $('#dmAv').src = url
        mark(); syncArrows()
      } catch (err) { toast(err.message || ((window.popT?window.popT("workflow:uploadFailed"):"上传失败")), true) } finally { up.disabled = false; up.title = ((window.popT?window.popT("workflow:uploadAvatar"):"上传头像")) }
    }
    inp.click()
  }
  const nameIn = $('#dmName'), edBox = $('#dmEd')
  const showErr = (id, box, msg) => { const e = $('#' + id); e.hidden = !msg; e.textContent = msg || ''; box.classList.toggle('bad', Boolean(msg)) }
  nameIn.oninput = () => { mark(); showErr('dmNameErr', nameIn, ''); $('#dmOk').disabled = !nameIn.value.trim() }
  const draw = () => {
    if (!dirMd) return
    edBox.innerHTML = dirEdHtml()
    const ta = edBox.querySelector('.dm-ta')
    if (ta) ta.oninput = () => { dirMd.files[dirMd.cur].content = ta.value; mark(); showErr('dmRulesErr', edBox, '') }
    $('#dmCount').textContent = dirCountText()
  }
  edBox.onclick = (e) => {
    const b = e.target.closest ? e.target.closest('[data-dmv],[data-dmf],[data-dmdel],[data-dmact]') : null
    if (!b || !dirMd) return
    if (b.dataset.dmv) { dirMd.view = b.dataset.dmv; return draw() }
    if (b.dataset.dmdel != null) {
      e.stopPropagation()
      const k = Number(b.dataset.dmdel)
      if (k > 0) { dirMd.files.splice(k, 1); dirMd.cur = 0; mark(); draw() }
      return
    }
    if (b.dataset.dmf != null) { dirMd.cur = Number(b.dataset.dmf); return draw() }
    const act = b.dataset.dmact
    if (act === 'uf') return pick(false)
    if (act === 'ud') return pick(true)
    if (act === 'add') {
      const name = (prompt('新文件的路径（.md 结尾，比如 references/例子.md）') || '').trim().replace(/^\/+/, '')
      if (!name) return
      if (!/\.(md|markdown)$/i.test(name) || name.split('/').some((x) => !x || x === '..')) return toast(((window.popT?window.popT("workflow:markdownPath"):"路径要以 .md 结尾，不能有 ..")), true)
      if (dirMd.files.some((x) => x.path === name)) return toast(((window.popT?window.popT("workflow:fileExists"):"已经有这份了")), true)
      if (dirMd.files.length >= 50) return toast(((window.popT?window.popT("workflow:markdownFileLimit"):"一次最多 50 个 .md 文件")), true)
      dirMd.files.push({ path: name, content: '' }); dirMd.cur = dirMd.files.length - 1; dirMd.view = 'code'; mark()
      return draw()
    }
  }
  draw()
  const take = async (files) => {
    const md = [...files].filter((f) => /\.(md|markdown)$/i.test(f.name) && !(f.webkitRelativePath || f.name).split('/').some((p) => p.startsWith('.')))
    if (!md.length) return toast(((window.popT?window.popT("workflow:styleMarkdownOnly"):"风格规则只收 .md 文件或文件夹")), true)
    if (md.length > 50) return toast(((window.popT?window.popT("workflow:markdownFileLimit"):"一次最多 50 个 .md 文件")), true)
    try {
      const texts = await Promise.all(md.map((f) => f.text()))
      const fromDir = md.some((f) => f.webkitRelativePath)
      for (let i = 0; i < md.length; i++) {
        let path = fromDir && md[i].webkitRelativePath ? md[i].webkitRelativePath.split('/').slice(1).join('/') : md[i].name
        if (/^skill\.md$/i.test(path) || (md.length === 1 && !dirMd.files[0].content.trim())) path = 'SKILL.md'
        const k = dirMd.files.findIndex((x) => x.path === path)
        if (k >= 0) dirMd.files[k].content = texts[i]
        else dirMd.files.push({ path, content: texts[i] })
      }
      dirMd.cur = 0
      if (!nameIn.value.trim()) nameIn.value = md[0].name.replace(/\.(md|markdown)$/i, '').slice(0, 24)
      $('#dmOk').disabled = !nameIn.value.trim()
      mark(); showErr('dmRulesErr', edBox, ''); draw()
    } catch (err) { toast(((window.popT?window.popT("workflow:fileReadFailed"):"读取文件失败")), true) }
  }
  const pick = (dir) => {
    const inp = document.createElement('input')
    inp.type = 'file'
    if (dir) { inp.webkitdirectory = true; inp.multiple = true } else inp.accept = '.md,.markdown,text/markdown'
    inp.onchange = () => { if (inp.files && inp.files.length) void take(inp.files) }
    inp.click()
  }
  const save = async (asCopy) => {
    let name = nameIn.value.trim()
    const rules = dirRulesJoin(dirMd.files).trim()
    showErr('dmNameErr', nameIn, name ? '' : '给这位导演起个名字')
    showErr('dmRulesErr', edBox, rules ? '' : '风格规则还是空的')
    if (!name || !rules) return toast(!name ? ((window.popT?window.popT("workflow:directorNameRequired"):"给这位导演起个名字")) : ((window.popT?window.popT("workflow:styleRulesEmpty"):"风格规则还是空的")), true)
    // 创建副本：名字后面接「（副本）」，超长先截再接
    if (asCopy) name = name.slice(0, Math.max(0, 24 - 4)) + '（副本）'
    const ok = $('#dmOk')
    ok.disabled = true; dirMd.busy = true
    ok.textContent = ((window.popT?window.popT("workbench:saving"):"保存中…"))
    try {
      const body = { name, rules, avatar: dirMd.avatar }
      const saved = dirMd.kind === 'edit' && !asCopy
        ? await api('/director/roles/' + encodeURIComponent(dirMd.id), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        : await post('/director/roles', body)
      toast(dirMd.kind === 'edit' && !asCopy ? ((window.popT?window.popT("workflow:updateSuccess"):"更新成功")) : ((window.popT?window.popT("workflow:createSuccess"):"创建成功")))
      shut()
      await dirLoadRoles(true)
      dirCur = saved.id
      dirPos = dirIdx()
      dirPick = false
      if (scpMode() === 'director' && !agtMsgs.length) { agtLogDraw(); dirHintKick() }
    } catch (err) { if (dirMd) { dirMd.busy = false; ok.disabled = false; ok.textContent = ((window.popT?window.popT("workbench:save"):"保存")) } toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  }
  $('#dmOk').onclick = () => void save(false)
  const more = $('#dmMore')
  if (more) more.onclick = (e) => {
    e.stopPropagation()
    const old = el.querySelector('.dm-mm')
    if (old) return old.remove()
    const m = document.createElement('div')
    m.className = 'dm-mm'
    m.innerHTML = '<button class="dm-mi" data-dm="copy">' + DIR_COPY + ((window.popH?window.popH("workbench:copyProject"):"创建副本") + "</button><button class=\"dm-mi red\" data-dm=\"del\">") + DIR_TRASH + ((window.popH?window.popH("workbench:delete"):"删除") + "</button>")
    el.querySelector('.dm-box').appendChild(m)
    const off = (ev) => { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('pointerdown', off, true) } }
    document.addEventListener('pointerdown', off, true)
    m.querySelector('[data-dm=copy]').onclick = () => { m.remove(); void save(true) }
    m.querySelector('[data-dm=del]').onclick = async () => {
      m.remove()
      if (!(await agtAsk(((window.popT?window.popT("workflow:deleteDirector"):"删除导演角色")), '确定删除「' + nameIn.value.trim() + '」吗？删除后不可恢复。'))) return
      try {
        await api('/director/roles/' + encodeURIComponent(dirMd.id), { method: 'DELETE' })
        toast(((window.popT?window.popT("workbench:removed"):"已删除")))
        shut()
        await dirLoadRoles(true)
        if (!dirRoles.some((x) => x.id === dirCur)) dirCur = dirRoles[0] ? dirRoles[0].id : ''
        dirPos = dirIdx()
        if (scpMode() === 'director' && !agtMsgs.length) agtLogDraw()
      } catch (err) { toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
    }
  }
  nameIn.focus()
}
`
