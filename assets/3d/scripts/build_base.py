"""Base umanoide chibi condivisa: armatura comune, testa/corpo (pelle), scarpe, pesi.
Tutti i personaggi usano questa base; cambiano solo capelli, vestiti, palette e oggetti (characters/*.json)."""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix
from shared import geo, rig
from shared.rig import LM, arm_points, ARM_DIR

HEAD_C = LM["head_center"]
HEAD_R = LM["head_r"]


def head_deform(d, pos):
    dz = d.z
    if dz < 0:
        t = (-dz) ** 1.6
        pos.x *= (1 - 0.22 * t)
        pos.y *= (1 - 0.12 * t)
        pos.z *= (1 + 0.02 * t)
    # guance un po' piene
    pos.x *= 1 + 0.03 * math.exp(-((dz + 0.12) / 0.25) ** 2)
    return pos


SKIN_NC = HEAD_C + Vector((0.0, 0.085, 0.025))  # centro della "sfera di normali" del volto (dietro il centro della testa)


def skin_normal(p):
    """Normale personalizzata della pelle di testa e volto: miscela tra l'ellissoide della testa e una sfera
    centrata piu' indietro (SKIN_NC). Sul davanti le normali guardano in avanti -> il volto resta chiaro e
    l'ombra a gradino compare solo come falce sul lato lontano e sotto il mento; dietro e sopra vale l'ellissoide."""
    d = p - HEAD_C
    g = Vector((d.x / HEAD_R[0] ** 2, d.y / HEAD_R[1] ** 2, d.z / HEAD_R[2] ** 2)).normalized()
    s = (p - SKIN_NC).normalized()
    f = max(0.0, min(1.0, -g.y * 1.4))
    return (g * (1 - f) + s * f).normalized()


def build_head(ctx):
    bm = bmesh.new()
    geo.cubesphere(bm, HEAD_C, HEAD_R, res=10, deform=head_deform)
    for s in (1, -1):
        geo.cubesphere(bm, (s * 0.229, 0.01, 0.845), (0.013, 0.010, 0.024), res=3)
    ob = geo.make_object("head", bm, ctx["coll"], [ctx["mats"]["skin"]])
    rig.assign_all(ob, "head")
    # normali personalizzate lisce (terminatore toon pulito, identiche a quelle delle patch del volto)
    nrm = []
    for v in ob.data.vertices:
        d = v.co - HEAD_C
        q = (d.x / HEAD_R[0]) ** 2 + (d.y / HEAD_R[1]) ** 2 + (d.z / HEAD_R[2]) ** 2
        if abs(q - 1) < 0.15 or (abs(d.x) < 0.2 and d.z < 0):
            nrm.append(skin_normal(v.co))
        else:
            nrm.append(v.normal.copy())
    ob.data.normals_split_custom_set_from_vertices(nrm)
    return ob


def build_neck(ctx):
    bm = bmesh.new()
    pts = [Vector((0, 0, z)) for z in (0.585, 0.615, 0.645, 0.675)]
    geo.tube(bm, pts, [(0.040, 0.038)] * 4, seg=10, caps=("none", "none"))
    ob = geo.make_object("neck", bm, ctx["coll"], [ctx["mats"]["skin"]])
    rig.chain_weights(ob, [(0, 0, 0.585), (0, 0, 0.62), (0, 0, 0.68)], ["neck", "head"], h=0.5)
    # convenzione anime: il collo sotto la testa e' sempre in ombra -> normali verso il basso
    ob.data.normals_split_custom_set_from_vertices([Vector((0, -0.25, -1)).normalized()] * len(ob.data.vertices))
    return ob


def build_torso(ctx):
    bm = bmesh.new()
    zs = (0.34, 0.40, 0.46, 0.53, 0.59, 0.62)
    rad = [(0.100, 0.085), (0.105, 0.088), (0.108, 0.090), (0.108, 0.088), (0.100, 0.080), (0.060, 0.055)]
    geo.tube(bm, [Vector((0, 0, z)) for z in zs], rad, seg=10, caps=("flat", "flat"))
    ob = geo.make_object("torso", bm, ctx["coll"], [ctx["mats"]["skin"]])
    rig.chain_weights(ob, [(0, 0, 0.30), (0, 0, 0.46), (0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.66)],
                      ["hips", "spine_01", "spine_02", "neck"], h=0.3)
    return ob


def build_arms(ctx):
    out = []
    for side in "LR":
        S, E, W, T, d = arm_points(side)
        bm = bmesh.new()
        pts = [S - d * 0.02, S + d * 0.05, E - d * 0.025, E, E + d * 0.025, W - d * 0.04, W]
        rad = [0.040, 0.036, 0.031, 0.030, 0.030, 0.029, 0.028]
        geo.tube(bm, pts, rad, seg=8, caps=("flat", "flat"), up=Vector((0, 1, 0)))
        ob = geo.make_object(f"{side}_arm_skin", bm, ctx["coll"], [ctx["mats"]["skin"]])
        rig.chain_weights(ob, [S - d * 0.1, S, E, W], [f"{side}_clavicle", f"{side}_arm_upper", f"{side}_arm_lower"], h=[0.4, 0.28])
        out.append(ob)
    return out


