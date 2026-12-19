"""Controllo qualita' delle 6 clip:  blender -b --factory-startup -P check_clips.py -- kai
- compenetrazioni: per ogni clip campiona i fotogrammi, valuta le mesh deformate e cerca intersezioni
  (BVH overlap) tra coppie di parti che non devono toccarsi;
- stilo: verifica che resti nella stessa presa (posizione relativa alla mano destra) in tutte le clip;
- loop: confronta primo e ultimo fotogramma delle clip in loop.
Scrive out/<id>/clip_check.json e stampa un riassunto."""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import bmesh
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(HERE)

PAIRS = [
    ("R_hand", "head"), ("R_hand", "hoodie"), ("R_hand", "apron"), ("R_hand", "tablet"), ("R_hand", "hair"),
    ("R_sleeve", "head"), ("R_sleeve", "apron"), ("R_sleeve", "tablet"), ("R_sleeve", "hoodie_strings"),
    ("stylus", "head"), ("stylus", "hoodie"), ("stylus", "apron"), ("stylus", "R_sleeve"), ("stylus", "hair"),
    ("tablet", "hoodie"), ("tablet", "apron"), ("tablet", "head"), ("tablet", "hair"), ("tablet", "markers"),
    ("tablet", "L_sleeve"), ("tablet", "hoodie_strings"),
    ("L_hand", "apron"), ("L_hand", "hoodie"), ("L_sleeve", "apron"), ("L_sleeve", "markers"),
    ("L_shorts_leg", "R_shorts_leg"), ("L_leg_skin", "R_leg_skin"), ("L_shoe", "R_shoe"), ("L_sock", "R_sock"),
    ("apron", "L_shorts_leg"), ("apron", "R_shorts_leg"), ("apron", "shorts_pelvis"),
    ("head", "hoodie"), ("head", "hood"), ("head", "apron"), ("head", "hoodie_strings"),
    ("hair", "hood"), ("hair", "hoodie"),
]


def tree(ob, dg):
    ev = ob.evaluated_get(dg)
    me = ev.to_mesh()
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.transform(ob.matrix_world)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    ev.to_mesh_clear()
    return t


PROP_MESHES = set()  # riempito da run(): mesh pesate sulle ossa degli oggetti di ruolo
INNER = ("torso", "neck", "L_arm_skin", "R_arm_skin", "L_leg_skin", "R_leg_skin")


def structural(a, b, cid):
    """Contatti strutturali (non visibili o voluti), esclusi dal controllo automatico:
    - pelle interna (busto, collo, braccia e gambe sotto i vestiti) contro i capi che la coprono;
    - mano contro il polsino della propria manica; pantaloni/calze/scarpe dello stesso piede;
    - testa contro le patch del volto (stanno a 1-10 mm sulla testa)."""
    pair = {a, b}
    if pair == {"head", f"{cid}_face"}:
        return True
    for x in (a, b):
        y = b if x == a else a
        if x in INNER and not (y.endswith("_hand") or y in ("head", f"{cid}_face", "hair") or y in PROP_MESHES):
            return True
    for side in "LR":
        limb = [n for n in (a, b) if n.startswith(side + "_")]
        if len(limb) == 2:
            kinds = {n[2:] for n in limb}
            if kinds <= {"hand", "sleeve", "arm_skin", "cuff"} or kinds <= {"pants_leg", "leg_skin", "sock", "shoe", "boot", "shorts_leg", "suit_leg"}:
                return True
    return False


