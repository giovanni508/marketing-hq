"""Costruisce un personaggio da characters/<id>.json:  blender -b --factory-startup -P build_character.py -- kai
Salva blender/<id>.blend con: armatura comune, mesh, volto con shape key, materiali toon, contorni.

Tutto e' scelto dal file di configurazione: capelli (`hair.style`), vestiti (`outfit.top.type`, `outfit.bottom.type`,
`outfit.shoes.type`, `outfit.extras`), copricapo e accessori (`headwear`), oggetto di ruolo (`prop.type`),
volto (`face`). Le funzioni stanno in styles.py e props.py (registri HAIR, TOPS, BOTTOMS, SHOES, EXTRAS, HEADWEAR,
PROPS). La base (corpo chibi 2,5 teste, armatura, volto con 11 shape key, pesi, contorni) e' unica."""
import os, sys, json, math, colorsys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from mathutils import Vector
from shared import geo, rig, toon, outline
from shared.toon import toon_material, flat_material, ink_material, shade
import build_base as base
import styles
import hero  # v3: registra tuta, mantello, visore, ologramma da polso (look da eroe)
import hero_props  # v3: oggetti di ruolo di Nilo, Mira e Orso eroi

ROOT = os.path.dirname(HERE)


def load_cfg(cid):
    import charcfg
    return charcfg.load(cid)


def ring_hex_of(h):
    hr, hg, hb = (int(h["color"].lstrip("#")[i:i + 2], 16) / 255 for i in (0, 2, 4))
    hh, hs, hv = colorsys.rgb_to_hsv(hr, hg, hb)
    rr = colorsys.hsv_to_rgb(hh, hs * 0.92, min(1.0, hv * 1.95))  # anello: stessa tinta, piu' chiaro (non grigio)
    return h.get("ring", "#%02X%02X%02X" % tuple(int(c * 255) for c in rr))


