"""Ritratti: avatar 1024x1024, card della postazione e tavola di controllo delle viste.

    blender -b --factory-startup -P assets/3d/scripts/portrait_render.py -- teo [--quick]

Stesso stile, fondo e inquadratura di Kai (render_avatar.py): Eevee, cel shading, Freestyle a due set, stessa camera
del ritratto (0.62, -4.6, 0.86) -> (0, 0, 0.80), lente 185 mm; stessa card 1200x720. Al posto della posa della clip
`idle` (i ritratti non hanno ancora clip) si usa la posa del ritratto (portrait_props.POSES) e l'espressione del JSON.
Uscite in out/ritratti/<id>/: avatar_1024.png, card.png, viste.png (fronte, 3/4, profilo, retro del mezzo busto)."""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import render_common as rc
from shared.compose import Sheet
from shared.toon import shade

ROOT = rc.ROOT
CFG_DIR = os.path.join(ROOT, "characters", "ritratti")
OUT_DIR = os.path.join(ROOT, "out", "ritratti")


def load_cfg(cid):
    return json.load(open(os.path.join(CFG_DIR, f"{cid}.json"), encoding="utf-8"))


def set_expr(cid, mix):
    face = bpy.data.objects[f"{cid}_face"]
    sk = face.data.shape_keys
    if sk.animation_data:
        sk.animation_data.action = None
    for k in sk.key_blocks:
        k.value = 0.0
    for name, v in (mix or {}).items():
        sk.key_blocks[name].value = v


def apply_pose(cid, cfg):
    import portrait_props
    arm = bpy.data.objects[f"ARM_{cid}"]
    if arm.animation_data:
        arm.animation_data.action = None
    portrait_props.apply_pose(arm, cfg)


def luminance(hexc):
    h = hexc.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def bg_colors(col):
    """Stessa formula di Kai (fondo schiarito, tre cerchi concentrici). Per i colori gia' chiarissimi (bianco
    ghiaccio) i cerchi si schiarirebbero fino a sparire: si scuriscono appena, la composizione resta."""
    if luminance(col) > 0.88:
        return shade(col, 1.45), shade(col, 0.86), shade(col, 0.74), shade(col, 0.80)
    return shade(col, 1.82), shade(col, 1.45), col, shade(col, 1.15)


def render(cid, quick=False):
    cfg = load_cfg(cid)
    out = os.path.join(OUT_DIR, cid)
    tmp = os.path.join(out, "_tmp")
    os.makedirs(tmp, exist_ok=True)
    bpy.ops.wm.open_mainfile(filepath=os.path.join(out, f"{cid}.blend"))
    scn = bpy.context.scene
    n = 16 if quick else 32
    rc.stage(scn, 1024, 1024, bg_hex="#ECEAF0", line_px=4.0, use_freestyle=True, cid=cid, samples=n)
    apply_pose(cid, cfg)
    set_expr(cid, cfg.get("expression", {"happy": 0.35}))
    qa = {}
    res = 512 if quick else 1024
    rc.render_shot(scn, f"{tmp}/portrait.png", res, res, (0.62, -4.6, 0.86), (0.0, 0, 0.80), lens=185,
                   line_px=7.5 * res / 1024, inner_px=3.0 * res / 1024, cid=cid)
    qa["portrait"] = rc.CLEAN_LOG.get("portrait.png", 0)
    if not quick:
        rc.render_shot(scn, f"{tmp}/card_bust.png", 900, 900, (0.75, -5.2, 0.84), (0, 0, 0.76), lens=175, line_px=6.5,
                       inner_px=2.6, cid=cid)
        qa["card_bust"] = rc.CLEAN_LOG.get("card_bust.png", 0)
    # viste di controllo del mezzo busto: fronte, 3/4, profilo, retro (posa del ritratto)
    views = []
    for k, (loc, tgt) in enumerate((((0.0, -4.6, 0.84), (0, 0, 0.80)), ((3.0, -3.5, 0.95), (0, 0, 0.80)),
                                     ((4.6, 0.0, 0.84), (0, 0, 0.80)), ((0.0, 4.6, 0.84), (0, 0, 0.80)))):
        p = f"{tmp}/view_{k}.png"
        rc.render_shot(scn, p, 512, 512, loc, tgt, lens=185, line_px=3.8, inner_px=1.5, cid=cid)
        qa[f"view_{k}"] = rc.CLEAN_LOG.get(f"view_{k}.png", 0)
        views.append(p)
    with open(os.path.join(out, "render_qa.json"), "w", encoding="utf-8") as f:
        json.dump(dict(qa, nota="pixel di linee Freestyle spurie tolti (fuori dalla sagoma dilatata): 0 = pulito"), f, indent=2)

    col = cfg["color"]
    # --- avatar (stessa composizione di Kai)
    bg, c1, c2, c3 = bg_colors(col)
    sh = Sheet(1024, 1024, bg)
    sh.circle(512, 540, 470, c1)
    sh.circle(512, 540, 400, c2)
    sh.circle(512, 540, 330, c3)
    sh.image(f"{tmp}/portrait.png", 0, 0, 1024, 1024)
    sh.render(os.path.join(out, "avatar_1024.png"))
    # --- viste
    W, H = 2120, 600
    sh = Sheet(W, H, "#ECEAF0")
    sh.rect(0, 0, 12, H, col)
    for i, (p, lab) in enumerate(zip(views, ("FRONTE", "3/4", "PROFILO", "RETRO"))):
        x = 40 + i * 520
        sh.rect(x, 20, 500, 560, "#F7F6FA", radius=20)
        sh.image(p, x - 6, 20, 512, 512)
        sh.text(lab, x + 250, 534, 28, "#5A5870", align="CENTER")
    sh.render(os.path.join(out, "viste.png"))
    if quick:
        return
    # --- card della postazione (1200x720), come Kai: al posto delle clip, le "chip" del personaggio
    W, H = 1200, 720
    sh = Sheet(W, H, "#171A2A")
    sh.rect(0, 0, W, 10, col)
    sh.rect(0, H - 10, W, 10, col)
    sh.circle(300, 380, 270, shade(col, 0.55))
    sh.circle(300, 380, 230, col)
    sh.image(f"{tmp}/card_bust.png", 0, 40, 640, 640)
    sh.text(f"STAZIONE {cfg['station'].split('_')[-1]}", 640, 70, 34, shade(col, 1.4))
    sh.text(cfg["name"].upper(), 636, 112, 150, "#FFFFFF", bold=True)
    role = cfg["title"].split("—")[1].strip()
    sh.text(role, 640, 290, 52 if len(role) < 22 else 40, "#E8E6F2")
    sh.text(f"{cfg['agent']}  ·  {cfg['station']}", 640, 360, 32, "#8F94B8")
    sh.rect(640, 430, 480, 4, shade(col, 0.7))
    x, y = 640, 470
    for i, lab in enumerate(cfg.get("chips", [])):
        cw = 30 + 15 * len(lab) + 16
        if x + cw > W - 40:
            x, y = 640, y + 74
        sh.rect(x, y, cw, 56, "#262A44", radius=28)
        sh.rect(x + 14, y + 20, 16, 16, col if i else cfg["hero"]["secondary"] if luminance(cfg["hero"]["secondary"]) > 0.25 else col, radius=8)
        sh.text(lab, x + 40, y + 13, 26, "#DCDAF0")
        x += cw + 14
    sh.render(os.path.join(out, "card.png"))
    print(f"[portrait_render] {cid}: {qa}")


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else ["teo"]
    render(args[0], quick="--quick" in args)
