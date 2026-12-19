"""Oggetti di ruolo: tablet con storyboard + stilo. Ogni oggetto ha un osso dedicato ('tablet', 'stylus')."""
import math
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix
from shared import geo, rig
from shared.rig import arm_points
from shared.toon import toon_material, flat_material, shade

TAB_W, TAB_H, TAB_T = 0.17, 0.235, 0.013

# posa "portata" del braccio sinistro usata per posizionare il tablet a riposo (poi il rig lo segue via osso)
CARRY = {"L_arm_upper": (-32, 0, 22), "L_arm_lower": (-78, 0, 12), "L_hand": (-10, 0, 0)}



def stylus_rest():
    """Stilo stretto nel pugno destro (v2): osso `stylus` figlio di `R_hand`, stessa presa in tutte le clip
    (niente salti tra le clip). Asse lungo la mano, allineato alla mano; (coda, punta) a riposo."""
    S, E, W, T, d = arm_points("R")
    c = W + d * 0.045
    axis = d.normalized()
    return (c - axis * 0.010, c + axis * 0.124)


STYLUS_REST = stylus_rest()


def extra_bones(cfg):
    p = cfg.get("prop", {})
    out = []
    if p.get("type") in PROPS:
        return PROPS[p["type"]][0](cfg)
    if p.get("type") == "storyboard_tablet":
        S, E, W, T, d = arm_points(p.get("hand", "L"))
        c = W + d * 0.05
        out.append(("tablet", f"{p.get('hand', 'L')}_hand", tuple(c), tuple(c + Vector((0, -0.01, 0.06)))))
        if p.get("stylus"):
            out.append(("stylus", "R_hand", tuple(STYLUS_REST[0]), tuple(STYLUS_REST[1])))
    return out


def storyboard_image(name="kai_storyboard", w=384, h=512):
    img = bpy.data.images.new(name, w, h, alpha=False)
    a = np.ones((h, w, 3), dtype=np.float32)
    a[:] = (0.95, 0.94, 0.91)
    def rect(x0, y0, x1, y1, col):
        a[y0:y1, x0:x1] = col
    def frame(x0, y0, x1, y1, col=(0.15, 0.12, 0.2), t=3):
        rect(x0, y0, x1, y0 + t, col); rect(x0, y1 - t, x1, y1, col); rect(x0, y0, x0 + t, y1, col); rect(x1 - t, y0, x1, y1, col)
    def disc(cx, cy, r, col):
        yy, xx = np.ogrid[:h, :w]
        a[(xx - cx) ** 2 + (yy - cy) ** 2 <= r * r] = col
    ink = (0.15, 0.12, 0.2)
    coral = (0.9, 0.22, 0.27)
    pw, ph, gap, mx, my = 168, 140, 12, 16, 22
    k = 0
    for r in range(3):
        for c in range(2):
            x0 = mx + c * (pw + gap)
            y0 = my + r * (ph + gap + 14)
            rect(x0, y0, x0 + pw, y0 + ph, (0.99, 0.99, 0.97))
            if k == 0:
                rect(x0 + 4, y0 + 4, x0 + pw - 4, y0 + 70, (0.74, 0.86, 0.96)); disc(x0 + 120, y0 + 38, 18, (1, 0.85, 0.35)); rect(x0 + 4, y0 + 100, x0 + pw - 4, y0 + ph - 4, (0.55, 0.78, 0.55))
            elif k == 1:
                disc(x0 + 84, y0 + 62, 30, (0.96, 0.78, 0.65)); rect(x0 + 52, y0 + 92, x0 + 116, y0 + ph - 4, coral)
            elif k == 2:
                rect(x0 + 20, y0 + 30, x0 + 148, y0 + 110, (0.85, 0.85, 0.9)); disc(x0 + 84, y0 + 70, 22, coral)
            elif k == 3:
                rect(x0 + 10, y0 + 80, x0 + 158, y0 + 126, (0.3, 0.32, 0.4)); disc(x0 + 50, y0 + 50, 20, (1, 0.8, 0.3)); disc(x0 + 118, y0 + 48, 14, (0.5, 0.7, 0.95))
            elif k == 4:
                for i in range(6):
                    rect(x0 + 12, y0 + 18 + i * 20, x0 + 150 - (i % 3) * 30, y0 + 26 + i * 20, ink)
            else:
                disc(x0 + 84, y0 + 70, 40, coral); disc(x0 + 84, y0 + 70, 22, (1, 1, 1))
            frame(x0, y0, x0 + pw, y0 + ph, ink, 4)
            rect(x0, y0 + ph + 4, x0 + pw - 60, y0 + ph + 9, (0.5, 0.5, 0.55))
            k += 1
    a = a[::-1]  # origine in basso a sinistra
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = a
    img.pixels = px.flatten().tolist()
    img.pack()
    return img


