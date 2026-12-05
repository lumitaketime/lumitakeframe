"""與其他 Mac 同步：用兩個資料目錄模擬兩台 Mac（M5 Pro 掃描、M1 Pro 使用；兩台都改）。

檢查：匯出／匯入一個檔案、雲端資料夾、兩台都改過的項目列出來讓本人選、刪除也會同步、
找不到檔案的修正先等著、密碼不對或檔案沒傳完整時看得懂的錯誤、另一台的內建磁碟不會被當成這台的、只讀不寫硬碟。
"""

import os
import shutil
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest import mock

from lumilib import catalog, db, sync, textindex, understand, volumes
from lumilib.config import load_config
from lumilib.find import find
from lumilib.scanner import scan_all

from test_catalog import photo

PASSWORD = "我的同步密碼 2026"


class Mac:
    """一台模擬的 Mac：自己的起點資料夾（代號、同步密碼）與目錄。"""

    def __init__(self, tmp: Path, name: str):
        self.name = name
        self.base = tmp / f"{name}-base"
        self.base.mkdir()
        (self.base / "sync-machine.json").write_text(f'{{"id": "{name}-id", "name": "{name}"}}', encoding="utf-8")
        self.cfg = load_config(tmp / f"{name}-home")
        self.home = self.cfg.home
        self.conn = db.connect(self.cfg.db_path)


class SyncTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp()).resolve()
        self.a = Mac(self.tmp, "M5 Pro")
        self.b = Mac(self.tmp, "M1 Pro")
        d = self.drive = self.tmp / "教學碟"
        (d / "考卷").mkdir(parents=True)
        (d / "考卷" / "段考.txt").write_text("第一次段考 數學科 試題 質數與因數 " * 20, encoding="utf-8")
        (d / "計畫.txt").write_text("術科模擬考暨大師班 活動計畫 主辦單位 協辦單位 " * 20, encoding="utf-8")
        (d / "雜記.txt").write_text("今天整理了舊硬碟裡的資料夾 " * 20, encoding="utf-8")
        photo(d / "照片" / "畢業典禮.jpg", (200, 40, 40))
        photo(d / "照片" / "校慶.jpg", (40, 200, 40))
        self.internal = False  # True：這顆「硬碟」是掃描那台 Mac 的內建磁碟
        real = volumes.volume_info

        def volume_info(path):
            p = Path(path).resolve()
            if p == d or d in p.parents:
                me = sync.this_machine()["id"]
                uuid = f"內建-{me}" if self.internal else "TEACH-UUID-1"
                return {"uuid": uuid, "name": "教學碟", "fs_type": "apfs", "capacity": 10 ** 12, "mount": str(d),
                        "read_only": False, "internal": self.internal}
            return real(path)

        self.patch = mock.patch.object(volumes, "volume_info", volume_info)
        self.patch.start()
        self.out = self.tmp / "out"
        self.out.mkdir()
        self.cloud = self.tmp / "iCloud Drive"
        self.cloud.mkdir()

    def tearDown(self):
        self.patch.stop()
        self.a.conn.close()
        self.b.conn.close()
        sync._ME = None
        shutil.rmtree(self.tmp, ignore_errors=True)

    @contextmanager
    def on(self, mac: Mac):
        """接下來的動作在這台 Mac 上做。"""
        with mock.patch.dict(os.environ, {"REMEMOR_HOME": str(mac.base)}):
            sync._ME = None
            try:
                yield mac
            finally:
                sync._ME = None

    def scan(self, mac: Mac):
        with self.on(mac):
            if not mac.conn.execute("SELECT 1 FROM roots").fetchone():
                db.add_root(mac.conn, self.drive, "教學碟")
            scan_all(mac.conn, mac.cfg)
            textindex.run_extract(mac.conn)

    def fid(self, mac: Mac, name: str) -> int | None:
        r = mac.conn.execute("SELECT id FROM files WHERE name = ? ORDER BY id LIMIT 1", (name,)).fetchone()
        return r[0] if r else None

    def label(self, mac: Mac, name: str, label):
        mac.conn.execute("UPDATE files SET label = ? WHERE id = ?", (label, self.fid(mac, name)))
        mac.conn.commit()

    def label_of(self, mac: Mac, name: str):
        return mac.conn.execute("SELECT label FROM files WHERE id = ?", (self.fid(mac, name),)).fetchone()[0]

    def snapshot(self):
        return {p: (p.stat().st_mtime_ns, p.stat().st_size) for p in self.drive.rglob("*")}

    def export_cloud(self, mac: Mac):
        with self.on(mac):
            return sync.export_folder(mac.conn, mac.home, mac.base, self.cloud)

    def import_cloud(self, mac: Mac):
        with self.on(mac):
            return sync.import_folder(mac.conn, mac.home, mac.base, self.cloud)

    # ---- 匯出成一個檔案，帶到另一台匯入 ----

    def test_export_file_and_import(self):
        self.scan(self.a)
        before = self.snapshot()
        a = self.a
        with self.on(a):
            understand.set_user(a.conn, self.fid(a, "計畫.txt"), "高三術科模擬考暨大師班規劃", "計畫書")
            self.label(a, "段考.txt", "red")
            with self.assertRaises(sync.NeedPassword):
                sync.export_file(a.conn, a.home, a.base, self.out)
            sync.set_password(a.base, PASSWORD)
            path = sync.export_file(a.conn, a.home, a.base, self.out)
        self.assertTrue(path.name.endswith(".rememor-sync"))
        self.assertNotIn("段考".encode(), path.read_bytes())  # 加密過：內容看不出來
        self.assertEqual(list(a.home.glob("sync-out-*")), [])  # 暫存檔清乾淨

        b = self.b
        with self.on(b):
            with self.assertRaises(sync.NeedPassword):
                sync.open_file(b.home, b.base, path)  # 這台還沒設密碼
            with self.assertRaises(sync.NeedPassword):
                sync.open_file(b.home, b.base, path, "猜錯的密碼1234")
            src = sync.open_file(b.home, b.base, path, PASSWORD)
            try:
                pv = sync.preview(b.conn, b.base, src)
                self.assertEqual(pv["machine"], "M5 Pro")
                self.assertEqual([(r["name"], r["state"]) for r in pv["roots"]], [("教學碟", "new")])
                self.assertGreaterEqual(pv["user"], 2)
                self.assertEqual(pv["conflicts"], 0)
                self.assertGreater(pv["thumbs"], 0)
                self.assertIsNone(b.conn.execute("SELECT 1 FROM roots").fetchone())  # 只是看看，沒有改
                res = sync.import_source(b.conn, b.home, b.base, src)
            finally:
                src.cleanup()
            self.assertEqual(res.new_roots, ["教學碟"])
            self.assertGreater(res.ai_added, 0)
            self.assertGreater(res.thumbs, 0)
            self.assertEqual(res.conflicts, 0)
            # 目錄、文件文字、本人的修正、縮圖都過來了，在 M1 Pro 上搜得到
            names = {r[0] for r in b.conn.execute("SELECT name FROM files WHERE status = 'ok'")}
            self.assertEqual(names, {"段考.txt", "計畫.txt", "雜記.txt", "畢業典禮.jpg", "校慶.jpg"})
            self.assertIn("段考.txt", [i["name"] for i in find(b.conn, "質數")["items"]])
            self.assertIn("計畫.txt", [i["name"] for i in find(b.conn, "大師班規劃")["items"]])
            self.assertEqual(self.label_of(b, "段考.txt"), "red")
            fps = [r[0] for r in b.conn.execute("SELECT fingerprint FROM images WHERE thumb_ok = 1")]
            self.assertEqual(len(fps), 2)
            self.assertIsNotNone(sync.load_key(b.base))  # 記住了同一組密碼，之後不用再輸入
            self.assertEqual(sync.status(b.conn, b.base, "")["peers"][0]["name"], "M5 Pro")
        self.assertEqual(self.snapshot(), before)  # 只讀不寫硬碟

    def test_same_file_twice_changes_nothing(self):
        self.scan(self.a)
        a, b = self.a, self.b
        with self.on(a):
            sync.set_password(a.base, PASSWORD)
            path = sync.export_file(a.conn, a.home, a.base, self.out)
        with self.on(b):
            for _ in range(2):
                src = sync.open_file(b.home, b.base, path, PASSWORD)
                try:
                    res = sync.import_source(b.conn, b.home, b.base, src)
                finally:
                    src.cleanup()
            self.assertEqual((res.new_roots, res.user_applied, res.conflicts), ([], 0, 0))
            self.assertEqual(b.conn.execute("SELECT COUNT(*) FROM roots").fetchone()[0], 1)

    def test_imported_labels_are_not_mistaken_for_local_edits(self):
        """M1 Pro 只匯入過、從沒匯出：M5 Pro 之後改了標籤，M1 Pro 再匯入時直接套用（不是「兩台都改過」）。"""
        self.scan(self.a)
        a, b = self.a, self.b
        self.label(a, "段考.txt", "red")
        with self.on(a):
            sync.set_password(a.base, PASSWORD)
            first = sync.export_file(a.conn, a.home, a.base, self.out)
        with self.on(b):
            src = sync.open_file(b.home, b.base, first, PASSWORD)
            try:
                res = sync.import_source(b.conn, b.home, b.base, src)
            finally:
                src.cleanup()
        self.assertEqual(res.user_applied, 1)  # 標籤隨著硬碟目錄一起來，也算在「帶來的修正」
        self.label(a, "段考.txt", "blue")
        for p in self.out.iterdir():
            p.unlink()
        with self.on(a):
            second = sync.export_file(a.conn, a.home, a.base, self.out)
        with self.on(b):
            src = sync.open_file(b.home, b.base, second, PASSWORD)
            try:
                res = sync.import_source(b.conn, b.home, b.base, src)
            finally:
                src.cleanup()
        self.assertEqual((res.user_applied, res.conflicts), (1, 0))
        self.assertEqual(self.label_of(b, "段考.txt"), "blue")

    def test_own_file_is_refused(self):
        self.scan(self.a)
        a = self.a
        with self.on(a):
            sync.set_password(a.base, PASSWORD)
            path = sync.export_file(a.conn, a.home, a.base, self.out)
            src = sync.open_file(a.home, a.base, path)
            try:
                with self.assertRaises(sync.SyncError):
                    sync.preview(a.conn, a.base, src)
            finally:
                src.cleanup()

    # ---- 雲端資料夾：兩台都掃描、都修改 ----

    def test_cloud_two_way_with_conflict(self):
        a, b = self.a, self.b
        with self.on(a):
            sync.set_password(a.base, PASSWORD)
        with self.on(b):
            sync.set_password(b.base, PASSWORD, salt=sync.load_key(a.base)[0])  # 第二台輸入同一組密碼
        self.scan(a)
        self.export_cloud(a)
        mine = self.cloud / sync.DIRNAME / "M5 Pro-id"
        self.assertTrue((mine / sync.MANIFEST).exists())
        self.assertFalse(list(self.cloud.rglob("*.db")))  # 雲端資料夾裡只有加密過的同步檔
        self.assertEqual(len(self.import_cloud(b)), 1)
        self.assertEqual(self.import_cloud(b), [])  # 沒有新的就不再合併
        self.assertEqual(self.label_of(b, "段考.txt"), None)

        # 兩台各自修改：同一個檔案改得不一樣 → 等本人選；只有一邊改的 → 直接帶過去
        self.label(a, "段考.txt", "red")
        self.label(a, "雜記.txt", "green")
        self.label(b, "段考.txt", "blue")
        with self.on(b):
            understand.set_user(b.conn, self.fid(b, "計畫.txt"), "M1 Pro 上改的摘要", "計畫書")
        self.export_cloud(a)
        res = self.import_cloud(b)[0]
        self.assertEqual(res.conflicts, 1)
        self.assertEqual(self.label_of(b, "雜記.txt"), "green")
        self.assertEqual(self.label_of(b, "段考.txt"), "blue")  # 選之前保留這台的
        with self.on(b):
            items = sync.conflicts(b.conn)
        self.assertEqual(len(items), 1)
        self.assertEqual((items[0]["kind"], items[0]["target"], items[0]["peer"]), ("label", "考卷/段考.txt", "M5 Pro"))
        self.assertEqual((items[0]["local"], items[0]["remote"]), ({"label": "blue"}, {"label": "red"}))

        # M1 Pro 的修改傳回 M5 Pro；還在等選的那一項不送過去（M5 Pro 也保留自己的）
        self.export_cloud(b)
        self.import_cloud(a)
        self.assertEqual(a.conn.execute("SELECT summary FROM doc_user").fetchone()[0], "M1 Pro 上改的摘要")
        self.assertEqual(self.label_of(a, "段考.txt"), "red")

        # 本人在 M1 Pro 選了 M5 Pro 的（紅色）→ 兩台都變成紅色
        with self.on(b):
            self.assertEqual(sync.resolve(b.conn, {items[0]["key"]: "remote"}), 1)
            self.assertEqual(sync.conflicts(b.conn), [])
        self.assertEqual(self.label_of(b, "段考.txt"), "red")
        self.export_cloud(b)
        self.import_cloud(a)
        self.assertEqual(self.label_of(a, "段考.txt"), "red")

        # 刪除也會同步：M5 Pro 拿掉標籤 → M1 Pro 也拿掉
        self.label(a, "雜記.txt", None)
        self.export_cloud(a)
        self.import_cloud(b)
        self.assertIsNone(self.label_of(b, "雜記.txt"))

        # 來回幾次之後，兩台的本人資料完全一樣，也不會再傳來傳去
        for mac in (a, b, a, b):
            self.export_cloud(mac)
            self.import_cloud(b if mac is a else a)
        with self.on(a):
            sa = sync.user_state(a.conn)
        with self.on(b):
            sb = sync.user_state(b.conn)
        self.assertEqual(sa, sb)

    def test_conflict_seen_on_both_macs(self):
        """兩台同時改、同時同步：兩台都列出來；在其中一台選好，另一台的清單自己消失，兩台變成一樣。"""
        a, b = self.a, self.b
        with self.on(a):
            sync.set_password(a.base, PASSWORD)
        with self.on(b):
            sync.set_password(b.base, PASSWORD, salt=sync.load_key(a.base)[0])
        self.scan(a)
        self.export_cloud(a)
        self.import_cloud(b)
        self.export_cloud(b)
        self.import_cloud(a)

        self.label(a, "段考.txt", "red")
        self.label(b, "段考.txt", "blue")
        self.export_cloud(a)
        self.export_cloud(b)
        self.assertEqual(self.import_cloud(a)[0].conflicts, 1)
        self.assertEqual(self.import_cloud(b)[0].conflicts, 1)
        self.assertEqual((self.label_of(a, "段考.txt"), self.label_of(b, "段考.txt")), ("red", "blue"))

        # 等選的時候來回同步幾次：兩台都保留自己的，清單也還在
        for mac in (a, b, a, b):
            self.export_cloud(mac)
            self.import_cloud(b if mac is a else a)
        self.assertEqual((self.label_of(a, "段考.txt"), self.label_of(b, "段考.txt")), ("red", "blue"))
        for mac in (a, b):
            with self.on(mac):
                self.assertEqual(len(sync.conflicts(mac.conn)), 1)

        # 在 M1 Pro 選「保留這台的（藍色）」→ M5 Pro 變藍色，M5 Pro 的清單也消失
        with self.on(b):
            key = sync.conflicts(b.conn)[0]["key"]
            self.assertEqual(sync.resolve(b.conn, {key: "local"}), 1)
        self.export_cloud(b)
        self.import_cloud(a)
        self.assertEqual(self.label_of(a, "段考.txt"), "blue")
        with self.on(a):
            self.assertEqual(sync.conflicts(a.conn), [])

        # 再一次：兩台又改得不一樣，這次在 M1 Pro 選 M5 Pro 的 → 兩台一樣，M5 Pro 的清單也消失
        self.label(a, "段考.txt", "green")
        self.label(b, "段考.txt", "purple")
        for mac in (a, b):
            self.export_cloud(mac)
        self.import_cloud(a)
        self.import_cloud(b)
        with self.on(b):
            key = sync.conflicts(b.conn)[0]["key"]
            sync.resolve(b.conn, {key: "remote"})
        self.export_cloud(b)
        self.import_cloud(a)
        self.assertEqual((self.label_of(a, "段考.txt"), self.label_of(b, "段考.txt")), ("green", "green"))
        for mac in (a, b):
            with self.on(mac):
                self.assertEqual(sync.conflicts(mac.conn), [])
        self.export_cloud(a)
        res = self.import_cloud(b)
        self.assertEqual((res[0].user_applied, res[0].conflicts), (0, 0))

    def test_newer_scan_wins_and_missing_file_waits(self):
        a, b = self.a, self.b
        with self.on(a):
            sync.set_password(a.base, PASSWORD)
        with self.on(b):
            sync.set_password(b.base, PASSWORD, salt=sync.load_key(a.base)[0])
        (self.drive / "草稿.txt").write_text("後來刪掉的草稿 " * 20, encoding="utf-8")
        self.scan(a)
        a.conn.execute("UPDATE roots SET last_scan = '2026-01-01T00:00:00+00:00'")  # M5 Pro 是比較早掃描的
        self.label(a, "草稿.txt", "orange")
        self.label(a, "計畫.txt", "purple")
        (self.drive / "草稿.txt").unlink()
        (self.drive / "新的.txt").write_text("後來新增的檔案 " * 20, encoding="utf-8")
        self.scan(b)  # M1 Pro 比較晚掃描：以它的目錄為準
        self.export_cloud(a)
        res = self.import_cloud(b)[0]
        self.assertEqual(res.kept_roots, ["教學碟"])
        self.assertEqual(res.waiting, 1)  # 草稿.txt 在 M1 Pro 的目錄裡沒有：修正先等著
        self.assertEqual(self.label_of(b, "計畫.txt"), "purple")
        self.assertIsNotNone(self.fid(b, "新的.txt"))
        self.assertIsNone(self.fid(b, "草稿.txt"))
        # 反過來：M5 Pro 合併 M1 Pro 比較新的目錄 → 草稿.txt 標成遺失（不刪除），新的.txt 出現
        self.export_cloud(b)
        res = self.import_cloud(a)[0]
        self.assertEqual(res.updated_roots, ["教學碟"])
        status = dict(a.conn.execute("SELECT name, status FROM files"))
        self.assertEqual((status["草稿.txt"], status["新的.txt"]), ("missing", "ok"))

    def test_other_macs_internal_disk_is_not_this_one(self):
        """M5 Pro 內建磁碟的目錄同步到 M1 Pro：M1 Pro 剛好有同樣的路徑，也不能當成接上、不能掃描、不能標成遺失。"""
        self.internal = True
        a, b = self.a, self.b
        self.scan(a)
        with self.on(a):
            sync.set_password(a.base, PASSWORD)
            path = sync.export_file(a.conn, a.home, a.base, self.out)
            self.assertTrue(db.root_online(a.conn, a.conn.execute("SELECT * FROM roots").fetchone()))
        with self.on(b):
            src = sync.open_file(b.home, b.base, path, PASSWORD)
            try:
                sync.import_source(b.conn, b.home, b.base, src)
            finally:
                src.cleanup()
            root = b.conn.execute("SELECT * FROM roots").fetchone()
            self.assertTrue(Path(root["path"]).is_dir())  # 路徑在這台也存在…
            self.assertFalse(db.root_online(b.conn, root))  # …但不是同一個地方
            drive = catalog.drives_overview(b.conn)[0]
            self.assertEqual((drive["online"], drive["elsewhere"]), (False, "M5 Pro"))
            res = scan_all(b.conn, b.cfg)
            self.assertTrue(res[0].offline)
            self.assertEqual({r[0] for r in b.conn.execute("SELECT status FROM files")}, {"ok"})

    # ---- 加密檔案的各種狀況 ----

    def test_encrypted_file_errors(self):
        a = self.a
        src = self.tmp / "plain.bin"
        src.write_bytes(os.urandom(3 * sync.CHUNK + 123))
        with self.on(a):
            sync.set_password(a.base, PASSWORD)
            salt, key = sync.load_key(a.base)
        sealed = self.tmp / "x.rememor-sync"
        sync.seal(src, sealed, key, salt)
        back = self.tmp / "back.bin"
        sync.unseal(sealed, back, key)
        self.assertEqual(back.read_bytes(), src.read_bytes())
        # 換一組密碼打不開
        with self.assertRaises(sync.NeedPassword):
            sync.unseal(sealed, back, sync.derive("另一組密碼12345", salt))
        # 雲端還沒傳完整
        data = sealed.read_bytes()
        cut = self.tmp / "cut.rememor-sync"
        cut.write_bytes(data[: len(data) - 50])
        with self.assertRaises(sync.Incomplete):
            sync.unseal(cut, back, key)
        cut.write_bytes(data[: len(data) // 2])
        with self.assertRaises(sync.Incomplete):
            sync.unseal(cut, back, key)
        # 被改過
        bad = bytearray(data)
        bad[-10] ^= 1
        cut.write_bytes(bytes(bad))
        with self.assertRaises(sync.NeedPassword):
            sync.unseal(cut, back, key)
        # 不是同步檔
        cut.write_bytes(b"hello")
        with self.assertRaises(sync.SyncError):
            sync.read_header(cut)
        with self.assertRaises(sync.SyncError):
            sync.set_password(a.base, "short")
        self.assertEqual(os.stat(a.base / "sync-key.json").st_mode & 0o777, 0o600)
        self.assertNotIn(PASSWORD, (a.base / "sync-key.json").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
