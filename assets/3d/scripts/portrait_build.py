"""Ritratti degli eroi (v3 "chibi in tuta da eroe", decisione 80): costruisce il modello di un ritratto.

    blender -b --factory-startup -P assets/3d/scripts/portrait_build.py -- teo

Legge characters/ritratti/<id>.json e salva out/ritratti/<id>/<id>.blend. Stessa base riggata di Kai (corpo chibi
2,5 teste, armatura comune, volto con 11 shape key, tuta da eroe di hero.py) costruita INTERA (gambe, stivali,
cintura): il ritratto inquadra il mezzo busto, ma il modello si completa in futuro come personaggio intero
aggiungendo solo le clip. Le parti nuove dei ritratti stanno in moduli propri (nessuno script esistente e' modificato):
- portrait_hair.py    15 acconciature (registro styles.HAIR, chiavi `rt_*`)
- portrait_gear.py    copricapi e accessori della testa (styles.HEADWEAR, chiavi `rt_*`), emblemi del ruolo
- portrait_props.py   oggetti di ruolo tenuti in mano o olografici (props.PROPS, chiavi `rt_*`) e pose del ritratto
"""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from shared import geo, rig, outline
import build_base as base
import styles
import props
import hero                      # registra tuta, cintura, polsini, stivali (look da eroe v3)
import build_character as bc     # materiali (make_materials, material_factory): riuso, nessuna modifica
import portrait_hair             # noqa: F401  registra le acconciature rt_*
import portrait_gear             # noqa: F401  registra copricapi rt_* ed emblemi
import portrait_props            # noqa: F401  registra oggetti di ruolo rt_*

ROOT = os.path.dirname(HERE)
CFG_DIR = os.path.join(ROOT, "characters", "ritratti")
OUT_DIR = os.path.join(ROOT, "out", "ritratti")


def load_cfg(cid):
    with open(os.path.join(CFG_DIR, f"{cid}.json"), encoding="utf-8") as f:
        return json.load(f)


def all_ids():
    return sorted(os.path.splitext(f)[0] for f in os.listdir(CFG_DIR) if f.endswith(".json"))


def build(cid):
    """Ritratto: out/ritratti/<id>/<id>.blend + report.json."""
    cfg = load_cfg(cid)
    out_dir = os.path.join(OUT_DIR, cid)
    os.makedirs(out_dir, exist_ok=True)
    build_model(cfg, os.path.join(out_dir, f"{cid}.blend"), report_dir=out_dir)


