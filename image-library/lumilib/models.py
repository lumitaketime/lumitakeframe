"""推薦模型清單，依這台電腦的記憶體標示「適合」程度。

清單放在 lumilib/data/models.json（隨 App 附一份）；同一個檔案也放在 GitHub 上，
App 每週下載一次（modelfeed.py，設定裡可以關），新模型實測過、寫好說明後，不用更新 App 就會出現。
size_gb：Ollama 下載大小的約略值（實際以下載時顯示為準）。
min_ram：建議的電腦記憶體（GB）；低於這個值也能跑，但會很慢或擠掉其他程式。
quality／speed：1–6，用來排序與挑選推薦。
verified：Re'memor 實測過；還沒實測的（false）只列出來讓本人試，不會被自動選用。
任何 Ollama 上支援圖片輸入的模型都可以在設定中直接輸入名稱使用。
"""

from __future__ import annotations

import json
import os
import platform
import re
import subprocess
import sys
import threading
from pathlib import Path

BUNDLED = Path(__file__).parent / "data" / "models.json"
KINDS = ("vision", "embed")
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,60}(:[a-z0-9][a-z0-9._-]{0,60})?$")


def validate(feed) -> dict:
    """檢查推薦清單的格式（網路上下載的也一樣檢查）；不對就丟出 ValueError，繼續用原本的清單。"""
    if not isinstance(feed, dict) or feed.get("format") != 1:
        raise ValueError("推薦清單格式不對")
    updated = str(feed.get("updated") or "")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", updated):
        raise ValueError("推薦清單沒有更新日期")
    raw = feed.get("models")
    if not isinstance(raw, list) or not 1 <= len(raw) <= 200:
        raise ValueError("推薦清單是空的")

    def text(v, limit=800) -> str:
        return str(v or "")[:limit]

    def num(v, lo, hi) -> float:
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
            raise ValueError("推薦清單的數字不合理")
        return v

    models, seen = [], set()
    for m in raw:
        if not isinstance(m, dict):
            raise ValueError("推薦清單格式不對")
        name = str(m.get("name") or "")
        if not NAME_RE.match(name) or name in seen or m.get("kind") not in KINDS:
            raise ValueError(f"推薦清單裡的模型名稱不對：{name[:80]}")
        seen.add(name)
        models.append({
            "name": name, "kind": m["kind"], "family": text(m.get("family"), 60), "size_gb": num(m.get("size_gb"), 0.05, 2000),
            "min_ram": int(num(m.get("min_ram"), 1, 4096)), "quality": int(num(m.get("quality"), 1, 10)),
            "speed": int(num(m.get("speed"), 1, 10)), "speed_text": text(m.get("speed_text"), 20),
            "note": text(m.get("note")), "note_en": text(m.get("note_en")), "verified": m.get("verified", True) is not False,
            "added": text(m.get("added"), 10),
        })
    if not any(m["kind"] == "vision" and m["verified"] for m in models) or not any(m["kind"] == "embed" for m in models):
        raise ValueError("推薦清單少了視覺或向量模型")
    def names(key: str) -> list[str]:
        return [str(n) for n in (feed.get(key) or []) if str(n) in seen][:10]

    # assistant_ladder：助理（由大到小）；doc_fast／doc_fine：AI 讀文件的第一輪（快）與第二輪（中文最好），依偏好排序
    return {"format": 1, "updated": updated, "models": models, "assistant_ladder": names("assistant_ladder"),
            "doc_fast": names("doc_fast"), "doc_fine": names("doc_fine")}


def _read_raw(path: Path = BUNDLED) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _read(path: Path) -> dict:
    return validate(_read_raw(path))


_bundled = _read(BUNDLED)
_active = {**_bundled, "source": "bundled"}
_lock = threading.Lock()

# 隨 App 附的清單（測試與舊程式用；畫面與推薦一律用 catalog()）
RECOMMENDED = _bundled["models"]
ASSISTANT_LADDER = tuple(_bundled["assistant_ladder"])


def _ladder(key: str) -> list[str]:
    """推薦清單裡的排序；網路上的清單比較舊、還沒有這一項時，用 App 附的。"""
    return catalog().get(key) or _bundled.get(key) or []


def catalog() -> dict:
    """目前用的推薦清單：{"updated", "source": "bundled"|"online", "models", "assistant_ladder"}"""
    return _active


def use_feed(feed: dict, source: str = "online") -> bool:
    """換成網路上比較新的清單（沒有比 App 附的新就不換，App 更新後以 App 附的為準）。回傳有沒有換。"""
    global _active
    clean = validate(feed)
    with _lock:
        if clean["updated"] <= _bundled["updated"]:
            if _active["source"] != "bundled":
                _active = {**_bundled, "source": "bundled"}
            return False
        _active = {**clean, "source": source}
    return True


