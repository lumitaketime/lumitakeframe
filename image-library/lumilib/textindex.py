"""文件文字與全文索引：讀出 PDF、Word、PowerPoint、Excel、電子書、純文字裡的文字，放進全文索引。

安全原則（核心原則第 7 條）：只讀取檔案，讀出來的文字存在 Re'memor 的資料庫，不在硬碟上建立任何東西。
做成背景工作：分批寫入，可以隨時停止或拔掉硬碟，下次從還沒讀的繼續（由使用者按下才開始）。

存法：每個檔案最多存 1,000,000 個字（壓縮後存放），用來顯示命中的段落；
索引用 FTS5（中日韓文字拆成單字與兩字一組，和照片搜尋相同的斷詞）。索引表不另存原文，省空間。
"""

from __future__ import annotations

import html
import io
import re
import sqlite3
import subprocess
import sys
import time
import zipfile
import zlib
from dataclasses import dataclass, field
from pathlib import Path

from . import archives, db, music

MAX_CHARS = 1_000_000  # 每個檔案最多存這麼多字
MAX_FILE = 300_000_000  # 超過 300 MB 的文件不讀（多半是掃描檔，之後交給 OCR）
MAX_TEXT_FILE = 20_000_000  # 純文字檔最多讀 20 MB
MAX_ZIP_ENTRY = 50_000_000  # Office、EPUB 裡單一部分解開後最多 50 MB（避免惡意的壓縮炸彈）
MAX_PDF_PAGES = 3000
COMMIT_ROWS = 50
COMMIT_SECONDS = 2.0
REPORT_SECONDS = 0.5

TEXT_EXT = {".txt", ".md", ".markdown", ".csv", ".tsv", ".log", ".json", ".xml", ".srt", ".vtt", ".tex", ".yml", ".yaml", ".ini", ".conf"}
HTML_EXT = {".html", ".htm", ".xhtml"}
OOXML_EXT = {".docx", ".docm", ".dotx", ".pptx", ".pptm", ".ppsx", ".xlsx", ".xlsm"}
ODF_EXT = {".odt", ".odp", ".ods"}
MAC_TEXTUTIL_EXT = {".doc", ".rtf", ".rtfd", ".wordml", ".webarchive"}
LEGACY_EXT = {".ppt", ".pps", ".pot", ".xls", ".xlt"}  # 舊版 PowerPoint、Excel（97–2003）
IWORK_EXT = {".pages", ".key", ".numbers"}  # Apple 的 Pages、Keynote、Numbers
SUPPORTED = TEXT_EXT | HTML_EXT | OOXML_EXT | ODF_EXT | MAC_TEXTUTIL_EXT | LEGACY_EXT | IWORK_EXT | {".pdf", ".epub"}
PAGE_TEXT_MIN = 20  # PDF 一頁的文字層少於這麼多字：當成掃描的頁，交給文字辨識
EXTRACT_VERSION = 2  # 讀法改進時加一：之前讀過的 PDF、Office、iWork 會再讀一次（只讀取）


class Unsupported(Exception):
    """這台電腦讀不了這種檔案（例如在 Mac 以外讀舊版 Word）。"""


class Stopped(Exception):
    pass


# ---- 各種格式 ----

def _decode(raw: bytes) -> str:
    bom16 = raw[:2] in (b"\xff\xfe", b"\xfe\xff")
    for enc in (("utf-16",) if bom16 else ()) + ("utf-8-sig", "big5", "gb18030"):
        try:
            return raw.decode(enc)
        except UnicodeError:
            continue
    return raw.decode("utf-8", errors="replace")


_TAG = re.compile(r"<[^>]+>")
_BLOCK = re.compile(r"</(p|div|h[1-6]|li|tr|br|w:p|a:p|text:p|text:h|table:table-row)\s*>|<(br|w:br|w:tab|a:br)\s*/?>", re.I)
_SCRIPT = re.compile(r"<(script|style)\b.*?</\1>", re.I | re.S)


def _xml_text(xml: str) -> str:
    """XML 或 HTML → 純文字：段落換行、去掉標籤、還原 &amp; 之類的符號。"""
    xml = _SCRIPT.sub(" ", xml)
    xml = _BLOCK.sub("\n", xml)
    return html.unescape(_TAG.sub("", xml))


