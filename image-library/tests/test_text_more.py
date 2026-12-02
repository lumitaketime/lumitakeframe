"""讀文字更徹底：只有幾頁是掃描的 PDF、Word 裡的圖片、舊版 PowerPoint／Excel、Pages／Keynote／Numbers，
以及改進後把之前讀過的再讀一次。不是 Mac 時用假的辨識結果。"""

import io
import os
import shutil
import struct
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from PIL import Image

from lumilib import db, ocr, textindex
from lumilib.scanner import scan_all

from test_catalog import CatalogTestCase

FIX = Path(__file__).parent / "fixtures" / "docs"


def snappy_literal(data: bytes) -> bytes:
    """最簡單的 Snappy 壓縮（只用原文段落），測試用。"""
    out = bytearray()
    n = len(data)
    while True:  # varint 長度
        b = n & 0x7F
        n >>= 7
        out.append(b | (0x80 if n else 0))
        if not n:
            break
    for i in range(0, len(data), 60):
        part = data[i:i + 60]
        out.append((len(part) - 1) << 2)
        out += part
    return bytes(out)


def noisy_png(w=240, h=160) -> bytes:
    buf = io.BytesIO()
    Image.frombytes("RGB", (w, h), os.urandom(w * h * 3)).save(buf, format="PNG")
    return buf.getvalue()


class ReaderTests(unittest.TestCase):
    def test_snappy_with_copies(self):
        # "abcd" 原文 + 從 4 個字前開始複製 8 個字 → "abcdabcdabcd"
        data = bytes([12, (4 - 1) << 2]) + b"abcd" + bytes([((8 - 4) << 2) | 1, 4])
        self.assertEqual(textindex._snappy(data), b"abcdabcdabcd")

    def test_iwork_text(self):
        tmp = Path(tempfile.mkdtemp()) / "簡報"
        try:
            msg = b"\x0a\x18" + "嘉義大學術科模擬考".encode() + b"\x12\x05" + b"Agenda" + b"\x00\x01\x02"
            chunk = snappy_literal(msg)
            iwa = b"\x00" + len(chunk).to_bytes(3, "little") + chunk
            path = tmp.with_suffix(".key")
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("Index/Slide.iwa", iwa)
                z.writestr("preview.jpg", b"x")
            text, scanned = textindex.extract(path)
            self.assertIn("嘉義大學術科模擬考", text)
            self.assertIn("Agenda", text)
            self.assertFalse(scanned)
        finally:
            shutil.rmtree(tmp.parent, ignore_errors=True)

    def test_ppt_records(self):
        def rec(rtype, body, container=False):
            return struct.pack("<HHI", 0x0F if container else 0, rtype, len(body)) + body

        inner = rec(0x0FA0, "校務會議 議程".encode("utf-16-le")) + rec(0x0FA8, b"Budget 2024")
        stream = rec(0x03E8, inner, container=True)

        class FakeOle:
            def __init__(self, *a):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def exists(self, name):
                return name == "PowerPoint Document"

            def openstream(self, name):
                return io.BytesIO(stream)

        with mock.patch("olefile.OleFileIO", FakeOle):
            text = textindex._ppt(Path("x.ppt"))
        self.assertIn("校務會議 議程", text)
        self.assertIn("Budget 2024", text)

    def test_xls_cells(self):
        class Sheet:
            name = "成績"
            nrows = 2

            def row_values(self, r):
                return [["姓名", "分數"], ["王小明", 95.0]][r]

        class Book:
            def sheets(self):
                return [Sheet()]

            def release_resources(self):
                pass

        with mock.patch("xlrd.open_workbook", lambda *a, **k: Book()):
            text = textindex._xls(Path("x.xls"))
        self.assertEqual(text.split("\n"), ["成績", "姓名 分數", "王小明 95.0"])


