"""檢查新的 AI 模型（每週一次，設定裡可以關；也可以按「立即檢查」）。

做兩件事，都只「下載公開的資料」，不送出任何檔名、路徑、照片或分析結果：
1. 推薦清單：下載 GitHub 上的 lumilib/data/models.json（實測過、寫好說明的清單）。
   比 App 附的新才用；格式不對就不用，繼續用原本的。
2. 新推出的模型：看 Ollama 網站上最新的視覺模型，列出推薦清單裡還沒有的，
   再向 Ollama 的模型庫查每個大小的實際下載容量（和 `ollama pull` 用同一個地方）。
   這些模型沒有實測過，只列出來讓本人用「實測比較」自己試，不會被自動選用或下載。

結果記在目錄資料庫（settings_kv）裡；推薦清單另外存一份在資料目錄，下次開 App 直接用。
"""
from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path

from . import models

FEED_URL = "https://raw.githubusercontent.com/lumitaketime/lumitakeframe/rememor/image-library/lumilib/data/models.json"
SEARCH_URL = "https://ollama.com/search?c=vision&o=newest"
MANIFEST_URL = "https://registry.ollama.ai/v2/library/{name}/manifests/{tag}"
MANIFEST_TYPES = "application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json"
STATE_KEY = "model_feed_state"
CACHE_NAME = "models-feed.json"
WEEK = timedelta(days=7)
RETRY = timedelta(days=1)
MAX_FAMILIES = 8
MAX_TAGS = 4
RAM_TIERS = (8, 16, 24, 32, 36, 48, 64, 96, 128, 192, 256, 512)
SKIP = re.compile(r"embed|nomic|bge|minilm|clip|rerank", re.I)


# ---- 連線（測試時換成假的） ----
def http_get(url: str, accept: str | None = None, limit: int = 3_000_000, timeout: float = 20) -> bytes:
    import urllib.request

    from .net import urlopen

    headers = {"User-Agent": "Rememor"}  # 不帶任何本人或這台電腦的資料
    if accept:
        headers["Accept"] = accept
    with urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as resp:
        data = resp.read(limit + 1)
    if len(data) > limit:
        raise ValueError("下載的資料太大")
    return data


