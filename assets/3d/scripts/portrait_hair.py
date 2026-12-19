"""Ritratti: 15 acconciature (registro styles.HAIR, chiavi rt_*), costruite con gli stessi pezzi dei capelli di Kai
e Nilo (styles.lock / strand / hair_cap / finish_hair): calotta di volume + ciocche a sezione lenticolare sul guscio
ellissoidale, normali miste guscio/sezione per il cel shading, banda "angel ring" in UV sferiche.

Ogni ciocca: (radice, meta', punta) in coordinate del guscio (phi gradi, 0 = fronte, + = sinistra del personaggio;
el = elevazione; k = raggio relativo), larghezza, spessore, arricciatura della punta [, materiale 0/1 = accento].
Pesi: frangia e sommita' -> head; lati -> hair_side_L/R; nuca -> hair_back; code, trecce, chignon -> head/hair_back.
"""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix
from shared import geo, rig
import styles
from styles import (lock, strand, hair_cap, finish_hair, _side_weights, _back_weights, sp, shell_normal,
                    shell_center, curl_path, shell_path, R, C)


# ----------------------------------------------------------------------------------------------- utilita'
def mirror(spec):
    (a, b, c), rest = spec[:3], list(spec[3:])
    m = lambda r: (-r[0], r[1], r[2])
    rest[2] = -rest[2]
    return (m(a), m(b), m(c), *rest)


def add_locks(bm, ns, specs, tips=None, rings=6, belly=0.55):
    for spec in specs:
        r0, r1, r2, w, t, curl = spec[:6]
        m = spec[6] if len(spec) > 6 else 0
        tip = lock(bm, [(0, r0), (0.45, r1), (1, r2)], w, t, mat=m, tip_curl=curl, nrm_store=ns, rings=rings, belly=belly)
        if tips is not None:
            tips.append(tip)


def cut_fn(front=0.46, front_add=0.20, back=0.46, back_drop=1.10):
    def f(dx, dy):
        if dy < 0:
            return front + front_add * min(1, -dy) ** 0.9
        return back - back_drop * min(1, dy) ** 1.1
    return f


def assemble(ctx, cfg, fringe, top, side_L, back, side_R=None, cut=None, cap_k=1.10, extra=None, top_belly=0.35):
    """Calotta + frangia (punte registrate per l'ombra sulla fronte) + sommita' + lati (ossa laterali) + nuca."""
    coll, M = ctx["coll"], ctx["mats"]
    mats = [M["hair"], M["hair_accent"]]
    objs, pn, tips = [], {}, []
    objs.append(hair_cap(coll, mats, cut or cut_fn(), k=cap_k))
    bm = bmesh.new()
    add_locks(bm, pn, fringe, tips)
    add_locks(bm, pn, top, belly=top_belly)
    front = geo.make_object("hair_bangs", bm, coll, mats)
    rig.assign_all(front, "head")
    objs.append(front)
    for side, bone, specs in ((1, "hair_side_L", side_L), (-1, "hair_side_R", side_R if side_R is not None else [mirror(s) for s in side_L])):
        if not specs:
            continue
        bm = bmesh.new()
        add_locks(bm, pn, specs, belly=0.45)
        ob = geo.make_object(f"hair_side_{'L' if side == 1 else 'R'}", bm, coll, mats)
        _side_weights(ob, side, bone)
        objs.append(ob)
    if back:
        bm = bmesh.new()
        add_locks(bm, pn, back)
        ob = geo.make_object("hair_back", bm, coll, mats)
        _back_weights(ob)
        objs.append(ob)
    if extra:
        objs += extra(ctx, cfg, mats, pn)
    # le punte piu' basse della frangia (davanti) fanno l'ombra stilizzata sulla fronte
    tips = [t for t in tips if t.y < -0.05]
    return finish_hair(objs, pn, ctx, tips or None)


def ring_tube(bm, c, axis, r, th, mat=0, n=16):
    axis = axis.normalized()
    u = axis.cross(Vector((0, 0, 1)))
    if u.length < 1e-3:
        u = axis.cross(Vector((1, 0, 0)))
    u.normalize()
    w = axis.cross(u).normalized()
    pts = [c + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * r for k in range(n)]
    geo.tube(bm, pts, [(th, th)] * n, seg=5, caps=("none", "none"), closed=True, up=axis, mat=mat)


def blob(bm, ns, c, radii, res=5, mat=0, wobble=0.0, nlobe=7):
    """Volume morbido (chignon, ciuffo a nuvola): cube-sphere con lobi; normali lisce dell'ellissoide."""
    c = Vector(c)

    def deform(d, p):
        if wobble:
            a = math.atan2(d.y, d.x)
            f = 1 + wobble * math.sin(nlobe * a + 2.0 * d.z) * (1 - abs(d.z) ** 2)
            p = p * f
        return p
    vs = geo.cubesphere(bm, c, radii, res=res, mat=mat, deform=deform)
    for v in vs:
        d = v.co - c
        ns[styles._pkey(v.co)] = Vector((d.x / radii[0] ** 2, d.y / radii[1] ** 2, d.z / radii[2] ** 2)).normalized()
    return vs


