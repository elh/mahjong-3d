"""Build the teahouse for Three.js with Blender 4.5 (bpy) and Pillow.

Run with Python from the project root. Cycles lights the furniture at its
vertices and renders the floor and four elevations into one texture atlas.
Only two unlit meshes are shipped. The tabletop is a shadow proxy here.
"""

import math
import random
import tempfile
from math import cos, pi, sin, sqrt
from pathlib import Path
from random import random as rand
from random import uniform as rnd

import bpy
from mathutils import Vector
from PIL import Image

random.seed(1295)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

out = Path(__file__).resolve().parents[1] / "public" / "morning"
density = 12
scene.render.engine = "CYCLES"
scene.cycles.samples = density
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 4
scene.cycles.diffuse_bounces = 2
scene.cycles.glossy_bounces = 2
scene.cycles.sample_clamp_indirect = 3
scene.render.threads_mode = "FIXED"
scene.render.threads = 6
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = -0.55
world = bpy.data.worlds.new("Taipei")
scene.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.42, 0.62, 0.71, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.42
floor = -4.55

furniture = []
building_props = False
V = Vector


def obj(n, data, pos=(0, 0, 0), mat=None):
    o = bpy.data.objects.new(n, data)
    scene.collection.objects.link(o)
    o.location = pos

    if building_props:
        furniture.append(o)
    if mat:
        o.data.materials.append(mat)
    return o


def material(n, c, r=0.55, metal=0):
    m = bpy.data.materials.new(n)
    m.use_nodes = True
    s = m.node_tree.nodes["Principled BSDF"]
    s.inputs["Base Color"].default_value = (*c, 1)
    s.inputs["Roughness"].default_value = r
    s.inputs["Metallic"].default_value = metal
    return m


def grain(n, dark, light, tile, r=0.45, amount=0.08):
    m = material(n, dark, r)
    nodes = m.node_tree.nodes
    L = m.node_tree.links.new
    b = nodes["Principled BSDF"]
    uv = nodes.new("ShaderNodeTexCoord")
    t = nodes.new("ShaderNodeVectorMath")
    t.operation = "MULTIPLY"
    t.inputs[1].default_value = tile
    L(uv.outputs["Object"], t.inputs[0])
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 1.2
    noise.inputs["Detail"].default_value = 4
    noise.inputs["Roughness"].default_value = 0.62
    L(t.outputs[0], noise.inputs[0])
    k = nodes.new("ShaderNodeValToRGB")
    k.color_ramp.elements[0].position = 0.22
    k.color_ramp.elements[1].position = 0.78
    k.color_ramp.elements[0].color = (*dark, 1)
    k.color_ramp.elements[1].color = (*light, 1)
    L(noise.outputs[0], k.inputs[0])
    L(k.outputs[0], b.inputs[0])
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = amount
    bump.inputs["Distance"].default_value = 0.025
    L(noise.outputs[0], bump.inputs["Height"])
    L(bump.outputs[0], b.inputs["Normal"])
    return m


walnut = grain("Walnut", (0.025, 0.008, 0.004), (0.23, 0.086, 0.031), (0.88, 25, 21), 0.34)
sapele = grain("Sapele", (0.039, 0.014, 0.007), (0.315, 0.133, 0.041), (1, 23, 32), 0.32)
vertical = grain("Veneer", (0.035, 0.012, 0.004), (0.205, 0.071, 0.019), (25, 15, 0.96))
teak = grain("Worn teak", (0.07, 0.018, 0.004), (0.38, 0.155, 0.038), (2, 24, 22))
brass = material("Brushed brass", (0.25, 0.126, 0.04), 0.5, 0.65)
black = material("charcoal", (0.012, 0.014, 0.011))
wall = grain("Plaster", (0.23, 0.231, 0.163), (0.43, 0.434, 0.31), (4, 4, 4), 0.96, 0.23)
jade = grain("Celadon", (0.16, 0.28, 0.225), (0.30, 0.482, 0.348), (16, 16, 16), 0.2, 0.038)
green = grain("Green enamel", (0.011, 0.026, 0.018), (0.051, 0.141, 0.088), (3, 3, 3), 0.48)
cream = material("Bone", (0.82, 0.733, 0.52), 0.21)
dark = material("Iron", (0.019, 0.022, 0.019), 0.32, 0.66)
leafmats = [
    grain("Blade", (0.008, 0.019, 0.004), c, (3, 4, 2), 0.42, 0.1)
    for c in [
        (0.084, 0.25, 0.04),
        (0.026, 0.113, 0.023),
        (0.064, 0.177, 0.021),
        (0.087, 0.26, 0.057),
        (0.154, 0.33, 0.028),
    ]
]


