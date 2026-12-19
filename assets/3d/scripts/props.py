"""Oggetti di ruolo: tablet con storyboard + stilo. Ogni oggetto ha un osso dedicato ('tablet', 'stylus')."""
import math
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix
from shared import geo, rig
from shared.rig import arm_points
from shared.toon import toon_material, flat_material, shade

TAB_W, TAB_H, TAB_T = 0.17, 0.235, 0.013

# posa "portata" del braccio sinistro usata per posizionare il tablet a riposo (poi il rig lo segue via osso)
CARRY = {"L_arm_upper": (-32, 0, 22), "L_arm_lower": (-78, 0, 12), "L_hand": (-10, 0, 0)}



def stylus_rest():
    """Stilo stretto nel pugno destro (v2): osso `stylus` figlio di `R_hand`, stessa presa in tutte le clip
    (niente salti tra le clip). Asse lungo la mano, allineato alla mano; (coda, punta) a riposo."""
    S, E, W, T, d = arm_points("R")
    c = W + d * 0.045
    axis = d.normalized()
    return (c - axis * 0.010, c + axis * 0.124)


STYLUS_REST = stylus_rest()


def extra_bones(cfg):
    p = cfg.get("prop", {})
    out = []
    if p.get("type") == "storyboard_tablet":
        S, E, W, T, d = arm_points(p.get("hand", "L"))
        c = W + d * 0.05
        out.append(("tablet", f"{p.get('hand', 'L')}_hand", tuple(c), tuple(c + Vector((0, -0.01, 0.06)))))
        if p.get("stylus"):
            out.append(("stylus", "R_hand", tuple(STYLUS_REST[0]), tuple(STYLUS_REST[1])))
    return out


def storyboard_image(name="kai_storyboard", w=384, h=512):
    img = bpy.data.images.new(name, w, h, alpha=False)
    a = np.ones((h, w, 3), dtype=np.float32)
    a[:] = (0.95, 0.94, 0.91)
    def rect(x0, y0, x1, y1, col):
        a[y0:y1, x0:x1] = col
    def frame(x0, y0, x1, y1, col=(0.15, 0.12, 0.2), t=3):
        rect(x0, y0, x1, y0 + t, col); rect(x0, y1 - t, x1, y1, col); rect(x0, y0, x0 + t, y1, col); rect(x1 - t, y0, x1, y1, col)
    def disc(cx, cy, r, col):
        yy, xx = np.ogrid[:h, :w]
        a[(xx - cx) ** 2 + (yy - cy) ** 2 <= r * r] = col
    ink = (0.15, 0.12, 0.2)
    coral = (0.9, 0.22, 0.27)
    pw, ph, gap, mx, my = 168, 140, 12, 16, 22
    k = 0
    for r in range(3):
        for c in range(2):
            x0 = mx + c * (pw + gap)
            y0 = my + r * (ph + gap + 14)
            rect(x0, y0, x0 + pw, y0 + ph, (0.99, 0.99, 0.97))
            if k == 0:
                rect(x0 + 4, y0 + 4, x0 + pw - 4, y0 + 70, (0.74, 0.86, 0.96)); disc(x0 + 120, y0 + 38, 18, (1, 0.85, 0.35)); rect(x0 + 4, y0 + 100, x0 + pw - 4, y0 + ph - 4, (0.55, 0.78, 0.55))
            elif k == 1:
                disc(x0 + 84, y0 + 62, 30, (0.96, 0.78, 0.65)); rect(x0 + 52, y0 + 92, x0 + 116, y0 + ph - 4, coral)
            elif k == 2:
                rect(x0 + 20, y0 + 30, x0 + 148, y0 + 110, (0.85, 0.85, 0.9)); disc(x0 + 84, y0 + 70, 22, coral)
            elif k == 3:
                rect(x0 + 10, y0 + 80, x0 + 158, y0 + 126, (0.3, 0.32, 0.4)); disc(x0 + 50, y0 + 50, 20, (1, 0.8, 0.3)); disc(x0 + 118, y0 + 48, 14, (0.5, 0.7, 0.95))
            elif k == 4:
                for i in range(6):
                    rect(x0 + 12, y0 + 18 + i * 20, x0 + 150 - (i % 3) * 30, y0 + 26 + i * 20, ink)
            else:
                disc(x0 + 84, y0 + 70, 40, coral); disc(x0 + 84, y0 + 70, 22, (1, 1, 1))
            frame(x0, y0, x0 + pw, y0 + ph, ink, 4)
            rect(x0, y0 + ph + 4, x0 + pw - 60, y0 + ph + 9, (0.5, 0.5, 0.55))
            k += 1
    a = a[::-1]  # origine in basso a sinistra
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = a
    img.pixels = px.flatten().tolist()
    img.pack()
    return img


