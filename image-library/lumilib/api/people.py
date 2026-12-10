"""人物與人臉 API（從 server.py 拆出來，內容不變）。"""

from fastapi import Body, HTTPException
from fastapi.responses import FileResponse
from ..search import summarize

from .common import MAX_IDS


def register(app, ctx):
    app = ctx.app
    cfg = ctx.cfg
    conn = ctx.conn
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

    ctx.keep_undo = keep_undo
    ctx.take_undo = take_undo
