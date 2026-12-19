"""Ritratti: emblema del ruolo sul petto e copricapi/accessori della testa (registro styles.HEADWEAR, chiavi rt_*).

Gli accessori della testa poggiano sui capelli: la quota di ogni punto viene da un raycast sul mesh `hair` (piu' un
gioco), come il visore di Kai, cosi' non entrano mai nelle ciocche. Pesi: tutto sull'osso `head`, tranne le cuffie
al collo (`neck`/`spine_02`)."""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
from shared import geo, rig
from shared.toon import shade, hex_to_rgb
import styles
import props
import hero
from styles import projector, torso_weights
from build_base import HEAD_C, HEAD_R
import portrait_emblems as PE

TINT_LIGHT = (0.80, 0.72, 0.84)
TINT_DARK = (0.56, 0.56, 0.98)


# ===================================================================================================== materiali
def color_mat(ctx, key):
    """Materiale per chiave colore: main, secondary, cream, glow, dark o '#RRGGBB'."""
    h = ctx["cfg"]["hero"]
    if key == "main":
        return hero.M_(ctx, "suit")
    if key == "secondary":
        return hero.M_(ctx, "suit_dark")
    if key == "cream":
        return hero.M_(ctx, "cream")
    if key == "glow":
        return hero.M_(ctx, "glow")
    if key == "dark":
        return ctx["mat"]("emb_dark", h.get("dark", "#2B2433"), TINT_DARK, lit=1.5)
    hx = key.upper()
    return ctx["mat"](f"c_{hx.lstrip('#')}", hx, TINT_LIGHT)


# ===================================================================================================== emblema
def _orient(bm, f, outward):
    f.normal_update()
    if f.normal.dot(outward) < 0:
        f.normal_flip()


def ring_prism(bm, cx, cz, ro, ri, y0, y1, mat, n=28):
    """Anello (con foro vero) estruso tra y0 (fronte, verso -Y) e y1."""
    def loop(r, y):
        return [bm.verts.new(Vector((cx + r * math.cos(2 * math.pi * k / n), y, cz + r * math.sin(2 * math.pi * k / n)))) for k in range(n)]
    of, inf, ob, inb = loop(ro, y0), loop(ri, y0), loop(ro, y1), loop(ri, y1)
    c = Vector((cx, (y0 + y1) / 2, cz))
    for k in range(n):
        j = (k + 1) % n
        for vs, out in (([of[k], of[j], inf[j], inf[k]], Vector((0, -1, 0))), ([ob[k], ob[j], inb[j], inb[k]], Vector((0, 1, 0)))):
            f = bm.faces.new(vs)
            _orient(bm, f, out)
            f.material_index = mat
        f = bm.faces.new([of[k], of[j], ob[j], ob[k]])
        _orient(bm, f, (of[k].co + of[j].co) / 2 - c)
        f.material_index = mat
        f = bm.faces.new([inf[k], inf[j], inb[j], inb[k]])
        m = (inf[k].co + inf[j].co) / 2
        _orient(bm, f, c - m)
        f.material_index = mat


def _star_shaped(poly, c):
    """Vero se ogni lato del poligono e' visto dal punto c con lo stesso verso (poligono stellato rispetto a c)."""
    sg = None
    for i in range(len(poly)):
        (x0, z0), (x1, z1) = poly[i], poly[(i + 1) % len(poly)]
        cr = (x0 - c[0]) * (z1 - c[1]) - (z0 - c[1]) * (x1 - c[0])
        if abs(cr) < 1e-12:
            return False
        if sg is None:
            sg = cr > 0
        elif (cr > 0) != sg:
            return False
    return True


def prism(bm, poly, y0, y1, mat):
    """Prisma piatto. Se il poligono e' stellato rispetto al baricentro, fronte e retro sono a ventaglio dal
    baricentro (niente triangoli a scheggia, che nelle sagome concave tipo lo scontrino a zig-zag fanno partire
    linee Freestyle spurie); altrimenti la triangolazione di props.outline_poly_prism."""
    n = len(poly)
    c = (sum(p[0] for p in poly) / n, sum(p[1] for p in poly) / n)
    if not _star_shaped(poly, c):
        return props.outline_poly_prism(bm, poly, y0, y1, mat_front=mat, mat_back=mat, mat_side=mat)
    vf = [bm.verts.new(Vector((x, y0, z))) for x, z in poly]
    vb = [bm.verts.new(Vector((x, y1, z))) for x, z in poly]
    cf = bm.verts.new(Vector((c[0], y0, c[1])))
    cb = bm.verts.new(Vector((c[0], y1, c[1])))
    mid = Vector((c[0], (y0 + y1) / 2, c[1]))
    for i in range(n):
        j = (i + 1) % n
        for vs, out in (([cf, vf[i], vf[j]], Vector((0, -1, 0))), ([cb, vb[j], vb[i]], Vector((0, 1, 0)))):
            f = bm.faces.new(vs)
            _orient(bm, f, out)
            f.material_index = mat
        f = bm.faces.new([vf[i], vf[j], vb[j], vb[i]])
        _orient(bm, f, (vf[i].co + vf[j].co) / 2 - mid)
        f.material_index = mat


