"""Clip del look da eroe (set `hero_holo`, Kai v3): stessi 6 nomi e stesse regole di animations.py (Catmull-Rom,
follow-through dei capelli, IK a 2 ossa, piedi piantati, loop puliti) + due sistemi nuovi:

- ologramma da polso: osso `holo` (figlio di L_arm_lower, testa nel proiettore). `place_holo` risolve l'IK del
  braccio sinistro sul polso, ruota l'avambraccio perche' il proiettore guardi verso il pannello (rotazione limitata),
  poi orienta il pannello in assoluto (verso lo spettatore). Scala dell'osso = apertura/chiusura del pannello
  (chiavi di scala in tutte le clip: il crossfade dell'app non lascia il pannello chiuso).
- mantello: ossa `cape_01..03` orientate in ASSOLUTO (gravita'): pendono sempre verso il basso anche quando il
  busto si piega, con svolazzo a onda che scende lungo la catena, gonfiamento nei salti e vento di lato.
  Ruotano solo con l'imbardata del busto (restano dietro la schiena)."""
import math
from mathutils import Vector, Matrix, Euler, Quaternion
import animations as A
from animations import cr, tri3, S, blink_curve, secondary, plant_feet, reach_right, arm_quats, set_arm_quats, \
    aim_arm, tri_vec, POLE_L, POLE_R, POLE_DRAW, ClipSet, item_world
from shared.rig import arm_points

CAPE = ("cape_01", "cape_02", "cape_03")
ROLL_MAX = math.radians(75)
POLE_HOLO = (0.95, 0.25, -0.35)        # gomito sinistro in fuori, appena indietro
APP_DRAW = (-0.76, 0.52, 0.16)         # il polso destro arriva da destra e dal lato di Kai (incidenza ~35 gradi sul pannello)


def P(t, keys, T=None):
    return cr(t, keys, T)


def ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


# ------------------------------------------------------------------ ologramma
def holo_dims(rg):
    w, h, cz, cy, cx = rg.arm["holo_dims"]
    return w, h, cz, cy, cx


def holo_pt(rg, u, v, lift=0.0):
    """Punto sul pannello (u, v in [-0.5, 0.5], u verso destra vista dallo spettatore), dal lato di Kai (+Y locale)."""
    w, h, cz, cy, cx = holo_dims(rg)
    return item_world(rg, "holo", (cx + u * w, cy + 0.0068 + lift, cz + v * h))


def place_holo(rg, wrist, face=(0, -1, 0), up=(0, 0, 1), pole=POLE_HOLO, scale=1.0, hand_bend=0.0):
    """Braccio sinistro: polso su `wrist`; pannello rivolto verso `face`, con l'alto verso `up`."""
    S_, E_, W_, T_, d = arm_points("L")
    l1, l2 = (E_ - S_).length, (W_ - E_).length
    rg.ik2("L_arm_upper", "L_arm_lower", Vector(wrist), pole, l1, l2)
    upv = Vector(up).normalized()
    rg.update()
    E = rg.bones["L_arm_lower"].head.copy()
    W = rg.bones["L_hand"].head.copy()
    ax = (W - E).normalized()
    em = rg.bones["holo"].head - E
    v1 = em - ax * em.dot(ax)
    v2 = upv - ax * upv.dot(ax)
    if v1.length > 1e-5 and v2.length > 1e-5:
        v1.normalize()
        v2.normalize()
        ang = math.atan2(ax.dot(v1.cross(v2)), v1.dot(v2))
        ang = max(-ROLL_MAX, min(ROLL_MAX, ang))
        R = Matrix.Rotation(ang, 3, ax) @ rg.bones["L_arm_lower"].matrix.to_3x3().normalized()
        rg.orient("L_arm_lower", R)
        rg.update()
    # mano: prosegue l'avambraccio, piegata appena verso il basso (pugno morbido)
    down = Vector((0, 0, -1))
    hd = (ax + (down - ax * down.dot(ax)) * math.tan(math.radians(hand_bend))).normalized()
    rg.aim("L_hand", hd)
    rg.update()
    f = Vector(face).normalized()
    Yw = -f
    Zw = (upv - Yw * upv.dot(Yw)).normalized()
    Xw = Yw.cross(Zw).normalized()
    R_des = Matrix((Xw, Yw, Zw)).transposed()
    to_rest = Matrix([rg.arm["holo_to_rest"][i * 4:(i + 1) * 4] for i in range(4)])
    Rb = R_des @ to_rest.to_3x3().inverted() @ rg.rest["holo"]
    rg.orient("holo", Rb)
    s = max(0.001, scale)
    rg.bones["holo"].scale = (s, s, s)
    rg.update()


