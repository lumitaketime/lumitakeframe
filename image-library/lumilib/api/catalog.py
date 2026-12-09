"""目錄檔管理：自動備份、還原、舊目錄、重新開始、搬移目錄。"""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

from fastapi import Body, HTTPException

from .. import db


def register(app, ctx):
    cfg = ctx.cfg
    conn = ctx.conn
    jobs = ctx.jobs

    # ---- 目錄檔管理：備份、還原、舊目錄、重新開始 ----
    def _roots() -> list[str]:
        c = conn()
        try:
            return [r["path"] for r in db.list_roots(c)]
        finally:
            c.close()

    def start_backup_timer():
        """每週自動備份：每半小時看一下該不該做（存放位置沒接上就等下次）。"""
        from ..backup import check_dest, due

        def loop():
            time.sleep(60)
            while True:
                try:
                    if cfg.backup_auto and cfg.backup_dir and due(cfg.backup_last):
                        dest, error = check_dest(cfg.backup_dir, cfg.home, _roots())
                        busy = any(j["kind"] in ("backup", "move_catalog") for j in jobs().snapshot()["active"])
                        if dest and not error and not busy:
                            jobs().submit("backup", dest=str(dest), auto=True)
                except Exception:  # noqa: BLE001  自動備份失敗不影響其他功能，下次再試
                    import traceback

                    traceback.print_exc()
                time.sleep(1800)

        threading.Thread(target=loop, daemon=True, name="rememor-backup").start()

    def start_model_timer():
        """每週檢查新的 AI 模型（設定裡可以關）：開 App 兩分鐘後看一次該不該檢查，之後每六小時看一次。"""
        from .. import modelfeed

        def loop():
            time.sleep(120)
            while True:
                try:
                    if cfg.model_check:
                        c = conn()
                        try:
                            if modelfeed.due(modelfeed.load_state(c)):
                                modelfeed.check(c, cfg.home)
                        finally:
                            c.close()
                except Exception:  # noqa: BLE001  檢查失敗不影響其他功能，下次再試
                    import traceback

                    traceback.print_exc()
                time.sleep(6 * 3600)

        threading.Thread(target=loop, daemon=True, name="rememor-models").start()

    def _backup_state() -> dict:
        from ..backup import PENDING, check_dest, list_backups, old_copies
        from ..location import anchor

        dest, error = check_dest(cfg.backup_dir, cfg.home, _roots()) if cfg.backup_dir else (None, "")
        pending = None
        try:
            pending = json.loads((cfg.home / PENDING).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        return {"dir": cfg.backup_dir or None, "dir_ok": bool(dest), "dir_error": error, "auto": bool(cfg.backup_auto),
                "keep": int(cfg.backup_keep or 4), "last": cfg.backup_last or None,
                "backups": list_backups(dest) if dest else [], "old_copies": old_copies(anchor(), cfg.home), "pending": pending}

    @app.get("/api/catalog/backups")
    def catalog_backups():
        """備份的存放位置、已有的備份、搬移後留下的舊目錄。"""
        return _backup_state()

    @app.post("/api/catalog/backup/dir")
    def catalog_backup_dir(body: dict = Body(...)):
        """選存放備份的位置（不能在被掃描的資料夾裡）。"""
        from ..backup import check_dest

        dest, error = check_dest(str(body.get("path") or ""), cfg.home, _roots())
        if error:
            raise HTTPException(400, error)
        cfg.save_setting("backup_dir", str(dest))
        return _backup_state()

    @app.post("/api/catalog/backup")
    def catalog_backup(body: dict = Body(default={})):
        """立即備份一份到存放位置。"""
        from ..backup import check_dest

        if not cfg.backup_dir:
            raise HTTPException(400, "請先選存放備份的位置。")
        dest, error = check_dest(cfg.backup_dir, cfg.home, _roots())
        if error:
            raise HTTPException(400, error)
        return jobs().submit("backup", dest=str(dest), auto=False)

    @app.post("/api/catalog/restore")
    def catalog_restore(body: dict = Body(...)):
        """還原：先檢查備份、解出來，重新開啟時改用它（目前這份收進「還原前的目錄」，不刪除）。"""
        from ..backup import BackupError, check_dest, list_backups, prepare_restore

        dest, _ = check_dest(cfg.backup_dir, cfg.home, _roots()) if cfg.backup_dir else (None, "")
        path = str(body.get("path") or "")
        if path not in {b["path"] for b in list_backups(dest)}:
            raise HTTPException(400, "找不到這份備份。")
        try:
            m = prepare_restore(cfg.home, Path(path))
        except BackupError as e:
            raise HTTPException(400, str(e)) from e
        jobs().stop_disk_work(timeout=30)
        app.state.restart_later(1.0)
        return {"ok": True, "manifest": m}

    @app.post("/api/catalog/reset")
    def catalog_reset(body: dict = Body(...)):
        """刪除整份目錄、從頭開始：重新開啟時把資料庫與縮圖移到垃圾桶（設定與模型保留）。要帶 confirm。"""
        from ..backup import prepare_reset

        if body.get("confirm") is not True:
            raise HTTPException(400, "需要確認")
        jobs().stop_disk_work(timeout=30)
        prepare_reset(cfg.home)
        app.state.restart_later(1.0)
        return {"ok": True}

    @app.post("/api/catalog/old/trash")
    def catalog_old_trash(body: dict = Body(...)):
        """把搬移、還原後留下的舊目錄移到垃圾桶（只接受 Re'memor 自己留下的那幾份）。"""
        from ..backup import BackupError, trash_old_copy
        from ..location import anchor

        try:
            freed = trash_old_copy(anchor(), cfg.home, str(body.get("path") or ""))
        except BackupError as e:
            raise HTTPException(400, str(e)) from e
        return {"ok": True, "freed": freed}

    def _move_target(path: str):
        from ..location import check_target

        c = conn()
        try:
            roots = [r["path"] for r in db.list_roots(c)]
        finally:
            c.close()
        return check_target(path, cfg.home, roots)

    @app.post("/api/catalog/location/check")
    def catalog_check(body: dict = Body(...)):
        target, error = _move_target(str(body.get("path") or ""))
        return {"target": str(target) if target else None, "error": error}

    @app.post("/api/catalog/move")
    def catalog_move(body: dict = Body(...)):
        """把目錄搬到另一個位置（複製、確認完整後才改用；原本那份不刪除）。搬好後自動重新啟動。"""
        if jobs().snapshot()["active"]:
            raise HTTPException(409, "有工作正在進行。請等它完成或停止後再搬移目錄。")
        target, error = _move_target(str(body.get("path") or ""))
        if error:
            raise HTTPException(400, error)
        return jobs().submit("move_catalog", dest=str(target))

    ctx._roots = _roots
    ctx.start_backup_timer = start_backup_timer
    ctx.start_model_timer = start_model_timer
