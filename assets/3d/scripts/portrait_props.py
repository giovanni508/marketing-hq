"""Ritratti: pose del mezzo busto e oggetti di ruolo (registro props.PROPS, chiavi rt_*).

Ogni oggetto ha un osso proprio figlio della mano (`prop_L` / `prop_R`, come il tablet di Kai v2). La geometria e'
modellata in un sistema locale "dritto davanti alla camera" (X destra, Z su, -Y verso lo spettatore) attorno alla
mano nella posa del ritratto e riportata nella posa di riposo con props.carry_matrix: il rig la segue in ogni posa.
Gli ologrammi (luce, senza linee d'inchiostro) stanno nella collezione del volto, esclusa dal Freestyle.

Pose (cfg["pose"]): nome di POSES oppure dizionario {osso: (rx, ry, rz)} in gradi, assi dell'armatura (rig.set_rot).
"""
import math
import json
import bpy
import bmesh
from mathutils import Vector, Matrix
from shared import geo, rig
from shared.rig import arm_points
from shared.toon import hex_to_rgb, shade
import numpy as np
import props
import hero
from shared.fx import ATTR as FX_ATTR
from portrait_gear import color_mat, _orient

# pose del ritratto (stessa convenzione di props.CARRY): braccio che porta un oggetto all'altezza del petto
def _mirror(d):
    return {("R" + k[1:] if k[0] == "L" else "L" + k[1:]): (x, -y, -z) for k, (x, y, z) in d.items()}


_HOLD_L = {"L_arm_upper": (-10, 0, -20), "L_arm_lower": (-80, 0, -40), "L_hand": (0, 0, 0)}
_HOLD_L_HI = {"L_arm_upper": (-10, 0, -20), "L_arm_lower": (-110, 0, -30), "L_hand": (0, 0, 0)}
_UP_R = {"R_arm_upper": (-30, 0, -10), "R_arm_lower": (-110, 0, 40), "R_hand": (0, 0, 0)}
_RAISE_R = {"R_arm_upper": (-30, 45, -15), "R_arm_lower": (-110, 0, -15), "R_hand": (0, 0, 0)}
# pose trovate con una ricerca numerica sulla posizione del centro della mano (petto: x 0,15, y -0,20, z 0,46)
POSES = {
    "rest": {},
    "hold_L": _HOLD_L, "hold_R": _mirror(_HOLD_L),
    "hold_L_hi": _HOLD_L_HI, "hold_R_hi": _mirror(_HOLD_L_HI),
    "up_R": _UP_R, "up_L": _mirror(_UP_R),
    "raise_R": _RAISE_R, "raise_L": _mirror(_RAISE_R),
}



def pose_of(cfg):
    p = cfg.get("pose", "rest")
    if isinstance(p, str):
        p = [p]
    d = {}
    for item in p:   # elenco di pose (es. ["hold_L", "up_R"]) o dizionario esplicito
        d.update(POSES[item] if isinstance(item, str) else {k: tuple(v) for k, v in item.items()})
    for k, v in cfg.get("pose_extra", {}).items():
        d[k] = tuple(v)
    return d


def apply_pose(arm, cfg):
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    for b, (rx, ry, rz) in pose_of(cfg).items():
        rig.set_rot(arm, b, rx, ry, rz)
    bpy.context.view_layer.update()


def arm_rots(cfg, hand):
    return {b: r for b, r in pose_of(cfg).items() if b.startswith(hand + "_")}


def frame(ctx, cfg, hand, offset, yaw=0.0, tilt=0.0, roll=0.0):
    """Matrice locale -> riposo per un oggetto tenuto dalla mano `hand` nella posa del ritratto. L'origine locale
    e' il centro della mano in posa + `offset` (assi del mondo); gli assi locali sono quelli del mondo ruotati di
    yaw (Z), roll (Y), tilt (X)."""
    arm = ctx["arm"]
    apply_pose(arm, cfg)
    hp = arm.pose.bones[f"{hand}_hand"]
    Hpose = arm.matrix_world @ hp.matrix
    Hrest = arm.matrix_world @ arm.data.bones[f"{hand}_hand"].matrix_local
    centre = Hpose @ Vector((0, 0.045, 0))
    R = Matrix.Rotation(math.radians(yaw), 4, "Z") @ Matrix.Rotation(math.radians(roll), 4, "Y") @ Matrix.Rotation(math.radians(tilt), 4, "X")
    Tworld = Matrix.Translation(centre + Vector(offset)) @ R
    to_rest = Hrest @ Hpose.inverted() @ Tworld
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
    bpy.context.view_layer.update()
    # sistema locale dell'oggetto (riposo), per le clip: animations.item_world(rg, "prop_<mano>", p_locale)
    arm[f"prop_{hand}_to_rest"] = [to_rest[i][j] for i in range(4) for j in range(4)]
    return to_rest


def finish(ctx, bm, name, mats, bone, M, holo=False, lines=0.0030):
    for v in bm.verts:
        v.co = M @ v.co
    ob = geo.make_object(name, bm, ctx["face_coll"] if holo else ctx["coll"], mats)
    rig.assign_all(ob, bone)
    if holo:
        ob.visible_shadow = False
        ctx["outline_skip"].add(name)
    else:
        ctx["outline_special"][name] = lines
    return ob


def merge(bm, other):
    me = bpy.data.meshes.new("t")
    other.to_mesh(me)
    other.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