def mesh(n, pts, faces, mat=None, loc=(0, 0, 0), smooth=False):
    data = bpy.data.meshes.new(n)
    data.from_pydata(pts, [], faces)
    data.update()
    if smooth:
        data.shade_smooth()
    return obj(n, data, loc, mat)


def box(p, sz, m, b=0.0, inv=False):
    x, y, z = [v / 2 for v in sz]
    points = [(i * x, j * y, k * z) for k in [-1, 1] for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]
    o = mesh(
        "Joinery",
        points,
        [(3, 2, 1, 0), (4, 5, 6, 7)] + [(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i) for i in range(4)],
        m,
        p,
    )
    if b:
        be = o.modifiers.new("worn edges", "BEVEL")
        be.width = b
        be.segments = 2
        o.modifiers.new("normals", "WEIGHTED_NORMAL")
    if inv:
        o.visible_camera = False
    return o


def lathe(p, pairs, m, seg=28):
    pts = []
    faces = []
    for r, z in pairs:
        for a in range(seg):
            pts.append((r * cos(2 * pi * a / seg), r * sin(2 * pi * a / seg), z))
    for i in range(len(pairs) - 1):
        for j in range(seg):
            a = i * seg + j
            bb = i * seg + (j + 1) % seg
            faces.append((a, bb, bb + seg, a + seg))
    return mesh("Profile", pts, faces, m, p, True)


def pole(a, b, r, m, r2=None, seg=9):
    if r2 == None:
        r2 = r
    d = V(b) - V(a)
    o = lathe(
        a,
        [
            (0, 0),
            (r * 0.8, 0),
            (r, r * 0.22),
            (r2, d.length - r2 * 0.22),
            (r2 * 0.8, d.length),
            (0, d.length),
        ],
        m,
        seg,
    )
    o.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
    return o


def curve(paths, r, m, cyc=False, res=2):
    d = bpy.data.curves.new("Spline", "CURVE")
    d.dimensions = "3D"
    d.resolution_u = 3
    d.bevel_depth = r
    d.bevel_resolution = res
    d.use_fill_caps = True
    for pts in paths:
        sp = d.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for q, v in zip(sp.points, pts):
            q.co = (*v, 1)
        sp.use_cyclic_u = cyc
    return obj("Spline", d, mat=m)


def ring(p, r, t, m):
    return lathe(p, [(r + cos(a * pi / 6) * t, sin(a * pi / 6) * t) for a in range(13)], m)


def terrazzo():
    m = grain("Terrazzo", (0.038, 0.065, 0.051), (0.092, 0.142, 0.113), (17, 17, 17), 0.52)
    box((0, 0, floor - 0.1), (40, 40, 0.2), m)
    pts = []
    fs = []
    ind = []
    for i in range(41700):
        x, y = rnd(-8.15, 8.15), rnd(-8.15, 8.15)
        if abs(x) < 2.5 and abs(y) < 1.6:
            continue
        r = 0.009 + 0.055 * rand() ** 4
        h = r * rnd(0.4, 1)
        start = len(pts)
        count = random.randint(4, 7)
        for k in range(count):
            a = 2 * pi * k / count + rnd(-0.23, 0.23)
            u = rnd(0.65, 1.25)
            pts.append((x + u * r * cos(a), y + u * h * sin(a), floor + 0.0009))
        fs.append(tuple(range(start, start + count)))
        ind.append(random.randrange(7))
    o = mesh("Chips", pts, fs)
    for c in [
        (0.057, 0.094, 0.067),
        (0.144, 0.123, 0.08),
        (0.032, 0.051, 0.039),
        (0.13, 0.194, 0.15),
        (0.03, 0.038, 0.04),
        (0.19, 0.21, 0.135),
        (0.26, 0.26, 0.2),
    ]:
        o.data.materials.append(material("Aggregate", c, 0.51))
    o.data.polygons.foreach_set("material_index", ind)
    for i in range(-7, 8):
        box((i * 2.35 - 0.55, 0, floor + 0.002), (0.011, 34, 0.004), brass)
        box((0, i * 2.35 + 0.5, floor + 0.002), (32, 0.011, 0.004), brass)


