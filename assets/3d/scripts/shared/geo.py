"""Utility geometriche (bmesh) condivise: tubi con sezione ellittica, cube-sphere, patch.
Tutta la geometria e' a quad (tranne i tappi) per avere loop puliti sulle articolazioni."""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree


def V(*a):
    return Vector(a)


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def make_object(name, bm, collection, materials=(), smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    for m in materials:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    collection.objects.link(ob)
    return ob


def _frames(pts, up=None):
    n = len(pts)
    T = []
    for i in range(n):
        a = pts[max(i - 1, 0)]
        b = pts[min(i + 1, n - 1)]
        t = (b - a)
        t.normalize()
        T.append(t)
    if up is None:
        up = Vector((0, 1, 0)) if abs(T[0].y) < 0.9 else Vector((1, 0, 0))
    N = []
    n0 = up - T[0] * up.dot(T[0])
    n0.normalize()
    N.append(n0)
    for i in range(1, n):
        ni = N[-1] - T[i] * N[-1].dot(T[i])
        ni.normalize()
        N.append(ni)
    return T, N


def tube(bm, pts, radii, seg=12, caps=("flat", "flat"), up=None, twist=0.0, mat=0, closed=False):
    """Tubo lungo una polilinea. radii: float o (rx, ry) per anello (rx lungo N, ry lungo B).
    caps: 'flat' | 'round' | 'none' per (inizio, fine). Restituisce la lista dei vertici."""
    pts = [Vector(p) for p in pts]
    T, N = _frames(pts, up)
    rings = []
    allv = []
    for i, p in enumerate(pts):
        r = radii[i]
        rx, ry = (r, r) if not isinstance(r, (tuple, list)) else r
        B = T[i].cross(N[i])
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg + twist
            v = p + N[i] * (rx * math.cos(a)) + B * (ry * math.sin(a))
            ring.append(bm.verts.new(v))
        rings.append(ring)
        allv += ring
    nseg = len(pts) if closed else len(pts) - 1
    for i in range(nseg):
        j = (i + 1) % len(pts)
        for k in range(seg):
            k2 = (k + 1) % seg
            f = bm.faces.new((rings[i][k], rings[i][k2], rings[j][k2], rings[j][k]))
            f.material_index = mat
    if closed:
        return allv
    for end, style in ((0, caps[0]), (-1, caps[1])):
        if style == "none":
            continue
        ring = rings[end]
        idx = 0 if end == 0 else len(pts) - 1
        c = pts[idx]
        t = T[idx]
        r = radii[idx]
        rmax = max(r) if isinstance(r, (tuple, list)) else r
        if style == "round":
            # anello ridotto + centro spostato: calotta
            sgn = -1 if end == 0 else 1
            ring2 = []
            for k in range(seg):
                v = ring[k].co
                ring2.append(bm.verts.new(c + (v - c) * 0.62 + t * sgn * rmax * 0.55))
            allv += ring2
            for k in range(seg):
                k2 = (k + 1) % seg
                q = (ring[k], ring[k2], ring2[k2], ring2[k]) if end == -1 else (ring[k2], ring[k], ring2[k], ring2[k2])
                f = bm.faces.new(q)
                f.material_index = mat
            ring = ring2
            cc = bm.verts.new(c + t * sgn * rmax * 0.8)
            allv.append(cc)
        else:
            cc = bm.verts.new(c)
            allv.append(cc)
        for k in range(seg):
            k2 = (k + 1) % seg
            tri = (ring[k], ring[k2], cc) if end == -1 else (ring[k2], ring[k], cc)
            f = bm.faces.new(tri)
            f.material_index = mat
    return allv


def cubesphere(bm, center, radii, res=10, deform=None, mat=0):
    """Sfera da cubo suddiviso: solo quad, nessun polo a 5+ spigoli."""
    center = Vector(center)
    verts = {}
    def key(p):
        return (round(p[0], 5), round(p[1], 5), round(p[2], 5))
    faces = []
    n = res
    for axis in range(3):
        for sign in (-1, 1):
            grid = []
            for i in range(n + 1):
                row = []
                for j in range(n + 1):
                    u = -1 + 2 * i / n
                    v = -1 + 2 * j / n
                    p = [0, 0, 0]
                    p[axis] = sign
                    p[(axis + 1) % 3] = u
                    p[(axis + 2) % 3] = v
                    x, y, z = p
                    # mappa cubo -> sfera (formula a bassa distorsione)
                    sx = x * math.sqrt(1 - y * y / 2 - z * z / 2 + y * y * z * z / 3)
                    sy = y * math.sqrt(1 - z * z / 2 - x * x / 2 + z * z * x * x / 3)
                    sz = z * math.sqrt(1 - x * x / 2 - y * y / 2 + x * x * y * y / 3)
                    d = Vector((sx, sy, sz))
                    pos = Vector((d.x * radii[0], d.y * radii[1], d.z * radii[2]))
                    if deform:
                        pos = deform(d, pos)
                    pos = pos + center
                    k = key(pos)
                    if k not in verts:
                        verts[k] = bm.verts.new(pos)
                    row.append(verts[k])
                grid.append(row)
            for i in range(n):
                for j in range(n):
                    q = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]
                    # orientamento verso l'esterno
                    nrm = (q[1].co - q[0].co).cross(q[3].co - q[0].co)
                    mid = (q[0].co + q[2].co) / 2 - center
                    if nrm.dot(mid) < 0:
                        q.reverse()
                    try:
                        f = bm.faces.new(q)
                        f.material_index = mat
                    except ValueError:
                        pass
    bm.verts.ensure_lookup_table()
    return list(verts.values())


def grid_patch(bm, rows_pts, mat=0, flip=False):
    """rows_pts: lista di righe, ognuna lista di Vector. Crea quad tra righe adiacenti."""
    vv = [[bm.verts.new(p) for p in row] for row in rows_pts]
    faces = []
    for i in range(len(vv) - 1):
        for j in range(len(vv[i]) - 1):
            q = [vv[i][j], vv[i][j + 1], vv[i + 1][j + 1], vv[i + 1][j]]
            if flip:
                q.reverse()
            f = bm.faces.new(q)
            f.material_index = mat
            faces.append(f)
    return vv, faces


def bvh_from_object(ob):
    deps = bpy.context.evaluated_depsgraph_get()
    me = ob.evaluated_get(deps).to_mesh()
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.transform(ob.matrix_world)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


def tri_count(ob):
    me = ob.data
    me.calc_loop_triangles()
    return len(me.loop_triangles)