def build_hands(ctx, scale=1.0):
    out = []
    for side in "LR":
        s = 1 if side == "L" else -1
        S, E, W, T, d = arm_points(side)
        bm = bmesh.new()
        c = W + d * 0.043
        palm = geo.cubesphere(bm, (0, 0, 0), (0.031 * scale, 0.024 * scale, 0.046 * scale), res=3)
        th = geo.cubesphere(bm, (-s * 0.026 * scale, -0.018, 0.012), (0.013, 0.013, 0.025), res=2)
        ang = math.atan2(d.x, -d.z)
        bmesh.ops.rotate(bm, verts=bm.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(-ang * 1.0 * (1), 3, "Y") if False else Matrix.Rotation(ang * -1, 3, "Y"))
        bmesh.ops.translate(bm, verts=bm.verts[:], vec=c)
        # v3: con i guanti (characters/<id>.json -> "gloves") la mano usa il materiale del guanto
        ob = geo.make_object(f"{side}_hand", bm, ctx["coll"], [ctx.get("hand_mat") or ctx["mats"]["skin"]])
        rig.assign_all(ob, f"{side}_hand")
        out.append(ob)
    return out


def build_legs(ctx):
    out = []
    for side in "LR":
        s = 1 if side == "L" else -1
        x = LM["leg_x"] * s
        bm = bmesh.new()
        zs = [0.40, 0.33, 0.27, 0.235, 0.215, 0.195, 0.15, 0.10, 0.075]
        rad = [0.056, 0.054, 0.051, 0.049, 0.048, 0.047, 0.043, 0.040, 0.039]
        geo.tube(bm, [Vector((x, 0, z)) for z in zs], rad, seg=8, caps=("flat", "flat"))
        ob = geo.make_object(f"{side}_leg_skin", bm, ctx["coll"], [ctx["mats"]["skin"]])
        rig.chain_weights(ob, [(x, 0, 0.46), (x, 0, LM["hip_z"]), (x, 0, LM["knee_z"]), (x, 0, 0.075), (x, -0.1, 0.03)],
                          ["hips", f"{side}_leg_upper", f"{side}_leg_lower", f"{side}_foot"], h=[0.25, 0.3, 0.2])
        out.append(ob)
    return out


def build_shoes(ctx, cfg):
    out = []
    for side in "LR":
        s = 1 if side == "L" else -1
        x = LM["leg_x"] * s
        bm = bmesh.new()
        cen = Vector((x * 1.04, -0.040, 0.034))
        def deform(d, pos):
            # base piatta, punta arrotondata e un po' piu' larga, tallone stretto
            if pos.z < -0.034:
                pos.z = -0.034 - (-0.034 - pos.z) * 0.15
            front = max(0.0, -d.y)
            pos.x *= 1 + 0.10 * front
            if d.y > 0:
                pos.x *= 1 - 0.12 * d.y
            return pos
        geo.cubesphere(bm, cen, (0.064, 0.118, 0.060), res=4, deform=deform)
        bm.faces.ensure_lookup_table()
        for f in bm.faces:
            c = f.calc_center_median()
            if c.z < 0.014:
                f.material_index = 1  # suola
            elif c.y < -0.138 and c.z < 0.052 and c.z > 0.014:
                f.material_index = 2  # paracolpi / accento
        # suola leggermente piu' ampia
        for v in bm.verts:
            if v.co.z < 0.010:
                v.co.x = x * 1.04 + (v.co.x - x * 1.04) * 1.05
                v.co.y = cen.y + (v.co.y - cen.y) * 1.03
        M = ctx["mats"]
        ob = geo.make_object(f"{side}_shoe", bm, ctx["coll"], [M["shoe_upper"], M["shoe_sole"], M["shoe_accent"]])
        rig.assign_all(ob, f"{side}_foot")
        out.append(ob)
        # calza
        bm = bmesh.new()
        zs = [0.06, 0.09, 0.118, 0.138]
        geo.tube(bm, [Vector((x, 0.0, z)) for z in zs], [0.046, 0.045, 0.046, 0.050], seg=10, caps=("none", "flat"))
        ob2 = geo.make_object(f"{side}_sock", bm, ctx["coll"], [M["sock"]])
        rig.chain_weights(ob2, [(x, 0, 0.14), (x, 0, 0.075), (x, -0.1, 0.03)], [f"{side}_leg_lower", f"{side}_foot"], h=0.35)
        out.append(ob2)
    return out
