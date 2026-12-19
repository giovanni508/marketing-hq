"""Libreria di animazioni procedurali per la base umanoide (clip: idle, working, talking, waiting, celebrate, error).
Ogni clip e' una funzione pose(t) campionata a 30 fps e scritta come keyframe (principi: anticipazione,
follow-through sui capelli, ease in/out con curve Catmull-Rom, loop puliti)."""
import math
import bpy
from mathutils import Vector, Matrix, Euler, Quaternion
from shared import rig
from shared.rig import arm_points, LM

FPS = 30
IDQ = Quaternion((1, 0, 0, 0))

# ------------------------------------------------------------------ curve
def cr(t, keys, period=None):
    """Catmull-Rom su [(t, v), ...]; con `period` la curva e' periodica."""
    ks = list(keys)
    if period:
        t = t % period
        ks = [(k[0] - period, k[1]) for k in ks] + ks + [(k[0] + period, k[1]) for k in ks]
    if t <= ks[0][0]:
        return ks[0][1]
    if t >= ks[-1][0]:
        return ks[-1][1]
    for i in range(len(ks) - 1):
        if ks[i][0] <= t <= ks[i + 1][0]:
            break
    t0, v0 = ks[i]
    t1, v1 = ks[i + 1]
    def tang(j):
        if j <= 0 or j >= len(ks) - 1:
            return 0.0
        return (ks[j + 1][1] - ks[j - 1][1]) / (ks[j + 1][0] - ks[j - 1][0])
    h = t1 - t0
    u = (t - t0) / h
    m0, m1 = tang(i) * h, tang(i + 1) * h
    return ((2 * u ** 3 - 3 * u ** 2 + 1) * v0 + (u ** 3 - 2 * u ** 2 + u) * m0 + (-2 * u ** 3 + 3 * u ** 2) * v1 + (u ** 3 - u ** 2) * m1)


def tri3(t, keys, period=None):
    """keys: [(t, (a,b,c)), ...] -> tripla interpolata."""
    return tuple(cr(t, [(k[0], k[1][i]) for k in keys], period) for i in range(3))


def S(t, period, phase=0.0, amp=1.0, harm=1):
    return amp * math.sin(2 * math.pi * harm * (t / period + phase))


# ------------------------------------------------------------------ rig helpers
class Rigger:
    def __init__(self, arm):
        self.arm = arm
        self.bones = arm.pose.bones
        self.rest = {b.name: b.matrix_local.to_3x3() for b in arm.data.bones}
        self.rest4 = {b.name: b.matrix_local.copy() for b in arm.data.bones}
        self.vl = bpy.context.view_layer

    def reset(self):
        for pb in self.bones:
            pb.rotation_mode = "QUATERNION"
            pb.rotation_quaternion = IDQ
            pb.location = (0, 0, 0)
            pb.scale = (1, 1, 1)

    def rot(self, bone, rx=0.0, ry=0.0, rz=0.0):
        pb = self.bones[bone]
        Rc = Euler((math.radians(rx), math.radians(ry), math.radians(rz)), "XYZ").to_matrix()
        B = self.rest[bone]
        pb.rotation_quaternion = (B.inverted() @ Rc @ B).to_quaternion()

    def rot3(self, bone, t3):
        self.rot(bone, *t3)

    def loc(self, bone, v):
        pb = self.bones[bone]
        pb.location = self.rest[bone].inverted() @ Vector(v)

    def update(self):
        self.vl.update()

    def pose_m(self, bone):  # matrice di posa nello spazio armatura
        return self.bones[bone].matrix.copy()

    def head_pos(self, bone):
        return self.bones[bone].head.copy()

    def _prop(self, bone):
        """Rotazione propagata dal genitore con L=identita'."""
        b = self.arm.data.bones[bone]
        if b.parent is None:
            return self.rest[bone]
        Rp = self.bones[b.parent.name].matrix.to_3x3().normalized()
        Rpr = self.rest[b.parent.name]
        return Rp @ Rpr.inverted() @ self.rest[bone]

    def orient(self, bone, R_des):
        P = self._prop(bone)
        self.bones[bone].rotation_quaternion = (P.inverted() @ R_des).to_quaternion()

    def aim(self, bone, direction):
        P = self._prop(bone)
        y0 = P @ Vector((0, 1, 0))
        q = y0.rotation_difference(Vector(direction).normalized())
        A = q.to_matrix() @ P
        self.bones[bone].rotation_quaternion = (P.inverted() @ A).to_quaternion()

    def ik2(self, upper, lower, target, pole, l1, l2, extra=None):
        """IK a 2 ossa su `upper`/`lower`; l2 = distanza giunto->effettore. Ritorna posizione gomito."""
        self.update()
        S = self.head_pos(upper)
        T = Vector(target)
        d = T - S
        dist = min(max(d.length, 1e-4), (l1 + l2) * 0.999)
        dirv = d.normalized()
        a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
        h = math.sqrt(max(l1 * l1 - a * a, 0.0))
        pp = Vector(pole) - dirv * Vector(pole).dot(dirv)
        pp = pp.normalized() if pp.length > 1e-5 else Vector((0, 0, 1))
        E = S + dirv * a + pp * h
        self.aim(upper, E - S)
        self.update()
        eff = S + dirv * dist
        self.aim(lower, eff - E if (eff - E).length > 1e-5 else (T - E))
        self.update()
        return E


