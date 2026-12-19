"""Clip dei personaggi eroe Nilo, Mira e Orso (v3): stessi 6 nomi e stesse regole di animations.py / anim_hero.py
(Catmull-Rom, follow-through dei capelli, IK a 2 ossa, piedi piantati, loop puliti, `celebrate` una volta che finisce
in posa da eroe).

Sistemi comuni:
- `chain_wind`: catene di stoffa (sciarpa di Nilo, mantellina di Mira) orientate in ASSOLUTO (gravita' + vento)
  come il mantello di Kai: pendono anche quando il busto si piega, svolazzano a onda lungo la catena.
- `fist_on_hip`: pugno sul fianco (posa da eroe) che segue il bacino anche nei salti.

Set: `hero_nilo` (blocco olografico a fumetto, penna di luce a scomparsa, timbro sulle nocche), `hero_mira`
(giornale olografico + tazza luminosa), `hero_orso` (schedario volante + lente + scheda)."""
import math
from mathutils import Vector, Matrix, Euler, Quaternion
from animations import cr, tri3, S, blink_curve, secondary, plant_feet, place_item, item_world, item_normal, \
    reach_tool, arm_quats, set_arm_quats, aim_arm, tri_vec, POLE_DRAW
from anim_hero import stance, right_relaxed
from shared.rig import arm_points
import animations as A


def P(t, keys, T=None):
    return cr(t, keys, T)


def ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def win(t, a, b):
    return ease((t - a) / max(1e-6, b - a))


# ------------------------------------------------------------------ sistemi comuni
def chain_wind(rg, bones, t, T=None, billow=0.0, sway=0.0, flutter=1.0, speed=1.0, rest=None, twist=0.0, base="spine_02",
               amp=(1.2, 1.3, 0.6, 0.9), side=0.0):
    """Catena di stoffa orientata in assoluto. billow (gradi, >0 = si solleva all'indietro), sway (gradi, >0 = verso
    la sinistra del personaggio, +X, ruotando attorno alla verticale), side (gradi, >0 = la catena si alza di lato
    verso +X, attorno all'asse Y), flutter = ampiezza dello svolazzo, speed = cicli per periodo (intero nei loop).
    Ruota con l'imbardata del busto."""
    rg.update()
    Rs = rg.bones[base].matrix.to_3x3().normalized() @ rg.rest[base].inverted()
    v = Rs @ Vector((0, 1, 0))
    yaw = math.atan2(-v.x, v.y)
    Rz = Matrix.Rotation(yaw, 3, "Z")
    rest = rest or [0.0] * len(bones)
    for i, b in enumerate(bones):
        ph = 0.13 * i
        if T:
            w1 = math.sin(2 * math.pi * (speed * t / T - ph))
            w2 = math.sin(2 * math.pi * (speed * 2 * t / T - ph * 1.6 + 0.3))
        else:
            w1 = math.sin(2 * math.pi * (t * speed - ph))
            w2 = math.sin(2 * math.pi * (t * speed * 2 - ph * 1.6 + 0.3))
        rx = rest[i] + billow * (0.50 + 0.35 * i) + flutter * (amp[0] + amp[1] * i) * w1
        rz = -sway * (0.45 + 0.30 * i) + flutter * (amp[2] + amp[3] * i) * w2
        ry = twist * (0.3 + 0.4 * i) + flutter * 1.0 * i * w2 - side * (0.55 + 0.30 * i)
        R = Rz @ Euler((math.radians(rx), math.radians(ry), math.radians(rz)), "XYZ").to_matrix() @ rg.rest[b]
        rg.orient(b, R)
        rg.update()


def fist_on_hip(rg, side, w):
    """Braccio `side` dal suo stato attuale al pugno sul fianco (slerp), il fianco segue il bacino."""
    s = 1 if side == "L" else -1
    qa = arm_quats(rg, side)
    S_, E_, W_, T_, d = arm_points(side)
    hips = rg.bones["hips"].matrix @ rg.rest4["hips"].inverted()
    rg.ik2(f"{side}_arm_upper", f"{side}_arm_lower", hips @ Vector((0.228 * s, 0.004, 0.452)), (1.0 * s, 0.30, -0.10),
           (E_ - S_).length, (W_ - E_).length)
    rg.aim(f"{side}_hand", hips.to_3x3() @ Vector((-0.30 * s, 0.18, -0.94)))
    rg.update()
    qb = arm_quats(rg, side)
    set_arm_quats(rg, qa, qb, w)