def free_strand(bm, ns, pts, w, t, mat=0, taper=1.1, belly=0.4, n_shell=1, tip_min=0.0016):
    return strand(bm, pts, w, t, mat=mat, nrm_store=ns, n_shell=n_shell, taper=taper, belly=belly, tip_min=tip_min)


def bezier(p0, p1, p2, p3, n=8):
    p0, p1, p2, p3 = (Vector(p) for p in (p0, p1, p2, p3))
    return [p0 * (1 - t) ** 3 + p1 * 3 * (1 - t) ** 2 * t + p2 * 3 * (1 - t) * t * t + p3 * t ** 3
            for t in (i / n for i in range(n + 1))]


# ----------------------------------------------------------------------------------------------- volumi comuni
TOP_SWEPT = [  # sommita' spazzata all'indietro (come Kai, senza ahoge)
    ((175, 86, 1.0), (80, 66, 1.23), (66, 40, 1.31), 0.074, 0.028, 0.02),
    ((-175, 86, 1.0), (-80, 66, 1.23), (-66, 40, 1.31), 0.074, 0.028, -0.02),
    ((180, 82, 1.0), (135, 58, 1.24), (112, 30, 1.32), 0.076, 0.028, 0.02),
    ((180, 82, 1.0), (-135, 58, 1.24), (-112, 30, 1.32), 0.076, 0.028, -0.02),
    ((180, 84, 1.0), (170, 60, 1.24), (165, 28, 1.31), 0.074, 0.028, 0.0),
]
SIDE_SHORT = [
    ((90, 64, 1.04), (96, 30, 1.18), (94, -6, 1.12), 0.074, 0.025, -0.010),
    ((110, 60, 1.04), (114, 24, 1.19), (116, -12, 1.17), 0.078, 0.025, 0.014),
    ((128, 58, 1.04), (132, 20, 1.20), (138, -14, 1.20), 0.074, 0.025, 0.018),
]
BACK_SHORT = [((ph, 56, 1.04), (ph, 6, 1.19), (ph + (8 if ph > 0 else -8), -30, 1.18), 0.074, 0.026, c)
              for ph, c in ((146, 0.014), (166, 0.008), (-174, -0.006), (-154, -0.012), (-134, -0.014))] + \
             [((ph, 70, 1.06), (ph, 30, 1.22), (ph, -2, 1.27), 0.066, 0.024, 0.0) for ph in (156, -164, -144)]


# ===================================================================================================== 1 Teo
def hair_side_sweep(ctx, cfg):
    """Teo: taglio corto con riga a destra e ciuffo lungo spazzato verso sinistra (un'onda sola sulla fronte),
    nuca corta e ordinata. Silhouette: cupola asimmetrica con il ciuffo che esce sopra l'orecchio sinistro."""
    fringe = [
        ((-34, 76, 1.04), (-42, 52, 1.19), (-54, 30, 1.12), 0.058, 0.022, -0.010),
        ((-52, 68, 1.04), (-64, 44, 1.18), (-76, 22, 1.13), 0.058, 0.022, -0.010),
        ((-20, 84, 1.04), (-6, 60, 1.22), (12, 32, 1.10), 0.074, 0.026, 0.020),
        ((-8, 86, 1.04), (16, 62, 1.23), (36, 30, 1.11), 0.078, 0.026, 0.022),
        ((4, 86, 1.04), (34, 64, 1.24), (60, 30, 1.15), 0.076, 0.026, 0.022),
        ((14, 86, 1.04), (52, 68, 1.30), (88, 40, 1.30), 0.074, 0.026, 0.030),
        ((24, 88, 1.04), (66, 72, 1.30), (100, 52, 1.34), 0.060, 0.024, 0.030),
    ]
    top = TOP_SWEPT + [((-40, 88, 1.0), (-20, 80, 1.22), (10, 72, 1.27), 0.070, 0.026, 0.012)]
    side_L = [((92, 64, 1.04), (98, 34, 1.20), (100, 2, 1.17), 0.074, 0.025, -0.010)] + SIDE_SHORT[1:]
    side_R = [mirror(s) for s in SIDE_SHORT]
    return assemble(ctx, cfg, fringe, top, side_L, BACK_SHORT, side_R=side_R, cut=cut_fn(0.48, 0.20))


# ----------------------------------------------------------------------------------------------- pezzi extra
def tie(bm, c, axis, r, th=0.0085, mat=1):
    """Elastico/fermacoda: anello spesso (materiale d'accento)."""
    ring_tube(bm, c, axis, r, th, mat=mat, n=14)


def tail(bm, ns, pts, w, t, n_sub=3, spread=0.018, mat=0, taper=1.0, belly=0.45):
    """Coda (o ciocca libera piena): una ciocca principale + n_sub ciocche piu' sottili accanto (volume)."""
    pts = [Vector(p) for p in pts]
    free_strand(bm, ns, pts, w, t, mat=mat, taper=taper, belly=belly)
    for k in range(n_sub):
        a = 2 * math.pi * k / max(1, n_sub) + 0.6
        off = Vector((math.cos(a), math.sin(a) * 0.6, 0)) * spread
        sub = [p + off * (0.4 + 0.6 * i / (len(pts) - 1)) for i, p in enumerate(pts)]
        sub[-1] = sub[-1] + Vector((0, 0, 0.02 * (k - 1)))
        free_strand(bm, ns, sub[:-1] + [sub[-1]], w * 0.62, t * 0.8, mat=mat, taper=taper, belly=belly)


