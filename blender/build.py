"""The Montra Museum: architecture, lighting, lightmap bake and glTF export (Blender 5.x, Cycles).

Run:  blender -b -P build.py -- [--preview] [--samples N] [--res N] [--only room]
Writes ../public/museum/museum.glb, ../public/museum/lm_<room>.jpg, ../public/museum/layout.json

Coordinates here: Blender metres, x east, y north, z up. layout.json is written in three.js space (x, y=up, z=-north).
Every room is one joined mesh with its own lightmap (UV0). Surface detail (marble, stone, plaster) is added in three.js
with world-space tiling, so the bake only carries light.
"""
import json
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "public", "museum"))
FONT = os.path.normpath(os.path.join(HERE, "..", "..", "fonts", "InstrumentSerif-Regular.ttf"))
MARK = os.path.normpath(os.path.join(HERE, "..", "..", "..", "brand", "montra-mark.svg"))

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default):
    if name in ARGS:
        i = ARGS.index(name)
        return type(default)(ARGS[i + 1])
    return default


PREVIEW = "--preview" in ARGS
EXPORT_ONLY = "--export-only" in ARGS   # same geometry and lightmap UVs, no bake (lettering / layout changes)
SAMPLES = arg("--samples", 384)
RES = arg("--res", 2048)
ONLY = arg("--only", "")
random.seed(7)

# ----------------------------------------------------------------------------------------------------------- scene
bpy.ops.wm.read_factory_settings(use_empty=True)
SC = bpy.context.scene
SC.unit_settings.system = "METRIC"

# ----------------------------------------------------------------------------------------------------------- materials
MATS = {}


def mat(name, color, rough=0.5, metal=0.0, emit=None, strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = strength
    MATS[name] = m
    return m


# albedo values approximate the textures three.js puts on top, so bounce light has the right colour
mat("M_floor", (0.030, 0.026, 0.022), 0.15)          # black marble, gold veins (three.js)
mat("M_stone", (0.50, 0.42, 0.31), 0.7)              # warm limestone ashlar
mat("M_plaster_dark", (0.055, 0.046, 0.040), 0.8)    # deep warm gallery walls
mat("M_ceiling", (0.55, 0.51, 0.45), 0.85)           # warm plaster vaults and coffers
mat("M_marble_black", (0.028, 0.025, 0.022), 0.2)    # plinths, skirting
mat("M_marble_white", (0.78, 0.75, 0.70), 0.25)      # central plinth, door frames
mat("M_brass", (0.80, 0.60, 0.30), 0.3, 1.0)
mat("M_bronze", (0.25, 0.15, 0.08), 0.4, 1.0)
mat("M_wood", (0.10, 0.06, 0.035), 0.45)
mat("M_leather", (0.07, 0.045, 0.03), 0.55)
mat("M_emit_warm", (0.0, 0.0, 0.0), 1.0, 0, (1.0, 0.80, 0.58), 6.0)
mat("M_emit_panel", (0.0, 0.0, 0.0), 1.0, 0, (1.0, 0.92, 0.80), 2.2)
mat("M_frame", (0.02, 0.018, 0.016), 0.35)           # dark frames for timeline panels and labels
mat("M_glass", (0.9, 0.9, 0.9), 0.05)

# ----------------------------------------------------------------------------------------------------------- mesh helpers
ROOM_PARTS = {}   # room -> [objects]
DETAIL_PARTS = {}  # room -> [objects] not baked (lettering)
LAYOUT = {"exhibits": [], "walk": [], "obstacles": [], "panels": [], "rooms": {}, "labels": [], "spawn": None}


def link(obj, room):
    SC.collection.objects.link(obj)
    ROOM_PARTS.setdefault(room, []).append(obj)
    return obj


def mesh_obj(name, bm, material, room):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(MATS[material])
    ob = bpy.data.objects.new(name, me)
    return link(ob, room)


def box(room, material, x0, y0, z0, x1, y1, z1, name="box"):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = x1 - x0, y1 - y0, z1 - z0
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    bmesh.ops.translate(bm, vec=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), verts=bm.verts)
    return mesh_obj(name, bm, material, room)


def cyl(room, material, cx, cy, z0, z1, r, seg=48, name="cyl", r2=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=z1 - z0)
    bmesh.ops.translate(bm, vec=(cx, cy, (z0 + z1) / 2), verts=bm.verts)
    ob = mesh_obj(name, bm, material, room)
    for p in ob.data.polygons:
        p.use_smooth = len(p.vertices) == 4
    return ob


