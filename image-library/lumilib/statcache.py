"""整個目錄的統計（總覽的每年檔案、本週新增、重複檔案的數量、每顆硬碟各類型）：算一次存起來，目錄有變動才重算。

一百萬個檔案時，這些統計每次要把整張表讀一遍（每項 1–2 秒）；存起來之後，打開總覽與「空間與重複」不用再等（核心原則四）。

- 目錄版本（catalog_rev）：檔案新增、刪除，或大小、日期、狀態、指紋等改變時，資料庫自己加一（db.STATS_SCHEMA 的觸發器），
  不會因為哪段程式忘了通知而用到過期的數字。重新掃描時沒變的檔案不會動到版本。
- 版本一樣：直接用存好的。版本變了：先給上次存的（畫面不用等），同時在背景重算；從來沒算過：當場算。
- 跟時間有關的（「本週」）：存超過一小時也重算。
- 背景工作（掃描、比對內容…）做完時，順便把變舊的統計算好（warm），下次打開就是新的。
- 只存數字與檔名（在目錄資料庫裡），不碰硬碟（核心原則七）。
"""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable

from . import db

_COMPUTE: dict[str, tuple[Callable[[sqlite3.Connection], object], float | None]] = {}
_busy: set[str] = set()
_lock = threading.Lock()
TOP_GROUPS = 1000  # 重複檔案：存最多的前 1000 組（再往後翻才當場查）


def stat(key: str, max_age: float | None = None):
    """登記一項統計。max_age：秒；跟時間有關的統計存太久也要重算。"""

    def wrap(fn):
        _COMPUTE[key] = (fn, max_age)
        return fn

    return wrap


def rev(conn: sqlite3.Connection) -> int:
    row = conn.execute("SELECT n FROM catalog_rev WHERE id = 1").fetchone()
    return row[0] if row else 0


def _store(conn: sqlite3.Connection, key: str, version: int, value) -> None:
    try:
        conn.execute("INSERT OR REPLACE INTO stat_cache (key, rev, computed_at, value) VALUES (?, ?, ?, ?)",
                     (key, version, time.time(), json.dumps(value, ensure_ascii=False)))
        conn.commit()
    except sqlite3.OperationalError:  # 資料庫正忙（例如掃描中）：這次不存，下次再算
        conn.rollback()


def _fresh(row, version: int, max_age: float | None) -> bool:
    return row is not None and row["rev"] == version and (max_age is None or time.time() - row["computed_at"] < max_age)


def get(conn: sqlite3.Connection, key: str, db_path: str | Path | None = None):
    """取一項統計。有 db_path 時，變舊的先回傳上次的、在背景重算；沒有 db_path 就當場重算（測試與背景工作用）。"""
    compute, max_age = _COMPUTE[key]
    version = rev(conn)
    row = conn.execute("SELECT rev, computed_at, value FROM stat_cache WHERE key = ?", (key,)).fetchone()
    if _fresh(row, version, max_age):
        return json.loads(row["value"])
    if row is not None and db_path is not None:
        refresh_later(db_path, [key])
        return json.loads(row["value"])
    value = compute(conn)
    _store(conn, key, version, value)
    return value


def refresh(conn: sqlite3.Connection, keys: list[str] | None = None) -> list[str]:
    """把變舊的統計重算好。回傳重算了哪些。"""
    done = []
    for key in keys or list(_COMPUTE):
        compute, max_age = _COMPUTE[key]
        version = rev(conn)
        row = conn.execute("SELECT rev, computed_at, value FROM stat_cache WHERE key = ?", (key,)).fetchone()
        if _fresh(row, version, max_age):
            continue
        _store(conn, key, version, compute(conn))
        done.append(key)
    return done


def refresh_later(db_path: str | Path, keys: list[str] | None = None) -> None:
    """在背景重算（同一項同時只算一次）。"""
    with _lock:
        todo = [k for k in (keys or list(_COMPUTE)) if k not in _busy]
        _busy.update(todo)
    if not todo:
        return

    def run():
        try:
            conn = db.connect(db_path)
            try:
                refresh(conn, todo)
            finally:
                conn.close()
        except Exception:  # noqa: BLE001  統計算不出來不影響其他功能，下次再算
            pass
        finally:
            with _lock:
                _busy.difference_update(todo)

    threading.Thread(target=run, name="statcache", daemon=True).start()


