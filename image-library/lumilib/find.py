"""搜尋所有硬碟上的檔案：檔名與資料夾路徑、文件內容、文字辨識、照片的 AI 描述，合在同一份結果裡。

查詢語法（以空白分隔，全部條件都要符合；用引號包住完整片語）：
    自然科 報告          同時包含兩個詞
    type:document      類型：video／photo／document／audio／archive／other（也接受中文：文件、照片…）
    ext:pdf            副檔名
    year:2008          修改日期的年份
    root:備份          資料夾來源（或硬碟）名稱包含「備份」
篩選也可以由參數指定（介面上的篩選標籤）：範圍（某個資料夾）、類型、年份、大小、所在硬碟。
只讀資料庫，硬碟沒接上也搜得到。
"""

from __future__ import annotations

import re
import shlex
import sqlite3
import time
from dataclasses import dataclass, field

from . import archives, db, fold, textindex
from .catalog import KIND_GROUPS, _file_item

MAX_HITS = 1000  # 每一種來源最多取這麼多筆，合併後依關聯排序
KIND_NAMES = {"影片": "video", "照片": "photo", "相片": "photo", "文件": "document", "音樂": "audio", "壓縮檔": "archive", "其他": "other"}
WHEN_DAYS = {"7d": 7, "30d": 30, "90d": 90, "1y": 365}  # 「最近」的時間範圍（依修改日期）
SORTS = ("relevance", "newest", "oldest", "name", "largest", "smallest")
SIZE_BUCKETS = {"huge": (1_000_000_000, None), "large": (100_000_000, 1_000_000_000), "medium": (1_000_000, 100_000_000),
                "small": (100_000, 1_000_000), "tiny": (0, 100_000)}


@dataclass
class Query:
    terms: list[str] = field(default_factory=list)
    kind: str | None = None
    ext: str | None = None
    year: int | None = None
    root: str | None = None


def parse(q: str) -> Query:
    try:
        tokens = shlex.split(q or "", posix=True)
    except ValueError:
        tokens = (q or "").split()
    out = Query()
    for tok in tokens:
        key, sep, val = tok.partition(":")
        key = key.lower()
        if sep and val and key in ("type", "kind", "類型"):
            out.kind = KIND_NAMES.get(val, val.lower())
        elif sep and val and key == "ext":
            out.ext = val.lower().lstrip(".")
        elif sep and val and key == "year" and val.isdigit():
            out.year = int(val)
        elif sep and val and key in ("root", "drive", "硬碟"):
            out.root = val
        elif tok.strip():
            out.terms.append(tok.strip())
    return out


_FOLD_CHARS = re.compile(r"[\u3400-\u9fff\uf900-\ufaff%]")


def _needs_fold(term: str) -> bool:
    return bool(_FOLD_CHARS.search(term or ""))


def _like(value: str) -> str:
    return "%" + value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def _year_range(year: int) -> tuple[float, float]:
    return time.mktime((year, 1, 1, 0, 0, 0, 0, 0, -1)), time.mktime((year + 1, 1, 1, 0, 0, 0, 0, 0, -1))


def _filters(q: Query, root: int | None, path: str, kind: str | None, year: int | None, size: str | None,
             drive: int | None, when: str | None = None, ext: str | None = None, dtype: str | None = None) -> tuple[str, list]:
    where, args = ["f.status = 'ok'"], []
    if dtype:
        from .understand import doc_type_ids_sql

        where.append(f"f.id IN ({doc_type_ids_sql()})")
        args += [dtype, dtype]
    if when in WHEN_DAYS:
        where.append("f.mtime >= ?")
        args.append(time.time() - WHEN_DAYS[when] * 86400)
    exts = [e.strip().lower().lstrip(".") for e in (ext or "").split(",") if e.strip()]
    if exts:
        where.append(f"lower(f.ext) IN ({','.join('?' * len(exts))})")
        args += exts
    kind = kind or q.kind
    if kind:
        kinds = KIND_GROUPS.get(kind, (kind,))
        # 「+」：不要用類型的索引（找檔名時依資料夾順序掃描比較快；類型只是順便檢查）
        where.append(f"+f.kind IN ({','.join('?' * len(kinds))})")
        args += list(kinds)
    if q.ext:
        where.append("lower(f.ext) = ?")
        args.append(q.ext)
    year = year or q.year
    if year:
        a, b = _year_range(int(year))
        where.append("f.mtime >= ? AND f.mtime < ?")
        args += [a, b]
    if size in SIZE_BUCKETS:
        lo, hi = SIZE_BUCKETS[size]
        where.append("f.size >= ?")
        args.append(lo)
        if hi:
            where.append("f.size < ?")
            args.append(hi)
    if root is not None:
        where.append("f.root_id = ?")
        args.append(int(root))
        path = (path or "").strip("/")
        if path:
            where.append("(d.path = ? OR d.path LIKE ? ESCAPE '\\')")
            args += [path, _like(path + "/")[1:]]  # 「路徑/」開頭
    if drive is not None:
        where.append("r.drive_id = ?")
        args.append(int(drive))
    if q.root:
        where.append("(r.name LIKE ? ESCAPE '\\' OR v.name LIKE ? ESCAPE '\\')")
        args += [_like(q.root), _like(q.root)]
    return " AND ".join(where), args