def _zip_parts(path: Path, pick) -> str:
    """從 Office、ODF、EPUB（都是壓縮包）讀出要的部分。pick(names) 回傳要讀的部分（依順序）。"""
    out = []
    with zipfile.ZipFile(path) as z:
        for name in pick(z.namelist()):
            info = z.getinfo(name)
            if info.file_size > MAX_ZIP_ENTRY:
                continue
            out.append(_xml_text(z.read(name).decode("utf-8", errors="replace")))
            if sum(len(x) for x in out) > MAX_CHARS:
                break
    return "\n".join(out)


def _num(name: str) -> int:
    m = re.search(r"(\d+)\.xml$", name)
    return int(m.group(1)) if m else 0


def _ooxml_parts(names: list[str]) -> list[str]:
    word = [n for n in names if re.match(r"word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$", n)]
    slides = sorted((n for n in names if re.match(r"ppt/slides/slide\d+\.xml$", n)), key=_num)
    notes = sorted((n for n in names if re.match(r"ppt/notesSlides/notesSlide\d+\.xml$", n)), key=_num)
    sheets = [n for n in names if n == "xl/sharedStrings.xml"] + sorted(
        (n for n in names if re.match(r"xl/worksheets/sheet\d+\.xml$", n)), key=_num)
    return sorted(word, key=lambda n: (not n.startswith("word/document"), n)) + slides + notes + sheets


def _epub_parts(names: list[str]) -> list[str]:
    return sorted(n for n in names if n.lower().endswith((".xhtml", ".html", ".htm")))


def _pdf(path: Path, stop=None) -> tuple[str, bool]:
    """PDF 的文字層。回傳（文字、是否像掃描檔：大部分頁面沒有文字，之後交給 OCR）。"""
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(str(path))
    try:
        pages = min(len(pdf), MAX_PDF_PAGES)
        parts, empty, total = [], 0, 0
        for i in range(pages):
            if stop is not None and stop.is_set():
                raise Stopped
            page = pdf[i]
            tp = page.get_textpage()
            text = tp.get_text_range()
            tp.close()
            page.close()
            if len(text.strip()) < 20:
                empty += 1
            parts.append(text)
            total += len(text)
            if total > MAX_CHARS:
                break
        # 只要有一頁沒有文字層（掃描進來的頁），就交給文字辨識補上那幾頁
        return "\n".join(parts), pages > 0 and empty > 0
    finally:
        pdf.close()


