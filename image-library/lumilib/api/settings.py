"""AI 模型與設定、手機連線、Wi-Fi 分享連結、結束與重新啟動、目錄位置。"""

from __future__ import annotations

import os
import shutil
import sys
import threading
import time
from pathlib import Path

from fastapi import Body, HTTPException, Request

from .. import fileops
from ..analyzer import OllamaUnavailable
from ..config import CONFIG_KEYS
from ..media import exiftool
from ..models import annotated, auto_vision, machine_info, recommend, recommend_assistant, vision_model
from ..server import SECRET_KEYS, SETTING_KEYS, lan_addresses, qr_svg


def register(app, ctx):
    ai_cache = ctx.ai_cache
    auth = ctx.auth
    bound_host = ctx.bound_host
    cfg = ctx.cfg
    client_factory = ctx.client_factory
    conn = ctx.conn
    jobs = ctx.jobs
    state = ctx.state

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
        from .. import modelfeed

        c = conn()
        try:
            feed_state = modelfeed.load_state(c)
        finally:
            c.close()
        return {
            "ollama_ok": error is None,
            "error": error,
            "installed": installed,
            "machine": machine,
            "picks": recommend(machine["ram_gb"]),
            "recommended": annotated(machine["ram_gb"], names, feed_state.get("live_sizes")),
            "feed": modelfeed.public(feed_state, machine["ram_gb"], names, bool(cfg.model_check)),
            "assistant_pick": recommend_assistant(machine["ram_gb"]),
            # vision_pick：選「自動」時現在會用哪一個（已下載、這台跑得動、品質最好的）
            "active": {"vision": vision_model(cfg, names), "vision_auto": not cfg.vision_model,
                       "vision_pick": auto_vision(names, machine["ram_gb"]), "embed": cfg.embed_model, "text": cfg.text_model},
            "ollama_url": cfg.ollama_url,
        }

    @app.post("/api/models/check")
    def models_check():
        """立即檢查新的 AI 模型（只下載公開的模型清單）。連不上時回傳原因，原本的清單照常可用。"""
        from .. import modelfeed

        c = conn()
        try:
            st = modelfeed.check(c, cfg.home)
        finally:
            c.close()
        return {"ok": st.get("ok"), "errors": st.get("errors") or []}

    @app.post("/api/models/seen")
    def models_seen():
        """本人看過新模型清單了：不再提醒同一批"""
        from .. import modelfeed

        c = conn()
        try:
            modelfeed.mark_seen(c)
        finally:
            c.close()
        return {"ok": True}

    @app.post("/api/models/delete")
    def delete_model(body: dict = Body(...)):
        client_factory().delete(str(body["name"]))
        return {"ok": True}

    @app.get("/api/settings")
    def settings():
        from ..analyzer import PROMPTS

        return {**public_settings(), "default_prompt": PROMPTS.get(cfg.language, PROMPTS["zh-TW"])}

    @app.post("/api/settings")
    def save_settings(body: dict = Body(...)):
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
            if key in SECRET_KEYS and not value and not body.get("clear_" + key):
                continue  # 空白＝沒有改金鑰（介面不會拿到原本的金鑰）
            if key in ("assistant_permission", "scan_parallel"):
                try:
                    value = max(1, min(4, int(value)))
                except (TypeError, ValueError):
                    continue
            if key == "backup_keep":
                try:
                    value = max(1, min(52, int(value)))
                except (TypeError, ValueError):
                    continue
            if key in SETTING_KEYS:
                cfg.save_setting(key, value)
        if "lang_packs" in body:
            # 語言包：文字辨識的語言跟著改；斷詞規則變了就在背景重建搜尋索引（從已經讀好的文字重算，不讀硬碟）
            from .. import lang
            from ..textindex import index_current

            packs = lang.parse(body["lang_packs"])
            cfg.save_setting("lang_packs", ",".join(packs))
            cfg.save_setting("ocr_languages", lang.ocr_languages(packs))
            lang.configure(packs)
            c = conn()
            try:
                stale = not index_current(c)
            finally:
                c.close()
            if stale:
                jobs().submit("reindex_text")
        if "scan_parallel" in body:
            with jobs().wake:
                jobs().wake.notify_all()  # 可以多掃幾顆了：排隊中的掃描馬上開始
        if "spotlight" in body or "spotlight_internal" in body:
            from .. import spotlight

            spotlight.changed()  # 打開或關掉：下一次同步時放進去或全部拿掉
        return public_settings()

    def public_settings() -> dict:
        """設定值；API 金鑰不回傳，只說有沒有設定。"""
        out = {k: getattr(cfg, k) for k in CONFIG_KEYS if k not in SECRET_KEYS}
        for k in SECRET_KEYS:
            out[k + "_set"] = bool(getattr(cfg, k))
        from ..models import assistant_model

        out["assistant_model_effective"] = assistant_model(cfg)
        out["vision_model_effective"] = vision_model(cfg)  # 空白＝自動時，實際用的是哪一個
        return out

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

    # ---- 用 Wi-Fi 連結分享 ----
    def share_links():
        if "share" not in state:
            from ..sharelink import ShareLinks

            state["share"] = ShareLinks()
        return state["share"]

    @app.get("/api/share/links")
    def share_list():
        """目前有效的分享連結（還沒建立過就是空的，不會開服務）"""
        return {"links": share_links().list() if "share" in state else []}

    @app.post("/api/share/links")
    def share_create(body: dict = Body(...)):
        """用 Wi-Fi 連結分享選到的檔案：items＝[{root_id, path}]，hours＝1 或 24。
        只分享目錄裡找得到、硬碟接著的檔案（資料夾略過）；只讀，不修改硬碟。只限本機。"""
        from ..sharelink import HOURS, MAX_FILES, qr_for

        c = conn()
        try:
            roots = {r["id"]: r for r in c.execute("SELECT id, path FROM roots")}
        finally:
            c.close()
        files, skipped, folders = [], 0, 0
        for it in (body.get("items") or [])[:MAX_FILES]:
            try:
                r = roots.get(int(it.get("root_id")))
                target = fileops.safe_folder(Path(r["path"]), str(it.get("path", ""))) if r else None
            except (TypeError, ValueError, AttributeError):
                target = None
            if target is not None and target.is_dir():
                folders += 1
            elif target is not None and target.is_file():
                files.append({"name": target.name, "path": str(target), "size": target.stat().st_size})
            else:
                skipped += 1
        if not files:
            raise HTTPException(400, "資料夾不能用連結分享，請選資料夾裡的檔案。" if folders and not skipped
                                else "選到的檔案目前拿不到，請先接上硬碟。")
        hours = int(body.get("hours") or 1)
        link = share_links().create(files, hours if hours in HOURS else 1)
        link["qr"] = qr_for(link["url"]) if link["url"] else None
        link["skipped"] = skipped
        link["folders"] = folders
        return link

    @app.post("/api/share/revoke")
    def share_revoke(body: dict = Body(...)):
        """停止分享：token＝某一個連結；all＝全部"""
        if "share" not in state:
            return {"stopped": 0}
        return {"stopped": share_links().revoke(None if body.get("all") else str(body.get("token") or ""))}

    @app.post("/api/open-url")
    def open_url(body: dict = Body(...)):
        """App 視窗裡的外部連結（例如 Ollama 下載頁）改用預設瀏覽器開啟。"""
        url = str(body.get("url", ""))
        if not url.startswith(("https://", "http://")):
            raise HTTPException(400, "只能開啟網址")
        import webbrowser

        webbrowser.open(url)
        return {"ok": True}

    @app.post("/api/shutdown")
    def shutdown(body: dict = Body(default={})):
        """結束這個 Re'memor（只接受這台電腦自己的請求）：更新後啟動新版時，請舊版讓出連接埠。
        背景工作會先停下並記錄，下次可以接著做。"""
        import signal

        def later():
            time.sleep(0.3)
            os.kill(os.getpid(), signal.SIGTERM)

        threading.Thread(target=later, daemon=True).start()
        return {"ok": True}

    def restart_later(delay: float = 0.6):
        def later():
            import time

            time.sleep(delay)
            jobs().close()
            exiftool().close()
            if getattr(sys, "frozen", False):  # Mac App 內打包的執行檔
                os.execv(sys.executable, [sys.executable, *sys.argv[1:]])
            os.execv(sys.executable, [sys.executable, "-m", "lumilib", *sys.argv[1:]])

        threading.Thread(target=later, daemon=True).start()

    app.state.restart_later = restart_later

    @app.post("/api/restart")
    def restart(body: dict = Body(default={})):
        restart_later()
        return {"ok": True}

    # ---- 目錄放在哪裡 ----
    @app.get("/api/catalog/location")
    def catalog_location():
        from ..location import anchor, folder_size, pointed

        size, files = folder_size(cfg.home)
        base = anchor()
        old = base if pointed(base) is not None and (base / "library.db").exists() else None
        if old is None and base.is_dir():  # 搬回來時收起來的那份
            stashed = sorted(p for p in base.iterdir() if p.is_dir() and p.name.startswith("舊的目錄 "))
            old = stashed[-1] if stashed else None
        return {"home": str(cfg.home), "default": str(base), "moved": pointed(base) is not None, "bytes": size, "files": files,
                "free": shutil.disk_usage(cfg.home).free, "old_copy": str(old) if old else None}