# ------------------------------------------------------------------ geometria del tablet / stilo
def tablet_world(rg, p_local):
    arm = rg.arm
    to_rest = Matrix([arm["tablet_to_rest"][i * 4:(i + 1) * 4] for i in range(4)])
    pbm = rg.bones["tablet"].matrix @ rg.rest4["tablet"].inverted()
    return pbm @ (to_rest @ Vector(p_local))


# ------------------------------------------------------------------ posa base
CARRY = {"L_arm_upper": (-32, 0, 30), "L_arm_lower": (-78, 0, 14), "L_hand": (-10, 0, 0)}
LEG_L, LEG_R = 0.165, 0.14
POLE_L = (0.85, 0.15, -0.55)   # gomiti in fuori: gli avambracci passano davanti al grembiule
POLE_R = (-0.85, 0.15, -0.55)
POLE_DRAW = (-1.0, 0.45, -0.10)  # disegno sul tablet: gomito ben aperto di lato


def place_tablet(rg, center, tilt=-15.0, yaw=0.0, roll=0.0, hand="L"):
    """Posiziona il tablet nello spazio (centro, inclinazione) risolvendo l'IK del braccio che lo regge."""
    arm = rg.arm
    to_rest = Matrix([arm["tablet_to_rest"][i * 4:(i + 1) * 4] for i in range(4)])
    R_tab_rest = to_rest.to_3x3()
    c_rest = to_rest @ Vector((0, 0, 0))
    hb = f"{hand}_hand"
    Rhr = rg.rest[hb]
    hr = rg.rest4[hb].translation
    R_des = Euler((math.radians(tilt), math.radians(roll), math.radians(yaw)), "XYZ").to_matrix()
    R_hand = R_des @ R_tab_rest.inverted() @ Rhr
    p_hand = Vector(center) - (R_hand @ Rhr.inverted()) @ (c_rest - hr)
    S_, E_, W_, T_, d = arm_points(hand)
    l1 = (E_ - S_).length
    l2 = (W_ - E_).length
    rg.ik2(f"{hand}_arm_upper", f"{hand}_arm_lower", p_hand, POLE_L if hand == "L" else POLE_R, l1, l2)
    rg.orient(hb, R_hand)
    rg.update()


def place_item(rg, bone, center, tilt=-15.0, yaw=0.0, roll=0.0, hand="L", pole=None):
    """Come place_tablet per un oggetto portato qualsiasi (matrice `<bone>_to_rest` sull'armatura)."""
    arm = rg.arm
    to_rest = Matrix([arm[f"{bone}_to_rest"][i * 4:(i + 1) * 4] for i in range(4)])
    R_rest = to_rest.to_3x3()
    c_rest = to_rest @ Vector((0, 0, 0))
    hb = f"{hand}_hand"
    Rhr = rg.rest[hb]
    hr = rg.rest4[hb].translation
    R_des = Euler((math.radians(tilt), math.radians(roll), math.radians(yaw)), "XYZ").to_matrix()
    R_hand = R_des @ R_rest.inverted() @ Rhr
    p_hand = Vector(center) - (R_hand @ Rhr.inverted()) @ (c_rest - hr)
    S_, E_, W_, T_, d = arm_points(hand)
    l1 = (E_ - S_).length
    l2 = (W_ - E_).length
    if pole is None:
        pole = POLE_L if hand == "L" else POLE_R
    rg.ik2(f"{hand}_arm_upper", f"{hand}_arm_lower", p_hand, pole, l1, l2)
    rg.orient(hb, R_hand)
    rg.update()


def item_world(rg, bone, p_local):
    to_rest = Matrix([rg.arm[f"{bone}_to_rest"][i * 4:(i + 1) * 4] for i in range(4)])
    pbm = rg.bones[bone].matrix @ rg.rest4[bone].inverted()
    return pbm @ (to_rest @ Vector(p_local))


def item_normal(rg, bone, n_local=(0, -1, 0)):
    to_rest = Matrix([rg.arm[f"{bone}_to_rest"][i * 4:(i + 1) * 4] for i in range(4)])
    pbm = rg.bones[bone].matrix @ rg.rest4[bone].inverted()
    return (pbm.to_3x3() @ (to_rest.to_3x3() @ Vector(n_local))).normalized()


