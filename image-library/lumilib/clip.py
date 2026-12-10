"""多語言 CLIP 圖像搜尋：文字與畫面放進同一個向量空間，「穿紅衣服的小孩」不需要事先有標籤也找得到。

模型使用 Immich 專案在 Hugging Face 上提供的 ONNX 版本（visual/、textual/ 兩個模型），
以 onnxruntime 在本機執行，不需要 PyTorch。圖像特徵從已產生的縮圖計算，不必重新讀原檔。

另可選 Google 的 EmbeddingGemma 2（ONNX 版，format="eg2"）：視覺編碼器把縮圖切成 16×16 的小塊轉成影像 token，
再和文字一起送進文字模型，得到同一個空間的向量。比 CLIP 新、懂中文描述，但建立索引慢很多，
所以設定頁有「比較」：先用最近的照片試建索引，同一句搜尋兩邊結果並排比較，再決定要不要換。
"""

from __future__ import annotations

import json
import sqlite3
import threading
import urllib.request
from collections import OrderedDict
from pathlib import Path
from typing import Callable

import numpy as np
from PIL import Image

from . import net
from .config import Config
from .media import MediaError, thumb_path

HF = "https://huggingface.co"

CLIP_MODELS = {
    "xlm-roberta-base-vit-b32": {
        "repo": "immich-app/XLM-Roberta-Base-ViT-B-32__laion5b_s13b_b90k",
        "label": "XLM-RoBERTa Base ViT-B/32（多語言，最快）",
        "multilingual": True,
        "note": "支援中文、英文等多國語言直接搜尋畫面內容；建立索引最快，但對中文描述的理解較弱。",
    },
    "xlm-roberta-large-vit-b16plus": {
        "repo": "immich-app/XLM-Roberta-Large-Vit-B-16Plus",
        "label": "XLM-RoBERTa Large ViT-B/16+（多語言，較準）",
        "multilingual": True,
        "note": "準確度較高，下載較大、建立索引較慢。",
    },
    "vit-b32-openai": {
        "repo": "immich-app/ViT-B-32__openai",
        "label": "OpenAI ViT-B/32（英文）",
        "multilingual": False,
        "note": "只懂英文；中文查詢會先由 AI 翻譯成英文再搜尋。檔案最小。",
    },
    "embeddinggemma-2": {
        "repo": "onnx-community/embeddinggemma-2-ONNX",
        "label": "EmbeddingGemma 2（Google，多語言，推薦）",
        "multilingual": True,
        "format": "eg2",
        "size_mb": 540,
        "note": "2026 年的新模型，比較懂中文描述；建立索引比 CLIP 慢（每張約 0.3–0.6 秒，在背景進行）。",
    },
}

# EmbeddingGemma 2：要下載的檔案（8 位元量化版，約 540 MB）
EG2_FILES = (
    "config.json", "tokenizer.json",
    "onnx/model_quantized.onnx", "onnx/model_quantized.onnx_data",
    "onnx/vision_encoder_quantized.onnx", "onnx/vision_encoder_quantized.onnx_data",
)


def format_of(name: str) -> str:
    return (CLIP_MODELS.get(name) or {}).get("format", "immich")

def repo_for(cfg: Config, name: str) -> str | None:
    if name == "custom":
        return cfg.clip_custom_repo.strip() or None
    info = CLIP_MODELS.get(name)
    return info["repo"] if info else None


