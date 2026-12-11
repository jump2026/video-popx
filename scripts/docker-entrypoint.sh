#!/bin/sh
set -eu

runtime="${POPX_DOCKER_RUNTIME_DIR:-/opt/popxtv-runtime}"
case "$runtime" in
  /*) ;;
  *) echo '[docker-init] 运行目录必须是绝对路径；未启动应用。' >&2; exit 1 ;;
esac
app=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p "$runtime"
export POPX_MINIMAX_SKILLS_DIR="$runtime/skills/minimax-h3"
ln -sfn "$runtime/node_modules" "$app/node_modules"
cd "$app"
# 锁放在 node_modules 外，npm ci 清理依赖时不会删除锁；初始化完成即释放。
flock --exclusive --no-fork "$runtime/.bootstrap.lock" node "$app/scripts/docker-bootstrap.ts" &
installer=$!
trap 'kill -TERM "$installer" 2>/dev/null || true; wait "$installer" 2>/dev/null || true; exit 143' TERM
trap 'kill -INT "$installer" 2>/dev/null || true; wait "$installer" 2>/dev/null || true; exit 130' INT
wait "$installer"
trap - TERM INT
exec "$@"