def reach_tool(rg, side, eff_fn, target, pole, approach, iters=7, aim=None):
    """Porta un punto dell'attrezzo in pugno (eff_fn(rg) -> Vector) su `target`: IK sul polso che arriva da
    `approach` (direzione dal bersaglio verso il polso), mano puntata verso il bersaglio (o lungo `aim`),
    poi correzione iterativa dell'errore."""
    S_, E_, W_, T_, d = arm_points(side)
    l1 = (E_ - S_).length
    l2 = (W_ - E_).length
    target = Vector(target)
    app = Vector(approach).normalized()
    goal = target + app * 0.14
    hb = f"{side}_hand"
    for _ in range(iters):
        rg.ik2(f"{side}_arm_upper", f"{side}_arm_lower", goal, pole, l1, l2)
        if aim is None:
            rg.aim(hb, target - rg.head_pos(hb))
            rg.update()
            # ruota la mano perche' la retta polso->effettore (attrezzo anche inclinato nel pugno) punti al bersaglio
            for _k in range(2):
                w = rg.head_pos(hb)
                q = (eff_fn(rg) - w).rotation_difference(target - w)
                rg.orient(hb, q.to_matrix() @ rg.bones[hb].matrix.to_3x3().normalized())
                rg.update()
        else:
            rg.aim(hb, Vector(aim))
        rg.update()
        err = target - eff_fn(rg)
        if err.length < 0.0012:
            break
        goal = goal + err
    rg.update()


def reach_right(rg, tip, pole=POLE_R, extra=None, iters=6, approach=(-0.85, -0.12, 0.30)):
    """Porta la punta REALE dello stilo (coda dell'osso `stylus`, figlio di R_hand) su `tip`:
    IK del braccio sul polso + mira della mano, poi correzione iterativa dell'errore sulla punta."""
    S_, E_, W_, T_, d = arm_points("R")
    l1 = (E_ - S_).length
    l2 = (W_ - E_).length
    tip = Vector(tip)
    # il polso arriva da destra-davanti (mai lungo la retta spalla->punta, che attraversa il busto)
    app = Vector(approach).normalized()
    goal = tip + app * 0.14
    for _ in range(iters):
        rg.ik2("R_arm_upper", "R_arm_lower", goal, pole, l1, l2)
        rg.aim("R_hand", tip - rg.head_pos("R_hand"))
        rg.update()
        if "stylus" not in rg.bones:
            break
        err = tip - rg.bones["stylus"].tail
        if err.length < 0.0015:
            break
        goal = goal + err
    rg.update()


def arm_quats(rg, side):
    return {b: rg.bones[b].rotation_quaternion.copy() for b in (f"{side}_arm_upper", f"{side}_arm_lower", f"{side}_hand")}


def set_arm_quats(rg, qa, qb=None, w=0.0):
    for b, q in qa.items():
        rg.bones[b].rotation_quaternion = q if qb is None else q.slerp(qb[b], max(0.0, min(1.0, w)))
    rg.update()


def aim_arm(rg, side, d_up, d_lo=None):
    """Orienta braccio e avambraccio lungo direzioni nello spazio armatura (dopo clavicola/busto)."""
    rg.update()
    rg.aim(f"{side}_arm_upper", Vector(d_up))
    rg.update()
    rg.aim(f"{side}_arm_lower", Vector(d_lo if d_lo is not None else d_up))
    rg.update()
    rg.aim(f"{side}_hand", Vector(d_lo if d_lo is not None else d_up))
    rg.update()


def tri_vec(t, keys, period=None):
    v = Vector(tri3(t, keys, period))
    return v.normalized() if v.length > 1e-6 else Vector((0, 0, -1))


def base_pose(rg, hips_dz=0.0, hips_dxy=(0.0, 0.0)):
    rg.rot("R_arm_upper", -8, -15, 0)
    rg.rot("R_arm_lower", -16, 0, 0)
    rg.rot("R_hand", -4, 0, 0)
    rg.loc("hips", (hips_dxy[0], hips_dxy[1], hips_dz))


def plant_feet(rg, lift=(0.0, 0.0), toe=(0.0, 0.0), spread=(0.0, 0.0)):
    for i, side in enumerate("LR"):
        s = 1 if side == "L" else -1
        x = LM["leg_x"] * s
        tgt = Vector((x + spread[i] * s, 0.0, LM["ankle_z"] + lift[i]))
        rg.ik2(f"{side}_leg_upper", f"{side}_leg_lower", tgt, (0, -1, 0.0), LEG_L, LEG_R)
        R = Euler((math.radians(-toe[i]), 0, 0), "XYZ").to_matrix() @ rg.rest[f"{side}_foot"]
        rg.orient(f"{side}_foot", R)
    rg.update()


