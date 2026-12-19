"""Helper di render per personaggi: apre il .blend, imposta luci toon, Freestyle, camera."""
import os, sys, math, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from mathutils import Vector
from shared import scene as sc

ROOT = os.path.dirname(HERE)


TOON_LIGHT = {}


def open_character(cid):
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "blender", f"{cid}.blend"))
    return bpy.context.scene


def stage(scn, w, h, bg_hex="#ECEAF0", line_px=3.0, use_freestyle=True, cid="kai", samples=24):
    sc.setup_engine(scn, w, h, samples)
    from shared.toon import hex_to_rgb
    rgb = hex_to_rgb(bg_hex)
    sc.set_world(scn, color=rgb, strength=1.0)
    # luci: chiave in alto a sinistra-davanti, riempimento tenue, contro luce
    for o in bpy.data.objects:
        if o.name.startswith("hair") or o.name.endswith("_face") or o.name.endswith("_outline"):
            o.visible_shadow = False
    for o in [o for o in bpy.data.objects if o.type == "LIGHT"]:
        bpy.data.objects.remove(o)
    sc.add_sun("key", (58, 6, -26), 3.4, coll=scn.collection)
    sc.add_sun("fill", (70, -10, 140), 0.5, color=(0.8, 0.85, 1.0), coll=scn.collection)
    # contorni: Freestyle (spessore costante in px) oppure inverted hull
    for o in bpy.data.objects:
        if o.name.endswith("_outline"):
            o.hide_render = use_freestyle
            o.hide_viewport = False
    if use_freestyle:
        cface = bpy.data.collections.get(f"COL_{cid}_face")
        pal = json.load(open(os.path.join(ROOT, "shared", "palette.json"), encoding="utf-8"))
        from shared.toon import hex_to_rgb
        sc.enable_freestyle(scn, line_px, color=hex_to_rgb(pal["ink"]), exclude_collection=cface)
    else:
        scn.render.use_freestyle = False


def shot(scn, path, loc, target, lens=85, ortho=None):
    cam = scn.camera
    if cam is None or cam.name != "CAM":
        cd = bpy.data.cameras.new("CAM")
        cam = bpy.data.objects.new("CAM", cd)
        scn.collection.objects.link(cam)
        scn.camera = cam
    cam.data.lens = lens
    cam.data.type = "ORTHO" if ortho else "PERSP"
    if ortho:
        cam.data.ortho_scale = ortho
    cam.location = loc
    sc.look_at(cam, target)
    bpy.context.view_layer.update()
    # luce toon e rim orientati rispetto alla camera: ogni vista ha la stessa illuminazione "disegnata"
    from shared.toon import set_toon_light_from_camera
    set_toon_light_from_camera(cam, **(TOON_LIGHT or {}))
    sc.render_to(scn, path)


def montage(paths, cols, out_path, pad=0):
    """Unisce PNG della stessa dimensione in una griglia (numpy)."""
    import numpy as np
    imgs = []
    for p in paths:
        im = bpy.data.images.load(p)
        w, h = im.size
        a = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)
        imgs.append(a)
        bpy.data.images.remove(im)
    h, w = imgs[0].shape[:2]
    rows = (len(imgs) + cols - 1) // cols
    out = np.ones((rows * h, cols * w, 4), dtype=np.float32)
    for i, a in enumerate(imgs):
        r, c = divmod(i, cols)
        out[(rows - 1 - r) * h:(rows - r) * h, c * w:(c + 1) * w] = a
    im = bpy.data.images.new("montage", cols * w, rows * h, alpha=True)
    im.pixels = out.flatten().tolist()
    im.filepath_raw = out_path
    im.file_format = "PNG"
    im.save()
    bpy.data.images.remove(im)


def play_clip(cid, clip, t):
    """Imposta la posa della clip `clip` al tempo t (s) usando l'azione diretta (NLA silenziato)."""
    arm = bpy.data.objects[f"ARM_{cid}"]
    face = bpy.data.objects[f"{cid}_face"]
    sk = face.data.shape_keys
    for ad in (arm.animation_data, sk.animation_data):
        for tr in ad.nla_tracks:
            tr.mute = True
    for k in sk.key_blocks:
        k.value = 0.0
    arm.animation_data.action = bpy.data.actions[clip]
    sk.animation_data.action = bpy.data.actions[clip + "_face"]
    for ad, nm in ((arm.animation_data, clip), (sk.animation_data, clip + "_face")):
        try:
            ad.action_slot = ad.action_suitable_slots[0]
        except Exception:
            pass
    bpy.context.scene.frame_set(int(round(t * 30)))
    bpy.context.view_layer.update()


def set_lines(scn, outer_px, inner_px=None):
    fs = scn.view_layers[0].freestyle_settings
    for ls in fs.linesets:
        if ls.name == "outer":
            ls.linestyle.thickness = outer_px
        elif ls.name == "inner":
            ls.linestyle.thickness = inner_px if inner_px is not None else outer_px * 0.42


CLEAN_LOG = {}