_BASE = ("FROM files f JOIN folders d ON d.id = f.folder_id JOIN roots r ON r.id = f.root_id "
         "LEFT JOIN drives v ON v.id = r.drive_id")
# 找檔名時固定「一個資料夾一個資料夾掃」（CROSS JOIN 讓 SQLite 照這個順序），讀硬碟上的資料庫最連續；
# 讓 SQLite 自己挑的話，有時會改成依修改日期逐筆跳著讀資料夾，一百萬個檔案要多花好幾倍時間
# INDEXED BY：資料庫對自己大小的估計過時的時候，SQLite 曾經改成「每個資料夾都把整個來源的檔案掃一遍」，
# 一次搜尋要幾十分鐘。這裡固定用「資料夾→裡面的檔案」的索引，不管估計準不準都一樣快。
_SCAN = ("FROM folders d CROSS JOIN files f INDEXED BY idx_files_folder_name ON f.folder_id = d.id "
         "JOIN roots r ON r.id = f.root_id LEFT JOIN drives v ON v.id = r.drive_id")
# 已經知道是哪些檔案（全文索引、照片索引找到的）：直接依編號取檔案，不用其他索引
_BY_ID = ("CROSS JOIN files f NOT INDEXED ON f.id = m.rowid JOIN folders d ON d.id = f.folder_id "
          "JOIN roots r ON r.id = f.root_id LEFT JOIN drives v ON v.id = r.drive_id")
_COLS = "f.id, f.name, f.kind, f.size, f.mtime, f.root_id, f.image_id, f.label, d.path AS folder_path"


_CJK_CLASS = "\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af"
_CJK_RUN = re.compile(f"[{_CJK_CLASS}]+")
_MIXED = re.compile(f"[{_CJK_CLASS}]+|[^\\W{_CJK_CLASS}]+")


def _text_query(terms: list[str]) -> str | None:
    """全文索引的查詢式：每個詞都要出現。中日韓文字用兩字一組比對；其他文字比對詞的開頭。"""
    parts = []
    for t in terms:
        q = db.fts_query(t)
        if q is None:
            # 數字和中文混在一起的詞（「108學年」「2024年」）：拆成數字與中文兩段分別比對，兩段都要出現
            subs = []
            for m in _MIXED.finditer(t.lower()):
                piece = m.group()
                sub = db.fts_query(piece) if _CJK_RUN.fullmatch(piece) else f'"{piece}"*'
                if sub:
                    subs.append(sub)
            if not subs:
                continue
            q = subs[0] if len(subs) == 1 else "(" + " AND ".join(subs) + ")"
        parts.append(q)
    return " AND ".join(parts) if parts else None


CACHE_SECONDS = 30
_recent: dict[tuple, tuple[float, list]] = {}
FOLDER_CHUNK = 200  # 資料夾路徑符合的：一次看這麼多個資料夾裡的檔案，夠了就停


