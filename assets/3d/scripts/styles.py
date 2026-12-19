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


# ---------------------------------------------------------------- CAPELLI (v2)
# Capelli anime a ciuffi grandi e morbidi: una calotta (volume) + ciocche a sezione lenticolare spazzate su un
# guscio ellissoidale. Normali: trasferite dal guscio liscio (equivalente a un Data Transfer da un ellissoide),
# miscelate al 30% con la normale liscia della sezione di ogni ciocca, cosi' il cel shading fa 2-3 bande nette
# il cui bordo segue le ciocche, senza tasselli. Highlight "angel ring": texture a banda stilizzata (zig-zag)
# mappata in UV sferiche dal centro del guscio (funziona uguale nel render e nel GLB).
SHELL_OFF = Vector((0.0, 0.012, 0.014))
SHELL_K = 1.10
RING_LAT = (47.0, 59.0)   # gradi di latitudine (dal centro del guscio) della banda di riflesso


def _dir(phi, el):
    ph, th = math.radians(phi), math.radians(el)
    return Vector((math.cos(th) * math.sin(ph), -math.cos(th) * math.cos(ph), math.sin(th)))


def shell_center():
    return C + SHELL_OFF


def sp(phi, el, k):
    """Punto sul guscio dei capelli (k = scala rispetto ai raggi della testa)."""
    d = _dir(phi, el)
    cc = shell_center()
    return Vector((cc.x + R[0] * k * d.x, cc.y + R[1] * k * d.y, cc.z + R[2] * k * d.z))


def shell_normal(p):
    d = p - shell_center()
    return Vector((d.x / R[0] ** 2, d.y / R[1] ** 2, d.z / R[2] ** 2)).normalized()


def _pkey(co):
    return (round(co[0], 5), round(co[1], 5), round(co[2], 5))


def _lerp_keys(keys, s):
    """keys: [(s, (phi, el, k)), ...] interpolazione Catmull-Rom monotona per tratti."""
    for i in range(len(keys) - 1):
        if keys[i][0] <= s <= keys[i + 1][0]:
            break
    s0, a = keys[i]
    s1, b = keys[i + 1]
    u = (s - s0) / max(1e-6, s1 - s0)
    u = u * u * (3 - 2 * u) * 0.35 + u * 0.65
    return tuple(a[j] + (b[j] - a[j]) * u for j in range(3))


def lock(bm, keys, width, thick, mat=0, rings=8, seg=6, tip_curl=0.0, nrm_store=None, belly=0.55):
    """Ciocca a sezione lenticolare lungo i keyframe (phi, el, k). Profilo: radice larga, pancia, punta aguzza.
    Registra in nrm_store {vert: normale} la normale miscelata guscio/sezione."""
    pts = []
    for i in range(rings + 1):
        s = i / rings
        phi, el, k = _lerp_keys(keys, s)
        pts.append(sp(phi, el, k))
    vs_all = []
    rings_v = []
    for i, p in enumerate(pts):
        s = i / rings
        a = pts[max(0, i - 1)]
        b = pts[min(rings, i + 1)]
        T = (b - a).normalized()
        Nn = shell_normal(p)
        B = T.cross(Nn).normalized()
        Nn = B.cross(T).normalized()
        prof = (1 - s) ** 1.25 * (0.80 + belly * math.sin(math.pi * min(1.0, s * 1.25)))
        prof = min(1.0, prof)
        w = max(width * prof, 0.0012)
        t = max(thick * min(1.0, prof * 1.1), 0.0012)
        # arricciatura della punta: sposta lateralmente gli ultimi anelli; la sezione sta tutta SOPRA la linea
        # guida (la faccia interna poggia sul guscio), cosi' la ciocca non entra mai nella testa e i suoi bordi
        # laterali restano visibili per le linee d'inchiostro
        p = p + B * (tip_curl * s ** 2.2) + Nn * (t * 0.95)
        pts[i] = p
        ring = []
        for kk in range(seg):
            ang = 2 * math.pi * kk / seg
            ca, sa = math.cos(ang), math.sin(ang)
            off = B * (w * ca) + Nn * (t * sa * (0.55 + 0.45 * abs(sa)))
            v = bm.verts.new(p + off)
            ring.append(v)
            if nrm_store is not None:
                sec = (B * (ca / max(w, 1e-4)) + Nn * (sa / max(t, 1e-4))).normalized()
                n = (shell_normal(v.co) * 0.70 + sec * 0.30)
                if n.dot(shell_normal(v.co)) < 0.25:  # la parte interna resta orientata come il guscio
                    n = shell_normal(v.co)
                nrm_store[_pkey(v.co)] = n.normalized()
        rings_v.append(ring)
    def face(vs, spine_pt):
        # avvolgimento verso l'esterno della ciocca (necessario per silhouette Freestyle e backface culling)
        n = (vs[1].co - vs[0].co).cross(vs[2].co - vs[0].co)
        c = sum((v.co for v in vs), Vector()) / len(vs)
        if n.dot(c - spine_pt) < 0:
            vs = list(reversed(vs))
        f = bm.faces.new(vs)
        f.material_index = mat
    for i in range(rings):
        for kk in range(seg):
            k2 = (kk + 1) % seg
            face([rings_v[i][kk], rings_v[i][k2], rings_v[i + 1][k2], rings_v[i + 1][kk]], (pts[i] + pts[i + 1]) / 2)
    # punta chiusa
    tipc = bm.verts.new(sum((v.co for v in rings_v[-1]), Vector()) / seg)
    if nrm_store is not None:
        nrm_store[_pkey(tipc.co)] = shell_normal(tipc.co)
    for kk in range(seg):
        k2 = (kk + 1) % seg
        face([rings_v[-1][kk], rings_v[-1][k2], tipc], pts[-1] - (pts[-1] - pts[-2]).normalized() * 0.01)
    return pts[-1]


def ring_image(name, base_hex, ring_hex, w=1024, h=512, lat=RING_LAT):
    """Texture dei capelli in UV sferiche: colore base + banda 'angel ring' a zig-zag (bordi netti)."""
    import numpy as np
    from shared.toon import hex_to_rgb
    base = np.array(hex_to_rgb(base_hex), dtype=np.float32)
    ringc = np.array(hex_to_rgb(ring_hex), dtype=np.float32)
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.colorspace_settings.name = "sRGB"
    u = (np.arange(w) + 0.5) / w
    v = (np.arange(h) + 0.5) / h
    phi = (u - 0.5) * 360.0           # 0 = fronte
    lat = (v - 0.5) * 180.0
    P, L = np.meshgrid(phi, lat)
    n = 15.0  # denti dello zig-zag lungo il giro
    saw = np.abs(((P / 360.0 * n) % 1.0) - 0.5) * 2.0       # 0..1 triangolare
    lo = lat[0] + 6.5 * saw
    hi = lat[1] + 1.8 * np.sin(np.radians(P) * 3.0)
    # banda piu' sottile sul retro (dove la vista e' meno frequente)
    back = np.clip((np.abs(P) - 110.0) / 50.0, 0.0, 1.0)
    hi = hi - back * 5.0
    m = ((L > lo) & (L < hi)).astype(np.float32)[..., None]
    col = base[None, None, :] * (1 - m) + ringc[None, None, :] * m
    # i pixel dell'immagine sono in spazio lineare quando l'immagine e' float; usiamo un'immagine byte sRGB
    def enc(x):
        return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(np.maximum(x, 1e-8), 1 / 2.4) - 0.055)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = enc(col)
    img.pixels = rgba.flatten().tolist()
    img.pack()
    return img


def _sph_uv(ob):
    """UV sferiche dal centro del guscio, con cucitura sul retro corretta faccia per faccia."""
    me = ob.data
    uvl = me.uv_layers.new(name="UVMap")
    cc = shell_center()
    for poly in me.polygons:
        us = []
        for li in poly.loop_indices:
            p = me.vertices[me.loops[li].vertex_index].co - cc
            d = Vector((p.x / R[0], p.y / R[1], p.z / R[2])).normalized()
            phi = math.atan2(d.x, -d.y)
            lat = math.asin(max(-1.0, min(1.0, d.z)))
            us.append((li, 0.5 + phi / (2 * math.pi), 0.5 + lat / math.pi))
        umin = min(u for _, u, _ in us)
        umax = max(u for _, u, _ in us)
        for li, u, v in us:
            if umax - umin > 0.5 and u < 0.5:
                u += 1.0
            uvl.data[li].uv = (u, v)


