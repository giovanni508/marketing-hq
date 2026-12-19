"""Terza ondata (Pia, Eco, Dario, Nina, Bruno, Zeno): pezzi che esistono SOLO nel personaggio intero.

Chiamato da portrait_build.build_model quando characters/<id>.json ha `"work_props": true` (i ritratti non cambiano:
stesso design, stessi colori, stesso emblema e stesso oggetto di ruolo). Aggiunge ossa all'armatura comune (figlie
dell'osso dell'oggetto `prop_L`/`prop_R` o di `root`) e i pezzi che le clip usano:

- Pia   tre fumetti di chat (`chat_1..3`, scala animata) che escono dalla ring light durante `working`;
- Eco   nessun pezzo nuovo (microfono e cuffie del ritratto);
- Dario mixer di luce (`mixer`, scala animata) con tre cursori (`fader_1..3`) davanti al salvadanaio; la moneta del
        ritratto passa su un osso proprio (`coin`) per cadere nella fessura;
- Nina  la spillatrice del ritratto si stacca dalla pila (`stapler`, stessa geometria) per spillare;
- Bruno il blocco crema della cassetta si stacca (`wblock`, stessa geometria) e si incastra; collegamento di luce
        (`wlink`, scala animata) quando scatta l'incastro;
- Zeno  rete di cinque nodi luminosi (`net`, scala animata; `node_1..5` pulsano) che dirige con la bacchetta.

Le geometrie usano il sistema locale dell'oggetto del ritratto (portrait_props: X destra, Z su, -Y verso lo
spettatore) riportato nella posa di riposo con la matrice `prop_<mano>_to_rest` salvata sull'armatura."""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix
from shared import geo, rig
import hero
from portrait_props import finish, box, wire, holo_material, holo_line_mat, wire_ring
from portrait_gear import color_mat, _orient

X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))


def to_rest(arm, side):
    return Matrix([arm[f"prop_{side}_to_rest"][i * 4:(i + 1) * 4] for i in range(4)])


def add_bones(arm, bones):
    """bones: (nome, genitore, testa, coda) nello spazio di riposo dell'armatura."""
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    for n, p, h, t in bones:
        b = eb.new(n)
        b.head, b.tail = Vector(h), Vector(t)
        b.roll = 0
        b.parent = eb[p]
    bpy.ops.object.mode_set(mode="OBJECT")
    for n, *_ in bones:
        arm.data.bones[n].inherit_scale = "FULL"
    arm.select_set(False)


def local_bone(arm, side, name, c_local, parent=None):
    M = to_rest(arm, side)
    h = M @ Vector(c_local)
    return (name, parent or f"prop_{side}", tuple(h), tuple(h + M.to_3x3() @ Vector((0, 0, 0.03))))


def flat_poly(bm, pts, mat, outward=Vector((0, -1, 0))):
    f = bm.faces.new([bm.verts.new(Vector(p)) for p in pts])
    _orient(bm, f, outward)
    f.material_index = mat
    return f


def disc_pts(c, r, n=8, sx=1.0):
    return [Vector(c) + Vector((r * sx * math.cos(2 * math.pi * k / n), 0, r * math.sin(2 * math.pi * k / n))) for k in range(n)]


def split_mesh(ob, keep_fn, name, bone, coll):
    """Stacca da `ob` le facce per cui keep_fn(centro_locale_riposo) e' falso in un oggetto nuovo pesato su `bone`."""
    me2 = ob.data.copy()
    new = bpy.data.objects.new(name, me2)
    coll.objects.link(new)
    for o_, keep in ((ob, True), (new, False)):
        bm = bmesh.new()
        bm.from_mesh(o_.data)
        dead = [f for f in bm.faces if keep_fn(f) != keep]
        bmesh.ops.delete(bm, geom=dead, context="FACES")
        bm.to_mesh(o_.data)
        bm.free()
    for g in list(new.vertex_groups):
        new.vertex_groups.remove(g)
    rig.assign_all(new, bone)
    return new


# ===================================================================================================== PIA
# fumetti di chat: centro (sistema locale della ring light), colore del fumetto, colore dell'icona, icona, coda verso
PIA_BUBBLES = [((-0.094, -0.020, 0.335), "cream", "main", "dots", 1),
               ((0.066, -0.020, 0.378), "secondary", "cream", "heart", 0),
               ((0.188, -0.020, 0.292), "main", "cream", "dots", -1)]