def _match(col: str, alt: str, t: str) -> tuple[str, list]:
    """一個詞比對一個欄位（檔名或資料夾路徑）。
    有中日韓文字或 % 的詞：比對目錄裡存的搜尋用寫法（繁簡一致、解開網址編碼；和原本寫法一樣時沒有另外存，就用原本的）——
    「術科」也找到「术科」與「%E8%A1%93…」。搜尋用寫法是小寫的，而 LIKE 只把英文字母當成大小寫一樣，
    所以詞裡有其他文字的大寫字母（例如 Ä）時，也照原本的寫法比對一次。"""
    if not _needs_fold(t):
        return f"{col} LIKE ? ESCAPE '\\'", [_like(t)]
    sql, args = f"COALESCE({alt}, {col}) LIKE ? ESCAPE '\\'", [_like(fold.chars(t.lower()))]
    if any(ord(ch) > 127 and ch.lower() != ch for ch in t):
        sql, args = f"({col} LIKE ? ESCAPE '\\' OR {sql})", [_like(t)] + args
    return sql, args


def _name_and_path(conn: sqlite3.Connection, terms: list[str], where: str, args: list, add, full) -> None:
    """檔名全都符合的排前面（檔名短的優先），其次是資料夾路徑符合的（淺的資料夾優先，同一個資料夾的放在一起）。

    一百萬個檔案時，逐一比對每個檔案的資料夾路徑很慢；資料夾只有幾萬個，所以先找出路徑符合的資料夾，
    再只看那些資料夾裡的檔案，找到夠多就停。"""
    names = [_match("f.name", "f.alt", t) for t in terms]
    all_in_name = " AND ".join(s for s, _ in names)
    name_args = [a for _, xs in names for a in xs]
    add([r[0] for r in conn.execute(
        f"SELECT f.id {_SCAN} WHERE {where} AND {all_in_name} ORDER BY length(f.name) LIMIT {MAX_HITS}",
        args + name_args)], "name")
    if full():
        return
    # 每個資料夾：路徑符合哪幾個詞（其餘的詞要在檔名裡）
    paths = [_match("d.path", "d.alt", t) for t in terms]
    hits: dict[int, tuple[int, str, frozenset]] = {}
    for i, (sql, xs) in enumerate(paths):
        for fid, path in conn.execute(f"SELECT d.id, d.path FROM folders d WHERE {sql}", xs):
            old = hits.get(fid)
            hits[fid] = (fid, path, (old[2] if old else frozenset()) | {i})
    ranked = sorted(hits.values(), key=lambda h: (h[1].count("/"), len(h[1]), h[1]))
    for start in range(0, len(ranked), FOLDER_CHUNK):
        chunk = ranked[start:start + FOLDER_CHUNK]
        rank = {h[0]: n for n, h in enumerate(chunk)}
        # 依「還有哪幾個詞要在檔名裡」分批查
        groups: dict[frozenset, list[int]] = {}
        for fid, _, got in chunk:
            groups.setdefault(frozenset(range(len(terms))) - got, []).append(fid)
        found = []
        for missing, ids in groups.items():
            extra = [names[i] for i in sorted(missing)]
            cond = "".join(f" AND {s}" for s, _ in extra)
            found += conn.execute(
                f"SELECT f.id, f.folder_id, f.name {_SCAN} WHERE d.id IN ({','.join('?' * len(ids))}) AND {where}{cond}",
                ids + args + [a for _, xs in extra for a in xs]).fetchall()
        found.sort(key=lambda r: (rank[r[1]], (r[2] or "").lower()))
        for r in found:
            add([r[0]], "path")
            if full():
                return


