"""用 Wi-Fi 連結分享：同一個 Wi-Fi 的手機、平板、電腦，用瀏覽器打開連結（或掃 QR code）就能看、下載本人選的檔案。

- 只在有分享連結時才開一個小網頁服務（連接埠 8767），它只認得這些連結裡的檔案，看不到目錄、設定或其他檔案；
  連結全部到期或停止分享後就關掉
- 每個連結有一串猜不到的代碼；到期（1 小時或 24 小時）或本人按「停止分享」後就打不開
- 只接受同一個區域網路（家裡、公司的私人網段）的連線，不經過網際網路、不上雲端
- 只讀檔案，不修改硬碟；硬碟拔掉時對方會看到「目前拿不到這個檔案」
- 連結只記在記憶體：Re'memor 結束後全部失效
"""
from __future__ import annotations

import html
import ipaddress
import mimetypes
import secrets
import socket
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import quote

SHARE_PORT = 8767
MAX_FILES = 200
HOURS = (1, 24)

# 在瀏覽器裡直接打開（其他類型一律下載，不在瀏覽器裡執行）
INLINE_TYPES = ("image/", "video/", "audio/", "application/pdf", "text/plain")
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif", ".avif", ".bmp"}
VIDEO_EXT = {".mp4", ".mov", ".m4v", ".webm"}
AUDIO_EXT = {".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg"}


@dataclass
class Link:
    token: str
    files: list[dict]  # [{name, path, size}]
    created: float
    expires: float
    visits: int = 0
    names: list[str] = field(default_factory=list)

    def public(self, base_urls: list[str]) -> dict:
        urls = [f"{u}/s/{self.token}" for u in base_urls]
        return {
            "token": self.token,
            "count": len(self.files),
            "bytes": sum(f["size"] for f in self.files),
            "names": [f["name"] for f in self.files[:3]],
            "created": self.created,
            "expires": self.expires,
            "visits": self.visits,
            "urls": urls,
            "url": urls[-1] if urls else "",  # 用 IP 的網址：Android 手機不一定認得 .local 名稱
        }


def allowed_client(host: str) -> bool:
    """只接受同一個區域網路（私人網段）或這台電腦自己的連線"""
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    if getattr(ip, "ipv4_mapped", None):
        ip = ip.ipv4_mapped
    return ip.is_private or ip.is_loopback or ip.is_link_local


def qr_for(url: str) -> str | None:
    """連結的 QR code（SVG，只有方塊）；沒有安裝 QR code 套件時回傳 None"""
    try:
        from .server import qr_svg

        return qr_svg(url)
    except ImportError:
        return None


def _lan_bases(port: int) -> list[str]:
    from .server import lan_addresses

    return lan_addresses(port)


class ShareLinks:
    """目前有效的分享連結，與只提供這些檔案的小網頁服務"""

    def __init__(self, port: int = SHARE_PORT, host: str = "0.0.0.0", bases=None):
        self._want_port = port
        self._host = host
        self._bases = bases or _lan_bases  # 取得這台電腦在區網的網址（測試時可以換掉）
        self._links: dict[str, Link] = {}
        self._lock = threading.Lock()
        self._server = None
        self._thread: threading.Thread | None = None
        self._reaper: threading.Thread | None = None
        self.port: int | None = None

    # ---- 連結 ----
    def create(self, files: list[dict], hours: int = 1) -> dict:
        if not files:
            raise ValueError("沒有可以分享的檔案")
        hours = hours if hours in HOURS else HOURS[0]
        now = time.time()
        link = Link(token=secrets.token_urlsafe(18), files=files[:MAX_FILES], created=now, expires=now + hours * 3600)
        with self._lock:
            self._links[link.token] = link
        self._ensure_server()
        return link.public(self.bases())

    def get(self, token: str) -> Link | None:
        with self._lock:
            link = self._links.get(token)
            if link and link.expires <= time.time():
                del self._links[token]
                link = None
            return link

    def list(self) -> list[dict]:
        self._purge()
        self._stop_if_idle()
        bases = self.bases() if self.port else []
        with self._lock:
            links = sorted(self._links.values(), key=lambda l: -l.created)
        return [l.public(bases) for l in links]

    def revoke(self, token: str | None = None) -> int:
        with self._lock:
            if token is None:
                n = len(self._links)
                self._links.clear()
            else:
                n = 1 if self._links.pop(token, None) else 0
        self._stop_if_idle()
        return n

    def bases(self) -> list[str]:
        return self._bases(self.port) if self.port else []

    def _purge(self) -> None:
        now = time.time()
        with self._lock:
            for k in [k for k, l in self._links.items() if l.expires <= now]:
                del self._links[k]

    # ---- 小網頁服務：有連結才開，沒有就關 ----
    def _ensure_server(self) -> None:
        with self._lock:
            if self._server is not None:
                return
            import uvicorn

            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((self._host, self._want_port))
            except OSError:
                sock.bind((self._host, 0))  # 8767 被別的程式用了：換一個空的連接埠
            self.port = sock.getsockname()[1]
            config = uvicorn.Config(build_app(self), log_level="warning", log_config=None, access_log=False, lifespan="off")
            server = uvicorn.Server(config)
            self._server = server
            self._thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True, name="share-links")
            self._thread.start()
            self._reaper = threading.Thread(target=self._reap, args=(server,), daemon=True, name="share-reaper")
            self._reaper.start()
        # 等服務真的開始接受連線，連結一建立就能打開
        for _ in range(100):
            if getattr(server, "started", False):
                break
            time.sleep(0.02)

    def _reap(self, server) -> None:
        while self._server is server:
            time.sleep(15)
            self._purge()
            self._stop_if_idle()

    def _stop_if_idle(self, wait: float = 0) -> None:
        with self._lock:
            if self._links or self._server is None:
                return
            server, thread = self._server, self._thread
            self._server = self._thread = None
            self.port = None
        server.should_exit = True  # 正在下載的會先傳完（最多等一下），之後就不再接受連線
        if wait and thread and thread is not threading.current_thread():
            thread.join(timeout=wait)

    def close(self) -> None:
        """Re'memor 結束：全部連結失效、關掉服務"""
        with self._lock:
            self._links.clear()
        self._stop_if_idle(wait=3)

    @property
    def running(self) -> bool:
        return self._server is not None


