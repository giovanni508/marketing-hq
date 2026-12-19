"""Insiemi di clip per personaggio (stessi 6 nomi: idle, working, talking, waiting, celebrate, error).
Il corpo usa le stesse regole di Kai (animations.py: Catmull-Rom, follow-through dei capelli, IK a 2 ossa,
piedi piantati); cambiano la recitazione e l'uso dell'oggetto di ruolo.
- standard        Kai: tablet + stilo (animations.CLIPS, invariato)
- notepad_stamp   Nilo: blocco note a fumetto + penna-timbro a stella
- mug_newspaper   Mira: tazza fumante + giornale arrotolato con grafici + evidenziatore
- card_drawer     Orso: schedario a cassetto luminoso + scheda in mano + occhiali sulla fronte
- portrait        ritratti: solo `idle` (respiro, oggetto in mano), da completare in futuro
- hero_holo       Kai eroe (v3): ologramma da polso + pennello di luce + mantello (anim_hero.py)"""
import math
from mathutils import Vector, Quaternion, Matrix, Euler
import animations as A
from animations import cr, tri3, S, blink_curve, secondary, plant_feet, base_pose, place_item, item_world, item_normal, \
    reach_tool, arm_quats, set_arm_quats, aim_arm, tri_vec, POLE_L, POLE_R, POLE_DRAW, ClipSet
from shared.rig import arm_points

CFG = {}


def P(t, keys, T=None):
    return cr(t, keys, T)


def ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def win(t, a, b):
    """0 prima di a, 1 dopo b, rampa morbida."""
    return ease((t - a) / max(1e-6, b - a))


# ===================================================================================================== NILO
NOTE_FRONT = -0.0130  # y locale appena davanti alla pagina (gioco = raggio della punta)
POLE_NILO = POLE_DRAW
APP_WRITE = (-0.80, -0.10, 0.45)
APP_STAMP = (-0.55, 0.45, 0.35)  # sommato alla normale della pagina
PAD_WRITE = dict(tilt=-32.0, yaw=-10.0)
U0, U1 = -0.064, -0.016  # righe scritte (lato della mano destra)


def pen_tip(rg):
    return rg.bones["pen"].tail.copy()


def pen_stamp(rg):
    pb = rg.bones["pen"]
    ax = (pb.tail - pb.head).normalized()
    return pb.head - ax * rg.arm["stamp_face_back"]


def pen_twirl(rg, deg):
    rg.bones["pen"].rotation_quaternion = Quaternion((1, 0, 0), math.radians(deg))


def mark_scale(rg, s, spin=0.0):
    pb = rg.bones["stamp_mark"]
    s = max(0.001, s)
    pb.scale = (s, s, s)
    pb.rotation_quaternion = Quaternion((0, 1, 0), math.radians(spin))


def note_pt(rg, u, v, lift=0.0):
    return item_world(rg, "notepad", (u, NOTE_FRONT - lift, v))


def nilo_write(rg, u, v, lift=0.0):
    reach_tool(rg, "R", pen_tip, note_pt(rg, u, v, lift), POLE_NILO, APP_WRITE)


def nilo_base(rg, hips_dz=0.0):
    """Posa base del braccio destro di Nilo: piu' aperta di quella di Kai (la manica non sfiora i pantaloni)."""
    base_pose(rg, hips_dz)
    rg.rot("R_arm_upper", -8, -6, 0)
    rg.rot("R_arm_lower", -18, 0, 0)