# ===================================================================================================== materiali olografici
def holo_material(ctx, key, hexc, opacity=0.38, edge=0.95, strength=1.4):
    """Ologramma solido: emissione + trasparenza, piu' opaco e chiaro sui bordi (Layer Weight 'Facing')."""
    name = f"{ctx['cfg']['id']}_holo_{key}"
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    rgb = hex_to_rgb(hexc)
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = hexc
    mat["kind"] = "hologram_solid"
    mat["opacity"] = opacity
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.45
    ramp = nt.nodes.new("ShaderNodeMapRange")
    ramp.inputs["From Min"].default_value = 0.0
    ramp.inputs["From Max"].default_value = 1.0
    ramp.inputs["To Min"].default_value = opacity
    ramp.inputs["To Max"].default_value = edge
    nt.links.new(lw.outputs["Facing"], ramp.inputs["Value"])
    emi = nt.nodes.new("ShaderNodeEmission")
    emi.inputs["Strength"].default_value = strength
    mixc = nt.nodes.new("ShaderNodeMix")
    mixc.data_type = "RGBA"
    mixc.inputs["A"].default_value = (*rgb, 1)
    mixc.inputs["B"].default_value = (*[min(1.0, c * 0.5 + 0.5) for c in rgb], 1)
    nt.links.new(lw.outputs["Facing"], mixc.inputs["Factor"])
    nt.links.new(mixc.outputs["Result"], emi.inputs["Color"])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(ramp.outputs["Result"], mix.inputs["Fac"])
    nt.links.new(tr.outputs["BSDF"], mix.inputs[1])
    nt.links.new(emi.outputs["Emission"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    try:
        mat.surface_render_method = "BLENDED"
    except Exception:
        pass
    mat.use_backface_culling = False
    return mat


def holo_line_mat(ctx, hexc):
    name = f"{ctx['cfg']['id']}_holo_line"
    m = ctx["flat"]("holo_line", shade(hexc, 1.35), strength=1.0)
    m["glow"] = True
    return m


def ring_pts(c, u, w, r, n=20, a0=0.0, a1=360.0):
    return [c + (u * math.cos(math.radians(a0 + (a1 - a0) * k / n)) + w * math.sin(math.radians(a0 + (a1 - a0) * k / n))) * r
            for k in range(n + (0 if a1 - a0 >= 360 else 1))]


def wire_ring(bm, c, u, w, r, th, mat, n=20):
    pts = ring_pts(c, u, w, r, n)
    geo.tube(bm, pts, [(th, th)] * n, seg=4, caps=("none", "none"), closed=True, up=u.cross(w), mat=mat)


def wire(bm, pts, th, mat):
    geo.tube(bm, [Vector(p) for p in pts], [(th, th)] * len(pts), seg=4, caps=("round", "round"), mat=mat)


def emitter(ctx, cfg, hand, M_local_to_rest, z=0.030, r=0.026, beam_to=None):
    """Proiettore a disco sopra il pugno (solido, antracite con lente luminosa) + fascio di luce additivo fino
    all'ologramma (stesso linguaggio dell'ologramma da polso di Kai)."""
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, z - 0.010)), Vector((0, 0, z))], [r, r * 0.94], seg=18, caps=("round", "flat"), mat=0)
    geo.tube(bm, [Vector((0, 0, z)), Vector((0, 0, z + 0.004))], [r * 0.62, r * 0.55], seg=18, caps=("none", "flat"), mat=1)
    out = [finish(ctx, bm, f"emitter_{hand}", [hero.M_(ctx, "suit_dark"), hero.M_(ctx, "glow")], f"prop_{hand}", M_local_to_rest,
                  lines=0.0028)]
    if beam_to:
        bm = bmesh.new()
        col = bm.loops.layers.float_color.new(FX_ATTR)
        apex = bm.verts.new(Vector((0, 0, z + 0.004)))
        cs = [bm.verts.new(Vector(c)) for c in beam_to]
        for i in range(len(cs)):
            f = bm.faces.new([apex, cs[i], cs[(i + 1) % len(cs)]])
            for l in f.loops:
                a = 0.75 if l.vert == apex else 0.06
                l[col] = (a, a, a, a)
        ob = finish(ctx, bm, f"holo_beam_{hand}", [hero.beam_material(ctx, 0.8)], f"prop_{hand}", M_local_to_rest, holo=True)
        ca = ob.data.color_attributes.get(FX_ATTR)
        if ca is not None:
            ob.data.color_attributes.active_color = ca
        out.append(ob)
    return out


