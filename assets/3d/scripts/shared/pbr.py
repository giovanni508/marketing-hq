"""Texture PBR procedurali e materiali glTF-compatibili per la Caverna realistica (v3).

Tutte le texture sono SENZA CUCITURE per costruzione: il rumore e' sintetizzato nello spettro (FFT di rumore bianco
filtrato 1/f^beta), quindi periodico; i motivi (giunti, pannelli, bulloni) sono disegnati su griglie che dividono
esattamente il riquadro. Semi fissi: stesso risultato a ogni build.

Ogni set produce tre immagini (PNG in assets/3d/blender/tex/, rigenerate dalla build, non versionate):
  <nome>_bc.png  colore base (sRGB)
  <nome>_mr.png  R = 1, G = roughness, B = metallic (lineare: e' il layout metallicRoughness del glTF)
  <nome>_n.png   normal map tangente, convenzione OpenGL (+Y su), come glTF e Blender
I materiali Blender sono Principled BSDF collegati in modo che l'exporter glTF li riconosca 1:1
(baseColorTexture x baseColorFactor, metallicRoughnessTexture, normalTexture, emissive, occlusion su UV1)."""
import os
import math
import numpy as np
import bpy

TEX_DIR = None  # impostato da set_dir()


def set_dir(path):
    global TEX_DIR
    TEX_DIR = path
    os.makedirs(path, exist_ok=True)


# ------------------------------------------------------------------ rumore periodico
def fbm(n, beta=2.0, seed=0, lo=1.0, hi=None, aniso=(1.0, 1.0)):
    """Rumore frattale periodico n x n (spettro 1/f^beta), normalizzato 0..1. aniso=(ax, ay) allunga il rumore."""
    rng = np.random.default_rng(seed)
    w = rng.standard_normal((n, n))
    F = np.fft.fft2(w)
    fy = np.fft.fftfreq(n)[:, None] * n * aniso[1]
    fx = np.fft.fftfreq(n)[None, :] * n * aniso[0]
    f = np.sqrt(fx * fx + fy * fy)
    f[0, 0] = 1.0
    filt = 1.0 / f ** (beta / 2.0)
    filt[f < lo] = 0.0
    if hi:
        filt *= np.exp(-(f / hi) ** 2)
    a = np.real(np.fft.ifft2(F * filt))
    a -= a.min()
    a /= max(1e-9, a.max())
    return a


def ridged(n, seed=0, beta=1.8, lo=2.0):
    a = fbm(n, beta, seed, lo=lo) * 2 - 1
    return 1.0 - np.abs(a)


def blur(a, r=1):
    out = a.copy()
    for _ in range(r):
        out = (out + np.roll(out, 1, 0) + np.roll(out, -1, 0) + np.roll(out, 1, 1) + np.roll(out, -1, 1)) / 5.0
    return out


def normal_from_height(h, strength=4.0):
    """Normal map tangente OpenGL da altezza periodica (differenze centrali con wrap)."""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5
    # riga 0 = in alto nell'immagine; v (su) cresce verso l'alto -> la derivata in y va invertita
    nx = -dx * strength
    ny = dy * strength
    nz = np.ones_like(h)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / l * 0.5 + 0.5, ny / l * 0.5 + 0.5, nz / l * 0.5 + 0.5], -1)


