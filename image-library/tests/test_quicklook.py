"""空白鍵：Mac 上交給系統的「快速查看」；再按一次關掉；不是 Mac 時不做（畫面改用 App 裡的預覽）。"""

import unittest
from pathlib import Path
from unittest import mock

from lumilib import fileops


class FakeProc:
    def __init__(self, args, **kw):
        self.args = args
        self.alive = True

    def poll(self):
        return None if self.alive else 0

    def terminate(self):
        self.alive = False


class QuickLookTests(unittest.TestCase):
    def tearDown(self):
        fileops._QUICKLOOK["proc"] = None

    def test_toggle_on_mac(self):
        with mock.patch.object(fileops.sys, "platform", "darwin"), mock.patch.object(fileops.subprocess, "Popen", FakeProc):
            self.assertEqual(fileops.quicklook([Path("/a/1.pdf"), Path("/a/2.jpg")]), "opened")
            proc = fileops._QUICKLOOK["proc"]
            self.assertEqual(proc.args, ["/usr/bin/qlmanage", "-p", "/a/1.pdf", "/a/2.jpg"])
            self.assertEqual(fileops.quicklook([Path("/a/1.pdf")]), "closed")  # 再按一次空白鍵：關掉
            self.assertFalse(proc.alive)
            self.assertEqual(fileops.quicklook([Path("/a/3.png")]), "opened")
            fileops._QUICKLOOK["proc"].alive = False  # 在快速查看裡自己關掉了
            self.assertEqual(fileops.quicklook([Path("/a/3.png")]), "opened")  # 下一次空白鍵照樣打開

    def test_not_mac(self):
        with mock.patch.object(fileops.sys, "platform", "linux"):
            with self.assertRaises(OSError):
                fileops.quicklook([Path("/a/1.pdf")])

    def test_limit(self):
        with mock.patch.object(fileops.sys, "platform", "darwin"), mock.patch.object(fileops.subprocess, "Popen", FakeProc):
            fileops.quicklook([Path(f"/a/{i}.jpg") for i in range(200)])
            self.assertEqual(len(fileops._QUICKLOOK["proc"].args), 2 + fileops.QUICKLOOK_MAX)


if __name__ == "__main__":
    unittest.main()
