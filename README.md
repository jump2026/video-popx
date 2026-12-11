# PopxTV

[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

本项目由 **POPX视频工坊** 开源而来。

**PopxTV** 是一个 AI 影片工作台：在画布上组织剧本、分镜、图片、视频和音频，让 AI 助手协助创作，再通过时间线剪辑成片。

> **第一次使用？** 从下面的「5 步快速开始」入手，创作流程见 [首次创作指南](docs/ONBOARDING.md)。
>
> **准备贡献？** 请先阅读 [贡献指南](CONTRIBUTING.md)。资源授权与发行验收的当前进度见 [开源待确认事项](docs/OPEN_SOURCE_TODO.md)。

---

## 文档导航

| 文档 | 内容 |
|---|---|
| **[首次创作指南](docs/ONBOARDING.md)** | 创建账号、配置 AI 渠道、开始第一份作品 |
| **[Docker 部署](docs/DOCKER.md)** | 容器初始化、远程访问、多人登录与故障排查 |
| **[配置与运维参考](docs/REFERENCE.md)** | 环境变量、渠道限制、存储归档、CLI 与回归检查 |
| **[接入其他生成服务](docs/PROVIDERS.md)** | 自定义 provider 与插件 |
| **[Claude Code 操作手册](.claude/skills/popxtv/SKILL.md)** | 通过 Skill 操作项目 |
| **[配置文件加密](docs/CONFIG_ENCRYPTION.md)** | 私钥保管、旧配置迁移与恢复 |

---

## 5 步快速开始

推荐使用 Docker。先安装 **Docker 和 Docker Compose 2.24+**。

1. **获取源码。** 仓库访问需要相应权限。

   ```bash
   git clone --branch main https://github.com/jump2026/video-popx.git popxtv
   cd popxtv
   ```

2. **构建并启动。** 首次启动会安装依赖、下载 MiniMax Skill，需要联网。

   ```bash
   docker compose up -d --build
   docker compose logs -f popxtv
   ```

3. **创建账号。** 初始化就绪后，打开 **http://localhost:3000**，按向导创建所有者账号并登录。

4. **配置 AI。** 在「后台管理 → AI 渠道」分别配置大模型和媒体渠道。选择 **PopxTV** 时，在「源站连接」填写源站签发的 `skey`；选择 **自定义** 时，填写对应服务的地址和 Key。大模型使用 OpenAI 兼容接口，媒体使用 PopX 生成网关协议。

5. **开始创作。** 选择「画布助手」「写第一份剧本」或「上传视频逐帧拉片」。入口只准备工作面，发送或运行前请核对模型与报价。

PopxTV 渠道从源站账号扣费，两个渠道互不回退；可用模型与功能以当前渠道为准。也可以先浏览界面，再配置 AI。

---

## 不用 Docker：从源码运行

先安装 **Node.js 24+、ffmpeg（含 ffprobe）和 fontconfig**。获取源码后，在项目目录运行：

```bash
npm install && npm start
```

打开 **http://localhost:3000**，完成账号设置与 AI 配置。开发时使用 `npm run dev`。

服务默认监听 `0.0.0.0:3000`；只允许本机访问时可在 `.env` 中设置 `HOST=127.0.0.1`。配置模板见 [`.env.example`](.env.example)，渠道设置通常可在后台完成。

## 常用操作

| 操作 | 命令 / 说明 |
|---|---|
| 查看 Docker 日志 | `docker compose logs -f popxtv` |
| 停止 Docker 服务 | `docker compose down`（保留数据卷） |
| 更新 Docker 应用 | `git pull --ff-only && docker compose up -d --build` |
| 查看影片列表 | `npm run pop -- film ls`（本机安装） |
| 检查代码类型 | `npm run typecheck`（本机安装） |

Docker 数据保存在 `popxtv_data` 卷，本机安装默认保存在 `data/`。数据目录包含账号配置和服务凭据，请妥善备份；**`docker compose down -v` 会删除数据卷**。默认 Docker 端口仅对本机开放，远程访问和多人部署见 [Docker 部署](docs/DOCKER.md)。

---

## 常见问题

| 现象 | 检查与处理 |
|---|---|
| 首次启动还打不开页面 | 查看容器日志，确认依赖与 Skill 初始化完成；首次启动需要访问 npm registry 和下载来源 |
| 提示 `SOURCE_NOT_CONFIGURED` | 在「后台管理 → 源站连接」配置地址与源站签发的 `skey` |
| 提示余额不足（402） | 检查源站账号余额；已有媒体任务沿用原请求续接 |
| 任务显示 `submission_unknown` | 不要重新生成；按原任务核对和续接，详见部署指南 |
| 其他电脑打不开页面 | Docker 默认只发布到本机；按部署指南配置远程访问与 HTTPS |

## 贡献与问题反馈

修改前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 和 [行为准则](CODE_OF_CONDUCT.md)。反馈一般问题时，请附版本、运行环境、复现步骤与脱敏后的错误信息。

安全问题请按 [SECURITY.md](SECURITY.md) 联系维护者获取私密提交方式，勿在公开 Issue 中披露漏洞细节。当前私密受理入口仍待维护者配置和验证。

## 许可与第三方声明

项目代码采用 **[Apache-2.0](LICENSE)**。第三方资源适用各自许可，来源与声明见 [NOTICE](NOTICE)，音视频编解码相关说明见 [PATENTS.md](PATENTS.md)。

MiniMax Skill 和部分模型由用户按需下载，使用前请确认其许可范围。随仓库提供的素材和改写材料仍有待确认的再分发依据，公开发行前须完成 [开源待确认事项](docs/OPEN_SOURCE_TODO.md) 中的授权与验收。