def emblem(ctx, cfg, host):
    """Emblema del ruolo (portrait_emblems.EMBLEMS[cfg['emblem']]) sul petto, orientato sulla normale del busto."""
    h = cfg["hero"]
    spec = PE.EMBLEMS[cfg["emblem"]]()
    proj = projector(host)
    zc = h.get("emblem_z", 0.490)
    p, nrm = proj(0.0, zc, 0.0)
    nrm = Vector((0, nrm.y, nrm.z)).normalized()
    q = Vector((0, -1, 0)).rotation_difference(nrm)
    Mx = Matrix.Translation(p) @ q.to_matrix().to_4x4()
    keys = []

    def mi(k):
        if k not in keys:
            keys.append(k)
        return keys.index(k)
    bm = bmesh.new()
    sc = h.get("emblem_scale", 1.0)
    S = lambda poly: [(x * sc, z * sc) for x, z in poly]
    poly, col = spec["plate"]
    prism(bm, S(poly), -0.0042, 0.004, mi(col))
    for kind, data, col, layer in spec["items"]:
        y0 = -0.0042 - 0.0019 * layer
        if kind == "poly":
            prism(bm, S(data), y0, -0.0035, mi(col))
        else:
            cx, cz, ro, ri = data
            ring_prism(bm, cx * sc, cz * sc, ro * sc, ri * sc, y0, -0.0035, mi(col))
    # pulizia: vertici doppi e facce degeneri (le schegge a area nulla fanno partire linee Freestyle spurie)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=1e-6)
    for v in bm.verts:
        v.co = Mx @ v.co
    ob = geo.make_object("emblem", bm, ctx["coll"], [color_mat(ctx, k) for k in keys], smooth=False)
    torso_weights(ob)
    ctx["outline_skip"].add("emblem")
    return ob


# ===================================================================================================== testa
def hair_tree():
    hair = bpy.data.objects.get("hair")
    bm = bmesh.new()
    bm.from_mesh(hair.data)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


def head_dir(phi, el):
    ph, th = math.radians(phi), math.radians(el)
    return Vector((math.cos(th) * math.sin(ph), -math.cos(th) * math.cos(ph), math.sin(th)))


def surface(tree, phi, el, gap=0.006, center=None, min_k=1.0):
    """Punto sulla superficie dei capelli (o della testa, se li' non ci sono capelli) nella direzione (phi, el)
    dal centro della testa, spostato di `gap` verso l'esterno."""
    c = Vector(center) if center is not None else HEAD_C + Vector((0, 0.010, 0.012))
    d = head_dir(phi, el)
    far = c + d * 0.8
    hit = tree.ray_cast(far, -d, 0.8)
    # superficie minima: ellissoide della testa scalato (dove non ci sono ciocche)
    k = min_k
    e = Vector((d.x * HEAD_R[0] * k, d.y * HEAD_R[1] * k, d.z * HEAD_R[2] * k))
    r_head = e.length
    r = r_head if hit[0] is None else max(r_head, (hit[0] - c).length)
    return c + d * (r + gap)


def _finish(ctx, ob, bone="head", lines=True, th=0.0035):
    rig.assign_all(ob, bone)
    if lines:
        ctx["outline_special"][ob.name] = th
    else:
        ctx["outline_skip"].add(ob.name)
    return ob


def band_over_head(tree, phis_el, gap, width_dir=None):
    """Punti di un archetto sulla testa: lista di (phi, el) -> punti sulla superficie + gap."""
    return [surface(tree, ph, el, gap) for ph, el in phis_el]


def cup(bm, c, axis, r, depth, mat_shell, mat_pad=None, mat_ring=None, seg=14):
    """Padiglione da cuffia: cilindro arrotondato con asse `axis` (verso l'esterno), cuscinetto verso la testa."""
    axis = axis.normalized()
    pts = [c - axis * depth * 0.5, c - axis * depth * 0.1, c + axis * depth * 0.35, c + axis * depth * 0.5]
    geo.tube(bm, pts, [r * 0.92, r, r, r * 0.86], seg=seg, caps=("flat", "round"), up=Vector((0, 0, 1)), mat=mat_shell)
    if mat_ring is not None:
        n = seg
        u = axis.cross(Vector((0, 0, 1)))
        if u.length < 1e-3:
            u = axis.cross(Vector((0, 1, 0)))
        u.normalize()
        w = axis.cross(u).normalized()
        ring = [c + axis * (depth * 0.52) + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * r * 0.55 for k in range(n)]
        geo.tube(bm, ring, [(0.0030, 0.0030)] * n, seg=4, caps=("none", "none"), closed=True, up=axis, mat=mat_ring)
    if mat_pad is not None:
        geo.tube(bm, [c - axis * depth * 0.5, c - axis * depth * 0.80], [r * 0.95, r * 0.80], seg=seg, caps=("none", "round"),
                 up=Vector((0, 0, 1)), mat=mat_pad)


