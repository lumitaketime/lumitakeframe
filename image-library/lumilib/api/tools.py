"""整理工具、寵物 API（從 server.py 拆出來，內容不變）。"""

from fastapi import Body, HTTPException
from fastapi.responses import FileResponse
from .. import db
from ..search import summarize

from .common import MAX_IDS


def register(app, ctx):
    app = ctx.app
    cfg = ctx.cfg
    conn = ctx.conn

    def delete_model(*args, **kwargs):
        return ctx.delete_model(*args, **kwargs)


    def keep_undo(*args, **kwargs):
        return ctx.keep_undo(*args, **kwargs)

    memo = ctx.memo

    def take_undo(*args, **kwargs):
        return ctx.take_undo(*args, **kwargs)


    # ---- 整理工具 ----
    @app.get("/api/tools/summary")
    @memo(600, warm=True)
    def tools_summary():
        from ..quality import blurry, exposure_problems
        from ..tools import screens_and_documents

        c = conn()
        try:
            q = c.execute(
                "SELECT COUNT(*), SUM(quality_at IS NOT NULL) FROM images WHERE status = 'ok' AND media_type = 'photo'"
            ).fetchone()
            from ..organize import load_duplicates

            dups = load_duplicates(c, cfg)
            return {
                "photos": q[0] or 0, "quality_done": q[1] or 0,
                "blurry": len(blurry(c, float(cfg.blur_threshold))),
                "exposure": len(exposure_problems(c, under_luma=cfg.under_luma, over_frac=cfg.over_percent / 100)),
                "screens": len(screens_and_documents(c, png_rule=bool(cfg.screen_png_rule))),
                "biggest": c.execute("SELECT COALESCE(SUM(size), 0) FROM images WHERE status = 'ok'").fetchone()[0],
                "videos_bytes": c.execute("SELECT COALESCE(SUM(size), 0) FROM images WHERE status = 'ok' AND media_type = 'video'").fetchone()[0],
                "dups": (len(dups["exact"]) + len(dups["similar"])) if dups else None,
            }
        finally:
            c.close()

    @app.get("/api/tools/blurry")
    def tools_blurry(threshold: float | None = None):
        from ..quality import blurry

        c = conn()
        try:
            t = float(threshold) if threshold is not None else float(cfg.blur_threshold)
            return [{**summarize(r), "sharpness": r["sharpness"]} for r in blurry(c, t)]
        finally:
            c.close()

    @app.get("/api/tools/exposure")
    def tools_exposure():
        from ..quality import EXPOSURE_LABELS, exposure_problems

        c = conn()
        try:
            return [{**summarize(r), "flag": flag, "reason": EXPOSURE_LABELS[flag]}
                    for r, flag in exposure_problems(c, under_luma=cfg.under_luma, over_frac=cfg.over_percent / 100)]
        finally:
            c.close()

    @app.get("/api/tools/screens")
    @memo(600, warm=True)
    def tools_screens():
        from ..tools import screens_and_documents

        c = conn()
        try:
            return [{**summarize(r), "reason": reason} for r, reason in screens_and_documents(c, png_rule=bool(cfg.screen_png_rule))]
        finally:
            c.close()

    @app.get("/api/tools/large")
    def tools_large(kind: str = "all", sort: str = "size"):
        from ..tools import large_files

        c = conn()
        try:
            return [{**summarize(r), "size": r["size"], "rel_path": r["rel_path"], "root_id": r["root_id"]}
                    for r in large_files(c, kind, limit=max(50, min(int(cfg.large_files_limit or 200), 2000)), sort=sort)]
        finally:
            c.close()

    @app.get("/api/tools/size-by-kind")
    def tools_size_by_kind():
        from ..tools import size_by_kind

        c = conn()
        try:
            return size_by_kind(c)
        finally:
            c.close()

    @app.get("/api/tools/folder-tree")
    def tools_folder_tree(root_id: int | None = None, path: str = ""):
        from ..tools import folder_children

        c = conn()
        try:
            out = folder_children(c, root_id, path)
            if root_id is not None:
                root = db.get_root(c, root_id)
                out["root_name"] = root["name"] if root else ""
            return out
        finally:
            c.close()

    @app.get("/api/tools/large-folders")
    def tools_large_folders():
        from ..tools import large_folders

        c = conn()
        try:
            return large_folders(c)
        finally:
            c.close()

    @app.get("/api/pets")
    @memo(600, warm=True)
    def pets_list():
        from ..petid import list_pets, model_installed
        from ..tools import pets

        c = conn()
        try:
            pending = c.execute(
                "SELECT COUNT(*) FROM images WHERE status = 'ok' AND media_type = 'photo' AND (pets_at IS NULL OR pets_model IS NOT ?)",
                (cfg.pet_model,),
            ).fetchone()[0]
            return {
                "kinds": pets(c),
                "pets": list_pets(c),
                "hidden": sum(1 for p in list_pets(c, include_hidden=True) if p["hidden"]),
                "enabled": bool(cfg.pet_enabled),
                "installed": model_installed(cfg, cfg.pet_model),
                "model": cfg.pet_model,
                "pending": pending,
            }
        finally:
            c.close()

    @app.get("/api/pets/models")
    def pet_models():
        from ..petid import models_status

        return models_status(cfg)

    @app.post("/api/pets/models/delete")
    def delete_pet_model(body: dict = Body(...)):
        from ..petid import PET_MODELS, delete_model

        if body.get("name") not in PET_MODELS:
            raise HTTPException(400, "未知的寵物模型")
        delete_model(cfg, body["name"])
        return {"ok": True}

    @app.post("/api/pets/clear")
    def clear_pets_data():
        from ..petid import clear_all

        c = conn()
        try:
            return {"cleared": clear_all(c, cfg)}
        finally:
            c.close()

    @app.get("/api/pet-thumbs/{det_id:int}")
    def pet_thumb(det_id: int):
        from ..petid import thumb_path

        target = thumb_path(cfg, det_id)
        if not target.exists():
            raise HTTPException(404, "找不到寵物縮圖")
        return FileResponse(target, media_type="image/webp", headers={"Cache-Control": "private, max-age=31536000, immutable"})

    @app.get("/api/petid/all")
    def pets_all():
        from ..petid import list_pets

        c = conn()
        try:
            return list_pets(c, include_hidden=True)
        finally:
            c.close()

    @app.get("/api/petid/{pet_id:int}")
    def pet_detail(pet_id: int):
        from ..petid import KIND_LABELS, pet_image_ids

        c = conn()
        try:
            pet = c.execute("SELECT * FROM pets WHERE id = ?", (pet_id,)).fetchone()
            if pet is None:
                raise HTTPException(404, "找不到這隻寵物")
            ids = pet_image_ids(c, pet_id)
            rows = []
            for start in range(0, len(ids), 500):
                chunk = ids[start:start + 500]
                rows += c.execute(
                    f"SELECT * FROM images WHERE id IN ({','.join('?' * len(chunk))}) AND status = 'ok'", chunk
                ).fetchall()
            rows.sort(key=lambda r: r["sort_at"] or "", reverse=True)
            return {"id": pet["id"], "name": pet["name"] or "", "kind": pet["kind"], "kind_label": KIND_LABELS.get(pet["kind"], ""),
                    "cover": pet["cover_id"], "hidden": bool(pet["hidden"]), "assets": [summarize(r) for r in rows]}
        finally:
            c.close()

    @app.get("/api/petid/{pet_id:int}/faces")
    def pet_faces(pet_id: int, limit: int = 600):
        """選封面用：這隻寵物每一次被偵測到的樣子。"""
        c = conn()
        try:
            rows = c.execute(
                "SELECT d.id, d.image_id, d.score, i.sort_at FROM pet_detections d JOIN images i ON i.id = d.image_id "
                "WHERE d.pet_id = ? AND i.status = 'ok' ORDER BY d.score DESC, i.sort_at DESC LIMIT ?",
                (pet_id, max(1, min(limit, 3000))),
            ).fetchall()
            return [{"id": r["id"], "image_id": r["image_id"], "score": r["score"], "at": r["sort_at"]} for r in rows]
        finally:
            c.close()

    @app.post("/api/petid/{pet_id:int}")
    def edit_pet(pet_id: int, body: dict = Body(...)):
        """改名（同名的另一隻會合併）、隱藏、把照片移出。"""
        from ..petid import merge_pets, remove_images, rename_pet, set_hidden

        c = conn()
        try:
            pet = c.execute("SELECT * FROM pets WHERE id = ?", (pet_id,)).fetchone()
            if pet is None:
                raise HTTPException(404, "找不到這隻寵物")
            out: dict = {"id": pet_id}
            if "name" in body:
                name = str(body["name"] or "").strip()[:60]
                same = c.execute("SELECT id FROM pets WHERE name = ? AND id != ?", (name, pet_id)).fetchone() if name else None
                if same:
                    from ..petid import merge_snapshot as pet_snapshot

                    snap = pet_snapshot(c, same["id"], [pet_id])
                    merge_pets(c, same["id"], [pet_id])
                    out = {"id": same["id"], "merged": True, "undo": keep_undo("pets", snap)}
                else:
                    rename_pet(c, pet_id, name)
            if "hidden" in body:
                set_hidden(c, pet_id, bool(body["hidden"]))
            if body.get("cover_id"):
                det = c.execute("SELECT 1 FROM pet_detections WHERE id = ? AND pet_id = ?", (int(body["cover_id"]), pet_id)).fetchone()
                if det is None:
                    raise HTTPException(400, "這張不屬於這隻寵物")
                c.execute("UPDATE pets SET cover_id = ? WHERE id = ?", (int(body["cover_id"]), pet_id))
                c.commit()
            if body.get("remove"):
                out["removed"] = remove_images(c, pet_id, [int(i) for i in body["remove"]][:MAX_IDS])
            return out
        finally:
            c.close()

    @app.post("/api/petid/merge")
    def merge_pet_ids(body: dict = Body(...)):
        from ..petid import merge_pets, merge_snapshot as pet_snapshot

        target, sources = int(body["target"]), [int(i) for i in body.get("sources") or [] if int(i) != int(body["target"])]
        c = conn()
        try:
            snap = pet_snapshot(c, target, sources)
            merge_pets(c, target, sources)
            return {"ok": True, "undo": keep_undo("pets", snap)}
        finally:
            c.close()

    @app.post("/api/petid/unmerge")
    def unmerge_pet_ids(body: dict = Body(...)):
        from ..petid import unmerge_pets

        snap = take_undo("pets", body.get("undo"))
        c = conn()
        try:
            return {"restored": unmerge_pets(c, snap)}
        finally:
            c.close()

    @app.get("/api/pets/{key}")
    def pets_kind(key: str):
        from ..tools import PET_KINDS, pet_images

        label = next((lbl for k, lbl, _ in PET_KINDS if k == key), None)
        if label is None:
            raise HTTPException(404, "找不到這個分類")
        c = conn()
        try:
            return {"key": key, "label": label, "assets": [summarize(r) for r in pet_images(c, key)]}
        finally:
            c.close()