# ------------------------------------------------------------------ mantello
def cape(rg, t, T=None, billow=0.0, sway=0.0, flutter=1.0, speed=1.0, rest=(3.0, 4.5, 6.0), twist=0.0):
    """billow (gradi, >0 = il mantello si gonfia all'indietro), sway (gradi, >0 = verso la sinistra del
    personaggio), flutter = ampiezza dello svolazzo, speed = cicli per periodo T (intero per i loop)."""
    rg.update()
    Rs = rg.bones["spine_02"].matrix.to_3x3().normalized() @ rg.rest["spine_02"].inverted()
    v = Rs @ Vector((0, 1, 0))
    yaw = math.atan2(-v.x, v.y)
    Rz = Matrix.Rotation(yaw, 3, "Z")
    for i, b in enumerate(CAPE):
        ph = 0.13 * i
        if T:
            w1 = math.sin(2 * math.pi * (speed * t / T - ph))
            w2 = math.sin(2 * math.pi * (speed * 2 * t / T - ph * 1.6 + 0.3))
        else:
            w1 = math.sin(2 * math.pi * (t * speed - ph))
            w2 = math.sin(2 * math.pi * (t * speed * 2 - ph * 1.6 + 0.3))
        rx = rest[i] + billow * (0.50 + 0.35 * i) + flutter * (1.2 + 1.3 * i) * w1
        rz = sway * (0.45 + 0.30 * i) + flutter * (0.6 + 0.9 * i) * w2
        ry = twist * (0.3 + 0.4 * i) + flutter * 1.0 * i * w2
        R = Rz @ Euler((math.radians(rx), math.radians(ry), math.radians(rz)), "XYZ").to_matrix() @ rg.rest[b]
        rg.orient(b, R)
        rg.update()


# ------------------------------------------------------------------ posture
def stance(rg, dz=0.0, spread=0.016):
    """Posa da eroe: bacino appena abbassato (le gambe possono aprirsi), piedi larghi."""
    rg.loc("hips", (0, 0, dz - 0.010))
    return spread


def right_relaxed(rg, sw=0.0):
    rg.rot("R_arm_upper", -10 + sw, -12, -4)
    rg.rot("R_arm_lower", -20 + sw * 0.6, 0, 0)
    rg.rot("R_hand", -6, 0, 0)


# ------------------------------------------------------------------ clip
def hero_idle(rg, t, T=3.2):
    """Respiro fiero: petto in fuori, mento alto, piedi larghi; l'ologramma galleggia sul polso sinistro;
    il mantello ondeggia (svolazzo a onda che scende lungo la catena, loop pulito)."""
    sp = stance(rg, dz=S(t, T, 0.0, 0.0035))
    rg.rot("hips", 0, S(t, T, 0.25, 1.0), S(t, T, 0.0, 1.5))
    rg.rot("spine_01", -2.5 + S(t, T, -0.1, 1.0), 0, -S(t, T, 0.0, 1.0))
    rg.rot("spine_02", -3.0 + S(t, T, -0.2, 1.4), 0, -S(t, T, 0.0, 0.8))
    rg.rot("neck", S(t, T, -0.3, 0.8), 0, 0)
    hd = lambda tt: (-3.0 + S(tt, T, -0.3, 1.8), S(tt, T, 0.1, 2.0), 6.0 + S(tt, T, 0.0, 3.0))
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, S(t, T, 0.0, 1.0))
    rg.rot("R_clavicle", 0, 0, -S(t, T, 0.0, 1.0) - 2)
    right_relaxed(rg, S(t, T, -0.2, 1.5))
    secondary(rg, t, hd, T)
    plant_feet(rg, spread=(sp, sp))
    place_holo(rg, (0.236, -0.168 + S(t, T, 0.0, 0.004), 0.405 + S(t, T, -0.2, 0.005)), face=(-0.18, -1.0, 0.12),
               up=(0.10, 0.12, 1.0), hand_bend=8)
    cape(rg, t, T, billow=1.5, flutter=1.0, speed=1)
    return dict(happy=0.16, blink=blink_curve(t, [0.9, 2.6], T))