PIA_SPAWN = Vector((0.0, -0.020, 0.262))   # sopra il bordo della ring light: i fumetti nascono qui
BK = 1.5                                   # scala dei fumetti (leggibili accanto alla testa del chibi)


def chat_bubble(bm, c, mb, mi, icon, tail, k=BK):
    c = Vector(c)
    w, h, d = 0.070 * k, 0.046 * k, 0.014 * k
    box(bm, c, (w, d, h), mb, r=0.011 * k)
    tx = -0.016 * k * tail if tail else 0.0
    geo.tube(bm, [c + Vector((tx, 0, -h / 2 + 0.006 * k)), c + Vector((tx + 0.010 * k * tail, 0, -h / 2 - 0.014 * k))],
             [(0.0085 * k, 0.0050 * k), (0.0012 * k, 0.0012 * k)], seg=5, caps=("none", "round"), mat=mb)
    y = c.y - d / 2 - 0.0012
    if icon == "dots":
        for dx in (-0.018, 0.0, 0.018):
            flat_poly(bm, disc_pts(Vector((c.x + dx * k, y, c.z)), 0.0062 * k), mi)
    else:
        for dx in (-0.0075, 0.0075):
            flat_poly(bm, disc_pts(Vector((c.x + dx * k, y, c.z + 0.0045 * k)), 0.0090 * k), mi)
        flat_poly(bm, [Vector((c.x - 0.0162 * k, y, c.z + 0.0025 * k)), Vector((c.x, y, c.z - 0.0165 * k)),
                       Vector((c.x + 0.0162 * k, y, c.z + 0.0025 * k))], mi)


def build_pia(ctx, cfg):
    arm = ctx["arm"]
    add_bones(arm, [local_bone(arm, "L", f"chat_{i + 1}", b[0]) for i, b in enumerate(PIA_BUBBLES)])
    arm["pia_spawn"] = tuple(PIA_SPAWN)
    arm["pia_bubbles"] = [tuple(b[0]) for b in PIA_BUBBLES]
    M = to_rest(arm, "L")
    out = []
    for i, (c, mb, mi, icon, tail) in enumerate(PIA_BUBBLES):
        bm = bmesh.new()
        chat_bubble(bm, c, 0, 1, icon, tail)
        ob = finish(ctx, bm, f"chat_bubble_{i + 1}", [color_mat(ctx, mb), color_mat(ctx, mi)], f"chat_{i + 1}", M, lines=0.0024)
        ctx["outline_skip"].add(ob.name)      # minuti e quasi sempre nascosti: solo Freestyle nei render
        out.append(ob)
    return out


# ===================================================================================================== DARIO
MIX_C = Vector((0.085, -0.315, 0.450))          # centro del mixer: console di luce davanti al petto (spazio di riposo)
MIX_TILT = 140.0                                # piano di luce rivolto verso di lui (lo spettatore lo vede in trasparenza)
MIX_W, MIX_H = 0.150, 0.100
FADER_X = (-0.045, 0.0, 0.045)
FADER_RANGE = 0.032                              # corsa dei cursori (+- lungo la fessura)
COIN_C = Vector((0.0, 0.0, 0.195))               # moneta sopra la fessura (portrait_props.build_holo_piggy)


def mixer_axes():
    t = math.radians(MIX_TILT)
    up = Vector((0, math.sin(t), math.cos(t)))    # lungo la fessura ("su" del cursore = lontano dallo spettatore)
    n = Vector((0, -math.cos(t), math.sin(t)))    # normale del piano (verso l'alto e lo spettatore)
    return up, n


