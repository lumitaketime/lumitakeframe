"""縮圖同時用幾個核心做：結果和一張一張做的一樣；隨時可以停（做好的寫入、沒做的下次再做）；
硬碟上什麼都不寫（核心原則七），縮圖只在 Re'memor 的資料夾、不留暫存檔。"""

import hashlib
import threading
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

from lumilib import db, scanner
from lumilib.media import thumb_path
from lumilib.scanner import process_photos, scan_all

from test_catalog import CatalogTestCase


def _snapshot(drive: Path) -> dict:
    """硬碟上每個檔案的內容與修改時間（含隱藏檔）。"""
    out = {}
    for p in sorted(drive.rglob("*")):
        st = p.stat()
        out[str(p.relative_to(drive))] = (hashlib.sha1(p.read_bytes()).hexdigest() if p.is_file() else "dir", st.st_mtime_ns)
    return out


class ParallelThumbTests(CatalogTestCase):
    def setUp(self):
        super().setUp()
        self.drive = self.tmp / "Photos"
        for i in range(30):
            p = self.drive / f"{2010 + i % 3}" / f"IMG_{i:03d}.jpg"
            p.parent.mkdir(parents=True, exist_ok=True)
            # 每張不一樣（顏色、方向），有一張是直的
            size = (300, 200) if i != 7 else (200, 300)
            Image.new("RGB", size, (i * 8 % 256, 255 - i * 5 % 256, i * 13 % 256)).save(p, "JPEG", quality=90)
        (self.drive / "2010" / "壞掉.jpg").write_bytes(b"not a jpeg")
        db.add_root(self.conn, self.drive, "Photos")
        scan_all(self.conn, self.cfg, photos=False)

    def thumbs(self) -> dict:
        return {r["rel_path"]: (r["thumb_ok"], bool(r["error"]), thumb_path(self.cfg.thumbs_dir, r["fingerprint"]).exists())
                for r in self.conn.execute("SELECT rel_path, thumb_ok, error, fingerprint FROM images")}

    def test_parallel_matches_one_by_one_and_drive_untouched(self):
        before = _snapshot(self.drive)
        with mock.patch.object(scanner, "THUMB_WORKERS", 4):
            process_photos(self.conn, self.cfg)
        fast = self.thumbs()
        self.assertEqual(_snapshot(self.drive), before, "掃描與做縮圖時，硬碟上什麼都不能改")
        self.assertEqual(len(fast), 31)
        self.assertEqual(fast["2010/壞掉.jpg"][:2], (0, True), "壞掉的照片記下錯誤，其他照片照常做")
        self.assertTrue(all(v == (1, False, True) for k, v in fast.items() if k != "2010/壞掉.jpg"))
        self.assertEqual(list(self.cfg.thumbs_dir.rglob("*.tmp")), [], "不留暫存檔")
        portrait = self.conn.execute("SELECT fingerprint, width, height FROM images WHERE rel_path = '2011/IMG_007.jpg'").fetchone()
        with Image.open(thumb_path(self.cfg.thumbs_dir, portrait["fingerprint"])) as im:
            self.assertGreater(im.height, im.width, "直的照片縮圖也是直的")

        # 一張一張做：結果一樣
        self.conn.execute("DELETE FROM images")
        self.conn.commit()
        with mock.patch.object(scanner, "THUMB_WORKERS", 1):
            process_photos(self.conn, self.cfg)
        self.assertEqual(self.thumbs(), fast)

    def test_stop_midway_keeps_done_and_resumes(self):
        stop = threading.Event()
        real = scanner.make_thumbnail
        made = []

        def slow(*a, **k):
            made.append(1)
            if len(made) == 10:
                stop.set()  # 做到一半本人按下停止
            return real(*a, **k)

        with mock.patch.object(scanner, "THUMB_WORKERS", 3), mock.patch.object(scanner, "make_thumbnail", slow):
            res = process_photos(self.conn, self.cfg, stop=stop)
        self.assertTrue(res.stopped)
        done = self.conn.execute("SELECT COUNT(*) FROM images").fetchone()[0]
        self.assertGreater(done, 0, "已經做好的要寫入")
        self.assertLess(done, 31, "停止之後不再往下做")
        ok = self.conn.execute("SELECT COUNT(*) FROM images WHERE thumb_ok = 1 OR error IS NOT NULL").fetchone()[0]
        self.assertEqual(ok, done, "寫入的每一張都真的做過縮圖")
        # 下次接著做完
        with mock.patch.object(scanner, "THUMB_WORKERS", 3):
            process_photos(self.conn, self.cfg)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM images").fetchone()[0], 31)

    def test_memory_cap_for_read_ahead(self):
        """先讀進記憶體的照片有上限：上限很小時照樣做完（等前面的做完再讀下一張）。"""
        with mock.patch.object(scanner, "THUMB_WORKERS", 3), mock.patch.object(scanner, "IN_FLIGHT", 1):
            process_photos(self.conn, self.cfg)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM images WHERE thumb_ok = 1").fetchone()[0], 30)


if __name__ == "__main__":
    unittest.main()
