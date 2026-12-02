"""AI 讀懂文件：在 AI 時段（晚上、插著電）讓這台電腦上的模型一份一份讀已經抽出文字的文件，記下
一句話摘要、文件種類、主題、提到的人／單位／地點、文件裡的日期與學年度。

- 只用這台電腦上的 Ollama（核心原則二）：就算助理設成雲端服務，這裡也不會把文件送出去
- 先快後精：先用快的模型（Gemma 4）讀完一輪，之後再用中文最好的模型（Qwen 3.8）重讀最近幾年的文件
- 隨時可以停：每讀完一份就存好，下次從還沒讀的接著讀（核心原則六）；只讀目錄裡已經抽好的文字，不碰硬碟
- AI 讀到的是建議（核心原則八）：本人改過的摘要與種類另外存（doc_user），永遠優先，重讀也不會蓋掉
- 讀到的內容也放進搜尋（understand_fts）：可以用描述找檔案（「108 學年的段考數學考卷」），也可以依文件種類篩選
"""
from __future__ import annotations

import json
import re
import sqlite3
import threading
import time
from dataclasses import dataclass, field

from . import db

SCHEMA = """
CREATE TABLE IF NOT EXISTS doc_understanding (
    file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
    sig TEXT NOT NULL,
    pass INTEGER NOT NULL,
    model TEXT,
    summary TEXT NOT NULL DEFAULT '',
    doc_type TEXT,
    data TEXT NOT NULL DEFAULT '{}',
    seconds REAL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_doc_understanding_type ON doc_understanding(doc_type);
CREATE TABLE IF NOT EXISTS doc_user (
    file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
    summary TEXT,
    doc_type TEXT,
    updated_at TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS understand_fts USING fts5(tokens, content = '', tokenize = 'unicode61 remove_diacritics 2');
"""

# 文件種類（固定的幾種，篩選才整齊）；認不出來就是「其他」
DOC_TYPES = ["教案", "講義", "考卷", "作業", "成績", "公文", "會議紀錄", "計畫書", "報告", "論文", "合約", "收據發票",
             "履歷", "信件", "表單", "簡報", "行程", "名單", "樂譜", "筆記", "說明書", "其他"]
FAST_MODELS = ("gemma4:26b", "gemma4:e4b", "gemma4:e2b")  # 第一輪：快
FINE_MODELS = ("qwen3.8:27b",)  # 第二輪：中文最好
FINE_YEARS = 5  # 第二輪只重讀最近幾年改過的文件
MIN_CHARS = 40  # 文字太少（只有標題）就不讀
HEAD_CHARS = 3000
TAIL_CHARS = 800
STATS_KEY = "understand_stats"

RESULT_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "doc_type": {"type": "string", "enum": DOC_TYPES},
        "topics": {"type": "array", "items": {"type": "string"}},
        "people": {"type": "array", "items": {"type": "string"}},
        "orgs": {"type": "array", "items": {"type": "string"}},
        "places": {"type": "array", "items": {"type": "string"}},
        "dates": {"type": "array", "items": {"type": "string"}},
        "school_year": {"type": "string"},
    },
    "required": ["summary", "doc_type", "topics"],
}


def _sig_sql(a: str = "f") -> str:
    return f"{a}.size || '|' || {a}.mtime"


def pick_models(installed: list[str]) -> dict:
    """依已經下載的模型挑第一輪（快）與第二輪（精）；沒有適合的就是 None。"""
    from .models import same_model

    have = lambda name: any(same_model(name, n) for n in installed)  # noqa: E731
    fast = next((m for m in FAST_MODELS if have(m)), None)
    fine = next((m for m in FINE_MODELS if have(m)), None)
    if fast is None:
        fast = fine
    return {"fast": fast, "fine": fine if fine and fine != fast else None}


def _base_sql() -> str:
    # 有讀到文字的文件（file_text 狀態 ok，或等文字辨識補上但已經有文字的）
    return ("FROM files f JOIN file_text t ON t.file_id = f.id AND t.size = f.size AND t.mtime = f.mtime "
            "LEFT JOIN doc_understanding u ON u.file_id = f.id "
            f"WHERE f.status = 'ok' AND f.kind = 'document' AND t.chars >= {MIN_CHARS} AND t.status IN ('ok', 'needs_ocr', 'redo')")


def _todo_sql(which: str, fine_model: str | None) -> str:
    sig = _sig_sql()
    if which == "fast":
        return f"{_base_sql()} AND (u.file_id IS NULL OR u.sig != {sig})"
    since = time.time() - FINE_YEARS * 365 * 86400
    return (f"{_base_sql()} AND u.file_id IS NOT NULL AND u.sig = {sig} AND u.pass = 1 "
            f"AND f.mtime >= {since:.0f}" + ("" if fine_model else " AND 0"))