def jump_curve(t, k=1.0):
    """Bacino nel salto da eroe (carica, stacco, volo, atterraggio ammortizzato, posa)."""
    return P(t, [(0.0, 0.0), (0.28, -0.036), (0.44, 0.02), (0.60, 0.15 * k), (0.78, 0.17 * k), (0.96, 0.05), (1.06, -0.030),
                 (1.24, -0.002), (1.50, -0.004), (9.0, -0.004)])


def jump_feet(rg, t, spread_end=0.022):
    air = P(t, [(0.0, 0.0), (0.46, 0.0), (0.62, 0.15), (0.80, 0.17), (0.98, 0.06), (1.06, 0.0), (9.0, 0.0)])
    lift = max(0.0, air) * 0.55
    spread = P(t, [(0.0, 0.016), (0.9, 0.016), (1.06, spread_end), (9.0, spread_end)])
    plant_feet(rg, lift=(lift, lift * 1.15), toe=(lift * 120, lift * 90), spread=(spread, spread))


def talk_mouth(t, T, k1=7, k2=5):
    A_ = max(0.0, math.sin(2 * math.pi * k1 * t / T)) ** 1.2
    O_ = max(0.0, math.sin(2 * math.pi * k2 * t / T + 1.9)) ** 1.5 * (1 - A_)
    return dict(viseme_A=A_ * 0.85, viseme_O=O_ * 0.85, viseme_closed=max(0.0, 1 - A_ - O_) * 0.6)


# ===================================================================================================== NILO
SCARF = ("scarf_01", "scarf_02", "scarf_03")
NOTE_FRONT = -0.0040        # davanti alla pagina di luce (raggio della punta + gioco)
U0, U1 = -0.052, -0.010     # righe scritte (lato della mano destra)
APP_WRITE = (-0.80, -0.10, 0.45)
APP_STAMP = (-0.40, 0.35, 0.25)
PAD_WRITE = dict(tilt=-32.0, yaw=-10.0)
POLE_NILO = POLE_DRAW


def pen_tip(rg):
    return rg.bones["pen"].tail.copy()


def stamp_face(rg):
    return rg.bones["stamp"].tail.copy()


def pen_scale(rg, s):
    s = max(0.001, s)
    rg.bones["pen"].scale = (s, s, s)


def mark_scale(rg, s, spin=0.0):
    pb = rg.bones["stamp_mark"]
    s = max(0.001, s)
    pb.scale = (s, s, s)
    pb.rotation_quaternion = Quaternion((0, 1, 0), math.radians(spin))


def note_pt(rg, u, v, lift=0.0):
    return item_world(rg, "notepad", (u, NOTE_FRONT - lift, v))


def nilo_write(rg, u, v, lift=0.0):
    reach_tool(rg, "R", pen_tip, note_pt(rg, u, v, lift), POLE_NILO, APP_WRITE)


def nilo_scarf(rg, t, T=None, billow=0.0, sway=0.0, flutter=1.6, speed=1, twist=0.0):
    """Sciarpa: di base svolazza di lato (verso la sinistra del personaggio) e si incurva lungo la catena; billow e
    sway si sommano alla posa di base."""
    chain_wind(rg, SCARF, t, T, billow=6.0 + billow, sway=40.0 + sway, flutter=flutter, speed=speed, twist=twist,
               rest=(-2.0, 10.0, 22.0), amp=(1.6, 1.8, 1.0, 1.4), side=22.0 + sway * 0.6)


