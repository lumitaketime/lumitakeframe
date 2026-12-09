"""登入、伺服器狀態、硬碟健康，以及側邊欄共用的小工具（喜好項目、硬碟資訊）。"""

from __future__ import annotations

import sqlite3
import sys
from urllib.parse import quote

from fastapi import Body, HTTPException, Request
from fastapi.responses import JSONResponse

from .. import __version__, db
from ..auth import COOKIE, SESSION_DAYS
from ..media import tool_status
from ..models import vision_model
from ..net import ca_file
from ..server import build_id


def register(app, ctx):
    auth = ctx.auth
    cfg = ctx.cfg
    conn = ctx.conn
    jobs = ctx.jobs

    def cached_ai_status(*args, **kwargs):  # 定義在後面註冊的檔案裡：呼叫時才去拿
        return ctx.cached_ai_status(*args, **kwargs)

    # ---- auth ----
    @app.get("/api/auth/status")
    def auth_status(request: Request):
        local = request.state.local
        return {
            "local": local,
            "required": not local,
            "authenticated": local or auth.verify(request.cookies.get(COOKIE)),
            "has_password": auth.has_password,
        }

    @app.post("/api/auth/login")
    def login(request: Request, body: dict = Body(...)):
        if not auth.check_password(str(body.get("password", ""))):
            raise HTTPException(401, "密碼不正確")
        resp = JSONResponse({"ok": True})
        resp.set_cookie(COOKIE, auth.issue(), max_age=SESSION_DAYS * 86400, httponly=True, samesite="lax")
        return resp

    @app.post("/api/auth/logout")
    def logout(body: dict = Body(default={})):
        resp = JSONResponse({"ok": True})
        resp.delete_cookie(COOKIE)
        return resp

    # ---- 伺服器狀態 ----
    @app.get("/api/server")
    def server_info(request: Request):
        c = conn()
        try:
            roots = [_root_dict(c, r) for r in db.list_roots(c)]
            return {
                "version": __version__,
                "build": build_id(),
                "stats": db.stats(c),
                "roots": roots,
                "jobs": jobs().snapshot(),
                "health_alerts": health_alerts(c),
                "models": {"vision": vision_model(cfg), "vision_auto": not cfg.vision_model, "embed": cfg.embed_model, "language": cfg.language},
                "tools": tool_status(),
                "ssl_ca": bool(ca_file()),
                "ai": cached_ai_status(),
                "ui": {"viewer_rating_bar": cfg.viewer_rating_bar, "pro_tools": cfg.pro_tools, "face_enabled": cfg.face_enabled,
                       "nav_hidden": cfg.nav_hidden, "pinned_tools": cfg.pinned_tools,
                       "grid_style": cfg.grid_style, "onboarded": cfg.onboarded,
                       "album_sort": cfg.album_sort, "folder_sort": cfg.folder_sort, "open_action": cfg.open_action,
                       "start_page": cfg.start_page, "classify_asked": cfg.classify_asked},
                "favorites": favorites(c),
                "local": request.state.local,
                "platform": sys.platform,
                "home": str(cfg.home) if request.state.local else None,
            }
        finally:
            c.close()

    def health_alerts(c) -> list[dict]:
        from ..health import alerts

        try:
            return alerts(c)
        except sqlite3.Error:
            return []

    # ---- 硬碟健康：有狀況先停下來問本人 ----
    @app.get("/api/health")
    def health_list(check: bool = True):
        """每顆接著的硬碟的健康狀態（最近看過的直接用上次的結果；只讀取）。"""
        from .. import health

        c = conn()
        try:
            out, seen = [], set()
            for r in db.list_roots(c):
                key = health.key_of(r)
                online = db.root_online(c, r)
                if key in seen:
                    continue
                seen.add(key)
                h = health.check(c, r) if (online and check) else None
                if h is None:
                    row = c.execute("SELECT * FROM drive_health WHERE key = ?", (key,)).fetchone()
                    h = health.public(row) if row else {"key": key, "name": r["name"], "status": "unknown", "findings": [],
                                                         "io_errors": 0, "needs_decision": False, "decision": None, "smart": None}
                same = [x for x in db.list_roots(c) if health.key_of(x) == key]
                out.append({**h, "online": online, "roots": [x["name"] for x in same], "root_ids": [x["id"] for x in same], "root_id": r["id"]})
            return out
        finally:
            c.close()

    @app.post("/api/health/check")
    def health_check(body: dict = Body(default={})):
        """重新看一次某顆硬碟的自我檢測（使用者按下「重新檢查」）。"""
        from .. import health

        c = conn()
        try:
            root = c.execute("SELECT * FROM roots WHERE id = ?", (int(body.get("root_id") or 0),)).fetchone()
            if root is None:
                raise HTTPException(404, "找不到這個資料夾來源")
            if not db.root_online(c, root):
                raise HTTPException(400, "這顆硬碟沒有接上")
            return health.check(c, root, force=True)
        finally:
            c.close()

    @app.post("/api/health/decide")
    def health_decide(body: dict = Body(...)):
        """本人選擇怎麼處理有狀況的硬碟：pause（先暫停）／light（只記錄檔名、不讀內容）／continue（照常進行）。"""
        from .. import health

        c = conn()
        try:
            return health.decide(c, str(body.get("key") or ""), str(body.get("decision") or ""))
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()

    def folder_cover(c, root_id: int, path: str) -> int | None:
        """使用者自訂的資料夾封面（照片還在才算）。"""
        row = c.execute(
            "SELECT fc.image_id FROM folder_covers fc JOIN images i ON i.id = fc.image_id "
            "WHERE fc.root_id = ? AND fc.path = ? AND i.status = 'ok'", (root_id, path)).fetchone()
        return row[0] if row else None

    def folder_pref(c, root_id: int, path: str) -> tuple[bool, int | None]:
        row = c.execute("SELECT favorite, position FROM folder_prefs WHERE root_id = ? AND path = ?", (root_id, path)).fetchone()
        return (bool(row["favorite"]), row["position"]) if row else (False, None)

    def favorites(c) -> list[dict]:
        """側邊欄的「喜好項目」：收藏的相簿，以及釘選的資料夾、檔案、側邊欄捷徑（後三種依拖曳排好的順序）。"""
        out = [{"kind": "album", "id": r["id"], "name": r["name"], "href": f"/albums/{r['id']}"}  # noqa: E501
               for r in c.execute("SELECT id, name FROM albums WHERE favorite = 1 ORDER BY position IS NULL, position, name")]
        pins = []
        for r in c.execute("SELECT p.root_id, p.path, p.position, r.name AS root_name FROM folder_prefs p JOIN roots r ON r.id = p.root_id "
                           "WHERE p.favorite = 1"):
            name = r["path"].rsplit("/", 1)[-1] if r["path"] else r["root_name"]
            href = f"/folders/{r['root_id']}" + (f"?path={quote(r['path'], safe='')}" if r["path"] else "")
            pins.append({"kind": "folder", "name": name, "href": href, "root_id": r["root_id"], "path": r["path"], "position": r["position"]})
        for r in c.execute("SELECT href, kind, ref, name, icon, position FROM sidebar_links"):
            pins.append({"kind": r["kind"], "name": r["name"], "href": r["href"], "ref": r["ref"], "icon": r["icon"], "position": r["position"]})
        pins.sort(key=lambda p: (p["position"] is None, p["position"] or 0, p["name"]))
        return out + pins

    def _root_dict(c, r) -> dict:
        from ..catalog import root_summary

        custom = folder_cover(c, r["id"], "")
        cover = {"id": custom} if custom else c.execute(
            "SELECT id FROM images WHERE root_id = ? AND status = 'ok' AND thumb_ok = 1 ORDER BY sort_at DESC LIMIT 1",
            (r["id"],),
        ).fetchone()
        return {
            "id": r["id"], "name": r["name"], "path": r["path"], "online": db.root_online(c, r),
            "count": r["image_count"] if "image_count" in r.keys() else c.execute(
                "SELECT COUNT(*) FROM images WHERE root_id = ? AND status = 'ok'", (r["id"],)).fetchone()[0],
            "last_scan": r["last_scan"], "cover": cover["id"] if cover else None, "cover_custom": bool(custom),
            "favorite": folder_pref(c, r["id"], "")[0], "position": folder_pref(c, r["id"], "")[1],
            "catalog": root_summary(c, r),
        }

    ctx._root_dict = _root_dict
    ctx.folder_cover = folder_cover
    ctx.folder_pref = folder_pref