def braid(bm, ns, path, r0, r1, n=9, mat=0):
    """Treccia: lobi ellissoidali alternati a destra/sinistra lungo il percorso, raggio da r0 a r1."""
    P = [Vector(p) for p in path]
    # campiona il percorso a passo costante
    L = [0.0]
    for i in range(1, len(P)):
        L.append(L[-1] + (P[i] - P[i - 1]).length)
    def at(u):
        x = u * L[-1]
        for i in range(1, len(P)):
            if L[i] >= x:
                f = (x - L[i - 1]) / max(1e-6, L[i] - L[i - 1])
                return P[i - 1].lerp(P[i], f), (P[i] - P[i - 1]).normalized()
        return P[-1], (P[-1] - P[-2]).normalized()
    ends = []
    for k in range(n):
        u = (k + 0.5) / n
        c, T = at(u)
        r = r0 + (r1 - r0) * u
        side = Vector((0, 0, 1)).cross(T)
        if side.length < 1e-3:
            side = Vector((1, 0, 0))
        side.normalize()
        s = 1 if k % 2 == 0 else -1
        cc = c + side * s * r * 0.28
        # lobo: ellissoide allungato lungo T, inclinato verso il centro
        ax = (T + side * (-s) * 0.45).normalized()
        q = Vector((0, 0, 1)).rotation_difference(ax)
        Mx = Matrix.Translation(cc) @ q.to_matrix().to_4x4()
        vs = geo.cubesphere(bm, (0, 0, 0), (r * 0.92, r * 0.80, L[-1] / n * 0.78), res=3, mat=mat)
        for v in vs:
            loc = v.co.copy()
            v.co = Mx @ loc
            ns[styles._pkey(v.co)] = (q @ Vector((loc.x / (r * 0.92) ** 2, loc.y / (r * 0.80) ** 2, loc.z / (L[-1] / n * 0.78) ** 2))).normalized()
        ends.append((c, T, r))
    return ends


# ===================================================================================================== 2 Lin
def hair_messy(ctx, cfg):
    """Lin: capelli mossi e spettinati, ciuffi che si incrociano sulla fronte, punte che escono dalla sagoma,
    una ciocca nel colore dell'agente."""
    fringe = [
        ((-62, 70, 1.04), (-70, 46, 1.21), (-86, 22, 1.17), 0.062, 0.023, -0.018),
        ((-40, 78, 1.04), (-42, 52, 1.22), (-50, 16, 1.10), 0.068, 0.024, -0.018),
        ((-16, 82, 1.04), (-22, 56, 1.22), (-32, 22, 1.09), 0.066, 0.024, 0.016),
        ((6, 82, 1.04), (10, 56, 1.22), (4, 12, 1.07), 0.070, 0.024, -0.014),
        ((26, 80, 1.04), (34, 54, 1.22), (46, 20, 1.10), 0.066, 0.024, 0.018),
        ((48, 74, 1.04), (60, 48, 1.21), (76, 22, 1.17), 0.064, 0.023, 0.020),
        ((16, 82, 1.07), (20, 58, 1.25), (16, 30, 1.15), 0.030, 0.016, 0.012, 1),
    ]
    top = [((a[0], a[1], a[2]), b, (c[0], c[1], c[2] + 0.05), w, t, cu) for (a, b, c, w, t, cu) in TOP_SWEPT]
    top += [((140, 88, 1.0), (40, 84, 1.24), (24, 68, 1.37), 0.066, 0.026, 0.024),
            ((-150, 88, 1.0), (-50, 84, 1.24), (-36, 66, 1.37), 0.062, 0.026, -0.024),
            ((-30, 86, 1.0), (60, 82, 1.24), (84, 64, 1.36), 0.060, 0.024, 0.02)]
    side = [((92, 64, 1.04), (100, 30, 1.20), (104, -8, 1.24), 0.074, 0.025, -0.020),
            ((112, 60, 1.04), (118, 24, 1.21), (126, -12, 1.29), 0.076, 0.025, 0.022),
            ((130, 58, 1.04), (136, 20, 1.22), (146, -10, 1.31), 0.072, 0.025, 0.024)]
    back = [((ph, 58, 1.04), (ph, 10, 1.21), (ph + (12 if ph > 0 else -12), -26, 1.29), 0.072, 0.026, c)
            for ph, c in ((146, 0.022), (166, 0.012), (-174, -0.010), (-154, -0.018), (-134, -0.022))] + BACK_SHORT[5:]
    return assemble(ctx, cfg, fringe, top, side, back)


