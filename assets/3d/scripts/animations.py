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


def bake_stylus(rg, mode, hand="R"):
    arm = rg.arm
    sr = arm["stylus_rest"]
    a, b = Vector(sr[:3]), Vector(sr[3:])
    pb = rg.bones["stylus"]
    Mrest = rg.rest4["stylus"]
    if mode == "ear":
        Mh = rg.bones["head"].matrix @ rg.rest4["head"].inverted()
        pb.matrix = Mh @ Mrest
    else:
        S, E, W, T, d = arm_points(hand)
        length = (b - a).length
        c = W + d * 0.045
        head = c - d * (length * 0.62)
        q = d.to_track_quat("Y", "Z")
        Mgrip = Matrix.Translation(head) @ q.to_matrix().to_4x4()
        Mh = rg.bones[f"{hand}_hand"].matrix @ rg.rest4[f"{hand}_hand"].inverted()
        pb.matrix = Mh @ Mgrip
    rg.update()


# ------------------------------------------------------------------ posa base
CARRY = {"L_arm_upper": (-32, 0, 30), "L_arm_lower": (-78, 0, 14), "L_hand": (-10, 0, 0)}
LEG_L, LEG_R = 0.165, 0.14
POLE_L = (0.5, 0.6, -0.5)
POLE_R = (-0.5, 0.6, -0.5)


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


def reach_right(rg, tip, pole=POLE_R, extra=0.12):
    S_, E_, W_, T_, d = arm_points("R")
    l1 = (E_ - S_).length
    l2 = (W_ - E_).length + extra
    rg.ik2("R_arm_upper", "R_arm_lower", tip, pole, l1, l2)
    rg.aim("R_hand", (Vector(tip) - rg.head_pos("R_hand")))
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
    rg.rot("R_arm_upper", -6, -30, 0)
    rg.rot("R_arm_lower", -14, 0, 0)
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
    rg.rot("R_arm_upper", -6 + S(t, T, -0.2, 1.5), -30 + S(t, T, 0.0, 1.0), 0)
    rg.rot("R_arm_lower", -14 + S(t, T, -0.3, 2.0), 0, 0)
    secondary(rg, t, lambda tt: head_idle(tt, T), T)
    plant_feet(rg)
    place_tablet(rg, (0.185 , -0.20 + S(t, T, 0.0, 0.004), 0.50 + S(t, T, -0.2, 0.005)), tilt=-18 + S(t, T, 0.1, 1.5), yaw=-8)
    return dict(blink=blink_curve(t, [0.9], T))


def clip_working(rg, t, T=2.4):
    lean = 6 + S(t, T, 0.0, 0.8)
    rg.loc("hips", (0, 0.0, -0.004 + S(t, T, 0.0, 0.002)))
    rg.rot("hips", 0, 0, S(t, T, 0.1, 1.0))
    rg.rot("spine_01", lean * 0.5, 0, -S(t, T, 0.0, 1.0))
    rg.rot("spine_02", lean * 0.7, 0, S(t, T, 0.2, 1.5))
    rg.rot("neck", 6, 0, 0)
    hd = lambda tt: (14 + S(tt, T, 0.1, 2.0), S(tt, T, 0.0, 1.5), S(tt, T, 0.0, 6.0) - 2)
    rg.rot("head", *hd(t))
    rg.rot("L_clavicle", 0, 0, 3)
    rg.rot("R_clavicle", 0, 0, -3 + S(t, T, 0.0, 2.0))
    secondary(rg, t, hd, T)
    rg.update()
    plant_feet(rg)
    place_tablet(rg, (0.06 + S(t, T, 0.0, 0.003), -0.21, 0.53 + S(t, T, 0.5, 0.003)), tilt=-32 + S(t, T, 0.3, 1.5), yaw=-14)
    ph = t / T
    u = 0.050 * math.sin(2 * math.pi * ph) + 0.012 * math.sin(2 * math.pi * 3 * ph)
    v = 0.058 * math.sin(2 * math.pi * 2 * ph + 0.9) + 0.005
    lift = 0.012 * max(0.0, math.sin(2 * math.pi * 3 * ph + 1.3)) ** 2
    tip = tablet_world(rg, (u, -0.0065 - 0.0025 - lift, v))
    reach_right(rg, tip, extra=0.098)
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
    up = tri3(t, [(0.0, (-8, -30, 0)), (0.5, (-52, -14, -20)), (1.0, (-66, -6, -30)), (1.5, (-44, -20, -14)), (2.0, (-8, -30, 0))], T)
    lo = tri3(t, [(0.0, (-14, 0, 0)), (0.5, (-70, 0, 0)), (1.0, (-58, 0, 6)), (1.5, (-64, 0, 0)), (2.0, (-14, 0, 0))], T)
    rg.rot3("R_arm_upper", up)
    rg.rot3("R_arm_lower", lo)
    rg.rot("R_hand", g([(0, -4), (1.0, -26), (2.0, -4)]), 0, S(t, T, 0.0, 10.0, 2))
    secondary(rg, t, hd, T)
    plant_feet(rg)
    place_tablet(rg, (0.185, -0.20 + S(t, T / 2, 0.0, 0.004), 0.50 + S(t, T, 0.0, 0.006)), tilt=-18 + S(t, T, 0.0, 3), yaw=-8)
    A_ = max(0.0, math.sin(2 * math.pi * 7 * t / T)) ** 1.2
    O_ = max(0.0, math.sin(2 * math.pi * 5 * t / T + 1.9)) ** 1.5 * (1 - A_)
    return dict(viseme_A=A_ * 0.9, viseme_O=O_ * 0.85, viseme_closed=max(0.0, 1 - A_ - O_) * 0.6, happy=0.2, blink=blink_curve(t, [1.2], T))


