#!/usr/bin/env bash
# 剧本创作 × 自由创作那道缝的界面回归（2026-10-09）：
# 停靠 / 浮窗两种形态，点得到的地方一律 tap 真点。每一项打一行 CHECK <项> <结果>，最后逐项判。
#
#   A 头部「新建对话」从剧本草稿回到自由创作
#   B 自由创作空态「挑个热门题材」→ 切原创并直接开剧本设定器
#   C 设定器确认后切去自由创作再切回原创，「剧本设定」芯片还在
#   D 原创模式敲 / 不弹斜杠菜单
#   E 空态「上传故事来改编」→ 切改编并直接弹选文件（拦住文件框的 click 计数，不真弹）
#   F 「+」传 txt 文档 → 芯片带工作区路径（句子里是「文件名」（文档 → uploads/…））
#   G 首发确认：只有「确认并发送」一颗，✕ 也算确认并照发（agtFire 换成桩，不真跑助手）
#   H 剧本模式里没发出去的半句，刷新之后模式和字都还在
#   I 双击剧本卡不开编辑器；剧本卡不能复制
#
# 只打本机预演（快照 + 起服务）。用法：scripts/check-collab-ui.sh <基址> <pop_sid> <filmId> <剧本节点 id>
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="$1"; SID="$2"; FILM="$3"; SPN="$4"
case "$BASE" in http://127.0.0.1:*) ;; *) echo "只许打本机预演"; exit 2;; esac
OUT=.cache/collab-ui
mkdir -p "$OUT"
PRE='if(!window.__fc){window.__fc=0;var oc=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==="file"){window.__fc++;window.__fcAccept=this.accept;return}return oc.call(this)}}'
MODE='eval (function(){var b=document.querySelector("#scpModeBtn");return "MODE "+(b?b.textContent.trim():"无")})()'
TOAST='eval (function(){var t=[...document.querySelectorAll("#toast .tst-tx")].map(function(e){return e.textContent.trim()}).filter(Boolean);return "TOAST "+JSON.stringify(t.slice(-3))})()'
fail=0
for LAYOUT in side float; do
  echo "== $LAYOUT"
  LOG=$(env -u HTTPS_PROXY -u HTTP_PROXY -u https_proxy -u http_proxy -u ALL_PROXY -u all_proxy timeout 300 node scripts/shoot.ts "$BASE/canvas?film=$FILM" "$OUT/$LAYOUT-end.png" --cookie "pop_sid=$SID" --w 1600 --h 1000 --pre "$PRE" \
    --step "eval (function(){localStorage.setItem('popxtv.agentLayout','$LAYOUT');localStorage.setItem('popxtv.agt.setup:'+me.sub,'1');location.reload();return 'reload'})()" \
    --step 'wait 8000' \
    --step 'eval (function(){var w=document.querySelector("#welcome");if(w)w.remove();var b=[...document.querySelectorAll("button")].find(e=>(e.textContent||"").trim()==="Agent");if(b&&!document.querySelector("#agtIn"))b.click();return "开 Agent"})()' --step 'wait 1500' \
    --step 'tap #agtNew' --step 'wait 800' \
    --step 'tap #scpModeBtn' --step 'wait 400' \
    --step 'hover js:[...document.querySelectorAll("#scpMode > *")].find(b=>/剧本/.test(b.textContent))' --step 'wait 300' \
    --step 'tap js:[...document.querySelectorAll("#scpMode .scp-mi")].find(b=>b.textContent.trim()==="原创剧本")' --step 'wait 800' \
    --step "$MODE" \
    --step 'tap #agtNew' --step 'wait 800' \
    --step 'eval (function(){var b=document.querySelector("#scpModeBtn");return "CHECK A "+(b&&/自由创作/.test(b.textContent)?"ok":"bad:"+(b&&b.textContent.trim()))})()' \
    --step 'tap [data-scp-entry=create]' --step 'wait 1800' \
    --step "shot $OUT/$LAYOUT-B.png" \
    --step 'eval (function(){var b=document.querySelector("#scpModeBtn");return "CHECK B "+(document.querySelector("#scpd")&&/原创/.test(b.textContent)?"ok":"bad:设定器="+!!document.querySelector("#scpd")+" 模式="+(b&&b.textContent.trim()))})()' \
    --step 'tap js:document.querySelector("#scpd [data-scp-ok]")' --step 'wait 1200' \
    --step 'tap #scpModeBtn' --step 'wait 400' \
    --step 'tap js:[...document.querySelectorAll("#scpMode > *")].find(b=>/自由创作/.test(b.textContent))' --step 'wait 800' \
    --step 'tap #scpModeBtn' --step 'wait 400' \
    --step 'hover js:[...document.querySelectorAll("#scpMode > *")].find(b=>/剧本/.test(b.textContent))' --step 'wait 300' \
    --step 'tap js:[...document.querySelectorAll("#scpMode .scp-mi")].find(b=>b.textContent.trim()==="原创剧本")' --step 'wait 800' \
    --step 'eval (function(){var c=document.querySelector("#scpChips");var t=c?c.innerText:"";return "CHECK C "+(/剧本设定：/.test(t)?"ok":"bad:"+JSON.stringify(t))})()' \
    --step 'tap #agtIn' --step 'type /' --step 'wait 700' \
    --step 'eval (function(){var s=document.querySelector("#agtSlash");return "CHECK D "+(s&&s.classList.contains("on")?"bad:斜杠菜单开了":"ok")})()' \
    --step 'key Backspace' \
    --step 'tap #agtNew' --step 'wait 800' \
    --step 'eval (window.__fc0=window.__fc,"记文件框次数 "+window.__fc)' \
    --step 'tap [data-scp-entry=adapt]' --step 'wait 1500' \
    --step 'eval (function(){var b=document.querySelector("#scpModeBtn");return "CHECK E "+(window.__fc>window.__fc0&&/改编/.test(b.textContent)&&/docx/.test(window.__fcAccept||"")?"ok":"bad:文件框="+(window.__fc-window.__fc0)+" 模式="+b.textContent.trim())})()' \
    --step 'tap #agtNew' --step 'wait 800' \
    --step 'eval (agtPasteOne(new File(["剧情：退休邮递员老秦给拆迁的空楼送信，最后一封信寄给他自己。"],"老秦送信.txt",{type:"text/plain"})),"传文档")' --step 'wait 4000' \
    --step 'eval (function(){var t=[...document.querySelectorAll("#agtIn .a-tag")].map(function(e){return e.dataset.tok||""});return "CHECK F "+(t.some(function(x){return /（文档 → uploads\/[^）]+\.txt）/.test(x)})?"ok":"bad:"+JSON.stringify(t))})()' \
    --step 'eval (function(){agtSetVal("");localStorage.removeItem("popxtv.agt.setup:"+me.sub);window.__fired=null;window.agtFire=function(t){window.__fired=t;return Promise.resolve()};return "首发闸复位"})()' \
    --step 'tap #agtIn' --step 'type 这是首发那一句' --step 'wait 400' \
    --step 'tap #agtSendBtn' --step 'wait 900' \
    --step "shot $OUT/$LAYOUT-G.png" \
    --step 'eval (function(){var m=document.querySelector("#agtMask");return "G1 弹窗="+!!(m&&m.classList.contains("on"))+" 取消钮="+!!document.querySelector("#agtDlgNo")})()' \
    --step 'tap #agtDlgX' --step 'wait 900' \
    --step 'eval (function(){var m=document.querySelector("#agtMask");var ok=!(m&&m.classList.contains("on"))&&window.__fired==="这是首发那一句"&&localStorage.getItem("popxtv.agt.setup:"+me.sub)==="1";return "CHECK G "+(ok?"ok":"bad:fired="+JSON.stringify(window.__fired)+" key="+localStorage.getItem("popxtv.agt.setup:"+me.sub))})()' \
    --step 'tap #agtNew' --step 'wait 800' \
    --step 'tap #scpModeBtn' --step 'wait 400' \
    --step 'hover js:[...document.querySelectorAll("#scpMode > *")].find(b=>/剧本/.test(b.textContent))' --step 'wait 300' \
    --step 'tap js:[...document.querySelectorAll("#scpMode .scp-mi")].find(b=>b.textContent.trim()==="原创剧本")' --step 'wait 800' \
    --step 'tap #agtIn' --step 'type 半句剧本想法' --step 'wait 500' \
    --step 'eval (agtSaveRefresh(),location.reload(),"刷新")' --step 'wait 8000' \
    --step 'eval (function(){var w=document.querySelector("#welcome");if(w)w.remove();var b=[...document.querySelectorAll("button")].find(e=>(e.textContent||"").trim()==="Agent");if(b&&!document.querySelector("#agtIn"))b.click();return "开 Agent"})()' --step 'wait 2000' \
    --step 'eval (function(){var b=document.querySelector("#scpModeBtn");var v=agtVal();return "CHECK H "+(/原创/.test(b.textContent)&&/半句剧本想法/.test(v)?"ok":"bad:模式="+b.textContent.trim()+" 字="+JSON.stringify(v))})()' \
    --step "eval (agtSetVal(''),fitNode('$SPN'),'看剧本卡')" --step 'wait 1500' \
    --step "dbltap js:(function(){var r=document.querySelector('.node[data-id=\"$SPN\"]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()" --step 'wait 1500' \
    --step "eval (function(){selN.clear();selN.add('$SPN');copySel();return 'I1 编辑器='+!!document.querySelector('#scpe')})()" --step 'wait 300' \
    --step "$TOAST" \
    --step "shot $OUT/$LAYOUT-I.png" 2>&1 | grep -E "step →" || true)
  echo "$LOG" | sed 's/^/  /'
  for k in A B C D E F G H; do echo "$LOG" | grep -q "CHECK $k ok" || { echo "  ✗ $k"; fail=1; }; done
  echo "$LOG" | grep -q 'I1 编辑器=false' || { echo "  ✗ I 双击开了编辑器"; fail=1; }
  echo "$LOG" | grep -q '剧本卡不能复制' || { echo "  ✗ I 剧本卡复制没拦"; fail=1; }
done
[ $fail = 0 ] && echo "✓ 剧本 × 自由创作那批界面：停靠 / 浮窗 A–I 全过" || { echo "✗ 有没过的"; exit 1; }
