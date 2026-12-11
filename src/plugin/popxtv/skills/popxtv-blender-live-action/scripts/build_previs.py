# 按一份计划文件（JSON）搭白模预演场景：房间外壳和门窗洞、家具道具方块、灯、
# 两台对着参考视图的「参考机位」、彩色圆柱 + 灰球的走位代理、镜头路径、时间线标记，
# 存成 .blend，并自查镜头和人有没有穿进墙或家具。
#
# 只用 Blender 自带的 Python（bpy / bmesh），不需要装别的。
# 跑法（无界面）：
#   blender -b --factory-startup -P scripts/build_previs.py -- --plan previs/plan.json --blend previs/scene.blend
# 计划文件的格式见 references/blender-headless.md §3；scripts/plan.example.json 是一份能直接跑的样例。
# 最后一行打 POPXTV_BUILD {...}（JSON），里面的 warnings 要逐条看。
#
# 坐标约定：房间地面中心是原点，单位米；x 往东、y 往北、z 朝上。
# 北墙在 +y、南墙在 -y、东墙在 +x、西墙在 -x。朝向角 face：0 = 朝东，90 = 朝北。

import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector


def args_after_dashes():
    argv = sys.argv
    return argv[argv.index("--") + 1:] if "--" in argv else []


def opt(name, default=None):
    a = args_after_dashes()
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


PLAN_PATH = opt("--plan")
if not PLAN_PATH:
    raise SystemExit("缺 --plan <计划文件.json>")
PLAN_PATH = os.path.abspath(PLAN_PATH)
BLEND = os.path.abspath(opt("--blend", os.path.join(os.path.dirname(PLAN_PATH), "scene.blend")))
with open(PLAN_PATH, encoding="utf-8") as f:
    P = json.load(f)

FPS = int(P.get("fps", 24))
DURATION = float(P.get("duration_s", 8))
WARN = []


def frame_of(t):
    return int(round(float(t) * FPS)) + 1


def hex_rgb(s):
    s = s.lstrip("#")
    return tuple(int(s[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def grey(v):
    return (float(v), float(v), float(v))


# ── 场景、集合、材质 ──

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = P.get("title", "previs")[:60]
scene.render.fps = FPS
scene.frame_start = 1
scene.frame_end = frame_of(DURATION) - 1 if DURATION > 0 else 1
rx, ry = P.get("resolution", [1280, 720])
scene.render.resolution_x, scene.render.resolution_y = int(rx), int(ry)

world = bpy.data.worlds.new("背景")
world.color = (0.05, 0.05, 0.05)
scene.world = world

# 白模用 Workbench：快、无 GPU 也能跑，形体靠工作室光和阴影看得清
scene.render.engine = "BLENDER_WORKBENCH"
sh = scene.display.shading
sh.light = "STUDIO"
sh.color_type = "MATERIAL"
sh.show_shadows = True
sh.show_cavity = True

COLL = {}
for key in ("布景", "灯光", "参考机位", "代理", "镜头"):
    c = bpy.data.collections.new(key)
    scene.collection.children.link(c)
    COLL[key] = c


def material(name, rgb):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.diffuse_color = (*rgb, 1.0)  # Workbench 读这一栏
    try:
        if m.node_tree is None:
            m.use_nodes = True
        bsdf = m.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.8
    except Exception:
        pass  # 材质节点只影响 EEVEE / Cycles，白模预览用不着
    return m


def mesh_object(name, build, coll, rgb):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    build(bm)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material("色·" + name, rgb))
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


def unit_box(bm):
    bmesh.ops.create_cube(bm, size=1.0)


def unit_cylinder(bm):
    bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=0.5, radius2=0.5, depth=1.0)


def unit_sphere(bm):
    bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=0.5)


SHAPES = {"box": unit_box, "cylinder": unit_cylinder, "sphere": unit_sphere}


