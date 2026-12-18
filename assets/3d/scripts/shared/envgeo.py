"""Primitive per l'ambiente (bmesh): box con rotazione, cilindri, anelli piatti, quad schermo con UV 0-1.
Un `Piece` raccoglie geometria per piu' materiali in un unico oggetto."""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix


class Piece:
    def __init__(self, name, coll):
        self.name = name
        self.coll = coll
        self.bm = bmesh.new()
        self.mats = []
        self.uv = self.bm.loops.layers.uv.new("UVMap")

    def mi(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _face(self, vs, mat, uvs=None):
        try:
            f = self.bm.faces.new(vs)
        except ValueError:
            return None
        f.material_index = self.mi(mat)
        if uvs:
            for l, c in zip(f.loops, uvs):
                l[self.uv].uv = c
        return f

    def box(self, c, size, mat, rz=0.0, tilt=0.0, bevel=0.0):
        """c: centro, size: (x,y,z), rz: rotazione attorno a Z, tilt: rotazione attorno a X locale (gradi)."""
        hx, hy, hz = size[0] / 2, size[1] / 2, size[2] / 2
        pts = [Vector((sx * hx, sy * hy, sz * hz)) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
        M = Matrix.Translation(c) @ Matrix.Rotation(math.radians(rz), 4, "Z") @ Matrix.Rotation(math.radians(tilt), 4, "X")
        vs = [self.bm.verts.new(M @ p) for p in pts]
        idx = lambda sx, sy, sz: ((sx > 0) * 4 + (sy > 0) * 2 + (sz > 0))
        quads = [((-1, -1, -1), (-1, 1, -1), (-1, 1, 1), (-1, -1, 1)), ((1, -1, -1), (1, -1, 1), (1, 1, 1), (1, 1, -1)),
                 ((-1, -1, -1), (-1, -1, 1), (1, -1, 1), (1, -1, -1)), ((-1, 1, -1), (1, 1, -1), (1, 1, 1), (-1, 1, 1)),
                 ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1)), ((-1, -1, 1), (-1, 1, 1), (1, 1, 1), (1, -1, 1))]
        for q in quads:
            self._face([vs[idx(*p)] for p in q], mat)

    def cyl(self, c, r, h, mat, seg=12, r2=None, cap_top=True, cap_bot=True, rz=0.0):
        r2 = r if r2 is None else r2
        M = Matrix.Translation(c) @ Matrix.Rotation(math.radians(rz), 4, "Z")
        b = [self.bm.verts.new(M @ Vector((r * math.cos(2 * math.pi * k / seg), r * math.sin(2 * math.pi * k / seg), -h / 2))) for k in range(seg)]
        t = [self.bm.verts.new(M @ Vector((r2 * math.cos(2 * math.pi * k / seg), r2 * math.sin(2 * math.pi * k / seg), h / 2))) for k in range(seg)]
        for k in range(seg):
            k2 = (k + 1) % seg
            self._face([b[k], b[k2], t[k2], t[k]], mat)
        if cap_top and r2 > 0:
            self._face(t[::-1], mat)
        if cap_bot and r > 0:
            self._face(b, mat)

    def annulus(self, c, r0, r1, z, mat, seg=48, a0=0.0, a1=360.0):
        n = max(2, int(seg * (a1 - a0) / 360.0) + 1)
        for i in range(n - 1):
            ang0 = math.radians(a0 + (a1 - a0) * i / (n - 1))
            ang1 = math.radians(a0 + (a1 - a0) * (i + 1) / (n - 1))
            v = [self.bm.verts.new(Vector((c[0] + r * math.cos(a), c[1] + r * math.sin(a), z))) for r, a in ((r0, ang0), (r1, ang0), (r1, ang1), (r0, ang1))]
            self._face(v, mat)

    def disc(self, c, r, z, mat, seg=24):
        vs = [self.bm.verts.new(Vector((c[0] + r * math.cos(2 * math.pi * k / seg), c[1] + r * math.sin(2 * math.pi * k / seg), z))) for k in range(seg)]
        self._face(vs, mat)

    def quad_uv(self, p0, p1, p2, p3, mat, flip=False):
        """Quad con UV piene 0-1: p0 basso-sx, p1 basso-dx, p2 alto-dx, p3 alto-sx (visto da davanti)."""
        vs = [self.bm.verts.new(Vector(p)) for p in (p0, p1, p2, p3)]
        uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
        if flip:
            vs.reverse()
            uvs.reverse()
        self._face(vs, mat, uvs)

    def curved_screen(self, radius, a0, a1, z0, z1, mat, cols=24, rows=3, center=(0, 0), inward=True):
        """Superficie cilindrica con UV 0-1 (u lungo l'arco, v in altezza); rivolta verso il centro."""
        grid = []
        for r in range(rows + 1):
            row = []
            for c in range(cols + 1):
                a = math.radians(a1 + (a0 - a1) * c / cols)  # u cresce da sinistra a destra visti dal centro (verso nord)
                z = z0 + (z1 - z0) * r / rows
                row.append((self.bm.verts.new(Vector((center[0] + radius * math.cos(a), center[1] + radius * math.sin(a), z))), c / cols, r / rows))
            grid.append(row)
        for r in range(rows):
            for c in range(cols):
                q = [grid[r][c], grid[r][c + 1], grid[r + 1][c + 1], grid[r + 1][c]]
                # orientamento: normale verso il centro
                n = (q[1][0].co - q[0][0].co).cross(q[3][0].co - q[0][0].co)
                mid = (q[0][0].co + q[2][0].co) / 2
                toward = Vector((center[0], center[1], mid.z)) - mid
                if (n.dot(toward) > 0) != inward:
                    q.reverse()
                self._face([x[0] for x in q], mat, [(x[1], x[2]) for x in q])

    def finish(self, materials, smooth=False):
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(materials[m])
        for p in me.polygons:
            p.use_smooth = smooth
        ob = bpy.data.objects.new(self.name, me)
        self.coll.objects.link(ob)
        return ob
