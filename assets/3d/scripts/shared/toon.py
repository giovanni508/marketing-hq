"""Materiali toon.

Due varianti:
- `toon_material(..., mode="nl")` (personaggi, v2): luce di chiave calcolata nello shader come N.L sulle normali
  di shading (quindi sulle normali personalizzate: volto da ellissoide, capelli dal guscio). Gradini costanti
  (2 o 3 toni), colore d'ombra tinto per materiale, rim light a bordo netto. Nessuna ombra proiettata, nessuna
  dipendenza dalle luci di Blender: il terminatore e' sempre pulito. La direzione della luce e il rim stanno nel
  gruppo di nodi condiviso `HQ_ToonLight` (vedi `set_toon_light`), che gli script di render orientano rispetto
  alla camera.
- `mode="lights"` (Caverna): Diffuse -> Shader to RGB -> Color Ramp, illuminata dalle luci (neon) della scena.

Per il glTF (che non supporta questi nodi) export_glb.py crea gemelli Principled con lo stesso colore base e
scrive in `extras` il colore d'ombra (`shade_hex`), la soglia e il numero di toni per MeshToonMaterial."""
import colorsys
import bpy
from mathutils import Vector

LIGHT_GROUP = "HQ_ToonLight"


def hex_to_rgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    # sRGB -> lineare
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


def rgb_to_hex(rgb):
    def enc(x):
        x = max(0.0, min(1.0, x))
        return x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055
    return "#%02X%02X%02X" % tuple(int(round(enc(c) * 255)) for c in rgb[:3])


def _ramp_colors(steps, shadow_tint, lit=1.0):
    t = shadow_tint
    if steps == 3:
        return [(0.0, (t[0] * t[0], t[1] * t[1], t[2] * t[2], 1)), (0.30, (t[0], t[1], t[2], 1)), (0.62, (lit, lit, lit, 1))]
    return [(0.0, (t[0], t[1], t[2], 1)), (0.5, (lit, lit, lit, 1))]


# ------------------------------------------------------------------ gruppo luce condiviso
def light_group():
    ng = bpy.data.node_groups.get(LIGHT_GROUP)
    if ng:
        return ng
    ng = bpy.data.node_groups.new(LIGHT_GROUP, "ShaderNodeTree")
    itf = ng.interface
    itf.new_socket("Key", in_out="OUTPUT", socket_type="NodeSocketVector")
    itf.new_socket("Rim", in_out="OUTPUT", socket_type="NodeSocketVector")
    itf.new_socket("RimColor", in_out="OUTPUT", socket_type="NodeSocketColor")
    itf.new_socket("RimStrength", in_out="OUTPUT", socket_type="NodeSocketFloat")
    out = ng.nodes.new("NodeGroupOutput")
    key = ng.nodes.new("ShaderNodeCombineXYZ"); key.name = "Key"
    rim = ng.nodes.new("ShaderNodeCombineXYZ"); rim.name = "Rim"
    rc = ng.nodes.new("ShaderNodeRGB"); rc.name = "RimColor"
    rs = ng.nodes.new("ShaderNodeValue"); rs.name = "RimStrength"
    nk = ng.nodes.new("ShaderNodeVectorMath"); nk.operation = "NORMALIZE"
    nr = ng.nodes.new("ShaderNodeVectorMath"); nr.operation = "NORMALIZE"
    ng.links.new(key.outputs[0], nk.inputs[0])
    ng.links.new(rim.outputs[0], nr.inputs[0])
    ng.links.new(nk.outputs["Vector"], out.inputs["Key"])
    ng.links.new(nr.outputs["Vector"], out.inputs["Rim"])
    ng.links.new(rc.outputs[0], out.inputs["RimColor"])
    ng.links.new(rs.outputs[0], out.inputs["RimStrength"])
    set_toon_light((-0.45, -0.75, 0.55), (0.8, 0.5, 0.3), (1.0, 0.93, 0.86), 0.55)
    return ng


