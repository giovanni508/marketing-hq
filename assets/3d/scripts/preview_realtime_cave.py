"""Controllo qualita': come appare la Caverna IN TEMPO REALE con la sola illuminazione cotta.
  blender -b --factory-startup -P preview_realtime_cave.py
Emula l'app (three.js MeshStandardMaterial + lightMap su UV1 + emissivi + FX additivi, nessuna luce dinamica,
nessuna nebbia volumetrica) con Eevee: colore base (texture x tinta) x irradianza decodificata da cave_lightmap.webp
+ emissione. Niente riflessi speculari (nell'app li aggiunge l'environment map). Uscita: out/cave/cave_realtime_preview.png"""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from shared import scene as sc

ROOT = os.path.dirname(HERE)


def run():
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "blender", "cave.blend"))
    scn = bpy.context.scene
    bake = json.load(open(os.path.join(ROOT, "blender", "cave_bake.json")))
    lm = bpy.data.images.load(os.path.join(ROOT, "out", "cave", "cave_lightmap.webp"))
    lm.colorspace_settings.name = "sRGB"
    scale = bake["lightmap_scale"]
    for m in bpy.data.materials:
        if m.get("kind") != "pbr" or not m.node_tree:
            continue
        nt = m.node_tree
        bsdf = nt.nodes.get("BSDF")
        mix = next((n for n in nt.nodes if n.type == "MIX" and n.blend_type == "MULTIPLY"), None)
        if bsdf is None or mix is None:
            continue
        uvn = nt.nodes.new("ShaderNodeUVMap"); uvn.uv_map = "Lightmap"
        tn = nt.nodes.new("ShaderNodeTexImage"); tn.image = lm
        nt.links.new(uvn.outputs["UV"], tn.inputs["Vector"])
        mul = nt.nodes.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"
        mul.inputs["Factor"].default_value = 1.0
        nt.links.new(mix.outputs["Result"], mul.inputs["A"])
        nt.links.new(tn.outputs["Color"], mul.inputs["B"])
        emi = nt.nodes.new("ShaderNodeEmission")
        emi.inputs["Strength"].default_value = scale
        nt.links.new(mul.outputs["Result"], emi.inputs["Color"])
        out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
        nt.links.new(emi.outputs["Emission"], out.inputs["Surface"])
    for o in [o for o in bpy.data.objects if o.type == "LIGHT"]:
        o.hide_render = True
    sc.setup_engine(scn, 1280, 720, samples=16)
    scn.render.image_settings.color_mode = "RGB"
    w = bpy.data.worlds.new("rt")
    scn.world = w
    scn.view_settings.view_transform = "AgX"
    scn.view_settings.exposure = 0.35
    cam = sc.add_camera("CAM_rt", (0, -15.5, 7.6), (0, 4.0, 2.2), lens=22)
    scn.camera = cam
    sc.render_to(scn, os.path.join(ROOT, "out", "cave", "cave_realtime_preview.png"))
    print("[preview_realtime_cave] ok")


if __name__ == "__main__":
    run()
