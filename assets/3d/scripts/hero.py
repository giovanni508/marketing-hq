"""Libreria "eroe" (v3, direzione 2026-12-19): tuta da supereroe chibi ORIGINALE sopra la stessa base.

Registra nei registri esistenti (styles.TOPS/BOTTOMS/SHOES/EXTRAS/HEADWEAR, props.PROPS) senza toccare i look v2:
- top `hero_suit`            tuta aderente: colore agente davanti/dietro, pannelli laterali e spalle in antracite,
                             colletto, linee luminose sulle maniche, emblema sul petto (forma scelta dal JSON)
- bottom `hero_suit_legs`    bacino e gambe della tuta (coprono le gambe), ginocchiere, linee luminose sulle cosce
- shoes `hero_boot`          stivali alti con puntale e fascia nel colore agente
- extra `utility_belt`       cintura con fibbia-obiettivo luminosa, tasche e capsule (solo davanti e sui fianchi)
- extra `gauntlets`          polsini da guanto con anello luminoso; il sinistro ospita il proiettore olografico
- extra `cape_asym`          mantello corto asimmetrico (lungo a sinistra, corto a destra), 3 ossa `cape_01..03`
- headwear `visor_band`      visore a fascia trasparente RIALZATO sui capelli (gli occhi manga restano liberi)
- prop `holo_wrist`          display olografico da polso (osso `holo`, figlio di L_arm_lower) + pennello di luce
                             nel pugno destro (osso `stylus`, come Kai v2)

Regola di originalita': forme geometriche nuove, nessuna lettera, nessun simbolo esistente, nessuna armatura,
niente rosso-oro, niente luce sul petto, niente elmo o maschera integrale."""
import math
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix
from shared import geo, rig
from shared.rig import LM, arm_points
from shared.toon import shade, flat_material, hex_to_rgb
from shared.fx import ATTR as FX_ATTR
import styles
import props
from styles import projector, collar_ring, torso_weights, sp, shell_center, shell_normal

TINT = dict(main=(0.70, 0.46, 0.66), dark=(0.56, 0.56, 0.98), light=(0.80, 0.72, 0.84), metal=(0.60, 0.60, 0.86))


def H(cfg):
    return cfg["hero"]


def M_(ctx, key):
    """Materiali della tuta (creati una volta, condivisi tra i pezzi)."""
    cfg = ctx["cfg"]
    h = H(cfg)
    mat, flat = ctx["mat"], ctx["flat"]
    if key == "suit":
        return mat("suit", h["main"], TINT["main"], lit=1.05, threshold=0.05)
    if key == "suit_dark":
        return mat("suit_dark", h["secondary"], TINT["dark"], lit=1.55)
    if key == "suit_dark2":
        return mat("suit_trim", shade(h["secondary"], 1.22), TINT["dark"], lit=1.45)
    if key == "cream":
        return mat("cream", h["cream"], TINT["light"], lit=1.0)
    if key == "glow":
        m = flat("glow", h["glow"], strength=1.0)
        m["glow"] = True
        return m
    if key == "glow_soft":
        m = flat("glow_soft", shade(h["glow"], 0.72), strength=1.0)
        m["glow"] = True
        return m
    raise KeyError(key)


# ===================================================================================================== TORSO
# sezioni (x = larghezza, y = profondita'): i tubi del busto usano up=(1,0,0) perche' il primo raggio vada lungo X
TORSO_ZS = (0.355, 0.400, 0.455, 0.505, 0.560, 0.585, 0.603, 0.616)
TORSO_RAD = [(0.150, 0.125), (0.134, 0.119), (0.130, 0.121), (0.134, 0.123), (0.140, 0.117), (0.124, 0.105),
             (0.096, 0.089), (0.072, 0.068)]
XUP = Vector((1, 0, 0))


def _ang_front(p, rx, ry):
    """Angolo dal davanti (0 = petto, 180 = schiena) di un punto attorno all'asse del busto."""
    return abs(math.degrees(math.atan2(p.x / rx, -p.y / ry)))


def _panel_dark(h, c, a):
    """Disegno dei pannelli del busto (characters/<id>.json -> hero.panels):
    sides = fianchi e spalle (Kai); waist = fascia in vita e spalle (Nilo); shoulders = sprone tondo sulle spalle
    (Mira); bib = pettorina squadrata e fianchi bassi (Orso)."""
    mode = h.get("panels", "sides")
    if mode == "sides":
        return c.z > 0.562 or 58 < a < 122
    if mode == "waist":
        return c.z < 0.392 or c.z > 0.583
    if mode == "shoulders":
        return c.z > 0.548 and not (a < 30 and c.z < 0.575)
    if mode == "bib":
        return c.z < 0.392 or (c.z > 0.562) or (70 < a < 110)
    return False


def top_hero_suit(ctx, cfg):
    h = H(cfg)
    m_suit, m_dark, m_trim, m_glow = M_(ctx, "suit"), M_(ctx, "suit_dark"), M_(ctx, "suit_dark2"), M_(ctx, "glow")
    coll = ctx["coll"]
    out = []
    bulk = h.get("bulk", 1.0)
    # --- busto aderente: fronte e schiena nel colore agente, pannelli in colore secondario (vedi _panel_dark)
    bm = bmesh.new()
    rad = [(rx * bulk, ry * bulk) for rx, ry in TORSO_RAD[:-2]] + list(TORSO_RAD[-2:])
    geo.tube(bm, [Vector((0, 0, z)) for z in TORSO_ZS], rad, seg=16, caps=("none", "none"), up=XUP)
    for f in bm.faces:
        c = f.calc_center_median()
        a = _ang_front(c, 0.13, 0.12)
        if _panel_dark(h, c, a):
            f.material_index = 1
    body = geo.make_object("suit_torso", bm, coll, [m_suit, m_dark])
    torso_weights(body)
    out.append(body)
    ctx["suit_torso"] = body
    if h.get("collar", True):
        out.append(_suit_collar(ctx, cfg))
    # --- sprone a V (antracite) con filo luminoso: le linee scendono dalle spalle e puntano all'emblema
    if h.get("yoke", True):
        out.append(yoke_v(ctx, cfg, [body]))
    # --- emblema sul petto
    out.append(emblem(ctx, cfg, [body]))
    out += _suit_sleeves(ctx, cfg)
    return out


def _suit_collar(ctx, cfg):
    m_dark, m_glow = M_(ctx, "suit_dark"), M_(ctx, "glow")
    coll = ctx["coll"]
    # --- colletto alto (antracite) con filo luminoso in cima: stesso ingombro sicuro del cappuccio di Kai v2
    bm = bmesh.new()
    collar_ring(bm, 0.606, 0.108, 0.098, (0.020, 0.017), 0, seg=6, front_drop=0.012)
    n = 20
    ring = [Vector((0.104 * math.cos(2 * math.pi * k / n), 0.094 * math.sin(2 * math.pi * k / n) + 0.006,
                    0.624 - 0.012 * max(0, -math.sin(2 * math.pi * k / n)))) for k in range(n)]
    geo.tube(bm, ring, [(0.0032, 0.0032)] * n, seg=4, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=1)
    col = geo.make_object("suit_collar", bm, coll, [m_dark, m_glow])
    rig.chain_weights(col, [(0, 0, 0.53), (0, 0, 0.60), (0, 0, 0.68)], ["spine_02", "neck"], h=0.5)
    return col


def _suit_sleeves(ctx, cfg):
    h = H(cfg)
    m_suit, m_dark, m_glow = M_(ctx, "suit"), M_(ctx, "suit_dark"), M_(ctx, "glow")
    coll = ctx["coll"]
    out = []
    bulk = h.get("bulk", 1.0)
    cap = h.get("sleeve_cap", True)
    lines = h.get("sleeve_lines", True)
    # --- maniche aderenti con calotta della spalla in antracite e linea luminosa sul lato esterno
    for side in "LR":
        S, E, W, T, d = arm_points(side)
        s = 1 if side == "L" else -1
        n_out = Vector((math.cos(math.radians(32)) * s, 0, math.sin(math.radians(32))))
        bm = bmesh.new()
        pts = [S - d * 0.035, S + d * 0.02, S + d * 0.07, E - d * 0.02, E, E + d * 0.03, W - d * 0.05, W - d * 0.01]
        rad = [(0.056, 0.054), (0.055, 0.053), (0.051, 0.049), (0.048, 0.046), (0.047, 0.045), (0.046, 0.044),
               (0.043, 0.041), (0.041, 0.039)]
        rad = [(a_ * bulk, b_ * bulk) for a_, b_ in rad[:4]] + rad[4:]
        geo.tube(bm, pts, rad, seg=10, caps=("round", "none"), up=Vector((0, 1, 0)))
        for f in bm.faces:
            c = f.calc_center_median()
            if cap and (c - S).dot(d) < 0.012:
                f.material_index = 1
        # linea luminosa: dalla spalla al polsino, appena sopra la superficie
        ln = [S + d * k + n_out * 0.0 for k in (0.075, 0.13, 0.17, 0.215, 0.24)]
        rr = []
        lp = []
        for k, p in zip((0.075, 0.13, 0.17, 0.215, 0.24), ln):
            r_here = 0.050 - (0.050 - 0.042) * (k / 0.27)
            lp.append(p + n_out * (r_here * (bulk if k < 0.2 else 1.0) + 0.0012))
            rr.append((0.0030, 0.0042))
        if lines:
            geo.tube(bm, lp, rr, seg=4, caps=("round", "round"), up=n_out, mat=2)
        sl = geo.make_object(f"{side}_sleeve", bm, coll, [m_suit, m_dark, m_glow])
        rig.chain_weights(sl, [S - d * 0.1, S, E, W, T], [f"{side}_clavicle", f"{side}_arm_upper", f"{side}_arm_lower", f"{side}_hand"],
                          h=[0.45, 0.25, 0.2])
        out.append(sl)
    return out


