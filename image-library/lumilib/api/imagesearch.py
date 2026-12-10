"""圖像搜尋模型與比較、人臉模型 API（從 server.py 拆出來，內容不變）。"""

from fastapi import Body, HTTPException
from ..media import MediaError
from ..search import STACK_COUNT_SQL, summarize


def register(app, ctx):
    app = ctx.app
    cfg = ctx.cfg
    conn = ctx.conn

    def delete_model(*args, **kwargs):
        return ctx.delete_model(*args, **kwargs)

    jobs = ctx.jobs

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

    # ---- 比較圖像搜尋模型（試用） ----
    @app.get("/api/clip/trial")
    def clip_trial_status():
        from ..clip import CLIP_MODELS, TRIAL_KIND, model_installed, trial_info

        info = trial_info(cfg)
        c = conn()
        try:
            photos = c.execute("SELECT COUNT(*) FROM images WHERE status = 'ok' AND media_type = 'photo'").fetchone()[0]
            name = info.get("candidate")
            count = c.execute("SELECT COUNT(*) FROM image_vectors WHERE kind = ? AND model = ?", (TRIAL_KIND, name)).fetchone()[0] if name else 0
        finally:
            c.close()
        total = lambda ms: round(ms * photos / 1000) if ms else None  # noqa: E731  整個圖庫大約要幾秒
        return {
            **info, "count": count, "photos": photos,
            "candidate_label": (CLIP_MODELS.get(name) or {}).get("label") if name else None,
            "current_label": (CLIP_MODELS.get(cfg.clip_model) or {}).get("label", cfg.clip_model),
            "candidate_total_s": total(info.get("candidate_ms")), "current_total_s": total(info.get("current_ms")),
            "candidate_installed": bool(name) and model_installed(cfg, name),
        }

    @app.get("/api/clip/compare")
    def clip_compare(q: str, k: int = 12):
        from ..clip import compare

        c = conn()
        try:
            try:
                res = compare(c, cfg, q.strip()[:200], max(1, min(k, 30)))
            except MediaError as exc:
                raise HTTPException(400, str(exc))
            ids = [i for i, _ in res["candidate_hits"]] + [i for i, _ in res["current_hits"]]
            rows = {r["id"]: r for r in c.execute(
                f"SELECT i.*, {STACK_COUNT_SQL} FROM images i WHERE i.id IN ({','.join('?' * len(ids)) or 'NULL'})", ids)}
            pack = lambda hits: [{**summarize(rows[i]), "score": round(sc, 3)} for i, sc in hits if i in rows]  # noqa: E731
            return {**{k2: v for k2, v in res.items() if not k2.endswith("_hits")},
                    "candidate_hits": pack(res["candidate_hits"]), "current_hits": pack(res["current_hits"])}
        finally:
            c.close()

    @app.post("/api/clip/trial/adopt")
    def clip_trial_adopt():
        """改用試用中的模型：沿用已試建的向量，其他照片在背景補建。"""
        from ..clip import adopt_trial, trial_info

        name = trial_info(cfg).get("candidate")
        if not name:
            raise HTTPException(400, "沒有試用中的模型")
        c = conn()
        try:
            kept = adopt_trial(c, cfg)
        finally:
            c.close()
        cfg.save_setting("clip_model", name)
        cfg.save_setting("clip_enabled", 1)
        jobs().submit("clip")
        return {"ok": True, "model": name, "kept": kept}

    @app.post("/api/clip/trial/clear")
    def clip_trial_clear():
        from ..clip import clear_trial

        c = conn()
        try:
            clear_trial(c, cfg)
        finally:
            c.close()
        return {"ok": True}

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