def nilo_idle(rg, t, T=3.2):
    look = P(t, [(0, 0), (1.5, 0), (1.9, 1), (2.5, 1), (2.9, 0), (T, 0)], T)
    nilo_base(rg, hips_dz=S(t, T, 0.0, 0.0035))
    rg.rot("hips", 0, S(t, T, 0.25, 1.0), S(t, T, 0.0, 1.6))
    rg.rot("spine_01", S(t, T, -0.1, 1.0) + 1.5 * look, 0, -S(t, T, 0.0, 1.0))
    rg.rot("spine_02", S(t, T, -0.2, 1.6) + 2.0 * look, 0, -S(t, T, 0.0, 1.0) + 3 * look)
    hd = lambda tt: (S(tt, T, -0.3, 2.0) + 1.5 + 9 * P(tt, [(0, 0), (1.5, 0), (1.9, 1), (2.5, 1), (2.9, 0), (T, 0)], T),
                     S(tt, T, 0.1, 2.0), S(tt, T, 0.0, 3.5) + 10 * P(tt, [(0, 0), (1.5, 0), (1.9, 1), (2.5, 1), (2.9, 0), (T, 0)], T))
    rg.rot("neck", S(t, T, -0.3, 0.8), 0, 0)
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, S(t, T, 0.0, 1.0))
    rg.rot("R_clavicle", 0, 0, -S(t, T, 0.0, 1.0))
    rg.rot("R_arm_upper", -10 + S(t, T, -0.2, 1.5), -8 + S(t, T, 0.0, 1.0), 0)
    rg.rot("R_arm_lower", -22 + S(t, T, -0.3, 2.0), 0, 0)
    rg.rot("R_hand", -10, 0, 0)
    secondary(rg, t, hd, T)
    plant_feet(rg)
    place_item(rg, "notepad", (0.175, -0.215 + S(t, T, 0.0, 0.004), 0.470 + S(t, T, -0.2, 0.005) + 0.02 * look),
               tilt=-14 + S(t, T, 0.1, 1.5) - 10 * look, yaw=-12 - 8 * look)
    mark_scale(rg, 1.0)
    return dict(blink=blink_curve(t, [0.9], T), happy=0.15 * (1 - look), focused=0.25 * look, look_L=0.35 * look)


def nilo_pen_path(rg, t):
    """Percorso della penna sulla pagina nel loop di `working`: (u, v, sollevamento) in coordinate del blocco."""
    mx, mz = rg.arm["stamp_mark_local"][0], rg.arm["stamp_mark_local"][2]
    if t < 1.30:
        k = t / 1.30
        if k < 0.44:
            kk = k / 0.44
            return (U0 + (U1 - U0) * kk + 0.004 * math.sin(2 * math.pi * 7 * kk), 0.004 + 0.005 * math.sin(2 * math.pi * 5 * kk),
                    0.006 * max(0.0, math.sin(2 * math.pi * 4 * kk)) ** 4)
        if k < 0.56:
            kk = (k - 0.44) / 0.12
            e = ease(kk)
            return (U1 - (U1 - U0) * e, 0.004 - 0.022 * e, 0.020 * math.sin(math.pi * kk))
        kk = (k - 0.56) / 0.44
        return (U0 + (U1 - U0) * kk + 0.004 * math.sin(2 * math.pi * 7 * kk), -0.018 + 0.005 * math.sin(2 * math.pi * 5 * kk),
                0.006 * max(0.0, math.sin(2 * math.pi * 4 * kk)) ** 4)
    if t < 1.92:
        k = win(t, 1.40, 1.75)
        lift = P(t, [(1.30, 0.0), (1.42, 0.060), (1.62, 0.066), (1.84, 0.080), (1.92, 0.0)])
        return (U1 + (mx - U1) * k, -0.018 + (mz + 0.018) * k, max(0.0, lift))
    if t < 2.16:
        return (mx, mz, 0.0)
    if t < 2.62:
        k = win(t, 2.20, 2.55)
        return (mx + (U0 - mx) * k, mz + (0.004 - mz) * k, max(0.0, P(t, [(2.16, 0.0), (2.28, 0.060), (2.50, 0.050), (2.62, 0.040)])))
    k = win(t, 2.62, 2.96)
    return (U0, 0.004, 0.040 * (1 - k))