def draw_path(t, T):
    ph = t / T
    u = -0.10 + 0.13 * math.sin(2 * math.pi * ph) + 0.03 * math.sin(2 * math.pi * 3 * ph)
    v = -0.04 + 0.15 * math.sin(2 * math.pi * 2 * ph + 0.9)
    lift = 0.012 * max(0.0, math.sin(2 * math.pi * 3 * ph + 1.3)) ** 2
    return u, v, lift


def hero_working(rg, t, T=2.4):
    """Disegna lo storyboard sull'ologramma con il pennello di luce: avambraccio sinistro alzato davanti al petto,
    pannello sospeso di fronte (rivolto allo spettatore), Kai disegna dal suo lato."""
    sp = stance(rg, dz=-0.004 + S(t, T, 0.0, 0.002), spread=0.010)
    lean = 5 + S(t, T, 0.0, 0.8)
    rg.rot("hips", 0, 0, -4 + S(t, T, 0.1, 1.0))
    rg.rot("spine_01", lean * 0.5, 0, 2 - S(t, T, 0.0, 1.0))
    rg.rot("spine_02", lean * 0.7, 0, 3 + S(t, T, 0.2, 1.5))
    rg.rot("neck", 3, 0, 0)
    hd = lambda tt: (8 + S(tt, T, 0.1, 1.5), S(tt, T, 0.0, 1.5), 9 + S(tt, T, 0.0, 4.0))
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, 3)
    rg.rot("R_clavicle", 0, 0, -3 + S(t, T, 0.0, 2.0))
    secondary(rg, t, hd, T)
    rg.update()
    plant_feet(rg, spread=(sp, sp))
    place_holo(rg, (0.170 + S(t, T, 0.0, 0.003), -0.190, 0.340 + S(t, T, 0.5, 0.003)), face=(-0.16, -1.0, 0.26),
               up=(0.0, 0.26, 1.0), hand_bend=6)
    u, v, lift = draw_path(t, T)
    reach_right(rg, holo_pt(rg, u, v, lift), pole=POLE_DRAW, approach=APP_DRAW)
    cape(rg, t, T, billow=2.0, flutter=0.7, speed=1)
    return dict(focused=1.0, blink=blink_curve(t, [1.55], T))


def hero_talking(rg, t, T=2.0):
    sp = stance(rg)
    bounce = abs(S(t, T / 4, 0.0, 1.0))
    rg.loc("hips", (0, 0, -0.010 + 0.003 * bounce))
    rg.rot("hips", 0, 0, S(t, T, 0.0, 2.0))
    rg.rot("spine_01", -1.5 + S(t, T / 2, 0.0, 1.2), 0, -S(t, T, 0.0, 2.0))
    rg.rot("spine_02", -2.0 + S(t, T / 2, 0.1, 1.5), 0, -S(t, T, 0.0, 2.0))
    hd = lambda tt: (-1 + S(tt, T / 2, -0.15, 3.5), S(tt, T, 0.0, 3.0), S(tt, T, 0.1, 5.0))
    rg.rot("head", *hd(t))
    rg.rot("neck", S(t, T / 2, -0.2, 1.5), 0, 0)
    up = tri3(t, [(0.0, (-10, -12, -4)), (0.5, (-52, -8, -24)), (1.0, (-66, -2, -34)), (1.5, (-44, -10, -18)), (2.0, (-10, -12, -4))], T)
    lo = tri3(t, [(0.0, (-20, 0, 0)), (0.5, (-70, 0, 0)), (1.0, (-58, 0, 6)), (1.5, (-64, 0, 0)), (2.0, (-20, 0, 0))], T)
    rg.rot3("R_arm_upper", up)
    rg.rot3("R_arm_lower", lo)
    rg.rot("R_hand", P(t, [(0, -6), (1.0, -26), (2.0, -6)], T), 0, S(t, T, 0.0, 10.0, 2))
    secondary(rg, t, hd, T)
    plant_feet(rg, spread=(sp, sp))
    place_holo(rg, (0.236, -0.168 + S(t, T / 2, 0.0, 0.004), 0.405 + S(t, T, 0.0, 0.006)), face=(-0.18, -1.0, 0.12),
               up=(0.10, 0.12, 1.0), hand_bend=8)
    cape(rg, t, T, billow=1.5, flutter=1.0, speed=1)
    A_ = max(0.0, math.sin(2 * math.pi * 7 * t / T)) ** 1.2
    O_ = max(0.0, math.sin(2 * math.pi * 5 * t / T + 1.9)) ** 1.5 * (1 - A_)
    return dict(viseme_A=A_ * 0.9, viseme_O=O_ * 0.85, viseme_closed=max(0.0, 1 - A_ - O_) * 0.6, happy=0.22,
                blink=blink_curve(t, [1.2], T))