# ---- 推薦清單 ----
def install(home: Path) -> None:
    """開 App 時：上次下載的推薦清單比 App 附的新，就用它"""
    path = Path(home) / CACHE_NAME
    try:
        models.use_feed(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        models.reset_feed()


def _check_feed(home: Path, fetch) -> dict:
    feed = json.loads(fetch(FEED_URL, limit=1_000_000).decode("utf-8"))
    clean = models.validate(feed)
    if models.use_feed(clean):
        path = Path(home) / CACHE_NAME
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(clean, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    return {"updated": clean["updated"], "used": models.catalog()["source"] == "online"}


# ---- Ollama 網站上新推出的視覺模型 ----
class _SearchParser(HTMLParser):
    """ollama.com/search 的每一個模型：名稱、說明、能力（vision、tools…）、大小（4b、27b…）、更新時間"""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.items: list[dict] = []
        self.links: list[str] = []
        self._item: dict | None = None
        self._depth = 0
        self._field: str | None = None
        self._field_depth = 0
        self._buf: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        href = a.get("href") or ""
        m = re.match(r"^/library/([a-z0-9][a-z0-9._-]*)$", href)
        if m:
            self.links.append(m.group(1))
        if "x-test-model" in a:
            self._item = {"name": "", "title": "", "description": "", "capabilities": [], "sizes": [], "updated": ""}
            self._depth = 0
        if self._item is None:
            return
        self._depth += 1
        if m and not self._item["name"]:
            self._item["name"] = m.group(1)
        for key, field in (("x-test-search-response-title", "title"), ("x-test-capability", "capabilities"),
                           ("x-test-size", "sizes"), ("x-test-updated", "updated")):
            if key in a:
                self._field, self._field_depth, self._buf = field, self._depth, []
        if tag == "p" and not self._item["description"] and self._field is None:
            self._field, self._field_depth, self._buf = "description", self._depth, []

    def handle_endtag(self, tag):
        if self._item is None:
            return
        if self._field and self._depth == self._field_depth:
            value = " ".join("".join(self._buf).split())
            if self._field in ("capabilities", "sizes"):
                if value:
                    self._item[self._field].append(value.lower())
            elif not self._item[self._field]:
                self._item[self._field] = value
            self._field = None
        self._depth -= 1
        if self._depth <= 0:
            if self._item["name"] or self._item["title"]:
                self._item["name"] = self._item["name"] or self._item["title"].strip().lower()
                self.items.append(self._item)
            self._item = None

    def handle_data(self, data):
        if self._field:
            self._buf.append(data)


def parse_search(html: str) -> list[dict]:
    """Ollama 搜尋頁 → [{name, title, description, capabilities, sizes, updated}]（照網站的順序：最新的在前）"""
    p = _SearchParser()
    p.feed(html)
    p.close()
    items, seen = [], set()
    for it in p.items:
        name = it["name"]
        if models.NAME_RE.match(name) and name not in seen:
            seen.add(name)
            it["sizes"] = [s for s in it["sizes"] if re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,30}", s)][:8]
            items.append(it)
    if not items:  # 網站改版、找不到每個模型的標記：至少還有模型名稱
        for name in p.links:
            if models.NAME_RE.match(name) and name not in seen:
                seen.add(name)
                items.append({"name": name, "title": name, "description": "", "capabilities": [], "sizes": [], "updated": ""})
    return items


def manifest_size(name: str, tag: str, fetch) -> float | None:
    """模型庫裡這個大小的實際下載容量（GB）；查不到回傳 None"""
    try:
        data = json.loads(fetch(MANIFEST_URL.format(name=name, tag=tag), accept=MANIFEST_TYPES, limit=200_000).decode("utf-8"))
        total = sum(int(layer.get("size") or 0) for layer in data.get("layers") or []) + int((data.get("config") or {}).get("size") or 0)
    except (OSError, ValueError, TypeError, AttributeError):
        return None
    return round(total / 1e9, 1) if total > 0 else None


def estimate_ram(size_gb: float) -> int:
    """還沒實測的模型：依下載大小粗估需要多少記憶體（模型本身＋工作空間＋其他程式）"""
    need = size_gb * 1.25 + 4
    return next((t for t in RAM_TIERS if t >= need), RAM_TIERS[-1])


def _family(name: str) -> str:
    return name.split(":", 1)[0]


def _discover(fetch, old: dict) -> list[dict]:
    known = {_family(m["name"]) for m in models.catalog()["models"]}
    found = parse_search(fetch(SEARCH_URL).decode("utf-8", "replace"))
    previous = {d["name"]: d for d in old.get("discovered") or []}
    now = _now()
    out = []
    for it in found:
        if len(out) >= MAX_FAMILIES:
            break
        if it["name"] in known or SKIP.search(it["name"]) or (it["capabilities"] and "vision" not in it["capabilities"]):
            continue
        tags = []
        for size in (it["sizes"] or ["latest"])[:MAX_TAGS]:
            gb = manifest_size(it["name"], size, fetch)
            if gb is not None:
                tags.append({"name": f"{it['name']}:{size}" if size != "latest" else it["name"], "size_gb": gb, "min_ram": estimate_ram(gb)})
        if not tags:
            continue
        before = previous.get(it["name"]) or {}
        out.append({"name": it["name"], "title": it["title"][:80] or it["name"], "description": it["description"][:400],
                    "capabilities": it["capabilities"][:6], "updated": it["updated"][:40], "tags": tags,
                    "first_seen": before.get("first_seen") or now})
    return out


def _live_sizes(fetch) -> dict:
    """推薦清單裡還沒實測的模型：查實際下載大小（網站上的數字常常不準）"""
    out = {}
    for m in models.catalog()["models"]:
        if not m["verified"]:
            name, _, tag = m["name"].partition(":")
            gb = manifest_size(name, tag or "latest", fetch)
            if gb is not None:
                out[m["name"]] = gb
    return out


# ---- 狀態 ----
def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def load_state(conn: sqlite3.Connection) -> dict:
    r = conn.execute("SELECT value FROM settings_kv WHERE key = ?", (STATE_KEY,)).fetchone()
    try:
        st = json.loads(r[0]) if r else {}
    except ValueError:
        st = {}
    return st if isinstance(st, dict) else {}


def save_state(conn: sqlite3.Connection, st: dict) -> None:
    conn.execute("INSERT OR REPLACE INTO settings_kv (key, value) VALUES (?, ?)", (STATE_KEY, json.dumps(st, ensure_ascii=False)))
    conn.commit()


def due(st: dict, now: datetime | None = None) -> bool:
    """該不該檢查：一週沒檢查了；上次失敗就隔一天再試"""
    now = now or datetime.now(timezone.utc)
    try:
        tried = datetime.fromisoformat(st["tried_at"])
    except (KeyError, ValueError, TypeError):
        return True
    if st.get("ok"):
        return now - tried >= WEEK
    return now - tried >= RETRY


def check(conn: sqlite3.Connection, home: Path, fetch=None) -> dict:
    """下載推薦清單、看 Ollama 網站上新推出的模型。任何一步失敗都不影響其他功能，結果記下來。"""
    fetch = fetch or http_get
    old = load_state(conn)
    st = {**old, "tried_at": _now()}
    errors, failed = [], []  # errors 是技術細節（記錄用）；failed 是哪一步沒成功，介面用它顯示白話說明
    try:
        st["feed"] = _check_feed(home, fetch)
    except Exception as exc:  # noqa: BLE001  網路斷了、GitHub 連不上：繼續用原本的清單
        errors.append(f"推薦清單：{_describe(exc)}")
        failed.append("feed")
    try:
        st["discovered"] = _discover(fetch, old)
        st["live_sizes"] = _live_sizes(fetch)
        if not old.get("baseline"):
            # 第一次看到 Ollama 網站的清單：現在列出來的都當作看過了，之後新出現的才提醒，不會一次跳一大堆
            st["baseline"] = True
            st["seen"] = sorted(set(st.get("seen") or []) | {d["name"] for d in st["discovered"]})
    except Exception as exc:  # noqa: BLE001  Ollama 網站改版或連不上：保留上次的結果
        errors.append(f"Ollama 網站：{_describe(exc)}")
        failed.append("ollama")
    st["ok"] = not errors
    st["errors"] = errors
    st["failed"] = failed
    if not errors:
        st["checked_at"] = st["tried_at"]
    if "known" not in st:
        # 推薦清單也一樣：App 附的清單裡本來就有的不提醒，之後網路上新加的才提醒
        st["known"] = [m["name"] for m in models.RECOMMENDED]
    save_state(conn, st)
    return st


def _describe(exc: Exception) -> str:
    from .net import describe_error

    text = describe_error(exc)
    return text[:200] if text else type(exc).__name__


def fresh(st: dict) -> list[dict]:
    """還沒看過的新模型：推薦清單新加的（實測過的優先），和 Ollama 網站上新出現的"""
    seen = set(st.get("seen") or [])
    known = set(st.get("known") or [])
    out = []
    if "known" in st:
        for m in models.catalog()["models"]:
            if m["kind"] == "vision" and m["name"] not in known and m["name"] not in seen:
                out.append({"name": m["name"], "title": m["family"] or m["name"], "curated": True, "verified": m["verified"]})
    for d in st.get("discovered") or []:
        if d["name"] not in seen:
            out.append({"name": d["name"], "title": d["title"], "curated": False, "verified": False})
    return out


def mark_seen(conn: sqlite3.Connection) -> None:
    st = load_state(conn)
    st["seen"] = sorted(set(st.get("seen") or []) | {d["name"] for d in st.get("discovered") or []}
                        | {m["name"] for m in models.catalog()["models"]})
    st.setdefault("known", [m["name"] for m in models.catalog()["models"]])
    save_state(conn, st)


def public(st: dict, ram_gb: int, installed_names: list[str], auto: bool) -> dict:
    """給設定頁：推薦清單的版本、上次檢查、新推出的模型（標上這台電腦適不適合、有沒有下載）"""
    cat = models.catalog()
    new = {f["name"] for f in fresh(st)}
    discovered = []
    for d in st.get("discovered") or []:
        tags = [{**t, "fit": models.fit(t, ram_gb), "installed": any(models.same_model(t["name"], n) for n in installed_names)}
                for t in d.get("tags") or []]
        discovered.append({**d, "tags": tags, "fresh": d["name"] in new})
    return {
        "auto": auto,
        "updated": cat["updated"],
        "source": cat["source"],
        "checked_at": st.get("checked_at"),
        "tried_at": st.get("tried_at"),
        "ok": st.get("ok"),
        "errors": st.get("errors") or [],
        "failed": st.get("failed") or [],
        "discovered": discovered,
        "fresh": sorted(new),
    }


def reminder(conn: sqlite3.Connection) -> dict | None:
    """主動提醒（總覽、待辦）：有還沒看過的新模型時提醒一次"""
    items = fresh(load_state(conn))
    if not items:
        return None
    names = "、".join(i["title"] for i in items[:3])
    more = f" 等 {len(items)} 個" if len(items) > 3 else ""
    return {"key": "models:" + ",".join(sorted(i["name"] for i in items))[:180], "kind": "models", "level": "info", "icon": "sparkles",
            "text": f"有新的 AI 模型可以試：{names}{more}。可以先用你自己的照片實測比較，再決定要不要換。",
            "href": "/settings/ai"}


def wait_seconds(st: dict) -> float:
    """距離下次該檢查還有幾秒（給計時器用）"""
    try:
        tried = datetime.fromisoformat(st["tried_at"])
    except (KeyError, ValueError, TypeError):
        return 0
    left = (tried + (WEEK if st.get("ok") else RETRY)) - datetime.now(timezone.utc)
    return max(0.0, left.total_seconds())