# --------------------------------------------------------------------------------------------- Teo: monocolo
def hw_scope(ctx, cfg, hw):
    """Monocolo-cannocchiale ribaltabile sulla tempia destra: perno, braccetto e lente alzata sopra la fronte.
    Ruolo: osservare la concorrenza da lontano. Niente orecchie a punta, niente cappuccio."""
    tree = hair_tree()
    m_dark = hero.M_(ctx, "suit_dark")
    m_main = hero.M_(ctx, "suit")
    m_glow = hero.M_(ctx, "glow")
    bm = bmesh.new()
    side = hw.get("side", -1)                       # -1 = destra del personaggio (sinistra nell'immagine)
    piv = surface(tree, side * 92, 8, 0.004)
    out = Vector((side, 0, 0))
    # perno (disco) sulla tempia
    geo.tube(bm, [piv - out * 0.004, piv + out * 0.016], [0.021, 0.019], seg=14, caps=("flat", "round"), up=Vector((0, 0, 1)), mat=0)
    # braccetto che sale in avanti fino alla lente
    lens_c = surface(tree, side * 62, 40, 0.030)
    a = piv + out * 0.012
    mid = (a + lens_c) / 2 + out * 0.020
    geo.tube(bm, [a, mid, lens_c + out * 0.010], [0.0075, 0.0070, 0.0065], seg=6, caps=("round", "round"), mat=1)
    # lente: tubo corto (cannocchiale) rivolto in avanti-alto
    ax = (Vector((side * 0.30, -1.0, 0.55))).normalized()
    geo.tube(bm, [lens_c - ax * 0.012, lens_c + ax * 0.026], [0.024, 0.021], seg=16, caps=("round", "flat"), up=Vector((0, 0, 1)), mat=0)
    n = 16
    u = ax.cross(Vector((0, 0, 1))).normalized()
    w = ax.cross(u).normalized()
    ring = [lens_c + ax * 0.026 + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * 0.0215 for k in range(n)]
    geo.tube(bm, ring, [(0.0038, 0.0038)] * n, seg=4, caps=("none", "none"), closed=True, up=ax, mat=1)
    disc = [lens_c + ax * 0.0275 + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * 0.0175 for k in range(n)]
    cen = bm.verts.new(lens_c + ax * 0.0285)
    vs = [bm.verts.new(p) for p in disc]
    for k in range(n):
        f = bm.faces.new([cen, vs[k], vs[(k + 1) % n]])
        _orient(bm, f, ax)
        f.material_index = 2
    ob = geo.make_object("scope", bm, ctx["coll"], [m_dark, m_main, m_glow])
    return [_finish(ctx, ob, th=0.0032)]


# --------------------------------------------------------------------------------------------- cuffie
def _headband(bm, tree, half, el_top, gap, phi0, width, thick, mat, n=13):
    """Archetto da orecchio a orecchio sopra la testa, inclinato di phi0 (0 = sopra le orecchie)."""
    pts = []
    for i in range(n):
        t = -1 + 2 * i / (n - 1)
        a = t * half   # angolo dal vertice verso l'orecchio
        # piano dell'archetto: ruotato attorno all'asse X di phi0 (positivo = verso la nuca)
        d = Vector((math.sin(math.radians(a)), 0, math.cos(math.radians(a))))
        d = Matrix.Rotation(math.radians(phi0), 3, "X") @ d
        el = math.degrees(math.asin(max(-1, min(1, d.z))))
        ph = math.degrees(math.atan2(d.x, -d.y))
        pts.append(surface(tree, ph, el, gap))
    geo.tube(bm, pts, [(thick, width)] * n, seg=6, caps=("round", "round"), up=Vector((0, 0, 1)), mat=mat)
    return pts