# ===================================================================================================== 3 Sole
def hair_side_ponytail(ctx, cfg):
    """Sole: coda laterale alta sul lato sinistro, frangia morbida e due ciocche che incorniciano il viso."""
    T = sp(112, 44, 1.10)
    fringe = [
        ((-30, 80, 1.04), (-38, 56, 1.21), (-48, 26, 1.10), 0.066, 0.024, -0.012),
        ((-10, 84, 1.04), (-12, 58, 1.22), (-18, 20, 1.08), 0.068, 0.024, -0.010),
        ((10, 84, 1.04), (16, 58, 1.22), (24, 24, 1.09), 0.066, 0.024, 0.012),
        ((30, 80, 1.04), (42, 56, 1.21), (56, 30, 1.13), 0.064, 0.024, 0.014),
        ((-62, 72, 1.04), (-72, 30, 1.17), (-74, -26, 1.13), 0.048, 0.020, -0.010),
        ((62, 72, 1.04), (72, 30, 1.17), (76, -24, 1.13), 0.046, 0.020, 0.010),
    ]
    top = [((-60, 88, 1.0), (40, 70, 1.19), (104, 46, 1.12), 0.082, 0.026, 0.0),
           ((180, 84, 1.0), (140, 62, 1.19), (114, 46, 1.12), 0.082, 0.026, 0.0),
           ((220, 80, 1.0), (170, 60, 1.19), (120, 42, 1.12), 0.080, 0.026, 0.0),
           ((260, 74, 1.0), (190, 48, 1.18), (126, 36, 1.12), 0.076, 0.026, 0.0),
           ((20, 86, 1.0), (70, 68, 1.19), (104, 50, 1.12), 0.070, 0.024, 0.0)]
    side_R = [mirror(sx) for sx in SIDE_SHORT]
    side_L = [((92, 60, 1.04), (98, 28, 1.18), (102, -4, 1.13), 0.070, 0.024, -0.010)]
    back = [((ph, 56, 1.04), (ph, 6, 1.19), (ph + (8 if ph > 0 else -8), -26, 1.17), 0.074, 0.026, c)
            for ph, c in ((-174, -0.006), (-154, -0.012), (-134, -0.014), (166, 0.006))]

    def extra(ctx, cfg, mats, pn):
        bm = bmesh.new()
        ax = (T - shell_center()).normalized()
        base = T + ax * 0.012
        pts = bezier(base, base + Vector((0.10, 0.02, 0.06)), Vector((0.40, 0.08, 0.86)), Vector((0.34, 0.10, 0.58)), 9)
        tail(bm, pn, pts, 0.068, 0.050, n_sub=3, spread=0.022)
        tie(bm, base + ax * 0.004, ax, 0.034, 0.0095)
        ob = geo.make_object("hair_tail", bm, ctx["coll"], mats)
        _side_weights(ob, 1, "hair_side_L")
        return [ob]
    return assemble(ctx, cfg, fringe, top, side_L, back, side_R=side_R, extra=extra, cut=cut_fn(0.48, 0.20, 0.40))


# ===================================================================================================== 4 Pia
def hair_twin_tails(ctx, cfg):
    """Pia: due codini bassi ai lati legati con elastici turchesi, frangia piena con punte morbide."""
    fringe = [((ph, 80 - abs(ph) * 0.12, 1.04), (ph * 1.1, 54, 1.21), (ph * 1.2 + c * 200, 20 + abs(ph) * 0.12, 1.09 + abs(ph) * 0.0008), 0.060, 0.023, c)
              for ph, c in ((-60, -0.012), (-40, -0.010), (-20, 0.008), (0, -0.008), (20, 0.010), (40, 0.012), (60, 0.012))]
    side = [((92, 64, 1.04), (98, 30, 1.18), (98, -2, 1.13), 0.070, 0.024, -0.010),
            ((112, 60, 1.04), (114, 30, 1.19), (116, 8, 1.15), 0.070, 0.024, 0.010)]
    back = BACK_SHORT

    def extra(ctx, cfg, mats, pn):
        out = []
        for s in (1, -1):
            bm = bmesh.new()
            T = sp(s * 116, 6, 1.14)
            ax = Vector((s, 0.15, -0.25)).normalized()
            pts = bezier(T, T + Vector((s * 0.07, 0.01, -0.02)), Vector((s * 0.33, 0.06, 0.70)), Vector((s * 0.30, 0.07, 0.53)), 8)
            tail(bm, pn, pts, 0.056, 0.044, n_sub=2, spread=0.018)
            tie(bm, T + ax * 0.016, ax, 0.030, 0.0095)
            ob = geo.make_object(f"hair_tail_{'L' if s > 0 else 'R'}", bm, ctx["coll"], mats)
            _side_weights(ob, s, f"hair_side_{'L' if s > 0 else 'R'}")
            out.append(ob)
        return out
    return assemble(ctx, cfg, fringe, TOP_SWEPT, side, back, extra=extra)