def nilo_idle(rg, t, T=3.2):
    """Respiro fiero, piedi larghi, blocco di luce sollevato sul fianco sinistro; ogni tanto ci butta un occhio."""
    look = P(t, [(0, 0), (1.5, 0), (1.9, 1), (2.5, 1), (2.9, 0), (T, 0)], T)
    sp = stance(rg, dz=S(t, T, 0.0, 0.0035))
    rg.rot("hips", 0, S(t, T, 0.25, 1.0), S(t, T, 0.0, 1.5))
    rg.rot("spine_01", -2.5 + S(t, T, -0.1, 1.0) + 1.5 * look, 0, -S(t, T, 0.0, 1.0))
    rg.rot("spine_02", -3.0 + S(t, T, -0.2, 1.4) + 2.0 * look, 0, -S(t, T, 0.0, 0.8) + 3 * look)
    hd = lambda tt: (-3.0 + S(tt, T, -0.3, 1.8) + 9 * P(tt, [(0, 0), (1.5, 0), (1.9, 1), (2.5, 1), (2.9, 0), (T, 0)], T),
                     S(tt, T, 0.1, 2.0), 5.0 + S(tt, T, 0.0, 3.0) + 9 * P(tt, [(0, 0), (1.5, 0), (1.9, 1), (2.5, 1), (2.9, 0), (T, 0)], T))
    rg.rot("neck", S(t, T, -0.3, 0.8), 0, 0)
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, S(t, T, 0.0, 1.0))
    rg.rot("R_clavicle", 0, 0, -S(t, T, 0.0, 1.0) - 2)
    right_relaxed(rg, S(t, T, -0.2, 1.5))
    secondary(rg, t, hd, T)
    plant_feet(rg, spread=(sp, sp))
    place_item(rg, "notepad", (0.185, -0.215 + S(t, T, 0.0, 0.004), 0.470 + S(t, T, -0.2, 0.005) + 0.02 * look),
               tilt=-14 + S(t, T, 0.1, 1.5) - 10 * look, yaw=-12 - 8 * look)
    pen_scale(rg, 1.0)
    mark_scale(rg, 1.0)
    nilo_scarf(rg, t, T)
    return dict(blink=blink_curve(t, [0.9], T), happy=0.18 * (1 - look), focused=0.25 * look, look_L=0.35 * look)


def nilo_pen_path(rg, t):
    """Penna/timbro sulla pagina nel loop di `working`: (u, v, sollevamento) in coordinate del blocco."""
    mx, mz = rg.arm["stamp_mark_local"][0], rg.arm["stamp_mark_local"][2]
    if t < 1.30:
        k = t / 1.30
        if k < 0.44:
            kk = k / 0.44
            return (U0 + (U1 - U0) * kk + 0.004 * math.sin(2 * math.pi * 7 * kk), 0.003 + 0.004 * math.sin(2 * math.pi * 5 * kk),
                    0.006 * max(0.0, math.sin(2 * math.pi * 4 * kk)) ** 4)
        if k < 0.56:
            kk = (k - 0.44) / 0.12
            e = ease(kk)
            return (U1 - (U1 - U0) * e, 0.003 - 0.012 * e, 0.020 * math.sin(math.pi * kk))
        kk = (k - 0.56) / 0.44
        return (U0 + (U1 - U0) * kk + 0.004 * math.sin(2 * math.pi * 7 * kk), -0.009 + 0.004 * math.sin(2 * math.pi * 5 * kk),
                0.006 * max(0.0, math.sin(2 * math.pi * 4 * kk)) ** 4)
    if t < 1.92:
        k = win(t, 1.40, 1.75)
        lift = P(t, [(1.30, 0.0), (1.42, 0.060), (1.62, 0.066), (1.84, 0.075), (1.92, 0.0)])
        return (U1 + (mx - U1) * k, -0.009 + (mz + 0.009) * k, max(0.0, lift))
    if t < 2.16:
        return (mx, mz, 0.0)
    if t < 2.62:
        k = win(t, 2.20, 2.55)
        return (mx + (U0 - mx) * k, mz + (0.003 - mz) * k, max(0.0, P(t, [(2.16, 0.0), (2.28, 0.060), (2.50, 0.050), (2.62, 0.040)])))
    k = win(t, 2.62, 2.96)
    return (U0, 0.003, 0.040 * (1 - k))


