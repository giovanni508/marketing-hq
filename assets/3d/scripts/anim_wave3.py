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


# ===================================================================================================== ECO
ECO_T = 3.6
MIC_AX = Vector((0.60, -0.15, 0.78)).normalized()      # asse del microfono nel ritratto (portrait_props.build_microphone)
MIC_HEAD = MIC_AX * 0.095                              # centro della testina (sistema locale)
MIC_AT = Vector((-0.030, -0.262, 0.690))               # testina davanti alla bocca, un poco sotto (spazio del busto)
MIC_DIR = Vector((0.36, 0.08, 0.93)).normalized()      # inclinato verso la bocca, da sotto e davanti


def mic_rot():
    e = MIC_AX.rotation_difference(MIC_DIR).to_euler("XYZ")
    return tuple(math.degrees(a) for a in e)


def eco_working(rg, t, T=ECO_T):
    """Al microfono con le cuffie: lo porta davanti alla bocca e canta due frasi a tempo (busto che ondeggia, testa che
    batte il ritmo dentro le cuffie), la mano libera accompagna la seconda frase con un gesto morbido; sulla nota
    lunga chiude gli occhi sorridendo. Voce piena ma composta: bocca mai spalancata, niente urla."""
    begin(rg)
    sing = P(t, [(0.0, 0.0), (0.40, 1.0), (3.10, 1.0), (3.50, 0.0), (T, 0.0)], T)
    beat = math.sin(2 * math.pi * 4 * t / T)              # 4 battute nel loop
    note = P(t, [(0.0, 0.0), (2.20, 0.0), (2.40, 1.0), (2.90, 1.0), (3.10, 0.0), (T, 0.0)], T)
    gest = P(t, [(0.0, 0.0), (1.55, 0.0), (1.95, 1.0), (2.85, 1.0), (3.25, 0.0), (T, 0.0)], T)

    def hd(tt):
        sg = P(tt, [(0.0, 0.0), (0.40, 1.0), (3.10, 1.0), (3.50, 0.0), (T, 0.0)], T)
        nt = P(tt, [(0.0, 0.0), (2.20, 0.0), (2.40, 1.0), (2.90, 1.0), (3.10, 0.0), (T, 0.0)], T)
        bt = math.sin(2 * math.pi * 4 * tt / T)
        return (2.5 * bt * sg * (1 - nt) - 4 * nt, 2.0 * bt * sg, -4 * sg + 3 * math.sin(2 * math.pi * 2 * tt / T) * sg)
    work_body(rg, t, T, lean=1.5 * sing - 2 * note, twist=-3 * sing + 2.5 * beat * sing, hd_fn=hd)
    rg.rot("R_clavicle", 0, 0, 6 * sing)
    rg.update()
    work_hold(ECO, rg, MIC_HEAD, MIC_AT, mic_rot(), sing)

    def accompany():
        sw = math.sin(2 * math.pi * 2 * (t - 1.95) / T)
        hips = frame_of(rg, "hips")
        hand_pose(rg, "L", hips @ Vector((0.200 + 0.012 * sw, -0.225, 0.505 + 0.020 * note)),
                  hips.to_3x3() @ Vector((0.45, -0.70, 0.50 + 0.20 * note)), roll=-80, pole=(0.6, -0.5, -0.6))
    blend_arm(rg, "L", lambda: relaxed(rg, "L", S(t, T, -0.2, 1.5) + 3 * beat * sing), accompany, gest)
    ph1 = win(t, 0.50, 0.62) * (1 - win(t, 1.40, 1.55))
    ph2 = win(t, 1.70, 1.82) * (1 - win(t, 2.20, 2.35))
    talk = talk_mouth(t, T, 13, 9)
    m = max(ph1, ph2)
    return dict(viseme_A=0.6 * talk["viseme_A"] * m, viseme_O=0.6 * talk["viseme_O"] * m + 0.55 * note,
                viseme_closed=0.4 * (1 - m) * (1 - note) * sing, happy=0.25 + 0.65 * note, focused=0.25 * sing * (1 - note),
                blink=blink_curve(t, [1.6], T))


