# 工程開發流程

這份文件說明 Lumitake Album／Lumitake Frame 怎麼開發、驗證與發布，以及目前的品質基準。
規則的目的只有一個：每一次推送都能安全地被安裝。Mac App 由分支最新版本建置，
所以壞掉的提交會直接到使用者手上。儲存庫是私人的，網頁版不再發布到 GitHub Pages。

## 1. 每項工作的步驟

1. **定義問題**：寫下要解決的狀況與「怎樣算完成」。使用者回報的問題先重現（最好寫成測試）。
2. **量測基準**：效能或大小相關的工作先量現況，數字記在提交說明或下方表格。
3. **排優先順序**：先處理影響資料安全、無法使用、明顯卡頓的問題，再處理體驗與整理。
4. **小步實作**：一個提交只做一件事，提交說明寫「為什麼」與量測結果。
5. **驗證**：`pnpm verify` 全部通過才推送（見第 3 節）。介面改動另外用合成照片實際操作一次。
6. **記錄**：使用者看得到的改變寫進 `CHANGELOG.md`；README 與說明面板（`HelpSheet.svelte`）同步更新。
7. **推送與 CI**：推送後確認 GitHub Actions 的 CI 為綠燈；紅燈時先修好再做別的事。

## 2. 完成的定義

- [ ] 行為符合需求，邊界情況（0 張、1 張、上千張照片、無網路、空間不足）想過一次
- [ ] 有對應的單元測試或端對端測試；修正錯誤時加入能重現它的測試
- [ ] `pnpm verify` 通過：型別（警告也算失敗）、單元測試、建置、離線殼層、大小預算、端對端測試
- [ ] 沒有新的 console 錯誤；`pnpm audit` 沒有高風險漏洞
- [ ] 中英文介面文字都有，深淺色主題都看過
- [ ] 文件與 CHANGELOG 已更新
- [ ] 沒有提交任何真實照片、個人資料或金鑰

## 3. 測試與檢查

| 層級 | 指令 | 內容 | 時間 |
|---|---|---|---|
| 型別 | `pnpm check` | svelte-check，含測試檔，警告即失敗 | ~15 s |
| 單元測試 | `pnpm test` | `tests/*.test.ts`：版面、自動排版、選圖、時間軸、匯出格式、診斷記錄等純函式 | ~5 s |
| 建置 | `pnpm build` | Vite 建置兩個頁面與 service worker | ~5 s |
| 離線殼層 | `node scripts/check-pwa.mjs` | manifest、預先快取清單、離線導覽、快取比對規則 | <1 s |
| 大小預算 | `pnpm budget` | 每個頁面啟動前要下載的 JS／CSS（gzip），以及單一 chunk 上限 | <1 s |
| 端對端 | `pnpm e2e` | Playwright + Chromium，對建置後的 App 操作主要流程，含畫面比對 | ~20 s |
| 全部 | `pnpm verify` | 以上依序執行 | ~1 min |
| 桌面版 | `node desktop/build/stage.mjs` 後 `xvfb-run -a pnpm exec playwright test -c desktop/test/playwright.config.mts` | 在 Electron 裡開啟 App、匯入、關閉重開後資料仍在 | ~15 s |
| 效能 | `scripts/perf/`（見第 4 節） | 匯入與編輯的主執行緒成本，手動執行 | 數分鐘 |

端對端測試（`e2e/`）用的照片在測試時於瀏覽器內畫出，附上 EXIF 拍攝時間、方向與 XMP 星等；
HEIC 測試照片由 `e2e/fixtures/make-heic.py` 產生（漸層＋虛構 EXIF）。**不使用任何真實照片**。
涵蓋：匯入（worker 與主執行緒兩條路徑、EXIF 方向）、HEIC 匯入與畫框頁讀取相機資料、
自動排版、翻頁、復原、重新載入後資料仍在、輸出視窗、預覽視窗、IG 貼文、幻燈片與 MP4
（讀回檔案檢查影音軌與長度）、相片牆（相框、牆色、淡入淡出、MP4）與全螢幕播放、取消輸出、掛畫、
儲存失敗與重試、未預期錯誤的記錄、離線啟動。

