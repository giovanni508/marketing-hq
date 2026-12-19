"""Viso 'a decalcomania': occhi manga, palpebre, sopracciglia, bocca, guance, tutti come patch piatti appoggiati
sulla testa (raycast) con topologia fissa. Le espressioni sono shape key = stessi vertici con parametri diversi.
Le coordinate sono (x, z) nel piano del volto; la profondita' viene dal raycast + offset di strato."""
import math
import bpy
import bmesh
from mathutils import Vector
from .geo import bvh_from_object, make_object

LAYER = 0.0009  # metri tra uno strato e il successivo

# ----------------------------- parametri espressione -----------------------------
BASE = dict(
    cover=0.05, arch=0.0, rise=0.0, eye_sx=1.0, eye_sz=1.0, iris_s=1.0, pupil_s=1.0, glow=1.0,
    brow_up=0.0, brow_tilt=0.0, brow_curve=0.004, brow_in=0.0,
    m_w=0.026, m_open=0.0, m_smile=0.006, m_z=0.0, tongue=0.0,
    blush=1.0, lash=0.0155, look_x=0.0, look_z=0.0,
)
# v2 "piu' anime": occhi +28% di area e piu' alti, bocca piu' piccola e piu' espressiva.
EXPR = {
    "neutral": {},
    "happy": dict(cover=1.0, arch=0.020, rise=1.0, brow_up=0.010, brow_curve=0.006, m_w=0.041, m_open=0.030, m_smile=0.013, tongue=1.0, blush=1.3, lash=0.016),
    "focused": dict(cover=0.44, eye_sz=0.95, pupil_s=0.85, brow_up=-0.012, brow_tilt=0.40, brow_in=0.006, m_w=0.020, m_open=0.0, m_smile=-0.002, blush=0.9, lash=0.017),
    "surprised": dict(cover=-0.05, eye_sx=1.07, eye_sz=1.12, iris_s=0.98, pupil_s=0.50, brow_up=0.026, brow_curve=0.007, m_w=0.016, m_open=0.030, m_smile=0.0, m_z=-0.004, tongue=0.5, blush=0.8),
    "worried": dict(cover=0.14, eye_sx=1.02, eye_sz=1.04, pupil_s=0.95, brow_up=0.010, brow_tilt=-0.50, brow_in=-0.004, m_w=0.028, m_open=0.004, m_smile=-0.010, m_z=-0.002, blush=0.7),
    "blink": dict(cover=1.0, arch=0.0, rise=1.0, lash=0.016),
    "viseme_A": dict(m_w=0.031, m_open=0.030, m_smile=0.004, tongue=1.0),
    "viseme_O": dict(m_w=0.017, m_open=0.028, m_smile=0.0, tongue=0.4),
    "viseme_closed": dict(m_w=0.030, m_open=0.0, m_smile=0.008),
    # v2: sguardo (solo iride/pupilla/riflessi), per guardare verso la camera mentre la testa e' girata
    "look_L": dict(look_x=1.0),
    "look_R": dict(look_x=-1.0),
    "look_up": dict(look_z=1.0, cover=0.0),
}


def params(name):
    p = dict(BASE)
    p.update(EXPR[name])
    return p


# ----------------------------- generatori 2D -----------------------------
def ellipse_patch(cx, cz, rx, rz, seg=16, rings=2, rot=0.0):
    pts = [(cx, cz)]
    for r in range(1, rings + 1):
        f = r / rings
        for k in range(seg):
            a = 2 * math.pi * k / seg + rot
            pts.append((cx + rx * f * math.cos(a), cz + rz * f * math.sin(a)))
    faces = []
    for k in range(seg):
        faces.append((0, 1 + k, 1 + (k + 1) % seg))
    for r in range(1, rings):
        b0 = 1 + (r - 1) * seg
        b1 = 1 + r * seg
        for k in range(seg):
            k2 = (k + 1) % seg
            faces.append((b0 + k, b0 + k2, b1 + k2, b1 + k))
    return pts, faces