def hair_short_wavy_ahoge(ctx, cfg):
    coll, M = ctx["coll"], ctx["mats"]
    hc = cfg["hair"]
    mats = [M["hair"], M["hair_accent"]]
    objs = []
    cc = shell_center()

    # --- calotta (volume): guscio liscio tagliato lungo l'attaccatura
    def wave(d, pos):
        return pos

    bm = bmesh.new()
    kx, ky, kz = R[0] * SHELL_K, R[1] * SHELL_K, R[2] * SHELL_K
    geo.cubesphere(bm, cc, (kx, ky, kz), res=12, deform=wave)

    def cutf(dx, dy):
        if dy < 0:   # fronte: attaccatura alta, nascosta dietro le radici della frangia
            return 0.46 + 0.20 * min(1, -dy) ** 0.9
        return 0.46 - 1.10 * min(1, dy) ** 1.1   # retro: scende verso la nuca (coperta dalle ciocche)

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
    kill = [f for f in bm.faces if all(v.index in below for v in f.verts)]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    cap = geo.make_object("hair_cap", bm, coll, mats)
    rig.assign_all(cap, "head")
    objs.append(cap)

    # --- frangia: ciuffi larghi a punta morbida
    bm = bmesh.new()
    ns = {}
    accent = 1 if hc.get("accent_lock") else 0
    bangs = [  # radice (phi, el, k), meta', punta, larghezza, spessore, arricciatura, materiale
        ((-66, 70, 1.04), (-74, 46, 1.20), (-86, 26, 1.13), 0.060, 0.022, -0.014, 0),
        ((-42, 76, 1.04), (-46, 50, 1.21), (-52, 14, 1.08), 0.070, 0.024, -0.012, 0),
        ((-20, 80, 1.04), (-21, 52, 1.21), (-25, 22, 1.08), 0.068, 0.024, 0.006, 0),
        ((4, 80, 1.04), (5, 52, 1.21), (4, 9, 1.06), 0.072, 0.024, 0.012, 0),
        ((28, 78, 1.04), (31, 50, 1.21), (34, 19, 1.07), 0.068, 0.024, 0.010, 0),
        ((52, 72, 1.04), (60, 46, 1.20), (70, 24, 1.12), 0.062, 0.022, 0.014, 0),
    ]
    tips = []
    for r0, r1, r2, w, t, curl, m in bangs:
        tip = lock(bm, [(0, r0), (0.45, r1), (1, r2)], w, t, mat=m, tip_curl=curl, nrm_store=ns, rings=6)
        tips.append(tip)
    # ciocca d'accento (colore agente), sottile, sopra la frangia
    lock(bm, [(0, (40, 74, 1.07)), (0.45, (45, 48, 1.23)), (1, (49, 10, 1.10))], 0.030, 0.017, mat=accent, tip_curl=0.014, nrm_store=ns, belly=0.4, rings=6)
    # ciuffi di volume sulla sommita' e punte grafiche che escono dalla silhouette
    for r0, r1, r2, w, t, curl in (
        ((175, 86, 1.0), (80, 66, 1.23), (66, 40, 1.33), 0.074, 0.028, 0.02),
        ((-175, 86, 1.0), (-80, 66, 1.23), (-66, 40, 1.33), 0.074, 0.028, -0.02),
        ((180, 82, 1.0), (135, 58, 1.24), (112, 30, 1.34), 0.076, 0.028, 0.02),
        ((180, 82, 1.0), (-135, 58, 1.24), (-112, 30, 1.34), 0.076, 0.028, -0.02),
        ((150, 88, 1.0), (30, 84, 1.23), (16, 66, 1.30), 0.070, 0.026, 0.01),
        ((-150, 88, 1.0), (-30, 84, 1.23), (-22, 64, 1.29), 0.064, 0.026, -0.01),
        ((180, 84, 1.0), (170, 60, 1.24), (165, 28, 1.33), 0.074, 0.028, 0.0),
    ):
        lock(bm, [(0, r0), (0.5, r1), (1, r2)], w, t, mat=0, nrm_store=ns, belly=0.35, tip_curl=curl, rings=6)
    front = geo.make_object("hair_bangs", bm, coll, mats)
    # le normali delle ciocche sono salvate per posizione e riassegnate dopo il join
    rig.assign_all(front, "head")
    objs.append(front)
    pos_normals = {}
    def remember(store):
        pos_normals.update(store)
    remember(ns)

    # --- ciocche laterali (coprono le tempie, ossa secondarie), punte verso l'esterno
    for side, bone in ((1, "hair_side_L"), (-1, "hair_side_R")):
        bm = bmesh.new()
        ns = {}
        s_ = side
        # dietro l'occhio (il profilo resta libero), ciocche larghe con punte grafiche verso l'esterno
        lock(bm, [(0, (s_ * 90, 64, 1.04)), (0.45, (s_ * 96, 30, 1.19)), (1, (s_ * 94, -12, 1.12))], 0.078, 0.026, nrm_store=ns, tip_curl=-s_ * 0.010, rings=6, belly=0.45)
        lock(bm, [(0, (s_ * 108, 60, 1.04)), (0.45, (s_ * 114, 24, 1.20)), (1, (s_ * 116, -20, 1.21))], 0.082, 0.026, nrm_store=ns, tip_curl=s_ * 0.016, rings=6, belly=0.45)
        lock(bm, [(0, (s_ * 126, 58, 1.04)), (0.45, (s_ * 132, 20, 1.21)), (1, (s_ * 138, -24, 1.26))], 0.078, 0.026, nrm_store=ns, tip_curl=s_ * 0.020, rings=6, belly=0.45)
        remember(ns)
        ob = geo.make_object(f"hair_side_{'L' if side == 1 else 'R'}", bm, coll, mats)
        rig.chain_weights(ob, [Vector((side * 0.17, 0.02, 1.02)), Vector((side * 0.21, 0.0, 0.92)), Vector((side * 0.25, -0.01, 0.72))],
                          ["head", bone], h=0.7)
        objs.append(ob)

    # --- nuca (osso hair_back): due strati di ciuffi con punte che si aprono verso l'esterno
    bm = bmesh.new()
    ns = {}
    for ph, curl in ((146, 0.016), (166, 0.008), (-174, -0.006), (-154, -0.012), (-134, -0.016)):
        lock(bm, [(0, (ph, 56, 1.04)), (0.5, (ph, 6, 1.20)), (1, (ph + (10 if ph > 0 else -10), -40, 1.22))], 0.074, 0.026, nrm_store=ns, tip_curl=curl, rings=6)
    for ph in (156, -164, -144):
        lock(bm, [(0, (ph, 70, 1.06)), (0.5, (ph, 30, 1.23)), (1, (ph, -8, 1.30))], 0.066, 0.024, nrm_store=ns, rings=6)
    remember(ns)
    back = geo.make_object("hair_back", bm, coll, mats)
    rig.chain_weights(back, [Vector((0, 0.17, 1.0)), Vector((0, 0.20, 0.88)), Vector((0, 0.24, 0.70))], ["head", "hair_back"], h=0.8)
    objs.append(back)

    # --- ahoge
    bm = bmesh.new()
    pts = [Vector(p) for p in ((0.0, -0.005, 1.06), (0.004, -0.010, 1.095), (0.018, -0.018, 1.128), (0.044, -0.022, 1.156), (0.074, -0.020, 1.172), (0.100, -0.018, 1.170))]
    rad = [(0.024, 0.012), (0.023, 0.012), (0.021, 0.011), (0.017, 0.009), (0.010, 0.006), (0.0018, 0.0018)]
    geo.tube(bm, pts, rad, seg=6, caps=("flat", "none"), up=Vector((0, 1, 0)))
    ah = geo.make_object("hair_ahoge", bm, coll, mats)
    rig.chain_weights(ah, [Vector((0, 0, 1.0)), Vector((0.0, -0.01, 1.06)), Vector((0.02, -0.02, 1.10)), Vector((0.09, -0.02, 1.15))],
                      ["head", "hair_ahoge_01", "hair_ahoge_02"], h=[0.3, 0.4])
    objs.append(ah)
    hair = join(objs, "hair")
    me = hair.data
    me.update()
    # normali: guscio (calotta, ahoge) oppure miscela guscio/sezione memorizzata per le ciocche
    allv = []
    for v in me.vertices:
        n = pos_normals.get(_pkey(v.co))
        allv.append(n if n is not None else shell_normal(v.co))
    me.normals_split_custom_set_from_vertices(allv)
    _sph_uv(hair)
    # punte della frangia (x, z) per l'ombra stilizzata dei capelli sulla fronte
    ctx["bang_tips"] = [(t.x, t.z) for t in tips]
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
    zs = (0.330, 0.352, 0.395, 0.45, 0.51, 0.555, 0.585, 0.602, 0.612)
    rad = [(0.186, 0.146), (0.190, 0.148), (0.184, 0.143), (0.178, 0.136), (0.180, 0.132), (0.182, 0.126), (0.166, 0.116), (0.130, 0.106), (0.110, 0.098)]
    geo.tube(bm, [Vector((0, 0, z)) for z in zs], rad, seg=16, caps=("none", "none"))
    # bordo inferiore: fascia a costine come anello chiuso (orlo pulito e spesso, nessun bordo aperto)
    hem = [Vector((0.180 * math.cos(2 * math.pi * k / 20), 0.140 * math.sin(2 * math.pi * k / 20), 0.330)) for k in range(20)]
    geo.tube(bm, hem, [(0.0120, 0.0100)] * 20, seg=5, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=1)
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
        ring.append(Vector((0.120 * math.cos(a), 0.110 * math.sin(a) + 0.006, 0.612 - 0.008 * max(0, -math.sin(a)))))
    geo.tube(bm, ring, [(0.030, 0.026)] * n, seg=6, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)))
    geo.cubesphere(bm, (0, 0.140, 0.568), (0.100, 0.046, 0.054), res=4)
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
            geo.tube(bm, [W - d * 0.035, W + d * 0.004], [(0.050, 0.048), (0.050, 0.048)], seg=10, caps=("none", "none"), up=Vector((0, 1, 0)), mat=1)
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
        rad = [0.074, 0.076, 0.077, 0.077, 0.077]
        xo = x + s * 0.008
        geo.tube(bm, [Vector((xo, 0, z)) for z in zs], rad, seg=12, caps=("none", "none"))
        # risvolto dell'orlo: anello chiuso arrotolato (bordo pulito, niente lembi aperti)
        cuff = [Vector((xo + 0.076 * math.cos(2 * math.pi * k / 14), 0.076 * math.sin(2 * math.pi * k / 14), 0.262)) for k in range(14)]
        geo.tube(bm, cuff, [(0.0105, 0.0090)] * 14, seg=5, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=1)
        # tasca cargo
        bm2 = bmesh.new()
        geo.cubesphere(bm2, (0, 0, 0), (0.008, 0.030, 0.030), res=4)
        bmesh.ops.translate(bm2, verts=bm2.verts[:], vec=(xo + s * 0.078, -0.005, 0.292))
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
    HANG_Z = 0.352  # sotto questa quota il grembiule pende dritto (non si appoggia ai pantaloncini)

    def proj(x, z, off):
        zz = max(z, HANG_Z)
        hit = bvh.ray_cast(Vector((x, -1.0, zz)), Vector((0, 1, 0)))
        if hit[0] is None:
            p = Vector((x, -0.14, zz))
        else:
            p = hit[0] + Vector((0, -1, 0)) * off if z < HANG_Z else hit[0] + hit[1] * off
        if z < HANG_Z:
            p = Vector((p.x, p.y - 0.010 - (HANG_Z - z) * 0.30, z))  # scende dritto con una leggera svasatura
        return p
    bm = bmesh.new()
    # sagoma: (z, mezza larghezza)
    prof = [(0.272, 0.104), (0.30, 0.106), (0.38, 0.108), (0.455, 0.108), (0.49, 0.092), (0.52, 0.074), (0.545, 0.060), (0.575, 0.056)]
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
        pts = [p0, proj(s * 0.050, 0.598, 0.010), Vector((s * 0.062, -0.106, 0.624))]
        geo.tube(bm, pts, [(0.0075, 0.0035)] * 3, seg=6, caps=("flat", "flat"), up=Vector((1, 0, 0)), mat=2)
    # (v2) la cinghia attorno al collo e' coperta dal colletto del cappuccio: rimossa (toccava le maniche)
    ob = geo.make_object("apron", bm, coll, [M["apron"], M["apron_pocket"], M["apron_strap"]])
    rig.chain_weights(ob, [(0, 0, 0.28), (0, 0, 0.46), (0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.70)],
                      ["hips", "spine_01", "spine_02", "neck"], h=0.3)
    # pennarelli nella tasca in vita a destra del personaggio (v2: il petto resta libero per le braccia)
    bm = bmesh.new()
    cols = ap.get("markers", [])
    for i, col in enumerate(cols):
        x = -0.074 + i * 0.016
        base = proj(x, 0.405, 0.016)
        tilt = (i - 1) * 0.012
        pts = [base + Vector((0, 0, -0.012)), base + Vector((tilt * 0.4, -0.004, 0.022)), base + Vector((tilt, -0.008, 0.054))]
        geo.tube(bm, pts, [0.0068, 0.0066, 0.0064], seg=6, caps=("flat", "flat"), mat=1 + i)  # corpo
        cap = [pts[2], pts[2] + Vector((tilt * 0.2, -0.002, 0.012))]
        geo.tube(bm, cap, [0.0064, 0.0042], seg=6, caps=("flat", "round"), mat=0)
    mk = geo.make_object("markers", bm, coll, [M["marker_cap"]] + [M[f"marker_{i}"] for i in range(len(cols))])
    rig.chain_weights(mk, [(0, 0, 0.28), (0, 0, 0.46), (0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.70)],
                      ["hips", "spine_01", "spine_02", "neck"], h=0.3)
    return [ob, mk]


