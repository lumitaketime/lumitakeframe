"""本機圖庫服務（FastAPI）：提供 PWA 介面與 API。

- 在這台 Mac 上用 127.0.0.1 開啟不需要登入。
- 開啟「手機連線」後綁定區網，其他裝置一律需要密碼登入。
- 檢查 Host / Origin，避免其他網站透過瀏覽器呼叫這個服務。
"""

from __future__ import annotations

import ipaddress
import json
import os
import socket
import sqlite3
import sys
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response

from . import __version__, db
from .analyzer import OllamaClient
from .auth import COOKIE, Auth
from .config import Config
from .jobs import JobRunner
from .media import exiftool

WEB_DIR = Path(__file__).parent / "web"


_BUILD: str | None = None


def build_id() -> str:
    """這一份程式的建置代號：介面或引擎任何一個檔案改了就不一樣（版本號碼不一定會變）。
    用來分辨「正在執行的 Re'memor」是不是剛更新的這一份。"""
    global _BUILD
    if _BUILD is None:
        import hashlib

        here = Path(__file__).parent
        packed = here / "BUILD_ID"  # Mac App 內打包的版本：打包時算好的
        if packed.is_file():
            _BUILD = packed.read_text().strip()
            return _BUILD
        h = hashlib.sha1()
        for path in [WEB_DIR / "index.html", *sorted(here.glob("*.py")), *sorted(here.glob("api/*.py"))]:
            try:
                h.update(path.name.encode())
                h.update(path.read_bytes())
            except OSError:
                pass
        _BUILD = h.hexdigest()[:12]
    return _BUILD
PUBLIC_API = {"/api/auth/status", "/api/auth/login", "/api/auth/logout"}
LOCAL_ONLY_API = {"/api/pick-folder", "/api/restart", "/api/shutdown", "/api/catalog/move", "/api/catalog/location/check", "/api/lan", "/api/open-url", "/api/ollama/start", "/api/ollama/install", "/api/storage/reveal", "/api/reveal-path", "/api/items/open", "/api/items/paths", "/api/pending/trash", "/api/pending/export", "/api/retire/export",
                  "/api/assistant/actions/run", "/api/assistant/actions/undo", "/api/catalog/backup", "/api/catalog/backup/dir", "/api/catalog/restore",
                  "/api/catalog/reset", "/api/catalog/old/trash", "/api/health/decide", "/api/health/check", "/api/spotlight/report", "/api/spotlight/ack", "/api/spotlight/rebuild",
                  "/api/sync/password", "/api/sync/folder", "/api/sync/pick-folder", "/api/sync/enable", "/api/sync/now", "/api/sync/export",
                  "/api/sync/open", "/api/sync/import", "/api/sync/cancel", "/api/sync/resolve", "/api/share/links", "/api/share/revoke",
                  "/api/models/check"}
SETTING_KEYS = {
    "vision_model", "embed_model", "language", "analyze_max_side", "scan_on_start", "ollama_url",
    "face_enabled", "face_model", "face_similarity", "face_min_faces",
    "query_rewrite", "clip_enabled", "clip_model",
    "keep_awake", "stack_enabled", "burst_seconds",
    "auto_analyze", "dup_threshold", "screen_png_rule", "large_files_limit", "album_sort", "folder_sort", "open_action", "ocr_scope", "ocr_languages", "start_page", "auto_extract", "assistant_model", "assistant_provider", "assistant_api_url", "assistant_api_model", "assistant_api_key", "assistant_claude_model", "assistant_claude_key", "assistant_gemini_model", "assistant_gemini_key", "assistant_openai_model", "assistant_openai_key", "assistant_permission", "assistant_cloud_content", "assistant_think", "auto_understand", "doc_semantic", "doc_embed_model", "spotlight", "spotlight_internal", "scan_parallel", "auto_continue", "lang_packs", "backup_auto", "backup_keep", "model_check",
    "classify_rules_auto", "classify_ai_auto", "classify_read_text", "classify_cloud", "analysis_detail", "analyze_schedule", "night_start", "night_end", "schedule_days", "schedule_start", "schedule_end", "schedule_ac", "schedule_idle", "schedule_battery", "viewer_rating_bar", "pro_tools", "nav_hidden", "pinned_tools", "grid_style", "onboarded",
    "text_model", "analysis_prompt", "clip_custom_repo", "face_custom_url", "face_custom_det", "face_custom_rec",
}
SECRET_KEYS = ("assistant_api_key", "assistant_claude_key", "assistant_gemini_key", "assistant_openai_key")
MAX_IDS = 5000


