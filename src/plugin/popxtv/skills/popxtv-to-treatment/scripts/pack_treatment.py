#!/usr/bin/env python3
"""导演提案素材包的体检 + 打包。只用 Python 3 标准库。

用法：
  python3 pack_treatment.py <treatment 目录>                  体检，全过就在它旁边写 treatment.zip
  python3 pack_treatment.py <treatment 目录> --check          只体检，不打包
  python3 pack_treatment.py <treatment 目录> --out <zip 路径>  指定 ZIP 写到哪

体检内容：
  错误（有一条就不打包，退出码 1）
    - index.html 不存在
    - 引用的相对路径文件不存在，或用 ../ 跳出了 treatment 目录
    - 本机绝对路径、file://、javascript: 链接
    - 带签名参数的媒体链接（PopxTV 的 mg= / me= / ms=，或常见的 Signature / X-Amz-* / token=）
    - <video> / <audio> 带 autoplay
    - 骨架里的「〔替换」占位文字没换完
  提醒（不拦）
    - http(s) 在线依赖
    - <video> 没有 poster 或 playsinline
    - assets/ 里有文件没被引用
    - 单个文件超过 80 MB
ZIP 的根目录直接是 index.html 和 assets/（不套 treatment/ 这一层）。写完会解压到临时目录再查一遍。
"""
import argparse
import os
import re
import sys
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

URL_ATTRS = {"src", "href", "poster", "data-src", "data-origin"}
SIGNED = re.compile(r"[?&](mg|me|ms|signature|x-amz-signature|x-amz-credential|token|access_token|expires)=", re.I)
ABS_LOCAL = re.compile(r"^(?:/|[a-zA-Z]:[\\/]|\\\\)")
CSS_URL = re.compile(r"url\(\s*(['\"]?)(.*?)\1\s*\)", re.I)
PLACEHOLDER = "〔替换"
BIG = 80 * 1024 * 1024


