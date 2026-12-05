"""與其他 Mac 同步：例如 M5 Pro 掃描、讓 AI 讀文件，M1 Pro 拿來用；兩台都可以掃描、修改，互相合併。

傳法有兩種，用的是同一種「同步檔」：
- 匯出／匯入：一個檔案（.rememor-sync），用 AirDrop 或隨身碟帶到另一台，匯入前先看會改到什麼，本人確認才合併。
- 雲端資料夾：本人選一個 iCloud Drive／Google 雲端硬碟／Dropbox 裡的資料夾，每台 Mac 把自己的同步檔放在
  「Re'memor 同步/<這台的代號>/」，看到別台的新同步檔就自動合併。Re'memor 本身不連網，交給雲端軟體去傳。

資料不出家門（核心原則二）：同步檔一律先用本人設的「同步密碼」在這台 Mac 上加密（AES-GCM，金鑰由密碼經 scrypt 算出），
雲端業者只看得到亂碼。密碼本身不存；這台 Mac 只記住算出來的金鑰（~/.rememor/sync-key.json，只有本人讀得到）。
忘了密碼就打不開，誰都救不回來。資料庫本身永遠不放進雲端資料夾（同步到一半被打開會壞掉），只放「快照」。

同步檔裡不用電腦內部的編號，改用「硬碟序號＋路徑」記每個檔案，所以另一台看得懂。合併規則：
- 每顆硬碟的目錄（資料夾、檔案、照片資訊）：以最近掃描那顆硬碟的那台為準。
- AI 的結果（文件文字、讀懂的摘要、語意向量、照片分析、資料夾分類建議）跟著檔案走：另一台做過、檔案也沒改過，就直接帶過來。
- 本人的修正（摘要、分類、規則、標籤、評分、相簿、智慧型資料夾、喜好項目、待刪除標記…）：逐項比較。
  只有一邊改過就用改過的；兩邊都改過、改得不一樣，就列出來讓本人選（sync_conflicts），選之前保留這台的。
  判斷「改過」不靠兩台的時鐘互比：每項記下在這台變動的時間與來源（origin），同步檔裡帶著「上次看到對方的哪一份」。
- 不同步：工作紀錄、助理對話、這台電腦自己的設定（AI 模型、掃描時段、密碼、API 金鑰）。

安全：
- 合併只動目錄，不碰任何硬碟上的檔案，也不刪除任何檔案。合併前先自動備份目錄（可以還原）。
- 每顆硬碟一個交易：合併到一半關掉 App，已合併的那幾顆是完整的，其他的下次接著做。
- 另一台 Mac 的內建磁碟在這台顯示「在另一台 Mac 上」（drives.host_id），不會被當成這台的磁碟掃描或標成遺失。
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import shutil
import socket
import sqlite3
import struct
import subprocess
import sys
import tarfile
import tempfile
import time
import zlib
from dataclasses import dataclass, field
from pathlib import Path

from . import db

FORMAT = 1
MAGIC = b"RMSYNC1\n"
EXT = ".rememor-sync"
DIRNAME = "Re'memor 同步"
MANIFEST = "manifest" + EXT
CHUNK = 1 << 20
SCRYPT_N, SCRYPT_R, SCRYPT_P = 1 << 15, 8, 1
PACK_LIMIT = 40 << 20  # 縮圖包每包最多約 40 MB，雲端比較好傳
PACKS_PER_RUN = 12

SCHEMA = """
-- v39：與其他 Mac 同步
-- sync_items：本人資料（修正、分類、標籤…）每一項目前的內容摘要與在這台變動的時間；origin＝從哪一台帶來的（空白＝這台自己改的）
CREATE TABLE IF NOT EXISTS sync_items (
    key TEXT PRIMARY KEY,
    hash TEXT,
    changed_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    origin TEXT NOT NULL DEFAULT ''
);
-- sync_peers：合併過的其他 Mac。generated_at＝最後合併的那一份同步檔的時間（對方的時鐘）；parts：每顆硬碟合併到哪一版；packs：匯入過的縮圖包
CREATE TABLE IF NOT EXISTS sync_peers (
    id TEXT PRIMARY KEY,
    name TEXT,
    generated_at TEXT,
    imported_at TEXT,
    parts TEXT,
    packs TEXT,
    stamp TEXT,
    drives INTEGER
);
-- sync_conflicts：兩台都改過、改得不一樣，等本人選
CREATE TABLE IF NOT EXISTS sync_conflicts (
    key TEXT PRIMARY KEY,
    peer_id TEXT NOT NULL,
    peer_name TEXT,
    remote TEXT,
    remote_deleted INTEGER NOT NULL DEFAULT 0,
    remote_at TEXT,
    remote_origin TEXT,
    created_at TEXT NOT NULL
);
-- sync_waiting：對方的修正，但這台還找不到那個檔案（那顆硬碟還沒合併進來）；之後再試
CREATE TABLE IF NOT EXISTS sync_waiting (
    key TEXT PRIMARY KEY,
    value TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    origin TEXT,
    hash TEXT
);
CREATE TABLE IF NOT EXISTS sync_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    peer TEXT,
    kind TEXT NOT NULL,
    summary TEXT
);
-- sync_sent：已經放進雲端縮圖包的縮圖與封面
CREATE TABLE IF NOT EXISTS sync_sent (
    name TEXT PRIMARY KEY
) WITHOUT ROWID;
"""


class SyncError(Exception):
    """給使用者看的錯誤訊息。"""


class NeedPassword(SyncError):
    """這份同步檔要輸入同步密碼才能打開（這台還沒設、或對方用的是不同的密碼）。"""


class Incomplete(SyncError):
    """同步檔還沒傳完整（雲端還在同步），稍後再試。"""


# ---- 這台 Mac 是誰、同步密碼 ------------------------------------------------------------

def computer_name() -> str:
    if sys.platform == "darwin":
        try:
            out = subprocess.run(["scutil", "--get", "ComputerName"], capture_output=True, text=True, timeout=5).stdout.strip()
            if out:
                return out
        except (OSError, subprocess.SubprocessError):
            pass
    return socket.gethostname().split(".")[0] or "Mac"


def machine(base: Path) -> dict:
    """這台 Mac 的代號（第一次用時隨機產生，存在 ~/.rememor，不跟著目錄搬走或備份）與名稱。"""
    path = Path(base) / "sync-machine.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if data.get("id"):
            return data
    except (OSError, ValueError):
        pass
    data = {"id": secrets.token_hex(8), "name": computer_name()}
    Path(base).mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return data


_ME: dict | None = None


def _now() -> str:
    """同步用的時間（到微秒）：同一秒內先後發生的變動也分得出先後。"""
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def this_machine() -> dict:
    """這台 Mac 的代號與名稱（存在起點資料夾 ~/.rememor；目錄搬到外接硬碟時也不跟著走）。"""
    global _ME
    from .location import anchor

    base = anchor()
    if _ME is None or _ME.get("_base") != str(base):
        _ME = {**machine(base), "_base": str(base)}
    return {"id": _ME["id"], "name": _ME["name"]}


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


def derive(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P, maxmem=1 << 26, dklen=32)


def kid(key: bytes) -> str:
    return hashlib.sha256(b"rememor-sync-kid" + key).hexdigest()[:16]


def load_key(base: Path) -> tuple[bytes, bytes] | None:
    """(salt, key)；還沒設同步密碼時是 None。"""
    try:
        data = json.loads((Path(base) / "sync-key.json").read_text(encoding="utf-8"))
        return base64.b64decode(data["salt"]), base64.b64decode(data["key"])
    except (OSError, ValueError, KeyError):
        return None


def save_key(base: Path, salt: bytes, key: bytes) -> None:
    path = Path(base) / "sync-key.json"
    Path(base).mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"salt": _b64(salt), "key": _b64(key), "kid": kid(key)}, f)
    os.replace(tmp, path)


def forget_key(base: Path) -> None:
    try:
        (Path(base) / "sync-key.json").unlink()
    except OSError:
        pass


def set_password(base: Path, password: str, salt: bytes | None = None) -> str:
    """設定同步密碼。salt：跟著另一台已經用的那一組（同一組密碼兩台才打得開彼此的同步檔）。"""
    if len(password or "") < 8:
        raise SyncError("同步密碼至少要 8 個字元")
    salt = salt or os.urandom(16)
    key = derive(password, salt)
    save_key(base, salt, key)
    return kid(key)


# ---- 加密：一個檔案一段一段加密（大檔不用整個讀進記憶體），最後一段有記號，傳到一半的檔案看得出來 ----

def _aes(key: bytes):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    return AESGCM(key)


def read_header(path: Path) -> dict:
    with open(path, "rb") as f:
        if f.read(len(MAGIC)) != MAGIC:
            raise SyncError("這不是 Re'memor 的同步檔")
        n = struct.unpack(">H", f.read(2))[0]
        try:
            return json.loads(f.read(n))
        except ValueError:
            raise SyncError("同步檔的開頭壞掉了") from None


def seal(src: Path, dst: Path, key: bytes, salt: bytes) -> None:
    """把 src 壓縮、加密寫成 dst（先寫暫存檔再改名，雲端軟體不會拿到寫一半的檔案）。"""
    aes = _aes(key)
    header = json.dumps({"v": FORMAT, "kdf": "scrypt", "n": SCRYPT_N, "r": SCRYPT_R, "p": SCRYPT_P,
                         "salt": _b64(salt), "kid": kid(key)}).encode("ascii")
    tmp = dst.with_name("." + dst.name + ".tmp")
    comp = zlib.compressobj(6)
    idx = 0
    with open(src, "rb") as f, open(tmp, "wb") as out:
        out.write(MAGIC + struct.pack(">H", len(header)) + header)

        def emit(data: bytes, final: bool) -> None:
            nonlocal idx
            nonce = os.urandom(12)
            flag = 1 if final else 0
            ct = aes.encrypt(nonce, data, MAGIC + struct.pack(">QB", idx, flag))
            out.write(struct.pack(">IB", len(ct), flag) + nonce + ct)
            idx += 1

        buf = b""
        while True:
            block = f.read(CHUNK)
            if not block:
                break
            buf += comp.compress(block)
            while len(buf) >= CHUNK:
                emit(buf[:CHUNK], False)
                buf = buf[CHUNK:]
        buf += comp.flush()
        while len(buf) > CHUNK:
            emit(buf[:CHUNK], False)
            buf = buf[CHUNK:]
        emit(buf, True)
        out.flush()
        os.fsync(out.fileno())
    os.replace(tmp, dst)


def unseal(src: Path, dst: Path, key: bytes) -> None:
    aes = _aes(key)
    dec = zlib.decompressobj()
    final = False
    idx = 0
    with open(src, "rb") as f, open(dst, "wb") as out:
        if f.read(len(MAGIC)) != MAGIC:
            raise SyncError("這不是 Re'memor 的同步檔")
        n = struct.unpack(">H", f.read(2))[0]
        f.read(n)
        while True:
            head = f.read(5)
            if not head:
                break
            if len(head) < 5 or final:
                raise Incomplete("同步檔還沒傳完整，稍後再試")
            ln, flag = struct.unpack(">IB", head)
            nonce = f.read(12)
            ct = f.read(ln)
            if len(ct) != ln:
                raise Incomplete("同步檔還沒傳完整，稍後再試")
            try:
                data = aes.decrypt(nonce, ct, MAGIC + struct.pack(">QB", idx, flag))
            except Exception:  # noqa: BLE001  密碼不對或檔案被改過
                raise NeedPassword("同步密碼不對，或檔案已損壞") from None
            out.write(dec.decompress(data))
            idx += 1
            final = bool(flag)
        if not final:
            raise Incomplete("同步檔還沒傳完整，稍後再試")
        out.write(dec.flush())


def key_for(base: Path, header: dict, password: str | None = None) -> bytes:
    """打開這份同步檔要用的金鑰：這台記住的那一把；對方用了別組密碼時要輸入密碼。"""
    have = load_key(base)
    if have and kid(have[1]) == header.get("kid"):
        return have[1]
    if password:
        key = derive(password, base64.b64decode(header["salt"]))
        if kid(key) != header.get("kid"):
            raise NeedPassword("同步密碼不對")
        return key
    raise NeedPassword("要輸入另一台 Mac 設的同步密碼" if have else "要先設定同步密碼")


# ---- 穩定的代號：硬碟序號＋路徑，兩台都一樣 --------------------------------------------------

def rid_of(drive_key: str | None, drive_rel: str | None, path: str) -> str:
    if drive_key and drive_rel is not None:
        return f"{drive_key}|{drive_rel}"
    return f"path:{path}"


def _join(folder: str, name: str) -> str:
    return f"{folder}/{name}" if folder else name


def _split(path: str) -> tuple[str, str]:
    i = path.rfind("/")
    return (path[:i], path[i + 1:]) if i >= 0 else ("", path)


def _k(*parts) -> str:
    return json.dumps(list(parts), ensure_ascii=False, separators=(",", ":"))


def _h(value: str | None) -> str | None:
    return None if value is None else hashlib.sha1(value.encode("utf-8")).hexdigest()[:16]


def _v(d: dict) -> str:
    return json.dumps(d, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _table_exists(conn, name: str) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master WHERE name = ?", (name,)).fetchone() is not None


def _cols(conn, table: str) -> list[str]:
    return [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]


class Keys:
    """這台目錄裡的資料夾來源 ↔ 穩定代號。"""

    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn
        self.by_id: dict[int, str] = {}
        self.by_rid: dict[str, int] = {}
        for r in conn.execute("SELECT r.id, r.path, r.drive_rel, d.key FROM roots r LEFT JOIN drives d ON d.id = r.drive_id"):
            rid = rid_of(r["key"], r["drive_rel"], r["path"])
            self.by_id[r["id"]] = rid
            self.by_rid.setdefault(rid, r["id"])

    def file_id(self, rid: str, path: str) -> int | None:
        root = self.by_rid.get(rid)
        if root is None:
            return None
        folder, name = _split(path)
        r = self.conn.execute("SELECT f.id FROM files f JOIN folders d ON d.id = f.folder_id WHERE f.root_id = ? AND d.path = ? "
                              "AND f.name = ?", (root, folder, name)).fetchone()
        return r[0] if r else None

    def folder_id(self, rid: str, path: str) -> int | None:
        root = self.by_rid.get(rid)
        if root is None:
            return None
        r = self.conn.execute("SELECT id FROM folders WHERE root_id = ? AND path = ?", (root, path)).fetchone()
        return r[0] if r else None

    def image_id(self, rid: str, rel: str) -> int | None:
        root = self.by_rid.get(rid)
        if root is None:
            return None
        r = self.conn.execute("SELECT id FROM images WHERE root_id = ? AND rel_path = ?", (root, rel)).fetchone()
        return r[0] if r else None

    def image_key(self, image_id: int | None):
        if image_id is None:
            return None
        r = self.conn.execute("SELECT root_id, rel_path FROM images WHERE id = ?", (image_id,)).fetchone()
        return [self.by_id.get(r[0]), r[1]] if r else None


# ---- 本人的資料：每一項一個穩定的鍵與內容 --------------------------------------------------------

PHOTO_USER = ("rating", "favorite", "user_tags", "note", "keywords")
KV_KEYS = ("classify_rejected",)  # settings_kv 裡屬於本人決定的（分類：拒絕過的新分類名稱）
_SMART_ID = re.compile(r"(smart[=:])(\d+)")
_FOLDER_HREF = re.compile(r"^/folders/(\d+)")


def _translate_query(conn, keys: Keys, query: str) -> str:
    try:
        q = json.loads(query)
    except ValueError:
        return query
    if isinstance(q, dict):
        if str(q.get("root") or "").isdigit():
            q["root"] = {"$root": keys.by_id.get(int(q["root"]))}
        if str(q.get("drive") or "").isdigit():
            d = conn.execute("SELECT key FROM drives WHERE id = ?", (int(q["drive"]),)).fetchone()
            q["drive"] = {"$drive": d[0] if d else None}
    return _v(q) if isinstance(q, dict) else query


def _untranslate_query(conn, keys: Keys, query: str) -> str | None:
    try:
        q = json.loads(query)
    except ValueError:
        return query
    if isinstance(q, dict):
        if isinstance(q.get("root"), dict):
            rid = keys.by_rid.get(q["root"].get("$root"))
            if rid is None:
                return None
            q["root"] = rid
        if isinstance(q.get("drive"), dict):
            d = conn.execute("SELECT id FROM drives WHERE key = ?", (q["drive"].get("$drive"),)).fetchone()
            if d is None:
                return None
            q["drive"] = d[0]
    return json.dumps(q, ensure_ascii=False)


def _smart_names(conn) -> dict[int, str]:
    return {r[0]: r[1] for r in conn.execute("SELECT id, name FROM smart_folders")}


def _translate_href(conn, keys: Keys, href: str) -> list:
    names = _smart_names(conn)
    m = _FOLDER_HREF.match(href)
    root = keys.by_id.get(int(m.group(1))) if m else None
    rest = href[m.end():] if m else href
    rest = _SMART_ID.sub(lambda x: x.group(1) + "@" + json.dumps(names.get(int(x.group(2)), ""), ensure_ascii=False), rest)
    return ["folders", root, rest] if m else ["href", rest]


def _untranslate_href(conn, keys: Keys, parts: list) -> str | None:
    ids = {name: i for i, name in _smart_names(conn).items()}

    def back(x):
        name = json.loads(x.group(2))
        return x.group(1) + str(ids.get(name, 0))

    rest = re.sub(r"(smart[=:])@(\"(?:[^\"\\]|\\.)*\")", back, parts[-1])
    if parts[0] == "folders":
        root = keys.by_rid.get(parts[1])
        return None if root is None else f"/folders/{root}{rest}"
    return rest


def user_state(conn: sqlite3.Connection, keys: Keys | None = None) -> dict[str, str]:
    """這台目前所有「本人的資料」：{鍵: 內容（JSON 字串）}。"""
    keys = keys or Keys(conn)
    out: dict[str, str] = {}
    rid = keys.by_id.get
    for r in conn.execute("SELECT u.summary, u.doc_type, f.root_id, d.path, f.name FROM doc_user u JOIN files f ON f.id = u.file_id "
                          "JOIN folders d ON d.id = f.folder_id"):
        out[_k("doc", rid(r[2]), _join(r[3], r[4]))] = _v({"summary": r[0], "doc_type": r[1]})
    for r in conn.execute("SELECT target, category FROM category_user"):
        kind, _, num = r[0].partition(":")
        if kind == "folder":
            row = conn.execute("SELECT root_id, path FROM folders WHERE id = ?", (int(num),)).fetchone()
            if row:
                out[_k("cat", "folder", rid(row[0]), row[1])] = _v({"category": r[1]})
        elif kind == "file":
            row = conn.execute("SELECT f.root_id, d.path, f.name FROM files f JOIN folders d ON d.id = f.folder_id WHERE f.id = ?",
                               (int(num),)).fetchone()
            if row:
                out[_k("cat", "file", rid(row[0]), _join(row[1], row[2]))] = _v({"category": r[1]})
    for r in conn.execute("SELECT key, name, position, builtin, description, examples, merged_into FROM categories"):
        out[_k("category", r[0])] = _v({k: r[k] for k in r.keys() if k != "key"})
    for r in conn.execute("SELECT pattern, category, year_from, year_to, source FROM category_rules"):
        out[_k("rule", r[0], r[1], r[2], r[3])] = _v({"source": r[4]})
    for r in conn.execute("SELECT root_id, rel_path, rating, favorite, user_tags, note, keywords FROM images "
                          "WHERE rating IS NOT NULL OR favorite = 1 OR (user_tags IS NOT NULL AND user_tags != '[]') OR note IS NOT NULL"):
        out[_k("photo", rid(r[0]), r[1])] = _v({k: r[k] for k in PHOTO_USER})
    for r in conn.execute("SELECT f.root_id, d.path, f.name, f.label FROM files f JOIN folders d ON d.id = f.folder_id WHERE f.label IS NOT NULL"):
        out[_k("label", "file", rid(r[0]), _join(r[1], r[2]))] = _v({"label": r[3]})
    for r in conn.execute("SELECT root_id, path, label FROM folders WHERE label IS NOT NULL"):
        out[_k("label", "folder", rid(r[0]), r[1])] = _v({"label": r[2]})
    albums = {}
    for r in conn.execute("SELECT id, name, description, favorite, position, cover_id FROM albums"):
        albums[r[0]] = r[1]
        out[_k("album", r[1])] = _v({"description": r[2], "favorite": r[3], "position": r[4], "cover": keys.image_key(r[5])})
    for r in conn.execute("SELECT a.album_id, i.root_id, i.rel_path, a.added_at FROM album_items a JOIN images i ON i.id = a.image_id"):
        if r[0] in albums:
            out[_k("albumitem", albums[r[0]], rid(r[1]), r[2])] = _v({"added_at": r[3]})
    for r in conn.execute("SELECT name, query, position FROM smart_folders"):
        out[_k("smart", r[0])] = _v({"query": _translate_query(conn, keys, r[1]), "position": r[2]})
    if _table_exists(conn, "smart_albums"):
        for r in conn.execute("SELECT name, query FROM smart_albums"):
            out[_k("smartalbum", r[0])] = _v({"query": r[1]})
    for r in conn.execute("SELECT href, kind, ref, name, icon, position FROM sidebar_links"):
        ref = r["ref"]
        if ref and ref.startswith("smart:") and ref[6:].isdigit():
            ref = "smart:@" + json.dumps(_smart_names(conn).get(int(ref[6:]), ""), ensure_ascii=False)
        out[_k("link", *_translate_href(conn, keys, r["href"]))] = _v({"kind": r["kind"], "ref": ref, "name": r["name"],
                                                                       "icon": r["icon"], "position": r["position"]})
    for r in conn.execute("SELECT root_id, path, favorite, position FROM folder_prefs"):
        out[_k("pref", rid(r[0]), r[1])] = _v({"favorite": r[2], "position": r[3]})
    for r in conn.execute("SELECT root_id, path, image_id FROM folder_covers"):
        out[_k("cover", rid(r[0]), r[1])] = _v({"image": keys.image_key(r[2])})
    for r in conn.execute("SELECT kind, root_id, path, size, sig, marked_at FROM delete_marks"):
        out[_k("mark", r[0], rid(r[1]), r[2])] = _v({"size": r[3], "sig": r[4], "marked_at": r[5]})
    for r in conn.execute("SELECT key, decision, decided_level, decided_at FROM drive_health WHERE decision IS NOT NULL"):
        out[_k("health", r[0])] = _v({"decision": r[1], "decided_level": r[2], "decided_at": r[3]})
    for k in KV_KEYS:
        r = conn.execute("SELECT value FROM settings_kv WHERE key = ?", (k,)).fetchone()
        if r is not None:
            out[_k("kv", k)] = _v({"value": r[0]})
    return out


def refresh_items(conn: sqlite3.Connection, keys: Keys | None = None) -> dict[str, str]:
    """把目前的本人資料和上次記下的比一比：改過的記下「在這台改的、什麼時候」，不見的記成刪除。"""
    state = user_state(conn, keys)
    now = _now()
    old = {r[0]: (r[1], r[2]) for r in conn.execute("SELECT key, hash, deleted FROM sync_items")}
    rows = []
    for key, value in state.items():
        h = _h(value)
        o = old.get(key)
        if o is None or o[1] or o[0] != h:
            rows.append((key, h, now, 0, ""))
    for key, (h, deleted) in old.items():
        if not deleted and key not in state:
            rows.append((key, None, now, 1, ""))
    conn.executemany("INSERT OR REPLACE INTO sync_items (key, hash, changed_at, deleted, origin) VALUES (?, ?, ?, ?, ?)", rows)
    return state


# ---- 套用一項本人的資料（另一台改的、或本人在衝突清單選的） -------------------------------------------

ORDER = ("category", "rule", "kv", "album", "smart", "smartalbum", "doc", "cat", "photo", "label", "albumitem", "pref", "cover",
         "mark", "link", "health")


def apply_item(conn: sqlite3.Connection, keys: Keys, key: str, value: str | None) -> bool:
    """value 為 None＝刪除。找不到對應的檔案或資料夾時回傳 False（之後再試）。"""
    parts = json.loads(key)
    kind = parts[0]
    v = json.loads(value) if value is not None else None
    now = db.now_iso()
    if kind == "doc":
        fid = keys.file_id(parts[1], parts[2])
        if fid is None:
            return False
        from . import understand

        old = understand.index_text(conn, fid)
        if v is None:
            conn.execute("DELETE FROM doc_user WHERE file_id = ?", (fid,))
        else:
            conn.execute("INSERT OR REPLACE INTO doc_user (file_id, summary, doc_type, updated_at) VALUES (?, ?, ?, ?)",
                         (fid, v.get("summary"), v.get("doc_type"), now))
        understand._reindex(conn, fid, old)
    elif kind == "cat":
        num = keys.folder_id(parts[2], parts[3]) if parts[1] == "folder" else keys.file_id(parts[2], parts[3])
        if num is None:
            return False
        target = f"{parts[1]}:{num}"
        if v is None:
            conn.execute("DELETE FROM category_user WHERE target = ?", (target,))
        else:
            conn.execute("INSERT OR REPLACE INTO category_user (target, category, created_at) VALUES (?, ?, ?)", (target, v["category"], now))
    elif kind == "category":
        if v is None:
            conn.execute("DELETE FROM categories WHERE key = ?", (parts[1],))
        else:
            conn.execute("INSERT OR REPLACE INTO categories (key, name, position, builtin, description, examples, merged_into) "
                         "VALUES (?, ?, ?, ?, ?, ?, ?)", (parts[1], v.get("name"), v.get("position") or 0, v.get("builtin") or 0,
                                                          v.get("description"), v.get("examples"), v.get("merged_into")))
    elif kind == "rule":
        pattern, category, yf, yt = parts[1:5]
        conn.execute("DELETE FROM category_rules WHERE pattern = ? AND category = ? AND year_from IS ? AND year_to IS ?",
                     (pattern, category, yf, yt))
        if v is not None:
            conn.execute("INSERT INTO category_rules (pattern, category, year_from, year_to, source, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                         (pattern, category, yf, yt, v.get("source") or "user", now))
    elif kind == "photo":
        iid = keys.image_id(parts[1], parts[2])
        if iid is None:
            return False
        if v is None:
            conn.execute("UPDATE images SET rating = NULL, favorite = 0, user_tags = NULL, note = NULL WHERE id = ?", (iid,))
        else:
            conn.execute("UPDATE images SET rating = ?, favorite = ?, user_tags = ?, note = ?, keywords = ? WHERE id = ?",
                         (v.get("rating"), v.get("favorite") or 0, v.get("user_tags"), v.get("note"), v.get("keywords"), iid))
        db.refresh_search_text(conn, iid)
    elif kind == "label":
        label = v.get("label") if v else None
        if parts[1] == "file":
            fid = keys.file_id(parts[2], parts[3])
            if fid is None:
                return False
            conn.execute("UPDATE files SET label = ? WHERE id = ?", (label, fid))
            conn.execute("UPDATE images SET label = ? WHERE id = (SELECT image_id FROM files WHERE id = ?)", (label, fid))
        else:
            did = keys.folder_id(parts[2], parts[3])
            if did is None:
                return False
            conn.execute("UPDATE folders SET label = ? WHERE id = ?", (label, did))
    elif kind == "album":
        name = parts[1]
        if v is None:
            conn.execute("DELETE FROM albums WHERE name = ?", (name,))
        else:
            cover = keys.image_id(*v["cover"]) if v.get("cover") else None
            row = conn.execute("SELECT id FROM albums WHERE name = ?", (name,)).fetchone()
            if row:
                conn.execute("UPDATE albums SET description = ?, favorite = ?, position = ?, cover_id = ?, updated_at = ? WHERE id = ?",
                             (v.get("description"), v.get("favorite") or 0, v.get("position"), cover, now, row[0]))
            else:
                conn.execute("INSERT INTO albums (name, description, favorite, position, cover_id, created_at, updated_at) "
                             "VALUES (?, ?, ?, ?, ?, ?, ?)", (name, v.get("description"), v.get("favorite") or 0, v.get("position"), cover, now, now))
    elif kind == "albumitem":
        album = conn.execute("SELECT id FROM albums WHERE name = ?", (parts[1],)).fetchone()
        iid = keys.image_id(parts[2], parts[3])
        if album is None or iid is None:
            return v is None
        if v is None:
            conn.execute("DELETE FROM album_items WHERE album_id = ? AND image_id = ?", (album[0], iid))
        else:
            conn.execute("INSERT OR IGNORE INTO album_items (album_id, image_id, added_at) VALUES (?, ?, ?)", (album[0], iid, v.get("added_at") or now))
    elif kind == "smart":
        if v is None:
            conn.execute("DELETE FROM smart_folders WHERE name = ?", (parts[1],))
        else:
            query = _untranslate_query(conn, keys, v["query"])
            if query is None:
                return False
            row = conn.execute("SELECT id FROM smart_folders WHERE name = ?", (parts[1],)).fetchone()
            if row:
                conn.execute("UPDATE smart_folders SET query = ?, position = ? WHERE id = ?", (query, v.get("position"), row[0]))
            else:
                conn.execute("INSERT INTO smart_folders (name, query, position, created_at) VALUES (?, ?, ?, ?)", (parts[1], query, v.get("position"), now))
    elif kind == "smartalbum":
        if v is None:
            conn.execute("DELETE FROM smart_albums WHERE name = ?", (parts[1],))
        else:
            row = conn.execute("SELECT id FROM smart_albums WHERE name = ?", (parts[1],)).fetchone()
            if row:
                conn.execute("UPDATE smart_albums SET query = ?, updated_at = ? WHERE id = ?", (v["query"], now, row[0]))
            else:
                conn.execute("INSERT INTO smart_albums (name, query, created_at, updated_at) VALUES (?, ?, ?, ?)", (parts[1], v["query"], now, now))
    elif kind == "link":
        href = _untranslate_href(conn, keys, parts[1:])
        if href is None:
            return False
        if v is None:
            conn.execute("DELETE FROM sidebar_links WHERE href = ?", (href,))
        else:
            ref = v.get("ref")
            if ref and ref.startswith("smart:@"):
                ids = {n: i for i, n in _smart_names(conn).items()}
                ref = f"smart:{ids.get(json.loads(ref[7:]), 0)}"
            conn.execute("INSERT OR REPLACE INTO sidebar_links (href, kind, ref, name, icon, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                         (href, v.get("kind"), ref, v.get("name"), v.get("icon"), v.get("position"), now))
    elif kind == "pref":
        root = keys.by_rid.get(parts[1])
        if root is None:
            return False
        if v is None:
            conn.execute("DELETE FROM folder_prefs WHERE root_id = ? AND path = ?", (root, parts[2]))
        else:
            conn.execute("INSERT OR REPLACE INTO folder_prefs (root_id, path, favorite, position) VALUES (?, ?, ?, ?)",
                         (root, parts[2], v.get("favorite") or 0, v.get("position")))
    elif kind == "cover":
        root = keys.by_rid.get(parts[1])
        if root is None:
            return False
        if v is None:
            conn.execute("DELETE FROM folder_covers WHERE root_id = ? AND path = ?", (root, parts[2]))
        else:
            iid = keys.image_id(*v["image"]) if v.get("image") else None
            if iid is None:
                return False
            conn.execute("INSERT OR REPLACE INTO folder_covers (root_id, path, image_id) VALUES (?, ?, ?)", (root, parts[2], iid))
    elif kind == "mark":
        mk, rid, path = parts[1], parts[2], parts[3]
        root = keys.by_rid.get(rid)
        if root is None:
            return False
        if v is None:
            conn.execute("DELETE FROM delete_marks WHERE kind = ? AND root_id = ? AND path = ?", (mk, root, path))
        else:
            item = keys.file_id(rid, path) if mk == "file" else keys.folder_id(rid, path)
            if item is None:
                return False
            conn.execute("INSERT OR REPLACE INTO delete_marks (kind, item_id, root_id, path, size, sig, marked_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                         (mk, item, root, path, v.get("size") or 0, v.get("sig") or "", v.get("marked_at") or now))
    elif kind == "health":
        if v is None:
            conn.execute("UPDATE drive_health SET decision = NULL, decided_level = NULL, decided_at = NULL WHERE key = ?", (parts[1],))
        else:
            row = conn.execute("SELECT 1 FROM drive_health WHERE key = ?", (parts[1],)).fetchone()
            if row is None:
                name = conn.execute("SELECT name FROM drives WHERE key = ?", (parts[1],)).fetchone()
                conn.execute("INSERT INTO drive_health (key, name, status) VALUES (?, ?, 'unknown')", (parts[1], name[0] if name else ""))
            conn.execute("UPDATE drive_health SET decision = ?, decided_level = ?, decided_at = ? WHERE key = ?",
                         (v.get("decision"), v.get("decided_level"), v.get("decided_at"), parts[1]))
    elif kind == "kv":
        if v is None:
            conn.execute("DELETE FROM settings_kv WHERE key = ?", (parts[1],))
        else:
            conn.execute("INSERT OR REPLACE INTO settings_kv (key, value) VALUES (?, ?)", (parts[1], v.get("value")))
    return True


# ---- 同步檔的內容（一般的 SQLite，打包前加密） ---------------------------------------------------------

FOLDER_COLS = ("name", "status", "mtime", "scan_gen", "files", "bytes", "total_files", "total_bytes", "subfolders", "first_seen",
               "last_seen", "label", "main_kind", "shape_sig", "content_sig")
FILE_COLS = ("name", "ext", "kind", "size", "mtime", "ctime", "status", "first_seen", "last_seen", "label", "content_hash",
             "hashed_at", "quick_sig")
IMAGE_SKIP = ("id", "root_id", "stack_id", "stack_top", "thumb_ok", "faces_at", "faces_model")  # 縮圖另外送；人臉不同步
IMAGE_USER = PHOTO_USER + ("label",)

PART_SCHEMA = f"""
CREATE TABLE folders (path TEXT PRIMARY KEY, {", ".join(FOLDER_COLS)});
CREATE TABLE files (path TEXT PRIMARY KEY, folder TEXT, image TEXT, {", ".join(FILE_COLS)});
CREATE TABLE file_text (path TEXT PRIMARY KEY, source, status, body, chars, size, mtime, extracted_at, error);
CREATE TABLE file_vectors (path TEXT PRIMARY KEY, model, size, mtime, has_text, vec);
CREATE TABLE file_summaries (path TEXT PRIMARY KEY, sig, summary, model, created_at);
CREATE TABLE doc_understanding (path TEXT PRIMARY KEY, sig, pass, model, summary, doc_type, data, seconds, created_at);
CREATE TABLE category_ai (path TEXT PRIMARY KEY, category, confidence, reason, sig, model, created_at, stale);
CREATE TABLE image_vectors (rel_path TEXT, fingerprint TEXT, kind TEXT, model, vec, PRIMARY KEY (rel_path, kind));
"""

MANIFEST_SCHEMA = """
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE drives (key TEXT PRIMARY KEY, uuid, name, fs_type, capacity, read_only, host_id, host_name);
CREATE TABLE roots (rid TEXT PRIMARY KEY, name, path, drive_key, drive_rel, created_at, last_scan, scan_gen, scan_state,
                    version, part, files INTEGER, bytes INTEGER);
