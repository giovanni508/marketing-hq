"""Illuminazione precalcolata della Caverna:  blender -b --factory-startup -P bake_cave.py
1. UV "Lightmap" (seconda UV, TEXCOORD_1 nel glTF) condivisa da tutti gli oggetti statici in un solo atlante;
   la roccia e la cupola hanno densita' ridotta (la luce li' varia lentamente).
2. Cycles (GPU) cuoce:
   - AO (2048^2)            -> blender/tex/cave_ao.png, collegato all'occlusion del glTF (texCoord 1);
   - luce diffusa (2048^2)  -> out/cave/cave_lightmap.webp: irradianza (diretta + indiretta, neon compresi, SENZA
     albedo) codificata sRGB e divisa per `lightmap_scale` (in report.json): l'app la usa come `lightMap`.
Le luci sono quelle di COL_cave_lights (le stesse del render). Salva cave.blend."""
import os, sys, json, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import numpy as np

ROOT = os.path.dirname(HERE)
RES = 2048
LOW_DENSITY = {"cave_rock": 0.35, "cave_floor": 0.7, "overhead_rig": 0.6, "cave_wall": 0.75}


def static_objects():
    out = []
    for c in ("COL_cave_structure", "COL_cave_stations"):
        out += [o for o in bpy.data.collections[c].objects if o.type == "MESH"]
    return out