terrazzo()
# A proxy slab contributes only to the baked lighting.
box((0, 0, -0.13), (6.87, 6.87, 0.22), walnut, 0.035, True)

building_props = True
box((0, 0, -0.49), (6.50, 6.51, 0.55), walnut, 0.036)
for i in [-1, 1]:
    for j in [-1, 1]:
        pole((i * 3.09, j * 3.09, floor), (i * 3, j * 3, -0.24), 0.132, vertical, 0.19)

building_props = False


# Oblique morning light in through two broad glazed panels
def light(kind, p, target, e, c, size):
    l = bpy.data.lights.new(kind, kind)
    if kind == "SUN":
        l.angle = size
    else:
        l.shape = "DISK"
        l.size = size
    l.energy = e
    l.color = c
    o = obj("Source", l, p)
    o.rotation_euler = (V(target) - V(p)).to_track_quat("-Z", "Y").to_euler()


light("SUN", (-4.4, 5.6, 5.25), (0, 0, 0), 6.1, (1, 0.83, 0.54), 0.046)
light("AREA", (-6.8, 3.8, 6.1), (0, 2, -1), 590, (1, 0.92, 0.78), 6.3)
light("AREA", (2, 0, 7), (3, 4, -2), 278, (0.75, 0.86, 1), 7.0)
light("AREA", (-2, 6.8, 3.85), (3, 3, -1), 216, (1, 0.875, 0.64), 3.35)
box((2, 8.35, -3.07), (44, 0.46, 3.0), wall)
box((2, 8.06, -4.3), (44, 0.13, 0.51), walnut, 0.025)
box((2, 8, -1.54), (44, 0.79, 0.19), sapele, 0.042)
box((7.5, 8.3, 2.7), (19, 0.39, 8.4), wall)
for x in [-12.6, -11.6, -9.7, -7.3, -4.8, -2.1]:
    box((x, 8.2, 4), (0.142, 0.2, 11.3), walnut, 0.026)
for z in [-1.45, 1.6, 5.1, 9.98]:
    box((-7, 8.2, z), (10, 0.2, 0.133), walnut, 0.02)
for i in range(38):
    x = -1.7 + i * 0.373
    box((x, 8.05, -0.33), (0.19, 0.28, 7.74), vertical, 0.019)
box((5, 7.9, -2.46), (14.4, 0.24, 0.21), walnut, 0.016)

# Panelling on the return walls, and painted sliding doors behind the players.
for side in (-1, 1):
    panel_wall = box((8.28 * side, 0, -0.5), (0.35, 16.6, 8.6), green)
    if side == -1:
        panel_wall.visible_shadow = False
    for z in (-4.26, -1.35, 1.95):
        box((8 * side, 0, z), (0.22, 16.6, 0.26), walnut, 0.025)
    for j in range(-4, 5):
        box((8 * side, 1.98 * j, -0.15), (0.2, 0.155, 9), vertical, 0.02)
    for j in range(8):
        box((8.04 * side, 1.98 * (j - 3.5), -2.85), (0.14, 1.77, 2.64), green, 0.03)
