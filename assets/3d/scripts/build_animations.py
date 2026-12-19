"""Aggiunge le 6 clip a blender/<id>.blend:  blender -b --factory-startup -P build_animations.py -- kai
L'insieme di clip e' scelto da characters/<id>.json -> "animations" (standard = Kai; vedi anim_sets.CLIP_SETS)."""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import animations
import anim_sets

ROOT = os.path.dirname(HERE)
cid = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "kai"
cfg = json.load(open(os.path.join(ROOT, "characters", f"{cid}.json"), encoding="utf-8"))
path = os.path.join(ROOT, "blender", f"{cid}.blend")
bpy.ops.wm.open_mainfile(filepath=path)
arm = bpy.data.objects[f"ARM_{cid}"]
face = bpy.data.objects[f"{cid}_face"]
anim_sets.CFG.clear()
anim_sets.CFG.update(cfg)
clips = anim_sets.clip_set(cfg)
rep = animations.bake_all(arm, face, clips=clips)
print("[build_animations]", json.dumps(rep))
bpy.ops.wm.save_as_mainfile(filepath=path)
