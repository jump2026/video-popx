"""
交付前自查：剧本.txt 能不能被 PopX 故事改编顺利读进去，篇幅和硬上限有没有超。只用 Python 标准库。

    python3 scripts/check.py 剧本.txt --episodes 20 --seconds 120 [--looks 外形表.txt]

✗ 是硬错：编码、集头、集号不对，PopX 会读不进去或切错集，改完再交。
⚠ 是没照 skill 写（场头格式、篇幅、人数、句长、旁白），PopX 照样读得进去，但片子容易拍不好，尽量改。
有 ✗ 时退出码 1。
"""
import argparse
import re
import sys

# PopX 认集头的规则（和它服务端切章用的是同一条）
CHAPTER_RE = re.compile(r"^\s*(?:第\s*[0-9零一二三四五六七八九十百千两]+\s*[章回节卷部篇集幕]|chapter\s+\d+|卷[一二三四五六七八九十]+)(?:[\s　:：、.．-].*)?$", re.I)
EPISODE_RE = re.compile(r"^第\s*([0-9]+|[零一二三四五六七八九十百两]+)\s*集(?:[\s　:：].*)?$")
SCENE_RE = re.compile(r"^(\d+)-(\d+)｜(\S.*?) (\S+) / (内|外|内外)$")
LINE_RE = re.compile(r"^([^△【\s：:（(][^：:（(]{0,15}?)\s*(?:[（(]([^）)]*)[）)])?[：:](.+)$")
BANNED = re.compile(r"镜头|特写|近景|中景|远景|全景|俯拍|仰拍|推镜|拉镜|摇镜|运镜|机位|BGM|背景音乐|配乐|旁白|闪回|闪前")
# 画出来不是真人的那 6 个画风（PopX 剧本设定器的选项名）
DRAWN = ["三渲二动漫", "3D 奇幻动画", "东方玄幻 3D", "唯美国风 3D", "经典国产美术", "国风壁画"]
CN = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def cn_int(s: str) -> int:
    if s.isdigit():
        return int(s)
    n, cur = 0, 0
    for ch in s:
        if ch in CN:
            cur = CN[ch]
        elif ch == "十":
            n += (cur or 1) * 10
            cur = 0
        elif ch == "百":
            n += (cur or 1) * 100
            cur = 0
    return n + cur


ap = argparse.ArgumentParser()
ap.add_argument("script")
ap.add_argument("--episodes", type=int)
ap.add_argument("--seconds", type=int)
ap.add_argument("--looks")
a = ap.parse_args()

hard, soft = [], []
try:
    text = open(a.script, "rb").read().decode("utf-8-sig")
except FileNotFoundError:
    print(f"✗ 找不到 {a.script}：先把剧本写进这个文件再查")
    sys.exit(1)
except UnicodeDecodeError:
    print("✗ 不是 UTF-8 编码，另存为 UTF-8 再交")
    sys.exit(1)
lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")

# ---- 集头
heads = [(i, l.strip()) for i, l in enumerate(lines) if l.strip() and len(l.strip()) <= 40 and CHAPTER_RE.match(l)]
eps = [(i, t) for i, t in heads if EPISODE_RE.match(t)]
for i, t in heads:
    if not EPISODE_RE.match(t):
        hard.append(f"第 {i + 1} 行「{t}」会被 PopX 当成新的一集：场次、小节别用「第N幕 / 第N节 / 第N章」开头")
first = next((l.strip() for l in lines if l.strip()), "")
if not EPISODE_RE.match(first):
    hard.append(f"第一行必须是第 1 集的集头（如「第1集 标题」），现在是「{first[:30]}」")
nums = [cn_int(EPISODE_RE.match(t).group(1)) for _, t in eps]
if nums != list(range(1, len(nums) + 1)):
    hard.append(f"集号要从 1 连续往下排，现在是 {nums[:12]}{'…' if len(nums) > 12 else ''}")
if a.episodes and len(eps) != a.episodes:
    hard.append(f"要 {a.episodes} 集，认出来的集头是 {len(eps)} 个")
if not eps:
    hard.append("一个集头都没认出来：写成独占一行的「第1集 标题」")

