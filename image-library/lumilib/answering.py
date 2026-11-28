"""助理在背景回答：問題送出後，回答在引擎的背景執行緒裡進行，不跟著畫面走。

- 換到別的頁面、關掉這個分頁再回來，回答都還在繼續；回來時從頭接上已經產生的步驟、思考與文字
- 只有本人按「停止」才會停（離開頁面不算）
- 回答結束（或停止）時，整段存進對話紀錄：文字、查詢步驟、思考過程、花了幾秒、來源、提案
一段對話同時只會有一個回答在進行。結束的回答保留一分鐘，讓剛好在那時候回來的畫面也接得上。
"""
from __future__ import annotations

import threading
import time
from typing import Callable, Iterator

KEEP_SECONDS = 60


class Run:
    def __init__(self, chat_id: int, question: str):
        self.chat_id = chat_id
        self.question = question
        self.events: list[dict] = []
        self.done = False
        self.finished_at = 0.0
        self.started = time.time()
        self.stop = threading.Event()
        self.cond = threading.Condition()

    def push(self, ev: dict) -> None:
        with self.cond:
            self.events.append(ev)
            self.cond.notify_all()

    def finish(self) -> None:
        with self.cond:
            self.done = True
            self.finished_at = time.time()
            self.cond.notify_all()

    def follow(self, start: int = 0, idle: float = 15.0) -> Iterator[dict]:
        """從第 start 個事件開始依序產生，直到回答結束。很久沒有新事件時送一個 keepalive，讓連線不會被當成斷線。"""
        i = max(0, int(start))
        while True:
            with self.cond:
                while i >= len(self.events) and not self.done:
                    if not self.cond.wait(timeout=idle):
                        break
                batch = self.events[i:]
                finished = self.done
            if not batch and not finished:
                yield {"type": "keepalive"}
                continue
            for ev in batch:
                yield ev
            i += len(batch)
            if finished and i >= len(self.events):
                return

    def public(self) -> dict:
        return {"chat_id": self.chat_id, "question": self.question, "done": self.done, "events": len(self.events),
                "seconds": int((self.finished_at or time.time()) - self.started)}


_RUNS: dict[int, Run] = {}
_LOCK = threading.Lock()


def _purge() -> None:
    now = time.time()
    for cid, r in list(_RUNS.items()):
        if r.done and now - r.finished_at > KEEP_SECONDS:
            del _RUNS[cid]


def get(chat_id: int) -> Run | None:
    with _LOCK:
        _purge()
        return _RUNS.get(int(chat_id))


def active() -> list[dict]:
    with _LOCK:
        _purge()
        return [r.public() for r in _RUNS.values() if not r.done]


def start(chat_id: int, question: str, produce: Callable[[Run], Iterator[dict]], save: Callable[[dict], None]) -> Run:
    """開始回答。produce(run) 產生事件；結束時 save(結果) 存進對話紀錄。同一段對話已經在回答就回傳那一個。"""
    with _LOCK:
        _purge()
        old = _RUNS.get(chat_id)
        if old and not old.done:
            return old
        run = Run(chat_id, question)
        _RUNS[chat_id] = run

    def work():
        text, steps, thinking, sources, acts, error = [], [], [], [], [], ""
        t0 = time.monotonic()
        gen = None
        try:
            gen = produce(run)
            for ev in gen:
                if run.stop.is_set():
                    break
                kind = ev.get("type")
                if kind == "token":
                    text.append(ev["text"])
                elif kind == "thinking":
                    thinking.append(ev["text"])
                elif kind == "step":
                    steps.append({"tool": ev.get("tool"), "args": ev.get("args") or {}})
                elif kind == "step_done" and steps:
                    steps[-1]["found"] = ev.get("found", 0)
                elif kind == "action":
                    if ev["action"]["id"] not in acts:
                        acts.append(ev["action"]["id"])
                elif kind == "done":
                    sources = ev.get("sources") or []
                elif kind == "error":
                    error = ev.get("message") or ""
                run.push(ev)
        except Exception as exc:  # noqa: BLE001  背景回答不能讓引擎停掉
            error = f"助理沒有回應：{exc}"
            run.push({"type": "error", "message": error})
        finally:
            if gen is not None:
                try:
                    gen.close()  # 停止時一併關掉和模型的連線，模型就不會繼續算
                except Exception:  # noqa: BLE001
                    pass
            seconds = round(time.monotonic() - t0, 1)
            stopped = run.stop.is_set()
            meta = {"tool": "_meta", "seconds": seconds, "thinking": "".join(thinking)[:20000], "stopped": stopped}
            try:
                save({"text": "".join(text), "steps": steps + [meta], "sources": sources, "actions": acts, "error": error})
            finally:
                run.push({"type": "end", "seconds": seconds, "stopped": stopped})
                run.finish()

    threading.Thread(target=work, daemon=True, name=f"rememor-answer-{chat_id}").start()
    return run


def stop(chat_id: int) -> bool:
    r = get(chat_id)
    if r is None or r.done:
        return False
    r.stop.set()
    return True