def grid_faces(rows, cols):
    f = []
    for r in range(rows - 1):
        for c in range(cols - 1):
            i = r * cols + c
            f.append((i, i + 1, i + cols + 1, i + cols))
    return f


def top_ell(dx, a, b):
    t = 1 - (dx / a) ** 2
    return b * math.sqrt(t) if t > 0 else 0.0


def ellipse_band(cx, cz, rx, rz, z0, z1, rows=4, cols=13, inset=0.985):
    """Banda orizzontale di un'ellisse tra le quote z0 < z1 (griglia di quad aderente al bordo)."""
    pts = []
    for r in range(rows):
        z = z0 + (z1 - z0) * r / (rows - 1)
        hw = top_ell(z - cz, rz, rx) * inset if abs(z - cz) < rz else 0.0
        hw = max(hw, 0.0004)
        for c in range(cols):
            pts.append((cx - hw + 2 * hw * c / (cols - 1), z))
    return pts, grid_faces(rows, cols)


def stroke(p0, p1, w0, w1, n=5):
    """Tratto d'inchiostro rastremato da p0 a p1 (in coordinate del volto)."""
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dz) or 1.0
    nx, nz = -dz / L, dx / L
    lo, hi = [], []
    for i in range(n):
        t = i / (n - 1)
        w = w0 + (w1 - w0) * t
        x, z = p0[0] + dx * t, p0[1] + dz * t
        lo.append((x - nx * w / 2, z - nz * w / 2))
        hi.append((x + nx * w / 2, z + nz * w / 2))
    return lo + hi, [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)]


