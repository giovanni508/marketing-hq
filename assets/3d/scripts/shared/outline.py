"""Contorni 'inverted hull': copia della mesh, vertici spinti lungo la normale liscia, normali invertite.
Mesh separata `<nome>_outline` con materiale ink (backface culling). Mantiene gruppi di vertici e armatura."""
import bpy
import bmesh
from mathutils import Vector


def make_outline(ob, thickness, ink_mat, collection=None, suffix="_outline", decimate=None):
    new = ob.copy()
    new.data = ob.data.copy()
    new.name = ob.name + suffix
    new.data.name = ob.data.name + suffix
    if new.data.shape_keys:
        new.shape_key_clear()
    new.data.materials.clear()
    new.data.materials.append(ink_mat)
    bm = bmesh.new()
    bm.from_mesh(new.data)
    bm.normal_update()
    acc = {}
    for v in bm.verts:
        k = tuple(round(c, 4) for c in v.co)
        acc[k] = acc.get(k, Vector()) + v.normal
    for v in bm.verts:
        k = tuple(round(c, 4) for c in v.co)
        v.co += acc[k].normalized() * thickness
    for f in bm.faces:
        f.material_index = 0
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    bm.to_mesh(new.data)
    bm.free()
    for p in new.data.polygons:
        p.use_smooth = True
    (collection or ob.users_collection[0]).objects.link(new)
    if decimate and len(new.data.polygons) > 120:
        m = new.modifiers.new("dec", "DECIMATE")
        m.ratio = decimate
        # applichiamo il modificatore valutando l'oggetto (i gruppi di vertici restano)
        for mod in list(new.modifiers):
            if mod.type == "ARMATURE":
                mod.show_viewport = False
        dg = bpy.context.evaluated_depsgraph_get()
        ev = new.evaluated_get(dg)
        me2 = bpy.data.meshes.new_from_object(ev)
        old = new.data
        oname = old.name
        new.data = me2
        new.modifiers.remove(m)
        for mod in list(new.modifiers):
            if mod.type == "ARMATURE":
                mod.show_viewport = True
        bpy.data.meshes.remove(old)
        me2.name = oname
        for p in new.data.polygons:
            p.use_smooth = True
    new["is_outline"] = True
    return new
