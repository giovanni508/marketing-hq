"""Clip degli eroi della terza ondata (Pia, Eco, Dario, Nina, Bruno, Zeno): stessi 6 nomi, stesse regole e stessa
grammatica della seconda ondata (anim_wave2.py: Catmull-Rom, follow-through dei capelli, IK a 2 ossa, piedi piantati,
loop puliti, l'oggetto di ruolo sull'osso fisso `prop_L`/`prop_R` figlio della mano, `celebrate` una volta che
finisce in piedi a gambe larghe con un solo pugno sul fianco e l'oggetto mostrato in alto).

Novita': i pezzi del lavoro che esistono solo nel personaggio intero (wave3_props.py) hanno ossa proprie, animate in
TUTTE le clip (`extras`): fuori da `working` restano a riposo o nascosti (scala 0,001), cosi' il crossfade dell'app
non lascia fumetti, mixer o nodi a meta'. Gli oggetti che cambiano posto (spillatrice di Nina, blocco di Bruno)
seguono la mano con una presa fissa (`Grip`): si decide dove va l'oggetto, la mano lo raggiunge (IK) e l'oggetto si
rimette sulla mano reale (nessuno scivolamento).

Recitazione nel rispetto di `avoid` (ritratto) e `avoid_motion` (characters/<id>.json): niente pose in volo o pugno
al cielo per Pia, niente urla o onde dalla bocca per Eco, niente pose da arciere per Dario (le mani lavorano vicine,
davanti al petto), niente scatti, scie o fulmini per Nina (gesti a tempo normale), niente braccia conserte, mani dietro
la schiena o dita puntate a comandare per Zeno (dirige come un maestro d'orchestra, a gesti morbidi)."""
import math
from mathutils import Vector, Matrix, Euler, Quaternion
import animations as A
from animations import S, blink_curve, secondary, plant_feet, item_world, reach_tool, arm_quats, set_arm_quats, \
    aim_arm, tri_vec, tri3
from anim_hero import stance
from anim_cast import fist_on_hip, talk_mouth, P, win, hand_pose
from anim_sets import ease
import anim_wave2 as W
from anim_wave2 import Hero, begin, hold, work_hold, work_wrist, touch, touch_surface, relaxed, blend_arm, protract, \
    work_body, frame_of, fingertip, sgn, mirror_rot, TALK_UP, TALK_LO
from shared.rig import arm_points

HIDE = 0.001
MIX_C_LOCAL = (0.180, -0.050, 0.040)      # wave3_props.MIX_C (centro del mixer di Dario, sistema del salvadanaio)


def to_rest(rg, side):
    return Matrix([rg.arm[f"prop_{side}_to_rest"][i * 4:(i + 1) * 4] for i in range(4)])


def prop_frame(rg, side):
    """Sistema locale dell'oggetto di ruolo -> spazio dell'armatura nella posa corrente."""
    return frame_of(rg, f"prop_{side}") @ to_rest(rg, side)


def set_scale(rg, bone, s):
    s = max(HIDE, s)
    rg.bones[bone].scale = (s, s, s)


def local_loc(rg, side, bone, d_local):
    """Spostamento `d_local` (sistema locale dell'oggetto) dell'osso figlio dell'oggetto."""
    rg.loc(bone, to_rest(rg, side).to_3x3() @ Vector(d_local))


def rot_add(rg, bone, rx=0.0, ry=0.0, rz=0.0):
    """Rotazione in piu' (gradi, assi dell'armatura) sopra quella gia' impostata (es. ciocche dopo `secondary`)."""
    B = rg.rest[bone]
    Rc = Euler((math.radians(rx), math.radians(ry), math.radians(rz)), "XYZ").to_matrix()
    pb = rg.bones[bone]
    pb.rotation_quaternion = (B.inverted() @ Rc @ B).to_quaternion() @ pb.rotation_quaternion


def pop(t, t0, dur=0.30):
    """Comparsa con rimbalzo: 0 -> 1,22 -> 1."""
    k = (t - t0) / dur
    if k <= 0:
        return 0.0
    if k >= 1:
        return 1.0
    return P(k, [(0.0, 0.0), (0.55, 1.22), (0.80, 0.94), (1.0, 1.0)])


