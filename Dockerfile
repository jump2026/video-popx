FROM node:25-slim AS base

# 安装系统依赖
RUN apt-get update && apt-get install -y \
    # 视频处理
    ffmpeg \
    # 字体工具
    fontconfig \
    # 链接导入（可选）
    chromium \
    util-linux \
    # 清理
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 设置 Chromium 路径（用于链接导入）
ENV LINK_CHROMIUM=/usr/bin/chromium

# 容器内监听所有接口；访问仍需首次设置与密码登录。
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/data \
    POPX_DOCKER_RUNTIME_DIR=/opt/popxtv-runtime \
    POPX_MINIMAX_SKILLS_DIR=/opt/popxtv-runtime/skills/minimax-h3

# ============================================
# 源码阶段：镜像不内置 npm 依赖或下载型 Skill
# ============================================
FROM base AS application
COPY --chown=node:node . .

# Windows 检出或编辑器另存可能带入 CRLF / BOM；构建时先规范化，再校验 POSIX sh。
RUN node scripts/normalize-shell.ts scripts/docker-entrypoint.sh \
    && sh -n scripts/docker-entrypoint.sh

# 创建数据目录
RUN mkdir -p /data /opt/popxtv-runtime \
    && ln -s /opt/popxtv-runtime/node_modules /app/node_modules \
    && chown node:node /data /opt/popxtv-runtime /app

# 使用非 root 用户
USER node
ENTRYPOINT ["sh", "/app/scripts/docker-entrypoint.sh"]

# 暴露端口
EXPOSE 3000

# 健康检查
HEALTHCHECK --interval=30s --timeout=5s --start-period=15m --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1))" || exit 1

# ============================================
# 开发构建（带热重载）
# ============================================
FROM application AS development
ENV NODE_ENV=development POPX_DOCKER_INSTALL_MODE=development
CMD ["npm", "run", "dev"]

# 生产镜像作为默认 docker build 目标。
FROM application AS production
ENV NODE_ENV=production POPX_DOCKER_INSTALL_MODE=production
CMD ["npm", "start"]
