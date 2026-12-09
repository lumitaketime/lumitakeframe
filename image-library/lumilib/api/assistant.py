"""檔案管理助理：問答、對話紀錄、助理提出的動作（本人確認後才執行）。"""

from __future__ import annotations

import json

from fastapi import Body, HTTPException


def register(app, ctx):
    cfg = ctx.cfg
    client_factory = ctx.client_factory
    conn = ctx.conn

    # ---- 檔案管理助理（在這台電腦上執行的語言模型；只查詢、只建議，不改任何檔案） ----
    @app.get("/api/assistant/status")
    def assistant_status():
        from ..assistant import status

        return status(cfg, client_factory())

    @app.post("/api/assistant/test")
    def assistant_test(body: dict = Body(default={})):
        """試一下現在的設定：請模型回一句話（不送任何檔案資料）。"""
        from ..assistant import make_llm

        try:
            reply = make_llm(cfg, client_factory()).complete("請只回答兩個字：可以", max_tokens=20)
            return {"ok": True, "reply": reply[:80]}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc)[:300]}

    @app.post("/api/assistant/models")
    def assistant_models(body: dict = Body(default={})):
        """向服務取得可以用的模型清單（使用者按下按鈕才連線，只送金鑰，不送任何檔案資料）。"""
        from ..llm import PROVIDERS, list_models

        provider = str(body.get("provider") or "")
        if provider not in PROVIDERS or provider == "ollama":
            raise HTTPException(400, "不認得的服務")
        try:
            return {"ok": True, "models": list_models(cfg, provider)[:300]}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc)[:300], "models": []}

    @app.get("/api/assistant/suggestions")
    def assistant_suggestions():
        from ..assistant import suggestions

        c = conn()
        try:
            return suggestions(c, cfg.ocr_scope)
        finally:
            c.close()

    @app.post("/api/assistant/ask")
    def assistant_ask(body: dict = Body(...)):
        """回答一個問題：一行一個 JSON 事件（現在在做什麼、查詢步驟、思考過程、逐字的回答、來源）。
        回答在引擎的背景進行（answering.py）：畫面離開、連線斷掉都會繼續，回來時用 /api/assistant/live/{對話} 接上。"""
        from fastapi.responses import StreamingResponse

        from .. import answering, chats
        from ..assistant import ask, make_llm

        question = str(body.get("question") or "").strip()[:2000]
        if not question:
            raise HTTPException(400, "請輸入問題")
        history = [m for m in (body.get("history") or []) if isinstance(m, dict)][-8:]
        c = conn()
        try:
            # 對話紀錄：沒有指定對話（或已經刪掉）就開一段新的；問題先存，回答在結束時一起存
            chat_id = body.get("chat_id")
            if not (isinstance(chat_id, int) and chats.exists(c, chat_id)):
                chat_id = chats.create(c, question)
            running = answering.get(chat_id)
            if running and not running.done:
                raise HTTPException(409, "這段對話還在回答上一個問題，請等它答完或按「停止」。")
            chats.add_message(c, chat_id, "user", question)
        finally:
            c.close()
        context, lang = str(body.get("context") or "")[:300], str(body.get("lang") or "zh-Hant")

        def produce(run):
            rc = conn()
            try:
                yield from ask(rc, make_llm(cfg, client_factory()), question, history, context, lang,
                               level=cfg.assistant_permission, cloud_content=bool(cfg.assistant_cloud_content), chat_id=chat_id,
                               think=bool(cfg.assistant_think))
            finally:
                rc.close()

        def save(res):
            sc = conn()
            try:
                chats.add_message(sc, chat_id, "assistant", res["text"], res["steps"], res["sources"], res["actions"], res["error"])
            finally:
                sc.close()

        run = answering.start(chat_id, question, produce, save)

        def events():
            yield json.dumps({"type": "chat", "id": chat_id}, ensure_ascii=False) + "\n"
            for ev in run.follow(0):
                yield json.dumps(ev, ensure_ascii=False) + "\n"

        return StreamingResponse(events(), media_type="application/x-ndjson")

    @app.get("/api/assistant/live")
    def assistant_live():
        """正在背景回答的對話（畫面回來時找得到要接上哪一段）。"""
        from .. import answering

        return {"runs": answering.active()}

    @app.get("/api/assistant/live/{chat_id:int}")
    def assistant_follow(chat_id: int, start: int = 0):
        """接上正在進行（或剛結束）的回答：從第 start 個事件開始送。"""
        from fastapi.responses import StreamingResponse

        from .. import answering

        run = answering.get(chat_id)
        if run is None:
            raise HTTPException(404, "這段對話現在沒有在回答")

        def events():
            yield json.dumps({"type": "chat", "id": chat_id, "question": run.question}, ensure_ascii=False) + "\n"
            for ev in run.follow(start):
                yield json.dumps(ev, ensure_ascii=False) + "\n"

        return StreamingResponse(events(), media_type="application/x-ndjson")

    @app.post("/api/assistant/stop")
    def assistant_stop(body: dict = Body(...)):
        """本人按「停止」：停下這段對話正在進行的回答（已經回答的部分會存下來）。"""
        from .. import answering

        try:
            chat_id = int(body.get("chat_id"))
        except (TypeError, ValueError):
            raise HTTPException(400, "缺少對話") from None
        return {"ok": answering.stop(chat_id)}

    # ---- 助理的對話紀錄（只存在這台電腦）----
    @app.get("/api/assistant/chats")
    def assistant_chats():
        from .. import chats

        c = conn()
        try:
            return chats.listing(c)
        finally:
            c.close()

    @app.get("/api/assistant/chats/{chat_id:int}")
    def assistant_chat(chat_id: int):
        from .. import chats

        c = conn()
        try:
            data = chats.load(c, chat_id)
        finally:
            c.close()
        if data is None:
            raise HTTPException(404, "找不到這段對話")
        return data

    @app.post("/api/assistant/chats/delete")
    def assistant_chats_delete(body: dict = Body(...)):
        """刪除對話紀錄（可以一次好幾段）。只刪 Re'memor 存的對話，不動任何檔案、也不影響已經執行的動作。"""
        from .. import chats

        c = conn()
        try:
            return {"deleted": chats.delete(c, body.get("ids") or [])}
        finally:
            c.close()

    @app.post("/api/assistant/chats/rename")
    def assistant_chats_rename(body: dict = Body(...)):
        from .. import chats

        c = conn()
        try:
            chats.rename(c, int(body.get("id") or 0), str(body.get("title") or ""))
            return {"ok": True}
        finally:
            c.close()

    # ---- 助理提出的動作：本人確認後才執行，都可以復原 ----
    @app.get("/api/assistant/actions")
    def assistant_actions(limit: int = 30):
        from ..actions import history

        c = conn()
        try:
            return history(c, limit)
        finally:
            c.close()

    @app.get("/api/assistant/actions/{action_id:int}")
    def assistant_action(action_id: int):
        from ..actions import ActionError, get

        c = conn()
        try:
            return get(c, action_id)
        except ActionError as e:
            raise HTTPException(404, str(e)) from e
        finally:
            c.close()

    def _action_call(body: dict, fn):
        from ..actions import ActionError

        if body.get("confirm") is not True:
            raise HTTPException(400, "需要本人確認")
        c = conn()
        try:
            return fn(c, int(body.get("id")))
        except (TypeError, ValueError) as e:
            if isinstance(e, ActionError):
                raise HTTPException(400, str(e)) from e
            raise HTTPException(400, "動作編號不對") from e
        finally:
            c.close()

    @app.post("/api/assistant/actions/run")
    def assistant_action_run(body: dict = Body(...)):
        """執行助理的提案。只有使用者在畫面上按下確認時才會呼叫（confirm=true），而且只限這台 Mac。"""
        from ..actions import run

        only = body.get("only")
        only = [int(i) for i in only] if isinstance(only, list) else None
        return _action_call(body, lambda c, i: run(c, i, cfg.assistant_permission, only))

    @app.post("/api/assistant/actions/undo")
    def assistant_action_undo(body: dict = Body(...)):
        from ..actions import undo

        return _action_call(body, undo)

    @app.post("/api/assistant/actions/dismiss")
    def assistant_action_dismiss(body: dict = Body(...)):
        from ..actions import dismiss

        return _action_call({**body, "confirm": True}, dismiss)
