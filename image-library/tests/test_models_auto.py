"""AI 模型一律從推薦清單（models.json）挑，不寫死在程式裡：
照片分析沒指定時依這台電腦與已下載的模型自動挑、讀文件的快／精兩輪照清單的順序、本人指定的永遠優先。"""

import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from lumilib import models
from lumilib.config import load_config

ROOT = Path(__file__).resolve().parents[1]


class AutoVisionTests(unittest.TestCase):
    def test_default_is_auto(self):
        cfg = load_config(tempfile.mkdtemp())
        self.assertEqual(cfg.vision_model, "", "預設是自動，不是某個寫死的模型")

    def test_picks_best_installed_model_that_fits(self):
        installed = ["gemma4:e4b", "gemma4:26b", "bge-m3:latest"]
        self.assertEqual(models.auto_vision(installed, 48), "gemma4:26b")  # 記憶體夠：用品質好的
        self.assertEqual(models.auto_vision(installed, 16), "gemma4:e4b")  # 16 GB 跑不動 26B
        self.assertEqual(models.auto_vision(["gemma4:e2b"], 64), "gemma4:e2b")  # 只有一個就用那一個

    def test_nothing_installed_suggests_download_for_this_mac(self):
        self.assertEqual(models.auto_vision([], 16), models.recommend(16)["best"])
        self.assertEqual(models.auto_vision(["llava:latest"], 16), models.recommend(16)["best"])  # 不在清單裡的不自動用

    def test_only_big_models_installed_uses_smallest_instead_of_new_download(self):
        self.assertEqual(models.auto_vision(["gemma4:31b", "qwen3.8:27b"], 8), "qwen3.8:27b")

    def test_unverified_models_are_never_auto_picked(self):
        new = [m["name"] for m in models.catalog()["models"] if not m["verified"]]
        for name in new:
            self.assertNotEqual(models.auto_vision([name], 256), name)

    def test_user_choice_wins(self):
        cfg = load_config(tempfile.mkdtemp(), vision_model="minicpm-v:8b")
        self.assertEqual(models.vision_model(cfg, ["gemma4:26b"]), "minicpm-v:8b")

    def test_auto_uses_last_seen_installed(self):
        cfg = load_config(tempfile.mkdtemp())
        with mock.patch.object(models, "machine_info", return_value={"ram_gb": 48, "chip": "", "apple_silicon": True}):
            models.note_installed(["qwen3.8:27b"])
            self.assertEqual(models.vision_model(cfg), "qwen3.8:27b")
            self.assertEqual(models.search_model(cfg), "qwen3.8:27b")
            cfg.text_model = "qwen3:8b"
            self.assertEqual(models.search_model(cfg), "qwen3:8b")
        models.note_installed([])


class DocModelTests(unittest.TestCase):
    def test_follows_catalog_order_and_memory(self):
        both = ["gemma4:26b", "gemma4:e4b", "qwen3.8:27b"]
        self.assertEqual(models.doc_models(both, 48), {"fast": "gemma4:26b", "fine": "qwen3.8:27b"})
        # 16 GB：大模型跑不動，只用 E4B 讀一輪
        self.assertEqual(models.doc_models(both, 16), {"fast": "gemma4:e4b", "fine": None})

    def test_without_catalog_lists_picks_fastest_and_best(self):
        with mock.patch.object(models, "_ladder", return_value=[]):
            got = models.doc_models(["qwen3-vl:8b-instruct", "gemma4:e2b"], 32)
        self.assertEqual(got["fast"], "gemma4:e2b")  # 最快
        self.assertEqual(got["fine"], "qwen3-vl:8b-instruct")  # 品質比較好

    def test_suggest_depends_on_memory(self):
        self.assertEqual(models.doc_suggest(8)["fast"], "gemma4:e2b")
        self.assertEqual(models.doc_suggest(48), {"fast": "gemma4:26b", "fine": "qwen3.8:27b"})
        self.assertIsNone(models.doc_suggest(16)["fine"])

    def test_catalog_lists_only_name_known_models(self):
        cat = models.validate({**models._read_raw(), "doc_fast": ["gemma4:e4b", "nope:1b"]})
        self.assertEqual(cat["doc_fast"], ["gemma4:e4b"])


class NoHardcodedModelNames(unittest.TestCase):
    """模型名稱只能出現在推薦清單 models.json；程式與介面裡寫死的話，新模型出來就換不掉。"""

    PATTERN = re.compile(r"""["'`](gemma\d*|qwen[\d.]*|qwen\d*-vl|llava|minicpm-v|llama\d*|mistral)[\w.-]*:[\w.-]+["'`]""", re.I)

    def test_python(self):
        bad = []
        for p in (ROOT / "lumilib").rglob("*.py"):
            for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
                if self.PATTERN.search(line):
                    bad.append(f"{p.relative_to(ROOT)}:{i}: {line.strip()}")
        self.assertEqual(bad, [], "程式裡寫死了模型名稱，請改成從 models.json 挑")

    def test_interface(self):
        bad = []
        for p in (ROOT / "web" / "src").rglob("*"):
            if p.suffix in (".svelte", ".js"):
                for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
                    if self.PATTERN.search(line):
                        bad.append(f"{p.relative_to(ROOT)}:{i}: {line.strip()}")
        self.assertEqual(bad, [], "介面裡寫死了模型名稱，請改用伺服器依推薦清單挑好的")


if __name__ == "__main__":
    unittest.main()