def yoke_v(ctx, cfg, host):
    """Pannello a V sul petto e sulla schiena (patch conforme al busto, 2,5 mm sopra) + filo luminoso sul bordo."""
    proj = projector(host)
    bm = bmesh.new()
    zt = 0.596
    for ydir in (1,):  # solo davanti: sul retro c'e' il mantello
        z_tip = 0.540
        rows = []
        nx = 8
        for j in range(4):
            row = []
            for i in range(nx + 1):
                x = -0.108 + 0.216 * i / nx
                zb = z_tip + (zt - 0.004 - z_tip) * (abs(x) / 0.108) ** 1.1
                z = zb + (zt - zb) * j / 3
                row.append(proj(x, z, 0.0025, ydir)[0])
            rows.append(row if ydir > 0 else list(reversed(row)))
        geo.grid_patch(bm, rows, mat=0)
        if ydir > 0:
            for sgn in (1, -1):
                pts = []
                for i in range(6):
                    x = sgn * 0.106 * i / 5
                    zb = z_tip + (zt - 0.004 - z_tip) * (abs(x) / 0.108) ** 1.1
                    pts.append(proj(x, zb - 0.0035, 0.0040, ydir)[0])
                geo.tube(bm, pts, [(0.0026, 0.0034)] * 6, seg=4, caps=("round", "round"), mat=1)
    for f in bm.faces:
        f.normal_update()
        c = f.calc_center_median()
        if f.normal.dot(Vector((c.x, c.y, 0))) < 0 and f.material_index == 0:
            f.normal_flip()
    ob = geo.make_object("suit_yoke", bm, ctx["coll"], [M_(ctx, "suit_dark"), M_(ctx, "glow")])
    torso_weights(ob)
    ctx["outline_skip"].add("suit_yoke")
    return ob


def bubble_poly(w, h, r, n=4, tail=(-1, 0.30, 0.030, 0.018)):
    """Contorno di un fumetto: rettangolo arrotondato + codina in basso. tail = (lato -1/+1, posizione lungo il lato
    basso dal centro in frazione di w, lunghezza, mezza base)."""
    rr = props.rounded_rect(w, h, r, n=n)
    side, pos, ln, hb = tail
    out = []
    for i, (x, z) in enumerate(rr):
        out.append((x, z))
        if i == 3 * (n + 1) - 1:  # fine dell'angolo in basso a sinistra: si percorre il lato basso verso +x
            lim = w / 2 - r - hb - 0.002       # la codina parte dal tratto dritto del lato basso (mai dall'angolo)
            xc = max(-lim, min(lim, side * w * pos))
            out += [(xc - hb, -h / 2), (xc - hb * 0.2 + side * ln * 0.55, -h / 2 - ln), (xc + hb, -h / 2)]
    return out


def _emblem_frame(host, zc, inset=0.0):
    proj = projector(host)
    p, nrm = proj(0.0, zc, 0.0)
    nrm = Vector((0, nrm.y, nrm.z)).normalized()
    q = Vector((0, -1, 0)).rotation_difference(nrm)
    return Matrix.Translation(p) @ q.to_matrix().to_4x4()


def emblem(ctx, cfg, host):
    """Emblema ORIGINALE sul petto, forma scelta da hero.emblem (sempre forme geometriche nuove, mai lettere):
    viewfinder (Kai)    placca + quattro angoli aperti e un punto = inquadratura (annunci, creativita')
    speech_star (Nilo)  fumetto di dialogo con una stellina dentro = recensioni
    sunrise (Mira)      sole che sorge su una linea d'orizzonte, in un medaglione tondo = briefing del mattino
    drawer_spark (Orso) cassetto di schedario con una scintilla, in un medaglione tondo = archivio che impara
    Prismi piatti orientati sulla normale del petto, pesati come il busto. Materiali: 0 secondario, 1 crema,
    2 colore agente, 3 accento dell'emblema."""
    h = H(cfg)
    zc = h.get("emblem_z", 0.486)
    Mx = _emblem_frame(host, zc)
    bm = bmesh.new()
    shape = h.get("emblem", "viewfinder")
    P = props.outline_poly_prism
    if shape == "viewfinder":
        W_, H_ = 0.100, 0.076
        P(bm, props.rounded_rect(W_, H_, 0.016, n=3), -0.0042, 0.004, mat_front=1, mat_back=1, mat_side=0)
        # quattro angoli aperti (ogni angolo = due listelli rettangolari) + punto centrale
        bw, bh, arm_, t = 0.072, 0.050, 0.021, 0.0068
        for sx in (-1, 1):
            for sz in (-1, 1):
                cx, cz = sx * bw / 2, sz * bh / 2   # angolo esterno; i listelli vanno verso il centro
                # listello orizzontale (comprende l'angolo) + verticale che parte DOPO l'angolo: nessuna faccia
                # sovrapposta (le facce complanari sovrapposte generano linee Freestyle spurie)
                bars = ((min(cx, cx - sx * arm_), max(cx, cx - sx * arm_), min(cz, cz - sz * t), max(cz, cz - sz * t)),
                        (min(cx, cx - sx * t), max(cx, cx - sx * t), min(cz - sz * t, cz - sz * arm_), max(cz - sz * t, cz - sz * arm_)))
                for x0, x1, z0, z1 in bars:
                    poly = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
                    P(bm, poly, -0.0064, -0.0035, mat_front=0, mat_back=0, mat_side=0)
        dot = [(0.0075 * math.cos(2 * math.pi * k / 10), 0.0075 * math.sin(2 * math.pi * k / 10)) for k in range(10)]
        P(bm, dot, -0.0062, -0.0035, mat_front=2, mat_back=2, mat_side=2)
    elif shape == "speech_star":
        # fumetto avorio con bordo scuro (fumetto piu' grande dietro) e codina verso il basso a sinistra
        W_, H_ = 0.098, 0.068
        P(bm, bubble_poly(W_ + 0.012, H_ + 0.012, 0.022, tail=(-1, 0.22, 0.027, 0.0150)), -0.0010, 0.0042,
          mat_front=0, mat_back=0, mat_side=0)
        P(bm, bubble_poly(W_, H_, 0.017, tail=(-1, 0.22, 0.021, 0.0105)), -0.0042, -0.0005, mat_front=1, mat_back=1, mat_side=1)
        P(bm, props.star_poly(0.0215, 0.0092, cx=0.002, cz=0.001), -0.0068, -0.0036, mat_front=3, mat_back=3, mat_side=3)
    elif shape == "sunrise":
        R0 = 0.047
        disc = [(R0 * math.cos(2 * math.pi * k / 24), R0 * math.sin(2 * math.pi * k / 24)) for k in range(24)]
        P(bm, disc, -0.0040, 0.0042, mat_front=0, mat_back=0, mat_side=0)
        rim = [((R0 - 0.0055) * math.cos(2 * math.pi * k / 24), (R0 - 0.0055) * math.sin(2 * math.pi * k / 24)) for k in range(24)]
        zh = -0.010
        # sole: mezzo disco sopra l'orizzonte
        rs = 0.0175
        sun = [(rs * math.cos(math.pi * k / 10), zh + 0.0035 + rs * math.sin(math.pi * k / 10)) for k in range(11)]
        P(bm, sun, -0.0066, -0.0036, mat_front=3, mat_back=3, mat_side=3)
        # raggi: cinque trapezi sottili a ventaglio
        for k in range(5):
            a = math.radians(20 + 35 * k)
            c_, s_ = math.cos(a), math.sin(a)
            r1, r2, hw = rs + 0.0055, rs + 0.0145, 0.0026
            px, pz = -s_, c_
            ray = [(c_ * r1 + px * hw, zh + 0.0035 + s_ * r1 + pz * hw), (c_ * r1 - px * hw, zh + 0.0035 + s_ * r1 - pz * hw),
                   (c_ * r2 - px * hw * 0.55, zh + 0.0035 + s_ * r2 - pz * hw * 0.55), (c_ * r2 + px * hw * 0.55, zh + 0.0035 + s_ * r2 + pz * hw * 0.55)]
            P(bm, ray, -0.0062, -0.0036, mat_front=3, mat_back=3, mat_side=3)
        # orizzonte (barra crema da bordo a bordo del medaglione) + due righe di riflesso piu' corte
        for (hw, z0, z1) in ((0.0395, zh - 0.0016, zh + 0.0030), (0.022, zh - 0.0105, zh - 0.0070), (0.012, zh - 0.0185, zh - 0.0150)):
            P(bm, [(-hw, z0), (hw, z0), (hw, z1), (-hw, z1)], -0.0064, -0.0036, mat_front=1, mat_back=1, mat_side=1)
        _ = rim
    elif shape == "drawer_spark":
        R0 = 0.047
        disc = [(R0 * math.cos(2 * math.pi * k / 24), R0 * math.sin(2 * math.pi * k / 24)) for k in range(24)]
        P(bm, disc, -0.0040, 0.0042, mat_front=0, mat_back=0, mat_side=0)
        # cassetto visto di fronte: frontale crema, maniglia ad arco (barra) e cartellino scuro
        fr = props.rounded_rect(0.054, 0.036, 0.0045, n=2, cz=-0.008)
        P(bm, fr, -0.0062, -0.0036, mat_front=1, mat_back=1, mat_side=1)
        P(bm, props.rounded_rect(0.024, 0.0055, 0.0020, n=1, cz=-0.016), -0.0086, -0.0060, mat_front=2, mat_back=2, mat_side=2)
        P(bm, props.rounded_rect(0.018, 0.009, 0.0010, n=1, cz=-0.001), -0.0074, -0.0060, mat_front=0, mat_back=0, mat_side=0)
        # scintilla a quattro punte che esce dal cassetto (in alto a destra)
        sp4 = []
        for k in range(8):
            a = math.radians(90 + 45 * k)
            r = 0.0165 if k % 2 == 0 else 0.0050
            sp4.append((0.018 + r * math.cos(a), 0.018 + r * math.sin(a)))
        P(bm, sp4, -0.0068, -0.0036, mat_front=3, mat_back=3, mat_side=3)
    for v in bm.verts:
        v.co = Mx @ v.co
    mats = [M_(ctx, "suit_dark"), M_(ctx, "cream"), M_(ctx, "suit")]
    if shape != "viewfinder":
        mats.append(ctx["mat"]("emblem_accent", h.get("emblem_accent", h["main"]), TINT["main"], lit=1.05))
    ob = geo.make_object("emblem", bm, ctx["coll"], mats, smooth=False)
    torso_weights(ob)
    ctx["outline_skip"].add("emblem")
    return ob