def hero_waiting(rg, t, T=4.0):
    """Aspetta te: picchietta l'ologramma con il pennello, poi gli OCCHI vanno verso la camera (anticipo), la testa
    segue e resta rivolta allo spettatore con un mezzo sorriso, quindi torna al pannello. Loop pulito."""
    look = P(t, [(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)], T)
    eyes = P(t, [(0.0, 0.0), (1.40, 0.0), (1.62, 1.0), (3.20, 1.0), (3.55, 0.0), (T, 0.0)], T)
    sp = stance(rg, dz=0.0025 * S(t, T, 0.0, 1.0))
    rg.rot("hips", 0, 0, -8 + 6 * look + S(t, T, 0.0, 1.0))
    rg.rot("spine_01", 2 * (1 - look) - 1.5 * look, 0, 2 * look)
    rg.rot("spine_02", S(t, T, 0.0, 1.0) + 3 * (1 - look) - 2 * look, 0, 5 - 4 * look)

    def hd(tt):
        lk = cr(tt, [(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)], T)
        bob = S(tt, T / 2, 0.0, 1.0)
        return (8 * (1 - lk) - 5 * lk + bob, 2 * (1 - lk) - 9 * lk + S(tt, T, 0.3, 1.5) * lk, 14 * (1 - lk) + 2 * lk)
    rg.rot("neck", 3 * (1 - look), 0, 0)
    rg.rot("head", *hd(t))
    secondary(rg, t, hd, T)
    busy = 1.0 - look
    ft = max(0.0, math.sin(2 * math.pi * 4 * t / T)) ** 1.5 * busy
    plant_feet(rg, lift=(0.0, 0.012 * ft), toe=(0.0, 18 * ft), spread=(sp, sp))
    place_holo(rg, (0.168, -0.190, 0.360 + S(t, T, 0.0, 0.003) - 0.012 * look), face=(-0.16, -1.0, 0.24),
               up=(0.0, 0.24, 1.0), hand_bend=6)
    tap = max(0.0, math.sin(2 * math.pi * 8 * t / T)) ** 2 * busy
    reach_right(rg, holo_pt(rg, -0.26, -0.05, 0.010 * (1 - tap) + 0.018 * look), pole=POLE_DRAW, approach=APP_DRAW)
    cape(rg, t, T, billow=1.5, flutter=0.9, speed=1)
    blink = blink_curve(t, [0.8, 2.75], T)
    return dict(focused=0.30 * busy, happy=0.40 * look, surprised=0.25 * max(0.0, eyes - look) * 2.0,
                look_R=0.95 * eyes * (1 - look * 0.85), look_up=0.85 * eyes * (1 - look * 0.9),
                blink=blink, viseme_closed=0.5 * busy)


def _hip_fist(rg, t_blend, holo_args):
    """Braccio sinistro: dalla posa dell'ologramma al pugno sul fianco (slerp dei quaternioni)."""
    place_holo(rg, **holo_args)
    qa = arm_quats(rg, "L")
    S_, E_, W_, T_, d = arm_points("L")
    hips = rg.bones["hips"].matrix @ rg.rest4["hips"].inverted()   # il fianco segue il bacino (salto)
    rg.ik2("L_arm_upper", "L_arm_lower", hips @ Vector((0.228, 0.004, 0.452)), (1.0, 0.30, -0.10), (E_ - S_).length, (W_ - E_).length)
    rg.aim("L_hand", hips.to_3x3() @ Vector((-0.30, 0.18, -0.94)))
    rg.update()
    qb = arm_quats(rg, "L")
    set_arm_quats(rg, qa, qb, t_blend)


