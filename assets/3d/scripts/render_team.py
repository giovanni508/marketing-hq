"""Tavola dei personaggi completi: Kai, Nilo, Mira e Orso in fila, a figura intera, nella posa da eroe con cui finisce
`celebrate` (stessa camera e stessa scala per tutti), piu' la sagoma a 64 px di ognuno.

    blender -b --factory-startup -P assets/3d/scripts/render_team.py

Legge blender/<id>.blend (gia' animati), scrive out/team/team_completi.png."""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import render_common as rc

ROOT = rc.ROOT
CAST = ("kai", "nilo", "mira", "orso")
CELL_W, CELL_H = 760, 1040


def shots(tmp):
    out = {}
    for cid in CAST:
        cfg = json.load(open(os.path.join(ROOT, "characters", f"{cid}.json"), encoding="utf-8"))
        scn = rc.open_character(cid)
        rc.stage(scn, CELL_W, CELL_H, bg_hex="#ECEAF0", line_px=4.0, use_freestyle=True, cid=cid, samples=32)
        dur = bpy.data.actions["celebrate"].frame_range[1] / 30.0
        rc.play_clip(cid, "celebrate", dur)
        full = os.path.join(tmp, f"{cid}_full.png")
        # 3/4 leggero, camera ortografica uguale per tutti (scala confrontabile, piedi sulla stessa linea)
        rc.render_shot(scn, full, CELL_W, CELL_H, (2.2, -7.6, 0.95), (0.0, 0, 0.62), ortho=1.62, line_px=5.0, inner_px=2.0)
        thumb = os.path.join(tmp, f"{cid}_64.png")
        rc.play_clip(cid, "idle", 0.0)
        rc.render_shot(scn, thumb, 64, 85, (0, -8, 0.56), (0, 0, 0.56), ortho=1.42, line_px=1.2, inner_px=0.5)
        out[cid] = (cfg, full, thumb)
    return out


def compose(items, path):
    from shared.compose import Sheet
    from shared.toon import shade
    gap, side = 40, 70
    W = side * 2 + len(CAST) * CELL_W + (len(CAST) - 1) * gap
    top = 230
    H = top + CELL_H + 300
    sh = Sheet(W, H, "#ECEAF0")
    for i, cid in enumerate(CAST):
        sh.rect(int(i * W / len(CAST)), 0, int(W / len(CAST)) + 1, 14, items[cid][0]["color"])
    sh.text("HQ Lab — i personaggi completi", side, 50, 84, "#1B1424", bold=True)
    sh.text("chibi in tuta da eroe  ·  supereroi originali  ·  posa finale di celebrate  ·  rig comune, 11 morph, 6 clip",
            side + 4, 158, 34, "#5A5870")
    for i, cid in enumerate(CAST):
        cfg, full, thumb = items[cid]
        x = side + i * (CELL_W + gap)
        col = cfg["color"]
        sh.rect(x, top, CELL_W, CELL_H, "#F7F6FA", radius=30)
        sh.circle(x + CELL_W // 2, top + 470, 300, shade(col, 1.65))
        sh.image(full, x, top, CELL_W, CELL_H)
        y = top + CELL_H + 26
        sh.rect(x, y, 14, 110, col, radius=7)
        sh.text(cfg["name"], x + 34, y - 4, 64, "#1B1424", bold=True)
        role = cfg["title"].split("—")[1].strip()
        sh.text(f"{cfg['station'].split('_')[-1]}  ·  {role}", x + 36, y + 72, 30, "#5A5870")
        sh.text(f"agente {cfg['agent']}", x + 36, y + 114, 26, "#8A86A0")
        sh.rect(x + CELL_W - 120, y - 6, 104, 128, "#FFFFFF", radius=14)
        sh.image(thumb, x + CELL_W - 100, y + 14, 64, 85)
    sh.render(path)


def run():
    tmp = os.path.join(ROOT, "out", "team", "_tmp")
    os.makedirs(tmp, exist_ok=True)
    items = shots(tmp)
    out = os.path.join(ROOT, "out", "team", "team_completi.png")
    compose(items, out)
    print("[render_team]", out)


if __name__ == "__main__":
    run()
