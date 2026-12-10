"""登入、伺服器狀態 API（從 server.py 拆出來，內容不變）。"""

import sys
from pathlib import Path
from urllib.parse import quote
from fastapi import Body, HTTPException, Request
from fastapi.responses import JSONResponse
from .. import __version__, db
from ..net import ca_file
from ..auth import COOKIE, SESSION_DAYS
from ..media import tool_status


def register(app, ctx):
    app = ctx.app
    auth = ctx.auth

    def cached_ai_status(*args, **kwargs):
        return ctx.cached_ai_status(*args, **kwargs)

    cfg = ctx.cfg
    conn = ctx.conn
    jobs = ctx.jobs

    def roots(*args, **kwargs):
        return ctx.roots(*args, **kwargs)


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
                "stats": db.stats(c),
                "roots": roots,
                "jobs": jobs().snapshot(),
                "models": {"vision": cfg.vision_model, "embed": cfg.embed_model, "language": cfg.language},
                "tools": tool_status(),
                "ssl_ca": bool(ca_file()),
                "ai": cached_ai_status(),
                "ui": {"viewer_rating_bar": cfg.viewer_rating_bar, "nav_hidden": cfg.nav_hidden, "pinned_tools": cfg.pinned_tools,
                       "grid_style": cfg.grid_style, "onboarded": cfg.onboarded,
                       "album_sort": cfg.album_sort, "folder_sort": cfg.folder_sort},
                "favorites": favorites(c),
                "local": request.state.local,
                "platform": sys.platform,
                "home": str(cfg.home) if request.state.local else None,
            }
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
        """側邊欄的「收藏」：收藏的相簿與資料夾。"""
        out = [{"kind": "album", "id": r["id"], "name": r["name"], "href": f"/albums/{r['id']}"}
               for r in c.execute("SELECT id, name FROM albums WHERE favorite = 1 ORDER BY position IS NULL, position, name")]
        for r in c.execute("SELECT p.root_id, p.path, r.name AS root_name FROM folder_prefs p JOIN roots r ON r.id = p.root_id "
                           "WHERE p.favorite = 1 ORDER BY p.position IS NULL, p.position, p.path"):
            name = r["path"].rsplit("/", 1)[-1] if r["path"] else r["root_name"]
            href = f"/folders/{r['root_id']}" + (f"?path={quote(r['path'], safe='')}" if r["path"] else "")
            out.append({"kind": "folder", "name": name, "href": href})
        return out

    def _root_dict(c, r) -> dict:
        custom = folder_cover(c, r["id"], "")
        cover = {"id": custom} if custom else c.execute(
            "SELECT id FROM images WHERE root_id = ? AND status = 'ok' AND thumb_ok = 1 ORDER BY sort_at DESC LIMIT 1",
            (r["id"],),
        ).fetchone()
        return {
            "id": r["id"], "name": r["name"], "path": r["path"], "online": Path(r["path"]).is_dir(),
            "count": r["image_count"] if "image_count" in r.keys() else c.execute(
                "SELECT COUNT(*) FROM images WHERE root_id = ? AND status = 'ok'", (r["id"],)).fetchone()[0],
            "last_scan": r["last_scan"], "cover": cover["id"] if cover else None, "cover_custom": bool(custom),
            "favorite": folder_pref(c, r["id"], "")[0], "position": folder_pref(c, r["id"], "")[1],
        }

    ctx._root_dict = _root_dict
    ctx.folder_cover = folder_cover
    ctx.folder_pref = folder_pref
