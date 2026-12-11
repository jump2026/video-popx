# 连接 PopxTV（这一份是给 AI 看的）

用户想让你连上他的 PopxTV，之后你就能直接用 PopxTV 的工具：查项目、建卡改卡、出图出片、导出，也能把一整件事交给画布上的助手去做。
照下面做，一步做完再下一步。

1. 下载连接脚本：`curl -fsSL {{BASE}}/connect/install.mjs -o /tmp/popxtv-connect.mjs`
2. 发起：`node /tmp/popxtv-connect.mjs start --client "<你自己的名字，比如 Claude Code>"`
   它会打出一个链接。**原样发给用户**，跟他说：在你已经登录 PopxTV 的浏览器里打开，看清是谁、要哪些权限，点「允许」，再把页面上的码发给我。
   不要自己打开这个链接，也不要替用户点。
3. 用户把码发来以后：`node /tmp/popxtv-connect.mjs finish --code <码>`
   它会先验一次连接，再写进 Claude Code 的连接配置（`claude mcp add`），不会把授权打印出来；
   顺手装上 PopxTV 的 Claude Code 插件（几条现成做法：画布作品整理成导演提案、Blender 白模转实拍、配乐驱动的产品广告）。
   插件没装上不影响连接，之后单独跑 `node /tmp/popxtv-connect.mjs plugin` 就行，以后要更新插件也是这一条。
4. 告诉用户：重开一次会话（或在 `/mcp` 里重连 popxtv）以后就能用了。之后先调 `doctor` 确认连的是谁。

出错怎么办：
- 「码不对」：请用户核对后再发一次。错满 5 次这次请求就锁了，回到第 2 步重新发起。
- 「过期」：10 分钟没走完，回到第 2 步。
- 用户说他没让你连接：停下，什么都别做。

授权不会自己过期，用户可以在 PopxTV「接入我的 AI」那一页随时撤销。撤销以后 `/mcp` 会回 401，回到第 2 步重新连就行。
