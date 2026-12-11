#!/usr/bin/env bash
# 首次启动公网部署（之后发布用 deploy-restart.sh）。
#
# 端口、启动命令、挂载方式读 .popx/deploy.json（本机配置，不进仓库；没有就用 npm start、端口 3000）；
# 凭据从 .env 读，不落命令行、不落日志。
# 参数只带 region / port / startCommand / bindUserDir / readOnly / waitReady ——
# **不要传** userName / project / projectName / owner / serverId，服务端用密钥绑定的部署服务。
#
# 启动失败先看 scripts/deploy-logs.sh，再按报错调 .popx/deploy.json 里的 port / startCommand。
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -f .env ]; then set -a; . ./.env; set +a; fi

: "${POPX_OPEN_DEPLOY_BASE_URL:?缺 POPX_OPEN_DEPLOY_BASE_URL}"
: "${POPX_OPEN_DEPLOY_CLIENT_ID:?缺 POPX_OPEN_DEPLOY_CLIENT_ID}"
: "${POPX_OPEN_DEPLOY_CLIENT_SECRET:?缺 POPX_OPEN_DEPLOY_CLIENT_SECRET}"
: "${POPX_DEPLOY_REGION:=china-mainland}"

AUTH=$(printf '%s:%s' "$POPX_OPEN_DEPLOY_CLIENT_ID" "$POPX_OPEN_DEPLOY_CLIENT_SECRET" | base64 -w0)
OUT=${1:-/tmp/deploy-start.json}

BODY=$(REGION="$POPX_DEPLOY_REGION" node -e '
const fs = require("fs")
// .popx/ 被 git 忽略，是本机配置；没有就用默认值（npm start，端口 3000）
const c = fs.existsSync(".popx/deploy.json") ? JSON.parse(fs.readFileSync(".popx/deploy.json", "utf8")) : {}
process.stdout.write(JSON.stringify({
  region: process.env.REGION,
  port: c.port ?? 3000,
  startCommand: c.startCommand ?? "npm start",
  bindUserDir: c.bindUserDir ?? false,
  readOnly: c.readOnly ?? false,
  waitReady: true,
}))
')

curl -sS -X POST "$POPX_OPEN_DEPLOY_BASE_URL/deployment/start" \
  -H "Authorization: Basic $AUTH" \
  -H 'Content-Type: application/json' \
  -d "$BODY" \
  --max-time 600 \
  -o "$OUT" -w '启动请求 HTTP %{http_code}\n'
echo "响应体："
cat "$OUT"
echo
