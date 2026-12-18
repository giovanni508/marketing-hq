"""Armatura comune (riusabile da tutti gli agenti) + pesi procedurali a catena + helper di posa."""
import math
import bpy
from mathutils import Vector, Matrix, Euler

A = math.radians(32)
ARM_DIR = Vector((math.sin(A), 0, -math.cos(A)))

# landmark (metri, Z su, fronte = -Y, sinistra del personaggio = +X)
LM = dict(
    hip_z=0.38, knee_z=0.215, ankle_z=0.075, leg_x=0.088,
    shoulder=Vector((0.165, 0, 0.575)), upper_len=0.150, lower_len=0.134, hand_len=0.075,
    neck_z=0.60, head_base=0.645, head_center=Vector((0, 0, 0.85)), head_r=(0.235, 0.21, 0.215),
)


def arm_points(side):
    s = 1 if side == "L" else -1
    d = Vector((ARM_DIR.x * s, 0, ARM_DIR.z))
    S = Vector((LM["shoulder"].x * s, 0, LM["shoulder"].z))
    E = S + d * LM["upper_len"]
    W = E + d * LM["lower_len"]
    T = W + d * LM["hand_len"]
    return S, E, W, T, d


# nome: (parent, head, tail)
def bone_table():
    t = {}
    t["root"] = (None, V(0, 0, 0), V(0, 0, 0.10))
    t["hips"] = ("root", V(0, 0, 0.38), V(0, 0, 0.46))
    t["spine_01"] = ("hips", V(0, 0, 0.46), V(0, 0, 0.53))
    t["spine_02"] = ("spine_01", V(0, 0, 0.53), V(0, 0, 0.60))
    t["neck"] = ("spine_02", V(0, 0, 0.60), V(0, 0, 0.645))
    t["head"] = ("neck", V(0, 0, 0.645), V(0, 0, 1.07))
    for side in "LR":
        s = 1 if side == "L" else -1
        S, E, W, T, d = arm_points(side)
        t[f"{side}_clavicle"] = ("spine_02", V(0.04 * s, 0, 0.585), S)
        t[f"{side}_arm_upper"] = (f"{side}_clavicle", S, E)
        t[f"{side}_arm_lower"] = (f"{side}_arm_upper", E, W)
        t[f"{side}_hand"] = (f"{side}_arm_lower", W, T)
        x = LM["leg_x"] * s
        t[f"{side}_leg_upper"] = ("hips", V(x, 0, LM["hip_z"]), V(x, 0, LM["knee_z"]))
        t[f"{side}_leg_lower"] = (f"{side}_leg_upper", V(x, 0, LM["knee_z"]), V(x, 0, LM["ankle_z"]))
        t[f"{side}_foot"] = (f"{side}_leg_lower", V(x, 0, LM["ankle_z"]), V(x, -0.11, 0.035))
    # capelli secondari (follow-through)
    t["hair_ahoge_01"] = ("head", V(0.0, -0.01, 1.06), V(0.02, -0.02, 1.10))
    t["hair_ahoge_02"] = ("hair_ahoge_01", V(0.02, -0.02, 1.10), V(0.05, -0.02, 1.15))
    t["hair_side_L"] = ("head", V(0.19, 0.0, 0.93), V(0.215, -0.02, 0.80))
    t["hair_side_R"] = ("head", V(-0.19, 0.0, 0.93), V(-0.215, -0.02, 0.80))
    t["hair_back"] = ("head", V(0.0, 0.17, 0.92), V(0.0, 0.20, 0.78))
    # punti di attacco oggetti
    t["prop_head_R"] = ("head", V(-0.215, 0.03, 0.88), V(-0.215, 0.03, 0.93))
    return t


def V(*a):
    return Vector(a)


def create_armature(collection, name="ARM_base", extra_bones=()):
    arm = bpy.data.armatures.new(name)
    ob = bpy.data.objects.new(name, arm)
    collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    tbl = bone_table()
    for e in extra_bones:  # (nome, parent, head, tail)
        tbl[e[0]] = (e[1], Vector(e[2]), Vector(e[3]))
    for n, (parent, h, tl) in tbl.items():
        b = arm.edit_bones.new(n)
        b.head, b.tail = h, tl
        b.roll = 0
    for n, (parent, h, tl) in tbl.items():
        if parent:
            arm.edit_bones[n].parent = arm.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for b in arm.bones:
        b.inherit_scale = "FULL"
    arm.display_type = "OCTAHEDRAL"
    return ob


