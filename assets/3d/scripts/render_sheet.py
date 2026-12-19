"""Model sheet:  blender -b --factory-startup -P render_sheet.py -- kai
Produce out/<id>/model_sheet.png (3200x1800): fronte, profilo, retro, 3 espressioni, nome e palette."""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import render_common as rc
from shared.compose import Sheet

ROOT = rc.ROOT


def shots(cid, tmp):
    scn = rc.open_character(cid)
    rc.stage(scn, 720, 960, bg_hex="#ECEAF0", line_px=3.2, use_freestyle=True, cid=cid, samples=32)
    rc.play_clip(cid, "idle", 0.0)
    out = {}
    z = 0.56
    qa = {}
    for name, loc in (("front", (0, -8, z)), ("side", (-8, 0, z)), ("back", (0, 8, z))):
        out[name] = rc.render_shot(scn, f"{tmp}/{name}.png", 720, 960, loc, (0, 0, z), ortho=1.42, line_px=5.6, inner_px=2.2)
        qa[name] = rc.CLEAN_LOG.get(f"{name}.png", 0)
    import json as _j
    rc.write_qa(cid, "model_sheet", qa)
    print("[render_sheet] linee spurie tolte (pixel fuori sagoma):", qa)
    # silhouette test a 64 px
    out["thumb"] = rc.render_shot(scn, f"{tmp}/thumb.png", 64, 85, (0, -8, z), (0, 0, z), ortho=1.42, line_px=1.2, inner_px=0.5)
    # espressioni
    face = bpy.data.objects[f"{cid}_face"]
    for name in ("happy", "focused", "surprised"):
        for k in face.data.shape_keys.key_blocks:
            k.value = 0.0
        # disattiva l'animazione sui morph per poter fissare il valore
        face.data.shape_keys.animation_data.action = None
        for k in face.data.shape_keys.key_blocks:
            if k.name == name:
                k.value = 1.0
        out[name] = rc.render_shot(scn, f"{tmp}/{name}.png", 560, 560, (0, -8, 0.87), (0, 0, 0.87), ortho=0.60, line_px=5.4, inner_px=2.2)
    return out


def compose(cid, cfg, files):
    W, H = 3200, 1800
    sh = Sheet(W, H, "#ECEAF0")
    ink = "#1B1424"
    col = cfg["color"]
    # fascia colore agente
    sh.rect(0, 0, 36, H, col)
    sh.text(cfg["title"], 90, 70, 118, ink, bold=True)
    sub = f"  ·  {cfg['subtitle']}" if cfg.get("subtitle") else ""
    sh.text(f"MODEL SHEET  ·  chibi 2,5 teste{sub}  ·  postazione {cfg['station']}  ·  agente {cfg['agent']}", 94, 205, 42, "#5A5470")
    # tre viste (720x960)
    xs = [90, 850, 1610]
    labels = ["FRONTE", "PROFILO", "RETRO"]
    for x, key, lab in zip(xs, ("front", "side", "back"), labels):
        sh.rect(x - 10, 270, 740, 1000, "#F7F6FA", radius=26)
        sh.image(files[key], x, 280, 720, 960)
        sh.text(lab, x + 360, 1226, 34, "#5A5470", align="CENTER")
    # espressioni (render 560x560, mostrati a 400)
    ex = [90, 700, 1310]
    sh.text("ESPRESSIONI", 94, 1288, 40, ink, bold=True)
    for x, key, lab in zip(ex, ("happy", "focused", "surprised"), cfg.get("expr_labels", ("Felice", "Concentrata", "Sorpresa / errore"))):
        sh.rect(x - 4, 1346, 580, 424, "#F7F6FA", radius=22)
        sh.image(files[key], x + 80, 1352, 420, 420)
        cw = 50 + 16 * len(lab)
        sh.rect(x + 8, 1356, cw, 54, "#2B2D3A", radius=14)
        sh.text(lab, x + 8 + cw / 2, 1364, 30, "#FFFFFF", align="CENTER")
    # palette
    px = 2420
    sh.text("PALETTE", px, 270, 52, ink, bold=True)
    o = cfg["outfit"]
    sw = [tuple(x) for x in cfg["palette"]] if "palette" in cfg else [
        ("Pelle", cfg["skin"]), ("Capelli", cfg["hair"]["color"]), ("Ciocca  ·  colore agente", cfg["hair"]["accent"]),
        ("Occhi", cfg["eyes"]["iris"]), ("Felpa antracite", o["top"]["color"]), ("Lacci  ·  colore agente", o["top"]["strings"]),
        ("Grembiule crema", o["apron"]["color"]), ("Pantaloncini cargo", o["bottom"]["color"]), ("Sneaker", o["shoes"]["upper"]),
    ]
    y = 350
    for lab, hx in sw:
        sh.rect(px, y, 120, 84, hx, radius=14)
        sh.text(lab, px + 148, y + 4, 36, ink)
        sh.text(hx.upper(), px + 148, y + 46, 30, "#6A6480")
        y += 108
    # prova di leggibilita' a 64 px
    sh.text("LEGGIBILITA' A 64 PX", px, 1352, 36, ink, bold=True)
    sh.rect(px, 1410, 200, 160, "#F7F6FA", radius=16)
    sh.image(files["thumb"], px + 68, 1432)
    sh.rect(px + 230, 1410, 200, 160, "#2B2D3A", radius=16)
    sh.image(files["thumb"], px + 298, 1432)
    sh.text(cfg.get("sheet_note", "Testa grande con ahoge, felpa scura,\ngrembiule crema, accento corallo."), px, 1596, 30, "#5A5470")
    sh.render(os.path.join(ROOT, "out", cid, "model_sheet.png"))


if __name__ == "__main__":
    cid = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "kai"
    cfg = json.load(open(os.path.join(ROOT, "characters", f"{cid}.json"), encoding="utf-8"))
    tmp = os.path.join(ROOT, "out", cid, "_tmp")
    os.makedirs(tmp, exist_ok=True)
    files = shots(cid, tmp)
    compose(cid, cfg, files)