def plan(conn: sqlite3.Connection, models: dict) -> dict:
    """還要讀幾份（第一輪、第二輪）、已經讀懂幾份、平均每份幾秒與預估時間。"""
    fast = conn.execute(f"SELECT COUNT(*) {_todo_sql('fast', models.get('fine'))}").fetchone()[0]
    fine = conn.execute(f"SELECT COUNT(*) {_todo_sql('fine', models.get('fine'))}").fetchone()[0] if models.get("fine") else 0
    done = conn.execute(f"SELECT COUNT(*) FROM doc_understanding u JOIN files f ON f.id = u.file_id WHERE u.sig = {_sig_sql()}").fetchone()[0]
    stats = _stats(conn)
    eta = fast * stats.get("fast", 12.0) + fine * stats.get("fine", 25.0)
    return {"todo_fast": fast, "todo_fine": fine, "done": done, "seconds_fast": stats.get("fast"), "seconds_fine": stats.get("fine"),
            "eta_seconds": int(eta)}


def _stats(conn: sqlite3.Connection) -> dict:
    r = conn.execute("SELECT value FROM settings_kv WHERE key = ?", (STATS_KEY,)).fetchone()
    try:
        return json.loads(r["value"]) if r else {}
    except ValueError:
        return {}


def _save_stats(conn: sqlite3.Connection, which: str, seconds: float) -> None:
    s = _stats(conn)
    old = s.get(which)
    s[which] = round(seconds if old is None else old * 0.8 + seconds * 0.2, 2)  # 最近幾份的平均
    conn.execute("INSERT OR REPLACE INTO settings_kv (key, value) VALUES (?, ?)", (STATS_KEY, json.dumps(s)))


def _excerpt(text: str) -> str:
    text = re.sub(r"[ \t]+", " ", text or "").strip()
    if len(text) <= HEAD_CHARS + TAIL_CHARS:
        return text
    return text[:HEAD_CHARS] + "\n…（中間省略）…\n" + text[-TAIL_CHARS:]


def prompt_for(name: str, folder: str, text: str) -> str:
    return ("你是檔案整理助手，正在替使用者自己電腦上的文件做索引，方便以後用描述找到它。"
            "只根據檔名、資料夾與內容回答，不要猜文件裡沒有的事。用繁體中文。\n"
            f"檔名：{name}\n資料夾：{folder or '（最上層）'}\n內容：\n{_excerpt(text)}\n\n"
            "請回答 JSON：summary（一句話說明這是什麼、和誰或哪個活動有關，40 字以內）、"
            f"doc_type（從這些選一個：{'、'.join(DOC_TYPES)}）、topics（3 到 6 個主題詞）、people（提到的人名）、"
            "orgs（學校、公司、單位）、places（地點）、dates（文件裡提到的日期，照原文）、school_year（學年度，例如 108，沒有就空白）。")


def _clean_list(v, n: int = 8) -> list[str]:
    out = []
    for x in v if isinstance(v, list) else []:
        s = str(x).strip()[:40]
        if s and s not in out:
            out.append(s)
    return out[:n]


def normalize(raw: dict) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    doc_type = str(raw.get("doc_type") or "").strip()
    return {
        "summary": str(raw.get("summary") or "").strip()[:200],
        "doc_type": doc_type if doc_type in DOC_TYPES else "其他",
        "topics": _clean_list(raw.get("topics")),
        "people": _clean_list(raw.get("people")),
        "orgs": _clean_list(raw.get("orgs")),
        "places": _clean_list(raw.get("places")),
        "dates": _clean_list(raw.get("dates"), 6),
        "school_year": str(raw.get("school_year") or "").strip()[:10],
    }


def index_text(conn: sqlite3.Connection, file_id: int) -> str:
    """搜尋用的文字：本人改過的優先，再加上 AI 讀到的主題、人名、單位、地點、日期。"""
    u = conn.execute("SELECT summary, doc_type, data FROM doc_understanding WHERE file_id = ?", (file_id,)).fetchone()
    m = conn.execute("SELECT summary, doc_type FROM doc_user WHERE file_id = ?", (file_id,)).fetchone()
    data = json.loads(u["data"]) if u and u["data"] else {}
    summary = (m["summary"] if m and m["summary"] else None) or (u["summary"] if u else "")
    doc_type = (m["doc_type"] if m and m["doc_type"] else None) or (u["doc_type"] if u else "")
    parts = [summary, doc_type, " ".join(data.get("topics", [])), " ".join(data.get("people", [])), " ".join(data.get("orgs", [])),
             " ".join(data.get("places", [])), " ".join(data.get("dates", []))]
    if data.get("school_year"):
        parts.append(f"{data['school_year']}學年 {data['school_year']}學年度")
    return " ".join(p for p in parts if p)


