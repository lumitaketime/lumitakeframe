"""命令列介面：lumilib <指令>。執行 `lumilib -h` 查看全部指令。"""

from __future__ import annotations

import argparse
import os
import json
import sys
import threading
import time
from pathlib import Path

from . import __version__, db
from .analyzer import OllamaClient, OllamaUnavailable, analyze_images, embed_images
from .config import CONFIG_KEYS, load_config
from .media import HEIF_SUPPORT, tool_status
from .scanner import scan_all
from .search import search


def _print_scan(results) -> None:
    if not results:
        print("尚未加入任何資料夾，請先執行：lumilib add <資料夾路徑>")
    from .scanner import describe

    for r in results:
        if r.offline and not r.other_drive:
            print(f"[{r.root}] 目前無法存取（外接硬碟未連接？），已略過，紀錄保持不變")
            continue
        print(describe(r))
        if r.complete:
            print(f"   照片與影片：新增 {r.added}、內容更新 {r.updated}、搬移/改名 {r.moved}、"
                  f"沿用重複檔分析 {r.reused}、未變更 {r.unchanged}")
        for err in r.errors[:10]:
            print(f"   ! {err}")


def _progress_printer():
    last = [0.0]

    def show(i: int, n: int, msg: str) -> None:
        now = time.monotonic()
        if now - last[0] > 0.5 or i == n:
            last[0] = now
            print(f"\r[{i}/{n}] {msg[:70]:<70}", end="", flush=True)
            if i == n:
                print()

    return show


def _run_analyze(conn, cfg, args) -> int:
    client = OllamaClient(cfg.ollama_url, cfg.request_timeout)
    stop = threading.Event()
    try:
        res = analyze_images(
            conn, cfg, client,
            limit=getattr(args, "limit", None),
            redo=getattr(args, "redo", False),
            retry_failed=getattr(args, "retry_failed", False),
            progress=_progress_printer(),
            stop=stop,
        )
    except OllamaUnavailable as exc:
        print(f"\n錯誤：{exc}")
        return 2
    except KeyboardInterrupt:
        stop.set()
        print("\n已中斷，已完成的分析都已保存，下次執行會從未完成的圖片繼續。")
        return 130
    print(f"分析完成 {res.analyzed} 張、失敗 {res.failed} 張、檔案無法存取 {res.skipped_offline} 張")
    if cfg.embed_model:
        print(f"建立語意向量 {res.embedded} 張")
    for err in res.errors[:10]:
        print(f"   ! {err}")
    return 0


def cmd_add(conn, cfg, args):
    root = db.add_root(conn, args.path, args.name)
    print(f"已加入「{root['name']}」：{root['path']}")
    if not args.no_scan:
        _print_scan(scan_all(conn, cfg, [root["name"]], progress=print))
        print("下一步：lumilib analyze（用地端模型分析圖片）")
    return 0


def cmd_roots(conn, cfg, args):
    roots = db.list_roots(conn)
    if not roots:
        print("尚未加入任何資料夾")
    for r in roots:
        online = "可存取" if db.root_online(conn, r) else "未連接"
        print(f"{r['id']:>3}  {r['name']:<20} {r['image_count']:>7} 張  [{online}]  {r['path']}")
    return 0


def cmd_relocate(conn, cfg, args):
    root = db.relocate_root(conn, args.name, args.path)
    print(f"「{root['name']}」已改到：{root['path']}，接著執行掃描確認檔案…")
    _print_scan(scan_all(conn, cfg, [root["name"]]))
    return 0


def cmd_remove(conn, cfg, args):
    count = db.remove_root(conn, args.name)
    print(f"已從圖庫移除「{args.name}」與 {count} 筆圖片紀錄（硬碟上的檔案不受影響）")
    return 0


def cmd_scan(conn, cfg, args):
    _print_scan(scan_all(conn, cfg, args.roots or None, progress=print))
    return 0


def cmd_analyze(conn, cfg, args):
    return _run_analyze(conn, cfg, args)


def cmd_index(conn, cfg, args):
    _print_scan(scan_all(conn, cfg, progress=print))
    return _run_analyze(conn, cfg, args)


