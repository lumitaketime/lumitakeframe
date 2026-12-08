"""掃描硬碟：把所有檔案登錄進目錄，照片與影片另外登錄進圖庫。

- 目錄：每個資料夾（含空資料夾）、每個檔案（所有類型）都記下名稱、大小、日期與類型，硬碟拔掉後仍可瀏覽。
  一般檔案只讀檔案系統的資訊（不開啟檔案），所以很快；照片與影片另外讀取拍攝資訊並產生縮圖。
- 只讀不寫：只讀取硬碟；縮圖與資料庫都存在目錄資料庫所在的位置，不在硬碟上建立任何東西。
- 拔掉硬碟不會誤判：只有「確實列出了資料夾內容、而且沒看到」的檔案才標成遺失。
  掃描中途硬碟消失時，還沒寫入資料庫的部分全部放棄，已經存好的紀錄保持原樣。
- 可中斷、可接續：每處理完一個資料夾就記下「這一輪已完成」；中途拔掉、按停止或關閉 App，
  下次掃描同一個資料夾來源時，跳過已完成的資料夾，從還沒完成的地方繼續。
- 認得硬碟：用系統的硬碟編號辨識（見 volumes.py）。同一個位置換成另一顆硬碟時不掃描，
  硬碟改名、掛載位置改變時自動找到新位置。
- 搬移偵測只在同一顆硬碟內：檔案在同一顆硬碟換資料夾或改名，用內容指紋找回原紀錄，分析與相簿都保留；
  其他硬碟上一樣的檔案是「備份」，是另一筆紀錄（內容相同時直接沿用已完成的分析）。
- 中繼資料以 exiftool 一批一批讀取，大量照片也不會太慢。
"""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from . import db, filetypes, volumes
from .config import Config
from .media import MediaError, load_image, media_kind, read_metadata_batch, write_thumbnail

# 系統與垃圾桶資料夾不掃（以點開頭的隱藏資料夾也不掃）
SKIP_DIRS = {
    "$recycle.bin", "system volume information", "@eadir", "#recycle", "node_modules",
    "__pycache__", ".thumbnails", ".trash", ".trashes", ".spotlight-v100", ".fseventsd",
    ".documentrevisions-v100", ".temporaryitems",
}

# Mac 的使用者「資源庫」（~/Library）是 App 自己的資料（設定、快取、OneDrive／Dropbox 的內部儲存…），不是你的檔案；
# 只保留裡面放雲端硬碟（CloudStorage）與 iCloud 雲碟（Mobile Documents）的兩個資料夾。
USER_LIBRARY_KEEP = {"cloudstorage", "mobile documents"}


# 目錄裡的檔案對到圖庫裡的照片：照片和檔案的顏色標籤是同一個，檔案還沒有標籤就帶上照片的
LINK_IMAGE_SQL = "UPDATE files SET image_id = ?, label = COALESCE(label, (SELECT label FROM images WHERE id = ?)) WHERE id = ?"


def is_user_library(path: str) -> bool:
    """這個資料夾是不是某個使用者的 ~/Library（裡面有 Preferences 與 Application Support）。"""
    return (os.path.basename(path) == "Library" and os.path.isdir(os.path.join(path, "Preferences"))
            and os.path.isdir(os.path.join(path, "Application Support")))


def skip_dir(name: str, parent: str, parent_is_library: bool) -> bool:
    """掃描時略過的資料夾：系統與垃圾桶資料夾、名稱以 .noindex 結尾的（Apple 的「不要編目」慣例）、
    以及 ~/Library 裡除了雲端硬碟以外的資料夾。以點開頭的隱藏資料夾在呼叫前就已經略過。"""
    low = name.lower()
    if low in SKIP_DIRS or low.endswith(".noindex"):
        return True
    return parent_is_library and low not in USER_LIBRARY_KEEP


ANALYSIS_FIELDS = (
    "analyzed_at", "model", "description", "tags", "objects", "scene",
    "ocr_text", "error", "embedding", "embed_model",
)
RESET_FIELDS = ANALYSIS_FIELDS + ("faces_at", "faces_model", "clip", "clip_model", "place", "place_en", "country")

_CHUNK = 64 * 1024
BATCH = 48  # 一次交給 exiftool 讀取的照片數
COMMIT_ROWS = 2000  # 累積多少筆變更就寫入資料庫
COMMIT_SECONDS = 2.0  # 或每隔幾秒寫入一次（拔掉硬碟時最多只會重做這段時間的工作）
MEDIA_KINDS = ("photo", "raw", "video")  # 這些檔案另外記在圖庫（images），遺失與搬移以圖庫為準


@dataclass
class ScanResult:
    root: str
    offline: bool = False  # 開始掃描時硬碟沒接上
    other_drive: bool = False  # 這個位置現在接的是另一顆硬碟，沒有掃描
    interrupted: bool = False  # 掃描中途硬碟被拔掉，下次接上會從中斷處繼續
    stopped: bool = False  # 使用者按了停止，下次會從中斷處繼續
    held: bool = False  # 硬碟可能有狀況：先沒有掃（或掃到一半停下來），等本人決定怎麼處理
    resumed: bool = False  # 這次是接著上次沒掃完的地方繼續
    # 照片與影片（圖庫）
    added: int = 0
    updated: int = 0
    moved: int = 0
    reused: int = 0
    unchanged: int = 0
    # 目錄（所有檔案）
    files: int = 0  # 這次檢查了幾個檔案
    files_added: int = 0
    folders: int = 0  # 這次處理了幾個資料夾
    missing: int = 0  # 這次新標成遺失的檔案：照片與影片（搬到同一顆硬碟其他地方的不算）＋其他檔案
    skipped: int = 0  # 依規則改成不編目、從目錄拿掉的檔案（例如 ~/Library 裡 App 的資料）
    cloud: int = 0  # 只在雲端、還沒下載到這台電腦的照片：記下檔名，不讀內容（不會替你下載）
    photos_later: int = 0  # 先建目錄：這些照片與影片的拍攝資訊與縮圖，之後由「整理照片」工作補做
    errors: list[str] = field(default_factory=list)

    @property
    def complete(self) -> bool:
        return not (self.offline or self.interrupted or self.stopped or self.held)


