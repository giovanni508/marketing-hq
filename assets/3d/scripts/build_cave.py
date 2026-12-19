"""La Caverna (v3, realistica):  blender -b --factory-startup -P build_cave.py
Base segreta futuristica scavata nella roccia: muro di contenimento in cemento con lesene e luci radenti, cupola di
roccia, capriata in volta con fari, passerella in grigliato con scale davanti alla parete KPI, macchinari (unita' di
raffreddamento), tubazioni e cavi, consolle del capo con ologramma, arco di 24 postazioni (19 agenti + 5 libere),
sala mappe (SO) con ologramma del terreno, archivio (SE) con armadi server. Materiali PBR (shared/pbr.py: texture
procedurali senza cuciture), luci reali (COL_cave_lights, usate da bake e render, non esportate).

CONTRATTO con l'app (invariato rispetto a v2): oggetti `station_01..24`, empty `anchor_station_01..24` (stesse
posizioni e rotazioni), materiali `screen_*` su quad con UV 0-1, `neon_station_XX` nel colore del catalogo
(shared/stations.json), consolle al centro, parete KPI a nord, sala mappe, archivio. Z su; nord = +Y; scala 0,78."""
import os, sys, json, math, random
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import bmesh
from mathutils import Vector, Matrix, noise
from shared import pbr
from shared.envpbr import PieceR, TILE
from shared.fx import FX, additive_material

ROOT = os.path.dirname(HERE)
R_ST = 11.5          # raggio dell'arco delle postazioni
ARC_STEP = 9.2       # gradi tra postazioni
N_ST = 24
SC = 0.78            # scala finale dell'ambiente (proporzioni chibi)
KR, KZ0, KZ1 = 19.2, 3.4, 9.4   # parete KPI
WALL_R, WALL_H = 22.0, 3.4      # muro di contenimento


