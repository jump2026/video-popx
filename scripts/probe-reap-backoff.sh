#!/usr/bin/env bash
# 在库快照上起一个预演实例，数 25 秒里巡检「恢复 N 个未完成任务」打了几次、N 是多少。
# 改之前：3 秒一轮，每轮 14–18 条（那批 404 的死产物每轮都重拉）。
# 改之后应当是：第一轮把它们各拉一次并写下退避，之后各轮 N 应降到 0–3（只剩真在跑的）。
# 用法：scripts/probe-reap-backoff.sh /tmp/mtest-reap [端口] [观察秒数，默认 28]
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=${1:?快照目录}; PORT=${2:-8931}; SECS=${3:-28}
LOG=/tmp/lt-pay/reap-probe.log
DATA_DIR="$DIR" HOST=127.0.0.1 PORT=$PORT node --env-file-if-exists=.env src/server.ts > "$LOG" 2>&1 &
PID=$!
sleep "$SECS"
kill "$PID" 2>/dev/null || true
wait "$PID" 2>/dev/null || true
echo "== 启动行"; grep -m1 'PopxTV →' "$LOG" || echo "没起来"; grep -m1 '恢复 .* 个未完成任务$' "$LOG" | head -1
echo "== 巡检每轮 N（按出现顺序）"
grep -o '巡检：恢复 [0-9]* 个' "$LOG" | grep -o '[0-9]*' | tr '\n' ' '; echo
echo "== ${SECS} 秒内 404 取回失败条数：$(grep -c 'job_not_found' "$LOG" || true)"
echo "== 报错"; grep -i 'error\|TypeError\|ReferenceError' "$LOG" | head -5 || true
exit 0