def _is_loopback(host: str) -> bool:
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host == "localhost"


def _host_only(host_header: str) -> str:
    host = host_header.strip().lower()
    if host.startswith("["):
        return host[1:].split("]")[0]
    return host.rsplit(":", 1)[0] if host.count(":") == 1 else host


def lan_addresses(port: int) -> list[str]:
    urls = []
    name = socket.gethostname()
    if name:
        urls.append(f"http://{name if '.' in name else name + '.local'}:{port}")
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 80))  # 不會真的送出封包，只用來取得本機區網 IP
            ip = s.getsockname()[0]
        if not ip.startswith("127."):
            urls.append(f"http://{ip}:{port}")
    except OSError:
        pass
    return urls


def qr_svg(text: str) -> str:
    import qrcode
    import qrcode.image.svg

    img = qrcode.make(text, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=2)
    return img.to_string(encoding="unicode")


def create_app(cfg: Config, bound_host: str = "127.0.0.1", client_factory=None, start_jobs_on_boot: bool = True,
               trash=None, warm_background: bool | None = None) -> FastAPI:
    from .backup import apply_pending

    restored = apply_pending(cfg.home)  # 上次記下的還原或重新開始：在連上資料庫之前做
    if restored:
        print(restored)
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
        conn.close()
        from . import lang

        lang.configure(lang.parse(cfg.lang_packs))  # 語言包（搜尋的詞形變化）
        state["jobs"] = JobRunner(cfg, client_factory)
        state["jobs"].on_finish.append(lambda _job: app.state.clear_memo())

        # 開機時與掃描、讀取文字之後，在背景更新資料庫的估計，查詢才不會走到很慢的路
        def refresh_stats(job=None):
            if job is not None and job.get("kind") not in ("scan", "index", "extract", "ocr", "compare"):
                return

            def run():
                try:
                    c = db.connect(cfg.db_path)
                    try:
                        db.refresh_stats(c)
                    finally:
                        c.close()
                except sqlite3.Error:
                    pass  # 資料庫正忙：下次再更新

            threading.Thread(target=run, daemon=True).start()

        state["jobs"].on_finish.append(refresh_stats)
        state["jobs"].on_finish.append(lambda _job: __import__("lumilib.spotlight", fromlist=["changed"]).changed())
        # 目錄搬好了：重新啟動，改用新位置
        state["jobs"].on_finish.append(
            lambda job: job.get("kind") == "move_catalog" and (job.get("result") or {}).get("moved") and app.state.restart_later(2.0))
        refresh_stats()
        if start_jobs_on_boot and cfg.scan_on_start and has_roots:
            state["jobs"].submit("scan")
        from .modelfeed import install as install_model_feed

        install_model_feed(cfg.home)  # 上次下載的 AI 模型推薦清單（比 App 附的新才用）
        if start_jobs_on_boot:
            ctx.start_backup_timer()
            ctx.start_sync_timer()
            ctx.start_model_timer()
            from .autopilot import DriveWatcher

            state["watcher"] = DriveWatcher(cfg, state["jobs"]).start()  # 硬碟接上時接著做沒做完的工作
            from .textindex import index_current, upgrade

            c = db.connect(cfg.db_path)
            try:
                if not index_current(c):  # 斷詞規則更新了（例如這一版開始處理英文詞形變化）：背景重建搜尋索引
                    state["jobs"].submit("reindex_text")
                # 讀文字、文字辨識的方法改進了：之前讀過的文件再讀一次（只讀取；開著自動讀取文字時在背景開始）
                if upgrade(c) and cfg.auto_extract:
                    state["jobs"].submit("extract")
            finally:
                c.close()
        app.state.schedule_warm(4.0)  # 開機後在背景先把探索、整理工具等統計算好
        yield
        app.state.stop_warm()
        if state.get("share"):
            state["share"].close()  # 用 Wi-Fi 分享的連結全部失效
        if state.get("watcher"):
            state["watcher"].close()
        state["jobs"].close()
        exiftool().close()

    app = FastAPI(title="Re'memor", version=__version__, lifespan=lifespan, docs_url=None, redoc_url=None)

    def jobs() -> JobRunner:
        return state["jobs"]

    def conn() -> sqlite3.Connection:
        return db.connect(cfg.db_path)

    def is_local(request: Request) -> bool:
        client = request.client.host if request.client else ""
        return _is_loopback(client) and _is_loopback(_host_only(request.headers.get("host", "")))

    # ---- 保護 ----
    # 較重的統計頁（探索、整理工具、關鍵字、人物…）的結果暫存起來；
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


    # ---- 各功能的 API：放在 lumilib/api/ 底下，一個功能一個檔案 ----
    # ctx 是各檔案共用的東西（設定、資料庫連線、背景工作、快取…）；各檔案也會把別人需要的小工具放進來。
    # 依 api.PARTS 的順序註冊（順序會影響網址比對）；前端放最後，接住其他所有網址。
    from types import SimpleNamespace

    from .api import PARTS

    ctx = SimpleNamespace(auth=auth, bound_host=bound_host, cfg=cfg, client_factory=client_factory, conn=conn,
                          jobs=jobs, memo=memo, state=state, trash=trash)
    for part in PARTS:
        part.register(app, ctx)

    # ---- 前端（PWA） ----
    @app.get("/{full_path:path}")
    def spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(404, "not found")
        index = WEB_DIR / "index.html"
        if full_path:
            target = (WEB_DIR / full_path).resolve()
            if WEB_DIR.resolve() in target.parents and target.is_file():
                cache = "public, max-age=31536000, immutable" if "/assets/" in f"/{full_path}" else "no-cache"
                return FileResponse(target, headers={"Cache-Control": cache})
        if not index.exists():
            return Response("前端尚未建置：請在 image-library/web 執行 pnpm install && pnpm build", media_type="text/plain; charset=utf-8")
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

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
    url = f"http://127.0.0.1:{port}/"
    if not _take_port(port, url, open_browser):
        return
    app = create_app(cfg, bound_host=host)
    print(f"Re'memor：{url}（按 Ctrl+C 結束）")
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