box((0, -8.28, -0.4), (16.6, 0.35, 9.2), green)
for i in range(10):
    x = (i - 4.5) * 1.6
    box((x, -8.08, -0.5), (1.52, 0.12, 7.9), vertical, 0.018)
    box((x, -7.99, 0.84), (1.32, 0.09, 4.82), wall, 0.025)
    for z in (-4.27, -1.6, -0.7, 0.2, 1.1, 2.0, 2.9):
        box((x, -7.93, z), (1.6, 0.138, 0.078), walnut, 0.012)
    for offset in [-0.4, 0, 0.4]:
        box((x + offset, -7.9, 0.82), (0.06, 0.13, 4.91), sapele, 0.012)
    pole((x + 0.5, -7.99, -2.29), (x + 0.5, -7.89, -2.29), 0.107, brass)
# An opening to the sky above the window keeps the morning beam directional.
light("AREA", (3, -4.8, 4), (0, -5, -1), 270, (0.82, 0.9, 1), 4.0)
light("AREA", (-3, 2, 1.9), (-5, 6, -1), 172, (0.94, 1, 0.73), 2.6)
light("AREA", (5.9, 5.9, 1.8), (5.6, 2, -1), 56, (0.84, 0.93, 1), 2.0)
building_props = True


def fern(x, y, z, scale, max_rise=2.15):
    p = V((x, y, z))

    def place(u, v, w):
        return p + V((u, v, w)) * scale

    lathe(
        p,
        [
            (r * scale, h * scale)
            for r, h in [
                (0, 0.001),
                (0.69, 0.001),
                (0.72, 0.04),
                (0.87, 1.35),
                (0.9, 1.37),
                (0.9, 1.43),
                (0.81, 1.44),
                (0.79, 1.38),
                (0.78, 1.21),
                (0, 1.22),
            ]
        ],
        green,
    )
    pole(place(0, 0, 1.19), place(0, 0, 1.25), 0.81 * scale, black)
    for i in range(43):
        angle = i * 2.399
        d = V((sin(angle), cos(angle), 0))
        t = V((-cos(angle), sin(angle), 0))
        reach = rnd(0.66, 2.1)
        ht = rnd(1.1, max_rise) * (2.66 - reach)
        drop = rnd(0.9, 1.83) * reach
        w = rnd(0.105, 0.296)
        pts = []
        faces = []
        for j in range(12):
            u = j / 11
            pos = place(0, 0, 1.2) + scale * (
                (0.115 + reach * u) * d
                + V((0, 0, ht * u + drop * (u - u * u * 1.33)))
                + 0.103 * t * sin(6.2 * u)
            )
            for k in [-2, -1, 0, 1, 2]:
                hw = scale * w * (sin(u * pi) ** 0.66) * (0.92 + 0.083 * sin(u * 30))
                pts.append(
                    pos
                    + t * (k * 0.5 * hw)
                    + V((0, 0, hw * (0.18 * abs(k) + 0.21 * k * sin(u * 3 + i))))
                )
                a = j * 5 + k + 2
                if j and k > -2:
                    faces.append((a - 6, a - 5, a, a - 1))
        mesh("Frond", pts, faces, random.choice(leafmats), smooth=True)


# The room is composited behind the playing surface. Keep the wide fern
# below the sightline to the bottom of the apron at the lowest orbit.
fern(-5.18, 5.23, floor, 1.25, max_rise=1.6)
seats = []


def stool(x, y, z, r, m):
    seats.append((x, y, z, r))
    lathe(
        (x, y, z),
        [
            (0, -0.19),
            (r - 0.07, -0.19),
            (r - 0.02, -0.15),
            (r, -0.088),
            (r - 0.01, -0.03),
            (r - 0.044, 0),
            (r - 0.13, 0.009),
            (r * 0.81, 0),
        ]
        + [(r * i / 10, -0.014 + 0.014 * (i / 8) ** 2) for i in range(8, -1, -1)],
        m,
    )
    for k in range(4):
        a = pi / 4 + k * pi / 2
        pole(
            (x + r * 0.85 * cos(a), y + r * 0.85 * sin(a), floor),
            (x + r * 0.68 * cos(a), y + r * 0.68 * sin(a), z - 0.12),
            0.075,
            vertical,
            0.12,
        )
    ring((x, y, floor + 0.92), r * 0.807, 0.05, m)