# ===================================================================================================== GAMBE
def bottom_hero_legs(ctx, cfg):
    m_suit, m_dark, m_glow = M_(ctx, "suit"), M_(ctx, "suit_dark"), M_(ctx, "glow")
    coll = ctx["coll"]
    parts = []
    h = H(cfg)
    bulk = h.get("bulk", 1.0)
    bm = bmesh.new()
    zs = (0.272, 0.305, 0.340, 0.362)
    rad = [(0.150 * bulk, 0.118 * bulk), (0.154 * bulk, 0.121 * bulk), (0.146 * bulk, 0.118 * bulk), (0.134, 0.111)]
    geo.tube(bm, [Vector((0, 0, z)) for z in zs], rad, seg=16, caps=("none", "flat"), up=XUP)
    pel = geo.make_object("suit_pelvis", bm, coll, [m_suit])
    for g in ("hips", "L_leg_upper", "R_leg_upper"):
        pel.vertex_groups.new(name=g)
    for v in pel.data.vertices:
        x, z = v.co.x, v.co.z
        wl = min(1.0, rig._sstep(0.345, 0.295, z) * rig._sstep(0.015, 0.075, abs(x)))
        pel.vertex_groups["hips"].add([v.index], 1 - wl, "REPLACE")
        pel.vertex_groups["L_leg_upper" if x > 0 else "R_leg_upper"].add([v.index], wl, "REPLACE")
    parts.append(pel)
    for side in "LR":
        s = 1 if side == "L" else -1
        x = LM["leg_x"] * s
        xo = x + s * 0.006
        zs = (0.395, 0.345, 0.295, 0.250, 0.218, 0.188, 0.150)
        rr = [0.074, 0.073, 0.069, 0.062, 0.060, 0.057, 0.054]
        rr = [r_ * (1 + (bulk - 1) * (1.0 if i < 3 else 0.5)) for i, r_ in enumerate(rr)]
        bm = bmesh.new()
        geo.tube(bm, [Vector((xo, 0, z)) for z in zs], rr, seg=12, caps=("none", "none"))
        for f in bm.faces:
            c = f.calc_center_median()
            if 0.196 < c.z < 0.262 and c.y < -0.020:
                f.material_index = 1  # ginocchiera
        lp = [Vector((xo + s * (r * bulk + 0.0012), 0.0, z)) for z, r in ((0.360, 0.0735), (0.330, 0.0720), (0.300, 0.0695), (0.272, 0.0660))]
        if h.get("leg_lines", True):
            geo.tube(bm, lp, [(0.0042, 0.0030)] * 4, seg=4, caps=("round", "round"), up=Vector((s, 0, 0)), mat=2)
        leg = geo.make_object(f"{side}_suit_leg", bm, coll, [m_suit, m_dark, m_glow])
        rig.chain_weights(leg, [(x, 0, 0.46), (x, 0, LM["hip_z"]), (x, 0, LM["knee_z"]), (x, 0, 0.075)],
                          ["hips", f"{side}_leg_upper", f"{side}_leg_lower"], h=[0.25, 0.2])
        parts.append(leg)
    return parts


def shoes_hero_boot(ctx, cfg):
    h = H(cfg)
    bt = h.get("boot", {})   # materiali degli stivali (chiavi di M_): gambale, suola, puntale e fascia
    m_up = M_(ctx, bt.get("upper", "suit_dark"))
    m_sole = M_(ctx, bt.get("sole", "cream"))
    m_acc = M_(ctx, bt.get("accent", "suit"))
    out = []
    for side in "LR":
        s = 1 if side == "L" else -1
        x = LM["leg_x"] * s
        bm = bmesh.new()
        cen = Vector((x * 1.04, -0.040, 0.034))

        def deform(d, pos):
            if pos.z < -0.034:
                pos.z = -0.034 - (-0.034 - pos.z) * 0.15
            front = max(0.0, -d.y)
            pos.x *= 1 + 0.10 * front
            if d.y > 0:
                pos.x *= 1 - 0.12 * d.y
            return pos
        geo.cubesphere(bm, cen, (0.066, 0.120, 0.061), res=4, deform=deform)
        for f in bm.faces:
            c = f.calc_center_median()
            if c.z < 0.014:
                f.material_index = 1
            elif c.y < -0.122 and c.z > 0.014:
                f.material_index = 2  # puntale nel colore agente
        for v in bm.verts:
            if v.co.z < 0.010:
                v.co.x = x * 1.04 + (v.co.x - x * 1.04) * 1.05
                v.co.y = cen.y + (v.co.y - cen.y) * 1.03
        foot = bmesh.new()
        tmp = bpy.data.meshes.new("t")
        bm.to_mesh(tmp)
        bm.free()
        # gambale: tubo fino a meta' polpaccio con fascia nel colore agente
        bm = bmesh.new()
        zs = [0.050, 0.090, 0.135, 0.172, 0.190]
        geo.tube(bm, [Vector((x, 0.004, z)) for z in zs], [0.054, 0.056, 0.060, 0.063, 0.065], seg=12, caps=("flat", "flat"))
        band = [Vector((x + 0.066 * math.cos(2 * math.pi * k / 14), 0.004 + 0.066 * math.sin(2 * math.pi * k / 14), 0.181)) for k in range(14)]
        geo.tube(bm, band, [(0.0085, 0.0045)] * 14, seg=4, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=2)
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        ob = geo.make_object(f"{side}_boot", bm, ctx["coll"], [m_up, m_sole, m_acc])
        # pesi: piede rigido, gambale sulla catena polpaccio -> piede
        ob.vertex_groups.new(name=f"{side}_leg_lower")
        ob.vertex_groups.new(name=f"{side}_foot")
        for v in ob.data.vertices:
            w = rig._sstep(0.095, 0.060, v.co.z)
            if v.co.y < -0.06:
                w = 1.0
            ob.vertex_groups[f"{side}_foot"].add([v.index], max(0.0, min(1.0, w)), "REPLACE")
            ob.vertex_groups[f"{side}_leg_lower"].add([v.index], max(0.0, 1 - w), "REPLACE")
        out.append(ob)
    return out


# ===================================================================================================== CINTURA
def extra_utility_belt(ctx, cfg, ex):
    m_dark, m_trim, m_glow, m_suit = M_(ctx, "suit_dark"), M_(ctx, "suit_dark2"), M_(ctx, "glow"), M_(ctx, "suit")
    bm = bmesh.new()
    collar_ring(bm, 0.374, 0.157, 0.130, (0.017, 0.0085), 0, n=20, front_drop=0.0, seg=4)
    proj = projector([o for o in bpy.data.objects if o.name in ("suit_torso", "suit_pelvis")])
    # fibbia: placca arrotondata con obiettivo luminoso (motivo "lente", legato al ruolo creativo)
    p, nrm = proj(0.0, 0.374, 0.0)
    nrm = Vector((nrm.x, nrm.y, 0)).normalized()
    q = Vector((0, -1, 0)).rotation_difference(nrm)
    Mx = Matrix.Translation(p + nrm * 0.010) @ q.to_matrix().to_4x4()
    b2 = bmesh.new()
    props.outline_poly_prism(b2, props.rounded_rect(0.050, 0.040, 0.010, n=3), -0.007, 0.004, mat_front=1, mat_back=1, mat_side=1)
    lens = [(0.0115 * math.cos(2 * math.pi * k / 12), 0.0115 * math.sin(2 * math.pi * k / 12)) for k in range(12)]
    props.outline_poly_prism(b2, lens, -0.0095, -0.0060, mat_front=2, mat_back=2, mat_side=1)
    for v in b2.verts:
        v.co = Mx @ v.co
    tmp = bpy.data.meshes.new("t")
    b2.to_mesh(tmp)
    b2.free()
    bm.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)
    # tasche sui fianchi (davanti-lato) e capsule ai lati: niente sul retro (mantello)
    for s in (1, -1):
        for ang, kind in ((40, "pouch"), (66, "capsule")):
            a = math.radians(-90 + s * ang)  # -90 = davanti
            c = Vector((0.157 * math.cos(a), 0.130 * math.sin(a), 0.372))
            nrm2 = Vector((math.cos(a) / 0.157, math.sin(a) / 0.130, 0)).normalized()
            tang = Vector((-nrm2.y, nrm2.x, 0))
            b3 = bmesh.new()
            if kind == "pouch":
                geo.cubesphere(b3, (0, 0, 0), (0.015, 0.010, 0.017), res=2, mat=1)
                for v in b3.verts:
                    v.co = c + nrm2 * (0.014 + v.co.y) + tang * v.co.x + Vector((0, 0, v.co.z - 0.004))
            else:
                geo.tube(b3, [Vector((0, 0, -0.016)), Vector((0, 0, 0.010))], [0.0075, 0.0075], seg=6, caps=("round", "flat"), mat=1)
                geo.tube(b3, [Vector((0, 0, 0.010)), Vector((0, 0, 0.017))], [0.0058, 0.0050], seg=6, caps=("flat", "round"), mat=2)
                for v in b3.verts:
                    v.co = c + nrm2 * (0.016 + v.co.y) + tang * v.co.x + Vector((0, 0, v.co.z))
            tmp = bpy.data.meshes.new("t")
            b3.to_mesh(tmp)
            b3.free()
            bm.from_mesh(tmp)
            bpy.data.meshes.remove(tmp)
    ob = geo.make_object("belt", bm, ctx["coll"], [m_dark, m_trim, m_glow])
    ctx["outline_special"]["belt"] = 0.0035
    for g in ("hips", "spine_01"):
        ob.vertex_groups.new(name=g)
    rig.assign_all(ob, "hips")
    return [ob]


# ===================================================================================================== POLSINI
EMIT_K = 0.058   # distanza del proiettore dal polso lungo l'avambraccio
EMIT_R = 0.056   # distanza dall'asse dell'avambraccio (sopra il polsino)


def emitter_rest(side="L"):
    S, E, W, T, d = arm_points(side)
    s = 1 if side == "L" else -1
    n_out = Vector((math.cos(math.radians(32)) * s, 0, math.sin(math.radians(32))))
    return W - d * EMIT_K + n_out * EMIT_R, n_out, d


