"""Rebuild the original tabletop GLB and Cycles reflection probe with Blender 4.5.
Run with blender --background --factory-startup --python scripts/modelMorning.py
or python scripts/modelMorning.py with the equivalent bpy package installed.
"""
from math import sin, cos, pi, radians
from pathlib import Path
import bpy

out = Path(__file__).resolve().parents[1] / "public" / "morning"
out.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)


def moulding(name, profile, steps, closed=False):
    """Sweep rounded rectangles. Each row gives the two half extents,
    corner radius, elevation and normal angle above the outward horizontal.
    """
    points, normals, faces = [], [], []
    count = 4 * (steps + 1)
    for a, b, radius, height, slope in profile:
        for corner in range(4):
            ox = (a - radius) * (1 if corner in (0, 3) else -1)
            oy = (b - radius) * (1 if corner < 2 else -1)
            for j in range(steps + 1):
                theta = (corner + j / steps) * pi / 2
                x, y = cos(theta), sin(theta)
                points.append((ox + radius*x, oy + radius*y, height))
                scale = cos(radians(slope))
                normals.append((x*scale, y*scale, sin(radians(slope))))
    for row in range(len(profile) if closed else len(profile) - 1):
        lower = row * count
        upper = (lower + count) % len(points)
        for j in range(count):
            k = (j+1) % count
            faces.append((lower+j, lower+k, upper+k, upper+j))
    if not closed:
        faces += [tuple(reversed(range(count))), tuple(range(len(points)-count, len(points)))]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.update()
    mesh.shade_smooth()
    mesh.normals_split_custom_set_from_vertices(normals)
    bpy.context.collection.objects.link(bpy.data.objects.new(name, mesh))


# A shallow crown, resin glue line and two rolled shoulders. Top is the print face.
tile = [
    (.019, -.075, -90), (.009, -.074, -75), (.004, -.071, -48),
    (.001, -.066, -23), (0, -.060, 0),
    (0, -.034, 0), (.0006, -.032, 28), (.0013, -.031, 0),
    (.0003, -.030, -22), (0, -.028, 0),
    (0, .055, 0), (.001, .062, 16), (.003, .067, 32),
    (.006, .071, 53), (.012, .0735, 70), (.019, .075, 90),
]
moulding("Ivory", [(.1095-d, .1495-d, .029-d, h, n) for d, h, n in tile], 5)
# The inner lip ends just outside the tiles even when the winning hand lies flat.
rail = [
    (3.401, -.238, -90), (3.426, -.227, -45), (3.436, -.202, 0),
    (3.436, .033, 0), (3.433, .060, 14), (3.426, .076, 34),
    (3.412, .088, 60), (3.395, .093, 82), (3.362, .095, 90),
    (3.289, .095, 90), (3.265, .093, 103), (3.249, .084, 134),
    (3.241, .066, 163), (3.24, .048, 180), (3.24, -.238, 180),
]
moulding("Maple", [(w,w,w-3.135,h,n) for w,h,n in rail], 12, True)
moulding("Baize", [(3.245,3.245,.11,-.237,-90),(3.245,3.245,.11,0,90)], 10)
bpy.ops.export_scene.gltf(filepath=str(out/"table.glb"), export_format='GLB',
                         export_materials="NONE", export_yup=True, export_cameras=False)

# A small room photographed at table height. Only its indirect light and
# reflections are used at runtime, so the geometry never enters the GLB.
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 12
scene.cycles.max_bounces = 3
scene.cycles.use_denoising = False
scene.render.resolution_x, scene.render.resolution_y = 512, 256
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "HDR"
scene.render.filepath = str(out/"window.hdr")
scene.render.threads_mode = 'FIXED'
scene.render.threads = 5


def surface(name, rgb, strength=0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*rgb, 1)
    shader.inputs['Roughness'].default_value = .8
    shader.inputs['Emission Color'].default_value = (*rgb, 1)
    shader.inputs['Emission Strength'].default_value = strength
    return material


def panel(loc, size, material):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    obj = bpy.context.object
    obj.dimensions = size
    obj.data.materials.append(material)


sky = surface('Window', (.83,.94,1), 10)
sun = surface('Sheer', (1,.87,.63), 18)
wall = surface('Limewash', (.62,.61,.54))
wood = surface('Teak', (.24,.105,.046))
dark = surface('Frame', (.055,.037,.022))
panel((0,0,-1.8),(12,10,.1),wood)
panel((0,0,5.1),(12,10,.1),wall)
panel((0,5,1.6),(12,.1,7),wall)
panel((0,-5,1.6),(12,.1,7),wall)
panel((6,0,1.6),(.1,10,7),wall)
panel((-6,0,1.6),(.1,10,7),wall)
panel((-5.8,1.1,2.0),(.1,6,4.7),sky)
panel((-.7,4.8,2.0),(5.7,.1,4.2),sun)
for y in range(-2,5):
    panel((-5.65,y,2.0),(.2,.11,4.9),dark)
for x in range(-4,4):
    panel((x,4.7,2.0),(.09,.15,4.6),wood)
for z in (.85,3.25):
    panel((-5.65,1.1,z),(.1,6.1,.14),dark)
    panel((-.7,4.7,z),(5.7,.12,.12),dark)
panel((5.25,0,.8),(1,7.4,5),wood)
panel((2,-4.8,1),(4,.2,5),dark)
panel((-2.5,-4.8,2.6),(2.7,.2,1.8),sky)
panel((0,0,-.28),(6.6,6.6,.1),surface('Green bounce',(.07,.18,.155)))
bpy.ops.object.camera_add(location=(0,0,.05),rotation=(pi/2,0,0))
camera = bpy.context.object
camera.data.type = 'PANO'
camera.data.panorama_type = 'EQUIRECTANGULAR'
scene.camera = camera
bpy.ops.render.render(write_still=True)