# ---- 逐集
bounds = [i for i, _ in eps] + [len(lines)]
looks_names = set()
for k in range(len(eps)):
    n = k + 1
    body = lines[bounds[k] + 1:bounds[k + 1]]
    scenes, cast, said, total = 0, set(), 0, 0
    speakers_in_scene, last_speaker, run = set(), None, 0
    has_cast_line = True
    for j, raw in enumerate(body):
        l = raw.strip()
        ln = bounds[k] + 2 + j
        if not l:
            continue
        total += len(re.sub(r"\s", "", l))
        if re.match(r"^\d+-\d+", l):
            m = SCENE_RE.match(l)
            if not m:
                soft.append(f"第 {ln} 行场头格式不对：「{l[:40]}」，要写成「{n}-1｜地点 时段 / 内或外」")
            elif int(m.group(1)) != n:
                soft.append(f"第 {ln} 行场号 {m.group(1)}-{m.group(2)} 不属于第 {n} 集")
            if scenes and not has_cast_line:
                soft.append(f"第 {n} 集第 {scenes} 场缺「出场人物：」一行")
            if len(speakers_in_scene) > 3:
                soft.append(f"第 {n} 集第 {scenes} 场开口的有 {len(speakers_in_scene)} 人（{'、'.join(sorted(speakers_in_scene))}），上限 3")
            scenes += 1
            speakers_in_scene, last_speaker, run, has_cast_line = set(), None, 0, False
            continue
        if l.startswith("出场人物"):
            has_cast_line = True
            cast |= {x.strip() for x in re.split(r"[、，,]", l.split("：", 1)[-1]) if x.strip()}
            continue
        if l.startswith("△"):
            if BANNED.search(l):
                soft.append(f"第 {ln} 行动作里有「{BANNED.search(l).group(0)}」：不写镜头、配乐、旁白、闪回")
            continue
        m = LINE_RE.match(l)
        if m and not l.startswith("【"):
            who, words = m.group(1).strip(), m.group(3).strip()
            if who == "旁白" or BANNED.search(who):
                soft.append(f"第 {ln} 行用了旁白：心里话让旁人问出来，或写成「角色（心中默念）：…」")
            said += len(re.sub(r"[\s“”\"'「」]", "", words))
            if len(words) > 25:
                soft.append(f"第 {ln} 行台词 {len(words)} 字，单句 ≤25 字：{words[:20]}…")
            speakers_in_scene.add(who)
            run = run + 1 if who == last_speaker else 1
            last_speaker = who
            if run == 3:
                soft.append(f"第 {ln} 行「{who}」连说第 3 句，中间要有人接")
    if scenes and not has_cast_line:
        soft.append(f"第 {n} 集最后一场缺「出场人物：」一行")
    if len(speakers_in_scene) > 3:
        soft.append(f"第 {n} 集最后一场开口的有 {len(speakers_in_scene)} 人，上限 3")
    if not scenes:
        soft.append(f"第 {n} 集没有场头（「{n}-1｜地点 时段 / 内或外」）")
    if len(cast) > 5:
        soft.append(f"第 {n} 集出场 {len(cast)} 人（{'、'.join(sorted(cast))}），上限 4–5")
    if a.seconds:
        lo, hi, cap = a.seconds * 5, round(a.seconds / 60 * 400), round(a.seconds * 2.5)
        if said > cap:
            soft.append(f"第 {n} 集台词 {said} 字，{a.seconds} 秒一集台词上限约 {cap} 字，片子会超时长")
        if total > hi * 1.25 or total < lo * 0.6:
            soft.append(f"第 {n} 集正文 {total} 字，{a.seconds} 秒一集参考 {lo}–{hi} 字")
    print(f"  第 {n} 集：{scenes} 场，出场 {len(cast)} 人，台词 {said} 字，正文 {total} 字")

# ---- 外形表
if a.looks:
    try:
        lk = open(a.looks, "rb").read().decode("utf-8-sig")
    except (FileNotFoundError, UnicodeDecodeError):
        print(f"✗ 外形表 {a.looks} 读不出来：文件不在，或者不是 UTF-8")
        sys.exit(1)
    style = re.search(r"画风\s*[：:]\s*(.+)", lk)
    if not style:
        soft.append("外形表缺「画风」一行")
    elif not any(x in style.group(1) for x in DRAWN):
        soft.append(f"画风「{style.group(1).strip()[:20]}」是真人实拍风：人物参考图可能被视频模型当成真人拒掉，没点名要写实就换成 {'、'.join(DRAWN)} 之一")
    if "人物外形" not in lk:
        soft.append("外形表缺「人物外形」那段（上传时要贴进第一句话）")
    for m in re.finditer(r"^-\s*([^：:\s]+)\s*[：:]", lk, re.M):
        if m.group(1) not in text:
            soft.append(f"外形表里的「{m.group(1)}」在剧本里找不到同名的人、场景或道具，名字要一字不差")

for x in hard:
    print("✗ " + x)
for x in soft:
    print("⚠ " + x)
print(f"\n{len(eps)} 集；✗ {len(hard)} 处，⚠ {len(soft)} 处" + ("" if hard else "，PopX 能读进去"))
sys.exit(1 if hard else 0)