def lightmap_uv(obs):
    for o in obs:
        me = o.data
        if "Lightmap" not in me.uv_layers:
            me.uv_layers.new(name="Lightmap")
        me.uv_layers["UVMap"].active_render = True
        me.uv_layers.active = me.uv_layers["Lightmap"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    # densita' differenziata: rimpicciolisce le isole degli oggetti grandi e poco dettagliati
    for o in obs:
        k = LOW_DENSITY.get(o.name)
        if k:
            uv = o.data.uv_layers["Lightmap"].data
            a = np.zeros(len(uv) * 2, dtype=np.float32)
            uv.foreach_get("uv", a)
            uv.foreach_set("uv", a * k)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(udim_source="CLOSEST_UDIM", rotate=True, scale=True, margin_method="FRACTION", margin=0.0025)
    bpy.ops.object.mode_set(mode="OBJECT")


def setup_cycles(scn, samples):
    scn.render.engine = "CYCLES"
    cy = scn.cycles
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for t in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = t
            prefs.get_devices()
            if any(d.type == t for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == t
                cy.device = "GPU"
                break
        except Exception:
            continue
    cy.samples = samples
    cy.use_denoising = False
    cy.max_bounces = 6
    cy.diffuse_bounces = 4
    cy.sample_clamp_indirect = 6.0


def add_targets(obs, img):
    mats = {m for o in obs for m in o.data.materials if m}
    for m in mats:
        nt = m.node_tree
        for n in [n for n in nt.nodes if n.name in ("BAKE_TARGET", "BAKE_UV")]:
            nt.nodes.remove(n)
        uvn = nt.nodes.new("ShaderNodeUVMap")
        uvn.name = "BAKE_UV"
        uvn.uv_map = "Lightmap"
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.name = "BAKE_TARGET"
        tn.image = img
        nt.links.new(uvn.outputs["UV"], tn.inputs["Vector"])
        for n in nt.nodes:
            n.select = False
        tn.select = True
        nt.nodes.active = tn
    return mats


def remove_targets(mats):
    for m in mats:
        nt = m.node_tree
        for n in [n for n in nt.nodes if n.name in ("BAKE_TARGET", "BAKE_UV")]:
            nt.nodes.remove(n)


def gltf_output_group():
    """Gruppo `glTF Material Output` riconosciuto dall'exporter: input Occlusion (texCoord dalla UV collegata)."""
    ng = bpy.data.node_groups.get("glTF Material Output")
    if ng:
        return ng
    ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
    ng.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    ng.interface.new_socket("Thickness", in_out="INPUT", socket_type="NodeSocketFloat")
    ng.nodes.new("NodeGroupInput")
    return ng


def hook_ao(mats, ao_img):
    for m in mats:
        if m.get("kind") not in ("pbr",):
            continue
        nt = m.node_tree
        for n in [n for n in nt.nodes if n.name.startswith("AO_")]:
            nt.nodes.remove(n)
        uvn = nt.nodes.new("ShaderNodeUVMap"); uvn.name = "AO_uv"; uvn.uv_map = "Lightmap"
        tn = nt.nodes.new("ShaderNodeTexImage"); tn.name = "AO_tex"; tn.image = ao_img
        sep = nt.nodes.new("ShaderNodeSeparateColor"); sep.name = "AO_sep"
        grp = nt.nodes.new("ShaderNodeGroup"); grp.name = "AO_gltf"; grp.node_tree = gltf_output_group()
        nt.links.new(uvn.outputs["UV"], tn.inputs["Vector"])
        nt.links.new(tn.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Red"], grp.inputs["Occlusion"])
        m["occlusion"] = "cave_ao (UV1)"


def dilate_noise_filter(a, mask, it=2):
    """Smussa il rumore del bake dentro le isole (media 3x3 pesata dalla maschera) senza sbordare."""
    m = mask.astype(np.float32)[..., None]
    for _ in range(it):
        s = np.zeros_like(a)
        w = np.zeros_like(m)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                s += np.roll(np.roll(a * m, dy, 0), dx, 1)
                w += np.roll(np.roll(m, dy, 0), dx, 1)
        a = np.where(m > 0, s / np.maximum(w, 1e-6), a)
    return a


def run():
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "blender", "cave.blend"))
    scn = bpy.context.scene
    obs = static_objects()
    for o in bpy.data.objects:
        if o.type == "MESH" and o not in obs:
            o.hide_render = True   # FX additivi esclusi dal bake
    t = time.time()
    lightmap_uv(obs)
    print(f"[bake_cave] UV lightmap {time.time() - t:.1f}s")
    setup_cycles(scn, 96)
    scn.world = scn.world or bpy.data.worlds.new("W")
    scn.world.light_settings.distance = 1.2
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    texdir = os.path.join(ROOT, "blender", "tex")
    os.makedirs(texdir, exist_ok=True)
    # --- AO
    ao = bpy.data.images.new("cave_ao", RES, RES, alpha=False, float_buffer=False)
    ao.colorspace_settings.name = "Non-Color"
    mats = add_targets(obs, ao)
    t = time.time()
    bpy.ops.object.bake(type="AO", margin=6, use_clear=True, target="IMAGE_TEXTURES")
    print(f"[bake_cave] AO {time.time() - t:.1f}s")
    a = np.array(ao.pixels[:], dtype=np.float32).reshape(RES, RES, 4)
    mask = a[..., 3] > 0.5
    a[..., :3] = dilate_noise_filter(a[..., :3], mask, 1)
    ao.pixels.foreach_set(a.ravel())
    ao.filepath_raw = os.path.join(texdir, "cave_ao.png")
    ao.file_format = "PNG"
    ao.save()
    # --- luce diffusa (irradianza senza albedo)
    lm = bpy.data.images.new("cave_lightmap_hdr", RES, RES, alpha=False, float_buffer=True)
    lm.colorspace_settings.name = "Non-Color"
    for m in mats:
        m.node_tree.nodes["BAKE_TARGET"].image = lm
    scn.cycles.samples = 384
    bk = scn.render.bake
    bk.use_pass_direct = True
    bk.use_pass_indirect = True
    bk.use_pass_color = False
    t = time.time()
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, margin=6, use_clear=True, target="IMAGE_TEXTURES")
    print(f"[bake_cave] diffusa {time.time() - t:.1f}s")
    L = np.array(lm.pixels[:], dtype=np.float32).reshape(RES, RES, 4)
    rgb = dilate_noise_filter(L[..., :3], mask, 2)
    vals = rgb[mask]
    scale = float(np.percentile(vals.max(-1), 99.5)) if vals.size else 1.0
    enc = np.clip(rgb / max(scale, 1e-6), 0, 1)
    enc = np.where(enc <= 0.0031308, enc * 12.92, 1.055 * np.power(enc, 1 / 2.4) - 0.055)
    out = bpy.data.images.new("cave_lightmap", RES, RES, alpha=False)
    px = np.ones((RES, RES, 4), dtype=np.float32)
    px[..., :3] = enc
    out.pixels.foreach_set(px.ravel())
    outdir = os.path.join(ROOT, "out", "cave")
    os.makedirs(outdir, exist_ok=True)
    out.filepath_raw = os.path.join(outdir, "cave_lightmap.webp")
    out.file_format = "WEBP"
    scn.render.image_settings.quality = 85
    out.save()
    remove_targets(mats)
    bpy.data.images.remove(lm)
    hook_ao(mats, ao)
    info = dict(lightmap_file="out/cave/cave_lightmap.webp", lightmap_size=RES, lightmap_scale=round(scale, 5),
                lightmap_uv="TEXCOORD_1 (UV 'Lightmap')", ao_file="nel GLB: occlusionTexture, texCoord 1", ao_size=RES,
                note="valore lineare dell'irradianza = sRGB->lineare(texel) * lightmap_scale; in three.js "
                     "material.lightMap = tex (colorSpace SRGB, channel 1), lightMapIntensity = lightmap_scale * PI")
    json.dump(info, open(os.path.join(ROOT, "blender", "cave_bake.json"), "w"), indent=1)
    for o in bpy.data.objects:
        o.hide_render = False
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "blender", "cave.blend"))
    print("[bake_cave]", json.dumps(info))


if __name__ == "__main__":
    run()
