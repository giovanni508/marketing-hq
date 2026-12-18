"""Scena di render: luci, camera, mondo, Freestyle (contorni a spessore costante in pixel)."""
import math
import bpy
from mathutils import Vector


def look_at(obj, target):
    d = Vector(target) - obj.location
    obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def setup_engine(scene, w, h, samples=32):
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = w, h
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = False
    ee = scene.eevee
    ee.taa_render_samples = samples
    try:
        ee.use_shadows = True
    except Exception:
        pass
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.display_settings.display_device = "sRGB"


def set_world(scene, color=(0.55, 0.56, 0.62), strength=1.0, ambient=(0.20, 0.20, 0.26), ambient_strength=1.0):
    """Sfondo visibile `color`, ma illuminazione ambientale scura e separata (raggi non-camera)."""
    w = scene.world or bpy.data.worlds.new("W")
    scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg1 = nt.nodes.new("ShaderNodeBackground")
    bg2 = nt.nodes.new("ShaderNodeBackground")
    lp = nt.nodes.new("ShaderNodeLightPath")
    mix = nt.nodes.new("ShaderNodeMixShader")
    bg1.inputs["Color"].default_value = (*color, 1)
    bg1.inputs["Strength"].default_value = strength
    bg2.inputs["Color"].default_value = (*ambient, 1)
    bg2.inputs["Strength"].default_value = ambient_strength
    nt.links.new(lp.outputs["Is Camera Ray"], mix.inputs["Fac"])
    nt.links.new(bg2.outputs["Background"], mix.inputs[1])
    nt.links.new(bg1.outputs["Background"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])


def add_sun(name, rot_deg, strength, color=(1, 0.97, 0.92), angle_deg=1.5, coll=None, shadow=False):
    ld = bpy.data.lights.new(name, "SUN")
    ld.energy = strength
    ld.color = color
    ld.angle = math.radians(angle_deg)
    ld.use_shadow = shadow
    ob = bpy.data.objects.new(name, ld)
    (coll or bpy.context.scene.collection).objects.link(ob)
    ob.rotation_euler = [math.radians(a) for a in rot_deg]
    return ob


def add_camera(name, loc, target, lens=70, ortho=None, coll=None):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.clip_start, cd.clip_end = 0.05, 200
    if ortho:
        cd.type = "ORTHO"
        cd.ortho_scale = ortho
    ob = bpy.data.objects.new(name, cd)
    (coll or bpy.context.scene.collection).objects.link(ob)
    ob.location = loc
    look_at(ob, target)
    return ob


def _style(ls, color, thickness, smooth=True, min_len=5.0):
    st = ls.linestyle
    st.color = color
    st.thickness = thickness
    st.thickness_position = "CENTER"
    st.caps = "ROUND"
    st.use_chaining = True
    st.use_length_min = True
    st.length_min = min_len
    if smooth and not any(m.type == "BEZIER_CURVE" for m in st.geometry_modifiers):
        bz = st.geometry_modifiers.new(name="smooth", type="BEZIER_CURVE")
        bz.error = 1.2
    return st


def enable_freestyle(scene, thickness_px, color=(0.0185, 0.0103, 0.0295), exclude_collection=None, crease=118,
                     inner_px=None, material_boundary=True):
    """Contorni a spessore costante in pixel (v2): due set di linee.
    - `outer`: contorno esterno della silhouette (thickness_px, il piu' spesso)
    - `inner`: silhouette interne, bordi, pieghe nette e confini di materiale (inner_px, ~40% dell'esterno)
    Colore: inchiostro scuro tinto (palette `ink`), non nero puro."""
    scene.render.use_freestyle = True
    scene.render.line_thickness_mode = "ABSOLUTE"
    scene.render.line_thickness = 1.0
    if inner_px is None:
        inner_px = thickness_px * 0.42
    vl = scene.view_layers[0]
    fs = vl.freestyle_settings
    fs.crease_angle = math.radians(crease)
    try:
        fs.use_smoothness = False
    except Exception:
        pass
    for ls in list(fs.linesets):
        fs.linesets.remove(ls)
    def base(name):
        ls = fs.linesets.new(name)
        for k in ("select_silhouette", "select_border", "select_crease", "select_contour", "select_external_contour",
                  "select_material_boundary", "select_edge_mark", "select_suggestive_contour", "select_ridge_valley"):
            setattr(ls, k, False)
        ls.visibility = "VISIBLE"
        if exclude_collection is not None:
            ls.select_by_collection = True
            ls.collection = exclude_collection
            ls.collection_negation = "EXCLUSIVE"
        return ls
    inner = base("inner")
    inner.select_silhouette = True
    inner.select_border = True
    inner.select_crease = True
    inner.select_contour = True
    inner.select_material_boundary = material_boundary
    inner.select_edge_mark = True
    _style(inner, color, inner_px)
    outer = base("outer")
    outer.select_external_contour = True
    _style(outer, color, thickness_px, min_len=2.0)
    return outer


def render_to(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