# ===================================================================================================== 5 Gus
def hair_short_spiky(ctx, cfg):
    """Gus: corti a punte verso l'alto (spuntano sopra la visiera), lati corti."""
    fringe = [((ph, 60, 1.04), (ph * 1.05, 44, 1.16), (ph * 1.1 + c * 150, 26, 1.10), 0.058, 0.022, c)
              for ph, c in ((-54, -0.012), (-28, 0.010), (0, -0.010), (26, 0.010), (52, 0.012))]
    top = []
    for ph in (-150, -110, -70, -35, 0, 35, 70, 110, 150, 180):
        top.append(((ph, 56, 1.04), (ph * 0.85, 74, 1.24), (ph * 0.7, 86, 1.42), 0.070, 0.026, 0.0))
    for ph in (-120, -60, 0, 60, 120, 180):
        top.append(((ph + 30, 80, 1.02), (ph, 86, 1.22), (ph - 20, 82, 1.44), 0.060, 0.024, 0.0))
    side = [((92, 54, 1.04), (96, 30, 1.14), (96, 6, 1.10), 0.066, 0.022, -0.008),
            ((116, 52, 1.04), (118, 26, 1.15), (120, 4, 1.12), 0.066, 0.022, 0.008)]
    back = [((ph, 52, 1.04), (ph, 14, 1.15), (ph, -14, 1.12), 0.070, 0.024, 0.0) for ph in (146, 170, -166, -142)]
    return assemble(ctx, cfg, fringe, top, side, back, cut=cut_fn(0.40, 0.20, 0.40, 0.9))


# ===================================================================================================== 6 Rio
def hair_quiff(ctx, cfg):
    """Rio: ciuffo alto a onda (pompadour) che sale dalla fronte, si alza in avanti e ricade all'indietro;
    lati e nuca cortissimi."""
    def extra(ctx, cfg, mats, pn):
        bm = bmesh.new()
        # ciocche al centro piu' alte e lunghe, ai lati piu' basse: sagoma a cupola che sale in avanti
        for i, x in enumerate((-0.070, -0.036, 0.0, 0.036, 0.070)):
            ph = math.degrees(math.atan2(x, 0.2))
            root = sp(ph, 42, 1.03)
            f = 1 - (abs(x) / 0.085) ** 2
            pts = bezier(root, root + Vector((x * 0.1, -0.055, 0.085 + 0.02 * f)), Vector((x * 1.10, -0.085 + 0.02 * (1 - f), 1.10 + 0.075 * f)),
                         Vector((x * 1.25, 0.11, 1.10 + 0.035 * f)), 9)
            free_strand(bm, pn, pts, 0.064 + 0.010 * f, 0.040, taper=1.0, belly=0.5, n_shell=2)
        # ciuffetto che ricade sulla fronte (rompe il blocco e da' carattere)
        r0 = sp(-8, 46, 1.06)
        free_strand(bm, pn, bezier(r0, r0 + Vector((0, -0.05, 0.05)), r0 + Vector((-0.02, -0.07, 0.02)), r0 + Vector((-0.03, -0.065, -0.03)), 6),
                    0.026, 0.014, taper=1.1, n_shell=1)
        ob = geo.make_object("hair_quiff", bm, ctx["coll"], mats)
        rig.assign_all(ob, "head")
        return [ob]
    top = [((ph, 70, 1.04), (ph * 0.8, 80, 1.20), (180 - ph * 0.3 if ph > 0 else -180 - ph * 0.3, 70, 1.22), 0.074, 0.026, 0.0)
           for ph in (-70, -40, 40, 70)]
    side = [((92, 50, 1.02), (96, 30, 1.10), (98, 14, 1.07), 0.060, 0.016, 0.0),
            ((114, 50, 1.02), (116, 30, 1.10), (118, 14, 1.07), 0.060, 0.016, 0.0)]
    back = [((ph, 54, 1.03), (ph, 26, 1.11), (ph, 0, 1.07), 0.070, 0.018, 0.0) for ph in (148, 172, -166, -142)]
    return assemble(ctx, cfg, [], top, side, back, extra=extra, cut=cut_fn(0.36, 0.16, 0.36, 0.8), cap_k=1.08)


# ===================================================================================================== 7 Vera
def hair_bob(ctx, cfg):
    """Vera: caschetto liscio all'altezza del mento con frangia dritta e punte che rientrano."""
    fringe = [((ph, 82, 1.04), (ph * 1.02, 56, 1.21), (ph * 1.04, 20, 1.09), 0.054, 0.022, 0.0)
              for ph in (-56, -40, -24, -8, 8, 24, 40, 56)]
    side = [((ph, 64, 1.04), (ph + 4, 10, 1.22), (ph + 2, -46, 1.08), 0.082, 0.026, -0.010)
            for ph in (76, 96, 116, 136)]
    back = [((ph, 64, 1.04), (ph, 10, 1.24), (ph, -44, 1.10), 0.084, 0.026, 0.0) for ph in (152, 172, -168, -148)]
    return assemble(ctx, cfg, fringe, TOP_SWEPT, side, back, cut=cut_fn(0.48, 0.20, 0.30))


