"""Le porte di ferro dell'ingresso:  blender -b --factory-startup -P render_porte.py [-- --preview]
Due ante da bunker viste di fronte (camera ortografica), renderizzate a pezzi con lo sfondo trasparente: la pagina li muove
da sola (apps/web/src/components/ingresso). Misure in unità: la porta è alta 10, la fessura sta in x = 0.
Uscite in out/porte/ (PNG): anta_sx, anta_dx (x da -10 a 2 e da -2 a 10), catenaccio, volano.
Le misure usate anche dalla pagina stanno in `MISURE` e finiscono in out/porte/misure.json."""
import json
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bmesh
import bpy
from mathutils import Vector

OUT = os.path.join(os.path.dirname(HERE), "out", "porte")
os.makedirs(OUT, exist_ok=True)
PREVIEW = "--preview" in sys.argv
ALTEZZA = 700 if PREVIEW else 1400
CAMPIONI = 48 if PREVIEW else 256

R_COLLARE = 1.9
R_VOLANO = 1.46
CATENACCI = [(3.62, -1), (2.56, 1), (-2.56, -1), (-3.62, 1)]  # (altezza, da che parte rientra)
CASSA = 1.25  # dove comincia la cassa del catenaccio, dai due lati della fessura
MISURE = {
    "altezza": 10,
    "anta": 12,
    "oltre": 2,
    "volano": R_VOLANO * 2,
    "catenacci": [{"z": z, "lato": s} for z, s in CATENACCI],
    "cassa": CASSA,
    "spia": 1.78,
}


# ---- scena ----
bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
scn.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
for t in ("OPTIX", "CUDA"):
    try:
        prefs.compute_device_type = t
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == t
        if any(d.use for d in prefs.devices):
            scn.cycles.device = "GPU"
            break
    except Exception:
        continue
scn.cycles.samples = CAMPIONI
scn.cycles.use_denoising = True
scn.cycles.max_bounces = 5
scn.render.film_transparent = True
scn.view_settings.view_transform = "AgX"
for look in ("AgX - Punchy", "AgX - Medium High Contrast"):
    try:
        scn.view_settings.look = look
        break
    except Exception:
        continue
scn.render.image_settings.file_format = "PNG"
scn.render.image_settings.color_mode = "RGBA"


# ---- materiali ----
def lin(h):
    h = h.lstrip("#")
    c = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (1.0,)


