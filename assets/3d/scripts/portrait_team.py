"""Tavola della squadra: griglia 4x4 con l'avatar di Kai e i 15 ritratti.

    blender -b --factory-startup -P assets/3d/scripts/portrait_team.py

Legge out/kai/avatar_1024.png e out/ritratti/<id>/avatar_1024.png (ordine delle postazioni), scrive
out/team/team_ritratti.png. In basso a destra di ogni cella: la stessa immagine a 64 px (controllo di leggibilita')."""
import os, sys, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from shared.compose import Sheet
from shared.toon import shade

ROOT = os.path.dirname(HERE)


def entries():
    out = [dict(id="kai", name="Kai", role="Annunci e creatività", agent="tony-stark", station=1, color="#E63946",
                path=os.path.join(ROOT, "out", "kai", "avatar_1024.png"))]
    d = os.path.join(ROOT, "characters", "ritratti")
    for f in os.listdir(d):
        if not f.endswith(".json"):
            continue
        c = json.load(open(os.path.join(d, f), encoding="utf-8"))
        out.append(dict(id=c["id"], name=c["name"], role=c["title"].split("—")[1].strip(), agent=c["agent"],
                        station=int(c["station"].split("_")[-1]), color=c["color"],
                        path=os.path.join(ROOT, "out", "ritratti", c["id"], "avatar_1024.png")))
    return sorted(out, key=lambda e: e["station"])


def small_copy(src, dst, px=64):
    """Copia ridotta a `px` (per mostrare la leggibilita' a 64 px, poi ingrandita senza filtro nella tavola)."""
    im = bpy.data.images.load(src)
    im.scale(px, px)
    im.filepath_raw = dst
    im.file_format = "PNG"
    im.save()
    bpy.data.images.remove(im)


def run():
    es = entries()
    tmp = os.path.join(ROOT, "out", "team", "_tmp")
    os.makedirs(tmp, exist_ok=True)
    for e in es:
        e["small"] = os.path.join(tmp, f"{e['id']}_64.png")
        small_copy(e["path"], e["small"])
    cols, cell, gap = 4, 470, 26
    top, lab = 190, 96
    W = 60 + cols * cell + (cols - 1) * gap + 60
    rows = (len(es) + cols - 1) // cols
    H = top + rows * (cell + lab + gap) + 40
    sh = Sheet(W, H, "#ECEAF0")
    sh.scn.camera.data.sensor_fit = "HORIZONTAL"   # tavola piu' alta che larga: la larghezza resta W pixel
    sh.rect(0, 0, 14, H, "#E63946")
    sh.text("HQ Lab — la squadra", 60, 40, 72, "#1B1424", bold=True)
    sh.text("chibi in tuta da eroe  ·  Kai e 15 ritratti originali  ·  in basso a destra: lo stesso avatar a 64 px", 62, 128, 30, "#5A5870")
    for i, e in enumerate(es):
        r, c = divmod(i, cols)
        x = 60 + c * (cell + gap)
        y = top + r * (cell + lab + gap)
        sh.rect(x - 4, y - 4, cell + 8, cell + lab + 8, "#F7F6FA", radius=26)
        sh.image(e["path"], x, y, cell, cell, alpha=False)
        sh.rect(x + cell - 84, y + cell - 84, 76, 76, "#FFFFFF", radius=10)
        sh.image(e["small"], x + cell - 78, y + cell - 78, 64, 64, alpha=False)
        sh.rect(x, y + cell + 10, 12, 56, e["color"], radius=6)
        sh.text(f"{e['name']}", x + 26, y + cell + 8, 38, "#1B1424", bold=True)
        sh.text(f"{e['station']:02d}  ·  {e['role']}", x + 26, y + cell + 52, 24, "#5A5870")
    out = os.path.join(ROOT, "out", "team", "team_ritratti.png")
    sh.render(out)
    print("[portrait_team]", out)


if __name__ == "__main__":
    run()
