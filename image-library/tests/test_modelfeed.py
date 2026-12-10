"""檢查新的 AI 模型：推薦清單可以從網路更新、Ollama 網站上新推出的模型會列出來，但沒實測的不會被自動選用。
全部用假的網路回應，不會真的連網。"""

import json
import shutil
import tempfile
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path

from lumilib import db, modelfeed, models
from lumilib.config import load_config

SEARCH = """
<ul>
  <li x-test-model><a href="/library/qwen4"><span x-test-search-response-title>qwen4</span>
    <p>Qwen 4 newest model</p><span x-test-capability>vision</span><span x-test-size>35b-a3b</span>
    <span x-test-updated>2 weeks ago</span></a></li>
  <li x-test-model><a href="/library/llava-next"><div><h2><span x-test-search-response-title>llava-next</span></h2>
    <p class="d">LLaVA &amp; friends, next generation</p></div>
    <span x-test-capability>vision</span><span x-test-capability>tools</span>
    <span x-test-size>7b</span><span x-test-size>13b</span><span x-test-updated>3 days ago</span></a></li>
  <li x-test-model><a href="/library/nomic-embed-vision"><span x-test-search-response-title>nomic-embed-vision</span>
    <span x-test-capability>vision</span><span x-test-size>1.5b</span></a></li>
  <li x-test-model><a href="/library/gemma4"><span x-test-search-response-title>gemma4</span>
    <span x-test-capability>vision</span><span x-test-size>e2b</span></a></li>
</ul>
"""
SIZES = {"llava-next:7b": 4_700_000_000, "llava-next:13b": 8_000_000_000, "pixtral-x:12b": 7_100_000_000, "qwen4:35b-a3b": 23_900_000_000}


def manifest(total):
    return json.dumps({"schemaVersion": 2, "config": {"size": 1000}, "layers": [{"size": total - 1000}]}).encode()


class FakeNet:
    def __init__(self, feed="bundled", search=SEARCH, down=False):
        self.feed = json.loads(models.BUNDLED.read_text(encoding="utf-8")) if feed == "bundled" else feed
        self.search, self.down = search, down
        self.urls = []

    def __call__(self, url, accept=None, limit=0, timeout=0):
        self.urls.append(url)
        if self.down:
            raise urllib.error.URLError("network is unreachable")
        if url == modelfeed.FEED_URL:
            if self.feed is None:
                raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
            return json.dumps(self.feed).encode()
        if url == modelfeed.SEARCH_URL:
            return self.search.encode()
        if "/manifests/" in url:
            name = url.split("/library/")[1].replace("/manifests/", ":")
            if name in SIZES:
                return manifest(SIZES[name])
            raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
        raise AssertionError(url)


def newer_feed(**extra):
    feed = json.loads(models.BUNDLED.read_text(encoding="utf-8"))
    feed["updated"] = "2099-01-01"
    feed["models"].append({"name": "pixel-vl:9b", "kind": "vision", "family": "Pixel VL", "size_gb": 6, "min_ram": 16,
                           "quality": 6, "speed": 5, "speed_text": "很快", "note": "實測很好", "note_en": "Tested well", "verified": True})
    feed.update(extra)
    return feed


class ModelFeedTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.cfg = load_config(self.tmp)
        self.conn = db.connect(self.cfg.db_path)
        models.reset_feed()

    def tearDown(self):
        self.conn.close()
        models.reset_feed()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_bundled_list_has_qwen4_but_never_auto_picks_untested(self):
        names = {m["name"]: m for m in models.catalog()["models"]}
        self.assertIn("qwen4:35b-a3b", names)
        self.assertFalse(names["qwen4:35b-a3b"]["verified"])
        for ram in (8, 16, 32, 64, 128, 512):
            picks = models.recommend(ram)
            self.assertNotEqual(picks["best"], "qwen4:35b-a3b")
            self.assertNotEqual(picks["fast"], "qwen4:35b-a3b")
            self.assertNotEqual(models.recommend_assistant(ram), "qwen4:35b-a3b")
        row = next(r for r in models.annotated(48, []) if r["name"] == "qwen4:35b-a3b")
        self.assertEqual((row["fit"], row["badge"]), ("tight", "新推出・尚未實測"))
        self.assertEqual(next(r for r in models.annotated(64, []) if r["name"] == "qwen4:35b-a3b")["fit"], "good")

    def test_validate_rejects_bad_lists(self):
        good = json.loads(models.BUNDLED.read_text(encoding="utf-8"))
        models.validate(good)
        for broken in (
            {**good, "format": 2},
            {**good, "updated": "soon"},
            {**good, "models": []},
            {**good, "models": [{**good["models"][0], "name": "../../etc"}] + good["models"][1:]},
            {**good, "models": [{**good["models"][0], "size_gb": -1}] + good["models"][1:]},
            {**good, "models": [m for m in good["models"] if m["kind"] != "embed"]},
            "not a dict",
        ):
            with self.assertRaises(ValueError):
                models.validate(broken)

    def test_newer_online_list_is_used_and_remembered(self):
        net = FakeNet(feed=newer_feed())
        st = modelfeed.check(self.conn, self.cfg.home, fetch=net)
        self.assertTrue(st["ok"], st["errors"])
        self.assertEqual(models.catalog()["source"], "online")
        self.assertIn("pixel-vl:9b", [m["name"] for m in models.catalog()["models"]])
        self.assertEqual(models.recommend(16)["best"], "pixel-vl:9b")  # 實測過、品質高的新模型可以被推薦
        # 下次開 App：直接用上次下載的
        models.reset_feed()
        modelfeed.install(self.cfg.home)
        self.assertEqual(models.catalog()["updated"], "2099-01-01")
        # 推薦清單新加的模型會提醒一次
        self.assertEqual([f["name"] for f in modelfeed.fresh(modelfeed.load_state(self.conn))], ["pixel-vl:9b"])

    def test_older_or_broken_online_list_is_ignored(self):
        old = newer_feed(updated="2020-01-01")
        modelfeed.check(self.conn, self.cfg.home, fetch=FakeNet(feed=old))
        self.assertEqual(models.catalog()["source"], "bundled")
        st = modelfeed.check(self.conn, self.cfg.home, fetch=FakeNet(feed={"format": 1, "models": "oops"}))
        self.assertFalse(st["ok"])
        self.assertEqual(models.catalog()["source"], "bundled")
        self.assertTrue(any("推薦清單" in e for e in st["errors"]))

    def test_discovers_new_vision_models_with_real_sizes(self):
        st = modelfeed.check(self.conn, self.cfg.home, fetch=FakeNet())
        found = {d["name"]: d for d in st["discovered"]}
        self.assertEqual(list(found), ["llava-next"])  # 推薦清單已有的（qwen4、gemma4）和向量模型不列
        d = found["llava-next"]
        self.assertEqual(d["description"], "LLaVA & friends, next generation")
        self.assertEqual([(t["name"], t["size_gb"], t["min_ram"]) for t in d["tags"]], [("llava-next:7b", 4.7, 16), ("llava-next:13b", 8.0, 16)])
        self.assertEqual(st["live_sizes"], {"qwen4:35b-a3b": 23.9})  # 還沒實測的模型：用模型庫的實際大小
        row = next(r for r in models.annotated(32, [], st["live_sizes"]) if r["name"] == "qwen4:35b-a3b")
        self.assertEqual(row["size_gb"], 23.9)
        # 第一次檢查：現在看到的都當作看過，不會一次提醒一大堆
        self.assertEqual(modelfeed.fresh(st), [])
        self.assertIsNone(modelfeed.reminder(self.conn))
        # 之後 Ollama 上新出現的才提醒
        more = SEARCH.replace("<ul>", '<ul><li x-test-model><a href="/library/pixtral-x"><span x-test-search-response-title>pixtral-x</span>'
                                       "<span x-test-capability>vision</span><span x-test-size>12b</span></a></li>")
        st = modelfeed.check(self.conn, self.cfg.home, fetch=FakeNet(search=more))
        self.assertEqual([f["name"] for f in modelfeed.fresh(st)], ["pixtral-x"])
        note = modelfeed.reminder(self.conn)
        self.assertIn("pixtral-x", note["text"])
        self.assertEqual(note["href"], "/settings/ai")
        pub = modelfeed.public(st, 16, ["llava-next:7b"], True)
        self.assertEqual(pub["fresh"], ["pixtral-x"])
        self.assertTrue(pub["discovered"][1]["tags"][0]["installed"])
        modelfeed.mark_seen(self.conn)
        self.assertEqual(modelfeed.fresh(modelfeed.load_state(self.conn)), [])

    def test_search_page_without_markers_still_gives_names(self):
        html = '<a href="/library/newcam-vl">x</a><a href="/library/gemma4">y</a><a href="/blog/post">z</a>'
        self.assertEqual([i["name"] for i in modelfeed.parse_search(html)], ["newcam-vl", "gemma4"])

    def test_offline_keeps_everything_and_retries_next_day(self):
        modelfeed.check(self.conn, self.cfg.home, fetch=FakeNet())
        before = modelfeed.load_state(self.conn)["discovered"]
        st = modelfeed.check(self.conn, self.cfg.home, fetch=FakeNet(down=True))
        self.assertFalse(st["ok"])
        self.assertEqual(len(st["errors"]), 2)
        self.assertEqual(st["failed"], ["feed", "ollama"])  # 介面用這個顯示白話說明
        self.assertEqual(st["discovered"], before)
        self.assertEqual(models.catalog()["source"], "bundled")
        now = datetime.fromisoformat(st["tried_at"])
        self.assertFalse(modelfeed.due(st, now + timedelta(hours=12)))
        self.assertTrue(modelfeed.due(st, now + timedelta(days=1, minutes=1)))
        ok = modelfeed.check(self.conn, self.cfg.home, fetch=FakeNet())
        self.assertTrue(ok["ok"], ok["errors"])
        self.assertEqual(ok["failed"], [])
        at = datetime.fromisoformat(ok["tried_at"])
        self.assertFalse(modelfeed.due(ok, at + timedelta(days=6)))
        self.assertTrue(modelfeed.due(ok, at + timedelta(days=7, minutes=1)))
        self.assertTrue(modelfeed.due({}, datetime.now(timezone.utc)))

    def test_only_public_urls_are_requested(self):
        net = FakeNet(feed=newer_feed())
        modelfeed.check(self.conn, self.cfg.home, fetch=net)
        for url in net.urls:
            self.assertTrue(url.startswith(("https://raw.githubusercontent.com/", "https://ollama.com/", "https://registry.ollama.ai/")), url)
            self.assertNotIn(str(self.tmp), url)


