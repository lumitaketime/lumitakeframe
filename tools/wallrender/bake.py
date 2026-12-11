"""Turns rendered sections (scene.py) into what the app draws, and checks the result.

  python3 tools/wallrender/bake.py ROOM [--src tools/wallrender/out] [--dst public/walls]
                                        [--preview PHOTOS_DIR OUT.jpg]

Per section, in public/walls/ROOM/:
  SEC.webp        the room as it looks with every print black (sRGB), except inside the prints,
                  which hold only the glass's reflection, encoded to be laid over the photos with
                  'screen'
  SEC-light.webp  the light falling on the prints, cropped to them: photos are multiplied by it
  SEC-cards.webp  the label cards with a feathered edge, laid over the wall when labels are shown
and rooms.json, where every print, card and title sits, in section pixels.

Exposure and white balance are fixed per room, from its first framed section, so sections
match wherever they join. Canvas blends in sRGB; the photo x light product is exact there for a
pure 2.2 gamma, and the reflection is encoded so 'screen' over an 18% grey adds it exactly.
"""
import argparse, json, os, sys
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from rooms import ROOMS  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument('room'); ap.add_argument('--src', default=os.path.join(HERE, 'out'))
ap.add_argument('--dst', default=os.path.join(HERE, '..', '..', 'public', 'walls'))
ap.add_argument('--preview', nargs=2, metavar=('PHOTOS', 'OUT'))
ap.add_argument('--quality', type=int, default=92)
A = ap.parse_args()
ROOM = ROOMS[A.room]
SHOULDER = .84
GAMMA = 2.2


def enc(x):
    return np.clip(x, 0, 1) ** (1 / GAMMA)


def dec(x):
    return np.clip(x, 0, 1) ** GAMMA


def shoulder(x):
    return np.where(x > SHOULDER, SHOULDER + (1 - SHOULDER) * (1 - np.exp(-(x - SHOULDER) / (1 - SHOULDER))), x)


def coverage(quads, h, w, ss=4):
    """Anti-aliased coverage of the print windows."""
    im = Image.new('L', (w * ss, h * ss), 0); d = ImageDraw.Draw(im)
    for q in quads:
        d.polygon([(x * ss, y * ss) for x, y in q], fill=255)
    return np.asarray(im.resize((w, h), Image.BOX), np.float32) / 255


def load(sec):
    d = os.path.join(A.src, A.room, sec['id'])
    meta = json.load(open(os.path.join(d, 'meta.json')))
    get = lambda n: np.load(os.path.join(d, n + '.npy')).astype(np.float32) if os.path.exists(os.path.join(d, n + '.npy')) else None
    return meta, get('k'), get('w'), get('cards')


def median(a, box):
    x0, y0, x1, y1 = (int(round(v)) for v in box)
    return np.median(a[y0:y1, x0:x1].reshape(-1, 3), 0)


def calibrate():
    """One exposure and white balance for the whole room, from its first framed section: the
    plain wall sets the exposure, the mat (a known near-white) the balance."""
    sec = next(s for s in ROOM['sections'] if s['frames'] and any(f[5] for f in s['frames'])
               and os.path.exists(os.path.join(A.src, A.room, s['id'], 'k.npy')))
    meta, k, _, _ = load(sec)
    H, W, M = meta['height'], meta['width'], meta['margin']
    p = next(p for p, f in zip(meta['prints'], sec['frames']) if f[5])
    (x0, y0), (x1, _) = p['quad'][0], p['quad'][1]
    mm = next(f[5] for f in sec['frames'] if f[5]) * meta['metre']
    mat = median(k, (x0 + (x1 - x0) * .3, y0 - mm * .75, x0 + (x1 - x0) * .7, y0 - mm * .3))
    wall = median(k, (W - M - (W - 2 * M) * .12, H * .05, W - M - (W - 2 * M) * .02, H * .16))
    track = ROOM['light'] == 'track'
    if track:
        # spotlit rooms: balance and expose on the mat, keeping a little of the lamps' warmth
        wb = np.array([1, .968, .925]) / (mat / mat.mean()); ex = .55 / (mat * wb).mean()
    else:
        ratio = np.sqrt((mat / mat.mean()) * (wall / wall.mean()))
        wb = np.array([1, .985, .955]) / ratio; ex = .62 / (wall * wb).mean()
    return ex * wb