def clip_waiting(rg, t, T=3.2):
    base_pose(rg)
    rg.loc("hips", (0, 0, 0.0025 * S(t, T, 0.0, 1.0)))
    rg.rot("hips", 0, 0, -9 + S(t, T, 0.0, 1.0))
    rg.rot("spine_02", S(t, T, 0.0, 1.0), 0, 5)
    hd = lambda tt: (-3 + S(tt, T, 0.0, 1.2), 7 + S(tt, T / 2, 0.0, 1.5), 12 + S(tt, T, 0.25, 2.0))
    rg.rot("head", *hd(t))
    secondary(rg, t, hd, T)
    ft = max(0.0, math.sin(2 * math.pi * 4 * t / T)) ** 1.5
    plant_feet(rg, lift=(0.0, 0.012 * ft), toe=(0.0, 18 * ft))
    place_tablet(rg, (0.17, -0.19, 0.46 + S(t, T, 0.0, 0.003)), tilt=-20, yaw=-6)
    tap = max(0.0, math.sin(2 * math.pi * 8 * t / T)) ** 2
    tip = tablet_world(rg, (0.045, -0.0065 - 0.012 * (1 - tap) , -0.115))
    reach_right(rg, tip, extra=0.075)
    return dict(worried=0.35 + 0.1 * S(t, T, 0.0, 1.0), blink=blink_curve(t, [0.8, 2.3], T), viseme_closed=0.5)