def nilo_working(rg, t, T=3.0):
    """Scrive la recensione sul blocco di luce, ritira la penna, TIMBRA con le nocche del guanto (stella di luce),
    riapre la penna e riprende a scrivere."""
    hit = 1.92
    imp = math.exp(-((t - hit) / 0.06) ** 2)
    lean = 5 + S(t, T, 0.0, 0.8) + 2.5 * P(t, [(0, 0), (1.62, 0), (1.80, -1.0), (1.92, 1.6), (2.2, 0.4), (2.5, 0), (T, 0)])
    sp = stance(rg, dz=-0.004 - 0.006 * imp + S(t, T, 0.0, 0.002), spread=0.012)
    rg.rot("hips", 0, 0, S(t, T, 0.1, 1.0) + 3)
    rg.rot("spine_01", lean * 0.5, 0, -S(t, T, 0.0, 1.0) + 2)
    rg.rot("spine_02", lean * 0.7, 0, S(t, T, 0.2, 1.5) + 4)
    rg.rot("neck", 4, 0, 0)
    hd = lambda tt: (5 + S(tt, T, 0.1, 1.5) + 3 * math.exp(-((tt - hit) / 0.08) ** 2), S(tt, T, 0.0, 1.5), 7 + S(tt, T, 0.0, 3.0))
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, -16)
    rg.rot("R_clavicle", 0, 0, 22 + 6 * P(t, [(0, 0), (1.62, 0.3), (1.84, 1), (2.14, 1), (2.4, 0), (T, 0)]))
    secondary(rg, t, hd, T)
    rg.update()
    plant_feet(rg, spread=(sp, sp))
    place_item(rg, "notepad", (0.085, -0.275, 0.515 - 0.010 * imp + S(t, T, 0.5, 0.002)),
               tilt=PAD_WRITE["tilt"] + S(t, T, 0.3, 1.2) + 4 * imp, yaw=PAD_WRITE["yaw"])
    # w = 0 scrive con la punta della penna, 1 timbra con le nocche (la penna si ritira nel pugno)
    w = win(t, 1.42, 1.66) * (1 - win(t, 2.28, 2.52))
    pen_scale(rg, 1.0 - 0.78 * w)
    rg.update()
    u, v, lift = nilo_pen_path(rg, t)
    nrm = item_normal(rg, "notepad")
    app = Vector(APP_WRITE).normalized() * (1 - w) + (nrm + Vector(APP_STAMP)).normalized() * w
    eff = lambda r: pen_tip(r) * (1 - w) + stamp_face(r) * w
    reach_tool(rg, "R", eff, note_pt(rg, u, v, lift + 0.004 * w + 0.085 * math.sin(math.pi * w)), POLE_NILO, app)
    sc = P(t, [(0, 0), (1.92, 0), (1.95, 1.20), (2.05, 0.94), (2.14, 1.0), (2.70, 1.0), (2.84, 1.15), (2.96, 0.0), (T, 0)]) if t >= 1.92 else 0.0
    sc = sc if t < 2.96 else 0.0
    mark_scale(rg, sc, spin=90 * win(t, 2.70, 2.96))
    nilo_scarf(rg, t, T, billow=4 * imp, flutter=1.4)
    return dict(focused=1.0 - 0.6 * imp, surprised=0.25 * imp, happy=0.45 * win(t, 1.96, 2.10) * (1 - win(t, 2.6, 2.9)),
                blink=blink_curve(t, [0.75, 2.62], T))