def _hits(conn: sqlite3.Connection, query: Query, root, path, kind, year, size, drive, meaning=None,
          when=None, ext=None, dtype=None) -> list[tuple[int, str]]:
    """所有命中的檔案與命中的地方，依關聯排序（最多每種來源 MAX_HITS 筆）。"""
    where, args = _filters(query, root, path, kind, year, size, drive, when, ext, dtype)
    terms = query.terms
    order: list[tuple[int, str]] = []  # (檔案, 命中的地方)
    seen: set[int] = set()

    def add(ids, why):
        for i in ids:
            if i not in seen:
                seen.add(i)
                order.append((i, why))

    if terms:
        # 1. 檔名與資料夾路徑
        _name_and_path(conn, terms, where, args, add, lambda: len(order) >= MAX_HITS)
        # 2. 文件內容與文字辨識（依全文索引的關聯度）
        match = _text_query(terms)
        if match:
            rows = conn.execute(
                f"SELECT f.id, t.source FROM (SELECT rowid, rank FROM file_fts WHERE file_fts MATCH ? ORDER BY rank LIMIT {MAX_HITS * 3}) m "
                f"{_BY_ID} JOIN file_text t ON t.file_id = f.id "
                f"WHERE {where} AND t.size = f.size AND t.mtime = f.mtime ORDER BY m.rank LIMIT {MAX_HITS}", [match] + args).fetchall()
            for r in rows:
                add([r[0]], {"ocr": "ocr", "archive": "archive", "music": "music"}.get(r[1], "text"))
            # 2.2 AI 讀懂的內容（摘要、主題、人名、單位、學年度）：用描述也找得到
            from .understand import match_ids

            ids = match_ids(conn, match, MAX_HITS * 3)
            for chunk in range(0, len(ids), 500):
                part = ids[chunk:chunk + 500]
                ok = {r[0] for r in conn.execute(
                    f"SELECT f.id FROM files f JOIN folders d ON d.id = f.folder_id JOIN roots r ON r.id = f.root_id "
                    f"LEFT JOIN drives v ON v.id = r.drive_id WHERE f.id IN ({','.join('?' * len(part))}) AND {where}", part + args)}
                add([i for i in part if i in ok], "ai")
        # 2.5 意思相近的文件（跨語言、同義詞）：排在字面相符的後面
        if meaning is not None:
            near = meaning(" ".join(terms))
            for chunk in range(0, len(near), 500):
                part = [i for i, _ in near[chunk:chunk + 500]]
                ok = {r[0] for r in conn.execute(
                    f"SELECT f.id FROM files f JOIN folders d ON d.id = f.folder_id JOIN roots r ON r.id = f.root_id "
                    f"LEFT JOIN drives v ON v.id = r.drive_id WHERE f.id IN ({','.join('?' * len(part))}) AND {where}", part + args)}
                add([i for i in part if i in ok], "meaning")
        # 3. 照片的 AI 描述、關鍵字、人物、地點（照片圖庫原有的索引）：先找出照片，再找對應的檔案
        pmatch = db.fts_query(" ".join(terms)) or _text_query(terms)
        if pmatch:
            images = [r[0] for r in conn.execute(f"SELECT rowid FROM search_fts WHERE search_fts MATCH ? LIMIT {MAX_HITS * 3}", [pmatch])]
            for chunk in range(0, len(images), 500):
                part = images[chunk:chunk + 500]
                add([r[0] for r in conn.execute(
                    f"SELECT f.id FROM files f INDEXED BY idx_files_image JOIN folders d ON d.id = f.folder_id JOIN roots r ON r.id = f.root_id "
                    f"LEFT JOIN drives v ON v.id = r.drive_id WHERE f.image_id IN ({','.join('?' * len(part))}) AND {where} LIMIT {MAX_HITS}",
                    part + args)], "photo")
    else:
        # 只有篩選條件、沒有關鍵字：列出符合篩選的檔案（最近修改的在前）
        add([r[0] for r in conn.execute(
            f"SELECT f.id FROM files f INDEXED BY idx_files_all_mtime JOIN folders d ON d.id = f.folder_id JOIN roots r ON r.id = f.root_id "
            f"LEFT JOIN drives v ON v.id = r.drive_id WHERE {where} ORDER BY f.mtime DESC LIMIT {MAX_HITS}", args)], "filter")
    return order


