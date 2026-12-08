"""一百萬個檔案時改用的快速做法，結果要和原本逐筆計算的一模一樣：
- 依修改日期分組（類型範圍）：每組的檔案數、每一頁的內容與順序；一頁一頁往下翻不重複、不漏掉
- 搜尋檔名與資料夾路徑：先找路徑符合的資料夾再看裡面的檔案，找到的檔案和逐筆比對一樣；繁簡、網址編碼照樣找得到"""

import os
import time
import unittest

from lumilib import db, find
from lumilib.catalog import _group_expr, item_groups, items_page
from lumilib.scanner import scan_all

from test_catalog import CatalogTestCase


def _stamp(y, m=6, d=15):
    return time.mktime((y, m, d, 12, 0, 0, 0, 0, -1))


class FastPathTests(CatalogTestCase):
    def setUp(self):
        super().setUp()
        self.drive = self.tmp / "Drive"
        now = time.time()
        # 今天、這週、這個月、今年、去年、好幾年前、1980 年以前
        stamps = [now - 60, now - 3 * 86400, now - 20 * 86400, now - 100 * 86400, _stamp(2019), _stamp(2019, 1, 1),
                  _stamp(2008), _stamp(2008, 12, 31), _stamp(1999), _stamp(1975)]
        folders = ["2008 專案", "2008 專案/子資料夾", "旅行 %E8%A1%93科", "術科/报告", "其他"]
        n = 0
        for f, folder in enumerate(folders):
            (self.drive / folder).mkdir(parents=True, exist_ok=True)
            for i, ts in enumerate(stamps):
                for ext in ("jpg", "pdf"):
                    n += 1
                    p = self.drive / folder / f"檔案{f}{i}_{['旅行', '術科', '术科', 'Report', '照片'][i % 5]}.{ext}"
                    p.write_bytes(b"x" * (n * 7 % 50 + 1))
                    os.utime(p, (ts, ts))
        db.add_root(self.conn, self.drive, "Drive")
        scan_all(self.conn, self.cfg, photos=False)
        # 修改日期是 0 的檔案（1970 年，有些相機、解壓縮程式會留下這種日期）
        self.conn.execute("UPDATE files SET mtime = 0 WHERE name LIKE '檔案4%' AND kind = 'photo'")
        self.conn.commit()

    def slow_groups(self, kinds):
        grp = _group_expr("mtime")
        marks = ",".join("?" * len(kinds))
        return [{"key": r[0], "count": r[1]} for r in self.conn.execute(
            f"SELECT {grp} AS g, COUNT(*) FROM files f WHERE f.status = 'ok' AND f.kind IN ({marks}) GROUP BY g ORDER BY g", kinds)]

    def slow_order(self, kinds, sort, desc):
        from lumilib.catalog import _FILE_ORDER

        way = "DESC" if desc else "ASC"
        marks = ",".join("?" * len(kinds))
        return [r[0] for r in self.conn.execute(
            f"SELECT f.id FROM files f WHERE f.status = 'ok' AND f.kind IN ({marks}) "
            f"ORDER BY {_group_expr('mtime')}, {_FILE_ORDER[sort].format(w=way)}, f.id {way}", kinds)]

    def test_date_groups_match_row_by_row(self):
        for kind, kinds in (("photo", ("photo", "raw")), ("document", ("document",))):
            fast = item_groups(self.conn, "mtime", kind=kind)["groups"]
            self.assertEqual(fast, self.slow_groups(kinds))
            keys = [g["key"] for g in fast]
            self.assertIn("0:today", keys)
            self.assertTrue(any(k.endswith(":1975") for k in keys), "1980 年以前的也要分到自己那一年")
        self.assertTrue(item_groups(self.conn, "mtime", kind="photo")["groups"][-1]["key"].endswith(":1970"))

    def test_date_group_pages_match_and_do_not_repeat(self):
        for sort, desc in (("name", False), ("mtime", True), ("size", False), ("mtime", False)):
            want = self.slow_order(("photo", "raw"), sort, desc)
            got = []
            for offset in range(0, len(want) + 7, 7):  # 一頁 7 個：頁與頁的分界會落在組的中間
                page = items_page(self.conn, kind="photo", group="mtime", sort=sort, desc=desc, offset=offset, limit=7)
                self.assertEqual(page["total"], len(want))
                got += [i["id"] for i in page["items"]]
            self.assertEqual(got, want, f"依 {sort} 排序時順序要一樣")

    def slow_name_and_path(self, terms):
        """原本的做法：每個檔案逐一比對檔名與資料夾路徑（含繁簡與網址編碼的搜尋用寫法）。"""
        from lumilib import fold

        ids = set()
        for r in self.conn.execute("SELECT f.id, f.name, f.alt, d.path, d.alt FROM files f JOIN folders d ON d.id = f.folder_id "
                                   "WHERE f.status = 'ok'"):
            def hit(text, alt, t):
                return t.lower() in (text or "").lower() or fold.chars(t.lower()) in (alt or (text or "").lower())
            if all(hit(r[1], r[2], t) or hit(r[3], r[4], t) for t in terms):
                ids.add(r[0])
        return ids

    def test_name_and_path_match_row_by_row(self):
        for q in ("術科", "术科", "2008 檔案0", "子資料夾 旅行", "专案 report", "報告 檔案3", "旅行", "沒有這個"):
            hits = find._hits(self.conn, find.parse(q), None, "", None, None, None, None)
            got = {i for i, why in hits if why in ("name", "path")}
            self.assertEqual(got, self.slow_name_and_path(q.split()), q)

    def test_names_rank_before_paths_and_paths_grouped_by_folder(self):
        hits = [(i, why) for i, why in find._hits(self.conn, find.parse("術科"), None, "", None, None, None, None) if why in ("name", "path")]
        whys = [w for _, w in hits]
        self.assertEqual(whys, sorted(whys, key=lambda w: w != "name"), "檔名符合的排在資料夾路徑符合的前面")
        folders = [self.conn.execute("SELECT folder_id FROM files WHERE id = ?", (i,)).fetchone()[0] for i, w in hits if w == "path"]
        self.assertEqual(folders, sorted(folders, key=folders.index), "同一個資料夾的放在一起")

    def test_stops_when_enough(self):
        old = find.MAX_HITS
        try:
            find.MAX_HITS = 5
            hits = find._hits(self.conn, find.parse("專案"), None, "", None, None, None, None)
            self.assertEqual(len([h for h in hits if h[1] in ("name", "path")]), 5)
        finally:
            find.MAX_HITS = old


if __name__ == "__main__":
    unittest.main()