# ===================================================================================================== 8 Eco
def hair_long_wavy(ctx, cfg):
    """Eco: capelli lunghi e voluminosi a onde, riga in mezzo, frangia a tendina."""
    fringe = [((-4, 86, 1.04), (-22, 60, 1.22), (-48, 24, 1.12), 0.070, 0.025, -0.016),
              ((-6, 84, 1.04), (-36, 58, 1.22), (-66, 14, 1.16), 0.064, 0.024, -0.018),
              ((4, 86, 1.04), (22, 60, 1.22), (48, 24, 1.12), 0.070, 0.025, 0.016),
              ((6, 84, 1.04), (36, 58, 1.22), (66, 14, 1.16), 0.064, 0.024, 0.018)]
    side = [((96, 62, 1.04), (100, 20, 1.22), (104, -20, 1.22), 0.080, 0.026, 0.012),
            ((120, 58, 1.04), (124, 16, 1.24), (128, -24, 1.26), 0.080, 0.026, 0.014)]
    back = [((ph, 62, 1.04), (ph, 12, 1.25), (ph, -30, 1.24), 0.086, 0.026, 0.0) for ph in (144, 164, -176, -156, -136)]

    def extra(ctx, cfg, mats, pn):
        bm = bmesh.new()
        # ciocche lunghe a onde: escono da dietro le orecchie, scendono oltre le spalle (davanti e dietro)
        for s in (1, -1):
            for k, (x0, y0, yb, w) in enumerate(((0.240, -0.01, -0.03, 0.074), (0.252, 0.06, 0.07, 0.080),
                                                  (0.230, 0.13, 0.16, 0.080), (0.170, 0.19, 0.21, 0.078))):
                pts = []
                for i in range(10):
                    t = i / 9
                    z = 0.90 - 0.015 * k - 0.47 * t
                    x = s * (x0 + 0.065 * math.sin(t * math.pi * 0.85) + 0.020 * math.sin(t * math.pi * 3.4 + k * 0.9))
                    y = y0 + (yb - y0) * t
                    pts.append(Vector((x, y, z)))
                tail(bm, pn, pts, w, 0.036, n_sub=1, spread=0.018, taper=0.85, belly=0.35)
        ob = geo.make_object("hair_long", bm, ctx["coll"], mats)
        _back_weights(ob)
        return [ob]
    return assemble(ctx, cfg, fringe, TOP_SWEPT, side, back, extra=extra, cut=cut_fn(0.50, 0.20, 0.30))


# ===================================================================================================== 9 Dario
def hair_top_knot(ctx, cfg):
    """Dario: capelli raccolti in un nodo alto sulla sommita', lati corti, ciocche tirate verso il nodo."""
    K = sp(170, 84, 1.10)
    fringe = [((ph, 46, 1.04), (ph * 0.7, 70, 1.17), (ph * 0.2 + (180 if ph > 0 else -180) * 0.0, 86, 1.12), 0.070, 0.024, 0.0)
              for ph in (-50, -25, 0.1, 25, 50)]
    top = [((ph, 50, 1.04), (ph * 0.9 + (20 if ph > 0 else -20), 72, 1.16), (170 if ph > 0 else -170, 84, 1.10), 0.074, 0.024, 0.0)
           for ph in (-150, -110, -75, 75, 110, 150)]
    side = [((92, 48, 1.02), (96, 30, 1.09), (98, 14, 1.06), 0.060, 0.015, 0.0),
            ((114, 48, 1.02), (116, 30, 1.09), (118, 14, 1.06), 0.060, 0.015, 0.0)]

    def extra(ctx, cfg, mats, pn):
        bm = bmesh.new()
        c = K + Vector((0, 0.010, 0.052))
        blob(bm, pn, c, (0.068, 0.064, 0.058), res=5, wobble=0.07, nlobe=5)
        tie(bm, K + Vector((0, 0.004, 0.012)), Vector((0, 0.15, 1)), 0.040, 0.0090)
        # punta libera che esce dal nodo
        free_strand(bm, pn, [c + Vector((0.02, 0.03, 0.03)), c + Vector((0.06, 0.07, 0.04)), c + Vector((0.09, 0.10, 0.0))], 0.030, 0.016)
        ob = geo.make_object("hair_knot", bm, ctx["coll"], mats)
        rig.assign_all(ob, "head")
        return [ob]
    return assemble(ctx, cfg, [], fringe + top, side, [], extra=extra, cut=cut_fn(0.34, 0.14, 0.34, 0.7), cap_k=1.08)


# ===================================================================================================== 10 Nina
def hair_afro_puff(ctx, cfg):
    """Nina: grande nuvola di ricci raccolta in alto (afro puff), attaccatura corta sotto la fascia."""
    def extra(ctx, cfg, mats, pn):
        bm = bmesh.new()
        c = Vector((0.0, 0.050, 1.105))

        def deform(d, p):
            a = math.atan2(d.y, d.x)
            b = math.asin(max(-1, min(1, d.z)))
            f = 1 + 0.055 * math.sin(7 * a + 1.3) * math.cos(3 * b) + 0.045 * math.sin(5 * b + 2 * a)
            if d.z < -0.2:   # base schiacciata sulla testa
                p.z *= 0.75
            return p * f
        vs = geo.cubesphere(bm, c, (0.200, 0.180, 0.150), res=7, mat=0, deform=deform)
        for v in vs:
            d = v.co - c
            pn[styles._pkey(v.co)] = Vector((d.x / 0.2 ** 2, d.y / 0.18 ** 2, d.z / 0.15 ** 2)).normalized()
        # riccioli piccoli sulla superficie (texture della sagoma)
        for k in range(22):
            a = 2 * math.pi * k / 22 * 2.618
            el = -0.1 + 0.9 * ((k * 0.37) % 1.0)
            d = Vector((math.cos(a) * math.cos(el), math.sin(a) * math.cos(el), math.sin(el)))
            p = c + Vector((d.x * 0.200, d.y * 0.180, d.z * 0.150))
            if d.z < 0 and abs(d.y) < 0.6 and d.y < 0:
                continue
            blob(bm, pn, p, (0.030, 0.030, 0.026), res=2)
        ob = geo.make_object("hair_puff", bm, ctx["coll"], mats)
        rig.assign_all(ob, "head")
        return [ob]
    side = [((96, 50, 1.03), (100, 30, 1.09), (100, 14, 1.06), 0.050, 0.016, -0.006)]
    return assemble(ctx, cfg, [], [], side, [], extra=extra, cut=cut_fn(0.40, 0.16, 0.36, 0.7), cap_k=1.08)


