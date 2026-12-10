"""重複照片、智慧相簿、回憶、器材、關鍵字、人物分類 API（從 server.py 拆出來，內容不變）。"""

from fastapi import Body, HTTPException
from .. import db
from ..search import search, summarize


def register(app, ctx):
    app = ctx.app
    cfg = ctx.cfg
    conn = ctx.conn
    memo = ctx.memo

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

    # ---- 器材與關鍵字 ----
    @app.get("/api/gear")
    @memo(600, warm=True)
    def gear_stats():
        from .. import gear

        c = conn()
        try:
            return gear.stats(c)
        finally:
            c.close()

    @app.get("/api/gear/assets")
    def gear_assets(camera: str | None = None, lens: str | None = None, focal: str | None = None,
                    aperture: str | None = None, iso: str | None = None):
        from .. import gear

        c = conn()
        try:
            rows = gear.assets(c, camera=camera, lens=lens, focal=focal, aperture=aperture, iso=iso)
            return {"count": len(rows), "assets": [summarize(r) for r in rows]}
        finally:
            c.close()

    @app.get("/api/keywords")
    @memo(600, warm=True)
    def keywords(source: str = "all", year: str | None = None, limit: int = 300):
        from .. import gear

        c = conn()
        try:
            return {"keywords": gear.keyword_counts(c, source, year, max(10, min(limit, 1000))), "years": gear.years(c)}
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
