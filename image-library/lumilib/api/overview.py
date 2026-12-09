"""總覽首頁、資訊欄的文件摘要、待辦、主動提醒。"""

from __future__ import annotations

from fastapi import Body, HTTPException


def register(app, ctx):
    cfg = ctx.cfg
    conn = ctx.conn
    jobs = ctx.jobs

    # ---- 總覽首頁：一頁看完整體狀況（只讀目錄，都很快；淘汰檢查只用算好的結果） ----
    @app.get("/api/overview")
    def overview():
        import json as _json
        from datetime import datetime, timedelta, timezone

        from ..retire import _name_of

        c = conn()
        try:
            from .. import statcache

            # 一百萬個檔案時，整個目錄的統計每項要一兩秒：用存好的（目錄變了在背景重算，見 statcache）
            wk = statcache.get(c, "week", cfg.db_path)
            week = wk["since"]
            recent = {"n": sum(k["n"] for k in wk["kinds"]), "b": sum(k["b"] for k in wk["kinds"])}
            # 最新加入的：沿著編號由新到舊找（新檔案的編號比較大），不把這週的幾十萬個全部排序；照片排前面（有縮圖，一眼看得出是什麼）
            # （只看最後加入的 400 個；這週加入的少時，也不會為了找它們把整張表從頭看到尾）
            latest = c.execute("SELECT f.id, f.name, f.kind, f.size, f.mtime, f.root_id, f.image_id, f.first_seen, d.path AS folder, "
                               "(SELECT ok FROM file_covers v WHERE v.file_id = f.id) AS cover FROM files f JOIN folders d ON d.id = f.folder_id "
                               "WHERE f.status = 'ok' ORDER BY f.id DESC LIMIT 400").fetchall()
            latest = sorted((r for r in latest if r["first_seen"] >= week), key=lambda r: r["image_id"] is None)[:12]  # sorted 保持由新到舊
            newest = [{"type": "file", "id": r["id"], "name": r["name"], "kind": r["kind"], "size": r["size"], "mtime": r["mtime"],
                       "root_id": r["root_id"], "folder": r["folder"], "image_id": r["image_id"], "cover": bool(r["cover"])}
                      for r in latest]
            # 要你決定的事（硬碟狀況、計畫卡、請你確認、待刪除）都在「待辦」；這裡只列硬碟的掃描狀況
            attention = []
            old = (datetime.now(timezone.utc) - timedelta(days=180)).isoformat(timespec="seconds")
            roots = c.execute("SELECT * FROM roots ORDER BY name").fetchall()
            for r in roots:
                name = _name_of(c, r)
                if not r["last_scan"]:
                    attention.append({"kind": "never", "level": "info", "name": name, "href": "/drives"})
                elif r["scan_state"] == "partial":
                    attention.append({"kind": "partial", "level": "info", "name": name, "href": "/drives"})
                elif r["last_scan"] < old:
                    attention.append({"kind": "stale", "level": "info", "name": name, "date": r["last_scan"], "href": "/drives"})
            from .. import inbox as _inbox

            waiting = _inbox.count(c)
            retire = []
            runs = {r["root_id"]: _json.loads(r["summary"]) for r in c.execute("SELECT root_id, summary FROM retire_runs")}
            for r in roots:
                sm = runs.get(r["id"])
                item = {"root_id": r["id"], "name": _name_of(c, r), "checked": sm is not None}
                if sm:
                    item.update({"ready": sm["ready"], "total": sm["total"], "only": sm["states"]["only"], "maybe": sm["states"]["maybe"],
                                 "risky": sm["states"]["risky"], "copy": sm["states"]["copy"], "computed_at": sm["computed_at"]})
                retire.append(item)
            from ..insight import week_report

            # 每年的檔案（依修改日期）：原本在「檔案分析」，併進總覽
            years = statcache.get(c, "years", cfg.db_path)
            return {"recent": {"files": recent["n"], "bytes": recent["b"], "items": newest}, "attention": attention, "retire": retire,
                    "week": week_report(c, db_path=cfg.db_path), "inbox": waiting, "years": years}
        finally:
            c.close()

    # ---- 文件的關鍵字、AI 摘要、別顆硬碟上的副本（資訊欄） ----
    @app.get("/api/files/{file_id:int}/insight")
    def file_insight(file_id: int):
        from ..insight import insight

        c = conn()
        try:
            return insight(c, file_id)
        except ValueError as e:
            raise HTTPException(404, str(e)) from e
        finally:
            c.close()

    @app.post("/api/files/{file_id:int}/summary")
    def file_summary(file_id: int, body: dict = Body(default={})):
        """請 AI 寫摘要：預設用這台電腦上的模型；雲端服務要本人允許傳文件內容才送。"""
        from .. import llm as llm_mod
        from ..insight import summarize

        if llm_mod.is_remote(cfg) and not cfg.assistant_cloud_content:
            raise HTTPException(400, "助理現在設成雲端服務，而且沒有允許傳文件內容；請到「設定 → AI 助理」改用這台電腦上的模型，或允許傳文件內容")
        c = conn()
        try:
            return {"summary": summarize(c, llm_mod.make_llm(cfg, jobs().client_factory()), file_id, str(body.get("lang") or "zh-Hant"))}
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        except Exception as e:  # noqa: BLE001  模型沒開、太久沒回應…
            raise HTTPException(503, f"AI 沒辦法回答：{e}") from e
        finally:
            c.close()

    # ---- 待辦：所有等你決定的事集中在一個地方 ----
    @app.get("/api/inbox")
    def inbox_list():
        from .. import inbox

        c = conn()
        try:
            return inbox.build(c)
        finally:
            c.close()

    # ---- 主動提醒（只提醒不動手；每一則可以先不要提醒七天） ----
    @app.get("/api/reminders")
    def reminders_list(limit: int = 8):
        from .. import reminders

        c = conn()
        try:
            items = reminders.compute(c, max(1, min(int(limit), 20)))
            return {"items": items, "count": len(items)}
        finally:
            c.close()

    @app.post("/api/reminders/snooze")
    def reminders_snooze(body: dict = Body(...)):
        from .. import reminders

        c = conn()
        try:
            reminders.snooze(c, str(body.get("key") or ""), int(body.get("days") or 7))
            return {"ok": True}
        finally:
            c.close()