# ===================================================================================================== 11 Ada
def hair_side_braid(ctx, cfg):
    """Ada: riga laterale, capelli lisci raccolti in una lunga treccia che scende davanti alla spalla sinistra."""
    fringe = [((-30, 84, 1.04), (-8, 62, 1.22), (14, 30, 1.10), 0.076, 0.025, 0.018),
              ((-18, 86, 1.04), (12, 64, 1.22), (40, 32, 1.13), 0.076, 0.025, 0.020),
              ((-6, 86, 1.04), (34, 64, 1.22), (66, 30, 1.16), 0.070, 0.025, 0.020),
              ((-40, 80, 1.04), (-50, 56, 1.20), (-62, 22, 1.12), 0.060, 0.023, -0.012),
              ((-60, 72, 1.04), (-72, 36, 1.17), (-78, -10, 1.13), 0.052, 0.021, -0.010)]
    top = [((-60, 88, 1.0), (60, 70, 1.19), (96, 30, 1.14), 0.080, 0.026, 0.0),
           ((180, 84, 1.0), (130, 52, 1.19), (102, 20, 1.14), 0.080, 0.026, 0.0),
           ((220, 82, 1.0), (170, 50, 1.19), (110, 14, 1.14), 0.080, 0.026, 0.0),
           ((250, 72, 1.0), (200, 36, 1.18), (116, 8, 1.14), 0.076, 0.026, 0.0)]
    side_R = [mirror(sx) for sx in SIDE_SHORT[:2]]

    def extra(ctx, cfg, mats, pn):
        bm = bmesh.new()
        start = sp(100, 0, 1.12)
        path = bezier(start, start + Vector((0.02, -0.06, -0.08)), Vector((0.245, -0.15, 0.56)), Vector((0.20, -0.165, 0.40)), 12)
        ends = braid(bm, pn, path, 0.034, 0.024, n=8)
        tie(bm, start + Vector((0.004, -0.010, -0.018)), Vector((0.2, -0.5, -1)), 0.028, 0.0085)
        c, T_, r = ends[-1]
        tie(bm, c + T_ * 0.030, T_, 0.020, 0.0080)
        tail(bm, pn, [c + T_ * 0.034, c + T_ * 0.060, c + T_ * 0.090 + Vector((0.004, 0, 0))], 0.030, 0.020, n_sub=2, spread=0.010)
        ob = geo.make_object("hair_braid", bm, ctx["coll"], mats)
        _side_weights(ob, 1, "hair_side_L")
        return [ob]
    return assemble(ctx, cfg, fringe, top, [], BACK_SHORT[:5], side_R=side_R, extra=extra)


# ===================================================================================================== 12 Bit
def hair_beanie_fringe(ctx, cfg):
    """Bit: ciuffi che escono dal berretto sulla fronte e sulle tempie (il berretto e' in portrait_gear)."""
    fringe = [((ph, 44, 1.05), (ph * 1.05 + c * 400, 30, 1.20), (ph * 1.1 + c * 900, 14, 1.11), 0.062, 0.023, c)
              for ph, c in ((-50, -0.012), (-26, -0.010), (-2, 0.010), (22, 0.012), (46, 0.014))]
    side = [((94, 40, 1.05), (98, 20, 1.18), (100, -8, 1.15), 0.070, 0.024, -0.012),
            ((114, 40, 1.05), (118, 18, 1.19), (122, -10, 1.20), 0.070, 0.024, 0.014)]
    back = [((ph, 40, 1.05), (ph, 8, 1.19), (ph + (8 if ph > 0 else -8), -24, 1.18), 0.074, 0.026, 0.0)
            for ph in (146, 166, -174, -154, -134)]
    return assemble(ctx, cfg, fringe, [], side, back, cut=cut_fn(0.40, 0.20, 0.40))


# ===================================================================================================== 13 Iris
def hair_wavy_bob(ctx, cfg):
    """Iris: caschetto lungo e mosso con le punte rivolte all'insu' (onda), riga a sinistra; basco sopra."""
    fringe = [((30, 84, 1.04), (10, 60, 1.22), (-14, 28, 1.10), 0.076, 0.025, -0.018),
              ((18, 86, 1.04), (-14, 62, 1.22), (-42, 30, 1.13), 0.074, 0.025, -0.020),
              ((40, 80, 1.04), (50, 56, 1.21), (60, 24, 1.13), 0.062, 0.023, 0.014),
              ((6, 86, 1.04), (-34, 64, 1.22), (-64, 26, 1.16), 0.066, 0.024, -0.020)]
    side = []
    for ph, d in ((78, 0), (98, 4), (118, 8), (138, 10)):
        side.append(((ph, 64, 1.04), (ph + 4, 4, 1.23), (ph + 10 + d, -40, 1.36), 0.084, 0.026, 0.030))
    back = [((ph, 64, 1.04), (ph, 6, 1.24), (ph * 1.0, -38, 1.36), 0.086, 0.026, 0.02 if ph > 0 else -0.02)
            for ph in (152, 172, -168, -148)]
    return assemble(ctx, cfg, fringe, TOP_SWEPT, side, back, cut=cut_fn(0.48, 0.20, 0.30))


