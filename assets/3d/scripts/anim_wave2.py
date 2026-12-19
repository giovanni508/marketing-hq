"""Clip degli eroi della seconda ondata (Teo, Iris, Sole, Gus, Rio, Lin, Ada, Vera): stessi 6 nomi e stesse regole di
animations.py / anim_hero.py / anim_cast.py (Catmull-Rom, follow-through dei capelli, IK a 2 ossa, piedi piantati,
loop puliti, `celebrate` una volta che finisce in posa da eroe col pugno sul fianco).

L'oggetto di ruolo e' quello del ritratto, su un osso FISSO figlio della mano (`prop_L` / `prop_R`): segue sempre la
mano. Il braccio che lo porta parte dalla posa del ritratto (portrait_props.POSES, la stessa dell'avatar approvato):
`hold` rimette la mano in quella posa rispetto al busto (spine_02), con uno spostamento e una rotazione attorno al
centro dell'oggetto, e risolve l'IK del braccio con il gomito dove stava nel ritratto. L'altra mano lavora
sull'oggetto con la punta del guanto (`touch`: reach_tool con l'effettore sulla punta reale della mesh del guanto),
fermandosi a qualche millimetro dalla superficie (niente compenetrazioni nel controllo delle clip).

Recitazione nel rispetto degli elenchi `avoid` dei ritratti: niente pose ispirate ai supereroi omonimi (atterraggi
accovacciati con la mano a terra, braccia incrociate a X, entrambe le mani sui fianchi, gesti della mano a dita
piegate, cerchi tracciati in aria, pugni che schiacciano a terra, scudi alzati davanti al corpo). La posa da eroe e'
sempre la stessa grammatica della squadra: salto, atterraggio in piedi a gambe larghe, pugno libero sul fianco,
oggetto di ruolo mostrato in alto."""
import math
import bpy
from mathutils import Vector, Matrix, Euler
import animations as A
from animations import S, blink_curve, secondary, plant_feet, item_world, reach_tool, arm_quats, set_arm_quats, \
    aim_arm, tri_vec, tri3
from anim_hero import stance, right_relaxed
from anim_cast import fist_on_hip, jump_curve, jump_feet, talk_mouth, P, win, hand_pose
from shared.rig import arm_points

POLE_DRAW_R = (-1.0, 0.45, -0.10)     # mano destra che lavora davanti: gomito aperto di lato
POLE_DRAW_L = (1.0, 0.45, -0.10)


def sgn(side):
    return 1.0 if side == "L" else -1.0


def other(side):
    return "R" if side == "L" else "L"


def mirror_rot(r, side):
    """Rotazioni (rx, ry, rz) scritte per il braccio destro -> stesso gesto sul lato `side`."""
    return r if side == "R" else (r[0], -r[1], -r[2])


def mirror_vec(v, side):
    """Direzioni scritte per il lato destro (x < 0) -> lato `side`."""
    return v if side == "R" else (-v[0], v[1], v[2])


# ------------------------------------------------------------------ riferimenti del ritratto
_REF = {}
_TIP = {}


def ref(rg):
    """Per ogni mano: matrice nella posa del ritratto (spazio armatura, corpo a riposo) e direzione del gomito."""
    key = rg.arm.name
    if key not in _REF:
        import anim_sets
        import portrait_props
        pose = portrait_props.pose_of(anim_sets.CFG)
        rg.reset()
        for b, r in pose.items():
            rg.rot(b, *r)
        rg.update()
        d = {}
        for side in "LR":
            H = rg.bones[f"{side}_hand"].matrix.copy()
            Sh = rg.bones[f"{side}_arm_upper"].head.copy()
            E = rg.bones[f"{side}_arm_lower"].head.copy()
            ax = (H.translation - Sh).normalized()
            pole = (E - Sh) - ax * (E - Sh).dot(ax)
            d[side] = (H, pole.normalized(), {b: r for b, r in pose.items() if b.startswith(side + "_")})
        rg.reset()
        rg.update()
        _REF[key] = d
    return _REF[key]


def begin(rg):
    ref(rg)
    rg.reset()


def posed(rg, bone, p_rest):
    return rg.bones[bone].matrix @ rg.rest4[bone].inverted() @ Vector(p_rest)


def tip_rest(rg, side):
    """Punta del guanto (vertice piu' lontano dal polso lungo l'asse della mano, posa di riposo)."""
    key = (rg.arm.name, side)
    if key not in _TIP:
        S_, E_, W_, T_, d = arm_points(side)
        ob = bpy.data.objects.get(f"{side}_hand")
        L = max((Vector(v.co) - W_).dot(d) for v in ob.data.vertices) if ob else 0.09
        _TIP[key] = W_ + d * L
    return _TIP[key]


def fingertip(rg, side):
    return posed(rg, f"{side}_hand", tip_rest(rg, side))


def frame_of(rg, bone):
    return rg.bones[bone].matrix @ rg.rest4[bone].inverted()


# ------------------------------------------------------------------ bracci
def hold(rg, side, d=(0, 0, 0), r=(0, 0, 0), piv=(0.0, -0.02, 0.12), follow="spine_02", pole=None):
    """Mano `side` nella posa del ritratto rispetto al busto, spostata di `d` e ruotata di `r` (gradi, assi
    dell'armatura) attorno al centro dell'oggetto (mano + `piv`)."""
    H0, pole0, _ = ref(rg)[side]
    c = H0.translation + Vector(piv)
    Rr = Euler(tuple(math.radians(a) for a in r), "XYZ").to_matrix().to_4x4()
    Hd = Matrix.Translation(Vector(d) + c) @ Rr @ Matrix.Translation(-c) @ H0
    rg.update()
    F = frame_of(rg, follow)
    Hw = F @ Hd
    pw = F.to_3x3() @ (Vector(pole) if pole is not None else pole0)
    S_, E_, W_, T_, dd = arm_points(side)
    rg.ik2(f"{side}_arm_upper", f"{side}_arm_lower", Hw.translation, pw, (E_ - S_).length, (W_ - E_).length)
    rg.orient(f"{side}_hand", Hw.to_3x3().normalized())
    rg.update()


def fk_portrait(rg, side, sw=0.0):
    """Braccio `side` nella posa FK del ritratto (es. il pennello alzato di Iris), con un'oscillazione della spalla
    (gomito e polso restano quelli del ritratto: l'attrezzo non cambia presa rispetto all'avambraccio)."""
    for b, (rx, ry, rz) in ref(rg)[side][2].items():
        rg.rot(b, rx + (sw if "upper" in b else 0.0), ry, rz)
    rg.update()


def portrait_pt(rg, side, p_local):
    """Posizione (spazio armatura, corpo a riposo) di un punto dell'oggetto nella posa del ritratto."""
    H0 = ref(rg)[side][0]
    to_rest = Matrix([rg.arm[f"prop_{side}_to_rest"][i * 4:(i + 1) * 4] for i in range(4)])
    return H0 @ rg.rest4[f"{side}_hand"].inverted() @ to_rest @ Vector(p_local)


def work_hold(h, rg, p_local, target, r, w, d_extra=(0, 0, 0), r_extra=(0, 0, 0)):
    """Oggetto dalla posa di riposo (w = 0) alla posa di lavoro (w = 1): il punto `p_local` dell'oggetto va su
    `target` (spazio del busto) ruotando di `r` attorno a se stesso."""
    c = portrait_pt(rg, h.side, p_local)
    dw = Vector(target) - c
    d = h.idle_d * (1 - w) + dw * w + Vector(d_extra)
    rr = h.idle_r * (1 - w) + Vector(r) * w + Vector(r_extra)
    hold(rg, h.side, tuple(d), tuple(rr), piv=tuple(c - ref(rg)[h.side][0].translation))