def nilo_working(rg, t, T=3.0):
    # tempi: scrive (0-1.30), solleva e gira la penna (1.30-1.62), carica (1.62-1.86), timbra (1.86-1.94),
    # preme (-2.16), rialza e rigira (2.16-2.50), torna a scrivere (2.50-3.0); la stella brilla e sparisce (2.70-2.95)
    hit = 1.92
    imp = math.exp(-((t - hit) / 0.06) ** 2)  # impulso dell'impatto
    lean = 5 + S(t, T, 0.0, 0.8) + 2.5 * P(t, [(0, 0), (1.62, 0), (1.80, -1.0), (1.92, 1.6), (2.2, 0.4), (2.5, 0), (T, 0)])
    rg.loc("hips", (0, 0.0, -0.004 - 0.006 * imp + S(t, T, 0.0, 0.002)))
    rg.rot("hips", 0, 0, S(t, T, 0.1, 1.0) + 3)
    rg.rot("spine_01", lean * 0.5, 0, -S(t, T, 0.0, 1.0) + 2)
    rg.rot("spine_02", lean * 0.7, 0, S(t, T, 0.2, 1.5) + 4)
    rg.rot("neck", 4, 0, 0)
    hd = lambda tt: (5 + S(tt, T, 0.1, 1.5) + 3 * math.exp(-((tt - hit) / 0.08) ** 2),
                     S(tt, T, 0.0, 1.5), 7 + S(tt, T, 0.0, 3.0))
    rg.rot("head", *hd(t))
    # spalle in avanti (protrazione): i bracci corti del chibi arrivano al blocco senza attraversare il petto
    rg.rot("L_clavicle", 0, 0, -16)
    rg.rot("R_clavicle", 0, 0, 22 + 6 * P(t, [(0, 0), (1.62, 0.3), (1.84, 1), (2.14, 1), (2.4, 0), (T, 0)]))
    secondary(rg, t, hd, T)
    rg.update()
    plant_feet(rg)
    place_item(rg, "notepad", (0.085, -0.275, 0.515 - 0.010 * imp + S(t, T, 0.5, 0.002)),
               tilt=PAD_WRITE["tilt"] + S(t, T, 0.3, 1.2) + 4 * imp, yaw=PAD_WRITE["yaw"])
    # penna: rotazione (twirl) attorno alla presa; w = 0 scrive con la punta, 1 timbra con la stella
    tw = 180 * win(t, 1.42, 1.66) - 180 * win(t, 2.28, 2.52)
    pen_twirl(rg, tw)
    rg.update()
    w = tw / 180.0
    u, v, lift = nilo_pen_path(rg, t)
    nrm = item_normal(rg, "notepad")
    app = Vector(APP_WRITE).normalized() * (1 - w) + (nrm + Vector(APP_STAMP)).normalized() * w
    eff = lambda r: pen_tip(r) * (1 - w) + pen_stamp(r) * w
    # a meta' giravolta l'effettore e' vicino alla presa: si alza la mano (niente mano sul blocco)
    reach_tool(rg, "R", eff, note_pt(rg, u, v, lift + 0.003 * w + 0.085 * math.sin(math.pi * w)), POLE_NILO, app)
    # stella: compare all'impatto con un rimbalzo, poi brilla e sparisce prima del loop
    sc = P(t, [(0, 0), (1.92, 0), (1.95, 1.35), (2.05, 0.92), (2.14, 1.0), (2.70, 1.0), (2.84, 1.25), (2.96, 0.0), (T, 0)]) if t >= 1.92 else 0.0
    sc = sc if t < 2.96 else 0.0
    mark_scale(rg, sc, spin=90 * win(t, 2.70, 2.96))
    return dict(focused=1.0 - 0.6 * imp, surprised=0.25 * imp, happy=0.45 * win(t, 1.96, 2.10) * (1 - win(t, 2.6, 2.9)),
                blink=blink_curve(t, [0.75, 2.62], T))


def nilo_talking(rg, t, T=2.4):
    base_pose(rg)
    bounce = abs(S(t, T / 4, 0.0, 1.0))
    rg.loc("hips", (0, 0, 0.003 * bounce))
    rg.rot("hips", 0, 0, S(t, T, 0.0, 2.0))
    rg.rot("spine_01", S(t, T / 2, 0.0, 1.2), 0, -S(t, T, 0.0, 2.0))
    rg.rot("spine_02", S(t, T / 2, 0.1, 1.5), 0, -S(t, T, 0.0, 2.5))
    hd = lambda tt: (S(tt, T / 2, -0.15, 4.0) + 1, S(tt, T, 0.0, 4.0), S(tt, T, 0.1, 6.0) - 3)
    rg.rot("head", *hd(t))
    rg.rot("neck", S(t, T / 2, -0.2, 1.5), 0, 0)
    # gesto "spiegazione": la mano con la penna sale davanti al petto, disegna un arco e indica lo spettatore
    up = tri3(t, [(0.0, (-30, -12, -10)), (0.6, (-55, -6, -26)), (1.2, (-62, -2, -36)), (1.8, (-48, -10, -20)), (T, (-30, -12, -10))], T)
    lo = tri3(t, [(0.0, (-46, 0, 0)), (0.6, (-76, 0, 4)), (1.2, (-60, 0, 10)), (1.8, (-70, 0, 0)), (T, (-46, 0, 0))], T)
    rg.rot3("R_arm_upper", up)
    rg.rot3("R_arm_lower", lo)
    rg.rot("R_hand", P(t, [(0, -10), (1.2, -30), (T, -10)], T), 0, S(t, T, 0.0, 12.0, 2))
    pen_twirl(rg, 0)
    secondary(rg, t, hd, T)
    plant_feet(rg)
    place_item(rg, "notepad", (0.185, -0.215 + S(t, T / 2, 0.0, 0.004), 0.470 + S(t, T, 0.0, 0.006)), tilt=-12 + S(t, T, 0.0, 3), yaw=-12)
    mark_scale(rg, 1.0)
    A_ = max(0.0, math.sin(2 * math.pi * 8 * t / T)) ** 1.2
    O_ = max(0.0, math.sin(2 * math.pi * 6 * t / T + 1.9)) ** 1.5 * (1 - A_)
    return dict(viseme_A=A_ * 0.85, viseme_O=O_ * 0.85, viseme_closed=max(0.0, 1 - A_ - O_) * 0.6, happy=0.3,
                blink=blink_curve(t, [1.3], T))