def ferro(nome, base, chiaro, ruvido=0.46, usura=1.0, ruggine=0.35, metallo=0.85, scala=1.0):
    """Ferro verniciato e consumato: spigoli lucidi (nodo Bevel), sporco negli angoli (AO), graffi e colature."""
    m = bpy.data.materials.new(nome)
    m.use_nodes = True
    nt = m.node_tree
    n, l = nt.nodes, nt.links
    bsdf = n["Principled BSDF"]
    geo = n.new("ShaderNodeNewGeometry")
    tc = n.new("ShaderNodeTexCoord")
    mp = n.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scala, scala, scala)
    l.new(tc.outputs["Object"], mp.inputs["Vector"])

    def noise(sc, det, rough, stretch=None):
        src = mp.outputs["Vector"]
        if stretch:
            m2 = n.new("ShaderNodeMapping")
            m2.inputs["Scale"].default_value = stretch
            l.new(src, m2.inputs["Vector"])
            src = m2.outputs["Vector"]
        t = n.new("ShaderNodeTexNoise")
        t.inputs["Scale"].default_value = sc
        t.inputs["Detail"].default_value = det
        t.inputs["Roughness"].default_value = rough
        l.new(src, t.inputs["Vector"])
        return t.outputs[0]

    def ramp(src, a, b, va=0.0, vb=1.0):
        r = n.new("ShaderNodeMapRange")
        r.inputs["From Min"].default_value = a
        r.inputs["From Max"].default_value = b
        r.inputs["To Min"].default_value = va
        r.inputs["To Max"].default_value = vb
        l.new(src, r.inputs["Value"])
        return r.outputs["Result"]

    def mul(a, b):
        x = n.new("ShaderNodeMath")
        x.operation = "MULTIPLY"
        l.new(a, x.inputs[0])
        if isinstance(b, (int, float)):
            x.inputs[1].default_value = b
        else:
            l.new(b, x.inputs[1])
        return x.outputs[0]

    def mix(f, a, b):
        x = n.new("ShaderNodeMix")
        x.data_type = "RGBA"
        l.new(f, x.inputs["Factor"])
        for sock, v in (("A", a), ("B", b)):
            s = [i for i in x.inputs if i.name == sock and i.type == "RGBA"][0]
            if isinstance(v, tuple):
                s.default_value = v
            else:
                l.new(v, s)
        return [o for o in x.outputs if o.type == "RGBA"][0]

    # spigoli consumati
    bev = n.new("ShaderNodeBevel")
    bev.samples = 8
    bev.inputs["Radius"].default_value = 0.07
    dot = n.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    l.new(bev.outputs["Normal"], dot.inputs[0])
    l.new(geo.outputs["Normal"], dot.inputs[1])
    spigolo = mul(ramp(dot.outputs["Value"], 0.997, 0.92), ramp(noise(4.5, 9, 0.66), 0.36, 0.56))
    # macchie, graffi, colature verticali
    macchie = noise(1.1, 9, 0.6)
    colature = noise(2.4, 6, 0.6, (3.2, 1.0, 0.16))
    graffi = mul(mul(ramp(noise(3.0, 10, 0.72, (0.5, 1.0, 9.0)), 0.6, 0.78), ramp(noise(0.8, 3, 0.5), 0.5, 0.66)), 0.55)
    ao = n.new("ShaderNodeAmbientOcclusion")
    ao.samples = 8
    ao.inputs["Distance"].default_value = 0.5
    sporco = ramp(ao.outputs["AO"], 0.95, 0.35)
    scuro = tuple(c * 0.42 for c in base[:3]) + (1.0,)
    col = mix(ramp(macchie, 0.34, 0.66), scuro, base)
    col = mix(mul(ramp(colature, 0.52, 0.7), 0.42), col, scuro)
    col = mix(mul(mul(sporco, ramp(noise(3.4, 8, 0.65), 0.36, 0.6)), ruggine), col, lin("#5a3521"))
    col = mix(graffi, col, chiaro)
    col = mix(mul(spigolo, usura), col, chiaro)
    l.new(col, bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = metallo
    rr = ramp(noise(3.0, 8, 0.6), 0.3, 0.7, ruvido - 0.12, ruvido + 0.16)
    l.new(rr, bsdf.inputs["Roughness"])
    bump = n.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.22
    bump.inputs["Distance"].default_value = 0.05
    l.new(noise(16.0, 8, 0.7), bump.inputs["Height"])
    l.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return m


FERRO = ferro("ferro", lin("#575b6b"), lin("#c9cede"), ruvido=0.44)
PIASTRA = ferro("piastra", lin("#43475a"), lin("#b3b9cc"), ruvido=0.5, ruggine=0.6)
TRAVE = ferro("trave", lin("#6b7084"), lin("#dfe3ee"), ruvido=0.4)
ACCIAIO = ferro("acciaio", lin("#a9aebd"), lin("#ffffff"), ruvido=0.27, ruggine=0.12, metallo=1.0)
SCURO = ferro("scuro", lin("#1c1f2c"), lin("#7d849c"), ruvido=0.6, usura=0.6)
GIALLO = ferro("giallo", lin("#c98a24"), lin("#b9c2dc"), ruvido=0.5, ruggine=0.5, metallo=0.25)
NERO = ferro("nero", lin("#14161f"), lin("#7c86a8"), ruvido=0.6, usura=0.7, metallo=0.3)
SCRITTA = ferro("scritta", lin("#c3c9da"), lin("#575b6b"), ruvido=0.62, usura=0.3, ruggine=0.2, metallo=0.1)
VETRO = bpy.data.materials.new("vetro")
VETRO.use_nodes = True
VETRO.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = lin("#070912")
VETRO.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.12


# ---- geometria ----
GRUPPI = {}


def aggiungi(gruppo, ob):
    c = GRUPPI.get(gruppo)
    if not c:
        c = bpy.data.collections.new(gruppo)
        scn.collection.children.link(c)
        GRUPPI[gruppo] = c
    c.objects.link(ob)
    return ob


def lastra(gruppo, punti, davanti, dietro, mat, smusso=0.045, fori=()):
    """Un poligono (x, z) con spessore: `davanti` è la quota verso chi guarda. `fori`: altri poligoni da togliere."""
    cu = bpy.data.curves.new("c", "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    for anello in (punti, *fori):
        sp = cu.splines.new("POLY")
        sp.points.add(len(anello) - 1)
        for p, (x, z) in zip(sp.points, anello):
            p.co = (x, z, 0, 1)
        sp.use_cyclic_u = True
    s = (davanti + dietro) / 2
    cu.extrude = max(0.001, (davanti - dietro) / 2 - smusso)
    cu.bevel_depth = smusso
    cu.bevel_resolution = 2
    cu.offset = -smusso
    ob = bpy.data.objects.new("lastra", cu)
    ob.rotation_euler = (math.pi / 2, 0, 0)
    ob.location = (0, -s, 0)
    cu.materials.append(mat)
    return aggiungi(gruppo, ob)


def rett(x0, x1, z0, z1, taglio=0.0):
    t = taglio
    if not t:
        return [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
    return [
        (x0 + t, z0), (x1 - t, z0), (x1, z0 + t), (x1, z1 - t),
        (x1 - t, z1), (x0 + t, z1), (x0, z1 - t), (x0, z0 + t),
    ]


def cerchio(r, n=96, cx=0.0, cz=0.0, da=0.0, a=2 * math.pi):
    k = n if abs(a - da) >= 2 * math.pi - 1e-6 else n + 1
    return [
        (cx + r * math.cos(da + (a - da) * i / n), cz + r * math.sin(da + (a - da) * i / n)) for i in range(k)
    ]


def bullone(gruppo, x, z, quota, r=0.085, mat=None, esa=False):
    if esa:
        lastra(gruppo, cerchio(r * 1.25, 6, x, z, 0.3, 0.3 + 2 * math.pi), quota + 0.07, quota - 0.02, mat or ACCIAIO, 0.015)
        return
    me = bpy.data.meshes.new("b")
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=10, radius=r)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat or TRAVE)
    ob = bpy.data.objects.new("bullone", me)
    ob.scale = (1, 0.62, 1)
    ob.location = (x, -quota, z)
    aggiungi(gruppo, ob)


def cilindro(gruppo, x0, x1, z, quota, r, mat):
    me = bpy.data.meshes.new("cil")
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=48, radius1=r, radius2=r, depth=x1 - x0)
    for f in bm.faces:
        f.smooth = len(f.verts) == 4
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = bpy.data.objects.new("cil", me)
    ob.rotation_euler = (0, math.pi / 2, 0)
    ob.location = ((x0 + x1) / 2, -quota, z)
    aggiungi(gruppo, ob)
    return ob


