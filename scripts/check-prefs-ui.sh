#!/usr/bin/env bash
# 「偏好」弹窗的浏览器回归（2026-10-09）：停靠 / 浮窗两种形态，各用**真实点击**（shoot.ts 的 tap）把五行挑一遍、
# 下拉开着时强制重画一次、点完成，再从接口读回来。
#
# 为什么要有它：第一版只拿 eval 里的 .click() 点过、只测了停靠态 —— 浮窗态的抽屉带 backdrop-filter，
# 下拉面板的坐标整个偏到屏幕外（x 2532），用户点开什么都选不了，而 .click() 不经过命中、照样「选上了」。
# 所以这里点下拉一律 tap；每一步把面板在不在屏幕内打出来。
#
# 只打本机预演（快照 + 起服务，见 CLAUDE.md），会把这个账号的偏好写一遍、最后清回默认。
#   scripts/check-prefs-ui.sh <基址 http://127.0.0.1:PORT> <pop_sid> <filmId>
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="$1"; SID="$2"; FILM="$3"
case "$BASE" in http://127.0.0.1:*) ;; *) echo "只许打本机预演"; exit 2;; esac
OUT=.cache/prefs-ui
mkdir -p "$OUT"
fail=0
for LAYOUT in side float; do
  echo "== $LAYOUT"
  LOG=$(env -u HTTPS_PROXY -u HTTP_PROXY -u https_proxy -u http_proxy -u ALL_PROXY -u all_proxy timeout 240 node scripts/shoot.ts "$BASE/canvas?film=$FILM" "$OUT/$LAYOUT-end.png" --cookie "pop_sid=$SID" --w 1600 --h 1000 \
    --step "eval (function(){localStorage.setItem('popxtv.agentLayout','$LAYOUT');localStorage.setItem('popxtv.agt.setup:'+me.sub,'1');location.reload();return 'reload'})()" \
    --step 'wait 8000' \
    --step 'eval (function(){var w=document.querySelector("#welcome");if(w)w.classList.remove("on");var b=[...document.querySelectorAll("button")].find(e=>(e.textContent||"").trim()==="Agent");if(b)b.click();return "layout="+agtLayout})()' --step 'wait 1500' \
    --step 'tap #agtPrefBtn' --step 'wait 800' \
    --step 'tap #agtPf_agent' --step 'wait 900' \
    --step 'eval (function(){var m=document.querySelector("#agtPfMenu").getBoundingClientRect();window.__o=[...document.querySelectorAll("#agtPfMenu button")].filter(x=>!x.disabled)[1];return "INVIEW="+(m.width>0&&m.left>=0&&m.right<=innerWidth&&m.bottom<=innerHeight)+" 助手挑 "+window.__o.textContent})()' \
    --step 'tap js:window.__o' --step 'wait 700' \
    --step 'tap #agtPf_video' --step 'wait 900' \
    --step 'eval (function(){agtDraw();var m=document.querySelector("#agtPfMenu");return "REDRAW_OPEN="+m.classList.contains("on")})()' --step 'wait 600' \
    --step 'eval (function(){var m=document.querySelector("#agtPfMenu"),r=m.getBoundingClientRect();window.__o=[...m.querySelectorAll("button")].filter(x=>!x.disabled)[1];window.__o.scrollIntoView({block:"nearest"});return "INVIEW="+(r.width>0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight)+" 视频挑 "+window.__o.textContent})()' \
    --step 'tap js:window.__o' --step 'wait 700' \
    --step 'tap #agtPfAuto' --step 'wait 400' \
    --step "shot $OUT/$LAYOUT-filled.png" \
    --step 'eval (function(){return "SHOWN="+[...document.querySelectorAll("#agtPrefMask .a-pf-sel span")].map(x=>x.textContent).join("|")})()' \
    --step 'tap #agtPfOk' --step 'wait 1500' \
    --step 'eval (function(){return "CLOSED="+!document.querySelector("#agtPrefMask")})()' 2>&1 | grep -E "step →" || true)
  echo "$LOG" | sed 's/^/  /'
  SAVED=$(curl -s -b "pop_sid=$SID" "$BASE/api/agent/prefs")
  echo "  存下：$SAVED"
  echo "$LOG" | grep -q "INVIEW=false" && { echo "  ✗ 面板在屏幕外"; fail=1; }
  echo "$LOG" | grep -q "REDRAW_OPEN=true" || { echo "  ✗ 重画后下拉没了"; fail=1; }
  echo "$LOG" | grep -q "CLOSED=true" || { echo "  ✗ 完成后弹窗没关"; fail=1; }
  echo "$SAVED" | grep -q '"agent":"[^"]' && echo "$SAVED" | grep -q '"video":"[^"]' && echo "$SAVED" | grep -q '"auto":false' \
    || { echo "  ✗ 接口读回来不对"; fail=1; }
  curl -s -b "pop_sid=$SID" -X PUT -H 'content-type: application/json' \
    -d '{"agent":"","image":"","video":"","resolution":"","auto":true}' "$BASE/api/agent/prefs" >/dev/null
done
[ $fail = 0 ] && echo "✓ 偏好弹窗：停靠 / 浮窗都能真点选、重画不丢、存得进去" || { echo "✗ 有没过的"; exit 1; }
