"""Oggetti di ruolo dei personaggi eroe (v3) diversi da Kai. Registrati in props.PROPS: tipo -> (ossa, costruzione).

- `holo_bubble_stamp` (Nilo)  blocco note OLOGRAFICO a forma di fumetto (cornice avorio, pagina di luce con le stelline
                               della recensione), penna di luce A SCOMPARSA nel pugno destro (osso `pen`, scala) e timbro
                               a stella sulle nocche del guanto destro (osso `stamp`): timbrando lascia una stella di
                               luce sulla pagina (osso `stamp_mark`, scala 0 -> 1).
- `holo_news_mug` (Mira)      vedi build_holo_news_mug
- `drawer_lens` (Orso)        vedi build_drawer_lens

Tutto pesato su ossa dedicate; i materiali di luce hanno `glow = True` (bloom nell'app)."""
import math
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix
from shared import geo, rig
from shared.rig import arm_points
from shared.toon import hex_to_rgb, shade
from shared.fx import ATTR as FX_ATTR
import props
from props import (carry_bone, grip_bone, grip_axis, carry_matrix, store_matrix, add_bones, transform_bm,
                   outline_poly_prism, rounded_rect, star_poly, np_image)
import hero

TINT_LIGHT = (0.80, 0.74, 0.86)
TINT_DARK = (0.58, 0.58, 0.96)


def glow_mat(ctx, key, hex_):
    m = ctx["flat"](key, hex_, strength=1.0)
    m["glow"] = True
    return m


def holo_texture(name, draw, w, h):
    """Immagine per un pannello olografico: fondo nero (invisibile in additivo), `draw(a, yy, xx)` disegna."""
    a = np.zeros((h, w, 3), dtype=np.float32)
    yy, xx = np.mgrid[:h, :w]
    draw(a, yy, xx)
    a[::4] *= 0.66   # linee di scansione
    return np_image(name, np.clip(a, 0, 1))


def _star_mask(yy, xx, cx, cy, r):
    ang = np.arctan2(-(yy - cy), xx - cx)
    rr = np.hypot(xx - cx, yy - cy)
    k = (np.cos(5 * (ang - np.pi / 2)) + 1) / 2
    return rr <= r * (0.48 + 0.52 * k ** 3)


def holo_mat(ctx, key, img, glow_hex):
    """Come hero.holo_material ma con nome e colore propri (piu' pannelli per personaggio)."""
    name = f"screen_{ctx['cfg']['id']}_{key}"
    mat = hero.holo_material(ctx, img)
    mat.name = name
    rgb = hex_to_rgb(glow_hex)
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = glow_hex
    return mat


# ===================================================================================================== NILO
NOTE_W, NOTE_H = 0.150, 0.112
NOTE_CARRY = {"L_arm_upper": (-32, 0, 22), "L_arm_lower": (-78, 0, 12), "L_hand": (-10, 0, 0)}
PEN_FRONT = 0.118
PEN_TILT = 35.0
STAMP_D = 0.089       # nocche: fine della mano lungo l'asse
STAMP_R = 0.017
STAMP_T = 0.012
STAMP_FACE = STAMP_D - 0.004 + STAMP_T + 0.0032   # faccia del timbro (stella) lungo l'asse della mano


def bubble_outline():
    return hero.bubble_poly(NOTE_W, NOTE_H, 0.036, n=4, tail=(-1, 0.30, 0.034, 0.016))


def note_holo_image(name, glow_hex, star_hex):
    g = np.array(hex_to_rgb(glow_hex)) ** (1 / 2.2)
    st = np.array(hex_to_rgb(star_hex)) ** (1 / 2.2)
    W, H = 320, 256

    def draw(a, yy, xx):
        a[:] = g * 0.12
        # bordo luminoso interno
        m = (xx < 7) | (xx > W - 8) | (yy < 7) | (yy > H - 8)
        a[m] = g * 0.85
        for i in range(5):
            a[_star_mask(yy, xx, 58 + i * 40, 50, 17)] = st if i < 4 else g * 0.30
        for j, y in enumerate(range(96, 232, 26)):
            ln = W - 70 - (j % 3) * 46
            a[y:y + 7, 36:ln] = g * (0.92 if j < 3 else 0.45)
    return holo_texture(name, draw, W, H)


def bones_holo_bubble_stamp(cfg):
    S, E, W, T, d = arm_points("R")
    return [carry_bone("notepad", "L"), grip_bone("pen", "R", PEN_FRONT, tilt=PEN_TILT),
            ("stamp", "R_hand", tuple(W + d * 0.043), tuple(W + d * STAMP_FACE))]