def reset_feed() -> None:
    global _active
    with _lock:
        _active = {**_bundled, "source": "bundled"}


def same_model(a: str, b: str) -> bool:
    def norm(x: str) -> str:
        return x if ":" in x else f"{x}:latest"

    return bool(a and b) and norm(a) == norm(b)


# ---- 這台電腦 ------------------------------------------------------------------------------

_machine: dict | None = None


def _sysctl(name: str) -> str:
    try:
        return subprocess.run(["sysctl", "-n", name], capture_output=True, text=True, timeout=3).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def machine_info() -> dict:
    """{"ram_gb", "chip", "apple_silicon"}"""
    global _machine
    if _machine is not None:
        return _machine
    ram = 0
    chip = ""
    if sys.platform == "darwin":
        try:
            ram = int(_sysctl("hw.memsize") or 0)
        except ValueError:
            ram = 0
        chip = _sysctl("machdep.cpu.brand_string")
    if not ram:
        try:
            ram = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
        except (ValueError, OSError, AttributeError):
            ram = 0
    chip = chip or platform.processor() or platform.machine()
    _machine = {
        "ram_gb": round(ram / (1024 ** 3)) if ram else 0,
        "chip": chip,
        "apple_silicon": sys.platform == "darwin" and platform.machine() == "arm64",
    }
    return _machine


def fit(model: dict, ram_gb: int) -> str:
    """"good"＝適合、"tight"＝可以跑但吃緊、"too_big"＝不建議。"""
    if not ram_gb:
        return "good"
    if ram_gb >= model["min_ram"]:
        return "good"
    if ram_gb >= model["size_gb"] + 4:
        return "tight"
    return "too_big"


def recommend(ram_gb: int) -> dict:
    """依記憶體挑「品質優先」與「速度優先」的視覺模型、以及向量模型（只從實測過的挑）。"""
    models = [m for m in catalog()["models"] if m["verified"]]

    def pick(kind: str, key) -> str | None:
        cands = [m for m in models if m["kind"] == kind and fit(m, ram_gb) == "good"]
        if not cands:
            cands = [min((m for m in models if m["kind"] == kind), key=lambda m: m["size_gb"])]
        return max(cands, key=key)["name"]

    return {
        "best": pick("vision", lambda m: (m["quality"], m["speed"], -m["size_gb"])),
        "fast": pick("vision", lambda m: (m["speed"], m["quality"], -m["size_gb"])),
        "embed": pick("embed", lambda m: (m["quality"], -m["size_gb"])),
    }


def annotated(ram_gb: int, installed_names: list[str], live_sizes: dict | None = None) -> list[dict]:
    """推薦清單加上這台電腦的適合程度、有沒有下載。live_sizes＝每週檢查時從 Ollama 查到的實際下載大小（還沒實測的模型）。"""
    picks = recommend(ram_gb)
    out = []
    for m in catalog()["models"]:
        badge = ""
        if m["name"] == picks["best"]:
            badge = "最適合這台電腦"
        elif m["name"] == picks["fast"]:
            badge = "速度優先"
        elif m["name"] == picks["embed"]:
            badge = "推薦"
        elif not m["verified"]:
            badge = "新推出・尚未實測"
        size = (live_sizes or {}).get(m["name"]) or m["size_gb"]
        row = {**m, "size_gb": size}
        out.append({
            **row, "fit": fit(row, ram_gb), "badge": badge,
            "installed": any(same_model(m["name"], n) for n in installed_names),
        })
    return out


# ---- 檔案管理助理用的模型（依這台電腦的記憶體挑） ----
# 由大到小（清單裡的 assistant_ladder）：記憶體夠就用比較聰明的。助理一次只回答一個問題，品質比速度重要，
# 模型名稱一律來自推薦清單（models.json），程式裡不寫死；新模型實測過後改清單就會被選用。還沒實測的模型不會被自動選用。
UNKNOWN_RAM = 16  # 不知道這台電腦的記憶體時，當作 16 GB 來挑


def recommend_assistant(ram_gb: int) -> str:
    """這台電腦最適合的助理模型：清單 assistant_ladder 由大到小，第一個記憶體夠的。"""
    ram_gb = ram_gb or UNKNOWN_RAM
    by_name = {m["name"]: m for m in catalog()["models"] if m["verified"]}
    ladder = [n for n in _ladder("assistant_ladder") if n in by_name]
    for name in ladder:
        if fit(by_name[name], ram_gb) == "good":
            return name
    if ladder:
        return ladder[-1]
    return min((m for m in by_name.values() if m["kind"] == "vision"), key=lambda m: m["size_gb"])["name"]