# la fessura, dall'alto in basso: le due ante si incastrano, e il collare del volano sta sull'anta sinistra
SOPRA = [(-0.55, 5.3), (-0.55, 3.55), (0.35, 2.95), (0.35, 2.3), (0.0, 2.02)]
SOTTO = [(0.0, -2.02), (-0.35, -2.3), (-0.35, -2.95), (0.55, -3.55), (0.55, -5.3)]
G = 0.018  # aria tra le ante


def fessura(dx, r):
    arco = cerchio(r, 48, 0, 0, math.pi / 2, -math.pi / 2)
    return [(x + dx, z) for x, z in SOPRA] + [(max(0.0, x) + (dx if abs(x) < 1e-6 else 0), z) for x, z in arco] + [
        (x + dx, z) for x, z in SOTTO
    ]


def lettere():
    """Le lettere di docs/marchio/svg/scritta.svg come poligoni (pieno, fori), alte 0,66 e centrate su ogni anta."""
    svg = open(os.path.join(HERE, "..", "..", "..", "docs", "marchio", "svg", "scritta.svg"), encoding="utf-8").read()
    d = re.search(r' d="(M[^"]+)"', svg).group(1)
    anelli = []
    x = y = 0.0
    for c, resto in re.findall(r"([MHVAZ])([^MHVAZ]*)", d):
        n = [float(v) for v in resto.split()]
        if c == "M":
            x, y = n
            anelli.append([(x, y)])
        elif c == "H":
            x = n[0]
            anelli[-1].append((x, y))
        elif c == "V":
            y = n[0]
            anelli[-1].append((x, y))
        elif c == "A":  # archi di cerchio fino a mezzo giro
            r, orario, x1, y1 = n[0], n[4], n[5], n[6]
            mx, my, dx, dy = (x + x1) / 2, (y + y1) / 2, x1 - x, y1 - y
            k = math.hypot(dx, dy)
            h = math.sqrt(max(0.0, r * r - k * k / 4)) * (1 if orario else -1)
            cx, cy = mx - dy / k * h, my + dx / k * h
            da, a = math.atan2(y - cy, x - cx), math.atan2(y1 - cy, x1 - cx)
            if orario and a < da:
                a += math.tau
            if not orario and a > da:
                a -= math.tau
            for i in range(1, 25):
                g = da + (a - da) * i / 24
                anelli[-1].append((cx + r * math.cos(g), cy + r * math.sin(g)))
            x, y = x1, y1
    area = lambda q: sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(q, q[1:] + q[:1]))
    pezzi = []
    for q in anelli:  # i fori girano al contrario e vengono dopo la loro lettera
        if area(q) > 0:
            pezzi.append((q, []))
        else:
            pezzi[-1][1].append(q)
    larga = lambda q: sum(p[0] for p in q) / len(q)
    meta = 300  # lo spazio tra «HQ» e «Lab»
    k = 0.66 / 132
    out = {}
    for lato in (-1, 1):
        mie = [p for p in pezzi if (larga(p[0]) > meta) == (lato > 0)]
        xs = [p[0] for q, _ in mie for p in q]
        cx = (min(xs) + max(xs)) / 2
        su = lambda q: [((p[0] - cx) * k, (66 - p[1]) * k) for p in q]
        out[lato] = [(su(q), [su(f) for f in fori]) for q, fori in mie]
    return out


