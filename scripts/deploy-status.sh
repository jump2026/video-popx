#!/usr/bin/env bash
# 只读：拉公网容器的部署状态（资源用量、重启次数、健康）。凭据读法同 deploy-logs.sh。
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .env ]; then set -a; . ./.env; set +a; fi
: "${POPX_OPEN_DEPLOY_BASE_URL:?缺 POPX_OPEN_DEPLOY_BASE_URL}"
: "${POPX_OPEN_DEPLOY_CLIENT_ID:?缺 POPX_OPEN_DEPLOY_CLIENT_ID}"
: "${POPX_OPEN_DEPLOY_CLIENT_SECRET:?缺 POPX_OPEN_DEPLOY_CLIENT_SECRET}"
: "${POPX_DEPLOY_REGION:=china-mainland}"
AUTH=$(printf '%s:%s' "$POPX_OPEN_DEPLOY_CLIENT_ID" "$POPX_OPEN_DEPLOY_CLIENT_SECRET" | base64 -w0)
curl -sS -H "Authorization: Basic $AUTH" "$POPX_OPEN_DEPLOY_BASE_URL/deployment?region=$POPX_DEPLOY_REGION" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const strip=(o)=>{if(o&&typeof o==="object"){for(const k of Object.keys(o)){if(/secret|token|password|key/i.test(k))o[k]="<redacted>";else strip(o[k])}}return o};console.log(JSON.stringify(strip(j),null,2))})'