def build_prop(ctx, cfg):
    p = cfg.get("prop", {})
    out = {"meshes": []}
    if p.get("type") in PROPS:
        return PROPS[p["type"]][1](ctx, cfg)
    if p.get("type") != "storyboard_tablet":
        return out
    coll, M = ctx["coll"], ctx["mats"]
    arm = ctx["arm"]
    hand = p.get("hand", "L")
    M["tablet_frame"] = toon_material(f"{cfg['id']}_tablet_frame", p["frame"], shadow_tint=(0.6, 0.6, 0.8), lit=1.5)
    scr = flat_material(f"screen_{cfg['id']}_tablet", p["screen"], strength=1.0, kind="screen")
    img = storyboard_image(f"{cfg['id']}_storyboard")
    nt = scr.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    emi = [n for n in nt.nodes if n.type == "EMISSION"][0]
    nt.links.new(tex.outputs["Color"], emi.inputs["Color"])
    scr["texture"] = img.name
    M["tablet_screen"] = scr
    M["stylus_body"] = toon_material(f"{cfg['id']}_stylus", "#3C3F4A", shadow_tint=(0.6, 0.6, 0.8), lit=1.5)
    M["stylus_tip"] = toon_material(f"{cfg['id']}_stylus_tip", cfg["color"], shadow_tint=(0.7, 0.55, 0.7))

    # --- posa di trasporto per ricavare la posizione a riposo del tablet
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for b, (rx, ry, rz) in CARRY.items():
        rig.set_rot(arm, b, rx, ry, rz)
    bpy.context.view_layer.update()
    hp = arm.pose.bones[f"{hand}_hand"]
    Hpose = arm.matrix_world @ hp.matrix
    Hrest = arm.matrix_world @ arm.data.bones[f"{hand}_hand"].matrix_local
    s = 1 if hand == "L" else -1
    hpos = Hpose.translation
    # tablet nel mondo: schermo verso -Y, inclinato all'indietro di 14 gradi, tenuto dal bordo basso
    tilt = Matrix.Rotation(math.radians(-14), 4, "X")
    center = hpos + Vector((-s * 0.092, -0.034, 0.060))  # v2: presa sul bordo laterale (piu' portata in avanti)
    Tworld = Matrix.Translation(center) @ tilt
    # pose bone -> rest: vertice_rest = Hrest * Hpose^-1 * Tworld * local
    to_rest = Hrest @ Hpose.inverted() @ Tworld
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)

    # --- geometria locale (X larghezza, Z altezza, schermo verso -Y)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= TAB_W
        v.co.y *= TAB_T
        v.co.z *= TAB_H
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.0075, segments=2, affect="EDGES")
    for f in bm.faces:
        f.material_index = 0
    # schermo: quad leggermente davanti alla faccia frontale, UV 0-1
    sw, sh = TAB_W - 0.020, TAB_H - 0.026
    y = -TAB_T / 2 - 0.0006
    vs = [bm.verts.new(Vector((x, y, z))) for x, z in ((-sw / 2, -sh / 2), (sw / 2, -sh / 2), (sw / 2, sh / 2), (-sw / 2, sh / 2))]
    f = bm.faces.new(vs)
    f.material_index = 1
    uv = bm.loops.layers.uv.new("UVMap")
    for loop, uvc in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv].uv = uvc
    # orientamento verso -Y
    if f.normal.y > 0:
        f.normal_flip()
    # piccola fotocamera frontale
    geo.cubesphere(bm, (0, -TAB_T / 2 - 0.001, TAB_H / 2 - 0.007), (0.0035, 0.0015, 0.0035), res=2)
    for v in bm.verts:
        v.co = to_rest @ v.co
    tab = geo.make_object("tablet", bm, coll, [M["tablet_frame"], M["tablet_screen"]])
    rig.assign_all(tab, "tablet")
    out["meshes"].append(tab)
    out["tablet_local_to_rest"] = to_rest
    arm["tablet_to_rest"] = [c for row in to_rest for c in row]
    arm["tab_dims"] = [TAB_W, TAB_H, TAB_T]
    if p.get("stylus"):
        arm["stylus_rest"] = [*STYLUS_REST[0], *STYLUS_REST[1]]

    if p.get("stylus"):
        a, b = STYLUS_REST
        dirv = (b - a).normalized()
        bm = bmesh.new()
        n = 0.0
        pts = [a, a + dirv * 0.085, a + dirv * 0.105, b - dirv * 0.004, b]
        geo.tube(bm, pts[:3], [0.0045, 0.0045, 0.0042], seg=8, caps=("round", "flat"), mat=0)
        geo.tube(bm, pts[2:], [0.0042, 0.0042, 0.0018], seg=8, caps=("flat", "round"), mat=1)
        st = geo.make_object("stylus", bm, coll, [M["stylus_body"], M["stylus_tip"]])
        rig.assign_all(st, "stylus")
        out["meshes"].append(st)
    return out


