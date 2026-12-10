"""搜尋、探索、地圖、分析排程 API（從 server.py 拆出來，內容不變）。"""

import json
import sqlite3
from fastapi import Body, HTTPException
from .. import db
from ..analyzer import OllamaUnavailable
from ..media import MediaError
from ..search import search, tag_covers, top_tags


def register(app, ctx):
    app = ctx.app
    cfg = ctx.cfg
    client_factory = ctx.client_factory
    conn = ctx.conn

    def get_image_or_404(*args, **kwargs):
        return ctx.get_image_or_404(*args, **kwargs)

    jobs = ctx.jobs
    memo = ctx.memo

    def scope_sql(*args, **kwargs):
        return ctx.scope_sql(*args, **kwargs)


    # ---- 搜尋與探索 ----
    @app.post("/api/analysis/confirm")
    def analysis_confirm(body: dict = Body(default={})):
        """「每次先問我」的回答：start=true 開始分析，false 稍後再說。"""
        jobs().answer_confirm(bool(body.get("start")))
        return jobs().snapshot()

    @app.get("/api/analysis/schedule")
    def analysis_schedule_status():
        """排程說明與現在能不能分析（設定頁顯示用）。"""
        from ..schedule import analysis_allowed, battery_percent, describe, effective, idle_minutes, on_ac_power

        s = effective(cfg)
        ok, reason = analysis_allowed(cfg)
        idle = idle_minutes()
        return {**s, "summary": describe(s), "ok": ok, "reason": reason, "on_ac": on_ac_power(),
                "battery_now": battery_percent(), "idle_now": round(idle, 1) if idle is not None else None}

    @app.get("/api/analysis/errors")
    def analysis_errors():
        """分析失敗的原因統計（依錯誤訊息分組）。"""
        c = conn()
        try:
            rows = c.execute(
                "SELECT substr(error, 1, 160) AS reason, COUNT(*) AS count FROM images "
                "WHERE status = 'ok' AND analyzed_at IS NULL AND error IS NOT NULL GROUP BY reason ORDER BY count DESC LIMIT 8"
            ).fetchall()
            return [{"reason": r["reason"], "count": r["count"]} for r in rows]
        finally:
            c.close()

    @app.get("/api/search/suggest")
    def search_suggest(q: str = ""):
        from ..search import suggest

        c = conn()
        try:
            return suggest(c, q[:60])
        finally:
            c.close()

    def resolve_scope(c, scope: str):
        """搜尋範圍字串 → (SQL 條件, 參數, 顯示名稱, 附加查詢)。看不懂的範圍就當作全部圖庫。"""
        kind, _, rest = (scope or "").partition(":")
        try:
            if kind == "album":
                aid = int(rest)
                row = c.execute("SELECT name FROM albums WHERE id = ?", (aid,)).fetchone()
                if row:
                    return ("i.id IN (SELECT image_id FROM album_items WHERE album_id = ?)", [aid], f"相簿「{row['name']}」", "")
            elif kind == "smart":
                row = c.execute("SELECT name, query FROM smart_albums WHERE id = ?", (int(rest),)).fetchone()
                if row:
                    return ("1", [], f"智慧相簿「{row['name']}」", row["query"] or "")
            elif kind == "folder":
                rid, _, path = rest.partition(":")
                root = c.execute("SELECT name FROM roots WHERE id = ?", (int(rid),)).fetchone()
                if root:
                    path = path.strip("/")
                    if not path:
                        return ("i.root_id = ?", [int(rid)], f"資料夾「{root['name']}」", "")
                    esc = path.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                    return ("i.root_id = ? AND i.rel_path LIKE ? ESCAPE '\\'", [int(rid), esc + "/%"],
                            f"資料夾「{path.rsplit('/', 1)[-1]}」", "")
            elif kind == "person":
                pid = int(rest)
                row = c.execute("SELECT name FROM persons WHERE id = ?", (pid,)).fetchone()
                if row:
                    return ("i.id IN (SELECT image_id FROM faces WHERE person_id = ?)", [pid], f"「{row['name'] or '未命名人物'}」的照片", "")
            elif kind == "pet":
                pid = int(rest)
                row = c.execute("SELECT name FROM pets WHERE id = ?", (pid,)).fetchone()
                if row:
                    return ("i.id IN (SELECT image_id FROM pet_detections WHERE pet_id = ?)", [pid], f"「{row['name'] or '未命名寵物'}」的照片", "")
            elif kind == "favorites":
                return ("i.favorite = 1", [], "我的最愛", "")
            elif kind == "videos":
                return ("i.media_type = 'video'", [], "影片", "")
            elif kind == "tool":
                from ..quality import blurry, exposure_problems
                from ..tools import screens_and_documents

                if rest == "screens":
                    ids, label = [r["id"] for r, _ in screens_and_documents(c, png_rule=bool(cfg.screen_png_rule))], "截圖與文件"
                elif rest == "blurry":
                    ids, label = [r["id"] for r in blurry(c, float(cfg.blur_threshold))], "模糊照片"
                elif rest == "exposure":
                    ids, label = [r["id"] for r, _ in exposure_problems(c, under_luma=cfg.under_luma, over_frac=cfg.over_percent / 100)], "曝光問題"
                else:
                    ids, label = None, ""
                if ids is not None:
                    # 用 json_each 帶入一大串 id，不受 SQL 參數數量上限影響
                    return ("i.id IN (SELECT value FROM json_each(?))", [json.dumps(ids)], label, "")
        except (ValueError, sqlite3.Error):
            pass
        return None

    @app.get("/api/search")
    @memo(20)
    def do_search(q: str = "", limit: int = 200, offset: int = 0, semantic: int = 0, smart: int = 1, scope: str = ""):
        from ..analyzer import rewrite_query
        from ..search import parse_query

        limit = max(1, min(limit, 1000))
        c = conn()
        warnings = []
        try:
            sc = resolve_scope(c, scope) if scope else None
            scope_label = ""
            if sc:
                scope_sql, scope_params, scope_label, extra_q = sc
                if extra_q:
                    q = f"{extra_q} {q}".strip()
                sc = (scope_sql, scope_params)
            terms = parse_query(q).terms
            groups, english = None, ""
            if smart and cfg.query_rewrite and terms:
                try:
                    rw = rewrite_query(client_factory(), cfg.search_model, terms)
                    groups, english = rw["groups"], rw["english"]
                except Exception as exc:  # noqa: BLE001  改寫失敗就只用原本的關鍵字，不打擾使用者
                    print(f"查詢改寫失敗，改用原始關鍵字：{exc}", flush=True)
            clip_rank = None
            if smart and cfg.clip_enabled and terms:
                from .. import clip as clipmod

                if clipmod.model_installed(cfg, cfg.clip_model):
                    multi = clipmod.is_multilingual(cfg.clip_model, cfg)
                    texts = [q if multi else (english or q)]
                    if english and multi:
                        texts.append(english)

                    def clip_rank(_texts, allowed, _c=c, _t=texts):
                        return clipmod.rank(_c, cfg, _t, allowed)
            use_sem = bool(semantic and cfg.embed_model)
            try:
                result = search(c, q, limit=limit, offset=max(0, offset), semantic=use_sem,
                                embedder=client_factory() if use_sem else None, embed_model=cfg.embed_model,
                                groups=groups, clip_rank=clip_rank, scope=sc)
            except (OllamaUnavailable, MediaError) as exc:
                warnings.append(str(exc))
                result = search(c, q, limit=limit, offset=max(0, offset), groups=groups, scope=sc)
            if warnings:
                result["warning"] = "；".join(warnings)
            result["english"] = english
            result["scope"] = {"key": scope, "label": scope_label} if scope_label else None
            return result
        finally:
            c.close()

    @app.post("/api/assets/{image_id:int}/translate")
    def translate(image_id: int, body: dict = Body(default={})):
        from ..analyzer import translate_analysis

        c = conn()
        try:
            image = get_image_or_404(c, image_id)
        finally:
            c.close()
        if not image["description"]:
            raise HTTPException(400, "這張還沒有 AI 描述")
        try:
            return translate_analysis(client_factory(), cfg.search_model, image["description"],
                                      db.json_list(image["tags"]), body.get("language") or cfg.language)
        except OllamaUnavailable as exc:
            raise HTTPException(503, str(exc))

    @app.get("/api/explore")
    @memo(600, warm=True)
    def explore():
        c = conn()
        try:
            tags = top_tags(c, 40)
            covers = tag_covers(c, [t for t, _ in tags])

            def grouped(column: str, limit: int = 20):
                rows = c.execute(
                    f"SELECT {column} AS value, COUNT(*) AS count, id FROM images WHERE status = 'ok' AND thumb_ok = 1 "
                    f"AND {column} IS NOT NULL AND {column} != '' GROUP BY {column} ORDER BY count DESC LIMIT ?",
                    (limit,),
                ).fetchall()
                return [{"value": r["value"], "count": r["count"], "cover": r["id"]} for r in rows]

            years = c.execute(
                "SELECT substr(sort_at, 1, 4) AS value, COUNT(*) AS count, MAX(id) AS id FROM images "
                "WHERE status = 'ok' AND sort_at IS NOT NULL GROUP BY value ORDER BY value DESC"
            ).fetchall()
            from ..faces import list_persons

            places = c.execute(
                "SELECT place AS value, COUNT(*) AS count, MAX(id) AS id FROM images "
                "WHERE status = 'ok' AND thumb_ok = 1 AND place IS NOT NULL AND place != '' "
                "GROUP BY place ORDER BY count DESC LIMIT 30"
            ).fetchall()
            return {
                "places": [{"value": r["value"], "count": r["count"], "cover": r["id"]} for r in places],
                "people": list_persons(c)[:24],
                "tags": [{"value": t, "count": n, "cover": covers.get(t)} for t, n in tags if covers.get(t)],
                "scenes": grouped("scene", 16),
                "cameras": grouped("camera"),
                "lenses": grouped("lens"),
                "years": [{"value": r["value"], "count": r["count"], "cover": r["id"]} for r in years],
                "gps": c.execute("SELECT COUNT(*) FROM images WHERE status = 'ok' AND lat IS NOT NULL").fetchone()[0],
            }
        finally:
            c.close()

    @app.get("/api/map")
    def map_points():
        """地圖用：[[id, lat, lon], ...]，資料量小，十萬筆也能一次載入。"""
        c = conn()
        try:
            rows = c.execute(
                "SELECT id, lat, lon FROM images WHERE status = 'ok' AND lat IS NOT NULL ORDER BY sort_at DESC"
            ).fetchall()
            return [[r["id"], r["lat"], r["lon"]] for r in rows]
        finally:
            c.close()