def webp(a, path, alpha=None):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))
    if alpha is not None:
        im.putalpha(Image.fromarray((np.clip(alpha, 0, 1) * 255 + .5).astype(np.uint8)))
    im.save(path, 'WEBP', quality=A.quality, method=6, **({'alpha_quality': 90} if alpha is not None else {}))
    return os.path.basename(path)


def crop_box(quads, pad, w, h):
    xs = [x for q in quads for x, _ in q]; ys = [y for q in quads for _, y in q]
    return (max(0, int(min(xs)) - pad), max(0, int(min(ys)) - pad), min(w, int(np.ceil(max(xs))) + pad), min(h, int(np.ceil(max(ys))) + pad))


def bake():
    gain = calibrate()
    out = os.path.join(A.dst, A.room); os.makedirs(out, exist_ok=True)
    room = dict(sections=[])
    for sec in ROOM['sections']:
        if not os.path.exists(os.path.join(A.src, A.room, sec['id'], 'k.npy')):
            print('not rendered yet:', A.room, sec['id']); continue
        meta, k, w, cards = load(sec)
        H, W = meta['height'], meta['width']
        k = k * gain
        quads = [p['quad'] for p in meta['prints']]
        m = coverage(quads, H, W)[..., None]
        plate = enc(shoulder(k)) * (1 - m)
        entry = dict(id=sec['id'], plate=f'{A.room}/' + webp(plate, os.path.join(out, sec['id'] + '.webp')),
                     prints=[dict(quad=[[round(x, 2), round(y, 2)] for x, y in p['quad']], size=p['size'], kind=p['kind'])
                             for p in meta['prints']])
        # each label card belongs to the next print that has one
        cardq = iter(meta['cards'])
        for p, f in zip(entry['prints'], sec['frames']):
            if f[7].get('label'):
                p['card'] = [[round(x, 2), round(y, 2)] for x, y in next(cardq)['quad']]
        if quads:
            light = np.maximum(w * gain - k, 0) / .8
            e = shoulder(light)
            mid = (.18 * e) ** (1 / GAMMA)
            refl = ((np.clip(.18 * e + k, 0, 1)) ** (1 / GAMMA) - mid) / np.maximum(1 - mid, 1e-3)
            plate = plate + np.clip(refl, 0, 1) * m
            webp(plate, os.path.join(out, sec['id'] + '.webp'))
            x0, y0, x1, y1 = crop_box(quads, 3, W, H)
            entry['light'] = dict(file=f'{A.room}/' + webp(enc(e)[y0:y1, x0:x1], os.path.join(out, sec['id'] + '-light.webp')),
                                  x=x0, y=y0)
        if cards is not None and meta['cards']:
            cq = [c['quad'] for c in meta['cards']]
            x0, y0, x1, y1 = crop_box(cq, 36, W, H)
            patch = enc(shoulder(cards[y0:y1, x0:x1] * gain))
            # each card fades out on its own, so the picture never covers what lies between them,
            # and never a print (the cards pass has the prints black)
            alpha = np.zeros((y1 - y0, x1 - x0), np.float32)
            for q in cq:
                a0, b0, a1, b1 = crop_box([q], 36, W, H)
                hh, ww = b1 - b0, a1 - a0
                fx = np.clip(np.minimum(np.arange(ww), ww - 1 - np.arange(ww)) / 24, 0, 1)
                fy = np.clip(np.minimum(np.arange(hh), hh - 1 - np.arange(hh)) / 24, 0, 1)
                r = alpha[b0 - y0:b1 - y0, a0 - x0:a1 - x0]
                np.maximum(r, np.outer(fy, fx), out=r)
            if quads:
                alpha *= 1 - coverage([[(x - x0, y - y0) for x, y in q] for q in quads], y1 - y0, x1 - x0)
            entry['cards'] = dict(file=f'{A.room}/' + webp(patch, os.path.join(out, sec['id'] + '-cards.webp'), alpha),
                                  x=x0, y=y0)
        if meta.get('title'):
            entry['title'] = [round(v, 1) for v in meta['title']]
        if sec.get('hang'):
            entry['hang'] = sec['hang']
        room['sections'].append(entry)
        print('baked', A.room, sec['id'])
    room.update(width=W - 2 * meta['margin'], height=H, margin=meta['margin'], metre=round(meta['metre'], 3),
                ink=ROOM.get('ink', '#2a2826'), lettering=ROOM.get('lettering', 'serif'))
    path = os.path.join(A.dst, 'rooms.json')
    rooms = json.load(open(path)) if os.path.exists(path) else dict(version=1, rooms={})
    rooms['rooms'][A.room] = room
    json.dump(rooms, open(path, 'w'), separators=(',', ':'))
    return room