stool(-0.4, 5.67, -1.68, 1.18, sapele)
stool(5.95, 2.58, -1.08, 1.53, walnut)
x, y, z = 5.95, 2.58, -1.053
lathe(
    (x, y, z),
    [
        (0, 0.001),
        (1.21, 0.001),
        (1.26, 0.025),
        (1.28, 0.09),
        (1.27, 0.133),
        (1.23, 0.145),
        (1.19, 0.08),
        (0, 0.072),
    ],
    teak,
)
for i in range(-9, 10):
    u = 0.117 * i
    box((x + u, y, z + 0.081), (0.02, 2 * sqrt(1.17**2 - u * u), 0.014), walnut, 0.004)
for i, j in [(-0.847, -0.45), (-0.31, -0.84), (0.32, -0.844), (0.86, -0.472)]:
    lathe(
        (x + i, y + j, z + 0.1),
        [
            (0, 0),
            (0.117, 0),
            (0.133, 0.048),
            (0.195, 0.128),
            (0.216, 0.25),
            (0.204, 0.269),
            (0.184, 0.26),
            (0.16, 0.153),
            (0, 0.078),
        ],
        cream,
    )
    pole(
        (x + i, y + j, z + 0.265),
        (x + i, y + j, z + 0.286),
        0.173,
        material("Oolong", (0.115, 0.04, 0.004), 0.13),
    )
x += 0.08
y += 0.27
z += 0.103
lathe(
    (x, y, z),
    [
        (0, 0),
        (0.329, 0),
        (0.35, 0.063),
        (0.445, 0.127),
        (0.51, 0.29),
        (0.5, 0.447),
        (0.391, 0.575),
        (0.325, 0.614),
        (0.325, 0.684),
        (0.304, 0.69),
        (0.295, 0.67),
        (0, 0.667),
    ],
    jade,
)
lathe(
    (x, y, z),
    [
        (0, 0.7),
        (0.334, 0.693),
        (0.332, 0.736),
        (0.239, 0.79),
        (0.067, 0.836),
        (0.109, 0.897),
        (0.089, 0.954),
        (0, 0.96),
    ],
    jade,
)
pole((x - 0.34, y, z + 0.37), (x - 0.84, y, z + 0.775), 0.176, jade, 0.085, 24)
curve(
    [
        [
            (x + 0.384 + 0.358 * cos(u * 0.068 - 1.8), y, z + 0.415 + 0.254 * sin(u * 0.068 - 1.8))
            for u in range(54)
        ]
    ],
    0.056,
    jade,
    res=2,
)

stool(-5.45, -1.75, -1.81, 1.06, sapele)
stool(0.58, -4.87, -1.8, 1.13, sapele)
stool(4.55, -1.55, -1.85, 1.09, sapele)
fern(5.82, -5.61, floor, 0.96)
building_props = False
# Outdoor light through leaves and the old window grille
for i in range(-7, 2):
    for j in range(-1, 4):
        cx = -2.7 + 1.09 * i
        pts = [(cx + 0.433 * cos(a * pi / 2), 8.32, j * 0.99 + 0.49 * sin(a * pi / 2)) for a in range(4)]
        curve([pts], 0.024, walnut, True)