def build_holo_bubble_stamp(ctx, cfg):
    p = cfg["prop"]
    h = cfg["hero"]
    arm = ctx["arm"]
    cid = cfg["id"]
    mat = ctx["mat"]
    coll = ctx["coll"]
    out = {"meshes": []}
    m_frame = mat("note_frame", h["cream"], TINT_LIGHT, lit=1.05)
    m_grip = mat("note_grip", h["secondary"], TINT_DARK, lit=1.5)
    m_glow = hero.M_(ctx, "glow")
    # ------------------------------------------------ blocco note olografico, portato nella mano sinistra
    to_rest = carry_matrix(arm, "L", NOTE_CARRY, (-0.094, -0.034, 0.054), tilt=-14)
    store_matrix(arm, "notepad_to_rest", to_rest)
    arm["notepad_dims"] = [NOTE_W, NOTE_H, 0.0]
    poly = bubble_outline()
    # cornice: tubo avorio lungo il contorno del fumetto
    bm = bmesh.new()
    ring = [Vector((x, 0.0, z)) for x, z in poly]
    geo.tube(bm, ring, [(0.0046, 0.0052)] * len(ring), seg=5, caps=("none", "none"), closed=True, up=Vector((0, -1, 0)))
    # impugnatura sul bordo vicino alla mano (cilindretto scuro con anello di luce)
    gx = NOTE_W / 2 + 0.002
    geo.tube(bm, [Vector((gx, 0, -0.026)), Vector((gx, 0, 0.022))], [0.0085, 0.0085], seg=8, caps=("round", "round"), mat=1)
    geo.tube(bm, [Vector((gx, 0, 0.004)), Vector((gx, 0, 0.010))], [0.0094, 0.0094], seg=8, caps=("flat", "flat"), mat=2)
    transform_bm(bm, to_rest)
    frame = geo.make_object("notepad", bm, coll, [m_frame, m_grip, m_glow])
    rig.assign_all(frame, "notepad")
    out["meshes"].append(frame)
    ctx["outline_special"]["notepad"] = 0.0030
    # pagina di luce (ologramma additivo, UV 0-1 sul rettangolo del fumetto)
    img = note_holo_image(f"{cid}_note_holo", h["glow"], p.get("star", "#FFC94D"))
    m_page = holo_mat(ctx, "note", img, h["glow"])
    bm = bmesh.new()
    inner = [(x * 0.955, z * 0.95) for x, z in poly]
    outline_poly_prism(bm, inner, 0.0, 0.0, front_only=True, mat_front=0,
                       uv=lambda x, z: (0.5 + x / NOTE_W, 0.5 + z / NOTE_H))
    transform_bm(bm, to_rest)
    page = geo.make_object("notepad_page", bm, ctx["face_coll"], [m_page], smooth=False)
    rig.assign_all(page, "notepad")
    page.visible_shadow = False
    out["meshes"].append(page)
    # ------------------------------------------------ stella di luce lasciata dal timbro (osso `stamp_mark`)
    mc = Vector((-0.030, -0.0016, -0.017))
    m_star = glow_mat(ctx, "stamp_light", p.get("star", "#FFC94D"))
    bm = bmesh.new()
    outline_poly_prism(bm, star_poly(0.019, 0.0082, cx=mc.x, cz=mc.z), mc.y, mc.y, mat_front=0, front_only=True)
    for (dx, dz, r) in ((0.026, 0.012, 0.0060), (-0.022, 0.016, 0.0048), (0.022, -0.016, 0.0042)):
        sp4 = [(mc.x + dx + (r if k % 2 == 0 else r * 0.30) * math.cos(math.radians(90 + 45 * k)),
                mc.z + dz + (r if k % 2 == 0 else r * 0.30) * math.sin(math.radians(90 + 45 * k))) for k in range(8)]
        outline_poly_prism(bm, sp4, mc.y, mc.y, mat_front=0, front_only=True)
    transform_bm(bm, to_rest)
    mk = geo.make_object("stamp_mark", bm, ctx["face_coll"], [m_star], smooth=False)
    rig.assign_all(mk, "stamp_mark")
    mk.visible_shadow = False
    out["meshes"].append(mk)
    mh = to_rest @ mc
    mt = to_rest @ (mc + Vector((0, -0.03, 0)))
    add_bones(arm, [("stamp_mark", "notepad", tuple(mh), tuple(mt))])
    arm["stamp_mark_local"] = list(mc)
    # ------------------------------------------------ penna di luce a scomparsa (osso `pen`, testa nel pugno)
    c, ax = grip_axis("R", tilt=PEN_TILT)
    m_body = mat("pen_body", h["cream"], TINT_LIGHT, lit=1.05)
    m_band = mat("pen_band", h["main"], (0.62, 0.60, 0.92))
    bm = bmesh.new()
    geo.tube(bm, [c - ax * 0.008, c + ax * 0.040, c + ax * 0.090], [0.0078, 0.0076, 0.0068], seg=8, caps=("round", "flat"), mat=0)
    geo.tube(bm, [c + ax * 0.050, c + ax * 0.064], [0.0084, 0.0084], seg=8, caps=("flat", "flat"), mat=1)
    geo.tube(bm, [c + ax * 0.090, c + ax * (PEN_FRONT - 0.004), c + ax * PEN_FRONT], [0.0052, 0.0030, 0.0014], seg=8,
             caps=("flat", "round"), mat=2)
    pen = geo.make_object("pen", bm, coll, [m_body, m_band, m_glow])
    rig.assign_all(pen, "pen")
    out["meshes"].append(pen)
    arm["pen_rest"] = [*c, *(c + ax * PEN_FRONT)]
    # ------------------------------------------------ timbro sulle nocche del guanto destro (osso `stamp`)
    S, E, W, T, d = arm_points("R")
    sc = W + d * (STAMP_D - 0.004)
    m_st = mat("stamp_body", h["secondary"], TINT_DARK, lit=1.5)
    m_rub = mat("stamp_rubber", p.get("star", "#FFC94D"), (0.80, 0.62, 0.62), lit=1.1)
    bm = bmesh.new()
    geo.tube(bm, [sc, sc + d * STAMP_T], [STAMP_R, STAMP_R * 1.02], seg=12, caps=("none", "flat"), mat=0)
    geo.tube(bm, [sc - d * 0.004, sc], [STAMP_R * 0.82, STAMP_R], seg=12, caps=("flat", "none"), mat=0)
    q = Vector((0, -1, 0)).rotation_difference(d)
    st = bmesh.new()
    outline_poly_prism(st, star_poly(0.0130, 0.0058), -0.0032, 0.0, mat_front=1, mat_back=1, mat_side=1)
    for v in st.verts:
        v.co = sc + d * STAMP_T + q @ v.co
    tmp = bpy.data.meshes.new("t")
    st.to_mesh(tmp)
    st.free()
    bm.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)
    stamp = geo.make_object("R_stamp", bm, coll, [m_st, m_rub])
    rig.assign_all(stamp, "stamp")
    out["meshes"].append(stamp)
    ctx["outline_special"]["R_stamp"] = 0.0028
    ctx["outline_skip"].update({"stamp_mark", "pen", "notepad_page"})
    arm["grip_bones"] = ["pen", "stamp"]
    return out