# =====================================================================================================================
# LIBRERIA v3 (personaggi della Fase 1): ciocche generiche, riccioli, trecce, capi parametrici, scarpe, accessori.
# Le funzioni di Kai qui sopra restano invariate (stile approvato).
# =====================================================================================================================
import build_base as _base
from shared.toon import shade as _shade


def strand(bm, pts, width, thick, mat=0, seg=6, nrm_store=None, belly=0.55, taper=1.25, n_shell=None, tip_min=0.0012,
           lift=0.95, flat_root=0.0):
    """Ciocca a sezione lenticolare lungo una polilinea 3D qualsiasi (anche staccata dal guscio, es. riccioli).
    I primi `n_shell` punti usano la normale del guscio come 'su' della sezione (la ciocca resta adagiata sulla
    testa); i successivi un trasporto parallelo (riccioli e trecce che escono dal guscio). Normali di shading come
    in lock(): 70% guscio + 30% sezione."""
    pts = [Vector(p) for p in pts]
    n = len(pts)
    n_shell = n if n_shell is None else n_shell
    rings_v, spine = [], []
    Nprev = None
    for i, p in enumerate(pts):
        s = i / (n - 1)
        a = pts[max(0, i - 1)]
        b = pts[min(n - 1, i + 1)]
        T = (b - a).normalized()
        if i < n_shell or Nprev is None:
            Nn = shell_normal(p)
        else:
            Nn = Nprev
        Nn = (Nn - T * Nn.dot(T))
        if Nn.length < 1e-6:
            Nn = Nprev if Nprev is not None else Vector((0, 0, 1))
        Nn.normalize()
        Nprev = Nn.copy()
        B = T.cross(Nn).normalized()
        prof = (1 - s) ** taper * (0.80 + belly * math.sin(math.pi * min(1.0, s * 1.25)))
        prof = min(1.0, max(prof, flat_root * (1 - s)))
        w = max(width * prof, tip_min)
        t = max(thick * min(1.0, prof * 1.1), tip_min)
        p = p + Nn * (t * lift)
        spine.append(p)
        ring = []
        for kk in range(seg):
            ang = 2 * math.pi * kk / seg + 0.13  # sfasamento: nessuna faccia esattamente di taglio (linee Freestyle infinite)
            ca, sa = math.cos(ang), math.sin(ang)
            off = B * (w * ca) + Nn * (t * sa * (0.55 + 0.45 * abs(sa)))
            v = bm.verts.new(p + off)
            ring.append(v)
            if nrm_store is not None:
                sec = (B * (ca / max(w, 1e-4)) + Nn * (sa / max(t, 1e-4))).normalized()
                sh = shell_normal(v.co)
                nn = (sh * 0.70 + sec * 0.30)
                if nn.dot(sh) < 0.25:
                    nn = sh
                nrm_store[_pkey(v.co)] = nn.normalized()
        rings_v.append(ring)

    def face(vs, spine_pt):
        nn = (vs[1].co - vs[0].co).cross(vs[2].co - vs[0].co)
        c = sum((v.co for v in vs), Vector()) / len(vs)
        if nn.dot(c - spine_pt) < 0:
            vs = list(reversed(vs))
        f = bm.faces.new(vs)
        f.material_index = mat
    for i in range(n - 1):
        for kk in range(seg):
            k2 = (kk + 1) % seg
            face([rings_v[i][kk], rings_v[i][k2], rings_v[i + 1][k2], rings_v[i + 1][kk]], (spine[i] + spine[i + 1]) / 2)
    tipc = bm.verts.new(sum((v.co for v in rings_v[-1]), Vector()) / seg)
    if nrm_store is not None:
        nrm_store[_pkey(tipc.co)] = shell_normal(tipc.co)
    for kk in range(seg):
        k2 = (kk + 1) % seg
        face([rings_v[-1][kk], rings_v[-1][k2], tipc], spine[-1] - (spine[-1] - spine[-2]).normalized() * 0.01)
    # tappo alla radice (chiude la ciocca: niente bordi aperti per le linee)
    rootc = bm.verts.new(sum((v.co for v in rings_v[0]), Vector()) / seg)
    if nrm_store is not None:
        nrm_store[_pkey(rootc.co)] = shell_normal(rootc.co)
    for kk in range(seg):
        k2 = (kk + 1) % seg
        face([rings_v[0][k2], rings_v[0][kk], rootc], spine[0] + (spine[1] - spine[0]).normalized() * 0.01)
    return spine


