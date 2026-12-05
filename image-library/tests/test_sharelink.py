"""用 Wi-Fi 連結分享：只提供選到的檔案、到期或停止後就打不開、只接受區域網路、只讀不改硬碟。"""

import shutil
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from lumilib.sharelink import ShareLinks, allowed_client


def fetch(url, lang="zh-TW"):
    req = urllib.request.Request(url, headers={"Accept-Language": lang})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


class ShareLinksTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.drive = self.tmp / "drive"
        self.drive.mkdir()
        (self.drive / "旅行 照片.jpg").write_bytes(b"\xff\xd8jpeg-bytes")
        (self.drive / "secret.txt").write_text("不要分享這個")
        (self.drive / "page.html").write_text("<script>alert(1)</script>")
        self.links = ShareLinks(port=0, host="127.0.0.1", bases=lambda port: [f"http://127.0.0.1:{port}"])

    def tearDown(self):
        self.links.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def file(self, name):
        p = self.drive / name
        return {"name": p.name, "path": str(p), "size": p.stat().st_size}

    def test_only_shared_files_and_expiry(self):
        before = sorted(p.name for p in self.drive.iterdir())
        link = self.links.create([self.file("旅行 照片.jpg"), self.file("page.html")], hours=1)
        self.assertTrue(self.links.running)
        self.assertEqual(link["count"], 2)
        status, body, _ = fetch(link["url"])
        self.assertEqual(status, 200)
        page = body.decode()
        self.assertIn("旅行 照片.jpg", page)
        self.assertNotIn("secret.txt", page)

        status, body, headers = fetch(link["url"] + "/0")
        self.assertEqual((status, body), (200, b"\xff\xd8jpeg-bytes"))
        self.assertTrue(headers["content-disposition"].startswith("inline"))
        status, _, headers = fetch(link["url"] + "/0?dl=1")
        self.assertTrue(headers["content-disposition"].startswith("attachment"))
        self.assertIn("filename*=UTF-8''", headers["content-disposition"])
        # 網頁檔不在瀏覽器裡執行：一律下載，而且有 sandbox
        status, _, headers = fetch(link["url"] + "/1")
        self.assertTrue(headers["content-disposition"].startswith("attachment"))
        self.assertEqual(headers["content-security-policy"], "sandbox")
        # 沒分享的檔案、亂猜的代碼、超出範圍的編號都拿不到
        self.assertEqual(fetch(link["url"] + "/2")[0], 404)
        base = link["url"].rsplit("/s/", 1)[0]
        self.assertEqual(fetch(base + "/s/guess")[0], 404)
        self.assertEqual(fetch(base + "/api/catalog")[0], 404)
        self.assertEqual(fetch(base + "/s/" + link["token"] + "/../../secret.txt")[0], 404)
        self.assertEqual(self.links.list()[0]["visits"], 1)

        # 到期：打不開，服務也跟著關掉
        self.links._links[link["token"]].expires = time.time() - 1
        self.assertEqual(fetch(link["url"])[0], 404)
        self.assertEqual(self.links.list(), [])
        self.assertFalse(self.links.running)
        # 硬碟上什麼都沒變
        self.assertEqual(sorted(p.name for p in self.drive.iterdir()), before)

    def test_revoke_and_unplugged_drive(self):
        a = self.links.create([self.file("旅行 照片.jpg")])
        b = self.links.create([self.file("secret.txt")], hours=24)
        self.assertGreater(b["expires"] - a["expires"], 22 * 3600)
        self.assertEqual(self.links.revoke(a["token"]), 1)
        self.assertEqual(fetch(a["url"])[0], 404)
        self.assertTrue(self.links.running)  # 還有別的連結
        # 硬碟拔掉：對方看到說明，不會出錯
        (self.drive / "secret.txt").unlink()
        status, body, _ = fetch(b["url"] + "/0")
        self.assertEqual(status, 404)
        self.assertIn("硬碟", body.decode())
        self.assertEqual(self.links.revoke(None), 1)
        self.assertFalse(self.links.running)

    def test_english_page(self):
        link = self.links.create([self.file("旅行 照片.jpg")])
        self.assertIn("Shared files", fetch(link["url"], lang="en-US,en;q=0.9")[1].decode())

    def test_lan_only(self):
        for ok in ("192.168.1.20", "10.0.0.8", "172.16.4.2", "127.0.0.1", "fe80::1", "::ffff:192.168.0.3"):
            self.assertTrue(allowed_client(ok), ok)
        for bad in ("8.8.8.8", "1.2.3.4", "2001:4860::8888", "", "not-an-ip"):
            self.assertFalse(allowed_client(bad), bad)

    def test_nothing_to_share(self):
        with self.assertRaises(ValueError):
            self.links.create([])
        self.assertFalse(self.links.running)


class ShareApiTest(unittest.TestCase):
    def test_create_list_revoke(self):
        from fastapi.testclient import TestClient

        from lumilib import db
        from lumilib.config import load_config
        from lumilib.server import create_app

        tmp = Path(tempfile.mkdtemp())
        try:
            drive = tmp / "drive"
            (drive / "相簿").mkdir(parents=True)
            (drive / "相簿" / "a.jpg").write_bytes(b"abc")
            cfg = load_config(tmp / "home")
            conn = db.connect(cfg.db_path)
            root_id = db.add_root(conn, str(drive), "drive")["id"]
            conn.close()
            app = create_app(cfg, start_jobs_on_boot=False)
            with TestClient(app, base_url="http://127.0.0.1:8766", client=("127.0.0.1", 1)) as client:
                self.assertEqual(client.get("/api/share/links").json(), {"links": []})
                r = client.post("/api/share/links", json={"items": [
                    {"root_id": root_id, "path": "相簿/a.jpg"},
                    {"root_id": root_id, "path": "相簿"},
                    {"root_id": root_id, "path": "../etc/passwd"},
                    {"root_id": 999, "path": "x"},
                ], "hours": 24})
                self.assertEqual(r.status_code, 200, r.text)
                link = r.json()
                self.assertEqual((link["count"], link["folders"], link["skipped"]), (1, 1, 2))
                self.assertIn("/s/", link["url"])
                links = client.get("/api/share/links").json()["links"]
                self.assertEqual([l["token"] for l in links], [link["token"]])
                self.assertNotIn("path", str(links))  # 清單不帶硬碟上的完整路徑
                # 只有資料夾：說明要選裡面的檔案
                r = client.post("/api/share/links", json={"items": [{"root_id": root_id, "path": "相簿"}]})
                self.assertEqual(r.status_code, 400)
                self.assertIn("資料夾", r.json()["error"])
                self.assertEqual(client.post("/api/share/revoke", json={"all": True}).json(), {"stopped": 1})
                self.assertEqual(client.get("/api/share/links").json(), {"links": []})
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
