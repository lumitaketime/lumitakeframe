# Makes the synthetic HEIC test photos in this folder: gradients with a circle, an EXIF
# capture time and made-up camera fields. No real photos are involved.
#   python3 -m venv .venv && .venv/bin/pip install pillow pillow-heif
#   .venv/bin/python e2e/fixtures/make-heic.py
import colorsys
from pathlib import Path
from PIL import Image, ImageDraw
import pillow_heif

pillow_heif.register_heif_opener()
here = Path(__file__).parent

def make(name, w, h, hue, taken):
    img = Image.new('RGB', (w, h))
    d = ImageDraw.Draw(img)
    for y in range(0, h, 4):
        r, g, b = colorsys.hsv_to_rgb(hue, .45, .5 + .45 * y / h)
        d.rectangle([0, y, w, y + 4], fill=(int(r * 255), int(g * 255), int(b * 255)))
    d.ellipse([w * .3, h * .3, w * .7, h * .7], outline='white', width=max(6, w // 120))
    exif = Image.Exif()
    exif[0x010F] = 'Synthetic'       # Make
    exif[0x0110] = 'Test Camera'     # Model
    ifd = exif.get_ifd(0x8769)
    ifd[0x9003] = taken              # DateTimeOriginal
    ifd[0x829D] = 2.8                # FNumber
    ifd[0x8827] = 200                # ISO
    img.save(here / name, format='HEIF', quality=60, exif=exif.tobytes())
    print(name, (here / name).stat().st_size, 'bytes')

make('synthetic-landscape.heic', 1200, 800, .58, '2026:10:10 14:30:00')
make('synthetic-portrait.heic', 800, 1200, .08, '2026:10:10 14:32:00')

# The same landscape photo with absolute item offsets in iloc (base offset 0), the way Apple
# writes HEIC, so both layouts stay tested.
import struct
data = bytearray((here / 'synthetic-landscape.heic').read_bytes())
def boxes(off, end):
    while off < end:
        size, kind = struct.unpack('>I4s', data[off:off + 8])
        yield off, size, kind.decode('latin1')
        off += size
meta = next((o, s) for o, s, k in boxes(0, len(data)) if k == 'meta')
iloc = next(o for o, s, k in boxes(meta[0] + 12, meta[0] + meta[1]) if k == 'iloc')
p = iloc + 12
version = data[iloc + 8]
offset_size, length_size = data[p] >> 4, data[p] & 15
base_size, index_bits = data[p + 1] >> 4, data[p + 1] & 15
index_size = index_bits if version in (1, 2) else 0
assert version in (0, 1) and base_size == 4 and offset_size == 4, 'unexpected iloc layout'
count = struct.unpack('>H', data[p + 2:p + 4])[0]
p += 4
for _ in range(count):
    p += 2 + (2 if version == 1 else 0) + 2
    base = struct.unpack('>I', data[p:p + 4])[0]
    struct.pack_into('>I', data, p, 0)
    p += 4
    extents = struct.unpack('>H', data[p:p + 2])[0]
    p += 2
    for _ in range(extents):
        at = p + index_size
        struct.pack_into('>I', data, at, struct.unpack('>I', data[at:at + 4])[0] + base)
        p += index_size + offset_size + length_size
(here / 'synthetic-absolute.heic').write_bytes(bytes(data))
print('synthetic-absolute.heic', len(data), 'bytes')