def frame_of_axes(x, y):
    """Matrice 3x3 con asse Y = y e asse X il piu' vicino possibile a x."""
    y = Vector(y).normalized()
    x = (Vector(x) - y * Vector(x).dot(y)).normalized()
    z = x.cross(y)
    return Matrix((x, y, z)).transposed()


class Grip:
    """Oggetto preso con la mano: nel sistema locale dell'oggetto il polso sta in `wrist` e la mano punta verso
    `aim` (dal polso), con il dorso orientato secondo `side_x`. Dato dove deve andare l'oggetto (matrice nel
    sistema dell'armatura), la mano lo raggiunge; poi l'oggetto si rimette sulla mano vera."""
    def __init__(self, side, bone, rest_local, wrist, aim, side_x, pole):
        self.side, self.bone, self.c = side, bone, Vector(rest_local)
        R = frame_of_axes(side_x, aim)
        self.H = Matrix.Translation(Vector(wrist)) @ R.to_4x4()      # mano nel sistema dell'oggetto
        self.pole = pole

    def rest_frame(self, rg, prop_side):
        return prop_frame(rg, prop_side) @ Matrix.Translation(self.c)

    def drive(self, rg, F_obj):
        """Mano verso l'oggetto in F_obj (sistema locale dell'oggetto -> armatura); ritorna la matrice reale."""
        Hw = F_obj @ self.H
        S_, E_, W_, T_, d = arm_points(self.side)
        rg.ik2(f"{self.side}_arm_upper", f"{self.side}_arm_lower", Hw.translation, Vector(self.pole), (E_ - S_).length,
               (W_ - E_).length)
        rg.orient(f"{self.side}_hand", Hw.to_3x3().normalized())
        rg.update()

    def attach(self, rg, prop_side):
        """L'oggetto segue la mano reale (presa fissa)."""
        Hm = rg.bones[f"{self.side}_hand"].matrix.copy()
        Hm = Matrix.Translation(Hm.translation) @ Hm.to_3x3().normalized().to_4x4()
        F = Hm @ self.H.inverted()
        F_rest = to_rest(rg, prop_side) @ Matrix.Translation(self.c)      # stesso oggetto, corpo a riposo
        rg.bones[self.bone].matrix = F @ F_rest.inverted() @ rg.rest4[self.bone]
        rg.update()


class Hero3(Hero):
    def __init__(self, *a, extras=None, scaled=(), **k):
        super().__init__(*a, **k)
        self.extras = extras or (lambda rg, clip, t: None)
        self.scaled = tuple(scaled)
        self.pole = None          # gomito del braccio che regge l'oggetto (None = come nel ritratto)

    def hold(self, rg, d=(0, 0, 0), r=(0, 0, 0), **kw):
        if self.pole is not None and "pole" not in kw:
            kw["pole"] = self.pole
        super().hold(rg, d, r, **kw)


def make_set(h, T_cel=2.4):
    def wrap(fn, name):
        def clip(rg, t):
            out = fn(rg, t)
            W.post(h, rg, name, t)
            ex = h.extras(rg, name, t)
            rg.update()
            if isinstance(ex, dict):
                out = dict(out)
                out.update(ex)
            return out
        return clip
    return A.ClipSet({
        "idle": (3.2, wrap(W.make_idle(h), "idle"), True, "hand"),
        "working": (h.T_work, wrap(h.working, "working"), True, "hand"),
        "talking": (2.4, wrap(W.make_talking(h), "talking"), True, "hand"),
        "waiting": (4.0, wrap(W.make_waiting(h), "waiting"), True, "hand"),
        "celebrate": (T_cel, wrap(W.make_celebrate(h), "celebrate"), False, "hand"),
        "error": (2.6, wrap(W.make_error(h), "error"), True, "hand"),
    }, scaled_bones=h.scaled)


# ===================================================================================================== PIA
PIA_T = 3.4
PIA_POP = (0.60, 1.10, 1.60)


