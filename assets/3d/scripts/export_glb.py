"""Export GLB ottimizzato (Draco) di un personaggio:  blender -b --factory-startup -P export_glb.py -- kai
- scala in metri, Y su, origine ai piedi; 6 clip (NLA) + morph target; contorni come mesh `*_outline`.
- I materiali toon (nodi) non sono esportabili in glTF: si crea un gemello Principled con lo stesso colore base
  (e custom property `kind`: toon | unlit | screen | outline). L'app li sostituisce con MeshToonMaterial."""
import os, sys, json, struct
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy

ROOT = os.path.dirname(HERE)


def make_export_twins():
    for mat in bpy.data.materials:
        if not mat.use_nodes or "base_hex" not in mat:
            continue
        kind = mat.get("kind", "toon")
        rgb = tuple(mat.diffuse_color[:3])
        tex = None
        for n in mat.node_tree.nodes:
            if n.type == "TEX_IMAGE":
                tex = n.image
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        pb = nt.nodes.new("ShaderNodeBsdfPrincipled")
        pb.inputs["Base Color"].default_value = (*rgb, 1)
        pb.inputs["Roughness"].default_value = 1.0
        pb.inputs["Metallic"].default_value = 0.0
        pb.inputs["Specular IOR Level"].default_value = 0.0
        if tex is not None:
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = tex
            nt.links.new(tn.outputs["Color"], pb.inputs["Base Color"])
            if kind in ("screen", "unlit", "hologram"):
                nt.links.new(tn.outputs["Color"], pb.inputs["Emission Color"])
                pb.inputs["Emission Strength"].default_value = 1.0
        elif kind in ("unlit", "outline", "additive", "glass"):
            pb.inputs["Emission Color"].default_value = (*rgb, 1)
            pb.inputs["Emission Strength"].default_value = 1.0
        if kind == "glass":
            pb.inputs["Alpha"].default_value = float(mat.get("opacity", 0.45))
            try:
                mat.surface_render_method = "BLENDED"
            except Exception:
                pass
        nt.links.new(pb.outputs["BSDF"], out.inputs["Surface"])
        mat.use_backface_culling = (kind == "outline")


def read_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    n = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20:20 + n].decode("utf-8"))


def glb_stats(path):
    j = read_glb(path)
    tris = 0
    outline_tris = 0
    for m in j.get("meshes", []):
        for p in m["primitives"]:
            if p.get("mode", 4) != 4:
                continue
            cnt = j["accessors"][p["indices"]]["count"] if "indices" in p else j["accessors"][p["attributes"]["POSITION"]]["count"]
            tris += cnt // 3
            if m["name"].endswith("_outline"):
                outline_tris += cnt // 3
    morphs = []
    for m in j.get("meshes", []):
        names = (m.get("extras") or {}).get("targetNames")
        if names:
            morphs.append({"mesh": m["name"], "targets": names})
    return dict(
        triangles_total=tris, triangles_outline=outline_tris, triangles_without_outline=tris - outline_tris,
        file_bytes=os.path.getsize(path), clips=[a["name"] for a in j.get("animations", [])],
        morph_targets=morphs, nodes=len(j["nodes"]), meshes=len(j["meshes"]), materials=[m["name"] for m in j["materials"]],
        draco="KHR_draco_mesh_compression" in j.get("extensionsUsed", []),
        clip_durations={a["name"]: round(max(j["accessors"][s["input"]]["max"][0] for s in a["samplers"]), 3) for a in j.get("animations", [])},
    )