def render_shot(scn, path, w, h, loc, target, ortho=None, lens=85, line_px=3.0, transparent=True, cid="kai", inner_px=None,
                clean=True):
    scn.render.resolution_x, scn.render.resolution_y = w, h
    scn.render.film_transparent = transparent
    set_lines(scn, line_px, inner_px)
    shot(scn, path, loc, target, lens=lens, ortho=ortho)
    if clean and transparent and scn.render.use_freestyle:
        n = clip_to_silhouette(scn, path)
        # terza ondata: una linea spuria di Freestyle e' lunga e dritta e il suo tratto DENTRO la sagoma resterebbe
        # (bordi aperti delle ciocche di chignon e afro puff, gia' nei ritratti). Se la pulizia ha tolto qualcosa lo
        # scatto si rifa' con "Face Smoothness" e, se non basta, senza le linee di bordo (`border`) nel set interno
        # (le sagome restano); si tiene il primo senza linee spurie. I render gia' puliti non cambiano.
        fs = scn.view_layers[0].freestyle_settings
        inner = fs.linesets.get("inner")
        if n > 0:
            tries = [("Face Smoothness", lambda on: setattr(fs, "use_smoothness", on))]
            if inner is not None and inner.select_border:
                tries.append(("senza bordi", lambda on: setattr(inner, "select_border", not on)))
            for label, fn in tries:
                fn(True)
                shot(scn, path, loc, target, lens=lens, ortho=ortho)
                m = clip_to_silhouette(scn, path)
                fn(False)
                print(f"[render_common] {os.path.basename(path)}: linea spuria ({n} px) -> {label}: {m} px")
                n = m
                if m == 0:
                    break
        CLEAN_LOG[os.path.basename(path)] = n
    return path


def clip_to_silhouette(scn, path):
    """Freestyle a volte produce una linea spuria che parte da una punta di capelli e attraversa l'inquadratura.
    Una linea vera sta sempre entro pochi spessori dalla sagoma: si rende la maschera della geometria (senza linee,
    1 campione), la si dilata di 3 spessori e si cancella cio' che cade fuori. Ritorna i pixel tolti (0 = pulito)."""
    import numpy as np
    fs, samples = scn.render.use_freestyle, scn.eevee.taa_render_samples
    mpath = path.replace(".png", "_mask.png")
    scn.render.use_freestyle = False
    scn.eevee.taa_render_samples = 1
    sc.render_to(scn, mpath)
    scn.render.use_freestyle, scn.eevee.taa_render_samples = fs, samples
    mi = bpy.data.images.load(mpath)
    w, h = mi.size
    m = np.array(mi.pixels[:], dtype=np.float32).reshape(h, w, 4)[..., 3] > 0.05
    bpy.data.images.remove(mi)
    os.remove(mpath)
    r = max(6, round(max(ls.linestyle.thickness for ls in scn.view_layers[0].freestyle_settings.linesets) * 3.0))
    d = m.copy()
    for _ in range(r):
        d[1:, :] |= d[:-1, :].copy(); d[:-1, :] |= d[1:, :].copy()
        d[:, 1:] |= d[:, :-1].copy(); d[:, :-1] |= d[:, 1:].copy()
    im = bpy.data.images.load(path)
    a = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)
    out = (a[..., 3] > 0.05) & ~d
    n = int(out.sum())
    if n:
        a[out] = 0.0
        im.pixels = a.flatten().tolist()
        im.filepath_raw = path
        im.file_format = "PNG"
        im.save()
    bpy.data.images.remove(im)
    return n


def stray_pixels(path, border=6):
    """QA: pixel non trasparenti sul bordo dell'immagine. Le viste del personaggio non toccano mai il bordo: un
    valore > 0 indica una linea Freestyle spuria (geometria degenere) da correggere."""
    import numpy as np
    im = bpy.data.images.load(path)
    w, h = im.size
    a = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)[..., 3]
    bpy.data.images.remove(im)
    m = np.zeros_like(a, dtype=bool)
    m[:border, :] = m[-border:, :] = True
    m[:, :border] = m[:, -border:] = True
    return int((a[m] > 0.05).sum())


def stray_outside(scn, path, dilate=None):
    """QA: pixel di linea FUORI dalla sagoma del personaggio (dilatata dello spessore del contorno). Rende di nuovo
    la stessa inquadratura senza Freestyle (maschera della geometria) e conta i pixel opachi del render con le linee
    che cadono lontano dalla sagoma: > 0 = linea spuria."""
    import numpy as np
    fs = scn.render.use_freestyle
    samples = scn.eevee.taa_render_samples
    mpath = path.replace(".png", "_mask.png")
    scn.render.use_freestyle = False
    scn.eevee.taa_render_samples = 1
    sc.render_to(scn, mpath)
    scn.render.use_freestyle = fs
    scn.eevee.taa_render_samples = samples

    def alpha(p):
        im = bpy.data.images.load(p)
        w, h = im.size
        a = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)[..., 3]
        bpy.data.images.remove(im)
        return a
    a, m = alpha(path), alpha(mpath) > 0.05
    # oltre 3 spessori di linea dalla sagoma: le curve di Bezier delle punte non arrivano cosi' lontano, una linea spuria si
    r = int(dilate or max(6, round(max(ls.linestyle.thickness for ls in scn.view_layers[0].freestyle_settings.linesets) * 3.0)))
    # dilatazione quadrata separabile
    d = m.copy()
    for _ in range(r):
        d[1:, :] |= d[:-1, :].copy(); d[:-1, :] |= d[1:, :].copy()
        d[:, 1:] |= d[:, :-1].copy(); d[:, :-1] |= d[:, 1:].copy()
    os.remove(mpath)
    return int(((a > 0.3) & ~d).sum())


def write_qa(cid, key, data):
    """Aggiunge a out/<id>/render_qa.json il controllo delle linee spurie di un gruppo di render."""
    path = os.path.join(ROOT, "out", cid, "render_qa.json")
    d = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
    d.pop("stray_line_pixels", None)
    d[key] = data
    d["nota"] = ("pixel di linee Freestyle spurie tolti dal render (fuori dalla sagoma dilatata di 3 spessori): "
                 "0 = nessuna linea spuria; i render pubblicati sono comunque puliti")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(d, f, indent=2)
