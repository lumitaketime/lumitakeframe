"""v13：AI 向量獨立的表、全文索引（FTS5）、資料夾封面。"""

import sqlite3
import tempfile
import unittest
from pathlib import Path

import numpy as np

from lumilib import db
from lumilib import search as S


def _add(conn, root_id, rel, text, **extra):
    conn.execute(
        "INSERT INTO images (root_id, rel_path, size, mtime, fingerprint, status, first_seen, last_seen, folder, sort_at) "
        "VALUES (?, ?, 1, 0, ?, 'ok', '2024-01-01', '2024-01-01', ?, '2024-01-01T00:00:00')",
        (root_id, rel, rel, db.folder_of(rel)),
    )
    image_id = conn.execute("SELECT id FROM images WHERE rel_path = ?", (rel,)).fetchone()[0]
    sets = {"description": text, **extra}
    conn.execute(f"UPDATE images SET {', '.join(f'{k} = ?' for k in sets)} WHERE id = ?", (*sets.values(), image_id))
    db.refresh_search_text(conn, image_id)
    conn.commit()
    return image_id


class FtsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        (self.tmp / "p").mkdir()
        self.conn = db.connect(self.tmp / "lib.db")
        self.root = db.add_root(self.conn, self.tmp / "p")["id"]
        self.a = _add(self.conn, self.root, "2024/DSCF0012.jpg", "海邊的夕陽，一隻小貓坐在沙灘上")
        self.b = _add(self.conn, self.root, "2024/IMG_1.jpg", "Kittens playing in the café garden")
        self.c = _add(self.conn, self.root, "trip/x.jpg", "台北街頭 neon lights")

    def tearDown(self):
        self.conn.close()

    def ids(self, q):
        return {r["id"] for r in S.search(self.conn, q, limit=100)["results"]}

    def test_tokens_and_query(self):
        self.assertEqual(db.fts_tokens("海邊 Cat"), "海 邊 海邊 cat")
        self.assertEqual(db.fts_query("海邊"), '("海邊")')
        self.assertEqual(db.fts_query("貓"), '("貓")')
        self.assertEqual(db.fts_query("沙灘上"), '("沙灘" AND "灘上")')
        self.assertEqual(db.fts_query("kit"), '("kit"*)')
        self.assertIsNone(db.fts_query("0012"))  # 含數字：逐筆比對，才找得到檔名中間的數字

    def test_search_matches_substring_behaviour(self):
        self.assertEqual(self.ids("小貓"), {self.a})
        self.assertEqual(self.ids("貓"), {self.a})
        self.assertEqual(self.ids("kitten"), {self.b})
        self.assertEqual(self.ids("cafe"), {self.b})  # 去掉重音符號
        self.assertEqual(self.ids("0012"), {self.a})
        self.assertEqual(self.ids("台北 neon"), {self.c})
        self.assertEqual(self.ids("海邊 -貓"), set())
        self.assertEqual(self.ids("folder:trip 街頭"), {self.c})

    def test_index_follows_changes(self):
        db.set_user_fields(self.conn, self.c, user_tags=["夜景"])
        self.assertEqual(self.ids("夜景"), {self.c})
        self.conn.execute("DELETE FROM images WHERE id = ?", (self.c,))
        self.conn.commit()
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM search_fts WHERE rowid = ?", (self.c,)).fetchone()[0], 0)

    def test_vector_reset_trigger(self):
        vec = np.ones(4, dtype=np.float32).tobytes()
        self.conn.execute("INSERT INTO image_vectors VALUES (?, 'clip', 'm', ?)", (self.a, vec))
        self.conn.execute("INSERT INTO image_vectors VALUES (?, 'text', 'e', ?)", (self.a, vec))
        self.conn.execute("UPDATE images SET clip_model = 'm', embed_model = 'e' WHERE id = ?", (self.a,))
        self.conn.execute("UPDATE images SET clip_model = NULL WHERE id = ?", (self.a,))
        kinds = {r[0] for r in self.conn.execute("SELECT kind FROM image_vectors WHERE image_id = ?", (self.a,))}
        self.assertEqual(kinds, {"text"})
        self.conn.execute("DELETE FROM images WHERE id = ?", (self.a,))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM image_vectors").fetchone()[0], 0)