def body_follow(rg):
    """Aggiorna le ossa del corpo prima di calcolare IK dei bracci."""
    rg.update()


# ------------------------------------------------------------------ clip
def head_idle(t, T):
    return (S(t, T, -0.3, 2.0) + 1.5, S(t, T, 0.1, 2.5), S(t, T, 0.0, 4.0))


def blink_curve(t, starts, period=None, dur=0.18):
    v = 0.0
    for s in starts:
        tt = (t - s) % period if period else t - s
        if 0 <= tt <= dur:
            v = max(v, math.sin(math.pi * tt / dur) ** 0.7)
    return v


def secondary(rg, t, headfn, period=None):
    """Follow-through: ahoge, ciocche laterali e nuca in ritardo rispetto alla testa."""
    def hv(tt):
        return headfn(tt % period) if period else headfn(max(tt, 0.0))
    h0 = hv(t)
    for name, delay, kk in (("hair_ahoge_01", 0.07, 1.0), ("hair_ahoge_02", 0.14, 1.4)):
        h1 = hv(t - delay)
        wob = S(t, period, 0.0, 2.0) if period else 0.0
        rg.rot(name, (h1[0] - h0[0]) * kk * 0.9, (h1[2] - h0[2]) * kk * 0.5, (h1[2] - h0[2]) * kk * 1.2 + wob)
    for name, sgn in (("hair_side_L", 1), ("hair_side_R", -1)):
        h1 = hv(t - 0.09)
        rg.rot(name, (h1[0] - h0[0]) * 0.6, (h1[2] - h0[2]) * sgn * 0.3, (h1[2] - h0[2]) * 0.4)
    h1 = hv(t - 0.1)
    rg.rot("hair_back", -(h1[0] - h0[0]) * 0.8 - 1.0, 0, (h1[2] - h0[2]) * 0.4)


def clip_idle(rg, t, T=3.0):
    base_pose(rg, hips_dz=S(t, T, 0.0, 0.0035))
    rg.rot("hips", 0, S(t, T, 0.25, 1.2), S(t, T, 0.0, 1.8))
    rg.rot("spine_01", S(t, T, -0.1, 1.2), 0, -S(t, T, 0.0, 1.2))
    rg.rot("spine_02", S(t, T, -0.2, 1.8), 0, -S(t, T, 0.0, 1.0))
    rg.rot("neck", S(t, T, -0.3, 0.8), 0, S(t, T, 0.1, 1.0))
    rg.rot("head", *head_idle(t, T))
    rg.rot("L_clavicle", 0, 0, S(t, T, 0.0, 1.0))
    rg.rot("R_clavicle", 0, 0, -S(t, T, 0.0, 1.0))
    rg.rot("R_arm_upper", -8 + S(t, T, -0.2, 1.5), -15 + S(t, T, 0.0, 1.0), 0)
    rg.rot("R_arm_lower", -16 + S(t, T, -0.3, 2.0), 0, 0)
    secondary(rg, t, lambda tt: head_idle(tt, T), T)
    plant_feet(rg)
    place_tablet(rg, (0.19, -0.225 + S(t, T, 0.0, 0.004), 0.50 + S(t, T, -0.2, 0.005)), tilt=-16 + S(t, T, 0.1, 1.5), yaw=-10)
    return dict(blink=blink_curve(t, [0.9], T))


def clip_working(rg, t, T=2.4):
    lean = 4 + S(t, T, 0.0, 0.8)
    rg.loc("hips", (0, 0.0, -0.004 + S(t, T, 0.0, 0.002)))
    rg.rot("hips", 0, 0, S(t, T, 0.1, 1.0))
    rg.rot("spine_01", lean * 0.5, 0, -S(t, T, 0.0, 1.0))
    rg.rot("spine_02", lean * 0.7, 0, S(t, T, 0.2, 1.5))
    rg.rot("neck", 3, 0, 0)
    hd = lambda tt: (6 + S(tt, T, 0.1, 1.5), S(tt, T, 0.0, 1.5), S(tt, T, 0.0, 5.0) + 4)
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, 3)
    rg.rot("R_clavicle", 0, 0, -3 + S(t, T, 0.0, 2.0))
    secondary(rg, t, hd, T)
    rg.update()
    plant_feet(rg)
    place_tablet(rg, (0.10 + S(t, T, 0.0, 0.003), -0.285, 0.50 + S(t, T, 0.5, 0.003)), tilt=-30 + S(t, T, 0.3, 1.5), yaw=-10)
    ph = t / T
    u = -0.056 + 0.022 * math.sin(2 * math.pi * ph) + 0.006 * math.sin(2 * math.pi * 3 * ph)
    v = 0.040 * math.sin(2 * math.pi * 2 * ph + 0.9) + 0.040
    lift = 0.012 * max(0.0, math.sin(2 * math.pi * 3 * ph + 1.3)) ** 2
    tip = tablet_world(rg, (u, -0.0065 - 0.0025 - lift, v))
    reach_right(rg, tip, pole=POLE_DRAW)
    return dict(focused=1.0, blink=blink_curve(t, [1.55], T))