props.PROPS["holo_bubble_stamp"] = (bones_holo_bubble_stamp, build_holo_bubble_stamp)


# ===================================================================================================== MIRA
# Giornale olografico: rotolo-proiettore orizzontale nella mano sinistra (osso `newspaper`); la pagina di luce
#   (`news_page`) si srotola verso il basso (scala 0,08 -> 1: arrotolata sta tutta dentro il rotolo).
# Tazza luminosa (`mug`, figlia di `root`): nella mano destra; in `working` e' agganciata al mignolo sinistro.
# Penna-evidenziatore di luce (`highlighter`, figlio di `root`): agganciata al rotolo; in `working` nella mano destra.
# Le ossa figlie di `root` sono calcolate fotogramma per fotogramma nello spazio dell'armatura (anim_cast.py).
MUG_R, MUG_H = 0.034, 0.078
MUG_CARRY = {"R_arm_upper": (-24, 0, -18), "R_arm_lower": (-74, 0, -14), "R_hand": (-4, 0, 0)}
SCROLL_CARRY = {"L_arm_upper": (-30, 0, 20), "L_arm_lower": (-80, 0, 12), "L_hand": (-6, 0, 0)}
NEWS_LEN, NEWS_R = 0.190, 0.021
NEWS_HAND = 0.064            # estremo del rotolo dal lato della mano
PAGE_W, PAGE_H = 0.130, 0.150
PAGE_CX = -0.020             # pagina spostata verso l'estremo libero (lontana dalla mano che regge)
HL_FRONT = 0.122
HL_TILT = 38.0