def set_toon_light(key_dir, rim_dir=None, rim_color=None, rim_strength=None):
    """Direzioni in spazio mondo (verso la luce)."""
    ng = bpy.data.node_groups.get(LIGHT_GROUP)
    if ng is None:
        return
    k = Vector(key_dir).normalized()
    n = ng.nodes["Key"]
    n.inputs[0].default_value, n.inputs[1].default_value, n.inputs[2].default_value = k
    if rim_dir is not None:
        r = Vector(rim_dir).normalized()
        n = ng.nodes["Rim"]
        n.inputs[0].default_value, n.inputs[1].default_value, n.inputs[2].default_value = r
    if rim_color is not None:
        ng.nodes["RimColor"].outputs[0].default_value = (*rim_color[:3], 1)
    if rim_strength is not None:
        ng.nodes["RimStrength"].outputs[0].default_value = rim_strength


def set_toon_light_from_camera(cam, key_cam=(-0.55, 0.62, 0.56), rim_cam=(0.85, 0.25, -0.45), **kw):
    """Luce e rim espressi nello spazio camera (x destra, y su, z verso lo spettatore)."""
    R = cam.matrix_world.to_3x3().normalized()
    set_toon_light(R @ Vector(key_cam), R @ Vector(rim_cam), **kw)