def clip_celebrate(rg, t, T=2.2):
    dz = cr(t, [(0.0, 0.0), (0.30, -0.055), (0.46, 0.02), (0.62, 0.15), (0.80, 0.17), (0.98, 0.05), (1.06, -0.045), (1.22, 0.012), (1.45, 0.0), (T, 0.0)])
    base_pose(rg, hips_dz=dz)
    lean = cr(t, [(0.0, 0), (0.30, 12), (0.5, -8), (0.8, -6), (1.06, 10), (1.3, -2), (T, 0)])
    rg.rot("spine_01", lean * 0.6, 0, cr(t, [(0.3, 0), (0.7, -10), (1.2, 6), (T, 0)]))
    rg.rot("spine_02", lean * 0.7, 0, cr(t, [(0.3, 0), (0.7, -8), (1.2, 5), (T, 0)]))
    hd = lambda tt: (cr(tt, [(0, 0), (0.30, 14), (0.55, -20), (0.9, -14), (1.06, 10), (1.4, -6), (T, 0)]), cr(tt, [(0, 0), (0.8, 8), (1.4, -6), (T, 0)]), cr(tt, [(0, 0), (0.7, -12), (1.2, 10), (T, 0)]))
    rg.rot("head", *hd(t))
    # braccio destro: carica dietro, poi V verso l'alto (le direzioni sono keyate nello spazio armatura)
    ARM_KEYS = [(0.0, (-0.33, 0.02, -0.94)), (0.30, (-0.36, 0.46, -0.81)), (0.52, (-0.40, -0.30, 0.86)), (0.8, (-0.52, -0.18, 0.83)),
                (1.06, (-0.62, -0.26, -0.74)), (1.4, (-0.50, -0.22, 0.84)), (1.8, (-0.40, -0.12, 0.45)), (T, (-0.33, 0.02, -0.94))]
    FORE_KEYS = [(0.0, (-0.33, -0.10, -0.94)), (0.30, (-0.30, 0.40, -0.80)), (0.52, (-0.46, -0.20, 0.86)), (0.8, (-0.56, -0.16, 0.82)),
                 (1.06, (-0.58, -0.40, -0.70)), (1.4, (-0.54, -0.20, 0.82)), (1.8, (-0.36, -0.30, 0.20)), (T, (-0.33, -0.10, -0.94))]
    rg.rot("L_clavicle", 0, 0, cr(t, [(0.0, 0), (0.55, 14), (1.06, -4), (T, 0)]))
    rg.rot("R_clavicle", 0, 0, cr(t, [(0.0, 0), (0.55, -14), (1.06, 4), (T, 0)]))
    secondary(rg, t, hd, None)
    aim_arm(rg, "R", tri_vec(t, ARM_KEYS), tri_vec(t, FORE_KEYS))
    air = cr(t, [(0.0, 0.0), (0.46, 0.0), (0.62, 0.15), (0.80, 0.17), (0.98, 0.06), (1.06, 0.0), (T, 0.0)])
    lift = max(0.0, air) * 0.55
    plant_feet(rg, lift=(lift, lift * 1.15), toe=(lift * 120, lift * 90))
    # tablet: dal fianco al cielo, poi sventolato
    cx = cr(t, [(0.0, 0.185), (0.30, 0.20), (0.55, 0.28), (0.8, 0.30), (1.06, 0.24), (1.5, 0.29), (T, 0.185)])
    cy = cr(t, [(0.0, -0.20), (0.30, -0.10), (0.55, -0.08), (0.8, -0.08), (1.06, -0.15), (1.5, -0.10), (T, -0.20)])
    cz = cr(t, [(0.0, 0.50), (0.30, 0.40), (0.55, 1.15), (0.8, 1.22), (1.06, 0.78), (1.5, 1.05), (1.9, 0.75), (T, 0.50)])
    tl = cr(t, [(0.0, -18), (0.55, 10), (0.8, 8), (1.5, 6), (T, -18)])
    place_tablet(rg, (cx, cy, cz), tilt=tl, yaw=-4 + S(t, 0.4, 0.0, 4.0) * (1 if 0.8 < t < 1.9 else 0))
    return dict(happy=cr(t, [(0, 0), (0.25, 0.2), (0.5, 1.0), (T - 0.3, 1.0), (T, 0.8)]), viseme_A=cr(t, [(0.45, 0), (0.6, 0.8), (0.9, 0.8), (1.1, 0)]))


