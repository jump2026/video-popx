#!/usr/bin/env bash
# 剧本设定器预览球（水面着色器那层）的三张定帧：单球静止 / 融合两球 / 拆开后换题材。
# 用「减少动效」把漂浮、尾巴、交叉溶解都停掉，新旧两版拍到的是同一个状态，才能拿 ssim 比。
# 只截着色器那块画布（582×428），存成 01-still / 02-fusion / 03-switched.png。
#
# 用法：scripts/water-frames.sh <基址> <pop_sid> <filmId> <输出目录>
#   两版比：ffmpeg -i old/01-still.png -i new/01-still.png -lavfi ssim -f null -
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="$1"; SID="$2"; FILM="$3"; OUT="$4"
mkdir -p "$OUT"

# --webgl：无头浏览器默认关 GPU，不加这个着色器那层根本起不来，拍到的是 CSS 降级层（ready= 那一格会是 undefined / false）。
# --reduced-motion：漂浮、尾巴、交叉溶解都停在终态。
RECT='(function(){var c=document.querySelector("#scpWcv");if(!c)return "无画布";var r=c.getBoundingClientRect();return "RECT "+Math.round(r.left)+" "+Math.round(r.top)+" "+Math.round(r.width)+" "+Math.round(r.height)+" ready="+c.dataset.ready})()'

SHOOT_PORT=${SHOOT_PORT:-9574} node scripts/shoot.ts "$BASE/canvas?film=$FILM" "$OUT/full-last.png" --cookie "pop_sid=$SID" --proxy '' --w 1600 --h 1000 --wait 2500 \
  --webgl --reduced-motion \
  --step 'eval (function(){var w=document.querySelector("#welcome");if(w)w.classList.remove("on");localStorage.setItem("popxtv.agt.setup:"+me.sub,"1");agtToggle();return "开 Agent"})()' \
  --step 'wait 2500' \
  --step 'eval (scpDlgOpen(null), "开设定器")' \
  --step 'wait 3000' \
  --step "eval $RECT" \
  --step "shot $OUT/full-01.png" \
  --step "eval $RECT" \
  --step 'eval (function(){var b=document.querySelector("#scpd [data-scp-fu=add]");if(!b)return "没有融合钮";b.click();return "融合"})()' \
  --step 'wait 3000' \
  --step "shot $OUT/full-02.png" \
  --step 'eval (function(){var b=document.querySelector("#scpd [data-scp-fu=rm]");if(b)b.click();return "拆开"})()' \
  --step 'wait 1500' \
  --step 'eval (function(){var w=[].slice.call(document.querySelectorAll("#scpWl .scp-g"));var i=w.findIndex(function(b){return b.classList.contains("on")});var t=w[(i+2)%w.length];t.click();return "换到 "+t.textContent.trim()})()' \
  --step 'wait 3000' \
  --step "shot $OUT/full-03.png" > "$OUT/drive.log" 2>&1 || true

read -r X Y W H < <(grep -o 'RECT [0-9-]* [0-9-]* [0-9]* [0-9]*' "$OUT/drive.log" | head -1 | cut -d' ' -f2-)
for k in 01 02 03; do
  name=$([ $k = 01 ] && echo still || ([ $k = 02 ] && echo fusion || echo switched))
  ffmpeg -loglevel error -y -i "$OUT/full-$k.png" -vf "crop=$W:$H:$X:$Y" "$OUT/$k-$name.png"
done
grep 'step →' "$OUT/drive.log" | grep -v '📷'
echo "画布 ${W}×${H} @ ${X},${Y} → $OUT"