class Collector(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.refs = []          # (来源描述, 值)
        self.styles = []        # <style> 里的文字
        self.media = []         # (标签, 属性字典)
        self.slides = 0
        self._in_style = False

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag in ("video", "audio"):
            self.media.append((tag, a))
        if tag == "section" and "slide" in a.get("class", "").split():
            self.slides += 1
        if tag == "style":
            self._in_style = True
        for k, v in a.items():
            if k in URL_ATTRS and v:
                self.refs.append((f"<{tag} {k}>", v))
            elif k == "srcset" and v:
                for part in v.split(","):
                    u = part.strip().split(" ")[0]
                    if u:
                        self.refs.append((f"<{tag} srcset>", u))
            elif k == "style" and v:
                for m in CSS_URL.finditer(v):
                    self.refs.append((f"<{tag} style>", m.group(2)))

    def handle_endtag(self, tag):
        if tag == "style":
            self._in_style = False

    def handle_data(self, data):
        if self._in_style:
            self.styles.append(data)


def strip_comments(text):
    return re.sub(r"<!--.*?-->", "", text, flags=re.S)


def check(root: Path):
    errors, warns, used = [], [], set()
    index = root / "index.html"
    if not index.is_file():
        return [f"找不到 {index}"], [], 0, used
    raw = index.read_text(encoding="utf-8", errors="replace")
    text = strip_comments(raw)
    p = Collector()
    p.feed(text)
    for css in p.styles:
        for m in CSS_URL.finditer(css):
            p.refs.append(("<style> url()", m.group(2)))

    root_real = root.resolve()
    for where, value in p.refs:
        v = value.strip()
        if not v or v.startswith("#") or v.startswith("data:") or v.startswith("mailto:"):
            continue
        low = v.lower()
        if low.startswith("javascript:"):
            errors.append(f"{where} 用了 javascript: 链接：{v[:80]}")
            continue
        if SIGNED.search(v):
            errors.append(f"{where} 像是带签名或令牌的临时链接，不能进交付：{v[:120]}")
            continue
        if low.startswith("file:"):
            errors.append(f"{where} 用了 file:// 本机路径：{v[:120]}")
            continue
        if low.startswith("http://") or low.startswith("https://") or low.startswith("//"):
            if where.endswith("data-origin>"):
                continue  # 加载失败时给人点的原始链接，不算加载依赖
            warns.append(f"{where} 依赖在线资源：{v[:120]}")
            continue
        if ABS_LOCAL.match(v):
            errors.append(f"{where} 用了本机绝对路径：{v[:120]}")
            continue
        rel = unquote(urlsplit(v).path)
        target = (root / rel).resolve()
        try:
            target.relative_to(root_real)
        except ValueError:
            errors.append(f"{where} 跳出了 treatment 目录：{v}")
            continue
        if not target.is_file():
            errors.append(f"{where} 指向的文件不存在：{rel}")
            continue
        used.add(target)

    for tag, a in p.media:
        name = a.get("src") or "(无 src)"
        if "autoplay" in a:
            errors.append(f"<{tag}> 带了 autoplay：{name}")
        if tag == "video":
            if not a.get("poster"):
                warns.append(f"<video> 没有 poster：{name}")
            if "playsinline" not in a:
                warns.append(f"<video> 没有 playsinline：{name}")

    if PLACEHOLDER in text:
        n = text.count(PLACEHOLDER)
        errors.append(f"还有 {n} 处骨架占位文字（「{PLACEHOLDER}…」）没换掉")

    # 包里其它文本文件也查签名链接和本机路径
    for f in root.rglob("*"):
        if not f.is_file():
            continue
        if f.stat().st_size > BIG:
            warns.append(f"文件很大（{f.stat().st_size // (1024 * 1024)} MB）：{f.relative_to(root)}")
        if f.suffix.lower() in (".html", ".htm", ".css", ".js", ".txt", ".md", ".json", ".svg"):
            body = f.read_text(encoding="utf-8", errors="replace")
            if f != index and SIGNED.search(body):
                errors.append(f"{f.relative_to(root)} 里有像签名链接的东西")
            for m in re.finditer(r"(?:/home/|/root/|/Users/|/tmp/|[A-Za-z]:\\Users\\)[^\s\"'<>)]*", body):
                errors.append(f"{f.relative_to(root)} 里出现本机路径：{m.group(0)[:100]}")
                break

    assets = root / "assets"
    if assets.is_dir():
        for f in assets.rglob("*"):
            if f.is_file() and not f.name.startswith(".") and f.resolve() not in used:
                warns.append(f"没被引用的文件（会白占包的体积）：{f.relative_to(root)}")
    return errors, warns, p.slides, used


def pack(root: Path, out: Path):
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for f in sorted(root.rglob("*")):
            rel = f.relative_to(root)
            if any(part.startswith(".") for part in rel.parts) or not f.is_file():
                continue
            # 已经压缩过的媒体不再压
            kind = zipfile.ZIP_STORED if f.suffix.lower() in (".mp4", ".webm", ".mov", ".mp3", ".m4a", ".ogg", ".jpg", ".jpeg", ".png", ".webp") else zipfile.ZIP_DEFLATED
            z.write(f, rel.as_posix(), compress_type=kind)


def verify_zip(out: Path):
    errors = []
    with zipfile.ZipFile(out) as z:
        names = z.namelist()
        if "index.html" not in names:
            errors.append("ZIP 根目录下没有 index.html（是不是多套了一层目录？）")
        bad = z.testzip()
        if bad:
            errors.append(f"ZIP 里这个文件损坏：{bad}")
        with tempfile.TemporaryDirectory() as tmp:
            z.extractall(tmp)
            e2, _, _, _ = check(Path(tmp))
            errors += [f"解压后复查：{e}" for e in e2]
    return errors, len(names)


def main():
    ap = argparse.ArgumentParser(description="导演提案素材包的体检和打包")
    ap.add_argument("dir", help="treatment 目录（里面有 index.html）")
    ap.add_argument("--check", action="store_true", help="只体检，不打包")
    ap.add_argument("--out", help="ZIP 写到哪，默认是 treatment 目录旁边的 treatment.zip")
    args = ap.parse_args()

    root = Path(args.dir).expanduser()
    errors, warns, slides, _ = check(root)
    for w in warns:
        print("提醒：" + w)
    for e in errors:
        print("错误：" + e)
    print(f"页数：{slides}")
    if errors:
        print(f"有 {len(errors)} 条错误，没有打包。")
        return 1
    if args.check:
        print("体检通过（--check，没有打包）。")
        return 0

    out = Path(args.out).expanduser() if args.out else root.resolve().parent / "treatment.zip"
    if out.resolve().is_relative_to(root.resolve()):
        print("错误：ZIP 不能写进 treatment 目录自己里面")
        return 1
    pack(root, out)
    zerr, n = verify_zip(out)
    for e in zerr:
        print("错误：" + e)
    if zerr:
        return 1
    print(f"已写 {out.resolve()}（{n} 个文件，{os.path.getsize(out) / (1024 * 1024):.1f} MB），解压复查通过。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