def news_holo_image(name, glow_hex, teal_hex, sun_hex):
    g = np.array(hex_to_rgb(glow_hex)) ** (1 / 2.2)
    te = np.array(hex_to_rgb(teal_hex)) ** (1 / 2.2)
    su = np.array(hex_to_rgb(sun_hex)) ** (1 / 2.2)
    W, H = 384, 352

    def draw(a, yy, xx):
        a[:] = g * 0.22
        m = (xx < 8) | (xx > W - 9) | (yy < 8) | (yy > H - 9)
        a[m] = g * 1.0
        a[16:40, 16:W - 16] = g * 0.85                 # testata
        a[24:32, 28:150] = g * 0.20
        a[48:52, 16:W - 16] = g * 0.45
        base = 200
        for i, (hh, cc) in enumerate(((60, te), (95, te), (78, su), (128, te), (110, su), (150, te))):
            x = 24 + i * 30
            a[base - hh:base, x:x + 20] = cc
        a[base:base + 3, 18:206] = g
        xs = np.linspace(222, W - 24, 80)
        ys = 190 - 70 * (xs - 222) / (W - 246) - 18 * np.sin((xs - 222) / 22.0)
        for x, y in zip(xs.astype(int), ys.astype(int)):
            a[y - 3:y + 3, x - 2:x + 2] = g
        a[base:base + 3, 218:W - 18] = g
        # sole che sorge (lo stesso motivo dell'emblema) in alto a destra
        d = np.hypot(xx - (W - 52), yy - 34)
        a[(d < 14) & (yy < 36)] = su
        for c0 in (16, 200):
            for j in range(6):
                y = 222 + j * 20
                a[y:y + 7, c0:c0 + 168 - (j % 3) * 30] = g * 0.55
    return holo_texture(name, draw, W, H)


def bones_holo_news_mug(cfg):
    return []