def shell_path(keys, rings):
    return [sp(*_lerp_keys(keys, i / rings)) for i in range(rings + 1)]


def curl_path(keys, rings=5, hook_r=0.020, hook_turn=230.0, twist=0.0, nh=3):
    """Percorso di un ricciolo: tratto sul guscio + uncino che si arrotola verso l'esterno (mai dentro la testa)."""
    pts = shell_path(keys, rings)
    p = pts[-1]
    T = (pts[-1] - pts[-2]).normalized()
    N = shell_normal(p)
    N = (N - T * N.dot(T)).normalized()
    B = T.cross(N).normalized()
    c = p + N * hook_r
    for j in range(1, nh + 1):
        a = math.radians(hook_turn) * j / nh
        r = hook_r * (1 - 0.30 * j / nh)
        pts.append(c + (-N * math.cos(a) + T * math.sin(a)) * r + B * (twist * j / nh))
    return pts, rings + 1


def hair_cap(coll, mats, cutf, k=SHELL_K, res=12, name="hair_cap"):
    """Calotta: guscio liscio tagliato lungo l'attaccatura (cutf(dx, dy) = quota normalizzata del taglio)."""
    cc = shell_center()
    bm = bmesh.new()
    kx, ky, kz = R[0] * k, R[1] * k, R[2] * k
    geo.cubesphere(bm, cc, (kx, ky, kz), res=res)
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
    kill = [f for f in bm.faces if all(v.index in below for v in f.verts)]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    cap = geo.make_object(name, bm, coll, mats)
    rig.assign_all(cap, "head")
    return cap


def finish_hair(objs, pos_normals, ctx, tips=None):
    hair = join(objs, "hair")
    me = hair.data
    me.update()
    allv = []
    for v in me.vertices:
        n = pos_normals.get(_pkey(v.co))
        allv.append(n if n is not None else shell_normal(v.co))
    me.normals_split_custom_set_from_vertices(allv)
    _sph_uv(hair)
    if tips:
        ctx["bang_tips"] = [(t.x, t.z) for t in tips]
    return hair


def _side_weights(ob, side, bone):
    rig.chain_weights(ob, [Vector((side * 0.17, 0.02, 1.02)), Vector((side * 0.21, 0.0, 0.92)), Vector((side * 0.25, -0.01, 0.72))],
                      ["head", bone], h=0.7)


def _back_weights(ob):
    rig.chain_weights(ob, [Vector((0, 0.17, 1.0)), Vector((0, 0.20, 0.88)), Vector((0, 0.24, 0.70))], ["head", "hair_back"], h=0.8)


# ---------------------------------------------------------------- CAPELLI: ricci corti (Nilo)
def hair_curly_short(ctx, cfg):
    """Ricci corti e morbidi: calotta + ~30 riccioli con uncino verso l'esterno. Frangia a riccioli piccoli e
    asimmetrica (riga a destra del personaggio), niente ricciolo isolato al centro della fronte."""
    coll, M = ctx["coll"], ctx["mats"]
    mats = [M["hair"], M["hair_accent"]]
    objs, pn = [], {}

    def cutf(dx, dy):
        if dy < 0:
            return 0.50 + 0.18 * min(1, -dy) ** 0.9
        return 0.46 - 1.05 * min(1, dy) ** 1.1
    objs.append(hair_cap(coll, mats, cutf, k=1.11))

    def add(bm, ns, r0, r1, r2, w, t, hook=0.020, turn=230, twist=0.0, rings=5):
        pts, nsh = curl_path([(0, r0), (0.5, r1), (1, r2)], rings=rings, hook_r=hook * 1.15, hook_turn=turn * 0.85, twist=twist)
        # riccioli piu' "pieni" delle ciocche lisce di Kai: sezione piu' tonda, punta meno affilata
        return strand(bm, pts, w, t * 1.40, seg=5, nrm_store=ns, n_shell=nsh, taper=0.75, belly=0.30, tip_min=0.0055)

    # --- frangia + sommita' (osso head)
    bm = bmesh.new()
    tips = []
    fringe = [  # radice, meta', punta (phi, el, k), larghezza, spessore, uncino, torsione
        ((-70, 66, 1.05), (-76, 46, 1.17), (-84, 26, 1.14), 0.050, 0.020, 0.020, -0.010),
        ((-48, 74, 1.05), (-52, 50, 1.18), (-58, 27, 1.13), 0.054, 0.021, 0.019, -0.008),
        ((-24, 78, 1.05), (-28, 54, 1.19), (-32, 30, 1.12), 0.052, 0.021, 0.018, 0.006),
        ((0, 80, 1.05), (4, 56, 1.19), (8, 33, 1.12), 0.050, 0.020, 0.017, 0.008),
        ((24, 80, 1.05), (30, 56, 1.19), (36, 29, 1.12), 0.054, 0.021, 0.019, 0.010),
        ((48, 76, 1.05), (56, 50, 1.18), (64, 24, 1.13), 0.054, 0.021, 0.020, 0.012),
        ((68, 68, 1.05), (76, 44, 1.17), (84, 18, 1.15), 0.050, 0.020, 0.020, 0.012),
    ]
    for r0, r1, r2, w, t, hk, tw in fringe:
        sp_ = add(bm, pn, r0, r1, r2, w, t, hook=hk, twist=tw)
        tips.append(sp_[len(sp_) // 2 + 1])
    # corona di riccioli che fanno la sagoma tonda e "a nuvola"
    for i in range(8):
        ph = -157.5 + i * 45
        add(bm, pn, (ph * 0.3, 84, 1.0), (ph, 66, 1.22), (ph + 16, 44, 1.27), 0.072, 0.026, hook=0.028, turn=210,
            twist=0.008 * (1 if i % 2 else -1), rings=5)
    for i in range(3):
        ph = -120 + i * 120
        add(bm, pn, (ph, 88, 1.0), (ph + 25, 78, 1.24), (ph + 50, 62, 1.30), 0.070, 0.025, hook=0.026, turn=220, rings=4)
    front = geo.make_object("hair_bangs", bm, coll, mats)
    rig.assign_all(front, "head")
    objs.append(front)
    # --- lati (ossa hair_side_*)
    for side, bone in ((1, "hair_side_L"), (-1, "hair_side_R")):
        bm = bmesh.new()
        for ph, el1, el2, hk in ((92, 26, -6, 0.020), (110, 22, -12, 0.021), (128, 20, -14, 0.022)):
            add(bm, pn, (side * ph, 60, 1.05), (side * (ph + 4), el1, 1.18), (side * (ph + 8), el2, 1.16), 0.056, 0.022,
                hook=hk, twist=0.010 * side)
        ob = geo.make_object(f"hair_side_{'L' if side == 1 else 'R'}", bm, coll, mats)
        _side_weights(ob, side, bone)
        objs.append(ob)
    # --- nuca (osso hair_back)
    bm = bmesh.new()
    for ph in (146, 168, -170, -148):
        add(bm, pn, (ph, 56, 1.05), (ph, 14, 1.19), (ph + (8 if ph > 0 else -8), -22, 1.16), 0.060, 0.023, hook=0.021,
            twist=0.008 if ph > 0 else -0.008)
    for ph in (157, 180, -158):
        add(bm, pn, (ph, 70, 1.06), (ph, 34, 1.22), (ph, 4, 1.24), 0.058, 0.023, hook=0.023)
    back = geo.make_object("hair_back", bm, coll, mats)
    _back_weights(back)
    objs.append(back)
    return finish_hair(objs, pn, ctx, tips)


HAIR["curly_short"] = hair_curly_short


# ---------------------------------------------------------------- VESTITI: helper
def body_tube(ctx, name, zs, rad, mats, hem=None, seg=16, weights="torso"):
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, z)) for z in zs], rad, seg=seg, caps=("none", "none"))
    if hem:
        z0, (hx, hy), (tw, th), mi = hem
        ring = [Vector((hx * math.cos(2 * math.pi * k / 20), hy * math.sin(2 * math.pi * k / 20), z0)) for k in range(20)]
        geo.tube(bm, ring, [(tw, th)] * 20, seg=5, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=mi)
    ob = geo.make_object(name, bm, ctx["coll"], mats)
    torso_weights(ob)
    return ob


def torso_weights(ob):
    rig.chain_weights(ob, [(0, 0, 0.28), (0, 0, 0.46), (0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.66)],
                      ["hips", "spine_01", "spine_02", "neck"], h=0.3)