def nilo_talking(rg, t, T=2.4):
    """Racconta la recensione: la mano con la penna disegna un arco e indica lo spettatore, il blocco resta mostrato."""
    sp = stance(rg)
    bounce = abs(S(t, T / 4, 0.0, 1.0))
    rg.loc("hips", (0, 0, -0.010 + 0.003 * bounce))
    rg.rot("hips", 0, 0, S(t, T, 0.0, 2.0))
    rg.rot("spine_01", -1.5 + S(t, T / 2, 0.0, 1.2), 0, -S(t, T, 0.0, 2.0))
    rg.rot("spine_02", -2.0 + S(t, T / 2, 0.1, 1.5), 0, -S(t, T, 0.0, 2.5))
    hd = lambda tt: (S(tt, T / 2, -0.15, 4.0) - 1, S(tt, T, 0.0, 4.0), S(tt, T, 0.1, 6.0) - 3)
    rg.rot("head", *hd(t))
    rg.rot("neck", S(t, T / 2, -0.2, 1.5), 0, 0)
    up = tri3(t, [(0.0, (-30, -12, -10)), (0.6, (-55, -6, -26)), (1.2, (-62, -2, -36)), (1.8, (-48, -10, -20)), (T, (-30, -12, -10))], T)
    lo = tri3(t, [(0.0, (-46, 0, 0)), (0.6, (-76, 0, 4)), (1.2, (-60, 0, 10)), (1.8, (-70, 0, 0)), (T, (-46, 0, 0))], T)
    rg.rot3("R_arm_upper", up)
    rg.rot3("R_arm_lower", lo)
    rg.rot("R_hand", P(t, [(0, -10), (1.2, -30), (T, -10)], T), 0, S(t, T, 0.0, 12.0, 2))
    secondary(rg, t, hd, T)
    plant_feet(rg, spread=(sp, sp))
    place_item(rg, "notepad", (0.195, -0.215 + S(t, T / 2, 0.0, 0.004), 0.470 + S(t, T, 0.0, 0.006)), tilt=-12 + S(t, T, 0.0, 3), yaw=-12)
    pen_scale(rg, 1.0)
    mark_scale(rg, 1.0)
    nilo_scarf(rg, t, T)
    return dict(**talk_mouth(t, T, 8, 6), happy=0.3, blink=blink_curve(t, [1.3], T))


def nilo_waiting(rg, t, T=4.0):
    """Picchietta la penna sul blocco, poi gli occhi vanno alla camera, la testa segue: 'tocca a te'."""
    look = P(t, [(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)], T)
    eyes = P(t, [(0.0, 0.0), (1.40, 0.0), (1.62, 1.0), (3.20, 1.0), (3.55, 0.0), (T, 0.0)], T)
    sp = stance(rg, dz=0.0025 * S(t, T, 0.0, 1.0))
    rg.rot("hips", 0, 0, -8 + 6 * look + S(t, T, 0.0, 1.0))
    rg.rot("spine_01", 2 * (1 - look) - 1.5 * look, 0, 2 * look)
    rg.rot("spine_02", S(t, T, 0.0, 1.0) + 3 * (1 - look) - 2 * look, 0, 5 - 4 * look)

    def hd(tt):
        lk = P(tt, [(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)], T)
        return (7 * (1 - lk) - 4 * lk + S(tt, T / 2, 0.0, 1.0), 3 * (1 - lk) - 8 * lk, 14 * (1 - lk) + 3 * lk)
    rg.rot("neck", 3 * (1 - look), 0, 0)
    rg.rot("head", *hd(t))
    secondary(rg, t, hd, T)
    busy = 1.0 - look
    ft = max(0.0, math.sin(2 * math.pi * 4 * t / T)) ** 1.5 * busy
    plant_feet(rg, lift=(0.0, 0.012 * ft), toe=(0.0, 18 * ft), spread=(sp, sp))
    rg.rot("L_clavicle", 0, 0, -16 * busy - 4 * look)
    rg.rot("R_clavicle", 0, 0, 22 * busy + 6 * look)
    place_item(rg, "notepad", (0.085, -0.275, 0.505 + S(t, T, 0.0, 0.003) - 0.010 * look), tilt=PAD_WRITE["tilt"] + 4 * look,
               yaw=PAD_WRITE["yaw"])
    pen_scale(rg, 1.0)
    rg.update()
    tap = max(0.0, math.sin(2 * math.pi * 8 * t / T)) ** 2 * busy
    nilo_write(rg, -0.026, 0.006, 0.002 + 0.012 * (1 - tap) + 0.006 * look)
    mark_scale(rg, 1.0)
    nilo_scarf(rg, t, T, flutter=1.3)
    return dict(focused=0.30 * busy, happy=0.40 * look, surprised=0.25 * max(0.0, eyes - look) * 2.0,
                look_R=0.95 * eyes * (1 - look * 0.85), look_up=0.85 * eyes * (1 - look * 0.9),
                blink=blink_curve(t, [0.8, 2.75], T), viseme_closed=0.5 * busy)