def build_holo_news_mug(ctx, cfg):
    p = cfg["prop"]
    h = cfg["hero"]
    arm = ctx["arm"]
    cid = cfg["id"]
    mat = ctx["mat"]
    coll = ctx["coll"]
    out = {"meshes": []}
    m_glow = hero.M_(ctx, "glow")
    # ------------------------------------------------ rotolo-proiettore, portato nella mano sinistra
    to_rest_n = carry_matrix(arm, "L", SCROLL_CARRY, (-0.078, -0.030, 0.012), tilt=0, yaw=0)
    store_matrix(arm, "newspaper_to_rest", to_rest_n)
    m_roll = mat("scroll", h["secondary"], TINT_DARK, lit=1.45)
    m_cap = mat("scroll_cap", h["cream"], TINT_LIGHT)
    bm = bmesh.new()
    X = Vector((1, 0, 0))
    # il rotolo e' piu' corto dal lato della mano (+X): il tappo sta nel pugno, non verso il polsino
    a0, a1 = X * (-NEWS_LEN / 2), X * NEWS_HAND
    geo.tube(bm, [a0 + X * 0.016, a1 - X * 0.016], [NEWS_R, NEWS_R], seg=12, caps=("none", "none"), up=Vector((0, -1, 0)), twist=0.13)
    for sgn, e in ((-1, a0), (1, a1)):
        geo.tube(bm, [e - X * sgn * 0.016, e - X * sgn * 0.004, e], [NEWS_R * 1.12, NEWS_R * 1.12, NEWS_R * 0.9], seg=12,
                 caps=("none", "flat"), up=Vector((0, -1, 0)), mat=1, twist=0.13)
        geo.tube(bm, [e - X * sgn * 0.020, e - X * sgn * 0.016], [NEWS_R * 1.02] * 2, seg=12, caps=("none", "none"),
                 up=Vector((0, -1, 0)), mat=2, twist=0.13)
    # fessura luminosa sul davanti (da qui esce la pagina)
    geo.tube(bm, [Vector((-NEWS_LEN / 2 + 0.024, -NEWS_R * 0.96, -NEWS_R * 0.22)), Vector((NEWS_HAND - 0.026, -NEWS_R * 0.96, -NEWS_R * 0.22))],
             [(0.0026, 0.0040)] * 2, seg=4, caps=("round", "round"), up=Vector((0, -1, 0)), mat=2)
    transform_bm(bm, to_rest_n)
    news = geo.make_object("newspaper", bm, coll, [m_roll, m_cap, m_glow])
    rig.assign_all(news, "newspaper")
    out["meshes"].append(news)
    # pagina di luce: cardine dentro il rotolo, pende verso il basso (-Z locale), faccia verso -Y
    hinge_l = Vector((PAGE_CX, -NEWS_R * 0.30, -NEWS_R * 0.20))
    img = news_holo_image(f"{cid}_news_holo", h["glow"], p.get("teal_light", "#5FE0C8"), p.get("sun", "#FFC94D"))
    m_page = holo_mat(ctx, "news", img, h["glow"])
    bm = bmesh.new()
    rows = []
    for j in range(4):
        v = j / 3
        rows.append([hinge_l + Vector((-PAGE_W / 2 + PAGE_W * i / 4, -0.010 * math.sin(math.pi * v) - 0.004 * math.sin(math.pi * i / 4), -PAGE_H * v))
                     for i in range(5)])
    vv, faces = geo.grid_patch(bm, rows, mat=0, flip=True)
    lay = bm.loops.layers.uv.new("UVMap")
    for f in faces:
        if f.normal.y > 0:
            f.normal_flip()
        for l in f.loops:
            q = l.vert.co - hinge_l
            l[lay].uv = (0.5 + q.x / PAGE_W, 1.0 + q.z / PAGE_H)
    transform_bm(bm, to_rest_n)
    page = geo.make_object("news_page", bm, ctx["face_coll"], [m_page], smooth=False)
    rig.assign_all(page, "news_page")
    page.visible_shadow = False
    out["meshes"].append(page)
    # ------------------------------------------------ tazza luminosa: costruita nella mano destra (posa di trasporto)
    to_rest_m = carry_matrix(arm, "R", MUG_CARRY, (0.050, -0.040, 0.022), tilt=0, yaw=0)
    store_matrix(arm, "mug_to_rest", to_rest_m)
    m_mug = mat("mug", p.get("mug", h["cream"]), TINT_LIGHT, lit=1.05)
    m_band = mat("mug_band", h["secondary"], TINT_DARK, lit=1.4)
    m_coffee = glow_mat(ctx, "mug_light", p.get("drink", "#FFD08A"))
    bm = bmesh.new()
    zb, zt = -MUG_H / 2, MUG_H / 2
    U = Vector((1, 0, 0))
    geo.tube(bm, [Vector((0, 0, zb)), Vector((0, 0, zb + 0.020)), Vector((0, 0, zt - 0.020)), Vector((0, 0, zt))],
             [MUG_R * 0.94, MUG_R, MUG_R, MUG_R * 1.02], seg=14, caps=("flat", "none"), up=U, twist=0.11)
    geo.tube(bm, [Vector((0, 0, zt - 0.034)), Vector((0, 0, zt - 0.016))], [MUG_R * 1.02] * 2, seg=14, caps=("none", "none"), up=U, mat=1, twist=0.11)
    geo.tube(bm, [Vector((0, 0, zt - 0.027)), Vector((0, 0, zt - 0.023))], [MUG_R * 1.03] * 2, seg=14, caps=("none", "none"), up=U, mat=2, twist=0.11)
    geo.tube(bm, [Vector((0, 0, zt)), Vector((0, 0, zt - 0.010))], [MUG_R * 1.02, MUG_R * 0.86], seg=14, caps=("none", "none"), up=U, twist=0.11)
    geo.tube(bm, [Vector((0, 0, zt - 0.012)), Vector((0, 0, zt - 0.0105))], [MUG_R * 0.86, MUG_R * 0.86], seg=14, caps=("none", "flat"), up=U,
             mat=2, twist=0.11)
    hp = [Vector((-MUG_R * 0.95, 0, 0.022)), Vector((-MUG_R - 0.020, 0, 0.018)), Vector((-MUG_R - 0.026, 0, 0.0)),
          Vector((-MUG_R - 0.020, 0, -0.018)), Vector((-MUG_R * 0.95, 0, -0.022))]
    geo.tube(bm, hp, [(0.0065, 0.0050)] * 5, seg=6, caps=("flat", "flat"), up=Vector((0, 1, 0)), mat=1)
    transform_bm(bm, to_rest_m)
    mug = geo.make_object("mug", bm, coll, [m_mug, m_band, m_coffee])
    rig.assign_all(mug, "mug")
    out["meshes"].append(mug)
    m_steam = glow_mat(ctx, "steam", p.get("steam", "#FFE7C2"))
    bm = bmesh.new()
    # tre volute PARALLELE (stessa fase): non si incrociano mai (niente forme a X)
    for k, (dx, hh, ph) in enumerate(((-0.015, 0.062, 0.0), (0.0, 0.082, 0.25), (0.015, 0.060, 0.5))):
        pts = [Vector((dx + 0.0055 * math.sin(ph + j * 1.1), 0.003 * math.cos(ph + 0.8 * j), zt + 0.012 + hh * j / 6.0)) for j in range(7)]
        geo.tube(bm, pts, [0.0042, 0.0048, 0.0046, 0.0042, 0.0036, 0.0028, 0.0016], seg=4, caps=("round", "round"), twist=0.3)
    transform_bm(bm, to_rest_m)
    st = geo.make_object("steam", bm, ctx["face_coll"], [m_steam])
    rig.assign_all(st, "steam")
    st.visible_shadow = False
    out["meshes"].append(st)
    # ------------------------------------------------ penna-evidenziatore di luce: costruita nel pugno destro
    c2, ax2 = grip_axis("R", tilt=HL_TILT)
    m_hl = mat("highlighter", h["cream"], TINT_LIGHT, lit=1.05)
    m_hl_cap = mat("highlighter_cap", h["secondary"], TINT_DARK, lit=1.4)
    bm = bmesh.new()
    geo.tube(bm, [c2 - ax2 * 0.020, c2 + ax2 * 0.080], [(0.0090, 0.0072)] * 2, seg=8, caps=("round", "flat"), up=Vector((1, 0, 0)), twist=0.2)
    geo.tube(bm, [c2 + ax2 * 0.080, c2 + ax2 * 0.104], [(0.0078, 0.0060), (0.0058, 0.0040)], seg=8, caps=("flat", "flat"), up=Vector((1, 0, 0)),
             mat=1, twist=0.2)
    geo.tube(bm, [c2 + ax2 * 0.104, c2 + ax2 * (HL_FRONT - 0.002)], [(0.0040, 0.0030), (0.0030, 0.0025)], seg=6, caps=("flat", "round"),
             up=Vector((1, 0, 0)), mat=2, twist=0.2)
    hl = geo.make_object("highlighter", bm, coll, [m_hl, m_hl_cap, m_glow])
    rig.assign_all(hl, "highlighter")
    out["meshes"].append(hl)
    # ------------------------------------------------ ossa
    nh = to_rest_n @ Vector((0, 0, 0))
    ph_ = to_rest_n @ hinge_l
    pd_ = (to_rest_n.to_3x3() @ Vector((0, 0, -1))).normalized()
    mh = to_rest_m @ Vector((0, 0, 0))
    mu = (to_rest_m.to_3x3() @ Vector((0, 0, 1))).normalized()
    add_bones(arm, [
        ("newspaper", "L_hand", tuple(nh), tuple(nh + (to_rest_n.to_3x3() @ Vector((1, 0, 0))).normalized() * 0.06)),
        ("news_page", "newspaper", tuple(ph_), tuple(ph_ + pd_ * 0.06)),
        ("mug", "root", tuple(mh), tuple(mh + mu * 0.06)),
        ("steam", "mug", tuple(mh + mu * (zt + 0.010)), tuple(mh + mu * (zt + 0.070))),
        ("highlighter", "root", tuple(c2), tuple(c2 + ax2 * HL_FRONT)),
    ])
    to_rest_hook = carry_matrix(arm, "L", SCROLL_CARRY, (0.072, -0.030, -0.080), tilt=0, yaw=180)
    B_mug = arm.data.bones["mug"].matrix_local.copy()
    store_matrix(arm, "mug_hook_X", to_rest_hook @ to_rest_m.inverted() @ B_mug)
    clip_local = Matrix.Translation(Vector((-0.012, -NEWS_R - 0.022, NEWS_R * 0.45))) @ Matrix.Rotation(math.radians(-90), 4, "Z")
    hl_frame = Matrix.Translation(c2) @ Vector((0, 1, 0)).rotation_difference(ax2).to_matrix().to_4x4()
    B_hl = arm.data.bones["highlighter"].matrix_local.copy()
    store_matrix(arm, "hl_clip_X", to_rest_n @ clip_local @ hl_frame.inverted() @ B_hl)
    arm["page_hinge_local"] = list(hinge_l)
    arm["page_dims"] = [PAGE_W, PAGE_H]
    ctx["outline_skip"].update({"steam", "highlighter", "news_page"})
    ctx["outline_special"].update({"mug": 0.0035, "newspaper": 0.0035})
    return out


props.PROPS["holo_news_mug"] = (bones_holo_news_mug, build_holo_news_mug)