CREATE TABLE user (key TEXT PRIMARY KEY, value TEXT, changed_at TEXT, deleted INTEGER, origin TEXT);
CREATE TABLE learned (token TEXT PRIMARY KEY, category, hits, created_at);
CREATE TABLE packs (name TEXT PRIMARY KEY, items INTEGER);
"""

PACK_SCHEMA = """
CREATE TABLE thumbs (fingerprint TEXT PRIMARY KEY, data BLOB);
CREATE TABLE covers (rid TEXT, path TEXT, sig TEXT, made_at TEXT, data BLOB, PRIMARY KEY (rid, path));
"""


def _new_db(path: Path, schema: str) -> sqlite3.Connection:
    if path.exists():
        path.unlink()
    c = sqlite3.connect(path)
    c.executescript(schema)
    return c


def root_version(conn: sqlite3.Connection, root_id: int) -> str:
    """這顆硬碟在目錄裡的「版本」：掃描或 AI 的結果有變才不一樣（沒變就不用重新打包上傳）。"""
    q = lambda sql: list(conn.execute(sql, (root_id,)).fetchone())  # noqa: E731
    parts = [
        q("SELECT last_scan, scan_gen, scan_state FROM roots WHERE id = ?"),
        q("SELECT COUNT(*), SUM(status = 'ok'), MAX(last_seen), TOTAL(size) FROM files WHERE root_id = ?"),
        q("SELECT COUNT(*), SUM(status = 'ok'), MAX(last_seen) FROM folders WHERE root_id = ?"),
        q("SELECT COUNT(*), MAX(t.extracted_at) FROM file_text t JOIN files f ON f.id = t.file_id WHERE f.root_id = ?"),
        q("SELECT COUNT(*), MAX(u.created_at) FROM doc_understanding u JOIN files f ON f.id = u.file_id WHERE f.root_id = ?"),
        q("SELECT COUNT(*) FROM file_vectors v JOIN files f ON f.id = v.file_id WHERE f.root_id = ?"),
        q("SELECT COUNT(*), MAX(analyzed_at), MAX(last_seen) FROM images WHERE root_id = ?"),
        q("SELECT COUNT(*), MAX(c.created_at) FROM category_ai c JOIN folders d ON d.id = c.folder_id WHERE d.root_id = ?"),
        q("SELECT COUNT(*) FROM image_vectors v JOIN images i ON i.id = v.image_id WHERE i.root_id = ?"),
    ]
    if _table_exists(conn, "file_summaries"):
        parts.append(q("SELECT COUNT(*), MAX(s.created_at) FROM file_summaries s JOIN files f ON f.id = s.file_id WHERE f.root_id = ?"))
    return hashlib.sha1(json.dumps(parts, default=str).encode()).hexdigest()[:16]


def build_part(conn: sqlite3.Connection, root_id: int, out: Path, stop=None) -> None:
    """一顆硬碟（一個資料夾來源）的目錄與 AI 結果。"""
    p = _new_db(out, PART_SCHEMA)
    img_cols = [c for c in _cols(conn, "images") if c not in IMAGE_SKIP]
    p.execute(f"CREATE TABLE images (rel_path TEXT PRIMARY KEY, {', '.join(c for c in img_cols if c != 'rel_path')})")
    p.executemany(f"INSERT INTO folders (path, {', '.join(FOLDER_COLS)}) VALUES ({', '.join('?' * (len(FOLDER_COLS) + 1))})",
                  conn.execute(f"SELECT path, {', '.join(FOLDER_COLS)} FROM folders WHERE root_id = ?", (root_id,)))
    p.executemany(f"INSERT INTO images ({', '.join(img_cols)}) VALUES ({', '.join('?' * len(img_cols))})",
                  conn.execute(f"SELECT {', '.join(img_cols)} FROM images WHERE root_id = ?", (root_id,)))
    fcols = ", ".join(f"f.{c}" for c in FILE_COLS)
    join = "FROM files f JOIN folders d ON d.id = f.folder_id"
    path = "CASE WHEN d.path = '' THEN f.name ELSE d.path || '/' || f.name END"
    p.executemany(f"INSERT INTO files (path, folder, image, {', '.join(FILE_COLS)}) VALUES ({', '.join('?' * (len(FILE_COLS) + 3))})",
                  conn.execute(f"SELECT {path}, d.path, (SELECT rel_path FROM images WHERE id = f.image_id), {fcols} {join} "
                               "WHERE f.root_id = ?", (root_id,)))
    if stop is not None and stop.is_set():
        p.close()
        return
    derived = [
        ("file_text", "t.source, t.status, t.body, t.chars, t.size, t.mtime, t.extracted_at, t.error", "file_text t", "t.file_id"),
        ("file_vectors", "t.model, t.size, t.mtime, t.has_text, t.vec", "file_vectors t", "t.file_id"),
        ("doc_understanding", "t.sig, t.pass, t.model, t.summary, t.doc_type, t.data, t.seconds, t.created_at", "doc_understanding t", "t.file_id"),
    ]
    if _table_exists(conn, "file_summaries"):
        derived.append(("file_summaries", "t.sig, t.summary, t.model, t.created_at", "file_summaries t", "t.file_id"))
    for table, cols, src, fk in derived:
        n = cols.count(",") + 2
        p.executemany(f"INSERT INTO {table} VALUES ({', '.join('?' * n)})",
                      conn.execute(f"SELECT {path}, {cols} FROM {src} JOIN files f ON f.id = {fk} JOIN folders d ON d.id = f.folder_id "
                                   "WHERE f.root_id = ?", (root_id,)))
    p.executemany("INSERT INTO category_ai VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                  conn.execute("SELECT d.path, c.category, c.confidence, c.reason, c.sig, c.model, c.created_at, c.stale "
                               "FROM category_ai c JOIN folders d ON d.id = c.folder_id WHERE d.root_id = ?", (root_id,)))
    p.executemany("INSERT INTO image_vectors VALUES (?, ?, ?, ?, ?)",
                  conn.execute("SELECT i.rel_path, i.fingerprint, v.kind, v.model, v.vec FROM image_vectors v JOIN images i ON i.id = v.image_id "
                               "WHERE i.root_id = ?", (root_id,)))
    p.commit()
    p.close()


def _part_name(rid: str, version: str) -> str:
    return f"root-{hashlib.sha1(rid.encode('utf-8')).hexdigest()[:12]}-{version[:10]}{EXT}"


def build_manifest(conn: sqlite3.Connection, me: dict, out: Path, parts: dict[str, tuple[str, str]], packs: list[tuple[str, int]],
                   keys: Keys) -> None:
    """總表：這台是誰、有哪些硬碟、每顆在哪一個檔案、本人的資料（含刪除的記號）。parts：{rid: (版本, 檔名)}"""
    from . import __version__

    m = _new_db(out, MANIFEST_SCHEMA)
    seen = {r[0]: r[1] for r in conn.execute("SELECT id, generated_at FROM sync_peers")}
    meta = {"format": FORMAT, "machine_id": me["id"], "machine_name": me["name"], "generated_at": _now(),
            "app_version": __version__, "imported_from": json.dumps(seen)}
    m.executemany("INSERT INTO meta VALUES (?, ?)", [(k, str(v)) for k, v in meta.items()])
    m.executemany("INSERT INTO drives VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                  conn.execute("SELECT key, uuid, name, fs_type, capacity, read_only, host_id, host_name FROM drives"))
    for r in conn.execute("SELECT r.*, d.key AS dkey FROM roots r LEFT JOIN drives d ON d.id = r.drive_id"):
        rid = keys.by_id[r["id"]]
        if rid not in parts:
            continue
        version, name = parts[rid]
        tot = conn.execute("SELECT total_files, total_bytes FROM folders WHERE root_id = ? AND path = ''", (r["id"],)).fetchone()
        m.execute("INSERT OR REPLACE INTO roots VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                  (rid, r["name"], r["path"], r["dkey"], r["drive_rel"], r["created_at"], r["last_scan"], r["scan_gen"],
                   r["scan_state"], version, name, tot[0] if tot else 0, tot[1] if tot else 0))
    state = user_state(conn, keys)
    rows = []
    # 還在等本人選的項目先不送出去：選之前兩台都保留自己的，選好了才帶過去
    pending = {r[0] for r in conn.execute("SELECT key FROM sync_conflicts")}
    for r in conn.execute("SELECT key, changed_at, deleted, origin FROM sync_items"):
        if r[0] in pending:
            continue
        rows.append((r[0], None if r[2] else state.get(r[0]), r[1], r[2], r[3]))
    m.executemany("INSERT INTO user VALUES (?, ?, ?, ?, ?)", rows)
    m.executemany("INSERT INTO learned VALUES (?, ?, ?, ?)", conn.execute("SELECT token, category, hits, created_at FROM category_learned"))
    m.executemany("INSERT INTO packs VALUES (?, ?)", packs)
    m.commit()
    m.close()


# ---- 合併一顆硬碟 -------------------------------------------------------------------------------

@dataclass
class MergeResult:
    peer: str = ""
    new_roots: list[str] = field(default_factory=list)
    updated_roots: list[str] = field(default_factory=list)
    kept_roots: list[str] = field(default_factory=list)
    ai_added: int = 0
    user_applied: int = 0
    conflicts: int = 0
    waiting: int = 0
    thumbs: int = 0
    skipped: list[str] = field(default_factory=list)


def _ensure_drive(conn, d: dict | None, now: str) -> int | None:
    if not d:
        return None
    row = conn.execute("SELECT id FROM drives WHERE key = ?", (d["key"],)).fetchone()
    if row:
        if d.get("host_id"):
            conn.execute("UPDATE drives SET host_id = COALESCE(host_id, ?), host_name = COALESCE(host_name, ?) WHERE id = ?",
                         (d["host_id"], d.get("host_name"), row[0]))
        return row[0]
    conn.execute("INSERT INTO drives (key, uuid, name, fs_type, capacity, read_only, mount_path, first_seen, last_seen, host_id, host_name) "
                 "VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)",
                 (d["key"], d.get("uuid"), d.get("name") or "", d.get("fs_type"), d.get("capacity"), d.get("read_only") or 0, now, now,
                  d.get("host_id"), d.get("host_name")))
    return conn.execute("SELECT id FROM drives WHERE key = ?", (d["key"],)).fetchone()[0]


def _create_root(conn, r: dict, drive_id: int | None, peer_name: str, now: str) -> int:
    name = r["name"]
    if conn.execute("SELECT 1 FROM roots WHERE name = ?", (name,)).fetchone():
        name = f"{r['name']}（{peer_name}）"
        n = 2
        while conn.execute("SELECT 1 FROM roots WHERE name = ?", (name,)).fetchone():
            name = f"{r['name']}（{peer_name} {n}）"
            n += 1
    cur = conn.execute("INSERT INTO roots (name, path, created_at, last_scan, drive_id, drive_rel, scan_gen, scan_state) "
                       "VALUES (?, ?, ?, NULL, ?, ?, ?, 'done')", (name, r["path"], r.get("created_at") or now, drive_id,
                                                                  r.get("drive_rel"), r.get("scan_gen") or 0))
    return cur.lastrowid


def _mirror(conn: sqlite3.Connection, home: Path, root_id: int, p: sqlite3.Connection) -> None:
    """另一台比較晚掃描這顆硬碟：資料夾、照片、檔案照它的（本人的標籤、評分不在這裡動，由本人資料那一段處理）。"""
    # 資料夾：上層先建
    local = {r["path"]: dict(r) for r in conn.execute(f"SELECT id, path, parent_id, {', '.join(FOLDER_COLS)} FROM folders WHERE root_id = ?", (root_id,))}
    remote = sorted(p.execute(f"SELECT path, {', '.join(FOLDER_COLS)} FROM folders").fetchall(), key=lambda r: (r[0].count("/") + (1 if r[0] else 0), r[0]))
    cols = [c for c in FOLDER_COLS if c != "label"]
    seen = set()
    for r in remote:
        path = r["path"]
        seen.add(path)
        parent = None if path == "" else local.get(_split(path)[0], {}).get("id")
        if path in local:
            cur = local[path]
            if any(cur[c] != r[c] for c in cols) or cur["parent_id"] != parent:
                conn.execute(f"UPDATE folders SET parent_id = ?, {', '.join(f'{c} = ?' for c in cols)} WHERE id = ?",
                             (parent, *(r[c] for c in cols), cur["id"]))
        else:
            cur = conn.execute(f"INSERT INTO folders (root_id, parent_id, path, {', '.join(FOLDER_COLS)}) VALUES (?, ?, ?, "
                               f"{', '.join('?' * len(FOLDER_COLS))})", (root_id, parent, path, *(r[c] for c in FOLDER_COLS)))
            local[path] = {"id": cur.lastrowid}
    gone = [v["id"] for k, v in local.items() if k not in seen and v.get("status") == "ok"]
    for i in range(0, len(gone), 500):
        chunk = gone[i:i + 500]
        conn.execute(f"UPDATE folders SET status = 'missing' WHERE id IN ({','.join('?' * len(chunk))})", chunk)
    folder_ids = {k: v["id"] for k, v in local.items()}

    # 照片：同一張（指紋一樣）而這台的 AI 分析比較新時，保留這台的分析
    from .scanner import RESET_FIELDS

    img_cols = [c for c in _cols(conn, "images") if c not in IMAGE_SKIP]
    rcols = set(_cols(p, "images"))
    img_cols = [c for c in img_cols if c in rcols]
    local_img = {r["rel_path"]: dict(r) for r in conn.execute(f"SELECT id, {', '.join(img_cols)} FROM images WHERE root_id = ?", (root_id,))}
    seen = set()
    changed: list[int] = []
    for r in p.execute(f"SELECT {', '.join(img_cols)} FROM images"):
        rel = r["rel_path"]
        seen.add(rel)
        cur = local_img.get(rel)
        if cur is None:
            c = conn.execute(f"INSERT INTO images (root_id, {', '.join(img_cols)}) VALUES (?, {', '.join('?' * len(img_cols))})",
                             (root_id, *(r[c] for c in img_cols)))
            local_img[rel] = {"id": c.lastrowid}
            changed.append(c.lastrowid)
            continue
        keep_ai = cur["fingerprint"] == r["fingerprint"] and cur.get("analyzed_at") and (not r["analyzed_at"] or cur["analyzed_at"] >= r["analyzed_at"])
        upd = [c for c in img_cols if c not in IMAGE_USER and c != "rel_path" and not (keep_ai and c in RESET_FIELDS) and cur[c] != r[c]]
        if upd:
            conn.execute(f"UPDATE images SET {', '.join(f'{c} = ?' for c in upd)} WHERE id = ?", (*(r[c] for c in upd), cur["id"]))
            changed.append(cur["id"])
    gone = [v["id"] for k, v in local_img.items() if k not in seen and v.get("status") == "ok"]
    for i in range(0, len(gone), 500):
        chunk = gone[i:i + 500]
        conn.execute(f"UPDATE images SET status = 'missing' WHERE id IN ({','.join('?' * len(chunk))})", chunk)
    from .media import thumb_path

    for iid in changed:
        db.refresh_search_text(conn, iid)
        fp = conn.execute("SELECT fingerprint FROM images WHERE id = ?", (iid,)).fetchone()[0]
        conn.execute("UPDATE images SET thumb_ok = ? WHERE id = ?", (1 if fp and thumb_path(home / "thumbs", fp).exists() else 0, iid))
    image_ids = {k: v["id"] for k, v in local_img.items()}

    # 檔案
    local_f = {}
    for r in conn.execute(f"SELECT f.id, d.path AS folder, f.image_id, {', '.join('f.' + c for c in FILE_COLS)} FROM files f "
                          "JOIN folders d ON d.id = f.folder_id WHERE f.root_id = ?", (root_id,)):
        local_f[_join(r["folder"], r["name"])] = dict(r)
    cols = [c for c in FILE_COLS if c != "label"]
    seen = set()
    for r in p.execute(f"SELECT path, folder, image, {', '.join(FILE_COLS)} FROM files"):
        seen.add(r["path"])
        folder_id = folder_ids.get(r["folder"])
        if folder_id is None:
            continue
        image_id = image_ids.get(r["image"]) if r["image"] else None
        cur = local_f.get(r["path"])
        if cur is None:
            conn.execute(f"INSERT INTO files (root_id, folder_id, image_id, {', '.join(FILE_COLS)}) VALUES (?, ?, ?, "
                         f"{', '.join('?' * len(FILE_COLS))})", (root_id, folder_id, image_id, *(r[c] for c in FILE_COLS)))
        elif any(cur[c] != r[c] for c in cols) or cur["image_id"] != image_id:
            conn.execute(f"UPDATE files SET image_id = ?, {', '.join(f'{c} = ?' for c in cols)} WHERE id = ?",
                         (image_id, *(r[c] for c in cols), cur["id"]))
    gone = [v["id"] for k, v in local_f.items() if k not in seen and v["status"] == "ok"]
    for i in range(0, len(gone), 500):
        chunk = gone[i:i + 500]
        conn.execute(f"UPDATE files SET status = 'missing' WHERE id IN ({','.join('?' * len(chunk))})", chunk)


def _local_files(conn, root_id: int) -> dict[str, tuple]:
    """{路徑: (編號, 大小, 修改時間, 簽章)}；簽章和 AI 結果用的 size || '|' || mtime 同一種寫法。"""
    return {_join(r[1], r[2]): (r[0], r[3], r[4], r[5]) for r in conn.execute(
        "SELECT f.id, d.path, f.name, f.size, f.mtime, f.size || '|' || f.mtime FROM files f JOIN folders d ON d.id = f.folder_id "
        "WHERE f.root_id = ?", (root_id,))}


def _derived(conn: sqlite3.Connection, root_id: int, p: sqlite3.Connection, mirrored: bool) -> int:
    """AI 的結果跟著檔案走：對方的結果是同一個版本的檔案（大小、修改時間一樣），而這台沒有或比較舊，就帶過來。"""
    files = _local_files(conn, root_id)
    added = 0
    # 文件文字（連同搜尋索引）
    for r in p.execute("SELECT * FROM file_text"):
        f = files.get(r["path"])
        if not f or (r["size"], r["mtime"]) != (f[1], f[2]):
            continue
        cur = conn.execute("SELECT status, size, mtime, body FROM file_text WHERE file_id = ?", (f[0],)).fetchone()
        if cur and (cur["size"], cur["mtime"]) == (f[1], f[2]) and not (cur["status"] != "ok" and r["status"] == "ok"):
            continue
        if cur and cur["body"]:
            conn.execute("INSERT INTO file_fts(file_fts, rowid, tokens) VALUES ('delete', ?, ?)",
                         (f[0], db.fts_tokens(zlib.decompress(cur["body"]).decode("utf-8"))))
        conn.execute("INSERT OR REPLACE INTO file_text (file_id, source, status, body, chars, size, mtime, extracted_at, error) "
                     "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (f[0], r["source"], r["status"], r["body"], r["chars"], r["size"], r["mtime"],
                                                          r["extracted_at"], r["error"]))
        if r["body"]:
            conn.execute("INSERT INTO file_fts(rowid, tokens) VALUES (?, ?)", (f[0], db.fts_tokens(zlib.decompress(r["body"]).decode("utf-8"))))
        added += 1
    # AI 讀懂的摘要（連同搜尋索引）
    from . import understand

    for r in p.execute("SELECT * FROM doc_understanding"):
        f = files.get(r["path"])
        if not f or r["sig"] != f[3]:
            continue
        cur = conn.execute("SELECT sig, pass, created_at FROM doc_understanding WHERE file_id = ?", (f[0],)).fetchone()
        if cur and cur["sig"] == r["sig"] and (cur["pass"], cur["created_at"]) >= (r["pass"], r["created_at"]):
            continue
        old = understand.index_text(conn, f[0]) if (cur or conn.execute("SELECT 1 FROM doc_user WHERE file_id = ?", (f[0],)).fetchone()) else None
        conn.execute("INSERT OR REPLACE INTO doc_understanding (file_id, sig, pass, model, summary, doc_type, data, seconds, created_at) "
                     "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (f[0], r["sig"], r["pass"], r["model"], r["summary"], r["doc_type"], r["data"],
                                                          r["seconds"], r["created_at"]))
        understand._reindex(conn, f[0], old)
        added += 1
    # 語意向量、舊版的 AI 摘要
    for r in p.execute("SELECT * FROM file_vectors"):
        f = files.get(r["path"])
        if not f or (r["size"], r["mtime"]) != (f[1], f[2]):
            continue
        cur = conn.execute("SELECT size, mtime, model FROM file_vectors WHERE file_id = ?", (f[0],)).fetchone()
        if cur and (cur["size"], cur["mtime"]) == (f[1], f[2]) and cur["model"] == r["model"]:
            continue
        conn.execute("INSERT OR REPLACE INTO file_vectors (file_id, model, size, mtime, has_text, vec) VALUES (?, ?, ?, ?, ?, ?)",
                     (f[0], r["model"], r["size"], r["mtime"], r["has_text"], r["vec"]))
        added += 1
    if _table_exists(conn, "file_summaries"):
        for r in p.execute("SELECT * FROM file_summaries"):
            f = files.get(r["path"])
            if not f or r["sig"] != f[3]:
                continue
            cur = conn.execute("SELECT sig FROM file_summaries WHERE file_id = ?", (f[0],)).fetchone()
            if cur and cur[0] == r["sig"]:
                continue
            conn.execute("INSERT OR REPLACE INTO file_summaries (file_id, sig, summary, model, created_at) VALUES (?, ?, ?, ?, ?)",
                         (f[0], r["sig"], r["summary"], r["model"], r["created_at"]))
            added += 1
    # 資料夾的 AI 分類建議
    folders = {r[1]: r[0] for r in conn.execute("SELECT id, path FROM folders WHERE root_id = ?", (root_id,))}
    for r in p.execute("SELECT * FROM category_ai"):
        did = folders.get(r["path"])
        if did is None:
            continue
        cur = conn.execute("SELECT created_at FROM category_ai WHERE folder_id = ?", (did,)).fetchone()
        if cur and cur[0] >= r["created_at"]:
            continue
        conn.execute("INSERT OR REPLACE INTO category_ai (folder_id, category, confidence, reason, sig, model, created_at, stale) "
                     "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (did, r["category"], r["confidence"], r["reason"], r["sig"], r["model"],
                                                       r["created_at"], r["stale"]))
        added += 1
    # 照片：這台還沒分析、對方分析過同一張（指紋一樣）
    images = {r[1]: (r[0], r[2], r[3]) for r in conn.execute("SELECT id, rel_path, fingerprint, analyzed_at FROM images WHERE root_id = ?", (root_id,))}
    if not mirrored:
        from .scanner import RESET_FIELDS

        cols = [c for c in RESET_FIELDS if c in set(_cols(p, "images")) and c in set(_cols(conn, "images"))]
        for r in p.execute(f"SELECT rel_path, fingerprint, {', '.join(cols)} FROM images WHERE analyzed_at IS NOT NULL"):
            cur = images.get(r["rel_path"])
            if not cur or cur[1] != r["fingerprint"] or (cur[2] and cur[2] >= r["analyzed_at"]):
                continue
            conn.execute(f"UPDATE images SET {', '.join(f'{c} = ?' for c in cols)} WHERE id = ?", (*(r[c] for c in cols), cur[0]))
            db.refresh_search_text(conn, cur[0])
            added += 1
    for r in p.execute("SELECT * FROM image_vectors"):
        cur = images.get(r["rel_path"])
        if not cur or cur[1] != r["fingerprint"]:
            continue
        if conn.execute("SELECT 1 FROM image_vectors WHERE image_id = ? AND kind = ? AND model IS ?", (cur[0], r["kind"], r["model"])).fetchone():
            continue
        conn.execute("INSERT OR REPLACE INTO image_vectors (image_id, kind, model, vec) VALUES (?, ?, ?, ?)", (cur[0], r["kind"], r["model"], r["vec"]))
        added += 1
    return added


def merge_root(conn: sqlite3.Connection, home: Path, keys: Keys, r: dict, drive: dict | None, part: Path, peer_name: str, res: MergeResult) -> None:
    """合併一顆硬碟（一個交易）。"""
    now = db.now_iso()
    local_id = keys.by_rid.get(r["rid"])
    local = conn.execute("SELECT * FROM roots WHERE id = ?", (local_id,)).fetchone() if local_id else None
    p = sqlite3.connect(part)
    p.row_factory = sqlite3.Row
    try:
        drive_id = _ensure_drive(conn, drive, now)
        if local is None:
            local_id = _create_root(conn, r, drive_id, peer_name, now)
            keys.by_rid[r["rid"]] = local_id
            keys.by_id[local_id] = r["rid"]
            mirror = True
            res.new_roots.append(r["name"])
        else:
            mirror = bool(r["last_scan"]) and (not local["last_scan"] or r["last_scan"] > local["last_scan"])
            (res.updated_roots if mirror else res.kept_roots).append(local["name"])
        if mirror:
            _mirror(conn, home, local_id, p)
            conn.execute("UPDATE roots SET last_scan = ?, scan_gen = ?, scan_state = 'done' WHERE id = ?",
                         (r["last_scan"], r["scan_gen"] or 0, local_id))
            from .catalog import update_folder_totals

            update_folder_totals(conn, local_id)
        res.ai_added += _derived(conn, local_id, p, mirror)
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    finally:
        p.close()


# ---- 合併本人的資料 ---------------------------------------------------------------------------------

def merge_user(conn: sqlite3.Connection, keys: Keys, m: sqlite3.Connection, me_id: str, peer_id: str, peer_name: str,
               prev_generated: str, res: MergeResult, dry: bool = False) -> None:
    """三方比較：只有對方改過→用對方的；只有這台改過→留這台的；兩邊都改了而且不一樣→列出來讓本人選。"""
    remote = m.execute("SELECT key, value, changed_at, deleted, origin FROM user").fetchall()
    if not dry:
        # 跟著硬碟目錄一起帶過來的（例如新硬碟上的標籤、評分）：記成對方改的，不是這台改的
        res.user_applied += _adopt(conn, keys, peer_id, {r[0]: _h(r[1]) for r in remote if not r[3]})
    state = refresh_items(conn, keys)
    meta = dict(m.execute("SELECT key, value FROM meta").fetchall())
    seen_mine = json.loads(meta.get("imported_from") or "{}").get(me_id, "")
    local = {r[0]: (r[1], r[2], r[3], r[4]) for r in conn.execute("SELECT key, hash, changed_at, deleted, origin FROM sync_items")}
    remote.sort(key=lambda r: ORDER.index(json.loads(r[0])[0]) if json.loads(r[0])[0] in ORDER else len(ORDER))
    now = _now()
    applied: list[str] = []
    for key, value, rat, rdel, rorigin in remote:
        rhash = None if rdel else _h(value)
        lo = local.get(key)
        lhash = None if (lo is None or lo[2]) else lo[0]
        if rhash == lhash:
            if not dry:
                # 兩台已經一樣了（例如另一台選了這台的）：之前列出來等選的，不用再選
                conn.execute("DELETE FROM sync_conflicts WHERE key = ?", (key,))
            continue
        remote_new = (rat or "") > (prev_generated or "") and rorigin != me_id
        local_new = lo is not None and lo[3] != peer_id and (lo[1] or "") > seen_mine
        if lo is None and rdel:
            continue
        if remote_new and not local_new:
            if dry:
                res.user_applied += 1
                continue
            if apply_item(conn, keys, key, None if rdel else value):
                conn.execute("INSERT OR REPLACE INTO sync_items (key, hash, changed_at, deleted, origin) VALUES (?, ?, ?, ?, ?)",
                             (key, rhash, now, 1 if rdel else 0, peer_id))
                conn.execute("DELETE FROM sync_conflicts WHERE key = ?", (key,))
                applied.append(key)
                res.user_applied += 1
            else:
                conn.execute("INSERT OR REPLACE INTO sync_waiting (key, value, deleted, origin, hash) VALUES (?, ?, ?, ?, ?)",
                             (key, value, rdel, peer_id, rhash))
                res.waiting += 1
        elif remote_new and local_new:
            res.conflicts += 1
            if not dry:
                conn.execute("INSERT OR REPLACE INTO sync_conflicts (key, peer_id, peer_name, remote, remote_deleted, remote_at, remote_origin, created_at) "
                             "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (key, peer_id, peer_name, value, rdel, rat, rorigin, now))
    if not dry:
        # 學到的分類線索：合在一起（次數取大的）
        for token, category, hits, created in m.execute("SELECT token, category, hits, created_at FROM learned"):
            cur = conn.execute("SELECT hits FROM category_learned WHERE token = ?", (token,)).fetchone()
            if cur is None:
                conn.execute("INSERT INTO category_learned (token, category, hits, created_at) VALUES (?, ?, ?, ?)", (token, category, hits, created))
            elif hits > cur[0]:
                conn.execute("UPDATE category_learned SET category = ?, hits = ? WHERE token = ?", (category, hits, token))
        applied += retry_waiting(conn, keys, res)
        settle(conn, keys, applied)


def settle(conn: sqlite3.Connection, keys: Keys, applied: list[str]) -> None:
    """套用另一台的修正後，記下這台實際存成的內容摘要（兩台寫法略有不同時，不會被誤當成「這台又改了」而傳來傳去）。"""
    if not applied:
        return
    state = user_state(conn, keys)
    conn.executemany("UPDATE sync_items SET hash = ?, deleted = ? WHERE key = ?",
                     [(_h(state.get(k)), 0 if k in state else 1, k) for k in applied])


def _adopt(conn: sqlite3.Connection, keys: Keys, peer_id: str, remote: dict[str, str | None]) -> int:
    """這台的本人資料裡，剛才隨著硬碟目錄一起帶過來、內容和對方一樣的項目，記成「從對方來的」。"""
    state = user_state(conn, keys)
    old = {r[0]: (r[1], r[2]) for r in conn.execute("SELECT key, hash, deleted FROM sync_items")}
    now = _now()
    rows = []
    for key, value in state.items():
        h = _h(value)
        o = old.get(key)
        if (o is None or o[1] or o[0] != h) and remote.get(key) == h:
            rows.append((key, h, now, 0, peer_id))
    conn.executemany("INSERT OR REPLACE INTO sync_items (key, hash, changed_at, deleted, origin) VALUES (?, ?, ?, ?, ?)", rows)
    return len(rows)


def retry_waiting(conn: sqlite3.Connection, keys: Keys, res: MergeResult | None = None) -> list[str]:
    """之前找不到對應檔案的修正，再試一次（那顆硬碟現在合併進來了）。回傳這次套用的項目。"""
    now = _now()
    done = []
    for key, value, deleted, origin, h in conn.execute("SELECT key, value, deleted, origin, hash FROM sync_waiting").fetchall():
        if apply_item(conn, keys, key, None if deleted else value):
            conn.execute("INSERT OR REPLACE INTO sync_items (key, hash, changed_at, deleted, origin) VALUES (?, ?, ?, ?, ?)",
                         (key, h, now, deleted, origin))
            conn.execute("DELETE FROM sync_waiting WHERE key = ?", (key,))
            done.append(key)
            if res is not None:
                res.user_applied += 1
                res.waiting = max(0, res.waiting - 1)
    return done


def conflicts(conn: sqlite3.Connection) -> list[dict]:
    """等本人選的項目：這台現在的內容、另一台的內容。"""
    if not conn.execute("SELECT 1 FROM sync_conflicts LIMIT 1").fetchone():
        return []
    state = user_state(conn)
    out = []
    for r in conn.execute("SELECT * FROM sync_conflicts ORDER BY created_at, key"):
        parts = json.loads(r["key"])
        local = state.get(r["key"])
        out.append({"key": r["key"], "kind": parts[0], "target": _target(parts), "peer": r["peer_name"],
                    "local": json.loads(local) if local else None, "remote": None if r["remote_deleted"] else json.loads(r["remote"] or "null"),
                    "remote_at": r["remote_at"]})
    return out


def _target(parts: list) -> str:
    """給本人看的「是哪一項」：檔名、資料夾路徑、分類名稱…"""
    kind = parts[0]
    if kind in ("doc", "photo"):
        return parts[2]
    if kind in ("cat", "label"):
        return parts[3] or "/"
    if kind in ("pref", "cover"):
        return parts[2] or "/"
    if kind == "mark":
        return parts[3]
    if kind == "rule":
        return f"{parts[1]} → {parts[2]}"
    if kind == "albumitem":
        return f"{parts[1]}：{parts[3]}"
    if kind == "link":
        return parts[-1]
    return str(parts[1])


def resolve(conn: sqlite3.Connection, choices: dict[str, str]) -> int:
    """本人選好了：local＝留這台的、remote＝用另一台的。選好的會再同步回去（另一台也變成一樣）。"""
    keys = Keys(conn)
    now = _now()
    done = 0
    for key, pick in choices.items():
        r = conn.execute("SELECT remote, remote_deleted FROM sync_conflicts WHERE key = ?", (key,)).fetchone()
        if r is None or pick not in ("local", "remote"):
            continue
        if pick == "remote" and not apply_item(conn, keys, key, None if r["remote_deleted"] else r["remote"]):
            continue
        conn.execute("DELETE FROM sync_conflicts WHERE key = ?", (key,))
        done += 1
    state = refresh_items(conn, keys)
    for key in choices:
        # 不論選哪一邊，都當成「這台剛改的」，下次同步時另一台會跟著變
        conn.execute("UPDATE sync_items SET changed_at = ?, origin = '' WHERE key = ?", (now, key))
        if key not in state:
            conn.execute("INSERT OR IGNORE INTO sync_items (key, hash, changed_at, deleted, origin) VALUES (?, NULL, ?, 1, '')", (key, now))
    conn.commit()
    return done


# ---- 縮圖包：照片縮圖（依指紋，兩台通用）與文件封面 ---------------------------------------------------

def _cover_name(rid: str, path: str, sig: str) -> str:
    return "c:" + hashlib.sha1(f"{rid}\x1f{path}\x1f{sig}".encode("utf-8")).hexdigest()


def build_packs(conn: sqlite3.Connection, home: Path, outdir: Path, keys: Keys, everything: bool = False, stop=None,
                limit: int = PACKS_PER_RUN) -> list[tuple[str, int, Path, list[str]]]:
    """把還沒送出去的縮圖、封面打成幾包。everything＝匯出成一個檔案時，全部都放。
    回傳 [(包名, 張數, 檔案, 裡面的項目)]；放進雲端資料夾成功後再由 mark_sent 記下已送出。"""
    from .covers import cover_path
    from .media import thumb_path

    sent = set() if everything else {r[0] for r in conn.execute("SELECT name FROM sync_sent")}
    out: list[tuple[str, int, Path]] = []
    pack = None
    size = 0
    count = 0
    names: list[str] = []

    def start():
        nonlocal pack, size, count, names
        name = f"thumbs-{secrets.token_hex(6)}"
        path = outdir / (name + ".db")
        pack = (name, path, _new_db(path, PACK_SCHEMA))
        size, count, names = 0, 0, []

    def finish():
        nonlocal pack
        if pack and count:
            pack[2].commit()
            pack[2].close()
            out.append((pack[0], count, pack[1], names))
        elif pack:
            pack[2].close()
            pack[1].unlink(missing_ok=True)
        pack = None

    def add(name: str, src: Path, sql: str, args: tuple) -> bool:
        nonlocal size, count
        try:
            data = src.read_bytes()
        except OSError:
            return True
        if pack is None:
            start()
        pack[2].execute(sql, (*args, data))
        names.append(name)
        size += len(data)
        count += 1
        if size >= PACK_LIMIT:
            finish()
            if len(out) >= limit:
                return False
        return True

    thumbs_dir = home / "thumbs"
    for (fp,) in conn.execute("SELECT DISTINCT fingerprint FROM images WHERE thumb_ok = 1 AND fingerprint IS NOT NULL"):
        if stop is not None and stop.is_set():
            break
        name = "t:" + fp
        if name in sent:
            continue
        if not add(name, thumb_path(thumbs_dir, fp), "INSERT OR IGNORE INTO thumbs (fingerprint, data) VALUES (?, ?)", (fp,)):
            return out
    for r in conn.execute("SELECT c.file_id, c.sig, c.made_at, f.root_id, d.path, f.name FROM file_covers c JOIN files f ON f.id = c.file_id "
                          "JOIN folders d ON d.id = f.folder_id WHERE c.ok = 1"):
        if stop is not None and stop.is_set():
            break
        rid, path = keys.by_id.get(r["root_id"]), _join(r["path"], r["name"])
        name = _cover_name(rid, path, r["sig"])
        if name in sent:
            continue
        if not add(name, cover_path(home, r["file_id"]), "INSERT OR REPLACE INTO covers (rid, path, sig, made_at, data) VALUES (?, ?, ?, ?, ?)",
                   (rid, path, r["sig"], r["made_at"])):
            return out
    finish()
    return out


def mark_sent(conn: sqlite3.Connection, names: list[str]) -> None:
    conn.executemany("INSERT OR IGNORE INTO sync_sent (name) VALUES (?)", [(n,) for n in names])
    conn.commit()


def import_pack(conn: sqlite3.Connection, home: Path, keys: Keys, pack: Path) -> int:
    from .covers import cover_path
    from .media import thumb_path

    p = sqlite3.connect(pack)
    n = 0
    try:
        for fp, data in p.execute("SELECT fingerprint, data FROM thumbs"):
            dst = thumb_path(home / "thumbs", fp)
            if dst.exists():
                continue
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(data)
            conn.execute("UPDATE images SET thumb_ok = 1 WHERE fingerprint = ? AND (thumb_ok IS NULL OR thumb_ok = 0)", (fp,))
            n += 1
        for rid, path, sig, made_at, data in p.execute("SELECT rid, path, sig, made_at, data FROM covers"):
            fid = keys.file_id(rid, path)
            if fid is None:
                continue
            cur = conn.execute("SELECT size || '|' || mtime FROM files WHERE id = ?", (fid,)).fetchone()
            if not cur or cur[0] != sig:
                continue
            have = conn.execute("SELECT sig, ok FROM file_covers WHERE file_id = ?", (fid,)).fetchone()
            if have and have[0] == sig and have[1]:
                continue
            dst = cover_path(home, fid)
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(data)
            conn.execute("INSERT OR REPLACE INTO file_covers (file_id, sig, ok, made_at) VALUES (?, ?, 1, ?)", (fid, sig, made_at))
            n += 1
        conn.commit()
    finally:
        p.close()
    return n


# ---- 來源：雲端資料夾裡另一台的子資料夾（每個檔案各自加密），或匯入的單一檔案（整包加密、解開後是一般檔案） ----

class Source:
    def __init__(self, tmp: Path):
        self.tmp = tmp
        tmp.mkdir(parents=True, exist_ok=True)

    def manifest(self) -> Path:
        raise NotImplementedError

    def part(self, name: str) -> Path:
        raise NotImplementedError

    def pack(self, name: str) -> Path:
        raise NotImplementedError

    def cleanup(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)


class FolderSource(Source):
    def __init__(self, folder: Path, key: bytes, tmp: Path):
        super().__init__(tmp)
        self.folder, self.key = folder, key

    def _open(self, name: str) -> Path:
        src = self.folder / name
        if not src.exists():
            raise Incomplete("另一台 Mac 的同步檔還在傳，稍後再試")
        dst = self.tmp / (name + ".db")
        unseal(src, dst, self.key)
        return dst

    def manifest(self) -> Path:
        return self._open(MANIFEST)

    def part(self, name: str) -> Path:
        return self._open(name)

    def pack(self, name: str) -> Path:
        return self._open(name + EXT)


class BundleSource(Source):
    def __init__(self, folder: Path):
        super().__init__(folder)

    def manifest(self) -> Path:
        return self.tmp / "manifest.db"

    def part(self, name: str) -> Path:
        return self.tmp / (name + ".db")

    def pack(self, name: str) -> Path:
        return self.tmp / (name + ".db")


# ---- 匯入（合併另一台的同步檔） ---------------------------------------------------------------------

def _meta(path: Path) -> tuple[dict, sqlite3.Connection]:
    m = sqlite3.connect(path)
    m.row_factory = sqlite3.Row
    meta = dict(m.execute("SELECT key, value FROM meta").fetchall())
    if int(meta.get("format") or 0) > FORMAT:
        m.close()
        raise SyncError("這份同步檔是比較新版的 Re'memor 做的，請先更新這台的 Re'memor")
    return meta, m


def preview(conn: sqlite3.Connection, base: Path, src: Source) -> dict:
    """匯入前先看：會新增哪幾顆硬碟、更新哪幾顆、帶過來多少修正、有幾項要本人選。不改任何東西。"""
    me = machine(base)
    meta, m = _meta(src.manifest())
    try:
        if meta.get("machine_id") == me["id"]:
            raise SyncError("這是這台 Mac 自己匯出的同步檔")
        keys = Keys(conn)
        roots = []
        for r in m.execute("SELECT * FROM roots"):
            local_id = keys.by_rid.get(r["rid"])
            local = conn.execute("SELECT name, last_scan FROM roots WHERE id = ?", (local_id,)).fetchone() if local_id else None
            state = "new" if local is None else ("update" if r["last_scan"] and (not local["last_scan"] or r["last_scan"] > local["last_scan"]) else "keep")
            roots.append({"name": r["name"], "state": state, "files": r["files"], "bytes": r["bytes"], "last_scan": r["last_scan"]})
        peer = conn.execute("SELECT generated_at FROM sync_peers WHERE id = ?", (meta["machine_id"],)).fetchone()
        res = MergeResult()
        conn.commit()
        conn.execute("SAVEPOINT preview")  # 只是看看：做完就退回，不留下任何變動
        try:
            merge_user(conn, keys, m, me["id"], meta["machine_id"], meta.get("machine_name", ""), peer[0] if peer else "", res, dry=True)
        finally:
            conn.execute("ROLLBACK TO preview")
            conn.execute("RELEASE preview")
        thumbs = sum(r[0] or 0 for r in m.execute("SELECT items FROM packs"))
        return {"machine": meta.get("machine_name"), "generated_at": meta.get("generated_at"), "roots": roots,
                "user": res.user_applied, "conflicts": res.conflicts, "thumbs": thumbs}
    finally:
        m.close()


def import_source(conn: sqlite3.Connection, home: Path, base: Path, src: Source, progress=None, stop=None) -> MergeResult:
    """合併另一台的同步檔：先每顆硬碟，再本人的資料，最後縮圖。每一步做完就存好。"""
    me = machine(base)
    meta, m = _meta(src.manifest())
    res = MergeResult(peer=meta.get("machine_name", ""))
    try:
        peer_id = meta["machine_id"]
        if peer_id == me["id"]:
            raise SyncError("這是這台 Mac 自己匯出的同步檔")
        peer = conn.execute("SELECT * FROM sync_peers WHERE id = ?", (peer_id,)).fetchone()
        parts = json.loads(peer["parts"]) if peer and peer["parts"] else {}
        packs_done = set(json.loads(peer["packs"]) if peer and peer["packs"] else [])
        conn.execute("INSERT OR IGNORE INTO sync_peers (id, name) VALUES (?, ?)", (peer_id, res.peer))
        keys = Keys(conn)
        refresh_items(conn, keys)  # 合併硬碟目錄之前，先記下這台自己的修改（之後才分得出哪些是對方帶來的）
        conn.commit()
        drives = {r["key"]: dict(r) for r in m.execute("SELECT * FROM drives")}
        roots = [dict(r) for r in m.execute("SELECT * FROM roots ORDER BY name")]
        for i, r in enumerate(roots):
            if stop is not None and stop.is_set():
                break
            if parts.get(r["rid"]) == r["version"]:
                continue
            if progress:
                progress(i, len(roots), r["name"])
            merge_root(conn, home, keys, r, drives.get(r["drive_key"]), src.part(r["part"]), res.peer, res)
            parts[r["rid"]] = r["version"]
            conn.execute("UPDATE sync_peers SET parts = ? WHERE id = ?", (json.dumps(parts), peer_id))
            conn.commit()
        if stop is not None and stop.is_set():
            return res
        if progress:
            progress(len(roots), len(roots), "本人的修正")
        merge_user(conn, keys, m, me["id"], peer_id, res.peer, peer["generated_at"] if peer else "", res)
        conn.execute("UPDATE sync_peers SET name = ?, generated_at = ?, imported_at = ?, drives = ? WHERE id = ?",
                     (res.peer, meta.get("generated_at"), db.now_iso(), len(roots), peer_id))
        conn.commit()
        if res.new_roots or res.updated_roots or res.user_applied:
            from .classify import run_rules

            run_rules(conn)
        for (name,) in m.execute("SELECT name FROM packs").fetchall():
            if stop is not None and stop.is_set() or name in packs_done:
                continue
            try:
                res.thumbs += import_pack(conn, home, keys, src.pack(name))
            except Incomplete:
                continue
            packs_done.add(name)
            conn.execute("UPDATE sync_peers SET packs = ? WHERE id = ?", (json.dumps(sorted(packs_done)), peer_id))
            conn.commit()
        log(conn, res.peer, "import", describe(res))
        return res
    finally:
        m.close()


def log(conn: sqlite3.Connection, peer: str, kind: str, summary: str) -> None:
    conn.execute("INSERT INTO sync_log (at, peer, kind, summary) VALUES (?, ?, ?, ?)", (db.now_iso(), peer, kind, summary))
    conn.execute("DELETE FROM sync_log WHERE id NOT IN (SELECT id FROM sync_log ORDER BY id DESC LIMIT 50)")
    conn.commit()


def describe(r: MergeResult) -> str:
    parts = []
    if r.new_roots:
        parts.append(f"新增 {len(r.new_roots)} 個位置（{'、'.join(r.new_roots[:3])}{'…' if len(r.new_roots) > 3 else ''}）")
    if r.updated_roots:
        parts.append(f"更新 {len(r.updated_roots)} 個位置")
    if r.ai_added:
        parts.append(f"帶來 {r.ai_added:,} 筆文字與 AI 結果")
    if r.user_applied:
        parts.append(f"{r.user_applied:,} 項修正")
    if r.thumbs:
        parts.append(f"{r.thumbs:,} 張縮圖")
    if r.conflicts:
        parts.append(f"{r.conflicts} 項兩台都改過，等你選")
    head = f"已合併「{r.peer}」的目錄" if r.peer else "已合併"
    return head + ("：" + "；".join(parts) if parts else "：沒有新的變動")


# ---- 匯出 ----------------------------------------------------------------------------------------

def _require_key(base: Path) -> tuple[bytes, bytes]:
    k = load_key(base)
    if not k:
        raise NeedPassword("要先設定同步密碼")
    return k


def claim_internal(conn: sqlite3.Connection) -> None:
    """舊版掃描過的內建磁碟還沒記下是哪一台 Mac 的：匯出前補記（只看這台現在接著的磁碟）。"""
    from . import volumes

    me = this_machine()
    for d in conn.execute("SELECT id, key, mount_path FROM drives WHERE host_id IS NULL AND mount_path IS NOT NULL").fetchall():
        info = volumes.volume_info(d["mount_path"]) if Path(d["mount_path"]).is_dir() else None
        if info and info.get("internal") and volumes.drive_key(info) == d["key"]:
            conn.execute("UPDATE drives SET host_id = ?, host_name = ? WHERE id = ?", (me["id"], me["name"], d["id"]))
    conn.commit()


def export_folder(conn: sqlite3.Connection, home: Path, base: Path, folder: Path, stop=None, progress=None) -> dict:
    """把這台的同步檔放進雲端資料夾裡自己的子資料夾：只重做有變的那幾顆硬碟，縮圖只送新的。"""
    salt, key = _require_key(base)
    me = machine(base)
    mine = Path(folder) / DIRNAME / me["id"]
    mine.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix="sync-out-", dir=home))
    try:
        claim_internal(conn)
        keys = Keys(conn)
        refresh_items(conn, keys)
        conn.commit()
        parts: dict[str, tuple[str, str]] = {}
        root_ids = [r[0] for r in conn.execute("SELECT id FROM roots ORDER BY name")]
        made = 0
        for i, root_id in enumerate(root_ids):
            if stop is not None and stop.is_set():
                return {"stopped": True}
            rid = keys.by_id[root_id]
            version = root_version(conn, root_id)
            name = _part_name(rid, version)
            parts[rid] = (version, name)
            if (mine / name).exists():
                continue
            if progress:
                progress(i, len(root_ids), "打包目錄")
            plain = tmp / "part.db"
            build_part(conn, root_id, plain, stop)
            seal(plain, mine / name, key, salt)
            made += 1
        packs = [(p.name[:-len(EXT)], 0) for p in sorted(mine.glob("thumbs-*" + EXT))]
        for name, count, plain, names in build_packs(conn, home, tmp, keys, stop=stop):
            seal(plain, mine / (name + EXT), key, salt)
            plain.unlink(missing_ok=True)
            mark_sent(conn, names)
            packs.append((name, count))
        known = {n: c for n, c in packs}
        manifest = tmp / "manifest.db"
        build_manifest(conn, me, manifest, parts, list(known.items()), keys)
        seal(manifest, mine / MANIFEST, key, salt)
        # 已經不用的舊版本（總表換好之後才拿掉）
        wanted = {n for _, n in parts.values()} | {n + EXT for n in known} | {MANIFEST}
        for p in mine.glob("root-*" + EXT):
            if p.name not in wanted:
                p.unlink(missing_ok=True)
        log(conn, me["name"], "export", f"已更新雲端資料夾裡的同步檔（{len(parts)} 個位置，重新打包 {made} 個）")
        return {"roots": len(parts), "rebuilt": made}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def export_file(conn: sqlite3.Connection, home: Path, base: Path, dest_dir: Path, thumbs: bool = True, stop=None, progress=None) -> Path:
    """匯出成一個檔案（AirDrop、隨身碟）：總表、每顆硬碟、縮圖都在裡面，整包加密。"""
    salt, key = _require_key(base)
    me = machine(base)
    tmp = Path(tempfile.mkdtemp(prefix="sync-out-", dir=home))
    try:
        claim_internal(conn)
        keys = Keys(conn)
        refresh_items(conn, keys)
        conn.commit()
        parts = {}
        root_ids = [r[0] for r in conn.execute("SELECT id FROM roots ORDER BY name")]
        for i, root_id in enumerate(root_ids):
            if stop is not None and stop.is_set():
                raise SyncError("已停止匯出")
            if progress:
                progress(i, len(root_ids) + 1, "打包目錄")
            rid = keys.by_id[root_id]
            version = root_version(conn, root_id)
            name = _part_name(rid, version)[:-len(EXT)]
            build_part(conn, root_id, tmp / (name + ".db"), stop)
            parts[rid] = (version, name)
        packs = []
        if thumbs:
            if progress:
                progress(len(root_ids), len(root_ids) + 1, "打包縮圖")
            packs = [(n, c) for n, c, _, _ in build_packs(conn, home, tmp, keys, everything=True, stop=stop, limit=10 ** 6)]
        build_manifest(conn, me, tmp / "manifest.db", parts, packs, keys)
        tar = tmp / "bundle.tar"
        with tarfile.open(tar, "w") as t:
            for p in sorted(tmp.glob("*.db")):
                t.add(p, arcname=p.name)
        stamp = time.strftime("%Y-%m-%d %H%M")
        safe = re.sub(r'[\\/:*?"<>|]', "-", me["name"])
        out = Path(dest_dir) / f"Re'memor 同步 {safe} {stamp}{EXT}"
        seal(tar, out, key, salt)
        log(conn, me["name"], "export", f"已匯出同步檔「{out.name}」")
        return out
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def open_file(home: Path, base: Path, path: Path, password: str | None = None) -> BundleSource:
    """解開匯入的同步檔（放在目錄旁邊的暫存資料夾，匯入完就刪掉）。"""
    header = read_header(Path(path))
    key = key_for(base, header, password)
    tmp = Path(tempfile.mkdtemp(prefix="sync-in-", dir=home))
    try:
        tar = tmp / "bundle.tar"
        unseal(Path(path), tar, key)
        with tarfile.open(tar) as t:
            for member in t.getmembers():
                name = Path(member.name).name
                if not member.isfile() or not name.endswith(".db") or name != member.name:
                    continue
                with t.extractfile(member) as f, open(tmp / name, "wb") as out:
                    shutil.copyfileobj(f, out)
        tar.unlink()
        if not (tmp / "manifest.db").exists():
            raise SyncError("同步檔裡少了總表")
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    if password and not load_key(base):
        save_key(base, base64.b64decode(header["salt"]), key)  # 第一次：記住這一組，之後兩台用同一組
    return BundleSource(tmp)


# ---- 雲端資料夾：看看別台有沒有新的 ---------------------------------------------------------------------

def peers_in(folder: Path, me_id: str) -> list[Path]:
    base = Path(folder) / DIRNAME
    if not base.is_dir():
        return []
    return sorted(p for p in base.iterdir() if p.is_dir() and p.name != me_id and (p / MANIFEST).exists())


def _stamp(p: Path) -> str:
    try:
        st = (p / MANIFEST).stat()
        return f"{st.st_size}:{st.st_mtime_ns}"
    except OSError:
        return ""


def pending_peers(conn: sqlite3.Connection, folder: Path, me_id: str) -> list[Path]:
    """總表有變的另一台（只看檔案大小與時間，不解開）。"""
    seen = {r[0]: r[1] for r in conn.execute("SELECT id, stamp FROM sync_peers")}
    return [p for p in peers_in(folder, me_id) if seen.get(p.name) != _stamp(p)]


def import_folder(conn: sqlite3.Connection, home: Path, base: Path, folder: Path, stop=None, progress=None) -> list[MergeResult]:
    me = machine(base)
    have = load_key(base)
    out = []
    for peer_dir in pending_peers(conn, folder, me["id"]):
        if stop is not None and stop.is_set():
            break
        header = read_header(peer_dir / MANIFEST)
        if not have or kid(have[1]) != header.get("kid"):
            raise NeedPassword("另一台 Mac 的同步密碼和這台不一樣，請到「設定 → 目錄 → 與其他 Mac 同步」重新輸入")
        stamp = _stamp(peer_dir)
        src = FolderSource(peer_dir, have[1], Path(tempfile.mkdtemp(prefix="sync-in-", dir=home)))
        try:
            res = import_source(conn, home, base, src, progress=progress, stop=stop)
        except Incomplete:
            continue  # 雲端還在傳，下次再合併
        finally:
            src.cleanup()
        if not (stop is not None and stop.is_set()):
            conn.execute("UPDATE sync_peers SET stamp = ? WHERE id = ?", (stamp, peer_dir.name))
            conn.commit()
        out.append(res)
    return out


def state_signature(conn: sqlite3.Connection) -> str:
    """目錄有沒有變（要不要重新放一份到雲端資料夾）。"""
    parts = [root_version(conn, r[0]) for r in conn.execute("SELECT id FROM roots ORDER BY id")]
    parts.append(hashlib.sha1(_v(user_state(conn)).encode("utf-8")).hexdigest())
    parts.append(conn.execute("SELECT COUNT(*) FROM images WHERE thumb_ok = 1").fetchone()[0])
    parts.append(conn.execute("SELECT COUNT(*) FROM file_covers WHERE ok = 1").fetchone()[0])
    return hashlib.sha1(json.dumps(parts).encode()).hexdigest()


def status(conn: sqlite3.Connection, base: Path, folder: str) -> dict:
    me = machine(base)
    peers = [{"id": r["id"], "name": r["name"], "generated_at": r["generated_at"], "imported_at": r["imported_at"], "drives": r["drives"]}
             for r in conn.execute("SELECT * FROM sync_peers WHERE generated_at IS NOT NULL ORDER BY imported_at DESC")]
    waiting = []
    if folder and Path(folder).is_dir():
        known = {p["id"] for p in peers}
        waiting = [p.name for p in peers_in(Path(folder), me["id"]) if p.name not in known]
    return {
        "machine": me, "has_key": load_key(base) is not None,
        "peers": peers, "new_peers": len(waiting),
        "conflicts": conn.execute("SELECT COUNT(*) FROM sync_conflicts").fetchone()[0],
        "log": [dict(r) for r in conn.execute("SELECT at, peer, kind, summary FROM sync_log ORDER BY id DESC LIMIT 8")],
    }


# ---- 給介面用：打開的同步檔、雲端資料夾的檢查與建議 ------------------------------------------------------

_OPENED: dict[str, tuple[float, BundleSource]] = {}


def remember(src: BundleSource) -> str:
    """匯入前先看（預覽）用的同步檔，等本人按「合併」時再拿出來用；一小時沒用就收掉。"""
    now = time.monotonic()
    for token, (at, old) in list(_OPENED.items()):
        if now - at > 3600:
            _OPENED.pop(token, None)
            old.cleanup()
    token = secrets.token_urlsafe(12)
    _OPENED[token] = (now, src)
    return token


def take(token: str) -> BundleSource | None:
    hit = _OPENED.pop(token, None)
    return hit[1] if hit else None


def drop(token: str) -> None:
    src = take(token)
    if src is not None:
        src.cleanup()


def provider(path: str | Path) -> str | None:
    """這個資料夾是哪一個雲端服務的（給本人看的名稱）。"""
    p = str(path)
    if "com~apple~CloudDocs" in p or "/iCloud Drive" in p:
        return "iCloud Drive"
    if "GoogleDrive" in p or "Google Drive" in p:
        return "Google 雲端硬碟"
    if "Dropbox" in p:
        return "Dropbox"
    if "OneDrive" in p:
        return "OneDrive"
    return None


def suggestions() -> list[dict]:
    """這台 Mac 上找得到的雲端資料夾（iCloud Drive、Google 雲端硬碟、Dropbox、OneDrive）。"""
    home = Path.home()
    out = []
    icloud = home / "Library" / "Mobile Documents" / "com~apple~CloudDocs"
    if icloud.is_dir():
        out.append({"name": "iCloud Drive", "path": str(icloud)})
    storage = home / "Library" / "CloudStorage"
    try:
        for p in sorted(storage.iterdir()) if storage.is_dir() else []:
            name = provider(p)
            if name and p.is_dir():
                target = p / "My Drive" if (p / "My Drive").is_dir() else p / "我的雲端硬碟" if (p / "我的雲端硬碟").is_dir() else p
                out.append({"name": name, "path": str(target)})
    except OSError:
        pass
    return out


def check_folder(path: str | Path, home: Path, roots: list[str]) -> tuple[Path | None, str]:
    """同步用的資料夾能不能用：回傳（資料夾, 錯誤說明）。不能在被掃描的資料夾或目錄資料夾裡面。"""
    raw = Path(str(path or "")).expanduser()
    if not str(path or "").strip() or not raw.is_absolute():
        return None, "請選一個雲端資料夾。"
    if not raw.is_dir():
        return None, "找不到這個資料夾。如果是雲端硬碟，請確認雲端軟體開著並已登入。"
    resolved = raw.resolve()

    def inside(a: Path, b: Path) -> bool:
        try:
            a.relative_to(b)
            return True
        except ValueError:
            return False

    if inside(resolved, Path(home).resolve()):
        return None, "不能放在目錄資料夾裡面，請選雲端硬碟裡的資料夾。"
    for root in roots:
        try:
            rp = Path(root).resolve()
        except OSError:
            continue
        if inside(resolved, rp):
            return None, f"這個位置在已加入目錄的「{root}」裡面。Re'memor 不會在被掃描的資料夾裡寫入任何東西，請換一個位置。"
    if not os.access(raw, os.W_OK):
        return None, "這個位置不能寫入，請換一個位置。"
    return resolved, ""


def peer_header(folder: Path, me_id: str) -> dict | None:
    """雲端資料夾裡另一台的同步檔用的是哪一組密碼（salt、kid），兩台要設一樣的密碼。"""
    for p in peers_in(folder, me_id):
        try:
            h = read_header(p / MANIFEST)
            return {**h, "machine": p.name}
        except (OSError, SyncError):
            continue
    return None


def reset_own(conn: sqlite3.Connection, folder: Path | None, me_id: str) -> None:
    """換了同步密碼：雲端資料夾裡這台的舊同步檔拿掉（下次用新密碼重新做），縮圖也重新送。只動 Re'memor 自己做的同步檔。"""
    conn.execute("DELETE FROM sync_sent")
    conn.commit()
    if folder:
        mine = Path(folder) / DIRNAME / me_id
        for p in mine.glob("*" + EXT) if mine.is_dir() else []:
            p.unlink(missing_ok=True)
