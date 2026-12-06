"""Packs PNG renderings of icon.svg into a macOS .icns file.

Usage: python3 icns.py <folder with 16.png 32.png 64.png 128.png 256.png 512.png 1024.png> <out.icns>
"""
import struct
import sys
from pathlib import Path

# Icon type -> pixel size of the PNG it holds (the @2x types reuse the next size up).
TYPES = [('icp4', 16), ('icp5', 32), ('icp6', 64), ('ic07', 128), ('ic08', 256), ('ic09', 512), ('ic10', 1024),
         ('ic11', 32), ('ic12', 64), ('ic13', 256), ('ic14', 512)]


def main(src: str, out: str) -> None:
    chunks = b''
    for kind, size in TYPES:
        data = (Path(src) / f'{size}.png').read_bytes()
        assert data[:8] == b'\x89PNG\r\n\x1a\n', f'{size}.png is not a PNG'
        chunks += kind.encode() + struct.pack('>I', len(data) + 8) + data
    Path(out).write_bytes(b'icns' + struct.pack('>I', len(chunks) + 8) + chunks)


if __name__ == '__main__':
    main(*sys.argv[1:3])
