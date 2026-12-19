"""Contenuti segnaposto per gli schermi (solo per i render: nel GLB gli schermi restano emissivi neutri, l'app assegna
le sue CanvasTexture). v3: interfacce piu' dettagliate (testata, grafico a linee con griglia e area, indicatore
circolare, schede numeriche, elenco, mappa a curve di livello) nel colore della postazione."""
import math
import bpy
import numpy as np


def _hex(c):
    c = c.lstrip("#")
    return np.array([int(c[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


def _img(name, a):
    h, w = a.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = np.clip(a[::-1], 0, 1)
    img.pixels.foreach_set(px.ravel())
    img.pack()
    return img


class Canvas:
    def __init__(self, w, h, bg):
        self.w, self.h = w, h
        self.a = np.ones((h, w, 3), dtype=np.float32) * _hex(bg)
        self.yy, self.xx = np.mgrid[:h, :w]

    def rect(self, x0, y0, x1, y1, col, alpha=1.0):
        x0, x1 = int(max(0, min(x0, x1))), int(min(self.w, max(x0, x1)))
        y0, y1 = int(max(0, min(y0, y1))), int(min(self.h, max(y0, y1)))
        if x1 > x0 and y1 > y0:
            self.a[y0:y1, x0:x1] = self.a[y0:y1, x0:x1] * (1 - alpha) + np.asarray(col) * alpha

    def frame(self, x0, y0, x1, y1, col, t=2):
        self.rect(x0, y0, x1, y0 + t, col); self.rect(x0, y1 - t, x1, y1, col)
        self.rect(x0, y0, x0 + t, y1, col); self.rect(x1 - t, y0, x1, y1, col)

    def line(self, pts, col, t=2):
        for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
            n = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
            for i in range(n + 1):
                x = x0 + (x1 - x0) * i / n
                y = y0 + (y1 - y0) * i / n
                self.rect(x - t / 2, y - t / 2, x + t / 2 + 1, y + t / 2 + 1, col)

    def area(self, pts, y_base, col, alpha=0.25):
        xs = np.array([p[0] for p in pts], dtype=np.float32)
        ys = np.array([p[1] for p in pts], dtype=np.float32)
        x0, x1 = int(xs.min()), int(xs.max())
        for x in range(x0, x1):
            y = float(np.interp(x, xs, ys))
            self.rect(x, y, x + 1, y_base, col, alpha * 0.9)

    def ring(self, cx, cy, r, t, col, a0=0.0, a1=360.0):
        d = np.hypot(self.xx - cx, self.yy - cy)
        ang = (np.degrees(np.arctan2(self.yy - cy, self.xx - cx)) + 450) % 360
        m = (d <= r) & (d >= r - t) & (ang >= a0) & (ang <= a1)
        self.a[m] = col

    def disc(self, cx, cy, r, col):
        self.a[np.hypot(self.xx - cx, self.yy - cy) <= r] = col

    def text(self, x, y, wmax, h, col, rng, words=4):
        """Finta riga di testo: parole come blocchetti."""
        cx = x
        for _ in range(words):
            ww = int(rng.uniform(0.12, 0.32) * wmax)
            if cx + ww > x + wmax:
                break
            self.rect(cx, y, cx + ww, y + h, col)
            cx += ww + max(3, h // 2)

    def scan(self, k=0.86, step=3):
        self.a[::step] *= k

    def vignette(self, k=0.25):
        u = (self.xx / self.w - 0.5) ** 2 + (self.yy / self.h - 0.5) ** 2
        self.a *= (1 - k * u * 2)[..., None]


def _series(rng, n, lo=0.2, hi=0.9, smooth=3):
    v = rng.uniform(lo, hi, n + smooth)
    v = np.convolve(v, np.ones(smooth) / smooth, mode="valid")[:n]
    return v


def station_image(name, color, label_rows=5, active=True, w=640, h=400, seed=0):
    rng = np.random.RandomState(seed)
    c = _hex(color) if active else _hex("#4A5070")
    dim = c * 0.35
    cv = Canvas(w, h, "#070B16")
    cv.rect(0, 0, w, 34, c * 0.22)
    cv.rect(0, 33, w, 35, c * 0.9)
    cv.rect(14, 11, 30, 25, c)
    cv.text(40, 13, 200, 10, c * 0.95, rng, 3)
    for i in range(3):
        cv.disc(w - 24 - i * 20, 17, 5, (_hex("#46F28A"), c, _hex("#FFB84D"))[i] if active else dim)
    # schede numeriche
    for i in range(3):
        x0 = 14 + i * 120
        cv.rect(x0, 48, x0 + 110, 108, c * 0.10)
        cv.frame(x0, 48, x0 + 110, 108, c * 0.35, 1)
        cv.text(x0 + 8, 56, 90, 6, c * 0.55, rng, 2)
        for d in range(int(rng.randint(2, 4))):
            cv.rect(x0 + 8 + d * 20, 72, x0 + 24 + d * 20, 98, c * 0.95 if active else dim)
    # indicatore circolare
    cx, cy = w - 120, 92
    cv.ring(cx, cy, 46, 9, c * 0.18)
    cv.ring(cx, cy, 46, 9, c, 0, 360 * rng.uniform(0.45, 0.9))
    cv.ring(cx, cy, 32, 3, c * 0.5, 0, 360 * rng.uniform(0.3, 0.8))
    cv.rect(cx - 18, cy - 8, cx + 18, cy + 8, c * 0.9)
    # grafico a linee con griglia e area
    gx0, gy0, gx1, gy1 = 14, 124, w - 230, h - 20
    cv.rect(gx0, gy0, gx1, gy1, c * 0.05)
    for k in range(6):
        y = gy0 + (gy1 - gy0) * k / 5
        cv.rect(gx0, y, gx1, y + 1, c * 0.18)
    for k in range(9):
        x = gx0 + (gx1 - gx0) * k / 8
        cv.rect(x, gy0, x + 1, gy1, c * 0.12)
    for sidx, k in ((0, 1.0), (1, 0.45)):
        v = _series(rng, 24, 0.15, 0.85)
        pts = [(gx0 + (gx1 - gx0) * i / 23, gy1 - (gy1 - gy0) * v[i]) for i in range(24)]
        if sidx == 0 and active:
            cv.area(pts, gy1, c, 0.22)
        cv.line(pts, c * k if active else dim, 2)
    # elenco a destra
    lx0 = w - 214
    for i in range(7):
        y = 158 + i * 30
        cv.rect(lx0, y, w - 14, y + 24, c * (0.12 if i % 2 else 0.07))
        cv.disc(lx0 + 12, y + 12, 4, c if (i + seed) % 3 else _hex("#FFB84D"))
        cv.text(lx0 + 24, y + 9, 120, 6, c * 0.6, rng, 3)
        cv.rect(w - 50, y + 8, w - 22, y + 16, c * 0.8)
    cv.scan(0.9, 3)
    cv.vignette(0.3)
    return _img(name, cv.a)


def kpi_image(name, w=1920, h=576):
    rng = np.random.RandomState(3)
    cols = [_hex("#6F8CFF"), _hex("#3FE0E8"), _hex("#FFB84D"), _hex("#E63946"), _hex("#46F28A")]
    cv = Canvas(w, h, "#060A16")
    cv.rect(0, 0, w, 40, _hex("#101A36"))
    cv.text(20, 14, 500, 12, _hex("#8FA6FF"), rng, 5)
    cw = (w - 40) // 5
    for i in range(5):
        c = cols[i]
        x0 = 20 + i * cw
        x1 = x0 + cw - 16
        cv.rect(x0, 56, x1, h - 20, c * 0.06)
        cv.frame(x0, 56, x1, h - 20, c * 0.35, 2)
        cv.rect(x0, 56, x1, 62, c * 0.9)
        cv.text(x0 + 16, 76, cw - 60, 10, c * 0.7, rng, 3)
        for d in range(4):
            cv.rect(x0 + 16 + d * 46, 102, x0 + 52 + d * 46, 170, c)
        cv.rect(x0 + 200, 150, x0 + 260, 166, c * 0.6)
        gx0, gy0, gx1, gy1 = x0 + 16, 200, x1 - 16, 380
        for k in range(5):
            cv.rect(gx0, gy0 + (gy1 - gy0) * k / 4, gx1, gy0 + (gy1 - gy0) * k / 4 + 1, c * 0.15)
        v = _series(rng, 30, 0.2, 0.9)
        pts = [(gx0 + (gx1 - gx0) * j / 29, gy1 - (gy1 - gy0) * v[j]) for j in range(30)]
        cv.area(pts, gy1, c, 0.25)
        cv.line(pts, c, 3)
        for j in range(14):
            hh = int(rng.uniform(20, 140))
            bx = gx0 + j * ((gx1 - gx0) // 14)
            cv.rect(bx, h - 40 - hh, bx + (gx1 - gx0) // 14 - 6, h - 40, c * (0.8 if j % 4 else 0.45))
    cv.scan(0.88, 3)
    return _img(name, cv.a)


def map_image(name, w=1024, h=680):
    rng = np.random.RandomState(5)
    cv = Canvas(w, h, "#04121A")
    x = cv.xx / w
    y = cv.yy / h
    f = (np.sin(x * 9.0 + np.sin(y * 5.0) * 1.3) + np.sin(y * 11.0 + x * 3.0) * 0.8 + np.sin((x + y) * 17.0) * 0.3)
    land = f > 0.2
    cv.a[land] = _hex("#0B2E3A")
    lev = (f * 6.0) % 1.0
    cv.a[(lev < 0.05) & land] = _hex("#1F6E80")
    for gx in range(0, w, 64):
        cv.rect(gx, 0, gx + 1, h, _hex("#0F4656"))
    for gy in range(0, h, 64):
        cv.rect(0, gy, w, gy + 1, _hex("#0F4656"))
    pts = []
    for _ in range(18):
        px, py = rng.randint(40, w - 40), rng.randint(40, h - 40)
        pts.append((px, py))
        cv.ring(px, py, 14, 2, _hex("#3FE0E8"))
        cv.disc(px, py, 5, _hex("#3FE0E8") if rng.rand() > 0.25 else _hex("#FFB84D"))
    for a, b in zip(pts[:8], pts[1:9]):
        cv.line([a, b], _hex("#3FE0E8") * 0.6, 2)
    cv.rect(16, 16, 300, 60, _hex("#06222C"))
    cv.text(28, 30, 260, 10, _hex("#3FE0E8"), rng, 4)
    cv.scan(0.88, 3)
    return _img(name, cv.a)


def archive_image(name, w=640, h=440):
    rng = np.random.RandomState(9)
    am = _hex("#FFB84D")
    cv = Canvas(w, h, "#100A04")
    cv.rect(0, 0, w, 36, am * 0.2)
    cv.text(16, 13, 300, 10, am, rng, 3)
    for i in range(11):
        y = 50 + i * 34
        cv.rect(16, y, w - 16, y + 28, am * (0.10 if i % 2 else 0.05))
        cv.rect(26, y + 6, 46, y + 22, am * 0.8)
        cv.text(58, y + 10, 330, 8, am * 0.7, rng, 4)
        cv.rect(w - 150, y + 10, w - 150 + int(rng.uniform(30, 120)), y + 18, am * 0.9)
    cv.scan(0.88, 3)
    return _img(name, cv.a)


def apply(mat, image, strength=1.0):
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emi = nt.nodes.new("ShaderNodeEmission")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Linear"
    emi.inputs["Strength"].default_value = strength
    nt.links.new(tex.outputs["Color"], emi.inputs["Color"])
    nt.links.new(emi.outputs["Emission"], out.inputs["Surface"])
