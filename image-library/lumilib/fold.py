"""搜尋時把「寫法不同、意思一樣」的字當成同一個：
- 繁體、簡體互相搜得到（「術科」也找得到「术科」；對照表來自 OpenCC，見 data/ts_chars.txt）
- 檔名是網址編碼的（例如下載來的「%E5%BA%8F.pdf」）：解開成中文再比對
只在搜尋用，不會改檔名、不會動硬碟上的任何東西。
"""
from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path
from urllib.parse import unquote

_PCT = re.compile(r"%[0-9A-Fa-f]{2}")


@lru_cache(maxsize=1)
def _table() -> dict:
    pairs = {}
    path = Path(__file__).parent / "data" / "ts_chars.txt"
    try:
        for line in path.read_text(encoding="utf-8").splitlines():
            if len(line) == 2 and not line.startswith("#"):
                pairs[ord(line[0])] = line[1]
    except OSError:
        pass
    return pairs


def chars(text: str) -> str:
    """繁體字換成簡體字（只用來比對）。"""
    return text.translate(_table()) if text else (text or "")


def decode(text: str) -> str:
    """網址編碼的檔名解開（解不開就原樣）。"""
    if not text or not _PCT.search(text):
        return text or ""
    try:
        return unquote(text, errors="strict")
    except UnicodeDecodeError:
        return text


def name(text: str | None) -> str:
    """檔名、路徑比對用的寫法：解開網址編碼、繁簡一致、小寫。原本的寫法也接在後面，兩種都比對得到。"""
    if not text:
        return ""
    plain = chars(text.lower())
    decoded = decode(text)
    return plain if decoded == text else chars(decoded.lower()) + "\n" + plain


def alt(text: str | None) -> str | None:
    """存在目錄裡的搜尋用寫法：和原本的小寫不同時才回傳（大部分英文檔名不用另外存）。"""
    if not text:
        return None
    folded = name(text)
    return None if folded == text.lower() else folded