def preview(room, photos, outp):
    """What the app draws, done the same way in numpy: photos x light laid over the plate with
    'screen', the label cards on top, a row of sections joined at their margins."""
    names = sorted(f for f in os.listdir(photos) if f.endswith('.jpg'))
    secs = [s for s in room['sections'] if s['prints']] + [s for s in room['sections'] if not s['prints']]
    W, H, M = room['width'], room['height'], room['margin']
    canvas = np.zeros((H, W * len(secs) + 2 * M, 3), np.float32)
    n = 0
    for i, s in enumerate(secs):
        plate = np.asarray(Image.open(os.path.join(A.dst, s['plate'])).convert('RGB'), np.float32) / 255
        if 'light' in s:
            L = s['light']; li = np.asarray(Image.open(os.path.join(A.dst, L['file'])).convert('RGB'), np.float32) / 255
            layer = np.zeros_like(plate)
            for p in s['prints']:
                ph = Image.open(os.path.join(photos, names[n % len(names)])).convert('RGB'); n += 1
                q = np.array(p['quad']); pw, phh = p['size']
                a = pw / phh; iw, ih = ph.size
                ph = ph.crop(((iw - ih * a) / 2, 0, (iw + ih * a) / 2, ih) if iw / ih > a else (0, (ih - iw / a) / 2, iw, (ih + iw / a) / 2))
                x0, y0 = q.min(0); x1, y1 = q.max(0)
                ww, hh = int(round(x1 - x0)), int(round(y1 - y0))
                ph = np.asarray(ph.resize((ww, hh), Image.LANCZOS), np.float32) / 255
                cov = coverage([q - [int(round(x0)), int(round(y0))]], hh, ww)[..., None]
                ys, xs = int(round(y0)), int(round(x0))
                layer[ys:ys + hh, xs:xs + ww] = layer[ys:ys + hh, xs:xs + ww] * (1 - cov) + ph * cov
            hl, wl = li.shape[:2]
            layer[L['y']:L['y'] + hl, L['x']:L['x'] + wl] *= li
            mask = np.zeros(plate.shape[:2], bool); mask[L['y']:L['y'] + hl, L['x']:L['x'] + wl] = True
            layer[~mask] = 0
            plate = 1 - (1 - plate) * (1 - layer)
        if 'cards' in s:
            c = s['cards']; im = Image.open(os.path.join(A.dst, c['file'])).convert('RGBA')
            ci = np.asarray(im, np.float32) / 255
            hc, wc = ci.shape[:2]
            reg = plate[c['y']:c['y'] + hc, c['x']:c['x'] + wc]
            reg[:] = reg * (1 - ci[..., 3:]) + ci[..., :3] * ci[..., 3:]
        x = i * W
        if i:
            ramp = np.clip(np.arange(plate.shape[1]) / (2 * M), 0, 1)[None, :, None]
            ramp[:, 2 * M:] = 1
            canvas[:, x:x + plate.shape[1]] = canvas[:, x:x + plate.shape[1]] * (1 - ramp) + plate * ramp
        else:
            canvas[:, x:x + plate.shape[1]] = plate
    canvas = canvas[:, M:-M]
    Image.fromarray((canvas * 255 + .5).astype(np.uint8)).save(outp, quality=90)
    print('preview', outp, canvas.shape)


if __name__ == '__main__':
    room = bake()
    if A.preview:
        preview(room, *A.preview)
