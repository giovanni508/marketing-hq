"""Primitive d'ambiente per la Caverna realistica (v3): estende envgeo.Piece con
- UV automatiche in metri reali (proiezione a scatola per faccia, scala per materiale -> texel density costante)
  per tutte le facce senza UV esplicite; le facce con UV esplicite (schermi 0-1) restano intatte;
- tubi lungo percorsi (cavi, tubazioni), cavi a catenaria, anelli tubolari, cilindri orientati;
- smooth shading per faccia scelto per materiale (cilindri lisci, scatole piatte)."""
import math
import bmesh
import bpy
from mathutils import Vector, Matrix
from .envgeo import Piece

# metri coperti da una ripetizione della texture (per set)
TILE = {"rock": 4.0, "concrete": 3.0, "floor": 4.0, "paint": 1.6, "steel": 1.0, "panel": 2.0, "grate": 1.0, "hazard": 0.6}


class PieceR(Piece):
    def __init__(self, name, coll, tile_of=None):
        super().__init__(name, coll)
        self.explicit = set()
        self.smooth_faces = set()
        self.tile_of = tile_of or (lambda m: 2.0)

    def _face(self, vs, mat, uvs=None, smooth=False):
        f = super()._face(vs, mat, uvs)
        if f is not None:
            if uvs:
                self.explicit.add(f)
            if smooth:
                self.smooth_faces.add(f)
        return f

    # --- primitive aggiuntive
    def cyl_axis(self, a, b, r, mat, seg=10, caps=True, r2=None, smooth=True):
        """Cilindro da a a b (raggio r -> r2)."""
        a, b = Vector(a), Vector(b)
        ax = (b - a)
        L = ax.length
        if L < 1e-6:
            return
        d = ax / L
        u = d.cross(Vector((0, 0, 1)) if abs(d.z) < 0.95 else Vector((1, 0, 0))).normalized()
        w = d.cross(u)
        r2 = r if r2 is None else r2
        ra = [self.bm.verts.new(a + (u * math.cos(2 * math.pi * k / seg) + w * math.sin(2 * math.pi * k / seg)) * r) for k in range(seg)]
        rb = [self.bm.verts.new(b + (u * math.cos(2 * math.pi * k / seg) + w * math.sin(2 * math.pi * k / seg)) * r2) for k in range(seg)]
        for k in range(seg):
            k2 = (k + 1) % seg
            self._face([ra[k], ra[k2], rb[k2], rb[k]], mat, smooth=smooth)
        if caps:
            self._face(list(reversed(ra)), mat)
            self._face(rb, mat)

    def tube_path(self, pts, r, mat, seg=8, caps=True):
        """Tubo liscio lungo una polilinea (trasporto parallelo dei telai)."""
        pts = [Vector(p) for p in pts]
        n = len(pts)
        T = []
        for i in range(n):
            t = pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]
            T.append(t.normalized())
        up = Vector((0, 0, 1)) if abs(T[0].z) < 0.95 else Vector((1, 0, 0))
        N = (up - T[0] * up.dot(T[0])).normalized()
        rings = []
        for i in range(n):
            if i:
                N = (N - T[i] * N.dot(T[i])).normalized()
            B = T[i].cross(N)
            rings.append([self.bm.verts.new(pts[i] + (N * math.cos(2 * math.pi * k / seg) + B * math.sin(2 * math.pi * k / seg)) * r) for k in range(seg)])
        for i in range(n - 1):
            for k in range(seg):
                k2 = (k + 1) % seg
                self._face([rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]], mat, smooth=True)
        if caps:
            self._face(list(reversed(rings[0])), mat)
            self._face(rings[-1], mat)

    def catenary(self, a, b, sag, r, mat, n=10, seg=6):
        a, b = Vector(a), Vector(b)
        pts = []
        for i in range(n + 1):
            t = i / n
            p = a.lerp(b, t)
            p.z -= sag * 4 * t * (1 - t)
            pts.append(p)
        self.tube_path(pts, r, mat, seg=seg)

    def ring_tube(self, c, R, r, z, mat, seg_r=48, seg=6, a0=0.0, a1=360.0, rx=None, ry=None):
        rx = rx or R
        ry = ry or R
        full = abs(a1 - a0) >= 359.9
        n = seg_r if full else max(2, int(seg_r * (a1 - a0) / 360.0)) + 1
        pts = []
        for i in range(n):
            a = math.radians(a0 + (a1 - a0) * i / (n if full else n - 1))
            pts.append(Vector((c[0] + rx * math.cos(a), c[1] + ry * math.sin(a), z)))
        if full:
            pts.append(pts[0])
        self.tube_path(pts, r, mat, seg=seg, caps=not full)

    # --- UV e chiusura
    def finish(self, materials, smooth=False):
        uv = self.uv
        for f in self.bm.faces:
            if f in self.explicit:
                continue
            m = self.mats[f.material_index]
            s = self.tile_of(m)
            f.normal_update()
            n = f.normal
            ax = max(range(3), key=lambda i: abs(n[i]))
            for l in f.loops:
                p = l.vert.co
                if ax == 2:
                    u, v = p.x, p.y * (1 if n.z > 0 else -1)
                elif ax == 0:
                    u, v = p.y * (1 if n.x > 0 else -1), p.z
                else:
                    u, v = -p.x * (1 if n.y > 0 else -1), p.z
                l[uv].uv = (u / s, v / s)
        smooth_set = set(self.smooth_faces)
        me = bpy.data.meshes.new(self.name)
        idx_smooth = {f.index for f in self.bm.faces if f in smooth_set} if smooth_set else set()
        self.bm.faces.index_update()
        idx_smooth = {f.index for f in self.bm.faces if f in smooth_set}
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(materials[m])
        for p in me.polygons:
            p.use_smooth = smooth or p.index in idx_smooth
        ob = bpy.data.objects.new(self.name, me)
        self.coll.objects.link(ob)
        return ob