class DeeperOcrTests(CatalogTestCase):
    def setUp(self):
        super().setUp()
        import pypdfium2 as pdfium

        d = self.drive = self.tmp / "教學碟"
        d.mkdir()
        # 前一頁是打字的、後一頁是掃描的 PDF
        Image.new("RGB", (400, 560), (255, 255, 255)).save(self.tmp / "scan.pdf")
        mixed = pdfium.PdfDocument.new()
        mixed.import_pages(pdfium.PdfDocument(str(FIX / "report.pdf")))
        mixed.import_pages(pdfium.PdfDocument(str(self.tmp / "scan.pdf")))
        mixed.save(str(d / "混合講義.pdf"))
        # Word 裡貼了一張截圖
        with zipfile.ZipFile(d / "教案.docx", "w") as z:
            z.writestr("[Content_Types].xml", "<Types/>")
            z.writestr("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>第三課 教案</w:t></w:r></w:p></w:body></w:document>")
            z.writestr("word/media/image1.png", noisy_png())
            z.writestr("word/media/icon.png", b"\x89PNG small")  # 太小的圖示不辨識
        db.add_root(self.conn, d, "教學碟")
        scan_all(self.conn, self.cfg)
        self.calls = []
        self.real, ocr.recognize = ocr.recognize, self.fake

    def tearDown(self):
        ocr.recognize = self.real
        super().tearDown()

    def fake(self, data, languages, quick=False):
        self.calls.append(len(data))
        return "辨識到的段考範圍"

    def names(self, q):
        ids = textindex.text_matches(self.conn, q)
        return sorted(r[0] for r in self.conn.execute(f"SELECT name FROM files WHERE id IN ({','.join('?' * len(ids))})", ids)) if ids else []

    def test_mixed_pdf_and_office_images_keep_original_text(self):
        res = textindex.run_extract(self.conn)
        self.assertEqual(res.needs_ocr, 2)
        before_ocr = self.names("教案")
        self.assertEqual(before_ocr, ["教案.docx"])  # 辨識前，原本的文字已經搜得到
        out = ocr.run_ocr(self.conn, "scans", force=True)
        self.assertEqual(out.read, 2)
        self.assertEqual(len(self.calls), 2)  # PDF 只辨識沒有文字層的那一頁；Word 只辨識夠大的圖
        self.assertEqual(self.names("段考範圍"), ["教案.docx", "混合講義.pdf"])
        self.assertEqual(self.names("教案"), ["教案.docx"])  # 原本的文字還在
        pdf_id = self.conn.execute("SELECT id FROM files WHERE name = '混合講義.pdf'").fetchone()[0]
        body = textindex.body(self.conn, pdf_id)
        self.assertIn("辨識到的段考範圍", body)
        self.assertGreater(len(body), len("辨識到的段考範圍") + 20)  # 文字層的內容也保留
        self.assertEqual(ocr.ocr_plan(self.conn, "scans")["todo"], 0)

    def test_upgrade_rereads_once(self):
        textindex.run_extract(self.conn)
        ocr.run_ocr(self.conn, "scans", force=True)
        self.assertEqual(textindex.extract_plan(self.conn)["todo"]["files"], 0)
        marked = textindex.upgrade(self.conn)
        self.assertEqual(marked, 2)
        self.assertEqual(textindex.upgrade(self.conn), 0)  # 只做一次
        self.assertEqual(self.names("段考範圍"), ["教案.docx", "混合講義.pdf"])  # 重新讀之前照樣搜得到
        self.assertEqual(textindex.extract_plan(self.conn)["todo"]["files"], 2)
        textindex.run_extract(self.conn)
        ocr.run_ocr(self.conn, "scans", force=True)
        self.assertEqual(self.names("段考範圍"), ["教案.docx", "混合講義.pdf"])
        self.assertEqual(textindex.extract_plan(self.conn)["todo"]["files"], 0)


if __name__ == "__main__":
    unittest.main()