def extra_gauntlets(ctx, cfg, ex):
    m_dark, m_trim, m_glow = M_(ctx, "suit_dark"), M_(ctx, "suit_dark2"), M_(ctx, "glow")
    out = []
    for side in "LR":
        S, E, W, T, d = arm_points(side)
        s = 1 if side == "L" else -1
        bm = bmesh.new()
        pts = [W - d * 0.072, W - d * 0.040, W - d * 0.008, W + d * 0.006]
        geo.tube(bm, pts, [(0.045, 0.044), (0.046, 0.045), (0.048, 0.047), (0.049, 0.048)], seg=10, caps=("none", "none"),
                 up=Vector((0, 1, 0)))
        # bordi arrotolati (niente lembi aperti) e anello luminoso in cima
        for k_, r_, m_ in ((-0.072, (0.0060, 0.0060), 1), (0.006, (0.0055, 0.0055), 1)):
            c = W + d * k_
            rr = 0.045 if k_ < 0 else 0.049
            ring = []
            for k in range(14):
                a = 2 * math.pi * k / 14
                u = Vector((0, 1, 0)).cross(d).normalized()
                v = d.cross(u).normalized()
                ring.append(c + (u * math.cos(a) + v * math.sin(a)) * rr)
            geo.tube(bm, ring, [r_] * 14, seg=4, caps=("none", "none"), closed=True, up=d, mat=m_)
        c = W - d * 0.058
        u = Vector((0, 1, 0)).cross(d).normalized()
        v = d.cross(u).normalized()
        ring = [c + (u * math.cos(2 * math.pi * k / 14) + v * math.sin(2 * math.pi * k / 14)) * 0.0462 for k in range(14)]
        geo.tube(bm, ring, [(0.0030, 0.0030)] * 14, seg=4, caps=("none", "none"), closed=True, up=d, mat=2)
        if side == "L" and cfg.get("prop", {}).get("type") == "holo_wrist":
            # proiettore olografico sul dorso del polsino sinistro: scatolina + lente luminosa
            ep, n_out, dd = emitter_rest("L")
            side_v = dd.cross(n_out).normalized()
            b2 = bmesh.new()
            geo.cubesphere(b2, (0, 0, 0), (0.014, 0.021, 0.008), res=2, mat=1)
            lens = geo.tube(b2, [Vector((0, 0, 0.004)), Vector((0, 0, 0.0095))], [0.0085, 0.0075], seg=10, caps=("none", "flat"), mat=2)
            R = Matrix((side_v, dd, n_out)).transposed()
            for vv in b2.verts:
                vv.co = ep - n_out * 0.0165 + R @ vv.co
            tmp = bpy.data.meshes.new("t")
            b2.to_mesh(tmp)
            b2.free()
            bm.from_mesh(tmp)
            bpy.data.meshes.remove(tmp)
        ob = geo.make_object(f"{side}_cuff", bm, ctx["coll"], [m_dark, m_trim, m_glow])
        ctx["outline_special"][f"{side}_cuff"] = 0.0035
        rig.chain_weights(ob, [E, W - d * 0.02, W + d * 0.04], [f"{side}_arm_lower", f"{side}_hand"], h=0.25)
        out.append(ob)
    return out


# ===================================================================================================== MANTELLO
CAPE_BONES = [("cape_01", "spine_02", (0, 0.128, 0.588), (0, 0.142, 0.490)),
              ("cape_02", "cape_01", (0, 0.142, 0.490), (0, 0.166, 0.385)),
              ("cape_03", "cape_02", (0, 0.166, 0.385), (0, 0.196, 0.262))]


def cape_bones(cfg, ex):
    return CAPE_BONES


def extra_cape_asym(ctx, cfg, ex):
    """Mantello corto asimmetrico: orlo diagonale (lungo a sinistra del personaggio, corto a destra), pieghe
    verticali che si aprono verso il basso, esterno avorio e interno nel colore agente. Guscio chiuso a spessore
    costante (niente bordi aperti: contorni e Freestyle puliti). Sta sempre staccato dalla schiena."""
    m_out = M_(ctx, "cream")
    m_in = M_(ctx, "suit")
    nu, nv = 14, 8
    z_top = 0.594
    hem_r, hem_l = ex.get("hem_right", 0.405), ex.get("hem_left", 0.215)

    def P(u, v):
        # u: 0 = lato destro del personaggio (x<0), 1 = sinistro; v: 0 = attacco, 1 = orlo
        a0 = math.radians(148 + 14 * v)
        a1 = math.radians(32 - 14 * v)
        a = a0 + (a1 - a0) * u
        rx = 0.146 + 0.125 * v ** 1.15
        ry = 0.132 + 0.088 * v ** 1.15
        hem = hem_r + (hem_l - hem_r) * (u ** 1.15)
        z = z_top - (z_top - hem) * v
        # pieghe verticali (crescono verso il basso) e leggera onda dell'orlo
        fold = math.sin(u * math.pi * 5.0 + 0.6) * 0.016 * v ** 1.2
        r_ = 1.0 + fold / 0.16
        p = Vector((rx * r_ * math.cos(a), ry * r_ * math.sin(a), z + 0.006 * math.sin(u * math.pi * 5.0) * v ** 2))
        return p
    th = 0.0032
    bm = bmesh.new()
    grid_o, grid_i = [], []
    for j in range(nv + 1):
        ro, ri = [], []
        for i in range(nu + 1):
            u, v = i / nu, j / nv
            p = P(u, v)
            du = P(min(1, u + 1e-3), v) - P(max(0, u - 1e-3), v)
            dv = P(u, min(1, v + 1e-3)) - P(u, max(0, v - 1e-3))
            n = du.cross(dv).normalized()
            if n.dot(Vector((p.x, p.y, 0))) < 0:
                n = -n
            ro.append(bm.verts.new(p + n * th))
            ri.append(bm.verts.new(p - n * th))
        grid_o.append(ro)
        grid_i.append(ri)

    def quad(vs, mat, outward):
        f = bm.faces.new(vs)
        f.normal_update()
        c = f.calc_center_median()
        if f.normal.dot(outward(c)) < 0:
            f.normal_flip()
        f.material_index = mat
    radial = lambda c: Vector((c.x, c.y, 0))
    for j in range(nv):
        for i in range(nu):
            quad([grid_o[j][i], grid_o[j][i + 1], grid_o[j + 1][i + 1], grid_o[j + 1][i]], 0, radial)
            quad([grid_i[j][i], grid_i[j][i + 1], grid_i[j + 1][i + 1], grid_i[j + 1][i]], 1, lambda c: -radial(c))
    # bordi (attacco, orlo, lati): chiudono il guscio
    for j in range(nv):
        for i, sgn in ((0, -1), (nu, 1)):
            mid = (grid_o[j][i].co + grid_i[j + 1][i].co) / 2
            tang = (P(min(1, i / nu + 1e-3), j / nv) - P(max(0, i / nu - 1e-3), j / nv)).normalized() * sgn
            quad([grid_o[j][i], grid_o[j + 1][i], grid_i[j + 1][i], grid_i[j][i]], 0, lambda c, t=tang: t)
    for i in range(nu):
        for j, sgn in ((0, 1), (nv, -1)):
            quad([grid_o[j][i], grid_o[j][i + 1], grid_i[j][i + 1], grid_i[j][i]], 0, lambda c, s_=sgn: Vector((0, 0, s_)))
    # fermagli dell'attacco: due bottoni a lente sulle scapole (antracite + punto luminoso)
    ob = geo.make_object("cape", bm, ctx["coll"], [m_out, m_in])
    ctx["outline_special"]["cape"] = 0.0045
    ob.vertex_groups.new(name="spine_02")
    rig.chain_weights(ob, [(0, 0.13, 0.640), CAPE_BONES[0][2], CAPE_BONES[1][2], CAPE_BONES[2][2], (0, 0.22, 0.17)],
                      ["spine_02", "cape_01", "cape_02", "cape_03"], h=[0.45, 0.4, 0.4])
    return [ob]


# ===================================================================================================== SCIARPA (Nilo)
SCARF_KNOT = Vector((0.074, 0.110, 0.598))
SCARF_BONES = [("scarf_01", "spine_02", (0.082, 0.124, 0.590), (0.110, 0.192, 0.506)),
               ("scarf_02", "scarf_01", (0.110, 0.192, 0.506), (0.132, 0.244, 0.404)),
               ("scarf_03", "scarf_02", (0.132, 0.244, 0.404), (0.152, 0.282, 0.290))]


def scarf_bones(cfg, ex):
    return SCARF_BONES


def _bez(pts, n):
    """Catmull-Rom uniforme per una polilinea guida -> n+1 punti."""
    P_ = [Vector(p) for p in pts]
    P_ = [P_[0] * 2 - P_[1]] + P_ + [P_[-1] * 2 - P_[-2]]
    out = []
    segs = len(pts) - 1
    for i in range(n + 1):
        u = i / n * segs
        k = min(int(u), segs - 1)
        t = u - k
        p0, p1, p2, p3 = P_[k], P_[k + 1], P_[k + 2], P_[k + 3]
        out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    return out


def _ribbon(bm, pts, w0, w1, th, mat, stripes=(), stripe_mat=1, up=Vector((1, 0, 0)), fringe=None, fringe_mat=0):
    """Nastro di stoffa (sezione lenticolare chiusa) lungo pts; strisce = intervalli (0-1) di segmenti con altro
    materiale; frange alla fine."""
    n = len(pts)
    rad = [((w0 + (w1 - w0) * i / (n - 1)) / 2, th / 2) for i in range(n)]
    f0 = len(bm.faces)
    seg = 6
    geo.tube(bm, pts, rad, seg=seg, caps=("round", "flat"), up=up, mat=mat)
    bm.faces.ensure_lookup_table()
    for fi in range(f0, f0 + (n - 1) * seg):
        k = (fi - f0) // seg
        u = (k + 0.5) / (n - 1)
        if any(a <= u <= b for a, b in stripes):
            bm.faces[fi].material_index = stripe_mat
    if fringe:
        e = pts[-1]
        T = (pts[-1] - pts[-2]).normalized()
        W = (up - T * up.dot(T)).normalized()
        for fx in (-0.66, -0.22, 0.22, 0.66):
            q = e + W * (fx * w1 / 2) - T * 0.002
            geo.tube(bm, [q, q + T * fringe], [0.0042, 0.0026], seg=4, caps=("flat", "round"), mat=fringe_mat)