def hexc(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


def lerp(a, b, t):
    t = t[..., None] if np.ndim(t) == 2 else t
    return a * (1 - t) + b * t


def grid_lines(n, cells, width, soft=1.0):
    """Maschera 0..1 di giunti su griglia cells x cells (periodica)."""
    y, x = np.mgrid[:n, :n] / n * cells
    dx = np.abs(x - np.round(x)) * n / cells
    dy = np.abs(y - np.round(y)) * n / cells
    m = np.minimum(dx, dy)
    return np.clip(1.0 - (m - width) / max(soft, 1e-3), 0, 1)


def discs(n, centers, r, soft=1.0):
    y, x = np.mgrid[:n, :n]
    m = np.zeros((n, n), dtype=np.float32)
    for cx, cy in centers:
        for ox in (-n, 0, n):
            for oy in (-n, 0, n):
                d = np.hypot(x - cx - ox, y - cy - oy)
                m = np.maximum(m, np.clip((r - d) / soft + 0.5, 0, 1))
    return m


# ------------------------------------------------------------------ set di texture
def tex_rock(n=1024):
    big = fbm(n, 2.2, 11, lo=1.5)
    mid = fbm(n, 1.7, 12, lo=4)
    cr = ridged(n, 13, 1.9, lo=3) ** 6
    strata = 0.5 + 0.5 * np.sin((np.mgrid[:n, :n][0] / n * 2 * np.pi * 7) + big * 9.0)
    h = big * 0.55 + mid * 0.30 + strata * 0.10 - cr * 0.35
    seep = fbm(n, 2.4, 14, lo=1, aniso=(1.0, 0.12))  # colature verticali (umido)
    wet = np.clip((seep - 0.62) * 4.0, 0, 1)
    base = lerp(hexc("#5A5C62"), hexc("#6E655A"), fbm(n, 2.4, 15, lo=1))
    base = lerp(base, hexc("#4A505A"), np.clip(mid * 1.3 - 0.4, 0, 1))
    shade = np.clip(0.38 + h * 1.05 - cr * 0.60, 0.18, 1.35)
    bc = base * shade[..., None]
    bc = lerp(bc, bc * 0.62, wet * 0.8)
    specks = (fbm(n, 0.4, 16, lo=40) > 0.83).astype(np.float32) * 0.25
    bc = bc + specks[..., None] * hexc("#8A8F99") * 0.3
    rough = np.clip(0.90 - wet * 0.38 + (mid - 0.5) * 0.08, 0.35, 0.98)
    return bc, rough, np.zeros_like(rough), normal_from_height(blur(h, 1), 7.0)


def tex_concrete(n=1024, panels=2):
    mott = fbm(n, 2.3, 21, lo=1)
    fine = fbm(n, 1.0, 22, lo=30)
    pores = (fbm(n, 0.6, 23, lo=60) > 0.80).astype(np.float32)
    seams = grid_lines(n, panels, 1.0, 1.2)
    cell = n // panels
    holes = discs(n, [(cell * i + cell * 0.5 + dx, cell * j + cell * 0.5 + dy) for i in range(panels) for j in range(panels)
                      for dx in (-cell * 0.30, cell * 0.30) for dy in (-cell * 0.30, cell * 0.30)], n * 0.008)
    stain = np.clip(fbm(n, 2.6, 24, lo=1, aniso=(1.0, 0.15)) - 0.45, 0, 1) * 1.6
    base = lerp(hexc("#7A7C7E"), hexc("#66696D"), mott)
    bc = base * (0.92 + fine[..., None] * 0.14)
    bc = lerp(bc, bc * 0.55, np.clip(pores * 0.7 + seams * 0.5 + holes * 0.8, 0, 1))
    bc = lerp(bc, bc * 0.72, np.clip(stain, 0, 1) * 0.6)
    h = mott * 0.3 + fine * 0.15 - pores * 0.25 - seams * 0.6 - holes * 0.8
    rough = np.clip(0.86 + fine * 0.08 - stain * 0.1, 0.6, 0.98)
    return bc, rough, np.zeros_like(rough), normal_from_height(blur(h, 1), 5.0)


def tex_floor(n=1024, tiles=4):
    mott = fbm(n, 2.4, 31, lo=1)
    fine = fbm(n, 1.1, 32, lo=20)
    seams = grid_lines(n, tiles, 0.8, 1.0)
    scratch = np.zeros((n, n), dtype=np.float32)
    rng = np.random.default_rng(33)
    yy, xx = np.mgrid[:n, :n]
    for _ in range(70):
        x0, y0 = rng.uniform(0, n, 2)
        a = rng.uniform(0, np.pi)
        L = rng.uniform(n * 0.03, n * 0.12)
        dxv, dyv = math.cos(a), math.sin(a)
        px = (xx - x0 + n / 2) % n - n / 2
        py = (yy - y0 + n / 2) % n - n / 2
        t = px * dxv + py * dyv
        d = np.abs(-px * dyv + py * dxv)
        scratch = np.maximum(scratch, np.clip(1 - d / 0.7, 0, 1) * (np.abs(t) < L) * rng.uniform(0.3, 1.0))
    smudge = fbm(n, 2.8, 34, lo=1)
    base = lerp(hexc("#24272D"), hexc("#30333A"), mott)
    bc = base * (0.95 + fine[..., None] * 0.08)
    bc = lerp(bc, bc * 0.45, seams)
    bc = bc + scratch[..., None] * 0.035
    rough = np.clip(0.16 + smudge * 0.22 + scratch * 0.25 + seams * 0.4, 0.08, 0.9)
    h = -seams * 0.7 - scratch * 0.08 + fine * 0.03
    return bc, rough, np.zeros_like(rough), normal_from_height(blur(h, 1), 4.0)


def tex_paint(n=512):
    mott = fbm(n, 2.2, 41, lo=1)
    fine = fbm(n, 0.9, 42, lo=25)
    chips = np.clip((fbm(n, 1.6, 43, lo=6) - 0.74) * 8, 0, 1)
    # base NEUTRA: la tinta (antracite, grigio, corallo, giallo) e' il baseColorFactor del materiale
    base = lerp(hexc("#C9CCD1"), hexc("#D6D8DC"), mott)
    bc = base * (0.95 + fine[..., None] * 0.08)
    bc = lerp(bc, hexc("#F2F3F5"), chips)
    rough = np.clip(0.46 + fine * 0.10 - chips * 0.18, 0.2, 0.9)
    metal = chips
    h = -chips * 0.25 + fine * 0.04
    return bc, rough, metal, normal_from_height(h, 3.0)


def tex_steel(n=512):
    streak = fbm(n, 1.4, 51, lo=2, aniso=(0.05, 1.0))
    fine = fbm(n, 0.8, 52, lo=30, aniso=(0.1, 1.0))
    mott = fbm(n, 2.4, 53, lo=1)
    bc = lerp(hexc("#8A8F96"), hexc("#A4A9B0"), streak * 0.7 + mott * 0.3)
    rough = np.clip(0.26 + streak * 0.14 + mott * 0.08, 0.15, 0.6)
    h = fine * 0.12 + streak * 0.05
    return bc, rough, np.ones_like(rough), normal_from_height(h, 2.0)


def tex_panel(n=1024, seed=61):
    """Pannellatura sci-fi: suddivisione ricorsiva in pannelli (periodica sul riquadro), scanalature, bulloni,
    feritoie; leggere variazioni di tono/rugosita' per pannello."""
    rng = np.random.default_rng(seed)
    idm = np.zeros((n, n), dtype=np.float32)
    groove = np.zeros((n, n), dtype=np.float32)
    bolts = []
    vents = []
    rects = [(0, 0, n, n)]
    out = []
    while rects:
        x, y, w, h = rects.pop()
        if (w > n / 5 or h > n / 5) and rng.random() < 0.9 or w > n / 2:
            if w >= h:
                k = int(w * rng.choice([0.25, 0.5, 0.75]))
                rects += [(x, y, k, h), (x + k, y, w - k, h)]
            else:
                k = int(h * rng.choice([0.25, 0.5, 0.75]))
                rects += [(x, y, w, k), (x, y + k, w, h - k)]
        else:
            out.append((x, y, w, h))
    yy, xx = np.mgrid[:n, :n]
    for i, (x, y, w, h) in enumerate(out):
        m = (xx >= x) & (xx < x + w) & (yy >= y) & (yy < y + h)
        idm[m] = rng.random()
        g = 3
        e = (np.abs(xx - x) < g) | (np.abs(xx - (x + w)) < g) | (np.abs(yy - y) < g) | (np.abs(yy - (y + h)) < g)
        groove[m & e] = 1.0
        if w > 40 and h > 40:
            for cx, cy in ((x + 12, y + 12), (x + w - 12, y + 12), (x + 12, y + h - 12), (x + w - 12, y + h - 12)):
                bolts.append((cx, cy))
        if w > 150 and h > 60 and rng.random() < 0.35:
            vents.append((x + w * 0.2, y + h * 0.35, w * 0.6, h * 0.3))
    groove = np.maximum(groove, grid_lines(n, 1, 2.0, 1.0))
    bm = discs(n, bolts, 4.5, 1.2)
    vm = np.zeros((n, n), dtype=np.float32)
    for x, y, w, h in vents:
        slots = ((yy - y) % 14 < 6) & (xx > x) & (xx < x + w) & (yy > y) & (yy < y + h)
        vm[slots] = 1.0
    mott = fbm(n, 2.3, seed + 1, lo=1)
    base = lerp(hexc("#B9BDC4"), hexc("#D3D6DB"), idm * 0.7 + mott * 0.3)
    bc = lerp(base, base * 0.30, np.clip(groove + vm * 0.8, 0, 1))
    bc = lerp(bc, hexc("#E4E6EA"), bm * 0.9)
    rough = np.clip(0.40 + idm * 0.18 + mott * 0.06 + groove * 0.3 - bm * 0.15, 0.2, 0.9)
    metal = bm
    h = -groove * 0.9 + bm * 0.5 - vm * 0.6 + idm * 0.05
    return bc, rough, metal, normal_from_height(blur(h, 1), 6.0)


def tex_grate(n=512, bars=16):
    y, x = np.mgrid[:n, :n] / n * bars
    fx = np.abs(x - np.round(x))
    fy = np.abs(y - np.round(y))
    bar = np.clip(1 - (np.minimum(fx, fy * 2.2) - 0.12) * 20, 0, 1)
    mott = fbm(n, 2.0, 71, lo=1)
    bc = lerp(hexc("#0B0C0E"), lerp(hexc("#4C5058"), hexc("#5B6069"), mott), bar)
    rough = np.clip(0.55 - bar * 0.1 + mott * 0.1, 0.3, 0.9)
    h = bar * 1.0
    return bc, rough, bar, normal_from_height(blur(h, 1), 5.0)


def tex_hazard(n=256):
    y, x = np.mgrid[:n, :n] / n
    s = ((x + y) * 4) % 1.0 < 0.5
    wear = fbm(n, 1.5, 81, lo=3) > 0.7
    bc = np.where(s[..., None], hexc("#D9A21B"), hexc("#1C1D20"))
    bc = np.where(wear[..., None], bc * 0.7 + hexc("#6E7178") * 0.3, bc)
    rough = np.full((n, n), 0.5, dtype=np.float32) + wear * 0.15
    return bc, rough, np.zeros_like(rough), normal_from_height(fbm(n, 1.0, 82, lo=20) * 0.1, 2.0)


SETS = {
    "rock": (tex_rock, 1024), "concrete": (tex_concrete, 1024), "floor": (tex_floor, 1024), "paint": (tex_paint, 512),
    "steel": (tex_steel, 512), "panel": (tex_panel, 1024), "grate": (tex_grate, 512), "hazard": (tex_hazard, 256),
}


# ------------------------------------------------------------------ immagini
def _save(name, arr, srgb):
    """arr: (h, w, 3) 0..1 con riga 0 in alto. Salva PNG in TEX_DIR e lo carica (non impacchettato)."""
    h, w = arr.shape[:2]
    path = os.path.join(TEX_DIR, name + ".png")
    img = bpy.data.images.get(name) or bpy.data.images.new(name, w, h, alpha=False)
    if srgb:
        img.colorspace_settings.name = "sRGB"
    else:
        img.colorspace_settings.name = "Non-Color"
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = np.clip(arr[::-1], 0, 1)
    img.pixels.foreach_set(px.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    return img


def make_set(name):
    fn, n = SETS[name]
    bc, rough, metal, nrm = fn(n)
    # i colori sono gia' in sRGB (esadecimali): salvati cosi' come sono
    enc = bc
    mr = np.stack([np.ones_like(rough), rough, metal], -1)
    return dict(bc=_save(f"T_{name}_bc", enc, True), mr=_save(f"T_{name}_mr", mr, False),
                n=_save(f"T_{name}_n", nrm, False))


_CACHE = {}


def tex_set(name):
    if name not in _CACHE:
        _CACHE[name] = make_set(name)
    return _CACHE[name]


# ------------------------------------------------------------------ materiali
def _lin(hexs):
    c = hexc(hexs)
    return tuple(float(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92) for x in c)


def pbr_material(name, tset, tint="#FFFFFF", normal_strength=1.0, rough_mul=None, kind="pbr", uv_scale=None):
    """Principled BSDF con texture del set `tset` su UV0 ("UVMap"). `tint` = baseColorFactor (moltiplica la
    texture). L'occlusione (bake, UV1) viene collegata dopo da bake_cave.py."""
    T = tex_set(tset)
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.name = "BSDF"
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    uv = nt.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "UVMap"
    def img(im):
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = im
        n.interpolation = "Linear"
        nt.links.new(uv.outputs["UV"], n.inputs["Vector"])
        return n
    bc = img(T["bc"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    nt.links.new(bc.outputs["Color"], mix.inputs["A"])
    mix.inputs["B"].default_value = (*_lin(tint), 1.0)
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    mr = img(T["mr"])
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(mr.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    nm = img(T["n"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.uv_map = "UVMap"
    nmap.inputs["Strength"].default_value = normal_strength
    nt.links.new(nm.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    mat["kind"] = kind
    mat["tex_set"] = tset
    mat["tint"] = tint
    return mat


def emissive_material(name, color_hex, strength=4.0, kind="neon", base_hex=None):
    """Emissivo glTF: base scura + emissive (KHR_materials_emissive_strength per strength > 1)."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.name = "BSDF"
    rgb = _lin(color_hex)
    bsdf.inputs["Base Color"].default_value = (*_lin(base_hex or "#101216"), 1)
    bsdf.inputs["Roughness"].default_value = 0.35
    bsdf.inputs["Emission Color"].default_value = (*rgb, 1)
    bsdf.inputs["Emission Strength"].default_value = strength
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mat.diffuse_color = (*rgb, 1)
    mat["kind"] = kind
    mat["base_hex"] = color_hex
    mat["emission_strength"] = strength
    return mat


def flat_pbr(name, color_hex, rough=0.5, metal=0.0, kind="pbr", alpha=1.0, transmission=0.0):
    """Materiale PBR senza texture (gomma, cavi, vetro)."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.name = "BSDF"
    bsdf.inputs["Base Color"].default_value = (*_lin(color_hex), 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        try:
            mat.surface_render_method = "BLENDED"
        except Exception:
            pass
    if transmission:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mat["kind"] = kind
    mat["base_hex"] = color_hex
    return mat
