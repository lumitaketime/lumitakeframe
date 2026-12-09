"""重複的檔案與資料夾、待刪除（只在本人按下確認後清理）。"""

from __future__ import annotations

from fastapi import Body, HTTPException

from .. import fileops


def register(app, ctx):
    cfg = ctx.cfg
    conn = ctx.conn

    # ---- 重複項目：內容完全相同的檔案與資料夾（這裡只查詢，不刪除任何東西）----
    @app.get("/api/dupes/summary")
    def dupes_summary():
        from ..dupes import compare_plan, duplicate_files, duplicate_folders

        c = conn()
        try:
            folders = duplicate_folders(c, limit=0)
            files = duplicate_files(c, limit=0, db_path=cfg.db_path)
            waiting = duplicate_files(c, limit=0, pending=True, db_path=cfg.db_path)
            return {
                "plan": compare_plan(c, cfg.db_path),
                "folders": {"total": folders["total"], "confirmed": folders["confirmed"], "releasable": folders["releasable"]},
                "files": {"confirmed": files["total"], "releasable": files["releasable"],
                          "pending": waiting["total"], "pending_releasable": waiting["pending_releasable"]},
            }
        finally:
            c.close()

    @app.get("/api/dupes/folders")
    def dupes_folders(offset: int = 0, limit: int = 100):
        from ..dupes import duplicate_folders

        c = conn()
        try:
            return duplicate_folders(c, max(0, offset), max(1, min(200, limit)))
        finally:
            c.close()

    @app.get("/api/dupes/files")
    def dupes_files(offset: int = 0, limit: int = 100, pending: bool = False):
        from ..dupes import duplicate_files

        c = conn()
        try:
            return duplicate_files(c, max(0, offset), max(1, min(200, limit)), pending=pending, db_path=cfg.db_path)
        finally:
            c.close()

    # ---- 待刪除：標記只寫資料庫；清理只在使用者按下確認後執行，而且只限這台 Mac ----
    @app.post("/api/dupes/mark")
    def dupes_mark(body: dict = Body(...)):
        from .. import pending

        c = conn()
        try:
            return {"marked": pending.mark(c, str(body.get("kind")), body.get("keep") or [], body.get("remove") or [])}
        except pending.MarkError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()

    @app.post("/api/dupes/unmark")
    def dupes_unmark(body: dict = Body(...)):
        from .. import pending

        c = conn()
        try:
            return {"unmarked": pending.unmark(c, body.get("ids") or [])}
        finally:
            c.close()

    @app.get("/api/pending")
    def pending_list():
        from .. import pending

        c = conn()
        try:
            return pending.listing(c)
        finally:
            c.close()

    @app.post("/api/pending/trash")
    def pending_trash(body: dict = Body(...)):
        """把標記的項目移到垃圾桶。只有使用者在介面上確認時才會呼叫；逐項再驗證一次，不符的跳過。"""
        from .. import pending

        if body.get("confirm") is not True:
            raise HTTPException(400, "需要本人確認")
        c = conn()
        try:
            return pending.clean(c, body.get("ids") or [])
        finally:
            c.close()

    @app.post("/api/pending/export")
    def pending_export(body: dict = Body(...)):
        from .. import pending

        c = conn()
        try:
            out = pending.export_list(c, cfg.home, str(body.get("drive") or ""))
        except pending.MarkError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()
        try:
            fileops.reveal(out, select=True)
        except OSError:
            pass
        return {"path": str(out)}