def _office_has_images(path: Path) -> bool:
    """Word、PowerPoint、Excel 裡有沒有夠大的圖片（截圖、拍下來的講義）：有的話之後交給文字辨識。"""
    try:
        with zipfile.ZipFile(path) as zf:
            return any("/media/" in i.filename and i.filename.lower().endswith((".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".webp"))
                       and i.file_size >= 12_000 for i in zf.infolist())
    except (zipfile.BadZipFile, OSError):
        return False


def _ppt(path: Path) -> str:
    """舊版 PowerPoint（.ppt）：在「PowerPoint Document」裡找文字的紀錄（TextChars／TextBytes／CString）。"""
    import struct

    import olefile

    with olefile.OleFileIO(str(path)) as ole:
        if not ole.exists("PowerPoint Document"):
            raise ValueError("不是 PowerPoint 檔")
        data = ole.openstream("PowerPoint Document").read()
    out, pos, n = [], 0, len(data)
    while pos + 8 <= n:
        ver_inst, rtype, length = struct.unpack_from("<HHI", data, pos)
        pos += 8
        if (ver_inst & 0x0F) == 0x0F:  # 容器：裡面還有紀錄，繼續往裡面讀
            continue
        body = data[pos:pos + length]
        if rtype in (0x0FA0, 0x0FBA):  # TextCharsAtom、CString：UTF-16
            out.append(body.decode("utf-16-le", errors="ignore"))
        elif rtype == 0x0FA8:  # TextBytesAtom：每個字一個位元組
            out.append(body.decode("latin-1", errors="ignore"))
        pos += length
        if sum(len(x) for x in out) > MAX_CHARS:
            break
    return "\n".join(x.replace("\r", "\n") for x in out if x.strip())


def _xls(path: Path) -> str:
    """舊版 Excel（.xls）：每個工作表的儲存格文字。"""
    import xlrd

    book = xlrd.open_workbook(str(path), on_demand=True)
    try:
        out = []
        for sheet in book.sheets():
            out.append(sheet.name)
            for r in range(sheet.nrows):
                cells = [str(v).strip() for v in sheet.row_values(r) if str(v).strip()]
                if cells:
                    out.append(" ".join(cells))
                if sum(len(x) for x in out) > MAX_CHARS:
                    return "\n".join(out)
        return "\n".join(out)
    finally:
        book.release_resources()


def _snappy(data: bytes) -> bytes:
    """解開 Snappy 壓縮（iWork 的 .iwa 用的格式，沒有外框）。"""
    out = bytearray()
    pos, shift, size = 0, 0, 0
    while True:  # 開頭是解開後的長度（varint）
        b = data[pos]
        pos += 1
        size |= (b & 0x7F) << shift
        shift += 7
        if not b & 0x80:
            break
    n = len(data)
    while pos < n:
        tag = data[pos]
        pos += 1
        kind = tag & 3
        if kind == 0:  # 原文
            ln = tag >> 2
            if ln >= 60:
                extra = ln - 59
                ln = int.from_bytes(data[pos:pos + extra], "little")
                pos += extra
            ln += 1
            out += data[pos:pos + ln]
            pos += ln
            continue
        if kind == 1:
            ln = ((tag >> 2) & 7) + 4
            off = ((tag >> 5) << 8) | data[pos]
            pos += 1
        elif kind == 2:
            ln = (tag >> 2) + 1
            off = int.from_bytes(data[pos:pos + 2], "little")
            pos += 2
        else:
            ln = (tag >> 2) + 1
            off = int.from_bytes(data[pos:pos + 4], "little")
            pos += 4
        if off <= 0 or off > len(out):
            raise ValueError("壓縮資料有問題")
        for _ in range(ln):  # 可能和自己重疊，逐字複製
            out.append(out[-off])
        if len(out) > size + 16:
            break
    return bytes(out)


_IWA_TEXT = re.compile(r"[^\x00-\x08\x0b\x0c\x0e-\x1f\ufffd]{2,}")
_IWA_WORDS = re.compile(r"[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]{2,}|[A-Za-z]{3,}")


def _iwork(path: Path) -> str:
    """Pages、Keynote、Numbers：檔案裡 Index/*.iwa 是 Snappy 壓縮的資料，解開後把看得懂的文字挑出來。
    （只為了搜尋：文字順序可能和畫面上略有不同。）資料夾形式的舊版文件不讀。"""
    if path.is_dir():
        raise Unsupported("這種舊版的 iWork 文件還不能讀")
    out: list[str] = []
    seen: set[str] = set()
    with zipfile.ZipFile(path) as zf:
        for info in zf.infolist():
            if not info.filename.endswith(".iwa") or info.file_size > MAX_ZIP_ENTRY:
                continue
            raw = zf.read(info)
            pos = 0
            while pos + 4 <= len(raw):  # 每一段：1 個位元組類型、3 個位元組長度，接著是壓縮的內容
                ln = int.from_bytes(raw[pos + 1:pos + 4], "little")
                chunk = raw[pos + 4:pos + 4 + ln]
                pos += 4 + ln
                try:
                    text = _snappy(chunk).decode("utf-8", errors="replace")
                except (ValueError, IndexError):
                    continue
                for piece in _IWA_TEXT.findall(text):
                    piece = piece.strip()
                    if len(piece) >= 2 and _IWA_WORDS.search(piece) and piece not in seen:
                        seen.add(piece)
                        out.append(piece)
            if sum(len(x) for x in out) > MAX_CHARS:
                break
    return "\n".join(out)


def _textutil(path: Path) -> str:
    if sys.platform != "darwin":
        raise Unsupported("只有在 Mac 上才能讀這種檔案")
    proc = subprocess.run(["/usr/bin/textutil", "-convert", "txt", "-stdout", str(path)], capture_output=True, timeout=120)
    if proc.returncode != 0:
        raise ValueError(proc.stderr.decode("utf-8", errors="replace").strip() or "無法讀取")
    return _decode(proc.stdout)


def extract(path: Path, stop=None) -> tuple[str, bool]:
    """讀出一個檔案的文字。回傳（文字、是否需要 OCR）。只讀取。"""
    ext = path.suffix.lower()
    if path.is_dir() and ext == ".rtfd":
        return _textutil(path), False
    if ext in TEXT_EXT or ext in HTML_EXT:
        with open(path, "rb") as fh:
            raw = fh.read(MAX_TEXT_FILE)
        text = _decode(raw)
        return (_xml_text(text) if ext in HTML_EXT else text), False
    if ext in OOXML_EXT:
        return _zip_parts(path, _ooxml_parts), _office_has_images(path)
    if ext in {".ppt", ".pps", ".pot"}:
        return _ppt(path), False
    if ext in {".xls", ".xlt"}:
        return _xls(path), False
    if ext in IWORK_EXT:
        return _iwork(path), False
    if ext in ODF_EXT:
        return _zip_parts(path, lambda names: [n for n in names if n == "content.xml"]), False
    if ext == ".epub":
        return _zip_parts(path, _epub_parts), False
    if ext == ".pdf":
        return _pdf(path, stop)
    if ext in MAC_TEXTUTIL_EXT:
        return _textutil(path), False
    raise Unsupported("不支援這種檔案")


def clean(text: str) -> str:
    """把多餘的空白收起來，最多留 MAX_CHARS 個字。"""
    text = re.sub(r"[ \t 　]+", " ", text.replace("\r", "\n"))
    text = re.sub(r"\n\s*\n+", "\n\n", text)
    return text.strip()[:MAX_CHARS]


# ---- 索引 ----

def _store(conn: sqlite3.Connection, file_id: int, size: int, mtime: float, source: str, text: str, status: str,
           error: str | None = None) -> None:
    """寫入（或換掉）一個檔案的文字與索引。"""
    old = conn.execute("SELECT body FROM file_text WHERE file_id = ?", (file_id,)).fetchone()
    if old and old["body"]:
        conn.execute("INSERT INTO file_fts(file_fts, rowid, tokens) VALUES ('delete', ?, ?)",
                     (file_id, db.fts_tokens(zlib.decompress(old["body"]).decode("utf-8"))))
    body = zlib.compress(text.encode("utf-8"), 6) if text else None
    conn.execute(
        "INSERT OR REPLACE INTO file_text (file_id, source, status, body, chars, size, mtime, extracted_at, error) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (file_id, source, status, body, len(text), size, mtime, db.now_iso(), error))
    if text:
        conn.execute("INSERT INTO file_fts(rowid, tokens) VALUES (?, ?)", (file_id, db.fts_tokens(text)))


def index_bytes(conn: sqlite3.Connection) -> int:
    """文件文字（壓縮後）加上全文索引大約佔多少空間。"""
    body = conn.execute("SELECT COALESCE(SUM(length(body)), 0) FROM file_text").fetchone()[0]
    fts = conn.execute("SELECT COALESCE(SUM(length(block)), 0) FROM file_fts_data").fetchone()[0]
    return int(body + fts)


FTS_SIG_KEY = "fts_signature"


def index_current(conn: sqlite3.Connection) -> bool:
    """全文索引是不是用現在的斷詞規則（語言包）建的。"""
    from . import lang

    r = conn.execute("SELECT value FROM settings_kv WHERE key = ?", (FTS_SIG_KEY,)).fetchone()
    if r is None:  # 第一次：沒有任何讀過的文字就不必重建
        if not conn.execute("SELECT 1 FROM file_text WHERE body IS NOT NULL LIMIT 1").fetchone():
            conn.execute("INSERT OR REPLACE INTO settings_kv (key, value) VALUES (?, ?)", (FTS_SIG_KEY, lang.signature()))
            conn.commit()
            return True
        return False
    return r["value"] == lang.signature()


def rebuild_index(conn: sqlite3.Connection, progress=None, stop=None) -> dict:
    """依現在的語言包重建全文索引（從已經讀好的文字重算，不必再讀硬碟）。
    整個做完才換上去；中途停止就維持原本的索引，下次再重做。"""
    from . import lang

    total = conn.execute("SELECT COUNT(*) FROM file_text WHERE body IS NOT NULL").fetchone()[0]
    conn.commit()
    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute("INSERT INTO file_fts(file_fts) VALUES ('delete-all')")
        done, last = 0, 0
        cur = conn.execute("SELECT file_id, body FROM file_text WHERE body IS NOT NULL ORDER BY file_id")
        while True:
            rows = cur.fetchmany(500)
            if not rows:
                break
            if stop is not None and stop.is_set():
                conn.rollback()
                return {"files": done, "stopped": True}
            conn.executemany("INSERT INTO file_fts(rowid, tokens) VALUES (?, ?)",
                             [(r["file_id"], db.fts_tokens(zlib.decompress(r["body"]).decode("utf-8", "replace"))) for r in rows])
            done += len(rows)
            if progress and done - last >= 500:
                last = done
                progress(done, total, "")
        conn.execute("DELETE FROM search_fts")
        conn.execute("INSERT INTO search_fts(rowid, tokens) SELECT id, fts_tokens(search_text) FROM images")
        conn.execute("INSERT OR REPLACE INTO settings_kv (key, value) VALUES (?, ?)", (FTS_SIG_KEY, lang.signature()))
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    if progress:
        progress(total, total, "")
    return {"files": done, "stopped": False}


def upgrade(conn: sqlite3.Connection) -> int:
    """讀法或辨識方式改進後（EXTRACT_VERSION 加一）：之前讀過的 PDF、Office、iWork，以及辨識過的圖片標成「再讀一次」。
    原本的文字留著照樣搜得到，重新讀好再換掉；只讀取檔案。回傳標了幾個。"""
    r = conn.execute("SELECT value FROM settings_kv WHERE key = 'extract_version'").fetchone()
    try:
        have = int(r["value"]) if r else 0
    except (TypeError, ValueError):
        have = 0
    if have >= EXTRACT_VERSION:
        return 0
    exts = _exts_sql(OOXML_EXT | LEGACY_EXT | IWORK_EXT | {".pdf"})
    n = conn.execute(
        f"UPDATE file_text SET status = 'redo' WHERE status IN ('ok', 'empty', 'unsupported', 'error') AND ("
        f"source = 'ocr' OR file_id IN (SELECT id FROM files WHERE lower(ext) IN ({exts})))").rowcount
    conn.execute("INSERT OR REPLACE INTO settings_kv (key, value) VALUES ('extract_version', ?)", (str(EXTRACT_VERSION),))
    conn.commit()
    return n


def reset(conn: sqlite3.Connection, ocr_only: bool = False) -> int:
    """清除讀過的文字與索引，之後重新讀取（只動 Re'memor 自己的資料庫，不碰硬碟上的檔案）。
    ocr_only＝只清文字辨識的結果。回傳清掉幾個檔案。"""
    if not ocr_only:
        n = conn.execute("SELECT COUNT(*) FROM file_text").fetchone()[0]
        conn.execute("DELETE FROM file_text")
        conn.execute("INSERT INTO file_fts(file_fts) VALUES ('delete-all')")
        conn.commit()
        return n
    rows = conn.execute("SELECT file_id, body FROM file_text WHERE source = 'ocr'").fetchall()
    for r in rows:
        if r["body"]:
            conn.execute("INSERT INTO file_fts(file_fts, rowid, tokens) VALUES ('delete', ?, ?)",
                         (r["file_id"], db.fts_tokens(zlib.decompress(r["body"]).decode("utf-8"))))
    conn.execute("DELETE FROM file_text WHERE source = 'ocr'")
    conn.commit()
    return len(rows)


ARCHIVE_EXT = archives.ARCHIVE_EXT  # 壓縮檔：不解開，只記下裡面有哪些檔案（source＝archive）
MUSIC_EXT = music.MUSIC_EXT  # 音樂：只讀曲名、演出者、專輯等標籤（source＝music）
NO_SIZE_LIMIT = ARCHIVE_EXT | MUSIC_EXT  # 只讀清單或標籤，檔案再大也不怕


def _exts_sql(exts=None) -> str:
    return ",".join(f"'{e.lstrip('.')}'" for e in sorted(exts or (SUPPORTED | ARCHIVE_EXT | MUSIC_EXT)))  # 目錄裡存的副檔名不含點


def _candidates_sql(extra: str = "", retry: bool = False, cloud: bool = False) -> str:
    """要讀文字的檔案：支援的類型、大小在上限內、還沒讀過或讀過之後被改過；
    在雲端還沒下載的每次都再看一次；retry＝連之前讀不了的也再試一次。"""
    retry_sql = ("OR t.status = 'error' " if retry else "") + ("OR t.status = 'cloud' " if cloud else "") + "OR t.status = 'redo'"
    return (f"FROM files f JOIN folders d ON d.id = f.folder_id LEFT JOIN file_text t ON t.file_id = f.id "
            f"WHERE f.status = 'ok' AND lower(f.ext) IN ({_exts_sql()}) "
            f"AND (f.size <= {MAX_FILE} OR lower(f.ext) IN ({_exts_sql(NO_SIZE_LIMIT)})) "  # 壓縮檔、音樂只讀清單或標籤
            f"AND (t.file_id IS NULL OR t.size != f.size OR t.mtime != f.mtime {retry_sql}) {extra}")


def extract_plan(conn: sqlite3.Connection) -> dict:
    """還要讀幾個文件（硬碟接著的、沒接上的），已經讀好幾個、讀不了幾個、像掃描檔要 OCR 的有幾個。"""
    online = {r["id"]: Path(r["path"]).is_dir() for r in conn.execute("SELECT id, path FROM roots")}
    plan = {"todo": [0, 0], "offline": [0, 0]}
    for r in conn.execute(f"SELECT f.root_id, COUNT(*) AS n, COALESCE(SUM(f.size), 0) AS b {_candidates_sql()} GROUP BY f.root_id"):
        slot = plan["todo"] if online.get(r["root_id"]) else plan["offline"]
        slot[0] += r["n"]
        slot[1] += r["b"]
    stats = {r["status"]: r["n"] for r in conn.execute(
        # 從文件文字這邊數（只讀狀態的索引，不碰壓縮的內文），再對回檔案
        "SELECT t.status, COUNT(*) AS n FROM file_text t INDEXED BY idx_file_text_state CROSS JOIN files f ON f.id = t.file_id AND f.status = 'ok' "
        "AND t.size = f.size AND t.mtime = f.mtime GROUP BY t.status")}
    return {"todo": {"files": plan["todo"][0], "bytes": plan["todo"][1]}, "offline": {"files": plan["offline"][0], "bytes": plan["offline"][1]},
            "done": stats.get("ok", 0) + stats.get("empty", 0), "failed": stats.get("error", 0) + stats.get("unsupported", 0),
            "needs_ocr": stats.get("needs_ocr", 0), "cloud": stats.get("cloud", 0), "errors": stats.get("error", 0)}


@dataclass
class ExtractResult:
    read: int = 0
    chars: int = 0
    empty: int = 0
    needs_ocr: int = 0
    failed: int = 0
    changed: int = 0
    offline: int = 0
    cloud: int = 0
    archives: int = 0  # 其中幾個是壓縮檔（讀的是裡面的檔案清單）
    music: int = 0  # 其中幾個是音樂（讀的是曲名、演出者等標籤）
    interrupted: list[str] = field(default_factory=list)
    stopped: bool = False
    held: list[str] = field(default_factory=list)  # 硬碟可能有狀況、等本人決定的（先不碰）


SF_DATALESS = 0x40000000  # macOS：檔案只是雲端的佔位，內容還沒下載到這台電腦


def _all_zero(path: Path, n: int = 4096) -> bool:
    """檔案開頭是不是全是 0（雲端還沒下載的內容）。"""
    try:
        with open(path, "rb") as fh:
            head = fh.read(n)
        return bool(head) and not head.strip(b"\x00")
    except OSError:
        return False


def _health_stop(conn: sqlite3.Connection, root_id: int, exc: OSError) -> bool:
    from . import health

    return health.io_error(conn, root_id, exc)


def run_extract(conn: sqlite3.Connection, progress=None, stop=None, retry: bool = False, hold: set[int] | None = None) -> ExtractResult:
    """讀出還沒讀的文件文字。progress(done, total, 正在讀的檔案)。可以隨時停止，下次接著做。
    hold：硬碟可能有狀況、等本人決定的資料夾來源，這次不碰。"""
    result = ExtractResult()
    roots = {r["id"]: r for r in conn.execute("SELECT * FROM roots")}
    online = {rid: Path(r["path"]).is_dir() for rid, r in roots.items()}
    rows = conn.execute(f"SELECT f.id, f.root_id, f.name, f.size, f.mtime, d.path AS folder {_candidates_sql(retry=retry, cloud=True)} "
                        "ORDER BY f.root_id, d.path, f.name").fetchall()
    todo = [r for r in rows if online.get(r["root_id"])]
    result.offline = len(rows) - len(todo)
    if hold:
        result.held = sorted({roots[r["root_id"]]["name"] for r in todo if r["root_id"] in hold})
        todo = [r for r in todo if r["root_id"] not in hold]
    total, done = len(todo), 0
    pending, last_commit, last_report = 0, time.monotonic(), 0.0
    dead: set[int] = set()

    def report(name: str, force: bool = False) -> None:
        nonlocal last_report
        now = time.monotonic()
        if progress and (force or now - last_report >= REPORT_SECONDS):
            last_report = now
            progress(done, total, name)

    try:
        for r in todo:
            if stop is not None and stop.is_set():
                raise Stopped
            done += 1
            if r["root_id"] in dead:
                continue
            root = roots[r["root_id"]]
            path = Path(root["path"]).joinpath(*[p for p in r["folder"].split("/") if p], r["name"])
            report(f"{root['name']}：{r['name']}")
            # 要讀比較久的檔案（大檔、PDF、簡報）之前，先把已經讀好的存起來：讀檔時不佔著目錄，別的工作才寫得進去
            if pending and (r["size"] > 1_000_000 or time.monotonic() - last_commit >= 1.0):
                conn.commit()
                pending, last_commit = 0, time.monotonic()
            try:
                st = path.stat()
                if st.st_size != r["size"] or st.st_mtime != r["mtime"]:
                    result.changed += 1  # 掃描之後被改過：重新掃描後再讀
                    continue
                if getattr(st, "st_flags", 0) & SF_DATALESS:
                    # iCloud、Google 雲端硬碟、OneDrive 只在雲端的檔案：讀它會從網路下載，不讀（資料不出家門）；
                    # 等你自己把它下載到這台電腦，下次就會讀到
                    _store(conn, r["id"], r["size"], r["mtime"], "text", "", "cloud", "在雲端，還沒下載到這台電腦")
                    result.cloud += 1
                    continue
                if path.suffix.lower() in MUSIC_EXT:
                    info = music.tags(path)
                    _store(conn, r["id"], r["size"], r["mtime"], "music", music.as_text(info), "ok" if info else "empty")
                    result.music += 1
                    text, scanned = None, False
                elif path.suffix.lower() in ARCHIVE_EXT:
                    names, count = archives.entries(path, stop)
                    _store(conn, r["id"], r["size"], r["mtime"], "archive", archives.as_text(names, count)[:MAX_CHARS], "ok" if names else "empty")
                    result.archives += 1
                    text, scanned = None, False
                else:
                    text, scanned = extract(path, stop)
                    text = clean(text)
                if text is None:
                    pass  # 壓縮檔：上面已經存好清單
                elif scanned:
                    # 有掃描的頁（或 Office 裡有圖片）：先存好讀到的文字，再交給文字辨識補上
                    _store(conn, r["id"], r["size"], r["mtime"], "text", text, "needs_ocr")
                    result.needs_ocr += 1
                else:
                    _store(conn, r["id"], r["size"], r["mtime"], "text", text, "ok" if text else "empty")
                    result.read += 1 if text else 0
                    result.empty += 0 if text else 1
                    result.chars += len(text)
            except Stopped:
                raise
            except (Unsupported, archives.NoTool) as exc:
                _store(conn, r["id"], r["size"], r["mtime"], "text", "", "unsupported", str(exc))
                result.failed += 1
            except archives.ArchiveError as exc:
                _store(conn, r["id"], r["size"], r["mtime"], "archive", "", "error", str(exc))
                result.failed += 1
            except music.MusicError as exc:
                _store(conn, r["id"], r["size"], r["mtime"], "music", "", "error", str(exc))
                result.failed += 1
            except OSError as exc:
                if not Path(root["path"]).is_dir():  # 硬碟被拔掉：這顆先停，其他硬碟繼續；不算錯誤
                    dead.add(r["root_id"])
                    result.interrupted.append(root["name"])
                    continue
                if _health_stop(conn, r["root_id"], exc):  # 讀取錯誤太多：這顆先停，等本人決定
                    dead.add(r["root_id"])
                    result.held.append(root["name"])
                _store(conn, r["id"], r["size"], r["mtime"], "text", "", "error", "無法讀取這個檔案")
                result.failed += 1
            except Exception as exc:  # noqa: BLE001  壞掉的檔案不能讓整個工作停下來
                if _all_zero(path):
                    # 開頭全是 0：雲端硬碟（例如 OneDrive）還沒把內容下載下來，不是檔案壞了
                    _store(conn, r["id"], r["size"], r["mtime"], "text", "", "cloud", "內容還沒下載到這台電腦")
                    result.cloud += 1
                    pending += 1
                    continue
                _store(conn, r["id"], r["size"], r["mtime"], "text", "", "error", f"檔案格式有問題：{type(exc).__name__}: {exc}"[:300])
                result.failed += 1
            pending += 1
            if pending >= COMMIT_ROWS or time.monotonic() - last_commit >= COMMIT_SECONDS:
                conn.commit()
                pending, last_commit = 0, time.monotonic()
    except Stopped:
        result.stopped = True
    conn.commit()
    report("", force=True)
    return result


def describe(r: ExtractResult) -> str:
    parts = [f"讀出 {r.read:,} 份文件的文字"]
    if r.archives:
        parts.append(f"記下 {r.archives:,} 個壓縮檔裡的檔案清單（沒有解開）")
    if r.music:
        parts.append(f"讀出 {r.music:,} 首音樂的曲名與演出者")
    if r.needs_ocr:
        parts.append(f"{r.needs_ocr:,} 份像掃描檔，之後可以用文字辨識")
    if r.empty:
        parts.append(f"{r.empty:,} 份沒有文字")
    if r.failed:
        parts.append(f"{r.failed:,} 份無法讀取")
    if r.cloud:
        parts.append(f"{r.cloud:,} 份只在雲端、還沒下載到這台電腦（不會替你下載）")
    if r.changed:
        parts.append(f"{r.changed:,} 份在掃描後有變動（重新掃描後再讀）")
    if r.interrupted:
        parts.append("已中斷：" + "、".join(f"「{n}」" for n in r.interrupted) + "，接上後可繼續")
    if r.held:
        parts.append("、".join(f"「{n}」" for n in r.held) + " 可能有狀況，先沒有讀，等你決定怎麼處理")
    if r.offline:
        parts.append(f"{r.offline:,} 份在沒接上的硬碟")
    return ("已停止。" if r.stopped else "") + "，".join(parts)


# ---- 搜尋 ----

def body(conn: sqlite3.Connection, file_id: int) -> str:
    r = conn.execute("SELECT body FROM file_text WHERE file_id = ?", (file_id,)).fetchone()
    return zlib.decompress(r["body"]).decode("utf-8") if r and r["body"] else ""


def snippet(text: str, terms: list[str], width: int = 70) -> list[dict]:
    """命中的那一段：[{text, hit}]，hit 的部分由介面用粗體顯示（不是只靠顏色）。找不到時回傳開頭一段。"""
    low = text.lower()
    hits = sorted((low.find(t.lower()), t) for t in terms if t and low.find(t.lower()) >= 0)
    if not hits:
        return [{"text": text[:width * 2].replace("\n", " "), "hit": False}] if text else []
    at = hits[0][0]
    start = max(0, at - width)
    end = min(len(text), at + width)
    piece = text[start:end].replace("\n", " ")
    marks = []
    plow = piece.lower()
    for t in terms:
        i = plow.find(t.lower()) if t else -1
        while i >= 0:
            marks.append((i, i + len(t)))
            i = plow.find(t.lower(), i + len(t))
    marks.sort()
    out, pos = [], 0
    for a, b in marks:
        if a < pos:
            continue
        if a > pos:
            out.append({"text": piece[pos:a], "hit": False})
        out.append({"text": piece[a:b], "hit": True})
        pos = b
    if pos < len(piece):
        out.append({"text": piece[pos:], "hit": False})
    if start > 0:
        out.insert(0, {"text": "…", "hit": False})
    if end < len(text):
        out.append({"text": "…", "hit": False})
    return out


def text_matches(conn: sqlite3.Connection, query: str, limit: int = 200) -> list[int]:
    """全文索引裡符合的檔案（只算文字還是最新的，也就是檔案在讀過之後沒有被改過）。"""
    match = db.fts_query(query)
    if not match:
        return []
    return [r[0] for r in conn.execute(
        "SELECT t.file_id FROM file_fts JOIN file_text t ON t.file_id = file_fts.rowid JOIN files f ON f.id = t.file_id "
        "WHERE file_fts MATCH ? AND f.status = 'ok' AND t.size = f.size AND t.mtime = f.mtime ORDER BY file_fts.rank LIMIT ?",
        (match, limit))]
