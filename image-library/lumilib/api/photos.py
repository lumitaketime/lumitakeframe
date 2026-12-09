"""照片：時間軸、單一照片、疊放、相似照片、智慧相簿、那年今日、關鍵字、照片 AI 與 Ollama。"""

from __future__ import annotations

import mimetypes
import sys
import time
from pathlib import Path

from fastapi import Body, HTTPException, Request
from fastapi.responses import FileResponse, Response

from .. import db, fileops
from ..analyzer import OllamaClient, OllamaUnavailable
from ..media import BROWSER_VIDEO, MediaError, encode, load_image, thumb_path, write_thumbnail
from ..models import same_model, vision_model
from ..search import STACK_COUNT_SQL, search, summarize
from ..server import MAX_IDS


def register(app, ctx):
    cfg = ctx.cfg
    client_factory = ctx.client_factory
    conn = ctx.conn
    jobs = ctx.jobs
    memo = ctx.memo
    trash = ctx.trash

    # ---- 時間軸 ----
    def scope_sql(params: dict) -> tuple[str, list]:
        where, args = ["i.status = 'ok'"], []
        if params.get("album") is None:
            where.append("i.stack_top = 1")  # 疊放只顯示封面
        if params.get("fav") == "1":
            where.append("i.favorite = 1")
        if params.get("screens") == "1":
            from ..tools import screens_where

            sql, extra = screens_where("i", png_rule=bool(cfg.screen_png_rule))
            where.append(sql)
            args += extra
        if params.get("type") in ("photo", "video"):
            where.append("i.media_type = ?")
            args.append(params["type"])
        if params.get("type") == "raw":
            where.append("i.is_raw = 1")
        if str(params.get("album", "")).isdigit():
            where.append("i.id IN (SELECT image_id FROM album_items WHERE album_id = ?)")
            args.append(int(params["album"]))
        if params.get("missing") == "1":
            where[0] = "i.status = 'missing'"
        # 快速篩選：星等、顏色標籤、檔案類型
        rating = str(params.get("rating", ""))
        if rating.lstrip("-").isdigit() and int(rating) != 0:
            where.append("i.rating = -1" if int(rating) < 0 else "i.rating >= ?")
            if int(rating) > 0:
                args.append(int(rating))
        if params.get("label"):
            where.append("i.label = ?")
            args.append(str(params["label"]))
        kind = params.get("kind")
        if kind in ("raw", "jpeg", "video"):
            if "i.stack_top = 1" in where:
                where.remove("i.stack_top = 1")  # 疊放裡的 RAW 或 JPEG 也要找得到
            if kind == "raw":
                where.append("i.is_raw = 1")
            elif kind == "video":
                where.append("i.media_type = 'video'")
            else:
                where.append("i.media_type = 'photo' AND i.is_raw = 0 AND "
                             "(lower(i.rel_path) LIKE '%.jpg' OR lower(i.rel_path) LIKE '%.jpeg')")
        return " AND ".join(where), args

    @app.get("/api/timeline/buckets")
    def buckets(request: Request):
        where, args = scope_sql(dict(request.query_params))
        c = conn()
        try:
            rows = c.execute(
                f"SELECT substr(i.sort_at, 1, 7) AS month, COUNT(*) AS count FROM images i WHERE {where} "
                "GROUP BY month ORDER BY month DESC",
                args,
            ).fetchall()
            return [{"month": r["month"] or "0000-00", "count": r["count"]} for r in rows]
        finally:
            c.close()

    @app.get("/api/timeline/bucket")
    def bucket(request: Request, month: str):
        where, args = scope_sql(dict(request.query_params))
        c = conn()
        try:
            if month == "0000-00":
                rows = c.execute(f"SELECT i.*, {STACK_COUNT_SQL} FROM images i WHERE {where} AND i.sort_at IS NULL", args).fetchall()
            else:
                rows = c.execute(
                    f"SELECT i.*, {STACK_COUNT_SQL} FROM images i WHERE {where} AND substr(i.sort_at, 1, 7) = ? ORDER BY i.sort_at DESC, i.id DESC",
                    args + [month],
                ).fetchall()
            return [summarize(r) for r in rows]
        finally:
            c.close()

    # ---- 單一檔案 ----
    def get_image_or_404(c, image_id: int):
        image = db.get_image(c, image_id)
        if image is None:
            raise HTTPException(404, "找不到這個檔案")
        return image

    def detail(c, image) -> dict:
        path = db.absolute_path(c, image)
        root = db.get_root(c, image["root_id"])
        # 向量等二進位欄位（例如圖像搜尋索引）不能放進 JSON
        data = {k: image[k] for k in image.keys()
                if k not in ("embedding", "search_text", "clip") and not isinstance(image[k], (bytes, bytearray, memoryview))}
        for key in ("tags", "objects", "user_tags", "keywords"):
            data[key] = db.json_list(image[key])
        albums = c.execute(
            "SELECT a.id, a.name FROM albums a JOIN album_items ai ON ai.album_id = a.id WHERE ai.image_id = ? ORDER BY a.name",
            (image["id"],),
        ).fetchall()
        faces = c.execute(
            "SELECT f.id, f.person_id, f.x1, f.y1, f.x2, f.y2, p.name FROM faces f LEFT JOIN persons p ON p.id = f.person_id "
            "WHERE f.image_id = ? AND f.excluded = 0 ORDER BY f.x1",
            (image["id"],),
        ).fetchall()
        from ..organize import stack_members
        from ..places import country_names

        data["stack"] = [summarize(m) for m in stack_members(c, image["stack_id"])] if image["stack_id"] else []
        data["country_name"] = country_names(image["country"])[0] if image["country"] else ""
        data.update(
            faces=[{"id": f["id"], "person_id": f["person_id"], "name": f["name"],
                    "box": [f["x1"], f["y1"], f["x2"], f["y2"]]} for f in faces],
            summary=summarize(image),
            root=root["name"], root_path=root["path"], path=str(path), exists=path.exists(),
            filename=image["rel_path"].rsplit("/", 1)[-1],
            albums=[dict(a) for a in albums],
            playable=image["media_type"] == "video" and Path(image["rel_path"]).suffix.lower() in BROWSER_VIDEO,
            sidecars=[p.name for p in fileops.sidecars(path)] if path.exists() else [],
        )
        return data

    @app.get("/api/assets/{image_id:int}")
    def asset(image_id: int):
        c = conn()
        try:
            return detail(c, get_image_or_404(c, image_id))
        finally:
            c.close()

    @app.post("/api/assets/{image_id:int}")
    def update_asset(image_id: int, body: dict = Body(...)):
        c = conn()
        try:
            get_image_or_404(c, image_id)
            tags = body.get("user_tags")
            if isinstance(tags, str):
                tags = tags.replace("，", ",").replace("、", ",").split(",")
            db.set_user_fields(c, image_id, user_tags=tags, note=body.get("note"), favorite=body.get("favorite"))
            return detail(c, db.get_image(c, image_id))
        finally:
            c.close()

    def _render(image, path: Path, max_side: int):
        return load_image(path, image["media_type"], bool(image["is_raw"]), max_side, image["duration"], image["orientation"])

    @app.post("/api/assets/{image_id:int}/marks")
    def set_marks(image_id: int, body: dict = Body(...)):
        """星等（-1 拒絕～5）、顏色標籤、關鍵字；只存在圖庫裡，不寫入檔案。"""
        from .. import ratings

        c = conn()
        try:
            get_image_or_404(c, image_id)
            kws = body.get("keywords")
            if isinstance(kws, str):
                kws = kws.replace("，", ",").replace("、", ",").split(",")
            try:
                ratings.update(c, image_id, rating=body.get("rating"), label=body.get("label"), keywords=kws)
            except ValueError as exc:
                raise HTTPException(400, str(exc))
            return detail(c, db.get_image(c, image_id))
        finally:
            c.close()

    @app.get("/api/assets/{image_id:int}/thumb")
    def thumb(image_id: int):
        c = conn()
        try:
            image = get_image_or_404(c, image_id)
            path = db.absolute_path(c, image)
        finally:
            c.close()
        target = thumb_path(cfg.thumbs_dir, image["fingerprint"])
        if not target.exists():
            if not path.exists():
                raise HTTPException(404, "檔案目前無法存取")
            try:
                write_thumbnail(_render(image, path, cfg.thumb_size * 2), cfg.thumbs_dir, image["fingerprint"], cfg.thumb_size)
            except MediaError as exc:
                raise HTTPException(415, str(exc))
        return FileResponse(target, media_type="image/webp", headers={"Cache-Control": "private, max-age=31536000, immutable"})

    @app.get("/api/assets/{image_id:int}/preview")
    def preview(image_id: int, size: int = 2048):
        size = max(256, min(size, 4096))
        c = conn()
        try:
            image = get_image_or_404(c, image_id)
            path = db.absolute_path(c, image)
        finally:
            c.close()
        if not path.exists():
            target = thumb_path(cfg.thumbs_dir, image["fingerprint"])
            if target.exists():  # 硬碟沒接上時退回縮圖
                return FileResponse(target, media_type="image/webp", headers={"Cache-Control": "no-store"})
            raise HTTPException(404, "檔案目前無法存取")
        if Path(image["rel_path"]).suffix.lower() == ".gif":
            return FileResponse(path, media_type="image/gif")
        try:
            body = encode(_render(image, path, size), size, "JPEG", 88)
        except MediaError as exc:
            raise HTTPException(415, str(exc))
        return Response(body, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})

    @app.get("/api/assets/{image_id:int}/original")
    def original(image_id: int, download: int = 0):
        c = conn()
        try:
            image = get_image_or_404(c, image_id)
            path = db.absolute_path(c, image)
        finally:
            c.close()
        if not path.exists():
            raise HTTPException(404, "檔案目前無法存取（硬碟可能未連接）")
        ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if path.suffix.lower() in (".mov",):
            ctype = "video/quicktime"
        return FileResponse(
            path, media_type=ctype, filename=path.name if download else None,
            content_disposition_type="attachment" if download else "inline",
            headers={"Cache-Control": "private, max-age=3600"},
        )

    @app.post("/api/assets/{image_id:int}/reveal")
    def reveal(image_id: int, body: dict = Body(default={})):
        c = conn()
        try:
            path = db.absolute_path(c, get_image_or_404(c, image_id))
        finally:
            c.close()
        if not path.exists():
            raise HTTPException(404, "檔案不在原位置，可能硬碟未連接或已被移動")
        fileops.reveal(path, select=body.get("mode") != "open")
        return {"ok": True}

    @app.post("/api/assets/bulk")
    def bulk(body: dict = Body(...)):
        ids = [int(i) for i in body.get("ids") or []][:MAX_IDS]
        action = body.get("action")
        if not ids:
            raise HTTPException(400, "沒有選取任何項目")
        c = conn()
        try:
            if action in ("favorite", "unfavorite"):
                c.executemany("UPDATE images SET favorite = ? WHERE id = ?", [(1 if action == "favorite" else 0, i) for i in ids])
                c.commit()
                return {"done": len(ids)}
            if action == "trash":
                res = fileops.trash_images(c, ids, **({"trash": trash} if trash else {}))
                return {"done": len(res.done), "ids": res.done, "errors": res.errors}
            if action in ("rating", "label"):
                from .. import ratings

                value = body.get("value")
                errors = []
                for i in ids:
                    try:
                        ratings.update(c, i, **({"rating": int(value or 0)} if action == "rating" else {"label": value or ""}))
                    except ValueError as exc:  # 個別項目失敗不影響其他
                        errors.append(str(exc))
                return {"done": len(ids), "errors": errors[:5]}
            if action in ("add_tags", "remove_tags"):
                # 批次加上或移除我的關鍵字（#標籤）；只存在圖庫裡
                from .. import ratings

                tags = [str(t).strip().lstrip("#").strip() for t in (body.get("tags") or []) if str(t).strip().lstrip("#").strip()]
                if not tags:
                    raise HTTPException(400, "請輸入至少一個標籤")
                lower = {t.lower() for t in tags}
                errors, changed = [], 0
                for i in ids:
                    row = db.get_image(c, i)
                    if row is None:
                        continue
                    current = list(dict.fromkeys(db.json_list(row["keywords"]) + db.json_list(row["user_tags"])))
                    if action == "add_tags":
                        new = current + [t for t in tags if t.lower() not in {x.lower() for x in current}]
                    else:
                        new = [t for t in current if t.lower() not in lower]
                    if new == current:
                        continue
                    try:
                        ratings.update(c, i, keywords=new)
                        changed += 1
                    except ValueError as exc:  # 個別項目失敗不影響其他
                        errors.append(str(exc))
                return {"done": changed, "errors": errors[:5]}
            if action == "stack":
                from ..organize import make_stack

                return {"stack_id": make_stack(c, ids)}
            if action == "add_to_album":
                album_id = body.get("album_id")
                if not album_id:
                    album_id = db.create_album(c, str(body.get("name") or ""))
                db.add_to_album(c, int(album_id), ids)
                return {"done": len(ids), "album_id": int(album_id)}
            if action == "remove_from_album":
                db.remove_from_album(c, int(body["album_id"]), ids)
                return {"done": len(ids)}
            if action == "analyze":
                return {"jobs": jobs().submit("analyze", ids=ids, redo=bool(body.get("redo")))}
            raise HTTPException(400, f"未知的動作：{action}")
        finally:
            c.close()

    # ---- 疊放 ----
    @app.post("/api/assets/{image_id:int}/stack")
    def stack_action(image_id: int, body: dict = Body(...)):
        from ..organize import set_cover, unstack

        c = conn()
        try:
            image = get_image_or_404(c, image_id)
            if body.get("action") == "unstack" and image["stack_id"]:
                unstack(c, image["stack_id"])
            elif body.get("action") == "cover":
                set_cover(c, image_id)
            return detail(c, db.get_image(c, image_id))
        finally:
            c.close()

    # ---- 重複與相似 ----
    @app.get("/api/duplicates")
    def duplicates():
        from ..organize import load_duplicates, suggest_keep

        c = conn()
        try:
            data = load_duplicates(c, cfg)
            if data is None:
                return {"computed_at": None, "exact": [], "similar": []}

            def expand(group):
                rows = c.execute(f"SELECT * FROM images WHERE id IN ({','.join('?' * len(group))})", group).fetchall()
                keep = suggest_keep(rows)
                return {
                    "keep": keep,
                    "items": [{**summarize(r), "path": str(db.absolute_path(c, r)), "size": r["size"],
                               "width": r["width"], "height": r["height"], "folder": r["folder"]} for r in rows],
                }

            return {
                "computed_at": data["computed_at"],
                "exact": [expand(g) for g in data["exact"][:300]],
                "similar": [expand(g) for g in data["similar"][:300]],
                "total_exact": len(data["exact"]),
                "total_similar": len(data["similar"]),
            }
        finally:
            c.close()

    @app.post("/api/duplicates/ignore")
    def ignore_duplicates(body: dict = Body(...)):
        from ..organize import ignore_group

        c = conn()
        try:
            ignore_group(c, [int(i) for i in body.get("ids") or []])
            return {"ok": True}
        finally:
            c.close()

    # ---- 智慧相簿 ----
    @app.get("/api/smart-albums")
    def smart_albums():
        from ..organize import list_smart

        c = conn()
        try:
            return list_smart(c)
        finally:
            c.close()

    @app.post("/api/smart-albums")
    def save_smart_album(body: dict = Body(...)):
        from ..organize import save_smart

        c = conn()
        try:
            return {"id": save_smart(c, str(body.get("name", "")), str(body.get("query", "")), body.get("id"))}
        finally:
            c.close()

    @app.get("/api/smart-albums/{smart_id:int}")
    def smart_album(smart_id: int):
        c = conn()
        try:
            row = c.execute("SELECT * FROM smart_albums WHERE id = ?", (smart_id,)).fetchone()
            if row is None:
                raise HTTPException(404, "找不到智慧相簿")
            res = search(c, row["query"], limit=2000)
            return {**dict(row), "count": res["total"], "assets": res["results"]}
        finally:
            c.close()

    @app.delete("/api/smart-albums/{smart_id:int}")
    def delete_smart_album(smart_id: int):
        c = conn()
        try:
            c.execute("DELETE FROM smart_albums WHERE id = ?", (smart_id,))
            c.commit()
            return {"ok": True}
        finally:
            c.close()

    # ---- 那年今日 ----
    @app.get("/api/memories")
    @memo(600, warm=True)
    def get_memories():
        from ..organize import memories

        c = conn()
        try:
            return [
                {"year": m["year"], "years_ago": m["years_ago"], "count": m["count"],
                 "assets": [summarize(r) for r in m["rows"]]}
                for m in memories(c)
            ]
        finally:
            c.close()

    # ---- 關鍵字 ----
    @app.get("/api/keywords")
    @memo(600, warm=True)
    def keywords(source: str = "all", year: str | None = None, limit: int = 300):
        from .. import keywords as kw

        c = conn()
        try:
            return {"keywords": kw.keyword_counts(c, source, year, max(10, min(limit, 1000))), "years": kw.years(c)}
        finally:
            c.close()

    @app.get("/api/people/groups")
    def people_groups():
        from ..faces import all_groups

        c = conn()
        try:
            return all_groups(c)
        finally:
            c.close()

    @app.post("/api/people/groups")
    def assign_groups(body: dict = Body(...)):
        from ..faces import set_groups

        c = conn()
        try:
            ids = [int(i) for i in body.get("ids") or []]
            set_groups(c, ids, add=body.get("add"), remove=body.get("remove"), replace=body.get("replace"))
            return {"ok": True}
        finally:
            c.close()

    ai_cache: dict = {"at": 0.0, "value": None}

    def cached_ai_status(force: bool = False) -> dict:

        from ..analyzer import ai_status

        now = time.monotonic()
        if force or ai_cache["value"] is None or now - ai_cache["at"] > 15:
            ai_cache["value"] = ai_status(client_factory(), cfg)
            ai_cache["at"] = now
        return ai_cache["value"]

    @app.get("/api/ai/status")
    def ai_state():
        return cached_ai_status(force=True)

    @app.post("/api/ai/test")
    def ai_test(body: dict = Body(default={})):
        """用一張照片實際跑一次分析，回傳花費時間、結果或完整錯誤（不寫入圖庫）。"""

        from ..analyzer import build_prompt, normalize_result
        from ..media import analysis_images

        c = conn()
        try:
            image_id = body.get("id")
            if image_id:
                image = db.get_image(c, int(image_id))
            else:
                image = c.execute(
                    "SELECT * FROM images WHERE status = 'ok' AND media_type = 'photo' ORDER BY sort_at DESC LIMIT 1"
                ).fetchone()
            if image is None:
                raise HTTPException(404, "圖庫裡還沒有照片")
            model = str(body.get("model") or vision_model(cfg))
            out = {"id": image["id"], "name": image["rel_path"].rsplit("/", 1)[-1], "model": model, "ok": False}
            t0 = time.monotonic()
            try:
                path = db.absolute_path(c, image)
                images = analysis_images(path, image["media_type"], bool(image["is_raw"]), cfg.analyze_max_side,
                                         image["duration"], image["orientation"])
                out["prepare_seconds"] = round(time.monotonic() - t0, 1)
                t1 = time.monotonic()
                raw = client_factory().describe(model, build_prompt(cfg, image, len(images)), images)
                out["seconds"] = round(time.monotonic() - t1, 1)
                out["result"] = normalize_result(raw)
                out["ok"] = bool(out["result"]["description"] or out["result"]["tags"])
                if not out["ok"]:
                    out["error"] = "模型回傳空白結果"
            except Exception as exc:  # noqa: BLE001  診斷用：把任何錯誤原封不動回報
                out["seconds"] = round(time.monotonic() - t0, 1)
                out["error"] = f"{type(exc).__name__}：{exc}"
            return out
        finally:
            c.close()

    @app.post("/api/ollama/start")
    def ollama_start(body: dict = Body(default={})):
        """設定引導用：打開已安裝的 Ollama（Mac 上就是開啟 Ollama App）。"""
        from ..analyzer import ollama_installed

        info = ollama_installed()
        if not info["installed"]:
            raise HTTPException(400, "還沒有安裝 Ollama")
        import subprocess

        try:
            if sys.platform == "darwin" and info.get("app"):
                subprocess.Popen(["open", "-a", info["app"]])
            else:
                subprocess.Popen([info["cli"], "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                 start_new_session=True)
        except OSError as exc:
            raise HTTPException(500, f"無法啟動 Ollama：{exc}") from exc
        ai_cache["at"] = 0.0
        return {"ok": True}

    @app.get("/api/ollama/status")
    def ollama_status():
        """Ollama 裝了沒、版本、能不能在 App 裡一鍵安裝。"""
        from .. import ollama_setup

        out = ollama_setup.status()
        out["running_version"] = ollama_setup.running_version(cfg.ollama_url)
        out["running"] = bool(out["running_version"])
        return out

    @app.post("/api/ollama/install")
    def ollama_install(body: dict = Body(default={})):
        """本人按「下載並安裝／更新 Ollama」：從 Ollama 官方下載，檢查簽章後裝好並打開（只在 Mac）。"""
        from .. import ollama_setup

        if not ollama_setup.status()["can_install"]:
            raise HTTPException(400, "一鍵安裝只支援 Mac。其他系統請到 ollama.com 下載。")
        ai_cache["at"] = 0.0
        return jobs().submit("ollama_install")

    @app.get("/api/models/compare")
    def model_compare_last():
        from .. import compare_models

        c = conn()
        try:
            return {"result": compare_models.last(c)}
        finally:
            c.close()

    @app.post("/api/models/compare")
    def model_compare(body: dict = Body(...)):
        """實測比較：用幾張自己的照片讓兩個模型各跑一次（不寫進圖庫）。"""
        from .. import compare_models

        names = [str(x).strip() for x in body.get("models") or [] if str(x).strip()]
        if len(set(names)) < 2:
            raise HTTPException(400, "請選兩個不同的模型來比較")
        try:
            installed = client_factory().list_models()
        except OllamaUnavailable as exc:
            raise HTTPException(400, str(exc)) from exc

        missing = [n for n in names if not any(same_model(n, i) for i in installed)]
        if missing:
            raise HTTPException(400, f"還沒下載：{'、'.join(missing)}。請先下載再比較。")
        try:
            n = max(2, min(compare_models.MAX_PHOTOS, int(body.get("n") or 8)))
        except (TypeError, ValueError):
            n = 8
        return jobs().submit("model_compare", models=names[:compare_models.MAX_MODELS], n=n)

    @app.post("/api/ollama/test")
    def ollama_test(body: dict = Body(...)):
        url = str(body.get("url") or cfg.ollama_url).strip().rstrip("/")
        try:
            models = OllamaClient(url, 8).installed()
            return {"ok": True, "count": len(models)}
        except OllamaUnavailable as exc:
            return {"ok": False, "error": str(exc)}

    ctx.ai_cache = ai_cache
    ctx.cached_ai_status = cached_ai_status
    ctx.get_image_or_404 = get_image_or_404