class MigrationV13Tests(unittest.TestCase):
    def test_vectors_move_out_and_fts_is_built(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "p").mkdir()
        conn = db.connect(tmp / "lib.db")
        root = db.add_root(conn, tmp / "p")["id"]
        a = _add(conn, root, "a.jpg", "婚禮 會場")
        b = _add(conn, root, "b.jpg", "street")
        # 模擬 v12 的資料：向量在 images 表裡、還沒有全文索引
        vec = np.arange(4, dtype=np.float32).tobytes()
        conn.execute("UPDATE images SET clip = ?, clip_model = 'm', embedding = ?, embed_model = 'e' WHERE id = ?", (vec, vec, a))
        conn.execute("UPDATE images SET clip_model = 'm' WHERE id = ?", (b,))  # 有標記但沒有向量
        conn.execute("DELETE FROM image_vectors")
        conn.executescript("DROP TABLE search_fts; PRAGMA user_version = 12;")
        conn.commit()
        conn.close()

        conn = db.connect(tmp / "lib.db")
        self.assertEqual(conn.execute("PRAGMA user_version").fetchone()[0], db.SCHEMA_VERSION)
        rows = {(r["image_id"], r["kind"], r["model"]) for r in conn.execute("SELECT * FROM image_vectors")}
        self.assertEqual(rows, {(a, "clip", "m"), (a, "text", "e")})
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM images WHERE clip IS NOT NULL OR embedding IS NOT NULL").fetchone()[0], 0)
        self.assertIsNone(conn.execute("SELECT clip_model FROM images WHERE id = ?", (b,)).fetchone()[0])  # 會重新建立
        self.assertEqual({r["id"] for r in S.search(conn, "婚禮")["results"]}, {a})
        conn.close()


class FolderCoverTests(unittest.TestCase):
    def test_cover_override(self):
        from fastapi.testclient import TestClient

        from lumilib.config import load_config
        from lumilib.server import create_app

        tmp = Path(tempfile.mkdtemp())
        (tmp / "p").mkdir()
        cfg = load_config(tmp / "home")
        conn = db.connect(cfg.db_path)
        root = db.add_root(conn, tmp / "p")["id"]
        conn.execute("UPDATE images SET thumb_ok = 1")
        a = _add(conn, root, "trip/day1/a.jpg", "a", thumb_ok=1)
        b = _add(conn, root, "trip/day2/b.jpg", "b", thumb_ok=1, sort_at="2025-01-01T00:00:00")
        conn.close()
        with TestClient(create_app(cfg, start_jobs_on_boot=False), base_url="http://127.0.0.1:8765", client=("127.0.0.1", 1)) as c:
            top = c.get("/api/folders", params={"root": root}).json()
            self.assertEqual(top["folders"][0]["cover"], b)  # 預設：最新的照片
            r = c.post("/api/folders/cover", json={"root_id": root, "path": "trip", "image_id": a})
            self.assertEqual(r.status_code, 200)
            top = c.get("/api/folders", params={"root": root}).json()
            self.assertEqual((top["folders"][0]["cover"], top["folders"][0]["cover_custom"]), (a, True))
            inside = c.get("/api/folders", params={"root": root, "path": "trip"}).json()
            self.assertEqual((inside["cover"], inside["cover_custom"]), (a, True))
            # 來源本身的封面
            c.post("/api/folders/cover", json={"root_id": root, "path": "", "image_id": a})
            self.assertEqual(c.get("/api/folders").json()["roots"][0]["cover"], a)
            # 改回自動
            c.post("/api/folders/cover", json={"root_id": root, "path": "trip", "image_id": None})
            top = c.get("/api/folders", params={"root": root}).json()
            self.assertEqual((top["folders"][0]["cover"], top["folders"][0]["cover_custom"]), (b, False))
            # 相簿：設定與改回自動，不會改變相簿的排列順序
            album = c.post("/api/albums", json={"name": "x", "ids": [a, b]}).json()
            c.post(f"/api/albums/{album['id']}", json={"cover_id": a})
            self.assertEqual(c.get(f"/api/albums/{album['id']}").json()["cover"], a)
            c.post(f"/api/albums/{album['id']}", json={"cover_id": 0})
            self.assertEqual(c.get(f"/api/albums/{album['id']}").json()["cover"], b)


