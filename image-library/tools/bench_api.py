"""畫面背後的 API 速度實測：建立假硬碟、掃描目錄，量每個常用畫面要等多久，對照介面開發手冊的效能門檻。

用法（在 image-library 資料夾）：
    python tools/bench_api.py                       # 十萬個檔案
    python tools/bench_api.py --copies 10           # 十顆一樣的硬碟，一共一百萬個檔案（用硬連結，不多佔空間）
    python tools/bench_api.py --copies 10 --compare 上次.json   # 和上次的結果比較

假檔案放在暫存資料夾（或 --work 指定的位置），不會碰到任何真實的硬碟或目錄。
--keep：留下假硬碟與目錄，下次直接重用（建立一百萬個檔案要幾分鐘）。
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import statistics
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

# 每顆假硬碟：50 個年份資料夾 × 20 個子資料夾 × 100 個檔案 = 100,000 個檔案
TOP, SUB, PER = 50, 20, 100
EXTS = ["jpg", "jpg", "jpg", "heic", "png", "mov", "mp4", "pdf", "docx", "xlsx", "txt", "mp3", "zip", "psd", "key"]

# 門檻（毫秒）：手冊寫「進入資料夾 300、搜尋 500、切換檢視 200」；總覽與重複檔案是整頁，給 1000
CASES = [
    ("硬碟清單", "/api/drives", {}, 300),
    ("硬碟清單（詳細）", "/api/drives", {"detail": True}, 300),
    ("資料夾（最上層）", "/api/folders", {"root": "ROOT"}, 300),
    ("資料夾（第二層）", "/api/folders", {"root": "ROOT", "path": "2005 專案00"}, 300),
    ("資料夾內的項目", "/api/items", {"root": "ROOT", "path": "2005 專案00", "limit": 200}, 300),
    ("類型：照片", "/api/items", {"kind": "photo", "limit": 200}, 300),
    ("類型：照片（依日期）", "/api/items", {"kind": "photo", "limit": 200, "sort": "mtime", "desc": True}, 300),
    ("類型：照片（第 4 萬筆）", "/api/items", {"kind": "photo", "limit": 200, "offset": 40000}, 300),
    ("類型：照片（依日期分組）", "/api/items", {"kind": "photo", "limit": 200, "group": "mtime"}, 200),
    ("分組標題（依日期）", "/api/items/groups", {"group": "mtime", "kind": "photo"}, 200),
    ("總覽", "/api/overview", {}, 1000),
    ("搜尋檔名", "/api/find", {"q": "檔案_7_3"}, 500),
    ("搜尋（含篩選數量）", "/api/find", {"q": "專案", "facets": True}, 500),
    ("搜尋（找不到）", "/api/find", {"q": "預算報告"}, 500),
    ("空間使用", "/api/usage", {"root": "ROOT"}, 500),
    ("空間使用（樹狀）", "/api/usage/tree", {"root": "ROOT"}, 500),
    ("重複檔案摘要", "/api/dupes/summary", {}, 1000),
    ("重複資料夾", "/api/dupes/folders", {}, 500),
    ("待辦", "/api/inbox", {}, 300),
    ("分類清單", "/api/categories", {}, 300),
]


def build(drive: Path) -> None:
    for a in range(TOP):
        for b in range(SUB):
            d = drive / f"{2005 + a % 20} 專案{a:02d}" / f"子資料夾 {b:02d}"
            d.mkdir(parents=True, exist_ok=True)
            for c in range(PER):
                p = d / f"檔案_{a}_{b}_{c}.{EXTS[(a + b + c) % len(EXTS)]}"
                p.write_bytes(b"x" * ((a * 7 + b * 13 + c * 31) % 4096))
                ts = 1.1e9 + (a * 997 + b * 131 + c) * 3600
                os.utime(p, (ts, ts))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--copies", type=int, default=1, help="幾顆一樣的假硬碟（每顆十萬個檔案）")
    ap.add_argument("--work", type=Path, default=None, help="放假硬碟的位置（預設是暫存資料夾）")
    ap.add_argument("--keep", action="store_true", help="結束後留下假硬碟與目錄")
    ap.add_argument("--out", type=Path, default=None, help="結果存成 JSON")
    ap.add_argument("--compare", type=Path, default=None, help="和上次的 JSON 比較")
    ap.add_argument("--repeat", type=int, default=5)
    args = ap.parse_args()

    work = (args.work or Path(tempfile.mkdtemp())).resolve() / f"rememor-bench-{args.copies}"
    first = work / "Drive1"
    if not first.exists():
        t = time.perf_counter()
        build(first)
        print(f"建立 {TOP * SUB * PER:,} 個檔案：{time.perf_counter() - t:.1f} 秒")
    for i in range(2, args.copies + 1):
        d = work / f"Drive{i}"
        if not d.exists():
            shutil.copytree(first, d, copy_function=os.link)  # 硬連結：不多佔空間

    from fastapi.testclient import TestClient

    from lumilib import db
    from lumilib.config import load_config
    from lumilib.scanner import scan_all
    from lumilib.server import create_app

    home = work / "home"
    fresh = not (home / "library.db").exists()
    cfg = load_config(home)
    conn = db.connect(cfg.db_path)
    result: dict = {"copies": args.copies, "api": {}}
    if fresh:
        for i in range(1, args.copies + 1):
            db.add_root(conn, work / f"Drive{i}", f"Drive{i}")
        t = time.perf_counter()
        scan_all(conn, cfg, photos=False)
        result["scan_seconds"] = round(time.perf_counter() - t, 1)
        t = time.perf_counter()
        scan_all(conn, cfg, photos=False)
        result["rescan_seconds"] = round(time.perf_counter() - t, 1)
    files = conn.execute("SELECT COUNT(*) FROM files").fetchone()[0]
    root = conn.execute("SELECT id FROM roots ORDER BY id").fetchone()[0]
    conn.close()
    result["files"] = files
    print(f"目錄裡有 {files:,} 個檔案", end="")
    if fresh:
        print(f"；掃描 {result['scan_seconds']} 秒（每秒 {files / result['scan_seconds']:,.0f} 個），沒有變動的重新掃描 {result['rescan_seconds']} 秒")
    else:
        print("（重用上次的目錄）")

    before = json.loads(args.compare.read_text(encoding="utf-8"))["api"] if args.compare else {}
    slow = 0
    with TestClient(create_app(cfg, start_jobs_on_boot=False), base_url="http://127.0.0.1:8766", client=("127.0.0.1", 1)) as c:
        for name, url, params, limit in CASES:
            params = {k: (root if v == "ROOT" else v) for k, v in params.items()}
            c.get(url, params=params)  # 第一次不算（載入程式）
            times = []
            for _ in range(args.repeat):
                t = time.perf_counter()
                r = c.get(url, params=params)
                times.append((time.perf_counter() - t) * 1000)
            ms = statistics.median(times)
            result["api"][name] = {"ms": round(ms, 1), "limit": limit, "status": r.status_code, "kb": round(len(r.content) / 1024, 1)}
            ok = ms <= limit and r.status_code == 200
            slow += not ok
            was = before.get(name, {}).get("ms")
            diff = f"  （之前 {was:.0f}）" if was else ""
            print(f"{'✓' if ok else '✗'} {name:<16}{ms:9.1f} 毫秒  門檻 {limit:>4}  {len(r.content) / 1024:8.1f} KB{diff}")
    print(f"\n{len(CASES) - slow} / {len(CASES)} 項達到門檻")
    if args.out:
        args.out.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    if not args.keep:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