def solid(name, shape, size, bottom_center, coll, rgb, rot_deg=0.0):
    """size = [x, y, z] 米；bottom_center = 底面中心。"""
    ob = mesh_object(name, SHAPES[shape], coll, rgb)
    sx, sy, sz = (float(v) for v in size)
    ob.scale = (sx, sy, sz)
    x, y, z = (float(v) for v in bottom_center)
    ob.location = (x, y, z + sz / 2)
    ob.rotation_euler.z = math.radians(float(rot_deg))
    return ob


def aim_rotation(at, aim):
    d = Vector(aim) - Vector(at)
    return d.to_track_quat("-Z", "Y").to_euler()


# ── 房间外壳：墙按门窗洞切成几块方块，不用布尔运算 ──

R = P["room"]
W, D, H = float(R["width"]), float(R["depth"]), float(R["height"])
T = float(R.get("wall_thickness", 0.12))
WALL_RGB = grey(R.get("wall_shade", 0.78))
SET = COLL["布景"]

solid("地面", "box", [W, D, 0.02], [0, 0, -0.02], SET, grey(R.get("floor_shade", 0.45)))
if R.get("ceiling", True):
    solid("天花", "box", [W + 2 * T, D + 2 * T, 0.02], [0, 0, H], SET, grey(0.85))


def build_wall(side):
    along_x = side in ("north", "south")
    lo, hi = (-W / 2 - T, W / 2 + T) if along_x else (-D / 2, D / 2)
    fixed = {"north": D / 2 + T / 2, "south": -D / 2 - T / 2, "east": W / 2 + T / 2, "west": -W / 2 - T / 2}[side]
    holes = sorted((o for o in R.get("openings", []) if o["wall"] == side), key=lambda o: float(o["center"]))
    pieces, cursor = [], lo

    def piece(a0, a1, z0, z1):
        if a1 - a0 > 1e-3 and z1 - z0 > 1e-3:
            pieces.append((a0, a1, z0, z1))

    for o in holes:
        a0 = float(o["center"]) - float(o["width"]) / 2
        a1 = float(o["center"]) + float(o["width"]) / 2
        sill = float(o.get("sill", 0))
        top = min(H, sill + float(o["height"]))
        piece(cursor, a0, 0, H)
        piece(a0, a1, 0, sill)
        piece(a0, a1, top, H)
        cursor = max(cursor, a1)
    piece(cursor, hi, 0, H)
    for i, (a0, a1, z0, z1) in enumerate(pieces):
        mid, length = (a0 + a1) / 2, a1 - a0
        size = [length, T, z1 - z0] if along_x else [T, length, z1 - z0]
        at = [mid, fixed, z0] if along_x else [fixed, mid, z0]
        solid("墙·%s·%d" % (side, i), "box", size, at, SET, WALL_RGB)


for side in R.get("walls", ["north", "east", "south", "west"]):
    build_wall(side)

PROPS = []
for p in P.get("props", []):
    rgb = hex_rgb(p["color"]) if "color" in p else grey(p.get("shade", 0.6))
    ob = solid(p["name"], p.get("shape", "box"), p["size"], p["at"], SET, rgb, p.get("rot", 0))
    PROPS.append(ob)

# ── 灯：只为留下参考里的光源方向和色温；Workbench 预览不吃灯，EEVEE / Cycles 才吃 ──

for l in P.get("lights", []):
    ld = bpy.data.lights.new(l["name"], type=l.get("type", "AREA"))
    ld.energy = float(l.get("power", 300))
    ld.color = tuple(l.get("color", [1, 1, 1]))
    if ld.type == "AREA":
        ld.size = float(l.get("size", 1.0))
    ob = bpy.data.objects.new(l["name"], ld)
    COLL["灯光"].objects.link(ob)
    ob.location = l["at"]
    if "aim" in l:
        ob.rotation_euler = aim_rotation(l["at"], l["aim"])

# ── 参考机位：从这两台看过去，应当和视图 1 / 视图 2 的构图对得上 ──

