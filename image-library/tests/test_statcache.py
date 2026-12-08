"""整個目錄的統計存起來（statcache）：目錄有變動才重算，重新掃描沒變的檔案不算變動；
畫面先拿上次的、背景重算；重複檔案、總覽的數字和當場算的一樣。"""

import time
import unittest

from lumilib import db, statcache
from lumilib.dupes import compare_plan, duplicate_files
from lumilib.scanner import scan_all

from test_catalog import CatalogTestCase


class StatCacheTests(CatalogTestCase):
    def setUp(self):
        super().setUp()
        self.drive = self.tmp / "Drive"
        for d in ("a", "b"):
            (self.drive / d).mkdir(parents=True)
            (self.drive / d / "報告.docx").write_bytes(b"x" * 500)
            (self.drive / d / f"{d}.txt").write_bytes(b"y" * 70)
        db.add_root(self.conn, self.drive, "Drive")
        scan_all(self.conn, self.cfg, photos=False)

    def test_revision_changes_only_when_catalog_changes(self):
        before = statcache.rev(self.conn)
        scan_all(self.conn, self.cfg, photos=False)  # 沒有變動的重新掃描
        self.assertEqual(statcache.rev(self.conn), before, "沒變的檔案不能讓統計失效")
        (self.drive / "a" / "新的.pdf").write_bytes(b"z" * 10)
        scan_all(self.conn, self.cfg, photos=False)
        self.assertGreater(statcache.rev(self.conn), before)
        now = statcache.rev(self.conn)
        self.conn.execute("UPDATE files SET content_hash = 'h' WHERE name = '報告.docx'")
        self.assertGreater(statcache.rev(self.conn), now)

    def test_cached_until_catalog_changes(self):
        calls = []
        statcache.stat("test_count")(lambda c: calls.append(1) or c.execute("SELECT COUNT(*) FROM files").fetchone()[0])
        self.assertEqual(statcache.get(self.conn, "test_count"), 4)
        self.assertEqual(statcache.get(self.conn, "test_count"), 4)
        self.assertEqual(len(calls), 1, "版本沒變不重算")
        (self.drive / "b" / "c.txt").write_bytes(b"c")
        scan_all(self.conn, self.cfg, photos=False)
        self.assertEqual(statcache.get(self.conn, "test_count"), 5)
        self.assertEqual(len(calls), 2)

    def test_stale_value_first_then_background_refresh(self):
        statcache.stat("test_names")(lambda c: c.execute("SELECT COUNT(*) FROM files").fetchone()[0])
        self.assertEqual(statcache.get(self.conn, "test_names", self.cfg.db_path), 4)
        (self.drive / "b" / "d.txt").write_bytes(b"d")
        scan_all(self.conn, self.cfg, photos=False)
        self.assertEqual(statcache.get(self.conn, "test_names", self.cfg.db_path), 4, "先給上次的，畫面不用等")
        for _ in range(100):  # 背景重算好了就是新的
            if statcache.get(self.conn, "test_names", self.cfg.db_path) == 5:
                break
            time.sleep(0.05)
        self.assertEqual(statcache.get(self.conn, "test_names", self.cfg.db_path), 5)

    def test_duplicates_match_live_counts_and_follow_changes(self):
        waiting = duplicate_files(self.conn, limit=10, pending=True)
        self.assertEqual((waiting["total"], waiting["pending_releasable"]), (1, 500))
        self.assertEqual([g["copies"] for g in waiting["groups"]], [2])
        # 比對內容後：變成已確認的重複，待確認的清單跟著更新
        self.conn.execute("UPDATE files SET content_hash = 'same', hashed_at = ? WHERE name = '報告.docx'", (db.now_iso(),))
        self.conn.commit()
        self.assertEqual(duplicate_files(self.conn, limit=10, pending=True)["total"], 0)
        done = duplicate_files(self.conn, limit=10)
        self.assertEqual((done["total"], done["releasable"]), (1, 500))
        self.assertEqual(compare_plan(self.conn)["done"], 2)

    def test_stale_group_without_copies_is_skipped(self):
        duplicate_files(self.conn, limit=10, pending=True)  # 存好統計
        key = self.conn.execute("SELECT key, rev, computed_at, value FROM stat_cache WHERE key = 'dupes_pending'").fetchone()
        self.conn.execute("UPDATE files SET status = 'missing' WHERE name = '報告.docx' AND folder_id IN (SELECT id FROM folders WHERE path = 'a')")
        # 模擬統計還沒重算：把舊的版本號放回去
        self.conn.execute("UPDATE stat_cache SET rev = ? WHERE key = 'dupes_pending'", (statcache.rev(self.conn),))
        self.conn.commit()
        self.assertEqual(duplicate_files(self.conn, limit=10, pending=True)["groups"], [], "只剩一份的不算重複")
        self.assertIsNotNone(key)

    def test_overview_and_drives_use_cached_stats(self):
        from fastapi.testclient import TestClient

        from lumilib.server import create_app

        with TestClient(create_app(self.cfg, start_jobs_on_boot=False), base_url="http://127.0.0.1:8766", client=("127.0.0.1", 1)) as c:
            ov = c.get("/api/overview").json()
            self.assertEqual(ov["recent"]["files"], 4)
            self.assertEqual(sum(y["files"] for y in ov["years"]), 4)
            self.assertEqual(len(ov["recent"]["items"]), 4)
            self.assertEqual(ov["week"]["files"], 4)
            drives = c.get("/api/drives", params={"detail": True}).json()["drives"]
            self.assertEqual(sum(k["files"] for k in drives[0]["kinds"]), 4)
            s = c.get("/api/dupes/summary").json()
            self.assertEqual(s["files"]["pending"], 1)
        keys = {r[0] for r in self.conn.execute("SELECT key FROM stat_cache")}
        self.assertTrue({"years", "week", "root_kinds", "dupes_pending", "compare_plan"} <= keys)


if __name__ == "__main__":
    unittest.main()
