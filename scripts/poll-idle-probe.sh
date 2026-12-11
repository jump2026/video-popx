#!/usr/bin/env bash
# 验「页面切到后台就不再轮询、切回来立刻补一次」。
#
# 数的是**真实发出的 fetch 次数**，不是读某个变量 —— 那个闸是 loadOnce 末尾的一句 return，
# 从外面读不到状态，只能靠「还发不发请求」判。
#
# **地址必须带 `?film=`。** 第一版打的是 `/`，那是首页（`server.ts:1503` 的 HOME_PAGE），
# 里面根本没有 loadOnce，于是三段全数出 0 —— 看着像「后台不轮」成立了，
# 其实是**这条命令没在测那个页面**。跟 CLAUDE.md 里 `grep` 少个 -F 那条坑同一族：
# 空结果长得像好消息。所以①那一段必须 >0，它是「探针指对了地方」的自证。
#
# ②那一段**不是期望 0**。闸写在 loadOnce 的**末尾**，所以翻到后台那一刻
# 已经排出去的那一棒照旧会落地跑完（一棒≈3 个请求），跑完才不再排下一棒。
# 后台段取 65 秒（>3×20 秒）就是为了把这个读法和「闸压根没生效」分开：
# 有效 = 恰好一棒，无效 = 三棒。取 45 秒时两种解释都能塞进「3」，分不开。
#
# 会话 id 和影片 id 从快照库里取，**都不打印**（popxtv.db 里那列是活着的凭据）。
# 用法：scripts/poll-idle-probe.sh <预演端口>
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${1:-8941}"
DATA="${DATA_DIR:-/tmp/mtpoll}"

# 取一对「没过期的会话 + 这个人自己的影片」。挑影片最多那个人，
# 顺带绕开 loadOnce 里 `if (!films.length) return` 那条不排 timer 的分支。
read -r SID FID <<<"$(node -e '
const {DatabaseSync}=require("node:sqlite")
const db=new DatabaseSync(process.argv[1]+"/popxtv.db",{readOnly:true})
const r=db.prepare(`SELECT s.id sid, (SELECT f.id FROM films f WHERE f.ownerSub=s.sub ORDER BY f.updatedAt DESC LIMIT 1) fid
  FROM sessions s WHERE s.expiresAt > ?
  ORDER BY (SELECT COUNT(*) FROM films f WHERE f.ownerSub=s.sub) DESC, s.createdAt DESC LIMIT 1`).get(Date.now())
process.stdout.write(r && r.fid ? r.sid+" "+r.fid : "")
' "$DATA")"
[ -n "${SID:-}" ] && [ -n "${FID:-}" ] || { echo "快照库里没有「活会话 + 有影片」的组合，先去线上登录并建一部片再快照"; exit 1; }

node scripts/shoot.ts "http://127.0.0.1:$PORT/?film=$FID" /tmp/poll-probe.png \
  --cookie "pop_sid=$SID" --wait 4000 \
  --step 'eval (()=>{window.__n=0;const f=window.fetch;window.fetch=function(){window.__n++;return f.apply(this,arguments)};return "已挂计数器"})()' \
  --step 'wait 25000' \
  --step 'eval "① 前台 25 秒发了 "+window.__n+" 个请求（期望 >0，证明本来在轮）"' \
  --step 'eval (()=>{Object.defineProperty(document,"hidden",{configurable:true,get:()=>true});document.dispatchEvent(new Event("visibilitychange"));window.__n=0;return "已伪装成后台"})()' \
  --step 'wait 65000' \
  --step 'eval "② 后台 65 秒发了 "+window.__n+" 个请求（期望恰好一棒≈3；闸没生效会是三棒≈9）"' \
  --step 'eval (()=>{Object.defineProperty(document,"hidden",{configurable:true,get:()=>false});window.__n=0;document.dispatchEvent(new Event("visibilitychange"));return "已切回前台"})()' \
  --step 'wait 3000' \
  --step 'eval "③ 切回前台 3 秒内发了 "+window.__n+" 个请求（期望 >0，说明欠的那一棒补上了）"'