def find(conn: sqlite3.Connection, q: str, *, root: int | None = None, path: str = "", kind: str | None = None,
         year: int | None = None, size: str | None = None, drive: int | None = None, offset: int = 0, limit: int = 50,
         meaning=None, when: str | None = None, ext: str | None = None, sort: str = "relevance", facets: bool = False,
         dtype: str | None = None) -> dict:
    """meaning(文字) -> [(檔案, 相似度)]：用意思找文件（沒有就只找字面相符的）。
    when：最近幾天（7d、30d、90d、1y）；ext：副檔名（逗號分開）；sort：排序（SORTS）；
    facets：第一段順便算出「這次搜尋」在各年份、類型、副檔名、時間範圍各有幾個（篩選選單只列出有結果的）。"""
    query = parse(q)
    terms = query.terms
    sort = sort if sort in SORTS else "relevance"
    # 第一段一定重新查詢；往下捲動拿後面的段落時，沿用剛剛那一次的結果（30 秒內），不用每段都重查一次
    key = (conn.execute("PRAGMA database_list").fetchone()[2], q, root, path, kind, year, size, drive, meaning is not None, when, ext, sort, dtype)
    hit = _recent.get(key)
    if offset > 0 and hit and time.monotonic() - hit[0] < CACHE_SECONDS:
        order = hit[1]
    else:
        order = _hits(conn, query, root, path, kind, year, size, drive, meaning, when, ext, dtype)
        if sort != "relevance":
            order = _sorted(conn, order, sort)
        _recent[key] = (time.monotonic(), order)
        while len(_recent) > 8:
            _recent.pop(next(iter(_recent)))
    summary = None
    if facets and offset == 0:
        # 各個篩選項目有幾個結果：不套用年份、類型、副檔名、時間範圍（這些是要選的），其他條件照舊
        base = order if not (kind or year or when or ext or dtype) else _hits(conn, query, root, path, None, None, size, drive, meaning)
        summary = _facets(conn, [i for i, _ in base])

    page = order[offset:offset + limit]
    rows = {r["id"]: r for r in conn.execute(
        f"SELECT {_COLS}, r.name AS root_name, COALESCE(v.name, r.name) AS drive_name FROM files f NOT INDEXED "
        f"JOIN folders d ON d.id = f.folder_id JOIN roots r ON r.id = f.root_id LEFT JOIN drives v ON v.id = r.drive_id "
        f"WHERE f.id IN ({','.join('?' * len(page))})",
        [i for i, _ in page])} if page else {}
    items = []
    for fid, why in page:
        r = rows.get(fid)
        if r is None:
            continue
        item = _file_item(r)
        item.update(root=r["root_name"], drive=r["drive_name"], match=why,
                    name_parts=textindex.snippet(r["name"], terms, width=10_000) if terms else [{"text": r["name"], "hit": False}])
        if why == "archive" or (terms and f".{(r['name'].rpartition('.')[2]).lower()}" in archives.ARCHIVE_EXT and why in ("name", "path")):
            # 壓縮檔：列出裡面符合的檔案（不顯示一大段清單）
            inside = archives.matching(textindex.body(conn, fid) or "", terms) if terms else []
            if inside:
                item["entries"] = inside
                item["snippet"] = textindex.snippet(inside[0], terms, width=10_000)
        elif why == "music":
            # 音樂：把符合的欄位排前面（例如「演出者：周杰倫」）
            lines = [ln for ln in (textindex.body(conn, fid) or "").splitlines() if ln]
            hit = [ln for ln in lines if any(t.lower() in ln.lower() for t in terms)]
            item["snippet"] = textindex.snippet("　".join(hit + [ln for ln in lines if ln not in hit])[:200], terms, width=10_000)
        elif why in ("text", "ocr"):
            item["snippet"] = textindex.snippet(textindex.body(conn, fid), terms)
        elif why == "ai":
            from .understand import get as understood

            u = understood(conn, fid)
            if u and u.get("summary"):
                item["snippet"] = textindex.snippet(f"{u.get('doc_type') or ''}｜{u['summary']}", terms, width=10_000)
        elif why == "meaning":
            # 意思相近：文件裡不一定有這些字，顯示開頭一段讓本人判斷
            start = (textindex.body(conn, fid) or "")[:160].replace("\n", " ").strip()
            if start:
                item["snippet"] = [{"text": start, "hit": False}]
        elif why in ("name", "path") and terms:
            # 檔名或資料夾已經符合，內容裡也有的話一併顯示那一段（沒有就不顯示）
            parts = textindex.snippet(textindex.body(conn, fid) or "", terms)
            if any(p["hit"] for p in parts):
                item["snippet"] = parts
        elif why == "photo" and r["image_id"]:
            img = conn.execute("SELECT description, ocr_text, search_text FROM images WHERE id = ?", (r["image_id"],)).fetchone()
            text = " ".join(x for x in (img["description"], img["ocr_text"]) if x) or img["search_text"] if img else ""
            item["snippet"] = textindex.snippet(text or "", terms)
        items.append(item)
    out = {"total": len(order), "more": len(order) >= MAX_HITS, "offset": offset, "terms": terms, "items": items}
    if summary is not None:
        out["facets"] = summary
    return out


def _chunks(ids: list[int], n: int = 900):
    for i in range(0, len(ids), n):
        yield ids[i:i + n]


