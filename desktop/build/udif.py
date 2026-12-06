"""Wraps a disk image (here an ISO 9660 + Rock Ridge volume made by xorriso) in a compressed UDIF
.dmg (UDZO), the format macOS opens with a double-click. Used when the Mac app is built on Linux;
on a Mac, build-mac.mjs uses hdiutil instead.

Layout, as written by hdiutil: zlib chunks of 1 MiB, then the XML property list holding one block
table ("mish") for the whole disk, then the 512-byte "koly" trailer. Checksums are CRC32: of the
uncompressed data in each block table, of the compressed data fork, and a master checksum over the
block tables' CRCs (big-endian bytes).

Usage: python3 udif.py <image.iso> <out.dmg>
"""
import os
import plistlib
import struct
import sys
import uuid
import zlib

SECTOR = 512
CHUNK_SECTORS = 2048  # 1 MiB, as hdiutil writes UDZO images
ZLIB, TERMINATOR = 0x80000005, 0xFFFFFFFF
CRC32 = 2


def checksum(value: int) -> bytes:
    """UDIFChecksum: type, size in bits, then 32 words of which the first holds the CRC."""
    return struct.pack('>II', CRC32, 32) + struct.pack('>I', value) + bytes(124)


def write(src: str, out: str) -> None:
    size = os.path.getsize(src)
    pad = (-size) % SECTOR
    sectors = (size + pad) // SECTOR
    chunks = []  # (type, first sector, sector count, offset in data fork, compressed length)
    data_crc = raw_crc = 0
    offset = 0
    with open(src, 'rb') as f, open(out, 'wb') as o:
        sector = 0
        while sector < sectors:
            count = min(CHUNK_SECTORS, sectors - sector)
            block = f.read(count * SECTOR)
            block += bytes(count * SECTOR - len(block))  # the last sector is padded with zeros
            packed = zlib.compress(block, 9)
            o.write(packed)
            raw_crc = zlib.crc32(block, raw_crc)
            data_crc = zlib.crc32(packed, data_crc)
            chunks.append((ZLIB, sector, count, offset, len(packed)))
            offset += len(packed)
            sector += count
        chunks.append((TERMINATOR, sectors, 0, offset, 0))

        # The block table ("mish") for the whole disk.
        mish = b'mish' + struct.pack('>IQQQII', 1, 0, sectors, 0, CHUNK_SECTORS + 8, 0)
        mish += bytes(24) + checksum(raw_crc) + struct.pack('>I', len(chunks))
        for kind, first, count, at, length in chunks:
            mish += struct.pack('>IIQQQQ', kind, 0, first, count, at, length)

        plst = bytearray(1032)
        plst[516:520] = b'\x00\x01\x00\x01'
        name = 'whole disk (Apple_ISO : 0)'
        resources = {'resource-fork': {
            'blkx': [{'Attributes': '0x0050', 'CFName': name, 'Data': mish, 'ID': '-1', 'Name': name}],
            'plst': [{'Attributes': '0x0050', 'Data': bytes(plst), 'ID': '0', 'Name': ''}],
        }}
        xml = plistlib.dumps(resources, fmt=plistlib.FMT_XML, sort_keys=True)
        o.write(xml)

        master = zlib.crc32(struct.pack('>I', raw_crc))
        koly = b'koly' + struct.pack('>III', 4, 512, 1)
        koly += struct.pack('>QQQQQ', 0, 0, offset, 0, 0)  # running offset, data fork offset and length, no resource fork
        koly += struct.pack('>II', 1, 1) + uuid.uuid4().bytes
        koly += checksum(data_crc)
        koly += struct.pack('>QQ', offset, len(xml)) + bytes(120)
        koly += checksum(master)
        koly += struct.pack('>IQ', 1, sectors) + bytes(12)
        assert len(koly) == 512
        o.write(koly)


if __name__ == '__main__':
    write(sys.argv[1], sys.argv[2])