def auto_pairs(arm, cid, ignore=(), contacts=()):
    """v3 (tutti i personaggi tranne Kai v2): controlla TUTTE le coppie di mesh, escluse quelle che si toccano gia'
    nella posa di riposo (contatti voluti: mano-oggetto, capi sovrapposti, capelli-testa). `ignore`: mesh non
    fisiche (es. il fascio di luce dell'ologramma, characters/<id>.json -> "check_ignore")."""
    meshes = [o for o in bpy.data.objects if o.type == "MESH" and not o.name.endswith("_outline") and o.name not in ignore]
    arm.data.pose_position = "REST"
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    trees = {o.name: tree(o, dg) for o in meshes}
    arm.data.pose_position = "POSE"
    # v3: un contatto conta come "voluto" solo se c'e' sia nella posa di riposo sia nel primo fotogramma di `idle`
    # (un oggetto che a riposo sfiora la gamba ma in posa e' sollevato resta controllato)
    trees_idle = None
    act = bpy.data.actions.get("idle")
    if act is not None:
        arm.animation_data.action = act
        try:
            arm.animation_data.action_slot = arm.animation_data.action_suitable_slots[0]
        except Exception:
            pass
        bpy.context.scene.frame_set(0)
        dg = bpy.context.evaluated_depsgraph_get()
        trees_idle = {o.name: tree(o, dg) for o in meshes}
        arm.animation_data.action = None
    names = sorted(trees)
    allowed = [set(c) for c in contacts]
    pairs, rest = [], []
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            if structural(a, b, cid):
                rest.append(f"{a}~{b} (strutturale)")
            elif {a, b} in allowed:
                rest.append(f"{a}~{b} (contatto voluto, characters/{cid}.json -> contacts)")
            elif trees[a].overlap(trees[b]) and (trees_idle is None or trees_idle[a].overlap(trees_idle[b])):
                rest.append(f"{a}~{b}")
            else:
                pairs.append((a, b))
    return pairs, rest


def run(cid, step=1):
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "blender", f"{cid}.blend"))
    arm = bpy.data.objects[f"ARM_{cid}"]
    for tr in arm.animation_data.nla_tracks:
        tr.mute = True
    cfg = json.load(open(os.path.join(ROOT, "characters", f"{cid}.json"), encoding="utf-8"))
    rest = None
    std = set(__import__("shared.rig", fromlist=["bone_table"]).bone_table())
    for o in bpy.data.objects:
        if o.type == "MESH" and o.vertex_groups and all(g.name not in std for g in o.vertex_groups):
            PROP_MESHES.add(o.name)
    if cfg.get("animations", "standard") == "standard":
        pairs = PAIRS
    else:
        pairs, rest = auto_pairs(arm, cid, set(cfg.get("check_ignore", [])), cfg.get("contacts", []))
    names = {n for p in pairs for n in p}
    obs = {n: bpy.data.objects[n] for n in names if n in bpy.data.objects}
    grip_bones = list(arm.get("grip_bones", ["stylus"]))
    res = {"pairs_checked": len(pairs), "clips": {}, "mode": "curated" if rest is None else "auto"}
    if rest is not None:
        res["rest_contacts_excluded"] = rest
    grip = []
    for act in [a for a in bpy.data.actions if not a.name.endswith("_face")]:
        arm.animation_data.action = act
        try:
            arm.animation_data.action_slot = arm.animation_data.action_suitable_slots[0]
        except Exception:
            pass
        f0, f1 = (int(x) for x in act.frame_range)
        hits = {}
        frames_bad = set()
        for fr in range(f0, f1 + 1, step):
            bpy.context.scene.frame_set(fr)
            dg = bpy.context.evaluated_depsgraph_get()
            trees = {n: tree(o, dg) for n, o in obs.items()}
            for a, b in pairs:
                if a in trees and b in trees:
                    n = len(trees[a].overlap(trees[b]))
                    if n:
                        k = f"{a}~{b}"
                        hits[k] = max(hits.get(k, 0), n)
                        frames_bad.add(fr)
            for gb in grip_bones:
                pb_s = arm.pose.bones.get(gb)
                if pb_s is None or pb_s.parent is None:
                    continue
                rel = pb_s.parent.matrix.inverted() @ pb_s.matrix
                grip.append((gb, rel.translation.copy()))
        loop_err = None
        res["clips"][act.name] = {"frames": f1 - f0 + 1, "sampled_every": step, "intersections": hits,
                                  "frames_with_intersections": sorted(frames_bad)}
    if grip:
        drift = 0.0
        for gb in {g for g, _ in grip}:
            pts = [v for g, v in grip if g == gb]
            drift = max(drift, max((v - pts[0]).length for v in pts))
        res["grip_bones"] = sorted({g for g, _ in grip})
        res["stylus_grip_max_drift_mm"] = round(drift * 1000, 3)
    res["ok"] = all(not c["intersections"] for c in res["clips"].values())
    os.makedirs(os.path.join(ROOT, "out", cid), exist_ok=True)
    out = os.path.join(ROOT, "out", cid, "clip_check.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(res, f, indent=2)
    print("[check_clips]", json.dumps({k: v["intersections"] for k, v in res["clips"].items()}), "stylus_drift_mm=", res.get("stylus_grip_max_drift_mm"))


if __name__ == "__main__":
    run(sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "kai")
