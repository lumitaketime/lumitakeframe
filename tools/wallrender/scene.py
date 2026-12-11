"""Builds one section of a photo-wall room in Blender and renders what the app needs to put any
photo into its frames with the room's own light:

  k     the room with every print black: the wall, frames, mats, glass reflections
  w     the same with every print white (0.8), only around the prints: w - k is the light on them
  cards the label cards, only around the cards (gallery and museum)

  blender -b --factory-startup -P tools/wallrender/scene.py -- --room home --section h1 --out DIR
          [--res 2560] [--spp 128] [--margin .0625]

Textures are CC0 scans from Poly Haven (run fetch.py first). Writes k/w/cards as float16 .npy
(linear light, top row first) and meta.json with where the prints and cards are, in pixels.
"""
import bpy, bmesh, sys, os, math, json, argparse
import numpy as np
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from rooms import ROOMS  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument('--room', required=True); ap.add_argument('--section', required=True); ap.add_argument('--out', required=True)
ap.add_argument('--res', type=int, default=2560); ap.add_argument('--spp', type=int, default=128)
ap.add_argument('--margin', type=float, default=.0625)
A = ap.parse_args(sys.argv[sys.argv.index('--') + 1:])
ROOM = ROOMS[A.room]
SEC = next(s for s in ROOM['sections'] if s['id'] == A.section)
CAM = ROOM['camera']
P = CAM['width']                       # the section's width: the room repeats every P metres
TEX = os.path.join(HERE, '.cache', 'textures')
os.makedirs(A.out, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
S.render.engine = 'CYCLES'
cy = S.cycles
cy.device = 'CPU'; cy.samples = A.spp; cy.use_adaptive_sampling = True; cy.adaptive_threshold = .01
cy.use_denoising = True; cy.denoiser = 'OPENIMAGEDENOISE'; cy.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
cy.denoising_prefilter = 'ACCURATE'
cy.max_bounces = 8; cy.diffuse_bounces = 4; cy.glossy_bounces = 3; cy.transmission_bounces = 8; cy.transparent_max_bounces = 8
cy.blur_glossy = .5; cy.caustics_reflective = False; cy.caustics_refractive = False; cy.sample_clamp_indirect = 60
S.view_settings.view_transform = 'Standard'
MPX = round(A.res * A.margin)
IW, IH = A.res + 2 * MPX, A.res * 9 // 16
S.render.resolution_x, S.render.resolution_y, S.render.resolution_percentage = IW, IH, 100
S.render.image_settings.file_format = 'OPEN_EXR'; S.render.image_settings.color_depth = '32'; S.render.image_settings.exr_codec = 'ZIP'
COL = S.collection


def link(o):
    COL.objects.link(o)
    return o


# ------------------------------------------------------------------ materials
def principled(name, colour, rough, **kw):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; p = nt.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (*colour, 1); p.inputs['Roughness'].default_value = rough
    for k, v in kw.items():
        p.inputs[k].default_value = v
    return m, nt, p


def scan(name, tid, tint=(1, 1, 1), rough=1., normal=.5, coat=0., colour=None, rot=0., periodic=False, sat=1.):
    """A Poly Haven scan, box-mapped in object space at its real size. colour replaces the scan's
    colour (keeping its relief and roughness), for painted surfaces. periodic: for the wall and
    floor, which run through every section, sized so a whole number of tiles fits the section, so
    any two sections meet on the same texture."""
    m, nt, p = principled(name, colour or (1, 1, 1), .5, **{'Coat Weight': coat, 'Coat Roughness': .25})
    d = os.path.join(TEX, tid)
    size = (json.load(open(os.path.join(d, 'info.json'))).get('dimensions') or [1000])[0] / 1000
    if periodic:
        size = P / max(1, round(P / size))
    tc = nt.nodes.new('ShaderNodeTexCoord'); mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (1 / size, 1 / size, 1 / size); mp.inputs['Rotation'].default_value = (0, 0, rot)
    nt.links.new(tc.outputs['Object'], mp.inputs[0])

    def img(file, data):
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(os.path.join(d, file), check_existing=True)
        t.image.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
        t.projection = 'BOX'; t.projection_blend = .2
        nt.links.new(mp.outputs[0], t.inputs[0])
        return t
    if colour is None:
        # the scan's colour, desaturated by sat (toward its own grey) and multiplied by tint
        src = img('diff.jpg', False).outputs[0]
        if sat != 1:
            bw = nt.nodes.new('ShaderNodeRGBToBW'); nt.links.new(src, bw.inputs[0])
            ds = nt.nodes.new('ShaderNodeMix'); ds.data_type = 'RGBA'; ds.inputs['Factor'].default_value = sat
            nt.links.new(bw.outputs[0], ds.inputs['A']); nt.links.new(src, ds.inputs['B']); src = ds.outputs['Result']
        mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
        mix.inputs['B'].default_value = (*tint, 1)
        nt.links.new(src, mix.inputs['A']); nt.links.new(mix.outputs['Result'], p.inputs['Base Color'])
    r = nt.nodes.new('ShaderNodeMath'); r.operation = 'MULTIPLY'; r.inputs[1].default_value = rough
    nt.links.new(img('rough.jpg', True).outputs[0], r.inputs[0]); nt.links.new(r.outputs[0], p.inputs['Roughness'])
    nm = nt.nodes.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = normal
    nt.links.new(img('nor.jpg', True).outputs[0], nm.inputs['Color']); nt.links.new(nm.outputs[0], p.inputs['Normal'])
    return m


def noise_bump(nt, p, scale, strength):
    tc = nt.nodes.new('ShaderNodeTexCoord'); nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = scale; nz.inputs['Detail'].default_value = 3
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    b = nt.nodes.new('ShaderNodeBump'); b.inputs['Strength'].default_value = strength; b.inputs['Distance'].default_value = .01
    nt.links.new(nz.outputs['Fac'], b.inputs['Height']); nt.links.new(b.outputs[0], p.inputs['Normal'])


def gilt(name):
    """Gilded moulding: warm gold, worn and darker in the hollows."""
    m, nt, p = principled(name, (.80, .6, .3), .32, Metallic=1.0)
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion'); ao.inputs['Distance'].default_value = .012; ao.samples = 8
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = .35; ramp.color_ramp.elements[0].color = (.32, .2, .08, 1)
    ramp.color_ramp.elements[1].position = .95; ramp.color_ramp.elements[1].color = (.83, .63, .33, 1)
    nt.links.new(ao.outputs['AO'], ramp.inputs[0]); nt.links.new(ramp.outputs[0], p.inputs['Base Color'])
    tc = nt.nodes.new('ShaderNodeTexCoord'); nz = nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 140
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    rr = nt.nodes.new('ShaderNodeMapRange'); rr.inputs['To Min'].default_value = .22; rr.inputs['To Max'].default_value = .45
    nt.links.new(nz.outputs['Fac'], rr.inputs['Value']); nt.links.new(rr.outputs[0], p.inputs['Roughness'])
    noise_bump(nt, p, 600, .15)
    return m


wall_m = scan('paint', 'beige_wall_001', normal=.25, rough=1., colour=ROOM['wall'], periodic=True)
wall_m.node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = .35
# keep painted walls matt whatever the scan's roughness
_rough = [n for n in wall_m.node_tree.nodes if n.type == 'MATH'][0]
_rough.operation = 'MULTIPLY_ADD'; _rough.inputs[1].default_value = .25; _rough.inputs[2].default_value = .7

FIN = {
    'black': scan('black', 'black_oak_veneer', tint=(.16, .15, .14), rough=.85, normal=.25, coat=.15),
    'oak': scan('oak', 'oak_veneer_01', tint=(.95, 1, 1.05), sat=.8, rough=.9, normal=.35, coat=.05),
    'paleoak': scan('paleoak', 'white_oak_veneer', rough=.9, normal=.3),
    # light, honey-pale oak (日系)
    'lightoak': scan('lightoak', 'white_oak_veneer', tint=(3.3, 3.25, 2.45), sat=.8, rough=.85, normal=.3, coat=.05),
    'walnut': scan('walnut', 'black_walnut_veneer_01', tint=(.34, .29, .26), sat=.95, rough=.8, normal=.35, coat=.25),
    'white': scan('whitepaint', 'oak_veneer_01', normal=.08, rough=.55, colour=(.83, .82, .79)),
    'gilt': gilt('gilt'),
}
FURN = {
    'walnut': scan('walnut_f', 'black_walnut_veneer_01', tint=(.42, .3, .22), sat=1., rough=.75, normal=.3, coat=.35),
    'oak': scan('oak_f', 'oak_veneer_01', tint=(.95, 1, 1.05), sat=.8, rough=.85, normal=.3, coat=.1),
    'paleoak': FIN['paleoak'],
    'lightoak': FIN['lightoak'],
    'white': principled('white_f', (.82, .81, .78), .35, **{'Coat Weight': .15})[0],
    'black': principled('black_f', (.025, .024, .023), .3, **{'Coat Weight': .5, 'Coat Roughness': .15})[0],
}
brass = principled('brass', (.78, .58, .32), .28, Metallic=1.0)[0]
mat_board, nt, p = principled('matboard', (.9, .895, .87), .95, **{'Specular IOR Level': .2})
noise_bump(nt, p, 900, .05)
card_m, nt, p = principled('card', (.88, .875, .85), .7, **{'Specular IOR Level': .3})
print_m, nt, PRINT = principled('print', (0, 0, 0), .55, **{'Specular IOR Level': .3})
glass = bpy.data.materials.new('glass'); glass.use_nodes = True
gnt = glass.node_tree; gnt.nodes.remove(gnt.nodes['Principled BSDF'])
g = gnt.nodes.new('ShaderNodeBsdfGlass'); g.inputs['IOR'].default_value = 1.15; g.inputs['Roughness'].default_value = 0
# Low-reflection glass as the camera sees it; every other ray passes straight through, as it nearly
# does through a thin pane. (Refracted bounce light counts as caustics, which are off, and without
# this the mats and prints lose all the room's bounce light.)
lp = gnt.nodes.new('ShaderNodeLightPath'); tr = gnt.nodes.new('ShaderNodeBsdfTransparent'); mx = gnt.nodes.new('ShaderNodeMixShader')
gnt.links.new(lp.outputs['Is Camera Ray'], mx.inputs[0]); gnt.links.new(tr.outputs[0], mx.inputs[1]); gnt.links.new(g.outputs[0], mx.inputs[2])
gnt.links.new(mx.outputs[0], gnt.nodes['Material Output'].inputs[0])


# ------------------------------------------------------------------ geometry
def smooth(o, angle=35):
    for f in o.data.polygons:
        f.use_smooth = True
    if hasattr(o.data, 'set_sharp_from_angle'):
        o.data.set_sharp_from_angle(angle=math.radians(angle))


def bevel(o, width, segs=3):
    b = o.modifiers.new('b', 'BEVEL'); b.width = width; b.segments = segs; b.limit_method = 'ANGLE'
    smooth(o)


def box(name, mn, mx, m, bev=0.):
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector([(mn[i] + mx[i]) / 2 + v.co[i] * (mx[i] - mn[i]) for i in range(3)])
    bm.to_mesh(me); bm.free()
    o = link(bpy.data.objects.new(name, me)); o.data.materials.append(m)
    if bev:
        bevel(o, bev)
    return o


def rings(name, ow, oh, profile, m, closed=True):
    """A rectangular moulding from a profile of (inset from the outer edge, height out from the
    back), in the x/z plane, its back at y=0 and its face towards -y. Corners are mitred."""
    bm = bmesh.new(); loops = []
    for inset, d in profile:
        w, h = ow - 2 * inset, oh - 2 * inset
        loops.append([bm.verts.new((sx * w / 2, -d, sz * h / 2)) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
    pairs = list(zip(loops, loops[1:])) + ([(loops[-1], loops[0])] if closed else [])
    for a, b in pairs:
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = link(bpy.data.objects.new(name, me)); o.data.materials.append(m)
    return o


def profile(kind, pw, pd):
    if kind == 'gilt':
        pts = [(0, 0), (0, .5), (.03, .78), (.1, .96), (.2, 1.0), (.3, .92), (.4, .8), (.48, .82), (.55, .9), (.62, .95),
               (.69, .9), (.76, .74), (.84, .67), (.92, .7), (1.0, .6), (1.0, 0)]
        return [(x * pw, y * pd) for x, y in pts]
    return [(0, 0), (0, pd), (pw, pd), (pw, 0)]


PRINTS, CARDS, LIGHT_TARGETS = [], [], []


def frame(kind, cx, cz, ww, wh, mat_m, prof, extra, base_z=None):
    fin = extra.get('finish', 'black')
    gilded = fin == 'gilt'
    pd = extra.get('depth', .045 if gilded else max(.022, prof * 1.25))
    iw, ih = ww + 2 * mat_m, wh + 2 * mat_m
    ow, oh = iw + 2 * prof, ih + 2 * prof
    root = link(bpy.data.objects.new('frame', None))
    mo = rings('moulding', ow, oh, profile('gilt' if gilded else 'flat', prof, pd), FIN[fin])
    if gilded:
        smooth(mo, 50)
    else:
        bevel(mo, min(.0018, prof * .08))
    parts = [mo]
    my = -pd * .35
    if mat_m:
        m = rings('mat', iw, ih, [(0, 0), (0, .0016), (mat_m - .0016, .0016), (mat_m, 0)], mat_board)
        m.location.y = my; parts.append(m)
    pw_, ph_ = (ww + .012, wh + .012) if mat_m else (iw, ih)
    me = bpy.data.meshes.new('print'); bm = bmesh.new()
    vs = [bm.verts.new((sx * pw_ / 2, 0, sz * ph_ / 2)) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    bm.faces.new(vs); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    pr = link(bpy.data.objects.new('print', me)); pr.data.materials.append(print_m); pr.location.y = my + .0012
    if pr.data.polygons[0].normal.y > 0:
        pr.data.flip_normals()
    parts.append(pr)
    gl = box('glass', (-iw / 2 + .001, my - .0041, -ih / 2 + .001), (iw / 2 - .001, my - .0021, ih / 2 - .001), glass)
    gl.visible_shadow = False; parts.append(gl)
    parts.append(box('backing', (-iw / 2, my + .0015, -ih / 2), (iw / 2, my + .004, ih / 2), mat_board))
    for o in parts:
        o.parent = root
    if kind == 'lean':
        a = math.radians(9 if oh < .5 else 7)
        root.rotation_euler = (-a, 0, 0); root.location = (cx, 0, base_z + oh / 2)
        bpy.context.view_layer.update()
        top = root.matrix_world @ Vector((0, 0, oh / 2)); root.location.y += -.004 - top.y
        bpy.context.view_layer.update()
        foot = min((root.matrix_world @ Vector((0, y, -oh / 2))).z for y in (0, -pd))
        root.location.z += base_z - foot
    else:
        a = math.radians(1.2)
        root.rotation_euler = (a, 0, 0); root.location = (cx, -.006 - oh / 2 * math.sin(a), cz)
    bpy.context.view_layer.update()
    # the visible window, where the mat's back meets the print
    win = [root.matrix_world @ Vector((sx * ww / 2, my, sz * wh / 2)) for sx, sz in ((-1, 1), (1, 1), (1, -1), (-1, -1))]
    PRINTS.append(dict(window=win, size=(ww, wh), kind=kind))
    LIGHT_TARGETS.append((cx, root.location.z, ow, oh))
    if extra.get('label'):
        lw, lh = .2, .135
        lx, lz = cx + ow / 2 + .07, min(1.32, cz - oh / 2 + lh / 2 + .02) if kind == 'hang' else cz
        c = box('card', (lx, -.004, lz - lh / 2), (lx + lw, 0, lz + lh / 2), card_m, .0006)
        c.hide_render = True
        CARDS.append(dict(obj=c, quad=[Vector((lx, -.004, lz + lh / 2)), Vector((lx + lw, -.004, lz + lh / 2)),
                                       Vector((lx + lw, -.004, lz - lh / 2)), Vector((lx, -.004, lz - lh / 2))]))
    return root


def sideboard(x0, x1, top, fin, doors=4):
    m = FURN[fin]; d = .45; y0 = -.02 - d
    box('sb_top', (x0 - .015, y0 - .015, top - .03), (x1 + .015, -.02, top), m, .003)
    box('sb_body', (x0, y0 + .01, .14), (x1, -.025, top - .03), m, .002)
    for lx in (x0 + .08, x1 - .08):
        for ly in (y0 + .06, -.08):
            box('leg', (lx - .018, ly - .018, 0), (lx + .018, ly + .018, .14), m, .003)
    gap = .004; dw = (x1 - x0 - .02 - gap * (doors - 1)) / doors
    for i in range(doors):
        x = x0 + .01 + i * (dw + gap)
        box('door', (x, y0 - .002, .155), (x + dw, y0 + .012, top - .045), m, .0015)
        hx = x + dw / 2
        box('pull', (hx - .07, y0 - .02, top - .1), (hx + .07, y0 - .012, top - .09), brass, .002)
        for sx in (-.06, .06):
            box('post', (hx + sx - .004, y0 - .013, top - .099), (hx + sx + .004, y0 - .001, top - .091), brass)
    return top


def console(x0, x1, top, fin):
    m = FURN[fin]; d = .36; y0 = -.02 - d
    box('c_top', (x0, y0, top - .032), (x1, -.02, top), m, .004)
    box('c_apron', (x0 + .03, y0 + .03, top - .11), (x1 - .03, -.05, top - .032), m, .002)
    for lx in (x0 + .03, x1 - .03):
        for ly in (y0 + .03, -.05):
            box('leg', (lx - .016, ly - .016, 0), (lx + .016, ly + .016, top - .032), m, .003)
    return top


def cabinet(x0, x1, top, fin):
    m = FURN[fin]; d = .42; y0 = -.02 - d
    box('cb_plinth', (x0 + .03, y0 + .04, 0), (x1 - .03, -.03, .08), FIN['black'])
    box('cb_body', (x0, y0, .08), (x1, -.02, top), m, .004)
    n = 2; gap = .004; dw = (x1 - x0 - .02 - gap * (n - 1)) / n
    for i in range(n):
        x = x0 + .01 + i * (dw + gap)
        box('door', (x, y0 - .012, .095), (x + dw, y0 + .002, top - .015), m, .0015)
        hx = x + (dw - .06 if i == 0 else .06)
        box('knob', (hx - .008, y0 - .03, top * .55 - .008), (hx + .008, y0 - .012, top * .55 + .008), brass, .003)
    return top


def ledge(x0, x1, z, fin):
    m = FURN[fin]
    box('ledge', (x0, -.135, z - .025), (x1, -.005, z), m, .002)
    box('lip', (x0, -.145, z - .025), (x1, -.13, z + .018), m, .002)
    return z


# ------------------------------------------------------------------ room
SPAN = 40
box('wall', (-SPAN, 0, -.1), (SPAN, .2, 3.2), wall_m)
box('ceiling', (-SPAN, -10, 2.85), (SPAN, .2, 2.95), principled('ceil', (.86, .86, .85), .95)[0])
box('backwall', (-SPAN, -10.2, 0), (SPAN, -10, 3.0), principled('back', tuple(min(.85, c * 1.0) for c in ROOM['wall']), .9)[0])
floor_kind = ROOM.get('floor', 'none')
if floor_kind == 'concrete':
    fl = scan('concrete', 'smooth_concrete_floor', tint=(4.3, 4.25, 4.15), sat=0, rough=.55, normal=.3, periodic=True)
elif floor_kind == 'planks':
    fl = scan('planks', 'plank_flooring_02', tint=(.62, .55, .55), sat=.55, rough=.8, normal=.4, coat=.15, periodic=True)
else:
    fl = scan('floorwood', 'oak_veneer_01', tint=(.7, .6, .5), rough=.9, normal=.3, periodic=True)
box('floor', (-SPAN, -10, -.1), (SPAN, .2, 0), fl)
trim = ROOM.get('trim', 'skirting')
if trim == 'shadowgap':
    box('shadowgap', (-SPAN, -.012, 0), (SPAN, 0, .012), FIN['black'])
elif trim == 'dado':
    dark = principled('dado', tuple(c * .8 for c in ROOM['wall']), .45, **{'Coat Weight': .2})[0]
    box('skirting', (-SPAN, -.018, 0), (SPAN, 0, .16), dark, .003)
    box('rail', (-SPAN, -.03, .86), (SPAN, 0, .92), dark, .006)
    box('rail2', (-SPAN, -.02, .84), (SPAN, 0, .86), dark, .002)
    pw = P / 5
    for k in range(-30, 31):
        x = k * pw
        for (a, b, c, d_) in ((x - pw * .42, .22, x + pw * .42, .24), (x - pw * .42, .74, x + pw * .42, .76)):
            box('panel', (a, -.012, b), (c, 0, d_), dark, .003)
        for xx in (x - pw * .42, x + pw * .42 - .02):
            box('panel', (xx, -.012, .22), (xx + .02, 0, .76), dark, .003)
else:
    box('skirting', (-SPAN, -.014, 0), (SPAN, 0, .1), wall_m, .002)

# ------------------------------------------------------------------ the Japanese home's furniture and things
import random  # noqa: E402
RNG = random.Random(f'{A.room}/{A.section}')


def ceramic(name, colour, rough, coat=0.):
    m, nt, p = principled(name, colour, rough, **{'Coat Weight': coat, 'Coat Roughness': .2})
    noise_bump(nt, p, 260, .06)
    return m


GLAZE = {
    'white': ceramic('glaze_white', (.74, .72, .67), .32, .35),
    'grey': ceramic('stoneware', (.30, .29, .27), .78),
    'clay': ceramic('clay', (.42, .29, .2), .85),
    'black': ceramic('glaze_black', (.035, .033, .03), .35, .4),
}
# Spines as on a real shelf: mostly white and cream, some grey and kraft, a little colour.
COVERS = [(.8, .78, .72), (.78, .76, .7), (.74, .7, .62), (.66, .62, .55), (.36, .39, .38), (.55, .5, .42), (.16, .17, .19),
          (.62, .6, .56), (.45, .33, .27), (.25, .32, .42), (.5, .42, .18), (.3, .4, .3)]
PAGES = principled('pages', (.82, .8, .74), .9)[0]
LINEN = principled('linen', (.6, .56, .48), 1.0)[0]
HOLE = principled('hole', (.012, .01, .008), 1.0)[0]
FILEBOX = principled('filebox', (.05, .05, .055), .55)[0]
GREYBOX = principled('greybox', (.2, .2, .21), .95)[0]
PP = principled('pp', (.78, .78, .76), .45, **{'Coat Weight': .2, 'Coat Roughness': .3})[0]
RATTAN = scan('rattan', 'oak_veneer_01', tint=(.62, .44, .26), sat=1., rough=.95, normal=.8)
LEAF = principled('leaf', (.05, .14, .035), .45, **{'Coat Weight': .25, 'Coat Roughness': .2})[0]
STEM = principled('stem', (.08, .12, .04), .6)[0]


def lathe(name, pts, m, segs=48):
    """A turned shape from a profile of (radius, height) points, from the foot out and up; a radius
    of 0 closes the shape on its axis."""
    bm = bmesh.new(); rings_ = []
    for r, z in pts:
        if r <= 1e-6:
            rings_.append([bm.verts.new((0, 0, z))])
        else:
            rings_.append([bm.verts.new((r * math.cos(2 * math.pi * i / segs), r * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)])
    for a, b in zip(rings_, rings_[1:]):
        for i in range(segs):
            j = (i + 1) % segs
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1:
                bm.faces.new((a[i], a[j], b[0]))
            else:
                bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = link(bpy.data.objects.new(name, me)); o.data.materials.append(m)
    smooth(o, 60)
    return o


def vase(x, z, h, r, glaze, y=-.22):
    pts = [(0, 0), (r * .8, 0), (r * .97, h * .05), (r, h * .3), (r * .92, h * .6), (r * .62, h * .84), (r * .5, h * .95),
           (r * .52, h), (r * .44, h), (r * .42, h * .9), (r * .5, h * .7), (0, h * .7)]
    o = lathe('vase', pts, GLAZE[glaze]); o.location = (x, y, z)


def jar(x, z, h, r, glaze, y=-.22):
    pts = [(0, 0), (r * .75, 0), (r * .95, h * .1), (r, h * .5), (r * .9, h * .85), (r * .55, h * .97), (r * .5, h),
           (r * .42, h), (r * .4, h * .9), (0, h * .9)]
    o = lathe('jar', pts, GLAZE[glaze]); o.location = (x, y, z)


def bowl(x, z, r, glaze, y=-.22):
    h = r * .45
    pts = [(0, 0), (r * .42, 0), (r * .5, h * .08), (r * .8, h * .4), (r, h), (r * .95, h), (r * .76, h * .45),
           (r * .42, h * .14), (0, h * .14)]
    o = lathe('bowl', pts, GLAZE[glaze]); o.location = (x, y, z)


def book(x0, z0, w, h, d, y0, cover, flat=False, rot=0.):
    """A book: a cover a little bigger than its pages. Upright, w is its thickness; flat, its height."""
    root = link(bpy.data.objects.new('book', None))
    c = principled('cover', cover, .75)[0]
    if flat:
        parts = [box('cover', (-w / 2, -d / 2, 0), (w / 2, d / 2, h), c, .0015),
                 box('pages', (-w / 2 + .004, -d / 2 + .003, .0025), (w / 2 + .0008, d / 2 - .003, h - .0025), PAGES)]
    else:
        parts = [box('cover', (-w / 2, -d / 2, 0), (w / 2, d / 2, h), c, .0015),
                 box('pages', (-w / 2 + .0025, -d / 2 - .0008, .004), (w / 2 - .0025, d / 2 - .004, h - .004), PAGES)]
    for o in parts:
        o.parent = root
    root.location = (x0, y0, z0); root.rotation_euler = (0, 0, rot)
    return root


def books(x, z, n, how, y=-.22, width=.3):
    if how == 'flat':
        zz = z
        for i in range(n):
            t = RNG.uniform(.018, .034); w = RNG.uniform(.2, .26); d = RNG.uniform(.15, .19)
            book(x + RNG.uniform(-.012, .012), zz, w, t, d, y, RNG.choice(COVERS), flat=True, rot=math.radians(RNG.uniform(-6, 6)))
            zz += t
        return zz
    xx = x - width / 2
    while xx < x + width / 2:
        t = RNG.uniform(.018, .042); h = RNG.uniform(.17, .25); d = RNG.uniform(.13, .17)
        book(xx + t / 2, z, t, h, d, y, RNG.choice(COVERS))
        xx += t + .001
    return z


def disc(name, x, y, z, rx, rz, m):
    """A flat oval facing the camera: the finger hole in a drawer front."""
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, segments=32, radius=1)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = link(bpy.data.objects.new(name, me)); o.data.materials.append(m)
    o.scale = (rx, rz, 1); o.rotation_euler = (math.pi / 2, 0, 0); o.location = (x, y, z)
    return o


def plant(x, z, h=.32, y=-.15):
    """A small potted plant: round leaves on thin stems over a white pot."""
    lathe('pot', [(0, 0), (.055, 0), (.07, .1), (.065, .1), (.05, .02), (0, .02)], GLAZE['white']).location = (x, y, z)
    r = random.Random(f'{A.room}/{A.section}/plant/{x}')
    for k in range(16):
        a = r.uniform(0, 2 * math.pi); up = r.uniform(.35, 1.0); reach = r.uniform(.05, .14)
        tip = Vector((x + math.cos(a) * reach, y + math.sin(a) * reach * .8, z + .1 + (h - .12) * up))
        base = Vector((x, y, z + .09))
        d = tip - base
        me = bpy.data.meshes.new('stem'); bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=.0018, radius2=.0012, depth=d.length)
        bm.to_mesh(me); bm.free()
        st = link(bpy.data.objects.new('stem', me)); st.data.materials.append(STEM)
        st.location = (base + tip) / 2; st.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
        me = bpy.data.meshes.new('leaf'); bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=8, radius=1)
        bm.to_mesh(me); bm.free()
        lf = link(bpy.data.objects.new('leaf', me)); lf.data.materials.append(LEAF); smooth(lf, 80)
        size = r.uniform(.03, .045)
        lf.scale = (size, size * .9, .003); lf.location = tip
        out = Vector((math.cos(a), math.sin(a) * .8, .9 + up)).normalized()
        lf.rotation_euler = out.to_track_quat('Z', 'Y').to_euler()


def drawer_front(x0, x1, z0, z1, y0, m):
    box('drawer', (x0, y0 + .001, z0), (x1, y0 + .018, z1), m, .0008)
    disc('hole', (x0 + x1) / 2, y0 + .0004, z1 - .045, .026, .009, HOLE)


def cubby(what, x0, x1, z0, z1, y0, yb, m):
    """What one open box of the shelf holds."""
    w, h, mx, yc = x1 - x0, z1 - z0, (x0 + x1) / 2, (y0 + yb) / 2
    if what == 'drawers2':
        mid = (z0 + z1) / 2
        drawer_front(x0 + .002, x1 - .002, z0 + .002, mid - .001, y0, m)
        drawer_front(x0 + .002, x1 - .002, mid + .001, z1 - .002, y0, m)
    elif what == 'drawer':
        drawer_front(x0 + .002, x1 - .002, z0 + .002, z1 - .002, y0, m)
    elif what in ('books', 'mags'):
        xx, end = x0 + .004, x0 + w * RNG.uniform(.62, .92)
        while xx < end:
            if what == 'mags':
                t = RNG.uniform(.006, .012); bh = h * RNG.uniform(.74, .8); col = RNG.choice(COVERS[:4])
            else:
                t = RNG.uniform(.016, .04); bh = h * RNG.uniform(.55, .82); col = RNG.choice(COVERS)
            d = RNG.uniform(.17, .22)
            book(xx + t / 2, z0, t, bh, d, yb - d / 2 - .01, col)
            xx += t + .0008
    elif what == 'files':
        xx = x0 + .006
        for _ in range(3 if w < .36 else 4):
            box('file', (xx, yb - .25, z0), (xx + .085, yb - .01, z0 + h * .8), FILEBOX, .003)
            xx += .088
    elif what == 'pp':
        bw = w - .02
        box('pp', (mx - bw / 2, yb - .25, z0), (mx + bw / 2, yb - .01, z0 + h * .45), PP, .006)
        box('pp', (mx - bw / 2, yb - .25, z0 + h * .46), (mx + bw / 2, yb - .01, z0 + h * .91), PP, .006)
    elif what == 'greybox':
        bw = w - .03
        box('greybox', (mx - bw / 2, yb - .25, z0), (mx + bw / 2, yb - .01, z0 + h * .62), GREYBOX, .006)
        box('lid', (mx - bw / 2 - .003, yb - .253, z0 + h * .6), (mx + bw / 2 + .003, yb - .007, z0 + h * .66), GREYBOX, .004)
    elif what == 'basket':
        bw = w * .82
        box('basket', (mx - bw / 2, yb - .24, z0), (mx + bw / 2, yb - .02, z0 + h * .5), RATTAN, .01)
    elif what == 'bowl':
        zz = books(mx, z0, 2, 'flat', y=yc)
        bowl(mx, zz, min(.09, w * .25), 'white', y=yc)
    elif what == 'vase':
        vase(mx, z0, min(h * .7, .24), .05, 'white', y=yc)
    elif what == 'jar':
        jar(mx, z0, min(h * .6, .2), .075, 'clay', y=yc)


def stack(x0, x1, rows, fin, fill=()):
    """A stacking shelf in the Japanese way: oak boards of 2 cm meeting flush, sides from floor to
    top, open boxes of 40 cm, the wall showing through. Returns its top."""
    m = FURN[fin]; t = .02; pitch = .40; d = .28; yb = -.008; y0 = yb - d
    top = rows * pitch + t
    cols = max(1, round((x1 - x0 - t) / pitch)); cw = (x1 - x0 - t) / cols
    box('side', (x0, y0, 0), (x0 + t, yb, top), m)
    box('side', (x1 - t, y0, 0), (x1, yb, top), m)
    for r in range(rows + 1):
        z = r * pitch
        box('board', (x0 + t, y0, z), (x1 - t, yb, z + t), m)
    for r in range(rows):
        for c in range(1, cols):
            xv = x0 + c * cw
            box('divider', (xv, y0, r * pitch + t), (xv + t, yb, (r + 1) * pitch), m)
    for k, what in enumerate(fill):
        c, r = k % cols, k // cols
        if r < rows and what:
            cubby(what, x0 + c * cw + t, x0 + (c + 1) * cw, r * pitch + t, (r + 1) * pitch, y0, yb, m)
    return top


top = None
for f in SEC.get('furniture', []):
    kind = f[0]
    if kind == 'sideboard':
        top = sideboard(f[1], f[2], f[3], f[4], f[5] if len(f) > 5 else 4)
    elif kind == 'console':
        top = console(f[1], f[2], f[3], f[4])
    elif kind == 'cabinet':
        top = cabinet(f[1], f[2], f[3], f[4])
    elif kind == 'ledge':
        top = ledge(f[1], f[2], f[3], f[4])
    elif kind == 'stack':
        top = stack(*f[1:])
for d_ in SEC.get('decor', []):
    kind = d_[0]
    if kind == 'vase':
        vase(*d_[1:])
    elif kind == 'jar':
        jar(*d_[1:])
    elif kind == 'bowl':
        bowl(*d_[1:])
    elif kind == 'books':
        books(*d_[1:])
    elif kind == 'plant':
        plant(*d_[1:])
for fr in SEC['frames']:
    kind, cx, cz, ww, wh, mm, prof, extra = fr
    frame(kind, cx, cz, ww, wh, mm, prof, extra, base_z=extra.get('base', top))


def area(name, loc, target, w, h, power, colour, glossy=True):
    l = bpy.data.lights.new(name, 'AREA'); l.shape = 'RECTANGLE'; l.size = w; l.size_y = h
    l.energy = power; l.color = colour
    o = link(bpy.data.objects.new(name, l)); o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    o.visible_glossy = glossy
    return o


def pane(x, z, w, h, strength):
    """Something bright behind the camera for the glass to reflect, unseen otherwise."""
    em = bpy.data.materials.new('pane'); em.use_nodes = True; ent = em.node_tree
    ent.nodes.remove(ent.nodes['Principled BSDF']); e = ent.nodes.new('ShaderNodeEmission'); e.inputs[1].default_value = strength
    ent.links.new(e.outputs[0], ent.nodes['Material Output'].inputs[0])
    o = box('pane', (x - w / 2, -9.99, z - h / 2), (x + w / 2, -9.98, z + h / 2), em)
    o.visible_camera = False; o.visible_diffuse = False; o.visible_shadow = False


world = bpy.data.worlds.new('w'); S.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (.6, .63, .68, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = .02
if ROOM['light'] == 'window':
    # Daylight: a tall window up and to the left in every section, and soft light from behind the camera.
    for k in range(-5, 6):
        c = k * P
        area('window', (c - 2.0, -2.3, 1.85), (c + .7, 0, 1.3), 1.5, 2.0, 1700, (1, .985, .965))
        pane(c + .7, 1.5, 1.6, 1.3, 7)
    area('fill', (0, -9.9, 1.6), (0, 0, 1.6), SPAN * 2, 1.8, 14 * SPAN * 2, (.95, .975, 1), glossy=False)
else:
    amb = ROOM.get('ambient', 1.0)
    area('ceilinglight', (0, -2.4, 2.8), (0, -2.4, 0), SPAN * 2, 2.6, 20 * SPAN * 2 * amb, (.96, .97, 1), glossy=False)
    area('fill', (0, -9.9, 1.5), (0, 0, 1.5), SPAN * 2, 1.8, 12 * SPAN * 2 * amb, (.96, .97, 1), glossy=False)
    # a wall-washer strip along the ceiling, so the wall falls off softly below the spots, not into black
    area('wash', (0, -1.3, 2.75), (0, 0, .9), SPAN * 2, .25, 10 * SPAN * 2 * amb, (.97, .975, 1), glossy=False)
    for k in range(-5, 6):
        pane(k * P, 2.4, 2.4, .5, 6)
    targets = list(LIGHT_TARGETS)
    if SEC.get('title'):
        tx, tz, tw, th = SEC['title']
        targets.append((tx, tz, tw * .7, th * 1.4))
    for cx, cz, ow, oh in targets:
        l = bpy.data.lights.new('spot', 'SPOT')
        big = max(ow, oh)
        l.energy = 320 + 440 * big; l.spot_size = math.radians(min(80, 44 + 30 * big)); l.spot_blend = 1.0
        l.shadow_soft_size = .05; l.color = ROOM.get('spot', (1, .9, .78))
        o = link(bpy.data.objects.new('spot', l)); o.location = (cx - .1, -1.05, 2.75)
        o.rotation_euler = (Vector((cx, 0, cz - .06)) - o.location).to_track_quat('-Z', 'Y').to_euler()

# ------------------------------------------------------------------ camera
VWI = P * IW / A.res
cam = bpy.data.cameras.new('cam'); cam.sensor_fit = 'HORIZONTAL'; cam.sensor_width = 36
cam.lens = 36 * CAM['dist'] / VWI; cam.clip_end = 60; cam.shift_y = CAM['shift'] * P / VWI
co = link(bpy.data.objects.new('cam', cam)); co.location = (0, -CAM['dist'], CAM['z']); co.rotation_euler = (math.pi / 2, 0, 0)
S.camera = co
bpy.context.view_layer.update()


def px(v):
    p = world_to_camera_view(S, co, v)
    return [p.x * IW, (1 - p.y) * IH]


meta = dict(room=A.room, section=A.section, width=IW, height=IH, margin=MPX, metre=A.res / P,
            prints=[dict(quad=[px(v) for v in p['window']], size=p['size'], kind=p['kind']) for p in PRINTS],
            cards=[dict(quad=[px(v) for v in c['quad']]) for c in CARDS])
if SEC.get('title'):
    tx, tz, tw, th = SEC['title']
    a, b = px(Vector((tx - tw / 2, 0, tz + th / 2))), px(Vector((tx + tw / 2, 0, tz - th / 2)))
    meta['title'] = [a[0], a[1], b[0] - a[0], b[1] - a[1]]
json.dump(meta, open(os.path.join(A.out, 'meta.json'), 'w'), indent=1)


def bbox(quads, pad):
    xs = [p[0] for q in quads for p in q]; ys = [p[1] for q in quads for p in q]
    return max(0, min(xs) - pad), max(0, min(ys) - pad), min(IW, max(xs) + pad), min(IH, max(ys) + pad)


def render(name, border=None):
    S.render.use_border = bool(border); S.render.use_crop_to_border = False
    if border:
        x0, y0, x1, y1 = border
        S.render.border_min_x, S.render.border_max_x = x0 / IW, x1 / IW
        S.render.border_min_y, S.render.border_max_y = 1 - y1 / IH, 1 - y0 / IH
    path = os.path.join(A.out, name + '.exr')
    S.render.filepath = path
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(path)
    a = np.empty(IW * IH * 4, np.float32); im.pixels.foreach_get(a)
    np.save(os.path.join(A.out, name + '.npy'), a.reshape(IH, IW, 4)[::-1, :, :3].astype(np.float16))
    bpy.data.images.remove(im); os.remove(path)


PRINT.inputs['Base Color'].default_value = (0, 0, 0, 1)
render('k')
if PRINTS:
    PRINT.inputs['Base Color'].default_value = (.8, .8, .8, 1)
    render('w', bbox([p['quad'] for p in meta['prints']], 24))
    PRINT.inputs['Base Color'].default_value = (0, 0, 0, 1)
if CARDS:
    for c in CARDS:
        c['obj'].hide_render = False
    render('cards', bbox([c['quad'] for c in meta['cards']], 48))
print('SECTION DONE', A.room, A.section)