def skirt_weights(ob, z_hip=0.40):
    """Capi lunghi (impermeabile, camice): sopra il bacino come il busto, sotto seguono le cosce a meta'
    (l'orlo largo non si apre con le gambe ma si sposta un po' con loro)."""
    torso_weights(ob)
    for g in ("L_leg_upper", "R_leg_upper"):
        if g not in ob.vertex_groups:
            ob.vertex_groups.new(name=g)
    for v in ob.data.vertices:
        z = v.co.z
        if z > z_hip:
            continue
        wl = rig._sstep(z_hip, z_hip - 0.14, z) * 0.35 * rig._sstep(0.0, 0.06, abs(v.co.x))
        if wl <= 0.003:
            continue
        gs = {ob.vertex_groups[g.group].name: g.weight for g in v.groups}
        for k in gs:
            ob.vertex_groups[k].add([v.index], gs[k] * (1 - wl), "REPLACE")
        ob.vertex_groups["L_leg_upper" if v.co.x > 0 else "R_leg_upper"].add([v.index], wl, "REPLACE")


def projector(objs):
    bvh = _union_bvh(objs)

    def proj(x, z, off, ydir=1):
        o = Vector((x, -1.0 * ydir, z))
        hit = bvh.ray_cast(o, Vector((0, ydir, 0)))
        if hit[0] is None:
            return Vector((x, -0.14 * ydir, z)), Vector((0, -ydir, 0))
        return hit[0] + hit[1] * off, hit[1]
    return proj


def patch(bm, proj, x0, x1, z0, z1, off, mat, nx=4, nz=2, ydir=1):
    x0, x1 = min(x0, x1), max(x0, x1)  # avvolgimento coerente (normali verso l'esterno: niente linee spurie)
    rows = []
    for j in range(nz + 1):
        zz = z0 + (z1 - z0) * j / nz
        rows.append([proj(x0 + (x1 - x0) * i / nx, zz, off, ydir)[0] for i in range(nx + 1)])
    if ydir < 0:
        rows = [list(reversed(r)) for r in rows]
    geo.grid_patch(bm, rows, mat=mat)


def button(bm, p, n, r, mat, depth=0.35):
    vs = geo.cubesphere(bm, (0, 0, 0), (r, r * depth, r), res=2, mat=mat)
    q = Vector((0, -1, 0)).rotation_difference(n)
    for v in vs:
        v.co = p + (q @ v.co)


def sleeves(ctx, mats, rad=(0.062, 0.058), cuff=(0.050, 0.047), cuff_mat=1, rolled=None, name="sleeve", cuff_len=0.035,
            flare=0.0):
    out = []
    for side in "LR":
        S, E, W, T, d = arm_points(side)
        bm = bmesh.new()
        if rolled == side:
            pts = [S - d * 0.03, S + d * 0.04, E - d * 0.03, E + d * 0.015]
            rr = [rad, rad, (rad[0] * 0.95, rad[1] * 0.95), (rad[0] * 0.95, rad[1] * 0.95)]
            geo.tube(bm, pts, rr, seg=10, caps=("round", "none"), up=Vector((0, 1, 0)))
            geo.tube(bm, [E + d * 0.010, E + d * 0.038], [(rad[0] * 1.13, rad[1] * 1.13)] * 2, seg=12, caps=("round", "round"),
                     up=Vector((0, 1, 0)), mat=cuff_mat)
        else:
            pts = [S - d * 0.03, S + d * 0.04, E - d * 0.03, E, E + d * 0.03, W - d * 0.05, W - d * 0.01]
            r_end = (rad[0] * (0.92 + flare), rad[1] * (0.92 + flare))
            rr = [rad, rad, rad, rad, rad, r_end, (cuff[0] * (1 + flare), cuff[1] * (1 + flare))]
            geo.tube(bm, pts, rr, seg=10, caps=("round", "none"), up=Vector((0, 1, 0)))
            geo.tube(bm, [W - d * cuff_len, W + d * 0.004], [(cuff[0] * (1 + flare), cuff[1] * (1 + flare))] * 2, seg=10,
                     caps=("none", "none"), up=Vector((0, 1, 0)), mat=cuff_mat)
        sl = geo.make_object(f"{side}_{name}", bm, ctx["coll"], mats)
        rig.chain_weights(sl, [S - d * 0.1, S, E, W, T], [f"{side}_clavicle", f"{side}_arm_upper", f"{side}_arm_lower", f"{side}_hand"],
                          h=[0.45, 0.25, 0.2])
        out.append(sl)
    return out


def collar_ring(bm, z, rx, ry, th, mat, n=16, front_drop=0.008, seg=6):
    ring = []
    for k in range(n):
        a = 2 * math.pi * k / n
        ring.append(Vector((rx * math.cos(a), ry * math.sin(a) + 0.006, z - front_drop * max(0, -math.sin(a)))))
    geo.tube(bm, ring, [th] * n, seg=seg, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=mat)


def v_front(bm, proj, z_v, z_top, hw_top, off, mat, nrow=4, ncol=5):
    """Pannello a V (maglia interna visibile nello scollo)."""
    rows = []
    for j in range(nrow + 1):
        z = z_v + (z_top - z_v) * j / nrow
        hw = 0.003 + (hw_top - 0.003) * ((z - z_v) / (z_top - z_v))
        rows.append([proj(-hw + 2 * hw * i / ncol, z, off)[0] for i in range(ncol + 1)])
    geo.grid_patch(bm, rows, mat=mat)


def edge_strip(bm, pts_xz, proj, off, w, t, mat):
    pts = [proj(x, z, off)[0] for x, z in pts_xz]
    # sezione piatta: t lungo la normale (verso lo spettatore), w di lato
    geo.tube(bm, pts, [(t, w)] * len(pts), seg=6, caps=("flat", "flat"), up=Vector((0, -1, 0)), mat=mat)


# ---------------------------------------------------------------- TOP: cardigan (Nilo)
def top_cardigan(ctx, cfg):
    """Cardigan morbido con scollo a V, maglia interna, bottoni, tasche applicate, polsini e orlo a costine."""
    T = ctx["tint"]
    t = cfg["outfit"]["top"]
    mat = ctx["mat"]
    m_main = mat("cardigan", t["color"], T["light"], lit=1.0)
    m_rib = mat("cardigan_rib", _shade(t["color"], 0.86), T["light"])
    m_inner = mat("shirt", t.get("inner", "#F6F2EA"), (0.80, 0.76, 0.90))
    m_btn = mat("button", t.get("buttons", "#7A5A3E"), (0.66, 0.56, 0.72), lit=1.2)
    zs = (0.300, 0.330, 0.370, 0.430, 0.490, 0.545, 0.578, 0.598, 0.610)
    rad = [(0.174, 0.140), (0.176, 0.141), (0.176, 0.139), (0.168, 0.131), (0.166, 0.125), (0.170, 0.121),
           (0.158, 0.112), (0.126, 0.102), (0.108, 0.095)]
    body = body_tube(ctx, "cardigan", zs, rad, [m_main, m_rib], hem=(0.300, (0.170, 0.137), (0.0115, 0.0095), 1))
    proj = projector([body])
    bm = bmesh.new()
    z_v = 0.468
    v_front(bm, proj, z_v, 0.606, 0.060, 0.0035, 0)
    # colletto della camicia: due punte sopra lo scollo
    for sgn in (1, -1):
        a = proj(sgn * 0.010, 0.600, 0.006)[0]
        b = proj(sgn * 0.052, 0.604, 0.006)[0]
        c = proj(sgn * 0.030, 0.572, 0.008)[0]
        f = bm.faces.new([bm.verts.new(a), bm.verts.new(b), bm.verts.new(c)] if sgn > 0 else [bm.verts.new(b), bm.verts.new(a), bm.verts.new(c)])
        f.material_index = 0
    # bordi a costine lungo la V e giu' fino all'orlo (il cardigan e' abbottonato sotto la V)
    for sgn in (1, -1):
        edge_strip(bm, [(sgn * 0.062, 0.606), (sgn * 0.040, 0.560), (sgn * 0.020, 0.510), (sgn * 0.006, z_v + 0.004)], proj,
                   0.0045, 0.0085, 0.0030, 1)
    edge_strip(bm, [(0.0, z_v), (0.0, 0.40), (0.0, 0.330)], proj, 0.0055, 0.0105, 0.0030, 1)
    for z in (0.448, 0.402, 0.356):
        p, n = proj(0.0, z, 0.0085)
        button(bm, p, n, 0.0072, 2)
    # tasche applicate sui fianchi
    for sgn in (1, -1):
        patch(bm, proj, sgn * 0.030, sgn * 0.100, 0.362, 0.428, 0.0065, 3, nx=3, nz=2)
    det = geo.make_object("cardigan_front", bm, ctx["coll"], [m_inner, m_rib, m_btn, m_main])
    torso_weights(det)
    ctx["outline_skip"].add("cardigan_front")
    sl = sleeves(ctx, [m_main, m_rib], rad=(0.064, 0.060), cuff=(0.050, 0.047), name="sleeve")
    # collo a costine
    bm = bmesh.new()
    collar_ring(bm, 0.608, 0.104, 0.093, (0.012, 0.010), 0, seg=4)
    col = geo.make_object("cardigan_collar", bm, ctx["coll"], [m_rib])
    rig.chain_weights(col, [(0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.68)], ["spine_02", "neck"], h=0.5)
    return [body, det, col] + sl