class _Unplugged(Exception):
    """掃描中途硬碟消失。"""


SF_DATALESS = 0x40000000  # macOS：檔案只是雲端的佔位，內容還沒下載到這台電腦


class _Held(Exception):
    """讀取錯誤太多：這顆硬碟先停，等本人決定。"""


class _Stopped(Exception):
    """使用者要求停止。"""


def fingerprint(path: Path, size: int) -> str:
    """檔案大小 + 開頭與結尾各 64KB 的雜湊，大檔也很快。用來認出搬移過的照片；不能單獨作為刪除依據。"""
    h = hashlib.blake2b(digest_size=16)
    h.update(size.to_bytes(8, "little"))
    with open(path, "rb") as fh:
        if size <= _CHUNK * 2:
            h.update(fh.read())
        else:
            h.update(fh.read(_CHUNK))
            fh.seek(-_CHUNK, os.SEEK_END)
            h.update(fh.read(_CHUNK))
    return h.hexdigest()


def _root_online(conn: sqlite3.Connection, root_id: int) -> bool:
    row = conn.execute("SELECT id, path FROM roots WHERE id = ?", (root_id,)).fetchone()
    return row is not None and db.root_online(conn, row)


def _find_moved(conn: sqlite3.Connection, fp: str, size: int, root_id: int, drive_id: int | None) -> sqlite3.Row | None:
    """找出搬到這裡的原紀錄：只在同一顆硬碟（不知道是哪顆硬碟時只在同一個資料夾來源）裡找。"""
    if drive_id is not None:
        where, args = "i.root_id IN (SELECT id FROM roots WHERE drive_id = ?)", [drive_id]
    else:
        where, args = "i.root_id = ?", [root_id]
    for row in conn.execute(
        f"SELECT i.* FROM images i WHERE i.fingerprint = ? AND i.size = ? AND {where} "
        "ORDER BY i.status = 'missing' DESC, i.id", (fp, size, *args)
    ):
        if row["status"] == "missing":
            return row
        if _root_online(conn, row["root_id"]) and not db.absolute_path(conn, row).exists():
            return row
    return None


def _meta_values(meta: dict) -> list:
    values = []
    for key in db.META_FIELDS:
        value = meta.get(key)
        if key == "keywords":
            value = json.dumps(value, ensure_ascii=False) if value else None
        values.append(value)
    return values


def make_thumbnail(cfg: Config, path: Path, kind: tuple[str, bool], fp: str, meta: dict, data: bytes | None = None) -> str | None:
    """做一張縮圖（存在 Re'memor 的資料夾）。data：主執行緒已經從硬碟讀好的內容。回傳錯誤訊息，成功是 None。"""
    try:
        img = load_image(path, kind[0], kind[1], cfg.thumb_size * 2, meta.get("duration"), meta.get("orientation"), data)
        if not meta.get("width") and img:  # 沒有尺寸資訊時用縮圖比例
            meta["width"], meta["height"] = img.width, img.height
        write_thumbnail(img, cfg.thumbs_dir, fp, cfg.thumb_size, copy=False)
        return None
    except MediaError as exc:
        return str(exc)


# 縮圖：解碼、縮小、壓縮交給幾個核心同時做（Pillow 做這些時不佔住 Python），留一個核心給畫面與其他工作
THUMB_WORKERS = max(1, min(8, (os.cpu_count() or 2) - 1))
READ_AHEAD = 64 * 1024 * 1024  # 比這大的檔案不先讀進記憶體，交給做縮圖的核心自己讀
IN_FLIGHT = 256 * 1024 * 1024  # 先讀進記憶體、還沒做完的照片最多佔這麼多


def _thumbnails(cfg: Config, jobs: list[tuple[_Pending, dict]], stop=None) -> tuple[list[str | None], bool]:
    """做一批縮圖：回傳 (每張的錯誤訊息, 是否被要求停止)。停止時只回傳已經做好的那幾張（依順序）。

    硬碟上的檔案由這裡依序一個一個讀（傳統硬碟不必在幾個檔案之間來回跳），讀好的內容再交給其他核心處理；
    同時在記憶體裡的照片最多是核心數的兩倍、合計不超過 IN_FLIGHT。只讀硬碟，縮圖寫在 Re'memor 的資料夾（核心原則七）。"""
    if THUMB_WORKERS <= 1 or len(jobs) <= 1:
        out = []
        for item, meta in jobs:
            if stop is not None and stop.is_set():
                return out, True
            out.append(make_thumbnail(cfg, item.path, item.kind, item.fp, meta))
        return out, False
    from collections import deque
    from concurrent.futures import ThreadPoolExecutor

    futures: list = []
    waiting: deque = deque()  # (還沒做完的縮圖, 先讀進來的位元組數)
    held = 0
    stopped = False
    with ThreadPoolExecutor(THUMB_WORKERS, thread_name_prefix="thumbs") as pool:
        for item, meta in jobs:
            if stop is not None and stop.is_set():
                stopped = True
                break
            read = item.kind[0] == "photo" and not item.kind[1] and item.size <= READ_AHEAD
            while waiting and (len(waiting) >= THUMB_WORKERS * 2 or (read and held + item.size > IN_FLIGHT)):
                fut, n = waiting.popleft()
                fut.result()
                held -= n
            data = None
            if read:
                try:
                    data = item.path.read_bytes()
                except OSError:
                    data = None  # 讀不到：交給做縮圖的那邊照原本的方式讀，錯誤訊息一樣
            fut = pool.submit(make_thumbnail, cfg, item.path, item.kind, item.fp, meta, data)
            futures.append(fut)
            waiting.append((fut, len(data) if data else 0))
            held += len(data) if data else 0
    return [f.result() for f in futures], stopped


