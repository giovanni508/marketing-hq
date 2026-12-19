"""Render della Caverna realistica (v3):  blender -b --factory-startup -P render_cave.py [-- --preview]
Cycles (GPU OptiX se disponibile, denoise), nebbia volumetrica reale (volume a cubo, non esportato), luci della
scena (COL_cave_lights), schermi con contenuti segnaposto, ologrammi additivi; i coni additivi `cave_fx_light`
servono solo al GLB e qui sono nascosti. Kai eroe alla postazione 01 in cel shading con contorni Freestyle e rim.
Uscite (out/cave/): cave_overview.png (1920x1080), cave_station_kai.png, cave_fallback_desktop.png (1920x1080),
cave_fallback_mobile.png (1080x1920)."""
import os, sys, json, math, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from mathutils import Vector
from shared import scene as sc, screens
from shared.toon import hex_to_rgb
import render_common as rc

ROOT = rc.ROOT
PREVIEW = "--preview" in sys.argv


def setup_cycles(scn, samples):
    scn.render.engine = "CYCLES"
    cy = scn.cycles
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for t in ("OPTIX", "CUDA"):
            try:
                prefs.compute_device_type = t
                prefs.get_devices()
                ok = False
                for d in prefs.devices:
                    d.use = d.type == t
                    ok = ok or d.use
                if ok:
                    cy.device = "GPU"
                    break
            except Exception:
                continue
    except Exception as e:
        print("[render_cave] GPU non disponibile:", e)
    cy.samples = samples
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = 0.02
    cy.use_denoising = True
    try:
        cy.denoiser = "OPTIX" if cy.device == "GPU" else "OPENIMAGEDENOISE"
    except Exception:
        pass
    cy.max_bounces = 6
    cy.diffuse_bounces = 3
    cy.glossy_bounces = 3
    cy.transmission_bounces = 4
    cy.volume_bounces = 0
    cy.transparent_max_bounces = 16
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    cy.sample_clamp_indirect = 8.0
    try:
        cy.volume_step_rate = 4.0
        cy.volume_preview_step_rate = 4.0
    except Exception:
        pass
    scn.view_settings.view_transform = "AgX"
    for look in ("AgX - Punchy", "Punchy", "AgX - Medium High Contrast", "Medium High Contrast"):
        try:
            scn.view_settings.look = look
            break
        except Exception:
            continue
    scn.view_settings.exposure = 0.25
    scn.render.film_transparent = False
    scn.render.image_settings.file_format = "PNG"
    scn.render.image_settings.color_mode = "RGB"


def setup_world(scn):
    w = bpy.data.worlds.new("cave_world")
    scn.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (*hex_to_rgb("#1A2440"), 1)
    bg.inputs["Strength"].default_value = 0.06
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def add_haze(scn, density=0.018):
    """Volume di foschia che riempie la Caverna (solo render)."""
    me = bpy.data.meshes.new("VOL_haze")
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("VOL_haze", me)
    scn.collection.objects.link(ob)
    ob.scale = (36, 36, 15)
    ob.location = (0, 0, 7.4)
    mat = bpy.data.materials.new("VOL_haze")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    outn = nt.nodes.new("ShaderNodeOutputMaterial")
    pv = nt.nodes.new("ShaderNodeVolumePrincipled")
    pv.inputs["Color"].default_value = (*hex_to_rgb("#B8C6FF"), 1)
    pv.inputs["Density"].default_value = density
    pv.inputs["Anisotropy"].default_value = 0.45
    # foschia un po' piu' densa in basso
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Object"], sep.inputs["Vector"])
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = -0.5
    mr.inputs["From Max"].default_value = 0.5
    mr.inputs["To Min"].default_value = density * 1.6
    mr.inputs["To Max"].default_value = density * 0.6
    nt.links.new(sep.outputs["Z"], mr.inputs["Value"])
    nt.links.new(mr.outputs["Result"], pv.inputs["Density"])
    nt.links.new(pv.outputs["Volume"], outn.inputs["Volume"])
    me.materials.append(mat)
    ob.visible_shadow = False
    return ob


def setup_glow(scn, strength=0.35):
    try:
        ng = bpy.data.node_groups.new("cave_comp", "CompositorNodeTree")
        ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
        rl = ng.nodes.new("CompositorNodeRLayers")
        gl = ng.nodes.new("CompositorNodeGlare")
        go = ng.nodes.new("NodeGroupOutput")
        gl.inputs["Type"].default_value = "Bloom"
        gl.inputs["Threshold"].default_value = 1.4
        gl.inputs["Strength"].default_value = strength
        gl.inputs["Size"].default_value = 0.6
        ng.links.new(rl.outputs["Image"], gl.inputs["Image"])
        ng.links.new(gl.outputs["Image"], go.inputs[0])
        scn.compositing_node_group = ng
    except Exception as e:
        print("[glow] non disponibile:", e)