def _running(port: int) -> dict | None:
    """這個連接埠上正在執行的 Re'memor（回傳它的版本資訊）；沒有東西或不是 Re'memor 回傳 None。"""
    import urllib.request

    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/server", timeout=2) as r:
            data = json.loads(r.read().decode("utf-8"))
            return data if isinstance(data, dict) and "version" in data else None
    except Exception:  # noqa: BLE001
        return None


def _port_busy(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def _stop_other(port: int) -> None:
    """請舊的 Re'memor 結束：新版有「結束」的請求；更舊的版本在 Mac 上找出程序後請它結束。"""
    import signal
    import subprocess
    import urllib.request

    try:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/shutdown", data=b"{}", method="POST",
                                     headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=2).close()
        return
    except Exception:  # noqa: BLE001
        pass
    if sys.platform != "darwin":
        return
    try:
        pids = subprocess.run(["/usr/sbin/lsof", "-nP", "-t", f"-iTCP:{port}", "-sTCP:LISTEN"],
                              capture_output=True, text=True, timeout=5).stdout.split()
    except (OSError, subprocess.SubprocessError):
        return
    for pid in pids:
        try:
            cmd = subprocess.run(["/bin/ps", "-p", pid, "-o", "command="], capture_output=True, text=True, timeout=5).stdout
        except (OSError, subprocess.SubprocessError):
            continue
        if "lumilib" in cmd or "rememor" in cmd.lower():
            try:
                os.kill(int(pid), signal.SIGTERM)
            except (OSError, ValueError):
                pass


def _take_port(port: int, url: str, open_browser: bool) -> bool:
    """啟動前先看看連接埠：已經有同一份 Re'memor 在跑就直接打開它；是舊的就請它讓位，改用這一份。
    回傳 True＝可以啟動。"""
    if not _port_busy(port):
        return True
    other = _running(port)
    if other is None:
        print(f"連接埠 {port} 被其他程式佔用，Re'memor 無法啟動。請關閉那個程式後再試一次。")
        return False
    if other.get("build") and other.get("build") == build_id():
        print(f"Re'memor 已經在執行（同一個版本），直接打開：{url}")
        if open_browser:
            import webbrowser

            webbrowser.open(url)
        return False
    print("發現另一個舊版的 Re'memor 正在執行（可能是之前開的 App 或終端機視窗），正在關閉它，改用剛更新的這一版…")
    _stop_other(port)
    deadline = time.monotonic() + 15
    while _port_busy(port) and time.monotonic() < deadline:
        time.sleep(0.3)
    if _port_busy(port):
        print("無法自動關閉舊版。請先結束 Re'memor App（選單列的 Re'memor 圖示 → 結束），"
              "或關閉另一個正在執行 Re'memor 的終端機視窗，再執行一次這個指令。")
        return False
    return True