def hw_studio_headphones(ctx, cfg, hw):
    """Eco: grandi cuffie da studio sopra la testa (padiglioni ovali spessi, archetto imbottito)."""
    tree = hair_tree()
    mats = [hero.M_(ctx, "suit_dark"), color_mat(ctx, hw.get("cup", "secondary")), hero.M_(ctx, "glow"), color_mat(ctx, "dark")]
    bm = bmesh.new()
    pts = _headband(bm, tree, 84, 90, 0.014, hw.get("tilt", 6), 0.016, 0.009, 0)
    # cuscinetto superiore
    top = pts[3:-3]
    geo.tube(bm, [p + (p - HEAD_C).normalized() * 0.006 for p in top], [(0.012, 0.020)] * len(top), seg=6, caps=("round", "round"),
             up=Vector((0, 0, 1)), mat=1)
    for s in (1, -1):
        c = Vector((s * (HEAD_R[0] + 0.032), 0.012, 0.842))
        cup(bm, c, Vector((s, 0, 0)), 0.060, 0.050, 1, mat_pad=3, mat_ring=2)
        # forcella che lega il padiglione all'archetto
        geo.tube(bm, [pts[0 if s < 0 else -1], c + Vector((s * 0.012, 0, 0.055))], [0.0065, 0.0065], seg=6, caps=("round", "round"), mat=0)
    ob = geo.make_object("studio_headphones", bm, ctx["coll"], mats)
    return [_finish(ctx, ob, th=0.0035)]


def hw_headset(ctx, cfg, hw):
    """Rio: cuffietta leggera da assistenza (archetto sottile, un padiglione a sinistra, microfono ad asta)."""
    tree = hair_tree()
    mats = [hero.M_(ctx, "suit_dark"), color_mat(ctx, "secondary"), hero.M_(ctx, "glow"), color_mat(ctx, "dark")]
    bm = bmesh.new()
    pts = _headband(bm, tree, 80, 90, 0.008, hw.get("tilt", -4), 0.010, 0.0055, 0)
    s = 1  # padiglione sul lato sinistro del personaggio
    c = Vector((s * (HEAD_R[0] + 0.020), -0.004, 0.846))
    cup(bm, c, Vector((s, 0, 0)), 0.040, 0.030, 1, mat_pad=3, mat_ring=2)
    geo.tube(bm, [pts[-1], c + Vector((s * 0.006, 0, 0.034))], [0.0050, 0.0050], seg=6, caps=("round", "round"), mat=0)
    c2 = Vector((-(HEAD_R[0] + 0.010), 0.006, 0.850))
    geo.cubesphere(bm, c2, (0.010, 0.020, 0.024), res=2, mat=0)
    geo.tube(bm, [pts[0], c2 + Vector((0, 0, 0.020))], [0.0050, 0.0050], seg=6, caps=("round", "round"), mat=0)
    # asta del microfono: dal padiglione verso l'angolo della bocca
    a = c + Vector((s * 0.010, -0.018, -0.012))
    pts_m = [a, a + Vector((0.004, -0.050, -0.030)), Vector((0.060, -0.205, 0.735)), Vector((0.040, -0.218, 0.728))]
    geo.tube(bm, pts_m, [0.0042, 0.0040, 0.0036, 0.0036], seg=6, caps=("round", "none"), mat=0)
    geo.cubesphere(bm, Vector((0.034, -0.220, 0.727)), (0.010, 0.009, 0.008), res=2, mat=2)
    ob = geo.make_object("headset", bm, ctx["coll"], mats)
    return [_finish(ctx, ob, th=0.0030)]


def hw_neck_headphones(ctx, cfg, hw):
    """Lin: cuffie appoggiate al collo (padiglioni sulle clavicole, archetto dietro la nuca)."""
    mats = [color_mat(ctx, "secondary"), hero.M_(ctx, "cream"), hero.M_(ctx, "glow"), color_mat(ctx, "dark")]
    bm = bmesh.new()
    n = 15
    # archetto dietro la nuca: da destra-davanti (200 gradi) a sinistra-davanti (-20 gradi), 90 = dietro
    band = [Vector((0.120 * math.cos(math.radians(a)), 0.105 * math.sin(math.radians(a)) + 0.012, 0.655 + 0.020 * math.sin(math.radians(a))))
            for a in [200 - 220 * k / (n - 1) for k in range(n)]]
    geo.tube(bm, band, [(0.0075, 0.012)] * n, seg=6, caps=("round", "round"), up=Vector((0, 0, 1)), mat=0)
    for s in (1, -1):
        c = Vector((s * 0.118, -0.050, 0.632))
        ax = Vector((s * 0.35, -1.0, 0.55)).normalized()
        cup(bm, c, ax, 0.046, 0.034, 1, mat_pad=3, mat_ring=2)
    ob = geo.make_object("neck_headphones", bm, ctx["coll"], mats)
    rig.chain_weights(ob, [(0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.68)], ["spine_02", "neck"], h=0.5)
    ctx["outline_special"][ob.name] = 0.0035
    return [ob]