def _sstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def chain_weights(ob, points, bones, h=0.3, offsets=None):
    """Pesi a catena: la coordinata assiale u lungo la polilinea `points` (len = len(bones)+1)
    decide il blend tra ossa adiacenti attorno ai giunti. h = semi-larghezza di blend (in unita' di segmento)."""
    pts = [Vector(p) for p in points]
    me = ob.data
    for b in bones:
        if b not in ob.vertex_groups:
            ob.vertex_groups.new(name=b)
    hs = h if isinstance(h, (list, tuple)) else [h] * (len(bones) - 1)
    mw = ob.matrix_world
    for v in me.vertices:
        p = mw @ v.co
        best = None
        for i in range(len(bones)):
            a, b = pts[i], pts[i + 1]
            ab = b - a
            t = (p - a).dot(ab) / ab.length_squared
            tc = max(0.0, min(1.0, t))
            d = (p - (a + ab * tc)).length
            # preferisci il segmento con proiezione interna; a parita' il piu' vicino lungo l'asse
            axial = abs(t - tc) * ab.length
            score = axial * 4 + d * 0.0
            if best is None or score < best[0] - 1e-9 or (abs(score - best[0]) < 1e-9 and d < best[3]):
                best = (score, i, tc, d)
        _, i, tc, _ = best
        u = i + tc
        # S_j = peso cumulato "da j in poi"
        ws = []
        S = [1.0]
        for j in range(1, len(bones)):
            S.append(_sstep(j - hs[j - 1], j + hs[j - 1], u))
        S.append(0.0)
        for j in range(len(bones)):
            w = S[j] - S[j + 1]
            if w > 0.003:
                ws.append((bones[j], w))
        tot = sum(w for _, w in ws)
        for n, w in ws:
            ob.vertex_groups[n].add([v.index], w / tot, "REPLACE")


def assign_all(ob, bone, w=1.0):
    if bone not in ob.vertex_groups:
        ob.vertex_groups.new(name=bone)
    ob.vertex_groups[bone].add([v.index for v in ob.data.vertices], w, "REPLACE")


def bind(ob, arm_ob):
    ob.parent = arm_ob
    ob.parent_type = "OBJECT"
    for m in list(ob.modifiers):
        if m.type == "ARMATURE":
            ob.modifiers.remove(m)
    m = ob.modifiers.new("Armature", "ARMATURE")
    m.object = arm_ob


def clean_weights(ob, limit=4):
    """Max `limit` influenze per vertice, normalizzate."""
    names = {g.index: g.name for g in ob.vertex_groups}
    for v in ob.data.vertices:
        gs = sorted(((g.weight, g.group) for g in v.groups), reverse=True)
        if not gs:
            continue
        keep = gs[:limit]
        tot = sum(w for w, _ in keep)
        for w, gi in gs[limit:]:
            ob.vertex_groups[gi].remove([v.index])
        for w, gi in keep:
            ob.vertex_groups[gi].add([v.index], w / tot, "REPLACE")


# ---------- helper di posa (rotazioni espresse nello spazio dell'armatura) ----------
def rest_rot(arm_ob, bone):
    return arm_ob.data.bones[bone].matrix_local.to_3x3()


def set_rot(arm_ob, bone, rx=0, ry=0, rz=0, degrees=True):
    """Imposta la rotazione del bone con angoli (gradi) attorno agli assi X,Y,Z dell'armatura (mondo)."""
    pb = arm_ob.pose.bones[bone]
    f = math.radians if degrees else (lambda x: x)
    Rc = Euler((f(rx), f(ry), f(rz)), "XYZ").to_matrix()
    B = rest_rot(arm_ob, bone)
    L = B.inverted() @ Rc @ B
    pb.rotation_mode = "QUATERNION"
    pb.rotation_quaternion = L.to_quaternion()


def key_bone(arm_ob, bone, frame):
    pb = arm_ob.pose.bones[bone]
    pb.keyframe_insert("rotation_quaternion", frame=frame)
    pb.keyframe_insert("location", frame=frame)