# ---------------------------------------------------------------- SCIARPA (Nilo)
def extra_scarf(ctx, cfg, ex):
    """Sciarpa morbida nel colore dell'agente: anello attorno al collo + due code davanti (una piu' lunga), righe
    chiare a maglia vicino alle estremita'."""
    mat = ctx["mat"]
    m = mat("scarf", ex["color"], (0.62, 0.60, 0.92), lit=1.15)
    m2 = mat("scarf_stripe", ex.get("stripe", "#F2ECDD"), (0.78, 0.74, 0.90))
    bm = bmesh.new()
    n = 15
    ring = []
    for k in range(n):
        a = 2 * math.pi * k / n
        ring.append(Vector((0.112 * math.cos(a), 0.104 * math.sin(a) + 0.008, 0.606 - 0.016 * max(0, -math.sin(a)) + 0.005 * math.cos(a))))
    geo.tube(bm, ring, [(0.034, 0.030)] * n, seg=7, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)))
    host = ctx.get("scarf_host") or [o for o in bpy.data.objects if o.name in ("cardigan", "raincoat", "labcoat")]
    proj = projector(host)
    for (x0, x1, zend, w) in ((-0.030, -0.052, 0.430, 0.030), (-0.072, -0.086, 0.470, 0.028)):
        pts = []
        for j in range(7):
            u = j / 6
            z = 0.585 + (zend - 0.585) * u
            x = x0 + (x1 - x0) * u
            p, nn = proj(x, z, 0.020 + 0.004 * u)
            pts.append(p)
        rad = [(0.010, w)] * 7
        geo.tube(bm, pts, rad, seg=6, caps=("flat", "flat"), up=Vector((0, -1, 0)), mat=0)
        for zz in (zend + 0.030, zend + 0.048):
            u = (zz - 0.585) / (zend - 0.585)
            x = x0 + (x1 - x0) * u
            p0, _ = proj(x, zz + 0.006, 0.020 + 0.004 * u)
            p1, _ = proj(x, zz - 0.006, 0.020 + 0.004 * u)
            geo.tube(bm, [p0, p1], [(0.0108, w * 1.04)] * 2, seg=6, caps=("flat", "flat"), up=Vector((0, -1, 0)), mat=1)
        # frange
        pe = pts[-1]
        for fx in (-0.66, -0.22, 0.22, 0.66):
            q = pe + Vector((fx * w, -0.002, 0.004))
            geo.tube(bm, [q, q + Vector((0, -0.001, -0.020))], [0.0040, 0.0026], seg=4, caps=("flat", "round"), mat=0)
    ob = geo.make_object("scarf", bm, ctx["coll"], [m, m2])
    rig.chain_weights(ob, [(0, 0, 0.30), (0, 0, 0.46), (0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.68)],
                      ["hips", "spine_01", "spine_02", "neck"], h=0.3)
    return [ob]


EXTRAS = {"scarf": extra_scarf}


# ---------------------------------------------------------------- PANTALONI a sigaretta (Nilo)
def bottom_slim_pants(ctx, cfg):
    T = ctx["tint"]
    b = cfg["outfit"]["bottom"]
    mat = ctx["mat"]
    m = mat("pants", b["color"], T["dark"], lit=1.25)
    m2 = mat("pants_trim", _shade(b["color"], 0.82), T["dark"], lit=1.2)
    parts = []
    bm = bmesh.new()
    zs = (0.262, 0.30, 0.345, 0.385, 0.42)
    rad = [(0.150, 0.118), (0.158, 0.124), (0.160, 0.126), (0.156, 0.124), (0.150, 0.120)]
    geo.tube(bm, [Vector((0, 0, z)) for z in zs], rad, seg=16, caps=("none", "flat"))
    pel = geo.make_object("pants_pelvis", bm, ctx["coll"], [m])
    for g in ("hips", "L_leg_upper", "R_leg_upper"):
        pel.vertex_groups.new(name=g)
    for v in pel.data.vertices:
        x, z = v.co.x, v.co.z
        wl = min(1.0, rig._sstep(0.42, 0.33, z) * rig._sstep(0.015, 0.075, abs(x)))
        pel.vertex_groups["hips"].add([v.index], 1 - wl, "REPLACE")
        pel.vertex_groups["L_leg_upper" if x > 0 else "R_leg_upper"].add([v.index], wl, "REPLACE")
    parts.append(pel)
    z_hem = b.get("hem_z", 0.100)
    for side in "LR":
        s = 1 if side == "L" else -1
        x = LM["leg_x"] * s
        xo = x + s * 0.006
        zs = (0.395, 0.34, 0.29, 0.24, 0.215, 0.19, 0.15, z_hem + 0.012, z_hem)
        rr = [0.073, 0.072, 0.068, 0.063, 0.062, 0.061, 0.057, 0.054, 0.054]
        bm = bmesh.new()
        geo.tube(bm, [Vector((xo, 0, z)) for z in zs], rr, seg=11, caps=("none", "none"))
        hem = [Vector((xo + 0.054 * math.cos(2 * math.pi * k / 11), 0.054 * math.sin(2 * math.pi * k / 11), z_hem)) for k in range(11)]
        geo.tube(bm, hem, [(0.0065, 0.0055)] * 11, seg=3, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=1)
        # piega stirata davanti (linea netta per l'inchiostro)
        crease = [Vector((xo, -0.068, 0.34)), Vector((xo, -0.060, 0.24)), Vector((xo, -0.054, 0.15)), Vector((xo, -0.052, z_hem + 0.012))]
        geo.tube(bm, crease, [(0.0025, 0.0018)] * 4, seg=4, caps=("flat", "flat"), mat=1)
        leg = geo.make_object(f"{side}_pants_leg", bm, ctx["coll"], [m, m2])
        rig.chain_weights(leg, [(x, 0, 0.46), (x, 0, LM["hip_z"]), (x, 0, LM["knee_z"]), (x, 0, 0.075)],
                          ["hips", f"{side}_leg_upper", f"{side}_leg_lower"], h=[0.25, 0.2])
        parts.append(leg)
    return parts


# ---------------------------------------------------------------- SCARPE
def _sock(ctx, side, col_key, z_top=0.138):
    s = 1 if side == "L" else -1
    x = LM["leg_x"] * s
    bm = bmesh.new()
    zs = [0.058, 0.09, 0.118, z_top]
    geo.tube(bm, [Vector((x, 0.004, z)) for z in zs], [0.040, 0.043, 0.045, 0.048], seg=10, caps=("flat", "flat"))
    ob = geo.make_object(f"{side}_sock", bm, ctx["coll"], [ctx["mats"][col_key]])
    rig.chain_weights(ob, [(x, 0, 0.14), (x, 0, 0.075), (x, -0.1, 0.03)], [f"{side}_leg_lower", f"{side}_foot"], h=0.35)
    return ob


def shoes_loafer(ctx, cfg):
    """Mocassini bassi in pelle: punta arrotondata, suola sottile, fascetta sul collo del piede; calzino a vista."""
    sh = cfg["outfit"]["shoes"]
    mat = ctx["mat"]
    m_up = mat("shoe_upper", sh["upper"], (0.62, 0.56, 0.86), lit=1.3)
    m_so = mat("shoe_sole", sh["sole"], (0.70, 0.66, 0.86), lit=1.4)
    m_ac = mat("shoe_accent", sh.get("accent", _shade(sh["upper"], 0.75)), (0.66, 0.58, 0.82), lit=1.3)
    mat("sock", cfg["outfit"].get("socks", "#EDE6D7"), (0.78, 0.74, 0.90))
    out = []
    for side in "LR":
        s = 1 if side == "L" else -1
        x = LM["leg_x"] * s
        bm = bmesh.new()
        cen = Vector((x * 1.03, -0.026, 0.028))

        def deform(d, pos):
            if pos.z < -0.026:
                pos.z = -0.026 - (-0.026 - pos.z) * 0.12
            front = max(0.0, -d.y)
            pos.x *= 1 + 0.06 * front
            pos.z *= 1 - 0.30 * front * max(0.0, d.z)
            return pos
        geo.cubesphere(bm, cen, (0.058, 0.114, 0.046), res=4, deform=deform)
        for f in bm.faces:
            c = f.calc_center_median()
            if c.z < 0.008:
                f.material_index = 1
            elif -0.084 < c.y < -0.040 and c.z > 0.040:
                f.material_index = 2
        for v in bm.verts:
            if v.co.z < 0.006:
                v.co.x = cen.x + (v.co.x - cen.x) * 1.05
                v.co.y = cen.y + (v.co.y - cen.y) * 1.03
        ob = geo.make_object(f"{side}_shoe", bm, ctx["coll"], [m_up, m_so, m_ac])
        rig.assign_all(ob, f"{side}_foot")
        out.append(ob)
        out.append(_sock(ctx, side, "sock", z_top=0.128))
    return out