def station_angle(n):
    """n = 1..24. Le prime (agenti pilota) stanno al centro dell'arco, poi si apre a coppie verso i lati."""
    k = n - 1
    off = (k // 2 + 0.5) * ARC_STEP
    return 90.0 + (off if k % 2 == 0 else -off)  # gradi, 90 = nord


# ===================================================================================================== materiali
SET_OF = {}


def make_materials(stations):
    pbr.set_dir(os.path.join(ROOT, "blender", "tex"))
    M = {}

    def P(key, tset, tint="#FFFFFF", nstr=1.0):
        M[key] = pbr.pbr_material(f"cave_{key}", tset, tint=tint, normal_strength=nstr)
        SET_OF[key] = tset
    P("rock", "rock", "#FFFFFF", 1.6)
    P("rock_dark", "rock", "#9A9AA2", 1.6)
    P("concrete", "concrete", "#FFFFFF", 0.8)
    P("concrete_dark", "concrete", "#8A8C90", 0.8)
    P("floor", "floor", "#FFFFFF", 0.7)
    P("floor_dark", "floor", "#9095A0", 0.7)
    P("paint_dark", "paint", "#4A505C")
    P("paint_mid", "paint", "#8C939E")
    P("paint_light", "paint", "#C9CDD3")
    P("paint_yellow", "paint", "#D9A21B")
    P("paint_red", "paint", "#C8343F")
    P("panel", "panel", "#6E7789", 0.9)
    P("panel_dark", "panel", "#3E4553", 0.9)
    P("steel", "steel", "#FFFFFF", 0.6)
    P("grate", "grate", "#FFFFFF", 1.0)
    P("hazard", "hazard", "#FFFFFF", 0.5)
    M["glass"] = pbr.flat_pbr("cave_glass", "#9FB8C8", rough=0.05, alpha=0.28, kind="glass")
    M["rubber"] = pbr.flat_pbr("cave_rubber", "#16171A", rough=0.55)
    M["cardboard"] = pbr.flat_pbr("cave_cardboard", "#8B6E4E", rough=0.85)
    M["plastic"] = pbr.flat_pbr("cave_plastic", "#1E2026", rough=0.4)
    E = pbr.emissive_material
    M["neon_default"] = E("cave_neon_default", "#6F8CFF", 6.0)
    M["neon_cyan"] = E("cave_neon_cyan", "#3FE0E8", 6.0)
    M["neon_amber"] = E("cave_neon_amber", "#FFB84D", 6.0)
    M["neon_floor"] = E("cave_neon_floor", "#6F8CFF", 2.2)
    M["neon_floor_cyan"] = E("cave_neon_floor_cyan", "#3FE0E8", 2.2)
    M["lamp"] = E("cave_lamp", "#FFF1DA", 14.0, kind="lamp")
    M["led_red"] = E("cave_led_red", "#FF4040", 8.0)
    M["led_green"] = E("cave_led_green", "#46F28A", 6.0)
    for st in stations:
        n = st["n"]
        col = st["color"] if st["agent"] else "#505678"
        M[f"neon_station_{n:02d}"] = E(f"neon_station_{n:02d}", col, 6.0 if st["agent"] else 1.2)
        M[f"screen_station_{n:02d}"] = E(f"screen_station_{n:02d}", "#0D1224", 1.0, kind="screen", base_hex="#05070C")
    for nm in ("kpi_wall", "console", "console_left", "console_right", "maps", "maps_wall", "archive"):
        M[f"screen_{nm}"] = E(f"screen_{nm}", "#0D1224", 1.0, kind="screen", base_hex="#05070C")
    for k in M:
        SET_OF.setdefault(k, None)
    return M


def tile_of(key):
    t = SET_OF.get(key)
    return TILE.get(t, 2.0) if t else 2.0


def piece(name, coll):
    return PieceR(name, coll, tile_of)


# ===================================================================================================== utilita'
def pol(r, deg, z=0.0):
    a = math.radians(deg)
    return Vector((r * math.cos(a), r * math.sin(a), z))


def railing(pc, r, a0, a1, z, mat_post="steel", mat_rail="paint_yellow", h=1.05, step=4.0):
    n = max(2, int(abs(a1 - a0) / step) + 1)
    for i in range(n):
        a = a0 + (a1 - a0) * i / (n - 1)
        b = pol(r, a, z)
        pc.cyl_axis(b, b + Vector((0, 0, h)), 0.035, mat_post, seg=6, caps=False)
    pc.ring_tube((0, 0), r, 0.045, z + h, mat_rail, seg_r=int(abs(a1 - a0) / 2) + 4, seg=6, a0=a0, a1=a1)
    pc.ring_tube((0, 0), r, 0.03, z + h * 0.55, mat_rail, seg_r=int(abs(a1 - a0) / 2) + 4, seg=5, a0=a0, a1=a1)


def curved_band(pc, r0, r1, a0, a1, z, mat, seg=40, thick=0.0, mat_side=None):
    """Anello piatto (piano) tra r0 e r1, con spessore opzionale (facce laterali)."""
    pc.annulus((0, 0), r0, r1, z, mat, seg=seg, a0=a0, a1=a1)
    if thick:
        pc.annulus((0, 0), r0, r1, z - thick, mat_side or mat, seg=seg, a0=a0, a1=a1)
        n = max(2, int(seg * (a1 - a0) / 360.0) + 1)
        for rr in (r0, r1):
            for i in range(n - 1):
                aa = a0 + (a1 - a0) * i / (n - 1)
                ab = a0 + (a1 - a0) * (i + 1) / (n - 1)
                vs = [pc.bm.verts.new(pol(rr, aa, z)), pc.bm.verts.new(pol(rr, ab, z)), pc.bm.verts.new(pol(rr, ab, z - thick)), pc.bm.verts.new(pol(rr, aa, z - thick))]
                pc._face(vs, mat_side or mat)


# ===================================================================================================== build
def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = "METRIC"
    rnd = random.Random(7)
    st_cfg = json.load(open(os.path.join(ROOT, "shared", "stations.json"), encoding="utf-8"))["stations"]
    stations = []
    for n in range(1, N_ST + 1):
        d = next((s for s in st_cfg if s["n"] == n), None)
        stations.append(dict(n=n, agent=d["agent"] if d else None, color=d["color"] if d else "#505678", label=d["label"] if d else "Libera"))
    M = make_materials(stations)
    mk = lambda name, parent=scn.collection: (lambda c: (parent.children.link(c), c)[1])(bpy.data.collections.new(name))
    c_root = mk("COL_cave")
    c_struct = mk("COL_cave_structure", c_root)
    c_st = mk("COL_cave_stations", c_root)
    c_anchor = mk("COL_cave_anchors", c_root)
    c_fx = mk("COL_cave_fx", c_root)
    c_light = mk("COL_cave_lights")          # non esportata: bake e render
    fx = FX("cave_fx_light", c_fx)            # coni, foschia, aloni: solo GLB (nel render ci sono le volumetriche vere)
    holo = FX("cave_fx_holo", c_fx)           # ologrammi: GLB e render
    FXM = {}

    def fxm(key, hexc, inten):
        if key not in FXM:
            FXM[key] = additive_material(f"fx_{key}", hexc, inten)
        return FXM[key]

    # ------------------------------------------------------------------ pavimento
    fl = piece("cave_floor", c_struct)
    fl.disc((0, 0), 0.6, 0.0, "floor", seg=24)
    for r0, r1, m in ((0.6, 4.0, "floor"), (4.0, 9.0, "floor"), (9.0, 15.5, "floor"), (15.5, 20.0, "floor"), (20.0, WALL_R + 0.3, "floor_dark")):
        fl.annulus((0, 0), r0, r1, 0.0, m, seg=96)
    for r0, r1, m, a0, a1 in ((6.18, 6.22, "neon_floor", 0, 360), (8.89, 8.93, "neon_floor", -30, 210), (14.0, 14.04, "neon_floor_cyan", -30, 210),
                              (19.91, 19.95, "neon_floor", 0, 360)):
        fl.annulus((0, 0), r0, r1, 0.006, m, seg=144, a0=a0, a1=a1)
    # canaline dei cavi dalla consolle a ogni postazione: grigliato + filo nel colore dell'agente
    for s in stations:
        th = math.radians(station_angle(s["n"]))
        d = Vector((math.cos(th), math.sin(th), 0))
        p = Vector((-d.y, d.x, 0))
        for (w, z, m) in ((0.20, 0.004, "grate"), (0.022, 0.008, f"neon_station_{s['n']:02d}")):
            a, b = d * 4.2, d * (R_ST - 1.9)
            vs = [fl.bm.verts.new(a + p * w + Vector((0, 0, z))), fl.bm.verts.new(b + p * w + Vector((0, 0, z))),
                  fl.bm.verts.new(b - p * w + Vector((0, 0, z))), fl.bm.verts.new(a - p * w + Vector((0, 0, z)))]
            fl._face(vs, m)
    # griglie di scolo e piastre d'ispezione
    for k in range(10):
        a = 36 * k + 18
        c = pol(17.2, a, 0.005)
        fl.box(c, (1.0, 0.5, 0.01), "grate", rz=a)
    fl.finish(M)

    # ------------------------------------------------------------------ muro di contenimento in cemento + lesene
    wl = piece("cave_wall", c_struct)
    segs = 96
    for k in range(segs):
        a0, a1 = 360 * k / segs, 360 * (k + 1) / segs
        p0, p1 = pol(WALL_R, a0), pol(WALL_R, a1)
        z = Vector((0, 0, WALL_H))
        wl._face([wl.bm.verts.new(p1), wl.bm.verts.new(p0), wl.bm.verts.new(p0 + z), wl.bm.verts.new(p1 + z)], "concrete")
        # zoccolo a strisce di pericolo
        q0, q1 = pol(WALL_R - 0.02, a0), pol(WALL_R - 0.02, a1)
        h = Vector((0, 0, 0.22))
        wl._face([wl.bm.verts.new(q1), wl.bm.verts.new(q0), wl.bm.verts.new(q0 + h), wl.bm.verts.new(q1 + h)], "hazard")
    curved_band(wl, WALL_R - 0.25, WALL_R + 0.9, 0, 360, WALL_H + 0.12, "paint_dark", seg=96, thick=0.12)
    lights_wash = []
    for k in range(36):
        a = 10 * k + 5
        c = pol(WALL_R - 0.2, a, WALL_H / 2 + 0.06)
        wl.box(c, (0.62, 0.42, WALL_H + 0.12), "concrete_dark", rz=a + 90)
        if k % 2 == 0 and not (50 < a < 130):
            lc = pol(WALL_R - 0.43, a, 2.4)
            wl.box(lc, (0.34, 0.06, 0.16), "paint_dark", rz=a + 90)
            wl.box(lc + Vector((0, 0, 0.09)), (0.28, 0.065, 0.02), "lamp", rz=a + 90)
            lights_wash.append((a, lc))
    # fascio di tubazioni lungo il muro (lato sud, ovest, est; a nord c'e' la parete KPI)
    for (r, z, rad, m) in ((WALL_R - 0.55, 2.75, 0.13, "paint_mid"), (WALL_R - 0.55, 3.08, 0.10, "steel"), (WALL_R - 0.85, 2.92, 0.07, "paint_yellow")):
        for a0, a1 in ((132, 408),):
            wl.ring_tube((0, 0), r, rad, z, m, seg_r=140, seg=8, a0=a0, a1=a1)
    for k in range(28):
        a = 132 + (408 - 132) * k / 27
        wl.box(pol(WALL_R - 0.6, a, 2.9), (0.06, 0.6, 0.5), "steel", rz=a)
    wl.finish(M)

    # ------------------------------------------------------------------ cupola di roccia (spostata col rumore)
    rk = piece("cave_rock", c_struct)
    rings, sg = 30, 132
    grid = []
    for i in range(rings + 1):
        t = i / rings
        ph = math.radians(90 * t ** 0.92)
        r = 24.4 * math.cos(ph) + 0.6 * math.sin(math.pi * t)
        z = WALL_H - 0.4 + 14.6 * math.sin(ph)
        row = []
        for k in range(sg):
            a = 2 * math.pi * k / sg
            p = Vector((r * math.cos(a), r * math.sin(a), z))
            q = p * 0.11
            dsp = noise.fractal(q, 0.6, 2.1, 5) * 1.5 + noise.ridged_multi_fractal(q * 0.7 + Vector((3, 1, 2)), 0.9, 2.0, 3, 0.9, 2.0) * 0.6
            nrm = Vector((math.cos(a) * math.cos(ph), math.sin(a) * math.cos(ph), math.sin(ph)))
            fall = min(1.0, t * 5.0) * (1.0 - 0.6 * t)
            row.append(rk.bm.verts.new(p + nrm * dsp * (0.4 + 1.0 * fall)))
        grid.append(row)
    apex = rk.bm.verts.new(Vector((0, 0, WALL_H - 0.4 + 14.6 + 0.2)))
    for i in range(rings):
        for k in range(sg):
            k2 = (k + 1) % sg
            m = "rock" if (i + k // 9) % 5 else "rock_dark"
            # ordine inverso: normali verso l'interno (la cupola si guarda da dentro)
            rk._face([grid[i][k], grid[i + 1][k], grid[i + 1][k2], grid[i][k2]], m, smooth=True)
    for k in range(sg):
        rk._face([grid[rings][(k + 1) % sg], grid[rings][k], apex], "rock", smooth=True)
    # massi sopra il muro (spezzano la linea tra cemento e roccia)
    for j in range(34):
        a = rnd.uniform(0, 360)
        if 52 < a < 128:
            continue
        c = pol(rnd.uniform(23.2, 24.2), a, WALL_H + rnd.uniform(0.2, 0.8))
        s = rnd.uniform(0.9, 2.0)
        bm2 = bmesh.new()
        bmesh.ops.create_icosphere(bm2, subdivisions=2, radius=s)
        for v in bm2.verts:
            v.co.x *= 1.3
            v.co += v.co.normalized() * noise.fractal(v.co * 0.9 + Vector((j, 0, 0)), 0.5, 2.0, 3) * 0.35 * s
            v.co = c + Matrix.Rotation(math.radians(a), 3, "Z") @ v.co
        for f in bm2.faces:
            rk._face([rk.bm.verts.new(v.co) for v in f.verts], "rock_dark", smooth=True)
        bm2.free()
    rk.finish(M)

    # ------------------------------------------------------------------ capriata in volta, fari, cavi appesi
    tr = piece("overhead_rig", c_struct)
    spot_list = []
    for r, z in ((16.0, 11.3), (9.0, 12.6), (4.5, 13.4)):
        for dz in (0.0, 0.42):
            tr.ring_tube((0, 0), r, 0.07, z + dz, "paint_dark", seg_r=72, seg=6)
        for k in range(24 if r > 10 else 16):
            a = 360 * k / (24 if r > 10 else 16)
            tr.cyl_axis(pol(r, a, z), pol(r, a + (7.5 if r > 10 else 11.25), z + 0.42), 0.03, "steel", seg=4, caps=False)
            tr.cyl_axis(pol(r, a, z), pol(r, a, z + 0.42), 0.03, "steel", seg=4, caps=False)
    for k in range(12):
        a = 30 * k + 15
        tr.cyl_axis(pol(16.0, a, 11.5), pol(4.5, a, 13.6), 0.06, "paint_dark", seg=6, caps=False)
        tr.cyl_axis(pol(16.0, a, 11.72), pol(16.0, a, 15.5), 0.025, "steel", seg=4, caps=False)   # tiranti verso la roccia
        # faro orientato verso l'arco delle postazioni
        top = pol(16.0, a, 11.05)
        aim = (pol(12.0, a, 0.0) - top).normalized()
        tr.cyl_axis(top + Vector((0, 0, 0.25)), top, 0.03, "steel", seg=4, caps=False)
        tr.cyl_axis(top, top + aim * 0.55, 0.24, "paint_dark", seg=12, r2=0.28)
        tr.cyl_axis(top + aim * 0.55, top + aim * 0.56, 0.25, "lamp", seg=12, caps=True)
        spot_list.append((top + aim * 0.6, aim))
        # cavi appesi dalla capriata al muro
        if not 215 < a < 325:   # niente cavi sul lato sud: passerebbero davanti alle camere
            tr.catenary(pol(16.0, a + 6, 11.25), pol(WALL_R + 0.3, a + 9, WALL_H + 2.6), 1.6, 0.035, "rubber", n=12, seg=5)
    for k in range(4):
        a = 90 * k + 45
        top = pol(4.5, a, 13.2)
        aim = (Vector((0, 0, 1.0)) - top).normalized()
        tr.cyl_axis(top, top + aim * 0.5, 0.2, "paint_dark", seg=12, r2=0.24)
        tr.cyl_axis(top + aim * 0.5, top + aim * 0.51, 0.21, "lamp", seg=12)
    tr.finish(M)

    # ------------------------------------------------------------------ consolle del capo
    cn = piece("boss_console", c_struct)
    cn.cyl((0, 0, 0.12), 3.6, 0.24, "paint_dark", seg=64, cap_top=False, cap_bot=False)
    cn.disc((0, 0), 3.6, 0.24, "floor_dark", seg=64)
    cn.annulus((0, 0), 3.50, 3.56, 0.246, "neon_floor", seg=128)
    cn.annulus((0, 0), 2.2, 2.25, 0.25, "neon_cyan", seg=96, a0=10, a1=170)
    for k in range(9):
        a = math.radians(20 + k * 17.5)
        c = Vector((2.05 * math.cos(a), 2.05 * math.sin(a), 0.0))
        rz = math.degrees(a) - 90
        out_ = Vector((math.cos(a), math.sin(a), 0))
        cn.box(c + Vector((0, 0, 0.68)), (0.95, 0.60, 0.86), "panel", rz=rz)
        cn.box(c + Vector((0, 0, 1.13)), (1.02, 0.70, 0.05), "steel", rz=rz)
        cn.box(c + Vector((0, 0, 1.16)) - out_ * 0.30, (0.94, 0.06, 0.014), "glass", rz=rz)
        cn.box(c + Vector((0, 0, 1.108)) - out_ * 0.352, (0.96, 0.012, 0.012), "neon_default", rz=rz)
        cn.box(c + Vector((0, 0, 0.30)) - out_ * 0.31, (0.70, 0.02, 0.05), "neon_cyan", rz=rz)
        if k % 2 == 0:
            cn.box(c + Vector((0, 0, 1.17)) - out_ * 0.05, (0.42, 0.16, 0.02), "plastic", rz=rz, tilt=8)
    # proiettore olografico davanti alla sedia
    hp = Vector((0, 1.05, 0.24))
    cn.cyl(hp + Vector((0, 0, 0.18)), 0.36, 0.36, "paint_dark", seg=24)
    cn.cyl(hp + Vector((0, 0, 0.37)), 0.30, 0.02, "neon_cyan", seg=24)
    cn.cyl(hp + Vector((0, 0, 0.385)), 0.24, 0.02, "glass", seg=24)
    cn.finish(M)
    cs = piece("boss_console_screens", c_struct)
    scr = [("console", 0.0, 2.45, 1.9, 1.05, 0.0), ("console_left", -1.65, 2.05, 1.25, 0.85, -28.0), ("console_right", 1.65, 2.05, 1.25, 0.85, 28.0)]
    for nm, x, y, w, h, rz in scr:
        zb = 1.45
        rr = math.radians(rz)
        ux = Vector((math.cos(rr), math.sin(rr), 0))
        fr = Vector((math.sin(rr), -math.cos(rr), 0))
        base = Vector((x, y, zb))
        cs.box((x, y + 0.04, zb + h / 2), (w + 0.10, 0.07, h + 0.10), "paint_dark", rz=rz)
        pts = [base + ux * (w / 2), base - ux * (w / 2), base - ux * (w / 2) + Vector((0, 0, h)), base + ux * (w / 2) + Vector((0, 0, h))]
        pts = [p + fr * 0.005 for p in pts]
        cs.quad_uv(*pts, f"screen_{nm}")
        cs.box((x, y + 0.04, zb - 0.06), (w + 0.18, 0.16, 0.08), "steel", rz=rz)
        cs.box((x, y + 0.04, zb + h + 0.07), (w + 0.10, 0.04, 0.02), "neon_default", rz=rz)
        cs.cyl_axis(Vector((x, y + 0.1, 1.15)), Vector((x, y + 0.1, zb - 0.1)), 0.05, "steel", seg=8)
    cs.finish(M)
    ch = piece("boss_chair", c_struct)
    ch.cyl_axis((0, -0.1, 0.30), (0, -0.1, 0.62), 0.045, "steel", seg=10)
    ch.cyl((0, -0.1, 0.68), 0.42, 0.12, "paint_red", seg=20)
    ch.box((0, -0.52, 1.06), (0.66, 0.10, 0.76), "paint_red", tilt=-8)
    ch.box((0, -0.58, 1.06), (0.40, 0.04, 0.5), "paint_dark", tilt=-8)
    for s in (-1, 1):
        ch.box((s * 0.40, -0.1, 0.86), (0.06, 0.46, 0.05), "paint_dark")
        ch.cyl_axis((s * 0.40, -0.1, 0.70), (s * 0.40, -0.1, 0.86), 0.025, "steel", seg=6)
    for a in (90, 162, 234, 306, 18):
        ch.cyl_axis((0, -0.1, 0.30), pol(0.32, a, 0.10) + Vector((0, -0.1, 0)), 0.03, "steel", seg=6)
        ch.cyl(pol(0.32, a, 0.05) + Vector((0, -0.1, 0)), 0.045, 0.06, "rubber", seg=8)
    ch.finish(M)
    # ologramma del globo (anelli di latitudine/longitudine + orbite) sopra il proiettore
    gc = hp + Vector((0, 0, 1.30))
    gm = fxm("holo_globe", "#58D8FF", 1.4)
    for lat in (-60, -30, 0, 30, 60):
        rr = 0.46 * math.cos(math.radians(lat))
        z = 0.46 * math.sin(math.radians(lat))
        _holo_ring(holo, gc + Vector((0, 0, z)), rr, 0.012, gm, 0.55)
    for lon in range(0, 180, 30):
        _holo_meridian(holo, gc, 0.46, lon, 0.012, gm, 0.45)
    for r_, tl, ph in ((0.72, 18, 0), (0.86, -12, 70)):
        _holo_ring(holo, gc, r_, 0.010, gm, 0.65, tilt=tl, rot=ph)
    holo.cone(hp + Vector((0, 0, 0.40)), gc - Vector((0, 0, 0.35)), 0.24, 0.42, fxm("holo_beam", "#58D8FF", 0.35), seg=18, a_top=0.45, a_bot=0.05, pool=False)

    # ------------------------------------------------------------------ parete KPI (nord) + passerella
    kp = piece("kpi_wall", c_struct)
    kp.curved_screen(KR, 60, 120, KZ0, KZ1, "screen_kpi_wall", cols=36, rows=3)
    for a in range(60, 121, 6):
        b0 = pol(KR * 1.0, a, KZ0 - 0.05)
        kp.box(pol(KR * 1.002, a, (KZ0 + KZ1) / 2), (0.10, 0.12, KZ1 - KZ0 + 0.1), "paint_dark", rz=a - 90)
    for z, m, h in ((KZ0 - 0.18, "paint_dark", 0.3), (KZ1 + 0.18, "paint_dark", 0.3)):
        curved_band(kp, KR - 0.05, KR + 0.35, 58, 122, z + h / 2, m, seg=110, thick=h)
    kp.annulus((0, 0), KR - 0.06, KR - 0.02, KZ0 - 0.36, "neon_default", seg=110, a0=58, a1=122)
    kp.annulus((0, 0), KR - 0.06, KR - 0.02, KZ1 + 0.36, "neon_cyan", seg=110, a0=58, a1=122)
    for a in (55, 125):
        kp.box(pol(KR + 0.1, a, 5.2), (0.9, 0.9, 10.4), "concrete_dark", rz=a - 90)
        kp.box(pol(KR - 0.36, a, 5.2), (0.08, 0.08, 9.8), "neon_default", rz=a - 90)
    # basamento con due porte di servizio
    for k in range(16):
        a0, a1 = 58 + 64 * k / 16, 58 + 64 * (k + 1) / 16
        p0, p1 = pol(KR + 0.05, a0), pol(KR + 0.05, a1)
        z = Vector((0, 0, KZ0 - 0.33))
        kp._face([kp.bm.verts.new(p1), kp.bm.verts.new(p0), kp.bm.verts.new(p0 + z), kp.bm.verts.new(p1 + z)], "panel_dark")
    for a in (72, 108):
        c = pol(KR - 0.02, a, 1.15)
        kp.box(c, (1.3, 0.08, 2.3), "paint_mid", rz=a - 90)
        kp.box(c - Vector((0, 0, 1.1)), (1.4, 0.10, 0.12), "hazard", rz=a - 90)
        kp.box(pol(KR - 0.08, a, 2.45), (0.3, 0.1, 0.12), "neon_amber", rz=a - 90)
    kp.finish(M)
    cw = piece("catwalk", c_struct)
    CZ = 3.0
    curved_band(cw, 17.4, 18.9, 54, 126, CZ, "grate", seg=110, thick=0.12, mat_side="paint_dark")
    curved_band(cw, 17.4, 17.55, 54, 126, CZ + 0.005, "hazard", seg=110)
    railing(cw, 17.45, 54, 126, CZ)
    for a in range(56, 127, 10):
        for r in (17.6, 18.7):
            cw.cyl_axis(pol(r, a, 0.0), pol(r, a, CZ - 0.12), 0.09, "paint_yellow", seg=8)
        cw.box(pol(18.15, a, CZ - 0.22), (0.14, 1.5, 0.2), "paint_dark", rz=a)
    # scale alle due estremita' (scendono lungo l'arco verso le postazioni)
    for sgn in (1, -1):
        a_top = 90 + sgn * 36
        nst = 12
        for i in range(nst):
            a = a_top + sgn * (i + 1) * 1.55
            z = CZ - (i + 1) * CZ / (nst + 1)
            cw.box(pol(18.15, a, z), (0.34, 1.3, 0.06), "grate", rz=a)
            cw.box(pol(18.15, a, z - 0.04) - pol(0.0, a), (0.36, 1.32, 0.02), "hazard", rz=a)
        a_end = a_top + sgn * (nst + 1) * 1.55
        for r in (17.45, 18.85):
            pts = [pol(r, a_top, CZ - 0.06), pol(r, a_end, 0.0)]
            cw.cyl_axis(pts[0], pts[1], 0.05, "paint_dark", seg=6)
            cw.cyl_axis(pts[0] + Vector((0, 0, 1.0)), pts[1] + Vector((0, 0, 1.0)), 0.04, "paint_yellow", seg=6)
            for t in (0.0, 0.5, 1.0):
                p = pts[0].lerp(pts[1], t)
                cw.cyl_axis(p, p + Vector((0, 0, 1.0)), 0.03, "steel", seg=5, caps=False)
    cw.finish(M)

    # ------------------------------------------------------------------ macchinari (unita' di raffreddamento)
    mc = piece("machinery", c_struct)
    machine_lamps = []
    for a, r in ((34, 19.3), (146, 19.3), (-38, 18.2), (-142, 18.2)):
        c = pol(r, a)
        mc.box(c + Vector((0, 0, 0.2)), (3.3, 3.3, 0.4), "concrete_dark", rz=a)
        mc.box(c + Vector((0, 0, 0.42)), (3.4, 3.4, 0.04), "hazard", rz=a)
        mc.cyl(c + Vector((0, 0, 3.0)), 1.3, 5.2, "paint_mid", seg=28, cap_top=False, cap_bot=False)
        mc.cyl(c + Vector((0, 0, 5.85)), 1.3, 0.5, "paint_mid", seg=28, r2=0.7, cap_bot=False)
        mc.cyl(c + Vector((0, 0, 6.2)), 0.55, 0.3, "steel", seg=16)
        for zz in (1.2, 2.6, 4.0, 5.3):
            mc.ring_tube(c, 1.33, 0.07, zz, "steel", seg_r=40, seg=6)
        # pannello di controllo con spie
        f = pol(1.0, a + 180)
        pc_ = c + f * 1.36 + Vector((0, 0, 1.6))
        mc.box(pc_, (0.9, 0.18, 0.8), "panel_dark", rz=a + 90)
        for i in range(4):
            mc.box(pc_ + f * 0.1 + Vector((-0.3 + 0.2 * i, 0, 0.2)) * 1.0, (0.08, 0.03, 0.08), ("led_green", "led_green", "led_red", "neon_amber")[i], rz=a + 90)
        lamp = c + Vector((0, 0, 6.42))
        mc.cyl(lamp, 0.12, 0.16, "neon_amber", seg=10)
        machine_lamps.append(lamp)
        # tubazioni verso il muro
        wdir = pol(1.0, a)
        for dz, rr in ((1.6, 0.16), (2.3, 0.12), (4.6, 0.20)):
            p0 = c + wdir * 1.25 + Vector((0, 0, dz))
            p1 = pol(WALL_R - 0.1, a + 2, dz + 0.4)
            mc.tube_path([p0, p0 + wdir * 0.6, p1 - wdir * 0.6 + Vector((0, 0, 0.0)), p1], rr, "steel" if rr < 0.18 else "paint_yellow", seg=10)
    mc.finish(M)

    # ------------------------------------------------------------------ postazioni
    lamp_points = []
    for s in stations:
        n = s["n"]
        th_deg = station_angle(n)
        th = math.radians(th_deg)
        nn = f"{n:02d}"
        pc = piece(f"station_{nn}", c_st)
        rad_v = Vector((math.cos(th), math.sin(th), 0))
        tang = Vector((-math.sin(th), math.cos(th), 0))

        def L(x, y, z):
            return Vector((R_ST * rad_v.x, R_ST * rad_v.y, 0)) + (-tang) * x + (-rad_v) * y + Vector((0, 0, z))
        rzs = math.degrees(th) - 90 + 180
        neon = f"neon_station_{nn}"
        scr = f"screen_station_{nn}"

        def B(c, size, mat, tilt=0.0):
            pc.box(L(*c), size, mat, rz=rzs, tilt=tilt)
        # telaio: montanti d'acciaio, pannello posteriore, traversa
        for x in (-0.86, 0.86):
            B((x, 0.06, 1.3), (0.10, 0.14, 2.6), "paint_dark")
        B((0, 0.02, 1.25), (1.62, 0.08, 2.44), "panel")
        B((0, 0.06, 2.60), (1.84, 0.18, 0.10), "steel")
        B((0, 0.06, 0.10), (1.84, 0.26, 0.20), "paint_dark")
        # cornice dello schermo (rientrata) e schermo con UV 0-1 rivolto al centro
        sw, sh_, zb = 1.42, 0.9, 1.05
        B((0, 0.085, zb + sh_ / 2), (sw + 0.12, 0.05, sh_ + 0.12), "paint_dark")
        fr = -rad_v
        c = L(0, 0.125, zb)
        pts = [c + tang * (sw / 2), c - tang * (sw / 2), c - tang * (sw / 2) + Vector((0, 0, sh_)), c + tang * (sw / 2) + Vector((0, 0, sh_))]
        pc.quad_uv(*pts, scr)
        # luci nel colore dell'agente (contratto: neon_station_XX)
        B((0, 0.135, zb - 0.09), (1.5, 0.03, 0.03), neon)
        B((0, 0.135, zb + sh_ + 0.09), (1.5, 0.03, 0.03), neon)
        B((-0.80, 0.14, 1.25), (0.035, 0.04, 2.2), neon)
        B((0.80, 0.14, 1.25), (0.035, 0.04, 2.2), neon)
        # mobiletto sotto lo schermo con feritoie (texture pannello)
        B((0, 0.20, 0.45), (1.40, 0.34, 0.62), "panel_dark")
        B((0, 0.375, 0.68), (1.30, 0.02, 0.025), neon)
        # lampada a braccio articolato
        B((0.70, 0.18, 2.40), (0.05, 0.06, 0.30), "steel")
        pc.cyl_axis(L(0.70, 0.18, 2.52), L(0.70, 0.52, 2.40), 0.025, "steel", seg=6, caps=False)
        pc.cyl_axis(L(0.70, 0.52, 2.40), L(0.70, 0.60, 2.24), 0.11, "paint_dark", seg=10, r2=0.14)
        pc.cyl_axis(L(0.70, 0.602, 2.236), L(0.70, 0.606, 2.228), 0.12, "lamp", seg=10)
        lamp_points.append((n, L(0.70, 0.64, 2.17), s))
        # pedana metallica con anello luminoso
        pc.cyl(L(0, 1.0, 0.04), 0.88, 0.08, "paint_dark", seg=28, rz=rzs, cap_top=False)
        pc.disc((L(0, 1.0, 0)[0], L(0, 1.0, 0)[1]), 0.88, 0.081, "grate", seg=28)
        pc.annulus((L(0, 1.0, 0)[0], L(0, 1.0, 0)[1]), 0.83, 0.88, 0.083, neon, seg=48)
        # scrivania bassa: struttura verniciata, piano in acciaio spazzolato, bordo luminoso, tastiera e tazza
        B((0, 1.72, 0.22), (1.10, 0.50, 0.44), "panel")
        B((0, 1.72, 0.455), (1.18, 0.56, 0.04), "steel")
        B((0, 1.45, 0.44), (1.0, 0.02, 0.012), neon)
        B((-0.22, 1.76, 0.485), (0.46, 0.18, 0.02), "plastic", tilt=4)
        pc.cyl(L(0.34, 1.74, 0.52), 0.045, 0.09, "paint_light", seg=10)
        # cavi dal pannello alla canalina nel pavimento
        for x, rr in ((-0.5, 0.03), (-0.38, 0.022), (0.45, 0.026)):
            pc.tube_path([L(x, 0.05, 0.24), L(x, -0.02, 0.10), L(x * 0.4, -0.04, 0.02), L(x * 0.1, -0.10, 0.012)], rr, "rubber", seg=5)
        ob = pc.finish(M)
        ob["station"] = n
        ob["agent"] = s["agent"] or "libera"
        ob["label"] = s["label"]
        ob["color"] = s["color"]
        e = bpy.data.objects.new(f"anchor_station_{nn}", None)
        e.empty_display_type = "ARROWS"
        e.empty_display_size = 0.3
        c_anchor.objects.link(e)
        e.location = L(0, 1.0, 0.08)
        look = Vector((-math.cos(th), -math.sin(th), 0))
        e.rotation_euler = (0, 0, math.atan2(look.x, -look.y))
        e["agent"] = s["agent"] or "libera"
        e["station"] = n
        if s["agent"]:
            fx.cone(L(0.70, 0.62, 2.18), L(0.45, 1.05, 0.09), 0.08, 0.75, fxm(f"station_{nn}", s["color"], 0.09), seg=12, a_top=0.35, rings=2, a_pool=0.40)

    # ------------------------------------------------------------------ sala mappe (sud-ovest)
    mp = piece("map_room", c_struct)
    cx, cy = -13.0, -5.0
    mp.cyl((cx, cy, 0.14), 3.6, 0.28, "paint_dark", seg=48, cap_top=False, cap_bot=False)
    mp.disc((cx, cy), 3.6, 0.28, "floor_dark", seg=48)
    mp.annulus((cx, cy), 3.48, 3.54, 0.285, "neon_cyan", seg=96)
    mp.cyl((cx, cy, 0.70), 0.42, 0.84, "paint_dark", seg=16)
    mp.cyl((cx, cy, 1.15), 1.55, 0.10, "steel", seg=40)
    mp.annulus((cx, cy), 1.47, 1.53, 1.205, "neon_cyan", seg=80)
    base = Vector((cx, cy, 1.24))
    mp.quad_uv(base + Vector((-1.2, -0.8, 0.0)), base + Vector((1.2, -0.8, 0.0)), base + Vector((1.2, 0.8, 0.28)), base + Vector((-1.2, 0.8, 0.28)), "screen_maps")
    mp.box((cx + 3.0, cy + 2.6, 2.1), (4.1, 0.22, 2.8), "panel_dark", rz=-35)
    ux = Vector((math.cos(math.radians(-35)), math.sin(math.radians(-35)), 0))
    frv = Vector((math.sin(math.radians(-35)), -math.cos(math.radians(-35)), 0))
    cc = Vector((cx + 3.0, cy + 2.6, 0.9)) + frv * 0.115
    mp.quad_uv(cc + ux * 1.8, cc - ux * 1.8, cc - ux * 1.8 + Vector((0, 0, 2.2)), cc + ux * 1.8 + Vector((0, 0, 2.2)), "screen_maps_wall")
    for sgn in (-1, 1):
        mp.box(Vector((cx + 3.0, cy + 2.6, 2.1)) + ux * (2.1 * sgn) + frv * 0.12, (0.06, 0.06, 2.9), "neon_cyan", rz=-35)
        mp.cyl_axis(Vector((cx + 3.0, cy + 2.6, 0.0)) + ux * (2.0 * sgn) - frv * 0.2, Vector((cx + 3.0, cy + 2.6, 3.4)) + ux * (2.0 * sgn) - frv * 0.2, 0.08, "steel", seg=8)
    for k in range(3):
        a = math.radians(200 + k * 25)
        tc_ = Vector((cx + 3.2 * math.cos(a), cy + 3.2 * math.sin(a), 0.28))
        mp.box(tc_ + Vector((0, 0, 0.5)), (0.9, 0.5, 1.0), "panel", rz=math.degrees(a) + 90)
        mp.box(tc_ + Vector((0, 0, 1.12)), (0.86, 0.06, 0.5), "paint_dark", rz=math.degrees(a) + 90, tilt=-14)
        mp.box(tc_ + Vector((0, 0, 1.12)) - Vector((math.cos(a), math.sin(a), 0)) * 0.035, (0.72, 0.02, 0.36), "neon_cyan", rz=math.degrees(a) + 90, tilt=-14)
    for k in range(4):
        a = 45 + k * 90
        p = Vector((cx, cy, 0)) + pol(2.3, a)
        mp.cyl_axis(p + Vector((0, 0, 0.28)), p + Vector((0, 0, 0.78)), 0.05, "steel", seg=8)
        mp.cyl(p + Vector((0, 0, 0.82)), 0.25, 0.08, "paint_dark", seg=16)
    mp.finish(M)
    _terrain(holo, Vector((cx, cy, 1.62)), fxm("holo_terrain", "#3FE0E8", 1.3))
    holo.cone(Vector((cx, cy, 1.30)), Vector((cx, cy, 1.55)), 1.3, 1.25, fxm("holo_table", "#3FE0E8", 0.25), seg=24, a_top=0.25, a_bot=0.0, pool=False, rings=1)

    # ------------------------------------------------------------------ archivio (sud-est): armadi server
    ar = piece("archive", c_struct)
    ax_, ay_ = 13.0, -5.0
    ar.cyl((ax_, ay_, 0.14), 3.6, 0.28, "paint_dark", seg=48, cap_top=False, cap_bot=False)
    ar.disc((ax_, ay_), 3.6, 0.28, "floor_dark", seg=48)
    ar.annulus((ax_, ay_), 3.48, 3.54, 0.285, "neon_amber", seg=96)
    for k in range(8):
        a = 30 + k * 16
        c = Vector((ax_, ay_, 0.28)) + pol(3.0, a)
        inward = -pol(1.0, a)
        rz = a - 90
        ar.box(c + Vector((0, 0, 1.15)), (0.95, 1.0, 2.3), "panel_dark", rz=rz)
        ar.box(c + Vector((0, 0, 1.15)) + inward * 0.505, (0.80, 0.02, 2.05), "grate", rz=rz)
        for j in range(7):
            ar.box(c + Vector((0.0, 0, 0.35 + j * 0.28)) + inward * 0.52, (0.5, 0.012, 0.025), ("neon_amber", "led_green")[(j + k) % 3 == 0], rz=rz)
        ar.box(c + Vector((0, 0, 2.33)), (0.95, 1.0, 0.06), "steel", rz=rz)
        ar.tube_path([c + Vector((0, 0, 2.36)), c + Vector((0, 0, 2.9)), pol(WALL_R - 0.4, math.degrees(math.atan2(c.y, c.x)), 3.0)], 0.05, "rubber", seg=5)
    ar.box((ax_ - 0.3, ay_ + 0.4, 0.78), (0.9, 0.7, 1.0), "panel")
    ar.box((ax_ - 0.3, ay_ + 0.4, 1.30), (1.0, 0.8, 0.05), "steel")
    tc = Vector((ax_ - 0.3, ay_ + 0.4, 1.58))
    ar.box(tc + Vector((0, 0.36, 0.1)), (1.12, 0.06, 0.72), "paint_dark", tilt=-6)
    ar.quad_uv(tc + Vector((0.5, 0.31, -0.22)), tc + Vector((-0.5, 0.31, -0.22)), tc + Vector((-0.5, 0.31, 0.38)), tc + Vector((0.5, 0.31, 0.38)), "screen_archive", flip=False)
    for iy, ang in ((-1.4, 10), (1.3, -12)):
        ic = Vector((ax_ + 0.6, ay_ + iy, 0.28))
        u_ = Vector((math.cos(math.radians(ang)), math.sin(math.radians(ang)), 0))
        v_ = Vector((-u_.y, u_.x, 0))
        for sx in (-1, 1):
            for sy in (-1, 1):
                p = ic + u_ * (sx * 1.05) + v_ * (sy * 0.28)
                ar.cyl_axis(p, p + Vector((0, 0, 2.0)), 0.025, "steel", seg=5, caps=False)
        for r_ in range(4):
            z = 0.35 + r_ * 0.5
            ar.box(ic + Vector((0, 0, z - 0.2)), (2.2, 0.6, 0.03), "steel", rz=ang)
            for k in range(5):
                for sd in (-1, 1):
                    h = 0.28 + 0.06 * ((k + r_) % 3)
                    pos = ic + u_ * (-0.85 + k * 0.42) + v_ * (sd * 0.15) + Vector((0, 0, z - 0.185 + h / 2))
                    ar.box(pos, (0.34, 0.26, h), ("cardboard", "paint_light", "cardboard", "paint_dark")[(k * 3 + r_ + (sd > 0)) % 4], rz=ang)
    ar.cyl((ax_ - 0.7, ay_ + 0.55, 1.47), 0.05, 0.3, "steel", seg=8)
    ar.cyl((ax_ - 0.7, ay_ + 0.55, 1.66), 0.14, 0.1, "paint_yellow", seg=12, r2=0.06)
    ar.finish(M)

    # ------------------------------------------------------------------ FX solo GLB: coni dei fari, foschia, aloni
    for top, aim in spot_list:
        bot = top + aim * (top.z / max(0.2, -aim.z))
        fx.cone(top, bot, 0.25, 2.0, fxm("ceiling", "#FFE6B8", 0.022), seg=14, a_top=0.30, a_pool=0.30)
    fx.cone((0, 0, 13.2), (0, 0, 1.0), 0.5, 2.4, fxm("console", "#58C8FF", 0.045), seg=18, a_top=0.35, a_pool=0.0, pool=False)
    fx.disc((0, 0, 0.06), 16.0, fxm("haze", "#3A4C9E", 0.18), a_center=0.35, seg=40, rings=4)
    fx.disc((0, 9.2, 0.07), 6.0, fxm("kpi_glow", "#4F7BFF", 0.35), a_center=0.40, seg=28)
    fx.finish()
    holo.finish()

    # ------------------------------------------------------------------ luci (bake + render; non esportate)
    lights = []

    def add_light(name, kind, loc, energy, color, size=0.2, aim=None, spot=None, blend=0.3):
        ld = bpy.data.lights.new(name, kind)
        ld.energy = energy
        ld.color = color
        if kind in ("POINT", "SPOT"):
            ld.shadow_soft_size = size
        if kind == "AREA":
            ld.size = size
        if kind == "SPOT":
            ld.spot_size = math.radians(spot or 45)
            ld.spot_blend = blend
        ob = bpy.data.objects.new(name, ld)
        c_light.objects.link(ob)
        ob.location = loc
        if aim is not None:
            ob.rotation_euler = Vector(aim).to_track_quat("-Z", "Y").to_euler()
        lights.append(dict(name=name, type=kind, location=[round(c, 3) for c in loc], energy_w=energy,
                           color=[round(c, 3) for c in color], aim=[round(c, 3) for c in aim] if aim is not None else None,
                           spot_deg=spot))
    for i, (top, aim) in enumerate(spot_list):
        add_light(f"LGT_Spot_Ring_{i:02d}", "SPOT", top + aim * 0.1, 2600, (1.0, 0.86, 0.70), size=0.2, aim=aim, spot=38, blend=0.35)
    add_light("LGT_Spot_Console", "SPOT", Vector((0, 0, 13.0)), 5200, (0.62, 0.82, 1.0), size=0.3, aim=(0, 0.05, -1), spot=26, blend=0.4)
    for n, p, s in lamp_points:
        col = pbr._lin(s["color"]) if s["agent"] else (0.6, 0.6, 0.7)
        add_light(f"LGT_Station_{n:02d}", "POINT", p, 60 if s["agent"] else 8, tuple(min(1.0, c * 1.0 + 0.15) for c in col), size=0.12)
    for i, (a, lc) in enumerate(lights_wash):
        warm = i % 3 != 1
        add_light(f"LGT_Wash_{i:02d}", "SPOT", lc + Vector((0, 0, 0.1)) - pol(0.05, a), 2600, (1.0, 0.72, 0.45) if warm else (0.45, 0.85, 1.0),
                  size=0.1, aim=(pol(1.0, a) * 0.35 + Vector((0, 0, 1.0))), spot=70, blend=0.6)
    for lp in machine_lamps:
        add_light(f"LGT_Machine_{len(lights):02d}", "POINT", lp + Vector((0, 0, 0.2)), 120, (1.0, 0.6, 0.2), size=0.1)
    for k in range(12):   # luci d'accento verso la volta: fanno leggere la roccia sopra la capriata
        a = 30 * k
        p = pol(15.6, a, 11.9)
        add_light(f"LGT_Up_{k:02d}", "SPOT", p, 3200, (1.0, 0.80, 0.58) if k % 2 else (0.55, 0.70, 1.0), size=0.3,
                  aim=(pol(1.0, a) * 0.9 + Vector((0, 0, 0.55))), spot=75, blend=0.7)
    for k, a in enumerate((64, 77, 90, 103, 116)):   # radenti nascoste dietro la parete KPI, verso la roccia
        add_light(f"LGT_KpiUp_{k}", "SPOT", pol(KR + 0.9, a, KZ1 + 0.4), 4200, (1.0, 0.78, 0.55) if k % 2 == 0 else (0.6, 0.75, 1.0),
                  size=0.2, aim=(pol(1.0, a) * 0.45 + Vector((0, 0, 1.0))), spot=60, blend=0.6)
    add_light("LGT_Maps", "POINT", Vector((-13.0, -5.0, 2.4)), 400, (0.3, 0.9, 1.0), size=0.5)
    add_light("LGT_Archive", "POINT", Vector((13.0, -5.0, 3.0)), 500, (1.0, 0.7, 0.35), size=0.5)
    add_light("LGT_Kpi_Fill", "AREA", Vector((0, KR - 1.2, 6.4)), 1600, (0.40, 0.55, 1.0), size=8.0, aim=(0, -1, -0.15))
    add_light("LGT_Catwalk_L", "POINT", pol(18.2, 60, 4.6), 150, (1.0, 0.8, 0.6), size=0.2)
    add_light("LGT_Catwalk_R", "POINT", pol(18.2, 120, 4.6), 150, (1.0, 0.8, 0.6), size=0.2)

    # ------------------------------------------------------------------ scala dell'ambiente (proporzioni chibi)
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.transform(Matrix.Scale(SC, 4))
        elif o.type in ("EMPTY", "LIGHT"):
            o.location = o.location * SC
            if o.type == "LIGHT":
                o.data.energy *= SC * SC
    for l in lights:
        l["location"] = [round(c * SC, 3) for c in l["location"]]
        l["energy_w"] = round(l["energy_w"] * SC * SC, 1)
    json.dump(lights, open(os.path.join(ROOT, "blender", "cave_lights.json"), "w"), indent=1)
    out = os.path.join(ROOT, "blender", "cave.blend")
    bpy.ops.wm.save_as_mainfile(filepath=out)
    tris = 0
    rows = []
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            t = len(o.data.loop_triangles)
            tris += t
            rows.append((t, o.name))
    rows.sort(reverse=True)
    print("[build_cave] tri totali:", tris, " oggetti:", len(rows), " top:", rows[:10])


# ===================================================================================================== ologrammi
def _holo_ring(fxo, c, r, w, mat, a, tilt=0.0, rot=0.0, seg=40):
    """Anello olografico sottile (nastro) con inclinazione e rotazione."""
    Rm = Matrix.Rotation(math.radians(rot), 3, "Z") @ Matrix.Rotation(math.radians(tilt), 3, "X")
    inner, outer = [], []
    for k in range(seg):
        ang = 2 * math.pi * k / seg
        d = Rm @ Vector((math.cos(ang), math.sin(ang), 0))
        inner.append(fxo._v(Vector(c) + d * (r - w), a))
        outer.append(fxo._v(Vector(c) + d * (r + w), a))
    for k in range(seg):
        k2 = (k + 1) % seg
        fxo._f([inner[k], inner[k2], outer[k2], outer[k]], mat)


def _holo_meridian(fxo, c, r, lon, w, mat, a, seg=24):
    pts = []
    for k in range(seg + 1):
        th = math.pi * k / seg - math.pi / 2
        pts.append(Vector(c) + Vector((math.cos(th) * math.cos(math.radians(lon)), math.cos(th) * math.sin(math.radians(lon)), math.sin(th))) * r)
    side = Vector((-math.sin(math.radians(lon)), math.cos(math.radians(lon)), 0)) * w
    for k in range(seg):
        vs = [fxo._v(pts[k] - side, a), fxo._v(pts[k] + side, a), fxo._v(pts[k + 1] + side, a), fxo._v(pts[k + 1] - side, a)]
        fxo._f(vs, mat)


def _terrain(fxo, c, mat, nx=16, ny=12, sx=2.2, sy=1.5):
    """Ologramma del terreno: reticolo a fili (nastri sottili orizzontali) con rilievo dal rumore."""
    def h(x, y):
        return 0.22 * max(0.0, noise.fractal(Vector((x * 1.3, y * 1.3, 0.3)), 0.6, 2.0, 4) + 0.2)
    for direction in (0, 1):
        for i in range(nx + 1 if direction == 0 else ny + 1):
            pts = []
            steps = ny if direction == 0 else nx
            for j in range(steps + 1):
                x = -sx / 2 + sx * (i / nx if direction == 0 else j / nx)
                y = -sy / 2 + sy * (j / ny if direction == 0 else i / ny)
                pts.append(Vector(c) + Vector((x, y, h(x, y))))
            for j in range(steps):
                d = (pts[j + 1] - pts[j]).normalized()
                side = Vector((-d.y, d.x, 0)) * 0.008
                edge = 1.0 - max(abs((pts[j].x - c.x) / (sx / 2)), abs((pts[j].y - c.y) / (sy / 2))) ** 4
                a = 0.15 + 0.6 * edge
                vs = [fxo._v(pts[j] - side, a), fxo._v(pts[j] + side, a), fxo._v(pts[j + 1] + side, a), fxo._v(pts[j + 1] - side, a)]
                fxo._f(vs, mat)


if __name__ == "__main__":
    build()