**畫面比對**（`e2e/visual.spec.ts`）：固定的合成專案（照片不含文字、`Math.random` 固定種子、
時鐘固定），比對兩個相簿跨頁、翻頁動畫的 200 ms 與 400 ms 畫面、IG 貼文八張投影片。
畫面上的文字會遮住或不入鏡（不同機器字型不同）。基準圖在 Linux 產生、只在 Linux 比對；
刻意改變畫面時，看過新圖後執行
`pnpm build && pnpm exec playwright test e2e/visual.spec.ts --update-snapshots`。

第一次在本機執行端對端測試：`pnpm exec playwright install chromium`。

CI（`.github/workflows/ci.yml`）在每次推送與 PR 執行 `pnpm verify` 的所有步驟，並在 Linux 的
Electron 裡執行桌面版測試（相依鎖定檔、腳本語法、`app://` 下的 worker 與 IndexedDB、關閉前存檔）。
`mac.yml` 在 macOS 上建置 Apple silicon 與 Intel 的 `.dmg`、檢查簽章與映像內容，並對打包好的
App 執行同一個桌面版測試；`.dmg` 依晶片分成兩個下載，保留 30 天。另一個工作在乾淨的 macOS 上照 README
的一行指令安裝（工作流程的權杖放進鑰匙圈，和使用者一樣由安裝程式讀出；`LUMITAKE_REF` 指定受測的
commit），再對安裝好的 App 執行桌面版測試，並確認 App 顯示的版本與 commit 正確。私人儲存庫的
macOS 分鐘數以十倍計入每月額度，所以 `mac.yml` 只在手動執行（Run workflow 或 API）時跑：
動到 `desktop/`、相依套件、建置設定或安裝程式後，發布前執行一次。

## 4. 效能預算與基準

### 預算（`scripts/check-budget.mjs`）

| 項目 | 預算（gzip） | 目前 |
|---|---|---|
| 相簿頁啟動 JS | 110 KB | 50 KB |
| 相簿頁 CSS | 20 KB | 15 KB |
| 畫框頁啟動 JS | 80 KB | 60 KB |
| 畫框頁 CSS | 8 KB | 4 KB |
| 單一延遲載入 chunk | 120 KB | 最大為編輯器 71 KB；影片輸出 62 KB |

例外（只在使用時載入，因此不受 chunk 上限）：HEIC 解碼（heic-to 1.6，約 810 KB gzip，
只在瀏覽器無法自行解碼 HEIC 時）、Anthropic SDK（約 89 KB gzip，只有啟用 Claude 選圖時）。

調高預算必須是刻意的決定，並在這裡寫明原因。

### 量測基準（2026-12-08，v1.1.0）

環境：Chromium headless、合成照片 300 張。慢速網路為 1.6 Mbps、150 ms 延遲，CPU 降速 4 倍。

| 項目 | 優化前 | 優化後 |
|---|---|---|
| 相簿頁啟動 JS（gzip） | 289 KB | 50 KB |
| 首頁可操作時間（慢速網路＋慢 CPU） | 4.9 s | 1.5 s |
| 自動排版「智慧挑選」300 張選 220 張 | 2.0 s（瀏覽器內主執行緒凍結 5.2 s） | 14 ms |
| 同上，1000 張 | 12.8 s | 68 ms |
| 開啟自動排版視窗到可操作（300 張） | 5.9 s | 0.95 s |
| 工作中的長任務總時間 | 5.5 s | 0.26 s |
| 依賴套件已知漏洞 | 7（4 高） | 0 |

量測腳本的做法：用 Playwright 開啟建置後的頁面，記錄 `PerformanceObserver('longtask')`、
`performance.getEntriesByType('navigation')` 與 CDP 的網路／CPU 節流；演算法用 Node
直接計時（固定亂數種子，並比對優化前後結果完全相同）。

### 匯入與編輯（2026-12-08，v1.2.0）

腳本在 `scripts/perf/`：`make-photos.py` 產生合成照片（相機尺寸 6000×4000，或大量小圖），
`import.cjs` 量匯入時主執行緒被占用的時間，`edit.cjs` 量專案變大時每次編輯的成本
（讀取 App 自己的 User Timing：`album:undo-step`、`album:save-copy`、`album:save`）。
先 `pnpm build && pnpm preview --port 4174`。

