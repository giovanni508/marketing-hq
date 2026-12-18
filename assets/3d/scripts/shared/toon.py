"""Materiali toon: Diffuse -> Shader to RGB -> Color Ramp (gradini costanti) x colore base -> Emission.
Per il glTF (che non supporta i nodi toon) lo script di export crea gemelli Principled con lo stesso colore base."""
import colorsys
import bpy


def hex_to_rgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    # sRGB -> lineare
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


def _ramp_colors(steps, shadow_tint, lit=1.0):
    t = shadow_tint
    if steps == 3:
        return [(0.0, (t[0] * t[0], t[1] * t[1], t[2] * t[2], 1)), (0.30, (t[0], t[1], t[2], 1)), (0.62, (lit, lit, lit, 1))]
    return [(0.0, (t[0], t[1], t[2], 1)), (0.5, (lit, lit, lit, 1))]


def toon_material(name, color_hex, shadow_tint=(0.70, 0.66, 0.86), steps=2, backface_cull=False, light_boost=1.0, lit=1.0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    rgb = hex_to_rgb(color_hex)
    mat.diffuse_color = (*rgb, 1)
    mat["base_hex"] = color_hex
    mat["kind"] = "toon"
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emi = nt.nodes.new("ShaderNodeEmission")
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    s2r = nt.nodes.new("ShaderNodeShaderToRGB")
    dif = nt.nodes.new("ShaderNodeBsdfDiffuse")
    dif.inputs["Color"].default_value = (light_boost,) * 3 + (1,)
    cr = ramp.color_ramp
    cr.interpolation = "CONSTANT"
    stops = _ramp_colors(steps, shadow_tint, lit)
    while len(cr.elements) < len(stops):
        cr.elements.new(0.5)
    for el, (pos, col) in zip(cr.elements, stops):
        el.position = pos
        el.color = col
    mix.inputs["B"].default_value = (*rgb, 1)
    nt.links.new(dif.outputs["BSDF"], s2r.inputs["Shader"])
    nt.links.new(s2r.outputs["Color"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], mix.inputs["A"])
    nt.links.new(mix.outputs["Result"], emi.inputs["Color"])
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