_UNAVAILABLE_PAGE = """<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Re'memor</title><style>
:root { color-scheme: light dark; --bg: #f5f5f7; --card: #fff; --text: #1d1d1f; --sub: #6e6e73; --accent: #0071e3; }
@media (prefers-color-scheme: dark) { :root { --bg: #1c1c1e; --card: #2c2c2e; --text: #f5f5f7; --sub: #a1a1a6; --accent: #0a84ff; } }
body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: var(--bg); color: var(--text);
  font: 14px/1.5 -apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif; }
main { max-width: 460px; margin: 24px; padding: 28px; border-radius: 16px; background: var(--card); text-align: center; }
h1 { font-size: 20px; margin: 12px 0 8px; } p { color: var(--sub); margin: 0 0 12px; } code { word-break: break-all; color: var(--text); }
button { font: inherit; border: 0; border-radius: 999px; padding: 8px 18px; margin: 6px; cursor: pointer; }
.main { background: var(--accent); color: #fff; } .alt { background: transparent; color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
#msg { min-height: 1.5em; }
</style></head><body><main>
<img src="/icon.png" width="56" height="56" alt="">
<h1>請接上放目錄的磁碟</h1>
<p>Re'memor 的目錄放在 <code>__TARGET__</code>，那顆磁碟現在沒有接上。接上後按「再試一次」。</p>
<p>The catalog is on a disk that isn't connected. Connect it and click Try Again.</p>
<button class="main" onclick="go('retry')">再試一次</button>
__LOCAL__
<p id="msg"></p></main>
<script>
async function go(what) {
  document.getElementById('msg').textContent = '…';
  const r = await fetch('/api/catalog/' + what, { method: 'POST' }).then((x) => x.json()).catch(() => ({ error: '沒有回應' }));
  if (r.error) { document.getElementById('msg').textContent = r.error; return; }
  document.getElementById('msg').textContent = '正在重新開啟…';
  setTimeout(() => location.replace('/'), 2500);
}
</script></body></html>"""


def serve_unavailable(err, port: int, open_browser: bool) -> None:
    """目錄所在的磁碟沒接上：只開一個說明頁，不在空的位置另開新目錄（也不碰任何硬碟）。"""
    import html

    import uvicorn

    from .location import use_home

    url = f"http://127.0.0.1:{port}/"
    print(str(err))
    if not _take_port(port, url, open_browser):
        return
    has_local = (err.anchor / "library.db").exists()
    local_btn = (f'<button class="alt" onclick="go(\'use-local\')">改用這台 Mac 上的舊目錄</button>'
                 f'<p>（{html.escape(str(err.anchor))} 裡還有搬走前的那份，可能比較舊）</p>') if has_local else ""
    page = _UNAVAILABLE_PAGE.replace("__TARGET__", html.escape(str(err.target))).replace("__LOCAL__", local_btn)
    app = FastAPI()

    def restart():
        def later():
            time.sleep(0.5)
            if getattr(sys, "frozen", False):
                os.execv(sys.executable, [sys.executable, *sys.argv[1:]])
            os.execv(sys.executable, [sys.executable, "-m", "lumilib", *sys.argv[1:]])

        threading.Thread(target=later, daemon=True).start()

    @app.get("/api/server")
    def info():
        return {"version": __version__, "build": build_id(), "unavailable": str(err.target)}

    @app.get("/api/auth/status")
    def auth_status():
        return {"authenticated": True, "local": True}

    @app.post("/api/catalog/retry")
    def retry():
        if not (err.target / "library.db").exists():
            return {"error": "還是找不到。請確認磁碟接上了，Finder 裡看得到它。"}
        restart()
        return {"ok": True}

    @app.post("/api/catalog/use-local")
    def use_local():
        if not has_local:
            return {"error": "這台 Mac 上沒有舊的目錄。"}
        use_home(err.anchor, err.anchor)
        restart()
        return {"ok": True}

    @app.post("/api/shutdown")
    def shutdown():
        import signal

        threading.Thread(target=lambda: (time.sleep(0.3), os.kill(os.getpid(), signal.SIGTERM)), daemon=True).start()
        return {"ok": True}

    @app.get("/icon.png")
    def icon():
        return FileResponse(WEB_DIR / "icon.png")

    @app.get("/{full_path:path}")
    def page_(full_path: str):
        return Response(page, media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-cache"})

    if open_browser:
        import webbrowser

        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")