LAST = {}


def touch_surface(rg, hand, prop_side, p_local, n_local, lift, lateral=0.40, forward=0.0):
    """Punta del guanto `hand` sul punto `p_local` dell'oggetto (davanti di `lift` lungo la normale `n_local`); il
    polso arriva lungo la normale, spostato di lato verso la propria spalla (`lateral`)."""
    p, n = Vector(p_local), Vector(n_local).normalized()
    tgt = item_world(rg, f"prop_{prop_side}", p + n * lift)
    nw = (item_world(rg, f"prop_{prop_side}", p + n * 0.01) - item_world(rg, f"prop_{prop_side}", p)).normalized()
    app = nw + Vector((-lateral if hand == "R" else lateral, -forward, 0.0))
    touch(rg, hand, tgt, app)
    LAST["err"] = (fingertip(rg, hand) - tgt).length
    LAST["tgt"] = tgt


def work_wrist(h, rg, wrist, r, w, d_extra=(0, 0, 0), r_extra=(0, 0, 0)):
    """Come work_hold, ma si sceglie dove va il POLSO (sempre raggiungibile dal braccio corto del chibi); l'oggetto
    ruota di `r` attorno al polso."""
    H0 = ref(rg)[h.side][0]
    d = h.idle_d * (1 - w) + (Vector(wrist) - H0.translation) * w + Vector(d_extra)
    rr = h.idle_r * (1 - w) + Vector(r) * w + Vector(r_extra)
    hold(rg, h.side, tuple(d), tuple(rr), piv=(0, 0, 0))


def protract(rg, h, w):
    """Spalle in avanti (come Nilo che scrive): i bracci corti del chibi arrivano davanti al petto."""
    g = sgn(h.side)
    rg.rot(f"{h.side}_clavicle", 0, 0, -16 * g * w)
    rg.rot(f"{h.free}_clavicle", 0, 0, 22 * g * w)
    rg.update()


def relaxed(rg, side, sw=0.0):
    if side == "R":
        right_relaxed(rg, sw)
    else:
        rg.rot("L_arm_upper", -10 + sw, 12, 4)
        rg.rot("L_arm_lower", -20 + sw * 0.6, 0, 0)
        rg.rot("L_hand", -6, 0, 0)
    rg.update()


def touch(rg, side, target, approach, pole=None):
    """Punta del guanto su `target` (gia' staccato dalla superficie), polso che arriva da `approach`."""
    pole = pole or (POLE_DRAW_L if side == "L" else POLE_DRAW_R)
    reach_tool(rg, side, lambda r: fingertip(r, side), target, pole, approach)


def blend_arm(rg, side, pose_a, pose_b, w):
    """Esegue due pose del braccio (funzioni) e le miscela (slerp delle tre ossa) con peso w."""
    pose_a()
    rg.update()
    qa = arm_quats(rg, side)
    if w <= 1e-4:
        return
    pose_b()
    rg.update()
    qb = arm_quats(rg, side)
    set_arm_quats(rg, qa, qb, w)


def panel_pt(rg, side, panel, u, v, lift=0.0):
    """Punto (u, v in [-0.5, 0.5]) sul pannello olografico del ritratto (portrait_props.holo_panel), davanti di `lift`."""
    w, h, z, tilt, cy = panel
    t = math.radians(tilt)
    up = Vector((0, math.sin(t), math.cos(t)))
    n = Vector((0, -math.cos(t), math.sin(t)))
    c = Vector((0, cy, z + h / 2 * math.cos(t)))
    return item_world(rg, f"prop_{side}", c + Vector((u * w, 0, 0)) + up * (v * h) + n * lift)


def panel_local(panel, u, v):
    """Punto e normale (sistema locale dell'oggetto) del pannello olografico del ritratto."""
    w, h, z, tilt, cy = panel
    t = math.radians(tilt)
    up = Vector((0, math.sin(t), math.cos(t)))
    c = Vector((0, cy, z + h / 2 * math.cos(t)))
    return c + Vector((u * w, 0, 0)) + up * (v * h), Vector((0, -math.cos(t), math.sin(t)))


def look_keys(T):
    return [(0, 0), (1.5, 0), (1.9, 1), (2.5, 1), (2.9, 0), (T, 0)]


# ------------------------------------------------------------------ clip comuni (parametrizzate dal personaggio)
class Hero:
    """side: mano dell'oggetto; free: l'altra; free_fk: il braccio libero ha anch'esso una posa del ritratto (Iris);
    show: (d, r) dell'oggetto mostrato nella posa finale di celebrate; working: funzione della clip di lavoro."""
    def __init__(self, side, show, working, T_work=3.2, free_fk=False, free_final="hip", piv=(0.0, -0.02, 0.12),
                 idle_d=(0, 0, 0), idle_r=(0, 0, 0), raise_keys=None, shake=13.0, talk_prop=False, oops=True,
                 lock=(), hair_damp=1.0, free_jump=True, jolt_clav=12.0):
        self.side, self.free = side, other(side)
        self.show, self.working, self.T_work = show, working, T_work
        self.free_fk, self.free_final, self.piv = free_fk, free_final, piv
        self.idle_d, self.idle_r = Vector(idle_d), Vector(idle_r)
        self.raise_keys = raise_keys
        self.shake, self.talk_prop, self.oops = shake, talk_prop, oops
        self.lock, self.hair_damp, self.free_jump = lock, hair_damp, free_jump
        self.lock_w = 0.6
        self.jolt_clav = jolt_clav
        self.tool_tip = None
        self.err_yaw = 9.0

    def hold(self, rg, d=(0, 0, 0), r=(0, 0, 0), **kw):
        hold(rg, self.side, tuple(self.idle_d + Vector(d)), tuple(self.idle_r + Vector(r)), piv=self.piv, **kw)

    def free_rest(self, rg, sw=0.0):
        if self.free_fk:
            fk_portrait(rg, self.free, sw)
        else:
            relaxed(rg, self.free, sw)


def make_idle(h):
    def idle(rg, t, T=3.2):
        """Respiro fiero, piedi larghi, oggetto di ruolo tenuto come nel ritratto; ogni tanto ci butta un occhio."""
        begin(rg)
        g = sgn(h.side)
        look = P(t, look_keys(T), T)
        sp = stance(rg, dz=S(t, T, 0.0, 0.0035))
        rg.rot("hips", 0, S(t, T, 0.25, 1.0), S(t, T, 0.0, 1.5))
        rg.rot("spine_01", -2.5 + S(t, T, -0.1, 1.0) + 1.5 * look, 0, -S(t, T, 0.0, 1.0))
        rg.rot("spine_02", -3.0 + S(t, T, -0.2, 1.4) + 2.0 * look, 0, -S(t, T, 0.0, 0.8) + 3 * g * look)
        hd = lambda tt: (-3.0 + S(tt, T, -0.3, 1.8) + 9 * P(tt, look_keys(T), T), S(tt, T, 0.1, 2.0),
                         -3.0 * g + S(tt, T, 0.0, 3.0) + 10 * g * P(tt, look_keys(T), T))
        rg.rot("neck", S(t, T, -0.3, 0.8), 0, 0)
        rg.rot("head", *hd(t))
        rg.rot("L_clavicle", 0, 0, S(t, T, 0.0, 1.0))
        rg.rot("R_clavicle", 0, 0, -S(t, T, 0.0, 1.0))
        secondary(rg, t, hd, T)
        plant_feet(rg, spread=(sp, sp))
        h.free_rest(rg, S(t, T, -0.2, 1.5))
        h.hold(rg, d=(0, S(t, T, 0.0, 0.004), S(t, T, -0.2, 0.005) + 0.012 * look), r=(-6 * look, 0, 0))
        out = dict(blink=blink_curve(t, [0.9], T), happy=0.2 * (1 - look), focused=0.25 * look)
        out["look_L" if h.side == "L" else "look_R"] = 0.35 * look
        return out
    return idle


