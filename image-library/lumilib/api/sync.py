"""與其他 Mac 同步（加密的同步檔）。"""

from __future__ import annotations

import threading
import time
from pathlib import Path

from fastapi import Body, HTTPException

from .. import fileops


def register(app, ctx):
    cfg = ctx.cfg
    conn = ctx.conn
    jobs = ctx.jobs

    def _roots(*args, **kwargs):  # 定義在後面註冊的檔案裡：呼叫時才去拿
        return ctx._roots(*args, **kwargs)

    # ---- 與其他 Mac 同步（加密的同步檔：雲端資料夾自動同步、匯出／匯入一個檔案） ----
    sync_timer = {"sig": None, "checked": 0.0, "tried": None, "tried_at": 0.0}

    def start_sync_timer():
        """打開「與其他 Mac 同步」時：每分鐘看一下雲端資料夾裡有沒有別台的新同步檔；這台的目錄有變時（最多十分鐘一次）更新自己的。
        正在掃描時先不合併（等掃描完）。只看檔案大小與時間，不用解開。"""
        def loop():
            time.sleep(90)
            while True:
                try:
                    sync_tick()
                except Exception:  # noqa: BLE001  自動同步失敗不影響其他功能，下次再試
                    import traceback

                    traceback.print_exc()
                time.sleep(60)

        threading.Thread(target=loop, daemon=True, name="rememor-sync").start()

    def sync_tick() -> str | None:

        from .. import sync
        from ..location import anchor

        if not (cfg.sync_enabled and cfg.sync_folder):
            return None
        folder = Path(cfg.sync_folder)
        base = anchor()
        if not folder.is_dir() or not sync.load_key(base):
            return None
        snap = jobs().snapshot()
        if any(j["kind"].startswith("sync") or j["lane"] == "scan" or j["kind"] == "move_catalog" for j in snap["active"]):
            return None
        me = sync.machine(base)
        c = conn()
        try:
            pending = sync.pending_peers(c, folder, me["id"])
            if pending:
                stamps = tuple(sync._stamp(p) for p in pending)
                # 同一份同步檔合併失敗（例如密碼不一樣）：半小時後再試，不要每分鐘重來
                if stamps != sync_timer["tried"] or time.monotonic() - sync_timer["tried_at"] > 1800:
                    sync_timer.update(tried=stamps, tried_at=time.monotonic())
                    jobs().submit("sync", auto=True)
                    return "import"
                return None
            own = folder / sync.DIRNAME / me["id"] / sync.MANIFEST
            if own.exists() and time.monotonic() - sync_timer["checked"] < 600:
                return None
            sync_timer["checked"] = time.monotonic()
            sig = sync.state_signature(c)
            if sig != sync_timer["sig"] or not own.exists():
                sync_timer["sig"] = sig
                jobs().submit("sync", auto=True)
                return "export"
            return None
        finally:
            c.close()

    def _sync_state() -> dict:
        from .. import sync
        from ..location import anchor

        base = anchor()
        folder, error = (sync.check_folder(cfg.sync_folder, cfg.home, _roots()) if cfg.sync_folder else (None, ""))
        c = conn()
        try:
            st = sync.status(c, base, str(folder or ""))
            waiting = c.execute("SELECT COUNT(*) FROM sync_waiting").fetchone()[0]
        finally:
            c.close()
        busy = [j for j in jobs().snapshot()["active"] if j["kind"] in ("sync", "sync_export", "sync_import")]
        return {**st, "enabled": bool(cfg.sync_enabled), "folder": cfg.sync_folder or None, "folder_ok": bool(folder),
                "folder_error": error, "provider": sync.provider(cfg.sync_folder) if cfg.sync_folder else None,
                "suggestions": sync.suggestions(), "waiting": waiting, "busy": busy[0] if busy else None}

    @app.get("/api/sync")
    def sync_state():
        """同步的狀態：這台的名稱、有沒有設同步密碼、雲端資料夾、合併過的 Mac、等你選的項目。"""
        return _sync_state()

    @app.post("/api/sync/password")
    def sync_password(body: dict = Body(...)):
        """設定（或更改）同步密碼。雲端資料夾裡已經有另一台的同步檔時，要和那台設一樣的密碼。"""
        import base64

        from .. import sync
        from ..location import anchor

        base = anchor()
        me = sync.machine(base)
        password = str(body.get("password") or "")
        folder = Path(cfg.sync_folder) if cfg.sync_folder and Path(cfg.sync_folder).is_dir() else None
        head = sync.peer_header(folder, me["id"]) if folder else None
        salt = None
        if head:
            salt = base64.b64decode(head["salt"])
            if len(password) >= 8 and sync.kid(sync.derive(password, salt)) != head.get("kid"):
                raise HTTPException(400, "和另一台 Mac 設的同步密碼不一樣。兩台要用同一組同步密碼，才打得開彼此的同步檔。")
        elif body.get("salt_from") == "keep" and sync.load_key(base):
            salt = sync.load_key(base)[0]
        old = sync.load_key(base)
        try:
            new_kid = sync.set_password(base, password, salt)
        except sync.SyncError as e:
            raise HTTPException(400, str(e)) from e
        if old and sync.kid(old[1]) != new_kid:
            c = conn()
            try:
                sync.reset_own(c, folder, me["id"])
            finally:
                c.close()
        sync_timer["sig"] = None
        return _sync_state()

    @app.post("/api/sync/pick-folder")
    def sync_pick_folder():
        """跳出「選擇資料夾」視窗選雲端資料夾。"""
        return {"path": fileops.pick_folder("sync")}

    @app.post("/api/sync/folder")
    def sync_folder(body: dict = Body(...)):
        """選同步用的雲端資料夾（不能在被掃描的資料夾裡）。選好就開始同步。"""
        from .. import sync

        folder, error = sync.check_folder(str(body.get("path") or ""), cfg.home, _roots())
        if error:
            raise HTTPException(400, error)
        cfg.save_setting("sync_folder", str(folder))
        cfg.save_setting("sync_enabled", 1)
        sync_timer.update(sig=None, checked=0.0, tried=None)
        from ..location import anchor

        if sync.load_key(anchor()):
            jobs().submit("sync", auto=False)  # 選好就先同步一次（合併別台的、放上這台的）
        return _sync_state()

    @app.post("/api/sync/enable")
    def sync_enable(body: dict = Body(...)):
        cfg.save_setting("sync_enabled", 1 if body.get("enabled") else 0)
        sync_timer.update(sig=None, checked=0.0, tried=None)
        return _sync_state()

    @app.post("/api/sync/now")
    def sync_now():
        """立即同步：先合併別台的新同步檔，再更新這台的。"""
        from .. import sync
        from ..location import anchor

        if not cfg.sync_folder:
            raise HTTPException(400, "請先選同步用的雲端資料夾。")
        if not sync.load_key(anchor()):
            raise HTTPException(400, "請先設定同步密碼。")
        sync_timer["checked"] = 0.0
        return jobs().submit("sync", auto=False)

    @app.post("/api/sync/export")
    def sync_export(body: dict = Body(default={})):
        """匯出成一個同步檔（用 AirDrop 或隨身碟帶到另一台 Mac）。沒有指定位置時跳出「選擇資料夾」視窗。"""
        from .. import sync
        from ..location import anchor

        if not sync.load_key(anchor()):
            raise HTTPException(400, "請先設定同步密碼。")
        dest = str(body.get("dir") or "") or fileops.pick_folder("sync_export")
        if not dest:
            return {"cancelled": True}
        folder, error = sync.check_folder(dest, cfg.home, _roots())
        if error:
            raise HTTPException(400, error)
        return {"jobs": jobs().submit("sync_export", dest=str(folder), target=folder.name)}

    @app.post("/api/sync/open")
    def sync_open(body: dict = Body(default={})):
        """選一個同步檔、解開，先看合併後會有什麼變動（還不合併）。要密碼時回 need_password。"""
        from .. import sync
        from ..location import anchor

        path = str(body.get("path") or "") or fileops.pick_file("選擇另一台 Mac 匯出的同步檔（.rememor-sync）")
        if not path:
            return {"cancelled": True}
        if not Path(path).is_file():
            raise HTTPException(400, "找不到這個檔案。")
        base = anchor()
        try:
            src = sync.open_file(cfg.home, base, Path(path), str(body.get("password") or "") or None)
        except sync.NeedPassword as e:
            return {"need_password": True, "path": path, "message": str(e), "has_key": sync.load_key(base) is not None,
                    "wrong": bool(body.get("password"))}
        except sync.SyncError as e:
            raise HTTPException(400, str(e)) from e
        c = conn()
        try:
            info = sync.preview(c, base, src)
        except sync.SyncError as e:
            src.cleanup()
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()
        return {"token": sync.remember(src), "preview": info, "name": Path(path).name}

    @app.post("/api/sync/import")
    def sync_import(body: dict = Body(...)):
        """本人看過預覽、按下「合併」：在背景合併（合併前先備份目錄）。"""
        token = str(body.get("token") or "")
        if not token:
            raise HTTPException(400, "請重新選擇同步檔。")
        return jobs().submit("sync_import", token=token, target=str(body.get("name") or "") or None)

    @app.post("/api/sync/cancel")
    def sync_cancel(body: dict = Body(...)):
        from .. import sync

        sync.drop(str(body.get("token") or ""))
        return {"ok": True}

    @app.get("/api/sync/conflicts")
    def sync_conflicts():
        """兩台都改過、改得不一樣的項目（選之前保留這台的）。"""
        from .. import sync

        c = conn()
        try:
            return {"items": sync.conflicts(c), "categories": {r[0]: r[1] for r in c.execute("SELECT key, name FROM categories")}}
        finally:
            c.close()

    @app.post("/api/sync/resolve")
    def sync_resolve(body: dict = Body(...)):
        """本人選好了：{key: "local" | "remote"}。選好的下次同步時會帶到另一台。"""
        from .. import sync

        choices = {str(k): str(v) for k, v in (body.get("choices") or {}).items()}
        c = conn()
        try:
            done = sync.resolve(c, choices)
            items = sync.conflicts(c)
        finally:
            c.close()
        sync_timer["sig"] = None
        return {"done": done, "items": items}

    ctx.start_sync_timer = start_sync_timer