def build_dario(ctx, cfg):
    """Mixer: console di luce che compare davanti al petto (osso `mixer` figlio di root, come la rete di Zeno),
    il salvadanaio resta nella mano destra accanto."""
    arm = ctx["arm"]
    up, n = mixer_axes()
    knobs = [MIX_C + X * fx + n * 0.0140 for fx in FADER_X]
    bones = [("mixer", "root", tuple(MIX_C), tuple(MIX_C + n * 0.03)), local_bone(arm, "R", "coin", COIN_C)]
    bones += [(f"fader_{i + 1}", "mixer", tuple(k), tuple(k + n * 0.02)) for i, k in enumerate(knobs)]
    add_bones(arm, bones)
    arm["mixer_c"] = tuple(MIX_C)
    arm["mixer_up"] = tuple(up)
    arm["mixer_n"] = tuple(n)
    arm["fader_knobs"] = [tuple(k) for k in knobs]
    I = Matrix.Identity(4)
    glow = cfg["hero"]["glow"]
    out = []
    # piano olografico (luce: nessuna linea), cornice e fessure di luce
    bm = bmesh.new()
    xs = X * (MIX_W / 2)
    ys = up * (MIX_H / 2)
    pts = [MIX_C - xs - ys, MIX_C + xs - ys, MIX_C + xs + ys, MIX_C - xs + ys]
    f = bm.faces.new([bm.verts.new(p) for p in pts])
    _orient(bm, f, n)
    geo.tube(bm, pts, [(0.0020, 0.0020)] * 4, seg=4, caps=("none", "none"), closed=True, mat=1)
    for fx in FADER_X:
        a = MIX_C + X * fx + n * 0.0015
        wire(bm, [a - up * (FADER_RANGE + 0.008), a + up * (FADER_RANGE + 0.008)], 0.0018, 1)
    out.append(finish(ctx, bm, "holo_mixer", [holo_material(ctx, "mixer", cfg["hero"]["secondary"], opacity=0.50, strength=1.2), holo_line_mat(ctx, glow)],
                      "mixer", I, holo=True))
    # cursori solidi (blu con riga avorio): si leggono con le linee d'inchiostro
    for i, k in enumerate(knobs):
        bm = bmesh.new()
        vs = box(bm, Vector((0, 0, 0)), (0.034, 0.016, 0.024), 0, r=0.0050)
        R = Matrix((X, up, n)).transposed()
        for v in vs:
            v.co = k + R @ v.co
        stripe = [k + n * 0.0122 + X * sx * 0.012 + up * sy * 0.0022 for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        flat_poly(bm, stripe, 1, outward=n)
        # nella collezione del volto (niente Freestyle): a scala 0,001, nascosti, davano una linea spuria nel profilo
        ob = finish(ctx, bm, f"fader_knob_{i + 1}", [hero.M_(ctx, "cream"), hero.M_(ctx, "suit_dark")], f"fader_{i + 1}", I,
                    holo=True)
        out.append(ob)
    # la moneta del ritratto passa sul suo osso (stessa geometria, stesso posto)
    coin = bpy.data.objects.get("coin")
    if coin is not None:
        for g in list(coin.vertex_groups):
            coin.vertex_groups.remove(g)
        rig.assign_all(coin, "coin")
    return out


# ===================================================================================================== NINA
STAPLER_C = Vector((0.012, 0.004, 0.114))       # centro della spillatrice (portrait_props.build_folders_stapler)


def build_nina(ctx, cfg):
    arm = ctx["arm"]
    add_bones(arm, [local_bone(arm, "L", "stapler", STAPLER_C)])
    arm["stapler_c"] = tuple(STAPLER_C)
    M = to_rest(arm, "L")
    Mi = M.inverted()
    ob = bpy.data.objects["folders_stapler"]
    keep = lambda f: (Mi @ f.calc_center_median()).z <= 0.095
    st = split_mesh(ob, keep, "stapler", "stapler", ctx["coll"])
    ctx["outline_special"]["stapler"] = 0.0028
    return [st]


# ===================================================================================================== BRUNO
WBLOCK_C = Vector((0.056, 0.016, 0.087))         # blocco crema della cassetta (portrait_props.build_toolbox_blocks)
WBLOCK_SNAP = Vector((0.030, -0.010, 0.1365))    # incastrato sopra il blocco verde
LINK_A = Vector((-0.006, 0.004, 0.1350))         # sommita' del blocco blu (gia' collegato al rosso)


def build_bruno(ctx, cfg):
    arm = ctx["arm"]
    link_mid = (LINK_A + WBLOCK_SNAP + Vector((0, 0, 0.030))) / 2 + Vector((0, 0, 0.016))
    # il collegamento cresce e si spegne dal suo centro (non tocca i blocchi a nessuna scala)
    add_bones(arm, [local_bone(arm, "R", "wblock", WBLOCK_C), local_bone(arm, "R", "wlink", link_mid)])
    arm["wblock_c"] = tuple(WBLOCK_C)
    arm["wblock_snap"] = tuple(WBLOCK_SNAP)
    M = to_rest(arm, "R")
    Mi = M.inverted()
    ob = bpy.data.objects["toolbox"]
    cream = [i for i, m in enumerate(ob.data.materials) if m and m.name.endswith("_cream")]
    keep = lambda f: f.material_index not in cream
    blk = split_mesh(ob, keep, "workflow_block", "wblock", ctx["coll"])
    ctx["outline_special"]["workflow_block"] = 0.0028
    # collegamento di luce dal blocco blu al blocco incastrato (cresce dalla sua origine)
    bm = bmesh.new()
    b = WBLOCK_SNAP + Vector((0, 0, 0.0300))
    mid = (LINK_A + b) / 2 + Vector((0, 0, 0.016))
    geo.tube(bm, [LINK_A, mid, b], [0.0032] * 3, seg=6, caps=("round", "round"), mat=0)
    lk = finish(ctx, bm, "workflow_link", [hero.M_(ctx, "glow")], "wlink", M, holo=True)
    return [blk, lk]


# ===================================================================================================== ZENO
# rete di nodi davanti a lui, alla sua destra (spazio di riposo dell'armatura, figlia di root)
ZENO_NET = [(-0.395, -0.370, 0.720), (-0.240, -0.420, 0.620), (-0.390, -0.380, 0.480), (-0.150, -0.420, 0.455),
            (-0.285, -0.400, 0.820)]
ZENO_LINKS = [(0, 1), (1, 2), (1, 3), (2, 3), (1, 4), (0, 4)]
ZENO_NET_C = Vector((-0.270, -0.400, 0.620))


def build_zeno(ctx, cfg):
    arm = ctx["arm"]
    bones = [("net", "root", tuple(ZENO_NET_C), tuple(ZENO_NET_C + Vector((0, 0, 0.03))))]
    bones += [(f"node_{i + 1}", "net", p, tuple(Vector(p) + Vector((0, 0, 0.02)))) for i, p in enumerate(ZENO_NET)]
    add_bones(arm, bones)
    arm["zeno_net"] = [tuple(p) for p in ZENO_NET]
    I = Matrix.Identity(4)
    glow = cfg["hero"]["glow"]
    out = []
    bm = bmesh.new()
    for a, b in ZENO_LINKS:
        pa, pb = Vector(ZENO_NET[a]), Vector(ZENO_NET[b])
        d = (pb - pa).normalized()
        wire(bm, [pa + d * 0.042, pb - d * 0.042], 0.0021, 0)
    out.append(finish(ctx, bm, "zeno_net_links", [holo_line_mat(ctx, glow)], "net", I, holo=True))
    for i, p in enumerate(ZENO_NET):
        bm = bmesh.new()
        geo.cubesphere(bm, Vector(p), (0.0165,) * 3, res=3, mat=0)
        wire_ring(bm, Vector(p), X, Z, 0.0215, 0.0016, 1, n=16)
        ob = finish(ctx, bm, f"zeno_node_{i + 1}", [hero.M_(ctx, "glow"), hero.M_(ctx, "suit_dark")], f"node_{i + 1}", I,
                    lines=0.0020)
        ctx["outline_skip"].add(ob.name)
        out.append(ob)
    return out


# ===================================================================================================== BIT
# bobina di cavo e tester (portrait_props.build_cable_spool): il cavo che pende e la spina si staccano dalla bobina
SPOOL_C = Vector((0.0, 0.0, 0.090))
CABLE_A = SPOOL_C + Vector((0.030, -0.020, -0.050))          # dove il cavo lascia la bobina
CABLE_M = CABLE_A + Vector((0.030, -0.020, -0.040))
CABLE_E = CABLE_A + Vector((0.050, -0.030, -0.080))          # fine del cavo (entra nella spina)
PLUG_C = CABLE_E + Vector((0.004, -0.006, -0.018))           # centro della spina
TESTER_C = SPOOL_C + Vector((0.074, -0.010, 0.010))
LED_C = TESTER_C + Vector((0.0, 0.0, 0.0395))               # spia sopra il tester (1 mm sopra il coperchio)


def build_bit(ctx, cfg):
    arm = ctx["arm"]
    M = to_rest(arm, "L")
    Mi = M.inverted()
    add_bones(arm, [local_bone(arm, "L", "plug", PLUG_C), local_bone(arm, "L", "led_y", LED_C),
                    local_bone(arm, "L", "led_g", LED_C),
                    ("cable_1", "prop_L", tuple(M @ CABLE_A), tuple(M @ CABLE_M)),
                    ("cable_2", "prop_L", tuple(M @ CABLE_M), tuple(M @ CABLE_E))])
    for k, v in (("bit_cable_a", CABLE_A), ("bit_cable_m", CABLE_M), ("bit_cable_e", CABLE_E), ("bit_plug_c", PLUG_C),
                 ("bit_tester_c", TESTER_C)):
        arm[k] = tuple(v)
    ob = bpy.data.objects["cable_spool"]
    mats = list(ob.data.materials)
    i_dark = [i for i, m in enumerate(mats) if m and m.name.endswith("_suit_dark")]
    # budget del GLB (il ritratto e' gia' a 14.974 triangoli senza contorno): le 14 spire del cavo si rifanno con
    # 12 lati invece di 20 (stesso disegno, stessi raggi e passi), -900 triangoli circa
    bm = bmesh.new()
    bm.from_mesh(ob.data)

    def is_coil(f):
        p = Mi @ f.calc_center_median()
        r = math.hypot(p.y - SPOOL_C.y, p.z - SPOOL_C.z)
        return f.material_index in i_dark and abs(p.x) < 0.0405 and (abs(r - 0.036) < 0.0072 or abs(r - 0.048) < 0.0072)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if is_coil(f)], context="FACES")
    nb = bmesh.new()
    for k in range(7):
        x = -0.034 + k * 0.0113
        for r in (0.036, 0.048):
            wire_ring(nb, SPOOL_C + X * x, Y, Z, r, 0.0058, i_dark[0], n=12)
    for v in nb.verts:
        v.co = M @ v.co
    me_tmp = bpy.data.meshes.new("tmp_coils")
    nb.to_mesh(me_tmp)
    nb.free()
    bm.from_mesh(me_tmp)
    bpy.data.meshes.remove(me_tmp)
    bm.to_mesh(ob.data)
    bm.free()
    for p_ in ob.data.polygons:
        p_.use_smooth = True
    rig.assign_all(ob, "prop_L")

    def loc(f):
        return Mi @ f.calc_center_median()

    def is_plug(f):
        p = loc(f)
        return p.z < -0.034 and p.x > 0.060
    plug = split_mesh(ob, lambda f: not is_plug(f), "bit_plug", "plug", ctx["coll"])

    def is_cable(f):
        p = loc(f)
        r = math.hypot(p.y - SPOOL_C.y, p.z - SPOOL_C.z)
        return f.material_index in i_dark and p.z < 0.062 and (r > 0.056 or p.x > 0.052) and abs(p.x - TESTER_C.x) > 0.02
    cable = split_mesh(ob, lambda f: not is_cable(f), "bit_cable", "cable_1", ctx["coll"])
    for g in list(cable.vertex_groups):
        cable.vertex_groups.remove(g)
    rig.chain_weights(cable, [M @ CABLE_A, M @ CABLE_M, M @ CABLE_E], ["cable_1", "cable_2"], h=0.35)
    for n in (("bit_plug", 0.0026), ("bit_cable", 0.0024)):
        ctx["outline_special"][n[0]] = n[1]
    # spia del tester: cupoletta sopra il tester (si vede da ogni lato), gialla (controllo in corso) poi verde
    # (collegato); nascoste fuori da `working`
    out = [plug, cable]
    for key, hexc, rr in (("y", "#FFD23F", 0.0100), ("g", "#5BE37D", 0.0105)):
        bm = bmesh.new()
        geo.cubesphere(bm, LED_C, (rr, rr, rr), res=2, mat=0)
        m = ctx["flat"](f"led_{key}", hexc, strength=1.0)
        m["glow"] = True
        ob_ = finish(ctx, bm, f"tester_led_{key}", [m], f"led_{key}", M, lines=0.0018)
        ctx["outline_skip"].add(ob_.name)
        out.append(ob_)
    return out


BUILDERS = {"pia": build_pia, "dario": build_dario, "nina": build_nina, "bruno": build_bruno, "zeno": build_zeno, "bit": build_bit}


def build(ctx, cfg, meshes):
    fn = BUILDERS.get(cfg["id"])
    return fn(ctx, cfg) if fn else []