def ui_image(name, kind, glow_hex, accent_hex, w=360, h=480, boost=False):
    """Schermate olografiche (fondo nero = trasparente in additivo): pagina web, calcolatrice, fattura, busta.
    Solo forme: barre, riquadri, cerchi, spunte. Nessun testo.
    boost: fondo pieno nel colore dell'agente (scurito), righe nel colore della luce, accenti bianchi: il pannello
    si legge anche su fondi chiari (seconda ondata: fattura di Vera, prima troppo tenue)."""
    g = np.array(hex_to_rgb(glow_hex)) ** (1 / 2.2)
    acc = np.array(hex_to_rgb(accent_hex)) ** (1 / 2.2)
    bg = g * 0.12
    if boost:
        bg = acc * 0.50
        acc = np.array((1.0, 1.0, 1.0))
    a = np.zeros((h, w, 3), dtype=np.float32)
    yy, xx = np.mgrid[:h, :w]

    def rect(x0, y0, x1, y1, col):
        a[int(y0):int(y1), int(x0):int(x1)] = col

    def frame_(x0, y0, x1, y1, col, t=4):
        rect(x0, y0, x1, y0 + t, col); rect(x0, y1 - t, x1, y1, col); rect(x0, y0, x0 + t, y1, col); rect(x1 - t, y0, x1, y1, col)

    def ring(cx, cy, r, t, col):
        d = np.hypot(xx - cx, yy - cy)
        a[(d <= r) & (d >= r - t)] = col

    def disc(cx, cy, r, col):
        a[np.hypot(xx - cx, yy - cy) <= r] = col

    def line(x0, y0, x1, y1, t, col):
        n = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
        for i in range(n):
            x = int(x0 + (x1 - x0) * i / n)
            y = int(y0 + (y1 - y0) * i / n)
            a[max(0, y - t):y + t, max(0, x - t):x + t] = col
    rect(0, 0, w, h, bg)
    frame_(4, 4, w - 4, h - 4, g, 9 if boost else 5)
    if kind == "web":
        rect(20, 22, w - 20, 62, g * 0.55)
        disc(44, 42, 10, acc)
        rect(70, 36, 200, 48, g)
        frame_(20, 80, w - 20, 120, g, 3)
        ring(w - 50, 100, 13, 4, acc)
        line(w - 41, 109, w - 32, 118, 3, acc)
        for r in range(2):
            for c in range(2):
                x0, y0 = 20 + c * 166, 140 + r * 150
                frame_(x0, y0, x0 + 152, y0 + 136, g, 3)
                rect(x0 + 12, y0 + 14, x0 + 140, y0 + 70, g * 0.35)
                rect(x0 + 12, y0 + 84, x0 + 120, y0 + 94, g * 0.9)
                rect(x0 + 12, y0 + 104, x0 + 90, y0 + 112, g * 0.6)
        for i, hh in enumerate((30, 50, 72, 96)):
            rect(40 + i * 40, 460 - hh, 68 + i * 40, 460, acc if i == 3 else g)
    elif kind == "calc":
        rect(24, 24, w - 24, 120, g * 0.45)
        for i, hh in enumerate((20, 34, 50, 66)):
            rect(w - 60 - i * 34, 108 - hh, w - 38 - i * 34, 108, g)
        for r in range(4):
            for c in range(4):
                x0, y0 = 26 + c * 80, 146 + r * 80
                col = acc if (c == 3) else g
                frame_(x0, y0, x0 + 66, y0 + 66, col, 4)
                if c == 3:
                    rect(x0 + 18, y0 + 30, x0 + 48, y0 + 36, col)
                    if r in (0, 2):
                        rect(x0 + 30, y0 + 18, x0 + 36, y0 + 48, col)
                else:
                    disc(x0 + 33, y0 + 33, 9, g * 0.9)
    elif kind == "invoice":
        rect(24, 26, 170, 50, g)
        disc(w - 52, 46, 20, acc)
        for i in range(6):
            y = 92 + i * 40
            rect(24, y, 230 - (i % 3) * 30, y + 10, g * 0.75)
            rect(w - 100, y, w - 26, y + 10, g * 0.9)
        rect(24, 350, w - 24, 356, g)
        rect(w - 160, 372, w - 26, 392, g)
        line(60, 420, 90, 448, 6, acc)
        line(90, 448, 150, 388, 6, acc)
    a[::4] *= 0.65
    return props.np_image(name, np.clip(a, 0, 1))


def holo_panel(ctx, cfg, M, bone, kind, w, h, z, tilt=12.0, name="holo_panel", cy=0.0, boost=False):
    """Pannello olografico con schermata (quad UV 0-1, faccia verso lo spettatore), inclinato all'indietro."""
    img = ui_image(f"{cfg['id']}_holo_{kind}", kind, cfg["hero"]["glow"], cfg["color"], boost=boost)
    mscr = hero.holo_material(ctx, img)
    if boost:
        # copertura piena (alpha = luminanza x 3,2) ed emissione piu' forte: stesso materiale `hologram` nel GLB
        for n in mscr.node_tree.nodes:
            if n.type == "MATH":
                n.inputs[1].default_value = 3.2
            elif n.type == "EMISSION":
                n.inputs["Strength"].default_value = 1.9
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    t = math.radians(tilt)
    up = Vector((0, math.sin(t), math.cos(t)))
    c = Vector((0, cy, z + h / 2 * math.cos(t)))
    X = Vector((w / 2, 0, 0))
    pts = [c - X - up * h / 2, c + X - up * h / 2, c + X + up * h / 2, c - X + up * h / 2]
    vs = [bm.verts.new(p) for p in pts]
    f = bm.faces.new(vs)
    for l, cc in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        l[uv].uv = cc
    ob = finish(ctx, bm, name, [mscr], bone, M, holo=True)
    bm = bmesh.new()
    geo.tube(bm, pts, [(0.0018, 0.0018)] * 4, seg=4, caps=("none", "none"), closed=True, mat=0)
    fr = finish(ctx, bm, name + "_frame", [holo_line_mat(ctx, cfg["hero"]["glow"])], bone, M, holo=True)
    return [ob, fr], pts


def _p(cfg):
    p = cfg["prop"]
    return p, p.get("hand", "L"), f"prop_{p.get('hand', 'L')}"


def _M(ctx, cfg, hand, offset, **kw):
    p = cfg["prop"]
    return frame(ctx, cfg, hand, p.get("offset", offset), yaw=p.get("yaw", kw.get("yaw", 0.0)),
                 tilt=p.get("tilt", kw.get("tilt", 0.0)), roll=p.get("roll", kw.get("roll", 0.0)))


def box(bm, c, size, mat, r=0.0):
    """Parallelepipedo; con r > 0 spigoli morbidi (cube-sphere proiettata sul cubo e arrotondata)."""
    if r > 0:
        hx, hy, hz = size[0] / 2, size[1] / 2, size[2] / 2

        def deform(d, p):
            m = max(abs(d.x), abs(d.y), abs(d.z))
            q = Vector((d.x / m, d.y / m, d.z / m))
            core = Vector((q.x * (hx - r), q.y * (hy - r), q.z * (hz - r)))
            return core + d.normalized() * r
        return geo.cubesphere(bm, c, (1, 1, 1), res=3, mat=mat, deform=deform)
    ret = bmesh.ops.create_cube(bm, size=1.0)
    vs = ret["verts"]
    for v in vs:
        v.co = Vector(c) + Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    for f in {f for v in vs for f in v.link_faces}:
        f.material_index = mat
    return vs


def panel_quad(bm, c, w, h, mat, y_out=-1):
    vs = [bm.verts.new(c + Vector(v)) for v in ((-w / 2, 0, -h / 2), (w / 2, 0, -h / 2), (w / 2, 0, h / 2), (-w / 2, 0, h / 2))]
    f = bm.faces.new(vs)
    _orient(bm, f, Vector((0, y_out, 0)))
    f.material_index = mat
    return f


