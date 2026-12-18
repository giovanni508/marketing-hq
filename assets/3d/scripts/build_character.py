"""Costruisce un personaggio da characters/<id>.json:  blender -b --factory-startup -P build_character.py -- kai
Salva blender/<id>.blend con: armatura comune, mesh, volto con shape key, materiali toon, contorni."""
import os, sys, json, math
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from mathutils import Vector
from shared import geo, rig, toon, outline
from shared.toon import toon_material, flat_material, ink_material, shade
import build_base as base
import styles
import importlib

ROOT = os.path.dirname(HERE)


def load_cfg(cid):
    with open(os.path.join(ROOT, "characters", f"{cid}.json"), encoding="utf-8") as f:
        return json.load(f)


def make_materials(cfg):
    pal = json.load(open(os.path.join(ROOT, "shared", "palette.json"), encoding="utf-8"))
    st = pal["default_shadow_tint"]
    sk = tuple(pal["skin_shadow_tint"])
    o = cfg["outfit"]
    M = {}
    M["skin"] = toon_material(f"{cfg['id']}_skin", cfg["skin"], shadow_tint=sk, steps=2)
    h = cfg["hair"]
    M["hair"] = toon_material(f"{cfg['id']}_hair", h["color"], shadow_tint=(0.64, 0.58, 0.82), steps=3, lit=1.15)
    M["hair_accent"] = toon_material(f"{cfg['id']}_hair_accent", h["accent"], shadow_tint=(0.7, 0.55, 0.75), steps=2)
    M["hair_hl"] = toon_material(f"{cfg['id']}_hair_hl", h["highlight"], shadow_tint=(0.7, 0.62, 0.82), steps=2)
    t = o["top"]
    M["hoodie"] = toon_material(f"{cfg['id']}_hoodie", t["color"], shadow_tint=(0.58, 0.58, 0.80), steps=2, lit=1.55)
    M["hoodie_trim"] = toon_material(f"{cfg['id']}_hoodie_trim", shade(t["color"], 0.78), shadow_tint=(0.60, 0.60, 0.80), lit=1.5)
    M["strings"] = toon_material(f"{cfg['id']}_strings", t["strings"], shadow_tint=(0.7, 0.55, 0.7))
    M["string_tip"] = toon_material(f"{cfg['id']}_string_tip", "#EDE3CF", shadow_tint=st)
    a = o["apron"]
    M["apron"] = toon_material(f"{cfg['id']}_apron", a["color"], shadow_tint=(0.78, 0.70, 0.78))
    M["apron_pocket"] = toon_material(f"{cfg['id']}_apron_pocket", shade(a["color"], 0.9), shadow_tint=(0.78, 0.70, 0.78))
    M["apron_strap"] = toon_material(f"{cfg['id']}_apron_strap", shade(a["color"], 0.8), shadow_tint=(0.78, 0.70, 0.78))
    M["marker_cap"] = toon_material(f"{cfg['id']}_marker_cap", "#2A2530", shadow_tint=st)
    for i, c in enumerate(a.get("markers", [])):
        M[f"marker_{i}"] = toon_material(f"{cfg['id']}_marker_{i}", c, shadow_tint=st)
    M["shorts"] = toon_material(f"{cfg['id']}_shorts", o["bottom"]["color"], shadow_tint=(0.72, 0.66, 0.8))
    M["shorts_trim"] = toon_material(f"{cfg['id']}_shorts_trim", shade(o["bottom"]["color"], 0.86), shadow_tint=(0.72, 0.66, 0.8))
    M["sock"] = toon_material(f"{cfg['id']}_sock", o["socks"], shadow_tint=st)
    s = o["shoes"]
    M["shoe_upper"] = toon_material(f"{cfg['id']}_shoe_upper", s["upper"], shadow_tint=st)
    M["shoe_sole"] = toon_material(f"{cfg['id']}_shoe_sole", s["sole"], shadow_tint=st, lit=1.4)
    M["shoe_accent"] = toon_material(f"{cfg['id']}_shoe_accent", s["accent"], shadow_tint=(0.7, 0.55, 0.7))
    e = cfg["eyes"]
    ink = pal["ink"]
    M["face_sclera"] = flat_material(f"{cfg['id']}_face_sclera", e["sclera"])
    M["face_iris"] = flat_material(f"{cfg['id']}_face_iris", e["iris"])
    M["face_iris_glow"] = flat_material(f"{cfg['id']}_face_iris_glow", e["iris_glow"])
    M["face_pupil"] = flat_material(f"{cfg['id']}_face_pupil", e["pupil"])
    M["face_hl"] = flat_material(f"{cfg['id']}_face_hl", "#FFFFFF")
    M["face_lash"] = flat_material(f"{cfg['id']}_face_lash", "#2A1712")
    M["face_brow"] = flat_material(f"{cfg['id']}_face_brow", shade(h["color"], 0.8))
    M["face_mouth"] = flat_material(f"{cfg['id']}_face_mouth", "#4A1B22")
    M["face_tongue"] = flat_material(f"{cfg['id']}_face_tongue", "#E9707B")
    M["face_blush"] = flat_material(f"{cfg['id']}_face_blush", "#F2A0A0")
    M["ink"] = ink_material(ink)
    return M, pal