def _reindex(conn: sqlite3.Connection, file_id: int, old: str | None) -> None:
    if old:
        conn.execute("INSERT INTO understand_fts(understand_fts, rowid, tokens) VALUES ('delete', ?, ?)", (file_id, db.fts_tokens(old)))
    new = index_text(conn, file_id)
    if new:
        conn.execute("INSERT INTO understand_fts(rowid, tokens) VALUES (?, ?)", (file_id, db.fts_tokens(new)))


def save(conn: sqlite3.Connection, file_id: int, sig: str, which: str, model: str, result: dict, seconds: float) -> None:
    old = index_text(conn, file_id) if conn.execute("SELECT 1 FROM doc_understanding WHERE file_id = ? UNION "
                                                     "SELECT 1 FROM doc_user WHERE file_id = ?", (file_id, file_id)).fetchone() else None
    data = {k: result[k] for k in ("topics", "people", "orgs", "places", "dates", "school_year")}
    conn.execute("INSERT OR REPLACE INTO doc_understanding (file_id, sig, pass, model, summary, doc_type, data, seconds, created_at) "
                 "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                 (file_id, sig, 1 if which == "fast" else 2, model, result["summary"], result["doc_type"],
                  json.dumps(data, ensure_ascii=False), round(seconds, 1), db.now_iso()))
    _reindex(conn, file_id, old)


def set_user(conn: sqlite3.Connection, file_id: int, summary: str | None, doc_type: str | None) -> dict:
    """本人修正摘要或種類（空白＝回到 AI 的）。另外存，重讀也不會蓋掉。"""
    if doc_type and doc_type not in DOC_TYPES:
        raise ValueError("沒有這種文件種類")
    old = index_text(conn, file_id)
    summary = (summary or "").strip()[:300] or None
    doc_type = doc_type or None
    if summary is None and doc_type is None:
        conn.execute("DELETE FROM doc_user WHERE file_id = ?", (file_id,))
    else:
        conn.execute("INSERT OR REPLACE INTO doc_user (file_id, summary, doc_type, updated_at) VALUES (?, ?, ?, ?)",
                     (file_id, summary, doc_type, db.now_iso()))
    _reindex(conn, file_id, old)
    conn.commit()
    return get(conn, file_id)


def get(conn: sqlite3.Connection, file_id: int) -> dict | None:
    """資訊欄用：AI 讀到的、本人改過的（本人的優先）。檔案改過、還沒重讀的不算。"""
    u = conn.execute(f"SELECT u.* FROM doc_understanding u JOIN files f ON f.id = u.file_id WHERE u.file_id = ? AND u.sig = {_sig_sql()}",
                     (file_id,)).fetchone()
    m = conn.execute("SELECT summary, doc_type FROM doc_user WHERE file_id = ?", (file_id,)).fetchone()
    if u is None and m is None:
        return None
    data = json.loads(u["data"]) if u and u["data"] else {}
    return {
        "summary": (m["summary"] if m and m["summary"] else None) or (u["summary"] if u else ""),
        "doc_type": (m["doc_type"] if m and m["doc_type"] else None) or (u["doc_type"] if u else None),
        "ai_summary": u["summary"] if u else None, "ai_doc_type": u["doc_type"] if u else None,
        "edited": bool(m), "model": u["model"] if u else None, "pass": u["pass"] if u else None, **data,
    }


def doc_type_ids_sql() -> str:
    """篩選「文件種類」用：哪些檔案是這個種類（本人改過的優先）。參數：種類、種類。"""
    return ("SELECT u.file_id FROM doc_understanding u LEFT JOIN doc_user x ON x.file_id = u.file_id "
            "WHERE COALESCE(x.doc_type, u.doc_type) = ? UNION SELECT file_id FROM doc_user WHERE doc_type = ?")


def match_ids(conn: sqlite3.Connection, fts: str, limit: int) -> list[int]:
    return [r[0] for r in conn.execute("SELECT rowid FROM understand_fts WHERE understand_fts MATCH ? ORDER BY rank LIMIT ?", (fts, limit))]


# ---- 背景工作 ----

@dataclass
class Result:
    read: int = 0
    fine: int = 0
    failed: int = 0
    stopped: bool = False
    window_closed: bool = False
    errors: list[str] = field(default_factory=list)


