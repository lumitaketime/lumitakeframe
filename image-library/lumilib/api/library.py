"""資料夾、相簿、圖庫資料夾 API（從 server.py 拆出來，內容不變）。"""

from pathlib import Path
from fastapi import Body, HTTPException
from .. import db, fileops
from ..search import STACK_COUNT_SQL, summarize


def register(app, ctx):

    def _root_dict(*args, **kwargs):
        return ctx._root_dict(*args, **kwargs)

    app = ctx.app
    cfg = ctx.cfg
    conn = ctx.conn

    def folder_cover(*args, **kwargs):
        return ctx.folder_cover(*args, **kwargs)


    def folder_pref(*args, **kwargs):
        return ctx.folder_pref(*args, **kwargs)

    jobs = ctx.jobs
    memo = ctx.memo

    # ---- 資料夾 ----
    @app.get("/api/folders")
    @memo(20)
    def folders(root: int | None = None, path: str = ""):
        c = conn()
        try:
            if root is None:
                return {"roots": [_root_dict(c, r) for r in db.list_roots(c)]}
            r = db.get_root(c, root)
            if r is None:
                raise HTTPException(404, "找不到資料夾")
            path = path.strip("/")
            prefix = f"{path}/" if path else ""
            esc = prefix.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            rows = c.execute(
                "SELECT folder, COUNT(*) AS count, MAX(sort_at) AS latest, id FROM images "
                "WHERE root_id = ? AND status = 'ok' AND folder LIKE ? ESCAPE '\\' GROUP BY folder",
                (r["id"], esc + "%"),
            ).fetchall()
            children: dict[str, dict] = {}
            for row in rows:
                if row["folder"] == path:
                    continue
                name = row["folder"][len(prefix):].split("/")[0]
                child = children.setdefault(name, {"name": name, "path": prefix + name, "count": 0, "cover": None, "latest": "", "cover_custom": False})
                child["count"] += row["count"]
                if (row["latest"] or "") >= child["latest"]:
                    child["latest"], child["cover"] = row["latest"] or "", row["id"]
            # 使用者自訂的封面優先
            for child in children.values():
                custom = folder_cover(c, r["id"], child["path"])
                if custom:
                    child["cover"], child["cover_custom"] = custom, True
                child["favorite"], child["position"] = folder_pref(c, r["id"], child["path"])
            here_custom = folder_cover(c, r["id"], path) if path else None
            assets = c.execute(
                f"SELECT i.*, {STACK_COUNT_SQL} FROM images i WHERE i.root_id = ? AND i.folder = ? AND i.status = 'ok' "
                "AND i.stack_top = 1 ORDER BY i.sort_at DESC, i.id DESC",
                (r["id"], path),
            ).fetchall()
            crumbs, acc = [], []
            for part in [p for p in path.split("/") if p]:
                acc.append(part)
                crumbs.append({"name": part, "path": "/".join(acc)})
            root_info = _root_dict(c, r)
            return {
                "root": root_info,
                "path": path,
                "abs_path": str(Path(r["path"]).joinpath(*[p for p in path.split("/") if p])),
                "crumbs": crumbs,
                "folders": sorted(children.values(), key=lambda x: x["name"].lower()),
                "assets": [summarize(a) for a in assets],
                "cover": here_custom if path else root_info["cover"],
                "cover_custom": bool(here_custom) if path else root_info["cover_custom"],
            }
        finally:
            c.close()

    @app.post("/api/folders/prefs")
    def set_folder_prefs(body: dict = Body(...)):
        """收藏資料夾（只影響顯示）。"""
        c = conn()
        try:
            root_id, path = int(body.get("root_id") or 0), str(body.get("path") or "").strip("/")
            if db.get_root(c, root_id) is None:
                raise HTTPException(404, "找不到資料夾")
            c.execute("INSERT OR IGNORE INTO folder_prefs (root_id, path) VALUES (?, ?)", (root_id, path))
            if "favorite" in body:
                c.execute("UPDATE folder_prefs SET favorite = ? WHERE root_id = ? AND path = ?", (1 if body["favorite"] else 0, root_id, path))
            c.commit()
            return {"ok": True}
        finally:
            c.close()

    @app.post("/api/folders/order")
    def set_folder_order(body: dict = Body(...)):
        """拖曳排好的顯示順序：items 是 [{root_id, path}]，依序存成 0、1、2…（不會動到硬碟上的檔案）。"""
        c = conn()
        try:
            for pos, it in enumerate(body.get("items") or []):
                root_id, path = int(it.get("root_id") or 0), str(it.get("path") or "").strip("/")
                c.execute("INSERT OR IGNORE INTO folder_prefs (root_id, path) VALUES (?, ?)", (root_id, path))
                c.execute("UPDATE folder_prefs SET position = ? WHERE root_id = ? AND path = ?", (pos, root_id, path))
            c.commit()
            return {"ok": True}
        finally:
            c.close()

    @app.post("/api/folders/cover")
    def set_folder_cover(body: dict = Body(...)):
        """資料夾（或資料夾來源本身，path 為空）的封面；image_id 為空＝改回自動（最新的照片）。"""
        c = conn()
        try:
            root_id = int(body.get("root_id") or 0)
            path = str(body.get("path") or "").strip("/")
            if db.get_root(c, root_id) is None:
                raise HTTPException(404, "找不到資料夾")
            image_id = body.get("image_id")
            if image_id:
                c.execute("INSERT OR REPLACE INTO folder_covers (root_id, path, image_id) VALUES (?, ?, ?)", (root_id, path, int(image_id)))
            else:
                c.execute("DELETE FROM folder_covers WHERE root_id = ? AND path = ?", (root_id, path))
            c.commit()
            return {"ok": True}
        finally:
            c.close()

    @app.get("/api/fs/dirs")
    def fs_dirs(root: int, path: str = ""):
        """搬移時選擇目的地：列出硬碟上真實存在的子資料夾（包含還沒有照片的）。"""
        c = conn()
        try:
            r = db.get_root(c, root)
        finally:
            c.close()
        if r is None:
            raise HTTPException(404, "找不到資料夾")
        base = fileops.safe_folder(Path(r["path"]), path)
        if not base.is_dir():
            raise HTTPException(404, "資料夾不存在或硬碟未連接")
        names = sorted(
            (p.name for p in base.iterdir() if p.is_dir() and not p.name.startswith(".")), key=str.lower
        )
        return {"root": r["id"], "path": path.strip("/"), "dirs": names}

    @app.post("/api/folders")
    def make_folder(body: dict = Body(...)):
        c = conn()
        try:
            return {"path": fileops.create_folder(c, int(body["root_id"]), str(body.get("path", "")))}
        finally:
            c.close()

    @app.post("/api/folders/reveal")
    def reveal_folder(body: dict = Body(...)):
        c = conn()
        try:
            r = db.get_root(c, int(body["root_id"]))
        finally:
            c.close()
        if r is None:
            raise HTTPException(404, "找不到資料夾")
        target = fileops.safe_folder(Path(r["path"]), str(body.get("path", "")))
        if not target.exists():
            raise HTTPException(404, "資料夾不存在或硬碟未連接")
        fileops.reveal(target, select=False)
        return {"ok": True}

    # ---- 相簿 ----
    @app.get("/api/albums")
    def albums():
        c = conn()
        try:
            return db.list_albums(c)
        finally:
            c.close()

    @app.post("/api/albums")
    def new_album(body: dict = Body(...)):
        c = conn()
        try:
            album_id = db.create_album(c, str(body.get("name", "")), [int(i) for i in body.get("ids") or []])
            return db.get_album(c, album_id)
        finally:
            c.close()

    @app.get("/api/albums/{album_id:int}")
    def album(album_id: int):
        c = conn()
        try:
            a = db.get_album(c, album_id)
            if a is None:
                raise HTTPException(404, "找不到相簿")
            rows = c.execute(
                "SELECT i.* FROM images i JOIN album_items ai ON ai.image_id = i.id WHERE ai.album_id = ? "
                "ORDER BY i.sort_at DESC, i.id DESC",
                (album_id,),
            ).fetchall()
            return {**a, "assets": [summarize(r) for r in rows]}
        finally:
            c.close()

    @app.post("/api/albums/{album_id:int}")
    def edit_album(album_id: int, body: dict = Body(...)):
        c = conn()
        try:
            if db.get_album(c, album_id) is None:
                raise HTTPException(404, "找不到相簿")
            db.update_album(c, album_id, name=body.get("name"), description=body.get("description"),
                            cover_id=body.get("cover_id"), favorite=body.get("favorite"))
            return db.get_album(c, album_id)
        finally:
            c.close()

    @app.post("/api/albums/order")
    def set_album_order(body: dict = Body(...)):
        """拖曳排好的相簿順序：ids 依序存成 0、1、2…"""
        c = conn()
        try:
            c.executemany("UPDATE albums SET position = ? WHERE id = ?", [(i, int(a)) for i, a in enumerate(body.get("ids") or [])])
            c.commit()
            return {"ok": True}
        finally:
            c.close()

    @app.delete("/api/albums/{album_id:int}")
    def remove_album(album_id: int):
        c = conn()
        try:
            db.delete_album(c, album_id)
            return {"ok": True}
        finally:
            c.close()

    # ---- 圖庫資料夾（根目錄） ----
    @app.get("/api/roots")
    def roots():
        c = conn()
        try:
            return [_root_dict(c, r) for r in db.list_roots(c)]
        finally:
            c.close()

    @app.post("/api/roots")
    def add_root(body: dict = Body(...)):
        c = conn()
        try:
            r = db.add_root(c, str(body.get("path", "")), body.get("name") or None)
            jobs().submit("scan", roots=[r["name"]])
            return _root_dict(c, r)
        finally:
            c.close()

    @app.post("/api/roots/{root_id:int}")
    def relocate(root_id: int, body: dict = Body(...)):
        c = conn()
        try:
            r = db.relocate_root(c, root_id, str(body.get("path", "")))
            jobs().submit("scan", roots=[r["name"]])
            return _root_dict(c, r)
        finally:
            c.close()

    @app.delete("/api/roots/{root_id:int}")
    def delete_root(root_id: int):
        """移除資料夾：連同縮圖、人臉與分析資料一起清掉（照片檔案不受影響）。"""
        from ..storage import remove_root

        c = conn()
        try:
            return remove_root(c, cfg, root_id)
        except ValueError as exc:
            raise HTTPException(404, str(exc)) from exc
        finally:
            c.close()

    ctx.albums = albums
    ctx.roots = roots