def extra_scarf_long(ctx, cfg, ex):
    """Sciarpa lunga avorio (NIENTE mantello): giro attorno al collo, nodo sul lato sinistro della nuca e due code
    che scendono dietro la spalla sinistra; la lunga svolazza (ossa `scarf_01..03` orientate a gravita' e vento
    nelle clip), la corta la segue a meta'. Due righe nel colore agente vicino alle frange."""
    m = M_(ctx, "cream")
    m2 = M_(ctx, "suit")
    bm = bmesh.new()
    n = 15
    ring = []
    for k in range(n):
        a = 2 * math.pi * k / n
        ring.append(Vector((0.112 * math.cos(a), 0.104 * math.sin(a) + 0.008, 0.606 - 0.016 * max(0, -math.sin(a)) + 0.005 * math.cos(a))))
    geo.tube(bm, ring, [(0.034, 0.030)] * n, seg=7, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)))
    geo.cubesphere(bm, SCARF_KNOT, (0.030, 0.026, 0.030), res=2)
    ring_ob = geo.make_object("scarf", bm, ctx["coll"], [m, m2])
    ctx["outline_special"]["scarf"] = 0.0040
    for g in ("spine_02", "neck"):
        ring_ob.vertex_groups.new(name=g)
    for v in ring_ob.data.vertices:
        wn = rig._sstep(0.60, 0.64, v.co.z) * 0.5 if (v.co - SCARF_KNOT).length > 0.034 else 0.0
        ring_ob.vertex_groups["spine_02"].add([v.index], 1 - wn, "REPLACE")
        ring_ob.vertex_groups["neck"].add([v.index], wn, "REPLACE")
    bm = bmesh.new()
    # coda lunga: dal nodo lungo la catena delle ossa
    guide = [SCARF_KNOT + Vector((0.004, 0.010, -0.004))] + [Vector(b[3]) for b in SCARF_BONES]
    guide[1] = (Vector(SCARF_BONES[0][2]) + Vector(SCARF_BONES[0][3])) / 2 + Vector((0, 0.006, 0))
    long_pts = _bez([guide[0], Vector(SCARF_BONES[0][3]), Vector(SCARF_BONES[1][3]), Vector(SCARF_BONES[2][3])], 11)
    _ribbon(bm, long_pts, 0.070, 0.062, 0.013, 0, stripes=((0.80, 0.86), (0.90, 0.95)), stripe_mat=1, fringe=0.020)
    # coda corta, un po' piu' in fuori e meno lunga
    short_pts = _bez([SCARF_KNOT + Vector((0.012, 0.004, -0.010)), Vector((0.124, 0.168, 0.528)), Vector((0.150, 0.212, 0.440))], 7)
    _ribbon(bm, short_pts, 0.060, 0.054, 0.012, 0, stripes=((0.72, 0.82),), stripe_mat=1, up=Vector((0.6, -0.2, 0.4)).normalized(),
            fringe=0.016)
    ob = geo.make_object("scarf_tail", bm, ctx["coll"], [m, m2])
    ctx["outline_special"]["scarf_tail"] = 0.0040
    # pesi: code lungo la catena (la corta si ferma a scarf_02); la radice dentro il nodo resta sul busto
    for g in ("spine_02", "scarf_01", "scarf_02", "scarf_03"):
        ob.vertex_groups.new(name=g)
    chain = [Vector((0.06, 0.07, 0.62)), Vector(SCARF_BONES[0][2]), Vector(SCARF_BONES[1][2]), Vector(SCARF_BONES[2][2]),
             Vector(SCARF_BONES[2][3]) + Vector((0.01, 0.02, -0.06))]
    names = ["spine_02", "scarf_01", "scarf_02", "scarf_03"]
    tmp = bpy.data.objects.new("tmpw", ob.data.copy())
    rig.chain_weights(tmp, chain, names, h=[0.35, 0.4, 0.4])
    for v in ob.data.vertices:
        co = v.co
        ws = {}
        if (co - SCARF_KNOT).length < 0.030:
            ws = {"spine_02": 1.0}
        else:
            for g in tmp.data.vertices[v.index].groups:
                ws[tmp.vertex_groups[g.group].name] = g.weight
        for k_, w_ in ws.items():
            ob.vertex_groups[k_].add([v.index], w_, "REPLACE")
    me = tmp.data
    bpy.data.objects.remove(tmp)
    bpy.data.meshes.remove(me)
    return [ring_ob, ob]


# ===================================================================================================== MANTELLINA (Mira)
CAPELET_BONES = [("capelet_01", "spine_02", (0, 0.140, 0.592), (0, 0.160, 0.498)),
                 ("capelet_02", "capelet_01", (0, 0.160, 0.498), (0, 0.184, 0.400))]


def capelet_bones(cfg, ex):
    return CAPELET_BONES


def extra_rain_capelet(ctx, cfg, ex):
    """Mantellina corta da pioggia con cappuccio abbassato: un telo stretto al centro della schiena (le trecce
    scendono ai suoi lati), orlo arrotondato, esterno nel colore d'accento e fodera nel colore agente (chiavi di M_
    in `outside` / `lining`); cappuccio morbido sulla nuca con l'interno foderato. Guscio chiuso a spessore costante. Ossa `capelet_01..02`."""
    m_out = M_(ctx, ex.get("outside", "suit_dark"))
    m_in = M_(ctx, ex.get("lining", "suit"))
    nu, nv = 10, 6
    z_top = 0.598

    def P(u, v):
        a0 = math.radians(118 + 6 * v)
        a1 = math.radians(62 - 6 * v)
        a = a0 + (a1 - a0) * u
        rx = 0.150 + 0.070 * v ** 1.1
        ry = 0.136 + 0.075 * v ** 1.1
        hem = 0.405 + 0.050 * (2 * u - 1) ** 2
        z = z_top - (z_top - hem) * v
        fold = math.sin(u * math.pi * 4.0 + 0.5) * 0.010 * v ** 1.3
        r_ = 1.0 + fold / 0.16
        return Vector((rx * r_ * math.cos(a), ry * r_ * math.sin(a), z))
    th = 0.0034
    bm = bmesh.new()
    go, gi = [], []
    for j in range(nv + 1):
        ro, ri = [], []
        for i in range(nu + 1):
            u, v = i / nu, j / nv
            p = P(u, v)
            du = P(min(1, u + 1e-3), v) - P(max(0, u - 1e-3), v)
            dv = P(u, min(1, v + 1e-3)) - P(u, max(0, v - 1e-3))
            n = du.cross(dv).normalized()
            if n.dot(Vector((p.x, p.y, 0))) < 0:
                n = -n
            ro.append(bm.verts.new(p + n * th))
            ri.append(bm.verts.new(p - n * th))
        go.append(ro)
        gi.append(ri)

    def quad(vs, mat, outward):
        f = bm.faces.new(vs)
        f.normal_update()
        if f.normal.dot(outward(f.calc_center_median())) < 0:
            f.normal_flip()
        f.material_index = mat
    radial = lambda c: Vector((c.x, c.y, 0))
    for j in range(nv):
        for i in range(nu):
            quad([go[j][i], go[j][i + 1], go[j + 1][i + 1], go[j + 1][i]], 0, radial)
            quad([gi[j][i], gi[j][i + 1], gi[j + 1][i + 1], gi[j + 1][i]], 1, lambda c: -radial(c))
    for j in range(nv):
        for i, sgn in ((0, -1), (nu, 1)):
            tang = (P(min(1, i / nu + 1e-3), j / nv) - P(max(0, i / nu - 1e-3), j / nv)).normalized() * sgn
            quad([go[j][i], go[j + 1][i], gi[j + 1][i], gi[j][i]], 1, lambda c, t=tang: t)
    for i in range(nu):
        for j, sgn in ((0, 1), (nv, -1)):
            quad([go[j][i], go[j][i + 1], gi[j][i + 1], gi[j][i]], 1, lambda c, s_=sgn: Vector((0, 0, s_)))
    # cappuccio abbassato: guscio morbido sulla nuca, apertura (fodera) verso l'alto
    hc = Vector((0, 0.162, 0.562))

    def hood_def(d, pos):
        if d.z > 0.35:   # bordo dell'apertura un po' schiacciato
            pos.z *= 0.75
        return pos
    vs = geo.cubesphere(bm, hc, (0.074, 0.034, 0.044), res=3, deform=hood_def)
    vset = set(vs)
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            c = f.calc_center_median() - hc
            f.material_index = 1 if (c.z > 0.022 and c.y < 0.022) else 0
    ob = geo.make_object("capelet", bm, ctx["coll"], [m_out, m_in])
    ctx["outline_special"]["capelet"] = 0.0040
    rig.chain_weights(ob, [(0, 0.13, 0.650), CAPELET_BONES[0][2], CAPELET_BONES[1][2], (0, 0.20, 0.33)],
                      ["spine_02", "capelet_01", "capelet_02"], h=[0.45, 0.4])
    # il cappuccio segue il busto (non svolazza)
    for v in ob.data.vertices:
        if (v.co - hc).length < 0.085 and v.co.z > 0.50 and v.co.y > 0.12:
            k = rig._sstep(0.085, 0.055, (v.co - hc).length)
            gs = {ob.vertex_groups[g.group].name: g.weight for g in v.groups}
            for name, w in gs.items():
                ob.vertex_groups[name].add([v.index], w * (1 - k), "REPLACE")
            ob.vertex_groups["spine_02"].add([v.index], gs.get("spine_02", 0.0) * (1 - k) + k, "REPLACE")
    return [ob]


# ===================================================================================================== BERRETTO + OCCHIALI (Orso)
BEANIE_K = 1.22
BEANIE_CUFF = 0.004     # il risvolto sporge appena dal berretto (aderente, non una tesa)


def beanie_cut(dx, dy):
    """Quota normalizzata (sul guscio) del bordo del berretto: alta sulla fronte, piu' bassa dietro."""
    if dy < 0:
        return 0.40 + 0.10 * min(1, -dy)
    return 0.40 - 0.34 * min(1, dy) ** 1.2


def beanie_edge(ang, k, lift=0.0):
    """Punto sul bordo del berretto all'azimut `ang` (radianti, 0 = davanti, + verso la sinistra del personaggio)."""
    from build_base import HEAD_R as R_
    cc = shell_center()
    dx, dy = math.sin(ang), -math.cos(ang)
    c = beanie_cut(dx, dy) + lift
    sc = math.sqrt(max(1e-6, 1 - c * c))
    return cc + Vector((dx * sc * R_[0] * k, dy * sc * R_[1] * k, c * R_[2] * k))


