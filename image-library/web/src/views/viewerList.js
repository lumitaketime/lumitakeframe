/**
 * 打開看照片的畫面時，把同一份清單（資料夾、搜尋結果）裡已經載入、前後相鄰的照片和影片一起交給它，
 * 左右方向鍵就能一張一張往下看，不會只有「1 / 1」。只看已經載入的項目，不會為了這個多讀資料庫。
 */
const RADIUS = 400; // 前後各最多 400 個項目

/** peek(i) 回傳已載入的項目（沒有就 undefined）；項目要有 image_id 才看得了 */
export function viewerList(peek, total, index) {
  const list = [];
  let at = 0;
  const from = Math.max(0, index - RADIUS);
  const to = Math.min(total, index + RADIUS + 1);
  for (let k = from; k < to; k++) {
    const it = peek(k);
    if (!it?.image_id) continue;
    if (k === index) at = list.length;
    list.push({ id: it.image_id, type: it.kind === "video" ? "video" : "photo", name: it.name, label: it.label });
  }
  return { list, index: at };
}
