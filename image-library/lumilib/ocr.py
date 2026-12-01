"""文字辨識（OCR）：用 macOS 內建的辨識引擎（Apple Vision，和「原況文字」相同），完全離線。

辨識的對象（設定「文字辨識範圍」）：
- scans（預設）：PDF 裡沒有文字層的頁（整份掃描檔，或只有幾頁是掃描的）、Word／PowerPoint／Excel 裡貼的圖片、
  螢幕截圖；其他照片先快速看一次，有字（例如拍下來的講義、海報、白板）才仔細辨識
- all：所有照片都仔細辨識（照片很多時要好幾個小時）
- off：不辨識
辨識出來的文字會接在原本讀到的文字後面（不會蓋掉 PDF 或 Word 本來的文字）。

辨出來的文字和文件文字放在同一個全文索引裡（file_text，source='ocr'），一樣只讀取檔案、
可以隨時停止或拔掉硬碟、下次從還沒做的繼續；由使用者按下才開始。只有在 Mac 上能用。
"""

from __future__ import annotations

import io
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

from . import textindex

MAX_PDF_PAGES = 1000  # 掃描檔最多辨識前 1000 頁
PDF_LONG_SIDE = 3000  # 每頁轉成圖片時，長邊約 3000 像素（A4 約 250 dpi），小字也辨識得到
MIN_TEXT_HEIGHT = 0.004  # 最小的字（相對於圖片高度）；Apple 預設是 1/32，整頁文件的內文會被略過
MAX_OFFICE_IMAGES = 60  # Word、PowerPoint、Excel 裡最多辨識幾張圖
MIN_OFFICE_IMAGE = 12_000  # 小於 12 KB 的圖（圖示、線條）不辨識
QUICK_CHARS = 8  # 照片先快速看一次，找到這麼多字以上才仔細辨識
COMMIT_ROWS = 20
COMMIT_SECONDS = 2.0
REPORT_SECONDS = 0.5
SCREENSHOT_WORDS = ["screenshot", "screen shot", "螢幕截圖", "螢幕快照", "截圖", "截屏", "スクリーンショット"]
IMAGE_EXT = ("jpg", "jpeg", "png", "heic", "heif", "tif", "tiff", "webp", "bmp", "gif")
DEFAULT_LANGUAGES = "zh-Hant,zh-Hans,en-US"


class Unavailable(Exception):
    """這台電腦不能做文字辨識（不是 Mac，或系統太舊）。"""


def available() -> bool:
    if sys.platform != "darwin":
        return False
    try:
        import Vision  # noqa: F401
    except Exception:  # noqa: BLE001
        return False
    return True


def _recognize_data(data: bytes, languages: list[str], quick: bool = False) -> str:
    """一張圖（PNG、JPEG… 的內容）裡的文字，由上而下、由左而右。
    quick＝快速看一次（只用來判斷照片裡有沒有字）；平常用最仔細的辨識，連小字也看。"""
    import objc
    import Vision
    from Foundation import NSData

    with objc.autorelease_pool():
        handler = Vision.VNImageRequestHandler.alloc().initWithData_options_(NSData.dataWithBytes_length_(data, len(data)), None)
        req = Vision.VNRecognizeTextRequest.alloc().init()
        if quick:
            req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelFast)
        else:
            req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelAccurate)
            req.setUsesLanguageCorrection_(True)
            try:
                req.setMinimumTextHeight_(MIN_TEXT_HEIGHT)
            except Exception:  # noqa: BLE001  舊系統沒有這個設定
                pass
        try:
            req.setAutomaticallyDetectsLanguage_(True)  # macOS 13 以後：自動判斷語言（中英混排更準）
        except Exception:  # noqa: BLE001
            pass
        supported, _ = req.supportedRecognitionLanguagesAndReturnError_(None)
        langs = [x for x in languages if not supported or x in supported]
        if langs:
            req.setRecognitionLanguages_(langs)
        ok, err = handler.performRequests_error_([req], None)
        if not ok:
            raise ValueError(str(err) if err else "辨識失敗")
        lines = []
        for obs in req.results() or []:
            cand = obs.topCandidates_(1)
            if cand and len(cand):
                box = obs.boundingBox()
                lines.append((-round(box.origin.y, 2), box.origin.x, str(cand[0].string())))
        lines.sort()
        return "\n".join(t for _, _, t in lines)


def recognize_image(path: Path, languages: list[str]) -> str:
    with open(path, "rb") as fh:
        return _recognize_data(fh.read(), languages)


def recognize_pdf(path: Path, languages: list[str], stop=None, only_blank: bool = False) -> str:
    """PDF 每一頁轉成圖片再辨識。only_blank＝只辨識沒有文字層的頁（有些頁是打字、有些頁是掃描的 PDF）。"""
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(str(path))
    try:
        out = []
        for i in range(min(len(pdf), MAX_PDF_PAGES)):
            if stop is not None and stop.is_set():
                raise textindex.Stopped
            page = pdf[i]
            try:
                if only_blank:
                    tp = page.get_textpage()
                    has_text = len(tp.get_text_range().strip()) >= textindex.PAGE_TEXT_MIN
                    tp.close()
                    if has_text:
                        continue
                w, h = page.get_size()
                scale = max(2.0, min(5.0, PDF_LONG_SIDE / max(w, h, 1)))
                image = page.render(scale=scale).to_pil()
            finally:
                page.close()
            buf = io.BytesIO()
            image.save(buf, format="PNG")
            out.append(recognize(buf.getvalue(), languages))
        return "\n\n".join(t for t in out if t)
    finally:
        pdf.close()


