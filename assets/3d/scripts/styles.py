"""Libreria di stili per i personaggi: capelli, vestiti, oggetti. Selezionati dal file characters/<id>.json."""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix
from shared import geo, rig
from shared.rig import LM, arm_points
from build_base import HEAD_C, HEAD_R

C = HEAD_C
R = HEAD_R


def join(obs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


def cap_point(phi_deg, elev_deg, k=(1.07, 1.075, 1.08), out=0.0):
    ph, th = math.radians(phi_deg), math.radians(elev_deg)
    d = Vector((math.cos(th) * math.sin(ph), -math.cos(th) * math.cos(ph), math.sin(th)))
    p = Vector((C.x + R[0] * k[0] * d.x, C.y + R[1] * k[1] * d.y, C.z + R[2] * k[2] * d.z))
    n = Vector((d.x / R[0], d.y / R[1], d.z / R[2])).normalized()
    return p + n * out


def clump(bm, root, tip, bend, width, thick, mat=0, seg=4, up=None, tipr=0.0012, belly=0.25):
    root, tip, bend = Vector(root), Vector(tip), Vector(bend)
    mid = (root + tip) / 2 + bend
    pts, rad = [], []
    for i in range(seg + 1):
        t = i / seg
        p = (1 - t) ** 2 * root + 2 * (1 - t) * t * mid + t * t * tip
        prof = max(0.0, (1 - t)) ** 0.8 * (0.82 + 0.35 * math.sin(math.pi * min(1, t * 1.25)))
        prof = min(prof, 1.0)
        pts.append(p)
        rad.append((max(width * prof, tipr), max(thick * prof, tipr)))
    if up is None:
        up = (tip - root).cross(Vector((0, -1, 0)))
        if up.length < 1e-4:
            up = Vector((1, 0, 0))
    return geo.tube(bm, pts, rad, seg=5, caps=("flat", "none"), up=up, mat=mat)


# ---------------------------------------------------------------- CAPELLI
def hair_short_wavy_ahoge(ctx, cfg):
    coll, M = ctx["coll"], ctx["mats"]
    hc = cfg["hair"]
    mats = [M["hair"], M["hair_accent"], M["hair_hl"]]
    objs = []

    # --- calotta
    def wave(d, pos):
        ang = math.atan2(d.x, d.y)
        k = 1 + 0.018 * math.sin(7 * ang + 3 * d.z) * (1 - abs(d.z) * 0.5)
        pos.x *= k
        pos.y *= k
        return pos

    bm = bmesh.new()
    cc = Vector((C.x, C.y + 0.012, C.z + 0.014))
    kx, ky, kz = R[0] * 1.13, R[1] * 1.12, R[2] * 1.12
    geo.cubesphere(bm, cc, (kx, ky, kz), res=12, deform=wave)

    def cutf(dx, dy):
        ang = math.atan2(dx, dy)
        if dy < 0:
            cut = 0.26 + (0.40 - 0.26) * min(1, -dy) ** 0.9
        else:
            cut = 0.26 - (0.26 + 0.70) * min(1, dy) ** 1.2
        return cut + 0.05 * math.sin(5 * ang + 1.0)

    bm.verts.index_update()
    below = set()
    for v in bm.verts:
        c = v.co - cc
        dx, dy, dz = c.x / kx, c.y / ky, c.z / kz
        n = math.sqrt(dx * dx + dy * dy + dz * dz)
        dx, dy, dz = dx / n, dy / n, dz / n
        cut = cutf(dx, dy)
        if dz < cut:
            h = math.hypot(dx, dy)
            sc = math.sqrt(max(1e-6, 1 - cut * cut)) / max(h, 1e-6)
            v.co = cc + Vector((dx * sc * kx, dy * sc * ky, cut * kz))
            below.add(v.index)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    kill = []
    for f in bm.faces:
        if all(v.index in below for v in f.verts):
            kill.append(f)
        else:
            c = f.calc_center_median() - cc
            dx, dy, dz = c.x / kx, c.y / ky, c.z / kz
            if 0.52 < dz < 0.72 and dy < 0.55:
                f.material_index = 2
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    cap = geo.make_object("hair_cap", bm, coll, mats)
    # normali analitiche (ellissoide) -> terminatore toon pulito, senza gradini da tessellazione
    nrm = []
    for v in cap.data.vertices:
        d = v.co - cc
        nrm.append(Vector((d.x / kx ** 2, d.y / ky ** 2, d.z / kz ** 2)).normalized())
    ncap = len(nrm)
    rig.assign_all(cap, "head")
    objs.append(cap)

    # --- frangia: ciocche a punta
    bm = bmesh.new()
    spec = [  # phi, elev_root, elev_tip, sway(m), width, mat, out
        (-70, 50, 28, -0.006, 0.046, 0, 0.016),
        (-52, 56, 24, -0.012, 0.052, 0, 0.020),
        (-32, 60, 22, -0.004, 0.056, 0, 0.022),
        (-12, 62, 19, 0.010, 0.058, 0, 0.024),
        (8, 62, 23, 0.020, 0.054, 0, 0.022),
        (28, 58, 24, 0.016, 0.050, 0, 0.020),
        (44, 54, 8, 0.012, 0.030, 1 if hc.get("accent_lock") else 0, 0.030),
        (62, 48, 24, 0.010, 0.046, 0, 0.016),
    ]
    for phi, er, et, sway, w, m, out in spec:
        root = cap_point(phi, er, out=-0.01)
        tip = cap_point(phi, et, out=out)
        tip.x += sway
        n = cap_point(phi, (er + et) / 2, out=0.045) - cap_point(phi, (er + et) / 2, out=0)
        clump(bm, root, tip, n * 0.55, w, 0.020, mat=m, up=Vector((1, 0, 0)))
    # ciuffi sulla sommita'
    for phi, el, dx, dy, w in ((10, 78, 0.04, -0.02, 0.06), (-60, 72, -0.03, 0.01, 0.055), (90, 68, 0.03, 0.0, 0.06), (150, 70, 0.0, 0.05, 0.06)):
        root = cap_point(phi, el, out=-0.012)
        tip = cap_point(phi, el - 28, out=0.03) + Vector((dx, dy, 0.0))
        clump(bm, root, tip, Vector((0, -0.0, 0.03)), w, 0.014, mat=0, up=Vector((1, 0, 0)))
    # riflesso a "anello d'angelo": striscia pulita che segue la calotta (gloss anime)
    n = 28
    lo, hi = [], []
    for i in range(n + 1):
        ph = -58 + 112 * i / n
        el = 60 - 14 * (ph / 58) ** 2 + 4
        w = 4.4 * math.sin(math.pi * i / n) ** 0.9 + 0.15
        lo.append(cap_point(ph, el - w, out=0.013))
        hi.append(cap_point(ph, el + w, out=0.013))
    geo.grid_patch(bm, [lo, hi], mat=2, flip=True)
    bangs = geo.make_object("hair_bangs", bm, coll, mats)
    rig.assign_all(bangs, "head")
    objs.append(bangs)

    # --- ciocche laterali (con osso secondario)
    for side, bone in ((1, "hair_side_L"), (-1, "hair_side_R")):
        bm = bmesh.new()
        for phi, er, et, out, w in ((side * 72, 42, -8, 0.030, 0.050), (side * 92, 30, -14, 0.028, 0.050)):
            root = cap_point(phi, er, out=-0.012)
            tip = cap_point(phi, et, out=out)
            clump(bm, root, tip, Vector((side * 0.02, -0.02, 0)), w, 0.018, mat=0, up=Vector((0, 1, 0)))
        ob = geo.make_object(f"hair_side_{'L' if side == 1 else 'R'}", bm, coll, mats)
        rig.chain_weights(ob, [Vector((side * 0.17, 0, 1.0)), Vector((side * 0.20, 0.0, 0.90)), Vector((side * 0.22, -0.03, 0.74))],
                          ["head", bone], h=0.7)
        objs.append(ob)

    # --- nuca (osso hair_back)
    bm = bmesh.new()
    for phi, er, et, out, w in ((150, 25, -38, 0.025, 0.05), (172, 20, -45, 0.03, 0.055), (-168, 22, -42, 0.028, 0.055), (-146, 26, -34, 0.024, 0.05), (125, 30, -20, 0.02, 0.045), (-125, 30, -20, 0.02, 0.045)):
        root = cap_point(phi, er, out=-0.012)
        tip = cap_point(phi, et, out=out)
        clump(bm, root, tip, Vector((0, 0.025, -0.005)), w, 0.020, mat=0, up=Vector((1, 0, 0)))
    back = geo.make_object("hair_back", bm, coll, mats)
    rig.chain_weights(back, [Vector((0, 0.17, 1.0)), Vector((0, 0.18, 0.88)), Vector((0, 0.21, 0.72))], ["head", "hair_back"], h=0.8)
    objs.append(back)

    # --- ahoge
    bm = bmesh.new()
    pts = [Vector(p) for p in ((0.0, -0.005, 1.04), (0.004, -0.010, 1.075), (0.018, -0.018, 1.108), (0.044, -0.022, 1.136), (0.074, -0.020, 1.152), (0.100, -0.018, 1.150))]
    rad = [(0.026, 0.014), (0.025, 0.013), (0.022, 0.012), (0.018, 0.010), (0.011, 0.007), (0.0018, 0.0018)]
    geo.tube(bm, pts, rad, seg=6, caps=("flat", "none"), up=Vector((0, 1, 0)))
    ah = geo.make_object("hair_ahoge", bm, coll, mats)
    rig.chain_weights(ah, [Vector((0, 0, 1.0)), Vector((0.0, -0.01, 1.06)), Vector((0.02, -0.02, 1.10)), Vector((0.09, -0.02, 1.15))],
                      ["head", "hair_ahoge_01", "hair_ahoge_02"], h=[0.3, 0.4])
    objs.append(ah)
    hair = join(objs, "hair")
    me = hair.data
    me.update()
    allv = []
    for v in me.vertices:
        if v.index < ncap:
            d = v.co - cc
            allv.append(Vector((d.x / kx ** 2, d.y / ky ** 2, d.z / kz ** 2)).normalized())
        else:
            allv.append(v.normal.copy())
    me.normals_split_custom_set_from_vertices(allv)
    return hair


HAIR = {"short_wavy_ahoge": hair_short_wavy_ahoge}


# ---------------------------------------------------------------- VESTITI
def _union_bvh(obs):
    bm = bmesh.new()
    for ob in obs:
        tmp = bmesh.new()
        tmp.from_mesh(ob.data)
        tmp.transform(ob.matrix_world)
        me = bpy.data.meshes.new("tmp")
        tmp.to_mesh(me)
        tmp.free()
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
    from mathutils.bvhtree import BVHTree
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


def outfit_hoodie(ctx, cfg):
    coll, M = ctx["coll"], ctx["mats"]
    ot = cfg["outfit"]["top"]
    out = {}
    # corpo della felpa (oversize)
    bm = bmesh.new()
    zs = (0.330, 0.352, 0.395, 0.45, 0.51, 0.555, 0.588, 0.614, 0.632)
    rad = [(0.186, 0.152), (0.190, 0.154), (0.184, 0.150), (0.178, 0.144), (0.180, 0.141), (0.182, 0.134), (0.164, 0.120), (0.112, 0.094), (0.090, 0.080)]
    geo.tube(bm, [Vector((0, 0, z)) for z in zs], rad, seg=16, caps=("none", "none"))
    # bordo inferiore (fascia a costine)
    geo.tube(bm, [Vector((0, 0, z)) for z in (0.312, 0.338)], [(0.184, 0.150), (0.189, 0.153)], seg=16, caps=("none", "none"), mat=1)
    body = geo.make_object("hoodie", bm, coll, [M["hoodie"], M["hoodie_trim"]])
    rig.chain_weights(body, [(0, 0, 0.28), (0, 0, 0.46), (0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.66)],
                      ["hips", "spine_01", "spine_02", "neck"], h=0.3)
    parts = [body]
    # cappuccio: colletto spesso + sacca dietro
    bm = bmesh.new()
    ring = []
    n = 16
    for k in range(n):
        a = 2 * math.pi * k / n
        ring.append(Vector((0.100 * math.cos(a), 0.092 * math.sin(a) + 0.004, 0.640 - 0.012 * max(0, -math.sin(a)))))
    geo.tube(bm, ring, [(0.030, 0.026)] * n, seg=6, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)))
    geo.cubesphere(bm, (0, 0.092, 0.600), (0.105, 0.052, 0.075), res=4)
    hood = geo.make_object("hood", bm, coll, [M["hoodie"]])
    rig.chain_weights(hood, [(0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.68)], ["spine_02", "neck"], h=0.5)
    parts.append(hood)
    # lacci con puntali
    bm = bmesh.new()
    for s in (1, -1):
        pts = [Vector(p) for p in ((s * 0.038, -0.088, 0.628), (s * 0.043, -0.118, 0.585), (s * 0.052, -0.135, 0.530), (s * 0.050, -0.141, 0.480), (s * 0.049, -0.143, 0.455))]
        geo.tube(bm, pts, [0.0058] * 5, seg=6, caps=("round", "round"), mat=0)
        tipp = [Vector(p) for p in ((s * 0.0495, -0.1415, 0.466), (s * 0.049, -0.1425, 0.430))]
        geo.tube(bm, tipp, [0.0095, 0.0095], seg=6, caps=("round", "round"), mat=1)
    laces = geo.make_object("hoodie_strings", bm, coll, [M["strings"], M["string_tip"]])
    rig.chain_weights(laces, [(0, 0, 0.30), (0, 0, 0.46), (0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.66)],
                      ["hips", "spine_01", "spine_02", "neck"], h=0.3)
    parts.append(laces)
    # maniche
    for side in "LR":
        S, E, W, T, d = arm_points(side)
        s = 1 if side == "L" else -1
        rolled = ot.get("rolled_sleeve") == side
        bm = bmesh.new()
        if rolled:
            pts = [S - d * 0.03, S + d * 0.04, E - d * 0.03, E + d * 0.015]
            rad = [(0.070, 0.068), (0.068, 0.064), (0.066, 0.062), (0.066, 0.062)]
            geo.tube(bm, pts, rad, seg=10, caps=("round", "none"), up=Vector((0, 1, 0)))
            # risvolto spesso
            rp = [E + d * 0.012, E + d * 0.040]
            geo.tube(bm, rp, [(0.080, 0.078), (0.081, 0.079)], seg=12, caps=("round", "round"), up=Vector((0, 1, 0)), mat=1)
            rp2 = [E + d * 0.034, E + d * 0.058]
            geo.tube(bm, rp2, [(0.075, 0.073), (0.076, 0.074)], seg=12, caps=("round", "round"), up=Vector((0, 1, 0)), mat=1)
            bones = ["clav", "up", "lo"]
            pts_w = [S - d * 0.1, S, E, W]
        else:
            pts = [S - d * 0.03, S + d * 0.04, E - d * 0.03, E, E + d * 0.03, W - d * 0.05, W - d * 0.01]
            rad = [(0.070, 0.068), (0.068, 0.064), (0.066, 0.062), (0.066, 0.062), (0.066, 0.062), (0.064, 0.060), (0.050, 0.048)]
            geo.tube(bm, pts, rad, seg=10, caps=("round", "none"), up=Vector((0, 1, 0)))
            # polsino
            geo.tube(bm, [W - d * 0.035, W + d * 0.004], [(0.050, 0.048), (0.050, 0.048)], seg=10, caps=("none", "round"), up=Vector((0, 1, 0)), mat=1)
        sl = geo.make_object(f"{side}_sleeve", bm, coll, [M["hoodie"], M["hoodie_trim"]])
        rig.chain_weights(sl, [S - d * 0.1, S, E, W, T], [f"{side}_clavicle", f"{side}_arm_upper", f"{side}_arm_lower", f"{side}_hand"], h=[0.45, 0.25, 0.2])
        parts.append(sl)
    for p in parts:
        pass
    out["hoodie_parts"] = parts
    return out


