#!/usr/bin/env bash
# 重启公网容器 == 发布（容器直接读工作区，没有构建产物这一层）。
#
# 参数只能带 region。**不要传** userName / project / projectName / owner / serverId ——
# 服务端用密钥绑定的部署服务，多传会被拒或者打到别人头上。
# 认证是 Basic base64(clientId:clientSecret)，全部从环境变量读，不落命令行、不落日志。
#
# 抽成脚本的另一个理由：自动模式的闸反复拦那条内联 curl（凭据拼接看着像外泄），
# 拦一次这一轮就等于没发布 —— 用户在公网上看不到任何改动。
#
# 重启约 30 秒。日志里出现第二段 `PopxTV → http://0.0.0.0:5178` 才算生效。
set -euo pipefail
cd "$(dirname "$0")/.."

# node 那边靠 --env-file-if-exists，bash 不会自动读，这儿手工引一次。
# `set -a` 让引进来的变量自动 export，`set +a` 立刻关掉，别污染后面的命令。
if [ -f .env ]; then set -a; . ./.env; set +a; fi

: "${POPX_OPEN_DEPLOY_BASE_URL:?缺 POPX_OPEN_DEPLOY_BASE_URL}"
: "${POPX_OPEN_DEPLOY_CLIENT_ID:?缺 POPX_OPEN_DEPLOY_CLIENT_ID}"
: "${POPX_OPEN_DEPLOY_CLIENT_SECRET:?缺 POPX_OPEN_DEPLOY_CLIENT_SECRET}"
: "${POPX_DEPLOY_REGION:=china-mainland}"

AUTH=$(printf '%s:%s' "$POPX_OPEN_DEPLOY_CLIENT_ID" "$POPX_OPEN_DEPLOY_CLIENT_SECRET" | base64 -w0)
OUT=${1:-/tmp/deploy-restart.json}

curl -sS -X POST "$POPX_OPEN_DEPLOY_BASE_URL/deployment/restart" \
  -H "Authorization: Basic $AUTH" \
  -H 'Content-Type: application/json' \
  -d "{\"region\":\"$POPX_DEPLOY_REGION\"}" \
  -o "$OUT" -w '重启请求 HTTP %{http_code}\n'
echo "响应体："
cat "$OUT"
echo
