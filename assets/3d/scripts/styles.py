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


def ring_image(name, base_hex, ring_hex, w=1024, h=512):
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
    lo = RING_LAT[0] + 6.5 * saw
    hi = RING_LAT[1] + 1.8 * np.sin(np.radians(P) * 3.0)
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