if __name__ == "__main__":
    unittest.main()


class EtaTests(unittest.TestCase):
    def test_estimate_from_recent_speed(self):
        from unittest import mock

        from lumilib import jobs

        job = {"done": 0, "total": 1000}
        clock = [100.0]
        with mock.patch.object(jobs.time, "monotonic", lambda: clock[0]):
            jobs._estimate(job)
            self.assertIsNone(job["eta"])  # 剛開始還不估
            for step in range(1, 11):
                clock[0] += 1.0
                job["done"] = step * 10  # 每秒 10 張
                jobs._estimate(job)
            self.assertAlmostEqual(job["eta"], 90, delta=2)  # 還有 900 張
            job.update(done=5, total=50)  # 換了階段：重新計算
            jobs._estimate(job)
            self.assertIsNone(job["eta"])
        self.assertNotIn("_hist", jobs._public(job))


class FaceCoverTests(unittest.TestCase):
    def test_person_and_pet_cover(self):
        from fastapi.testclient import TestClient

        from lumilib.config import load_config
        from lumilib.server import create_app

        tmp = Path(tempfile.mkdtemp())
        (tmp / "p").mkdir()
        cfg = load_config(tmp / "home")
        conn = db.connect(cfg.db_path)
        root = db.add_root(conn, tmp / "p")["id"]
        a = _add(conn, root, "a.jpg", "a")
        b = _add(conn, root, "b.jpg", "b")
        now = db.now_iso()
        conn.execute("INSERT INTO persons (id, name, created_at, updated_at) VALUES (1, '小明', ?, ?)", (now, now))
        conn.execute("INSERT INTO persons (id, name, created_at, updated_at) VALUES (2, '小華', ?, ?)", (now, now))
        for fid, img, pid, score in [(10, a, 1, .9), (11, b, 1, .95), (12, b, 2, .8)]:
            conn.execute("INSERT INTO faces (id, image_id, person_id, score, embedding, model, created_at) VALUES (?, ?, ?, ?, x'00', 'm', ?)",
                         (fid, img, pid, score, now))
        conn.execute("INSERT INTO pets (id, name, kind, created_at, updated_at) VALUES (1, '豆豆', 'dog', ?, ?)", (now, now))
        for did, img in [(20, a), (21, b)]:
            conn.execute("INSERT INTO pet_detections (id, image_id, pet_id, kind, score, embedding, model, created_at) VALUES (?, ?, 1, 'dog', .9, x'00', 'm', ?)",
                         (did, img, now))
        conn.commit()
        conn.close()
        with TestClient(create_app(cfg, start_jobs_on_boot=False), base_url="http://127.0.0.1:8765", client=("127.0.0.1", 1)) as c:
            faces = c.get("/api/people/1/faces").json()
            self.assertEqual([f["id"] for f in faces], [11, 10])  # 清楚的排前面
            self.assertEqual(c.post("/api/people/1", json={"cover_face_id": 12}).status_code, 400)  # 別人的臉
            c.post("/api/people/1", json={"cover_face_id": 10})
            self.assertEqual(c.get("/api/people/1").json()["cover_face_id"], 10)
            self.assertEqual({f["id"] for f in c.get("/api/petid/1/faces").json()}, {20, 21})
            self.assertEqual(c.post("/api/petid/1", json={"cover_id": 12}).status_code, 400)
            c.post("/api/petid/1", json={"cover_id": 21})
            self.assertEqual(c.get("/api/petid/1").json()["cover"], 21)


