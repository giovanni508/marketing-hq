"""Effetti d'atmosfera leggibili anche nel GLB (senza post-processing): coni di luce e foschia come mesh
emissive ADDITIVE con dissolvenza nel colore di vertice `fx_alpha` (COLOR_0 nel glTF: alpha = intensita').

Contratto per l'app (R3F): materiali con `extras.kind = "additive"` ->
  new MeshBasicMaterial({ color, vertexColors: true, transparent: true, blending: AdditiveBlending,
                          depthWrite: false, side: DoubleSide, opacity: extras.intensity })
Nel render Blender lo stesso effetto e' Emission + Transparent (Add Shader), metodo BLENDED."""
import math
import bpy
import bmesh
from mathutils import Vector
from .toon import hex_to_rgb

ATTR = "fx_alpha"


def additive_material(name, color_hex, intensity=1.0):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    rgb = hex_to_rgb(color_hex)
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = color_hex
    mat["kind"] = "additive"
    mat["intensity"] = intensity
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = ATTR
    emi = nt.nodes.new("ShaderNodeEmission")
    emi.inputs["Color"].default_value = (*rgb, 1)
    mul = nt.nodes.new("ShaderNodeMath"); mul.operation = "MULTIPLY"; mul.inputs[1].default_value = intensity
    nt.links.new(attr.outputs["Alpha"], mul.inputs[0])
    nt.links.new(mul.outputs[0], emi.inputs["Strength"])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    add = nt.nodes.new("ShaderNodeAddShader")
    nt.links.new(tr.outputs["BSDF"], add.inputs[0])
    nt.links.new(emi.outputs["Emission"], add.inputs[1])
    nt.links.new(add.outputs["Shader"], out.inputs["Surface"])
    try:
        mat.surface_render_method = "BLENDED"
    except Exception:
        pass
    mat.use_backface_culling = False
    try:
        mat.use_transparency_overlap = True
    except Exception:
        pass
    return mat


class FX:
    """Raccoglie geometria additiva per piu' materiali in un unico oggetto (poche draw call)."""

    def __init__(self, name, coll):
        self.name, self.coll = name, coll
        self.bm = bmesh.new()
        self.col = self.bm.loops.layers.float_color.new(ATTR)
        self.alpha = {}
        self.mats = []

    def _mi(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _v(self, p, a):
        v = self.bm.verts.new(p)
        self.alpha[v] = a
        return v

    def _f(self, vs, mat):
        f = self.bm.faces.new(vs)
        f.material_index = self._mi(mat)
        for l in f.loops:
            a = self.alpha[l.vert]
            l[self.col] = (a, a, a, a)
        return f

    def cone(self, top, bottom, r_top, r_bot, mat, seg=16, a_top=0.55, a_bot=0.0, rings=3, pool=True, a_pool=0.45):
        """Cono di luce da `top` a `bottom` (apertura verso il basso), opzionale chiazza di luce a terra."""
        top, bottom = Vector(top), Vector(bottom)
        axis = (bottom - top)
        L = axis.length
        d = axis.normalized()
        u = d.cross(Vector((0, 0, 1)) if abs(d.z) < 0.99 else Vector((1, 0, 0))).normalized()
        w = d.cross(u).normalized()
        rows = []
        for i in range(rings + 1):
            t = i / rings
            r = r_top + (r_bot - r_top) * t
            a = a_top + (a_bot - a_top) * t ** 0.8
            c = top + axis * t
            rows.append([self._v(c + (u * math.cos(2 * math.pi * k / seg) + w * math.sin(2 * math.pi * k / seg)) * r, a) for k in range(seg)])
        for i in range(rings):
            for k in range(seg):
                k2 = (k + 1) % seg
                self._f([rows[i][k], rows[i][k2], rows[i + 1][k2], rows[i + 1][k]], mat)
        if pool:
            self.disc(bottom + Vector((0, 0, 0.02)), r_bot * 1.05, mat, a_center=a_pool, seg=seg)

    def disc(self, c, r, mat, a_center=0.4, seg=24, rings=3):
        c = Vector(c)
        cv = self._v(c, a_center)
        prev = None
        for i in range(1, rings + 1):
            t = i / rings
            ring = [self._v(c + Vector((math.cos(2 * math.pi * k / seg), math.sin(2 * math.pi * k / seg), 0)) * r * t, a_center * (1 - t) ** 1.3) for k in range(seg)]
            for k in range(seg):
                k2 = (k + 1) % seg
                if prev is None:
                    self._f([cv, ring[k], ring[k2]], mat)
                else:
                    self._f([prev[k], prev[k2], ring[k2], ring[k]], mat)
            prev = ring

    def sphere(self, c, r, mat, a=0.3, seg=12, rows=6):
        """Globo olografico (solo superficie, alpha costante)."""
        c = Vector(c)
        grid = []
        for i in range(rows + 1):
            th = math.pi * i / rows - math.pi / 2
            grid.append([self._v(c + Vector((math.cos(th) * math.cos(2 * math.pi * k / seg), math.cos(th) * math.sin(2 * math.pi * k / seg), math.sin(th))) * r, a) for k in range(seg)])
        for i in range(rows):
            for k in range(seg):
                k2 = (k + 1) % seg
                try:
                    self._f([grid[i][k], grid[i][k2], grid[i + 1][k2], grid[i + 1][k]], mat)
                except ValueError:
                    pass

    def finish(self):
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        ca = me.color_attributes.get(ATTR)
        if ca is not None:
            me.color_attributes.active_color = ca
            try:
                me.color_attributes.render_color_index = me.color_attributes.active_color_index
            except Exception:
                pass
        ob = bpy.data.objects.new(self.name, me)
        self.coll.objects.link(ob)
        ob["fx"] = "additive"
        ob.visible_shadow = False
        return ob