def cmd_embed(conn, cfg, args):
    if not cfg.embed_model:
        print("尚未設定向量模型，例如：lumilib config set embed_model bge-m3")
        return 1
    try:
        n = embed_images(conn, cfg, OllamaClient(cfg.ollama_url, cfg.request_timeout))
    except OllamaUnavailable as exc:
        print(f"錯誤：{exc}")
        return 2
    print(f"建立語意向量 {n} 張")
    return 0


def cmd_search(conn, cfg, args):
    q = " ".join(args.query)
    embedder = OllamaClient(cfg.ollama_url, 60) if args.semantic else None
    try:
        res = search(
            conn, q, limit=args.limit, semantic=args.semantic,
            embedder=embedder, embed_model=cfg.embed_model,
        )
    except OllamaUnavailable as exc:
        print(f"語意搜尋無法使用（{exc}），改用關鍵字搜尋")
        res = search(conn, q, limit=args.limit)
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0
    if args.paths:
        for r in res["results"]:
            print(r["path"])
        return 0
    print(f"找到 {res['total']} 張（顯示 {len(res['results'])} 張）")
    for r in res["results"]:
        date = (r["taken_at"] or "")[:10]
        tags = "、".join((r["user_tags"] + r["tags"])[:8])
        mark = "≈" if r["match"] == "semantic" else " "
        print(f"{mark}#{r['id']:<6} {date:<10} {r['path']}")
        if r["description"]:
            print(f"         {r['description'][:90]}")
        if tags:
            print(f"         [{tags}]")
    return 0


def cmd_tag(conn, cfg, args):
    image = db.get_image(conn, args.id)
    if image is None:
        print(f"找不到圖片 #{args.id}")
        return 1
    tags = db.json_list(image["user_tags"])
    tags += [t for t in args.add or [] if t not in tags]
    tags = [t for t in tags if t not in set(args.remove or [])]
    db.set_user_fields(conn, args.id, user_tags=tags, note=args.note)
    print(f"#{args.id} 手動標籤：{'、'.join(tags) or '（無）'}")
    return 0


def cmd_stats(conn, cfg, args):
    s = db.stats(conn)
    print(
        f"資料夾 {s['roots']} 個｜圖片 {s['images']} 張｜已分析 {s['analyzed']}｜"
        f"待分析 {s['pending']}｜失敗 {s['failed']}｜遺失 {s['missing']}｜語意向量 {s['embedded']}"
    )
    return 0


def cmd_doctor(conn, cfg, args):
    print(f"lumilib {__version__}，Python {sys.version.split()[0]}")
    print(f"資料目錄：{cfg.home}")
    print(f"HEIC 支援：{'有' if HEIF_SUPPORT else '無（pip install pillow-heif）'}")
    tools = tool_status()
    print(f"exiftool：{'有' if tools['exiftool'] else '無（brew install exiftool，RAW 與完整 EXIF 需要）'}")
    print(f"ffmpeg：{'有' if tools['ffmpeg'] else '無（brew install ffmpeg，影片需要）'}")
    try:
        import numpy  # noqa: F401

        print("numpy：有（語意搜尋較快）")
    except ImportError:
        print("numpy：無（語意搜尋可用但大型圖庫較慢，pip install numpy）")
    client = OllamaClient(cfg.ollama_url, 10)
    try:
        models = client.list_models()
    except OllamaUnavailable as exc:
        print(f"Ollama：無法連線 — {exc}")
        from .models import vision_model

        print("  安裝：https://ollama.com/download，安裝後執行：ollama pull " + vision_model(cfg))
        return 2
    print(f"Ollama：已連線 {cfg.ollama_url}，已下載 {len(models)} 個模型")

    def has(name: str) -> bool:
        return any(m == name or m == f"{name}:latest" or m.split(":")[0] == name for m in models)

    from .models import vision_model

    for label, name in (("視覺模型", vision_model(cfg, models)), ("向量模型", cfg.embed_model)):
        if not name:
            print(f"{label}：未設定（選用）")
        elif has(name):
            print(f"{label}：{name} ✓")
        else:
            print(f"{label}：{name} 尚未下載 → ollama pull {name}")
    return 0


def cmd_config(conn, cfg, args):
    if args.action == "set":
        if args.key not in CONFIG_KEYS:
            print(f"未知設定：{args.key}，可用：{', '.join(CONFIG_KEYS)}")
            return 1
        cfg.save_setting(args.key, args.value)
        print(f"已設定 {args.key} = {getattr(cfg, args.key)}")
        return 0
    for key, value in cfg.as_dict().items():
        print(f"{key:<18} {value}")
    return 0