# =====================================================================================================================
# v3: oggetti di ruolo generici. Due modi di tenere un oggetto:
#  - "portato" (carry): osso figlio della mano, l'oggetto e' modellato nel mondo attorno alla mano in una posa di
#    trasporto e riportato in posa di riposo (come il tablet di Kai). Le clip lo orientano con place_item (IK).
#  - "in pugno" (grip): osso figlio della mano lungo l'asse della mano (come lo stilo di Kai), stessa presa sempre.
# Ogni tipo e' registrato in PROPS: tipo -> (ossa(cfg), costruzione(ctx, cfg)).
# =====================================================================================================================
from shared.toon import hex_to_rgb as _hex


def carry_bone(name, hand="L"):
    S, E, W, T, d = arm_points(hand)
    c = W + d * 0.05
    return (name, f"{hand}_hand", tuple(c), tuple(c + Vector((0, -0.01, 0.06))))


def grip_axis(side, off=0.045, tilt=0.0):
    """Presa nel pugno: centro e asse. `tilt` (gradi) inclina l'oggetto verso il lato del pollice (davanti):
    il retro dell'oggetto esce dal dorso della mano invece di entrare nell'avambraccio."""
    S, E, W, T, d = arm_points(side)
    d = d.normalized()
    a = math.radians(tilt)
    ax = (d * math.cos(a) + Vector((0, -1, 0)) * math.sin(a)).normalized()
    return W + d * off, ax


def grip_bone(name, side, length=0.09, off=0.045, tilt=0.0):
    c, ax = grip_axis(side, off, tilt)
    return (name, f"{side}_hand", tuple(c), tuple(c + ax * length))


def carry_matrix(arm, hand, rots, offset, tilt=-14.0, yaw=0.0, roll=0.0):
    """Matrice locale->riposo per un oggetto portato: posa FK `rots`, centro = mano + offset (mondo)."""
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for b, (rx, ry, rz) in rots.items():
        rig.set_rot(arm, b, rx, ry, rz)
    bpy.context.view_layer.update()
    hp = arm.pose.bones[f"{hand}_hand"]
    Hpose = arm.matrix_world @ hp.matrix
    Hrest = arm.matrix_world @ arm.data.bones[f"{hand}_hand"].matrix_local
    R = Matrix.Rotation(math.radians(yaw), 4, "Z") @ Matrix.Rotation(math.radians(roll), 4, "Y") @ Matrix.Rotation(math.radians(tilt), 4, "X")
    Tworld = Matrix.Translation(Hpose.translation + Vector(offset)) @ R
    to_rest = Hrest @ Hpose.inverted() @ Tworld
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    return to_rest


def store_matrix(arm, key, M):
    arm[key] = [c for row in M for c in row]