def pia_bubbles(rg, ks, rise=0.0, wob_t=None):
    """Fumetti: scala k (0 = nascosto vicino al punto di nascita, ognuno al suo posto per non toccarsi)."""
    spawn = Vector(rg.arm["pia_spawn"])
    for i, c in enumerate(rg.arm["pia_bubbles"]):
        k = ks[i]
        c = Vector(c)
        kk = max(0.0, min(1.0, k))
        sp = spawn + Vector(((i - 1) * 0.030, 0.0, 0.0))
        d = (sp - c) * (1.0 - kk) + Vector((0, 0, rise))
        if wob_t is not None and kk > 0:
            d += Vector((0.0, 0.0, 0.004 * math.sin(2 * math.pi * (wob_t / 1.7 + 0.31 * i))))
        local_loc(rg, "L", f"chat_{i + 1}", d)
        set_scale(rg, f"chat_{i + 1}", k)


def pia_extras(rg, clip, t):
    if clip == "working":
        out = win(t, 2.70, 3.05)
        ks = [pop(t, t0) * (1 - out) for t0 in PIA_POP]
        pia_bubbles(rg, ks, rise=0.03 * out, wob_t=t)
    elif clip == "celebrate":
        # all'atterraggio la community risponde: i tre fumetti escono dalla ring light alzata e restano nella posa
        ks = [pop(t, t0, 0.26) for t0 in (1.06, 1.20, 1.34)]
        pia_bubbles(rg, ks, wob_t=t)
        # il codino destro va appena indietro: il gomito del pugno sul fianco gli passa davanti
        rot_add(rg, "hair_side_R", PIA_TAIL * win(t, 0.75, 1.15), 0, 0)
    else:
        pia_bubbles(rg, (0.0, 0.0, 0.0))


PIA_TAIL = 16.0


def pia_working(rg, t, T=PIA_T):
    """In diretta con la community: alza la ring light col telefono di lato (lo schermo verso lo spettatore, la camera
    verso di lei), saluta, e dal telefono escono tre fumetti di chat uno dopo l'altro: a ognuno li guarda e reagisce
    (sorriso, risata al cuore, stupore felice); poi i fumetti salgono e spariscono e la ring light torna giu'."""
    begin(rg)
    live = P(t, [(0.0, 0.0), (0.40, 1.0), (2.85, 1.0), (3.25, 0.0), (T, 0.0)], T)
    hearts = [math.exp(-((t - (t0 + 0.25)) / 0.22) ** 2) for t0 in PIA_POP]
    laugh = hearts[1]
    bob = 0.5 * math.sin(2 * math.pi * 3 * t / T) * laugh

    def hd(tt):
        lv = P(tt, [(0.0, 0.0), (0.40, 1.0), (2.85, 1.0), (3.25, 0.0), (T, 0.0)], T)
        up = sum(math.exp(-((tt - (t0 + 0.3)) / 0.35) ** 2) for t0 in PIA_POP)
        return (-4 * lv - 3 * min(1.0, up) + 3 * math.sin(2 * math.pi * 3 * tt / T) * math.exp(-((tt - 1.35) / 0.22) ** 2),
                -5 * lv, 12 * lv + S(tt, T / 2, 0.0, 1.5))
    work_body(rg, t, T, lean=-2 * live + 2 * bob, twist=6 * live, hd_fn=hd)
    rg.rot("L_clavicle", 0, 0, 6 * live)
    rg.update()
    work_wrist(PIA, rg, Vector((0.268, -0.245, 0.565)), (0, 0, 30), live)
    wave = P(t, [(0.0, 0.0), (0.30, 0.0), (0.55, 1.0), (1.25, 1.0), (1.50, 0.0), (T, 0.0)], T)

    def hello():
        hips = frame_of(rg, "hips")
        wv = math.sin(2 * math.pi * 3.0 * (t - 0.55) / 0.70) if 0.55 < t < 1.25 else 0.0
        hand_pose(rg, "R", hips @ Vector((-0.205, -0.215, 0.560)), hips.to_3x3() @ Vector((-0.10 + 0.25 * wv, -0.40, 0.92)),
                  roll=60, pole=(-0.6, -0.55, -0.55))
    blend_arm(rg, "R", lambda: relaxed(rg, "R", S(t, T, -0.2, 1.5)), hello, wave)
    talk = talk_mouth(t, T, 9, 7)
    m = win(t, 0.35, 0.55) * (1 - win(t, 2.6, 2.8)) * (1 - 0.7 * laugh)
    return dict(happy=0.45 + 0.5 * max(hearts), surprised=0.35 * hearts[2], viseme_A=talk["viseme_A"] * m + 0.5 * laugh,
                viseme_O=talk["viseme_O"] * m, look_L=0.45 * live, look_up=0.35 * live, blink=blink_curve(t, [2.4], T))