# ---- 對方看到的網頁 ----
TEXT = {
    "zh": {
        "title": "分享的檔案",
        "by": "用 Re'memor 從 Mac 分享",
        "count": "{n} 個檔案 · 共 {size}",
        "left_min": "{n} 分鐘後失效",
        "left_hour": "約 {n} 小時後失效",
        "open": "打開",
        "download": "下載",
        "gone_title": "這個連結已經失效",
        "gone": "連結已經到期或停止分享。請向分享的人要一個新的連結。",
        "missing": "目前拿不到這個檔案（硬碟可能已經拔掉，或 Mac 進入睡眠）。",
    },
    "en": {
        "title": "Shared files",
        "by": "Shared from a Mac with Re'memor",
        "count": "{n} files · {size} total",
        "left_min": "Expires in {n} min",
        "left_hour": "Expires in about {n} h",
        "open": "Open",
        "download": "Download",
        "gone_title": "This link has expired",
        "gone": "The link expired or sharing was stopped. Ask the person who shared it for a new link.",
        "missing": "This file isn't available right now (the drive may be disconnected or the Mac asleep).",
    },
}

PAGE_CSS = """
:root{color-scheme:light dark;--bg:#f5f5f7;--card:#fff;--text:#1d1d1f;--sub:#6e6e73;--line:#d2d2d7;--accent:#0071e3}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--text:#f5f5f7;--sub:#98989d;--line:#38383a;--accent:#0a84ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.45 -apple-system,BlinkMacSystemFont,"PingFang TC","Helvetica Neue",sans-serif}
main{max-width:760px;margin:0 auto;padding:24px 16px 48px}h1{font-size:26px;margin:8px 0 4px}.sub{color:var(--sub);font-size:14px;margin:0 0 20px}
ul{list-style:none;margin:0;padding:0;display:grid;gap:12px}li{background:var(--card);border-radius:14px;padding:12px;overflow:hidden}
.media img,.media video{display:block;width:100%;max-height:70vh;object-fit:contain;border-radius:10px;background:var(--bg)}.media audio{width:100%}
.media{margin-bottom:10px}.row{display:flex;align-items:center;gap:10px}.name{flex:1;min-width:0;overflow-wrap:anywhere;font-weight:600}
.size{color:var(--sub);font-size:13px;font-weight:400;display:block}a.btn{flex:none;text-decoration:none;color:var(--accent);border:1px solid var(--line);border-radius:999px;padding:6px 14px;font-size:14px}
a.btn.main{background:var(--accent);border-color:var(--accent);color:#fff}
"""


def _lang(accept: str) -> str:
    for part in (accept or "").lower().split(","):
        tag = part.split(";")[0].strip()
        if tag.startswith("zh"):
            return "zh"
        if tag and tag != "*":
            return "en"
    return "zh"


