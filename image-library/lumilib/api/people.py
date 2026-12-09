"""人物（人臉辨識）、AI 讀懂文件的狀態、文件封面、圖像搜尋與人臉模型。"""

from __future__ import annotations

from fastapi import Body, HTTPException
from fastapi.responses import FileResponse

from ..analyzer import OllamaUnavailable
from ..models import doc_suggest
from ..search import summarize
from ..server import MAX_IDS


def register(app, ctx):
    cfg = ctx.cfg
    client_factory = ctx.client_factory
    conn = ctx.conn
    jobs = ctx.jobs
    memo = ctx.memo

    # ---- 人物（人臉辨識） ----
    @app.get("/api/people")
    @memo(600, warm=True)
    def people(all: int = 0):
        from ..faces import list_persons

        c = conn()
        try:
            return list_persons(c, include_hidden=bool(all))
        finally:
            c.close()

    @app.get("/api/people/{person_id:int}")
    def person(person_id: int):
        from ..faces import list_persons

        c = conn()
        try:
            info = next((p for p in list_persons(c, include_hidden=True) if p["id"] == person_id), None)
            if info is None:
                raise HTTPException(404, "找不到這個人物")
            rows = c.execute(
                "SELECT DISTINCT i.* FROM images i JOIN faces f ON f.image_id = i.id "
                "WHERE f.person_id = ? AND i.status = 'ok' ORDER BY i.sort_at DESC, i.id DESC",
                (person_id,),
            ).fetchall()
            return {**info, "assets": [summarize(r) for r in rows]}
        finally:
            c.close()

    @app.get("/api/people/{person_id:int}/faces")
    def person_faces(person_id: int, limit: int = 600):
        """選封面用：這個人物的每一張臉（清楚的排前面）。"""
        c = conn()
        try:
            rows = c.execute(
                "SELECT f.id, f.image_id, f.score, i.sort_at FROM faces f JOIN images i ON i.id = f.image_id "
                "WHERE f.person_id = ? AND i.status = 'ok' ORDER BY f.score DESC, i.sort_at DESC LIMIT ?",
                (person_id, max(1, min(limit, 3000))),
            ).fetchall()
            return [{"id": r["id"], "image_id": r["image_id"], "score": r["score"], "at": r["sort_at"]} for r in rows]
        finally:
            c.close()

    @app.post("/api/people/{person_id:int}")
    def edit_person(person_id: int, body: dict = Body(...)):
        from ..faces import rename_person

        c = conn()
        try:
            if c.execute("SELECT 1 FROM persons WHERE id = ?", (person_id,)).fetchone() is None:
                raise HTTPException(404, "找不到這個人物")
            if "name" in body:
                rename_person(c, person_id, str(body["name"] or ""))
            if "hidden" in body:
                c.execute("UPDATE persons SET hidden = ? WHERE id = ?", (1 if body["hidden"] else 0, person_id))
            if isinstance(body.get("groups"), list):
                from ..faces import set_groups

                set_groups(c, [person_id], replace=[str(g) for g in body["groups"]])
            if body.get("cover_face_id"):
                face = c.execute("SELECT 1 FROM faces WHERE id = ? AND person_id = ?", (int(body["cover_face_id"]), person_id)).fetchone()
                if face is None:
                    raise HTTPException(400, "這張臉不屬於這個人物")
                c.execute("UPDATE persons SET cover_face_id = ? WHERE id = ?", (int(body["cover_face_id"]), person_id))
            c.commit()
            return {"ok": True}
        finally:
            c.close()

    # 合併可以復原：記下合併前的樣子，給前端一個代碼（只保留最近 30 次）
    import secrets
    from collections import OrderedDict

    undo_store: "OrderedDict[str, tuple[str, dict]]" = OrderedDict()

    def keep_undo(kind: str, snap: dict) -> str:
        token = secrets.token_urlsafe(9)
        undo_store[token] = (kind, snap)
        while len(undo_store) > 30:
            undo_store.popitem(last=False)
        return token

    def take_undo(kind: str, token: str) -> dict:
        item = undo_store.pop(str(token or ""), None)
        if item is None or item[0] != kind:
            raise HTTPException(410, "已經無法復原（可能已經復原過，或程式重新啟動過）")
        return item[1]

    @app.post("/api/people/merge")
    def merge_people(body: dict = Body(...)):
        from ..faces import merge_persons, merge_snapshot

        target, sources = int(body["target"]), [int(x) for x in body.get("sources") or [] if int(x) != int(body["target"])]
        c = conn()
        try:
            snap = merge_snapshot(c, target, sources)
            merge_persons(c, target, sources)
            return {"ok": True, "undo": keep_undo("people", snap)}
        finally:
            c.close()

    @app.post("/api/people/unmerge")
    def unmerge_people(body: dict = Body(...)):
        from ..faces import unmerge_persons

        snap = take_undo("people", body.get("undo"))
        c = conn()
        try:
            return {"restored": unmerge_persons(c, snap)}
        finally:
            c.close()

    @app.post("/api/people/{person_id:int}/move")
    def move_person_images(person_id: int, body: dict = Body(...)):
        """選取的照片移到另一個人物（to），或拆成新人物（name，可以是空字串＝未命名）。可以復原。"""
        from ..faces import move_images

        c = conn()
        try:
            to = body.get("to")
            name = body.get("name")
            try:
                res = move_images(c, person_id, [int(i) for i in body.get("ids") or []][:MAX_IDS],
                                  to_person=int(to) if to else None, new_name=str(name) if name is not None else None)
            except ValueError as exc:
                raise HTTPException(400, str(exc))
            return {"person_id": res["person_id"], "moved": res["moved"],
                    "undo": keep_undo("move", res["snapshot"]) if res["snapshot"] else None}
        finally:
            c.close()

    @app.post("/api/people/move/undo")
    def undo_person_move(body: dict = Body(...)):
        from ..faces import undo_move

        snap = take_undo("move", body.get("undo"))
        c = conn()
        try:
            undo_move(c, snap)
            return {"ok": True}
        finally:
            c.close()

    @app.post("/api/people/{person_id:int}/remove")
    def remove_from_person(person_id: int, body: dict = Body(...)):
        from ..faces import remove_images_from_person

        c = conn()
        try:
            return {"removed": remove_images_from_person(c, person_id, [int(i) for i in body.get("ids") or []])}
        finally:
            c.close()

    @app.get("/api/understand/status")
    def understand_status():
        """AI 讀懂文件：用哪些模型、還要讀幾份、讀懂幾份、預估時間、現在是不是 AI 時段。"""
        from .. import understand
        from ..schedule import analysis_allowed

        try:
            installed = client_factory().list_models()
            ollama = True
        except OllamaUnavailable:
            installed, ollama = [], False
        models = understand.pick_models(installed)
        c = conn()
        try:
            p = understand.plan(c, models)
            total = c.execute(f"SELECT COUNT(*) {understand._base_sql()}").fetchone()[0]
        finally:
            c.close()
        ok, reason = analysis_allowed(cfg)
        job = next((j for j in [*jobs().snapshot()["active"], *jobs().snapshot()["queued"]] if j["kind"] == "understand"), None)
        return {**p, "total": total, "ollama": ollama, "models": models, "auto": bool(cfg.auto_understand),
                "allowed_now": ok, "reason": reason, "running": job is not None, "suggest": doc_suggest()}

    @app.post("/api/understand/start")
    def understand_start():
        """本人按「現在開始」：不等 AI 時段，馬上開始讀（可以隨時停）。"""
        return jobs().submit("understand")

    @app.post("/api/files/{file_id:int}/understanding")
    def file_understanding(file_id: int, body: dict = Body(...)):
        """本人修正 AI 讀到的摘要或文件種類（空白＝回到 AI 的）。另外存，之後重讀也不會蓋掉。"""
        from .. import understand

        c = conn()
        try:
            return understand.set_user(c, file_id, body.get("summary"), body.get("doc_type")) or {}
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()

    @app.get("/api/files/{file_id:int}")
    def file_detail(file_id: int):
        """一個檔案的項目（助理的引用點下去時用：直接預覽這個檔案）。"""
        from ..catalog import file_item

        c = conn()
        try:
            item = file_item(c, file_id)
        finally:
            c.close()
        if item is None:
            raise HTTPException(404, "目錄裡已經沒有這個檔案（可能被移走或重新掃描過）")
        return item

    @app.get("/api/files/{file_id:int}/cover")
    def file_cover(file_id: int):
        """文件封面縮圖（掃描後在背景做好、存在 Re'memor 的資料目錄）。"""
        from ..covers import cover_path

        target = cover_path(cfg.home, file_id)
        if not target.is_file():
            raise HTTPException(404, "還沒有封面")
        return FileResponse(target, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})

    @app.get("/api/faces/{face_id:int}/thumb")
    def face_thumb(face_id: int):
        from ..faces import face_thumb_path

        target = face_thumb_path(cfg, face_id)
        if not target.exists():
            raise HTTPException(404, "找不到臉部縮圖")
        return FileResponse(target, media_type="image/webp", headers={"Cache-Control": "private, max-age=31536000, immutable"})

    @app.post("/api/faces/{face_id:int}")
    def edit_face(face_id: int, body: dict = Body(...)):
        from ..faces import assign_face

        c = conn()
        try:
            pid = body.get("person_id")
            person_id = assign_face(c, face_id, int(pid) if pid else None, body.get("name") or None)
            return {"person_id": person_id}
        finally:
            c.close()

    @app.get("/api/clip/models")
    def clip_models():
        from ..clip import CLIP_MODELS, model_installed

        items = [
            {"name": k, **v, "installed": model_installed(cfg, k), "active": k == cfg.clip_model}
            for k, v in CLIP_MODELS.items()
        ]
        items.append({
            "name": "custom", "repo": cfg.clip_custom_repo, "label": "自訂模型（Hugging Face）",
            "multilingual": None, "note": cfg.clip_custom_repo or "在下方輸入 Immich 格式的儲存庫名稱",
            "installed": model_installed(cfg, "custom"), "active": cfg.clip_model == "custom", "custom": True,
        })
        return items

    @app.post("/api/clip/models/delete")
    def delete_clip_model(body: dict = Body(...)):
        from ..clip import CLIP_MODELS, delete_model

        if body.get("name") not in CLIP_MODELS and body.get("name") != "custom":
            raise HTTPException(400, "未知的模型")
        delete_model(cfg, body["name"])
        return {"ok": True}

    @app.get("/api/faces/models")
    def face_models():
        from ..faces import FACE_MODELS, model_info, model_installed

        items = [
            {"name": k, **v, "installed": model_installed(cfg, k), "active": k == cfg.face_model}
            for k, v in FACE_MODELS.items()
        ]
        custom = model_info(cfg, "custom") or {"label": "自訂模型", "note": "在下方輸入 InsightFace 格式 zip 的網址與檔名"}
        items.append({"name": "custom", **custom, "installed": model_installed(cfg, "custom"),
                      "active": cfg.face_model == "custom", "custom": True})
        return items

    @app.post("/api/faces/models/delete")
    def delete_face_model(body: dict = Body(...)):
        from ..faces import FACE_MODELS, delete_model

        if body.get("name") not in FACE_MODELS and body.get("name") != "custom":
            raise HTTPException(400, "未知的人臉模型")
        delete_model(cfg, body["name"])
        return {"ok": True}

    @app.post("/api/faces/clear")
    def clear_faces(body: dict = Body(default={})):
        from ..faces import clear_all

        c = conn()
        try:
            return {"removed": clear_all(c, cfg)}
        finally:
            c.close()
