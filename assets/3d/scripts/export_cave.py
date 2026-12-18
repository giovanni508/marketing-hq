"""Export GLB della Caverna (Draco) + report.json:  blender -b --factory-startup -P export_cave.py"""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import export_glb as eg

ROOT = os.path.dirname(HERE)


def run():
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "blender", "cave.blend"))
    outdir = os.path.join(ROOT, "out", "cave")
    os.makedirs(outdir, exist_ok=True)
    glb = os.path.join(outdir, "cave.glb")
    eg.make_export_twins()
    bpy.ops.object.select_all(action="DESELECT")
    for ob in bpy.data.objects:
        if ob.type in ("MESH", "EMPTY"):
            ob.select_set(True)
    kw = dict(filepath=glb, export_format="GLB", use_selection=True, export_yup=True, export_materials="EXPORT",
              export_texcoords=True, export_normals=True, export_animations=False, export_extras=True,
              export_cameras=False, export_lights=False, export_vertex_color="NAME", export_vertex_color_name="fx_alpha", export_all_vertex_colors=False,
              export_active_vertex_color_when_no_material=True,
              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
              export_draco_position_quantization=14, export_draco_normal_quantization=10, export_draco_texcoord_quantization=12)
    avail = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    bpy.ops.export_scene.gltf(**{k: v for k, v in kw.items() if k in avail})
    st = eg.glb_stats(glb)
    j = eg.read_glb(glb)
    names = [n["name"] for n in j["nodes"]]
    screens = sorted(m for m in st["materials"] if m.startswith("screen_"))
    anchors = sorted(n for n in names if n.startswith("anchor_station_"))
    stations = sorted(n for n in names if n.startswith("station_"))
    lights = json.load(open(os.path.join(ROOT, "blender", "cave_lights.json")))
    rep = dict(
        triangles=st["triangles_total"], budget_triangles_max=80000, budget_ok=st["triangles_total"] <= 80000,
        file_bytes=st["file_bytes"], draco=st["draco"], objects=len(names), meshes=st["meshes"],
        materials=len(st["materials"]), screens=screens, anchors=anchors, stations=stations,
        scale="1 unita' = 1 metro, Y su, nord = +Z glTF negativo (il fondo con la parete KPI e' a -Z in glTF; nel .blend e' +Y)",
        lighting="Colori toon piatti + luci semplici documentate (nessun bake in texture: vedi README, 'Bake'). Luci consigliate per R3F:",
        recommended_lights=lights,
        fog=dict(type="exp2", color="#161A33", density=0.012, note="nebbia leggera: in R3F <fogExp2 attach='fog' args={['#161A33', 0.012]} />"),
        fx=dict(object="cave_fx_light", materials=sorted(m for m in st["materials"] if m.startswith("fx_")),
                vertex_alpha="COLOR_0 (alpha = intensita', 0 ai bordi)",
                note="v2: coni di luce, chiazze a terra, foschia e globo olografico come mesh additive: MeshBasicMaterial "
                     "{color, vertexColors:true, transparent:true, blending:AdditiveBlending, depthWrite:false, side:DoubleSide, "
                     "opacity: extras.intensity}. Leggibili anche senza post-processing; renderOrder alto."),
        neon_materials=sorted(m for m in st["materials"] if m.startswith("neon_") or m.startswith("cave_neon")),
        agents_stations=json.load(open(os.path.join(ROOT, "shared", "stations.json"), encoding="utf-8"))["stations"],
    )
    json.dump(rep, open(os.path.join(outdir, "report.json"), "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    print("[export_cave]", json.dumps({k: rep[k] for k in ("triangles", "file_bytes", "objects", "materials")}), len(screens), "schermi", len(anchors), "anchor", len(stations), "stazioni")


if __name__ == "__main__":
    run()