KEEP_FILES = {
    "": {"config.json"},
    "visual": {"model.onnx", "preprocess_cfg.json"},
    "textual": {"model.onnx", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"},
}


def model_dir(cfg: Config, name: str) -> Path:
    return cfg.home / "models" / "clip" / name


def model_installed(cfg: Config, name: str) -> bool:
    d = model_dir(cfg, name)
    if format_of(name) == "eg2":
        return all((d / p).exists() for p in EG2_FILES)
    return all((d / p).exists() for p in ("visual/model.onnx", "textual/model.onnx", "textual/tokenizer.json"))


def _list_files(repo: str, sub: str) -> list[dict]:
    url = f"{HF}/api/models/{repo}/tree/main" + (f"/{sub}" if sub else "")
    with net.urlopen(url, timeout=30) as resp:
        items = json.loads(resp.read().decode("utf-8"))
    out = []
    for it in items:
        if it.get("type") != "file":
            continue
        name = Path(it["path"]).name
        # 大型模型的權重可能另存在 model.onnx_data 之類的外部檔
        if name in KEEP_FILES[sub] or (name.startswith("model.onnx") and name != "model.onnx" and "." in name):
            size = (it.get("lfs") or {}).get("size") or it.get("size") or 0
            out.append({"path": it["path"], "size": int(size)})
    return out


def _list_eg2(repo: str) -> list[dict]:
    out = []
    for sub in ("", "onnx"):
        url = f"{HF}/api/models/{repo}/tree/main" + (f"/{sub}" if sub else "")
        with net.urlopen(url, timeout=30) as resp:
            for it in json.loads(resp.read().decode("utf-8")):
                if it.get("type") == "file" and it["path"] in EG2_FILES:
                    out.append({"path": it["path"], "size": int((it.get("lfs") or {}).get("size") or it.get("size") or 0)})
    return out


def download_model(cfg: Config, name: str, progress: Callable[[str, int, int], None] | None = None,
                   stop: threading.Event | None = None) -> None:
    repo = repo_for(cfg, name)
    if not repo:
        raise ValueError("尚未設定自訂圖像搜尋模型的 Hugging Face 儲存庫")
    if name == "custom":  # 換了儲存庫就重新下載
        import shutil

        marker = model_dir(cfg, name) / "repo.txt"
        if marker.exists() and marker.read_text().strip() != repo:
            shutil.rmtree(model_dir(cfg, name), ignore_errors=True)
    target = model_dir(cfg, name)
    if format_of(name) == "eg2":
        files = _list_eg2(repo)
    else:
        files = [f for sub in KEEP_FILES for f in _list_files(repo, sub)]
    total = sum(f["size"] for f in files)
    done = 0
    for f in files:
        dest = target / f["path"]
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists() and f["size"] and dest.stat().st_size == f["size"]:
            done += f["size"]
            continue
        tmp = dest.with_name(dest.name + ".part")
        with net.urlopen(f"{HF}/{repo}/resolve/main/{f['path']}", timeout=60) as resp, open(tmp, "wb") as out:
            while True:
                if stop is not None and stop.is_set():
                    out.close()
                    tmp.unlink(missing_ok=True)
                    return
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                out.write(chunk)
                done += len(chunk)
                if progress:
                    progress(f"下載 {name}", done, total)
        tmp.replace(dest)
    if not model_installed(cfg, name):
        raise RuntimeError("下載的檔案不完整（這個儲存庫可能不是 Immich 格式），請重試或換一個")
    if name == "custom":
        (target / "repo.txt").write_text(repo)


def delete_model(cfg: Config, name: str) -> None:
    import shutil

    shutil.rmtree(model_dir(cfg, name), ignore_errors=True)


# ---- 模型 ---------------------------------------------------------------------

def _read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


class ClipModel:
    def __init__(self, directory: Path):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        opts = ort.SessionOptions()
        opts.log_severity_level = 3
        self.visual = ort.InferenceSession(str(directory / "visual" / "model.onnx"), opts, providers=["CPUExecutionProvider"])
        self.textual = ort.InferenceSession(str(directory / "textual" / "model.onnx"), opts, providers=["CPUExecutionProvider"])

        config = _read_json(directory / "config.json")
        pre = _read_json(directory / "visual" / "preprocess_cfg.json")
        size = pre.get("size", 224)
        self.size = int(size[0] if isinstance(size, list) else size)
        self.mean = np.array(pre.get("mean", [0.48145466, 0.4578275, 0.40821073]), dtype=np.float32)
        self.std = np.array(pre.get("std", [0.26862954, 0.26130258, 0.27577711]), dtype=np.float32)
        self.resize_mode = pre.get("resize_mode", "shortest")

        self.context = int((config.get("text_cfg") or {}).get("context_length", 77))
        tok_cfg = _read_json(directory / "textual" / "tokenizer_config.json")
        special = _read_json(directory / "textual" / "special_tokens_map.json")
        pad = tok_cfg.get("pad_token") or special.get("pad_token") or "<pad>"
        if isinstance(pad, dict):
            pad = pad.get("content", "<pad>")
        self.tokenizer = Tokenizer.from_file(str(directory / "textual" / "tokenizer.json"))
        pad_id = self.tokenizer.token_to_id(pad)
        if pad_id is None:
            pad_id = 0
        self.tokenizer.enable_padding(length=self.context, pad_token=pad, pad_id=pad_id)
        self.tokenizer.enable_truncation(max_length=self.context)

        self.visual_input = self.visual.get_inputs()[0].name
        self.text_inputs = self.textual.get_inputs()
        self._text_cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self.lock = threading.Lock()

    @staticmethod
    def _norm(v: np.ndarray) -> np.ndarray:
        v = v.astype(np.float32).reshape(-1)
        return v / (np.linalg.norm(v) or 1.0)

    def preprocess(self, img: Image.Image) -> np.ndarray:
        img = img.convert("RGB")
        s = self.size
        if self.resize_mode == "squash":
            img = img.resize((s, s), Image.Resampling.BICUBIC)
        else:
            w, h = img.size
            scale = s / min(w, h)
            img = img.resize((max(s, round(w * scale)), max(s, round(h * scale))), Image.Resampling.BICUBIC)
            w, h = img.size
            left, top = (w - s) // 2, (h - s) // 2
            img = img.crop((left, top, left + s, top + s))
        arr = (np.asarray(img, dtype=np.float32) / 255.0 - self.mean) / self.std
        return arr.transpose(2, 0, 1)[None]

    def encode_image(self, img: Image.Image) -> np.ndarray:
        with self.lock:
            out = self.visual.run(None, {self.visual_input: self.preprocess(img)})[0]
        return self._norm(out[0])

    def encode_images(self, imgs: list[Image.Image]) -> list[np.ndarray]:
        return [self.encode_image(im) for im in imgs]

    def encode_text(self, text: str) -> np.ndarray:
        key = text.strip()
        if key in self._text_cache:
            self._text_cache.move_to_end(key)
            return self._text_cache[key]
        enc = self.tokenizer.encode(key)
        feeds = {}
        for inp in self.text_inputs:
            dtype = np.int64 if "int64" in inp.type else np.int32
            source = enc.attention_mask if "mask" in inp.name.lower() else enc.ids
            feeds[inp.name] = np.array([source], dtype=dtype)
        with self.lock:
            out = self.textual.run(None, feeds)[0]
        vec = self._norm(out[0])
        self._text_cache[key] = vec
        if len(self._text_cache) > 256:
            self._text_cache.popitem(last=False)
        return vec


class EmbeddingGemma2Model:
    """EmbeddingGemma 2 的圖像與文字向量（和 ClipModel 一樣提供 encode_image／encode_text）。

    圖像：保持比例縮放到約 BUDGET×9 個 16×16 小塊（70 個影像 token，約 400×400，剛好是縮圖的解析度），
    視覺編碼器 → 影像 token；文字模型讀 <|image> + token×N + <image|>。
    文字：加上模型訓練時用的查詢前綴「task: search result | query: 」。
    輸出 768 維，取前 DIM 維重新正規化（Matryoshka，512 維幾乎不損失，索引和 CLIP 一樣大）。
    """

    BUDGET = 70
    DIM = 512
    PATCH = 16
    POOL = 3
    QUERY_PREFIX = "task: search result | query: "

    def __init__(self, directory: Path):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        opts = ort.SessionOptions()
        opts.log_severity_level = 3
        self.vision = ort.InferenceSession(str(directory / "onnx" / "vision_encoder_quantized.onnx"), opts, providers=["CPUExecutionProvider"])
        self.text = ort.InferenceSession(str(directory / "onnx" / "model_quantized.onnx"), opts, providers=["CPUExecutionProvider"])
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        config = _read_json(directory / "config.json")
        self.image_token = int(config.get("image_token_id", 258880))
        self.hidden = int((config.get("text_config") or {}).get("hidden_size", 512))
        self._text_cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self.lock = threading.Lock()

    def _norm(self, v: np.ndarray) -> np.ndarray:
        v = v.astype(np.float32).reshape(-1)[: self.DIM]
        return v / (np.linalg.norm(v) or 1.0)

    def _size(self, h: int, w: int, max_patches: int) -> tuple[int, int]:
        import math

        f = math.sqrt(max_patches * self.PATCH ** 2 / (h * w))
        side = self.POOL * self.PATCH
        th = math.floor(f * h / side) * side
        tw = math.floor(f * w / side) * side
        max_side = (max_patches // self.POOL ** 2) * side
        if th == 0:
            th, tw = side, min((w // h) * side, max_side)
        elif tw == 0:
            tw, th = side, min((h // w) * side, max_side)
        return th, tw

    def _encode(self, ids: list[int], image_features: np.ndarray | None = None) -> np.ndarray:
        arr = np.array([ids], dtype=np.int64)
        empty = np.zeros((0, self.hidden), dtype=np.float32)
        with self.lock:
            out = self.text.run(["sentence_embedding"], {
                "input_ids": arr, "attention_mask": np.ones_like(arr),
                "image_features": image_features if image_features is not None else empty,
                "video_features": empty, "audio_features": empty,
            })[0]
        return self._norm(out[0])

    def _patches(self, img: Image.Image) -> tuple[np.ndarray, np.ndarray]:
        """縮放後切成 16×16 小塊（寬高都是 48 的倍數）；回傳 (小塊像素, 小塊位置 [欄, 列])。"""
        img = img.convert("RGB")
        ps = self.PATCH
        th, tw = self._size(img.height, img.width, self.BUDGET * self.POOL ** 2)
        if (th, tw) != (img.height, img.width):
            img = img.resize((tw, th), Image.Resampling.BICUBIC)
        a = np.asarray(img, dtype=np.float32) / 255.0
        ph, pw = th // ps, tw // ps
        n = ph * pw
        patches = a.reshape(ph, ps, pw, ps, 3).transpose(0, 2, 1, 3, 4).reshape(n, ps * ps * 3)
        rows, cols = np.divmod(np.arange(n), pw)
        return patches, np.stack([cols, rows], axis=1).astype(np.int64)

    def encode_images(self, imgs: list[Image.Image]) -> list[np.ndarray]:
        """一次處理多張（建立索引時每批 8 張，比一張一張快約三成）。
        每張只補到這一批最多的小塊數（不補到上限 630；結果完全一樣，視覺編碼器快約一成半）。"""
        if not imgs:
            return []
        prepared = [self._patches(im) for im in imgs]
        longest = max(p.shape[0] for p, _ in prepared)
        dim = prepared[0][0].shape[1]
        pixels = np.zeros((len(imgs), longest, dim), dtype=np.float32)
        pos = np.full((len(imgs), longest, 2), -1, dtype=np.int64)
        for i, (p, q) in enumerate(prepared):
            pixels[i, : len(p)] = p
            pos[i, : len(q)] = q
        with self.lock:
            feats = self.vision.run(["image_features"], {"pixel_values": pixels, "pixel_position_ids": pos})[0]
        counts = [len(p) // self.POOL ** 2 for p, _ in prepared]
        if sum(counts) != feats.shape[0]:
            raise ValueError("影像 token 數量和預期不同")
        seqs = [self.tokenizer.encode("<|image>" + "<|image|>" * n + "<image|>").ids for n in counts]
        width = max(len(x) for x in seqs)
        ids = np.zeros((len(seqs), width), dtype=np.int64)
        mask = np.zeros_like(ids)
        for i, x in enumerate(seqs):
            ids[i, : len(x)] = x
            mask[i, : len(x)] = 1
        empty = np.zeros((0, self.hidden), dtype=np.float32)
        with self.lock:
            out = self.text.run(["sentence_embedding"], {
                "input_ids": ids, "attention_mask": mask, "image_features": feats.astype(np.float32),
                "video_features": empty, "audio_features": empty,
            })[0]
        return [self._norm(v) for v in out]

    def encode_image(self, img: Image.Image) -> np.ndarray:
        return self.encode_images([img])[0]

    def encode_text(self, text: str) -> np.ndarray:
        key = text.strip()
        if key in self._text_cache:
            self._text_cache.move_to_end(key)
            return self._text_cache[key]
        vec = self._encode(self.tokenizer.encode(self.QUERY_PREFIX + key).ids)
        self._text_cache[key] = vec
        if len(self._text_cache) > 256:
            self._text_cache.popitem(last=False)
        return vec


_models: dict[str, ClipModel] = {}
_models_lock = threading.Lock()


def get_model(cfg: Config, name: str | None = None) -> ClipModel:
    name = name or cfg.clip_model
    with _models_lock:
        if name not in _models:
            if not model_installed(cfg, name):
                raise MediaError(f"圖像搜尋模型 {name} 尚未下載，請到設定頁下載")
            cls = EmbeddingGemma2Model if format_of(name) == "eg2" else ClipModel
            _models[name] = cls(model_dir(cfg, name))
        return _models[name]


# ---- 建立索引 ---------------------------------------------------------------------

def index_images(conn: sqlite3.Connection, cfg: Config, model: ClipModel | None = None,
                 progress: Callable[[int, int, str], None] | None = None,
                 stop: threading.Event | None = None) -> int:
    model = model or get_model(cfg)
    rows = conn.execute(
        "SELECT id, fingerprint, rel_path FROM images WHERE status = 'ok' AND thumb_ok = 1 "
        "AND clip_model IS NOT ? ORDER BY sort_at DESC",
        (cfg.clip_model,),
    ).fetchall()
    done = 0
    for batch, n in _batches(cfg, rows, stop):
        vecs = _encode_batch(cfg, model, batch, progress, n, len(rows))
        for row, vec in vecs:
            conn.execute("INSERT OR REPLACE INTO image_vectors (image_id, kind, model, vec) VALUES (?, 'clip', ?, ?)",
                         (row["id"], cfg.clip_model, vec.astype(np.float32).tobytes()))
            conn.execute("UPDATE images SET clip_model = ? WHERE id = ?", (cfg.clip_model, row["id"]))
            done += 1
        conn.commit()
        if progress and batch:
            progress(n, len(rows), batch[-1]["rel_path"])
    conn.commit()
    invalidate()
    return done


BATCH = 8


def _batches(cfg: Config, rows: list, stop: threading.Event | None):
    """把要處理的照片切成一批一批（只放縮圖存在的），回傳 (這一批, 處理到第幾張)。"""
    batch: list = []
    n = 0
    for n, row in enumerate(rows, 1):
        if stop is not None and stop.is_set():
            break
        if thumb_path(cfg.thumbs_dir, row["fingerprint"]).exists():
            batch.append(row)
        if len(batch) >= BATCH:
            yield batch, n
            batch = []
    if batch and not (stop is not None and stop.is_set()):
        yield batch, n


def _encode_batch(cfg: Config, model, batch: list, progress, n: int, total: int) -> list[tuple]:
    """一批一起算；有壞掉的縮圖就退回一張一張算，跳過讀不了的那張。"""
    imgs, ok = [], []
    for row in batch:
        try:
            with Image.open(thumb_path(cfg.thumbs_dir, row["fingerprint"])) as im:
                imgs.append(im.convert("RGB"))
            ok.append(row)
        except (OSError, ValueError) as exc:
            if progress:
                progress(n, total, f"略過 {row['rel_path']}：{exc}")
    try:
        if hasattr(model, "encode_images"):
            return list(zip(ok, model.encode_images(imgs)))
        return [(row, model.encode_image(im)) for row, im in zip(ok, imgs)]
    except (OSError, ValueError):
        out = []
        for row, im in zip(ok, imgs):
            try:
                out.append((row, model.encode_image(im)))
            except (OSError, ValueError) as exc:
                if progress:
                    progress(n, total, f"略過 {row['rel_path']}：{exc}")
        return out


# ---- 搜尋用的記憶體索引 -----------------------------------------------------------------

_index: dict = {}
_index_lock = threading.Lock()


def invalidate() -> None:
    with _index_lock:
        _index.clear()


RELOAD_EVERY = 20.0  # 索引一直在變（正在建立）時，最多每 20 秒重新載入一次


def matrix(conn: sqlite3.Connection, model_name: str) -> tuple[np.ndarray, np.ndarray]:
    """回傳 (ids, 向量矩陣)。圖庫有變動時重新載入；正在建立索引時不必每搜一次就重載（最多慢 20 秒看到新照片）。"""
    import time

    sig = conn.execute(
        # 只看索引（不讀向量本身）：四萬張時從 0.33 秒降到幾毫秒
        "SELECT COUNT(*), COALESCE(MAX(image_id), 0) FROM image_vectors WHERE kind = 'clip' AND model = ?",
        (model_name,),
    ).fetchone()
    key = (model_name, sig[0], sig[1])
    now = time.monotonic()
    with _index_lock:
        if _index.get("key") == key:
            return _index["ids"], _index["mat"]
        same_model = _index.get("key", (None,))[0] == model_name
        if same_model and sig[0] and now - _index.get("at", 0) < RELOAD_EVERY:
            return _index["ids"], _index["mat"]
    rows = conn.execute(
        "SELECT v.image_id, v.vec FROM image_vectors v JOIN images i ON i.id = v.image_id "
        "WHERE v.kind = 'clip' AND i.status = 'ok' AND v.model = ?", (model_name,)
    ).fetchall()
    ids_a = np.fromiter((r[0] for r in rows), dtype=np.int64, count=len(rows))
    if rows:
        # 一次把所有向量接起來再轉成矩陣，比一筆一筆轉快
        mat = np.frombuffer(b"".join(r[1] for r in rows), dtype=np.float32).reshape(len(rows), -1)
    else:
        mat = np.zeros((0, 1), dtype=np.float32)
    with _index_lock:
        _index.update(key=key, ids=ids_a, mat=mat, at=now)
    return ids_a, mat


def rank(conn: sqlite3.Connection, cfg: Config, texts: list[str], allowed: set[int] | None = None,
         limit: int = 1000) -> list[tuple[int, float]]:
    """依文字找最相似的圖片，回傳 [(image_id, 相似度)]。多個文字（原文＋翻譯）取平均。"""
    model = get_model(cfg)
    ids, mat = matrix(conn, cfg.clip_model)
    if not len(ids):
        return []
    q = np.mean([model.encode_text(t) for t in texts if t.strip()], axis=0)
    q /= np.linalg.norm(q) or 1.0
    sims = mat @ q
    # 只在允許的照片裡挑最像的 limit 張（向量化，不用一張一張在 Python 裡比）
    if allowed is not None:
        cand = np.flatnonzero(np.isin(ids, np.fromiter(allowed, dtype=np.int64, count=len(allowed))))
    else:
        cand = np.arange(len(ids))
    if not len(cand):
        return []
    s = sims[cand]
    k = min(limit, len(cand))
    top = np.argpartition(-s, k - 1)[:k]
    top = top[np.argsort(-s[top], kind="stable")]
    return [(int(ids[cand[i]]), float(s[i])) for i in top]


def is_multilingual(name: str, cfg: Config | None = None) -> bool:
    if name == "custom" and cfg is not None:
        repo = cfg.clip_custom_repo.lower()
        return any(k in repo for k in ("xlm", "multilingual", "siglip2", "nllb"))
    return bool(CLIP_MODELS.get(name, {}).get("multilingual"))


def remove_index(conn: sqlite3.Connection) -> None:
    conn.execute("UPDATE images SET clip = NULL, clip_model = NULL")
    conn.execute("DELETE FROM image_vectors WHERE kind = 'clip'")
    conn.commit()
    invalidate()



# ---- 比較兩個圖像搜尋模型（試用新模型，不影響現在的索引） -----------------------------------
# 試用的向量存在 image_vectors 的 kind='clip_trial'，和正式的 'clip' 分開；決定換模型時直接沿用。

TRIAL_KIND = "clip_trial"


def _trial_file(cfg: Config) -> Path:
    return cfg.home / "models" / "clip" / "trial.json"


def trial_info(cfg: Config) -> dict:
    return _read_json(_trial_file(cfg))


def _time_model(model, paths: list[Path]) -> float | None:
    """每張照片平均幾毫秒（先跑一張暖機，不計入）。"""
    import time

    imgs = []
    for p in paths:
        try:
            with Image.open(p) as im:
                imgs.append(im.convert("RGB"))
        except OSError:
            continue
    if len(imgs) < 2:
        return None
    model.encode_image(imgs[0])
    t = time.perf_counter()
    for im in imgs[1:]:
        model.encode_image(im)
    return (time.perf_counter() - t) * 1000 / (len(imgs) - 1)


def trial_index(conn: sqlite3.Connection, cfg: Config, name: str, count: int | None = 1000,
                progress: Callable[[int, int, str], None] | None = None,
                stop: threading.Event | None = None, max_new: int | None = None) -> dict:
    """用候選模型替最近的 count 張照片（None＝全部）建立試用索引，並量兩個模型每張要多久。
    max_new：這一次最多新算幾張（背景換模型時分段做，讓掃描、AI 分析可以插隊）。回傳的 remaining 是還沒算的張數。"""
    import time

    model = get_model(cfg, name)
    sql = ("SELECT id, fingerprint, rel_path FROM images WHERE status = 'ok' AND thumb_ok = 1 AND media_type = 'photo' "
           "ORDER BY sort_at DESC")
    rows = conn.execute(sql + (" LIMIT ?" if count else ""), (int(count),) if count else ()).fetchall()
    have = {r[0] for r in conn.execute("SELECT image_id FROM image_vectors WHERE kind = ? AND model = ?", (TRIAL_KIND, name))}
    todo = [r for r in rows if r["id"] not in have]
    if max_new is not None:
        todo = todo[:max_new]
    done, spent, timed = len(rows) - len([r for r in rows if r["id"] not in have]), 0.0, 0
    for batch, _n in _batches(cfg, todo, stop):
        t = time.perf_counter()
        vecs = _encode_batch(cfg, model, batch, None, 0, 0)
        spent += time.perf_counter() - t
        timed += len(vecs)
        for row, vec in vecs:
            conn.execute("INSERT OR REPLACE INTO image_vectors (image_id, kind, model, vec) VALUES (?, ?, ?, ?)",
                         (row["id"], TRIAL_KIND, name, vec.astype(np.float32).tobytes()))
            done += 1
        conn.commit()
        if progress and batch:
            progress(done, len(rows), batch[-1]["rel_path"])
    conn.commit()
    info = trial_info(cfg) if trial_info(cfg).get("candidate") == name else {}
    if timed:
        info["candidate_ms"] = round(spent * 1000 / timed, 1)
    # 目前的模型用同樣的縮圖量一次速度，數字才能比較
    current = cfg.clip_model
    if current != name and model_installed(cfg, current) and "current_ms" not in info:
        sample = [thumb_path(cfg.thumbs_dir, r["fingerprint"]) for r in rows[:21]]
        ms = _time_model(get_model(cfg, current), sample)
        if ms:
            info["current_ms"] = round(ms, 1)
    info.update(candidate=name, current=current, count=done, remaining=max(0, len(rows) - done))
    _trial_file(cfg).parent.mkdir(parents=True, exist_ok=True)
    _trial_file(cfg).write_text(json.dumps(info, ensure_ascii=False))
    return info


def _rank_ids(vectors: list[tuple[int, bytes]], q: np.ndarray, k: int) -> list[tuple[int, float]]:
    if not vectors:
        return []
    ids = np.array([i for i, _ in vectors])
    mat = np.vstack([np.frombuffer(v, dtype=np.float32) for _, v in vectors])
    sims = mat @ q
    order = np.argsort(-sims)[:k]
    return [(int(ids[i]), float(sims[i])) for i in order]


def compare(conn: sqlite3.Connection, cfg: Config, query: str, k: int = 12) -> dict:
    """同一句查詢，在試用的同一批照片裡，兩個模型各自找出最像的 k 張。"""
    import time

    info = trial_info(cfg)
    name = info.get("candidate")
    if not name or not model_installed(cfg, name):
        raise MediaError("還沒有試用索引，請先按「用最近的照片試建索引」")
    trial = conn.execute("SELECT image_id, vec FROM image_vectors WHERE kind = ? AND model = ?", (TRIAL_KIND, name)).fetchall()
    ids = {r[0] for r in trial}
    current = cfg.clip_model
    cur = [r for r in conn.execute("SELECT image_id, vec FROM image_vectors WHERE kind = 'clip' AND model = ?", (current,))
           if r[0] in ids]
    out = {"query": query, "candidate": name, "current": current, "pool": len(ids), "current_pool": len(cur)}
    t = time.perf_counter()
    qc = get_model(cfg, name).encode_text(query)
    out["candidate_ms"] = round((time.perf_counter() - t) * 1000)
    out["candidate_hits"] = _rank_ids([(r[0], r[1]) for r in trial], qc, k)
    if cur and model_installed(cfg, current):
        t = time.perf_counter()
        qo = get_model(cfg, current).encode_text(query)  # 比較時兩邊都用原句（不經過 AI 翻譯）
        out["current_ms"] = round((time.perf_counter() - t) * 1000)
        out["current_hits"] = _rank_ids([(r[0], r[1]) for r in cur], qo, k)
    else:
        out["current_hits"] = []
    return out


def adopt_trial(conn: sqlite3.Connection, cfg: Config) -> int:
    """改用試用中的模型：試用向量直接變成正式索引，其他照片之後再補建。回傳沿用了幾張。"""
    name = trial_info(cfg).get("candidate")
    if not name:
        raise MediaError("沒有試用中的模型")
    rows = conn.execute("SELECT image_id, vec FROM image_vectors WHERE kind = ? AND model = ?", (TRIAL_KIND, name)).fetchall()
    conn.executemany("INSERT OR REPLACE INTO image_vectors (image_id, kind, model, vec) VALUES (?, 'clip', ?, ?)",
                     [(r[0], name, r[1]) for r in rows])
    conn.executemany("UPDATE images SET clip_model = ? WHERE id = ?", [(name, r[0]) for r in rows])
    conn.execute("DELETE FROM image_vectors WHERE kind = ?", (TRIAL_KIND,))
    conn.commit()
    _trial_file(cfg).unlink(missing_ok=True)
    invalidate()
    return len(rows)


def clear_trial(conn: sqlite3.Connection, cfg: Config) -> None:
    conn.execute("DELETE FROM image_vectors WHERE kind = ?", (TRIAL_KIND,))
    conn.commit()
    _trial_file(cfg).unlink(missing_ok=True)


# ---- 一次性升級：圖像搜尋換成 EmbeddingGemma 2 ---------------------------------------------
UPGRADE_TARGET = "embeddinggemma-2"
UPGRADE_CHUNK = 400  # 背景換模型時每段算幾張，段與段之間讓掃描、AI 分析插隊


def plan_upgrade(conn: sqlite3.Connection, cfg: Config) -> str | None:
    """開機時做一次。沒有舊索引就直接用新模型；有舊索引就先在背景建好新的，建好之前搜尋照常用舊的。
    之後使用者自己在設定換回其他模型，不會再被改。回傳 "direct"、"background" 或 None（不需要）。"""
    if cfg.clip_migrated:
        return None
    cfg.save_setting("clip_migrated", 1)
    row = conn.execute("SELECT model, COUNT(*) AS n FROM image_vectors WHERE kind = 'clip' "
                       "GROUP BY model ORDER BY n DESC LIMIT 1").fetchone()
    serving = row["model"] if row else None
    if serving == "custom":
        cfg.save_setting("clip_model", "custom")
        return None
    if not serving or serving == UPGRADE_TARGET:
        cfg.save_setting("clip_model", UPGRADE_TARGET)
        return "direct"
    cfg.save_setting("clip_model", serving)
    cfg.save_setting("clip_upgrade", UPGRADE_TARGET)
    return "background"


def upgrade_step(conn: sqlite3.Connection, cfg: Config, progress=None, stop=None) -> dict:
    """背景換模型的一段：多算 UPGRADE_CHUNK 張；全部算完就直接換過去（試用的向量變成正式索引）。"""
    target = cfg.clip_upgrade
    info = trial_index(conn, cfg, target, count=None, progress=progress, stop=stop, max_new=UPGRADE_CHUNK)
    if stop is not None and stop.is_set():
        return {**info, "adopted": False}
    if info.get("remaining", 1) == 0:
        kept = adopt_trial(conn, cfg)
        cfg.save_setting("clip_model", target)
        cfg.save_setting("clip_upgrade", "")
        return {**info, "adopted": True, "kept": kept}
    return {**info, "adopted": False}