def export(cid):
    path = os.path.join(ROOT, "blender", f"{cid}.blend")
    bpy.ops.wm.open_mainfile(filepath=path)
    outdir = os.path.join(ROOT, "out", cid)
    os.makedirs(outdir, exist_ok=True)
    glb = os.path.join(outdir, f"{cid}.glb")
    make_export_twins()
    scn = bpy.context.scene
    scn.frame_set(0)
    arm = bpy.data.objects[f"ARM_{cid}"]
    # tutte le track NLA attive (nessun mute)
    for ob in bpy.data.objects:
        for ad in (ob.animation_data, getattr(getattr(ob.data, "shape_keys", None), "animation_data", None) if ob.type == "MESH" else None):
            if ad:
                ad.action = None
                for tr in ad.nla_tracks:
                    tr.mute = False
    bpy.ops.object.select_all(action="DESELECT")
    sel = []
    for ob in bpy.data.objects:
        if ob.type in ("MESH", "ARMATURE"):
            ob.hide_viewport = False
            ob.hide_render = False
            ob.hide_set(False)
            ob.select_set(True)
            sel.append(ob)
    bpy.context.view_layer.objects.active = arm
    kw = dict(
        filepath=glb, export_format="GLB", use_selection=True, export_apply=False, export_yup=True,
        export_materials="EXPORT", export_image_format="AUTO", export_texcoords=True, export_normals=True,
        export_skins=True, export_def_bones=False, export_influence_nb=4,
        export_animations=True, export_animation_mode="NLA_TRACKS", export_force_sampling=True, export_frame_step=1,
        export_optimize_animation_size=False, export_morph=True, export_morph_normal=False, export_morph_tangent=False,
        export_extras=True, export_cameras=False, export_lights=False,
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14, export_draco_normal_quantization=10, export_draco_texcoord_quantization=12,
        export_draco_color_quantization=10, export_draco_generic_quantization=12,
        # v3: il fascio dell'ologramma porta l'alpha nel colore di vertice `fx_alpha` (COLOR_0)
        export_vertex_color="NAME", export_vertex_color_name="fx_alpha", export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=False,
    )
    avail = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    kw = {k: v for k, v in kw.items() if k in avail}
    bpy.ops.export_scene.gltf(**kw)
    st = glb_stats(glb)
    # altezza e verifica origine
    import mathutils
    zs = []
    for ob in bpy.data.objects:
        if ob.type == "MESH" and not ob.name.endswith("_outline"):
            for v in ob.bound_box:
                zs.append((ob.matrix_world @ mathutils.Vector(v)).z)
    st["height_m_rest_pose"] = round(max(zs) - min(zs), 3)
    st["min_z"] = round(min(zs), 4)
    st["bones"] = len(arm.data.bones)
    st["bone_names"] = [b.name for b in arm.data.bones]
    st["source"] = f"assets/3d/blender/{cid}.blend"
    st["budget_triangles_max"] = 15000
    st["budget_ok"] = st["triangles_total"] <= 15000
    cfgp = os.path.join(ROOT, "characters", f"{cid}.json")
    cfg = json.load(open(cfgp, encoding="utf-8")) if os.path.exists(cfgp) else {}
    st["version"] = "v3-eroe" if cfg.get("hero") else "v2"
    st["loop_clips"] = ["idle", "working", "talking", "waiting", "error"]
    st["material_kinds"] = {m.name: m.get("kind") for m in bpy.data.materials if m.get("kind")}
    st["once_clips"] = ["celebrate"]
    st["glow_materials"] = sorted(m.name for m in bpy.data.materials if m.get("glow"))
    st["toon"] = {m.name: {"kind": m.get("kind"), "base": m.get("base_hex"), "shade": m.get("shade_hex"), "steps": m.get("toon_steps"),
                           "threshold": m.get("toon_threshold"), "texture": m.get("texture")}
                  for m in bpy.data.materials if m.get("kind") == "toon"}
    cc = os.path.join(outdir, "clip_check.json")
    if os.path.exists(cc):
        c = json.load(open(cc, encoding="utf-8"))
        st["clip_check"] = {"ok": c["ok"], "pairs_checked": c["pairs_checked"], "frames": "tutti (passo 1)",
                            "intersections": {k: v["intersections"] for k, v in c["clips"].items()},
                            "stylus_grip_max_drift_mm": c.get("stylus_grip_max_drift_mm")}
    rp = os.path.join(outdir, "report.json")
    if os.path.exists(rp):  # la valutazione con la rubrica (scritta a mano dopo la revisione) sopravvive ai rebuild
        old = json.load(open(rp, encoding="utf-8"))
        for k in ("rubric",):
            if k in old:
                st[k] = old[k]
    with open(os.path.join(outdir, "report.json"), "w", encoding="utf-8") as f:
        json.dump(st, f, indent=2, ensure_ascii=False)
    print("[export_glb]", json.dumps({k: v for k, v in st.items() if k not in ("bone_names", "materials")}, ensure_ascii=False))


if __name__ == "__main__":
    export(sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "kai")