# ---------------------------------------------------------------- Teo: binocolo olografico
def build_holo_binoculars(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.02, 0.0))
    glow = cfg["hero"]["glow"]
    m_holo = holo_material(ctx, "bino", glow)
    m_line = holo_line_mat(ctx, glow)
    bm = bmesh.new()
    X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
    zc = 0.100
    for s in (-1, 1):
        c0 = Vector((s * 0.046, 0.040, zc))
        c1 = Vector((s * 0.054, -0.080, zc))
        geo.tube(bm, [c0, c0 - Y * 0.040, c1], [0.026, 0.030, 0.040], seg=20, caps=("flat", "flat"), mat=0)
        wire_ring(bm, c1, X, Z, 0.040, 0.0028, 1, n=24)
        wire_ring(bm, c0, X, Z, 0.026, 0.0022, 1)
        wire_ring(bm, c0 - Y * 0.040, X, Z, 0.030, 0.0020, 1)
    geo.tube(bm, [Vector((-0.026, -0.010, zc)), Vector((0.026, -0.010, zc))], [0.013, 0.013], seg=12, caps=("flat", "flat"), mat=0)
    geo.tube(bm, [Vector((0, -0.010, zc + 0.012)), Vector((0, -0.010, zc + 0.028))], [0.011, 0.011], seg=12, caps=("flat", "flat"), mat=0)
    ob = finish(ctx, bm, "holo_binoculars", [m_holo, m_line], bone, M, holo=True)
    beam = [(-0.06, -0.02, zc - 0.035), (0.06, -0.02, zc - 0.035), (0.0, 0.03, zc - 0.03)]
    return {"meshes": [ob] + emitter(ctx, cfg, hand, M, beam_to=beam)}


# ---------------------------------------------------------------- Lin: laptop olografico
def build_holo_laptop(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.02, 0.0))
    glow = cfg["hero"]["glow"]
    m_holo = holo_material(ctx, "kbd", glow, opacity=0.30)
    m_line = holo_line_mat(ctx, glow)
    W, D = 0.170, 0.105
    z0 = 0.060
    bm = bmesh.new()
    box(bm, Vector((0, -0.020, z0)), (W, D, 0.008), 0)
    for i in range(5):
        y = -0.020 - D / 2 + 0.016 + i * 0.016
        wire(bm, [Vector((-W / 2 + 0.012, y, z0 + 0.0045)), Vector((W / 2 - 0.012, y, z0 + 0.0045))], 0.0011, 1)
    for i in range(9):
        x = -W / 2 + 0.014 + i * (W - 0.028) / 8
        wire(bm, [Vector((x, -0.020 - D / 2 + 0.010, z0 + 0.0045)), Vector((x, -0.020 + D / 2 - 0.024, z0 + 0.0045))], 0.0011, 1)
    kb = finish(ctx, bm, "holo_keyboard", [m_holo, m_line], bone, M, holo=True)
    scr, pts = holo_panel(ctx, cfg, M, bone, "web", W, 0.125, z0 + 0.004, tilt=-14, cy=0.032)
    beam = [(-0.07, -0.06, z0 - 0.006), (0.07, -0.06, z0 - 0.006), (0.07, 0.03, z0 - 0.006), (-0.07, 0.03, z0 - 0.006)]
    return {"meshes": [kb] + scr + emitter(ctx, cfg, hand, M, beam_to=beam)}


# ---------------------------------------------------------------- Gus: calcolatrice olografica
def build_holo_calculator(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.03, 0.0))
    scr, pts = holo_panel(ctx, cfg, M, bone, "calc", 0.105, 0.140, 0.055, tilt=10)
    beam = [tuple(pts[0]), tuple(pts[1]), (0.0, 0.03, 0.06)]
    return {"meshes": scr + emitter(ctx, cfg, hand, M, beam_to=beam)}


# ---------------------------------------------------------------- Vera: fattura olografica
def build_holo_invoice(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.03, 0.0), yaw=-8)
    scr, pts = holo_panel(ctx, cfg, M, bone, "invoice", 0.110, 0.148, 0.055, tilt=8, boost=p.get("holo_boost", False))
    beam = [tuple(pts[0]), tuple(pts[1]), (0.0, 0.03, 0.06)]
    return {"meshes": scr + emitter(ctx, cfg, hand, M, beam_to=beam)}


# ---------------------------------------------------------------- Dario: salvadanaio olografico
def build_holo_piggy(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.03, 0.0), yaw=-25)
    glow = cfg["hero"]["glow"]
    m_holo = holo_material(ctx, "piggy", glow, opacity=0.34)
    m_line = holo_line_mat(ctx, glow)
    m_coin = ctx["mat"]("coin", "#F2C443", (0.72, 0.60, 0.70), lit=1.1)
    bm = bmesh.new()
    zc = 0.105
    c = Vector((0, 0, zc))
    geo.cubesphere(bm, c, (0.072, 0.056, 0.054), res=5, mat=0)
    geo.tube(bm, [c + Vector((-0.064, 0, 0.002)), c + Vector((-0.088, 0, 0.002))], [0.022, 0.020], seg=14, caps=("none", "flat"), mat=0)
    for sx in (-1, 1):
        for sy in (-1, 1):
            geo.tube(bm, [c + Vector((sx * 0.036, sy * 0.026, -0.036)), c + Vector((sx * 0.036, sy * 0.026, -0.068))], [0.012, 0.011],
                     seg=10, caps=("none", "flat"), mat=0)
    for sy in (-1, 1):
        e = c + Vector((-0.040, sy * 0.030, 0.046))
        geo.tube(bm, [e, e + Vector((-0.006, sy * 0.004, 0.024))], [0.012, 0.002], seg=8, caps=("none", "none"), mat=0)
    wire(bm, [c + Vector((-0.016, 0, 0.055)), c + Vector((0.016, 0, 0.055))], 0.0030, 1)
    n = 24
    ring = [c + Vector((0.073 * math.cos(2 * math.pi * k / n), -0.001, 0.055 * math.sin(2 * math.pi * k / n))) for k in range(n)]
    geo.tube(bm, ring, [(0.0018, 0.0018)] * n, seg=4, caps=("none", "none"), closed=True, mat=1)
    wire_ring(bm, c + Vector((-0.088, 0, 0.002)), Vector((0, 1, 0)), Vector((0, 0, 1)), 0.020, 0.0018, 1)
    ob = finish(ctx, bm, "holo_piggy", [m_holo, m_line], bone, M, holo=True)
    bm = bmesh.new()
    geo.tube(bm, [c + Vector((0, -0.004, 0.090)), c + Vector((0, 0.004, 0.090))], [0.019, 0.019], seg=18, caps=("flat", "flat"), mat=0)
    coin = finish(ctx, bm, "coin", [m_coin], bone, M, lines=0.0022)
    beam = [(-0.07, -0.03, zc - 0.07), (0.07, -0.03, zc - 0.07), (0.0, 0.04, zc - 0.07)]
    return {"meshes": [ob, coin] + emitter(ctx, cfg, hand, M, beam_to=beam)}