def make_materials(cfg):
    """Materiali v2: due toni netti (luce + ombra tinta per materiale) + rim light; capelli con texture angel ring.
    Qui ci sono pelle, capelli, volto e (solo per i look che li usano) felpa/grembiule/cargo/sneaker di Kai.
    Gli altri capi creano i loro materiali con `ctx["mat"]` (stessa ricetta, nome `<id>_<chiave>`)."""
    pal = json.load(open(os.path.join(ROOT, "shared", "palette.json"), encoding="utf-8"))
    st = pal["default_shadow_tint"]
    sk = tuple(pal["skin_shadow_tint"])
    o = cfg["outfit"]
    cid = cfg["id"]
    T = lambda n, c, tint=st, **k: toon_material(f"{cid}_{n}", c, shadow_tint=tint, steps=2, **k)
    M = {}
    M["skin"] = T("skin", cfg["skin"], sk, threshold=-0.05, rim=0.8)
    h = cfg["hair"]
    ring = styles.ring_image(f"{cid}_hair_ring", h["color"], ring_hex_of(h), lat=tuple(h.get("ring_lat", styles.RING_LAT)))
    M["hair"] = T("hair", h["color"], tuple(h.get("shadow_tint", (0.50, 0.46, 0.76))), threshold=0.10, lit=1.0, image=ring)
    M["hair_accent"] = T("hair_accent", h.get("accent", cfg["color"]), (0.66, 0.42, 0.66), threshold=0.10)
    t = o["top"]
    if t["type"] == "hoodie_oversize":
        M["hoodie"] = T("hoodie", t["color"], (0.56, 0.56, 0.98), lit=1.55)
        M["hoodie_trim"] = T("hoodie_trim", shade(t["color"], 0.78), (0.58, 0.58, 0.98), lit=1.5)
        M["strings"] = T("strings", t["strings"], (0.68, 0.46, 0.66))
        M["string_tip"] = T("string_tip", "#EDE3CF", (0.80, 0.72, 0.84))
    a = o.get("apron")
    if a:
        ap_t = (0.80, 0.72, 0.80)
        M["apron"] = T("apron", a["color"], ap_t)
        M["apron_pocket"] = T("apron_pocket", shade(a["color"], 0.9), ap_t)
        M["apron_strap"] = T("apron_strap", shade(a["color"], 0.8), ap_t)
        M["marker_cap"] = T("marker_cap", "#2A2530", st, lit=1.4)
        for i, c in enumerate(a.get("markers", [])):
            M[f"marker_{i}"] = T(f"marker_{i}", c, (0.68, 0.56, 0.74))
    if o["bottom"]["type"] == "cargo_shorts":
        M["shorts"] = T("shorts", o["bottom"]["color"], (0.72, 0.62, 0.78))
        M["shorts_trim"] = T("shorts_trim", shade(o["bottom"]["color"], 0.86), (0.72, 0.62, 0.78))
    s = o["shoes"]
    if s.get("type", "sneaker") == "sneaker":
        M["sock"] = T("sock", o["socks"], (0.78, 0.74, 0.90))
        M["shoe_upper"] = T("shoe_upper", s["upper"], (0.78, 0.74, 0.90))
        M["shoe_sole"] = T("shoe_sole", s["sole"], st, lit=1.4)
        M["shoe_accent"] = T("shoe_accent", s["accent"], (0.68, 0.46, 0.66))
    e = cfg["eyes"]
    F = lambda n, c: flat_material(f"{cid}_face_{n}", c)
    M["face_sclera"] = F("sclera", e["sclera"])
    M["face_iris"] = F("iris", e["iris"])
    M["face_iris_top"] = F("iris_top", e.get("iris_top", shade(e["iris"], 0.55)))
    M["face_iris_glow"] = F("iris_glow", e["iris_glow"])
    M["face_pupil"] = F("pupil", e["pupil"])
    M["face_hl"] = F("hl", "#FFFFFF")
    M["face_lash"] = F("lash", cfg.get("face", {}).get("lash", "#2A1520"))
    M["face_brow"] = F("brow", cfg.get("face", {}).get("brow", shade(h["color"], 0.8)))
    M["face_mouth"] = F("mouth", "#5A1E28")
    M["face_tongue"] = F("tongue", "#E9707B")
    M["face_blush"] = F("blush", cfg.get("face", {}).get("blush", "#F6B2A8"))
    M["face_blush_line"] = F("blush_line", cfg.get("face", {}).get("blush_line", "#E27C85"))
    M["face_nose"] = F("nose", cfg.get("face", {}).get("nose", "#D98A74"))
    if cfg.get("face", {}).get("freckles"):
        M["face_freckle"] = F("freckle", cfg["face"].get("freckle", "#C77A55"))
    # l'ombra dei capelli sulla fronte usa lo stesso colore d'ombra della pelle (si fonde col gradino del volto)
    M["face_hair_shadow"] = F("hair_shadow", M["skin"]["shade_hex"])
    M["ink"] = ink_material(pal["ink"])
    return M, pal


def material_factory(cid, M, pal):
    """ctx["mat"](chiave, hex, tint=None, **kw): materiale toon `<id>_<chiave>` (creato una volta, poi riusato)."""
    st = tuple(pal["default_shadow_tint"])

    def mat(key, hex_, tint=None, **kw):
        if key not in M:
            M[key] = toon_material(f"{cid}_{key}", hex_, shadow_tint=tint or st, steps=2, **kw)
        return M[key]

    def flat(key, hex_, strength=1.0, kind="unlit"):
        if key not in M:
            M[key] = flat_material(f"{cid}_{key}", hex_, strength=strength, kind=kind)
        return M[key]
    return mat, flat