class PeopleCorrectionTests(unittest.TestCase):
    def setUp(self):
        from fastapi.testclient import TestClient

        from lumilib.config import load_config
        from lumilib.server import create_app

        tmp = Path(tempfile.mkdtemp())
        (tmp / "p").mkdir()
        self.cfg = load_config(tmp / "home")
        conn = db.connect(self.cfg.db_path)
        root = db.add_root(conn, tmp / "p")["id"]
        self.imgs = [_add(conn, root, f"{n}.jpg", n) for n in "abc"]
        now = db.now_iso()
        conn.execute("INSERT INTO persons (id, name, created_at, updated_at) VALUES (1, '小明', ?, ?)", (now, now))
        conn.execute("INSERT INTO persons (id, name, created_at, updated_at) VALUES (2, '小華', ?, ?)", (now, now))
        for fid, img in zip((10, 11, 12), self.imgs):
            conn.execute("INSERT INTO faces (id, image_id, person_id, score, embedding, model, created_at) VALUES (?, ?, 1, .9, x'00', 'm', ?)",
                         (fid, img, now))
        conn.commit()
        conn.close()
        self.client = TestClient(create_app(self.cfg, start_jobs_on_boot=False), base_url="http://127.0.0.1:8765", client=("127.0.0.1", 1))
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)

    def names(self, q):
        return {r["name"] for r in self.client.get("/api/search", params={"q": q}).json()["results"]}

    def test_move_split_and_undo(self):
        c = self.client
        a, b, _ = self.imgs
        res = c.post("/api/people/1/move", json={"ids": [a], "to": 2}).json()
        self.assertEqual((res["person_id"], res["moved"]), (2, 1))
        self.assertEqual(self.names("小華"), {"a.jpg"})  # 搜尋名字跟著更新
        conn = db.connect(self.cfg.db_path)
        self.assertEqual(tuple(conn.execute("SELECT person_id, manual FROM faces WHERE id = 10").fetchone()), (2, 1))
        conn.close()
        split = c.post("/api/people/1/move", json={"ids": [b], "name": "阿傑"}).json()
        self.assertEqual(self.names("阿傑"), {"b.jpg"})
        c.post("/api/people/move/undo", json={"undo": split["undo"]})
        self.assertEqual(self.names("阿傑"), set())
        self.assertNotIn("阿傑", [p["name"] for p in c.get("/api/people", params={"all": 1}).json()])  # 拆出來的空人物也刪掉
        c.post("/api/people/move/undo", json={"undo": res["undo"]})
        self.assertEqual(self.names("小明"), {"a.jpg", "b.jpg", "c.jpg"})
        self.assertEqual(c.post("/api/people/move/undo", json={"undo": res["undo"]}).status_code, 410)

    def test_manual_fixes_survive_recluster(self):
        from lumilib.faces import merge_persons, recluster

        conn = db.connect(self.cfg.db_path)
        now = db.now_iso()
        # 兩個未命名的人物：一個被合併、一個被隱藏
        conn.execute("INSERT INTO persons (id, created_at, updated_at) VALUES (3, ?, ?)", (now, now))
        conn.execute("INSERT INTO persons (id, hidden, created_at, updated_at) VALUES (4, 1, ?, ?)", (now, now))
        conn.execute("UPDATE faces SET person_id = 3 WHERE id = 10")
        conn.execute("UPDATE faces SET person_id = 4 WHERE id = 11")
        conn.execute("INSERT INTO persons (id, created_at, updated_at) VALUES (5, ?, ?)", (now, now))
        conn.execute("UPDATE faces SET person_id = 5 WHERE id = 12")
        conn.commit()
        merge_persons(conn, 3, [5])
        recluster(conn, self.cfg)
        rows = dict(conn.execute("SELECT id, person_id FROM faces").fetchall())
        self.assertEqual((rows[10], rows[12]), (3, 3))  # 合併的結果保留
        self.assertEqual(rows[11], 4)  # 隱藏的人物保留
        conn.close()