# ---------------------------------------------------------------- Iris: busta olografica + pennello
def build_brush_envelope(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.03, 0.0), yaw=10)
    glow = cfg["hero"]["glow"]
    # seconda ondata: colore e opacita' dal JSON (prima l'avorio al 32% spariva sul fondo chiaro)
    m_holo = holo_material(ctx, "mail", p.get("holo", glow), opacity=p.get("holo_opacity", 0.32),
                           strength=p.get("holo_strength", 1.4))
    m_line = holo_line_mat(ctx, p.get("holo_line", glow))
    bm = bmesh.new()
    zc, W, H_, T = 0.090, 0.130, 0.086, 0.014
    box(bm, Vector((0, 0, zc)), (W, T, H_), 0)
    y = -T / 2 - 0.001
    for a, b in (((-W / 2, zc + H_ / 2), (0, zc - 0.004)), ((0, zc - 0.004), (W / 2, zc + H_ / 2)),
                 ((-W / 2, zc - H_ / 2), (-0.016, zc + 0.006)), ((0.016, zc + 0.006), (W / 2, zc - H_ / 2))):
        wire(bm, [Vector((a[0], y, a[1])), Vector((b[0], y, b[1]))], 0.0022, 1)
    corners = [Vector((-W / 2, y, zc - H_ / 2)), Vector((W / 2, y, zc - H_ / 2)), Vector((W / 2, y, zc + H_ / 2)), Vector((-W / 2, y, zc + H_ / 2))]
    geo.tube(bm, corners, [(0.0022, 0.0022)] * 4, seg=4, caps=("none", "none"), closed=True, mat=1)
    ob = finish(ctx, bm, "holo_envelope", [m_holo, m_line], bone, M, holo=True)
    bm = bmesh.new()
    geo.cubesphere(bm, Vector((0, y - 0.004, zc + 0.002)), (0.012, 0.004, 0.012), res=2, mat=0)
    seal = finish(ctx, bm, "envelope_seal", [hero.M_(ctx, "suit")], bone, M, lines=0.0022)
    beam = [(-0.06, -0.01, zc - H_ / 2), (0.06, -0.01, zc - H_ / 2), (0.0, 0.02, zc - H_ / 2)]
    out = [ob, seal] + emitter(ctx, cfg, hand, M, beam_to=beam)
    # pennello nella mano destra alzata: manico scuro, ghiera oro chiaro, punta intinta nel colore dell'agente
    M2 = frame(ctx, cfg, "R", (0.0, 0.0, 0.0))
    bm = bmesh.new()
    ax = Vector(p.get("brush_axis", (0.20, -0.25, 1.0))).normalized()
    a = -ax * 0.050
    geo.tube(bm, [a, a + ax * 0.050, a + ax * 0.120], [0.0060, 0.0070, 0.0062], seg=10, caps=("round", "none"), mat=0)
    geo.tube(bm, [a + ax * 0.120, a + ax * 0.146], [0.0068, 0.0072], seg=10, caps=("none", "none"), mat=1)
    geo.tube(bm, [a + ax * 0.146, a + ax * 0.160, a + ax * 0.178, a + ax * 0.192], [0.0070, 0.0085, 0.0060, 0.0012], seg=10,
             caps=("none", "none"), mat=2)
    ctx["arm"]["brush_tip_local"] = tuple(a + ax * 0.192)
    brush = finish(ctx, bm, "brush", [color_mat(ctx, "dark"), hero.M_(ctx, "suit_dark"), hero.M_(ctx, "suit")], "prop_R", M2,
                   lines=0.0024)
    return {"meshes": out + [brush]}


# ---------------------------------------------------------------- Sole: smartphone su gimbal
def build_gimbal_phone(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, 0.0, 0.0), yaw=20)
    m_dark = color_mat(ctx, "dark")
    m_acc = hero.M_(ctx, "suit_dark")
    m_scr = ctx["flat"]("phone_screen", shade(cfg["color"], 1.25), strength=1.0)
    m_scr["glow"] = True
    m_scr2 = ctx["flat"]("phone_screen2", cfg["hero"]["cream"], strength=1.0)
    bm = bmesh.new()
    # impugnatura che finisce dentro il pugno (seconda ondata: prima sporgeva 5 cm sotto e nelle clip entrava nel polso)
    geo.tube(bm, [Vector((0, 0, -0.012)), Vector((0, 0, 0.040)), Vector((0, 0, 0.080))], [0.016, 0.017, 0.015], seg=12,
             caps=("round", "none"), mat=0)
    geo.cubesphere(bm, Vector((0, -0.016, 0.060)), (0.006, 0.004, 0.006), res=2, mat=1)
    m1 = Vector((0, 0, 0.096))
    geo.tube(bm, [Vector((0, 0, 0.080)), m1], [0.014, 0.014], seg=12, caps=("none", "round"), mat=1)
    arm1 = [m1, m1 + Vector((0.040, 0, 0.004)), m1 + Vector((0.040, 0, 0.040))]
    geo.tube(bm, arm1, [(0.0065, 0.0090)] * 3, seg=6, caps=("round", "round"), mat=0)
    m2 = arm1[-1]
    geo.tube(bm, [m2 + Vector((-0.010, 0, 0)), m2 + Vector((0.010, 0, 0))], [0.012, 0.012], seg=12, caps=("round", "round"), mat=1)
    arm2 = [m2, m2 + Vector((-0.030, 0, 0.010)), m2 + Vector((-0.040, 0, 0.040))]
    geo.tube(bm, arm2, [(0.0060, 0.0080)] * 3, seg=6, caps=("round", "round"), mat=0)
    pc = arm2[-1] + Vector((0, -0.010, 0.050))
    box(bm, pc, (0.072, 0.012, 0.132), 0, r=0.008)
    ob = finish(ctx, bm, "gimbal", [m_dark, m_acc], bone, M, lines=0.0028)
    bm = bmesh.new()
    sc = pc + Vector((0, -0.0068, 0))
    panel_quad(bm, sc, 0.060, 0.118, 0)
    panel_quad(bm, sc + Vector((0, -0.0006, 0.012)), 0.048, 0.044, 1)
    for x in (-0.014, 0.0, 0.014):
        panel_quad(bm, sc + Vector((x, -0.0006, -0.031)), 0.011, 0.016, 1)
    scr = finish(ctx, bm, "phone_screen", [m_scr, m_scr2], bone, M, holo=True)
    return {"meshes": [ob, scr]}