# ===================================================================================================== 14 Bruno
def hair_under_hat(ctx, cfg):
    """Bruno: capelli corti che spuntano sotto il caschetto (frangia breve, basette, nuca)."""
    fringe = [((ph, 28, 1.04), (ph * 1.05, 22, 1.12), (ph * 1.1 + c * 300, 12, 1.09), 0.056, 0.020, c)
              for ph, c in ((-46, -0.010), (-22, 0.008), (2, -0.008), (26, 0.010), (48, 0.010))]
    side = [((96, 28, 1.04), (98, 12, 1.13), (98, -6, 1.10), 0.064, 0.021, -0.008),
            ((116, 28, 1.04), (118, 10, 1.14), (120, -4, 1.12), 0.066, 0.021, 0.008)]
    back = [((ph, 28, 1.04), (ph, 6, 1.15), (ph, -16, 1.13), 0.072, 0.023, 0.0) for ph in (146, 168, -170, -148)]
    return assemble(ctx, cfg, fringe, [], side, back, cut=cut_fn(0.36, 0.16, 0.36))


# ===================================================================================================== 15 Zeno
def hair_maestro(ctx, cfg):
    """Zeno: criniera da direttore d'orchestra, tutta spazzata all'indietro: ciocche larghe che salgono dalla
    fronte, scavalcano la testa e si aprono a ventaglio dietro la nuca e ai lati (sagoma a 'fiamma' larga);
    due ciocche ribelli sulla fronte."""
    def extra(ctx, cfg, mats, pn):
        bm = bmesh.new()
        # sommita': dalla fronte all'indietro, punte che salgono e si aprono
        for i, x in enumerate((-0.11, -0.055, 0.0, 0.055, 0.11)):
            ph = math.degrees(math.atan2(x, 0.2))
            root = sp(ph, 40, 1.03)
            pts = bezier(root, root + Vector((0, -0.04, 0.10)), Vector((x * 1.5, 0.02, 1.20)), Vector((x * 2.2, 0.30, 1.13 - abs(x) * 0.4)), 10)
            free_strand(bm, pn, pts, 0.086, 0.034, taper=1.0, belly=0.5, n_shell=2)
        # ali laterali: dalle tempie all'indietro e in fuori
        for s_ in (1, -1):
            for j, (el, zt, xo) in enumerate(((52, 1.04, 0.36), (30, 0.94, 0.38), (8, 0.84, 0.34))):
                root = sp(s_ * 84, el, 1.04)
                pts = bezier(root, root + Vector((s_ * 0.04, 0.02, 0.03)), Vector((s_ * (xo - 0.06), 0.14, zt + 0.04)),
                             Vector((s_ * xo, 0.27, zt - 0.02)), 9)
                free_strand(bm, pn, pts, 0.078, 0.032, taper=1.0, belly=0.5, n_shell=2)
        # nuca: ventaglio verso il basso e in fuori
        for ph in (140, 162, 180, -162, -140):
            root = sp(ph, 50, 1.04)
            d = Vector((math.sin(math.radians(ph)), -math.cos(math.radians(ph)), 0))
            pts = bezier(root, root + d * 0.05, root + d * 0.14 + Vector((0, 0, -0.10)), root + d * 0.20 + Vector((0, 0, -0.24)), 8)
            free_strand(bm, pn, pts, 0.084, 0.030, taper=1.0, belly=0.5, n_shell=2)
        ob = geo.make_object("hair_mane", bm, ctx["coll"], mats)
        _back_weights(ob)
        return [ob]
    fringe = [((-10, 50, 1.06), (-14, 34, 1.20), (-24, 14, 1.14), 0.040, 0.018, -0.016),
              ((8, 52, 1.06), (16, 36, 1.20), (28, 18, 1.15), 0.034, 0.016, 0.016)]
    return assemble(ctx, cfg, fringe, [], [], [], extra=extra, cut=cut_fn(0.40, 0.20, 0.40))


styles.HAIR.update({
    "rt_side_sweep": hair_side_sweep, "rt_messy": hair_messy, "rt_side_ponytail": hair_side_ponytail,
    "rt_twin_tails": hair_twin_tails, "rt_short_spiky": hair_short_spiky, "rt_quiff": hair_quiff, "rt_bob": hair_bob,
    "rt_long_wavy": hair_long_wavy, "rt_top_knot": hair_top_knot, "rt_afro_puff": hair_afro_puff,
    "rt_side_braid": hair_side_braid, "rt_beanie_fringe": hair_beanie_fringe, "rt_wavy_bob": hair_wavy_bob,
    "rt_under_hat": hair_under_hat, "rt_maestro": hair_maestro,
})