def build(cid):
    cfg = load_cfg(cid)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = "METRIC"
    root = scn.collection
    def mk(name, parent=root):
        c = bpy.data.collections.new(name)
        parent.children.link(c)
        return c
    c_main = mk(f"COL_{cid}")
    c_mesh = mk(f"COL_{cid}_mesh", c_main)
    c_out = mk(f"COL_{cid}_outline", c_main)
    c_face = mk(f"COL_{cid}_face", c_main)
    c_rig = mk(f"COL_{cid}_rig", c_main)
    M, pal = make_materials(cfg)
    ctx = dict(coll=c_mesh, mats=M, cfg=cfg)

    import props
    arm = rig.create_armature(c_rig, name=f"ARM_{cid}", extra_bones=props.extra_bones(cfg))
    bpy.context.view_layer.objects.active = arm
    ctx["arm"] = arm

    meshes = []
    head = base.build_head(ctx)
    meshes += [head, base.build_neck(ctx), base.build_torso(ctx)]
    meshes += base.build_arms(ctx) + base.build_hands(ctx) + base.build_legs(ctx) + base.build_shoes(ctx, cfg)
    # vestiti
    hood = styles.outfit_hoodie(ctx, cfg)["hoodie_parts"]
    shorts = styles.outfit_shorts(ctx, cfg)
    apron = styles.outfit_apron(ctx, cfg, [hood[0]] + shorts)
    meshes += hood + shorts + apron
    meshes.append(styles.HAIR[cfg["hair"]["style"]](ctx, cfg))
    # props
    pr = props.build_prop(ctx, cfg)
    meshes += pr.get("meshes", [])
    ctx["prop"] = pr

    # volto
    from shared.face import Face
    face = Face(head, c_face, base.HEAD_C, base.HEAD_R, M, hair_hex=cfg["hair"]["color"], deform=base.head_deform)
    face_ob = face.build(f"{cid}_face")
    rig.assign_all(face_ob, "head")
    # materiale "skin" per le patch della pelle
    meshes_all = meshes + [face_ob]

    for ob in meshes_all:
        for c in list(ob.users_collection):
            if c not in (c_mesh, c_face):
                c.objects.unlink(ob)
        if ob.name not in (c_mesh.objects.keys() + c_face.objects.keys()):
            c_mesh.objects.link(ob)
        rig.clean_weights(ob)
        rig.bind(ob, arm)
    # contorni
    outs = []
    th_default = pal["outline_thickness_world"]
    special = {"stylus": 0.0016, "tablet": 0.0030, "markers": 0.0022, "hoodie_strings": 0.0030, "head": 0.0060, "hair": 0.0052}
    for ob in meshes:
        if ob.name.endswith("_outline"):
            continue
        t = special.get(ob.name, th_default)
        outs.append(outline.make_outline(ob, t, M["ink"], c_out, decimate=0.5))
    # un solo mesh di contorno per personaggio (una draw call): `<id>_outline`
    bpy.ops.object.select_all(action="DESELECT")
    for o in outs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = outs[0]
    bpy.ops.object.join()
    jo = bpy.context.view_layer.objects.active
    jo.name = f"{cid}_outline"
    jo.data.name = f"{cid}_outline"
    jo["is_outline"] = True
    # salva
    out = os.path.join(ROOT, "blender", f"{cid}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=out)
    for o in sorted([o for o in bpy.data.objects if o.type == "MESH"], key=lambda o: -geo.tri_count(o))[:14]:
        print("   ", o.name, geo.tri_count(o))
    n = sum(geo.tri_count(o) for o in bpy.data.objects if o.type == "MESH" and not o.name.endswith("_outline"))
    n2 = sum(geo.tri_count(o) for o in bpy.data.objects if o.type == "MESH")
    print(f"[build_character] {cid}: tri senza contorni={n}, totale={n2} -> {out}")


if __name__ == "__main__":
    cid = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "kai"
    build(cid)