def nilo_waiting(rg, t, T=4.0):
    look = P(t, [(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)], T)
    eyes = P(t, [(0.0, 0.0), (1.40, 0.0), (1.62, 1.0), (3.20, 1.0), (3.55, 0.0), (T, 0.0)], T)
    nilo_base(rg)
    rg.loc("hips", (0, 0, 0.0025 * S(t, T, 0.0, 1.0)))
    rg.rot("hips", 0, 0, -8 + 6 * look + S(t, T, 0.0, 1.0))
    rg.rot("spine_01", 2 * (1 - look), 0, 2 * look)
    rg.rot("spine_02", S(t, T, 0.0, 1.0) + 3 * (1 - look), 0, 5 - 4 * look)

    def hd(tt):
        lk = P(tt, [(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)], T)
        return (7 * (1 - lk) - 3 * lk + S(tt, T / 2, 0.0, 1.0), 3 * (1 - lk) - 8 * lk, 14 * (1 - lk) + 3 * lk)
    rg.rot("neck", 3 * (1 - look), 0, 0)
    rg.rot("head", *hd(t))
    secondary(rg, t, hd, T)
    busy = 1.0 - look
    ft = max(0.0, math.sin(2 * math.pi * 4 * t / T)) ** 1.5 * busy
    plant_feet(rg, lift=(0.0, 0.012 * ft), toe=(0.0, 18 * ft))
    rg.rot("L_clavicle", 0, 0, -8 * busy)
    rg.rot("R_clavicle", 0, 0, 14 * busy)
    place_item(rg, "notepad", (0.090, -0.270, 0.495 + S(t, T, 0.0, 0.003) - 0.015 * look), tilt=-30 + 6 * look, yaw=-10)
    pen_twirl(rg, 0)
    rg.update()
    tap = max(0.0, math.sin(2 * math.pi * 8 * t / T)) ** 2 * busy
    nilo_write(rg, -0.048, -0.020, 0.002 + 0.012 * (1 - tap) + 0.030 * look)
    mark_scale(rg, 1.0)
    return dict(focused=0.30 * busy, happy=0.40 * look, surprised=0.25 * max(0.0, eyes - look) * 2.0,
                look_R=0.95 * eyes * (1 - look * 0.85), look_up=0.85 * eyes * (1 - look * 0.9),
                blink=blink_curve(t, [0.8, 2.75], T), viseme_closed=0.5 * busy)


