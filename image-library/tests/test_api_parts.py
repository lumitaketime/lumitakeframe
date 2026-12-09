"""API 依功能分檔（lumilib/api/）後的安全網：每個檔案都有註冊、網址不重複、前端一定在最後。"""

import tempfile
import unittest
from pathlib import Path

from lumilib.config import load_config


class ApiPartsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from lumilib.server import create_app

        cls.tmp = tempfile.TemporaryDirectory()
        cfg = load_config(Path(cls.tmp.name))
        cls.app = create_app(cfg, start_jobs_on_boot=False)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_every_file_is_registered(self):
        """lumilib/api/ 底下新增的檔案一定要放進 PARTS，不然它的網址不會生效。"""
        from lumilib import api

        files = {p.stem for p in Path(api.__file__).parent.glob("*.py") if p.stem != "__init__"}
        registered = {part.__name__.rsplit(".", 1)[-1] for part in api.PARTS}
        self.assertEqual(files, registered)
        self.assertEqual(len(api.PARTS), len(registered), "同一個檔案註冊了兩次")

    def test_no_duplicate_routes(self):
        seen = {}
        for r in self.app.router.routes:
            for method in getattr(r, "methods", None) or []:
                key = (method, r.path)
                self.assertNotIn(key, seen, f"{method} {r.path} 重複了")
                seen[key] = r.name

    def test_frontend_catch_all_is_last(self):
        """前端接住所有其他網址：要放最後，否則後面的 API 都會被它吃掉。"""
        last = self.app.router.routes[-1]
        self.assertEqual(last.path, "/{full_path:path}")

    def test_api_still_answers(self):
        from fastapi.testclient import TestClient

        # 和其他測試一樣假裝是這台 Mac 本機連線（其他來源會被擋下）
        with TestClient(self.app, base_url="http://127.0.0.1:8766", client=("127.0.0.1", 1)) as client:
            for path in ("/api/server", "/api/overview", "/api/drives", "/api/settings", "/api/inbox", "/api/sync"):
                with self.subTest(path=path):
                    self.assertEqual(client.get(path).status_code, 200, path)
            self.assertEqual(client.get("/api/does-not-exist").status_code, 404)


if __name__ == "__main__":
    unittest.main()
