"""本機圖庫服務的 API，依功能分成幾個模組；由 server.create_app 依序註冊。"""

from . import ai, assets, core, exports, imagesearch, library, organize, people, search, system, timeline, tools

# 註冊順序與拆分前 server.py 裡的順序相同（路由比對的先後不變）；system 最後，因為它有前端頁面的萬用路由
MODULES = (core, timeline, assets, organize, ai, people, imagesearch, search, library, tools, exports, system)