def build_prop(ctx, cfg):
    p = cfg.get("prop", {})
    out = {"meshes": []}
    if p.get("type") != "storyboard_tablet":
        return out
    coll, M = ctx["coll"], ctx["mats"]
    arm = ctx["arm"]
    hand = p.get("hand", "L")
    M["tablet_frame"] = toon_material(f"{cfg['id']}_tablet_frame", p["frame"], shadow_tint=(0.6, 0.6, 0.8), lit=1.5)
    scr = flat_material(f"screen_{cfg['id']}_tablet", p["screen"], strength=1.0, kind="screen")
    img = storyboard_image(f"{cfg['id']}_storyboard")
    nt = scr.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    emi = [n for n in nt.nodes if n.type == "EMISSION"][0]
    nt.links.new(tex.outputs["Color"], emi.inputs["Color"])
    scr["texture"] = img.name
    M["tablet_screen"] = scr
    M["stylus_body"] = toon_material(f"{cfg['id']}_stylus", "#3C3F4A", shadow_tint=(0.6, 0.6, 0.8), lit=1.5)
    M["stylus_tip"] = toon_material(f"{cfg['id']}_stylus_tip", cfg["color"], shadow_tint=(0.7, 0.55, 0.7))

    # --- posa di trasporto per ricavare la posizione a riposo del tablet
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for b, (rx, ry, rz) in CARRY.items():
        rig.set_rot(arm, b, rx, ry, rz)
    bpy.context.view_layer.update()
    hp = arm.pose.bones[f"{hand}_hand"]
    Hpose = arm.matrix_world @ hp.matrix
    Hrest = arm.matrix_world @ arm.data.bones[f"{hand}_hand"].matrix_local
    s = 1 if hand == "L" else -1
    hpos = Hpose.translation
    # tablet nel mondo: schermo verso -Y, inclinato all'indietro di 14 gradi, tenuto dal bordo basso
    tilt = Matrix.Rotation(math.radians(-14), 4, "X")
    center = hpos + Vector((-s * 0.092, -0.034, 0.060))  # v2: presa sul bordo laterale (piu' portata in avanti)
    Tworld = Matrix.Translation(center) @ tilt
    # pose bone -> rest: vertice_rest = Hrest * Hpose^-1 * Tworld * local
    to_rest = Hrest @ Hpose.inverted() @ Tworld
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)

    # --- geometria locale (X larghezza, Z altezza, schermo verso -Y)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= TAB_W
        v.co.y *= TAB_T
        v.co.z *= TAB_H
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.0075, segments=2, affect="EDGES")
    for f in bm.faces:
        f.material_index = 0
    # schermo: quad leggermente davanti alla faccia frontale, UV 0-1
    sw, sh = TAB_W - 0.020, TAB_H - 0.026
    y = -TAB_T / 2 - 0.0006
    vs = [bm.verts.new(Vector((x, y, z))) for x, z in ((-sw / 2, -sh / 2), (sw / 2, -sh / 2), (sw / 2, sh / 2), (-sw / 2, sh / 2))]
    f = bm.faces.new(vs)
    f.material_index = 1
    uv = bm.loops.layers.uv.new("UVMap")
    for loop, uvc in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv].uv = uvc
    # orientamento verso -Y
    if f.normal.y > 0:
        f.normal_flip()
    # piccola fotocamera frontale
    geo.cubesphere(bm, (0, -TAB_T / 2 - 0.001, TAB_H / 2 - 0.007), (0.0035, 0.0015, 0.0035), res=2)
    for v in bm.verts:
        v.co = to_rest @ v.co
    tab = geo.make_object("tablet", bm, coll, [M["tablet_frame"], M["tablet_screen"]])
    rig.assign_all(tab, "tablet")
    out["meshes"].append(tab)
    out["tablet_local_to_rest"] = to_rest
    arm["tablet_to_rest"] = [c for row in to_rest for c in row]
    arm["tab_dims"] = [TAB_W, TAB_H, TAB_T]
    if p.get("stylus"):
        arm["stylus_rest"] = [*STYLUS_REST[0], *STYLUS_REST[1]]

    if p.get("stylus"):
        a, b = STYLUS_REST
        dirv = (b - a).normalized()
        bm = bmesh.new()
        n = 0.0
        pts = [a, a + dirv * 0.085, a + dirv * 0.105, b - dirv * 0.004, b]
        geo.tube(bm, pts[:3], [0.0045, 0.0045, 0.0042], seg=8, caps=("round", "flat"), mat=0)
        geo.tube(bm, pts[2:], [0.0042, 0.0042, 0.0018], seg=8, caps=("flat", "round"), mat=1)
        st = geo.make_object("stylus", bm, coll, [M["stylus_body"], M["stylus_tip"]])
        rig.assign_all(st, "stylus")
        out["meshes"].append(st)
    return out