def build_model(cfg, path, report_dir=None):
    """Costruisce il modello riggato di `cfg` e lo salva in `path`. Usato dai ritratti e (seconda ondata) dai
    personaggi completi nati da un ritratto (build_character.py: characters/<id>.json con `base`)."""
    cid = cfg["id"]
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
    c_face = mk(f"COL_{cid}_face", c_main)   # niente linee Freestyle qui (volto, ologrammi, lenti)
    c_rig = mk(f"COL_{cid}_rig", c_main)
    M, pal = bc.make_materials(cfg)
    mat, flat = bc.material_factory(cid, M, pal)
    ctx = dict(coll=c_mesh, face_coll=c_face, mats=M, cfg=cfg, mat=mat, flat=flat, outline_skip=set(), outline_special={},
               tint=dict(cloth=(0.72, 0.64, 0.84), dark=(0.58, 0.58, 0.96), light=(0.80, 0.74, 0.86),
                         accent=(0.68, 0.48, 0.70), metal=(0.60, 0.60, 0.80)))
    if cfg.get("gloves"):
        ctx["hand_mat"] = mat("glove", cfg["gloves"]["color"], (0.56, 0.56, 0.98), lit=1.5)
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
    meshes += styles.SHOES[o["shoes"].get("type", "sneaker")](ctx, cfg)
    top = styles.TOPS[o["top"]["type"]](ctx, cfg)
    # emblema del ruolo: sostituisce quello di hero.top_hero_suit (che conosce solo il mirino di Kai)
    old = [ob for ob in top if ob.name == "emblem"]
    for ob in old:
        top.remove(ob)
        bpy.data.objects.remove(ob)
    top.append(portrait_gear.emblem(ctx, cfg, [bpy.data.objects["suit_torso"]]))
    bottom = styles.BOTTOMS[o["bottom"]["type"]](ctx, cfg)
    meshes += top + bottom
    for ex in o.get("extras", []):
        meshes += styles.EXTRAS[ex["type"]](ctx, cfg, ex)
    meshes.append(styles.HAIR[cfg["hair"]["style"]](ctx, cfg))
    for hw in cfg.get("headwear", []):
        meshes += styles.HEADWEAR[hw["type"]](ctx, cfg, hw)
    pr = props.build_prop(ctx, cfg)
    meshes += pr.get("meshes", [])
    if cfg.get("work_props"):
        # terza ondata: pezzi che esistono solo nel personaggio intero (fumetti di chat, mixer, rete di nodi, ...)
        import wave3_props
        meshes += wave3_props.build(ctx, cfg, meshes)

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
    # contorni a inverted hull (per il tempo reale; nei render si usa Freestyle), come Kai
    special = {"head": 0.0060, "hair": 0.0055}
    special.update(ctx["outline_special"])
    skip = {"stylus", "neck", "torso", "L_arm_skin", "R_arm_skin"} | ctx["outline_skip"]
    hulls = [ob for ob in meshes if not (ob.name.endswith("_outline") or ob.name in skip or ob.users_collection[0] == c_face)]

    def make_outs(ratio):
        return [outline.make_outline(ob, special.get(ob.name, pal["outline_thickness_world"]), M["ink"], c_out, decimate=ratio)
                for ob in hulls]
    ratio = cfg.get("outline_decimate", 0.25)
    outs = make_outs(ratio)
    # personaggi completi: il contorno si adatta al budget del GLB (`tri_budget`, triangoli totali)
    if cfg.get("tri_budget"):
        body = sum(geo.tri_count(o_) for o_ in bpy.data.objects if o_.type == "MESH" and not o_.get("is_outline"))
        for _ in range(8):
            cur = sum(geo.tri_count(o_) for o_ in outs)
            if body + cur <= cfg["tri_budget"]:
                break
            ratio *= max(0.3, (cfg["tri_budget"] - body) / cur) * 0.95
            for o_ in outs:
                bpy.data.meshes.remove(o_.data)
            outs = make_outs(ratio)
        # terza ondata (capelli lunghi di Eco, pezzi del lavoro): se i pezzi minuti (<= 120 facce, non decimabili)
        # tengono ancora fuori dal budget, il loro guscio si toglie, dal piu' piccolo (i contorni dei render sono
        # Freestyle; nel tempo reale resta il guscio di testa, capelli, tuta e oggetto)
        dropped = []
        while outs and body + sum(geo.tri_count(o_) for o_ in outs) > cfg["tri_budget"]:
            small = [o_ for o_ in outs if len(o_.data.polygons) <= 120 and not o_.name.startswith(("head", "hair"))]
            if not small:
                break
            o_ = min(small, key=lambda x: len(x.data.polygons))
            outs.remove(o_)
            dropped.append(o_.name)
            bpy.data.meshes.remove(o_.data)
        if dropped:
            arm["outline_dropped"] = dropped
        arm["outline_ratio"] = round(ratio, 4)
    bpy.ops.object.select_all(action="DESELECT")
    for o_ in outs:
        o_.select_set(True)
    bpy.context.view_layer.objects.active = outs[0]
    bpy.ops.object.join()
    jo = bpy.context.view_layer.objects.active
    jo.name = jo.data.name = f"{cid}_outline"
    jo["is_outline"] = True
    arm["character"] = cid
    arm["tier"] = cfg.get("tier", "portrait")
    arm["portrait_pose"] = json.dumps(cfg.get("pose", {}))
    # ossa degli oggetti di ruolo (figlie fisse della mano): check_clips ne misura la deriva della presa
    arm["grip_bones"] = [b.name for b in arm.data.bones if b.name in ("prop_L", "prop_R")]
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
    n = sum(geo.tri_count(o_) for o_ in bpy.data.objects if o_.type == "MESH" and not o_.name.endswith("_outline"))
    n2 = sum(geo.tri_count(o_) for o_ in bpy.data.objects if o_.type == "MESH")
    rep = dict(id=cid, name=cfg["name"], agent=cfg["agent"], station=cfg["station"], tris_no_outline=n, tris_total=n2,
               bones=len(arm.data.bones), meshes=sorted(o_.name for o_ in bpy.data.objects if o_.type == "MESH"),
               materials=sorted(m.name for m in bpy.data.materials if m.users))
    if report_dir:
        with open(os.path.join(report_dir, "report.json"), "w", encoding="utf-8") as f:
            json.dump(rep, f, indent=2, ensure_ascii=False)
    print(f"[portrait_build] {cid}: tri senza contorni={n}, totale={n2} -> {path}")


if __name__ == "__main__":
    build(sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "teo")