# ---------------------------------------------------------------- Pia: ring light
def build_ring_light(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.01, 0.0), yaw=-10)
    m_dark = color_mat(ctx, "dark")
    m_light = ctx["flat"]("ring_led", "#FFF6E8", strength=1.0)
    m_light["glow"] = True
    m_acc = hero.M_(ctx, "suit_dark")
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, -0.045)), Vector((0, 0, 0.060))], [0.010, 0.010], seg=10, caps=("round", "none"), mat=0)
    c = Vector((0, 0, 0.140))
    geo.tube(bm, [Vector((0, 0, 0.060)), c + Vector((0, 0, -0.080))], [0.007, 0.007], seg=8, caps=("none", "none"), mat=0)
    n = 32
    X, Z = Vector((1, 0, 0)), Vector((0, 0, 1))
    ring = ring_pts(c, X, Z, 0.080, n)
    geo.tube(bm, ring, [(0.014, 0.012)] * n, seg=8, caps=("none", "none"), closed=True, up=Vector((0, -1, 0)), mat=0)
    ring2 = [p_ + Vector((0, -0.012, 0)) for p_ in ring]
    geo.tube(bm, ring2, [(0.0085, 0.0040)] * n, seg=6, caps=("none", "none"), closed=True, up=Vector((0, -1, 0)), mat=1)
    geo.tube(bm, [c + Vector((0, 0, -0.080)), c + Vector((0, 0, -0.038))], [0.0055, 0.0055], seg=8, caps=("none", "none"), mat=0)
    box(bm, c + Vector((0, 0.004, 0.0)), (0.040, 0.008, 0.074), 0, r=0.004)
    panel_quad(bm, c + Vector((0, -0.0005, 0)), 0.032, 0.064, 2)
    ob = finish(ctx, bm, "ring_light", [m_dark, m_light, m_acc], bone, M, lines=0.0028)
    return {"meshes": [ob]}


# ---------------------------------------------------------------- Rio: campanello da banco
def build_desk_bell(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.01, 0.0))
    m_base = color_mat(ctx, "dark")
    m_dome = ctx["mat"]("bell_dome", cfg["hero"]["secondary"], (0.70, 0.56, 0.70), lit=1.1)
    m_btn = hero.M_(ctx, "cream")
    bm = bmesh.new()
    z = 0.036
    geo.tube(bm, [Vector((0, 0, z)), Vector((0, 0, z + 0.016))], [0.058, 0.056], seg=24, caps=("flat", "flat"), mat=0)
    dome = []
    for i in range(8):
        a = math.radians(90 * i / 7)
        dome.append((Vector((0, 0, z + 0.016 + 0.050 * math.sin(a))), max(0.002, 0.050 * math.cos(a))))
    geo.tube(bm, [d for d, _ in dome], [r for _, r in dome], seg=24, caps=("flat", "none"), mat=1)
    geo.tube(bm, [Vector((0, 0, z + 0.064)), Vector((0, 0, z + 0.080))], [0.005, 0.005], seg=8, caps=("none", "none"), mat=2)
    geo.cubesphere(bm, Vector((0, 0, z + 0.084)), (0.012, 0.012, 0.006), res=2, mat=2)
    ob = finish(ctx, bm, "desk_bell", [m_base, m_dome, m_btn], bone, M, lines=0.0030)
    return {"meshes": [ob]}


# ---------------------------------------------------------------- Eco: microfono
def build_microphone(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, 0.0, 0.0))
    m_dark = color_mat(ctx, "dark")
    m_grill = hero.M_(ctx, "cream")
    m_acc = hero.M_(ctx, "suit_dark")
    m_glow = hero.M_(ctx, "glow")
    ax = Vector(p.get("axis", (0.60, -0.15, 0.78))).normalized()
    bm = bmesh.new()
    a = -ax * 0.045
    geo.tube(bm, [a, a + ax * 0.040, a + ax * 0.100], [0.0115, 0.0130, 0.0150], seg=14, caps=("round", "none"), mat=0)
    geo.tube(bm, [a + ax * 0.100, a + ax * 0.112], [0.0175, 0.0175], seg=14, caps=("none", "none"), mat=2)
    h = a + ax * 0.140
    geo.cubesphere(bm, h, (0.030, 0.030, 0.030), res=4, mat=1)
    n = 20
    u = ax.cross(Vector((0, 1, 0))).normalized()
    w = ax.cross(u).normalized()
    geo.tube(bm, [h + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * 0.0305 for k in range(n)],
             [(0.0030, 0.0030)] * n, seg=4, caps=("none", "none"), closed=True, up=ax, mat=2)
    geo.tube(bm, [a + ax * 0.060 - w * 0.012, a + ax * 0.072 - w * 0.012], [0.0035, 0.0035], seg=6, caps=("round", "round"), mat=3)
    ob = finish(ctx, bm, "microphone", [m_dark, m_grill, m_acc, m_glow], bone, M, lines=0.0028)
    return {"meshes": [ob]}