def nilo_celebrate(rg, t, T=2.2):
    dz = P(t, [(0.0, 0.0), (0.30, -0.050), (0.46, 0.02), (0.62, 0.14), (0.80, 0.16), (0.98, 0.05), (1.06, -0.040), (1.22, 0.010), (1.45, 0.0), (T, 0.0)])
    base_pose(rg, hips_dz=dz)
    lean = P(t, [(0.0, 0), (0.30, 10), (0.5, -7), (0.8, -6), (1.06, 9), (1.3, -2), (T, 0)])
    rg.rot("spine_01", lean * 0.6, 0, P(t, [(0.3, 0), (0.7, 7), (1.2, -5), (T, 0)]))
    rg.rot("spine_02", lean * 0.7, 0, P(t, [(0.3, 0), (0.7, 6), (1.2, -4), (T, 0)]))
    hd = lambda tt: (P(tt, [(0, 0), (0.30, 8), (0.55, -10), (0.9, -8), (1.06, 6), (1.4, -3), (T, 0)]),
                     P(tt, [(0, 0), (0.8, -7), (1.4, 5), (T, 0)]), P(tt, [(0, 0), (0.7, 10), (1.2, -8), (T, 0)]))
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, P(t, [(0.0, 0), (0.55, 12), (1.06, -3), (T, 0)]))
    rg.rot("R_clavicle", 0, 0, P(t, [(0.0, 0), (0.55, -12), (1.06, 3), (T, 0)]))
    secondary(rg, t, hd, None)
    ARM_KEYS = [(0.0, (-0.38, 0.04, -0.92)), (0.30, (-0.40, 0.42, -0.81)), (0.52, (-0.70, -0.28, 0.66)), (0.8, (-0.74, -0.18, 0.64)),
                (1.06, (-0.64, -0.26, -0.72)), (1.4, (-0.72, -0.22, 0.66)), (1.8, (-0.44, -0.12, 0.42)), (T, (-0.38, 0.04, -0.92))]
    FORE_KEYS = [(0.0, (-0.34, -0.22, -0.91)), (0.30, (-0.30, 0.36, -0.82)), (0.52, (-0.66, -0.20, 0.72)), (0.8, (-0.74, -0.16, 0.65)),
                 (1.06, (-0.58, -0.40, -0.70)), (1.4, (-0.72, -0.20, 0.66)), (1.8, (-0.40, -0.30, 0.20)), (T, (-0.34, -0.22, -0.91))]
    aim_arm(rg, "R", tri_vec(t, ARM_KEYS), tri_vec(t, FORE_KEYS))
    air = P(t, [(0.0, 0.0), (0.46, 0.0), (0.62, 0.14), (0.80, 0.16), (0.98, 0.06), (1.06, 0.0), (T, 0.0)])
    lift = max(0.0, air) * 0.55
    plant_feet(rg, lift=(lift, lift * 1.15), toe=(lift * 120, lift * 90))
    # il blocco note sale accanto alla testa, mostrato allo spettatore (recensione con 4 stelle!)
    cx = P(t, [(0.0, 0.185), (0.30, 0.20), (0.55, 0.33), (0.8, 0.34), (1.06, 0.30), (1.5, 0.33), (T, 0.185)])
    cy = P(t, [(0.0, -0.215), (0.30, -0.20), (0.55, -0.16), (0.8, -0.16), (1.06, -0.18), (1.5, -0.16), (T, -0.215)])
    cz = P(t, [(0.0, 0.47), (0.30, 0.45), (0.55, 0.74), (0.8, 0.76), (1.06, 0.66), (1.5, 0.74), (1.9, 0.62), (T, 0.47)])
    tl = P(t, [(0.0, -12), (0.55, 10), (0.8, 8), (1.5, 8), (T, -12)])
    place_item(rg, "notepad", (cx, cy, cz), tilt=tl, yaw=-12 + S(t, 0.4, 0.0, 5.0) * (1 if 0.8 < t < 1.9 else 0),
               roll=P(t, [(0.0, 0), (0.55, 10), (1.5, 8), (T, 0)]), pole=(0.9, 0.3, -0.3))
    pen_twirl(rg, 0)
    mark_scale(rg, 1.0)
    return dict(happy=P(t, [(0, 0), (0.25, 0.2), (0.5, 1.0), (T - 0.3, 1.0), (T, 0.8)]), viseme_A=P(t, [(0.45, 0), (0.6, 0.8), (0.9, 0.8), (1.1, 0)]))