# ------------------------------------------------------------------ materiali
def toon_material(name, color_hex, shadow_tint=(0.70, 0.66, 0.86), steps=2, backface_cull=False, light_boost=1.0,
                  lit=1.0, mode="nl", threshold=0.0, rim=1.0, image=None):
    """threshold: valore di N.L sotto il quale si entra nell'ombra (0 = terminatore geometrico; >0 = piu' ombra).
    steps=3 aggiunge un tono profondo per N.L < threshold - 0.55."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    rgb = hex_to_rgb(color_hex)
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = color_hex
    mat["kind"] = "toon"
    t = shadow_tint
    mat["shade_hex"] = rgb_to_hex((rgb[0] * t[0], rgb[1] * t[1], rgb[2] * t[2]))
    if steps == 3:
        mat["shade2_hex"] = rgb_to_hex((rgb[0] * t[0] ** 2, rgb[1] * t[1] ** 2, rgb[2] * t[2] ** 2))
    mat["lit_hex"] = rgb_to_hex(tuple(min(1.0, c * lit) for c in rgb))
    mat["toon_steps"] = steps
    mat["toon_threshold"] = threshold
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emi = nt.nodes.new("ShaderNodeEmission")
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    cr = ramp.color_ramp
    cr.interpolation = "CONSTANT"
    base_socket = mix.inputs["B"]
    mix.inputs["B"].default_value = (*rgb, 1)
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        tex.interpolation = "Linear"
        nt.links.new(tex.outputs["Color"], mix.inputs["B"])
        mat["texture"] = image.name
    if mode == "lights":
        s2r = nt.nodes.new("ShaderNodeShaderToRGB")
        dif = nt.nodes.new("ShaderNodeBsdfDiffuse")
        dif.inputs["Color"].default_value = (light_boost,) * 3 + (1,)
        stops = _ramp_colors(steps, shadow_tint, lit)
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for el, (pos, col) in zip(cr.elements, stops):
            el.position = pos
            el.color = col
        nt.links.new(dif.outputs["BSDF"], s2r.inputs["Shader"])
        nt.links.new(s2r.outputs["Color"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], mix.inputs["A"])
        nt.links.new(mix.outputs["Result"], emi.inputs["Color"])
    else:
        lg = nt.nodes.new("ShaderNodeGroup")
        lg.node_tree = light_group()
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        dot = nt.nodes.new("ShaderNodeVectorMath"); dot.operation = "DOT_PRODUCT"
        nt.links.new(geo.outputs["Normal"], dot.inputs[0])
        nt.links.new(lg.outputs["Key"], dot.inputs[1])
        half = nt.nodes.new("ShaderNodeMath"); half.operation = "MULTIPLY_ADD"
        half.inputs[1].default_value = 0.5
        half.inputs[2].default_value = 0.5
        nt.links.new(dot.outputs["Value"], half.inputs[0])
        nt.links.new(half.outputs[0], ramp.inputs["Fac"])
        p_lit = 0.5 + 0.5 * threshold
        stops = [(0.0, (t[0], t[1], t[2], 1)), (p_lit, (lit, lit, lit, 1))]
        if steps == 3:
            stops = [(0.0, (t[0] ** 2, t[1] ** 2, t[2] ** 2, 1)), (max(0.02, p_lit - 0.275), (t[0], t[1], t[2], 1)), (p_lit, (lit, lit, lit, 1))]
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for el, (pos, col) in zip(cr.elements, stops):
            el.position = pos
            el.color = col
        nt.links.new(ramp.outputs["Color"], mix.inputs["A"])
        # rim light: bordo radente (Layer Weight) dal lato della luce di rim, soglie nette
        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.inputs["Blend"].default_value = 0.5
        g1 = nt.nodes.new("ShaderNodeMath"); g1.operation = "GREATER_THAN"; g1.inputs[1].default_value = 0.70
        nt.links.new(lw.outputs["Facing"], g1.inputs[0])
        dr = nt.nodes.new("ShaderNodeVectorMath"); dr.operation = "DOT_PRODUCT"
        nt.links.new(geo.outputs["Normal"], dr.inputs[0])
        nt.links.new(lg.outputs["Rim"], dr.inputs[1])
        g2 = nt.nodes.new("ShaderNodeMath"); g2.operation = "GREATER_THAN"; g2.inputs[1].default_value = 0.30
        nt.links.new(dr.outputs["Value"], g2.inputs[0])
        m1 = nt.nodes.new("ShaderNodeMath"); m1.operation = "MULTIPLY"
        nt.links.new(g1.outputs[0], m1.inputs[0]); nt.links.new(g2.outputs[0], m1.inputs[1])
        m2 = nt.nodes.new("ShaderNodeMath"); m2.operation = "MULTIPLY"
        nt.links.new(m1.outputs[0], m2.inputs[0]); nt.links.new(lg.outputs["RimStrength"], m2.inputs[1])
        m3 = nt.nodes.new("ShaderNodeMath"); m3.operation = "MULTIPLY"; m3.inputs[1].default_value = rim
        nt.links.new(m2.outputs[0], m3.inputs[0])
        # il rim schiarisce nella tinta del materiale (colore base x colore del rim), mai verso il grigio
        tint = nt.nodes.new("ShaderNodeMix"); tint.data_type = "RGBA"; tint.blend_type = "MULTIPLY"
        tint.inputs["Factor"].default_value = 1.0
        if image is not None:
            nt.links.new(tex.outputs["Color"], tint.inputs["A"])
        else:
            tint.inputs["A"].default_value = (*rgb, 1)
        nt.links.new(lg.outputs["RimColor"], tint.inputs["B"])
        add = nt.nodes.new("ShaderNodeMix"); add.data_type = "RGBA"; add.blend_type = "ADD"
        nt.links.new(m3.outputs[0], add.inputs["Factor"])
        nt.links.new(mix.outputs["Result"], add.inputs["A"])
        nt.links.new(tint.outputs["Result"], add.inputs["B"])
        nt.links.new(add.outputs["Result"], emi.inputs["Color"])
    nt.links.new(emi.outputs["Emission"], out.inputs["Surface"])
    mat.use_backface_culling = backface_cull
    return mat


def flat_material(name, color_hex, strength=1.0, kind="unlit"):
    """Colore piatto non illuminato (occhi, bocca, linee d'inchiostro, schermi)."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    rgb = hex_to_rgb(color_hex)
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = color_hex
    mat["kind"] = kind
    mat["emission_strength"] = strength
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emi = nt.nodes.new("ShaderNodeEmission")
    emi.inputs["Color"].default_value = (*rgb, 1)
    emi.inputs["Strength"].default_value = strength
    nt.links.new(emi.outputs["Emission"], out.inputs["Surface"])
    return mat


def ink_material(color_hex="#1B1424"):
    m = flat_material("mat_outline_ink", color_hex, kind="outline")
    m.use_backface_culling = True
    return m


def shade(hex_color, f):
    """Scurisce (f<1) o schiarisce (f>1) un colore esadecimale."""
    h = hex_color.lstrip("#")
    c = [int(h[i:i + 2], 16) for i in (0, 2, 4)]
    if f <= 1:
        c = [int(x * f) for x in c]
    else:
        c = [int(x + (255 - x) * (f - 1)) for x in c]
    return "#%02X%02X%02X" % tuple(max(0, min(255, x)) for x in c)