LETTERE = lettere()


def anta(lato):
    g = "anta_sx" if lato < 0 else "anta_dx"
    s = lato  # -1 a sinistra, 1 a destra
    bordo = fessura(-G if lato < 0 else G, R_COLLARE if lato < 0 else R_COLLARE + 2 * G)
    # corpo
    lastra(g, bordo + [(s * 10.6, -5.3), (s * 10.6, 5.3)], 0.0, -0.9, PIASTRA)
    # fascia rinforzata lungo la fessura, sopra e sotto al collare
    for tratto in (SOPRA, SOTTO):
        a = [(x + s * G, z) for x, z in tratto]
        b = [(s * (0.95 if abs(z) > 3.2 else 1.2), z) for x, z in (tratto[0], tratto[-1])]
        lastra(g, a + [b[1], b[0]], 0.24, -0.1, FERRO, 0.05)
    # montanti
    for i, x in enumerate((2.62, 5.62, 8.62)):
        lastra(g, rett(*sorted((s * x, s * (x + 0.52))), -5.3, 5.3), 0.34, -0.1, TRAVE, 0.05)
        lastra(g, rett(*sorted((s * (x + 0.17), s * (x + 0.35))), -5.3, 5.3), 0.40, 0.3, FERRO, 0.02)
        for k in range(-7, 8):
            for dx in (0.085, 0.435):
                bullone(g, s * (x + dx), k * 0.68, 0.34, 0.052)
    # traverse
    for z in (1.72, -1.72):
        for x in (3.14, 6.14, 9.14):
            lastra(g, rett(*sorted((s * x, s * (x + 2.48))), z - 0.2, z + 0.2), 0.26, -0.1, TRAVE, 0.045)
            for k in range(6):
                bullone(g, s * (x + 0.24 + k * 0.4), z, 0.26, 0.05)
    # pannelli
    for c, x in enumerate((3.14, 6.14, 9.14)):
        x0, x1 = sorted((s * (x + 0.14), s * (x + 2.34)))
        for r, (z0, z1) in enumerate(((2.08, 5.2), (-1.36, 1.36), (-5.2, -2.08))):
            lastra(g, rett(x0, x1, z0, z1, 0.26), 0.10, -0.1, FERRO if (c + r) % 2 else PIASTRA, 0.04)
            for bx in (x0 + 0.24, x1 - 0.24):
                for bz in (z0 + 0.42, z1 - 0.42):
                    bullone(g, bx, bz, 0.10, 0.07, ACCIAIO, esa=True)
            if r != 1:  # feritoie
                for k in range(5):
                    zz = (z0 + z1) / 2 + (k - 2) * 0.33
                    lastra(g, rett(x0 + 0.45, x1 - 0.45, zz - 0.1, zz + 0.1, 0.06), 0.105, 0.0, SCURO, 0.006)
                    lastra(g, rett(x0 + 0.45, x1 - 0.45, zz + 0.02, zz + 0.11, 0.03), 0.19, 0.05, FERRO, 0.02)
            elif c != 0:  # controventi: due piatti saldati agli angoli e il fazzoletto in mezzo
                cx, mx, mz = (x0 + x1) / 2, (x1 - x0) / 2 - 0.1, (z1 - z0) / 2 - 0.1
                for verso in (1, -1):
                    k = math.hypot(mx, mz)
                    u, v = (mx / k, verso * mz / k), (-verso * mz / k, mx / k)
                    P = lambda r, t: (cx + u[0] * r + v[0] * t, u[1] * r + v[1] * t)
                    lastra(g, [P(-k, -0.15), P(k, -0.15), P(k, 0.15), P(-k, 0.15)], 0.22 + 0.02 * verso, 0.05, TRAVE, 0.035)
                    for r in (-k + 0.3, -k + 0.52, k - 0.52, k - 0.3):
                        bullone(g, *P(r, 0), 0.22 + 0.02 * verso, 0.055)
                lastra(g, cerchio(0.46, 8, cx, 0, math.pi / 8, math.pi / 8 + math.tau), 0.32, 0.05, FERRO, 0.05)
                for q in range(4):
                    an = math.pi / 4 + q * math.pi / 2
                    bullone(g, cx + 0.27 * math.cos(an), 0.27 * math.sin(an), 0.32, 0.06, ACCIAIO, esa=True)
    # il nome sulla porta, verniciato a mascherina con le lettere del marchio: «HQ» a sinistra, «Lab» a destra
    for i, (pieno, fori) in enumerate(LETTERE[lato]):
        cu = bpy.data.curves.new("nome", "CURVE")
        cu.dimensions = "2D"
        cu.fill_mode = "BOTH"
        cu.extrude = 0.002
        for anello in (pieno, *fori):
            sp = cu.splines.new("POLY")
            sp.points.add(len(anello) - 1)
            for q, (x, z) in zip(sp.points, anello):
                q.co = (x, z, 0, 1)
            sp.use_cyclic_u = True
        cu.materials.append(SCRITTA)
        ob = bpy.data.objects.new("nome", cu)
        ob.rotation_euler = (math.pi / 2, 0, 0)
        # ogni pezzo un filo più avanti: la gamba della Q sta sopra all'anello, non nello stesso piano
        ob.location = (s * 4.38, -0.106 - i * 0.003, 0)
        aggiungi(g, ob)
    # casse e bocchette dei catenacci
    for z, da in CATENACCI:
        mia = da == lato
        a, b = (CASSA, 2.5) if mia else (CASSA, 1.95)
        x0, x1 = sorted((s * a, s * b))
        lastra(g, rett(x0, x1, z - 0.4, z + 0.4, 0.12), 0.62, -0.05, TRAVE, 0.06)
        ex0, ex1 = sorted((s * (a + 0.16), s * (a + 0.3)))
        lastra(g, rett(ex0, ex1, z - 0.4, z + 0.4), 0.67, 0.5, ACCIAIO, 0.03)
        for bz in (z - 0.27, z + 0.27):
            bullone(g, s * (b - 0.14), bz, 0.62, 0.045, ACCIAIO)
        if mia:  # la spia, spenta: la accende la pagina
            cx = s * MISURE["spia"]
            lastra(g, rett(cx - 0.27, cx + 0.27, z - 0.09, z + 0.09, 0.06), 0.65, 0.5, SCURO, 0.02)
            lastra(g, rett(cx - 0.22, cx + 0.22, z - 0.05, z + 0.05, 0.03), 0.665, 0.5, VETRO, 0.008)
    if lato < 0:  # collare del volano
        lastra(g, cerchio(R_COLLARE - G), 0.2, -0.1, FERRO, 0.05)
        lastra(g, cerchio(R_COLLARE - 0.03), 0.44, -0.05, TRAVE, 0.06, fori=(cerchio(1.52),))
        lastra(g, cerchio(1.54), 0.05, -0.05, SCURO, 0.01)
        for k in range(24):
            an = k * math.tau / 24
            bullone(g, 1.71 * math.cos(an), 1.71 * math.sin(an), 0.44, 0.055, ACCIAIO)
    else:  # linguetta a strisce: sta sotto all'altra anta e si vede solo mentre le porte si aprono
        lingua = [(x - 0.5, z) for x, z in SOPRA] + [
            (x - 0.5, z) for x, z in cerchio(R_COLLARE - 0.1, 40, 0, 0, math.pi / 2, -math.pi / 2)
        ] + [(x - 0.5, z) for x, z in SOTTO]
        lastra(g, lingua + [(2.4, -5.3), (2.4, 5.3)], -0.3, -0.8, GIALLO, 0.02)
        for k in range(-9, 10):
            z = k * 0.62
            lastra(g, [(-1.5, z - 0.6), (2.4, z + 3.3 - 0.6 + 0.6), (2.4, z + 3.3 + 0.31), (-1.5, z - 0.29)], -0.292, -0.5, NERO, 0.002)