TALK_UP = [(0.0, (-30, -12, -10)), (0.6, (-55, -6, -26)), (1.2, (-62, -2, -36)), (1.8, (-48, -10, -20))]
TALK_LO = [(0.0, (-46, 0, 0)), (0.6, (-76, 0, 4)), (1.2, (-60, 0, 10)), (1.8, (-70, 0, 0))]


def make_talking(h):
    def talking(rg, t, T=2.4):
        """Racconta: la mano libera disegna un arco e indica lo spettatore, l'oggetto resta mostrato."""
        begin(rg)
        f = h.free
        sp = stance(rg)
        bounce = abs(S(t, T / 4, 0.0, 1.0))
        rg.loc("hips", (0, 0, -0.010 + 0.003 * bounce))
        rg.rot("hips", 0, 0, S(t, T, 0.0, 2.0))
        rg.rot("spine_01", -1.5 + S(t, T / 2, 0.0, 1.2), 0, -S(t, T, 0.0, 2.0))
        rg.rot("spine_02", -2.0 + S(t, T / 2, 0.1, 1.5), 0, -S(t, T, 0.0, 2.5))
        hd = lambda tt: (S(tt, T / 2, -0.15, 4.0) - 1, S(tt, T, 0.0, 4.0), S(tt, T, 0.1, 6.0) - 3 * sgn(h.side))
        rg.rot("head", *hd(t))
        rg.rot("neck", S(t, T / 2, -0.2, 1.5), 0, 0)
        secondary(rg, t, hd, T)
        plant_feet(rg, spread=(sp, sp))
        if h.free_fk:
            fk_portrait(rg, f, 8 * S(t, T, 0.0, 1.0))
        elif h.talk_prop:
            h.free_rest(rg, S(t, T, -0.2, 1.5))
        else:
            k = 1.0 if not h.raise_keys else 0.85
            up = tri3(t, [(a, tuple(x * k for x in mirror_rot(v, f))) for a, v in TALK_UP] + [(T, mirror_rot(TALK_UP[0][1], f))], T)
            lo = tri3(t, [(a, mirror_rot(v, f)) for a, v in TALK_LO] + [(T, mirror_rot(TALK_LO[0][1], f))], T)
            rg.rot3(f"{f}_arm_upper", up)
            rg.rot3(f"{f}_arm_lower", lo)
            rg.rot(f"{f}_hand", *mirror_rot((P(t, [(0, -10), (1.2, -30), (T, -10)], T), 0, S(t, T, 0.0, 12.0, 2)), f))
        rg.update()
        if h.talk_prop:
            # gesto con l'oggetto: lo porge allo spettatore e lo riporta (la mano libera resta lontana dai capelli)
            off = P(t, [(0.0, 0.0), (0.6, 1.0), (1.2, 0.6), (1.8, 1.0), (T, 0.0)], T)
            h.hold(rg, d=(-0.02 * sgn(h.side) * off, -0.05 * off, 0.03 * off), r=(12 * off, 0, 10 * sgn(h.side) * off))
        else:
            h.hold(rg, d=(0, S(t, T / 2, 0.0, 0.004), S(t, T, 0.0, 0.006)), r=(S(t, T, 0.0, 3.0), 0, 0))
        return dict(**talk_mouth(t, T, 8, 6), happy=0.3, blink=blink_curve(t, [1.3], T))
    return talking


def make_waiting(h):
    def waiting(rg, t, T=4.0):
        """Guarda l'oggetto battendo il piede, poi gli occhi vanno alla camera e la testa segue: 'tocca a te'."""
        begin(rg)
        g = sgn(h.side)
        look = P(t, [(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)], T)
        eyes = P(t, [(0.0, 0.0), (1.40, 0.0), (1.62, 1.0), (3.20, 1.0), (3.55, 0.0), (T, 0.0)], T)
        sp = stance(rg, dz=0.0025 * S(t, T, 0.0, 1.0))
        rg.rot("hips", 0, 0, 6 * g * (1 - look) + S(t, T, 0.0, 1.0))
        rg.rot("spine_01", 2 * (1 - look) - 1.5 * look, 0, 2 * g * (1 - look))
        rg.rot("spine_02", S(t, T, 0.0, 1.0) + 3 * (1 - look) - 2 * look, 0, 4 * g * (1 - look))

        def hd(tt):
            lk = P(tt, [(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)], T)
            return (9 * (1 - lk) - 4 * lk + S(tt, T / 2, 0.0, 1.0), -3 * g * (1 - lk) + 6 * g * lk, 12 * g * (1 - lk) - 2 * g * lk)
        rg.rot("neck", 3 * (1 - look), 0, 0)
        rg.rot("head", *hd(t))
        secondary(rg, t, hd, T)
        busy = 1.0 - look
        ft = max(0.0, math.sin(2 * math.pi * 4 * t / T)) ** 1.5 * busy
        lifts = (0.012 * ft, 0.0) if h.free == "L" else (0.0, 0.012 * ft)
        toes = (18 * ft, 0.0) if h.free == "L" else (0.0, 18 * ft)
        plant_feet(rg, lift=lifts, toe=toes, spread=(sp, sp))
        h.free_rest(rg, 2 * S(t, T / 2, 0.0, 1.0))
        h.hold(rg, d=(0, -0.012 * busy, 0.004 * busy + S(t, T, 0.0, 0.003)), r=(-8 * busy, 0, 0))
        out = dict(focused=0.30 * busy, happy=0.45 * look, surprised=0.25 * max(0.0, eyes - look) * 2.0,
                   look_up=0.85 * eyes * (1 - look * 0.9), blink=blink_curve(t, [0.8, 2.75], T), viseme_closed=0.5 * busy)
        out["look_R" if h.side == "L" else "look_L"] = 0.95 * eyes * (1 - look * 0.85)
        return out
    return waiting


CEL_ARM = [(0.0, (-0.38, 0.04, -0.92)), (0.30, (-0.40, 0.42, -0.81)), (0.52, (-0.62, -0.12, 0.78)), (0.8, (-0.60, -0.08, 0.80)),
           (1.06, (-0.64, -0.26, -0.72))]
CEL_FORE = [(0.0, (-0.34, -0.22, -0.91)), (0.30, (-0.30, 0.36, -0.82)), (0.52, (-0.60, -0.18, 0.78)), (0.8, (-0.58, -0.12, 0.81)),
            (1.06, (-0.58, -0.40, -0.70))]