def clip_talking(rg, t, T=2.0):
    base_pose(rg)
    bounce = abs(S(t, T / 4, 0.0, 1.0))
    rg.loc("hips", (0, 0, 0.003 * bounce))
    rg.rot("hips", 0, 0, S(t, T, 0.0, 2.0))
    rg.rot("spine_01", S(t, T / 2, 0.0, 1.2), 0, -S(t, T, 0.0, 2.0))
    rg.rot("spine_02", S(t, T / 2, 0.1, 1.5), 0, -S(t, T, 0.0, 2.0))
    hd = lambda tt: (S(tt, T / 2, -0.15, 3.5) + 1, S(tt, T, 0.0, 3.0), S(tt, T, 0.1, 5.0))
    rg.rot("head", *hd(t))
    rg.rot("neck", S(t, T / 2, -0.2, 1.5), 0, 0)
    g = lambda keys: cr(t, keys, T)
    up = tri3(t, [(0.0, (-8, -15, 0)), (0.5, (-52, -8, -24)), (1.0, (-66, -2, -34)), (1.5, (-44, -10, -18)), (2.0, (-8, -15, 0))], T)
    lo = tri3(t, [(0.0, (-16, 0, 0)), (0.5, (-70, 0, 0)), (1.0, (-58, 0, 6)), (1.5, (-64, 0, 0)), (2.0, (-16, 0, 0))], T)
    rg.rot3("R_arm_upper", up)
    rg.rot3("R_arm_lower", lo)
    rg.rot("R_hand", g([(0, -4), (1.0, -26), (2.0, -4)]), 0, S(t, T, 0.0, 10.0, 2))
    secondary(rg, t, hd, T)
    plant_feet(rg)
    place_tablet(rg, (0.19, -0.225 + S(t, T / 2, 0.0, 0.004), 0.50 + S(t, T, 0.0, 0.006)), tilt=-16 + S(t, T, 0.0, 3), yaw=-10)
    A_ = max(0.0, math.sin(2 * math.pi * 7 * t / T)) ** 1.2
    O_ = max(0.0, math.sin(2 * math.pi * 5 * t / T + 1.9)) ** 1.5 * (1 - A_)
    return dict(viseme_A=A_ * 0.9, viseme_O=O_ * 0.85, viseme_closed=max(0.0, 1 - A_ - O_) * 0.6, happy=0.2, blink=blink_curve(t, [1.2], T))


def clip_waiting(rg, t, T=4.0):
    """Aspetta te: guarda il tablet picchiettando, poi gli OCCHI vanno verso la camera (anticipo), la testa segue
    e resta rivolta allo spettatore con un mezzo sorriso, quindi torna al tablet. Loop pulito."""
    P = lambda keys: cr(t, keys, T)
    look = P([(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)])          # testa verso la camera
    eyes = P([(0.0, 0.0), (1.40, 0.0), (1.62, 1.0), (3.20, 1.0), (3.55, 0.0), (T, 0.0)])          # occhi in anticipo
    base_pose(rg)
    rg.loc("hips", (0, 0, 0.0025 * S(t, T, 0.0, 1.0)))
    rg.rot("hips", 0, 0, -9 + 6 * look + S(t, T, 0.0, 1.0))
    rg.rot("spine_01", 2 * (1 - look), 0, 2 * look)
    rg.rot("spine_02", S(t, T, 0.0, 1.0) + 3 * (1 - look), 0, 5 - 4 * look)
    def hd(tt):
        lk = cr(tt, [(0.0, 0.0), (1.45, 0.0), (1.95, 1.0), (3.25, 1.0), (3.75, 0.0), (T, 0.0)], T)
        bob = S(tt, T / 2, 0.0, 1.0)
        return (7 * (1 - lk) - 4 * lk + bob, 3 * (1 - lk) - 9 * lk + S(tt, T, 0.3, 1.5) * lk, 15 * (1 - lk) + 2 * lk)
    rg.rot("neck", 3 * (1 - look), 0, 0)
    rg.rot("head", *hd(t))
    secondary(rg, t, hd, T)
    busy = 1.0 - look
    ft = max(0.0, math.sin(2 * math.pi * 4 * t / T)) ** 1.5 * busy
    plant_feet(rg, lift=(0.0, 0.012 * ft), toe=(0.0, 18 * ft))
    place_tablet(rg, (0.12, -0.285, 0.50 + S(t, T, 0.0, 0.003) - 0.015 * look), tilt=-20 - 4 * look, yaw=-10)
    tap = max(0.0, math.sin(2 * math.pi * 8 * t / T)) ** 2 * busy
    tip = tablet_world(rg, (-0.064, -0.0065 - 0.012 * (1 - tap) - 0.030 * look, 0.030))
    reach_right(rg, tip, pole=POLE_DRAW)
    blink = blink_curve(t, [0.8, 2.75], T)
    return dict(focused=0.30 * busy, happy=0.38 * look, surprised=0.25 * max(0.0, eyes - look) * 2.0,
                look_R=0.95 * eyes * (1 - look * 0.85), look_up=0.85 * eyes * (1 - look * 0.9),
                blink=blink, viseme_closed=0.5 * busy)


