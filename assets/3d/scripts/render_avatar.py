"""Avatar 1024x1024, card della postazione e striscia delle animazioni:
blender -b --factory-startup -P render_avatar.py -- kai"""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import render_common as rc
from shared.compose import Sheet
from shared.toon import shade

ROOT = rc.ROOT


def set_expr(cid, name, v=1.0):
    face = bpy.data.objects[f"{cid}_face"]
    sk = face.data.shape_keys
    if sk.animation_data:
        sk.animation_data.action = None
    for k in sk.key_blocks:
        k.value = 0.0
    if name:
        sk.key_blocks[name].value = v


def run(cid):
    cfg = json.load(open(os.path.join(ROOT, "characters", f"{cid}.json"), encoding="utf-8"))
    out = os.path.join(ROOT, "out", cid)
    tmp = os.path.join(out, "_tmp")
    os.makedirs(tmp, exist_ok=True)
    scn = rc.open_character(cid)
    rc.stage(scn, 1024, 1024, bg_hex="#ECEAF0", line_px=4.0, use_freestyle=True, cid=cid, samples=32)
    # --- ritratto (busto, 3/4 leggero, leggero sorriso)
    rc.play_clip(cid, "idle", 0.0)
    set_expr(cid, "happy", 0.35)
    qa = {}
    rc.render_shot(scn, f"{tmp}/portrait.png", 1024, 1024, (0.62, -4.6, 0.86), (0.0, 0, 0.80), lens=185, line_px=7.5, inner_px=3.0)
    qa["portrait"] = rc.CLEAN_LOG.get("portrait.png", 0)
    # --- bust per la card
    rc.render_shot(scn, f"{tmp}/card_bust.png", 900, 900, (0.75, -5.2, 0.84), (0, 0, 0.76), lens=175, line_px=6.5, inner_px=2.6)
    # --- striscia animazioni (un fotogramma chiave per clip)
    frames = [("idle", 0.75), ("working", 0.6), ("talking", 0.35), ("waiting", 2.4), ("celebrate", 0.75), ("error", 1.8)]
    frames = [(c, cfg.get("strip_times", {}).get(c, t_)) for c, t_ in frames]
    paths = []
    for c, t in frames:
        rc.play_clip(cid, c, t)
        set_expr(cid, None)
        rc.play_clip(cid, c, t)  # riapplica anche i morph della clip
        p = f"{tmp}/anim_{c}.png"
        rc.render_shot(scn, p, 640, 840, (1.2, -5.7, 0.66), (0.0, 0, 0.62), lens=135, line_px=5.2, inner_px=2.0)
        qa[c] = rc.CLEAN_LOG.get(f"anim_{c}.png", 0)
        paths.append((c, p))
    rc.write_qa(cid, "avatar_e_animazioni", qa)
    print("[render_avatar] linee spurie tolte (pixel fuori sagoma):", qa)

    col = cfg["color"]
    ink = "#1B1424"
    # --- avatar
    sh = Sheet(1024, 1024, shade(col, 1.82))
    sh.circle(512, 540, 470, shade(col, 1.45))
    sh.circle(512, 540, 400, col)
    sh.circle(512, 540, 330, shade(col, 1.15))
    sh.image(f"{tmp}/portrait.png", 0, 0, 1024, 1024)
    sh.render(os.path.join(out, "avatar_1024.png"))

    # --- card della postazione (1200x720)
    W, H = 1200, 720
    sh = Sheet(W, H, "#171A2A")
    sh.rect(0, 0, W, 10, col)
    sh.rect(0, H - 10, W, 10, col)
    sh.circle(300, 380, 270, shade(col, 0.55))
    sh.circle(300, 380, 230, col)
    sh.image(f"{tmp}/card_bust.png", 0, 40, 640, 640)
    sh.text(f"STAZIONE {cfg['station'].split('_')[-1]}", 640, 70, 34, shade(col, 1.4))
    sh.text(cfg["name"].upper(), 636, 112, 150, "#FFFFFF", bold=True)
    sh.text(cfg["title"].split("—")[1].strip(), 640, 290, 52, "#E8E6F2")
    sh.text(f"{cfg['agent']}  ·  {cfg['station']}", 640, 360, 32, "#8F94B8")
    sh.rect(640, 430, 480, 4, shade(col, 0.7))
    x, y = 640, 470
    for i, lab in enumerate(["idle", "working", "talking", "waiting", "celebrate", "error"]):
        cw = 30 + 19 * len(lab)
        if x + cw > W - 50:
            x, y = 640, y + 74
        sh.rect(x, y, cw, 56, "#262A44", radius=28)
        sh.rect(x + 14, y + 20, 16, 16, col if i != 5 else "#FFB703", radius=8)
        sh.text(lab, x + 40, y + 12, 28, "#DCDAF0")
        x += cw + 14
    sh.render(os.path.join(out, "card.png"))

    # --- striscia animazioni (6 x 500 px)
    W, H = 3000, 760
    sh = Sheet(W, H, "#ECEAF0")
    sh.rect(0, 0, 14, H, col)
    cw = 480
    for i, (c, p) in enumerate(paths):
        x = 40 + i * 490
        sh.rect(x, 24, 470, 640, "#F7F6FA", radius=22)
        sh.image(p, x + 10, 24, 450, 590)
        sh.rect(x + 135, 684, 200, 52, "#2B2D3A", radius=26)
        sh.text(c, x + 235, 693, 30, "#FFFFFF", align="CENTER")
    sh.render(os.path.join(out, "animazioni.png"))


if __name__ == "__main__":
    run(sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "kai")