def make_camera(name, coll, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = float(lens)
    cd.sensor_width = 36.0
    cd.clip_start = 0.05
    ob = bpy.data.objects.new(name, cd)
    coll.objects.link(ob)
    return ob


for rc in P.get("reference_cameras", []):
    ob = make_camera("参考机位·" + rc["name"], COLL["参考机位"], rc.get("lens", 28))
    ob.location = rc["at"]
    ob.rotation_euler = aim_rotation(rc["at"], rc["aim"])

# ── 走位代理：身体 = 自己颜色的圆柱，头 = 灰球；根是一个空物体，动画只打在根上 ──

prefs = bpy.context.preferences.edit
HEAD_RGB = grey(0.62)
ACTORS = {}


def unwrap(prev, deg):
    """朝向角取离上一个最近的等价角，免得 350° → 10° 时原地转一圈。"""
    if prev is None:
        return deg
    while deg - prev > 180:
        deg -= 360
    while deg - prev < -180:
        deg += 360
    return deg


def actor_pos(name, t):
    """按关键帧线性插出某一时刻的位置（给镜头对准用，近似即可）。"""
    a = ACTORS[name]
    keys = a["keys"]
    if t <= keys[0]["t"]:
        k = keys[0]
    elif t >= keys[-1]["t"]:
        k = keys[-1]
    else:
        for k0, k1 in zip(keys, keys[1:]):
            if k0["t"] <= t <= k1["t"]:
                u = (t - k0["t"]) / max(1e-6, k1["t"] - k0["t"])
                x = k0["at"][0] + (k1["at"][0] - k0["at"][0]) * u
                y = k0["at"][1] + (k1["at"][1] - k0["at"][1]) * u
                return Vector((x, y, a["eye"]))
    return Vector((k["at"][0], k["at"][1], a["eye"]))


def limb(name, parent, rgb, shoulder_z, direction):
    def build(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=0.035, radius2=0.035, depth=0.5)
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, "Y"))
        bmesh.ops.translate(bm, verts=bm.verts, vec=(0.25, 0, 0))

    ob = mesh_object(name, build, COLL["代理"], rgb)
    ob.parent = parent
    ob.location = (0, 0, shoulder_z)
    rot = {"forward": (0, 0, 0), "left": (0, 0, 90), "right": (0, 0, -90), "up": (0, -90, 0), "down": (0, 45, 0)}
    ob.rotation_euler = tuple(math.radians(v) for v in rot.get(direction, (0, 0, 0)))
    return ob


for a in P.get("actors", []):
    name = a["name"]
    rgb = hex_rgb(a["color"])
    h = float(a.get("height", 1.7))
    r = float(a.get("radius", 0.18))
    head_r = max(0.09, h * 0.065)
    body_h = h - 2 * head_r
    root = bpy.data.objects.new("代理·" + name, None)
    root.empty_display_type = "PLAIN_AXES"
    COLL["代理"].objects.link(root)
    body = solid("身体·" + name, "cylinder", [2 * r, 2 * r, body_h], [0, 0, 0], COLL["代理"], rgb)
    body.parent = root
    head = solid("头·" + name, "sphere", [2 * head_r] * 3, [0, 0, body_h], COLL["代理"], HEAD_RGB)
    head.parent = root
    if P.get("show_facing", False):
        nose = solid("视线·" + name, "box", [0.12, 0.04, 0.04], [head_r + 0.04, 0, h - head_r - 0.02], COLL["代理"], HEAD_RGB)
        nose.parent = root
    keys = sorted(a["keys"], key=lambda k: float(k["t"]))
    ACTORS[name] = {"keys": keys, "eye": h - head_r, "radius": r, "root": root, "color": a["color"]}
    prefs.keyframe_new_interpolation_type = "BEZIER"
    prev = None
    for k in keys:
        f = frame_of(k["t"])
        root.location = (float(k["at"][0]), float(k["at"][1]), 0.0)
        root.keyframe_insert("location", frame=f)
        if "face" in k:
            prev = unwrap(prev, float(k["face"]))
            root.rotation_euler = (0, 0, math.radians(prev))
            root.keyframe_insert("rotation_euler", frame=f)
    # 动作标记：只在那一拍伸出一截细棍，其余时间缩成零
    prefs.keyframe_new_interpolation_type = "CONSTANT"
    for i, g in enumerate(a.get("gestures", [])):
        lb = limb("动作·%s·%d" % (name, i), root, rgb, body_h - 0.15, g.get("dir", "forward"))
        f0, f1 = frame_of(g["t"]), frame_of(float(g["t"]) + float(g.get("dur", 1.0)))
        if f0 > 1:
            lb.scale = (0, 0, 0)
            lb.keyframe_insert("scale", frame=1)
        lb.scale = (1, 1, 1)
        lb.keyframe_insert("scale", frame=f0)
        lb.scale = (0, 0, 0)
        lb.keyframe_insert("scale", frame=f1)
        if g.get("label"):
            scene.timeline_markers.new("%s：%s" % (name, g["label"]), frame=f0)
    prefs.keyframe_new_interpolation_type = "BEZIER"