def hero_celebrate(rg, t, T=2.4):
    """Posa da eroe: chiude l'ologramma con un gesto, si carica, salta col pugno destro verso il cielo, atterra a
    gambe larghe con il pugno sinistro sul fianco, petto in fuori e mantello gonfiato dal vento. Una volta."""
    dz = P(t, [(0.0, 0.0), (0.28, -0.036), (0.44, 0.02), (0.60, 0.15), (0.78, 0.17), (0.96, 0.05), (1.06, -0.030),
               (1.24, -0.002), (1.50, -0.004), (T, -0.004)])
    rg.loc("hips", (0, 0, dz - 0.010))
    lean = P(t, [(0.0, 0), (0.28, 12), (0.5, -8), (0.8, -6), (1.06, 9), (1.32, -5), (1.8, -4.5), (T, -4.5)])
    tw = P(t, [(0.3, 0), (0.7, -8), (1.2, 5), (1.6, 3), (T, 3)])
    rg.rot("hips", 0, 0, P(t, [(0, 0), (1.2, 0), (1.6, -5), (T, -5)]))
    rg.rot("spine_01", lean * 0.6, 0, tw)
    rg.rot("spine_02", lean * 0.7, 0, tw * 0.8)
    hd = lambda tt: (P(tt, [(0, 0), (0.28, 9), (0.55, -9), (0.9, -7), (1.06, 6), (1.4, -6), (T, -6)]),
                     P(tt, [(0, 0), (0.8, 6), (1.4, -3), (T, -3)]),
                     P(tt, [(0, 0), (0.7, -10), (1.2, 6), (1.6, -6), (T, -6)]))
    rg.rot("head", *hd(t))
    ARM = [(0.0, (-0.30, -0.12, -0.95)), (0.28, (-0.42, -0.30, -0.86)), (0.50, (-0.62, -0.12, 0.78)), (0.80, (-0.60, -0.08, 0.80)),
           (1.06, (-0.66, -0.14, 0.73)), (1.35, (-0.58, -0.10, 0.81)), (T, (-0.58, -0.10, 0.81))]
    FORE = [(0.0, (-0.30, -0.25, -0.92)), (0.28, (-0.30, -0.55, -0.78)), (0.50, (-0.60, -0.18, 0.78)), (0.80, (-0.58, -0.12, 0.81)),
            (1.06, (-0.62, -0.24, 0.75)), (1.35, (-0.54, -0.14, 0.83)), (T, (-0.54, -0.14, 0.83))]
    rg.rot("L_clavicle", 0, 0, P(t, [(0.0, 0), (0.55, 6), (1.06, -3), (1.4, 2), (T, 2)]))
    rg.rot("R_clavicle", 0, 0, P(t, [(0.0, 0), (0.55, -14), (1.06, -6), (1.4, -12), (T, -12)]))
    secondary(rg, t, hd, None)
    aim_arm(rg, "R", tri_vec(t, ARM), tri_vec(t, FORE))
    air = P(t, [(0.0, 0.0), (0.46, 0.0), (0.62, 0.15), (0.80, 0.17), (0.98, 0.06), (1.06, 0.0), (T, 0.0)])
    lift = max(0.0, air) * 0.55
    spread = P(t, [(0.0, 0.016), (0.9, 0.016), (1.06, 0.022), (T, 0.022)])
    plant_feet(rg, lift=(lift, lift * 1.15), toe=(lift * 120, lift * 90), spread=(spread, spread))
    hb = ease((t - 0.27) / 0.33)            # il braccio va al fianco solo a ologramma chiuso
    sc = P(t, [(0.0, 1.0), (0.10, 1.06), (0.26, 0.0), (T, 0.0)])
    _hip_fist(rg, hb, dict(wrist=(0.236, -0.168, 0.405 - 0.04 * hb), face=(-0.18, -1.0, 0.12), up=(0.10, 0.12, 1.0),
                           hand_bend=8, scale=max(0.001, sc)))
    rg.bones["holo"].scale = (max(0.001, sc),) * 3
    rg.update()
    billow = P(t, [(0.0, 1.5), (0.28, 0.5), (0.55, 26), (0.85, 40), (1.06, 16), (1.35, 26), (1.8, 22), (T, 22)])
    sway = P(t, [(0.0, 0.0), (1.0, 0.0), (1.5, -12), (T, -12)])
    cape(rg, t, None, billow=billow, sway=sway, flutter=P(t, [(0, 1.0), (0.5, 2.2), (1.3, 1.6), (T, 1.6)]), speed=1.6,
         twist=P(t, [(0, 0), (1.4, -6), (T, -6)]))
    return dict(happy=P(t, [(0, 0), (0.25, 0.2), (0.5, 1.0), (1.2, 1.0), (1.5, 0.55), (T, 0.55)]),
                viseme_A=P(t, [(0.45, 0), (0.6, 0.8), (0.9, 0.8), (1.1, 0), (1.4, 0.0), (T, 0.0)]),
                focused=P(t, [(0, 0), (1.3, 0), (1.6, 0.25), (T, 0.25)]))