# ---------------------------------------------------------------- Nina: cartelline e spillatrice
def build_folders_stapler(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.02, 0.0), yaw=-12, tilt=-8)
    cols = [hero.M_(ctx, "suit_dark"), hero.M_(ctx, "suit"), hero.M_(ctx, "cream"), color_mat(ctx, "dark")]
    bm = bmesh.new()
    z = 0.034
    for i, (dx, dyaw, mi) in enumerate(((0.000, 0, 0), (0.006, 4, 1), (-0.004, -3, 0), (0.004, 2, 1))):
        R = Matrix.Rotation(math.radians(dyaw), 3, "Z")
        c = Vector((dx, 0, z + 0.006 + i * 0.014))
        for sz, off, m in (((0.150, 0.105, 0.012), (0, 0, 0), mi), ((0.140, 0.004, 0.008), (0.004, -0.0525, 0.0), 2),
                           ((0.036, 0.010, 0.010), (-0.045 + i * 0.022, -0.050, 0.004), mi)):
            vs = box(bm, Vector((0, 0, 0)), sz, m)
            for v in vs:
                v.co = c + R @ (v.co + Vector(off))
    s0 = Vector((0.010, 0.004, z + 0.070))
    box(bm, s0, (0.100, 0.034, 0.012), 3, r=0.004)
    vs = box(bm, Vector((0, 0, 0)), (0.098, 0.030, 0.016), 0, r=0.005)
    Rt = Matrix.Rotation(math.radians(-6), 3, "Y")
    for v in vs:
        v.co = s0 + Vector((0.002, 0, 0.018)) + Rt @ v.co
    geo.tube(bm, [s0 + Vector((0.046, 0, 0.004)), s0 + Vector((0.050, 0, 0.022))], [0.008, 0.008], seg=8, caps=("round", "round"), mat=3)
    ob = finish(ctx, bm, "folders_stapler", cols, bone, M, lines=0.0028)
    return {"meshes": [ob]}


# ---------------------------------------------------------------- Ada: dizionari
def build_dictionaries(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.02, 0.0), yaw=14, tilt=-6)
    mats = [hero.M_(ctx, "suit"), hero.M_(ctx, "suit_dark"), ctx["mat"]("pages", "#FBF4E4", (0.80, 0.74, 0.86)), hero.M_(ctx, "cream")]
    bm = bmesh.new()
    z = 0.034
    for i, (w, d, h, mi, yaw) in enumerate(((0.140, 0.100, 0.042, 0, 0), (0.124, 0.090, 0.036, 1, -7))):
        R = Matrix.Rotation(math.radians(yaw), 3, "Z")
        c = Vector((0.0, 0.0, z + h / 2 + (0.044 if i else 0.0)))
        parts = [((w, d, 0.006), (0, 0, h / 2 - 0.003), mi), ((w, d, 0.006), (0, 0, -h / 2 + 0.003), mi),
                 ((w - 0.008, d - 0.006, h - 0.010), (0.004, 0.002, 0), 2), ((0.008, d, h), (-w / 2 + 0.002, 0, 0), mi)]
        parts += [((0.010, d * 0.98, 0.0045), (-w / 2 + 0.0015, 0, zz), 3) for zz in (-h * 0.25, h * 0.25)]
        parts.append(((0.008, 0.003, 0.040), (w * 0.25, -d / 2 - 0.002, -h / 2 - 0.012), 1 - mi))
        for sz, off, m in parts:
            vs = box(bm, Vector((0, 0, 0)), sz, m)
            for v in vs:
                v.co = c + R @ (v.co + Vector(off))
    ob = finish(ctx, bm, "dictionaries", mats, bone, M, lines=0.0028)
    return {"meshes": [ob]}


# ---------------------------------------------------------------- Bit: bobina di cavo e tester
def build_cable_spool(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.02, 0.0), yaw=-20)
    mats = [color_mat(ctx, "dark"), hero.M_(ctx, "suit_dark"), hero.M_(ctx, "glow"), hero.M_(ctx, "cream"), hero.M_(ctx, "suit")]
    bm = bmesh.new()
    c = Vector((0, 0, 0.090))
    X = Vector((1, 0, 0))
    for s in (-1, 1):
        geo.tube(bm, [c + X * s * 0.040, c + X * s * 0.050], [0.066, 0.066], seg=24, caps=("flat", "flat"), mat=4)
    geo.tube(bm, [c - X * 0.041, c + X * 0.041], [0.024, 0.024], seg=16, caps=("none", "none"), mat=0)
    for k in range(7):
        x = -0.034 + k * 0.0113
        for r in (0.036, 0.048):
            wire_ring(bm, c + X * x, Vector((0, 1, 0)), Vector((0, 0, 1)), r, 0.0058, 1, n=20)
    a = c + Vector((0.030, -0.020, -0.050))
    pts = [c + Vector((0.030, -0.040, -0.030)), a, a + Vector((0.030, -0.020, -0.040)), a + Vector((0.050, -0.030, -0.080))]
    geo.tube(bm, pts, [0.0058] * 4, seg=6, caps=("round", "none"), mat=1)
    e = pts[-1]
    box(bm, e + Vector((0.004, -0.006, -0.018)), (0.022, 0.016, 0.030), 3, r=0.004)
    for sx in (-1, 1):
        geo.tube(bm, [e + Vector((0.004 + sx * 0.005, -0.006, -0.032)), e + Vector((0.004 + sx * 0.005, -0.006, -0.046))], [0.0022, 0.0022],
                 seg=6, caps=("none", "round"), mat=1)
    tc = c + Vector((0.074, -0.010, 0.010))
    box(bm, tc, (0.034, 0.016, 0.054), 1, r=0.005)
    panel_quad(bm, tc + Vector((0, -0.0085, 0.012)), 0.022, 0.016, 2)
    geo.tube(bm, [tc + Vector((0, -0.009, -0.014)), tc + Vector((0, -0.013, -0.014))], [0.0065, 0.0065], seg=10, caps=("none", "flat"), mat=3)
    ob = finish(ctx, bm, "cable_spool", mats, bone, M, lines=0.0028)
    return {"meshes": [ob]}