def apply_screens(stations):
    for n in range(1, 25):
        d = next((s for s in stations if s["n"] == n), None)
        mat = bpy.data.materials[f"screen_station_{n:02d}"]
        screens.apply(mat, screens.station_image(f"scr_{n}", d["color"] if d else "#505678", active=bool(d), seed=n))
    screens.apply(bpy.data.materials["screen_kpi_wall"], screens.kpi_image("scr_kpi"))
    for nm in ("console", "console_left", "console_right"):
        screens.apply(bpy.data.materials[f"screen_{nm}"], screens.station_image("scr_" + nm, "#6F8CFF", seed=len(nm)))
    for nm in ("maps", "maps_wall"):
        screens.apply(bpy.data.materials[f"screen_{nm}"], screens.map_image("scr_" + nm))
    screens.apply(bpy.data.materials["screen_archive"], screens.archive_image("scr_archive"))
    for m in bpy.data.materials:
        if m.name.startswith("screen_") and m.node_tree:
            for nd in m.node_tree.nodes:
                if nd.type == "EMISSION":
                    nd.inputs["Strength"].default_value = 2.6


def place_kai(scn, clip="working", t=0.6):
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
        if o.name in kc.all_objects.keys() and o.type == "MESH":
            # il personaggio toon e' emissivo: non deve illuminare la scena ne' proiettare ombre sporche
            o.visible_diffuse = False
            o.visible_glossy = True
            o.visible_volume_scatter = False
    rc.play_clip("kai", clip, t)
    return anchor


def kai_lines(scn):
    scn.render.use_freestyle = True
    scn.render.line_thickness_mode = "ABSOLUTE"
    scn.render.line_thickness = 1.0
    fs = scn.view_layers[0].freestyle_settings
    fs.crease_angle = math.radians(120)
    for ls in list(fs.linesets):
        fs.linesets.remove(ls)
    ink = hex_to_rgb(json.load(open(os.path.join(ROOT, "shared", "palette.json"), encoding="utf-8"))["ink"])
    for name, px, sel in (("kai_outer", 3.0, ("select_silhouette", "select_border")),
                          ("kai_inner", 1.3, ("select_crease", "select_material_boundary"))):
        ls = fs.linesets.new(name)
        for k in ("select_silhouette", "select_border", "select_crease", "select_contour", "select_external_contour",
                  "select_material_boundary", "select_edge_mark"):
            setattr(ls, k, k in sel)
        ls.select_by_collection = True
        ls.collection = bpy.data.collections["COL_kai_mesh"]
        ls.collection_negation = "INCLUSIVE"
        sc._style(ls, ink, px)
    return fs


def run():
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "blender", "cave.blend"))
    scn = bpy.context.scene
    stations = json.load(open(os.path.join(ROOT, "shared", "stations.json"), encoding="utf-8"))["stations"]
    apply_screens(stations)
    fxl = bpy.data.objects.get("cave_fx_light")
    if fxl:
        fxl.hide_render = True
    setup_cycles(scn, 48 if PREVIEW else 384)
    setup_world(scn)
    add_haze(scn)
    anchor = place_kai(scn)
    setup_glow(scn)
    kai_lines(scn)
    # luce toon di Kai orientata dalla camera; rim nel colore dei pannelli luminosi per staccarlo dallo sfondo scuro
    rc.TOON_LIGHT.update(rim_color=(0.55, 1.0, 0.98), rim_strength=1.0)
    a = anchor.matrix_world.translation
    shots = [
        ("cave_overview.png", 1920, 1080, (0, -15.5, 7.6), (0, 4.0, 2.2), 22),
        ("cave_station_kai.png", 1920, 1080, tuple(a + Vector((2.75, -2.05, 1.10))), tuple(a + Vector((-0.10, 0.10, 0.52))), 34),
        ("cave_fallback_desktop.png", 1920, 1080, (0, -14.0, 6.6), (0, 4.5, 2.4), 24),
        ("cave_fallback_mobile.png", 1080, 1920, (0, -6.0, 8.4), (0, 7.5, 2.9), 20),
    ]
    outdir = os.path.join(ROOT, "out", "cave")
    os.makedirs(outdir, exist_ok=True)
    only = [x for x in sys.argv if x.endswith(".png")]
    for name, w, h, loc, tgt, lens in shots:
        if only and name not in only:
            continue
        t = time.time()
        f = 0.5 if PREVIEW else 1.0
        scn.render.resolution_x, scn.render.resolution_y = int(w * f), int(h * f)
        scn.render.line_thickness = f
        rc.shot(scn, os.path.join(outdir, name), loc, tgt, lens=lens)
        print(f"[render_cave] {name} {time.time() - t:.1f}s")


if __name__ == "__main__":
    run()