def headwear_beanie_lamp(ctx, cfg, hw):
    """Berretto di lana morbido ("slouch" che ricade dietro) con risvolto a coste aderente e una piccola luce sul
    davanti (lampadina calda). Niente tesa e niente pompon: non deve leggersi come un caschetto."""
    from build_base import HEAD_R as R_
    mat = ctx["mat"]
    m_knit = mat("beanie", hw.get("color", "#D99A3D"), TINT["light"], lit=1.05)
    m_cuff = mat("beanie_cuff", hw.get("cuff", shade(hw.get("color", "#D99A3D"), 0.80)), TINT["light"], lit=1.05)
    m_lamp = M_(ctx, "suit_dark")
    m_light = ctx["flat"]("lamp_light", hw.get("light", "#FFE6A6"))
    m_light["glow"] = True
    # cupola: superficie di rivoluzione dal pompon al bordo (il bordo segue esattamente la linea del taglio: niente
    # denti scoperti come succederebbe ritagliando una sfera)
    bm = bmesh.new()
    cc = shell_center()
    na, nr = 28, 8
    kx, ky, kz = R_[0] * BEANIE_K, R_[1] * BEANIE_K, R_[2] * BEANIE_K
    top_v = bm.verts.new(cc + Vector((0, 0, kz)))
    rows = []
    for j in range(1, nr + 1):
        row = []
        for i in range(na):
            a = 2 * math.pi * i / na
            dx, dy = math.sin(a), -math.cos(a)
            zc = beanie_cut(dx, dy)
            z = 1.0 - (1.0 - zc) * (j / nr) ** 0.85
            hr = math.sqrt(max(0.0, 1 - z * z))
            row.append(bm.verts.new(cc + Vector((dx * hr * kx, dy * hr * ky, z * kz))))
        rows.append(row)
    # coste verticali della maglia: colonne alternate in due toni
    for i in range(na):
        f = bm.faces.new([top_v, rows[0][(i + 1) % na], rows[0][i]])
        f.material_index = 4 if i % 2 else 0
    for j in range(nr - 1):
        for i in range(na):
            i2 = (i + 1) % na
            f = bm.faces.new([rows[j][i], rows[j][i2], rows[j + 1][i2], rows[j + 1][i]])
            f.material_index = 4 if i % 2 else 0
    bm.normal_update()
    for f in bm.faces:
        if f.normal.dot(f.calc_center_median() - cc) < 0:
            f.normal_flip()
    n_dome = len(bm.verts)
    # lana morbida: cupola un po' piu' alta e "slouch" che ricade all'indietro (solo dietro: la lampadina resta ferma)
    def bdeform(co):
        co = co.copy()
        dz = (co.z - cc.z) / kz
        if dz > 0:
            back = max(0.0, (co.y - cc.y) / ky + 0.25)
            co.z = cc.z + dz * kz * 1.16
            co.y += 0.060 * (dz ** 2) * back
        return co
    for v in bm.verts:
        v.co = bdeform(v.co)
    # risvolto a coste: anello aderente con le coste alternate (due toni)
    n = 36
    ring = [beanie_edge(2 * math.pi * i / n, BEANIE_K + BEANIE_CUFF, lift=0.012) for i in range(n)]
    f0 = len(bm.faces)
    geo.tube(bm, ring, [(0.021, 0.010)] * n, seg=4, caps=("none", "none"), closed=True, up=Vector((0, 0, 1)), mat=1, twist=0.4)
    bm.faces.ensure_lookup_table()
    for fi in range(f0, len(bm.faces)):
        if ((fi - f0) // 4) % 2:
            bm.faces[fi].material_index = 0
    # lampadina: guscio scuro e lente luminosa sul davanti, sopra il risvolto
    lp0 = styles.sp(0, 58, BEANIE_K)
    nn = styles.shell_normal(lp0)
    lp = bdeform(lp0) + nn * 0.004
    geo.tube(bm, [lp - nn * 0.008, lp + nn * 0.012], [0.019, 0.017], seg=12, caps=("none", "flat"), mat=2, twist=0.13)
    geo.tube(bm, [lp + nn * 0.012, lp + nn * 0.016], [0.0135, 0.0120], seg=12, caps=("none", "flat"), mat=3, twist=0.13)
    m_rib = mat("beanie_rib", shade(hw.get("color", "#D99A3D"), 0.88), TINT["light"], lit=1.05)
    cap = geo.make_object("beanie", bm, ctx["coll"], [m_knit, m_cuff, m_lamp, m_light, m_rib])
    for poly in cap.data.polygons:
        poly.use_smooth = True
    # normali della cupola dall'ellissoide (come i capelli): il terminatore del toon resta una curva pulita anche
    # sulle facce schiacciate lungo il bordo; il resto (risvolto, pompon, lampadina) tiene le sue normali lisce
    me = cap.data
    me.update()
    nrm = [styles.shell_normal(v.co) if v.index < n_dome else v.normal.copy() for v in me.vertices]
    me.normals_split_custom_set_from_vertices(nrm)
    rig.assign_all(cap, "head")
    ctx["outline_special"]["beanie"] = 0.0055
    return [cap]


def headwear_goggles_up(ctx, cfg, hw):
    """Occhiali tondi da laboratorio RIALZATI sul risvolto del berretto (gli occhi restano liberi): due montature
    tonde scure con lenti di vetro, ponte e cinghia che gira attorno al berretto."""
    h = H(cfg)
    m_rim = M_(ctx, "suit_dark")
    m_strap = ctx["mat"]("goggle_strap", hw.get("strap", h.get("emblem_accent", h["main"])), TINT["main"], lit=1.1)
    bm = bmesh.new()
    lens_bm = bmesh.new()
    centers = []
    for sgn in (1, -1):
        ang = math.radians(sgn * hw.get("phi", 24.0))
        c = beanie_edge(ang, BEANIE_K + BEANIE_CUFF, lift=0.012)
        # normale: radiale sul guscio, inclinata verso l'alto (occhiali alzati sulla fronte)
        nrm = styles.shell_normal(c)
        nrm = (nrm + Vector((0, 0, hw.get("tilt_up", 0.55)))).normalized()
        c = c + nrm * 0.020
        centers.append((c, nrm))
        side = Vector((0, 0, 1)).cross(nrm).normalized()
        up = nrm.cross(side).normalized()
        r = hw.get("r", 0.031)
        ring = [c + (side * math.cos(2 * math.pi * k / 14) + up * math.sin(2 * math.pi * k / 14)) * r for k in range(14)]
        geo.tube(bm, ring, [(0.0068, 0.0090)] * 14, seg=5, caps=("none", "none"), closed=True, up=nrm, mat=0)
        vs = [lens_bm.verts.new(c + nrm * 0.002 + (side * math.cos(2 * math.pi * k / 14) + up * math.sin(2 * math.pi * k / 14)) * r * 0.96)
              for k in range(14)]
        f = lens_bm.faces.new(vs)
        if f.normal.dot(nrm) < 0:
            f.normal_flip()
    (cl, nl), (cr, nr) = centers
    geo.tube(bm, [cl - (cl - cr).normalized() * 0.031, cr + (cl - cr).normalized() * 0.031], [0.0055, 0.0055], seg=6,
             caps=("flat", "flat"), mat=0)
    # cinghia: segue il risvolto dietro le montature
    n = 15
    pts = []
    a0 = math.radians(hw.get("phi", 24.0) + 16)
    for i in range(n + 1):
        a = a0 + (2 * math.pi - 2 * a0) * i / n
        pts.append(beanie_edge(a, BEANIE_K + BEANIE_CUFF + 0.075, lift=0.012))
    geo.tube(bm, pts, [(0.0040, 0.0090)] * len(pts), seg=4, caps=("flat", "flat"), up=Vector((0, 0, 1)), mat=1)
    fr = geo.make_object("goggles", bm, ctx["coll"], [m_rim, m_strap])
    rig.assign_all(fr, "head")
    ctx["outline_special"]["goggles"] = 0.0030
    _tri_lens = [f for f in lens_bm.faces]
    bmesh.ops.triangulate(lens_bm, faces=_tri_lens)
    lens_ob = geo.make_object("goggles_lens", lens_bm, ctx["face_coll"], [lens_material(ctx, h)], smooth=False)
    rig.assign_all(lens_ob, "head")
    ctx["outline_skip"].add("goggles_lens")
    return [fr, lens_ob]


# ===================================================================================================== CINTURA A TASCHE (Orso)
def extra_pocket_belt(ctx, cfg, ex):
    """Cintura marrone piena di tasche con la pattina e cartellini d'archivio che spuntano (ambra e avorio); fibbia
    tonda con il cassetto. Tutto rigido sul bacino."""
    h = H(cfg)
    mat = ctx["mat"]
    m_belt = mat("belt_leather", ex.get("color", "#5B3F2C"), TINT["dark"], lit=1.35)
    m_pock = mat("belt_pocket", ex.get("pocket", "#7A5538"), TINT["main"], lit=1.15)
    m_tag = mat("belt_tag", ex.get("tag", h.get("emblem_accent", "#E8A33A")), TINT["main"], lit=1.05)
    m_tag2 = M_(ctx, "cream")
    bulk = h.get("bulk", 1.0)
    rx, ry = 0.157 * bulk * 1.03, 0.130 * bulk * 1.03
    bm = bmesh.new()
    collar_ring(bm, 0.374, rx, ry, (0.019, 0.0090), 0, n=22, front_drop=0.0, seg=4)
    # fibbia tonda (ambra) con una tacca scura a forma di maniglia
    c = Vector((0, -ry - 0.006, 0.374))
    geo.tube(bm, [c + Vector((0, 0.004, 0)), c - Vector((0, 0.006, 0))], [0.021, 0.019], seg=14, caps=("none", "flat"),
             up=Vector((1, 0, 0)), mat=2, twist=0.11)
    geo.tube(bm, [c - Vector((0.008, 0.0072, 0)), c - Vector((-0.008, 0.0072, 0))], [(0.0035, 0.0028)] * 2, seg=6,
             caps=("round", "round"), up=Vector((0, -1, 0)), mat=0)
    tags = {-58: 2, -30: 3, 32: 2, 60: 3, 118: 2, -118: 3}
    for ang, tag_mat in tags.items():
        a = math.radians(-90 + ang)
        cpos = Vector((rx * math.cos(a), ry * math.sin(a), 0.372))
        nrm2 = Vector((math.cos(a) / rx, math.sin(a) / ry, 0)).normalized()
        tang = Vector((-nrm2.y, nrm2.x, 0))
        b3 = bmesh.new()
        geo.cubesphere(b3, (0, 0, 0), (0.018, 0.011, 0.021), res=2, mat=1)
        # pattina
        geo.cubesphere(b3, (0, 0.0035, 0.016), (0.0195, 0.0060, 0.0075), res=2, mat=0)
        # cartellino che spunta dalla tasca (piatto, sotto la pattina)
        tg = [(-0.008, 0.012), (0.008, 0.012), (0.008, 0.034), (-0.008, 0.034)]
        props.outline_poly_prism(b3, [(x + (0.003 if ang > 0 else -0.003), z) for x, z in tg], -0.0016, 0.0016,
                                 mat_front=tag_mat, mat_back=tag_mat, mat_side=tag_mat)
        for v in b3.verts:
            v.co = cpos + nrm2 * (0.016 + v.co.y) + tang * v.co.x + Vector((0, 0, v.co.z - 0.006))
        tmp = bpy.data.meshes.new("t")
        b3.to_mesh(tmp)
        b3.free()
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
    ob = geo.make_object("belt", bm, ctx["coll"], [m_belt, m_pock, m_tag, m_tag2])
    ctx["outline_special"]["belt"] = 0.0035
    for g in ("hips", "spine_01"):
        ob.vertex_groups.new(name=g)
    rig.assign_all(ob, "hips")
    return [ob]


# ===================================================================================================== VISORE
def headwear_visor(ctx, cfg, hw):
    """Visore a fascia trasparente RIALZATO sulla frangia (sopra le sopracciglia: gli occhi manga restano liberi).
    Lente = settore di cilindro con asse inclinato all'indietro (guarda avanti, non verso l'alto); il raggio per
    ogni angolo viene dal raycast sui capelli + gioco, poi smussato: la lente poggia sulle ciocche senza entrarci.
    Cornice antracite sopra e sotto, due capsule alle estremita' con punto luminoso."""
    h = H(cfg)
    hair = bpy.data.objects.get("hair")
    from mathutils.bvhtree import BVHTree
    bmh = bmesh.new()
    bmh.from_mesh(hair.data)
    tree = BVHTree.FromBMesh(bmh)
    bmh.free()
    tilt = math.radians(hw.get("tilt", 16.0))
    ax = Vector((0, math.sin(tilt), math.cos(tilt)))
    c0 = Vector((0, 0.035, hw.get("z", 1.000)))
    half = hw.get("half_angle", 52.0)
    phis = [-half + 2 * half * i / 10 for i in range(11)]
    hs = (-0.021, 0.0, 0.021)

    def radial(phi):
        r = Vector((math.sin(math.radians(phi)), -math.cos(math.radians(phi)), 0))
        return (r - ax * r.dot(ax)).normalized()

    def need(phi, hh):
        base = c0 + ax * hh
        far = base + radial(phi) * 0.6
        hit = tree.ray_cast(far, -radial(phi), 0.8)
        return 0.15 if hit[0] is None else (hit[0] - base).length
    req = [max(need(ph + dp, hh) for hh in (hs[0] - 0.006, 0.0, hs[2] + 0.006) for dp in (-3, 0, 3)) for ph in phis]
    sm = [max(req[max(0, i - 1):i + 2]) for i in range(len(req))]
    rad = [sum(sm[max(0, i - 1):i + 2]) / len(sm[max(0, i - 1):i + 2]) for i in range(len(sm))]
    rad = [max(a, b) + hw.get("gap", 0.010) for a, b in zip(rad, sm)]
    P = lambda i, hh, dr=0.0: c0 + ax * hh + radial(phis[i]) * (rad[i] + dr)
    bm = bmesh.new()
    rows = [[P(i, hh) for i in range(len(phis))] for hh in hs]
    geo.grid_patch(bm, rows, mat=0)
    for f in bm.faces:
        f.normal_update()
        if f.normal.dot(f.calc_center_median() - c0) < 0:
            f.normal_flip()
    lens_ob = geo.make_object("visor_lens", bm, ctx["face_coll"], [lens_material(ctx, h)])
    rig.assign_all(lens_ob, "head")
    bm = bmesh.new()
    for hh in (hs[0] - 0.003, hs[2] + 0.003):
        pts = [P(i, hh, 0.002) for i in range(len(phis))]
        geo.tube(bm, pts, [(0.0050, 0.0058)] * len(pts), seg=4, caps=("round", "round"), mat=0)
    for i in (0, len(phis) - 1):
        c = P(i, 0.0, 0.004)
        n = radial(phis[i])
        side = ax.cross(n).normalized()
        R = Matrix((side, -n, ax)).transposed()
        vs = geo.cubesphere(bm, (0, 0, 0), (0.012, 0.012, 0.026), res=2, mat=0)
        for v in vs:
            v.co = c + R @ v.co
        dot = geo.cubesphere(bm, (0, 0, 0), (0.0055, 0.0030, 0.0055), res=2, mat=1)
        for v in dot:
            v.co = c + n * 0.0115 + R @ v.co
    fr = geo.make_object("visor_frame", bm, ctx["coll"], [M_(ctx, "suit_dark"), M_(ctx, "glow")])
    rig.assign_all(fr, "head")
    ctx["outline_skip"].add("visor_lens")
    ctx["outline_special"]["visor_frame"] = 0.0030
    return [lens_ob, fr]


def lens_material(ctx, h):
    name = f"{ctx['cfg']['id']}_visor_lens"
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    rgb = hex_to_rgb(h["lens"])
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = h["lens"]
    mat["kind"] = "glass"
    mat["opacity"] = h.get("lens_opacity", 0.45)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emi = nt.nodes.new("ShaderNodeEmission")
    emi.inputs["Color"].default_value = (*rgb, 1)
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    # riflesso: banda chiara verso l'alto della lente (Layer Weight)
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.35
    gt = nt.nodes.new("ShaderNodeMath"); gt.operation = "GREATER_THAN"; gt.inputs[1].default_value = 0.55
    nt.links.new(lw.outputs["Facing"], gt.inputs[0])
    mixc = nt.nodes.new("ShaderNodeMix"); mixc.data_type = "RGBA"
    mixc.inputs["A"].default_value = (*rgb, 1)
    mixc.inputs["B"].default_value = (0.92, 1.0, 1.0, 1)
    nt.links.new(gt.outputs[0], mixc.inputs["Factor"])
    nt.links.new(mixc.outputs["Result"], emi.inputs["Color"])
    mix = nt.nodes.new("ShaderNodeMixShader")
    mix.inputs["Fac"].default_value = mat["opacity"]
    nt.links.new(tr.outputs["BSDF"], mix.inputs[1])
    nt.links.new(emi.outputs["Emission"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    try:
        mat.surface_render_method = "BLENDED"
    except Exception:
        pass
    return mat


# ===================================================================================================== OLOGRAMMA
HOLO_W, HOLO_H, HOLO_CZ = 0.215, 0.150, 0.030   # pannello (larghezza, altezza, centro sopra il proiettore)
HOLO_CY = -0.190                                 # il pannello fluttua 19 cm davanti al proiettore (spazio per la mano)
HOLO_CX = -0.045                                 # e 4,5 cm verso il centro del corpo (il braccio destro incrocia meno)


def holo_image(name, glow_hex, accent_hex, w=640, h=448):
    """Storyboard olografico: fondo nero (invisibile in additivo), 3x2 riquadri con schizzi a tratto, bordo con
    angoli a mirino, linee di scansione, pallino REC nel colore agente."""
    g = np.array(hex_to_rgb(glow_hex)) ** (1 / 2.2)
    acc = np.array(hex_to_rgb(accent_hex)) ** (1 / 2.2)
    a = np.zeros((h, w, 3), dtype=np.float32)
    yy, xx = np.mgrid[:h, :w]

    def rect(x0, y0, x1, y1, col, alpha=1.0):
        a[y0:y1, x0:x1] = a[y0:y1, x0:x1] * (1 - alpha) + np.array(col) * alpha

    def frame(x0, y0, x1, y1, col, t=3, alpha=1.0):
        rect(x0, y0, x1, y0 + t, col, alpha); rect(x0, y1 - t, x1, y1, col, alpha)
        rect(x0, y0, x0 + t, y1, col, alpha); rect(x1 - t, y0, x1, y1, col, alpha)

    def ring(cx, cy, r, t, col):
        d = np.hypot(xx - cx, yy - cy)
        m = (d <= r) & (d >= r - t)
        a[m] = col

    def disc(cx, cy, r, col):
        a[np.hypot(xx - cx, yy - cy) <= r] = col

    def line(x0, y0, x1, y1, t, col):
        n = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
        for i in range(n):
            x = int(x0 + (x1 - x0) * i / n)
            y = int(y0 + (y1 - y0) * i / n)
            a[max(0, y - t):y + t, max(0, x - t):x + t] = col
    # riempimento tenue di tutto il pannello (si legge come vetro di luce)
    rect(0, 0, w, h, g * 0.10)
    # angoli a mirino sul bordo del pannello
    L, T = 54, 6
    for (cx, cy, sx, sy) in ((6, 6, 1, 1), (w - 6, 6, -1, 1), (6, h - 6, 1, -1), (w - 6, h - 6, -1, -1)):
        x0, x1 = sorted((cx, cx + sx * L))
        y0, y1 = sorted((cy, cy + sy * T))
        rect(x0, y0, x1, y1, g)
        x0, x1 = sorted((cx, cx + sx * T))
        y0, y1 = sorted((cy, cy + sy * L))
        rect(x0, y0, x1, y1, g)
    pw, ph, gx, gy, mx, my = 182, 160, 16, 22, 40, 52
    k = 0
    for r in range(2):
        for c in range(3):
            x0 = mx + c * (pw + gx)
            y0 = my + r * (ph + gy + 18)
            rect(x0, y0, x0 + pw, y0 + ph, g * 0.18)
            frame(x0, y0, x0 + pw, y0 + ph, g, 3)
            cx, cy = x0 + pw // 2, y0 + ph // 2
            if k == 0:   # montagne e sole
                line(x0 + 12, y0 + ph - 30, x0 + 70, y0 + 60, 2, g); line(x0 + 70, y0 + 60, x0 + 110, y0 + 100, 2, g)
                line(x0 + 110, y0 + 100, x0 + 140, y0 + 75, 2, g); line(x0 + 140, y0 + 75, x0 + pw - 12, y0 + ph - 30, 2, g)
                ring(x0 + 140, y0 + 38, 16, 3, g)
            elif k == 1:  # figura
                ring(cx, y0 + 52, 20, 3, g); line(cx, y0 + 72, cx, y0 + 120, 2, g)
                line(cx - 30, y0 + 90, cx + 30, y0 + 90, 2, g); line(cx, y0 + 120, cx - 22, y0 + 148, 2, g); line(cx, y0 + 120, cx + 22, y0 + 148, 2, g)
            elif k == 2:  # prodotto sotto un faretto
                ring(cx, cy + 10, 36, 4, acc); line(cx - 50, y0 + 18, cx - 14, cy - 20, 2, g); line(cx + 50, y0 + 18, cx + 14, cy - 20, 2, g)
            elif k == 3:  # titolo e righe
                rect(x0 + 16, y0 + 24, x0 + 120, y0 + 40, g)
                for i in range(5):
                    rect(x0 + 16, y0 + 58 + i * 18, x0 + pw - 20 - (i % 3) * 34, y0 + 64 + i * 18, g * 0.75)
            elif k == 4:  # play
                ring(cx, cy, 44, 3, g)
                for i in range(30):
                    rect(cx - 14 + i, cy - 26 + int(i * 0.85), cx - 12 + i, cy + 26 - int(i * 0.85), g)
            else:         # inquadratura con angoli aperti (lo stesso motivo dell'emblema)
                for (ax, ay, sx, sy) in ((x0 + 28, y0 + 26, 1, 1), (x0 + pw - 28, y0 + 26, -1, 1), (x0 + 28, y0 + ph - 26, 1, -1), (x0 + pw - 28, y0 + ph - 26, -1, -1)):
                    xa, xb = sorted((ax, ax + sx * 30)); ya, yb = sorted((ay, ay + sy * 5))
                    rect(xa, ya, xb, yb, g)
                    xa, xb = sorted((ax, ax + sx * 5)); ya, yb = sorted((ay, ay + sy * 30))
                    rect(xa, ya, xb, yb, g)
                disc(cx, cy, 9, acc)
            rect(x0, y0 + ph + 6, x0 + pw - 70, y0 + ph + 11, g * 0.6)
            k += 1
    disc(w - 48, 30, 9, acc)  # REC
    rect(w - 160, 24, w - 66, 36, g * 0.8)
    # linee di scansione
    a[::4] *= 0.62
    return props.np_image(name, np.clip(a, 0, 1))


def holo_material(ctx, img):
    name = f"screen_{ctx['cfg']['id']}_holo"
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    h = H(ctx["cfg"])
    rgb = hex_to_rgb(h["glow"])
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = h["glow"]
    mat["kind"] = "hologram"
    mat["texture"] = img.name
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    emi = nt.nodes.new("ShaderNodeEmission")
    emi.inputs["Strength"].default_value = 1.6
    nt.links.new(tex.outputs["Color"], emi.inputs["Color"])
    bw = nt.nodes.new("ShaderNodeRGBToBW")
    nt.links.new(tex.outputs["Color"], bw.inputs["Color"])
    k = nt.nodes.new("ShaderNodeMath"); k.operation = "MULTIPLY"; k.inputs[1].default_value = 2.2; k.use_clamp = True
    nt.links.new(bw.outputs["Val"], k.inputs[0])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(k.outputs[0], mix.inputs["Fac"])
    nt.links.new(tr.outputs["BSDF"], mix.inputs[1])
    nt.links.new(emi.outputs["Emission"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    try:
        mat.surface_render_method = "BLENDED"
    except Exception:
        pass
    mat.use_backface_culling = False
    return mat


def beam_material(ctx, intensity=0.9):
    """Fascio del proiettore: additivo con dissolvenza nel colore di vertice `fx_alpha` (COLOR_0 nel GLB).
    Nel render: mix trasparente/emissione pesato dall'alpha (copertura reale anche su sfondo trasparente)."""
    h = H(ctx["cfg"])
    name = f"fx_{ctx['cfg']['id']}_holo_beam"
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    rgb = hex_to_rgb(h["glow"])
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = h["glow"]
    mat["kind"] = "additive"
    mat["intensity"] = intensity
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = FX_ATTR
    emi = nt.nodes.new("ShaderNodeEmission")
    emi.inputs["Color"].default_value = (*rgb, 1)
    emi.inputs["Strength"].default_value = 1.3
    mul = nt.nodes.new("ShaderNodeMath"); mul.operation = "MULTIPLY"; mul.inputs[1].default_value = intensity
    nt.links.new(attr.outputs["Alpha"], mul.inputs[0])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(mul.outputs[0], mix.inputs["Fac"])
    nt.links.new(tr.outputs["BSDF"], mix.inputs[1])
    nt.links.new(emi.outputs["Emission"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    try:
        mat.surface_render_method = "BLENDED"
    except Exception:
        pass
    mat.use_backface_culling = False
    return mat


def holo_to_rest():
    """Sistema locale dell'ologramma: origine nel proiettore, X = larghezza del pannello, Z = alto, -Y = faccia
    rivolta allo spettatore. A riposo: Z lungo la normale esterna del polsino sinistro."""
    ep, n_out, d = emitter_rest("L")
    Zl = n_out.normalized()
    Yl = Vector((0, 1, 0))
    Xl = Yl.cross(Zl).normalized()
    R = Matrix((Xl, Yl, Zl)).transposed().to_4x4()
    return Matrix.Translation(ep) @ R


def bones_holo_wrist(cfg):
    ep, n_out, d = emitter_rest("L")
    return [("holo", "L_arm_lower", tuple(ep), tuple(ep + n_out * 0.05)),
            ("stylus", "R_hand", tuple(props.STYLUS_REST[0]), tuple(props.STYLUS_REST[1]))]


def build_holo_wrist(ctx, cfg):
    p = cfg["prop"]
    coll = ctx["coll"]
    arm = ctx["arm"]
    out = {"meshes": []}
    T = holo_to_rest()
    props.store_matrix(arm, "holo_to_rest", T)
    arm["holo_dims"] = [HOLO_W, HOLO_H, HOLO_CZ, HOLO_CY, HOLO_CX]
    # --- pannello: quad con UV 0-1 (u sinistra->destra, v in basso->alto visti da davanti)
    img = holo_image(f"{cfg['id']}_holo_storyboard", H(cfg)["glow"], cfg["color"])
    mscr = holo_material(ctx, img)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    x0, x1, z0, z1 = HOLO_CX - HOLO_W / 2, HOLO_CX + HOLO_W / 2, HOLO_CZ - HOLO_H / 2, HOLO_CZ + HOLO_H / 2
    vs = [bm.verts.new(Vector(c)) for c in ((x0, HOLO_CY, z0), (x1, HOLO_CY, z0), (x1, HOLO_CY, z1), (x0, HOLO_CY, z1))]
    f = bm.faces.new(vs)  # normale verso -Y locale (lo spettatore); u da sinistra a destra visto da davanti
    for l, c in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        l[uv].uv = c
    for v in bm.verts:
        v.co = T @ v.co
    pan = geo.make_object("holo_panel", bm, ctx["face_coll"], [mscr], smooth=False)
    rig.assign_all(pan, "holo")
    out["meshes"].append(pan)
    # --- fascio: piramide dal proiettore ai quattro angoli del pannello (additivo, alpha nel colore di vertice)
    bm = bmesh.new()
    col = bm.loops.layers.float_color.new(FX_ATTR)
    apex = bm.verts.new(Vector((0, 0, 0.004)))
    cs = [bm.verts.new(Vector(c)) for c in ((x0, HOLO_CY, z0), (x1, HOLO_CY, z0), (x1, HOLO_CY, z1), (x0, HOLO_CY, z1))]
    alpha = {apex: 0.85}
    for c_ in cs:
        alpha[c_] = 0.02 if c_.co.z > HOLO_CZ else 0.14
    for i in range(4):
        ff = bm.faces.new([apex, cs[i], cs[(i + 1) % 4]])
        for l in ff.loops:
            a = alpha[l.vert]
            l[col] = (a, a, a, a)
    for v in bm.verts:
        v.co = T @ v.co
    beam = geo.make_object("holo_beam", bm, ctx["face_coll"], [beam_material(ctx)], smooth=False)
    ca = beam.data.color_attributes.get(FX_ATTR)
    if ca is not None:
        beam.data.color_attributes.active_color = ca
    rig.assign_all(beam, "holo")
    beam.visible_shadow = False
    pan.visible_shadow = False
    out["meshes"].append(beam)
    # --- pennello di luce nel pugno destro (stessa presa di Kai v2: osso `stylus` figlio di R_hand)
    mat = ctx["mat"]
    m_body = mat("stylus", H(cfg)["secondary"], TINT["dark"], lit=1.5)
    m_band = mat("stylus_band", cfg["color"], TINT["main"])
    m_tip = M_(ctx, "glow")
    a, b = props.STYLUS_REST
    dv = (b - a).normalized()
    bm = bmesh.new()
    geo.tube(bm, [a, a + dv * 0.060, a + dv * 0.100], [0.0050, 0.0050, 0.0046], seg=8, caps=("round", "flat"), mat=0)
    geo.tube(bm, [a + dv * 0.062, a + dv * 0.074], [0.0056, 0.0056], seg=8, caps=("flat", "flat"), mat=1)
    geo.tube(bm, [a + dv * 0.100, b - dv * 0.006, b], [0.0040, 0.0030, 0.0016], seg=8, caps=("flat", "round"), mat=2)
    st = geo.make_object("stylus", bm, coll, [m_body, m_band, m_tip])
    rig.assign_all(st, "stylus")
    out["meshes"].append(st)
    arm["stylus_rest"] = [*a, *b]
    arm["grip_bones"] = ["stylus"]
    ctx["outline_skip"].update({"stylus", "holo_panel", "holo_beam"})
    return out


# ===================================================================================================== registrazione
styles.TOPS["hero_suit"] = top_hero_suit
styles.BOTTOMS["hero_suit_legs"] = bottom_hero_legs
styles.SHOES["hero_boot"] = shoes_hero_boot
styles.EXTRAS["utility_belt"] = extra_utility_belt
styles.EXTRAS["gauntlets"] = extra_gauntlets
styles.EXTRAS["cape_asym"] = extra_cape_asym
styles.EXTRAS_BONES["cape_asym"] = cape_bones
styles.EXTRAS["scarf_long"] = extra_scarf_long
styles.EXTRAS_BONES["scarf_long"] = scarf_bones
styles.EXTRAS["rain_capelet"] = extra_rain_capelet
styles.EXTRAS_BONES["rain_capelet"] = capelet_bones
styles.HEADWEAR["beanie_lamp"] = headwear_beanie_lamp
styles.HEADWEAR["goggles_up"] = headwear_goggles_up
styles.EXTRAS["pocket_belt"] = extra_pocket_belt
styles.HEADWEAR["visor_band"] = headwear_visor
props.PROPS["holo_wrist"] = (bones_holo_wrist, build_holo_wrist)