RAISE_ARM = [(0.0, (-0.45, -0.10, -0.89)), (0.30, (-0.55, 0.35, -0.76)), (0.52, (-0.85, -0.15, 0.50)), (0.8, (-0.84, -0.10, 0.53)),
             (1.06, (-0.86, -0.20, 0.47)), (1.4, (-0.88, -0.25, 0.40))]
RAISE_FORE = [(0.0, (-0.40, -0.25, -0.88)), (0.30, (-0.45, 0.36, -0.82)), (0.52, (-0.70, -0.20, 0.68)), (0.8, (-0.68, -0.15, 0.72)),
              (1.06, (-0.66, -0.30, 0.69)), (1.4, (-0.62, -0.40, 0.67))]


def make_celebrate(h):
    def celebrate(rg, t, T=2.4):
        """Posa da eroe: si carica, salta col pugno al cielo, atterra in piedi a gambe larghe con il pugno libero sul
        fianco e l'oggetto di ruolo mostrato in alto accanto alla testa."""
        begin(rg)
        f, g = h.free, sgn(h.side)
        dz = jump_curve(t, 0.9)
        rg.loc("hips", (0, 0, dz - 0.010))
        lean = P(t, [(0.0, 0), (0.28, 12), (0.5, -8), (0.8, -6), (1.06, 9), (1.32, -5), (1.8, -4), (T, -4)])
        rg.rot("hips", 0, 0, P(t, [(0, 0), (1.2, 0), (1.6, 5 * g), (T, 5 * g)]))
        rg.rot("spine_01", lean * 0.6, 0, P(t, [(0, 0), (1.4, 2 * g), (T, 2 * g)]))
        rg.rot("spine_02", lean * 0.7, 0, P(t, [(0, 0), (1.4, 3 * g), (T, 3 * g)]))
        hd = lambda tt: (P(tt, [(0, 0), (0.28, 9), (0.55, -9), (0.9, -7), (1.06, 6), (1.4, -4), (T, -4)]),
                         P(tt, [(0, 0), (0.8, 5 * g), (1.4, -3 * g), (T, -3 * g)]),
                         P(tt, [(0, 0), (0.7, -8 * g), (1.2, 4 * g), (1.6, 7 * g), (T, 7 * g)]))
        rg.rot("head", *hd(t))
        cl = P(t, [(0.0, 0), (0.55, 10), (1.06, 2), (1.4, 6), (T, 6)])
        rg.rot(f"{h.side}_clavicle", 0, 0, cl * g)
        rg.rot(f"{f}_clavicle", 0, 0, -P(t, [(0.0, 0), (0.55, 12), (1.06, 2), (1.4, 4), (T, 4)]) * g)
        secondary(rg, t, hd, None)
        jump_feet(rg, t)
        if not h.free_jump:
            # niente pugno al cielo (la treccia di Ada pende davanti alla spalla): dritto al pugno sul fianco
            h.free_rest(rg)
            fist_on_hip(rg, f, win(t, 0.45, 1.10))
        elif h.free_final == "hip":
            aim_arm(rg, f, tri_vec(t, [(a, mirror_vec(v, f)) for a, v in CEL_ARM] + [(T, mirror_vec(CEL_ARM[-1][1], f))]),
                    tri_vec(t, [(a, mirror_vec(v, f)) for a, v in CEL_FORE] + [(T, mirror_vec(CEL_FORE[-1][1], f))]))
            fist_on_hip(rg, f, win(t, 0.95, 1.30))
        else:
            # il braccio libero (con il suo attrezzo) resta alzato verso il cielo
            aim_arm(rg, f, tri_vec(t, [(a, mirror_vec(v, f)) for a, v in RAISE_ARM] + [(T, mirror_vec(RAISE_ARM[-1][1], f))]),
                    tri_vec(t, [(a, mirror_vec(v, f)) for a, v in RAISE_FORE] + [(T, mirror_vec(RAISE_FORE[-1][1], f))]))
            if h.tool_tip:
                # l'attrezzo alzato punta al cielo come una torcia (non penzola dal pugno)
                hb = f"{f}_hand"
                w0 = rg.bones[hb].head.copy()
                q = (h.tool_tip(rg) - w0).rotation_difference(Vector(mirror_vec((-0.25, -0.15, 1.0), f)))
                from mathutils import Quaternion
                q = Quaternion((1, 0, 0, 0)).slerp(q, win(t, 0.30, 0.60))
                rg.orient(hb, q.to_matrix() @ rg.bones[hb].matrix.to_3x3().normalized())
                rg.update()
        k = win(t, 0.30, 0.62)
        sd, sr = Vector(h.show[0]), Vector(h.show[1])
        wob = S(t, 0.5, 0.0, 3.0) * (1 if 0.6 < t < 1.3 else 0)
        h.hold(rg, d=tuple(sd * k), r=tuple(sr * k + Vector((0, 0, wob))))
        return dict(happy=P(t, [(0, 0), (0.25, 0.2), (0.5, 1.0), (1.2, 1.0), (1.5, 0.7), (T, 0.7)]),
                    viseme_A=P(t, [(0.45, 0), (0.6, 0.8), (0.9, 0.8), (1.1, 0), (T, 0.0)]),
                    focused=P(t, [(0, 0), (1.3, 0), (1.6, 0.2), (T, 0.2)]))
    return celebrate


