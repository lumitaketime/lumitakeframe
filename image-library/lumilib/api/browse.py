"""瀏覽：佔比圖、類型統計、資料夾、資料夾喜好與封面、喜好項目。"""

from __future__ import annotations

from pathlib import Path

from fastapi import Body, HTTPException

from .. import db, fileops
from ..search import STACK_COUNT_SQL, summarize


def register(app, ctx):
    _root_dict = ctx._root_dict
    conn = ctx.conn
    folder_cover = ctx.folder_cover
    folder_pref = ctx.folder_pref
    memo = ctx.memo

    @app.get("/api/usage/tree")
    def usage_tree_api(root: int, path: str = "", px: int = 1_000_000, max_nodes: int = 30_000, depth: int = 64):
        """佔比圖與連線圖：一路拆到每個資料夾與檔案（小到畫不出來的合併成「其他」）。只讀資料庫。"""
        from ..usage import usage_tree

        c = conn()
        try:
            data = usage_tree(c, root, path, px=max(10_000, min(px, 20_000_000)), max_nodes=max(50, min(max_nodes, 60_000)),
                              depth=max(1, min(depth, 64)))
            if data is None:
                raise HTTPException(404, "找不到這個資料夾")
            return data
        finally:
            c.close()

    @app.get("/api/usage/rest")
    def usage_rest_api(folder: int, below: int, offset: int = 0, limit: int = 200):
        """「其他」裡面有哪些項目（由大到小）。"""
        from ..usage import usage_rest

        c = conn()
        try:
            return usage_rest(c, folder, below, max(0, offset), max(1, min(500, limit)))
        finally:
            c.close()

    @app.get("/api/location/kinds")
    def location_kinds_api(root: int, path: str = ""):
        """資訊欄：這個資料夾（含子資料夾）裡各類型佔多少。"""
        from ..catalog import subtree_kinds

        c = conn()
        try:
            kinds = subtree_kinds(c, root, path)
            if kinds is None:
                raise HTTPException(404, "找不到這個資料夾")
            return {"kinds": kinds}
        finally:
            c.close()

    @app.get("/api/items/groups")
    def items_groups_api(group: str, root: int | None = None, path: str = "", kind: str | None = None, label: str | None = None,
                         category: str | None = None):
        """分組的標題與每組的數量（列表與圖像檢視用來畫出每一段的標題）。"""
        from ..catalog import item_groups

        c = conn()
        try:
            data = item_groups(c, group, root_id=root, path=path, kind=kind, label=label, category=category)
            if data is None:
                raise HTTPException(404, "找不到這個位置或分組方式")
            return data
        finally:
            c.close()

    @app.get("/api/location")
    def location_api(root: int, path: str = ""):
        from ..catalog import location_info

        c = conn()
        try:
            info = location_info(c, root, path)
            if info is None:
                raise HTTPException(404, "找不到這個資料夾")
            return info
        finally:
            c.close()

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
            # 硬碟目錄：所有子資料夾（含沒有照片的、空的）與總大小；硬碟拔掉時也看得到
            from ..catalog import folder_listing

            listing = folder_listing(c, r["id"], path)
            if listing:
                for sf in listing["subfolders"]:
                    if sf["status"] != "ok":
                        continue
                    child = children.setdefault(sf["name"], {"name": sf["name"], "path": sf["path"], "count": 0, "cover": None,
                                                             "latest": "", "cover_custom": False})
                    child.update(files=sf["files"], bytes=sf["bytes"], subfolders=sf["subfolders"])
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
                "catalog": catalog_payload(listing),
            }
        finally:
            c.close()

    OTHER_FILES_LIMIT = 20000

    def catalog_payload(listing: dict | None) -> dict | None:
        """資料夾的目錄資料：總數、各類型佔多少、照片以外的檔案（精簡格式：[id, 名稱, 類型, 大小, 修改時間]）。"""
        if listing is None:
            return None
        media = ("photo", "raw", "video")
        others = [f for f in listing["files"] if f["status"] == "ok" and not (f["kind"] in media and f["image_id"])]
        return {
            "total_files": listing["total_files"], "total_bytes": listing["total_bytes"],
            "files_here": listing["files_here"], "bytes_here": listing["bytes_here"],
            "kinds": listing["kinds"],
            "files": [[f["id"], f["name"], f["kind"], f["size"], f["mtime"]] for f in others[:OTHER_FILES_LIMIT]],
            "files_total": len(others),
            "missing": [f["name"] for f in listing["files"] if f["status"] != "ok"][:200],
        }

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

    @app.post("/api/favorites/link")
    def set_favorite_link(body: dict = Body(...)):
        """把檔案或側邊欄的項目釘到「喜好項目」（on＝false 就拿掉）。只記在目錄裡，不動硬碟上的檔案。"""
        href = str(body.get("href") or "")
        kind = str(body.get("kind") or "")
        # 只接受 Re'memor 自己的頁面（不能是外部網址）
        if not href.startswith("/") or href.startswith("//") or len(href) > 2000 or kind not in ("file", "link"):
            raise HTTPException(400, "這個項目不能放進喜好項目")
        c = conn()
        try:
            if body.get("on", True):
                name = str(body.get("name") or "").strip()[:200] or href
                top = c.execute("SELECT MAX(m) FROM (SELECT MAX(position) AS m FROM folder_prefs WHERE favorite = 1 "
                                "UNION ALL SELECT MAX(position) FROM sidebar_links)").fetchone()[0]
                c.execute("INSERT INTO sidebar_links (href, kind, ref, name, icon, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) "
                          "ON CONFLICT(href) DO UPDATE SET name = excluded.name, ref = excluded.ref, icon = excluded.icon",
                          (href, kind, str(body.get("ref") or "")[:200] or None, name, str(body.get("icon") or "")[:40] or None,
                           (top if top is not None else -1) + 1, db.now_iso()))
            else:
                c.execute("DELETE FROM sidebar_links WHERE href = ?", (href,))
            c.commit()
            return {"ok": True}
        finally:
            c.close()

    @app.post("/api/favorites/order")
    def set_favorites_order(body: dict = Body(...)):
        """拖曳排好的「喜好項目」順序：items 是 [{kind: folder, root_id, path} 或 {kind: file／link, href}]，依序存成 0、1、2…"""
        c = conn()
        try:
            for pos, it in enumerate(body.get("items") or []):
                if not isinstance(it, dict):
                    continue
                if it.get("kind") == "folder":
                    root_id, path = int(it.get("root_id") or 0), str(it.get("path") or "").strip("/")
                    c.execute("UPDATE folder_prefs SET position = ? WHERE root_id = ? AND path = ?", (pos, root_id, path))
                else:
                    c.execute("UPDATE sidebar_links SET position = ? WHERE href = ?", (pos, str(it.get("href") or "")))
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