class SortFavoriteTests(unittest.TestCase):
    def test_album_and_folder_order_and_favorites(self):
        from fastapi.testclient import TestClient

        from lumilib.config import load_config
        from lumilib.server import create_app

        tmp = Path(tempfile.mkdtemp())
        (tmp / "p").mkdir()
        cfg = load_config(tmp / "home")
        conn = db.connect(cfg.db_path)
        root = db.add_root(conn, tmp / "p")["id"]
        imgs = [_add(conn, root, f"{d}/x.jpg", d) for d in ("a", "b", "c")]
        conn.close()
        with TestClient(create_app(cfg, start_jobs_on_boot=False), base_url="http://127.0.0.1:8765", client=("127.0.0.1", 1)) as c:
            ids = [c.post("/api/albums", json={"name": n, "ids": imgs[:1]}).json()["id"] for n in ("甲", "乙", "丙")]
            c.post("/api/albums/order", json={"ids": [ids[2], ids[0], ids[1]]})
            c.post(f"/api/albums/{ids[1]}", json={"favorite": True})
            albums = {a["id"]: a for a in c.get("/api/albums").json()}
            self.assertEqual([albums[i]["position"] for i in ids], [1, 2, 0])
            self.assertEqual([albums[i]["favorite"] for i in ids], [0, 1, 0])
            # 資料夾：收藏與順序只存在圖庫裡，不會動到硬碟
            c.post("/api/folders/prefs", json={"root_id": root, "path": "b", "favorite": True})
            c.post("/api/folders/order", json={"items": [{"root_id": root, "path": p} for p in ("c", "a", "b")]})
            folders = {f["name"]: f for f in c.get("/api/folders", params={"root": root}).json()["folders"]}
            self.assertEqual({k: (v["favorite"], v["position"]) for k, v in folders.items()}, {"a": (False, 1), "b": (True, 2), "c": (False, 0)})
            self.assertTrue((tmp / "p").exists() and sorted(x.name for x in (tmp / "p").iterdir()) == [])  # 硬碟上沒有被建立或搬動任何東西
            fav = c.get("/api/server").json()["favorites"]
            self.assertEqual([(f["kind"], f["name"]) for f in fav], [("album", "乙"), ("folder", "b")])
            c.post("/api/settings", json={"album_sort": "custom"})
            self.assertEqual(c.get("/api/server").json()["ui"]["album_sort"], "custom")