def make_error(h):
    def error(rg, t, T=2.6):
        """Errore: sussulto (l'oggetto sobbalza), lo guarda preoccupato, mano libera aperta 'ops', scuote la testa,
        sospira e torna composto."""
        begin(rg)
        f, g = h.free, sgn(h.side)
        jolt = P(t, [(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (T, 0.0)], T)
        oops = P(t, [(0.0, 0.0), (0.85, 0.0), (1.10, 1.0), (1.85, 1.0), (2.15, 0.0), (T, 0.0)], T)
        sp = stance(rg)
        rg.loc("hips", (0, 0.004 * jolt, -0.016 + 0.010 * jolt))
        rg.rot("hips", -2 * jolt, 0, 0)
        slump = 1.0 - max(0.0, jolt)
        rg.rot("spine_01", 6 * slump - 8 * jolt, 0, 2 * g * oops)
        rg.rot("spine_02", 7 * slump - 8 * jolt, 0, 3 * g * oops)
        shake = lambda tt: h.shake * math.sin(2 * math.pi * 3.0 * (tt - 1.15)) * math.exp(-(tt - 1.15) * 2.4) if 1.15 < tt < 2.0 else 0.0

        def hd(tt):
            j = P(tt, [(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (T, 0.0)], T)
            o = P(tt, [(0.0, 0.0), (0.85, 0.0), (1.10, 1.0), (1.85, 1.0), (2.15, 0.0), (T, 0.0)], T)
            return (6 * (1 - max(0.0, j)) - 8 * j + 2 * o, 0, shake(tt) + h.err_yaw * g * (1 - o) * (1 - max(0.0, j)) + 3 * g * o)
        rg.rot("neck", 4 * slump - 4 * jolt, 0, 0)
        rg.rot("head", *hd(t))
        rg.rot("L_clavicle", 0, 0, h.jolt_clav * jolt - 4 * slump)
        rg.rot("R_clavicle", 0, 0, -h.jolt_clav * jolt + 4 * slump)
        secondary(rg, t, hd, T)
        plant_feet(rg, spread=(sp + 0.01 * jolt, sp + 0.01 * jolt))
        tr = 0.006 * math.sin(2 * math.pi * 11 * t) * max(0.0, jolt)
        h.hold(rg, d=(tr, 0.004 * jolt, 0.030 * jolt - 0.010 * slump), r=(14 * jolt, 0, 300 * tr))
        s = sgn(f)

        def oops_pose():
            hips = frame_of(rg, "hips")
            hand_pose(rg, f, hips @ Vector((s * 0.215, -0.150, 0.455)), hips.to_3x3() @ Vector((s * 0.30, -0.80, 0.52)),
                      roll=-s * 75, pole=(s * 0.9, 0.35, -0.45))
        blend_arm(rg, f, lambda: h.free_rest(rg), oops_pose, oops if (h.oops and not h.free_fk) else 0.0)
        return dict(surprised=max(0.0, jolt) * 0.95, worried=min(1.0, 0.75 + 0.25 * oops) * (1 - max(0.0, jolt) * 0.7),
                    viseme_O=0.35 * oops * (1 - win(t, 1.6, 1.9)), blink=blink_curve(t, [2.3], T))
    return error


def post(h, rg, clip="", t=0.0):
    """Ritocchi dopo la posa: ciocche smorzate (caschetto di Vera: non entrano nella guancia nei sussulti) e ossa
    dei capelli bloccate sul busto (treccia di Ada: pende come a riposo rispetto al petto, non segue la testa, cosi'
    resta fuori dalla traiettoria del braccio sinistro)."""
    from mathutils import Quaternion
    if h.hair_damp < 1.0:
        for b in ("hair_side_L", "hair_side_R", "hair_back"):
            pb = rg.bones[b]
            pb.rotation_quaternion = Quaternion((1, 0, 0, 0)).slerp(pb.rotation_quaternion, h.hair_damp)
    lw = h.lock_w(clip, t) if callable(h.lock_w) else h.lock_w
    if h.lock and lw > 1e-4:
        rg.update()
        F = frame_of(rg, "spine_02").to_3x3().normalized()
        for b in h.lock:
            q0 = rg.bones[b].rotation_quaternion.copy()
            rg.orient(b, F @ rg.rest[b])
            rg.bones[b].rotation_quaternion = q0.slerp(rg.bones[b].rotation_quaternion, lw)
    rg.update()


def make_set(h):
    def wrap(fn, name):
        def clip(rg, t):
            out = fn(rg, t)
            post(h, rg, name, t)
            return out
        return clip
    return A.ClipSet({
        "idle": (3.2, wrap(make_idle(h), "idle"), True, "hand"),
        "working": (h.T_work, wrap(h.working, "working"), True, "hand"),
        "talking": (2.4, wrap(make_talking(h), "talking"), True, "hand"),
        "waiting": (4.0, wrap(make_waiting(h), "waiting"), True, "hand"),
        "celebrate": (2.4, wrap(make_celebrate(h), "celebrate"), False, "hand"),
        "error": (2.6, wrap(make_error(h), "error"), True, "hand"),
    })


def work_body(rg, t, T, lean=4.0, twist=0.0, head=(6.0, 0.0, 0.0), spread=0.016, hd_fn=None):
    """Busto e testa della clip di lavoro (concentrato sull'oggetto)."""
    sp = stance(rg, dz=-0.004 + S(t, T, 0.0, 0.002), spread=spread)
    rg.rot("hips", 0, 0, S(t, T, 0.1, 1.0) + twist * 0.4)
    rg.rot("spine_01", lean * 0.5, 0, twist * 0.3 - S(t, T, 0.0, 1.0))
    rg.rot("spine_02", lean * 0.7, 0, twist * 0.3 + S(t, T, 0.2, 1.2))
    rg.rot("neck", 3, 0, 0)
    hd = hd_fn or (lambda tt: (head[0] + S(tt, T, 0.1, 1.2), head[1] + S(tt, T, 0.0, 1.2), head[2] + S(tt, T, 0.0, 2.0)))
    rg.rot("head", *hd(t))
    secondary(rg, t, hd, T)
    plant_feet(rg, spread=(sp, sp))
    return hd


# ===================================================================================================== TEO
TEO_RING = Vector((-0.096, -0.074, 0.100))   # fianco dell'anello obiettivo destro del binocolo (sistema locale)


def teo_working(rg, t, T=3.6):
    """Perlustra l'orizzonte: alza il binocolo di luce e spazza da sinistra a destra (busto, testa e occhi lo
    seguono), lo abbassa e mette a fuoco con due colpetti sull'anello dell'obiettivo, poi 'trovato!'."""
    begin(rg)
    scan = P(t, [(0.0, 0.0), (0.35, 1.0), (1.85, 1.0), (2.15, 0.0), (T, 0.0)], T)
    sweep = P(t, [(0.0, 0.0), (0.35, 0.0), (0.85, 1.0), (1.35, -1.0), (1.85, 0.0), (T, 0.0)], T)
    focus = P(t, [(0.0, 0.0), (1.90, 0.0), (2.15, 1.0), (2.75, 1.0), (3.05, 0.0), (T, 0.0)], T)
    found = math.exp(-((t - 2.85) / 0.22) ** 2)
    hd = work_body(rg, t, T, lean=2 + 2 * focus, twist=10 * sweep,
                   hd_fn=lambda tt: (4 - 4 * P(tt, [(0.0, 0.0), (0.35, 1.0), (1.85, 1.0), (2.15, 0.0), (T, 0.0)], T)
                                     + 5 * P(tt, [(0.0, 0.0), (1.90, 0.0), (2.15, 1.0), (2.75, 1.0), (3.05, 0.0), (T, 0.0)], T),
                                     0, 12 * P(tt, [(0.0, 0.0), (0.35, 0.0), (0.85, 1.0), (1.35, -1.0), (1.85, 0.0), (T, 0.0)], T)
                                     + 8 + 4 * math.exp(-((tt - 2.85) / 0.22) ** 2)))
    rg.rot("L_clavicle", 0, 0, 4 * scan)
    rg.rot("R_clavicle", 0, 0, 10 * focus)
    rg.update()
    TEO.hold(rg, d=(0.020 * scan + 0.010 * focus, -0.060 * scan - 0.060 * focus, 0.020 * scan - 0.085 * focus),
             r=(8 * scan, 0, 14 * sweep * scan))
    tap = max(0.0, math.sin(2 * math.pi * (t - 2.15) / 0.30)) ** 2 if 2.15 < t < 2.75 else 0.0

    def knob():
        tgt = item_world(rg, "prop_L", TEO_RING + Vector((-0.005 - 0.016 * (1 - tap), 0, 0)))
        touch(rg, "R", tgt, (-0.80, -0.45, -0.25))
    blend_arm(rg, "R", lambda: relaxed(rg, "R", S(t, T, -0.2, 1.5)), knob, focus)
    return dict(focused=0.9 * scan + 0.6 * focus, surprised=0.35 * found, happy=0.7 * found,
                look_L=0.6 * max(0.0, sweep) * scan, look_R=0.6 * max(0.0, -sweep) * scan, blink=blink_curve(t, [2.0], T))


TEO = Hero("L", show=((0.12, -0.03, 0.19), (10, 0, -20)), working=teo_working, T_work=3.6, piv=(0.0, -0.02, 0.16),
           idle_d=(0.035, -0.02, -0.07))


# posa di lavoro comune: oggetto davanti al petto sul lato della mano che lo regge, inclinato all'indietro, l'altra mano
# arriva da sopra e di lato (stessa geometria del blocco di Nilo che scrive)
WORK_L = Vector((0.085, -0.275, 0.515))      # oggetto nella mano sinistra
WORK_R = Vector((-0.085, -0.265, 0.500))     # oggetto nella mano destra
APP_R = (-0.80, -0.10, 0.45)                 # polso destro che lavora su un oggetto a sinistra
APP_L = (0.80, -0.10, 0.45)
APP_L_TOP = (0.55, -0.15, 0.82)              # polso sinistro sopra un piano orizzontale


# ===================================================================================================== IRIS
ENV_C = Vector((0.0, -0.0070, 0.090))       # centro della faccia anteriore della busta di luce (sistema locale)
IRIS_AT = Vector((0.060, -0.240, 0.540))     # dove va la busta mentre dipinge (spazio del busto)
SEAL = Vector((0.0, -0.0160, 0.092))


def brush_tip(rg):
    return item_world(rg, "prop_R", Vector(rg.arm["brush_tip_local"]))


def iris_stroke(t):
    """Percorso della punta sulla busta: due tratti a V (l'imbuto) sotto il sigillo, poi due tocchi sul sigillo.
    (u, v, sollevamento) in metri sulla faccia anteriore."""
    a, b, c = (-0.045, 0.000), (0.000, -0.034), (0.045, 0.000)
    if t < 0.55:
        k = win(t, 0.30, 0.55)
        return (a[0], a[1], 0.040 * (1 - k) + 0.006)
    if t < 1.05:
        k = (t - 0.55) / 0.50
        return (a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, 0.006)
    if t < 1.25:
        return (b[0], b[1], 0.006 + 0.030 * math.sin(math.pi * (t - 1.05) / 0.20))
    if t < 1.75:
        k = (t - 1.25) / 0.50
        return (b[0] + (c[0] - b[0]) * k, b[1] + (c[1] - b[1]) * k, 0.006)
    if t < 2.05:
        k = win(t, 1.75, 2.05)
        return (c[0] - c[0] * k, c[1] + 0.004 * k, 0.006 + 0.040 * math.sin(math.pi * k) + 0.024 * k)
    if t < 2.65:
        tap = max(0.0, math.sin(2 * math.pi * (t - 2.05) / 0.30)) ** 2
        return (0.0, 0.002, 0.014 + 0.014 * (1 - tap))
    return (0.0, 0.002, 0.024 + 0.040 * win(t, 2.65, 2.95))


def iris_working(rg, t, T=3.4):
    """Disegna l'imbuto sulla busta di luce con due pennellate dritte, timbra due volte il sigillo e rialza il
    pennello con un colpo di polso (tratti dritti, mai cerchi)."""
    begin(rg)
    paint = P(t, [(0.0, 0.0), (0.30, 1.0), (2.65, 1.0), (3.0, 0.0), (T, 0.0)], T)
    flick = math.exp(-((t - 2.85) / 0.15) ** 2)
    work_body(rg, t, T, lean=5 * paint, twist=4 * paint, head=(7.0, 0.0, 7.0))
    protract(rg, IRIS, paint)
    work_hold(IRIS, rg, ENV_C, IRIS_AT, (-15, 0, -35), paint)
    u, v, lift = iris_stroke(t)

    def paint_pose():
        if t >= 2.05:
            tgt = item_world(rg, "prop_L", SEAL + Vector((u, -lift, v - 0.002)))
        else:
            tgt = item_world(rg, "prop_L", ENV_C + Vector((u, -0.001 - lift, v)))
        nw = (item_world(rg, "prop_L", ENV_C + Vector((0, -0.01, 0))) - item_world(rg, "prop_L", ENV_C)).normalized()
        reach_tool(rg, "R", brush_tip, tgt, POLE_DRAW_R, nw + Vector((-0.35, 0, 0.15)))
    blend_arm(rg, "R", lambda: fk_portrait(rg, "R", 6 * flick), paint_pose, paint)
    return dict(focused=0.9 * paint, happy=0.25 + 0.5 * flick, blink=blink_curve(t, [3.1], T))


IRIS = Hero("L", show=((0.03, 0.0, 0.13), (8, 0, -12)), working=iris_working, T_work=3.4, free_fk=True,
            free_final="raise", piv=(0.0, -0.02, 0.10))
IRIS.tool_tip = brush_tip


# ===================================================================================================== SOLE
PHONE_SC = Vector((0.0, -0.0180, 0.226))   # centro dello schermo del telefono (davanti di 1 mm)


def sole_working(rg, t, T=3.4):
    """Gira un reel in stile vlog: alza il gimbal a braccio teso alla sua destra (lo schermo verso lo spettatore,
    l'obiettivo verso di lei), lo fa scorrere piano mentre il telefono resta stabile, parla alla camera del telefono
    gesticolando con la mano libera, poi lo riabbassa soddisfatta."""
    begin(rg)
    rec = P(t, [(0.0, 0.0), (0.40, 1.0), (2.85, 1.0), (3.25, 0.0), (T, 0.0)], T)
    pan = math.sin(2 * math.pi * (t - 0.4) / 2.45) if 0.4 < t < 2.85 else 0.0
    hd = work_body(rg, t, T, lean=-3 * rec, twist=-6 * rec,
                   hd_fn=lambda tt: (-2 * P(tt, [(0.0, 0.0), (0.40, 1.0), (2.85, 1.0), (3.25, 0.0), (T, 0.0)], T) + S(tt, T / 2, 0.1, 2.0),
                                     -6 * P(tt, [(0.0, 0.0), (0.40, 1.0), (2.85, 1.0), (3.25, 0.0), (T, 0.0)], T),
                                     -14 * P(tt, [(0.0, 0.0), (0.40, 1.0), (2.85, 1.0), (3.25, 0.0), (T, 0.0)], T) + S(tt, T / 2, 0.0, 2.5)))
    rg.rot("R_clavicle", 0, 0, 8 * rec)
    rg.update()
    # il gimbal tiene il telefono dritto: la mano scorre, l'orientamento resta (una lieve correzione di imbardata)
    work_wrist(SOLE, rg, Vector((-0.170 + 0.025 * pan, -0.200, 0.450 + 0.010 * pan)), (0, 0, 0), rec)
    f = "L"

    def gesture():
        up = tri3(t, [(a, mirror_rot(v, f)) for a, v in TALK_UP] + [(T, mirror_rot(TALK_UP[0][1], f))], T)
        lo = tri3(t, [(a, mirror_rot(v, f)) for a, v in TALK_LO] + [(T, mirror_rot(TALK_LO[0][1], f))], T)
        rg.rot3("L_arm_upper", up)
        rg.rot3("L_arm_lower", lo)
        rg.rot("L_hand", *mirror_rot((P(t, [(0, -10), (1.2, -30), (T, -10)], T), 0, S(t, T, 0.0, 12.0, 2)), f))
    blend_arm(rg, "L", lambda: relaxed(rg, "L", S(t, T, -0.2, 1.5)), gesture, rec)
    talk = talk_mouth(t, T, 10, 8)
    m = win(t, 0.5, 0.7) * (1 - win(t, 2.6, 2.8))
    return dict(happy=0.35 + 0.35 * rec, viseme_A=talk["viseme_A"] * m, viseme_O=talk["viseme_O"] * m,
                look_R=0.55 * rec, blink=blink_curve(t, [1.6], T))


SOLE = Hero("R", show=((-0.05, 0.02, 0.12), (0, 0, 0)), working=sole_working, T_work=3.4, piv=(0.0, -0.01, 0.18),
            idle_d=(0.0, -0.02, -0.08))


# ===================================================================================================== GUS
CALC = (0.105, 0.140, 0.055, 10.0, 0.0)    # pannello della calcolatrice: w, h, z, inclinazione, cy
CALC_C = Vector((0.0, 0.0, 0.055 + 0.070 * math.cos(math.radians(10.0))))
CALC_KEYS = [(-0.336 + 0.2223 * c, 0.127 - 0.1667 * r) for r in range(4) for c in range(4)]


def gus_working(rg, t, T=3.2):
    """Fa i conti dei KPI: batte sei tasti della calcolatrice di luce con la punta del guanto, preme '=' con piu'
    decisione, poi alza la calcolatrice per controllare il risultato e annuisce soddisfatto."""
    begin(rg)
    typ = P(t, [(0.0, 0.0), (0.25, 1.0), (1.95, 1.0), (2.25, 0.0), (T, 0.0)], T)
    chk = P(t, [(0.0, 0.0), (2.0, 0.0), (2.35, 1.0), (2.85, 1.0), (3.1, 0.0), (T, 0.0)], T)
    nod = math.exp(-((t - 2.6) / 0.15) ** 2)
    work_body(rg, t, T, lean=5 * typ + 3 * nod, twist=5 * typ, head=(8.0, 0.0, 7.0))
    protract(rg, GUS, typ)
    work_hold(GUS, rg, CALC_C, Vector((0.040, -0.240, 0.600)), (-15, 0, -35), typ, d_extra=(0, -0.01 * chk, 0.04 * chk), r_extra=(10 * chk, 0, -6 * chk))
    seq = [5, 9, 2, 10, 6, 1, 15]
    if t < 1.85:
        k = max(0.0, (t - 0.25) / 1.30) * 6
        i = min(5, int(k))
        ph = k - i
        u, v = CALC_KEYS[seq[i]]
        lift = 0.008 + 0.016 * (1 - math.sin(math.pi * ph) ** 2)
    else:
        u, v = CALC_KEYS[seq[6]]
        lift = 0.008 + 0.020 * (1 - math.exp(-((t - 1.88) / 0.08) ** 2))

    def key_pose():
        touch_surface(rg, "R", "L", *panel_local(CALC, u, v), lift)
    blend_arm(rg, "R", lambda: relaxed(rg, "R", S(t, T, -0.2, 1.5) - 14 * win(t, 1.9, 2.2) * (1 - win(t, 2.6, 3.0))), key_pose, typ)
    return dict(focused=0.9 * typ + 0.4 * chk, happy=0.8 * nod + 0.3 * chk * (1 - typ), blink=blink_curve(t, [2.95], T))


GUS = Hero("L", show=((0.05, 0.02, 0.15), (14, 0, -16)), working=gus_working, T_work=3.2, piv=(0.0, -0.03, 0.12))


# ===================================================================================================== RIO
BELL_BTN = Vector((0.0, 0.0, 0.127))    # sommita' del pulsante del campanello


def rio_working(rg, t, T=3.0):
    """Sportello: suona due volte il campanello (din-din!) con la punta del guanto, parla nel microfono della
    cuffietta e fa cenno di accomodarsi col braccio aperto."""
    begin(rg)
    ring = P(t, [(0.0, 0.0), (0.25, 1.0), (1.30, 1.0), (1.55, 0.0), (T, 0.0)], T)
    hits = (0.70, 1.05)
    imp = sum(math.exp(-((t - h_) / 0.05) ** 2) for h_ in hits)
    wel = P(t, [(0.0, 0.0), (1.55, 0.0), (1.85, 1.0), (2.55, 1.0), (2.85, 0.0), (T, 0.0)], T)
    work_body(rg, t, T, lean=4 * ring, twist=-4 * ring + 6 * wel, head=(7.0, 0.0, -6.0))
    protract(rg, RIO, ring)
    work_wrist(RIO, rg, Vector((-0.070, -0.205, 0.470)), (0, 0, 0), ring, d_extra=(0, 0, -0.004 * imp))
    lift = 0.008 + 0.030 * min(1.0, 1 - max(math.exp(-((t - h_) / 0.10) ** 2) for h_ in hits)) if 0.4 < t < 1.3 else 0.040

    def bell_pose():
        # colpetto quasi orizzontale da davanti-sinistra: l'avambraccio resta basso, lontano dal microfono
        touch(rg, "L", item_world(rg, "prop_R", BELL_BTN + Vector((0, 0, lift))), (0.45, -0.85, 0.30))

    def welcome():
        hips = frame_of(rg, "hips")
        hand_pose(rg, "L", hips @ Vector((0.290, -0.120, 0.470)), hips.to_3x3() @ Vector((0.75, -0.55, 0.35)), roll=-70,
                  pole=(0.9, 0.35, -0.45))
    if t < 1.55:
        blend_arm(rg, "L", lambda: relaxed(rg, "L", S(t, T, -0.2, 1.5)), bell_pose, ring)
    else:
        blend_arm(rg, "L", lambda: relaxed(rg, "L", S(t, T, -0.2, 1.5)), welcome, wel)
    talk = talk_mouth(t, T, 9, 7)
    m = win(t, 1.55, 1.75) * (1 - win(t, 2.6, 2.8))
    return dict(happy=0.3 + 0.5 * min(1.0, imp) + 0.3 * wel, surprised=0.2 * min(1.0, imp),
                viseme_A=talk["viseme_A"] * m, viseme_O=talk["viseme_O"] * m, blink=blink_curve(t, [0.3, 2.7], T))


RIO = Hero("R", show=((-0.05, 0.03, 0.17), (8, 0, 16)), working=rio_working, T_work=3.0, piv=(0.0, -0.01, 0.08))


# ===================================================================================================== LIN
KBD_C = Vector((0.0, -0.020, 0.0645))       # centro del piano della tastiera di luce (sistema locale)


def lin_working(rg, t, T=3.2):
    """Scrive codice: porta il laptop di luce davanti al petto e batte veloce sulla tastiera con la punta del guanto,
    si avvicina a leggere la pagina, annuisce (SEO a posto)."""
    begin(rg)
    typ = P(t, [(0.0, 0.0), (0.25, 1.0), (1.95, 1.0), (2.25, 0.0), (T, 0.0)], T)
    read = P(t, [(0.0, 0.0), (1.95, 0.0), (2.25, 1.0), (2.80, 1.0), (3.05, 0.0), (T, 0.0)], T)
    nod = math.exp(-((t - 2.7) / 0.14) ** 2)
    work_body(rg, t, T, lean=5 * typ + 6 * read, twist=-6 * typ, head=(11.0, 0.0, -7.0))
    protract(rg, LIN, typ)
    # laptop girato di 70 gradi: lo schermo sta alla sua destra e guarda la mano sinistra che batte da sinistra
    work_wrist(LIN, rg, Vector((-0.090, -0.250, 0.450)), (0, 0, 60), typ,
              d_extra=(0.01 * read, -0.01 * read, 0.04 * read), r_extra=(14 * read, 0, 0))
    k = max(0.0, (t - 0.25)) * 7.0
    i = int(k)
    ph = k - i
    xs = (-0.010, 0.030, -0.030, 0.045, 0.010, 0.035, -0.020, 0.025, 0.000, 0.040, -0.015, 0.020)
    ys = (-0.010, 0.000, -0.020, -0.005, -0.025, 0.005, -0.015, -0.025, 0.000, -0.010, -0.005, -0.020)
    x, y = xs[i % len(xs)], ys[i % len(ys)]
    lift = 0.008 + 0.014 * (1 - math.sin(math.pi * ph) ** 2)

    def type_pose():
        # in entrata e in uscita la mano arriva dall'alto (niente scivolate attraverso la tastiera)
        touch_surface(rg, "L", "R", KBD_C + Vector((x, y, 0)), (0, 0, 1), lift + 0.004 + 0.10 * max(0.0, 1 - hw) ** 0.5, lateral=0.60, forward=0.40)
    # la mano entra quando il laptop e' gia' arrivato ed esce prima che riparta
    hw = win(t, 0.22, 0.45) * (1 - win(t, 1.72, 1.95))
    blend_arm(rg, "L", lambda: relaxed(rg, "L", S(t, T, -0.2, 1.5)), type_pose, hw)
    return dict(focused=0.9 * typ + 0.8 * read, happy=0.6 * nod + 0.2, blink=blink_curve(t, [2.05], T), look_R=0.3 * read)


LIN = Hero("R", show=((-0.08, 0.0, 0.11), (16, 0, 14)), working=lin_working, T_work=3.2, piv=(0.0, -0.02, 0.10))


# ===================================================================================================== ADA
BOOK_C = Vector((0.0, 0.0, 0.1145))         # centro della copertina del dizionario in alto (sistema locale)


def ada_working(rg, t, T=3.4):
    """Cerca la parola: alza i dizionari e li gira per leggere il dorso, li avvicina e legge concentrata, annuisce
    (tradotto) e li riporta giu'. La mano sinistra resta tranquilla: la lunga treccia pende davanti alla spalla."""
    begin(rg)
    look = P(t, [(0.0, 0.0), (0.35, 1.0), (1.20, 1.0), (1.45, 0.0), (T, 0.0)], T)
    read = P(t, [(0.0, 0.0), (1.35, 0.0), (1.75, 1.0), (2.85, 1.0), (3.15, 0.0), (T, 0.0)], T)
    turn = P(t, [(0.0, 0.0), (0.35, 0.0), (0.70, 1.0), (1.00, -0.6), (1.30, 0.0), (T, 0.0)], T)
    nod = math.exp(-((t - 2.6) / 0.14) ** 2)
    work_body(rg, t, T, lean=3 * look + 7 * read, twist=-5 * look - 4 * read, head=(10.0, 0.0, -8.0))
    rg.rot("R_clavicle", 0, 0, 10 * max(look, read))
    rg.update()
    ADA.hold(rg, d=(0.03 * look + 0.05 * read, -0.04 * look - 0.03 * read, 0.05 * look + 0.06 * read),
             r=(10 * look + 20 * read, 30 * turn, 18 * turn + 8 * read))
    relaxed(rg, "L", S(t, T, -0.2, 1.5))
    return dict(focused=0.6 * look + 0.9 * read, happy=0.7 * nod + 0.15, surprised=0.2 * nod,
                blink=blink_curve(t, [1.4], T), look_R=0.3 * look)


ADA = Hero("R", show=((-0.09, 0.02, 0.13), (14, 0, 12)), working=ada_working, T_work=3.4, piv=(0.0, -0.02, 0.08),
           talk_prop=True, oops=False, free_jump=False, shake=3.0,
           hair_damp=0.3, jolt_clav=3.0)
ADA.err_yaw = 2.0   # la testa non si gira verso i dizionari nel sussulto: la treccia non va contro la manica
# nello scuotere la testa di `error` la treccia segue un po' il busto invece della testa (resta fuori dalla manica)
ADA.lock = ("hair_side_L",)
ADA.lock_w = lambda clip, t: 0.35 * win(t, 1.0, 1.15) * (1 - win(t, 1.95, 2.15)) if clip == "error" else 0.0


# ===================================================================================================== VERA
INVOICE = (0.110, 0.148, 0.055, 8.0, 0.0)
INV_C = Vector((0.0, 0.0, 0.055 + 0.074 * math.cos(math.radians(8.0))))
INV_ROWS = [0.298, 0.215, 0.131, 0.048, -0.035, -0.119]
CHECK = [(-0.333, -0.375), (-0.250, -0.433), (-0.083, -0.308)]


def vera_working(rg, t, T=3.4):
    """Controlla il preventivo: spunta le sei righe una a una con la punta del guanto, poi firma con una spunta
    grande in fondo e lo mostra, soddisfatta."""
    begin(rg)
    work = P(t, [(0.0, 0.0), (0.25, 1.0), (2.45, 1.0), (2.75, 0.0), (T, 0.0)], T)
    done = math.exp(-((t - 2.85) / 0.20) ** 2)
    work_body(rg, t, T, lean=5 * work, twist=5 * work, head=(8.0, 0.0, 7.0))
    protract(rg, VERA, work)
    work_hold(VERA, rg, INV_C, Vector((0.040, -0.240, 0.600)), (-15, 0, -35), work, d_extra=(0, 0, 0.02 * done), r_extra=(8 * done, 0, 0))
    if t < 1.65:
        k = max(0.0, (t - 0.25) / 1.40) * 6
        i = min(5, int(k))
        ph = k - i
        u, v = 0.30, INV_ROWS[i]
        lift = 0.008 + 0.014 * (1 - math.sin(math.pi * ph) ** 2)
    elif t < 1.85:
        k = win(t, 1.65, 1.85)
        u, v = 0.30 + (CHECK[0][0] - 0.30) * k, INV_ROWS[5] + (CHECK[0][1] - INV_ROWS[5]) * k
        lift = 0.008 + 0.030 * math.sin(math.pi * k)
    elif t < 2.35:
        k = (t - 1.85) / 0.50
        if k < 0.35:
            q = k / 0.35
            u, v = CHECK[0][0] + (CHECK[1][0] - CHECK[0][0]) * q, CHECK[0][1] + (CHECK[1][1] - CHECK[0][1]) * q
        else:
            q = (k - 0.35) / 0.65
            u, v = CHECK[1][0] + (CHECK[2][0] - CHECK[1][0]) * q, CHECK[1][1] + (CHECK[2][1] - CHECK[1][1]) * q
        lift = 0.008
    else:
        u, v = CHECK[2]
        lift = 0.008 + 0.030 * win(t, 2.35, 2.55)

    def tick_pose():
        touch_surface(rg, "R", "L", *panel_local(INVOICE, u, v), lift)
    blend_arm(rg, "R", lambda: relaxed(rg, "R", S(t, T, -0.2, 1.5)), tick_pose, work)
    return dict(focused=0.9 * work, happy=0.2 + 0.7 * done, blink=blink_curve(t, [2.6], T))


VERA = Hero("L", show=((0.05, 0.02, 0.15), (12, 0, -14)), working=vera_working, T_work=3.4, piv=(0.0, -0.03, 0.12), shake=6.0,
            hair_damp=0.35)


SETS = {f"hero_{n}": make_set(h) for n, h in (("teo", TEO), ("iris", IRIS), ("sole", SOLE), ("gus", GUS), ("rio", RIO),
                                               ("lin", LIN), ("ada", ADA), ("vera", VERA))}
