"""掃描進度、搜尋所有硬碟、語意搜尋與文字索引狀態、智慧資料夾、空間用量。"""

from __future__ import annotations

from fastapi import Body, HTTPException

from ..models import annotated, machine_info, same_model


def register(app, ctx):
    cfg = ctx.cfg
    client_factory = ctx.client_factory
    conn = ctx.conn
    jobs = ctx.jobs

    # ---- 掃描進度：進行中的工作與存在資料庫裡的紀錄 ----
    @app.get("/api/activity")
    def activity():
        snap = jobs().snapshot()
        history = jobs().history()
        # 暫停中的工作放在「現在」那一區（按「繼續」接著做）；同一顆硬碟之後又掃過的就不再列
        paused = [h for h in history if h["state"] == "paused"]
        return {"active": [j for j in [snap.get("current"), *[a for a in snap.get("active", []) if a.get("id") != (snap.get("current") or {}).get("id")]] if j],
                "queued": snap.get("queued", []), "paused": paused, "history": [h for h in history if h["state"] != "paused"],
                "scan_parallel": jobs().scan_limit()}

    @app.post("/api/activity/resume")
    def activity_resume(body: dict = Body(...)):
        try:
            jobs().resume(int(body.get("id") or 0))
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        return {"ok": True}

    # ---- 搜尋所有硬碟上的檔案（檔名、內容、文字辨識、照片描述）與智慧資料夾 ----
    @app.get("/api/find")
    def find_api(q: str = "", root: int | None = None, path: str = "", kind: str | None = None, year: int | None = None,
                 size: str | None = None, drive: int | None = None, offset: int = 0, limit: int = 50,
                 when: str | None = None, ext: str | None = None, sort: str = "relevance", facets: bool = False,
                 dtype: str | None = None):
        from ..find import find

        c = conn()
        try:
            meaning = None
            if cfg.doc_semantic:
                from .. import semantic

                client, model = client_factory(), semantic.model_of(cfg)
                meaning = lambda text: semantic.nearest(c, client, model, text)  # noqa: E731
            return find(c, q, root=root, path=path, kind=kind or None, year=year, size=size or None, drive=drive,
                        offset=max(0, offset), limit=max(1, min(200, limit)), meaning=meaning,
                        when=when or None, ext=ext or None, sort=sort or "relevance", facets=facets, dtype=dtype or None)
        finally:
            c.close()

    @app.get("/api/semantic/status")
    def semantic_status():
        """用意思找文件：開了沒、模型下載了沒、還有幾份文件要建立索引。"""
        from .. import semantic

        model = semantic.model_of(cfg)
        c = conn()
        try:
            p = semantic.plan(c, model)
        finally:
            c.close()
        client = client_factory()
        try:
            names = client.list_models()
            ollama_ok = True
        except Exception:  # noqa: BLE001
            names, ollama_ok = [], False
        info = next((m for m in annotated(machine_info()["ram_gb"], names) if same_model(m["name"], model)), None)
        return {"enabled": bool(cfg.doc_semantic), "model": model, "ollama": ollama_ok,
                "model_ready": any(same_model(model, n) for n in names), "size_gb": info["size_gb"] if info else None, **p}

    @app.post("/api/semantic/reset")
    def semantic_reset(body: dict = Body(default={})):
        from .. import semantic

        c = conn()
        try:
            return {"removed": semantic.reset(c)}
        finally:
            c.close()

    @app.get("/api/text/status")
    def text_status():
        """還有多少文件要讀、多少要辨識（搜尋頁與設定頁顯示）。"""
        from ..ocr import ocr_plan
        from ..textindex import extract_plan

        c = conn()
        try:
            from ..textindex import index_bytes

            return {"extract": extract_plan(c), "ocr": ocr_plan(c, cfg.ocr_scope), "bytes": index_bytes(c),
                    "languages": cfg.ocr_languages}
        finally:
            c.close()

    @app.post("/api/text/reset")
    def text_reset(body: dict = Body(default={})):
        """清除 Re'memor 自己存的文件文字與索引（不碰硬碟上的檔案），之後按「讀取文件文字」重新讀。"""
        from ..textindex import reset

        if not body.get("confirm"):
            raise HTTPException(400, "需要確認")
        if jobs().snapshot()["active"] and any(j["kind"] in ("extract", "ocr") for j in jobs().snapshot()["active"]):
            raise HTTPException(409, "正在讀取文件文字，請先停止再重新讀取")
        c = conn()
        try:
            return {"cleared": reset(c, ocr_only=bool(body.get("ocr_only")))}
        finally:
            c.close()

    @app.get("/api/smart-folders")
    def smart_list():
        from ..find import smart_folders

        c = conn()
        try:
            return smart_folders(c)
        finally:
            c.close()

    @app.post("/api/smart-folders")
    def smart_save(body: dict = Body(...)):
        from ..find import save_smart_folder

        c = conn()
        try:
            return {"id": save_smart_folder(c, str(body.get("name") or ""), body.get("query") or {})}
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()

    @app.delete("/api/smart-folders/{folder_id:int}")
    def smart_delete(folder_id: int):
        from ..find import delete_smart_folder

        c = conn()
        try:
            delete_smart_folder(c, folder_id)
            return {"ok": True}
        finally:
            c.close()

    @app.get("/api/usage")
    def usage_api(root: int, path: str = ""):
        """佔比圖（方塊圖、環狀圖）：目前層與下一層的大小。只讀資料庫。"""
        from ..catalog import usage_map

        c = conn()
        try:
            data = usage_map(c, root, path)
            if data is None:
                raise HTTPException(404, "找不到這個資料夾")
            return data
        finally:
            c.close()