OFFICE_IMAGE_EXT = (".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".webp")


def recognize_office(path: Path, languages: list[str], stop=None) -> str:
    """Word、PowerPoint、Excel 裡貼的圖片（截圖、拍下來的講義）也辨識；只在檔案裡讀，不解開到硬碟。"""
    import zipfile

    out = []
    with zipfile.ZipFile(path) as zf:
        media = [i for i in zf.infolist() if "/media/" in i.filename and i.filename.lower().endswith(OFFICE_IMAGE_EXT)
                 and MIN_OFFICE_IMAGE <= i.file_size <= textindex.MAX_ZIP_ENTRY]
        for info in sorted(media, key=lambda i: -i.file_size)[:MAX_OFFICE_IMAGES]:
            if stop is not None and stop.is_set():
                raise textindex.Stopped
            try:
                out.append(recognize(zf.read(info), languages))
            except textindex.Stopped:
                raise
            except Exception:  # noqa: BLE001  一張圖讀不了，其他照樣辨識
                continue
    return "\n\n".join(t for t in out if t)


def recognize(data: bytes, languages: list[str], quick: bool = False) -> str:
    """測試時可以換掉這個函式（在不是 Mac 的電腦上模擬辨識結果）。"""
    return _recognize_data(data, languages, quick)


def _screenshot_sql() -> str:
    names = " OR ".join(f"lower(f.name) LIKE '%{w}%'" for w in SCREENSHOT_WORDS)
    return f"({names} OR (lower(f.ext) = 'png' AND (i.camera IS NULL OR trim(i.camera) = '')))"


def _candidates_sql(scope: str) -> str | None:
    """要辨識的檔案：讀文字時標記要辨識的（掃描的頁、Office 裡的圖片）、還沒辨識過或辨識之後被改過的圖片、
    改進辨識方式後要重新辨識的（redo）；「所有照片」再加上快速看過、沒找到字的照片。"""
    if scope not in ("scans", "all"):
        return None
    exts = ",".join(f"'{e}'" for e in IMAGE_EXT)
    fresh = "t.size = f.size AND t.mtime = f.mtime"
    again = "OR (t.status = 'quick_empty' AND " + fresh + ")" if scope == "all" else ""
    images = (f"(f.kind = 'photo' AND lower(f.ext) IN ({exts}) AND (t.file_id IS NULL OR NOT ({fresh}) "
              f"OR (t.status = 'redo' AND {fresh}) {again}))")
    # 兩種來源各自用得到索引：讀文字時標記過的檔案、副檔名是圖片的檔案
    return (f"FROM files f JOIN folders d ON d.id = f.folder_id LEFT JOIN file_text t ON t.file_id = f.id "
            f"LEFT JOIN images i ON i.id = f.image_id WHERE f.status = 'ok' AND ("
            f"f.id IN (SELECT file_id FROM file_text WHERE status = 'needs_ocr' "
            f"UNION ALL SELECT id FROM files WHERE status = 'ok' AND lower(ext) IN ({exts}))) AND ("
            f"(t.status = 'needs_ocr' AND {fresh}) OR {images})")


def ocr_plan(conn, scope: str) -> dict:
    sql = _candidates_sql(scope)
    online = {r["id"]: Path(r["path"]).is_dir() for r in conn.execute("SELECT id, path FROM roots")}
    plan = {"todo": 0, "offline": 0}
    if sql:
        for r in conn.execute(f"SELECT f.root_id, COUNT(*) AS n {sql} GROUP BY f.root_id"):
            plan["todo" if online.get(r["root_id"]) else "offline"] += r["n"]
    done = conn.execute("SELECT COUNT(*) FROM file_text WHERE source = 'ocr'").fetchone()[0]
    return {"available": available(), "scope": scope, "todo": plan["todo"], "offline": plan["offline"], "done": done}


@dataclass
class OcrResult:
    read: int = 0
    empty: int = 0
    failed: int = 0
    changed: int = 0
    offline: int = 0
    interrupted: list[str] = field(default_factory=list)
    stopped: bool = False
    held: list[str] = field(default_factory=list)  # 硬碟可能有狀況、等本人決定的（先不碰）
    unavailable: bool = False


def run_ocr(conn, scope: str = "scans", languages: str = DEFAULT_LANGUAGES, progress=None, stop=None, force: bool = False,
            hold: set[int] | None = None) -> OcrResult:
    """辨識還沒辨識的掃描檔與截圖（或所有照片）。force＝不是 Mac 也照做（測試用，會換掉 recognize）。"""
    result = OcrResult()
    sql = _candidates_sql(scope)
    if sql is None:
        return result
    if not force and not available():
        result.unavailable = True
        return result
    langs = [x.strip() for x in (languages or DEFAULT_LANGUAGES).split(",") if x.strip()]
    roots = {r["id"]: r for r in conn.execute("SELECT * FROM roots")}
    online = {rid: Path(r["path"]).is_dir() for rid, r in roots.items()}
    rows = conn.execute(f"SELECT f.id, f.root_id, f.name, f.ext, f.size, f.mtime, d.path AS folder, t.status AS tstatus, "
                        f"CASE WHEN {_screenshot_sql()} THEN 1 ELSE 0 END AS shot {sql} ORDER BY f.root_id, d.path, f.name").fetchall()
    todo = [r for r in rows if online.get(r["root_id"])]
    result.offline = len(rows) - len(todo)
    if hold:
        result.held = sorted({roots[r["root_id"]]["name"] for r in todo if r["root_id"] in hold})
        todo = [r for r in todo if r["root_id"] not in hold]
    total, done = len(todo), 0
    pending, last_commit, last_report = 0, time.monotonic(), 0.0
    dead: set[int] = set()
    try:
        for r in todo:
            if stop is not None and stop.is_set():
                raise textindex.Stopped
            done += 1
            if r["root_id"] in dead:
                continue
            root = roots[r["root_id"]]
            path = Path(root["path"]).joinpath(*[p for p in r["folder"].split("/") if p], r["name"])
            now = time.monotonic()
            if progress and now - last_report >= REPORT_SECONDS:
                last_report = now
                progress(done, total, f"{root['name']}：{r['name']}")
            try:
                st = path.stat()
                if st.st_size != r["size"] or st.st_mtime != r["mtime"]:
                    result.changed += 1
                    continue
                ext = (r["ext"] or "").lower()
                if r["tstatus"] == "needs_ocr":
                    # 讀文字時已經有一部分文字（PDF 的文字層、Word 的內文）：辨識補上的接在後面
                    before = textindex.body(conn, r["id"])
                    if ext == "pdf":
                        found = recognize_pdf(path, langs, stop, only_blank=True)
                    else:
                        found = recognize_office(path, langs, stop)
                    found = textindex.clean(found)
                    text = textindex.clean((before + "\n\n" + found) if before and found else (before or found))
                    textindex._store(conn, r["id"], r["size"], r["mtime"], "ocr" if found else "text", text, "ok" if text else "empty")
                else:
                    with open(path, "rb") as fh:
                        data = fh.read()
                    if scope == "scans" and not r["shot"] and textindex.clean(recognize(data, langs, quick=True)).__len__() < QUICK_CHARS:
                        # 一般照片：快速看過沒有字，就不仔細辨識（「所有照片」時會再仔細看）
                        textindex._store(conn, r["id"], r["size"], r["mtime"], "ocr", "", "quick_empty")
                        result.empty += 1
                        found = None
                    else:
                        text = found = textindex.clean(recognize(data, langs))
                        textindex._store(conn, r["id"], r["size"], r["mtime"], "ocr", text, "ok" if text else "empty")
                if found is None:
                    pass
                elif found:
                    result.read += 1
                else:
                    result.empty += 1
            except textindex.Stopped:
                raise
            except OSError as exc:
                if not Path(root["path"]).is_dir():
                    dead.add(r["root_id"])
                    result.interrupted.append(root["name"])
                    continue
                if textindex._health_stop(conn, r["root_id"], exc):  # 讀取錯誤太多：這顆先停，等本人決定
                    dead.add(r["root_id"])
                    result.held.append(root["name"])
                textindex._store(conn, r["id"], r["size"], r["mtime"], "ocr", "", "error", "無法讀取這個檔案")
                result.failed += 1
            except Exception as exc:  # noqa: BLE001
                textindex._store(conn, r["id"], r["size"], r["mtime"], "ocr", "", "error", f"無法辨識：{type(exc).__name__}")
                result.failed += 1
            pending += 1
            if pending >= COMMIT_ROWS or time.monotonic() - last_commit >= COMMIT_SECONDS:
                conn.commit()
                pending, last_commit = 0, time.monotonic()
    except textindex.Stopped:
        result.stopped = True
    conn.commit()
    if progress:
        progress(done, total, "")
    return result


def describe(r: OcrResult) -> str:
    if r.unavailable:
        return "文字辨識只能在 Mac 上使用"
    parts = [f"辨識出 {r.read:,} 個檔案的文字"]
    if r.empty:
        parts.append(f"{r.empty:,} 個沒有找到文字")
    if r.failed:
        parts.append(f"{r.failed:,} 個無法辨識")
    if r.changed:
        parts.append(f"{r.changed:,} 個在掃描後有變動")
    if r.interrupted:
        parts.append("已中斷：" + "、".join(f"「{n}」" for n in r.interrupted) + "，接上後可繼續")
    if r.held:
        parts.append("、".join(f"「{n}」" for n in r.held) + " 可能有狀況，先停下來，等你決定怎麼處理")
    if r.offline:
        parts.append(f"{r.offline:,} 個在沒接上的硬碟")
    return ("已停止。" if r.stopped else "") + "，".join(parts)
