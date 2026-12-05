import sys
# PyInstaller 設定：把 lumilib 與所有相依套件打包成一個資料夾（啟動比單一檔案快）
# 用法：pyinstaller --noconfirm lumilib-server.spec
from PyInstaller.utils.hooks import collect_all, collect_data_files, collect_submodules

datas, binaries, hiddenimports = [], [], []
for pkg in ("onnxruntime", "tokenizers", "pillow_heif", "imageio_ffmpeg", "certifi", "pypdfium2", "pypdfium2_raw",
            "anthropic", "mutagen", "cryptography", "objc", "Foundation", "CoreFoundation", "Quartz", "Vision"):  # anthropic：Claude；mutagen：音樂標籤；cryptography：同步檔加密；後五個是 Mac 的文字辨識，其他系統上沒有會略過
    try:
        d, b, h = collect_all(pkg)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception:
        pass
# 網頁介面與離線地名資料（直接從原始碼資料夾收集）
for sub in ("web", "web/assets", "web/icons", "data"):
    src = os.path.join(os.path.abspath(os.path.join(SPECPATH, "..", "..")), "lumilib", sub)
    if os.path.isdir(src):
        datas += [(os.path.join(src, f), os.path.join("lumilib", sub)) for f in os.listdir(src)
                  if os.path.isfile(os.path.join(src, f))]
# 建置代號：打包後拿不到 .py 原始碼，先算好存成 lumilib/BUILD_ID（和 App 的 REMEMOR_BUILD 一樣）
sys.path.insert(0, os.path.abspath(os.path.join(SPECPATH, "..", "..")))
from lumilib.server import build_id  # noqa: E402

_build_file = os.path.join(SPECPATH, "BUILD_ID")
with open(_build_file, "w") as fh:
    fh.write(build_id())
datas += [(_build_file, "lumilib")]
hiddenimports += collect_submodules("uvicorn") + collect_submodules("lumilib")
hiddenimports += ["send2trash", "qrcode.image.svg", "numpy"]

import os

ROOT = os.path.abspath(os.path.join(SPECPATH, "..", ".."))  # image-library/

a = Analysis(
    ["lumilib_server.py"],
    pathex=[ROOT],
    datas=datas,
    binaries=binaries,
    hiddenimports=hiddenimports,
    excludes=["tkinter", "matplotlib", "IPython", "pytest", "pandas", "geonamescache", "gi", "PyQt5", "PyQt6"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="lumilib-server", console=True, upx=False)
coll = COLLECT(exe, a.binaries, a.datas, name="lumilib-server", upx=False)