def cmd_password(conn, cfg, args):
    import getpass

    from .auth import Auth

    pw = getpass.getpass("新密碼（至少 6 個字元）：")
    if pw != getpass.getpass("再輸入一次：") :
        print("兩次輸入不一致")
        return 1
    Auth(cfg.auth_file).set_password(pw)
    print("已設定密碼。可在設定頁開啟「手機連線」。")
    return 0


def cmd_check_search(conn, cfg, args):
    """搜尋找不到東西時的檢查：這份程式、正在執行的 Re'memor、目錄裡有沒有這個檔案、搜尋結果。
    只讀取，不修改任何東西。把整段結果貼給開發者就能判斷問題在哪。"""
    import json as _json
    import subprocess
    import unicodedata
    import urllib.parse
    import urllib.request

    from .find import find
    from .server import build_id

    word = " ".join(args.word).strip()
    print(f"== 搜尋檢查：「{word}」")
    commit = ""
    try:
        commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=Path(__file__).resolve().parent,
                                capture_output=True, text=True, timeout=5).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        pass
    mine = build_id()
    print(f"1. 這份程式：版本 {__version__}，建置 {mine or '（找不到介面檔）'}，git {commit or '不明'}")

    port = cfg.port
    running = None
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/server", timeout=3) as r:
            running = _json.loads(r.read().decode("utf-8"))
    except Exception as e:  # noqa: BLE001
        print(f"2. 連接埠 {port}：沒有 Re'memor 在執行（{type(e).__name__}）")
    if running is not None:
        same = running.get("build") == mine
        print(f"2. 正在執行的 Re'memor：版本 {running.get('version')}，建置 {running.get('build') or '（舊版，沒有建置代號）'}"
              f" → {'和這份程式相同' if same else '和這份程式不同！畫面用的是另一份'}")
    if sys.platform == "darwin":
        try:
            pids = subprocess.run(["/usr/sbin/lsof", "-nP", "-t", f"-iTCP:{port}", "-sTCP:LISTEN"],
                                  capture_output=True, text=True, timeout=5).stdout.split()
            for pid in pids:
                cmd = subprocess.run(["/bin/ps", "-p", pid, "-o", "command="], capture_output=True, text=True, timeout=5).stdout.strip()
                print(f"   程序 {pid}：{cmd[:160]}")
        except (OSError, subprocess.SubprocessError):
            pass

    version = conn.execute("PRAGMA user_version").fetchone()[0]
    counts = dict(conn.execute("SELECT status, COUNT(*) FROM files GROUP BY status").fetchall())
    print(f"3. 目錄：{cfg.db_path}（結構 v{version}），檔案 {counts}")
    roots = conn.execute("SELECT id, name, path FROM roots").fetchall()
    print("   資料夾來源：" + "；".join(f"{r['id']} {r['name']}（{r['path']}）" for r in roots))

    if word:
        terms = word.split()
        print(f"   查詢文字的字碼：{' '.join(f'U+{ord(ch):04X}' for ch in word[:12])}")
        for label, form in (("原樣", word), ("NFC", unicodedata.normalize("NFC", word)), ("NFD", unicodedata.normalize("NFD", word))):
            key = form.split()[0] if form.split() else form
            rows = conn.execute(
                "SELECT f.name, f.status, f.root_id, d.path FROM files f JOIN folders d ON d.id = f.folder_id "
                "WHERE f.name LIKE ? LIMIT 5", (f"%{key}%",)).fetchall()
            print(f"4. 目錄裡檔名含「{key}」（{label}）：{len(rows)} 筆" + "".join(
                f"\n   - {r['name']}（狀態 {r['status']}，來源 {r['root_id']}，資料夾 {r['path'] or '最上層'}）" for r in rows))
        if len(terms) == 1 and len(word) > 2:
            part = word[: max(2, len(word) // 2)]
            n = conn.execute("SELECT COUNT(*) FROM files WHERE name LIKE ?", (f"%{part}%",)).fetchone()[0]
            print(f"   檔名含前半段「{part}」：{n} 筆")
            # 整個詞找不到時，用兩個字一組找最接近的檔名，並列出字碼（看起來一樣的字，存的可能是不同的字碼）
            if not conn.execute("SELECT 1 FROM files WHERE name LIKE ? LIMIT 1", (f"%{word}%",)).fetchone():
                shown = 0
                for i in range(len(word) - 1):
                    pair = word[i:i + 2]
                    if not pair.strip() or pair.isascii():
                        continue
                    for r in conn.execute("SELECT name FROM files WHERE name LIKE ? LIMIT 2", (f"%{pair}%",)):
                        print(f"   相近的檔名（含「{pair}」）：{r['name']}\n     字碼：{' '.join(f'U+{ord(ch):04X}' for ch in r['name'][:16])}")
                        shown += 1
                    if shown >= 3:
                        break
        import time as _time

        # 和介面一樣：全部硬碟、只在某個資料夾來源、只在命中檔案所在的資料夾
        scopes = [("所有硬碟", {})]
        first = conn.execute("SELECT f.root_id, d.path FROM files f JOIN folders d ON d.id = f.folder_id "
                             "WHERE f.name LIKE ? AND f.status = 'ok' LIMIT 1", (f"%{terms[0]}%",)).fetchone()
        if first:
            scopes.append((f"只在來源 {first['root_id']}", {"root": first["root_id"]}))
            top = (first["path"] or "").split("/")[0]
            if top:
                scopes.append((f"只在來源 {first['root_id']} 的「{top}」", {"root": first["root_id"], "path": top}))
        for label, kw in scopes:
            try:
                t0 = _time.perf_counter()
                res = find(conn, word, limit=5, **kw)
                print(f"5. 直接搜尋（{label}）：{res['total']} 筆，{_time.perf_counter() - t0:.2f} 秒 " + "、".join(i["name"] for i in res["items"][:3]))
            except Exception as e:  # noqa: BLE001
                print(f"5. 直接搜尋（{label}）：出錯 {type(e).__name__}: {e}")
            if running is not None:
                try:
                    qs = urllib.parse.urlencode({"q": word, "limit": 5, **kw})
                    t0 = _time.perf_counter()
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/find?{qs}", timeout=60) as r:
                        res = _json.loads(r.read().decode("utf-8"))
                    print(f"6. 透過正在執行的 Re'memor（{label}）：{res.get('total')} 筆，{_time.perf_counter() - t0:.2f} 秒 "
                          + "、".join(i["name"] for i in res.get("items", [])[:3]))
                except Exception as e:  # noqa: BLE001
                    print(f"6. 透過正在執行的 Re'memor（{label}）：出錯 {type(e).__name__}: {e}")
        job = (running or {}).get("jobs", {}).get("current")
        if job:
            print(f"7. 背景工作：{job.get('label') or job.get('kind')} 進行中 {job.get('done')}/{job.get('total')}")
    # 文件文字：讀過多少、還沒讀多少、讀不了多少（依副檔名）
    try:
        from .textindex import _exts_sql, extract_plan

        plan = extract_plan(conn)
        print(f"8. 文件文字：已讀 {plan['done']}、還沒讀 {plan['todo']['files']}（硬碟沒接上 {plan['offline']['files']}）、"
              f"讀不了 {plan['failed']}、像掃描檔 {plan['needs_ocr']}")
        rows = conn.execute(
            f"SELECT lower(f.ext) AS e, COUNT(*) AS n, SUM(t.status = 'ok') AS ok, SUM(t.status = 'empty') AS empty, "
            f"SUM(t.status IN ('error', 'unsupported')) AS bad, SUM(t.file_id IS NULL) AS unread "
            f"FROM files f LEFT JOIN file_text t ON t.file_id = f.id WHERE f.status = 'ok' AND lower(f.ext) IN ({_exts_sql()}) "
            f"GROUP BY e ORDER BY n DESC LIMIT 12").fetchall()
        for r in rows:
            print(f"   .{r['e']}：{r['n']} 個；有文字 {r['ok'] or 0}、空白 {r['empty'] or 0}、讀不了 {r['bad'] or 0}、還沒讀 {r['unread'] or 0}")
        # 讀不了的檔案集中在哪裡（來源與前兩層資料夾）
        where = conn.execute(
            "SELECT r.name AS root, r.path AS rpath, d.path AS folder, COUNT(*) AS n FROM file_text t JOIN files f ON f.id = t.file_id "
            "JOIN folders d ON d.id = f.folder_id JOIN roots r ON r.id = f.root_id WHERE t.status = 'error' GROUP BY f.root_id, d.path").fetchall()
        groups: dict[str, int] = {}
        for r in where:
            top = "/".join((r["folder"] or "").split("/")[:2]) or "（最上層）"
            groups[f"{r['root']}：{top}"] = groups.get(f"{r['root']}：{top}", 0) + r["n"]
        print("   讀不了的檔案集中在：")
        for k, n in sorted(groups.items(), key=lambda x: -x[1])[:10]:
            print(f"     {n:>6}  {k}")
        # 現場再讀幾個：檔案大小、雲端佔位旗標、開頭的位元組、錯誤訊息
        from .textindex import extract
        samples = conn.execute(
            "SELECT f.name, f.size, d.path AS folder, r.path AS rpath FROM file_text t JOIN files f ON f.id = t.file_id "
            "JOIN folders d ON d.id = f.folder_id JOIN roots r ON r.id = f.root_id WHERE t.status = 'error' "
            "AND lower(f.ext) IN ('pdf', 'docx', 'xlsx') AND f.name NOT LIKE '~$%' ORDER BY random() LIMIT 5").fetchall()
        for r in samples:
            path = Path(r["rpath"]).joinpath(*[x for x in (r["folder"] or "").split("/") if x], r["name"])
            info = f"   例子：{path}\n     目錄記的大小 {r['size']:,}"
            try:
                st = os.stat(path)
                flags = getattr(st, "st_flags", 0)
                info += f"，現在 {st.st_size:,}，旗標 0x{flags:x}{'（雲端佔位，還沒下載到這台電腦）' if flags & 0x40000000 else ''}"
                with open(path, "rb") as fh:
                    head = fh.read(8)
                info += f"，開頭 {head.hex(' ')}"
                try:
                    text, _ = extract(path)
                    info += f"\n     現在重讀：成功，{len(text)} 個字"
                except Exception as e:  # noqa: BLE001
                    info += f"\n     現在重讀：{type(e).__name__}: {str(e)[:120]}"
            except OSError as e:
                info += f"，打不開：{e}"
            print(info)
        others = conn.execute("SELECT lower(ext) AS e, COUNT(*) AS n FROM files WHERE status = 'ok' AND kind = 'document' "
                              f"AND lower(ext) NOT IN ({_exts_sql()}) GROUP BY e ORDER BY n DESC LIMIT 8").fetchall()
        if others:
            print("   還不支援的文件格式：" + "、".join(f".{r['e']} {r['n']} 個" for r in others))
    except Exception as e:  # noqa: BLE001
        print(f"8. 文件文字：檢查時出錯 {type(e).__name__}: {e}")
    print("== 檢查完成（只讀取，沒有修改任何東西）")
    return 0


def cmd_serve(conn, cfg, args):
    from .server import serve

    conn.close()
    serve(cfg, host=args.host, port=args.port, open_browser=args.open)
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="rememor",
        description="Re'memor：硬碟目錄、去重與全文檢索。硬碟拔掉也能查，掃描只讀不寫。",
    )
    p.add_argument("--version", action="version", version=f"lumilib {__version__}")
    p.add_argument("--home", help="資料目錄（預設 ~/.rememor，可用 REMEMOR_HOME 設定）")
    p.add_argument("--model", dest="vision_model", help="這次使用的視覺模型")
    p.add_argument("--ollama", dest="ollama_url", help="Ollama 位址，預設 http://127.0.0.1:11434")
    sub = p.add_subparsers(dest="command", required=True)

    s = sub.add_parser("add", help="加入要管理的資料夾（例如整顆 SSD 或照片資料夾）並掃描")
    s.add_argument("path")
    s.add_argument("--name", help="顯示名稱，預設為資料夾名稱")
    s.add_argument("--no-scan", action="store_true", help="只登錄，不立即掃描")
    s.set_defaults(func=cmd_add)

    s = sub.add_parser("roots", help="列出已加入的資料夾")
    s.set_defaults(func=cmd_roots)

    s = sub.add_parser("relocate", help="硬碟換了代號或掛載位置時，更新資料夾路徑")
    s.add_argument("name")
    s.add_argument("path")
    s.set_defaults(func=cmd_relocate)

    s = sub.add_parser("remove", help="從圖庫移除資料夾（不會刪除硬碟上的檔案）")
    s.add_argument("name")
    s.set_defaults(func=cmd_remove)

    s = sub.add_parser("scan", help="重新掃描資料夾，找出新增、修改、搬移與遺失的檔案")
    s.add_argument("roots", nargs="*")
    s.set_defaults(func=cmd_scan)

    for name, func, help_text in (
        ("analyze", cmd_analyze, "用地端視覺模型分析尚未分析的圖片"),
        ("index", cmd_index, "掃描全部資料夾後分析（= scan + analyze）"),
    ):
        s = sub.add_parser(name, help=help_text)
        s.add_argument("--limit", type=int, help="最多分析幾張")
        s.add_argument("--redo", action="store_true", help="已分析過的也重新分析（例如換了模型）")
        s.add_argument("--retry-failed", action="store_true", help="重試先前失敗的圖片")
        s.set_defaults(func=func)

    s = sub.add_parser("embed", help="為已分析的圖片建立語意向量（需設定 embed_model）")
    s.set_defaults(func=cmd_embed)

    s = sub.add_parser("search", help="以關鍵字搜尋圖片")
    s.add_argument("query", nargs="*")
    s.add_argument("--limit", type=int, default=30)
    s.add_argument("--semantic", action="store_true", help="加上語意搜尋")
    s.add_argument("--json", action="store_true", help="輸出 JSON")
    s.add_argument("--paths", action="store_true", help="只輸出檔案完整路徑")
    s.set_defaults(func=cmd_search)

    s = sub.add_parser("tag", help="手動加入或移除標籤")
    s.add_argument("id", type=int)
    s.add_argument("--add", nargs="+")
    s.add_argument("--remove", nargs="+")
    s.add_argument("--note")
    s.set_defaults(func=cmd_tag)

    s = sub.add_parser("stats", help="圖庫統計")
    s.set_defaults(func=cmd_stats)

    s = sub.add_parser("doctor", help="檢查 Ollama、模型與選用套件")
    s.set_defaults(func=cmd_doctor)

    s = sub.add_parser("config", help="查看或修改設定")
    s.add_argument("action", nargs="?", choices=["show", "set"], default="show")
    s.add_argument("key", nargs="?")
    s.add_argument("value", nargs="?")
    s.set_defaults(func=cmd_config)

    s = sub.add_parser("password", help="設定手機／平板連線密碼")
    s.set_defaults(func=cmd_password)

    s = sub.add_parser("check-search", help="搜尋找不到東西時的檢查（只讀取）")
    s.add_argument("word", nargs="*", help="要找的檔名或文字")
    s.set_defaults(func=cmd_check_search)

    s = sub.add_parser("serve", help="開啟圖庫介面")
    s.add_argument("--host", help="預設 127.0.0.1；開啟手機連線後為 0.0.0.0")
    s.add_argument("--port", type=int, help="預設 8766")
    s.add_argument("--open", action="store_true", help="自動開啟瀏覽器")
    s.set_defaults(func=cmd_serve)
    return p


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # Windows 主控台顯示中文
        except (AttributeError, ValueError):
            pass
    from .net import install_default_ca

    install_default_ca()
    args = build_parser().parse_args(argv)
    if args.command == "config" and args.action == "set" and (not args.key or args.value is None):
        print("用法：lumilib config set <key> <value>")
        return 1
    overrides = {"vision_model": args.vision_model, "ollama_url": args.ollama_url}
    if args.command == "config":
        overrides = {}  # 寫入設定時不要把一次性參數存進去
    from .location import CatalogUnavailable

    try:
        cfg = load_config(args.home, **overrides)
    except CatalogUnavailable as err:
        # 目錄放在沒接上的磁碟：開啟介面時顯示說明頁，其他指令直接說明後結束（不另開空的目錄）
        if args.command == "serve":
            from .config import DEFAULTS
            from .server import serve_unavailable

            serve_unavailable(err, args.port or DEFAULTS["port"], args.open)
            return 0
        print(str(err))
        return 1
    conn = db.connect(cfg.db_path)
    try:
        return args.func(conn, cfg, args)
    except ValueError as exc:
        print(f"錯誤：{exc}")
        return 1
    finally:
        try:
            conn.close()
        except Exception:
            pass
