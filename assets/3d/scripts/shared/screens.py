"""Contenuti segnaposto per gli schermi (solo per i render: nel GLB gli schermi restano emissivi neutri)."""
import bpy
import numpy as np
from .toon import hex_to_rgb


def _hex(c):
    c = c.lstrip("#")
    return np.array([int(c[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


def _img(name, a):
    h, w = a.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = a[::-1]
    img.pixels = px.flatten().tolist()
    img.pack()
    return img


def _rect(a, x0, y0, x1, y1, col):
    a[max(0, y0):max(0, y1), max(0, x0):max(0, x1)] = col


def station_image(name, color, label_rows=5, active=True, w=320, h=200, seed=0):
    rng = np.random.RandomState(seed)
    c = _hex(color)
    a = np.ones((h, w, 3), dtype=np.float32) * _hex("#0B1020")
    if not active:
        c = _hex("#3A4060")
    _rect(a, 0, 0, w, 26, c * 0.85)
    _rect(a, 10, 8, 70, 18, np.clip(c * 1.3, 0, 1))
    for i in range(label_rows):
        wdt = int(rng.uniform(0.35, 0.9) * (w - 40))
        _rect(a, 16, 44 + i * 26, 16 + wdt, 54 + i * 26, c * (0.55 if active else 0.4))
    if active:
        for i in range(8):
            hh = int(rng.uniform(14, 56))
            _rect(a, w - 150 + i * 16, h - 12 - hh, w - 142 + i * 16, h - 12, np.clip(c * 1.1, 0, 1))
    return _img(name, a)


def kpi_image(name, w=1536, h=460):
    rng = np.random.RandomState(3)
    bg = _hex("#0A0E1E")
    a = np.ones((h, w, 3), dtype=np.float32) * bg
    cols = [_hex("#6F8CFF"), _hex("#3FE0E8"), _hex("#FFB84D"), _hex("#E63946"), _hex("#38B000")]
    cw = (w - 60) // 5
    for i in range(5):
        x0 = 20 + i * (cw + 5)
        _rect(a, x0, 20, x0 + cw - 10, h - 20, _hex("#141A33"))
        _rect(a, x0 + 14, 34, x0 + 120, 48, cols[i])
        _rect(a, x0 + 14, 70, x0 + 14 + 190, 112, np.clip(cols[i] * 1.1, 0, 1))
        for j in range(12):
            hh = int(rng.uniform(30, 190))
            _rect(a, x0 + 14 + j * 22, h - 40 - hh, x0 + 26 + j * 22, h - 40, cols[i] * 0.7)
    return _img(name, a)


def map_image(name, w=512, h=340):
    a = np.ones((h, w, 3), dtype=np.float32) * _hex("#081A24")
    for x in range(0, w, 32):
        a[:, x:x + 1] = _hex("#12485A")
    for y in range(0, h, 32):
        a[y:y + 1, :] = _hex("#12485A")
    rng = np.random.RandomState(5)
    for _ in range(24):
        cx, cy, r = rng.randint(20, w - 20), rng.randint(20, h - 20), rng.randint(4, 10)
        yy, xx = np.ogrid[:h, :w]
        a[(xx - cx) ** 2 + (yy - cy) ** 2 <= r * r] = _hex("#3FE0E8")
    return _img(name, a)


def archive_image(name, w=320, h=220):
    rng = np.random.RandomState(9)
    a = np.ones((h, w, 3), dtype=np.float32) * _hex("#161006")
    for i in range(9):
        _rect(a, 16, 14 + i * 22, 16 + int(rng.uniform(0.4, 0.95) * (w - 40)), 24 + i * 22, _hex("#FFB84D") * 0.75)
    return _img(name, a)


def apply(mat, image):
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emi = nt.nodes.new("ShaderNodeEmission")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Linear"
    emi.inputs["Strength"].default_value = 1.0
    nt.links.new(tex.outputs["Color"], emi.inputs["Color"])
    nt.links.new(emi.outputs["Emission"], out.inputs["Surface"])