def _size(n: int) -> str:
    value = float(n)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1000 or unit == "TB":
            return f"{value:.0f} {unit}" if unit == "B" or value >= 100 else f"{value:.1f} {unit}"
        value /= 1000
    return f"{n} B"


def _page(title: str, body: str, lang: str) -> str:
    return (f'<!doctype html><html lang="{"zh-Hant" if lang == "zh" else "en"}"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
            f"<title>{html.escape(title)}</title><style>{PAGE_CSS}</style></head><body><main>{body}</main></body></html>")


def _listing(link: Link, lang: str) -> str:
    tx = TEXT[lang]
    left = max(0, link.expires - time.time())
    left_text = tx["left_min"].format(n=max(1, round(left / 60))) if left < 5400 else tx["left_hour"].format(n=round(left / 3600))
    total = sum(f["size"] for f in link.files)
    items = []
    for i, f in enumerate(link.files):
        src = f"/s/{link.token}/{i}"
        ext = Path(f["name"]).suffix.lower()
        media = ""
        if ext in IMAGE_EXT:
            media = f'<div class="media"><img src="{src}" alt="" loading="lazy"></div>'
        elif ext in VIDEO_EXT:
            media = f'<div class="media"><video src="{src}" controls preload="metadata" playsinline></video></div>'
        elif ext in AUDIO_EXT:
            media = f'<div class="media"><audio src="{src}" controls preload="none"></audio></div>'
        name = html.escape(f["name"])
        items.append(f'<li>{media}<div class="row"><span class="name">{name}<span class="size">{_size(f["size"])}</span></span>'
                     f'<a class="btn" href="{src}" target="_blank" rel="noopener">{tx["open"]}</a>'
                     f'<a class="btn main" href="{src}?dl=1" download="{name}">{tx["download"]}</a></div></li>')
    head = (f'<h1>{tx["title"]}</h1><p class="sub">{tx["by"]} · '
            f'{tx["count"].format(n=len(link.files), size=_size(total))} · {left_text}</p>')
    return _page(tx["title"], head + "<ul>" + "".join(items) + "</ul>", lang)


def build_app(links: ShareLinks):
    from starlette.applications import Starlette
    from starlette.requests import Request
    from starlette.responses import FileResponse, HTMLResponse, PlainTextResponse
    from starlette.routing import Route

    page_headers = {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    }

    def gone(lang: str, status: int = 404, missing: bool = False):
        tx = TEXT[lang]
        body = f'<h1>{tx["gone_title"] if not missing else tx["title"]}</h1><p class="sub">{tx["missing"] if missing else tx["gone"]}</p>'
        return HTMLResponse(_page(tx["gone_title"], body, lang), status_code=status, headers=page_headers)

    def check(request: Request):
        client = request.client.host if request.client else ""
        if not allowed_client(client):
            return PlainTextResponse("Forbidden", status_code=403)
        if request.method not in ("GET", "HEAD"):
            return PlainTextResponse("Method Not Allowed", status_code=405)
        return None

    async def listing(request: Request):
        lang = _lang(request.headers.get("accept-language", ""))
        if (bad := check(request)) is not None:
            return bad
        link = links.get(request.path_params["token"])
        if link is None:
            return gone(lang)
        if request.method == "GET":
            link.visits += 1
        return HTMLResponse(_listing(link, lang), headers=page_headers)

    async def file(request: Request):
        lang = _lang(request.headers.get("accept-language", ""))
        if (bad := check(request)) is not None:
            return bad
        link = links.get(request.path_params["token"])
        n = request.path_params["n"]
        if link is None or not (0 <= n < len(link.files)):
            return gone(lang)
        f = link.files[n]
        path = Path(f["path"])
        if not path.is_file():
            return gone(lang, 404, missing=True)
        kind = mimetypes.guess_type(f["name"])[0] or "application/octet-stream"
        inline = not request.query_params.get("dl") and kind.startswith(INLINE_TYPES)
        headers = {"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff",
                   "Content-Security-Policy": "sandbox", "Referrer-Policy": "no-referrer"}
        # 檔名用 RFC 5987 寫法，中文檔名下載後也不會變亂碼
        headers["Content-Disposition"] = f"{'inline' if inline else 'attachment'}; filename*=UTF-8''{quote(f['name'])}"
        return FileResponse(path, media_type=kind, headers=headers)

    async def other(request: Request):
        return PlainTextResponse("Not Found", status_code=404)

    return Starlette(routes=[
        Route("/s/{token}", listing, methods=["GET", "HEAD"]),
        Route("/s/{token}/{n:int}", file, methods=["GET", "HEAD"]),
        Route("/{rest:path}", other, methods=["GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]),
    ])
