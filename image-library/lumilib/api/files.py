"""硬碟與資料夾裡的項目、開啟與預覽檔案、Spotlight、音樂資訊、壓縮檔內容、顏色標籤。"""

from __future__ import annotations

import mimetypes
from pathlib import Path

from fastapi import Body, HTTPException, Request
from fastapi.responses import FileResponse, Response

from .. import db, fileops
from ..media import MediaError, encode, load_image
from ..server import MAX_IDS


def register(app, ctx):
    cfg = ctx.cfg
    conn = ctx.conn
    jobs = ctx.jobs

    # ---- 資料夾 ----
    @app.get("/api/drives")
    def drives_api(request: Request, detail: bool = False):
        """側邊欄：所有硬碟與各類型的統計。只讀資料庫，硬碟沒接上也回傳。
        detail＝硬碟總覽頁：加上每顆硬碟各類型佔多少，以及已接上但還沒加入目錄的硬碟（只限本機）。"""
        from ..catalog import drives_overview, kinds_overview, labels_overview, new_volumes

        c = conn()
        try:
            snap = jobs().snapshot()
            current = snap.get("current") or {}
            # 好幾顆硬碟同時在掃：每顆都顯示進度
            scanning = [j["scan"] for j in snap.get("active", []) if j.get("kind") in ("scan", "index") and j.get("scan")]
            from ..classify import overview as category_overview
            from ..classify import review_count

            out = {"drives": drives_overview(c, scanning, detail=detail, db_path=cfg.db_path), "kinds": kinds_overview(c),
                   "categories": category_overview(c), "category_review": review_count(c),
                   "labels": labels_overview(c),
                   "pending": c.execute("SELECT COUNT(*) FROM delete_marks").fetchone()[0],
                   "inbox": __import__("lumilib.inbox", fromlist=["count"]).count(c)}  # 待辦：幾件事等你決定
            if detail:
                out["new"] = new_volumes(c) if request.state.local else []
                out["scan_job"] = current.get("id") if current.get("kind") in ("scan", "index") else None
                out["queued"] = [j["id"] for j in snap.get("queued", []) if j["kind"] in ("scan", "index")]
            return out
        finally:
            c.close()

    @app.get("/api/items/position")
    def items_position(root: int, path: str = "", name: str = "", sort: str = "name", desc: bool = False, group: str | None = None):
        """某個名稱的項目在這個資料夾清單上是第幾個（打開資料夾並選好它用）。"""
        from ..catalog import item_position

        c = conn()
        try:
            return {"index": item_position(c, root, path, name, sort, desc, group)}
        finally:
            c.close()

    @app.get("/api/items")
    def items_api(root: int | None = None, path: str = "", kind: str | None = None, label: str | None = None,
                  offset: int = 0, limit: int = 200, sort: str = "name", desc: bool = False, group: str | None = None,
                  category: str | None = None):
        """列表與圖像檢視：只回傳要求的那一段與總數。只讀資料庫，硬碟沒接上也能看。"""
        from ..catalog import items_page

        if root is None and kind is None and label is None and category is None:
            raise HTTPException(400, "請指定要看的資料夾、類型、標籤或分類")
        c = conn()
        try:
            page = items_page(c, root_id=root, path=path, kind=kind, label=label, offset=offset, limit=limit, sort=sort, desc=desc, group=group,
                              category=category)
            if page is None:
                raise HTTPException(404, "找不到這個位置")
            return page
        finally:
            c.close()

    @app.post("/api/items/open")
    def open_item(body: dict = Body(...)):
        """用 Mac 預設的 App 打開檔案，或在 Finder 中顯示（只限本機、硬碟要接著）。只讀取，不修改檔案。"""
        action = "reveal" if body.get("action") == "reveal" else "open"
        c = conn()
        try:
            r = db.get_root(c, int(body["root_id"]))
        finally:
            c.close()
        if r is None:
            raise HTTPException(404, "找不到這個位置")
        try:
            target = fileops.safe_folder(Path(r["path"]), str(body.get("path", "")))
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        if not target.exists():
            raise HTTPException(409, f"請接上「{r['name']}」以開啟這個項目。")
        try:
            fileops.reveal(target, select=action == "reveal")
        except OSError as e:  # 這台電腦沒有可以開啟檔案的程式（例如在沒有桌面的系統上執行）
            raise HTTPException(500, "無法在這台電腦上開啟檔案。") from e
        return {"ok": True}

    @app.post("/api/items/paths")
    def item_paths(body: dict = Body(...)):
        """空白鍵（Mac App）：選到的項目在這台電腦上的完整路徑，交給系統的「快速查看」。
        items＝[{root_id, path}]；硬碟沒接上、檔案不在的回傳 null（畫面改用 App 裡的預覽）。只限本機。"""
        c = conn()
        try:
            roots = {r["id"]: r for r in c.execute("SELECT id, path FROM roots")}
        finally:
            c.close()
        out = []
        for it in (body.get("items") or [])[:200]:
            try:
                r = roots.get(int(it.get("root_id")))
                target = fileops.safe_folder(Path(r["path"]), str(it.get("path", ""))) if r else None
            except (TypeError, ValueError, AttributeError):
                target = None
            out.append(str(target) if target is not None and target.exists() else None)
        return {"paths": out}

    # 快速預覽（空白鍵）：只讀取，硬碟要接著。可以直接播放或顯示的類型才送出原檔，文字檔只讀開頭一段
    PREVIEW_MEDIA = {".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".pdf", ".mp4", ".mov", ".m4v", ".webm",
                     ".jpg", ".jpeg", ".png", ".gif", ".webp"}
    PREVIEW_TEXT = {".txt", ".md", ".csv", ".tsv", ".json", ".log", ".xml", ".html", ".htm", ".css", ".js", ".py", ".srt",
                    ".yml", ".yaml", ".ini", ".conf", ".sh", ".tex"}
    PREVIEW_TEXT_BYTES = 200_000

    def _preview_target(root: int, path: str) -> Path:
        c = conn()
        try:
            r = db.get_root(c, root)
        finally:
            c.close()
        if r is None:
            raise HTTPException(404, "找不到這個位置")
        try:
            target = fileops.safe_folder(Path(r["path"]), path)
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        if not target.is_file():
            raise HTTPException(409, f"請接上「{r['name']}」以預覽這個檔案。")
        return target

    @app.get("/api/items/photo")
    def item_photo(root: int, path: str, size: int = 2048):
        """直接從硬碟讀一張照片做成預覽（還沒進照片圖庫、或從佔比圖打開時用）。只讀取，不在硬碟上留下任何東西。
        HEIC、TIFF、RAW（內嵌預覽）也可以；長邊縮到 size。"""
        from ..media import PHOTO_EXTENSIONS, RAW_EXTENSIONS

        target = _preview_target(root, path)
        ext = target.suffix.lower()
        if ext not in PHOTO_EXTENSIONS and ext not in RAW_EXTENSIONS:
            raise HTTPException(415, "這不是照片")
        side = max(256, min(int(size), 4096))
        try:
            img = load_image(target, "photo", ext in RAW_EXTENSIONS, side)
            data = encode(img, side, quality=85)
        except MediaError as e:
            raise HTTPException(422, str(e)) from e
        return Response(data, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=300"})

    @app.get("/api/items/raw")
    def item_raw(root: int, path: str):
        target = _preview_target(root, path)
        if target.suffix.lower() not in PREVIEW_MEDIA:
            raise HTTPException(415, "這種檔案無法直接預覽")
        return FileResponse(target, media_type=mimetypes.guess_type(target.name)[0] or "application/octet-stream",
                            headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=60"})

    @app.get("/api/items/text")
    def item_text(root: int, path: str):
        target = _preview_target(root, path)
        if target.suffix.lower() not in PREVIEW_TEXT:
            raise HTTPException(415, "這種檔案無法直接預覽")
        with open(target, "rb") as f:
            raw = f.read(PREVIEW_TEXT_BYTES + 1)
        truncated = len(raw) > PREVIEW_TEXT_BYTES
        raw = raw[:PREVIEW_TEXT_BYTES]
        # UTF-16 幾乎任何內容都「解得開」，所以開頭有它的標記才用；其餘依序試常見的中文編碼
        bom16 = raw[:2] in (b"\xff\xfe", b"\xfe\xff")
        for enc in (("utf-16",) if bom16 else ()) + ("utf-8-sig", "big5", "gb18030"):
            try:
                text = raw.decode(enc)
                break
            except UnicodeError:
                continue
        else:
            text = raw.decode("utf-8", errors="replace")
        return {"text": text, "truncated": truncated}

    @app.get("/api/spotlight/items")
    def spotlight_items():
        """Mac App 要放進 Spotlight 的項目（硬碟、智慧資料夾）。索引只存在這台 Mac。"""
        from ..spotlight import payload

        c = conn()
        try:
            return payload(c, bool(cfg.spotlight))
        finally:
            c.close()

    spotlight_state: dict = {}

    @app.post("/api/spotlight/report")
    def spotlight_report(body: dict = Body(...)):
        """Mac App 回報放進 Spotlight 的結果（設定頁顯示，方便知道狀況）。"""
        probe = body.get("probe")
        spotlight_state.update(ok=bool(body.get("ok")), count=int(body.get("count") or 0),
                               error=str(body.get("error") or "")[:300], at=db.now_iso(),
                               # 自我檢查：Spotlight 自己找不找得到 Re'memor 放進去的項目（None＝沒有檢查）
                               probe=int(probe) if isinstance(probe, (int, float)) else None,
                               probe_error=str(body.get("probe_error") or "")[:300], running=bool(body.get("running")))
        return {"ok": True}

    @app.get("/api/spotlight/changes")
    def spotlight_changes(cursor: str = "", limit: int = 500):
        """Mac App 分批來拿：要放進 Spotlight（或拿掉）的項目，只有新增、改過、不在了的。"""
        from .. import spotlight

        c = conn()
        try:
            return spotlight.changes(c, cursor, max(50, min(limit, 2000)), bool(cfg.spotlight), bool(cfg.spotlight_internal))
        except ValueError as e:
            raise HTTPException(400, "cursor 不對") from e
        finally:
            c.close()

    @app.post("/api/spotlight/ack")
    def spotlight_ack(body: dict = Body(...)):
        """Mac App 放好了：記下來，之後只送有變動的。"""
        from .. import spotlight

        c = conn()
        try:
            return {"saved": spotlight.ack(c, body.get("done") or [], body.get("deleted") or [])}
        finally:
            c.close()

    @app.post("/api/spotlight/rebuild")
    def spotlight_rebuild(body: dict = Body(default={})):
        """重新建立 Spotlight 裡 Re'memor 的項目（清掉再全部放一次）。"""
        from .. import spotlight

        spotlight.request_reset()
        return {"ok": True}

    @app.get("/api/spotlight/status")
    def spotlight_status():
        c = conn()
        try:
            from .. import spotlight

            n = c.execute("SELECT COUNT(*) FROM spotlight_sync").fetchone()[0]
            total = spotlight.total(c, bool(cfg.spotlight_internal)) if cfg.spotlight else 0
        finally:
            c.close()
        return {"enabled": bool(cfg.spotlight), "items": n, "total": total, "report": spotlight_state or None}

    @app.get("/api/music")
    def music_info(file: int):
        """音樂的曲名、演出者、專輯（讀文件文字時記下的標籤；硬碟沒接上也看得到）。"""
        from .. import music
        from ..textindex import body

        c = conn()
        try:
            row = c.execute("SELECT t.status FROM file_text t JOIN files f ON f.id = t.file_id WHERE t.file_id = ? AND t.source = 'music' "
                            "AND t.size = f.size AND t.mtime = f.mtime", (int(file),)).fetchone()
            return {"status": row["status"] if row else "todo", "tags": music.parse(body(c, int(file))) if row else {}}
        finally:
            c.close()

    @app.get("/api/archive")
    def archive_listing(file: int, limit: int = 2000):
        """壓縮檔裡有哪些檔案（掃描後記在目錄裡的清單，硬碟沒接上也看得到；沒有解開壓縮檔）。"""
        from .. import archives

        c = conn()
        try:
            row = c.execute("SELECT t.status, t.error, t.body, t.size = f.size AND t.mtime = f.mtime AS fresh FROM files f "
                            "LEFT JOIN file_text t ON t.file_id = f.id WHERE f.id = ?", (int(file),)).fetchone()
        finally:
            c.close()
        if row is None:
            raise HTTPException(404, "找不到這個檔案")
        if row["status"] is None or not row["fresh"]:
            return {"status": "todo", "entries": [], "total": 0}
        if row["status"] != "ok":
            return {"status": row["status"], "message": row["error"] or "", "entries": [], "total": 0}
        import zlib

        text = zlib.decompress(row["body"]).decode("utf-8") if row["body"] else ""
        items = archives.listing(text)
        more = text.rsplit("\n", 1)[-1] if text.endswith("個檔案") else ""
        return {"status": "ok", "entries": items[:max(1, min(limit, 20_000))], "total": len(items), "more": more}

    @app.post("/api/items/label")
    def label_items(body: dict = Body(...)):
        """替檔案與資料夾加上或拿掉顏色標籤。只改目錄資料庫，不寫到硬碟。"""
        from ..catalog import set_labels

        files, folders = body.get("files") or [], body.get("folders") or []
        if len(files) + len(folders) > MAX_IDS:
            raise HTTPException(400, f"一次最多 {MAX_IDS} 個項目")
        c = conn()
        try:
            return {"changed": set_labels(c, files, folders, body.get("label"))}
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()
