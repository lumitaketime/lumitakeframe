# 相片牆房間算圖（tools/wallrender）

相片牆的房間（簡潔牆面、居家畫廊的現代與日系、美術館的純白與暖白、博物館的酒紅、深藍、墨綠與石墨灰）由這裡的工具以 Blender 路徑追蹤算出，
結果放在 `public/walls/`，App 播放時把照片合成進去（`src/album/photowall.ts`）。

## 原理

每個房間由幾段「牆段」組成，每段剛好是攝影機的一個畫面寬，左右各多算 1/16 畫面寬的邊界。
牆段可以任意順序接起來：邊界只有空牆，房間的光每隔一段牆寬重複一次，牆面與地板的材質也剛好
每段重複整數次；App 在邊界處以漸層融合。

每段牆算三次：

| 檔 | 內容 |
|---|---|
| `k` | 相片全黑時的房間：牆、相框、卡紙與玻璃反光 |
| `w` | 相片全白（反射率 0.8）時，只算相片附近 |
| `cards` | 說明牌（美術館、博物館），只算說明牌附近 |

`(w − k) / 0.8` 就是照在相片上的光。線性光下 `輸出 = 相片 × 光 + k`，與真的把那張相片放進去算圖
相同。`bake.py` 把它們轉成 App 用的圖：

- `SEC.webp`：房間（sRGB）。相片範圍內只留玻璃反光，編碼成「對 18% 灰的相片以 screen 疊上剛好加上反光」。
- `SEC-light.webp`：照在相片上的光，裁到相片範圍。App 把照片乘上它（canvas `multiply`，sRGB 下對 2.2 gamma 是精確的），再以 `screen` 疊回房間。
- `SEC-cards.webp`：說明牌，邊緣羽化，開說明牌時疊上去，文字在播放時寫上。
- `rooms.json`：每個相框的窗口四角（像素）、實際尺寸（公尺）、說明牌位置、標題區。

曝光與白平衡每個房間固定一次（以第一段有相框的牆的空牆與卡紙為準），所以各段接起來一致。

## 重新算圖

需要 Blender 4.5 LTS（官方版，含 OpenImageDenoise）與 Python 3（numpy、Pillow）。

```sh
python3 tools/wallrender/fetch.py                       # 下載 Poly Haven 的 CC0 材質（約 46 MB，放在 .cache，不進版本庫）
BLENDER=/path/to/blender tools/wallrender/render-all.sh  # 全部房間；或指定：render-all.sh gallery museum
```

預設 2560 × 1440（加邊界 2880 × 1440）、64 samples。4 核心 CPU 每段約 10–12 分鐘，全部 9 個房間共 61 段約 11 小時。
已算好的段會跳過；要重算某段，刪掉 `tools/wallrender/out/ROOM/SEC`。

改房間：`rooms.py` 是相框位置與尺寸、家具、擺飾、燈光與牆色；`scene.py` 是材質、相框與家具的做法、燈光與攝影機。

- 牆段可以標 `hang`：`line`（相框排成一列）或 `salon`（錯落成組）；沒標記的兩種掛法都會用。每個房間兩種掛法各至少兩段。
- 同一個房間換牆色等設定：`variant(GALLERY, wall=(…))`，在 `ROOMS` 用新名字加入（例如 `museum-blue`），App 的 `WALL_LOOKS` 再對應到它。
- 家具：`('stack', x0, x1, 層數, 木色, [每格內容…])` 是日系的堆疊收納櫃（抽屜、書、雜誌、檔案盒、PP 盒、藤籃、陶器）；板材互不重疊、不倒角，接縫才不會出現黑線。
- 擺飾：`decor` 放花瓶、陶罐、淺盤與書（淺盤的高度寫 None 就放在前一疊書上）；櫃內立著的相框用 `base` 指定站立的高度。
相框與說明牌要離牆段左右邊緣至少一個邊界寬（`tests/album-photowall.test.ts` 會檢查）。

快速試算一段（約 1 分鐘）並用合成相片預覽：

```sh
blender -b --factory-startup -P tools/wallrender/scene.py -- --room gallery --section g1 --out /tmp/wr/gallery/g1 --res 960 --spp 48
python3 tools/wallrender/bake.py gallery --src /tmp/wr --dst /tmp/wr/walls --preview PHOTO_DIR /tmp/wr/g1.jpg
```

## 材質

Poly Haven（https://polyhaven.com），CC0：black_walnut_veneer_01、oak_veneer_01、white_oak_veneer、
black_oak_veneer、beige_wall_001（只用起伏，顏色是自己的）、smooth_concrete_floor、plank_flooring_02。
金框、卡紙、黃銅與玻璃是程序材質。
