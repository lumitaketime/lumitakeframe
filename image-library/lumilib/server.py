"""本機圖庫服務（FastAPI）：提供 PWA 介面與 API。

- 在這台 Mac 上用 127.0.0.1 開啟不需要登入。
- 開啟「手機連線」後綁定區網，其他裝置一律需要密碼登入。
- 檢查 Host / Origin，避免其他網站透過瀏覽器呼叫這個服務。
"""

from __future__ import annotations

import os
import sqlite3
import sys
import threading
import time
from contextlib import asynccontextmanager
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from . import __version__, db
from .analyzer import OllamaClient
from .auth import COOKIE, Auth
from .config import Config
from .jobs import JobRunner
from .media import exiftool

from .api.common import LOCAL_ONLY_API, PUBLIC_API, _host_only, _is_loopback, lan_addresses


def create_app(cfg: Config, bound_host: str = "127.0.0.1", client_factory=None, start_jobs_on_boot: bool = True,
               trash=None, warm_background: bool | None = None) -> FastAPI:
    auth = Auth(cfg.auth_file)
    client_factory = client_factory or (lambda: OllamaClient(cfg.ollama_url, cfg.request_timeout))
    state: dict = {}
    if warm_background is None:
        warm_background = start_jobs_on_boot

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        conn = db.connect(cfg.db_path)
        has_roots = bool(db.list_roots(conn))
        from .analyzer import reset_server_errors

        reset_server_errors(conn)  # 修正後重新開啟，之前因模型設定失敗的照片會重新分析
        from .clip import plan_upgrade

        plan_upgrade(conn, cfg)  # 一次性：圖像搜尋換成 EmbeddingGemma 2（有舊索引就在背景換）
        conn.close()
        state["jobs"] = JobRunner(cfg, client_factory)
        state["jobs"].on_finish.append(lambda _job: app.state.clear_memo())
        if start_jobs_on_boot and cfg.scan_on_start and has_roots:
            state["jobs"].submit("scan")
        if start_jobs_on_boot:
            state["jobs"].continue_clip_upgrade()
        app.state.schedule_warm(4.0)  # 開機後在背景先把探索、整理工具等統計算好
        yield
        app.state.stop_warm()
        state["jobs"].close()
        exiftool().close()

    app = FastAPI(title="Lumitake Library", version=__version__, lifespan=lifespan, docs_url=None, redoc_url=None)

    def jobs() -> JobRunner:
        return state["jobs"]

    def conn() -> sqlite3.Connection:
        return db.connect(cfg.db_path)

    def is_local(request: Request) -> bool:
        client = request.client.host if request.client else ""
        return _is_loopback(client) and _is_loopback(_host_only(request.headers.get("host", "")))

    # ---- 保護 ----
    # 較重的統計頁（探索、整理工具、器材、關鍵字、人物、寵物…）的結果暫存起來；
    # 使用者做了任何修改（非 GET 請求）或背景工作完成時立刻清掉，畫面不會看到舊資料。
    # 資料只會經由這兩條路改變，所以可以放心存久一點（10 分鐘，「回憶」也跟著日期換）。
    import functools
    import threading as _threading

    memo_store: dict = {}
    memo_lock = _threading.Lock()
    key_locks: dict = {}
    # 清掉快取後，在背景把使用者最近打開過的統計頁重新算好（stale 期間不必在點下去時才等）
    warm_calls: dict = {}  # fn 名稱 → (wrapper, 最近一次的參數)
    warm_timer = [None]

    def memo(ttl: float = 30.0, warm: bool = False):
        def deco(fn):
            import inspect

            @functools.wraps(fn)
            def wrapper(*args, **kwargs):
                key = (fn.__name__, tuple(sorted(kwargs.items())))
                if warm:
                    warm_calls[fn.__name__] = (wrapper, dict(kwargs))
                with memo_lock:
                    hit = memo_store.get(key)
                    lock = key_locks.setdefault(key, _threading.Lock())
                if hit and time.monotonic() - hit[0] < ttl:
                    return hit[1]
                # 同一個頁面同時被要兩次（例如背景預先計算時使用者剛好點進來）只算一次
                with lock:
                    with memo_lock:
                        hit = memo_store.get(key)
                    if hit and time.monotonic() - hit[0] < ttl:
                        return hit[1]
                    value = fn(*args, **kwargs)
                    with memo_lock:
                        memo_store[key] = (time.monotonic(), value)
                    return value
            if warm:
                # 先用預設參數登記，開機後就能預先算好（FastAPI 呼叫時也會把預設值帶進來，快取的鍵一致）
                defaults = {k: v.default for k, v in inspect.signature(fn).parameters.items() if v.default is not inspect.Parameter.empty}
                warm_calls[fn.__name__] = (wrapper, defaults)
            return wrapper
        return deco

    def warm_now() -> None:
        for name, (wrapper, kwargs) in list(warm_calls.items()):
            if warm_timer[0] is False:
                return
            try:
                wrapper(**kwargs)
            except Exception as exc:  # noqa: BLE001  預先計算失敗不影響使用者，下次打開時再算
                print(f"預先計算 {name} 失敗：{exc}", flush=True)

    def schedule_warm(delay: float = 1.5) -> None:
        if not warm_background or warm_timer[0] is False:
            return
        if warm_timer[0]:
            warm_timer[0].cancel()
        t = _threading.Timer(delay, warm_now)  # 連續修改時只在停下來後算一次
        t.daemon = True
        warm_timer[0] = t
        t.start()

    def stop_warm() -> None:
        if warm_timer[0]:
            warm_timer[0].cancel()
        warm_timer[0] = False

    def clear_memo() -> None:
        with memo_lock:
            memo_store.clear()
        schedule_warm()

    app.state.warm_now = warm_now
    app.state.schedule_warm = schedule_warm
    app.state.stop_warm = stop_warm
    app.state.clear_memo = clear_memo

    @app.middleware("http")
    async def guard(request: Request, call_next):
        path = request.url.path
        local = is_local(request)
        request.state.local = local
        if not local and not (cfg.lan and bound_host != "127.0.0.1"):
            return JSONResponse({"error": "只允許本機連線"}, status_code=403)
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            origin = request.headers.get("origin")
            if origin and urlparse(origin).netloc.lower() != request.headers.get("host", "").lower():
                return JSONResponse({"error": "來源不符"}, status_code=403)
            if request.method in ("POST", "PUT", "PATCH") and "application/json" not in request.headers.get("content-type", ""):
                return JSONResponse({"error": "需要 JSON"}, status_code=415)
        if path.startswith("/api/"):
            if path in LOCAL_ONLY_API and not local and request.method != "GET":
                return JSONResponse({"error": "這個操作只能在 Mac 本機進行"}, status_code=403)
            if path not in PUBLIC_API and not local and not auth.verify(request.cookies.get(COOKIE)):
                return JSONResponse({"error": "請先登入"}, status_code=401)
        response = await call_next(request)
        if request.method not in ("GET", "HEAD", "OPTIONS") and path.startswith("/api/"):
            clear_memo()
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        return response

    @app.exception_handler(ValueError)
    async def value_error(request: Request, exc: ValueError):
        return JSONResponse({"error": str(exc)}, status_code=400)

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException):
        return JSONResponse({"error": exc.detail}, status_code=exc.status_code)

    # 各功能的 API 在 lumilib/api/ 裡，依原本的順序註冊（路由比對的先後不變）
    from types import SimpleNamespace

    from .api import MODULES

    ctx = SimpleNamespace(app=app, auth=auth, bound_host=bound_host, cfg=cfg, client_factory=client_factory, conn=conn, jobs=jobs, memo=memo, trash=trash)
    for module in MODULES:
        module.register(app, ctx)
    return app


def serve(cfg: Config, host: str | None = None, port: int | None = None, open_browser: bool = False) -> None:
    import uvicorn

    host = host or ("0.0.0.0" if cfg.lan else "127.0.0.1")
    port = port or cfg.port
    cfg.port = port
    db.connect(cfg.db_path).close()
    if host != "127.0.0.1" and not Auth(cfg.auth_file).has_password:
        print("尚未設定手機連線密碼，改為只允許本機。請在設定頁設定密碼。")
        host = "127.0.0.1"
    app = create_app(cfg, bound_host=host)
    url = f"http://127.0.0.1:{port}/"
    print(f"Lumitake Library：{url}（按 Ctrl+C 結束）")
    if host != "127.0.0.1":
        for u in lan_addresses(port):
            print(f"  手機／平板（同一個 Wi-Fi）：{u}")
    if cfg.keep_awake and sys.platform == "darwin":
        import subprocess

        # 程式結束時 caffeinate 會跟著結束（-w 監看本程序）
        subprocess.Popen(["caffeinate", "-i", "-s", "-w", str(os.getpid())],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if open_browser:
        import webbrowser

        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host=host, port=port, log_level="warning")
