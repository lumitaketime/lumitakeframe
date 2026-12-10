#!/usr/bin/env python3
"""Downloads the CC0 texture scans the wall scenes use, from Poly Haven (polyhaven.com, CC0),
into tools/wallrender/.cache/textures/<id>/. Only needed to render the rooms again."""
import json, os, sys, urllib.request

TEXTURES = [
    'black_walnut_veneer_01',   # walnut sideboard
    'oak_veneer_01',            # oak frames and table
    'white_oak_veneer',         # pale oak
    'black_oak_veneer',         # black-stained frames
    'beige_wall_001',           # painted wall: relief only, the colour is our own
    'smooth_concrete_floor',    # gallery floor
    'plank_flooring_02',        # museum floor
]
MAPS = {'Diffuse': 'diff', 'nor_gl': 'nor', 'Rough': 'rough'}
here = os.path.dirname(os.path.abspath(__file__))
cache = os.path.join(here, '.cache', 'textures')


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'wallrender/1.0'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


for tid in TEXTURES:
    d = os.path.join(cache, tid)
    os.makedirs(d, exist_ok=True)
    files = json.loads(get(f'https://api.polyhaven.com/files/{tid}'))
    info = json.loads(get(f'https://api.polyhaven.com/info/{tid}'))
    json.dump({'dimensions': info.get('dimensions'), 'name': info.get('name')}, open(os.path.join(d, 'info.json'), 'w'))
    for key, short in MAPS.items():
        out = os.path.join(d, f'{short}.jpg')
        if os.path.exists(out):
            continue
        url = files[key]['2k']['jpg']['url']
        open(out, 'wb').write(get(url))
    print('ok', tid, info.get('dimensions'), file=sys.stderr)
