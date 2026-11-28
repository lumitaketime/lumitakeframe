"""助理在背景回答：離開畫面也繼續、回來接得上、只有按停止才停；思考過程的串流。"""

import threading
import time
import unittest
from unittest import mock

from lumilib import answering
from lumilib import llm as llm_mod


def wait(cond, seconds=5.0):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


class RunnerTests(unittest.TestCase):
    def tearDown(self):
        answering._RUNS.clear()

    def test_keeps_answering_without_anyone_watching(self):
        saved = []

        def produce(run):
            yield {"type": "status", "phase": "plan"}
            yield {"type": "step", "tool": "search_files", "args": {"query": "術科"}}
            yield {"type": "step_done", "found": 3}
            yield {"type": "thinking", "text": "先看行程表。"}
            for w in ("12/12 ", "在嘉義大學"):
                time.sleep(0.05)
                yield {"type": "token", "text": w}
            yield {"type": "done", "sources": [{"type": "file", "id": 9}], "actions": []}

        run = answering.start(7, "行程？", produce, saved.append)  # 沒有人在接收事件（像是換到別頁）
        self.assertEqual([r["chat_id"] for r in answering.active()], [7])
        self.assertTrue(wait(lambda: saved))
        res = saved[0]
        self.assertEqual(res["text"], "12/12 在嘉義大學")
        self.assertEqual(res["steps"][0], {"tool": "search_files", "args": {"query": "術科"}, "found": 3})
        meta = res["steps"][-1]
        self.assertEqual(meta["tool"], "_meta")
        self.assertEqual(meta["thinking"], "先看行程表。")
        self.assertFalse(meta["stopped"])
        self.assertEqual(res["sources"], [{"type": "file", "id": 9}])
        # 回來的畫面從頭接上，拿到全部事件
        evs = list(answering.get(7).follow(0))
        self.assertEqual([e["type"] for e in evs][-2:], ["done", "end"])
        self.assertTrue(run.done)
        self.assertEqual(answering.active(), [])

    def test_follow_while_running(self):
        gate = threading.Event()

        def produce(run):
            yield {"type": "token", "text": "一"}
            gate.wait(2)
            yield {"type": "token", "text": "二"}

        answering.start(1, "q", produce, lambda r: None)
        got = []

        def reader():
            for ev in answering.get(1).follow(0, idle=0.2):
                got.append(ev["type"])

        t = threading.Thread(target=reader)
        t.start()
        self.assertTrue(wait(lambda: "token" in got))
        gate.set()
        t.join(5)
        self.assertEqual([g for g in got if g != "keepalive"], ["token", "token", "end"])

    def test_only_stop_button_stops(self):
        saved = []

        def produce(run):
            for i in range(200):
                time.sleep(0.01)
                yield {"type": "token", "text": "字"}

        answering.start(3, "q", produce, saved.append)
        time.sleep(0.1)
        self.assertTrue(answering.stop(3))
        self.assertTrue(wait(lambda: saved))
        self.assertTrue(saved[0]["steps"][-1]["stopped"])
        self.assertLess(len(saved[0]["text"]), 200)
        self.assertGreater(len(saved[0]["text"]), 0)  # 已經回答的部分存下來

    def test_same_chat_not_started_twice(self):
        gate = threading.Event()

        def produce(run):
            gate.wait(2)
            yield {"type": "token", "text": "x"}

        a = answering.start(5, "q", produce, lambda r: None)
        b = answering.start(5, "q2", produce, lambda r: None)
        self.assertIs(a, b)
        gate.set()

    def test_error_is_saved(self):
        saved = []

        def produce(run):
            yield {"type": "token", "text": "一半"}
            raise RuntimeError("模型當掉了")

        answering.start(6, "q", produce, saved.append)
        self.assertTrue(wait(lambda: saved))
        self.assertIn("模型當掉了", saved[0]["error"])
        self.assertEqual(saved[0]["text"], "一半")


class ThinkingStreamTests(unittest.TestCase):
    def test_thinking_and_answer(self):
        def fake(base_url, payload, timeout=300):
            self.assertTrue(payload["think"])
            yield {"message": {"thinking": "想一下"}}
            yield {"message": {"content": "答案"}}

        with mock.patch.object(llm_mod, "_post_ollama", fake):
            out = list(llm_mod.OllamaLLM(None, "http://x", "qwen3.8:27b").stream([], think=True))
        self.assertEqual(out, [("think", "想一下"), "答案"])

    def test_model_without_thinking_falls_back(self):
        calls = []

        def fake(base_url, payload, timeout=300):
            calls.append(payload["think"])
            if payload["think"]:
                raise RuntimeError('Ollama 回應 400：{"error":"\\"gemma3:12b\\" does not support thinking"}')
            yield {"message": {"content": "直接回答"}}

        with mock.patch.object(llm_mod, "_post_ollama", fake):
            out = list(llm_mod.OllamaLLM(None, "http://x", "gemma3:12b").stream([], think=True))
        self.assertEqual(out, ["直接回答"])
        self.assertEqual(calls, [True, False])


if __name__ == "__main__":
    unittest.main()