def clip_celebrate(rg, t, T=2.2):
    dz = cr(t, [(0.0, 0.0), (0.30, -0.055), (0.46, 0.02), (0.62, 0.15), (0.80, 0.17), (0.98, 0.05), (1.06, -0.045), (1.22, 0.012), (1.45, 0.0), (T, 0.0)])
    base_pose(rg, hips_dz=dz)
    lean = cr(t, [(0.0, 0), (0.30, 12), (0.5, -8), (0.8, -6), (1.06, 10), (1.3, -2), (T, 0)])
    rg.rot("spine_01", lean * 0.6, 0, cr(t, [(0.3, 0), (0.7, -10), (1.2, 6), (T, 0)]))
    rg.rot("spine_02", lean * 0.7, 0, cr(t, [(0.3, 0), (0.7, -8), (1.2, 5), (T, 0)]))
    hd = lambda tt: (cr(tt, [(0, 0), (0.30, 9), (0.55, -9), (0.9, -7), (1.06, 6), (1.4, -3), (T, 0)]), cr(tt, [(0, 0), (0.8, 8), (1.4, -6), (T, 0)]), cr(tt, [(0, 0), (0.7, -12), (1.2, 10), (T, 0)]))
    rg.rot("head", *hd(t))
    # braccio destro: carica dietro, poi V verso l'alto (le direzioni sono keyate nello spazio armatura)
    ARM_KEYS = [(0.0, (-0.33, 0.02, -0.94)), (0.30, (-0.36, 0.46, -0.81)), (0.52, (-0.62, -0.30, 0.72)), (0.8, (-0.70, -0.18, 0.69)),
                (1.06, (-0.62, -0.26, -0.74)), (1.4, (-0.68, -0.22, 0.70)), (1.8, (-0.40, -0.12, 0.45)), (T, (-0.33, 0.02, -0.94))]
    FORE_KEYS = [(0.0, (-0.33, -0.10, -0.94)), (0.30, (-0.30, 0.40, -0.80)), (0.52, (-0.64, -0.20, 0.74)), (0.8, (-0.72, -0.16, 0.67)),
                 (1.06, (-0.58, -0.40, -0.70)), (1.4, (-0.70, -0.20, 0.68)), (1.8, (-0.36, -0.30, 0.20)), (T, (-0.33, -0.10, -0.94))]
    rg.rot("L_clavicle", 0, 0, cr(t, [(0.0, 0), (0.55, 14), (1.06, -4), (T, 0)]))
    rg.rot("R_clavicle", 0, 0, cr(t, [(0.0, 0), (0.55, -14), (1.06, 4), (T, 0)]))
    secondary(rg, t, hd, None)
    aim_arm(rg, "R", tri_vec(t, ARM_KEYS), tri_vec(t, FORE_KEYS))
    air = cr(t, [(0.0, 0.0), (0.46, 0.0), (0.62, 0.15), (0.80, 0.17), (0.98, 0.06), (1.06, 0.0), (T, 0.0)])
    lift = max(0.0, air) * 0.55
    plant_feet(rg, lift=(lift, lift * 1.15), toe=(lift * 120, lift * 90))
    # tablet: dal fianco al cielo, poi sventolato
    cx = cr(t, [(0.0, 0.19), (0.30, 0.20), (0.55, 0.25), (0.8, 0.26), (1.06, 0.22), (1.5, 0.25), (T, 0.19)])
    cy = cr(t, [(0.0, -0.225), (0.30, -0.215), (0.55, -0.225), (0.8, -0.225), (1.06, -0.22), (1.5, -0.225), (T, -0.225)])
    cz = cr(t, [(0.0, 0.50), (0.30, 0.47), (0.55, 0.56), (0.8, 0.57), (1.06, 0.52), (1.5, 0.56), (1.9, 0.53), (T, 0.50)])
    tl = cr(t, [(0.0, -16), (0.55, 6), (0.8, 4), (1.5, 4), (T, -16)])
    place_tablet(rg, (cx, cy, cz), tilt=tl, yaw=-14 + S(t, 0.4, 0.0, 4.0) * (1 if 0.8 < t < 1.9 else 0), roll=cr(t, [(0.0, 0), (0.55, -8), (1.5, -6), (T, 0)]))
    return dict(happy=cr(t, [(0, 0), (0.25, 0.2), (0.5, 1.0), (T - 0.3, 1.0), (T, 0.8)]), viseme_A=cr(t, [(0.45, 0), (0.6, 0.8), (0.9, 0.8), (1.1, 0)]))


