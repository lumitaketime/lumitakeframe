"""自動分類、檔案分析與關鍵字雲、分類規則。"""

from __future__ import annotations

from fastapi import Body, HTTPException

from ..server import MAX_IDS


def register(app, ctx):
    cfg = ctx.cfg
    conn = ctx.conn
    jobs = ctx.jobs

    # ---- 自動分類 ----
    @app.get("/api/categories")
    def categories_api():
        """分類清單（每類幾個資料夾、多少檔案）、有幾個要你確認、自動分類的設定、還有幾個資料夾等 AI 看。"""
        from .. import classify

        c = conn()
        try:
            return {"categories": classify.overview(c), "review": classify.review_count(c),
                    "ai_todo": classify.ai_todo(c), "asked": bool(cfg.classify_asked), "unclassified": classify.unclassified_count(c),
                    "rules_auto": bool(cfg.classify_rules_auto), "ai_auto": bool(cfg.classify_ai_auto),
                    "read_text": bool(cfg.classify_read_text), "cloud": bool(cfg.classify_cloud),
                    "remote": __import__("lumilib.llm", fromlist=["is_remote"]).is_remote(cfg)}
        finally:
            c.close()

    @app.post("/api/categories/edit")
    def categories_edit(body: dict = Body(...)):
        """新增、改名、刪除（只能刪自己加的）分類。"""
        from .. import classify

        action = body.get("action")
        c = conn()
        try:
            if action == "add":
                key = classify.add_category(c, str(body.get("name") or ""))
                return {"key": key, "categories": classify.overview(c)}
            if action == "rename":
                classify.rename_category(c, str(body.get("key") or ""), body.get("name"))
            elif action == "delete":
                # 刪除走「提案 → 執行」：記在助理做過的動作裡，可以一鍵復原
                from ..actions import ActionError, propose, run

                try:
                    a = propose(c, "category_rule", {"ops": [{"op": "delete_category", "category": str(body.get("key") or "")}], "source": "user"},
                                cfg.assistant_permission)
                    done = run(c, a["id"], cfg.assistant_permission)
                except ActionError as e:
                    raise HTTPException(400, str(e)) from e
                return {"categories": classify.overview(c), "action": done}
            elif action == "restore":
                return {"restored": classify.restore_defaults(c), "categories": classify.overview(c)}
            else:
                raise HTTPException(400, "未知的動作")
            return {"categories": classify.overview(c)}
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()

    @app.post("/api/classify/consent")
    def classify_consent(body: dict = Body(...)):
        """第一次（或首次使用的教學裡）本人決定要不要自動分類。同意用規則的話，馬上先分一次。"""
        for key, name in (("rules_auto", "classify_rules_auto"), ("ai_auto", "classify_ai_auto"), ("read_text", "classify_read_text")):
            if key in body:
                cfg.save_setting(name, 1 if body[key] else 0)
        cfg.save_setting("classify_asked", 1)
        if body.get("rules_auto"):
            jobs().submit("classify")
        return categories_api()

    @app.get("/api/classify/review/estimate")
    def classify_review_estimate():
        """讓 AI 重新看一遍：要看幾個資料夾、大約幾秒。"""
        from .. import classify

        c = conn()
        try:
            n = len(classify.review_candidates(c))
            u = len(classify.review_candidates(c, only_unclassified=True))
            return {"folders": n, "seconds": classify.review_estimate(c, n),
                    "unclassified": u, "unclassified_seconds": classify.review_estimate(c, u)}
        finally:
            c.close()

    @app.get("/api/category/plans")
    def category_plans():
        """還沒確認的分類計畫卡（例如 AI 看完資料夾後的建議）。"""
        from ..actions import refresh_plan

        c = conn()
        try:
            ids = [r[0] for r in c.execute("SELECT id FROM assistant_actions WHERE kind = 'category_plan' AND state = 'proposed' ORDER BY id DESC LIMIT 5")]
            plans = [refresh_plan(c, i) for i in ids]
            return {"plans": [a for a in plans if a["state"] == "proposed"]}
        finally:
            c.close()

    @app.post("/api/classify/run")
    def classify_run(body: dict = Body(default={})):
        """立即分類：只用規則（很快），或 now＝true 時連 AI 一起、不等夜間時段；review＝讓 AI 把所有資料夾重新看一遍。"""
        if body.get("review"):
            return jobs().submit("classify_review", targets=body.get("categories") or None, only_unclassified=bool(body.get("only_unclassified")))
        if body.get("ai"):
            return jobs().submit("classify_ai", now=True)
        return jobs().submit("classify", no_ai=True)

    @app.get("/api/category/of")
    def category_of(folder: int | None = None, file: int | None = None):
        from .. import classify

        if folder is None and file is None:
            raise HTTPException(400, "要指定一個資料夾或檔案")
        c = conn()
        try:
            return classify.of(c, folder=folder, file=file)
        finally:
            c.close()

    @app.post("/api/category/set")
    def category_set(body: dict = Body(...)):
        """本人設定分類（category：分類代號／null＝不分類／"auto"＝回到自動）。回傳名稱相近、可以一起改的資料夾。"""
        from .. import classify

        c = conn()
        try:
            out = classify.set_user(c, folder=body.get("folder"), file=body.get("file"), category=body.get("category", "auto"))
            return {"similar": len(out["similar"]), "sample": [s["name"] for s in out["similar"][:5]], "tokens": out["tokens"],
                    "category": classify.of(c, folder=body.get("folder"), file=body.get("file"))}
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()

    @app.post("/api/category/learn")
    def category_learn(body: dict = Body(...)):
        """本人同意「名稱相近的資料夾也照這樣分」。"""
        from .. import classify

        c = conn()
        try:
            return {"folders": classify.learn(c, int(body.get("folder") or 0), str(body.get("category") or ""))}
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()

    @app.get("/api/category/review")
    def category_review():
        """AI 沒把握、請本人確認的資料夾。"""
        from .. import classify

        c = conn()
        try:
            return {"items": classify.review_list(c)}
        finally:
            c.close()

    @app.post("/api/category/review/accept")
    def category_accept(body: dict = Body(...)):
        from .. import classify

        c = conn()
        try:
            return {"accepted": classify.accept(c, [int(x) for x in body.get("folders") or []][:MAX_IDS])}
        finally:
            c.close()

    # ---- 檔案分析與關鍵字雲 ----
    @app.get("/api/analysis")
    def analysis_api(limit: int = 150):
        """類型、年份分布、最常出現的詞（只讀目錄資料庫）。"""
        from .. import analysis

        c = conn()
        try:
            return {**analysis.file_stats(c), **analysis.keywords(c, max(10, min(limit, 300)))}
        finally:
            c.close()

    @app.post("/api/analysis/run")
    def analysis_run(body: dict = Body(default={})):
        """重新找出常見的詞（背景工作）。"""
        return jobs().submit("keywords")

    @app.get("/api/analysis/word")
    def analysis_word(w: str):
        """按一個詞：出現在哪些資料夾、哪些檔案，這些資料夾現在分在哪些類。"""
        from .. import analysis

        if not w.strip():
            raise HTTPException(400, "請指定一個詞")
        c = conn()
        try:
            return analysis.word_detail(c, w.strip()[:40])
        finally:
            c.close()

    @app.post("/api/category/rule/propose")
    def category_rule_propose(body: dict = Body(...)):
        """關鍵字雲按「分到某分類」：先算出影響範圍（幾個資料夾、例子），還沒套用；本人確認後用 actions/run 套用，可以復原。"""
        from ..actions import ActionError, propose

        op = {"op": "rule", "pattern": str(body.get("pattern") or "").strip()[:40], "category": body.get("category"),
              "year_from": body.get("year_from"), "year_to": body.get("year_to")}
        c = conn()
        try:
            return propose(c, "category_rule", {"ops": [op], "source": "user"}, cfg.assistant_permission)
        except ActionError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()

    @app.get("/api/category/rules")
    def category_rules_api():
        """我的關鍵字規則（本人定的、助理加的），每條影響幾個資料夾。"""
        from .. import classify

        c = conn()
        try:
            out = []
            for r in classify.rules(c):
                n = c.execute("SELECT COUNT(*) FROM folder_category WHERE source IN ('my_rule', 'inherit') AND category = ? AND reason LIKE ?",
                              (r["category"], f"%「{r['pattern']}」%")).fetchone()[0]
                n += c.execute("SELECT COUNT(*) FROM folder_category c JOIN folders d ON d.id = c.folder_id JOIN folder_category p ON p.folder_id = d.parent_id "
                               "WHERE c.source = 'inherit' AND c.category = ? AND p.source = 'my_rule' AND p.category = ? AND p.reason LIKE ?",
                               (r["category"], r["category"], f"%「{r['pattern']}」%")).fetchone()[0]
                out.append({**r, "folders": n})
            return {"rules": out}
        finally:
            c.close()

    @app.post("/api/category/rules/delete")
    def category_rules_delete(body: dict = Body(...)):
        """刪除一條規則（記在助理做過的動作裡，可以復原）。"""
        from ..actions import ActionError, propose, run

        c = conn()
        try:
            rid = int(body.get("id") or 0)
            row = c.execute("SELECT pattern FROM category_rules WHERE id = ?", (rid,)).fetchone()
            if row is None:
                raise HTTPException(404, "找不到這條規則")
            a = propose(c, "category_rule", {"ops": [{"op": "remove_rule", "id": rid, "pattern": row["pattern"]}], "source": "user"},
                        cfg.assistant_permission)
            return run(c, a["id"], cfg.assistant_permission)
        except ActionError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            c.close()

    @app.get("/api/category/profile")
    def category_profile():
        from .. import classify

        c = conn()
        try:
            return classify.profile(c)
        finally:
            c.close()

    @app.post("/api/category/profile")
    def category_profile_save(body: dict = Body(...)):
        """你的身分與習慣（助理與 AI 分類參考；只存在這台電腦）。"""
        from .. import classify

        c = conn()
        try:
            return classify.save_profile(c, body.get("identity"), body.get("teach_start_year"), body.get("notes"))
        finally:
            c.close()