# ── 镜头：机身走 at，Track To 盯着一个注视点；注视点可以给坐标，也可以跟某个人的头 ──

C = P["camera"]
cam = make_camera("镜头", COLL["镜头"], C.get("lens", 32))
aim = bpy.data.objects.new("镜头注视点", None)
COLL["镜头"].objects.link(aim)
tc = cam.constraints.new("TRACK_TO")
tc.target = aim
tc.track_axis = "TRACK_NEGATIVE_Z"
tc.up_axis = "UP_Y"
scene.camera = cam
for k in sorted(C["keys"], key=lambda k: float(k["t"])):
    f = frame_of(k["t"])
    cam.location = k["at"]
    cam.keyframe_insert("location", frame=f)
    if "aim_actor" in k:
        p = actor_pos(k["aim_actor"], float(k["t"]))
        p.z += float(k.get("aim_dz", 0))
        aim.location = p
    else:
        aim.location = k["aim"]
    aim.keyframe_insert("location", frame=f)
    if "lens" in k:
        cam.data.lens = float(k["lens"])
        cam.data.keyframe_insert("lens", frame=f)

for m in P.get("markers", []):
    scene.timeline_markers.new(m["label"], frame=frame_of(m["t"]))

# ── 自查：逐帧看镜头和人有没有出房间、穿进家具 ──


def world_aabb(ob):
    pts = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    return (Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))),
            Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))))


def ranges(frames):
    out, start, last = [], None, None
    for f in frames:
        if start is None:
            start = last = f
        elif f == last + 1:
            last = f
        else:
            out.append((start, last))
            start = last = f
    if start is not None:
        out.append((start, last))
    return ", ".join("%d-%d" % r if r[0] != r[1] else str(r[0]) for r in out)


hits = {}
for f in range(scene.frame_start, scene.frame_end + 1):
    scene.frame_set(f)
    c = cam.matrix_world.translation
    if not (-W / 2 + 0.05 < c.x < W / 2 - 0.05 and -D / 2 + 0.05 < c.y < D / 2 - 0.05 and 0.05 < c.z < H - 0.05):
        hits.setdefault("镜头在房间外或贴墙（从门窗洞往里拍可以，否则要改）", []).append(f)
    for ob in PROPS:
        lo, hi = world_aabb(ob)
        if all(lo[i] - 0.05 < c[i] < hi[i] + 0.05 for i in range(3)):
            hits.setdefault("镜头穿进「%s」" % ob.name, []).append(f)
        for an, a in ACTORS.items():
            p = a["root"].matrix_world.translation
            if lo.z < 1.0 and all(lo[i] - a["radius"] < p[i] < hi[i] + a["radius"] for i in range(2)):
                hits.setdefault("「%s」和「%s」重叠" % (an, ob.name), []).append(f)
for what, frames in hits.items():
    WARN.append("%s：第 %s 帧" % (what, ranges(frames)))
scene.frame_set(1)

os.makedirs(os.path.dirname(BLEND), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=BLEND)
print("POPXTV_BUILD " + json.dumps({
    "blend": BLEND, "fps": FPS, "frames": [scene.frame_start, scene.frame_end],
    "cast": {n: a["color"] for n, a in ACTORS.items()},
    "markers": sorted(([m.frame, m.name] for m in scene.timeline_markers), key=lambda x: x[0]),
    "warnings": WARN,
}, ensure_ascii=False))