def nilo_error(rg, t, T=2.6):
    """Errore: sussulto, guarda il blocco, cancella di fretta con la penna (zig-zag), scuote la testa, sospira."""
    jolt = P(t, [(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (T, 0.0)], T)
    scr = P(t, [(0.0, 0.0), (0.95, 0.0), (1.15, 1.0), (1.85, 1.0), (2.10, 0.0), (T, 0.0)], T)
    nilo_base(rg)
    rg.loc("hips", (0, 0.004 * jolt, -0.006 + 0.010 * jolt))
    rg.rot("hips", -2 * jolt, 0, 0)
    slump = 1.0 - max(0.0, jolt)
    rg.rot("spine_01", 6 * slump - 8 * jolt + 2 * scr, 0, 0)
    rg.rot("spine_02", 7 * slump - 8 * jolt + 3 * scr, 0, 2 * scr)
    shake = lambda tt: 14 * math.sin(2 * math.pi * 3.0 * (tt - 0.40)) * math.exp(-(tt - 0.40) * 2.4) if 0.40 < tt < 1.0 else 0.0

    def hd(tt):
        j = P(tt, [(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (T, 0.0)], T)
        sc = P(tt, [(0.0, 0.0), (0.95, 0.0), (1.15, 1.0), (1.85, 1.0), (2.10, 0.0), (T, 0.0)], T)
        return (5 * (1 - max(0.0, j)) - 8 * j + 1 * sc, 0, shake(tt) + 7 * sc + 4 * math.sin(2 * math.pi * 2.0 * tt) * sc)
    rg.rot("neck", 4 * slump - 4 * jolt, 0, 0)
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, 12 * jolt - 4 * slump)
    rg.rot("R_clavicle", 0, 0, -12 * jolt + 4 * slump)
    secondary(rg, t, hd, T)
    plant_feet(rg, spread=(0.01 * jolt, 0.01 * jolt))
    tr = 0.004 * math.sin(2 * math.pi * 11 * t) * max(0.0, jolt)
    rg.rot("L_clavicle", 0, 0, 12 * jolt - 4 * slump - 16 * scr)
    rg.rot("R_clavicle", 0, 0, -12 * jolt + 4 * slump + 22 * scr)
    place_item(rg, "notepad", (0.15 - 0.065 * scr + tr, -0.24 - 0.03 * scr + 0.01 * jolt, 0.47 + 0.03 * scr + 0.05 * jolt + tr),
               tilt=-16 + 14 * jolt - 16 * scr, yaw=-12 + 2 * scr)
    pen_twirl(rg, 0)
    rg.update()
    # braccio destro: posa bassa (base_pose) <-> cancellatura a zig-zag sul blocco
    qa = arm_quats(rg, "R")
    k = ((t - 1.0) / 0.85) if 1.0 < t < 1.85 else (0.0 if t <= 1.0 else 1.0)
    u = -0.062 + 0.060 * k
    v = -0.012 + 0.012 * math.sin(2 * math.pi * 6 * k)
    nilo_write(rg, u, v, 0.004)
    qb = arm_quats(rg, "R")
    set_arm_quats(rg, qa, qb, scr)
    mark_scale(rg, 1.0)
    return dict(surprised=max(0.0, jolt) * 0.95, worried=min(1.0, 0.7 + 0.3 * scr) * (1 - max(0.0, jolt) * 0.7),
                focused=0.4 * scr, viseme_closed=0.5 * scr, blink=blink_curve(t, [2.2], T))


NILO = ClipSet({
    "idle": (3.2, nilo_idle, True, "hand"),
    "working": (3.0, nilo_working, True, "hand"),
    "talking": (2.4, nilo_talking, True, "hand"),
    "waiting": (4.0, nilo_waiting, True, "hand"),
    "celebrate": (2.2, nilo_celebrate, False, "hand"),
    "error": (2.6, nilo_error, True, "hand"),
}, scaled_bones=("stamp_mark",))


SETS = {"notepad_stamp": NILO}

# v3 (eroi): Kai supereroe con ologramma da polso e mantello (anim_hero.py)
from anim_hero import HERO as _HERO
SETS["hero_holo"] = _HERO
# v3 (eroi): Nilo, Mira e Orso (anim_cast.py)
from anim_cast import SETS as _CAST
SETS.update(_CAST)
# seconda ondata: Teo, Iris, Sole, Gus, Rio, Lin, Ada, Vera (anim_wave2.py)
from anim_wave2 import SETS as _WAVE2
SETS.update(_WAVE2)
# terza ondata: Pia, Eco, Dario, Nina, Bruno, Zeno (anim_wave3.py)
from anim_wave3 import SETS as _WAVE3
SETS.update(_WAVE3)


def clip_set(cfg):
    name = cfg.get("animations", "standard")
    if name == "standard":
        return A.CLIPS
    return SETS[name]