box((-6, 8.31, 0.497), (9, 0.095, 0.073), walnut, 0.018)
pane = grain("Garden", (0.009, 0.036, 0.013), (0.33, 0.42, 0.19), (1.42, 1, 1.58))
nodes = pane.node_tree.nodes
shade = nodes.get("Principled BSDF")
pane.node_tree.links.new(shade.inputs[0].links[0].from_socket, shade.inputs["Emission Color"])
shade.inputs["Emission Strength"].default_value = 1.9
box((-6, 11, -2.24), (12, 0.25, 7.2), pane, 0.04)
sprigs = []
canopyFaces = []
for center in [
    (-9, 5, 1),
    (-9, 5.4, 2.8),
    (-7.4, 6, 2.1),
    (-7.35, 5.8, 1.6),
    (-8.6, 5, 4),
    (-6.05, 5.9, 3.3),
    (-6.3, 6.8, 3.6),
    (-7.8, 6.35, 0.68),
    (-5.7, 5.5, 0.56),
    (-4.45, 5, 0.3),
    (-5.52, 7, 0.49),
    (-3.15, 7, 2.2),
    (-5.52, 7, 2.52),
]:
    for branch in range(6):
        a = rnd(0, pi * 2)
        for k in range(9):
            h = a + rnd(-1.2, 1.2)
            p = V(center) + V(
                (
                    0.17 * k * cos(a) + rnd(-0.16, 0.16),
                    rnd(-0.09, 0.09),
                    0.17 * k * sin(a) + rnd(-0.14, 0.14),
                )
            )
            d = V((cos(h), 0, sin(h))) * rnd(0.118, 0.298)
            n = V((-sin(h), 0, cos(h))) * rnd(0.048, 0.108)
            canopyFaces.append(tuple(range(len(sprigs), len(sprigs) + 6)))
            sprigs.extend(
                [p - d, p - 0.5 * d + n, p + 0.4 * d + n, p + d, p + 0.46 * d - n, p - 0.45 * d - n]
            )
tree = mesh("Light through leaves", sprigs, canopyFaces, leafmats[4])
tree.visible_camera = False

# Convert once, then bake only the furniture. The table proxy and window
# are still present in Cycles for indirect light and contact shadows.
bpy.ops.object.select_all(action="DESELECT")
for item in furniture:
    item.select_set(True)
bpy.context.view_layer.objects.active = furniture[0]
bpy.ops.object.convert(target="MESH")
bpy.ops.object.join()
props = bpy.context.object
props.name = "Furniture"
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for uv_layer in list(props.data.uv_layers):
    props.data.uv_layers.remove(uv_layer)
colors = props.data.color_attributes.new(name="Daylight", type="FLOAT_COLOR", domain="POINT")
props.data.color_attributes.active_color = colors
scene.cycles.samples = 48
scene.render.bake.target = "VERTEX_COLORS"
bpy.ops.object.bake(
    type="COMBINED",
    pass_filter={"DIRECT", "INDIRECT", "DIFFUSE", "GLOSSY", "COLOR"},
    target="VERTEX_COLORS",
)
# Roll off highlights into the same display range as the AgX walls.
scene.cycles.samples = density
# Vary only the illumination over broad seats. Procedural wood grain
# sampled sparsely at the rim would otherwise streak toward the centre.
for i, c in enumerate(colors.data):
    rgb = c.color[:3]
    p = props.data.vertices[i].co
    # Broad blades are only one face thick. Let the sun through from behind.
    if rgb[1] > rgb[0] * 1.5 and rgb[1] > rgb[2] * 1.5 and p.z > -2.5:
        rgb = tuple(value * 1.6 for value in rgb)
    for sx, sy, sz, r in seats:
        if abs(p.z - sz) < 0.03 and math.hypot(p.x - sx, p.y - sy) < r * 0.96:
            gain = 0.76 if sx < -4 else 0.35
            grain_value = gain * (1 + 0.095 * sin(p.y * 13) + 0.057 * sin(p.y * 23 + p.x))
            rgb = (0.28 * grain_value, 0.106 * grain_value, 0.042 * grain_value)
            break
    c.color = (*(max(0.002, x * 0.66 / (1 + x * 0.79)) for x in rgb), 1.0)
props.visible_camera = False

# A 16.2 unit square room. Keep the wall planes one-sided so the camera
# can orbit beyond them without ever looking at the backs of the panels.
span = 16.2
resolution = 1536
wall_height = span / 2
wall_px = resolution // 4
atlas = Image.new("RGB", (resolution, resolution + wall_px * 2))
cam = bpy.data.cameras.new("Elevation")
camera = obj("Bake", cam)
scene.camera = camera
cam.type = "ORTHO"
scene.render.image_settings.color_mode = "RGB"