def build(cid):
    cfg = load_cfg(cid)
    if cfg.get("base"):
        # seconda ondata: personaggio completo nato da un ritratto, stesso modello (portrait_build.build_model)
        import portrait_build
        out = os.path.join(ROOT, "blender", f"{cid}.blend")
        portrait_build.build_model(cfg, out)
        print(f"[build_character] {cid}: da ritratto -> {out}")
        return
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
    mat, flat = material_factory(cid, M, pal)
    ctx = dict(coll=c_mesh, face_coll=c_face, mats=M, cfg=cfg, mat=mat, flat=flat, outline_skip=set(), outline_special={},
               tint=dict(cloth=(0.72, 0.64, 0.84), dark=(0.58, 0.58, 0.96), light=(0.80, 0.74, 0.86),
                         accent=(0.68, 0.48, 0.70), metal=(0.60, 0.60, 0.80)))

    if cfg.get("gloves"):
        ctx["hand_mat"] = mat("glove", cfg["gloves"]["color"], (0.56, 0.56, 0.98), lit=1.5)
    import props
    extra = props.extra_bones(cfg) + styles.extra_bones(cfg)
    arm = rig.create_armature(c_rig, name=f"ARM_{cid}", extra_bones=extra)
    bpy.context.view_layer.objects.active = arm
    ctx["arm"] = arm

    o = cfg["outfit"]
    meshes = []
    head = base.build_head(ctx)
    meshes += [head, base.build_neck(ctx), base.build_torso(ctx)]
    meshes += base.build_arms(ctx) + base.build_hands(ctx)
    if not o["bottom"].get("covers_legs"):
        meshes += base.build_legs(ctx)
    else:
        meshes += styles.ankles(ctx, cfg)
    meshes += styles.SHOES[o["shoes"].get("type", "sneaker")](ctx, cfg)
    # vestiti
    top = styles.TOPS[o["top"]["type"]](ctx, cfg)
    bottom = styles.BOTTOMS[o["bottom"]["type"]](ctx, cfg)
    meshes += top + bottom
    if o.get("apron"):
        meshes += styles.outfit_apron(ctx, cfg, [top[0]] + bottom)
    for ex in o.get("extras", []):
        meshes += styles.EXTRAS[ex["type"]](ctx, cfg, ex)
    meshes.append(styles.HAIR[cfg["hair"]["style"]](ctx, cfg))
    for hw in cfg.get("headwear", []):
        meshes += styles.HEADWEAR[hw["type"]](ctx, cfg, hw)
    # props
    pr = props.build_prop(ctx, cfg)
    meshes += pr.get("meshes", [])
    ctx["prop"] = pr

    # volto
    from shared.face import Face
    face = Face(head, c_face, base.HEAD_C, base.HEAD_R, M, hair_hex=cfg["hair"]["color"], deform=base.head_deform,
                normal_fn=base.skin_normal, bang_tips=ctx.get("bang_tips"), style=cfg.get("face"))
    face_ob = face.build(f"{cid}_face")
    rig.assign_all(face_ob, "head")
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
    # inverted hull per il realtime (nei render si usa Freestyle). v2: decimato al 30% e saltato sui pezzi minuti
    # (pennarelli, lacci, stilo: a distanza di gioco il contorno esterno basta) per restare nel budget di 15k.
    special = {"tablet": 0.0030, "head": 0.0060, "hair": 0.0055}
    special.update(ctx["outline_special"])
    skip = {"markers", "hoodie_strings", "stylus", "neck", "torso", "L_arm_skin", "R_arm_skin"} | ctx["outline_skip"]
    for ob in meshes:
        if ob.name.endswith("_outline") or ob.name in skip:
            continue
        t = special.get(ob.name, th_default)
        outs.append(outline.make_outline(ob, t, M["ink"], c_out, decimate=cfg.get("outline_decimate", 0.30)))
    # un solo mesh di contorno per personaggio (una draw call): `<id>_outline`
    bpy.ops.object.select_all(action="DESELECT")
    for o_ in outs:
        o_.select_set(True)
    bpy.context.view_layer.objects.active = outs[0]
    bpy.ops.object.join()
    jo = bpy.context.view_layer.objects.active
    jo.name = f"{cid}_outline"
    jo.data.name = f"{cid}_outline"
    jo["is_outline"] = True
    arm["character"] = cid
    arm["tier"] = cfg.get("tier", "full")
    # salva
    out = os.path.join(ROOT, "blender", f"{cid}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=out)
    for o_ in sorted([o_ for o_ in bpy.data.objects if o_.type == "MESH"], key=lambda o_: -geo.tri_count(o_))[:14]:
        print("   ", o_.name, geo.tri_count(o_))
    n = sum(geo.tri_count(o_) for o_ in bpy.data.objects if o_.type == "MESH" and not o_.name.endswith("_outline"))
    n2 = sum(geo.tri_count(o_) for o_ in bpy.data.objects if o_.type == "MESH")
    print(f"[build_character] {cid}: tri senza contorni={n}, totale={n2} -> {out}")


if __name__ == "__main__":
    cid = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "kai"
    build(cid)