def run(conn: sqlite3.Connection, client, models: dict, stop: threading.Event | None = None, progress=None,
        allowed=None) -> Result:
    """先第一輪（快的模型、還沒讀過或改過的），再第二輪（精的模型、最近幾年的）。新的文件先讀。
    allowed()：每份讀之前問一次還在不在 AI 時段（手動開始時不問）；不在了就停，下次接著讀。"""
    from .textindex import body

    res = Result()
    rounds = [("fast", models.get("fast"))] + ([("fine", models["fine"])] if models.get("fine") else [])

    def rows_for(which: str):
        return conn.execute(f"SELECT f.id, f.name, f.size || '|' || f.mtime AS sig, "
                            f"(SELECT path FROM folders WHERE id = f.folder_id) AS folder "
                            f"{_todo_sql(which, models.get('fine'))} ORDER BY f.mtime DESC").fetchall()

    # 第二輪要等第一輪讀完才知道有哪些（剛讀完的也要精讀）：先估計總數，輪到時再查一次
    since = time.time() - FINE_YEARS * 365 * 86400
    first = rows_for("fast") if models.get("fast") else []
    total = len(first) + (conn.execute(f"SELECT COUNT(*) {_todo_sql('fine', models.get('fine'))}").fetchone()[0]
                          + sum(1 for r in first if _mtime(conn, r["id"]) >= since) if models.get("fine") else 0)
    done = 0
    halted = False
    for which, model in rounds:
        if not model or halted:
            continue
        for r in (first if which == "fast" else rows_for("fine")):
            if stop is not None and stop.is_set():
                res.stopped = halted = True
                break
            if allowed is not None and not allowed():
                res.window_closed = halted = True
                break
            if progress:
                progress(done, max(total, done + 1), ("精讀：" if which == "fine" else "") + r["name"])
            done += 1
            text = body(conn, r["id"])
            if len(text) < MIN_CHARS:
                continue
            t0 = time.monotonic()
            try:
                raw = client.chat_json(model, prompt_for(r["name"], r["folder"], text), RESULT_SCHEMA, timeout=300, num_predict=700)
                result = normalize(raw)
                if not result["summary"]:
                    raise ValueError("模型沒有回答")
            except Exception as exc:  # noqa: BLE001  一份讀不了，其他照樣讀
                from .analyzer import OllamaUnavailable

                if isinstance(exc, OllamaUnavailable):
                    raise
                res.failed += 1
                if len(res.errors) < 3:
                    res.errors.append(f"{r['name']}：{exc}"[:200])
                continue
            seconds = time.monotonic() - t0
            save(conn, r["id"], r["sig"], which, model, result, seconds)
            _save_stats(conn, which, seconds)
            conn.commit()  # 每份讀完就存好
            if which == "fine":
                res.fine += 1
            else:
                res.read += 1
    if progress:
        progress(done, max(total, done), "")
    return res


def _mtime(conn: sqlite3.Connection, file_id: int) -> float:
    r = conn.execute("SELECT mtime FROM files WHERE id = ?", (file_id,)).fetchone()
    return r[0] or 0 if r else 0


def describe(r: Result) -> str:
    parts = []
    if r.read:
        parts.append(f"讀懂 {r.read:,} 份文件")
    if r.fine:
        parts.append(f"精讀 {r.fine:,} 份")
    if r.failed:
        parts.append(f"{r.failed:,} 份讀不了")
    if not parts:
        parts.append("沒有新的文件要讀")
    text = "，".join(parts)
    if r.window_closed:
        text += "。AI 時段結束了，下次會接著讀"
    elif r.stopped:
        text = "已停止。" + text
    return text


def maybe_start(cfg, runner) -> bool:
    """AI 時段裡自動開始（設定開著、模型準備好、有要讀的、沒有在讀）。由背景每幾分鐘問一次。"""
    if not getattr(cfg, "auto_understand", 1):
        return False
    from .schedule import analysis_allowed

    ok, _ = analysis_allowed(cfg)
    if not ok:
        return False
    snap = runner.snapshot()
    if any(j["kind"] == "understand" for j in [*snap.get("active", []), *snap.get("queued", [])]):
        return False
    try:
        models = pick_models(runner.client_factory().list_models())
    except Exception:  # noqa: BLE001  Ollama 沒開：下次再看
        return False
    if not models["fast"]:
        return False
    conn = db.connect(cfg.db_path)
    try:
        p = plan(conn, models)
    finally:
        conn.close()
    if not (p["todo_fast"] or p["todo_fine"]):
        return False
    runner.submit("understand", auto=True)
    return True