@dataclass
class _Pending:
    path: Path
    rel: str
    size: int
    mtime: float
    fp: str
    kind: tuple[str, bool]
    row: sqlite3.Row | None  # 同一路徑既有紀錄（內容被替換）
    file_id: int | None = None


def _process_batch(conn: sqlite3.Connection, cfg: Config, root: sqlite3.Row, batch: list[_Pending],
                   result: ScanResult, now: str, stop=None) -> None:
    """讀取一批照片的拍攝資訊、產生縮圖並寫入圖庫（不在這裡寫入資料庫檔案，由掃描流程決定何時提交）。"""
    metas = read_metadata_batch([p.path for p in batch])
    set_meta = ", ".join(f"{f} = ?" for f in db.META_FIELDS)
    jobs = []
    for item in batch:
        meta = metas.get(item.path)
        err = None
        if isinstance(meta, MediaError):
            err, meta = str(meta), {}
        jobs.append((item, meta or {}, err))
    thumb_errs, stopped = _thumbnails(cfg, [(item, meta) for item, meta, _ in jobs], stop)
    for (item, meta, err), thumb_err in zip(jobs, thumb_errs):
        err = err or thumb_err
        sort_at = meta.get("taken_at") or db.local_iso(item.mtime)
        values = _meta_values(meta)
        if item.row is not None:
            conn.execute(
                f"""UPDATE images SET size = ?, mtime = ?, fingerprint = ?, media_type = ?, is_raw = ?,
                        sort_at = ?, status = 'ok', last_seen = ?, thumb_ok = ?, {set_meta},
                        {", ".join(f"{f} = NULL" for f in RESET_FIELDS)}
                    WHERE id = ?""",
                (item.size, item.mtime, item.fp, item.kind[0], int(item.kind[1]), sort_at, now,
                 0 if thumb_err else 1, *values, item.row["id"]),
            )
            conn.execute("DELETE FROM faces WHERE image_id = ?", (item.row["id"],))
            image_id = item.row["id"]
            result.updated += 1
        else:
            cur = conn.execute(
                f"""INSERT INTO images (root_id, rel_path, folder, size, mtime, fingerprint, media_type, is_raw,
                        sort_at, status, first_seen, last_seen, thumb_ok, {", ".join(db.META_FIELDS)})
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?, ?, {", ".join("?" * len(db.META_FIELDS))})""",
                (root["id"], item.rel, db.folder_of(item.rel), item.size, item.mtime, item.fp, item.kind[0],
                 int(item.kind[1]), sort_at, now, now, 0 if thumb_err else 1, *values),
            )
            image_id = cur.lastrowid
            result.added += 1
            copy = conn.execute(
                "SELECT * FROM images WHERE fingerprint = ? AND size = ? AND analyzed_at IS NOT NULL AND id != ? LIMIT 1",
                (item.fp, item.size, image_id),
            ).fetchone()
            if copy is not None and not err:
                conn.execute(
                    f"UPDATE images SET {', '.join(f'{f} = ?' for f in ANALYSIS_FIELDS)} WHERE id = ?",
                    (*(copy[f] for f in ANALYSIS_FIELDS), image_id),
                )
                result.reused += 1
        if err:
            conn.execute("UPDATE images SET error = ? WHERE id = ?", (err, image_id))
            result.errors.append(f"{item.rel}: {err}")
        if item.file_id is not None:
            conn.execute(LINK_IMAGE_SQL, (image_id, image_id, item.file_id))
        db.refresh_search_text(conn, image_id)
    if stopped:
        raise _Stopped()  # 做好的先寫入；這一批還沒做的照片，下次再做


def _like_prefix(path: str) -> str:
    return path.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "/%"


# ---- 硬碟 ---------------------------------------------------------------------

def _locate(conn: sqlite3.Connection, root: sqlite3.Row) -> sqlite3.Row:
    """資料夾來源不在原本的位置時，依硬碟編號找出硬碟現在掛在哪裡（例如硬碟改了名稱）。"""
    if Path(root["path"]).is_dir() or not root["drive_id"]:
        return root
    drive = conn.execute("SELECT uuid FROM drives WHERE id = ?", (root["drive_id"],)).fetchone()
    mount = volumes.find_mount(drive["uuid"]) if drive else None
    if mount is None:
        return root
    rel = root["drive_rel"] or ""
    new_path = mount.joinpath(*[p for p in rel.split("/") if p]) if rel else mount
    if not new_path.is_dir():
        return root
    conn.execute("UPDATE roots SET path = ? WHERE id = ?", (str(new_path), root["id"]))
    conn.commit()
    return db.get_root(conn, root["id"])


