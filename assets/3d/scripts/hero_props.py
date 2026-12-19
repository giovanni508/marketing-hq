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
