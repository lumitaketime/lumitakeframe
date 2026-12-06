Lumitake Album for Mac
======================

安裝
1. 把「Lumitake Album」拖到「Applications」（應用程式）資料夾。
2. 第一次開啟：在「應用程式」裡雙擊 Lumitake Album。macOS 會說無法驗證開發者
   （這個 App 沒有 Apple 開發者簽章），請按「完成」。
3. 打開「系統設定 › 隱私權與安全性」，往下捲到「安全性」，按「強制打開」
   （Open Anyway），再輸入密碼確認。之後就能直接開啟。
   較舊的 macOS（13 以前）也可以在 App 上按右鍵 › 打開。
   若仍無法開啟，在「終端機」執行：
     xattr -dr com.apple.quarantine "/Applications/Lumitake Album.app"

資料存在哪裡
專案、縮圖與設定存在 ~/Library/Application Support/Lumitake Album。
原始照片留在原本的資料夾，App 只記住位置；搬移或改名後，在 App 裡按「重新連結資料夾」即可。
選單「輔助說明 › 資料存放位置」可直接打開資料夾。

Install
1. Drag "Lumitake Album" onto the Applications folder.
2. First launch: double-click Lumitake Album in Applications. macOS says it cannot verify the
   developer (the app has no Apple Developer ID); click Done.
3. Open System Settings › Privacy & Security, scroll to Security and click "Open Anyway", then
   confirm with your password. From then on it opens normally.
   On older macOS (before 13) you can also Control-click the app › Open.
   If it still will not open, run in Terminal:
     xattr -dr com.apple.quarantine "/Applications/Lumitake Album.app"

Your data
Projects, thumbnails and settings are kept in ~/Library/Application Support/Lumitake Album.
Original photos stay where they are; the app remembers where. If you move or rename them, use
"Relink folder" in the app. Help › Show Data Folder opens the folder.