# --------------------------------------------------------------------------------------------- Gus: visiera
def smooth_ring(tree, phis, el, gap, closed=True, win=2):
    """Anello attorno alla testa all'elevazione `el`: raggi dal raycast sui capelli, filtrati (massimo mobile, poi
    media) perche' la fascia scorra liscia sopra le ciocche invece di seguirne ogni punta."""
    from styles import shell_center
    c = HEAD_C + Vector((0, 0.010, 0.012))
    rad = [(surface(tree, ph, el, 0.0) - c).length for ph in phis]
    n = len(rad)
    idx = (lambda i: i % n) if closed else (lambda i: max(0, min(n - 1, i)))
    mx = [max(rad[idx(i + k)] for k in range(-win, win + 1)) for i in range(n)]
    av = [sum(mx[idx(i + k)] for k in range(-win, win + 1)) / (2 * win + 1) for i in range(n)]
    av = [max(a, m * 0.985) for a, m in zip(av, mx)]
    return [c + head_dir(ph, el) * (r + gap) for ph, r in zip(phis, av)]


def hw_eyeshade(ctx, cfg, hw):
    """Gus: visiera verde da contabile (fascia attorno alla testa + tesa traslucida verde inclinata in avanti)."""
    tree = hair_tree()
    m_band = color_mat(ctx, hw.get("band", "secondary"))
    el = hw.get("el", 34)
    n = 32
    phis = [-180 + 360 * k / n for k in range(n)]
    ring = smooth_ring(tree, phis, el, 0.006)
    bm = bmesh.new()
    geo.tube(bm, ring, [(0.0110, 0.0055)] * n, seg=4, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=0)
    band = geo.make_object("eyeshade_band", bm, ctx["coll"], [m_band])
    _finish(ctx, band, th=0.0030)
    # tesa: settore anteriore della fascia che sporge in avanti e scende (si vede dal davanti come una tesa verde
    # traslucida sopra la fronte)
    front = [i for i, ph in enumerate(phis) if abs(ph) <= 78.75]
    front.sort(key=lambda i: phis[i])
    rows = []
    for dr, dz in ((0.0, 0.0), (0.040, -0.020), (0.074, -0.046), (0.096, -0.068)):
        row = []
        for i in front:
            p0 = ring[i]
            rad = Vector((p0.x, p0.y + 0.010, 0)).normalized()
            w = max(0.0, math.cos(math.radians(phis[i]))) ** 0.7
            row.append(p0 + rad * dr * w + Vector((0, 0, dz * w - 0.004)))
        rows.append(row)
    bm = bmesh.new()
    _, fs = geo.grid_patch(bm, rows, mat=0)
    for f in fs:
        _orient(bm, f, Vector((0, -0.3, 1)))
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.003)
    brim = geo.make_object("eyeshade_brim", bm, ctx["face_coll"], [visor_material(ctx, hw.get("brim", "#3FCF6A"), 0.58)])
    rig.assign_all(brim, "head")
    ctx["outline_skip"].add(brim.name)
    # bordo della tesa (la tesa e' fuori dal Freestyle: il bordo e' geometria con le sue linee)
    bm = bmesh.new()
    geo.tube(bm, rows[-1], [(0.0032, 0.0032)] * len(rows[-1]), seg=4, caps=("round", "round"), mat=0)
    edge = geo.make_object("eyeshade_edge", bm, ctx["coll"], [m_band])
    _finish(ctx, edge, th=0.0025)
    return [band, brim, edge]