def assistant_model(cfg) -> str:
    """助理現在用的模型：本人選過的，或依這台電腦挑的。"""
    return cfg.assistant_model or recommend_assistant(machine_info()["ram_gb"])


# ---- 照片分析與讀文件用的模型（本人沒有指定時自動挑） ----
_seen_installed: list[str] | None = None  # 最近一次從 Ollama 看到的已下載模型


def note_installed(names: list[str]) -> None:
    """記下 Ollama 已下載的模型（每次查詢 Ollama 時更新），自動挑模型時用。"""
    global _seen_installed
    _seen_installed = list(names)


def _usable(installed: list[str], ram_gb: int, kind: str = "vision") -> list[dict]:
    """已下載、實測過、這台電腦跑得動的模型。"""
    return [m for m in catalog()["models"]
            if m["kind"] == kind and m["verified"] and fit(m, ram_gb) != "too_big"
            and any(same_model(m["name"], n) for n in installed)]


def auto_vision(installed: list[str], ram_gb: int) -> str:
    """本人沒選過照片分析模型時：已下載、適合這台電腦的視覺模型裡品質最好的；一個都還沒下載時，是建議下載的那一個。"""
    have = _usable(installed, ram_gb)
    if have:
        good = [m for m in have if fit(m, ram_gb) == "good"] or have
        return max(good, key=lambda m: (m["quality"], m["speed"], -m["size_gb"]))["name"]
    # 已下載的都偏大（這台電腦跑起來會慢）：還是先用最小的那個，不要叫本人再下載一個
    big = [m for m in catalog()["models"] if m["kind"] == "vision" and m["verified"] and any(same_model(m["name"], n) for n in installed)]
    if big:
        return min(big, key=lambda m: m["size_gb"])["name"]
    return recommend(ram_gb or UNKNOWN_RAM)["best"]


def vision_model(cfg, installed: list[str] | None = None) -> str:
    """照片分析、搜尋翻譯用的視覺模型：本人在設定裡選的；沒選（空白＝自動）就依這台電腦與已下載的模型挑。
    installed：Ollama 已下載的模型名稱；沒給時用最近一次看到的。"""
    if cfg.vision_model:
        return cfg.vision_model
    if installed is not None:
        note_installed(installed)
    return auto_vision(_seen_installed or [], machine_info()["ram_gb"])


def search_model(cfg, installed: list[str] | None = None) -> str:
    """搜尋詞翻譯與描述翻譯用的模型：本人指定的純文字模型，否則和照片分析一樣。"""
    return cfg.text_model.strip() or vision_model(cfg, installed)


def doc_models(installed: list[str], ram_gb: int | None = None) -> dict:
    """AI 讀文件：第一輪（快）與第二輪（中文最好，重讀最近幾年的）。
    依清單 doc_fast／doc_fine 的順序，從已下載、跑得動的模型裡挑；清單裡的都沒有時，挑最快與品質最好的。"""
    ram_gb = machine_info()["ram_gb"] if ram_gb is None else ram_gb
    usable = {m["name"]: m for m in _usable(installed, ram_gb)}
    fast = next((n for n in _ladder("doc_fast") if n in usable), None)
    fine = next((n for n in _ladder("doc_fine") if n in usable), None)
    if fast is None and usable:
        fast = max(usable.values(), key=lambda m: (m["speed"], m["quality"], -m["size_gb"]))["name"]
    if fine is None and fast is not None:
        best = max(usable.values(), key=lambda m: (m["quality"], m["speed"]))
        fine = best["name"] if best["quality"] > usable[fast]["quality"] else None
    if fast is None:
        fast = fine
    return {"fast": fast, "fine": fine if fine and fine != fast else None}


def doc_suggest(ram_gb: int | None = None) -> dict:
    """還沒有可以讀文件的模型時，建議下載哪個（依這台電腦的記憶體）。"""
    ram_gb = (machine_info()["ram_gb"] if ram_gb is None else ram_gb) or UNKNOWN_RAM
    ok = {m["name"] for m in catalog()["models"] if m["kind"] == "vision" and m["verified"] and fit(m, ram_gb) == "good"}
    fast = next((n for n in _ladder("doc_fast") if n in ok), None) or recommend(ram_gb)["fast"]
    fine = next((n for n in _ladder("doc_fine") if n in ok), None)
    return {"fast": fast, "fine": fine}