# ---------------------------------------------------------------- Bruno: cassetta con blocchi-workflow
def build_toolbox_blocks(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, -0.02, 0.0), yaw=12)
    mats = [hero.M_(ctx, "suit_dark"), hero.M_(ctx, "suit"), hero.M_(ctx, "glow"), hero.M_(ctx, "cream"),
            ctx["mat"]("block_b", "#6FA8DC", (0.70, 0.66, 0.86)), ctx["mat"]("block_c", "#8FD18A", (0.70, 0.66, 0.86))]
    bm = bmesh.new()
    z = 0.036
    W, D, H_ = 0.150, 0.090, 0.050
    for sz, off in (((W, D, 0.008), (0, 0, 0)), ((W, 0.008, H_), (0, -D / 2, H_ / 2)), ((W, 0.008, H_), (0, D / 2, H_ / 2)),
                    ((0.008, D, H_), (-W / 2, 0, H_ / 2)), ((0.008, D, H_), (W / 2, 0, H_ / 2))):
        box(bm, Vector((0, 0, z)) + Vector(off), sz, 0)
    box(bm, Vector((0, -D / 2 - 0.002, z + H_ * 0.55)), (W + 0.004, 0.006, 0.012), 1)
    hp = [Vector((-W / 2 + 0.010, 0, z + H_)), Vector((-W / 2 + 0.020, 0, z + H_ + 0.040)), Vector((W / 2 - 0.020, 0, z + H_ + 0.040)),
          Vector((W / 2 - 0.010, 0, z + H_))]
    geo.tube(bm, hp, [0.0060] * 4, seg=8, caps=("round", "round"), mat=1)
    for (x, y, h, m) in ((-0.048, -0.012, 0.030, 1), (-0.012, 0.008, 0.036, 4), (0.030, -0.010, 0.028, 5), (0.056, 0.016, 0.022, 3)):
        box(bm, Vector((x, y, z + H_ - 0.010 + h / 2)), (0.030, 0.030, h + 0.020), m, r=0.004)
    geo.tube(bm, [Vector((-0.048, -0.012, z + H_ + 0.034)), Vector((-0.030, -0.002, z + H_ + 0.046)),
                  Vector((-0.012, 0.008, z + H_ + 0.040))], [0.0032] * 3, seg=6, caps=("round", "round"), mat=2)
    ob = finish(ctx, bm, "toolbox", mats, bone, M, lines=0.0028)
    return {"meshes": [ob]}


# ---------------------------------------------------------------- Zeno: bacchetta da direttore
def build_baton(ctx, cfg):
    p, hand, bone = _p(cfg)
    M = _M(ctx, cfg, hand, (0.0, 0.0, 0.0))
    mats = [ctx["mat"]("baton", "#F7F4EC", (0.80, 0.74, 0.86)), ctx["mat"]("cork", "#C9A26B", (0.74, 0.62, 0.74))]
    ax = Vector(p.get("axis", (-0.45, -0.20, 1.0))).normalized()
    bm = bmesh.new()
    a = -ax * 0.040
    geo.tube(bm, [a, a + ax * 0.020, a + ax * 0.055], [0.0080, 0.0105, 0.0080], seg=12, caps=("round", "none"), mat=1)
    geo.tube(bm, [a + ax * 0.055, a + ax * 0.150, a + ax * 0.250], [0.0042, 0.0030, 0.0016], seg=8, caps=("none", "round"), mat=0)
    ob = finish(ctx, bm, "baton", mats, bone, M, lines=0.0024)
    # scia di nodi luminosi dalla punta: la rete che dirige (ologramma)
    bm = bmesh.new()
    tip = a + ax * 0.250
    nodes = [tip + Vector(v) for v in ((0.03, -0.01, 0.02), (0.085, -0.02, 0.040), (0.140, -0.02, 0.020), (0.105, -0.02, -0.025))]
    m_holo = holo_material(ctx, "nodes", cfg["hero"]["glow"], opacity=0.55)
    for i, n_ in enumerate(nodes):
        geo.cubesphere(bm, n_, (0.011 - i * 0.001,) * 3, res=3, mat=0)
    for i, j in ((0, 1), (1, 2), (2, 3), (3, 1)):
        wire(bm, [nodes[i], nodes[j]], 0.0016, 1)
    wire(bm, [tip, nodes[0]], 0.0014, 1)
    trail = finish(ctx, bm, "baton_nodes", [m_holo, holo_line_mat(ctx, cfg["hero"]["glow"])], bone, M, holo=True)
    return {"meshes": [ob, trail]}


def _bones_one(cfg):
    h = cfg["prop"].get("hand", "L")
    return [props.carry_bone(f"prop_{h}", h)]


def _bones_both(cfg):
    return [props.carry_bone("prop_L", "L"), props.carry_bone("prop_R", "R")]


props.PROPS.update({
    "rt_holo_binoculars": (_bones_one, build_holo_binoculars),
    "rt_holo_laptop": (_bones_one, build_holo_laptop),
    "rt_holo_calculator": (_bones_one, build_holo_calculator),
    "rt_holo_invoice": (_bones_one, build_holo_invoice),
    "rt_holo_piggy": (_bones_one, build_holo_piggy),
    "rt_brush_envelope": (_bones_both, build_brush_envelope),
    "rt_gimbal_phone": (_bones_one, build_gimbal_phone),
    "rt_ring_light": (_bones_one, build_ring_light),
    "rt_desk_bell": (_bones_one, build_desk_bell),
    "rt_microphone": (_bones_one, build_microphone),
    "rt_folders_stapler": (_bones_one, build_folders_stapler),
    "rt_dictionaries": (_bones_one, build_dictionaries),
    "rt_cable_spool": (_bones_one, build_cable_spool),
    "rt_toolbox_blocks": (_bones_one, build_toolbox_blocks),
    "rt_baton": (_bones_one, build_baton),
})