class ClipTrialTests(unittest.TestCase):
    """比較圖像搜尋模型：試建索引、比較、改用、清除（用假模型，不必下載真的模型）。"""

    def test_trial_compare_adopt(self):
        from unittest import mock

        from PIL import Image as PILImage

        from lumilib import clip
        from lumilib.config import load_config
        from lumilib.media import thumb_path

        tmp = Path(tempfile.mkdtemp())
        (tmp / "p").mkdir()
        cfg = load_config(tmp / "home")
        conn = db.connect(cfg.db_path)
        root = db.add_root(conn, tmp / "p")["id"]
        cfg.clip_model = "xlm-roberta-base-vit-b32"  # 目前在用舊模型，試用 EmbeddingGemma 2
        colors = {"red.jpg": (220, 20, 20), "green.jpg": (20, 200, 30), "blue.jpg": (20, 30, 220)}
        ids = {}
        for name, rgb in colors.items():
            ids[name] = _add(conn, root, name, name)
            fp = conn.execute("SELECT fingerprint FROM images WHERE id = ?", (ids[name],)).fetchone()[0]
            p = thumb_path(cfg.thumbs_dir, fp)
            p.parent.mkdir(parents=True, exist_ok=True)
            PILImage.new("RGB", (64, 48), rgb).save(p, "WEBP" if p.suffix == ".webp" else "JPEG")
            conn.execute("UPDATE images SET thumb_ok = 1, media_type = 'photo' WHERE id = ?", (ids[name],))
        conn.commit()

        class Fake:
            """把畫面的平均顏色當向量；文字「紅／綠／藍」對應到顏色。"""
            def __init__(self, flip=False):
                self.flip = flip

            def encode_image(self, img):
                v = np.asarray(img.convert("RGB"), dtype=np.float32).mean(axis=(0, 1))
                return (v / np.linalg.norm(v)).astype(np.float32)

            def encode_text(self, text):
                v = {"紅": [1, 0, 0], "綠": [0, 1, 0], "藍": [0, 0, 1]}[text[0]]
                if self.flip:  # 舊模型分不清紅和藍
                    v = {"紅": [0, 0, 1], "綠": [0, 1, 0], "藍": [1, 0, 0]}[text[0]]
                return np.array(v, dtype=np.float32)

        models = {"embeddinggemma-2": Fake(), "xlm-roberta-base-vit-b32": Fake(flip=True)}
        with mock.patch.object(clip, "get_model", lambda c, name=None: models[name or c.clip_model]), \
             mock.patch.object(clip, "model_installed", lambda c, name: True):
            # 目前的模型先有正式索引
            n = clip.index_images(conn, cfg, model=models["xlm-roberta-base-vit-b32"])
            self.assertEqual(n, 3)
            info = clip.trial_index(conn, cfg, "embeddinggemma-2", count=10)
            self.assertEqual(info["count"], 3)
            self.assertIn("candidate_ms", info)
            self.assertIn("current_ms", info)
            # 試用向量和正式索引分開
            kinds = dict(conn.execute("SELECT kind, COUNT(*) FROM image_vectors GROUP BY kind").fetchall())
            self.assertEqual(kinds, {"clip": 3, "clip_trial": 3})
            res = clip.compare(conn, cfg, "紅色", k=1)
            self.assertEqual(res["candidate_hits"][0][0], ids["red.jpg"])
            self.assertEqual(res["current_hits"][0][0], ids["blue.jpg"])
            self.assertEqual(res["pool"], 3)
            # 改用：試用向量變成正式索引，不必重建
            kept = clip.adopt_trial(conn, cfg)
            self.assertEqual(kept, 3)
            rows = conn.execute("SELECT kind, model, COUNT(*) FROM image_vectors GROUP BY kind, model").fetchall()
            self.assertEqual([tuple(r) for r in rows], [("clip", "embeddinggemma-2", 3)])
            self.assertEqual({r[0] for r in conn.execute("SELECT clip_model FROM images")}, {"embeddinggemma-2"})
            self.assertEqual(clip.trial_info(cfg), {})
            # 再試一次後清除
            clip.trial_index(conn, cfg, "embeddinggemma-2", count=10)
            clip.clear_trial(conn, cfg)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM image_vectors WHERE kind = 'clip_trial'").fetchone()[0], 0)
        conn.close()

    def test_eg2_resize_matches_reference(self):
        from lumilib.clip import EmbeddingGemma2Model as M

        m = M.__new__(M)
        # 和 transformers.js 的 get_aspect_ratio_preserving_size 一樣：寬高是 48 的倍數，總塊數不超過 70×9
        for h, w in [(270, 360), (360, 270), (2000, 3000), (100, 4000)]:
            th, tw = m._size(h, w, 70 * 9)
            self.assertEqual((th % 48, tw % 48), (0, 0))
            self.assertLessEqual((th // 16) * (tw // 16), 630)
        self.assertEqual(m._size(270, 360, 630), (336, 432))


class EmbeddingGemma2RealTests(unittest.TestCase):
    """有下載真的模型時（LUMILIB_EG2_DIR 指向模型資料夾，裡面放 cats.jpg）才跑：對照模型卡上的範例分數。"""

    def test_matches_model_card(self):
        import os

        d = os.environ.get("LUMILIB_EG2_DIR")
        if not d or not (Path(d) / "cats.jpg").exists():
            self.skipTest("沒有設定 LUMILIB_EG2_DIR")
        from PIL import Image as PILImage

        from lumilib.clip import EmbeddingGemma2Model

        m = EmbeddingGemma2Model(Path(d))
        m.DIM = 768  # 模型卡的分數是完整 768 維
        m.BUDGET = 280
        img = m.encode_image(PILImage.open(Path(d) / "cats.jpg"))
        scores = [float(m.encode_text(q) @ img) for q in
                  ("cats sleeping on a couch", "a president's speech about serving your country", "a turtle swimming in the ocean")]
        for got, want in zip(scores, (0.740, 0.462, 0.508)):  # 模型卡用 4 位元版，這裡是 8 位元版，允許小差距
            self.assertAlmostEqual(got, want, delta=0.02)
        zh = [float(m.encode_text(q) @ img) for q in ("在沙發上睡覺的貓", "海裡游泳的海龜")]
        self.assertGreater(zh[0], zh[1] + 0.1)


class ClipUpgradeTests(unittest.TestCase):
    """一次性升級成 EmbeddingGemma 2：沒有舊索引直接換；有舊索引在背景分段建好再換，之前搜尋照常用舊的。"""

    def setUp(self):
        from PIL import Image as PILImage

        from lumilib.config import load_config
        from lumilib.media import thumb_path

        tmp = Path(tempfile.mkdtemp())
        (tmp / "p").mkdir()
        self.cfg = load_config(tmp / "home")
        self.conn = db.connect(self.cfg.db_path)
        root = db.add_root(self.conn, tmp / "p")["id"]
        for i, rgb in enumerate([(220, 20, 20), (20, 200, 30), (20, 30, 220)]):
            image_id = _add(self.conn, root, f"{i}.jpg", str(i))
            fp = self.conn.execute("SELECT fingerprint FROM images WHERE id = ?", (image_id,)).fetchone()[0]
            p = thumb_path(self.cfg.thumbs_dir, fp)
            p.parent.mkdir(parents=True, exist_ok=True)
            PILImage.new("RGB", (64, 48), rgb).save(p, "WEBP" if p.suffix == ".webp" else "JPEG")
            self.conn.execute("UPDATE images SET thumb_ok = 1, media_type = 'photo' WHERE id = ?", (image_id,))
        self.conn.commit()

    def tearDown(self):
        self.conn.close()

    def fake(self):
        class Fake:
            def encode_image(self, img):
                v = np.asarray(img.convert("RGB"), dtype=np.float32).mean(axis=(0, 1))
                return (v / np.linalg.norm(v)).astype(np.float32)
        return Fake()

    def test_direct_when_no_old_index(self):
        from lumilib import clip

        self.assertEqual(clip.plan_upgrade(self.conn, self.cfg), "direct")
        self.assertEqual((self.cfg.clip_model, self.cfg.clip_upgrade), ("embeddinggemma-2", ""))
        self.assertIsNone(clip.plan_upgrade(self.conn, self.cfg))  # 只做一次

    def test_background_switch_keeps_old_index_until_done(self):
        from unittest import mock

        from lumilib import clip

        old = "xlm-roberta-base-vit-b32"
        vec = np.ones(3, dtype=np.float32).tobytes()
        for (image_id,) in self.conn.execute("SELECT id FROM images").fetchall():
            self.conn.execute("INSERT INTO image_vectors VALUES (?, 'clip', ?, ?)", (image_id, old, vec))
            self.conn.execute("UPDATE images SET clip_model = ? WHERE id = ?", (old, image_id))
        self.conn.commit()
        self.assertEqual(clip.plan_upgrade(self.conn, self.cfg), "background")
        self.assertEqual((self.cfg.clip_model, self.cfg.clip_upgrade), (old, "embeddinggemma-2"))
        models = {"embeddinggemma-2": self.fake(), old: self.fake()}
        with mock.patch.object(clip, "get_model", lambda c, name=None: models[name or c.clip_model]), \
             mock.patch.object(clip, "model_installed", lambda c, name: True), \
             mock.patch.object(clip, "UPGRADE_CHUNK", 2):
            first = clip.upgrade_step(self.conn, self.cfg)
            self.assertEqual((first["adopted"], first["remaining"]), (False, 1))
            # 還沒換好：正式索引仍是舊模型的
            self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM image_vectors WHERE kind = 'clip' AND model = ?", (old,)).fetchone()[0], 3)
            self.assertEqual(self.cfg.clip_model, old)
            second = clip.upgrade_step(self.conn, self.cfg)
            self.assertTrue(second["adopted"])
        self.assertEqual((self.cfg.clip_model, self.cfg.clip_upgrade), ("embeddinggemma-2", ""))
        rows = self.conn.execute("SELECT kind, model, COUNT(*) FROM image_vectors GROUP BY kind, model").fetchall()
        self.assertEqual([tuple(r) for r in rows], [("clip", "embeddinggemma-2", 3)])

    def test_custom_model_is_left_alone(self):
        from lumilib import clip

        self.conn.execute("INSERT INTO image_vectors VALUES (1, 'clip', 'custom', ?)", (np.ones(3, dtype=np.float32).tobytes(),))
        self.conn.commit()
        self.assertIsNone(clip.plan_upgrade(self.conn, self.cfg))
        self.assertEqual((self.cfg.clip_model, self.cfg.clip_upgrade), ("custom", ""))
