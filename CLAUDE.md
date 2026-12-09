# Re'memor 開發規則

Re'memor 是以 Lumitake Library（`image-library/`，0.19.2）為基礎擴充的硬碟管理與目錄軟體。
完整規劃見 [docs/rememor-plan.md](docs/rememor-plan.md)。

## 核心原則（每一次修改都必須遵守）

以下八條來自規劃書，是不能妥協的規則。每條後面的「實作上」是寫程式時的具體檢查點。

1. **永不自動刪除**：軟體只標記、建議，或移到「待刪除」資料夾，每一次刪除都要本人確認。這些是十幾年的檔案，弄錯救不回來。
   - 實作上：任何刪除、移到垃圾桶、移到「待刪除」的動作，只能由使用者在介面上按下確認後執行；背景工作、排程、AI 一律不得刪除或搬移使用者的檔案。
   - 程式自己產生的資料（縮圖、快取、索引）不在此限，但也不能放在使用者的硬碟裡。
   - 重複檔案在建議刪除前，必須用完整內容比對確認是真的一樣（目前的 `fingerprint` 只讀檔案頭尾各 64KB，不能單獨作為刪除依據）。

2. **資料不出家門**：掃描、AI 模型、資料庫、索引都在自己的電腦上。預設不上雲端；本人開啟「與其他 Mac 同步」時，只放用同步密碼加密過的同步檔。
   - 實作上：不得把檔案內容、檔名、路徑、AI 分析結果送到外部服務。只允許「下載模型」這類由使用者主動觸發的對外連線，並在介面上說明。
   - 同步（`lumilib/sync.py`）：同步檔一律先在這台用本人的同步密碼加密，才寫進本人選的雲端資料夾（iCloud Drive、Google 雲端硬碟、Dropbox 的資料夾）；Re'memor 不登入任何雲端帳號、不自己連網上傳。同步密碼與金鑰只存在這台電腦，不放進雲端資料夾。
   - 檢查新的 AI 模型（`lumilib/modelfeed.py`，每週一次，設定裡可以關）：只下載公開資料（GitHub 上的推薦清單、Ollama 網站與模型庫），不送出任何檔名、路徑或分析結果。
     推薦清單是 `image-library/lumilib/data/models.json`：新模型實測過後改這個檔案、推到 `rememor` 分支，App 一週內就會拿到；還沒實測的標 `"verified": false`，只列出來，不會被自動選用。
   - 用 Wi-Fi 連結分享（`lumilib/sharelink.py`）：本人選檔案、按下建立才開；只接受同一個區域網路，只提供選到的檔案，到期或停止後就關掉。

3. **面向大眾**：好用、穩定、專業、美觀；不懂技術的人也能上手。
   - 實作上：錯誤訊息與說明用一般人看得懂的話；不要求使用者開終端機。

4. **流暢度**：捲動與切換要和 Finder 一樣順；畫面只畫出看得到的部分，每個階段都用十萬個檔案實測。
   - 實作上：清單、縮圖格、樹狀圖都只畫出畫面附近的項目（參考 `web/src/components/Grid.svelte` 的作法）；後端統計與篩選盡量交給 SQLite，不要把全部資料讀進 Python 再逐筆計算。

5. **多語言**：中文與英文為預設，其他語言以語言包安裝。
   - 實作上：新增的介面文字不要寫死在元件裡，要能翻譯；搜尋斷詞也要依語言處理。

6. **可中斷、可接續**：大硬碟掃描以「夜」為單位，隨時拔掉，下次接上從中斷處繼續。
   - 實作上：掃描進度要分批寫進資料庫；硬碟中途拔掉、App 被關閉、電腦睡眠，都不能讓資料庫損壞，也不能把還沒掃到的檔案標成「遺失」。

7. **只讀不寫硬碟**：掃描時不修改硬碟上的任何檔案。
   - 實作上：掃描、算指紋、抽文字、產生縮圖、AI 分析時只能讀取；所有產物寫到目錄資料庫所在的位置。不得在被掃描的硬碟上建立任何檔案或資料夾（包括隱藏檔、`.xmp`、快取）。

8. **AI 標注是建議**：本人可以修正，軟體記住修正，下次照本人的習慣分類。
   - 實作上：AI 產生的標注與使用者修正的標注分開存放；使用者的修正永遠優先，重新分析時不得覆蓋。

## 開發方式

- 所有 Re'memor 開發都在 `rememor` 分支進行。
- Re'memor 和 Lumitake Library 分開住：資料目錄 `~/.rememor`（環境變數 `REMEMOR_HOME`）、連接埠 8766；
  不要讀寫 Library 的 `~/.lumilib`，也不要用它的連接埠 8765。
- 不要推送到 `main`（Lumitake Frame 網站）或 `claude/kind-dijkstra-7t80hs`（Lumitake Library 正式版）：
  推送這兩個分支會觸發 `.github/workflows/apps.yml` 自動建置，覆蓋 Releases 上的「最新版」安裝檔。
- 介面開發一律遵守 [docs/rememor-ui-handbook.md](docs/rememor-ui-handbook.md)（介面開發手冊）。
- 開發者是程式新手：說明時用繁體中文、白話，先講「這樣做會有什麼結果」，再講技術細節。
- 重大改動前先說明計畫，等確認後再動手；每個階段完成後先用真實硬碟實測。
- 現有程式碼的註解與介面文字都是繁體中文，新程式碼沿用相同風格。

## 給開發者在 Mac 上執行的指令

開發者的 Mac 上，這個專案放在 `~/Rememor-dev`（不是 `~/lumitakeframe`），Python 虛擬環境在 `~/Rememor-dev/image-library/.venv`。
每次請開發者在 Mac 上操作時：

- 一律給「一整行、可以直接貼上」的指令，從 `cd ~/Rememor-dev/...` 開始，不假設目前在哪個資料夾，也不假設虛擬環境已啟用。
- 更新並啟動的標準指令：

  ```bash
  cd ~/Rememor-dev && git pull && cd image-library && source .venv/bin/activate && pip install -q -e . && rememor serve --open
  ```

- 不要把雲端環境的路徑（`/home/user/lumitakeframe`）寫給開發者。

## 程式位置與測試

- 引擎（Python、FastAPI）：`image-library/lumilib/`；掃描器 `scanner.py`、資料庫 `db.py`、背景工作 `jobs.py`。
  - API 依功能分檔放在 `lumilib/api/`（照片、人物、檔案、總覽、助理、同步…），每個檔案用 `register(app, ctx)` 加上自己的路由；
    `server.py` 只留啟動、連線保護、快取等共用部分。註冊順序在 `lumilib/api/__init__.py` 的 `PARTS`，順序會影響網址比對，不要隨意調換。
- 介面（Svelte 5）：`image-library/web/src/`，建置結果輸出到 `image-library/lumilib/web/` 並一起提交。
  - 每一頁分開下載（`web/src/lib/pageLoaders.js`、`lib/pages.js`）；新增頁面時加進這兩張表，App.svelte 用 `<Lazy page={PAGES.名稱} />` 顯示。
- Mac App 外殼（Tauri）：`image-library/desktop/`。
- 後端測試：

  ```bash
  cd image-library && pip install -e ".[test]" && python -m unittest discover -s tests
  ```

- 前端建置：

  ```bash
  cd image-library/web && pnpm install && pnpm build
  ```