def warm(db_path: str | Path) -> None:
    """背景工作做完時呼叫：把變舊的統計先算好。"""
    refresh_later(db_path)


# ---- 各項統計 ----------------------------------------------------------------------------------

def week_since(days: int = 7) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")


@stat("years")
def _years(conn: sqlite3.Connection) -> list[dict]:
    """每年的檔案數與大小（依修改日期）。"""
    rows = [dict(r) for r in conn.execute(
        "SELECT CAST(strftime('%Y', mtime, 'unixepoch', 'localtime') AS INTEGER) AS year, COUNT(*) AS files, COALESCE(SUM(size), 0) AS bytes "
        "FROM files WHERE status = 'ok' AND mtime > 0 GROUP BY year ORDER BY year")]
    return [y for y in rows if y["year"] and 1980 <= y["year"] <= 2100]


@stat("week", max_age=3600)
def _week(conn: sqlite3.Connection) -> dict:
    """最近 7 天新加入目錄的檔案（依類型）、算好完整指紋的檔案數。"""
    since = week_since()
    kinds = [dict(r) for r in conn.execute(
        "SELECT kind, COUNT(*) AS n, COALESCE(SUM(size), 0) AS b FROM files WHERE status = 'ok' AND first_seen >= ? GROUP BY kind", (since,))]
    hashed = conn.execute("SELECT COUNT(*) FROM files WHERE hashed_at >= ?", (since,)).fetchone()[0]
    return {"since": since, "kinds": kinds, "hashed": hashed}


@stat("root_kinds")
def _root_kinds(conn: sqlite3.Connection) -> list[list]:
    """每顆硬碟（資料夾來源）各類型的檔案數與大小：[[root_id, kind, 檔案數, 位元組], ...]"""
    return [[r[0], r[1], r[2], r[3]] for r in conn.execute(
        "SELECT root_id, kind, COUNT(*), COALESCE(SUM(size), 0) FROM files INDEXED BY idx_files_root_kind "
        "WHERE status = 'ok' GROUP BY root_id, kind")]


def _dupe_groups(conn: sqlite3.Connection, pending: bool) -> dict:
    if pending:
        where, key = "status = 'ok' AND content_hash IS NULL AND size > 0", "size, name"
        head = "SELECT size, name, COUNT(*) AS n"
    else:
        where, key = "status = 'ok' AND content_hash IS NOT NULL", "content_hash, size"
        head = "SELECT content_hash, size, MIN(name) AS name, COUNT(*) AS n"
    groups = [list(r) for r in conn.execute(
        f"{head} FROM files WHERE {where} GROUP BY {key} HAVING n > 1 ORDER BY (n - 1) * size DESC, name")]
    size_at = 0 if pending else 1
    return {"total": len(groups), "releasable": sum((g[-1] - 1) * g[size_at] for g in groups), "groups": groups[:TOP_GROUPS]}


@stat("dupes_pending")
def _dupes_pending(conn: sqlite3.Connection) -> dict:
    """檔名與大小相同、還沒比對內容的組（待確認）：總數、可以省下的空間、最大的前 1000 組 [size, name, n]。"""
    return _dupe_groups(conn, True)


@stat("dupes_confirmed")
def _dupes_confirmed(conn: sqlite3.Connection) -> dict:
    """完整指紋相同的組（已確認）：總數、可以省下的空間、最大的前 1000 組 [hash, size, name, n]。"""
    return _dupe_groups(conn, False)


@stat("compare_plan")
def _compare_plan(conn: sqlite3.Connection) -> dict:
    """還要讀多少資料才能確認重複（每顆硬碟、1 GB 以上或以下）；硬碟有沒有接上由呼叫的地方當場判斷。"""
    from .dupes import BIG_FILE, _CANDIDATE_SIZES

    rows = [[r[0], r[1], r[2], r[3]] for r in conn.execute(
        f"SELECT root_id, size > {BIG_FILE} AS big, COUNT(*) AS n, SUM(size) AS b FROM files "
        f"WHERE status = 'ok' AND content_hash IS NULL AND size > 0 AND size IN ({_CANDIDATE_SIZES}) GROUP BY root_id, big")]
    done = conn.execute("SELECT COUNT(*) FROM files WHERE status = 'ok' AND content_hash IS NOT NULL").fetchone()[0]
    return {"rows": rows, "done": done}