def clip_error(rg, t, T=2.6):
    """Errore (loop leggibile): sussulto, guarda il tablet scuotendo la testa, si gratta la testa imbarazzato,
    torna alla postura abbattuta iniziale. Tutte le curve sono periodiche: il loop non ha scatti."""
    P = lambda keys: cr(t, keys, T)
    jolt = P([(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (T, 0.0)])
    scratch = P([(0.0, 0.0), (1.20, 0.0), (1.50, 1.0), (2.15, 1.0), (2.45, 0.0), (T, 0.0)])
    base_pose(rg)
    rg.loc("hips", (0, 0.004 * jolt, -0.006 + 0.010 * jolt))
    rg.rot("hips", -2 * jolt, 0, 0)
    slump = 1.0 - max(0.0, jolt)
    rg.rot("spine_01", 6 * slump - 8 * jolt, 0, 3 * scratch)
    rg.rot("spine_02", 7 * slump - 8 * jolt, 0, 4 * scratch)
    shake = lambda tt: 15 * math.sin(2 * math.pi * 3.0 * (tt - 0.45)) * math.exp(-(tt - 0.45) * 2.2) if 0.45 < tt < 1.4 else 0.0
    def hd(tt):
        j = cr(tt, [(0.0, 0.0), (0.10, -0.3), (0.26, 1.0), (0.55, 0.35), (0.9, 0.0), (T, 0.0)], T)
        sc = cr(tt, [(0.0, 0.0), (1.20, 0.0), (1.50, 1.0), (2.15, 1.0), (2.45, 0.0), (T, 0.0)], T)
        return (5 * (1 - max(0.0, j)) - 8 * j - 3 * sc, -10 * sc, shake(tt) + 6 * sc)
    rg.rot("neck", 4 * slump - 4 * jolt, 0, 0)
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, 12 * jolt - 4 * slump)
    rg.rot("R_clavicle", 0, 0, -12 * jolt + 4 * slump - 10 * scratch)
    secondary(rg, t, hd, T)
    plant_feet(rg, spread=(0.01 * jolt, 0.01 * jolt))
    tr = 0.005 * math.sin(2 * math.pi * 11 * t) * max(0.0, jolt)
    place_tablet(rg, (0.19 + tr, -0.25 + 0.01 * jolt, 0.50 + 0.06 * jolt + tr), tilt=-18 + 14 * jolt, yaw=-10 + tr * 300)
    # braccio destro: posa bassa (base_pose) <-> grattata della testa (IK sul lato destro della testa)
    qa = arm_quats(rg, "R")
    rg.update()
    hc = rg.bones["head"].matrix @ rg.rest4["head"].inverted()
    wob = Vector((0.0, 0.010 * math.sin(2 * math.pi * 6 * t / T * 2), 0.012 * math.cos(2 * math.pi * 6 * t / T * 2)))
    tgt = hc @ (Vector((-0.300, 0.070, 0.775)) + wob)
    S_, E_, W_, T_, d = arm_points("R")
    rg.ik2("R_arm_upper", "R_arm_lower", tgt, (-0.4, 0.6, -0.4), (E_ - S_).length, (W_ - E_).length)
    rg.aim("R_hand", Vector((-0.25, 0.80, 0.55)))  # stilo verso fuori/dietro, lontano dai capelli
    qb = arm_quats(rg, "R")
    set_arm_quats(rg, qa, qb, scratch)
    return dict(surprised=max(0.0, jolt) * 0.95, worried=min(1.0, 0.75 + 0.25 * scratch) * (1 - max(0.0, jolt) * 0.7),
                viseme_closed=0.5 * scratch, blink=blink_curve(t, [1.05], T))


class ClipSet(dict):
    """Insieme di clip di un personaggio. `scaled_bones`: ossa con scala animata (chiavi di scala in TUTTE le clip,
    cosi' il crossfade dell'app non lascia oggetti nascosti/ingranditi)."""
    def __init__(self, clips, scaled_bones=()):
        super().__init__(clips)
        self.scaled_bones = tuple(scaled_bones)