def nilo_celebrate(rg, t, T=2.4):
    """Posa da eroe: si carica, salta col blocco di luce alzato (cinque stelle!), atterra a gambe larghe con il pugno
    destro sul fianco (penna ritirata) e il blocco sollevato accanto alla testa, sciarpa gonfiata dal vento."""
    dz = jump_curve(t)
    rg.loc("hips", (0, 0, dz - 0.010))
    lean = P(t, [(0.0, 0), (0.28, 12), (0.5, -8), (0.8, -6), (1.06, 9), (1.32, -5), (1.8, -4.5), (T, -4.5)])
    tw = P(t, [(0.3, 0), (0.7, 7), (1.2, -5), (1.6, -3), (T, -3)])
    rg.rot("hips", 0, 0, P(t, [(0, 0), (1.2, 0), (1.6, 5), (T, 5)]))
    rg.rot("spine_01", lean * 0.6, 0, tw)
    rg.rot("spine_02", lean * 0.7, 0, tw * 0.8)
    hd = lambda tt: (P(tt, [(0, 0), (0.28, 9), (0.55, -9), (0.9, -7), (1.06, 6), (1.4, -6), (T, -6)]),
                     P(tt, [(0, 0), (0.8, -6), (1.4, 3), (T, 3)]),
                     P(tt, [(0, 0), (0.7, 10), (1.2, -6), (1.6, 6), (T, 6)]))
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, P(t, [(0.0, 0), (0.55, 12), (1.06, 3), (1.4, 10), (T, 10)]))
    rg.rot("R_clavicle", 0, 0, P(t, [(0.0, 0), (0.55, -6), (1.06, 3), (1.4, -2), (T, -2)]))
    secondary(rg, t, hd, None)
    jump_feet(rg, t)
    cx = P(t, [(0.0, 0.185), (0.30, 0.20), (0.55, 0.33), (0.8, 0.34), (1.06, 0.31), (1.4, 0.33), (T, 0.33)])
    cy = P(t, [(0.0, -0.215), (0.30, -0.20), (0.55, -0.16), (0.8, -0.16), (1.06, -0.18), (1.4, -0.16), (T, -0.16)])
    cz = P(t, [(0.0, 0.47), (0.30, 0.45), (0.55, 0.74), (0.8, 0.76), (1.06, 0.66), (1.4, 0.74), (T, 0.74)])
    hips = rg.bones["hips"].matrix @ rg.rest4["hips"].inverted()
    off = hips.translation
    tl = P(t, [(0.0, -12), (0.55, 10), (0.8, 8), (1.5, 8), (T, 8)])
    place_item(rg, "notepad", (cx, cy, cz + off.z * 0.0), tilt=tl, yaw=-12 + S(t, 0.4, 0.0, 4.0) * (1 if 0.8 < t < 1.3 else 0),
               roll=P(t, [(0.0, 0), (0.55, 10), (1.5, 8), (T, 8)]), pole=(0.9, 0.3, -0.3))
    # braccio destro: pugno alzato nel salto, poi pugno sul fianco
    ARM = [(0.0, (-0.38, 0.04, -0.92)), (0.30, (-0.40, 0.42, -0.81)), (0.52, (-0.70, -0.28, 0.66)), (0.8, (-0.74, -0.18, 0.64)),
           (1.06, (-0.64, -0.26, -0.72)), (T, (-0.64, -0.26, -0.72))]
    FORE = [(0.0, (-0.34, -0.22, -0.91)), (0.30, (-0.30, 0.36, -0.82)), (0.52, (-0.66, -0.20, 0.72)), (0.8, (-0.74, -0.16, 0.65)),
            (1.06, (-0.58, -0.40, -0.70)), (T, (-0.58, -0.40, -0.70))]
    aim_arm(rg, "R", tri_vec(t, ARM), tri_vec(t, FORE))
    fist_on_hip(rg, "R", win(t, 0.95, 1.30))
    pen_scale(rg, 1.0 - 0.78 * win(t, 0.85, 1.10))
    mark_scale(rg, 1.0 + 0.15 * math.exp(-((t - 0.80) / 0.12) ** 2))
    billow = P(t, [(0.0, 0), (0.28, -6), (0.55, 20), (0.85, 30), (1.06, 8), (1.35, 16), (1.8, 14), (T, 14)])
    nilo_scarf(rg, t, None, billow=billow, sway=P(t, [(0, 0), (1.0, 0), (1.5, 10), (T, 10)]),
               flutter=P(t, [(0, 1.6), (0.5, 2.4), (1.3, 1.8), (T, 1.8)]), speed=1.6)
    return dict(happy=P(t, [(0, 0), (0.25, 0.2), (0.5, 1.0), (1.2, 1.0), (1.5, 0.6), (T, 0.6)]),
                viseme_A=P(t, [(0.45, 0), (0.6, 0.8), (0.9, 0.8), (1.1, 0), (T, 0.0)]),
                focused=P(t, [(0, 0), (1.3, 0), (1.6, 0.22), (T, 0.22)]))