def ritaglia_lingua():
    """Le strisce nere escono dalla linguetta: si tolgono con un booleano."""
    dep = bpy.context.evaluated_depsgraph_get()
    g = GRUPPI["anta_dx"]
    lingua = next(o for o in g.objects if o.type == "CURVE" and o.data.materials[0] == GIALLO)
    me = bpy.data.meshes.new_from_object(lingua.evaluated_get(dep))
    forma = bpy.data.objects.new("forma", me)
    forma.matrix_world = lingua.matrix_world.copy()
    forma.scale = (1, 1, 1.0)
    bpy.context.view_layer.update()
    scn.collection.objects.link(forma)
    forma.hide_render = True
    forma.location.y -= 0.02
    for o in [o for o in g.objects if o.type == "CURVE" and o.data.materials[0] == NERO]:
        m2 = bpy.data.meshes.new_from_object(o.evaluated_get(dep))
        n = bpy.data.objects.new("striscia", m2)
        n.matrix_world = o.matrix_world.copy()
        g.objects.link(n)
        g.objects.unlink(o)
        b = n.modifiers.new("b", "BOOLEAN")
        b.operation = "INTERSECT"
        b.object = forma
        b.solver = "EXACT"


def catenaccio():
    g = "catenaccio"
    cilindro(g, -1.75, 1.75, 0, 0.3, 0.235, ACCIAIO)
    for x in (-0.95, -0.72, 0.72, 0.95):
        cilindro(g, x - 0.05, x + 0.05, 0, 0.3, 0.262, SCURO)
    lastra(g, rett(-0.42, 0.42, -0.1, 0.1, 0.05), 0.56, 0.3, TRAVE, 0.025)