def ankles(ctx, cfg):
    return []


SHOES = {"sneaker": _base.build_shoes, "loafer": shoes_loafer}
TOPS = {"hoodie_oversize": lambda ctx, cfg: outfit_hoodie(ctx, cfg)["hoodie_parts"], "cardigan": top_cardigan}
BOTTOMS = {"cargo_shorts": outfit_shorts, "slim_pants": bottom_slim_pants}
HEADWEAR = {}


def extra_bones(cfg):
    """Ossa aggiuntive richieste dai capelli/accessori (es. trecce): (nome, genitore, testa, coda)."""
    out = []
    st = cfg["hair"]["style"]
    if st in HAIR_BONES:
        out += HAIR_BONES[st](cfg)
    for hw in cfg.get("headwear", []):
        if hw["type"] in HEADWEAR_BONES:
            out += HEADWEAR_BONES[hw["type"]](cfg, hw)
    for ex in cfg.get("outfit", {}).get("extras", []):
        if ex["type"] in EXTRAS_BONES:
            out += EXTRAS_BONES[ex["type"]](cfg, ex)
    return out


HAIR_BONES = {}
HEADWEAR_BONES = {}
EXTRAS_BONES = {}  # v3 (eroi): ossa degli accessori (es. mantello `cape_asym`)


# ---------------------------------------------------------------- CAPELLI: trecce lunghe (Mira)
BRAID = {  # treccia sinistra (x>0); la destra e' speculare. v3: dietro le spalle, lungo la schiena (le braccia
    # lavorano davanti al petto: niente compenetrazioni); dal davanti si vedono ai lati del collo, di profilo intere.
    "root": Vector((0.168, 0.010, 0.790)),
    "c1": Vector((0.192, 0.060, 0.700)),
    "mid": Vector((0.200, 0.112, 0.600)),
    "end": Vector((0.176, 0.150, 0.430)),
}


def braid_path(side, n=9):
    r, m, e = (Vector((BRAID[k].x * side, BRAID[k].y, BRAID[k].z)) for k in ("root", "mid", "end"))
    c1 = Vector((BRAID["c1"].x * side, BRAID["c1"].y, BRAID["c1"].z))
    pts = []
    for i in range(n + 1):
        t = i / n
        if t < 0.5:
            u = t / 0.5
            p = (1 - u) ** 2 * r + 2 * (1 - u) * u * c1 + u * u * m
        else:
            u = (t - 0.5) / 0.5
            p = m + (e - m) * u + Vector((0, 0.008, 0)) * math.sin(math.pi * u)
        pts.append(p)
    return pts


def braid_bones(cfg):
    out = []
    for side, s in (("L", 1), ("R", -1)):
        r, m, e = (Vector((BRAID[k].x * s, BRAID[k].y, BRAID[k].z)) for k in ("root", "mid", "end"))
        out.append((f"braid_{side}_01", "head", tuple(r), tuple(m)))
        out.append((f"braid_{side}_02", f"braid_{side}_01", tuple(m), tuple(e)))
    return out


def braid_mesh(bm, side, w, mat_hair, mat_tie, nlobe=8, ns=None):
    """Treccia a tre capi: lobi ovali alternati a destra e sinistra lungo il percorso (lettura chiara anche a 64 px),
    fiocco nel colore dell'agente e ciuffo finale."""
    pts = braid_path(side, n=nlobe * 2)
    L = len(pts)
    for k in range(nlobe):
        i = 2 * k + 1
        p = pts[i]
        T = (pts[min(L - 1, i + 1)] - pts[i - 1]).normalized()
        out = Vector((side, 0, 0))
        B = (out - T * out.dot(T)).normalized()
        N = T.cross(B).normalized()
        sh = 1 if k % 2 == 0 else -1
        ww = w * (1.0 - 0.28 * k / nlobe)
        seg_len = (pts[min(L - 1, i + 1)] - pts[i - 1]).length * 0.62
        c = p + B * (sh * ww * 0.22)
        vs = geo.cubesphere(bm, (0, 0, 0), (ww * 0.66, seg_len * 1.12, ww * 0.50), res=2, mat=mat_hair)
        rot = Matrix((B, T, N)).transposed()
        q = Matrix.Rotation(math.radians(32 * sh), 3, N)
        for v in vs:
            v.co = c + q @ (rot @ v.co)
            if ns is not None:
                ns[_pkey(v.co)] = ((v.co - c) - T * (v.co - c).dot(T) * 0.6).normalized()
    # fiocco (anello) e ciuffo finale
    e = pts[-1]
    T = (pts[-1] - pts[-2]).normalized()
    ring = [e + (Vector((math.cos(a), 0, math.sin(a))) if abs(T.z) < 0.9 else Vector((math.cos(a), math.sin(a), 0))) * 0.018
            for a in [2 * math.pi * j / 8 for j in range(8)]]
    tie_c = e - T * 0.004
    vs = geo.tube(bm, [tie_c - T * 0.010, tie_c + T * 0.010], [(w * 0.40, w * 0.40)] * 2, seg=8, caps=("flat", "flat"), mat=mat_tie)
    tuft = [e + T * 0.004, e + T * 0.030 + Vector((side * 0.006, -0.004, 0)), e + T * 0.052 + Vector((side * 0.012, -0.006, 0))]
    vs += geo.tube(bm, tuft, [(w * 0.42, w * 0.30), (w * 0.38, w * 0.26), (0.004, 0.004)], seg=6, caps=("flat", "flat"), mat=mat_hair)
    if ns is not None:
        for v in vs:
            d = v.co - e
            ns[_pkey(v.co)] = (d - T * d.dot(T) * 0.8).normalized() if d.length > 1e-6 else T