def render_panel(folder, pos, rot, w, h):
    camera.location = pos
    camera.rotation_euler = rot
    cam.ortho_scale = span
    scene.render.resolution_x = w
    scene.render.resolution_y = h
    scene.render.filepath = str(Path(folder) / "slice.png")
    bpy.ops.render.render(write_still=True)
    with Image.open(scene.render.filepath) as image:
        return image.convert("RGB")


points = []
faces = []
uvs = []
light_levels = []


def panel(corners, x, y, w, h, mirror_x=False, mirror_y=False, levels=(1, 1, 1, 1), border=2):
    start = len(points)
    points.extend(corners)
    light_levels.extend(levels)
    faces.append((start, start + 1, start + 2, start + 3))
    for dx, dy in [(0, 1), (1, 1), (1, 0), (0, 0)]:
        if mirror_x:
            dx = 1 - dx
        if mirror_y:
            dy = 1 - dy
        uvs.append(
            (
                (x + border + dx * (w - 2 * border)) / atlas.width,
                1 - (y + border + dy * (h - 2 * border)) / atlas.height,
            )
        )


r = span / 2
with tempfile.TemporaryDirectory() as folder:
    cam.clip_start = 6.4
    atlas.paste(render_panel(folder, (0, 0, 2), (0, 0, 0), resolution, resolution), (0, 0))
    cam.clip_start = 0.1
    # Portrait and zoomed-out views can look over a near wall. Continue
    # the terrazzo seamlessly underneath and the panelling up into shade.
    # Exclude the wall footings while preserving the baked shadow positions.
    border = 29
    edge = r * (1 - 2 * border / resolution)
    for x in (-1, 0, 1):
        for y in (-1, 0, 1):
            tile = [
                (edge * (2 * x + a), edge * (2 * y + b), floor)
                for a, b in [(-1, -1), (1, -1), (1, 1), (-1, 1)]
            ]
            panel(tile, 0, 0, resolution, resolution, mirror_x=x != 0, mirror_y=y != 0, border=border)
    for i in range(4):
        angle = i * pi / 2
        side = V((cos(angle), sin(angle), 0)) * r
        center = V((-sin(angle), cos(angle), 0)) * r
        camera_pos = center * 0.78 + V((0, 0, floor + wall_height / 2))
        offset_x = (i % 2) * wall_px * 2
        offset_y = resolution + (i // 2) * wall_px
        atlas.paste(
            render_panel(folder, camera_pos, (pi / 2, 0, angle), wall_px * 2, wall_px),
            (offset_x, offset_y),
        )
        a = center - side + V((0, 0, floor))
        b = center + side + V((0, 0, floor))
        up = V((0, 0, wall_height))
        panel([a, b, b + up, a + up], offset_x, offset_y, wall_px * 2, wall_px)
        panel(
            [a + up, b + up, b + up * 2, a + up * 2],
            offset_x,
            offset_y,
            wall_px * 2,
            wall_px,
            mirror_y=True,
            levels=(1, 1, 0.035, 0.035),
        )
        panel(
            [a + up * 2, b + up * 2, b + up * 4, a + up * 4],
            offset_x,
            offset_y,
            wall_px * 2,
            wall_px,
            levels=(0.035, 0.035, 0.01, 0.01),
        )
atlas.save(out / "teahouse.jpg", quality=92, subsampling=0, optimize=True)
shell = mesh("Teahouse", points, faces)
uv = shell.data.uv_layers.new()
for i, coord in enumerate(uvs):
    uv.data[i].uv = coord
shade = shell.data.color_attributes.new(name="Ambient", type="FLOAT_COLOR", domain="POINT")
shell.data.color_attributes.active_color = shade
for c, value in zip(shade.data, light_levels):
    c.color = (value, value, value, 1)
props.data.materials.clear()
shell.select_set(True)
props.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=str(out / "teahouse.glb"),
    export_format="GLB",
    use_selection=True,
    export_materials="NONE",
    export_vertex_color="ACTIVE",
    export_normals=False,
    export_cameras=False,
)