def volano():
    g = "volano"
    denti = []
    n = 24
    for i in range(n):
        a = i * math.tau / n
        p = math.tau / n
        for f, r in ((0.0, R_VOLANO), (0.56, R_VOLANO), (0.64, R_VOLANO - 0.12), (0.92, R_VOLANO - 0.12)):
            denti.append((r * math.cos(a + f * p), r * math.sin(a + f * p)))
    lastra(g, denti, 0.5, 0.1, TRAVE, 0.035, fori=(cerchio(1.0),))
    lastra(g, cerchio(1.27), 0.58, 0.4, ACCIAIO, 0.03, fori=(cerchio(1.12),))
    lastra(g, cerchio(1.02), 0.12, 0.02, SCURO, 0.02)
    # tre bracci: dopo un terzo di giro il volano è uguale a prima
    for k in range(3):
        a = math.pi / 2 + k * math.tau / 3
        u, v = (math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))
        P = lambda r, t: (u[0] * r + v[0] * t, u[1] * r + v[1] * t)
        lastra(g, [P(0.5, -0.36), P(0.76, -0.27), P(1.12, -0.5), P(1.12, 0.5), P(0.76, 0.27), P(0.5, 0.36)], 0.66, 0.2, FERRO, 0.045)
        lastra(g, [P(0.64, -0.07), P(0.98, -0.07), P(0.98, 0.07), P(0.64, 0.07)], 0.67, 0.5, SCURO, 0.008)
        for t in (-0.3, 0.3):
            x, z = P(1.02, t)
            bullone(g, x, z, 0.66, 0.05, ACCIAIO)
        # finestrelle tra un braccio e l'altro
        b = a + math.pi / 3
        lastra(g, cerchio(0.92, 16, 0, 0, b - 0.5, b + 0.5) + cerchio(0.66, 16, 0, 0, b + 0.5, b - 0.5), 0.22, 0.1, PIASTRA, 0.03)
    lastra(g, cerchio(0.56), 0.82, 0.3, TRAVE, 0.06, fori=(cerchio(0.36),))
    lastra(g, cerchio(0.38), 0.6, 0.3, VETRO, 0.01)
    for k in range(12):
        an = (k + 0.5) * math.tau / 12
        bullone(g, 0.46 * math.cos(an), 0.46 * math.sin(an), 0.82, 0.028, ACCIAIO)