PIA = Hero3("L", show=((0.10, -0.03, 0.17), (0, 0, -20)), working=pia_working, T_work=PIA_T, piv=(0.0, -0.01, 0.16),
            free_jump=False, extras=pia_extras, scaled=("chat_1", "chat_2", "chat_3"))


# ===================================================================================================== BIT
BIT_T = 3.6
PLUG_AIM = Vector((0.15, 0.55, 0.82)).normalized()
BIT_GRIP = None        # costruita al primo uso (servono i punti salvati sull'armatura)


def bit_grip(rg):
    global BIT_GRIP
    if BIT_GRIP is None:
        c = Vector(rg.arm["bit_plug_c"])
        # presa pensata per la spina gia' girata verso la presa (+90 gradi attorno a X): mano davanti e sotto, poi
        # riportata nel sistema della spina a riposo (-90 gradi)
        R = Matrix.Rotation(math.radians(-90), 3, "X")
        aim = R @ PLUG_AIM
        BIT_GRIP = Grip("R", "plug", c, R @ Vector((0.0, -0.010, -0.012)) - aim * 0.080, aim, R @ Vector((1, 0, 0)),
                        (-0.9, -0.30, -0.45))
    return BIT_GRIP


def bit_plug_path(rg, t):
    """Spina (sistema locale della bobina): spostamento e rotazione attorno a X. Tira fuori il cavo (giu' e in
    avanti), la gira con i poli verso il tester e la infila nella presa; poi la stacca e la riporta giu'."""
    c = Vector(rg.arm["bit_plug_c"])
    tc = Vector(rg.arm["bit_tester_c"])
    p_out = c + Vector((0.020, -0.100, -0.030))
    p_pre = Vector((tc.x, tc.y - 0.072, tc.z - 0.014))
    p_in = Vector((tc.x, tc.y - 0.043, tc.z - 0.014))
    keys = [(0.0, c, 0.0), (0.75, c, 0.0), (1.25, p_out, 30.0), (1.75, p_pre, 90.0), (2.00, p_in, 90.0), (2.95, p_in, 90.0),
            (3.10, p_pre, 90.0), (3.45, c, 0.0), (9.0, c, 0.0)]
    for (a, pa, ra), (b, pb, rb) in zip(keys, keys[1:]):
        if t <= b:
            k = ease((t - a) / max(1e-6, b - a))
            return pa + (pb - pa) * k, ra + (rb - ra) * k
    return c, 0.0


def bit_cable(rg, side="L"):
    """Cavo a due tratti dalla bobina alla spina (ossa `cable_1`, `cable_2` allungabili): pende ad ansa."""
    PF = frame_of(rg, f"prop_{side}")
    M = to_rest(rg, side)
    a = PF @ (M @ Vector(rg.arm["bit_cable_a"]))
    D = rg.bones["plug"].matrix @ rg.rest4["plug"].inverted()
    e = D @ (M @ Vector(rg.arm["bit_cable_e"]))
    m0 = PF @ (M @ Vector(rg.arm["bit_cable_m"]))
    span = (e - a).length
    sag = max(0.0, span - 0.10)
    m = (a + e) / 2 + Vector((0, 0, -0.55 * sag))
    m = m0 if span < 0.1005 else m
    for bone, h, tl in (("cable_1", a, m), ("cable_2", m, e)):
        r = rg.rest4[bone]
        d0 = (r.to_3x3() @ Vector((0, 1, 0))).normalized()
        L0 = rg.arm.data.bones[bone].length
        nd = tl - h
        q = (PF.to_3x3().normalized() @ d0).rotation_difference(nd.normalized())
        R = q.to_matrix() @ PF.to_3x3().normalized() @ r.to_3x3().normalized()
        Sc = Matrix.Diagonal((1.0, nd.length / L0, 1.0, 1.0))
        rg.bones[bone].matrix = Matrix.Translation(h) @ R.to_4x4() @ Sc
        rg.update()


