"""Render della Caverna:  blender -b --factory-startup -P render_cave.py
out/cave/cave_overview.png (1920x1080, con Kai a station_01), cave_fallback_desktop.png, cave_fallback_mobile.png (1080x1920)."""
import os, sys, json, math
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from mathutils import Vector
from shared import scene as sc, screens
from shared.toon import hex_to_rgb
import render_common as rc

ROOT = rc.ROOT


def setup_world(scn, fog=True):
    w = bpy.data.worlds.new("cave_world")
    scn.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (*hex_to_rgb("#10142A"), 1)
    bg.inputs["Strength"].default_value = 0.9
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    if fog:
        vs = nt.nodes.new("ShaderNodeVolumeScatter")
        vs.inputs["Color"].default_value = (*hex_to_rgb("#4A5BC0"), 1)
        vs.inputs["Density"].default_value = 0.0045
        vs.inputs["Anisotropy"].default_value = 0.25
        nt.links.new(vs.outputs["Volume"], out.inputs["Volume"])


def setup_glow(scn, strength=0.55):
    try:
        ng = bpy.data.node_groups.new("cave_comp", "CompositorNodeTree")
        ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
        rl = ng.nodes.new("CompositorNodeRLayers")
        gl = ng.nodes.new("CompositorNodeGlare")
        go = ng.nodes.new("NodeGroupOutput")
        gl.inputs["Type"].default_value = "Bloom"
        gl.inputs["Threshold"].default_value = 1.2
        gl.inputs["Strength"].default_value = strength
        gl.inputs["Size"].default_value = 0.55
        ng.links.new(rl.outputs["Image"], gl.inputs["Image"])
        ng.links.new(gl.outputs["Image"], go.inputs[0])
        scn.compositing_node_group = ng
    except Exception as e:
        print("[glow] non disponibile:", e)


def run():
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "blender", "cave.blend"))
    scn = bpy.context.scene
    # contenuti schermi (solo render)
    stations = json.load(open(os.path.join(ROOT, "shared", "stations.json"), encoding="utf-8"))["stations"]
    for n in range(1, 25):
        d = next((s for s in stations if s["n"] == n), None)
        mat = bpy.data.materials[f"screen_station_{n:02d}"]
        screens.apply(mat, screens.station_image(f"scr_{n}", d["color"] if d else "#505678", active=bool(d and n <= 3 or d and n % 2 == 0), seed=n))
    screens.apply(bpy.data.materials["screen_kpi_wall"], screens.kpi_image("scr_kpi"))
    for nm in ("console", "console_left", "console_right"):
        screens.apply(bpy.data.materials[f"screen_{nm}"], screens.station_image("scr_" + nm, "#6F8CFF", seed=len(nm)))
    for nm in ("maps", "maps_wall"):
        screens.apply(bpy.data.materials[f"screen_{nm}"], screens.map_image("scr_" + nm))
    screens.apply(bpy.data.materials["screen_archive"], screens.archive_image("scr_archive"))

    # Kai alla postazione 01
    kai_path = os.path.join(ROOT, "blender", "kai.blend")
    with bpy.data.libraries.load(kai_path, link=False) as (src, dst):
        dst.collections = ["COL_kai"]
    kc = dst.collections[0]
    scn.collection.children.link(kc)
    anchor = bpy.data.objects["anchor_station_01"]
    arm = bpy.data.objects["ARM_kai"]
    arm.location = anchor.matrix_world.translation
    arm.rotation_euler = anchor.rotation_euler
    for o in bpy.data.objects:
        if o.name == "kai_outline":
            o.hide_render = True
        if o.name.startswith("hair") or o.name.endswith("_face") or o.name == "kai_outline":
            o.visible_shadow = False
    rc.play_clip("kai", "working", 0.6)
    for k in bpy.data.objects["kai_face"].data.shape_keys.key_blocks:
        pass

    sc.setup_engine(scn, 1920, 1080, samples=48)
    setup_world(scn, fog=True)
    try:
        scn.eevee.use_volumetric_shadows = True
    except Exception:
        pass
    # luci (da cave_lights.json) + spot colorati
    for o in [o for o in bpy.data.objects if o.type == "LIGHT"]:
        pass
    setup_glow(scn)
    cface = bpy.data.collections.get("COL_kai_face")
    # Freestyle: linee d'inchiostro sottili, escluse le facce e le strutture dell'ambiente (solo Kai)
    cstr = bpy.data.collections.new("COL_env_for_lines")
    scn.render.use_freestyle = True
    scn.render.line_thickness_mode = "ABSOLUTE"
    scn.render.line_thickness = 1.6
    vl = scn.view_layers[0]
    fs = vl.freestyle_settings
    import math as _m
    fs.crease_angle = _m.radians(120)
    for ls in list(fs.linesets):
        fs.linesets.remove(ls)
    # v2: due set di linee solo su Kai (silhouette spessa, linee interne sottili), inchiostro tinto
    from shared.toon import hex_to_rgb as _h
    ink = _h(json.load(open(os.path.join(ROOT, "shared", "palette.json"), encoding="utf-8"))["ink"])
    for name, px, sel in (("kai_outer", 3.4, ("select_silhouette", "select_border")),
                          ("kai_inner", 1.5, ("select_crease", "select_material_boundary"))):
        ls = fs.linesets.new(name)
        for k in ("select_silhouette", "select_border", "select_crease", "select_contour", "select_external_contour",
                  "select_material_boundary", "select_edge_mark"):
            setattr(ls, k, k in sel)
        ls.select_by_collection = True
        ls.collection = bpy.data.collections["COL_kai_mesh"]
        ls.collection_negation = "INCLUSIVE"
        sc._style(ls, ink, px)
    # luce toon di Kai orientata dalla camera, rim corallo (il neon della sua postazione)
    rc.TOON_LIGHT.update(rim_color=(1.0, 0.42, 0.48), rim_strength=0.95)
    shots = [
        ("cave_overview.png", 1920, 1080, (0, -15.5, 7.6), (0, 4.0, 2.2), 22),
        ("cave_fallback_desktop.png", 1920, 1080, (0, -14.0, 6.6), (0, 4.5, 2.4), 24),
        ("cave_fallback_mobile.png", 1080, 1920, (0, -6.0, 8.4), (0, 7.5, 2.9), 20),
        ("cave_station_kai.png", 1920, 1080, tuple(anchor.matrix_world.translation + Vector((1.9, -3.4, 0.85))), tuple(anchor.matrix_world.translation + Vector((0.0, 0.0, 0.62))), 50),
    ]
    outdir = os.path.join(ROOT, "out", "cave")
    os.makedirs(outdir, exist_ok=True)
    for name, w, h, loc, tgt, lens in shots:
        scn.render.resolution_x, scn.render.resolution_y = w, h
        rc.shot(scn, os.path.join(outdir, name), loc, tgt, lens=lens)


if __name__ == "__main__":
    run()