class FoldSearchTests(CatalogTestCase):
    """繁體、簡體互相搜得到；網址編碼的檔名用中文也搜得到。"""

    def setUp(self):
        super().setUp()
        d = self.drive = self.tmp / "下載"
        d.mkdir()
        (d / "第一部卷 三人为伴.txt").write_text("简体的内容：术科考试", encoding="utf-8")
        (d / "%E8%A1%93%E7%A7%91%E8%A1%A8.pdf").write_bytes(b"%PDF-1.4 x")  # 「術科表.pdf」
        (d / "成績.txt").write_text("繁體內容：術科考試", encoding="utf-8")
        db.add_root(self.conn, d, "下載")
        scan_all(self.conn, self.cfg)
        textindex.run_extract(self.conn)

    def found(self, q):
        from lumilib.find import find

        return sorted(it["name"] for it in find(self.conn, q, limit=50)["items"])

    def test_traditional_finds_simplified_and_back(self):
        self.assertIn("第一部卷 三人为伴.txt", self.found("三人為伴"))  # 檔名
        self.assertEqual(sorted(self.found("術科考試")), ["成績.txt", "第一部卷 三人为伴.txt"])  # 內容
        self.assertEqual(sorted(self.found("术科考试")), ["成績.txt", "第一部卷 三人为伴.txt"])

    def test_percent_encoded_names(self):
        self.assertIn("%E8%A1%93%E7%A7%91%E8%A1%A8.pdf", self.found("術科表"))
        self.assertIn("%E8%A1%93%E7%A7%91%E8%A1%A8.pdf", self.found("%E8%A1%93"))  # 原本的寫法也找得到


class SearchFilterTests(CatalogTestCase):
    """搜尋的篩選：只列出有結果的年份、類型、副檔名；最近幾天、副檔名、排序。"""

    def setUp(self):
        super().setUp()
        import time as _t

        d = self.tmp / "資料"
        d.mkdir()
        now = _t.time()
        for name, age_days, body in (("術科 新.txt", 2, "x" * 10), ("術科 去年.pdf", 400, b"%PDF x" * 50), ("術科 很久.docx", 3000, b"PK"),
                                     ("無關.txt", 1, "y")):
            p = d / name
            p.write_bytes(body if isinstance(body, bytes) else body.encode())
            os.utime(p, (now - age_days * 86400, now - age_days * 86400))
        db.add_root(self.conn, d, "資料")
        scan_all(self.conn, self.cfg)

    def test_facets_and_filters(self):
        from lumilib.find import find

        res = find(self.conn, "術科", facets=True)
        f = res["facets"]
        self.assertEqual(f["total"], 3)
        self.assertEqual(len(f["years"]), len({y["year"] for y in f["years"]}))
        self.assertEqual(sum(y["n"] for y in f["years"]), 3)  # 只有有結果的年份
        self.assertEqual({e["ext"] for e in f["exts"]}, {"txt", "pdf", "docx"})
        self.assertEqual(f["when"]["7d"], 1)
        self.assertEqual(f["when"]["1y"], 1)
        self.assertEqual([i["name"] for i in find(self.conn, "術科", when="30d")["items"]], ["術科 新.txt"])
        self.assertEqual([i["name"] for i in find(self.conn, "術科", ext="pdf,docx", sort="newest")["items"]], ["術科 去年.pdf", "術科 很久.docx"])
        self.assertEqual([i["name"] for i in find(self.conn, "術科", sort="oldest")["items"]], ["術科 很久.docx", "術科 去年.pdf", "術科 新.txt"])
        self.assertEqual([i["name"] for i in find(self.conn, "術科", sort="largest")["items"]][0], "術科 去年.pdf")
        # 選了一個副檔名之後，選單照樣列出這次搜尋所有的副檔名（才能換選別的）
        self.assertEqual({e["ext"] for e in find(self.conn, "術科", ext="pdf", facets=True)["facets"]["exts"]}, {"txt", "pdf", "docx"})
