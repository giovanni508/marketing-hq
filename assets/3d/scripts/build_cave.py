"""La Caverna:  blender -b --factory-startup -P build_cave.py
Hub sotterraneo high-tech: consolle del capo al centro, arco di 24 postazioni (19 agenti + 5 libere),
parete KPI sul fondo (nord), sala mappe (SO) e archivio (SE). Salva blender/cave.blend.
Convenzioni: Z su; la scena guarda verso NORD (+Y); le postazioni guardano il centro."""
import os, sys, json, math, random
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from mathutils import Vector
from shared.envgeo import Piece
from shared.toon import toon_material, flat_material, shade, hex_to_rgb
from shared.fx import FX, additive_material

ROOT = os.path.dirname(HERE)
R_ST = 11.5          # raggio dell'arco delle postazioni
ARC_STEP = 9.2       # gradi tra postazioni
N_ST = 24


def station_angle(n):
    """n = 1..24. Le prime (agenti pilota) stanno al centro dell'arco, poi si apre a coppie verso i lati."""
    k = n - 1
    off = (k // 2 + 0.5) * ARC_STEP
    return 90.0 + (off if k % 2 == 0 else -off)  # gradi, 90 = nord


def make_materials(stations):
    M = {}
    T = lambda n, c, **k: M.__setitem__(n, toon_material("cave_" + n, c, shadow_tint=k.pop("tint", (0.62, 0.60, 0.84)), mode="lights", **k))
    T("floor", "#232842", steps=2, lit=1.5)
    T("floor_dark", "#181B30", steps=2, lit=1.5)
    T("rock_a", "#2A2F52", steps=2, lit=1.5)
    T("rock_b", "#343A66", steps=2, lit=1.5)
    T("rock_c", "#20243F", steps=2, lit=1.5)
    T("steel", "#454C78", steps=2, lit=1.5)
    T("trim", "#2C3254", steps=2, lit=1.5)
    T("desk", "#3B4272", steps=2, lit=1.5)
    T("desk_top", "#4B5390", steps=2, lit=1.4)
    T("panel", "#171A2C", steps=2, lit=1.6)
    T("pad", "#272C4A", steps=2, lit=1.5)
    T("plastic", "#C9CCE0", steps=2, lit=1.0)
    T("warm", "#F2C46D", steps=2, lit=1.0)
    T("paper", "#E7DFC9", steps=2, lit=1.0)
    T("wood", "#6B4B3A", steps=2, lit=1.3)
    T("chair", "#E63946", steps=2, lit=1.1)
    M["neon_default"] = flat_material("cave_neon_default", "#6F8CFF", strength=2.0, kind="unlit")
    M["neon_cyan"] = flat_material("cave_neon_cyan", "#3FE0E8", strength=2.0, kind="unlit")
    M["neon_amber"] = flat_material("cave_neon_amber", "#FFB84D", strength=2.0, kind="unlit")
    M["lamp"] = flat_material("cave_lamp", "#FFF3D6", strength=2.5, kind="unlit")
    for st in stations:
        n = st["n"]
        col = st["color"] if st["agent"] else "#505678"
        M[f"neon_station_{n:02d}"] = flat_material(f"neon_station_{n:02d}", col, strength=2.0 if st["agent"] else 0.6, kind="unlit")
        M[f"screen_station_{n:02d}"] = flat_material(f"screen_station_{n:02d}", "#0D1224", strength=1.0, kind="screen")
    for nm, c in (("kpi_wall", "#0D1224"), ("console", "#0D1224"), ("console_left", "#0D1224"), ("console_right", "#0D1224"),
                  ("maps", "#0D1224"), ("maps_wall", "#0D1224"), ("archive", "#0D1224")):
        M[f"screen_{nm}"] = flat_material(f"screen_{nm}", c, strength=1.0, kind="screen")
    return M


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
    c_light = mk("COL_cave_lights", c_root)
    c_fx = mk("COL_cave_fx", c_root)
    # v2: coni di luce e foschia additivi (leggibili anche nel GLB, vedi shared/fx.py)
    fx = FX("cave_fx_light", c_fx)
    FXM = {}
    def fxm(key, hexc, inten):
        if key not in FXM:
            FXM[key] = additive_material(f"fx_{key}", hexc, inten)
        return FXM[key]

    # ------------------------------------------------------------ pavimento
    fl = Piece("cave_floor", c_struct)
    fl.disc((0, 0), 4.0, 0.0, "floor", seg=48)
    fl.annulus((0, 0), 4.0, 15.5, 0.0, "floor", seg=96)
    fl.annulus((0, 0), 15.5, 24.0, 0.0, "floor_dark", seg=96)
    # anelli al neon incassati
    for r0, r1, m in ((3.9, 4.0, "neon_default"), ((R_ST - 2.6), (R_ST - 2.55), "neon_default"), (14.0, 14.06, "neon_cyan"), (6.2, 6.25, "neon_default")):
        a0, a1 = (0, 360) if r0 < 8 else (-30, 210)
        fl.annulus((0, 0), r0, r1, 0.012, m, seg=120, a0=a0, a1=a1)
    # linee dati: dalla consolle a ogni postazione
    for s in stations:
        th = math.radians(station_angle(s["n"]))
        d = Vector((math.cos(th), math.sin(th), 0))
        p = Vector((-d.y, d.x, 0))
        z = 0.014
        a, b = d * 4.2, d * (R_ST - 1.9)
        vs = [fl.bm.verts.new(a + p * 0.035 + Vector((0, 0, z))), fl.bm.verts.new(b + p * 0.035 + Vector((0, 0, z))),
              fl.bm.verts.new(b - p * 0.035 + Vector((0, 0, z))), fl.bm.verts.new(a - p * 0.035 + Vector((0, 0, z)))]
        fl._face(vs, f"neon_station_{s['n']:02d}")
    # pannelli del pavimento (giunti scuri)
    for k in range(36):
        a = math.radians(k * 10)
        fl.box((10.5 * math.cos(a), 10.5 * math.sin(a), 0.004), (0.05, 13.0, 0.006), "floor_dark", rz=math.degrees(a) - 90)
    fl.finish(M)

    # ------------------------------------------------------------ roccia (pareti + volta aperta)
    rk = Piece("cave_rock", c_struct)
    rings, segs = 16, 72
    prof = lambda t: (26.0 - 1.2 * math.sin(math.pi * t) - 7.0 * t ** 3.0, 0.0 + 15.0 * t)
    phase = [rnd.uniform(0, 6.28) for _ in range(6)]
    grid = []
    for i in range(rings + 1):
        t = i / rings
        row = []
        for k in range(segs):
            a = 2 * math.pi * k / segs
            r, z = prof(t)
            n = 0.9 * math.sin(5 * a + phase[0] + t * 3) + 0.35 * math.sin(11 * a + phase[1]) + 0.5 * math.sin(3 * a + phase[2] + 4 * t)
            r += n * (0.45 + 1.0 * t)
            z += 0.4 * math.sin(7 * a + phase[3] + t * 5)
            row.append(rk.bm.verts.new(Vector((r * math.cos(a), r * math.sin(a), z))))
        grid.append(row)
    for i in range(rings):
        for k in range(segs):
            k2 = (k + 1) % segs
            tone = ("rock_a", "rock_c", "rock_a", "rock_b")[(i + (k // 6) % 2) % 4]
            if i < 2:
                tone = "rock_c"
            rk._face([grid[i][k2], grid[i][k], grid[i + 1][k], grid[i + 1][k2]], tone)
    # massi alla base
    for _ in range(46):
        a = rnd.uniform(0, 2 * math.pi)
        r = rnd.uniform(22.5, 25.0)
        s = rnd.uniform(0.9, 2.6)
        c = Vector((r * math.cos(a), r * math.sin(a), s * 0.25))
        rk.box(c, (s * 1.3, s * 1.1, s * 1.0), ("rock_a", "rock_b", "rock_c")[rnd.randrange(3)], rz=rnd.uniform(0, 360), tilt=rnd.uniform(-12, 12))
    # stalattiti nella volta
    for _ in range(26):
        a = rnd.uniform(0, 2 * math.pi)
        if 25 < math.degrees(a) < 155:
            continue
        r = rnd.uniform(12, 20)
        z0 = prof(1.0)[1] - 0.2
        h = rnd.uniform(1.2, 3.4)
        rk.cyl((r * math.cos(a), r * math.sin(a), z0 - h / 2 + 4.5), 0.5, h, ("rock_a", "rock_b")[rnd.randrange(2)], seg=5, r2=0.04, cap_top=False, cap_bot=False)
    rk.finish(M)

    # ------------------------------------------------------------ consolle del capo
    cn = Piece("boss_console", c_struct)
    cn.cyl((0, 0, 0.12), 3.6, 0.24, "steel", seg=48)
    cn.cyl((0, 0, 0.27), 3.3, 0.06, "pad", seg=48)
    cn.annulus((0, 0), 3.35, 3.6, 0.246, "neon_default", seg=96)
    cn.annulus((0, 0), 2.2, 2.26, 0.31, "neon_cyan", seg=96, a0=10, a1=170)
    # banco curvo
    for k in range(9):
        a = math.radians(20 + k * 17.5)
        c = Vector((2.05 * math.cos(a), 2.05 * math.sin(a), 0.0))
        rz = math.degrees(a) - 90
        cn.box(c + Vector((0, 0, 0.7)), (0.95, 0.62, 0.8), "desk", rz=rz)
        cn.box(c + Vector((0, 0, 1.12)), (1.0, 0.68, 0.06), "desk_top", rz=rz)
        cn.box(c + Vector((0.0, 0.0, 1.158)) - Vector((math.cos(a), math.sin(a), 0)) * 0.30, (0.9, 0.02, 0.01), "neon_default", rz=rz)
    # schermi: centro + laterali inclinati verso il capo (rivolti a sud)
    cs = Piece("boss_console_screens", c_struct)
    scr = [("console", 0.0, 2.45, 1.9, 1.05, 0.0), ("console_left", -1.65, 2.05, 1.25, 0.85, -28.0), ("console_right", 1.65, 2.05, 1.25, 0.85, 28.0)]
    for nm, x, y, w, h, rz in scr:
        zb = 1.45
        rr = math.radians(rz)
        ux = Vector((math.cos(rr), math.sin(rr), 0))
        # frame
        cs.box((x, y + 0.04, zb + h / 2 + 0.0), (w + 0.12, 0.08, h + 0.12), "panel", rz=rz)
        base = Vector((x, y, zb))
        n = Vector((math.sin(-rr) * 0 + math.sin(rr) * 0, -1, 0))
        fr = Vector((-math.sin(rr), -math.cos(rr), 0)) * -1  # direzione verso sud ruotata
        fr = Vector((math.sin(rr), -math.cos(rr), 0))
        c0 = base - ux * (w / 2) + fr * 0.0
        p0, p1 = c0 + fr * 0.0, base + ux * (w / 2)
        pts = [c0, base + ux * (w / 2), base + ux * (w / 2) + Vector((0, 0, h)), c0 + Vector((0, 0, h))]
        # il quad guarda a sud (-Y ruotato): ordine basso-sx, basso-dx, alto-dx, alto-sx visti da sud => sx = +x
        pts = [base + ux * (w / 2), base - ux * (w / 2), base - ux * (w / 2) + Vector((0, 0, h)), base + ux * (w / 2) + Vector((0, 0, h))]
        pts = [p + fr * 0.005 for p in pts]
        cs.quad_uv(*pts, f"screen_{nm}")
        cs.box((x, y + 0.04, zb - 0.06), (w + 0.2, 0.2, 0.1), "steel", rz=rz)
        cs.box((x, y + 0.04, zb + h + 0.09), (w + 0.12, 0.05, 0.03), "neon_default", rz=rz)
    cs.finish(M)
    # sedia del capo
    ch = Piece("boss_chair", c_struct)
    ch.cyl((0, -0.1, 0.45), 0.09, 0.4, "steel", seg=8)
    ch.cyl((0, -0.1, 0.68), 0.42, 0.12, "chair", seg=16)
    ch.box((0, -0.5, 1.05), (0.7, 0.1, 0.78), "chair", tilt=-8)
    for a in (0, 72, 144, 216, 288):
        ch.box((0.3 * math.cos(math.radians(a)), -0.1 + 0.3 * math.sin(math.radians(a)), 0.28), (0.5, 0.06, 0.05), "steel", rz=a)
    ch.finish(M)

    # ------------------------------------------------------------ parete KPI (nord)
    kp = Piece("kpi_wall", c_struct)
    KR, kz0, kz1 = 19.2, 3.4, 9.4
    kp.curved_screen(KR, 60, 120, kz0, kz1, "screen_kpi_wall", cols=36, rows=3)
    for a in range(60, 121, 6):
        r = math.radians(a)
        kp.box((KR * 1.004 * math.cos(r), KR * 1.004 * math.sin(r), (kz0 + kz1) / 2), (0.18, 0.18, kz1 - kz0 + 0.5), "panel", rz=math.degrees(r) - 90)
    for z, m in ((kz0 - 0.3, "panel"), (kz1 + 0.3, "panel"), (kz0 - 0.42, "neon_default"), (kz1 + 0.42, "neon_cyan")):
        kp.annulus((0, 0), KR * 1.004, KR * 1.004 + (0.3 if m == "panel" else 0.1), z, m, seg=110, a0=58, a1=122)
    for a in (56, 124):
        r = math.radians(a)
        kp.box((KR * math.cos(r), KR * math.sin(r), 4.9), (0.9, 0.9, 9.8), "steel", rz=math.degrees(r) - 90)
        kp.box((KR * math.cos(r) * 0.985, KR * math.sin(r) * 0.985, 4.9), (0.1, 0.1, 9.8), "neon_default", rz=math.degrees(r) - 90)
    kp.box((0, KR + 0.2, 1.7), (14, 0.9, 3.4), "trim")  # plinto
    for x in range(-6, 7, 2):
        kp.box((x, KR - 0.5, 1.9), (0.3, 0.05, 2.6), "neon_default")
    kp.finish(M)

    # ------------------------------------------------------------ postazioni
    for s in stations:
        n = s["n"]
        th_deg = station_angle(n)
        th = math.radians(th_deg)
        nn = f"{n:02d}"
        pc = Piece(f"station_{nn}", c_st)
        # costruzione nel sistema locale: x = tangente (destra guardando verso il centro), y = verso il centro
        def L(x, y, z):
            # locale -> mondo (origine sull'arco, y verso il centro)
            rad = Vector((math.cos(th), math.sin(th), 0))
            tang = Vector((-math.sin(th), math.cos(th), 0))  # antiorario
            return Vector((R_ST * rad.x, R_ST * rad.y, 0)) + (-tang) * x + (-rad) * y + Vector((0, 0, z))
        rzs = math.degrees(th) - 90 + 180  # rotazione del box in modo che il suo y locale punti verso il centro
        neon = f"neon_station_{nn}"
        scr = f"screen_station_{nn}"
        def B(c, size, mat, tilt=0.0):
            pc.box(L(*c), size, mat, rz=rzs, tilt=tilt)
        # schienale / pannello
        B((0, 0.06, 1.25), (1.7, 0.12, 2.5), "panel")
        B((0, 0.06, 0.12), (1.78, 0.2, 0.24), "trim")
        B((0, 0.06, 2.56), (1.78, 0.16, 0.1), "steel")
        # schermo (quad UV 0-1) rivolto verso il centro
        fr = Vector((-math.cos(th), -math.sin(th), 0))
        tg = Vector((-math.sin(th), math.cos(th), 0))
        sw, sh_, zb = 1.42, 0.9, 1.05
        c = L(0, 0.125, zb)
        # visto dal centro: sinistra = +tangente
        pts = [c + tg * (sw / 2), c - tg * (sw / 2), c - tg * (sw / 2) + Vector((0, 0, sh_)), c + tg * (sw / 2) + Vector((0, 0, sh_))]
        pc.quad_uv(*pts, scr)
        # cornice neon e barre laterali
        B((0, 0.135, zb - 0.07), (1.5, 0.03, 0.05), neon)
        B((0, 0.135, zb + sh_ + 0.07), (1.5, 0.03, 0.05), neon)
        B((-0.75, 0.135, zb + sh_ / 2), (0.05, 0.03, sh_ + 0.19), neon)
        B((0.75, 0.135, zb + sh_ / 2), (0.05, 0.03, sh_ + 0.19), neon)
        B((-0.86, 0.14, 1.25), (0.05, 0.05, 2.3), neon)
        B((0.86, 0.14, 1.25), (0.05, 0.05, 2.3), neon)
        # lampada a braccio
        B((0.7, 0.3, 2.3), (0.04, 0.5, 0.04), "steel")
        B((0.7, 0.56, 2.26), (0.14, 0.12, 0.06), "lamp")
        if s["agent"]:
            fx.cone(L(0.7, 0.56, 2.22), L(0.45, 1.05, 0.09), 0.06, 0.78, fxm(f"station_{nn}", s["color"], 0.30), seg=14, a_top=0.40, rings=3, a_pool=0.60)
        # pedana
        pc.cyl(L(0, 1.0, 0.04), 0.88, 0.08, "pad", seg=20, rz=rzs)
        pc.annulus((L(0, 1.0, 0)[0], L(0, 1.0, 0)[1]), 0.83, 0.88, 0.082, neon, seg=40)
        # scrivania bassa con piano luminoso
        B((0, 1.72, 0.22), (1.1, 0.5, 0.44), "desk")
        B((0, 1.72, 0.455), (1.16, 0.55, 0.05), "desk_top")
        B((0, 1.6, 0.485), (0.8, 0.03, 0.008), neon)
        B((-0.28, 1.78, 0.5), (0.34, 0.24, 0.02), "plastic")
        B((0.28, 1.74, 0.52), (0.1, 0.1, 0.06), "warm")
        ob = pc.finish(M)
        ob["station"] = n
        ob["agent"] = s["agent"] or "libera"
        ob["label"] = s["label"]
        ob["color"] = s["color"]
        # ancora per il personaggio (guarda verso il centro: -Y locale ruotato)
        e = bpy.data.objects.new(f"anchor_station_{nn}", None)
        e.empty_display_type = "ARROWS"
        e.empty_display_size = 0.3
        c_anchor.objects.link(e)
        e.location = L(0, 1.0, 0.08)
        phi = math.atan2(-math.cos(th), math.sin(th)) if False else math.atan2(math.cos(th), -math.sin(th))
        # il personaggio guarda -Y; vogliamo che guardi verso il centro (-rad)
        look = Vector((-math.cos(th), -math.sin(th), 0))
        e.rotation_euler = (0, 0, math.atan2(look.x, -look.y))
        e["agent"] = s["agent"] or "libera"
        e["station"] = n

    # ------------------------------------------------------------ sala mappe (sud-ovest)
    mp = Piece("map_room", c_struct)
    cx, cy = -13.0, -5.0
    mp.cyl((cx, cy, 0.14), 3.6, 0.28, "steel", seg=40)
    mp.annulus((cx, cy), 3.3, 3.6, 0.285, "neon_cyan", seg=80)
    mp.cyl((cx, cy, 0.6), 0.35, 0.9, "desk", seg=12)
    mp.cyl((cx, cy, 1.1), 1.5, 0.14, "desk_top", seg=32)
    mp.annulus((cx, cy), 1.45, 1.5, 1.18, "neon_cyan", seg=64)
    # schermo mappa orizzontale (UV 0-1), inclinato verso il capo
    base = Vector((cx, cy, 1.24))
    mp.quad_uv(base + Vector((-1.2, -0.8, 0.0)), base + Vector((1.2, -0.8, 0.0)), base + Vector((1.2, 0.8, 0.28)), base + Vector((-1.2, 0.8, 0.28)), "screen_maps")
    # parete mappa
    wa = math.radians(225 - 70)
    mp.box((cx + 3.0, cy + 2.6, 2.1), (4.0, 0.2, 2.7), "panel", rz=-35)
    p0 = Vector((cx + 3.0, cy + 2.6, 0)) + Vector((math.sin(math.radians(-35)) * 0, 0, 0))
    ux = Vector((math.cos(math.radians(-35)), math.sin(math.radians(-35)), 0))
    fr = Vector((math.sin(math.radians(-35)), -math.cos(math.radians(-35)), 0))
    cc = Vector((cx + 3.0, cy + 2.6, 0.9)) + fr * 0.11
    mp.quad_uv(cc + ux * 1.8, cc - ux * 1.8, cc - ux * 1.8 + Vector((0, 0, 2.2)), cc + ux * 1.8 + Vector((0, 0, 2.2)), "screen_maps_wall")
    for sgn in (-1, 1):
        mp.box(Vector((cx + 3.0, cy + 2.6, 2.1)) + ux * (2.1 * sgn), (0.1, 0.1, 2.9), "neon_cyan", rz=-35)
    for k in range(5):
        a = math.radians(-10 + k * 18)
        mp.box((cx + 3.9 * math.cos(a), cy + 3.9 * math.sin(a), 0.5), (0.7, 0.7, 1.0), "steel", rz=math.degrees(a))
        mp.box((cx + 3.9 * math.cos(a), cy + 3.9 * math.sin(a), 1.05), (0.5, 0.5, 0.08), "neon_cyan", rz=math.degrees(a))
    # v2: ologramma sopra il tavolo (anelli e globo), segnaposto sulla mappa, sgabelli, terminali, binari a terra
    for k, (z, r) in enumerate(((1.55, 1.15), (1.85, 0.95), (2.15, 0.7))):
        mp.annulus((cx, cy), r - 0.035, r, z, "neon_cyan", seg=56)
    mp.cyl((cx, cy, 1.33), 0.08, 0.18, "neon_cyan", seg=10)
    for (dx, dy, m) in ((-0.6, 0.2, "chair"), (0.4, -0.3, "warm"), (0.7, 0.45, "neon_amber"), (-0.2, -0.5, "chair"), (0.1, 0.6, "neon_cyan")):
        mp.cyl((cx + dx, cy + dy, 1.36), 0.05, 0.16, m, seg=8, r2=0.0)
    for k in range(4):
        a = math.radians(45 + k * 90)
        sx_, sy_ = cx + 2.25 * math.cos(a), cy + 2.25 * math.sin(a)
        mp.cyl((sx_, sy_, 0.55), 0.06, 0.5, "steel", seg=8)
        mp.cyl((sx_, sy_, 0.82), 0.26, 0.08, "pad", seg=14)
        mp.annulus((sx_, sy_), 0.22, 0.26, 0.865, "neon_cyan", seg=20)
    for k in range(3):
        a = math.radians(200 + k * 25)
        tc_ = Vector((cx + 3.2 * math.cos(a), cy + 3.2 * math.sin(a), 0))
        mp.box(tc_ + Vector((0, 0, 0.55)), (0.9, 0.5, 1.1), "desk", rz=math.degrees(a) + 90)
        mp.box(tc_ + Vector((0, 0, 1.2)), (0.85, 0.06, 0.5), "panel", rz=math.degrees(a) + 90, tilt=-12)
        mp.box(tc_ + Vector((0, 0, 1.2)) - Vector((math.cos(a), math.sin(a), 0)) * 0.04, (0.7, 0.02, 0.36), "neon_cyan", rz=math.degrees(a) + 90, tilt=-12)
    for r in (2.2, 2.6):
        mp.annulus((cx, cy), r - 0.03, r, 0.29, "neon_cyan", seg=64, a0=20, a1=160)
        mp.annulus((cx, cy), r - 0.03, r, 0.29, "neon_cyan", seg=64, a0=200, a1=340)
    mp.finish(M)
    fx.sphere((cx, cy, 1.85), 0.55, fxm("holo", "#3FE0E8", 1.2), a=0.32, seg=14, rows=7)
    fx.cone((cx, cy, 9.0), (cx, cy, 1.2), 0.35, 1.7, fxm("maps", "#3FE0E8", 0.25), seg=18, a_top=0.5, a_pool=0.0, pool=False)
    fx.disc((cx, cy, 0.30), 3.4, fxm("maps_floor", "#3FE0E8", 0.35), a_center=0.5, seg=28)

    # ------------------------------------------------------------ archivio (sud-est)
    ar = Piece("archive", c_struct)
    ax, ay = 13.0, -5.0
    ar.cyl((ax, ay, 0.14), 3.6, 0.28, "steel", seg=40)
    ar.annulus((ax, ay), 3.3, 3.6, 0.285, "neon_amber", seg=80)
    for k in range(7):
        a = math.radians(35 + k * 17)
        c = Vector((ax + 3.1 * math.cos(a), ay + 3.1 * math.sin(a), 0))
        rz = math.degrees(a) - 90
        ar.box(c + Vector((0, 0, 1.4)), (1.15, 0.5, 2.8), "panel", rz=rz)
        for r_ in range(5):
            for c_ in range(2):
                off = Vector((math.cos(a - math.pi / 2), math.sin(a - math.pi / 2), 0)) * (-0.28 + 0.56 * c_)
                pos = c + off - Vector((math.cos(a), math.sin(a), 0)) * 0.27 + Vector((0, 0, 0.45 + r_ * 0.48))
                ar.box(pos, (0.5, 0.05, 0.38), ("desk", "steel")[(r_ + c_) % 2], rz=rz)
                ar.box(pos - Vector((math.cos(a), math.sin(a), 0)) * 0.03, (0.18, 0.03, 0.05), "neon_amber", rz=rz)
    # terminale
    ar.box((ax - 0.3, ay + 0.4, 0.5), (0.9, 0.7, 1.0), "desk")
    ar.box((ax - 0.3, ay + 0.4, 1.02), (1.0, 0.8, 0.06), "desk_top")
    tc = Vector((ax - 0.3, ay + 0.4, 1.3))
    ar.box(tc + Vector((0, 0.35, 0.1)), (1.1, 0.06, 0.7), "panel", tilt=-6)
    ar.quad_uv(tc + Vector((0.5, 0.31, -0.22)), tc + Vector((-0.5, 0.31, -0.22)), tc + Vector((-0.5, 0.31, 0.38)), tc + Vector((0.5, 0.31, 0.38)), "screen_archive", flip=False)
    # v2: due isole di scaffali, scatole e raccoglitori, scala mobile su binario, casse a terra, lampada da tavolo
    for iy, ang in ((-1.2, 10), (1.3, -12)):
        ic = Vector((ax + 0.9, ay + iy, 0))
        ar.box(ic + Vector((0, 0, 1.1)), (2.2, 0.55, 2.2), "panel", rz=ang)
        u_ = Vector((math.cos(math.radians(ang)), math.sin(math.radians(ang)), 0))
        v_ = Vector((-u_.y, u_.x, 0))
        for r_ in range(4):
            z = 0.35 + r_ * 0.5
            ar.box(ic + Vector((0, 0, z - 0.2)), (2.25, 0.6, 0.04), "steel", rz=ang)
            for k in range(5):
                for sd in (-1, 1):
                    h = 0.30 + 0.06 * ((k + r_) % 3)
                    pos = ic + u_ * (-0.85 + k * 0.42) + v_ * (sd * 0.2) + Vector((0, 0, z - 0.18 + h / 2))
                    ar.box(pos, (0.34, 0.26, h), ("paper", "wood", "warm", "paper")[(k * 3 + r_ + (sd > 0)) % 4], rz=ang)
        ar.box(ic + Vector((0, 0, 2.24)), (2.1, 0.08, 0.04), "neon_amber", rz=ang)
    # scala mobile appoggiata agli scaffali perimetrali
    a = math.radians(69)
    lc = Vector((ax + 2.5 * math.cos(a), ay + 2.5 * math.sin(a), 0))
    for sd in (-1, 1):
        ar.box(lc + Vector((math.cos(a - math.pi / 2), math.sin(a - math.pi / 2), 0)) * 0.22 * sd + Vector((0, 0, 1.3)), (0.05, 0.05, 2.7), "wood", rz=math.degrees(a), tilt=0)
    for k in range(6):
        ar.box(lc + Vector((0, 0, 0.3 + k * 0.42)), (0.48, 0.05, 0.04), "wood", rz=math.degrees(a) - 90)
    for k, (dx, dy) in enumerate(((-1.6, -1.4), (-1.9, -0.9), (-1.7, -1.4))):
        ar.box((ax + dx, ay + dy, 0.43 + (0.36 if k == 2 else 0)), (0.6, 0.45, 0.36), "wood")
        ar.box((ax + dx, ay + dy - 0.23, 0.43 + (0.36 if k == 2 else 0)), (0.3, 0.01, 0.06), "neon_amber")
    ar.cyl((ax - 0.7, ay + 0.55, 1.22), 0.05, 0.3, "steel", seg=8)
    ar.cyl((ax - 0.7, ay + 0.55, 1.42), 0.14, 0.1, "warm", seg=12, r2=0.06)
    ar.finish(M)
    fx.cone((ax, ay, 9.0), (ax, ay, 0.3), 0.35, 2.4, fxm("archive", "#FFB84D", 0.20), seg=18, a_top=0.45, a_pool=0.45)
    fx.cone((ax - 0.7, ay + 0.55, 1.36), (ax - 0.5, ay + 0.45, 1.06), 0.05, 0.45, fxm("archive_lamp", "#FFD08A", 0.6), seg=12, a_top=0.6, a_pool=0.6, rings=2)

    # ------------------------------------------------------------ travatura e luci in volta
    tr = Piece("overhead_rig", c_struct)
    for r, z in ((16.0, 11.3), (9.0, 12.6), (4.5, 13.4)):
        pts = 48
        ring = []
        for k in range(pts + 1):
            a = 2 * math.pi * k / pts
            ring.append(Vector((r * math.cos(a), r * math.sin(a), z)))
        for k in range(pts):
            a = ring[k]
            b = ring[k + 1]
            m = (a + b) / 2
            L = (b - a).length
            rz = math.degrees(math.atan2(b.y - a.y, b.x - a.x))
            tr.box(m, (L * 1.02, 0.14, 0.14), "steel", rz=rz)
            if k % 2 == 0:
                tr.box(m - Vector((0, 0, 0.16)), (L * 0.7, 0.05, 0.05), "neon_default" if r > 8 else "neon_cyan", rz=rz)
    for k in range(12):
        a = math.radians(k * 30 + 15)
        tr.box((16.0 * math.cos(a), 16.0 * math.sin(a), 11.0), (0.5, 0.5, 0.2), "lamp", rz=math.degrees(a))
        # puntoni verso il centro
        tr.box((10.0 * math.cos(a), 10.0 * math.sin(a), 12.2), (12.0, 0.08, 0.08), "trim", rz=math.degrees(a))
    tr.finish(M)
    # coni dalla volta: 12 fari caldi verso il pavimento + fascio ciano sulla consolle del capo
    for k in range(12):
        a = math.radians(k * 30 + 15)
        top = Vector((16.0 * math.cos(a), 16.0 * math.sin(a), 10.85))
        bot = Vector((12.5 * math.cos(a), 12.5 * math.sin(a), 0.05))
        fx.cone(top, bot, 0.22, 2.2, fxm("ceiling", "#FFE6B8", 0.07), seg=16, a_top=0.40, a_pool=0.55)
    fx.cone((0, 0, 13.2), (0, 0, 1.0), 0.5, 2.6, fxm("console", "#58C8FF", 0.16), seg=20, a_top=0.40, a_pool=0.0, pool=False)
    # foschia a terra (sostituisce la nebbia volumetrica nel realtime) e alone blu davanti alla parete KPI
    fx.disc((0, 0, 0.06), 15.5, fxm("haze", "#3A4C9E", 0.55), a_center=0.40, seg=40, rings=4)
    fx.disc((0, 9.2, 0.07), 6.0, fxm("kpi_glow", "#4F7BFF", 0.55), a_center=0.45, seg=28)
    fx.finish()

    # ------------------------------------------------------------ luci (documentate, non esportate nel GLB)
    lights = []
    def add_light(name, kind, loc, energy, color, size=1.0, rot=None):
        ld = bpy.data.lights.new(name, kind)
        ld.energy = energy
        ld.color = color
        if kind == "SUN":
            ld.angle = math.radians(2)
        if kind == "AREA":
            ld.size = size
        ob = bpy.data.objects.new(name, ld)
        c_light.objects.link(ob)
        ob.location = loc
        if rot:
            ob.rotation_euler = [math.radians(a) for a in rot]
        lights.append(dict(name=name, type=kind, location=list(loc), energy=energy, color=list(color), rotation_deg=rot))
    add_light("LGT_Key_Sun", "SUN", (0, -8, 14), 2.2, (1.0, 0.95, 0.9), rot=(52, 0, -20))
    add_light("LGT_Kpi_Wash", "AREA", (0, 12, 10), 3000, (0.45, 0.6, 1.0), size=14, rot=(-70, 0, 0))
    add_light("LGT_Console", "POINT", (0, 0, 4.0), 800, (0.4, 0.9, 1.0))
    json.dump(lights, open(os.path.join(ROOT, "blender", "cave_lights.json"), "w"), indent=2)

    # ------------------------------------------------------------ scala dell'ambiente (proporzioni chibi)
    from mathutils import Matrix
    SC = 0.78
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.transform(Matrix.Scale(SC, 4))
        elif o.type in ("EMPTY", "LIGHT"):
            o.location = o.location * SC
    for l in lights:
        l["location"] = [c * SC for c in l["location"]]
    json.dump(lights, open(os.path.join(ROOT, "blender", "cave_lights.json"), "w"), indent=2)
    # ------------------------------------------------------------ salvataggio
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
    print("[build_cave] tri totali:", tris, " oggetti:", len(rows), " top:", rows[:6])


if __name__ == "__main__":
    build()
