#!/usr/bin/env bash
# 剧本设定器「确认」之后停在对话上等人写一句的浏览器回归（2026-10-09）：停靠 / 浮窗两种形态，全程 tap 真点。
#
# 为什么要有它：设定器点完确认，发送钮应该是灰的，停在对话上等人写剧本想法，
# 写了再发、第一次发还先弹「确认 Agent 设置」；原来光挂着「剧本设定」芯片发送钮就亮，一点就开跑。
# 每一步打出发送钮禁没禁、有没有发出去的请求、设置弹窗开没开。
#
# 起手先放一把老的不带账号的 popxtv.agt.setup = 1（模拟用过 Agent 的浏览器），
# 验首发确认改成按账号记之后它不再挡住那道弹窗。弹窗只点取消，不真发（真发会跑一轮剧本助手）。
#
# 只打本机预演（快照 + 起服务，见 CLAUDE.md）。
#   scripts/check-scp-confirm-ui.sh <基址 http://127.0.0.1:PORT> <pop_sid> <filmId>
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="$1"; SID="$2"; FILM="$3"
case "$BASE" in http://127.0.0.1:*) ;; *) echo "只许打本机预演"; exit 2;; esac
OUT=.cache/scp-confirm-ui
mkdir -p "$OUT"
PRE='if(!window.__req){window.__req=[];var f0=window.fetch;window.fetch=function(u,o){var m=(o&&o.method)||"GET";if(m!=="GET")window.__req.push(m+" "+String(u).replace(/^https?:\/\/[^/]+/,"").slice(0,60));return f0.apply(this,arguments)}}'
STATE='eval (function(){var b=document.querySelector("#agtSendBtn"),m=document.querySelector("#agtMask");return "STATE 发送钮禁="+(b&&b.disabled)+" 写请求="+JSON.stringify(window.__req.filter(function(x){return /agent/.test(x)}))+" 设置弹窗="+!!(m&&m.classList.contains("on"))+" 芯片="+JSON.stringify((document.querySelector("#scpChips")||{}).innerText||"")+" 正文="+JSON.stringify(document.querySelector("#agtIn").innerText.trim())})()'
fail=0
for LAYOUT in side float; do
  echo "== $LAYOUT"
  LOG=$(env -u HTTPS_PROXY -u HTTP_PROXY -u https_proxy -u http_proxy -u ALL_PROXY -u all_proxy timeout 240 node scripts/shoot.ts "$BASE/canvas?film=$FILM" "$OUT/$LAYOUT-end.png" --cookie "pop_sid=$SID" --w 1600 --h 1000 --pre "$PRE" \
    --step "eval (function(){localStorage.setItem('popxtv.agentLayout','$LAYOUT');localStorage.setItem('popxtv.agt.setup','1');localStorage.removeItem('popxtv.agt.setup:'+me.sub);location.reload();return 'reload'})()" \
    --step 'wait 8000' \
    --step 'eval (function(){var w=document.querySelector("#welcome");if(w)w.remove();var b=[...document.querySelectorAll("button")].find(e=>(e.textContent||"").trim()==="Agent");if(b)b.click();return "layout="+agtLayout})()' --step 'wait 1500' \
    --step 'tap #scpModeBtn' --step 'wait 400' \
    --step 'hover js:[...document.querySelectorAll("#scpMode > *")].find(b=>/剧本/.test(b.textContent))' --step 'wait 300' \
    --step 'tap js:[...document.querySelectorAll("#scpMode .scp-mi")].find(b=>b.textContent.trim()==="原创剧本")' --step 'wait 1200' \
    --step 'tap js:document.querySelector("[data-scp-chip=preset]")' --step 'wait 1500' \
    --step 'tap js:document.querySelector("#scpd [data-scp-ok]")' --step 'wait 1200' \
    --step "shot $OUT/$LAYOUT-1-confirmed.png" \
    --step "$STATE" \
    --step 'tap #agtSendBtn' --step 'wait 600' \
    --step 'key Enter' --step 'wait 800' \
    --step "$STATE" \
    --step 'tap #agtIn' --step 'type 写一个雨夜重逢的故事' --step 'wait 400' \
    --step "$STATE" \
    --step 'tap #agtSendBtn' --step 'wait 900' \
    --step "shot $OUT/$LAYOUT-2-first-send.png" \
    --step "$STATE" \
    --step 'eval (function(){var t=document.querySelector("#agtMask .a-dt");return "DLG 标题="+JSON.stringify(t&&t.firstChild.textContent)})()' \
    --step 'tap #agtDlgNo' --step 'wait 600' \
    --step "$STATE" \
    --step "eval 'KEY='+localStorage.getItem('popxtv.agt.setup:'+me.sub)" 2>&1 | grep -E "step →" || true)
  echo "$LOG" | sed 's/^/  /'
  S=$(echo "$LOG" | grep 'STATE' || true)
  # 第 1、2 次：确认完、点发送 + 回车之后 —— 钮禁着、没发、不弹窗、芯片挂着
  echo "$S" | sed -n 1p | grep -q '发送钮禁=true 写请求=\[\] 设置弹窗=false 芯片="剧本设定' || { echo "  ✗ 确认之后发送钮没禁 / 已经发了"; fail=1; }
  echo "$S" | sed -n 2p | grep -q '发送钮禁=true 写请求=\[\] 设置弹窗=false' || { echo "  ✗ 空着点发送 / 回车发出去了"; fail=1; }
  # 第 3 次：写了一句，钮亮
  echo "$S" | sed -n 3p | grep -q '发送钮禁=false' || { echo "  ✗ 写了一句发送钮还禁着"; fail=1; }
  # 第 4 次：第一次发弹「确认 Agent 设置」，还没发出去（老的不带账号的键不挡）
  echo "$S" | sed -n 4p | grep -q '写请求=\[\] 设置弹窗=true' || { echo "  ✗ 第一次发没弹设置窗"; fail=1; }
  echo "$LOG" | grep -q 'DLG 标题="确认 Agent 设置"' || { echo "  ✗ 弹窗标题不对"; fail=1; }
  # 第 5 次：取消 = 不发、草稿和芯片原样在；不记「确认过」
  echo "$S" | sed -n 5p | grep -q '写请求=\[\] 设置弹窗=false 芯片="剧本设定[^"]*" 正文="写一个雨夜重逢的故事"' || { echo "  ✗ 取消后草稿没留住 / 发出去了"; fail=1; }
  echo "$LOG" | grep -q 'KEY=null' || { echo "  ✗ 取消也记成确认过了"; fail=1; }
done
[ $fail = 0 ] && echo "✓ 剧本设定器确认：停靠 / 浮窗都停在对话上等写一句，第一次发先弹设置" || { echo "✗ 有没过的"; exit 1; }