CLIPS = {
    # nome: (durata s, funzione, loop, stilo: 'ear' | 'hand')
    "idle": (3.0, clip_idle, True, "hand"),
    "working": (2.4, clip_working, True, "hand"),
    "talking": (2.0, clip_talking, True, "hand"),
    "waiting": (4.0, clip_waiting, True, "hand"),
    "celebrate": (2.2, clip_celebrate, False, "hand"),
    "error": (2.6, clip_error, True, "hand"),
}


def bake_all(arm, face, fps=FPS, clips=None):
    clips = clips or CLIPS
    scn = bpy.context.scene
    scn.render.fps = fps
    rg = Rigger(arm)
    bpy.context.view_layer.objects.active = arm
    # le mesh vengono nascoste durante il baking per velocizzare i ricalcoli
    hidden = []
    for o in bpy.data.objects:
        if o.type == "MESH" and not o.hide_viewport:
            o.hide_viewport = True
            hidden.append(o)
    bpy.ops.object.mode_set(mode="POSE")
    if arm.animation_data is None:
        arm.animation_data_create()
    sk = face.data.shape_keys
    if sk.animation_data is None:
        sk.animation_data_create()
    # idempotenza: ripulisce eventuali clip precedenti
    for ad in (arm.animation_data, sk.animation_data):
        for tr in list(ad.nla_tracks):
            ad.nla_tracks.remove(tr)
        ad.action = None
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    names = [k.name for k in sk.key_blocks][1:]
    report = {}
    scaled_all = set(getattr(clips, "scaled_bones", ()))
    for cname, (dur, fn, loop, styl) in clips.items():
        nfr = int(round(dur * fps))
        frames = range(0, nfr + 1) if loop else range(0, nfr + 1)
        samples = {}
        facesamples = {}
        for fr in frames:
            t = fr / fps
            if loop and fr == nfr:
                t = 0.0  # ultimo fotogramma = primo (loop pulito)
            rg.reset()
            rg.update()
            face_w = fn(rg, t)
            if cname == "working":
                pass
            rg.update()
            samples[fr] = {pb.name: (pb.rotation_quaternion.copy(), pb.location.copy(), pb.scale.copy()) for pb in rg.bones}
            facesamples[fr] = face_w
        # ---- scrittura dei keyframe
        act = bpy.data.actions.new(cname)
        act.use_fake_user = True
        arm.animation_data.action = act
        changed = []
        scaled = set()
        for b in rg.bones:
            ch = False
            for fr in frames:
                q, l, sc = samples[fr][b.name]
                if (sc - Vector((1, 1, 1))).length > 1e-5:
                    scaled.add(b.name)
                if (q - IDQ).magnitude > 1e-4 or l.length > 1e-5:
                    ch = True
            if ch or b.name in scaled or b.name in scaled_all:
                changed.append(b.name)
        for fr in frames:
            for bn in changed:
                pb = rg.bones[bn]
                q, l, sc = samples[fr][bn]
                pb.rotation_quaternion = q
                pb.location = l
                pb.keyframe_insert("rotation_quaternion", frame=fr, group=bn)
                pb.keyframe_insert("location", frame=fr, group=bn)
                if bn in scaled_all or bn in scaled:
                    pb.scale = sc
                    pb.keyframe_insert("scale", frame=fr, group=bn)
        # interpolazione bezier morbida
        for fc in (arm.animation_data.action.fcurves if hasattr(arm.animation_data.action, "fcurves") else []):
            for kp in fc.keyframe_points:
                kp.interpolation = "BEZIER"
                kp.handle_left_type = kp.handle_right_type = "AUTO_CLAMPED"
        # ---- shape key
        facts = bpy.data.actions.new(cname + "_face")
        facts.use_fake_user = True
        sk.animation_data.action = facts
        for n in names:
            vals = [facesamples[fr].get(n, 0.0) for fr in frames]
            for fr, v in zip(frames, vals):
                sk.key_blocks[n].value = max(0.0, min(1.0, v))
                sk.key_blocks[n].keyframe_insert("value", frame=fr)
        # ---- NLA: traccia con lo stesso nome su armatura e shape key => clip glTF unica
        for adata, action in ((arm.animation_data, act), (sk.animation_data, facts)):
            tr = adata.nla_tracks.new()
            tr.name = cname
            st = tr.strips.new(cname, 0, action)
            st.name = cname
            adata.action = None
        for n in names:
            sk.key_blocks[n].value = 0.0
        report[cname] = dict(frames=nfr, seconds=dur, loop=loop, animated_bones=len(changed), scaled_bones=sorted(scaled))
        rg.reset()
    bpy.ops.object.mode_set(mode="OBJECT")
    for o in hidden:
        o.hide_viewport = False
    return report