def add_bones(arm, bones):
    """Aggiunge ossa dopo la creazione dell'armatura (servono posizioni note solo dopo aver costruito l'oggetto)."""
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    for name, parent, h, t in bones:
        b = eb.new(name)
        b.head, b.tail = Vector(h), Vector(t)
        b.roll = 0
        b.parent = eb[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for b in arm.data.bones:
        b.inherit_scale = "FULL"


def transform_bm(bm, M):
    for v in bm.verts:
        v.co = M @ v.co


def outline_poly_prism(bm, poly, y0, y1, mat_front=0, mat_back=0, mat_side=0, uv=None, front_only=False):
    """Prisma da un contorno 2D (x, z) tra y0 (fronte, verso -Y) e y1 (retro). Restituisce la faccia frontale."""
    vf = [bm.verts.new(Vector((x, y0, z))) for x, z in poly]
    ff = bm.faces.new(vf)
    if ff.normal.y > 0:
        ff.normal_flip()
    ff.material_index = mat_front
    if uv is not None:
        lay = bm.loops.layers.uv.get("UVMap") or bm.loops.layers.uv.new("UVMap")
        for l in ff.loops:
            l[lay].uv = uv(l.vert.co.x, l.vert.co.z)
    if front_only:
        _tri(bm, [ff])
        return ff
    vb = [bm.verts.new(Vector((x, y1, z))) for x, z in poly]
    fb = bm.faces.new(list(reversed(vb)))
    if fb.normal.y < 0:
        fb.normal_flip()
    fb.material_index = mat_back
    n = len(poly)
    for i in range(n):
        j = (i + 1) % n
        q = bm.faces.new([vf[i], vf[j], vb[j], vb[i]])
        c = (vf[i].co + vf[j].co + vb[j].co + vb[i].co) / 4
        mid = Vector((sum(p[0] for p in poly) / n, (y0 + y1) / 2, sum(p[1] for p in poly) / n))
        if q.normal.dot(c - mid) < 0:
            q.normal_flip()
        q.material_index = mat_side
    _tri(bm, [ff, fb])
    return ff


def _tri(bm, faces):
    """n-goni (anche concavi: stelle, fumetti) -> triangoli espliciti: Freestyle non traccia linee spurie."""
    faces = [f for f in faces if f.is_valid and len(f.verts) > 4]
    if faces:
        bmesh.ops.triangulate(bm, faces=faces, quad_method="BEAUTY", ngon_method="EAR_CLIP")


def rounded_rect(w, h, r, n=5, cx=0.0, cz=0.0):
    pts = []
    for (x, z, a0) in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((cx + x + r * math.cos(a), cz + z + r * math.sin(a)))
    return pts


def star_poly(r_out, r_in, n=5, rot=90.0, cx=0.0, cz=0.0):
    pts = []
    for k in range(2 * n):
        a = math.radians(rot + 180.0 * k / n)
        r = r_out if k % 2 == 0 else r_in
        pts.append((cx + r * math.cos(a), cz + r * math.sin(a)))
    return pts


def np_image(name, arr):
    """arr: (h, w, 3) float sRGB, riga 0 in alto -> immagine byte sRGB impacchettata."""
    h, w = arr.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = arr[::-1]
    img.pixels = px.flatten().tolist()
    img.pack()
    return img


def canvas(w, h, bg):
    a = np.ones((h, w, 3), dtype=np.float32)
    a[:] = bg
    return a


def c3(hexs):
    h = hexs.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def draw_star(a, cx, cy, r, col):
    h, w = a.shape[:2]
    yy, xx = np.mgrid[:h, :w]
    ang = np.arctan2(-(yy - cy), xx - cx)
    rr = np.hypot(xx - cx, yy - cy)
    k = (np.cos(5 * (ang - np.pi / 2)) + 1) / 2
    lim = r * (0.48 + 0.52 * k ** 3)
    a[rr <= lim] = col


def tex_material(ctx, key, img, tint=(0.80, 0.76, 0.90), kind="toon"):
    """Materiale toon con texture come colore base (carta, giornali, schede)."""
    m = toon_material(f"{ctx['cfg']['id']}_{key}", "#F2EEE4", shadow_tint=tint, image=img)
    ctx["mats"][key] = m
    return m


# ---------------------------------------------------------------- Nilo: blocco note a fumetto + penna-timbro
NOTE_W, NOTE_H, NOTE_T = 0.150, 0.118, 0.018
NOTE_CARRY = {"L_arm_upper": (-32, 0, 22), "L_arm_lower": (-78, 0, 12), "L_hand": (-10, 0, 0)}
PEN_BACK, PEN_FRONT = 0.068, 0.118
PEN_TILT = 35.0
STAMP_R = 0.016


def _note_outline():
    """Contorno a fumetto: rettangolo arrotondato + codina in basso verso l'esterno (lato opposto alla mano)."""
    w, h, r = NOTE_W, NOTE_H, 0.034
    rr = rounded_rect(w, h, r, n=5)
    # inserisce la codina nel lato basso (tra gli angoli in basso a sinistra e in basso a destra)
    out = []
    for i, (x, z) in enumerate(rr):
        out.append((x, z))
        if i == 3 * 6 - 1:  # fine dell'angolo in basso a sinistra
            out += [(-w / 2 + r + 0.004, -h / 2), (-w / 2 + 0.004, -h / 2 - 0.034), (-w / 2 + r + 0.030, -h / 2)]
    return out


def note_page_image(name, col):
    W, H = 320, 256
    a = canvas(W, H, c3("#FBF7EC"))
    line = c3("#B9C3CF")
    for y in range(86, 236, 24):
        a[y:y + 2, 24:W - 20] = line
    a[30:236, 20:22] = c3("#E3B7A0")  # margine
    gold = c3("#F2B33D")
    for i in range(5):
        draw_star(a, 46 + i * 34, 52, 14, gold if i < 4 else c3("#D8D2C4"))
    ink = c3("#3B3550")
    rng = np.random.default_rng(7)
    for j, y in enumerate(range(80, 230, 24)):
        x = 34
        while x < W - 60:
            ww = int(rng.integers(14, 46))
            a[y - 4:y, x:x + ww] = ink
            x += ww + int(rng.integers(6, 12))
        if j == 2:
            break
    return np_image(name, a)


def build_notepad_stamp(ctx, cfg):
    p = cfg["prop"]
    coll, M = ctx["coll"], ctx["mats"]
    arm = ctx["arm"]
    cid = cfg["id"]
    mat = ctx["mat"]
    out = {"meshes": []}
    m_cover = mat("note_cover", p.get("cover", cfg["color"]), (0.62, 0.60, 0.92), lit=1.2)
    m_edge = mat("note_edge", "#EDE6D5", (0.80, 0.74, 0.86))
    m_ring = mat("note_ring", "#4A4656", (0.62, 0.60, 0.82), lit=1.4)
    m_page = tex_material(ctx, "note_page", note_page_image(f"{cid}_note_page", cfg["color"]))
    # --- blocco note portato nella mano sinistra
    to_rest = carry_matrix(arm, "L", NOTE_CARRY, (-0.094, -0.034, 0.054), tilt=-14)
    store_matrix(arm, "notepad_to_rest", to_rest)
    arm["notepad_dims"] = [NOTE_W, NOTE_H, NOTE_T]
    bm = bmesh.new()
    poly = _note_outline()
    outline_poly_prism(bm, poly, -NOTE_T / 2 + 0.002, NOTE_T / 2, mat_front=1, mat_back=0, mat_side=1)
    # pagina (texture) appena davanti al bordo pagine
    inner = [(x * 0.93, z * 0.93 - 0.002) for x, z in poly]
    outline_poly_prism(bm, inner, -NOTE_T / 2 - 0.0006, 0, mat_front=3, front_only=True,
                       uv=lambda x, z: (0.5 + x / (NOTE_W * 0.95), 0.5 + z / (NOTE_H * 0.95)))
    # spirale in alto
    for i in range(6):
        x = -0.050 + i * 0.020
        ring = [Vector((x, -NOTE_T / 2 - 0.002 + 0.010 * math.cos(2 * math.pi * k / 6), NOTE_H / 2 - 0.002 + 0.010 * math.sin(2 * math.pi * k / 6))) for k in range(6)]
        geo.tube(bm, ring, [0.0024] * 6, seg=3, caps=("none", "none"), closed=True, up=Vector((1, 0, 0)), mat=2)
    # niente n-goni concavi (la codina del fumetto): triangoli espliciti, Freestyle non crea linee spurie
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4], quad_method="BEAUTY", ngon_method="EAR_CLIP")
    transform_bm(bm, to_rest)
    note = geo.make_object("notepad", bm, coll, [m_cover, m_edge, m_ring, m_page])
    rig.assign_all(note, "notepad")
    out["meshes"].append(note)
    # --- timbro a stella lasciato sulla pagina (osso `stamp_mark`, scala 0 -> 1 quando timbra)
    mc = Vector((-0.040, -NOTE_T / 2 - 0.0016, -0.034))  # angolo in basso, lato della mano che timbra
    bm = bmesh.new()
    outline_poly_prism(bm, star_poly(0.017, 0.0075, cx=mc.x, cz=mc.z), mc.y, mc.y, mat_front=0, front_only=True)
    transform_bm(bm, to_rest)
    m_mark = ctx["flat"]("stamp_ink", p.get("stamp_ink", "#F2B33D"))
    mk = geo.make_object("stamp_mark", bm, coll, [m_mark])
    rig.assign_all(mk, "stamp_mark")
    out["meshes"].append(mk)
    mh = to_rest @ mc
    mt = to_rest @ (mc + Vector((0, -0.03, 0)))
    add_bones(arm, [("stamp_mark", "notepad", tuple(mh), tuple(mt))])
    arm["stamp_mark_local"] = list(mc)
    # --- penna-timbro nel pugno destro (osso `pen`: testa = presa, coda = punta che scrive)
    c, ax = grip_axis("R", tilt=PEN_TILT)
    m_body = mat("pen_body", p.get("pen", "#F1E6CF"), (0.78, 0.72, 0.88), lit=1.1)
    m_band = mat("pen_band", cfg["color"], (0.62, 0.60, 0.92))
    m_tip = mat("pen_tip", "#3B3550", (0.62, 0.60, 0.82), lit=1.4)
    m_knob = mat("stamp_knob", p.get("knob", "#8A5A3C"), (0.70, 0.56, 0.72), lit=1.2)
    bm = bmesh.new()
    a0 = c - ax * (PEN_BACK - 0.012)
    pts = [a0, c - ax * 0.010, c + ax * 0.040, c + ax * 0.094]
    geo.tube(bm, pts, [0.0085, 0.0085, 0.0080, 0.0072], seg=8, caps=("flat", "flat"), mat=0)
    geo.tube(bm, [c - ax * 0.006, c + ax * 0.022], [0.0094, 0.0094], seg=8, caps=("flat", "flat"), mat=1)
    geo.tube(bm, [c + ax * 0.094, c + ax * (PEN_FRONT - 0.002)], [0.0062, 0.0024], seg=8, caps=("flat", "round"), mat=2)
    # testa del timbro: disco con stella in rilievo
    geo.tube(bm, [a0, a0 - ax * 0.012], [STAMP_R, STAMP_R], seg=12, caps=("round", "flat"), mat=3)
    s_c = a0 - ax * 0.012
    q = Vector((0, -1, 0)).rotation_difference(-ax)
    st = bmesh.new()
    outline_poly_prism(st, star_poly(0.0125, 0.0056), -0.0032, 0.0, mat_front=4, mat_back=4, mat_side=4)
    for v in st.verts:
        v.co = s_c + q @ v.co
    tmp = bpy.data.meshes.new("t")
    st.to_mesh(tmp)
    st.free()
    bm.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)
    pen = geo.make_object("pen", bm, coll, [m_body, m_band, m_tip, m_knob, ctx["flat"]("stamp_rubber", p.get("stamp_ink", "#F2B33D"))])
    rig.assign_all(pen, "pen")
    out["meshes"].append(pen)
    arm["pen_rest"] = [*c, *(c + ax * PEN_FRONT)]
    arm["stamp_face_back"] = PEN_BACK + 0.012 + 0.0032
    ctx["outline_skip"].update({"stamp_mark", "pen"})
    arm["grip_bones"] = ["pen"]
    return out


def bones_notepad_stamp(cfg):
    return [carry_bone("notepad", "L"), grip_bone("pen", "R", PEN_FRONT, tilt=PEN_TILT)]


PROPS = {"notepad_stamp": (bones_notepad_stamp, build_notepad_stamp)}