def nilo_error(rg, t, T=2.6):
    """Errore: sussulto, la pagina di luce sfarfalla, cancella di fretta con la penna (zig-zag), scuote la testa."""
    jolt = P(t, [(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (T, 0.0)], T)
    scr = P(t, [(0.0, 0.0), (0.95, 0.0), (1.15, 1.0), (1.85, 1.0), (2.10, 0.0), (T, 0.0)], T)
    sp = stance(rg)
    rg.loc("hips", (0, 0.004 * jolt, -0.016 + 0.010 * jolt))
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
    rg.rot("L_clavicle", 0, 0, 12 * jolt - 4 * slump - 16 * scr)
    rg.rot("R_clavicle", 0, 0, -12 * jolt + 4 * slump + 22 * scr)
    right_relaxed(rg)
    secondary(rg, t, hd, T)
    plant_feet(rg, spread=(sp + 0.01 * jolt, sp + 0.01 * jolt))
    tr = 0.004 * math.sin(2 * math.pi * 11 * t) * max(0.0, jolt)
    place_item(rg, "notepad", (0.15 - 0.065 * scr + tr, -0.24 - 0.03 * scr + 0.01 * jolt, 0.47 + 0.03 * scr + 0.05 * jolt + tr),
               tilt=-16 + 14 * jolt - 16 * scr, yaw=-12 + 2 * scr)
    pen_scale(rg, 1.0)
    rg.update()
    qa = arm_quats(rg, "R")
    k = ((t - 1.0) / 0.85) if 1.0 < t < 1.85 else (0.0 if t <= 1.0 else 1.0)
    u = -0.050 + 0.050 * k
    v = -0.006 + 0.010 * math.sin(2 * math.pi * 6 * k)
    nilo_write(rg, u, v, 0.004)
    qb = arm_quats(rg, "R")
    set_arm_quats(rg, qa, qb, scr)
    # la stella sfarfalla e si spegne col sussulto, si riaccende quando ha finito di correggere
    fl = 0.5 + 0.5 * math.sin(2 * math.pi * 13 * t / T)
    mark_scale(rg, 1.0 - max(0.0, jolt) * (0.6 + 0.4 * fl) - 0.999 * scr * (1 - win(t, 2.10, 2.40)))
    nilo_scarf(rg, t, T, billow=8 * max(0.0, jolt), flutter=1.3)
    return dict(surprised=max(0.0, jolt) * 0.95, worried=min(1.0, 0.7 + 0.3 * scr) * (1 - max(0.0, jolt) * 0.7),
                focused=0.4 * scr, viseme_closed=0.5 * scr, blink=blink_curve(t, [2.2], T))


HERO_NILO = A.ClipSet({
    "idle": (3.2, nilo_idle, True, "hand"),
    "working": (3.0, nilo_working, True, "hand"),
    "talking": (2.4, nilo_talking, True, "hand"),
    "waiting": (4.0, nilo_waiting, True, "hand"),
    "celebrate": (2.4, nilo_celebrate, False, "hand"),
    "error": (2.6, nilo_error, True, "hand"),
}, scaled_bones=("stamp_mark", "pen"))

SETS = {"hero_nilo": HERO_NILO}