class Face:
    def __init__(self, head_ob, collection, center, radii, mats, eye_x=0.096, eye_z=0.846, mouth_z=0.738,
                 a=0.0595, b=0.0765, hair_hex="#3A2418", deform=None, normal_fn=None, bang_tips=None, style=None):
        """style (facoltativo, da characters/<id>.json -> "face"): lash_flicks (0-2, default 2), lash_scale,
        brow_th (spessore sopracciglia, x), brow_z (offset), freckles (lentiggini), lower_lash (bool),
        eye_x/eye_z/a/b (forma degli occhi), mouth_z. I default riproducono Kai."""
        st = dict(style or {})
        self.st = st
        eye_x = st.get("eye_x", eye_x)
        eye_z = st.get("eye_z", eye_z)
        mouth_z = st.get("mouth_z", mouth_z)
        a = a * st.get("eye_w", 1.0)
        b = b * st.get("eye_h", 1.0)
        self.head = head_ob
        self.coll = collection
        self.C = Vector(center)
        self.R = radii
        self.mats = mats  # dict nome -> materiale
        self.ex, self.ez, self.mz, self.a, self.b = eye_x, eye_z, mouth_z, a, b
        self.deform = deform
        self.normal_fn = normal_fn
        self.bang_tips = sorted(bang_tips or [], key=lambda t: t[0])

    # --- proiezione analitica sul volto (superficie liscia = stessa funzione di deformazione della testa)
    def surf(self, d):
        pos = Vector((d.x * self.R[0], d.y * self.R[1], d.z * self.R[2]))
        if self.deform:
            pos = self.deform(d, pos)
        return pos + self.C

    def project(self, x, z, layer, push=0.0):
        rx, ry, rz = self.R
        dx = (x - self.C.x) / rx
        dz = (z - self.C.z) / rz
        for _ in range(8):
            d = Vector((dx, -math.sqrt(max(1e-6, 1 - dx * dx - dz * dz)), dz))
            p = self.surf(d)
            dx += (x - p.x) / rx
            dz += (z - p.z) / rz
            dx = max(-0.98, min(0.98, dx))
            dz = max(-0.98, min(0.98, dz))
        d = Vector((dx, -math.sqrt(max(1e-6, 1 - dx * dx - dz * dz)), dz))
        p = self.surf(d)
        n = Vector((d.x / rx, d.y / ry, d.z / rz)).normalized()
        return p + n * (layer * LAYER + push), n

    def eye_top(self, x, P):
        """Quota del bordo superiore dell'occhio (palpebra compresa) alla x data, per l'espressione P."""
        A, B = self.a * P["eye_sx"], self.b * P["eye_sz"]
        best = -1.0
        for side in (1, -1):
            dx = x - side * self.ex
            if abs(dx) <= A * 1.35:
                best = max(best, self.ez + top_ell(min(abs(dx), A * 0.999), A, B) * (1 - max(0.0, P["cover"])) + 0.003)
        return best

    # --- parti del volto per parametri P
    def build_parts(self, P):
        out = []  # (nome, mat, layer, pts, faces, push)
        a, b = self.a, self.b
        lx, lz = P["look_x"], P["look_z"]
        for side in (1, -1):
            sn = "L" if side == 1 else "R"
            ex, ez = side * self.ex, self.ez
            sx, sz = P["eye_sx"], P["eye_sz"]
            A, B = a * sx, b * sz
            # sclera
            pts, f = ellipse_patch(ex, ez, A, B, 16, 4)
            out.append((f"sclera_{sn}", "face_sclera", 1, pts, f, 0))
            # iride (si sposta con lo sguardo)
            ir = P["iris_s"]
            icx, icz = ex + lx * A * 0.17, ez - 0.003 * sz + lz * B * 0.12
            IA, IB = A * 0.80 * ir, B * 0.97 * ir
            pts, f = ellipse_patch(icx, icz, IA, IB, 16, 4)
            out.append((f"iris_{sn}", "face_iris", 2, pts, f, 0))
            # banda scura in alto (gradiente verticale a bande: scuro / ambra / bagliore)
            pts, f = ellipse_band(icx, icz, IA, IB, icz + IB * 0.30, icz + IB * 0.999, rows=4, cols=13)
            out.append((f"iris_top_{sn}", "face_iris_top", 3, pts, f, 0))
            # bagliore caldo in basso (mezzaluna)
            n = 12
            rows = []
            for rr, sc_ in enumerate((1.0, 0.93, 0.86, 0.79)):
                row = []
                for i in range(n + 1):
                    th = math.radians(208 + 124 * i / n)
                    row.append((icx + IA * 0.985 * sc_ * math.cos(th), icz + 0.002 * rr * sz + IB * 0.985 * (sc_ if rr == 0 else sc_ * 0.74) * math.sin(th)))
                rows.append(row)
            pts = [p for row in rows for p in row]
            out.append((f"glow_{sn}", "face_iris_glow", 3, pts, grid_faces(4, n + 1), 0))
            # pupilla grande
            ps = P["pupil_s"]
            pts, f = ellipse_patch(icx, icz + 0.003 * sz, A * 0.37 * ps, B * 0.52 * ps, 12, 2)
            out.append((f"pupil_{sn}", "face_pupil", 4, pts, f, 0))
            # due riflessi bianchi netti (stessa posizione nei due occhi: luce dall'alto a sinistra dello schermo)
            hx, hz = icx - ex, icz - ez
            pts, f = ellipse_patch(ex + hx - 0.021 * sx, ez + hz + 0.029 * sz, 0.0160 * sx, 0.0185 * sz, 10, 2)
            out.append((f"hl_big_{sn}", "face_hl", 5, pts, f, 0))
            pts, f = ellipse_patch(ex + hx + 0.022 * sx, ez + hz - 0.031 * sz, 0.0072, 0.0072, 8, 1)
            out.append((f"hl_small_{sn}", "face_hl", 5, pts, f, 0))
            # --- palpebre
            ncol = 12
            dxs = [-A * 1.25 + 2.5 * A * i / (ncol - 1) for i in range(ncol)]
            cover = P["cover"]

            def closed_curve(dx):
                u = max(-1.0, min(1.0, dx / A))
                return ez + P["arch"] * (1 - u * u) - 0.004

            def lid_edge(dx):
                top = ez + top_ell(dx, A, B)
                if abs(dx) > A:
                    top = ez
                c = max(-0.2, cover)
                return top + (closed_curve(dx) - top) * c

            def low_edge(dx):
                bot = ez - top_ell(dx, A, B) - 0.0015 if abs(dx) <= A else ez
                return bot + (closed_curve(dx) + 0.0006 - bot) * P["rise"]

            top_z = ez + B + 0.035
            rows = []
            for rr in range(4):
                rows.append([(ex + dx, top_z + (lid_edge(dx) - top_z) * (rr / 3.0)) for dx in dxs])
            out.append((f"lid_up_{sn}", "skin", 7, [p for r in rows for p in r], grid_faces(4, ncol), 0))
            bot_z = ez - B - 0.035
            rows = []
            for rr in range(4):
                rows.append([(ex + dx, bot_z + (low_edge(dx) - bot_z) * (rr / 3.0)) for dx in dxs])
            out.append((f"lid_low_{sn}", "skin", 7, [p for r in rows for p in r], grid_faces(4, ncol), 0))
            # --- palpebra superiore spessa e scura, con codina all'angolo esterno
            ncl = 16
            lo = -A * 1.03 if side == 1 else -A * 1.40
            hi = A * 1.40 if side == 1 else A * 1.03
            lpts_lo, lpts_hi = [], []
            for i in range(ncl):
                dx = lo + (hi - lo) * i / (ncl - 1)
                ou = side * dx / A  # 1 = angolo esterno
                e_in = lid_edge(max(-A, min(A, dx)))
                th = P["lash"] * self.st.get("lash_scale", 1.0) * (0.50 + 0.50 * math.sin(math.pi * max(0.0, min(1.0, (ou + 1.0) / 2.0))) ** 0.7)
                if ou > 1.0:
                    k = (ou - 1.0) / 0.40
                    e_in = lid_edge(side * A) + k * 0.020 * (1 if cover < 0.9 else 0.45)
                    th = P["lash"] * 0.95 * (1 - k * 0.9)
                lpts_lo.append((ex + dx, e_in - 0.0010))
                lpts_hi.append((ex + dx, e_in + th))
            pts = lpts_lo + lpts_hi
            f = [(i, i + 1, ncl + i + 1, ncl + i) for i in range(ncl - 1)]
            out.append((f"lash_{sn}", "face_lash", 9, pts, f, 0))
            # ciglia stilizzate: due punte sopra l'angolo esterno
            flicks = ((0.62, 0.016, 38), (0.86, 0.019, 22))[2 - self.st.get("lash_flicks", 2):]
            for k_, (u0, ln, ang) in enumerate(flicks):
                dx = side * A * u0
                z0 = lid_edge(dx) + P["lash"] * 0.75
                a_ = math.radians(ang)
                p1 = (ex + dx + side * ln * math.cos(a_), z0 + ln * math.sin(a_) * (1 if cover < 0.9 else 0.4))
                pts, f = stroke((ex + dx - side * 0.004, z0 - 0.002), p1, 0.0065, 0.0008, n=4)
                out.append((f"lashflick{k_}_{sn}", "face_lash", 9, pts, f, 0))
            # ciglia inferiori: breve tratto sottile sul terzo esterno
            nl = 8 if self.st.get("lower_lash", True) else 0
            lo_lo, lo_hi = [], []
            for i in range(nl):
                u = 0.30 + 0.72 * i / (nl - 1)
                dx = side * A * u
                e = low_edge(dx) - 0.0012
                th = 0.0030 * math.sin(math.pi * min(1.0, (u - 0.30) / 0.72 * 1.05)) + 0.0006
                lo_lo.append((ex + dx, e - th))
                lo_hi.append((ex + dx, e + 0.0004))
            if side == -1:
                lo_lo.reverse(); lo_hi.reverse()
            if nl:
              out.append((f"lashlow_{sn}", "face_lash", 9, lo_lo + lo_hi, [(i, i + 1, nl + i + 1, nl + i) for i in range(nl - 1)], 0))
            # --- sopracciglio sottile e alto
            nbr = 7
            bz = ez + B + 0.046 + P["brow_up"] + self.st.get("brow_z", 0.0)
            tilt = P["brow_tilt"]
            bpts_lo, bpts_hi = [], []
            for i in range(nbr):
                t = i / (nbr - 1)  # 0 interno -> 1 esterno
                u = -0.044 + 0.098 * t + P["brow_in"] * (1 - t)
                cx = ex + side * (0.006 + u)
                z = bz + P["brow_curve"] * (1 - (2 * t - 1) ** 2) + tilt * u
                th = 0.0062 * self.st.get("brow_th", 1.0) * (1 - 0.60 * t)
                bpts_lo.append((cx, z - th / 2))
                bpts_hi.append((cx, z + th / 2))
            if side == -1:
                bpts_lo.reverse()
                bpts_hi.reverse()
            out.append((f"brow_{sn}", "face_brow", 9, bpts_lo + bpts_hi, [(i, i + 1, nbr + i + 1, nbr + i) for i in range(nbr - 1)], 0))
            # --- guancia: ovale morbido + tre tratti obliqui
            bs = P["blush"]
            bcx, bcz = side * 0.146, self.ez - 0.086
            pts, f = ellipse_patch(bcx, bcz, 0.026 * bs, 0.0115 * bs, 12, 1)
            out.append((f"blush_{sn}", "face_blush", 10, pts, f, 0))
            for k_ in range(3):
                x0 = bcx + (k_ - 1) * 0.0105 * bs
                pts, f = stroke((x0 - 0.0035 * bs, bcz - 0.0060 * bs), (x0 + 0.0035 * bs, bcz + 0.0060 * bs), 0.0026, 0.0018, n=3)
                out.append((f"blushline{k_}_{sn}", "face_blush_line", 11, pts, f, 0))
        # --- lentiggini (facoltative): puntini fissi sulle guance e sul naso, uguali in tutte le espressioni
        if self.st.get("freckles"):
            dots = [(0.118, -0.070), (0.134, -0.080), (0.150, -0.068), (0.126, -0.091), (0.160, -0.085),
                    (0.142, -0.098), (0.028, -0.096), (0.044, -0.104)]
            for side in (1, -1):
                for k_, (dx, dz) in enumerate(dots):
                    pts, f = ellipse_patch(side * dx, self.ez + dz, 0.0042, 0.0036, 6, 1)
                    out.append((f"freckle{k_}_{'L' if side == 1 else 'R'}", "face_freckle", 10, pts, f, 0))
        # --- naso: piccolo tratto d'ombra
        pts, f = stroke((-0.0045, self.ez - b - 0.008), (0.0035, self.ez - b - 0.0125), 0.0028, 0.0016, n=3)
        out.append(("nose", "face_nose", 3, pts, f, 0))
        # --- bocca
        w, op, sm = P["m_w"], P["m_open"], P["m_smile"]
        mz = self.mz + P["m_z"]
        nc = 11
        thick = 0.0036

        def zU(xn):
            return mz + sm * xn * xn

        def zL(xn):
            return zU(xn) - thick - op * max(0.0, 1 - xn * xn) ** 0.7
        pts = []
        for rr in range(3):
            for i in range(nc):
                xn = -1 + 2 * i / (nc - 1)
                zu, zl = zU(xn), zL(xn)
                pts.append((xn * w, zl + (zu - zl) * rr / 2.0))
        out.append(("mouth", "face_mouth", 2, pts, grid_faces(3, nc), 0))
        nt = 9
        pts = []
        for rr in range(2):
            for i in range(nt):
                xn = -0.7 + 1.4 * i / (nt - 1)
                zl = zL(xn) + 0.0009
                zu = zU(xn) - 0.0009
                hh = max(0.0, zu - zl) * 0.62 * max(0.0, 1 - (xn / 0.85) ** 2)
                pts.append((xn * w, zl + hh * rr))
        push = -0.004 * (1 - min(1.0, P["tongue"] * min(1.0, op / 0.012)))
        out.append(("tongue", "face_tongue", 3, pts, grid_faces(2, nt), push))
        # --- ombra stilizzata della frangia sulla fronte (zig-zag sotto le punte, mai sopra gli occhi)
        if self.bang_tips:
            xs0 = self.bang_tips[0][0] - 0.030
            xs1 = self.bang_tips[-1][0] + 0.030
            ncol = 27
            top = 1.005
            nrow = 6  # righe fitte: le facce piatte restano aderenti alla fronte curva (niente compenetrazioni)
            rows = [[] for _ in range(nrow)]
            for i in range(ncol):
                x = xs0 + (xs1 - xs0) * i / (ncol - 1)
                z = min(tz - 0.020 + 0.70 * abs(x - tx) for tx, tz in self.bang_tips)
                z = max(z, self.eye_top(x, P))
                z = min(z, top - 0.004)
                for r in range(nrow):
                    rows[r].append((x, z + (top - z) * r / (nrow - 1)))
            out.append(("hair_shadow", "face_hair_shadow", 8, [p for r in rows for p in r], grid_faces(nrow, ncol), 0))
        return out

    # --- costruzione oggetto
    def build(self, name="face"):
        keys = list(EXPR.keys())
        per_key = {k: self.build_parts(params(k)) for k in keys}
        base = per_key["neutral"]
        bm = bmesh.new()
        slot = {}
        mat_list = []
        offsets = []
        for (nm, mname, layer, pts, faces, push) in base:
            if mname not in slot:
                slot[mname] = len(mat_list)
                mat_list.append(self.mats[mname])
            start = len(bm.verts)
            vs = []
            for (x, z) in pts:
                p, n = self.project(x, z, layer, push)
                vs.append(bm.verts.new(p))
            for fidx in faces:
                try:
                    f = bm.faces.new([vs[i] for i in fidx])
                except ValueError:
                    continue
                f.material_index = slot[mname]
            offsets.append((start, len(pts)))
        bm.verts.ensure_lookup_table()
        ob = make_object(name, bm, self.coll, mat_list)
        me = ob.data
        bm2 = bmesh.new()
        bm2.from_mesh(me)
        bm2.faces.ensure_lookup_table()
        for f in bm2.faces:
            if f.normal.dot(f.calc_center_median() - self.C) < 0:
                f.normal_flip()
        bm2.to_mesh(me)
        bm2.free()
        for p in me.polygons:
            p.use_smooth = True
        ob.shape_key_add(name="Basis", from_mix=False)
        for k in keys[1:]:
            sk = ob.shape_key_add(name=k, from_mix=False)
            for (nm, mname, layer, pts, faces, push), (st, cnt) in zip(per_key[k], offsets):
                for i, (x, z) in enumerate(pts):
                    p, n = self.project(x, z, layer, push)
                    sk.data[st + i].co = p
            sk.value = 0.0
        # normali personalizzate = normale della pelle (le patch di pelle si fondono con la testa)
        nf = self.normal_fn
        nrm = []
        for v in me.vertices:
            if nf:
                nrm.append(nf(v.co))
            else:
                d = v.co - self.C
                nrm.append(Vector((d.x / self.R[0] ** 2, d.y / self.R[1] ** 2, d.z / self.R[2] ** 2)).normalized())
        me.normals_split_custom_set_from_vertices(nrm)
        return ob