def hero_error(rg, t, T=2.6):
    """Errore (loop leggibile): sussulto mentre l'ologramma va in disturbo (tremolio, scala che sfarfalla), scuote la
    testa, si gratta la testa imbarazzato, torna alla postura abbattuta. Curve periodiche: niente scatti."""
    jolt = P(t, [(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (T, 0.0)], T)
    scratch = P(t, [(0.0, 0.0), (1.20, 0.0), (1.50, 1.0), (2.15, 1.0), (2.45, 0.0), (T, 0.0)], T)
    sp = stance(rg)
    rg.loc("hips", (0, 0.004 * jolt, -0.016 + 0.010 * jolt))
    rg.rot("hips", -2 * jolt, 0, 0)
    slump = 1.0 - max(0.0, jolt)
    rg.rot("spine_01", 6 * slump - 8 * jolt, 0, 3 * scratch)
    rg.rot("spine_02", 7 * slump - 8 * jolt, 0, 4 * scratch)
    shake = lambda tt: 15 * math.sin(2 * math.pi * 3.0 * (tt - 0.45)) * math.exp(-(tt - 0.45) * 2.2) if 0.45 < tt < 1.4 else 0.0

    def hd(tt):
        j = cr(tt, [(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (T, 0.0)], T)
        sc = cr(tt, [(0.0, 0.0), (1.20, 0.0), (1.50, 1.0), (2.15, 1.0), (2.45, 0.0), (T, 0.0)], T)
        return (5 * (1 - max(0.0, j)) - 8 * j - 3 * sc, -10 * sc, shake(tt) + 6 * sc + 4 * (1 - sc))
    rg.rot("neck", 4 * slump - 4 * jolt, 0, 0)
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, 12 * jolt - 4 * slump)
    rg.rot("R_clavicle", 0, 0, -12 * jolt + 4 * slump - 10 * scratch)
    right_relaxed(rg)
    secondary(rg, t, hd, T)
    plant_feet(rg, spread=(sp + 0.01 * jolt, sp + 0.01 * jolt))
    tr = 0.005 * math.sin(2 * math.pi * 11 * t) * max(0.0, jolt)
    glitch = 0.6 * max(0.0, jolt) * (0.5 + 0.5 * math.sin(2 * math.pi * 9 * t / T * 2.6))
    scl = 1.0 - 0.18 * glitch * (0.5 + 0.5 * math.sin(2 * math.pi * 17 * t / T))
    place_holo(rg, (0.250 + tr, -0.165 + 0.01 * jolt, 0.380 + 0.02 * jolt + tr),
               face=(-0.12 + 0.22 * glitch * math.sin(2 * math.pi * 7 * t / T), -1.0, 0.10 + 0.04 * jolt),
               up=(0.10 + 0.20 * glitch * math.sin(2 * math.pi * 5 * t / T), 0.12, 1.0), hand_bend=8, scale=scl)
    # braccio destro: posa bassa <-> grattata della testa (IK sul lato destro della testa)
    qa = arm_quats(rg, "R")
    rg.update()
    hc = rg.bones["head"].matrix @ rg.rest4["head"].inverted()
    wob = Vector((0.0, 0.010 * math.sin(2 * math.pi * 6 * t / T * 2), 0.012 * math.cos(2 * math.pi * 6 * t / T * 2)))
    tgt = hc @ (Vector((-0.300, 0.070, 0.775)) + wob)
    S_, E_, W_, T_, d = arm_points("R")
    rg.ik2("R_arm_upper", "R_arm_lower", tgt, (-0.5, 0.35, -0.45), (E_ - S_).length, (W_ - E_).length)
    rg.aim("R_hand", Vector((-0.25, 0.80, 0.55)))
    qb = arm_quats(rg, "R")
    set_arm_quats(rg, qa, qb, scratch)
    cape(rg, t, T, billow=1.5 + 6 * max(0.0, jolt), flutter=0.9, speed=1)
    return dict(surprised=max(0.0, jolt) * 0.95, worried=min(1.0, 0.75 + 0.25 * scratch) * (1 - max(0.0, jolt) * 0.7),
                viseme_closed=0.5 * scratch, blink=blink_curve(t, [1.05], T))


HERO = ClipSet({
    "idle": (3.2, hero_idle, True, "hand"),
    "working": (2.4, hero_working, True, "hand"),
    "talking": (2.0, hero_talking, True, "hand"),
    "waiting": (4.0, hero_waiting, True, "hand"),
    "celebrate": (2.4, hero_celebrate, False, "hand"),
    "error": (2.6, hero_error, True, "hand"),
}, scaled_bones=("holo",))
