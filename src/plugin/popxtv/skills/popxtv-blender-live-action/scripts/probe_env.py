# 看这台机器上的 Blender 能干什么：版本、哪几个渲染器真能出图、能不能直接写 mp4。
# 只用 Blender 自带的 Python（bpy），不需要装别的。
#
# 跑法（无界面）：
#   blender -b --factory-startup -P scripts/probe_env.py -- --out /tmp/popxtv-probe
# 每个渲染器各渲一张 320x180 的小图，再试写 12 帧的 mp4，最后打一行 JSON 汇总。
# 第一次用 EEVEE 要编译着色器，慢几十秒是正常的。

import json
import os
import sys
import time

import bpy


def args_after_dashes():
    argv = sys.argv
    return argv[argv.index("--") + 1:] if "--" in argv else []


def opt(name, default):
    a = args_after_dashes()
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


OUT = os.path.abspath(opt("--out", "/tmp/popxtv-probe"))
os.makedirs(OUT, exist_ok=True)


CANDIDATES = ["BLENDER_WORKBENCH", "BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"]


def engines(scene):
    """枚举表在类上读不全（各渲染器是运行时注册的），逐个试着设一下才准。"""
    have = []
    for e in CANDIDATES:
        try:
            scene.render.engine = e
            have.append(e)
        except TypeError:
            pass
    return have


def set_video_output(scene, path):
    """Blender 5 起要先把 media_type 设成 VIDEO，4.x 没有这一栏。"""
    imf = scene.render.image_settings
    if hasattr(imf, "media_type"):
        imf.media_type = "VIDEO"
    imf.file_format = "FFMPEG"
    ff = scene.render.ffmpeg
    ff.format = "MPEG4"
    ff.codec = "H264"
    ff.constant_rate_factor = "MEDIUM"
    ff.audio_codec = "NONE"
    scene.render.filepath = path


def try_still(scene, engine):
    scene.render.engine = engine
    scene.render.resolution_x, scene.render.resolution_y = 320, 180
    scene.render.resolution_percentage = 100
    imf = scene.render.image_settings
    if hasattr(imf, "media_type"):
        imf.media_type = "IMAGE"
    imf.file_format = "PNG"
    scene.render.filepath = os.path.join(OUT, "still_" + engine + ".png")
    t = time.time()
    try:
        bpy.ops.render.render(write_still=True)
        ok = os.path.exists(scene.render.filepath)
        return {"engine": engine, "ok": ok, "seconds": round(time.time() - t, 2)}
    except Exception as e:  # 渲染器起不来时 Blender 抛的是 RuntimeError
        return {"engine": engine, "ok": False, "error": str(e)[:300]}


def try_video(scene):
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.frame_start, scene.frame_end = 1, 12
    path = os.path.join(OUT, "probe.mp4")
    t = time.time()
    try:
        set_video_output(scene, path)
        bpy.ops.render.render(animation=True)
        ok = os.path.exists(path) and os.path.getsize(path) > 0
        return {"ok": ok, "path": path, "seconds": round(time.time() - t, 2)}
    except Exception as e:
        return {"ok": False, "error": str(e)[:300]}


scene = bpy.context.scene
found = engines(scene)
report = {
    "blender": bpy.app.version_string,
    "background": bpy.app.background,
    "engines": found,
    "stills": [try_still(scene, e) for e in found],
    "mp4": try_video(scene),
    "out": OUT,
}
print("POPXTV_PROBE " + json.dumps(report, ensure_ascii=False))