def outfit_shorts(ctx, cfg):
    coll, M = ctx["coll"], ctx["mats"]
    parts = []
    bm = bmesh.new()
    # bacino
    zs = (0.275, 0.30, 0.345, 0.385, 0.42)
    rad = [(0.152, 0.120), (0.160, 0.126), (0.162, 0.128), (0.158, 0.126), (0.152, 0.122)]
    geo.tube(bm, [Vector((0, 0, z)) for z in zs], rad, seg=16, caps=("none", "flat"))
    pel = geo.make_object("shorts_pelvis", bm, coll, [M["shorts"]])
    # pesi: hips + gambe in base a x e z
    for g in ("hips", "L_leg_upper", "R_leg_upper"):
        pel.vertex_groups.new(name=g)
    for v in pel.data.vertices:
        x, z = v.co.x, v.co.z
        wl = rig._sstep(0.42, 0.33, z) * rig._sstep(0.015, 0.075, abs(x))
        wl = min(1.0, wl)
        pel.vertex_groups["hips"].add([v.index], 1 - wl, "REPLACE")
        pel.vertex_groups["L_leg_upper" if x > 0 else "R_leg_upper"].add([v.index], wl, "REPLACE")
    parts.append(pel)
    for side in "LR":
        s = 1 if side == "L" else -1
        x = LM["leg_x"] * s
        bm = bmesh.new()
        zs = (0.395, 0.34, 0.30, 0.275, 0.262)
        rad = [0.074, 0.078, 0.080, 0.081, 0.083]
        geo.tube(bm, [Vector((x, 0, z)) for z in zs], rad, seg=12, caps=("none", "none"))
        # risvolto orlo
        geo.tube(bm, [Vector((x, 0, z)) for z in (0.275, 0.248)], [0.0835, 0.0845], seg=12, caps=("none", "none"), mat=1)
        # tasca cargo
        bm2 = bmesh.new()
        geo.cubesphere(bm2, (0, 0, 0), (0.008, 0.030, 0.030), res=4)
        bmesh.ops.translate(bm2, verts=bm2.verts[:], vec=(x + s * 0.083, -0.005, 0.292))
        bm2.faces.ensure_lookup_table()
        for f in bm2.faces:
            f.material_index = 1
        tmp = bpy.data.meshes.new("t")
        bm2.to_mesh(tmp)
        bm2.free()
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        leg = geo.make_object(f"{side}_shorts_leg", bm, coll, [M["shorts"], M["shorts_trim"]])
        rig.chain_weights(leg, [(x, 0, 0.46), (x, 0, LM["hip_z"]), (x, 0, LM["knee_z"]), (x, 0, 0.075)],
                          ["hips", f"{side}_leg_upper", f"{side}_leg_lower"], h=[0.25, 0.2])
        parts.append(leg)
    return parts