def bit_extras(rg, clip, t):
    g = bit_grip(rg)
    if clip == "working" and 0.75 <= t <= 3.45:
        g.attach(rg, "L")
    bit_cable(rg)
    if clip == "working":
        y = pop(t, 2.05, 0.20) * (1 - win(t, 2.55, 2.62)) * (0.75 + 0.25 * math.cos(2 * math.pi * 6 * (t - 2.05)))
        gr = pop(t, 2.64, 0.24) * (1 - win(t, 2.95, 3.10))
        set_scale(rg, "led_y", y)
        set_scale(rg, "led_g", gr)
    else:
        set_scale(rg, "led_y", 0.0)
        set_scale(rg, "led_g", 0.0)


def bit_working(rg, t, T=BIT_T):
    """Prova di connessione: porta la bobina davanti al petto, prende la spina e srotola il cavo tirandolo giu' e in
    avanti, la gira e la infila nella presa del tester: la spia si accende gialla, lampeggia, poi diventa verde.
    Annuisce soddisfatto, stacca la spina e la riporta giu'."""
    begin(rg)
    work = P(t, [(0.0, 0.0), (0.35, 1.0), (3.30, 1.0), (3.55, 0.0), (T, 0.0)], T)
    ok = math.exp(-((t - 2.75) / 0.18) ** 2)
    plug_in = math.exp(-((t - 2.00) / 0.07) ** 2)
    work_body(rg, t, T, lean=3 * work + 1 * ok, twist=6 * work, head=(4.0, 0.0, 8.0))
    protract(rg, BIT, work)
    # bobina girata di -70 gradi: il tester punta verso lo spettatore e la sua presa guarda la mano destra
    work_hold(BIT, rg, SPOOL_C_LOCAL, SPOOL_AT, (0, 0, -58), work)
    g = bit_grip(rg)
    d_p, rx = bit_plug_path(rg, t)
    gw = win(t, 0.45, 0.75) * (1 - win(t, 3.45, 3.58))

    def grip_pose():
        F = prop_frame(rg, "L") @ Matrix.Translation(d_p) @ Matrix.Rotation(math.radians(rx), 4, "X")
        if gw < 1.0:
            F = Matrix.Translation(Vector((-0.10 * (1 - gw), -0.03 * (1 - gw), -0.04 * (1 - gw)))) @ F
        g.drive(rg, F)
    blend_arm(rg, "R", lambda: relaxed(rg, "R", S(t, T, -0.2, 1.5)), grip_pose, gw)
    return dict(focused=0.85 * work * (1 - ok), happy=0.25 + 0.7 * ok, surprised=0.25 * plug_in,
                blink=blink_curve(t, [1.5], T), look_L=0.3 * work)


SPOOL_C_LOCAL = (0.0, 0.0, 0.090)
SPOOL_AT = Vector((0.090, -0.250, 0.520))      # bobina davanti al petto mentre lavora (spazio del busto)
BIT = Hero3("L", show=((0.06, 0.02, 0.17), (12, 0, -16)), working=bit_working, T_work=BIT_T, piv=(0.0, -0.02, 0.09),
            extras=bit_extras, scaled=("led_y", "led_g"))


SETS = {f"hero_{n}": make_set(h) for n, h in (("pia", PIA), ("eco", ECO), ("dario", DARIO), ("nina", NINA),
                                               ("bruno", BRUNO), ("zeno", ZENO), ("bit", BIT))}
