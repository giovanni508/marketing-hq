"""Export GLB della Caverna realistica (Draco + texture WebP) + report.json:  blender -b --factory-startup -P export_cave.py
Materiali PBR glTF 1:1 (baseColor x factor, metallicRoughness, normal, emissive + KHR_materials_emissive_strength,
occlusion = AO cotto su TEXCOORD_1). Gli FX additivi diventano gemelli con extras.kind = "additive"."""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import export_glb as eg

ROOT = os.path.dirname(HERE)
BUDGET_TRIS = 120000
BUDGET_BYTES = 8 * 1024 * 1024


def additive_twins():
    for mat in bpy.data.materials:
        if mat.get("kind") != "additive" or not mat.use_nodes:
            continue
        rgb = tuple(mat.diffuse_color[:3])
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        pb = nt.nodes.new("ShaderNodeBsdfPrincipled")
        pb.inputs["Base Color"].default_value = (*rgb, 1)
        pb.inputs["Roughness"].default_value = 1.0
        pb.inputs["Emission Color"].default_value = (*rgb, 1)
        pb.inputs["Emission Strength"].default_value = 1.0
        nt.links.new(pb.outputs["BSDF"], out.inputs["Surface"])


def run():
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "blender", "cave.blend"))
    outdir = os.path.join(ROOT, "out", "cave")
    os.makedirs(outdir, exist_ok=True)
    glb = os.path.join(outdir, "cave.glb")
    additive_twins()
    bpy.ops.object.select_all(action="DESELECT")
    cave = bpy.data.collections["COL_cave"]
    for ob in cave.all_objects:
        if ob.type in ("MESH", "EMPTY"):
            ob.hide_set(False)
            ob.select_set(True)
    kw = dict(filepath=glb, export_format="GLB", use_selection=True, export_yup=True, export_materials="EXPORT",
              export_texcoords=True, export_normals=True, export_tangents=False, export_animations=False, export_extras=True,
              export_cameras=False, export_lights=False,
              export_vertex_color="NAME", export_vertex_color_name="fx_alpha", export_all_vertex_colors=False,
              export_active_vertex_color_when_no_material=False,
              export_image_format="WEBP", export_image_quality=80, export_image_webp_fallback=False,
              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
              export_draco_position_quantization=14, export_draco_normal_quantization=10, export_draco_texcoord_quantization=12,
              export_draco_color_quantization=8, export_draco_generic_quantization=12)
    avail = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    bpy.ops.export_scene.gltf(**{k: v for k, v in kw.items() if k in avail})
    st = eg.glb_stats(glb)
    j = eg.read_glb(glb)
    names = [n["name"] for n in j["nodes"]]
    mats = {m["name"]: m for m in j["materials"]}
    images = [dict(name=i.get("name"), mime=i.get("mimeType"), bytes=j["bufferViews"][i["bufferView"]]["byteLength"]) for i in j.get("images", [])]
    occl = sorted(n for n, m in mats.items() if "occlusionTexture" in m)
    occl_tc = sorted({m["occlusionTexture"].get("texCoord", 0) for m in mats.values() if "occlusionTexture" in m})
    screens = sorted(m for m in mats if m.startswith("screen_"))
    anchors = sorted(n for n in names if n.startswith("anchor_station_"))
    stations = sorted(n for n in names if n.startswith("station_"))
    lights = json.load(open(os.path.join(ROOT, "blender", "cave_lights.json")))
    bake = json.load(open(os.path.join(ROOT, "blender", "cave_bake.json"))) if os.path.exists(os.path.join(ROOT, "blender", "cave_bake.json")) else {}
    kinds = {}
    for m in bpy.data.materials:
        if m.get("kind"):
            kinds.setdefault(m["kind"], []).append(m.name)
    rep = dict(
        version="v3-realistica",
        triangles=st["triangles_total"], budget_triangles_max=BUDGET_TRIS, budget_triangles_ok=st["triangles_total"] <= BUDGET_TRIS,
        file_bytes=st["file_bytes"], budget_bytes_max=BUDGET_BYTES, budget_bytes_ok=st["file_bytes"] <= BUDGET_BYTES,
        draco=st["draco"], texture_format="image/webp (EXT_texture_webp)", images=images,
        objects=len(names), meshes=st["meshes"], materials=len(st["materials"]),
        material_kinds={k: sorted(v) for k, v in kinds.items()},
        occlusion=dict(materials=len(occl), texCoord=occl_tc, note="AO cotto con Cycles sulla seconda UV (TEXCOORD_1)"),
        lightmap=bake,
        screens=screens, anchors=anchors, stations=stations,
        scale="1 unita' = 1 metro, Y su; il fondo con la parete KPI e' a -Z in glTF (nel .blend e' +Y)",
        recommended_camera=dict(position=[0, 7.6, 15.5], target=[0, 2.2, -4.0], fov_vertical_deg=49),
        fog=dict(type="exp2", color="#141B33", density=0.022,
                 note="nebbia leggera (nel render: volume reale). In R3F <fogExp2 attach='fog' args={['#141B33', 0.022]} />"),
        tone_mapping="ACESFilmic o AgX, exposure ~1.0; outputColorSpace sRGB",
        bloom=dict(threshold=0.85, strength=0.6, radius=0.4, note="sugli emissivi (neon, schermi, lampade): UnrealBloomPass o <Bloom> di postprocessing"),
        environment="envMap a bassa intensita' (0.25-0.4) per i riflessi di metallo e pavimento: es. <Environment preset='warehouse' environmentIntensity={0.3} />",
        realtime_lights="Illuminazione diffusa gia' cotta: in tempo reale solo poche luci leggere per i personaggi toon (vedi README).",
        lights_used_for_bake_and_render=lights,
        fx=dict(objects=["cave_fx_light (solo tempo reale: coni dei fari, foschia, aloni)", "cave_fx_holo (ologrammi: globo, terreno)"],
                materials=sorted(m for m in st["materials"] if m.startswith("fx_")), vertex_alpha="COLOR_0",
                note="MeshBasicMaterial {color, vertexColors:true, transparent:true, blending:AdditiveBlending, depthWrite:false, "
                     "side:DoubleSide, opacity: extras.intensity}, renderOrder alto"),
        neon_materials=sorted(m for m in st["materials"] if m.startswith("neon_") or "neon" in m),
        agents_stations=json.load(open(os.path.join(ROOT, "shared", "stations.json"), encoding="utf-8"))["stations"],
    )
    json.dump(rep, open(os.path.join(outdir, "report.json"), "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    print("[export_cave]", json.dumps({k: rep[k] for k in ("triangles", "file_bytes", "objects", "materials", "occlusion")}),
          len(screens), "schermi", len(anchors), "anchor", len(stations), "stazioni", len(images), "immagini")


if __name__ == "__main__":
    run()
