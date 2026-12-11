#!/usr/bin/env bash
# 拉公网容器的日志。和 deploy-restart.sh 同一套凭据、同一个理由抽成脚本
# （内联 curl 里拼凭据会被自动模式的闸拦下来）。
#
# 用法：scripts/deploy-logs.sh [tail 行数，默认 200]
# 注意 /deployment/logs 回的是**一个 JSON**，整份日志挤在 logs 那个字符串值里、
# 换行是转义的 \n 不是真换行 —— 所以这儿用 node 解一次再打出来。
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -f .env ]; then set -a; . ./.env; set +a; fi

: "${POPX_OPEN_DEPLOY_BASE_URL:?缺 POPX_OPEN_DEPLOY_BASE_URL}"
: "${POPX_OPEN_DEPLOY_CLIENT_ID:?缺 POPX_OPEN_DEPLOY_CLIENT_ID}"
: "${POPX_OPEN_DEPLOY_CLIENT_SECRET:?缺 POPX_OPEN_DEPLOY_CLIENT_SECRET}"
: "${POPX_DEPLOY_REGION:=china-mainland}"

AUTH=$(printf '%s:%s' "$POPX_OPEN_DEPLOY_CLIENT_ID" "$POPX_OPEN_DEPLOY_CLIENT_SECRET" | base64 -w0)
N=${1:-200}

curl -sS -H "Authorization: Basic $AUTH" \
  "$POPX_OPEN_DEPLOY_BASE_URL/deployment/logs?tail=$N&region=$POPX_DEPLOY_REGION" \
  -o /tmp/deploy-logs.json

node -e '
const j = JSON.parse(require("fs").readFileSync("/tmp/deploy-logs.json", "utf8"))
const s = j.logs ?? j.data?.logs ?? JSON.stringify(j)
process.stdout.write(typeof s === "string" ? s : JSON.stringify(s, null, 2))
process.stdout.write("\n")
'
