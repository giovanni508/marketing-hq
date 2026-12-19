"""Impaginazione 2D dentro Blender (Eevee): piani con immagini, rettangoli, cerchi e testo.
Coordinate in pixel con origine in alto a sinistra; 1 px = 0.001 unita'. Nessuna dipendenza esterna."""
import math
import bpy
import bmesh
from mathutils import Vector
from .toon import hex_to_rgb

U = 0.001


def _emission_mat(name, color_hex=None, image=None, alpha=False, strength=1.0, color_rgba=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emi = nt.nodes.new("ShaderNodeEmission")
    emi.inputs["Strength"].default_value = strength
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        tex.interpolation = "Linear"
        tex.extension = "CLIP"
        nt.links.new(tex.outputs["Color"], emi.inputs["Color"])
        if alpha:
            tr = nt.nodes.new("ShaderNodeBsdfTransparent")
            mix = nt.nodes.new("ShaderNodeMixShader")
            nt.links.new(tex.outputs["Alpha"], mix.inputs["Fac"])
            nt.links.new(tr.outputs["BSDF"], mix.inputs[1])
            nt.links.new(emi.outputs["Emission"], mix.inputs[2])
            nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
            mat.surface_render_method = "BLENDED"
            return mat
    else:
        rgb = hex_to_rgb(color_hex)
        emi.inputs["Color"].default_value = (*rgb, 1)
        if color_rgba:
            emi.inputs["Color"].default_value = color_rgba
    nt.links.new(emi.outputs["Emission"], out.inputs["Surface"])
    return mat


class Sheet:
    def __init__(self, w, h, bg_hex="#ECEAF0"):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.scn = bpy.context.scene
        self.w, self.h = w, h
        s = self.scn
        s.render.engine = "BLENDER_EEVEE"
        s.render.resolution_x, s.render.resolution_y = w, h
        s.render.resolution_percentage = 100
        s.render.image_settings.file_format = "PNG"
        s.render.image_settings.color_mode = "RGB"
        s.view_settings.view_transform = "Standard"
        s.view_settings.look = "None"
        s.eevee.taa_render_samples = 16
        cd = bpy.data.cameras.new("cam")
        cd.type = "ORTHO"
        cd.ortho_scale = max(w, h) * U   # la scala ortografica vale sul lato piu' lungo (tavole verticali)
        cd.clip_start, cd.clip_end = 0.01, 100
        cam = bpy.data.objects.new("cam", cd)
        s.collection.objects.link(cam)
        cam.location = (0, 0, 10)
        s.camera = cam
        self.z = 0.0
        self.rect(0, 0, w, h, bg_hex)

    def _pos(self, x, y):
        return (x - self.w / 2) * U, (self.h / 2 - y) * U

    def _next_z(self):
        self.z += 0.0005
        return self.z

    def rect(self, x, y, w, h, color_hex, radius=0):
        bm = bmesh.new()
        if radius <= 0:
            bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
            for v in bm.verts:
                v.co.x *= w * U
                v.co.y *= h * U
        else:
            r = radius * U
            hw, hh = w * U / 2, h * U / 2
            pts = []
            for cx, cy, a0 in ((hw - r, hh - r, 0), (-hw + r, hh - r, 90), (-hw + r, -hh + r, 180), (hw - r, -hh + r, 270)):
                for k in range(9):
                    a = math.radians(a0 + 90 * k / 8)
                    pts.append(Vector((cx + r * math.cos(a), cy + r * math.sin(a), 0)))
            vs = [bm.verts.new(p) for p in pts]
            bm.faces.new(vs)
        me = bpy.data.meshes.new("r")
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new("rect", me)
        self.scn.collection.objects.link(ob)
        px, py = self._pos(x + w / 2, y + h / 2)
        ob.location = (px, py, self._next_z())
        me.materials.append(_emission_mat("m", color_hex))
        return ob

    def circle(self, cx, cy, r, color_hex):
        bm = bmesh.new()
        vs = [bm.verts.new(Vector((r * U * math.cos(2 * math.pi * k / 96), r * U * math.sin(2 * math.pi * k / 96), 0))) for k in range(96)]
        bm.faces.new(vs)
        me = bpy.data.meshes.new("c")
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new("circle", me)
        self.scn.collection.objects.link(ob)
        px, py = self._pos(cx, cy)
        ob.location = (px, py, self._next_z())
        me.materials.append(_emission_mat("m", color_hex))
        return ob

    def image(self, path, x, y, w=None, h=None, alpha=True):
        img = bpy.data.images.load(path)
        iw, ih = img.size
        w = w or iw
        h = h or (w * ih / iw)
        bm = bmesh.new()
        hw, hh = w * U / 2, h * U / 2
        vs = [bm.verts.new(Vector(p)) for p in ((-hw, -hh, 0), (hw, -hh, 0), (hw, hh, 0), (-hw, hh, 0))]
        f = bm.faces.new(vs)
        uv = bm.loops.layers.uv.new("UVMap")
        for l, c in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
            l[uv].uv = c
        me = bpy.data.meshes.new("i")
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new("image", me)
        self.scn.collection.objects.link(ob)
        px, py = self._pos(x + w / 2, y + h / 2)
        ob.location = (px, py, self._next_z())
        me.materials.append(_emission_mat("m", image=img, alpha=alpha))
        return ob

    def text(self, s, x, y, size_px, color_hex="#1B1424", align="LEFT", bold=False, spacing=1.0):
        cu = bpy.data.curves.new("t", "FONT")
        cu.body = s
        cu.size = size_px * U
        cu.align_x = align
        cu.align_y = "TOP"
        cu.space_line = spacing
        if bold:
            cu.offset = 0.0
            cu.extrude = 0.0
            cu.bevel_depth = size_px * U * 0.012
        ob = bpy.data.objects.new("text", cu)
        self.scn.collection.objects.link(ob)
        px, py = self._pos(x, y)
        ob.location = (px, py, self._next_z())
        cu.materials.append(_emission_mat("m", color_hex))
        return ob

    def render(self, path):
        self.scn.render.filepath = path
        bpy.ops.render.render(write_still=True)