def hair_long_braids(ctx, cfg):
    """Frangia morbida a tenda con riga laterale, ciocche che incorniciano il viso, nuca liscia e due trecce lunghe
    che scendono dietro le spalle lungo la schiena. Fermaglio a forma di sole sulla frangia."""
    coll, M = ctx["coll"], ctx["mats"]
    h = cfg["hair"]
    mats = [M["hair"], M["hair_accent"]]
    objs, pn = [], {}

    def cutf(dx, dy):
        if dy < 0:
            return 0.44 + 0.20 * min(1, -dy) ** 0.9
        return max(-0.80, 0.40 - 1.68 * min(1, dy) ** 1.1)   # nuca coperta fino al collo (taglio a caschetto)
    objs.append(hair_cap(coll, mats, cutf, k=1.11))
    bm = bmesh.new()
    tips = []
    bangs = [  # frangia a tenda, riga a sinistra del personaggio (phi > 0)
        ((22, 82, 1.04), (8, 56, 1.18), (-6, 30, 1.10), 0.070, 0.020, -0.010),
        ((10, 80, 1.04), (-14, 54, 1.18), (-30, 26, 1.10), 0.072, 0.020, -0.012),
        ((-4, 78, 1.04), (-34, 52, 1.18), (-54, 20, 1.12), 0.070, 0.020, -0.012),
        ((-20, 74, 1.04), (-56, 46, 1.17), (-74, 8, 1.13), 0.066, 0.020, -0.010),
        ((30, 80, 1.04), (34, 54, 1.18), (36, 24, 1.10), 0.064, 0.020, 0.010),
        ((44, 76, 1.04), (54, 48, 1.17), (64, 14, 1.12), 0.066, 0.020, 0.012),
    ]
    for r0, r1, r2, w, t, curl in bangs:
        tips.append(lock(bm, [(0, r0), (0.45, r1), (1, r2)], w, t, tip_curl=curl, nrm_store=pn, rings=6, belly=0.45))
    # volume sulla sommita' (sagoma liscia e tonda, diversa dalle punte di Kai)
    for ph in (-150, -110, -70, 70, 110, 150, 180):
        lock(bm, [(0, (ph * 0.2, 88, 1.0)), (0.5, (ph, 64, 1.24)), (1, (ph * 1.02, 30, 1.22))], 0.096, 0.028, nrm_store=pn, rings=6, belly=0.30)
    front = geo.make_object("hair_bangs", bm, coll, mats)
    rig.assign_all(front, "head")
    objs.append(front)
    # ciocche che incorniciano il viso (lati)
    for side, bone in ((1, "hair_side_L"), (-1, "hair_side_R")):
        bm = bmesh.new()
        lock(bm, [(0, (side * 80, 66, 1.04)), (0.5, (side * 88, 26, 1.17)), (1, (side * 84, -18, 1.10))], 0.060, 0.020,
             nrm_store=pn, tip_curl=-side * 0.008, rings=6, belly=0.40)
        lock(bm, [(0, (side * 100, 62, 1.04)), (0.5, (side * 106, 20, 1.17)), (1, (side * 108, -10, 1.14))], 0.070, 0.022,
             nrm_store=pn, tip_curl=side * 0.006, rings=6, belly=0.40)
        ob = geo.make_object(f"hair_side_{'L' if side == 1 else 'R'}", bm, coll, mats)
        _side_weights(ob, side, bone)
        objs.append(ob)
    # nuca: riga al centro della nuca, ciocche che scendono fino all'attaccatura del collo e girano verso le radici
    # delle trecce (la nuca non resta mai scoperta, anche di spalle)
    bm = bmesh.new()
    for sgn in (1, -1):
        for ph0, ph1, el1 in ((174, 164, -46), (156, 142, -42), (138, 122, -34), (120, 106, -24)):
            lock(bm, [(0, (sgn * ph0, 70, 1.04)), (0.5, (sgn * (ph0 - 3), 8, 1.17)), (1, (sgn * ph1, el1, 1.13))], 0.092, 0.022,
                 nrm_store=pn, rings=7, belly=0.32)
    back = geo.make_object("hair_back", bm, coll, mats)
    _back_weights(back)
    objs.append(back)
    # trecce
    for side, sn in ((1, "L"), (-1, "R")):
        bm = bmesh.new()
        braid_mesh(bm, side, h.get("braid_w", 0.048), 0, 1, ns=pn)
        ob = geo.make_object(f"braid_{sn}", bm, coll, mats)
        pts = braid_path(side)
        r, m, e = pts[0], pts[len(pts) // 2], pts[-1]
        rig.chain_weights(ob, [r + Vector((0, 0, 0.03)), r, m, e + (e - m).normalized() * 0.06], ["head", f"braid_{sn}_01", f"braid_{sn}_02"],
                          h=[0.25, 0.35])
        objs.append(ob)
    hair = finish_hair(objs, pn, ctx, tips)
    return hair


HAIR["long_braids"] = hair_long_braids
HAIR_BONES["long_braids"] = braid_bones


def hw_sun_clip(ctx, cfg, hw):
    """Mollettina a forma di sole sulla frangia (raggi a triangolo + disco), colore caldo."""
    mat = ctx["mat"]
    m = mat("clip_sun", hw.get("color", "#F2B630"), (0.78, 0.58, 0.62), lit=1.15)
    m2 = mat("clip_sun_core", hw.get("core", "#FFE08A"), (0.82, 0.70, 0.70))
    # appoggiato sulla superficie esterna dei capelli (raggio dal centro del guscio), non sul guscio teorico
    from mathutils.bvhtree import BVHTree
    hair = bpy.data.objects["hair"]
    dg = bpy.context.evaluated_depsgraph_get()
    tree = BVHTree.FromObject(hair, dg)
    cc = shell_center()
    d = (sp(hw.get("phi", 44), hw.get("el", 50), 1.0) - cc).normalized()
    hit, hn, _, _ = tree.ray_cast(cc + d * 0.6, -d)
    if hit is None:
        hit, hn = sp(hw.get("phi", 44), hw.get("el", 50), 1.30), d
    n = (hn.normalized() * 0.5 + shell_normal(hit) * 0.5).normalized()
    p = hit + n * 0.004
    B = Vector((0, 0, 1)).cross(n).normalized()
    U = n.cross(B).normalized()
    bm = bmesh.new()
    rr = hw.get("r", 0.030)
    for k in range(8):
        a = 2 * math.pi * k / 8
        d = B * math.cos(a) + U * math.sin(a)
        dp = B * math.cos(a + math.pi / 2) + U * math.sin(a + math.pi / 2)
        tri = [p + d * rr * 0.85 + dp * 0.007 + n * 0.002, p + d * rr * 1.55 + n * 0.002, p + d * rr * 0.85 - dp * 0.007 + n * 0.002]
        vs = [bm.verts.new(v) for v in tri]
        f = bm.faces.new(vs)
        if f.normal.dot(n) < 0:
            f.normal_flip()
        bmesh.ops.solidify(bm, geom=[f], thickness=0.003)   # raggio pieno: niente lamina di taglio (linea spuria)
    ring = [p + (B * math.cos(2 * math.pi * k / 12) + U * math.sin(2 * math.pi * k / 12)) * rr * 0.55 for k in range(12)]
    geo.tube(bm, [p - n * 0.002, p + n * 0.006], [(rr * 0.95, rr * 0.95), (rr * 0.85, rr * 0.85)], seg=12, caps=("flat", "flat"),
             up=B, mat=1)
    name = hw.get("name", "hair_clip")
    ob = geo.make_object(name, bm, ctx["coll"], [m, m2])
    rig.assign_all(ob, "head")
    ctx["outline_skip"].add(name)
    return [ob]


HEADWEAR["sun_clip"] = hw_sun_clip


# ---------------------------------------------------------------- CAPELLI: arruffati sotto il berretto (Orso)
def hair_messy_beanie(ctx, cfg):
    """Capelli castani arruffati che escono da sotto il berretto di lana: calotta bassa (coperta dal berretto),
    ciuffi di frangia irregolari sulla fronte, ciocche sopra le orecchie che si aprono all'esterno e nuca arruffata.
    Niente sopra la linea del berretto (vedi hero.headwear_beanie_lamp)."""
    coll, M = ctx["coll"], ctx["mats"]
    mats = [M["hair"], M["hair_accent"]]
    objs, pn = [], {}

    def cutf(dx, dy):
        if dy < 0:
            return 0.42 + 0.16 * min(1, -dy) ** 0.9
        return 0.40 - 1.20 * min(1, dy) ** 1.1
    objs.append(hair_cap(coll, mats, cutf, k=1.05))
    bm = bmesh.new()
    tips = []
    fringe = [  # radice sotto il bordo del berretto, punte irregolari (arruffate) verso il basso e di lato
        ((-62, 40, 1.00), (-70, 24, 1.07), (-80, 8, 1.12), 0.058, 0.020, -0.016),
        ((-38, 42, 1.00), (-42, 26, 1.07), (-50, 12, 1.09), 0.062, 0.021, -0.010),
        ((-14, 43, 1.00), (-12, 27, 1.07), (-20, 17, 1.08), 0.058, 0.020, 0.012),
        ((10, 43, 1.00), (14, 27, 1.07), (8, 10, 1.07), 0.064, 0.021, -0.012),
        ((34, 42, 1.00), (40, 26, 1.07), (46, 15, 1.08), 0.060, 0.021, 0.014),
        ((58, 40, 1.00), (66, 24, 1.07), (78, 6, 1.12), 0.058, 0.020, 0.016),
    ]
    for r0, r1, r2, w, t, curl in fringe:
        tips.append(lock(bm, [(0, r0), (0.5, r1), (1, r2)], w, t, tip_curl=curl, nrm_store=pn, rings=5, belly=0.40))
    front = geo.make_object("hair_bangs", bm, coll, mats)
    rig.assign_all(front, "head")
    objs.append(front)
    for side, bone in ((1, "hair_side_L"), (-1, "hair_side_R")):
        bm = bmesh.new()
        for ph, el1, el2, w, curl in ((88, 18, -16, 0.066, 0.020), (106, 14, -20, 0.070, -0.018), (124, 10, -18, 0.066, 0.022)):
            lock(bm, [(0, (side * ph, 30, 1.00)), (0.5, (side * (ph + 6), el1 - 4, 1.08)), (1, (side * (ph + 12), el2, 1.22))], w, 0.022,
                 nrm_store=pn, tip_curl=side * curl, rings=5, belly=0.45)
        ob = geo.make_object(f"hair_side_{'L' if side == 1 else 'R'}", bm, coll, mats)
        _side_weights(ob, side, bone)
        objs.append(ob)
    bm = bmesh.new()
    for ph, curl in ((142, 0.018), (164, -0.014), (-174, 0.012), (-152, -0.018), (-132, 0.016)):
        lock(bm, [(0, (ph, 12, 1.00)), (0.5, (ph, -10, 1.08)), (1, (ph + (12 if ph > 0 else -12), -38, 1.22))], 0.072, 0.024,
             nrm_store=pn, tip_curl=curl, rings=5)
    back = geo.make_object("hair_back", bm, coll, mats)
    _back_weights(back)
    objs.append(back)
    return finish_hair(objs, pn, ctx, tips)


HAIR["messy_beanie"] = hair_messy_beanie
