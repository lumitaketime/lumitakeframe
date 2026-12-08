"""AI 讀懂文件：先快後精、本人的修正優先、可以用描述找、依文件種類篩選、AI 時段結束就停、只讀不寫。"""

import os
import threading
import time
import unittest

from lumilib import db, textindex, understand
from lumilib.find import find
from lumilib.scanner import scan_all

from test_catalog import CatalogTestCase


class FakeLLM:
    def __init__(self):
        self.calls = []

    def chat_json(self, model, prompt, schema, timeout=None, num_predict=800):
        self.calls.append(model)
        if "段考" in prompt:
            return {"summary": f"108 學年第一次段考數學考卷（{model}）", "doc_type": "考卷", "topics": ["數學", "段考"],
                    "people": [], "orgs": ["蔦松國中"], "places": [], "dates": ["2019/10/15"], "school_year": "108"}
        return {"summary": f"與嘉義大學合辦的音樂會活動計畫（{model}）", "doc_type": "計畫書", "topics": ["音樂會"],
                "people": ["謝士雲"], "orgs": ["嘉義大學"], "places": ["民雄"], "dates": [], "school_year": ""}


class UnderstandTests(CatalogTestCase):
    def setUp(self):
        super().setUp()
        d = self.drive = self.tmp / "教學碟"
        d.mkdir()
        (d / "考卷A.txt").write_text("第一次段考 數學科 試題 一、選擇題 1. 下列何者為質數 " * 5, encoding="utf-8")
        (d / "活動.txt").write_text("活動名稱：術科模擬考暨大師班 主辦單位 協辦單位 流程 時間 地點 " * 5, encoding="utf-8")
        old = d / "很舊的.txt"
        old.write_text("很久以前的段考題目 " * 10, encoding="utf-8")
        t = time.time() - 9 * 365 * 86400
        os.utime(old, (t, t))
        (d / "短.txt").write_text("標題", encoding="utf-8")  # 太短，不讀
        db.add_root(self.conn, d, "教學碟")
        scan_all(self.conn, self.cfg)
        textindex.run_extract(self.conn)
        self.before = {p: p.stat().st_mtime_ns for p in d.rglob("*")}
        self.llm = FakeLLM()

    def names(self, res):
        return sorted(i["name"] for i in res["items"])

    def test_models(self):
        # 0＝不知道記憶體：不排除大模型（依記憶體挑的部分見 test_models_auto）
        self.assertEqual(understand.pick_models(["gemma4:26b", "qwen3.8:27b"], 0), {"fast": "gemma4:26b", "fine": "qwen3.8:27b"})
        self.assertEqual(understand.pick_models(["qwen3.8:27b"], 0), {"fast": "qwen3.8:27b", "fine": None})
        self.assertEqual(understand.pick_models(["llava"], 0), {"fast": None, "fine": None})

    def test_fast_then_fine_and_search(self):
        models = {"fast": "gemma4:26b", "fine": "qwen3.8:27b"}
        p = understand.plan(self.conn, models)
        self.assertEqual((p["todo_fast"], p["todo_fine"]), (3, 0))
        # 同一次工作裡：先快讀全部三份，接著精讀最近幾年的兩份（很舊的那份不重讀）
        res = understand.run(self.conn, self.llm, models)
        self.assertEqual((res.read, res.fine), (3, 2))
        self.assertEqual(self.llm.calls[:3], ["gemma4:26b"] * 3)
        self.assertEqual(self.llm.calls.count("qwen3.8:27b"), 2)
        self.assertEqual(understand.plan(self.conn, models)["todo_fine"], 0)
        # 用描述找：檔名和內容都沒有「嘉義大學」「音樂會」，AI 讀懂後找得到
        hit = find(self.conn, "嘉義大學 音樂會")
        self.assertEqual(self.names(hit), ["活動.txt"])
        self.assertEqual(hit["items"][0]["match"], "ai")
        self.assertIn("計畫書", "".join(p["text"] for p in hit["items"][0]["snippet"]))
        self.assertIn("考卷A.txt", self.names(find(self.conn, "108學年")))
        # 依文件種類篩選、篩選選單的數量
        self.assertEqual(self.names(find(self.conn, "", dtype="考卷", kind="document")), ["很舊的.txt", "考卷A.txt"])
        f = find(self.conn, "段考", facets=True)["facets"]
        self.assertEqual({x["dtype"]: x["n"] for x in f["dtypes"]}, {"考卷": 2})
        self.assertEqual({p: p.stat().st_mtime_ns for p in self.drive.rglob("*")}, self.before)  # 只讀不寫

    def test_user_correction_wins(self):
        models = {"fast": "gemma4:26b", "fine": None}
        understand.run(self.conn, self.llm, models)
        fid = self.conn.execute("SELECT id FROM files WHERE name = '活動.txt'").fetchone()[0]
        understand.set_user(self.conn, fid, "高三術科模擬考暨大師班規劃", "行程")
        # 檔案沒改、AI 再讀一次（例如精讀）：本人的修正不會被蓋掉
        self.conn.execute("UPDATE doc_understanding SET pass = 1")
        understand.run(self.conn, self.llm, {"fast": "gemma4:26b", "fine": "qwen3.8:27b"})
        u = understand.get(self.conn, fid)
        self.assertEqual((u["summary"], u["doc_type"], u["edited"]), ("高三術科模擬考暨大師班規劃", "行程", True))
        self.assertIn("qwen3.8:27b", u["ai_summary"])
        self.assertEqual(self.names(find(self.conn, "大師班規劃")), ["活動.txt"])
        self.assertEqual(self.names(find(self.conn, "", dtype="行程", kind="document")), ["活動.txt"])
        # 清空＝回到 AI 的
        understand.set_user(self.conn, fid, "", "")
        self.assertFalse(understand.get(self.conn, fid)["edited"])
        self.assertEqual(self.names(find(self.conn, "大師班規劃")), [])

    def test_window_closes_and_stop(self):
        models = {"fast": "gemma4:26b", "fine": None}
        n = {"i": 0}

        def allowed():
            n["i"] += 1
            return n["i"] <= 1  # 讀完一份就離開 AI 時段

        res = understand.run(self.conn, self.llm, models, allowed=allowed)
        self.assertTrue(res.window_closed)
        self.assertEqual(res.read, 1)
        self.assertIn("下次會接著讀", understand.describe(res))
        self.assertEqual(understand.plan(self.conn, models)["todo_fast"], 2)  # 讀好的存起來了
        stop = threading.Event()
        stop.set()
        self.assertTrue(understand.run(self.conn, self.llm, models, stop=stop).stopped)
        understand.run(self.conn, self.llm, models)
        self.assertEqual(understand.plan(self.conn, models)["todo_fast"], 0)

    def test_changed_file_is_read_again(self):
        models = {"fast": "gemma4:26b", "fine": None}
        understand.run(self.conn, self.llm, models)
        p = self.drive / "考卷A.txt"
        p.write_text("第二次段考 國文科 " * 10, encoding="utf-8")
        scan_all(self.conn, self.cfg)
        textindex.run_extract(self.conn)
        fid = self.conn.execute("SELECT id FROM files WHERE name = '考卷A.txt'").fetchone()[0]
        self.assertIsNone(understand.get(self.conn, fid))  # 舊的摘要不算數
        self.assertEqual(understand.plan(self.conn, models)["todo_fast"], 1)


if __name__ == "__main__":
    unittest.main()