def _sorted(conn: sqlite3.Connection, order: list[tuple[int, str]], sort: str) -> list[tuple[int, str]]:
    """依修改日期、名稱或大小重新排序（結果最多幾千筆，在這裡排就好）。"""
    info: dict[int, tuple] = {}
    for part in _chunks([i for i, _ in order]):
        for r in conn.execute(f"SELECT id, mtime, size, name FROM files WHERE id IN ({','.join('?' * len(part))})", part):
            info[r[0]] = (r[1] or 0, r[2] or 0, (r[3] or "").lower())
    key = {"newest": lambda x: -info.get(x[0], (0, 0, ""))[0], "oldest": lambda x: info.get(x[0], (0, 0, ""))[0],
           "name": lambda x: info.get(x[0], (0, 0, ""))[2], "largest": lambda x: -info.get(x[0], (0, 0, ""))[1],
           "smallest": lambda x: info.get(x[0], (0, 0, ""))[1]}[sort]
    return sorted(order, key=key)


def _facets(conn: sqlite3.Connection, ids: list[int]) -> dict:
    """這些檔案在各年份、類型、副檔名、最近幾天各有幾個（只列出有的）。"""
    kind_group = {k: g for g, ks in KIND_GROUPS.items() for k in ks}
    years: dict[int, int] = {}
    kinds: dict[str, int] = {}
    exts: dict[str, int] = {}
    recent = {k: 0 for k in WHEN_DAYS}
    now = time.time()
    for part in _chunks(ids):
        for r in conn.execute(f"SELECT mtime, kind, lower(ext) FROM files WHERE id IN ({','.join('?' * len(part))})", part):
            mtime, kind, ext = r[0], r[1], r[2]
            if mtime:
                y = time.localtime(mtime).tm_year
                years[y] = years.get(y, 0) + 1
                for k, days in WHEN_DAYS.items():
                    if now - mtime <= days * 86400:
                        recent[k] += 1
            g = kind_group.get(kind, "other")
            kinds[g] = kinds.get(g, 0) + 1
            if ext:
                exts[ext] = exts.get(ext, 0) + 1
    dtypes: dict[str, int] = {}
    # 文件種類以本人改過的優先
    for part in _chunks(ids):
        marks = ",".join("?" * len(part))
        for r in conn.execute(f"SELECT COALESCE(x.doc_type, u.doc_type) AS t, COUNT(*) FROM files f "
                              f"LEFT JOIN doc_understanding u ON u.file_id = f.id LEFT JOIN doc_user x ON x.file_id = f.id "
                              f"WHERE f.id IN ({marks}) AND COALESCE(x.doc_type, u.doc_type) IS NOT NULL GROUP BY t", part):
            dtypes[r[0]] = dtypes.get(r[0], 0) + r[1]
    return {"years": [{"year": y, "n": n} for y, n in sorted(years.items(), reverse=True)],
            "dtypes": [{"dtype": k, "n": n} for k, n in sorted(dtypes.items(), key=lambda x: -x[1])],
            "kinds": [{"kind": k, "n": n} for k, n in sorted(kinds.items(), key=lambda x: -x[1])],
            "exts": [{"ext": e, "n": n} for e, n in sorted(exts.items(), key=lambda x: -x[1])[:15]],
            "when": recent, "total": len(ids)}


# ---- 智慧資料夾：儲存起來的搜尋 ----

def smart_folders(conn: sqlite3.Connection) -> list[dict]:
    import json

    return [{"id": r["id"], "name": r["name"], "query": json.loads(r["query"])}
            for r in conn.execute("SELECT * FROM smart_folders ORDER BY position IS NULL, position, name")]


def save_smart_folder(conn: sqlite3.Connection, name: str, query: dict) -> int:
    import json

    name = (name or "").strip()
    if not name:
        raise ValueError("請替智慧資料夾取個名字")
    keep = {k: query[k] for k in ("q", "root", "path", "kind", "year", "size", "drive", "when", "ext", "sort", "dtype") if query.get(k) not in (None, "")}
    if not keep:
        raise ValueError("沒有可以儲存的搜尋條件")
    cur = conn.execute("INSERT INTO smart_folders (name, query, created_at) VALUES (?, ?, ?)",
                       (name, json.dumps(keep, ensure_ascii=False), db.now_iso()))
    conn.commit()
    return cur.lastrowid


def delete_smart_folder(conn: sqlite3.Connection, folder_id: int) -> None:
    conn.execute("DELETE FROM smart_folders WHERE id = ?", (int(folder_id),))
    conn.commit()
