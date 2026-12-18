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
    m_w=0.034, m_open=0.0, m_smile=0.006, m_z=0.0, tongue=0.0,
    blush=1.0, lash=0.011,
)
EXPR = {
    "neutral": {},
    "happy": dict(cover=1.0, arch=0.017, rise=1.0, brow_up=0.010, brow_curve=0.006, m_w=0.052, m_open=0.034, m_smile=0.013, tongue=1.0, blush=1.25, lash=0.013),
    "focused": dict(cover=0.46, eye_sz=0.95, pupil_s=0.85, brow_up=-0.010, brow_tilt=0.38, brow_in=0.006, m_w=0.030, m_open=0.0, m_smile=-0.001, blush=0.9, lash=0.013),
    "surprised": dict(cover=-0.05, eye_sx=1.08, eye_sz=1.16, iris_s=1.02, pupil_s=0.55, brow_up=0.030, brow_curve=0.007, m_w=0.021, m_open=0.040, m_smile=0.0, m_z=-0.004, tongue=0.5, blush=0.8),
    "worried": dict(cover=0.12, eye_sx=1.03, eye_sz=1.05, pupil_s=0.95, brow_up=0.012, brow_tilt=-0.50, brow_in=-0.004, m_w=0.038, m_open=0.005, m_smile=-0.011, m_z=-0.002, blush=0.7),
    "blink": dict(cover=1.0, arch=0.0, rise=1.0, lash=0.012),
    "viseme_A": dict(m_w=0.041, m_open=0.036, m_smile=0.004, tongue=1.0),
    "viseme_O": dict(m_w=0.022, m_open=0.034, m_smile=0.0, tongue=0.4),
    "viseme_closed": dict(m_w=0.040, m_open=0.0, m_smile=0.008),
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


class Face:
    def __init__(self, head_ob, collection, center, radii, mats, eye_x=0.092, eye_z=0.835, mouth_z=0.745,
                 a=0.0525, b=0.068, hair_hex="#3A2418", deform=None):
        self.head = head_ob
        self.coll = collection
        self.C = Vector(center)
        self.R = radii
        self.mats = mats  # dict nome -> materiale
        self.ex, self.ez, self.mz, self.a, self.b = eye_x, eye_z, mouth_z, a, b
        self.deform = deform
        self.parts = []  # (nome, matname, layer, faces)
        self.topo_built = False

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
            # correggi dx,dz in modo che p.x,p.z coincidano con il punto richiesto
            dx += (x - p.x) / rx
            dz += (z - p.z) / rz
            dx = max(-0.98, min(0.98, dx))
            dz = max(-0.98, min(0.98, dz))
        d = Vector((dx, -math.sqrt(max(1e-6, 1 - dx * dx - dz * dz)), dz))
        p = self.surf(d)
        n = Vector((d.x / rx, d.y / ry, d.z / rz)).normalized()
        return p + n * (layer * LAYER + push), n

    # --- parti del volto per parametri P
    def build_parts(self, P):
        out = []  # (nome, mat, layer, pts, faces, push)
        a, b = self.a, self.b
        for side in (1, -1):
            sn = "L" if side == 1 else "R"
            ex, ez = side * self.ex, self.ez
            sx, sz = P["eye_sx"], P["eye_sz"]
            A, B = a * sx, b * sz
            # sclera
            pts, f = ellipse_patch(ex, ez, A, B, 16, 4)
            out.append((f"sclera_{sn}", "face_sclera", 1, pts, f, 0))
            # iride
            ir = P["iris_s"]
            icx, icz = ex, ez - 0.003 * sz
            pts, f = ellipse_patch(icx, icz, A * 0.80 * ir, B * 0.97 * ir, 16, 4)
            out.append((f"iris_{sn}", "face_iris", 2, pts, f, 0))
            # riflesso caldo in basso (mezzaluna), 3 righe radiali per restare aderente all'iride
            n = 12
            rows = []
            for rr, (sc_, shz) in enumerate(((1.0, 0.0), (0.94, 0.002), (0.88, 0.004), (0.82, 0.006))):
                row = []
                for i in range(n + 1):
                    th = math.radians(212 + 116 * i / n)
                    row.append((icx + A * 0.80 * ir * 0.985 * sc_ * math.cos(th), icz + shz * sz + B * 0.97 * ir * 0.985 * (sc_ if rr == 0 else sc_ * 0.80) * math.sin(th) * (1.0 if rr == 0 else 1.0)))
                rows.append(row)
            pts = [p for row in rows for p in row]
            f = grid_faces(4, n + 1)
            out.append((f"glow_{sn}", "face_iris_glow", 3, pts, f, 0))
            # pupilla
            ps = P["pupil_s"]
            pts, f = ellipse_patch(icx, icz + 0.002 * sz, A * 0.30 * ps, B * 0.44 * ps, 12, 2)
            out.append((f"pupil_{sn}", "face_pupil", 4, pts, f, 0))
            # riflessi (nel sistema schermo: alto-sinistra e basso-destra, non specchiati)
            pts, f = ellipse_patch(ex - 0.018 * sx, ez + 0.026 * sz, 0.0135 * sx, 0.0155 * sz, 10, 2)
            out.append((f"hl_big_{sn}", "face_hl", 5, pts, f, 0))
            pts, f = ellipse_patch(ex + 0.019 * sx, ez - 0.027 * sz, 0.0062, 0.0062, 8, 1)
            out.append((f"hl_small_{sn}", "face_hl", 5, pts, f, 0))
            # --- palpebre
            ncol = 12
            dxs_lo, dxs_hi = (-A * 1.25, A * 1.25)
            dxs = [dxs_lo + (dxs_hi - dxs_lo) * i / (ncol - 1) for i in range(ncol)]
            cover = P["cover"]

            def closed_curve(dx):
                u = max(-1.0, min(1.0, dx / A))
                return ez - 0.0 * B + P["arch"] * (1 - u * u) - 0.004

            def lid_edge(dx):
                top = ez + top_ell(dx, A, B) * (1 - 0.0)
                if abs(dx) > A:
                    top = ez
                c = max(-0.2, cover)
                return top + (closed_curve(dx) - top) * c - (0.0 if c >= 0 else 0.0)

            def low_edge(dx):
                bot = ez - top_ell(dx, A, B) - 0.0015 if abs(dx) <= A else ez
                r = P["rise"]
                return bot + (closed_curve(dx) + 0.0006 - bot) * r

            top_z = ez + B + 0.035
            rows = []
            for rr in range(4):
                row = []
                for dx in dxs:
                    e = lid_edge(dx)
                    z = top_z + (e - top_z) * (rr / 3.0)
                    row.append((ex + dx, z))
                rows.append(row)
            pts = [p for row in rows for p in row]
            out.append((f"lid_up_{sn}", "skin", 8, pts, grid_faces(4, ncol), 0))
            bot_z = ez - B - 0.035
            rows = []
            for rr in range(4):
                row = []
                for dx in dxs:
                    e = low_edge(dx)
                    z = bot_z + (e - bot_z) * (rr / 3.0)
                    row.append((ex + dx, z))
                rows.append(row)
            pts = [p for row in rows for p in row]
            out.append((f"lid_low_{sn}", "skin", 8, pts, grid_faces(4, ncol), 0))
            # --- linea delle ciglia superiore (con codina verso l'esterno)
            ncl = 14
            lo = -A * 1.03 if side == 1 else -A * 1.32
            hi = A * 1.32 if side == 1 else A * 1.03
            lpts_lo, lpts_hi = [], []
            for i in range(ncl):
                dx = lo + (hi - lo) * i / (ncl - 1)
                ou = side * dx / A  # 1 = angolo esterno
                e = lid_edge(dx if abs(dx) <= A else (A if dx > 0 else -A))
                e_in = lid_edge(max(-A, min(A, dx)))
                th = P["lash"] * (0.55 + 0.45 * math.sin(math.pi * max(0.0, min(1.0, (ou + 1.0) / 2.0))))
                if ou > 1.0:
                    k = (ou - 1.0) / 0.32
                    e_in = lid_edge(side * A) + k * 0.016 * (1 if cover < 0.9 else 0.5)
                    th = P["lash"] * 0.9 * (1 - k * 0.85)
                    z0 = e_in
                else:
                    z0 = e_in
                lpts_lo.append((ex + dx, z0 - 0.0008))
                lpts_hi.append((ex + dx, z0 + th))
            pts = lpts_lo + lpts_hi
            f = [(i, i + 1, ncl + i + 1, ncl + i) for i in range(ncl - 1)]
            out.append((f"lash_{sn}", "face_lash", 9, pts, f, 0))
            # --- sopracciglio
            nbr = 7
            bz = ez + B + 0.040 + P["brow_up"]
            tilt = P["brow_tilt"]
            bpts_lo, bpts_hi = [], []
            for i in range(nbr):
                t = i / (nbr - 1)  # 0 interno -> 1 esterno
                u = -0.045 + 0.097 * t + P["brow_in"] * (1 - t)
                dx = side * u + side * 0.0  # offset dall'asse dell'occhio
                # il centro del sopracciglio sta a x = ex + side*0.004
                cx = ex + side * (0.006 + u)
                z = bz + P["brow_curve"] * (1 - (2 * t - 1) ** 2) + tilt * u * 1.0
                th = 0.0085 * (1 - 0.55 * t)
                bpts_lo.append((cx, z - th / 2))
                bpts_hi.append((cx, z + th / 2))
            if side == -1:
                bpts_lo.reverse()
                bpts_hi.reverse()
            pts = bpts_lo + bpts_hi
            f = [(i, i + 1, nbr + i + 1, nbr + i) for i in range(nbr - 1)]
            out.append((f"brow_{sn}", "face_brow", 9, pts, f, 0))
            # --- guancia
            bs = P["blush"]
            pts, f = ellipse_patch(side * 0.142, self.ez - 0.062, 0.024 * bs, 0.0125 * bs, 10, 1)
            out.append((f"blush_{sn}", "face_blush", 10, pts, f, 0))
        # --- bocca
        w, op, sm = P["m_w"], P["m_open"], P["m_smile"]
        mz = self.mz + P["m_z"]
        nc = 11
        thick = 0.0042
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
        # lingua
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
        return out

    # --- costruzione oggetto
    def build(self, name="face"):
        keys = list(EXPR.keys())
        per_key = {}
        for k in keys:
            per_key[k] = self.build_parts(params(k))
        base = per_key["neutral"]
        bm = bmesh.new()
        slot = {}
        mat_list = []
        offsets = []  # (start index, count) per parte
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
        # orientamento: verso l'esterno rispetto al centro della testa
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
        # shape key
        ob.shape_key_add(name="Basis", from_mix=False)
        for k in keys[1:]:
            sk = ob.shape_key_add(name=k, from_mix=False)
            idx = 0
            for (nm, mname, layer, pts, faces, push), (st, cnt) in zip(per_key[k], offsets):
                for i, (x, z) in enumerate(pts):
                    p, n = self.project(x, z, layer, push)
                    sk.data[st + i].co = p
            sk.value = 0.0
        # normali personalizzate = normale liscia della testa (le patch di pelle si fondono con la testa)
        nrm = []
        for v in me.vertices:
            d = v.co - self.C
            nrm.append(Vector((d.x / self.R[0] ** 2, d.y / self.R[1] ** 2, d.z / self.R[2] ** 2)).normalized())
        me.normals_split_custom_set_from_vertices(nrm)
        return ob
