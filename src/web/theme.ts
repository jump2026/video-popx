/**
 * 全站色板：一套暗色（我们一直在跑的那套）、一套白天。
 *
 * 为什么单独一个文件、并且是四份壳里唯一一处**插值**进去的东西：
 * 这张表 130 阶、96 行，四份壳（主壳 / 登录页 / home / account）都要用。
 * 同一份东西抄四遍在别处是可以的（@font-face 就抄了四遍，六行、有 check-fonts.ts 盯着），
 * 96 行抄四遍不行 —— 改一阶要改四处，漏一处的症状是「某个页面切到白天有一块还是黑的」，
 * 而那恰好是最不容易被人点开的那个页面。所以这儿破例走插值，
 * 并且在 scripts/check-tpl.ts 的 OK_IP 里按文件登记了 PALETTE_CSS。
 */
export const PALETTE_CSS = String.raw`
  /* ——— 明暗两套值的唯一出处 ———
     名字就是它在暗色里的十六进制：--c363636 就是「暗色下的 #363636」。
     这是**机械命名，不是语义命名**，是想过之后选的：全站 1076 处色值是脚本一次换过来的，
     要换成语义名就得逐处判「这儿是面还是线、是主文字还是次文字」，
     判错了在暗色下一点看不出来，切到白天才炸 —— 而那时候已经没人记得是哪一处判错了。
     语义那一层还在（--bg / --float / --line / --text / --dim / --accent），
     它们现在指向这张表里的某一阶，写新代码优先用语义那几个。

     白天那套里的中间灰按同一条亮度阶梯反推。

     两条不跟着翻的：
     - 纯黑叠加 #000000xx（阴影、蒙层、图片上的角标底）白天照旧是黑，
       黑影在白底上本来就该是黑的；
     - 媒体位的底 #000 也照旧，图片和视频衬在黑上两套主题都对。 */
  :root{
    /* 中性灰阶 */
    --c0a0a0a:#0a0a0a;--c0a0a0af2:#0a0a0af2;--c101010:#101010;--c101010ee:#101010ee;
    --c141414:#141414;--c14141480:#14141480;--c14141499:#14141499;--c141414cc:#141414cc;
    --c141414d0:#141414d0;--c141414b3:#141414b3;--c141414b8:#141414b8;--c141414eb:#141414eb;
    --c161616:#161616;--c171717:#171717;--c171717e6:#171717e6;--c171717ee:#171717ee;
    --c181818:#181818;--c1a1a1a:#1a1a1a;--c1a1a1af2:#1a1a1af2;--c1c1c1c:#1c1c1c;
    --c1c1c1cf2:#1c1c1cf2;--c1e1e1ef2:#1e1e1ef2;--c1f1f1f:#1f1f1f;--c1f1f1fe6:#1f1f1fe6;
    --c202020:#202020;--c212121:#212121;--c222:#222;--c242424:#242424;
    --c262626:#262626;--c262626cc:#262626cc;--c262626f2:#262626f2;--c262626eb:#262626eb;
    --c282828:#282828;--c2a2a2a:#2a2a2a;--c2e2e2e:#2e2e2e;--c2e2e2ef7:#2e2e2ef7;
    --c2f2f2f:#2f2f2f;--c303030:#303030;--c333:#333;--c343434:#343434;
    --c363636:#363636;--c363636cc:#363636cc;--c3a3a3a:#3a3a3a;--c3f3f3f:#3f3f3f;
    --c404040:#404040;--c424242:#424242;--c454545:#454545;--c474747:#474747;
    --c484848:#484848;--c4a4a4a:#4a4a4a;--c525252:#525252;--c545454:#545454;
    --c5a5a5a:#5a5a5a;--c6a6a6a:#6a6a6a;--c6b6b6b:#6b6b6b;--c6f6f6f:#6f6f6f;
    --c7a7a7a:#7a7a7a;--c8a8a8a:#8a8a8a;--c919191:#919191;--c9a9a9a:#9a9a9a;
    --ca3a3a3:#a3a3a3;--ca8a8a8:#a8a8a8;--cc8c8c8:#c8c8c8;--cd4d4d4:#d4d4d4;
    --cd6d6d6:#d6d6d6;--cd8d8d8:#d8d8d8;--cd9d9d9:#d9d9d9;--ce5e5e5:#e5e5e5;
    --ce6e6e6:#e6e6e6;--cf5f5f5:#f5f5f5;--cf7f7f7:#f7f7f7;--cfff:#fff;
    --cffffff:#ffffff;
    /* 白色叠加（悬停底 / 描边 / 弱前景）—— 白天是同透明度的黑 */
    --cffffff0d:#ffffff0d;--cffffff0f:#ffffff0f;--cffffff14:#ffffff14;--cffffff1a:#ffffff1a;
    --cffffff1f:#ffffff1f;--cffffff21:#ffffff21;--cffffff24:#ffffff24;--cffffff26:#ffffff26;
    --cffffff2e:#ffffff2e;--cffffff33:#ffffff33;--cffffff3a:#ffffff3a;--cffffff40:#ffffff40;
    --cffffff4d:#ffffff4d;--cffffff57:#ffffff57;--cffffff59:#ffffff59;--cffffff66:#ffffff66;
    --cffffff73:#ffffff73;--cffffff8c:#ffffff8c;--cffffff99:#ffffff99;--cffffffaa:#ffffffaa;
    --cffffffb0:#ffffffb0;--cffffffb3:#ffffffb3;--cffffffcc:#ffffffcc;--cffffffe6:#ffffffe6;
    --cffffffd9:#ffffffd9;--cffffff29:#ffffff29;--cffffff0a:#ffffff0a;--cffffff80:#ffffff80;
    /* 品牌与状态色 */
    --c0c0c0d:#0c0c0d;--c4e1714:#4e1714;--c0c4327:#0c4327;--c6f221d:#6f221d;
    --c573b10:#573b10;--c167a45:#167a45;--cd64538:#d64538;--ce74c3c:#e74c3c;
    --c25b965:#25b965;--cf76560:#f76560;--c04caf6:#b34be8;--c04cafa:#b34be8;
    --c2ecc71:#2ecc71;--c7b8fff:#7b8fff;--c7b8fff59:#7b8fff59;--c7b8fff1a:#7b8fff1a;--c09caf5:#b34be8;
    --cf28a2e:#f28a2e;--ce0a233:#e0a233;--cff8a7a:#ff8a7a;--c3fdafd:#d08bff;
    --cf2a93a:#f2a93a;--cbfa5ff:#bfa5ff;--cff9a8f:#ff9a8f;--cf2a95e:#f2a95e;
    --cc8b884:#c8b884;--cff9c92:#ff9c92;--c5ddcff:#ff6b8f;--c5ddcff1f:#ff6b8f1f;
    --cff9ea1:#ff9ea1;--c6ce9a6:#6ce9a6;--c6ce9a659:#6ce9a659;--cffa49a:#ffa49a;
    --ca3e05a:#a3e05a;--c7fdcf7:#d08bff;--cfdba7459:#fdba7459;--cffb4a2:#ffb4a2;
    --cffc2bc:#ffc2bc;--cffc4bc:#ffc4bc;--ca6f4c5:#a6f4c5;--cafeffd:#afeffd;
    --cffe08a:#ffe08a;--cffdad7:#ffdad7;--ccffae3:#cffae3;--cffe9c2:#ffe9c2;
    /* 这一阶被用了两处（.slib-card.on / #members .osc-card.on 的 box-shadow），
       却从来没定义过 —— var() 查不到又没写兜底，整条声明在计算值那一步作废，
       两处的选中外圈一直是**静默不画**的。补上，值跟着品牌走。 */
    --c09caf533:#b34be833;
    /* ── 品牌那一族 ──────────────────────────────────────────────────────
       品牌从青换成紫粉之后，这儿原本只重指了 --c09caf5 / --c5ddcff 两枚，
       而品牌族要的是四到五枚。少掉的那两枚各自造了一个现象：

       · 少「按下」和「悬停同色提亮」——「悬停」落到了 --c5ddcff（粉），
         于是 #b34be8 → #ff6b8f 是 280°→345° 的**换色相**，不是提亮。
       · 少「品牌色当图标/文字用」那一支 —— 商城那颗图标在 #222 底上
         对比度从青色的 8.2:1 掉到 3.9:1，这就是「不够亮」的出处。

       三枚都从渐变中点 #b34be8 = HSL(280,77%,60%) 推，按「暗」那一档：
         悬停 L×1.2  → HSL(280,77%,72%)  = #c980ef（黑字 7.8:1）
         按下 L×0.88 → HSL(280,77%,53%)  = #a52be4
         图标 饱和拉满再提亮 → HSL(276,100%,77%) = #d08bff（#222 底上 6.7:1）

       **紫到不了青那个亮度是物理事实**：纯品红 #ff00ff 在同一块底上也只有
       5.05:1。所以图标这一支只指望把 3.9 抬到 6.7，不指望抬回 8.2。

       「深色下两支同值，浅色下才分开」—— 那条的前提是品牌色落在
       「亮」那一档（青做深色底上的图标本来就够）。我们这枚在「暗」档，
       于是**两套主题各分一支**：深色往亮里走 #d08bff，浅色往深里走 #8f2bc7
       （白底 6.3:1；#b34be8 直接当白底文字只有 4.1:1，过不了那条 4.5:1）。
       悬停和按下两枚不跟着翻 —— 它们是**实底按钮的底**，底色就是品牌色本身，
       跟脚下这层页面是黑是白无关（同「纯黑叠加不跟着翻」那条）。 */
    --brand-h:#c980ef;--brand-a:#a52be4;--brand-ic:#d08bff;--brand-w:#b34be81f;
    /* 提示词状态徽标那三对（emerald-500 / amber-500 / blue-500，底是同色 12%）。
       **这三对两套主题同值**，不是漏写：没有 dark: / light 的条件分支。
       跟上面「纯黑叠加不跟着翻」是同一类例外。 */
    --c10b981:#10b981;--c10b9811f:#10b9811f;
    --cf59e0b:#f59e0b;--cf59e0b1f:#f59e0b1f;
    --c3b82f6:#3b82f6;--c3b82f61f:#3b82f61f;
  }
  /* 白天。挂在 documentElement 上（:root.light 是 (0,2,0)，稳赢上面那条 (0,1,0)），
     壳里那段内联脚本在 CSS 落地之前就把类加上了，所以刷新时不会闪一下黑。 */
  :root.light{
    /* 中性灰阶 */
    --c0a0a0a:#f7f7f7;--c0a0a0af2:#f7f7f7f2;--c101010:#ededed;--c101010ee:#00000066;
    --c141414:#f7f7f7;--c14141480:#f7f7f780;--c14141499:#f7f7f799;--c141414cc:#f7f7f7cc;
    --c141414d0:#f7f7f7d0;--c141414b3:#f7f7f7b3;--c141414b8:#f7f7f7b8;--c141414eb:#f7f7f7eb;
    --c161616:#fafafa;--c171717:#f0f0f0;--c171717e6:#f0f0f0e6;--c171717ee:#f0f0f0ee;
    --c181818:#efefef;--c1a1a1a:#f5f5f5;--c1a1a1af2:#f5f5f5f2;--c1c1c1c:#fafafa;
    --c1c1c1cf2:#fafafaf2;--c1e1e1ef2:#fcfcfcf2;--c1f1f1f:#fdfdfd;--c1f1f1fe6:#fdfdfde6;
    --c202020:#fcfcfc;--c212121:#ffffff;--c222:#ffffff;--c242424:#ffffff;
    --c262626:#ffffff;--c262626cc:#ffffffcc;--c262626f2:#fffffff2;--c262626eb:#ffffffeb;
    --c282828:#fbfbfb;--c2a2a2a:#f0f0f0;--c2e2e2e:#ececec;--c2e2e2ef7:#ecececf7;
    --c2f2f2f:#ececec;--c303030:#ebebeb;--c333:#ebebeb;--c343434:#e7e7e7;
    --c363636:#e3e3e3;--c363636cc:#e3e3e3cc;--c3a3a3a:#dedede;--c3f3f3f:#d9d9d9;
    --c404040:#d7d7d7;--c424242:#d4d4d4;--c454545:#d0d0d0;--c474747:#d0d0d0;
    --c484848:#cfcfcf;--c4a4a4a:#cccccc;--c525252:#c4c4c4;--c545454:#c0c0c0;
    --c5a5a5a:#b8b8b8;--c6a6a6a:#ababab;--c6b6b6b:#a8a8a8;--c6f6f6f:#a3a3a3;
    --c7a7a7a:#949494;--c8a8a8a:#858585;--c919191:#767676;--c9a9a9a:#6b6b6b;
    --ca3a3a3:#666666;--ca8a8a8:#525252;--cc8c8c8:#3f3f3f;--cd4d4d4:#3a3a3a;
    --cd6d6d6:#383838;--cd8d8d8:#363636;--cd9d9d9:#343434;--ce5e5e5:#2f2f2f;
    --ce6e6e6:#2e2e2e;--cf5f5f5:#2a2a2a;--cf7f7f7:#262626;--cfff:#171717;
    --cffffff:#171717;
    /* 白色叠加（悬停底 / 描边 / 弱前景）—— 白天是同透明度的黑 */
    --cffffff0d:#0000000a;--cffffff0f:#0000000a;--cffffff14:#0000000f;--cffffff1a:#00000014;
    --cffffff1f:#0000001a;--cffffff21:#0000001c;--cffffff24:#0000001f;--cffffff26:#00000026;
    --cffffff2e:#0000002e;--cffffff33:#00000033;--cffffff3a:#0000003a;--cffffff40:#00000040;
    --cffffff4d:#0000004d;--cffffff57:#00000057;--cffffff59:#00000059;--cffffff66:#00000066;
    --cffffff73:#00000073;--cffffff8c:#0000008c;--cffffff99:#00000099;--cffffffaa:#000000aa;
    --cffffffb0:#000000b0;--cffffffb3:#000000b3;--cffffffcc:#000000cc;--cffffffe6:#000000e6;
    --cffffffd9:#171717d9;--cffffff29:#17171729;--cffffff0a:#1717170a;--cffffff80:#17171780;
    /* 品牌与状态色 */
    --c0c0c0d:#f2f2f2;--c4e1714:#ffdad7;--c0c4327:#cffae3;--c6f221d:#ffc4bc;
    --c573b10:#ffe9c2;--c167a45:#a6f4c5;--cd64538:#cf3e30;--ce74c3c:#d64538;
    --c25b965:#22b35f;--cf76560:#cb272d;--c04caf6:#b34be8;--c04cafa:#b34be8;
    --c2ecc71:#22b35f;--c7b8fff:#4368e3;--c7b8fff59:#4368e359;--c7b8fff1a:#4368e31a;--c09caf5:#b34be8;
    --cf28a2e:#e07623;--ce0a233:#9e6d1e;--cff8a7a:#ff6f61;--c3fdafd:#8f2bc7;
    --cf2a93a:#e9931c;--cbfa5ff:#9b7cff;--cff9a8f:#cb272d;--cf2a95e:#b06a12;
    --cc8b884:#5a4a1e;--cff9c92:#cb272d;--c5ddcff:#ff6b8f;--c5ddcff1f:#ff6b8f1f;
    --cff9ea1:#cb272d;--c6ce9a6:#167a45;--c6ce9a659:#167a4559;--cffa49a:#cb272d;
    --ca3e05a:#8acb3a;--c7fdcf7:#8f2bc7;--cfdba7459:#c2691659;--cffb4a2:#cb272d;
    --cffc2bc:#6f221d;--cffc4bc:#6f221d;--ca6f4c5:#0c4327;--cafeffd:#8f2bc7;
    --cffe08a:#573b10;--cffdad7:#6f221d;--ccffae3:#0c4327;--cffe9c2:#573b10;
    --c09caf533:#b34be833;
    /* 品牌那一族：悬停和按下**沿用暗色的值**（它们是实底按钮的底，底色就是品牌色，
       跟脚下这层是黑是白无关）；图标/文字那一支反过来，白底上要往深里走 ——
       #b34be8 当白底文字只有 4.1:1，#8f2bc7 是 6.3:1。推法和判据在暗色那段。
       上面那五枚（--c04caf6 / --c04cafa / --c3fdafd / --c7fdcf7 / --cafeffd）
       原来在这儿还是青的：换品牌那一轮只改了暗色，白天漏了 ——
       症状是同一页按钮已经是紫的、商城那颗图标还是青的。 */
    --brand-h:#c980ef;--brand-a:#a52be4;--brand-ic:#8f2bc7;--brand-w:#b34be81f;
    /* 徽标那三对**沿用暗色的值**，理由在上面那段。写出来而不是省掉，
       是为了让下一个人看见「这儿是想过的」——:root.light 里缺一行和「故意不翻」
       从文件上看长得一模一样。 */
    --c10b981:#10b981;--c10b9811f:#10b9811f;
    --cf59e0b:#f59e0b;--cf59e0b1f:#f59e0b1f;
    --c3b82f6:#3b82f6;--c3b82f61f:#3b82f61f;
  }
`
