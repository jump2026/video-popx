"""
把 manju-script/ 这个 skill 打成 dist/manju-script.zip，并当场验一遍（2026-10-10）。

    python3 -I scripts/pack-manju-script.py

为什么用 Python 的 zipfile：机器上没有 zip 命令，src/zip.ts 是给下载接口流式只存不压用的；
zipfile 写出来的是最普通的 deflate 包，Windows 资源管理器、macOS 归档实用工具、unzip、7-Zip 都认。

包里只有一个顶层目录 manju-script/：解压到 Claude Code 的 ~/.claude/skills/ 或 Codex 的 ~/.agents/skills/
就是装好了；claude.ai 上传 skill 也要求压缩包里是这一个文件夹。文件名全是 ASCII（中文名在 Windows 上解压会乱码），
不带隐藏文件，时间戳固定（同样的内容打出来字节一样）。
"""
import hashlib
import pathlib
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "manju-script"
OUT = ROOT / "dist" / "manju-script.zip"
STAMP = (2026, 10, 10, 0, 0, 0)


def fail(msg: str) -> None:
    print("✗ " + msg)
    sys.exit(1)


files = sorted(p for p in SRC.rglob("*") if p.is_file())
for p in files:
    rel = p.relative_to(SRC.parent).as_posix()
    if not rel.isascii():
        fail("文件名不是 ASCII：" + rel)
    if any(part.startswith(".") for part in p.relative_to(SRC).parts):
        fail("不该打进去的隐藏文件：" + rel)
    p.read_bytes().decode("utf-8")  # 正文必须是 UTF-8，读不出就在这儿抛

head = (SRC / "SKILL.md").read_text("utf-8").split("\n")
if head[0] != "---" or "name: " + SRC.name not in head[:5]:
    fail("SKILL.md 开头的 name 和文件夹名 " + SRC.name + " 对不上")

OUT.parent.mkdir(exist_ok=True)
dirs = sorted({p.parent for p in files} | {SRC})
with zipfile.ZipFile(OUT, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for d in dirs:
        info = zipfile.ZipInfo(d.relative_to(SRC.parent).as_posix() + "/", STAMP)
        info.external_attr = (0o40755 << 16) | 0x10
        z.writestr(info, b"")
    for p in files:
        info = zipfile.ZipInfo(p.relative_to(SRC.parent).as_posix(), STAMP)
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        z.writestr(info, p.read_bytes())

# 当场验：CRC、条目和源文件逐字节一致
with zipfile.ZipFile(OUT) as z:
    bad = z.testzip()
    if bad:
        fail("CRC 不对：" + bad)
    names = z.namelist()
    want = [d.relative_to(SRC.parent).as_posix() + "/" for d in dirs] + [p.relative_to(SRC.parent).as_posix() for p in files]
    if names != want:
        fail("条目和源文件对不上：" + str(names))
    for p in files:
        if z.read(p.relative_to(SRC.parent).as_posix()) != p.read_bytes():
            fail("内容和源文件不一致：" + p.name)

data = OUT.read_bytes()
print("✓ %s  %d 字节  %d 个文件  sha256 %s" % (OUT.relative_to(ROOT), len(data), len(files), hashlib.sha256(data).hexdigest()[:16]))
for n in names:
    print("   " + n)
