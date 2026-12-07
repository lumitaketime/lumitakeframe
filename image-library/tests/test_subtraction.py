"""介面減法用到的引擎功能：照片的「截圖」篩選、「大檔案」（所有類型依大小）、總覽的年份、照片與檔案的顏色標籤補齊。"""

import os
import time

from PIL import Image

from lumilib import db
from lumilib.catalog import items_page
from lumilib.scanner import scan_all
from lumilib.tools import screens_and_documents, screens_where

from test_catalog import CatalogTestCase


class SubtractionTests(CatalogTestCase):
    def setUp(self):
        super().setUp()
        d = self.drive = self.tmp / "相機碟"
        (d / "旅行").mkdir(parents=True)
        (d / "Screenshots").mkdir(parents=True)
        Image.new("RGB", (64, 48), (10, 120, 200)).save(d / "旅行" / "海邊.jpg")
        Image.new("RGB", (64, 48), (200, 120, 10)).save(d / "旅行" / "山上.jpg")
        Image.new("RGB", (48, 96), (240, 240, 240)).save(d / "Screenshots" / "IMG_0001.png")  # 資料夾叫 Screenshots
        Image.new("RGB", (48, 96), (240, 240, 240)).save(d / "旅行" / "螢幕截圖 2024.png")
        (d / "大檔案.mov").write_bytes(b"\0" * 300_000)
        (d / "筆記.txt").write_text("x" * 10, encoding="utf-8")
        old = time.mktime((2015, 6, 1, 12, 0, 0, 0, 0, -1))
        os.utime(d / "筆記.txt", (old, old))
        db.add_root(self.conn, d, "相機碟")
        scan_all(self.conn, self.cfg)

    def test_screenshots_filter_runs_in_sql(self):
        sql, args = screens_where("i", png_rule=True)
        rows = self.conn.execute(f"SELECT i.rel_path FROM images i WHERE i.status = 'ok' AND {sql}", args).fetchall()
        found = {r[0] for r in rows}
        self.assertIn("Screenshots/IMG_0001.png", found)  # 整個 Screenshots 資料夾都算
        self.assertIn("旅行/螢幕截圖 2024.png", found)
        self.assertNotIn("旅行/海邊.jpg", found)
        # 原本逐張判斷找得到的，SQL 也都找得到
        old = {r["rel_path"] for r, _ in screens_and_documents(self.conn)}
        self.assertTrue(old <= found)

    def test_large_files_lists_every_kind_by_size(self):
        page = items_page(self.conn, kind="all", sort="size", desc=True)
        names = [i["name"] for i in page["items"]]
        self.assertEqual(page["total"], 6)
        self.assertEqual(names[0], "大檔案.mov")
        sizes = [i["size"] for i in page["items"]]
        self.assertEqual(sizes, sorted(sizes, reverse=True))
        self.assertIsNone(items_page(self.conn, kind="nope"))

    def test_photo_labels_are_filled_in_on_start(self):
        img = self.conn.execute("SELECT id FROM images WHERE rel_path = '旅行/海邊.jpg'").fetchone()[0]
        # 舊版留下來的：圖庫有標籤、目錄裡的同一個檔案沒有。升級時補上
        self.conn.execute("UPDATE images SET label = 'green' WHERE id = ?", (img,))
        self.conn.execute("UPDATE files SET label = NULL WHERE image_id = ?", (img,))
        self.conn.execute("PRAGMA user_version = 39")
        self.conn.commit()
        self.conn.close()
        self.conn = db.connect(self.cfg.db_path)
        label = self.conn.execute("SELECT label FROM files WHERE image_id = ?", (img,)).fetchone()[0]
        self.assertEqual(label, "green")
        # 檔案自己有標籤的不會被蓋掉
        self.conn.execute("UPDATE files SET label = 'red' WHERE image_id = ?", (img,))
        self.conn.execute("PRAGMA user_version = 39")
        self.conn.commit()
        self.conn.close()
        self.conn = db.connect(self.cfg.db_path)
        self.assertEqual(self.conn.execute("SELECT label FROM files WHERE image_id = ?", (img,)).fetchone()[0], "red")
        # 重新對到照片時（例如檔案搬了位置、重新掃描），檔案也帶上照片的標籤
        from lumilib.scanner import LINK_IMAGE_SQL

        fid = self.conn.execute("SELECT id FROM files WHERE name = '山上.jpg'").fetchone()[0]
        other = self.conn.execute("SELECT id FROM images WHERE rel_path = '旅行/山上.jpg'").fetchone()[0]
        self.conn.execute("UPDATE images SET label = 'purple' WHERE id = ?", (other,))
        self.conn.execute("UPDATE files SET label = NULL, image_id = NULL WHERE id = ?", (fid,))
        self.conn.execute(LINK_IMAGE_SQL, (other, other, fid))
        self.assertEqual(self.conn.execute("SELECT label FROM files WHERE id = ?", (fid,)).fetchone()[0], "purple")