def visor_material(ctx, hexc, opacity):
    """Plastica colorata traslucida (tesa della visiera): emissione + trasparenza, riflesso in alto."""
    name = f"{ctx['cfg']['id']}_visor_tint"
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    rgb = hex_to_rgb(hexc)
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = hexc
    mat["kind"] = "glass"
    mat["opacity"] = opacity
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emi = nt.nodes.new("ShaderNodeEmission")
    emi.inputs["Color"].default_value = (*rgb, 1)
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    mix.inputs["Fac"].default_value = opacity
    nt.links.new(tr.outputs["BSDF"], mix.inputs[1])
    nt.links.new(emi.outputs["Emission"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    try:
        mat.surface_render_method = "BLENDED"
    except Exception:
        pass
    mat.use_backface_culling = False
    return mat


# --------------------------------------------------------------------------------------------- copricapi pieni


# --------------------------------------------------------------------------------------------- copricapi pieni
# cupole analitiche: ellissoide centrato nel guscio dei capelli, scalato oltre le ciocche piu' alte (k ~1.24), cosi'
# i bordi sono lisci (un raycast sulle punte farebbe bordi seghettati)
def ell(phi, el, kx, kz=None, lift=0.0):
    from styles import shell_center
    d = head_dir(phi, el)
    kz = kz or kx
    c = shell_center()
    return Vector((c.x + HEAD_R[0] * kx * d.x, c.y + HEAD_R[1] * kx * d.y, c.z + lift + HEAD_R[2] * kz * d.z))


def dome_rows(el0, kx, kz, res_phi=28, res_el=7, lift=0.0, front_drop=0.0):
    rows = []
    for j in range(res_el + 1):
        el = el0 + (89 - el0) * (j / res_el) ** 0.9
        row = []
        for i in range(res_phi):
            ph = -180 + 360 * i / res_phi
            e = el - front_drop * max(0.0, math.cos(math.radians(ph))) * (1 - j / res_el)
            row.append(ell(ph, e, kx, kz, lift))
        rows.append(row)
    return rows


def _shell_from_rows(bm, rows, mat, top_center=True):
    from styles import shell_center
    c = shell_center()
    vv = [[bm.verts.new(p) for p in row] for row in rows]
    n = len(rows[0])
    for j in range(len(vv) - 1):
        for i in range(n):
            q = [vv[j][i], vv[j][(i + 1) % n], vv[j + 1][(i + 1) % n], vv[j + 1][i]]
            f = bm.faces.new(q)
            cc = sum((v.co for v in q), Vector()) / 4
            _orient(bm, f, cc - c)
            f.material_index = mat
    if top_center:
        top = sum((v.co for v in vv[-1]), Vector()) / n
        tv = bm.verts.new(top + Vector((0, 0, 0.003)))
        for i in range(n):
            f = bm.faces.new([vv[-1][i], vv[-1][(i + 1) % n], tv])
            _orient(bm, f, Vector((0, 0, 1)))
            f.material_index = mat
    # bordo inferiore chiuso verso l'interno (niente bordi aperti: contorni puliti)
    return vv


def hw_hardhat(ctx, cfg, hw):
    """Bruno: caschetto da cantiere nel colore della tuta con visiera corta, cresta centrale e luce frontale."""
    mats = [hero.M_(ctx, "suit"), color_mat(ctx, "secondary"), hero.M_(ctx, "glow"), hero.M_(ctx, "cream")]
    bm = bmesh.new()
    el0 = hw.get("el", 22)
    k = hw.get("k", 1.25)
    rows = dome_rows(el0, k, k * 1.08, res_phi=32, res_el=7)
    _shell_from_rows(bm, rows, 0)
    base = rows[0]
    geo.tube(bm, base, [(0.0090, 0.0090)] * len(base), seg=6, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=0)
    # visiera frontale corta e leggermente inclinata in giu'
    phis = [-60 + 120 * i / 12 for i in range(13)]
    vrows = []
    for dr, dz in ((-0.004, 0.006), (0.030, -0.002), (0.060, -0.010)):
        row = []
        for ph in phis:
            p0 = ell(ph, el0, k, k * 1.08)
            rad = Vector((p0.x, p0.y - 0.012, 0)).normalized()
            w = math.cos(math.radians(ph)) ** 0.8
            row.append(p0 + rad * dr * w + Vector((0, 0, dz * w)))
        vrows.append(row)
    _, fs = geo.grid_patch(bm, vrows, mat=0)
    for f in fs:
        _orient(bm, f, Vector((0, 0, 1)))
    bmesh.ops.solidify(bm, geom=fs, thickness=0.005)
    # cresta centrale (accento grafite) da davanti a dietro
    crest = [ell(0, e, k + 0.02, k * 1.08 + 0.02) for e in (el0 + 16, 32, 46, 60, 74, 86)] + \
             [ell(180, e, k + 0.02, k * 1.08 + 0.02) for e in (86, 74, 60, 46, 32)]
    geo.tube(bm, crest, [(0.024, 0.008)] * len(crest), seg=6, caps=("round", "round"), up=Vector((1, 0, 0)), mat=1)
    # luce frontale: capsula con lente luminosa
    lc = ell(0, el0 + 11, k + 0.035, k * 1.08 + 0.035)
    geo.cubesphere(bm, lc, (0.026, 0.016, 0.018), res=2, mat=1)
    geo.tube(bm, [lc + Vector((0, -0.012, 0)), lc + Vector((0, -0.021, 0))], [0.0125, 0.0115], seg=12, caps=("none", "flat"), mat=2)
    ob = geo.make_object("hardhat", bm, ctx["coll"], mats)
    return [_finish(ctx, ob, th=0.0040)]


def hw_beanie(ctx, cfg, hw):
    """Bit: berretto a maglia con risvolto a coste e pompon nel colore d'accento."""
    mats = [hero.M_(ctx, "suit"), color_mat(ctx, "secondary"), hero.M_(ctx, "glow")]
    bm = bmesh.new()
    el0 = hw.get("el", 30)
    k = hw.get("k", 1.25)
    rows = dome_rows(el0, k, k * 1.16, res_phi=32, res_el=7)
    # punta leggermente all'indietro (berretto morbido)
    for j, row in enumerate(rows):
        t = j / (len(rows) - 1)
        for i, p in enumerate(row):
            rows[j][i] = p + Vector((0, 0.020 * t * t, 0))
    _shell_from_rows(bm, rows, 0)
    # risvolto: fascia spessa alla base, con coste
    base = [ell(-180 + 360 * i / 32, el0 + 4, k + 0.035, k * 1.16 + 0.035) for i in range(32)]
    geo.tube(bm, base, [(0.026, 0.012)] * 32, seg=8, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=1)
    for i in range(32):
        p = base[i]
        nrm = Vector((p.x, p.y - 0.012, 0)).normalized()
        geo.tube(bm, [p + nrm * 0.012 + Vector((0, 0, -0.021)), p + nrm * 0.012 + Vector((0, 0, 0.021))], [(0.0030, 0.0030)] * 2,
                 seg=4, caps=("round", "round"), mat=1)
    top = sum(rows[-1], Vector()) / len(rows[-1])
    geo.cubesphere(bm, top + Vector((0, 0.010, 0.030)), (0.038, 0.038, 0.034), res=4, mat=1,
                   deform=lambda d, p: p * (1 + 0.10 * math.sin(7 * math.atan2(d.y, d.x)) * (1 - abs(d.z))))
    ob = geo.make_object("beanie", bm, ctx["coll"], mats)
    return [_finish(ctx, ob, th=0.0040)]


def hw_beret(ctx, cfg, hw):
    """Iris: basco morbido appoggiato sulla testa e inclinato su un lato, picciolo in cima, bordino oro chiaro."""
    mats = [color_mat(ctx, hw.get("color", "secondary")), hero.M_(ctx, "cream"), color_mat(ctx, "main")]
    bm = bmesh.new()
    tilt = math.radians(hw.get("tilt", 16))
    from styles import shell_center
    c = shell_center() + Vector((math.sin(math.radians(hw.get("phi", 0))) * 0.05, 0.022, HEAD_R[2] * hw.get("h", 1.00)))
    up = Matrix.Rotation(tilt, 3, "Y") @ Matrix.Rotation(math.radians(-10), 3, "X") @ Vector((0, 0, 1))
    R = Vector((0, 0, 1)).rotation_difference(up).to_matrix()

    def deform(d, p):
        # cuscino morbido: sopra bombato, sotto quasi piatto, la falda sporge oltre la testa
        return Vector((p.x, p.y, p.z * (1.0 if d.z > 0 else 0.35)))
    vs = geo.cubesphere(bm, (0, 0, 0), (0.272, 0.250, 0.096), res=6, mat=0, deform=deform)
    for v in vs:
        v.co = c + R @ v.co
    n = 32
    ring = [c + R @ Vector((0.205 * math.cos(2 * math.pi * k / n), 0.188 * math.sin(2 * math.pi * k / n), -0.024)) for k in range(n)]
    geo.tube(bm, ring, [(0.0095, 0.0095)] * n, seg=5, caps=("none", "none"), closed=True, up=up, mat=1)
    st = c + R @ Vector((0, 0, 0.080))
    geo.tube(bm, [st - up * 0.008, st + up * 0.020], [0.0085, 0.0060], seg=6, caps=("flat", "round"), mat=0)
    ob = geo.make_object("beret", bm, ctx["coll"], mats)
    return [_finish(ctx, ob, th=0.0040)]


def hw_glasses(ctx, cfg, hw):
    """Ada: occhiali tondi sottili davanti agli occhi (montatura nel colore d'accento, lenti appena tinte)."""
    m_frame = color_mat(ctx, hw.get("frame", "secondary"))
    bm = bmesh.new()
    ex, ez = cfg.get("face", {}).get("eye_x", 0.096), cfg.get("face", {}).get("eye_z", 0.846)
    r = hw.get("r", 0.066)
    y = -0.232
    n = 24
    for s in (1, -1):
        c = Vector((s * (ex + 0.004), y, ez - 0.004))
        ring = [c + Vector((r * math.cos(2 * math.pi * k / n), 0.020 * (math.cos(2 * math.pi * k / n) * s) ** 2 * 0, r * 0.90 * math.sin(2 * math.pi * k / n)))
                for k in range(n)]
        # le lenti seguono la curvatura del viso: i lati esterni arretrano
        ring = [p + Vector((0, 0.10 * ((p.x - 0) ** 2), 0)) for p in ring]
        geo.tube(bm, ring, [(0.0042, 0.0042)] * n, seg=5, caps=("none", "none"), closed=True, up=Vector((0, -1, 0)), mat=0)
        # astina verso l'orecchio
        a = c + Vector((s * r, 0.10 * (c.x + s * r) ** 2, 0.010))
        geo.tube(bm, [a, a + Vector((s * 0.034, 0.080, 0.006)), Vector((s * 0.240, 0.040, 0.862))], [0.0032] * 3, seg=5,
                 caps=("round", "round"), mat=0)
    br = [Vector((0.030, y + 0.10 * 0.03 ** 2 - 0.002, ez + 0.020)), Vector((0, y - 0.004, ez + 0.026)), Vector((-0.030, y + 0.10 * 0.03 ** 2 - 0.002, ez + 0.020))]
    geo.tube(bm, br, [0.0036] * 3, seg=5, caps=("round", "round"), mat=0)
    ob = geo.make_object("glasses", bm, ctx["coll"], [m_frame])
    return [_finish(ctx, ob, th=0.0025)]


def hw_hairclips(ctx, cfg, hw):
    """Fermagli a forma geometrica semplice (barretta o goccia) appuntati sulle ciocche."""
    tree = hair_tree()
    mats = [color_mat(ctx, hw.get("color", "secondary")), hero.M_(ctx, "glow")]
    bm = bmesh.new()
    for ph, el, rot in hw.get("at", [(55, 44, 30)]):
        p = surface(tree, ph, el, 0.004)
        nrm = (p - HEAD_C).normalized()
        t = Vector((0, 0, 1)).cross(nrm).normalized()
        t = Matrix.Rotation(math.radians(rot), 3, nrm) @ t
        geo.tube(bm, [p - t * 0.024, p + t * 0.024], [(0.0055, 0.0090)] * 2, seg=6, caps=("round", "round"), up=nrm, mat=0)
        geo.cubesphere(bm, p + t * 0.022 + nrm * 0.004, (0.006, 0.006, 0.006), res=2, mat=1)
    ob = geo.make_object("hairclips", bm, ctx["coll"], mats)
    return [_finish(ctx, ob, th=0.0025)]


def hw_headband(ctx, cfg, hw):
    """Fascia elastica per capelli (Nina): anello largo all'attaccatura, nel colore d'accento."""
    tree = hair_tree()
    bm = bmesh.new()
    n = 28
    el = hw.get("el", 40)
    tilt = hw.get("tilt", 25)
    ring = []
    for k in range(n):
        ph = -180 + 360 * k / n
        e = el + tilt * (0.5 + 0.5 * math.cos(math.radians(ph))) - tilt * 0.5
        ring.append(surface(tree, ph, e, 0.004))
    geo.tube(bm, ring, [(0.017, 0.0055)] * n, seg=5, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=0)
    ob = geo.make_object("headband", bm, ctx["coll"], [color_mat(ctx, hw.get("color", "secondary"))])
    return [_finish(ctx, ob, th=0.0030)]


def hw_pen_ear(ctx, cfg, hw):
    """Vera: penna infilata dietro l'orecchio destro (corpo nel colore d'accento, puntale scuro, clip)."""
    tree = hair_tree()
    mats = [color_mat(ctx, hw.get("body", "secondary")), color_mat(ctx, "dark"), hero.M_(ctx, "suit")]
    bm = bmesh.new()
    side = hw.get("side", -1)
    c = surface(tree, side * 97, 6, 0.010)
    ax = Vector((side * 0.10, -0.50, -0.86)).normalized()
    a, b = c - ax * 0.095, c + ax * 0.070
    geo.tube(bm, [a, a + ax * 0.012, b - ax * 0.020, b], [0.0110, 0.0116, 0.0114, 0.0104], seg=10, caps=("round", "none"), mat=0)
    geo.tube(bm, [b, b + ax * 0.020, b + ax * 0.030], [0.0104, 0.0058, 0.0014], seg=10, caps=("none", "none"), mat=1)
    geo.tube(bm, [a - ax * 0.002, a + ax * 0.020], [0.0122, 0.0122], seg=10, caps=("round", "flat"), mat=2)
    out = Vector((side, 0, 0))
    geo.tube(bm, [a + ax * 0.010 + out * 0.009, a + ax * 0.050 + out * 0.010], [(0.0020, 0.0035)] * 2, seg=4,
             caps=("round", "round"), mat=2)
    ob = geo.make_object("pen_ear", bm, ctx["coll"], mats)
    return [_finish(ctx, ob, th=0.0025)]


styles.HEADWEAR.update({
    "rt_pen_ear": hw_pen_ear,
    "rt_scope": hw_scope, "rt_studio_headphones": hw_studio_headphones, "rt_headset": hw_headset,
    "rt_neck_headphones": hw_neck_headphones, "rt_eyeshade": hw_eyeshade, "rt_hardhat": hw_hardhat,
    "rt_beanie": hw_beanie, "rt_beret": hw_beret, "rt_glasses": hw_glasses, "rt_hairclips": hw_hairclips,
    "rt_headband": hw_headband,
})