if __name__ == "__main__":
    unittest.main()


class ModelFeedApiTest(unittest.TestCase):
    def test_check_seen_and_setting(self):
        from unittest import mock

        from fastapi.testclient import TestClient

        from lumilib.server import create_app

        tmp = Path(tempfile.mkdtemp())
        try:
            cfg = load_config(tmp)
            db.connect(cfg.db_path).close()
            more = SEARCH.replace("<ul>", '<ul><li x-test-model><a href="/library/pixtral-x"><span x-test-search-response-title>pixtral-x</span>'
                                           "<span x-test-capability>vision</span><span x-test-size>12b</span></a></li>")
            with TestClient(create_app(cfg, start_jobs_on_boot=False), base_url="http://127.0.0.1:8766", client=("127.0.0.1", 1)) as c, \
                    mock.patch.object(modelfeed, "http_get", FakeNet()):
                self.assertEqual(c.post("/api/models/check", json={}).json(), {"ok": True, "errors": []})
                feed = c.get("/api/models").json()["feed"]
                self.assertTrue(feed["auto"])
                self.assertEqual([d["name"] for d in feed["discovered"]], ["llava-next"])
                with mock.patch.object(modelfeed, "http_get", FakeNet(search=more)):
                    c.post("/api/models/check", json={})
                self.assertEqual(c.get("/api/models").json()["feed"]["fresh"], ["pixtral-x"])
                self.assertIn("models", [n["kind"] for n in c.get("/api/inbox").json()["reminders"]])
                c.post("/api/models/seen", json={})
                self.assertEqual(c.get("/api/models").json()["feed"]["fresh"], [])
                c.post("/api/settings", json={"model_check": 0})
                self.assertFalse(c.get("/api/models").json()["feed"]["auto"])
            # 從手機（區網）不能叫這台電腦去連網檢查
            with TestClient(create_app(cfg, start_jobs_on_boot=False, bound_host="0.0.0.0"), base_url="http://192.168.1.5:8766",
                            client=("192.168.1.9", 1)) as c:
                self.assertIn(c.post("/api/models/check", json={}).status_code, (401, 403))
        finally:
            models.reset_feed()
            shutil.rmtree(tmp, ignore_errors=True)