def outfit_apron(ctx, cfg, host_objs):
    """Grembiule: patch conforme alla felpa/pantaloncini (raycast frontale), tasche e pennarelli."""
    coll, M = ctx["coll"], ctx["mats"]
    ap = cfg["outfit"]["apron"]
    bvh = _union_bvh(host_objs)
    def proj(x, z, off):
        hit = bvh.ray_cast(Vector((x, -1.0, z)), Vector((0, 1, 0)))
        if hit[0] is None:
            return Vector((x, -0.14, z))
        return hit[0] + hit[1] * off
    bm = bmesh.new()
    # sagoma: (z, mezza larghezza)
    prof = [(0.268, 0.100), (0.30, 0.104), (0.38, 0.108), (0.455, 0.108), (0.49, 0.092), (0.52, 0.074), (0.545, 0.060), (0.575, 0.056)]
    ncol = 11
    rows = []
    for z, hw in prof:
        row = []
        for i in range(ncol):
            u = -1 + 2 * i / (ncol - 1)
            row.append(proj(u * hw, z, 0.0075))
        rows.append(row)
    geo.grid_patch(bm, rows, mat=0)
    # tasche
    def pocket(x0, x1, z0, z1, mat=1, off=0.0145):
        r = []
        for zz in (z0, (z0 + z1) / 2, z1):
            r.append([proj(x0 + (x1 - x0) * i / 4, zz, off) for i in range(5)])
        geo.grid_patch(bm, r, mat=mat)
    pocket(-0.090, -0.016, 0.338, 0.418)
    pocket(0.016, 0.090, 0.338, 0.418)
    pocket(0.018, 0.074, 0.470, 0.516, off=0.0135)  # taschino sul petto
    # fascia in vita
    # spalline verso il collo
    for s in (1, -1):
        p0 = proj(s * 0.050, 0.566, 0.009)
        pts = [p0, proj(s * 0.050, 0.600, 0.010), Vector((s * 0.056, -0.096, 0.640))]
        geo.tube(bm, pts, [(0.0075, 0.0035)] * 3, seg=6, caps=("flat", "flat"), up=Vector((1, 0, 0)), mat=2)
    # cinghia attorno al collo (dietro)
    ring = [Vector((0.100 * math.cos(2 * math.pi * k / 20), 0.093 * math.sin(2 * math.pi * k / 20) + 0.004, 0.668)) for k in range(20)]
    geo.tube(bm, ring, [(0.0035, 0.007)] * 20, seg=4, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=2)
    ob = geo.make_object("apron", bm, coll, [M["apron"], M["apron_pocket"], M["apron_strap"]])
    rig.chain_weights(ob, [(0, 0, 0.28), (0, 0, 0.46), (0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.70)],
                      ["hips", "spine_01", "spine_02", "neck"], h=0.3)
    # pennarelli nel taschino destro (dal punto di vista dello spettatore: sinistra del personaggio x>0)
    bm = bmesh.new()
    cols = ap.get("markers", [])
    for i, col in enumerate(cols):
        x = 0.032 + i * 0.016
        base = proj(x, 0.500, 0.012)
        tilt = (i - 1) * 0.012
        pts = [base + Vector((0, 0, -0.012)), base + Vector((tilt * 0.4, -0.004, 0.022)), base + Vector((tilt, -0.008, 0.054))]
        geo.tube(bm, pts, [0.0068, 0.0066, 0.0064], seg=6, caps=("flat", "flat"), mat=1 + i)  # corpo
        cap = [pts[2], pts[2] + Vector((tilt * 0.2, -0.002, 0.012))]
        geo.tube(bm, cap, [0.0064, 0.0042], seg=6, caps=("flat", "round"), mat=0)
    mk = geo.make_object("markers", bm, coll, [M["marker_cap"]] + [M[f"marker_{i}"] for i in range(len(cols))])
    rig.chain_weights(mk, [(0, 0, 0.28), (0, 0, 0.46), (0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.70)],
                      ["hips", "spine_01", "spine_02", "neck"], h=0.3)
    return [ob, mk]
