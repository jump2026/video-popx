# 把 build_previs.py 存下的 .blend 渲成白模预演视频（mp4）和里程碑截图（png）。
# 只用 Blender 自带的 Python（bpy），不需要装别的。
#
# 跑法（无界面），常用三种：
#   低清自查（半分辨率、画面角上带帧号和时间，只给自己和用户看，别拿去当参考）：
#     blender -b previs/scene.blend -P scripts/render_previs.py -- --out previs/check_low.mp4 --scale 50 --stamp
#   给 Seedance 当参考的那一版（全分辨率、画面干净）：
#     blender -b previs/scene.blend -P scripts/render_previs.py -- --out previs/previs_v1.mp4
#   截图（每个时间线标记一张；或者指定帧；或者从参考机位看）：
#     blender -b previs/scene.blend -P scripts/render_previs.py -- --stills markers --stills-dir previs/stills
#     blender -b previs/scene.blend -P scripts/render_previs.py -- --stills 1 --camera 参考机位·视图1 --stills-dir previs/match
# 其它参数：--frames 起-止（只渲这一段，比如试跑用的 4–8 秒）、--engine workbench|eevee|cycles（默认 workbench）。
# 文件名一律用英文和数字：上传时文件名要放进请求头。最后一行打 POPXTV_RENDER {...}（JSON）。

import json
import os
import sys
import time

import bpy


def args_after_dashes():
    argv = sys.argv
    return argv[argv.index("--") + 1:] if "--" in argv else []


A = args_after_dashes()


def opt(name, default=None):
    return A[A.index(name) + 1] if name in A and A.index(name) + 1 < len(A) else default


scene = bpy.context.scene
r = scene.render
ENGINES = {"workbench": ["BLENDER_WORKBENCH"], "eevee": ["BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"], "cycles": ["CYCLES"]}
want = opt("--engine", "workbench")
for e in ENGINES.get(want, [want]):
    try:
        r.engine = e
        break
    except TypeError:
        continue
else:
    raise SystemExit("这台 Blender 上没有渲染器 " + want + "，先跑 probe_env.py 看有哪些")
if r.engine == "CYCLES":
    scene.cycles.samples = int(opt("--samples", 32))

r.resolution_percentage = int(opt("--scale", 100))
if "--frames" in A:
    a, b = opt("--frames").split("-")
    scene.frame_start, scene.frame_end = int(a), int(b)
r.use_stamp = "--stamp" in A
if r.use_stamp:
    for k in ("use_stamp_frame", "use_stamp_time", "use_stamp_marker", "use_stamp_lens", "use_stamp_camera"):
        setattr(r, k, True)
    for k in ("use_stamp_date", "use_stamp_render_time", "use_stamp_filename", "use_stamp_scene", "use_stamp_memory"):
        if hasattr(r, k):
            setattr(r, k, False)

imf = r.image_settings
out = {"engine": r.engine, "scale": r.resolution_percentage, "fps": r.fps,
       "size": [r.resolution_x * r.resolution_percentage // 100, r.resolution_y * r.resolution_percentage // 100]}

stills = opt("--stills")
if stills:
    cam_name = opt("--camera")
    if cam_name:
        cam = bpy.data.objects.get(cam_name)
        if cam is None or cam.type != "CAMERA":
            raise SystemExit("没有叫「%s」的相机。有：%s" % (cam_name, ", ".join(o.name for o in bpy.data.objects if o.type == "CAMERA")))
        scene.camera = cam
    if stills == "markers":
        todo = [(m.frame, m.name) for m in sorted(scene.timeline_markers, key=lambda m: m.frame)]
    else:
        todo = [(int(f), "") for f in stills.split(",") if f.strip()]
    folder = os.path.abspath(opt("--stills-dir", "stills"))
    os.makedirs(folder, exist_ok=True)
    if hasattr(imf, "media_type"):
        imf.media_type = "IMAGE"
    imf.file_format = "PNG"
    done = []
    t0 = time.time()
    for i, (f, label) in enumerate(todo, 1):
        scene.frame_set(f)
        r.filepath = os.path.join(folder, "s%02d_f%04d.png" % (i, f))
        bpy.ops.render.render(write_still=True)
        done.append({"file": r.filepath, "frame": f, "seconds": round((f - 1) / r.fps, 2), "label": label})
    out["stills"] = done
    out["stills_seconds"] = round(time.time() - t0, 1)

video = opt("--out")
if video:
    video = os.path.abspath(video)
    os.makedirs(os.path.dirname(video), exist_ok=True)
    if hasattr(imf, "media_type"):  # Blender 5 起要先切到视频这一类
        imf.media_type = "VIDEO"
    imf.file_format = "FFMPEG"
    ff = r.ffmpeg
    ff.format = "MPEG4"
    ff.codec = "H264"
    ff.constant_rate_factor = "HIGH"
    ff.audio_codec = "NONE"
    r.filepath = video
    t0 = time.time()
    bpy.ops.render.render(animation=True)
    out["video"] = {"file": video, "bytes": os.path.getsize(video) if os.path.exists(video) else None,
                    "frames": [scene.frame_start, scene.frame_end],
                    "seconds": round((scene.frame_end - scene.frame_start + 1) / r.fps, 2),
                    "render_seconds": round(time.time() - t0, 1)}

if not stills and not video:
    raise SystemExit("什么都没让渲：给 --out <视频.mp4> 或 --stills markers|帧号列表")
print("POPXTV_RENDER " + json.dumps(out, ensure_ascii=False))