| 匯入 | 主執行緒產生縮圖（v1.1） | worker（v1.2） |
|---|---|---|
| 30 張 6000×4000：長任務 | 30 個，共 3.4 s（阻塞 1.9 s） | 0 |
| 同上：最長畫面間隔 | 133 ms | 17 ms |
| 同上：匯入時間 | 4.4 s | 3.8 s |
| 300 張 1500×1000：匯入時間 | 8.9 s | 3.9 s |

worker 與主執行緒產生的縮圖尺寸、方向相同，像素平均差 0.6／255（JPEG 重新編碼）。

| 每次編輯（相簿已自動排版） | 專案大小 | 復原快照 | 儲存時複製 | 長任務 |
|---|---|---|---|---|
| 300 張 | 116 KB | 4.5 ms | 9.7 ms | 無 |
| 1000 張 | 327 KB | 10.9 ms | 25.8 ms | 無 |
| 3000 張 | 783 KB | 31.9 ms | 65.4 ms | 最長 97 ms |

成本與照片數成正比（每張約 0.26 KB）。相簿常見的 1000 張以內，每次編輯都在 50 ms 長任務門檻
以下，所以**專案維持整份儲存，不拆分**（拆分需要資料搬移，換來的只是 3000 張時的一次短暫停頓）。
「說明 › 診斷資訊 › 複製」會附上本次使用中最慢的一次；若實際專案的「save copy」常超過 50 ms，
再考慮把照片清單與設計分開儲存。

### 相片牆繪製（2026-12-08，v1.4.0）

無頭 Chromium、CPU 繪圖（沒有 GPU，所以是偏慢的上限），40 張合成照片，連續畫 300 格：

| 情境 | 優化前 | 優化後 |
|---|---|---|
| 1920×1080、牆面滑動（MP4 輸出的大小） | 35.6 ms／格 | 12.3 ms／格 |
| 1440×900 @2x、牆面滑動（Retina 全螢幕） | 92.5 ms／格 | 32.6 ms／格 |
| 1920×1080、淡入淡出 | 25.4 ms／格 | 3.5 ms／格 |

做法：每個裝框的照片（框條、卡紙、陰影）畫一次後快取（最多 18 個，依畫布密度分級）；
牆面、頂光與暗角合成一張快取圖，淡入淡出時連投光也在裡面；跟著相框移動的投光畫在 1/8 大小的圖層再放大；
下一張進入畫面前先畫好，每格最多一張，避免卡頓。有 GPU 的 Mac 上繪圖成本遠低於上表。

## 5. 可靠性設計

- **自動儲存**：每次編輯後 0.7 秒寫入 IndexedDB；頁面隱藏或關閉前立即寫入。
- **儲存失敗**：狀態列顯示「未儲存 · 重試」或「空間不足，未儲存」，並以 5 s、10 s、20 s…（最長 60 s）
  自動重試直到成功；瀏覽器中有未儲存內容時關閉分頁會先詢問。Mac App 在關閉視窗時等待寫入完成。
- **資料保留**：建立專案時向瀏覽器要求 persistent storage，降低空間不足時被清除的機會。
  使用者仍應定期匯出 `.lumialbum` 備份。
- **錯誤記錄**：未被處理的錯誤記在本機（最多 40 筆，同一錯誤 10 秒內只記一次），
  在「說明 › 診斷資訊」可複製，內容包含版本、瀏覽器、儲存空間、本次最慢的編輯與儲存時間，
  以及錯誤堆疊。不會自動傳送。
- **匯入**：縮圖在 worker（OffscreenCanvas）產生，同時處理兩張。瀏覽器沒有 OffscreenCanvas、
  worker 不套用 EXIF 方向（啟動時用一張 2×1 測試圖檢查），或檔案只能靠 heic-to 解碼時，
  改回主執行緒產生，結果相同。