def eco_extras(rg, clip, t):
    if clip == "talking":
        # porge il microfono allo spettatore ("canta tu!") senza piegare il polso (il manico resta fuori dalla manica)
        off = P(t, [(0.0, 0.0), (0.6, 1.0), (1.2, 0.6), (1.8, 1.0), (2.4, 0.0)], 2.4)
        ECO.hold(rg, d=(0.03 * off, -0.05 * off, 0.02 * off), r=(4 * off, 0, 0))
    if clip == "error":
        # sussulto senza piegare il polso del microfono; il braccio libero resta un poco avanti (capelli lunghi ai lati)
        jolt = P(t, [(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (2.6, 0.0)], 2.6)
        slump = 1.0 - max(0.0, jolt)
        tr = 0.006 * math.sin(2 * math.pi * 11 * t) * max(0.0, jolt)
        ECO.hold(rg, d=(tr, 0.004 * jolt, 0.030 * jolt - 0.010 * slump), r=(2 * jolt, 0, 120 * tr))
        relaxed(rg, "L", -6.0 * (1 - max(0.0, jolt)) - 12.0 * max(0.0, jolt))
    if clip == "celebrate":
        # i capelli lunghi scendono fino ai fianchi: il pugno libero si ferma davanti al petto (non sul fianco)
        def chest():
            hips = frame_of(rg, "hips")
            hand_pose(rg, "L", hips @ Vector((0.135, -0.245, 0.545)), hips.to_3x3() @ Vector((-0.55, -0.45, 0.70)),
                      roll=-30, pole=(0.7, -0.45, -0.55))
        blend_arm(rg, "L", lambda: None, chest, win(t, 0.40, 1.05))


ECO = Hero3("R", show=((-0.07, -0.05, 0.20), (0, 0, 8)), working=eco_working, T_work=ECO_T, piv=(0.0, 0.0, 0.08),
            idle_d=(0.040, -0.050, -0.020), talk_prop=True, oops=False, free_jump=False, extras=eco_extras, jolt_clav=4.0)
ECO.pole = Vector((-0.55, -0.55, -0.62)).normalized()
# nel sussulto di `error` la massa dei capelli lunghi segue il busto (non la testa che scatta all'indietro)
ECO.lock = ("hair_back",)
ECO.lock_w = lambda clip, t: 0.8 * win(t, 0.0, 0.10) * (1 - win(t, 0.75, 1.05)) if clip == "error" else 0.0
# ===================================================================================================== DARIO
DARIO_T = 3.6
FADER_LOW, FADER_HIGH = 0.024, -0.026     # verso -up: il cursore sale (il piano guarda Dario)
FADER_T = ((0.50, 0.95), (1.00, 1.45), (1.50, 1.95))     # (atterraggio, fine della spinta) per cursore
MIX_AT = Vector((0.110, -0.300, 0.430))                  # centro del mixer mentre lavora (spazio del busto)


def fader_pos(t, i):
    a, b = FADER_T[i]
    push = win(t, a + 0.10, b - 0.05)
    reset = win(t, 3.05, 3.35)
    return FADER_LOW + (FADER_HIGH - FADER_LOW) * push * (1 - reset)


def dario_mix(t):
    return min(pop(t, 0.15, 0.32), 1.0 - win(t, 3.05, 3.35)) if t < 3.05 else (1.0 - win(t, 3.05, 3.35))


def dario_extras(rg, clip, t):
    up = Vector(rg.arm["mixer_up"])
    if clip == "working":
        set_scale(rg, "mixer", dario_mix(t))
        for i in range(3):
            rg.loc(f"fader_{i + 1}", up * fader_pos(t, i))
        # la moneta cade nella fessura (2,15-2,45), poi ne compare una nuova sopra (2,75)
        drop = win(t, 2.15, 2.45)
        if t < 2.47:
            local_loc(rg, "R", "coin", (0, 0, -0.052 * drop))
            set_scale(rg, "coin", 1.0 - 0.75 * drop)
        else:
            set_scale(rg, "coin", pop(t, 2.75, 0.28))
    else:
        set_scale(rg, "mixer", 0.0)
        set_scale(rg, "coin", 1.0)
        for i in range(3):
            rg.loc(f"fader_{i + 1}", up * FADER_LOW)


def dario_working(rg, t, T=DARIO_T):
    """Regola il budget: davanti al petto compare un mixer di luce, alza i tre cursori uno dopo l'altro con la punta
    del guanto (le mani lavorano vicine, davanti al petto: niente pose da arciere), poi una moneta cade nella fessura
    del salvadanaio di luce, che sobbalza contento; il mixer si spegne e torna tutto a riposo."""
    begin(rg)
    work = P(t, [(0.0, 0.0), (0.35, 1.0), (3.05, 1.0), (3.40, 0.0), (T, 0.0)], T)
    clink = math.exp(-((t - 2.45) / 0.10) ** 2)
    joy = math.exp(-((t - 2.65) / 0.25) ** 2)
    look_pig = P(t, [(0.0, 0.0), (1.95, 0.0), (2.15, 1.0), (2.85, 1.0), (3.05, 0.0), (T, 0.0)], T)
    work_body(rg, t, T, lean=6 * work, twist=5 * work - 9 * look_pig, head=(10.0, 0.0, 6.0))
    rg.rot("L_clavicle", 0, 0, -4 * work)
    rg.update()
    DARIO.hold(rg, d=(0.010 * work, -0.030 * work, 0.050 * work - 0.006 * clink + 0.010 * joy),
               r=(4 * joy, 0, 6 * math.sin(2 * math.pi * 2.5 * (t - 2.45)) * joy))
    knobs = [Vector(k) for k in rg.arm["fader_knobs"]]
    up, n = Vector(rg.arm["mixer_up"]), Vector(rg.arm["mixer_n"])
    i = 0 if t < 0.975 else (1 if t < 1.475 else 2)
    a, b = FADER_T[i]
    lift = 0.006 + 0.045 * (1 - win(t, a - 0.05, a + 0.10)) + 0.045 * win(t, b - 0.05, b + 0.05)
    hw = win(t, 0.22, 0.45) * (1 - win(t, 1.95, 2.20))
    p = knobs[i] + up * fader_pos(t, i) + n * (0.0120 + lift + 0.10 * max(0.0, 1 - hw) ** 0.5)

    def press():
        touch(rg, "L", p, Vector((0.30, 0.15, 1.0)))
    blend_arm(rg, "L", lambda: relaxed(rg, "L", S(t, T, -0.2, 1.5)), press, hw)
    return dict(focused=0.85 * work * (1 - joy), happy=0.2 + 0.8 * joy, surprised=0.3 * clink,
                blink=blink_curve(t, [2.1], T), look_L=0.25 * hw, look_R=0.4 * look_pig)


DARIO = Hero3("R", show=((-0.06, 0.02, 0.16), (10, 0, 16)), working=dario_working, T_work=DARIO_T, piv=(0.0, -0.03, 0.10),
              extras=dario_extras, scaled=("mixer", "coin"))
# ===================================================================================================== NINA
NINA_T = 3.4
STACK_C = Vector((0.0, 0.0, 0.060))            # centro della pila di cartelline (sistema locale)
STAPLER_C = Vector((0.012, 0.004, 0.114))      # wave3_props.STAPLER_C
STAPLER_TOP = STAPLER_C + Vector((0.0, -0.002, 0.017))
STAPLE_AIM = Vector((0.80, -0.12, -0.58)).normalized()
NINA_GRIP = Grip("R", "stapler", STAPLER_C, STAPLER_TOP - STAPLER_C - STAPLE_AIM * 0.082, STAPLE_AIM, (0, 0, 1),
                 (-0.9, 0.35, -0.40))
STACK_AT = Vector((0.055, -0.290, 0.505))      # pila davanti al petto mentre lavora (spazio del busto)


def nina_staple(t):
    """Spillatrice: (spostamento locale, imbardata, pressione) nel tratto in cui e' in mano (1,40-2,75)."""
    slide = win(t, 1.55, 1.85) * (1 - win(t, 2.40, 2.70))
    press = sum(math.exp(-((t - tp) / 0.06) ** 2) for tp in (2.00, 2.24))
    d = Vector((-0.030, -0.032, 0.0)) * slide + Vector((0, 0, -0.0035 * press))
    return d, 28.0 * slide, press


def nina_extras(rg, clip, t):
    if clip == "working" and 1.50 <= t <= 2.75:
        NINA_GRIP.attach(rg, "L")


def nina_working(rg, t, T=NINA_T):
    """Lavori d'ufficio a ritmo tranquillo: porta la pila davanti al petto, la pareggia con due colpetti sul fianco,
    prende la spillatrice col palmo, la porta sull'angolo e spilla due volte (clac, clac), la rimette in cima e
    annuisce. Gesti a tempo normale: niente scatti, scie o fulmini."""
    begin(rg)
    work = P(t, [(0.0, 0.0), (0.35, 1.0), (2.85, 1.0), (3.20, 0.0), (T, 0.0)], T)
    taps = [math.exp(-((t - tp) / 0.07) ** 2) for tp in (0.70, 1.00)]
    d_st, yaw_st, press = nina_staple(t)
    nod = math.exp(-((t - 2.95) / 0.16) ** 2)
    work_body(rg, t, T, lean=5 * work + 2 * press, twist=4 * work, head=(10.0, 0.0, 6.0))
    protract(rg, NINA, work)
    work_hold(NINA, rg, STACK_C, STACK_AT, (8, 0, 0), work,
              d_extra=(0.004 * sum(taps), 0, -0.004 * press), r_extra=(0, 0, 3 * sum(taps)))
    # mano destra: pareggia (0,45-1,25), spillatrice (1,40-2,75)
    tap_w = win(t, 0.40, 0.58) * (1 - win(t, 1.15, 1.32))
    grip_w = win(t, 1.32, 1.50) * (1 - win(t, 2.75, 3.00))
    lift_tap = 0.006 + 0.020 * (1 - max(taps)) + 0.05 * (1 - tap_w)

    def tap_pose():
        touch_surface(rg, "R", "L", STACK_C + Vector((-0.077, -0.010, 0.010)), (-1, 0, 0), lift_tap, lateral=0.10, forward=0.35)

    def grip_pose():
        F = prop_frame(rg, "L") @ Matrix.Translation(STAPLER_C + d_st) @ Matrix.Rotation(math.radians(yaw_st), 4, "Z")
        if grip_w < 1.0:
            F = Matrix.Translation(Vector((-0.15 * (1 - grip_w), -0.02 * (1 - grip_w), 0.12 * (1 - grip_w)))) @ F    # arriva dall'alto, da destra
        NINA_GRIP.drive(rg, F)
    if t < 1.31:
        blend_arm(rg, "R", lambda: relaxed(rg, "R", S(t, T, -0.2, 1.5)), tap_pose, tap_w)
    else:
        blend_arm(rg, "R", lambda: relaxed(rg, "R", S(t, T, -0.2, 1.5)), grip_pose, grip_w)
    return dict(focused=0.85 * work * (1 - nod), happy=0.25 + 0.6 * nod + 0.2 * press, surprised=0.15 * press,
                blink=blink_curve(t, [1.3], T))


NINA = Hero3("L", show=((0.10, -0.02, 0.22), (14, 0, -22)), working=nina_working, T_work=NINA_T, piv=(0.0, -0.02, 0.08),
             extras=nina_extras)
# ===================================================================================================== BRUNO
BRUNO_T = 3.6
BOX_C = Vector((0.0, 0.0, 0.060))              # centro della cassetta (sistema locale)
WBLOCK_C = Vector((0.056, 0.016, 0.087))       # wave3_props.WBLOCK_C
WBLOCK_SNAP = Vector((0.030, -0.010, 0.1365))  # wave3_props.WBLOCK_SNAP
BLOCK_AIM = Vector((-0.70, -0.12, -0.70)).normalized()
BRUNO_GRIP = Grip("L", "wblock", WBLOCK_C, Vector((0.010, 0, 0.019)) - BLOCK_AIM * 0.082, BLOCK_AIM, (0, 0, 1),
                  (0.9, 0.35, -0.40))
BOX_WRIST = Vector((-0.065, -0.225, 0.450))   # polso destro mentre lavora: cassetta davanti al petto (spazio del busto)


def bruno_block(t):
    """Blocco: avanzamento verso l'incastro (0 = nella cassetta, 1 = incastrato sul verde) con un arco in alto."""
    k = win(t, 0.75, 1.55) * (1 - win(t, 2.55, 3.10))
    d = (WBLOCK_SNAP - WBLOCK_C) * k + Vector((0, 0, 0.035 * math.sin(math.pi * k)))
    return d, 90.0 * k, k


def bruno_grip_w(t):
    return win(t, 0.45, 0.70) * (1 - win(t, 1.70, 1.95)) + win(t, 2.30, 2.50) * (1 - win(t, 3.15, 3.40))


def bruno_extras(rg, clip, t):
    if clip == "working":
        if (0.70 <= t <= 1.70) or (2.50 <= t <= 3.15):
            BRUNO_GRIP.attach(rg, "R")
        else:
            d, yaw, k = bruno_block(t)
            if k > 0.999:
                F = Matrix.Translation(WBLOCK_C + d) @ Matrix.Rotation(math.radians(yaw), 4, "Z")
                F_rest = Matrix.Translation(WBLOCK_C)
                M = to_rest(rg, "R")
                rg.bones["wblock"].matrix = frame_of(rg, "prop_R") @ M @ F @ F_rest.inverted() @ M.inverted() @ rg.rest4["wblock"]
                rg.update()
        set_scale(rg, "wlink", win(t, 1.80, 1.98) * (1 - win(t, 2.15, 2.30)))
    else:
        set_scale(rg, "wlink", 0.0)


def bruno_working(rg, t, T=BRUNO_T):
    """Costruisce il workflow: porta la cassetta davanti al petto, prende il blocco crema, lo alza girandolo e lo
    incastra sopra il blocco verde (clic: si accende il collegamento di luce col blocco blu), annuisce soddisfatto,
    poi lo riprende e lo rimette al suo posto per il prossimo giro."""
    begin(rg)
    work = P(t, [(0.0, 0.0), (0.35, 1.0), (3.25, 1.0), (3.55, 0.0), (T, 0.0)], T)
    snap = math.exp(-((t - 1.58) / 0.07) ** 2)
    nod = math.exp(-((t - 2.05) / 0.16) ** 2)
    d_b, yaw_b, k = bruno_block(t)
    work_body(rg, t, T, lean=3 * work + 2 * nod, twist=-5 * work, head=(5.0, 0.0, -7.0))
    protract(rg, BRUNO, work)
    work_wrist(BRUNO, rg, BOX_WRIST, (0, 0, -12), work, d_extra=(0, 0, -0.004 * snap))
    gw = bruno_grip_w(t)

    def grip_pose():
        F = prop_frame(rg, "R") @ Matrix.Translation(WBLOCK_C + d_b) @ Matrix.Rotation(math.radians(yaw_b), 4, "Z")
        if gw < 1.0:
            F = Matrix.Translation(Vector((0.09 * (1 - gw), -0.04 * (1 - gw), 0.14 * (1 - gw)))) @ F
        BRUNO_GRIP.drive(rg, F)
    blend_arm(rg, "L", lambda: relaxed(rg, "L", S(t, T, -0.2, 1.5)), grip_pose, gw)
    return dict(focused=0.85 * work * (1 - nod), happy=0.3 + 0.6 * nod + 0.3 * snap, surprised=0.2 * snap,
                blink=blink_curve(t, [2.6], T), look_R=0.3 * work)


BRUNO = Hero3("R", show=((-0.07, 0.0, 0.18), (10, 0, 16)), working=bruno_working, T_work=BRUNO_T, piv=(0.0, -0.02, 0.08),
              extras=bruno_extras, scaled=("wlink",))
# ===================================================================================================== ZENO
ZENO_T = 3.6
BATON_AX = Vector((-0.45, -0.20, 1.0)).normalized()     # asse della bacchetta (portrait_props.build_baton)
BATON_TIP = -BATON_AX * 0.040 + BATON_AX * 0.250
ZENO_BEATS = (0.55, 0.95, 1.35, 1.75, 2.15)              # la punta tocca i nodi 1..5 (un battito ciascuno)


def baton_tip(rg):
    return item_world(rg, "prop_R", BATON_TIP)


def zeno_net_scale(t):
    return min(pop(t, 0.10, 0.34), 1.0 - win(t, 2.95, 3.30)) if t < 2.95 else 1.0 - win(t, 2.95, 3.30)


def zeno_extras(rg, clip, t):
    if clip == "working":
        set_scale(rg, "net", zeno_net_scale(t))
        chord = math.exp(-((t - 2.55) / 0.14) ** 2)
        for i, tb in enumerate(ZENO_BEATS):
            set_scale(rg, f"node_{i + 1}", 1.0 + 0.55 * math.exp(-((t - tb) / 0.09) ** 2) + 0.35 * chord)
    else:
        set_scale(rg, "net", 0.0)
        for i in range(5):
            set_scale(rg, f"node_{i + 1}", 1.0)


def zeno_target(rg, t):
    """Punta della bacchetta: da un nodo all'altro con un arco morbido (gesto da direttore), 3 cm davanti al nodo."""
    nodes = [Vector(p) for p in rg.arm["zeno_net"]]
    off = Vector((0.0, 0.030, 0.012))                      # verso di lui, appena sopra: non entra nel nodo
    pts = [nodes[i] + off for i in range(5)]
    if t <= ZENO_BEATS[0]:
        return pts[0], 0.0
    for i in range(4):
        a, b = ZENO_BEATS[i], ZENO_BEATS[i + 1]
        if t <= b:
            k = ease((t - a) / (b - a))
            return pts[i] + (pts[i + 1] - pts[i]) * k + Vector((0, 0.02, 0.05)) * math.sin(math.pi * k), 0.0
    # dopo l'ultimo nodo: la bacchetta sale per l'accordo finale
    k = win(t, 2.15, 2.50)
    return pts[4] + Vector((-0.04, 0.02, 0.07)) * k, k


def zeno_working(rg, t, T=ZENO_T):
    """Dirige l'orchestra dei nodi: davanti a lui si accende una rete di cinque nodi di luce, la punta della bacchetta
    li tocca uno dopo l'altro a tempo (ognuno pulsa), poi alza la bacchetta per l'accordo finale e la mano sinistra
    sale aperta a chiedere il crescendo: tutta la rete pulsa insieme e si spegne. Gesti morbidi da maestro: niente
    dita puntate o braccia conserte."""
    begin(rg)
    cond = P(t, [(0.0, 0.0), (0.40, 1.0), (2.95, 1.0), (3.35, 0.0), (T, 0.0)], T)
    beat = sum(math.exp(-((t - tb) / 0.08) ** 2) for tb in ZENO_BEATS)
    cresc = P(t, [(0.0, 0.0), (2.10, 0.0), (2.45, 1.0), (2.80, 1.0), (3.15, 0.0), (T, 0.0)], T)
    work_body(rg, t, T, lean=2 * cond - 3 * cresc + 1.5 * beat, twist=-8 * cond,
              hd_fn=lambda tt: (2.0 * P(tt, [(0.0, 0.0), (0.40, 1.0), (2.95, 1.0), (3.35, 0.0), (T, 0.0)], T)
                                - 5.0 * P(tt, [(0.0, 0.0), (2.10, 0.0), (2.45, 1.0), (2.80, 1.0), (3.15, 0.0), (T, 0.0)], T)
                                + 2.0 * sum(math.exp(-((tt - tb) / 0.08) ** 2) for tb in ZENO_BEATS),
                                0.0, -10.0 * P(tt, [(0.0, 0.0), (0.40, 1.0), (2.95, 1.0), (3.35, 0.0), (T, 0.0)], T)))
    rg.rot("R_clavicle", 0, 0, 6 * cond)
    rg.update()
    tgt, up = zeno_target(rg, t)

    def conduct():
        reach_tool(rg, "R", baton_tip, tgt, W.POLE_DRAW_R, Vector((-0.55, 0.65, -0.35 + 0.3 * up)))
    blend_arm(rg, "R", lambda: ZENO.hold(rg), conduct, cond)

    def crescendo():
        hips = frame_of(rg, "hips")
        hand_pose(rg, "L", hips @ Vector((0.250, -0.175, 0.585)), hips.to_3x3() @ Vector((0.35, -0.45, 0.82)), roll=-75,
                  pole=(0.9, 0.2, -0.5))
    blend_arm(rg, "L", lambda: relaxed(rg, "L", S(t, T, -0.2, 1.5)), crescendo, cresc)
    return dict(focused=0.8 * cond * (1 - cresc), happy=0.2 + 0.7 * cresc, look_R=0.35 * cond * (1 - cresc),
                blink=blink_curve(t, [1.15], T))


ZENO = Hero3("R", show=((-0.02, 0.0, 0.08), (0, 0, 0)), working=zeno_working, T_work=ZENO_T, piv=(0.0, 0.0, 0.10),
             extras=zeno_extras, scaled=("net", "node_1", "node_2", "node_3", "node_4", "node_5"))


SETS = {f"hero_{n}": make_set(h) for n, h in (("pia", PIA), ("eco", ECO), ("dario", DARIO), ("nina", NINA),
                                               ("bruno", BRUNO), ("zeno", ZENO), ("bit", BIT))}
