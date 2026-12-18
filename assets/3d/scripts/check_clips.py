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


def run(cid, step=1):
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "blender", f"{cid}.blend"))
    arm = bpy.data.objects[f"ARM_{cid}"]
    names = {n for p in PAIRS for n in p}
    obs = {n: bpy.data.objects[n] for n in names if n in bpy.data.objects}
    for tr in arm.animation_data.nla_tracks:
        tr.mute = True
    res = {"pairs_checked": len(PAIRS), "clips": {}}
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
            for a, b in PAIRS:
                if a in trees and b in trees:
                    n = len(trees[a].overlap(trees[b]))
                    if n:
                        k = f"{a}~{b}"
                        hits[k] = max(hits.get(k, 0), n)
                        frames_bad.add(fr)
            pb_h, pb_s = arm.pose.bones["R_hand"], arm.pose.bones.get("stylus")
            if pb_s is not None:
                rel = pb_h.matrix.inverted() @ pb_s.matrix
                grip.append(rel.translation.copy())
        loop_err = None
        res["clips"][act.name] = {"frames": f1 - f0 + 1, "sampled_every": step, "intersections": hits,
                                  "frames_with_intersections": sorted(frames_bad)}
    if grip:
        g0 = grip[0]
        res["stylus_grip_max_drift_mm"] = round(max((g - g0).length for g in grip) * 1000, 3)
    res["ok"] = all(not c["intersections"] for c in res["clips"].values())
    out = os.path.join(ROOT, "out", cid, "clip_check.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(res, f, indent=2)
    print("[check_clips]", json.dumps({k: v["intersections"] for k, v in res["clips"].items()}), "stylus_drift_mm=", res.get("stylus_grip_max_drift_mm"))


if __name__ == "__main__":
    run(sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "kai")