anta(-1)
anta(1)
catenaccio()
volano()
bpy.context.view_layer.update()
ritaglia_lingua()


# ---- luci: fredde e radenti dall'alto, come i fari della Caverna; una calda, piccola, dal basso ----
def luce(nome, pos, verso, energia, colore, sx, sy):
    d = bpy.data.lights.new(nome, "AREA")
    d.energy = energia
    d.color = lin(colore)[:3]
    d.shape = "RECTANGLE"
    d.size, d.size_y = sx, sy
    o = bpy.data.objects.new(nome, d)
    o.location = pos
    o.rotation_euler = (Vector(verso) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
    scn.collection.objects.link(o)


luce("faro", (0, -6.5, 9.5), (0, 0, 0.8), 2300, "#eef2ff", 7, 1.0)
luce("sx", (-12, -5, 4), (-3, 0, 0), 900, "#b9c8ff", 1.2, 6)
luce("dx", (12, -5, 4), (3, 0, 0), 900, "#b9c8ff", 1.2, 6)
luce("basso", (0, -6, -8.5), (0, 0, -2.5), 240, "#8fd8ff", 6, 1)
luce("lampada", (-3.5, -7, -7), (-1.5, 0, -2), 160, "#ffb765", 1.4, 1.4)
luce("fronte", (0, -18, 5), (0, 0, 0), 900, "#dfe6ff", 5, 3)
w = bpy.data.worlds.new("w")
scn.world = w
w.use_nodes = True
bg = w.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = lin("#39415f")
bg.inputs["Strength"].default_value = 0.4

cam_d = bpy.data.cameras.new("cam")
cam_d.type = "ORTHO"
cam = bpy.data.objects.new("cam", cam_d)
cam.rotation_euler = (math.pi / 2, 0, 0)
scn.collection.objects.link(cam)
scn.camera = cam


def scatta(nome, x0, x1, z0, z1, pezzi=None):
    px = ALTEZZA / 10
    for k, c in GRUPPI.items():
        c.hide_render = k not in (pezzi or [nome])
    scn.render.resolution_x = round((x1 - x0) * px)
    scn.render.resolution_y = round((z1 - z0) * px)
    cam_d.ortho_scale = max(x1 - x0, z1 - z0)
    cam.location = ((x0 + x1) / 2, -30, (z0 + z1) / 2)
    scn.render.filepath = os.path.join(OUT, nome + ".png")
    bpy.ops.render.render(write_still=True)


scatta("anta_sx", -10, 2, -5, 5)
scatta("anta_dx", -2, 10, -5, 5)
scatta("catenaccio", -1.75, 1.75, -0.35, 0.35)
scatta("volano", -1.5, 1.5, -1.5, 1.5)
json.dump(MISURE, open(os.path.join(OUT, "misure.json"), "w", encoding="utf-8"), indent=2)
print("[porte] fatto:", OUT)
