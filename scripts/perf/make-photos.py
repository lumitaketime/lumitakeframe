"""Synthetic photos for the performance scripts: gradients, shapes and noise with made-up EXIF.
Never use real photos for measurements that may be shared.

  python3 -m venv /tmp/perfenv && /tmp/perfenv/bin/pip install numpy pillow
  /tmp/perfenv/bin/python scripts/perf/make-photos.py big /tmp/photos-big 30      # 6000×4000, every 5th rotated by EXIF
  /tmp/perfenv/bin/python scripts/perf/make-photos.py small /tmp/photos-3000 3000 # 600×400, metadata-heavy projects
"""
import os, sys
import numpy as np
from PIL import Image, ImageDraw

kind, out, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(7)
for i in range(n):
    exif = Image.Exif()
    exif[0x010F] = 'Synthetic'; exif[0x0110] = 'Test Camera'
    exif[0x8769] = {0x9003: f'2026:10:{10 + i // 1000:02d} {9 + (i // 120) % 10:02d}:{(i // 2) % 60:02d}:{(i * 7) % 60:02d}'}
    if kind == 'big':
        W, H = 6000, 4000
        y, x = np.mgrid[0:H, 0:W].astype(np.float32)
        a, b, c = rng.uniform(0, 1, 3)
        img = np.stack([x / W * 180 + a * 60, y / H * 160 + b * 80, (x + y) / (W + H) * 140 + c * 100], -1)
        img += rng.normal(0, 6, (H, W, 3)).astype(np.float32)
        im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
        d = ImageDraw.Draw(im)
        for _ in range(12):
            cx, cy, s = rng.integers(0, W), rng.integers(0, H), rng.integers(200, 900)
            d.ellipse([cx, cy, cx + s, cy + s], fill=tuple(int(v) for v in rng.integers(0, 255, 3)))
        if i % 5 == 4: exif[0x0112] = 6  # a portrait shot saved landscape, turned by EXIF
        im.save(f'{out}/SYN_{i:05d}.jpg', quality=88, exif=exif)
    else:
        w, h = (400, 600) if i % 3 == 2 else (600, 400)
        im = Image.new('RGB', (w, h), ((i * 37) % 256, (i * 91) % 256, (i * 53) % 256))
        ImageDraw.Draw(im).ellipse([w // 4, h // 4, 3 * w // 4, 3 * h // 4], outline=(255, 255, 255), width=8)
        im.save(f'{out}/IMG_{i:05d}.jpg', quality=70, exif=exif)
