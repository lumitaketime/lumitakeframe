"""API 依功能分成幾個檔案；每個檔案的 register(app, ctx) 把自己的路由加到 App 上。

server.create_app 依 PARTS 的順序呼叫（順序會影響網址比對，不要隨意調換）：
後面的檔案可以直接用前面檔案放進 ctx 的小工具；要用後面檔案的，呼叫時才去 ctx 拿。
"""

from . import (albums, assistant, browse, catalog, classify, cleanup, files, find, overview, people, photos, retire, search,
               settings, sync, system, tools)

PARTS = (system, photos, people, search, files, cleanup, overview, retire, find, assistant, browse, albums, tools, settings,
         classify, sync, catalog)