def ring(room, material, cx, cy, z0, z1, r_in, r_out, a0=0.0, a1=2 * math.pi, seg=96, name="ring", smooth=True):
    """Solid annular sector (a thick curved wall)."""
    bm = bmesh.new()
    n = max(2, int(seg * (a1 - a0) / (2 * math.pi)) + 1)
    vs = []
    for i in range(n):
        a = a0 + (a1 - a0) * i / (n - 1)
        c, s = math.cos(a), math.sin(a)
        vs.append([bm.verts.new((cx + r_in * c, cy + r_in * s, z0)), bm.verts.new((cx + r_out * c, cy + r_out * s, z0)),
                   bm.verts.new((cx + r_out * c, cy + r_out * s, z1)), bm.verts.new((cx + r_in * c, cy + r_in * s, z1))])
    full = abs((a1 - a0) - 2 * math.pi) < 1e-6
    for i in range(n - 1):
        A, B = vs[i], vs[i + 1]
        for k in range(4):
            bm.faces.new((A[k], A[(k + 1) % 4], B[(k + 1) % 4], B[k]))
    if not full:
        bm.faces.new(list(reversed(vs[0])))
        bm.faces.new(vs[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = mesh_obj(name, bm, material, room)
    if smooth:
        for p in ob.data.polygons:
            n_ = p.normal
            p.use_smooth = abs(n_.z) < 0.5 and abs(n_.x * math.cos(0) + 0) >= 0  # curved faces smooth
    return ob


def sweep(room, material, pts, w, h, name="sweep", closed=False, up=(0, 0, 1), center=False):
    """Sweep a w x h rectangle along a polyline. The rectangle sits on the path's 'up' side unless center."""
    bm = bmesh.new()
    up = Vector(up)
    rings = []
    P = [Vector(p) for p in pts]
    n = len(P)
    for i, p in enumerate(P):
        if closed:
            t = (P[(i + 1) % n] - P[i - 1]).normalized()
        else:
            t = (P[min(i + 1, n - 1)] - P[max(i - 1, 0)]).normalized()
        side = t.cross(up)
        if side.length < 1e-6:
            side = t.cross(Vector((1, 0, 0)))
        side.normalize()
        u = side.cross(t).normalized()
        if u.dot(up) < 0 and abs(up.z) > 0.5:
            u = -u
        o = p - u * (h / 2) if center else p
        rings.append([bm.verts.new(o - side * w / 2), bm.verts.new(o + side * w / 2),
                      bm.verts.new(o + side * w / 2 + u * h), bm.verts.new(o - side * w / 2 + u * h)])
    rng = range(n) if closed else range(n - 1)
    for i in rng:
        A, B = rings[i], rings[(i + 1) % n]
        for k in range(4):
            bm.faces.new((A[k], A[(k + 1) % 4], B[(k + 1) % 4], B[k]))
    if not closed:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_obj(name, bm, material, room)


def text(room, material, s, x, y, z, size, rot_z=0.0, depth=0.012, align="CENTER", spacing=1.25, name="text"):
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = s
    try:
        cu.font = bpy.data.fonts.load(FONT, check_existing=True)
    except Exception:
        pass
    cu.size = size
    cu.extrude = depth
    cu.align_x = align
    cu.align_y = "CENTER"
    cu.space_character = spacing
    tmp = bpy.data.objects.new(name + "_c", cu)
    me = bpy.data.meshes.new_from_object(tmp)
    bpy.data.objects.remove(tmp)
    me.materials.clear()
    me.materials.append(MATS[material])
    ob = bpy.data.objects.new(name, me)
    ob.matrix_world = Matrix.Translation((x, y, z)) @ Matrix.Rotation(rot_z, 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'X')
    SC.collection.objects.link(ob)
    DETAIL_PARTS.setdefault(room, []).append(ob)
    return ob


def spot(room, x, y, z, tx, ty, tz, power, size_deg=34, blend=0.55, color=(1.0, 0.83, 0.64), radius=0.12):
    ld = bpy.data.lights.new("spot", "SPOT")
    ld.energy = power
    ld.color = color
    ld.spot_size = math.radians(size_deg)
    ld.spot_blend = blend
    ld.shadow_soft_size = radius
    ob = bpy.data.objects.new("spot", ld)
    SC.collection.objects.link(ob)
    ob.location = (x, y, z)
    d = Vector((tx - x, ty - y, tz - z))
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    return ob


def area(x, y, z, sx, sy, power, color=(1.0, 0.84, 0.66), rot=(0, 0, 0), shape="RECTANGLE"):
    ld = bpy.data.lights.new("area", "AREA")
    ld.energy = power
    ld.color = color
    ld.shape = shape
    ld.size = sx
    ld.size_y = sy
    ob = bpy.data.objects.new("area", ld)
    SC.collection.objects.link(ob)
    ob.location = (x, y, z)
    ob.rotation_euler = rot
    return ob


def T(x, y, z=0.0):
    """Blender -> three.js coordinates."""
    return [round(x, 4), round(z, 4), round(-y, 4)]


def walk_rect(x0, y0, x1, y1, pad=0.45):
    LAYOUT["walk"].append({"type": "rect", "x0": round(x0 + pad, 3), "z0": round(-(y1 - pad), 3), "x1": round(x1 - pad, 3), "z1": round(-(y0 + pad), 3)})


def obstacle(x0, y0, x1, y1, pad=0.35):
    LAYOUT["obstacles"].append({"x0": round(x0 - pad, 3), "z0": round(-(y1 + pad), 3), "x1": round(x1 + pad, 3), "z1": round(-(y0 - pad), 3)})


# ----------------------------------------------------------------------------------------------------------- shared pieces
WALL_T = 1.0


def skirting(room, segs, h=0.28, d=0.04):
    """segs: list of (x0,y0,x1,y1, inward normal) along wall faces."""
    for (x0, y0, x1, y1, nx, ny) in segs:
        if nx != 0:
            box(room, "M_marble_black", min(x0, x0 + nx * d), y0, 0, max(x0, x0 + nx * d), y1, h, "skirt")
        else:
            box(room, "M_marble_black", x0, min(y0, y0 + ny * d), 0, x1, max(y0, y0 + ny * d), h, "skirt")


def cornice(room, segs, z, material="M_ceiling", d=0.22, h=0.35):
    for (x0, y0, x1, y1, nx, ny) in segs:
        if nx != 0:
            box(room, material, min(x0, x0 + nx * d), y0, z - h, max(x0, x0 + nx * d), y1, z, "cornice")
            box(room, "M_brass", min(x0, x0 + nx * (d + 0.015)), y0, z - h - 0.05, max(x0, x0 + nx * (d + 0.015)), y1, z - h - 0.03, "brassline")
        else:
            box(room, material, x0, min(y0, y0 + ny * d), z - h, x1, max(y0, y0 + ny * d), z, "cornice")
            box(room, "M_brass", x0, min(y0, y0 + ny * (d + 0.015)), z - h - 0.05, x1, max(y0, y0 + ny * (d + 0.015)), z - h - 0.03, "brassline")


def portal(room, cx, cy, axis, width, height, depth=1.4, label=None, label_side=1):
    """A heavy stone surround around a doorway. axis 'x' = passage runs along x (door in a wall at x=cx)."""
    f, t = 0.45, 0.10   # frame face width, projection
    if axis == "x":
        for s in (-1, 1):
            box(room, "M_marble_white", cx - depth / 2 - t, cy + s * (width / 2) - (f if s > 0 else 0) * 0 + (0 if s > 0 else -f), 0,
                cx + depth / 2 + t, cy + s * (width / 2) + (f if s > 0 else 0), height, "jamb")
        box(room, "M_marble_white", cx - depth / 2 - t, cy - width / 2 - f, height, cx + depth / 2 + t, cy + width / 2 + f, height + f, "lintel")
        box(room, "M_marble_white", cx - depth / 2 - t - 0.12, cy - width / 2 - f - 0.15, height + f, cx + depth / 2 + t + 0.12, cy + width / 2 + f + 0.15, height + f + 0.16, "lintelcap")
        if label:
            xx = cx + label_side * (depth / 2 + t + 0.005)
            text(room, "M_brass", label, xx, cy, height + f / 2, 0.30, rot_z=(math.pi / 2 if label_side > 0 else -math.pi / 2), depth=0.01, name="label")
    else:
        for s in (-1, 1):
            box(room, "M_marble_white", cx + s * (width / 2) + (0 if s > 0 else -f), cy - depth / 2 - t, 0,
                cx + s * (width / 2) + (f if s > 0 else 0), cy + depth / 2 + t, height, "jamb")
        box(room, "M_marble_white", cx - width / 2 - f, cy - depth / 2 - t, height, cx + width / 2 + f, cy + depth / 2 + t, height + f, "lintel")
        box(room, "M_marble_white", cx - width / 2 - f - 0.15, cy - depth / 2 - t - 0.12, height + f, cx + width / 2 + f + 0.15, cy + depth / 2 + t + 0.12, height + f + 0.16, "lintelcap")
        if label:
            yy = cy + label_side * (depth / 2 + t + 0.005)
            text(room, "M_brass", label, cx, yy, height + f / 2, 0.30, rot_z=(0 if label_side < 0 else math.pi), depth=0.01, name="label")


def plinth(room, x, y, facing, kind="plinth", rank=0, wing=""):
    """facing: unit (fx, fy) toward the visitor. Medallion sits above; placard on the front face."""
    fx, fy = facing
    w = 0.78 if kind != "daily" else 1.1
    h = 1.02 if kind != "daily" else 1.0
    box(room, "M_marble_black", x - w / 2 - 0.05, y - w / 2 - 0.05, 0, x + w / 2 + 0.05, y + w / 2 + 0.05, 0.08, "plinthbase")
    box(room, "M_marble_black", x - w / 2, y - w / 2, 0.08, x + w / 2, y + w / 2, h - 0.06, "plinth")
    box(room, "M_brass", x - w / 2 - 0.012, y - w / 2 - 0.012, h - 0.10, x + w / 2 + 0.012, y + w / 2 + 0.012, h - 0.075, "plinthband")
    box(room, "M_marble_black", x - w / 2 - 0.03, y - w / 2 - 0.03, h - 0.06, x + w / 2 + 0.03, y + w / 2 + 0.03, h, "plinthtop")
    if kind == "vitrine":
        # brass frame of the glass case (the glass itself is drawn by three.js)
        g = 0.74
        top = h + 0.92
        for sx in (-1, 1):
            for sy in (-1, 1):
                box(room, "M_brass", x + sx * g / 2 - 0.012, y + sy * g / 2 - 0.012, h, x + sx * g / 2 + 0.012, y + sy * g / 2 + 0.012, top, "vpost")
        for (ax0, ay0, ax1, ay1) in ((-1, -1, 1, -1), (-1, 1, 1, 1), (-1, -1, -1, 1), (1, -1, 1, 1)):
            box(room, "M_brass", x + min(ax0, ax1) * g / 2 - 0.012, y + min(ay0, ay1) * g / 2 - 0.012, top - 0.02,
                x + max(ax0, ax1) * g / 2 + 0.012, y + max(ay0, ay1) * g / 2 + 0.012, top + 0.01, "vrail")
        LAYOUT["exhibits"][-1:]  # noqa
    # spotlight from above, slightly in front so the face of the medallion catches it
    sz = 7.2 if room in ("hall",) else (6.6 if room == "rotunda" else 5.6)
    spot(room, x + fx * 1.4, y + fy * 1.4, min(sz, ROOM_H.get(room, 6) - 0.3), x, y, h + 0.4, 650 if kind != "daily" else 1400, size_deg=30 if kind != "daily" else 36)
    obstacle(x - w / 2, y - w / 2, x + w / 2, y + w / 2)
    yaw = math.atan2(-fy, fx)  # three.js yaw for a +x facing vector mapped from blender (fx,fy) -> (fx, -fy)
    LAYOUT["exhibits"].append({
        "room": room, "wing": wing, "kind": kind, "slot": rank,
        "pos": T(x, y, h), "face": [round(fx, 4), 0, round(-fy, 4)], "size": w,
        "view": T(x + fx * 2.6, y + fy * 2.6, 1.62),
    })


ROOM_H = {"vestibule": 6.5, "rotunda": 13.0, "hall": 9.0, "east": 8.0, "west": 8.0, "ne": 8.0, "nw": 8.0}


def downlight(room, x, y, z, r=0.09):
    cyl(room, "M_frame", x, y, z - 0.02, z, r + 0.03, 20, "dlrim")
    cyl(room, "M_emit_warm", x, y, z - 0.025, z - 0.02, r, 20, "dl")


def bench(room, x, y, along="x", length=2.6):
    lx, ly = (length / 2, 0.24) if along == "x" else (0.24, length / 2)
    for s in (-1, 1):
        if along == "x":
            box(room, "M_bronze", x + s * (length / 2 - 0.2) - 0.03, y - 0.2, 0, x + s * (length / 2 - 0.2) + 0.03, y + 0.2, 0.40, "benchleg")
        else:
            box(room, "M_bronze", x - 0.2, y + s * (length / 2 - 0.2) - 0.03, 0, x + 0.2, y + s * (length / 2 - 0.2) + 0.03, 0.40, "benchleg")
    box(room, "M_wood", x - lx, y - ly, 0.40, x + lx, y + ly, 0.46, "benchwood")
    box(room, "M_leather", x - lx + 0.04, y - ly + 0.03, 0.46, x + lx - 0.04, y + ly - 0.03, 0.53, "benchcushion")
    obstacle(x - lx, y - ly, x + lx, y + ly, pad=0.3)


# ----------------------------------------------------------------------------------------------------------- 1. vestibule / timeline gallery
def build_vestibule():
    R = "vestibule"
    x0, x1, y0, y1, H = -4.5, 4.5, -38.0, -12.0, ROOM_H[R]
    LAYOUT["rooms"][R] = {"name": "A Timeline", "bounds": [x0, y0, x1, y1]}
    box(R, "M_floor", x0, y0, -0.3, x1, y1 + 0.5, 0, "floor")
    box(R, "M_brass", -0.04, y0 + 1.5, 0, 0.04, y1, 0.004, "leadline")
    box(R, "M_stone", x0 - WALL_T, y0, 0, x0, y1, H, "wallW")
    box(R, "M_stone", x1, y0, 0, x1 + WALL_T, y1, H, "wallE")
    box(R, "M_stone", x0 - WALL_T, y0 - WALL_T, 0, x1 + WALL_T, y0, H, "wallS")
    # ceiling slab + coffer beams
    box(R, "M_ceiling", x0 - WALL_T, y0 - WALL_T, H, x1 + WALL_T, y1, H + 0.5, "ceil")
    for yy in np.arange(y0 + 2.0, y1, 2.0):
        box(R, "M_ceiling", x0, yy - 0.12, H - 0.45, x1, yy + 0.12, H, "beam")
    for xx in (-1.5, 1.5):
        box(R, "M_ceiling", xx - 0.12, y0, H - 0.45, xx + 0.12, y1, H, "beamL")
    # coves of light along both walls
    for s in (-1, 1):
        xx = s * (4.5 - 0.35)
        box(R, "M_ceiling", min(xx, xx + s * 0.35), y0, H - 0.75, max(xx, xx + s * 0.35), y1, H - 0.68, "coveshelf")
        box(R, "M_emit_warm", min(xx, xx + s * 0.3) , y0 + 0.2, H - 0.68, max(xx, xx + s * 0.3), y1 - 0.2, H - 0.66, "cove")
        area(s * 4.25, (y0 + y1) / 2, H - 0.6, 0.25, (y1 - y0) - 1, 900, rot=(0, 0, 0))
    skirting(R, [(x0, y0, x0, y1, 1, 0), (x1, y0, x1, y1, -1, 0), (x0, y0, x1, y0, 0, 1)])
    cornice(R, [(x0, y0, x0, y1, 1, 0), (x1, y0, x1, y1, -1, 0)], H - 0.9, "M_stone", d=0.12, h=0.18)
    # bronze entrance doors (closed, behind the visitor)
    box(R, "M_marble_white", -2.3, y0 - 0.05, 0, 2.3, y0 + 0.12, 5.3, "doorframe")
    for s in (-1, 1):
        box(R, "M_bronze", min(0, s * 1.8) + (0.01 if s > 0 else 0), y0 + 0.12, 0.02, max(0, s * 1.8) - (0.01 if s < 0 else 0), y0 + 0.2, 4.8, "door")
        for k in range(4):
            zz = 0.6 + k * 1.05
            box(R, "M_brass", min(s * 0.25, s * 1.55), y0 + 0.2, zz, max(s * 0.25, s * 1.55), y0 + 0.23, zz + 0.04, "doorline")
        box(R, "M_brass", s * 0.18 - 0.03, y0 + 0.2, 1.2, s * 0.18 + 0.03, y0 + 0.32, 2.3, "handle")
    text(R, "M_brass", "THE MONTRA MUSEUM", 0, y0 + 0.21, 5.0, 0.26, rot_z=math.pi, depth=0.01, name="doortitle")
    # timeline panels: 4 per side, frames baked here, content drawn by three.js
    k = 0
    for i, yy in enumerate(np.arange(y0 + 5.0, y1 - 2.5, 5.2)):
        for s in (-1, 1):
            xw = s * 4.5
            fx = -s
            box(R, "M_frame", min(xw, xw + fx * 0.08), yy - 1.25, 1.05, max(xw, xw + fx * 0.08), yy + 1.25, 3.25, "panelframe")
            # brass picture light above
            box(R, "M_brass", min(xw, xw + fx * 0.35), yy - 0.5, 3.6, max(xw, xw + fx * 0.35), yy + 0.5, 3.66, "piclight")
            spot(R, xw + fx * 0.5, yy, 3.55, xw, yy, 2.0, 120, size_deg=70, blend=0.8, radius=0.3)
            LAYOUT["panels"].append({"i": k, "pos": T(xw + fx * 0.085, yy, 2.15), "face": [fx, 0, 0], "w": 2.4, "h": 2.1})
            k += 1
    walk_rect(x0, y0 + 1.0, x1, y1 + 1.0)
    LAYOUT["spawn"] = {"pos": T(0, y0 + 3.0, 1.62), "yaw": 0}


# ----------------------------------------------------------------------------------------------------------- 2. rotunda
def build_rotunda():
    R = "rotunda"
    r, rt, H = 11.0, 1.6, ROOM_H[R]
    LAYOUT["rooms"][R] = {"name": "The Rotunda", "bounds": [-r, -r, r, r]}
    cyl(R, "M_floor", 0, 0, -0.3, 0, r + 0.6, 96, "floor")
    # brass inlay rings in the floor
    for rr in (3.2, 7.4):
        ring(R, "M_brass", 0, 0, 0, 0.004, rr - 0.035, rr + 0.035, seg=160, name="inlay")
    for k in range(16):
        a = k * math.pi / 8
        sweep(R, "M_brass", [(3.2 * math.cos(a), 3.2 * math.sin(a), 0), (7.4 * math.cos(a), 7.4 * math.sin(a), 0)], 0.05, 0.004, "spoke")
    # openings: south (vestibule), north (hall), east, west
    half = {"S": 3.0, "N": 3.0, "E": 3.0, "W": 3.0}
    openH = 7.2
    ang = {"E": 0.0, "N": math.pi / 2, "W": math.pi, "S": 3 * math.pi / 2}
    gaps = []
    for k, a in ang.items():
        da = math.asin((half[k] + 0.0) / r)
        gaps.append((a - da, a + da))
    gaps.sort()
    # lower band with gaps
    starts = [g[1] for g in gaps]
    ends = [g[0] for g in gaps[1:]] + [gaps[0][0] + 2 * math.pi]
    for a0, a1 in zip(starts, ends):
        ring(R, "M_stone", 0, 0, 0, openH, r, r + rt, a0, a1, seg=128, name="drumlow")
    ring(R, "M_stone", 0, 0, openH, H, r, r + rt, seg=128, name="drumhigh")
    # pilasters (16), skipping the four doorways
    for k in range(16):
        a = (k + 0.5) * math.pi / 8
        if any(g0 - 0.12 < a < g1 + 0.12 or g0 - 0.12 < a + 2 * math.pi < g1 + 0.12 for g0, g1 in gaps):
            continue
        c, s = math.cos(a), math.sin(a)
        rot = Matrix.Rotation(a, 4, "Z")
        for (z0, z1, w, d, m) in ((0, 0.45, 1.05, 0.30, "M_marble_white"), (0.45, H - 1.6, 0.85, 0.22, "M_marble_white"),
                                  (H - 1.6, H - 1.15, 1.05, 0.30, "M_marble_white")):
            bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=1)
            bmesh.ops.scale(bm, vec=(d, w, z1 - z0), verts=bm.verts)
            bmesh.ops.translate(bm, vec=(r - d / 2 + 0.02, 0, (z0 + z1) / 2), verts=bm.verts)
            bmesh.ops.transform(bm, matrix=rot, verts=bm.verts)
            mesh_obj("pilaster", bm, m, R)
        # flutes: thin dark grooves on the shaft
        for f in (-0.27, -0.09, 0.09, 0.27):
            bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=1)
            bmesh.ops.scale(bm, vec=(0.02, 0.07, H - 1.6 - 0.45 - 0.5), verts=bm.verts)
            bmesh.ops.translate(bm, vec=(r - 0.22 - 0.0, f, (0.45 + H - 1.6) / 2), verts=bm.verts)
            bmesh.ops.transform(bm, matrix=rot, verts=bm.verts)
            mesh_obj("flute", bm, "M_stone", R)
    # entablature: architrave, frieze, cornice rings
    ring(R, "M_marble_white", 0, 0, H - 1.15, H - 0.75, r - 0.30, r + 0.1, seg=160, name="architrave")
    ring(R, "M_stone", 0, 0, H - 0.75, H - 0.05, r - 0.18, r + 0.1, seg=160, name="frieze")
    ring(R, "M_marble_white", 0, 0, H - 0.05, H + 0.25, r - 0.55, r + 0.1, seg=160, name="corniceR")
    ring(R, "M_brass", 0, 0, H - 0.78, H - 0.75, r - 0.315, r - 0.29, seg=160, name="brassring")
    # inscription around the frieze, letter by letter so it follows the curve
    words = "THE HOUSE OF ALL LAUNCHES  ·  MONTRA  ·  ELYSIUM  ·  "
    s = words * 2
    n = len(s)
    for i, ch in enumerate(s):
        if ch == " ":
            continue
        a = -math.pi / 2 - (i / n) * 2 * math.pi  # starts above the south door, reads clockwise from inside
        rr = r - 0.19
        o = text(R, "M_brass", ch, rr * math.cos(a), rr * math.sin(a), H - 0.40, 0.42, rot_z=a - math.pi / 2, depth=0.015, name="ins")
    # dome: hemisphere shell with meridian and ring ribs (coffers), oculus open to the night
    oc = 2.3
    dome_r = r + 0.1
    bm = bmesh.new()
    seg, rings_n = 112, 40
    top_phi = math.asin(oc / dome_r)
    verts = []
    for j in range(rings_n + 1):
        phi = (math.pi / 2) - (math.pi / 2 - top_phi) * j / rings_n   # from horizon (pi/2 polar) up to the oculus
        row = []
        for i in range(seg):
            th = 2 * math.pi * i / seg
            for rr_ in (dome_r, dome_r + 0.6):
                pass
            row.append((math.cos(th), math.sin(th), phi))
        verts.append(row)
    vin, vout = [], []
    for j in range(rings_n + 1):
        ri, ro = [], []
        for i in range(seg):
            c, s_, phi = verts[j][i]
            ri.append(bm.verts.new((dome_r * math.sin(phi) * c, dome_r * math.sin(phi) * s_, H + 0.25 + dome_r * math.cos(phi))))
            ro.append(bm.verts.new(((dome_r + 0.7) * math.sin(phi) * c, (dome_r + 0.7) * math.sin(phi) * s_, H + 0.25 + (dome_r + 0.7) * math.cos(phi))))
        vin.append(ri)
        vout.append(ro)
    for j in range(rings_n):
        for i in range(seg):
            i2 = (i + 1) % seg
            bm.faces.new((vin[j][i], vin[j + 1][i], vin[j + 1][i2], vin[j][i2]))
            bm.faces.new((vout[j][i], vout[j][i2], vout[j + 1][i2], vout[j + 1][i]))
    for i in range(seg):
        i2 = (i + 1) % seg
        bm.faces.new((vin[-1][i], vout[-1][i], vout[-1][i2], vin[-1][i2]))
        bm.faces.new((vin[0][i], vin[0][i2], vout[0][i2], vout[0][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = mesh_obj("dome", bm, "M_ceiling", R)
    for p in ob.data.polygons:
        p.use_smooth = True
    # coffer ribs: 28 meridians, 6 rings, each a band projecting 0.32 m inward from the shell
    zc = H + 0.25
    nmer, ring_phis = 28, []
    phi0, phi1 = math.radians(88), math.pi / 2 - (math.pi / 2 - top_phi)
    ring_phis = [phi0 - (phi0 - math.radians(20)) * k / 5 for k in range(6)]
    for k in range(nmer):
        th = 2 * math.pi * k / nmer
        pts = []
        for t in np.linspace(math.radians(88), math.radians(19.5), 26):
            rr_ = dome_r - 0.02
            pts.append((rr_ * math.sin(t) * math.cos(th), rr_ * math.sin(t) * math.sin(th), zc + rr_ * math.cos(t)))
        # band sits inside the shell: sweep with 'up' pointing toward centre
        P = [Vector(p) for p in pts]
        bm = bmesh.new()
        rings_v = []
        for i_, p in enumerate(P):
            inward = (Vector((0, 0, zc)) - p).normalized()
            t_ = (P[min(i_ + 1, len(P) - 1)] - P[max(i_ - 1, 0)]).normalized()
            side = t_.cross(inward).normalized()
            w_ = 0.16 + 0.18 * math.sin(math.radians(88) - 0) * (1 - i_ / len(P))
            dep = 0.34
            rings_v.append([bm.verts.new(p - side * w_), bm.verts.new(p + side * w_), bm.verts.new(p + side * w_ + inward * dep), bm.verts.new(p - side * w_ + inward * dep)])
        for i_ in range(len(P) - 1):
            A, B = rings_v[i_], rings_v[i_ + 1]
            for q in range(4):
                bm.faces.new((A[q], A[(q + 1) % 4], B[(q + 1) % 4], B[q]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh_obj("rib", bm, "M_ceiling", R)
    for phi in ring_phis:
        rr_ = (dome_r - 0.02) * math.sin(phi)
        z = zc + (dome_r - 0.02) * math.cos(phi)
        # horizontal ring rib, approximated by a ring sitting on the shell
        ring(R, "M_ceiling", 0, 0, z - 0.17, z + 0.17, rr_ - 0.34 * math.sin(phi), rr_, seg=nmer * 4, name="ringrib")
    # oculus rim
    zt = zc + dome_r * math.cos(top_phi)
    ring(R, "M_bronze", 0, 0, zt - 0.25, zt + 0.75, oc - 0.08, oc + 0.15, seg=96, name="oculusrim")
    # central plinth for MONTRA (white marble, round) with brass band; the medallion and furnace are three.js
    cyl(R, "M_marble_white", 0, 0, 0, 0.16, 2.05, 96, "cbase")
    cyl(R, "M_marble_black", 0, 0, 0.16, 1.15, 1.6, 96, "cplinth")
    ring(R, "M_brass", 0, 0, 0.95, 1.0, 1.598, 1.625, seg=128, name="cband")
    cyl(R, "M_marble_black", 0, 0, 1.15, 1.25, 1.68, 96, "ctop")
    obstacle(-2.05, -2.05, 2.05, 2.05, pad=0.4)
    LAYOUT["exhibits"].append({"room": R, "wing": "rotunda", "kind": "rotunda", "slot": 0, "pos": T(0, 0, 1.25), "face": [0, 0, 1], "size": 3.2,
                               "view": T(0, -6.2, 1.62)})
    # moon through the oculus + dim sky
    sun = bpy.data.lights.new("moon", "SUN")
    sun.energy = 2.2
    sun.color = (0.70, 0.78, 1.0)
    sun.angle = math.radians(1.2)
    so = bpy.data.objects.new("moon", sun)
    SC.collection.objects.link(so)
    so.rotation_euler = (math.radians(14), math.radians(-6), 0)
    # warm uplight hidden on the cornice, washing the dome
    for k in range(12):
        a = k * math.pi / 6
        lo = area(10.0 * math.cos(a), 10.0 * math.sin(a), H + 0.4, 3.6, 0.3, 900)
        lo.rotation_euler = (Vector((2.0 * math.cos(a), 2.0 * math.sin(a), H + 10.5)) - lo.location).to_track_quat("-Z", "Y").to_euler()
    # key lights on MONTRA from four high points
    for a in (math.radians(250), math.radians(290), math.radians(70), math.radians(110)):
        spot(R, 8 * math.cos(a), 8 * math.sin(a), 11.5, 0, 0, 1.4, 1800, size_deg=22, blend=0.5, radius=0.2)
    # torchères in the four diagonal bays (bronze stands with a warm glass top)
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        x, y = 9.6 * math.cos(a), 9.6 * math.sin(a)
        cyl(R, "M_bronze", x, y, 0, 0.08, 0.32, 32, "tbase")
        cyl(R, "M_bronze", x, y, 0.08, 2.1, 0.045, 16, "tstem")
        cyl(R, "M_bronze", x, y, 2.1, 2.3, 0.08, 32, "tcup", r2=0.34)
        cyl(R, "M_emit_warm", x, y, 2.28, 2.3, 0.32, 32, "tglow")
        pl = bpy.data.lights.new("torch", "POINT")
        pl.energy = 260
        pl.color = (1.0, 0.75, 0.5)
        pl.shadow_soft_size = 0.3
        po = bpy.data.objects.new("torch", pl)
        SC.collection.objects.link(po)
        po.location = (x, y, 2.55)
        obstacle(x - 0.35, y - 0.35, x + 0.35, y + 0.35)
    LAYOUT["walk"].append({"type": "circle", "x": 0, "z": 0, "r": r - 0.55})
    # passages through the drum, with labels over each door (inside the rotunda)
    portal(R, 0, -(r + rt / 2), "y", 6.0, openH, depth=rt + 0.3)
    portal(R, 0, (r + rt / 2), "y", 6.0, openH, depth=rt + 0.3, label="THE VAULT", label_side=-1)
    portal(R, (r + rt / 2), 0, "x", 6.0, openH, depth=rt + 0.3, label="THE TRADING FLOOR", label_side=-1)
    portal(R, -(r + rt / 2), 0, "x", 6.0, openH, depth=rt + 0.3, label="THE AI WING", label_side=1)
    for (x0, y0, x1, y1) in ((-3, -13.6, 3, -9.4), (-3, 9.4, 3, 13.6), (9.4, -3, 13.6, 3), (-13.6, -3, -9.4, 3)):
        walk_rect(x0, y0, x1, y1, pad=0.5)


# ----------------------------------------------------------------------------------------------------------- 3. the Vault (grand hall)
def build_hall():
    R = "hall"
    x0, x1, y0, y1, H = -7.0, 7.0, 12.6, 60.0, ROOM_H[R]
    LAYOUT["rooms"][R] = {"name": "The Vault", "bounds": [x0, y0, x1, y1]}
    box(R, "M_floor", x0, y0 - 0.2, -0.3, x1, y1, 0, "floor")
    for xx in (-1.6, 1.6):
        box(R, "M_brass", xx - 0.03, y0, 0, xx + 0.03, y1 - 1.0, 0.004, "hallinlay")
    door_y, door_w = 35.5, 5.0
    for s in (-1, 1):
        xw0, xw1 = (x0 - WALL_T, x0) if s < 0 else (x1, x1 + WALL_T)
        box(R, "M_stone", xw0, y0, 0, xw1, door_y - door_w / 2, H, "wall")
        box(R, "M_stone", xw0, door_y + door_w / 2, 0, xw1, y1, H, "wall")
        box(R, "M_stone", xw0, door_y - door_w / 2, 6.0, xw1, door_y + door_w / 2, H, "wallover")
    # south wall (with the opening from the rotunda) and north wall with the deep niche
    box(R, "M_stone", x0 - WALL_T, y0 - 0.6, 0, -3.0, y0, H, "southL")
    box(R, "M_stone", 3.0, y0 - 0.6, 0, x1 + WALL_T, y0, H, "southR")
    box(R, "M_stone", -3.0, y0 - 0.6, 7.2, 3.0, y0, H, "southover")
    nw, nd = 6.0, 3.2
    box(R, "M_stone", x0 - WALL_T, y1, 0, -nw / 2, y1 + 0.8, H, "northL")
    box(R, "M_stone", nw / 2, y1, 0, x1 + WALL_T, y1 + 0.8, H, "northR")
    box(R, "M_stone", -nw / 2, y1, 7.6, nw / 2, y1 + 0.8, H, "northover")
    box(R, "M_plaster_dark", -nw / 2 - 0.8, y1 + nd, 0, nw / 2 + 0.8, y1 + nd + 0.6, 7.6, "nicheback")
    box(R, "M_plaster_dark", -nw / 2 - 0.8, y1, 0, -nw / 2, y1 + nd, 7.6, "nicheL")
    box(R, "M_plaster_dark", nw / 2, y1, 0, nw / 2 + 0.8, y1 + nd, 7.6, "nicheR")
    box(R, "M_ceiling", -nw / 2 - 0.8, y1, 7.6, nw / 2 + 0.8, y1 + nd + 0.6, 8.0, "nichetop")
    box(R, "M_floor", -nw / 2, y1, -0.3, nw / 2, y1 + nd, 0.0, "nichefloor")
    text(R, "M_brass", "EXHIBIT OF THE DAY", 0, y1 + nd - 0.005, 5.3, 0.30, rot_z=0, depth=0.01, name="dailytitle")
    spot(R, 0, y1 - 0.2, 7.4, 0, y1 + 1.6, 1.4, 1600, size_deg=34, blend=0.6, radius=0.15)
    area(0, y1 + nd - 0.3, 7.5, 5.0, 0.4, 300, rot=(math.radians(-30), 0, 0))
    plinth(R, 0, y1 + 1.6, (0, -1), kind="daily", rank=-1, wing="daily")
    walk_rect(-nw / 2, y1 - 1.0, nw / 2, y1 + 0.5, pad=0.4)
    # pilasters between bays
    bays = [15.0, 20.5, 26.5, 32.0, 39.0, 44.5, 50.5, 56.0]
    for s in (-1, 1):
        xw = x0 if s < 0 else x1
        for yy in bays:
            box(R, "M_marble_white", min(xw, xw - s * 0.32), yy - 0.5, 0, max(xw, xw - s * 0.32), yy + 0.5, 0.4, "pbase")
            box(R, "M_marble_white", min(xw, xw - s * 0.24), yy - 0.4, 0.4, max(xw, xw - s * 0.24), yy + 0.4, H - 0.9, "pshaft")
            box(R, "M_marble_white", min(xw, xw - s * 0.32), yy - 0.5, H - 0.9, max(xw, xw - s * 0.32), yy + 0.5, H - 0.5, "pcap")
    skirting(R, [(x0, y0, x0, door_y - door_w / 2, 1, 0), (x0, door_y + door_w / 2, x0, y1, 1, 0),
                 (x1, y0, x1, door_y - door_w / 2, -1, 0), (x1, door_y + door_w / 2, x1, y1, -1, 0)])
    # entablature along both walls
    for s in (-1, 1):
        xw = x0 if s < 0 else x1
        box(R, "M_marble_white", min(xw, xw - s * 0.40), y0, H - 0.5, max(xw, xw - s * 0.40), y1, H, "entab")
        box(R, "M_brass", min(xw, xw - s * 0.41), y0, H - 0.53, max(xw, xw - s * 0.41), y1, H - 0.50, "entabbrass")
    # barrel vault with coffers (transverse + longitudinal ribs), Kahn-style light slit along the crown
    vr = 7.0
    slit = 0.45
    a_top = math.asin((slit / 2) / vr)
    bm = bmesh.new()
    nseg = 48
    vs_in, vs_out = [], []
    for side in (-1, 1):
        pass
    angles = list(np.linspace(0.0, math.pi / 2 - a_top, nseg // 2))
    for side in (-1, 1):
        rows = []
        for a in angles:
            xx = side * vr * math.cos(a)
            zz = H + vr * math.sin(a)
            xo = side * (vr + 0.6) * math.cos(a)
            zo = H + (vr + 0.6) * math.sin(a)
            rows.append((xx, zz, xo, zo))
        for k in range(len(rows) - 1):
            (ax, az, aox, aoz), (bx, bz, box_, boz) = rows[k], rows[k + 1]
            v = [bm.verts.new((ax, y0, az)), bm.verts.new((bx, y0, bz)), bm.verts.new((bx, y1, bz)), bm.verts.new((ax, y1, az)),
                 bm.verts.new((aox, y0, aoz)), bm.verts.new((box_, y0, boz)), bm.verts.new((box_, y1, boz)), bm.verts.new((aox, y1, aoz))]
            bm.faces.new((v[0], v[1], v[2], v[3]))
            bm.faces.new((v[4], v[7], v[6], v[5]))
            bm.faces.new((v[0], v[4], v[5], v[1]))
            bm.faces.new((v[3], v[2], v[6], v[7]))
        # slit edge
        ax, az, aox, aoz = rows[-1]
        v = [bm.verts.new((ax, y0, az)), bm.verts.new((ax, y1, az)), bm.verts.new((aox, y1, aoz)), bm.verts.new((aox, y0, aoz))]
        bm.faces.new(v)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = mesh_obj("vault", bm, "M_ceiling", R)
    for p in ob.data.polygons:
        p.use_smooth = abs(p.normal.y) < 0.5
    # end walls of the vault (lunettes)
    for yy, d in ((y0 - 0.6, 0.6), (y1, 0.8)):
        bm = bmesh.new()
        pts = [(vr * math.cos(a), H + vr * math.sin(a)) for a in np.linspace(0, math.pi, 64)]
        f1 = [bm.verts.new((x, yy, z)) for x, z in pts]
        f2 = [bm.verts.new((x, yy + d, z)) for x, z in pts]
        bm.faces.new(f1)
        bm.faces.new(list(reversed(f2)))
        for i in range(len(pts) - 1):
            bm.faces.new((f1[i], f2[i], f2[i + 1], f1[i + 1]))
        bm.faces.new((f1[-1], f2[-1], f2[0], f1[0]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh_obj("lunette", bm, "M_stone", R)
    # transverse ribs (arches) aligned with the pilasters, longitudinal ribs
    for yy in bays:
        pts = [(vr * math.cos(a), yy, H + vr * math.sin(a)) for a in np.linspace(0.02, math.pi - 0.02, 40)]
        bm = bmesh.new()
        rings_v = []
        for p in pts:
            p = Vector(p)
            inward = (Vector((0, yy, H)) - p).normalized()
            rings_v.append([bm.verts.new(p + Vector((0, -0.42, 0))), bm.verts.new(p + Vector((0, 0.42, 0))),
                            bm.verts.new(p + Vector((0, 0.42, 0)) + inward * 0.45), bm.verts.new(p + Vector((0, -0.42, 0)) + inward * 0.45)])
        for i in range(len(rings_v) - 1):
            A, B = rings_v[i], rings_v[i + 1]
            for q in range(4):
                bm.faces.new((A[q], A[(q + 1) % 4], B[(q + 1) % 4], B[q]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh_obj("arch", bm, "M_ceiling", R)
    for a in (math.radians(25), math.radians(50), math.radians(130), math.radians(155)):
        x, z = (vr - 0.02) * math.cos(a), H + (vr - 0.02) * math.sin(a)
        inward = Vector((-math.cos(a), 0, -math.sin(a)))
        side = Vector((math.sin(a), 0, -math.cos(a)))
        bm = bmesh.new()
        p0 = Vector((x, y0, z))
        p1 = Vector((x, y1, z))
        q = [p0 - side * 0.2, p0 + side * 0.2, p0 + side * 0.2 + inward * 0.3, p0 - side * 0.2 + inward * 0.3]
        q2 = [v + (p1 - p0) for v in q]
        A = [bm.verts.new(v) for v in q]
        B = [bm.verts.new(v) for v in q2]
        for i in range(4):
            bm.faces.new((A[i], A[(i + 1) % 4], B[(i + 1) % 4], B[i]))
        bm.faces.new(list(reversed(A)))
        bm.faces.new(B)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh_obj("lrib", bm, "M_ceiling", R)
    # the light slit: glowing glass strip above the opening, a lamp shining down through it
    box(R, "M_emit_panel", -slit / 2, y0, H + vr + 0.55, slit / 2, y1, H + vr + 0.6, "slitglow")
    area(0, (y0 + y1) / 2, H + vr + 0.4, 0.4, (y1 - y0), 5200, color=(1.0, 0.86, 0.66))
    # wall washers on the stone, hidden in the entablature
    for s in (-1, 1):
        area(s * 6.3, (y0 + y1) / 2, H - 0.7, 0.2, y1 - y0 - 2, 700, rot=(0, s * math.radians(150), 0))
    # exhibits: 10 vitrines (ranks 1-10 after MONTRA), 5 a side, facing the centre aisle
    ys = [17.75, 23.5, 29.25, 41.75, 47.5]
    k = 1
    for yy in ys:
        for s in (-1, 1):
            plinth(R, s * 4.5, yy, (-s, 0), kind="vitrine", rank=k, wing="vault")
            k += 1
    bench(R, 0, 23.5, along="y", length=3.0)
    bench(R, 0, 44.6, along="y", length=3.0)
    walk_rect(x0, y0 - 1.0, x1, y1)
    # side doors to the NE / NW rooms
    portal(R, x1 + WALL_T / 2, door_y, "x", door_w, 6.0, depth=WALL_T + 2.2, label="THE MEME WING", label_side=-1)
    portal(R, x0 - WALL_T / 2, door_y, "x", door_w, 6.0, depth=WALL_T + 2.2, label="THE BUILDERS' HALL", label_side=1)
    walk_rect(x1 - 1, door_y - door_w / 2, x1 + WALL_T + 3.0, door_y + door_w / 2, pad=0.5)
    walk_rect(x0 - WALL_T - 3.0, door_y - door_w / 2, x0 + 1, door_y + door_w / 2, pad=0.5)


# ----------------------------------------------------------------------------------------------------------- 4. the four wings
def build_wing(R, name, x0, y0, x1, y1, door, rows_axis):
    """door: (side, centre) side in 'W','E','S'. A gallery with a luminous ceiling, deep walls and 10 plinths."""
    H = ROOM_H[R]
    LAYOUT["rooms"][R] = {"name": name, "bounds": [x0, y0, x1, y1]}
    box(R, "M_floor", x0, y0, -0.3, x1, y1, 0, "floor")
    side, c, dw, dh = door
    # walls (with a door gap on one side)
    def wall_x(xw0, xw1, has_door):
        if has_door:
            box(R, "M_plaster_dark", xw0, y0 - WALL_T, 0, xw1, c - dw / 2, H, "wall")
            box(R, "M_plaster_dark", xw0, c + dw / 2, 0, xw1, y1 + WALL_T, H, "wall")
            box(R, "M_plaster_dark", xw0, c - dw / 2, dh, xw1, c + dw / 2, H, "wallover")
        else:
            box(R, "M_plaster_dark", xw0, y0 - WALL_T, 0, xw1, y1 + WALL_T, H, "wall")
    wall_x(x0 - WALL_T, x0, side == "W")
    wall_x(x1, x1 + WALL_T, side == "E")
    box(R, "M_plaster_dark", x0, y0 - WALL_T, 0, x1, y0, H, "wallS")
    box(R, "M_plaster_dark", x0, y1, 0, x1, y1 + WALL_T, H, "wallN")
    segs = [(x0, y0, x1, y0, 0, 1), (x0, y1, x1, y1, 0, -1)]
    segs += [(x0, y0, x0, y1, 1, 0)] if side != "W" else [(x0, y0, x0, c - dw / 2, 1, 0), (x0, c + dw / 2, x0, y1, 1, 0)]
    segs += [(x1, y0, x1, y1, -1, 0)] if side != "E" else [(x1, y0, x1, c - dw / 2, -1, 0), (x1, c + dw / 2, x1, y1, -1, 0)]
    skirting(R, segs, h=0.22)
    # brass picture rail
    for (a0, b0, a1, b1, nx, ny) in segs:
        if nx != 0:
            box(R, "M_brass", min(a0, a0 + nx * 0.03), b0, 3.95, max(a0, a0 + nx * 0.03), b1, 3.98, "rail")
        else:
            box(R, "M_brass", a0, min(b0, b0 + ny * 0.03), 3.95, a1, max(b0, b0 + ny * 0.03), 3.98, "rail")
    # ceiling: deep coffer grid with luminous fabric panels (Neues Museum / OMA light-ceiling)
    box(R, "M_ceiling", x0 - WALL_T, y0 - WALL_T, H + 1.2, x1 + WALL_T, y1 + WALL_T, H + 1.6, "roof")
    box(R, "M_ceiling", x0, y0, H, x1, y0 + 1.2, H + 1.2, "ceilband")
    box(R, "M_ceiling", x0, y1 - 1.2, H, x1, y1, H + 1.2, "ceilband")
    box(R, "M_ceiling", x0, y0, H, x0 + 1.2, y1, H + 1.2, "ceilband")
    box(R, "M_ceiling", x1 - 1.2, y0, H, x1, y1, H + 1.2, "ceilband")
    nx_, ny_ = int(round((x1 - x0 - 2.4) / 3.2)), int(round((y1 - y0 - 2.4) / 3.2))
    gx = (x1 - x0 - 2.4) / nx_
    gy = (y1 - y0 - 2.4) / ny_
    for i in range(nx_ + 1):
        xx = x0 + 1.2 + i * gx
        box(R, "M_ceiling", xx - 0.14, y0 + 1.2, H, xx + 0.14, y1 - 1.2, H + 1.2, "grid")
    for j in range(ny_ + 1):
        yy = y0 + 1.2 + j * gy
        box(R, "M_ceiling", x0 + 1.2, yy - 0.14, H, x1 - 1.2, yy + 0.14, H + 1.2, "grid")
    for i in range(nx_):
        for j in range(ny_):
            cx_, cy_ = x0 + 1.2 + (i + 0.5) * gx, y0 + 1.2 + (j + 0.5) * gy
            box(R, "M_emit_panel", cx_ - gx / 2 + 0.14, cy_ - gy / 2 + 0.14, H + 1.12, cx_ + gx / 2 - 0.14, cy_ + gy / 2 - 0.14, H + 1.15, "lightpanel")
            area(cx_, cy_, H + 1.05, gx - 0.3, gy - 0.3, 95, color=(1.0, 0.9, 0.78))
    # plinths: two rows of five facing the aisle
    if rows_axis == "x":   # rows run along x, aisle along x at y = mid
        mid = (y0 + y1) / 2
        xs = np.linspace(x0 + 4.5, x1 - 4.0, 5)
        k = 0
        for s in (-1, 1):
            for xx in xs:
                plinth(R, float(xx), mid + s * 4.4, (0, -s), rank=k, wing=R)
                k += 1
        bench(R, float((xs[1] + xs[2]) / 2), mid, along="x", length=2.8)
        bench(R, float((xs[3] + xs[4]) / 2), mid, along="x", length=2.8)
    walk_rect(x0, y0, x1, y1)
    # name on the wall facing the door
    if side == "W":
        text(R, "M_brass", name.upper(), x1 - 0.005, (y0 + y1) / 2, 5.2, 0.42, rot_z=-math.pi / 2, depth=0.01, name="roomname")
    elif side == "E":
        text(R, "M_brass", name.upper(), x0 + 0.005, (y0 + y1) / 2, 5.2, 0.42, rot_z=math.pi / 2, depth=0.01, name="roomname")
    # wall washers along the long walls
    for yy, ry in ((y0 + 0.9, math.radians(-150)), (y1 - 0.9, math.radians(150))):
        area((x0 + x1) / 2, yy, H - 0.2, x1 - x0 - 2, 0.2, 380, rot=(ry, 0, 0))


def build_wings():
    # east and west off the rotunda (passage x 12.6 -> 14)
    build_wing("east", "The Trading Floor", 14.0, -9.0, 46.0, 9.0, ("W", 0.0, 6.0, 7.2), "x")
    build_wing("west", "The AI Wing", -46.0, -9.0, -14.0, 9.0, ("E", 0.0, 6.0, 7.2), "x")
    # passages between rotunda and the wings
    for s, R in ((1, "east"), (-1, "west")):
        xa, xb = (10.2, 14.0) if s > 0 else (-14.0, -10.2)
        box(R, "M_stone", xa, -3.6, 0, xb, -3.0, 7.2, "passwall")
        box(R, "M_stone", xa, 3.0, 0, xb, 3.6, 7.2, "passwall")
        box(R, "M_stone", xa, -3.6, 7.2, xb, 3.6, 8.0, "passtop")
        box(R, "M_floor", xa, -3.0, -0.3, xb, 3.0, 0, "passfloor")
        walk_rect(xa - 1.0, -3.0, xb + 1.0, 3.0, pad=0.45)
        portal(R, s * 14.0, 0, "x", 6.0, 7.2, depth=WALL_T + 0.3)
    # NE / NW off the hall (passage x 8 -> 10)
    build_wing("ne", "The Meme Wing", 10.0, 26.0, 40.0, 45.0, ("W", 35.5, 5.0, 6.0), "x")
    build_wing("nw", "The Builders' Hall", -40.0, 26.0, -10.0, 45.0, ("E", 35.5, 5.0, 6.0), "x")
    for s, R in ((1, "ne"), (-1, "nw")):
        xa, xb = (8.0, 10.0) if s > 0 else (-10.0, -8.0)
        box(R, "M_stone", xa, 32.4, 0, xb, 33.0, 6.6, "passwall")
        box(R, "M_stone", xa, 38.0, 0, xb, 38.6, 6.6, "passwall")
        box(R, "M_stone", xa, 32.4, 6.0, xb, 38.6, 6.6, "passtop")
        box(R, "M_floor", xa, 33.0, -0.3, xb, 38.0, 0, "passfloor")


# ----------------------------------------------------------------------------------------------------------- world
def build_world():
    w = bpy.data.worlds.new("night")
    SC.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.006, 0.010, 0.022, 1)
    bg.inputs["Strength"].default_value = 1.0


build_vestibule()
build_rotunda()
build_hall()
build_wings()
build_world()

# ----------------------------------------------------------------------------------------------------------- join per room
bpy.ops.object.select_all(action="DESELECT")
ROOMS = {}
for room, objs in ROOM_PARTS.items():
    objs = [o for o in objs if o.name in bpy.data.objects]
    for o in SC.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = "R_" + room
    ob.data.name = "R_" + room
    # weld coincident verts of each part, keep sharp edges flat
    ROOMS[room] = ob
for room, objs in DETAIL_PARTS.items():
    for o in SC.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    d = bpy.context.view_layer.objects.active
    d.name = "D_" + room
    d.data.name = "D_" + room
print("rooms:", {k: len(v.data.polygons) for k, v in ROOMS.items()})

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "layout.json"), "w") as f:
    json.dump(LAYOUT, f, indent=1)

# ----------------------------------------------------------------------------------------------------------- preview mode: EEVEE stills, no bake
if PREVIEW:
    SC.render.engine = "BLENDER_EEVEE"
    SC.render.resolution_x, SC.render.resolution_y = 1280, 720
    SC.view_settings.view_transform = "AgX"
    cam = bpy.data.cameras.new("cam")
    cam.lens = 18
    co = bpy.data.objects.new("cam", cam)
    SC.collection.objects.link(co)
    SC.camera = co
    shots = {
        "vest": ((0, -34, 1.65), (0, -10, 2.4)),
        "rot": ((0, -9.5, 1.65), (0, 3, 6.0)),
        "dome": ((0, -2, 1.6), (0, 0.5, 20)),
        "hall": ((0, 14, 1.65), (0, 40, 4.5)),
        "east": ((16, 0, 1.65), (40, 0, 2.5)),
        "ne": ((11, 35.5, 1.65), (35, 35.5, 2.0)),
    }
    pv = os.path.join(HERE, "preview")
    os.makedirs(pv, exist_ok=True)
    for k, (p, t) in shots.items():
        co.location = p
        co.rotation_euler = (Vector(t) - Vector(p)).to_track_quat("-Z", "Y").to_euler()
        SC.render.filepath = os.path.join(pv, k + ".jpg")
        SC.render.image_settings.file_format = "JPEG"
        bpy.ops.render.render(write_still=True)
    sys.exit(0)

# ----------------------------------------------------------------------------------------------------------- bake
SC.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
for dev in ("OPTIX", "CUDA"):
    try:
        prefs.compute_device_type = dev
        prefs.get_devices()
        if any(d.type == dev for d in prefs.devices):
            break
    except TypeError:
        continue
for d in prefs.devices:
    d.use = d.type != "CPU"
SC.cycles.device = "GPU"
SC.cycles.samples = SAMPLES
SC.cycles.use_denoising = False
SC.cycles.max_bounces = 6
SC.cycles.diffuse_bounces = 4
SC.cycles.glossy_bounces = 2
SC.render.bake.margin = 12
SC.render.bake.use_clear = True
print("bake device:", prefs.compute_device_type, [d.name for d in prefs.devices if d.use])

# texel budget per room
RES_FOR = {"rotunda": RES * 2, "hall": RES * 2, "vestibule": RES, "east": RES, "west": RES, "ne": RES, "nw": RES}
SKIP_UV = {"M_emit_warm", "M_emit_panel"}


def uv_unwrap(ob):
    for o in SC.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0, area_weight=1.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(rotate=True, margin=0.0015)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake_room(room, ob):
    res = RES_FOR.get(room, RES)
    img = bpy.data.images.new("LM_" + room, res, res, float_buffer=True, alpha=False)
    for m in ob.data.materials:
        nt = m.node_tree
        n = nt.nodes.get("BAKE") or nt.nodes.new("ShaderNodeTexImage")
        n.name = "BAKE"
        n.image = img
        for x in nt.nodes:
            x.select = False
        n.select = True
        nt.nodes.active = n
    for o in SC.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, margin=12, use_clear=True)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(res, res, 4)[:, :, :3]
    # edge-aware denoise (5x5 bilateral on luminance): smooths sampling noise, keeps the edges of light pools and shadows
    lum = px.mean(axis=2) + 1e-4
    acc = np.zeros_like(px)
    wsum = np.zeros_like(lum)
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            sh = np.roll(np.roll(px, dy, 0), dx, 1)
            ls = np.roll(np.roll(lum, dy, 0), dx, 1)
            w = np.exp(-((ls - lum) / (0.22 * lum + 0.01)) ** 2) * math.exp(-(dx * dx + dy * dy) / (2 * 1.6 ** 2))
            acc += sh * w[:, :, None]
            wsum += w
    px = acc / wsum[:, :, None]
    scale = float(np.percentile(px, 99.7)) * 1.15 + 1e-6
    enc = np.clip(px / scale, 0, 1) ** (1 / 2.2)
    enc = enc + (np.random.rand(*enc.shape).astype(np.float32) - 0.5) / 255.0
    out = np.ones((res, res, 4), dtype=np.float32)
    out[:, :, :3] = np.clip(enc, 0, 1)
    png = bpy.data.images.new("PNG_" + room, res, res, alpha=False)
    png.pixels = out.ravel()
    path = os.path.join(OUT, "lm_" + room + ".png")
    png.filepath_raw = path
    png.file_format = "PNG"
    png.save()
    return scale


import time
scales = {}
for room, ob in ROOMS.items():
    uv_unwrap(ob)
for room, ob in ROOMS.items():
    if EXPORT_ONLY or (ONLY and room != ONLY):
        continue
    t = time.time()
    scales[room] = bake_room(room, ob)
    print("baked", room, round(time.time() - t, 1), "s scale", scales[room], flush=True)

prev = {}
sp = os.path.join(OUT, "lightmaps.json")
if os.path.exists(sp):
    prev = json.load(open(sp))
prev.update(scales)
json.dump(prev, open(sp, "w"), indent=1)

# ----------------------------------------------------------------------------------------------------------- export
for o in SC.objects:
    o.select_set(o.type == "MESH")
for m in bpy.data.materials:
    n = m.node_tree.nodes.get("BAKE") if m.node_tree else None
    if n:
        m.node_tree.nodes.remove(n)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "museum.glb"), export_format="GLB", use_selection=True,
                          export_texcoords=True, export_normals=True, export_materials="EXPORT",
                          export_lights=False, export_cameras=False, export_apply=True,
                          export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
                          export_draco_position_quantization=16, export_draco_texcoord_quantization=14, export_draco_normal_quantization=12)
print("done", OUT)
