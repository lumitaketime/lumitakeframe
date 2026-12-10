"""儲存空間、工作、模型、設定、手機連線、前端 API（從 server.py 拆出來，內容不變）。"""

import os
import sys
import threading
from fastapi import Body, HTTPException, Request
from fastapi.responses import FileResponse, Response
from .. import fileops
from ..analyzer import OllamaUnavailable
from ..config import CONFIG_KEYS
from ..media import exiftool
from ..models import annotated, machine_info, recommend

from .common import MAX_IDS, SETTING_KEYS, WEB_DIR, lan_addresses, qr_svg


def register(app, ctx):
    ai_cache = ctx.ai_cache
    app = ctx.app
    auth = ctx.auth
    bound_host = ctx.bound_host
    cfg = ctx.cfg
    client_factory = ctx.client_factory
    conn = ctx.conn
    jobs = ctx.jobs

    # ---- 儲存空間與模型管理 ----
    @app.get("/api/storage")
    def storage_usage():
        from ..storage import usage

        try:
            ollama = client_factory().installed()
            ollama_ok = True
        except Exception:  # noqa: BLE001
            ollama, ollama_ok = [], False
        c = conn()
        try:
            return {**usage(c, cfg, ollama), "ollama_ok": ollama_ok}
        finally:
            c.close()

    @app.post("/api/storage/clean")
    def storage_clean(body: dict = Body(default={})):
        from ..storage import clean_orphans

        c = conn()
        try:
            return clean_orphans(c, cfg)
        finally:
            c.close()

    @app.post("/api/storage/clear-analysis")
    def storage_clear_analysis(body: dict = Body(default={})):
        from ..storage import clear_analysis

        root_id = body.get("root_id")
        c = conn()
        try:
            return {"cleared": clear_analysis(c, int(root_id) if root_id is not None else None)}
        finally:
            c.close()

    @app.post("/api/storage/models/delete")
    def storage_delete_model(body: dict = Body(...)):
        """刪除任何一種模型：Ollama（視覺、語意、翻譯）、人臉、圖像搜尋。"""
        from ..storage import delete_model_files

        kind, name = str(body.get("kind", "")), str(body.get("name", ""))
        if kind == "ollama":
            client_factory().delete(name)
            return {"ok": True}
        if kind in ("face", "clip", "pet"):
            try:
                return {"ok": True, "freed": delete_model_files(cfg, kind, name)}
            except ValueError as exc:
                raise HTTPException(400, str(exc)) from exc
        raise HTTPException(400, "未知的模型類型")

    @app.post("/api/storage/reveal")
    def storage_reveal(body: dict = Body(default={})):
        fileops.reveal(cfg.home, select=False)
        return {"ok": True}

    @app.post("/api/pick-folder")
    def pick(body: dict = Body(default={})):
        path = fileops.pick_folder()
        return {"path": path}

    # ---- 工作 ----
    @app.get("/api/jobs")
    def job_state():
        return jobs().snapshot()

    @app.post("/api/jobs")
    def start_job(body: dict = Body(...)):
        kind = body.get("kind")
        opts = {k: body[k] for k in ("roots", "folder", "root_id", "album_id", "redo", "retry_failed") if body.get(k) is not None}
        if kind in ("pull", "face_model", "clip_model", "pet_model"):
            opts = {"model": str(body["model"])}
        if kind == "export":
            ids = [int(i) for i in body.get("ids") or []][:MAX_IDS]
            if not ids:
                raise HTTPException(400, "沒有選取照片")
            opts = {"ids": ids, "export": dict(body.get("options") or {})}
        if kind == "exif":
            ids = [int(i) for i in body.get("ids") or []][:MAX_IDS]
            if not ids:
                raise HTTPException(400, "沒有選取照片")
            opts = {"ids": ids, "changes": dict(body.get("changes") or {})}
        if kind == "exif_undo":
            opts = {"batch": int(body.get("batch") or 0)}
        if kind == "quality" and body.get("redo"):
            opts = {"redo": True}
        if kind == "clip_trial":
            from ..clip import CLIP_MODELS, model_installed as clip_installed

            name = str(body.get("model") or "embeddinggemma-2")
            if name not in CLIP_MODELS or not clip_installed(cfg, name):
                raise HTTPException(400, "請先下載要比較的圖像搜尋模型")
            opts = {"model": name, "count": max(50, min(int(body.get("count") or 1000), 5000))}
        return jobs().submit(kind, **opts)

    @app.post("/api/jobs/stop")
    def stop_job(body: dict = Body(default={})):
        job_id = body.get("id")
        return jobs().stop(int(job_id) if job_id is not None else None)

    # ---- 模型與設定 ----
    @app.get("/api/models")
    def models():
        try:
            installed = client_factory().installed()
            error = None
        except OllamaUnavailable as exc:
            installed, error = [], str(exc)
        names = [m["name"] for m in installed]
        machine = machine_info()
        ai_cache["at"] = 0.0  # 模型清單變了，下次重新檢查
        return {
            "ollama_ok": error is None,
            "error": error,
            "installed": installed,
            "machine": machine,
            "picks": recommend(machine["ram_gb"]),
            "recommended": annotated(machine["ram_gb"], names),
            "active": {"vision": cfg.vision_model, "embed": cfg.embed_model, "text": cfg.text_model},
            "ollama_url": cfg.ollama_url,
        }

    @app.post("/api/models/delete")
    def delete_model(body: dict = Body(...)):
        client_factory().delete(str(body["name"]))
        return {"ok": True}

    @app.get("/api/settings")
    def settings():
        from ..analyzer import PROMPTS

        return {**{k: getattr(cfg, k) for k in CONFIG_KEYS},
                "default_prompt": PROMPTS.get(cfg.language, PROMPTS["zh-TW"])}

    @app.post("/api/settings")
    def save_settings(body: dict = Body(...)):
        if "pet_model" in body and body["pet_model"] != cfg.pet_model:
            from ..petid import PET_MODELS
            from ..petid import clear_all as clear_pets

            if body["pet_model"] not in PET_MODELS:
                raise HTTPException(400, "未知的寵物模型")
            c = conn()
            try:
                clear_pets(c, cfg)  # 不同模型的特徵無法比較，換模型就重新辨識
            finally:
                c.close()
        if "face_model" in body and body["face_model"] != cfg.face_model:
            from ..faces import FACE_MODELS, clear_all

            if body["face_model"] not in FACE_MODELS and body["face_model"] != "custom":
                raise HTTPException(400, "未知的人臉模型")
            c = conn()
            try:
                clear_all(c, cfg)
            finally:
                c.close()
        for key, value in body.items():
            if key in SETTING_KEYS:
                cfg.save_setting(key, value)
        return {k: getattr(cfg, k) for k in CONFIG_KEYS}

    # ---- 手機連線 ----
    @app.get("/api/lan")
    def lan(request: Request):
        urls = lan_addresses(cfg.port)
        active = bound_host != "127.0.0.1"
        return {
            "enabled": bool(cfg.lan),
            "active": active,
            "needs_restart": bool(cfg.lan) != active,
            "has_password": auth.has_password,
            "urls": urls,
            "qr": qr_svg(urls[-1]) if urls else None,
            "local": request.state.local,
        }

    @app.post("/api/lan")
    def set_lan(body: dict = Body(...)):
        if body.get("password"):
            auth.set_password(str(body["password"]))
        if "enabled" in body:
            if body["enabled"] and not auth.has_password:
                raise HTTPException(400, "開啟手機連線前請先設定密碼")
            cfg.save_setting("lan", 1 if body["enabled"] else 0)
        return {"enabled": bool(cfg.lan), "has_password": auth.has_password}

    @app.post("/api/open-url")
    def open_url(body: dict = Body(...)):
        """App 視窗裡的外部連結（例如 Ollama 下載頁）改用預設瀏覽器開啟。"""
        url = str(body.get("url", ""))
        if not url.startswith(("https://", "http://")):
            raise HTTPException(400, "只能開啟網址")
        import webbrowser

        webbrowser.open(url)
        return {"ok": True}

    @app.post("/api/restart")
    def restart(body: dict = Body(default={})):
        def later():
            import time

            time.sleep(0.6)
            jobs().close()
            exiftool().close()
            if getattr(sys, "frozen", False):  # Mac App 內打包的執行檔
                os.execv(sys.executable, [sys.executable, *sys.argv[1:]])
            os.execv(sys.executable, [sys.executable, "-m", "lumilib", *sys.argv[1:]])

        threading.Thread(target=later, daemon=True).start()
        return {"ok": True}

    # ---- 前端（PWA） ----
    @app.get("/{full_path:path}")
    def spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(404, "not found")
        index = WEB_DIR / "index.html"
        if full_path:
            target = (WEB_DIR / full_path).resolve()
            if WEB_DIR.resolve() in target.parents and target.is_file():
                cache = "public, max-age=31536000, immutable" if "/assets/" in f"/{full_path}" else "no-cache"
                return FileResponse(target, headers={"Cache-Control": cache})
        if not index.exists():
            return Response("前端尚未建置：請在 image-library/web 執行 pnpm install && pnpm build", media_type="text/plain; charset=utf-8")
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    ctx.delete_model = delete_model
    ctx.models = models
