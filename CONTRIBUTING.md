# 贡献指南

感谢你考虑为 PopxTV 贡献代码、测试或文档。

## 开发环境

- Node.js 24 或更高版本（项目 `engines` 要求）和 npm
- 按所测试功能安装 FFmpeg / ffprobe、fontconfig；浏览器检查可能需要 Chromium

在仓库目录安装并运行：

```bash
npm install
npm start
```

服务默认监听 `0.0.0.0:3000`。需要配置时复制 `.env.example` 为 `.env`；首次设置及密码登录流程见 [Docker 部署与运行说明](docs/DOCKER.md)。提交前至少运行：

```bash
npm ci
npm run typecheck
npm run check:i18n
node scripts/check-tpl.ts
```

按改动范围运行相应 `scripts/check-*.ts` 回归。涉及生成或远端渠道时，说明使用的是 mock、离线结果还是经授权的真实服务验收；不要在测试中提交真实密钥或个人数据。

## 提交变更

1. 从你有权访问的仓库克隆并创建独立分支；公开匿名克隆地址和 Fork 流程由维护者在发布时补入。
2. 保持改动聚焦，更新受影响的用户文档与检查。
3. 用 Conventional Commits 编写提交说明（例如 `fix(auth): 修正登录提示`）。
4. 创建 Pull Request，写明问题、行为变化、验证命令和未覆盖范围。合并前应由维护者审查。

贡献内容遵循 [Apache-2.0](LICENSE)，并受其中条款约束。提交者须确认自己有权提交相关内容；第三方素材须同时提供来源和再分发依据。项目随附素材的许可状态见 [NOTICE](NOTICE) 和 [发布 TODO](docs/OPEN_SOURCE_TODO.md)。

## 行为与安全报告

参与者须遵守 [行为准则](CODE_OF_CONDUCT.md)。安全问题请按 [安全策略](SECURITY.md) 联系维护者；一般问题和行为准则举报的公开受理渠道尚待维护者确认，正式公开前须补入可用渠道。不要把安全细节或凭据放进公开 Issue。