def clip_error(rg, t, T=1.8):
    base_pose(rg)
    rg.loc("hips", (0, cr(t, [(0, 0), (0.12, -0.004), (0.28, 0.026), (0.7, 0.012), (T, 0.01)]), cr(t, [(0, 0), (0.12, 0.006), (0.3, -0.004), (0.9, -0.012), (T, -0.014)])))
    rg.rot("hips", cr(t, [(0, 0), (0.28, -6), (T, 2)]), 0, 0)
    rg.rot("spine_01", cr(t, [(0, 0), (0.12, 3), (0.28, -12), (0.7, -2), (1.2, 10), (T, 12)]), 0, cr(t, [(0.3, 0), (0.45, 6), (0.6, -5), (0.8, 3), (1.0, 0)]))
    rg.rot("spine_02", cr(t, [(0, 0), (0.12, 3), (0.28, -10), (0.7, -1), (1.2, 12), (T, 14)]), 0, 0)
    shake = lambda tt: (math.exp(-(tt - 0.3) * 2.6) * math.sin(2 * math.pi * 3.2 * (tt - 0.3)) * 20) if tt > 0.3 else 0.0
    hd = lambda tt: (cr(tt, [(0, 0), (0.12, 6), (0.28, -16), (0.7, -4), (1.2, 12), (T, 14)]), 0, shake(tt))
    rg.rot("head", *hd(t))
    rg.rot("neck", cr(t, [(0, 0), (0.28, -6), (T, 4)]), 0, 0)
    ru = tri3(t, [(0, (-6, -30, 0)), (0.12, (6, -34, 0)), (0.28, (-30, 40, 10)), (0.8, (-24, 30, 6)), (T, (-10, -24, 0))])
    rg.rot3("R_arm_upper", ru)
    rg.rot3("R_arm_lower", tri3(t, [(0, (-14, 0, 0)), (0.28, (-40, 0, 0)), (T, (-20, 0, 0))]))
    rg.rot("L_clavicle", 0, 0, cr(t, [(0, 0), (0.28, 12), (T, -3)]))
    rg.rot("R_clavicle", 0, 0, cr(t, [(0, 0), (0.28, -12), (T, 3)]))
    secondary(rg, t, hd, None)
    sp = cr(t, [(0, 0), (0.28, 0.02), (T, 0.0)])
    plant_feet(rg, spread=(sp, sp))
    tr = (math.exp(-(t - 0.28) * 2.0) * math.sin(2 * math.pi * 11 * t) * 0.006) if t > 0.28 else 0.0
    cz = cr(t, [(0, 0.50), (0.12, 0.47), (0.28, 0.60), (0.9, 0.52), (T, 0.44)])
    cy = cr(t, [(0, -0.20), (0.28, -0.14), (T, -0.19)])
    place_tablet(rg, (0.185 + tr, cy, cz + tr), tilt=cr(t, [(0, -18), (0.28, 6), (T, -26)]), yaw=-8 + tr * 400)
    return dict(surprised=cr(t, [(0, 0), (0.14, 1.0), (0.55, 0.9), (0.95, 0.3), (T, 0.0)]), worried=cr(t, [(0, 0), (0.6, 0.0), (1.1, 0.9), (T, 1.0)]))


CLIPS = {
    # nome: (durata s, funzione, loop, stilo: 'ear' | 'hand')
    "idle": (3.0, clip_idle, True, "ear"),
    "working": (2.4, clip_working, True, "hand"),
    "talking": (2.0, clip_talking, True, "ear"),
    "waiting": (3.2, clip_waiting, True, "ear"),
    "celebrate": (2.2, clip_celebrate, False, "ear"),
    "error": (1.8, clip_error, False, "ear"),
}


def bake_all(arm, face, fps=FPS):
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
    for cname, (dur, fn, loop, styl) in CLIPS.items():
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
            if "stylus" in rg.bones:
                bake_stylus(rg, styl)
            rg.update()
            samples[fr] = {pb.name: (pb.rotation_quaternion.copy(), pb.location.copy()) for pb in rg.bones}
            facesamples[fr] = face_w
        # ---- scrittura dei keyframe
        act = bpy.data.actions.new(cname)
        act.use_fake_user = True
        arm.animation_data.action = act
        changed = []
        for b in rg.bones:
            ch = False
            for fr in frames:
                q, l = samples[fr][b.name]
                if (q - IDQ).magnitude > 1e-4 or l.length > 1e-5:
                    ch = True
                    break
            if ch:
                changed.append(b.name)
        for fr in frames:
            for bn in changed:
                pb = rg.bones[bn]
                q, l = samples[fr][bn]
                pb.rotation_quaternion = q
                pb.location = l
                pb.keyframe_insert("rotation_quaternion", frame=fr, group=bn)
                pb.keyframe_insert("location", frame=fr, group=bn)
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
        report[cname] = dict(frames=nfr, seconds=dur, loop=loop, animated_bones=len(changed))
        rg.reset()
    bpy.ops.object.mode_set(mode="OBJECT")
    for o in hidden:
        o.hide_viewport = False
    return report