def _attach_drive(conn: sqlite3.Connection, root: sqlite3.Row, root_path: Path, now: str) -> tuple[int | None, bool]:
    """記錄這個資料夾來源在哪一顆硬碟上。回傳 (drive_id, 是不是原本那顆硬碟)。"""
    info = volumes.volume_info(root_path)
    if not info:
        return root["drive_id"], True
    key = volumes.drive_key(info)
    if root["drive_id"]:
        old = conn.execute("SELECT id, key FROM drives WHERE id = ?", (root["drive_id"],)).fetchone()
        if old is not None and old["key"] != key:
            return old["id"], False
    row = conn.execute("SELECT id FROM drives WHERE key = ?", (key,)).fetchone()
    values = (info.get("uuid"), info.get("name") or "", info.get("fs_type"), info.get("capacity"),
              1 if info.get("read_only") else 0, info.get("mount"), now)
    if row is not None:
        drive_id = row["id"]
        conn.execute("UPDATE drives SET uuid = ?, name = ?, fs_type = ?, capacity = ?, read_only = ?, mount_path = ?, "
                     "last_seen = ? WHERE id = ?", (*values, drive_id))
    else:
        # 同一顆硬碟上的兩個資料夾可能同時在掃：另一個工作剛好先建了這顆硬碟的紀錄就沿用它
        conn.execute(
            "INSERT OR IGNORE INTO drives (key, uuid, name, fs_type, capacity, read_only, mount_path, last_seen, first_seen) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (key, *values, now))
        drive_id = conn.execute("SELECT id FROM drives WHERE key = ?", (key,)).fetchone()["id"]
    if info.get("internal"):
        # 內建磁碟記下是哪一台 Mac 的：目錄同步到另一台時，那台才知道這顆「在這台 Mac 上」，不會當成自己的磁碟
        from . import sync

        me = sync.this_machine()
        conn.execute("UPDATE drives SET host_id = ?, host_name = ? WHERE id = ?", (me["id"], me["name"], drive_id))
    try:
        rel = root_path.resolve().relative_to(Path(info["mount"]).resolve()).as_posix()
    except (ValueError, OSError, KeyError, TypeError):
        rel = None
    conn.execute("UPDATE roots SET drive_id = ?, drive_rel = ? WHERE id = ?",
                 (drive_id, "" if rel == "." else rel, root["id"]))
    return drive_id, True


# ---- 掃描一個資料夾來源 ------------------------------------------------------------

class _Scan:
    def __init__(self, conn, cfg: Config, root, root_path: Path, drive_id, gen: int, now: str,
                 result: ScanResult, progress, stop):
        self.conn, self.cfg, self.root, self.root_path = conn, cfg, root, root_path
        self.drive_id, self.gen, self.now, self.result = drive_id, gen, now, result
        self.progress, self.stop = progress, stop
        self.batch: list[_Pending] = []
        self.missing_ids: set[int] = set()  # 這次標成遺失的照片；之後發現只是搬家時要扣回來
        self.pending = 0
        self.last_commit = time.monotonic()
        self.last_report = 0.0
        self.current = ""  # 正在看的資料夾（顯示在進度上，卡住時看得出卡在哪裡）
        self.note = ""  # 額外的說明，例如「正在計算照片圖庫的大小」
        self.resumed_skips = 0  # 接著上次掃描時，略過的已完成資料夾
        self.read_media = True  # False＝先建目錄：新的或改過的照片先不讀內容、不做縮圖（之後由 process_photos 補做）
        self.folders_total = 0  # 上次掃描時這個來源有幾個資料夾（估計剩餘時間用；第一次掃描是 0）
        home = cfg.home.resolve() if cfg.home.exists() else None
        self.exclude = str(home) if home else None

    # ---- 共用 ----
    def online(self) -> bool:
        return self.root_path.is_dir()

    def check_online(self) -> None:
        if not self.online():
            raise _Unplugged()

    def check_stop(self) -> None:
        if self.stop is not None and self.stop.is_set():
            raise _Stopped()

    def check_health(self, exc: OSError) -> None:
        """硬碟的讀取錯誤（I/O error）累積太多：這顆先停，等本人決定（核心原則：有狀況先問）。"""
        from . import health

        if health.io_error(self.conn, self.root["id"], exc):
            raise _Held()

    def flush(self) -> None:
        if self.batch:
            batch, self.batch = self.batch, []
            r = self.result
            self.note = f"正在讀照片資訊、做縮圖（這次已做 {r.added + r.updated:,} 張；第一次掃描時每張約需 0.1–0.3 秒）"
            self.report(force=True)  # 一批約 48 張，做之前一定回報一次，畫面才看得出在動
            _process_batch(self.conn, self.cfg, self.root, batch, self.result, self.now, self.stop)
            self.note = ""
            self.report()
            self.pending += len(batch)
            # 讀取這批照片時硬碟被拔掉，結果不可信：整批放棄
            self.check_online()

    def commit(self) -> None:
        self.flush()
        self.conn.commit()
        self.pending = 0
        self.last_commit = time.monotonic()

    def maybe_commit(self) -> None:
        if self.pending >= COMMIT_ROWS or (self.pending and time.monotonic() - self.last_commit >= COMMIT_SECONDS):
            self.commit()

    def report(self, force: bool = False) -> None:
        now = time.monotonic()
        if self.progress and (force or now - self.last_report >= 1.0):
            self.last_report = now
            r = self.result
            message = f"{self.root['name']}：已檢查 {r.files:,} 個檔案、{r.folders:,} 個資料夾，新增 {r.files_added:,} 個"
            if self.resumed_skips:
                message += f"（接著上次的進度，已略過 {self.resumed_skips:,} 個做完的資料夾）"
            if self.note:
                message += f"｜{self.note}"
            elif self.current:
                tail = "/".join(self.current.split("/")[-2:])
                message += f"｜正在看：{tail}"
            if getattr(self.progress, "wants_scan", False):  # 背景工作另外要知道「正在掃哪一個、掃了幾個」（估計剩餘時間也用）
                self.progress(message, scan={"root_id": self.root["id"], "files": r.files, "root": self.root["name"],
                                             "folders_done": r.folders + self.resumed_skips, "folders_total": self.folders_total})
            else:
                self.progress(message)

    # ---- 資料夾 ----
    def ensure_folder(self, parent_id, rel: str, name: str) -> tuple[int, int]:
        """回傳 (folder_id, scan_gen)。"""
        row = self.conn.execute("SELECT id, status, scan_gen FROM folders WHERE root_id = ? AND path = ?",
                                (self.root["id"], rel)).fetchone()
        if row is not None:
            if row["status"] != "ok":
                self.conn.execute("UPDATE folders SET status = 'ok', last_seen = ? WHERE id = ?", (self.now, row["id"]))
                self.pending += 1
            return row["id"], row["scan_gen"]
        cur = self.conn.execute(
            "INSERT INTO folders (root_id, parent_id, path, name, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?)",
            (self.root["id"], parent_id, rel, name, self.now, self.now))
        self.pending += 1
        return cur.lastrowid, 0

    def mark_subtree_missing(self, rel: str) -> None:
        """整個資料夾（含子資料夾）不見了：資料夾、檔案、照片都標成遺失。"""
        conn, rid, like = self.conn, self.root["id"], _like_prefix(rel)
        sub = "SELECT id FROM folders WHERE root_id = ? AND (path = ? OR path LIKE ? ESCAPE '\\')"
        others = conn.execute(f"SELECT COUNT(*) FROM files WHERE status = 'ok' AND kind NOT IN {MEDIA_KINDS} "
                              f"AND folder_id IN ({sub})", (rid, rel, like)).fetchone()[0]
        n = conn.execute(f"UPDATE files SET status = 'missing' WHERE status = 'ok' AND folder_id IN ({sub})",
                         (rid, rel, like)).rowcount
        conn.execute(f"UPDATE folders SET status = 'missing' WHERE status = 'ok' AND id IN ({sub})", (rid, rel, like))
        ids = [r[0] for r in conn.execute("SELECT id FROM images WHERE root_id = ? AND status = 'ok' "
                                          "AND (folder = ? OR folder LIKE ? ESCAPE '\\')", (rid, rel, like))]
        for start in range(0, len(ids), 500):
            chunk = ids[start:start + 500]
            conn.execute(f"UPDATE images SET status = 'missing' WHERE id IN ({','.join('?' * len(chunk))})", chunk)
        self.missing_ids.update(ids)
        self.result.missing += others + len(ids)
        self.pending += n + len(ids) + 1

    def package_size(self, path: str) -> int:
        """套件（.app、照片圖庫…）裡所有檔案的總大小。照片圖庫可能有幾十萬個檔案：途中回報進度、可以停止。"""
        total, seen = 0, 0
        stack = [path]
        name = os.path.basename(path)
        try:
            while stack:
                current = stack.pop()
                seen += 1
                if seen % 200 == 0:
                    self.check_stop()
                    self.note = f"正在計算「{name}」的大小（已看過 {seen:,} 個資料夾）"
                    self.report()
                total += self._dir_size(current, stack)
        finally:
            self.note = ""
        return total

    def _dir_size(self, current: str, stack: list) -> int:
        """一層資料夾裡檔案的大小；子資料夾放進 stack 之後再看。"""
        total = 0
        try:
            with os.scandir(current) as it:
                entries = list(it)
        except OSError:
            self.check_online()
            return 0
        for e in entries:
            try:
                if e.is_dir(follow_symlinks=False):
                    stack.append(e.path)
                elif e.is_file(follow_symlinks=False):
                    total += e.stat(follow_symlinks=False).st_size
            except OSError:
                self.check_online()
        return total

    def process_folder(self, folder_id: int, rel: str, done_gen: int) -> list[tuple[int, str, int]]:
        """處理一個資料夾；回傳子資料夾 [(id, 相對路徑, scan_gen)]。"""
        conn = self.conn
        if done_gen == self.gen:  # 這一輪已經處理過（上次掃描中斷前）：直接往下走
            self.resumed_skips += 1
            if self.resumed_skips % 500 == 0:
                self.check_stop()
                self.report()
            return [(r["id"], r["path"], r["scan_gen"]) for r in conn.execute(
                "SELECT id, path, scan_gen FROM folders WHERE parent_id = ? AND status = 'ok' ORDER BY name", (folder_id,))]
        abs_path = self.root_path.joinpath(*rel.split("/")) if rel else self.root_path
        abs_str = str(abs_path)
        self.current = rel
        self.report()
        try:
            with os.scandir(abs_path) as it:
                entries = list(it)
            dir_mtime = os.stat(abs_path).st_mtime
        except OSError as exc:
            self.check_online()
            self.check_health(exc)
            self.result.errors.append(f"{rel or '（最上層）'}：無法讀取資料夾（{exc.strerror or exc}）")
            return []  # 讀不到的資料夾：保留原本的紀錄，不判定遺失

        dirs, files, packages = [], [], []
        skipped: set[str] = set()  # 還在硬碟上、但依規則不編目的資料夾
        in_library = is_user_library(abs_str)
        for e in entries:
            name = e.name
            if name.startswith("."):
                continue
            try:
                if e.is_dir(follow_symlinks=False):
                    if skip_dir(name, abs_str, in_library) or (self.exclude and os.path.join(abs_str, name) == self.exclude):
                        skipped.add(name)
                        continue
                    (packages if filetypes.is_package(name) else dirs).append(name)
                elif in_library:
                    continue  # ~/Library 最上層的檔案也是 App 的資料
                elif e.is_file(follow_symlinks=False):
                    files.append(name)
            except OSError:
                self.check_online()
        self.result.folders += 1

        # ---- 檔案 ----
        existing = {r["name"]: r for r in conn.execute(
            "SELECT id, name, size, mtime, status, kind FROM files WHERE folder_id = ?", (folder_id,))}
        listed = set(files) | set(packages)
        media: list[tuple[str, int, os.stat_result]] = []
        for i, name in enumerate(sorted(files)):
            if i % 200 == 199:
                self.check_stop()
                self.maybe_commit()
            full = os.path.join(abs_str, name)
            try:
                st = os.stat(full, follow_symlinks=False)
            except OSError as exc:
                self.check_online()
                self.check_health(exc)
                self.result.errors.append(f"{rel + '/' if rel else ''}{name}：無法讀取（{exc.strerror or exc}）")
                continue
            file_id = self.upsert_file(folder_id, name, filetypes.kind_of(name), st.st_size, st.st_mtime,
                                       getattr(st, "st_birthtime", None), existing.get(name))
            self.result.files += 1
            if media_kind(name):
                media.append((name, file_id, st))
            self.report()
        for name in sorted(packages):
            full = os.path.join(abs_str, name)
            rec = existing.get(name)
            try:
                st = os.stat(full, follow_symlinks=False)
            except OSError:
                self.check_online()
                continue
            if rec is not None and rec["mtime"] == st.st_mtime and rec["status"] == "ok":
                size = rec["size"]  # 套件沒變就不重算大小（照片圖庫可能有幾十萬個檔案）
            else:
                size = self.package_size(full)
            self.upsert_file(folder_id, name, filetypes.package_kind(name), size, st.st_mtime,
                             getattr(st, "st_birthtime", None), rec)
            self.result.files += 1

        gone = [r for n, r in existing.items() if n not in listed and r["status"] == "ok"]
        for start in range(0, len(gone), 500):
            chunk = [r["id"] for r in gone[start:start + 500]]
            conn.execute(f"UPDATE files SET status = 'missing' WHERE id IN ({','.join('?' * len(chunk))})", chunk)
        self.result.missing += sum(1 for r in gone if r["kind"] not in MEDIA_KINDS)  # 照片與影片在下面另外算
        self.pending += len(gone)

        # ---- 照片與影片（圖庫） ----
        self.process_media(rel, abs_path, media, listed)

        # ---- 子資料夾 ----
        known = {r["name"]: r for r in conn.execute(
            "SELECT id, name, status FROM folders WHERE parent_id = ?", (folder_id,))}
        children = []
        for name in sorted(dirs):
            child_rel = f"{rel}/{name}" if rel else name
            cid, cgen = self.ensure_folder(folder_id, child_rel, name)
            children.append((cid, child_rel, cgen))
        for name, r in known.items():
            if name not in dirs and r["status"] == "ok":
                before = self.result.missing
                self.mark_subtree_missing(f"{rel}/{name}" if rel else name)
                if name in skipped:  # 不是不見了，是改成不編目（例如 ~/Library）：不算「遺失」
                    self.result.skipped += self.result.missing - before
                    self.result.missing = before

        conn.execute("UPDATE folders SET scan_gen = ?, mtime = ?, status = 'ok', last_seen = ? WHERE id = ?",
                     (self.gen, dir_mtime, self.now, folder_id))
        self.pending += 1
        return children

    def upsert_file(self, folder_id, name, kind, size, mtime, ctime, rec) -> int:
        conn = self.conn
        if rec is not None:
            if rec["size"] == size and rec["mtime"] == mtime:
                if rec["status"] != "ok":
                    conn.execute("UPDATE files SET status = 'ok', last_seen = ? WHERE id = ?", (self.now, rec["id"]))
                    self.pending += 1
                return rec["id"]
            # 內容變了：之前算的完整指紋作廢，要重新比對才算數
            conn.execute("UPDATE files SET size = ?, mtime = ?, ctime = ?, kind = ?, status = 'ok', last_seen = ?, "
                         "content_hash = NULL, hashed_at = NULL, quick_sig = NULL WHERE id = ?",
                         (size, mtime, ctime, kind, self.now, rec["id"]))
            self.pending += 1
            return rec["id"]
        cur = conn.execute(
            "INSERT INTO files (root_id, folder_id, name, ext, kind, size, mtime, ctime, first_seen, last_seen) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (self.root["id"], folder_id, name, filetypes.ext_of(name), kind, size, mtime, ctime, self.now, self.now))
        self.result.files_added += 1
        self.pending += 1
        return cur.lastrowid

    def process_media(self, rel: str, abs_path: Path, media: list, listed: set[str]) -> None:
        conn, root, result, now = self.conn, self.root, self.result, self.now
        existing = {r["rel_path"]: r for r in conn.execute(
            "SELECT * FROM images WHERE root_id = ? AND folder = ?", (root["id"], rel))}
        for i, (name, file_id, st) in enumerate(media):
            if i % 20 == 19:
                self.check_stop()  # 一個資料夾裡有幾千張照片時，也要能馬上停
            if getattr(st, "st_flags", 0) & SF_DATALESS:
                # iCloud、OneDrive、Google 雲端硬碟只在雲端的檔案：讀它會從網路下載，可能卡很久。只記檔名，不讀內容
                result.cloud += 1
                continue
            path = abs_path / name
            item_rel = f"{rel}/{name}" if rel else name
            size, mtime = st.st_size, st.st_mtime
            kind = media_kind(name)
            row = existing.get(item_rel)
            if row is not None and row["size"] == size and row["mtime"] == mtime:
                if row["status"] != "ok":
                    conn.execute("UPDATE images SET status = 'ok', last_seen = ? WHERE id = ?", (now, row["id"]))
                    result.updated += 1
                else:
                    result.unchanged += 1
                conn.execute(LINK_IMAGE_SQL + " AND image_id IS NOT ?", (row["id"], row["id"], file_id, row["id"]))
                continue
            if not self.read_media:
                result.photos_later += 1  # 先建目錄：不讀內容，之後再做縮圖
                continue
            try:
                fp = fingerprint(path, size)
            except OSError as exc:
                self.check_online()
                result.errors.append(f"{item_rel}: {exc}")
                continue
            self.pending += 1
            if row is not None and row["fingerprint"] == fp:
                conn.execute("UPDATE images SET mtime = ?, status = 'ok', last_seen = ? WHERE id = ?", (mtime, now, row["id"]))
                conn.execute(LINK_IMAGE_SQL, (row["id"], row["id"], file_id))
                result.unchanged += 1
            elif row is not None:
                self.batch.append(_Pending(path, item_rel, size, mtime, fp, kind, row, file_id))
            else:
                moved = _find_moved(conn, fp, size, root["id"], self.drive_id)
                if moved is not None:
                    conn.execute(
                        "UPDATE images SET root_id = ?, rel_path = ?, folder = ?, mtime = ?, status = 'ok', last_seen = ? WHERE id = ?",
                        (root["id"], item_rel, rel, mtime, now, moved["id"]),
                    )
                    conn.execute(LINK_IMAGE_SQL, (moved["id"], moved["id"], file_id))
                    db.refresh_search_text(conn, moved["id"])
                    result.moved += 1
                    if moved["id"] in self.missing_ids:  # 剛才算成遺失，其實是搬家
                        self.missing_ids.discard(moved["id"])
                        result.missing -= 1
                    if moved["root_id"] == root["id"]:  # 同一個資料夾裡改名：舊名稱那筆已經搬走了
                        existing.pop(moved["rel_path"], None)
                else:
                    self.batch.append(_Pending(path, item_rel, size, mtime, fp, kind, None, file_id))
            if len(self.batch) >= BATCH:
                self.flush()
        # 這個資料夾裡已經不在的照片（資料夾確實列出來了、卻沒看到）
        for item_rel, row in existing.items():
            if row["status"] == "ok" and item_rel.rsplit("/", 1)[-1] not in listed:
                conn.execute("UPDATE images SET status = 'missing' WHERE id = ?", (row["id"],))
                self.missing_ids.add(row["id"])
                result.missing += 1
                self.pending += 1

    def run(self) -> None:
        root_id, gen = self.ensure_folder(None, "", self.root["name"])
        stack = [(root_id, "", gen)]
        while stack:
            self.check_stop()
            folder_id, rel, done_gen = stack.pop()
            children = self.process_folder(folder_id, rel, done_gen)
            stack.extend(reversed(children))
            self.maybe_commit()
        self.commit()


def scan_root(
    conn: sqlite3.Connection,
    cfg: Config,
    root: sqlite3.Row,
    progress: Callable[[str], None] | None = None,
    stop=None,
    photos: bool = True,
) -> ScanResult:
    """photos＝False：先建目錄（檔名、大小、資料夾），新的照片之後再由 process_photos 讀資訊、做縮圖。"""
    result = ScanResult(root=root["name"])
    root = _locate(conn, root)
    root_path = Path(root["path"])
    if not root_path.is_dir():
        result.offline = True
        return result
    now = db.now_iso()
    drive_id, same_drive = _attach_drive(conn, root, root_path, now)
    if not same_drive:
        conn.rollback()
        result.offline = result.other_drive = True
        return result

    # 這一輪的編號：上次沒掃完就沿用（跳過已完成的資料夾），否則開始新的一輪
    if root["scan_state"] == "partial" and root["scan_gen"]:
        gen = root["scan_gen"]
        result.resumed = True
    else:
        gen = (root["scan_gen"] or 0) + 1
    conn.execute("UPDATE roots SET scan_gen = ?, scan_state = 'partial' WHERE id = ?", (gen, root["id"]))
    conn.commit()
    root = db.get_root(conn, root["id"])

    scan = _Scan(conn, cfg, root, root_path, drive_id, gen, now, result, progress, stop)
    scan.read_media = photos
    scan.folders_total = conn.execute("SELECT COUNT(*) FROM folders WHERE root_id = ? AND status = 'ok'", (root["id"],)).fetchone()[0] \
        if root["last_scan"] else 0
    try:
        scan.run()
    except _Unplugged:
        conn.rollback()  # 放棄還沒寫入的部分；已寫入的資料夾下次會跳過
        result.interrupted = True
    except (_Stopped, _Held) as exc:
        scan.batch = []  # 還沒處理的照片不在停止時補做（下次掃描再做），這樣「停止」才會馬上生效
        try:
            scan.commit()  # 停止時保留已做完的工作
        except _Unplugged:
            conn.rollback()
            result.interrupted = True
        if isinstance(exc, _Held):
            result.held = not result.interrupted
        else:
            result.stopped = not result.interrupted
    except BaseException:
        conn.rollback()
        raise
    if result.complete:
        conn.execute("UPDATE roots SET scan_state = 'done', last_scan = ? WHERE id = ?", (now, root["id"]))
    from .catalog import update_folder_totals

    update_folder_totals(conn, root["id"])
    from .dupes import update_folder_signatures

    update_folder_signatures(conn, root["id"])
    conn.commit()
    scan.report(force=True)
    return result


def scan_all(conn, cfg, root_names=None, progress=None, stop=None, hold: set[int] | None = None, photos: bool = True) -> list[ScanResult]:
    """hold：硬碟可能有狀況、等本人決定的資料夾來源，這次先不掃。"""
    roots = db.list_roots(conn)
    if root_names:
        wanted = {str(n) for n in root_names}
        roots = [r for r in roots if r["name"] in wanted or str(r["id"]) in wanted]
    results = []
    for root in roots:
        if stop is not None and stop.is_set():
            break
        if hold and root["id"] in hold:
            results.append(ScanResult(root=root["name"], held=True))
            continue
        results.append(scan_root(conn, cfg, root, progress, stop, photos=photos))
    from .organize import rebuild_stacks
    from .places import geocode_images

    geocode_images(conn, progress)
    rebuild_stacks(conn, cfg)
    return results


def describe(r: ScanResult) -> str:
    """一般人看得懂的掃描結果。"""
    if r.other_drive:
        return f"{r.root}：這個位置現在接的是另一顆硬碟，沒有掃描（避免把兩顆硬碟的內容混在一起）"
    if r.offline:
        return f"{r.root}：未連接，已略過"
    if r.held and not r.files:
        return f"{r.root}：硬碟可能有狀況，先沒有掃描，等你決定怎麼處理（請看「硬碟」頁的提醒）"
    parts = [f"新增 {r.files_added:,} 個檔案"]
    if r.added:
        parts.append(f"其中照片與影片 {r.added:,} 個")
    if r.updated:
        parts.append(f"更新 {r.updated:,}")
    if r.moved:
        parts.append(f"搬移 {r.moved:,}")
    parts.append(f"遺失 {r.missing:,}")
    if r.skipped:
        parts.append(f"{r.skipped:,} 個 App 資料或雲端內部檔案改成不編目")
    if r.cloud:
        parts.append(f"{r.cloud:,} 張照片只在雲端、還沒下載到這台電腦，只記下檔名（不會替你下載）")
    if r.photos_later:
        parts.append(f"{r.photos_later:,} 張照片與影片的縮圖接著在背景做")
    text = f"{r.root}：" + "、".join(parts)
    if r.interrupted:
        text += "；硬碟在掃描中途被拔掉，下次接上會從中斷處繼續"
    elif r.stopped:
        text += "；已停止，下次掃描會從中斷處繼續"
    return text


# ---- 先建目錄、照片之後再做：補做照片與影片的拍攝資訊、縮圖 -------------------------------------

@dataclass
class PhotosResult:
    done: int = 0
    cloud: int = 0
    stopped: bool = False
    interrupted: list[str] = field(default_factory=list)
    held: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


def _photo_folders_sql() -> str:
    """還要讀資訊、做縮圖的照片與影片：目錄裡有，但圖庫裡還沒有、或內容變了。"""
    return ("FROM files f JOIN folders d ON d.id = f.folder_id LEFT JOIN images i ON i.id = f.image_id "
            f"WHERE f.status = 'ok' AND f.kind IN {MEDIA_KINDS} "
            "AND (f.image_id IS NULL OR i.status != 'ok' OR i.size != f.size OR i.mtime != f.mtime)")


def photos_plan(conn: sqlite3.Connection) -> dict:
    online = {r["id"]: db.root_online(conn, r) for r in conn.execute("SELECT id, path FROM roots")}
    out = {"todo": 0, "offline": 0}
    for r in conn.execute(f"SELECT f.root_id, COUNT(*) AS n {_photo_folders_sql()} GROUP BY f.root_id"):
        out["todo" if online.get(r["root_id"]) else "offline"] += r["n"]
    return out


def process_photos(conn: sqlite3.Connection, cfg: Config, progress=None, stop=None, hold: set[int] | None = None) -> PhotosResult:
    """替還沒進圖庫的照片與影片讀拍攝資訊、做縮圖（只讀取硬碟；縮圖存在 Re'memor 的資料夾）。
    一個資料夾一個資料夾做，做完就寫入：可以隨時停止、拔掉，下次從還沒做的接著做。progress(done, total, 訊息)。"""
    res = PhotosResult()
    rows = conn.execute(f"SELECT f.root_id, f.folder_id, d.path, COUNT(*) AS n {_photo_folders_sql()} "
                        "GROUP BY f.root_id, f.folder_id ORDER BY f.root_id, d.path").fetchall()
    roots = {r["id"]: r for r in conn.execute("SELECT * FROM roots")}
    online = {rid: db.root_online(conn, r) for rid, r in roots.items()}
    todo = [r for r in rows if online.get(r["root_id"]) and not (hold and r["root_id"] in hold)]
    res.held = sorted({roots[r["root_id"]]["name"] for r in rows if hold and r["root_id"] in hold and online.get(r["root_id"])})
    total = sum(r["n"] for r in todo)
    done = 0
    dead: set[int] = set()
    scans: dict[int, _Scan] = {}
    now = db.now_iso()
    last = 0.0
    for r in todo:
        if stop is not None and stop.is_set():
            res.stopped = True
            break
        rid = r["root_id"]
        if rid in dead:
            continue
        root = roots[rid]
        scan = scans.get(rid)
        if scan is None:
            result = ScanResult(root=root["name"])
            scan = scans[rid] = _Scan(conn, cfg, root, Path(root["path"]), root["drive_id"], root["scan_gen"] or 0, now, result, None, stop)
            if progress:
                # 一個資料夾裡可能有幾千張：每做完一批（約 48 張）就回報一次，剩餘時間才估得準
                def batch_progress(message, scan=None, sc=scan):
                    rr = sc.result
                    progress(done + rr.added + rr.updated + rr.moved + rr.unchanged + rr.cloud - sc.photo_base, total,
                             message.split("｜", 1)[-1])
                scan.progress = batch_progress
        r_ = scan.result
        scan.photo_base = r_.added + r_.updated + r_.moved + r_.unchanged + r_.cloud
        abs_path = scan.root_path.joinpath(*[p for p in r["path"].split("/") if p])
        files = conn.execute(f"SELECT f.id, f.name {_photo_folders_sql()} AND f.folder_id = ?", (r["folder_id"],)).fetchall()
        listed = {x[0] for x in conn.execute("SELECT name FROM files WHERE folder_id = ? AND status = 'ok'", (r["folder_id"],))}
        media = []
        for f in files:
            try:
                media.append((f["name"], f["id"], os.stat(abs_path / f["name"], follow_symlinks=False)))
            except OSError:
                pass  # 掃描之後被移走了：下次掃描會更新目錄
        try:
            before = scan.result.cloud
            scan.process_media(r["path"], abs_path, media, listed)
            scan.commit()
            res.cloud += scan.result.cloud - before
        except _Stopped:
            scan.batch = []
            conn.commit()
            res.stopped = True
            break
        except _Unplugged:
            conn.rollback()
            dead.add(rid)
            res.interrupted.append(root["name"])
            continue
        except _Held:
            scan.batch = []
            conn.commit()
            dead.add(rid)
            res.held.append(root["name"])
            continue
        done += r["n"]
        res.done = done
        if progress and (time.monotonic() - last > 0.5):
            last = time.monotonic()
            progress(done, total, f"{root['name']}：{r['path'] or '最上層'}")
    for scan in scans.values():
        res.errors += scan.result.errors[:20]
    if scans:
        from .organize import rebuild_stacks
        from .places import geocode_images

        geocode_images(conn, None)
        rebuild_stacks(conn, cfg)
    conn.commit()
    if progress:
        progress(done, total, "")
    return res


def describe_photos(r: PhotosResult) -> str:
    parts = [f"替 {r.done:,} 張照片與影片讀了拍攝資訊、做了縮圖"]
    if r.cloud:
        parts.append(f"{r.cloud:,} 張只在雲端、還沒下載到這台電腦（不會替你下載）")
    if r.stopped:
        parts.append("已暫停，下次接著做")
    if r.interrupted:
        parts.append("已中斷：" + "、".join(f"「{n}」" for n in r.interrupted) + "，接上後可繼續")
    if r.held:
        parts.append("、".join(f"「{n}」" for n in r.held) + " 可能有狀況，先沒有做，等你決定怎麼處理")
    return "；".join(parts)