- **HEIC 的 EXIF**：exifr 忽略 iloc 的 base offset，libheif 寫出的 HEIC 會讀不到拍攝時間；
  `src/metadata.ts` 補上完整的 iloc 解析（版本 0–2）。它依賴 exifr 7.1.3 的內部方法，
  因此 exifr 鎖定確切版本，升級時以 `tests/metadata.test.ts` 的兩種 HEIC 版面驗證。
- **離線**：service worker 預先快取所有檔案；比對時忽略伺服器的 `Vary` 標頭（檔名含雜湊、內容不變）。
- **版本標記**：版本、commit 與建置日期顯示在首頁頁尾與說明面板，回報問題時可對應到確切的程式碼。

## 6. 隱私規則（開發時）

- 儲存庫、測試、截圖與文件只使用合成照片；真實照片只在本機手動測試時使用，不提交。
- 診斷資訊只存在使用者裝置，由使用者自行複製。
- Claude 選圖維持選用：使用者自己的 API key、明確同意、只傳縮圖。
- 程式碼與提交說明不包含使用者姓名、Email 或其他個人資料。

## 7. 版本與發布

版本號採 [語意化版本](https://semver.org/lang/zh-TW/)：

- 修正錯誤 → 修訂號（1.1.**1**）
- 新增功能、相容的改變 → 次版號（1.**2**.0）
- 專案檔格式不相容 → 主版號（**2**.0.0），並提供轉換

發布檢查清單：

1. 更新 `package.json` 與 `desktop/package.json` 的版本號
2. `CHANGELOG.md` 加入新版本與日期
3. `pnpm verify` 通過
4. 推送後 CI 綠燈；動到 `desktop/`、相依套件或安裝程式時，手動執行「Mac app」工作流程並確認綠燈
5. Mac App：在 Mac 上執行安裝指令，確認「說明 › 診斷資訊」顯示的版本與 commit 正確
   （也可以從「Mac app」工作流程的 Artifacts 下載 `.dmg` 先試）

## 8. 已知技術債與下一步

### v1.2.0 處理結果

| 項目 | 結果 |
|---|---|
| Vite 8、vite-plugin-svelte 7、TypeScript | 升到 Vite 8.4、vite-plugin-svelte 7.3、TypeScript 6.0（見下表 TypeScript 7） |
| mp4-muxer 已停止維護 | 換成 mediabunny；端對端測試讀回輸出的 MP4，檢查影音軌、解析度與長度 |
| heic-to 1.5 → 1.6 | 升到 1.6.7；以合成 HEIC 測試匯入與畫框頁。過程中找到並修正 exifr 讀不到 libheif HEIC 的 EXIF |
| 匯入時縮圖在主執行緒產生 | 改在 worker 產生；24 MP 照片匯入時長任務由 30 個降為 0（第 4 節） |
| 專案整份 JSON 寫入 | 量測後決定維持（第 4 節），並在診斷資訊記錄實際成本 |
| CI 不建置 Mac App | `mac.yml` 在 macOS 建置 `.dmg` 並測試打包好的 App；Linux 每次推送測試 Electron 版 |
| 沒有畫面比對測試 | `e2e/visual.spec.ts`：相簿跨頁、翻頁動畫、IG 貼文 |

### 仍待處理

| 項目 | 原因 | 建議 |
|---|---|---|
| TypeScript 7 | svelte-check 目前只支援 TypeScript 5、6 | svelte-check 支援後升級 |
| HEIC 解碼器 810 KB（gzip） | heic-to 內含整個 libheif（WASM） | 只有 Safari 能自行解碼 HEIC；其他瀏覽器與 Mac App 在匯入 HEIC 時才載入，維持現狀 |
| exifr 內部方法 | HEIF 修正依賴 exifr 7.1.3 的內部方法 | 鎖定版本；上游修正後移除 |
| 畫面比對只在 Linux | macOS 的 WebGL 與漸層繪製略有不同 | 需要時另存 macOS 基準圖 |
| Mac App 沒有 Developer ID 簽章 | 需要 Apple 開發者帳號 | 首次開啟需「仍要打開」；有帳號後加上簽章與公證 |
| 專案整份儲存 | 3000 張時每次儲存約 65 ms | 診斷資訊顯示實際專案常超過 50 ms 時，拆分照片清單與設計 |
